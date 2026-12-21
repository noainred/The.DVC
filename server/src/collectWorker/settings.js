/**
 * collectWorker/settings.js — 수집 작업자 설정(`collect-workers.json` — 설계 docs/design/multi-process · 2026-12-16 결정 '꺼진 채 배포 · 화면에서 켬').
 *
 * 모양: { vcenter: { enabled: false, count: 0, pins: { <vCenter id>: 'vc-2' } } } — count 0 = 자동(코어 수에서).
 * **못 읽으면 꺼진 것으로 본다**: 켜져 있었는지 모르는 채로 작업자를 띄우지 않는다(그동안 포탈이 직접 수집한다 — 수집이 끊기지 않는 쪽).
 *   읽기 오류면 원본을 두고 캐시하지 않으며(다음에 다시 읽는다) 저장을 거절한다. 손상은 공용 판정이 옮겨 보존한다.
 */
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync, safeLoadText } from '../util/atomicWrite.js';
import { makeJsonFileReader } from '../util/jsonFileRead.js';

const FILE = path.join(config.configDir, 'collect-workers.json');
export const COUNT_MAX = 16;
/**
 * 비상용 끄기(환경 변수 `COLLECT_WORKERS_DISABLE=1` — `true` · `yes` · `on` 도 듣는다): 설정이 켜져 있어도 작업자를 띄우지 않고 포탈이 직접 수집한다 — 화면에서 끌 수 없는 상황(포탈이 뜨자마자 문제가 날 때)의 탈출구.
 * 화면은 '켤 수 없음' 과 사유를 보이고 켜기 요청은 거절한다. (v3.93.1 ~ v3.97 은 이 자리에 '이 판에서는 잠김' 이 있었다 — 1단계 점검의 수정이 끝나 v3.98.0 에서 열었다.)
 */
/** 켬으로 읽는 값(비상용 스위치라 넉넉히 받는다 — 재점검 보안 축: 'true' · 'yes' 로 적으면 듣지 않아 끈 줄 알았는데 작업자가 떴다). 앞뒤 공백 · 대소문자 무시. */
const ON = new Set(['1', 'true', 'yes', 'on']);
export const collectWorkersDisabledByEnv = (env = process.env) => ON.has(String(env.COLLECT_WORKERS_DISABLE ?? '').trim().toLowerCase());
export const collectWorkersUnlocked = () => !collectWorkersDisabledByEnv();
export const COLLECT_WORKERS_LOCKED_REASON = '환경 변수 COLLECT_WORKERS_DISABLE 로 수집 작업자를 꺼 두었습니다 — 이 포탈이 직접 수집합니다(풀려면 그 변수를 지우고 포탈을 다시 시작하세요).';
/**
 * '켜짐' 의 판(rev). 화면에서 켤 때 이 값을 함께 적는다. 파일에 enabled:true 가 있어도 rev 가 이보다 낮으면(잠겨 있던 판에서 손으로 적어 둔 것 · 다른 도구가 쓴 것)
 * **꺼진 것으로 읽는다** — 잠금이 풀리는 판으로 올리는 순간 누구도 누르지 않았는데 작업자가 뜨지 않게(2026-12-17 결정: 안전한 쪽 · 관리자가 화면에서 직접 켠다).
 */
export const ENABLE_REV = 2;
export const DEFAULTS = Object.freeze({ vcenter: Object.freeze({ enabled: false, count: 0, pins: Object.freeze({}), rev: 0 }) });
const PIN_NAME = /^vc-(?:[1-9]|1[0-6])$/;

const _reader = makeJsonFileReader(() => FILE, { tag: 'collect-workers' });
let cache = null;
let _readError = false;

/** 한 영역(vcenter)의 설정을 좁힌다 — 아는 칸 · 범위만. */
export function normalizeVcenter(p, base = DEFAULTS.vcenter) {
  const out = { enabled: base.enabled, count: base.count, pins: { ...base.pins }, rev: Number.isInteger(base.rev) ? base.rev : 0 };
  if (!p || typeof p !== 'object' || Array.isArray(p)) return out;
  if (typeof p.enabled === 'boolean') out.enabled = p.enabled;
  if (Number.isInteger(p.rev) && p.rev >= 0 && p.rev <= 99) out.rev = p.rev;
  if (p.count != null && String(p.count).trim() !== '') {
    const n = Number(p.count);
    if (Number.isInteger(n) && n >= 0 && n <= COUNT_MAX) out.count = n;
  }
  if (p.pins && typeof p.pins === 'object' && !Array.isArray(p.pins)) {
    const pins = {};
    for (const [id, name] of Object.entries(p.pins).slice(0, 500)) {
      if (typeof id === 'string' && id && id.length <= 128 && typeof name === 'string' && PIN_NAME.test(name)) pins[id] = name;
    }
    out.pins = pins;
  }
  return out;
}

export function loadCollectWorkerSettings() {
  if (cache) return cache;
  const r = _reader.read();
  if (r.kind === 'read-error') { _readError = true; return { vcenter: { ...DEFAULTS.vcenter, pins: {} }, readError: true }; }   // 캐시하지 않는다
  _readError = false;
  let vcenter = normalizeVcenter(null);
  if (r.kind === 'corrupt') console.warn(`[collect-worker] 설정 로드 실패 — 원본을 .corrupt 로 보존하고 꺼진 상태로 시작합니다: ${safeLoadText(r.error) || '사유 미상'}`);
  else if (r.kind === 'ok') vcenter = normalizeVcenter(r.value?.vcenter);
  // 이 판의 화면에서 켠 것이 아니면 꺼진 것으로 읽는다(ENABLE_REV 머리말). 파일은 고치지 않는다 — 화면에서 켜면 그때 rev 와 함께 다시 쓴다.
  if (vcenter.enabled && !(vcenter.rev >= ENABLE_REV)) {
    vcenter = { ...vcenter, enabled: false };
    console.warn('[collect-worker] 설정 파일에 켜짐으로 적혀 있지만 이 판의 화면에서 켠 기록이 없어 꺼진 상태로 시작합니다 — 설정 › 수집 작업자에서 켜세요(그때까지 이 포탈이 직접 수집합니다)');
  }
  cache = { vcenter };
  return cache;
}
/** 읽기 오류 중의 저장 거절 본문(409) 또는 null. */
export function collectWorkerSettingsWriteRefusal() {
  loadCollectWorkerSettings();
  if (!_readError) return null;
  return { ok: false, status: 409, code: 'settings-unreadable', readError: true, reason: `수집 작업자 설정 파일(${path.basename(FILE)})을 읽지 못해 저장하지 않았습니다 — 파일 권한 · 소유자 · 디스크를 확인하세요` };
}
export function saveCollectWorkerSettings(body = {}) {
  const no = collectWorkerSettingsWriteRefusal();
  if (no) throw Object.assign(new Error(no.reason), { status: 409, code: no.code });
  const cur = loadCollectWorkerSettings();
  const next = { vcenter: normalizeVcenter(body?.vcenter, cur.vcenter) };
  // 켜는 저장에는 판을 적는다(이 함수는 관리 라우트만 부른다 — 사람이 화면에서 켠 것). 본문이 rev 를 보내도 받지 않는다.
  next.vcenter.rev = next.vcenter.enabled ? ENABLE_REV : (Number.isInteger(cur.vcenter.rev) ? cur.vcenter.rev : 0);
  try { atomicWriteFileSync(FILE, JSON.stringify(next, null, 2), { mode: 0o600 }); } catch (e) {
    // 조용히 실패하지 않는다(재점검 운영 3: 응답은 '서버 로그 확인' 인데 로그가 0줄이었다). 오류 원문 대신 코드만(경로 · 파일 조각을 싣지 않는다).
    const code = String(e?.code || '사유 미상').slice(0, 40);
    console.error(`[collect-worker] 설정을 저장하지 못했습니다(${path.basename(FILE)} — ${code}) — 설정 폴더의 권한 · 디스크를 확인하세요`);
    // **끄기는 저장에 실패해도 적용한다**(메모리): 끄기는 비상 수단이다 — 설정 폴더에 쓸 수 없다는 까닭으로 작업자를 끌 수 없으면 안 된다. 파일은 켜짐으로 남으므로
    //   포탈이 재시작하면 다시 켜진다 — 그 사실을 표지(unsaved)로 돌려주고 화면 · 응답이 말한다. 그 밖의 저장(켜기 · 수 · 고정)은 실패 그대로 던진다.
    if (cur.vcenter.enabled === true && next.vcenter.enabled === false) {
      cache = { vcenter: next.vcenter, unsaved: true, unsavedCode: code };
      return cache;
    }
    // 오류 원문 대신 고정 코드로 던진다(소비처가 `code: e.code` 로 그대로 옮긴다 — errno 를 응답에 싣지 않는다)
    throw Object.assign(new Error('수집 작업자 설정을 저장하지 못했습니다'), { status: 500, code: 'save-failed' });
  }
  cache = next;
  return next;
}
export function _resetCollectWorkerSettingsCache() { cache = null; _readError = false; _reader.reset(); }

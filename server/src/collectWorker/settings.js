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
 * 이 판에서는 **잠겨 있다**(2026-12-16 사용자 결정 '집중 모니터링 먼저' — 1단계 점검(보안 · 화면 · 동등성 · 동시성)에서 고칠 것이 약 40건 나왔다:
 *   켜면 실제 OS 수집 점검 화면의 상태 · 수집 경고 로그 · GPU 강제 수집이 빠지고, 작업자 장애가 'vCenter 수집 실패' 알림 후보가 된다).
 *   고친 뒤 다음 판에서 연다. 그때까지는 설정 파일을 손으로 켜 두어도 작업자를 띄우지 않고(포탈이 직접 수집), 화면 메뉴는 숨기고, 켜기 요청은 거절한다.
 *   개발 · 시험은 환경 변수 `COLLECT_WORKERS_PREVIEW=1` 로 연다(운영에서 쓰지 말 것 — 위 결함이 그대로다).
 */
export const collectWorkersUnlocked = () => process.env.COLLECT_WORKERS_PREVIEW === '1';
export const COLLECT_WORKERS_LOCKED_REASON = '수집 작업자는 이 판에서 아직 열리지 않았습니다 — 점검에서 찾은 결함을 고친 뒤 다음 판에서 열립니다(그때까지 이 포탈이 직접 수집합니다).';
export const DEFAULTS = Object.freeze({ vcenter: Object.freeze({ enabled: false, count: 0, pins: Object.freeze({}) }) });
const PIN_NAME = /^vc-(?:[1-9]|1[0-6])$/;

const _reader = makeJsonFileReader(() => FILE, { tag: 'collect-workers' });
let cache = null;
let _readError = false;

/** 한 영역(vcenter)의 설정을 좁힌다 — 아는 칸 · 범위만. */
export function normalizeVcenter(p, base = DEFAULTS.vcenter) {
  const out = { enabled: base.enabled, count: base.count, pins: { ...base.pins } };
  if (!p || typeof p !== 'object' || Array.isArray(p)) return out;
  if (typeof p.enabled === 'boolean') out.enabled = p.enabled;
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
  atomicWriteFileSync(FILE, JSON.stringify(next, null, 2), { mode: 0o600 });
  cache = next;
  return next;
}
export function _resetCollectWorkerSettingsCache() { cache = null; _readError = false; _reader.reset(); }

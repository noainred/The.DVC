/**
 * secfeed/settings.js — 보안 자료 꾸러미 받기 설정(v3.79).
 *
 *  - auto          : 주기 확인 켬/끔(기본 켬 — 신뢰 키가 없으면 켜 있어도 네트워크로 나가지 않는다)
 *  - intervalHours : 확인 주기(시간 · 1 ~ 168 · 기본 12) — startAdaptiveTimer 가 변경 알림으로 다시 무장한다(모듈 로드 때 굳히지 않는다)
 *  - baseUrl       : 받는 주소(빈 값 = env SECFEED_BASE_URL → 업그레이드 패키지 주소에서 유도). 판정은 Bareos 번들 주소와 같은 함수
 *                    (bareos/install/bundleSource.js normBundleUrl — http/https · 계정 정보 · ?# 금지 · 차단 대역 거부)
 *  - rev           : 저장 대조(다른 창의 저장을 덮지 않게 — 409)
 * 비밀 없음. 저장은 원자적 · 손상이면 보존하고 기본값 · 읽기 오류는 기본값으로 돌되 저장을 거절(503 settingsUnreadable).
 * ⚠ 못 읽음 · 손상 동안에는 **주기 확인을 끈 것으로 본다**(auto=false) — 자동 확인을 꺼 둔 설치가 설정을 못 읽었다고 네트워크로 나가지 않게(점검 A3-14).
 *   저장된 값을 다시 읽거나 관리자가 저장하면 돌아온다.
 * 받는 주소는 어느 출처(화면 · env · 패키지 주소에서 유도)든 **같은 주소 판정**을 지난다 — 유도한 주소도(계정 정보 · 루프백 거부 · 점검 A4-02).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeJsonFileReader } from '../util/jsonFileRead.js';
import { normBundleUrl } from '../bareos/install/bundleSource.js';
import { getPackageBaseUrl } from '../upgrade/packageSettings.js';
import { BUNDLE_TAG } from './bundleDoc.js';

const FILE = () => path.join(config.configDir, 'secfeed-settings.json');   // ⚠ 리터럴 형태 유지 — scripts/config-doc.mjs 가 이 모양으로 찾는다
export const DEFAULTS = Object.freeze({ auto: true, intervalHours: 12, baseUrl: '', rev: 0 });
export const INTERVAL_MIN_H = 1;
export const INTERVAL_MAX_H = 168;
const bad = (msg) => Object.assign(new Error(msg), { code: 'invalid', status: 400 });

const _reader = makeJsonFileReader(() => FILE(), { tag: 'secfeed-settings' });
let _cache = null; let _readErr = ''; let _loadNote = '';
const listeners = new Set();

function fromRaw(raw) {
  const out = { ...DEFAULTS };
  if (typeof raw.auto === 'boolean') out.auto = raw.auto;
  if (Number.isSafeInteger(raw.intervalHours) && raw.intervalHours >= INTERVAL_MIN_H && raw.intervalHours <= INTERVAL_MAX_H) out.intervalHours = raw.intervalHours;
  try { out.baseUrl = normBundleUrl(raw.baseUrl); } catch { out.baseUrl = ''; }   // 손으로 고친 파일도 같은 판정
  if (Number.isSafeInteger(raw.rev) && raw.rev >= 0) out.rev = raw.rev;
  return out;
}

function hasCorruptCopy() {
  const base = path.basename(FILE());
  try { return fs.readdirSync(path.dirname(FILE())).some((n) => n.startsWith(`${base}.corrupt`)); } catch { return false; }
}

function load() {
  if (_cache) return _cache;
  const r = _reader.read();
  if (r.kind === 'read-error') { _readErr = String(r.error?.code || 'read-error').slice(0, 32); _loadNote = '설정 파일을 읽지 못해 주기 확인을 멈추고 나머지는 기본값으로 둡니다(읽기 오류 — 원본은 그대로 · 30초마다 다시 읽음)'; return { ...DEFAULTS, auto: false }; }
  _readErr = '';
  // 손상이면 보존본으로 옮겨져 다음 기동은 '없음' 으로 본다 — 없음 + 손상 보존본이 있으면 손상과 같이(재시작 한 번으로 주기 확인이 켜지지 않게 · 반증 F6)
  const corrupt = r.kind === 'corrupt' || (r.kind === 'missing' && hasCorruptCopy());
  _loadNote = corrupt ? '설정 파일이 손상돼 보존했습니다 — 주기 확인을 멈추고 나머지는 기본값으로 둡니다(설정을 다시 저장하면 돌아옵니다)' : '';
  _cache = r.kind === 'ok' ? fromRaw(r.value) : corrupt ? { ...DEFAULTS, auto: false } : { ...DEFAULTS };
  return _cache;
}

export function getSecfeedSettings() { return { ...load() }; }
export function secfeedSettingsNote() { load(); return _loadNote; }
/** 읽기 오류 중의 저장 거절 본문(503) 또는 null. */
export function secfeedSettingsWriteRefusal() {
  load();
  return _readErr ? { ok: false, status: 503, code: 'settingsUnreadable', reason: `보안 자료 꾸러미 설정 파일(${path.basename(FILE())})을 읽지 못해 저장하지 않았습니다 — 읽기 오류(${_readErr})이고 원본은 그대로 있습니다.` } : null;
}
export function onSecfeedSettingsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/**
 * 저장 — 아는 칸만 · 범위 밖이면 400 · rev 가 다르면 409.
 * @returns {{ ok:true, value } | { ok:false, status, code, reason }}
 */
export function saveSecfeedSettings(patch, { rev } = {}) {
  const refusal = secfeedSettingsWriteRefusal();
  if (refusal) return refusal;
  const cur = load();
  if (!Number.isSafeInteger(rev) || rev !== cur.rev) return { ok: false, status: 409, code: 'rev', reason: '다른 곳에서 설정이 바뀌었습니다 — 다시 읽은 뒤 저장하세요', rev: cur.rev };
  const next = { ...cur };
  try {
    if (patch.auto !== undefined) { if (typeof patch.auto !== 'boolean') throw bad('auto 는 참/거짓이어야 합니다'); next.auto = patch.auto; }
    if (patch.intervalHours !== undefined) {
      if (!Number.isSafeInteger(patch.intervalHours) || patch.intervalHours < INTERVAL_MIN_H || patch.intervalHours > INTERVAL_MAX_H) throw bad(`확인 주기는 ${INTERVAL_MIN_H} ~ ${INTERVAL_MAX_H} 시간(정수)입니다`);
      next.intervalHours = patch.intervalHours;
    }
    if (patch.baseUrl !== undefined) { if (typeof patch.baseUrl !== 'string') throw bad('받는 주소는 글자여야 합니다'); next.baseUrl = normBundleUrl(patch.baseUrl); }
  } catch (e) { return { ok: false, status: 400, code: 'invalid', reason: String(e?.message || e).slice(0, 300) }; }
  next.rev = cur.rev + 1;
  atomicWriteFileSync(FILE(), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  _cache = next; _reader.reset();
  for (const fn of listeners) { try { fn(next); } catch { /* 알림 실패가 저장을 깨지 않는다 */ } }
  return { ok: true, value: { ...next } };
}

/**
 * 받는 주소와 그 출처 — 화면 저장값(ui) > env SECFEED_BASE_URL(env) > 업그레이드 패키지 주소에서 유도(package).
 *   …/releases/download/<태그> → …/releases/download/secfeed-bundle · 그 밖은 <주소>/secfeed-bundle(Bareos 번들과 같은 규칙).
 *   유도한 주소도 normBundleUrl 을 지난다 — 못 지나면 url 은 비우고 issue 에 사유(주소 원문은 싣지 않는다).
 * @returns {{ url: string, from: ''|'ui'|'env'|'package', issue?: string }}
 */
export function secfeedSourceInfo(env = process.env, pkgBase = getPackageBaseUrl(), saved = getSecfeedSettings().baseUrl) {
  if (saved) return { url: saved, from: 'ui' };
  let own = '';
  try { own = normBundleUrl(env.SECFEED_BASE_URL); } catch { own = ''; }
  if (own) return { url: own, from: 'env' };
  let b = String(pkgBase || '').trim().slice(0, 600);
  while (b.endsWith('/')) b = b.slice(0, -1);   // 끝 / 제거 — 정규식(/\/+$/)을 쓰지 않는다(루트 CLAUDE.md 정규식 규칙)
  if (!b) return { url: '', from: '' };
  const derived = /\/releases\/download\/[^/]+$/.test(b) ? b.replace(/\/releases\/download\/[^/]+$/, `/releases/download/${BUNDLE_TAG}`) : `${b}/${BUNDLE_TAG}`;
  try { return { url: normBundleUrl(derived), from: 'package' }; } catch (e) {
    return { url: '', from: 'package', issue: `업그레이드 패키지 주소에서 유도한 주소가 주소 판정을 지나지 못했습니다(${String(e?.message || e).split(' — ')[0].slice(0, 120)}) — 설정에서 받는 주소를 따로 적으세요` };
  }
}

/** 시험 전용. */
export function _resetSecfeedSettingsForTest() { _cache = null; _readErr = ''; _loadNote = ''; _reader.reset(); listeners.clear(); }

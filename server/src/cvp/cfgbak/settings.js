/**
 * cvp/cfgbak/settings.js — CVP 설정 백업 설정(v3.60). 파일: CONFIG_DIR/cvp-cfgbak.json(비밀 없음).
 *
 *  - **기본 꺼짐**(opt-in) — 장비 실행 설정을 새로 읽는 기능이다. CVP 수집과 따로 켠다.
 *  - 받는 때(runAt)는 **그 노드의 현지 시각**(엣지 = 법인 현지 · 중앙 직접 = 중앙 시각). 하루 한 번.
 *  - 더한 가림 낱말(extraWords)은 기본 낱말을 **늘리기만** 한다 — 빼는 것은 소유자 등급 + OTP 라우트 하나(saveSettings 는 빼지 않는다).
 *  - 엣지는 중앙 값을 pull 해서 쓴다(applyCentralCfgSettings — 메일 칸은 엣지에 의미가 없어 싣지 않는다).
 *  - 숫자 칸 빈 값 = 이전 값 유지(numOrNull) · 저장 성공 뒤에만 캐시 · 로드 손상은 preserveCorrupt + 로드 오류 표지(배포 라우트가 설정을 싣지 않는다).
 */
import path from 'node:path';
import { config } from '../../config.js';
import { atomicWriteFileSync, preserveCorrupt } from '../../util/atomicWrite.js';
import { makeJsonFileReader, READ_RETRY_MS } from '../../util/jsonFileRead.js';
import { makeSettingsLoadError } from '../../util/settingsLoadError.js';
import { numOrNull } from '../../util/numOrNull.js';
import { clampSetting } from '../../util/clampSetting.js';
import { cleanExtraWords } from './core.js';

const FILE = () => path.join(config.configDir, 'cvp-cfgbak.json');

export const LIMITS = Object.freeze({
  retentionDays: { min: 30, max: 3650, def: 400 },
  maxVersions: { min: 5, max: 1000, def: 60 },
});
export const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const DEFAULT_RUN_AT = '02:00';
export const DEFAULT_MAIL_AT = '09:10';

/** 순수 정규화. */
export function normalizeCfgSettings(input = {}) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {
    enabled: src.enabled === true,
    runAt: TIME_RE.test(String(src.runAt || '')) ? String(src.runAt) : DEFAULT_RUN_AT,
    extraWords: cleanExtraWords(src.extraWords),
    mailDaily: src.mailDaily === true,
    mailAt: TIME_RE.test(String(src.mailAt || '')) ? String(src.mailAt) : DEFAULT_MAIL_AT,
  };
  for (const [k, l] of Object.entries(LIMITS)) out[k] = clampSetting(src[k], l);
  return out;
}

/**
 * 패치 병합(순수). 낱말은 **더하기만**(지금 목록 ∪ 새 목록) — 빼는 것은 removeWords 하나.
 * @returns {{ next:object, removedIgnored:string[] }} removedIgnored = 패치에서 빠졌지만 지우지 않은 낱말(화면이 '빼기는 따로' 라 말한다)
 */
export function mergeCfgSettings(cur, patch = {}) {
  const p = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
  const next = { ...cur };
  for (const k of ['enabled', 'mailDaily']) if (typeof p[k] === 'boolean') next[k] = p[k];
  for (const k of ['runAt', 'mailAt']) if (typeof p[k] === 'string' && TIME_RE.test(p[k].trim())) next[k] = p[k].trim();
  for (const [k, l] of Object.entries(LIMITS)) {
    const n = numOrNull(p[k]);
    if (n == null) continue;
    next[k] = clampSetting(n, l);
  }
  let removedIgnored = [];
  if (Array.isArray(p.extraWords)) {
    const add = cleanExtraWords(p.extraWords);
    removedIgnored = (cur.extraWords || []).filter((w) => !add.includes(w));
    next.extraWords = cleanExtraWords([...(cur.extraWords || []), ...add]);
  }
  return { next: normalizeCfgSettings(next), removedIgnored };
}

let _cache = null;
const _reader = makeJsonFileReader(() => FILE(), { parse: (t) => t, preserve: false, tag: 'cvp-cfgbak' });
// 확정은 보존을 최대값으로(기본값으로 확정한 직후의 정리가 긴 이력을 지우지 않게 — cvp/settings.js 와 같은 판단)
const _loadErr = makeSettingsLoadError(() => FILE(), { label: 'CVP 설정 백업 설정 — 확정 시 보존은 최대값(이력을 지우지 않음)', confirm: () => saveCfgSettings({ retentionDays: LIMITS.retentionDays.max, maxVersions: LIMITS.maxVersions.max }) });
export function cfgSettingsLoadError() { loadCfgSettings(); return _loadErr.get(); }
export function loadCfgSettings() {
  if (_cache) return { ..._cache, extraWords: [..._cache.extraWords] };
  let raw = {};
  const rr = _reader.read();
  if (rr.kind === 'read-error') { _loadErr.readError(rr.error, { retryMs: READ_RETRY_MS }); return normalizeCfgSettings({}); }
  if (rr.kind === 'missing') _loadErr.missing();
  else {
    try {
      raw = JSON.parse(rr.value);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('객체가 아닌 JSON 값');
      _loadErr.ok();
    } catch (e) { _loadErr.corrupt(e); preserveCorrupt(FILE(), e?.message); raw = {}; }
  }
  _cache = normalizeCfgSettings(raw);
  return { ..._cache, extraWords: [..._cache.extraWords] };
}

const _listeners = new Set();
export function onCfgSettingsChange(cb) { _listeners.add(cb); return () => _listeners.delete(cb); }
function notify() { for (const cb of _listeners) { try { cb(); } catch { /* 리스너 실패가 저장을 막지 않는다 */ } } }

function write(next) {
  atomicWriteFileSync(FILE(), JSON.stringify({ version: 1, ...next }, null, 2), { mode: 0o600 });
  _cache = next;
  _loadErr.ok();
}

/** 관리자 저장(낱말은 더하기만). */
export function saveCfgSettings(patch = {}) {
  const cur = loadCfgSettings();
  const { next, removedIgnored } = mergeCfgSettings(cur, patch);
  write(next);
  if (JSON.stringify(cur) !== JSON.stringify(next)) notify();
  return { settings: { ...next }, removedIgnored };
}

/** 낱말 빼기(소유자 등급 + OTP 라우트만 부른다). 없는 낱말은 무시하고 실제로 뺀 것을 돌려준다. */
export function removeCfgWords(words = []) {
  const cur = loadCfgSettings();
  const drop = new Set((Array.isArray(words) ? words : []).map((w) => String(w || '').trim().toLowerCase()));
  const removed = cur.extraWords.filter((w) => drop.has(w));
  if (!removed.length) return { settings: cur, removed };
  const next = normalizeCfgSettings({ ...cur, extraWords: cur.extraWords.filter((w) => !drop.has(w)) });
  write(next);
  notify();
  return { settings: { ...next }, removed };
}

/** 엣지에 내려보내는 몫(메일 칸 제외). */
export function edgeCfgSettingsOf(s) {
  return { enabled: s.enabled === true, runAt: s.runAt, extraWords: [...(s.extraWords || [])], retentionDays: s.retentionDays, maxVersions: s.maxVersions };
}

/** 엣지: 중앙 값 적용(같으면 쓰지 않는다). 낱말은 중앙 값 **그대로**(중앙이 원천 — 엣지에서 빼는 경로는 없다). */
export function applyCentralCfgSettings(remote) {
  if (!remote || typeof remote !== 'object' || Array.isArray(remote)) return false;
  if (String(process.env.CVP_SETTINGS_LOCAL || '') === '1') return false;
  const cur = loadCfgSettings();
  const next = normalizeCfgSettings({ ...cur, ...edgeCfgSettingsOf(normalizeCfgSettings({ ...cur, ...remote })) });
  if (JSON.stringify(next) === JSON.stringify(cur)) return false;
  write(next);
  notify();
  return true;
}

export function _resetCfgSettingsForTest() { _cache = null; _loadErr.ok(); _reader.reset(); }

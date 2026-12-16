/**
 * cvp/flow/settings.js — ⑪ 트래픽 흐름(sFlow · IPFIX · NetFlow v9) 설정(v3.62). 파일: CONFIG_DIR/cvp-flow.json(비밀 없음).
 *
 * 사용자 결정(2026-12-01): 수집 = **sFlow + IPFIX 둘 다** · 스위치 설정은 **네트워크 담당자가 CVP 에서**(포탈은 문구 안내 · 수신 점검만) ·
 *   보관 = **엣지 30일 · 중앙 400일**(중앙은 시간 단위 90일 + 하루 단위 400일 — 그 뒤는 하루 묶음).
 *
 *  - **기본 꺼짐**(opt-in) — 켜면 그 노드가 UDP 포트를 연다(포탈의 첫 수신 소켓). 끄면 소켓을 닫는다.
 *  - 받는 송신원은 **이 노드 몫 CVP 장비의 관리 IP 만**(receiver.js 허용 목록). 그 밖의 주소(extraSources)를 **더하는** 것은
 *    소유자 등급 + 본인 OTP 라우트 하나(routes/api/cvpFlow.js) — saveFlowSettings 는 더하지 않는다(cfgbak 낱말 빼기와 같은 모양 — 넓히는 쪽이 무겁다).
 *    빼는 것(좁히기)은 관리자 저장으로 된다.
 *  - 표본 비율을 모르는 IPFIX · NetFlow(ipfixDefaultRate): 비워 두면 보정하지 않고 '표본 비율 모름' 으로 밝힌다(1 을 지어내지 않는다).
 *  - 엣지는 중앙 값을 pull 해서 쓴다(applyCentralFlowSettings — 중앙 보관 칸은 싣지 않는다). CVP_SETTINGS_LOCAL=1 이면 현장 값을 지킨다.
 *  - 숫자 칸 빈 값 = 이전 값 유지(clampSetting) · 저장 성공 뒤에만 캐시 · 로드 손상은 preserveCorrupt + 로드 오류 표지(배포가 설정을 싣지 않는다).
 */
import path from 'node:path';
import { config } from '../../config.js';
import { atomicWriteFileSync, preserveCorrupt } from '../../util/atomicWrite.js';
import { makeJsonFileReader, READ_RETRY_MS } from '../../util/jsonFileRead.js';
import { makeSettingsLoadError } from '../../util/settingsLoadError.js';
import { numOrNull } from '../../util/numOrNull.js';
import { clampSetting } from '../../util/clampSetting.js';
import { ipToNum, numToIp } from '../../util/ipv4.js';
import { cleanSource, cleanSources, cleanNode, sourceKey, ALL_NODES, SOURCES_MAX, SOURCE_PREFIX_MIN } from './sources.js';

export { cleanSource, cleanSources, SOURCES_MAX, SOURCE_PREFIX_MIN };

const FILE = () => path.join(config.configDir, 'cvp-flow.json');

export const LIMITS = Object.freeze({
  sflowPort: { min: 0, max: 65535, def: 6343 },
  ipfixPort: { min: 0, max: 65535, def: 4739 },
  maxPps: { min: 100, max: 20_000, def: 2_000 },
  fineHours: { min: 6, max: 168, def: 48 },
  edgeHourlyDays: { min: 7, max: 400, def: 30 },
  // 중앙 시간 구간: 7일 이하 조회 · 하루 묶음 만들기 · 늦게 온 엣지 구간 받기에 쓴다(7일 넘는 조회는 하루 묶음) — 기본 30일(엣지 시간 보관과 같게 · 실측 구간당 약 36KB · 법인 28곳 약 0.7GB)
  centralHourlyDays: { min: 8, max: 400, def: 30 },
  centralDailyDays: { min: 30, max: 1825, def: 400 },
});
export const RATE_MAX = 1_000_000;
/** 1024 아래 포트는 서비스 계정이 열 수 없다(루트 권한) — 0(끄기)만 예외. */
export const PORT_MIN = 1024;

/** 받을 주소: 모든 IPv4 · 모든 IPv6 · 정규형 IPv4 하나. */
export function cleanBind(v) {
  const s = String(v ?? '').trim();
  if (s === '0.0.0.0' || s === '::') return s;
  const n = ipToNum(s);
  return n != null && numToIp(n) === s ? s : null;
}

const portOf = (v, l) => {
  const n = clampSetting(v, l);
  return n === 0 || n >= PORT_MIN ? n : l.def;
};

/** 순수 정규화. */
export function normalizeFlowSettings(input = {}) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const rate = numOrNull(src.ipfixDefaultRate);
  const out = {
    enabled: src.enabled === true,
    bind: cleanBind(src.bind) || '0.0.0.0',
    extraSources: cleanSources(src.extraSources),
    ipfixDefaultRate: rate != null && Number.isInteger(rate) && rate >= 1 && rate <= RATE_MAX ? rate : null,
  };
  for (const [k, l] of Object.entries(LIMITS)) out[k] = k.endsWith('Port') ? portOf(src[k], l) : clampSetting(src[k], l);
  if (out.sflowPort && out.sflowPort === out.ipfixPort) out.ipfixPort = 0;   // 같은 포트 둘은 열 수 없다 — IPFIX 쪽을 끈다(화면이 밝힌다)
  return out;
}

/**
 * 패치 병합(순수). extraSources 는 **좁히기만**(지금 목록 ∩ 패치) — 더하는 것은 addFlowSources 하나(소유자 등급 + OTP).
 * ipfixDefaultRate 는 null(명시) 로 지울 수 있다.
 * @returns {{ next:object, addIgnored:string[] }} addIgnored = 패치에 새로 있었지만 더하지 않은 송신원(화면이 '더하기는 따로' 라 말한다)
 */
export function mergeFlowSettings(cur, patch = {}) {
  const p = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
  const next = { ...cur };
  if (typeof p.enabled === 'boolean') next.enabled = p.enabled;
  if (p.bind !== undefined) { const b = cleanBind(p.bind); if (b) next.bind = b; }
  if (p.ipfixDefaultRate === null) next.ipfixDefaultRate = null;
  else if (p.ipfixDefaultRate !== undefined) { const r = numOrNull(p.ipfixDefaultRate); if (r != null && Number.isInteger(r) && r >= 1 && r <= RATE_MAX) next.ipfixDefaultRate = r; }
  for (const [k, l] of Object.entries(LIMITS)) {
    const n = numOrNull(p[k]);
    if (n == null) continue;
    next[k] = k.endsWith('Port') ? portOf(n, l) : clampSetting(n, l);
  }
  let addIgnored = [];
  if (Array.isArray(p.extraSources)) {
    const want = new Set(cleanSources(p.extraSources).map(sourceKey));
    const have = new Set((cur.extraSources || []).map(sourceKey));
    addIgnored = cleanSources(p.extraSources).filter((x) => !have.has(sourceKey(x))).map((x) => x.src);
    next.extraSources = (cur.extraSources || []).filter((x) => want.has(sourceKey(x)));
  }
  return { next: normalizeFlowSettings(next), addIgnored };
}

let _cache = null;
const _reader = makeJsonFileReader(() => FILE(), { parse: (t) => t, preserve: false, tag: 'cvp-flow' });
// 확정은 '꺼짐 · 기본값'(수신 소켓을 열지 않는다 — 넓히는 쪽으로 확정하지 않는다)
const _loadErr = makeSettingsLoadError(() => FILE(), { label: 'CVP 트래픽 흐름 설정 — 확정 시 꺼짐(수신 포트를 열지 않음)', confirm: () => saveFlowSettings({ enabled: false }) });
export function flowSettingsLoadError() { loadFlowSettings(); return _loadErr.get(); }
const copy = (s) => ({ ...s, extraSources: s.extraSources.map((e) => ({ ...e })) });
export function loadFlowSettings() {
  if (_cache) return copy(_cache);
  let raw = {};
  const rr = _reader.read();
  // 읽기 오류 · 손상 = 꺼짐(기본값) — 못 읽은 설정으로 포트를 열지 않는다
  if (rr.kind === 'read-error') { _loadErr.readError(rr.error, { retryMs: READ_RETRY_MS }); return normalizeFlowSettings({}); }
  if (rr.kind === 'missing') _loadErr.missing();
  else {
    try {
      raw = JSON.parse(rr.value);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('객체가 아닌 JSON 값');
      _loadErr.ok();
    } catch (e) { _loadErr.corrupt(e); preserveCorrupt(FILE(), e?.message); raw = {}; }
  }
  _cache = normalizeFlowSettings(raw);
  return copy(_cache);
}

const _listeners = new Set();
export function onFlowSettingsChange(cb) { _listeners.add(cb); return () => _listeners.delete(cb); }
function notify() { for (const cb of _listeners) { try { cb(); } catch { /* 리스너 실패가 저장을 막지 않는다 */ } } }

function write(next) {
  atomicWriteFileSync(FILE(), JSON.stringify({ version: 1, ...next }, null, 2), { mode: 0o600 });
  _cache = next;
  _loadErr.ok();
}

/** 관리자 저장(송신원은 좁히기만). */
export function saveFlowSettings(patch = {}) {
  const cur = loadFlowSettings();
  const { next, addIgnored } = mergeFlowSettings(cur, patch);
  write(next);
  if (JSON.stringify(cur) !== JSON.stringify(next)) notify();
  return { settings: copy(next), addIgnored };
}

/** 송신원 더하기(소유자 등급 + OTP 라우트만 부른다). node = '*' 모든 노드 · '' 중앙 · 엣지 이름. 형식이 틀린 항목은 rejected 로 돌려준다. */
export function addFlowSources(list = [], { node = ALL_NODES } = {}) {
  const cur = loadFlowSettings();
  const nd = cleanNode(node);
  const raw = (Array.isArray(list) ? list : []).slice(0, SOURCES_MAX * 2);
  if (nd == null) return { settings: cur, added: [], rejected: raw.map((x) => String(x ?? '').slice(0, 64)), badNode: true };
  const rejected = raw.filter((x) => cleanSource(x) == null).map((x) => String(x ?? '').slice(0, 64));
  const have = new Set(cur.extraSources.map(sourceKey));
  const add = cleanSources(raw.map((x) => ({ src: x, node: nd }))).filter((x) => !have.has(sourceKey(x)));
  if (!add.length) return { settings: cur, added: [], rejected };
  const next = normalizeFlowSettings({ ...cur, extraSources: [...cur.extraSources, ...add] });
  const got = new Set(next.extraSources.map(sourceKey));
  const added = add.filter((x) => got.has(sourceKey(x))).map((x) => x.src);
  write(next);
  notify();
  return { settings: copy(next), added, rejected, ...(added.length < add.length ? { capped: add.length - added.length } : {}) };
}

/** 엣지에 내려보내는 몫(중앙 보관 칸 제외). 송신원은 **그 엣지 몫만**('*' + 그 엣지 이름 — 점검 보안 F7). */
export function edgeFlowSettingsOf(s, agent = null) {
  const me = String(agent ?? '').toLowerCase();
  return {
    // 받을 주소(bind)는 내려보내지 않는다 — 노드마다 다른 값이라 중앙 주소가 엣지에 가면 그 엣지는 포트를 못 연다(반증 W2). 엣지는 자기 값(기본 0.0.0.0)
    enabled: s.enabled === true, sflowPort: s.sflowPort, ipfixPort: s.ipfixPort,
    extraSources: (s.extraSources || []).filter((e) => e.node === ALL_NODES || (agent != null && e.node !== '' && String(e.node).toLowerCase() === me)).map((e) => ({ ...e })),
    ipfixDefaultRate: s.ipfixDefaultRate, maxPps: s.maxPps, fineHours: s.fineHours, edgeHourlyDays: s.edgeHourlyDays,
  };
}

/** 엣지: 중앙 값 적용(같으면 쓰지 않는다). 송신원은 중앙 값 **그대로**(중앙이 원천 — 더하는 게이트는 중앙에 있다). */
export function applyCentralFlowSettings(remote) {
  if (!remote || typeof remote !== 'object' || Array.isArray(remote)) return false;
  if (String(process.env.CVP_SETTINGS_LOCAL || '') === '1') return false;
  const cur = loadFlowSettings();
  // 중앙이 이미 이 엣지 몫으로 걸러 보냈다 — 다시 거르지 않는다(엣지 이름 표기가 달라도 잃지 않게)
  const r = normalizeFlowSettings({ ...cur, ...remote });
  const next = normalizeFlowSettings({ ...cur, ...edgeFlowSettingsOf(r), extraSources: r.extraSources });
  if (JSON.stringify(next) === JSON.stringify(cur)) return false;
  write(next);
  notify();
  return true;
}

export function _resetFlowSettingsForTest() { _cache = null; _loadErr.ok(); _reader.reset(); }

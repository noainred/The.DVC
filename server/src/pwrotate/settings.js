/**
 * pwrotate/settings.js — 이 기능의 설정(비밀 없음). `pwrotate-settings.json`(설정 폴더 · 원자적 쓰기 · 손상 보존).
 *
 *  · 못 읽으면 **엄격한 기본값**으로 돈다(2인 승인 켬 · 시도 상한 낮음) — 손상을 '느슨한 설정' 으로 읽지 않는다.
 *  · 회차는 시작할 때 이 값을 **사본으로 고정**한다(진행 중인 회차의 2인 승인을 설정 변경으로 끌 수 없다 — 설계 §4-1).
 *  · 여기에는 비밀번호 · 문구 · 씨앗을 두지 않는다.
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { readJsonFile } from '../util/jsonFileRead.js';
import { normalizeComplexity, minLenGiven, MIN_LEN_FLOOR, MAX_LEN_CEIL, DEFAULT_COMPLEXITY, directoryAccountsIn, DIRECTORY_ACCOUNT_TEXT } from './policy.js';
import { ACCOUNT_RE } from './linux.js';
import { WIN_ACCOUNT_RE } from './windows.js';

const FILE = () => path.join(config.configDir, 'pwrotate-settings.json');

export const LIMITS = Object.freeze({
  batchSize: [1, 10], perAccountTries: [1, 3], perTargetTries: [1, 5], tryWindowMin: [15, 1440], concurrency: [1, 8], revealSeconds: [10, 120],
  pilotMax: 200, waves: 6, accounts: 6, winrmPort: [1, 65535],
  minLen: [MIN_LEN_FLOOR, MAX_LEN_CEIL], reverifyHours: [0, 168], breaker: Object.freeze({ consecutive: [2, 20], sameReason: [2, 50], minSample: [5, 200], failPct: [5, 90] }),   // v3.116: 화면이 이 범위를 읽는다(웹에 같은 숫자를 박지 않는다)
  pilotSharePct: 10, pilotFloor: 5,   // 2인 승인이 켜진 회차의 시험 대수 상한 — 대상의 10%(적어도 5대)까지(v3.93)
  policyMaxAgeDays: [0, 3650],        // 정책 준수 현황 — 난수 비밀번호를 ‘오래됨’ 으로 보는 날수(0 = 나이를 보지 않음)
  tzByCorp: 100,                      // 법인별 시간대 지도의 법인 수 상한(v3.118 — 화면이 이 값을 읽는다)
});
export const DEFAULTS = Object.freeze({
  twoPerson: true,                    // 마지막(전체) 단계 2인 승인 — 기본 켬(2026-12-16 사용자 결정)
  waves: [5, 25, 100],                // 시험 뒤 단계별 누적 비율(%)
  batchSize: 10, concurrency: 4,
  perAccountTries: 2, perTargetTries: 3, tryWindowMin: 60,   // 잠금 방지 시도 예산(§4-1 H4)
  winMode: 'change',                  // Windows: 'change'(이전 값 → 새 값) | 'reset'(재설정 — DPAPI 로 보호된 자료를 잃을 수 있다)
  revert: true,
  credSync: true,                     // 검증 뒤 포탈 저장 계정 자동 갱신(2026-12-16 사용자 결정)
  window: { enabled: false, start: '22:00', end: '06:00', tz: 'Asia/Seoul', tzByCorp: {} },   // 변경 허용 시간(법인 시간대 기준 — 법인별 시간대는 tzByCorp)
  reverifyHours: 24,                  // 변경 뒤 재검증까지의 시간(0 = 자동 재검증 안 함)
  breaker: { consecutive: 3, sameReason: 5, minSample: 10, failPct: 30 },
  complexity: { ...DEFAULT_COMPLEXITY },
  linuxLogin: ['root', 'admin'], winLogin: ['Administrator'],
  revealSeconds: 30,
  policyMaxAgeDays: 90,               // 바꾼 지 이만큼 지나면 정책 준수 현황에 ‘난수지만 오래됨’(표시만 — 자동으로 바꾸지 않는다)
  winrmPort: 5986,                    // 물리 Windows 서버의 WinRM(HTTPS) 포트(v3.93)
});

const clampInt = (v, [lo, hi], d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && typeof v !== 'boolean' && v !== '' && v != null ? Math.min(hi, Math.max(lo, n)) : d; };
export const validTz = (tz) => { if (typeof tz !== 'string' || !/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(tz)) return false; try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };
/**
 * 법인별 시간대 지도의 열쇠로 쓸 수 없는 이름(v3.118 점검 결함 7 — 재현): 지도는 평범한 객체라 `__proto__` · `constructor` · `prototype` 을 열쇠로 읽으면
 * 그 법인의 줄이 아니라 객체의 원형 쪽 값이 나온다(`'constructor' in map` 은 늘 참 — 새로 넣는 법인 검사를 건너뛰었다). 앞뒤 공백이 붙은 열쇠는 어느 법인 id 와도 맞지 않는 채 남는다.
 */
const TZ_KEY_FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
export const tzCorpKeyOk = (k) => typeof k === 'string' && !!k && k.length <= 128 && k === k.trim() && !TZ_KEY_FORBIDDEN.has(k);
/** 법인의 시간대(설정에 없으면 기본 시간대). **자기 칸만** 본다(`Object.hasOwn` — 원형의 `constructor` 같은 이름을 그 법인의 시간대로 읽지 않는다). */
export const tzOfCorp = (win, corp) => {
  const m = win?.tzByCorp;
  const own = m && typeof m === 'object' && typeof corp === 'string' && Object.hasOwn(m, corp) && typeof m[corp] === 'string' ? m[corp] : '';
  return own || win?.tz || 'Asia/Seoul';
};
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
/**
 * 새 값 기준의 부분 입력 — **값이 온 칸만**(v3.116 점검 D3). 최소 길이가 '' · null · boolean 이면 지금 값을 유지한다(예전에는 하한 8자로 내려갔다 —
 * 약화 판정(`complexity-weaker`)은 걸렸지만 단독 소유자 설치는 그대로 적용됐다). 문자 종류는 boolean 일 때만.
 */
function complexityPatch(c) {
  const out = {};
  if (!c) return out;
  if (minLenGiven(c.minLen)) out.minLen = c.minLen;
  for (const k of ['upper', 'lower', 'digit', 'special']) if (typeof c[k] === 'boolean') out[k] = c[k];
  return out;
}

/**
 * 입력 → 정규화(순수). 모르는 키는 버리고, 범위를 벗어나면 상한 · 하한으로.
 * **안 준 칸은 base(지금 저장된 값)를 유지한다** — 묶음(window · breaker · complexity) 안의 칸도 하나씩(v3.94: 예전에는 window 에 시작 시각만 보내면
 * enabled 가 꺼졌고, breaker · complexity 의 안 준 칸은 지금 값이 아니라 기본값으로 돌아갔다).
 */
export function normalizeSettings(input = {}, base = DEFAULTS) {
  const o = input && typeof input === 'object' ? input : {};
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
  const waves = Array.isArray(o.waves) ? [...new Set(o.waves.map((n) => Math.floor(Number(n))).filter((n) => n >= 1 && n <= 100))].sort((a, b) => a - b).slice(0, LIMITS.waves) : [...base.waves];
  if (!waves.length || waves[waves.length - 1] !== 100) waves.push(100);
  const accts = (arr, re, d) => (Array.isArray(arr) ? [...new Set(arr.map((a) => String(a ?? '').trim()).filter((a) => re.test(a)))].slice(0, LIMITS.accounts) : [...d]);
  const bw = obj(base.window) || DEFAULTS.window; const w = obj(o.window) || {};
  const bb = obj(base.breaker) || DEFAULTS.breaker; const b = obj(o.breaker) || {};
  const tzMap = (m) => Object.fromEntries(Object.entries(obj(m) || {}).filter(([k, v]) => tzCorpKeyOk(k) && validTz(v)).slice(0, LIMITS.tzByCorp));
  const linuxLogin = accts(o.linuxLogin, ACCOUNT_RE, base.linuxLogin);
  const winLogin = accts(o.winLogin, WIN_ACCOUNT_RE, base.winLogin);
  const keep = (arr, d) => (arr.length ? arr : (Array.isArray(d) && d.length ? [...d] : null));
  return {
    twoPerson: typeof o.twoPerson === 'boolean' ? o.twoPerson : base.twoPerson,
    waves,
    batchSize: clampInt(o.batchSize, LIMITS.batchSize, base.batchSize),
    concurrency: clampInt(o.concurrency, LIMITS.concurrency, base.concurrency),
    perAccountTries: clampInt(o.perAccountTries, LIMITS.perAccountTries, base.perAccountTries),
    perTargetTries: clampInt(o.perTargetTries, LIMITS.perTargetTries, base.perTargetTries),
    tryWindowMin: clampInt(o.tryWindowMin, LIMITS.tryWindowMin, base.tryWindowMin),
    winMode: o.winMode === 'reset' ? 'reset' : o.winMode === 'change' ? 'change' : base.winMode,
    revert: typeof o.revert === 'boolean' ? o.revert : base.revert,
    credSync: typeof o.credSync === 'boolean' ? o.credSync : base.credSync,
    window: {
      enabled: typeof w.enabled === 'boolean' ? w.enabled : bw.enabled === true,
      start: HHMM.test(w.start) ? w.start : HHMM.test(bw.start) ? bw.start : DEFAULTS.window.start,
      end: HHMM.test(w.end) ? w.end : HHMM.test(bw.end) ? bw.end : DEFAULTS.window.end,
      tz: validTz(w.tz) ? w.tz : validTz(bw.tz) ? bw.tz : DEFAULTS.window.tz,
      tzByCorp: tzMap(obj(w.tzByCorp) ? w.tzByCorp : bw.tzByCorp),   // 지도는 통째로 바꾼다(법인 하나를 지우려면 지도를 다시 보낸다) — 안 주면 유지
    },
    reverifyHours: clampInt(o.reverifyHours, LIMITS.reverifyHours, base.reverifyHours),
    breaker: {
      consecutive: clampInt(b.consecutive, LIMITS.breaker.consecutive, clampInt(bb.consecutive, LIMITS.breaker.consecutive, DEFAULTS.breaker.consecutive)), sameReason: clampInt(b.sameReason, LIMITS.breaker.sameReason, clampInt(bb.sameReason, LIMITS.breaker.sameReason, DEFAULTS.breaker.sameReason)),
      minSample: clampInt(b.minSample, LIMITS.breaker.minSample, clampInt(bb.minSample, LIMITS.breaker.minSample, DEFAULTS.breaker.minSample)), failPct: clampInt(b.failPct, LIMITS.breaker.failPct, clampInt(bb.failPct, LIMITS.breaker.failPct, DEFAULTS.breaker.failPct)),
    },
    complexity: normalizeComplexity({ ...(obj(base.complexity) || {}), ...complexityPatch(obj(o.complexity)) }),
    linuxLogin: keep(linuxLogin, base.linuxLogin) || [...DEFAULTS.linuxLogin],
    winLogin: keep(winLogin, base.winLogin) || [...DEFAULTS.winLogin],
    revealSeconds: clampInt(o.revealSeconds, LIMITS.revealSeconds, base.revealSeconds),
    policyMaxAgeDays: clampInt(o.policyMaxAgeDays, LIMITS.policyMaxAgeDays, base.policyMaxAgeDays ?? DEFAULTS.policyMaxAgeDays),
    winrmPort: clampInt(o.winrmPort, LIMITS.winrmPort, base.winrmPort),
  };
}

/**
 * 저장 요청의 **형식 검사**(순수 — 파일 · 원장 · 등록부를 읽지 않는다. v3.118). 문제가 있으면 400 오류 객체, 없으면 null.
 *   라우트가 OTP 확인 **앞**에서 부르고(형식이 틀린 요청에 1회용 OTP 를 쓰지 않게), `proposeSettings` · `saveSettings` 도 같은 함수를 지난다(판정 하나).
 *  · 디렉터리(도메인) 계정 꼴 — 말없이 걸러 기본 계정으로 바꾸지 않는다(v3.94).
 *  · 시간대(기본 · 법인별) — 예전에는 틀린 IANA 이름을 말없이 걸렀다: 법인 줄이 저장되지 않은 채 '저장했습니다' 로 답했고 그 법인은 기본 시간대로 돌았다.
 *    칸이 **왔을 때만** 본다(안 준 칸은 지금 값 유지 — normalizeSettings 규칙 그대로). 법인이 등록부에 있는지는 여기서 보지 않는다(등록부를 읽는 검사 — 라우트가 OTP 뒤에).
 */
export function settingsFormatIssue(input) {
  const err = (reason, code) => Object.assign(new Error(reason), { status: 400, expose: true, code });
  if (!input || typeof input !== 'object' || Array.isArray(input)) return err('설정 값(settings)이 없거나 형식이 아닙니다 — 저장하지 않았습니다', 'bad-input');
  { const bad = [...directoryAccountsIn(input.linuxLogin), ...directoryAccountsIn(input.winLogin)]; if (bad.length) return err(DIRECTORY_ACCOUNT_TEXT, 'directory-account'); }
  const w = input.window;
  if (w == null) return null;
  if (typeof w !== 'object' || Array.isArray(w)) return err('허용 시간 창(window)의 형식이 올바르지 않습니다 — 저장하지 않았습니다', 'bad-input');
  const show = (v) => (typeof v === 'string' ? v.slice(0, 40) : '글자가 아님');
  if (w.tz != null && w.tz !== '' && !validTz(w.tz)) return err(`기본 시간대를 알 수 없습니다(${show(w.tz)}) — IANA 이름으로 넣으세요(예: Asia/Seoul). 저장하지 않았습니다`, 'bad-timezone');
  // 창의 시작 · 끝(결함 10 — 재현): 예전에는 HH:MM 이 아닌 값을 말없이 버리고 지금 값을 유지한 채 '저장했습니다' 로 답했다. 칸이 **왔을 때만** 본다(없음 · null = 지금 값 유지).
  for (const [k, label] of [['start', '시작'], ['end', '끝']]) {
    if (w[k] != null && !(typeof w[k] === 'string' && HHMM.test(w[k]))) return err(`허용 시간 창의 ${label} 시각이 올바르지 않습니다(${show(w[k]) || '빈 값'}) — 24시간 HH:MM 으로 넣으세요(예: 22:00). 저장하지 않았습니다`, 'bad-time');
  }
  if (w.tzByCorp == null) return null;
  if (typeof w.tzByCorp !== 'object' || Array.isArray(w.tzByCorp)) return err('법인별 시간대(tzByCorp)의 형식이 올바르지 않습니다 — 저장하지 않았습니다', 'bad-input');
  const entries = Object.entries(w.tzByCorp);
  if (entries.length > LIMITS.tzByCorp) return err(`법인별 시간대는 ${LIMITS.tzByCorp}곳까지입니다 — 저장하지 않았습니다`, 'bad-input');
  for (const [corp, tz] of entries) {
    if (!corp || corp.length > 128) return err('법인별 시간대에 법인 값이 비었거나 너무 깁니다 — 저장하지 않았습니다', 'bad-input');
    if (!tzCorpKeyOk(corp)) return err('법인별 시간대의 법인 값이 올바르지 않습니다(앞뒤 공백 · 쓸 수 없는 이름) — 저장하지 않았습니다', 'bad-input');
    if (!validTz(tz)) return err(`법인별 시간대를 알 수 없습니다(${corp.slice(0, 60)}: ${show(tz)}) — IANA 이름으로 넣으세요(예: Europe/Warsaw). 저장하지 않았습니다`, 'bad-timezone');
  }
  return null;
}

let _loadError = null;
export const settingsLoadError = () => _loadError;

export function loadSettings() {
  const f = FILE();
  // 읽기 단계는 공용 판정(util/jsonFileRead.js)으로 가른다 — 없음(ENOENT) · 읽기 오류(권한 · I/O — 원본 그대로) · 손상(옆에 보존)
  const r = readJsonFile(f);
  if (r.kind === 'ok') { _loadError = null; return normalizeSettings(r.value); }
  if (r.kind === 'missing') { _loadError = null; return normalizeSettings({}); }
  _loadError = r.kind === 'corrupt'
    ? { at: Date.now(), reason: '설정 파일을 읽지 못해 엄격한 기본값으로 동작합니다(손상본은 옆에 보존했습니다)' }
    : { at: Date.now(), reason: `설정 파일을 읽지 못해 엄격한 기본값으로 동작합니다(${String(r.error?.code || '읽기 오류').slice(0, 32)}) — 원본은 그대로 둡니다` };
  return normalizeSettings({});
}

export function saveSettings(input) {
  // 읽기 오류(권한 · I/O)로 못 읽은 원본을 기본값 위에 덮어쓰지 않는다(반증 v3.93-3 — 화면은 버튼만 잠갔다). 손상본은 이미 옆에 보존돼 새로 저장해도 된다.
  { const r = readJsonFile(FILE()); if (r.kind !== 'ok' && r.kind !== 'missing' && r.kind !== 'corrupt') throw Object.assign(new Error('설정 파일을 읽지 못해 저장하지 않습니다 — 원본을 덮어쓰지 않도록 파일 권한 · 상태를 먼저 확인하세요'), { status: 503, code: 'settings-unreadable' }); }
  // 디렉터리(도메인) 계정 꼴은 말없이 걸러 기본 계정으로 바꾸지 않고 거절한다(v3.94 — 사람이 넣은 줄 알게)
  // 시간대(기본 · 법인별)도 같다(v3.118 — 판정은 settingsFormatIssue 하나)
  { const issue = settingsFormatIssue(input ?? {}); if (issue) throw issue; }
  const next = normalizeSettings(input, loadSettings());
  atomicWriteFileSync(FILE(), JSON.stringify(next, null, 2), { mode: 0o600 });
  _loadError = null;
  return next;
}

/* ── 약화하는 변경은 다른 소유자의 승인(v3.94 — 사용자 결정 '권장안') ─────────────────── */

export const SETTINGS_APPROVAL_TTL_MS = 30 * 60_000;
export const WEAKEN_TEXT = Object.freeze({
  'two-person-off': '전체 단계 2인 승인을 끕니다',
  'waves-fewer': '단계 수를 줄입니다',
  'waves-ratio-up': '단계의 누적 비율을 올립니다(한 단계에 더 많은 서버)',
  'tries-up': '시도 상한(계정당 · 서버당)을 올립니다',
  'try-window-shorter': '시도를 세는 시간 창을 줄입니다(같은 시간에 더 많은 시도)',
  'breaker-looser': '차단기 기준을 완화합니다',
  'window-off': '변경 허용 시간 창을 끕니다',
  'complexity-weaker': '새 값 기준(최소 길이 · 문자 종류)을 낮춥니다',
  'window-moved': '변경 허용 시간 창을 넓히거나 옮깁니다(시각 · 시간대 — 전에는 막히던 시각에 변경이 나갑니다)',
  'revert-off': '검증 실패 때 되돌리기를 끕니다',
  'reverify-off': '변경 뒤 자동 재검증을 끕니다',
  'win-reset': 'Windows 를 재설정 방식으로 바꿉니다(이전 값 확인 없이 덮어씁니다)',
});

/** 승인 없이 닿는 최대 누적 비율 — 마지막 단계(2인 승인) 앞의 값. 단계가 하나뿐이면 0(전부 승인 단계). */
const unapprovedMax = (w) => (w.length >= 2 ? w[w.length - 2] : 0);
const minOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** 창 안인 분(0~1439)인가 — inWindow 와 같은 규칙(start <= end 면 [start, end), 아니면 자정을 넘는다). */
const minuteIn = (win, m) => { const s = minOf(win.start); const e = minOf(win.end); return s <= e ? (m >= s && m < e) : (m >= s || m < e); };
/** 허용 창이 넓어지거나 옮겨졌는가 — 전에는 막히던 시각이 하나라도 열리면 참. 시간대(기본 · 법인별)가 달라져도 참(같은 시각 문자열이 다른 실제 시각이 된다). */
function windowMoved(bw, nw) {
  if (bw.tz !== nw.tz || JSON.stringify(Object.entries(bw.tzByCorp || {}).sort()) !== JSON.stringify(Object.entries(nw.tzByCorp || {}).sort())) return true;
  if (bw.start === nw.start && bw.end === nw.end) return false;
  for (let m = 0; m < 1440; m += 1) if (minuteIn(nw, m) && !minuteIn(bw, m)) return true;
  return false;
}

/** 바뀌는 칸 전부(순수 — 승인자가 볼 것). 묶음은 한 단계만 편다. 값은 설정뿐이라 비밀이 없다. */
export function settingsDiff(before, next) {
  const out = [];
  const show = (v) => (Array.isArray(v) ? v.join(', ') : v && typeof v === 'object' ? JSON.stringify(v) : String(v));
  const walk = (b, n, prefix, deep) => {
    for (const k of [...new Set([...Object.keys(b || {}), ...Object.keys(n || {})])].sort()) {
      const bv = b?.[k]; const nv = n?.[k];
      if (JSON.stringify(bv) === JSON.stringify(nv)) continue;
      const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
      // 법인별 시간대 지도는 **바뀐 법인만** 편다(재확인 C — 통째로 적으면 400자 절단으로 전 → 후가 같게 보였다)
      if (deep && isObj(bv) && isObj(nv)) { walk(bv, nv, `${prefix}${k}.`, k === 'window'); continue; }   // window 안의 tzByCorp 만 한 단계 더 편다
      out.push({ key: `${prefix}${k}`, before: bv === undefined ? '(없음)' : show(bv).slice(0, 400), after: nv === undefined ? '(없음)' : show(nv).slice(0, 400) });
    }
  };
  walk(before, next, '', true);
  return out;
}

/**
 * 감사 기록용 — 바뀐 칸의 **이름 목록**(v3.118 결함 8: 저장 감사가 2인 승인 · 시도 상한 · 단계만 적어, 허용 창 · 시간대 · 차단기가 바뀐 저장이 '무엇이 바뀌었는지' 없이 남았다).
 *   값은 싣지 않는다(이름만 — 설정에는 비밀이 없지만 감사 상세는 300자라 값까지 적으면 뒤가 잘린다). `room` 글자 안에서 자르고, 넘치면 '외 N개'.
 * @param {object} before @param {object} next 둘 다 normalizeSettings 를 지난 값 @param {number} [room] 쓸 수 있는 글자 수
 */
export function changedKeysText(before, next, room = 200) {
  const keys = settingsDiff(before, next).map((c) => String(c.key).slice(0, 80));
  if (!keys.length) return '바뀐 칸 없음';
  const head = `바뀐 칸 ${keys.length}개: `;
  const out = [];
  for (const k of keys) {
    const rest = keys.length - out.length - 1;
    const tail = rest > 0 ? ` 외 ${rest}개` : '';
    if (head.length + [...out, k].join(', ').length + tail.length > room) break;
    out.push(k);
  }
  const left = keys.length - out.length;
  return (out.length ? `${head}${out.join(', ')}${left > 0 ? ` 외 ${left}개` : ''}` : `바뀐 칸 ${keys.length}개`).slice(0, Math.max(0, room));
}

/**
 * 이 변경이 안전장치를 **약화**하는가(순수) — 약화 사유 코드 목록(없으면 빈 배열 = 강화이거나 무관한 변경 · 즉시 적용).
 * 둘 다 normalizeSettings 를 지난 값이어야 한다. 단계는 같은 자리끼리 견준다(첫 비율 포함 — 어느 자리든 비율이 오르면 약화).
 */
export function weakenings(before, next) {
  const out = [];
  if (before.twoPerson !== false && next.twoPerson === false) out.push('two-person-off');
  const bw = before.waves || [100]; const nw = next.waves || [100];
  if (nw.length < bw.length) out.push('waves-fewer');
  // 같은 자리 비율뿐 아니라 **승인 없이 닿는 최대 누적 비율**(마지막 단계 앞의 값 — 마지막만 2인 승인을 탄다)도 본다.
  // 반증 v3.94-1(재현): [5,25,100] → [5,25,99,100] 은 자리 비교로는 약화가 아니었고, 한 사람이 승인 없이 99% 를 바꿀 수 있었다.
  if (nw.some((p, i) => i < bw.length && p > bw[i]) || unapprovedMax(nw) > unapprovedMax(bw)) out.push('waves-ratio-up');
  if (next.perAccountTries > before.perAccountTries || next.perTargetTries > before.perTargetTries) out.push('tries-up');
  if (next.tryWindowMin < before.tryWindowMin) out.push('try-window-shorter');
  const bb = before.breaker || {}; const nb = next.breaker || {};
  if (['consecutive', 'sameReason', 'minSample', 'failPct'].some((k) => nb[k] > bb[k])) out.push('breaker-looser');
  if (before.window?.enabled === true && next.window?.enabled !== true) out.push('window-off');
  if (before.window?.enabled === true && next.window?.enabled === true && windowMoved(before.window, next.window)) out.push('window-moved');
  if (before.revert !== false && next.revert === false) out.push('revert-off');
  if (before.reverifyHours > 0 && !(next.reverifyHours > 0)) out.push('reverify-off');
  if (before.winMode !== 'reset' && next.winMode === 'reset') out.push('win-reset');
  { const bc = before.complexity || {}; const nc = next.complexity || {};
    if (Number(nc.minLen) < Number(bc.minLen) || ['upper', 'lower', 'digit', 'special'].some((k) => bc[k] === true && nc[k] !== true)) out.push('complexity-weaker'); }
  return out;
}

/** 승인 표지 — 승인자가 본 것(지금 설정 · 바꿀 설정 · 요청자)에 묶는다. 그 사이 설정이 달라지면 승인이 무효다(ops.approvalDigest 와 같은 생각). */
export function settingsDigest(before, next, requestedBy) {
  return crypto.createHash('sha256').update(JSON.stringify([before, next, String(requestedBy || '')])).digest('hex').slice(0, 32);
}

// 대기 중인 요청은 **메모리에만** 둔다(하나) — 재시작하면 사라진다(적용되지 않은 쪽으로). 파일로 두면 복원 · 손 편집이 승인 없는 요청을 만들 수 있다.
let _pending = null;
const expired = (p, at) => !p || at - p.requestedAt >= SETTINGS_APPROVAL_TTL_MS;
const settingsError = (status, reason, code) => Object.assign(new Error(reason), { status, expose: true, code });

/** 대기 중인 요청(값은 설정뿐 — 비밀 없음). 시한이 지났으면 지우고 null. */
export function pendingSettings(at = Date.now()) {
  if (_pending && expired(_pending, at)) _pending = null;
  if (!_pending) return null;
  const p = _pending;
  return { digest: p.digest, requestedBy: p.requestedBy, requestedAt: p.requestedAt, expiresAt: p.requestedAt + SETTINGS_APPROVAL_TTL_MS, weak: p.weak.map((code) => ({ code, text: WEAKEN_TEXT[code] || code })), changes: settingsDiff(p.before, p.next), settings: structuredClone(p.next) };
}

/**
 * 설정 저장 요청. 약화가 없으면 즉시 저장. 약화가 있으면 — 승인할 다른 소유자가 있을 때는 **아무것도 저장하지 않고** 요청으로 남기고(강화 칸이 섞여 있어도 통째로),
 * 없을 때(단독 소유자 설치 — 잠기지 않게)는 저장하되 soleOwner 표지를 돌려준다(라우트가 감사 · 응답에 남긴다).
 * @param {object} input 화면이 보낸 설정(일부만 와도 된다)
 * @param {{by:string, approvers:number}} o approvers = 요청자 말고 이 요청을 승인할 수 있는 소유자 수(라우트가 센다)
 * @returns {{applied:true, settings:object, weak:string[], soleOwner:boolean}|{applied:false, needApproval:true, pending:object}}
 */
export function proposeSettings(input, { by = '', approvers = 0, at = Date.now() } = {}) {
  const before = loadSettings();
  { const r = readJsonFile(FILE()); if (r.kind !== 'ok' && r.kind !== 'missing' && r.kind !== 'corrupt') throw settingsError(503, '설정 파일을 읽지 못해 저장하지 않습니다 — 원본을 덮어쓰지 않도록 파일 권한 · 상태를 먼저 확인하세요', 'settings-unreadable'); }
  { const issue = settingsFormatIssue(input ?? {}); if (issue) throw issue; }
  const next = normalizeSettings(input, before);
  const weak = weakenings(before, next);
  if (!weak.length || !(approvers > 0)) {
    const saved = saveSettings(input);
    if (_pending) _pending = null;   // 설정이 바뀌었다 — 예전 요청은 그 기준(before)이 낡았다
    return { applied: true, settings: saved, weak, soleOwner: weak.length > 0 };
  }
  // 다른 사람의 요청이 대기 중이면 말없이 덮어쓰지 않는다(반증 v3.94-11) — 그 요청을 승인하거나 취소한 뒤에.
  if (_pending && !expired(_pending, at) && _pending.requestedBy !== String(by || '')) throw settingsError(409, '다른 설정 소유자의 변경 요청이 승인을 기다리고 있습니다 — 그 요청을 승인하거나 취소한 뒤 다시 저장하세요', 'approval-pending');
  _pending = { before, next, weak, requestedBy: String(by || ''), requestedAt: at, digest: settingsDigest(before, next, by) };
  return { applied: false, needApproval: true, pending: pendingSettings(at) };
}

/** 승인 — 요청자가 아닌 소유자 · 시한 안 · 본 것(digest)과 같고 · 요청 뒤 설정이 달라지지 않았을 때만 저장한다. */
export function approveSettings({ by = '', digest = '', at = Date.now() } = {}) {
  if (_pending && expired(_pending, at)) { _pending = null; throw settingsError(409, '승인 요청의 시한이 지났습니다 — 다시 요청하세요', 'approval-expired'); }
  const p = _pending;
  if (!p) throw settingsError(404, '승인을 기다리는 설정 변경이 없습니다', 'no-pending');
  if (!String(by || '') || String(by) === p.requestedBy) throw settingsError(403, '요청한 사람은 승인할 수 없습니다 — 다른 설정 소유자가 승인해야 합니다', 'same-person');
  if (typeof digest !== 'string' || digest !== p.digest) throw settingsError(409, '화면에서 본 요청과 다릅니다 — 화면을 다시 읽고 승인하세요', 'approval-mismatch');
  if (JSON.stringify(loadSettings()) !== JSON.stringify(p.before)) { _pending = null; throw settingsError(409, '요청 뒤에 설정이 바뀌어 이 요청은 무효입니다 — 다시 요청하세요', 'approval-stale'); }
  const saved = saveSettings(p.next);
  _pending = null;
  return { settings: saved, weak: p.weak, requestedBy: p.requestedBy };
}

/** 요청 취소(누구든 소유자 — 적용되지 않는 쪽). */
export function cancelSettingsRequest() { const had = !!_pending; _pending = null; return { cancelled: had }; }
export function _resetSettingsPendingForTest() { _pending = null; }

/** 지금이 변경 허용 시간인가(순수) — 시간대는 법인 것. 창이 꺼져 있으면 항상 참. 시각을 못 읽으면 **막는다**. */
export function inWindow(win, tz, at = Date.now()) {
  if (!win?.enabled) return true;
  let hm;
  try { hm = new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at)); }
  catch { return false; }
  if (!HHMM.test(hm) || !HHMM.test(win.start) || !HHMM.test(win.end)) return false;
  return win.start <= win.end ? (hm >= win.start && hm < win.end) : (hm >= win.start || hm < win.end);
}

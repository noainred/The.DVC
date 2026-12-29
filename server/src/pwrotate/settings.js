/**
 * pwrotate/settings.js — 이 기능의 설정(비밀 없음). `pwrotate-settings.json`(설정 폴더 · 원자적 쓰기 · 손상 보존).
 *
 *  · 못 읽으면 **엄격한 기본값**으로 답하고, 그동안 회차 만들기 · 사전 점검 · 변경은 시작하지 않는다(`readableSettings` — v3.141 B13: 기본값에는 허용 시간 창이 없어, 설정이 깨진 동안 만든 회차가
 *    아무 때나 변경을 보냈다). 손상이면 저장할 때까지 '못 읽음' 이다(원본을 옆으로 옮긴 뒤의 '파일 없음' 을 '설정한 적 없음' 으로 읽지 않는다 — 재시작 뒤에도).
 *  · 회차는 만들 때 이 값을 **사본으로** 갖는다. 실행이 보는 것은 `guardSettings` — 보호 칸(2인 승인 · 허용 시간 창 · 차단기 · 시도 상한 · 시도 창 · 되돌리기 · Windows 변경 방식 · 자동 재검증)은
 *    **그 사본과 지금 설정 가운데 더 엄격한 쪽**이고, 나머지(단계 비율 · 묶음 크기 · 새 값 기준 …)는 사본이다: 느슨하게 바꾼 것은 이미 만든 회차를 풀지 못하고, 조인 것은 이미 만든 회차에도 곧바로 듣는다
 *    (v3.141 C3 · C4 — 예전에는 조인 것도 듣지 않았다). **새 값 기준은 사본이다** — 만든 값을 씨앗으로 다시 계산하려면(`/ledger/rederive`) 만들 때의 기준이 그대로여야 한다.
 *  · 여기에는 비밀번호 · 문구 · 씨앗을 두지 않는다.
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { readJsonFile } from '../util/jsonFileRead.js';
import { corruptOnlyReason } from '../util/registryCore.js';
import { normalizeComplexity, minLenGiven, MIN_LEN_FLOOR, MAX_LEN_CEIL, DEFAULT_COMPLEXITY, directoryAccountsIn, DIRECTORY_ACCOUNT_TEXT, accountListIssue, ACCOUNT_HINT } from './policy.js';
import { ACCOUNT_RE } from './linux.js';
import { WIN_ACCOUNT_RE } from './windows.js';
import { uniqAccounts } from './classify.js';

const FILE = () => path.join(config.configDir, 'pwrotate-settings.json');

export const LIMITS = Object.freeze({
  batchSize: [1, 10], perAccountTries: [1, 3], perTargetTries: [1, 5], tryWindowMin: [15, 1440], concurrency: [1, 8], revealSeconds: [10, 120],
  pilotMax: 200, waves: 6, accounts: 6, winrmPort: [1, 65535],
  minLen: [MIN_LEN_FLOOR, MAX_LEN_CEIL], reverifyHours: [0, 168], breaker: Object.freeze({ consecutive: [2, 20], sameReason: [2, 50], minSample: [5, 200], failPct: [5, 90] }),   // v3.116: 화면이 이 범위를 읽는다(웹에 같은 숫자를 박지 않는다)
  pilotSharePct: 10, pilotFloor: 5,   // 2인 승인이 켜진 회차의 시험 대수 상한 — 대상의 10%(적어도 5대)까지(v3.93)
  policyMaxAgeDays: [0, 3650],        // 정책 준수 현황 — 난수 비밀번호를 ‘오래됨’ 으로 보는 날수(0 = 나이를 보지 않음)
  tzByCorp: 100,                      // 법인별 시간대 지도의 법인 수 상한(v3.118 — 화면이 이 값을 읽는다)
  unapprovedDays: 7,                  // 다른 작전에서 승인 없이 바꾼 서버도 이 기간 안의 것은 승인 없이 바꿀 수 있는 수에 넣는다(v3.141 — runner.approvalNeed)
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
const _tzOk = new Map();   // 이름 → 쓸 수 있는가(시간대 표는 도는 동안 바뀌지 않는다 — 설정은 묶음마다 다시 읽는다)
export const validTz = (tz) => {
  if (typeof tz !== 'string' || !/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(tz)) return false;
  let ok = _tzOk.get(tz);
  if (ok === undefined) { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); ok = true; } catch { ok = false; } if (_tzOk.size < 1000) _tzOk.set(tz, ok); }
  return ok;
};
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
 * 입력 → 정규화(순수). 모르는 키는 버리고, 범위를 벗어나면 상한 · 하한으로(파일을 손으로 고쳤거나 예전 판이 적은 값을 읽을 때의 규칙 — **저장 요청**은 `settingsFormatIssue` 가 먼저 거절한다).
 * **안 준 칸은 base(지금 저장된 값)를 유지한다** — 묶음(window · breaker · complexity) 안의 칸도 하나씩(v3.94: 예전에는 window 에 시작 시각만 보내면
 * enabled 가 꺼졌고, breaker · complexity 의 안 준 칸은 지금 값이 아니라 기본값으로 돌아갔다).
 */
export function normalizeSettings(input = {}, base = DEFAULTS) {
  const o = input && typeof input === 'object' ? input : {};
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
  // 단계 수 상한은 마지막 100 을 포함한다(v3.141 — 예전에는 100 앞의 여섯까지 받아 7단계가 저장됐다). 저장은 형식 검사가 먼저 거절하므로 여기서 줄어드는 것은 예전 판이 적어 둔 파일뿐이다
  const waves = Array.isArray(o.waves) ? [...new Set(o.waves.map((n) => Math.floor(Number(n))).filter((n) => n >= 1 && n < 100))].sort((a, b) => a - b).slice(0, LIMITS.waves - 1) : [...base.waves];
  if (!waves.length || waves[waves.length - 1] !== 100) waves.push(100);
  const accts = (arr, re, d, family = '') => (Array.isArray(arr) ? uniqAccounts(family, arr.map((a) => String(a ?? '').trim()).filter((a) => re.test(a))).slice(0, LIMITS.accounts) : [...d]);   // Windows 는 대소문자만 다른 이름을 하나로(v3.141)
  const bw = obj(base.window) || DEFAULTS.window; const w = obj(o.window) || {};
  const bb = obj(base.breaker) || DEFAULTS.breaker; const b = obj(o.breaker) || {};
  const tzMap = (m) => Object.fromEntries(Object.entries(obj(m) || {}).filter(([k, v]) => tzCorpKeyOk(k) && validTz(v)).slice(0, LIMITS.tzByCorp));
  const linuxLogin = accts(o.linuxLogin, ACCOUNT_RE, base.linuxLogin);
  const winLogin = accts(o.winLogin, WIN_ACCOUNT_RE, base.winLogin, 'windows');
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

// 형식 검사 문구에 쓰는 칸 이름(화면의 입력칸과 같은 말)
const NUM_LABEL = Object.freeze({ batchSize: '묶음 크기', concurrency: '동시 실행', perAccountTries: '계정당 시도', perTargetTries: '서버당 시도', tryWindowMin: '시도를 세는 시간 창(분)', reverifyHours: '자동 재검증까지 시간', revealSeconds: '열람한 값 가리기(초)', winrmPort: 'WinRM 포트', policyMaxAgeDays: '난수 비밀번호를 오래됨으로 보는 날수' });
const BREAKER_LABEL = Object.freeze({ consecutive: '차단기의 연속 실패', sameReason: '차단기의 같은 사유', minSample: '차단기의 실패율 최소 표본', failPct: '차단기의 실패율(%)' });
const FLAG_LABEL = Object.freeze({ twoPerson: '전체 단계 2인 승인', revert: '검증 실패 때 되돌리기', credSync: '포탈 저장 계정 갱신' });
const CLASS_LABEL = Object.freeze({ upper: '새 값의 대문자', lower: '새 값의 소문자', digit: '새 값의 숫자', special: '새 값의 특수문자' });
/** 숫자 칸의 값인가(순수) — 범위 안의 정수, 또는 그 정수를 적은 숫자 글자(입력칸은 글자를 보내기도 한다). 빈 글자 · null · 켬끔 · 소수 · 지수 표기는 아니다. */
const intIn = (v, [lo, hi]) => (typeof v === 'number' ? Number.isInteger(v) : typeof v === 'string' && /^[0-9]{1,9}$/.test(v)) && Number(v) >= lo && Number(v) <= hi;
const plainObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const shown = (v) => (typeof v === 'string' ? v.slice(0, 40) || '빈 값' : typeof v === 'number' && Number.isFinite(v) ? String(v) : '형식이 다름');
/** 켠 허용 창이 하루 0분인가(순수) — 시작과 끝이 같으면 어느 시각도 창 안이 아니다(`inWindow` 는 시작을 넣고 끝을 뺀다). */
const windowEmpty = (w) => w?.enabled === true && typeof w.start === 'string' && w.start === w.end;

/**
 * 숫자 · 켬끔 · 방식 · 단계 · 묶음 칸의 틀린 형(순수 — 문구, 없으면 ''). v3.141(재현 — hunt7 p30): 예전에는 빈 칸 · 글자 · 소수 · 범위 밖의 값을 말없이 버리거나 맞춘 채
 *   '저장했습니다' 로 답했다. 칸이 **왔을 때만** 본다(안 준 칸은 지금 값 유지). 단계의 차례 · 겹친 값 · 빠진 마지막 100 은 뜻이 같으므로 저장할 때 맞춘다.
 */
function valueIssue(o) {
  const num = (v, range, label) => (v === undefined || intIn(v, range) ? '' : `${label} 값을 쓸 수 없습니다(${shown(v)}) — ${range[0]}~${range[1]} 의 정수로 넣으세요`);
  const flag = (v, label) => (v === undefined || typeof v === 'boolean' ? '' : `${label} 값을 쓸 수 없습니다(${shown(v)}) — 켬 또는 끔이어야 합니다`);
  const first = (list) => list.find(Boolean) || '';
  for (const [k, label] of [['breaker', '차단기'], ['complexity', '새 값 기준']]) if (o[k] !== undefined && !plainObj(o[k])) return `${label}(${k})의 형식이 올바르지 않습니다`;
  const b = o.breaker || {}; const c = o.complexity || {};
  const bad = first([
    ...Object.keys(NUM_LABEL).map((k) => num(o[k], LIMITS[k], NUM_LABEL[k])), ...Object.keys(BREAKER_LABEL).map((k) => num(b[k], LIMITS.breaker[k], BREAKER_LABEL[k])), num(c.minLen, LIMITS.minLen, '새 값의 최소 길이'),
    ...Object.keys(FLAG_LABEL).map((k) => flag(o[k], FLAG_LABEL[k])), ...Object.keys(CLASS_LABEL).map((k) => flag(c[k], CLASS_LABEL[k])),
    o.winMode === undefined || o.winMode === 'change' || o.winMode === 'reset' ? '' : `Windows 변경 방식을 쓸 수 없습니다(${shown(o.winMode)}) — 변경(change) 또는 재설정(reset)이어야 합니다`,
  ]);
  if (bad || o.waves === undefined) return bad;
  if (!Array.isArray(o.waves) || !o.waves.length) return '단계 누적 비율이 비었거나 형식이 올바르지 않습니다 — 단계를 나누지 않으려면 100 하나만 넣으세요';
  const i = o.waves.findIndex((x) => !intIn(x, [1, 100]));
  if (i >= 0) return `단계 누적 비율에 쓸 수 없는 값이 있습니다(${i + 1}번째: ${shown(o.waves[i])}) — 1~100 의 정수를 쉼표로 나눠 넣으세요`;
  const n = new Set([...o.waves.map(Number), 100]).size;
  return n > LIMITS.waves ? `단계는 마지막 100 을 포함해 ${LIMITS.waves}개까지입니다(${n}개를 넣었습니다)` : '';
}

/**
 * 설정에 없는 칸의 이름(순수 — 없으면 ''). v3.141 반증 E-18(재현): 칸 이름이 한 글자 틀린 저장(`breaker.failpct`)이 아무것도 바꾸지 않은 채 '적용됨' 으로 답하고 본인 OTP 를 썼다.
 *   법인별 시간대(`window.tzByCorp`)의 열쇠는 칸 이름이 아니라 법인 번호다(아래에서 따로 본다).
 */
function unknownCell(o) {
  const odd = (v, known) => Object.keys(v).find((k) => !Object.hasOwn(known, k));
  const top = odd(o, DEFAULTS); if (top !== undefined) return top || '이름 없음';
  for (const g of ['window', 'breaker', 'complexity']) if (plainObj(o[g])) { const k = odd(o[g], DEFAULTS[g]); if (k !== undefined) return `${g}.${k}`; }
  return '';
}

/**
 * 저장 요청의 **형식 검사**(순수 — 파일 · 원장 · 등록부를 읽지 않는다. v3.118). 문제가 있으면 400 오류 객체, 없으면 null.
 *   라우트가 OTP 확인 **앞**에서 부르고(형식이 틀린 요청에 1회용 OTP 를 쓰지 않게), `proposeSettings` · `saveSettings` 도 같은 함수를 지난다(판정 하나).
 *  · 디렉터리(도메인) 계정 꼴 — 말없이 걸러 기본 계정으로 바꾸지 않는다(v3.94).
 *  · 시간대(기본 · 법인별) — 예전에는 틀린 IANA 이름을 말없이 걸렀다: 법인 줄이 저장되지 않은 채 '저장했습니다' 로 답했고 그 법인은 기본 시간대로 돌았다.
 *    칸이 **왔을 때만** 본다(안 준 칸은 지금 값 유지 — normalizeSettings 규칙 그대로). 법인이 등록부에 있는지는 여기서 보지 않는다(등록부를 읽는 검사 — 라우트가 OTP 뒤에).
 *  · 숫자 · 켬끔 · 방식 · 단계 · 묶음 칸의 틀린 형 · 범위 밖(`valueIssue` — v3.141) · 설정에 없는 칸(`unknownCell`).
 *  · 켠 허용 창의 시작 = 끝(하루 0분 — 아무 변경도 나가지 못하는데 회차는 '기다림' 으로만 보인다). 창의 일부 칸만 온 저장은 지금 값과 합쳐야 알 수 있어 저장할 때 다시 본다(`merged`).
 * @param {object} input 저장 요청 @param {object|null} [merged] 지금 설정과 합친 값(저장 함수만 안다 — 라우트의 앞선 검사에는 없다)
 */
export function settingsFormatIssue(input, merged = null) {
  const err = (reason, code) => Object.assign(new Error(reason), { status: 400, expose: true, code });
  if (!input || typeof input !== 'object' || Array.isArray(input)) return err('설정 값(settings)이 없거나 형식이 아닙니다 — 저장하지 않았습니다', 'bad-input');
  { const k = unknownCell(input); if (k) return err(`설정에 없는 칸입니다(${k.slice(0, 60)}) — 칸 이름을 확인하세요. 저장하지 않았습니다`, 'bad-input'); }
  { const bad = [...directoryAccountsIn(input.linuxLogin), ...directoryAccountsIn(input.winLogin)]; if (bad.length) return err(DIRECTORY_ACCOUNT_TEXT, 'directory-account'); }
  // 쓸 수 없는 이름 · 상한을 넘은 이름을 말없이 거르지 않는다(v3.141 — 회차 만들기와 같은 판정)
  for (const [k, label, re, hint] of [['linuxLogin', 'Linux 로그인 계정', ACCOUNT_RE, ACCOUNT_HINT.linux], ['winLogin', 'Windows 로그인 계정', WIN_ACCOUNT_RE, ACCOUNT_HINT.windows]]) {
    const bad = accountListIssue(input[k], { label, ok: (x) => re.test(x), max: LIMITS.accounts, hint });
    if (bad) return err(`${bad} — 저장하지 않았습니다`, 'bad-input');
    // 비운 칸 — 기본 로그인 계정은 비울 수 없다(예전에는 지금 값을 둔 채 저장했다고 답했다). 회차 만들기에서는 빈 목록이 '설정의 기본 계정' 이라는 뜻이라 공용 판정(accountListIssue)에 두지 않는다
    if (Array.isArray(input[k]) && !input[k].some((x) => String(x ?? '').trim())) return err(`${label}이 비었습니다 — 하나 이상 넣으세요(그 종류의 서버가 없으면 지금 값을 그대로 두세요). 저장하지 않았습니다`, 'bad-input');
  }
  { const bad = valueIssue(input); if (bad) return err(`${bad}. 저장하지 않았습니다`, 'bad-input'); }
  const w = input.window;
  if (w == null) return null;
  if (typeof w !== 'object' || Array.isArray(w)) return err('허용 시간 창(window)의 형식이 올바르지 않습니다 — 저장하지 않았습니다', 'bad-input');
  if (w.enabled !== undefined && typeof w.enabled !== 'boolean') return err(`허용 시간 창 사용 값을 쓸 수 없습니다(${shown(w.enabled)}) — 켬 또는 끔이어야 합니다. 저장하지 않았습니다`, 'bad-input');
  const show = (v) => (typeof v === 'string' ? v.slice(0, 40) : '글자가 아님');
  if (w.tz != null && w.tz !== '' && !validTz(w.tz)) return err(`기본 시간대를 알 수 없습니다(${show(w.tz)}) — IANA 이름으로 넣으세요(예: Asia/Seoul). 저장하지 않았습니다`, 'bad-timezone');
  // 창의 시작 · 끝(결함 10 — 재현): 예전에는 HH:MM 이 아닌 값을 말없이 버리고 지금 값을 유지한 채 '저장했습니다' 로 답했다. 칸이 **왔을 때만** 본다(없음 · null = 지금 값 유지).
  for (const [k, label] of [['start', '시작'], ['end', '끝']]) {
    if (w[k] != null && !(typeof w[k] === 'string' && HHMM.test(w[k]))) return err(`허용 시간 창의 ${label} 시각이 올바르지 않습니다(${show(w[k]) || '빈 값'}) — 24시간 HH:MM 으로 넣으세요(예: 22:00). 저장하지 않았습니다`, 'bad-time');
  }
  { const z = [w, merged?.window].find(windowEmpty); if (z) return err(`허용 시간 창의 시작과 끝이 같습니다(${z.start}) — 하루 중 변경을 보낼 수 있는 시각이 하나도 없게 됩니다. 언제든 보내려면 창을 끄고, 아니면 다른 시각을 넣으세요. 저장하지 않았습니다`, 'window-empty'); }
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
/**
 * 지금 설정 파일을 못 읽고 있는가(마지막 `loadSettings` 의 판정) — `{ at, kind, reason }` | null.
 *  · 'corrupt'    손상 — 원본은 `<파일>.corrupt.<시각>` 으로 보존했다. 설정을 한 번 저장하면 풀린다.
 *  · 'read-error' 읽기 오류(권한 · 디스크) — 원본 그대로다. 저장은 거절한다(덮어쓰지 않는다) · 고치면 풀린다.
 */
export const settingsLoadError = () => _loadError;

export function loadSettings() {
  const f = FILE();
  // 읽기 단계는 공용 판정(util/jsonFileRead.js)으로 가른다 — 없음(ENOENT) · 읽기 오류(권한 · I/O — 원본 그대로) · 손상(옆에 보존)
  const r = readJsonFile(f);
  const unread = (kind, reason) => { _loadError = { at: _loadError?.kind === kind ? _loadError.at : Date.now(), kind, reason: `${reason}. 그때까지 회차 만들기 · 사전 점검 · 변경은 시작하지 않습니다.` }; return normalizeSettings({}); };
  if (r.kind === 'ok') { _loadError = null; return normalizeSettings(r.value); }
  if (r.kind === 'corrupt' || (r.kind === 'missing' && corruptOnlyReason(f))) return unread('corrupt', '설정 파일이 손상돼 읽지 못했습니다(손상본은 설정 폴더에 보존했습니다) — 설정 탭에서 값을 확인하고 저장하면 풀립니다');
  if (r.kind === 'missing') { _loadError = null; return normalizeSettings({}); }
  return unread('read-error', `설정 파일을 읽지 못했습니다(${String(r.error?.code || '읽기 오류').slice(0, 32)}) — 원본은 그대로 두었습니다. 파일 권한 · 디스크를 고치면 풀립니다`);
}

/** 설정을 못 읽는 동안 하지 않는 일(회차 만들기 · 사전 점검 · 변경 · 승인)이 앞에서 부른다 — 읽히면 그 설정, 아니면 503(v3.141 B13). */
export function readableSettings() {
  const s = loadSettings();
  if (_loadError) throw settingsError(503, _loadError.reason, 'settings-unreadable');
  return s;
}

export function saveSettings(input) {
  // 읽기 오류(권한 · I/O)로 못 읽은 원본을 기본값 위에 덮어쓰지 않는다(반증 v3.93-3 — 화면은 버튼만 잠갔다). 손상본은 이미 옆에 보존돼 새로 저장해도 된다.
  { const r = readJsonFile(FILE()); if (r.kind !== 'ok' && r.kind !== 'missing' && r.kind !== 'corrupt') throw Object.assign(new Error('설정 파일을 읽지 못해 저장하지 않습니다 — 원본을 덮어쓰지 않도록 파일 권한 · 상태를 먼저 확인하세요'), { status: 503, code: 'settings-unreadable' }); }
  // 디렉터리(도메인) 계정 꼴은 말없이 걸러 기본 계정으로 바꾸지 않고 거절한다(v3.94 — 사람이 넣은 줄 알게)
  // 시간대(기본 · 법인별)도 같다(v3.118 — 판정은 settingsFormatIssue 하나)
  const next = normalizeSettings(input, loadSettings());
  { const issue = settingsFormatIssue(input ?? {}, next); if (issue) throw issue; }
  atomicWriteFileSync(FILE(), JSON.stringify(next, null, 2), { mode: 0o600 });
  _loadError = null;
  return next;
}

/* ── 약화하는 변경은 다른 소유자의 승인(v3.94 — 사용자 결정 '권장안') ─────────────────── */

export const SETTINGS_APPROVAL_TTL_MS = 30 * 60_000;
export const WEAKEN_TEXT = Object.freeze({
  'base-lost': '저장돼 있던 설정이 손상돼 무엇이 약해지는지 견줄 수 없습니다 — 모든 칸을 확인하세요',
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
const waiting = (at) => (expired(_pending, at) ? null : { requestedBy: _pending.requestedBy, requestedAt: _pending.requestedAt });   // 살아 있는 요청이 누구의 언제 것인가
/** 두 설정이 같은가(순수 — 바뀌는 칸이 없는가). 법인별 시간대 지도의 차례만 다른 것은 같은 설정이다. */
const sameSettings = (a, b) => settingsDiff(a, b).length === 0;
const settingsError = (status, reason, code) => Object.assign(new Error(reason), { status, expose: true, code });

/** 요청한 사람이 자격을 잃었을 때의 고정 문구(설정 · 회차 단계의 승인이 함께 쓴다). */
export const REQUESTER_LOST = '요청한 사람이 지금은 전체 범위의 설정 소유자가 아닙니다 — 요청을 지웠습니다. 필요하면 다른 설정 소유자가 다시 요청하세요';
/** 대기 중인 요청(값은 설정뿐 — 비밀 없음). 시한이 지났으면 지우고 null. */
export function pendingSettings(at = Date.now()) {
  if (_pending && expired(_pending, at)) _pending = null;
  if (!_pending) return null;
  const p = _pending;
  return { digest: p.digest, requestedBy: p.requestedBy, requestedAt: p.requestedAt, expiresAt: p.requestedAt + SETTINGS_APPROVAL_TTL_MS, weak: p.weak.map((code) => ({ code, text: WEAKEN_TEXT[code] || code })), changes: settingsDiff(p.before, p.next), settings: structuredClone(p.next) };
}

/**
 * 같은 사람이 이어서 낸 약화 요청을 하나로(순수) — 이번에 바꾼 칸(지금 설정과 다른 칸)은 이번 값, 나머지는 앞 요청의 값. 묶음(허용 시간 · 차단기 · 새 값 기준)과 법인별 시간대 지도는 안의 칸마다 본다:
 *   지도는 화면이 전부(지금 적용된 지도 + 내 줄)를 보내므로 통째로 바꾸면 앞 요청의 다른 법인 줄이 사라진다. 지금 설정에는 있는데 이번에 없는 법인은 '지운다' 는 뜻이다.
 * @param {object} now 지금 적용된 설정 @param {object} next 이번 요청(지금 설정에 얹은 것) @param {object} prev 앞 요청(마찬가지)
 */
function joinRequests(now, next, prev) {
  const out = {};
  for (const k of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    const v = plainObj(next[k]) && plainObj(prev[k]) ? joinRequests(now?.[k] || {}, next[k], prev[k]) : JSON.stringify(next[k]) === JSON.stringify(now?.[k]) ? prev[k] : next[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}
/**
 * 설정 저장 요청. 약화가 없으면 즉시 저장. 약화가 있으면 — 승인할 다른 소유자가 있을 때는 **아무것도 저장하지 않고** 요청으로 남기고(강화 칸이 섞여 있어도 통째로),
 * 없을 때(단독 소유자 설치 — 잠기지 않게)는 저장하되 soleOwner 표지를 돌려준다(라우트가 감사 · 응답에 남긴다).
 *   같은 사람의 요청이 기다리고 있으면 **한 요청으로 합친다**(`joinRequests` — 2차 반증 YE-4 재현: 뒤의 요청이 앞의 것을 말없이 덮어, 승인된 뒤에야 한 칸만 바뀐 것을 알았다). 시각과 표지가 새것이라 승인자는 다시 읽어야 한다.
 *   그 뒤에 설정이 바뀌어(또는 파일이 손상돼) 기준이 다른 요청은 합치지 않는다 — 새 요청이 대신하고 `droppedPending` 으로 알린다(3차 반증 Z-D9 재현: 말없이 사라졌다). 앞 요청의 칸을 지금 값으로 되돌리려면 요청을 취소하고 다시 낸다.
 *   설정 파일이 **손상된 뒤의 첫 저장은 늘 약화로 본다**(`base-lost` — v3.141 반증 C-9 재현: 기본값과 견줘 '약화 아님' 이 되어, 화면에 채워진 기본값을 한 사람이 그대로 저장하면 허용 시간 창 · 조인 상한이 사라졌다).
 * @param {object} input 화면이 보낸 설정(일부만 와도 된다)
 * @param {{by:string, approvers:number}} o approvers = 요청자 말고 이 요청을 승인할 수 있는 소유자 수(라우트가 센다)
 * @returns {{applied:true, settings:object, weak:string[], soleOwner:boolean, droppedPending?:{requestedBy:string, requestedAt:number}}|{applied:false, needApproval:true, pending:object, merged?:string[], droppedPending?:{requestedBy:string, requestedAt:number}}}
 *   droppedPending = 이 저장으로 무효가 됐거나 이 요청이 대신한 승인 대기 요청(없으면 칸이 없다) · merged = 앞 요청에서 온 칸 이름(`settingsDiff` 의 꼴 — 없으면 칸이 없다)
 */
export function proposeSettings(input, { by = '', approvers = 0, at = Date.now() } = {}) {
  const before = loadSettings();
  { const r = readJsonFile(FILE()); if (r.kind !== 'ok' && r.kind !== 'missing' && r.kind !== 'corrupt') throw settingsError(503, '설정 파일을 읽지 못해 저장하지 않습니다 — 원본을 덮어쓰지 않도록 파일 권한 · 상태를 먼저 확인하세요', 'settings-unreadable'); }
  const next = normalizeSettings(input, before);
  { const issue = settingsFormatIssue(input ?? {}, next); if (issue) throw issue; }
  const weakOf = (set) => [...(_loadError?.kind === 'corrupt' ? ['base-lost'] : []), ...weakenings(before, set)]; const weak = weakOf(next);
  if (!weak.length || !(approvers > 0)) {
    const saved = saveSettings(input);
    // 설정이 **실제로 바뀌었을 때만** 대기 중인 요청을 무효로 한다(그 기준 before 가 낡았다) — 무효로 했으면 누구의 요청이었는지 돌려준다(라우트가 응답 · 감사에 남긴다).
    //   v3.141(재현 — hunt7 p30 ④): 예전에는 다른 소유자가 아무것도 바꾸지 않고 저장해도 요청이 말없이 사라졌다.
    let droppedPending = null;
    if (_pending && !sameSettings(before, saved)) { droppedPending = waiting(at); _pending = null; }
    return { applied: true, settings: saved, weak, soleOwner: weak.length > 0, ...(droppedPending ? { droppedPending } : {}) };
  }
  // 다른 사람의 요청이 대기 중이면 말없이 덮어쓰지 않는다(반증 v3.94-11) — 그 요청을 승인하거나 취소한 뒤에.
  if (_pending && !expired(_pending, at) && _pending.requestedBy !== String(by || '')) throw settingsError(409, '다른 설정 소유자의 변경 요청이 승인을 기다리고 있습니다 — 그 요청을 승인하거나 취소한 뒤 다시 저장하세요', 'approval-pending');
  const prev = _pending && !expired(_pending, at) && sameSettings(_pending.before, before) ? _pending.next : null; const droppedPending = prev ? null : waiting(at);   // prev = 같은 사람의 살아 있는 요청
  const all = prev ? joinRequests(before, next, prev) : next;
  { const issue = prev && settingsFormatIssue(all, all); if (issue) { issue.message = `기다리는 앞 요청과 합치면 쓸 수 없는 설정이 됩니다 — ${issue.message}`; throw issue; } }
  const merged = settingsDiff(next, all).map((c) => c.key);
  _pending = { before, next: all, weak: weakOf(all), requestedBy: String(by || ''), requestedAt: at, digest: settingsDigest(before, all, by) };
  return { applied: false, needApproval: true, pending: pendingSettings(at), ...(merged.length ? { merged } : {}), ...(droppedPending ? { droppedPending } : {}) };
}

/**
 * 승인 — 요청자가 아닌 소유자 · 시한 안 · 본 것(digest)과 같고 · 요청한 사람이 **지금도** 소유자이며(`requesterOk` — 라우트가 준다. v3.141 C12: 요청한 뒤 자격을 잃은 계정의 요청이 그대로 승인됐다) ·
 * 요청 뒤 설정이 달라지지 않았을 때만 저장한다. 설정 파일을 **읽지 못하는 동안**(권한 · 디스크)에는 달라졌는지 알 수 없다 — 503 으로 답하고 요청은 둔다(반증 C-13: 기본값과 견줘 '설정이 바뀌었다' 며 요청을 지웠다).
 *   파일이 손상됐으면 견줄 지금 값이 없다 — 승인자가 본 전 · 후가 그대로이므로 그 '후' 를 저장한다(설정이 되살아난다).
 */
export function approveSettings({ by = '', digest = '', at = Date.now(), requesterOk = null } = {}) {
  if (_pending && expired(_pending, at)) { _pending = null; throw settingsError(409, '승인 요청의 시한이 지났습니다 — 다시 요청하세요', 'approval-expired'); }
  const p = _pending;
  if (!p) throw settingsError(404, '승인을 기다리는 설정 변경이 없습니다', 'no-pending');
  if (!String(by || '') || String(by) === p.requestedBy) throw settingsError(403, '요청한 사람은 승인할 수 없습니다 — 다른 설정 소유자가 승인해야 합니다', 'same-person');
  if (typeof digest !== 'string' || digest !== p.digest) throw settingsError(409, '화면에서 본 요청과 다릅니다 — 화면을 다시 읽고 승인하세요', 'approval-mismatch');
  const cur = loadSettings();
  if (_loadError?.kind === 'read-error') throw settingsError(503, '설정 파일을 읽지 못해 승인하지 않았습니다 — 요청은 그대로 두었습니다. 파일 권한 · 상태를 확인한 뒤 다시 승인하세요', 'settings-unreadable');
  if (requesterOk && !requesterOk(p.requestedBy)) { _pending = null; throw settingsError(409, REQUESTER_LOST, 'requester-lost'); }
  if (!_loadError && !sameSettings(cur, p.before)) { _pending = null; throw settingsError(409, '요청 뒤에 설정이 바뀌어 이 요청은 무효입니다 — 다시 요청하세요', 'approval-stale'); }
  const saved = saveSettings(p.next);
  _pending = null;
  return { settings: saved, weak: p.weak, requestedBy: p.requestedBy };
}

/**
 * 요청 취소(누구든 소유자 — 적용되지 않는 쪽). `digest` = 화면에서 본 요청(승인과 같은 표지) — 그 사이 다른 요청으로 바뀌었으면 그 요청은 두고 `changed` 로 답한다
 *   (v3.141 재현: 옛 화면의 '요청 취소' 가 그 뒤에 다른 소유자가 낸 요청을 지웠다). 없으면 지금 요청(옛 화면 · API).
 * @returns {{cancelled:boolean, changed?:boolean}}
 */
export function cancelSettingsRequest(digest = '') {
  if (_pending && digest && digest !== _pending.digest) return { cancelled: false, changed: true };
  const had = !!_pending; _pending = null; return { cancelled: had };
}
export function _resetSettingsPendingForTest() { _pending = null; }

/* ── 회차에 실제로 적용하는 설정(v3.141 C3 · C4) ─────────────────────────── */

const both = (pick) => (x, y) => (Number.isFinite(x) && Number.isFinite(y) ? pick(x, y) : Number.isFinite(x) ? x : y);
const lower = both(Math.min); const higher = both(Math.max);
const soonest = (...h) => { const on = h.filter((x) => Number.isFinite(x) && x > 0); return on.length ? Math.min(...on) : 0; };   // 자동 재검증까지의 시간 — 0 은 '하지 않음'(가장 느슨하다)
/**
 * 회차에 실제로 적용하는 설정(순수) — 보호 칸은 회차를 만들 때 값(base)과 지금 설정(live) 가운데 **더 엄격한 쪽**, 나머지는 만들 때 값.
 *  · windows       = 켜져 있는 허용 시간 창들 — **전부 열려 있을 때만** 보낸다(`windowOpen`). `window` 는 만들 때 값 그대로(표시용) · `windowsNow` = 지금 설정의 창만(회차를 새로 만들면 풀리는가를 말할 때 — `runner.outsideOf`).
 *  · unapprovedPct = 승인 없이 닿는 최대 누적 비율(마지막 단계 앞의 값) — 둘 가운데 작은 쪽. 단계 비율 자체는 만들 때 값이다(도중에 바꾸면 넣은 서버의 셈이 어긋난다).
 *  · 새 값 기준(complexity)은 만들 때 값이다 — 씨앗으로 만든 값을 다시 계산할 재료다(머리말). 약화 코드(`WEAKEN_TEXT`)마다 여기서 강한 쪽이 되는지 시험이 센다.
 */
export function guardSettings(base, live) {
  const b = plainObj(base) ? base : {}; const l = plainObj(live) ? live : {};
  const wins = [b.window, l.window].filter((w) => w?.enabled === true);
  return {
    ...b,
    twoPerson: b.twoPerson !== false || l.twoPerson !== false,
    perAccountTries: lower(b.perAccountTries, l.perAccountTries), perTargetTries: lower(b.perTargetTries, l.perTargetTries), tryWindowMin: higher(b.tryWindowMin, l.tryWindowMin),
    breaker: Object.fromEntries(['consecutive', 'sameReason', 'minSample', 'failPct'].map((k) => [k, lower(b.breaker?.[k], l.breaker?.[k])])),
    revert: b.revert !== false || l.revert !== false, winMode: b.winMode === 'reset' && l.winMode === 'reset' ? 'reset' : 'change', reverifyHours: soonest(b.reverifyHours, l.reverifyHours),
    windows: wins.length === 2 && JSON.stringify(wins[0]) === JSON.stringify(wins[1]) ? [wins[0]] : wins, windowsNow: l.window?.enabled === true ? [l.window] : [],
    unapprovedPct: Math.min(...[b.waves, l.waves].filter(Array.isArray).map(unapprovedMax), 100),
  };
}
/** 이 법인이 지금 변경 허용 시간인가(순수) — 적용되는 창이 **전부** 열려 있어야 한다. 창이 없으면 늘 참. 시간대는 창마다 그 법인의 것. 법인이 여럿이면(배열 — `runner.corpsOf`) 모두 열려 있어야 한다. */
export const windowOpen = (set, corp, at = Date.now()) => (set?.windows || []).every((w) => [].concat(corp).every((c) => inWindow(w, tzOfCorp(w, c), at)));
/** 이 법인(들)의 창이 `until` 전에 한 번이라도 모두 열리는가(순수) — 분마다 본다: 승인 시한(30분) 같은 짧은 동안에만 쓴다. */
export function windowOpens(set, corp, until, at = Date.now()) { for (let t = at; t < until; t += 60_000) if (windowOpen(set, corp, t)) return true; return false; }
/** 적용되는 창이 함께 열리는 시각이 하루 가운데 한 번도 없는가(순수 — 회차를 만든 뒤 설정의 창을 옮긴 경우 · 법인이 여럿이면 그 법인들의 시각이 겹치지 않는 경우). 그러면 보낼 수 없다. 시각을 못 읽으면 참. */
export function windowNever(set, corp, at = Date.now()) {
  const wins = (set?.windows || []).flatMap((w) => [].concat(corp).map((c) => ({ w, m: HHMM.test(w.start) && HHMM.test(w.end) ? hhmmIn(tzOfCorp(w, c), at) : null })));
  if (wins.some((x) => x.m == null)) return true;
  for (let d = 0; d < 1440; d += 1) if (wins.every((x) => minuteIn(x.w, (minOf(x.m) + d) % 1440))) return false;   // 창이 없으면 첫 바퀴에서 거짓이다(늘 열려 있다)
  return true;
}

const _hm = new Map();   // 시간대 → 시:분 표시기(만드는 값이 비싸다 — 묶음마다 묻는다)
/** 그 시간대의 지금 시:분 — 시간대 이름을 못 읽으면 null. */
function hhmmIn(tz, at) {
  try {
    let f = _hm.get(tz);
    if (!f) { f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); if (_hm.size < 200) _hm.set(tz, f); }
    const hm = f.format(new Date(at));
    return HHMM.test(hm) ? hm : null;
  } catch { return null; }
}
/** 지금이 변경 허용 시간인가(순수) — 시간대는 법인 것. 창이 꺼져 있으면 항상 참. 시각을 못 읽으면 **막는다**. */
export function inWindow(win, tz, at = Date.now()) {
  if (!win?.enabled) return true;
  const hm = hhmmIn(tz || 'Asia/Seoul', at);
  if (hm == null || !HHMM.test(win.start) || !HHMM.test(win.end)) return false;
  return win.start <= win.end ? (hm >= win.start && hm < win.end) : (hm >= win.start || hm < win.end);
}

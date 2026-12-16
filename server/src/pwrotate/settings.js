/**
 * pwrotate/settings.js — 이 기능의 설정(비밀 없음). `pwrotate-settings.json`(설정 폴더 · 원자적 쓰기 · 손상 보존).
 *
 *  · 못 읽으면 **엄격한 기본값**으로 돈다(2인 승인 켬 · 시도 상한 낮음) — 손상을 '느슨한 설정' 으로 읽지 않는다.
 *  · 회차는 시작할 때 이 값을 **사본으로 고정**한다(진행 중인 회차의 2인 승인을 설정 변경으로 끌 수 없다 — 설계 §4-1).
 *  · 여기에는 비밀번호 · 문구 · 씨앗을 두지 않는다.
 */
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { readJsonFile } from '../util/jsonFileRead.js';
import { normalizeComplexity, DEFAULT_COMPLEXITY } from './policy.js';
import { ACCOUNT_RE } from './linux.js';
import { WIN_ACCOUNT_RE } from './windows.js';

const FILE = () => path.join(config.configDir, 'pwrotate-settings.json');

export const LIMITS = Object.freeze({
  batchSize: [1, 10], perAccountTries: [1, 3], perTargetTries: [1, 5], tryWindowMin: [15, 1440], concurrency: [1, 8], revealSeconds: [10, 120],
  pilotMax: 200, waves: 6, accounts: 6, winrmPort: [1, 65535],
  pilotSharePct: 10, pilotFloor: 5,   // 2인 승인이 켜진 회차의 시험 대수 상한 — 대상의 10%(적어도 5대)까지(v3.93)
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
  winrmPort: 5986,                    // 물리 Windows 서버의 WinRM(HTTPS) 포트(v3.93)
});

const clampInt = (v, [lo, hi], d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && typeof v !== 'boolean' && v !== '' && v != null ? Math.min(hi, Math.max(lo, n)) : d; };
const validTz = (tz) => { if (typeof tz !== 'string' || !/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(tz)) return false; try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };
/** 법인의 시간대(설정에 없으면 기본 시간대). */
export const tzOfCorp = (win, corp) => win?.tzByCorp?.[corp] || win?.tz || 'Asia/Seoul';
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** 입력 → 정규화(순수). 모르는 키는 버리고, 범위를 벗어나면 상한 · 하한으로. */
export function normalizeSettings(input = {}, base = DEFAULTS) {
  const o = input && typeof input === 'object' ? input : {};
  const waves = Array.isArray(o.waves) ? [...new Set(o.waves.map((n) => Math.floor(Number(n))).filter((n) => n >= 1 && n <= 100))].sort((a, b) => a - b).slice(0, LIMITS.waves) : [...base.waves];
  if (!waves.length || waves[waves.length - 1] !== 100) waves.push(100);
  const accts = (arr, re, d) => (Array.isArray(arr) ? [...new Set(arr.map((a) => String(a ?? '').trim()).filter((a) => re.test(a)))].slice(0, LIMITS.accounts) : [...d]);
  const w = o.window && typeof o.window === 'object' ? o.window : base.window;
  const b = o.breaker && typeof o.breaker === 'object' ? o.breaker : base.breaker;
  const linuxLogin = accts(o.linuxLogin, ACCOUNT_RE, base.linuxLogin);
  const winLogin = accts(o.winLogin, WIN_ACCOUNT_RE, base.winLogin);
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
      enabled: typeof w.enabled === 'boolean' ? w.enabled : false, start: HHMM.test(w.start) ? w.start : DEFAULTS.window.start, end: HHMM.test(w.end) ? w.end : DEFAULTS.window.end,
      tz: validTz(w.tz) ? w.tz : DEFAULTS.window.tz,
      tzByCorp: Object.fromEntries(Object.entries(w.tzByCorp && typeof w.tzByCorp === 'object' && !Array.isArray(w.tzByCorp) ? w.tzByCorp : {}).filter(([k, v]) => k.length <= 128 && validTz(v)).slice(0, 100)),
    },
    reverifyHours: clampInt(o.reverifyHours, [0, 168], base.reverifyHours),
    breaker: {
      consecutive: clampInt(b.consecutive, [2, 20], DEFAULTS.breaker.consecutive), sameReason: clampInt(b.sameReason, [2, 50], DEFAULTS.breaker.sameReason),
      minSample: clampInt(b.minSample, [5, 200], DEFAULTS.breaker.minSample), failPct: clampInt(b.failPct, [5, 90], DEFAULTS.breaker.failPct),
    },
    complexity: normalizeComplexity(o.complexity || base.complexity),
    linuxLogin: linuxLogin.length ? linuxLogin : [...DEFAULTS.linuxLogin],
    winLogin: winLogin.length ? winLogin : [...DEFAULTS.winLogin],
    revealSeconds: clampInt(o.revealSeconds, LIMITS.revealSeconds, base.revealSeconds),
    winrmPort: clampInt(o.winrmPort, LIMITS.winrmPort, base.winrmPort),
  };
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
  const next = normalizeSettings(input, loadSettings());
  atomicWriteFileSync(FILE(), JSON.stringify(next, null, 2), { mode: 0o600 });
  _loadError = null;
  return next;
}

/** 지금이 변경 허용 시간인가(순수) — 시간대는 법인 것. 창이 꺼져 있으면 항상 참. 시각을 못 읽으면 **막는다**. */
export function inWindow(win, tz, at = Date.now()) {
  if (!win?.enabled) return true;
  let hm;
  try { hm = new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at)); }
  catch { return false; }
  if (!HHMM.test(hm) || !HHMM.test(win.start) || !HHMM.test(win.end)) return false;
  return win.start <= win.end ? (hm >= win.start && hm < win.end) : (hm >= win.start || hm < win.end);
}

/**
 * 세션 보안 설정 — 유휴 자동 로그아웃(분) 등. CONFIG_DIR/security-session.json.
 * 변경은 OTP 인증을 거쳐야 하며(라우트에서 강제), 감사 로그에 누가 바꿨는지 남긴다.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { fileMissing } from '../util/fileMissing.js';   // 134회차: '정말 없는가'(ENOENT 만 — existsSync 는 stat 실패도 false)
import { listManagedUsers } from '../auth/auth.js';
import { numOrNull } from '../util/numOrNull.js';
import { makeJsonFileReader, readJsonFile, inRetryWindow } from '../util/jsonFileRead.js'; // 88회차 F1: 읽기 오류 ≠ 손상(결정 78 ① 과 같은 판정 — parse 기본값 parseJsonObject)

const FILE = path.join(config.configDir, 'security-session.json');
/*
 * 88회차 F1(재현 — EIO 한 번): 예전 load 는 읽기 오류(EACCES · EIO · EISDIR)를 파싱 손상과 같은 catch 로 받아 **원본을 .corrupt 로 옮기고**
 *   기본값으로 돌았다 — 설정 소유자 목록 · 로그인 정책(otp_only) · 단일 세션 · 세션 총 상한 · 유휴 분이 기본값(소유자 noainred 만 · 레거시 정책 ·
 *   단일 세션 끔 · 총 상한 무제한)으로 바뀌었고, 디스크가 돌아와도 · 재시작해도 원본이 옆으로 치워져 있어 **영구히** 돌아오지 않았다.
 *   이제(결정 78 ① · 19회차 A-4 users.json 과 같은 규칙): 읽기 오류는 원본을 그대로 두고 · 이 프로세스가 마지막으로 읽은 값을 쓰고(없으면 기본값 —
 *   손상과 같은 약해짐은 사용자 결정 대기) · 30초마다 다시 읽고 · 그동안 저장은 거절한다(원본을 기본값 기반 값으로 덮지 않게). 손상은 예전 그대로.
 */
const _reader = makeJsonFileReader(() => FILE, { tag: 'security-session' });
/*
 * 98회차(91회차 남긴 것 ① — 권장안 · secrets-policy S-07 과 같은 모양): **신뢰 사본**(security-session.trusted.json — 정상으로 읽거나 저장할 때 같은 내용으로 맞춘다).
 *   예전에는 기동 때부터 못 읽으면(읽기 오류 · 손상) 기본값(단일 세션 끔 · 총 상한 무제한 · otp_only → 레거시 · 화면 소유자 사라짐)으로 약해졌고, 손상은 보존본으로
 *   옮겨져 다음 읽기가 '파일 없음' 이 되어 **한 번 읽은 프로세스도** 기본값으로 내려갔다(S-07 이 고친 것과 같은 꼴 — 재현).
 *   이제 못 읽으면(읽기 오류 · 손상 · 손상 뒤 없음) ① 이 프로세스가 마지막으로 읽은 값 → ② 신뢰 사본 → ③ 둘 다 없고 '파일 없음' 이면 기본값(신규 설치 —
 *   예전과 같다) → ④ 그 밖(읽기 오류 · 손상인데 사본도 없음)은 **엄격 값**(STRICT — 약하게 읽지 않는다). 읽기 오류 동안 저장 거절(88 F1)은 그대로다.
 *   ⚠ 파일을 지워 기본값으로 되돌리던 길은 이제 사본이 막는다 — 정말 기본값으로 돌리려면 두 파일을 함께 지운다(잠금 복구는 settings-owners.txt ·
 *     OTP_ROLE_ENFORCE=false · otp-enroll.sh 가 맡는다 — 이 파일 삭제가 아니다).
 */
const TRUSTED_FILE = path.join(config.configDir, 'security-session.trusted.json');
/** ④ 엄격 값 — 본 파일 · 신뢰 사본을 모두 못 읽은 손상 · 읽기 오류. 지정하지 않은 칸은 기본값(이미 켬 · 30분 · 소유자 noainred + 파일 · 배포 소유자). */
const STRICT = Object.freeze({ loginPolicy: 'otp_only', singleSession: true, sessionMaxHours: 8, idleLogoutEnabled: true, bareosSetupOtp: true });
let _lastGood = null;      // 이 프로세스가 마지막으로 읽은 원본 객체(읽기 오류 · 손상 동안 쓴다)
let _readErr = null;       // { at, code } — 읽기 오류 중이면
let _recovery = null;      // 98회차: { source:'last-good'|'trusted-copy'|'strict', problem:'read-error'|'corrupt'|'missing', at } — 본 파일 대신 다른 값으로 도는 중이면
let _trustedSig = null;    // 신뢰 사본에 마지막으로 맞춘 글(같으면 다시 읽거나 쓰지 않는다 — 핫패스 3초 캐시마다 오는 경로)
let _warnKey = '';
/** security-session.json 을 읽지 못해(ENOENT 아닌 읽기 오류) 저장을 거절하는 중이면 { at, code }, 아니면 null. */
export function sessionSecurityReadError() { return _readErr; }
/** 98회차: 본 파일 대신 직전 값 · 신뢰 사본 · 엄격 값으로 도는 중이면 { source, problem, at }, 아니면 null(설정 화면 · 자가 점검용). */
export function sessionSecurityRecovery() { return _recovery; }
export function _resetSessionSecurityReadForTest() { _reader.reset(); _lastGood = null; _readErr = null; _recovery = null; _trustedSig = null; _warnKey = ''; }
function syncTrustedCopy(text) {
  try {
    if (_trustedSig === text) return;
    let cur = null;
    try { cur = fs.readFileSync(TRUSTED_FILE, 'utf8'); } catch { cur = null; }
    if (cur !== text) atomicWriteFileSync(TRUSTED_FILE, text, { mode: 0o600 });
    _trustedSig = text;
  } catch (e) {
    const k = `trusted-write|${e?.code || ''}`;
    if (_warnKey !== k) console.error(`[security-session] 신뢰 사본(${path.basename(TRUSTED_FILE)})을 쓰지 못했습니다(${String(e?.code || e?.message || e).slice(0, 60)}) — 본 파일이 손상되면 재시작 뒤 복구할 사본이 없습니다. CONFIG_DIR 권한을 확인하세요.`);
    _warnKey = k;
  }
}
const PROBLEM_TEXT = { 'read-error': '읽기 오류', corrupt: '손상', missing: '없음' };
function recoverFrom(problem, source, value) {
  _recovery = { source, problem, at: _recovery?.source === source && _recovery?.problem === problem ? _recovery.at : Date.now() };
  const k = `${problem}|${source}`;
  if (_warnKey !== k) {
    const what = source === 'last-good' ? '이 프로세스가 마지막으로 읽은 값' : source === 'trusted-copy' ? `신뢰 사본(${path.basename(TRUSTED_FILE)})의 값` : '엄격 값(전 계정 OTP 전용 · 단일 세션 · 총 상한 8시간)';
    console.error(`[security-session] ${path.basename(FILE)} ${PROBLEM_TEXT[problem] || problem} — 기본값으로 약해지지 않도록 ${what}으로 계속합니다. 설정 › 세션 보안에서 다시 저장하거나 파일을 복구하세요.`);
  }
  _warnKey = k;
  return value;
}
function readConfiguredRaw() {
  const r = _reader.read();
  if (r.kind === 'ok') {
    _lastGood = r.value; _readErr = null; _recovery = null;
    if (_warnKey && !_warnKey.startsWith('trusted-write|')) _warnKey = '';
    if (typeof r.text === 'string') syncTrustedCopy(r.text);
    return r.value;
  }
  if (r.kind === 'read-error') _readErr = { at: _readErr?.at || Date.now(), code: String(r.error?.code || 'read-error').slice(0, 32) };
  else _readErr = null;   // missing · corrupt(손상본은 readJsonFile 이 보존 — 예전과 같다)
  const problem = r.kind === 'read-error' ? 'read-error' : r.kind === 'corrupt' ? 'corrupt' : 'missing';
  if (_lastGood) return recoverFrom(problem, 'last-good', _lastGood);
  const t = readJsonFile(TRUSTED_FILE, { preserve: false });
  if (t.kind === 'ok') { _lastGood = t.value; _trustedSig = t.text; return recoverFrom(problem, 'trusted-copy', t.value); }
  // 100회차(98회차 반증 — 재현): 기본값은 **두 파일 모두 없을 때만**(신규 설치). 예전 조건은 본 파일만 보아, 본 파일이 없고(손상 보존 뒤 재시작 · 지움)
  //   신뢰 사본이 **있는데 깨졌거나 읽기 오류**(EACCES · EISDIR)면 조용히 기본값(레거시 정책 · 단일 세션 끔 · 총 상한 무제한)으로 내려갔고 recovery 도 없었다
  //   (머리말 ④ '그 밖은 엄격 값' 위반 — secrets-policy S-07 ③ 과 같은 규칙: 흔적이 있으면 신규 설치가 아니다).
  if (problem === 'missing' && t.kind === 'missing') { _recovery = null; return {}; }   // 신규 설치 — 예전과 같다(기본값)
  return recoverFrom(problem, 'strict', { ...STRICT });
}
// 설정 소유 계정을 '파일/환경변수'로도 지정할 수 있게 하는 경로(운영자가 직접 편집).
// portal.env 와 같은 CONFIG_DIR 에 두며, 한 줄에 계정 하나(# 주석 허용).
const OWNERS_FILE = path.join(config.configDir, 'settings-owners.txt');
const DEFAULTS = {
  idleLogoutEnabled: true, idleLogoutMin: 30, settingsOwners: ['noainred'],
  // 세션 만료 경고·연장(v2.428) — 토큰 수명(AUTH_TOKEN_TTL, 기본 8시간)이 다 되기 전에
  // '계속 사용 중인지' 물어보고, 사용자가 확인하면 그만큼 만료를 미룬다.
  sessionWarnEnabled: true,
  sessionWarnMin: 10,     // 만료 몇 분 전에 물어볼지
  sessionExtendMin: 60,   // 확인 시 몇 분 연장할지
  sessionMaxHours: 0,     // 로그인 후 총 세션 상한(시간). 0 = 무제한(연장 횟수 제한 없음)
  // v2.842(사용자 요청 '설정에서 otp 사용여부 변경' — 고른 범위 'Bareos 자동 설정만'): 자동 설정 쓰기 단계(2·3·5단계)마다 본인 OTP 재확인.
  //   기본 켬 · **명시적 false 만** 끈다(없음·손상·모르는 값 = 켬 — 약하게 읽지 않는다). 바꾸려면 이 파일의 다른 값처럼 소유자 + 본인 OTP + 감사.
  bareosSetupOtp: true,
};

// 로그인 자격 정책(전역) — 설정 소유자가 '설정 › 세션 보안'에서 지정. null(미설정)=레거시
// (고권한 OTP 전용, 그 외 혼용). auth.js 가 이 값으로 OTP 강제 여부를 판정한다.
const LOGIN_POLICIES = ['otp_only', 'otp_or_password', 'password_only'];
function normPolicy(v) { return LOGIN_POLICIES.includes(v) ? v : null; }

// Demo/Guest(내장 데모 계정 thedvcdemp) 중복 접속 모드(v2.294) — 설정 소유자가
// '설정 › 세션 보안'에서 지정. 데모는 여러 사람이 공유하는 계정이라 전역 단일 세션과
// 요구가 자주 어긋난다(전역 ON 이면 데모 사용자끼리 서로 로그아웃, 전역 OFF 면 데모만
// 잠그고 싶은 경우). 값:
//   null(미설정=기본)  : 전역 singleSession 설정을 그대로 따름(v2.293 이전과 동일 — 하위호환)
//   'allow'            : 중복 접속 허용 — 전역 단일 세션이 켜져 있어도 데모는 예외
//   'single'           : 중복 접속 차단 — 전역이 꺼져 있어도 데모만 단일 세션 강제
const DEMO_SESSION_MODES = ['allow', 'single'];
function normDemoSession(v) { return DEMO_SESSION_MODES.includes(v) ? v : null; }

// v2.596(감사 CLAMP2596-01): 빈 칸은 미지정(이전 값) — Number('')=0 이 하한·'무제한' 으로 둔갑하지 않게.
function clamp(v, min, max, dflt) { const n = numOrNull(v); return n != null ? Math.max(min, Math.min(max, Math.round(n))) : dflt; }

/** 사용자명 목록 정규화 — 공백 제거·중복 제거·형식 검증·최대 20개. 비면 null(호출부에서 거부). */
function normOwners(arr) {
  if (!Array.isArray(arr)) return null;
  const out = [];
  for (const x of arr) {
    const s = String(x || '').trim();
    if (s && /^[A-Za-z0-9._@-]{2,64}$/.test(s) && !out.includes(s)) out.push(s);
  }
  return out.slice(0, 20);
}

/** 파일에 저장된 '설정된' 값만 로드(자동 포함분 미반영). 저장/편집 경로가 기준으로 삼는다. */
export function loadConfiguredSecurity() {
  // 파싱 실패를 조용히 DEFAULTS 로 리셋하면 UI 로 저장한 설정 소유자·완화 정책이 소리 없이
  // 사라지고, 다음 저장이 손상본을 덮어써 복구 기회도 없다 → 손상본을 보존하고 로그를 남긴다
  // (auth.js·deployRegistry.js 와 같은 패턴. 2026-08-13 감사 잔여 항목). 읽기 오류는 손상이 아니다(88회차 F1 — 위 readConfiguredRaw).
  const p = readConfiguredRaw();
  const owners = normOwners(p.settingsOwners);
  return {
    idleLogoutEnabled: p.idleLogoutEnabled !== undefined ? !!p.idleLogoutEnabled : DEFAULTS.idleLogoutEnabled,
    idleLogoutMin: clamp(p.idleLogoutMin, 1, 1440, DEFAULTS.idleLogoutMin), // 1분~24시간
    settingsOwners: owners && owners.length ? owners : DEFAULTS.settingsOwners.slice(),
    loginPolicy: normPolicy(p.loginPolicy), // null = 미설정(레거시)
    singleSession: !!p.singleSession,       // 단일 세션 강제(ID 공유 금지). 기본 false(옵트인).
    demoSession: normDemoSession(p.demoSession), // null=전역 따름 | 'allow' 중복 허용 | 'single' 중복 차단(v2.294)
    sessionWarnEnabled: p.sessionWarnEnabled !== undefined ? !!p.sessionWarnEnabled : DEFAULTS.sessionWarnEnabled,
    sessionWarnMin: clamp(p.sessionWarnMin, 1, 120, DEFAULTS.sessionWarnMin),      // 1분~2시간 전
    sessionExtendMin: clamp(p.sessionExtendMin, 5, 720, DEFAULTS.sessionExtendMin), // 5분~12시간
    // 0 = 무제한. clamp 는 0 을 하한으로 올려버리므로 여기서만 별도 처리한다.
    sessionMaxHours: (p.sessionMaxHours === 0 || p.sessionMaxHours === '0') ? 0 : clamp(p.sessionMaxHours, 0, 720, DEFAULTS.sessionMaxHours),
    bareosSetupOtp: p.bareosSetupOtp !== false,   // v2.842: 불리언 false 만 끔(문자열 'false'·0·null·없음 = 켬)
  };
}

/**
 * v2.842: Bareos 자동 설정 쓰기 단계에 본인 OTP 재확인을 거는가(라우트 setupGate 가 요청마다 부른다 — 캐시 없이 지금 파일 값).
 * 파일을 못 읽거나 손상이면 켬(loadConfiguredSecurity 가 손상본을 보존하고 기본값 = 켬).
 */
export function bareosSetupOtpRequired() {
  try { return loadConfiguredSecurity().bareosSetupOtp !== false; } catch { return true; }
}

// 로그인 정책·단일세션 캐시 — resolveTokenUser(매 /api 요청)가 읽는 핫패스라 파일 read 를 매
// 요청 하지 않도록 3초 캐시한다. 저장(saveSessionSecurity)·외부 편집은 최대 3초 안에 반영된다.
// 반증 11f S2: 시계가 뒤로 가면(now < at) 곧바로 다시 읽는다 — 한쪽 비교는 읽기 오류 동안의 값을 그 차만큼 굳혔다(재현: 기동 때 EACCES 의 엄격 값이 9시간 역행 뒤 1시간이 지나도 그대로). 아래 다섯 캐시 모두.
const HOT_MS = 3000;
const hot = (now, at) => inRetryWindow(now, at + HOT_MS, HOT_MS);
let _polAt = 0, _polCache = null;
export function effectiveLoginPolicy() {
  const now = Date.now();
  if (_polAt && hot(now, _polAt)) return _polCache;
  _polCache = loadConfiguredSecurity().loginPolicy;
  _polAt = now;
  return _polCache;
}

// 단일 세션 강제 여부(핫패스 캐시) — resolveTokenUser 가 매 요청 참조한다.
let _ssAt = 0, _ssCache = false;
export function singleSessionEnabled() {
  const now = Date.now();
  if (_ssAt && hot(now, _ssAt)) return _ssCache;
  _ssCache = !!loadConfiguredSecurity().singleSession;
  _ssAt = now;
  return _ssCache;
}

// 세션 수명 정책(핫패스 캐시, 2026-10-09 검토 S-05·S-06) — resolveTokenUser 가 매 요청 유휴·총 상한을 본다.
// 파일을 매 요청 읽지 않게 3초 캐시하고 저장 시 즉시 무효화한다(로그인 정책 캐시와 같은 규칙).
let _spAt = 0, _spCache = null;
export function sessionPolicySettings() {
  const now = Date.now();
  if (_spAt && hot(now, _spAt) && _spCache) return _spCache;
  const c = loadConfiguredSecurity();
  _spCache = {
    idleLogoutEnabled: !!c.idleLogoutEnabled,
    idleLogoutMin: c.idleLogoutMin,
    sessionMaxHours: Number(c.sessionMaxHours) || 0,
    sessionWarnMin: c.sessionWarnMin,
    sessionExtendMin: c.sessionExtendMin,
  };
  _spAt = now;
  return _spCache;
}

// Demo/Guest 중복 접속 모드(핫패스 캐시, v2.294) — resolveTokenUser 가 데모 토큰마다 참조.
let _dsAt = 0, _dsCache = null;
export function demoSessionMode() {
  const now = Date.now();
  if (_dsAt && hot(now, _dsAt)) return _dsCache;
  _dsCache = loadConfiguredSecurity().demoSession;
  _dsAt = now;
  return _dsCache;
}

/**
 * '이 사용자에게 단일 세션을 강제해야 하는가' 단일 판정점(v2.294).
 * 로그인 라우트(sid 발급 여부)와 resolveTokenUser(sid 대조 여부)가 **둘 다 이 함수 하나**를
 * 타야 한다 — 두 곳이 각자 판정하면 한쪽만 고친 날 'sid 없는 토큰 발급 + 검사는 강제'로
 * 데모 계정이 로그인 즉시 벽돌이 되는 비대칭이 생긴다(발급·검사 규칙은 항상 쌍).
 * @param {boolean} isDemo 사용자 레코드의 demo 플래그(내장 데모 계정)
 */
export function singleSessionRequired(isDemo) {
  if (!isDemo) return singleSessionEnabled();
  const m = demoSessionMode();
  if (m === 'allow') return false;  // 데모는 중복 허용 — 전역 단일 세션이어도 예외
  if (m === 'single') return true;  // 데모만 단일 세션 — 전역이 꺼져 있어도 강제
  return singleSessionEnabled();    // 미설정 = 전역 따름(하위호환)
}

/**
 * 사용자별 로그인 방식 재정의 — **설정 UI 에 노출하지 않는 서버 구성 파일 전용 경로**(요구사항).
 * 운영자가 서버에서 직접 편집한다(settings-owners.txt 와 같은 패턴):
 *   ① CONFIG_DIR/login-policy-users.txt : 한 줄에 하나 — `<사용자명>=<방식>`
 *      (`#` 주석 허용, 구분자는 `=`/`:`/공백). 방식은 별칭 `otp`/`password`/`both`
 *      또는 정식 값 `otp_only`/`password_only`/`otp_or_password`.
 *   ② portal.env 의 LOGIN_POLICY_USERS : 콤마 구분(예: `LOGIN_POLICY_USERS=jdoe=password,svc=otp`)
 * 같은 사용자가 양쪽에 있으면 **파일이 이긴다**. auth.js 가 '사용자별 재정의 > 전역 정책 >
 * 레거시 기본' 순으로 적용한다(긴급 env OTP_ROLE_ENFORCE=false 는 그보다 우선).
 */
const USER_POLICY_FILE = path.join(config.configDir, 'login-policy-users.txt');
const POLICY_ALIASES = {
  otp: 'otp_only', otp_only: 'otp_only',
  password: 'password_only', password_only: 'password_only', pw: 'password_only',
  both: 'otp_or_password', otp_or_password: 'otp_or_password',
  'otp+password': 'otp_or_password', 'password+otp': 'otp_or_password',
};

let _upolAt = 0, _upolCache = new Map(), _upolWarned = '';
export function fileUserLoginPolicies() {
  const now = Date.now();
  if (_upolAt && hot(now, _upolAt)) return _upolCache;
  const map = new Map();
  const bad = [];
  const addEntry = (src, rawUser, rawPol) => {
    const user = String(rawUser || '').trim();
    const pol = POLICY_ALIASES[String(rawPol || '').trim().toLowerCase()];
    if (!/^[A-Za-z0-9._@-]{2,64}$/.test(user) || !pol) { bad.push(`${src}:${rawUser}=${rawPol}`); return; }
    map.set(user, pol);
  };
  const parseLine = (src, s) => {
    const m = s.match(/^([^=:\s]+)\s*[=:\s]\s*(\S+)$/);
    if (m) addEntry(src, m[1], m[2]); else bad.push(`${src}:${s}`);
  };
  // env 를 먼저 넣고 파일이 나중에 덮어쓴다(파일 우선).
  for (const ent of String(process.env.LOGIN_POLICY_USERS || '').split(',')) {
    const s = ent.trim();
    if (s) parseLine('env', s);
  }
  try {
    if (!fileMissing(USER_POLICY_FILE)) {   // 134회차: stat 실패(existsSync 는 false)도 아래 읽기 실패 경고로 간다 — 무음으로 전역 정책이 되지 않게
      for (const line of fs.readFileSync(USER_POLICY_FILE, 'utf8').split(/\r?\n/)) {
        const s = line.split('#')[0].trim();
        if (s) parseLine('file', s);
      }
    }
  } catch (e) {
    // 읽기 실패(권한/IO)는 빈 재정의로 계속(전역 정책만 적용). ⚠ 19회차 B-2 정정: 'fail-closed' 가 아니다 — 사용자별 재정의가 전역보다 강했으면
    //   읽기 실패가 그 사용자의 정책을 약하게 만든다(처리 방향은 security-session.json 손상과 함께 사용자 결정 대기). 형식 오류와 달리
    // 완전 무증상이면 운영자가 진단할 단서가 없으므로 같은 1회 경고 경로에 태운다.
    bad.push(`file:읽기 실패(${e?.code || e?.message || 'error'})`);
  }
  // 형식 오류는 무시하되 내용이 바뀔 때 1회만 경고(3초 캐시 주기마다 로그 도배 방지).
  const sig = bad.join('|');
  if (sig && sig !== _upolWarned) console.warn(`[auth] login-policy-users 형식 오류 무시: ${bad.join(' · ')}`);
  _upolWarned = sig;
  _upolCache = map;
  _upolAt = now;
  return map;
}

/** 이 사용자의 로그인 방식 재정의(정식 값) 또는 null(재정의 없음 → 전역 정책 적용). */
export function userLoginPolicy(username) {
  return fileUserLoginPolicies().get(String(username || '')) || null;
}

/** 사용자 이름 형식(파일·env 와 같은 규칙). */
const USER_RE = /^[A-Za-z0-9._@-]{2,64}$/;

/**
 * 이 사용자의 재정의가 어디서 오는가(v2.723 CLI 계정 메뉴용) — 파일 값과 env 값을 따로 돌려준다.
 * 적용 규칙은 그대로다(파일이 env 를 이긴다). 형식이 틀린 줄은 없는 것으로 본다.
 * @returns {{ file: string|null, env: string|null, effective: string|null }}
 */
export function loginPolicyOverrideOf(username) {
  const want = String(username || '');
  const pick = (lines) => {
    let out = null;
    for (const raw of lines) {
      const m = raw.match(/^([^=:\s]+)\s*[=:\s]\s*(\S+)$/);
      if (m && m[1] === want) out = POLICY_ALIASES[String(m[2]).toLowerCase()] || out;
    }
    return out;
  };
  const env = pick(String(process.env.LOGIN_POLICY_USERS || '').split(',').map((x) => x.trim()).filter(Boolean));
  let file = null;
  try {
    if (fs.existsSync(USER_POLICY_FILE)) file = pick(fs.readFileSync(USER_POLICY_FILE, 'utf8').split(/\r?\n/).map((l) => l.split('#')[0].trim()).filter(Boolean));
  } catch { file = null; }
  return { file, env, effective: file || env };
}

/**
 * 파일의 사용자별 재정의를 쓰거나(policy) 지운다(null) — v2.723 CLI 계정 메뉴 전용.
 * 다른 줄·주석은 그대로 두고 그 사용자의 줄만 바꾼다(같은 사용자 줄이 여럿이면 하나로 합친다).
 * 원자적 쓰기(0600). 쓰고 나면 캐시를 비워 바로 적용한다(포탈 프로세스는 3초 캐시 뒤 다시 읽는다 — 재시작 불필요).
 * @param {string} username
 * @param {string|null} policy 별칭(otp·password·both) 또는 정식 값, null 이면 재정의 삭제
 * @returns {{ ok: boolean, reason?: string, file: string, policy: string|null }}
 */
export function setFileLoginPolicy(username, policy) {
  const user = String(username || '').trim();
  if (!USER_RE.test(user)) return { ok: false, reason: '사용자 ID 형식이 올바르지 않습니다.', file: USER_POLICY_FILE, policy: null };
  let canon = null;
  if (policy != null) {
    canon = POLICY_ALIASES[String(policy).trim().toLowerCase()] || null;
    if (!canon) return { ok: false, reason: `로그인 방식은 ${Object.keys(POLICY_ALIASES).join('·')} 중 하나여야 합니다.`, file: USER_POLICY_FILE, policy: null };
  }
  let lines = [];
  try {
    if (!fileMissing(USER_POLICY_FILE)) lines = fs.readFileSync(USER_POLICY_FILE, 'utf8').split(/\r?\n/);   // 134회차: stat 실패는 없음이 아니다 — 그 한 줄만 든 파일로 덮지 않는다
  } catch (e) {
    return { ok: false, reason: `재정의 파일을 읽지 못했습니다(${e.code || e.message}) — 덮어쓰지 않습니다.`, file: USER_POLICY_FILE, policy: null };
  }
  const isUserLine = (l) => {
    const m = l.split('#')[0].trim().match(/^([^=:\s]+)\s*[=:\s]\s*(\S+)$/);
    return !!m && m[1] === user;
  };
  // v2.727(감사 B-08): 같은 줄의 인라인 주석(`alice=otp # 담당자 메모`)은 보존한다 — 머리말 '다른 줄·주석은 그대로' 의 예외였다.
  const inlineComment = (l) => { const i = l.indexOf('#'); return i >= 0 ? ` ${l.slice(i).trim()}` : ''; };
  let placed = false;
  const out = [];
  for (const l of lines) {
    if (!isUserLine(l)) { out.push(l); continue; }
    if (canon && !placed) { out.push(`${user}=${canon}${inlineComment(l)}`); placed = true; }
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  if (canon && !placed) {
    if (!out.length) out.push('# 사용자별 로그인 방식 재정의 — <사용자>=<otp_only|password_only|otp_or_password> (CLI 계정 메뉴·운영자가 직접 편집)');
    out.push(`${user}=${canon}`);
  }
  atomicWriteFileSync(USER_POLICY_FILE, `${out.join('\n')}\n`, { mode: 0o600 });
  invalidateLoginPolicyCache();
  return { ok: true, file: USER_POLICY_FILE, policy: canon };
}

/** 테스트·핫리로드용 — 전역/사용자별 로그인 정책 캐시를 즉시 무효화. */
export function invalidateLoginPolicyCache() { _polAt = 0; _upolAt = 0; _ssAt = 0; _spAt = 0; }

/**
 * 파일/환경변수로 지정한 설정 소유 계정 — 운영자가 서버에서 직접 편집하는 경로.
 *   ① CONFIG_DIR/settings-owners.txt : 한 줄에 계정 하나(빈 줄·`#` 주석 무시)
 *   ② portal.env 의 SETTINGS_OWNERS  : 콤마 구분(예: SETTINGS_OWNERS=noainred,junho)
 * UI(설정 › 세션 보안)에서 저장하는 값과 **합쳐서** 적용되며 파일에는 남기지 않는다
 * (= UI 저장이 이 값을 덮어쓰거나 지우지 못한다). 모든 관리자가 설정 화면에 못 들어가는
 * 잠금 상황에서 서버 파일만 고쳐 복구할 수 있는 안전장치다.
 */
export function fileSettingsOwners() {
  const out = [];
  try {
    if (fs.existsSync(OWNERS_FILE)) {
      for (const line of fs.readFileSync(OWNERS_FILE, 'utf8').split(/\r?\n/)) {
        const s = line.split('#')[0].trim();
        if (s) out.push(s);
      }
    }
  } catch { /* 읽기 실패는 무시(다른 소스로 계속) */ }
  for (const s of String(process.env.SETTINGS_OWNERS || '').split(',')) {
    const v = s.trim();
    if (v) out.push(v);
  }
  return normOwners(out) || [];
}

/** 중앙이 배포(managed)한 admin 계정명 — 이 엣지의 설정 소유 계정에 자동 포함할 대상. */
export function managedAdminOwners() {
  try { return listManagedUsers().filter((u) => u.role === 'admin').map((u) => u.username); } catch { return []; }
}

/**
 * 유효 세션 보안 설정(클라이언트 제공용).
 * 설정 소유 계정 = 'UI 저장분' + '서버 파일/환경변수 지정분' + '중앙 배포 admin' + 수퍼관리자.
 * 뒤 세 가지는 파일(security-session.json)에 남기지 않으므로, UI 저장이 이들을 지울 수 없다
 * (중앙에서 admin 을 회수하거나 settings-owners.txt 에서 빼면 자동으로 소유자에서도 빠진다).
 */
export function loadSessionSecurity() {
  const raw = loadConfiguredSecurity();
  // 수퍼관리자(noainred)는 소유자 목록에서 제외돼도 항상 자동 포함 — 최고 권한 계정이 설정
  // 접근을 잃는 잠금 사고 방지(파일에는 남기지 않아 표시상으로도 '자동 포함'으로 동작).
  return {
    ...raw,
    settingsOwners: [...new Set([
      ...raw.settingsOwners,
      ...fileSettingsOwners(),   // CONFIG_DIR/settings-owners.txt · SETTINGS_OWNERS
      ...managedAdminOwners(),
      'noainred',
    ])],
  };
}

export function saveSessionSecurity(partial = {}) {
  const cur = loadConfiguredSecurity(); // 저장 기준은 '설정된' 소유 계정만(자동 포함된 managed admin은 파일에 안 남김)
  // 88회차 F1: 읽기 오류 동안은 쓰지 않는다 — 원자 쓰기(rename)는 읽지 못한 원본도 대체한다(기본값 기반 값으로 소유자 · 정책을 덮는다).
  if (_readErr) throw Object.assign(new Error(`security-session.json 을 읽지 못하는 상태(${_readErr.code})라 저장하지 않았습니다 — 원본을 덮지 않습니다. 파일 소유자 · 권한(포탈 서비스 계정 · 0600)을 고친 뒤 다시 저장하세요.`), { status: 503, code: 'settings-unreadable' });
  let owners = cur.settingsOwners;
  if (partial.settingsOwners !== undefined) {
    const n = normOwners(partial.settingsOwners);
    if (!n || !n.length) throw new Error('설정 소유 계정은 최소 1개 이상이어야 합니다.');
    owners = n;
  }
  // 로그인 정책 — 잘못된 값은 무시하고 기존 값을 유지(무관한 저장이 정책을 바꾸지 않게, UI 는
  // 사용자가 라디오를 실제로 바꿨을 때만 loginPolicy 를 전송한다).
  let loginPolicy = cur.loginPolicy;
  if (partial.loginPolicy !== undefined) { const n = normPolicy(partial.loginPolicy); if (n) loginPolicy = n; }
  const next = {
    idleLogoutEnabled: partial.idleLogoutEnabled !== undefined ? !!partial.idleLogoutEnabled : cur.idleLogoutEnabled,
    idleLogoutMin: partial.idleLogoutMin !== undefined ? clamp(partial.idleLogoutMin, 1, 1440, cur.idleLogoutMin) : cur.idleLogoutMin,
    settingsOwners: owners,
    loginPolicy, // null = 미설정(레거시)
    singleSession: partial.singleSession !== undefined ? !!partial.singleSession : cur.singleSession,
    // Demo 중복 접속(v2.294) — undefined 면 기존 유지, 제공되면 정규화(무효값·null = '전역 따름'으로
    // 명시 리셋). loginPolicy 와 달리 null 리셋을 허용하는 이유: '전역 따름'이 정식 상태값이다.
    demoSession: partial.demoSession !== undefined ? normDemoSession(partial.demoSession) : cur.demoSession,
    sessionWarnEnabled: partial.sessionWarnEnabled !== undefined ? !!partial.sessionWarnEnabled : cur.sessionWarnEnabled,
    sessionWarnMin: partial.sessionWarnMin !== undefined ? clamp(partial.sessionWarnMin, 1, 120, cur.sessionWarnMin) : cur.sessionWarnMin,
    sessionExtendMin: partial.sessionExtendMin !== undefined ? clamp(partial.sessionExtendMin, 5, 720, cur.sessionExtendMin) : cur.sessionExtendMin,
    sessionMaxHours: partial.sessionMaxHours !== undefined
      // 빈 칸은 이전 값 유지(예전엔 '' → 0 = 무제한이라 8시간 강제 로그아웃이 조용히 풀렸다). 명시적 0 만 무제한.
      ? (numOrNull(partial.sessionMaxHours) === 0 ? 0 : clamp(partial.sessionMaxHours, 0, 720, cur.sessionMaxHours))
      : cur.sessionMaxHours,
    // v2.842: 불리언일 때만 바꾼다(빠졌거나 'false' 같은 글자면 그대로 — 무관한 저장·옛 화면이 보안 설정을 끄지 않게)
    bareosSetupOtp: typeof partial.bareosSetupOtp === 'boolean' ? partial.bareosSetupOtp : cur.bareosSetupOtp,
  };
  // 원자적 쓰기 — settingsOwners(설정 편집 권한)를 담는 권한 config. 부분기록으로 손상되면
  // 로드가 DEFAULTS로 조용히 리셋돼 소유자 경계가 무너진다.
  const text = JSON.stringify(next, null, 2);
  atomicWriteFileSync(FILE, text, { mode: 0o600 });
  _lastGood = next; _recovery = null;
  syncTrustedCopy(text);   // 98회차: 저장한 값이 곧 신뢰 사본(S-07 과 같게 — 저장 · 정상 읽기 때 맞춘다)
  _polAt = 0; _ssAt = 0; _dsAt = 0; _spAt = 0; // 로그인 정책·단일세션·데모모드·세션 수명 정책 캐시 즉시 무효화
  return next;
}

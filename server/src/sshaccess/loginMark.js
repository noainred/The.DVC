/**
 * sshaccess/loginMark.js — ‘로그인은 됐다’ 표시(점검 1회차 R2 · T4 · 2회차 상태 Q1(b)).
 *
 * 계정 탐침(accountGate)은 로그인 뒤에 실패한 결과(df 마운트 못 찾음 · 형식 못 읽음 · 명령 시한 등)를 ‘성공’ 으로 봐야 한다 —
 * 비밀번호는 받아들여졌다. 예전에는 ‘모름’ 으로 봐 같은 계정 서버를 하나씩 직렬로 풀었다.
 * 결과 객체의 모양을 바꾸지 않으려고(폴러 결과는 화면 · 엣지 · 시험이 모양을 본다) WeakSet 에 표시한다. 무의존 leaf.
 */
const LOGGED = new WeakSet();

/** 로그인 뒤에 만든 결과에 표시한다(그대로 돌려준다). */
export function markLoggedIn(o) {
  if (o && typeof o === 'object') LOGGED.add(o);
  return o;
}

/** 로그인은 됐던 결과인가(`loggedIn: true` 칸 — 코어 readServer · 또는 markLoggedIn 표시). */
export function wasLoggedIn(o) {
  return !!o && typeof o === 'object' && (o.loggedIn === true || LOGGED.has(o));
}

/*
 * 2회차 보안 B1: 비밀번호를 **보낸 뒤** 판정을 받지 못한 결과(로그인 시한 · 끊김) — 서버 쪽에서는 거부로 셌을 수 있다(AD 잠금 횟수).
 * 계정 탐침은 이것을 ‘연결 실패(비밀번호 안 감)’ 와 가른다: 남은 서버에 이어서 보내지 않고, 연달으면 계정을 멈춘다(accountGate).
 */
const SENT = new WeakSet();
/** 비밀번호를 보낸 결과에 표시한다(그대로 돌려준다). */
export function markPasswordSent(o) {
  if (o && typeof o === 'object') SENT.add(o);
  return o;
}
/** 비밀번호를 보냈던 결과인가(`passwordSent: true` 칸 또는 markPasswordSent 표시). */
export function wasPasswordSent(o) {
  return !!o && typeof o === 'object' && (o.passwordSent === true || SENT.has(o));
}

/*
 * 비밀번호를 받기 **전에** 서버가 받아 준 로그인(한 번만 모드 — `proxy/sshExec.js singlePasswordAttempt` 가 'none' 을 먼저 보낸다. none 수락 · 질문 없는
 * keyboard-interactive 면 `onPasswordSent` 가 울리지 않은 채 로그인된다): 읽은 것은 사실이지만 **그 비밀번호가 맞다는 근거가 아니다**.
 * 계정 탐침(accountGate · credGate)은 이 결과를 판정에 넣지 않고('skip' — 빠른 길을 열지 않는다 · 다음 서버가 탐침), 폴러는 서버별 인증 정지를 풀지 않는다.
 * 표시는 비밀번호로 로그인한 결과에만 — 비밀번호를 보낸 로그인에는 달지 않는다(부르는 곳이 `onPasswordSent` 로 가른다 · pwrotate/chSsh.js 와 같은 판정).
 * 키 로그인은 `onKeySent` 를 단 호출부에서 키를 내지 않은 로그인에만 단다(19회차 PN-L8 — pwUnprovenLogin keySent).
 */
const UNPROVEN = new WeakSet();
/** 비밀번호를 보내지 않은 채 로그인된 결과에 표시한다(그대로 돌려준다). */
export function markPwUnproven(o) {
  if (o && typeof o === 'object') UNPROVEN.add(o);
  return o;
}
/** 비밀번호를 보내지 않은 채 로그인된 결과인가(`pwUnproven: true` 칸 또는 markPwUnproven 표시). */
export function wasPwUnproven(o) {
  return !!o && typeof o === 'object' && (o.pwUnproven === true || UNPROVEN.has(o));
}
/**
 * 그 로그인이 자격 판정이 아닌가 — 비밀번호로 로그인했는데(키가 아님) 비밀번호를 보낸 적이 없다.
 * 19회차 PN-L8: 키 로그인도 ssh2 는 'none' 을 먼저 보낸다 — 서버가 none 을 받아 주면 **키를 내지 않은 채** 로그인된다(키가 맞는지 · 설치됐는지 근거가 아니다).
 *   `keySent` 를 넘긴 호출부(sshExec `onKeySent` 를 단 곳)만 키 로그인을 가른다: false 면 판정 아님. 넘기지 않으면(undefined) 예전처럼 키 로그인은 판정이다.
 *   표지 · 소비처(계정 탐침 skip · 정지 풀기 안 함 · 사용 기록 'pw-unasked')는 비밀번호와 같다 — 판정 코어 하나.
 */
export const pwUnprovenLogin = ({ privateKey = null, sent = false, keySent } = {}) => (privateKey ? keySent === false : !sent);
/** 그 키 로그인이 키를 내지 않은 채 된 것인가(문구를 가를 때 — 판정은 pwUnprovenLogin 하나). */
export const keyUnprovenLogin = ({ privateKey = null, keySent } = {}) => !!privateKey && keySent === false;

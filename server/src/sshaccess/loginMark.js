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

/*
 * v3.141(재현 — 배포판에도 있었다 · 7차 반증 7E-1 · 7E-2): 비밀번호를 **한 번도 보내지 않은 채 로그인 단계에서** 끝난 접속. ssh2 는 그때도 ‘All configured authentication methods failed’
 *   (level client-authentication)로 끝낸다. 키 로그인의 거부는 들지 않는다 — 그것은 키의 거부다.
 *   ① **공통 계정 값의 거부가 아니다** — 보낸 비밀번호가 없다. 다른 서버로 확인하지도 계정을 멈추지도 않는다(그렇게 세던 판: 그런 서버를 먼저 만나면 그 계정을 쓰는 서버 전부의 수집이 섰다).
 *   ② **닿지 않은 것도 아니다** — 로그인 단계까지 갔다. 계정 탐침 · 일괄 문이 망이 끊긴 것으로 세던 판은 뒤의 멀쩡한 서버까지 쉬게 했다(앞쪽 다섯 대면 영원히). 그래서 결과에 표지(pwUnsent)를 단다:
 *      문은 세지 않고 곧바로 다음 서버로 간다 · 값이 맞다고도 하지 않는다 · 탐침 차례에서는 뒤로 미룬다.
 *   ③ 그 서버를 멈출지는 **서버가 그 로그인을 실패로 셌는가**로 가른다(접속 단계의 표지로 — 글로 가르지 않는다. 표지가 없으면 거부로 본다):
 *      · 서버가 알린 방식에 password 도 keyboard-interactive 도 없어 우리가 아무 방식도 시작하지 않았다(sshExec `noPwMethod`) — 비밀번호 로그인을 받지 않는 서버다. 거부가 아니다: 멈추지 않고, 서버가 다시 받으면 저절로 이어진다.
 *      · 시작한 로그인을 서버가 **묻지 않고 거부**했다(잠긴 계정 · 접속 제한 — PAM) · 첫 물음이 비밀번호 하나가 아니어서 우리가 답하지 않고 끊었다 — 서버는 실패로 센다(pam_tally2 — 재현: 주기마다 하나씩 쌓여 포탈이
 *        그 계정을 잠갔다). 거부다: 그 서버만 멈춘다.
 */
const UNSENT = new WeakSet();
/** 그렇게 끝난 결과에 표시한다(그대로 돌려준다). */
export function markPwUnsent(o) {
  if (o && typeof o === 'object') UNSENT.add(o);
  return o;
}
/** 그렇게 끝난 결과인가(`pwUnsent: true` 칸 또는 markPwUnsent 표시). */
export function wasPwUnsent(o) {
  return !!o && typeof o === 'object' && (o.pwUnsent === true || UNSENT.has(o));
}
/**
 * 로그인하지 못한 SSH 접속이 그 경우인가. 한 번만 모드(`singlePasswordAttempt`)의 접속에만 쓴다: `onPasswordSent` 가 실제로 보낸 때만 울린다.
 * @param {{denied:boolean, privateKey?:string|null, sent?:boolean}} o  denied — 로그인 전에 끝났고 인증 실패 꼴이다(부르는 곳의 판정식 그대로) · privateKey — 키로 붙었다(그 거부는 키의 거부다) · sent — 비밀번호를 보냈다
 */
export const pwUnsentLogin = ({ denied, privateKey = null, sent = false }) => !!denied && !privateKey && !sent;
/** 비밀번호 로그인을 받지 않는 서버로 끝난 로그인의 종류 — 사람이 누른 확인의 kind · 사용 기록의 코드(비밀번호 일괄 변경의 사유 코드와 같은 이름). */
export const NO_PW_LOGIN = 'no-password-login';
/** ⚠ 인증 실패로 읽히는 낱말을 넣지 않는다 — 표지가 없는 결과(옛 엣지의 회신 · 예약 점검)는 글로 거부를 가른다(util/authGuard.js · 시험이 고정). */
export const NO_PW_LOGIN_TEXT = '이 서버는 비밀번호 로그인을 받지 않습니다 — 비밀번호를 보내지 않았습니다.';
/** 서버가 묻지 않고 거부했다 — 같은 까닭으로 여기에는 인증 실패로 읽히는 낱말이 **있어야** 한다. */
export const PW_UNASKED_TEXT = '서버가 비밀번호를 묻지 않고 로그인을 거부했습니다(authentication failed — 비밀번호를 보내지 않았습니다). 서버에서 이 계정의 잠금과 접속 제한을 확인하세요.';
/** 비밀번호 로그인을 받지 않는 서버면 그 글, 아니면 ''(거부이거나 그 밖의 실패). e = withSsh 가 던진 오류 · o = pwUnsentLogin 의 것 */
export const noPwLoginText = (e, o) => (pwUnsentLogin(o) && e?.noPwMethod === true ? NO_PW_LOGIN_TEXT : '');
/** 그렇게 끝난 까닭 — 화면의 글: 비밀번호 로그인을 받지 않음 · 답하지 않고 끊음(그 오류의 글) · 묻지 않고 거부됨. 그 경우가 아니면(비밀번호를 보낸 거부 · 키의 거부 · 그 밖의 실패) ''. */
export const pwUnsentWhy = (e, o) => noPwLoginText(e, o) || (!pwUnsentLogin(o) ? '' : e?.sshSecondFactor === true ? String(e.message) : PW_UNASKED_TEXT);
/** 서버별 정지의 글 끝 — 어떻게 하면 풀리는가. 비밀번호를 보내지 않은 거부로 멈춘 서버(정지 기록의 까닭이 위의 글들이다)는 비밀번호를 고쳐서 풀리는 것이 아니다 — 까닭과 푸는 길을 말한다. 화면의 글만 고른다. */
export const resumeHint = (stop) => (/비밀번호를 보내지 않았습니다/.test(stop?.reason || '') ? `${stop.reason.replace(/\.$/, '')}. 서버를 고친 뒤 ‘지금 수집’ 이 통하면 풀립니다` : '비밀번호를 고치면 자동 재개합니다');

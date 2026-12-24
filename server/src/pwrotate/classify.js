/**
 * pwrotate/classify.js — 상태 분류의 **단일 코어**(순수). 모든 화면 · 요약 · 차단기가 이 파일의 분류만 쓴다(설계 §4-1 M7).
 *
 * 원칙(루트 CLAUDE.md '못 읽은 값은 0 이 아니다'):
 *  · 닿지 못함 · 못 읽음은 '실패' 에도 '정상' 에도 넣지 않고 **따로 센다**.
 *  · 시도조차 안 한 것(pending)과 시도해서 안 맞은 것(mismatch)을 같은 칸에 넣지 않는다.
 *  · '검증 실패' 는 **인증 거부가 분명할 때만**이다. 시한 초과 · 접속 실패 · 잠금 표지는 '검증 대기' 다(§4-1 H3 — 정상 변경을 되돌리지 않게).
 */

/** 대상(서버) 상태. */
export const STATES = Object.freeze([
  'pending',        // 대기 — 아직 시도하지 않음
  'running',        // 진행 중(변경 명령을 보내기 전)
  'sent',           // 변경 보냄 — 결과를 받지 못함(재개하면 다시 보내지 않고 검증부터)
  'changed',        // 변경 · 검증됨
  'verify-pending', // 변경함 · 검증 대기(닿지 못함 · 시한 초과 · 잠금 표지 — 되돌리지 않는다)
  'check',          // 확인 필요 — 변경했으나 새 값으로 인증 거부
  'reverted',       // 되돌림 — 옛 값(침해 가정)으로 남음. 확인 필요 중 최우선
  'mismatch',       // 후보 불일치 — 미변경
  'unreachable',    // 닿지 못함 — 미변경
  'failed',         // 변경 명령이 거절됨 — 미변경(정책 위반 등)
  'excluded',       // 제외 — 바꾸면 안 되거나 바꿀 수 없음(사유 코드)
  'skipped',        // 건너뜀 — 같은 작전에서 이미 변경 · 검증됨
]);

/** 끝 상태(그 단계에서 더 할 일이 없다 — §4-1 M4 단계 완료 정의). */
export const TERMINAL = new Set(['changed', 'verify-pending', 'check', 'reverted', 'mismatch', 'unreachable', 'failed', 'excluded', 'skipped']);
/** 서버의 값이 바뀌었(을 수 있)다 — 원장의 '변경 예정' 값을 버리면 안 되는 상태. */
export const MAYBE_CHANGED = new Set(['sent', 'changed', 'verify-pending', 'check']);
/** 사람이 봐야 하는 상태(우선순위 순). */
export const ATTENTION = Object.freeze(['reverted', 'check', 'sent', 'verify-pending', 'failed', 'mismatch']);

export const STATE_LABEL = Object.freeze({
  pending: '대기', running: '진행 중', sent: '변경 보냄 · 결과 모름', changed: '변경 · 검증됨', 'verify-pending': '변경함 · 검증 대기',
  check: '확인 필요', reverted: '되돌림 · 확인 필요', mismatch: '후보 불일치', unreachable: '닿지 못함', failed: '변경 거절', excluded: '제외', skipped: '건너뜀',
});

/** 제외 · 실패 사유 코드(엣지가 보낸 값은 이 목록으로 정제한다). */
export const REASONS = Object.freeze({
  'no-channel': '통로 없음(전원 꺼짐 · Tools 없음 · 주소 없음 · 계정 등록 없음)',
  template: '템플릿',
  'powered-off': '전원 꺼짐',
  'tools-off': 'VMware Tools 가 돌고 있지 않음',
  'kind-unknown': '서버 종류를 모름',
  'winrm-none': '물리 Windows — 접속 모듈(WinRM)이 아직 없음',   // v3.92 까지의 회차 기록에 남아 있다(v3.93 부터 WinRM 통로)
  'input-missing': '서버가 값을 받지 못함(WinRM 표준 입력) — 바꾸지 않음',
  'domain-controller': '도메인 컨트롤러 — 로컬 계정이 없어 바꾸면 도메인 계정이 바뀝니다',
  'directory-account': '로컬 파일 계정이 아님(LDAP · SSSD 등)',
  'account-missing': '그 계정이 서버에 없음',
  'no-escalation': '로그인되나 root 가 될 수 없음',
  'not-admin': '로그인되나 관리자가 아님',
  laps: 'LAPS 가 값을 다시 덮어쓰는 서버',
  'in-other-op': '다른 회차가 잡고 있음',
  'duplicate-address': '같은 주소로 먼저 등록된 서버가 있음 — 그 서버 쪽에서 바꿉니다',
  'duplicate-unsure': '같은 주소로 등록된 iDRAC 이 있음 — 같은 장비인지 알 수 없어 뺐습니다. 등록을 확인하세요',   // 새 비밀번호를 이 줄에 적지 않는다 — ‘그 서버 쪽에서 바꾼다’ 고 하지 않는다(targets.js dupClash)
  'idrac-plain-http': 'iDRAC 주소가 http:// 로 등록돼 있습니다 — 평문으로는 보내지 않습니다',   // v3.116 점검 C2 — 웹 `REASON_EXTRA` · `views.js VIEW_REASONS` 와 같은 문구
  'not-surveyed': '사전 점검 결과가 없음',
  'unknown-local': '로컬 계정 여부를 읽지 못함',
  'unknown-dc': '도메인 컨트롤러 여부를 읽지 못함',
  'unknown-admin': '관리자 권한 여부를 읽지 못함',
  'auth-reject': '인증 거부',
  budget: '시도 상한에 닿아 더 넣지 않음',
  'no-candidate': '넣을 후보가 없음',
  timeout: '시한 초과',
  network: '접속 실패',
  hostkey: '호스트 키 · 장비 인증서를 신뢰할 수 없음',
  'no-password-login': '서버가 비밀번호 로그인을 받지 않음(sshd 설정) — 비밀번호를 보내지 않았습니다',
  'more-auth': '서버가 비밀번호 밖의 인증(2단계 인증 — 일회용 코드 · 토큰)을 요구함 — 포탈은 비밀번호로만 들어갑니다(비밀번호가 맞았는지는 서버가 비밀번호를 먼저 받아 준 경우에만 압니다)',
  // SSH 서버가 비밀번호를 받기 **전에** 로그인을 받아 줬다(none 수락 · 질문 없는 keyboard-interactive) — 넣은 값이 맞다는 근거가 아니다(chSsh.js). 숫자 · 백틱을 박지 않는다
  //   19회차 PN-M1: 세션 안의 su 가 비밀번호를 읽지 않고 받아 준 것(빈 비밀번호 + nullok · pam_wheel trust — linux.js trySu)도 같은 사유다
  'pw-unasked': '서버가 비밀번호를 묻지 않고 로그인이나 su 를 받아 줌(빈 비밀번호 허용 · 질문 없는 PAM) — 값이 맞는지 확인할 수 없어 쓰지 않았습니다. sshd 와 PAM 설정을 확인하세요',
  lockout: '계정 잠금 표지',
  'vc-login': 'vCenter 로그인 실패',
  'edge-unknown': '법인 엣지가 가져간 뒤 결과를 보내지 않음',
  'edge-notsent': '법인 엣지가 가져가지 않음',
  'policy-reject': '서버가 새 값을 거절(비밀번호 정책)',
  'change-error': '변경 명령 오류',
  'partial-left': '일부 계정만 바뀜 — 다시 대기로 돌리면 남은 계정만 바꿉니다',
  'account-locked': '잠긴 계정 — 바꾸지 않음(바꾸면 잠금이 풀린다)',
  'nologin-hash': '로그인할 수 없는 계정(nologin 셸) — 로그인 대신 새 값의 해시가 shadow 와 같은 것으로 확인',
  'nologin-changed': '로그인할 수 없는 계정(nologin 셸) — 값은 확인하지 못함 · 변경 명령 성공과 shadow 해시가 바뀐 것으로 판정',
  'su-unasked-hash-differ': '그 계정으로의 su 가 비밀번호를 묻지 않아 shadow 해시로 대조했으나 새 값과 다름 — 바뀌지 않았거나 승격 확인이 어긋났을 수 있어 바꾼 것으로도 되돌릴 것으로도 보지 않았습니다. 서버에서 그 계정의 비밀번호를 확인하세요',
  'su-unasked-hash': '그 계정으로의 su 가 비밀번호를 묻지 않아(빈 비밀번호 허용 · pam_wheel trust 등) 로그인 대신 새 값의 해시가 shadow 와 같은 것으로 확인 — su 의 PAM 설정을 확인하세요',
  'edge-after-go': '법인 엣지가 시작 승인 뒤 시작하지 않았다고 알림 — 다음 변경 전에 검증하세요',   // v3.118 점검 한계11 — 승인이 나간 뒤라 '보내지 않음' 으로 단정하지 않는다
  // v3.118 3차 T3 — 검증의 경유(로그인) 값이 이 서버에서 거부된 적이 있어 인증을 보내지 않고 기다린다(고정 문구 · 주기 · 상한 숫자를 박지 않는다 · 자동으로 다시 넣지 않는다)
  'via-rejected': '로그인 계정의 값이 이 서버에서 거부되어 검증을 보내지 않고 기다림 — 그 계정의 값을 확인하세요 · 시도 창이 지난 뒤 검증을 누르면 한 번 다시 시도합니다',
  // 17회차(사용자 결정 P-1 — acctHold.js): 게스트 작업 · SSH 로그온 전에 OS 보안 게스트 계정 장부가 그 계정(이름 · 값)을 끊었거나 식히는 중이면 보내지 않는다 —
  //   시도가 아니다(시도 기록 · 거부 셈에 들지 않음 · '후보 불일치' 가 아니다). 숫자 · 백틱을 박지 않는다(풀리는 시각은 대상 메모에).
  'acct-held': 'OS 보안 게스트 계정 장부가 그 계정(이름과 값)을 계정 잠금 방지로 멈춘 동안이라 로그인을 보내지 않음 — 시도로 세지 않았습니다, 끊긴 값은 식힘이 지난 뒤 실행마다 한 번 시도하고(통하면 풀림) 식힘, vCenter 멈춤은 시각이 지나면 풀립니다(갈래와 시각은 대상 메모), 그 뒤 다시 대기로 돌리거나 검증을 다시 돌리세요',
  'verify-reject': '새 값으로 인증 거부',
  'verify-unknown': '새 값을 확인하지 못함(맞는지 거부인지 가리지 못함) — 검증을 다시 돌리세요',   // v3.116 점검 C3: 예전에는 '접속 실패' 로 찍혔다
  'old-unknown': '이전 값을 몰라 되돌릴 수 없음',
  'plan-missing': '변경 예정 값을 읽지 못함',
  window: '허용 시간 창 밖',
  breaker: '차단기가 멈춤',
  manual: '사람이 미변경으로 정리',
  internal: '내부 오류',
});
export const reasonText = (code) => REASONS[code] || '';

/**
 * 로그인 시도 결과(통로가 돌려주는 값). no-password = 서버가 비밀번호 방식을 받지 않아 보내지 않았다 · more-auth = 서버가 비밀번호 밖의 인증(2단계)을 요구한다 — 보낸 뒤 부분 성공(RFC 4252 partial success)이면 값은 맞았고, 첫 대화가 비밀번호와 함께 코드를 물어 보내지 않고 끝냈으면(19회차 결정 ③ · chSsh) 값의 판정이 없다 · 러너는 **보낸** more-auth 만 맞은 값으로 읽는다(runner settleReverifySent) — 둘 다 값이 틀렸다는 뜻이 아니다.
 * 'held' = 보내지 않음(게스트 계정 장부가 그 계정 키를 막음 — 시도가 아니다 · 17회차 P-1).
 * 'pw-unasked' = 서버가 비밀번호를 받기 전에 로그인을 받아 줬다(SSH — 보내지 않았다) — 값이 맞다는 근거도 틀렸다는 근거도 아니다. 그 세션은 쓰지 않는다(chSsh.js).
 *   세션 안의 su 가 비밀번호를 읽지 않고 받아 준 것도 같다(linux.js trySu — 19회차 PN-M1).
 */
export const LOGIN = Object.freeze(['ok', 'reject', 'unreachable', 'timeout', 'hostkey', 'lockout', 'no-password', 'more-auth', 'pw-unasked', 'error', 'held']);

/**
 * 통로 오류를 로그인 결과로 분류한다(순수 — 통로마다 판정 함수를 넘긴다).
 * ⚠ 'reject' 는 **인증 거부가 분명할 때만**. 모르는 오류는 'error'(= 닿지 못함 쪽)로 보낸다 — 거부로 넘겨짚으면
 *   시도 예산을 헛되이 쓰고, 검증 단계에서는 정상 변경을 되돌린다.
 */
export function classifyLoginError(e, { isAuth = () => false, isHostKey = () => false } = {}) {
  if (!e) return 'error';
  if (isHostKey(e)) return 'hostkey';
  // 길이를 먼저 자른다(외부 오류 문구에 정규식을 무제한으로 돌리지 않는다). fetch 는 ‘fetch failed’ 로만 말하고 까닭을 cause 에 둔다 — 안 보면 답 없이 끊긴 것이 ‘모르는 오류’ 가 된다
  const msg = [e.message || (typeof e === 'string' ? e : ''), e.cause?.code, e.cause?.message].map((x) => (typeof x === 'string' ? x.slice(0, 600) : '')).filter(Boolean).join(' ');
  if (/account (is )?locked|locked out|ERROR_ACCOUNT_LOCKED|pam_faillock|too many (authentication )?failures|계정이 잠|RAC0212/i.test(msg)) return 'lockout';
  if (isAuth(e)) return 'reject';
  if (e.name === 'AbortError' || /abort|타임아웃|시한 초과|timed? ?out|ETIMEDOUT/i.test(msg)) return 'timeout';
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|ECONNRESET|EAI_AGAIN|closed|닫혔|끊/i.test(msg)) return 'unreachable';
  return 'error';
}

/** 검증 로그인 결과 → 대상 상태. reject 만 '확인 필요'. */
export function verifyState(login) {
  if (login === 'ok') return 'changed';
  if (login === 'reject') return 'check';
  return 'verify-pending';
}

/**
 * 로그인 탐색이 끝난 뒤(한 번도 못 들어감) 상태.
 * held = 장부가 막아 보내지 않은 후보 수(17회차 P-1) — 하나라도 있으면 '닿지 못함'(시도하지 않은 후보가 남았다 · 거부가 함께 있어도 '후보 불일치' 로 단정하지 않는다).
 */
export function discoveryState({ rejects = 0, last = '', held = 0 } = {}) {
  if (held > 0) return 'unreachable';
  if (rejects > 0 && (last === 'reject' || last === 'budget' || last === 'no-candidate')) return 'mismatch';
  if (last === 'no-candidate' || last === 'budget') return 'mismatch';
  return 'unreachable';
}

/* ── 서버 종류 ─────────────────────────────────────────────────────────── */

/** vCenter 게스트 OS 이름 → 'windows' | 'linux' | null(모름 — Linux 로 넘겨짚지 않는다). ‘Oracle Linux’ 는 linux 글자로 잡힌다 — 'oracle' 만으로는 Oracle Solaris 가 Linux 가 된다(v3.116). */
export function osFamilyOf(guestOS) {
  const s = String(guestOS || '').trim();
  if (!s || /^unknown$/i.test(s) || /^other\b/i.test(s) && !/linux/i.test(s)) return null;
  if (/windows|microsoft/i.test(s)) return 'windows';
  if (/linux|red ?hat|rhel|centos|rocky|alma|ubuntu|debian|suse|sles|fedora|photon|amazon|kylin|asianux|coreos/i.test(s)) return 'linux';
  return null;
}

/* ── 로그인 정보 종합(⑦) 분류 ──────────────────────────────────────────── */

export const SURVEY_CLASS = Object.freeze(['root-direct', 'admin-escalate', 'custom-escalate', 'no-escalation', 'win-admin', 'win-not-admin', 'no-login', 'unknown']);
export const SURVEY_LABEL = Object.freeze({
  'root-direct': 'root 직접', 'admin-escalate': 'admin → 승격', 'custom-escalate': '입력 계정 → 승격', 'no-escalation': '들어갔으나 승격 불가',
  'win-admin': '관리자로 로그인', 'win-not-admin': '로그인되나 관리자 아님', 'no-login': '로그인 안 됨', unknown: '모름(닿지 못함)',
});
export const ESCALATIONS = Object.freeze(['none', 'root', 'sudo-nopasswd', 'sudo', 'su']);
export const ESCALATION_LABEL = Object.freeze({ none: '없음', root: '필요 없음(root)', 'sudo-nopasswd': 'sudo(비밀번호 없이)', sudo: 'sudo(그 계정 비밀번호)', su: 'su(root 비밀번호)' });

/**
 * 점검 결과 한 건 → 분류.
 * @param {{family:'linux'|'windows', login:string, account?:string, escalation?:string, isAdmin?:boolean|null}} r
 */
export function surveyClass(r = {}) {
  if (r.login === 'reject' || r.login === 'mismatch') return 'no-login';
  if (r.login !== 'ok') return 'unknown';
  if (r.family === 'windows') return r.isAdmin === true ? 'win-admin' : r.isAdmin === false ? 'win-not-admin' : 'unknown';
  if (r.escalation === 'root') return 'root-direct';
  if (r.escalation === 'sudo-nopasswd' || r.escalation === 'sudo' || r.escalation === 'su') return String(r.account || '').toLowerCase() === 'admin' ? 'admin-escalate' : 'custom-escalate';
  if (r.escalation === 'none') return 'no-escalation';
  return 'unknown';
}
/** 변경 대상이 될 수 있는 분류인가. */
export const surveyChangeable = (cls) => cls === 'root-direct' || cls === 'admin-escalate' || cls === 'custom-escalate' || cls === 'win-admin';

/* ── 요약 ──────────────────────────────────────────────────────────────── */

/** 상태별 대수 — 모르는 상태 값은 버리지 않고 'other' 에 센다(조용히 사라지지 않게). */
export function summarize(rows = []) {
  const by = {}; for (const s of STATES) by[s] = 0; by.other = 0;
  // 행마다 n(묶음 수)을 줄 수 있다 — 회차 목록은 SQL 로 묶어 센 결과를 넘긴다(대상 전량을 읽지 않는다).
  let total = 0;
  for (const r of rows) { const s = r?.state; const w = Number.isInteger(r?.n) && r.n >= 0 ? r.n : 1; total += w; if (Object.prototype.hasOwnProperty.call(by, s) && s !== 'other') by[s] += w; else by.other += w; }
  const done = by.changed + by.skipped;
  const attention = ATTENTION.reduce((n, s) => n + by[s], 0);
  const untouched = by.pending + by.unreachable + by.excluded;
  return { total, by, done, attention, untouched, active: by.running };
}

/** 단계(wave) 하나가 끝났는가 — 전부 끝 상태(M4). */
export const waveDone = (rows = []) => rows.every((r) => TERMINAL.has(r.state));

/**
 * 차단기(§안정성 11) — 연속 실패 · 같은 원인 누적 · 실패율. 닿지 못함은 실패로 세지 않는다(따로 본다).
 * @param {Array<{state:string, reason?:string}>} recent 처리 순서대로(오래된 것 → 최신)
 */
export function breakerVerdict(recent = [], { consecutive = 3, sameReason = 5, minSample = 10, failPct = 30 } = {}) {
  const bad = (r) => r.state === 'check' || r.state === 'reverted' || r.state === 'failed' || r.state === 'mismatch';
  const counted = recent.filter((r) => r.state !== 'unreachable' && r.state !== 'excluded' && r.state !== 'skipped');
  let run = 0;
  for (let i = counted.length - 1; i >= 0 && bad(counted[i]); i--) run += 1;
  if (run >= consecutive) return { trip: true, why: 'consecutive', n: run };
  const byReason = new Map();
  for (const r of counted) if (bad(r) && r.reason) byReason.set(r.reason, (byReason.get(r.reason) || 0) + 1);
  for (const [reason, n] of byReason) if (n >= sameReason) return { trip: true, why: 'same-reason', reason, n };
  const fails = counted.filter(bad).length;
  if (counted.length >= minSample && (fails * 100) / counted.length > failPct) return { trip: true, why: 'rate', n: fails, of: counted.length };
  // 닿지 못함이 대부분이면(통로 · 망 문제) 실패는 아니지만 멈춰서 알린다.
  const unreach = recent.filter((r) => r.state === 'unreachable').length;
  if (recent.length >= minSample && unreach * 2 > recent.length) return { trip: true, why: 'unreachable', n: unreach, of: recent.length };
  return { trip: false };
}

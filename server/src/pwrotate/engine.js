/**
 * pwrotate/engine.js — **서버 한 대**의 절차(통로와 무관 · 중앙과 법인 엣지가 같은 코드를 돈다).
 *
 *   닿는지 · 기존 값 찾기 → 점검(읽기 전용) → [변경 보냄 표시 → 변경 → 검증 → (되돌릴 수 있으면) 되돌리기]
 *
 * 되돌리면 안 되는 규칙(설계 §4-1)
 *  · **자동 재시도 없음.** 넣을 조합(`tries`)은 부르는 쪽이 시도 예산을 적용해 미리 정한다 — 여기서는 그 목록을 한 번씩만 넣는다(H4).
 *  · 인증 거부가 아닌 실패(닿지 못함 · 시한 · 호스트 키 · 잠금 표지)를 만나면 **거기서 멈춘다** — 다음 후보를 넣지 않는다.
 *  · 변경을 보내기 **직전에** `hooks.onSent` 를 부른다(원장 '보냄' 표시) — 이후 어디서 끊겨도 재개는 검증부터 한다.
 *  · 검증 실패는 **인증 거부가 분명할 때만**(H3). 그 밖은 '검증 대기' — 되돌리지 않는다.
 *  · 되돌리기는 접속이 유지되는 통로이거나 로그인 계정 ≠ 바꾼 계정일 때, 그리고 이전 값을 알 때만(H2). **변경 명령의 결과를 모르면 되돌리지 않는다**(v3.141 — 재현: 비밀번호 파일이
 *    34초 잠긴 서버에서 확인이 거부로 나와 옛 값을 다시 보냈고, 잠금이 풀리자 두 명령이 잇달아 돌아 화면과 서버가 어긋났다).
 *  · 로그인 계정 자신은 **마지막에** 바꾼다(앞의 계정을 바꾸는 동안 접속 · 승격이 유지되게).
 *  · 반환값에 비밀번호를 싣지 않는다 — 어느 후보였는지는 지문(fp)으로만.
 *  · **시한(`hooks.signal`)이 지나면 다음 걸음을 떼지 않는다**(v3.94 — 게스트 · ESXi 통로는 접속이 끊겨도 스스로 던지지 않는다): 걸음마다 신호를 보고,
 *    변경을 보내기 **전**이면 '닿지 못함 · 시한'(미변경), 보낸 **뒤**면 '변경 보냄 · 결과 모름'(sentAccounts) 으로 끝낸다. 시한 뒤에는 검증 · 되돌리기를 새로 시작하지 않는다.
 *    (시한이 아니어도 같다 — 변경 결과를 모르고 확인도 하지 못했으면 '변경 보냄 · 결과 모름' 이다. '검증 대기' 는 바뀐 것이 분명할 때만: `pwrotatePass19` ①② 가 고정한다.)
 *  · **시도 기록(`attempts`)의 줄 하나는 서버가 센 실패(또는 맞음) 하나다**(v3.141 — 2차 반증 뒤 다시 세움). '값이 맞았는가' 와 '서버의 실패 횟수가 어떻게 됐는가' 는 다른 것이다: 판정은 `accounts` · `state` 가
 *    말하고, 시도 줄은 횟수만 말한다. 넣은 값마다 몇 줄인지는 **아래 비용 표에서만** 정하고 세 모드(점검 · 변경 · 검증)가 같은 표를 쓴다 — 부르는 쪽(실행기 · holds.js)은 다시 해석하지 않고 옮겨 적기만 한다.
 *    넣지 않은 값은 싣지 않는다(통로가 `sent:false` 를 알려 주면 그대로 믿는다). 인증에 넣지 않고 판정한 계정(해시 대조)은 줄이 없고 `noAuth` 를 단다.
 *  · **root 가 되는 길은 점검이 읽은 것으로 고른다**(v3.141): sudo 가 다른 계정의 비밀번호를 묻는 서버(SUSE 의 targetpw)에는 로그인 값을 넣지 않고, su 를 막아 둔 서버에는 root 값을 넣지 않는다 —
 *    둘 다 맞는 값을 넣어도 거부되면서 root 의 실패 횟수만 쌓는다. sudo 가 입력을 기록하거나 **기록하지 않는다고 확인하지 못한** 서버에서는 sudo 로 새 값을 넘기지 않는다(기록에 평문으로 남는다).
 *  · **누구의 비밀번호를 묻는지 확인하기 전에는 sudo 에 값을 넣지 않는다**(반증 A-4). 묻기만 해도 실패가 쌓이는 서버(`probe.askCost`)가 있고, 그것은 **root 의 실패**일 수 있다 — 언제 물을지는 `sudoTurn` 하나가 정한다.
 *    답은 `sudoSelf`(true = 이 계정의 값으로 열림 · false = 다른 계정의 값을 물었거나 이 계정의 값을 받지 않음)로 남긴다 — 부르는 쪽이 다음 점검 · 변경 · 검증의 입력(`t.sudoSelf`)에 싣는다.
 *    '아니오' 로 아는 서버에서는 su 후보를 먼저 넣는다: 늘 먼저 물으면 그 비용이 상한을 다 써, 맞는 root 값이 있는데도 창마다 '상한' 으로 끝났다(XA-9 · XD-5 · YC-7).
 *  · **root 로 직접 로그인한 거부도 root 의 실패다**(YC-4 — PermitRootLogin no · prohibit-password 도 PAM 이 센다: EL7 · EL9 · Ubuntu 24.04 · Leap 15 실측). su 후보의 상한(`t.rootMax`)에서 함께 뺀다.
 *  · **비밀번호를 묻지 않고 받아 준 것은 근거가 아니다**(사용자 결정 2026-12-24 — SSH 의 none 수락 · 질문 없는 keyboard-interactive · pam_wheel trust · 빈 비밀번호 + nullok 의 su). 그 세션도 그 su 도 **쓰지 않고**(그런 PAM 은
 *    sudo · su 도 묻지 않을 수 있다) 넣은 값을 '맞은 값' 으로 적지 않는다. 어느 길이 그랬는지는 `unasked`(계정 이름 · su 는 'su:<계정>')로 알린다 — 사유가 다른 것이어도 대상 메모에 남는다.
 *  · **장부가 막은 로그인('held' — acctHold.js)은 시도가 아니다**: 시도 줄도 거부 셈도 없고 다음 후보로 간다. 막힌 후보가 남아 있으면 '맞는 값이 없음' 이라고 하지 않는다(닿지 못함 · acct-held — 다시 대기로 돌릴 수 있다).
 *  · **서버가 '그 계정이 잠겼다' 고 말하면 거부로 굳히지 않는다**(A-5): 잠긴 동안은 맞는 값도 거부된다. 시도로는 세고, 다음 후보를 넣지 않고 멈춘다(로그인 쪽의 잠금 표지와 같다).
 *  · '보냄' 을 적지 못하면(`hooks.onSent` 가 던짐) **보내지 않는다** — 그 계정은 실패(예정 값이 사라졌으면 `plan-missing` · 아니면 `internal`), 앞 계정의 결과는 그대로다(반증 B-2).
 */
import { LOGIN, classifyLoginError, verifyState, discoveryState, surveyClass, surveyChangeable, reasonText, TOLD_LOGIN, UNANSWERED_LOGIN, WRONG_SERVER } from './classify.js';
import { suLogin, wordOf, escFails, SUDO_FAILS } from './linux.js';
import { TARGET_MS } from './budget.js';
import { HELD_REASON } from './acctHold.js';

const STOP = new Set(['unreachable', 'timeout', 'hostkey', 'lockout', 'error']);
/** 비밀번호만으로는 그 **계정**에 들어갈 수 없다 — 값이 틀렸다는 뜻도 서버에 닿지 못했다는 뜻도 아니다. sshd 는 계정마다 방식을 정할 수 있어(Match User) 다음 계정은 해 본다
 *  (서버 전체의 일로 보던 판은 root 만 막힌 서버에서 admin 을 시도하지 않고 멈췄고, 재검증은 뒤 계정을 확인하지 않은 채 ‘막힘’ 으로 적었다 — 모두 재현).
 *  pw-unasked(서버가 비밀번호를 받기 전에 받아 줌 — chSsh.js)도 같다: 그 계정의 어느 후보로도 값을 확인할 수 없다. */
const SHUT = new Set(['no-password', 'more-auth', 'pw-unasked']);
const STOP_REASON = { unreachable: 'network', timeout: 'timeout', hostkey: 'hostkey', lockout: 'lockout', 'no-password': 'no-password-login', 'more-auth': 'more-auth', 'pw-unasked': 'pw-unasked', held: HELD_REASON, error: 'network' };
/** '바꿀 수 없음' 이 아니라 **읽지 못한 것** — 점검이든 변경이든 제외로 굳히지 않는다(outcome.js 의 같은 목록 — 시험이 대조한다). */
const NOT_READ = new Set(['unknown-dc', 'unknown-admin', 'unknown-local']);
const RANK = ['reverted', 'check', 'sent', 'verify-pending', 'failed', 'changed'];
const worst = (states) => RANK.find((s) => states.includes(s)) || 'changed';
const SU_ROOT = 'su:root';
const list = (v) => (Array.isArray(v) ? v : []);

/** 통로의 `validate` 는 로그인 결과 글자, 또는 보냈는지까지 아는 {login, sent} 를 준다 — 한 꼴로 본다. */
const asOpen = (r) => (r && typeof r === 'object' ? r : { login: r });
/** 그 계정의 값이 맞았는가 — 서버가 값을 받아들였으면(`accepted` — 만료 · 두 단계 인증이 그 뒤를 막음) 끝까지 들어가지 못해도 맞음이다. */
const authOf = (r) => (r.accepted === true ? 'ok' : r.login);
/** 비밀번호를 **보내지 않고** 끝난 두 단계 인증(첫 대화가 코드를 함께 물음) — 엔진 안의 표지(바깥으로 나가지 않는다 · 사유는 more-auth). */
const UNSENT_MORE = 'more-auth:unsent';
/** 그 **계정으로는** 들어갈 수 없다는 답이면 그 사유 코드('' = 아니다) — 막힌 것(SHUT) · 비밀번호 만료 · 보낸 뒤 다른 것을 물어 판정을 모르는 것(login 'error' · code more-auth: 다음 후보를 넣어도 같다). */
const shutBy = (r) => (SHUT.has(r.login) ? (r.login === 'more-auth' && r.sent === false ? UNSENT_MORE : STOP_REASON[r.login]) : r.code === 'password-expired' || (r.login === 'error' && r.code === 'more-auth') ? r.code : '');
/** 값 때문에 막힌 것이 아니다 — 다른 계정의 후보가 거부됐어도 이것을 까닭으로 적는다(틀린 후보가 앞에 하나 있으면 두 단계 인증 이야기 없이 ‘후보 불일치’ 로 적혔다 — 재현). */
const NOT_THE_VALUE = new Set(['more-auth', 'password-expired']);
/**
 * 어느 계정으로도 들어가지 못했을 때의 까닭('' = 후보의 일이다 — 거부 · 막힌 후보 · 후보 없음).
 *  보내지 않은 두 단계 인증(UNSENT_MORE)과 묻지 않고 받아 준 것(pw-unasked)은 값에 대해 아무것도 말하지 않는다 — **실제로 나간 거부와 장부가 막은 후보 뒤로** 미룬다(사용자 결정 2026-12-24 ② · 2026-12-25 '보내지 않은 것은 뒤로'):
 *  앞세우던 판은 나간 거부가 상태 · 차단기 셈 · 메모에서 빠졌다(재현).
 */
const closedWhy = (codes, { rejects, held }) => codes.find((c) => NOT_THE_VALUE.has(c)) || (rejects || held ? '' : codes.includes('pw-unasked') ? 'pw-unasked' : codes.includes(UNSENT_MORE) ? 'more-auth' : codes[0] || '');
/** 장부가 막아 보내지 않은 로그인의 갈래({why, until} — 처음 것 · 값 없음). 메모에만 쓴다. */
function heldNoter() {
  let info = null;
  return { note: (r) => { if (!info && r?.held && typeof r.held === 'object') info = { why: r.held.why, until: r.held.until ?? null }; }, info: () => info };
}
/** 통로에 넘기는 것 — pass = 회차의 실행 한 번 표지(장부의 굳은 끊김은 식힘 뒤 실행마다 한 번) · periodic = 사람이 누르지 않은 실행 · afterSend = 이 회차가 바로 그 대상 · 계정에 변경으로 보낸 값의 확인(장부가 막지 않고 결과만 센다). */
const chOpts = (hooks, signal, afterSend = false) => ({ signal, pass: hooks.pass ?? null, periodic: hooks.periodic === true, afterSend });
/**
 * 통로에 값 하나를 넣는 호출 — 던진 오류도 답이다. 보냈는지(`sent`)를 말하지 않은 답은, 알리는 통로(`tellsSecret`)면 알린 대로 · 아니면 답의 종류로 본다(맞음 · 거부 · 답 없음 = 보냄).
 * @param {(told:()=>void)=>Promise<any>} call told = 통로가 비밀번호를 내보내는 순간 부르는 것 @param {()=>void} [onSecret]
 */
async function askCh(ch, call, onSecret) {
  let said = false; let r;
  try { r = asOpen(await call(() => { said = true; onSecret?.(); })); } catch (e) { r = { login: classifyLoginError(e, ch.errorKinds || {}) }; }
  return typeof r.sent === 'boolean' ? r : { ...r, sent: said || r.login === 'ok' || r.login === 'reject' || (ch.tellsSecret !== true && UNANSWERED_LOGIN.has(r.login)) };
}
/** 로그인 계정이 아닌 계정을 su 로 확인할 때의 이름 — root 는 'su:root' 다(root 로 직접 로그인한 거부와 가린다: PermitRootLogin no 의 거부는 값이 틀렸다는 뜻이 아니다). */
const suName = (account) => (account === 'root' ? SU_ROOT : account);
/** 접속을 닫는다 — 닫다 난 오류를 그 값의 답으로 읽지 않는다. */
const closeQuiet = async (session) => { try { await session?.close?.(); } catch { /* 이미 닫힘 */ } };

/* ── 비용 표 — 서버에 넣은 값마다 남는 시도 줄 ─────────────────────────────
 *   'ok' = 맞음(서버의 실패 횟수가 0 으로) · 'reject' = 거부(+1 · 값이 틀림) · 'unclear' = 답은 왔는데 가리지 못함(+1 · 다음에는 다른 후보를 먼저) · 'lost' = 알려 준 것이 없음(+1 — 답 없음 · 묻는 비용)
 *   답은 왔는데 값의 일이 아닌 것도 줄로는 'lost' 다 — 까닭을 `by` 에 싣는다: 'told' = 잠김 · 다른 확인을 요구함 · 'more' = 그 값이 맞다고 밝힌 뒤 다른 확인을 요구함(다음에 넣을 차례가 달라진다 — holds.js)
 */
/**
 * ① 통로의 로그인 · 확인, 그리고 su — 답 하나에 줄 하나(''= 인증에 넣지 않았다). 통로가 보냈는지(`sent`)를 알려 주면 그대로, 아니면 답의 종류로 본다.
 *   두 단계 인증은 값이 맞아도 실패 하나로 남는다: PAM 이 끝(account)까지 가지 않아 횟수가 0 으로 돌아가지 않는다(XA-3 — pam_tally2 실측: 점검마다 맞는 값이 쌓이는데 기록은 '맞음' 이었다). 만료는 끝까지 간다.
 */
function rowOf(r) {
  if (r.accepted === true) return r.login === 'more-auth' ? 'more' : 'ok';
  if (r.login === 'ok' || r.login === 'reject') return r.login;
  if (r.sent !== true && (r.sent === false || !UNANSWERED_LOGIN.has(r.login))) return '';
  return r.login === 'error' ? 'unclear' : TOLD_LOGIN.has(r.login) ? 'told' : 'lost';
}
/**
 * ② `trySudo` 의 답 → [로그인 계정에, root 에] 쌓인 실패의 수. 방금 로그인에 쓴 값이라 거부여도 '틀린 값' 으로 굳히지 않는다(전부 'lost').
 *   묻는 비용은 **물은 계정**의 것이다 — 이 계정의 것을 묻는다고 이번 점검이 읽지 못했으면(`own` 아님) 둘 다로 센다. 답을 모르면 가장 나쁜 쪽(값이 거부됨)으로 센다.
 */
function sudoCost(s, n, probe, own) {
  const ask = probe.askCost === false ? 0 : 1; const both = (k) => [k, own ? 0 : k];
  if (s === 'other') return [0, n ?? ask];
  if (s === 'reject') return [n ?? SUDO_FAILS + ask, 0];
  if (s === 'unknown') return both(n ?? ask);
  if (s === 'lockout') return n == null ? [SUDO_FAILS + ask, 0] : both(n);
  if (s === 'error' || s === 'cut') return [SUDO_FAILS + ask, own ? 0 : ask];
  return [0, 0];                                         // ok · logged · expired(값은 맞다) · not-allowed · unsent
}
/** ③ 승격을 거친 명령(변경 · 해시 대조)이 승격 값에 남긴 실패의 수 — 거부됐거나, 승격을 지났다는 표지가 없으면 전부(`escFails`). `atLogin` = 거부된 것은 통로의 로그인이다(이미 적었다) · `blank` = 빈 입력으로 시작됐을 수 있다(거부 하나). */
const escCost = (r, esc) => (r.ok || r.atLogin === true ? 0 : r.blank === true ? Math.min(1, escFails(esc)) : r.code === 'auth-reject' || r.code === 'lockout' || r.up === false || (r.unknown === true && r.up !== true) ? escFails(esc) : 0);
/** 시도 줄을 적는 곳. 지문이 없는 값(통로가 따로 인증하는 ESXi)은 적지 않는다. `by:'sudo'` = 로그인에 쓴 값을 sudo 에 넣거나 물어서 쌓인 것(그 값의 로그인은 막지 않는다 — holds.js). */
function bookOf(rows) {
  const put = (account, fp, word, n = 1, by = '') => { const said = word === 'told' || word === 'more'; const why = said ? word : by; if (fp && word) for (let i = 0; i < n; i += 1) rows.push({ account, fp, result: said ? 'lost' : word, ...(why ? { by: why } : {}) }); };
  return {
    rows, put,
    sudo: (account, fp, [mine, root]) => { put(account, fp, 'lost', mine, 'sudo'); put(SU_ROOT, fp, 'lost', root, 'sudo'); },
    rootFails: () => rows.filter((a) => (a.account === SU_ROOT || a.account === 'root') && a.result !== 'ok').length,
  };
}

/** 변경 · 해시 대조가 던졌다 — 보내기 전에 실패한 것이 분명하면(값 형식 · 게스트에 파일을 올리지 못함 · 프로그램을 시작하지 못함) 미변경이다: 모름으로 두면 새 값 로그인 검증이 거부 1회를 더 만들고 '확인 필요' 가 됐다(v3.93 점검 ②-3).
 *  요청만 닿고 값이 나가기 전에 끊겼으면(통로가 다는 `noInput`) 서버가 빈 입력으로 승격을 시작했을 수 있다(`blank`). */
const thrown = (e) => (e?.notStarted === true || e?.code === 'PW_BAD_VALUE' || e?.code === 'PW_BAD_ACCOUNT' ? { ok: false, code: 'change-error' } : { ok: false, unknown: true, ...(e?.noInput === true ? { blank: true } : {}) });
/** root 권한의 해시 대조 — [판정, 승격 값에 남은 실패의 수]. */
async function hashCheck(session, p) {
  const [h, n] = wordOf(await session.verifyHash(p).catch((e) => `unknown:${escCost(thrown(e), p.escalation)}`));
  return [h, n || 0];
}

/* ── sudo 에 언제 물을까 ────────────────────────────────────────────────── */

/** 전에 확인한 것(`t.sudoSelf`) — 그때 로그인한 계정(`t.sudoWho`)으로 들어왔을 때만 쓴다. */
const toldOf = (t, account) => (account !== 'root' && typeof t.sudoSelf === 'boolean' && (t.sudoWho === undefined || t.sudoWho === account) ? t.sudoSelf : undefined);
/** 이 계정의 비밀번호를 묻는다고 **이번 점검이 읽었는가**(묻기만 하고 값을 넣지 않아 비용이 없다). */
const isOwn = (probe, account) => probe.sudoAsk != null && (probe.sudoAsk === account || probe.sudoAsk === probe.user);
/**
 * sudo 에 물을 차례: never(쓸 수 없음 · 다른 계정의 것을 묻는 것이 분명) · first(이 계정의 것을 묻거나, 물어도 쌓이지 않음) · mid(모름 — 묻는 것이 root 의 실패일 수 있다: 맞던 root 값의 su 다음) ·
 *   last(전에 '아니오' — su 후보와 번갈아 `t.sudoAfter` 의 자리에서. 그 사이 sudo 설정을 고쳤을 수 있다).
 */
function sudoTurn(probe, account, told) {
  const own = isOwn(probe, account);
  if (probe.sudoAsk != null && !own) return 'never';
  if (told === false) return 'last';
  return own || told === true || probe.askCost === false ? 'first' : 'mid';
}
/** 그 답이 '이 계정의 값으로 열리는가' 를 말해 주는가 — 말해 주지 않으면 undefined. */
const sudoSays = (s) => (s === 'ok' || s === 'logged' ? true : s === 'other' || s === 'reject' || s === 'not-allowed' ? false : undefined);

/**
 * su 로 그 계정의 값을 확인한다 — 쓸 수 있을 때만. root 세션의 su 는 비밀번호를 묻지 않으므로 권한을 내려서 한다.
 * @param {object|null} probe 점검 결과(없으면 모름 — 넣어 본다) @returns {Promise<{login:string, sent:boolean}>} sent = 값을 인증에 넣었다
 */
async function suCheck(session, probe, asRootSession, account, value) {
  if ((asRootSession && !session.trySuDropped) || probe?.su === 'no' || (account === 'root' && probe?.su === 'no-root')) return { login: 'error', sent: false };   // 막힌 서버에 넣으면 맞는 값도 거부로 쌓인다
  return suLogin(await (asRootSession ? session.trySuDropped(account, value) : session.trySu(account, value)).catch(() => 'cut'));
}

/** 점검의 시한이 이만큼 남았을 때만 해시 대조를 더 한다 — 게스트 작업 한 번의 상한(45초 — chGuest.js)보다 길다. 덤으로 보는 것이 점검을 시한에 걸리게 하지 않는다(보지 못하면 ‘모름’ 이다). */
const HASH_SPARE_MS = 50_000;
/** `findRoot` 의 걸음 가운데 sudo 에 묻는 자리(나머지는 root 후보다). */
const ASK_SUDO = Symbol('sudo');
/**
 * root 가 되는 길 찾기(Linux) — 점검이 읽은 것으로 **쓸 수 있는 길만** 넣어 본다. 넣은 값은 전부 시도 줄로 남는다(비용 표).
 *  · 차례(`sudoTurn`): 이 계정의 것을 묻는 sudo → **맞던 root 값**(`rootTries[].sure`) → 누구의 것을 묻는지 모르는 sudo → 나머지 root 후보(전에 '아니오' 였던 sudo 는 이 사이의 제 차례에).
 *  · 상한: `t.rootMax` = 이 시도 창에서 root 에 더 쌓아도 되는 실패의 수(부르는 쪽이 정한다 · 없으면 준비한 후보 수 + 묻는 비용 1). 이번 실행에서 root 로 직접 로그인해 거부된 것도 센다.
 *    맞던 값은 상한이 다 찼어도 한 번은 넣는다(맞으면 0 으로 돌아간다 — 답 없는 시도가 쌓인 서버인지는 부르는 쪽이 먼저 본다). 이미 상한을 넘었으면(`rootMax` −1 · 이번 실행에서 넘김) 그것도 넣지 않는다: root 는 한 창에 많아야 상한 + 1 이다. 전에 '아니오' 였던 sudo 는 한 창에 한 번만, 부르는 쪽이 정한 자리(`t.sudoAfter` — root 후보를 이만큼 넣은 뒤)에서 다시 묻는다.
 *  · su 가 비밀번호를 묻지 않고 받아 주면(pw-unasked) 그 su 로 올라가지 않는다 — 넣은 값이 맞다는 뜻이 아니고, 어느 후보든 같은 답이라 su 는 거기서 그친다(남은 sudo 는 물어본다).
 * @returns {Promise<{esc:'root'|'sudo-nopasswd'|'sudo'|'su'|'none'|null, rootPw:string, rootFp:string, why:string, unasked:boolean, sudoSelf?:boolean}>}
 *   esc null = 확인하지 못함(다시 점검하면 된다) · why = none · null 의 사유 코드 · unasked = su 가 묻지 않고 받아 줬다 · sudoSelf = sudo 가 이 계정의 값으로 열리는가(이번에 알아냈거나 앞서 안 것)
 */
async function findRoot(session, probe, login, t, book, gone) {
  let told = toldOf(t, login.account); const own = isOwn(probe, login.account);
  let unasked = false;                                   // su 가 묻지 않고 받아 줬다
  const end = (esc, why, rootPw = '', rootFp = '') => ({ esc, rootPw, rootFp, why, unasked, ...(told === undefined ? {} : { sudoSelf: told }) });
  if (probe.escalation === 'root') return end('root', '');
  const noAsk = probe.escalation === 'sudo-nopasswd';
  if (noAsk && (probe.sudoLog === false || probe.sudoLog === undefined)) return end('sudo-nopasswd', '');
  let logged = noAsk;                                    // 기록하거나, 기록하지 않는다고 확인하지 못했다
  let unclear = false; let expired = false; let held = false; let stop = false;   // held = 상한 때문에 하지 못한 것이 있다 · stop = 답이 오지 않는 접속이다(더 넣지 않는다)
  let blocked = probe.su === 'no' || probe.su === 'no-root';
  const tries = list(t.rootTries); const cap = Number.isInteger(t.rootMax) ? t.rootMax : book.rootFails() + tries.length + 1;

  const bySudo = async () => {
    // 묻는 것이 root 의 실패로 쌓일 수 있으면 상한 안에서만 · 전에 '아니오' 였던 서버에는 한 창에 한 번만 다시 묻는다
    if (!own && told !== true && probe.askCost !== false && (book.rootFails() >= cap || (told === false && !Number.isInteger(t.sudoAfter)))) { held = true; return null; }
    const [s, n] = wordOf(await session.trySudo(login.value).catch(() => 'cut'));
    book.sudo(login.account, login.fp, sudoCost(s, n, probe, own));
    if (s === 'unsent') return end(null, 'network');
    // 답이 말해 주지 않았고 이 계정의 것이라는 근거도 없으면 '아니오' 로 둔다 — 다음에는 su 후보가 먼저다(같은 비용을 창마다 되풀이하지 않는다)
    const says = sudoSays(s); if (says !== undefined) told = says; else if (['unknown', 'error', 'cut'].includes(s) && !own && told !== true) told = false;
    if (s === 'ok') return end('sudo', '');
    if (s === 'lockout') return end(null, 'lockout');
    if (s === 'logged') logged = true;
    else if (s === 'expired') expired = true;            // 값은 맞는데 만료돼 sudo 가 받지 않는다 — 다른 길(su)이 없으면 그 까닭으로 말한다('승격 불가' 가 아니다)
    else if (s !== 'other' && s !== 'not-allowed') unclear = true;
    return null;
  };
  const bySu = async (rt) => {                           // root 후보 — 이것도 시도 예산 안의 목록이다
    if (blocked || unasked) return null;
    if (rt.sure === true ? book.rootFails() > cap : book.rootFails() >= cap) { held = true; return null; }
    const word = await session.trySu('root', rt.value).catch(() => 'cut'); const [w] = wordOf(word);
    book.put(SU_ROOT, rt.fp, rowOf(suLogin(word)));
    if (w === 'ok') return end('su', '', rt.value, rt.fp);
    if (w === 'pw-unasked') { unasked = true; return null; }
    if (w === 'unsent') return end(null, 'network');
    if (w === 'expired') return end(null, 'password-expired');
    if (w === 'lockout') return end(null, 'lockout');
    if (w === 'noshell' || w === 'not-allowed') blocked = true;
    // 답을 가리지 못함 — pam_faillock 을 쓰는 서버는 틀린 값에도 'Permission denied' 라고만 한다. 상한 안에서 다음 후보로 간다(예전에는 첫 후보에서 멈춰 맞는 값에 영영 닿지 못했다).
    //   상한(`rootMax`)을 알려 주지 않은 중앙은 이 답을 세지 않는 옛 판이다 — 누를 때마다 다시 쌓이므로 하나에서 그친다(ZA-6 재현: 상한을 18번 넘었다)
    else if (w !== 'reject') { unclear = true; stop = w === 'cut' || !Number.isInteger(t.rootMax); }
    return null;
  };

  const sure = tries.filter((x) => x.sure === true); const rest = tries.filter((x) => x.sure !== true);
  const at = Number.isInteger(t.sudoAfter) ? t.sudoAfter : rest.length;
  const steps = { never: [...sure, ...rest], first: [ASK_SUDO, ...sure, ...rest], mid: [...sure, ASK_SUDO, ...rest], last: [...sure, ...rest.slice(0, at), ASK_SUDO, ...rest.slice(at)] }[noAsk ? 'never' : sudoTurn(probe, login.account, told)];
  for (const x of steps) {
    if (stop || gone()) break;
    const found = x === ASK_SUDO ? await bySudo() : await bySu(x);
    if (found) return found;
  }
  if (!noAsk && probe.sudoAsk != null && probe.sudoAsk !== '-' && !own) told = false;   // 다른 계정의 비밀번호를 묻는다고 점검이 읽었다(targetpw · rootpw)
  if (expired) return end(null, 'password-expired');
  if (held) return end(null, 'su-budget');
  if (unclear) return end(null, 'unknown-escalation');
  return end('none', logged ? 'sudo-log-input' : unasked ? 'pw-unasked' : blocked ? 'su-blocked' : 'no-escalation');   // pw-unasked = 승격할 길은 있으나 쓰지 않는다(사유가 서버 설정을 가리킨다)
}

/**
 * @param {object} ch 통로 — { open(t, account, password, {signal, onSecret, onLoginReject, pass, periodic, afterSend}) → {login, sent?, code?, accepted?, held?, session?}, validate(t, account, password, {signal, onSecret, pass, periodic, afterSend}) → login|{login, sent?, code?, accepted?, held?} }
 *   `tellsSecret: true` 인 통로는 **받은 비밀번호를 장비에 보내기 직전에 반드시 onSecret 을 부른다**(접속이 안 됨 · 인증서나 호스트 키에서 멈춤 · VM 이 꺼짐이면 부르지 않는다).
 *   그 순간을 모르면 앞에서 부르고, 나가지 않은 것이 나중에 분명해지면 `sent:false` 로 답한다.
 * @param {object} t 대상 — { key, family:'linux'|'windows'|'device', tries:[{account, fp, value}], rootTries?:[{fp, value, sure?:true, cur?:true}], rootMax?:number, sudoSelf?:boolean, sudoWho?:string, sudoAfter?:number|null,
 *                           probeAccounts:[], want:{root, login, extra:[]}, plan:{[account]:newValue}, planFps?:{[account]:fp}, opts:{winMode, revert} }
 * @param {'precheck'|'change'} mode
 * @param {{onSent?:(account:string)=>Promise<void>|void, signal?:AbortSignal, attempts?:Array, pass?:string|null, periodic?:boolean, loginNo?:()=>number}} [hooks] pass · periodic = `chOpts` ·
 *   loginNo = 확인을 보내기 직전에 받는 번호(accountTrust.loginStart) — 이 서버가 앞서 공통 계정을 거부한 기록이 지난 일인지 가른다. 확인한 프로세스 안에서만 뜻이 있다(엣지의 결과에서는 중앙의 정제가 뺀다)
 * 결과의 `held`({why, until} — 장부가 막은 것이 결과를 정했을 때만) · `unasked`(묻지 않고 받아 준 계정 이름들)는 값이 없는 메모용이다. 계정의 `loginNo` 는 '변경됨' 을 로그인이나 해시 대조로 확인했을 때만 싣는다.
 * 결과의 시도 기록(v3.141): `attempts` = 서버에 넣은 값마다 {account, fp, result, by?} — 후보 · 승격 · **새 값의 확인**까지, 넣은 차례대로(비용 표). `attemptsAll:true` = 이것이 전부다(부르는 쪽이 추정하지 않는다 —
 *   옛 판본 엔진의 결과에는 없다). 같은 줄이 여러 번이면 서버에 그 수만큼 쌓였다는 뜻이다.
 */
export async function runTarget(ch, t, mode, hooks = {}) {
  const t0 = Date.now();
  const book = bookOf(Array.isArray(hooks.attempts) ? hooks.attempts : []);   // 부르는 쪽이 배열을 주면 도중에 던져도 그때까지의 시도가 남는다(시도 예산)
  const block = heldNoter(); const unasked = new Set();
  const heldBy = (reason, extra) => reason === HELD_REASON || list(extra.accounts).some((a) => a?.reason === HELD_REASON);   // 다른 후보로 들어가 바꿨으면 싣지 않는다
  const out = (state, reason = '', extra = {}) => ({ key: t.key, state, reason, attempts: book.rows, attemptsAll: true, ms: Date.now() - t0, ...extra, ...(block.info() && heldBy(reason, extra) ? { held: block.info() } : {}), ...(unasked.size ? { unasked: [...unasked] } : {}) });
  const signal = hooks.signal;
  const gone = () => signal?.aborted === true;
  const answer = (account, fp, r) => { const w = rowOf(r); book.put(account, fp, w === 'reject' && gone() ? 'lost' : w); };   // 새 값의 답 — 시한에 끊긴 확인은 거부처럼 보여도 판정이 아니다
  // 시한에 걸려 '판정 못 함' 으로 끝난 걸음 — 보내기 전이다(미변경). '내부 오류 · 제외' 로 적지 않는다.
  const cut = (extra = {}) => out('unreachable', 'timeout', extra);

  // 1) 기존 값 찾기
  let session = null; let login = null; let rejects = 0; let held = 0; let last = t.tries?.length ? '' : 'no-candidate';   // held = 장부가 막아 보내지 않은 후보의 수
  const closed = new Map();   // 비밀번호로 들어갈 길이 없는 계정 → 까닭(shutBy) — 다른 계정에는 열려 있을 수 있다(Match User)
  for (const tr of t.tries || []) {
    if (gone()) return cut({ survey: { login: 'timeout' } });   // 시한 뒤에는 다음 후보를 넣지 않는다(끊긴 통로에 넣으면 시도 기록만 틀어진다)
    if (closed.has(tr.account)) continue;                // 그 계정의 나머지 후보도 같은 답이다
    const r = await askCh(ch, (onSecret) => ch.open(t, tr.account, tr.value, { ...chOpts(hooks, signal), onSecret, onLoginReject: () => book.put(tr.account, tr.fp, 'unclear') }));   // onLoginReject = 연 뒤의 거부(게스트 — 호출마다 인증한다)
    book.put(tr.account, tr.fp, rowOf(r));
    const shut = shutBy(r); if (shut) { closed.set(tr.account, shut); if (shut === 'pw-unasked') unasked.add(tr.account); continue; }
    last = r.login;
    if (r.login === 'ok') { session = r.session; login = tr; break; }
    if (r.login === 'reject') { rejects += 1; continue; }
    if (r.login === 'held') { held += 1; block.note(r); continue; }   // 그 값은 보내지 않았다 — 다른 후보(다른 값 · 다른 계정)는 이어서 넣는다
    if (STOP.has(r.login)) return out('unreachable', reasonText(r.code) ? r.code : STOP_REASON[r.login] || 'network', { survey: { login: r.login } });   // 통로가 까닭을 알면 그대로(vCenter 로그인 실패 · Tools 꺼짐 등)
  }
  const why = closedWhy([...closed.values()], { rejects, held });
  if (!session && why) return out('unreachable', why, { survey: { login: [...SHUT].find((l) => STOP_REASON[l] === why) || 'unknown' } });
  // 보내지 않은 후보가 남았다(held) — 거부가 함께 있어도 '후보 불일치' 로 단정하지 않는다
  if (!session) return out(discoveryState({ rejects, last, held }), held ? HELD_REASON : t.budgetHit ? 'budget' : rejects ? 'auth-reject' : (t.tries?.length ? 'network' : 'no-candidate'), { survey: { login: rejects && !held ? 'reject' : 'unknown' } });

  try {
    if (gone()) return cut({ survey: { login: 'timeout' } });
    // 2) 점검(읽기 전용)
    const probeAccounts = [...new Set([...(t.family === 'linux' ? ['root'] : []), login.account, ...(t.probeAccounts || []), ...(t.want?.extra || [])])];
    let unsent = false;                                  // 점검 명령이 나가지도 않았다(로그인하자마자 끊긴 접속)
    const probe = await session.probe(probeAccounts).catch((e) => { unsent = e?.notStarted === true; return null; });
    const told = toldOf(t, login.account);               // 앞서 안 것은 점검이 도중에 끝나도 남긴다 — 지우면 다음 실행이 같은 것을 다시 묻는다(묻기만 해도 실패가 쌓이는 서버가 있다)
    const survey = { login: 'ok', family: t.family, account: login.account, fp: login.fp, escalation: null, isAdmin: null, isDc: null, isLocal: {}, builtinAdmin: '', domain: null, ...(told === undefined ? {} : { sudoSelf: told }) };
    let loginPw = login.value; let loginFp = login.fp; let rootPw = ''; let rootFp = '';   // 승격에 넣을 값과 그 지문 — 그 계정을 바꾸면 새 값으로 갈아탄다
    if (gone()) return cut({ survey: { ...survey, login: 'timeout' } });   // 시한으로 끊긴 점검을 '내부 오류 · 제외' 로 적지 않는다
    // 점검 결과를 못 읽었다 — 사전 점검에서도 '통과(대기)' 로 두지 않는다(v3.116 점검 A4 — 재현: 바꿀 계정을 모르는 서버가 통과로 남아 단계 분모에 들어가고 영영 대기였다).
    //   못 읽음은 통과가 아니다: '닿지 못함 · 내부 오류'(미변경 · 다시 점검하거나 다시 대기로 돌리면 된다). 변경 단계도 같다(v3.141 — 예전에는 '제외' 로 굳어 다시 넣을 길이 없었다).
    if (!probe) { survey.cls = 'unknown'; return out('unreachable', unsent ? 'network' : 'internal', { survey }); }
    // 비밀번호가 만료돼 명령을 받지 않는 서버(로그인은 된다) — 사람이 그 서버에서 한 번 바꿔야 한다. 제외가 아니다(바꾼 뒤 다시 점검한다)
    if (probe.expired) { survey.cls = 'unknown'; return out('unreachable', 'password-expired', { survey }); }
    let noRoot = '';
    if (t.family === 'linux') {
      survey.isLocal = probe.accounts || {}; survey.uses = probe.uses || {};
      const up = await findRoot(session, probe, login, t, book, gone);
      if (up.unasked) unasked.add(SU_ROOT);
      if (gone()) return cut({ survey: { ...survey, login: 'timeout' } });   // 승격 확인이 시한에 끊겼다 — '승격 불가' 로 단정하지 않는다
      rootPw = up.rootPw; rootFp = up.rootFp; noRoot = up.why;
      survey.escalation = up.esc;
      if (typeof up.sudoSelf === 'boolean') survey.sudoSelf = up.sudoSelf;
      if (up.esc === 'none') survey.escSure = true;   // 쓸 수 있는 길을 다 넣어 보고 하는 말이다(outcome.refineEscalation 이 '아직 다 넣지 못함' 과 가른다)
    } else if (t.family === 'windows') {
      survey.isAdmin = probe.isAdmin ?? null; survey.isDc = probe.isDc ?? null; survey.builtinAdmin = probe.builtinAdmin || ''; survey.domain = probe.domain ?? null;
      survey.isLocal = probe.accounts || {};
    } else { survey.escalation = 'root'; survey.isLocal = probe.accounts || {}; survey.deviceAccounts = probe.deviceAccounts || null; survey.isAdmin = probe.isAdmin ?? null; }   // isAdmin(ESXi) = vCenter 계정에 그 호스트의 로컬 계정을 바꿀 권한이 있는가 — 없음으로 읽혀도 제외하지 않고 메모로 알린다(runner)
    survey.cls = t.family === 'device' ? 'root-direct' : surveyClass(survey);
    if (rootFp) survey.rootFp = rootFp;
    /** 승격에 넣은 값에 남은 실패(비용 표 ③)를 적는다. */
    const noteEsc = (n, word = 'lost') => { if (survey.escalation === 'su') book.put(SU_ROOT, rootFp, word, n); else book.put(login.account, loginFp, 'lost', n, 'sudo'); };

    // 3) 바꿀 계정 정하기(로컬 계정만 — H1)
    const wantSet = [];
    if (t.family === 'linux') { if (t.want?.root) wantSet.push('root'); if (t.want?.login !== false) wantSet.push(login.account); }
    else if (t.family === 'windows') { if (t.want?.login !== false) wantSet.push(login.account); }   // '로그인에 쓴 계정도 바꾼다' 를 끈 선택은 Windows 에도 적용한다(v3.141 — 재현: 끈 계정이 바뀌었다)
    else wantSet.push(login.account);
    for (const a of t.want?.extra || []) wantSet.push(a);
    const accounts = []; const skippedAccounts = [];
    for (const a of [...new Set(wantSet)]) {
      const st = survey.isLocal[a] || (t.family === 'device' ? 'local' : 'unknown');   // 장비도 점검이 읽은 대로(v3.141 — iDRAC 에 없는 계정이 점검을 통과하고 변경에서야 실패했다). 읽지 않는 통로는 로컬이다
      if (st === 'local') accounts.push(a); else skippedAccounts.push({ account: a, why: st === 'directory' ? 'directory-account' : st === 'missing' ? 'account-missing' : 'unknown-local' });
    }
    survey.accounts = accounts; survey.skippedAccounts = skippedAccounts;

    let exclude = '';
    if (t.family === 'windows') {
      if (survey.isDc === true) exclude = 'domain-controller'; else if (survey.isDc == null) exclude = 'unknown-dc';
      else if (survey.isAdmin == null) exclude = 'unknown-admin';   // 판정 줄을 못 받았다 — '관리자가 아님' 으로 단정하지 않는다(반증 v3.94-8 · classify 는 같은 null 을 모름으로 본다)
      else if (survey.isAdmin !== true) exclude = 'not-admin';
    } else if (t.family === 'linux' && survey.escalation === 'none') exclude = noRoot || 'no-escalation';
    // 승격을 확인하지 못했다 — '바꿀 수 없음' 이 아니다(어느 단계든 닿지 못함 쪽 · 다시 점검하거나 다시 대기로 돌린다). 상한 때문에 못 한 것은 '후보 불일치 · 상한'(outcome.js 와 같은 답)이다
    if (t.family === 'linux' && survey.escalation == null) return out(noRoot === 'su-budget' ? 'mismatch' : 'unreachable', noRoot || 'unknown-escalation', { survey });
    if (!exclude && !accounts.length) exclude = skippedAccounts[0]?.why || 'nothing-to-change';

    const barred = NOT_READ.has(exclude) ? 'unreachable' : 'excluded';   // 못 읽음은 '바꿀 수 없음' 이 아니다 — 다시 점검하거나 다시 대기로 돌린다
    // 원장이 아는 root 의 값이 지금도 맞는가 — **sudo 로 올라간 서버**에서만 본다(su 로 올라갔으면 그 su 가, root 로 들어갔으면 그 로그인이 이미 답했다). 로그인 시도가 아니라 해시 대조라 실패가 쌓이지 않는다.
    //   보지 않던 판은 사람이 root 를 바꾼 물리 서버를 알아채지 못해, 같은 작전이 root 를 건너뛴 채 '변경됨' 으로 끝났다(재현 K-3 — 직접 로그인의 거부는 근거가 아니다: 원격 로그인을 막아 둔 sshd 는 맞는 값도 거부한다)
    const known = mode === 'precheck' && !exclude && (survey.escalation === 'sudo' || survey.escalation === 'sudo-nopasswd') ? list(t.rootTries).find((x) => x?.cur === true) : null;
    if (known && typeof session.verifyHash === 'function' && !gone() && Date.now() - t0 < TARGET_MS.precheck - HASH_SPARE_MS) {
      const [h, n] = await hashCheck(session, { escalation: survey.escalation, loginPw, rootPw, account: 'root', value: known.value }); noteEsc(n);
      if (h === 'ok' || h === 'reject') survey.rootCur = h === 'ok';   // 대조하지 못했으면(도구가 없다 · 잠긴 칸) 싣지 않는다 — 모름은 '다르다' 가 아니다
    }
    if (mode === 'precheck') return out(exclude ? barred : 'pending', exclude, { survey });
    if (exclude || !surveyChangeable(survey.cls)) return out(barred, exclude || 'no-escalation', { survey });

    // 4) 변경 — 로그인 계정은 마지막
    // 이미 끝난 계정(t.done — 이 회차에서 검증까지 마쳐 원장에 새 값이 없는 계정)은 다시 건드리지 않는다(반증 D5: 부분 변경 서버를 다시 돌리면 'plan-missing' 만 반복했다).
    const already = new Set(Array.isArray(t.done) ? t.done : []);
    const todo = accounts.filter((a) => !already.has(a));
    if (!todo.length) return out('failed', 'plan-missing', { survey });
    const order = [...todo.filter((a) => a !== login.account), ...todo.filter((a) => a === login.account)];
    for (const a of order) if (typeof t.plan?.[a] !== 'string' || !t.plan[a]) return out('failed', 'plan-missing', { survey });
    const results = []; const locked = new Set();
    let unsure = null;   // 보냈는데 결과를 모르는 계정 — { account, reason }
    /** 변경 한 번 — 승격이 거부됐거나 결과를 모르면 그 몫까지 적는다. */
    const send = async (p) => {
      const r = await session.change({ escalation: survey.escalation, loginPw, rootPw, signal, ...p }).catch(thrown);
      noteEsc(escCost(r, survey.escalation), r.code === 'auth-reject' ? 'unclear' : r.code === 'lockout' ? 'told' : 'lost');
      return r;
    };
    /**
     * 로그인 계정이 아닌 Linux 계정의 새 값 확인(v3.141) — root 권한의 **shadow 해시 대조가 먼저**다. su 는 막아 둔 서버가 많고(wheel 전용 · 4750), 막히지 않아도 묻지 않고 통과시키거나
     *   (pam_wheel trust — 아무 값이나 '맞음' 이 됐다) 실패 횟수를 쌓는다. 대조 도구가 없으면 su, 그것도 판정이 안 되면(묻지 않고 받아 준 것도 판정이 아니다) '변경 명령 성공 + 이 명령이 해시를 바꿈' 을 근거로 삼고 사유에 남긴다.
     * @returns {Promise<{v:string, how:string, noAuth:boolean}>} noAuth = 인증에 넣지 않고 판정했다(또는 판정하지 못했다)
     */
    const confirmLinux = async (a, newValue, ch1) => {
      const nologin = probe.shells?.[a] === 'nologin';
      const byRootSu = survey.escalation === 'su' && a === 'root';   // root 가 되는 값 자체를 바꿨다 — 옛 값으로는 더 못 올라간다. 새 값의 su 한 번이 곧 확인이다
      if (!byRootSu && typeof session.verifyHash === 'function') {
        const [h, n] = await hashCheck(session, { escalation: survey.escalation, loginPw, rootPw, account: a, value: newValue });
        noteEsc(n);                                      // 새 값은 인증에 넣지 않는다 — 승격에 넣은 값만 센다
        if (h === 'ok' || h === 'reject') return { v: h, how: h === 'ok' && nologin ? 'nologin-hash' : '', noAuth: true };
      }
      const r = { v: 'unknown', how: '', noAuth: true };
      if (!nologin && !gone()) { const l = await suCheck(session, probe, probe.uid === 0, a, newValue); answer(suName(a), t.planFps?.[a], l); r.v = l.login === 'error' ? 'unknown' : l.login; r.noAuth = !l.sent; if (l.login === 'pw-unasked') unasked.add(`su:${a}`); }
      if (r.v !== 'ok' && r.v !== 'reject' && ch1.ok && ch1.hashChanged === true && !gone()) { r.v = 'ok'; r.how = nologin ? 'nologin-changed' : 'hash-changed'; }
      return r;
    };
    for (const a of order) {
      if (gone()) break;                                 // 시한 — 이 계정부터는 보내지 않는다(아래에서 '손대지 않음' 으로 남는다)
      const self = a === login.account;
      const newValue = t.plan[a]; const newFp = t.planFps?.[a] || '';
      const oldValue = session.viaManager ? null : self ? loginPw : (a === 'root' && rootPw ? rootPw : null);
      const oldFp = self ? login.fp : (a === 'root' && rootFp ? rootFp : null);
      try { await hooks.onSent?.(a); }
      catch (e) { results.push({ account: a, state: 'failed', reason: e?.code === 'PW_PLAN_GONE' ? 'plan-missing' : 'internal', oldFp }); break; }   // 적지 못했다 — 보내지 않는다
      const ch1 = await send({ account: a, newValue, oldValue, self, winMode: t.opts?.winMode || 'change' });
      // 잠긴 계정은 건너뛴다(서버는 손대지 않았다) — 잠금을 풀지 않는다. 다른 계정은 계속 한다.
      if (!ch1.ok && ch1.code === 'account-locked') { locked.add(a); skippedAccounts.push({ account: a, why: 'account-locked' }); continue; }
      if (!ch1.ok && !ch1.unknown) {                     // 바뀌지 않음이 분명 — 뒤 계정은 손대지 않는다
        results.push({ account: a, state: 'failed', reason: gone() && (!ch1.code || ch1.code === 'change-error' || ch1.code === 'network') ? 'timeout' : ch1.code || 'change-error', oldFp }); break;
      }
      // 변경을 보낸 뒤 시한이 지났다 — 검증을 새로 시작하지 않는다(끊긴 통로의 '판정 못 함' 이 쌓일 뿐이다). 결과는 검증 단계가 확정한다.
      if (gone()) { unsure = { account: a, reason: 'timeout' }; break; }

      // 5) 검증(로그인 경로에 맞춰 — H5)
      const loginNo = hooks.loginNo?.() || 0;            // 확인을 보내기 직전의 번호
      let v; let how = ''; let code = ''; let noAuth = false;   // code = 통로가 아는 까닭(이름을 풀지 못함 등) · noAuth = 새 값을 인증에 넣지 않았다(해시 대조)
      if (!session.viaManager && !self && t.family === 'linux' && ch.validateNeedsLogin !== true) ({ v, how, noAuth } = await confirmLinux(a, newValue, ch1));   // 확인이 연 로그인을 쓰는 통로는 검증 단계(`check`)와 같이 그 통로의 확인으로
      else {
        // 로그인 계정 자신은 새 접속이 곧 확인이다 — 관리자 경유 재설정(ESXi)에는 로그인 계정이라는 개념이 없다
        const r = await askCh(ch, (onSecret) => { const o = { ...chOpts(hooks, signal, true), onSecret }; return !session.viaManager && self ? ch.open(t, a, newValue, o) : session.validate ? session.validate(a, newValue, o) : ch.validate(t, a, newValue, o); });   // 세션이 제 확인을 가지면 그것으로(ESXi — 방금 읽은 관리 주소)
        await closeQuiet(r.session); block.note(r); if (r.login === 'pw-unasked') unasked.add(a);
        answer(a, newFp, r); v = authOf(r); code = r.code;
      }
      if (gone() && v !== 'ok') v = 'timeout';           // 시한에 끊긴 확인의 결과(거부처럼 보여도)는 판정이 아니다
      let state = verifyState(v === 'unknown' ? 'error' : v);
      let reason = state === 'check' ? 'verify-reject' : state === 'verify-pending' ? (reasonText(code) ? code : v === 'unknown' ? 'verify-unknown' : STOP_REASON[v] || 'network') : how;
      // 변경 결과를 모르는데 확인도 하지 못했다(시한 · 닿지 못함 · 그 계정으로 들어가 볼 길이 없음) — '변경함 · 검증 대기' 라고 하지 않는다: 바뀌었는지 모른다(변경 보냄 · 결과 모름 — exec.js 의 시한 처리와 같은 답)
      if (ch1.unknown && (gone() || state === 'verify-pending')) { unsure = { account: a, reason: gone() ? 'timeout' : reason }; break; }
      if (state === 'changed') { if (self) { loginPw = newValue; loginFp = newFp; session.rekey?.(newValue); } if (a === 'root' && rootPw) { rootPw = newValue; rootFp = newFp; } }

      // 6) 되돌리기 — 인증 거부가 분명하고(H3), 되돌릴 수 있는 경우에만(H2). 시한 뒤에는 시작하지 않는다.
      //   변경 명령의 결과를 모르면 하지 않는다(v3.141) — 아직 돌지 않은 명령이 뒤늦게 돌 수 있어, 옛 값을 겹쳐 보내면 어느 값이 남는지 알 수 없다. '확인 필요' 로 두고 사람이 본다.
      //   **승격에 넣는 값이 방금 바꾼 그 계정의 것이면** 지금 서버에 있는 값을 알 때만이다(XA-4 = XD-3 — 재현: 옛 값으로 sudo 를 불러 실패만 셋 쌓았다). sudo 는 해시가 바뀐 것을 확인했으면 새 값을 넣는다 ·
      //   su 는 그 새 값이 방금 거부됐으므로 하지 않는다(바뀌었는지 모르면 옛 값으로 한 번).
      const keyed = survey.escalation === 'sudo' ? self : survey.escalation === 'su' && a === 'root'; const turned = ch1.hashChanged === true;
      if (state === 'check' && t.opts?.revert !== false && !gone() && !ch1.unknown && !(keyed && (survey.escalation === 'sudo') !== turned)) {
        if (!(session.persistent || !self)) reason = 'verify-reject';
        else if (typeof oldValue !== 'string' || !oldValue) reason = 'old-unknown';
        else {
          if (keyed && turned) { loginPw = newValue; loginFp = newFp; }
          if ((await send({ account: a, newValue: oldValue, oldValue: newValue, self, winMode: 'reset' })).ok) { state = 'reverted'; reason = 'verify-reject'; }
        }
      }
      results.push({ account: a, state, reason, oldFp, ...(noAuth ? { noAuth: true } : {}), ...(state === 'changed' && how !== 'nologin-changed' && how !== 'hash-changed' ? { loginNo } : {}) });
      if (state !== 'changed') break;                    // 문제가 난 서버에서 다음 계정으로 넘어가지 않는다
    }
    if (locked.size) survey.accounts = accounts.filter((a) => !locked.has(a));
    // 보냈는데 결과를 모른다 — 확정된 계정(전부 '변경됨')은 그대로 싣고, 모르는 계정은 sentAccounts 로(원장의 예정 값을 지우지 않는다 — 검증 단계가 확정한다)
    if (unsure) return out('sent', unsure.reason || 'timeout', { survey, accounts: results, sentAccounts: [unsure.account] });
    // 시한이 지났고 아무것도 보내지 않았다 — 미변경
    if (gone() && !results.length) return cut({ survey });
    // 손대지 않은 계정 — 이번 순서에 없던 예정 계정도(점검 뒤 로그인 계정이 달라져 바꿀 계정에서 빠졌다): 빠뜨리면 예정 값이 남은 서버가 '변경됨' 이 된다(v3.141).
    //   끈 선택(로그인에 쓴 계정은 바꾸지 않는다)으로 빠진 계정은 남은 계정이 아니다.
    const off = t.want?.login === false && !wantSet.includes(login.account) ? [login.account] : [];
    const done = new Set([...results.map((r) => r.account), ...locked, ...already, ...off, ...skippedAccounts.map((x) => x.account)]);
    for (const a of new Set([...order, ...Object.keys(t.plan || {})])) if (!done.has(a)) results.push({ account: a, state: 'pending', reason: '', oldFp: null });
    if (!results.length && locked.size) return out('excluded', 'account-locked', { survey });   // 바꿀 계정이 전부 잠겨 있다
    const touched = results.filter((r) => r.state !== 'pending');
    const state = worst(touched.map((r) => r.state));
    const partial = results.some((r) => r.state === 'pending') || touched.some((r) => r.state !== 'changed');
    // 뒤 계정을 보내지 못했다(앞 계정은 바뀌고 확인됨 — 시한 등) — '확인 필요(새 값 거부)' 가 아니라 '일부만 바뀜' 이다(다시 대기로 돌리면 남은 계정만 바꾼다)
    if (state === 'changed' && partial) return out('failed', 'partial-left', { survey, accounts: results });
    // '변경됨' 인데 사람이 알아야 할 것이 있으면 사유로 남긴다(값 없음): 로그인으로 확인하지 못한 계정(nologin) · 건너뛴 잠긴 계정. 계정별 내용은 accounts · survey.skippedAccounts.
    const memo = state === 'changed'
      ? (['nologin-changed', 'hash-changed'].find((k) => touched.some((r) => r.reason === k)) || (locked.size ? 'account-locked' : touched.some((r) => r.reason === 'nologin-hash') ? 'nologin-hash' : ''))
      : '';
    return out(state, memo || (state === 'changed' ? '' : touched.find((r) => r.state === state)?.reason) || '', { survey, accounts: results });
  } finally {
    await closeQuiet(session);
  }
}

/**
 * 검증 한 번의 기록 — 어떤 값을 보냈는가 · 계정별 판정 · 서버에 쌓인 시도 줄. 부르는 쪽(`exec.runBatch`)이 쥐고 있어 **도중에 끊겨도**(대상 시한 · 예기치 못한 오류) 그때까지의 것이 남는다.
 *  · 보냈는지는 통로가 알린 사실만 적는다. 결과(unreachable · timeout …)에서 거꾸로 짐작하던 판은 경유할 계정의 시한 초과 · 비밀번호를 받고 끊는 장비를 ‘보내지 않음’ 으로 읽어 주기 재검증이 같은 값을
 *    되풀이했고, vCenter 점검중을 ‘보냈다’ 로 읽어 그 VM 들을 재검증에서 뺐다(모두 재현).
 *  · **답을 기다리던 호출**(`out` 한 뒤 `back` 하지 않은 것)은 보낸 것이고, 서버에 실패로 남았을 수 있다 — 그 줄까지 낸다. 그래서 끊긴 검증도 넣은 값을 전부 말한다(`attemptsAll`).
 *  · 값은 이 호출의 메모리에만 있다(결과에는 계정 이름과 지문뿐이다).
 */
export function sendLog(t) {
  const all = [...(t.verify || []), ...(t.via ? [t.via] : [])]; const id = (x) => `${x.account}\n${x.value}`;
  const sent = new Set(); const book = bookOf([]); let flight = null;
  return {
    accounts: [], via: null, book,
    /** 값을 내보내는 중 — x = 그 값(null = 확인할 값이 아니다 · 승격) · rows = 이대로 끊기면 서버에 남는 시도 줄. */
    out: (x, rows = []) => { flight = { id: x ? id(x) : '', rows }; },
    /** 답이 왔다 — was = 그 값이 실제로 나갔다. */
    back: (x = null, was = false) => { flight = null; if (x && was) sent.add(id(x)); },
    /** 답 없이 끝났다(예기치 못한 오류) — 기다리던 것을 남긴다. */
    lost: () => { if (!flight) return; for (const r of flight.rows) book.rows.push(r); sent.add(flight.id); flight = null; },
    attempts: () => [...book.rows, ...(flight ? flight.rows : [])],
    /** 어느 값도 보내지 않은 계정들. */
    unsent: () => { const hit = new Set(all.filter((x) => sent.has(id(x)) || flight?.id === id(x)).map((x) => x.account)); return [...new Set(all.map((x) => x.account))].filter((a) => !hit.has(a)); },
  };
}
/** 이 값이 답 없이 끝나면 남는 시도 줄들. */
const rowsOf = (fill) => { const b = bookOf([]); fill(b); return b.rows; };
/** 기록 → 이 대상의 결과(값 없음). */
export function verifyResult(t, log) {
  const states = log.accounts.map((a) => a.state);
  const state = states.includes('check') ? 'check' : states.includes('verify-pending') || states.length < (t.verify || []).length ? 'verify-pending' : 'changed';
  return { key: t.key, state, accounts: [...log.accounts], attempts: log.attempts(), attemptsAll: true, unsent: log.unsent(), ...(log.via ? { via: log.via } : {}) };
}

/**
 * 검증만 한다(재개 · 변경 뒤 재검증) — 새 값으로 한 번씩 로그인해 본다. 바꾸지 않는다.
 * @param {object} t { key, verify:[{account, value, fp?, direct:boolean, afterSend?:boolean}], via?:{account, value, fp?, afterSend?:boolean}|null, viaRejected?:boolean, sudoSelf?:boolean, sudoWho?:string }
 *   sudoSelf = 앞의 점검 · 변경이 확인한 것(`survey.sudoSelf`): 이 서버의 sudo 가 **경유 계정의** 값으로 열리는가 · afterSend = 이 회차가 변경으로 보낸 예정 값의 첫 확인(러너 verifyInput — 재검증 · 원장 값 · 통했던 값의 경유에는 없다)
 * @param {{signal?:AbortSignal, log?:ReturnType<typeof sendLog>, pass?:string|null, periodic?:boolean, loginNo?:()=>number}} [hooks] log = 부르는 쪽이 쥔 기록(도중에 끊겨도 무엇을 보냈는지 남는다) · 나머지는 runTarget 과 같다
 * @returns {Promise<{key:string, state:string, accounts:object[], attempts:object[], attemptsAll:true, unsent:string[], via?:{account:string, login:string}, held?:{why:string|null, until:number|null}, sudoSelf?:boolean, reason?:string, ms:number}>}
 *   attempts · attemptsAll = 점검 · 변경과 같다(비용 표) · 계정의 `noAuth` = 인증에 넣지 않고 shadow 해시로 판정했다(거부여도 서버의 실패 횟수는 늘지 않았다) · `sudoSelf` = 이번에 새로 알아냈을 때만 ·
 *   unsent = 이 서버에 그 값을 **보내지 않은** 계정(부르는 쪽이 ‘보냈는데 확인하지 못함’ 과 가른다) ·
 *   held = 장부가 막아 확인하지 못한 계정이 있다 · via = 경유 열기의 답(맞음 · 거부 · 비밀번호만으로는 막힘). 그 밖(닿지 못함 등)은 싣지 않는다. 막힌 것을 알리지 않으면 부르는 쪽이 ‘보냈는데 답을 모름’ 으로 붙들어, 설정을 되돌린 뒤에도 주기 재검증이 그 서버를 계속 걸렀다(재현)
 */
export async function verifyTarget(ch, t, hooks = {}) {
  const t0 = Date.now();
  const signal = hooks.signal; const log = hooks.log || sendLog(t); const { accounts, book } = log;
  const gone = () => signal?.aborted === true;
  const block = heldNoter();
  let wrong = '';                              // 통로가 '회차의 그 서버가 아니다' 라고 답한 사유(아무것도 보내지 않았다)
  const openIsAuth = ch?.openIsAuth !== false; // 거짓 = 통로 '열기' 가 그 계정의 인증이 아니다(관리자를 거치는 ESXi)
  const viaBlocked = t.viaRejected === true;   // 경유 값이 이 서버에서 이미 거부됐다(부르는 쪽 판정) — 경유가 필요한 계정에는 인증을 보내지 않는다
  /** 통로에 값 하나를 넣는다 — 나가는 순간 · 돌아온 답 · 시도 줄을 기록에 적는다. */
  const ask = async (x, call, auth = true) => {
    const going = () => { if (auth) log.out(x, rowsOf((b) => b.put(x.account, x.fp, 'lost'))); };
    if (ch.tellsSecret !== true) going();      // 언제 나가는지 모르는 통로 — 부르는 동안은 나간 것으로 본다
    const r = await askCh(ch, call, going);
    if (WRONG_SERVER.has(r.code)) wrong = r.code;
    block.note(r);
    if (auth) { log.back(x, r.sent); const w = rowOf(r); book.put(x.account, x.fp, w === 'reject' && gone() ? 'lost' : w); }   // 시한에 끊긴 확인은 거부처럼 보여도 판정이 아니다
    return r;
  };
  let viaNo = 0;                               // 경유를 열기 직전의 번호(hooks.loginNo)
  let via = null;                              // 직접 로그인이 안 되는 계정(예: SSH 로 못 들어가는 root)은 로그인 계정으로 들어가 확인한다. 한 번 연 답(실패 포함)을 뒤 계정이 함께 쓴다 — 계정마다 다시 열지 않는다
  const viaSession = async () => {
    if (via) return via;
    if (!t.via) { via = { login: 'error', sent: false }; return via; }
    viaNo = hooks.loginNo?.() || 0;
    via = await ask(t.via, (onSecret) => ch.open(t, t.via.account, t.via.value, { ...chOpts(hooks, signal, t.via.afterSend === true), onSecret, onLoginReject: () => book.put(t.via.account, t.via.fp, 'unclear') }), openIsAuth);
    const w = authOf(via); if (w === 'ok' || w === 'reject' || SHUT.has(w)) log.via = { account: t.via.account, login: w };
    return via;
  };
  const isVia = (v) => v.direct && openIsAuth && !!t.via && t.via.account === v.account && t.via.value === v.value;
  /**
   * 경유 세션에서 root 권한으로 shadow 를 읽을 길(한 번만 정한다). 경유 계정의 값은 방금 로그인한 값이라 **그 계정의** 비밀번호를 묻는 sudo 에는 넣어도 된다.
   *  누구의 것을 묻는지 모르고 묻기만 해도 쌓이는 서버에는 묻지 않는다(root 의 실패일 수 있다) — 전에 확인한 서버(`t.sudoSelf` — 반증 A-7: pam_tally 서버의 root 는 재검증을 몇 번 해도 확인하지 못했다)만 예외다.
   *  전에 '아니오' 였던 sudo 는 su 로 볼 수 없는 서버에서만, 물어도 root 에 쌓이지 않을 때 다시 묻는다. su(root 비밀번호)는 값이 없어 쓰지 못한다(묻지 않는 su 도 쓰지 않는다 — 머리말).
   */
  let root; let learned;
  const viaRoot = async (s) => {
    if (root) return root;
    root = { esc: null, probe: null, expired: false };
    const p = typeof s.session.probe === 'function' ? await s.session.probe([...new Set([t.via.account, ...(t.verify || []).map((v) => v.account)])]).catch(() => null) : null;
    if (p?.expired) { root.expired = true; return root; }
    root.probe = p;
    if (!p || gone()) return root;
    if (p.escalation === 'root') root.esc = 'root';
    else if (p.escalation === 'sudo-nopasswd') root.esc = p.sudoLog === false || p.sudoLog === undefined ? 'sudo-nopasswd' : null;   // 입력을 기록하는(기록하지 않는다고 확인하지 못한) sudo 로는 새 값을 넘기지 않는다
    else {
      const own = isOwn(p, t.via.account); const turn = sudoTurn(p, t.via.account, toldOf(t, t.via.account));
      if (turn === 'first' || (turn === 'last' && (p.su === 'no' || p.su === 'no-root') && (own || p.askCost === false))) {
        const put = (b, w, n) => b.sudo(t.via.account, t.via.fp, sudoCost(w, n, p, own));
        log.out(null, rowsOf((b) => put(b, 'cut', null)));
        const [w, n] = wordOf(await s.session.trySudo(t.via.value).catch(() => 'cut'));
        log.back(); put(book, w, n); learned = sudoSays(w);
        if (w === 'ok') root.esc = 'sudo';
      }
    }
    return root;
  };
  /** 로그인 계정이 아닌 Linux 계정 — 해시 대조가 먼저, 안 되면 su(엔진 머리말). */
  const viaCheck = async (s, v) => {
    const r = await viaRoot(s);
    if (r.expired || gone()) return { login: 'error' };   // 경유 계정의 비밀번호가 만료돼 명령을 받지 않는다 · 시한
    if (r.esc && typeof s.session.verifyHash === 'function') {
      const raised = (b, n) => b.put(t.via.account, t.via.fp, 'lost', n, 'sudo');   // 승격에 넣은 값의 몫 — 확인할 값은 인증에 넣지 않는다
      log.out(v, rowsOf((b) => raised(b, escFails(r.esc))));
      const [h, n] = await hashCheck(s.session, { escalation: r.esc, loginPw: t.via.value, account: v.account, value: v.value });
      log.back(v, h === 'ok' || h === 'reject');          // 대조하지 못했으면(도구 없음 · 승격 거부) 그 값은 인증에 쓰이지 않았다 — ‘보냈는데 답을 모르는 값’ 으로 적지 않는다
      if (n) { raised(book, n); r.esc = null; }           // 승격이 거부됐거나 답이 없다 — 이 길을 다시 쓰지 않는다
      if (h === 'ok' || h === 'reject') return { login: h, noAuth: true };
      if (gone()) return { login: 'error' };
    }
    const name = suName(v.account);
    log.out(v, rowsOf((b) => b.put(name, v.fp, 'lost')));
    const l = await suCheck(s.session, r.probe, r.probe ? r.probe.uid === 0 : t.via.account === 'root', v.account, v.value);
    log.back(v, l.sent); const w = rowOf(l); book.put(name, v.fp, w === 'reject' && gone() ? 'lost' : w);
    return l;
  };
  /** 확인할 계정 하나 — {login, noAuth?}. */
  const check = async (v) => {
    // 경유 값이 이미 거부된 서버 — 경유해야 확인되는 계정은 그대로 '검증 대기' 다(같은 거부를 되풀이하지 않고, 경유 없이 그 계정으로 직접 로그인해 보지도 않는다)
    if (!v.direct && viaBlocked) return { login: 'error' };
    // 경유(로그인) 계정이 곧 검증 대상이고 값도 같다 — 경유 열기 한 번의 결과가 그 계정의 판정이다(v3.118 2차 S4: 따로 열어 같은 값의 인증이 두 번 나갔다).
    //   열린 접속은 뒤 계정의 확인에 그대로 쓴다(끝에서 닫는다).
    if (isVia(v)) return { login: authOf(await viaSession()) };
    if (v.direct || !t.via || (t.family !== 'linux' && ch.validateNeedsLogin !== true)) {
      // 통로 '열기' 가 그 계정의 인증이 아닌 통로는 열기 성공을 로그인 확인으로 쓰지 않는다(v3.116 점검 C1 — 재현: vCenter 에 '호스트 연결됨' 만 묻고 '변경됨' 을 확정했다).
      //   그 계정으로 직접 로그인하는 길(validate)만 쓰고, 못 하면 '검증 대기' 로 남는다.
      const r = await ask(v, (onSecret) => { const o = { ...chOpts(hooks, signal, v.afterSend === true), onSecret }; return v.direct && openIsAuth ? ch.open(t, v.account, v.value, o) : ch.validate(t, v.account, v.value, o); });
      await closeQuiet(r.session);
      return { login: authOf(r) };
    }
    // 로그인 계정으로 먼저 열고 그 안에서 확인한다. 경유 계정이 안 열리면 직접 로그인으로 내려가지 않는다 — 그 계정의 원격 로그인이 막힌 서버(WinRM · root)에서는 영원히 '검증 대기' 가 된다.
    const s = await viaSession();
    if (s.login !== 'ok') return { login: s.login === 'reject' ? 'error' : s.login };        // 경유 계정이 안 맞는 것은 이 계정의 거부가 아니다(이 계정의 값은 넣지 않았다)
    if (ch.validateNeedsLogin === true) return { login: authOf(await ask(v, (onSecret) => ch.validate(t, v.account, v.value, { ...chOpts(hooks, signal, v.afterSend === true), onSecret }))) };
    return viaCheck(s, v);
  };
  const judged = (account, r, loginNo) => {
    const cut = gone() && r.login !== 'ok';              // 시한에 끊긴 확인은 판정이 아니다
    const login = cut ? 'timeout' : LOGIN.includes(r.login) ? r.login : 'error';   // '모름' 은 error
    accounts.push({ account, login, state: verifyState(login), ...(r.noAuth === true && !cut ? { noAuth: true } : {}), ...(login === 'ok' ? { loginNo } : {}) });
    return login;
  };
  try {
    for (const v of t.verify || []) {
      if (gone()) break;                                 // 시한 — 남은 계정은 넣지 않는다('검증 대기')
      const no = hooks.loginNo?.() || 0;
      let r; try { r = await check(v); } catch (e) { log.lost(); r = { login: classifyLoginError(e, ch.errorKinds || {}) }; }
      const login = judged(v.account, r, isVia(v) ? viaNo : no);
      if (STOP.has(login) && login !== 'error') break;   // 닿지 못하면 나머지 계정도 넣지 않는다
    }
    // 앞 계정에서 멈췄어도 경유 열기의 답이 이미 나온 계정은 그 답을 싣는다 — 빼면 통한 계정도 ‘확인 안 됨’ 이 된다
    for (const v of t.verify || []) if (via && isVia(v) && !accounts.some((a) => a.account === v.account)) judged(v.account, { login: authOf(via) }, viaNo);
  } finally { await closeQuiet(via?.session); }
  const held = accounts.some((a) => a.login === 'held') ? { held: block.info() || { why: null, until: null } } : {};
  return { ...verifyResult(t, log), ...held, ...(wrong ? { reason: wrong } : {}), ...(learned === undefined ? {} : { sudoSelf: learned }), ms: Date.now() - t0 };
}

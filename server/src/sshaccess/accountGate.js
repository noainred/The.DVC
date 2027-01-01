/**
 * sshaccess/accountGate.js — **공통 계정 비밀번호 탐침**(v3.24 반증 F2 — 한 주기 안의 계정 단위 정지).
 *
 * 왜: 폴러는 주기 시작 때 전 서버의 자격을 한꺼번에 해석하고(withResolvedAuth) 결과 기록(outcome.noteCredOutcome)은 주기가 끝난 뒤에 한다.
 *   그래서 같은 공통 계정을 물려받는 서버 N대가 틀린 비밀번호를 **한 주기에 N번** 보냈다(재현 — 가짜 sshd 5대 · 5회) — 계정 단위 정지(설계 §4.4 'AD 잠금 방지')가
 *   다음 주기부터만 들었다. 두 폴러(bm-usage · bm-storage)를 합치면 2N 회다.
 * 하는 일: 같은 계정 · 같은 비밀번호 판(credVersion)으로 가는 접속은 **먼저 간 하나(탐침)** 의 결과를 기다린다.
 *   · 그 판이 **최근(OK_FRESH_MS) 로그인에 성공했으면** 기다리지 않는다(평소 — 한 주기 안의 동시 수집 그대로).
 *     v3.31(점검 1회차 S1 — 재현): 예전에는 ‘한 번이라도’ 성공한 판이면 결과를 보지 않고 통과시켰다 — 성공 뒤 AD 에서 비밀번호가 바뀌면
 *     다음 주기가 그 계정을 물려받는 N대에 틀린 비밀번호를 N번 보냈다(bm-storage 6대 → 6회 · 서버 명령 4회). 이제 ① 성공이 오래됐으면(주기 사이 —
 *     bm-usage 5분 · bm-storage 10분) 다시 탐침 하나부터 ② 빠른 길에서도 결과를 보고 거부면 그 자리에서 정지를 건다(아직 시작하지 않은 접속은 보내지 않는다 —
 *     이미 나간 동시 접속(풀 크기)까지만).
 *   · 로그인 거부면 — **그 자리에서** 최근에 통한 다른 서버 한 대로 확인한다. 통하면 거부한 서버만 멈추고, 또 거부면(확인할 서버가 없어도) 계정 단위 정지(판정은 accountTrust.judgeRefusal 하나 — outcome 과 같은 함수).
 *     기다리던 접속 · 그 사이 새로 온 접속은 확인이 끝난 뒤에 다시 판단한다(confirmOf).
 *   · 탐침이 거부도 성공도 아니면(연결 실패 · 시한) 기다리던 접속 중 다음 하나가 새 탐침이 된다(한꺼번에 풀어 N번 보내지 않게).
 *   · 서버에는 닿았고 비밀번호만 보내지 않은 로그인(loginMark.wasPwUnsent)도 그렇다 — ‘모름’ 연속에 세지도, 그 연속을 지우지도 않는다(7E-1 재현 — 세면 키만 받는 서버 다섯 대가 앞에 있을 때
 *     뒤의 서버를 한 주기도 수집하지 못했다 · 8E-5 재현 — 지우면 말 없는 서버 사이에 끼어 첫 주기가 말 없는 서버 수 × 시한만큼 길었다). 그 가운데 서버가 거부한 것이면 다른 서버로 확인하지 않고 그 서버만 멈춘다(accountTrust.judgeRefusal 의 unsent).
 *     지난번에도 그랬던 서버끼리만은 PROBE_MISS_MAX 대가 연달으면 이번에는 쉰다 — 계정의 서버가 모두 그러면 N대가 하나씩 돌며 다른 계정 서버의 수집까지 미룬다. 다른 서버는 막지 않고, 통한 서버가 있으면 쉬지 않는다.
 *   · 접속 직전에 정지를 다시 본다(주기 시작 때 해석한 뒤 다른 경로 — 한 대로 다시 확인 · 다른 폴러 — 가 건 정지 · 법인 사용 중지). 기다리는 동안에도 바뀐다 — 보내기 바로 앞(notNow)에서 본다.
 * 키 로그인(credVersion 없음)은 이 문을 지나지 않는다(키 거부는 계정 잠금 횟수에 들지 않는 것이 보통이고, 정지도 비밀번호 판에만 건다).
 * 판정(rejected)은 호출부가 **접속 단계 판정**으로 넘긴다(bm-storage `authFailed` · bm-usage `authFailed` 와 `isSshAuthError` — 명령 출력의 'Permission denied' 로 멈추지 않게 · 반증 F3).
 * 서버가 그 사이 이 공통 비밀번호로 붙지 않게 됐으면(일괄 비밀번호 변경이 이 서버만의 비밀번호로 나눔 · 다른 계정을 고름 — refs.leftAccount) 보내기 직전에 멈추고(`account-moved`),
 *   이미 나간 접속의 거부 · 시한은 계정에 세지 않는다 — 그 서버의 비밀번호가 바뀐 것이지 공통 비밀번호가 틀린 것이 아니다(세면 같은 계정을 쓰는 나머지 서버의 수집이 모두 섰다).
 * 상태는 메모리뿐이다(재시작하면 첫 주기에 다시 탐침 — 그것으로 충분하다). 대기는 장비 시한 **밖**에서 한다(호출부가 run 안에서 시한을 연다).
 */
import { accountRefusedAt, serverIdOf } from './state.js';
import { stopOf, stopAccount, isCurrent, confirmOf, judgingOf, loginStart, noteOk, okAt, noteMiss, isLatest, judgeRefusal, noteSent, hungAt, SENT_STOP_TOTAL, SERVER_SENT_HOLD_MS, _resetAccountTrustForTest } from './accountTrust.js';
import { wasLoggedIn, wasPasswordSent, wasPwUnproven, wasPwUnsent } from './loginMark.js';
import { leftAccount, corpStopOf } from '../bmusage/onboard/refs.js';
import { octalHost } from '../util/ipv4.js';
import { PROBE_MISS_MAX } from './credGate.js';   // 점검 3회차 R3S-2: 정의는 하나(서버 단독 비밀번호 일괄 문과 같은 값 — 엣지 수집 bmstor/collect.js 도 쓴다)

const okVersion = new Map();   // accountId → { v: 성공한 비밀번호 판(문자열), at: 마지막 성공 시각, started: 그 로그인의 번호(그 뒤 거부가 하나라도 있으면 닫힌 것이다), until: 빠른 길이 열려 있는 끝 — 마지막 성공 + 신선도(늘리지 않는다) }
/** 빠른 길(탐침 없이 동시에)을 여는 마지막 성공의 신선도 — 한 주기 안의 성공은 서로 이어 주고, 주기 사이(분 단위)는 넘지 않게. */
export const OK_FRESH_MS = 60_000;
let clock = () => Date.now();
const inflight = new Map();    // `${id}|${ver}` → Promise<'ok' | 'rejected' | 'other'>
/*
 * 2회차 반증 M1 · 상태 Q1: 탐침이 ‘모름’(연결 실패 · 시한 — 비밀번호를 보냈는지 모른다)이면 다음 하나가 새 탐침이 되어 같은 계정 서버가 하나씩 직렬로 돈다 —
 *   한 법인 망이 끊기면 매 주기 N × 연결 시한(40대 × 15초 ≈ 10분)이고 대기자가 폴러의 풀 자리를 쥐어 다른 법인 수집까지 밀렸다(재현 201ms → 4,015ms).
 *   ① 다음 탐침은 **최근에 붙었던 서버**부터(순위 0) · 모르는 서버(1) · 최근 ‘모름’ 이었던 서버(2) 순 — 죽은 서버가 매번 탐침이 되지 않게.
 *   ② ‘모름’ 탐침이 PROBE_MISS_MAX 번 연달으면 남은 대기자와 PROBE_MISS_HOLD_MS 동안 오는 접속은 **이번에는 보내지 않는다**(`account-probe-unreached` —
 *      비밀번호를 보내지 않았다 · 다음 주기에 다시 본다). 성공 · 거부를 보면 연속 수를 지운다. 순위 ① 덕에 죽은 서버만 앞에 있어서 늘 건너뛰는 일은 없다
 *      (그 서버들은 다음 주기에 순위 2 로 밀린다).
 */
export { PROBE_MISS_MAX };
export const PROBE_MISS_HOLD_MS = 120_000;
const SERVER_OK_KEEP_MS = 24 * 3_600_000;
const SERVER_MISS_KEEP_MS = 3_600_000;
const serverSeen = new Map();  // `${accountId}|${서버}` → { ok: 마지막 성공 시각, miss: 마지막 ‘모름’ 시각 }
const SERVER_SEEN_MAX = 20_000;
// 3회차 W3-3(재현): ‘모름’ 연속은 **통로(ssh · winrm)별로** 센다 — WinRM 으로 정한 Windows 서버를 SSH 폴러가 두드려(연결 거부) 생긴 연속이 같은 계정의 WinRM 읽기를 막았다.
//   닿느냐는 통로마다 다르다(비밀번호가 맞느냐는 같다 — 거부 · 정지 · 송신 뒤 모름은 계정 판 하나로 그대로 센다).
const missRun = new Map();     // `${id}|${ver}|${통로}` → { n, at }
/*
 * 비밀번호를 보냈는데 판정을 받지 못한 결과(‘sent’ — 로그인 시한 · 끊김)는 ‘모름’ 이 아니다 — 서버는 거부로 셌을 수 있다(2회차 B1).
 * 4회차 최종(2 · 3회차 설계가 차례로 회귀를 만들었다 — 2회차: 아픈 서버 한 대가 정상 서버 전부를 막음 · 3회차: 틀린 비밀번호 상한이 6회 · 서버 한 대 계정은 정지 없이 30분마다 3회 ·
 *   빠른 길이 창 끝까지 열림 · 느리지만 맞는 서버 두 대에 집중을 걸면 정지 — 모두 재현):
 *   ① **계정 합 상한**: 그 판으로 **성공을 보지 못한 채** 보낸 ‘sent’ 가 SENT_STOP_TOTAL 번이면 계정 정지(cause 'timeout') — 서버 · 주기 · 기능 무관.
 *      성공 하나면 0(아픈 서버 사이에 정상 서버의 성공이 끼면 정지하지 않는다) · 사람이 풀면 0.
 *   ② **그 서버는 쉰다**: 탐침의 ‘sent’ 를 낸 서버는 SERVER_SENT_HOLD_MS 동안 보내지 않는다(빠른 길에서도) — 느린 서버가 같은 비밀번호를 거듭 보내지 않게 ·
 *      다른 서버는 그대로 탐침이 된다(계정 전체 보류는 없다 — 정상 서버의 성공이 수를 지운다). 판 · 풀기 세대에 묶는다. 사람이 누른 ‘지금 수집’(manual)은 쉬지 않는다.
 *   ③ **빠른 길의 ‘sent’** 는 빠른 길을 닫는다(다음 접속은 탐침) · 계정 합에는 그 빠른 길(같은 성공에서 열린 창)마다 한 번만 센다(짧은 끊김에 동시분이 한꺼번에 세지지 않게).
 *      그 서버는 한 번으로는 쉬지 않고, 통하지 않은 채 또 답이 없으면 ②처럼 쉰다(8E-1 — accountTrust.noteSent).
 */
export { SENT_STOP_TOTAL, SERVER_SENT_HOLD_MS };
export const SENT_STOP_AFTER = SENT_STOP_TOTAL;   // (예전 이름 — 시험 호환)
const sentWin = new Map();     // `${id}|${ver}` → ‘sent’ 를 마지막으로 센 빠른 길 창의 번호 — 한 창의 ‘sent’ 는 한 번만 센다(창 = 성공이 이어지는 동안. 성공마다 새 창으로 치면 짧은 끊김 한 번에 셋이 세졌다)
/*
 * 4회차 보안 M2(재현 — 집중 세션 여럿의 성공이 10초보다 촘촘하면 빠른 길이 늘 이어져 비밀번호가 바뀐 직후 bm-usage 주기가 탐침 없이 40회): 집중 모니터링(freshMs 짧음)의
 *   성공은 **집중 세션끼리의** 빠른 길만 연다(okFocus) — 주기 수집 · 사람 실행의 빠른 길(okVersion)을 열거나 늘리지 않는다.
 */
const okFocus = new Map();     // accountId → { v, at, started, until }
const waitingRank = new Map(); // `${id}|${ver}` → [순위0 대기 수, 순위1, 순위2]

/** 정지로 보내지 않은 결과의 꼴 — 자격 해석이 막은 결과와 같다(authErrorCode — 사용 기록 · 인증 정지 판정에 들지 않는다). */
export const GATE_STOPPED = Object.freeze({ code: 'account-stopped' });

function rankOf(id, sid) {
  const x = serverSeen.get(`${id}|${sid}`);
  const now = clock();
  if (x?.ok && now - x.ok >= 0 && now - x.ok < SERVER_OK_KEEP_MS && !(x.miss && x.miss > x.ok)) return 0;
  if (x?.miss && now - x.miss >= 0 && now - x.miss < SERVER_MISS_KEEP_MS) return 2;
  return 1;
}
/** 지난번 로그인이 비밀번호를 보내지 않은 채 끝난 서버인가 — 그 뒤에 이 비밀번호로 통했으면 아니다(문을 지나지 않는 ‘한 대로 다시 확인’ · 연결 시험이 본 것 — 8E-4) · 하루가 지나면 모르는 서버로 본다. */
const unsentBefore = (id, v, sid) => { const x = serverSeen.get(`${id}|${sid}`); const age = clock() - (x?.miss || 0); return x?.unsent === true && age >= 0 && age < SERVER_OK_KEEP_MS && !(okAt(id, v, sid) > x.miss); };
function noteServer(id, sid, verdict) {   // 비밀번호를 보내지 않은 로그인 — 다음 탐침은 통하던 서버부터(순위 2)
  if (verdict !== 'ok' && verdict !== 'other' && verdict !== 'unsent') return;
  const k = `${id}|${sid}`;
  const x = serverSeen.get(k) || {};
  if (verdict === 'ok') x.ok = clock(); else x.miss = clock();
  x.unsent = verdict === 'unsent';
  serverSeen.delete(k); serverSeen.set(k, x);   // 최근 것이 뒤로(넘치면 오래된 것부터 버린다)
  if (serverSeen.size > SERVER_SEEN_MAX) serverSeen.delete(serverSeen.keys().next().value);
}
function missHeld(key) {
  const m = missRun.get(key);
  if (!m) return false;
  const age = clock() - m.at;
  if (m.n >= PROBE_MISS_MAX && age >= 0 && age < PROBE_MISS_HOLD_MS) return true;
  if (age < 0 || age >= PROBE_MISS_HOLD_MS) missRun.delete(key);
  return false;
}
const bumpMiss = (key, sid = '') => { const m = missRun.get(key); const on = m && clock() - m.at >= 0 && clock() - m.at < PROBE_MISS_HOLD_MS; missRun.set(key, { n: on ? m.n + (sid && m.sid === sid ? 0 : 1) : 1, at: clock(), sid }); };
const betterWaiting = (key, rank) => { const w = waitingRank.get(key); return !!w && w.slice(0, rank).some((n) => n > 0); };
function addWaiting(key, rank, d) {
  const w = waitingRank.get(key) || [0, 0, 0];
  w[rank] = Math.max(0, w[rank] + d);
  if (w.every((n) => n === 0)) waitingRank.delete(key); else waitingRank.set(key, w);
}

/**
 * @param {object} srv  withResolvedAuth 결과(credAccountId · credVersion · credAccountName · name · host · id)
 * @param {(hooks?:{unproven:()=>void}) => Promise<object>} run  실제 접속(시한 포함) — 결과 객체를 돌려준다(던지면 'other' 로 본다). 탐침이면 hooks 를 받는다 —
 *   비밀번호를 보내기 전에 로그인됐으면(묻지 않고 받아 줌) 그 순간 `hooks.unproven()` 을 부른다(판정 없이 탐침 자리를 놓는다 — 19회차 PN-L2 · 빠른 길에서는 hooks 가 없다)
 * @param {{ feature:string, rejected:(r:object)=>boolean, stopped:(code:string)=>object, manual?:boolean }} o
 *   stopped — 보내지 않았을 때 돌려줄 결과를 만든다(호출부 모양 — bm-storage `{ok:false, mounts:[] …}` · bm-usage `{ok:false …}`) ·
 *   manual — 사람이 누른 ‘지금 수집’: 그 서버만의 쉼(답이 없었다 · 지난번에도 비밀번호를 받지 않았다)은 지나친다 — 방금 고친 서버를 보려고 누른 것이다(8E-4). 정지 · 거부 기록 · 망이 끊긴 때의 쉼은 그대로다
 */
/*
 * 3회차 R3-5(재현 — 집중 모니터링 세션의 분마다 성공이 빠른 길을 늘 열어, 비밀번호가 바뀐 직후 bm-usage 주기가 탐침 없이 20회): 성공이 여는 빠른 길의 길이를
 *   호출부가 정한다(`freshMs` — 기본 OK_FRESH_MS). 집중 모니터링은 짧게(FOCUS_FRESH_MS — 같은 분에 함께 도는 세션끼리만 잇는다).
 */
export const FOCUS_FRESH_MS = 10_000;
export async function gateAccountLogin(srv, run, { feature = '', rejected, stopped, channel = 'ssh', freshMs = OK_FRESH_MS, manual = false } = {}) {
  const id = String(srv?.credAccountId || '');
  const ver = srv?.credVersion;
  if (!id || ver == null || octalHost(srv.host)) return run();   // 0 을 채운 주소는 통로가 접속하지 않고 까닭을 말한다(proxy/sshExec · winrm/client) — 닿지 않은 서버로 세지 않게 문 밖에서
  const v = String(ver);
  const key = `${id}|${v}`;
  const mkey = `${key}|${channel === 'winrm' ? 'winrm' : 'ssh'}`;
  const sid = serverIdOf(srv);
  const rank = rankOf(id, sid);
  const again = !manual && unsentBefore(id, v, sid); const ukey = `${mkey}|unsent`;   // 지난번에도 비밀번호를 보내지 않은 서버끼리의 연속은 따로 센다
  const focusCall = Number(freshMs) > 0 && Number(freshMs) < OK_FRESH_MS;   // 집중 모니터링(짧은 신선도) — 4회차 M2
  let waiting = false;
  const wait = () => { if (waiting) return; addWaiting(key, rank, +1); waiting = true; };
  const unwait = () => { if (!waiting) return; addWaiting(key, rank, -1); waiting = false; };
  /** 보내기 바로 앞 — 그 사이 이 계정을 떠났거나 법인이 사용 중지됐으면 그 까닭(다음 줄이 접속이다 — 사이에 await 를 두지 말 것). */
  const notNow = () => (leftAccount(srv) ? 'account-moved' : corpStopOf(srv));
  try {
    for (let i = 0; i < 100_000; i += 1) {
      const st = stopOf(id, v);
      if (st?.unreadable) return stopped('account-state-unreadable');
      if (st) return stopped('account-stopped');
      if (!isCurrent(id, v)) return stopped('account-moved');   // 주기 시작 때 해석한 뒤 비밀번호를 새로 넣었다 — 옛 비밀번호는 보내지 않는다
      if (accountRefusedAt(id, v, srv)) return stopped('account-refused-here');   // 주기 시작 때 해석한 뒤 다른 폴러가 이 서버의 거부를 봤다
      if (!manual && hungAt(id, v, sid)) return stopped('account-login-unknown');   // 4회차 L-1: 그 서버 쉼은 빠른 길에서도
      const cf = confirmOf(id, v); if (cf) { wait(); await cf; continue; }   // 다른 서버로 확인하는 중 — 끝난 뒤 위의 정지 · 거부 기록을 다시 본다. 아래의 양보(한 박자)보다 먼저 볼 것: 기다리는 접속에 양보하며 돌면 이벤트 루프가 멈춘다
      const jd = judgingOf(id, v, sid); if (jd) { unwait(); await jd; continue; }   // 이 서버의 거부를 판정하는 중 — 끝난 뒤 위의 기록을 본다. 줄에서 빠지고 기다린다: 줄에 서 있으면 다른 서버의 접속이 양보하며 헛돈다
      const ok = okVersion.get(id);
      const okF = focusCall ? okFocus.get(id) : null;
      const p = inflight.get(key);
      const isOpen = (x) => !!x && x.v === v && clock() - x.at >= 0 && clock() < x.until && isLatest(id, v, x.started);
      const openG = isOpen(ok); const openF = isOpen(okF);
      if (!p && (openG || openF)) {
        const win = (openG ? ok : okF).win;
        // 빠른 길 — 기다리지 않지만 결과는 본다(거부면 그 자리에서 정지 — 뒤에 오는 접속은 위의 정지 검사에서 막힌다)
        unwait();
        let verdict = 'other';
        const no = notNow(); if (no) return stopped(no);
        const started = loginStart();
        try {
          const r = await run();
          verdict = verdictOf(r, rejected, srv);
          return r;
        } finally {
          if (verdict === 'sent') {
            // 4회차 ③(보안 H2 · 반증 H-2 재현 — 3회차 판은 빠른 길을 열어 둔 채 창 끝까지 98 · 120회): 빠른 길을 닫는다 · 계정 합에는 이 창마다 한 번
            okVersion.delete(id); okFocus.delete(id);
            const count = win > (sentWin.get(key) || 0); if (count) sentWin.set(key, win);
            bumpSent(srv, id, v, feature, started, { rest: false, count });
            noteServer(id, sid, 'other');
          } else {
            await settle(srv, id, v, key, verdict, feature, freshMs, started, channel); noteServer(id, sid, verdict); if (verdict === 'other' || verdict === 'unsent') noteMiss(srv, id, v, channel); if (verdict === 'ok' || verdict === 'rejected') missRun.delete(mkey);
          }
        }
      }
      if (missHeld(mkey) || (again && missHeld(ukey))) return stopped('account-probe-unreached');
      if (p) {   // 탐침 결과를 보고 다시 판단(거부면 위에서 정지 · 실패면 다음 하나가 탐침)
        wait();
        await p; continue;
      }
      // 더 나은 순위(최근에 붙었던 서버)의 대기자가 있으면 한 박자 양보 — 그 대기자가 다음 탐침이 된다
      if (betterWaiting(key, rank)) { await Promise.resolve(); continue; }
      unwait();
      const no = notNow(); if (no) return stopped(no);
      // 이 접속이 탐침이다 — 동기 구간에서 자리를 잡는다(다음 대기자가 같은 틱에 두 번째 탐침이 되지 않게).
      let done;
      const mine = new Promise((r) => { done = r; });
      inflight.set(key, mine);
      let verdict = 'other'; const started = loginStart();
      // 19회차 PN-L2: 탐침이 비밀번호를 보내기 **전에** 받아 들여졌다(묻지 않음 — 수집기가 로그인 순간 부른다): 판정은 세우지 않고('skip' — verdictOf) 자리만 바로 놓는다 —
      //   묻지 않는 서버끼리는 하나씩 줄 서지 않는다. 비밀번호가 나가는 탐침은 여전히 하나씩이다(다음 대기자가 탐침이 된다). 자리를 놓은 뒤 끝나면 남의 자리를 지우지 않는다.
      let freed = false;
      const free = () => { if (freed) return; freed = true; if (inflight.get(key) === mine) inflight.delete(key); done('skip'); };
      const hooks = Object.freeze({ unproven: free });
      try {
        const r = await run(hooks);
        verdict = verdictOf(r, rejected, srv);
        return r;
      } finally {
        if (verdict === 'sent') {
          // 4회차 ① ②: 그 서버는 쉬고(다음 탐침은 다른 서버 — 최근에 붙은 서버부터) 계정 합에 센다(성공 없이 SENT_STOP_TOTAL 이면 정지)
          okVersion.delete(id); okFocus.delete(id);
          bumpSent(srv, id, v, feature, started);
        } else {
          await settle(srv, id, v, key, verdict, feature, freshMs, started, channel);   // 거부면 다른 서버로 확인할 때까지 — 기다리던 접속(inflight)도 그 결과를 보고 움직인다
        }
        if (verdict === 'other' || verdict === 'unsent') noteMiss(srv, id, v, channel);
        noteServer(id, sid, verdict === 'sent' ? 'other' : verdict);   // 3회차 R3-1: ‘sent’ 서버도 순위를 내린다(다음 탐침은 최근에 붙은 서버부터)
        // 이어진 수 둘: 닿지 않음(mkey) · 지난번에도 비밀번호를 보내지 않은 서버(ukey). 닿지 않음은 비밀번호를 **보낸** 로그인의 답만 지운다
        if (verdict === 'other') bumpMiss(mkey); else if (verdict === 'unsent' && again) bumpMiss(ukey, sid);
        else if (verdict === 'ok' || verdict === 'rejected' || verdict === 'sent') { missRun.delete(mkey); if (verdict === 'ok') missRun.delete(ukey); }
        if (inflight.get(key) === mine) inflight.delete(key);
        done(verdict);
      }
    }
    return stopped('account-stopped');
  } finally { unwait(); }
}

/**
 * 결과 → 판정. 점검 1회차 R2 · T4: 로그인은 됐고 그 뒤에 실패한 결과(`loggedIn: true` 또는 loginMark 표시 — 코어 readServer · 두 폴러)는 ‘성공’ 이다
 * (비밀번호는 받아들여졌다 — ‘모름’ 이면 기다리던 접속을 하나씩 직렬로 풀어 같은 계정 서버 50대가 약 50분 걸렸다).
 */
function verdictOf(r, rejected, srv) {
  // 비밀번호를 받기 전에 서버가 받아 준 로그인 — 그 비밀번호의 판정이 아니다: 빠른 길을 열지 않고 · 거부 · 답 없음에도 넣지 않는다(다음 서버가 탐침 — loginMark.js)
  if (wasPwUnproven(r)) return 'skip';
  if (r?.ok || wasLoggedIn(r)) return 'ok';
  // 접속하지 않은 결과(전역 슬롯 가득 · 주소 없음 · 자격 해석이 막음)는 판정에 넣지 않는다 — 다음 하나가 탐침이 될 뿐 ‘모름’ 연속에 세지 않는다
  if (r?.busy === true || r?.notConnected === true || (typeof r?.authErrorCode === 'string' && r.authErrorCode)) return 'skip';
  // 'unsent' = 닿았고 비밀번호는 보내지 않았다(그 비밀번호의 판정도 닿지 않음도 아니다) · 'here' = 그러면서 서버가 거부했다(그 서버만의 거부)
  const no = rejected?.(r); const v = wasPwUnsent(r) ? (no ? 'here' : 'unsent') : no ? 'rejected' : wasPasswordSent(r) ? 'sent' : 'other';
  return v !== 'other' && leftAccount(srv) ? 'skip' : v;
}
/** 성공 없이 보낸 ‘sent’ 하나를 센다 — SENT_STOP_TOTAL 이면 계정 정지(cause 'timeout' — 거부였을 수 있다). 사람이 정지를 풀면(‘한 대로 다시 확인’ · ‘정지 풀기’) 새로 센다. */
function bumpSent(srv, id, v, feature, started, o) {
  if (noteSent(srv, id, v, started, o) >= SENT_STOP_TOTAL) stopAccount(id, v, { server: String(srv.name || srv.host || '').slice(0, 128), feature, cause: 'timeout', accountName: String(srv.credAccountName || '') });
}

/** 결과 기록 하나(탐침 · 빠른 길 공통): 성공이면 신선도를 새로 · 거부면 판정(그 서버만 · 계정 단위 정지)이 끝날 때까지 기다린다 — 빠른 길은 거부가 적히는 순간 닫힌다(isLatest). */
async function settle(srv, id, v, key, verdict, feature, freshMs, started, channel) {
  if (verdict === 'ok') {
    if (!noteOk(srv, id, v, started, channel).open) return;   // 어느 서버가 거부하기 전에 나갔던 로그인이거나 확인하는 중 — 동시 수집을 열 근거가 아니다
    const now = clock(); const f = Math.max(0, Number(freshMs) || 0);
    const focus = f > 0 && f < OK_FRESH_MS; const p = (focus ? okFocus : okVersion).get(id);
    const win = p && p.v === v && now >= p.at && now < p.until && isLatest(id, v, p.started) ? p.win : loginStart();   // 아직 열려 있는 창이면 그 창이 이어진다
    if (focus) okFocus.set(id, { v, at: now, started, until: now + f, win });   // 집중 세션끼리만(4회차 M2 — 주기 수집의 빠른 길을 열지 않는다)
    else okVersion.set(id, { v, at: now, started, until: now + f, win });
    return;
  }
  if (verdict !== 'rejected' && verdict !== 'here') return;
  await judgeRefusal(srv, id, v, { started, feature, via: channel, unsent: verdict === 'here' });
}

/** 시험용 — 결과 → 판정(verdictOf). */
export const _gateVerdictForTest = (r, rejected = () => false, srv = {}) => verdictOf(r, rejected, srv);
/** 시험용. */
export function _resetAccountGateForTest({ now = null, ask = null, maint = null } = {}) { okVersion.clear(); okFocus.clear(); inflight.clear(); serverSeen.clear(); missRun.clear(); waitingRank.clear(); sentWin.clear(); clock = typeof now === 'function' ? now : () => Date.now(); _resetAccountTrustForTest({ now, ask, maint }); }

/**
 * sshaccess/credGate.js — **서버 단독 비밀번호 일괄 문**(반증 F2 · 점검 3회차 R3S-2). 무의존 leaf(node:crypto · loginMark 만 — 폴러 · 코어 · 엣지 수집이 순환 없이 함께 쓴다).
 *
 * 왜: 공통 계정 비밀번호는 계정 탐침(accountGate)이 같은 계정 · 판을 탐침 하나로 묶는다. 서버 칸에 직접 넣은 비밀번호(예전 CSV 처럼 같은 AD 계정명 · 비밀번호를
 *   서버마다 넣은 경우)는 그 문을 지나지 않아, 비밀번호가 바뀌면 한 주기에 서버마다 틀린 비밀번호가 한 번씩 갔다(bm-storage + bm-usage = 2N — 3회차 재현:
 *   서버 명령 일괄 4대는 1번인데 이어진 bm-storage 주기 한 번이 7대에 7번). 서버별 인증 정지(util/authGuard)는 첫 거부 뒤에야 그 서버만 멈춘다.
 * 하는 일: 같은 계정명(소문자) · 비밀번호(sha256 — 원문을 열쇠로 두지 않는다)로 가는 접속은 **먼저 간 하나(탐침)** 의 결과를 본 뒤에 간다.
 *   · 로그인되면(로그인 뒤 실패 포함) 나머지는 함께 간다 — 탐침이 `hooks.loggedIn()` 을 부르면 **그 순간** 푼다(반증 F5: 수집 전체가 끝날 때까지 대기자가 풀 자리를 쥐었다).
 *   · 거부(호출부의 **접속 단계 표지** — 문구 판정 금지) · 비밀번호를 보낸 뒤 판정 모름이면 나머지는 보내지 않는다(`same-cred-rejected`).
 *   · 연결 실패(비밀번호를 보내지 않음)면 다음 하나가 탐침이 된다. 폴러는 `missMax` 를 주어 그것이 연달으면 이번에는 나머지를 보내지 않는다
 *     (`same-cred-unreached` — 법인 망이 끊기면 N대 × 연결 시한이 직렬로 돌고 기다리는 서버가 풀 자리를 쥐어 다른 서버 수집까지 밀렸다 · 계정 탐침과 같은 처방).
 *   · 서버에는 닿았고 비밀번호만 보내지 않은 로그인(`unsent` — 키만 받는 서버 · 묻지 않고 거부한 서버: loginMark.wasPwUnsent)도 다음 하나가 탐침이 된다. 망이 끊긴 것이 아니므로 연결 실패의 연속에 세지 않는다(7E-1 — 연달아도 나머지를 막지 않는다). 그 연속을 지우지도 않는다(8E-5 — 말 없는 서버 사이에 끼면 주기가 말 없는 서버 수 × 시한만큼 길었다).
 *     지난 주기에도 그랬던 서버(`again` — 폴러의 탐침 순서가 안다)끼리만은 `missMax` 번 연달으면 이번에는 쉰다 — 계정의 서버가 모두 그러면 N대가 하나씩 돌며 다른 서버의 수집까지 미뤘다. 통한 서버가 있으면 쉬지 않는다.
 *   · 접속하지 않은 결과(자격 해석이 막음 authErrorCode · 슬롯 가득 busy · 호스트키 notConnected · 정지 authStopped · 호출부 `skip`)는 판정에 넣지 않는다.
 *   · `recheck`(폴러): 탐침이 로그인된 뒤에도 결과를 본다 — 같은 주기에 비밀번호가 바뀌어 **확실한 거부**가 나오면 아직 안 간 서버를 보내지 않는다(반증 F3 · 계정 탐침의 빠른 길과 같다).
 *     ‘보낸 뒤 모름’ 으로는 뒤집지 않는다(같은 비밀번호로 이미 로그인된 서버가 있다 — 그 서버만의 멈춤일 수 있다).
 *     ⚠ 맞바꿈(재반증 R2): 서버마다 따로인 로컬 계정에서 한 대만 비밀번호가 어긋나면 그 주기에 그 뒤 서버도 한 번 보류된다(다음 주기는 그 서버가 서버별 정지 · 탐침 맨 뒤).
 * 수명: 문 하나는 일괄 하나 · 폴러 주기 하나(호출부가 만든다 · 메모리). 정지를 남기지 않는다 — 계정 단위 정지는 공통 계정에만(서버 단독 비밀번호는 서버별 인증 정지).
 *   ⚠ 한계(사용자 결정 2026-12-02 — 반증 F4): 같은 계정명 · 비밀번호가 AD 계정인지 서버마다 따로인 로컬 계정인지 저장값으로 가릴 수 없어 주기를 넘어 막지 않는다 —
 *     서버별 정지가 N대에 다 걸리기까지 폴러마다 주기당 1번씩 간다(누적 N번). 같은 AD 계정은 공통 계정(계정 단위 정지 · 한 대 확인)으로 옮기도록 안내한다.
 */
import crypto from 'node:crypto';
import { wasLoggedIn, wasPasswordSent, wasPwUnproven, wasPwUnsent } from './loginMark.js';

/** 문이 보내지 않은 결과 code — 두 폴러(authErrorCode) · 코어 readServer(code)가 같은 열쇠를 쓴다. */
export const SAME_CRED_CODES = Object.freeze(['same-cred-rejected', 'same-cred-unreached']);
/** 그 code 의 문구(정의는 여기 하나 — bmusage/onboard/refs.js AUTH_ERROR 가 가져다 쓴다 · 엣지 수집 bmstor/collect.js 도). 인증 실패 문구로 읽히면 안 된다(시험). 끝의 하나는 이 서버만의 비밀번호가 쉬는 때의 글이다(code 는 공통 계정의 쉼과 같다). */
export const SAME_CRED_TEXT = Object.freeze({
  'same-cred-rejected': '같은 계정명 · 비밀번호(서버마다 넣은 비밀번호)로 이번 주기에 먼저 접속한 서버가 로그인을 거부했거나 판정을 시한 안에 받지 못해 이 서버에는 보내지 않았습니다(계정 잠금 방지 — 비밀번호를 보내지 않음). 비밀번호가 바뀌었는지 확인하세요 — 다음 주기에 다시 봅니다.',
  'same-cred-unreached': '같은 계정명 · 비밀번호(서버마다 넣은 비밀번호)를 쓰는 서버가 이번 주기에 연달아 접속되지 않아(망이 끊겼거나 비밀번호 로그인을 받지 않는 서버들로 추정) 이 서버에는 붙지 않았습니다 — 비밀번호를 보내지 않았습니다. 다음 주기에 최근에 붙었던 서버부터 다시 봅니다.',
  'account-login-unknown': '이 서버에 보낸 로그인이 두 번 이어 시한 안에 판정되지 않아(거부였을 수 있음 — 계정 잠금 방지) 이 서버는 잠시(최대 30분) 쉽니다. 바로 다시 보려면 ‘지금 수집’ 을 누르세요.',
});
/** 비밀번호를 받고 답을 주지 않은 서버가 쉬는 시간 — 공통 계정(accountTrust.hungAt)과 이 서버만의 비밀번호(makeProbeOrder 의 resting)가 같은 값을 쓴다. */
export const SERVER_SENT_HOLD_MS = 30 * 60_000;
let clock = () => Date.now();
/** 탐침의 ‘닿지 않음’ 이 이만큼 연달으면 이번에는 남은 서버를 보내지 않는다 — 계정 탐침(accountGate)과 같은 값(정의는 여기 하나 · accountGate 가 다시 내보낸다). */
export const PROBE_MISS_MAX = 3;

const t = (v, n = 256) => String(v ?? '').trim().slice(0, n);
/** 일괄 문 열쇠 — 계정명 소문자 + 비밀번호의 sha256 앞 24자(원문을 열쇠로 두지 않는다). */
export const credKey = (srv) => crypto.createHash('sha256').update(`${t(srv?.username || 'root', 128).toLowerCase()}\0${srv?.password || ''}`).digest('hex').slice(0, 24);

/**
 * 이 서버의 접속이 일괄 문을 지나는가 — **서버 단독 비밀번호**만: 공통 계정 아님(credAccountId 없음) · 키 아님 · 자격 해석이 막지 않음 · 비밀번호 있음.
 *   (공통 계정 비밀번호는 accountGate · 키는 계정 잠금 횟수에 들지 않는 것이 보통이라 문 밖.)
 */
export function usesOwnPassword(srv) {
  return !!srv && typeof srv === 'object' && !srv.credAccountId && !srv.privateKey && !srv.keyFingerprint && !srv.keyRef
    && !srv.authError && !srv.authErrorCode && typeof srv.password === 'string' && srv.password !== '';
}

const defaultRejected = (r) => r?.authFailed === true;

/**
 * 결과 → 판정('ok' | 'unsent' | 'rejected' | 'sent' | 'other' | 'skip'). 거부는 호출부 표지(`rejected`)로만 — bm-storage `authFailed` · bm-usage `isSshAuthError(r.error)` · 코어 `authFailed`.
 *   2회차 Q6 · B1: 로그인 뒤 실패(loggedIn · markLoggedIn)는 성공 · 비밀번호를 보낸 뒤 판정 모름(passwordSent · markPasswordSent)은 'sent'(문은 거부처럼 — 남은 서버에 보내지 않는다).
 *   'skip' = 접속하지 않음(호출부 `skip` — 호스트키 거부처럼 비밀번호 전에 끊긴 것 포함): 연결 실패 연속에도 판정에도 넣지 않는다.
 *   'unsent' = 로그인 단계에서 비밀번호를 보내지 않은 채 끝났다: 그 비밀번호의 거부가 아니고(호출부가 거부로 세는 것도 — 그 서버만의 일이다) 연결 실패도 아니다.
 */
export function credVerdict(r, rejected = defaultRejected, skip = null) {
  if (wasPwUnproven(r)) return 'skip';   // 비밀번호를 받기 전에 서버가 받아 준 로그인 — 그 비밀번호의 판정이 아니다(loginMark.js)
  if (r?.ok || wasLoggedIn(r)) return 'ok';
  if (r?.busy === true || r?.notConnected === true || !!r?.authStopped || (typeof r?.authErrorCode === 'string' && r.authErrorCode)) return 'skip';
  if (wasPwUnsent(r)) return 'unsent';
  if (rejected?.(r)) return 'rejected';
  if (wasPasswordSent(r)) return 'sent';
  if (skip?.(r)) return 'skip';
  return 'other';
}

const defaultHeld = (code) => ({ ok: false, sameCredRejected: code === 'same-cred-rejected', sameCredUnreached: code === 'same-cred-unreached', sameCredCode: code });
const NO_HOOKS = Object.freeze({ loggedIn: () => {}, unproven: () => {} });

/**
 * 일괄 문 하나를 만든다.
 * @param {{ rejected?:(r:object)=>boolean, skip?:(r:object)=>boolean, missMax?:number, held?:(code:string)=>object, recheck?:boolean }} [o]
 *   rejected — 접속 단계 거부 표지(기본 `authFailed`) · skip — 비밀번호 전에 끊긴 결과(호스트키 거부 등 — 연결 실패로 세지 않는다) ·
 *   missMax — 탐침의 연결 실패가 이만큼 연달으면 나머지를 보내지 않는다(기본 무한 — 사람이 누른 일괄은 하나씩 끝까지) ·
 *   held — 보내지 않았을 때 돌려줄 결과를 만든다(호출부 모양 — bm-storage `{ok:false, mounts:[] …}` · bm-usage `{ok:false …}` · 기본은 코어의 sameCredRejected 꼴) ·
 *   recheck — 탐침이 로그인된 뒤에도 확실한 거부를 보면 아직 안 간 서버를 멈춘다(폴러 — 사람이 고른 일괄은 끝까지 간다).
 * @returns {(key:string, run:(hooks:{loggedIn:()=>void})=>Promise<object>) => Promise<object>}
 *   run 은 실제 접속(시한은 run 안에서 연다 — 대기는 장비 시한 밖). 탐침이면 `hooks.loggedIn()` 을 로그인 순간에 부를 수 있다(부르지 않으면 run 이 끝날 때 판정).
 *   비밀번호를 보내기 전에 로그인됐으면(묻지 않고 받아 줌) `hooks.unproven()` — 판정 없이 자리만 놓는다(19회차 PN-L2).
 */
export function makeCredGate({ rejected = defaultRejected, skip = null, missMax = Infinity, held = defaultHeld, recheck = false } = {}) {
  const state = new Map();   // 열쇠 → { verdict:'ok'|'rejected'|null, inflight:Promise|null, misses:number, unsent:number }
  const max = Number(missMax) > 0 ? Number(missMax) : Infinity;
  return async function credGate(key, run, { again = false } = {}) {
    for (let i = 0; i < 10_000; i += 1) {
      let st = state.get(key);
      if (!st) { st = { verdict: null, inflight: null, misses: 0, unsent: 0 }; state.set(key, st); }
      if (st.verdict === 'rejected') return held('same-cred-rejected');
      if (st.verdict === 'ok') {
        const r = await run(NO_HOOKS);
        if (recheck && st.verdict === 'ok' && credVerdict(r, rejected, skip) === 'rejected') st.verdict = 'rejected';
        return r;
      }
      if (st.inflight) { await st.inflight; continue; }
      if (st.misses >= max || (again && st.unsent >= max)) return held('same-cred-unreached');
      // 이 접속이 탐침이다 — 동기 구간에서 자리를 잡는다(다음 대기자가 같은 틱에 두 번째 탐침이 되지 않게)
      let done; st.inflight = new Promise((res) => { done = res; });
      let released = false;
      const release = () => { if (released) return; released = true; st.inflight = null; done(); };
      let early = false;
      // 19회차 PN-L2(재현 — 같은 열쇠 8대가 모두 묻지 않고 받아 주면 401ms → 1,605ms · 동시 1): 탐침이 **비밀번호를 보내기 전에** 받아 들여졌다(묻지 않음 — 수집기가 로그인 순간
      //   `unproven()` 을 부른다)면 판정은 세우지 않고(skip — 그 비밀번호의 판정이 아니다) 자리만 바로 놓는다. 다음 대기자가 곧 탐침이 된다 — 비밀번호가 나가는 탐침은 여전히 하나씩이다.
      const hooks = Object.freeze({ loggedIn: () => { if (st.verdict == null) { st.verdict = 'ok'; early = true; } release(); }, unproven: () => { release(); } });
      let v = 'other';   // 던지면 모름(닿지 않음과 같이 센다 — 보수적)
      try { const r = await run(hooks); v = credVerdict(r, rejected, skip); return r; }
      finally {
        if (!early && st.verdict == null) {
          if (v === 'ok') st.verdict = 'ok';
          else if (v === 'rejected' || v === 'sent') st.verdict = 'rejected';
          else if (v === 'other') st.misses += 1;
          else if (v === 'unsent' && again) st.unsent += 1;
        }
        release();
      }
    }
    return held('same-cred-rejected');
  };
}

/**
 * 탐침 순서(점검 3회차 R3S-2 · 반증 F1 · F2): 폴러 하나에 하나 · 주기를 넘어 남는다(메모리 · 상한). 풀이 목록 순서로 자리를 주므로 목록을 이 순서로 넘기면
 *   다음 탐침이 최근에 붙었던 서버부터 된다.
 *   0 닿음(성공 · 로그인 뒤 실패) · 1 기록 없음(새 서버 · 지난 주기에 보내지 않음) · 2 비밀번호를 보내지 않은 로그인 · 3 닿지 않음(연결 실패) · 4 거부 · 보낸 뒤 판정 모름.
 *   2 · 3 은 본 지 오래된 것부터다(문이 쉬게 한 서버가 다음 차례다) — 목록 순서로 되돌아가던 판은 꺼진 서버 여섯 대(공통 계정은 열셋)가 앞에 있으면 다시 켠 뒤 뒤쪽의 정상 서버를 끝내 보지 않았다(재현 — 배포판에도).
 *   ⚠ 거부 · 보낸 뒤 모름을 맨 뒤에 둔다 — 예전(0)에는 비밀번호를 받고 답하지 않는 서버(PAM · sssd 멈춤)나 그 서버만 비밀번호가 다른 로컬 계정 서버가
 *     매 주기(수동 포함) 다시 탐침이 되어 같은 계정명 · 비밀번호의 정상 서버를 기한 없이 막았다(반증 F1 · F2 재현). 같은 순위는 원래 순서(안정 정렬).
 * 쉼(8E-1): 이 서버만의 비밀번호를 보냈는데 답이 없던 서버는, 통하지 않은 채 또 답이 없으면 SERVER_SENT_HOLD_MS 동안 보내지 않는다 — 공통 계정의 빠른 길과 같은 규칙이다(accountTrust.noteSent — 예전에는 주기마다 갔다).
 *   접속처와 비밀번호로 적는다 — 어느 것이든 고치면 바로 다시 붙는다. 사람이 누른 ‘지금 수집’ 은 쉬지 않는다(부르는 쪽이 묻지 않는다).
 */
export function makeProbeOrder({ max = 20_000 } = {}) {
  const seen = new Map();   // 서버 id → { v: 마지막 판정(credVerdict), n: 본 차례 }
  const hung = new Map();   // 접속처 + 이 서버만의 비밀번호 → { at: 답 없음을 본 시각, rest: 쉬는가(두 번째부터) } — 통하거나 거부하면 지운다
  const doorOf = (srv) => (usesOwnPassword(srv) ? `${credKey(srv)}|${t(srv.host)}|${Number(srv.port) || 22}` : '');
  const RANK = { ok: 0, unsent: 2, other: 3, rejected: 4, sent: 4 }; let turn = 0;
  const last = (id) => seen.get(String(id)); const missed = (x) => x?.v === 'unsent' || x?.v === 'other';
  const unsent = (id) => last(id)?.v === 'unsent';
  const rankOf = (id) => RANK[last(id)?.v] ?? 1;
  const turnOf = (id) => (missed(last(id)) ? last(id).n : 0);
  return {
    /** 문을 지난 결과 하나를 적는다(접속하지 않은 결과 — 보냄 없음 · 자격 해석 막음 · 호스트키 — 는 통하지 못한 기록만 남기고 지워 순위 1로). srv — 그 서버(이 서버만의 비밀번호의 답 없음을 적는다). */
    note(id, r, rejected, skip, srv = null) {
      const k = String(id ?? '');
      if (!k) return;
      const v = credVerdict(r, rejected, skip); const was = seen.get(k);
      seen.delete(k);
      if (v !== 'skip') seen.set(k, { v, n: turn += 1 });
      else if (missed(was)) seen.set(k, was);   // 이번에 접속하지 않았어도 지난번에 통하지 못한 서버라는 것은 그대로다
      if (seen.size > max) seen.delete(seen.keys().next().value);
      const d = doorOf(srv); if (!d) return;
      if (v === 'sent') { const rest = hung.delete(d); hung.set(d, { at: clock(), rest }); if (hung.size > max) hung.delete(hung.keys().next().value); } else if (v === 'ok' || v === 'rejected') hung.delete(d);
    },
    /** 이 서버만의 비밀번호에 답을 주지 않아 쉬는 중인가 — 그러면 보내지 않고 note 도 부르지 않는다(탐침 순서의 맨 뒤에 그대로 둔다). */
    resting(srv) { const h = hung.get(doorOf(srv)); const age = h ? clock() - h.at : -1; return h?.rest === true && age >= 0 && age < SERVER_SENT_HOLD_MS; },
    rankOf,
    /** 지난번 로그인이 비밀번호를 보내지 않은 채 끝난 서버인가(일괄 문의 `again`). */
    unsent,
    /** 목록을 탐침 순서로(새 배열 — 입력을 바꾸지 않는다). */
    order(list, idOf = (x) => x?.id) { return (Array.isArray(list) ? list : []).map((x, i) => [rankOf(idOf(x)), turnOf(idOf(x)), i, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).map((e) => e[3]); },
    _size: () => seen.size,
    _clear: () => { seen.clear(); hung.clear(); },   // 시험용
  };
}
/** 시험용 — 쉼의 시각. */
export function _resetCredGateForTest({ now = null } = {}) { clock = typeof now === 'function' ? now : () => Date.now(); }

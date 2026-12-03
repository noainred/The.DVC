/**
 * sshaccess/credGate.js — **서버 단독 비밀번호 일괄 문**(반증 F2 · 점검 3회차 R3S-2). 무의존 leaf(node:crypto · loginMark 만 — 폴러 · 코어가 순환 없이 함께 쓴다).
 *
 * 왜: 공통 계정 비밀번호는 계정 탐침(accountGate)이 같은 계정 · 판을 탐침 하나로 묶는다. 서버 칸에 직접 넣은 비밀번호(예전 CSV 처럼 같은 AD 계정명 · 비밀번호를
 *   서버마다 넣은 경우)는 그 문을 지나지 않아, 비밀번호가 바뀌면 한 주기에 서버마다 틀린 비밀번호가 한 번씩 갔다(bm-storage + bm-usage = 2N — 3회차 재현:
 *   서버 명령 일괄 4대는 1번인데 이어진 bm-storage 주기 한 번이 7대에 7번). 서버별 인증 정지(util/authGuard)는 첫 거부 뒤에야 그 서버만 멈춘다.
 * 하는 일: 같은 계정명(소문자) · 비밀번호(sha256 — 원문을 열쇠로 두지 않는다)로 가는 접속은 **먼저 간 하나(탐침)** 의 결과를 본 뒤에 간다.
 *   · 성공(로그인됨 — 로그인 뒤 실패 포함)이면 나머지는 함께 간다.
 *   · 거부(호출부의 **접속 단계 표지** — 문구 판정 금지) · 비밀번호를 보낸 뒤 판정 모름이면 나머지는 보내지 않는다(`same-cred-rejected`).
 *   · 연결 실패(비밀번호를 보내지 않음)면 다음 하나가 탐침이 된다. 폴러는 `missMax` 를 주어 그것이 연달으면 이번에는 나머지를 보내지 않는다
 *     (`same-cred-unreached` — 법인 망이 끊기면 N대 × 연결 시한이 직렬로 돌고 기다리는 서버가 풀 자리를 쥐어 다른 서버 수집까지 밀렸다 · 계정 탐침 PROBE_MISS_MAX 와 같은 처방).
 *   · 접속하지 않은 결과(자격 해석이 막음 authErrorCode · 슬롯 가득 busy · 호스트키 notConnected)는 판정에 넣지 않는다.
 * 수명: 문 하나는 일괄 하나 · 폴러 주기 하나(호출부가 만든다 · 메모리). 정지를 남기지 않는다 — 계정 단위 정지는 공통 계정에만(서버 단독 비밀번호는 서버별 인증 정지).
 */
import crypto from 'node:crypto';
import { wasLoggedIn, wasPasswordSent } from './loginMark.js';

/** 문이 보내지 않은 결과 code — 두 폴러(authErrorCode) · 코어 readServer(code)가 같은 열쇠를 쓴다. */
export const SAME_CRED_CODES = Object.freeze(['same-cred-rejected', 'same-cred-unreached']);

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

/**
 * 결과 → 판정('ok' | 'rejected' | 'other' | 'skip'). 거부는 호출부 표지(`rejected`)로만 — bm-storage `authFailed` · bm-usage `isSshAuthError(r.error)` · 코어 `authFailed`.
 *   2회차 Q6 · B1: 로그인 뒤 실패(loggedIn · markLoggedIn)는 성공 · 비밀번호를 보낸 뒤 판정 모름(passwordSent · markPasswordSent)은 거부처럼(남은 서버에 보내지 않는다).
 */
export function credVerdict(r, rejected = (x) => x?.authFailed === true) {
  if (r?.ok || wasLoggedIn(r)) return 'ok';
  if (r?.busy === true || r?.notConnected === true || (typeof r?.authErrorCode === 'string' && r.authErrorCode)) return 'skip';
  if (rejected?.(r) || wasPasswordSent(r)) return 'rejected';
  return 'other';
}

const defaultHeld = (code) => ({ ok: false, sameCredRejected: code === 'same-cred-rejected', sameCredUnreached: code === 'same-cred-unreached', sameCredCode: code });

/**
 * 일괄 문 하나를 만든다.
 * @param {{ rejected?:(r:object)=>boolean, missMax?:number, held?:(code:string)=>object }} [o]
 *   rejected — 접속 단계 거부 표지(기본 `authFailed`) · missMax — 탐침의 연결 실패가 이만큼 연달으면 나머지를 보내지 않는다(기본 무한 — 사람이 누른 일괄은 하나씩 끝까지) ·
 *   held — 보내지 않았을 때 돌려줄 결과를 만든다(호출부 모양 — bm-storage `{ok:false, mounts:[] …}` · bm-usage `{ok:false …}` · 기본은 코어의 sameCredRejected 꼴).
 * @returns {(key:string, run:()=>Promise<object>) => Promise<object>}  run 은 실제 접속(시한은 run 안에서 연다 — 대기는 장비 시한 밖).
 */
export function makeCredGate({ rejected = (r) => r?.authFailed === true, missMax = Infinity, held = defaultHeld } = {}) {
  const state = new Map();   // 열쇠 → { verdict:'ok'|'rejected'|null, inflight:Promise|null, misses:number }
  const max = Number(missMax) > 0 ? Number(missMax) : Infinity;
  return async function credGate(key, run) {
    for (let i = 0; i < 10_000; i += 1) {
      let st = state.get(key);
      if (!st) { st = { verdict: null, inflight: null, misses: 0 }; state.set(key, st); }
      if (st.verdict === 'rejected') return held('same-cred-rejected');
      if (st.verdict === 'ok') return run();
      if (st.inflight) { await st.inflight; continue; }
      if (st.misses >= max) return held('same-cred-unreached');
      // 이 접속이 탐침이다 — 동기 구간에서 자리를 잡는다(다음 대기자가 같은 틱에 두 번째 탐침이 되지 않게)
      let done; st.inflight = new Promise((r) => { done = r; });
      let v = 'other';   // 던지면 모름(닿지 않음과 같이 센다 — 보수적)
      try { const r = await run(); v = credVerdict(r, rejected); return r; }
      finally {
        if (v === 'ok' || v === 'rejected') st.verdict = v; else if (v === 'other') st.misses += 1;
        st.inflight = null; done();
      }
    }
    return held('same-cred-rejected');
  };
}

/**
 * 탐침 순서(점검 3회차 R3S-2 — ‘연결 실패 연달음’ 보류가 늘 같은 죽은 서버에 걸리지 않게): 폴러 하나에 하나 · 주기를 넘어 남는다(메모리 · 상한).
 *   마지막 결과가 닿음(성공 · 로그인 뒤 실패 · 거부) → 0 · 기록 없음(새 서버 · 지난 주기에 보내지 않음) → 1 · 닿지 않음(연결 실패) → 2. 같은 순위는 원래 순서(안정 정렬).
 *   풀이 목록 순서로 자리를 주므로 목록을 이 순서로 넘기면 다음 탐침이 최근에 붙었던 서버부터 된다.
 */
export function makeProbeOrder({ max = 20_000 } = {}) {
  const seen = new Map();   // 서버 id → 'ok' | 'miss'
  const rankOf = (id) => { const v = seen.get(String(id)); return v === 'ok' ? 0 : v === 'miss' ? 2 : 1; };
  return {
    /** 문을 지난 결과 하나를 적는다(접속하지 않은 결과 — 보냄 없음 · 자격 해석 막음 — 는 기록을 지워 순위 1로). */
    note(id, r, rejected) {
      const k = String(id ?? '');
      if (!k) return;
      const v = credVerdict(r, rejected);
      seen.delete(k);
      if (v === 'ok' || v === 'rejected') seen.set(k, 'ok');
      else if (v === 'other') seen.set(k, 'miss');
      if (seen.size > max) seen.delete(seen.keys().next().value);
    },
    rankOf,
    /** 목록을 탐침 순서로(새 배열 — 입력을 바꾸지 않는다). */
    order(list, idOf = (x) => x?.id) { return (Array.isArray(list) ? list : []).map((x, i) => [rankOf(idOf(x)), i, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((e) => e[2]); },
    _size: () => seen.size,
    _clear: () => seen.clear(),   // 시험용
  };
}

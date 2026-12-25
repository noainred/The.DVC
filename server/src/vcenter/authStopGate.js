/**
 * 주문형 vCenter 성능 조회가 **인증 실패 정지**(vcAuthGuard)를 따르게 하는 공용 판정(v2.733 점검 3회차 C3-01).
 *
 * 왜 있나: v2.591 이 `/vms/:id/metrics`·`/hosts/:id/metrics` 에만 '주 폴러가 멈춘 vCenter 에는 로그인하지 않고 409,
 * 거부는 같은 기록에 올린다' 를 넣었다(routes/api/vmMetrics.js 의 인라인 함수 두 개). 형제 주문형 경로 다섯 곳 —
 * 최적화 표 스파크라인(`POST /tools/waste/spark` — **VM 1대마다 로그인**)·VM 트리 기간 사용률(`POST /vms/usage`)·
 * 호스트/클러스터 추이(`GET /vcenters/:id/usage-history?scope=`)·축소 근거 리포트(`GET /tools/rightsize`)·
 * 유휴 VM 평균(`POST /tools/vm-finder withAvg` — VM 1대마다 day·week 2회) — 는 정지를 보지 않아, 비밀번호가 바뀐 뒤
 * 화면을 여는 것만으로 vCenter SSO 에 실패 로그인이 수십~수백 회 나갔다(재현: 합계 112회, 정지 기록의 시도 수는 1 그대로).
 * 같은 계정이라 SSO 잠금 정책(기본 180초 5회)이면 서비스 계정이 잠겨 **비밀번호를 고친 뒤에도 수집이 실패**한다.
 *
 * 판정은 여기 하나다 — 경로마다 20줄을 복사하지 않는다(server/CLAUDE.md '코어는 하나다').
 *  · 정지 조회는 **읽기 전용**(`peekAuthStop`) — 기록을 지우지 않는다. 해제는 주 폴러·연결 테스트만 한다. 사람이 비밀번호를
 *    고치면 자격증명 해시가 달라져 peek 이 null 이 되므로(authGuard 규칙 2) 그때부터 다시 조회한다.
 *  · 자격증명 거부(`isVcAuthError` — 출처에서 못 박은 플래그만)는 주 폴러와 **같은 기록**에 시도를 올린다.
 *    타임아웃·연결 실패·5xx 는 멈추지 않는다(authGuard 규칙 4 — 일시 장애가 조회를 영구 정지시키지 않게).
 *  · 한 요청 안에서는 vCenter 마다 **첫 시도의 결과를 본 뒤** 나머지를 시작한다(`createVcAuthGate`) — 동시성 6 으로
 *    보내면 정지 기록이 생기기 전에 실패 로그인이 6회 나간다. 자격증명이 맞으면 첫 시도 뒤 예전처럼 동시에 돈다.
 */
import { loadVcenterConfig } from '../config.js';
import { vcAuthGuard, isVcAuthError } from './restClient.js';
import { authStopView as guardStopView, authStopText, authStopLogText, isMovedStop } from '../util/authGuard.js';   // 127회차: 못 읽음 정지의 표지 · 사유를 떨구지 않는다(판정 · 문구는 공용 하나)
import { directCollectSkipReason } from './collectTarget.js';

/*
 * v2.744(감사 VC-04): 이 문은 인증 정지만 보고 **직접 수집 대상인가**(비활성·점검중·엣지 위임)를 보지 않았다 — 점검중으로 둔 vCenter 의
 *   VM 성능 창을 열면 주 폴러가 일부러 쉬는 vCenter 에 20초마다 로그인했고, 엣지 위임(site) vCenter 는 중앙 등록부의 비어 있거나 낡은
 *   비밀번호로 엣지와 같은 계정 로그인을 시도했다(재현: 실제 라우터 · 가짜 vCenter 접속 수 {점검중 2, site 1, 비활성 1}).
 *   판정은 복제하지 않는다 — collectTarget.js `directCollectSkipReason` 하나이고 순서는 dsBrowse.js `onDemandVcBlock` 과 같다
 *   (직접 수집 대상 판정 → 인증 정지). 비활성·점검중·site 는 사람이 누른 '다시 조회'(manual=1)여도 막는다(collectTarget 머리말
 *   '수동 실행도 이 셋은 건너뛴다'). ⚠ dsBrowse.js 를 import 하면 순환이 생긴다(dsBrowse 가 이 파일을 import 한다) — 그래서
 *   사유 문장 표를 여기에 두고, 테스트(server/test/audit2744f.test.js)가 dsBrowse 의 ON_DEMAND_SKIP_TEXT 와 같은지 대조한다.
 *   (후속 FA-④: dsBrowse 는 이제 사본 대신 이 표를 import 해 ON_DEMAND_SKIP_TEXT 로 재수출한다 — 같은 객체 한 벌이다.)
 */
export const DIRECT_SKIP_TEXT = Object.freeze({
  disabled: '비활성 vCenter — 이 포탈이 로그인하지 않습니다',
  maintenance: '점검중 vCenter — 수집이 멈춰 있어 이 포탈이 로그인하지 않습니다',
  site: '엣지 위임 vCenter — 담당 엣지가 수집하므로 중앙이 직접 로그인하지 않습니다',
  invalid: 'vCenter 설정 형식이 올바르지 않습니다',
});

/** 이 vCenter 에 이 포탈이 로그인하지 않는 이유(비활성·점검중·엣지 위임) — 있으면 `{ skipReason, reason }`, 직접 수집 대상이면 null. */
export function vcSkipOf(vc) {
  const why = directCollectSkipReason(vc);
  return why ? { skipReason: why, reason: DIRECT_SKIP_TEXT[why] || why } : null;
}

/** 정지 중이라 조회하지 않았다 — 화면이 그대로 쓰는 문장(vmMetrics.js v2.591 문구와 같다). */
export const authStoppedReason = (attempts) =>
  `vCenter 인증 실패로 멈춰 있어 조회하지 않았습니다(실패 ${attempts}회). 비밀번호를 고치거나 설정 › vCenter 연결 테스트가 성공하면 다시 조회합니다.`;

const view = (rec, reason) => ({ authStopped: true, ...guardStopView(rec), reason, ...(isMovedStop(rec) ? { moved: true } : {}) });   // moved = 고치기 전 접속처의 사본이라 건너뜀(정지가 아니다 — authStopView 는 null)

/** 이 vCenter 가 인증 정지 상태인가(읽기 전용). 정지면 표지 `{authStopped, since, at, attempts, reason}`, 아니면 null. */
export function vcAuthStopOf(vc) {
  const st = vc ? vcAuthGuard.peekAuthStop(vc) : null;
  // 127회차(124회차 범위 밖에서 본 것 — 재현): 정지 기록 파일을 못 읽어 건너뛴 것을 'vCenter 인증 실패로 멈춰 있어 …(실패 0회). 비밀번호를 고치거나 …' 로 다시 쓰지 않는다.
  return st ? view(st, authStopText(st, authStoppedReason(st.attempts))) : null;
}

/** 오류가 vCenter 자격증명 거부면 주 폴러와 같은 기록에 올리고 표지를, 아니면 null 을 돌려준다. */
export function noteVcAuthFailure(vc, err) {
  if (!vc?.id || !isVcAuthError(err)) return null;
  const rec = vcAuthGuard.markAuthStopped(vc.id, vc, err.message);
  if (isMovedStop(rec)) return null;   // 고치기 전 접속처의 늦은 거부 — 이 vCenter 는 멈추지 않았다(다시 부르면 지금 접속처로 간다)
  return view(rec, `vCenter 인증 실패 — ${err.message}`);
}

/** 표지 → 응답 필드(부분 결과의 vCenter 별 `authStopped` 값과 같은 모양 — `{since, at, attempts, reason}`). */
export const authStopView = (info) => guardStopView(info);

/**
 * 차례가 온 순간의 vCenter — 대상 목록을 쥔 채 차례를 기다린 보조 수집기(부하 추이 · 현재 사용자 · 게스트 디스크 · GPU 게스트)가 로그인 바로 앞에서 부른다.
 *   시작 때의 사본으로 붙으면, 기다리는 사이 고친 주소를 두고 옛 주소에 로그인해 그 거부가 **새 주소까지** 멈췄다(재현 — util/authGuard.js '접속처를 고치면').
 *   등록부에서 빠졌거나 끔 · 점검중 · 위임으로 바뀌었으면 붙지 않는다. 등록부를 못 읽었으면 받은 사본 그대로다. 거부를 적을 때도 **여기서 받은 vc** 를 넘긴다.
 * @returns {{vc:object} | {why:'not-registered'|'disabled'|'maintenance'|'site'|'auth-stopped'|'moved', stop?:object}}
 */
export function vcTurn(listed, { manual = false } = {}) {
  const reg = loadVcenterConfig();
  const vc = (reg.vcenters || []).find((v) => v?.id === listed?.id) || (reg.readError ? listed : null);
  if (!vc) return { why: 'not-registered' };
  const why = directCollectSkipReason(vc);
  if (why) return { why };
  const stop = manual ? null : vcAuthGuard.peekAuthStop(vc);
  if (stop) return isMovedStop(stop) ? { why: 'moved' } : { why: 'auth-stopped', stop };
  return { vc };
}

/**
 * 로그인 거부를 주 폴러와 같은 기록에 올리고 화면에 실을 것을 돌려준다 — 자격증명 거부가 아니면 null.
 *   고치기 전 접속처의 늦은 거부면 적지 않고 `error`(그 사실을 말하는 문장)만 준다 — 이 vCenter 는 멈추지 않았다.
 * @returns {null | {authStopped?:object, error?:string, log:string}}
 */
export function noteVcRejected(vc, reason) {
  const rec = vcAuthGuard.markAuthStopped(vc.id, vc, reason);
  return isMovedStop(rec) ? { error: String(rec.reason), log: authStopLogText(rec) } : { authStopped: guardStopView(rec), log: authStopLogText(rec) };
}

/** 응답 본문용 — `{ok:false, ...표지}`. */
export const authStopBody = (info) => ({ ok: false, ...info });

/**
 * 단건 라우트: 정지면 **409**(재시도 대상이 아니다 — 웹 fetchJson 은 502 를 2회 재시도해 실패 로그인이 3배가 된다)를
 * 보내고 true. `allowManual` 이면 사람이 누른 `manual=1` 은 막지 않는다(성능 모달 '다시 조회' — v2.591 규칙 3).
 * v2.744(감사 VC-04): 그보다 먼저 직접 수집 대상인지 본다 — 비활성·점검중·엣지 위임이면 manual 이어도 **409 + skipReason**.
 */
export function respondIfVcAuthStopped(req, res, vc, { allowManual = false, skipExtra = null } = {}) {
  const skip = vcSkipOf(vc);
  if (skip) {
    // v2.926: 호출자가 skip 본문에 더할 안내(예: 엣지 위임 vCenter 의 엣지 포탈 주소 — 관리자만). 판정 · 사유 문구는 그대로다.
    let extra = {};
    if (typeof skipExtra === 'function') { try { extra = skipExtra(skip) || {}; } catch { extra = {}; } }
    res.status(409).json({ ok: false, ...skip, ...extra });
    return true;
  }
  if (allowManual && req.query?.manual === '1') return false;
  const info = vcAuthStopOf(vc);
  if (!info) return false;
  res.status(409).json(authStopBody(info));
  return true;
}

/** 단건 라우트 오류: 자격증명 거부면 기록에 올리고 409, 그 밖은 502(`prefix` + 원문). */
export function respondVcError(res, vc, err, { prefix = '' } = {}) {
  const info = noteVcAuthFailure(vc, err);
  if (info) return res.status(409).json(authStopBody(info));
  return res.status(502).json({ ok: false, reason: `${prefix}${err?.message || err}` });
}

/**
 * 한 요청 안의 vCenter 별 문(gate) — 여러 VM·vCenter 를 도는 주문형 조회용.
 *
 *   const gate = createVcAuthGate();
 *   const r = await gate.run(vc, () => fetchSomething(vc, ...));
 *   // r = { value } | { error } | { error, stopped } | { error, moved: true }(도는 사이 고친 접속처의 옛 사본이 거부됨 — 새 접속처의 결과가 아니니 캐시하지 말 것) | { skipped: true, stopped } | { skipped: true, skip }
 *   //   | { skipped: true, error, moved: true }(고치기 전 접속처라 로그인하지 않았다 — 조회 실패도 인증 정지도 아니다)
 *   gate.stopped()  // { [vcId]: {since, at, attempts, reason} } — 응답 authStopped 로 싣는다
 *   gate.skippedVcenters()  // { [vcId]: {skipReason, reason} } — 응답 skippedVcenters 로 싣는다(v2.744 VC-04)
 *
 * · v2.744(감사 VC-04): 처음 보는 vCenter 는 **직접 수집 대상인지 먼저** 본다 — 비활성·점검중·엣지 위임이면 fn 을 부르지 않고
 *   `{ skipped: true, skip }`(로그인 0). 인증 정지와 다른 필드로 싣는다(화면이 '인증 정지' 라고 잘못 말하지 않게).
 * · 처음 보는 vCenter 는 정지 기록을 먼저 본다 — 정지면 fn 을 부르지 않는다(로그인 0).
 * · 정지가 아니면 그 vCenter 의 **첫 호출만** 시작하고 같은 vCenter 의 나머지는 그 결과를 기다린다. 첫 호출이 자격증명
 *   거부면 기록에 올리고 나머지는 시작하지 않는다(실패 로그인 1회). 그 밖의 결과면 나머지가 그대로 돈다.
 * · 첫 호출 뒤에 거부가 나와도 같은 기록에 올리고 그 뒤 호출은 건너뛴다(이미 시작한 동시 호출은 끝까지 간다 — 정직 기록).
 */
export function createVcAuthGate() {
  const state = new Map(); // vcId -> { stop: info|null, first: Promise|null }
  const attempt = async (vc, s, fn) => {
    try { return { value: await fn() }; } catch (error) {
      const info = noteVcAuthFailure(vc, error);
      if (info) s.stop = info;
      else if (isVcAuthError(error)) { s.moved = error; return { error, moved: true }; }   // 도는 사이 접속처를 고쳤다 — 기록하지 않지만 이 요청이 쥔 옛 사본으로는 다시 로그인하지 않는다(VM 마다 거부가 되풀이됐다)
      return info ? { error, stopped: info } : { error };
    }
  };
  return {
    async run(vc, fn) {
      const id = String(vc?.id || '');
      let s = state.get(id);
      if (!s) {
        const skip = vcSkipOf(vc);
        const st = skip ? null : vcAuthStopOf(vc);
        // 목록을 읽은 뒤 차례가 오기 전에 접속처를 고쳤다 — 옛 사본으로 로그인하지 않되 '인증 정지' 로 싣지 않는다(재현 — 멈추지 않은 vCenter 가 응답 authStopped 에 실렸다)
        s = { skip, stop: st?.moved ? null : st, moved: st?.moved ? new Error(st.reason) : null, first: null };
        state.set(id, s);
        if (!s.skip && !s.stop && !s.moved) {
          let release;
          s.first = new Promise((r) => { release = r; });
          try { return await attempt(vc, s, fn); } finally { release(); }
        }
      }
      if (s.first) await s.first;
      if (s.skip) return { skipped: true, skip: s.skip };
      if (s.stop) return { skipped: true, stopped: s.stop };
      if (s.moved) return { skipped: true, error: s.moved, moved: true };
      return attempt(vc, s, fn);
    },
    /** 이 요청에서 정지로 확인된 vCenter → 표지(이유 문장 포함). 없으면 빈 객체. */
    stopped() {
      const out = {};
      for (const [id, s] of state) if (s.stop) out[id] = authStopView(s.stop);
      return out;
    },
    isStopped(vcId) { return !!state.get(String(vcId || ''))?.stop; },
    /** v2.744(VC-04): 이 요청에서 직접 수집 대상이 아니라 건너뛴 vCenter → `{skipReason, reason}`. 없으면 빈 객체. */
    skippedVcenters() {
      const out = {};
      for (const [id, s] of state) if (s.skip) out[id] = { ...s.skip };
      return out;
    },
  };
}

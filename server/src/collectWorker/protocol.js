/**
 * collectWorker/protocol.js — 포탈 ↔ 수집 작업자 사이 통로(IPC)의 말 모양(순수 — 설계 docs/design/multi-process §4 · 2026-12-16).
 *
 * 수집 작업자는 **이 포탈의 폴러를 프로세스 밖으로 꺼낸 것**이다: 접속 · 응답 해석만 하고, 결과는 포탈이 지금 폴러가 쓰는 것과 같은 함수로 적재한다.
 * 통로는 부모 · 자식 프로세스 사이의 IPC 하나뿐이다(포트 · 파일 · 토큰 없음). 직렬화는 구조화 복제('advanced' — Map · Date · typed array 가 그대로 간다).
 *
 * 포탈 → 작업자: { t:'run', id, task, args } · { t:'cancel', id } · { t:'ping', id } · { t:'shutdown' }
 * 작업자 → 포탈: { t:'ready', v, pid, name, tasks } · { t:'result', id, ok, value | error } · { t:'pong', id, … }
 *
 * 오류는 **아는 칸만** 실어 보낸다(serializeError) — 오류 객체에 붙은 요청 · 응답 · 자격증명이 통로를 타지 않게, 그리고 받는 쪽이
 * 오류 종류(인증 실패 · 시한 · 중단)를 같은 판정 함수로 읽을 수 있게(name · code · status 가 살아야 한다).
 */
export const PROTOCOL_V = 1;

/** 오류에서 통로로 보내는 칸 — 원시값만(글자는 길이 상한). 그 밖의 칸은 버린다. */
export const ERROR_FIELDS = Object.freeze(['name', 'message', 'code', 'status', 'statusCode', 'errno', 'syscall', 'fault', 'faultString', 'faultCode', 'hint', 'kind', 'phase', 'transient',
  // vCenter 수집의 판정이 읽는 칸: isVcAuthError(authFailed · guestAuth — vcenter/restClient.js)
  'authFailed', 'guestAuth']);
const STR_MAX = 2_000;
const prim = (v) => {
  if (typeof v === 'string') return v.length > STR_MAX ? v.slice(0, STR_MAX) : v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  return undefined;
};

/** 오류 → 통로에 실을 평범한 객체. cause 는 한 겹만(끝없이 따라가지 않는다). */
export function serializeError(e, depth = 0) {
  if (e == null || typeof e !== 'object') return { name: 'Error', message: String(e).slice(0, STR_MAX) };
  const out = {};
  for (const k of ERROR_FIELDS) { const v = prim(e[k]); if (v !== undefined) out[k] = v; }
  if (typeof out.name !== 'string' || !out.name) out.name = 'Error';
  if (typeof out.message !== 'string') out.message = '';
  if (depth === 0 && e.cause != null && typeof e.cause === 'object') out.cause = serializeError(e.cause, 1);
  return out;
}

/** 통로로 받은 객체 → Error(같은 칸). 모르는 칸은 붙이지 않는다. */
export function reviveError(o) {
  const src = o && typeof o === 'object' ? o : { message: String(o) };
  const err = new Error(typeof src.message === 'string' ? src.message : '');
  for (const k of ERROR_FIELDS) {
    if (k === 'message') continue;
    const v = prim(src[k]);
    if (v !== undefined) { try { Object.defineProperty(err, k, { value: v, writable: true, configurable: true, enumerable: k !== 'name' }); } catch { /* 고정된 칸 */ } }
  }
  if (src.cause && typeof src.cause === 'object') err.cause = reviveError({ ...src.cause, cause: undefined });
  return err;
}

/** 작업자가 없거나(멈춤 · 시작 못 함) 일을 맡길 수 없다 — 부른 쪽이 포탈 안 수집으로 되돌아가는 신호. */
export class WorkerUnavailableError extends Error {
  /** @param {'halted'|'stopped'|'missing'|'not-ready'} state 멈춤 · 꺼짐 · 없음은 **끝난 것이 확정**이라 포탈이 직접 수집해도 겹치지 않는다. not-ready(다시 뜨는 중)는 그렇지 않다. */
  constructor(message, worker, state = 'not-ready') { super(message); this.name = 'WorkerUnavailableError'; this.code = 'WORKER_UNAVAILABLE'; this.worker = worker; this.state = state; }
}
/** 맡긴 일이 끝나기 전에 작업자가 끝났다(죽음 · 걸림 · 다시 띄움) — 그 일은 실패다(값은 '오래됨' 으로 남는다). */
export class WorkerGoneError extends Error {
  constructor(message, worker) { super(message); this.name = 'WorkerGoneError'; this.code = 'WORKER_GONE'; this.worker = worker; }
}
export const isWorkerInfraError = (e) => e?.code === 'WORKER_UNAVAILABLE' || e?.code === 'WORKER_GONE';

const isId = (v) => Number.isSafeInteger(v) && v > 0;
/** 포탈이 받은 말이 작업자가 보낼 수 있는 모양인가(모르는 말은 버린다 — 던지지 않는다). */
export function isChildMessage(m) {
  if (!m || typeof m !== 'object') return false;
  if (m.t === 'ready') return m.v === PROTOCOL_V && Number.isSafeInteger(m.pid);
  if (m.t === 'result') return isId(m.id) && typeof m.ok === 'boolean';
  if (m.t === 'pong') return isId(m.id);
  return false;
}
/** 작업자가 받은 말이 포탈이 보낼 수 있는 모양인가. */
export function isParentMessage(m) {
  if (!m || typeof m !== 'object') return false;
  if (m.t === 'run') return isId(m.id) && typeof m.task === 'string' && m.task.length > 0 && m.task.length <= 64;
  if (m.t === 'cancel' || m.t === 'ping') return isId(m.id);
  return m.t === 'shutdown';
}

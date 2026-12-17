/**
 * collectWorker/protocol.js — 포탈 ↔ 수집 작업자 사이 통로(IPC)의 말 모양(순수 — 설계 docs/design/multi-process §4 · 2026-12-16).
 *
 * 수집 작업자는 **이 포탈의 폴러를 프로세스 밖으로 꺼낸 것**이다: 접속 · 응답 해석만 하고, 결과는 포탈이 지금 폴러가 쓰는 것과 같은 함수로 적재한다.
 * 통로는 부모 · 자식 프로세스 사이의 IPC 하나뿐이다(포트 · 파일 · 토큰 없음). 직렬화는 구조화 복제('advanced' — Map · Date · typed array 가 그대로 간다).
 *
 * 포탈 → 작업자: { t:'run', id, task, args } · { t:'cancel', id } · { t:'ping', id } · { t:'shutdown' }
 * 작업자 → 포탈: { t:'ready', v, pid, name, tasks } · { t:'result', id, ok, bin | error } · { t:'pong', id, … }
 *   결과 값은 **직렬화한 바이트(bin)** 로 싣는다(packResult · unpackResult): 포탈이 풀기 전에 크기를 본다 — 값 그대로 실으면 통로가 받는 순간 객체로 풀려
 *   상한을 걸 자리가 없다(점검 S-L1: 300MB 결과 넷이 포탈 RSS 를 1GB 넘게 올렸다 · 객체로 풀리면 바이트의 몇 배다). 작업자도 보내기 전에 같은 상한을 본다.
 *                 { t:'ask', id, kind, payload }(포탈의 판정을 묻는다 — 답을 기다린다) · { t:'note', kind, payload }(포탈이 남길 사실 — 답 없음)
 * 포탈 → 작업자(물음의 답): { t:'answer', id, ok, value | error }
 *
 * 물음 · 알림(ask · note): 작업자는 수집만 한다 — **판정과 기록은 포탈 하나**다. 판정에 포탈의 상태가 필요한 것(장비 인증서 지문 — 승인 · 회수 목록)은
 * 작업자가 재료만 보내 포탈이 지금과 같은 함수로 판정 · 기록하고 답한다(작업자가 저장소 사본으로 스스로 판정하면 승인 · 회수가 늦게 닿는다).
 * kind 는 포탈 쪽 등록부(collectWorker/notes.js)가 아는 이름만 처리한다.
 *
 * 오류는 **아는 칸만** 실어 보낸다(serializeError) — 오류 객체에 붙은 요청 · 응답 · 자격증명이 통로를 타지 않게, 그리고 받는 쪽이
 * 오류 종류(인증 실패 · 시한 · 중단)를 같은 판정 함수로 읽을 수 있게(name · code · status 가 살아야 한다).
 */
import v8 from 'node:v8';

export const PROTOCOL_V = 2;   // 2: 결과를 바이트(bin)로

/** 결과 하나의 바이트 상한 — 넘으면 그 일은 오류(WORKER_RESULT_TOO_LARGE)다. VM 수천 대 vCenter 의 스냅샷이 수 ~ 십수 MB 다(실측 1MB ≈ 메인 10ms). */
export const RESULT_MAX_BYTES = 128 * 1024 * 1024;
/** 결과 값 → 바이트(작업자). 복제할 수 없는 값(함수 등)이면 던진다 — 부른 쪽이 오류 결과로 돌려준다. */
export function packResult(value, { max = RESULT_MAX_BYTES } = {}) {
  const bin = v8.serialize(value);
  if (bin.length > max) throw Object.assign(new Error(`일의 결과가 너무 큽니다(${Math.round(bin.length / 1048576)}MB — 상한 ${Math.round(max / 1048576)}MB)`), { code: 'WORKER_RESULT_TOO_LARGE' });
  return bin;
}
/** 바이트 → 결과 값(포탈). 크기를 먼저 본다 · 바이트가 아니거나 풀 수 없으면 던진다(WORKER_BAD_RESULT). */
export function unpackResult(bin, { max = RESULT_MAX_BYTES } = {}) {
  if (!(bin instanceof Uint8Array)) throw Object.assign(new Error('작업자의 결과가 바이트가 아닙니다'), { code: 'WORKER_BAD_RESULT' });
  if (bin.length > max) throw Object.assign(new Error(`작업자의 결과가 너무 큽니다(${Math.round(bin.length / 1048576)}MB — 상한 ${Math.round(max / 1048576)}MB)`), { code: 'WORKER_RESULT_TOO_LARGE' });
  try { return v8.deserialize(bin); } catch (e) { throw Object.assign(new Error(`작업자의 결과를 풀지 못했습니다: ${String(e?.message || e).slice(0, 120)}`), { code: 'WORKER_BAD_RESULT' }); }
}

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

/** cause 사슬을 따라가는 깊이 — 받는 쪽 판정(util/errors.js describeError · tlsTrust.tlsPeerErrorOf)이 6겹까지 본다(fetch failed → … → TlsPeerError). */
export const CAUSE_DEPTH = 5;
/** 오류 → 통로에 실을 평범한 객체. cause 는 CAUSE_DEPTH 겹까지(끝없이 따라가지 않는다 — 순환 사슬도 여기서 끊긴다). */
export function serializeError(e, depth = 0) {
  if (e == null || typeof e !== 'object') return { name: 'Error', message: String(e).slice(0, STR_MAX) };
  const out = {};
  for (const k of ERROR_FIELDS) { const v = prim(e[k]); if (v !== undefined) out[k] = v; }
  if (typeof out.name !== 'string' || !out.name) out.name = 'Error';
  if (typeof out.message !== 'string') out.message = '';
  if (depth < CAUSE_DEPTH && e.cause != null && typeof e.cause === 'object') out.cause = serializeError(e.cause, depth + 1);
  return out;
}

/** 통로로 받은 객체 → Error(같은 칸). 모르는 칸은 붙이지 않는다. */
export function reviveError(o, depth = 0) {
  const src = o && typeof o === 'object' ? o : { message: String(o) };
  const err = new Error(typeof src.message === 'string' ? src.message : '');
  for (const k of ERROR_FIELDS) {
    if (k === 'message') continue;
    const v = prim(src[k]);
    if (v !== undefined) { try { Object.defineProperty(err, k, { value: v, writable: true, configurable: true, enumerable: k !== 'name' }); } catch { /* 고정된 칸 */ } }
  }
  if (depth < CAUSE_DEPTH && src.cause && typeof src.cause === 'object') err.cause = reviveError(src.cause, depth + 1);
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
const isKind = (v) => typeof v === 'string' && v.length > 0 && v.length <= 32;
/** 포탈이 받은 말이 작업자가 보낼 수 있는 모양인가(모르는 말은 버린다 — 던지지 않는다). */
export function isChildMessage(m) {
  if (!m || typeof m !== 'object') return false;
  if (m.t === 'ready') return m.v === PROTOCOL_V && Number.isSafeInteger(m.pid);
  if (m.t === 'result') return isId(m.id) && typeof m.ok === 'boolean';   // ok 면 bin(바이트) · 아니면 error — 내용은 받는 쪽이 본다
  if (m.t === 'pong') return isId(m.id);
  if (m.t === 'ask') return isId(m.id) && isKind(m.kind);
  if (m.t === 'note') return isKind(m.kind);
  return false;
}
/** 작업자가 받은 말이 포탈이 보낼 수 있는 모양인가. */
export function isParentMessage(m) {
  if (!m || typeof m !== 'object') return false;
  if (m.t === 'run') return isId(m.id) && typeof m.task === 'string' && m.task.length > 0 && m.task.length <= 64;
  if (m.t === 'cancel' || m.t === 'ping') return isId(m.id);
  if (m.t === 'answer') return isId(m.id) && typeof m.ok === 'boolean';
  return m.t === 'shutdown';
}

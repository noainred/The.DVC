/**
 * collectWorker/protocol.js — 포탈 ↔ 수집 작업자 사이 통로(IPC)의 말 모양(순수 — 설계 docs/design/multi-process §4 · 2026-12-16).
 *
 * 수집 작업자는 **이 포탈의 폴러를 프로세스 밖으로 꺼낸 것**이다: 접속 · 응답 해석만 하고, 결과는 포탈이 지금 폴러가 쓰는 것과 같은 함수로 적재한다.
 * 통로는 부모 · 자식 프로세스 사이의 IPC 하나뿐이다(포트 · 파일 · 토큰 없음). 직렬화는 **JSON**(fork `serialization: 'json'`) — 아래 ⚠.
 *
 * 포탈 → 작업자: { t:'run', id, task, args } · { t:'cancel', id } · { t:'ping', id } · { t:'shutdown' }
 * 작업자 → 포탈: { t:'ready', v, pid, name, tasks } · { t:'result', id, ok, value | error } · { t:'pong', id, … }
 *   ⚠ **통로는 JSON 이다 — 구조화 복제('advanced')로 되돌리지 말 것**(재점검 보안 축 — 재현): 구조화 복제는 받는 쪽이 v8 역직렬화를 부른다. 작업자는 장비 응답을 해석하는
 *   프로세스라 신뢰 경계인데, 오염된 작업자가 보낸 0.9MB(크기 조절형 ArrayBuffer 수만 개)로 **포탈 프로세스가 V8 치명 오류로 죽었다**(try/catch · uncaughtException 을 지나친다 —
 *   '작업자가 죽어도 포탈은 산다' 가 깨진다). 결과를 바이트로 실어 포탈이 `v8.deserialize` 하던 판(v3.98 개발 중)도 같았고, 길이 2^32-1 인 희소 배열로 포탈이 91초 멈췄다.
 *   JSON 은 조밀한 배열 · 평범한 객체 · 원시값뿐이라 그 길이 없다. 대가: Map · Set · Date · typed array · BigInt 는 나르지 못한다 — 일의 결과에 그런 값이 있으면 **조용히 바뀌지 않게**
 *   작업자가 보내기 전에 찾아 오류로 돌려준다(`jsonIssue`). undefined 칸은 빠지고 NaN · Infinity 는 null 이 된다(이 저장소의 '못 읽은 값은 null' 규약과 같은 방향).
 *   결과의 크기는 작업자가 보내기 전에 본다(`RESULT_MAX_CHARS`). 통로가 **받는 순간**의 크기는 포탈이 막지 못한다(Node 가 줄 단위로 모아 해석한다 — CLAUDE.md '남긴 것').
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
export const PROTOCOL_V = 3;   // 3: 통로를 JSON 으로(2 는 결과를 바이트로 — 쓰지 않는다)

/** 결과 하나의 글자 수 상한(JSON) — 넘으면 그 일은 오류(WORKER_RESULT_TOO_LARGE)다. VM 수천 대 vCenter 의 스냅샷이 수 ~ 십수 MB 다. 작업자가 보내기 전에 본다. */
export const RESULT_MAX_CHARS = 128 * 1024 * 1024;
/**
 * JSON 으로 옮기면 **조용히 다른 값이 되는** 것을 찾는다 — 첫 번째 자리의 경로(글자) 또는 null. Map · Set 은 {} 가 되고 Date 는 글자가 되고 typed array 는 색인 객체가 된다:
 * 받는 쪽은 그것을 모른 채 쓴다. BigInt · 함수 · 순환은 stringify 가 던지거나 빠뜨린다. undefined · NaN 은 찾지 않는다(빠짐 · null — 머리말).
 */
export function jsonIssue(value, { maxDepth = 64, size = null } = {}) {
  const seen = new Set();
  // size — 주면 JSON 글자 수를 **어림**해 size.chars 에 더한다(같은 순회에서 — 크기를 재려고 한 번 더 문자열로 만들지 않는다: 재점검 동시성 축 실측 —
  //   VM 5,000대 결과에서 작업자 메인 스레드가 215 ~ 260ms 멈췄다. 통로가 보낼 때 어차피 한 번 만든다). 어림: 글자는 길이 + 따옴표(이스케이프 늘어남은 세지 않는다) · 수는 12.
  const add = size ? (n) => { size.chars += n; } : null;
  const walk = (v, path, depth) => {
    if (v === null) { add?.(4); return null; }
    if (v === undefined) return null;
    const t = typeof v;
    if (t === 'string') { add?.(v.length + 2); return null; }
    if (t === 'number') { add?.(12); return null; }
    if (t === 'boolean') { add?.(5); return null; }
    if (t !== 'object') return `${path}: ${t}`;
    if (depth > maxDepth) return `${path}: 너무 깊음`;
    if (seen.has(v)) return `${path}: 순환`;
    const proto = Object.getPrototypeOf(v);
    if (Array.isArray(v)) {
      seen.add(v);
      add?.(2 + v.length);
      for (let i = 0; i < v.length; i++) { const r = walk(v[i], add ? path : `${path}[${i}]`, depth + 1); if (r) return add ? `${path}[${i}]${r.slice(path.length)}` : r; }
      seen.delete(v);
      return null;
    }
    if (proto !== Object.prototype && proto !== null) return `${path}: ${String(v?.constructor?.name || '객체').slice(0, 40)}`;
    seen.add(v);
    add?.(2);
    for (const k of Object.keys(v)) { add?.(k.length + 4); const r = walk(v[k], `${path}.${k.slice(0, 60)}`, depth + 1); if (r) return r; }
    seen.delete(v);
    return null;
  };
  return walk(value, '결과', 0);
}
/** 작업자: 결과를 보내도 되는가 — JSON 으로 옮길 수 없는 값 · 너무 큰 결과면 던진다(부른 쪽이 오류 결과로 돌려준다). */
export function checkResult(value, { max = RESULT_MAX_CHARS } = {}) {
  const size = { chars: 0 };
  const bad = jsonIssue(value, { size });
  if (bad) throw Object.assign(new Error(`일의 결과에 통로(JSON)로 옮길 수 없는 값이 있습니다 — ${bad}`), { code: 'WORKER_BAD_RESULT' });
  const n = size.chars;   // 어림(위 jsonIssue) — 상한은 보호용이라 몇 % 의 오차는 상관없다
  if (n > max) throw Object.assign(new Error(`일의 결과가 너무 큽니다(${Math.round(n / 1048576)}MB — 상한 ${Math.round(max / 1048576)}MB)`), { code: 'WORKER_RESULT_TOO_LARGE' });
  return n;
}

/** 오류에서 통로로 보내는 칸 — 원시값만(글자는 길이 상한). 그 밖의 칸은 버린다. */
export const ERROR_FIELDS = Object.freeze(['name', 'message', 'code', 'status', 'statusCode', 'errno', 'syscall', 'fault', 'faultString', 'faultCode', 'hint', 'kind', 'phase', 'transient',
  // vCenter 수집의 판정이 읽는 칸: isVcAuthError(authFailed · guestAuth — vcenter/restClient.js)
  'authFailed', 'guestAuth',
  // 작업자가 포탈의 판정을 받지 못한 실패의 표지(security/tlsTrust.js askPortalVerdict → 배분이 '작업자 장애' 로 읽는다)
  'workerFault']);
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
  const err = new Error(typeof src.message === 'string' ? src.message.slice(0, STR_MAX) : '');   // 받는 쪽도 자른다(작업자의 상한만 믿지 않는다)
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
  if (m.t === 'result') return isId(m.id) && typeof m.ok === 'boolean';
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

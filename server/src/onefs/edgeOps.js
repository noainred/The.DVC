/**
 * onefs/edgeOps.js — 아이실론 OneFS 내장 메뉴의 **법인 엣지 대행 큐**(중앙 · 인메모리 — v3.89.0 · 선례 bareos/edgeOps.js).
 *
 * 엣지가 수집하는 아이실론(storage 등록부 agent = 그 엣지)은 중앙이 직접 접속하지 않는다(법인 로컬 원칙 — 루트 CLAUDE.md '백업은 법인 로컬').
 * 중앙이 작업 1건을 두면 그 엣지의 agent/onefsOpWorker.js 가 5초마다 `GET /api/central/onefs-ops` 로 인출해 자기 장비 사본(storage 등록부 —
 * 설정 pull 로 받은 것)으로 실행하고 `POST /api/central/onefs-op-result` 로 회신한다.
 *
 * 규칙(되돌리지 말 것 — test/isilonOnefs3890.test.js):
 *  · 작업에 **장비 계정 · 비밀번호를 싣지 않는다** — 장비 id 와 메뉴 · 탭 · 동작 · 값만. 엣지는 자기 등록부 사본으로 로그인한다.
 *  · 비밀 칸(AD 가입 비밀번호 등 — plan.secretKeys)은 `secretArgs` 로 따로 두고 **엣지가 인출하면 그 즉시 지운다**(목록 · 로그 · 감사에 없음).
 *  · 인출은 자기 몫만, 회신은 그 작업의 대상 엣지만(라우트가 개별 토큰 agent 로 부른다).
 *  · 시한은 남은 시간(ttlMs)으로 보낸다 — 엣지는 받은 시각 + ttl 이 지나면 장비에 보내지 않는다. 중앙은 MARGIN_MS 늦게 닫는다.
 *  · 변경(change)을 가져간 뒤 회신이 없으면 '결과 모름'(unknown) — 다시 보내지 않는다. 읽기는 시한.
 *  · 회신은 sanitizeResult 를 반드시 지난다(아는 칸만 · 글자 상한 · 데이터 크기 상한).
 */
import crypto from 'node:crypto';

export const PICKUP_MS = 60_000;
export const MARGIN_MS = 30_000;
export const RESULT_MS = Object.freeze({ read: 90_000, change: 120_000 });
export const KINDS = new Set(['read', 'change']);
export const TAKE_MAX = 5;
const MAX_PER_AGENT = 30;
export const MAX_RESULT_DATA = 3 * 1048576;
const _ops = new Map();
const lc = (s) => String(s ?? '').trim().toLowerCase();
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

/** 엣지 회신 정제 — 아는 칸만. value.data 는 JSON 값(크기 상한 — 넘으면 버리고 표시). */
export function sanitizeResult(kind, r) {
  if (!r || typeof r !== 'object') return { ok: false, code: 'unknown', unknown: kind === 'change', reason: '엣지 회신 형식이 맞지 않습니다.' };
  if (r.ok !== true) {
    const tried = Array.isArray(r.tried) ? r.tried.slice(0, 10).filter((t) => t && typeof t === 'object').map((t) => ({ endpoint: str(t.endpoint, 600), error: str(t.error, 400) })) : undefined;
    return { ok: false, code: str(r.code, 40) || 'error', reason: str(r.reason, 1800) || '엣지가 실패 사유를 보내지 않았습니다.', ...(r.notSent === true ? { notSent: true } : {}),
      ...(tried ? { tried } : {}), ...(typeof r.field === 'string' ? { field: str(r.field, 64) } : {}) };
  }
  const v = r.value && typeof r.value === 'object' ? r.value : {};
  let data = v.data === undefined ? null : v.data;
  let tooBig = false;
  try { if (data !== null && JSON.stringify(data).length > MAX_RESULT_DATA) { data = null; tooBig = true; } } catch { data = null; tooBig = true; }
  const out = { status: Number.isInteger(v.status) ? v.status : null, data, truncated: v.truncated === true || tooBig };
  if (kind === 'read') {
    out.endpoint = str(v.endpoint, 600);
    if (typeof v.path === 'string') out.path = str(v.path, 1024);
    out.tried = Array.isArray(v.tried) ? v.tried.slice(0, 10).filter((t) => t && typeof t === 'object').map((t) => ({ endpoint: str(t.endpoint, 600), error: str(t.error, 400) })) : [];
  }
  return { ok: true, value: out };
}

function finish(op, result) {
  if (op.done) return;
  op.done = true;
  clearTimeout(op.timer);
  op.secretArgs = null;
  _ops.delete(op.id);
  // v3.108.0 시안 ③(실행 · 결과 줄): 중앙이 본 시각 — 접수 · 엣지가 가져감 · 결과(엣지 시계가 아니다).
  op.resolve({ ...result, timeline: { queuedAt: op.at, pickedAt: op.pickedAt || null, doneAt: Date.now(), via: 'edge' } });
}
function timeoutResult(op) {
  if (op.status === 'queued' && op.oldEdgeSeen) return { ok: false, code: 'not-sent', notSent: true, reason: `법인 엣지 '${op.agent}' 가 옛 판이라 변경 작업을 가져가지 않았습니다(요청 지문 대조가 없는 판 — 미리 보기에 보인 칸을 옛 카탈로그가 버릴 수 있습니다). 엣지가 이 판으로 올라간 뒤 다시 하세요. 장비에 보내지 않았습니다.` };
  if (op.status === 'queued') return { ok: false, code: 'not-sent', notSent: true, reason: `법인 엣지 '${op.agent}' 가 ${Math.round(PICKUP_MS / 1000)}초 안에 요청을 가져가지 않았습니다 — 엣지가 꺼졌거나, OneFS 대행 워커가 없는 판(v3.89.0 미만)이거나, 엣지별 개별 토큰이 아닙니다. 장비에 보내지 않았습니다.` };
  const sec = Math.round((RESULT_MS[op.kind] || 90_000) / 1000);
  return op.kind === 'change'
    ? { ok: false, code: 'unknown', unknown: true, reason: `법인 엣지 '${op.agent}' 가 요청을 가져갔지만 ${sec}초 안에 결과를 회신하지 않았습니다 — 장비에 반영됐는지 알 수 없습니다. 목록을 다시 읽어 확인하세요(포탈은 다시 보내지 않습니다).` }
    : { ok: false, code: 'timeout', reason: `법인 엣지 '${op.agent}' 가 요청을 가져갔지만 ${sec}초 안에 결과를 회신하지 않았습니다.` };
}

/**
 * 작업 등록 → 결과 Promise. device 는 등록 항목(id · agent 만 쓴다). args 에 비밀을 넣지 말 것 — 비밀은 opts.secretArgs.
 */
export function enqueueOnefsOp(device, kind, args = {}, { secretArgs = null } = {}) {
  if (!KINDS.has(kind)) return Promise.resolve({ ok: false, code: 'error', reason: '알 수 없는 작업' });
  const agent = String(device?.agent || '').trim();
  if (!agent || !device?.id) return Promise.resolve({ ok: false, code: 'not-sent', notSent: true, reason: '담당 엣지가 없는 장비입니다.' });
  if (secretArgs && kind !== 'change') return Promise.resolve({ ok: false, code: 'error', reason: '비밀 값은 변경 작업에만 싣습니다.' });
  const mine = [..._ops.values()].filter((o) => lc(o.agent) === lc(agent)).length;
  if (mine >= MAX_PER_AGENT) return Promise.resolve({ ok: false, code: 'not-sent', notSent: true, reason: `법인 엣지 '${agent}' 의 대기 작업이 ${MAX_PER_AGENT}개를 넘었습니다 — 엣지가 요청을 가져가지 않고 있습니다.` });
  return new Promise((resolve) => {
    const op = {
      id: crypto.randomBytes(9).toString('hex'), agent, deviceId: String(device.id), kind, args: args && typeof args === 'object' ? args : {},
      secretArgs: secretArgs && typeof secretArgs === 'object' ? { ...secretArgs } : null, status: 'queued', at: Date.now(), resolve, done: false, timer: null,
    };
    _ops.set(op.id, op);
    op.timer = setTimeout(() => finish(op, timeoutResult(op)), PICKUP_MS);
    op.timer.unref?.();
  });
}

/**
 * 대행 규약 판 — 엣지가 인출 때 `proto` 로 알린다. 2 = 변경 작업의 요청 지문(args.expect)을 대조하는 엣지(v3.114.0~).
 * 반증 14: 옛 엣지(v3.89 ~ v3.111 — proto 없음)는 자기 카탈로그로 다시 조립하면서 새 칸(SMB 고급 칸 등)을 조용히 버린다 —
 * 미리 보기에 보인 호스트 제한이 빠진 채 공유가 열릴 수 있었다. 그래서 변경은 proto ≥ 2 엣지에만 건넨다(읽기는 그대로).
 */
export const CHANGE_PROTO = 2;
/** 이 엣지 몫 대기 작업을 꺼낸다 — 장비 id · 종류 · 값 · 남은 시간(ttlMs) · (변경이면) 1회용 secretArgs. */
export function takeOnefsOps(agentName, max = TAKE_MAX, { proto = 0 } = {}) {
  const me = lc(agentName);
  if (!me) return [];
  const n = Math.max(0, Math.min(TAKE_MAX, Number.isInteger(max) ? max : TAKE_MAX));
  const canChange = Number.isInteger(proto) && proto >= CHANGE_PROTO;
  const queued = [..._ops.values()].filter((o) => o.status === 'queued' && lc(o.agent) === me);
  if (!canChange) for (const o of queued) if (o.kind === 'change') o.oldEdgeSeen = true;
  const mineQ = queued.filter((o) => canChange || o.kind !== 'change').sort((a, b) => a.at - b.at).slice(0, n);
  return mineQ.map((op) => {
    op.status = 'dispatched';
    op.pickedAt = Date.now();
    clearTimeout(op.timer);
    const resultMs = RESULT_MS[op.kind] || 90_000;
    op.timer = setTimeout(() => finish(op, timeoutResult(op)), resultMs);
    op.timer.unref?.();
    const secretArgs = op.secretArgs;
    op.secretArgs = null;   // 인출 응답 한 번에만
    return { id: op.id, kind: op.kind, deviceId: op.deviceId, args: op.args, ttlMs: resultMs - MARGIN_MS, ...(secretArgs ? { secretArgs } : {}) };
  });
}

/** 엣지 회신 — agent 가 그 작업의 대상 엣지와 같아야 한다(남의 결과 위조 차단). */
export function completeOnefsOp(id, agentName, result) {
  const op = _ops.get(String(id ?? ''));
  if (!op) return { ok: true, stale: true };
  if (lc(op.agent) !== lc(agentName)) return { ok: false, status: 403, reason: '이 작업의 대상 엣지가 아닙니다.' };
  if (op.status !== 'dispatched') return { ok: false, status: 409, reason: '아직 인출되지 않은 작업입니다.' };
  finish(op, sanitizeResult(op.kind, result));
  return { ok: true };
}

/** 화면이 기다릴 시간(숫자를 박지 않게 — 라우트 응답에 싣는다). */
export function relayLimits() { return { pickupMs: PICKUP_MS, resultMs: { ...RESULT_MS } }; }
/** 진단용 — 값 · 비밀 없이. */
export function pendingView() { const now = Date.now(); return [..._ops.values()].map((o) => ({ agent: o.agent, deviceId: o.deviceId, kind: o.kind, status: o.status, ageMs: now - o.at })); }
export function _resetForTest() { for (const o of _ops.values()) clearTimeout(o.timer); _ops.clear(); }
export function _peekForTest() { return [..._ops.values()].map((o) => ({ ...o, resolve: undefined, timer: undefined })); }

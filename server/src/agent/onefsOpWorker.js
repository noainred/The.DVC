/**
 * 아이실론 OneFS 내장 메뉴 대행 워커(v3.89.0) — CENTRAL_URL 이 설정된 엣지에서 동작한다(선례 agent/bareosOpWorker.js).
 *  1) 중앙에서 자기 몫 작업을 인출(`GET /api/central/onefs-ops` — 개별 토큰 전용, 5초 폴)
 *  2) **이 엣지의 스토리지 등록부 사본**(설정 pull 로 받은 것 — 담당 = 나 · 종류 isilon)으로 로컬 클러스터에 실행
 *     (onefs/exec.js — 중앙 직접 장비와 같은 코드. 요청은 이 엣지가 카탈로그로 **다시 조립한다** — 중앙이 보낸 경로를 그대로 쓰지 않는다)
 *  3) 결과를 회신(`POST /api/central/onefs-op-result`)
 *
 * 규약(되돌리지 말 것 — onefs/edgeOps.js 머리말):
 *  · 작업에는 장비 계정 · 비밀번호가 없다(장비 id 만). 사본에 없거나 담당이 다르거나 아이실론이 아니면 실행하지 않는다(notSent).
 *  · 받은 시각 + ttlMs 가 지나면 장비에 보내지 않는다(notSent). 변경은 한 번만 보낸다 — 결과 회신만 재시도한다.
 *  · secretArgs 는 그 작업 실행에만 쓰고 저장 · 로그 · 상태 · 회신 사유에 남기지 않는다.
 *  · 무음 실패 금지: `_last` + 콘솔(같은 사유 10분에 1줄) + edgelog/spec.js 등재. 인출 재진입 가드.
 */
import { config, clampIntervalMs } from '../config.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { readJsonCapped } from '../util/readCapped.js';
import { agentHeaders, withAgentQuery } from './agentNameCarry.js';
import { getDeviceWithSecret } from '../storage/registry.js';
import { runRead, runChange, failEnvelope } from '../onefs/exec.js';
import { planChange, planFingerprint } from '../onefs/plan.js';
import { CHANGE_PROTO } from '../onefs/edgeOps.js';

const POLL_MS = clampIntervalMs(Number(process.env.AGENT_ONEFS_OP_POLL_MS) || 5_000, 5_000, 1_000);
export const OP_CONCURRENCY = 3;
let timer = null;
let fetching = false;
let inflight = 0;
let _last = null;
let _lastError = null;
const ERROR_KEEP_MS = 10 * 60_000;
const noteError = (msg) => { _lastError = { at: Date.now(), error: msg }; };
const _logChange = createChangeLogger({ windowMs: 10 * 60_000 });
const lc = (s) => String(s ?? '').trim().toLowerCase();

/** 마지막 실행 결과 — edgelog/spec.js 가 화면에 싣는다. 비밀은 담지 않는다. */
export function onefsOpWorkerStatus() {
  const recentError = _lastError && Date.now() - _lastError.at < ERROR_KEEP_MS ? { lastError: _lastError } : {};
  return { pollMs: POLL_MS, ..._last, inflight, ...recentError };
}

function headers() {
  return { 'Content-Type': 'application/json', ...agentHeaders(config.agent.name), ...(config.agent.centralToken ? { 'X-Central-Token': config.agent.centralToken } : {}) };
}

/** 이 엣지가 실행해도 되는 장비인가 — 사본에 있고 담당이 나 · 아이실론. 아니면 사유. */
export function localDeviceIssue(dev, agentName = config.agent.name) {
  if (!dev) return '이 엣지에 그 장비 사본이 없습니다(아직 설정 pull 을 받지 못했거나 담당이 바뀜).';
  if (lc(dev.agent) !== lc(agentName)) return '이 엣지가 수집하는 장비가 아닙니다(담당이 바뀜).';
  if (dev.type !== 'isilon') return '아이실론 장비가 아닙니다.';
  return null;
}

function maskWith(text, secretArgs) {
  let t = String(text ?? '');
  for (const v of Object.values(secretArgs || {})) if (typeof v === 'string' && v.length >= 4) t = t.split(v).join('****');
  return t;
}

/** 작업 1건 실행(던지지 않는다). */
export async function runOnefsEdgeOp(op, { receivedAt = Date.now(), getDevice = getDeviceWithSecret, request } = {}) {
  const kind = String(op?.kind || '');
  if (kind !== 'read' && kind !== 'change') return { ok: false, code: 'not-sent', notSent: true, reason: '알 수 없는 작업' };
  const dev = getDevice(String(op.deviceId || ''));
  const issue = localDeviceIssue(dev);
  if (issue) return { ok: false, code: 'not-sent', notSent: true, reason: issue };
  const ttl = Math.max(0, Number(op.ttlMs) || 0);
  const deadlineAt = receivedAt + ttl;
  if (!ttl || Date.now() >= deadlineAt) return { ok: false, code: 'not-sent', notSent: true, reason: '요청 시한이 지나 장비에 보내지 않았습니다.' };
  const signal = AbortSignal.timeout(Math.max(1_000, deadlineAt - Date.now()));
  const args = op.args && typeof op.args === 'object' ? op.args : {};
  const secretArgs = op.secretArgs && typeof op.secretArgs === 'object' ? op.secretArgs : null;
  try {
    if (kind === 'read') {
      const v = await runRead(dev, args.menu, args.tab, { zone: args.zone, path: args.path }, { signal, ...(request ? { request } : {}) });
      return { ok: true, value: v };
    }
    // 변경 — 이 엣지가 카탈로그로 다시 조립한다(중앙 판정과 같은 코드 · 중앙이 보낸 경로를 쓰지 않는다)
    const plan = planChange(args.menu, args.action, { params: { ...(args.params || {}), ...(secretArgs || {}) }, row: args.row, changes: args.changes, zone: args.zone });
    // v3.114.0 반증 14: 중앙이 확인 단계에 보인 요청과 이 엣지가 조립한 요청이 다르면(판 차이) 보내지 않는다
    if (typeof args.expect === 'string' && args.expect && planFingerprint(plan) !== args.expect) {
      return { ok: false, code: 'not-sent', notSent: true, reason: '중앙과 이 엣지의 판이 달라 조립한 요청이 확인 단계의 요청과 다릅니다 — 장비에 보내지 않았습니다. 엣지 · 중앙을 같은 판으로 올린 뒤 다시 하세요.' };
    }
    const v = await runChange(dev, plan, { signal, ...(request ? { request } : {}) });
    return { ok: true, value: v };
  } catch (e) {
    const f = failEnvelope(e);
    return { ...f, reason: maskWith(f.reason, secretArgs) };
  }
}

async function postResult(id, result) {
  let r;
  try { r = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/onefs-op-result`, config.agent.name), { method: 'POST', headers: headers(), body: JSON.stringify({ id, result }), timeoutMs: 20_000, retries: 1 }); }
  catch (e) { return `결과 회신 실패 — ${String(e?.message || e).slice(0, 200)}`; }
  if (r.ok) return null;
  let reason = '';
  try { const b = await r.json(); reason = String(b?.reason || '').slice(0, 200); } catch { /* */ }
  return `결과 회신 HTTP ${r.status}${reason ? ` — ${reason}` : ''}`;
}

export async function runOnefsOpWorkerOnce() {
  if (!config.agent.centralUrl) return null;
  if (fetching) return null;
  const free = OP_CONCURRENCY - inflight;
  if (free <= 0) { _last = { ...(_last || {}), at: Date.now(), ok: true, full: true }; return _last; }
  fetching = true;
  let ops; let receivedAt;
  try {
    let r;
    try { r = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/onefs-ops?max=${free}&proto=${CHANGE_PROTO}`, config.agent.name), { headers: headers(), timeoutMs: 15_000, retries: 1 }); }
    catch (e) { const msg = `인출 실패 — ${String(e?.message || e).slice(0, 200)}`; _last = { at: Date.now(), ok: false, error: msg }; noteError(msg); if (_logChange('인출', msg)) console.warn(`[onefs-edge] ${msg}`); return null; }
    receivedAt = Date.now();
    if (!r.ok) {
      let reason = '';
      try { const b = await r.json(); reason = String(b?.reason || '').slice(0, 200); } catch { /* */ }
      const msg = `인출 HTTP ${r.status}${reason ? ` — ${reason}` : ''}`;
      _last = { at: Date.now(), ok: false, error: msg, status: r.status }; noteError(msg);
      if (_logChange('인출', msg)) console.warn(`[onefs-edge] ${msg}`);
      return null;
    }
    let body;
    try { body = await readJsonCapped(r, 1_048_576, '인출 응답'); } catch (e) {
      const msg = `인출 응답 형식 오류 — ${String(e?.message || e).slice(0, 120)}`;
      _last = { at: Date.now(), ok: false, error: msg }; noteError(msg);
      if (_logChange('인출', msg)) console.warn(`[onefs-edge] ${msg}`);
      return null;
    }
    ops = (Array.isArray(body?.ops) ? body.ops : []).filter((o) => o && typeof o.id === 'string' && typeof o.kind === 'string').slice(0, free);
    inflight += ops.length;
  } finally { fetching = false; }
  if (!ops.length) { _last = { at: Date.now(), ok: true, ops: 0 }; return _last; }
  let postErr = null;
  await Promise.all(ops.map(async (op) => {
    try {
      const res = await runOnefsEdgeOp(op, { receivedAt });
      op.secretArgs = null;
      console.log(`[onefs-edge] ${op.kind} ${String(op.args?.menu || '').slice(0, 20)}.${String(op.args?.action || op.args?.tab || '').slice(0, 40)} → ${String(op.deviceId).slice(0, 48)}: ${res.ok ? '성공' : `${res.notSent ? '보내지 않음' : '실패'}(${res.code}) — ${String(res.reason || '').slice(0, 160)}`}`);
      postErr = (await postResult(op.id, res)) || postErr;
    } finally { inflight -= 1; }
  }));
  _last = postErr ? { at: Date.now(), ok: false, ops: ops.length, error: postErr } : { at: Date.now(), ok: true, ops: ops.length };
  if (postErr) noteError(postErr);
  if (postErr && _logChange('회신', postErr)) console.warn(`[onefs-edge] ${postErr}`);
  return _last;
}

export function startOnefsOpWorker() {
  if (!config.agent.centralUrl) return;
  if (timer) return;
  timer = setInterval(() => runOnefsOpWorkerOnce().catch(() => {}), POLL_MS);
  timer.unref?.();
  console.log(`[onefs-edge] 대행 워커 시작(central=${config.agent.centralUrl}, poll=${POLL_MS}ms)`);
}

export function _resetOnefsOpWorkerForTest() { _last = null; _lastError = null; fetching = false; inflight = 0; }

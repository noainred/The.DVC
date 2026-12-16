/**
 * pwrotate/edgeOps.js — 법인 엣지 위임 큐(중앙 메모리). 틀은 bareos/edgeOps.js(v2.824)와 같다.
 *
 *   중앙 enqueue → 엣지 GET /api/central/pwrotate-ops(자기 몫 인출) → 엣지가 자기 법인 안에서 실행 → POST /api/central/pwrotate-result
 *
 * 되돌리면 안 되는 규칙
 *  · **비밀(기존 후보 값 · 새 값)은 인출 응답 한 번에만** 싣고 큐에서 곧바로 지운다. 인출 전 시한(SECRET_TTL_MS)이 지나면 작업째 닫는다(notSent).
 *    디스크 · 로그 · 상태 · 감사에 싣지 않는다. 그래서 **재시작하면 대기 중인 묶음은 사라진다**(보내지 않은 것으로 남는다).
 *  · 변경 묶음을 엣지가 가져간 뒤 회신이 없으면 **결과 모름(unknown)** 이다 — 다시 보내지 않는다(이중 변경 금지). 부른 쪽이 '변경 보냄' 으로 남긴다.
 *  · 회신은 그 작업의 대상 엣지에서 온 것만 받는다(인증된 agent). 결과 내용은 부른 쪽이 sanitize.js 로 정제한다.
 *  · 엣지 하나에 한 번에 한 묶음씩만 내준다(계정 잠금 · 부하) — 엣지 워커도 동시 1.
 */
import crypto from 'node:crypto';
import { batchBudgetMs } from './exec.js';

export const PICKUP_MS = 120_000;
export const SECRET_TTL_MS = 120_000;
export const MARGIN_MS = 60_000;
export const EDGE_KINDS = Object.freeze(['precheck', 'change', 'verify', 'ad']);
const AD_RESULT_MS = 240_000;
const MAX_PER_AGENT = 20;
const _jobs = new Map();
const lc = (v) => String(v ?? '').trim().toLowerCase();

/** 가져간 뒤 회신 시한. 엣지는 이보다 MARGIN_MS 일찍 손을 뗀다. */
export function resultMs(kind, n, concurrency) { return kind === 'ad' ? AD_RESULT_MS : batchBudgetMs(kind, n, concurrency) + MARGIN_MS; }

function finish(job, result) {
  if (job.done) return;
  job.done = true; clearTimeout(job.timer); job.secret = null; _jobs.delete(job.id);
  job.resolve(result);
}

/**
 * @param {string} agent 대상 엣지
 * @param {'precheck'|'change'|'verify'|'ad'} kind
 * @param {object} args 비밀이 아닌 인자(대상의 주소 · 고유 번호 등)
 * @param {object} secret 비밀 인자(인출 때 한 번 넘기고 지운다)
 * @returns {Promise<{ok:true, result:any}|{ok:false, notSent?:true, unknown?:true, reason:string}>}
 */
export function enqueueEdgeJob(agent, kind, args = {}, secret = null, { concurrency = 4 } = {}) {
  const a = String(agent || '').trim();
  if (!a || !EDGE_KINDS.includes(kind)) return Promise.resolve({ ok: false, notSent: true, reason: '담당 엣지가 없거나 모르는 작업입니다' });
  if ([..._jobs.values()].filter((j) => lc(j.agent) === lc(a)).length >= MAX_PER_AGENT) return Promise.resolve({ ok: false, notSent: true, reason: `법인 엣지 ‘${a}’ 의 대기 작업이 ${MAX_PER_AGENT}개를 넘었습니다 — 엣지가 가져가지 않고 있습니다` });
  return new Promise((resolve) => {
    const n = Array.isArray(args?.targets) ? args.targets.length : 1;
    const job = { id: crypto.randomBytes(12).toString('hex'), agent: a, kind, args, secret: secret && typeof secret === 'object' ? secret : null, status: 'queued', at: Date.now(), n, concurrency, resolve, done: false, timer: null };
    _jobs.set(job.id, job);
    job.timer = setTimeout(() => finish(job, { ok: false, notSent: true, reason: `법인 엣지 ‘${a}’ 가 ${Math.round(Math.min(PICKUP_MS, SECRET_TTL_MS) / 1000)}초 안에 요청을 가져가지 않았습니다 — 엣지가 꺼졌거나, 비밀번호 변경 워커가 없는 판(엣지 v2.915 미만)이거나, 엣지별 개별 토큰이 없습니다. 서버에는 아무것도 보내지 않았습니다.` }), Math.min(PICKUP_MS, SECRET_TTL_MS));
    job.timer.unref?.();
  });
}

/** 이 엣지 몫을 꺼낸다 — 한 번에 하나. 이미 가져가 돌리는 묶음이 있으면 주지 않는다. */
export function takeEdgeJobs(agentName) {
  const me = lc(agentName);
  if (!me) return [];
  const mine = [..._jobs.values()].filter((j) => lc(j.agent) === me);
  if (mine.some((j) => j.status === 'dispatched')) return [];
  const job = mine.filter((j) => j.status === 'queued').sort((x, y) => x.at - y.at)[0];
  if (!job) return [];
  job.status = 'dispatched'; clearTimeout(job.timer);
  const ms = resultMs(job.kind, job.n, job.concurrency);
  const mutating = job.kind === 'change';
  job.timer = setTimeout(() => finish(job, mutating
    ? { ok: false, unknown: true, reason: `법인 엣지 ‘${job.agent}’ 가 요청을 가져갔지만 ${Math.round(ms / 1000)}초 안에 결과를 보내지 않았습니다 — 바뀌었는지 알 수 없습니다(다시 보내지 않습니다 · 검증으로 확인하세요)` }
    : { ok: false, reason: `법인 엣지 ‘${job.agent}’ 가 요청을 가져갔지만 ${Math.round(ms / 1000)}초 안에 결과를 보내지 않았습니다` }), ms);
  job.timer.unref?.();
  const secret = job.secret; job.secret = null;   // 인출 응답 한 번에만
  return [{ id: job.id, kind: job.kind, args: job.args, ttlMs: ms - MARGIN_MS, concurrency: job.concurrency, ...(secret ? { secretArgs: secret } : {}) }];
}

/** 엣지 회신 — agent 가 그 작업의 대상 엣지여야 한다. 늦은 회신(이미 닫힘)은 반영하지 않는다(부른 쪽은 이미 '결과 모름' 으로 남겼다 — 검증이 확정한다). */
export function completeEdgeJob(id, agentName, result) {
  const job = _jobs.get(String(id ?? ''));
  if (!job) return { ok: true, stale: true };
  if (lc(job.agent) !== lc(agentName)) return { ok: false, status: 403, reason: '이 작업의 대상 엣지가 아닙니다.' };
  if (job.status !== 'dispatched') return { ok: false, status: 409, reason: '아직 인출되지 않은 작업입니다.' };
  finish(job, { ok: true, result });
  return { ok: true };
}

export function pendingView() { const now = Date.now(); return [..._jobs.values()].map((j) => ({ agent: j.agent, kind: j.kind, status: j.status, n: j.n, ageMs: now - j.at })); }
export function _resetForTest() { for (const j of _jobs.values()) clearTimeout(j.timer); _jobs.clear(); }
export function _peekForTest() { return [..._jobs.values()].map((j) => ({ id: j.id, agent: j.agent, kind: j.kind, status: j.status, hasSecret: !!j.secret })); }

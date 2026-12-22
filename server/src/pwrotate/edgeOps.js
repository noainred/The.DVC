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
 *  · **인출 대기 시한은 그 엣지가 쉬는 동안에만 흐른다**(v3.94): 엣지가 앞 묶음을 실행 중(dispatched)이면 뒤에 줄 선 묶음의 인출 대기 시한을 멈추고, 앞 묶음이
 *    끝나면(회신 · 회신 시한) 처음부터 다시 센다. 예전에는 넣은 때부터 120초라, 120초보다 오래 도는 묶음 뒤의 묶음이 '가져가지 않음' 으로 돌아왔다.
 *    그래도 보류에는 끝이 있다 — 넣은 때부터 HOLD_MAX_MS 가 지나면 무조건 닫는다(notSent · 비밀도 그때 지운다).
 *    산수(시험이 고정): SECRET_TTL_MS ≤ PICKUP_MS ≤ HOLD_MAX_MS · 기본 동시 실행의 가장 긴 묶음 회신 시한 + PICKUP_MS ≤ HOLD_MAX_MS.
 */
import crypto from 'node:crypto';
import { batchBudgetMs } from './exec.js';
import { sanitizeEdgeCredSync } from './sanitize.js';

export const PICKUP_MS = 120_000;
export const SECRET_TTL_MS = 120_000;
export const MARGIN_MS = 60_000;
export const EDGE_KINDS = Object.freeze(['precheck', 'change', 'verify', 'ad']);
/** 줄 선 묶음을 붙잡아 두는 절대 상한(넣은 때부터) — 앞 묶음이 아무리 길어도 이보다 오래 비밀을 메모리에 두지 않는다. */
export const HOLD_MAX_MS = 15 * 60_000;
const AD_RESULT_MS = 240_000;
const MAX_PER_AGENT = 20;
const _jobs = new Map();
const _credSync = new Map();   // agent(소문자) → 마지막 '엣지 등록부 갱신' 요약(정제된 수 · 사유 코드만 — 값 없음). 메모리 전용 · 화면 표시용
const CREDSYNC_KEEP = 200;
const lc = (v) => String(v ?? '').trim().toLowerCase();

/** 가져간 뒤 회신 시한. 엣지는 이보다 MARGIN_MS 일찍 손을 뗀다. */
export function resultMs(kind, n, concurrency) { return kind === 'ad' ? AD_RESULT_MS : batchBudgetMs(kind, n, concurrency) + MARGIN_MS; }

const mineOf = (agent) => [..._jobs.values()].filter((j) => lc(j.agent) === lc(agent));
const agentBusy = (agent) => mineOf(agent).some((j) => j.status === 'dispatched');
const idleMs = () => Math.min(PICKUP_MS, SECRET_TTL_MS);

/** 줄 선 묶음의 시한을 건다 — 엣지가 쉬고 있으면 인출 대기 시한(처음부터), 앞 묶음을 실행 중이면 절대 상한까지만. 어느 쪽이든 넣은 때 + HOLD_MAX_MS 를 넘지 않는다. */
function armQueued(job) {
  if (job.done || job.status !== 'queued') return;
  clearTimeout(job.timer);
  const hardLeft = job.at + HOLD_MAX_MS - Date.now();
  const busy = agentBusy(job.agent);
  const wait = Math.max(0, busy ? hardLeft : Math.min(idleMs(), hardLeft));
  const a = job.agent;
  job.timer = setTimeout(() => finish(job, busy || hardLeft <= idleMs()
    ? { ok: false, notSent: true, reason: `법인 엣지(‘${a}’)가 앞 묶음을 끝내지 못해 ${Math.round(HOLD_MAX_MS / 60_000)}분 안에 이 요청을 가져가지 못했습니다 — 서버에는 아무것도 보내지 않았습니다(다시 시작하면 이어서 합니다).` }
    : { ok: false, notSent: true, reason: `법인 엣지(‘${a}’)가 ${Math.round(idleMs() / 1000)}초 안에 요청을 가져가지 않았습니다 — 엣지가 꺼졌거나, 비밀번호 변경 워커가 없는 판(엣지 v3.92 미만)이거나, 엣지별 개별 토큰이 없습니다. 서버에는 아무것도 보내지 않았습니다.` }), wait);
  job.timer.unref?.();
}
const rearmQueued = (agent) => { for (const j of mineOf(agent)) armQueued(j); };

function finish(job, result) {
  if (job.done) return;
  const wasDispatched = job.status === 'dispatched';
  job.done = true; clearTimeout(job.timer); job.secret = null; _jobs.delete(job.id);
  if (wasDispatched) rearmQueued(job.agent);   // 앞 묶음이 끝났다 — 줄 선 묶음의 인출 대기 시한을 이제부터 센다
  job.resolve(result);
}

/**
 * @param {string} agent 대상 엣지
 * @param {'precheck'|'change'|'verify'|'ad'} kind
 * @param {object} args 비밀이 아닌 인자(대상의 주소 · 고유 번호 등)
 * @param {object} secret 비밀 인자(인출 때 한 번 넘기고 지운다)
 * @returns {Promise<{ok:true, result:any}|{ok:false, notSent?:true, unknown?:true, reason:string}>}
 */
export function enqueueEdgeJob(agent, kind, args = {}, secret = null, { concurrency = 4, tag = '', guard = null } = {}) {
  const a = String(agent || '').trim();
  if (!a || !EDGE_KINDS.includes(kind)) return Promise.resolve({ ok: false, notSent: true, reason: '담당 엣지가 없거나 모르는 작업입니다' });
  if ([..._jobs.values()].filter((j) => lc(j.agent) === lc(a)).length >= MAX_PER_AGENT) return Promise.resolve({ ok: false, notSent: true, reason: `법인 엣지 ‘${a}’ 의 대기 작업이 ${MAX_PER_AGENT}개를 넘었습니다 — 엣지가 가져가지 않고 있습니다` });
  return new Promise((resolve) => {
    const n = Array.isArray(args?.targets) ? args.targets.length : 1;
    const job = { id: crypto.randomBytes(12).toString('hex'), agent: a, kind, args, secret: secret && typeof secret === 'object' ? secret : null, status: 'queued', at: Date.now(), n, concurrency, resolve, done: false, timer: null, tag: String(tag || ''), guard: typeof guard === 'function' ? guard : null };
    _jobs.set(job.id, job);
    armQueued(job);
  });
}

/** 이 엣지 몫을 꺼낸다 — 한 번에 하나. 이미 가져가 돌리는 묶음이 있으면 주지 않는다. */
export function takeEdgeJobs(agentName) {
  const me = lc(agentName);
  if (!me) return [];
  const mine = [..._jobs.values()].filter((j) => lc(j.agent) === me);
  if (mine.some((j) => j.status === 'dispatched')) return [];
  // 인출 직전에 부른 쪽의 조건(멈춤 · 허용 시간 창)을 **다시** 본다(반증 v3.94-6) — 줄 선 묶음은 넣은 때의 판정으로 최대 HOLD_MAX_MS 뒤에 나갈 수 있었다.
  //   조건이 깨졌거나 판정이 던지면 보내지 않고 닫는다(서버에는 아무것도 가지 않았다 — 부른 쪽이 대기로 되돌린다).
  let job = null;
  for (const j of mine.filter((x) => x.status === 'queued').sort((x, y) => x.at - y.at)) {
    let why = null;
    if (j.guard) { try { why = j.guard(); } catch { why = '보내기 전 확인에 실패했습니다'; } }
    if (why) { finish(j, { ok: false, notSent: true, reason: `${String(why).slice(0, 200)} — 서버에는 아무것도 보내지 않았습니다.` }); continue; }
    job = j; break;
  }
  if (!job) return [];
  job.status = 'dispatched'; clearTimeout(job.timer);
  const ms = resultMs(job.kind, job.n, job.concurrency);
  const mutating = job.kind === 'change';
  job.timer = setTimeout(() => finish(job, mutating
    ? { ok: false, unknown: true, reason: `법인 엣지(‘${job.agent}’)가 요청을 가져갔지만 ${Math.round(ms / 1000)}초 안에 결과를 보내지 않았습니다 — 바뀌었는지 알 수 없습니다(다시 보내지 않습니다 · 검증으로 확인하세요)` }
    : { ok: false, reason: `법인 엣지(‘${job.agent}’)가 요청을 가져갔지만 ${Math.round(ms / 1000)}초 안에 결과를 보내지 않았습니다` }), ms);
  job.timer.unref?.();
  rearmQueued(job.agent);   // 이 엣지는 이제 실행 중 — 줄 선 묶음의 인출 대기 시한을 멈춘다(절대 상한만 남는다)
  const secret = job.secret; job.secret = null;   // 인출 응답 한 번에만
  return [{ id: job.id, kind: job.kind, args: job.args, ttlMs: ms - MARGIN_MS, concurrency: job.concurrency, ...(secret ? { secretArgs: secret } : {}) }];
}

/** 엣지 회신 — agent 가 그 작업의 대상 엣지여야 한다. 늦은 회신(이미 닫힘)은 반영하지 않는다(부른 쪽은 이미 '결과 모름' 으로 남겼다 — 검증이 확정한다). */
export function completeEdgeJob(id, agentName, result) {
  const job = _jobs.get(String(id ?? ''));
  if (!job) return { ok: true, stale: true };
  if (lc(job.agent) !== lc(agentName)) return { ok: false, status: 403, reason: '이 작업의 대상 엣지가 아닙니다.' };
  if (job.status !== 'dispatched') return { ok: false, status: 409, reason: '아직 인출되지 않은 작업입니다.' };
  // 엣지가 자기 등록부를 갱신한 요약(v3.94)은 여기서 정제한다 — 아는 칸 · 수 · 사유 코드만. 부른 쪽(runner)은 정제된 것만 본다.
  let clean = result;
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const cs = sanitizeEdgeCredSync(result.credsync);
    clean = { ...result }; delete clean.credsync;   // 엣지가 보낸 원문은 버린다 — 정제된 것만 싣는다(없으면 칸 자체가 없다)
    if (cs) clean.credsync = cs;
    if (cs) { const k = lc(job.agent); _credSync.delete(k); _credSync.set(k, { agent: job.agent, at: Date.now(), kind: job.kind, ...cs }); while (_credSync.size > CREDSYNC_KEEP) _credSync.delete(_credSync.keys().next().value); }
  }
  finish(job, { ok: true, result: clean });
  return { ok: true };
}

/** 아직 인출되지 않은(줄 선) 묶음을 표지(회차 id)로 거둔다 — 사람이 회차를 멈췄을 때. 이미 가져간 묶음은 건드리지 않는다(끝까지 받는다). @returns {number} 거둔 수 */
export function cancelQueuedEdgeJobs(tag, reason = '사람이 멈춰 보내지 않았습니다') {
  const t = String(tag || '');
  if (!t) return 0;
  let n = 0;
  for (const j of [..._jobs.values()]) if (j.tag === t && j.status === 'queued' && !j.done) { finish(j, { ok: false, notSent: true, reason: `${reason} — 서버에는 아무것도 보내지 않았습니다.` }); n += 1; }
  return n;
}

/** 엣지별 마지막 '엣지 등록부 갱신' 요약(화면 · 상태용 — 값 없음). */
export function edgeCredSyncView() { return [..._credSync.values()].map((v) => ({ ...v, reasons: { ...v.reasons } })); }

export function pendingView() { const now = Date.now(); return [..._jobs.values()].map((j) => ({ agent: j.agent, kind: j.kind, status: j.status, n: j.n, ageMs: now - j.at })); }
export function _resetForTest() { for (const j of _jobs.values()) clearTimeout(j.timer); _jobs.clear(); _credSync.clear(); }
export function _peekForTest() { return [..._jobs.values()].map((j) => ({ id: j.id, agent: j.agent, kind: j.kind, status: j.status, hasSecret: !!j.secret })); }

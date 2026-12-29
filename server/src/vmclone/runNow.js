/**
 * vmclone/runNow.js — VM 복제 잡 '지금 실행' 의 판정과 실행 하나. 화면(routes/api/vmClone.js)과 연동 키 승인(publicapi/actionRun.js)이 같이 쓴다.
 * 범위 판정은 호출부가 먼저 한다(bareos/runNow.js 와 같은 까닭).
 */
import { logAudit } from '../audit.js';
import { isDelegatedJob } from './store.js';
import { enqueueRun, runnerStatus } from './runner.js';
import { targetsNow, dispatchVmOp } from './opDispatch.js';
import { pendingOpFor, edgeStateOf } from './dispatch.js';

/** 엣지 보고가 이보다 오래되면 '돌고 있다' 로 읽지 않는다 — 꺼진 엣지의 마지막 보고가 실행을 영영 막지 않게(보고 주기 기본 30초). */
const EDGE_FRESH_MS = 3 * 60_000;
const execTarget = (job) => (isDelegatedJob(job) ? null : targetsNow().targets.get(String(job.vcenterId)) || null);

/** 지금 실행할 수 없는 사유(없으면 null) — 큐 · 엣지 상태까지 본다. 실행 자체는 큐가 한 번 더 막는다. */
export function cloneRunBlock(job) {
  // v2.767(R2-B3-9): 꺼진 잡은 runner 가 실행하지 않고 바로 끝낸다 — 큐 등록(202)이라고 답하지 않는다.
  if (!job.enabled) return { key: 'disabled', status: 409, body: { ok: false, reason: '꺼진 잡은 실행하지 않습니다 — 잡을 켠 뒤 실행하세요.' } };
  const tg = execTarget(job);
  const why = tg && tg.where !== 'local' ? edgeBusy(job.id, { pending: pendingOpFor(job.id, 'run'), state: edgeStateOf(tg.agent) }) : localBusy(job.id, runnerStatus());
  return why ? { key: 'running', status: 409, body: { ok: false, reason: why } } : null;
}
/**
 * 담당 엣지가 이 잡을 이미 받았거나 돌리는 중인가(순수) — 문구 또는 ''.
 *   엣지의 **실행기 상태**(runner)로 본다 — 잡마다의 running 은 재시작 뒤 '정리 대기' 로 남은 기록에도 참이라, 그것을 보면 돌지 않는 잡의 '지금 실행' 이 몇 시간 막힌다.
 */
export function edgeBusy(jobId, { pending, state }, now = Date.now()) {
  if (pending) return '이미 담당 엣지로 보낸 실행이 있습니다.';
  return state && now - state.at < EDGE_FRESH_MS && localBusy(jobId, state.runner) ? '담당 엣지가 이 잡을 실행하는 중입니다.' : '';
}
/**
 * 이 잡의 백업이 지금 도는가 — true · false · **null(모름)**. 공개 API 의 잡 목록이 쓴다(cloneRunBlock 과 같은 재료 · 같은 판정).
 *   실행 차단(cloneRunBlock)은 엣지 보고가 오래되면 '막지 않는다' 지만, 목록에서 그것은 '돌지 않는다' 가 아니라 모르는 것이다.
 * @param {Map} [targets]  실행 위치 표 — 여러 잡을 볼 때 한 번만 만들어 넘긴다
 */
export function cloneRunning(job, targets = targetsNow().targets, now = Date.now()) {
  const tg = isDelegatedJob(job) ? { where: 'local' } : targets.get(String(job.vcenterId));
  if (!tg) return null;
  if (tg.where === 'local') return !!localBusy(job.id, runnerStatus());
  const state = tg.where === 'edge' ? edgeStateOf(tg.agent) : null;
  if (edgeBusy(job.id, { pending: pendingOpFor(job.id, 'run'), state }, now)) return true;
  return state && now - state.at < EDGE_FRESH_MS ? false : null;
}
/** 이 포탈의 실행기에서 이 잡의 **백업**이 도는가(순수) — 복원 · 삭제가 도는 것은 막지 않는다(큐가 뒤에 세운다 — enqueueRun 과 같은 판정). */
export const localBusy = (jobId, st) => ((st?.running?.jobId === jobId && st.running.kind === 'backup') || (st?.queued || []).includes(jobId) ? '이미 실행/대기 중' : '');

/**
 * 실행을 넣는다(엣지 위임이면 담당 엣지로 — 엣지가 다음 동기화(기본 30초)에 가져간다).
 * @param {{by?:string, via?:string, runId?:string}} opt  runId — 이력에 남길 실행 번호(엣지로 보내면 작업 id 가 번호다 — body.opId)
 * @returns {{status:number, body:object}}
 */
export function startCloneNow(job, { by = '', via = '', runId = '' } = {}) {
  const note = (d) => (via ? `${d} · ${via}` : d);
  const no = cloneRunBlock(job);
  if (no) return { status: no.status, body: no.body };
  const tg = execTarget(job);
  if (tg && tg.where !== 'local') {
    const r = dispatchVmOp({ kind: 'run', job, vcenterId: job.vcenterId, by });
    if (r.issue) return { status: 409, body: { ok: false, reason: r.issue } };
    logAudit({ user: by || undefined, action: 'VM 복제 수동 실행', target: `${job.vcenterId}/${job.vmName}`, detail: note(`담당 엣지 ${r.op.agent} 로 보냄`) });
    return { status: 202, body: { ok: true, where: 'edge', agent: r.op.agent, opId: r.op.id } };
  }
  const r = enqueueRun(job.id, 'manual', { runId });
  logAudit({ user: by || undefined, action: 'VM 복제 수동 실행', target: job.id, detail: note(r.queued ? '큐 등록' : r.reason) });
  return { status: r.queued ? 202 : 409, body: { ok: r.queued, reason: r.reason } };
}

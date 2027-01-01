/**
 * vmclone/jobState.js — 한 vCenter 의 VM 별 포탈 복제 잡과 그 '마지막 실행'(v2.803 — 백업 현황 › Detail 의 'Clone' 칸).
 *
 * 마지막 실행의 진실은 **실행하는 노드**다: 중앙 직접 수집 vCenter 는 이 노드의 잡 기록(job.lastRun), 엣지에 위임한(site) vCenter 는
 *   그 엣지가 올린 보고(dispatch.edgeStateOf — 아래 mergeJobView 와 같은 규칙). 엣지가 아직 보고하지 않았거나
 *   담당 엣지가 불일치·미확정이면 '모름'(lastRun undefined) — 이 노드의 낡은 기록으로 채우지 않는다.
 * 잡 파일을 못 읽었으면 null(모름 — 빈 맵으로 '잡 없음' 을 지어내지 않는다).
 */
import { loadVcenterConfig } from '../config.js';
import { getDataSource } from '../runtime-settings.js';
import { listInventory } from '../central/inventory.js';
import { execTargetOf, edgeStateOf } from './dispatch.js';
import { jobsByVm } from './store.js';

/** @returns {Map<string, {job:object, lastRun:object|null|undefined}>|null} */
export function cloneStateByVm(vcenterId) {
  const jobs = jobsByVm(vcenterId);
  if (!jobs) return null;
  let mock = false;
  try { mock = getDataSource() === 'mock'; } catch { mock = false; }
  let tg = { where: 'local' };
  if (!mock && jobs.size) {
    let vc; let observed = '';
    try { vc = (loadVcenterConfig().vcenters || []).find((v) => String(v?.id) === String(vcenterId)); } catch { vc = undefined; }
    try { observed = (listInventory() || []).find((e) => String(e?.vcenterId) === String(vcenterId))?.agent || ''; } catch { observed = ''; }
    tg = execTargetOf(vc, observed, { mock: false });
  }
  const edge = tg.where === 'edge' ? edgeStateOf(tg.agent) : null;
  const out = new Map();
  for (const [vmId, job] of jobs) {
    let lastRun;   // undefined = 모름
    if (tg.where === 'local') lastRun = job.lastRun || null;
    else if (tg.where === 'edge') { const st = edge?.jobs?.get?.(job.id); if (st) lastRun = st.lastRun || null; }
    out.set(vmId, { job, lastRun });
  }
  return out;
}

/** 잡 + 실행 위치 → 보여 줄 잡 — VM 백업 센터 화면과 공개 API 잡 목록이 같이 쓴다(엣지 위임 잡은 엣지가 보고한 실행 상태를 싣는다 — 중앙 정의에는 실행 상태가 없다). */
export function mergeJobView(job, target, edge) {
  const tg = target || { where: 'none', reason: '이 vCenter 의 등록 정보를 찾을 수 없습니다' };
  if (tg.where === 'local') return { ...job, history: job.history || [], exec: { where: 'local' } };
  const st = tg.where === 'edge' ? edge?.jobs?.get?.(job.id) : null;
  const run = edge?.runner?.running;
  return {
    ...job,
    lastRun: st?.lastRun || null, history: st?.history || [], clones: st?.clones || [],
    ...(st?.running ? { running: { at: 0 } } : {}),
    ...(st?.verifying ? { verifying: { at: 0 } } : {}),
    exec: {
      where: tg.where, agent: tg.agent || '', ...(tg.reason ? { reason: tg.reason } : {}),
      reportedAt: edge?.at || null, reported: !!st, ...(st?.problem ? { problem: st.problem } : {}),
      ...(run && run.jobId === job.id ? { runningPhase: run.phase, runningKind: run.kind, runningSince: run.startedAt } : {}),
    },
  };
}

/** 엣지가 적은 실행 시각을 보고 수신 시각으로 자른다(시계가 앞선 엣지가 '최근 성공' 을 미래로 만들지 않게) — 화면의 RPO 판정과 공개 API 잡 목록이 같이 쓴다. */
export function clampRunTimes(v, reportedAt) {
  const recvAt = Number(reportedAt) || 0;
  const clamp = (r) => (r && recvAt ? { ...r, at: Math.min(Number(r.at) || 0, recvAt) } : r);
  return { ...v, history: (v.history || []).map(clamp), lastRun: clamp(v.lastRun) };
}

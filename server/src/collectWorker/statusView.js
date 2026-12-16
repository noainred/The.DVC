/**
 * collectWorker/statusView.js — 수집 작업자 화면(설정 › 수집 작업자)의 조회 본문을 만든다(순수 — 재료를 인자로 받는다).
 *
 * 원칙(화면 규약): 못 읽은 값은 null(0 이 아니다) · 늦은 값은 '오래됨' 으로(정상에 넣지 않는다) · 주기 · 상한 숫자는 여기서 실어 보낸다(화면에 박지 않는다).
 * 싣지 않는 것: vCenter 주소 · 계정 · 설정 폴더 경로. 이름과 id 는 싣는다(이 조회는 관리자 · 전체 범위 전용 — 라우트가 막는다).
 */
import { autoVcWorkerCount, workerNames, planAssignment } from './assign.js';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const isEligible = (vc) => vc.enabled !== false && !vc.maintenance && vc.collectMode !== 'site';

/** vCenter 한 줄의 넘김 단계. */
export function phaseOf(vc, a) {
  if (vc.enabled === false) return 'disabled';
  if (vc.maintenance) return 'maintenance';
  if (vc.collectMode === 'site') return 'site';          // 법인 엣지가 수집 — 그대로 둔다
  if (!a) return 'portal';                                // 꺼짐 · 배정 없음 — 포탈이 직접
  if (a.kept) return 'kept';                              // 확인 실패 — 포탈에 둠(사유)
  if (!a.confirmedAt) return a.via === 'portal' && a.fallbackAt ? 'fallback' : 'probation';   // 확인 중(넘기는 중)
  if (a.via === 'portal' && a.fallbackAt) return 'fallback';   // 작업자 멈춤 — 포탈이 되가져옴
  return 'worker';
}

/**
 * @param {object} o
 * @param {object} o.status      vcenterWorkerStatus() 의 반환
 * @param {Array<object>} o.registry  vCenter 등록부(자격증명 포함 — 여기서 아는 칸만 꺼낸다)
 * @param {object|null} o.snapshot    store 스냅샷({vcenters, hosts, vms})
 * @param {{intervalMs?:number, probationMs?:number, heapMb?:number, memAvailable?:number|null, memTotal?:number|null, portalRss?:number|null, portalCpu?:object|null, countMax?:number, minCores?:number, now?:number}} o.env
 */
export function buildVcenterWorkerView({ status, registry = [], snapshot = null, env = {} }) {
  const now = env.now ?? Date.now();
  const st = status || {};
  const assignOf = new Map((st.assign || []).map((a) => [a.id, a]));
  const vmsBy = new Map(); const hostsBy = new Map();
  for (const v of snapshot?.vms || []) if (v?.vcenterId != null) vmsBy.set(v.vcenterId, (vmsBy.get(v.vcenterId) || 0) + 1);
  for (const h of snapshot?.hosts || []) if (h?.vcenterId != null) hostsBy.set(h.vcenterId, (hostsBy.get(h.vcenterId) || 0) + 1);
  const snapOf = new Map((snapshot?.vcenters || []).filter((x) => x && typeof x === 'object').map((x) => [x.id, x]));
  const haveSnap = !!snapshot;

  const targets = (Array.isArray(registry) ? registry : []).filter((vc) => vc && typeof vc.id === 'string' && vc.id).map((vc) => {
    const a = st.enabled ? assignOf.get(vc.id) || null : null;
    const sv = snapOf.get(vc.id) || null;
    const phase = phaseOf(vc, a);
    return {
      id: vc.id, name: String(vc.name || vc.id).slice(0, 200),
      place: [vc.location?.city, vc.location?.country].filter((x) => typeof x === 'string' && x).join(' · ').slice(0, 120) || null,
      // 수량은 스냅샷에서 센다 — 스냅샷이 아직 없거나 그 vCenter 가 한 번도 수집되지 않았으면 모름(null).
      vms: haveSnap && sv && sv.status !== 'pending' ? vmsBy.get(vc.id) || 0 : null,
      hosts: haveSnap && sv && sv.status !== 'pending' ? hostsBy.get(vc.id) || 0 : null,
      phase, worker: a?.worker || null, pinned: a?.pinned === true,
      lastOkAt: num(a?.lastOkAt), lastMs: num(a?.lastMs), lastError: a?.lastError || null, lastErrorAt: num(a?.lastErrorAt),
      tries: num(a?.tries), firstTryAt: num(a?.firstTryAt), confirmedAt: num(a?.confirmedAt),
      ...(a?.kept ? { keptReason: String(a.keptReason || '').slice(0, 400), keptAt: num(a.keptAt) } : {}),
      ...(a?.fallbackAt ? { fallbackAt: num(a.fallbackAt), fallbackReason: String(a.fallbackReason || '').slice(0, 300) } : {}),
      // 화면의 '상태' 칸: 스냅샷의 연결 상태와 '오래됨'(작업자 · 포탈 어느 쪽이 수집했든 같은 판정 — store 가 정한다).
      status: sv?.status || null, stale: sv?.stale === true, authStopped: !!sv?.authStopped,
    };
  });

  const eligible = targets.filter((t) => t.phase !== 'disabled' && t.phase !== 'maintenance' && t.phase !== 'site');
  const cores = num(st.cores);
  const minCores = env.minCores ?? 4;
  const autoCount = cores == null ? 0 : autoVcWorkerCount(cores, eligible.length);
  const heapBytes = (env.heapMb ?? 1024) * 1048576;
  // 켤 수 없는 사유(화면의 '켤 수 없음' — 서버가 같은 판정으로 저장도 거절한다).
  let cannot = null;
  if (st.locked) cannot = { code: 'locked', reason: env.lockedReason || '수집 작업자는 이 판에서 아직 열리지 않았습니다.' };
  else if (env.registryUnread) cannot = { code: 'registry', reason: 'vCenter 등록부를 읽지 못했습니다 — 등록된 vCenter 가 없는 것이 아니라 목록을 모르는 상태입니다(파일 권한 · 디스크 확인).' };
  else if (cores != null && cores < minCores) cannot = { code: 'cores', reason: `이 서버는 코어가 ${cores}개입니다. 작업자를 띄우면 포탈과 코어를 다투게 되어 켤 수 없습니다(코어 ${minCores}개부터).` };
  else if (!eligible.length) cannot = { code: 'no-targets', reason: '이 포탈이 직접 수집하는 vCenter 가 없습니다(전부 법인 엣지 위임 · 점검 중 · 사용 안 함).' };
  else if (env.memAvailable != null && env.memAvailable < heapBytes) cannot = { code: 'memory', reason: `쓸 수 있는 메모리가 작업자 1개분(약 ${Math.round(heapBytes / 1073741824 * 10) / 10} GB)보다 적어 켤 수 없습니다.` };

  // 작업자 줄 — 담당 vCenter 의 VM 합 · 가장 최근 수집 · 가장 오래 걸린 한 주기.
  const byWorker = new Map();
  for (const t of targets) {
    if (!t.worker || t.phase === 'site') continue;
    const w = byWorker.get(t.worker) || { vcenters: 0, vms: 0, vmsUnknown: 0, lastOkAt: null, maxMs: null, confirmed: 0, kept: 0 };
    w.vcenters += 1;
    if (t.vms == null) w.vmsUnknown += 1; else w.vms += t.vms;
    if (t.phase === 'worker') { w.confirmed += 1; if (t.lastOkAt != null && (w.lastOkAt == null || t.lastOkAt > w.lastOkAt)) w.lastOkAt = t.lastOkAt; if (t.lastMs != null && (w.maxMs == null || t.lastMs > w.maxMs)) w.maxMs = t.lastMs; }
    if (t.phase === 'kept') w.kept += 1;
    byWorker.set(t.worker, w);
  }
  const workers = (st.workers || []).map((w) => {
    const g = byWorker.get(w.name) || { vcenters: 0, vms: 0, vmsUnknown: 0, lastOkAt: null, maxMs: null, confirmed: 0, kept: 0 };
    return {
      name: w.name, state: w.state, pid: w.pid ?? null, cpuPct: num(w.cpuPct), rss: num(w.rss), heapUsed: num(w.heapUsed),
      starts: num(w.starts), restarts: num(w.restarts), lastStartAt: num(w.lastStartAt), readyAt: num(w.readyAt),
      lastExit: w.lastExit ? { at: num(w.lastExit.at), code: w.lastExit.code ?? null, signal: w.lastExit.signal ?? null, ranMs: num(w.lastExit.ranMs) } : null,
      haltedAt: num(w.haltedAt), haltReason: w.haltReason || null, inflight: num(w.inflight), pongAgeMs: num(w.pongAgeMs),
      asks: num(w.asks), talkDropped: num(w.talkDropped),
      vcenters: g.vcenters, confirmed: g.confirmed, kept: g.kept,
      vms: g.vmsUnknown === g.vcenters && g.vcenters > 0 ? null : g.vms, vmsPartial: g.vmsUnknown > 0 && g.vmsUnknown < g.vcenters,
      lastOkAt: g.lastOkAt, maxMs: g.maxMs,
    };
  });

  // 꺼져 있을 때의 '켜면 이렇게 나눕니다'(자동 계산 미리 보기 — 켠 뒤의 실제 배정과 같은 함수).
  let plan = null;
  if (!st.enabled && !cannot && autoCount > 0) {
    const cfgCount = st.configured?.count > 0 ? Math.min(st.configured.count, eligible.length) : autoCount;
    const names = workerNames('vc', cfgCount);
    const weight = new Map(eligible.map((t) => [t.id, t.vms ?? 1]));
    const m = planAssignment({ ids: eligible.map((t) => t.id), weightOf: (id) => weight.get(id) || 1, workers: names, pins: st.configured?.pins || {} });
    plan = names.map((n) => {
      const mine = eligible.filter((t) => m.get(t.id) === n);
      const known = mine.filter((t) => t.vms != null);
      const big = [...known].sort((a, b) => b.vms - a.vms)[0] || mine[0] || null;
      return { worker: n, vcenters: mine.length, vms: known.length ? known.reduce((s, t) => s + t.vms, 0) : null, vmsPartial: known.length > 0 && known.length < mine.length, biggest: big ? big.name : null };
    });
  }

  const sumOrNull = (xs) => { const ys = xs.filter((x) => x != null); return ys.length ? ys.reduce((s, x) => s + x, 0) : null; };
  const handed = targets.filter((t) => t.phase === 'worker').length;
  const assigned = targets.filter((t) => ['worker', 'probation', 'kept', 'fallback'].includes(t.phase)).length;
  const okTimes = targets.filter((t) => t.phase === 'worker' && t.lastOkAt != null).map((t) => t.lastOkAt);
  return {
    configured: { enabled: st.configured?.enabled === true, count: num(st.configured?.count) ?? 0, pins: Object.keys(st.configured?.pins || {}).length },
    enabled: st.enabled === true, reason: st.reason || null, changedAt: num(st.changedAt),
    cores, minCores, autoCount, countMax: env.countMax ?? 16, cannot, locked: st.locked === true, registryUnread: env.registryUnread === true,
    intervalMs: num(env.intervalMs), probationMs: num(env.probationMs), heapMb: env.heapMb ?? 1024,
    workers, targets, plan,
    summary: {
      targets: targets.length, eligible: eligible.length, site: targets.filter((t) => t.phase === 'site').length,
      assigned, handed, probation: targets.filter((t) => t.phase === 'probation').length, kept: targets.filter((t) => t.phase === 'kept').length,
      fallback: targets.filter((t) => t.phase === 'fallback').length,
      vms: sumOrNull(eligible.map((t) => t.vms)), vmsPartial: eligible.some((t) => t.vms == null) && eligible.some((t) => t.vms != null),
      hosts: sumOrNull(eligible.map((t) => t.hosts)),
      // 가장 오래된 수집(넘긴 것 가운데) — 한 번도 못 받은 것이 있으면 따로 센다(0초로 치지 않는다).
      oldestOkAt: okTimes.length ? Math.min(...okTimes) : null, neverOk: targets.filter((t) => t.phase === 'worker' && t.lastOkAt == null).length,
      late: num(env.intervalMs) ? targets.filter((t) => t.phase === 'worker' && t.lastOkAt != null && now - t.lastOkAt > env.intervalMs * 3).length : null,
      workerCpuPct: sumOrNull(workers.map((w) => w.cpuPct)), workerRss: sumOrNull(workers.map((w) => w.rss)),
      workersReady: workers.filter((w) => w.state === 'ready').length, workersHalted: workers.filter((w) => w.state === 'halted').length,
      workersDown: workers.filter((w) => w.state !== 'ready' && w.state !== 'halted').length,
    },
    portal: { cpu: env.portalCpu || null, rss: num(env.portalRss), memTotal: num(env.memTotal), memAvailable: num(env.memAvailable) },
    at: now,
  };
}

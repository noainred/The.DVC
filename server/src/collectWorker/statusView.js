/**
 * collectWorker/statusView.js — 수집 작업자 화면(설정 › 수집 작업자)의 조회 본문을 만든다(순수 — 재료를 인자로 받는다).
 *
 * 원칙(화면 규약): 못 읽은 값은 null(0 이 아니다) · 늦은 값은 '오래됨' 으로(정상에 넣지 않는다) · 주기 · 상한 숫자는 여기서 실어 보낸다(화면에 박지 않는다).
 * 싣지 않는 것: vCenter 주소 · 계정 · 설정 폴더 경로. 이름과 id 는 싣는다(이 조회는 관리자 · 전체 범위 전용 — 라우트가 막는다).
 * ⚠ 정정(점검 S-I3): '주소를 싣지 않는다' 는 **칸으로** 싣지 않는다는 뜻이다 — 오류 글(lastError · keptReason · fallbackReason · error · hint)에는 접속처(host:port)와
 *   인증서 지문이 들어 있을 수 있다(연결 실패 · 장비 신원 거부의 안내문 그대로). 그래서 이 조회는 관리자 · 전체 범위에만 열려 있고 데모 계정에는 막혀 있다(auth/demoGuest.js).
 */
import { autoVcWorkerCount, maxVcWorkerCount, workerNames, planAssignment, MIN_CORES } from './assign.js';
import { redactLogLine } from '../edgelog/redact.js';   // 꼬리(작업자의 stderr 줄)는 로그 조회와 같은 가림을 거친다(재확인 보안 N1 — 같은 줄이 /admin/logs 에서는 가려지는데 여기서는 원문이었다)
export { MIN_CORES };

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/**
 * '오래됨' 의 문턱 — 그 vCenter 의 수집 주기의 몇 배 동안 새 값이 없으면 늦은 것으로 보는가. **판정은 여기 한 곳**이다(줄마다 `late` 를 실어 보낸다 —
 * 화면이 같은 곱을 따로 갖지 않는다: 예전에는 웹이 전역 주기 × 3 으로 따로 계산해, 주기를 길게 잡은 고지연 vCenter 가 정상인데 '오래됨' 으로 보였다).
 */
export const LATE_FACTOR = 3;
const text = (v, max) => (typeof v === 'string' && v ? v.slice(0, max) : null);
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
 * @param {{intervalMs?:number, probationMs?:number, heapMb?:number, memAvailable?:number|null, memTotal?:number|null, portalRss?:number|null, portalCpu?:object|null, portalCpuWindowMs?:number|null, countMax?:number, minCores?:number, now?:number}} o.env
 *   상한 숫자(countMax · heapMb)와 주기(intervalMs)는 **부르는 쪽이 넘긴다** — 여기에 기본값을 두지 않는다(값이 두 벌이 되어 어긋난다). 안 넘기면 null 이고 그 판정은 하지 않는다.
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
    // 이 vCenter 의 수집 주기 — 등록부에 따로 정했으면 그것(고지연 vCenter 는 길게 잡는다 · store.refresh 와 같은 규칙), 아니면 전역 주기.
    const pollSec = num(vc.pollIntervalSec);
    const intervalMs = pollSec != null && pollSec > 0 ? pollSec * 1000 : num(env.intervalMs);
    const lastOkAt = num(a?.lastOkAt);
    // 수량을 아는가 — 스냅샷에 이 vCenter 의 줄이 실려 있을 때만(연결됨 · 마지막 정상값을 이월 중 · 실제로 세어진 줄이 있음).
    //   한 번도 연결하지 못한 vCenter(unreachable 인데 이월한 값도 없음)는 줄이 0 개인 것이 아니라 **모르는** 것이다 — 0 으로 세지 않는다.
    const counted = vmsBy.has(vc.id) || hostsBy.has(vc.id);
    const known = haveSnap && !!sv && sv.status !== 'pending' && sv.status !== 'disabled' && (sv.status === 'connected' || sv.stale === true || counted);
    return {
      id: vc.id, name: String(vc.name || vc.id).slice(0, 200),
      place: [vc.location?.city, vc.location?.country].filter((x) => typeof x === 'string' && x).join(' · ').slice(0, 120) || null,
      // 수량은 스냅샷에서 센다 — 스냅샷이 아직 없거나 그 vCenter 의 줄이 실려 있지 않으면 모름(null).
      vms: known ? vmsBy.get(vc.id) || 0 : null,
      hosts: known ? hostsBy.get(vc.id) || 0 : null,
      phase, worker: a?.worker || null, pinned: a?.pinned === true,
      // 설정에 적힌 고정(다음 맞추기 전에는 지금의 담당과 다를 수 있다 — 화면이 '다음 주기에 옮깁니다' 로 말한다). 꺼져 있으면 싣지 않는다.
      pin: typeof a?.pin === 'string' ? a.pin : null,
      lastOkAt, lastMs: num(a?.lastMs), lastError: a?.lastError || null, lastErrorAt: num(a?.lastErrorAt),
      // 늦었는가(작업자가 맡은 줄만) — 주기를 모르면 판정하지 않는다(null — 정상으로도 늦음으로도 넣지 않는다).
      intervalMs, late: phase === 'worker' && lastOkAt != null && intervalMs != null ? now - lastOkAt > intervalMs * LATE_FACTOR : null,
      tries: num(a?.tries), firstTryAt: num(a?.firstTryAt), confirmedAt: num(a?.confirmedAt),
      ...(a?.kept ? { keptReason: String(a.keptReason || '').slice(0, 400), keptAt: num(a.keptAt) } : {}),
      ...(a?.fallbackAt ? { fallbackAt: num(a.fallbackAt), fallbackReason: String(a.fallbackReason || '').slice(0, 300) } : {}),
      // 화면의 '상태' 칸: 스냅샷의 연결 상태와 '오래됨'(작업자 · 포탈 어느 쪽이 수집했든 같은 판정 — store 가 정한다).
      status: sv?.status || null, stale: sv?.stale === true, authStopped: !!sv?.authStopped,
      // 연결하지 못한 까닭(스냅샷이 실어 둔 것 — store 가 화면용으로 다듬은 글 · 확인 항목). 연결된 줄에는 싣지 않는다.
      ...(sv?.status === 'unreachable' ? { error: text(sv.error, 300), hint: text(sv.hint, 300) } : {}),
    };
  });

  const eligible = targets.filter((t) => t.phase !== 'disabled' && t.phase !== 'maintenance' && t.phase !== 'site');
  const cores = num(st.cores);
  const minCores = num(env.minCores) ?? MIN_CORES;
  // 코어 수를 모르면 자동 개수도 모른다(0 이 아니다 — 0 이면 화면이 '0개로 넘길까요' 를 묻는다).
  const autoCount = cores == null ? null : autoVcWorkerCount(cores, eligible.length);
  const heapMb = num(env.heapMb);
  const heapBytes = heapMb == null ? null : heapMb * 1048576;
  const countOf = (ph) => targets.filter((t) => t.phase === ph).length;
  // 켤 수 없는 사유(화면의 '켤 수 없음' — 서버가 같은 판정으로 저장도 거절한다).
  let cannot = null;
  if (st.locked) cannot = { code: 'locked', reason: env.lockedReason || '수집 작업자는 이 판에서 아직 열리지 않았습니다.' };
  else if (env.registryUnread) cannot = { code: 'registry', reason: 'vCenter 등록부를 읽지 못했습니다 — 등록된 vCenter 가 없는 것이 아니라 목록을 모르는 상태입니다(파일 권한 · 디스크 확인).' };
  else if (cores != null && minCores != null && cores < minCores) cannot = { code: 'cores', reason: `이 서버는 코어가 ${cores}개입니다. 작업자를 띄우면 포탈과 코어를 다투게 되어 켤 수 없습니다(코어 ${minCores}개부터).` };
  // 등록이 하나도 없는 것과 '있지만 이 포탈이 직접 수집하지 않는 것' 을 가른다(앞의 경우에 '전부 위임 …' 이라 말하지 않는다) — 까닭은 센 수로 말한다.
  else if (!targets.length) cannot = { code: 'no-targets', reason: '등록된 vCenter 가 없습니다.' };
  else if (!eligible.length) cannot = { code: 'no-targets', reason: `이 포탈이 직접 수집하는 vCenter 가 없습니다(등록 ${targets.length}곳 — ${[['site', '법인 엣지 위임'], ['maintenance', '점검 중'], ['disabled', '사용 안 함']].map(([ph, label]) => [label, countOf(ph)]).filter(([, n]) => n > 0).map(([label, n]) => `${label} ${n}`).join(' · ')}).` };
  else if (env.memAvailable != null && heapBytes != null && env.memAvailable < heapBytes) cannot = { code: 'memory', reason: `쓸 수 있는 메모리가 작업자 1개분(약 ${Math.round(heapBytes / 1073741824 * 10) / 10} GB)보다 적어 켤 수 없습니다.` };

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
      // requested — 운영자의 끄기 · 포탈이 요청한 끝남(죽음이 아니다 — 화면이 '끝났습니다(종료 코드 0)' 로 말하지 않는다). error — 띄우기 자체가 실패한 까닭(spawn EAGAIN 등).
      lastExit: w.lastExit ? { at: num(w.lastExit.at), code: w.lastExit.code ?? null, signal: w.lastExit.signal ?? null, ranMs: num(w.lastExit.ranMs),
        ...(w.lastExit.requested === true ? { requested: true } : {}), ...(typeof w.lastExit.error === 'string' && w.lastExit.error ? { error: w.lastExit.error.slice(0, 200) } : {}) } : null,
      // 죽은 까닭의 실마리 — 멈췄을 때의 stderr 꼬리(멈춘 작업자만) · 지금 다시 띄우는 중이면 지금까지의 꼬리. 그 밖(정상)에는 싣지 않는다.
      tail: (w.state === 'halted' ? w.haltTail : w.state === 'backoff' || (w.state === 'starting' && (w.restarts ?? 0) > 0) ? w.tail : null)?.filter((l) => typeof l === 'string').slice(-20).map((l) => { try { return String(redactLogLine(l.slice(0, 300))); } catch { return '[가림 실패 — 줄을 싣지 않습니다]'; } }) || null,
      // 응답을 연달아 놓치는 중(걸린 작업자 — 감독이 끝내기 전): 화면이 '수집 중' 이라고만 하지 않게
      misses: num(w.misses),
      // 다시 띄우기를 기다리는 중이면 다음 시도 시각(감독이 알려 줄 때만 — 없으면 null 이고 화면은 그 말을 하지 않는다).
      nextStartAt: num(w.nextStartAt),
      // haltKind — 'version' 이면 포탈 재시작으로만 풀린다(화면이 '다시 시도' 단추를 달지 않는다)
      haltedAt: num(w.haltedAt), haltReason: w.haltReason || null, haltKind: w.state === 'halted' ? (w.haltKind === 'version' ? 'version' : 'deaths') : null, recentExits: num(w.recentExits), inflight: num(w.inflight), pongAgeMs: num(w.pongAgeMs),
      asks: num(w.asks), talkDropped: num(w.talkDropped), logDropped: num(w.logDropped),
      // 프로세스 수준 쓰기 금지(Node 권한 모델)가 걸렸는가 — false 면 쓰기 진입점의 거절만 동작한다(점검 S-I2: 조용히 빠지지 않게 화면이 말한다). 띄운 적이 없으면 null.
      permission: typeof w.permission === 'boolean' ? w.permission : null,
      vcenters: g.vcenters, confirmed: g.confirmed, kept: g.kept,
      vms: g.vmsUnknown === g.vcenters && g.vcenters > 0 ? null : g.vms, vmsPartial: g.vmsUnknown > 0 && g.vmsUnknown < g.vcenters,
      lastOkAt: g.lastOkAt, maxMs: g.maxMs,
    };
  });

  // 꺼져 있을 때의 '켜면 이렇게 나눕니다'(자동 계산 미리 보기 — 켠 뒤의 실제 배정과 같은 함수).
  let plan = null;
  if (!st.enabled && !cannot && autoCount > 0) {
    const cfgCount = st.configured?.count > 0 ? Math.min(st.configured.count, eligible.length, Math.max(1, maxVcWorkerCount(cores))) : autoCount;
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
  const judged = targets.filter((t) => t.late != null);
  // 작업자 상태를 셋으로 가른다: 처음 띄우는 중(다시 띄운 적 없음) · 다시 띄우는 중(끝난 뒤 대기 · 다시 뜨는 중) · 꺼짐. 꺼진 것을 '다시 띄우는 중' 에 넣지 않는다.
  const again = (w) => w.state === 'backoff' || (w.state === 'starting' && (w.restarts ?? 0) > 0);
  return {
    configured: { enabled: st.configured?.enabled === true, count: num(st.configured?.count) ?? 0, pins: Object.keys(st.configured?.pins || {}).length },
    enabled: st.enabled === true, reason: st.reason || null, changedAt: num(st.changedAt),
    // 저장은 됐고 다음 수집 주기가 아직 맞추지 않았다('on' · 'off') — 화면이 그동안 '켜는 중' · '끄는 중' 으로 말한다
    applying: st.applying === 'on' || st.applying === 'off' ? st.applying : null,
    // 끈 상태가 파일에 저장되지 않았다(재시작하면 다시 켜진다 — settings.js)
    unsaved: env.unsaved === true,
    // countMax — 손으로 정할 수 있는 작업자 수의 상한: 설정의 상한(env.countMax)과 코어에서 정한 상한(코어의 절반) 가운데 작은 쪽. 코어를 모르면 설정의 상한 그대로.
    cores, minCores, autoCount, countMax: num(env.countMax) == null ? null : (cores != null && maxVcWorkerCount(cores) > 0 ? Math.min(env.countMax, maxVcWorkerCount(cores)) : env.countMax), cannot, locked: st.locked === true, registryUnread: env.registryUnread === true,
    intervalMs: num(env.intervalMs), probationMs: num(env.probationMs), heapMb,
    workers, targets, plan,
    summary: {
      // 등록부를 못 읽었으면 수를 모른다(0 이 아니다 — 재점검 화면 6: 카드가 'vCenter 0' 이라 말했다)
      targets: env.registryUnread ? null : targets.length, eligible: env.registryUnread ? null : eligible.length, site: env.registryUnread ? null : targets.filter((t) => t.phase === 'site').length,
      assigned, handed, probation: targets.filter((t) => t.phase === 'probation').length, kept: targets.filter((t) => t.phase === 'kept').length,
      fallback: targets.filter((t) => t.phase === 'fallback').length,
      vms: sumOrNull(eligible.map((t) => t.vms)), vmsPartial: eligible.some((t) => t.vms == null) && eligible.some((t) => t.vms != null),
      hosts: sumOrNull(eligible.map((t) => t.hosts)),
      // 가장 오래된 수집(넘긴 것 가운데) — 한 번도 못 받은 것이 있으면 따로 센다(0초로 치지 않는다).
      oldestOkAt: okTimes.length ? Math.min(...okTimes) : null, neverOk: targets.filter((t) => t.phase === 'worker' && t.lastOkAt == null).length,
      late: judged.length ? judged.filter((t) => t.late === true).length : null,
      workerCpuPct: sumOrNull(workers.map((w) => w.cpuPct)), workerRss: sumOrNull(workers.map((w) => w.rss)),
      workersReady: workers.filter((w) => w.state === 'ready').length, workersHalted: workers.filter((w) => w.state === 'halted').length,
      workersDown: workers.filter(again).length,
      workersStarting: workers.filter((w) => w.state === 'starting' && !again(w)).length,
      workersStopped: workers.filter((w) => w.state === 'stopped').length,
      // 프로세스 수준 쓰기 금지가 빠진 작업자 수(0 이 정상 · 띄운 적이 없으면 세지 않는다)
      workersNoPermission: workers.filter((w) => w.permission === false).length,
    },
    // cpuWindowMs — 포탈 CPU 값이 몇 초 동안의 평균인가(측정 창 — perf/monitor 가 정한다 · 화면에 '30초' 를 박지 않는다).
    portal: { cpu: env.portalCpu || null, cpuWindowMs: num(env.portalCpuWindowMs), rss: num(env.portalRss), memTotal: num(env.memTotal), memAvailable: num(env.memAvailable) },
    at: now,
  };
}

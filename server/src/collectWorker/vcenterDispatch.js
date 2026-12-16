/**
 * collectWorker/vcenterDispatch.js — vCenter 수집을 작업자에게 맡기는 포탈 쪽(설계 docs/design/multi-process §4 · 1단계).
 *
 * store.refresh 는 예전 그대로 돈다(주기 판정 · 시한 · 인증 멈춤 · 마지막 정상값 유지 · 합치기) — 바뀌는 것은 'vCenter 하나를 수집하는 함수' 하나다:
 *   `collectWithDeadline(vc, 시한, collectVcenter)`. 꺼져 있으면 collectVcenter 는 예전 함수(collectFromVCenter)를 그대로 부른다.
 *
 * 지키는 것(되돌리지 말 것):
 *  - **같은 vCenter 를 둘이 수집하지 않는다.** 포탈이 직접 수집으로 되돌아가는 것은 작업자가 **끝난 것이 확정**일 때뿐이다(멈춤 halted · 꺼짐 stopped · 없음).
 *    다시 뜨는 중(not-ready)이거나 일을 끝내기 전에 죽으면(WORKER_GONE) 그 주기는 **실패**다 — store 가 마지막 정상값을 '오래됨' 으로 유지한다.
 *    끌 때는 작업자가 끝난 것을 기다린 뒤에(supervisor.stop) 직접 수집을 시작한다.
 *  - **적재는 포탈이 한다.** 작업자가 돌려준 vCenter 정보는 '이 포탈이 직접 읽은 것' 으로 넣고(vcinfo putLocalFromWorker), 구성 캐시 상태 줄은 sideRows 에 둔다.
 *    작업자가 맡은 vCenter 의 포탈 쪽 구성 캐시는 비운다(포탈의 낡은 줄이 작업자의 줄을 가리지 않게 · 메모리).
 *  - 배정은 되도록 그대로 둔다(작업자가 쌓아 둔 구성 캐시가 버려지지 않게) — 새 vCenter 만 가벼운 작업자에 붙인다. '다시 배정' 은 사람이 누른다.
 *  - **넘기기는 확인한 뒤에 굳힌다**(설계 N6 — 시안 '넘기는 중'): vCenter 마다 작업자의 **첫 수집이 성공한 것을 본 뒤에** '넘김' 으로 친다. 그 전(확인 중)에
 *    작업자의 수집이 실패하면 그 주기는 **포탈이 직접 수집**한다 — 작업자 경로가 이 현장에서 안 되는 경우(작업자에서만 나는 결함 · 환경 차이)에 켜는 순간
 *    전 vCenter 가 '오래됨' 이 되지 않게. PROBATION_MS(3분) 안에 한 번도 성공하지 못하면 그 vCenter 는 **넘기지 않고 포탈에 둔다**(사유를 보인다 · '다시 배정' 이 다시 시도).
 *    되받지 않는 실패: 인증 실패(같은 자격증명으로 한 번 더 시도하면 계정이 잠긴다) · 장비 신원 거부(판정이 포탈 것 — 결과가 같다) · 시한 · 중단(이미 시한을 썼다).
 *    확인된 뒤의 실패는 예전처럼 그 주기의 실패다(값은 '오래됨').
 */
import os from 'node:os';
import { supervisor } from './supervisor.js';
import { putWorkerRows } from './sideRows.js';
import { autoVcWorkerCount, workerNames, planAssignment } from './assign.js';
import { loadCollectWorkerSettings, collectWorkersUnlocked, COLLECT_WORKERS_LOCKED_REASON } from './settings.js';
import { collectFromVCenter, isVcAuthError } from '../vcenter/restClient.js';
import { isTlsPeerError } from '../security/tlsTrust.js';
import { putLocalFromWorker } from '../vcinfo/collect.js';
import { dropVcCollectCaches } from '../hostcfg/cache.js';

const PREFIX = 'vc';
/** 넘기는 중(확인 중)에 작업자의 첫 수집 성공을 기다리는 시간 — 넘으면 그 vCenter 는 포탈에 둔다. */
export const PROBATION_MS = 3 * 60_000;
const fresh = () => ({ enabled: false, reason: '', workers: [], assign: new Map(), known: new Map(), perVc: new Map(), rebalance: false, changedAt: null });
let st = fresh();
let deps = { sup: supervisor, direct: collectFromVCenter, settings: loadCollectWorkerSettings, cores: () => os.availableParallelism?.() ?? os.cpus().length, gpuForced: null, now: () => Date.now(), probationMs: PROBATION_MS, unlocked: collectWorkersUnlocked };
/** 시험용 — 감독 · 직접 수집 함수 · 설정 · 코어 수를 바꾼다. null 이면 원래대로(상태도 비운다). */
export function _setVcenterDispatchDepsForTest(over = null) {
  deps = over ? { ...deps, ...over } : { sup: supervisor, direct: collectFromVCenter, settings: loadCollectWorkerSettings, cores: () => os.availableParallelism?.() ?? os.cpus().length, gpuForced: null, now: () => Date.now(), probationMs: PROBATION_MS, unlocked: collectWorkersUnlocked };
  st = fresh();
}
const eligible = (vc) => vc && typeof vc.id === 'string' && vc.id && vc.enabled !== false && !vc.maintenance && vc.collectMode !== 'site';
const isDataShape = (d) => !!d && typeof d === 'object' && !!d.vcenter && typeof d.vcenter === 'object' && ['hosts', 'vms', 'datastores', 'networks', 'alarms'].every((k) => Array.isArray(d[k]));

async function stopAll() {
  const names = st.workers;
  st.enabled = false; st.workers = []; st.assign = new Map(); st.known = new Map(); st.perVc = new Map();   // 끄면 '확인됨' 도 지운다 — 다시 켜면 처음부터 확인한다
  await Promise.all(names.map((n) => deps.sup.stop(n)));   // 끝난 것을 확인한 뒤에 풀린다 — 이 뒤로는 포탈이 직접 수집해도 겹치지 않는다
}

/**
 * 등록부 · 설정에 맞춰 작업자와 배정을 맞춘다(매 수집 주기 — 바뀐 것이 없으면 하는 일이 없다). 꺼졌으면 작업자가 끝난 것을 기다린다.
 * @param {Array<object>} vcenters 등록부 전체 @param {{weightOf?:(id:string)=>number}} [o] @returns {Promise<{enabled:boolean, reason:string}>}
 */
export async function syncVcenterWorkers(vcenters, { weightOf = () => 1 } = {}) {
  const cfg = deps.settings()?.vcenter || { enabled: false, count: 0, pins: {} };
  const targets = (Array.isArray(vcenters) ? vcenters : []).filter(eligible);
  let reason = '';
  let count = 0;
  if (cfg.enabled && !deps.unlocked()) reason = COLLECT_WORKERS_LOCKED_REASON;   // 잠긴 판 — 파일을 손으로 켜 두어도 띄우지 않는다
  else if (!cfg.enabled) reason = deps.settings()?.readError ? '수집 작업자 설정을 읽지 못해 꺼진 것으로 봅니다(포탈이 직접 수집)' : '꺼짐';
  else {
    const auto = autoVcWorkerCount(deps.cores(), targets.length);
    // 코어가 모자라면(4개 미만 — 자동 계산이 0) 개수를 손으로 정했어도 띄우지 않는다: 작업자가 포탈과 코어를 다툰다(화면의 '켤 수 없음' 과 같은 판정).
    count = auto < 1 ? 0 : cfg.count > 0 ? Math.min(cfg.count, Math.max(1, targets.length)) : auto;
    if (!targets.length) reason = '수집할 vCenter 가 없습니다';
    else if (count < 1) reason = `이 서버의 코어(${deps.cores()}개)로는 작업자를 띄우지 않습니다(4개부터) — 포탈이 직접 수집합니다`;
  }
  if (reason) {
    if (st.enabled || st.workers.length) { await stopAll(); st.changedAt = deps.now(); }
    st.reason = reason;
    return { enabled: false, reason };
  }
  const names = workerNames(PREFIX, count);
  const gone = st.workers.filter((n) => !names.includes(n));
  if (gone.length) await Promise.all(gone.map((n) => deps.sup.stop(n)));
  for (const n of names) deps.sup.ensure(n);
  const assign = planAssignment({ ids: targets.map((v) => v.id), weightOf, workers: names, pins: cfg.pins, prev: st.assign, fresh: st.rebalance });
  if (st.rebalance) {
    // '다시 배정' — 포탈에 둔 vCenter(확인 실패)도 다시 시도한다. 이미 확인된 것은 그대로(작업자 프로세스는 서로 같다 — 경로는 이미 확인됐다).
    for (const [id, r] of st.perVc) if (r.kept) st.perVc.set(id, { worker: r.worker });
  }
  st.rebalance = false;
  const known = new Map(names.map((n) => [n, []]));
  for (const vc of targets) known.get(assign.get(vc.id)).push({ id: vc.id, host: vc.host });
  if (!st.enabled || names.length !== st.workers.length) st.changedAt = deps.now();
  st.enabled = true; st.reason = ''; st.workers = names; st.assign = assign; st.known = known;
  for (const id of [...st.perVc.keys()]) if (!assign.has(id)) st.perVc.delete(id);
  return { enabled: true, reason: '' };
}

/** 다음 맞추기에서 배정을 처음부터 다시 계산한다(화면의 '다시 배정'). */
export function requestVcenterRebalance() { st.rebalance = true; }
/** 멈춘(halted) vCenter 작업자를 다시 띄운다(화면의 '다시 시도') — 지금 쓰는 작업자 이름일 때만. */
export function resumeVcenterWorker(name) { return st.workers.includes(name) ? deps.sup.resume(name) === true : false; }

/**
 * vCenter 하나를 수집한다 — store 의 collectWithDeadline 에 끼우는 함수(collectFromVCenter 와 같은 약속: 결과 또는 오류).
 */
export async function collectVcenter(vc, { signal = null } = {}) {
  const name = st.enabled ? st.assign.get(vc?.id) : null;
  if (!name) return deps.direct(vc, { signal });
  const t0 = deps.now();
  const rec = st.perVc.get(vc.id) || {};
  // 확인에 실패해 포탈에 둔 vCenter — 작업자에 맡기지 않는다('다시 배정' 이 풀 때까지).
  if (rec.kept) {
    const data = await deps.direct(vc, { signal });
    st.perVc.set(vc.id, { ...rec, worker: name, lastOkAt: deps.now(), lastMs: deps.now() - t0, lastError: null, via: 'portal' });
    return data;
  }
  const confirmed = !!rec.confirmedAt;
  const firstTryAt = rec.firstTryAt ?? t0;
  try {
    const gpuForce = deps.gpuForced ? deps.gpuForced() === true : (await import('../vcenter/soapClient.js')).gpuUtilForced() === true;
    const out = await deps.sup.run(name, 'vcenter.collect', { vc, known: st.known.get(name) || [], gpuForce }, { signal });
    if (!isDataShape(out?.data)) throw Object.assign(new Error(`수집 작업자 ${name} 가 돌려준 결과의 모양이 다릅니다`), { code: 'WORKER_BAD_RESULT' });
    // 적재(포탈): vCenter 정보는 직접 읽은 것으로, 상태 줄은 보관소에. 이 vCenter 의 포탈 쪽 구성 캐시는 비운다(낡은 줄이 작업자의 줄을 가리지 않게).
    dropVcCollectCaches(vc.id);
    putLocalFromWorker(vc.id, out.side?.vcInfo);
    putWorkerRows(vc.id, out.side?.rows, name);
    st.perVc.set(vc.id, { worker: name, confirmedAt: rec.confirmedAt ?? deps.now(), firstTryAt, tries: (rec.tries || 0) + (confirmed ? 0 : 1), lastOkAt: deps.now(), lastMs: deps.now() - t0, lastError: null, via: 'worker', fallbackAt: rec.fallbackAt ?? null });
    return out.data;
  } catch (e) {
    // 작업자가 끝난 것이 확정(멈춤 · 꺼짐 · 없음)이면 포탈이 직접 수집한다 — 안전 복귀. 그 밖(다시 뜨는 중 · 일 도중 죽음 · 일의 오류)은 이 주기의 실패다.
    if (e?.code === 'WORKER_UNAVAILABLE' && (e.state === 'halted' || e.state === 'stopped' || e.state === 'missing')) {
      const data = await deps.direct(vc, { signal });
      st.perVc.set(vc.id, { ...rec, worker: name, firstTryAt, lastOkAt: deps.now(), lastMs: deps.now() - t0, lastError: null, via: 'portal', fallbackAt: deps.now(), fallbackReason: String(e.message || '').slice(0, 200) });
      return data;
    }
    const why = String(e?.message || e).slice(0, 200);
    // 확인 중(아직 작업자의 수집이 한 번도 성공하지 않았다) — 이 주기는 포탈이 직접 수집한다(머리말 '넘기기는 확인한 뒤에 굳힌다').
    //   작업자가 다시 뜨는 중 · 일 도중 죽음(WORKER_GONE)은 '끝난 것이 확정' 이 아니므로 여기서도 되받지 않는다(같은 vCenter 를 둘이 수집하지 않는다).
    const infra = e?.code === 'WORKER_UNAVAILABLE' || e?.code === 'WORKER_GONE';
    const aborted = signal?.aborted === true || e?.name === 'AbortError' || e?.name === 'TimeoutError';
    if (!confirmed && !infra && !aborted && !isVcAuthError(e) && !isTlsPeerError(e)) {
      const tries = (rec.tries || 0) + 1;
      const kept = deps.now() - firstTryAt >= deps.probationMs;
      const base = { worker: name, firstTryAt, tries, lastError: why, lastErrorAt: deps.now(), probeError: why,
        ...(kept ? { kept: true, keptAt: deps.now(), keptReason: `작업자의 첫 수집이 ${Math.round(deps.probationMs / 60_000)}분 안에 성공하지 못해 포탈에 둡니다 — 마지막 오류: ${why}` } : {}) };
      st.perVc.set(vc.id, { ...base, via: 'worker' });
      const data = await deps.direct(vc, { signal });   // 실패하면 그 오류가 이 주기의 결과다(포탈 안 수집과 같은 약속)
      st.perVc.set(vc.id, { ...base, lastOkAt: deps.now(), lastMs: deps.now() - t0, via: 'portal' });
      return data;
    }
    st.perVc.set(vc.id, { ...rec, worker: name, firstTryAt, tries: confirmed ? rec.tries : (rec.tries || 0) + 1, lastError: why, lastErrorAt: deps.now(), via: 'worker' });
    throw e;
  }
}

/** 화면 · 상태용(비밀 없음 — vCenter 의 이름 · 주소는 싣지 않고 id 만. 이름은 화면이 등록부에서 붙인다). */
export function vcenterWorkerStatus() {
  const cfg = deps.settings()?.vcenter || { enabled: false, count: 0, pins: {} };
  const rows = deps.sup.status().filter((w) => st.workers.includes(w.name));
  const counts = new Map(st.workers.map((n) => [n, 0]));
  for (const n of st.assign.values()) counts.set(n, (counts.get(n) || 0) + 1);
  return {
    configured: { enabled: cfg.enabled === true, count: cfg.count || 0, pins: { ...(cfg.pins || {}) } },
    enabled: st.enabled, reason: st.reason || null, cores: deps.cores(), changedAt: st.changedAt, locked: !deps.unlocked(),
    workers: rows.map((w) => ({ ...w, assigned: counts.get(w.name) || 0 })),
    assign: [...st.assign].map(([id, worker]) => ({ id, worker, pinned: cfg.pins?.[id] === worker, ...(st.perVc.get(id) || {}) })),
  };
}

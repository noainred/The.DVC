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
import { autoVcWorkerCount, maxVcWorkerCount, workerNames, planAssignment, MIN_CORES } from './assign.js';
import { loadCollectWorkerSettings, collectWorkersUnlocked, COLLECT_WORKERS_LOCKED_REASON } from './settings.js';
import { collectFromVCenter, isVcAuthError } from '../vcenter/restClient.js';
import { isTlsPeerError } from '../security/tlsTrust.js';
import { describeError } from '../util/errors.js';
import { putLocalFromWorker } from '../vcinfo/collect.js';
import { dropVcCollectCaches } from '../hostcfg/cache.js';
import { restampWorkerAlarms, gpuUtilForced } from '../vcenter/soapClient.js';
import { setWorkerScopes, workerTlsScope } from './scope.js';
import { closeUpdateSession } from '../vcenter/updateSession.js';
import { config } from '../config.js';

const PREFIX = 'vc';
/** 넘기는 중(확인 중)에 작업자의 첫 수집 성공을 기다리는 시간 — 넘으면 그 vCenter 는 포탈에 둔다. */
export const PROBATION_MS = 3 * 60_000;
/**
 * 작업자 장애(다시 뜨는 중 · 일 도중 죽음)로 수집하지 못한 주기를 'vCenter 연결 실패' 로 치지 않고 직전 값으로 버티는 시간(점검 P-D1). vCenter 가 아니라 **우리 작업자**의
 * 문제라 '수집 실패(위험)' 알림 · 연결 불가 집계에 넣으면 틀린 말이다 — 작업자는 몇 초 안에 다시 뜨고, 계속 죽으면 멈춰서(10분 안 5번 · 1시간 안 6번) 포탈이 직접 수집한다.
 * 장애가 **이어지면** 끝없이 버티지 않는다: 처음 난 때부터 이 시간을 넘기면 그 주기부터는 실패로 올린다(값이 오래됐다는 것을 숨기지 않는다).
 * ⚠ 정정(재점검 반증 C-2): 수집이 한 번 성공하면 이 시계는 처음부터다 — 몇 분마다 죽는 작업자는 이 유예를 넘기지 않는다. 그 꼴은 감독의 **긴 창 멈춤 기준**이 잡는다
 *   (supervisor.js HALT_LONG_AFTER — '끝없이 버티지 않는다' 는 예전 주석은 그 꼴에 대해 틀렸다).
 * 포탈이 작업자의 인증서 물음에 답하지 못한 주기(포탈이 바빠 시한을 넘김 — verdictFault)도 같은 '우리 쪽 장애' 다(재점검 반증 C-5).
 */
export const WORKER_FAULT_GRACE_MS = 5 * 60_000;
/**
 * 확인에 실패해 포탈에 둔 vCenter 를 **다시 시도하기까지**(재점검 동등성 N5). 확인 상태는 메모리라 포탈이 재시작 · 업그레이드될 때마다 처음부터 확인하는데, 그 3분 동안 불통이던
 * vCenter 는 조용히 포탈에 남았고 사람이 '다시 배정' 을 누르기 전에는 돌아오지 않았다(설정 화면에만 보인다). 이 시간이 지나면 한 번 더 확인한다(실패하면 다시 포탈에 둔다).
 */
export const KEPT_RETRY_MS = 30 * 60_000;
/** 띄우는 중인 작업자를 기다리는 시간(한 vCenter 의 수집이 이만큼 늦을 수 있다 — 수집 주기 전체를 오래 붙잡지 않게 짧게). 다시 띄우기 대기 중이면 기다리지 않는다(감독). */
export const READY_WAIT_MS = 5_000;
/** 긴 창(1시간) 안에 이만큼 끝난 작업자는 멈추지 않았어도 서비스 점검이 '자주 다시 뜸' 으로 말한다. */
export const FLAPPY_EXITS = 3;
/**
 * 작업자가 포탈에 인증서 판정을 물었는데 **답을 받지 못한** 실패인가(시한 · 통로 — security/tlsTrust.js askPortalVerdict 가 `workerFault` 를 단다). 포탈의 거절(범위 밖 ·
 * 상한 초과 · 승인되지 않은 지문)은 판정이므로 아니다. 오류 사슬 안에 있을 수 있다(fetch failed → … → TlsPeerError).
 */
const verdictFault = (err) => { for (let e = err, i = 0; e && typeof e === 'object' && i < 6; e = e.cause, i += 1) if (e.workerFault === 'verdict-unavailable') return true; return false; };
// seenEnabled — 마지막 맞추기(sync)가 본 '설정의 켜짐'. 설정이 그 뒤로 바뀌었으면 화면에 '켜는 중 · 끄는 중' 으로 말한다(vcenterWorkerStatus applying).
const fresh = () => ({ enabled: false, reason: '', workers: [], assign: new Map(), known: new Map(), perVc: new Map(), owner: new Map(), rebalance: false, changedAt: null, seenEnabled: null });
let st = fresh();
let _lockLogged = false;
let deps = { sup: supervisor, direct: collectFromVCenter, settings: loadCollectWorkerSettings, cores: () => os.availableParallelism?.() ?? os.cpus().length, gpuForced: null, now: () => Date.now(), probationMs: PROBATION_MS, unlocked: collectWorkersUnlocked, faultGraceMs: WORKER_FAULT_GRACE_MS, keptRetryMs: KEPT_RETRY_MS, readyWaitMs: READY_WAIT_MS, closeSession: closeUpdateSession, waitUpdates: () => config.vcWaitUpdates === true };
/** 시험용 — 감독 · 직접 수집 함수 · 설정 · 코어 수를 바꾼다. null 이면 원래대로(상태도 비운다). */
export function _setVcenterDispatchDepsForTest(over = null) {
  deps = over ? { ...deps, ...over } : { sup: supervisor, direct: collectFromVCenter, settings: loadCollectWorkerSettings, cores: () => os.availableParallelism?.() ?? os.cpus().length, gpuForced: null, now: () => Date.now(), probationMs: PROBATION_MS, unlocked: collectWorkersUnlocked, faultGraceMs: WORKER_FAULT_GRACE_MS, keptRetryMs: KEPT_RETRY_MS, readyWaitMs: READY_WAIT_MS, closeSession: closeUpdateSession, waitUpdates: () => config.vcWaitUpdates === true };
  st = fresh();
  setWorkerScopes(null);
}
const eligible = (vc) => vc && typeof vc.id === 'string' && vc.id && vc.enabled !== false && !vc.maintenance && vc.collectMode !== 'site';
const LISTS = ['hosts', 'vms', 'datastores', 'networks', 'alarms'];
const isDataShape = (d) => !!d && typeof d === 'object' && !!d.vcenter && typeof d.vcenter === 'object' && !Array.isArray(d.vcenter) && LISTS.every((k) => Array.isArray(d[k]));
/** 등록부에 살아 있는가(삭제되지 않았고 이 포탈이 수집하는 방식) — 점검중 · 비활성도 살아 있다(구성 캐시를 지킬 대상). */
const alive = (vc) => vc && typeof vc.id === 'string' && vc.id && vc.collectMode !== 'site';
/**
 * 작업자가 돌려준 스냅샷을 정제한다(점검 S-L2 — 작업자도 신뢰 경계다: 장비 응답을 해석하는 프로세스다). 엣지 push 를 병합할 때와 같은 규칙(store.js 위임 분기):
 * 목록에는 **객체만** · **이 vCenter 의 것만**(vcenterId 가 있으면 같아야 한다) 남기고, vcenter.id 는 맡긴 id 로 굳힌다. null 한 칸이 롤업에서 던져 전 함대 스냅샷을
 * 멈추거나, 다른 vCenter 의 id 를 단 원소가 그 vCenter 의 것으로 실리지 않게.
 */
export function sanitizeWorkerData(data, vcId) {
  // 원소의 id 도 본다(재점검 보안 축): 이 포탈의 수집기는 모든 원소의 id 를 `<vCenter id>:…` 로 만든다 — vcenterId 는 자기 것으로 적고 id 는 다른 vCenter 의 것을 달면
  //   같은 id 가 스냅샷에 둘이 된다. id 가 글자인데 접두가 다르면 버리고, vcenterId 가 비어 있으면 맡긴 id 로 채운다.
  const pre = `${vcId}:`;
  const own = (a) => {
    const out = [];
    for (const x of a) {
      if (!x || typeof x !== 'object' || Array.isArray(x)) continue;
      // id · vcenterId 는 **글자일 때만** 받는다(재확인 보안 N3: 배열 ["vc-b:vm-0"] 은 글자로 바꾸면 남의 id 가 되고, {toString:1} 은 글자로 바꾸는 순간 던진다 — 소비처마다 다르게 읽힌다).
      if (x.vcenterId != null && (typeof x.vcenterId !== 'string' || x.vcenterId !== vcId)) continue;
      if (x.id != null && (typeof x.id !== 'string' || !x.id.startsWith(pre))) continue;
      out.push(x.vcenterId == null ? { ...x, vcenterId: vcId } : x);
    }
    return out;
  };
  const out = { ...data, vcenter: { ...data.vcenter, id: vcId } };
  for (const k of LISTS) out[k] = own(data[k]);
  return out;
}

async function stopAll() {
  const names = st.workers;
  st.enabled = false; st.workers = []; st.assign = new Map(); st.known = new Map(); st.perVc = new Map(); st.owner = new Map();   // 끄면 '확인됨' 도 지운다 — 다시 켜면 처음부터 확인한다
  setWorkerScopes(null);   // 맡은 접속처도 비운다(끝나는 작업자의 물음은 범위 밖 — 거절)
  await Promise.all(names.map((n) => deps.sup.stop(n)));   // 끝난 것을 확인한 뒤에 풀린다 — 이 뒤로는 포탈이 직접 수집해도 겹치지 않는다
}

/**
 * 등록부 · 설정에 맞춰 작업자와 배정을 맞춘다(매 수집 주기 — 바뀐 것이 없으면 하는 일이 없다). 꺼졌으면 작업자가 끝난 것을 기다린다.
 * @param {Array<object>} vcenters 등록부 전체 @param {{weightOf?:(id:string)=>number}} [o] @returns {Promise<{enabled:boolean, reason:string}>}
 */
export async function syncVcenterWorkers(vcenters, { weightOf = () => 1 } = {}) {
  const cfg = deps.settings()?.vcenter || { enabled: false, count: 0, pins: {} };
  const targets = (Array.isArray(vcenters) ? vcenters : []).filter(eligible);
  st.seenEnabled = cfg.enabled === true;
  let reason = '';
  let count = 0;
  // 비상용 끄기가 걸려 있다는 것을 로그에 한 번 남긴다(재점검 운영: 변수가 걸려 있다는 줄이 없어, 화면을 열기 전에는 왜 안 뜨는지 알 수 없었다).
  if (!deps.unlocked() && !_lockLogged) { _lockLogged = true; console.warn(`[collect-worker] ${COLLECT_WORKERS_LOCKED_REASON}`); }
  if (cfg.enabled && !deps.unlocked()) reason = COLLECT_WORKERS_LOCKED_REASON;   // 잠긴 판 — 파일을 손으로 켜 두어도 띄우지 않는다
  else if (!cfg.enabled) reason = deps.settings()?.readError ? '수집 작업자 설정을 읽지 못해 꺼진 것으로 봅니다(포탈이 직접 수집)' : '꺼짐';
  else {
    const auto = autoVcWorkerCount(deps.cores(), targets.length);
    // 코어가 모자라면(4개 미만 — 자동 계산이 0) 개수를 손으로 정했어도 띄우지 않는다: 작업자가 포탈과 코어를 다툰다(화면의 '켤 수 없음' 과 같은 판정).
    //   손으로 정한 수는 코어의 절반까지(maxVcWorkerCount — 저장할 때도 막지만, 코어가 적은 서버로 옮긴 설정 파일도 여기서 줄인다).
    count = auto < 1 ? 0 : cfg.count > 0 ? Math.min(cfg.count, Math.max(1, targets.length), Math.max(1, maxVcWorkerCount(deps.cores()))) : auto;
    if (!targets.length) reason = '수집할 vCenter 가 없습니다';
    else if (count < 1) reason = `이 서버의 코어(${deps.cores()}개)로는 작업자를 띄우지 않습니다(코어 ${MIN_CORES}개부터) — 포탈이 직접 수집합니다`;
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
  // 새 vCenter · '다시 배정' 의 대상은 멈춘 작업자에 붙이지 않는다(붙이면 그 vCenter 는 포탈 직접 수집이 된다 — 재확인 반증 L-2). 작업자가 늘어도 이미 맡은 vCenter 는 옮기지 않는다
  //   (머리말 '배정은 되도록 그대로 둔다' — 고르게 다시 나누는 것은 사람의 '다시 배정'. 화면이 맡은 것이 없는 작업자를 알린다).
  const avoid = deps.sup.status().filter((w) => names.includes(w.name) && w.state === 'halted').map((w) => w.name);
  const assign = planAssignment({ ids: targets.map((v) => v.id), weightOf, workers: names, pins: cfg.pins, prev: st.assign, fresh: st.rebalance, avoid });
  if (st.rebalance) {
    // '다시 배정' — 포탈에 둔 vCenter(확인 실패)도 다시 시도한다. 이미 확인된 것은 그대로(작업자 프로세스는 서로 같다 — 경로는 이미 확인됐다).
    for (const [id, r] of st.perVc) if (r.kept) st.perVc.set(id, { worker: r.worker });
  }
  st.rebalance = false;
  // 작업자마다 '지킬 구성 캐시' 목록(known): 지금 맡은 vCenter + **점검중 · 비활성으로 잠시 빠진** vCenter(마지막으로 맡았던 작업자에 둔다 — 점검 P-M4:
  //   수집 대상만 넘기면 점검중으로 돌린 순간 그 vCenter 의 캐시가 버려져, 풀자마자 구성 값이 6/6 → 2/6 으로 떨어졌다. 포탈은 등록부 전체로 맞춘다 — store.js).
  //   삭제됐거나 접속처가 바뀐 것은 작업자의 syncVcConfigCaches 가 버린다(목록에서 빠지거나 host 가 달라진다).
  const owner = new Map();
  for (const vc of (Array.isArray(vcenters) ? vcenters : []).filter(alive)) {
    const now = assign.get(vc.id);
    const was = st.owner.get(vc.id);
    const n = now || (was && names.includes(was) ? was : null);
    if (n) owner.set(vc.id, n);
  }
  const hostOf = new Map((Array.isArray(vcenters) ? vcenters : []).filter(alive).map((vc) => [vc.id, vc.host]));
  const known = new Map(names.map((n) => [n, []]));
  for (const [id, n] of owner) known.get(n).push({ id, host: hostOf.get(id) });
  st.owner = owner;
  // 작업자마다 맡은 접속처(인증서 판정 물음의 범위 — scope.js · notes.js): **지금 수집하는** vCenter 만(점검중 · 비활성은 접속하지 않는다).
  setWorkerScopes(names.map((n) => [n, targets.filter((vc) => assign.get(vc.id) === n).map((vc) => vc.host)]));
  if (!st.enabled || names.length !== st.workers.length) st.changedAt = deps.now();
  st.enabled = true; st.reason = ''; st.workers = names; st.assign = assign; st.known = known; st.syncedAt = deps.now();
  for (const id of [...st.perVc.keys()]) if (!assign.has(id)) st.perVc.delete(id);
  return { enabled: true, reason: '' };
}

/** 수집 작업자를 모두 내린다(끝난 것을 확인한 뒤 풀린다) — 포탈이 vCenter 를 수집하지 않는 모드로 바뀌었을 때(목 데이터 — 점검 S-I6: 그 분기가 맞추기보다 앞이라 작업자가 남았다). */
export async function stopVcenterWorkers(reason = '') {
  st.seenEnabled = deps.settings()?.vcenter?.enabled === true;   // 이 모드에서는 설정이 어떻든 돌지 않는다 — '켜는 중' 으로 남지 않게
  if (!st.enabled && !st.workers.length) { if (reason) st.reason = String(reason).slice(0, 200); return false; }
  await stopAll();
  st.reason = String(reason || '').slice(0, 200); st.changedAt = deps.now();
  return true;
}
/** 다음 맞추기에서 배정을 처음부터 다시 계산한다(화면의 '다시 배정'). */
export function requestVcenterRebalance() { st.rebalance = true; }
/** 멈춘(halted) vCenter 작업자를 다시 띄운다(화면의 '다시 시도') — 지금 쓰는 작업자 이름일 때만. */
export function resumeVcenterWorker(name) { return st.workers.includes(name) ? deps.sup.resume(name) === true : false; }
/** 그 작업자가 지금 '판이 달라' 멈춰 있는가(포탈 재시작으로만 풀린다 — 화면의 '다시 시도' 가 듣지 않는다) → 멈춘 사유 또는 null. */
export function versionHaltReason(name) { const w = deps.sup.status().find((x) => x.name === name); return w && w.state === 'halted' && w.haltKind === 'version' ? String(w.haltReason || '') : null; }

/**
 * vCenter 하나를 수집한다 — store 의 collectWithDeadline 에 끼우는 함수(collectFromVCenter 와 같은 약속: 결과 또는 오류).
 */
export async function collectVcenter(vc, { signal = null } = {}) {
  const name = st.enabled ? st.assign.get(vc?.id) : null;
  if (!name) return deps.direct(vc, { signal });
  const t0 = deps.now();
  const rec = st.perVc.get(vc.id) || {};
  // 확인에 실패해 포탈에 둔 vCenter — 작업자에 맡기지 않는다('다시 배정' 이 풀거나 KEPT_RETRY_MS 가 지날 때까지).
  if (rec.kept && deps.now() - (rec.keptAt ?? 0) >= deps.keptRetryMs) {
    // 다시 확인한다 — 기록은 처음부터(직전 사유는 화면에 남기지 않는다: 새 확인의 결과가 곧 적힌다)
    st.perVc.set(vc.id, { worker: name });
    return collectVcenter(vc, { signal });
  }
  if (rec.kept) {
    const data = await deps.direct(vc, { signal });
    // 포탈이 직접 수집에 성공했다 — 작업자 장애의 시계(faultSince)를 지운다(재점검 동시성 2: 남겨 두면 다음에 작업자로 돌아갔을 때의 첫 장애가 옛 시각으로 유예를 넘긴 것이 돼
    //   곧바로 'vCenter 연결 실패' 로 적혔다). 아래 멈춤 되받기도 같다.
    st.perVc.set(vc.id, { ...rec, worker: name, lastOkAt: deps.now(), lastMs: deps.now() - t0, lastError: null, via: 'portal', faultSince: null });
    return data;
  }
  const confirmed = !!rec.confirmedAt;
  const firstTryAt = rec.firstTryAt ?? t0;
  try {
    const gpuForce = (deps.gpuForced ? deps.gpuForced() : gpuUtilForced()) === true;
    const out = await deps.sup.run(name, 'vcenter.collect', { vc, known: st.known.get(name) || [], gpuForce }, { signal, readyWaitMs: deps.readyWaitMs, failFastOnBackoff: true });
    if (!isDataShape(out?.data)) throw Object.assign(new Error(`수집 작업자 ${name}: 돌려준 결과의 모양이 다릅니다`), { code: 'WORKER_BAD_RESULT' });
    const data = sanitizeWorkerData(out.data, vc.id);
    // 적재(포탈): vCenter 정보는 직접 읽은 것으로, 상태 줄은 보관소에. 이 vCenter 의 포탈 쪽 구성 캐시는 비운다(낡은 줄이 작업자의 줄을 가리지 않게).
    dropVcCollectCaches(vc.id);
    putLocalFromWorker(vc.id, out.side?.vcInfo);
    putWorkerRows(vc.id, out.side?.rows, name);
    restampWorkerAlarms(vc.id, data.alarms, deps.now());   // 파생 알람의 '발생 시각' 은 포탈이 이어 간다(P-D3)
    // 처음 넘긴 순간 — 포탈이 이 vCenter 에 열어 둔 증분 세션(VC_WAIT_UPDATES)을 닫는다(P-D2: 넘긴 뒤에는 쓰지 않는데 vCenter 유휴 만료까지 남았다). 수집을 붙잡지 않는다.
    //   포탈이 되가져갔다가(멈춤) 작업자로 돌아온 순간도 같다 — 그동안 포탈이 다시 연 세션이 남는다(재점검 동시성 추정).
    if ((!confirmed || rec.via === 'portal') && deps.waitUpdates()) Promise.resolve().then(() => deps.closeSession(vc.id)).catch(() => {});
    st.perVc.set(vc.id, { worker: name, confirmedAt: rec.confirmedAt ?? deps.now(), firstTryAt, tries: (rec.tries || 0) + (confirmed ? 0 : 1), lastOkAt: deps.now(), lastMs: deps.now() - t0, lastError: null, via: 'worker', fallbackAt: rec.fallbackAt ?? null });
    return data;
  } catch (e) {
    // 작업자가 끝난 것이 확정(멈춤 · 꺼짐 · 없음)이면 포탈이 직접 수집한다 — 안전 복귀. 그 밖(다시 뜨는 중 · 일 도중 죽음 · 일의 오류)은 이 주기의 실패다.
    if (e?.code === 'WORKER_UNAVAILABLE' && (e.state === 'halted' || e.state === 'stopped' || e.state === 'missing')) {
      const data = await deps.direct(vc, { signal });
      st.perVc.set(vc.id, { ...rec, worker: name, firstTryAt, lastOkAt: deps.now(), lastMs: deps.now() - t0, lastError: null, via: 'portal', fallbackAt: deps.now(), fallbackReason: String(e.message || '').slice(0, 400), faultSince: null });
      return data;
    }
    // 화면에 실리는 사유 — 포탈이 직접 수집할 때와 같은 풀이(describeError: 'fetch failed' 만이 아니라 원인 · 확인 항목까지 — 재점검 화면 11 ①). 작업자 장애는 원문 그대로.
    const infra = e?.code === 'WORKER_UNAVAILABLE' || e?.code === 'WORKER_GONE' || verdictFault(e);
    let why = String(e?.message || e);
    if (!infra) { try { const d = describeError(e); why = `${d.message}${d.hint ? ` — ${d.hint}` : ''}`; } catch { /* 원문 */ } }
    why = why.slice(0, 300);
    // 확인 중(아직 작업자의 수집이 한 번도 성공하지 않았다) — 이 주기는 포탈이 직접 수집한다(머리말 '넘기기는 확인한 뒤에 굳힌다').
    //   작업자가 다시 뜨는 중 · 일 도중 죽음(WORKER_GONE)은 '끝난 것이 확정' 이 아니므로 여기서도 되받지 않는다(같은 vCenter 를 둘이 수집하지 않는다).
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
    // 작업자 장애(우리 쪽 문제)가 얼마나 이어졌는가 — 처음 난 때부터 faultGraceMs 안이면 부른 쪽(store)이 직전 값으로 버틴다(isWorkerFaultWithinGrace). 넘기면 실패로 올린다.
    const faultSince = infra ? (rec.faultSince ?? deps.now()) : null;
    st.perVc.set(vc.id, { ...rec, worker: name, firstTryAt, tries: confirmed ? rec.tries : (rec.tries || 0) + 1, lastError: why, lastErrorAt: deps.now(), via: 'worker', faultSince });
    if (infra) { try { e.workerFaultSince = faultSince; e.workerFaultGrace = deps.now() - faultSince < deps.faultGraceMs; } catch { /* 고정된 오류 객체 */ } }
    throw e;
  }
}

/**
 * 이 수집 오류가 '작업자 장애이고 아직 버틸 시간 안' 인가 — store 가 이 주기를 vCenter 연결 실패로 치지 않고 직전 값을 그대로 둔다(P-D1).
 * 작업자 장애가 아니거나 · 버틸 시간을 넘겼으면 false(예전처럼 실패로 처리한다 — 오래됨 · 알림).
 */
export const isWorkerFaultWithinGrace = (e) => e?.workerFaultGrace === true;   // 표지는 위 collectVcenter 만 단다(작업자 장애일 때만 — 통로를 타지 않는 칸이라 작업자가 지어낼 수 없다)
/** 이 수집 오류가 작업자 쪽 장애인가(유예를 넘겼어도) — store 가 'vCenter 연결 실패' 대신 '수집 작업자 장애' 로 적는다. */
export const isWorkerFault = (e) => e?.workerFaultSince != null || e?.code === 'WORKER_UNAVAILABLE' || e?.code === 'WORKER_GONE';

/** 화면 · 상태용(비밀 없음 — vCenter 의 이름 · 주소는 싣지 않고 id 만. 이름은 화면이 등록부에서 붙인다). */
export function vcenterWorkerStatus() {
  const cfg = deps.settings()?.vcenter || { enabled: false, count: 0, pins: {} };
  // 저장은 됐고 다음 맞추기(수집 주기)가 아직 그 설정을 보지 못했다 — 화면이 그동안 '켜 두었지만 돌지 않음 — 꺼짐' · '켜짐 · 정상' 이라 말하지 않게(재점검 화면 1 · 2).
  const want = cfg.enabled === true;
  const applying = want !== (st.seenEnabled ?? false) ? (want ? 'on' : 'off') : null;
  const rows = deps.sup.status().filter((w) => st.workers.includes(w.name));
  const counts = new Map(st.workers.map((n) => [n, 0]));
  for (const n of st.assign.values()) counts.set(n, (counts.get(n) || 0) + 1);
  return {
    configured: { enabled: cfg.enabled === true, count: cfg.count || 0, pins: { ...(cfg.pins || {}) } },
    enabled: st.enabled, reason: st.reason || null, cores: deps.cores(), changedAt: st.changedAt, locked: !deps.unlocked(), applying,
    workers: rows.map((w) => ({ ...w, assigned: counts.get(w.name) || 0 })),
    // 줄의 `worker` 는 **지금의 배정**이다 — 수집 기록(perVc)의 worker(마지막으로 수집한 작업자)가 덮지 않게 뒤에 적는다(재점검 화면 3: 고정 직후 옛 작업자로 보였다).
    //   `pin` 은 설정에 적힌 고정(다음 맞추기 전에는 배정과 다를 수 있다 — 화면이 '다음 주기에 옮깁니다' 로 말한다).
    assign: [...st.assign].map(([id, worker]) => ({ ...(st.perVc.get(id) || {}), id, worker, pinned: cfg.pins?.[id] === worker, pin: typeof cfg.pins?.[id] === 'string' ? cfg.pins[id] : null })),
  };
}

/**
 * 서비스 점검 · 엣지 상태 보고 · 알림용 한 줄 상태(edgelog/spec.js `collect.workers` — health/services.js pollerCheck 의 약속: enabled · at · intervalMs · warn · warnText).
 * 꺼져 있으면 `enabled:false`(비활성). 켜져 있으면 마지막 맞추기 시각과, 사람이 봐야 할 것(멈춘 작업자 · 포탈에 둔 vCenter · 다시 띄우는 중 · 쓰기 금지 빠짐)을 warnText 로.
 * 재점검 운영 4 · 반증 E-6: 멈춤이 설정 화면과 콘솔에만 보였다(알림 · 서비스 점검 · 중앙의 엣지 상태에 없었다). 비밀 없음(작업자 이름 · 수 · 멈춘 사유).
 */
export function collectWorkersHealthStatus() {
  // 꺼진 까닭이 '설정에서 끔' 이 아니면(설정은 켜졌는데 환경 변수 · 코어 · 대상 없음으로 돌지 않음) 그 까닭을 싣는다 — 서비스 점검이 '설정에서 꺼짐' 이라고 말하지 않게(마지막 재확인 운영)
  if (!st.enabled) { const on = deps.settings()?.vcenter?.enabled === true; return { enabled: false, reason: st.reason || null, ...(on && st.reason ? { offText: String(st.reason).slice(0, 200) } : {}) }; }
  const rows = deps.sup.status().filter((w) => st.workers.includes(w.name));
  const halted = rows.filter((w) => w.state === 'halted').map((w) => ({ name: w.name, at: w.haltedAt ?? null, kind: w.haltKind === 'version' ? 'version' : 'deaths', reason: String(w.haltReason || '').slice(0, 300), vcenters: [...st.assign.values()].filter((n) => n === w.name).length }));
  // 멈춤 기준에는 못 미치지만 자주 다시 뜨는 작업자(긴 창 안에 3번 이상) — 죽을 때마다 그 vCenter 의 값이 한동안 '오래됨' 이다
  const flappy = rows.filter((w) => w.state !== 'halted' && (w.recentExits ?? 0) >= FLAPPY_EXITS).map((w) => `${w.name}(최근 1시간 ${w.recentExits}번)`);
  const down = rows.filter((w) => w.state === 'backoff' || (w.state === 'starting' && (w.restarts ?? 0) > 0)).map((w) => w.name);
  const kept = [...st.perVc.values()].filter((r) => r.kept).length;
  const noPerm = rows.filter((w) => w.permission === false).length;
  // 지금 작업자 쪽 장애(다시 뜨는 중 · 포탈이 판정에 답하지 못함)로 값이 '오래됨' 인 vCenter 수 — 장애와 성공이 번갈아 오면 유예가 매번 처음부터라 알림이 나지 않는다
  //   (재확인 보안 a: 4분 장애 · 1분 성공이면 30분 가운데 24분이 오래됨인데 알림 0건). 서비스 점검이 그동안 말한다.
  const faulting = [...st.perVc.values()].filter((r) => r.faultSince != null).length;
  const bits = [];
  // 풀 길은 멈춘 까닭에 따라 다르다 — 판이 달라 멈춘 것은 '다시 시도' 가 듣지 않는다(포탈 재시작).
  const byDeaths = halted.filter((h) => h.kind !== 'version'); const byVersion = halted.filter((h) => h.kind === 'version');
  //   '그 vCenter 는 포탈이 직접 수집' 은 맡은 vCenter 가 있을 때만 말한다(0곳인 작업자에 '0곳은 포탈이 수집' 이라 하지 않는다)
  const held = (list) => (list.some((h) => h.vcenters > 0) ? '그 vCenter 는 포탈이 직접 수집' : '맡은 vCenter 없음');
  if (byDeaths.length) bits.push(`멈춘 작업자 ${byDeaths.map((h) => h.name).join(' · ')}(${held(byDeaths)} — 설정 › 수집 작업자에서 다시 시도)`);
  if (byVersion.length) bits.push(`포탈 재시작을 기다리는 작업자 ${byVersion.map((h) => h.name).join(' · ')}(업그레이드가 적용됐습니다 — ${held(byVersion)} · 재시작하면 다시 뜹니다)`);
  //   준비된 작업자의 꼬리는 화면에 싣지 않는다 — 볼 곳은 포탈 로그다(끝날 때마다 '[collect-worker] <이름>: 끝났습니다(…)' 와 그 앞의 출력 줄이 남는다)
  if (flappy.length) bits.push(`자주 다시 뜨는 작업자 ${flappy.join(' · ')} — 포탈 로그에서 ‘[collect-worker]’ 로 시작하는 줄(끝난 까닭 · 출력)을 확인하세요`);
  if (down.length) bits.push(`다시 띄우는 중 ${down.join(' · ')}`);
  if (faulting) bits.push(`작업자 쪽 장애로 값이 오래된 vCenter ${faulting}곳`);
  if (kept) bits.push(`확인에 실패해 포탈에 둔 vCenter ${kept}곳`);
  if (noPerm) bits.push(`프로세스 수준 쓰기 금지가 빠진 작업자 ${noPerm}개`);
  return {
    enabled: true, at: st.syncedAt ?? null, intervalMs: config.pollIntervalMs,
    workers: rows.length, ready: rows.filter((w) => w.state === 'ready').length, assigned: st.assign.size, halted, kept,
    warn: bits.length > 0, warnText: bits.join(' / '),
  };
}

/** 그 작업자가 맡은 접속처(화면 · 시험용 — 판정은 notes.js 가 scope.js 에서 읽는다). */
export { workerTlsScope };

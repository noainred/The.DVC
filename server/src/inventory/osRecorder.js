/**
 * inventory/osRecorder.js — VMware Tools 가 보고한 실제 OS(vm.gos)를 `os-inventory.db` 에 남기는 기록기(실제 OS 3단계 · osDb.js 머리 주석).
 *
 * 무엇을: 수집 결과(store 스냅샷)만 읽는다 — vCenter 왕복 없음. 60초 틱 + 재진입 가드.
 *   · **관측 시각(vm.gos.at)이 앞으로 간 VM 만** 쓴다 — 같은 스냅샷을 여러 번 읽어도(낡은 스냅샷 · 연결 실패로 남은 지난 값) 쓰기가 없다.
 *     원문이 같으면 REWRITE_MIN_MS 안의 새 관측은 쓰지 않는다(엣지 시계가 앞서 관측 시각이 수신 시각으로 잘리면 push 마다 시각이 바뀐다 — 쓰기 폭주 방지).
 *   · 보고를 읽은 것(parse 'ok' · 'partial')만. 보고 없음 · 읽기 거부 · 형식 못 읽음 · 옛 엣지 원문은 **기록을 건드리지 않는다**(마지막 값 유지 — 못 읽음은 '없음' 이 아니다).
 *   · OS 가 바뀌었으면 변경 이력 1행 — 확실히 판정된 새 관측을 기준점(conf_detail)과 비교한다(confidentId · differentOs — osDb.js 머리 주석).
 *     확실하지 않은 관측은 기준점을 바꾸지 않아, 중간에 끼어도 변경이 사라지지 않는다(반증 2회차 N1 — 1회차 수정 '판단 불가면 같다' 는 끼어든 관측이 변경을 지웠다).
 *   · 쓰기는 CHUNK 행마다 트랜잭션 하나 + 시간 기준 양보(createYielder). ⚠ 메모리 사본(mem · byVm)은 **COMMIT 뒤에만** 바꾼다 —
 *     트랜잭션이 실패하면(디스크 가득 · 잠금) 사본을 버리고 다음 틱이 DB 에서 다시 채운다(5축 점검 F2 · 반증 A-1: 안에서 바꾸면 되돌림 뒤 메모리만 앞서
 *     그 VM 을 다음 관측까지 건너뛰고 변경 이력이 영구히 사라졌다).
 *   · 긴급중단(metrics/sampler.js samplingUnreadReasons 의 'stopped' — 중단 중 + 푼 뒤 다음 병합 전)이면 보류한다(perf-db.md '긴급중단').
 *   · 최신 행은 VM 이 지워졌을 때만 지운다 — 범위는 osStore.pruneScopeOf 한 벌(등록에서 지워진 vCenter · 인벤토리를 온전히 읽은 vCenter).
 *     '있음' 판정(pruneLatest)은 열쇠 **또는** vmId: uuid 를 지금 못 읽는 VM(접근 불가 · REST 폴백)의 행을 지우지 않는다(5축 F1 · 반증 A-2 —
 *     열쇠만 보면 REST 폴백 vCenter 의 행이 전부 지워졌다). REST 로 받은 vCenter 는 온전히 읽은 것으로 보지 않는다. 기동 첫 틱에는 정리하지 않는다.
 *   · 열쇠 이어받기: instanceUuid 를 못 읽어 'vm:<vmId>' 로 기록된 VM 이 uuid 를 얻으면 **관측을 기다리지 않고** 그 행과 변경 이력을 새 열쇠로 옮긴다.
 *     옛 열쇠가 다른 uuid 면 이어받지 않는다(moref 재사용 — 다른 VM 이다 · 5축 F3).
 *   · 중앙 전용 — 엣지는 기동하지 않는다(엣지가 올린 vm.gos 를 중앙 스냅샷에서 함께 기록한다).
 */
import { restCollected } from './vcSource.js';   // v3.71(5축 L13): REST 판정 한 벌
import { store } from '../store.js';
import { config } from '../config.js';
import { samplingUnreadReasons } from '../metrics/sampler.js';
import { createYielder } from '../util/timeSlice.js';
import { chunkedDelete, createPruneFlight } from '../util/chunkedPrune.js';
import { walWriteTurn } from '../util/walCheckpointer.js';   // v3.82: OS 인벤토리 DB 는 WAL 체크포인트 워커 대상 — 정리 조각마다 쓰기 차례
import { identifyOs, confidentId, differentOs, labelOfIdentity } from './osIdentity.js';
import { osDb, osDbError, inTx, osKeyOf, t, ms, CHANGE_KEEP_DAYS, OBS_FUTURE_SLACK_MS, detailOfRow } from './osDb.js';
import { pruneScopeOf, registryVcIds } from './osStore.js';
import { VAPP_UNREAD } from './vmNature.js';   // 저장 행의 '제품 정보를 읽은 적 없음' 표지

const TICK_MS = 60_000;
/**
 * 원문이 같을 때 관측 시각만 새로 쓰는 최소 간격. 정상 주기(vmcfg OS 갱신 기본 6시간)는 매번 쓰고, 엣지 시계가 앞서 push 마다 관측 시각이 바뀌는 경우에도
 * VM 당 하루 8번으로 묶는다(5축 점검 성능 — 30분이면 7천 VM 에 하루 33만 행). 그만큼 '마지막 확인 시각' 이 최대 3시간 늦을 수 있다.
 */
export const REWRITE_MIN_MS = 3 * 3_600_000;
/** 트랜잭션 하나에 넣는 행 수. */
const CHUNK = 500;
/** 지워진 VM 정리 — 틱 N 번마다(기동 첫 틱 제외). */
const PRUNE_VM_EVERY = 10;
/** 변경 이력 보관 정리 — 틱 N 번마다(약 하루). */
const PRUNE_CHANGE_EVERY = 1440;

const isEdge = () => !!(config.agent?.centralUrl && config.agent?.centralToken);
const isVmKey = (k) => typeof k === 'string' && k.startsWith('vm:');

let running = false;
let timer = null;
let ticks = 0;
let lastRun = null;      // { at, ok, ms, ... }
let lastResult = null;
/** 메모리 사본 — vc → Map(vkey → { vmId, sig, since, obs }) · vc → Map(vmId → vkey). DB 를 처음 연 뒤 한 번 채운다(행마다 SELECT 하지 않게). */
let mem = null;
let byVm = null;
const changeFlight = createPruneFlight({ covers: (a, b) => a >= b });

/** 원문 열쇠 — 커널 · cpe · 아키텍처 · 비트를 뺀 보고 칸(OS 가 같으면 같다). */
export function osSigOf(d) {
  if (!d || typeof d !== 'object') return null;
  return JSON.stringify([d.familyName ?? null, d.distroName ?? null, d.distroVersion ?? null, d.distroAddlVersion ?? null, d.prettyName ?? null, d.buildNumber ?? null]);
}

/**
 * 판정 열쇠(이력에 적는 한 줄) — 판정 코어(identifyOs)로 읽은 **종류 · 버전 행 · 에디션**. 판정 코어가 모르는 종류는 보고된 이름 · 주.부 버전.
 * 포인트 · 빌드는 넣지 않는다: Windows 보고 이름에는 누적 업데이트 번호가 들어 있어('Build 17763.1879' — 실측) 매달 바뀐다.
 */
export function idLabel(d) { return labelOfIdentity(identifyOs(d)); }   // 열쇠 글은 osIdentity.labelOfIdentity 한 벌(지정 목록이 게스트 이력을 같은 글로 읽는다)

// confidentId · differentOs 는 판정 코어 옆(osIdentity.js)으로 옮겼다(4단계 집계도 쓴다 — 판정 한 벌). 여기서는 다시 내보낸다.
export { confidentId, differentOs };

export { detailOfRow };

/** DB 에서 메모리 사본을 채운다 — 지역 변수에 다 채운 뒤에만 대입한다(읽기가 던지면 사본은 null 그대로 — 다음 틱이 다시 · 5축 F8). */
function loadMem(x) {
  const m = new Map(); const bv = new Map();
  for (const r of x.st.latestAll.all()) {
    if (!m.has(r.vc)) { m.set(r.vc, new Map()); bv.set(r.vc, new Map()); }
    m.get(r.vc).set(r.vkey, { vmId: r.vm_id, vmName: r.vm_name ?? null, sig: r.sig, since: r.since_at, obs: r.observed_at });
    if (r.vm_id) bv.get(r.vc).set(r.vm_id, r.vkey);
  }
  mem = m; byVm = bv;
}

function memOf(vc) {
  if (!mem.has(vc)) { mem.set(vc, new Map()); byVm.set(vc, new Map()); }
  return mem.get(vc);
}

/** 포탈 시계가 앞섰던 때의 시각인가(지금보다 여유 넘게 미래 — osDb.OBS_FUTURE_SLACK_MS). */
const aheadOf = (at, now) => at != null && at > now + OBS_FUTURE_SLACK_MS;

/**
 * 메모리 사본의 행 e 와 지금 VM(이름 · 보고 시각)이 같은 VM 이라는 근거가 있는가 — 보고 시각이 기록한 관측보다 늦지 않다(캐시에서 붙은 같은 보고) 또는 이름이 같다.
 * ⚠ 보고 시각 근거는 vmcfg 가 그 VM 의 OS 를 다시 묻기 전(기본 6시간)이고 기록기가 그 관측을 썼을 때만 성립한다 — 그 밖은 이름에 기댄다(반증 5회차 C1).
 *   그래서 이 근거는 **쓰기(alias)** 에만 쓰고, 정리는 근거 없이도 지우지 않는다(pruneLatest).
 *   기록한 관측이 미래면(시계가 앞섰던 때 — aheadOf) 바로잡힌 뒤의 보고는 모두 '늦지 않다' 라 근거가 아니다 — 보고도 그때 것일 때만(캐시에서 붙은 같은 보고).
 */
function sameVmEvidence(e, name, gosAt, now = Date.now()) {
  if (gosAt != null && e.obs != null && gosAt <= e.obs && (!aheadOf(e.obs, now) || aheadOf(gosAt, now))) return true;
  return e.vmName != null && name != null && e.vmName === name;
}

function prevFromMem(vc, vkey, vmId, vmName = null, gosAt = null, now = Date.now()) {
  const m = mem.get(vc);
  // uuid 를 지금 못 읽는 VM('vm:' 열쇠)이 이미 uuid 열쇠 행을 가졌으면 그 행이 이 VM 의 행이다 — 두 번째 행을 만들지 않는다(반증 2회차 N2).
  //   같은 VM 인 근거(sameVmEvidence): 보고 시각이 이미 기록한 관측보다 늦지 않다(접근 불가 VM 의 보고는 vmcfg 캐시에서 그대로 붙는다 — 이름이 .vmx 경로 등으로 바뀌어도)
  //   또는 이름이 같다. moref 를 재사용한 새 VM(새 보고 · 다른 이름)이 지워진 VM 의 행을 덮지 않게(반증 3회차 A1 · 4회차 이름 전제).
  if (isVmKey(vkey) && vmId) {
    const real = byVm.get(vc)?.get(vmId);
    const e = real ? m?.get(real) : null;
    if (real && !isVmKey(real) && e && sameVmEvidence(e, vmName, gosAt, now)) return { prev: { vkey: real, ...e }, rekeyFrom: null, alias: real };
  }
  const hit = m?.get(vkey);
  if (hit) return { prev: { vkey, ...hit }, rekeyFrom: null };
  // 같은 VM 의 'vm:<vmId>' 열쇠(instanceUuid 를 못 읽던 때)만 이어받는다 — 다른 uuid 열쇠는 moref 를 재사용한 다른 VM 이다(5축 F3).
  const old = vmId ? byVm.get(vc)?.get(vmId) : null;
  if (old && old !== vkey && isVmKey(old) && !isVmKey(vkey) && m?.has(old)) return { prev: { vkey: old, ...m.get(old) }, rekeyFrom: old };
  return { prev: null, rekeyFrom: null };
}

/**
 * 스냅샷 VM 하나 → 계획 또는 null. 순수(메모리 사본만 읽는다 — 시험이 직접 부른다).
 *   { op:'rekey' } — 새 관측은 없지만 열쇠를 옮기거나(uuid 를 새로 얻음) vm_id 만 고친다(moref 변경).
 *   { op:'write' } — 새 관측을 쓴다(열쇠 바꿈을 함께 할 수 있다).
 */
export function planVm(vm, prevOf, now = Date.now()) {
  const vc = vm?.vcenterId == null ? '' : String(vm.vcenterId);
  const key0 = osKeyOf(vm);
  if (!vc || !key0) return null;
  const vmId = vm.id == null ? null : t(String(vm.id), 300);
  const vmName = typeof vm.name === 'string' ? vm.name : null;
  const g = vm.gos;
  const gosAt = g && typeof g === 'object' ? ms(g.at) : null;
  const { prev, rekeyFrom, alias } = prevOf(vc, key0, vmId, t(vmName, 200), gosAt, now);
  const vkey = alias || key0;
  const ok = g && typeof g === 'object' && (g.parse === 'ok' || g.parse === 'partial') && g.detailed && typeof g.detailed === 'object' && !Array.isArray(g.detailed);
  const obs = ok ? ms(g.at) : null;
  const reset = !!prev && aheadOf(prev.obs, now) && !aheadOf(obs, now);   // 저장된 관측만 미래다(시계가 앞섰다 바로잡힘) — 그 시각까지 기다리지 않고 새 관측으로 바로잡는다
  const fresh = ok && obs != null && obs > 0 && (!prev || reset || obs > prev.obs);
  // moref 가 바뀐 같은 VM(같은 uuid · 다른 vmId)은 관측을 기다리지 않고 vm_id 를 고친다 — 옛 vm_id 로 남으면 나중에 uuid 를 못 읽을 때 '있음' 판정이 틀린다.
  const idMoved = !!(prev && vmId && prev.vmId !== vmId);
  if (!fresh) return rekeyFrom || idMoved ? { op: 'rekey', vc, vkey, vmId, vmName, prev, rekeyFrom, alias: !!alias } : null;
  const sig = osSigOf(g.detailed);
  const sigChanged = !prev || prev.sig !== sig;
  if (prev && !reset && !sigChanged && !rekeyFrom && !idMoved && obs - prev.obs < REWRITE_MIN_MS) return null;   // 원문이 같은 잦은 관측 — 쓰지 않는다
  return { op: 'write', vc, vkey, vmId, vmName, d: g.detailed, gos: g, sig, obs, prev, rekeyFrom, sigChanged, alias: !!alias };
}

/**
 * 계획 하나를 쓴다(트랜잭션 안) — DB 만 바꾸고, 메모리 사본 갱신(apply)을 돌려준다(COMMIT 뒤에 적용).
 * @returns {{ changed:boolean, apply:()=>void }}
 */
function writePlan(x, p, now) {
  if (p.rekeyFrom) {
    x.st.latestRekey.run(p.vkey, p.vmId, t(p.vmName, 200), p.vc, p.rekeyFrom);
    x.st.changeRekey.run(p.vkey, p.vc, p.rekeyFrom);   // 이력도 새 열쇠로(5축 F7 — 옛 열쇠에 남아 조회에서 끊겼다)
  } else if (p.op === 'rekey') x.st.latestRekey.run(p.vkey, p.vmId, t(p.vmName, 200), p.vc, p.vkey);   // vm_id · 이름만(moref 변경)
  let changed = false;
  let next = null;
  if (p.op === 'write') {
    // 기준점(마지막으로 확실히 판정된 보고)과만 비교한다 — 확실하지 않은 관측은 기준점 · 처음 본 시각을 바꾸지 않는다(osDb.js 머리 주석 · 반증 2회차 재설계).
    const idNew = identifyOs(p.d);
    const confNew = confidentId(idNew);
    let since = p.prev ? Math.min(p.prev.since, p.obs) : p.obs;   // 처음 본 때가 이 관측보다 뒤일 수 없다(시계가 앞섰던 때 적힌 값)
    let confDetail = null; let confAt = null;   // null = 기준점 그대로
    if (confNew) {
      confDetail = JSON.stringify(p.d); confAt = p.obs;
      let base = null; let baseAt = null;
      if (p.prev && p.sigChanged) {
        const c = x.st.confOf.get(p.vc, p.vkey);
        try { base = c?.conf_detail ? JSON.parse(c.conf_detail) : null; } catch { base = null; }
        baseAt = ms(c?.conf_at);
      }
      if (!p.prev) since = p.obs;
      else if (p.sigChanged) {
        const idBase = base ? identifyOs(base) : null;
        if (!idBase || !confidentId(idBase)) since = p.obs;   // 처음으로 확실히 판정됐다 — 변경이 아니다(앞선 관측은 무슨 OS 였는지 모른다)
        else if (differentOs(idBase, idNew)) {
          changed = true; since = p.obs;
          const before = baseAt ?? p.prev.obs;   // 바뀐 때보다 뒤인 '앞 관측 시각' 은 시계가 앞섰던 때의 것이다 — 언제 봤는지 모른다(null)
          x.st.changeIns.run(p.vc, p.vkey, 'tools', p.vmId, t(p.vmName, 200), p.obs, before <= p.obs ? before : null, t(idBase.reported ?? null, 200), t(idNew.reported ?? null, 200), t(idLabel(base), 300), t(idLabel(p.d), 300));
        }
      }
    }
    const d = p.d; const v = p.gos.vapp && typeof p.gos.vapp === 'object' ? p.gos.vapp : null;
    // 제품 정보 읽기가 거부된 관측(vappUnreadable)은 저장된 제품 정보를 지우지 않는다 — 어플라이언스가 '제품 정보 없음' 이 되어 지정이 '지워도 판정이 같습니다' 로 나왔다(디버깅 3회차).
    //   처음 쓰는 행이면 '읽은 적 없음' 표지('')를 남긴다(NULL 은 '읽었고 없음')
    const vappUnread = !v && p.gos.vappUnreadable === true;
    (vappUnread ? x.st.latestUpsertKeepVapp : x.st.latestUpsert).run(p.vc, p.vkey, p.vmId, t(p.vmName, 200),
      t(d.familyName), t(d.distroName), t(d.distroVersion), t(d.distroAddlVersion), t(d.prettyName), t(d.kernelVersion), t(d.buildNumber), t(d.architecture), t(d.bitness), t(d.cpeString),
      p.gos.parse, vappUnread ? VAPP_UNREAD : t(v?.name ?? null, 128), t(v?.vendor ?? null, 128), t(v?.version ?? null, 64), p.sig, confDetail, confAt, since, p.obs, now);
    next = { vmId: p.vmId, vmName: t(p.vmName, 200), sig: p.sig, since, obs: p.obs };
  } else {
    next = { vmId: p.vmId, vmName: t(p.vmName, 200), sig: p.prev.sig, since: p.prev.since, obs: p.prev.obs };
  }
  const apply = () => {
    const m = memOf(p.vc);
    const bv = byVm.get(p.vc);
    if (p.rekeyFrom) m.delete(p.rekeyFrom);
    m.set(p.vkey, next);
    // moref 가 바뀐 같은 VM(같은 instanceUuid) — 옛 vmId 가 이 열쇠를 가리키면 지운다.
    if (p.prev && p.prev.vmId && p.prev.vmId !== p.vmId && bv.get(p.prev.vmId) === (p.rekeyFrom || p.vkey)) bv.delete(p.prev.vmId);
    if (p.vmId) bv.set(p.vmId, p.vkey);
  };
  return { changed, apply };
}

/** REST 로 받은 vCenter — VM 에 instanceUuid · Tools 보고가 없다(열쇠를 믿을 수 없다 — 온전히 읽은 것으로 보지 않는다). */
function restVcIds(snap) {
  const out = new Set();
  for (const vc of snap?.vcenters || []) if (vc && vc.id != null && restCollected(vc)) out.add(String(vc.id));
  return out;
}

/**
 * 지워진 VM 의 최신 행 정리 — 범위는 osStore.pruneScopeOf 한 벌. 트랜잭션 하나(행 수는 지워진 VM 수 — 작다) · 메모리는 COMMIT 뒤에.
 * '있음' = 그 열쇠의 VM 이 스냅샷에 있다 **또는** 그 행의 vmId 가 스냅샷에 있고 그 VM 의 열쇠를 지금 모른다('vm:' — uuid 를 못 읽음 · 근거 없이 남긴다).
 *   vmId 가 있어도 그 VM 이 **다른 uuid** 를 말하면(moref 재사용) 이 행의 VM 은 없다.
 * @returns {{ removedVcenter:number, removedVm:number, keptUnread:number }}
 */
export function pruneLatest(x, snap, registryIds, unread) {
  const out = { removedVcenter: 0, removedVm: 0, keptUnread: 0 };
  const scope = pruneScopeOf(snap, { registryIds, unread });
  if (!scope) return out;
  const rest = restVcIds(snap);
  const keys = new Map();    // vc → Set(vkey)
  const ids = new Map();     // vc → Map(vmId → { key })
  for (const v of snap.vms || []) {
    if (!v || v.vcenterId == null) continue;
    const k = osKeyOf(v); if (!k) continue;
    const vc = String(v.vcenterId);
    if (!keys.has(vc)) { keys.set(vc, new Set()); ids.set(vc, new Map()); }
    keys.get(vc).add(k);
    if (v.id != null) ids.get(vc).set(t(String(v.id), 300), { key: k });
  }
  const del = [];
  for (const [vc, m] of mem) {
    for (const [vkey, e] of m) {
      if (!scope.known.has(vc)) { if (scope.registryKnown) { del.push([vc, vkey]); out.removedVcenter += 1; } else out.keptUnread += 1; continue; }
      if (keys.get(vc)?.has(vkey)) continue;
      const now = e?.vmId ? ids.get(vc)?.get(e.vmId) : undefined;
      // 그 vmId 의 VM 은 있는데 uuid 를 지금 못 읽는다 — 지우지 않는다(판단할 수 없다 · 반증 5회차 E1: 접근 불가가 vmcfg 갱신 주기보다 길면 보고 시각 근거가 사라지고
      //   이름은 바뀔 수 있다). 그 VM 이 다른 uuid 를 말하게 되면 그때 지운다. 남의 행에 **쓰는** 것(alias)은 따로 근거를 본다(sameVmEvidence) — 정리는 지우지 않는 쪽, 쓰기는 근거가 있는 쪽.
      if (now && isVmKey(now.key)) { out.keptUnread += 1; continue; }
      if (scope.complete.has(vc) && !rest.has(vc)) { del.push([vc, vkey]); out.removedVm += 1; continue; }
      out.keptUnread += 1;
    }
  }
  if (!del.length) return out;
  try {
    inTx(x, () => { for (const [vc, vkey] of del) x.st.latestDel.run(vc, vkey); });
  } catch (e) { mem = null; byVm = null; throw e; }
  for (const [vc, vkey] of del) {
    const m = mem.get(vc); const e = m?.get(vkey); m?.delete(vkey);
    const bv = byVm.get(vc); if (e?.vmId && bv?.get(e.vmId) === vkey) bv.delete(e.vmId);
    if (m && !m.size) { mem.delete(vc); byVm.delete(vc); }
  }
  return out;
}

/** 변경 이력 보관 정리(청크 + 양보 · 겹치지 않게). */
export async function pruneChanges(now = Date.now()) {
  const x = osDb();
  if (!x) return { deleted: 0 };
  const cut = now - CHANGE_KEEP_DAYS * 86_400_000;
  return changeFlight.run(cut, () => chunkedDelete(x.st.changePrune, [cut], { chunk: 5_000, label: 'os-change', turn: () => walWriteTurn(x.db) }));
}

/**
 * 기록 1회(자동 · 시험 공용). snap 을 넘기면 그것을 쓴다(시험).
 * @param {{ now?:number, snap?:object, prune?:boolean, registryIds?:string[]|null, unread?:Map<string,string> }} [o]
 */
export async function runOsRecordOnce({ now = Date.now(), snap = null, prune = false, registryIds, unread: unreadIn } = {}) {
  if (running) return { ok: false, skipped: true, reason: '이미 기록 중입니다.' };
  running = true;
  const started = Date.now();
  let r = null;
  try {
    r = await runInner({ now, snap: snap || store.get(), prune, registryIds, unreadIn });
    return r;
  } catch (e) {
    r = { ok: false, reason: String(e?.message || e).slice(0, 200) };
    console.warn(`[os-record] 기록 실패: ${r.reason}`);
    return r;
  } finally {
    running = false;
    lastRun = { at: now, ok: !!r && r.ok !== false, ms: Date.now() - started, ...(r?.idle === 'emergency-stop' ? { emergencyStop: true } : {}) };
    if (r && !r.skipped) lastResult = { at: now, ...r };
  }
}

async function runInner({ now, snap, prune, registryIds, unreadIn }) {
  const x = osDb();
  if (!x) return { ok: false, reason: `OS 기록 DB 사용 불가 — ${osDbError() || '열지 못했습니다'}` };
  if (!mem) loadMem(x);
  if (!snap || typeof snap !== 'object' || !Array.isArray(snap.vcenters)) return { ok: true, idle: 'no-inventory' };
  const unread = unreadIn instanceof Map ? unreadIn : samplingUnreadReasons(snap);
  if ([...unread.values()].includes('stopped')) return { ok: true, idle: 'emergency-stop', emergencyStop: true };
  const out = { ok: true, seen: 0, written: 0, changed: 0, rekeyed: 0 };
  const yieldNow = createYielder(15);
  // 같은 열쇠가 스냅샷에 두 번 있으면(instanceUuid 가 겹친 VM — 정상이면 없다) 그 열쇠는 쓰지 않는다(값이 번갈아 바뀌며 변경 이력이 쌓이지 않게).
  const keyCount = new Map();
  for (const vm of snap.vms || []) {
    if (!vm || vm.vcenterId == null) continue;
    const k = osKeyOf(vm); if (!k) continue;
    const kk = `${vm.vcenterId}\u0001${k}`;
    keyCount.set(kk, (keyCount.get(kk) || 0) + 1);
  }
  const plans = [];
  for (const vm of snap.vms || []) {
    const p = planVm(vm, prevFromMem, now);
    if (!p) continue;
    if (keyCount.get(`${p.vc}\u0001${p.vkey}`) > (p.alias ? 0 : 1)) { out.dupKeys = (out.dupKeys || 0) + 1; continue; }   // 대신 쓸 uuid 행을 지금 다른 VM 이 말하면 쓰지 않는다
    out.seen += 1; plans.push(p);
    if (plans.length >= CHUNK) { flush(x, plans, now, out); plans.length = 0; await yieldNow(); }
  }
  if (plans.length) flush(x, plans, now, out);
  if (prune) {
    await yieldNow();
    const ids = registryIds !== undefined ? registryIds : registryVcIds();
    const pr = pruneLatest(x, snap, ids, unread);
    if (pr.removedVcenter || pr.removedVm || pr.keptUnread) out.prune = pr;
  }
  let rows = 0; for (const m of mem.values()) rows += m.size;
  out.rows = rows;
  if (!snap.vcenters.length) out.idle = 'no-inventory';
  return out;
}

/** 계획 묶음을 트랜잭션 하나로 — 실패하면 메모리 사본을 버리고 던진다(다음 틱이 DB 에서 다시 채운다). */
function flush(x, plans, now, out) {
  const applies = [];
  let changed = 0; let written = 0; let rekeyed = 0;
  try {
    inTx(x, () => {
      for (const p of plans) {
        const w = writePlan(x, p, now);
        applies.push(w.apply);
        if (w.changed) changed += 1;
        if (p.rekeyFrom) rekeyed += 1;
        if (p.op === 'write') written += 1;
      }
    });
  } catch (e) {
    mem = null; byVm = null;
    throw e;
  }
  for (const a of applies) a();
  out.changed += changed; out.written += written; out.rekeyed += rekeyed;
}

/** 상태(서비스 점검 · 엣지 로그 표) — 쓰기 실패는 warn. */
export function osRecorderStatus() {
  const bad = lastRun && !lastRun.ok;
  return {
    running, intervalMs: TICK_MS, lastRun, lastResult,
    ...(bad ? { warn: true, warnText: String(lastResult?.reason || osDbError() || '기록 실패').slice(0, 200) } : {}),
    ...(lastRun?.emergencyStop ? { emergencyStop: true } : {}),
  };
}

export function startOsRecorder() {
  if (timer || isEdge()) return;
  timer = setInterval(async () => {
    if (running) return;
    ticks += 1;
    try {
      // vCenter 가 0 이어도 돈다 — 상태에 실행 기록을 남기고(서비스 점검 '한 번도 돌지 않음' 방지 · 5축 F11), 마지막 vCenter 를 지운 뒤의 행도 정리한다(반증 D5).
      if (!store.get()) return;
      await runOsRecordOnce({ prune: ticks % PRUNE_VM_EVERY === 0 });
      if (ticks % PRUNE_CHANGE_EVERY === 0) {
        const r = await pruneChanges();
        if (r?.deleted) console.log(`[os-record] 오래된 OS 변경 이력 ${r.deleted}행 정리(${CHANGE_KEEP_DAYS}일 보관)`);
      }
    } catch (e) {
      console.warn('[os-record] 기록 실패:', e?.message || e);
    }
  }, TICK_MS);
  timer.unref?.();
}

/* ------------------------------ 읽기(4단계 화면 · 시험) ------------------------------ */

/**
 * 스냅샷 VM 하나의 행 열쇠 — **쓰기와 같은 규칙**(반증 6회차 C1): uuid 를 지금 못 읽는 VM 은 그 vmId 가 가리키는 uuid 행(같은 VM 이라는 근거가 있을 때 — sameVmEvidence).
 * 4단계 화면은 표를 그대로 세지 말고 스냅샷 VM 마다 이 열쇠로 행을 붙여 센다(지워진 VM 의 남은 행 · 'vm:' 두 번째 행이 합계에 끼지 않게).
 */
export function osRowKeyOf(x, vm) {
  const k = osKeyOf(vm); if (!k || vm?.vcenterId == null) return null;
  if (!isVmKey(k) || vm.id == null) return k;
  if (!mem) loadMem(x);
  const vc = String(vm.vcenterId);
  const real = byVm.get(vc)?.get(t(String(vm.id), 300));
  const e = real ? mem.get(vc)?.get(real) : null;
  const gosAt = vm.gos && typeof vm.gos === 'object' ? ms(vm.gos.at) : null;
  return real && !isVmKey(real) && e && sameVmEvidence(e, typeof vm.name === 'string' ? t(vm.name, 200) : null, gosAt) ? real : k;
}
/** VM 하나의 최신 행(원문 칸) — 없으면 null. */
export function osLatestOf(vm) {
  const x = osDb(); if (!x) return null;
  const k = osRowKeyOf(x, vm); if (!k) return null;
  return x.st.latestOf.get(String(vm.vcenterId), k) ?? null;
}
/**
 * 요청 하나에서 여러 VM 의 최신 행을 읽는 함수(v3.71 5축 M6 — Summary 합계 · VM 목록: 꺼진 VM 수천 대가 점 조회 수천 번이 됐다).
 *   vCenter 마다 점 조회가 BATCH_AFTER 번을 넘으면 그 vCenter 의 행을 한 번에 읽어 둔다(몇 대만 필요한 큰 vCenter 를 통째로 읽지 않게). 행 규칙은 osLatestOf 와 같다(osRowKeyOf).
 */
const BATCH_AFTER = 20;
export function osLatestBatch() {
  const x = osDb(); if (!x) return null;   // DB 를 못 여는 중 — 함수 대신 null(받는 쪽이 이 결과를 스냅샷 기억에 넣지 않게 · 5축 2회차 N5)
  const perVc = new Map();   // vc → { n, rows: Map|null, noBatch }
  return (vm) => {
    const k = osRowKeyOf(x, vm); if (!k) return null;
    const vc = String(vm.vcenterId);
    let e = perVc.get(vc);
    if (!e) { e = { n: 0, rows: null, noBatch: false }; perVc.set(vc, e); }
    // 묶어 읽기가 던지면(잠금 · 손상) 빈 묶음을 남기지 않는다 — 그 요청의 나머지 VM 이 '행 없음' 으로 읽혀 표지 없이 '확인 안 됨' 이 되고 스냅샷 기억에 굳었다(디버깅 3회차).
    //   그 vCenter 는 VM 마다 점 조회로(던지면 부르는 쪽이 그 VM 을 '못 읽음' 으로 센다)
    if (!e.rows && !e.noBatch && (e.n += 1) > BATCH_AFTER) {
      try { const m = new Map(); for (const r of x.st.latestOfVc.all(vc)) m.set(r.vkey, r); e.rows = m; } catch { e.noBatch = true; }
    }
    return e.rows ? (e.rows.get(k) ?? null) : (x.st.latestOf.get(vc, k) ?? null);
  };
}
/**
 * v3.80(VM 성격 수동 지정 목록): 열쇠(vCenter id · instanceUuid)로 읽기 — 스냅샷에서 VM 이 사라졌어도 '마지막으로 본 날' · 지정 뒤 OS 가 바뀌었는가를 말한다.
 *   DB 를 못 여는 중이면 undefined(모름 — null 은 '행 없음').
 */
export function osLatestByKey(vc, vkey) {
  const x = osDb(); if (!x) return undefined;
  return x.st.latestOf.get(String(vc), String(vkey)) ?? null;
}
export function osChangesByKey(vc, vkey, limit = 50) {
  const x = osDb(); if (!x) return undefined;
  return x.st.changeOfVm.all(String(vc), String(vkey), Math.max(1, Math.min(500, Math.trunc(limit) || 50)));
}
/**
 * 한 열쇠의 변경 이력 가운데 since(ms) **뒤**의 것만(오래된 순) — 지정 목록 '지정한 뒤 OS 가 바뀜'(디버깅 2회차: 최근 50줄에서만 찾아 그보다 앞선 주 버전 변경이 묻혔다).
 *   저장소를 못 열면 undefined(모름). 상한은 넉넉히(한 VM 의 OS 변경이 이만큼 쌓일 일은 없다 — 넘으면 앞쪽만 본다).
 */
export const OS_CHANGES_SINCE_MAX = 5000;
export function osChangesSinceByKey(vc, vkey, since) {
  const x = osDb(); if (!x) return undefined;
  return x.st.changeOfVmSince.all(String(vc), String(vkey), Number(since) || 0, OS_CHANGES_SINCE_MAX);
}
/** 이 포탈이 엣지(중앙에 보고하는 법인 포탈)인가 — 기록기는 중앙에서만 돈다 · VM 성격 지정도 중앙에서만 받는다(v3.80 · 설계 §6). */
export const osOnEdge = () => isEdge();

/** VM 하나의 변경 이력(최근 순). */
export function osChangesOf(vm, limit = 50) {
  const x = osDb(); if (!x) return [];
  const k = osRowKeyOf(x, vm); if (!k) return [];
  return x.st.changeOfVm.all(String(vm.vcenterId), k, Math.max(1, Math.min(500, Math.trunc(limit) || 50)));
}

/** 시험용 — 메모리 사본 · 상태를 비운다. */
export function _resetOsRecorder() { mem = null; byVm = null; running = false; lastRun = null; lastResult = null; ticks = 0; changeFlight.reset?.(); }
/** 시험용 — 메모리 사본이 있는가(실패 뒤 버렸는지 확인). */
export function _osRecorderMemLoaded() { return mem != null; }

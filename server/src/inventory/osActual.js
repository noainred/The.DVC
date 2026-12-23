/**
 * inventory/osActual.js — Summary 'OS 종류 · 버전별 vCPU · 메모리 · 디스크 합계' 의 **실제 설치 OS** 기준 집계(실제 OS 4단계 · 시안 docs/design/real-os/Main.dc.html — 컨펌 2026-12-01).
 *
 * 판정은 한 벌만 쓴다(사본 금지): 종류 · 버전 = osIdentity.identifyOs · 확실한 판정 = osIdentity.confidentId · 지원 상태 · 분류 = osProbe.buildClassify ·
 *   보고 없음 사유 = osProbe.noDetailReason · 설정값과 다름 = osIdentity.configDiffers/configKindOf. 이 파일은 VM 을 골라 그 함수들에 넘기고 자원을 더할 뿐이다.
 *
 * 원문 선택(VM 마다 — docs/rules/vcenter.md v3.69.0 '4단계 화면이 정할 것'):
 *   ① 살아 있는 보고(vm.gos — parse ok · partial)가 **확실한 판정** 이면 그것.
 *   ② 아니면 저장소의 기준점(os-inventory.db vm_os_latest.conf_detail — 마지막으로 확실히 판정된 보고) — '마지막 확인 시각' 과 함께.
 *   ③ 기준점도 없으면 살아 있는 보고 그대로(확실하지 않음 — uncertain 으로 센다).
 *   ④ 살아 있는 보고가 없으면(재시작 직후 · Tools 가 멈춤 · REST 로 받은 vCenter) 저장소의 기준점 → 없으면 저장소 원문 → 없으면 '확인 안 됨'(사유별).
 *   v3.73(5단계): Tools 의 확실한 판정(①②)이 없으면 **게스트 조회 결과**(osStore — guestOf 주입)가 확실한 판정일 때 그것(src 'guest' · 마지막 성공 시각) —
 *   ③ 보다 앞. 확실하지 않은 게스트 결과는 Tools 원문(③ · 저장소 원문)도 없을 때만(uncertain).
 *   저장소 행은 스냅샷 VM 마다 osRecorder.osRowKeyOf 규칙으로 붙인다(latestOf 주입) — 표를 그대로 세지 않는다(지워진 VM 의 남은 행이 끼지 않게).
 * 못 읽은 자원(cpuCount · memMB · storageGB)은 0 으로 더하지 않고 따로 센다(vcenter/vmSums.js 와 같은 numOrNull 판정).
 * 데모로 채운 vCenter(vc.mock — DATA_SOURCE=auto 접속 실패)는 빼고 그 수를 밝힌다(점검 카드와 같은 규칙).
 */
import { identifyOs, identityInputKey, confidentId, configKindOf, configDiffers, configKindName, detailOfGuest } from './osIdentity.js';
import { buildClassify, makeLifeOf, noDetailReason, allocOut } from './osProbe.js';
import { LIFECYCLE_AS_OF } from './osLifecycle.js';
import { detailOfRow } from './osDb.js';
import { restCollected } from './vcSource.js';
import { natureOfVm, natureUuidOf, natureRevOf, natureDupKeys, natureKey } from './vmNature.js';   // v3.80 VM 성격 판정 한 벌(자동 판정 + 수동 지정 — Summary · VM 목록 · 점검 카드)
import { numOrNull } from '../util/numOrNull.js';

const WEEK_MS = 7 * 86_400_000;
export const POWER = Object.freeze(['all', 'on', 'off']);
export const KIND = Object.freeze(['all', 'vm', 'template']);
/** 성격: 전체 · 일반 VM 만 · 어플라이언스 · 시스템 VM 만(사용자 결정 2026-11-27 — 기본 전체). */
export const NATURE = Object.freeze(['all', 'general', 'special']);
/** VM 목록의 성격 필터 — '수동 지정만'(시안 real-os-nature ①)은 목록에만 있다(Summary 는 세 가지). */
export const NATURE_VM = Object.freeze([...NATURE, 'manual']);

const pick = (v, list) => (list.includes(v) ? v : list[0]);
const ms = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.trunc(v) : null);
const zero = () => ({ vcpu: 0, memMB: 0, diskGB: 0, vcpuUnknown: 0, memUnknown: 0, diskUnknown: 0 });
function addVm(acc, vm) {
  const c = numOrNull(vm.cpuCount); if (c == null) acc.vcpuUnknown += 1; else acc.vcpu += c;
  const m = numOrNull(vm.memMB); if (m == null) acc.memUnknown += 1; else acc.memMB += m;
  const d = numOrNull(vm.storageGB); if (d == null) acc.diskUnknown += 1; else acc.diskGB += d;
}
const allocOfVm = (vm) => ({ vcpu: numOrNull(vm.cpuCount), memMB: numOrNull(vm.memMB), diskGB: numOrNull(vm.storageGB) });

function confOfRow(r) {
  if (!r || typeof r.conf_detail !== 'string' || !r.conf_detail) return null;
  try { const d = JSON.parse(r.conf_detail); return d && typeof d === 'object' && !Array.isArray(d) ? d : null; } catch { return null; }
}

/**
 * 스냅샷 하나에 대한 원문 고르기 기억(v3.71 5축 M6) — Summary 합계(URL · 범위마다)와 VM 목록이 같은 스냅샷에서 VM 마다 한 번만 고르게 한다.
 * 스냅샷 객체가 바뀌면(다음 수집) 새 기억 — 저장소(기록기 60초 틱)의 변화는 길어야 한 수집 주기 늦게 보인다. 스냅샷이 사라지면 함께 사라진다(WeakMap).
 */
const _pickMemoBySnap = new WeakMap();
export function pickMemoFor(snap) {
  if (!snap || typeof snap !== 'object') return null;
  let m = _pickMemoBySnap.get(snap);
  if (!m) { m = new Map(); _pickMemoBySnap.set(snap, m); }
  return m;
}
/** 기억 열쇠 — REST 표지 + vCenter + VM id. id 가 없는 VM 은 기억하지 않는다(null — 반증 2회차: 'd|undefined' 하나로 겹쳐 서로 다른 VM 의 판정이 섞였다). */
const memoKey = (vm, vi) => (vm?.id == null || vm.id === '' ? null : `${vi?.rest ? 'r' : 'd'}|${String(vm.vcenterId ?? '')}|${vm.id}`);

/**
 * VM 하나의 판정 원문 고르기(머리 주석 ①~④) — 합계(buildOsActual)와 VM 목록(buildOsActualVms)이 같은 함수를 쓴다.
 * @returns {{ id:object|null, detail:object|null, src:'live'|'stored'|'guest'|null, at:number|null, uncertain:boolean, liveUnsure:boolean, newerUnsure:boolean, appliance:boolean, managed:boolean, row:object|null, product:object|null }}
 */
export function pickVmOs(vm, vi, { latestOf = null, guestOf = null, identify = identifyOs } = {}) {
  const g = !vi?.rest && vm.gos && typeof vm.gos === 'object' ? vm.gos : null;
  const liveOk = !!(g && (g.parse === 'ok' || g.parse === 'partial') && g.detailed && typeof g.detailed === 'object' && !Array.isArray(g.detailed));
  let rowErr = false;   // 저장소 읽기가 던졌다(잠금 등) — 이 결과는 스냅샷 기억에 넣지 않는다(반증 2회차 — 실패가 스냅샷 동안 굳지 않게)
  let row; const rowOf = () => { if (row === undefined) { try { row = latestOf ? latestOf(vm) : null; } catch { row = null; rowErr = true; } } return row; };
  // v3.73(실제 OS 5단계 — 설계 §4 ②): 게스트 조회 결과(osStore — os-release · Win32_OperatingSystem)는 Tools 보고로 확인되지 않은 VM 의 보완 출처다.
  let gd; const guestDetail = () => { if (gd === undefined) { let r = null; try { r = guestOf ? guestOf(vm) : null; } catch { r = null; } gd = r ? { detail: detailOfGuest(r), at: ms(r.okAt) } : null; if (gd && !gd.detail) gd = null; } return gd; };
  let detail = null; let src = null; let at = null; let uncertain = false;
  let rawUnsure = false;
  let liveUnsure = false;   // v3.71(반증 C): 지금 살아 있는 보고가 **있지만** 확실하지 않아 저장소의 마지막 확실한 판정을 썼다('지금 보고 없음' 과 다르다 — vcenter.md 4단계 표지)
  if (liveOk && confidentId(identify(g.detailed))) { detail = g.detailed; src = 'live'; at = ms(g.at); }
  else {
    const r = rowOf();
    const conf = confOfRow(r);
    const gq = conf ? null : guestDetail();
    if (conf) {
      detail = conf; src = 'stored'; at = ms(r.conf_at); liveUnsure = liveOk;
      // 살아 있는 보고는 없고 저장소의 **더 새로운** 원문이 확실하지 않은 경우도 '최근 보고 형식 불완전 — 마지막 확실한 판정'(5축 M3)
      if (!liveOk) { const raw = detailOfRow(r); const ra = ms(r.observed_at); rawUnsure = !!(raw && ra != null && (at == null || ra > at) && !confidentId(identify(raw))); }
      // v3.73(반증 D 2회차 B1): 지금 · 그 뒤 보고가 확실하지 않아 옛 기준점을 쓰는 VM 은 게스트 조회 대상이다(osScanner.toolsCoversVm) — 그 결과가 **기준점보다 새롭고 확실하면**
      //   그것을 쓴다(제자리 업그레이드: 기준점 CentOS 7 · 게스트 조회 Rocky 9.4 — 조회는 하고 화면은 옛 기준점을 보이던 어긋남).
      if (liveUnsure || rawUnsure) {
        const gx = guestDetail();
        if (gx && gx.at != null && (at == null || gx.at > at) && confidentId(identify(gx.detail))) { detail = gx.detail; src = 'guest'; at = gx.at; liveUnsure = false; rawUnsure = false; }
      }
    }
    else if (gq && confidentId(identify(gq.detail))) { detail = gq.detail; src = 'guest'; at = gq.at; }
    else if (liveOk) { detail = g.detailed; src = 'live'; at = ms(g.at); uncertain = true; }
    else if (r && detailOfRow(r)) { detail = detailOfRow(r); src = 'stored'; at = ms(r.observed_at); uncertain = true; }
    else if (gq) { detail = gq.detail; src = 'guest'; at = gq.at; uncertain = true; }
  }
  const r = src === 'stored' ? rowOf() : null;
  // 제품 정보(자동 판정)는 원문 출처와 떼어 읽는다 — 살아 있는 보고가 제품 정보를 실었으면 그것, 원문이 살아 있는 보고(live)면 '없음',
  //   그 밖(저장소 · 게스트 조회 · 원문 없음)은 저장소의 마지막 제품 정보(디버깅 2회차: 꺼진 어플라이언스의 원문이 게스트 조회면 저장된 제품 정보를 버려 '일반 VM' · 지원 종료로 바뀌었다)
  const pr = g?.vapp || src === 'live' ? null : rowOf();
  const product = g?.vapp ? { name: g.vapp.name || null, vendor: g.vapp.vendor || null, version: g.vapp.version || null }
    : (pr?.vapp_name || pr?.vapp_vendor ? { name: pr.vapp_name || null, vendor: pr.vapp_vendor || null, version: pr.vapp_version || null } : null);
  const mb = vm.cfg && typeof vm.cfg === 'object' ? vm.cfg.managedBy : null;
  // appliance 는 **자동 판정**(제품 정보)뿐이다 — 수동 지정을 더한 판정은 vmNature.natureOfVm(부르는 쪽 · v3.80). 이 결과는 스냅샷 기억에 들어가므로 지정을 섞지 않는다(지정은 저장 즉시 바뀐다).
  return { id: detail ? identify(detail) : null, detail, src, at, uncertain, liveUnsure, newerUnsure: liveUnsure || rawUnsure, rowErr, appliance: !!product, managed: !!(mb && (mb.extensionKey || mb.type)), row: r, product };
}

/**
 * @param {object[]} vms 범위로 이미 거른 스냅샷 VM(라우트가 scopedVcenterIds 교집합을 먼저 건다)
 * @param {object[]} vcenters 같은 범위의 스냅샷 vCenter
 * @param {{ now?:number, latestOf?:(vm:object)=>object|null, guestOf?:(vm:object)=>object|null, power?:string, kind?:string, nature?:string, fleetVms?:object[] }} [opt]
 *   fleetVms · fleetVcenters — 함대 최신 마이너를 볼 VM 과 그 vCenter(사용자 범위 전체 · 요청 필터 전 — VM 목록과 같은 집합). 주지 않으면 vms 전체(전원 · 종류 · 성격 필터 전).
 */
export function buildOsActual(vms, vcenters = [], { now = Date.now(), latestOf = null, guestOf = null, power = 'all', kind = 'all', nature = 'all', fleetVms = null, fleetVcenters = [], memo = null, natures = null, natureSameOut = null } = {}) {
  const f = { power: pick(power, POWER), kind: pick(kind, KIND), nature: pick(nature, NATURE) };
  // natureSameOut(Set) — 자동 판정과 같은 지정의 열쇠(VM 이 함대에 있는 것만 · 필터 전). Summary 의 '다시 확인' 수가 정리 대상을 빼게(지정 목록과 같은 판정 — 디버깅 1회차)
  const noteSame = (nat) => { if (natureSameOut instanceof Set && nat?.same && nat.entry) natureSameOut.add(natureKey(String(nat.entry.vcenterId), nat.entry.uuid)); };
  const vcInfo = new Map();
  for (const vc of Array.isArray(vcenters) ? vcenters : []) {
    if (!vc || vc.id == null) continue;
    vcInfo.set(String(vc.id), { mock: vc.mock === true, rest: restCollected(vc) });
  }
  const idMemo = new Map();
  const identify = (d) => { const k = identityInputKey(d); if (!idMemo.has(k)) idMemo.set(k, identifyOs(d)); return idMemo.get(k); };
  const entries = [];
  const total = zero(); let totalVms = 0;
  const source = { live: 0, stored: 0, storedSure: 0, storedLiveUnsure: 0, guest: 0, uncertain: 0, reasons: {} };
  const un = { vms: 0, alloc: zero(), config: new Map() };
  let mockSkipped = 0;
  const fleet = [];
  // v3.80: 확인된 VM 가운데 수동 지정으로 성격이 정해진 수 — 어플라이언스 칸의 '자동 판정 N · 수동 지정 M' · 일반 VM 으로 지정한 수(경고 수에 든다)
  const manualCount = { appliance: 0, general: 0 };
  // 같은 VM 을 함대 · 합계에서(그리고 같은 스냅샷의 다른 요청에서) 두 번 고르지 않게. 저장소를 못 읽는 중(latestOf 없음)의 결과는 스냅샷 기억에 넣지 않는다
  //   (그 스냅샷 동안 저장소에 기대는 VM 이 '확인 안 됨' 으로 굳지 않게 — 5축 2회차 N5).
  const pickMemo = memo instanceof Map && typeof latestOf === 'function' ? memo : new Map();
  const dupKeys = natures instanceof Map && natures.size ? natureDupKeys(fleetVms || vms) : null;   // 반증 E B1 — 겹친 고유 ID 는 지정을 붙이지 않는다
  const rowErrVms = new Set();   // 저장소 조회가 던진 VM — 응답에 storeReadErrors 로(그 VM 이 '확인 안 됨' 으로 옮겨 간 까닭 · 디버깅 2회차)
  const choose = (vm, vi) => {
    const k = memoKey(vm, vi);
    let p = k == null ? null : pickMemo.get(k);
    if (!p) { p = pickVmOs(vm, vi, { latestOf, guestOf, identify }); if (k != null && !p.rowErr) pickMemo.set(k, p); }
    if (p.rowErr) rowErrVms.add(String(vm.id));
    return p;
  };
  if (fleetVms) {
    const fvi = new Map();
    for (const vc of Array.isArray(fleetVcenters) ? fleetVcenters : []) if (vc && vc.id != null) fvi.set(String(vc.id), { mock: vc.mock === true, rest: restCollected(vc) });
    for (const vm of Array.isArray(fleetVms) ? fleetVms : []) {
      if (!vm || typeof vm !== 'object') continue;
      // 모르는 vCenter 의 VM 은 함대에 넣지 않는다(데모 표지를 모르면 데모 VM 이 섞인다 — 반증 2회차 · fleetVcenters 를 주지 않은 호출)
      const vi = vcInfo.get(String(vm.vcenterId ?? '')) || fvi.get(String(vm.vcenterId ?? ''));
      if (!vi || vi.mock) continue;
      const p = choose(vm, vi);
      const fn = natureOfVm(vm, p.product, natures, dupKeys); noteSame(fn);
      if (p.id) fleet.push({ id: p.id, template: !!vm.template, appliance: fn.appliance });
    }
  }
  for (const vm of Array.isArray(vms) ? vms : []) {
    if (!vm || typeof vm !== 'object') continue;
    const vi = vcInfo.get(String(vm.vcenterId ?? ''));
    if (!vi) continue;   // 넘겨받은 vCenter 목록에 없는 VM 은 세지 않는다(VM 목록과 같은 규칙 · 반증 3회차 — 스냅샷 불변조건에 기대지 않게)
    if (vi.mock) { mockSkipped += 1; continue; }
    const on = vm.powerState === 'POWERED_ON';
    // 함대 집합은 전원 · 종류 · 성격 필터 전(필터가 '최신 마이너 아님' 판정을 바꾸지 않게 — v3.71 반증 B)
    const picked = choose(vm, vi);
    const nat = natureOfVm(vm, picked.product, natures, dupKeys);   // v3.80: 수동 지정을 더한 성격(합계 · 목록 · 점검 카드 같은 판정)
    if (!fleetVms) noteSame(nat);
    if (!fleetVms && picked.id) fleet.push({ id: picked.id, template: !!vm.template, appliance: nat.appliance });
    if (f.power === 'on' && !on) continue;
    if (f.power === 'off' && on) continue;
    if (f.kind === 'vm' && vm.template) continue;
    if (f.kind === 'template' && !vm.template) continue;
    const { id: id0, src, at, uncertain, liveUnsure, managed } = picked;
    const { appliance } = nat;
    if (f.nature === 'general' && (appliance || managed)) continue;
    if (f.nature === 'special' && !(appliance || managed)) continue;
    totalVms += 1; addVm(total, vm);
    const id = id0;
    if (!id) {
      const why = vi.rest ? 'restFallback' : noDetailReason(vm);
      source.reasons[why] = (source.reasons[why] || 0) + 1;
      un.vms += 1; addVm(un.alloc, vm);
      const ck = configKindOf(vm.guestOS);
      const key = ck?.kind || 'unknown';
      const e = un.config.get(key) || { kind: key, name: configKindName(ck), count: 0 };
      e.count += 1; un.config.set(key, e);
      continue;
    }
    source[src] += 1; if (uncertain) source.uncertain += 1; if (liveUnsure) source.storedLiveUnsure += 1;
    if (src === 'stored' && !uncertain) source.storedSure += 1;   // 반증 3회차: 저장소의 **확실한** 판정(기준점)만 — 불확실한 저장 원문은 '확실하지 않은 판정' 에만 센다(두 번 세지 않게)
    // 미래 시각(엣지 · vCenter 시계가 앞섬)은 나이를 모른다(점검 카드 29회차 규칙 'at <= now' 와 같다 — v3.71 반증 B S6)
    const age = at != null && at <= now ? now - at : null;
    // 판정을 **바꾼** 지정만 센다(자동 판정과 같은 지정은 정리 대상 — 수에 넣으면 '제품 정보로 판정 N' 이 줄고 '제품 정보가 있지만 넣음' 이 거짓이 됐다 · 디버깅 1회차)
    if (nat.manual && !nat.same) manualCount[nat.manual] += 1;
    entries.push({ id, on, template: !!vm.template, appliance, managed, manual: nat.manual && !nat.same ? nat.manual : null, old: age != null && age >= WEEK_MS, ageUnknown: age == null,
      diff: configDiffers(id, configKindOf(vm.guestOS)), alloc: allocOfVm(vm) });
  }
  const classify = buildClassify(entries, now, { fleetEntries: fleet });
  const s = classify.summary;
  // 지원 상태 요약 칸(시안 4칸) — 일반 VM 기준(어플라이언스는 따로 — 사용자 결정 2026-12-01 ①). 칸마다 대수 · 종류/버전 상위.
  const tops = { ended: new Map(), standardEnded: new Map(), notLatestMinor: new Map() };
  for (const k of classify.kinds) for (const v of k.versions) for (const st of Object.keys(tops)) if (v.status?.[st]) tops[st].set(`${k.name} ${v.version ?? ''}`.trim(), (tops[st].get(`${k.name} ${v.version ?? ''}`.trim()) || 0) + v.status[st]);
  const topOf = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([name, count]) => ({ name, count }));
  return {
    asOf: classify.asOf, filters: f, vms: totalVms, alloc: allocOut(total, totalVms), mockSkipped, ...(rowErrVms.size ? { storeReadErrors: rowErrVms.size } : {}),
    source,
    support: { ended: s.ended, standardEnded: s.standardEnded, notLatestMinor: s.notLatestMinor, appliance: s.appliance, manual: manualCount,
      top: { ended: topOf(tops.ended), standardEnded: topOf(tops.standardEnded), notLatestMinor: topOf(tops.notLatestMinor) } },
    classify,
    unconfirmed: { vms: un.vms, alloc: allocOut(un.alloc, un.vms), config: [...un.config.values()].sort((a, b) => b.count - a.count) },
  };
}

/** VM 목록 상한(응답 크기 — 화면은 걸러 본다 · 내보내기는 같은 상한). */
export const VM_LIST_MAX = 10_000;
/** VM 목록 칩(시안 ② VmList) — 지원 상태 · 설정값과 다름 · 확인 안 됨. 종류 칩은 kind 로 따로. */
export const VM_CHIPS = Object.freeze(['all', 'ended', 'standardEnded', 'notLatestMinor', 'configDiff', 'unconfirmed', 'manual']);   // v3.80 'manual' — 수동 지정한 VM

/**
 * Guest OS 도구의 실제 설치 OS VM 목록(실제 OS 4단계 · 시안 docs/design/real-os/VmList.dc.html — 컨펌 2026-12-01).
 *   판정은 합계와 같은 함수(pickVmOs · makeLifeOf — 함대 최신 마이너도 같은 VM 집합으로) — 목록의 상태와 Summary 합계의 상태가 어긋나지 않게.
 *   어플라이언스는 지원 상태 대신 '제조사 관리'(사용자 결정 2026-12-01 ①) · 확인 안 됨은 '판정 안 함' + 사유.
 * @param {{ now?:number, latestOf?:Function, vcNames?:Map<string,string>, chip?:string, kind?:string, version?:string, nature?:string, vcenterId?:string, q?:string, limit?:number }} [o]
 */
export function buildOsActualVms(vms, vcenters = [], { now = Date.now(), latestOf = null, guestOf = null, memo = null, vcNames = new Map(), chip = 'all', kind = '', version = '', nature = 'all', vcenterId = '', q = '', limit = VM_LIST_MAX, natures = null, manualDetail = false } = {}) {
  const vcInfo = new Map();
  for (const vc of Array.isArray(vcenters) ? vcenters : []) if (vc && vc.id != null) vcInfo.set(String(vc.id), { mock: vc.mock === true, rest: restCollected(vc) });
  const idMemo = new Map();
  const identify = (d) => { const k = identityInputKey(d); if (!idMemo.has(k)) idMemo.set(k, identifyOs(d)); return idMemo.get(k); };
  const picked = [];
  let rowErrs = 0;   // 저장소 조회가 던진 VM 수 — 응답에 storeReadErrors(디버깅 2회차)
  const dupKeys = natureDupKeys(vms);   // 반증 E B1 — 겹친 고유 ID 는 지정을 붙이지 않고 지정할 수도 없다(noKey)
  for (const vm of Array.isArray(vms) ? vms : []) {
    if (!vm || typeof vm !== 'object') continue;
    const vi = vcInfo.get(String(vm.vcenterId ?? ''));
    if (!vi || vi.mock) continue;   // 넘겨받은 vCenter 목록에 없는 VM · 데모 vCenter 는 세지 않는다(합계와 같은 규칙 · 반증 3회차)
    const mk = memoKey(vm, vi);
    const useMemo = memo instanceof Map && typeof latestOf === 'function' && mk != null;   // 5축 2회차 N5 · 반증 2회차 — 합계와 같은 규칙
    let p = useMemo ? memo.get(mk) : null;
    if (!p) { p = pickVmOs(vm, vi, { latestOf, guestOf, identify }); if (useMemo && !p.rowErr) memo.set(mk, p); }
    if (p.rowErr) rowErrs += 1;
    picked.push({ vm, vi, p, nv: natureOfVm(vm, p.product, natures, dupKeys) });   // v3.80 성격 = 자동 판정 + 수동 지정(합계와 같은 함수) — 이름 nv: 아래 성격 필터 값(nat)을 가리지 않게(5축 H1 — 가려서 필터가 늘 거짓이었다)
  }
  // 지원 상태 — 합계와 같은 판정(함대 최신 마이너는 이 범위의 VM 으로)
  const entries = picked.filter((x) => x.p.id).map((x) => ({ id: x.p.id, template: !!x.vm.template, appliance: x.nv.appliance }));
  const lifeOf = makeLifeOf(entries, now);
  const ch = pick(chip, VM_CHIPS); const nat = pick(nature, NATURE_VM);
  const needle = typeof q === 'string' ? q.trim().toLowerCase().slice(0, 100) : '';
  const counts = { all: 0, ended: 0, standardEnded: 0, notLatestMinor: 0, configDiff: 0, unconfirmed: 0, manual: 0 };
  const byKind = new Map();
  const items = [];
  for (const { vm, vi, p, nv } of picked) {
    const id = p.id;
    // v3.80: 어플라이언스도 '일반 VM 이라면' 의 지원 상태를 함께 싣는다(generalStatus — 화면이 성격을 바꾸기 전에 경고 수가 어떻게 바뀌는지 미리 보인다)
    const life = id ? lifeOf(id) : null;
    const status = !id ? null : nv.appliance ? 'vendor' : life?.status || null;
    const cfgKind = configKindOf(vm.guestOS);
    const diff = id ? configDiffers(id, cfgKind) : null;
    const natureOf = nv.appliance ? 'appliance' : p.managed ? 'system' : 'general';
    // 칩 개수는 범위 · 성격 · vCenter · 이름 거르기 뒤, 칩 · 종류 · 버전 거르기 전(칩을 눌러도 다른 칩 수가 바뀌지 않게)
    if (nat === 'general' && natureOf !== 'general') continue;
    if (nat === 'special' && natureOf === 'general') continue;
    if (nat === 'manual' && !nv.manual) continue;
    if (vcenterId && String(vm.vcenterId) !== String(vcenterId)) continue;
    if (needle && !String(vm.name || '').toLowerCase().includes(needle)) continue;
    counts.all += 1;
    if (!id) counts.unconfirmed += 1;
    if (status === 'ended' || status === 'standardEnded' || status === 'notLatestMinor') counts[status] += 1;
    if (diff === true) counts.configDiff += 1;
    if (nv.manual) counts.manual += 1;
    if (id) { const kk = id.kind || `?${id.kindName}`; const e = byKind.get(kk) || { kind: kk, name: id.kindName, count: 0 }; e.count += 1; byKind.set(kk, e); }
    if (ch === 'unconfirmed' && id) continue;
    if (ch === 'configDiff' && diff !== true) continue;
    if (ch === 'manual' && !nv.manual) continue;
    if ((ch === 'ended' || ch === 'standardEnded' || ch === 'notLatestMinor') && status !== ch) continue;
    if (kind && (!id || (id.kind || `?${id.kindName}`) !== kind)) continue;
    if (version && (!id || String(id.version ?? '') !== version)) continue;
    const d = p.detail || {};
    items.push({
      id: vm.id, name: vm.name || '', vcenterId: vm.vcenterId, vcenterName: vcNames.get(String(vm.vcenterId)) || null, powerState: vm.powerState || null, template: !!vm.template,
      os: id ? id.kindName : null, kind: id ? (id.kind || null) : null, version: id ? (id.version ?? null) : null,
      kernel: typeof d.kernelVersion === 'string' ? d.kernelVersion : null, build: id?.build ?? null, point: id?.point ?? null,
      status, end: nv.appliance ? null : life?.end || null,   // v3.71(5축 M5): 화면이 쓰지 않는 칸(reported · statusNote)은 싣지 않는다 — 7천 VM 응답 3MB
      ...(nv.appliance && life?.status ? { generalStatus: life.status } : {}),
      configOs: typeof vm.guestOS === 'string' && vm.guestOS && vm.guestOS.toLowerCase() !== 'unknown' ? vm.guestOS : null, configDiffers: diff,
      nature: natureOf, product: nv.product,
      // v3.80 수동 지정 — 지정한 성격 · 판(rev 는 라우트가 지정 목록에서 붙인다) · 자동 판정(다르면 화면이 '자동 판정은 …' 으로 보인다). 지정할 수 없는 VM 은 noKey(고유 ID 없음 · REST)
      ...(nv.manual ? { manual: nv.manual, auto: nv.auto, autoProduct: nv.autoProduct, manualRev: natureRevOf(nv.entry), manualAt: nv.entry.at,
        ...(manualDetail ? { manualBy: nv.entry.by || null, manualReason: nv.entry.reason || '' } : {}) } : {}),
      // 지정 열쇠(고유 ID) — 관리자 판본에만 싣는다: 화면이 본 VM 과 저장되는 VM 이 같은지 서버가 대조한다(반증 E B2 — moref 를 다시 받은 VM 에 지정이 붙었다)
      ...(vi.rest || !natureUuidOf(vm) ? { noKey: true } : dupKeys && dupKeys.has(natureKey(String(vm.vcenterId), natureUuidOf(vm))) ? { dupKey: true } : manualDetail ? { uuid: natureUuidOf(vm) } : {}),   // 겹친 고유 ID 는 dupKey(이유 글이 다르다 — 5축 2회차 N4)
      source: p.src, observedAt: p.at, uncertain: p.uncertain, liveUnsure: p.liveUnsure, newerUnsure: p.newerUnsure,
      reason: id ? null : (vi.rest ? 'restFallback' : noDetailReason(vm)),
    });
  }
  items.sort((a, b) => String(a.vcenterName || a.vcenterId).localeCompare(String(b.vcenterName || b.vcenterId)) || String(a.name).localeCompare(String(b.name)));
  const cap = Math.max(1, Math.min(VM_LIST_MAX, Math.trunc(Number(limit)) || VM_LIST_MAX));
  return { asOf: LIFECYCLE_AS_OF, chip: ch, nature: nat, counts, kinds: [...byKind.values()].sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name))),
    total: items.length, items: items.slice(0, cap), omitted: Math.max(0, items.length - cap), ...(rowErrs ? { storeReadErrors: rowErrs } : {}) };
}

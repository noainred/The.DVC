/**
 * inventory/osActual.js — Summary 'OS 종류 · 버전별 vCPU · 메모리 · 디스크 합계' 의 **실제 설치 OS** 기준 집계(실제 OS 4단계 · 시안 docs/design/real-os/Main.dc.html — 컨펌 2026-12-01).
 *
 * 판정은 한 벌만 쓴다(사본 금지): 종류 · 버전 = osIdentity.identifyOs · 확실한 판정 = osIdentity.confidentId · 지원 상태 · 분류 = osProbe.buildClassify ·
 *   보고 없음 사유 = osProbe.noDetailReason · 설정값과 다름 = osIdentity.configDiffers/configKindOf. 이 파일은 VM 을 골라 그 함수들에 넘기고 자원을 더할 뿐이다.
 *
 * 원문 선택(VM 마다 — docs/rules/vcenter.md v3.69.0 '4단계 화면이 정할 것'):
 *   ① 살아 있는 보고(vm.gos — parse ok · partial)가 **확실한 판정** 이면 그것.
 *   ② 아니면 저장소의 기준점(os-inventory.db vm_os_latest.conf_detail — 마지막으로 확실히 판정된 보고) — '마지막 확인 시각' 과 함께.
 *      게스트 조회 결과가 그 기준점보다 **새롭고 확실하면** 그것(보고가 끊긴 VM 도 — 디버깅 4회차).
 *   ③ 기준점도 없으면 살아 있는 보고 그대로(확실하지 않음 — uncertain 으로 센다).
 *   ④ 살아 있는 보고가 없으면(재시작 직후 · Tools 가 멈춤 · REST 로 받은 vCenter) 저장소의 기준점 → 없으면 저장소 원문 → 없으면 '확인 안 됨'(사유별).
 *   v3.73(5단계): Tools 의 확실한 판정(①②)이 없으면 **게스트 조회 결과**(osStore — guestOf 주입)가 확실한 판정일 때 그것(src 'guest' · 마지막 성공 시각) —
 *   ③ 보다 앞. 확실하지 않은 게스트 결과는 Tools 원문(③ · 저장소 원문)도 없을 때만(uncertain).
 *   저장소 행은 스냅샷 VM 마다 osRecorder.osRowKeyOf 규칙으로 붙인다(latestOf 주입) — 표를 그대로 세지 않는다(지워진 VM 의 남은 행이 끼지 않게).
 * 못 읽은 자원(cpuCount · memMB · storageGB)은 0 으로 더하지 않고 따로 센다(vcenter/vmSums.js 와 같은 numOrNull 판정).
 * 데모로 채운 vCenter(vc.mock — DATA_SOURCE=auto 접속 실패)는 빼고 그 수를 밝힌다(점검 카드와 같은 규칙).
 */
import { identifyOs, identityInputKey, confidentId, configKindOf, configDiffers, configKindName, detailOfGuest, labelOfIdentity } from './osIdentity.js';
import { buildClassify, makeLifeOf, noDetailReason, allocOut } from './osProbe.js';
import { LIFECYCLE_AS_OF } from './osLifecycle.js';
import { detailOfRow } from './osDb.js';
import { restCollected } from './vcSource.js';
import { natureOfVm, natureUuidOf, natureRevOf, natureDupKeys, natureKey, autoProductOf, decideNature, SEEN_OS_MAX } from './vmNature.js';   // v3.80 VM 성격 판정 한 벌(자동 판정 + 수동 지정 — Summary · VM 목록 · 점검 카드)
import { numOrNull } from '../util/numOrNull.js';
import { cleanLine } from '../util/visibleText.js';

const WEEK_MS = 7 * 86_400_000;
export const POWER = Object.freeze(['all', 'on', 'off']);
export const KIND = Object.freeze(['all', 'vm', 'template']);
/** 성격: 전체 · 일반 VM 만 · 어플라이언스 · 시스템 VM 만(사용자 결정 2026-11-27 — 기본 전체). */
export const NATURE = Object.freeze(['all', 'general', 'special']);
/** VM 목록의 성격 필터 — '수동 지정만'(시안 real-os-nature ①)은 목록에만 있다(Summary 는 세 가지). */
export const NATURE_VM = Object.freeze([...NATURE, 'manual']);

/** Summary 경고 카드 셋(지원 종료 · 표준 지원 종료 · 최신 마이너 아님) — 일반 VM 이 이 상태면 경고 수에 든다. */
export const WARN_STATUS = Object.freeze(['ended', 'standardEnded', 'notLatestMinor']);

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
/** VM 하나의 성격 — 고른 OS 근거(p) + 수동 지정. REST 로 받는 vCenter 에는 지정을 붙이지 않는다(고유 ID 가 오지 않는다) — 목록의 noKey · 지정 목록의 restNoKey 와 같은 답. */
const natureIn = (vm, vi, p, natures, dupKeys) => natureOfVm(vm, p.product, vi?.rest ? null : natures, dupKeys);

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
      // v3.73(반증 D 2회차 B1): 저장된 기준점을 쓰는 VM 은 게스트 조회 결과가 **기준점보다 새롭고 확실하면** 그것을 쓴다(제자리 업그레이드: 기준점 CentOS 7 · 게스트 조회 Rocky 9.4 — 조회는 하고
      //   화면은 옛 기준점을 보이던 어긋남). 디버깅 4회차: 지금 보고가 확실하지 않을 때만 견줘, 보고가 아예 끊긴 VM 은 엣지가 새로 조회해 올린 결과를 두고 옛 기준점을 계속 보였다.
      const gx = guestDetail();
      if (gx && gx.at != null && (at == null || gx.at > at) && confidentId(identify(gx.detail))) { detail = gx.detail; src = 'guest'; at = gx.at; liveUnsure = false; rawUnsure = false; }
    }
    else if (gq && confidentId(identify(gq.detail))) { detail = gq.detail; src = 'guest'; at = gq.at; }
    else if (liveOk) { detail = g.detailed; src = 'live'; at = ms(g.at); uncertain = true; }
    else if (r && detailOfRow(r)) { detail = detailOfRow(r); src = 'stored'; at = ms(r.observed_at); uncertain = true; }
    else if (gq) { detail = gq.detail; src = 'guest'; at = gq.at; uncertain = true; }
  }
  const r = src === 'stored' ? rowOf() : null;
  // 제품 정보(자동 판정)는 원문 출처와 떼어 읽는다 — vmNature.autoProductOf 하나(점검 카드와 같은 규칙 · undefined = 읽지 못함: '없음' 이 아니다 · 디버깅 3회차)
  const product = autoProductOf(g, rowOf);
  const mb = vm.cfg && typeof vm.cfg === 'object' ? vm.cfg.managedBy : null;
  // appliance 는 **자동 판정**(제품 정보)뿐이다 — 수동 지정을 더한 판정은 vmNature.natureOfVm(부르는 쪽 · v3.80). 이 결과는 스냅샷 기억에 들어가므로 지정을 섞지 않는다(지정은 저장 즉시 바뀐다).
  return { id: detail ? identify(detail) : null, detail, src, at, uncertain, liveUnsure, newerUnsure: liveUnsure || rawUnsure, rowErr, appliance: !!product, managed: !!(mb && (mb.extensionKey || mb.type)), row: r, product };
}

/**
 * 지금 화면이 이 VM 을 무엇으로 보이는가(pickVmOs 결과에서) — 지정 항목에 적는 '지정할 때 본 OS · 자동 판정'(natureManual) 과 지정 목록 · Summary 가 견주는 '지금' 이 이 함수 하나다.
 *   label — 판정 열쇠(osIdentity.labelOfIdentity · **확실한 판정만** — 못 읽음 · 불확실은 null) · src — 'tools'(살아 있는 보고 · 저장된 보고) | 'guest'(게스트 조회) ·
 *   auto — 자동 판정('appliance' | 'general' | null 제품 정보를 읽지 못함)
 * @returns {{ auto:'appliance'|'general'|null, label:string|null, src:'tools'|'guest'|null }}
 */
export function seenOf(p) {
  const label = p.id && !p.uncertain ? cleanLine(labelOfIdentity(p.id)).slice(0, SEEN_OS_MAX).trimEnd() || null : null;
  return { auto: decideNature(p.product, null).auto, label, src: label ? (p.src === 'guest' ? 'guest' : 'tools') : null };
}
/** VM 하나의 '지금' — 화면과 같은 스냅샷 기억(memo)에서 고른다(지정 쓰기가 대상마다 부른다: 적는 값이 목록이 보인 값과 같게). */
export function seenOfVm(vm, vi, { latestOf = null, guestOf = null, memo = null } = {}) {
  const mk = memoKey(vm, vi); const use = memo instanceof Map && typeof latestOf === 'function' && mk != null;
  let p = use ? memo.get(mk) : null;
  if (!p) { p = pickVmOs(vm, vi, { latestOf, guestOf }); if (use && !p.rowErr) memo.set(mk, p); }
  return seenOf(p);
}

/**
 * @param {object[]} vms 범위로 이미 거른 스냅샷 VM(라우트가 scopedVcenterIds 교집합을 먼저 건다)
 * @param {object[]} vcenters 같은 범위의 스냅샷 vCenter
 * @param {{ now?:number, latestOf?:(vm:object)=>object|null, guestOf?:(vm:object)=>object|null, power?:string, kind?:string, nature?:string, fleetVms?:object[] }} [opt]
 *   fleetVms · fleetVcenters — 함대 최신 마이너를 볼 VM 과 그 vCenter(사용자 범위 전체 · 요청 필터 전 — VM 목록과 같은 집합). 주지 않으면 vms 전체(전원 · 종류 · 성격 필터 전).
 *   natureOut — { now:Map, bucket:Map } 를 채운다(Summary 배너 · '다시 확인' 수). now = 판정에 붙은 지정마다 지금 그 VM(seenOf — 함대 · 필터 전) ·
 *     bucket = vms 의 VM 에 붙은 지정마다 **이 화면의 경고 수에 무엇을 했는가** 하나(이름 · 뜻은 natureView.NATURE_BUCKETS). 열쇠는 둘 다 natureKey.
 *   statusOut — Map('vCenter id\nVM id' → 경고 상태). 일반 VM 으로 센 VM 가운데 경고 셋에 든 것만(미리 보기가 지정 전후를 VM 마다 견준다).
 */
export function buildOsActual(vms, vcenters = [], { now = Date.now(), latestOf = null, guestOf = null, power = 'all', kind = 'all', nature = 'all', fleetVms = null, fleetVcenters = [], memo = null, natures = null, natureOut = null, statusOut = null } = {}) {
  const f = { power: pick(power, POWER), kind: pick(kind, KIND), nature: pick(nature, NATURE) };
  const entryKey = (e) => natureKey(String(e.vcenterId), e.uuid);
  const noteNow = (nat, p) => { if (natureOut?.now instanceof Map && nat.entry) natureOut.now.set(entryKey(nat.entry), seenOf(p)); };
  const bucketOf = natureOut?.bucket instanceof Map ? natureOut.bucket : null;
  const noteBucket = (nat, b) => { if (bucketOf && nat.manual) bucketOf.set(entryKey(nat.entry), b); };
  const pendNat = [];   // 판정을 바꾼 지정 — 지원 상태는 함대 최신 마이너를 안 뒤에 정한다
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
  const warnOf = [];   // statusOut 재료 — 일반 VM 으로 센 VM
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
      const fn = natureIn(vm, vi, p, natures, dupKeys); noteNow(fn, p);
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
    const nat = natureIn(vm, vi, picked, natures, dupKeys);   // v3.80: 수동 지정을 더한 성격(합계 · 목록 · 점검 카드 같은 판정)
    if (!fleetVms) noteNow(nat, picked);
    if (!fleetVms && picked.id) fleet.push({ id: picked.id, template: !!vm.template, appliance: nat.appliance });
    if ((f.power === 'on' && !on) || (f.power === 'off' && on) || (f.kind === 'vm' && vm.template) || (f.kind === 'template' && !vm.template)) { noteBucket(nat, 'filtered'); continue; }
    const { id: id0, src, at, uncertain, liveUnsure, managed } = picked;
    const { appliance } = nat;
    // 지정이 한 일은 **성격 필터 전에** 정한다 — 어플라이언스로 지정한 VM 은 바로 그 지정 때문에 '일반 VM 만' 에서 빠진다(디버깅 3회차)
    if (nat.manual) {
      if (nat.same) noteBucket(nat, 'same');
      else if (!id0) noteBucket(nat, 'unconfirmed');
      else if (!nat.changes) noteBucket(nat, 'productUnread');
      else if (bucketOf) pendNat.push({ nat, id: id0, managed });
    }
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
    // 판정을 **바꾼** 지정만 센다(자동 판정과 같은 지정은 정리 대상 — 수에 넣으면 '제품 정보로 판정 N' 이 줄고 '제품 정보가 있지만 넣음' 이 거짓이 됐다 · 디버깅 1회차 ·
    //   제품 정보를 읽지 못한 VM 의 '일반 VM 으로' 도 지금 판정을 바꾸지 않는다 — 디버깅 3회차)
    if (nat.changes) manualCount[nat.manual] += 1;
    if (statusOut instanceof Map && !appliance && id.kind) warnOf.push({ key: `${vm.vcenterId}\n${vm.id}`, id });
    entries.push({ id, on, template: !!vm.template, appliance, managed, manual: nat.changes ? nat.manual : null, old: age != null && age >= WEEK_MS, ageUnknown: age == null,
      diff: configDiffers(id, configKindOf(vm.guestOS)), alloc: allocOfVm(vm) });
  }
  const lifeOf = makeLifeOf(fleet, now);   // 지원 상태 판정 하나 — 분류 · 배너의 '뺀 수 · 넣은 수' · 미리 보기가 같은 것을 쓴다
  const classify = buildClassify(entries, now, { lifeOf });
  const s = classify.summary;
  const warned = (id) => !!id.kind && WARN_STATUS.includes(lifeOf(id).status);
  for (const { key, id } of warnOf) if (warned(id)) statusOut.set(key, lifeOf(id).status);
  // 판정을 바꾼 지정이 이 화면의 경고 수에 한 일. 이 화면의 VM 인가는 지정이 있을 때 · 없을 때로 두 번 본다 — '일반 VM 만' 에서는 어플라이언스로 지정한 VM 이 바로 그 지정 때문에 빠진다.
  //   시스템 VM(managed)은 어플라이언스가 아니어도 '일반 VM 만' 에 없다
  const inSet = (appl, managed) => f.nature === 'all' || (f.nature === 'special') === (appl || managed);
  for (const { nat, id, managed } of pendNat) {
    const withIt = inSet(nat.appliance, managed); const without = inSet(nat.auto === 'appliance', managed);
    const w = warned(id);
    noteBucket(nat, !withIt && !without ? 'filtered' : nat.manual === 'appliance' ? (w && without ? 'outWarn' : 'outOther') : (w && withIt ? 'inWarn' : 'inOther'));
  }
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
export function buildOsActualVms(vms, vcenters = [], { now = Date.now(), latestOf = null, guestOf = null, memo = null, vcNames = new Map(), chip = 'all', kind = '', version = '', nature = 'all', vcenterId = '', q = '', limit = VM_LIST_MAX, natures = null, manualDetail = false, manualSeen = false } = {}) {
  const seenCols = (p) => { const x = seenOf(p); return { osLabel: x.label, osSrc: x.src }; };   // 지정 목록만(natureView.natureRows 의 '지금 OS')
  const vcInfo = new Map();
  for (const vc of Array.isArray(vcenters) ? vcenters : []) if (vc && vc.id != null) vcInfo.set(String(vc.id), { mock: vc.mock === true, rest: restCollected(vc) });
  const idMemo = new Map();
  const identify = (d) => { const k = identityInputKey(d); if (!idMemo.has(k)) idMemo.set(k, identifyOs(d)); return idMemo.get(k); };
  const picked = [];
  let rowErrs = 0;   // 저장소 조회가 던진 VM 수 — 응답에 storeReadErrors(디버깅 2회차)
  const dupKeys = natureDupKeys(vms);   // 반증 E B1 — 겹친 고유 ID 는 지정을 붙이지 않고 지정할 수도 없다(noKey)
  // 고유 ID 를 지금 읽지 못한 VM(REST 수집 포함) — 지정은 그 VM id 로 적혀 있어도 쓰지 않는다(moref 는 다시 쓰인다 — 결정 ⑤). 줄에 '지정이 있지만 쓰지 못함' 을 밝힌다(디버깅 3회차)
  //   이미 다른 VM 에 붙어 쓰이는 지정은 뺀다(다시 등록된 VM 의 옛 id 를 받은 다른 VM 에 '지정이 있지만' 이 붙었다) · 다시 등록돼 id 가 바뀐 VM 은 기록기가 아는 지금 id 로도 찾는다(디버깅 4회차)
  let savedById = null;
  const savedOf = (vm) => {
    if (!(natures instanceof Map) || !natures.size) return null;
    if (!savedById) {
      savedById = new Map(); const used = new Set(picked.map((x) => x.nv.entry).filter(Boolean));
      const rowId = (e) => { try { return latestOf?.({ vcenterId: e.vcenterId, id: e.vmId, instanceUuid: e.uuid })?.vm_id ?? null; } catch { return null; } };
      for (const e of natures.values()) if (!used.has(e)) for (const id of new Set([e.vmId, rowId(e)])) if (id) savedById.set(`${e.vcenterId}\n${id}`, e);
    }
    return savedById.get(`${vm.vcenterId}\n${vm.id}`) || null;
  };
  for (const vm of Array.isArray(vms) ? vms : []) {
    if (!vm || typeof vm !== 'object') continue;
    const vi = vcInfo.get(String(vm.vcenterId ?? ''));
    if (!vi || vi.mock) continue;   // 넘겨받은 vCenter 목록에 없는 VM · 데모 vCenter 는 세지 않는다(합계와 같은 규칙 · 반증 3회차)
    const mk = memoKey(vm, vi);
    const useMemo = memo instanceof Map && typeof latestOf === 'function' && mk != null;   // 5축 2회차 N5 · 반증 2회차 — 합계와 같은 규칙
    let p = useMemo ? memo.get(mk) : null;
    if (!p) { p = pickVmOs(vm, vi, { latestOf, guestOf, identify }); if (useMemo && !p.rowErr) memo.set(mk, p); }
    if (p.rowErr) rowErrs += 1;
    picked.push({ vm, vi, p, nv: natureIn(vm, vi, p, natures, dupKeys) });   // v3.80 성격 = 자동 판정 + 수동 지정(합계와 같은 함수) — 이름 nv: 아래 성격 필터 값(nat)을 가리지 않게(5축 H1 — 가려서 필터가 늘 거짓이었다)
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
    // 지정 열쇠의 상태 — noKey(고유 ID 없음 · REST) · dupKey(같은 vCenter 에서 겹침 — 이유 글이 다르다 · 5축 2회차 N4) · 그 밖은 지정할 수 있다
    const uuid = vi.rest ? null : natureUuidOf(vm);
    const key = uuid ? natureKey(String(vm.vcenterId), uuid) : null;
    const dup = !!(key && dupKeys && dupKeys.has(key));
    const unused = !key ? savedOf(vm) : dup && natures instanceof Map ? natures.get(key) || null : null;
    items.push({
      id: vm.id, name: vm.name || '', vcenterId: vm.vcenterId, vcenterName: vcNames.get(String(vm.vcenterId)) || null, powerState: vm.powerState || null, template: !!vm.template,
      os: id ? id.kindName : null, kind: id ? (id.kind || null) : null, version: id ? (id.version ?? null) : null,
      kernel: typeof d.kernelVersion === 'string' ? d.kernelVersion : null, build: id?.build ?? null, point: id?.point ?? null,
      status, end: nv.appliance ? null : life?.end || null,   // v3.71(5축 M5): 화면이 쓰지 않는 칸(reported · statusNote)은 싣지 않는다 — 7천 VM 응답 3MB
      ...(nv.appliance && life?.status ? { generalStatus: life.status } : {}),
      configOs: typeof vm.guestOS === 'string' && vm.guestOS && vm.guestOS.toLowerCase() !== 'unknown' ? vm.guestOS : null, configDiffers: diff,
      nature: natureOf, product: nv.product, ...(nv.auto == null ? { productUnread: true } : {}),   // 제품 정보를 읽지 못함 — 자동 판정을 모른다('제품 정보 없음' 이 아니다)
      // v3.80 수동 지정 — 지정한 성격 · 판(rev 는 라우트가 지정 목록에서 붙인다) · 자동 판정(다르면 화면이 '자동 판정은 …' 으로 보인다). 지정할 수 없는 VM 은 noKey(고유 ID 없음 · REST)
      ...(nv.manual ? { manual: nv.manual, auto: nv.auto, autoProduct: nv.autoProduct, manualRev: natureRevOf(nv.entry), manualAt: nv.entry.at,
        ...(manualDetail ? { manualBy: nv.entry.by || null, manualReason: nv.entry.reason || '' } : {}), ...(manualSeen ? seenCols(p) : {}) } : {}),
      // 지정 열쇠(고유 ID) — 관리자 판본에만 싣는다: 화면이 본 VM 과 저장되는 VM 이 같은지 서버가 대조한다(반증 E B2 — moref 를 다시 받은 VM 에 지정이 붙었다)
      ...(!key ? { noKey: true } : dup ? { dupKey: true } : manualDetail || manualSeen ? { uuid } : {}), ...(unused ? { manualUnused: unused.nature } : {}),
      source: p.src, observedAt: p.at, uncertain: p.uncertain, liveUnsure: p.liveUnsure, newerUnsure: p.newerUnsure,
      reason: id ? null : (vi.rest ? 'restFallback' : noDetailReason(vm)),
    });
  }
  items.sort((a, b) => String(a.vcenterName || a.vcenterId).localeCompare(String(b.vcenterName || b.vcenterId)) || String(a.name).localeCompare(String(b.name)));
  const cap = Math.max(1, Math.min(VM_LIST_MAX, Math.trunc(Number(limit)) || VM_LIST_MAX));
  return { asOf: LIFECYCLE_AS_OF, chip: ch, nature: nat, counts, kinds: [...byKind.values()].sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name))),
    total: items.length, items: items.slice(0, cap), omitted: Math.max(0, items.length - cap), ...(rowErrs ? { storeReadErrors: rowErrs } : {}) };
}

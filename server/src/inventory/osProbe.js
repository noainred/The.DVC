// inventory/osProbe.js — '실제 OS 수집 점검'(v3.54 · 실제 OS 1단계 실측) — 순수 집계.
//
// 목적: VMware Tools 보고(vm.gos — inventory/guestDetail.js)가 현장에서 **얼마나 채워지는지**와 **실제로 어떤 글자로 오는지**를 법인별로 센다.
//   이 결과(JSON)로 다음 단계의 판정 코어(종류 · 버전 분류)를 실측 문자열에 맞춰 고정한다(docs/design/real-os/README.md §7 1단계).
// 원칙: VM 이름은 싣지 않는다(내려받아 밖으로 보내는 파일이다 — 종류 · 버전 · 개수만). 못 읽은 값은 0 이 아니라 따로 센다(사유별).
//   O(N) 한 번 순회 · 목록마다 상한 + 잘라낸 개수(조용히 자르지 않는다).
import { restCollected } from './vcSource.js';   // v3.71(5축 L13): REST 판정 한 벌
import { natureOfVm, natureDupKeys, autoProductOf } from './vmNature.js';   // v3.80 성격 판정 한 벌
import { toolsAtLeast, toolsVersionParts } from './guestDetail.js';
import { toolsRead, toolsRunningOf } from './vmToolsDist.js';   // 19회차: Tools 를 읽었는가 — 판정 하나(REST 폴백은 Tools 를 읽지 않는다)
import { identifyOs, identityInputKey, configKindOf, configDiffers } from './osIdentity.js';   // v3.62(실제 OS 2단계): 판정 코어
import { lifecycleOf, lifecycleFacts, lifeInputKey, tableLatestMinor, LIFECYCLE_AS_OF, LIFE_STATUS } from './osLifecycle.js';
import { osKind } from './osKind.js';   // 설정된 OS 계열 — 판정 하나(5축 점검 E-5 — 분해 칸이 사본 판정으로 osKind 와 갈렸다)

// 2: 점검 1회차 — samples 의 distroAddlVersion · cpeString · buildNumber 가 값별 개수 목록으로 · architecture 가 묶음 키 · vCenter 행 collectSource.
// 3: 점검 2회차 — 값별 개수 목록마다 <칸>Omitted · appliances[].fullVersions(값별 개수) · total.cfgRead · unparsedVms · 엣지 수집 행 status 없음.
// 4: 점검 4회차 — 사유 emptyValues · total.extraDropped · status.osErrorAt.
// 5: 점검 5회차 구조 재설계 — 사유는 vm.gos.parse 로 · unparsed[].parse · total.partialVms · detailedAge · collectSource 'rest' · collectMethod.
// 6: 점검 10회차 — 사유 legacyEdge · total.legacyVms(옛 엣지 원문은 판정 보류).
// 16: 점검 35회차 — 수집 경로는 등록부 수집 모드도 본다(collectModes) · 인벤토리 없는 행은 status null.
// 15: 점검 32회차 — 사유 mockFill · mockVms(auto 폴백 데모 데이터는 실측에서 뺀다) · 행 mock · authStopped.
// 14: 점검 31회차 — noInventory 는 호스트 수도 본다(hostCounts) · 점검 중 행 상태 글은 수집 멈춤.
// 13: 점검 30회차 — 행 edgeStale · receivedAt(오래됨 원인) · noInventory 는 이월 값 기준.
// 12: 점검 29회차 — 행 vcStatus · stale · noInventory(인벤토리 없는 행은 수 칸 null) · total.vcNoInventory · 미래 시각은 detailedAge.unknown.
// 11: 점검 25회차 — 보고를 하나도 받지 못한 행 · 함대는 asked · detailed · detailedOff · vapp 를 null(못 읽음).
// 10: 점검 20회차 — 사유 restFallback · restVms(행 · total — REST 폴백 VM 은 보고 칸에 넣지 않음 · 전부 REST 인 행은 보고 칸 null).
// 9: 점검 19회차 — toolsUnread(행 · total — 못 읽은 Tools 는 0 이 아니다 · 전부 못 읽은 행은 Tools 칸 null) · status.osLeft(상한 전 남은 수) · 쉼 수는 조회 시각 기준.
// 8: 점검 15회차 — appliances[].osMissing(Tools 보고 OS 가 없는 VM 수 — 부분 합을 전체 분포처럼 보이지 않게) · collect.unreadableRetryMs(응답 — 라우트).
// 7: 점검 14회차 — 사유 unreadable(vCenter 가 missingSet 으로 읽기 거부) · total.vappUnreadable(제품 정보 읽기 거부 — 어플라이언스 아님과 다르다).
// 17: v3.62(실제 OS 2단계) — otherBreakdown(보고 없음 '원인 미상' 을 vCenter · ESXi 판 · Tools 판 · 하드웨어 판 · 설정 OS 계열로 — 같은 칸의 보고 있음과 나란히)
//     · classify(판정 코어 종류 · 버전 행 · 지원 상태 · 설정값과 다름 · 분류하지 못한 이름).
// 18: v3.80(VM 성격 수동 지정) — natureManual(확인된 VM 가운데 판정을 바꾼 수동 지정 수 — 어플라이언스로 · 일반 VM 으로 · 자동 판정과 같은 지정은 빼고) · classify 의 어플라이언스는 수동 지정을 더한 판정(vmNature.js).
//     VM 이름 · 사유 · 지정자는 싣지 않는다(설계 docs/design/real-os-nature §3). samples[].appliance 는 그대로 '제품 정보가 있는 VM'(수집 원문 칸).
// 19: 시안(real-os-nature ③) — natureRev(지정 파일이 마지막으로 낸 판 번호 — '점검 JSON 에는 수동 지정 수와 판 번호만' · 라우트가 싣는다). 이름 · 사유 · 지정자는 여전히 없다.
// 20: 디버깅 4회차 — 행 status.osNoConfig(구성이 오지 않아 묻지 않은 VM 수) · storeUnavailable(제품 정보 읽기가 거부된 VM 이 있는데 저장소도 못 읽음 — 라우트가 싣는다).
export const PROBE_SCHEMA = 20;
const SAMPLE_MAX = 300;
const RAW_MAX = 50;
const VAPP_MAX = 100;
const MANAGED_MAX = 50;
const TOP_MAX = 5;
const KIND_MAX = 40;          // 분류 결과 종류 수 상한
const KIND_VER_MAX = 40;      // 종류 안 버전 행 상한
const UNCLASSIFIED_MAX = 50;  // 분류하지 못한 이름 상한
const DIM_MAX = 30;           // 원인 미상 분해 — 칸마다 값 상한
const NOTE_MAX = 6;           // 버전 행 설명(상태 · 설명 갈래) 상한

/** 보고가 없는 VM 의 사유 — 앞의 것부터 처음 맞는 하나. 화면 문구는 웹 realOsProbeText.js 가 같은 키로 소유한다. */
export const NO_DETAIL_REASONS = Object.freeze(['mockFill', 'restFallback', 'notRead', 'notAsked', 'legacyEdge', 'unreadable', 'emptyValues', 'unparsed', 'template', 'toolsOld', 'toolsNotRunning', 'poweredOff', 'toolsUnknown', 'other']);

/**
 * 보고에 붙일 OS 이름 — prettyName, 없으면 '이름 + distroVersion'(이름은 distroName, 없으면 familyName). 이름이 하나도 없으면 '(이름 없는 보고)'(지어내지 않는다 · 16회차).
 * 17회차(재현): 판 숫자만으로 이름을 만들지 않는다 — distroName 없이 distroVersion 만 오면 familyName 을 버리고 '9.4' 가 종류처럼 실렸다.
 */
export function reportedOsName(d) {
  if (d?.prettyName) return d.prettyName;
  const name = d?.distroName || d?.familyName;
  return name ? [name, d?.distroVersion].filter(Boolean).join(' ') : '(이름 없는 보고)';
}

/** 상태의 쉼 기록 → 지금(now) 쉬는 VM 수 · 가장 이른 다음 시도. 끝나는 시각별 기록이 없으면(옛 상태) 예전 값을 다음 시도 시각으로만 거른다. */
function restingNow(s, now) {
  if (Array.isArray(s.osBackoffEnds)) {
    let vms = 0;
    let nextAt = null;
    for (const e of s.osBackoffEnds.slice(0, 256)) {
      const [at, c] = Array.isArray(e) ? e : [];
      if (!(Number.isFinite(at) && at > now && Number.isSafeInteger(c) && c > 0)) continue;
      vms += c;
      if (nextAt == null || at < nextAt) nextAt = at;
    }
    return { osBackoffVms: vms, osBackoffNextAt: nextAt };
  }
  const nextAt = Number.isFinite(s.osBackoffNextAt) && s.osBackoffNextAt > now ? s.osBackoffNextAt : null;
  return { osBackoffVms: nextAt != null && Number.isFinite(s.osBackoffVms) && s.osBackoffVms > 0 ? s.osBackoffVms : 0, osBackoffNextAt: nextAt };
}

/** 수집기 자리표시('unknown' · 빈 값)는 못 읽음(null). */
function knownText(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && t.toLowerCase() !== 'unknown' ? t.slice(0, 64) : null;
}

/** 스냅샷 vCenter 상태 가운데 인벤토리가 비어 있을 수 있는 것(store.js — 오래된 값이 남으면 stale:true). */
const VC_STATUS = new Set(['unreachable', 'disabled', 'pending', 'maintenance']);

export function noDetailReason(vm) {
  const g = vm?.gos;
  if (!g || typeof g !== 'object') return 'notRead';
  if (!g.asked) return 'notAsked';
  // 점검 5회차 구조 재설계: 보고를 읽은 결과는 vm.gos.parse 한 값이다(guestDetail.js normalizeGos) — 여기서 raw · extra 로 다시 짐작하지 않는다.
  if (g.parse === 'legacy') return 'legacyEdge';     // 10회차: 옛 엣지 원문 — 판정 보류(추측하지 않는다)
  if (g.parse === 'unreadable') return 'unreadable'; // 14회차: vCenter 가 읽기를 거부(권한 등) — 보고 없음과 다르다
  if (g.parse === 'empty') return 'emptyValues';     // 형식은 맞고 값만 빈 보고
  if (g.parse === 'malformed') return 'unparsed';    // 보고는 왔는데 아는 키를 못 읽음 — 파서가 틀린 것
  if (vm.template) return 'template';
  const t = toolsAtLeast(vm.toolsVersion, 11, 2);
  if (t === false) return 'toolsOld';
  // 21회차(재현): Tools 를 못 읽은 VM 은 '미실행' 이 아니다(toolsUnread 로 따로 센 VM 이 미실행에도 세어졌다) — 판 미상으로.
  if (!toolsRead(vm)) return 'toolsUnknown';
  const on = vm.powerState === 'POWERED_ON';
  if (on && !toolsRunningOf(vm)) return 'toolsNotRunning';
  if (!on) return 'poweredOff';
  if (t == null) return 'toolsUnknown';
  return 'other';
}

/** Map<key, {count, …}> 를 개수 내림차순 상한 목록으로 — 잘라낸 개수를 함께. */
function topList(map, max, shape) {
  const all = [...map.values()].sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key)));
  return { items: all.slice(0, max).map(shape), omitted: Math.max(0, all.length - max) };
}
function bump(map, key, val) { map.set(key, (map.get(key) || 0) + val); }
// 점검 2회차: 값별 개수 목록도 상위 TOP_MAX 개에서 자른다 — 잘라낸 종류 수를 함께 돌려준다(조용히 자르지 않는다). 받는 쪽이 `<칸>Omitted` 로 싣는다.
function topCountsOf(map) {
  const all = [...map.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  return { items: all.slice(0, TOP_MAX).map(([value, count]) => ({ value, count })), omitted: Math.max(0, all.length - TOP_MAX) };
}
/** obj 에 field(목록)와 fieldOmitted(잘라낸 종류 수)를 싣는다. */
function putTop(obj, field, map) { const t = topCountsOf(map); obj[field] = t.items; obj[`${field}Omitted`] = t.omitted; return obj; }

/**
 * @param {object[]} vms       스냅샷 VM(이미 범위 · 요청 필터 적용)
 * @param {object[]} vcenters  스냅샷 vCenter(같은 범위)
 * @param {object[]} statuses  vmcfg/cache.js vmCfgStatus().vcenters(이 포탈이 직접 수집하는 vCenter 만 있다 — 엣지 수집분은 없다)
 * @param {{ natures?:Map|null, latestOf?:((vm:object)=>object|null)|null }} [o]  latestOf — 저장소의 마지막 행(osRecorder.osLatestBatch). 제품 정보를 읽지 못한 VM 의 자동 판정에만 쓴다(vmNature.autoProductOf)
 */
export function buildOsProbe(vms, vcenters = [], statuses = [], { now = Date.now(), hostCounts = null, collectModes = null, hosts = null, natures = null, latestOf = null } = {}) {
  const natureManual = { appliance: 0, general: 0 };   // v3.80
  const natureDup = natures instanceof Map && natures.size ? natureDupKeys(vms) : null;   // 반증 E B1
  const stBy = new Map((Array.isArray(statuses) ? statuses : []).map((s) => [s?.vcenterId, s]));
  const rowBy = new Map();
  const vcRow = (id) => {
    let r = rowBy.get(id);
    if (!r) {
      r = {
        id, name: null, version: null, build: null, collectSource: null, collectMethod: null,
        vms: 0, templates: 0, poweredOn: 0, toolsRunning: 0, toolsKnown: 0, tools112: 0, toolsUnread: 0, restVms: 0, mockVms: 0,
        read: 0, asked: 0, detailed: 0, detailedOff: 0, vapp: 0, managed: 0, cfgRead: 0,
        noDetail: Object.fromEntries(NO_DETAIL_REASONS.map((k) => [k, 0])),
        status: null,
      };
      rowBy.set(id, r);
    }
    return r;
  };
  for (const vc of Array.isArray(vcenters) ? vcenters : []) {
    if (!vc || typeof vc.id !== 'string') continue;
    const r = vcRow(vc.id);
    r.name = typeof vc.name === 'string' ? vc.name : null;
    // 22회차(재현): 수집기가 판을 못 읽으면 'unknown' 자리표시를 넣는다(restClient · soapClient) — 판처럼 싣지 않고 null(못 읽음).
    r.version = knownText(vc.version);
    r.build = knownText(vc.build);
    // 수집 경로(점검 1 · 5회차): 'site'(엣지 수집) · 'rest'(이 포탈이 REST 폴백으로 받음 — Tools 보고 · vmcfg 를 읽지 않는다) · 'direct'(이 포탈이 SOAP 로 수집).
    //   엣지가 REST 로 받았으면 collectMethod 'rest'(store.js 가 보존한다).
    // 35회차(재현): 점검 중 위임 vCenter 의 스냅샷 항목(store.js 최소 항목)에는 collectSource 가 없다 — 등록부 수집 모드(collectModes)로 가른다(없으면 예전처럼 스냅샷만).
    //   36회차(재현): 등록부는 **그 최소 항목에만** 쓴다(수집 경로 칸 없음 · 점검 중 · 호스트 0) — 넓게 쓰면 수집 모드를 막 바꾼 동안(스냅샷 재구성 전) 직접 수집 행이 '엣지 수집' 이 되고 상태가 지워졌다.
    const hostsOf = hostCounts && typeof hostCounts.get === 'function' ? (hostCounts.get(vc.id) || 0) : 0;
    const regSite = collectModes && typeof collectModes.get === 'function' && collectModes.get(vc.id) === 'site'
      && vc.collectSource == null && vc.status === 'maintenance' && hostsOf === 0;
    r.collectSource = vc.collectSource === 'site' || regSite ? 'site' : vc.collectSource === 'rest' ? 'rest' : 'direct';
    r.collectMethod = vc.collectMethod === 'rest' ? 'rest' : null;
    // 29회차(재현): 스냅샷의 vCenter 상태 — 인벤토리 없이 남는 행(접속 실패 · 비활성 · 첫 수집 전 · 점검 중)을 'VM 0' 으로 말하지 않게.
    r.vcStatus = VC_STATUS.has(vc.status) ? vc.status : null;
    r.stale = vc.stale === true;
    // 30회차(재현): 오래됨의 원인을 가를 칸 — 위임(site) 행은 push 지연만으로도 stale 이다(store.js 위임 분기 pushStale). edgeStale 은 엣지가 자기 lastGood 을 이월한 것.
    r.edgeStale = vc.edgeStale === true;
    // 32회차(재현): 수집 상태를 정하는 칸 둘 더 — DATA_SOURCE=auto 가 접속 실패 vCenter 를 데모 데이터로 채운 행(store.js pushSite mock:true)과
    //   인증 실패로 주기 수집이 정지된 행(authStopped — 사용자가 자격증명을 고치거나 '지금 수집' 전까지 재개되지 않는다).
    r.mock = vc.mock === true;
    r.authStopped = !!(vc.authStopped && typeof vc.authStopped === 'object');
    r.receivedAt = Number.isFinite(vc.receivedAt) && vc.receivedAt > 0 ? vc.receivedAt : null;
  }
  const samples = new Map();
  const raws = new Map();
  const extras = new Map();
  const vapps = new Map();
  const managed = new Map();
  // cfgRead(점검 2회차): 시스템 VM(managedBy)은 vm.cfg 를 읽은 VM 에서만 셀 수 있다 — 못 읽은 VM 을 0 으로 섞지 않게 분모를 함께 싣는다.
  // unparsedVms: 형식을 못 읽은 원문(raw)이 있는 VM 수(가짓수 상한과 무관한 전체 — 화면이 목록 합으로 세지 않게).
  const total = { vms: 0, templates: 0, poweredOn: 0, toolsRunning: 0, toolsKnown: 0, tools112: 0, toolsUnread: 0, restVms: 0, mockVms: 0, read: 0, asked: 0, detailed: 0, detailedOff: 0, vapp: 0, managed: 0, cfgRead: 0, unparsedVms: 0, partialVms: 0, legacyVms: 0, vappUnreadable: 0, extraDropped: 0 };
  // 점검 5회차: 보고를 **읽은 시각** 기준 나이(루트 규칙 '오래됨은 따로 센다' — 판정 문턱을 지어내지 않고 구간만 센다). 보고 있음(detailed)만.
  const detailedAge = { d1: 0, d7: 0, older: 0, unknown: 0 };
  const noDetail = Object.fromEntries(NO_DETAIL_REASONS.map((k) => [k, 0]));
  // v3.62: ESXi 판 — (vCenter, 호스트 이름) → 판. 같은 이름이 다른 판으로 두 번 나오면 모른다(null — 어느 쪽인지 단정하지 않는다).
  const hostVer = new Map();
  for (const h of Array.isArray(hosts) ? hosts : []) {
    if (!h || typeof h.name !== 'string' || !h.name) continue;
    const key = `${String(h.vcenterId ?? '')}\u0000${h.name}`;
    const v = knownText(h.version);
    if (hostVer.has(key) && hostVer.get(key) !== v) hostVer.set(key, null); else hostVer.set(key, v);
  }
  const idEntries = [];         // 판정 코어 입력(보고 있는 VM) — 함대 최신 마이너를 먼저 알아야 해서 두 번째 단계에서 판정한다
  // 5축 점검 C2-1: 같은 보고 · 같은 설정값은 한 번만 판정한다(VM 6천 대에 보고 모양은 수백 가지 — 판정을 VM 마다 되풀이해 집계 시간이 4배가 됐다).
  const idMemo = new Map();
  const cfgMemoAll = new Map();
  const identify = (d) => {
    // 열쇠는 판정 함수 옆 하나(identityInputKey — JSON 배열 · 판정이 읽는 칸 전부 · 반증 3회차 R4 · 시험 축 2회차).
    const key = identityInputKey(d);
    if (!idMemo.has(key)) idMemo.set(key, identifyOs(d));
    return idMemo.get(key);
  };
  const dims = { vcenter: new Map(), esxi: new Map(), tools: new Map(), hw: new Map(), configFamily: new Map() };
  const breakdownPop = { reported: 0, missing: 0 };

  for (const vm of Array.isArray(vms) ? vms : []) {
    if (!vm || typeof vm !== 'object') continue;
    const r = vcRow(String(vm.vcenterId ?? ''));
    const add = (k) => { r[k] += 1; total[k] += 1; };
    // 32 · 33회차(재현): auto 폴백 데모 VM 은 **무엇보다 먼저** 뺀다 — 32회차 판은 VM 수 · 켜짐 · Tools 수를 센 뒤에 걸러 함대 카드에 데모 값이 더해졌다.
    if (r.mock) {
      add('mockVms');
      r.noDetail.mockFill += 1; noDetail.mockFill += 1;
      continue;
    }
    const on = vm.powerState === 'POWERED_ON';
    if (vm.template) add('templates'); else add('vms');
    if (on) add('poweredOn');
    if (!toolsRead(vm)) add('toolsUnread');   // 19회차: 못 읽은 Tools 는 0 이 아니다 — 따로 센다
    if (toolsRunningOf(vm)) add('toolsRunning');   // 30회차: 판정 하나(데모 OUTDATED = 실행 중 · 구판)
    const t = toolsAtLeast(vm.toolsVersion, 11, 2);
    if (t != null) add('toolsKnown');
    if (t === true) add('tools112');
    // 20회차: REST 폴백 행(엣지 REST 포함)은 Tools 보고 · 제품 정보 · 구성을 읽지 않는다 — 그 VM 은 보고 칸에 넣지 않고 따로 센다(0 이 아니다).
    const restRow = restCollected(r);
    if (restRow) {
      add('restVms');
      r.noDetail.restFallback += 1; noDetail.restFallback += 1;
      continue;
    }
    const g = vm.gos && typeof vm.gos === 'object' ? vm.gos : null;
    const cfgOk = vm.cfg != null && typeof vm.cfg === 'object' && !Array.isArray(vm.cfg);
    if (cfgOk) add('cfgRead');
    const mb = cfgOk ? vm.cfg.managedBy : null;
    if (mb && (mb.extensionKey || mb.type)) {
      add('managed');
      const key = JSON.stringify([mb.extensionKey || '', mb.type || '']);   // 값에 구분자가 들어가도 다른 항목이 합쳐지지 않게
      const e = managed.get(key) || { key, extensionKey: mb.extensionKey || null, type: mb.type || null, count: 0 };
      e.count += 1; managed.set(key, e);
    }
    if (g) {
      add('read');
      if (g.asked) add('asked');
      if (g.vapp) {
        add('vapp');
        const v = g.vapp;
        const key = JSON.stringify([v.name || '', v.vendor || '', v.version || '']);
        // 점검 2회차: fullVersion 은 묶음 키가 아니라 갈릴 수 있다 — 첫 VM 값으로 덮지 않고 값별 개수로.
        const e = vapps.get(key) || { key, name: v.name || null, vendor: v.vendor || null, version: v.version || null, full: new Map(), count: 0, os: new Map(), osMissing: 0 };
        e.count += 1;
        if (v.fullVersion) bump(e.full, v.fullVersion, 1);
        // 16회차: '보고 없음' 은 보고(detailed)가 없는 VM 만 — prettyName 칸만 빠진 보고는 보고된 다른 칸으로 이름을 붙인다(total.detailed · samples 와 같은 기준).
        if (g.detailed && typeof g.detailed === 'object') bump(e.os, reportedOsName(g.detailed), 1); else e.osMissing += 1;
        vapps.set(key, e);
      }
      if (Number.isSafeInteger(g.extraDropped) && g.extraDropped > 0) total.extraDropped += g.extraDropped;
      if (g.extra && typeof g.extra === 'object') {
        for (const [k, v] of Object.entries(g.extra)) {
          const e = extras.get(k) || { key: k, count: 0, example: typeof v === 'string' ? v : null };
          e.count += 1; extras.set(k, e);
        }
      }
      if (typeof g.raw === 'string' && g.raw && (g.parse === 'malformed' || g.parse === 'partial')) {
        const key = JSON.stringify([g.parse, g.raw]);
        const e = raws.get(key) || { key, raw: g.raw, parse: g.parse, count: 0 };
        e.count += 1; raws.set(key, e);
      }
      if (g.parse === 'malformed') total.unparsedVms += 1;
      if (g.parse === 'partial') total.partialVms += 1;
      if (g.parse === 'legacy') total.legacyVms += 1;
      if (g.vappUnreadable === true) total.vappUnreadable += 1;
    }
    const d = g?.detailed && typeof g.detailed === 'object' ? g.detailed : null;
    let why = null;   // 보고 없음 사유 — 한 번만 판정한다(5축 점검 C-4 — 분해가 다시 불렀다)
    const cfgKind = () => {
      const k = typeof vm.guestOS === 'string' ? vm.guestOS : '';
      if (!cfgMemoAll.has(k)) cfgMemoAll.set(k, configKindOf(vm.guestOS));
      return cfgMemoAll.get(k);
    };
    if (d) {
      add('detailed');
      const age = Number.isFinite(g.at) && g.at > 0 && g.at <= now ? now - g.at : null;   // 29회차: 미래 시각(시계 역행)은 '하루 안' 이 아니라 시각 미상
      if (age == null) detailedAge.unknown += 1;
      else if (age < 86_400_000) detailedAge.d1 += 1;
      else if (age < 7 * 86_400_000) detailedAge.d7 += 1;
      else detailedAge.older += 1;
      if (!on) add('detailedOff');
      // 점검 1회차: 아키텍처도 묶음 키에(같은 이름 · 다른 아키텍처를 한 줄로 합치지 않는다). 묶음 안에서 갈릴 수 있는 칸(addl · cpe · build)은
      //   첫 VM 값 하나로 덮지 않고 값별 개수로 센다(kernels 와 같은 방식).
      const key = JSON.stringify([d.familyName, d.distroName, d.distroVersion, d.prettyName, d.bitness, d.architecture].map((x) => x || ''));
      let e = samples.get(key);
      if (!e) {
        e = {
          key, familyName: d.familyName || null, distroName: d.distroName || null, distroVersion: d.distroVersion || null,
          prettyName: d.prettyName || null, bitness: d.bitness || null, architecture: d.architecture || null,
          addl: new Map(), cpe: new Map(), build: new Map(),
          count: 0, poweredOn: 0, vcenters: new Set(), kernels: new Map(), configOs: new Map(), toolsGuestId: new Map(), appliance: 0, managed: 0,
        };
        samples.set(key, e);
      }
      e.count += 1;
      if (on) e.poweredOn += 1;
      e.vcenters.add(String(vm.vcenterId ?? ''));
      if (d.kernelVersion) bump(e.kernels, d.kernelVersion, 1);
      if (d.distroAddlVersion) bump(e.addl, d.distroAddlVersion, 1);
      if (d.cpeString) bump(e.cpe, d.cpeString, 1);
      if (d.buildNumber) bump(e.build, d.buildNumber, 1);
      bump(e.configOs, knownText(vm.guestOS) ?? '—', 1);   // 27회차: 수집기 자리표시 'unknown' 도 못 읽음('—' 한 칸)
      if (vm.cfg?.guestIdTools) bump(e.toolsGuestId, vm.cfg.guestIdTools, 1);
      // 어플라이언스 = 제품 정보(OVF)가 있는 VM 만. 확장이 관리하는 VM(managedBy — 복제본 · vCLS 등)은 따로 센다(복제본을 어플라이언스라 부르지 않는다).
      if (g.vapp) e.appliance += 1;
      if (mb && (mb.extensionKey || mb.type)) e.managed += 1;
      const id = identify(d);
      // 반증 D11: 오래된 보고(읽은 지 7일 넘음)와 시각 미상은 따로 센다 — 판정에는 넣되 수를 밝힌다(둘을 섞지 않는다 · C2-2).
      // v3.80: 성격은 Summary 합계 · VM 목록과 같은 판정(vmNature.natureOfVm — 제품 정보 + 수동 지정) — 세 화면의 어플라이언스 수가 어긋나지 않게
      //   제품 정보도 같은 함수로 고른다(autoProductOf — 디버깅 3회차: 읽기 거부 VM 이 여기서는 일반 VM, Summary 에서는 저장된 제품 정보로 어플라이언스였다)
      const nat = id ? natureOfVm(vm, autoProductOf(g, latestOf ? () => { try { return latestOf(vm); } catch { return null; } } : null), natures, natureDup) : null;
      if (nat?.changes) natureManual[nat.manual] += 1;   // 판정을 바꾼 지정만(Summary support.manual 과 같은 규칙 · 디버깅 1회차)
      if (id) idEntries.push({ id, on, template: !!vm.template, appliance: nat.appliance, managed: !!(mb && (mb.extensionKey || mb.type)), old: age != null && age >= 7 * 86_400_000, ageUnknown: age == null, diff: configDiffers(id, cfgKind()) });
    } else {
      why = noDetailReason(vm);
      r.noDetail[why] += 1; noDetail[why] += 1;
    }
    // v3.62(원인 미상 분해 · 사용자 결정 2026-12-01 '먼저'): 켜져 있고 Tools 11.2 이상이 실행 중인 VM 만 — 그 안에서 보고 있음과 '원인 미상'(other)을
    //   같은 칸으로 나란히 센다. 한 칸(특정 ESXi 판 · Tools 판 · vCenter)에 원인 미상이 몰리고 보고 있음이 없으면 그것이 원인 후보다.
    //   다른 사유(Tools 구판 · 꺼짐 · 템플릿 · 보고 형식 오류)는 원인을 이미 아는 VM 이라 넣지 않는다.
    if (on && !vm.template && t === true && toolsRunningOf(vm) && g?.asked) {
      const outcome = d ? 'reported' : why === 'other' ? 'missing' : null;
      if (outcome) {
        breakdownPop[outcome] += 1;
        const tp = toolsVersionParts(vm.toolsVersion);
        const cfgFam = osKind(vm.guestOS);   // 'windows' | 'linux' | 'other' | null(못 읽음)
        const vals = {
          vcenter: String(vm.vcenterId ?? ''),
          esxi: typeof vm.host === 'string' && vm.host ? (hostVer.get(`${String(vm.vcenterId ?? '')}\u0000${vm.host}`) ?? null) : null,
          tools: tp ? `${tp.major}.${tp.minor}` : null,
          hw: knownText(vm.hwVersion),
          configFamily: cfgFam,
        };
        for (const [k, v] of Object.entries(vals)) {
          const key = v ?? '';
          const e = dims[k].get(key) || { value: v, reported: 0, missing: 0 };
          e[outcome] += 1; dims[k].set(key, e);
        }
      }
    }
  }

  // 19회차: Tools 를 하나도 읽지 못한 행(REST 폴백 등) · 함대는 Tools 칸을 null(못 읽음 — 화면 '—')로. 일부만 못 읽었으면 수는 두고 toolsUnread 로 밝힌다.
  // 29회차: 인벤토리가 없는 vCenter 행(VC_STATUS · 오래된 값 없음 · VM 0)은 수 칸을 null(못 읽음 — 화면 '—') · 함대는 그 수를 vcNoInventory 로 밝힌다(부분 합).
  total.vcNoInventory = 0;
  for (const r of rowBy.values()) {
    // 30회차(재현): '이월된 마지막 정상 값' 이 있는가 — 직접 수집은 stale 이 lastGood 이월(store.js), 위임은 edgeStale 만 이월이다(push 지연 stale 은 이월이 아니다).
    const carried = r.collectSource === 'site' ? r.edgeStale : r.stale;
    // 31회차(재현): 인벤토리가 실렸는지는 VM 수만으로 가르지 않는다 — 점검 중 vCenter 가 정상 캐시로 'VM 0대' 를 읽어 둔 경우가 '인벤토리 없음' 으로 바뀌었다.
    //   스냅샷에 그 vCenter 의 호스트가 있으면 인벤토리는 있다(hostCounts — 라우트가 snap.hosts 로 센다. 주지 않으면 예전처럼 VM 수로만).
    const hostsHere = hostCounts && typeof hostCounts.get === 'function' ? (hostCounts.get(r.id) || 0) : 0;
    r.noInventory = !!r.vcStatus && !carried && r.vms + r.templates === 0 && hostsHere === 0;
    if (!r.noInventory) continue;
    total.vcNoInventory += 1;
    for (const k of ['vms', 'templates', 'poweredOn', 'toolsRunning', 'toolsKnown', 'tools112', 'toolsUnread', 'restVms', 'mockVms', 'read', 'asked', 'detailed', 'detailedOff', 'vapp', 'managed', 'cfgRead']) r[k] = null;
  }
  // 33회차: 전부 데모인 행은 수 칸 · 판을 모두 null(데모 생성기 값 — 실측 아님 · 화면 '—'). mockVms 만 남는다.
  for (const r of rowBy.values()) {
    if (!r.mock) continue;
    for (const k of ['vms', 'templates', 'poweredOn', 'toolsRunning', 'toolsKnown', 'tools112', 'toolsUnread', 'restVms', 'read', 'asked', 'detailed', 'detailedOff', 'vapp', 'managed', 'cfgRead']) r[k] = null;
    r.version = null; r.build = null;
  }
  for (const o of [...rowBy.values(), total]) {
    if (o.noInventory || o.mock) continue;
    if (o.toolsUnread > 0 && o.toolsUnread >= o.vms + o.templates) { o.toolsRunning = null; o.toolsKnown = null; o.tools112 = null; }
    // 20회차: 전부 REST 폴백인 행 · 함대는 보고 칸을 null(못 읽음 — 화면 '—')로. 보고율 분모는 화면이 (VM · 템플릿 − restVms)로 낸다.
    if (o.restVms > 0 && o.restVms >= o.vms + o.templates) { o.read = null; o.asked = null; o.detailed = null; o.detailedOff = null; o.vapp = null; o.managed = null; o.cfgRead = null; }
    // 25회차(재현): 보고(gos)를 하나도 받지 못한 행 · 함대(옛 엣지 · 수집 꺼짐 · 재기동 뒤 첫 주기 전)는 보고 · 제품 정보 칸이 0 이 아니라 못 읽음(null — 화면 '—').
    //   read 는 '받은 VM 수' 라 0 이 사실이다(그대로). 사유는 noDetail.notRead 가 센다.
    else if (o.read === 0 && o.vms + o.templates - (o.restVms || 0) > 0) { o.asked = null; o.detailed = null; o.detailedOff = null; o.vapp = null; }
  }

  for (const r of rowBy.values()) {
    // 점검 2회차: 엣지 수집(site) vCenter 에는 이 포탈의 상태를 붙이지 않는다 — 직접 수집하다 엣지로 바꾸면 낡은 오류 · 시각이 '지금 상태' 처럼 보였다.
    // 이 포탈의 vmcfg 상태는 이 포탈이 SOAP 로 수집하는 vCenter('direct')에만 붙인다 — 엣지 · REST 폴백 행에 붙이면 낡은 성공 기록이 '지금 상태' 처럼 보였다(2 · 5회차).
    // 35회차: 인벤토리가 없는 행에는 이 포탈의 수집 상태를 붙이지 않는다(직접 수집하던 때의 낡은 오류 · 시각이 '지금 상태' 처럼 JSON 에 실렸다).
    const s = r.collectSource === 'direct' && !r.noInventory ? stBy.get(r.id) : null;
    r.status = s ? {
      osAt: Number.isFinite(s.osAt) ? s.osAt : null, osError: typeof s.osError === 'string' ? s.osError : null,
      osErrorAt: Number.isFinite(s.osErrorAt) ? s.osErrorAt : null,
      osAsked: typeof s.osAsked === 'boolean' ? s.osAsked : null, apiVersion: typeof s.osApiVersion === 'string' ? s.osApiVersion : null,
      osFetched: Number.isFinite(s.osFetched) ? s.osFetched : null, osCut: Number.isFinite(s.osCut) ? s.osCut : null,
      osSkippedAt: Number.isFinite(s.osSkippedAt) ? s.osSkippedAt : null, osSkipReason: typeof s.osSkipReason === 'string' ? s.osSkipReason : null,
      osBackoffUntil: Number.isFinite(s.osBackoffUntil) && s.osBackoffUntil > now ? s.osBackoffUntil : null,
      // 11회차: 요청 시한으로 쉬는 VM 수 · 가장 이른 다음 시도(조용히 쉬지 않는다).
      // 19회차: 끝나는 시각별 대수(osBackoffEnds)가 있으면 **조회 시각 기준**으로 다시 센다 — 상태가 갱신되지 않는 동안 끝난 쉼이 '쉼' 으로 남았다.
      ...restingNow(s, now),
      // 19회차: 상한으로 자르기 전 읽을 대상 중 남은 수(못 읽으면 null).
      osLeft: Number.isFinite(s.osLeft) && s.osLeft >= 0 ? s.osLeft : null,
      osNoConfig: Number.isFinite(s.osNoConfig) && s.osNoConfig >= 0 ? s.osNoConfig : null,
    } : null;
  }

  const sampleList = topList(samples, SAMPLE_MAX, (e) => {
    const o = {
      familyName: e.familyName, distroName: e.distroName, distroVersion: e.distroVersion,
      prettyName: e.prettyName, bitness: e.bitness, architecture: e.architecture,
      count: e.count, poweredOn: e.poweredOn, vcenters: e.vcenters.size, appliance: e.appliance, managed: e.managed,
    };
    putTop(o, 'distroAddlVersion', e.addl); putTop(o, 'cpeString', e.cpe); putTop(o, 'buildNumber', e.build);
    putTop(o, 'kernels', e.kernels); putTop(o, 'configOs', e.configOs); putTop(o, 'toolsGuestId', e.toolsGuestId);
    return o;
  });
  const vappList = topList(vapps, VAPP_MAX, (e) => putTop(putTop({ name: e.name, vendor: e.vendor, version: e.version, count: e.count, osMissing: e.osMissing }, 'fullVersions', e.full), 'os', e.os));
  const rawList = topList(raws, RAW_MAX, (e) => ({ raw: e.raw, parse: e.parse, count: e.count }));
  const extraList = topList(extras, 50, (e) => ({ key: e.key, count: e.count, example: e.example }));
  const managedList = topList(managed, MANAGED_MAX, (e) => ({ extensionKey: e.extensionKey, type: e.type, count: e.count }));
  const dimList = (m) => {
    const all = [...m.values()].sort((a, b) => b.missing - a.missing || b.reported - a.reported || String(a.value ?? '').localeCompare(String(b.value ?? '')));
    return { items: all.slice(0, DIM_MAX), omitted: Math.max(0, all.length - DIM_MAX) };
  };
  // 5축 점검 C-1 · D-1: 보고를 하나도 받지 못했으면(위에서 total.detailed 를 null 로 바꾼 경우 — REST 폴백만 · 보고 미수신) 분해 · 분류는 0 이 아니라 못 읽음(null).
  const unread = total.detailed == null;
  let otherBreakdown = null;
  if (!unread) {
    otherBreakdown = { population: breakdownPop };
    for (const [k, m] of Object.entries(dims)) { const l = dimList(m); otherBreakdown[k] = l.items; otherBreakdown[`${k}Omitted`] = l.omitted; }
  }
  return {
    schema: PROBE_SCHEMA,
    generatedAt: now,
    total, noDetail, detailedAge,
    otherBreakdown,
    classify: unread ? null : buildClassify(idEntries, now),
    natureManual: unread ? null : natureManual,
    vcenters: [...rowBy.values()].sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id))),
    samples: sampleList.items, samplesOmitted: sampleList.omitted,
    unparsed: rawList.items, unparsedOmitted: rawList.omitted,
    extraKeys: extraList.items, extraKeysOmitted: extraList.omitted,
    appliances: vappList.items, appliancesOmitted: vappList.omitted,
    managedBy: managedList.items, managedByOmitted: managedList.omitted,
  };
}

/** 정렬 열쇠 — 주 · 부 버전 · 빌드 내림차순(모르면 뒤로). */
function verRank(id) { return [id.major ?? -1, id.minor ?? -1, id.build ?? -1]; }
function rankCmp(a, b) { for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return b[i] - a[i]; return 0; }
const zeroStatus = () => Object.fromEntries(LIFE_STATUS.map((k) => [k, 0]));
/**
 * 4단계(v3.71 — Summary 실제 OS 합계): 분류 입력에 자원(alloc: { vcpu, memMB, diskGB } — 못 읽은 칸은 null)이 있으면 종류 · 버전 · 미분류 · 합계에 더한다.
 * 못 읽은 값은 0 으로 채우지 않고 따로 센다(summaryAllocText.allocCell 규약). 자원이 없는 입력(점검 카드)은 출력 모양이 예전 그대로다.
 */
const zeroAlloc = () => ({ vcpu: 0, memMB: 0, diskGB: 0, vcpuUnknown: 0, memUnknown: 0, diskUnknown: 0 });
function addAlloc(acc, al) {
  if (!al) return;
  const one = (v, k, u) => { if (typeof v === 'number' && Number.isFinite(v)) acc[k] += v; else acc[u] += 1; };
  one(al.vcpu, 'vcpu', 'vcpuUnknown'); one(al.memMB, 'memMB', 'memUnknown'); one(al.diskGB, 'diskGB', 'diskUnknown');
}
/** 내부 합 둘을 더한다(상한 생략분 합 — v3.71). */
function mergeAlloc(acc, b) {
  for (const k of ['vcpu', 'memMB', 'diskGB', 'vcpuUnknown', 'memUnknown', 'diskUnknown']) acc[k] += b[k] || 0;
}
/** 합 → 출력(메모리는 GB · 그 칸을 하나도 못 읽었으면 null). */
export function allocOut(a, n) {
  if (!a) return undefined;
  const v = (sum, unk) => (n > 0 && unk >= n ? null : sum);
  const mem = v(a.memMB, a.memUnknown);
  return { vcpu: v(a.vcpu, a.vcpuUnknown), ramGB: mem == null ? null : Math.round((mem / 1024) * 10) / 10, diskGB: v(Math.round(a.diskGB), a.diskUnknown),
    vcpuUnknown: a.vcpuUnknown, ramUnknown: a.memUnknown, diskUnknown: a.diskUnknown };
}
/** 함대 마이너를 받아들이는 폭 — 표의 최신보다 이만큼 앞선 마이너까지(그 너머는 시험판 · 잘못된 보고로 본다 · 5축 점검 C-3 · B-4 · B2-N5). */
const FLEET_AHEAD_MAX = 1;
/** 함대 마이너를 받아들이려면 그 마이너를 보고한 정식판 일반 VM 이 이만큼 있어야 한다(VM 한 대의 보고가 같은 주 버전 전체를 흔들지 않게 · C2-4). */
const FLEET_MIN_VMS = 2;

/**
 * v3.62(실제 OS 2단계): 보고 있는 VM 의 판정 → 종류 · 버전 행 · 지원 상태 · 설정값과 다름 · 분류하지 못한 이름.
 * 어플라이언스(제품 정보가 있는 VM)는 지원 상태 경고에서 **따로 센다**(사용자 결정 2026-12-01 — 제조사 제품 업데이트로만 OS 가 올라간다).
 *   분류하지 못한 어플라이언스도 어플라이언스로 센다(반증 D8) — summary: 상태 합(일반 · 분류됨) + appliance(전부) + unclassified(일반) = vms.
 * 설정값과 다름은 설정값을 못 읽었거나 비교할 수 없으면 configUnread 로 따로 센다(같다 · 다르다로 단정하지 않는다).
 * 행의 기한은 기준 표 사실(lifecycleFacts), 설명은 VM 마다 판정한 설명의 (상태, 설명)별 대수다 — 행 대표 판정은 두지 않는다(반증 7회차 구조 재설계).
 */
/**
 * VM 마다의 지원 상태 판정 함수를 만든다 — 함대 최신 마이너(entries 에서 본 것)를 반영한 lifecycleOf(판정 기억 포함).
 * buildClassify 와 4단계 VM 목록(osActual.buildOsActualVms)이 **같은 함수**를 쓴다(판정 한 벌 — 목록의 상태와 합계의 상태가 어긋나지 않게).
 * @returns {(id:object)=>object}
 */
export function makeLifeOf(entries, now = Date.now()) {
  // 함대에서 본 가장 높은 마이너(종류 · 주 버전별) — 기준 표가 만들어진 뒤 나온 마이너가 보이면 그것이 최신이다(osLifecycle.js).
  //   시험판 · 템플릿 · 어플라이언스 보고는 빼고, 표의 최신보다 FLEET_AHEAD_MAX 넘게 앞선 값은 받지 않는다(이상값 하나가 같은 주 버전 전체를 흔들지 않게).
  const seen = new Map();   // 종류 · 주 · 마이너 → 보고한 정식판 일반 VM 수
  for (const { id, template, appliance } of entries) {
    if (!id.kind || id.major == null || id.minor == null || id.prerelease || template || appliance) continue;
    const tl = tableLatestMinor(id.kind, id.major, undefined, now);
    if (tl == null || tl.closed || id.minor <= tl.latest || id.minor > tl.latest + FLEET_AHEAD_MAX) continue;
    const k = `${id.kind}\u0000${id.major}\u0000${id.minor}`;
    seen.set(k, (seen.get(k) || 0) + 1);
  }
  const fleetMax = new Map();
  for (const [k, c] of seen) {
    if (c < FLEET_MIN_VMS) continue;
    const [kind, major, minor] = k.split('\u0000');
    const fk = `${kind}\u0000${major}`;
    if (!fleetMax.has(fk) || fleetMax.get(fk) < Number(minor)) fleetMax.set(fk, Number(minor));
  }
  const fleetOf = (id) => (id.major != null ? fleetMax.get(`${id.kind}\u0000${id.major}`) : undefined);
  // 판정 기억 — 같은 판정 입력(종류 · 버전 · 주 · 마이너 · 에디션 갈래 · 연장 커널 · 시험판)은 한 번만(C2-1).
  const lifeMemo = new Map();
  const lifeOf = (id) => {
    const key = lifeInputKey(id);   // 판정 입력 전부 — 열쇠를 여기서 따로 만들지 않는다(반증 5회차 S1)
    if (!lifeMemo.has(key)) lifeMemo.set(key, lifecycleOf(id, { now, fleetMaxMinor: fleetOf(id) }));
    return lifeMemo.get(key);
  };
  lifeOf.fleetOf = fleetOf;
  return lifeOf;
}

/**
 * @param {object[]} entries 판정할 VM 들
 * @param {{ noteMax?:number, fleetEntries?:object[] }} [o] fleetEntries — 함대 최신 마이너를 볼 VM 집합(v3.71 반증 B: Summary 합계와 VM 목록이 **같은 범위 전체**로
 *   보게 — 주지 않으면 entries). 고른 법인 · 성격 · 전원 필터가 '최신 마이너 아님' 판정을 바꾸지 않게 한다. lifeOf — 이미 만든 판정 함수(makeLifeOf)를 함께 쓸 때(Summary).
 */
export function buildClassify(entries, now = Date.now(), { noteMax = NOTE_MAX, fleetEntries = null, lifeOf: given = null } = {}) {
  const lifeOf = given || makeLifeOf(Array.isArray(fleetEntries) ? fleetEntries : entries, now);
  const fleetOf = lifeOf.fleetOf;
  const kinds = new Map();
  const unclassified = new Map();
  const summary = { ...zeroStatus(), appliance: 0, unclassified: 0, vms: 0, old: 0, ageUnknown: 0 };
  const withAlloc = entries.some((e) => e && e.alloc);
  const sumAll = withAlloc ? zeroAlloc() : null;
  // manual(선택 — Summary 만): 판정을 바꾼 수동 지정('appliance' · 'general')을 종류 · 버전 행마다 센다(시안 real-os-nature ③ '어플라이언스 3 · 수동 2').
  //   수동 지정이 있는 행에만 manual 칸을 싣는다(점검 JSON 은 넘기지 않는다 — 합계만 싣는 설계 §3)
  const manualOf = () => ({ appliance: 0, general: 0 });
  const manualOut = (o) => (o.manual && (o.manual.appliance || o.manual.general) ? { manual: o.manual } : {});
  for (const { id, on, appliance, managed, diff, old, ageUnknown, alloc, manual = null } of entries) {
    summary.vms += 1;
    if (sumAll) addAlloc(sumAll, alloc);
    if (old) summary.old += 1;
    if (ageUnknown) summary.ageUnknown += 1;
    if (appliance) summary.appliance += 1;
    if (!id.kind) {
      if (!appliance) summary.unclassified += 1;
      const key = JSON.stringify([id.kindName, id.version ?? '']);
      const u = unclassified.get(key) || { key, name: id.kindName, version: id.version, family: id.family, count: 0, poweredOn: 0, appliance: 0, old: 0, ageUnknown: 0, configDiff: 0, configUnread: 0, reported: new Map(), alloc: withAlloc ? zeroAlloc() : null };
      u.count += 1; if (on) u.poweredOn += 1; if (appliance) u.appliance += 1; if (old) u.old += 1; if (ageUnknown) u.ageUnknown += 1;
      if (manual) (u.manual ||= manualOf())[manual] += 1;
      // v3.73: 분류 못 한 이름도 '설정값과 다름 · 비교 못 함' 을 센다(합계 표 · 목록 칩이 같은 수). 판정 코어는 모르는 배포판을 단정하지 않으므로(configDiffers null —
      //   반증 D 2회차에 B6 '다름' 을 되돌림) 지금은 비교 못 함으로만 들어간다 — 코어가 판정을 넓히면 이 칸이 그대로 받는다.
      if (diff === true) u.configDiff += 1; else if (diff == null) u.configUnread += 1;
      if (u.alloc) addAlloc(u.alloc, alloc);
      bump(u.reported, id.reported, 1);
      unclassified.set(key, u);
      continue;
    }
    const life = lifeOf(id);
    let k = kinds.get(id.kind);
    if (!k) {
      k = { kind: id.kind, name: id.kindName, family: id.family, count: 0, poweredOn: 0, appliance: 0, managed: 0, configDiff: 0, configUnread: 0, old: 0, ageUnknown: 0, status: zeroStatus(), versions: new Map(), alloc: withAlloc ? zeroAlloc() : null };
      kinds.set(id.kind, k);
    }
    const vkey = id.version ?? '';
    let v = k.versions.get(vkey);
    if (!v) {
      v = {
        version: id.version, rank: verRank(id), sample: id, count: 0, poweredOn: 0, appliance: 0, managed: 0, configDiff: 0, configUnread: 0, els: 0, old: 0, ageUnknown: 0,
        status: zeroStatus(), notes: new Map(), points: new Map(), editions: new Map(), alloc: withAlloc ? zeroAlloc() : null,
      };
      k.versions.set(vkey, v);
    }
    // 설명은 VM 마다 판정한 설명을 (상태, 설명)으로 모은다 — 상태 수에 넣는 일반 VM 만(어플라이언스는 상태 수에 없다).
    if (!appliance && life.note) {
      const nk = JSON.stringify([life.status, life.note]);
      const e = v.notes.get(nk) || { status: life.status, note: life.note, count: 0 };
      e.count += 1; v.notes.set(nk, e);
    }
    for (const o of [k, v]) {
      o.count += 1;
      if (o.alloc) addAlloc(o.alloc, alloc);
      if (on) o.poweredOn += 1;
      if (managed) o.managed += 1;
      if (old) o.old += 1;
      if (ageUnknown) o.ageUnknown += 1;
      if (diff === true) o.configDiff += 1; else if (diff == null) o.configUnread += 1;
      if (appliance) o.appliance += 1; else o.status[life.status] += 1;
      if (manual) (o.manual ||= manualOf())[manual] += 1;
    }
    if (rankCmp(verRank(id), v.rank) < 0) v.rank = verRank(id);
    if (id.elsKernel) v.els += 1;
    if (id.point) bump(v.points, id.point, 1);
    if (id.edition) bump(v.editions, id.edition, 1);
    if (!appliance) summary[life.status] += 1;
  }
  const kindAll = [...kinds.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const kindsOut = kindAll.slice(0, KIND_MAX).map((k) => {
    // 5축 점검 C-5: 상한을 넘으면 **많은 순**으로 고른 뒤 버전 순으로 늘어놓는다(오래된 버전 — 지원 종료 판정에 중요한 쪽 — 부터 잘리지 않게).
    const all = [...k.versions.values()];
    //   같은 대수면 오래된 버전을 남긴다(C2-5).
    const kept = all.length > KIND_VER_MAX ? [...all].sort((a, b) => b.count - a.count || rankCmp(b.rank, a.rank)).slice(0, KIND_VER_MAX) : all;
    const vers = kept.sort((a, b) => rankCmp(a.rank, b.rank) || b.count - a.count);
    return {
      kind: k.kind, name: k.name, family: k.family, count: k.count, poweredOn: k.poweredOn, appliance: k.appliance, managed: k.managed,
      configDiff: k.configDiff, configUnread: k.configUnread, old: k.old, ageUnknown: k.ageUnknown, status: k.status, ...manualOut(k),
      ...(k.alloc ? { alloc: allocOut(k.alloc, k.count) } : {}),
      versions: vers.map((v) => {
        // 행은 두 가지만 싣는다(반증 1~7회차 구조 재설계 — '행 대표 판정' 하나로 상태가 섞인 행을 설명하면 대표를 고치는 방식마다 설명이 배지와 어긋났다):
        //   ① 기준 표 사실(lifecycleFacts — 같은 종류 · 버전이면 VM 과 무관) ② VM 마다 판정한 설명을 (상태, 설명)별 대수로(notes — 늘 실제 판정과 같다).
        const f = lifecycleFacts(v.sample, { fleetMaxMinor: fleetOf(v.sample) });
        const notes = [...v.notes.values()].sort((a, b) => b.count - a.count || LIFE_STATUS.indexOf(a.status) - LIFE_STATUS.indexOf(b.status) || a.note.localeCompare(b.note));
        const o = {
          version: v.version, count: v.count, poweredOn: v.poweredOn, appliance: v.appliance, managed: v.managed, configDiff: v.configDiff, configUnread: v.configUnread,
          els: v.els, old: v.old, ageUnknown: v.ageUnknown, status: v.status, ...manualOut(v),
          end: f.end, extEnd: f.extEnd, ext: f.ext, latest: f.latest, latestFrom: f.latestFrom, grade: f.grade, state: f.state,
          ...(f.editionEnds ? { editionEnds: f.editionEnds } : {}),
          ...(v.alloc ? { alloc: allocOut(v.alloc, v.count) } : {}),
          notes: notes.slice(0, noteMax), notesOmitted: Math.max(0, notes.length - noteMax),
        };
        putTop(o, 'points', v.points); putTop(o, 'editions', v.editions);
        return o;
      }),
      versionsOmitted: Math.max(0, all.length - KIND_VER_MAX),
    };
  });
  const un = topList(unclassified, UNCLASSIFIED_MAX, (u) => putTop({ name: u.name, version: u.version, family: u.family, count: u.count, poweredOn: u.poweredOn, appliance: u.appliance, old: u.old, ageUnknown: u.ageUnknown, ...manualOut(u),
    ...(u.alloc ? { alloc: allocOut(u.alloc, u.count), configDiff: u.configDiff, configUnread: u.configUnread } : {}) }, 'reported', u.reported));
  // v3.71(반증 A — 4단계): 상한(종류 KIND_MAX · 분류 못 한 이름 UNCLASSIFIED_MAX)으로 목록에서 잘린 것의 **합** — 표의 행 합이 합계와 같게(조용히 빠지지 않게).
  //   버전 행 상한(KIND_VER_MAX)은 종류 행 수 · 자원이 이미 전부라 합에 빠짐이 없다.
  const restKinds = kindAll.slice(KIND_MAX);
  const restUn = [...unclassified.values()].sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key))).slice(UNCLASSIFIED_MAX);
  let omitted = null;
  if (restKinds.length || restUn.length) {
    const st = zeroStatus(); const al = withAlloc ? zeroAlloc() : null;
    let count = 0; let configDiff = 0; let configUnread = 0; let appliance = 0;
    const om = manualOf();
    for (const o of [...restKinds, ...restUn]) if (o.manual) { om.appliance += o.manual.appliance; om.general += o.manual.general; }
    for (const k of restKinds) {
      count += k.count; configDiff += k.configDiff; configUnread += k.configUnread; appliance += k.appliance;
      for (const [x, c] of Object.entries(k.status)) st[x] += c;
      if (al && k.alloc) mergeAlloc(al, k.alloc);
    }
    for (const u of restUn) { count += u.count; appliance += u.appliance; configDiff += u.configDiff; configUnread += u.configUnread; if (al && u.alloc) mergeAlloc(al, u.alloc); }
    omitted = { kinds: restKinds.length, names: restUn.length, count, configDiff, configUnread, appliance, status: st, ...manualOut({ manual: om }), ...(al ? { alloc: allocOut(al, count) } : {}) };
  }
  return { asOf: LIFECYCLE_AS_OF, summary: sumAll ? { ...summary, alloc: allocOut(sumAll, summary.vms) } : summary, kinds: kindsOut, kindsOmitted: Math.max(0, kindAll.length - KIND_MAX), unclassified: un.items, unclassifiedOmitted: un.omitted,
    ...(omitted ? { omitted } : {}),
    // v3.71(5축 2회차 N4): 분류 못 한 이름의 가짓수(버전과 무관 — '그 밖의 종류 N가지' 의 N 이 이름 · 버전 쌍으로 부풀지 않게). 자원이 있는 입력(Summary)만.
    ...(withAlloc ? { unclassifiedNames: new Set([...unclassified.values()].map((u) => u.name)).size } : {}) };
}

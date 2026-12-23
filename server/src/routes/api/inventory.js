// 요약·호스트·VM·데이터스토어·네트워크·알람·도구사용 — api.js(구 2,445줄) 분할(v2.283.0). 본문은 원본 그대로, 등록 순서는 api.js 호출 순서가 보존한다.
import { requirePerm, requireRole } from '../../auth/auth.js';
import { userHasPermission } from '../../auth/permissions.js'; // v2.583: /top 의 inv.* 집행
import { scopedVcenterIds, inUserScope, writeScopedVcenterIds } from '../../auth/scope.js';
import { store, usageReadable, dsUsageReadable, dsUsedOf, dsUsageUnknownOf, hostCapacityKnown, siteInventoryStale } from '../../store.js'; // v2.771(R6-F3-2) 용량 판정도 store 하나 · v2.915 낡은 값 판정
import { platformSummaryOf } from '../../inventory/platformSummary.js'; // v2.915 가상화 플랫폼 허브
import { numOrNull } from '../../util/numOrNull.js';
import { vmSumsOf, vmAllocOf, newVmSum, vmSumAdd } from '../../vcenter/vmSums.js'; // v3.19.0 /hosts 요약 VM 할당 합 — 점검 표 · 법인별 · 호스트 엑셀과 같은 판정 코어(v3.19.1 '전부 못 읽음' 도 그 모듈이 · v3.19.2 /summary 합도)
import { clusterCountOf } from '../../clustercfg/analyze.js'; // v2.743 LEFT-07 — 클러스터 개수(묶음 키)
const pctOrNullR = (u, t) => (t > 0 ? Math.round((u / t) * 100) : null);
import { browseDatastore, onDemandErrorFields } from '../../vcenter/dsBrowse.js';
import { listMutes, addMute, removeMute, muteCreateIssue, muteDeleteIssue, visibleMutes } from '../../alarm-mutes.js';
import { auditMiddleware } from '../../audit.js'; // v2.478(감사 S15): 알람 음소거는 무기록이었다
import { recordToolUse, getTopTools } from '../../tool-usage.js';
import { memoJson, applyFilters, sortBy, scopeKey, osFamily, vcenterPickOf, vcenterPickKey } from './shared.js';
import { isPagedRequest, prepareVmPage, buildVmPage } from '../../inventory/vmPaging.js'; // v2.730(I-02)
import { parseVmFacets, passGpu, filterVmsByFacets, vmDistribution, VM_FACET_KEYS } from '../../inventory/vmDist.js'; // v2.746(VM 상세 C안)
import { parseSignalQuery, filterVmsBySignal, signalCounts, signalContext, vmSignalsOf } from '../../inventory/vmSignals.js'; // v2.909 가상화 서버 허브
import { vmTotals } from '../../inventory/vmTotals.js';
import { buildOsActual, pickMemoFor } from '../../inventory/osActual.js';   // v3.71 실제 OS 4단계 — Summary 실제 설치 OS 합계
import { osLatestBatch } from '../../inventory/osRecorder.js';   // 〃 — 살아 있는 보고가 없거나 확실하지 않을 때 저장소 기준점(osRowKeyOf 규칙)
import { guestOsOf, pruneScopeOf, registryVcIds } from '../../inventory/osStore.js';   // v3.73 실제 OS 5단계 — Tools 로 확인되지 않은 VM 의 보완 출처(게스트 조회 결과)
import { natureState, natureFlagsOf, natureGenKey } from '../../inventory/natureManual.js';
import { natureBaseOf, natureKey } from '../../inventory/vmNature.js';
import { NATURE_REVIEW_AFTER_MS, NATURE_CLEANUP_WHY, natureVmIndex, naturePresenceOf } from '../../inventory/natureView.js';   // v3.80 VM 성격 수동 지정(지정 목록과 같은 정리 판정)
import { samplingUnreadReasons } from '../../metrics/sampler.js';
import { restCollected } from '../../inventory/vcSource.js';
import { vmByVcenter } from '../../inventory/vmByVcenter.js';
import { loadVmHygieneSettings, vmHygieneJudgeRev } from '../../vmhygiene/settings.js';
import { vmInsightOf } from '../../inventory/vmInsight.js'; // v3.21.0 VM 탭 '분석' 보기
import { createYielder } from '../../util/timeSlice.js';
import { codeOf503 } from '../../util/persistent503.js';
import { isAdminReq } from '../../auth/addressMask.js';   // v3.65 NIC MAC 가림 판본
import { maskHostNicMacs, maskVmNicMacs } from '../../inventory/nicMacMask.js';

/**
 * 인벤토리 조회 권한 게이트(v2.536 — 인증·인가 전수 감사).
 *
 * ⚠ **`inv.*` 6종은 v2.535 까지 서버에서 한 번도 집행되지 않았다.** 카탈로그
 * (`auth/permissions.js PERMISSION_CATALOG` '인벤토리' 그룹)에 6개가 있고 설정 › 사용자 관리
 * 화면이 체크박스로 켜고 끄게 하는데, `requirePerm('inv.…')` 를 쓰는 곳은 **알람 음소거
 * 쓰기 2곳뿐**이었다(`grep -rn "requirePerm('inv\." src/` = 2건). 실제로 쓰이던 자리는
 * `web/src/App.jsx:51-58` 의 **탭 표시 조건** — 즉 **클라이언트 전용 접근제어**였다.
 *
 * 실측(v2.536, mock 스냅샷 vms 2,242 · hosts 186 · ds 38): `viewer` 의 권한을 `dashboard`
 * 하나로 줄여도 `/api/vms` 500건 · `/api/hosts` 186건 · `/api/datastores` 38건 ·
 * `/api/alarms` 58건 · `/api/vcenters` 11건이 **200 으로 그대로** 나왔다. 같은 하니스에서
 * `/api/tools/storage` 는 403 이었다 — 게이트가 있는 경로는 막히므로 하니스가 아니라
 * **게이트가 없던 것**이다. v2.480(중계 주소)·v2.506(svcmon)과 **같은 계열**이다.
 *
 * ※ vCenter 범위(scope)는 이 결함과 무관하게 **정상 동작한다**(같은 실측에서 scope 제한 계정은
 *   2,242건 중 240건·1개 vCenter 만 받았다). 범위 축은 건드리지 않았다.
 *
 * 유지 규칙:
 *  - **키는 `web/src/App.jsx` 의 탭 `perm` 과 글자 그대로 같아야 한다.** 다르면 '메뉴는 보이는데
 *    API 는 403' 이 되어 사용자가 장애로 오해한다(v2.506 svcmon 에서 실제로 겪은 문제).
 *  - 집계(`/summary`·`/overview`·`/compare/matrix`·`/top`)는 **`dashboard` 수준으로 남겨 뒀다** —
 *    개수·합계만 주고 이름·IP 를 주지 않는다. 조용히 둔 것이 아니라 이 주석이 그 경계를 밝힌다.
 *  - 기본 매트릭스는 operator·viewer 모두 `inv.*` 6종을 **전부 갖는다** — 기본 설치에서는
 *    동작이 바뀌지 않고, 관리자가 명시적으로 뺀 현장에서만 이제 실제로 막힌다.
 */
const invHosts = requirePerm('inv.hosts');
const invVms = requirePerm('inv.vms');
const invDs = requirePerm('inv.datastores');
const invNet = requirePerm('inv.networks');
const invAlarms = requirePerm('inv.alarms');

/** v2.631(WEB2631-02): 알람 시각(ISO 문자열 또는 epoch ms) → ms. 못 읽으면 null. 숫자 문자열은 Date.parse 에 넘기지 않는다(v2.562). */
export function alarmTimeMs(t) {
  if (typeof t === 'number') return Number.isFinite(t) ? t : null;
  if (typeof t !== 'string' || !t.trim()) return null;
  if (/^\d+$/.test(t.trim())) { const n = Number(t); return Number.isFinite(n) ? n : null; }
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : null;
}
const SEV_RANK = { critical: 0, warning: 1 };
/** 최신순(시각 내림차순) · 동률은 심각도 · 시각 없는 것은 뒤. 새 배열을 돌려준다. */
export function sortAlarmsRecent(list) {
  return list
    .map((a, i) => [alarmTimeMs(a?.time), a, i])
    .sort((x, y) => {
      if (x[0] == null || y[0] == null) { if (x[0] == null && y[0] == null) return x[2] - y[2]; return x[0] == null ? 1 : -1; }
      if (y[0] !== x[0]) return y[0] - x[0];
      const sx = SEV_RANK[x[1]?.severity] ?? 2, sy = SEV_RANK[y[1]?.severity] ?? 2;
      return sx !== sy ? sx - sy : x[2] - y[2];
    })
    .map((r) => r[1]);
}

/**
 * v2.730(검토 I-02): /vms 의 범위·조건 판정 한 벌 — 페이지 판정(캐시 앞, 순서 기억을 다시 만들 때)과 본 계산이
 * 같은 일치 집합을 보게 라우트 본문에서 떼어 냈다(본문은 예전 그대로). 범위(scope)는 applyFilters 가 먼저 강제한다.
 */
function matchVms(snap, q, user) {
  // v2.670: ?nameOnly=1 — VM 이름만 검색(Platform 화면 '전체 vCenter VM 이름 조회'). 범위(scope)는 applyFilters 가 먼저 강제한다.
  const nameOnly = q.nameOnly === '1' || q.nameOnly === 'true';
  let vms = applyFilters(snap.vms, q, snap, nameOnly ? ['name'] : ['name', 'guestOS', 'ipAddress', 'host'], user);

  // 필터 단일 패스(v2.343 #7): 종전엔 조건마다 .filter 로 최대 14회 전체 재순회+중간 배열을
  // 만들었다(5,000행 × 14패스/요청). 조건 판정과 GPU 집계를 한 루프에 합친다 — 의미는 동일
  // (gpuCounts 는 GPU 필터 '이전' 집합 기준, gpu/gpuType 필터는 그 뒤 적용 — 기존 순서 보존).
  const num = (v) => (v === undefined || v === '' ? undefined : Number(v));
  const ranges = [
    ['cpuCount', num(q.vcpuMin), num(q.vcpuMax)],
    ['memMB', num(q.ramMinGB) != null ? num(q.ramMinGB) * 1024 : undefined, num(q.ramMaxGB) != null ? num(q.ramMaxGB) * 1024 : undefined],
    ['storageGB', num(q.diskMinGB), num(q.diskMaxGB)],
    ['cpuUsagePct', num(q.cpuUsageMin), num(q.cpuUsageMax)],
    ['memUsagePct', num(q.memUsageMin), num(q.memUsageMax)],
  ].filter(([, min, max]) => (min != null && !Number.isNaN(min)) || (max != null && !Number.isNaN(max)));
  const osq = q.os ? String(q.os).toLowerCase() : null;
  const wantGpu = q.gpu === '1' || q.gpu === 'true';
  const gpuType = (v) => v.gpu?.type || null;
  const gpuCounts = { total: 0, vgpu: 0, passthrough: 0, mixed: 0 };
  const out = [];
  for (const v of vms) {
    if (q.powerState && v.powerState !== q.powerState) continue;
    if (q.host && v.host !== q.host) continue; // 특정 ESXi 호스트의 VM만(호스트 상세 → VM 목록)
    let hit = true;
    for (const [field, min, max] of ranges) {
      // v2.631(감사 AX2-03): 값이 없는 항목(null)은 범위 조건에 맞지 않는다 — JS 비교에서 null 은 0 으로 강제돼
      //   'cpuUsageMax=5' 가 사용률 미상 VM 을 '0%' 로 통과시켰다(같은 응답 totals.usageUnknown 은 미상으로 센다).
      const val = numOrNull(v[field]);
      if (val == null) { hit = false; break; }
      if (min != null && !Number.isNaN(min) && !(val >= min)) { hit = false; break; }
      if (max != null && !Number.isNaN(max) && !(val <= max)) { hit = false; break; }
    }
    if (!hit) continue;
    if (osq && !String(v.guestOS).toLowerCase().includes(osq)) continue;
    if (q.toolsStatus && v.toolsStatus !== q.toolsStatus) continue;
    // GPU 집계는 GPU 필터 이전 집합 기준(현재 필터 범위의 GPU 분포 표시용).
    if (v.gpu) {
      gpuCounts.total++;
      const t = gpuType(v);
      if (t === 'vgpu') gpuCounts.vgpu++;
      else if (t === 'passthrough') gpuCounts.passthrough++;
      else if (t === 'mixed') gpuCounts.mixed++;
    }
    if (wantGpu && !v.gpu) continue;
    if (q.gpuType && gpuType(v) !== q.gpuType) continue;
    out.push(v);
  }
  return { vms: out, gpuCounts };
}

/**
 * v2.746(VM 상세 C안): /vms 의 집합 셋을 한 번에 만든다 — 페이지 판정(캐시 앞)과 본 계산이 **같은 함수**를 쓴다(판정 한 벌).
 *  ① `pre`   = matchVms(gpu·gpuType·패널 선택 키를 뺀 쿼리) — 분포(dist)의 바탕. GPU 도 패널 하나로 다룬다.
 *  ② `kpiVms` = pre 를 예전 gpu·gpuType 판정으로 거른 것 — **예전 vms 와 같은 배열(순서 포함)**. KPI(totals)는 이것으로만.
 *               `sort` 를 주면 예전처럼 정렬한 뒤 KPI·목록을 만든다(부동소수 합계까지 예전과 같게 — 합은 순서에 따라 비트가 달라진다).
 *  ③ `items`  = kpiVms 를 cpuBin·memBin·power·osName 으로 거른 것 — total·정렬·페이지의 집합. 선택이 없으면 kpiVms 그 자체.
 * gpuCounts 는 예전에도 GPU 필터 '이전' 집합 기준이었다 — matchVms 가 gpu 키 유무와 무관하게 같은 값을 센다.
 */
const FACET_STRIP_KEYS = ['gpu', 'gpuType', ...VM_FACET_KEYS];
// v2.909(가상화 서버 허브): `signal`(inventory/vmSignals.js)도 items 만 거른다 — KPI(totals)·분포(dist)는 따르지 않는다(패널 선택과 같은 규칙).
//   signal 이 없으면 items 는 예전과 같은 배열이다.
function matchVmsFacet(snap, q, user, sel, { sort = null, signal = null, ctx = null } = {}) {
  const q0 = { ...q };
  for (const k of FACET_STRIP_KEYS) delete q0[k];
  const pre = matchVms(snap, q0, user);
  let kpiVms = (sel.gpu || sel.gpuTypeRaw) ? pre.vms.filter((v) => passGpu(v, sel)) : pre.vms;
  if (sort) kpiVms = sort(kpiVms);
  return { pre: pre.vms, gpuCounts: pre.gpuCounts, kpiVms, items: filterVmsBySignal(filterVmsByFacets(kpiVms, sel), signal, ctx) };
}

/** v2.909: 신호 판정 문맥 — 'VM 구성 점검' 설정(스냅샷 기준 일수·예외 · 보류). 캐시 키에는 판정 개정(설정 rev + 보류 세대)을 넣는다(설정 · 보류를 바꾸면 다음 요청부터 새 판정 —
 *   재반증 r3770q: rev 만이면 보류를 바꾼 뒤 TTL 동안 ‘오래된 스냅샷’ 신호가 옛 판정). */
function vmSignalCtx() {
  const s = loadVmHygieneSettings();
  return { ctx: signalContext(s, Date.now()), rev: vmHygieneJudgeRev(s) };
}

export function registerInventory(api) {

// Consolidated summary: SUM of every resource across all vCenters, with
// allocation totals, overcommit ratios, OS distribution and per-vCenter
// contribution. Optional ?vcenterId= / ?region= scoping.
// 랜딩/요약 화면 — 전 사용자가 15초마다 폴링하는 무거운 경로. single-flight로 동시요청을 1회
// 계산에 합류시켜 '다수 동시 클릭 시 사용자 수만큼 재계산'을 제거한다.
api.get('/summary', (req, res) => memoJson(req, res, 'summary', (snap) => {
  const vcenters = applyFilters(snap.vcenters.map((v) => ({ ...v, vcenterId: v.id })), req.query, snap, ['name'], req.user);
  const vcIds = new Set(vcenters.map((v) => v.id));
  const hosts = snap.hosts.filter((h) => vcIds.has(h.vcenterId));
  const vms = snap.vms.filter((v) => vcIds.has(v.vcenterId));
  const datastores = snap.datastores.filter((d) => vcIds.has(d.vcenterId));
  const networks = snap.networks.filter((n) => vcIds.has(n.vcenterId));
  const alarms = snap.alarms.filter((a) => vcIds.has(a.vcenterId));
  const sum = (arr, fn) => arr.reduce((a, x) => a + (fn(x) || 0), 0);

  // v2.743(감사 LEFT-07): 클러스터 묶음 키(vCenter + clusterRef, ref 없는 vCenter 는 이름) 수 — 다른 데이터센터의 같은 이름 클러스터를
  //   합치지 않고 독립 호스트('standalone')를 클러스터로 세지 않는다.
  //   공개 API /inventory/summary 와 같은 함수(clusterCountOf)다(대조 계약).
  const clusters = clusterCountOf(hosts);
  const cpuCores = sum(hosts, (h) => h.cpuCores);
  const cpuTotalMhz = sum(hosts, (h) => h.cpuTotalMhz);
  const cpuUsedMhz = sum(hosts, (h) => h.cpuUsageMhz);
  const memTotalMB = sum(hosts, (h) => h.memTotalMB);
  const memUsedMB = sum(hosts, (h) => h.memUsageMB);
  // v2.595(감사 R2595-04): 사용률은 개요·vCenter 카드와 같은 기준 — 사용량을 읽을 수 있는 호스트만(store.usageReadable).
  //   합계(Used/Total GHz·GB)는 공개 API /inventory/summary 와의 대조 계약 때문에 전 호스트 그대로 둔다.
  const hostsR = hosts.filter(usageReadable);
  const cpuPctR = pctOrNullR(sum(hostsR, (h) => h.cpuUsageMhz), sum(hostsR, (h) => h.cpuTotalMhz));
  const memPctR = pctOrNullR(sum(hostsR, (h) => h.memUsageMB), sum(hostsR, (h) => h.memTotalMB));
  // v2.631(감사 AX2-01·WEB2631-01): 스토리지 합계는 롤업(store.rollupsOf)과 같은 기준 — 사용량을 읽은 DS 만 용량·사용 양쪽에 넣는다.
  //   usedGB 가 null 인 DS 를 사용 0 으로 더하면 여유가 부풀고 사용률이 낮아진다(개요 85% vs 요약 27% 실측). 뺀 개수는 storage.usageUnknown.
  const dsR = datastores.filter(dsUsageReadable);
  const storCapGB = sum(dsR, (d) => d.capacityGB);
  const storUsedGB = sum(dsR, dsUsedOf);
  const storCapAllGB = sum(datastores, (d) => d.capacityGB);
  const dsUsageUnknownCount = datastores.filter(dsUsageUnknownOf).length;

  // VM allocation totals (what is provisioned, regardless of host capacity)
  // v3.19.2: 합은 판정 코어(vcenter/vmSums.js) — 못 읽은 cpuCount · memMB(null · '')는 0 으로 더하지 않고 따로 센다(vcpuUnknown · ramUnknown).
  //   VM 이 있는데 하나도 못 읽었으면 합은 0 이 아니라 null(vmAllocOf). 이 합은 **템플릿 포함**이다(전 VM 인벤토리 — 공개 API vmVcpu · vmRamMB 와 같은 값).
  const vmAllSum = vmSumsOf(vms, { includeTemplates: true });
  const { vcpu: vmVcpu, memMB: vmRamMB } = vmAllocOf(vmAllSum);
  // v2.771(점검 R6-F3-2): 용량(코어·CPU·메모리 총량)을 못 읽은 호스트(REST 폴백 — store.hostCapacityKnown)가 있으면 분모는 읽은 호스트만,
  //   분자는 전 VM 이라 vCPU:코어·RAM 오버커밋이 부푼다(실측 2:1·50% → 4·100%). 형제 /tools/capacity·compareMatrix(C2-06)와 같은 규칙 —
  //   비율은 null('—')이고 뺀 호스트 수를 hostsCapacityUnknown 으로 싣는다. 합계(cpuCores·memTotalGB)는 공개 API 대조 계약이라 그대로 둔다.
  const hostsCapacityUnknown = hosts.length - hosts.filter(hostCapacityKnown).length;
  // v2.727(감사 C-01): storageGB 는 v2.719 부터 못 읽으면 null 이다 — sum() 이 0 으로 더해 프로비저닝 합계가 조용히 작아졌다.
  //   합은 읽은 VM 만(sum 이 null 을 건너뛴다)이고 뺀 수를 vmStorageUnknown 으로 밝힌다(공개 API /inventory/summary 도 같은 이름).
  const vmProvGB = sum(vms, (v) => v.storageGB);
  const vmStorageUnknown = vms.filter((v) => numOrNull(v.storageGB) == null).length;

  // OS allocation table can be filtered by power state and VM/template.
  const osVms = vms.filter((v) => {
    if (req.query.power === 'on' && v.powerState !== 'POWERED_ON') return false;
    // 'off' = POWERED_ON이 아님(정지+일시중단 포함) — vmsPoweredOff·guest-os 엔드포인트와 정의 통일.
    if (req.query.power === 'off' && v.powerState === 'POWERED_ON') return false;
    if (req.query.kind === 'template' && !v.template) return false;
    if (req.query.kind === 'vm' && v.template) return false;
    return true;
  });
  const osDist = {};
  const osAlloc = {}; // OS family -> { vms, vcpu, ramMB, diskGB }
  for (const v of osVms) {
    const f = osFamily(v.guestOS);
    osDist[f] = (osDist[f] || 0) + 1;
    const a = osAlloc[f] || (osAlloc[f] = { name: f, vms: 0, sum: newVmSum(), diskGB: 0, storageUnknown: 0 });
    a.vms += 1;
    vmSumAdd(a.sum, v);                                // v3.19.2: 못 읽은 cpuCount · memMB 는 합에서 빼고 센다(템플릿은 위 kind 필터가 정한다)
    const sg = numOrNull(v.storageGB);                 // v2.727(C-01): null 은 합에서 빼고 센다
    if (sg == null) a.storageUnknown += 1; else a.diskGB += sg;
  }

  const round = (v, d = 0) => Number((v || 0).toFixed(d));

  // Per-vCenter contribution (the SUM each site adds to the whole).
  // vCenter마다 hosts/vms/datastores 전체를 재필터하면 O(vCenter×N)이라 28×5,800으로 커진다.
  // 호스트/VM/DS를 vcenterId 기준으로 '1회' 그룹핑(O(N))한 뒤 누적한다(롤업 규칙).
  const acc = new Map(); // vcId -> { hosts, vms, vmsOn, cpuCores, memMB, dsCapGB, dsUnknown, vcpu, ramMB, provGB, powerW }
  const bucket = (id) => { let b = acc.get(id); if (!b) { b = { hosts: 0, vms: 0, vmsOn: 0, cpuCores: 0, memMB: 0, dsCapGB: 0, dsCapAllGB: 0, dsUnknown: 0, vm: newVmSum(), provGB: 0, storageUnknown: 0, powerW: 0, powerN: 0, capUnknown: 0 }; acc.set(id, b); } return b; };
  // 2차 공통 기능 점검 10회차: vCenter 별로도 전체 합계(v2.771 R6-F3-2 hostsCapacityUnknown)와 같은 판정으로 '용량을 못 읽은 호스트' 를 센다.
  //   예전엔 그 수를 싣지 않아 Summary 의 vCenter 별 가상화율(할당 ÷ 물리)이 분모만 빠진 부분 합으로 부풀었다. 합(cpuCores · memTotalGB)은 예전 그대로(공개 API 대조 계약).
  for (const h of hosts) { const b = bucket(h.vcenterId); b.hosts++; b.cpuCores += h.cpuCores || 0; b.memMB += h.memTotalMB || 0; if (!hostCapacityKnown(h)) b.capUnknown++; if (h.powerWatts > 0) { b.powerW += h.powerWatts; b.powerN++; } }
  // v2.727(C-01): provGB 는 읽은 VM 만, 못 읽은 수는 storageUnknown. v3.19.2: vCPU · 메모리도 같은 규칙 — 코어 vmSumAdd(못 읽은 수는 b.vm.vcpuUnknown · memUnknown).
  for (const v of vms) { const b = bucket(v.vcenterId); b.vms++; if (v.powerState === 'POWERED_ON') b.vmsOn++; vmSumAdd(b.vm, v); const sg = numOrNull(v.storageGB); if (sg == null) b.storageUnknown++; else b.provGB += sg; }
  // v2.631(AX2-01): vCenter 카드(롤업 storageTotalTB)와 같은 기준 — 사용량 미상 DS 는 용량에서 빼고 개수를 싣는다.
  //   v2.632(AX1-2632-04·WEB2632-01): 설치 용량 전체(미상 DS 포함)는 storageTotalTBAll 로 따로 싣는다 — 프로비저닝 비교는 그 값을 쓴다.
  for (const d of datastores) { const b = bucket(d.vcenterId); b.dsCapAllGB += d.capacityGB || 0; if (dsUsageReadable(d)) b.dsCapGB += d.capacityGB || 0; else if (dsUsageUnknownOf(d)) b.dsUnknown++; }
  const byVcenter = vcenters.map((vc) => {
    const b = acc.get(vc.id) || bucket(vc.id);
    const vmAl = vmAllocOf(b.vm);                         // v3.19.2: VM 이 있는데 하나도 못 읽었으면 null(0 이 아니다)
    return {
      id: vc.id, name: vc.name, region: vc.location?.region, status: vc.status,
      hosts: b.hosts,
      vms: b.vms,
      vmsPoweredOn: b.vmsOn,
      cpuCores: b.cpuCores,
      memTotalGB: round(b.memMB / 1024),
      hostsCapacityUnknown: b.capUnknown,                 // 2차 공통 기능 점검 10회차: 용량을 못 읽어 cpuCores · memTotalGB 에서 뺀 호스트 수
      storageTotalTB: round(b.dsCapGB / 1024, 1),
      storageTotalTBAll: round(b.dsCapAllGB / 1024, 1),   // 미상 DS 포함 설치 용량(프로비저닝 비교용)
      datastoresUsageUnknown: b.dsUnknown,
      vcpuAllocated: vmAl.vcpu,                           // 읽은 VM 만의 합(vcpuUnknown > 0 이면 부분 합 — 최소값) · 전부 못 읽으면 null
      ramAllocatedGB: vmAl.memMB == null ? null : round(vmAl.memMB / 1024),
      vcpuUnknown: b.vm.vcpuUnknown,                      // v3.19.2: vCPU 를 못 읽어 vcpuAllocated 에서 뺀 VM 수(템플릿 포함)
      ramUnknown: b.vm.memUnknown,                        // v3.19.2: 메모리를 못 읽어 ramAllocatedGB 에서 뺀 VM 수
      provisionedTB: round(b.provGB / 1024, 1),
      vmStorageUnknown: b.storageUnknown,                 // v2.727(C-01): 용량을 못 읽어 provisionedTB 에서 뺀 VM 수
      // v2.720(감사 B1-04): 전력을 보고한 호스트가 0대면 0 kW 가 아니라 null(측정 없음) — store.powerOf 와 같은 규칙.
      //   측정 대수(powerServers)를 함께 실어 합계 쪽이 null 행을 빼고 그 개수를 밝힌다.
      powerKw: b.powerN > 0 ? round(b.powerW / 1000, 1) : null,
      powerServers: b.powerN,
    };
  }).sort((a, b) => b.vms - a.vms);

  const powerWatts = sum(hosts, (h) => h.powerWatts);
  const powerReporting = hosts.filter((h) => h.powerWatts > 0).length;

  return {
    generatedAt: snap.generatedAt,
    source: snap.source,
    counts: {
      vcenters: vcenters.length,
      vcentersConnected: vcenters.filter((v) => v.status === 'connected').length,
      clusters,
      hosts: hosts.length,
      hostsConnected: hosts.filter((h) => h.connectionState === 'CONNECTED').length,
      hostsMaintenance: hosts.filter((h) => h.connectionState === 'MAINTENANCE').length,
      hostsDisconnected: hosts.filter((h) => h.connectionState === 'DISCONNECTED').length,
      vms: vms.length,
      vmsPoweredOn: vms.filter((v) => v.powerState === 'POWERED_ON').length,
      vmsPoweredOff: vms.filter((v) => v.powerState !== 'POWERED_ON').length,
      datastores: datastores.length,
      networks: networks.length,
      alarms: alarms.length,
      alarmsCritical: alarms.filter((a) => a.severity === 'critical').length,
      alarmsWarning: alarms.filter((a) => a.severity === 'warning').length,
    },
    compute: {
      cpuCores,
      cpuTotalGhz: round(cpuTotalMhz / 1000, 1),
      cpuUsedGhz: round(cpuUsedMhz / 1000, 1),
      cpuUsagePct: cpuPctR,
      memTotalGB: round(memTotalMB / 1024),
      memUsedGB: round(memUsedMB / 1024),
      memUsagePct: memPctR,
      hostsUsageExcluded: hosts.length - hostsR.length,
      hostsCapacityUnknown,                               // v2.771(R6-F3-2): 용량 미상 호스트(합계는 읽은 호스트만의 합이다)
    },
    storage: {
      capacityTB: round(storCapGB / 1024, 1),
      usedTB: round(storUsedGB / 1024, 1),
      freeTB: round((storCapGB - storUsedGB) / 1024, 1),
      // 사용량을 읽은 DS 가 없으면 0% 가 아니라 모른다(null — v2.600 LO2600-01 과 같은 규칙).
      usagePct: pctOrNullR(storUsedGB, storCapGB),
      usageUnknown: dsUsageUnknownCount,                 // 사용량을 못 읽어 합계에서 뺀 DS 수
      // 미상 DS 포함 설치 용량 — '전체 스토리지'·할당/물리 비율은 이 값을 쓴다(v2.632 AX1-2632-04: 읽은 DS 만의
      //   capacityTB 로 나누면 미상 DS 가 많을수록 과할당이 거짓으로 부푼다). 사용률·여유는 capacityTB 기준.
      capacityTBAll: round(storCapAllGB / 1024, 1),
    },
    power: {
      watts: powerWatts,
      kw: round(powerWatts / 1000, 1),
      reporting: powerReporting,
      // Rough annual energy & cost projection (24/7), informational only.
      annualMwh: round((powerWatts * 24 * 365) / 1e9, 1),
    },
    allocation: {
      vcpuAllocated: vmVcpu,                              // v3.19.2: 읽은 VM 만의 합 · VM 이 있는데 하나도 못 읽었으면 null
      ramAllocatedGB: vmRamMB == null ? null : round(vmRamMB / 1024),
      vcpuUnknown: vmAllSum.vcpuUnknown,                  // v3.19.2: vCPU 를 못 읽어 합에서 뺀 VM 수(공개 API vmVcpuUnknown 과 같은 수)
      ramUnknown: vmAllSum.memUnknown,                    // v3.19.2: 메모리를 못 읽어 합에서 뺀 VM 수(공개 API vmRamUnknown)
      provisionedStorageTB: round(vmProvGB / 1024, 1),
      vmStorageUnknown,                                   // v2.727(C-01): 용량을 못 읽어 provisionedStorageTB 에서 뺀 VM 수
      // Overcommit: allocated vCPU / physical cores, allocated RAM / physical RAM
      //   v3.19.2: 분자(할당 합)를 하나도 못 읽었으면 비율도 null. 일부만 못 읽었으면 읽은 값으로 낸 최소값이다(화면이 vcpuUnknown · ramUnknown 으로 '≥' 를 붙인다).
      vcpuPerCore: hostsCapacityUnknown > 0 || vmVcpu == null ? null : cpuCores > 0 ? round(vmVcpu / cpuCores, 2) : 0,
      ramOvercommitPct: hostsCapacityUnknown > 0 || vmRamMB == null ? null : memTotalMB > 0 ? Math.round((vmRamMB / memTotalMB) * 100) : 0,
      hostsCapacityUnknown,                               // v2.771(R6-F3-2): 용량을 못 읽은 호스트 수(있으면 위 두 비율은 null)
      avgVmPerHost: hosts.length > 0 ? round(vms.length / hosts.length, 1) : 0,
    },
    osDistribution: Object.entries(osDist).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
    osAllocation: Object.values(osAlloc).map((a) => { const al = vmAllocOf(a.sum); return {
      name: a.name,
      vms: a.vms,
      vcpu: al.vcpu,                                    // v3.19.2: 읽은 VM 만의 합 · 그 OS 의 VM 을 하나도 못 읽었으면 null
      ramGB: al.memMB == null ? null : round(al.memMB / 1024),
      vcpuUnknown: a.sum.vcpuUnknown,                   // v3.19.2: vCPU 를 못 읽어 vcpu 에서 뺀 VM 수
      ramUnknown: a.sum.memUnknown,                     // v3.19.2: 메모리를 못 읽어 ramGB 에서 뺀 VM 수
      diskGB: a.diskGB,
      diskTB: round(a.diskGB / 1024, 1),
      storageUnknown: a.storageUnknown,                 // v2.727(C-01)
    }; }).sort((a, b) => (b.vcpu ?? -1) - (a.vcpu ?? -1)),   // 못 읽은 행(null)은 뒤로
    byVcenter,
  };
  // 본문은 applyFilters(req.user)로 스코프되지만 memoJson 캐시 키에 scope 서명이 없으면 무제한
  // 계정의 전체 요약이 범위 제한 계정에 캐시로 새어 나간다(상시 폴링 경로 — 실제 유출). extraKey 필수.
}, { extraKey: scopeKey(req.user, store.get()) }));

// v3.71(실제 OS 4단계 — 시안 docs/design/real-os/Main.dc.html · 컨펌 2026-12-01): Summary 'OS 종류 · 버전별 vCPU · 메모리 · 디스크 합계' 의 **실제 설치 OS** 기준.
//   범위는 /summary 와 같은 applyFilters(사용자 scope 를 요청 필터보다 먼저) · 응답 캐시는 범위 서명 열쇠(extraKey — 범위 계정에 전 법인 합계가 새지 않게).
//   판정은 한 벌(inventory/osActual.js 머리 주석 — 판정 코어 · 지원 상태 · 보고 없음 사유는 점검 카드와 같은 함수). 쿼리 power(all/on/off) · kind(all/vm/template) · nature(all/general/special).
api.get('/summary/os-actual', (req, res) => memoJson(req, res, 'summary-os-actual', (snap) => {
  const vcenters = applyFilters(snap.vcenters.map((v) => ({ ...v, vcenterId: v.id })), req.query, snap, ['name'], req.user);
  const vcIds = new Set(vcenters.map((v) => v.id));
  const vms = snap.vms.filter((v) => vcIds.has(v.vcenterId));
  // 함대 최신 마이너는 사용자 범위 전체로(요청 필터 전 — VM 목록 /tools/guest-os/actual-vms 와 같은 집합 · v3.71 반증 B)
  const allowed = scopedVcenterIds(req.user, snap);
  const fleetVcenters = allowed ? snap.vcenters.filter((v) => allowed.has(v.id)) : snap.vcenters;
  const fleetVms = allowed ? snap.vms.filter((v) => allowed.has(v.vcenterId)) : snap.vms;
  const latestOf = osLatestBatch();
  const nl = natureState();   // 목록 · 표지를 같은 읽기에서(반증 E 3회차 R-2)
  const natureSame = new Set();   // 자동 판정과 같은 지정(정리 대상) — '다시 확인' 수에서 뺀다(지정 목록과 같은 판정 — 디버깅 1회차)
  const out = buildOsActual(vms, vcenters, { latestOf, guestOf: guestOsOf, memo: pickMemoFor(snap), power: req.query.power, kind: req.query.kind, nature: req.query.nature, fleetVms, fleetVcenters,
    natures: nl.map, natureSameOut: natureSame });   // v3.80 VM 성격 수동 지정(VM 목록 · 점검 카드와 같은 판정)
  // 지정 파일을 못 읽음 · 손상 — 수에 지정이 빠졌을 수 있다(조용히 세지 않는다 — 5축 M1 · 반증 E A3 · C2). 열쇠에 상태가 들어가 캐시에 남지 않는다(natureGenKey)
  Object.assign(out, natureFlagsOf(nl, allowed));   // 범위 계정에는 범위 안 항목 문제 수만(디버깅 1회차)
  // 기동 뒤 한 번도 못 읽음 — 지정 수는 모른다(0 이 아니다 · 3회차 화면 확인): 수동 지정 수 · 다시 확인 수를 싣지 않는다
  if (nl.neverRead) { if (out.support) out.support.manual = null; } else {
    // 5축 2회차(결정 ③ 의 통제가 첫 화면에도): 이 범위의 지정 수 · 지정(확인)한 지 기한을 넘긴 수 — 메모리의 지정 시각만 센다(DB 조회 없음 · O(지정 수)). 'OS 가 바뀜' 은 지정 목록에만.
    //   세는 집합은 VM 목록 칩(natureTotal)과 같다(반증 E 3회차 R-4: 스냅샷의 vCenter 만 세면 등록에서 빠진 vCenter 의 지정이 빠져 링크를 따라간 목록과 수가 달랐다) —
    //   범위 안 전부 · 요청이 고른 vCenter(vcenterId · vcenterIds)면 그 id 만(빠진 vCenter 를 고른 것도) · 지역 · 이름 필터면 그 조건에 맞는 지금 있는 vCenter 만
    //   (빠진 vCenter 는 지역 · 이름을 모른다). 좁혔는지는 **요청 쿼리로** 본다(4회차 S-1: vCenter 수 비교는 '지금 있는 vCenter 전부' 를 고른 요청을 좁히지 않은 것으로 봤다).
    const pick = vcenterPickOf(req.query, snap);
    const byPresent = !!(req.query.region || req.query.q);
    //   '다시 확인' 은 지정 목록의 상태와 같은 판정 — 정리 대상(자동 판정과 같아짐 · VM 없음 · vCenter 빠짐)이 먼저다(디버깅 1회차: Summary '다시 확인 1' 을 따라간 목록은 '다시 확인 0').
    //   기한을 넘긴 지정이 있을 때만 VM 색인 · 정리 범위를 만든다(대부분 요청은 O(지정 수) 그대로).
    const now = Date.now(); let total = 0; let old = 0; let ctx = null;
    for (const e of nl.map.values()) {
      if ((allowed && !allowed.has(e.vcenterId)) || (pick && !pick.has(e.vcenterId)) || (byPresent && !vcIds.has(e.vcenterId))) continue;
      total += 1;
      if (!(now - natureBaseOf(e) > NATURE_REVIEW_AFTER_MS)) continue;
      if (!ctx) {
        const idx = natureVmIndex(snap, restCollected);
        let scope = null;   // 첫 병합 전에는 '다 읽은 vCenter' 를 모른다(지정 목록과 같은 규칙)
        if (!store.beforeFirstCollection()) { try { scope = pruneScopeOf(snap, { registryIds: registryVcIds(), unread: samplingUnreadReasons(snap) }); } catch { scope = null; } }
        const mockVc = new Set((snap.vcenters || []).filter((v) => v && v.mock === true).map((v) => String(v.id)));
        ctx = { vmByKey: idx.byKey, vmById: idx.byId, dupKeys: idx.dup, scope, restVc: idx.rest, mockVc };
      }
      const pr = naturePresenceOf(e, { ...ctx, sameOf: () => natureSame.has(natureKey(String(e.vcenterId), e.uuid)) });
      if (!pr.why.some((w) => NATURE_CLEANUP_WHY.includes(w))) old += 1;
    }
    // narrowed — 전원 · 종류 · 성격 · 이름 조건으로 VM 을 좁힌 응답(지정 수 total 은 그 조건을 모른다) — 화면이 '그 밖 N건' 의 까닭에 조건 밖을 넣는다(시안 배너의 차이 한 줄)
    const f = out.filters || {};
    const narrowed = [f.power, f.kind, f.nature].some((x) => x && x !== 'all') || !!req.query.q;
    out.natureReview = { total, old, afterDays: Math.round(NATURE_REVIEW_AFTER_MS / 86_400_000), ...(narrowed ? { narrowed: true } : {}) };
  }
  // 저장소(os-inventory.db)를 지금 못 여는 중 — 기준점에 기대던 VM 이 '확인 안 됨' 으로 옮겨 간다. 조용히 옮기지 않고 응답에 표지(반증 3회차)
  //   이 응답은 ETag · 304 로 가리지 않는다(__noStore — ETag 는 열쇠 해시라 회복 뒤에도 같은 스냅샷 동안 표지가 남았다 · 반증 4회차)
  // 저장소를 못 열거나(latestOf 없음) 조회가 던진 VM 이 있으면(storeReadErrors — 디버깅 2회차) 같은 표지 — 기준점에 기대던 VM 이 조용히 '확인 안 됨' 으로 옮겨 가지 않게
  return latestOf && !out.storeReadErrors ? out : { ...out, storeUnavailable: true, __noStore: true };
}, { extraKey: scopeKey(req.user, store.get()), genKey: natureGenKey() }));   // 지정 세대(+ 못 읽음 · 손상) — 저장 즉시 반영

// 인벤토리 목록 5종(/hosts /vms /datastores /networks /alarms)은 상시 폴링 경로라 memoJson 으로
// 감싼다(v2.342 성능 1차): ① 같은 스냅샷+같은 쿼리는 계산 1회(single-flight — N명이 같은 화면을
// 폴링해도 필터·정렬·합계가 1번만 돈다) ② sendCached 의 키 기반 ETag 로 무변동 폴은 본문
// 직렬화(JSON.stringify 수 MB) 자체를 건너뛰고 304. 키는 generatedAt|originalUrl(쿼리 포함)이고
// scope 서명을 extraKey 로 넣는다 — /summary 와 동일한 캐시 교차 노출 방지 규칙(회귀 금지).
api.get('/hosts', invHosts, (req, res) => memoJson(req, res, 'inv:hosts', (snap) => {
  let hosts = applyFilters(snap.hosts, req.query, snap, ['name', 'cluster'], req.user);
  if (req.query.state) hosts = hosts.filter((h) => h.connectionState === req.query.state);

  // Global host summary for the top of the 호스트 screen.
  const sm = (fn) => hosts.reduce((a, h) => a + (fn(h) || 0), 0);
  // vCore = vCPU allocated to VMs running on the in-scope hosts. 호스트는 (vcenterId, name) 로 키잉한다 —
  // 이름만으로 매칭하면 여러 사이트의 동명 호스트(esxi-01 등)가 섞여, 범위/사이트 필터한 호스트 화면에
  // 타 사이트 VM 의 vCPU 가 합산돼 vcoreAllocated 가 부풀려진다(28개 vCenter 환경 실제 발생 가능).
  const hostKeys = new Set(hosts.map((h) => `${h.vcenterId}\t${h.name}`));
  // in-scope 호스트에 올라간 VM 만 한 번에 골라 vCPU·메모리 할당을 합산한다((vcenterId, host) 키 —
  // 동명 호스트가 여러 사이트에 있어도 섞이지 않게).
  const hostVms = snap.vms.filter((v) => hostKeys.has(`${v.vcenterId}\t${v.host}`));
  // v3.19.0: 합은 점검 표 · 법인별 보기와 같은 판정 코어(vcenter/hostChecks.js vmSumsOf) — 템플릿은 세지 않고, 못 읽은
  //   cpuCount · memMB 는 0 으로 더하지 않고 따로 센다(예전 `v.cpuCount || 0` 은 템플릿까지 더해 같은 범위의 vCore 비율이 화면마다 달랐다).
  const vmSum = vmSumsOf(hostVms);
  //   VM 이 있는데 하나도 못 읽었으면 0 이 아니라 모름(null) — 판정은 vmAllocOf 하나(v3.19.1 — 법인별 · 호스트 엑셀과 같은 함수).
  const { vcpu: vcoreAllocated, memMB: vmemAllocatedMB } = vmAllocOf(vmSum);
  const verMap = {};
  for (const h of hosts) { const v = h.version || 'unknown'; verMap[v] = (verMap[v] || 0) + 1; }
  const physicalCores = sm((h) => h.cpuCores);
  const physicalMemMB = sm((h) => h.memTotalMB);
  // 54회차(다른 세션 9 · 10회차 반증 — 재현): 용량을 못 읽은 호스트가 있으면 비율의 분모가 부분 합이다 — 알림 · Summary 와 같은 판정(hostCapacityKnown)으로 비율을 내지 않는다
  const hostsCapacityUnknown = hosts.filter((h) => !hostCapacityKnown(h)).length;
  const summary = {
    total: hosts.length,
    connected: hosts.filter((h) => h.connectionState === 'CONNECTED').length,
    maintenance: hosts.filter((h) => h.connectionState === 'MAINTENANCE').length,
    // v2.629(감사 DATA2629-06): REST 폴백의 'NOT_RESPONDING' 도 끊김이다 — store.usageReadable 한 벌.
    disconnected: hosts.filter((h) => !usageReadable(h)).length,
    poweredOn: hosts.filter((h) => h.powerState === 'POWERED_ON').length,
    poweredOff: hosts.filter((h) => h.powerState && h.powerState !== 'POWERED_ON').length,
    physicalCores,
    logicalCores: sm((h) => h.cpuThreads || h.cpuCores),
    vcoreAllocated,                                     // 읽은 VM 만의 합(vcpuUnknown > 0 이면 부분 합 — 최소값)
    vcpuUnknown: vmSum.vcpuUnknown,                      // v3.19.0: vCPU 를 못 읽어 vcoreAllocated 에서 뺀 VM 수(템플릿 제외)
    vcorePerCore: hostsCapacityUnknown ? null : vcoreAllocated == null ? null : physicalCores > 0 ? Math.round((vcoreAllocated / physicalCores) * 100) / 100 : 0,
    hostsCapacityUnknown,
    memTotalGB: Math.round(physicalMemMB / 1024),
    // 메모리 가상화율(오버커밋) = 할당된 VM 메모리 합 / 물리 호스트 메모리 합. 1.0 초과면 오버커밋.
    vmemAllocatedGB: vmemAllocatedMB == null ? null : Math.round(vmemAllocatedMB / 1024),
    vmemUnknown: vmSum.memUnknown,                       // v3.19.0: 메모리를 못 읽어 vmemAllocatedGB · memOvercommit 에서 뺀 VM 수(호스트 메모리가 아니다)
    memOvercommit: hostsCapacityUnknown ? null : vmemAllocatedMB == null ? null : physicalMemMB > 0 ? Math.round((vmemAllocatedMB / physicalMemMB) * 100) / 100 : 0,
    powerKw: Math.round(sm((h) => h.powerWatts) / 100) / 10,
    esxiVersions: Object.entries(verMap).map(([version, count]) => ({ version, count })).sort((a, b) => b.count - a.count),
  };
  // v3.65(사용자 2026-12-02 "그 세 곳도 MAC 가려줘"): 비관리자 판본은 물리 NIC MAC 을 싣지 않는다(판정 inventory/nicMacMask.js 하나 — 캐시 열쇠에 판본)
  const macAdmin = isAdminReq(req);
  return { total: hosts.length, items: macAdmin ? hosts : hosts.map(maskHostNicMacs), summary, ...(macAdmin ? {} : { macHidden: true }) };
  // v3.20.0: 고른 법인 목록(정규화)도 키에 — URL 이 이미 다르지만 '범위 · 고른 법인' 을 키에서 바로 읽게 한다.
}, { extraKey: `${scopeKey(req.user, store.get())}|${vcenterPickKey(req.query, store.get())}|mac${isAdminReq(req) ? 'a' : 'h'}` }));

/** 요청의 원문 쿼리 문자열('?' 뒤) — 없으면 ''. 정규화기를 거치기 전 모양을 보기 위한 것이다. */
function rawQueryOf(req) {
  const u = typeof req.originalUrl === 'string' ? req.originalUrl : (typeof req.url === 'string' ? req.url : '');
  const i = u.indexOf('?');
  return i < 0 ? '' : u.slice(i + 1);
}

// v2.730(검토 I-02): `paged=1` 또는 `cursor=` 를 주면 5,000 상한 뒤를 페이지로 이어 받는다 — 계약·스냅샷 변경 규칙은
//   `inventory/vmPaging.js` 머리말. 둘 다 없으면 예전 응답 그대로(items 순서·limit 동일)이고 새 필드(returned·hasMore·
//   nextCursor:null·snapshotAt)만 붙는다. 형식·정렬·조건·범위·순서 기억 판정은 캐시 앞에서 한다 — 400·409 는 캐시하지 않는다.
//   범위(scope)는 여전히 applyFilters(req.user)가 먼저 강제하고, 캐시 키는 URL(cursor·정렬·조건 포함) + scopeKey 다.
// v2.746(VM 상세 C안): 패널 선택 키 cpuBin·memBin·power·osName(형식 오류 400 bad-facet — 캐시·페이지 판정보다 먼저) +
//   `dist=1` 이면 분포(`inventory/vmDist.js vmDistribution`)를 싣는다. total·items·페이지는 패널 선택을 따르고 totals(KPI)는 따르지 않는다.
//   새 키가 없으면 응답은 예전과 바이트 단위로 같고 끝에 `facets:{}` 만 붙는다(test/vmDist2746 ④가 예전 구현과 대조한다).
api.get('/vms', invVms, (req, res) => {
  // 원문 쿼리도 넘긴다 — 운영은 라우터 앞의 queryNormalize 가 배열을 마지막 값으로, 객체를 버림으로 바꿔 req.query 만으로는
  //   '같은 키 여러 번·키[x]=' 를 400 으로 판정할 수 없다(v2.746 검토 SP-01). 판정은 vmDist.js facetShapeIssues 하나.
  const fp = parseVmFacets(req.query, { rawQuery: rawQueryOf(req) });
  if (!fp.ok) return res.status(400).json({ ok: false, error: 'bad-facet', reason: 'bad-facet', field: fp.field });
  const sel = fp.sel;
  // v2.909: 신호 선택(signal)·신호 싣기(signals=1) — 형식 오류는 패널 선택과 같은 400 bad-facet(field:'signal'), 캐시·페이지 판정보다 먼저.
  const sp = parseSignalQuery(req.query, { rawQuery: rawQueryOf(req) });
  if (!sp.ok) return res.status(400).json({ ok: false, error: 'bad-facet', reason: 'bad-facet', field: sp.field });
  const useSig = !!(sp.signal || sp.want);
  const sig = useSig ? vmSignalCtx() : { ctx: null, rev: '' };
  // 재반증 r3770s G1 · r3770t E1: 판정 개정은 세대 조각(genKey)에 — 신호를 쓰는 요청만 판정에 기대므로 캐시 이름을 나눈다('inv:vms-sig').
  //   한 이름에 두면 조각이 다른 두 꼴이 서로의 칸을 세대 축출로 지우고(r3770s), 같은 조각을 주면 판정과 무관한 신호 없는 요청이
  //   보류를 쓸 때마다 다시 계산하며 보류 파일 stat · 설정 로드에 묶인다(r3770t — VM 5,850대 11~16ms). 이름이 다르면 칸 묶음도 따로다(snapCache).
  const memoName = useSig ? 'inv:vms-sig' : 'inv:vms';
  const paged = isPagedRequest(req.query);
  if (paged) {
    const snapNow = store.get();
    const chk = prepareVmPage({ q: req.query, snapAt: snapNow.generatedAt, scopeKeyStr: scopeKey(req.user, snapNow),
      matched: () => matchVmsFacet(snapNow, req.query, req.user, sel, { signal: sp.signal, ctx: sig.ctx }).items });
    if (!chk.ok) return res.status(chk.status).json({ ok: false, error: chk.code, reason: chk.code, ...(chk.why ? { why: chk.why } : {}) });
  }
  const wantDist = req.query.dist === '1' || req.query.dist === 'true';
  return memoJson(req, res, memoName, (snap) => {
  const q = req.query;
  // 페이지 순회는 vmPaging 이 전순서(정렬 값 → VM id)로 정렬한다 — 예전 정렬(동률은 스냅샷 순서)은 경계에서 누락·중복이 난다.
  const matched = matchVmsFacet(snap, q, req.user, sel, { sort: q.sortBy && !paged ? (arr) => sortBy(arr, q.sortBy, q.order) : null, signal: sp.signal, ctx: sig.ctx });
  const vms = matched.kpiVms;       // KPI 집합(예전 vms 그대로)
  const list = matched.items;       // 표·페이지 집합(패널 선택 · 신호 선택 적용)
  const gpuCounts = matched.gpuCounts;
  const extra = { facets: fp.facets, ...(wantDist ? { dist: vmDistribution(matched.pre, sel) } : {}) };
  // v2.909: 신호 개수는 KPI 집합 기준(패널·신호 선택과 무관 — 탭 배지·신호 카드가 선택에 따라 줄지 않게). 기준 일수는 설정값을 그대로 싣는다.
  if (sp.want) extra.signalCounts = { ...signalCounts(vms, sig.ctx), snapAgeDays: sig.ctx?.hygiene?.snapAgeDays ?? null };
  if (sp.signal) extra.signal = sp.signal;
  // 항목별 신호는 signals=1 일 때만(페이지 항목만 — 많아야 limit 개). 원본 스냅샷 객체는 바꾸지 않는다.
  // v3.65(사용자 2026-12-02 "그 세 곳도 MAC 가려줘"): 비관리자 판본은 vNIC · 게스트 NIC MAC 을 싣지 않는다(판정 inventory/nicMacMask.js 하나 — 캐시 열쇠에 판본)
  const macAdmin = isAdminReq(req);
  const withSig = (arr) => { const a = macAdmin ? arr : arr.map(maskVmNicMacs); return sp.want ? a.map((v) => ({ ...v, signals: vmSignalsOf(v, sig.ctx) })) : a; };
  if (!macAdmin) extra.macHidden = true;
  const limit = Math.max(1, Math.min(Number(q.limit) || 500, 5000)); // Math.max(1,…): 음수 limit 이 slice(0,-n)로 뒤에서 잘리는 것 방지

  // Aggregate over ALL matched VMs (not just the page) so the UI can show the
  // sum of the searched resources: vCPU/RAM/disk allocation + avg usage.
  // v2.909: 계산은 inventory/vmTotals.js 한 벌(법인별 집계와 같은 평균 규칙) — 본문은 글자 그대로 옮겼다.
  const totals = vmTotals(vms, gpuCounts);
  const snapshotAt = snap.generatedAt ?? null;
  if (paged) {
    const pg = buildVmPage({ vms: list, q, snapAt: snap.generatedAt, scopeKeyStr: scopeKey(req.user, snap) });
    // 위 판정과 같은 틱이라 여기서 실패하는 것은 경합뿐이다 — 캐시에 남기지 않도록 던진다(memoJson 500 → 클라이언트 재시도 → 409).
    if (!pg.ok) throw new Error(pg.code);
    return { total: list.length, items: withSig(pg.items), totals, returned: pg.items.length, hasMore: pg.hasMore, nextCursor: pg.nextCursor, snapshotAt, page: pg.page, ...extra };
  }
  const items = list.slice(0, limit);
  // 예전 응답에는 이어 받는 방법이 없다(nextCursor:null) — 나머지는 paged=1 로 다시 요청한다.
  return { total: list.length, items: withSig(items), totals, returned: items.length, hasMore: list.length > items.length, nextCursor: null, snapshotAt, ...extra };
}, { genKey: useSig ? `h${sig.rev}` : '', extraKey: `${scopeKey(req.user, store.get())}|${vcenterPickKey(req.query, store.get())}|mac${isAdminReq(req) ? 'a' : 'h'}` });
});

// v2.909(가상화 서버 허브 · 시안 ③): 법인(vCenter)별 VM 집계. /vms 와 같은 범위·필터(matchVms — 패널·GPU·신호 선택은 빼고).
//   법인 목록은 scope 가 먼저(요청 필터보다) — 범위 밖 vCenter 는 이름도 싣지 않는다(호스트 법인별 /hosts/corp 와 같은 규약).
//   신호 개수는 'VM 구성 점검' 설정(스냅샷 기준 일수·예외)에 따르므로 캐시 키에 설정 개정을 넣는다.
api.get('/vms/by-vcenter', invVms, (req, res) => {
  const sig = vmSignalCtx();
  return memoJson(req, res, 'inv:vms-byvc', (snap) => {
    const allowed = scopedVcenterIds(req.user, snap);
    const q0 = { ...req.query };
    for (const k of [...FACET_STRIP_KEYS, 'signal', 'signals']) delete q0[k];
    const { vms } = matchVms(snap, q0, req.user);
    // v3.20.0: 고른 법인(vcenterId 하나 또는 vcenterIds 목록 — shared.js vcenterPickOf). 범위가 먼저 · 범위 밖만 고르면 0곳.
    const pick = vcenterPickOf(req.query, snap);
    const region = typeof req.query.region === 'string' && req.query.region ? req.query.region : null;
    const vcenters = (snap.vcenters || [])
      .filter((v) => !allowed || allowed.has(v.id))
      .filter((v) => !pick || pick.has(v.id))
      .filter((v) => !region || v.location?.region === region);
    const narrowed = !!(req.query.q || req.query.powerState || req.query.os || req.query.host || req.query.toolsStatus);
    const r = vmByVcenter({ vcenters, vms, ctx: sig.ctx, dropEmpty: narrowed });
    return { ok: true, ...r, snapAgeDays: sig.ctx?.hygiene?.snapAgeDays ?? null, snapshotAt: snap.generatedAt ?? null, initial: snap.initial === true };
  }, { ttlMs: 30_000, genKey: `h${sig.rev}`, extraKey: `${scopeKey(req.user, store.get())}|${vcenterPickKey(req.query, store.get())}` });
});

// v3.21.0 VM 탭 '분석' 보기(설계 docs/design/vm-insight · 집계 inventory/vmInsight.js) — 법인(vCenter)마다 한 줄 + 법인마다 상위 N.
//   화면이 바로가기에서 고른 법인의 줄을 더한다(선택을 바꿀 때 서버 왕복이 없다) — 그래서 vcenterId · vcenterIds 는 **받지 않는다**(법인별 줄을 다 준다).
//   범위(scope)가 먼저 · region 쿼리는 그 안에서 리전만 남긴다. 판정은 새로 하지 않는다(신호 · 스냅샷 기준은 VM 구성 점검 설정 — 캐시 키에 개정).
//   상시 폴링 경로: memoJson + 범위 키(응답에 역할 · 권한에 따라 다른 칸이 없어 역할은 키에 넣지 않는다 — /vms/by-vcenter 와 같은 꼴) · VM 사이 시간 기준 양보.
api.get('/vms/insight', invVms, (req, res) => {
  const sig = vmSignalCtx();
  return memoJson(req, res, 'inv:vms-insight', async (snap) => {
    const allowed = scopedVcenterIds(req.user, snap);
    const region = typeof req.query.region === 'string' && req.query.region ? req.query.region : null;
    const vcenters = (snap.vcenters || [])
      .filter((v) => v && (!allowed || allowed.has(v.id)))
      .filter((v) => !region || v.location?.region === region);
    const regionIds = region ? new Set(vcenters.map((v) => v.id)) : null;
    const vms = (snap.vms || []).filter((v) => v && (!allowed || allowed.has(v.vcenterId)) && (!regionIds || regionIds.has(v.vcenterId)));
    const r = await vmInsightOf({ vcenters, vms, ctx: sig.ctx, unlisted: !region, yielder: createYielder(15) });
    return { ok: true, generatedAt: snap.generatedAt ?? null, initial: snap.initial === true, region, ...r };
  }, { ttlMs: 30_000, genKey: `h${sig.rev}`, extraKey: scopeKey(req.user, store.get()) });
});

// VM 단건 조회 — 이름/IP/호스트명으로 스냅샷에서 찾아 상세 팝업에 쓴다(모든 화면 공용).
api.get('/vms/lookup', invVms, (req, res) => {
  const { name, ip, vcenterId, id } = req.query;
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const vms = (snap.vms || [])
    .filter((v) => !allowed || allowed.has(v.vcenterId))   // scope 강제(요청 필터로 우회 불가)
    .filter((v) => !vcenterId || v.vcenterId === vcenterId);
  let vm = null;
  // v2.749.1: VM id(스냅샷 id — 'vcId:moref')로 정확히 찾는다 — 이름 검색은 부분 일치로 넘어가 동명·비슷한 이름의 다른 VM 을 열 수 있다.
  //   범위는 위에서 이미 좁혔다(범위 밖 id 는 null).
  if (id) vm = vms.find((v) => v.id === String(id)) || null;
  if (!vm && ip) {
    // 같은 vCenter 안에서 같은 IP 를 여러 VM 이 주장하는 '중복 IP'가 있으므로, ip 매칭이 여럿이면
    // name 으로 정확히 지목한다(v2.287, 확정 버그 #16). name 이 있으면 ip+name 일치 VM 을 우선,
    // 없거나 불일치면 첫 ip 매칭(기존 동작 유지).
    const ipMatches = vms.filter((v) => (v.ipAddresses || []).includes(ip) || v.ipAddress === ip);
    if (name && ipMatches.length > 1) {
      const n = String(name).toLowerCase();
      vm = ipMatches.find((v) => (v.name || '').toLowerCase() === n) || ipMatches[0] || null;
    } else {
      vm = ipMatches[0] || null;
    }
  }
  if (!vm && name && !id) {
    const n = String(name).toLowerCase();
    vm = vms.find((v) => (v.name || '').toLowerCase() === n) || vms.find((v) => (v.name || '').toLowerCase().includes(n));
  }
  // v2.963: signals=1 — VM 상세 드로어가 목록 없이 열렸을 때(알람 · 탐색 · VmLink · 호스트 전체 페이지 …) 신호를 한 번에 받는다.
  //   판정은 /vms 와 같은 vmSignalsOf + 같은 문맥(vm-hygiene 설정) — 새 기준 없음. 원본 스냅샷 객체는 바꾸지 않는다(사본에 싣는다).
  if (vm && (req.query.signals === '1' || req.query.signals === 'true')) {
    const sig = vmSignalCtx();
    return res.json({ vm: { ...vm, signals: vmSignalsOf(vm, sig.ctx) }, snapAgeDays: sig.ctx?.hygiene?.snapAgeDays ?? null });
  }
  res.json({ vm: vm || null });
});

// v2.915 '서버 › 가상화 플랫폼' 허브(설계 docs/design/virt-platform-menu) — 엔티티 탭 배지 · 바로가기 칩 숫자를 한 응답으로(inventory/platformSummary.js).
//   범위(scope)가 먼저이고 요청 region · vcenterId 는 그 안에서 좁힐 뿐이다. 호스트 · VM 칸은 그 권한(inv.hosts · inv.vms)이 있을 때만 싣는다(없으면 null — 화면은 '—').
//   캐시 키에 범위 · 두 권한 · VM 구성 점검 설정 개정(신호 판정)을 넣는다. 30초 — 탭 배지를 위해 무거운 집계를 15초마다 다시 돌리지 않는다.
api.get('/platform/summary', (req, res) => {
  const sig = vmSignalCtx();
  const canHosts = userHasPermission(req.user, 'inv.hosts');
  const canVms = userHasPermission(req.user, 'inv.vms');
  return memoJson(req, res, 'platform:summary', (snap) => {
    const allowed = scopedVcenterIds(req.user, snap);
    // v3.20.0(허브 복수 법인): 칩 숫자를 위해 byVc 는 고른 법인과 무관하게 (범위 ∩ 리전) 의 전체 줄이고, totals 는 고른 법인
    //   (vcenterId 하나 또는 vcenterIds 목록 — shared.js vcenterPickOf)의 합이다. 예전에는 하나를 고르면 byVc 도 그 줄만 남아 다른 칩 숫자가 사라졌다.
    //   범위가 먼저다 — byVc 에 범위 밖 법인은 이름도 없고, 범위 밖 id 만 고르면 totals 는 0건(전체가 아니다).
    const pick = vcenterPickOf(req.query, snap);
    const region = typeof req.query.region === 'string' && req.query.region ? req.query.region : null;
    // 법인 줄은 /vcenters 와 같은 롤업 사이트(metrics — 알람 수 · 상태 · 낡은 값)에서 — 없으면(첫 병합 전) 등록 목록
    const vcenters = (Array.isArray(snap.rollups?.sites) && snap.rollups.sites.length ? snap.rollups.sites : (snap.vcenters || []))
      .filter((v) => !allowed || allowed.has(v.id))
      .filter((v) => !region || v.location?.region === region);
    const ids = new Set(vcenters.map((v) => v.id));
    const hosts = canHosts ? (snap.hosts || []).filter((h) => ids.has(h.vcenterId)) : null;
    const vms = canVms ? (snap.vms || []).filter((v) => ids.has(v.vcenterId)) : null;
    const r = platformSummaryOf({ vcenters, hosts, vms, ctx: sig.ctx, readable: usageReadable, staleOf: siteInventoryStale, pick });
    return { ok: true, ...r, generatedAt: snap.generatedAt ?? null, initial: snap.initial === true, snapAgeDays: sig.ctx?.hygiene?.snapAgeDays ?? null };
  }, { ttlMs: 30_000, genKey: `h${sig.rev}`, extraKey: `${scopeKey(req.user, store.get())}|${vcenterPickKey(req.query, store.get())}|p${canHosts ? 1 : 0}${canVms ? 1 : 0}` });
});

api.get('/datastores', invDs, (req, res) => memoJson(req, res, 'inv:datastores', (snap) => {
  let ds = applyFilters(snap.datastores, req.query, snap, ['name', 'type'], req.user);
  if (req.query.type) ds = ds.filter((d) => String(d.type || '').toLowerCase().includes(String(req.query.type).toLowerCase()));
  return { total: ds.length, items: ds };
}, { extraKey: scopeKey(req.user, store.get()) }));

// 데이터스토어 브라우즈 — 할당 VM + 실제 파일 목록(라이브, 60초 캐시). id 를 직접 받는
// 단건 라우트이므로 vCenter 단위 scope 를 별도 검사하고 범위 밖은 404(존재 여부 미노출).
api.get('/datastores/:id/browse', invDs, async (req, res) => {
  res.locals.perfExpectSlow = true; // v2.498: vCenter 탐색 태스크를 최대 90초 기다리는 정상 장기 요청
  const id = req.params.id;
  const snap = store.get();
  const ds = (snap.datastores || []).find((d) => d.id === id);
  if (!ds || !inUserScope(req.user, snap, ds.vcenterId)) return res.status(404).json({ error: '데이터스토어를 찾을 수 없습니다.' });
  try {
    res.json(await browseDatastore(id));
  } catch (e) {
    // v2.742(감사 VC-03): 비활성·점검중·엣지 위임·인증 정지로 로그인하지 않았으면 409 + 사유(502 는 웹이 재시도한다).
    if (e.status === 409) return res.status(409).json({ error: e.message, ...onDemandErrorFields(e) });
    res.status(e.status === 404 ? 404 : e.status === 503 ? 503 : 502).json({ error: e.message, ...codeOf503(e) });   // 503(못 읽음 등)은 503 그대로 — 표지(code)가 지속 머리를 단다(랙 17회차 F3 · 지금 생산자는 503 을 던지지 않는다)
  }
});

api.get('/networks', invNet, (req, res) => memoJson(req, res, 'inv:networks', (snap) => {
  let nets = applyFilters(snap.networks, req.query, snap, ['name', 'type'], req.user);
  if (req.query.type) nets = nets.filter((n) => n.type === req.query.type);
  return { total: nets.length, items: nets };
}, { extraKey: scopeKey(req.user, store.get()) }));

// Top resource consumers across the whole estate (or a filtered scope).
// ?vcenterId= / ?region= scope it; ?limit= controls list length (default 10).
// ⚠ 이 라우트는 **상시 폴링 경로**다(`web/src/views/Explore.jsx:59` 가 15초마다 부른다).
// v2.576 까지 형제 인벤토리 5종과 달리 memoJson 이 없어 **매 요청 전량 정렬**을 했다 —
// 운영 규모 실측(MOCK_SCALE=3 · 33 vCenter · 6,004 VM)에서 **14.1ms 고정**이었고
// 콜드/웜 배수가 1.0x 라(다른 라우트는 2.8~5.5x) 캐시가 전혀 없다는 것이 그대로 드러났다.
// VM 배열을 5번·호스트를 3번 **복사해서 정렬**하므로 사용자 수·폴링 주기에 그대로 곱해진다.
// ⚠ `extraKey: scopeKey(...)` 는 **필수**다 — 없으면 무제한 계정의 결과가 범위 계정에 캐시로
//   샌다(v2.255~2.257 규약. `/summary`·`/overview` 에서 실제로 겪은 사고다).
// ⚠⚠ v2.583(감사 확정): inv.* 6종은 v2.536 부터 서버가 집행하는데(/vms·/hosts 는 403) 이 라우트는 **같은 원본
//   객체(IP·메모·태그 포함)를 목록으로** 돌려줬다 — 역할에서 inv.vms 를 빼도 /top?limit=100 으로 VM 을 볼 수 있었다.
//   목록은 해당 권한이 있을 때만 싣고, 뺀 것은 `withheld` 로 밝힌다(개수는 대시보드 수준이라 남긴다).
//   ⚠ 캐시 키에 권한 조합을 넣는다 — 같은 범위의 다른 권한 사용자에게 캐시가 새지 않게.
const TOP_PERMS = [['vms', 'inv.vms'], ['hosts', 'inv.hosts'], ['datastores', 'inv.datastores']];
const topPermKey = (u) => TOP_PERMS.map(([, k]) => (userHasPermission(u, k) ? 1 : 0)).join('');
api.get('/top', (req, res) => memoJson(req, res, 'inv:top', (snap) => {
  const limit = Math.max(1, Math.min(Number(req.query.limit) || 10, 100)); // Math.max(1,…): 음수 limit slice(0,-n) 방지
  const can = Object.fromEntries(TOP_PERMS.map(([n, k]) => [n, userHasPermission(req.user, k)]));
  const vms = applyFilters(snap.vms, req.query, snap, ['name'], req.user);
  const hosts = applyFilters(snap.hosts, req.query, snap, ['name'], req.user);
  const datastores = applyFilters(snap.datastores, req.query, snap, ['name'], req.user);
  const onVms = vms.filter((v) => v.powerState === 'POWERED_ON');

  // v2.631(감사 WEB2631-05): 값이 없는 항목(null·undefined — REST 폴백 VM 의 사용률, 사용량 미상 DS)은 순위에 넣지 않는다.
  //   예전엔 0 으로 정렬해 목록에 섞였고 화면이 'undefined%' 로 그렸다. 끊긴 호스트의 사용률(0 이 온다)도
  //   store.usageReadable 로 뺀다. 뺀 개수는 omitted[<목록 이름>] 로 밝힌다(조용한 제외 금지).
  const omitted = {};
  const top = (arr, key, n = limit, name = null, pre = null) => {
    const rows = [];
    let skipped = 0;
    for (const x of arr) {
      if (pre && !pre(x)) { skipped++; continue; }
      const val = numOrNull(x[key]);
      if (val == null) { skipped++; continue; }
      rows.push([val, x]);
    }
    if (name && skipped) omitted[name] = skipped;
    rows.sort((a, b) => b[0] - a[0]);
    return rows.slice(0, n).map((r) => r[1]);
  };
  const gate = (kind, list) => (can[kind] ? list : []);

  return {
    generatedAt: snap.generatedAt,
    scope: { vms: vms.length, hosts: hosts.length, datastores: datastores.length },
    withheld: TOP_PERMS.filter(([n]) => !can[n]).map(([n, k]) => ({ kind: n, requiredPerm: k })),
    vmsByCpuUsage: gate('vms', top(onVms, 'cpuUsagePct', limit, 'vmsByCpuUsage')),
    vmsByMemUsage: gate('vms', top(onVms, 'memUsagePct', limit, 'vmsByMemUsage')),
    vmsByVcpu: gate('vms', top(vms, 'cpuCount', limit, 'vmsByVcpu')),
    vmsByRam: gate('vms', top(vms, 'memMB', limit, 'vmsByRam')),
    vmsByStorage: gate('vms', top(vms, 'storageGB', limit, 'vmsByStorage')),
    hostsByCpu: gate('hosts', top(hosts, 'cpuUsagePct', limit, 'hostsByCpu', usageReadable)),
    hostsByMem: gate('hosts', top(hosts, 'memUsagePct', limit, 'hostsByMem', usageReadable)),
    hostsByVmCount: gate('hosts', top(hosts, 'vmCount', limit, 'hostsByVmCount')),
    hostsByPower: gate('hosts', top(hosts.filter((h) => h.powerWatts > 0), 'powerWatts')),
    datastoresByUsage: gate('datastores', top(datastores, 'usagePct', limit, 'datastoresByUsage')),
    omitted,
  };
}, { extraKey: `${scopeKey(req.user, store.get())}|p${topPermKey(req.user)}` }));

api.get('/alarms', invAlarms, (req, res) => memoJson(req, res, 'inv:alarms', (snap) => {
  let alarms = applyFilters(snap.alarms, req.query, snap, ['message', 'entity'], req.user);
  if (req.query.severity) alarms = alarms.filter((a) => a.severity === req.query.severity);
  // v2.631(감사 WEB2631-02): 최신순으로 준다 — 스냅샷 순서(vCenter 순)의 앞 N건을 '최근 알람' 으로 쓰면 최신 알람이 아니다.
  //   동률이면 critical → warning → 그 밖, 시각을 못 읽은 알람은 맨 뒤(시각을 지어내지 않는다). 원본 배열은 건드리지 않는다.
  alarms = sortAlarmsRecent(alarms);
  return { total: alarms.length, items: alarms };
}, { extraKey: scopeKey(req.user, store.get()) }));

// Alarm mute rules — "이 알람 앞으로 무시". Muted alarms are filtered globally.
//
// v2.500(감사 M-1, 회귀 수정): 생성/삭제 게이트가 `requirePerm('inv.alarms')` 뿐이었다. 그런데
// `inv.alarms` 는 DEFAULT_MATRIX 에서 **viewer 기본 권한**이고 requirePerm 은 역할을 보지 않으므로,
// viewer 토큰으로 `POST /alarm-mutes {scope:'all'}` 을 보내면 전 vCenter 알람을 영구 음소거할 수
// 있었다(장애 은폐). AUDIT-2026-06-27 C2 가 requireRole 로 막았던 것이 권한 매트릭스 도입 때
// requirePerm 으로 치환되며 다시 열린 회귀다 — server/CLAUDE.md '상태변경 라우트 RBAC' 불변조건.
// 역할 게이트 + 쓰기 범위(muteCreateIssue/muteDeleteIssue)를 함께 건다.
api.get('/alarm-mutes', invAlarms, (req, res) => {
  res.json({ mutes: visibleMutes(listMutes(), writeScopedVcenterIds(req.user, store.get())) });
});
api.post('/alarm-mutes', requireRole('admin', 'operator'), requirePerm('inv.alarms'), auditMiddleware, (req, res) => {
  const body = req.body || {};
  const issue = muteCreateIssue(body, writeScopedVcenterIds(req.user, store.get()));
  if (issue) return res.status(403).json({ error: 'forbidden', reason: issue });
  const result = addMute(body);
  if (result.ok) store.refresh().catch(() => {}); // re-apply immediately
  return res.status(result.ok ? 200 : result.status === 409 ? 409 : 400).json(result);   // 103회차 F13: 읽기 오류 중 409
});
api.delete('/alarm-mutes/:id', requireRole('admin', 'operator'), requirePerm('inv.alarms'), auditMiddleware, (req, res) => {
  // req.params.id는 Express가 이미 1회 URL 디코드한 값 — 추가 decodeURIComponent는 이중
  // 디코드가 되어 '%' 포함 규칙(사용률 알람 등)에서 값 손상/URIError(500)를 유발한다.
  const target = listMutes().find((m) => m.id === req.params.id);
  const issue = muteDeleteIssue(target, writeScopedVcenterIds(req.user, store.get()));
  if (issue) return res.status(403).json({ error: 'forbidden', reason: issue });
  const result = removeMute(req.params.id);
  if (result.ok) store.refresh().catch(() => {});
  return res.status(result.ok ? 200 : result.status === 409 ? 409 : 404).json(result);
});

// 특수 기능 사용 빈도 — 자주 쓰는 메뉴 자동 추천. 모든 로그인 사용자 합산 집계.
// 상한 200(v2.508): 웹은 '클릭 많은 순' 정렬과 'N회' 배지를 위해 n:200 을 요청하는데(SpecialTools.jsx),
// 상한이 12 였던 동안에는 **상위 12개에만** 정렬이 실효했고 나머지 도구는 선언 순서로 남았다.
// 집계는 인메모리 카운터 맵이라(toolUsage) n 을 키운다고 쿼리 비용이 늘지 않는다. 도구는 현재 79개다.
api.get('/tool-usage/top', (req, res) => {
  const n = Math.min(200, Math.max(1, Number(req.query.n) || 3));
  res.json({ top: getTopTools(n) });
});
api.post('/tool-usage', (req, res) => {
  res.json(recordToolUse(req.body?.k));
});

}

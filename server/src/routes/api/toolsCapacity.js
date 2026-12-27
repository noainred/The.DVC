// 용량/낭비/씬/VM파인더/온도/용량예측 — api.js(구 2,445줄) 분할(v2.283.0). 본문은 원본 그대로, 등록 순서는 api.js 호출 순서가 보존한다.
import { scopedVcenterIds, inUserScope, writeScopedVcenterIds } from '../../auth/scope.js';
import { scopePollerStatus } from '../../auth/scopeStatus.js';
import { mergeScopedIds, denyScopedRun, keepScopedFields, ignoredGlobalFields, writeMergeScope } from '../../auth/scopeMerge.js'; // v2.605 AUTHZ2605-01: 범위 계정 PUT 은 범위 밖 키를 보존한다 · v2.607 AUTHZ2607-05 전역 필드
import { requireRole, requirePerm } from '../../auth/auth.js'; // v2.478(감사 S5): /tools/* 조회도 tools 권한 게이트   // 설정 변경/데이터 삭제는 관리자 전용
import { logAudit } from '../../audit.js';
import { acquireExport } from '../../util/exportBusy.js'; // v2.575 — 내보내기 동시 1건 가드(단일 소스)
import { store, usageReadable, hostCapacityKnown } from '../../store.js'; // v2.733(C2-06): 용량 판정도 store 하나
import { loadVcenterConfig } from '../../config.js';
import { scanOrphanDisks } from '../../vcenter/orphanScan.js';   // v2.505: 고아 VMDK 탐지(라이브)
import { onDemandErrorFields } from '../../vcenter/dsBrowse.js';   // v2.742(VC-03 후속): 주문형 로그인 문이 막은 409 의 사유 필드
import { fetchVmMetric, fetchVmsPerfSeries, fetchVmRightsizeSeries, fetchVmsRightsizeBatch, fetchVmsUsageBatch, fetchHostsPerfSeries, PERF_INTERVALS } from '../../vcenter/soapClient.js';
import { createVcAuthGate, vcAuthStopOf, vcSkipOf, noteVcAuthFailure, respondIfVcAuthStopped, respondVcError, authStopView } from '../../vcenter/authStopGate.js'; // v2.733(C3-01): 주문형 성능 조회도 인증 정지를 따른다 · v2.744(VC-04): 직접 수집 대상이 아니면 로그인하지 않는다
import { USAGE_DAYS, normDays, intervalForDays, intervalForRangeMs, averageByTimestamp } from '../../vcenter/perfBatch.js'; // v2.492: 트리 행 기간 사용률 · v2.494: 호스트/클러스터 추이
import { analyzeRightsize } from '../../tools/rightsize.js';
import { buildWasteSheets, reportTargets, reportFileName, exportZipName } from '../../tools/wasteExport.js'; // v2.497: 낭비 리소스 엑셀 내보내기
import { sheetsToWorkbook } from '../../tools/wasteExportXlsx.js';
import { renderRightsizeHtml } from '../../tools/rightsizeHtml.js';
import { zipManyAsync } from '../../util/zip.js'; // v2.742(LEFT-05·DB-05): 내보내기 zip 은 비동기판(결과 바이트는 zipMany 와 같다)
import { withJob, withJobSync } from '../../perf/monitor.js'; // v2.498: 루프 정체가 관측되면 '그때 이 작업이 돌았다' 를 남긴다
import { poweredOffSinceFor, offSinceByVc, OFF_AGE_EDGES } from '../../tools/powerOff.js'; // v2.483: 전원 꺼진 VM 의 꺼진 시각
import { loadPowerOffSettings, savePowerOffSettings, powerOffWriteRefusal, LIMITS as POWEROFF_LIMITS } from '../../tools/powerOffSettings.js'; // v2.484
import { unreadMark } from '../settingsUnreadMark.js';   // 112회차: 조회 응답의 읽기 오류 표지
import { powerOffPollerStatus, runPowerOffCheckNow } from '../../tools/powerOffPoller.js';
import { diskBreakdown, analyzeDiskTrend, diskTrendPolicyFromEnv } from '../../tools/diskTrend.js';
import { getMetricsDb } from '../../metrics/db.js';
// v2.512: '서버 온도' — iDRAC 수집 온도 + 물리/가상화 구분 + 법인별 평균, 5분 평균 창 적응.
import { buildServerTempReport, avgWindowMs, avgWindowLabel, sparkMetricFor, sparkMetricFallback, maskIdracTempRows, HOST_DISCONNECTED } from '../../tools/serverTemp.js';
import { isAdminReq, resolveMaskedToken, MASK_TOKEN_PREFIX } from '../../auth/addressMask.js';
import { analysisServersWithRemote } from '../admin/shared.js';
import { getSensorSeries, sensorPollCycle } from '../../idrac/sensorStore.js';
import { listDatacenters } from '../../datacenter/store.js';
import { loadMetricsSettings } from '../../metrics/settings.js';
import { metricsSamplerStatus, samplerWithheldOf, unreadVcenterReasons } from '../../metrics/sampler.js'; // v2.628(LEFT2628-01): 최근 샘플의 적재 제외·부분 합을 추이 응답에 싣는다 · v2.731(A2-03): 읽히지 않는 vCenter 판정(샘플러와 한 벌)
import { DEFAULT_MAX_AGE_MS } from '../../idrac/roomTemp.js';
import { TEMP_SERIES_DETAIL } from '../../idrac/serverTempSeries.js'; // v2.556: 스파크 메트릭 선택(흡기 계열은 상세 적재일 때만 있다)
import { vmperfHistory, vmperfMeta, vmperfDiskUsage, dropVmperfDb, totalDropPending, setTotalDropPending, dbFileName, VMPERF_METRICS, VMPERF_DISK_METRICS, VMPERF_VMDISK_METRICS } from '../../metrics/vmperfDb.js';
import { loadVmperfSettings, saveVmperfSettings, vmperfSettingsRefusal, VMPERF_LIMITS } from '../../metrics/vmperfSettings.js';
import { memoJson, hash, eachLimited, scopeSlice, scopeKey } from './shared.js';
import { forecastItems } from '../../tools/capacityForecastItems.js';
import { codeOf503 } from '../../util/persistent503.js';
import { isSummaryQuery, groupByVc, SUMMARY_TOP_N } from './toolSummary.js'; // v3.21.0 VM 분석 화면 요약 — 같은 라우트 · 같은 게이트 안에서
import { capacityForecastSummaryByVc } from '../../dscfg/summary.js'; // v3.22.0 Hypervisor 분석 화면 — 용량 예측 요약
import { dsGrowthFor } from '../../tools/dsGrowth.js'; // v2.672 운영 장애: 용량 예측 증가율 — 롤업 전용·스냅샷 무관 캐시·시간 기준 양보
import { lowerTerm } from '../../search/deepSearch.js'; // v2.629 AUTHZ2629-01: 검색어 1회 소문자화 + 길이 상한(한 벌)
import { numOrNull } from '../../util/numOrNull.js'; // v2.578: 요청 기간 등 '읽지 못한 수치' 를 0 으로 둔갑시키지 않는다
import { newVmSum, vmSumAdd, vmAllocOf } from '../../vcenter/vmSums.js'; // v3.28.1: 클러스터 VM 할당 합 — 못 읽은 vCPU · 메모리는 0 으로 더하지 않고 센다
import { normGroupQuery, filterVmsByGroup, inventoryGroups, hasGroup } from './groupFilter.js'; // v2.491: 클러스터·폴더 하위 범위
import { clusterIndex } from '../../clustercfg/analyze.js'; // v2.744(감사 VC-02): 클러스터 묶음 키 한 벌(ref 우선)
import { ownsClusterKey } from '../../gpu/clusterKeyScope.js'; // v2.769(점검 R4-D5-4): 클러스터 키 소유 vCenter = 최장 프리픽스
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400
import { yieldTurn } from '../../util/timeSlice.js';
// v2.643: CSV·텍스트 가져오기/내보내기는 관리자 이상 + 'data.csv' 권한(super_admin 항상, admin 은 권한 설정에서 끌 수 있다).
const csvPerm = requirePerm('data.csv');

/**
 * 디스크 트렌드 시계열 한 점(v2.630 감사 DATA2630-01 — 순수, 테스트가 직접 부른다).
 * e: { ts, <계열>: 평균 } — 회수 가능 = 정지 VM 디스크 + 전원 켜진 VM 스냅샷(vm_snap_on_gb). 그 계열이 없는 과거 점은
 * 옛 정의(정지 + 전체 스냅샷)로 두고 reclaimLegacy 로 표시한다(지어낸 새 값으로 바꾸지 않는다).
 */
export function diskHistoryPoint(e) {
  const r1 = (x) => (x == null ? null : Number(Number(x).toFixed(1)));
  const off = r1(e.vm_disk_off_gb); const sn = r1(e.vm_snap_gb); const snOn = r1(e.vm_snap_on_gb);
  const legacy = snOn == null && sn != null;
  const reclaimGB = off == null && sn == null && snOn == null ? null
    : snOn != null ? r1((off || 0) + snOn) : r1((off || 0) + (sn || 0));
  return {
    ts: e.ts,
    dsCapGB: r1(e.ds_cap_gb_vc), dsUsedGB: r1(e.ds_used_gb_vc),
    provGB: r1(e.vm_disk_prov_gb), usedGB: r1(e.vm_disk_used_gb),
    offGB: off, snapGB: sn, snapOnGB: snOn,
    reclaimGB,
    ...(legacy ? { reclaimLegacy: true } : {}),
  };
}

/**
 * 111회차: 'VM 정밀 검색' 유휴 판정(순수). avg = 1주 평균(없으면 1일 평균) CPU %.
 * 평균을 못 읽었으면(null) **사유와 무관하게** null(판정 불가) — false('사용')로 접지 않는다. 읽었으면 '켜져 있고 기준 이하' 일 때만 유휴.
 */
export function vmFinderIdle(vm, avg, threshold) {
  if (avg == null) return null;
  return vm?.powerState === 'POWERED_ON' && avg <= threshold;
}

/**
 * 111회차: 고아 VMDK 보류 창(시간) 해석(순수). 0 은 '보류 판정 끔' 이라 **명시적으로 0 을 보낸 경우만** 0 이다 —
 * 못 읽은 값(글자 · 빈 값 · 음수)은 예전처럼 0(안전장치 끔)이 아니라 기본 24시간. 상한 720시간.
 */
export const ORPHAN_RECENT_HOURS_DEFAULT = 24;
export function orphanRecentHours(raw) {
  const n = numOrNull(raw);
  if (n == null || n < 0) return ORPHAN_RECENT_HOURS_DEFAULT;
  return Math.min(720, n);
}

/**
 * 153회차(재현): 요청 값으로 여는 고정 표는 **자기 키만** 본다. `BUCKET[req.query.bucket]` · `USAGE_RANGES[req.query.range]` 는 상속 키
 *   (`constructor` · `__proto__` · `toString` …)에 함수 · 객체를 돌려줘 '모르는 값 = 자동' 갈래로 떨어지지 않았다 — 버킷이 함수인 채 조회해
 *   온도 추이는 점 1개 · bucket 'constructor', 사용률 추이는 range 'constructor' · 빈 점, VM · 호스트 성능은 vCenter 에
 *   `<intervalId>function Object() …</intervalId>` 를 보냈다(routes/api/vmMetrics.js). 모르는 값은 undefined(호출부가 자동 · 기본값으로 간다).
 */
const ownBucketMs = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined);

export function registerToolsCapacity(api) {

// Capacity report — per-cluster compute capacity, allocation, overcommit, headroom.
api.get('/tools/capacity', requirePerm('tools'), (req, res) => memoJson(req, res, 'tools-capacity', (snap) => {
  const vcId = req.query.vcenterId;
  const scoped = scopeSlice(snap, req.user, vcId);   // 사용자 scope + ?vcenterId
  const hosts = scoped.hosts;
  const vms = scoped.vms.filter((v) => !v.template);
  const r1 = (x) => Number((x || 0).toFixed(1));
  const byCluster = new Map();
  // v2.744(감사 VC-02): 클러스터는 (vCenter, 클러스터 moref) 로 묶는다 — 이름으로 묶으면 다른 데이터센터의 같은 이름 클러스터가 한 행
  //   (두 클러스터의 합)이 됐다. VM 은 호스트에서 받은 clusterRef 로 같은 행에 붙는다. 클러스터에 속하지 않은 호스트·VM 은 예전 키
  //   ('standalone' 행) 그대로다. 행에는 clusterRef·vcDatacenter·sameName 을 싣는다(같은 이름이 둘 이상이면 화면이 데이터센터를 붙인다).
  const cidx = clusterIndex(hosts);
  const key = (x) => cidx.keyOf(x) ?? `${x.vcenterId}|${x.cluster || 'standalone'}`;
  for (const h of hosts) {
    const k = key(h);
    const c = byCluster.get(k) || { vcenterId: h.vcenterId, cluster: h.cluster || 'standalone', ...cidx.meta(cidx.keyOf(h)), hosts: 0, excluded: 0, capUnknown: 0, cores: 0, cpuTotalMhz: 0, cpuUsedMhz: 0, cpuTR: 0, memTotalGB: 0, memUsedGB: 0, memTR: 0, vmOn: newVmSum(), vmAll: newVmSum(), vmsOn: 0, vms: 0 };
    c.hosts++;
    // v2.733(점검 3회차 C2-06): 용량(코어·CPU·메모리 총량)을 못 읽은 호스트(REST 폴백 — store.hostCapacityKnown)는 용량 합에 0 으로
    //   넣지 않고 센다(capacityUnknown). 예전에는 그 법인이 코어 0 · vCPU:코어 0 · RAM 오버커밋 0% 로 보였다.
    if (hostCapacityKnown(h)) {
      c.cores += h.cpuCores; c.cpuTotalMhz += h.cpuTotalMhz;
      c.memTotalGB += h.memTotalMB / 1024;
    } else c.capUnknown++;
    // v2.606(감사 WEB2606-02): 사용량·사용률은 사용량을 읽을 수 있는 호스트만(용량 합계는 전부) — store.usageReadable(v2.594)
    // 과 같은 기준. 끊긴 호스트의 총량을 분모에 넣으면 사용률이 그만큼 낮아 보인다.
    if (usageReadable(h)) {
      c.cpuUsedMhz += h.cpuUsageMhz || 0; c.cpuTR += h.cpuTotalMhz || 0;
      c.memUsedGB += (h.memUsageMB || 0) / 1024; c.memTR += (h.memTotalMB || 0) / 1024;
    } else c.excluded++;
    byCluster.set(k, c);
  }
  for (const v of vms) {
    const k = key(v);
    const c = byCluster.get(k); if (!c) continue;
    c.vms++; const on = v.powerState === 'POWERED_ON';
    // v3.28.1: 못 읽은 cpuCount · memMB 는 0 으로 더하지 않는다 — 합은 읽은 VM 만(최소값), 못 읽은 수는 vmOn · vmAll 의 unknown.
    vmSumAdd(c.vmAll, v);
    if (on) { vmSumAdd(c.vmOn, v); c.vmsOn++; }
  }
  // 전체 합(구동 VM) — 합계 줄의 할당 합 · 못 읽은 수(클러스터 행의 합과 같은 집합)
  const allOn = newVmSum();
  for (const c of byCluster.values()) { for (const k of ['n', 'on', 'vcpu', 'memMB', 'vcpuUnknown', 'memUnknown']) allOn[k] += c.vmOn[k]; }
  // v2.733(C2-06): 용량을 못 읽은 호스트가 섞인 클러스터의 총량·비율·여유는 **부분 합**이다 — VM 할당은 그 호스트들의 몫까지 들어 있어
  //   분모만 빠진 비율은 틀린 값이다. 그 칸은 null('—')이고 capacityUnknown 으로 밝힌다(전부 못 읽었으면 코어·메모리 총량도 null).
  const clusters = [...byCluster.values()].map((c) => {
    const capOk = c.capUnknown === 0;
    const allUnknown = c.capUnknown === c.hosts;
    // v3.28.1: 구동 VM 의 할당 합 — VM 이 있는데 하나도 못 읽었으면 null(vmAllocOf). 일부만 못 읽었으면 읽은 값의 합(최소값)이라
    //   비율(vcpuPerCore · ramOvercommitPct)도 최소값이고 화면이 vcpuUnknown · ramUnknown 으로 '≥' 를 붙인다. 여유(ramHeadroomGB)는
    //   부분 합으로 내면 실제보다 **크게**(좋게) 나오므로 메모리를 못 읽은 VM 이 있으면 null 이다.
    const alOn = vmAllocOf(c.vmOn);
    const alAll = vmAllocOf(c.vmAll);
    const ramOnGB = alOn.memMB == null ? null : alOn.memMB / 1024;
    return {
      vcenterId: c.vcenterId, cluster: c.cluster, clusterRef: c.clusterRef, vcDatacenter: c.vcDatacenter, sameName: c.sameName, hosts: c.hosts, vms: c.vms, vmsOn: c.vmsOn,
      cores: allUnknown ? null : c.cores, memTotalGB: allUnknown ? null : Math.round(c.memTotalGB),
      vcpuAllocated: alOn.vcpu, vcpuTotal: alAll.vcpu, ramAllocatedGB: ramOnGB == null ? null : Math.round(ramOnGB),
      vcpuUnknown: c.vmOn.vcpuUnknown, ramUnknown: c.vmOn.memUnknown, vcpuTotalUnknown: c.vmAll.vcpuUnknown,   // v3.28.1: 못 읽어 합에서 뺀 VM 수
      vcpuPerCore: !capOk || alOn.vcpu == null ? null : c.cores ? r1(alOn.vcpu / c.cores) : 0,
      ramOvercommitPct: !capOk || ramOnGB == null ? null : c.memTotalGB ? Math.round((ramOnGB / c.memTotalGB) * 100) : 0,
      cpuUsedPct: c.cpuTR ? Math.round((c.cpuUsedMhz / c.cpuTR) * 100) : null,
      memUsedPct: c.memTR ? Math.round((c.memUsedGB / c.memTR) * 100) : null,
      hostsUsageExcluded: c.excluded,
      capacityUnknown: c.capUnknown,
      ramHeadroomGB: capOk && ramOnGB != null && c.vmOn.memUnknown === 0 ? Math.round(c.memTotalGB - ramOnGB) : null,
    };
  }).sort((a, b) => (b.ramOvercommitPct ?? -1) - (a.ramOvercommitPct ?? -1)); // null(모름)은 뒤로
  const sum = (f) => clusters.reduce((a, x) => a + (f(x) || 0), 0);
  // 합계의 비율·여유는 **용량을 다 읽은 클러스터끼리만** 낸다(분자·분모가 같은 집합). 코어·메모리 총량은 읽은 값의 합이고
  //   뺀 호스트 수를 capacityUnknown 으로 함께 싣는다 — 전부 못 읽었으면 null(0 코어라는 거짓 금지).
  const known = clusters.filter((c) => c.capacityUnknown === 0);
  const sumK = (f) => known.reduce((a, x) => a + (f(x) || 0), 0);
  // v3.28.1: 합계 비율 · 여유는 분자를 읽은 클러스터끼리만(분자 · 분모가 같은 집합) — 할당을 하나도 못 읽은 클러스터는 양쪽에서 뺀다.
  //   일부만 못 읽은 클러스터가 섞이면 합계 비율도 최소값(vcpuPerCoreMin). 여유는 메모리를 다 읽은 클러스터만이고 뺀 클러스터 수를 싣는다.
  const knownV = known.filter((c) => c.vcpuAllocated != null);
  const sumV = (f) => knownV.reduce((a, x) => a + (f(x) || 0), 0);
  const headroomRows = clusters.filter((c) => c.ramHeadroomGB != null);
  const alTot = vmAllocOf(allOn);
  const capacityUnknown = sum((c) => c.capacityUnknown);
  const hostsTotal = sum((c) => c.hosts);
  const allCapUnknown = hostsTotal > 0 && capacityUnknown === hostsTotal;
  return {
    scope: vcId || 'all',
    clusters,
    totals: {
      clusters: clusters.length, hosts: hostsTotal, hostsUsageExcluded: sum((c) => c.hostsUsageExcluded),
      capacityUnknown, cores: allCapUnknown ? null : sum((c) => c.cores),
      memTotalGB: allCapUnknown ? null : sum((c) => c.memTotalGB),
      vcpuAllocated: alTot.vcpu, ramAllocatedGB: alTot.memMB == null ? null : Math.round(alTot.memMB / 1024),
      vcpuUnknown: allOn.vcpuUnknown, ramUnknown: allOn.memUnknown,   // v3.28.1: 구동 VM 중 못 읽어 합에서 뺀 수
      vcpuPerCore: sumV((c) => c.cores) ? r1(sumV((c) => c.vcpuAllocated) / sumV((c) => c.cores)) : (capacityUnknown || knownV.length < known.length ? null : 0),
      vcpuPerCoreMin: knownV.some((c) => c.vcpuUnknown > 0),          // v3.28.1: 합계 비율이 최소값인가(화면 '≥')
      ramHeadroomGB: headroomRows.length || !clusters.length ? headroomRows.reduce((a, c) => a + c.ramHeadroomGB, 0) : null,
      ramHeadroomExcluded: clusters.length - headroomRows.length,     // v3.28.1: 용량 또는 VM 메모리를 못 읽어 여유 합에서 뺀 클러스터 수
    },
  };
}, { extraKey: scopeKey(req.user, store.get()) }));

/**
 * 과할당(rightsizing) 리포트 — "할당했지만 쓰지 않는" CPU clock·메모리를 집계한다(v2.373).
 *
 * 데이터 출처(스냅샷 필드만 사용 — 추가 vCenter 호출 없음):
 *  - VM 할당: `cpuCount`(vCPU), `memMB`.
 *  - VM 사용률: `cpuUsagePct` = overallCpuUsage(MHz)/(vCPU×호스트코어MHz),
 *               `memUsagePct` = guestMemoryUsage/memMB  (soapClient.js 산출).
 *  - vCPU → clock 환산: VM 이 올라간 **호스트의 코어당 MHz**(= host.cpuTotalMhz/host.cpuCores).
 *    VM 객체에는 MHz 원값이 없어 호스트를 조인해 환산한다(호스트 정보가 없으면 그 VM 은
 *    clock 집계에서 제외하고 excludedNoHostMhz 로 센다 — 임의값으로 추정하지 않는다).
 *
 * ⚠ 한계(정직): 이 수치는 **스냅샷 시점(현재)의 순간 사용률** 기준이다. vCenter quickStats 의
 *   순간값이라 '평소 한가하지만 지금 바쁜' VM 은 절감 후보에서 빠지고 그 반대도 가능하다.
 *   실제 리사이징 결정에는 기간 평균/피크(예: 1주 P95)가 필요하며, 그 데이터는 이 스냅샷에
 *   없다 — 그래서 이 리포트는 '후보 탐색·규모 감각' 용도이고 화면에도 그렇게 표기한다.
 *   전원이 꺼진 VM 은 사용률이 0 이라 여기서 제외한다(이미 poweredOff 항목이 다룬다).
 */
function overAllocatedReport(scoped, vms, { top = 50 } = {}) {
  const r1 = (x) => Number((x || 0).toFixed(1));
  // v2.631(감사 AX2-02): 분모(사용률을 읽은 VM 의 할당)가 0 이면 0% 가 아니라 모른다(null).
  const pctOf = (used, alloc) => (alloc > 0 ? Math.round((used / alloc) * 100) : null);
  // 호스트 코어당 MHz — VM 의 vCPU 를 clock(MHz) 으로 환산하는 유일한 근거.
  // 키를 `${vcenterId}|${name}` 로 — 이름만 쓰면 vCenter 간 동명 호스트(localhost.localdomain
  // 등)가 서로 덮어써 다른 사이트의 코어당 MHz 로 환산된다.
  const hostMhz = new Map();
  for (const h of scoped.hosts || []) {
    const cores = Number(h.cpuCores) || 0;
    const total = Number(h.cpuTotalMhz) || 0;
    if (cores > 0 && total > 0) hostMhz.set(`${h.vcenterId}|${h.name}`, total / cores); // v2.478(감사 B13): 주석대로 vCenter 별 키
  }
  const on = vms.filter((v) => v.powerState === 'POWERED_ON');
  let cpuAllocMhz = 0; let cpuUsedMhz = 0; let excludedNoHostMhz = 0;
  let memAllocMB = 0; let memUsedMB = 0;
  // v2.631(감사 AX2-02): 사용률을 읽지 못한 VM(REST 폴백 vCenter·엣지 정제로 null)은 0% 가 아니다 — 그 지표의
  //   합산·후보 판정에서 빼고 개수를 밝힌다. 예전 `Number(x) || 0` 은 그 VM 을 메모리 과할당 1순위(할당 전량 유휴)로 만들었다.
  const usageUnknown = { cpu: 0, mem: 0 };
  const allocUnknown = { cpu: 0, mem: 0 };   // v3.28.1: 할당(vCPU · 메모리)을 못 읽어 그 지표에서 뺀 구동 VM 수
  // v3.21.0(VM 분석 화면 요약): 같은 누계를 vCenter 별로도 쌓는다 — 요약이 법인별 할당 · 사용 · 미사용을 다시 계산하지 않게(판정 한 벌).
  //   wasteReport 가 요약을 만들 때만 쓰고 지운다(응답에 실리지 않음 — Map 은 JSON 으로 {} 가 된다).
  const perVc = new Map();
  const pv = (id) => { let e = perVc.get(id); if (!e) { e = { poweredOn: 0, cpuAllocMhz: 0, cpuUsedMhz: 0, memAllocMB: 0, memUsedMB: 0, usageUnknownCpu: 0, usageUnknownMem: 0, excludedNoHostMhz: 0, allocUnknownCpu: 0, allocUnknownMem: 0 }; perVc.set(id, e); } return e; };
  const items = [];
  for (const v of on) {
    const e = pv(v.vcenterId);
    e.poweredOn += 1;
    // v3.28.1: 할당(vCPU · 메모리)을 못 읽은 VM 은 0 이 아니라 모름 — 그 지표의 합산 · 후보에서 빼고 allocUnknown 으로 센다(사용률 미상과 같은 규칙).
    const vcpu = numOrNull(v.cpuCount);
    const memMB = numOrNull(v.memMB);
    if (vcpu == null) { allocUnknown.cpu += 1; e.allocUnknownCpu += 1; }
    if (memMB == null) { allocUnknown.mem += 1; e.allocUnknownMem += 1; }
    const cpuPct = numOrNull(v.cpuUsagePct);
    const memPct = numOrNull(v.memUsagePct);
    if (cpuPct == null) { usageUnknown.cpu += 1; e.usageUnknownCpu += 1; }
    if (memPct == null) { usageUnknown.mem += 1; e.usageUnknownMem += 1; }
    const mhzPerCore = hostMhz.get(`${v.vcenterId}|${v.host}`);
    // 메모리는 호스트 정보 없이도 계산 가능(MB 단위 그대로).
    const mUsed = memPct == null || memMB == null ? null : memMB * (memPct / 100);
    if (mUsed != null) { memAllocMB += memMB; memUsedMB += mUsed; e.memAllocMB += memMB; e.memUsedMB += mUsed; }
    let cAlloc = null; let cUsed = null;
    if (mhzPerCore && vcpu > 0) {
      cAlloc = vcpu * mhzPerCore;
      if (cpuPct != null) {
        cUsed = cAlloc * (cpuPct / 100);
        cpuAllocMhz += cAlloc; cpuUsedMhz += cUsed;
        e.cpuAllocMhz += cAlloc; e.cpuUsedMhz += cUsed;
      }
    } else if (vcpu != null && vcpu > 0) {
      excludedNoHostMhz += 1; // 호스트 MHz 미상 — clock 합계에서 제외(추정 금지)
      e.excludedNoHostMhz += 1;
    }
    items.push({
      id: v.id, name: v.name, vcenterId: v.vcenterId, host: v.host || '', cluster: v.cluster || '',
      guestOS: v.guestOS || '', vcpu,
      cpuUsagePct: cpuPct == null ? null : Math.round(cpuPct), memUsagePct: memPct == null ? null : Math.round(memPct),
      cpuAllocMhz: cAlloc == null ? null : Math.round(cAlloc),
      cpuUsedMhz: cUsed == null ? null : Math.round(cUsed),
      cpuIdleMhz: cUsed == null ? null : Math.round(cAlloc - cUsed),
      memAllocGB: memMB == null ? null : r1(memMB / 1024),
      memUsedGB: mUsed == null ? null : r1(mUsed / 1024), memIdleGB: mUsed == null ? null : r1((memMB - mUsed) / 1024),
      // 절감 가능(%) = 미사용 비율. 100 - 사용률 과 같지만 의미를 명시적으로 둔다. 사용률을 모르면 null.
      cpuSavingPct: cUsed == null ? null : Math.max(0, 100 - Math.round(cpuPct)),
      memSavingPct: memMB != null && memMB > 0 && memPct != null ? Math.max(0, 100 - Math.round(memPct)) : null,
    });
  }
  // 후보: 사용률이 낮아 줄일 여지가 큰 VM(임계는 화면에서 조정 가능하도록 값도 함께 반환).
  const CPU_IDLE_PCT = 20;   // 이 이하면 CPU 과할당 후보
  const MEM_IDLE_PCT = 40;   // 이 이하면 메모리 과할당 후보
  const cpuCand = items.filter((x) => x.cpuAllocMhz != null && x.cpuUsagePct != null && x.cpuUsagePct <= CPU_IDLE_PCT && x.vcpu > 1);
  const memCand = items.filter((x) => x.memAllocGB > 0 && x.memUsagePct != null && x.memUsagePct <= MEM_IDLE_PCT);
  const byIdleMhz = (a, b) => (b.cpuIdleMhz || 0) - (a.cpuIdleMhz || 0);
  const byIdleGB = (a, b) => (b.memIdleGB || 0) - (a.memIdleGB || 0);
  return {
    // wasteReport 가 vCenter 별 후보 수를 세고 지운다(응답에는 실리지 않음).
    cpuCandidatesList: cpuCand.map((x) => ({ vcenterId: x.vcenterId })), memCandidatesList: memCand.map((x) => ({ vcenterId: x.vcenterId })),
    perVcAlloc: perVc,   // v3.21.0: wasteReport 가 지운다(요약만 쓴다)
    thresholds: { cpuIdlePct: CPU_IDLE_PCT, memIdlePct: MEM_IDLE_PCT },
    poweredOnVms: on.length,
    excludedNoHostMhz,     // 호스트 코어 MHz 를 몰라 clock 집계에서 빠진 VM 수(투명성)
    usageUnknown,          // v2.631(AX2-02): 사용률을 읽지 못해 합산·후보에서 뺀 구동 VM 수 { cpu, mem }
    allocUnknown,          // v3.28.1: 할당(vCPU · 메모리)을 읽지 못해 합산·후보에서 뺀 구동 VM 수 { cpu, mem }
    cpu: {
      allocGHz: r1(cpuAllocMhz / 1000), usedGHz: r1(cpuUsedMhz / 1000), idleGHz: r1((cpuAllocMhz - cpuUsedMhz) / 1000),
      usedPct: pctOf(cpuUsedMhz, cpuAllocMhz), savingPct: cpuAllocMhz > 0 ? Math.max(0, 100 - pctOf(cpuUsedMhz, cpuAllocMhz)) : null,
      candidates: cpuCand.length,
    },
    mem: {
      allocGB: r1(memAllocMB / 1024), usedGB: r1(memUsedMB / 1024), idleGB: r1((memAllocMB - memUsedMB) / 1024),
      usedPct: pctOf(memUsedMB, memAllocMB), savingPct: memAllocMB > 0 ? Math.max(0, 100 - pctOf(memUsedMB, memAllocMB)) : null,
      candidates: memCand.length,
    },
    // 상위 후보 목록(각 50개 상한 — 응답 크기 유계. 엑셀 내보내기 '전량' 은 top=Infinity).
    cpuTop: [...cpuCand].sort(byIdleMhz).slice(0, top),
    memTop: [...memCand].sort(byIdleGB).slice(0, top),
  };
}

/**
 * 낭비 리소스 본문(v2.497: /tools/waste 콜백에서 추출) — 화면 응답과 엑셀 내보내기가 **같은 함수**를 쓴다
 * (수치 불일치 방지). topOff/topOther 로 상위 N 절단을 제어한다(화면 300/50, 내보내기 전량은 Infinity).
 * byVcenter: vCenter 별 현황(사용자 요구 'vCenter 별 전체 현황') — 절단 전 전체 기준.
 */
function wasteReport(scoped, vms, { topOff = 300, topOther = 50, keepPerVc = false } = {}) {
  const r1 = (x) => Number((x || 0).toFixed(1));
  const off = vms.filter((v) => v.powerState !== 'POWERED_ON');
  const snaps = vms.filter((v) => (v.snapshotCount || 0) > 0);
  const thin = vms.filter((v) => v.thin);
  const noTools = vms.filter((v) => v.powerState === 'POWERED_ON' && v.toolsStatus && v.toolsStatus !== 'RUNNING');
  const top = (arr, fn, n = 50) => [...arr].sort((a, b) => fn(b) - fn(a)).slice(0, n);
  const overAllocated = overAllocatedReport(scoped, vms, { top: topOther });
  // vCenter 별 집계(전체 기준, 절단 무관). 과할당 후보 수는 items 가 아닌 후보 판정을 다시 세지 않고
  // cpuTop/memTop(전량일 때만 완전) 대신 임계로 직접 센다 — 화면 KPI 의 candidates 와 같은 규칙.
  const byVc = new Map();
  // v2.727(감사 C-01): storageGB·uncommittedGB 는 v2.719 부터 못 읽으면 null 이다 — `|| 0` 은 그 VM 을 '0 GB 점유' 로 더해 회수량이
  //   조용히 작아졌다. 합은 읽은 VM 만, 못 읽은 수는 poweredOffStorageUnknown·thinUncommittedUnknown(법인별·전체 둘 다). 보고된 0 은 값.
  const bump = (id, f) => { let e = byVc.get(id); if (!e) { e = { vcenterId: id, vms: 0, poweredOff: 0, poweredOffGB: 0, poweredOffStorageUnknown: 0, snapshots: 0, snapshotGB: 0, noTools: 0, thinReclaimGB: 0, thinUncommittedUnknown: 0, cpuCandidates: 0, memCandidates: 0 }; byVc.set(id, e); } f(e); };
  for (const v of vms) bump(v.vcenterId, (e) => { e.vms++; });
  for (const v of off) bump(v.vcenterId, (e) => { e.poweredOff++; const g = numOrNull(v.storageGB); if (g == null) e.poweredOffStorageUnknown++; else e.poweredOffGB += g; });
  for (const v of snaps) bump(v.vcenterId, (e) => { e.snapshots++; e.snapshotGB += v.snapshotSizeGB || 0; });
  for (const v of noTools) bump(v.vcenterId, (e) => { e.noTools++; });
  for (const v of thin) bump(v.vcenterId, (e) => { const u = numOrNull(v.uncommittedGB); if (u == null) e.thinUncommittedUnknown++; else e.thinReclaimGB += u; });
  const sumKnown = (arr, key) => arr.reduce((a, v) => { const n = numOrNull(v[key]); return n == null ? a : a + n; }, 0);
  const unknownOf = (arr, key) => arr.filter((v) => numOrNull(v[key]) == null).length;
  for (const v of overAllocated.cpuCandidatesList || []) bump(v.vcenterId, (e) => { e.cpuCandidates++; });
  for (const v of overAllocated.memCandidatesList || []) bump(v.vcenterId, (e) => { e.memCandidates++; });
  delete overAllocated.cpuCandidatesList; delete overAllocated.memCandidatesList;
  const perVcAlloc = overAllocated.perVcAlloc; delete overAllocated.perVcAlloc;
  return {
    ...(keepPerVc ? { perVcAlloc } : {}),   // v3.21.0: 요약(wasteSummary)만 — 화면 응답 · 내보내기에는 없다
    overAllocated,
    poweredOff: { count: off.length, storageGB: sumKnown(off, 'storageGB'), storageUnknown: unknownOf(off, 'storageGB'),   // v2.727(C-01)
      vms: top(off, (v) => numOrNull(v.storageGB) ?? -1, topOff).map((v) => ({ id: v.id, name: v.name, vcenterId: v.vcenterId, storageGB: numOrNull(v.storageGB), guestOS: v.guestOS })) },
    snapshots: { count: snaps.length, sizeGB: r1(snaps.reduce((a, v) => a + (v.snapshotSizeGB || 0), 0)),
      vms: top(snaps, (v) => v.snapshotSizeGB || 0, topOther).map((v) => ({ id: v.id, name: v.name, vcenterId: v.vcenterId, snapshotCount: v.snapshotCount, snapshotSizeGB: v.snapshotSizeGB })) },
    thinReclaim: { count: thin.length, reclaimableGB: sumKnown(thin, 'uncommittedGB'), uncommittedUnknown: unknownOf(thin, 'uncommittedGB') },   // v2.727(C-01)
    noTools: { count: noTools.length, vms: noTools.slice(0, topOther).map((v) => ({ id: v.id, name: v.name, vcenterId: v.vcenterId, toolsStatus: v.toolsStatus })) },
    byVcenter: [...byVc.values()].sort((a, b) => a.vcenterId.localeCompare(b.vcenterId)).map((e) => ({ ...e, poweredOffGB: r1(e.poweredOffGB), snapshotGB: r1(e.snapshotGB), thinReclaimGB: r1(e.thinReclaimGB) })),
  };
}

/**
 * v3.21.0 VM 분석 화면 요약(`/tools/waste?summary=1` — docs/design/vm-insight §4-2 · §8) — 법인(vCenter)별 줄 + 법인별 상위 N.
 *   본문은 wasteReport 를 **상한 없이**(내보내기 전량과 같은 옵션) 한 번 돌려 그 판정 · 정렬을 그대로 묶는다(새 판정 없음):
 *   후보 수 · 꺼짐 점유 · 스냅샷 · Tools · Thin 은 byVcenter(절단 전 전체), CPU · 메모리 할당 · 사용 · 미사용은 overAllocatedReport 의 vCenter 별 누계,
 *   상위 N 은 도구의 정렬(미사용 큰 순 · 디스크 큰 순 · 스냅샷 큰 순 · Tools 는 도구 순서)을 vCenter 별로 앞에서 N 개.
 *   회수 가능 스토리지(추정) = poweredOffGB + thinReclaimGB(웹 wasteViewText.reclaimStorage 와 같은 식 — 화면이 그 함수로 더한다).
 *   꺼진 VM 의 vCPU · 메모리 · 스냅샷 보유 수는 할당 합 · 개수다(판정이 아니다) — vCPU · 메모리를 못 읽은 꺼진 VM 은 합에서 빼고 offAllocUnknown 으로 센다.
 *   꺼진 지 구간은 DB 조회라 따로 — `/tools/waste/off-since?summary=1`(두 단계 · 화면이 뒤이어 채운다).
 */
function wasteSummary(scoped, vms) {
  const r1 = (x) => Math.round((Number(x) || 0) * 10) / 10;
  const w = wasteReport(scoped, vms, { topOff: Infinity, topOther: Infinity, keepPerVc: true });
  const N = SUMMARY_TOP_N;
  const cpuTop = groupByVc(w.overAllocated.cpuTop); const memTop = groupByVc(w.overAllocated.memTop);
  const offTop = groupByVc(w.poweredOff.vms); const snapTop = groupByVc(w.snapshots.vms); const toolsTop = groupByVc(w.noTools.vms);
  const offAlloc = new Map();
  const thinVms = new Map();
  for (const v of vms) {
    if (v.thin) thinVms.set(v.vcenterId, (thinVms.get(v.vcenterId) || 0) + 1);   // wasteReport 의 thin 집합과 같은 조건
    if (v.powerState === 'POWERED_ON') continue;
    let e = offAlloc.get(v.vcenterId);
    if (!e) { e = { offVcpu: 0, offMemGB: 0, offAllocUnknown: 0, offWithSnapshots: 0 }; offAlloc.set(v.vcenterId, e); }
    const c = numOrNull(v.cpuCount); const m = numOrNull(v.memMB);
    if (c == null || m == null) e.offAllocUnknown += 1;
    if (c != null) e.offVcpu += c;
    if (m != null) e.offMemGB += m / 1024;
    if ((Number(v.snapshotCount) || 0) > 0) e.offWithSnapshots += 1;
  }
  const byVc = new Map(w.byVcenter.map((e) => [e.vcenterId, e]));
  const ids = new Set([...(scoped.vcenters || []).map((v) => v.id), ...byVc.keys()]);
  const vcName = new Map((scoped.vcenters || []).map((v) => [v.id, v.name || v.id]));
  const rows = [...ids].map((id) => {
    const b = byVc.get(id) || { vms: 0, poweredOff: 0, poweredOffGB: 0, poweredOffStorageUnknown: 0, snapshots: 0, snapshotGB: 0, noTools: 0, thinReclaimGB: 0, thinUncommittedUnknown: 0, cpuCandidates: 0, memCandidates: 0 };
    const a = w.perVcAlloc.get(id) || { poweredOn: 0, cpuAllocMhz: 0, cpuUsedMhz: 0, memAllocMB: 0, memUsedMB: 0, usageUnknownCpu: 0, usageUnknownMem: 0, excludedNoHostMhz: 0, allocUnknownCpu: 0, allocUnknownMem: 0 };
    const o = offAlloc.get(id) || { offVcpu: 0, offMemGB: 0, offAllocUnknown: 0, offWithSnapshots: 0 };
    return {
      vcenterId: id, name: vcName.get(id) || id, vms: b.vms, poweredOnVms: a.poweredOn,
      // 할당 · 사용은 원값(MHz · MB, 소수 첫째 자리) — 화면이 고른 법인을 더한 뒤 GHz · GB 로 바꾼다(반올림한 값을 더하면 합이 어긋난다).
      cpu: { allocMhz: r1(a.cpuAllocMhz), usedMhz: r1(a.cpuUsedMhz), idleMhz: r1(a.cpuAllocMhz - a.cpuUsedMhz), candidates: b.cpuCandidates },
      mem: { allocMB: r1(a.memAllocMB), usedMB: r1(a.memUsedMB), idleMB: r1(a.memAllocMB - a.memUsedMB), candidates: b.memCandidates },
      usageUnknown: { cpu: a.usageUnknownCpu, mem: a.usageUnknownMem }, allocUnknown: { cpu: a.allocUnknownCpu, mem: a.allocUnknownMem }, excludedNoHostMhz: a.excludedNoHostMhz,   // v3.28.1 allocUnknown
      poweredOff: b.poweredOff, poweredOffGB: b.poweredOffGB, poweredOffStorageUnknown: b.poweredOffStorageUnknown,
      offVcpu: o.offVcpu, offMemGB: r1(o.offMemGB), offAllocUnknown: o.offAllocUnknown, offWithSnapshots: o.offWithSnapshots,
      snapshots: b.snapshots, snapshotGB: b.snapshotGB, noTools: b.noTools,
      thinVms: thinVms.get(id) || 0, thinReclaimGB: b.thinReclaimGB, thinUncommittedUnknown: b.thinUncommittedUnknown,
      top: {
        mem: (memTop.get(id) || []).slice(0, N), cpu: (cpuTop.get(id) || []).slice(0, N),
        poweredOff: (offTop.get(id) || []).slice(0, N), snapshots: (snapTop.get(id) || []).slice(0, N), noTools: (toolsTop.get(id) || []).slice(0, N),
      },
    };
  }).sort((x, y) => String(x.vcenterId).localeCompare(String(y.vcenterId)));
  return { thresholds: w.overAllocated.thresholds, topN: N, rows };
}

// Waste report — 자원 낭비 후보 모음(스냅샷 기반): 전원 꺼진 VM, 스냅샷 보유 VM,
// thin 회수가능, Tools 미설치. (고아 VMDK는 데이터스토어 파일 스캔이 필요해 미포함)
api.get('/tools/waste', requirePerm('tools'), (req, res) => memoJson(req, res, 'tools-waste', (snap) => {
  const vcId = req.query.vcenterId;
  // scope(vcenterId) 교집합이 먼저, 그 다음 클러스터·폴더(v2.491). 호스트는 거르지 않는다 —
  // overAllocatedReport 가 '코어당 MHz' 조회표로만 쓰므로, 폴더 선택(클러스터를 넘나듦)에서
  // 호스트까지 거르면 CPU clock 환산이 통째로 '근거 없음' 이 된다.
  const scoped = scopeSlice(snap, req.user, vcId);
  // v3.21.0: ?summary=1 — 법인별 줄 + 법인별 상위 N(VM 분석 화면). 게이트(tools · toolGate 'waste')와 범위(scopeSlice)는 그대로이고,
  //   클러스터 · 폴더(group)는 보지 않는다(법인 줄이 하위 범위로 잘리면 화면이 더한 수가 법인 합이 아니다). memo 열쇠는 URL 이라 원본과 다른 칸이다.
  if (isSummaryQuery(req.query)) return { summary: true, tool: 'waste', scope: vcId || 'all', ...wasteSummary(scoped, scoped.vms.filter((v) => !v.template)) };
  const group = normGroupQuery(req.query);
  const vms = filterVmsByGroup(scoped.vms, group).filter((v) => !v.template);
  return {
    scope: vcId || 'all',
    // v2.491: 적용된 하위 범위를 응답에 실어 화면이 '무엇을 기준으로 센 수치' 인지 표시할 수 있게 한다.
    group: hasGroup(group) ? group : null,
    // 본문은 wasteReport(v2.497 추출) — 할당했지만 쓰지 않는 CPU clock·메모리(v2.373), 전원 꺼짐(v2.483:
    // 상위 50 → 300, '꺼진 지 N일' 정렬·검토용), 스냅샷·thin·Tools 미실행 + vCenter 별 현황.
    ...wasteReport(scoped, vms),
  };
}, { extraKey: scopeKey(req.user, store.get()) }));

/**
 * VM 기간 사용률 배치 조회(v2.492) — POST /vms/usage
 *   body { vmIds: string[], days: 7|30|90|180|365 }
 *   → { days, interval, intervalSec, maxVms, truncated, synthesized, source, usage: { vmId: {…}|null } }
 *
 * 왜 이 엔드포인트인가: Platform › 'VM 및 폴더' 트리 행에는 지금 **할당 사양**(vCPU·GB)만 있고
 * 실제로 얼마나 쓰는지가 없다. 기간 실사용률의 유일한 출처는 vCenter 가 보관하는 성능 롤업이며,
 * 우리 DB 에는 per-VM 시계열이 없다(sampler.js 주석 — 5,850 VM × 시간당 1행 = 연 5천만 행이라
 * 의도적으로 적재하지 않는다). 그래서 **필요할 때 화면에 보이는 행만** 빌려온다.
 *
 * 폭주 방지(28 vCenter · 일부 RTT 800ms 초과):
 *  - 요청당 VM 상한 MAX_VMS(기본 60) — 초과분은 잘라내고 truncated 로 알린다.
 *  - vCenter 당 **로그인 1회 + 청크(25 VM)당 QueryPerf 1회**(fetchVmsUsageBatch). VM 1대씩
 *    로그인하는 기존 경로(fetchVmMetric)로 60 VM 을 돌리면 왕복이 수백 회가 된다.
 *  - vCenter 동시성 4(eachLimited) — 느린 한 곳이 나머지를 막지 않게.
 *  - 결과 5분 캐시(usageCache, 키 `vmId|days`) — 폴더 접기/펼치기·재렌더로 같은 VM 을 반복 조회하지 않게.
 *  - per-vCenter best effort: 한 vCenter 실패가 전체를 깨지 않고 그 VM 들만 null.
 *
 * scope: 요청 vmId 중 '허용 vCenter 소속으로 **스냅샷에 실재하는**' VM 만 남긴다(범위 밖 VM 성능
 * 유출 차단 — spark 와 같은 규약). 전량 조회 라우트가 아니므로 memoJson 을 쓰지 않는다.
 * 권한: 트리는 Platform 화면이라 /tools 아래에 두지 않는다(도구별 접근 거부가 인벤토리 화면을
 * 막지 않게). 읽기성 POST 이므로 상태변경 RBAC 대상이 아니다.
 */
const usageCache = new Map(); // `${vmId}|${days}` -> { at, u }
const USAGE_TTL_MS = 5 * 60_000;
const USAGE_MAX_VMS = Math.max(1, Math.min(200, Number(process.env.VM_USAGE_MAX_VMS) || 60));

api.post('/vms/usage', requirePerm('inv.vms'), textFields('days'), async (req, res) => {
  const days = normDays(req.body?.days);
  const interval = intervalForDays(days);
  const ids = Array.isArray(req.body?.vmIds) ? req.body.vmIds.map(String) : [];
  // v2.578 D2: `normDays` 는 프리셋 밖 기간을 **조용히 30일로** 떨어뜨린다. 정규화된 값만 실으면
  // 화면이 요청값(예: 14일)을 그대로 보여줘 사용자가 14일 결과라고 믿는다 — 요청값도 함께 준다.
  const requestedDays = numOrNull(req.body?.days);
  const base = {
    days, requestedDays, interval, intervalSec: PERF_INTERVALS[interval],
    maxVms: USAGE_MAX_VMS, allDays: USAGE_DAYS,
  };
  if (!ids.length) return res.json({ ...base, truncated: false, synthesized: false, usage: {} });
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const byId = new Map((snap.vms || []).map((v) => [v.id, v]));
  const targets = [];
  for (const id of ids) {
    const v = byId.get(id);
    if (!v) continue;
    if (allowed && !allowed.has(v.vcenterId)) continue;
    targets.push(v);
    if (targets.length >= USAGE_MAX_VMS) break;
  }
  const truncated = ids.length > targets.length;
  const now = Date.now();
  const usage = {};
  const need = [];
  for (const v of targets) {
    const hit = usageCache.get(`${v.id}|${days}`);
    if (hit && now - hit.at < USAGE_TTL_MS) usage[v.id] = hit.u;
    else need.push(v);
  }
  const put = (id, u) => { usage[id] = u; usageCache.set(`${id}|${days}`, { at: now, u }); };
  // v2.733(C3-01): 인증 정지로 조회하지 않은 vCenter → 사유. 그 VM 은 null(비움)이고 **캐시하지 않는다** — 비밀번호를 고치면 곧바로
  //   다시 조회하게(정지 판정은 매번 파일 조회 1회라 비용이 없다). 화면이 '사용률 0%' 가 아니라 사유를 말한다.
  let authStopped = {};
  let skippedVcenters = {};   // v2.744(감사 VC-04): 비활성·점검중·엣지 위임이라 로그인하지 않은 vCenter → {skipReason, reason}
  if (need.length) {
    if (snap.source === 'mock') {
      // 데모(mock): 실데이터가 없으므로 스냅샷 순간값 주변으로 **결정적** 합성값을 만든다.
      // 응답에 synthesized:true 로 표기해 화면이 '합성' 임을 밝힌다(실측처럼 보이면 안 된다).
      for (const v of need) {
        const jit = (seed, span) => ((hash(`${v.id}|${days}|${seed}`) % 1000) / 1000 - 0.5) * span;
        const mk = (cur) => {
          const avg = Math.max(0, Math.min(100, Math.round(((cur || 0) * 0.8 + jit('a', 12)) * 10) / 10));
          return { avg, max: Math.max(avg, Math.min(100, Math.round((avg + 8 + jit('m', 20)) * 10) / 10)) };
        };
        const c = mk(v.cpuUsagePct); const mm = mk(v.memUsagePct);
        put(v.id, v.powerState === 'POWERED_ON'
          ? { cpuPct: c.avg, cpuMax: c.max, memPct: mm.avg, memMax: mm.max, samples: days <= 30 ? days * 12 : days, coverageDays: days }
          : null);
      }
    } else {
      const cfgs = loadVcenterConfig().vcenters;
      // vCenter 별로 묶어 로그인을 1회로 줄인다(VM 1대당 로그인 금지 — 이 엔드포인트의 존재 이유).
      const groups = new Map();
      for (const v of need) {
        if (!groups.has(v.vcenterId)) groups.set(v.vcenterId, []);
        groups.get(v.vcenterId).push(v);
      }
      const end = now;
      const start = now - days * 86_400_000;
      const gate = createVcAuthGate();   // v2.733(C3-01): 정지면 로그인 0 · 거부는 주 폴러와 같은 기록에
      await eachLimited([...groups.entries()], 4, async ([vcId, list]) => {
        const vc = cfgs.find((x) => x.id === vcId);
        if (!vc) { for (const v of list) put(v.id, null); return; }
        // vm.id = `${vc.id}:${moref}` 이고 vc.id 자체에 콜론이 있을 수 있다 → split 대신 길이로 자른다
        // (dsBrowse.js·spark 와 같은 패턴. split 이면 moref 가 깨져 그 vCenter 전체가 조용히 빈다).
        const refOf = (v) => v.id.slice(String(v.vcenterId || '').length + 1);
        const r = await gate.run(vc, () => fetchVmsUsageBatch(vc, list.map(refOf), interval, { start, end }));
        if (r.stopped || r.skip || r.moved) { for (const v of list) usage[v.id] = null; return; } // 캐시하지 않는다(위 주석) · v2.744(VC-04) 건너뛴 vCenter 도 · 도는 사이 고친 접속처의 옛 사본이 거부된 것도(다음 요청은 새 접속처로 묻는다)
        if (r.error) { for (const v of list) put(v.id, null); return; } // 이 vCenter 만 실패(권한·사이트 위임 수집 등) — 트리는 계속 그린다
        for (const v of list) put(v.id, r.value.usage.get(refOf(v)) || null);
      });
      authStopped = gate.stopped();
      skippedVcenters = gate.skippedVcenters();
    }
  }
  if (usageCache.size > 8000) {
    for (const [k, e] of usageCache) if (now - e.at > USAGE_TTL_MS) usageCache.delete(k);
  }
  res.json({ ...base, truncated, synthesized: snap.source === 'mock', source: snap.source || '', usage, authStopped, skippedVcenters });
});

/**
 * 클러스터·폴더 선택 목록(v2.491) — GET /tools/groups?vcenterId=
 *
 * 특수 기능 헤더의 콤보 박스가 **실재하는 값만** 고르게 하기 위한 목록(자유 입력 금지 → 오타로
 * '결과 0건' 이 나오는 사고를 막는다). scope 를 먼저 적용하므로 범위 제한 계정은 자기 vCenter 의
 * 클러스터·폴더만 본다. 폴더는 SOAP 수집 경로에서만 채워지므로 REST 수집 vCenter 는 빈 배열이 정상.
 */
api.get('/tools/groups', requirePerm('tools'), (req, res) => memoJson(req, res, 'tools-groups', (snap) => {
  const vcId = req.query.vcenterId;
  return { scope: vcId || 'all', ...inventoryGroups(scopeSlice(snap, req.user, vcId)) };
}, { ttlMs: 30_000, extraKey: scopeKey(req.user, store.get()) }));

/**
 * 전원 꺼진 VM 의 '꺼진 지 N일'(v2.483) — GET /tools/waste/off-since?vcenterId=
 * /tools/waste 와 같은 scope 규칙. 출처(이벤트/추적/first_seen)·정확도는 tools/powerOff.js 참조.
 * 비동기(DB 조회)라 memoJson 동기 콜백인 /tools/waste 에 합치지 않고 별도 엔드포인트 — 화면이 목록을
 * 먼저 그리고 이 값을 뒤이어 채운다.
 */
api.get('/tools/waste/off-since', requirePerm('tools'), async (req, res) => {
  const vcId = req.query.vcenterId ? String(req.query.vcenterId) : '';
  const snap = store.get();
  // v3.21.0: ?summary=1 — 법인별 꺼진 지 구간 + 오래 꺼진 순 상위 N(VM 분석 화면의 둘째 단계). 클러스터 · 폴더는 보지 않는다(/tools/waste?summary=1 과 같은 대상).
  const summary = isSummaryQuery(req.query);
  const off = (summary ? scopeSlice(snap, req.user, vcId).vms : filterVmsByGroup(scopeSlice(snap, req.user, vcId).vms, normGroupQuery(req.query)))
    .filter((v) => !v.template && v.powerState !== 'POWERED_ON');
  try {
    const r = await poweredOffSinceFor(off.map((v) => ({ id: v.id, name: v.name, vcenterId: v.vcenterId })));
    if (summary) {
      const m = offSinceByVc(off.map((v) => ({ id: v.id, name: v.name, vcenterId: v.vcenterId, storageGB: numOrNull(v.storageGB) })), r.rows, SUMMARY_TOP_N);
      const rows = [...m.entries()].map(([vcenterId, e]) => ({ vcenterId, poweredOff: Object.values(e.buckets).reduce((a, b) => a + b, 0), buckets: e.buckets, top: { oldest: e.oldest } }))
        .sort((a, b) => String(a.vcenterId).localeCompare(String(b.vcenterId)));
      return res.json({ summary: true, tool: 'waste/off-since', scope: vcId || 'all', generatedAt: Date.now(), ageEdges: [...OFF_AGE_EDGES], topN: SUMMARY_TOP_N, sources: r.sources, rows });
    }
    res.json({ scope: vcId || 'all', generatedAt: Date.now(), ...r });
  } catch (e) {
    res.status(500).json({ ok: false, reason: `꺼진 시각 조회 실패: ${e.message}` });
  }
});

/**
 * 낭비 리소스 엑셀 내보내기(v2.497) — GET /tools/waste/export?vcenterId=&cluster=&folder=&days=30&full=0
 *   → application/zip = waste-<scope>-<stamp>.xlsx + reports/<vm>.html
 *
 * 사용자 요구: "vCenter 별 전체 현황을 엑셀로 — 이 표를 그대로, 근거/리포트 파일을 엑셀에서 클릭해 볼 수 있게
 * 첨부파일로". xlsx 는 화면 하위 탭과 같은 6시트(tools/wasteExport.js), CPU/메모리 과할당 VM 마다 자원 축소
 * 근거 리포트(HTML, tools/rightsizeHtml.js)를 ZIP 안 reports/ 에 넣고 시트의 '근거 리포트' 셀이 상대 링크로
 * 가리킨다. 리포트 형식이 HTML 인 이유: 서버에 PDF 엔진이 없고(웹 jsPDF 전용) 에어갭 패키지에 의존성을
 * 추가하지 않기 위해서(브라우저 인쇄 → PDF 가능).
 *
 * 부하 설계(28 vCenter · RTT 800ms 초과 사이트):
 *  - 리포트 계열은 vCenter 당 로그인 1회 + 8 VM 청크당 QueryPerf 1회(fetchVmsRightsizeBatch), vCenter 동시 4.
 *  - 5분 rightsizeCache 공유 — 모달에서 이미 본 VM 은 왕복 0, 내보내기 뒤 모달을 열면 즉시.
 *  - 리포트 상한 WASTE_EXPORT_MAX_REPORTS(기본 200) — 넘는 VM 은 '리포트 생략(상한)' 으로 정직 표기.
 *  - 서버 전체 동시 1건(acquireExport('waste.export')) — 반복 클릭으로 vCenter/포탈 CPU 가 몰리지 않게(폴러 재진입 가드와
 *    같은 원칙). 진행 중이면 409 export_busy.
 *  - HTML 생성 10건마다·xlsx 200행마다 setImmediate 양보.
 * scope: /tools/waste 와 동일(scopeSlice → cluster/folder). 리포트 대상도 그 결과에서만 나온다.
 * full=1: 상위 N 절단 없이 전량(전원 꺼짐 300·그 외 50 → 전부). 리포트 상한은 그대로 적용된다.
 */
// v2.575 IMP: 동시 1건 가드 구현은 `util/exportBusy.js` 하나다(`/tools/ipam.xlsx` 가 이 20줄을
// 갖고 있지 않아 실제로 프로세스를 죽이는 취약점이 됐다 — 복사하지 말고 코어를 쓴다).
const WASTE_EXPORT_MAX_REPORTS = Math.max(1, Math.min(1000, Number(process.env.WASTE_EXPORT_MAX_REPORTS) || 200));
const WASTE_EXPORT_CHUNK = Math.max(1, Math.min(50, Number(process.env.WASTE_EXPORT_CHUNK) || 8));
api.get('/tools/waste/export', csvPerm, requirePerm('tools'), async (req, res) => {
  res.locals.perfExpectSlow = true; // v2.498: vCenter 성능 조회를 동반해 수십 초가 정상인 내보내기
  // 진행자 계정명은 **본인일 때만** 밝힌다(v2.500 감사 L-2) — 판정·문구는 acquireExport 가 갖는다.
  const lock = acquireExport('waste.export', req);
  if (!lock.ok) return res.status(lock.status).json(lock.body);
  const t0 = Date.now();
  try {
    const vcId = req.query.vcenterId ? String(req.query.vcenterId) : '';
    const days = normDays(req.query.days);
    const full = ['1', 'true', 'yes'].includes(String(req.query.full || '').toLowerCase());
    const snap = store.get();
    const scoped = scopeSlice(snap, req.user, vcId);
    const group = normGroupQuery(req.query);
    const vms = filterVmsByGroup(scoped.vms, group).filter((v) => !v.template);
    const waste = wasteReport(scoped, vms, full ? { topOff: Infinity, topOther: Infinity } : {});
    // 화면의 VM 이름 검색(q)을 그대로 반영한다 — 사용자 요구가 '이 표를 그대로' 이므로, 검색 중이면
    // 화면에 보이는 행만 나간다. KPI·vCenter 별 현황은 화면과 같이 **전체 기준**을 유지하고(카드 수치와
    // 표가 어긋나지 않게) 필터 사실은 요약 시트에 적는다. 리포트 대상도 필터 후 목록에서만 고른다.
    const q = String(req.query.q || '').trim().slice(0, 100);   // v2.500(감사 L-6): 감사로그·시트 문구 팽창 방지
    if (q) {
      const lower = q.toLowerCase();
      const byName = (rows) => (rows || []).filter((r) => (r.name || '').toLowerCase().includes(lower));
      waste.poweredOff.vms = byName(waste.poweredOff.vms);
      waste.snapshots.vms = byName(waste.snapshots.vms);
      waste.noTools.vms = byName(waste.noTools.vms);
      waste.overAllocated.cpuTop = byName(waste.overAllocated.cpuTop);
      waste.overAllocated.memTop = byName(waste.overAllocated.memTop);
    }
    // '꺼진 지' — 실패해도 내보내기는 계속(시트 주석에 사유).
    let offSince = null;
    try {
      const off = vms.filter((v) => v.powerState !== 'POWERED_ON');
      offSince = await poweredOffSinceFor(off.map((v) => ({ id: v.id, name: v.name, vcenterId: v.vcenterId })));
    } catch (e) { offSince = { rows: [], error: e.message }; }
    // 근거 리포트(CPU ∪ 메모리 과할당 VM, id 중복 제거).
    const targets = reportTargets(waste);
    const capped = targets.slice(0, WASTE_EXPORT_MAX_REPORTS);
    const reports = new Map();
    for (const v of targets.slice(WASTE_EXPORT_MAX_REPORTS)) reports.set(v.id, { skipped: `상한 ${WASTE_EXPORT_MAX_REPORTS}대` });
    const results = await withJob('waste.export.perf', () => rightsizeReportsFor(snap, capped, days));
    const files = []; let failed = 0; let n = 0;
    // v2.744(회귀 검토 GF-R1): 이 포탈이 로그인하지 않은 vCenter(직접 수집 대상 아님·인증 정지)의 VM 은 '조회 실패' 로 세지 않는다 —
    //   시트에는 사유를, 요약에는 개수를 나눠 적는다(notQueried 표지는 시트 '근거 리포트' 칸 문구를 '상한' 생략과 가르는 데 쓴다 — tools/wasteExport.js reportCells).
    const notQueried = { skip: 0, authStopped: 0, moved: 0 };
    for (const v of capped) {
      const r = results.get(v.id);
      if (r?.notQueried) {
        reports.set(v.id, { skipped: r.notQueried, notQueried: true });
        if (r.authStopped) notQueried.authStopped++; else if (r.moved) notQueried.moved++; else notQueried.skip++;
        continue;
      }
      if (!r || r.error) { reports.set(v.id, { error: r?.error || '알 수 없음' }); failed++; continue; }
      const file = reportFileName(v);
      files.push({ name: file, data: withJobSync('waste.export.html', () => renderRightsizeHtml({ report: r.report, vm: r.report.vm || v, days, generatedAt: t0 })) });
      reports.set(v.id, { file, verdict: r.report.verdict });
      // 양보 간격 3건 — v2.498 계측 실측(mock 전체 범위)에서 10건 간격은 루프를 한 번에 ~830ms
      // 막았다(리포트 1건이 SVG 3개 × 360점). 간격을 줄여 한 덩어리를 수십 ms 로 쪼갠다.
      if ((++n % 3) === 0) await yieldTurn();
    }
    const nqTotal = notQueried.skip + notQueried.authStopped + notQueried.moved;
    const nqNote = nqTotal ? ` · 조회하지 않음 ${nqTotal}건(${[notQueried.skip ? `직접 수집 대상 아님 ${notQueried.skip}` : '', notQueried.authStopped ? `인증 정지 ${notQueried.authStopped}` : '', notQueried.moved ? `주소를 방금 고침 ${notQueried.moved}` : ''].filter(Boolean).join(' · ')})` : '';
    const reportNote = `리포트 ${files.length}건 생성${failed ? ` · vCenter 조회 실패 ${failed}건` : ''}${nqNote}${targets.length > capped.length ? ` · 상한 초과로 생략 ${targets.length - capped.length}건(WASTE_EXPORT_MAX_REPORTS=${WASTE_EXPORT_MAX_REPORTS})` : ''}${snap.source === 'mock' ? ' · 데모(mock) 합성 데이터' : ''}`;
    const sheets = buildWasteSheets({ waste, offSince, reports, scopeLabel: vcId || 'all', cluster: group.cluster, folder: group.folder, days, full, generatedAt: t0, reportNote, nameFilter: q });
    const wb = await sheetsToWorkbook(sheets);
    // xlsx 직렬화는 쪼갤 수 없는 동기 구간이다(exceljs) — 작업 이름을 달아 루프 정체가 관측되면 설정 › 서버 성능 측정의 hang 기록에서
    // 원인이 바로 보이게 한다. ⚠ 정직 기록: full=1 의 큰 워크북에서는 이 구간이 수백 ms 멈춘다(워커로 옮기는 것은 남은 일 — ipam/excelWorker.js 패턴).
    const xlsx = await withJob('waste.export.xlsx', async () => Buffer.from(await wb.xlsx.writeBuffer()));
    const zipName = exportZipName({ scope: vcId || 'all', cluster: group.cluster, folder: group.folder, at: t0 });
    // v2.742(감사 LEFT-05·DB-05): zip 압축은 항목마다 deflateRawSync 를 양보 없이 불러 메인 스레드를 멈췄다(리포트 200건 0.19초 · 상한 1000건
    //   0.88초). 비동기판(zlib.deflateRaw — 스레드 풀)으로 바꿨다 — 결과 바이트는 같다(테스트 대조). 동시 1건 가드(acquireExport)는 그대로다.
    const zip = await withJob('waste.export.zip', () => zipManyAsync([{ name: zipName.replace(/\.zip$/, '.xlsx'), data: xlsx }, ...files]));
    logAudit({ user: req.user?.username, action: '낭비 리소스 엑셀 내보내기', target: vcId || 'all',
      detail: `days=${days} full=${full} cluster=${group.cluster || ''} folder=${group.folder || ''} q=${q} reports=${files.length} failed=${failed} notQueried=${nqTotal} skipped=${targets.length - capped.length} bytes=${zip.length} ms=${Date.now() - t0}`, ip: req.ip || '' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(zip);
  } catch (e) {
    console.error('[waste-export] 실패:', e);
    if (!res.headersSent) res.status(500).json({ ok: false, reason: `내보내기 실패: ${e.message}` });
  } finally {
    lock.release();
  }
});

/**
 * 여러 VM 의 자원 축소 근거 리포트를 만든다(v2.497, 엑셀 내보내기용). /tools/rightsize 단건과 같은 판정·캐시.
 * 반환 Map&lt;vmId, { report } | { error }&gt;. vCenter 별로 묶어 배치 조회(동시 4), 한 vCenter 실패는 그 VM 들만 error.
 */
async function rightsizeReportsFor(snap, targets, days) {
  const out = new Map();
  const interval = days <= 7 ? 'week' : days <= 30 ? 'month' : 'year';
  const end = Date.now(); const start = end - days * 86_400_000;
  const hostMhz = new Map();
  for (const h of snap.hosts || []) {
    const cores = Number(h.cpuCores) || 0; const total = Number(h.cpuTotalMhz) || 0;
    if (cores > 0 && total > 0) hostMhz.set(`${h.vcenterId}|${h.name}`, total / cores);
  }
  const mhzOf = (vm) => hostMhz.get(`${vm.vcenterId}|${vm.host}`) ?? null;
  const vmById = new Map((snap.vms || []).map((v) => [v.id, v]));
  const analyze = (vm, fetched) => {
    const report = analyzeRightsize({
      vm, hostMhzPerCore: mhzOf(vm), intervalSec: fetched.intervalSec, days, series: fetched.series,
      missing: fetched.missing, empty: fetched.empty, noData: fetched.noData, policy: rightsizePolicy(), now: end, realtime: fetched.realtime || null, levels: fetched.levels || null,
    });
    return { ...report, series: fetched.series, realtime: fetched.realtime || null, synthesized: !!fetched.synthesized };
  };
  const remember = (vm, rep) => {
    rightsizeCache.set(`${vm.id}|${days}`, { at: Date.now(), report: rep });
    if (rightsizeCache.size > 2000) for (const [k, e] of rightsizeCache) if (Date.now() - e.at > RIGHTSIZE_TTL_MS) rightsizeCache.delete(k);
  };
  const byVc = new Map();
  let localN = 0;
  for (const t of targets) {
    const vm = vmById.get(t.id);
    if (!vm) { out.set(t.id, { error: 'VM 을 스냅샷에서 찾을 수 없습니다' }); continue; }
    const hit = rightsizeCache.get(`${vm.id}|${days}`);
    if (hit && end - hit.at < RIGHTSIZE_TTL_MS) { out.set(vm.id, { report: { ...hit.report, cached: true } }); continue; }
    if (snap.source === 'mock') {
      const rep = analyze(vm, mockRightsizeSeries(vm, days, interval, mhzOf(vm), start));
      remember(vm, rep); out.set(vm.id, { report: rep });
      // 데모(mock)는 8계열 × 360표본을 VM 마다 **합성**하므로 이 루프가 순수 동기 CPU 다 —
      // v2.498 계측에서 100 VM 전량 내보내기가 이벤트 루프를 한 번에 ~800ms 막는 것을 관측했다.
      // 5건마다 양보해 덩어리를 수십 ms 로 쪼갠다(운영 경로는 vCenter 왕복 사이에 자연히 양보된다).
      if ((++localN % 5) === 0) await yieldTurn();
      continue;
    }
    if (!byVc.has(vm.vcenterId)) byVc.set(vm.vcenterId, []);
    byVc.get(vm.vcenterId).push(vm);
  }
  if (!byVc.size) return out;
  const cfg = loadVcenterConfig().vcenters || [];
  const morefOf = (vm) => vm.id.slice(String(vm.vcenterId || '').length + 1); // vc.id 에 콜론이 있을 수 있어 split 금지
  // v2.744(회귀 검토 GF-R1 — VC-04 형제 경로 누락): 이 배치는 vCenter 마다 바로 fetchVmsRightsizeBatch 를 불러, 단건 /tools/rightsize 가
  //   409 로 막는 vCenter(점검중·엣지 위임·비활성)와 인증 정지 vCenter 에 내보내기마다 로그인했다(재현: 가짜 vCenter 로그인 1회씩).
  //   같은 파일의 다른 주문형 경로와 같은 문(createVcAuthGate — 직접 수집 대상 판정 → 인증 정지 → 첫 시도 결과)을 지난다.
  //   거부는 문이 noteVcAuthFailure 로 주 폴러와 같은 기록에 올린다. 조회하지 않은 VM 은 '조회 실패' 가 아니라 notQueried(사유)다.
  const gate = createVcAuthGate();
  await eachLimited([...byVc.entries()], 4, async ([vcenterId, list]) => {
    const vc = cfg.find((x) => x.id === vcenterId);
    if (!vc) { for (const vm of list) out.set(vm.id, { error: 'vCenter 설정을 찾을 수 없습니다' }); return; }
    const r = await gate.run(vc, () => fetchVmsRightsizeBatch(vc, list.map(morefOf), interval, { start, end, chunkSize: WASTE_EXPORT_CHUNK }));
    if (r.skipped) {
      const why = r.skip ? { notQueried: r.skip.reason, skipReason: r.skip.skipReason } : r.moved ? { notQueried: r.error.message, moved: true } : { notQueried: r.stopped.reason, authStopped: true };
      for (const vm of list) out.set(vm.id, why);
      return;
    }
    if (r.error) {
      // 자격증명 거부면 문이 기록에 올렸다(r.stopped) — 그 문장을 쓴다(원문 그대로). 그 밖은 예전 문구.
      const msg = r.stopped ? r.stopped.reason : `vCenter 성능 조회 실패: ${r.error?.message || r.error}`;
      for (const vm of list) out.set(vm.id, { error: msg });
      return;
    }
    try {
      const m = r.value;
      let n = 0;
      for (const vm of list) {
        const fetched = m.get(morefOf(vm));
        if (!fetched) { out.set(vm.id, { error: 'vCenter 가 이 VM 의 계열을 돌려주지 않았습니다' }); continue; }
        const rep = analyze(vm, fetched); remember(vm, rep); out.set(vm.id, { report: rep });
        // 판정(analyzeRightsize)은 8계열 × 수백 표본을 순회하는 동기 계산이다 — 한 vCenter 에
        // VM 이 많으면 이 루프가 연속 동기 구간이 되므로 8건마다 양보한다(값은 이미 받아 뒀다).
        if ((++n % 8) === 0) await yieldTurn();
      }
    } catch (e) {
      for (const vm of list) out.set(vm.id, { error: `vCenter 성능 조회 실패: ${e.message}` });
    }
  });
  return out;
}

/** 데모(mock)용 합성 리포트 계열 — 현재 사용률 주변의 시계열(synthesized 로 표기). 벌룬/스왑은 0. */
function mockRightsizeSeries(vm, days, interval, hostMhzPerCore, start) {
  const n = Math.floor((days * 86_400) / (interval === 'week' ? 1800 : interval === 'month' ? 7200 : 86_400));
  const step = (days * 86_400_000) / n;
  const mk = (base, amp) => Array.from({ length: n }, (_, i) => ({ t: new Date(start + i * step).toISOString(), v: Math.max(0, Math.round((base + Math.sin(i / 7) * amp + Math.cos(i / 13) * amp * 0.5) * 10) / 10) }));
  const mhz = hostMhzPerCore || 2400; const allocMhz = (vm.cpuCount || 1) * mhz;
  return { intervalSec: interval === 'week' ? 1800 : interval === 'month' ? 7200 : 86_400, missing: [], empty: [], noData: [], series: {
    cpuUsageMhz: mk(allocMhz * ((vm.cpuUsagePct || 5) / 100), allocMhz * 0.03),
    cpuUsagePct: mk(vm.cpuUsagePct || 5, 3), cpuReadyMs: mk(60, 30),
    memActiveMB: mk((vm.memMB || 4096) * ((vm.memUsagePct || 5) / 100), (vm.memMB || 4096) * 0.02),
    memConsumedMB: mk((vm.memMB || 4096) * (((vm.memUsagePct || 5) + 15) / 100), (vm.memMB || 4096) * 0.02),
    memBalloonMB: mk(0, 0), memSwappedMB: mk(0, 0), memUsagePct: mk(vm.memUsagePct || 5, 2),
  }, synthesized: true };
}

// v2.484 전원 꺼짐 점검 설정/상태(조회는 tools 권한, 변경·수동 점검은 admin — 게스트 디스크 설정과 같은 경계).
api.get('/tools/waste/off-check', requirePerm('tools'), (req, res) => {
  // v2.583(감사 검증 지적 — v2.574 SEC-05 형제 누락): lastResult 의 vcenters·offVms·newStreaks·cleared 는
  //   전 법인 합계다. 범위 계정에는 시각·소요만 남긴다(scopePollerStatus).
  const allowed = scopedVcenterIds(req.user, store.get());
  res.json({ ok: true, ...scopePollerStatus(powerOffPollerStatus(), allowed), limits: POWEROFF_LIMITS, ...unreadMark(powerOffWriteRefusal()) });   // 112회차: 못 읽은 동안 settings 는 기본값 — 화면이 저장을 잠근다
});
api.put('/tools/waste/off-check/settings', requireRole('admin'), (req, res) => {
  // v2.607 AUTHZ2607-05: 이 설정은 전부 전 법인 공용(사용 여부·주기) — 범위 계정의 값은 적용하지 않고 밝힌다.
  const allowed = writeMergeScope(req);   // 전체 점검 7회차: 쓰기 범위가 제한된 계정도 '범위 계정'
  { const no = powerOffWriteRefusal(); if (no) return res.status(503).json(no); }   // 107회차: 설정 파일 읽기 오류 중에는 저장하지 않는다(사유를 화면까지)
  const kg = keepScopedFields(req.body || {}, loadPowerOffSettings(), allowed, []);
  const next = allowed ? loadPowerOffSettings() : savePowerOffSettings(kg.patch);
  if (!allowed) logAudit({ user: req.user?.username, action: '전원 꺼짐 점검 설정 변경', detail: `enabled=${next.enabled} interval=${next.intervalHours}h`, ip: req.ip || '' });
  res.json({ ok: true, settings: next, ...ignoredGlobalFields(kg.ignoredGlobal) });
});
api.post('/tools/waste/off-check/run', requireRole('admin'), async (req, res) => {
  if (denyScopedRun(req, res, '전원 꺼짐 수동 점검')) return;
  logAudit({ user: req.user?.username, action: '전원 꺼짐 수동 점검', ip: req.ip || '' });
  res.json(await runPowerOffCheckNow('manual'));
});

/**
 * 할당 vs 실사용 트렌드(v2.374) — '주기적 실사용률을 보고 할당량을 조절' 하기 위한 시계열.
 * 샘플러(기본 1분)가 적재한 vCenter별/전체 집계를 시간당 이상 버킷으로 집계해 돌려준다.
 * metrics db.history 는 60분 정배수 버킷이면 samples_hourly 롤업을 자동으로 써서 원본
 * 풀스캔을 피한다(이벤트 루프 보호 — ARCH-HEAVY-JOB-ISOLATION 참조).
 *
 * query: vcenterId(생략=전체 합계) · days(1~1830, 기본 30) · bucket(hour|day|week, 기본 auto)
 * 응답 points: { ts, cpuAllocGHz, cpuUsedGHz, cpuUsedPct, memAllocGB, memUsedGB, memUsedPct }
 *   — 사용률·절감 가능(%)은 할당/사용에서 파생 계산한다(중복 저장하지 않음).
 */
api.get('/tools/waste/history', requirePerm('tools'), async (req, res) => {
  const vcId = String(req.query.vcenterId || '');
  const days = Math.max(1, Math.min(1830, Number(req.query.days) || 30));
  // scope: 특정 vCenter 요청은 소유 검사, 전체('')는 범위 제한 계정에 주지 않는다
  // (전체 합계는 범위 밖 vCenter 를 포함하므로 — '귀속 없는 데이터 미노출' 불변조건).
  const allowed = scopedVcenterIds(req.user, store.get());
  if (allowed) {
    if (!vcId) return res.status(403).json({ ok: false, reason: '전체 합계 트렌드는 전체 범위 계정만 조회할 수 있습니다. vCenter 를 선택하세요.' });
    if (!allowed.has(vcId)) return res.json({ vcenterId: vcId, days, bucketMs: 0, points: [] }); // 존재 은닉
  }
  // vcId 실재 검증(전체 범위 계정 포함) — getVmperfDb 는 없는 파일을 **생성**하므로,
  // 임의 문자열을 바꿔가며 호출하면 vmperf/ 에 DB 파일이 무한 생성된다(inode·디스크 고갈).
  // /vcenters/:id/usage-history 는 이미 실재 검사를 한다 — 이 라우트만 빠져 있었다.
  if (vcId && !(store.get().vcenters || []).some((v) => v.id === vcId)) {
    return res.json({ vcenterId: vcId, days, bucketMs: 0, points: [] });
  }
  const since = Date.now() - days * 86_400_000;
  const BUCKET = { hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000 };
  // 153회차: 자기 키만 — `BUCKET['constructor']` 는 상속된 함수라 참이었다(위 ownBucketMs 머리말).
  const bucketMs = ownBucketMs(BUCKET, req.query.bucket)
    || (days <= 3 ? 3_600_000 : days <= 60 ? 6 * 3_600_000 : days <= 400 ? 86_400_000 : 7 * 86_400_000);
  const limit = bucketMs <= 3_600_000 ? 3000 : 1500;
  let points = [];
  let meta = null;
  try {
    // v2.376: 이 계열은 **vCenter 별 독립 DB**(metrics/vmperfDb.js)에 있다. 요청한 vCenter 의
    // DB 하나만 열어 조회하므로 28개 순회가 없다(전체 합계는 '' → _all.db).
    const [ca, cu, ma, mu] = await Promise.all(
      VMPERF_METRICS.map((m) => vmperfHistory(vcId, m, since, bucketMs, limit)),
    );
    // ts 기준으로 4계열을 합친다(같은 버킷 경계라 ts 가 일치한다).
    const byTs = new Map();
    const put = (arr, field) => { for (const p of arr || []) { let e = byTs.get(p.ts); if (!e) { e = { ts: p.ts }; byTs.set(p.ts, e); } e[field] = p.avg; } };
    put(ca, 'cpuAllocMhz'); put(cu, 'cpuUsedMhz'); put(ma, 'memAllocMB'); put(mu, 'memUsedMB');
    const r1 = (x) => (x == null ? null : Number(x.toFixed(1)));
    const pct = (u, a) => (a > 0 && u != null ? Math.round((u / a) * 100) : null);
    points = [...byTs.values()].sort((a, b) => a.ts - b.ts).map((e) => ({
      ts: e.ts,
      cpuAllocGHz: r1(e.cpuAllocMhz == null ? null : e.cpuAllocMhz / 1000),
      cpuUsedGHz: r1(e.cpuUsedMhz == null ? null : e.cpuUsedMhz / 1000),
      cpuUsedPct: pct(e.cpuUsedMhz, e.cpuAllocMhz),
      memAllocGB: r1(e.memAllocMB == null ? null : e.memAllocMB / 1024),
      memUsedGB: r1(e.memUsedMB == null ? null : e.memUsedMB / 1024),
      memUsedPct: pct(e.memUsedMB, e.memAllocMB),
    }));
    const m = await vmperfMeta(vcId, 'vm_cpu_alloc_mhz');
    meta = { firstTs: m.firstTs, lastTs: m.lastTs };
  } catch (e) { console.warn('[toolsCapacity] 시계열 조회 실패 — 빈 배열로 응답(감사 B8):', e?.message); points = []; }
  // v2.578: 조용한 절단 금지(CLAUDE.md v2.509). `bucket=hour` 를 손으로 지정하면 365일 × 1시간 =
  // 8,760점 > limit 3,000 이라 `ORDER BY b DESC LIMIT` 이 **최근 ≈125일만** 남긴다. 예전에는 그
  // 사실을 아무 데서도 말하지 않아 화면이 '365일을 봤다' 는 거짓을 말했다.
  const truncated = points.length >= limit;
  const coveredDays = truncated && points.length > 1
    ? Math.max(1, Math.round((points[points.length - 1].ts - points[0].ts) / 86_400_000))
    : null;
  // collectedSince 는 prune 된 MIN(ts) 다 — 보존일을 함께 줘야 화면이 단정하지 않는다(D1).
  res.json({
    vcenterId: vcId || 'all', days, bucketMs,
    collectedSince: meta?.firstTs ?? null, retentionDays: loadVmperfSettings().retentionDays,
    truncated, coveredDays, limit, points,
    sampler: allowed ? null : samplerWithheldOf(metricsSamplerStatus()?.lastRun),
  });
});


/**
 * vCenter 사용량/할당량 추이(v2.377) — Platform › vCenter 상세의 '📈 추이' 탭·상단 미니차트.
 *
 * 기간 프리셋 9종(1h/6h/12h/24h/7d/30d/60d/120d/365d)에 맞춰 버킷을 자동으로 고른다:
 *  - 24시간 이하는 원본(분 단위 샘플)에서 5~30분 버킷 — '오늘 무슨 일이 있었나'를 본다.
 *  - 7일 이상은 60분 정배수 버킷 → vmperfDb 가 **시간당 롤업(samples_hourly)** 을 자동 사용해
 *    원본 풀스캔을 피한다(365일 × 분 단위 원본을 훑으면 이벤트 루프가 멈춘다).
 *
 * 계열: cpu(사용/할당 GHz) · mem(사용/할당 GB) · disk(사용/용량 GB, v2.377 신규 집계).
 * 사용률(%)은 저장하지 않고 사용/할당에서 파생 계산한다(중복 저장 금지).
 *
 * ⚠ 데이터는 수집이 시작된 시점부터만 있다(vm_* 는 v2.374, disk 는 v2.377). 그 이전 구간은
 *   결측이며 응답 collectedSince 로 알려 프론트가 '언제부터 쌓였는지' 표기한다.
 */
const USAGE_RANGES = {
  '1h': { ms: 3_600_000, bucket: 5 * 60_000 },
  '6h': { ms: 6 * 3_600_000, bucket: 10 * 60_000 },
  '12h': { ms: 12 * 3_600_000, bucket: 15 * 60_000 },
  '24h': { ms: 24 * 3_600_000, bucket: 30 * 60_000 },
  '7d': { ms: 7 * 86_400_000, bucket: 3_600_000 },
  '30d': { ms: 30 * 86_400_000, bucket: 6 * 3_600_000 },
  '60d': { ms: 60 * 86_400_000, bucket: 12 * 3_600_000 },
  '120d': { ms: 120 * 86_400_000, bucket: 86_400_000 },
  '365d': { ms: 365 * 86_400_000, bucket: 86_400_000 },
};

// v2.733(C3-01): 호스트·클러스터 범위(scope=host|cluster)는 vCenter 에 로그인해 **호스트별 성능**을 빌려온다 — 형제
//   `/hosts/:id/metrics`(vmMetrics.js)와 같은 `inv.hosts` 게이트다. 범위 없는 vCenter 전체 추이는 저장 시계열(로그인 없음)이고
//   `/vcenters`·`/overview` 와 같은 대시보드 수준 집계라 예전처럼 둔다(Platform 탭은 dashboard 권한이다).
//   미들웨어로 걸지 않고 핸들러 맨 앞에서 같은 게이트 함수를 부른다 — 조건부 게이트라 라우트 인자에 두면 문서 생성기가 뜻을 모른다.
const usageHostPerm = requirePerm('inv.hosts');

api.get('/vcenters/:id/usage-history', async (req, res) => {
  if (/^(host|cluster):/.test(String(req.query.scope || '').trim())) {
    let permOk = false;
    usageHostPerm(req, res, () => { permOk = true; });
    if (!permOk) return;   // 403 은 게이트가 이미 보냈다(requiredPerm 포함)
  }
  const vcId = String(req.params.id || '');
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  // scope: 범위 밖 vCenter 는 404(존재 은닉 — 단건 라우트 불변조건).
  if (allowed && !allowed.has(vcId)) return res.status(404).json({ ok: false, reason: 'not found' });
  if (!(snap.vcenters || []).some((v) => v.id === vcId)) return res.status(404).json({ ok: false, reason: 'not found' });

  const rangeKey = Object.hasOwn(USAGE_RANGES, req.query.range) ? req.query.range : '24h';   // 153회차: 자기 키만(상속 키 'constructor' 는 모르는 값 → 기본 24h)
  const { ms, bucket: bucketMs } = USAGE_RANGES[rangeKey];
  const since = Date.now() - ms;
  // 점 수 상한 — 버킷이 작은 구간(1h/5분=12점)엔 여유가 크고, 365일/1일=365점도 안전하다.
  const limit = 2000;

  // ── v2.494: scope=host:<hostId> | cluster:<이름> — 호스트·클러스터 단위 추이 ────────────────
  // 우리 DB 에는 vCenter 단위 합계만 있다(sampler 가 per-호스트 계열을 만들지 않는다). 그래서 이
  // 두 범위는 vCenter 성능 롤업을 **요청 시** 빌려온다(fetchHostsPerfSeries — 로그인 1회 + 청크당
  // QueryPerf 1회). 디스크는 호스트 성능 카운터에 대응하는 값이 없어 null 로 두고 화면이 '해당 없음'
  // 을 표시한다(0 으로 채우지 않는다). 클러스터는 호스트별 계열의 타임스탬프별 평균(결측 제외).
  const scopeRaw = String(req.query.scope || '').trim();
  const scopeM = /^(host|cluster):(.+)$/.exec(scopeRaw);
  if (scopeM) {
    const [, kind, key] = scopeM;
    const vcHosts = (snap.hosts || []).filter((h) => h.vcenterId === vcId);
    let targets = kind === 'host'
      ? vcHosts.filter((h) => h.id === key)
      : vcHosts.filter((h) => (h.cluster || 'standalone') === key).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    // 범위 밖·없는 대상은 404(존재 은닉 — 단건 라우트 불변조건). vCenter scope 는 위에서 이미 검사했다.
    if (!targets.length) return res.status(404).json({ ok: false, reason: 'not found' });
    const totalHosts = targets.length;
    // 클러스터 호스트 상한 — 89대 클러스터 × 24h(5분 롤업 288표본) 이면 표본 5만 개다. 상한을 넘으면
    // 이름순 앞 N 대의 평균이며 hostsOmitted 로 정직하게 알린다(조용히 잘라 '전체 평균' 처럼 보이지 않게).
    const MAX_HOSTS = Math.max(1, Math.min(200, Number(process.env.TREND_CLUSTER_MAX_HOSTS) || 40));
    if (targets.length > MAX_HOSTS) targets = targets.slice(0, MAX_HOSTS);
    const interval = intervalForRangeMs(ms);
    const intervalSec = PERF_INTERVALS[interval];
    if (snap.source === 'mock') {
      // 데모: 스냅샷 순간값 주변의 합성 곡선(실측 아님 — synthesized 표기).
      const n = Math.max(2, Math.min(288, Math.round(ms / (intervalSec * 1000))));
      const base = targets.reduce((a, h) => ({ c: a.c + (h.cpuUsagePct || 0), m: a.m + (h.memUsagePct || 0) }), { c: 0, m: 0 });
      const bc = base.c / targets.length; const bm = base.m / targets.length;
      const points = Array.from({ length: n }, (_, i) => {
        const ts = Date.now() - (n - 1 - i) * intervalSec * 1000;
        const w = Math.sin(i / 7) * 6 + Math.cos(i / 13) * 3;
        return { ts, cpuPct: Math.max(0, Math.min(100, Math.round(bc + w))), memPct: Math.max(0, Math.min(100, Math.round(bm + w / 2))), diskPct: null, cpuHosts: targets.length, memHosts: targets.length };
      });
      return res.json({ vcenterId: vcId, scope: scopeRaw, range: rangeKey, bucketMs: intervalSec * 1000, ranges: Object.keys(USAGE_RANGES), collectedSince: null, points, source: 'vcenter-perf', synthesized: true, hosts: targets.length, hostsTotal: totalHosts, hostsOmitted: totalHosts - targets.length, diskAvailable: false });
    }
    const vc = loadVcenterConfig().vcenters.find((x) => x.id === vcId);
    if (!vc) return res.json({ vcenterId: vcId, scope: scopeRaw, range: rangeKey, bucketMs: intervalSec * 1000, ranges: Object.keys(USAGE_RANGES), collectedSince: null, points: [], source: 'vcenter-perf', hosts: 0, hostsTotal: totalHosts, hostsOmitted: 0, diskAvailable: false, reason: 'vCenter 설정 없음(위임 수집 vCenter 는 중앙에서 성능 조회 불가)' });
    // v2.733(C3-01): 화면이 추이 탭·범위 선택마다 자동으로 부르는 경로다 — 주 폴러가 인증 실패로 멈춘 vCenter 에는 로그인하지 않는다.
    //   예전 실패 응답과 같은 모양(200 + 빈 점 + reason)에 `authStopped` 표지를 싣는다(0 으로 채우지 않는다 — 점이 없다).
    // v2.744(감사 VC-04): 비활성·점검중·엣지 위임 vCenter 에는 로그인하지 않는다(정지 판정보다 먼저) — 같은 모양 + skipReason.
    const skipNow = vcSkipOf(vc);
    if (skipNow) return res.json({ vcenterId: vcId, scope: scopeRaw, range: rangeKey, bucketMs: intervalSec * 1000, ranges: Object.keys(USAGE_RANGES), collectedSince: null, points: [], source: 'vcenter-perf', hosts: 0, hostsTotal: totalHosts, hostsOmitted: 0, diskAvailable: false, reason: skipNow.reason, skipReason: skipNow.skipReason });
    const stopNow = vcAuthStopOf(vc);
    if (stopNow) return res.json({ vcenterId: vcId, scope: scopeRaw, range: rangeKey, bucketMs: intervalSec * 1000, ranges: Object.keys(USAGE_RANGES), collectedSince: null, points: [], source: 'vcenter-perf', hosts: 0, hostsTotal: totalHosts, hostsOmitted: 0, diskAvailable: false, reason: stopNow.reason, authStopped: authStopView(stopNow) });
    try {
      const refOf = (h) => h.id.slice(String(h.vcenterId || '').length + 1); // vc.id 에 콜론이 있을 수 있어 split 금지
      const r = await fetchHostsPerfSeries(vc, targets.map(refOf), interval, { start: since, end: Date.now() });
      const cpu = r.cpuId ? averageByTimestamp(r.series, r.cpuId, 100) : [];
      const mem = r.memId ? averageByTimestamp(r.series, r.memId, 100) : [];
      const byTs = new Map();
      for (const p of cpu) { const e = byTs.get(p.ts) || { ts: p.ts }; e.cpuPct = p.avg; e.cpuHosts = p.n; byTs.set(p.ts, e); }
      for (const p of mem) { const e = byTs.get(p.ts) || { ts: p.ts }; e.memPct = p.avg; e.memHosts = p.n; byTs.set(p.ts, e); }
      const points = [...byTs.values()].sort((a, b) => a.ts - b.ts).map((e) => ({ diskPct: null, ...e }));
      return res.json({
        vcenterId: vcId, scope: scopeRaw, range: rangeKey, bucketMs: intervalSec * 1000, ranges: Object.keys(USAGE_RANGES),
        // v2.578 D4: 롤업 구간을 **초로** 함께 준다 — 화면이 'week' 같은 내부 이름이나 하드코딩한
        // 숫자가 아니라 서버가 아는 값으로 '30분 구간' 이라고 적을 수 있게(CLAUDE.md 규약).
        collectedSince: null, points, source: 'vcenter-perf', interval, intervalSec: PERF_INTERVALS[interval] ?? null,
        hosts: targets.length, hostsTotal: totalHosts,
        hostsOmitted: totalHosts - targets.length, diskAvailable: false,
        counters: { cpu: !!r.cpuId, mem: !!r.memId },
      });
    } catch (e) {
      // 조회 실패는 500 이 아니라 빈 점 + reason — 화면이 '데이터 없음' 과 '조회 실패' 를 구분해 안내한다.
      // v2.733(C3-01): 자격증명 거부면 주 폴러와 같은 기록에 올리고 표지를 싣는다(다음 조회부터 로그인하지 않는다).
      const stop = noteVcAuthFailure(vc, e);
      return res.json({ vcenterId: vcId, scope: scopeRaw, range: rangeKey, bucketMs: intervalSec * 1000, ranges: Object.keys(USAGE_RANGES), collectedSince: null, points: [], source: 'vcenter-perf', hosts: 0, hostsTotal: totalHosts, hostsOmitted: 0, diskAvailable: false, reason: stop ? stop.reason : `vCenter 성능 조회 실패: ${e?.message || e}`, ...(stop ? { authStopped: authStopView(stop) } : {}) });
    }
  }

  let points = [];
  let collectedSince = null;
  let maxPctUnstable = 0;   // 구간 안에서 할당이 바뀌어 '최대 사용률' 을 낼 수 없던 구간 수
  try {
    const metrics = [...VMPERF_METRICS, ...VMPERF_DISK_METRICS];
    const series = await Promise.all(metrics.map((m) => vmperfHistory(vcId, m, since, bucketMs, limit)));
    const byTs = new Map();
    metrics.forEach((m, i) => {
      for (const p of series[i] || []) {
        let e = byTs.get(p.ts);
        if (!e) { e = { ts: p.ts }; byTs.set(p.ts, e); }
        e[m] = p.avg;
        // v2.578 D3: `vmperfHistory` 는 버킷 최대도 이미 계산해 돌려준다(`vmperfDb.js:139-142`) —
        // 예전에는 avg 만 취하고 버렸다. 기간을 늘리면 버킷이 굵어져 **평균은 거의 그대로인데
        // 최대가 평탄해지는 것**이 사용자가 본 '기간마다 값이 다르다' 의 실체이므로, 그 최대를
        // 화면이 직접 볼 수 있게 함께 싣는다(추가 쿼리 0 — 같은 행의 다른 열이다).
        e[`${m}__max`] = p.max;
      }
    });
    const r1 = (x) => (x == null ? null : Number(x.toFixed(1)));
    const pct = (u, a) => (a > 0 && u != null ? Math.round((u / a) * 100) : null);
    // 최대 사용률: 분모(평균 할당)가 그 구간에서 움직였으면 비율이 뜻을 잃는다 → null.
    const maxPct = (u, a) => { const v = pct(u, a); return v == null || v > 100 ? null : v; };
    points = [...byTs.values()].sort((a, b) => a.ts - b.ts).map((e) => ({
      ts: e.ts,
      cpuAllocGHz: r1(e.vm_cpu_alloc_mhz == null ? null : e.vm_cpu_alloc_mhz / 1000),
      cpuUsedGHz: r1(e.vm_cpu_used_mhz == null ? null : e.vm_cpu_used_mhz / 1000),
      cpuPct: pct(e.vm_cpu_used_mhz, e.vm_cpu_alloc_mhz),
      memAllocGB: r1(e.vm_mem_alloc_mb == null ? null : e.vm_mem_alloc_mb / 1024),
      memUsedGB: r1(e.vm_mem_used_mb == null ? null : e.vm_mem_used_mb / 1024),
      memPct: pct(e.vm_mem_used_mb, e.vm_mem_alloc_mb),
      diskCapGB: r1(e.ds_cap_gb_vc),
      diskUsedGB: r1(e.ds_used_gb_vc),
      diskPct: pct(e.ds_used_gb_vc, e.ds_cap_gb_vc),
      // 구간 최대(사용량만). 절대량은 언제나 옳다 — 그 구간에서 실제로 관측된 최댓값이다.
      cpuUsedMaxGHz: r1(e.vm_cpu_used_mhz__max == null ? null : e.vm_cpu_used_mhz__max / 1000),
      memUsedMaxGB: r1(e.vm_mem_used_mb__max == null ? null : e.vm_mem_used_mb__max / 1024),
      // ⚠⚠ 최대 **사용률**의 분모는 그 버킷의 **평균 할당**이다(우리가 가진 것이 그것뿐이다).
      // 버킷 안에서 할당이 늘면 `max(사용) / avg(할당)` 이 100% 를 넘는다 — v2.578 검증에서 실제로
      // 나왔다(12시간 버킷 1개: 할당 729.7GHz · 최대 1,400.5GHz = 192%). 차트 y축이 [0,100] 이라
      // 그대로 두면 **조용히 잘려** 100% 에 붙은 선이 되고, 그것은 '꽉 찼다' 는 거짓이다.
      // 그래서 근사가 성립하지 않는 구간은 **null 로 비우고 개수를 밝힌다**(조용한 보정 금지).
      cpuMaxPct: maxPct(e.vm_cpu_used_mhz__max, e.vm_cpu_alloc_mhz),
      memMaxPct: maxPct(e.vm_mem_used_mb__max, e.vm_mem_alloc_mb),
    }));
    maxPctUnstable = points.filter((x) => (
      (x.cpuUsedMaxGHz != null && x.cpuMaxPct == null) || (x.memUsedMaxGB != null && x.memMaxPct == null)
    )).length;
    const m1 = await vmperfMeta(vcId, 'vm_cpu_alloc_mhz');
    const m2 = await vmperfMeta(vcId, 'ds_cap_gb_vc');
    const firsts = [m1.firstTs, m2.firstTs].filter((x) => x != null);
    collectedSince = firsts.length ? Math.min(...firsts) : null;
  } catch (e) { console.warn('[toolsCapacity] 시계열 조회 실패 — 빈 배열로 응답(감사 B8):', e?.message); points = []; }

  // v2.578 D1: `collectedSince` 는 **prune 된 테이블의 MIN(ts)** 라 `max(수집 시작, 지금 - 보존일)`
  // 이다. 보존일을 함께 주지 않으면 화면이 그것을 '수집 시작' 으로 단정하고 "기다리면 채워집니다"
  // 라는 거짓을 말한다(보존 경계면 영원히 안 채워진다). 판정은 웹 `views/trendMeta.js sinceNote`.
  res.json({
    vcenterId: vcId, range: rangeKey, bucketMs, ranges: Object.keys(USAGE_RANGES),
    collectedSince, retentionDays: loadVmperfSettings().retentionDays, maxPctUnstable, points,
  });
});

/** v2.732(B5-02): 저장된 대상 id 중 지금 vCenter 목록에 없는 것(호출부가 이미 범위로 거른 목록을 넘긴다). */
const vmperfStaleIds = (ids, snap) => {
  const known = new Set((snap.vcenters || []).map((v) => v.id));
  return (Array.isArray(ids) ? ids : []).map(String).filter((id) => !known.has(id));
};

/**
 * VM 성능 트래킹 설정(v2.376) — 보존기간 + 대상 vCenter 선택 + 디스크 사용 현황.
 * 6,000 VM 규모에서 이 계열은 용량이 빠르게 늘어(실측 행당 ~308B) 운영자가 통제해야 한다.
 * GET 은 로그인 사용자, 변경(PUT)·삭제(DELETE)는 관리자 전용(수집 정책·데이터 삭제라서).
 */
api.get('/tools/waste/settings', requirePerm('tools'), (req, res) => {
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  const s = loadVmperfSettings();
  // 선택 가능한 vCenter 목록은 사용자 범위로 좁힌다(범위 밖 id 노출 금지).
  const vcenters = (snap.vcenters || [])
    .filter((v) => !allowed || allowed.has(v.id))
    .map((v) => ({ id: v.id, name: v.name || v.id }));
  // 디스크 사용량도 범위 밖은 감춘다(전체 합계 '' 는 전체 범위 계정에만).
  // usage 도 파일명 축으로 비교한다(위와 같은 이유 — 특수문자 id 가 범위 내인데 숨는 문제 방지).
  const allowedFiles = allowed ? new Set([...allowed].map((id) => dbFileName(id))) : null;
  const usage = vmperfDiskUsage().filter((u) => (!allowedFiles ? true : (u.vcenterId !== '' && allowedFiles.has(dbFileName(u.vcenterId)))));
  // 범위 제한 계정에는 settings.vcenterIds 를 교집합만 노출한다 — 원본을 그대로 주면
  // 범위 밖 vCenter id 가 열거된다('범위 밖 id 노출 금지' 불변조건).
  const safeSettings = allowed ? { ...s, vcenterIds: (s.vcenterIds || []).filter((id) => allowed.has(id)) } : s;
  res.json({
    settings: safeSettings, limits: VMPERF_LIMITS, vcenters, usage,
    // v2.732(B5-02): 저장돼 있지만 지금 목록에 없는 vCenter — 화면이 칩으로 그려 사람이 해제하게 한다(이미 범위로 거른 목록 기준).
    staleIds: vmperfStaleIds(safeSettings.vcenterIds, snap),
    totalBytes: usage.reduce((a, u) => a + u.bytes, 0),
  });
});

api.put('/tools/waste/settings', requireRole('admin'), async (req, res) => {
  // 92회차 F2: 설정 파일 읽기 오류 중에는 저장하지 않는다(기본값 위에 쓰면 보존일 · 대상 목록을 덮는다 — 원본은 디스크에 그대로).
  const unreadable = vmperfSettingsRefusal();
  if (unreadable) return res.status(409).json(unreadable);
  const b = req.body || {};
  const snap = store.get();
  const validIds = new Set((snap.vcenters || []).map((v) => v.id));
  const before = loadVmperfSettings();
  // 유령 vCenter id 를 저장하지 않는다(설정 파일 오염 방지). 빈 배열 = 전체 대상.
  // v2.732(B5-02): 거부는 **새로 들어온** 모르는 id 만이다. 이미 저장돼 있던 id(삭제된 vCenter · 스냅샷에 아직 없음)까지 거부하면
  //   vCenter 하나를 지우는 것만으로 이 설정을 영영 저장할 수 없었다(화면은 400 본문을 '저장되었습니다' 로 읽었다). 그 id 는 통과·보존하고
  //   staleIds 로 밝힌다. ⚠ 조용히 걸러 저장하지 말 것 — 아래 정리가 대상에서 빠진 vCenter 의 DB 파일을 지우므로, 스냅샷이 잠시 그 vCenter 를
  //   갖지 않는 순간(기동 직후 · mock↔live 전환)의 자동 제거는 이력의 복구 불가 삭제다. 사용자가 **명시적으로 뺄 때만** 지운다(예전 의미).
  if (b.vcenterIds !== undefined) {
    if (!Array.isArray(b.vcenterIds)) return res.status(400).json({ ok: false, reason: 'vcenterIds 는 배열이어야 합니다.' });
    const prevIds = new Set((before.vcenterIds || []).map(String));
    const bad = b.vcenterIds.filter((x) => !validIds.has(String(x)) && !prevIds.has(String(x)));
    if (bad.length) return res.status(400).json({ ok: false, reason: `존재하지 않는 vCenter id: ${bad.slice(0, 5).join(', ')}` });
  }
  // v2.605 AUTHZ2605-01: 범위 제한 admin 은 GET 이 걸러 준 목록을 되돌려 보낸다 — 그것을 전체 목록으로
  //   저장하면 다른 법인이 대상에서 빠지고 그 DB 파일까지 지워졌다. 범위 밖 id 는 직전 값을 보존하고,
  //   범위 밖 DB·전체 합계 DB 는 이 계정의 저장으로 지우지 않는다(trackTotal 은 전 법인 계열이라 보존).
  const allowed = writeMergeScope(req);   // 전체 점검 7회차: 병합 · 전역 필드 · 지울 DB 는 쓰기 범위(조회만 보면 쓰기를 줄인 관리자가 다른 법인을 대상에서 빼 DB 파일까지 지웠다)
  const read = scopedVcenterIds(req.user, snap);
  let ignoredOutOfScope = []; let unapplied = null; let unappliedReason = null;
  // v2.607 AUTHZ2607-05: 전역 필드(enabled·retentionDays·trackTotal 등)는 전 법인 공용 — 범위 계정의 값은 버리고 밝힌다
  //   (예전에는 범위 admin 이 보존일을 1일로 내려 전 법인 VM 성능 이력을 prune 시켰다).
  const kg = keepScopedFields(b, before, allowed, ['vcenterIds']);
  const patch = kg.patch;
  if (allowed) {
    if (b.vcenterIds !== undefined) {
      const m = mergeScopedIds(before.vcenterIds, b.vcenterIds, allowed, [...validIds]);
      patch.vcenterIds = m.merged; ignoredOutOfScope = m.ignored;
      if (m.unapplied) { unapplied = m.unapplied; unappliedReason = m.unappliedReason || null; } // v2.606 RECENT2606-04: 적용하지 않은 요청은 사유를 밝힌다
    }
    delete patch.trackTotal;
  }
  const next = saveVmperfSettings(patch);
  const allowedFiles = allowed ? new Set([...allowed].map((id) => dbFileName(id))) : null;
  // 대상에서 제외된 vCenter 의 DB 는 파일째 삭제해 **용량을 즉시 회수**한다(분리 아키텍처의 이점).
  // 전체 대상(빈 배열)에서 특정 목록으로 좁힌 경우에도 빠진 vCenter 를 정리한다.
  const dropped = [];
  const dropDeferred = [];   // v3.82 반증 S2: 지우려 했지만 미룬 것(dropVmperfDb null — 그 사이 다시 열림 · 워커 답 시한) — 응답 · 감사 기록에 밝힌다
  const dropDeferredTimeout = [];   // 그중 까닭이 워커 답 시한인 것(반증 R3 — 나머지는 그 사이 다시 열림)
  const dropRetryLost = [];  // 미뤘지만 다시 지울 표지를 남기지 못한 것(반증 4차 E1 — 전체 합계뿐: 다음 저장은 표지가 없으면 다시 지우지 않는다)
  const toDrop = [];         // [id, 표시 이름] — 아래에서 한꺼번에(병렬) 지운다
  if (next.vcenterIds.length) {
    // ⚠ vmperfDiskUsage() 의 vcenterId 는 **sanitize 된 파일명에서 역산한 값**이다
    //   (dbFileName 이 [^A-Za-z0-9._-] 를 '_' 로 치환). 원본 id 와 직접 비교하면 콜론 등
    //   특수문자가 있는 vCenter(이 저장소는 vc.id 에 콜론이 있는 사례를 문서화)는 항상 불일치가
    //   되어 **수집 대상으로 지정한 vCenter 의 DB 를 삭제**한다 → 비교축을 파일명으로 통일한다.
    const keep = new Set(next.vcenterIds.map((id) => dbFileName(id)));
    for (const u of vmperfDiskUsage()) {
      if (u.vcenterId === '') continue;              // 전체 합계는 trackTotal 로 따로 관리
      if (allowedFiles && !allowedFiles.has(dbFileName(u.vcenterId))) continue;   // 범위 밖 DB 는 건드리지 않는다
      if (!keep.has(dbFileName(u.vcenterId))) toDrop.push([u.vcenterId, u.vcenterId]);   // 미루면 다음 저장 때 이 줄이 다시 고른다
    }
  }
  // 전체 합계: 끈 순간에 지운다 — 그때 미뤘으면 표지(totalDropPending)가 있는 동안만 다음 저장이 다시 지운다(v3.82 반증 S2 · N1: '꺼져 있고 파일이 있으면'
  //   으로 하면 env 로 꺼 둔 설치의 옛 이력 · 끈 뒤 조회가 만든 빈 파일을 관계없는 저장이 지웠다). 다시 켜면 표지를 지운다.
  if (!allowed && next.trackTotal && totalDropPending()) setTotalDropPending(false);
  if (!allowed && !next.trackTotal && (before.trackTotal || totalDropPending())) toDrop.push(['', '(전체 합계)']);
  // v3.82 반증 N3: 파일마다 워커 답(walReleased)을 차례로 기다리면 워커가 답하지 못할 때 파일 수 × 30초가 걸렸다 — 병렬로 · 시한 10초(넘으면 미룸).
  const results = await Promise.all(toDrop.map(async ([id, label]) => {
    const why = {};
    const n = await dropVmperfDb(id, { releaseTimeoutMs: 10_000, why });
    return [id, label, n, why.cause];
  }));
  // v3.82 반증 R2: 위 await(최대 10초) 사이 다른 저장이 설정을 바꿨을 수 있다 — 미룸 안내 · 표지는 **지금** 설정으로 판정한다(F1 꼴: 기다리기 전의 next 로
  //   세우면 그 사이 다시 켠 전체 합계에 표지를 세우고 '다음 저장 때 다시 지웁니다' 라고 거짓 안내했다 — 다음 저장은 켜진 것을 보고 지우지 않는다).
  //   설정 파일을 지금 못 읽으면 방금 저장한 next 로(기본값으로 판정하면 '전부 대상' 이 되어 미룬 vCenter 를 안내에서 뺀다).
  const cur = vmperfSettingsRefusal() ? next : loadVmperfSettings();
  const curKeep = cur.vcenterIds.length ? new Set(cur.vcenterIds.map((id) => dbFileName(id))) : null;   // null = 전부 대상(다음 저장이 지우지 않는다)
  const stillDrop = (id) => (id === '' ? !cur.trackTotal : !!curKeep && !curKeep.has(dbFileName(id)));   // 다음 저장이 다시 지우는가
  for (const [id, label, n, cause] of results) {
    const deferred = n === null && stillDrop(id);   // 다음 저장이 다시 지울 미룸
    // 전체 합계는 표지가 있어야 다음 저장이 다시 지운다 — 표지를 못 남겼으면 '다음 저장 때 다시' 는 거짓이라 따로 밝힌다(반증 4차 E1).
    //   판정은 쓰기 성공 여부가 아니라 **다음 저장이 보는 실제 상태**로(반증 5차 K1 — 디스크 가득이면 빈 표지 파일이 남아 다음 저장이 실제로 지운다).
    if (id === '') {
      setTotalDropPending(deferred);
      if (deferred && !totalDropPending()) { dropRetryLost.push(label); continue; }
    }
    if (deferred) { dropDeferred.push(label); if (cause === 'timeout') dropDeferredTimeout.push(label); }
    else if (n) dropped.push(label);
  }
  logAudit({
    user: req.user?.username, action: 'VM 성능 트래킹 설정 변경',
    target: next.enabled ? `보존 ${next.retentionDays}일 · 대상 ${next.vcenterIds.length || '전체'}` : '비활성',
    detail: [dropped.length ? `DB 삭제: ${dropped.join(', ')}` : '', dropDeferred.length ? `삭제 미룸(다음 저장 때 다시): ${dropDeferred.map((x) => `${x}(${dropDeferredTimeout.includes(x) ? '워커 답 시한' : '그 사이 다시 열림'})`).join(', ')}` : '',
      dropRetryLost.length ? `삭제 미룸(다시 지울 표지를 남기지 못함 — 다음 저장이 지우지 않음): ${dropRetryLost.join(', ')}` : ''].filter(Boolean).join(' · '), ip: req.ip || '',
  });
  // PUT 응답도 GET 과 같은 필터 — 범위 밖 id 를 응답으로 되돌려 주지 않는다.
  const safeNext = read ? { ...next, vcenterIds: (next.vcenterIds || []).filter((id) => read.has(id)) } : next;   // 응답 가림은 조회 범위
  res.json({ ok: true, settings: safeNext, staleIds: vmperfStaleIds(safeNext.vcenterIds, snap), dropped, ...(dropDeferred.length ? { dropDeferred } : {}), ...(dropDeferredTimeout.length ? { dropDeferredTimeout } : {}), ...(dropRetryLost.length ? { dropRetryLost } : {}), ...(ignoredOutOfScope.length ? { ignoredOutOfScope: ignoredOutOfScope.length } : {}), ...(unapplied ? { unapplied, unappliedReason } : {}), ...ignoredGlobalFields(kg.ignoredGlobal) });
});

/** 특정 vCenter(또는 전체 합계)의 수집 데이터 삭제 — 용량 회수용. 관리자 전용. */
api.delete('/tools/waste/settings/data', requireRole('admin'), async (req, res) => {
  // ?vcenterId 를 아예 안 보내면 ''(전체 합계 DB)가 되어 무경고로 지워진다 → 명시 요구.
  // 전체 합계를 지우려면 ?vcenterId= (빈 값 명시) 또는 ?all=1 을 보내야 한다.
  if (req.query.vcenterId === undefined && req.query.all !== '1') {
    return res.status(400).json({ ok: false, reason: 'vcenterId 를 명시하세요(전체 합계 삭제는 ?all=1).' });
  }
  const vcId = String(req.query.vcenterId ?? '');
  // v2.605 AUTHZ2605-01: 범위 제한 admin 은 범위 밖 vCenter·전체 합계(전 법인 계열) DB 를 지울 수 없다.
  // 전체 점검 7회차(2회차 반증 R-3): 되돌릴 수 없는 삭제라 쓰기 범위로 판정(조회만 보면 쓰기를 줄인 관리자가 범위 밖 · 전체 합계 DB 를 지웠다) · 던지면 거부
  let allowedDel;
  try { allowedDel = writeScopedVcenterIds(req.user, store.get()); } catch { allowedDel = new Set(); }
  if (allowedDel && (vcId === '' || !allowedDel.has(vcId))) {
    return res.status(403).json({ ok: false, requiredOwner: true, reason: '쓰기 범위 밖 vCenter 또는 전체 합계 데이터는 조회 · 쓰기 전체 범위 계정만 지울 수 있습니다.' });
  }
  const why = {};
  const removed = await dropVmperfDb(vcId, { releaseTimeoutMs: 10_000, why });
  if (vcId === '' && removed !== null) setTotalDropPending(false);   // 손으로 지웠으면 미룬 표지도 끝
  // v3.82 반증 S2: 미룸(null)은 성공이 아니다 — 409 로 밝힌다(예전 0 은 '지울 파일 없음' 과 같아 보였다). 반증 R3: 까닭(다시 열림 · 워커 답 시한)을 나눠 말한다.
  if (removed === null) {
    const timeout = why.cause === 'timeout';
    logAudit({ user: req.user?.username, action: 'VM 성능 트래킹 데이터 삭제', target: vcId || '(전체 합계)', detail: `미룸 — ${timeout ? '워커 답 시한' : '그 사이 다시 열림'}(지우지 않음)`, ip: req.ip || '' });
    return res.status(409).json({ ok: false, deferred: true, cause: timeout ? 'timeout' : 'reopened', vcenterId: vcId,
      reason: timeout ? '데이터 파일의 연결이 닫혔는지 시한 안에 확인하지 못해 지우지 않았습니다(디스크가 바쁠 때 날 수 있습니다). 잠시 뒤 다시 지우세요.'
        : '확인하는 사이 그 데이터 파일이 다시 열려 지우지 않았습니다(수집 · 조회 중). 잠시 뒤 다시 지우세요.' });
  }
  logAudit({ user: req.user?.username, action: 'VM 성능 트래킹 데이터 삭제', target: vcId || '(전체 합계)', detail: `파일 ${removed}개`, ip: req.ip || '' });
  res.json({ ok: true, vcenterId: vcId, filesRemoved: removed });
});

/**
 * VM 7일 사용량 스파크라인 배치 조회(v2.375) — 과할당 표의 각 행에 '최근 추이' 미니차트를
 * 그리기 위한 데이터. 낭비 리소스 표는 후보가 수천 개라 한 번에 다 조회하면 안 되므로
 * **화면에 보이는 행만** 프론트가 vmId 배열로 요청한다(POST body).
 *
 * 데이터 출처: vCenter 가 자체 보관하는 성능 히스토리(fetchVmsPerfSeries — v2.741 LEFT-03 부터 vCenter 별 로그인 1회 배치,
 * 예전 fetchVmMetric 단건과 같은 카운터·interval='week'(30분 해상도)·점 변환). **우리 시계열 DB 에 VM 별 행을 쌓지 않는다** — 5,850 VM × 시간당 1행이면
 * 연 5천만 행이라 감당이 안 되기 때문(sampler vmAllocRows 주석과 같은 이유). vCenter 에
 * 이미 있는 데이터를 필요할 때만 빌려온다.
 *
 * 폭주 방지(28 vCenter·고RTT 환경 필수):
 *  - 요청당 VM 상한 MAX_VMS(기본 24) — 초과분은 잘라내고 truncated 로 알린다.
 *  - vCenter 동시성 6(eachLimited) — vCenter 하나는 로그인 1회 + 청크 QueryPerf(v2.741 LEFT-03).
 *  - 결과 5분 캐시(sparkCache) — 스크롤/재렌더로 같은 VM 을 반복 조회하지 않게.
 *  - per-VM best effort: 한 VM 실패가 전체를 깨지 않고 그 행만 points=null.
 */
const sparkCache = new Map(); // `${vmId}|${type}` -> { at, points }
const SPARK_TTL_MS = 5 * 60_000;
const SPARK_MAX_VMS = Math.max(1, Math.min(64, Number(process.env.WASTE_SPARK_MAX_VMS) || 24));

api.post('/tools/waste/spark', requirePerm('tools'), async (req, res) => {
  const type = req.body?.type === 'mem' ? 'mem' : 'cpu';
  const ids = Array.isArray(req.body?.vmIds) ? req.body.vmIds.map(String) : [];
  if (!ids.length) return res.json({ type, series: {}, truncated: false });
  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  // scope: 요청 vmId 중 '허용 vCenter 소속으로 실재하는' VM 만 남긴다(범위 밖 VM 성능 유출 차단).
  const byId = new Map((snap.vms || []).map((v) => [v.id, v]));
  // v2.502: '상한 때문에 잘림'(capped)과 '범위 밖·스냅샷에 없음'(skipped)을 **구분**한다.
  // 예전에는 둘을 `ids.length > targets.length` 하나로 뭉쳐 truncated 로 내려보냈는데, 화면이
  // 이미 상한만큼 잘라 보내면 둘이 같아져 false 가 됐다 — 잘라 놓고 잘랐다는 말을 못 하는 상태였다
  // (표 아래쪽 행이 안내 없이 '…' 로 남던 사용자 신고의 원인 중 하나).
  const targets = [];
  let capped = false;
  let skipped = 0;
  for (const id of ids) {
    if (targets.length >= SPARK_MAX_VMS) { capped = true; break; }
    const v = byId.get(id);
    if (!v) { skipped += 1; continue; }
    if (allowed && !allowed.has(v.vcenterId)) { skipped += 1; continue; }
    targets.push(v);
  }
  const truncated = capped || skipped > 0;   // 하위호환(구버전 화면이 읽는 키)
  const now = Date.now();
  const series = {};
  const need = [];
  let authStopped = {};   // v2.733(C3-01): 인증 정지로 조회하지 않은 vCenter → {since, at, attempts, reason}
  let skippedVcenters = {};   // v2.744(감사 VC-04): 비활성·점검중·엣지 위임이라 로그인하지 않은 vCenter → {skipReason, reason}
  for (const v of targets) {
    const ck = `${v.id}|${type}`;
    const hit = sparkCache.get(ck);
    if (hit && now - hit.at < SPARK_TTL_MS) series[v.id] = hit.points;
    else need.push(v);
  }
  if (need.length) {
    if (snap.source === 'mock') {
      // 데모: 현재 사용률 주변으로 7일 합성(실데이터가 아님을 응답에 synthesized 로 표기).
      for (const v of need) {
        const base = type === 'mem' ? (v.memUsagePct || 0) : (v.cpuUsagePct || 0);
        const pts = Array.from({ length: 84 }, (_, i) => {
          const wave = Math.sin(i / 6) * (base * 0.25) + Math.cos(i / 11) * (base * 0.12);
          return { t: now - (84 - i) * 2 * 3_600_000, v: Math.max(0, Math.min(100, Math.round((base + wave) * 10) / 10)) };
        });
        series[v.id] = pts;
        sparkCache.set(`${v.id}|${type}`, { at: now, points: pts });
      }
    } else {
      const cfgs = loadVcenterConfig().vcenters;
      // v2.733(점검 3회차 C3-01): 화면이 보이는 행 전부를 **자동으로** 부르는 경로다. 주 폴러가 인증 실패로 멈춘 vCenter 에는
      //   로그인하지 않고(그 VM 은 null + authStopped), 첫 거부는 같은 기록에 올린다(gate).
      // v2.741(감사 LEFT-03): 자격증명이 맞을 때도 **vCenter 별 로그인 1회**다 — 예전 fetchVmMetric 은 VM 마다 새 세션
      //   (login → 카탈로그 → QueryPerf → logout)이라 고RTT vCenter 에서 24행이면 왕복 70여 회였다. vCenter 로 묶어
      //   fetchVmsPerfSeries(청크 QueryPerf — 단건 경로와 같은 카운터·interval·점 변환) 한 번을 gate 로 돌린다.
      //   한 VM 의 실패(삭제된 VM 등)는 그 VM 만 null 이고 캐시하지 않는다 — 예전 단건 경로와 같은 규칙.
      const byVc = new Map(); // vcenterId -> { vc, items: [{ v, moref }] }
      for (const v of need) {
        const vc = cfgs.find((x) => x.id === v.vcenterId);
        if (!vc) { series[v.id] = null; continue; }
        // vm.id = `${vc.id}:${moref}` 인데 vc.id 자체에 콜론이 있을 수 있다 → split 대신
        // vcenterId 길이만큼 잘라낸다(dsBrowse.js 와 동일 패턴). split 이면 moref 가 깨져
        // 그 vCenter 스파크라인이 전부 조용히 빈다.
        const moref = v.id.slice(String(v.vcenterId || '').length + 1);
        let g = byVc.get(vc.id);
        if (!g) { g = { vc, items: [] }; byVc.set(vc.id, g); }
        g.items.push({ v, moref });
      }
      const gate = createVcAuthGate();
      await eachLimited([...byVc.values()], 6, async ({ vc, items }) => {
        // interval 'week' = 1800초(30분) 해상도. 7일 ≈ 336점 → 스파크라인에 충분.
        const r = await gate.run(vc, () => fetchVmsPerfSeries(vc, items.map((x) => x.moref), type, 'week'));
        for (const { v, moref } of items) {
          // 이 vCenter 전체 실패(정지·권한·엣지 수집·카운터 없음) 또는 이 VM 만 실패 — 표는 계속 그린다. 실패는 캐시하지 않는다
          if (r.error || r.skipped || r.value?.errors?.has(moref)) { series[v.id] = null; continue; }
          const pts = (r.value?.points?.get(moref) || []).filter((p) => p && p.v != null).map((p) => ({ t: p.t, v: p.v }));
          series[v.id] = pts.length ? pts : null;
          sparkCache.set(`${v.id}|${type}`, { at: now, points: series[v.id] });
        }
      });
      authStopped = gate.stopped();
      skippedVcenters = gate.skippedVcenters();
    }
  }
  // 캐시 크기 상한 — 오래된 항목 정리(무한 증가 방지).
  if (sparkCache.size > 4000) {
    for (const [k, e] of sparkCache) if (now - e.at > SPARK_TTL_MS) sparkCache.delete(k);
  }
  res.json({ type, interval: 'week', unit: '%', maxVms: SPARK_MAX_VMS, truncated, capped, skipped, synthesized: snap.source === 'mock', series, authStopped, skippedVcenters });
});

/**
 * VM 자원 축소 **근거 리포트**(v2.445) — GET /tools/rightsize?vmId=&days=7|30|90
 *
 * 사용자 요구: '줄여도 되는 구체적 근거 — 기간별 추이 차트·벌룬/스왑·설명·공식 문서'.
 * 데이터 출처: vCenter 가 자체 보관하는 성능 롤업(우리가 5,850 VM 분을 쌓지 않는다). 한 VM 당
 * 로그인 1회 + QueryPerf 1회(8계열 동시)라 고RTT 사이트에서도 리포트 한 장 ≈ 왕복 3회.
 * 판정은 순수 모듈(tools/rightsize.js)이 하고 여기서는 scope·캐시·실재 검사만 한다.
 *  - scope: VM 이 허용 vCenter 소속으로 스냅샷에 실재해야 한다(범위 밖은 404 — 존재 은닉).
 *  - 캐시 5분(vmId|days) — 기간 탭을 오가며 같은 조회를 반복하지 않게.
 *  - 정책은 env 로 조정(RIGHTSIZE_HEADROOM_PCT 등) — 응답에 실어 화면이 '무엇 기준인지' 보여준다.
 */
const rightsizeCache = new Map(); // `${vmId}|${days}` -> { at, report }
const RIGHTSIZE_TTL_MS = 5 * 60_000;
const rightsizePolicy = () => ({
  headroomPct: Number(process.env.RIGHTSIZE_HEADROOM_PCT) || undefined,
  minDays: Number(process.env.RIGHTSIZE_MIN_DAYS) || undefined,
  minCoveragePct: Number(process.env.RIGHTSIZE_MIN_COVERAGE_PCT) || undefined,
  capReductionPct: Number(process.env.RIGHTSIZE_CAP_REDUCTION_PCT) || undefined,
  readyWarnPct: Number(process.env.RIGHTSIZE_READY_WARN_PCT) || undefined,
  memBasis: process.env.RIGHTSIZE_MEM_BASIS || undefined, // 'active'(기본, v2.481) | 'consumed'(구 산식)
});

api.get('/tools/rightsize', requirePerm('tools'), async (req, res) => {
  const vmId = String(req.query.vmId || '');
  // v2.578 D2: 프리셋 밖이면 7일로 내려앉는다 — 그 사실을 응답이 밝힌다(조용한 대체 금지).
  const requestedDays = numOrNull(req.query.days);
  const days = [7, 30, 90, 180, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
  const snap = store.get();
  const vm = (snap.vms || []).find((v) => v.id === vmId);
  const allowed = scopedVcenterIds(req.user, snap);
  if (!vm || (allowed && !allowed.has(vm.vcenterId))) return res.status(404).json({ ok: false, reason: 'VM 을 찾을 수 없습니다.' });
  const ck = `${vmId}|${days}`;
  const hit = rightsizeCache.get(ck);
  if (hit && Date.now() - hit.at < RIGHTSIZE_TTL_MS) return res.json({ ok: true, cached: true, requestedDays, ...hit.report });

  // 호스트 코어당 MHz — 샘플러와 같은 계산(총 MHz ÷ 코어). 모르면 null(추정 금지).
  const host = (snap.hosts || []).find((h) => h.vcenterId === vm.vcenterId && h.name === vm.host);
  const cores = Number(host?.cpuCores) || 0; const total = Number(host?.cpuTotalMhz) || 0;   // 샘플러와 동일 필드
  const hostMhzPerCore = cores > 0 && total > 0 ? total / cores : null;
  // 기간 → vCenter 롤업 간격. 1주=30분, 1달=2시간, 그 이상=1일(기본 통계 레벨 1 의 보관 규약).
  const interval = days <= 7 ? 'week' : days <= 30 ? 'month' : 'year';
  const end = Date.now(); const start = end - days * 86_400_000;

  let fetched;
  if (snap.source === 'mock') {
    fetched = mockRightsizeSeries(vm, days, interval, hostMhzPerCore, start);
  } else {
    const vc = loadVcenterConfig().vcenters.find((x) => x.id === vm.vcenterId);
    if (!vc) return res.status(404).json({ ok: false, reason: 'vCenter 설정을 찾을 수 없습니다.' });
    // v2.733(C3-01): 주 폴러가 인증 실패로 멈춘 vCenter 에는 로그인하지 않는다 — 409(재시도 대상이 아니다. 예전 502 는 웹이 2회
    //   재시도해 한 번 누르면 실패 로그인 3회였다). 사람이 비밀번호를 고치면 자격증명 해시가 바뀌어 곧바로 다시 조회한다(authGuard 규칙 2).
    if (respondIfVcAuthStopped(req, res, vc)) return;
    const moref = vm.id.slice(String(vm.vcenterId || '').length + 1);   // vc.id 에 콜론이 있을 수 있어 split 금지
    try { fetched = await fetchVmRightsizeSeries(vc, moref, interval, { start, end }); }
    catch (e) { return respondVcError(res, vc, e, { prefix: 'vCenter 성능 조회 실패: ' }); }   // 거부면 같은 기록 + 409, 그 밖은 502
  }
  const report = analyzeRightsize({
    vm, hostMhzPerCore, intervalSec: fetched.intervalSec, days, series: fetched.series,
    // 계열이 빈 이유 3종(카탈로그 없음 / 표본 없음 / 전부 결측)을 그대로 넘겨 화면이 원인을 말하게 한다(v2.449).
    missing: fetched.missing, empty: fetched.empty, noData: fetched.noData,
    policy: rightsizePolicy(), now: end, // v2.481: window.start/end 가 실제 vCenter 조회 창과 같게
    realtime: fetched.realtime || null,   // v2.481: 이력에 active 가 없을 때 실시간 active 최대를 워킹셋 하한에 반영
    levels: fetched.levels || null, // v2.582 ARCH-5
  });
  // realtime: 이력 롤업에 안 잡힌 level-2 mem 카운터의 실시간(최근 1시간) 현재값(참고). 감축 하한엔 미반영.
  const out = { ...report, series: fetched.series, realtime: fetched.realtime || null, synthesized: !!fetched.synthesized };
  rightsizeCache.set(ck, { at: Date.now(), report: out });
  if (rightsizeCache.size > 2000) for (const [k, e] of rightsizeCache) if (Date.now() - e.at > RIGHTSIZE_TTL_MS) rightsizeCache.delete(k);
  res.json({ ok: true, cached: false, requestedDays, ...out });
});

// Thin-provisioned VM finder. thin = uncommitted(여유)이 큰 VM(추정). committed=실사용,
// provisioned=committed+uncommitted. 회수 가능 추정 = uncommitted 합계.
api.get('/tools/thin-vms', requirePerm('tools'), (req, res) => memoJson(req, res, 'tools-thin-vms', (snap) => {
  let vms = snap.vms;
  const allowed = scopedVcenterIds(req.user, snap);
  if (allowed) vms = vms.filter((v) => allowed.has(v.vcenterId));
  if (req.query.vcenterId) vms = vms.filter((v) => v.vcenterId === req.query.vcenterId);
  const round = (v, d = 1) => Number((v || 0).toFixed(d));
  // v2.727(감사 C-01): committed(storageGB)·uncommitted 는 v2.719 부터 못 읽으면 null 이다 — `|| 0` 은 '사용 0 GB'·'할당 = 미커밋' 이라는
  //   틀린 행을 만들고 합계를 작게 했다. null 은 그대로(화면 '—'), 할당은 둘 다 읽었을 때만, 합계는 읽은 행만 + 뺀 수. 보고된 0 은 값.
  const items = vms.filter((v) => v.thin).map((v) => {
    const c = numOrNull(v.storageGB); const u = numOrNull(v.uncommittedGB);
    return {
      id: v.id, name: v.name, vcenterId: v.vcenterId, host: v.host, cluster: v.cluster,
      powerState: v.powerState, guestOS: v.guestOS,
      committedGB: c,
      uncommittedGB: u,
      provisionedGB: c == null || u == null ? null : c + u,
    };
  }).sort((a, b) => (b.uncommittedGB ?? -1) - (a.uncommittedGB ?? -1));
  const sumKnown = (key) => items.reduce((a, x) => (x[key] == null ? a : a + x[key]), 0);
  return {
    scope: req.query.vcenterId || 'all',
    totalVms: vms.length,
    thinVms: items.length,
    thinPct: vms.length ? Math.round((items.length / vms.length) * 100) : 0,
    committedTB: round(sumKnown('committedGB') / 1024, 1),
    provisionedTB: round(sumKnown('provisionedGB') / 1024, 1),
    reclaimableTB: round(sumKnown('uncommittedGB') / 1024, 1),
    // v2.727(C-01): 합계에서 뺀 행 수 — storageUnknown(사용·할당 합계에서 제외) · uncommittedUnknown(회수 가능·할당 합계에서 제외).
    storageUnknown: items.filter((x) => x.committedGB == null).length,
    uncommittedUnknown: items.filter((x) => x.uncommittedGB == null).length,
    items,
  };
}, { extraKey: scopeKey(req.user, store.get()) }));

// Advanced VM finder: scope by 다수 vCenter + folder/cluster/resourcePool +
// conditions. Optional withAvg → 1일/1주 평균 CPU(유휴 판정). 평균은 live는
// vCenter 성능 API 온디맨드(상한 있음), mock은 현재값 기반 합성.
api.post('/tools/vm-finder', requirePerm('tools'), textFields('q', 'os'), async (req, res) => {
  const b = req.body || {};
  const snap = store.get();
  // v2.629(감사 AUTHZ2629-01): 배열 필터는 Set 으로 한 번 만들어 VM 마다 O(1) 로 본다 — 예전 arr.includes 는
  //   원소 11만 개 × VM 2,242대로 260~330ms 루프 정지였다. 배열이 아닌 값(문자열 등)은 예전 판정 그대로.
  const listPred = (arr) => {
    if (!arr || !arr.length) return () => true;
    if (Array.isArray(arr)) { const set = new Set(arr); return (v) => set.has(v); }
    return (v) => arr.includes(v);
  };
  const inVc = listPred(b.vcenterIds); const inFolder = listPred(b.folders);
  const inCluster = listPred(b.clusters); const inPool = listPred(b.resourcePools);
  // 사용자 scope 를 요청 vcenterIds 보다 먼저 강제 — facets·items·avg 계산 전 선필터라
  // 폴더/클러스터/풀/vcenters facet 과 결과가 전부 허용 vCenter 로만 파생된다(범위 밖 id 누출 차단).
  const allowed = scopedVcenterIds(req.user, snap);
  const scopeVms = snap.vms.filter((v) => (!allowed || allowed.has(v.vcenterId)) && inVc(v.vcenterId));
  const facets = {
    vcenters: [...new Set(scopeVms.map((v) => v.vcenterId))].sort(),
    folders: [...new Set(scopeVms.map((v) => v.folder).filter(Boolean))].sort(),
    clusters: [...new Set(scopeVms.map((v) => v.cluster).filter(Boolean))].sort(),
    resourcePools: [...new Set(scopeVms.map((v) => v.resourcePool).filter(Boolean))].sort(),
  };
  // v2.629(AUTHZ2629-01): 검색어·OS 는 루프 밖에서 1회 소문자화 + 길이 상한(deepSearch.lowerTerm — 넘으면 무엇과도 안 맞는다).
  const rawTerm = String(b.q || '').trim();
  const term = rawTerm ? lowerTerm(rawTerm) : '';
  const osLow = b.os ? lowerTerm(b.os) : '';
  let vms = (term == null || osLow == null) ? [] : scopeVms.filter((v) =>
    inFolder(v.folder) && inCluster(v.cluster) && inPool(v.resourcePool)
    && (!b.powerState || v.powerState === b.powerState)
    && (!b.os || String(v.guestOS || '').toLowerCase().includes(osLow))
    && (!term || String(v.name || '').toLowerCase().includes(term) || String(v.ipAddress || '').includes(term))
    && (b.includeTemplates || !v.template));

  const round1 = (x) => Number((x || 0).toFixed(1));
  const items = vms.map((v) => ({
    id: v.id, name: v.name, vcenterId: v.vcenterId, folder: v.folder, cluster: v.cluster, resourcePool: v.resourcePool,
    host: v.host, powerState: v.powerState, guestOS: v.guestOS, cpuCount: v.cpuCount, memMB: v.memMB,
    cpuUsagePct: v.cpuUsagePct, memUsagePct: v.memUsagePct, storageGB: v.storageGB,
    avgDayCpu: null, avgWeekCpu: null, idle: null,
  }));

  const result = { facets, total: items.length, items, avgComputed: false };

  if (b.withAvg && items.length) {
    const threshold = Number(b.idleThreshold) || 5;
    const CAP = 40;
    const targets = items.slice(0, CAP);
    result.avgCap = CAP; result.avgComputed = true; result.avgTruncated = items.length > CAP;
    if (snap.source === 'mock') {
      for (const it of targets) {
        // 합성: 현재값 주변으로 일/주 평균(전원 꺼짐=0).
        const base = it.powerState === 'POWERED_ON' ? it.cpuUsagePct : 0;
        it.avgDayCpu = round1(Math.max(0, base * 0.85));
        it.avgWeekCpu = round1(Math.max(0, base * 0.7));
      }
    } else {
      const cfgs = loadVcenterConfig().vcenters;
      // v2.733(점검 3회차 C3-01): VM 마다 day·week 두 번 로그인하는 경로다(한 번 클릭에 최대 80회). 주 폴러가 인증 실패로 멈춘 vCenter 는
      //   로그인하지 않고, 정지 전이라도 **vCenter 단위로 첫 거부에서 끊는다**(gate — 첫 시도 결과를 본 뒤 나머지를 시작). 조회하지 않은 VM 의
      //   평균·유휴 판정은 null(지어내지 않는다)이고 응답 authStopped·avgNotQueried 로 밝힌다.
      const gate = createVcAuthGate();
      const avg = (m) => { const pts = (m?.points || []).map((p) => p.v).filter((x) => x != null); return pts.length ? round1(pts.reduce((a, x) => a + x, 0) / pts.length) : null; };
      let notQueried = 0;
      await eachLimited(targets, 6, async (it) => {
        const vc = cfgs.find((x) => x.id === it.vcenterId);
        if (!vc) return;
        const moref = it.id.slice(String(it.vcenterId || '').length + 1);   // 콜론 포함 vc.id 안전
        const [day, week] = await Promise.all([
          gate.run(vc, () => fetchVmMetric(vc, moref, 'cpu', 'day')),
          gate.run(vc, () => fetchVmMetric(vc, moref, 'cpu', 'week')),
        ]);
        if (day.stopped || week.stopped) it.authStopped = true;
        if (day.skip || week.skip) it.skipReason = (day.skip || week.skip).skipReason;   // v2.744(VC-04): 직접 수집 대상이 아니라 조회하지 않음
        if (day.skipped && week.skipped) notQueried += 1;
        it.avgDayCpu = day.value ? avg(day.value) : null; it.avgWeekCpu = week.value ? avg(week.value) : null; // per-VM best effort
      });
      result.authStopped = gate.stopped();
      result.skippedVcenters = gate.skippedVcenters();   // v2.744(감사 VC-04)
      result.avgNotQueried = notQueried;
    }
    for (const it of targets) {
      const a = it.avgWeekCpu ?? it.avgDayCpu;
      // v2.733(C3-01): 인증 정지로 평균을 못 읽은 VM 은 '유휴 아님(false)' 이 아니라 판정 불가(null)다.
      // v2.744(VC-04): 직접 수집 대상이 아니라 조회하지 않은 VM 도 같다(판정 불가).
      // 111회차: 평균을 못 읽은 사유를 가리지 않는다 — 성능 조회 실패(시한 · 통신 오류) · vCenter 설정 없음 · 표본 0 인 VM 도 판정 불가(null)다.
      //   예전에는 그 VM 이 false 라 화면이 평균 '—' 옆에 '사용' 배지를 그렸다(못 읽은 값을 정상으로). 판정은 vmFinderIdle 하나.
      it.idle = vmFinderIdle(it, a, threshold);
    }
    result.idleCount = targets.filter((x) => x.idle).length;
    result.idleUnknown = targets.filter((x) => x.idle == null).length;   // 111회차: 평균을 못 읽어 판정하지 않은 VM 수(유휴에도 사용에도 넣지 않는다)
    result.idleThreshold = threshold;
  }
  res.json(result);
});

// 서버 온도(v2.512, 구 ESXi 온도) — iDRAC 수집 온도 + 물리/가상화 구분 + 법인별 평균, ESXi 는 보완.
// 경로/툴키(esxitemp)는 그대로 둔다 — 권한 매핑(auth/toolAccess.js)·해시탭·북마크 호환.
// v2.582 TUNE-3: 화면을 열 때마다 시계열 DB 3회 + 온도 보고서 조립(in-process p50 17ms · 306KB)을 다시 했다.
// memoJson(TTL 12초 · 세대·범위·URL 키)로 같은 스냅샷 세대 안의 재요청은 재사용하고 304 는 본문 없이 답한다.
api.get('/tools/esxi-temp', requirePerm('tools'), (req, res) => memoJson(req, res, 'tools-esxi-temp', async (snap) => {
  const vcId = req.query.vcenterId;
  const allowed = scopedVcenterIds(req.user, snap);
  const hosts = (snap.hosts || []).filter((h) => (!allowed || allowed.has(h.vcenterId)) && (!vcId || h.vcenterId === vcId) && h.tempC != null);
  const r1 = (x) => (x == null ? null : Number(x.toFixed(1)));
  /* v2.731(점검 r1 A2-03): 지금 읽히지 않는 vCenter(unreachable·점검중·낡은 위임)의 호스트 온도는 마지막 수집 값이다
   * (LASTGOOD_HOLD·위임 캐시가 서빙한다). 지표 샘플러는 같은 판정(unreadVcenterReasons)으로 적재에서 빼는데 이 화면은
   * 그 값을 '현재 온도' 로 요약·법인 표·클러스터/vCenter 집계에 넣었다. 행은 남기되 오래됨(사유)으로 표시하고 집계에서 뺀다. */
  const unread = unreadVcenterReasons(snap);
  // v2.742(VC-02): vCenter 는 읽히는데 그 호스트만 끊긴(DISCONNECTED·NOT_RESPONDING) 경우도 같다 — 센서 값은 vCenter 가 마지막으로 받은
  //   것이라 지금 온도가 아니다. 판정은 store.usageReadable 하나(전력 host-unread·CPU 와 같은 기준 — 복제하지 않는다). vCenter 사유가 먼저.
  const staleWhy = (h) => unread.get(String(h.vcenterId ?? '')) || (usageReadable(h) ? null : HOST_DISCONNECTED);
  /* ── 최근 평균 창(v2.512 수정) ──────────────────────────────────────────────
   * 예전에는 창이 **고정 5분**이었다. 온도 샘플러 주기는 설정에서 최대 24시간까지 올릴 수 있어
   * (metrics/settings.js MAX_INTERVAL_MS), 주기가 5분을 넘는 현장에서는 그 창에 표본이 하나도
   * 없어 **모든 행의 '5분 평균' 이 영구히 '—'** 였다(사용자 신고). 창을 샘플 주기의 2배 이상으로
   * 넓히고, 실제 창 길이를 응답에 실어 화면이 '5분' 이 아니라 참값을 라벨에 쓰게 한다. */
  let sampleMs = 0;
  try { sampleMs = Number(loadMetricsSettings()?.sampleIntervalMs) || 0; } catch { sampleMs = 0; }
  const windowMs = avgWindowMs(sampleMs);
  let avg5Host = new Map(); let avg5Cluster = new Map(); let avg5Vc = new Map();
  let avgErr = '';
  let avgStep = false;
  try {
    const db = await getMetricsDb();
    const now = Date.now();
    const since = now - windowMs;
    /* v2.620(SRV2620-02): 온도 원본은 dead-band(0.5℃ 미만 변화 생략 · 최대 30분 간격)라 창 안 저장 행만 평균하던
     * recentAvg 는 안정된 호스트를 '—' 로, 흔들리는 호스트를 '변한 표본만의 평균' 으로 냈다. 창 직전 저장 행을 이월한
     * 시간 가중 step 평균을 쓴다(구버전 db 객체 호환 — 메서드가 없으면 예전 경로). 이월했는지는 행의 avgCarried 로 밝힌다. */
    const avgFn = typeof db.recentAvgStep === 'function'
      ? (m) => db.recentAvgStep(m, since, { nowTs: now })
      : (m) => db.recentAvg(m, since);
    avgStep = typeof db.recentAvgStep === 'function';
    avg5Host = avgFn('temp_host');
    avg5Cluster = avgFn('temp_cluster');
    avg5Vc = avgFn('temp_vc');
  } catch (e) { avgErr = e?.message || '시계열 조회 실패'; }
  const grp = (keyFn, avg5Map) => {
    const m = new Map();
    for (const h of hosts) {
      const k = keyFn(h); const g = m.get(k) || { key: k, count: 0, fresh: 0, stale: 0, sum: 0, max: -Infinity }; g.count++;
      // v2.731(A2-03): 오래된(읽히지 않는 vCenter) 호스트는 현재값·최고에 넣지 않고 개수로 밝힌다.
      if (staleWhy(h)) g.stale++; else { g.fresh++; g.sum += h.tempC; g.max = Math.max(g.max, h.tempMaxC ?? h.tempC); }
      m.set(k, g);
    }
    return [...m.values()].map((g) => {
      const a5 = avg5Map.get(g.key);
      const mx = Math.max(g.max, a5?.max ?? -Infinity);
      return { key: g.key, hosts: g.count, curC: g.fresh ? r1(g.sum / g.fresh) : null, avg5C: a5 ? a5.avg : null, avgCarried: !!a5?.carried,
        maxC: Number.isFinite(mx) ? r1(mx) : null, ...(g.stale ? { staleHosts: g.stale } : {}) };
    }).sort((a, b) => (b.curC ?? -Infinity) - (a.curC ?? -Infinity));   // 현재값이 없는(전부 오래된) 묶음은 뒤로
  };
  /* ── iDRAC 서버 온도(v2.512) ────────────────────────────────────────────────
   * scope: iDRAC 서버는 vCenter 귀속이 없을 수 있다(베어메탈). 범위 제한 계정에는
   * '귀속 없는 데이터는 노출하지 않는다'(server/CLAUDE.md) 규칙대로 **허용 vCenter 에
   * 귀속된 서버만** 남긴다. 무제한 계정은 전량(물리 서버 포함)을 본다. */
  let idrac = { enabled: true, rows: [], summary: null, byDatacenter: [], counts: null, reason: '' };
  try {
    const dcNames = new Map(listDatacenters().map((d) => [String(d.id), d.name || d.id]));
    let servers = analysisServersWithRemote(req) || [];
    if (allowed) servers = servers.filter((s) => s.vcenterId && allowed.has(s.vcenterId));
    if (vcId) servers = servers.filter((s) => !s.vcenterId || s.vcenterId === vcId);
    const rep = buildServerTempReport({
      idracServers: servers,
      hosts,
      latestOf: (s) => (s.remote ? s.sensors : getSensorSeries(s.id).latest),
      dcName: (id) => dcNames.get(String(id)) || id,
      maxAgeMs: DEFAULT_MAX_AGE_MS,
      localCycle: sensorPollCycle(),   // v2.634: 폴 주기가 길면 신선도 경계를 넓힌다
      unreadVcenters: unread,          // v2.731(A2-03): 읽히지 않는 vCenter 의 ESXi 대체 행은 오래됨
      hostReadable: usageReadable,     // v2.742(VC-02): 연결이 끊긴 호스트의 ESXi 대체 행도 오래됨(사유 host-disconnected)
    });
    idrac = { enabled: true, ...rep, reason: rep.counts.idrac ? '' : 'iDRAC 센서를 보고한 서버가 없습니다(등록·자격증명·수집 주기를 확인하세요).' };
    // 데모(mock): iDRAC 등록이 없어 물리 서버가 0 이면 화면의 물리/가상화 분리를 확인할 수 없다.
    // 다른 도구와 같은 규약으로 합성하고 응답에 synthesized 로 밝힌다(실데이터와 섞이지 않게 mock 에서만).
    if (snap.source === 'mock' && !rep.counts.idrac) {
      const dcs = [...new Set(hosts.map((h) => h.vcenterId))].slice(0, 6);
      const fake = [];
      dcs.forEach((dc, i) => {
        for (let n = 1; n <= 3; n++) {
          const seed = hash(`${dc}|bm${n}`);
          fake.push({
            id: `mock-bm-${dc}-${n}`, name: `bm-${dc.replace(/^vc-/, '')}-db0${n}`,
            ip: `10.${i + 10}.0.${n}`, serviceTag: `MOCK${(seed % 9000) + 1000}`, datacenterId: dc,
            sensors: { t: Date.now(), temps: { 'Inlet Temp': 20 + (seed % 7), 'Exhaust Temp': 34 + (seed % 9), 'CPU1 Temp': 52 + (seed % 18) } },
            remote: true,
          });
        }
      });
      const mrep = buildServerTempReport({
        idracServers: fake, hosts, latestOf: (s) => s.sensors,
        dcName: (id) => dcNames.get(String(id)) || id, maxAgeMs: 0, unreadVcenters: unread, hostReadable: usageReadable,
      });
      idrac = { enabled: true, ...mrep, reason: '', synthesized: true };
    }
  } catch (e) {
    // iDRAC 실패가 ESXi 표까지 죽이지 않게 격리한다(기존 화면 보존).
    idrac = { enabled: false, rows: [], summary: null, byDatacenter: [], counts: null, reason: `iDRAC 온도 조회 실패: ${e?.message || e}` };
  }

  /*
   * v2.601 AUTHZ-2601-04: 비-admin 에는 iDRAC 행의 관리 주소를 가린다 — `ip` 칸, 그리고 IP 로 등록한 iDRAC 은
   *   `id`·`name`(= IP)까지. id 는 스파크라인 조회 키라 비우지 않고 불투명 토큰으로 바꾸며 `/esxi-temp/spark` 가
   *   되돌린다. ⚠ memoJson 캐시가 역할별로 갈라져야 한다(아래 extraKey) — 안 그러면 먼저 연 사람의 판본이 나간다.
   */
  if (!isAdminReq(req)) idrac = maskIdracTempRows(idrac, analysisServersWithRemote(req) || []);
  return {
    scope: vcId || 'all',
    ...(isAdminReq(req) ? {} : { addressHidden: true }),
    reportingHosts: hosts.length,
    // v2.731(A2-03): 그중 읽히지 않는 vCenter 의 호스트(값이 오래됨 — 집계에서 뺐다)
    // v2.742(VC-02): 연결이 끊긴 호스트도 오래됨에 들어가고, 그 수를 따로 밝힌다('연결 끊김 N대').
    staleHosts: hosts.filter((h) => staleWhy(h)).length,
    disconnectedHosts: hosts.filter((h) => staleWhy(h) === HOST_DISCONNECTED).length,
    totalHosts: (snap.hosts || []).filter((h) => (!allowed || allowed.has(h.vcenterId)) && (!vcId || h.vcenterId === vcId)).length,
    // 평균 창 — 화면이 '5분 평균' 대신 실제 창을 라벨로 쓴다.
    avgWindowMs: windowMs, avgWindowLabel: avgWindowLabel(windowMs),
    sampleIntervalMs: sampleMs || null, avgError: avgErr || '',
    // v2.620(SRV2620-02): 평균 방식 — 'step' 이면 창 직전 저장값을 이월한 시간 가중 평균(dead-band 생략분 반영).
    avgMethod: avgStep ? 'step' : 'raw',
    idrac,
    hosts: hosts.map((h) => {
      const a5 = avg5Host.get(h.id);
      const why = staleWhy(h);   // v2.731(A2-03): 마지막 수집 값 — 오래됨 표지(사유)와 함께 남긴다
      return { id: h.id, name: h.name, vcenterId: h.vcenterId, cluster: h.cluster, curC: h.tempC, avg5C: a5 ? a5.avg : null, avgCarried: !!a5?.carried, tempMaxC: r1(Math.max(h.tempMaxC ?? h.tempC, a5?.max ?? -Infinity)), temps: h.temps || [],
        stale: !!why, ...(why ? { staleReason: why } : {}) };
    }).sort((a, b) => b.curC - a.curC),
    clusters: grp((h) => `${h.vcenterId}|${h.cluster || 'standalone'}`, avg5Cluster),
    vcenters: grp((h) => h.vcenterId, avg5Vc),
  };
}, { extraKey: `${scopeKey(req.user, store.get())}|${isAdminReq(req) ? 'a' : 'm'}` }));

// v2.621(감사 RECENT-02): 1시간 미만(step 채움) 버킷의 점 상한 — 모달 기본 기간 '1주' 를 분 버킷으로 다 덮는 수(7일 × 1440분 + 1).
//   그보다 긴 기간 × 분 버킷(1달·분 등)은 최근 7일만 주고 truncated·coveredSince 로 밝힌다(응답·차트 크기 상한).
const TEMP_STEP_POINTS_MAX = 7 * 1440 + 1;
// Temperature history (5년까지). level=host|cluster|vc, key=대상키, days=기간.
api.get('/tools/esxi-temp/history', requirePerm('tools'), async (req, res) => {
  const level = ['host', 'cluster', 'vc'].includes(req.query.level) ? req.query.level : 'host';
  const metric = { host: 'temp_host', cluster: 'temp_cluster', vc: 'temp_vc' }[level];
  const key = String(req.query.key || '');
  const days = Math.max(1, Math.min(1830, Number(req.query.days) || 7));
  // key(호스트/클러스터/vc)의 vCenter 귀속을 scope 로 검사 — 범위 밖 대상 히스토리 조회 차단.
  // cluster key 는 `${vcenterId}|${cluster}`(grp keyFn), host key 는 host.id → snap 역참조.
  const allowedH = scopedVcenterIds(req.user, store.get());
  if (allowedH) {
    const snapH = store.get();
    const owns = level === 'vc' ? allowedH.has(key)
      : level === 'cluster' ? ownsClusterKey(allowedH, key, snapH) // v2.769(점검 R4-D5-4): split('|') → 최장 프리픽스
        : allowedH.has((snapH.hosts || []).find((h) => h.id === key)?.vcenterId);
    if (!owns) return res.json({ level, key, days, bucket: req.query.bucket || 'auto', bucketMs: 0, synthesized: false, points: [] });
  }
  const nowH = Date.now();
  const since = nowH - days * 86_400_000;
  // 집계 단위(기준): 분/시간/일 명시 선택, 미지정 시 기간에 따라 자동.
  const BUCKET = { minute: 60_000, hour: 3_600_000, day: 86_400_000 };
  const bucket = ownBucketMs(BUCKET, req.query.bucket) ? req.query.bucket : 'auto';   // 153회차: 자기 키만
  const bucketMs = ownBucketMs(BUCKET, req.query.bucket)
    || (days <= 2 ? 3_600_000 : days <= 14 ? 6 * 3_600_000 : days <= 120 ? 86_400_000 : days <= 800 ? 7 * 86_400_000 : 30 * 86_400_000);
  // 분 단위 등 미세 집계는 점이 많아질 수 있어 상한을 넉넉히.
  const baseLimit = bucketMs <= 60_000 ? 5000 : bucketMs <= 3_600_000 ? 3000 : 1500;
  // v2.621(감사 RECENT-02 — 재현: 1주·분 → 3.47일만): 1시간 미만 버킷은 v2.620 부터 step 채움이라 **빈 버킷도 점**이 된다.
  //   v2.619 의 상한은 '값이 있는 버킷' 수라 안정된 호스트는 7일이 다 들어갔는데, 채움 뒤에는 5000점 = 3.47일에서 잘렸다.
  //   요청 기간을 덮는 버킷 수로 올리되 상한(TEMP_STEP_POINTS_MAX — 1주 × 분)을 두고, 그래도 넘치면(1달·분 등) 응답의
  //   truncated·coveredSince 로 **잘렸다고 밝힌다**(조용한 상한 금지).
  const neededBuckets = Math.floor(nowH / bucketMs) - Math.floor(since / bucketMs) + 1;
  const limit = bucketMs < 3_600_000 ? Math.max(baseLimit, Math.min(neededBuckets, TEMP_STEP_POINTS_MAX)) : baseLimit;
  let points = [];
  // v2.620(SRV2620-02): 1시간 미만 버킷은 원본(dead-band)에서 집계되어 온도가 안정된 구간이 '점 없음' 이었다 — 직전 저장값을
  //   이월해 빈 버킷을 채우고(step) 채운 점 수를 stepFilled 로 밝힌다(채운 점은 carried:true). 60분 이상은 롤업이 전량이라 그대로.
  let stepFilled = 0; let deadbandMaxGapMs = null;
  let cut = { truncated: false, coveredSince: null };   // v2.621(감사 RECENT-02)
  try {
    const db = await getMetricsDb();
    if (typeof db.historyStep === 'function') {
      const r = db.historyStep(metric, key, since, bucketMs, limit, { nowTs: nowH });
      points = r.points; stepFilled = r.carried || 0; deadbandMaxGapMs = r.stepped ? r.maxGapMs : null;
      if (r.truncated) cut = { truncated: true, coveredSince: r.coveredSince ?? null };
    } else points = db.history(metric, key, since, bucketMs, limit);
  } catch (e) { console.warn('[toolsCapacity] 시계열 조회 실패 — 빈 배열로 응답(감사 B8):', e?.message); points = []; }
  let synthesized = false;
  if (points.length < 2 && store.get().source === 'mock') {
    // 데모: 합성 시계열(계절·일교차·분 변동 반영). 분 단위는 점이 많아 최근 구간만.
    synthesized = true; points = [];
    const cap = limit;
    let startT = since;
    if ((Date.now() - since) / bucketMs > cap) startT = Date.now() - cap * bucketMs;
    cut = startT > since ? { truncated: true, coveredSince: Math.floor(startT) } : { truncated: false, coveredSince: null };   // v2.621(감사 RECENT-02)
    const base = 26 + (hash(key) % 8);
    for (let t = startT; t <= Date.now(); t += bucketMs) {
      const day = t / 86_400_000; const minute = t / 60_000;
      const v = base + 6 * Math.sin(day / 58) + 3 * Math.sin(day) + 1.2 * Math.sin(minute / 7) + (hash(key + t) % 3);
      points.push({ ts: Math.floor(t), avg: Number(v.toFixed(1)), min: Number((v - 2).toFixed(1)), max: Number((v + 4).toFixed(1)) });
    }
  }
  // v2.621(감사 RECENT-02): limit·truncated·coveredSince — 요청 기간(days)을 다 덮지 못했으면 화면이 그 사실을 말한다.
  res.json({ level, key, days, bucket, bucketMs, synthesized, points, stepFilled: synthesized ? 0 : stepFilled, deadbandMaxGapMs: synthesized ? null : deadbandMaxGapMs,
    limit, truncated: cut.truncated, coveredSince: cut.coveredSince });
});

/* ── 24시간 스파크라인 배치(v2.556) ────────────────────────────────────────────
 * 시안 B(히트맵 보드, docs/design/server-temp/README.md)의 표·'이상 서버' 리스트가 행마다
 * 24시간 미니차트를 그린다. 행마다 GET 을 날리면 화면 진입 한 번에 수백 개 HTTP 라
 * **보이는 행만 배치로** 묻는다(`/tools/waste/spark` 와 같은 규약).
 *
 * 출처는 **우리 시계열 DB** 다(vCenter SOAP 왕복이 아니다) — 온도는 샘플러가 이미
 * `temp_host`·`temp_cluster`·`temp_vc`·`idractemp_*` 로 적재하고 있다. 그래서 이 라우트는
 * vCenter 부하가 0 이고, 상한의 이유도 SOAP 이 아니라 **응답 크기와 DB 조회 횟수**다.
 *
 * 지킬 것:
 *  · 범위 강제는 **존재 은닉**(위 history 라우트의 `owns` 와 같은 규약) — 범위 밖 키는
 *    조회하지 않고 `series[key] = null`. 403 으로 알리면 그 키의 존재가 드러난다.
 *  · 상한(`maxItems`)을 **응답에 실어** 화면이 배치 크기를 맞춘다. 화면에 숫자를 하드코딩
 *    하지 않는다(sparkBatch.js 규약 — v2.502 가 '잘라 놓고 잘랐다는 말을 안 한' 결함을 고쳤다).
 *  · DB 실패는 **그 키만 null**(응답 전체를 500 으로 만들지 않는다).
 *  · 어떤 메트릭으로 읽었는지 `metricByKey` 로 밝힌다 — 표의 '현재온도'(흡기)와 스파크라인
 *    (기본 설정에서는 최고 센서)이 **다른 계열일 수 있다**(tools/serverTemp.js sparkMetricFor 주석).
 */
const TEMP_SPARK_MAX = Math.max(1, Math.min(1000, Number(process.env.ESXI_TEMP_SPARK_MAX) || 200));

api.post('/tools/esxi-temp/spark', requirePerm('tools'), textFields('hours'), async (req, res) => {
  const hours = Math.max(1, Math.min(168, Number(req.body?.hours) || 24));
  const bucketMs = 3_600_000;
  const raw = Array.isArray(req.body?.items) ? req.body.items : [];
  const detail = TEMP_SERIES_DETAIL;
  const base = {
    hours, bucketMs, maxItems: TEMP_SPARK_MAX, capped: false, skipped: 0,
    synthesized: false, series: {}, metricByKey: {},
  };
  if (!raw.length) return res.json(base);

  const snap = store.get();
  const allowed = scopedVcenterIds(req.user, snap);
  /* 범위 집합은 **필요할 때만** 만든다 — iDRAC 항목이 없으면 서버 목록을 훑지 않는다
   * (`analysisServersWithRemote` 는 등록부 + 원격 인벤토리를 합친다). */
  let idracIds = null;
  let idracAll = null;
  const hostVc = new Map((snap.hosts || []).map((h) => [h.id, h.vcenterId]));
  const ownsKey = (source, key) => {
    if (!allowed) return true;                       // 전체 범위 계정 — history 라우트와 같은 기준
    if (source === 'cluster') return ownsClusterKey(allowed, String(key), snap); // v2.769(점검 R4-D5-4): split('|') → 최장 프리픽스
    if (source === 'vc') return allowed.has(String(key));
    if (source === 'esxi' || source === 'host') return allowed.has(hostVc.get(String(key)));
    if (source === 'idrac') {
      if (!idracIds) {
        let servers = analysisServersWithRemote(req) || [];
        servers = servers.filter((x) => x.vcenterId && allowed.has(x.vcenterId));
        idracIds = new Set(servers.map((x) => String(x.id)));
      }
      return idracIds.has(String(key));
    }
    return false;
  };

  // 상한까지만 받는다. 넘은 것은 capped 로 **밝힌다**(조용히 자르지 않는다).
  const targets = [];
  for (const it of raw) {
    if (targets.length >= TEMP_SPARK_MAX) { base.capped = true; break; }
    const key = String(it?.key ?? '').trim();
    const source = String(it?.source ?? '').trim();
    if (!key) { base.skipped += 1; continue; }
    const metric = sparkMetricFor(source, { detail });
    if (!metric) { base.skipped += 1; base.series[key] = null; continue; }
    // v2.601 AUTHZ-2601-04: 비-admin 은 가린 iDRAC id(토큰)를 보낸다 — 원문 id 로 되돌려 조회하고 응답 키는 받은 그대로.
    let dbKey = key;
    if (source === 'idrac' && key.startsWith(MASK_TOKEN_PREFIX)) {
      if (!idracAll) idracAll = (analysisServersWithRemote(req) || []).map((x) => String(x.id));
      dbKey = resolveMaskedToken(key, idracAll) || '';
      if (!dbKey) { base.skipped += 1; base.series[key] = null; continue; }
    }
    targets.push({ key, dbKey, source, metric });
  }

  const since = Date.now() - hours * 3_600_000;
  let db = null;
  try { db = await getMetricsDb(); } catch (e) {
    console.warn('[toolsCapacity] 온도 스파크 DB 열기 실패 — 전 키 null:', e?.message);
  }
  const isMock = snap.source === 'mock';
  for (const t of targets) {
    if (!ownsKey(t.source, t.dbKey)) {
      // 존재 은닉 — 조회하지 않고 '없음' 으로 답한다(오류가 아니다).
      base.series[t.key] = null;
      base.skipped += 1;
      continue;
    }
    let metric = t.metric;
    let points = [];
    const read = (m) => {
      if (!db) return [];
      try { return db.history(m, t.dbKey, since, bucketMs, hours + 1) || []; } catch (e) {
        console.warn('[toolsCapacity] 온도 스파크 조회 실패 — 이 키만 null:', m, e?.message);
        return [];
      }
    };
    points = read(metric);
    // detail 인데 흡기 계열이 비어 있으면 최고 센서로 한 번 더 — **실제로 쓴 메트릭을 적는다**.
    if (points.length === 0) {
      const alt = sparkMetricFallback(metric);
      if (alt) { const p2 = read(alt); if (p2.length) { metric = alt; points = p2; } }
    }
    if (points.length < 2 && isMock) {
      // 데모 합성 — history 라우트와 같은 결정적 곡선(실데이터가 아님을 응답에 밝힌다).
      base.synthesized = true;
      const b = 26 + (hash(t.key) % 8);
      points = [];
      for (let i = hours; i >= 0; i -= 1) {
        const ts = Date.now() - i * bucketMs;
        const v = b + 3 * Math.sin(ts / (6 * 3_600_000)) + 1.2 * Math.sin(ts / 3_600_000) + (hash(t.key + i) % 3);
        points.push({ ts, avg: Number(v.toFixed(1)), max: Number((v + 2).toFixed(1)) });
      }
    }
    base.metricByKey[t.key] = metric;
    base.series[t.key] = points.length >= 2 ? points : null;   // 점 1개로는 선을 그릴 수 없다
  }
  res.json(base);
});

// 데이터스토어 용량 추세/예측 — ds_usedgb 히스토리로 선형회귀 → 가득 찰 예상일.
/**
 * 디스크 트렌드(v2.446) — 용량 리포트 › 디스크 트렌드. "할당(프로비저닝)·사용·회수 가능" 의
 * 현재 구성 + 기간별 시계열 + 판정·근거·참고 문서. 정의·판정은 tools/diskTrend.js(순수).
 *
 * 시계열 출처: 샘플러가 vCenter 별 독립 DB(vmperfDb)에 적재한 집계 — 용량/사용(ds_*_vc, v2.377)과
 * VM 디스크(vm_disk_*, vm_snap_gb, v2.446). 전체('')는 _all.db. /tools/waste/history 와 같은 scope 규칙:
 * 범위 제한 계정은 전체 합계를 볼 수 없고(범위 밖 포함), 범위 밖 vCenter 는 빈 결과(존재 은닉).
 *
 * query: vcenterId(생략=전체) · days(1~1830, 기본 30) · bucket(hour|day|week, 기본 auto)
 */
api.get('/tools/capacity/disk-history', requirePerm('tools'), async (req, res) => {
  const snap = store.get();
  const vcId = String(req.query.vcenterId || '');
  const days = Math.max(1, Math.min(1830, Number(req.query.days) || 30));
  const allowed = scopedVcenterIds(req.user, snap);
  if (allowed) {
    if (!vcId) return res.status(403).json({ ok: false, reason: '전체 합계 트렌드는 전체 범위 계정만 조회할 수 있습니다. vCenter 를 선택하세요.' });
    if (!allowed.has(vcId)) return res.json({ ok: true, vcenterId: vcId, days, bucketMs: 0, points: [], breakdown: null, analysis: null });
  }
  if (vcId && !(snap.vcenters || []).some((v) => v.id === vcId)) {
    return res.json({ ok: true, vcenterId: vcId, days, bucketMs: 0, points: [], breakdown: null, analysis: null });
  }
  const since = Date.now() - days * 86_400_000;
  const BUCKET = { hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000 };
  // 153회차: 자기 키만 — `BUCKET['constructor']` 는 상속된 함수라 참이었다(위 ownBucketMs 머리말).
  const bucketMs = ownBucketMs(BUCKET, req.query.bucket)
    || (days <= 3 ? 3_600_000 : days <= 60 ? 6 * 3_600_000 : days <= 400 ? 86_400_000 : 7 * 86_400_000);
  const limit = bucketMs <= 3_600_000 ? 3000 : 1500;

  const scoped = scopeSlice(snap, req.user, vcId || undefined);
  const policy = diskTrendPolicyFromEnv();
  const breakdown = diskBreakdown(scoped.vms, scoped.datastores, { policy });

  const METRICS = [...VMPERF_DISK_METRICS, ...VMPERF_VMDISK_METRICS];
  let points = [];
  let collectedSince = { ds: null, vm: null };
  let synthesized = false;
  try {
    const series = await Promise.all(METRICS.map((m) => vmperfHistory(vcId, m, since, bucketMs, limit)));
    const byTs = new Map();
    METRICS.forEach((m, i) => {
      for (const p of series[i] || []) {
        let e = byTs.get(p.ts); if (!e) { e = { ts: p.ts }; byTs.set(p.ts, e); }
        e[m] = p.avg;
      }
    });
    // v2.630(감사 DATA2630-01): 회수 가능 = 정지 VM 디스크 + **전원 켜진 VM 의 스냅샷**(vm_snap_on_gb). 정지 VM 의 스냅샷 델타는
    //   정지 디스크(committed)에 이미 들어 있으므로 전체 스냅샷(vm_snap_gb)을 더하면 두 번 센다 — 같은 화면의 현재값
    //   (breakdown.reclaim.totalGB, diskTrend.snapshotReclaimGB)과 추이 마지막 점이 다른 숫자를 말했다. 새 계열이 없는
    //   **과거 점**은 고칠 수 없으므로 옛 합(off + 전체 스냅샷)을 두되 reclaimLegacy 로 표시하고 개수·구간을 응답에 싣는다.
    points = [...byTs.values()].sort((a, b) => a.ts - b.ts).map(diskHistoryPoint);
    const [m1, m2] = await Promise.all([vmperfMeta(vcId, 'ds_cap_gb_vc'), vmperfMeta(vcId, 'vm_disk_prov_gb')]);
    collectedSince = { ds: m1.firstTs ?? null, vm: m2.firstTs ?? null };
  } catch (e) { console.warn('[toolsCapacity] 시계열 조회 실패 — 빈 배열로 응답(감사 B8):', e?.message); points = []; }

  // 데모(mock): 실 시계열이 없으므로 현재 구성에서 되감은 **합성** 추이를 만들어 화면 동작을 보여준다.
  // 응답에 synthesized 를 달아 화면이 '데모 합성 데이터' 로 표시한다(실데이터로 오인 방지).
  if (snap.source === 'mock' && breakdown.ds.capGB > 0) {
    synthesized = true;
    const n = Math.max(2, Math.min(400, Math.round(days * 86_400_000 / bucketMs)));
    const b = breakdown;
    const g = 0.0006 + (hash(vcId || 'all') % 5) * 0.0002; // 일 증가율(용량 대비)
    points = [];
    for (let i = n; i >= 0; i--) {
      const ts = Date.now() - i * bucketMs;
      const back = (i * bucketMs) / 86_400_000;
      const f = Math.max(0.5, 1 - g * back);
      const wob = 1 + 0.01 * Math.sin(i / 3);
      const used = b.ds.usedGB * f * wob; const vmUsed = b.vm.committedGB * f * wob;
      const off = b.reclaim.off.gb * (0.8 + 0.2 * Math.abs(Math.sin(i / 7)));
      const snW = 0.6 + 0.4 * Math.abs(Math.cos(i / 5));
      const sn = b.reclaim.snap.gb * snW;
      // v2.630(DATA2630-01): 합성도 실계열과 같은 정의 — 회수 가능의 스냅샷 항은 정지 VM 에 속하지 않은 몫(breakdown 의 reclaimGB)만.
      const snOn = (b.reclaim.snap.reclaimGB ?? b.reclaim.snap.gb) * snW;
      points.push({ ts, dsCapGB: b.ds.capGB, dsUsedGB: Math.round(used), provGB: Math.round(b.vm.provGB * (0.97 + 0.03 * f)), usedGB: Math.round(vmUsed), offGB: Math.round(off), snapGB: Math.round(sn * 10) / 10, snapOnGB: Math.round(snOn * 10) / 10, reclaimGB: Math.round((off + snOn) * 10) / 10 });
    }
    collectedSince = { ds: points[0].ts, vm: points[0].ts };
  }

  const analysis = analyzeDiskTrend({ points, breakdown, days, policy });
  // v2.630(DATA2630-01): 옛 정의(정지 VM 스냅샷을 두 번 셈)로 남은 과거 점의 개수·구간 — 화면 각주가 말한다(조용한 혼합 금지).
  const legacyPts = points.filter((p) => p.reclaimLegacy);
  const reclaimLegacy = legacyPts.length ? { points: legacyPts.length, from: legacyPts[0].ts, to: legacyPts[legacyPts.length - 1].ts } : null;
  res.json({ ok: true, vcenterId: vcId || 'all', days, bucketMs, collectedSince, synthesized, points, breakdown, analysis, reclaimLegacy });
});

/**
 * 데이터스토어 용량 예측 — GET /tools/capacity-forecast
 *
 * ⚠⚠ v2.672 운영 장애(2026-10-01): 이 라우트가 이벤트 루프를 **64~70초씩 반복해서** 멈춰 포탈 전체가 응답하지 않았다
 * (stallwatch 스택 `metrics/db.js implHistory` ← 이 라우트, 힙 16~18% — 메모리 문제가 아니었다). 원인·규칙은
 * `tools/dsGrowth.js` 머리말에 있다. 요약:
 *  · 증가율은 **롤업만** 읽는다(원본 폴백 금지) — 예전 `db.history(...)` 는 롤업 도입 이전 원본이 남은 현장에서
 *    데이터스토어마다 원본 약 17만 행을 집계했다(원본 보존 기본 5년 · ds_usedgb 는 분마다 저장).
 *  · 증가율은 스냅샷과 무관한 15분 캐시(동시 계산 1건) — memo 키가 스냅샷 시각이라 30초마다 새 계산이 겹쳐 시작됐다.
 *  · 시간 기준 양보(개수 기준 '100개마다' 는 한 건이 느리면 아무것도 못 막는다).
 * 이 라우트에서 `db.history(` 를 다시 부르지 말 것 — test/capForecast2672.test.js 가 소스와 실제 호출 둘 다 고정한다.
 *
 * (v2.503 기록) '전 키 1쿼리 병합' 은 이 스키마에서 2.3배 느렸다(1,563ms → 3,586ms) — 키별 PK 선탐색이 맞다.
 */
api.get('/tools/capacity-forecast', requirePerm('tools'), (req, res) => memoJson(req, res, 'capacity-forecast', async (snap) => {
  const vcId = req.query.vcenterId;
  const allowed = scopedVcenterIds(req.user, snap);
  const all = snap.datastores || [];
  const dss = all.filter((d) => (!allowed || allowed.has(d.vcenterId)) && (!vcId || d.vcenterId === vcId));
  const mock = snap.source === 'mock';
  // 전 데이터스토어 한 벌로 센다(범위와 무관 — 범위는 바로 위 dss 에서 이미 골랐다). 첫 호출·첫 수집 직후에만 계산을 기다린다.
  const growth = await dsGrowthFor(all.map((d) => d.id));
  // v3.32: 항목 계산은 tools/capacityForecastItems.js 하나(정기 점검 보고 리더와 같은 계산 — 판정 코어 하나).
  const items = forecastItems(dss, growth, { mock });
  const growthInfo = { source: 'rollup', windowDays: growth.windowDays, at: growth.at, stale: growth.stale, refreshing: growth.refreshing, error: growth.error };
  // v3.22.0: ?summary=1 — 법인별 줄 + 법인별 상위 N(Hypervisor 분석 화면 · dscfg/summary.js). 게이트(tools · toolGate 'capacity-forecast')와 범위(allowed)는 위 그대로 ·
  //   항목(소진 예상일 · 합성 여부)도 위에서 만든 것 그대로 센다. mock · synthesized 표시를 그대로 싣는다. memo 열쇠는 URL 이라 원본과 다른 칸이다.
  if (isSummaryQuery(req.query)) {
    const vcs = (snap.vcenters || []).filter((v) => (!allowed || allowed.has(v.id)) && (!vcId || v.id === vcId));
    const vcName = new Map(vcs.map((v) => [v.id, v.name || v.id]));
    const sm = capacityForecastSummaryByVc(items, { vcenters: vcs }, { vcName, topN: SUMMARY_TOP_N });
    return { summary: true, tool: 'capacity-forecast', scope: vcId || 'all', mock, synthesized: items.some((x) => x.synthesized), ...sm, growth: growthInfo };
  }
  // 추세의 근거(정직): 롤업만 · 기준 시각 · 오래됐는지 · 계산 오류. 롤업 도입 이전 구간은 쓰지 않는다(항목의 growthSince 가 첫 점).
  return { scope: vcId || 'all', mock, items, growth: growthInfo };
}, { ttlMs: 30_000, extraKey: scopeKey(req.user, store.get()) }));

/**
 * 고아 VMDK 후보 — 대상 데이터스토어 목록. GET /tools/orphan-vmdk/datastores?vcenterId=
 *
 * 스캔은 데이터스토어 1개씩 라이브로 돌리므로(무겁다), 먼저 '어디를 볼지' 를 고르게 한다.
 * 스냅샷 집계라 빠르다. scope 를 먼저 적용한다(요청 필터보다 먼저 — 상위 규칙).
 * 엣지 수집(site) vCenter 는 중앙에서 직접 접속이 안 되므로 스캔 가능 여부를 미리 알린다
 * (누르고 나서 실패하는 것보다 목록에서 미리 밝히는 쪽이 정직하다).
 */
api.get('/tools/orphan-vmdk/datastores', requirePerm('tools'), (req, res) => memoJson(req, res, 'orphan-vmdk-ds', (snap) => {
  const vcId = req.query.vcenterId ? String(req.query.vcenterId) : '';
  const allowed = scopedVcenterIds(req.user, snap);
  const cfg = loadVcenterConfig().vcenters;
  const byVc = new Map(cfg.map((v) => [v.id, v]));
  const items = (snap.datastores || [])
    .filter((d) => (!allowed || allowed.has(d.vcenterId)) && (!vcId || d.vcenterId === vcId))
    .map((d) => {
      const vc = byVc.get(d.vcenterId);
      // 중앙이 직접 SOAP 로 붙을 수 있어야 스캔이 된다. 엣지 위임(site) 은 접속 정보가 없다.
      const scannable = !!vc && vc.collectMode !== 'site';
      return {
        id: d.id, name: d.name, vcenterId: d.vcenterId, type: d.type,
        capacityGB: d.capacityGB, usedGB: d.usedGB, freeGB: d.freeGB, usagePct: d.usagePct,
        scannable,
        notScannableReason: scannable ? '' : (vc ? '엣지 위임(site) 수집 vCenter 는 중앙에서 데이터스토어를 직접 탐색할 수 없습니다.' : 'vCenter 접속 정보가 없습니다.'),
      };
    })
    .sort((a, b) => (b.usedGB || 0) - (a.usedGB || 0));
  return { scope: vcId || 'all', mock: snap.source === 'mock', total: items.length, items };
}, { ttlMs: 30_000, extraKey: scopeKey(req.user, store.get()) }));

/**
 * 고아 VMDK 스캔 — GET /tools/orphan-vmdk?datastoreId=...&recentHours=24
 *
 * 사용자 요청: "VMDK 같은 파일이 VM에 연결되지 않은 상태인지 찾아내는 기능".
 * 데이터스토어 파일 목록과 **그 데이터스토어를 쓰는 VM 전부의 `layoutEx.file`** 을 대조한다.
 * 판정은 `tools/orphanVmdk.js`(순수·테스트 고정), 실행은 `vcenter/orphanScan.js`.
 *
 * ⚠ 이 라우트는 **삭제 기능을 제공하지 않는다**(의도적). 판정은 이 vCenter 인벤토리 기준이라
 * 공유 데이터스토어·FCD·미등록 VM 등 '멀쩡히 쓰는 파일' 이 소유자 없이 보일 수 있다.
 * 응답의 `sharedDatastoreWarning`·`confidence` 를 화면에서 지우지 말 것 — 오삭제를 막는 장치다.
 *
 * 단건 id 를 직접 받으므로 vCenter 단위 scope 를 별도 검사하고 **범위 밖은 404**(존재 은닉).
 * 라이브 탐색 태스크를 최대 90초 기다리는 정상 장기 요청이라 `perfExpectSlow` 를 세운다.
 */
api.get('/tools/orphan-vmdk', requirePerm('tools'), async (req, res) => {
  res.locals.perfExpectSlow = true;
  const dsId = String(req.query.datastoreId || '');
  const snap = store.get();
  const ds = (snap.datastores || []).find((d) => d.id === dsId);
  if (!ds || !inUserScope(req.user, snap, ds.vcenterId)) {
    return res.status(404).json({ ok: false, reason: '데이터스토어를 찾을 수 없습니다.' });
  }
  // 보류 창(시간) — 화면이 조절한다. 0 은 '보류 판정 끔'(명시적 선택).
  // 111회차: `Number(x) || 0` 은 못 읽은 값(?recentHours=abc · 빈 값)을 0 = '보류 끔' 으로 만들었다 — 판정은 orphanRecentHours.
  const recentHours = orphanRecentHours(req.query.recentHours);
  try {
    res.json({ ok: true, ...(await scanOrphanDisks(dsId, { recentHours })) });
  } catch (e) {
    // v2.742(VC-03 후속): 비활성·점검중·엣지 위임·인증 정지로 로그인하지 않았으면 409 + 사유 필드(skipReason·authStopped).
    //   502 로 바꿔 보내면 웹이 재시도해 같은 막힘을 세 번 보고하고, 무엇이 막았는지도 사라진다(형제 /datastores/:id/browse 와 같은 규칙).
    if (e.status === 409) return res.status(409).json({ ok: false, reason: e.message, ...onDemandErrorFields(e) });
    res.status(e.status === 404 ? 404 : e.status === 503 ? 503 : 502).json({ ok: false, reason: e.message, ...codeOf503(e) });   // 503 그대로(랙 17회차 F3)
  }
});
}

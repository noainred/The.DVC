import { Router } from 'express';
import { registerStatusTools } from './admin/statusTools.js';
import { registerApiKeys } from './admin/apiKeys.js';
import { registerUsers } from './admin/users.js';
import { registerDeployLlm } from './admin/deployLlm.js';
import { registerCentralIpam } from './admin/centralIpam.js';
import { registerCentralTokens } from './admin/centralTokens.js';
import { registerGpuGuest } from './admin/gpuGuest.js';
import { registerVcenters } from './admin/vcenters.js';
import { registerOpsSettings } from './admin/opsSettings.js';
import { registerNsxImport } from './admin/nsxImport.js';
import { registerIdracCore } from './admin/idracCore.js';
import { registerIdracTrend } from './admin/idracTrend.js'; // v2.660: 특수 기능 › iDRAC 통합 추이
import { registerBmAssets } from './admin/bmAssets.js'; // v3.45: 물리서버 자산 원장 · 펌웨어 기준
import { registerIdracScan } from './admin/idracScan.js';
import { registerCollectorsDc } from './admin/collectorsDc.js';
import { registerHorizonAssign } from './admin/horizonAssign.js';
import { registerBackupNetSec } from './admin/backupNetSec.js';
import { wrapAsyncRouter } from '../util/asyncRoute.js';
import { registerNfsMounts } from './admin/nfsMounts.js'; // Edge NFS 마운트(v2.299)
import { registerMail } from './admin/mail.js';         // 공용 메일 발송 설정(v2.454)
import { registerToolCategories } from './admin/toolCategories.js'; // 특수 기능 카테고리(v2.455)
import { registerDirUsage } from './admin/dirUsage.js'; // 폴더 사용량 Top-N 리포트(v2.454)
import { registerHostAccess } from './admin/hostAccess.js'; // 호스트 접근 제어(SSH/웹/OS 방화벽, v2.485)
import { registerPwRotate } from './admin/pwrotate.js'; // 서버 관리자 비밀번호 일괄 변경(v3.92)
import { registerPerfMonitor } from './admin/perfMonitor.js'; // v2.498: 설정 › 서버 성능 측정
import { registerLocalCollector } from './admin/localCollector.js'; // 2026-12-16 로컬 수집 프로세스(설계 cpu-stability R3-B)
import { registerCollectWorkers } from './admin/collectWorkers.js'; // 2026-12-16 수집 작업자(설계 multi-process 1단계)
import { registerSecurityCheck } from './admin/securityCheck.js'; // v2.500: 설정 › 보안 자가진단
import { registerLogAnalysis } from './admin/logAnalysis.js'; // v2.583: 설정 › 로그 › 로그 분석(개선점 도출)
import { registerPeerTrust } from './admin/peerTrust.js'; // 2026-10-09 S-01·S-02: 설정 › 장비 신뢰(SSH 호스트키·TLS 인증서)
import { registerVeeam } from './admin/veeam.js'; // v2.751: 설정 › 백업 › Veeam 백업 서버
import { registerVeeamEm } from './admin/veeamEm.js'; // v2.788: 설정 › Veeam 백업 서버 › Enterprise Manager
import { registerHypervAdmin } from './admin/hyperv.js'; // v3.133: 설정 › 인프라 › Hyper-V 등록·관리
import { registerUsageAdmin } from './admin/usage.js'; // v2.913: 설정 › 사용자 › 기능 사용 현황
import { registerSettingsStatus } from './admin/settingsStatus.js'; // v2.916: 설정 메뉴 상태 배지(미설정 · 꺼짐 · 주의 · 새 버전)
import { registerSecfeed } from './admin/secfeed.js'; // v3.79: 보안 자료 꾸러미(받기 · 가져오기 · 앞 판으로 — 관리자 + 전체 범위)
import { registerEdgeMove } from './admin/edgeMove.js'; // 결정 D7(2026-12-19): 설정 › 엣지 › 담당 엣지 이관

// 관리자 API 집계 라우터 — v2.285.0 대형 파일 분할.
// 도메인 구현은 ./admin/*.js 로 이동. ⚠️ register 호출 순서 = 라우트 등록 순서(Express 매칭 순서).
// 특히 iDRAC 정적 라우트(scan-result 등)가 /idrac/:id 보다 먼저 등록돼야 한다
// (idracRouteOrder.test.js 가 런타임으로 검증). adminOnly·requireSettingsOwner 는 admin/shared.js.
export const adminRouter = Router();
// v2.574 BUG-03: express 4 는 async 핸들러의 throw 를 잡지 않아 그 요청이 **응답 없이
// 매달린다**(소켓 fd 가 잡힌다). 라우트를 등록하기 **전에** 감싸 전역 에러 핸들러로 보낸다.
// ⚠ 라우트 등록보다 아래로 옮기지 말 것 — 그 뒤에 등록된 것만 보호된다.
wrapAsyncRouter(adminRouter);
registerStatusTools(adminRouter);
registerApiKeys(adminRouter);            // 설정 › 연동 키(외부 포탈용 API 키, v2.562)
registerUsers(adminRouter);
registerDeployLlm(adminRouter);
registerCentralIpam(adminRouter);
registerCentralTokens(adminRouter);
registerGpuGuest(adminRouter);
registerVcenters(adminRouter);
registerOpsSettings(adminRouter);
registerNsxImport(adminRouter);
registerIdracTrend(adminRouter);    // v2.660 — '/idrac/trend/*' 가 '/idrac/:id/…' 보다 먼저여야 한다
registerIdracCore(adminRouter);
registerIdracScan(adminRouter);
registerCollectorsDc(adminRouter);
registerHorizonAssign(adminRouter);
registerBackupNetSec(adminRouter);
registerNfsMounts(adminRouter);
registerMail(adminRouter);
registerToolCategories(adminRouter);
registerDirUsage(adminRouter);
registerHostAccess(adminRouter);
registerPwRotate(adminRouter);
registerPerfMonitor(adminRouter);   // v2.498: 요청 지연·이벤트 루프 정체·hang 로그
registerLocalCollector(adminRouter); // 2026-12-16: vCenter 수집을 같은 서버의 두 번째 프로세스로(R3-B)
registerCollectWorkers(adminRouter); // 2026-12-16: vCenter · VM 수집을 포탈이 띄우는 작업자 프로세스로(multi-process 1단계)
registerSecurityCheck(adminRouter); // v2.500: 지금 이 서버의 보안 상태(과거 스냅샷이 아닌 실측)
registerLogAnalysis(adminRouter);   // v2.583: 로그 → 개선점(누적·버퍼·저널·붙여넣기·엣지)
registerPeerTrust(adminRouter);     // 2026-10-09 S-01·S-02: 장비 신뢰 지문 승인·거부·정책
registerVeeam(adminRouter);         // v2.751: Veeam 백업 서버 등록·연결 시험·지금 읽기
registerVeeamEm(adminRouter);       // v2.788: Veeam Enterprise Manager 등록·연결 시험·지금 수집
registerHypervAdmin(adminRouter);  // v3.133: Hyper-V 등록 · 접속 시험 · 지금 수집(관리자 + 전체 범위)
registerUsageAdmin(adminRouter);   // v2.913: 기능 사용 현황(조회 · 설정 · 지우기 — 설정 소유자)
registerSettingsStatus(adminRouter); // v2.916: 설정 메뉴 상태 배지(설정 소유자 · 파일·메모리 값만)
registerBmAssets(adminRouter);     // v3.45: 물리서버 자산 원장(보증 · 계약) CSV · 펌웨어 기준 지정(관리자 · 전체 범위)
registerEdgeMove(adminRouter);     // 결정 D7: 스토리지 · SAN · PDU · Veeam · CVP 담당 엣지 일괄 이관(관리자 · 전체 범위 · 관리자 판본)
registerSecfeed(adminRouter);      // v3.79: 보안 자료 꾸러미(설계 docs/design/secfeed-bundle)

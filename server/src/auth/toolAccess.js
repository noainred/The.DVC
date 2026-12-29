/**
 * auth/toolAccess.js — 특수 기능 '도구별 접근'(toolsDenied) 의 **서버 집행** (v2.447, 감사 S2).
 *
 * 문제: 관리자가 '설정 › 사용자 관리 › 특수 기능 도구별 접근' 에서 도구를 거부해도 그 목록은
 * 프론트(`web/src/api.js toolAllowed`)에서만 쓰였다. 서버에는 참조 코드가 한 줄도 없어
 * curl 로 `/api/tools/<도구>` 를 직접 부르면 그대로 200 이 나왔다 — 관리자는 화면에서
 * '차단됨' 을 보고 통제가 걸린 줄 오인한다(무음 실패). server/CLAUDE.md 의
 * "기능 권한은 서버가 진실의 원천, 프론트는 UX 게이팅일 뿐" 을 정면으로 위반한 상태였다.
 *
 * 설계(가용성 우선):
 *  · 경로 첫 세그먼트 → 도구 키 매핑에 **확실한 것만** 등재한다. 매핑에 없는 경로는 통과시킨다 —
 *    잘못된 매핑으로 정상 사용자를 막는 쪽이 더 큰 사고다(모르면 막지 않는다).
 *  · 확장자(.csv/.json/.xlsx)는 떼고 매칭한다(`/tools/ipam.csv` = ipam).
 *  · admin 은 항상 통과(roleToolsDenied 가 admin 에 빈 배열을 준다).
 *  · 거부 응답은 기존 403 형태를 유지한다 — 프론트 ErrorBox 가 AccessDenied 로 자동 전환하려면
 *    `{error:'forbidden', requiredPerm}` 계약이 필요하다(CLAUDE.md 프론트 규칙).
 *
 * 이름 규약(v2.613 CATALOG2613-12): **새 도구의 `/api/tools/<세그먼트>` 첫 세그먼트는 카탈로그 키(`k`)와 같다.**
 *   세그먼트≠키 인 항목은 `LEGACY_SEGMENT_KEYS` 에 고정된 옛 것뿐이고(키 불변 규약 때문에 못 바꾼다),
 *   그 밖의 항목이 세그먼트≠키 로 추가되면 테스트(test/audit2613a.test.js)가 깨진다 — 표를 늘리지 말 것.
 *   매핑이 없는 `/api/tools` 세그먼트는 `UNMAPPED_TOOL_SEGMENTS` 에 **사유와 함께** 선언한다(같은 테스트가 라우터
 *   스택을 열거해 대조한다 — 선언 없이 새 세그먼트를 만들면 그 도구는 거부해도 서버가 막지 않는데 아무도 모른다).
 */
import { trimTrailingSlashes } from '../util/trimSlashes.js'; // v2.611: 선형 끝 '/' 제거 단일 소스
import { roleToolsDenied, userToolAllowed, effectiveToolAccess } from './permissions.js';

/**
 * 라우트 경로 첫 세그먼트 → 프론트 도구 키(`web/src/views/specialToolsList.js` 의 k).
 * 이름이 다른 것만 주의: deep-search→deepsearch, duplicate-ips→dupip, esxi-temp→esxitemp,
 * guest-os→guestos, network-check→net-check, rightsize→rightsizing, sanswitch→san-switch,
 * storage→storage-mon, thin-vms→thinvms, vm-finder→vmfinder.
 * 의도적 제외(도구 화면 전용이 아니거나 키가 불분명): ip-ping(VM 상세에서 사용), vclogs.
 * v2.506 에서 제외 목록에서 빠진 것: `report/*` 는 리포트별로 **두 세그먼트**를 보는 별도 표
 * (TOOL_PATH2_KEYS)로 매핑했고, `service-check`·`vmware-config` 는 각각 한 화면 전용임을
 * 확인해 이 표에 넣었다.
 */
export const TOOL_PATH_KEYS = Object.freeze({
  'bm-storage': 'bm-storage',
  'server-info': 'server-info',   // v3.25 서버 정보(서버 접속 2단계 — /tools/server-info · /tools/server-info/read)
  'server-cmd': 'server-cmd',     // v3.30 서버 명령 실행(프리셋 — /tools/server-cmd · preview · output · run)
  'os-security': 'os-security',   // v3.78 OS 보안 점검(/tools/os-security · checks · check · targets · target · runs · service · settings · run)
  capacity: 'capacity',
  // ⚠ v2.506 수정: 예전에는 이 세그먼트를 `'capacity-forecast'` 키로 매핑했는데, `/tools/capacity-forecast`
  // 를 실제로 부르는 화면은 **`forecast`**(용량 추세/예측, CapacityTools.jsx:102)다. UI 키
  // `capacity-forecast`(용량 고갈 예측)는 `/tools/report/capacity` 를 쓴다(ToolsReports.jsx:302).
  // 즉 거부하면 **엉뚱한 화면이 막히고** 정작 `forecast` 는 안 막히는 상태였다.
  'capacity-forecast': 'forecast',
  credentials: 'credentials',
  cvp: 'cvp',                        // CvpTool.jsx 전용(v2.608) — Arista CloudVision 네트워크 스위치
  'net-path': 'net-path',            // NetPathTool.jsx 전용(v3.88) — 통신 경로 점검(서버 → 통신 상대 → 경로 홉 드롭 · 법인 현황 · 세그먼트 = 키)
  curuser: 'curuser',                // '현재 사용자'(v2.520) — CurrentUsers.jsx 전용 엔드포인트
  // v2.613(CATALOG2613-03): 같은 화면(CurrentUsers.jsx — '전체(합집합)'·'VDI' 탭)이 쓰는 형제 경로 둘이 매핑에 없어
  //   `curuser` 를 거부해도 세 탭 중 둘이 그대로 동작했다(관리 화면은 '서버 집행' 이라 말했다). 둘 다 CurrentUsers 전용임을
  //   grep 으로 확인(HorizonSessionsPanel/Settings 는 CurrentUsers.jsx 에서만 import).
  'current-users': 'curuser',        // /tools/current-users/combined — Windows ∪ VDI 합집합(v2.525)
  'horizon-sessions': 'curuser',     // /tools/horizon-sessions* — Horizon(VDI) 세션 탭·설정(v2.525)
  'deep-search': 'deepsearch',
  'duplicate-ips': 'dupip',
  esxi: 'esxi',
  'esxi-temp': 'esxitemp',
  gpu: 'gpu',
  'gpu-alloc': 'gpu-alloc',          // v2.857 'GPU 할당율'(GpuAllocTree.jsx 전용 — 세그먼트 = 키)
  'guest-disk': 'guest-disk',
  'guest-partition': 'guest-partition', // v2.749 게스트 파티션 사용률 경보(GuestPartTool.jsx)
  'guest-os': 'guestos',
  hardware: 'hardware',
  hba: 'hba',
  insights: 'insights',
  ipam: 'ipam',
  'license-expiry': 'license-expiry',
  'core-license': 'core-license',
  'vm-tags': 'vm-tags',
  licenses: 'licenses',
  'network-check': 'net-check',
  // v2.506 추가 — 전용 엔드포인트를 가진(= 다른 도구와 공유하지 않는) 도구들. 공유 엔드포인트를
  // 한 도구에 묶으면 그 엔드포인트를 쓰는 **다른 화면이 같이 막힌다**(가장 위험한 실수).
  'orphan-vmdk': 'orphanvmdk',       // OrphanVmdk.jsx 전용(v2.505)
  'part-faults': 'part-faults',      // PartFaults.jsx 전용(v2.547) — 물리 부품 장애 기록·알림
  'disk-bad': 'disk-bad',            // DiskBadTool.jsx · iDRAC 상세 '디스크 이력' 탭 전용(v3.8.0) — 디스크 배드 섹터 이력
  'edge-log': 'edge-log',            // EdgeLog.jsx 전용(v2.549) — 엣지 로그·진행상태(adminOnly)
  'edge-log-local': 'edge-log',      // 〃 이 포탈 자신의 로그(경로를 `/:agent` 와 섞지 않기 위해 분리)
  'bm-usage': 'bm-usage',            // BmUsage.jsx 전용(v2.550) — 베어메탈 사용률
  'corp-usage': 'corp-usage',
  'svc-inventory': 'svc-inventory', // SvcInventory.jsx 전용(v2.887) — 서비스 인벤토리(조회·쓰기 연산·CSV)
  'bm-folders': 'bm-folders',        // BmFolders.jsx 전용(v2.984) — 물리서버 폴더(조회·찾기·쓰기 연산·CSV)
  'power-total': 'power-total',      // PowerTotal.jsx 전용(v2.664) — 전체 소비 전력(서버·네트워크·스토리지)        // CorpUsage.jsx 전용(v2.625) — 법인별 서버 사용량(전체·물리·가상화)
  'link-check': 'link-check',        // LinkCheck.jsx 전용(v2.552) — 중앙↔엣지·vCenter 통신 점검(adminOnly)
  'portal-check': 'portal-check',    // PortalCheck.jsx 전용(v2.560) — 토큰 점검(adminOnly+fullScope)
  'comm-map': 'comm-map',            // CommMap.jsx 전용(v2.584) — 통신 지도(중앙↔엣지 시각화, adminOnly+fullScope)
  'svc-status': 'svc-status',        // SvcStatusTool.jsx 전용(v3.54) — 포탈 서비스 상태 모니터링(adminOnly+fullScope · 등록부 주소:포트 TCP 감시)
  'xfer-speed': 'xfer-speed',        // XferSpeedTool.jsx 전용(v2.735) — 법인 간 전송 속도(adminOnly+fullScope)
  'isilon-onefs': 'isilon-onefs',       // IsilonOnefsTool.jsx 전용(v3.89.0) — 아이실론 OneFS 내장 메뉴(adminOnly+fullScope · 변경은 super_admin)
  'focus-mon': 'focus-mon',          // FocusMonTool.jsx 전용(v2.976) — 집중 모니터링(adminOnly+fullScope · 쓰기는 조회·쓰기 전체 범위)
  'isilon-dirusage': 'isilon-dirusage', // IsilonDirUsageTool.jsx 전용(v2.736) — 아이실론 디렉터리 사용량(adminOnly+fullScope)
  'data-flow': 'data-flow',          // DataFlow.jsx 전용(v2.587) — 데이터 흐름 지도(포탈 사이 전 경로, adminOnly+fullScope)
  'device-flow': 'device-flow',      // DeviceFlow.jsx 전용(v2.588) — 3단 지도(장비 → 엣지 → 메인, adminOnly+fullScope)
  'service-check': 'davinci-svc',    // DavinciChecks.jsx ServiceCheck 전용
  'vmware-config': 'vmware-backup',  // DavinciChecks.jsx VmwareConfigBackup 전용
  pdu: 'pdu',
  rack: 'rack',                      // 랙 실장도(RackTool.jsx 전용 — 세그먼트 = 키 · 설계 docs/design/rack-elevation)
  relaycheck: 'relaycheck',
  relaytopo: 'relaytopo',
  rightsize: 'rightsizing',
  rma: 'rma',
  sanswitch: 'san-switch',
  'san-flow': 'san-flow',            // v2.935(C-②) SAN 플로우 모니터(SanFlowTool.jsx 전용 — 세그먼트 = 키)
  'san-storage': 'san-storage',      // v2.948 SAN 스토리지 성능(SanStorageTool.jsx 전용 — 세그먼트 = 키 · 설계 docs/design/san-storage-perf)
  'ps-inspect': 'ps-inspect',        // v2.965 PowerScale 장비 점검(PsInspectTool.jsx 전용 — 세그먼트 = 키 · 설계 docs/design/powerscale-inspection)
  'periodic-report': 'periodic-report', // v3.32 정기 점검 보고(PeriodicReport.jsx 전용 — 세그먼트 = 키 · 설계 docs/design/periodic-report)
  'secret-scan': 'secret-scan',
  'serial-lookup': 'serial-lookup',
  snapshots: 'snapshots',
  solutions: 'solutions',
  storage: 'storage-mon',
  // v2.531: 스토리지 증가량은 **전용 엔드포인트**다(/tools/storage-growth*) — 'storage' 와
  // 묶으면 증가량만 막고 싶을 때 모니터링 화면까지 같이 막힌다(반대도 마찬가지).
  'storage-growth': 'storage-growth',
  // v2.789: 스토리지 사용량 보고서(일간·주간·월간 표 · 비교 · 예약 메일) — 증가량과 따로 막을 수 있게 전용 키.
  'storage-usage': 'storage-usage',
  'asset-mail': 'asset-mail',       // 인프라 자산 주간 메일(AssetMailTool.jsx 전용 — adminOnly + 전체 범위)
  'offline-export': 'offline-export', // v3.86 오프라인 포함 전체 내보내기(OfflineExportTool.jsx 전용 — adminOnly · 범위 계정은 자기 vCenter 만)
  'thin-vms': 'thinvms',
  threats: 'threats',
  'vm-clone': 'vm-clone',
  'bareos-backup': 'bareos-backup',  // v2.820 Bareos VM 백업(BareosBackupTool.jsx)
  'bareos-summary': 'bareos-summary', // v2.828 Bareos 통합 현황(BareosSummaryTool.jsx — 조회 전용 · adminOnly 아님)
  'bareos-detail': 'bareos-detail',   // v2.828 Bareos 법인별 현황(BareosDetailTool.jsx — 조회 전용 · adminOnly 아님)
  'vm-export': 'vm-export',
  'vm-finder': 'vmfinder',
  'vm-track': 'vm-track',
  'vm-hygiene': 'vm-hygiene',        // VmHygieneTool.jsx 전용(v2.698) — VM 구성 점검·스냅샷 정책
  'host-hygiene': 'host-hygiene',    // HostHygieneTool.jsx 전용(v2.699) — ESXi 호스트 구성·보안 점검
  'storage-paths': 'storage-paths',  // StoragePathsTool.jsx 전용(v2.700) — 데이터스토어 운영·멀티패스·vSAN
  'vm-changes': 'vm-changes',        // VmChangesTool.jsx + VM 상세의 이동·변경 칸(v2.702) — 화면이 toolAllowed 를 먼저 본다
  'vm-lifecycle': 'vm-lifecycle',    // VmLifecycleTool.jsx 전용(v2.706 C5)
  'contention': 'contention',        // ContentionTool.jsx + VM·호스트 상세의 경합·지연 칸은 스냅샷 값만 그려 이 경로를 부르지 않는다(v2.706 C2·C3)
  'vm-availability': 'vm-availability', // VmAvailabilityTool.jsx 전용(v2.707 C6)
  'backup-summary': 'backup-summary', // BackupSummaryTool.jsx 전용(v2.779 백업 메뉴)
  'backup-detail': 'backup-detail',   // BackupDetailTool.jsx 전용(v2.779 백업 메뉴)
  'backup-em': 'backup-em',           // BackupEmTool.jsx 전용(v2.788 Veeam EM 탭)
  'backup-run': 'backup-run',         // BackupRunTool.jsx 전용(v2.818 백업 실행 — adminOnly · 설정은 전체 범위만)
  'cost-showback': 'cost-showback',   // CostShowbackTool.jsx 전용(v2.707 C11) — 단가 저장은 admin + 전체 범위
  'migration-readiness': 'migration-readiness', // MigrationReadinessTool.jsx 전용(v2.707 C7)
  'cluster-check': 'cluster-check',  // ClusterCheckTool.jsx + VM·호스트 상세의 클러스터 칸(v2.701) — 화면이 toolAllowed 를 먼저 본다
  'vm-dns': 'vm-dns',                // VmDnsTool.jsx 전용(v2.696) — VM 이 쓰는 DNS 서버·정책·도달성·변경 이력
  vmtools: 'vmtools',
  waste: 'waste',
  // v2.510: 실시간 스파이크 수집(로컬 리포트 섹션·설정·순위) — Optimization(waste) 리포트의 부속 API.
  vmseries: 'waste',
});

/**
 * **두 세그먼트** 매핑(v2.506) — 첫 세그먼트만으로는 구분할 수 없는 경로를 위한 표.
 *
 * 왜 필요한가: `/tools/report/*` 한 세그먼트가 리포트 도구 **10개**를 서비스한다. 첫 세그먼트만
 * 보는 매처로는 `/tools/report/health`(일일 헬스체크)와 `/tools/report/zombies`(좀비 리소스)를
 * 구분할 수 없어, 10개 도구 전부가 서버 집행 대상에서 빠져 있었다(관리자는 화면에서 '차단됨' 을
 * 보지만 curl 은 200 — 이 모듈이 v2.447 에 없애려 한 바로 그 '무음 실패' 가 남아 있었다).
 *
 * 한 세그먼트 표보다 **먼저** 조회한다(최장 접두 우선). 각 항목은 웹에서 그 경로를 부르는 화면이
 * 하나뿐임을 확인한 것만 넣는다(ToolsReports.jsx 의 컴포넌트 ↔ 경로가 1:1 임을 확인).
 */
export const TOOL_PATH2_KEYS = Object.freeze({
  'report/health': 'daily-health',
  'report/snapshot-age': 'snapshot-age',
  'report/zombies': 'zombie-vms',
  'report/certs': 'cert-expiry',
  'report/rightsizing': 'rightsizing',
  'report/capacity': 'capacity-forecast',
  'report/alerts': 'alert-channels',
  'report/compliance': 'compliance-report',
  'report/changes': 'change-history',
  'report/unprotected': 'unprotected-vms',
  // 전용 하위경로만 — 같은 도구가 공용 `/tools/vm-track` 도 쓰므로 '부분 집행' 으로 선언한다(아래).
  // v2.613(CATALOG2613-03): StorageTrackTool.jsx **전용**인 ds-list·ds-pivot·ds-series-all 을 더했다(예전 선언 "ds-* 만 막힌다" 는
  //   ds-change-log 하나만 사실이었다). ⚠ `ds-series`(Datastores.jsx DsTrendModal — 가드 없음) · `ds-top`(V4 Storage.jsx) ·
  //   `ds-changes`(VmTrackTool.jsx)는 **공유** 경로라 넣지 않는다 — 넣으면 storage-track 거부가 그 화면들을 같이 막는다.
  'vm-track/ds-change-log': 'storage-track',
  'vm-track/ds-list': 'storage-track',
  'vm-track/ds-pivot': 'storage-track',
  'vm-track/ds-series-all': 'storage-track',
});

/**
 * 세그먼트≠키 인 **옛** 항목(v2.613 CATALOG2613-12 — 머리말의 이름 규약). 키(`k`)는 permissions.json 의 toolsDenied 값·
 * 딥링크·집행 매핑이라 바꿀 수 없고, 라우트 세그먼트는 화면·엣지·문서가 쓰고 있어 바꾸지 않는다. 그래서 이 집합은
 * **줄어들 수는 있어도 늘어나서는 안 된다** — 새 도구는 세그먼트 = 키 로 만든다(테스트가 두 표와 대조).
 */
export const LEGACY_SEGMENT_KEYS = Object.freeze(new Set([
  'capacity-forecast', 'deep-search', 'duplicate-ips', 'esxi-temp', 'guest-os', 'network-check', 'orphan-vmdk', 'edge-log-local',
  'service-check', 'vmware-config', 'rightsize', 'sanswitch', 'storage', 'thin-vms', 'vm-finder', 'vmseries',
  // v2.613 에 매핑한 CurrentUsers 형제 경로(라우트는 v2.525 부터 있었다 — 새 세그먼트가 아니다).
  'current-users', 'horizon-sessions',
]));

/**
 * `/api/tools/<세그먼트>` 중 **의도적으로** 매핑하지 않는 것(v2.613 CATALOG2613-03). 매핑에 없는 경로는 통과한다(모르면 막지
 * 않는다 — 머리말)이므로, 여기 없는 세그먼트가 라우터에 생기면 '거부해도 서버가 막지 않는데 아무도 모르는' 상태다 →
 * test/audit2613a.test.js 가 실제 `api` 라우터 스택을 열거해 대조한다. 사유는 실제 호출부를 열어 확인한 것.
 */
export const UNMAPPED_TOOL_SEGMENTS = Object.freeze({
  'ip-ping': 'VM·호스트 상세(components/EntityDetail.jsx)가 쓰는 공용 도달성 확인 — 특수 기능 카드 키가 없고, 한 도구에 묶으면 상세 화면이 같이 막힌다',
  vclogs: 'vCenter 로그 조회는 상단 메뉴 화면(ChecksLogs)이 쓴다 — 특수 기능 카드 키가 없다',
  groups: '특수 기능 헤더의 클러스터·폴더 콤보가 쓰는 공용 목록(ToolPanel) — 도구마다 쓴다',
  'host-export': 'vCenter 화면 ‘호스트 및 클러스터’ 탭의 엑셀 내려받기(v2.802) — 특수 기능 카드 키가 없다. 묶음마다 그 기능의 도구 키(host-hygiene·cluster-check)를 라우트가 issueFor 로 직접 본다',
});

/**
 * 세그먼트 정규화 — 확장자 제거 + **소문자화**(v2.506, 적대적 검증 지적).
 *
 * ⚠ 소문자화가 없으면 이 게이트 전체가 무력화된다: Express 는 `case sensitive routing` 기본 false 라
 * `/api/Tools/Ipam` 이 **라우트에는 그대로 도달**하는데, 표의 키는 전부 소문자여서 조회가 빗나가
 * `toolKeyForPath` 가 null 을 돌려준다(= 검사 안 함). 대문자 한 글자로 거부목록을 지나간다.
 * 라우팅이 대소문자를 무시하므로 소문자 정규화는 **과차단을 만들지 않는다** — 방향이 안전하다.
 * (v2.500 C-1 이 `req.path ===` 정확 비교로 뚫렸던 것과 같은 계열의 실수다.)
 */
/**
 * `/api/tools` **밖**에 있지만 **한 도구 화면만** 쓰는 전용 엔드포인트(v2.506 검증 반영).
 *
 * v2.506 초판은 이 둘을 `ENFORCE_OTHER_ROUTER`("각자 requirePerm/adminOnly 로 보호됨")로 적어
 * 뒀는데, 실제로 열어 보니 **둘 다 기능 권한 게이트가 없었다** — `routes/api/searchNotes.js:11`
 * `/search/nl` 과 `routes/api/inventory.js:332` `/top` 은 authMiddleware + requireEnrolled +
 * 데이터 scope(`applyFilters`/`scopedVcenterIds`)만 지난다. 사유가 거짓이면 관리자가 '차단됨' 을
 * 보고 막힌 줄 오인하는 v2.447 의 무음 실패가 그대로 재현된다.
 *
 * 그래서 문구만 고치지 않고 **실제로 막는다**: 두 경로는 각각 한 화면만 쓴다(확인:
 * `/search/nl` → `web/src/views/tools/AiSearch.jsx:55`, `/top` → `web/src/views/Explore.jsx:59`)
 * — 즉 오차단 위험이 없다. 여러 화면이 공유하는 경로(`/datastores` 등)는 여기에 넣지 말 것
 * (`dsusage` 가 그래서 ENFORCE_SHARED 다).
 */
export const TOOL_EXACT_PATHS = Object.freeze({
  '/search/nl': 'aisearch',
  '/top': 'explore',
});

/** 전체 경로 정규화(정확 일치용) — 소문자 + 확장자 제거 + 끝 슬래시 제거. */
// v2.602(감사 SEC2602-04 — 실측 약 0.19s/요청): /\/+$/ 는 '/' 수만 개 경로에서 위치마다 끝까지 훑어 O(n²) 였다.
// 끝 슬래시는 뒤에서 한 번만 센다(선형).
export const stripPath = (pathname) => {
  const raw = trimTrailingSlashes(String(pathname || '').split(/[?#]/)[0].toLowerCase());
  return raw.replace(/\.(csv|json|xlsx|xls|txt)$/i, '') || '/';
};
const stripExt = (seg) => String(seg || '').replace(/\.(csv|json|xlsx|xls|txt)$/i, '').toLowerCase();

/**
 * `/ipam.csv?x=1` · `ipam/settings` → 'ipam' · `/report/health` → 'daily-health'.
 * 매핑에 없으면 null(= 검사 안 함 — 오차단 방지. 모듈 머리말 참조).
 * **두 세그먼트 표를 먼저** 본다(최장 접두 우선) — 안 그러면 `/report/*` 가 전부 'report' 로 뭉친다.
 */
export function toolKeyForPath(pathname) {
  const segs = String(pathname || '').replace(/^\/+/, '').split(/[?#]/)[0].split('/').filter(Boolean);
  if (!segs.length) return null;
  if (segs.length >= 2) {
    const two = `${stripExt(segs[0])}/${stripExt(segs[1])}`;
    if (TOOL_PATH2_KEYS[two]) return TOOL_PATH2_KEYS[two];
  }
  return TOOL_PATH_KEYS[stripExt(segs[0])] || null;
}

/**
 * 이 역할이 이 경로를 쓸 수 있는가. 거부면 사유 객체, 허용이면 null.
 * @param {string} role  req.user.role (인증 비활성 환경은 호출부가 대체 역할을 넘긴다)
 * @param {string} pathname  `/tools` 하위 경로(예: '/ipam.csv')
 */
export function toolAccessIssue(actor, pathname) {
  const key = toolKeyForPath(pathname);
  if (!key) return null;                       // 매핑 없는 경로는 이 게이트의 대상이 아니다
  return issueFor(actor, key);
}

/**
 * 도구 키 하나에 대한 거부 판정(v2.555) — **판정은 `permissions.userToolAllowed` 하나가 소유**하고
 * 이 함수는 사유 문구만 만든다. 두 곳이 각자 `mode === 'allow'` 를 해석하면 '화면은 숨겼는데
 * API 는 열려 있는' 상태가 생긴다(v2.536 실제 사고와 같은 유형).
 *
 * ⚠ 첫 인자는 **사용자 객체**(`{username, role}`)다. 문자열이면 역할로 본다 — 기존 호출부·테스트
 *   하위호환이며, 그 경우 사용자 재정의는 **적용되지 않는다**(username 이 없으므로). 새 호출부는
 *   반드시 `req.user` 를 넘길 것 — 넘기지 않으면 사용자별 제한이 조용히 무시된다.
 * ⚠ **사유를 한 문구로 덮지 않는다**: '허용 목록에 없음' 과 '거부 목록에 있음' 은 관리자가 고칠
 *   자리가 다르다(사용자 재정의 / 역할 거부목록).
 */
export function issueFor(actor, key) {
  const a = (typeof actor === 'string') ? { role: actor } : (actor || {});
  if (a.role === 'admin') return null;
  if (userToolAllowed(a, key)) return null;
  const eff = effectiveToolAccess(a);
  const reason = eff.mode === 'allow'
    // ⚠ 조사(은/는·이/가)를 키에 붙이지 말 것 — 도구 키의 마지막 글자가 영문이라 받침 유무를
      //   알 수 없고 '...ipam 은' 처럼 어색해진다. 괄호 뒤에 조사를 붙이는 형태로 쓴다.
      ? `이 계정은 관리자가 지정한 기능만 사용할 수 있습니다 — 허용 목록에 이 기능(${key})이 없습니다.`
    : `이 기능(${key})에 대한 접근이 관리자 설정으로 차단되어 있습니다.`;
  return { tool: key, reason, mode: eff.mode };
}

/**
 * `/api/tools` 밖의 전용 엔드포인트용 — 전체 경로(api 마운트 기준)를 정확 일치로 본다.
 * 접두 일치가 아니라 **정확 일치**다: `/top` 은 막되 `/top-something` 은 건드리지 않는다.
 */
export function exactToolAccessIssue(actor, pathname) {
  const key = TOOL_EXACT_PATHS[stripPath(pathname)];
  if (!key) return null;
  return issueFor(actor, key);
}

/**
 * 도구 게이트 미들웨어 팩토리(v2.506 검증 반영).
 *
 * 예전에는 이 6줄이 `routes/api.js` 안에 **인라인**으로 두 번 들어가 있었다. 그래서 회귀
 * 테스트가 api.js 를 문자열로 grep 하는 수밖에 없었고, 미들웨어 순서가 바뀌거나 두 번째
 * 마운트가 빠져도 테스트는 그대로 통과했다. 팩토리로 빼면 **실제 미들웨어를 express 앱에
 * 마운트해 403 을 확인**할 수 있다(test/audit2506.test.js).
 *
 * @param {object} o
 * @param {(req:any)=>string} o.roleOf  req → 역할. 인증 비활성 환경의 대체 역할 결정은 호출부
 *   (routes/api.js)가 한다 — 이 모듈이 auth/auth.js 를 import 하면 순환이 생긴다.
 * @param {(req:any)=>({username?:string,role?:string})} [o.userOf]  req → 사용자(v2.555).
 *   ⚠⚠ **이것을 넘기지 않으면 사용자별 제한이 조용히 무시된다** — 역할만으로 판정하므로
 *   '스토리지만 허용' 같은 설정이 서버에서 집행되지 않는다(= 메뉴만 숨김 = 접근제어 아님,
 *   v2.536 실제 사고). 기본값은 `roleOf` 로 만든 역할 객체이고, `routes/api.js` 는 `req.user` 를
 *   넘긴다. 회귀 테스트가 실제 express 앱에 마운트해 403 을 확인한다.
 * @param {(actor:any,pathname:string)=>({tool:string,reason:string}|null)} [o.issueOf]
 *   기본은 `/tools` 하위 경로용 `toolAccessIssue`. 전용 엔드포인트용은 `exactToolAccessIssue`.
 */
export function toolGate({ roleOf, userOf = null, issueOf = toolAccessIssue }) {
  toolGateMiddleware.gate = Object.freeze({ kind: 'tool' }); // v2.614 아키텍처 점검 태그(auth.js requireRole 참조)
  return toolGateMiddleware;
  function toolGateMiddleware(req, res, next) {
    const actor = userOf ? userOf(req) : { role: roleOf(req) };
    const issue = issueOf(actor, req.path);
    if (!issue) return next();
    // 403 본문 계약 — 프론트 ErrorBox 가 AccessDenied 로 자동 전환하는 근거(CLAUDE.md 프론트 규칙).
    // v2.555: `toolMode` 를 함께 싣는다 — '역할이 막았다'(deny)와 '허용 목록에 없다'(allow)는
    // 사용자가 관리자에게 요청할 내용이 다르므로 화면이 구분해 말해야 한다(무음 실패 금지).
    return res.status(403).json({
      error: 'forbidden', requiredPerm: [`tool:${issue.tool}`], reason: issue.reason, toolMode: issue.mode || '',
    });
  }
}

/* ──────────────────────────────────────────────────────────────────────────────
 * 집행 커버리지(v2.506) — "왜 이 도구는 서버가 못 막는가" 를 **선언으로 남긴다**
 *
 * 2026-09-13 감사 미해결 #5 는 "UI 도구 78개 vs 서버 매핑 37개 → 41개 미매핑" 이었다.
 * 실제로 확인해 보니 그 41개는 성격이 다르다 — 다수는 `/api/tools/*` 를 **아예 쓰지 않아서**
 * 이 게이트(`api.use('/tools', …)`, routes/api.js:43)의 범위 밖이다. 그 경로들은 각자
 * `requirePerm`/`adminOnly` 로 보호된다(도구 거부목록과는 다른 축).
 *
 * 그래서 이 표는 **가려운 곳을 정직하게 적는 장치**다:
 *  · 전용 엔드포인트가 있으면 매핑해서 실제로 막는다(위 두 표).
 *  · 못 막는 것은 **사유와 함께 선언**한다. 관리자가 '차단됨' 을 보고 막힌 줄 오인하는
 *    무음 실패를 없애는 것이 v2.447 이 이 모듈을 만든 이유이고, 아직 41개에 남아 있었다.
 *  · 선언에도 없고 매핑에도 없는 키가 생기면 **테스트가 깨진다**(test/audit2506.test.js) —
 *    새 도구를 추가하면서 이 구멍을 조용히 넓히지 못하게 한다.
 *
 * 각 사유는 실제 코드를 열어 확인한 것이다(추측 금지 — 틀리면 관리자가 잘못된 판단을 한다).
 */
export const ENFORCE_OTHER_ROUTER = 'other-router';   // /api/tools 밖 라우터 — 그 라우터의 requirePerm/adminOnly 가 보호한다
export const ENFORCE_SHARED = 'shared-endpoint';      // 전용 엔드포인트가 없다 — 분리하면 다른 도구가 같이 막힌다
export const ENFORCE_PARTIAL = 'partial';             // 전용 하위경로만 막힌다(공유 데이터는 계속 나온다)
export const ENFORCE_NO_API = 'no-api';               // 외부 링크이거나 미구현(막을 API 자체가 없다)

/** 도구 키 → [분류, 사유]. 분류는 위 상수. */
export const TOOL_ENFORCEMENT_NOTES = Object.freeze({
  // --- /api/tools 밖 라우터(각자 requirePerm/adminOnly 로 보호됨) ---
  // aisearch·explore 는 v2.506 검증에서 **게이트가 없는 것으로 확인**되어 TOOL_EXACT_PATHS 로
  // 실제 집행 대상이 됐다(위 표 주석) — 여기에 사유를 남기지 않는다(남기면 거짓 선언이 된다).
  'codex-check': [ENFORCE_OTHER_ROUTER, '/api/admin/codex-check(adminOnly)'],
  pwrotate: [ENFORCE_OTHER_ROUTER, '/api/admin/pwrotate/*(adminOnly · 전체 범위 · 설정 소유자 등급 · 상태 변경과 값 열람은 본인 OTP)'],
  'edge-tokens': [ENFORCE_OTHER_ROUTER, '/api/admin/collectors · /api/admin/central/agent-tokens* · /api/admin/central/token-apply/*(adminOnly·fleetOnly · 적용·회수는 requireSettingsOwner) — v2.827 설정 하위 탭에서 독립 도구로'],
  // ⚠ v2.506 검증 정정: 예전 사유는 '/api/datastores(inv.datastores)' 였는데 `inv:datastores` 는
  //   memoJson **캐시 이름**이고(routes/api/inventory.js:305) 그 라우트에는 requirePerm 이 없다.
  //   데이터 scope(applyFilters+scopeKey)만 걸린다. 게다가 대시보드·콘솔·V3 가 같이 쓰는 공용
  //   경로라 도구 하나 때문에 막을 수 없다 → SHARED 로 정직하게 분류한다.
  'real-os': [ENFORCE_OTHER_ROUTER, '/api/admin/os-scan(adminOnly)'],
  // v2.613(CATALOG2613-03) 정정: 예전 사유 '/api/admin/nsx/managers(adminOnly)' 는 관리 화면 경로였다 — Nsx.jsx 의 **주** API 는
  //   `/api/nsx`(requirePerm('inv.nsx'))이고 카탈로그도 perm:'inv.nsx' 로 그 경계를 보존한다.
  nsx: [ENFORCE_OTHER_ROUTER, "/api/nsx(requirePerm('inv.nsx')) · 관리 경로 /api/admin/nsx/managers(adminOnly)"],
  powermap: [ENFORCE_OTHER_ROUTER, '/api/insights/power-breakdown(insights 권한)'],
  'idrac-trend': [ENFORCE_OTHER_ROUTER, '/api/admin/idrac/trend/* · /api/admin/idrac/:id/trend(adminOnly · CSV 는 data.csv)'], // v2.660
  serveranalysis: [ENFORCE_OTHER_ROUTER, '/api/admin/idrac/* · /api/admin/datacenters(adminOnly)'],
  'physical-servers': [ENFORCE_OTHER_ROUTER, '/api/admin/idrac/physical-board · /detail(adminOnly · 범위 절단 — v3.100 물리서버 관리)'],
  fleet: [ENFORCE_OTHER_ROUTER, '/api/insights/fleet(insights 권한)'],
  'nic-speed': [ENFORCE_OTHER_ROUTER, '/api/admin/idrac/nic-speed(adminOnly)'],
  'nic-models': [ENFORCE_OTHER_ROUTER, '/api/admin/idrac/nic-models(adminOnly)'],
  topo3d: [ENFORCE_OTHER_ROUTER, '/api/insights/graph(insights 권한)'],
  'insights-hub': [ENFORCE_OTHER_ROUTER, '/api/insights/*(insights 권한) — v2.592 에 상단 탭에서 옮겨 온 화면'],
  'capacity-advisor': [ENFORCE_OTHER_ROUTER, '/api/capacity/*(routes/capacity.js:22 capacityRouter.use(adminOnly))'],
  'svcmon-config': [ENFORCE_OTHER_ROUTER, "/api/svcmon/*(v2.506 부터 requirePerm('svcmon'))"],
  'net-traffic': [ENFORCE_OTHER_ROUTER, '/api/admin/net/*(adminOnly)'],
  roomtemp: [ENFORCE_OTHER_ROUTER, '/api/admin/room-temp(adminOnly)'],
  portaldb: [ENFORCE_OTHER_ROUTER, '/api/admin/portal-db(adminOnly)'],
  'mail-diag': [ENFORCE_OTHER_ROUTER, '/api/admin/mail(adminOnly)'],
  'api-approvals': [ENFORCE_OTHER_ROUTER, '/api/admin/api-keys/requests(adminOnly · vCenter 범위 — v3.141 연동 요청 승인)'],
  'dir-usage': [ENFORCE_OTHER_ROUTER, '/api/admin/dir-usage(adminOnly)'],
  shutdown: [ENFORCE_OTHER_ROUTER, '/api/admin/emergency-stop(adminOnly)'],
  // v2.506 검증 정정: 두 라우터로 갈린다 — 조회/미리보기는 /api/provision/*
  //   (routes/api/provision.js:14 requirePerm('vm.provision')), 잡 생성·저장본 변경은
  //   /api/admin/provision/*(routes/admin/opsSettings.js:158 adminOnly).
  vmprovision: [ENFORCE_OTHER_ROUTER, "/api/provision/*(requirePerm('vm.provision')) · /api/admin/provision/*(adminOnly)"],
  'agent-scans': [ENFORCE_OTHER_ROUTER, '/api/admin/assignments(adminOnly)'],
  'login-fails': [ENFORCE_OTHER_ROUTER, '/api/admin/security/login-fails(adminOnly)'],
  'net-issues': [ENFORCE_OTHER_ROUTER, '/api/admin/security/net-issues(adminOnly)'],

  // --- 전용 엔드포인트가 없다(공유) ---
  dsusage: [ENFORCE_SHARED, '/api/datastores 를 대시보드·콘솔·V3 가 함께 쓴다 — 이 도구 때문에 막으면 그 화면들이 같이 빈다. 하위 /api/admin/datacenters 는 adminOnly 로 보호됨'],
  vcversion: [ENFORCE_SHARED, "/api/tools/solutions 를 'solutions' 도구와 공유 — 분리하면 그 도구가 같이 막힌다"],

  // --- 부분 집행 ---
  // v2.613(CATALOG2613-03) 정정: 예전 문장 "ds-* 만 막힌다" 는 표에 ds-change-log 하나뿐이라 거짓이었다 — 실제 목록으로 적는다.
  'storage-track': [ENFORCE_PARTIAL, "전용 하위경로(/tools/vm-track/ds-change-log · ds-list · ds-pivot · ds-series-all)만 막힌다. 공용 /tools/vm-track 과 다른 화면이 함께 쓰는 ds-series(데이터스토어 추이 모달)·ds-top(V4 스토리지)·ds-changes(VM 수량 추이)는 'vm-track' 도구 것이라 계속 응답한다"],

  // --- 막을 API 가 없다 ---
  'service-hub': [ENFORCE_NO_API, '외부 포탈 링크(새 탭) — 이 포탈의 API 를 쓰지 않는다'],
  diskadd: [ENFORCE_NO_API, '미구현(준비 중)'],
  backup: [ENFORCE_NO_API, '미구현(준비 중) — 실제 백업은 설정 화면의 settings 권한으로 보호된다'],
  massdeploy: [ENFORCE_NO_API, '미구현(준비 중)'],
});

/** 서버가 실제로 막을 수 있는 도구 키 집합(두 표의 값). */
export function enforcedToolKeys() {
  return new Set([...Object.values(TOOL_PATH_KEYS), ...Object.values(TOOL_PATH2_KEYS), ...Object.values(TOOL_EXACT_PATHS)]);
}

/**
 * UI 도구 키 목록을 받아 집행 커버리지를 판정한다(순수).
 * `undeclared` 가 비어 있지 않으면 **그 도구는 거부해도 서버가 막지 않는데 아무도 그 사실을
 * 모르는 상태**다 — 테스트가 이것을 0 으로 고정한다.
 */
export function toolCoverage(uiKeys = []) {
  const enforced = enforcedToolKeys();
  const out = { enforced: [], partial: [], declared: [], undeclared: [] };
  for (const k of uiKeys) {
    const note = TOOL_ENFORCEMENT_NOTES[k];
    if (note && note[0] === ENFORCE_PARTIAL) { out.partial.push({ key: k, kind: note[0], why: note[1] }); continue; }
    if (enforced.has(k)) { out.enforced.push(k); continue; }
    if (note) { out.declared.push({ key: k, kind: note[0], why: note[1] }); continue; }
    out.undeclared.push(k);
  }
  return out;
}

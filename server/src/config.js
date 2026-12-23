import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reqTimeoutMs } from './util/envTimeout.js';   // v2.605 TIM2605-04: 요청 시한 env 정규화(무의존 leaf 모듈 — v2.613 DEPS2613-01 에 util/ 로 이동)
import { tlsModeFromEnv } from './security/tlsMode.js';
import { fileMissing } from './util/fileMissing.js';   // 134회차: '정말 없는가'(ENOENT 만) — fs 만 쓰는 leaf
import { corruptOnlyReason } from './util/registryCore.js';   // 등록부 공용 판정 — 손상 보존본만 남았는가(util 안에서만 가져온다 — 순환 없음)
import { safeLoadText } from './util/atomicWrite.js';   // v2.744(적대적 검토 VC 후속): 로드 오류 원문(JSON.parse 조각 = 파일 내용)을 콘솔에 찍지 않는다(무의존 leaf)   // 2026-10-09 S-02: 장비 TLS 검증 모드(무의존 leaf 모듈)
import { resolveConfigDir } from './util/configDir.js';   // v3.78: 설정 폴더 계산 하나(보안 서비스도 이것만 불러온다)

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// GitHub Releases '롤링' 자산(versions.json + 설치/업그레이드 번들)이 있는 base.
// release 워크플로가 'downloads' 태그에 자산을 업로드하므로 ${base}/versions.json,
// ${base}/<파일> 이 그대로 자산을 가리킨다. 사내 미러는 UPGRADE_REMOTE_BASE로 override.
const DEFAULT_REMOTE_BASE =
  'https://github.com/noainred/The.DVC/releases/download/downloads';

/**
 * Central configuration for the portal backend.
 *
 * DATA_SOURCE controls where infrastructure data comes from:
 *   - "mock"  : always use generated demo data (default, runs anywhere)
 *   - "live"  : only query the real vCenters listed in config/vcenters.json
 *   - "auto"  : try live; for any vCenter that fails, fall back to mock
 */
// ─── 통합 엣지 모드 (EDGE_MODE=all) ────────────────────────────────────────
// 엣지에 이 3개만 설정하면 전 기능이 켜진다:
//   EDGE_MODE=all  CENTRAL_URL=http://중앙:4000  EDGE_TOKEN=공유토큰
// 활성 내용: 수집기 export(COLLECTOR_TOKEN=EDGE_TOKEN) · 위임 스캔/핑/캡처/로그 워커 ·
// 사이트 인벤토리 push · live 수집(DATA_SOURCE=live) · 중앙발 자동 업그레이드(/dl) ·
// 부팅 시 중앙 자동 등록(수집 서버 수동 추가 불필요). 개별 env를 명시하면 그 값이 우선.
// 주의: EDGE_TOKEN은 CENTRAL_TOKEN과 달리 이 인스턴스의 /api/central 엔드포인트를 열지
// 않는다(엣지가 또 다른 중앙이 되는 부작용 없음) — 엣지에서는 EDGE_TOKEN 사용을 권장.
// 숫자 env 파서 — 명시된 유한 숫자면 그 값(0 포함), 아니면 기본값. `Number(x) || d`는
// 0을 falsy로 흘려 "0=비활성" 계약을 깨므로(주기 0으로 끄기 불가) 이 헬퍼로 통일한다.
// v2.618(BUG-1): 빈 문자열(`KEY=`)은 **미지정**이다 — `Number('') === 0` 이라 예전엔 빈 줄 하나가 엣지 pull·iDRAC 스캔을 끄고(0 = 끔)
//   iDRAC 동시성을 1 로 만들었다(portal.env 예제의 주석을 풀고 값을 비우면 그렇게 된다). retentionEnv 와 같은 규칙.
const numEnv = (raw, def) => { if (raw == null || String(raw).trim() === '') return def; const n = Number(raw); return Number.isFinite(n) ? n : def; };
// 보존일 전용(v2.583 감사 #24): '0 = 전부 보관' 계약을 지킨다 — `Number(x) || d` 는 0 을 기본값으로 되돌려
// 문서가 약속한 keep-all 이 조용히 prune 이 됐다(IDRAC/TEMP/PING 3곳 실측). 빈 문자열(`KEY=`)은 0 이 아니라
// **미지정**이다 — `Number('') === 0` 이라 그대로 두면 빈 줄 하나가 '무제한 보관' 으로 둔갑한다.
const retentionEnv = (raw, def) => numEnv(raw, def); // v2.618: numEnv 가 빈 값을 미지정으로 본다(같은 규칙)
// v2.599 T2599-02: env 주기값은 setInterval 로 곧장 간다 — Node 는 2^31−1ms(약 24.8일)를 넘거나 0 이하·NaN 인 지연을
// **1ms** 로 바꿔 경고 한 줄만 남기고 루프를 돈다(실측: AGENT_SCAN_INTERVAL_MS=2592000000 → 12초에 중앙 요청 7,752회).
// 주기 env 는 전부 이 헬퍼로 [min, MAX_TIMER_MS] 에 가둔다. 0 이하·비숫자는 기본값(끄기가 문서화된 키는 offOrIntervalMs).
export const MAX_TIMER_MS = 2_147_000_000;
export const clampIntervalMs = (n, def, min = 1_000) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return def;
  return Math.min(MAX_TIMER_MS, Math.max(min, v));
};
// '0 이하 = 끔' 이 문서화된 키(COLLECTOR_PULL_INTERVAL_MS · IDRAC_SCAN_INTERVAL_MS) — 0 이하는 0(끔), 양수는 상·하한.
export const offOrIntervalMs = (n, min = 1_000) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.min(MAX_TIMER_MS, Math.max(min, v));
};

const EDGE_ALL = (process.env.EDGE_MODE || '').trim().toLowerCase() === 'all';
// 2026-12-16 로컬 수집 프로세스(설계 docs/design/cpu-stability R3-B): 중앙과 **같은 서버**에서 vCenter 수집만 맡는 두 번째 인스턴스.
//   packaging/offline/local-collector.sh 가 portal.env 에 LOCAL_COLLECTOR=1 을 넣는다. 켜지면 ① 127.0.0.1 에만 연다
//   ② 자동 업그레이드를 끈다(앱 디렉터리를 중앙과 같이 쓴다 — 업그레이드는 중앙 몫) ③ 중앙 '수집 서버' 자기등록을 하지 않는다
//   ④ 앱 디렉터리의 버전이 바뀌면(중앙이 업그레이드) 스스로 끝나 서비스 관리자가 새 코드로 다시 띄운다(upgrade/followAppVersion.js).
const LOCAL_COLLECTOR = ['1', 'true'].includes(String(process.env.LOCAL_COLLECTOR || '').trim().toLowerCase());
const EDGE_TOKEN = process.env.EDGE_TOKEN || process.env.CENTRAL_TOKEN || '';
const EDGE_CENTRAL_URL = (process.env.CENTRAL_URL || '').replace(/\/+$/, '');

/**
 * DB 저장 디렉터리(v2.379) — 대용량 시계열 DB 를 CONFIG_DIR 밖의 큰 볼륨에 둘 수 있게 한다.
 * CONFIG_DIR/db-location.json 의 { dbDir } 를 읽는다(마이그레이션 스크립트가 기록).
 * ⚠ 개별 *_DB_PATH env 가 있으면 **env 가 우선**한다 — 명시 설정을 덮지 않는다.
 * dbLocation.js 를 import 하면 순환 참조가 되므로 여기서 파일을 직접 읽는다(기동 시 1회).
 */
function readDbDir() {
  const cfgDir = resolveConfigDir();
  const file = path.join(cfgDir, 'db-location.json');
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const v = j && j.dbDir ? String(j.dbDir).trim() : '';
    return v || null;
  } catch (e) {
    // v2.451: 예전에는 모든 예외를 조용히 삼켜 null 을 돌려줬다. 그래서 마이그레이션 스크립트가
    // 소유권을 잘못 잡아 이 파일을 못 읽는 경우(EACCES)에도 아무 흔적 없이 **옛 경로로 폴백**했고,
    // 관리자는 "복사·검증 완료" 만 보고 성공했다고 믿었다. '파일 없음'(정상)과 그 외를 구분한다.
    if (e && e.code !== 'ENOENT') {
      console.error(`[db-location] ${file} 을(를) 읽지 못해 **기본 경로(CONFIG_DIR)로 폴백**합니다: ${safeLoadText(e)}`);
      console.error('[db-location] DB 경로를 옮겼다면 이 상태에서는 적용되지 않습니다 — 파일 권한(서비스 계정 읽기 가능)을 확인하세요.');
    }
    return null;
  }
}
const DB_DIR = readDbDir();
/** DB 파일 경로 — 설정된 dbDir 이 있으면 그 아래, 없으면 CONFIG_DIR. */
const dbFile = (name) => path.join(DB_DIR || resolveConfigDir(), name);

export const config = {
  port: Number(process.env.PORT) || 4000,
  localCollector: LOCAL_COLLECTOR,
  // 리슨 주소 — 비우면 예전처럼 모든 인터페이스. 로컬 수집 프로세스는 127.0.0.1(밖에서 닿지 않게).
  listenHost: (process.env.LISTEN_HOST || (LOCAL_COLLECTOR ? '127.0.0.1' : '')).trim(),
  dataSource: (process.env.DATA_SOURCE || (EDGE_ALL ? 'live' : 'mock')).toLowerCase(),
  // 통합 엣지 모드 여부(로깅/자기등록 판단용).
  edgeAll: EDGE_ALL,
  // Where user config (vcenters.json / users.json / upgrade.json) is read/written.
  // Defaults to the app's server/config; set CONFIG_DIR (e.g. /etc/vmware-portal)
  // to keep it OUTSIDE the app dir so upgrades never touch it.
  configDir: resolveConfigDir(),
  // 설정된 DB 저장 디렉터리(null = configDir 사용). db-location.json 에서 읽는다(v2.379).
  dbDir: DB_DIR,
  // How often (ms) the collector refreshes the aggregated snapshot.
  pollIntervalMs: clampIntervalMs(Number(process.env.POLL_INTERVAL_MS) || 30_000, 30_000, 5_000),
  // vCenter(SOAP·REST·게스트 파일 전송·VM 복제)·iDRAC/OME·NSX(NSX_TLS_REJECT_UNAUTHORIZED 미설정 시) 의 인증서 검증 모드
  // (2026-10-09 검토 S-02 — 사용자 승인 기본값 전환. 판정은 security/tlsTrust.js):
  //   미설정 = 'verify'(CA 체인[시스템 루트 + CONFIG_DIR/tls-ca-bundle.pem] 또는 장비별 승인 지문 — 예전엔 미설정 = 검증 안 함)
  //   true   = 'strict'(CA 체인만) · false = 'insecure'(**명시적 예외** — 예전처럼 어떤 인증서든. 상태에 '예외 사용 중' 으로 드러난다)
  vcTlsVerifyMode: tlsModeFromEnv(process.env.VC_TLS_REJECT_UNAUTHORIZED),
  // 하위 호환: 'strict' 일 때만 true(예전 이름 — 새 코드는 vcTlsVerifyMode 를 볼 것).
  rejectUnauthorized: tlsModeFromEnv(process.env.VC_TLS_REJECT_UNAUTHORIZED) === 'strict',
  // TLS compatibility for older vCenter appliances (used unless VC_TLS_REJECT_UNAUTHORIZED=true — 판정은 tlsTrust 가 따로 한다).
  vcTlsMinVersion: process.env.VC_TLS_MIN_VERSION || 'TLSv1',
  vcTlsCiphers: process.env.VC_TLS_CIPHERS || 'DEFAULT@SECLEVEL=0',
  // Use the vim25 SOAP API for real host/VM metrics (default on; REST is a fallback).
  vcSoapMetrics: process.env.VC_SOAP_METRICS !== 'false',
  // v2.697(B10): VM 구성 속성(통합 필요·CBT·예약/제한·펌웨어·게스트 OS 대조·질문 대기 …)과 장치 위생 요약(CD-ROM 연결·
  // 디스크 모드·multi-writer·RDM). 30초 인벤토리 수집에 매번 싣지 않고 **오래된 VM 부터 주기당 상한만큼** 다시 읽는다
  // (vmcfg/cache.js). VM_CFG_SCAN=false 로 끈다. 장치 목록은 VM 당 수 KB 라 더 긴 주기·더 작은 상한이다.
  vmCfgScan: process.env.VM_CFG_SCAN !== 'false',
  vmCfgRefreshMs: clampIntervalMs(numEnv(process.env.VM_CFG_REFRESH_MS, 1_800_000), 1_800_000, 60_000),
  vmCfgPerCycle: Math.max(1, Math.min(5_000, Math.trunc(numEnv(process.env.VM_CFG_PER_CYCLE, 1_000)) || 1_000)),
  // v3.54(실제 OS 1단계): VMware Tools 가 보고한 실제 설치 OS(guestDetailedData) · 어플라이언스 제품 정보(vAppConfig.product).
  //   게스트 계정이 필요 없다. OS 는 거의 바뀌지 않아 6시간 주기 · 주기당 상한(vmcfg/collect.js). VM_OS_SCAN=false 로 끈다.
  vmOsScan: process.env.VM_OS_SCAN !== 'false',
  vmOsRefreshMs: clampIntervalMs(numEnv(process.env.VM_OS_REFRESH_MS, 21_600_000), 21_600_000, 300_000),
  vmOsPerCycle: Math.max(1, Math.min(5_000, Math.trunc(numEnv(process.env.VM_OS_PER_CYCLE, 1_000)) || 1_000)),
  vmDevRefreshMs: clampIntervalMs(numEnv(process.env.VM_DEV_REFRESH_MS, 21_600_000), 21_600_000, 300_000),
  vmDevPerCycle: Math.max(1, Math.min(1_000, Math.trunc(numEnv(process.env.VM_DEV_PER_CYCLE, 150)) || 150)),
  // v2.699(A1·A9·A11·A12): 호스트 구성·보안(서비스·NTP·DNS·syslog·잠금 정책·MOB·허용 수준·인증서 만료·재부팅 필요).
  // 고급 설정·허용 수준은 호스트당 호출 몇 번이라 **6시간 주기 · 주기당 상한**으로 오래된 호스트부터 나눠 읽는다(hostcfg/cache.js).
  hostCfgScan: process.env.HOST_CFG_SCAN !== 'false',
  hostCfgRefreshMs: clampIntervalMs(numEnv(process.env.HOST_CFG_REFRESH_MS, 21_600_000), 21_600_000, 300_000),
  hostCfgPerCycle: Math.max(1, Math.min(500, Math.trunc(numEnv(process.env.HOST_CFG_PER_CYCLE, 40)) || 40)),
  // v2.700(A17): 데이터스토어 운영 속성(유지보수 모드·오버할당·SIOC·VM 수·호스트 마운트·SDRS). 30분 주기 · 주기당 상한.
  dsCfgScan: process.env.DS_CFG_SCAN !== 'false',
  dsCfgRefreshMs: clampIntervalMs(numEnv(process.env.DS_CFG_REFRESH_MS, 1_800_000), 1_800_000, 60_000),
  dsCfgPerCycle: Math.max(1, Math.min(5_000, Math.trunc(numEnv(process.env.DS_CFG_PER_CYCLE, 500)) || 500)),
  // v2.701(A6): 클러스터 HA·DRS·규칙·EVC — 클러스터는 수가 적고 구성은 드물게 바뀐다(기본 30분 · 주기당 50개 · 응답이 커서 5개씩).
  clusterCfgScan: process.env.CLUSTER_CFG_SCAN !== 'false',
  clusterCfgRefreshMs: clampIntervalMs(numEnv(process.env.CLUSTER_CFG_REFRESH_MS, 1_800_000), 1_800_000, 60_000),
  // v2.706(C2·C3): CPU 경합(ready·co-stop·latency)·가상 디스크/데이터스토어 지연 — vCenter **실시간(20초) 통계의 최근 창**을
  // 켜진 VM·연결된 호스트 묶음으로 한 번에 읽는다(contention/collect.js). 기본 15분 주기 · 주기당 400 VM · 창 15표본(5분).
  // 실시간 통계는 ESXi 가 갖고 있어 vCenter 가 호스트에 묻는다 — 부담이 걱정되면 CONTENTION_SCAN=false 로 끈다.
  contentionScan: process.env.CONTENTION_SCAN !== 'false',
  contentionRefreshMs: clampIntervalMs(numEnv(process.env.CONTENTION_REFRESH_MS, 900_000), 900_000, 300_000),
  contentionPerCycle: Math.max(1, Math.min(5_000, Math.trunc(numEnv(process.env.CONTENTION_PER_CYCLE, 400)) || 400)),
  contentionSamples: Math.max(3, Math.min(180, Math.trunc(numEnv(process.env.CONTENTION_SAMPLES, 15)) || 15)),
  // v2.935(C-①): ESXi 경로별 스토리지 카운터(storagePath 읽기·쓰기·지연) — FC HBA 가 있는 연결 호스트의 실시간 최근 창을 매시 한 번(storpath/collect.js).
  //   SAN 스위치 포트 합계를 스토리지별로 나누는 **실측 비율**의 근거다(라이선스 불필요). 경로 계열이 많아 표본은 기본 15(5분) · 묶음 4대 ·
  //   주기당 200대. 부담이 걱정되면 STORPATH_SCAN=false 로 끈다(귀속은 IPF · 타깃 포트 비율로 간다).
  storPathScan: process.env.STORPATH_SCAN !== 'false',
  storPathRefreshMs: clampIntervalMs(numEnv(process.env.STORPATH_REFRESH_MS, 3_600_000), 3_600_000, 900_000),
  storPathPerCycle: Math.max(1, Math.min(2_000, Math.trunc(numEnv(process.env.STORPATH_PER_CYCLE, 200)) || 200)),
  storPathSamples: Math.max(3, Math.min(180, Math.trunc(numEnv(process.env.STORPATH_SAMPLES, 15)) || 15)),
  // v2.705(B1): 인벤토리 속성을 WaitForUpdatesEx 로 '바뀐 것만' 받는다 — 기본 꺼짐. 켜면 vCenter 마다 오래 사는 세션이 하나 더 열린다.
  vcWaitUpdates: process.env.VC_WAIT_UPDATES === 'true',
  vcWaitUpdatesFullMs: clampIntervalMs(numEnv(process.env.VC_WAIT_UPDATES_FULL_MS, 21_600_000), 21_600_000, 600_000),
  // v2.704(B2): 속성 조회 페이지(RetrievePropertiesEx maxObjects). 끄면 예전 RetrieveProperties 한 번.
  vcPropsPaging: process.env.VC_PROPS_PAGING !== 'false',
  vcPropsPageSize: Math.max(100, Math.min(10_000, Math.trunc(numEnv(process.env.VC_PROPS_PAGE_SIZE, 1000)) || 1000)),
  vcPropsMaxPages: Math.max(10, Math.min(100_000, Math.trunc(numEnv(process.env.VC_PROPS_MAX_PAGES, 10_000)) || 10_000)),
  // v2.703(A15): vSphere 태그(vAPI REST)·사용자 지정 속성 — 인벤토리 수집 주기 안에서 이 주기마다 한 번(기본 6시간). REST 로그인이 한 번 더 든다.
  tagScan: process.env.TAG_SCAN !== 'false',
  tagRefreshMs: clampIntervalMs(numEnv(process.env.TAG_REFRESH_MS, 21_600_000), 21_600_000, 600_000),
  clusterCfgPerCycle: Math.max(1, Math.min(1_000, Math.trunc(numEnv(process.env.CLUSTER_CFG_PER_CYCLE, 50)) || 50)),
  // Directory of the built web client to serve in production (optional).
  webDist: path.resolve(ROOT, '..', 'web', 'dist'),
  // 외부 공개용 소개 페이지(정적 데모 — 포탈 데이터/인증과 무관). server/src 안에 두어
  // 오프라인 패키지·업그레이드 번들(server/src 통째 복사)에 자동 포함된다.
  introDir: path.resolve(__dirname, 'intro'),
  // The app root (contains server/ + web/ + package.json). Used as the default
  // install dir when applying a centrally-pushed upgrade on a collector agent.
  appRoot: path.resolve(ROOT, '..'),
  ui: {
    // Show the admin "업그레이드" tab. Hidden by default; SHOW_UPGRADE_TAB=true to enable.
    showUpgradeTab: process.env.SHOW_UPGRADE_TAB === 'true',
  },
  idrac: {
    // Poll Dell iDRAC (Redfish) for real host power draw and store time-series
    // in SQLite. The registry (server name, iDRAC host, credentials) lives in
    // CONFIG_DIR/idrac.json. Enabled automatically when any entry is registered.
    enabled: process.env.IDRAC_ENABLED !== 'false',
    pollIntervalMs: clampIntervalMs(numEnv(process.env.IDRAC_POLL_INTERVAL_MS, 60_000), 60_000, 5_000),
    // 전력 폴 시 동시에 조회할 iDRAC 수 상한 — 무제한 Promise.all은 자동등록 후 수백 대에
    // 동시 TLS 핸드셰이크를 열어 CPU 스파이크·소켓 고갈을 유발한다(vCenter 수집과 동일 원칙).
    pollConcurrency: Math.max(1, numEnv(process.env.IDRAC_POLL_CONCURRENCY, 16)),
    // vCenter별 IP 대역을 주기적으로 스캔해 iDRAC을 자동 발견·등록하는 주기. 스캔은 무거우므로
    // 기본 6시간. 0 이하면 비활성(주기 스캔 끔, 수동 '지금 스캔'은 가능). IDRAC_SCAN_INTERVAL_MS.
    scanIntervalMs: offOrIntervalMs(numEnv(process.env.IDRAC_SCAN_INTERVAL_MS, 6 * 3_600_000), 60_000),
    // SQLite database file for power samples. Kept in CONFIG_DIR so upgrades
    // preserve history. Override with IDRAC_DB_PATH.
    dbPath: process.env.IDRAC_DB_PATH || dbFile('idrac-power.db'),
    // How many days of samples to retain (older rows pruned). 0 = keep all.
    retentionDays: retentionEnv(process.env.IDRAC_RETENTION_DAYS, 90),
    // 원본(샘플 단위) 보존기간(v2.451). 0 = retentionDays 와 동일(기존 동작).
    // 시간당 롤업(power_hourly)은 retentionDays 만큼 남으므로 대시보드 집계는 그대로다.
    rawRetentionDays: Number(process.env.IDRAC_RAW_RETENTION_DAYS) || 0,
    // Per-request timeout to the iDRAC Redfish API.
    timeoutMs: clampIntervalMs(Number(process.env.IDRAC_TIMEOUT_MS) || 15_000, 15_000, 1_000),   // v2.599: 음수·초과 시한 차단
    // --- OME (OpenManage Enterprise) tuning ---
    // Power Manager plugin id (constant across OME installs; override if needed).
    omePluginId: process.env.OME_POWER_PLUGIN_ID || '2F6D05BE-EE4B-4B0E-B873-C8D2F64A4625',
    // Power Manager metric types to try, in order, until one returns a value.
    // Defaults cover instantaneous/average system power across OME versions.
    omePowerMetricTypes: (process.env.OME_POWER_METRIC_TYPES || '3,4,1')
      .split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n)),
    // Duration window enum for the metric query (0=recent). Override per env.
    omePowerDuration: Number(process.env.OME_POWER_DURATION) || 0,
  },
  temp: {
    // ESXi host temperature time-series (SQLite, like iDRAC power). In CONFIG_DIR
    // so it survives upgrades. 5-year retention by default; sampled on an interval.
    dbPath: process.env.TEMP_DB_PATH || dbFile('host-temp.db'),
    sampleIntervalMs: clampIntervalMs(Number(process.env.TEMP_SAMPLE_INTERVAL_MS) || 60_000, 60_000, 5_000),  // 1분 (설정에서 변경 가능)
    retentionDays: retentionEnv(process.env.TEMP_RETENTION_DAYS, 1830),           // ~5년(시간당 롤업 기준)
    // 원본(분 단위) 보존기간 — 용량의 대부분이 원본이라 짧게 두면, 그 이전 구간은 시간당
    // 롤업(평균·최소·최대)만 남는다. 60분+ 버킷 조회는 이미 롤업을 쓰므로 장기 추이는 그대로다.
    //
    // ⚠ 기본값은 **0(끔)** 이다(v2.453). v2.451 은 기본 90 이었는데, 5년치가 쌓인 34.3GB DB 에서
    // 업그레이드 후 첫 샘플에 **수억 행이 삭제 대상**이 되어 포탈이 멈췄다(실제 운영 장애).
    // 과거 데이터를 대량으로 지우는 동작은 **운영자가 설정 화면에서 명시적으로 켜야** 한다 —
    // 업그레이드가 조용히 시작할 일이 아니다. 삭제 자체는 이제 청크로 양보하지만(util/chunkedPrune.js),
    // 기본값으로 켜지 않는다는 원칙은 유지한다. 용량이 '더 늘지 않게' 하는 dead-band 는 기본 동작이다.
    rawRetentionDays: Number(process.env.TEMP_RAW_RETENTION_DAYS) || 0,
  },
  ping: {
    // 네트워크 Ping 모니터링 — 등록한 대상(호스트)의 도달성/지연(RTT)을 주기적으로 측정해
    // 별도 SQLite(ping-monitor.db)에 시계열로 저장한다. iDRAC/온도 DB와 동일 정책(WAL 등).
    // CONFIG_DIR에 두어 업그레이드에도 이력이 보존된다. 대상 정의는 CONFIG_DIR/ping-targets.json.
    enabled: process.env.PING_MON_ENABLED !== 'false',
    dbPath: process.env.PING_DB_PATH || dbFile('ping-monitor.db'),
    // v2.964: 저장(요약) 주기의 기본값 — 화면 '측정 설정' 에서 저장한 값이 있으면 그것이 이긴다(ping/settings.js).
    pollIntervalMs: clampIntervalMs(numEnv(process.env.PING_MON_INTERVAL_MS, 60_000), 60_000, 5_000), // 기본 1분
    intervalFromEnv: numEnv(process.env.PING_MON_INTERVAL_MS, null) != null,
    // v2.964(사용자 요청 "ping 은 중단없이 계속 ping"): 대상마다 쉬지 않고 재는 간격의 기본값(1초) — 화면 값이 이긴다.
    probeIntervalMs: clampIntervalMs(numEnv(process.env.PING_MON_PROBE_MS, 1_000), 1_000, 1_000),
    probeFromEnv: numEnv(process.env.PING_MON_PROBE_MS, null) != null,
    // v2.605(감사 TIM2605-04): numEnv 는 음수·2^31 초과를 그대로 넘겨 프로브 타이머가 1ms 가 됐다 — [100ms, 60초].
    timeoutMs: reqTimeoutMs(process.env.PING_MON_TIMEOUT_MS, 2_500, { min: 100, max: 60_000 }),
    timeoutFromEnv: numEnv(process.env.PING_MON_TIMEOUT_MS, null) != null,
    // 동시에 띄우는 ICMP(ping 프로세스) 수 상한 — 연속 측정에서도 프로세스 폭주를 막는다(TCP 연결 측정은 대상마다 1개라 상한 밖).
    concurrency: Math.max(1, numEnv(process.env.PING_MON_CONCURRENCY, 8)),
    retentionDays: retentionEnv(process.env.PING_MON_RETENTION_DAYS, 365), // ~1년
  },
  ipam: {
    // Shareable IP ledger DB (SQLite). Replaced on every refresh so external
    // programs can read the current per-center IP inventory. In CONFIG_DIR so
    // upgrades preserve it. Override with IPAM_DB_PATH.
    dbPath: process.env.IPAM_DB_PATH ||
      path.join(resolveConfigDir(), 'ipam.db'),
  },
  // v2.759 Veeam 스냅샷 이벤트 전용 DB — vCenter 이벤트 중 스냅샷 생성·제거만 31일 보관(카드 백업 수량·VM 화면을 즉시 계산).
  //   로그 DB(전 이벤트)를 요청마다 4열 LIKE 로 훑던 것을 대신한다. 엣지가 보낸 요약도 여기 보존해 재시작 직후에도 보인다.
  veeamSnap: { dbPath: dbFile('veeam-snap.db') },
  // v2.788 Veeam 일 단위 이력 — 라이선스 사용·만료(B&R) · 저장소 용량(EM) 400일(veeam/historyDb.js · 추이·v2.789 소진 예측).
  veeamHistory: { dbPath: dbFile('veeam-history.db') },
  // v2.939 GPU 할당율 일 단위 이력 — 법인별 하루 한 점(용량 · 할당) 800일(gpu/allocHistory.js · 추이 · 소진 예상).
  gpuAllocHistory: { dbPath: process.env.GPU_ALLOC_DB_PATH || dbFile('gpu-alloc.db') },
  capacity: {
    // 리소스 적정성 진단(Capacity Advisor) — 포탈 서버 '호스트 자신'의 CPU/메모리/네트워크/
    // 디스크/이벤트루프를 상시 in-process 로 실측해 시계열(capacity.db)에 적재하고, 1일/1주/1달
    // 창별 통계로 증설·감축을 권고한다. 엣지는 자기 샘플을 중앙으로 push(k=agent명), 중앙은
    // 자기 것을 k='local' 로 적재해 한 DB 에서 함께 본다. CONFIG_DIR 에 두어 업그레이드에 보존.
    enabled: process.env.CAPACITY_MON_ENABLED !== 'false',
    dbPath: process.env.CAPACITY_DB_PATH || dbFile('capacity.db'),
    // 30초 샘플: 이벤트루프 지연·짧은 CPU 스파이크를 놓치지 않으면서 한 달 원본이 과하지 않게.
    sampleIntervalMs: clampIntervalMs(numEnv(process.env.CAPACITY_SAMPLE_INTERVAL_MS, 30_000), 30_000, 10_000),
    // 원본은 3일만(1일 창의 정확한 p95 계산용). 그 이상 창(1주/1달)은 시간당 롤업으로 본다.
    rawRetentionHours: Math.max(24, numEnv(process.env.CAPACITY_RAW_RETENTION_HOURS, 72)),
    // 시간당 롤업은 ~13개월 보존(1달 창 + 여유). 롤업 1행/시간이라 호스트당 연 ~8,760행으로 작다.
    rollupRetentionDays: Math.max(35, numEnv(process.env.CAPACITY_ROLLUP_RETENTION_DAYS, 400)),
    // 엣지 → 중앙 push. 엣지가 CENTRAL_URL·토큰을 갖췄을 때만 실제 기동(그 외 자기 것만 로컬 적재).
    push: process.env.CAPACITY_PUSH !== 'false',
    pushIntervalMs: clampIntervalMs(numEnv(process.env.CAPACITY_PUSH_INTERVAL_MS, 60_000), 60_000, 15_000),
  },
  packages: {
    // Where to fetch upgrade/install packages from (GitHub Releases 롤링 'downloads'
    // 태그 기본; 폐쇄망은 PACKAGE_BASE_URL로 LAN 미러 지정), and where to store the
    // downloaded files (also searched by the agent-deploy installer resolver).
    baseUrl: process.env.PACKAGE_BASE_URL ||
      'https://github.com/noainred/The.DVC/releases/download/downloads',
    dir: process.env.PACKAGE_DIR ||
      path.join(resolveConfigDir(), 'packages'),
  },
  collector: {
    // Distributed collection. Each datacenter runs this app as a "collector
    // agent" that polls its local iDRAC/OME and exposes the result at
    // GET /api/collector/export (guarded by COLLECTOR_TOKEN). The central
    // portal registers those agents and pulls+merges their power data.
    //
    // Token this instance REQUIRES on its own export endpoint. Empty = export
    // endpoint disabled (this instance is central-only, not an agent).
    // EDGE_MODE=all 이면 EDGE_TOKEN으로 자동 활성.
    token: process.env.COLLECTOR_TOKEN || (EDGE_ALL ? EDGE_TOKEN : ''),
    // Friendly datacenter label advertised by this agent's export.
    datacenter: process.env.COLLECTOR_DATACENTER || process.env.DATACENTER || '',
    // Central portal: pull registered collectors on this interval. 0 disables.
    pullIntervalMs: offOrIntervalMs(numEnv(process.env.COLLECTOR_PULL_INTERVAL_MS, 60_000), 5_000),
    // Per-request timeout when pulling a remote collector.
    timeoutMs: clampIntervalMs(Number(process.env.COLLECTOR_TIMEOUT_MS) || 20_000, 20_000, 1_000),   // v2.599: 음수·초과 시한 차단
    // v2.617: 엣지 pull 동시 개수. 예전에는 등록된 엣지 전부를 한꺼번에 당겨(Promise.all) 응답(엣지당 최대 64MB)의
    //   청크·문자열·JSON 사본이 같은 순간에 모두 힙에 살았다 — 운영 중앙이 기동 약 5분 뒤 한 코어 100%·RSS 5GB 로 멈춘
    //   사건(2026-09-26)의 유력 후보(확정 아님 — GC 헛돎 추정). 1~16, 빈 값·0 은 기본 4.
    pullConcurrency: Math.min(16, Math.max(1, Math.floor(Number(process.env.COLLECTOR_PULL_CONCURRENCY) || 4))),
  },
  // Central orchestration of agent-side scans. The central portal hands out
  // per-agent IP assignments; each agent pulls its assignment by name, scans
  // locally, and posts the results back.
  central: {
    // Token the central REQUIRES on its /api/central endpoints (agent->central).
    // Empty = those endpoints are disabled (this instance is not a central).
    token: process.env.CENTRAL_TOKEN || '',
  },
  /**
   * 성능점검(svcmon) 역할 — 이 인스턴스가 점검을 **직접 실행하는지** 결정한다.
   *
   *  'central' : 점검을 실행하지 않는다. 대상·점검 정의를 여기서 관리해 엣지에 배포하고
   *              결과만 수신·표시한다. 고RTT 사이트를 중앙에서 찌르지 않으므로 응답시간
   *              판정이 RTT 에 오염되지 않는다(폴란드·미국동부 800ms+).
   *  'edge'    : 점검을 실행한다. 정의는 중앙에서 받아 적용하고 결과를 중앙에 push 한다.
   *  'both'    : 직접 실행 + (중앙이면) 수신. 엣지가 없는 단일 사이트 설치용 **기존 동작**.
   *
   * 기본값을 'both' 로 두는 이유: 업그레이드로 기존 단일 사이트 설치의 감시가 조용히
   * 멈추면 안 된다. 중앙·엣지 분리 배포에서는 각 인스턴스에 명시적으로 지정한다.
   * `SVCMON_ENABLED=false` 는 여전히 전체 킬스위치다(역할과 무관하게 폴러 미기동).
   */
  svcmonRole: (() => {
    const raw = String(process.env.SVCMON_ROLE || '').trim().toLowerCase();
    return ['central', 'edge', 'both'].includes(raw) ? raw : 'both';
  })(),
  agent: {
    // This agent's name — matched against central IP assignments.
    name: process.env.AGENT_NAME || process.env.COLLECTOR_DATACENTER || os.hostname(),
    // Central portal base URL this agent pulls assignments from / posts to.
    // Empty = agent scanning disabled.
    centralUrl: (process.env.CENTRAL_URL || '').replace(/\/+$/, ''),
    // Token presented to the central (must match the central's CENTRAL_TOKEN).
    // 엣지에서는 EDGE_TOKEN 사용 권장(이 인스턴스의 central 엔드포인트를 열지 않음).
    // v2.776(엣지 개별 토큰 자동 적용): AGENT_CENTRAL_TOKEN 이 있으면 그것이 **보내는 토큰**이다 — CENTRAL_TOKEN 은 이 인스턴스의
    //   /api/central 받는 문(config.central.token)도 함께 정하므로, 중앙이 내려준 개별 토큰은 이 키에 써서 받는 문을 건드리지 않는다.
    centralToken: process.env.AGENT_CENTRAL_TOKEN || process.env.CENTRAL_TOKEN || (EDGE_ALL ? EDGE_TOKEN : ''),
    // How often the agent pulls its assignment and scans (ms).
    scanIntervalMs: clampIntervalMs(Number(process.env.AGENT_SCAN_INTERVAL_MS) || 3_600_000, 3_600_000, 60_000),
    // Auto-register discovered iDRACs into this agent's local registry so it
    // begins collecting their power immediately.
    autoRegister: process.env.AGENT_AUTO_REGISTER !== 'false',
    // 사이트 위임 수집: 이 서버가 자기 로컬 vCenter 인벤토리를 수집해 중앙으로 push.
    // 고RTT 원격 사이트의 vCenter 수집을 현장 서버가 전담하게 해 중앙↔vCenter RTT를 제거.
    // EDGE_MODE=all 이면 기본 on(AGENT_PUSH_INVENTORY=false로 명시적 off 가능).
    pushInventory: EDGE_ALL ? process.env.AGENT_PUSH_INVENTORY !== 'false' : process.env.AGENT_PUSH_INVENTORY === 'true',
    inventoryIntervalMs: clampIntervalMs(Number(process.env.AGENT_INVENTORY_INTERVAL_MS) || 60_000, 60_000, 5_000),
    // 게스트 디스크 회수 리포트(v2.466): 중앙은 site 모드 vCenter 에 직접 접속하지 않으므로
    // guest.disk(게스트 파티션 할당/사용)를 라이브 조회할 수 없다. 엣지가 로컬 vCenter 의
    // guest.disk 를 수집해 중앙으로 push 해야 리포트가 site vCenter 도 덮는다.
    // 인벤토리 push 가 켜진 사이트에서 기본 on(AGENT_PUSH_GUESTDISK=false 로 off).
    // 게스트 파티션은 천천히 변하므로 주기는 길게(기본 12h) — 인벤토리 주기(60초)와 별도.
    // 명시 지정(env 존재)이 최우선, 미지정이면 EDGE_ALL + 인벤토리 push 켜짐일 때만 기본 on.
    pushGuestDisk: process.env.AGENT_PUSH_GUESTDISK != null
      ? process.env.AGENT_PUSH_GUESTDISK !== 'false'
      : (EDGE_ALL && process.env.AGENT_PUSH_INVENTORY !== 'false'),
    guestDiskIntervalMs: clampIntervalMs(Number(process.env.AGENT_GUESTDISK_INTERVAL_MS) || 43_200_000, 43_200_000, 60_000), // 12h
    // v3.86 오프라인 포함 전체 내보내기(결정 D2): 엣지가 자기 vCenter 의 실시간 전용 칸(NIC MAC · UUID · 생성일 · 디스크 파일)을 하루 한 번 떠서
    //   중앙 인벤토리 보관(invarchive)에 올린다 — 중앙은 site vCenter 에 로그인하지 않는다. 게스트 디스크와 같은 기본 규칙(명시 env 최우선).
    pushInvLive: process.env.AGENT_PUSH_INVLIVE != null
      ? process.env.AGENT_PUSH_INVLIVE !== 'false'
      : (EDGE_ALL && process.env.AGENT_PUSH_INVENTORY !== 'false'),
    invLiveIntervalMs: clampIntervalMs(Number(process.env.AGENT_INVLIVE_INTERVAL_MS) || 86_400_000, 86_400_000, 3_600_000), // 24h(최소 1h)
    // 실시간 스파이크 수집(v2.510): site 위임 vCenter 의 20초 표본은 엣지만 받을 수 있으므로 엣지의
    // vmseries 폴러가 저장한 같은 주기 결과를 중앙에 push 한다. 게스트 디스크와 같은 기본 규칙
    // (명시 env 최우선, 미지정이면 EDGE_ALL + 인벤토리 push 켜짐일 때만 on). 주기는 vmseries 설정을 따른다.
    pushVmSeries: process.env.AGENT_PUSH_VMSERIES != null
      ? process.env.AGENT_PUSH_VMSERIES !== 'false'
      : (EDGE_ALL && process.env.AGENT_PUSH_INVENTORY !== 'false'),
    // '현재 사용자'(v2.520): site 위임 vCenter 의 config.extraConfig 는 중앙이 읽을 수 없으므로
    // 엣지의 curuser 폴러가 읽은 결과를 push 한다. 위와 같은 기본 규칙(명시 env 최우선,
    // 미지정이면 EDGE_ALL + 인벤토리 push 켜짐일 때만 on). 주기는 curuser 설정을 따른다.
    pushCurUser: process.env.AGENT_PUSH_CURUSER != null
      ? process.env.AGENT_PUSH_CURUSER !== 'false'
      : (EDGE_ALL && process.env.AGENT_PUSH_INVENTORY !== 'false'),
    // 실제 OS 게스트 조회(v3.73 · 실제 OS 5단계): site 위임 vCenter 의 게스트는 엣지가 로컬에서 조회하고(WAN 을 VM 수만큼 왕복하지 않게)
    //   결과만 중앙에 push 한다. 위와 같은 기본 규칙(명시 env 최우선, 미지정이면 EDGE_ALL + 인벤토리 push 켜짐일 때만 on).
    pushOsScan: process.env.AGENT_PUSH_OSSCAN != null
      ? process.env.AGENT_PUSH_OSSCAN !== 'false'
      : (EDGE_ALL && process.env.AGENT_PUSH_INVENTORY !== 'false'),
  },
  auth: {
    enabled: process.env.AUTH_ENABLED !== 'false',
    // Signing secret for session tokens. Set AUTH_SECRET in production so
    // tokens survive restarts; otherwise a random per-process secret is used.
    secret: process.env.AUTH_SECRET || '',
    // Token lifetime, e.g. "8h", "30m", "7d", or seconds.
    tokenTtl: process.env.AUTH_TOKEN_TTL || '8h',
    // Default seed admin password when no users.json exists (demo convenience).
    defaultAdminPassword: process.env.DEFAULT_ADMIN_PASSWORD || '', // v2.591 P1: 고정 기본값 없음(비면 auth.js 가 임의 생성)
    // Issuer label shown in Google Authenticator when enrolling TOTP.
    totpIssuer: process.env.TOTP_ISSUER || 'VMware Portal',
  },
  // 서비스 허브(pyportal) 주소. 설정하면 특수 기능에 '서비스 허브' 바로가기가 나타난다.
  // 별도 프로세스·별도 포트로 도는 포탈이라 하드코딩하지 않고 env 로 받는다.
  // 인증된 응답(/auth/me·로그인)에서만 내려준다 — 미인증 응답에 내부 주소를 싣지 않는다.
  serviceHubUrl: (process.env.SERVICE_HUB_URL || '').trim().replace(/\/+$/, ''),
  upgrade: {
    // Opt-in: the whole feature is OFF unless explicitly enabled.
    // EDGE_MODE=all + CENTRAL_URL 이면 중앙발 자동 업그레이드 기본 on(UPGRADE_ENABLED=false로 off).
    enabled: !LOCAL_COLLECTOR && (process.env.UPGRADE_ENABLED === 'true'
      || (EDGE_ALL && !!EDGE_CENTRAL_URL && process.env.UPGRADE_ENABLED !== 'false')),
    // Local folder watched for vmware-portal-<ver>.tar.gz/.zip bundles.
    watchDir: process.env.UPGRADE_WATCH_DIR || '',
    // Directory that gets replaced on upgrade (the running install). Required to apply.
    // EDGE_MODE=all 이면 실행 중인 앱 루트(server/web 상위)로 자동 설정.
    installDir: process.env.UPGRADE_INSTALL_DIR || (EDGE_ALL ? path.resolve(ROOT, '..') : ''),
    // Top-level package directory name inside bundles.
    packageName: process.env.UPGRADE_PACKAGE_NAME || 'vmware-portal',
    // Remote source base = the directory that contains versions.json. Defaults
    // to this repo's download/ on GitHub so the portal monitors it out of the box.
    // EDGE_MODE=all 엣지는 중앙 포탈의 /dl 을 소스로 사용(폐쇄망에서도 동작).
    remoteBase: process.env.UPGRADE_REMOTE_BASE
      || (EDGE_ALL && EDGE_CENTRAL_URL ? `${EDGE_CENTRAL_URL}/dl` : DEFAULT_REMOTE_BASE),
    // PAT for private remote sources, optional.
    token: process.env.UPGRADE_TOKEN || '',
    // Where downloaded bundles are stored before install.
    downloadDir: process.env.UPGRADE_DOWNLOAD_DIR || path.resolve(ROOT, '.upgrade-cache'),
    // Background check interval (ms). 0 disables the background watcher.
    // EDGE_MODE=all 엣지는 1시간 주기 기본 on.
    pollIntervalMs: numEnv(process.env.UPGRADE_POLL_INTERVAL_MS,
      EDGE_ALL && EDGE_CENTRAL_URL ? 3_600_000 : 0),
    // When true, a newer version found by the watcher is applied + restarts automatically.
    autoApply: process.env.UPGRADE_AUTO_APPLY === 'true'
      || (EDGE_ALL && !!EDGE_CENTRAL_URL && process.env.UPGRADE_AUTO_APPLY !== 'false'),
    // v2.859(사용자 요청): 중앙이 업그레이드되면 등록된 엣지(수집 서버)도 **모두** 같은 버전으로 올린다 — 적용 직후 push +
    //   주기 동기화(upgrade/edgeSync.js — 뒤처진 엣지에 다시 민다). **기본 켬**, UPGRADE_EDGE_AUTO=false 로 끈다(화면에서도 바꿀 수 있다).
    edgeAutoUpgrade: process.env.UPGRADE_EDGE_AUTO !== 'false',
    // Edge agents this portal pushes new bundles to after self-upgrade.
    // JSON array: [{"url":"https://edge1","token":"..."}]
    edges: parseEdges(process.env.UPGRADE_EDGES),
  },
};

function parseEdges(raw) {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((e) => e && e.url) : [];
  } catch {
    return [];
  }
}

/**
 * Current running version, read from the repo root package.json.
 * v2.581(TUNE-E): **1회 읽고 메모한다** — 런타임 계측(fs 훅)에서 이 함수가 분당 19회 디스크를 읽고 있었다
 * (엣지 push·자기등록·health 응답이 매번 부른다). 버전은 프로세스 수명 동안 바뀌지 않는다 — 업그레이드는
 * 프로세스를 재시작한다(`upgrade/manager.js`). 읽기 실패('0.0.0')는 메모하지 않는다(다음 호출이 다시 시도).
 */
let _versionMemo = null;
/** 앱 버전이 적힌 package.json(저장소 루트) — currentVersion 과 로컬 수집 프로세스의 버전 따라가기가 같은 파일을 본다. */
export const appPackageJsonPath = () => path.resolve(ROOT, '..', 'package.json');

export function currentVersion() {
  if (_versionMemo) return _versionMemo;
  try {
    const pkg = JSON.parse(fs.readFileSync(appPackageJsonPath(), 'utf8'));
    const v = pkg.version || '0.0.0';
    if (v !== '0.0.0') _versionMemo = v;
    return v;
  } catch {
    return '0.0.0';
  }
}

/**
 * Load the list of vCenters to monitor.
 * Falls back to vcenters.example.json so the portal works out of the box.
 */
// secretVault 지연 로드(순환 import 회피) — 로드 완료 전 호출되면 평문 그대로 반환한다.
// 기동 시퀀스상 첫 수집은 항상 이 import 완료 후이므로(비동기 폴러) 실질 공백은 없다.
let openSecretsDeepRef = null;
// v2.479(감사 코어 B-2): 이 import 는 index.js 최상위 코드가 끝난 뒤에야 완료되므로, 동기 호출되는 첫 store.refresh 는
// 암호화 모드에서 봉인문(암호문) 비밀번호로 vCenter 로그인을 시도했다(재시작마다 전 vCenter 1회 실패). store.start 가
// secretsReady 를 기다린 뒤 첫 수집을 돌린다.
export const secretsReady = import('./security/secretVault.js').then((m) => { openSecretsDeepRef = m.openSecretsDeep; }).catch(() => {});

/**
 * 번들 예제 템플릿(vcenters.example.json)으로 폴백할지(v2.444).
 *
 * 사고: 신규 배포한 IRS 엣지들이 vCenter 를 아직 등록하지 않은 상태에서 이 템플릿으로 폴백해
 * `vc-us-east` · `vc-ap-northeast` 같은 **가짜 vCenter 를 실제로 수집 시도**했고(접속 실패 →
 * 호스트 0·VM 0), 그 빈 슬라이스를 중앙에 push 해 중앙 vCenter 목록이 오염됐다. 화면상
 * 6개 사이트가 똑같은 'vc-ap-northeast' 를 보내고 있었다 — 전부 같은 템플릿을 읽은 것이다.
 *
 * 이 폴백은 원래 데모 편의('works out of the box')였는데, **mock 모드는 이 목록을 쓰지 않는다**
 * (store.js 가 mock 이면 generateSnapshot 으로 즉시 반환). 즉 폴백은 live/auto 에서만 일어나고
 * 거기서는 순수한 사고 원인이다. 그래서 기본을 '폴백 안 함' 으로 바꾼다.
 * 데모로 되살리려면 `VCENTERS_EXAMPLE_FALLBACK=true`.
 */
const EXAMPLE_FALLBACK = process.env.VCENTERS_EXAMPLE_FALLBACK === 'true';
let warnedExample = false;

/*
 * 118회차(재현): 이 함수는 vcenter/registry.js 와 **따로** vcenters.json 을 읽는 수집 경로다(store · 폴러 · 엣지 워커 약 90곳). 예전에는 읽기 오류
 *   (EMFILE · EIO · EACCES — 파일은 그대로 있다)도 parse 실패와 같은 catch 로 받아 다음 후보로 넘어가 **빈 목록**을 줬다 — store 는 그 한 주기에
 *   'vCenter 0개' 로 돌며 수집 캐시(lastGood) · 구성 캐시 · 위임 인벤토리(디스크)를 지웠다. 이제 읽기 단계 실패는 그 파일의 **마지막으로 읽은 원문**
 *   (봉인본 그대로 — 호출마다 다시 풀어 객체를 나누지 않는다)으로 답하고 `readError`(오류 코드)를 싣는다. 마지막 원문이 없으면(기동 때부터 못 읽음)
 *   빈 목록이되 `readError` 가 실린다 — `readError && !file` 은 '등록 0개' 가 아니라 **모른다** 이다(store · fleetPush · Ping 기동 동기화가 본다).
 *   ⚠ 121회차: 그때 **다음 후보로 넘어가지 않는다**(118회차는 넘어갔다 — 앱 폴더에 옛 vcenters.json 이 남은 설치는 그 옛 목록으로 수집했다. 아래 R2).
 *   parse 실패(손상) · 파일 없음은 예전과 같다(마지막 원문도 버린다 · 다음 후보로 간다).
 */
let _vcLastGood = null;      // { file(절대 경로), text }
let _vcGen = 0;              // v3.110: 원문이 바뀐 횟수(vcenterConfigGeneration)
let _vcReadErrLogged = '';   // 같은 읽기 오류는 콘솔 한 줄(수집 주기마다 불린다)
/**
 * 118회차: vcenters.json 의 마지막으로 읽은 원문은 **한 곳**이다 — 이 파일과 vcenter/registry.js(같은 파일의 다른 로더)가 읽거나 저장할 때마다 여기에 맞춘다
 *   (두 벌로 들면 저장 직후의 읽기 오류에 한쪽이 저장 전 목록 — 지운 vCenter · 옛 비밀번호 — 을 준다). text 가 null 이면 버린다(파일 없음 · 손상).
 */
export function noteVcenterConfigText(file, text) {
  const f = path.resolve(String(file || ''));
  if (text == null) { if (_vcLastGood?.file === f) { _vcLastGood = null; _vcGen += 1; } return; }
  if (_vcLastGood?.file !== f || _vcLastGood.text !== String(text)) _vcGen += 1;
  _vcLastGood = { file: f, text: String(text) };
}
/** v3.110(반증 3): 등록부 원문이 바뀔 때마다 오르는 세대 — 짧은 캐시(routes/central.js vcCollectModes)가 저장 직후 옛 판정을 쓰지 않게. */
export function vcenterConfigGeneration() { return _vcGen; }
/** 그 파일의 마지막으로 읽은 원문(없으면 null). */
export function lastVcenterConfigText(file) {
  return _vcLastGood && _vcLastGood.file === path.resolve(String(file || '')) ? _vcLastGood.text : null;
}

/*
 * 121회차(118회차 반증 R1 — 재현): 후보 파일이 '없다' 는 **ENOENT 뿐**이다. 예전에는 `fs.existsSync` 로 먼저 갈랐는데, existsSync 는 stat 이 어떤 이유로든
 *   실패하면 false 다 — 설정 폴더(또는 그 상위)의 탐색 권한을 잃거나(EACCES) 디스크 · NFS 오류(EIO · ESTALE)면 **폴더 수준 읽기 오류가 '파일 없음'** 으로 읽혀
 *   마지막 원문을 버리고 `readError` 없는 빈 목록을 줬다(118회차 F2 가 고친 증상 그대로 — store 가 'vCenter 0개' 로 돌며 캐시 · 위임 인벤토리를 지운다).
 *   같은 순간 등록부 로더(registry.js — readFileSync 의 오류 코드로 가른다)는 '읽기 오류' 라 했고, 이 함수가 버린 마지막 원문 때문에 그쪽도 빈 목록이 됐다.
 *   판정은 util/jsonFileRead.js readJsonFile 과 같다(ENOENT = 없음 · 그 밖 = 읽기 오류).
 *   134회차: 같은 꼴이 다른 로더 20여 곳에 남아 있어 판정을 공용(util/fileMissing.js)으로 올렸다 — 여기는 그것을 쓴다(판정 사본 금지).
 */
const vcFileMissing = fileMissing;

/**
 * 방금 읽은 vCenter 목록(loadVcenterConfig 의 결과)이 **등록부를 읽지 못한 것**인가 — 빈 목록을 '등록 0개' 로 보고 지우거나 멈추면 안 되는 곳의 공용 판정(디버깅 4회차).
 *   loadVcenterConfig 는 읽기 오류만 `readError` 로 알린다. 손상(형식 · 복호 실패)은 표지 없이 빈 목록이고, 몇 초 안에 vcenter/registry.js 가 파일을 `.corrupt.<ms>` 로 옮기면 '파일 없음' 과도 같아진다.
 *   같은 식을 곳곳에 따로 적어 두어 갈라져 있었다(재현): 손상된 채 재시작하면 vCenter 포트 응답속도 대상(사용자가 고친 기준값 · 끔)이 전부 지워지고, 엣지에 맡긴 VM 백업이 '담당 vCenter 없음' 으로 멈췄다.
 *   ⚠ vcenter/registry.js registryLoadError() 로 대신하지 말 것 — 그 표지는 화면용이라 다음 읽기 · 저장까지 남고, 부를 때마다 비밀을 푼다.
 * @param {{file:string|null, readError?:string}} cfg  loadVcenterConfig() 의 결과
 * @returns {null | {code:'read-error'|'parse-error'|'corrupt-only', sysCode:string|null, text:string, fix:string}} 읽었거나 정말 없으면(처음 설치 · 데모) null · 읽기 오류여도 마지막으로 읽은
 *   목록이 있으면 null(그 목록을 쓴다). code 는 등록부 공용 분류(util/registryCore.js REGISTRY_ERROR_CODES)와 같다 · text(까닭) · fix(할 일)는 콘솔 · 화면에 그대로 싣는 글이다(파일 조각 · 경로 없음).
 */
export function vcenterRegistryUnknown(cfg) {
  const primary = path.join(resolveConfigDir(), 'vcenters.json');
  if (cfg?.file === primary) return null;
  if (cfg?.readError) return { code: 'read-error', sysCode: cfg.readError, text: `읽기 오류 ${cfg.readError}`, fix: '파일 권한 · 소유자 · 디스크를 확인하세요' };
  if (cfg && cfg.file === undefined) return null;   // loadVcenterConfig 가 만든 것이 아니다(시험이 넣은 목록 — file 칸이 없다): 지금 파일의 상태로 남의 목록을 판정하지 않는다
  const code = !fileMissing(primary) ? 'parse-error' : corruptOnlyReason(primary) ? 'corrupt-only' : null;   // 옛 자리(앱 폴더)의 목록이 대신 답하고 있어도 그것은 지금 등록부가 아니다
  if (!code) return null;
  return { code, sysCode: null, text: code === 'parse-error' ? '형식 오류' : '손상되어 보존본만 남음',
    fix: '파일(또는 보존본 vcenters.json.corrupt.*)을 고쳐 vcenters.json 으로 되돌리거나 설정 › 인프라 등록 › vCenter 등록·관리에서 다시 등록하세요' };
}

export function loadVcenterConfig() {
  let readError = null;
  const candidates = [
    path.join(resolveConfigDir(), 'vcenters.json'),
    path.resolve(ROOT, 'config', 'vcenters.json'),           // legacy in-app location
    // 번들 템플릿은 명시적으로 켰을 때만(v2.444) — 기본은 '등록 없으면 빈 목록'.
    ...(EXAMPLE_FALLBACK ? [path.resolve(ROOT, 'config', 'vcenters.example.json')] : []),
  ];
  for (const file of candidates) {
    if (!vcFileMissing(file)) {
      let text;
      try { text = fs.readFileSync(file, 'utf8'); if (_vcReadErrLogged.startsWith(`${file}|`)) _vcReadErrLogged = ''; } catch (err) {
        if (err?.code === 'ENOENT') { noteVcenterConfigText(file, null); continue; }   // 121회차: stat 과 읽기 사이에 없어졌다 — 없음(아래 else 와 같다)
        // 118회차: 읽기 단계 실패 ≠ 손상 · 등록 없음 — 원문 · 경로 밖의 것은 싣지 않는다(오류 코드만).
        const code = typeof err?.code === 'string' && /^E[A-Z]{2,15}$/.test(err.code) ? err.code : 'EIO';
        readError = readError || code;
        const last = lastVcenterConfigText(file);
        if (_vcReadErrLogged !== `${file}|${code}`) {
          _vcReadErrLogged = `${file}|${code}`;
          console.error(`[config] ${file} 읽기 오류(${code}) — 손상이 아니라 원본은 그대로 둡니다 · ${last != null ? '마지막으로 읽은 vCenter 목록으로 계속합니다' : '마지막으로 읽은 목록이 없습니다(등록 0개가 아니라 모름)'}`);
        }
        // 121회차(118회차 반증 R2 — 재현 · 결정: 권장안): **있는데 못 읽은** 후보 아래로 넘어가지 않는다. 예전에는 다음 후보(앱 폴더의 레거시
        //   vcenters.json · 예제 템플릿)로 넘어가 그 **옛 목록**을 `file` 과 함께 돌려줬다 — store 의 '모름' 판정(readError && !file)을 지나 지운 vCenter 에
        //   옛 비밀번호로 로그인하고, 옛 목록에 없는 vCenter 의 수집 캐시 · 위임 인벤토리를 지웠다. 레거시 후보는 주 후보가 **없을 때**의 것이다.
        if (last == null) break;
        text = last;
      }
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed?.vcenters)) {
          if (!readError) noteVcenterConfigText(file, text);
          // host에 스킴(http/https)이 없으면 https:// 보강 — fetch 'unknown scheme' 방지.
          const vcenters = parsed.vcenters.map((v) => (v && v.host && !/^https?:\/\//i.test(String(v.host))
            ? { ...v, host: `https://${String(v.host).trim()}` } : v));
          // 자격증명 저장 방식(평문/암호화, v2.296): 이 함수는 vcenter/registry.js 를 우회해
          // vcenters.json 을 직접 읽는 수집 핵심 경로다 — 암호화 모드에서 복호를 빠뜨리면
          // 모든 vCenter 로그인이 암호문 비번으로 실패한다. 지연 import 로 순환을 피한다
          // (secretVault 도 config 를 import — 상단 정적 import 시 TDZ 기동 실패).
          if (file.endsWith('vcenters.example.json') && !warnedExample) {
            warnedExample = true;
            console.warn('[config] ⚠ vCenter 가 등록되지 않아 **예제 템플릿**(vcenters.example.json)을 읽었습니다 — vc-us-east 같은 가짜 vCenter 를 수집 시도하고 중앙에 빈 인벤토리를 보냅니다. 설정 › 인프라 등록 › vCenter 등록·관리에서 실제 vCenter 를 등록하세요(이 폴백은 VCENTERS_EXAMPLE_FALLBACK=true 로 켜져 있습니다).');
          }
          return { file, vcenters: openSecretsDeepRef ? openSecretsDeepRef(vcenters) : vcenters, ...(readError ? { readError } : {}) };
        }
        noteVcenterConfigText(file, null);   // 형식이 달라졌다(vcenters 배열 없음) — 예전과 같이 다음 후보로
      } catch (err) {
        // v2.744(적대적 검토 VC 후속): 원문이면 vcenters.json 의 비밀번호 앞부분(V8 이 보여 주는 조각)이 매 수집 주기 콘솔·엣지 로그로 나갔다.
        console.error(`[config] Failed to parse ${file}: ${safeLoadText(err)}`);
        noteVcenterConfigText(file, null);   // 손상 — 마지막 원문으로 덮어 가리지 않는다(예전과 같이 빈 목록)
      }
      if (readError) break;   // 121회차 R2: 못 읽은 후보의 마지막 원문도 쓸 수 없었다 — 아래 후보(옛 목록)로 넘어가지 않는다('모름')
    } else noteVcenterConfigText(file, null);   // 파일이 없어졌다(삭제 · 손상 보존으로 옮김) — 옛 목록을 되살리지 않는다
  }
  return { file: null, vcenters: [], ...(readError ? { readError } : {}) };
}

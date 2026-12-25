/**
 * 포탈 백업 코어 — 중앙 포탈의 모든 설정(CONFIG_DIR의 *.json / *.env)과, 엣지 포탈(에이전트)이
 * push한 설정을 하나의 gzip 아카이브로 통합 저장한다. 수집 데이터(대용량 DB·스캔결과)는 제외.
 *
 * 아카이브 포맷(gzip JSON): { v, createdAt, reason, central:{version,files}, edges:{agent:{at,files}} }
 * 저장 위치: CONFIG_DIR/backups/portal-backup-<ISO>.json.gz
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { config, currentVersion } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { createYielder } from '../util/timeSlice.js';
import { redactEnvSecrets, mergeRedactedEnv, pinHostSecurityEnv } from '../util/envRedact.js';
import { keyStoreNow } from './keyStoreNow.js';
import { KEY_FILE_NAME, redactKeyStoreText, mergeRedactedKeyStore } from '../bmusage/onboard/keyBundle.js'; // 7b: 번들의 SSH 키 저장소 가림 · 복원 병합 // v2.538: 번들의 .env 에서 키·토큰 제거
import { getAllAgentConfigs } from '../central/agentConfig.js';
import { isRegisteredStateFile } from '../util/stateFiles.js'; // v2.613 PERSIST2613-01·08: 헬퍼가 만든 상태 파일은 스스로 등록한다
import { DATA_FILE_NAMES, RESTORE_EXCLUDE, stageRestore, stagedNameIssue, reconcileAgentTokensText } from './stagedRestore.js'; // v2.768(점검 R3-C5-02): 복원은 예약 → 기동 시 적용
import { issuesMaxBytes } from '../issues/store.js';   // v2.901(점검 P1) 사용자 문서 파일의 백업 상한
import { boardMaxBytes } from '../bulletin/store.js';
import { wikiMaxBytes } from '../wiki/store.js';
import { casesMaxBytes, ledgerMaxBytes } from '../bmcheck/store.js';   // v3.52 디버깅 1회차 성능 P8 — 물리서버 제조사 케이스 기록도 그 저장소 상한까지 담는다
import { countUnopenableSealed, USER_SECRET_FIELDS, KEY_LOST_GUIDE } from '../security/secretVault.js';   // 보안 잔여 11-27 M3: 번들 OTP 키를 이 호스트 키로 열 수 있는가
import { isAdminTier } from '../auth/roles.js';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { AUDIT_RETENTION_DAYS } from '../audit.js';   // v3.111 A14: 작업 기록 사본의 보관 기간(하한 3년)

/** 백업 아카이브(gzip JSON) 해제 출력 상한 — 설정 디렉터리 전체가 들어가도 수 MB 다(실측 2KB). */
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
/*
 * v2.768(점검 R3-C5-01 — 재현): 생성은 크기 확인 없이 엣지 설정 사본까지 묶어, 직렬화가 위 해제 상한을 넘으면 '만들어지지만 열 수 없는'
 *   백업이 됐다(엣지 18곳 × 3.8MB → 생성 OK · readBackup null · 보기/복원 404 '찾을 수 없음'). 이제 생성이 같은 상한으로 직렬화 크기를
 *   재고, 넘으면 엣지 사본을 빼고(복원은 중앙 부분만 쓴다) 그 사실을 번들·결과에 남긴다. 해제 상한(maxOutputLength)은 그대로다.
 *   테스트는 아래 훅으로 상한을 **낮추기만** 한다(실제 64MB 직렬화는 테스트마다 수 초).
 */
let _archiveCap = MAX_ARCHIVE_BYTES;
export function _setArchiveCapForTest(n) { _archiveCap = Number.isFinite(n) && n > 0 ? Math.min(MAX_ARCHIVE_BYTES, n) : MAX_ARCHIVE_BYTES; }

const CONFIG_DIR = config.configDir;
const BACKUP_DIR = path.join(CONFIG_DIR, 'backups');

const ALLOW_EXT = new Set(['.json', '.env']);
// 설정이 아니라 '수집 데이터'라서 백업에서 제외(대용량/재생성 가능).
const DENY_NAMES = DATA_FILE_NAMES; // v2.768: 예약 복원 적용(stagedRestore.js)과 한 벌
const FILE_SIZE_CAP = 8 * 1024 * 1024; // 파일당 8MB 상한(대용량 데이터 방지)
/**
 * v2.901(점검 P1 — 재현 · 사용자 결정 '백업 상한을 올림'): 사용자 문서 저장소(이슈 · 게시판 · 위키)는 저장소 상한(이슈 · 게시판 16MB · 위키 8MB —
 *   env 로 더 올릴 수 있다)이 파일당 8MB 이상이라, 가득 차면 그 파일이 백업에서 빠졌다(건너뜀 목록에만 남고, 그 백업으로 복원하면 이슈 · 글이 사라진다).
 *   이 세 파일은 '그 저장소 상한 × 1.25 + 1MB'(감싸는 글자 · 이스케이프 여유) 와 8MB 중 큰 값까지 담는다. 상한 함수는 그 저장소의 것 하나를 쓴다.
 */
export const USER_DOC_FILES = Object.freeze({ 'issues.json': issuesMaxBytes, 'board.json': boardMaxBytes, 'wiki.json': wikiMaxBytes, 'bm-cases.json': casesMaxBytes, 'bm-assets.json': ledgerMaxBytes, 'bm-fw-baseline.json': ledgerMaxBytes });
export function fileCapFor(name) {
  const f = USER_DOC_FILES[name];
  if (!f) return FILE_SIZE_CAP;
  let max = 0;
  try { max = Number(f()) || 0; } catch { max = 0; }
  return Math.max(FILE_SIZE_CAP, Math.ceil(max * 1.25) + 1024 * 1024);
}

/**
 * v2.590 P1: 설정이 아니라 **폴러·엣지 push 가 스스로 다시 쓰는** 상태·캐시 파일.
 * '설정 변경 시 자동 백업' 감시는 이 파일들의 쓰기로 깨지 않는다. v2.589 까지는 `.json` 쓰기 전부가 'change' 백업을
 * 만들어, 엣지 1곳(60초 push)만 있어도 30분 만에 보관 슬롯이 같은 내용의 'change' 백업으로 채워져 정기·수동 백업이
 * 조용히 지워졌고, 엣지가 많으면 반대로 디바운스가 계속 초기화돼 **실제 설정 변경 백업이 한 번도 생기지 않았다**.
 * 백업 **내용**은 바꾸지 않는다(복원 의미 유지) — 트리거와 중복 판정에서만 뺀다.
 */
export const RUNTIME_STATE_NAMES = new Set([
  'storage-collect-mail-state.json', // v3.90.0 스토리지 수집 실패 메일 — 장비별 연속 실패 · 알린 커서(registerStateFile 과 이중 안전망)
  'secfeed-state.json', // v3.79 보안 자료 꾸러미 — 지금 · 앞 판 · 보류 목록 · 마지막 확인(registerStateFile 과 이중 안전망)
  'diskbad-cursors.json', 'diskbad-auth-stops.json', // v3.8.0 디스크 배드 섹터 — 서버별 마지막 읽은 로그 항목 · 인증 실패 정지(registerStateFile 과 이중 안전망)
  'focusmon-sessions.json', 'focusmon-keys.json', 'focusmon-auth-stops.json', 'focusmon-audit.json', 'focusmon-bench.json', 'focusmon-alert-state.json', // v2.976 집중 모니터링 계속 수집 정의 · 엣지 공개키 기록 · 인증 정지 · v3.11.0 디스크 점검 작업 · 준비 상태(registerStateFile 과 이중 안전망)
  'storage-inspect-runs.json', 'storage-inspect-ring.json', 'storage-inspect-state.json', // v2.965 PowerScale 점검 이력 · 엣지 미전송 고리 · 회차 기록(registerStateFile 과 이중 안전망)
  'audit-push-cursor.json', // v3.106 엣지 작업 기록 중앙 보내기 커서(agent/auditPush.js — 1분마다 쓴다 · registerStateFile 과 이중 안전망)
  'issue-notify-state.json', // v2.871 이슈 기한 알림 기록(issues/notify.js — registerStateFile 과 이중 안전망)
  'ipam-changes.json', 'ipam-change-baseline.json', // v3.1.0 IP 변화 기록 · 대역 줄 기준선(ipam/changeLog.js · scanStore.js — registerStateFile 과 이중 안전망)
  'issue-filter-mail-state.json', // v2.883 저장 필터 주간 메일 기록(issues/notify.js — 같은 이중 안전망)
  'issue-inbox.json', // v2.908 포탈 알림함(issues/inbox.js — 같은 이중 안전망)
  'backup.json', 'central-agent-config.json', 'central-inventory.json', 'central-fleet.json', 'central-pdu.json', 'central-hyperv.json',
  'central-agent-storage.json', 'central-agent-sanswitch.json', 'central-agent-sanswitch-perf.json',
  'central-agent-gpu-guest.json', 'central-unsupported-servers.json', 'agent-results.json',
  'edge-vc-registry.json', // v3.107 엣지 vCenter 등록 요약(엣지 push 마다 수신 시각이 바뀐다 — 법인 전환 1단계)
  'edge-idrac-ranges.json', // v3.124 엣지 iDRAC 스캔 대역 요약(엣지가 5분마다 다시 올린다 — 법인 전환 5-1)
  'active-sessions.json', 'sanswitch-perf-push.json', 'ipam-scan-history.json', 'ipam-scan-results.json',
  'bmusage-central.json', // v2.627: 엣지가 받은 중앙 배포 사본(상태 — 원본은 중앙의 bmusage-settings.json)
  // v2.613 PERSIST2613-01(재현): v2.608 CVP 의 상태 파일 2개가 빠져 있었다 — 중앙은 CVP 엣지 push 마다, 엣지는 표본이 있는 push(5분)
  //   마다 'change' 백업이 생겼고 엣지 설정 push 도 30분 → 5분마다 나갔다(v2.590 P1 · v2.602 EDGE2602-01 의 CVP 재발). 두 파일을
  //   만드는 헬퍼(createDebouncedWriter · cvp/push.js saveCursor)가 이제 util/stateFiles.js 에 **스스로 등록**하지만, 확정된 이름은
  //   여기에도 적는다(이중 안전망 — 헬퍼 모듈이 아직 로드되지 않은 시점의 판정까지 같게).
  'central-agent-cvp.json', 'cvp-push.json',
  'cvp-cfgbak-state.json', // v3.60 CVP 설정 백업 실행 기록(worker.js 도 스스로 등록한다)
  'ipam-vcrange-migration.json', // v2.691: vCenter 별 스캔 대역 → 에이전트 1회 이전 기록(ipam/vcRangeMigrate.js 도 스스로 등록한다)
  'veeam-portal-vms.json', // v2.819: 포탈로 백업한 VM 목록(veeam/run/portalVms.js — 실행 결과마다 쓴다 · 스스로도 등록한다)
  'upgrade-signature-override.json', // v2.810: 업그레이드 서명 확인 시한부 끄기 — 엣지 push·백업 복원으로 다른 포탈에 퍼지거나 되살아나지 않게(signatureOverride.js 도 스스로 등록)
  'ipam-scan-agents.json', // v2.674: 에이전트별 마지막 스캔 보고 — 엣지 보고마다 갱신되는 상태(ipam/scanStore.js 도 스스로 등록한다)
  'upgrade-status.json', // v2.736.2: 업그레이드 확인·적용·자동 확인 기록(upgrade/statusStore.js 도 스스로 등록한다)
  'bareos-edge-directors.json', // v2.824: 엣지가 받은 Bareos 법인 Director 대행 사본(원본은 중앙 bareos.json — 변경 감시·엣지 push 에서만 뺀다 · 번들에는 들어간다 · 검토 I5)
  'isidu-edge-targets.json', 'isidu-push.json', // v2.736: 엣지가 받은 아이실론 디렉터리 사용량 대상 사본 · 엣지 push 커서(각 모듈도 스스로 등록한다)
  'scan-journal.json', // v2.737: 실행 중 스캔 기록(재시작 뒤 자동 재개 — util/scanJournal.js 도 스스로 등록한다)
  'isidu-mail-state.json', // v2.738: 아이실론 디렉터리 사용량 결과 메일의 대상별 마지막 발송 기록(isidu/notify.js 도 스스로 등록한다)
  'vcenter-logs-cursor.json', // v2.765: vCenter 이벤트 수집 커서(읽은 마지막 시각·온전한 시각 — logs/poller.js 도 스스로 등록한다)
  'bareos-policy.json', // v2.839: Bareos Director 정책 수집본(하루 1회 — bareos/policy.js 도 스스로 등록한다 · 설정이 아니라 수집 결과)
  'upgrade-kept-bundles.json', // v2.859: 중앙이 패키지 폴더에 보관한 업그레이드 번들 기록(upgrade/fleetBundle.js 도 스스로 등록한다)
]);
// 이름 규약으로 드러나는 상태 파일(-latest·-activity·-history·-results·-runs·-log·-state·-usage·-stats·-stops·-inventory·-cache).
// ⚠ 'vcenter-logs.json'(설정)·'dirusage.json'(설정)은 하이픈 뒤 정확한 단어가 아니라 걸리지 않는다 — 테스트가 고정한다.
const RUNTIME_STATE_RE = /-(latest|activity|history|results|runs|log|state|usage|stats|stops|inventory|cache)\.json$/i;
/**
 * v2.591(3차 감사 R-B1): 이름 규약에 걸리지만 **사람이 편집하는 설정**인 파일 — 상태로 분류하면 편집해도 '변경 시 자동 백업' 이
 * 생기지 않았다(재현: 편집 후 change 백업 `skipped: unchanged`). `svcmon-log.json` 은 성능점검 로그 **정책**(-log 규약에 걸림),
 * `agent-assignments.json` 은 에이전트 스캔 할당(관리자 CRUD 로만 쓰인다 — 결과는 agent-results.json 이다) 이라 v2.590 목록에서 뺐다.
 * CONFIG-FILES.md 는 JSON 대부분을 '설정' 으로 묶어 기계 대조가 안 된다 — 이름 규약에 걸리는 파일 29개를 하나씩 보고 정했다.
 */
export const SETTINGS_NOT_STATE = new Set(['svcmon-log.json', 'agent-assignments.json']);
export function isRuntimeStateFile(name) {
  const b = path.basename(String(name || ''));
  if (SETTINGS_NOT_STATE.has(b)) return false;
  // v2.613 PERSIST2613-08: 상태 파일을 만드는 헬퍼(createDebouncedWriter·createActivityLog·createAuthGuard·push 커서)가 등록한
  //   이름도 상태다 — 새 기능이 그 헬퍼를 쓰면 이 목록에 손으로 더하지 않아도 판정이 맞다(01 류의 여섯 번째 재발 방지).
  return DENY_NAMES.has(b) || RUNTIME_STATE_NAMES.has(b) || RUNTIME_STATE_RE.test(b) || isRegisteredStateFile(b);
}

/** 설정 파일 묶음의 지문 — 상태·캐시 파일은 뺀다. 'change' 백업이 직전 백업과 같은 내용이면 만들지 않는 데 쓴다. */
/**
 * 설정과 실행 결과가 한 파일에 섞인 스토어(v2.595, 감사 FS-1): 폴러가 매 실행마다 `last*` 를 써서 '변경 시 자동 백업' 이
 * 주기마다 생기고 자동 사유 보관 슬롯(10)의 실제 설정 변경 백업을 밀어냈다. 파일째 상태로 분류하면 설정 편집도 백업되지 않으므로
 * **지문에서만** `last*` 키를 빼고 본다(번들 내용은 그대로 — 복원 가능).
 */
export const MIXED_STATE_FILES = new Set(['capture-monitors.json', 'os-scan.json', 'guest-scans.json', 'vm-clone.json',
  // v2.820: Bareos 백업 대상 원장 — 폴러가 실행 결과(lastRun·pending·복원 상태)를 쓴다.
  'bareos-jobs.json',
  // v2.830: Bareos 백업 그룹 원장 — 예약 틱이 회차마다 lastKey·sending 을, 실행마다 lastFire 를, 놓친 회차에 missed 를 쓴다.
  'bareos-groups.json',
  // v2.596(감사 R2596-03 — 재현): 엣지 pull 마다 lastUsedAt(엣지당 60초) · 연동 키 useCount · 일일 보고 lastRunTs 를 쓴다.
  'central-agent-tokens.json', 'api-keys.json', 'daily-report.json',
  // v2.601(감사 LO2601-03 — 재현): iDRAC 대역 스캔 폴러가 엔트리마다 lastRun 을, 원격 접속 게이트웨이가 매 접속마다 매핑의
  // lastUsedAt 을 쓴다(idrac/scanRanges.js recordRun · proxy/registry.js touchMapping) — 실행·사용마다 change 백업이 생겼다.
  'idrac-scan-ranges.json', 'remote-access.json',
  // v2.602(감사 LEFT2602-01 — 재현): 엣지 배포 대상도 '상태 확인'·배포 결과마다 lastResult 를 쓴다(agent/deployRegistry.js recordResult).
  'agent-deploy-targets.json',
  // v2.630(감사 A4-04): 성능점검 엣지 배정 — 엣지 pull(markPulled → pulledAt)·적용 회신(ack · state 전이)마다 파일 전체를 다시 쓴다.
  //   배정 1회 변경당 엣지마다 추가 write 2회, 적용이 오류로 끝나면 5분 pull 마다 반복돼 자동 사유 보관 칸을 잡음 백업이 채웠다.
  //   필드 이름이 last* 가 아니라 아래 MIXED_EXTRA_RUN_FIELDS 로 따로 지정한다(이름을 바꾸면 화면·엣지 계약이 바뀐다).
  'central-svcmon-assign.json',
  // 2026-10-09 검토 S-01·S-02: 장비 지문 신뢰(peer-trust.json)는 승인·정책(설정)과 연결마다 바뀌는 lastSeen·lastSeenCount(실행)를 한 파일에 둔다.
  'peer-trust.json',
  // v2.935(C-②): SAN 플로우 모니터 기록 — 플로우 정의(설정)와 15분마다 바뀌는 카운터 · 권한 점검 결과(실행)를 한 파일에 둔다.
  'san-flows.json']);
// 실행 필드 — last* 와 사용 횟수(useCount). 설정이 아니다.
const RUN_FIELD_RE = /^(last[A-Z]|useCount$)/;
/**
 * v2.630(감사 A4-04): last* 규칙에 걸리지 않는 파일별 실행 필드. 키 이름만으로 전 깊이에서 빼면 대상·점검 정의 안의 같은 이름
 *   필드(설정)까지 지워지므로 **위치를 정해** 뺀다 — 배정 파일은 agents.<엣지> 레코드의 pulledAt·ack·state 만.
 */
const SVCMON_ASSIGN_RUN = new Set(['pulledAt', 'ack', 'state']);
export const MIXED_EXTRA_RUN_FIELDS = new Map([
  ['central-svcmon-assign.json', (obj) => {
    if (!obj || typeof obj !== 'object' || !obj.agents || typeof obj.agents !== 'object') return obj;
    const agents = {};
    for (const [k, a] of Object.entries(obj.agents)) {
      if (!a || typeof a !== 'object') { agents[k] = a; continue; }
      const o = {};
      for (const [f, x] of Object.entries(a)) if (!SVCMON_ASSIGN_RUN.has(f)) o[f] = x;
      agents[k] = o;
    }
    return { ...obj, agents };
  }],
  // v2.822(검토 I6 — 재현): Bareos 원장의 실행 상태 — 포탈이 시작한 실행 1건이 pending 기록·상태 전이·복원 기록마다 지문을 바꿔
  //   change 백업을 최대 3번 만들었다. 대상(잡) 정의만 남긴다(lastRun·lastError 는 last* 규칙이 이미 뺀다).
  ['bareos-jobs.json', (obj) => {
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.jobs)) return obj;
    const BAREOS_RUN = new Set(['pending', 'restores', 'missingInDirector', 'finishedRuns']);
    return { ...obj, jobs: obj.jobs.map((j) => (j && typeof j === 'object' ? Object.fromEntries(Object.entries(j).filter(([k]) => !BAREOS_RUN.has(k))) : j)) };
  }],
  // v2.830: 백업 그룹의 실행 상태 — 보내는 중 표지(sending)·놓친 회차(missed). lastKey·lastFire 는 last* 규칙이 뺀다.
  //   그룹 정의(이름·VM·스케줄·스토리지·anchorAt·고친 사람)만 남긴다 — 예약 회차마다 change 백업이 생기지 않게.
  // v2.935(C-②): 플로우 카운터 · 직전 카운터 · 활성 여부 · 권한 점검 결과는 실행 — 15분 카운터 주기마다 change 백업이 생기지 않게.
  ['san-flows.json', (obj) => {
    if (!obj || typeof obj !== 'object') return obj;
    const FLOW_RUN = new Set(['counters', 'prevCounters', 'prevAt', 'active', 'rawSample']);   // v2.940 rawSample(못 읽은 출력 원문)도 실행 값
    return { flows: Array.isArray(obj.flows) ? obj.flows.map((f) => (f && typeof f === 'object' ? Object.fromEntries(Object.entries(f).filter(([k]) => !FLOW_RUN.has(k))) : f)) : obj.flows };
  }],
  // v3.125: 법인 관리 전환의 진행 상태(handover) — 단계마다 change 백업이 생기지 않게. 법인 관리 표지(managedBy)는 설정이라 남긴다.
  ['idrac-scan-ranges.json', (obj) => {
    if (!obj || typeof obj !== 'object' || !obj.entries || typeof obj.entries !== 'object') return obj;
    return { ...obj, entries: Object.fromEntries(Object.entries(obj.entries).map(([k, e]) => { if (!e || typeof e !== 'object') return [k, e]; const { handover: _h, ...rest } = e; return [k, rest]; })) };
  }],
  ['bareos-groups.json', (obj) => {
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.groups)) return obj;
    const GROUP_RUN = new Set(['sending', 'missed', 'fires']);   // v2.831 fires = 실행 이력(실행 상태) · lastPrune 은 last* 로 빠진다
    return { ...obj, groups: obj.groups.map((g) => (g && typeof g === 'object' ? Object.fromEntries(Object.entries(g).filter(([k]) => !GROUP_RUN.has(k))) : g)) };
  }],
]);
function stripRunFields(v) {
  if (Array.isArray(v)) return v.map(stripRunFields);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) if (!RUN_FIELD_RE.test(k)) o[k] = stripRunFields(x);
    return o;
  }
  return v;
}
/*
 * v2.596(감사 R2596-02 — 재현): 암호화 모드에서는 저장할 때마다 봉인 값의 salt·iv 가 새로 뽑혀 **내용이 같아도 암호문이
 * 달라졌다** — 그래서 v2.596·v2.597 은 봉인을 열어(v2.597 부터는 파생키가 캐시에 있을 때만) 평문 기준으로 지문을 냈다.
 * v2.598(감사 RECENT2598-01 — 재현): 그 방식은 지문이 **파생키 캐시 상태**에 따라 달라졌다 — 기동 백업은 레지스트리를
 * 읽기 전이라 봉인 값이 전부 '캐시 없음' 표식이고, 레지스트리가 로드된 뒤에는 평문이 되어 내용 변화 없이 change 백업이 생겼다
 * (kdfCache 가 넘쳐 비워질 때도 같다). 이제 secretVault.sealSecretsDeep 이 **평문이 같은 값은 기존 암호문을 재사용**하므로
 * (L2598-01) 설정을 안 바꾼 저장은 봉인 값이 글자 그대로 같다 → 지문은 봉인 원문을 그대로 쓴다. 봉인을 열지 않으므로
 * scrypt 도, 캐시 의존도 없다(v2.597 RECENT-01 규약). 재사용 기억이 밀려 새로 봉인되면 지문이 한 번 달라질 뿐이다(백업을
 * 더 만드는 쪽 — 안전).
 */
function fingerprintContent(name, content) {
  if (!/\.json$/i.test(name)) return String(content);
  if (!MIXED_STATE_FILES.has(name)) return String(content);
  let obj;
  try { obj = JSON.parse(String(content)); } catch { return String(content); }
  const extra = MIXED_EXTRA_RUN_FIELDS.get(name);
  return JSON.stringify(stripRunFields(extra ? extra(obj) : obj));
}
/**
 * v2.727(감사 B-07): 설정이 아니라 **사용자 데이터**인데 상태 파일도 아닌 것 — 게시판 글·댓글·공감(`board.json`)과 접속 공지(`notices.json`).
 * 백업 번들에는 들어간다(복원해야 할 사용자 데이터라 `isRuntimeStateFile` 로 분류하지 않는다 — 그 판정은 엣지 설정 push 에서도
 * 뺀다). 다만 '설정 변경 시 자동 백업' 의 **중복 판정 지문**에서는 뺀다 — 글·공감마다 지문이 바뀌면 change 백업이 생겨 자동
 * 사유 보관 슬롯(10)의 실제 설정 변경 백업을 밀어낸다(v2.590 P1 과 같은 이유). ⚠ 변경 감시의 디바운스 자체(backup/settings.js
 * startWatcher)는 `isRuntimeStateFile` 만 보므로 이 파일의 쓰기도 10초 디바운스를 깨운다 — 그 백업은 지문이 같아 생략된다.
 */
// v2.785(검토 R-B1): v2.784 의 백업 표시(`backup-marks.json` — VM 별 업무 중요도·백업 필요·메모, 사용자가 누를 때마다 쓴다)도 같은 성격이다 —
//   빠져 있어 표시를 바꿀 때마다 change 백업이 생겨 자동 보관 슬롯(10)의 실제 설정 변경 백업을 밀어냈다(재현: 표시만 바꿔도 지문이 달라짐).
export const CHANGE_WATCH_EXCLUDE = new Set(['board.json', 'notices.json', 'backup-marks.json', 'issues.json', 'wiki.json', 'issue-sprints.json', 'issue-filters.json', 'wiki-user.json', 'attachments.json', 'service-map-pins.json',
  // v2.915 Monitoring 설정 연동 상태 — 5분 감지가 일별 요약·연동 키(known)를 쓴다(설정 변경 아님). 번들에는 들어간다.
  'svcmon-settings-sync.json',
  // v2.960 시험 점검 엣지 대기(시작 · 판정 때마다 바뀌는 판정 상태 — 설정 변경 아님). 번들에는 들어간다.
  'svcmon-trial.json',
  // v2.984 물리서버 폴더 등록(서버를 폴더에 넣고 옮길 때마다 바뀐다 — service-map-pins.json 과 같은 이유. 폴더 구조 bm-folders.json 은 설정이라 감시 대상). 번들에는 들어간다.
  'bm-folders-assign.json',
  // 서비스 트리(폴더 이름 · 자리 · 뺌 · 넣은 장비 — 화면에서 한 번 누를 때마다 바뀐다 · 위와 같은 이유). 번들에는 들어간다.
  'svc-tree.json',
  // v2.996 엣지의 중앙 물리서버 폴더 사본(10분마다 받는 읽기 전용 사본 — 설정 변경 아님). 번들에는 들어간다.
  'bm-folders-central.json']); // v2.889 첨부 목록(올릴 때마다 바뀐다 — 본체는 백업에 넣지 않는다)
// 서비스 인벤토리 고정(한 대씩 고정·검토·유령 정리 때마다 바뀐다 — 5차 검토 R1: 고정 한 번이 '설정 변경' 백업 939KB 를 만들었다. 서비스·규칙(service-map.json)은 설정이라 감시 대상 그대로)
// v2.888 위키 즐겨찾기 · 조회 수(문서를 열 때마다 바뀐다) · v2.864: 이슈 트래커 · v2.881 위키 · v2.882 스프린트 · 저장 필터도 같은 성질(사용자 데이터)
export function isChangeWatchExcluded(name) { return CHANGE_WATCH_EXCLUDE.has(path.basename(String(name || ''))); }
export function settingsFingerprint(files) {
  const h = crypto.createHash('sha1');
  for (const name of Object.keys(files || {}).filter((n) => n !== REDACTED_META && n !== SKIPPED_META && !isRuntimeStateFile(n) && !isChangeWatchExcluded(n)).sort()) {
    h.update(name); h.update('\0'); h.update(fingerprintContent(name, files[name])); h.update('\0');
  }
  return h.digest('hex');
}
let _lastFingerprint = null;
export function _resetBackupFingerprint() { _lastFingerprint = null; }

/** 사유별 보관 상한 — 자동 사유('change'·'startup')는 전체 보관 개수 중 이 개수까지만 차지한다(정기·수동을 밀어내지 않게). */
export const AUTO_REASON_KEEP = 10;
const AUTO_REASONS = new Set(['change', 'startup']);
/** 파일명에서 사유를 읽는다 — v2.590 이전 이름(사유 없음)은 null(= 보호 대상, 자동 사유로 치지 않는다). */
export function reasonOfName(name) {
  const m = /^portal-backup-.+-(manual|schedule|change|startup|pre-restore)\.json\.gz$/.exec(String(name || ''));
  return m ? m[1] : null;
}

function ensureDir() { fs.mkdirSync(BACKUP_DIR, { recursive: true }); }

/** 번들 파일 맵 안의 메타 키 — 가린 env 키 목록 `{ 'portal.env': ['AUTH_SECRET', …] }`. 파일이 아니다. */
export const REDACTED_META = '__redacted__';
/** 크기 상한으로 뺀 파일 `[{name,size}]`(v2.590 D5). 메타 키이고 파일이 아니다. */
export const SKIPPED_META = '__skipped__';
/** 수집 대상 파일인가 — 하위 디렉터리·데이터 파일·확장자 밖은 뺀다. */
function isCollectable(e) {
  if (!e.isFile()) return false; // backups/ 등 하위 디렉터리 제외
  if (DENY_NAMES.has(e.name)) return false;
  return ALLOW_EXT.has(path.extname(e.name).toLowerCase());
}
/** 읽은 내용을 번들에 싣는다 — .env 가림 규칙(v2.538)은 동기·비동기 수집이 같은 함수 하나를 쓴다. */
function putCollected(out, name, content) {
  // v2.538: .env 의 서명 키·봉인 키·토큰은 번들에 싣지 않는다(util/envRedact.js 머리말). 가린 개수는
  // `out[REDACTED_META]` 로 돌려 화면·결과가 말한다 — 조용히 빼면 복원 뒤 '왜 키가 사라졌나' 를 모른다.
  if (path.extname(name).toLowerCase() === '.env') {
    const r = redactEnvSecrets(content);
    content = r.text;
    if (r.redacted) (out[REDACTED_META] ||= {})[name] = r.keys;
  }
  // 7b: SSH 키 저장소는 번들(백업 · 엣지 설정 push)에 **지문 · 공개키 · 이름만** — 개인키 · passphrase · 공통 계정 비밀번호는 가린다
  //   (봉인돼 있어도 싣지 않는다: 엣지 push 는 법인 밖으로 나가고, 백업은 다른 곳에 보관된다). 복원은 지금 파일의 같은 키로 되살린다.
  if (name === KEY_FILE_NAME) {
    const r = redactKeyStoreText(content);
    content = r.text;
    if (r.redacted) (out[REDACTED_META] ||= {})[name] = ['privateKey', 'passphrase', 'password'];
  }
  out[name] = content;
}
/**
 * CONFIG_DIR(비재귀)에서 설정 파일들을 { name: content(utf8) }로 수집 — 동기판.
 * 엣지 설정 push(agent/configPush.js)가 쓴다. 백업은 아래 collectConfigDirAsync 를 쓴다(v2.689 G2 I3).
 */
export function collectConfigDir(dir = CONFIG_DIR) {
  const out = {};
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (!isCollectable(e)) continue;
    const name = e.name;
    try {
      const st = fs.statSync(path.join(dir, name));
      // v2.590 D5: 상한 초과 파일을 **조용히** 빼지 않는다 — 대규모 svcmon.json(실측 16.4MB)이 빠진 채 '백업 완료' 로
      // 보고되어 그 백업으로 복원하면 성능점검 대상 전량이 사라졌다. 뺀 파일을 결과·번들에 싣고 화면이 말한다.
      if (st.size > fileCapFor(name)) { (out[SKIPPED_META] ||= []).push({ name, size: st.size }); continue; }
      putCollected(out, name, fs.readFileSync(path.join(dir, name), 'utf8'));
    } catch { /* skip */ }
  }
  return out;
}

/**
 * 비동기판(v2.689 G2 I3) — 백업 생성 경로. 파일당 최대 8MB × 수십~수백 개를 동기로 읽으면 변경 감시 백업(디바운스로 자주
 * 돈다)마다 메인 루프가 멈춘다. 읽기는 libuv 스레드로, 파일 사이에서는 시간 기준으로 양보한다(util/timeSlice.js).
 * 결과 모양·가림·크기 상한·메타 키는 동기판과 **같다**(같은 isCollectable · putCollected 를 쓴다).
 */
export async function collectConfigDirAsync(dir = CONFIG_DIR, { sliceMs = 15 } = {}) {
  const out = {};
  let ents = [];
  try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return out; }
  const maybeYield = createYielder(sliceMs);
  for (const e of ents) {
    if (!isCollectable(e)) continue;
    const name = e.name;
    try {
      const st = await fs.promises.stat(path.join(dir, name));
      if (st.size > fileCapFor(name)) { (out[SKIPPED_META] ||= []).push({ name, size: st.size }); continue; }
      putCollected(out, name, await fs.promises.readFile(path.join(dir, name), 'utf8'));
    } catch { /* skip */ }
    await maybeYield();
  }
  return out;
}

const gzipAsync = promisify(zlib.gzip);
/*
 * v2.620(PERF2620-01): 압축은 비동기 `zlib.gzip`(libuv 스레드)로 한다 — `gzipSync` 는 아카이브(중앙 설정 + 전 엣지 설정 사본)가
 * 20MB 면 약 0.13초, 60MB 면 약 0.46초 메인 루프를 멈췄다(JSON.stringify 몫은 남는다 — 실측 정지의 약 2/3).
 * 비동기가 되면서 두 백업이 겹칠 수 있으므로(정기·변경·수동·복원 전) **한 줄로 세운다** — 겹치면 지문 생략 판정
 * (`_lastFingerprint`, v2.590 P1)이 앞 백업의 완료를 보지 못해 같은 내용 백업이 두 개 생기고, prune(자동 사유 슬롯)이
 * 쓰는 중인 목록을 본다.
 */
let _backupChain = Promise.resolve();

/** 백업 아카이브 1개 생성(비동기, v2.620 PERF2620-01). reason: 'manual'|'schedule'|'change'|'startup'|'pre-restore'. */
export function createBackup(reason = 'manual', opts = {}) {
  const run = _backupChain.then(() => createBackupInner(reason, opts));
  _backupChain = run.catch(() => {});   // 한 백업의 실패가 다음 백업을 막지 않게
  return run;
}

async function createBackupInner(reason, { retention = 30, skipIfUnchanged = false } = {}) {
  ensureDir();
  const files = await collectConfigDirAsync();
  const redactedMeta = files[REDACTED_META] || null; delete files[REDACTED_META];
  const skippedFiles = files[SKIPPED_META] || []; delete files[SKIPPED_META];
  const fp = settingsFingerprint(files);
  // v2.590 P1: 변경 감시가 깨웠는데 설정 내용이 직전 백업과 같으면(상태 파일만 바뀜) 만들지 않는다 — 사유를 돌려 호출부가 기록한다.
  if (skipIfUnchanged && _lastFingerprint && fp === _lastFingerprint) return { skipped: true, reason, why: 'unchanged' };
  const central = { version: currentVersion(), files, redacted: redactedMeta, skipped: skippedFiles.length ? skippedFiles : undefined };
  let edges = getAllAgentConfigs();
  let archive = { v: 1, createdAt: Date.now(), reason, central, edges };
  let raw = Buffer.from(JSON.stringify(archive));
  // v2.768(점검 R3-C5-01): 해제 상한을 넘는 번들은 만들지 않는다 — 엣지 사본을 빼고 다시 재고, 중앙만으로도 넘으면 실패로 알린다.
  let edgesOmitted = null;
  const warnings = [];
  if (raw.length > _archiveCap) {
    const agents = Object.keys(edges);
    edgesOmitted = { agents, bytes: raw.length, capBytes: _archiveCap };
    edges = {};
    archive = { v: 1, createdAt: archive.createdAt, reason, central, edges, edgesOmitted };
    raw = Buffer.from(JSON.stringify(archive));
    if (raw.length > _archiveCap) {
      const err = new Error(`백업 크기(중앙 설정만 ${raw.length}바이트)가 복원 상한(${_archiveCap}바이트)을 넘어 만들지 않았습니다 — 열 수 없는 백업이 됩니다.`);
      err.code = 'BACKUP_TOO_LARGE';
      throw err;
    }
    warnings.push(`번들 크기(${edgesOmitted.bytes}바이트)가 복원 상한(${_archiveCap}바이트)을 넘어 엣지 설정 사본 ${agents.length}곳을 뺐습니다 — 이 백업에는 중앙 설정만 있습니다.`);
    console.warn(`[backup] ${warnings[0]}`);
  }
  const gz = await gzipAsync(raw);
  raw = null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeReason = /^[a-z-]{1,20}$/.test(String(reason)) ? reason : 'manual';
  const name = `portal-backup-${stamp}-${safeReason}.json.gz`;
  // v2.689(G2 B3): 원자 쓰기(tmp + fsync + rename) — 직접 쓰기는 디스크 풀·크래시 때 잘린 .json.gz 를 남겨 목록의 '최신 백업' 이
  //   되고, 이어지는 prune 이 온전한 오래된 백업을 지웠다. 쓰기가 실패하면 여기서 던지므로 prune·지문 갱신은 성공 뒤에만 돈다.
  atomicWriteFileSync(path.join(BACKUP_DIR, name), gz, { mode: 0o600 });
  _lastFingerprint = fp;
  pruneBackups(retention);
  // v3.111(A14): 작업 기록(감사) 파일 사본 — 번들(설정 · 64MB 해제 상한)에 넣을 수 없는 크기라 백업 폴더 안 사본 폴더로 따로 둔다. 실패는 백업을 실패로 만들지 않고 경고로 밝힌다.
  //   반증 v3.111-8: 사본 만들기는 백업 사슬 **밖에서** 돈다(동시 1건 · 응답을 기다리지 않음) — 첫 사본(3년치 · 엣지 기록)이 백업 · 복원 줄을 오래 붙잡았다.
  //   결과에는 이번에 시작했는지와 **지난 사본 결과**를 싣는다(지난 실패는 경고로).
  const started = startAuditMirror();
  const audit = { ...auditMirrorStatus(), started };
  if (audit.last && audit.last.errors && audit.last.errors.length) warnings.push(`지난 작업 기록 사본 중 ${audit.last.errors.length}개를 만들지 못했습니다(${audit.last.errors.slice(0, 3).join(' · ')}) — 백업 폴더(backups/audit)의 디스크 · 권한을 확인하십시오.`);
  const edgeAgents = Object.keys(edges);
  const redacted = redactedMeta ? Object.values(redactedMeta).reduce((n, ks) => n + ks.length, 0) : 0;
  return { name, size: gz.length, createdAt: archive.createdAt, reason, centralFiles: Object.keys(central.files).length, edges: edgeAgents.length, edgeAgents, redacted, skipped: skippedFiles, sizeCapBytes: FILE_SIZE_CAP, edgesOmitted, warnings, audit };
}

/**
 * v3.111(작업 기록 설계 정렬 A14 — 결정 D12 '보관 3년' · 설계 '법인 관리자도 지우지 못함'): 작업 기록 파일 사본.
 *   대상: 이 포탈의 `audit.ndjson`(지금 파일) · `audit-archive/audit-YYYY-MM.ndjson`(달별 보관) · 중앙이면 `edge-audit/<엣지>/audit-YYYY-MM.ndjson` · `edge-audit/agents.json`.
 *   예전에는 셋 다 백업 밖이었다(번들은 CONFIG_DIR 의 .json · .env 만 · 파일당 8MB · 해제 64MB 상한 — 3년치 기록은 들어가지 않는다).
 *   · 위치: `backups/audit/` 아래 같은 상대 경로 + `.gz`(번들 목록 · 정리 · 복원과 섞이지 않는다 — listBackups 는 portal-backup-*.json.gz 만 본다).
 *   · 바뀐 파일만(크기 · 수정 시각이 사본 목록과 다를 때) 스트림으로 압축해 임시 파일 → 이름 바꾸기(반쯤 쓴 사본을 남기지 않는다). 시간 기준 양보.
 *   · **원본이 지워져도 사본은 지우지 않는다** — 사본은 원본이 지워진 경우를 위한 것이다. 사본은 이름의 달이 보관 기간(하한 3년)을 지난 것만 지운다
 *     (지금 파일 사본은 덮어쓴다). 사본 목록(manifest.json)에 원본 크기 · sha256 · 복사 시각을 적는다.
 *   · **복원하지 않는다** — 작업 기록은 추가 전용이라 옛 사본으로 덮으면 그 뒤의 기록이 사라진다(되돌릴 설정이 아니다). 사람이 사본을 내려받아 대조한다.
 */
// path.resolve(path.join 아님): 설정 파일 목록 생성기(scripts/config-doc.mjs)가 이 사본 경로를 CONFIG_DIR 의 파일로 잘못 세지 않게.
export const AUDIT_COPY_DIR = () => path.resolve(BACKUP_DIR, 'audit');
const AUDIT_MONTH_FILE_RE = /^audit-(\d{4})-(0[1-9]|1[0-2])\.ndjson$/;
const EDGE_KEY_RE = /^a-[0-9a-f]{16}$/;
async function listAuditSources() {
  const out = [];
  const add = (abs, rel) => out.push({ abs, rel });
  add(path.resolve(CONFIG_DIR, 'audit.ndjson'), 'current/audit.ndjson');
  try { for (const n of await fs.promises.readdir(path.resolve(CONFIG_DIR, 'audit-archive'))) if (AUDIT_MONTH_FILE_RE.test(n)) add(path.resolve(CONFIG_DIR, 'audit-archive', n), `archive/${n}`); } catch { /* 없음 */ }
  const edgeDir = path.resolve(CONFIG_DIR, 'edge-audit');
  let keys = [];
  try { keys = (await fs.promises.readdir(edgeDir)).filter((k) => EDGE_KEY_RE.test(k)); } catch { keys = []; }
  if (keys.length) add(path.resolve(edgeDir, 'agents.json'), 'edge-audit/agents.json');
  for (const k of keys) {
    try { for (const n of await fs.promises.readdir(path.resolve(edgeDir, k))) if (AUDIT_MONTH_FILE_RE.test(n)) add(path.resolve(edgeDir, k, n), `edge-audit/${k}/${n}`); } catch { /* 그 엣지만 건너뜀 */ }
  }
  return out;
}
let _mirrorRun = null;
let _mirrorLast = null;
/** 사본 만들기를 백업 사슬 밖에서 시작한다(이미 돌고 있으면 새로 시작하지 않는다). 시작했으면 true. */
export function startAuditMirror() {
  if (_mirrorRun) return false;
  _mirrorRun = mirrorAuditFiles()
    .then((r) => { _mirrorLast = { ...r, at: Date.now() }; if (r.errors?.length) console.warn(`[backup] 작업 기록 사본 ${r.errors.length}개를 만들지 못했습니다: ${r.errors.slice(0, 3).join(' · ')}`); })
    .catch((e) => { _mirrorLast = { ok: false, errors: [String(e?.code || e?.message || e).slice(0, 120)], at: Date.now() }; })
    .finally(() => { _mirrorRun = null; });
  return true;
}
/** 사본 만들기 상태 — 돌고 있는지 · 지난 결과. */
export function auditMirrorStatus() { return { running: !!_mirrorRun, last: _mirrorLast }; }
/** 시험용 — 돌고 있는 사본 만들기가 끝나기를 기다린다. */
export function _awaitAuditMirrorForTest() { return _mirrorRun || Promise.resolve(); }
export async function mirrorAuditFiles({ now = Date.now(), retentionDays = AUDIT_RETENTION_DAYS } = {}) {
  const dir = AUDIT_COPY_DIR();
  const manPath = path.resolve(dir, 'manifest.json');
  let man = { files: {} };
  try { const j = JSON.parse(await fs.promises.readFile(manPath, 'utf8')); if (j && typeof j === 'object' && j.files && typeof j.files === 'object') man = { files: j.files }; } catch { /* 처음 · 손상 — 전부 다시 복사 */ }
  const maybeYield = createYielder(15);
  const res = { ok: true, copied: 0, unchanged: 0, files: 0, bytes: 0, errors: [], removed: 0 };
  const cut = now - Math.max(1095, Number(retentionDays) || 1095) * 86_400_000;
  const pastRetention = (rel) => { const m = /audit-(\d{4})-(0[1-9]|1[0-2])\.ndjson$/.exec(rel); return !!m && Date.UTC(Number(m[1]), Number(m[2]), 1) <= cut; };
  for (const { abs, rel } of await listAuditSources()) {
    if (pastRetention(rel)) continue;   // 보관 기간이 지난 달은 복사하지 않는다(곧 원본도 정리된다 — 아래에서 사본도 지운다)
    let st;
    try { st = await fs.promises.stat(abs); } catch (e) { if (e?.code !== 'ENOENT') res.errors.push(`${rel}: ${e?.code || 'stat'}`); continue; }
    if (!st.isFile()) continue;
    res.files += 1; res.bytes += st.size;
    const prev = man.files[rel];
    const target = path.resolve(dir, `${rel}.gz`);
    let exists = false;
    try { exists = (await fs.promises.stat(target)).isFile(); } catch { exists = false; }
    if (exists && prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs) { res.unchanged += 1; continue; }
    const tmp = `${target}.tmp-${process.pid}`;
    try {
      await fs.promises.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      // 압축하면서 같은 바이트로 sha256 을 낸다(파일을 두 번 읽지 않는다 · 읽는 사이 자란 줄과 해시가 어긋나지 않는다).
      const h = crypto.createHash('sha256');
      // 반증 2차-6: stat 때의 크기까지만 읽는다(자라는 지금 파일 — 사본 목록의 크기 · 해시가 같은 바이트를 가리키게).
      await pipeline(st.size > 0 ? fs.createReadStream(abs, { end: st.size - 1 }) : Readable.from([]), async function* (src) { for await (const c of src) { h.update(c); yield c; } }, zlib.createGzip(), fs.createWriteStream(tmp, { mode: 0o600 }));
      await fs.promises.rename(tmp, target);
      man.files[rel] = { size: st.size, mtimeMs: st.mtimeMs, sha256: h.digest('hex'), copiedAt: now };
      res.copied += 1;
    } catch (e) {
      try { await fs.promises.rm(tmp, { force: true }); } catch { /* */ }
      res.errors.push(`${rel}: ${String(e?.code || 'copy').slice(0, 40)}`);
    }
    await maybeYield();
  }
  // 보관 기간이 지난 달의 사본만 지운다(원본이 없어도 기간 안이면 남긴다 — 위 머리말).
  for (const rel of Object.keys(man.files)) {
    if (!pastRetention(rel)) continue;
    try { await fs.promises.rm(path.resolve(dir, `${rel}.gz`), { force: true }); delete man.files[rel]; res.removed += 1; } catch { /* 다음에 */ }
  }
  try { await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 }); atomicWriteFileSync(manPath, JSON.stringify({ v: 1, at: now, files: man.files }), { mode: 0o600 }); }
  catch (e) { res.errors.push(`manifest.json: ${String(e?.code || 'write').slice(0, 40)}`); }
  res.ok = res.errors.length === 0;
  return res;
}

/** 보관 개수 초과분(오래된 것)을 삭제. */
export function pruneBackups(keep = 30) {
  let list = listBackups();
  // v2.590 P1: 자동 사유(change·startup)는 최신 AUTO_REASON_KEEP 개까지만 — 그 이상은 정기·수동보다 먼저 지운다.
  // 보관 개수가 그보다 작으면 자동 사유 상한도 그만큼(보관 개수를 넘는 상한은 뜻이 없다).
  const autoKeep = Math.min(AUTO_REASON_KEEP, Math.max(1, keep));
  let auto = 0;
  const kept = [];
  for (const b of list) {
    if (AUTO_REASONS.has(reasonOfName(b.name)) && ++auto > autoKeep) { try { fs.unlinkSync(path.join(BACKUP_DIR, b.name)); } catch { /* */ } continue; }
    kept.push(b);
  }
  list = kept;
  for (const b of list.slice(keep)) { try { fs.unlinkSync(path.join(BACKUP_DIR, b.name)); } catch { /* */ } }
}

/** 백업 목록(최신순) — { name, size, at }. */
export function listBackups() {
  ensureDir();
  let files = [];
  try { files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.json.gz')); } catch { return []; }
  return files.map((name) => {
    let size = 0, at = 0;
    try { const st = fs.statSync(path.join(BACKUP_DIR, name)); size = st.size; at = st.mtimeMs; } catch { /* */ }
    return { name, size, at, reason: reasonOfName(name) };
  }).sort((a, b) => b.at - a.at);
}

function safeName(name) {
  // 경로 조작 방지: 파일명만 허용.
  const base = path.basename(String(name || ''));
  if (!/^portal-backup-[\w.-]+\.json\.gz$/.test(base)) return null;
  return base;
}

/** 백업 파일의 절대경로(다운로드용). 없으면 null. */
export function backupPath(name) {
  const n = safeName(name);
  if (!n) return null;
  const p = path.join(BACKUP_DIR, n);
  return fs.existsSync(p) ? p : null;
}

export function deleteBackup(name) {
  const p = backupPath(name);
  if (!p) return false;
  fs.unlinkSync(p);
  return true;
}

/**
 * 아카이브 내용 파싱(요약/복원용) — 사유를 구분한다(v2.768 점검 R3-C5-01): 'not-found'(없음·이름 오류) · 'too-large'(해제 상한 초과) ·
 * 'corrupt'(gzip·JSON 손상). 예전에는 셋 다 null → 라우트가 '백업을 찾을 수 없습니다'(404) 라고 해 원인을 숨겼다.
 * @returns {{ ok:true, archive:object } | { ok:false, code:'not-found'|'too-large'|'corrupt' }}
 */
export function readBackupDetailed(name) {
  const p = backupPath(name);
  if (!p) return { ok: false, code: 'not-found' };
  let buf;
  try { buf = fs.readFileSync(p); } catch (e) { return { ok: false, code: e?.code === 'ENOENT' ? 'not-found' : 'corrupt' }; }
  // 상한은 위 parseUploadedArchive 와 같은 이유(손상·조작된 백업 파일도 프로세스를 밀지 못하게).
  let text;
  try { text = zlib.gunzipSync(buf, { maxOutputLength: _archiveCap }).toString('utf8'); }
  catch (e) { return { ok: false, code: e?.code === 'ERR_BUFFER_TOO_LARGE' || e instanceof RangeError ? 'too-large' : 'corrupt' }; }
  try {
    const archive = JSON.parse(text);
    return archive && typeof archive === 'object' ? { ok: true, archive } : { ok: false, code: 'corrupt' };
  } catch { return { ok: false, code: 'corrupt' }; }
}
/** 라우트용 사유 문구·상태 코드(v2.768 점검 R3-C5-01). */
export function readBackupFailure(code) {
  if (code === 'too-large') return { status: 422, error: 'backup-too-large', reason: `백업 내용이 해제 상한(${Math.round(MAX_ARCHIVE_BYTES / 1048576)}MB)을 넘어 열 수 없습니다 — 엣지 설정 사본이 큰 옛 백업일 수 있습니다. 이 백업은 보기·복원할 수 없습니다.` };
  if (code === 'corrupt') return { status: 422, error: 'backup-corrupt', reason: '백업 파일이 손상돼 열 수 없습니다(gzip 또는 JSON 오류).' };
  return { status: 404, error: 'not-found', reason: '백업을 찾을 수 없습니다.' };
}
/** 예전 모양(없거나 열 수 없으면 null) — 사유가 필요하면 readBackupDetailed. */
export function readBackup(name) {
  const r = readBackupDetailed(name);
  return r.ok ? r.archive : null;
}

/**
 * 중앙 설정 복원 — 복원 전 현재 설정을 안전 백업(reason=pre-restore)한 뒤, 아카이브의 central.files 를 적용한다.
 * v2.768(점검 R3-C5-02 — 재현): JSON 설정은 **바로 덮지 않고 예약**한다(backup/stagedRestore.js) — 바로 덮으면 인메모리 판본을 가진
 *   모듈(엣지 토큰 touch·게시판·OTP 카운터 저장 등)의 다음 저장이 재시작 전에 복원을 되돌렸다. 예약은 다음 기동 때 다른 모듈이 읽기 전에
 *   적용된다. `.env` 는 systemd 가 기동 전에 읽으므로 지금 쓴다(가림 병합·보안 스위치 고정 유지). session-state.json 은 복원하지 않는다
 *   (stagedRestore.js RESTORE_EXCLUDE — 세션 폐기 목록을 되돌리면 보안 후퇴).
 * @param archive readBackup 결과 또는 업로드 파싱 결과
 */
export async function restoreCentral(archive, { retention = 30, source = null } = {}) {
  if (!archive || !archive.central || typeof archive.central.files !== 'object') throw new Error('유효하지 않은 백업 아카이브');
  // v2.590 P2: 사전 백업도 **설정된 보관 개수**로 정리한다 — 기본값 30 으로 잘라 보관 100 인 현장에서 오래된 백업
  // (방금 복원한 원본 포함)이 조용히 지워졌다.
  // v2.620(PERF2620-01): createBackup 이 비동기가 됐다 — 사전 백업이 **끝난 뒤에** 덮어쓴다(기다리지 않으면 덮어쓴 뒤의
  //   설정이 '복원 전' 백업에 들어간다). 사전 백업이 실패하면 예전처럼 던져 복원을 멈춘다.
  await createBackup('pre-restore', { retention });
  ensureDir();
  let restored = 0;
  const failed = [];   // [{file, reason}] — 쓰기에 실패한(또는 적용할 수 없는) 파일(v2.689 G2 B4)
  const excluded = []; // [{file, reason}] — 복원하지 않는 파일(v2.768)
  const toStage = {};
  const envWrites = [];
  let envRestored = 0; const envDropped = []; const envPinned = []; const keysKept = [];
  let dirIssue = null;
  try { fs.accessSync(CONFIG_DIR, fs.constants.W_OK); } catch (e) { dirIssue = String(e?.code || e?.message || e).slice(0, 200); }
  for (const [name, content0] of Object.entries(archive.central.files)) {
    const base = path.basename(name);
    if (base === REDACTED_META || base === SKIPPED_META) continue; // 메타 키는 파일이 아니다
    if (DENY_NAMES.has(base) || !ALLOW_EXT.has(path.extname(base).toLowerCase())) continue;
    if (RESTORE_EXCLUDE.has(base)) { excluded.push({ file: base, reason: RESTORE_EXCLUDE.get(base) }); continue; }
    let content = content0;
    // v2.538: 번들의 .env 는 키·토큰이 가려져 있다 — 현재 파일의 값으로 되살리고, 없으면 그 줄을 버린다
    // (빈 값으로 덮어써 AUTH_SECRET 을 지우면 전 세션이 무효가 된다).
    if (path.extname(base).toLowerCase() === '.env') {
      let cur = ''; let curErr = '';
      try { cur = fs.readFileSync(path.join(CONFIG_DIR, base), 'utf8'); } catch (e) { if (e?.code !== 'ENOENT') curErr = String(e?.code || 'read-error').slice(0, 32); }
      // 87회차 R1(재현 — 84 F3 의 형제 경로): 지금 파일의 **읽기 오류**(EACCES · EIO — install.sh 가 안내하는 root 소유 portal.env)를 '없음' 으로 보고 합쳐,
      //   번들에서 가려진 AUTH_SECRET · CENTRAL_TOKEN 줄을 전부 버리고 호스트에만 있는 보안 스위치 줄도 잃은 파일로 덮었다(failed 0 — 조용히).
      //   읽기 오류면 이 파일은 복원하지 않는다(지금 파일 그대로 — 79회차 R1 의 SSH 키 저장소와 같은 규칙).
      if (curErr) { failed.push({ file: base, reason: `지금 ${base} 를 읽지 못해(${curErr}) 복원하지 않았습니다 — 번들에는 키 · 토큰이 가려져 있어 지금 파일과 합쳐야 합니다. 파일 권한 · 소유자를 확인한 뒤 다시 복원하세요(지금 파일은 그대로입니다).` }); continue; }
      const m = mergeRedactedEnv(String(content0), cur);
      content = m.text; envRestored += m.restored; envDropped.push(...m.dropped.map((k) => `${base}:${k}`));
      // 2026-10-09 검토 S-10: 보안 스위치(서명 정책·TLS 예외·인증)는 호스트 값을 유지한다 — 복원이 보호를 약하게 만들지 못하게.
      const p = pinHostSecurityEnv(content, cur);
      content = p.text; envPinned.push(...p.pinned.map((k) => `${base}:${k}`));
      envWrites.push([base, String(content)]);
      continue;
    }
    // 7b: 번들의 SSH 키 저장소는 개인키 · 비밀번호가 가려져 있다 — 지금 파일의 같은 키(지문) · 같은 계정(id)으로 되살리고, 못 살리는 키는 뺀다.
    if (base === KEY_FILE_NAME) {
      // 79회차 반증(재현): 읽기 오류(EACCES · EIO)를 '없음' 으로 보고 합치면 개인키가 가려진 키만 남은 파일이 지금 봉인본(유일한 사본) 자리에 예약됐다 — 손상 · 보존본만 남은 상태도 같다(판정 keyStoreNow 하나 · 적용할 때도 같은 함수).
      const { text: cur, issue } = keyStoreNow(CONFIG_DIR);
      if (issue) { failed.push({ file: base, reason: issue }); continue; }
      // 여기서 합치는 것은 안내(되살리지 못할 것 · 남길 것)를 위해서다 — **예약에는 번들의 가림 표지를 그대로** 싣고, 실제로 합치는 것은 적용할 때 한 번이다(stagedRestore reconcileForApply).
      //   합친 결과를 실으면 예약할 때의 비밀번호가 번들의 값처럼 굳어, 재시작 전에 사람이 바꾼 비밀번호를 옛 값으로 되돌렸다(재현 — 옛 비밀번호가 다시 나가 거부됐다).
      const m = mergeRedactedKeyStore(String(content0), cur);
      envDropped.push(...m.dropped.slice(0, 64).map((d) => `${base}:${d}`));   // 되살리지 못한 키 · 계정 비밀(.env 키를 못 살렸을 때와 같은 칸)
      keysKept.push(...(m.kept || []).slice(0, 64));   // 7b 반증 F13: 백업 뒤 등록한 키 · 계정은 지우지 않고 남겼다(번들에 개인키가 없어 되살릴 수 없으므로)
    }
    // v2.769(점검 R4-D1-3): 예약 복원이 받지 않는 이름(공백·'+'·'@'·선행 '.' 등 — 백업 수집은 확장자만 본다)은 예약에서 조용히 빠졌다.
    //   지금 failed 에 사유와 함께 싣는다(v2.689 G2 B4 '실패를 삼키지 않는다').
    const nameIssue = stagedNameIssue(base);
    if (nameIssue) { failed.push({ file: base.slice(0, 200), reason: `예약 복원 불가 이름(${nameIssue}) — 이 파일은 복원되지 않습니다` }); continue; }
    // v2.689(G2 B4) 유지: 적용할 수 없는 파일을 지금 알린다(디렉터리가 그 이름을 차지 · 설정 디렉터리 쓰기 불가). 실제 쓰기 실패는
    //   기동 시 적용 결과(stagedRestoreStatus().last.failed)와 로그가 말한다.
    const target = path.join(CONFIG_DIR, base);
    let why = dirIssue;
    if (!why) { try { if (fs.statSync(target).isDirectory()) why = 'EISDIR'; } catch { /* 없음 — 새로 만든다 */ } }
    if (why) { failed.push({ file: base, reason: why }); continue; }
    toStage[base] = String(content);
  }
  // 예약을 먼저 쓴다 — 예약이 실패하면 .env 도 건드리지 않고 던진다(반쪽 복원 방지).
  const names = Object.keys(toStage);
  let stage = null;
  if (names.length) {
    stage = stageRestore(toStage, { configDir: CONFIG_DIR, source }); restored += stage.files.length;
    // v2.769(점검 R4-D1-3): 위에서 걸렀어도 예약이 다시 거른 것이 있으면(판정이 갈린 경우) 조용히 버리지 않는다.
    for (const d of stage.dropped || []) failed.push({ file: d.file, reason: `예약 복원 불가 이름(${d.reason}) — 이 파일은 복원되지 않습니다` });
  }
  // v2.769(점검 R4-D1-2): 적용 시 엣지 토큰은 현재 파일 우선 병합이다 — 백업에만 있는 항목(백업 이후 폐기했을 수 있다)이 되살아나는 개수를
  //   지금 미리 알린다. 실제 병합 결과는 기동 때 적용 결과(warnings)·로그가 말한다.
  const warnings = [];
  if (toStage['central-agent-tokens.json'] != null) {
    let cur = null; try { cur = fs.readFileSync(path.join(CONFIG_DIR, 'central-agent-tokens.json'), 'utf8'); } catch { /* 없음 */ }
    const pv = reconcileAgentTokensText(toStage['central-agent-tokens.json'], cur);
    if (pv.revived.length) warnings.push({ file: 'central-agent-tokens.json', reason: `재시작 때 백업에만 있는 엣지 토큰 ${pv.revived.length}개(${pv.revived.slice(0, 10).join(', ')}${pv.revived.length > 10 ? ' …' : ''})가 되살아납니다 — 같은 엣지의 현재 토큰은 유지됩니다. 백업 이후 폐기한 토큰이면 재시작 뒤 다시 폐기하세요.` });
  }
  if (toStage[KEY_FILE_NAME] != null) warnings.push({ file: KEY_FILE_NAME, reason: '재시작 때 그 시점의 SSH 키 · 공통 계정과 합칩니다(백업에는 개인키 · 비밀번호가 없습니다). 그 전에 키나 계정을 지우거나 계정의 로그인 이름을 바꾸면 그 항목의 개인키 · 비밀번호는 되살리지 못합니다.' });
  if (toStage['users.json'] != null) warnings.push({ file: 'users.json', reason: '재시작 때 모든 계정의 세션 버전을 올립니다 — 백업 이후 폐기한 세션이 되살아나지 않게 모든 사용자가 다시 로그인해야 합니다.' });
  // 보안 잔여 11-27 M3(반증 S-5): 봉인된 OTP 키는 그 키(secrets-key · SECRETS_KEY — 번들 밖)로만 열린다. 다른 호스트 · 다른 키로 복원하면 재시작 뒤 그 계정은
  //   OTP 로 로그인하지 못한다(관리자 전원이면 웹 관리자 접근 불가 — 콘솔 도구로만 복구). 막지 않고 지금 알린다(판정은 부작용 없음 — 키를 만들지 않는다).
  if (toStage['users.json'] != null) {
    let un = null;
    try { un = countUnopenableSealed(toStage['users.json'], USER_SECRET_FIELDS); } catch { un = null; }
    if (un?.unopenable) {
      const admins = un.records.filter((r) => r.role && (isAdminTier(r.role) || r.role === 'operator')).length;
      // 반증 1회차 M-3: 이 호스트에 키가 **없으면** 콘솔 도구도 같은 사유로 거절한다(도구는 키를 만들지 않는다) — 그때의 탈출구(KEY_LOST_GUIDE)를 정확히 싣는다.
      const next = un.keyUsable
        ? '원래 키(secrets-key · SECRETS_KEY)를 함께 옮기거나, 재시작 뒤 콘솔 도구(sudo vmware-portal-otp <계정>)로 이 포탈의 키로 다시 등록하세요.'
        : `이 포탈에는 자격증명 암호화 키가 없어 재시작 뒤 콘솔 도구로도 다시 등록할 수 없습니다 — 원래 키(secrets-key · SECRETS_KEY)를 함께 옮기세요. ${KEY_LOST_GUIDE}`;
      warnings.push({ file: 'users.json', reason: `번들의 OTP 키 ${un.unopenable}개(고권한 계정 ${admins}개)를 이 포탈의 암호화 키로 열 수 없습니다 — 재시작 뒤 그 계정은 OTP 로 로그인하지 못합니다. ${next}` });
    }
  }
  for (const w of warnings) console.warn(`[backup] 복원 경고 — ${w.file}: ${w.reason}`);
  // 원자적 쓰기 — 복원 도중 정전/디스크풀이면 핵심 설정이 부분기록으로 손상된 채 남는다. tmp+rename으로 온전본만 남긴다.
  for (const [base, content] of envWrites) {
    try { atomicWriteFileSync(path.join(CONFIG_DIR, base), content); restored++; }
    catch (e) { failed.push({ file: base, reason: String(e?.code || e?.message || e).slice(0, 200) }); }
  }
  if (failed.length) console.warn(`[backup] 복원 실패 ${failed.length}개: ${failed.map((f) => `${f.file}(${f.reason})`).join(', ').slice(0, 500)}`);
  return {
    restored, failed, excluded, warnings,
    staged: stage ? stage.files : [], stagedReplaced: !!stage?.replaced, pendingRestart: !!stage,
    envWritten: envWrites.length,
    edges: Object.keys(archive.edges || {}).length, envKeysRestored: envRestored, envKeysDropped: envDropped, envKeysPinned: envPinned, sshKeysKept: keysKept,
  };
}

/** 업로드된 gzip 아카이브 버퍼를 파싱. */
/**
 * ⚠⚠ `maxOutputLength` 를 지우지 말 것(v2.577). gzip 은 증폭비가 1000:1 을 넘길 수 있어
 * 상한 없는 `gunzipSync` 는 작은 입력으로 프로세스 메모리를 밀어 올린다(zip bomb).
 * 형제 파일 `upgrade/archive.js:66,106` 은 v2.488(L-1)에 이미 상한을 받았는데 여기만 빠져
 * 있었다 — CLAUDE.md 가 반복해 경고하는 '형제 경로 누락' 패턴이다.
 * ⚠ **정직 기록**: v2.577 시점에 `parseUploadedArchive` 를 부르는 라우트는 **없다**(전수 확인) —
 * 즉 지금 도달 가능한 취약점이 아니라 **잠재**다. 그래도 막는 이유는 이름이 'Uploaded' 이고,
 * 업로드 라우트를 붙이는 순간 상한 없는 경로가 되기 때문이다.
 */
export function parseUploadedArchive(buf) {
  try { return JSON.parse(zlib.gunzipSync(buf, { maxOutputLength: MAX_ARCHIVE_BYTES }).toString('utf8')); }
  catch (e) { throw new Error(`백업 파일 해석 실패: ${e.message}`); }
}

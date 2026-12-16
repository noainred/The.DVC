/**
 * Orchestrates the auto-upgrade feature for the running portal: tracks the last
 * check, runs the optional background watcher (local folder + remote source),
 * applies newer bundles, pushes them to edges, and re-execs the process.
 *
 * Settings come from settings.js (env defaults + values edited in the admin UI)
 * and can be reloaded at runtime. Everything is a no-op unless enabled.
 */

import fs from 'node:fs';
import path from 'node:path';
import { currentVersion, config } from '../config.js';
import { loadSettings, saveSettings, redactSettings, clampPollMs, upgradeSettingsWriteRefusal } from './settings.js';
import { READ_RETRY_MS } from '../util/jsonFileRead.js';   // 123회차: 읽기 오류 뒤 다시 읽기 간격(설정 파일 공용 읽기와 같은 값)
import { checkpointConfigDbs } from './dbCheckpoint.js';
import {
  findNewerArchive, upgradeFromArchive, checkRemote, upgradeFromRemote,
  restartProcess, pushBundleToEdge, vstr, safeUrlText,
} from './upgrade.js';
import { signatureStatus, manifestPathForArchive, readManifestFile } from './signature.js';     // v2.730(검토 S-10): 화면이 서명 검증 상태를 보인다
import { rememberRemoteCheck } from './versionsDoc.js'; // v2.730(검토 I-08): 직전 정상 확인 결과 유지 계약
import { resolveBundleBytes, bundleFromArchive, lastBundleReject } from './bundleSource.js';
import { pushUpgradeToCollectors, pushConcurrencyOf } from '../collector/upgradePush.js'; // v2.741(TIMING-07): push 동시 개수(엣지 push 도 같은 값)
import { loadCollectors } from '../collector/registry.js';
// v2.736.2(사용자 신고 — 자동 업그레이드가 왜 안 되는지 화면이 말하지 않았다): 상태 판정 + 기록 정제 + 재시작 뒤에도 남는 기록.
import { autoUpgradeState, sanitizeCheck, sanitizeResult, sanitizeTick, restoreStatus, sanitizeDeferral } from './autoState.js';
import { upgradeStatusFile, readUpgradeStatus, writeUpgradeStatus } from './statusStore.js';
// v2.859(사용자 요청 — 중앙이 업그레이드되면 엣지도 모두 자동 업그레이드): 적용한 번들을 패키지 폴더에 보관하고(fleetBundle), 뒤처진 엣지에
//   주기적으로 다시 민다(edgeSync). 둘 다 설정 edgeAutoUpgrade(기본 켬)를 따른다.
import { keepBundle } from './fleetBundle.js';
import { EdgeSyncRunner, legacyEdgesOf } from './edgeSync.js';   // 보안 잔여 11-27 L2: 적용 직후 push 도 동기화와 같은 목록 판정
import { runningScans, resumeOutlookText, queuedScans } from '../util/scanJournal.js'; // v2.737: 실행 중 스캔이 끝날 때까지 자동 적용을 미룬다 · v2.742: 대기 요청
import { runningBulkDeploys as bulkDeployRuns } from '../agent/bulkDeploy.js';             // v2.742(TIMING-04): 진행 중인 에이전트 대량 배포도 기다린다(읽기만)
import { runnerStatus as vmcloneRunnerStatus } from '../vmclone/runner.js';  // v2.741(TIMING-01 ③): 실행 중 VM 복제 잡도 기다린다(읽기만)
import { getJob as vmcloneJob } from '../vmclone/store.js';
import { runningBareosFinishes } from '../vmclone/execOp.js';   // v2.874(점검 B2-02): Bareos 복원 마무리(NIC 끊기 · 검증 — vCenter 줄)도 기다린다(읽기만)
import { runningVeeamWork } from '../veeam/run/inflight.js';   // 전체 점검 2회차 V-3: Veeam 관리 작업 · 보내는 중 실행 · 엣지 대행 상태 변경도 기다린다(읽기만)
import { runningAuditWork } from '../focusmon/audit/inflight.js';   // 전체 점검 50회차 R3: 집중 모니터링 root 작업도 기다린다(읽기만)
import { runningBareosWork } from '../bareos/inflight.js';   // v2.825.1(G15): 엣지 대행 작업·늦은 회신·자동 설정도 기다린다(재시작하면 결과를 잃는다 · 읽기만)
import { runnerStatus as ossecRunnerStatus } from '../ossec/runner.js';   // 반증 10회차 S10-2(계약 C2): 도는 OS 보안 점검 회차도 기다린다(읽기만)
import { runningPwrotateWork } from '../pwrotate/inflight.js';   // v3.95: 도는 비밀번호 변경 회차 · 엣지 대행 묶음도 기다린다(읽기만)
import { poolSettled } from '../util/pool.js';
import { numOrNull } from '../util/numOrNull.js';
import { localStamp } from '../util/dayKey.js';       // v2.740(B-08): 사람이 읽는 시각은 포탈 시각
import { cmpVersion } from '../util/cmpVersion.js';

/**
 * v2.737(사용자 신고 "업그레이드되면 scan 하던 게 중단된다"): 자동 적용은 이 노드에서 **실행 중인 스캔**(아이실론 du·iDRAC 대역·IP 대역 —
 *   util/scanJournal)이 끝날 때까지 기다린다. 상한(기본 2시간)을 넘기면 적용한다 — 끝나지 않는 스캔이 업그레이드를 영원히 막지 않게.
 *   기다리는 동안 1분마다 다시 보고, 스캔이 끝나면 곧바로 적용한다(다음 확인 주기까지 미루지 않는다). 0 이면 기다리지 않는다.
 *   ⚠ 수동 '업그레이드 적용' 은 기다리지 않는다(화면이 실행 중 스캔을 먼저 경고한다). 끊긴 스캔은 자동 재개가 잇는다.
 *   51회차 #3(사용자 결정 — 2026-11-17): 중앙이 보낸 번들 push(재시작 요청)도 같은 목록을 같은 상한까지 기다린다 — 재시작만 미루면 옛 프로세스가
 *   새 파일을 읽게 되므로 **설치 자체를 미룬다**(번들을 메모리에 들고 있다가 설치 · 재시작 — upgrade/pushHold.js).
 */
export function scanDeferMaxMs(v = process.env.UPGRADE_SCAN_DEFER_MAX_MS) {
  const n = numOrNull(v);
  if (n == null || n < 0) return 7_200_000;
  return Math.min(12 * 3_600_000, Math.round(n));
}
const DEFER_RECHECK_MS = 60_000;

/**
 * v2.741(감사 TIMING-01 ③): 자동 적용이 기다리는 **실행 중 VM 복제 잡**(vmclone/runner.js — 스캔 기록 밖이다).
 *   복제 도중 재시작이 오면 원본 VM 에 임시 스냅샷(portal-clone-*)이 남고 그 잡을 이어 받는 경로가 없다 — 그래서 스캔처럼 끝나기를 기다린다
 *   (상한은 스캔과 같은 UPGRADE_SCAN_DEFER_MAX_MS). 대기열에만 있는 잡은 아직 아무것도 건드리지 않았으므로 기다리지 않는다.
 * @returns {{kind:'vm-clone', key:string, label:string, since:number|null, phase:string, resumable:false}[]}
 */
export function runningVmClones() {
  let st = null;
  try { st = vmcloneRunnerStatus(); } catch { return []; }
  const r = st?.running;
  if (!r || !r.jobId) return [];
  let name = '';
  try { name = String(vmcloneJob(r.jobId)?.vmName || ''); } catch { name = ''; }
  return [{ kind: 'vm-clone', key: String(r.jobId), label: `VM 복제 ${name || r.jobId}`.slice(0, 120), since: numOrNull(r.startedAt), phase: String(r.phase || '').slice(0, 120), resumable: false }];
}

/**
 * v2.742(감사 TIMING-04): 자동 적용이 기다리는 **진행 중인 에이전트 대량 배포**(agent/bulkDeploy.js — 스캔 기록 밖이다).
 *   실행 상태가 메모리에만 있고 노드마다 원격 install.sh 를 동기로 돌려, 재시작이 오면 진행 기록이 사라지고 설치가 중간에 끊긴 노드가 남을 수 있다
 *   (이어 받는 경로가 없다). 상한은 스캔과 같은 UPGRADE_SCAN_DEFER_MAX_MS 다.
 */
export function runningBulkDeploys() {
  try { return bulkDeployRuns(); } catch { return []; }
}
/** v2.825.1(G15): 재시작하면 결과를 잃는 Bareos 작업(엣지 대행 상태 변경·늦은 회신 대기·자동 설정 — bareos/inflight.js). 상한은 스캔과 같다. */
function bareosWork() {
  let a = []; let b = [];
  try { a = runningBareosWork(); } catch { a = []; }
  try { b = runningBareosFinishes(); } catch { b = []; }   // v2.874(점검 B2-02): 복원 마무리(NIC 끊기 · 검증 — vCenter 줄)
  return [...a, ...b];
}
/** 전체 점검 2회차 V-3: 재시작하면 결과 · 감사를 잃는 Veeam 작업(veeam/run/inflight.js). 상한은 스캔과 같다. */
function veeamWork() {
  try { return runningVeeamWork(); } catch { return []; }
}
/** 전체 점검 50회차 R3: 실행 중인 집중 모니터링 디스크 점검 · 자동 설치 · 접속 준비(focusmon/audit/inflight.js). 상한은 스캔과 같다. */
function focusMonWork() {
  try { return runningAuditWork(); } catch { return []; }
}
/** v3.95: 도는 비밀번호 변경 회차(중앙) · 엣지 대행 묶음(pwrotate/inflight.js). 상한은 스캔과 같다 — 넘기면 적용되고 회차는 멈춤으로 남는다(runner.recover). */
function pwrotateWork() {
  try { return runningPwrotateWork(); } catch { return []; }
}
/**
 * 반증 10회차 S10-2 · R-D3(계약 C2): 도는 **OS 보안 점검 회차**(ossec/runner.js — 메모리에만 있고 이어 받는 경로가 없다). 주 1회 회차는 대상이 많으면 오래 돌고,
 *   재시작이 오면 그 자리에서 끝나 남은 대상이 다음 주까지 남았다(주기 회차는 이제 따라잡기 창 안이면 한 번 더 돌지만 — config.js scheduleDue — 끊기지 않는 것이 먼저).
 *   상한은 다른 긴 작업과 같은 UPGRADE_SCAN_DEFER_MAX_MS. 회차를 세우는 중(starting)은 짧아 기다리지 않는다.
 */
export function runningOssecRuns() {
  let st = null;
  try { st = ossecRunnerStatus(); } catch { return []; }
  const r = st?.running;
  if (!r || !r.id) return [];
  const kind = r.trigger === 'schedule' ? '주기' : '지금 점검';
  const prog = Number.isSafeInteger(r.done) && Number.isSafeInteger(r.planned) ? ` ${r.done}/${r.planned}대` : '';
  return [{ kind: 'ossec', key: `ossec:${String(r.id).slice(0, 60)}`, label: `OS 보안 점검 회차(${kind})${prog}`.slice(0, 120), since: numOrNull(r.started), resumable: false }];
}
/**
 * v2.742(감사 RECENT-02): 자동 적용이 기다리는 **시작하지 못한 '지금 수집' 대기 요청**(util/scanJournal queuedScans).
 *   기록이 파일에 남은(resumable) 대기 요청은 재시작 뒤 그 기능의 대기열로 돌아오므로 기다리지 않는다(분리 실행 du 와 같은 판단 — TIMING-03).
 *   기록을 쓰지 못했거나 재개가 꺼진(SCAN_RESUME=0) 기동이면 재시작이 그 요청을 지우므로 기다린다.
 */
function queuedEntries(list) { return (Array.isArray(list) ? list : []).filter((x) => x && x.queued); }
const queuedLabel = (x) => `'지금 수집' 대기 ${x.label || x.key || x.kind}`.slice(0, 120);

/**
 * 재시작하면 끊기거나 결과를 잃는 진행 중 작업(기다릴 목록) — 자동 적용(#deferDecision)과 중앙 push 보류(upgrade/pushHold.js · 51회차 #3)가 같은 목록을 쓴다.
 * 재시작 뒤 같은 작업에 다시 붙는 스캔(resumable)과 기록이 남은 대기 요청은 뺀다(v2.741 TIMING-03 · v2.742 RECENT-02).
 */
export function restartBlockers({ all = runningScans(), queued = queuedScans() } = {}) {
  return [...all.filter((x) => !x.resumable), ...queued.filter((x) => !x.resumable).map((x) => ({ ...x, label: queuedLabel(x) })), ...runningVmClones(), ...runningBulkDeploys(), ...runningOssecRuns(), ...bareosWork(), ...veeamWork(), ...focusMonWork(), ...pwrotateWork()];
}

/** 상한을 넘겨 적용할 때 — 스캔은 자동 재개가 잇고(resumeOutlookText), VM 복제·대량 배포·기록 못 한 대기 요청은 잇지 않는다(조용히 '재개된다' 고 말하지 않는다). */
const NON_SCAN_KINDS = new Set(['vm-clone', 'bulk-deploy', 'bareos', 'veeam', 'focusmon', 'ossec', 'pwrotate']);
const scansOnly = (list) => (Array.isArray(list) ? list : []).filter((x) => !NON_SCAN_KINDS.has(x.kind) && !x.queued);
function cloneOutlookText(blocking) {
  const list = Array.isArray(blocking) ? blocking : [];
  const n = list.filter((x) => x.kind === 'vm-clone').length;
  const d = list.filter((x) => x.kind === 'bulk-deploy').length;
  const b = list.filter((x) => x.kind === 'bareos').length;
  const vm = list.filter((x) => x.kind === 'veeam').length;
  const fm = list.filter((x) => x.kind === 'focusmon').length;
  const os = list.filter((x) => x.kind === 'ossec').length;
  const pw = list.filter((x) => x.kind === 'pwrotate').length;
  const q = queuedEntries(list).length;
  return joinOutlook(
    pw ? `비밀번호 변경 작업 ${pw}건은 중간에 끊깁니다 — 회차는 멈춤으로 남고, 보내던 서버는 ‘결과 모름’ 이 됩니다. 비밀번호 변경 화면에서 이어 하기를 누르면 검증부터 합니다(다시 보내지 않습니다)` : '',
    os ? `OS 보안 점검 회차 ${os}건은 중간에 끊깁니다 — 주기 회차는 따라잡기 창 안이면 한 번 더 돌고, 지금 점검은 다시 누르세요` : '',
    fm ? `집중 모니터링 디스크 점검 · 자동 설치 · 접속 준비 ${fm}건은 결과를 받지 못합니다 — 그 서버의 디스크 점검 · 준비 화면에서 다시 실행하세요` : '',   // 51회차 #9
    b ? `Bareos 작업 ${b}건은 결과를 받지 못합니다 — 백업 대상·Director(자동 설정은 그 서버의 설정 파일)를 확인하세요` : '',
    vm ? `Veeam 작업 ${vm}건은 결과를 받지 못합니다 — Veeam 콘솔에서 실행 · 삭제 여부를 확인하세요` : '',
    n ? `VM 복제 ${n}개는 중간에 끊깁니다 — 원본 VM 에 임시 스냅샷(portal-clone-*)이 남았는지 VM 복제 화면에서 확인하세요` : '',
    d ? `에이전트 대량 배포 ${d}건은 중간에 끊깁니다 — 설치가 끝나지 않은 노드가 남았는지 배포 화면에서 확인하고 다시 실행하세요` : '',
    q ? `'지금 수집' 대기 요청 ${q}개는 기록을 남기지 못해 재시작 뒤 다시 돌지 않습니다 — 다시 누르세요` : '',
  );
}
function joinOutlook(...parts) { return parts.filter(Boolean).join(' · '); }

/** 기다리지 않은 분리 실행 du 가 있으면 그 사실을 적는다(조용히 끊지 않는다) — 없으면 ''. */
function detachedNote(detached) {
  const n = Array.isArray(detached) ? detached.length : 0;
  if (!n) return '';
  const names = detached.slice(0, 3).map((x) => x.label || x.kind).filter(Boolean).join(', ');
  return ` · 장비에서 분리 실행 중인 스캔 ${n}개${names ? `(${names}${n > 3 ? ' …' : ''})` : ''}는 기다리지 않습니다(재시작 뒤 같은 작업에 다시 붙어 결과를 받습니다)`;
}
/** v2.742(RECENT-02): 기다리지 않은(기록이 남은) 대기 요청이 있으면 그 사실을 적는다 — 없으면 ''. */
function queuedNote(kept) {
  const n = Array.isArray(kept) ? kept.length : 0;
  if (!n) return '';
  const names = kept.slice(0, 3).map((x) => x.label || x.key).filter(Boolean).join(', ');
  return ` · 시작을 기다리는 '지금 수집' ${n}개${names ? `(${names}${n > 3 ? ' …' : ''})` : ''}는 기다리지 않습니다(재시작 뒤 대기열로 돌아와 차례로 시작합니다)`;
}


const originOf = (u) => { try { return new URL(String(u)).origin; } catch { return ''; } }; // 경로·쿼리에 비밀이 실릴 수 있어 origin 만
/**
 * 엣지 번들 push 결과 요약(순수 — v2.605 LEFT2605-04). 실패 목록은 주소·사유(글자)만, 최대 20건.
 * @returns {{ total:number, ok:number, failed:{edge:string,status:number|null,reason:string}[] }}
 */
export function summarizeEdgePush(results) {
  const list = Array.isArray(results) ? results.filter((r) => r && typeof r === 'object') : [];
  const failed = list.filter((r) => r.ok !== true).slice(0, 20)
    .map((r) => ({ edge: originOf(r.edge), status: Number.isFinite(r.status) ? r.status : null, reason: typeof r.reason === 'string' ? r.reason.slice(0, 300) : '' }));
  return { total: list.length, ok: list.filter((r) => r.ok === true).length, failed };
}

/**
 * v2.775(사용자 보고 '수집서버 자동 업그레이드가 안되'): 수집 서버 push 결과 요약(순수). 예전에는 자동 적용 뒤 push 결과를 lastResult 에
 *   남기지 않았고(엣지 push 만 남겼다), 수집 서버별 결과는 메모리 상태에만 있어 **곧바로 이어지는 재시작이 지웠다** — 콘솔에도 'n/m 성공'
 *   한 줄뿐이라 어느 수집 서버가 왜 실패했는지 어디에도 없었다. 수집 서버 수(수십)만큼 전부(상한 64) — 성공도 남겨 화면이 '이번 자동 적용에 받음' 을 말한다.
 * @returns {{ total:number, ok:number, items:{id:string,name:string,ok:boolean,status:number|null,version:string,reason:string}[] }}
 */
export function summarizeCollectorPush(results) {
  const list = Array.isArray(results) ? results.filter((r) => r && typeof r === 'object') : [];
  const items = list.slice(0, 64).map((r) => ({
    id: typeof r.id === 'string' ? r.id.slice(0, 128) : '', name: typeof r.name === 'string' ? r.name.slice(0, 128) : '',
    ok: r.ok === true, status: Number.isFinite(r.status) ? r.status : null,
    version: typeof r.version === 'string' ? r.version.slice(0, 32) : '', reason: typeof r.reason === 'string' ? r.reason.slice(0, 300) : '',
    ...(r.upToDate === true ? { upToDate: true } : {}), // v2.859: 엣지의 '이미 최신' 응답은 실패가 아니다
    ...(r.deferred === true ? { deferred: true } : {}), // 51회차 #3: 엣지가 진행 중 작업을 기다리며 설치를 미뤘다
  }));
  return { total: list.length, ok: list.filter((r) => r.ok === true).length, items };
}

/**
 * 87회차 ⓑ: 자동 적용 고리 판정(순수) — 직전 자동 적용이 이 판(v)을 설치하고 재시작했는데(또는 이미 고리로 멈춘 기록인데) 지금 판이 그보다 낮고,
 *   받을 판(latest)이 그보다 새롭지 않으면 v, 아니면 null. 버전을 못 읽으면 null(못 읽음 ≠ 고리 — 지어내지 않는다).
 * @param {object|null} r lastResult  @param {{current:string, latest:(string|null), installDir:string}} o
 */
export function stuckApply(r, { current, latest = null, installDir = '' } = {}) {
  if (!r || typeof r !== 'object' || r.trigger !== 'auto') return null;
  let v = null;
  if (r.ok === true && r.restarting === true) v = r.version;
  else if (r.ok === false && r.code === 'apply-stuck') { if (r.installDir && installDir && r.installDir !== installDir) return null; v = r.target; }
  if (!v) return null;
  const c = cmpVersion(v, current);
  if (c == null || c <= 0) return null;   // 지금 판이 그 판 이상 — 고리가 아니다
  if (latest) { const l = cmpVersion(latest, v); if (l == null || l > 0) return null; }   // 더 새 판이 나왔다 — 한 번은 시도한다
  return v;
}

/**
 * 87회차 ⓑ: 설치 경로의 실경로가 지금 실행 중인 앱 경로(config.appRoot 실경로)와 다르면 { installDir, appRoot }, 같거나 설치 경로가 없으면 null.
 *   실경로로 잰다(심볼릭 링크 설치 — /opt/vmware-portal → 판별 폴더 — 는 같은 곳이다). 실경로를 못 읽으면 글자 경로로.
 */
export function installDirMismatch(installDir, appRoot = config.appRoot) {
  if (!installDir || !appRoot) return null;
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const a = real(installDir); const b = real(appRoot);
  return a === b ? null : { installDir: a, appRoot: b };
}

/** 두 출처(원격 latest · 감시 폴더 버전) 중 큰 버전 — 비교할 수 없는 값은 건너뛴다(v2.740 B-02 ③). */
function newestVersion(...vs) {
  let best = null;
  for (const v of vs) { if (!v) continue; if (best == null || (cmpVersion(v, best) ?? 0) > 0) best = v; }
  return best;
}

/**
 * v2.740(감사 B-02): 감시 폴더 번들을 거부한 뒤 원격도 실패(또는 '이미 최신')하면 감시 폴더 사유를 결과에 남긴다.
 * 예전에는 원격 결과로 통째로 덮어 감시 폴더 거부(서명 manifest 없음 등)가 기록·화면 어디에도 없었고, 원격이 '최신' 이면
 * upToDate 로 기록돼 매 주기 같은 거부가 반복되는데도 화면은 정상으로 보였다. 대상 버전(target)은 감시 폴더 번들 버전이다.
 */
export function withWatchFailure(watch, remote) {
  const rem = !remote ? '시도하지 않음'
    : remote.upToDate ? `새 버전 없음${remote.check?.latest ? `(최신 v${remote.check.latest})` : ''}`
      : (remote.reason || '실패');
  const out = {
    ok: false,
    reason: `감시 폴더 번들 v${watch.version} 을 적용하지 못했습니다 — ${watch.res.reason || '사유 없음'} · 원격 소스: ${rem}`,
    target: watch.version,
  };
  if (watch.res.code) out.code = watch.res.code;
  if (watch.res.signature) out.signature = watch.res.signature;
  if (remote?.check) out.check = remote.check;
  return out;
}

export class UpgradeManager {
  constructor() {
    this.settings = loadSettings();
    // 123회차(103회차 F5 반증 — 재현): 기동 때 upgrade.json 이 **읽기 오류**면 위 값은 env 기본값이다(마지막으로 읽은 값이 없다). settings.js 는 30초마다 다시 읽지만
    //   이 객체는 생성 때 한 번만 읽어, 다시 읽힌 뒤에도 재시작 · 저장까지 env 기본값(다른 원격 소스 · 토큰 없음 · env 의 자동 적용 여부)으로 돌았고 화면(status)도 그 값을 보였다 —
    //   그 폼의 저장이 원격 소스 주소를 env 값으로 되돌리고 저장된 토큰을 폐기했다. 못 읽은 채 시작했음을 기억해 두고, 읽히면 한 번 다시 읽는다(syncSettingsAfterUnread).
    this.settingsUnread = !!upgradeSettingsWriteRefusal();
    this.lastCheck = null;
    this.#lastResult = null;
    this.lastTick = null;       // v2.736.2: 백그라운드 확인 한 번의 결과(언제·무엇을 했나)
    this.timer = null;
    this.armedAt = null;        // v2.736.2: 백그라운드 타이머를 무장한 시각(다음 확인 시각 계산 — setInterval 과 같은 규칙)
    this.armedMs = 0;
    this.persist = { enabled: false, file: null, error: null, corruptKept: null, restored: false };
    this.deferral = null;       // v2.737: { since, until, latest, scans } — 실행 중 스캔이 끝나기를 기다리는 중
    this.deferTimer = null;
    // v2.859: 등록된 엣지(수집 서버)를 중앙 버전으로 맞추는 주기 동기화 — 확인·적용 중에는 건너뛰고, 적용은 진행 중인 동기화 push 를 기다린다.
    // v2.865 A: 동기화 한 번이 끝날 때마다 상태 파일에 남긴다(onRun) — 재시작 뒤에도 '마지막 동기화' 가 보인다.
    this.edgeSync = new EdgeSyncRunner({ settings: () => this.settings, busy: () => !!this._applying || this.#ticking, onRun: () => this.#save() });
  }

  // v2.736.2: 적용 결과는 routes(엣지·수집기 push 수신)도 대입한다 — 대입하면 파일에도 남는다.
  #lastResult = null;
  get lastResult() { return this.#lastResult; }
  set lastResult(v) { this.#lastResult = v || null; this.#save(); }

  /**
   * v2.736.2: 기록을 파일에 남기기 시작한다(서버 프로세스만 — start() 가 부른다). 재시작 전 기록을 되살린다 —
   * 이 프로세스가 이미 만든 기록이 있으면 그것이 더 최신이므로 덮지 않는다.
   */
  enablePersistence(file = upgradeStatusFile()) {
    const r = readUpgradeStatus(file);
    const prev = restoreStatus(r.doc, currentVersion());
    if (!this.lastCheck && prev.lastCheck) this.lastCheck = prev.lastCheck;
    if (!this.#lastResult && prev.lastResult) this.#lastResult = prev.lastResult;
    if (!this.lastTick && prev.lastTick) this.lastTick = prev.lastTick;
    if (prev.lastEdgeSync) this.edgeSync.restore(prev.lastEdgeSync); // v2.865 A
    if (prev.edgeSyncState) this.edgeSync.restoreState(prev.edgeSyncState); // v2.938: 연속 실패·알린 사실
    this.persist = { enabled: true, file, error: r.error || null, corruptKept: r.corruptKept || null, restored: !!(prev.lastCheck || prev.lastResult || prev.lastTick) };
    if (r.error) console.warn(`[upgrade] ${r.error}${r.corruptKept ? ` — 원본은 ${r.corruptKept}` : ''}`);
    return this.persist;
  }

  #save() {
    if (!this.persist?.enabled || !this.persist.file) return;
    const err = writeUpgradeStatus(this.persist.file, { lastCheck: this.lastCheck, lastResult: this.#lastResult, lastTick: this.lastTick, lastEdgeSync: this.edgeSync?.lastRun || null, edgeSyncState: this.edgeSync?.persistState?.() || null }); // v2.938: 연속 실패·알린 사실도 // v2.865 A
    if (err && err !== this.persist.error) console.warn(`[upgrade] ${err}`);
    this.persist.error = err;
  }

  get enabled() {
    return this.settings.enabled;
  }

  status() {
    const s = this.settings;
    return {
      ...redactSettings(s),
      version: currentVersion(),
      remoteConfigured: Boolean(s.remoteBase),
      // v2.730(I-08): 주소의 계정·비밀번호·쿼리(토큰)는 화면에 싣지 않는다.
      remoteVersionsUrl: s.remoteBase ? safeUrlText(`${s.remoteBase.replace(/\/+$/, '')}/versions.json`) : null,
      // v2.736.2: 기록은 정제해 싣는다(아는 필드만 · 주소의 계정·쿼리 제거 — 예전에는 적용 결과의 check.downloadUrl 이 그대로 나갔다).
      lastCheck: sanitizeCheck(this.lastCheck),
      lastResult: sanitizeResult(this.#lastResult),
      lastTick: sanitizeTick(this.lastTick),
      // v2.736.2: '자동 업그레이드가 지금 동작하는가 · 왜 안 하는가 · 다음 확인은 언제인가' — 판정은 autoState.js 하나.
      auto: autoUpgradeState({
        settings: s, intervalMs: this.timer ? this.armedMs : 0, armedAt: this.timer ? this.armedAt : null,
        lastCheck: sanitizeCheck(this.lastCheck), lastResult: sanitizeResult(this.#lastResult), lastTick: sanitizeTick(this.lastTick),
        currentVersion: currentVersion(), deferral: this.deferral, installDirMismatch: installDirMismatch(s.installDir), now: Date.now(),
      }),
      // v2.737: 화면이 수동 적용 전에 '지금 스캔 N개가 끊긴다' 를 경고하고, 대기 중이면 무엇을 기다리는지 말한다.
      // v2.741(TIMING-03): resumable — 재시작 뒤 같은 작업에 다시 붙는 스캔(아이실론 분리 실행 du). 자동 적용은 그 스캔을 기다리지 않는다.
      runningScans: runningScans().slice(0, 20).map((x) => ({ kind: x.kind, label: x.label, since: x.since, trigger: x.trigger, resumable: !!x.resumable })),
      // v2.741(TIMING-01 ③): 실행 중 VM 복제 잡 — 수동 적용 전 경고와 자동 적용 대기가 함께 본다.
      runningClones: runningVmClones().map((x) => ({ kind: x.kind, label: x.label, since: x.since, phase: x.phase })),
      // v2.742(TIMING-04): 진행 중인 에이전트 대량 배포 — 수동 적용 전 경고와 자동 적용 대기가 함께 본다.
      runningDeploys: runningBulkDeploys().map((x) => ({ kind: x.kind, label: x.label, since: x.since })),
      // v2.742(RECENT-02): 시작을 기다리는 '지금 수집' — resumable 이면 재시작 뒤 대기열로 돌아온다(아니면 재시작이 지운다).
      queuedScans: queuedScans().slice(0, 20).map((x) => ({ kind: x.kind, label: x.label, since: x.since, trigger: x.trigger, resumable: !!x.resumable })),
      deferral: sanitizeDeferral(this.deferral), scanDeferMaxMs: scanDeferMaxMs(),
      // v2.859: 엣지 자동 업그레이드 — 켜짐·다음 실행·마지막 실행·엣지별 판정(코드는 edgeSync.js, 문장은 웹 upgradeEdgeSyncText.js).
      edgeSync: this.edgeSync.status(),
      ticking: this.#ticking,
      applying: !!this._applying,
      persist: { enabled: !!this.persist?.enabled, error: this.persist?.error || null, corruptKept: this.persist?.corruptKept || null },
      signature: (() => { try { return signatureStatus(); } catch (e) { return { error: String(e?.message || e).slice(0, 200) }; } })(),
    };
  }

  /**
   * 123회차: 기동 때 설정 파일을 읽지 못했으면(settingsUnread) 다시 읽혔는지 보고, 읽혔으면 저장된 설정으로 한 번 바꾼다(타이머 · 엣지 동기화도 그 설정으로 다시 건다).
   *   아직 못 읽으면 읽힐 때까지 같은 간격으로 다시 본다(start() 한 프로세스만 · 타이머 하나 · unref). 운영 중에 생긴 읽기 오류는 해당 없음 — 그때 this.settings 는 읽은 값 그대로다.
   * @returns {boolean} 지금도 못 읽은 채(env 기본값으로 도는 중)인가
   */
  syncSettingsAfterUnread() {
    if (!this.settingsUnread) return false;
    if (upgradeSettingsWriteRefusal()) { this.#armUnreadRetry(); return true; }
    this.settingsUnread = false;
    this.settings = loadSettings();
    console.log('[upgrade] 설정 파일(upgrade.json)이 다시 읽혀 저장된 설정으로 돌아갑니다(기동 때는 읽기 오류라 환경 변수 기본값으로 돌았습니다).');
    if (this.#started) { this.#restartTimer(); this.edgeSync.arm(); }
    return false;
  }
  #started = false;
  #unreadTimer = null;
  #armUnreadRetry() {
    if (this.#unreadTimer || !this.#started) return;
    this.#unreadTimer = setTimeout(() => { this.#unreadTimer = null; try { this.syncSettingsAfterUnread(); } catch (e) { console.warn(`[upgrade] 설정 다시 읽기 실패: ${String(e?.message || e).slice(0, 160)}`); } }, READ_RETRY_MS + 1_000);
    this.#unreadTimer.unref?.();
  }

  /** Persist edited settings and restart the background poller. */
  updateSettings(partial) {
    this.settings = saveSettings(partial);
    this.settingsUnread = false;   // 123회차: 저장이 받아들여졌다 = 파일이 읽힌다(읽기 오류 중 저장은 saveSettings 가 던진다)
    this.#restartTimer();
    this.edgeSync.arm(); // v2.859: edgeAutoUpgrade·enabled 변경을 바로 반영
    return this.status();
  }

  /** Check both sources for an available newer version (no install). trigger: 'auto'(백그라운드) | 'manual'(화면 버튼). */
  async check({ trigger = 'manual' } = {}) {
    const s = this.settings;
    const cur = currentVersion();
    const result = { at: Date.now(), current: cur, trigger };

    if (s.watchDir) {
      const found = findNewerArchive(s.watchDir, cur);
      // v2.809: 번들 옆 서명 manifest 가 있는지 미리 알린다(없으면 적용이 manifest-missing 으로 거부된다) — 있는지만 본다(서명 확인은 적용 때)
      const manPath = found ? manifestPathForArchive(found.path) : null;
      result.watch = found
        ? { available: true, version: vstr(found.version), path: found.path, manifest: manPath ? path.basename(manPath) : null, hasManifest: !!readManifestFile(manPath) }
        : { available: false };
    }
    if (s.remoteBase) {
      // v2.730(I-08): 실패한 확인은 직전 정상값을 `lastGood` 으로 **참고만** 싣는다 — available 은 이번 확인 기준(false)이고,
      //   설치(apply)는 언제나 upgradeFromRemote 가 방금 새로 받은 메타데이터로만 진행한다.
      result.remote = rememberRemoteCheck(this, await checkRemote(s.remoteBase, cur, { token: s.token }));
    }
    this.lastCheck = result;
    this.#save();
    return result;
  }

  /** Install the newest available bundle. source: 'auto' | 'watch' | 'remote'. */
  async apply({ source = 'auto', restart = false, trigger = 'manual' } = {}) {
    // single-flight — 적용 후 엣지/수집기 푸시(타깃당 최대 600s)가 끝나기 전에 다음 tick이나
    // 수동 apply가 겹치면 같은 installDir에 renameSync 스왑이 경합해 설치가 깨질 수 있다.
    if (this._applying) return { ok: false, reason: '업그레이드 적용이 이미 진행 중입니다.' };
    this._applying = true;
    try {
      const r = await this.#applyInner({ source, restart, trigger });
      // 반증 A7: 수동 · 자동 적용이 성공하면 중앙 push 보류(upgrade/pushHold.js)는 지운다 — 그 뒤 옛 보류 번들이 새 설치를 덮어쓰지 않게(등록으로 받는다 — 순환 import 회피)
      if (r?.ok) { try { this.onApplied?.(); } catch { /* 보류 정리 실패가 적용 결과를 바꾸지 않는다 */ } }
      return r;
    }
    finally { this._applying = false; }
  }

  async #applyInner({ source, restart, trigger }) {
    const s = this.settings;
    if (!s.installDir) {
      // v2.736.2: 이 실패도 기록한다 — 예전에는 lastResult 를 남기지 않아 자동 적용이 매 주기 여기서 멈춰도 화면에 흔적이 없었다.
      const r0 = { ok: false, code: 'no-install-dir', reason: '설치 경로(installDir)가 설정되지 않아 적용할 수 없습니다.' };
      this.lastResult = { at: Date.now(), source, trigger, ...r0 };
      return r0;
    }
    const cur = currentVersion();
    let res = null;

    // 파일 복사(config 디렉터리 보존) 전에 라이브 WAL SQLite를 체크포인트 → 복사본 정합성 확보.
    // best-effort: 실패/미지원이어도 업그레이드는 그대로 진행.
    try {
      const r = await checkpointConfigDbs(config.configDir);
      if (r.ok && r.checkpointed?.length) console.log(`[upgrade] 라이브 SQLite 체크포인트 완료(복사 정합성): ${r.checkpointed.join(', ')}`);
    } catch { /* never block upgrade */ }

    let watchFail = null; // v2.740(B-02): 감시 폴더 번들을 거부한 사유 — 원격 결과로 덮지 않는다
    if ((source === 'auto' || source === 'watch') && s.watchDir) {
      const found = findNewerArchive(s.watchDir, cur);
      if (found) {
        res = upgradeFromArchive(found.path, s.installDir, cur, s.packageName);
        if (!res.ok && !res.upToDate) { if (!res.target) res.target = vstr(found.version); watchFail = { version: vstr(found.version), res }; }
      }
    }
    if (!res?.ok && (source === 'auto' || source === 'remote') && s.remoteBase) {
      const r = await upgradeFromRemote(s.remoteBase, s.installDir, cur, s.downloadDir, { token: s.token, pkgName: s.packageName });
      res = (watchFail && !r.ok) ? withWatchFailure(watchFail, r) : r;
    }
    if (!res) res = { ok: false, reason: '적용할 업그레이드 소스가 없습니다 (감시 폴더/원격 미설정).' };

    if (res.ok && restart) res.restarting = true; // 재시작 직전에 기록이 파일에 남도록 먼저 표시한다
    this.lastResult = { at: Date.now(), source, trigger, ...res };
    if (res.ok) {
      // v2.859: 적용한 번들(+서명 manifest)을 패키지 폴더에 보관한다 — 재시작 뒤 엣지 동기화가 뒤처진 엣지에 다시 밀고, 중앙 /dl 이
      //   엣지의 자체 확인(1시간 주기)에 새 버전으로 내준다. 실패해도 업그레이드·push 는 그대로(사유만 남긴다). 설정과 무관하게 보관한다.
      const kept = keepBundle({ archivePath: res.appliedArchive, version: res.version });
      if (!kept.ok) console.warn(`[upgrade] 적용한 번들을 패키지 폴더에 보관하지 못했습니다: ${kept.reason} — 엣지 동기화는 감시 폴더·원격 소스에서 번들을 찾습니다`);
      else if (!kept.existing) console.log(`[upgrade] 적용한 번들을 패키지 폴더에 보관: ${kept.path}${kept.pruned.length ? ` (오래된 보관본 ${kept.pruned.length}개 정리)` : ''}`);
      if (s.edgeAutoUpgrade === false) {
        // v2.859: 설정으로 끈 것 — 실패가 아니라 '하지 않음' 으로 기록한다(업그레이드·수집 서버 화면이 구분한다).
        console.log('[upgrade] 엣지 자동 업그레이드가 꺼져 있어 엣지·수집 서버 push 를 하지 않습니다(설정 edgeAutoUpgrade)');
        this.#lastResult.edgePush = { total: 0, ok: 0, failed: [], skipped: 'edge-auto-off' };
        this.#lastResult.collectorPush = { total: 0, ok: 0, items: [], skipped: '엣지 자동 업그레이드가 꺼져 있어 보내지 않았습니다(업그레이드 설정에서 켜면 다음 적용부터 보냅니다)' };
        this.#save();
      } else {
        // v2.859: 진행 중인 엣지 동기화 push 가 있으면 끝난 뒤에 — 같은 엣지에 두 번들을 동시에 올리지 않게(동기화는 적용 중에는 시작하지 않는다).
        if (this.edgeSync?.inflight) await this.edgeSync.inflight.catch(() => {});
        // v2.605(감사 LEFT2605-04): 엣지 push 결과를 버리지 않는다 — 예전에는 .catch(() => {}) 로 통째로 버려 실패한 엣지가 구버전으로 남아도
        //   흔적이 없었다(형제 pushToCollectors 는 '성공 n/m' 을 찍는다). 요약을 lastResult 에 싣고 콘솔에도 남긴다(pushToEdges 안).
        const edgePush = await this.pushToEdges(res.appliedArchive).catch((e) => { console.warn(`[upgrade] 엣지 업그레이드 푸시 실패: ${e?.message || e}`); return null; });
        if (Array.isArray(edgePush) && edgePush.length) { this.#lastResult.edgePush = summarizeEdgePush(edgePush); this.#save(); }
        // v2.740(B-03): 수집기에도 **방금 적용한 번들**을 민다(엣지 push 와 같은 대상) — 예전에는 resolveBundleBytes 를 다시 불러
        //   감시 폴더의 옛 번들을 고르거나(그 manifest 가 없으면) 조용히 생략했다.
        // v2.775: 수집 서버 push 결과도 재시작 **전에** lastResult 에 남긴다(파일) — 예전에는 .catch(() => {}) 로 버렸고 메모리 상태는 재시작이 지웠다.
        const colPush = await this.pushToCollectors(res.appliedArchive).catch((e) => { console.warn(`[upgrade] 수집 에이전트 업그레이드 푸시 실패: ${e?.message || e}`); return null; });
        if (Array.isArray(colPush) && colPush.length) { this.#lastResult.collectorPush = summarizeCollectorPush(colPush); this.#save(); }
        else if (this.lastCollectorSkip) { this.#lastResult.collectorPush = { total: 0, ok: 0, items: [], skipped: this.lastCollectorSkip }; this.#save(); }
      }
      if (restart) setTimeout(() => restartProcess(), 250);
    }
    return res;
  }

  /**
   * After a successful self-upgrade, push the same bundle to every registered
   * collector agent so all datacenters stay on the same version automatically.
   */
  async pushToCollectors(archivePath) {
    this.lastCollectorSkip = null;   // v2.775: 이전 적용의 '생략' 이 이번 결과로 새지 않게
    if (!loadCollectors().some((c) => c.enabled !== false)) return [];
    const bundle = archivePath ? bundleFromArchive(archivePath) : await resolveBundleBytes(this.settings);
    if (!bundle) {
      const why = lastBundleReject() || '사유 없음';
      if (archivePath) console.warn(`[upgrade] 수집 에이전트 업그레이드 푸시 생략 — 적용한 번들을 다시 확인하지 못했습니다: ${why}`);
      // v2.775: 생략도 결과다 — 수집 서버가 하나도 받지 못했다는 사실과 사유를 apply 가 lastResult 에 남긴다(예전에는 콘솔 한 줄뿐).
      this.lastCollectorSkip = `번들을 다시 확인하지 못해 수집 서버에 보내지 않았습니다: ${String(why).slice(0, 240)}`;
      return [];
    }
    const results = await pushUpgradeToCollectors(bundle.bytes, { manifest: bundle.manifest || null, auto: true }); // v2.730(S-10): 서명 manifest 를 함께
    const ok = results.filter((r) => r.ok).length;
    if (results.length) console.log(`[upgrade] 수집 에이전트 업그레이드 푸시: ${ok}/${results.length} 성공`);
    // v2.775: 실패한 수집 서버마다 한 줄(이름·사유) — 예전에는 'n/m 성공' 뿐이라 journalctl 로도 원인을 알 수 없었다(엣지 push 와 같은 모양).
    for (const r of results) if (!r.ok) console.warn(`[upgrade] 수집 에이전트 업그레이드 푸시 실패 ${r.name || r.id}: ${String(r.reason || '사유 미상').slice(0, 300)}`);
    return results;
  }

  async pushToEdges(archivePath) {
    const s = this.settings;
    if (!s.edges?.length) return [];
    // 보안 잔여 11-27 L2: 예전에는 s.edges 를 그대로 push 했다 — 평문 HTTP·SSRF 차단 대역·중복 판정이 하나도 없어 원격 http:// 엣지에
    //   관리자 토큰(Bearer)과 번들이 평문으로 나갔다(동기화 경로만 legacyEdgesOf 를 탔다). 이제 같은 판정 하나를 탄다.
    //   뺀 엣지는 '보내지 않음 — 사유' 결과로 남긴다(lastResult.edgePush.failed · 콘솔) — 번들이 없어도.
    const { edges, dropped, duplicates } = legacyEdgesOf(s);
    const refused = dropped.map((d) => ({ edge: d.url, ok: false, status: null, ...(d.code ? { code: d.code } : {}), reason: `보내지 않음 — ${d.reason}` }));
    for (const d of duplicates) console.warn(`[upgrade] 엣지 업그레이드 푸시: 엣지 목록에 같은 주소(${d})가 또 있어 한 번만 보냅니다`);
    let bundle = archivePath;
    if (!bundle && s.watchDir) bundle = findNewerArchive(s.watchDir, '0.0.0')?.path;
    if (!bundle) {
      for (const f of refused) console.warn(`[upgrade] 엣지 업그레이드 푸시 실패 ${f.edge}: ${f.reason}`);
      return refused;
    }
    // v2.741(감사 TIMING-07): 동시 개수 상한(UPGRADE_PUSH_CONCURRENCY, 기본 4) — 예전 Promise.all 은 모든 엣지에 번들(수십 MB)을 한꺼번에
    //   올려 업링크를 나눠 쓰다 개별 업로드가 시한(EDGE_PUSH_TIMEOUT_MS)을 넘길 수 있었고, 엣지마다 번들을 따로 읽어 메모리에 동시에 올렸다.
    //   결과 배열 모양·순서는 예전 그대로이고, 던진 항목(번들 파일 읽기 실패 등)은 그 엣지만 실패로 남긴다(예전에는 전체가 거부됐다).
    const settled = await poolSettled(edges, pushConcurrencyOf(), (e) => pushBundleToEdge({ url: e.url, token: e.token }, bundle));
    const results = [...settled.map((r, i) => (r.status === 'fulfilled' ? r.value
      : { edge: edges[i]?.url, ok: false, status: null, reason: String(r.reason?.message || r.reason || '푸시 실패').slice(0, 300) })), ...refused];
    const sum = summarizeEdgePush(results);
    if (results.length) console.log(`[upgrade] 엣지 업그레이드 푸시: ${sum.ok}/${sum.total} 성공`);
    for (const f of sum.failed) console.warn(`[upgrade] 엣지 업그레이드 푸시 실패 ${f.edge}: ${f.reason}`);
    return results;
  }

  /** v2.737: 대기를 끝낸다(적용·설정 변경). */
  #clearDeferral() {
    if (this.deferTimer) { clearInterval(this.deferTimer); this.deferTimer = null; }
    this.deferral = null;
  }

  /**
   * v2.737: 자동 적용 직전 — 실행 중 스캔이 있으면 기다릴지 정한다(순수에 가깝다 — 상태만 갱신).
   * @returns {{wait:boolean, forced:boolean, scans:object[]}}
   */
  #deferDecision(latest, now = Date.now()) {
    const max = scanDeferMaxMs();
    const all = runningScans();
    // v2.741(감사 TIMING-03): 재시작 뒤 같은 작업에 다시 붙는 스캔(아이실론 분리 실행 du — scanJournal resumable)은 기다리지 않는다 —
    //   재시작이 와도 장비의 du 는 계속 돌고 다음 기동이 결과만 받는다. 예전에는 그것까지 '스캔 1개' 로 세어 거의 늘 상한까지 미뤘다.
    const detached = all.filter((x) => x.resumable);
    // v2.742(감사 RECENT-02): 시작하지 못한 '지금 수집' 대기 요청 — 기록이 남은 것은 재시작 뒤 대기열로 돌아오므로 기다리지 않고(queuedKept),
    //   기록을 못 남긴 것(쓰기 실패·SCAN_RESUME=0)은 재시작이 지우므로 기다린다.
    const queued = queuedScans();
    const queuedKept = queued.filter((x) => x.resumable);
    // v2.741(감사 TIMING-01 ③): 실행 중 VM 복제 잡도 기다린다(재시작이 오면 원본 VM 에 임시 스냅샷이 남는다 — 이어 받는 경로가 없다).
    // v2.742(감사 TIMING-04): 진행 중인 에이전트 대량 배포도 기다린다(재시작이 원격 설치를 중간에 끊는다 — 이어 받는 경로가 없다).
    const scans = restartBlockers({ all, queued });   // 51회차 #3: 중앙 push 보류(pushHold.js)와 같은 목록 하나
    if (!scans.length || max <= 0) { const forced = false; this.#clearDeferral(); return { wait: false, forced, scans, detached, queuedKept }; }
    if (!this.deferral || this.deferral.latest !== latest) this.deferral = { since: now, until: now + max, latest, scans: [] };
    this.deferral.scans = scans.map((x) => ({ kind: x.kind, label: x.label, since: x.since }));
    if (now >= this.deferral.until) return { wait: false, forced: true, scans, detached, queuedKept };
    if (!this.deferTimer) {
      this.deferTimer = setInterval(() => { this.#deferTick().catch((e) => console.warn(`[upgrade] 대기 확인 실패: ${e?.message || e}`)); }, DEFER_RECHECK_MS);
      this.deferTimer.unref?.();
    }
    return { wait: true, forced: false, scans, detached, queuedKept };
  }

  /** v2.737: 대기 중 1분마다 — 스캔이 끝났거나 상한을 넘겼으면 곧바로 적용한다. */
  async #deferTick() {
    if (!this.deferral) { this.#clearDeferral(); return; }
    if (!this.settings.enabled || !this.settings.autoApply) { this.#clearDeferral(); return; }
    if (this.#ticking || this._applying) return;
    const latest = this.deferral.latest;
    // v2.740(B-07): 대기 시작 시각은 판정 **전에** 잡는다 — #deferDecision 이 스캔이 끝났으면 대기를 지워, 그 뒤에 읽으면 언제나 '0분 기다림' 이었다.
    const since = this.deferral.since;
    const d = this.#deferDecision(latest);
    if (d.wait) return;
    const waited = Date.now() - (since || Date.now());
    const note = `${d.forced ? `실행 중 스캔 ${d.scans.length}개가 대기 상한(${Math.round(scanDeferMaxMs() / 60_000)}분)을 넘겨 적용합니다 — ${joinOutlook(scansOnly(d.scans).length ? resumeOutlookText(scansOnly(d.scans)) : '', cloneOutlookText(d.scans))}` : `실행 중이던 스캔이 끝나 적용합니다(${Math.round(waited / 60_000)}분 기다림)`}${detachedNote(d.detached)}${queuedNote(d.queuedKept)}`;
    this.#clearDeferral();
    this.#ticking = true;
    const at = Date.now();
    let rec = { at, outcome: 'error' };
    try {
      console.log(`[upgrade] ${note}`);
      this.lastTick = { at, outcome: 'applying', latest, reason: note }; this.#save();
      const r = await this.apply({ source: 'auto', restart: true, trigger: 'auto' });
      rec = r.ok ? { at, outcome: 'applied', latest, version: r.version || null, reason: note } : { at, outcome: 'apply-failed', latest, reason: r.reason || null };
    } catch (e) {
      rec = { at, outcome: 'error', reason: String(e?.message || e).slice(0, 300) };
    } finally {
      this.lastTick = { ...rec, finishedAt: Date.now() };
      this.#save();
      this.#ticking = false;
    }
  }

  /**
   * 87회차 ⓑ(86회차 남긴 것 — 권장안): '이 판을 설치하고 재시작했는데 여전히 옛 판' 이면 자동 적용을 멈춘다(같은 판 재설치 · 재시작 고리 차단).
   *   설치 경로(installDir)가 실행 중인 앱 경로와 다르면 설치는 성공해도 재시작한 프로세스가 옛 판이라, 기동 직후 확인이 다시 받아 설치 · 재시작했다.
   *   기록(lastResult)에 사유를 남겨 상태 · 화면('마지막 적용이 실패했습니다' + 사유)에 보인다. 풀림: 지금 판이 그 판 이상 · 더 새 판이 나옴(한 번 시도) ·
   *   설치 경로 변경 · 수동 적용(기록이 바뀐다). @returns 멈췄는가
   */
  #stuckGuard(at, latest) {
    const s = this.settings;
    const v = stuckApply(this.#lastResult, { current: currentVersion(), latest, installDir: s.installDir });
    if (!v) return false;
    if (this.#lastResult?.code !== 'apply-stuck') {
      const mm = installDirMismatch(s.installDir);
      const reason = `v${v} 을(를) 설치하고 재시작했는데 여전히 v${currentVersion()} 로 실행 중이라 자동 적용을 멈췄습니다(같은 판을 다시 설치 · 재시작하는 고리 차단)`
        + (mm ? ` — 설치 경로 ‘${mm.installDir}’ 가 실행 중인 앱 경로 ‘${mm.appRoot}’ 와 다릅니다. 업그레이드 설정의 설치 경로를 실행 중인 경로로 고치세요.` : ' — 서비스가 새 설치 경로로 재시작했는지(systemd 유닛의 실행 경로) 확인하세요.')
        + ' 설치 경로를 바꾸거나 ‘업그레이드 적용 + 재시작’ 을 누르면 다시 시도합니다.';
      console.warn(`[upgrade] ${reason}`);
      this.lastResult = { at, source: 'auto', trigger: 'auto', ok: false, code: 'apply-stuck', target: v, installDir: s.installDir, reason };
    }
    return true;
  }

  #restartTimer() {
    this.#clearDeferral();
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.armedAt = null; this.armedMs = 0;
    const s = this.settings;
    // v2.591 L3: env·옛 파일의 값도 같은 범위로(저장 시 클램프만으로는 env 기본값이 새지 않는다).
    const ms = clampPollMs(s.pollIntervalMs);
    if (s.enabled && ms > 0) {
      this.timer = setInterval(() => this.tick().catch((e) => console.error('[upgrade] tick error:', e.message)), ms);
      this.timer.unref?.();
      this.armedAt = Date.now(); this.armedMs = ms;
      this.tick().catch(() => {});
    }
  }

  start() {
    this.enablePersistence();
    this.#started = true;
    if (this.settingsUnread) this.#armUnreadRetry();   // 123회차: 못 읽은 채 시작했다 — 읽힐 때까지 다시 본다
    const s = this.settings;
    if (s.enabled) {
      console.log(`  ▸ auto-upgrade: enabled (watch=${s.watchDir || '-'}, remote=${s.remoteBase ? 'yes' : 'no'}, autoApply=${s.autoApply})`);
    }
    this.#restartTimer();
    // v2.859: 엣지 자동 업그레이드 동기화(기본 켬) — 기동 2분 뒤부터 주기마다 뒤처진 수집 서버에 중앙 버전 번들을 민다.
    if (this.edgeSync.arm()) console.log(`  ▸ edge auto-upgrade: on (every ${Math.round(this.edgeSync.intervalMs / 60_000)}min — registered collectors are brought to v${currentVersion()})`);
    else if (s.enabled) console.log('  ▸ edge auto-upgrade: off (edgeAutoUpgrade=false)');
  }

  // v2.591 L3: 재진입 가드 — 확인이 주기를 넘기면(고RTT 원격 소스) 겹쳐 실행되고, autoApply 면 apply() 가 겹칠 수 있다.
  #ticking = false;
  // v2.736.2: 한 번의 결과를 lastTick 에 남긴다(언제·무엇을 했나 — 화면이 '자동 확인이 돌고 있는가' 를 말한다).
  async tick() {
    if (this.#ticking) return;
    this.#ticking = true;
    const at = Date.now();
    let rec = { at, outcome: 'error' };
    let dd = null;
    try {
      const check = await this.check({ trigger: 'auto' });
      // v2.740(B-02 ③): 두 출처 중 큰 버전 — 예전에는 원격 값을 먼저 써서 감시 폴더에만 있는 더 새 버전을 기록하지 않았다.
      const latest = newestVersion(check.remote?.latest, check.watch?.available ? check.watch.version : null);
      const newer = check.watch?.available || check.remote?.available;
      // v2.741(감사 RECENT-01): '확인하지 못했다' 는 '받을 것이 없다' 가 아니다 — 원격 확인 실패(available 은 rememberRemoteCheck 가
      //   false 로 둔다)는 대기 기록(since·until)과 1분 재확인을 그대로 둔다. 예전에는 실패 한 번이 대기를 지워 다음 성공 확인에서
      //   상한('늦어도 X')이 새로 시작됐다. 판정은 아래 'check-failed' 와 같은 조건이다.
      const checkFailed = !!(check.remote && check.remote.ok === false && !check.watch?.available);
      if (!this.settings.autoApply || (!newer && !checkFailed)) this.#clearDeferral(); // v2.737: 받을 것이 없어졌거나 자동 적용을 껐으면 대기도 끝
      // v2.736.2(리뷰 F3): 원격 소스·감시 폴더가 둘 다 없으면 아무것도 확인하지 않았다 — '최신' 이라 기록하지 않는다.
      if (!check.remote && !check.watch) rec = { at, outcome: 'no-source' };
      else if (checkFailed) rec = { at, outcome: 'check-failed', reason: check.remote.error || null };
      else if (!newer) rec = { at, outcome: 'up-to-date', latest };
      else if (!this.settings.autoApply) rec = { at, outcome: 'available', latest };
      else if (this.#stuckGuard(at, latest)) rec = { at, outcome: 'apply-failed', latest, reason: this.#lastResult?.reason || null };   // 87회차 ⓑ: 같은 판 재설치 고리
      else if ((dd = this.#deferDecision(latest)).wait) {
        // v2.737: 실행 중 스캔이 끝날 때까지(상한 안에서) 기다린다 — 1분마다 다시 보고 끝나면 곧바로 적용한다(#deferTick).
        const scans = this.deferral?.scans || [];
        rec = { at, outcome: 'deferred', latest, reason: `실행 중 스캔 ${scans.length}개(${scans.slice(0, 3).map((x) => x.label || x.kind).join(', ')})가 끝나면 적용합니다 — 늦어도 ${localStamp(this.deferral.until)}` }; // v2.740(B-08): UTC ISO 가 아니라 포탈 시각
      } else {
        if (dd?.forced) console.warn(`[upgrade] 실행 중 스캔 ${dd.scans.length}개 — 대기 상한(${Math.round(scanDeferMaxMs() / 60_000)}분)을 넘겨 적용합니다(${joinOutlook(scansOnly(dd.scans).length ? resumeOutlookText(scansOnly(dd.scans)) : '', cloneOutlookText(dd.scans))})`);
        this.#clearDeferral();
        // v2.741(TIMING-03): 기다리지 않은 분리 실행 du 가 있으면 그 사실을 기록에 남긴다(조용히 끊지 않는다).
        const dnote = `${detachedNote(dd?.detached)}${queuedNote(dd?.queuedKept)}`.replace(/^ · /, '');
        console.log(`[upgrade] 새 버전 감지 — 적용 후 재시작합니다${dnote ? ` — ${dnote}` : ''}`);
        // 적용 도중 프로세스가 끝나면(강제 종료 등) 결과가 남지 않는다 — '적용 시작' 을 먼저 남긴다(새 프로세스가 되살린다).
        this.lastTick = { at, outcome: 'applying', latest, ...(dnote ? { reason: dnote } : {}) }; this.#save();
        const r = await this.apply({ source: 'auto', restart: true, trigger: 'auto' });
        rec = r.ok ? { at, outcome: 'applied', latest, version: r.version || null, ...(dnote ? { reason: dnote } : {}) } : { at, outcome: 'apply-failed', latest, reason: r.reason || null };
      }
    } catch (e) {
      rec = { at, outcome: 'error', reason: String(e?.message || e).slice(0, 300) };
      throw e;
    } finally {
      this.lastTick = { ...rec, finishedAt: Date.now() };
      this.#save();
      this.#ticking = false;
    }
  }
}

export const upgradeManager = new UpgradeManager();

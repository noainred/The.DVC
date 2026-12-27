// 메트릭 설정·GPU 게스트/물리·엣지 사용자 — admin.js(구 2,410줄) 분할(v2.285.0). 본문은 원본 그대로, 등록 순서는 admin.js 호출 순서가 보존한다.
import { store } from '../../store.js';
import { morefOf } from '../../vcenter/registry.js';   // v2.447: vcenterId 에 콜론이 있어도 안전한 moref 추출(감사 B1)
import { loadMetricsSettings, saveMetricsSettings, METRICS_LIMITS, metricsSettingsRefusal } from '../../metrics/settings.js';
import { forceGpuUtilCollect, clearGpuUtilForce } from '../../vcenter/soapClient.js';
import { metricsSamplerStatus, rescheduleMetricsSampler } from '../../metrics/sampler.js';
import { loadGpuGuestSettings, saveGpuGuestSettings, redactGpuGuestSettings, resolveVmCreds, resolveCollectMethod, gpuGuestSettingsLoadError } from '../../gpu/settings.js';
import { pwUnprovenLogin } from '../../sshaccess/loginMark.js';   // 19회차 C(덧붙임): 물리 서버 접속 시험 — 비밀번호를 보내지 않은 로그인은 연결 성공이 아니다(판정 코어 하나)
import { PW_UNASKED_REASON } from '../../sshaccess/loginOnce.js';   // 〃 글(한 번 로그인의 연결 시험과 같은 글 — 복제하지 않는다)
import { gpuGuestStatus, rescheduleGpuGuestPoller, gpuHostIds, vmUsesGpu, getGpuGuestDiag, SSH_HELD_TEXT, SSH_PENDING_TEXT } from '../../gpu/poller.js';
import { testVmGuest, VimSoapClient, guestManagerRefs } from '../../gpu/guestops.js';
import { onDemandLogin, onDemandErrorFields } from '../../vcenter/dsBrowse.js'; // v2.743(감사 VC-03): 주문형 vCenter 로그인 문
import { testVmGuestSsh, detectPhysicalGpu, guestIps, gpuAuthGuard, pinnedIpCheck, unknownPinnedIps, gpuSshStopDev, confirmSshRejection, sshHeldKindOf, markSshHeld } from '../../gpu/sshCollect.js';
// 14회차(반증 R14-M3 · 사용자 결정): 게스트 테스트도 포탈 전체 계정 장부 — 대상 준비 · 수동 실행 손잡이 · 건너뜀 글은 게스트 계정 추가와 같은 한 벌
import { isSystemVm, guestCredsOf, vmStopOf, ACCT_THRESHOLD, COOL_MIN } from '../../ossec/acctGate.js';
import { createManualAcctRun, cfgOrInput, typedCredsFor, sharedCredsOf, shuffleManual, manualBlockedText, sshLogonCounts, sshHeldHowText, NO_LINUX_ON_WINDOWS, SYSTEM_VM_TEXT, SSH_NOT_EVIDENCE_TEXT, SSH_FOREIGN_FAIL_TEXT, SSH_HELD_UNREAD_TEXT } from '../../guest/acctManual.js';
import { listPhysical, addPhysical, updatePhysical, removePhysical, getPhysicalRaw, findPhysicalByHost, physicalHostIssue, physicalRegistryLoadErrorSummary, physicalWriteRefusal } from '../../gpu/physicalRegistry.js';
import { getAllPhysicalGpu } from '../../gpu/physicalStore.js';
import { physicalPollerStatus, pollPhysicalOnce, reschedulePhysicalPoller } from '../../gpu/physicalPoller.js';
import { getGuestGpuVms } from '../../gpu/store.js';
import { getAllGpuGuestDiag, MAX_RESULTS as DIAG_RESULTS_CAP } from '../../central/gpuGuestDiag.js';
import { getAssignedGpuGuest, setAssignedGpuGuest, listAssignedGpuGuestAgents, redactAssignedGpuGuest, gpuGuestFoldStatus, gpuGuestConfigLoadError, gpuGuestConfigWriteRefusal } from '../../central/agentGpuGuestConfig.js';
import { upsertAgentUser, upsertAgentUsersBulk, removeAgentUser, listAgentUsers, listAgentUserAgents, GLOBAL_AGENT } from '../../central/agentUsers.js';
import { loadVcenterConfig } from '../../config.js';
import { expandIpList } from '../../idrac/iprange.js';
import { listCollectors } from '../../collector/registry.js';
import { adminOnly, maskPw, requireSettingsOwner, fullScopeOnlyWith } from './shared.js';
import { scopedVcenterIds, inUserScope, inUserWriteScope } from '../../auth/scope.js';
import { mergeScopedMap, filterScopedMap, keepScopedFields, ignoredGlobalFields, denyScopedRun, writeMergeScope } from '../../auth/scopeMerge.js';
import { poolRun } from '../../util/pool.js'; // v2.575 IMP-08 — 동시성 풀 단일 소스
import { strictIpv4Num } from '../../util/ipv4.js';
import { ipBlockReason } from '../../util/ssrfBlock.js';
import { codeOf503 } from '../../util/persistent503.js';
import { accessMoved } from '../../util/secretCarry.js';   // 98회차: 연결 시험의 비밀 승계 판정 — 저장 경로(gpu/settings.js carriedPw)와 같은 판정
import { unreadMark } from '../settingsUnreadMark.js';
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400

// v2.611 AUTHZ2611: 전 법인 등록부·동작은 전체 범위 계정만(v2.607 fleetWideOnly 의 형제 등록부).
const fleetOnly = fullScopeOnlyWith('물리 GPU 서버·엣지 배포 설정·엣지 사용자는 전 법인에 걸친 등록부라 전체 범위(vCenter 제한 없는) 계정만 바꿀 수 있습니다.');
// v2.621(감사 SEC-02): IP 만으로 SSH 를 시도하는 빠른 테스트에는 법인 축이 없다 — 범위 계정이 이 경로로 범위 밖 VM·인벤토리에
//   없는 사내 주소에 SSH 를 열 수 있었다(내부망 SSH 스캐너). 형제 /gpu-physical/test 와 같은 기준(전체 범위만)이고, 범위 계정은
//   VM 을 골라 시험하는 /gpu-guest/test(inUserScope)를 쓴다.
const rawIpFleetOnly = fullScopeOnlyWith('IP 만으로 SSH 를 시도하는 빠른 테스트는 법인 축이 없어 전체 범위(vCenter 제한 없는) 계정만 쓸 수 있습니다 — 범위 계정은 VM 을 골라 시험하세요.');

// v2.622(감사 SEC-03): 엣지 배포 설정·엣지 배포 사용자·수집 진단 **조회**도 전 법인 등록부다 — 같은 파일의
//   /gpu-guest/vms?agent= 는 같은 배포 데이터를 범위 계정에 403 으로 막는데 형제 GET 들은 범위 밖 vCenter 의 계정명·VM IP·
//   엣지 사용자 목록·전 엣지 진단(VM·오류 원문)을 그대로 줬다. 변경(fleetOnly)과 같은 기준으로 조회도 전체 범위만.
const fleetReadOnly = fullScopeOnlyWith('엣지 배포 설정·엣지 배포 사용자·GPU 게스트 수집 진단은 전 법인에 걸친 데이터라 전체 범위(vCenter 제한 없는) 계정만 조회할 수 있습니다.');

/**
 * v2.622(감사 SEC-03): 물리 GPU 서버 목록은 vcenterId 축이 있으므로 범위 계정에는 403 대신 **범위 안 서버만** 준다
 *   (설정 › GPU 게스트 화면의 물리 서버 패널이 범위 계정에도 열려 있다 — 403 이면 그 패널이 통째로 오류가 된다).
 *   소속 vCenter 가 비어 있는 서버는 귀속을 알 수 없어 뺀다. 결과(results)도 남긴 서버 id 로 거르고, 폴러 상태의 서버 수·GPU 수·
 *   실행 집계는 전 함대 값이라 범위 계정에는 싣지 않는다(v2.550.3 '상태 객체에 집계를 담아 내보내지 말 것'). 뺀 서버 수는
 *   omittedOutOfScope 로 밝힌다. allowed === null(전체 범위)이면 그대로.
 */
export function scopePhysicalView(servers, results, status, allowed) {
  const list = Array.isArray(servers) ? servers : [];
  const res = Array.isArray(results) ? results : [];
  if (!allowed) return { servers: list, results: res, status };
  const kept = list.filter((sv) => sv && sv.vcenterId && allowed.has(String(sv.vcenterId)));
  const ids = new Set(kept.map((sv) => sv.id));
  return {
    servers: kept,
    results: res.filter((r) => r && ids.has(r.id)),
    status: { intervalMs: status?.intervalMs ?? null, servers: kept.length, fleetCountsHidden: true },
    scoped: true, omittedOutOfScope: list.length - kept.length,
  };
}

/**
 * v2.629(A6-04): 지표 샘플러 상태의 lastRun 은 전 함대 집계(rows·hostsWithTemp·staleSkipped 의 vCenter 수·사유 분포·vmperfStale)다 —
 *   범위 관리자에게는 **실행 시각만** 준다(v2.550.3 '상태 객체에 집계를 담아 내보내지 말 것' · /tools/waste/history 와 같은 기준).
 *   주기·보존일은 전 법인 공용 설정값이라 그대로 둔다. 순수.
 */
export function scopeSamplerStatus(status, allowed) {
  if (!allowed || !status || typeof status !== 'object') return status;
  const lr = status.lastRun;
  const at = lr && typeof lr === 'object' ? (lr.at ?? null) : null;
  // v2.675: 롤업 백필 상태의 키·행 수도 전 함대 집계다 — 범위 관리자에게는 진행 상태·시각·멈춘 사유만(사유는 집계가 아니다).
  const rb = status.rollupBackfill && typeof status.rollupBackfill === 'object'
    ? { state: status.rollupBackfill.state ?? null, startedAt: status.rollupBackfill.startedAt ?? null, finishedAt: status.rollupBackfill.finishedAt ?? null, lastError: status.rollupBackfill.lastError ?? null }
    : status.rollupBackfill;
  return { ...status, lastRun: lr == null ? lr : { at, rows: null, hostsWithTemp: null }, ...(rb !== undefined ? { rollupBackfill: rb } : {}), fleetCountsHidden: true };
}

/**
 * v2.733: GPU 게스트 수집 상태의 lastRun·overlay 는 **전 함대 집계**다(수집한 호스트·VM 수, 오류 수, 못 읽은·건너뛴 vCenter id 와 사유,
 *   인증 정지 VM 수). 범위 관리자에게는 실행 시각·모드와 **허용 vCenter 에 해당하는 목록만** 준다(v2.629 A6-04 scopeSamplerStatus 와 같은 기준 —
 *   v2.550.3 '상태 객체에 집계를 담아 내보내지 말 것'). monitored 는 허용 vCenter 중 켠 수로 다시 센다. 순수.
 */
export function scopeGpuGuestStatus(status, allowed, settings) {
  if (!allowed || !status || typeof status !== 'object') return status;
  const vcOf = (x) => String(x && typeof x === 'object' ? (x.vcId ?? '') : (x ?? ''));
  const keep = (arr) => (Array.isArray(arr) ? arr.filter((x) => allowed.has(vcOf(x))) : arr);
  const lr = status.lastRun;
  const lastRun = lr && typeof lr === 'object'
    ? {
        at: lr.at ?? null, mode: lr.mode ?? null, ...(lr.skipped ? { skipped: lr.skipped } : {}),
        hosts: null, vms: null, errors: null, authStoppedVms: null, overlay: null,
        unreadVcenters: keep(lr.unreadVcenters), skippedVcenters: keep(lr.skippedVcenters),
        ...(Array.isArray(lr.vcAuthStopped) ? { vcAuthStopped: keep(lr.vcAuthStopped) } : {}),
      }
    : lr;
  const vcs = settings && settings.vcenters && typeof settings.vcenters === 'object' ? settings.vcenters : {};
  const monitored = Object.entries(vcs).filter(([id, v]) => v && v.enabled && allowed.has(id)).length;
  return { ...status, monitored, lastRun, overlay: null, fleetCountsHidden: true };
}

/**
 * v2.742(LEFT-01): 후보 이름은 **대소문자를 무시하고** 하나로 합친다 — 예전에는 대소문자를 구분하는 Set 이라 등록부의 'Edge-A' 와 배포
 *   저장 키 'edge-a' 가 두 줄로 보였고, 배포가 없는 줄을 고르면 저장이 새 사본을 만들었다(지금은 저장이 기존 키에 쓰지만, 같은 엣지를 두 줄로
 *   보이는 것 자체가 혼란이다). 표기는 저장된 키 → 수집 서버 이름 → push 이력 순(먼저 본 것)이다. 순수 함수 — 테스트가 직접 부른다.
 * @param {string[][]} sources 우선순위 순서의 이름 목록들
 * @returns {Map<string,string>} 소문자 → 표기
 */
export function caseFoldNames(sources) {
  const out = new Map();
  for (const list of sources || []) for (const raw of list || []) {
    const n = String(raw ?? '').trim();
    if (n && !out.has(n.toLowerCase())) out.set(n.toLowerCase(), n);
  }
  return out;
}

const FOLD_PATHS_MAX = 20;
/** v2.744(LEFT-08): 합친 결과의 응답 모양 — 경로 목록 상한 + 전체 개수. */
function foldReportView(fold) {
  const cap = (a) => (Array.isArray(a) ? a.slice(0, FOLD_PATHS_MAX).map((x) => String(x)) : []);
  const n = (a) => (Array.isArray(a) ? a.length : 0);
  return {
    at: fold.at || null,
    groups: (Array.isArray(fold.groups) ? fold.groups : []).map((g) => ({
      kept: String(g.kept || ''), dropped: cap(g.dropped), keptBy: String(g.keptBy || ''),
      keptOlder: cap(g.keptOlder), keptOlderTotal: n(g.keptOlder),
      vcentersFromOlder: cap(g.vcentersFromOlder), vcentersFromOlderTotal: n(g.vcentersFromOlder),
      droppedSecrets: cap(g.droppedSecrets), droppedSecretsTotal: n(g.droppedSecrets),
    })),
    // v2.744(회귀 검토 GI-R2): 관리자 저장으로 확인된 그룹(표지는 내렸다) — 언제 저장했는지만(최근 FOLD_PATHS_MAX 개).
    resolved: (Array.isArray(fold.resolved) ? fold.resolved : []).slice(-FOLD_PATHS_MAX).map((x) => ({
      kept: String(x?.kept || ''), dropped: cap(x?.dropped), at: Number.isFinite(x?.at) ? x.at : null,
    })),
  };
}

export function registerGpuGuest(adminRouter) {

// Metrics sampler settings: 온도/용량/GPU 수집 주기 + 보존기간 (런타임 변경).
adminRouter.get('/metrics/settings', adminOnly, (req, res) => {
  const allowed = scopedVcenterIds(req.user, store.get());
  res.json({ settings: loadMetricsSettings(), limits: METRICS_LIMITS, status: scopeSamplerStatus(metricsSamplerStatus(), allowed) });
});
adminRouter.put('/metrics/settings', adminOnly, (req, res) => {
  // v2.611 AUTHZ2611-02: 샘플러 주기·보존일은 전 법인 공용(vCenter 축 없음) — 범위 계정의 값은 적용하지 않고 밝힌다(v2.607 ignoredGlobal).
  const allowed = writeMergeScope(req);   // 전체 점검 7회차: 쓰기 범위(응답 가림은 조회 범위)
  if (allowed) {
    const { ignoredGlobal } = keepScopedFields(req.body || {}, loadMetricsSettings(), allowed, []);
    return res.json({ ok: true, settings: loadMetricsSettings(), status: scopeSamplerStatus(metricsSamplerStatus(), scopedVcenterIds(req.user, store.get())), ...ignoredGlobalFields(ignoredGlobal) });
  }
  // 95회차(92회차 남긴 것 ②): 읽기 오류 중 저장 거절은 라우트가 먼저 409 + 사유로 답한다 — 모듈이 던지는 409 는 전역 핸들러가 'bad request' 로 바꿔
  //   사유가 빠졌고, 화면은 r.settings 를 읽다 TypeError 문구를 보였다.
  { const ref = metricsSettingsRefusal(); if (ref) return res.status(409).json(ref); }
  const settings = saveMetricsSettings(req.body || {});
  rescheduleMetricsSampler(); // apply the new interval immediately
  res.json({ ok: true, settings, status: metricsSamplerStatus() });
});
// GPU 호스트 사용률 '지금 수집' — 주기를 무시하고 즉시 한 번 수집(다음 스냅샷 갱신에 반영).
adminRouter.post('/gpu/collect-util', adminOnly, async (req, res) => {
  if (denyScopedRun(req, res, 'GPU 사용률 즉시 수집(전 vCenter 재수집)')) return; // v2.611 AUTHZ2611-02
  try {
    forceGpuUtilCollect();
    // collectAll — 진행 중 수집이 있어도 완료 후 1회 더 실행 + due(주기) 필터를 무시하고 전
    // vCenter를 수집한다. 방금 폴링된 vCenter가 due에서 빠져 강제 플래그가 소비되지 못한 채
    // 버려지던 문제까지 방지(동시성 제한은 그대로 적용돼 부하는 평탄).
    await store.refresh({ force: true, collectAll: true });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, reason: e.message });
  } finally { clearGpuUtilForce(); }
});

// GPU 게스트 수집: 어떤 법인을 게스트 OS 계정으로 GPU 모니터링할지 + 자격증명.
// v2.611 LEFT2611-03: 범위 계정에는 범위 안 vCenter 의 계정만 보이고(범위 밖 계정명·hasPassword 노출 금지),
//   PUT 은 범위 밖 vCenter 를 직전 값 그대로 보존하며(v2.605 mergeScopedMap) 전역 필드(사용 여부·주기·동시성·방식)는
//   적용하지 않고 밝힌다(v2.607 ignoredGlobal). 계정명이 바뀌면 저장 비밀번호를 승계하지 않는다(gpu/settings.js).
const GPU_GUEST_SCOPED_KEYS = ['vcenters'];
function scopedGpuGuestView(settings, allowed) {
  const red = redactGpuGuestSettings(settings);
  if (!allowed) return { settings: red };
  const all = Object.keys(red.vcenters || {});
  const vcenters = filterScopedMap(red.vcenters || {}, allowed);
  const omitted = all.length - Object.keys(vcenters).length;
  return { settings: { ...red, vcenters }, ...(omitted ? { omittedOutOfScope: omitted } : {}) };
}
adminRouter.get('/gpu-guest/settings', adminOnly, (req, res) => {
  const allowed = scopedVcenterIds(req.user, store.get());
  const settings = loadGpuGuestSettings();
  const le = gpuGuestSettingsLoadError();   // 38회차 R2: 손상 · 읽기 오류면 화면이 배너로 밝히고 저장을 잠근다(사유 글자만)
  res.json({ ...scopedGpuGuestView(settings, allowed), status: scopeGpuGuestStatus(gpuGuestStatus(), allowed, settings), ...(le ? { loadError: { reason: le.reason, at: le.at, readError: !!le.readError } } : {}) });
});
adminRouter.put('/gpu-guest/settings', adminOnly, (req, res) => {
  const allowed = writeMergeScope(req);   // 전체 점검 7회차: 병합 · 전역 필드는 쓰기 범위(응답 가림은 조회 범위 — 아래 read)
  const read = scopedVcenterIds(req.user, store.get());
  const before = loadGpuGuestSettings();
  let body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  let ignored = []; let ignoredGlobal = [];
  if (allowed) {
    const kept = keepScopedFields(body, redactGpuGuestSettings(before), allowed, GPU_GUEST_SCOPED_KEYS);
    ignoredGlobal = kept.ignoredGlobal;
    // 부분 패치 병합이라 본문에 없는 vCenter 는 건드리지 않는다 — 범위 밖 키만 떼어 내면 보존 병합과 같다.
    const m = mergeScopedMap({}, kept.patch.vcenters || {}, allowed);
    ignored = m.ignored;
    body = { vcenters: m.merged };
  }
  const bad = unknownPinnedIps(body, store.get(), before);
  if (bad.length) {
    return res.status(400).json({ ok: false, reason: `고정 IP ${bad.length}개가 그 VM 이 보고한 IP 가 아닙니다 — 저장 자격증명을 VM 이 보고한 적 없는 주소로 보내지 않습니다(VM 의 알려진 IP 중에서 고르세요).`, rejected: bad.slice(0, 50) });
  }
  const droppedSecrets = [];
  let settings;
  try { settings = saveGpuGuestSettings(body, droppedSecrets); } catch (e) {   // 36회차 F4: 못 읽은 설정은 덮지 않는다
    if (e?.code === 'settings-unreadable') return res.status(409).json({ ok: false, code: e.code, reason: e.message });
    throw e;
  }
  rescheduleGpuGuestPoller();
  reschedulePhysicalPoller();   // v2.597(LC2597-02): 같은 주기 설정을 쓰는 물리 GPU 폴러도
  res.json({
    ok: true, ...scopedGpuGuestView(settings, read), status: scopeGpuGuestStatus(gpuGuestStatus(), read, settings),
    ...(droppedSecrets.length ? { droppedSecrets: [...new Set(droppedSecrets)] } : {}),
    ...(ignored.length ? { ignoredOutOfScope: ignored.length } : {}),
    ...ignoredGlobalFields(ignoredGlobal),
  });
});

// GPU 게스트 수집 진단 — 어느 단계에서 막혔는지(선별 깔때기 + VM별 성공/실패·에러).
// 중앙 본인이 직접 수집하면 local, agent들이 push한 건 agents 로 함께 반환.
adminRouter.get('/gpu-guest/diag', adminOnly, fleetReadOnly, (_req, res) => {
  // 16회차(반증 W14-6 · R15-L3): 화면이 수를 박지 않게 — 결과 행 상한(폴러가 vCenter 당 싣는 행 · 중앙 정제도 같은 값)과 계정 식힘(분)을 함께 싣는다
  res.json({ local: getGpuGuestDiag(), agents: getAllGpuGuestDiag(), resultsCap: DIAG_RESULTS_CAP, coolMin: COOL_MIN });
});

// 선택한 법인(vCenter)에서 GPU를 패스쓰루로 쓰는 VM 목록 — VM별 자격증명 설정용.
// 패스쓰루 호스트 위의 VM(전원/Tools 무관)을 모두 보여주고, 현재 저장된 VM별 계정 여부도 함께.
adminRouter.get('/gpu-guest/vms', adminOnly, (req, res) => {
  const vcId = req.query.vcenterId;
  if (!vcId) return res.status(400).json({ error: 'vcenterId 필요' });
  const snap = store.get();
  if (!inUserScope(req.user, snap, String(vcId))) return res.status(404).json({ error: 'vCenter 를 찾을 수 없습니다.' }); // v2.611: 범위 밖은 존재 은닉
  if (req.query.agent && scopedVcenterIds(req.user, snap)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '엣지 배포 설정은 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.' });
  const hostNames = gpuHostIds(snap, vcId);
  // agent 지정 시(중앙 UI에서 원격 엣지 설정 배포 편집) '이 엣지 앞으로 지정한 배포 설정' 기준으로
  // 저장 여부/공용계정/IP를 표시. 지정 없으면 로컬 설정 기준(기존 동작).
  const agent = String(req.query.agent || '').trim();
  const s = agent ? (getAssignedGpuGuest(agent) || { vcenters: {} }) : loadGpuGuestSettings();
  const saved = (s.vcenters[vcId]?.vms) || {};
  // 실제 수집 상태(게스트에서 읽어온 마지막 값) — vmId 기준.
  const collectedBy = new Map(getGuestGpuVms().map((x) => [x.vmId, x]));
  const vms = (snap.vms || [])
    // 해당 vCenter에서 GPU(패스쓰루·vGPU)를 할당받은 VM(템플릿 제외).
    .filter((v) => v.vcenterId === vcId && !v.template && hostNames.has(v.host) && vmUsesGpu(v))
    .map((v) => {
      const c = collectedBy.get(v.id);
      return {
        id: v.id, name: v.name, host: v.host, cluster: v.cluster || '',
        powerState: v.powerState, toolsStatus: v.toolsStatus || '', guestOS: v.guestOS || '',
        gpu: v.gpu || null,
        hasOwnCred: !!saved[v.id]?.username, ownUsername: saved[v.id]?.username || '', ownPwless: !!saved[v.id]?.passwordless,
        ipAddresses: guestIps(v), ipOverride: (s.vcenters[vcId]?.vmIps || {})[v.id] || '',
        collected: c ? { utilPct: c.utilPct, utilNA: !!c.utilNA, memUsedPct: c.memUsedPct ?? null, at: c.at } : null,
      };
    })
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  res.json({ vcenterId: vcId, vcShared: { username: s.vcenters[vcId]?.username || '', hasPassword: !!s.vcenters[vcId]?.password }, vms });
});

// ── 중앙→엣지 GPU 게스트 설정 배포 관리 ────────────────────────────────────────────
// 원격 엣지(agent) 앞으로 GPU 게스트 수집 설정을 지정 → 엣지가 pull해 로컬 적용.
// 배포 대상 후보 agent 목록(수집 서버 등록분 + gpu-guest push 이력 + 이미 배포 지정된 것).
adminRouter.get('/gpu-guest/deploy/agents', adminOnly, fleetReadOnly, (_req, res) => {
  const assignedList = listAssignedGpuGuestAgents();
  const assigned = new Map(assignedList.map((a) => [a.agent.toLowerCase(), a]));
  const names = caseFoldNames([
    assignedList.map((a) => a.agent),
    listCollectors().map((c) => c.name), // 수집 서버(원격) 이름 = agent 이름
    getAllGpuGuestDiag().map((x) => x.agent), // gpu-guest 수집을 push한 엣지
  ]);
  const agents = [...names.values()].sort().map((agent) => {
    const a = assigned.get(agent.toLowerCase());
    return { ...(a || { at: 0, vcenters: 0, vmCreds: 0, vmIps: 0, enabled: false }), agent, assigned: !!a }; // 배정됐으면 표기 = 저장 키(첫 출처)
  });
  // v2.744(감사 LEFT-08): 로드 때 대소문자 중복 사본을 합친 결과(행의 folded 는 개수만) — 화면이 '옛 값을 유지한 항목' 경로를 title 로 보여 준다.
  //   값·비밀번호는 싣지 않는다(경로 이름뿐). 경로 목록은 그룹마다 앞 FOLD_PATHS_MAX 개만 싣고 전체 개수를 함께 준다(조용한 절단 금지).
  const fold = gpuGuestFoldStatus();
  res.json({ agents, ...(fold ? { foldReport: foldReportView(fold) } : {}) });
});
// 특정 엣지 앞 배포 설정 조회(비밀번호 가림).
adminRouter.get('/gpu-guest/deploy/:agent', adminOnly, fleetReadOnly, (req, res) => {
  res.json({ ...redactAssignedGpuGuest(req.params.agent), ...unreadMark(gpuGuestConfigWriteRefusal()) });   // 못 읽는 동안의 빈 값을 ‘배포 안 됨’ 으로 읽고 저장하면, 읽히게 된 뒤 배포해 둔 설정을 덮는다
});
// 특정 엣지 앞 배포 설정 저장(병합). 엣지가 다음 pull 주기에 가져가 적용.
adminRouter.put('/gpu-guest/deploy/:agent', adminOnly, fleetOnly, (req, res) => {
  const agent = String(req.params.agent || '').trim();
  if (!agent) return res.status(400).json({ ok: false, reason: 'agent 필요' });
  // 103회차 F14: 배포 파일을 읽지 못한 동안(읽기 오류 — 원본 그대로)은 저장하지 않는다 — 사유를 화면까지(전역 오류 처리기는 사유를 싣지 않는다).
  const wr = gpuGuestConfigWriteRefusal();
  if (wr) return res.status(wr.status).json(wr);
  const droppedSecrets = [];   // v2.612 RECENT2612-05: 로컬 PUT 과 같이 폐기한 비밀을 밝힌다
  setAssignedGpuGuest(agent, req.body || {}, droppedSecrets);
  res.json({ ok: true, ...redactAssignedGpuGuest(agent), ...(droppedSecrets.length ? { droppedSecrets: [...new Set(droppedSecrets)] } : {}) });
});

// ── 중앙→엣지 배포 사용자 관리 ──────────────────────────────────────────────────
// 원격 엣지 포탈에 접속(설정 열람 등)할 수 있는 사용자를 중앙에서 지정 → 엣지가 pull해 반영.
// 후보 agent 목록(수집 서버 등록분 + gpu-guest push 이력 + 이미 사용자 배포된 것).
adminRouter.get('/edge-users/agents', adminOnly, fleetReadOnly, (_req, res) => {
  const withUsersList = listAgentUserAgents();
  const withUsers = new Map(withUsersList.map((a) => [a.agent.toLowerCase(), a])); // v2.742(LEFT-01): 대소문자 무시
  const names = caseFoldNames([
    withUsersList.map((a) => a.agent).filter((a) => a !== GLOBAL_AGENT), // '*'(글로벌)은 개별 목록서 제외
    listCollectors().map((c) => c.name),
    getAllGpuGuestDiag().map((x) => x.agent),
  ]);
  const agents = [...names.values()].sort().map((agent) => ({ agent, users: withUsers.get(agent.toLowerCase())?.users || 0, at: withUsers.get(agent.toLowerCase())?.at || 0 }));
  const g = withUsers.get(GLOBAL_AGENT);
  res.json({ agents, global: { users: g?.users || 0, at: g?.at || 0 } }); // global = 모든 엣지(전체) 배포 목록
});
// 특정 엣지 앞 배포 사용자 목록(비밀번호 해시 가림).
adminRouter.get('/edge-users/:agent', adminOnly, fleetReadOnly, (req, res) => {
  res.json({ agent: req.params.agent, users: listAgentUsers(req.params.agent) });
});
// ⚠ 아래 3개 변경 라우트는 requireSettingsOwner 다(4차 재감사). 중앙이 배포한 admin 계정은
// 엣지에서 managedAdminOwners() 로 **자동 설정 소유자**가 되므로, 이 라우트는 사실상 '엣지의
// 소유자를 만드는 권능'이다. adminOnly 로 열려 있으면 비소유자 중앙 admin 이 targets:['*'] 로
// 전 엣지의 소유자가 되어(엣지 백업 다운로드 → 엣지 AUTH_SECRET·TOTP 시크릿) 로컬의 소유자
// 경계를 우회한다 — 백업 라우트와 같은 등급으로 올린다. 조회(GET)는 v2.622(감사 SEC-03)부터 fleetReadOnly(전체 범위만).
// 사용자 추가/수정(비밀번호 주면 해시로 변환 저장). Body { username, name, role, password }.
adminRouter.post('/edge-users/:agent', adminOnly, fleetOnly, requireSettingsOwner, textFields('username', 'name', 'role', 'password'), (req, res) => {
  const r = upsertAgentUser(req.params.agent, req.body || {});
  res.status(r.ok ? 200 : (r.status || 400)).json(r.ok ? { ok: true, users: listAgentUsers(req.params.agent) } : r);
});
// 여러 엣지(또는 '*'=모든 엣지)에 같은 사용자를 한 번에 배포. Body { targets:[...], username, name, role, password }.
adminRouter.post('/edge-users-bulk', adminOnly, fleetOnly, requireSettingsOwner, (req, res) => {
  const { targets, ...spec } = req.body || {};
  const r = upsertAgentUsersBulk(targets, spec);
  res.status(r.ok ? 200 : (r.status || 400)).json(r);
});
// 사용자 제거(다음 pull에 엣지에서도 삭제).
adminRouter.delete('/edge-users/:agent/:username', adminOnly, fleetOnly, requireSettingsOwner, (req, res) => {
  const r = removeAgentUser(req.params.agent, req.params.username);
  res.status(r.ok ? 200 : (r.status || 400)).json(r.ok ? { ok: true, users: listAgentUsers(req.params.agent) } : r);
});

// ── 물리(베어메탈) 서버 GPU 수집 — IP+계정으로 SSH nvidia-smi(가상화 안 한 서버) ──────
adminRouter.get('/gpu-physical', adminOnly, (req, res) => {
  // 95회차 F1: 등록부 로드 오류(손상 · 읽기 오류 · 보존본만 있음)를 싣는다 — 예전에는 빈 목록이 '등록 없음' 처럼 보였다(요약 — 파일 원문 조각 없음).
  res.json({ ...scopePhysicalView(listPhysical(), getAllPhysicalGpu(), physicalPollerStatus(), scopedVcenterIds(req.user, store.get())), loadError: physicalRegistryLoadErrorSummary() }); // v2.622(감사 SEC-03)
});
adminRouter.post('/gpu-physical', adminOnly, fleetOnly, textFields('host'), (req, res) => {
  const r = addPhysical(req.body || {});
  if (r.ok) pollPhysicalOnce().catch(() => {});
  res.status(r.ok ? 201 : (r.status || 400)).json(r);   // 95회차 F1: 읽기 오류 중 거절은 409
});
adminRouter.put('/gpu-physical/:id', adminOnly, fleetOnly, (req, res) => {
  const r = updatePhysical(req.params.id, req.body || {});
  if (r.ok) pollPhysicalOnce().catch(() => {});
  res.status(r.ok ? 200 : (r.status || 400)).json(r);
});
adminRouter.delete('/gpu-physical/:id', adminOnly, fleetOnly, (req, res) => {
  const r = removePhysical(req.params.id);
  res.status(r.ok ? 200 : (r.status || 400)).json(r);
});
adminRouter.post('/gpu-physical/poll', adminOnly, fleetOnly, async (_req, res) => {
  res.json({ ok: true, lastRun: await pollPhysicalOnce({ manual: true }) }); // v2.590: 수동 실행은 인증 실패 정지 서버도 1회 시도
});
// IP+ID+PW+소속 vCenter만 받아 SSH 로그인→GPU/OS/호스트명 자동 감지→자동 등록.
// 같은 host가 이미 있으면 갱신. Body { host, username, password, port?, vcenterId? }
adminRouter.post('/gpu-physical/auto-register', adminOnly, fleetOnly, textFields('host', 'username', 'password'), async (req, res) => {
  const b = req.body || {};
  const host = String(b.host || '').trim();
  const username = String(b.username || '').trim();
  if (!host || !username) return res.status(400).json({ ok: false, reason: 'IP/호스트와 계정이 필요합니다.' });
  { const why = physicalHostIssue(host); if (why) return res.status(400).json({ ok: false, reason: why }); }   // 36회차 F2 · F3: 접속 전에 수집 경로와 같은 판정
  { const ref = physicalWriteRefusal(); if (ref) return res.status(ref.status).json(ref); }   // 95회차 F1: 저장하지 못할 등록부면 SSH 접속 전에 거절
  const st = loadGpuGuestSettings();
  const det = await detectPhysicalGpu(host, { username, password: b.password || '' }, { timeoutMs: st.timeoutMs, port: Number(b.port) || 22 });
  if (!det.reachable) return res.status(400).json({ ok: false, reason: `SSH 접속 실패 — ${det.error || '계정/네트워크 확인'}`, detected: det });
  // 로그인은 됐지만 GPU/드라이버 미발견: force가 아니면 등록하지 않고 확인을 유도(프론트가 재확인).
  if (!det.gpuModels.length && !b.force) {
    return res.json({ ok: false, reachable: true, noGpu: true, reason: '로그인은 되었지만 GPU/드라이버를 찾지 못했습니다(nvidia-smi 미설치).', detected: det });
  }
  const os = /microsoft|windows/i.test(det.os) ? 'windows' : 'linux';
  const fields = { name: det.hostname || host, host, port: Number(b.port) || 22, username, password: b.password || '', os, vcenterId: String(b.vcenterId || '').trim(), gpuModels: det.gpuModels, enabled: true };
  const exist = findPhysicalByHost(host);
  let id;
  // 95회차 F1: 갱신 결과도 본다 — 예전에는 updatePhysical 의 거절을 보지 않고 '갱신됨' 으로 답했다.
  const r = exist ? updatePhysical(exist.id, fields) : addPhysical(fields);
  if (!r.ok) return res.status(r.status || 400).json({ ok: false, reason: r.reason, detected: det, ...codeOf503(r) });
  id = exist ? exist.id : r.id;
  pollPhysicalOnce().catch(() => {});
  res.json({ ok: true, id, updated: !!exist, noGpu: !det.gpuModels.length, detected: det });
});

// 여러 IP 일괄 자동 등록 — 대역/CIDR을 펼쳐 각 IP에 SSH 로그인→감지→등록(동시성 제한).
// Body { ips, username, password?, port?, vcenterId?, force? }
adminRouter.post('/gpu-physical/bulk-auto-register', adminOnly, fleetOnly, textFields('username', 'password'), async (req, res) => {
  const b = req.body || {};
  const username = String(b.username || '').trim();
  if (!b.ips || !username) return res.status(400).json({ ok: false, reason: 'IP 목록과 계정이 필요합니다.' });
  { const ref = physicalWriteRefusal(); if (ref) return res.status(ref.status).json(ref); }   // 95회차 F1: 저장하지 못할 등록부면 512대 SSH 접속 전에 거절
  const { ips: list, errors, truncated } = expandIpList(b.ips);
  const MAX = 512;
  const targets = list.slice(0, MAX);
  if (!targets.length) return res.status(400).json({ ok: false, reason: '유효한 IP가 없습니다.', ipErrors: errors });
  const st = loadGpuGuestSettings();
  const port = Number(b.port) || 22; const password = b.password || ''; const vcenterId = String(b.vcenterId || '').trim(); const force = !!b.force;
  const results = new Array(targets.length);
  // v2.575 IMP-08: 동시성 풀 단일 소스(index 를 함께 받아 결과 순서를 보존한다).
  await poolRun(targets, 8, async (ip, i) => {
    { const why = physicalHostIssue(ip); if (why) { results[i] = { ip, ok: false, reachable: false, error: why }; return; } }   // 36회차 F2
    const det = await detectPhysicalGpu(ip, { username, password }, { timeoutMs: st.timeoutMs, port }).catch((e) => ({ reachable: false, error: e.message, gpuModels: [] }));
    if (!det.reachable) { results[i] = { ip, ok: false, reachable: false, error: det.error || '접속 실패' }; return; }
    if (!det.gpuModels.length && !force) { results[i] = { ip, ok: false, reachable: true, noGpu: true, host: det.hostname || '' }; return; }
    const os = /microsoft|windows/i.test(det.os) ? 'windows' : 'linux';
    const fields = { name: det.hostname || ip, host: ip, port, username, password, os, vcenterId, gpuModels: det.gpuModels, enabled: true };
    const exist = findPhysicalByHost(ip);
    // 95회차 F1: 저장 결과를 본다 — 예전에는 반환값을 버려 거절(중복 id · 읽기 오류)도 '등록됨' 으로 셌다.
    const w = exist ? updatePhysical(exist.id, fields) : addPhysical(fields);
    if (!w.ok) { results[i] = { ip, ok: false, reachable: true, error: String(w.reason || '저장 실패').slice(0, 300) }; return; }
    results[i] = { ip, ok: true, updated: !!exist, noGpu: !det.gpuModels.length, gpuCount: det.gpuModels.length, host: det.hostname || ip };
  });
  pollPhysicalOnce().catch(() => {});
  const registered = results.filter((r) => r && r.ok).length;
  res.json({ ok: true, total: targets.length, registered, results, ipErrors: errors, truncated: truncated || list.length > MAX });
});

// 단건 SSH 테스트(저장 전 검증 가능) — body { host, username, password?, port?, revealCreds? } 또는 { id }
adminRouter.post('/gpu-physical/test', adminOnly, fleetOnly, textFields('host', 'username', 'password', 'port'), async (req, res) => {
  const b = req.body || {};
  let host = String(b.host || '').trim(); let username = String(b.username || '').trim(); let password = String(b.password || ''); let port = Number(b.port) || 22;
  if (b.id) {
    const s = getPhysicalRaw(b.id);
    // 100회차(98회차 남긴 것 ③ — 결정 · 91ⓐ · 98 F2 와 같은 규칙): 저장 비밀번호를 쓸 때 본문의 주소 · 포트 · 계정이 저장값과 다르면 예전에는 조용히 저장값으로
    //   바꿔 시험해 '입력한 서버' 의 결과처럼 보였다. 이제 거절한다(비밀은 보내지 않는다 — 저장 경로 physicalRegistry 의 accessMoved(host · port · username) 와 같은 키).
    //   본문에 없거나 빈 칸은 '저장값 그대로' 다(행의 '테스트' 버튼은 { id } 만 보낸다).
    if (s && !b.password && s.password) {
      const probe = {};
      if (String(b.host ?? '').trim()) probe.host = String(b.host).trim();
      if (String(b.username ?? '').trim()) probe.username = String(b.username).trim();
      if (b.port != null && String(b.port).trim() !== '') probe.port = Number(b.port) || 22;
      if (accessMoved({ host: s.host, port: s.port || 22, username: s.username }, probe, ['host', 'port', 'username'])) {
        return res.json({ ok: false, method: 'carry-refused', code: 'carry-refused', host: s.host, port: s.port || 22, login: false, read: false, error: '입력한 주소 · 포트 · 계정이 저장값과 달라 저장된 비밀번호를 쓰지 않습니다 — 비밀번호를 함께 입력하거나, 먼저 저장한 뒤 시험하세요.', trace: [] });
      }
    }
    // 105회차(100회차 반증): 비밀번호를 새로 준 시험은 저장 비밀을 쓰지 않는다 — 본문 주소 · 포트 · 계정을 쓰고 빈 칸만 저장값(/collectors/test 의 'url || saved.url' 과 같다).
    //   예전에는 이때도 저장 주소로 바꿔, 주소와 비밀번호를 함께 고친 시험이 옛 서버에 새 비밀번호로 붙은 결과를 '입력한 서버' 결과처럼 보였다.
    if (s && b.password) { host = host || s.host; username = username || s.username; port = (b.port != null && String(b.port).trim() !== '') ? port : (s.port || 22); }
    else if (s) { host = s.host; username = s.username; password = s.password; port = s.port || 22; }
  }
  if (!host || !username) return res.status(400).json({ ok: false, reason: 'host, username이 필요합니다.' });
  { const why = physicalHostIssue(host); if (why) return res.json({ ok: false, host, port, login: false, read: false, error: why, trace: [] }); }   // 36회차 F3: 'VMware Tools' 사유 대신
  const st = loadGpuGuestSettings();
  const seed = b.revealCreds ? [{ t: Date.now(), msg: `🔓 자격증명: id=${username} · pw=${maskPw(password)} · 포트=${port}` }] : [];
  try {
    const r = await testVmGuestSsh({ ipAddresses: [host] }, { username, password }, { timeoutMs: st.timeoutMs, port, trace: seed });
    // 19회차 C(덧붙임 — 병합 담당이 찾음): 서버가 비밀번호를 묻지 않고 받아 준 로그인(none 수락 · 질문 없는 keyboard-interactive)은 '연결 성공' 이 아니다 —
    //   그 비밀번호(저장 · 입력)가 맞는지 확인하지 못했다. 예전에는 '수집 OK' 로 답하고 저장 계정이면 인증 정지를 풀었다. 읽은 표본은 싣지 않고 시험 기록(trace)만 그대로.
    if (r?.login && pwUnprovenLogin({ sent: r.pwSent === true })) return res.json({ ok: false, code: 'pw-unasked', host, port, login: false, read: false, pwUnasked: true, error: PW_UNASKED_REASON, trace: r.trace || seed });
    // v2.590(감사 F2): 저장된 자격증명(비밀번호 미입력)으로 성공했으면 그 서버의 인증 실패 정지를 푼다 — 원격에서
    //   잠금만 풀었거나 같은 비밀번호로 되돌린 경우 credHash 가 그대로라 자동 재개되지 않는다.
    const authStopCleared = !!(b.id && !b.password && r && r.read && gpuAuthGuard.clearAuthStop(`phys|${b.id}`, { dev: { id: `phys|${b.id}`, host, port, username, password } }));
    res.json({ ok: true, host, port, ...r, ...(authStopCleared ? { authStopCleared } : {}) });
  } catch (e) { res.json({ ok: false, host, port, login: false, read: false, error: e.message, trace: seed }); }
});


//   { vcenterId, items: [{ vmId, username, password, useShared }] }
// useShared=true 면 법인 공용 계정으로, 아니면 입력한(없으면 저장된 VM별) 계정으로 테스트.
/*
 * 14회차(반증 R14-M3 · 사용자 결정 '두 길도 장부에'): 이 테스트도 포탈 전체 계정 장부에 붙는다(guest/acctManual.js — 심층 검색과 같은 꼴).
 *   · 누름 한 번(요청 하나)이 수동 실행 하나 · 끊긴 계정은 식힘 안 0 · 그 뒤 누를 때마다 1 · 건너뛴 VM 은 결과 행에 사유(acctSkipped — 실패가 아니다).
 *   · 대상 준비 공용: vCLS 는 빼고 · Windows VM 에 Linux 공용 계정을 쓰지 않는다 · 손으로 넣은 계정은 |input 자리.
 *   · 게스트가 계정을 받아들이면(로그인 ✓ — 확인 호출 · SSH 로그인 · 결과가 옴) 장부의 '통함'(다른 도구와 같은 근거 — 계정 · vCenter 기록이 풀린다:
 *     GPU 화면만 쓰는 운영자도 계정을 고친 뒤 여기서 다시 여는 길) · 계정 거부면 장부의 거부.
 *   · VM 단위 기록(vm|)은 그 VM 의 주기 도구가 쓰는 계정일 때만 쓰고 지운다. 이 테스트는 그 기록이 있는 VM 도 시도한다(멈춘 VM 을 다시 확인하는 길 — 장부가 계정 단위로 막는다).
 *   · auto: 게스트 작업이 **계정을 거부**하면 SSH 로 다시 보내지 않는다(폴러 규칙 v2.590 F2 — 예전에는 VM 하나에 틀린 비밀번호 3번).
 *     게스트 작업이 받아들였는데 읽지 못했거나 Tools 문제면 SSH 로 넘어간다(그 VM 에 SSH 폴백 전용 기록 ssh| 이 있으면 넘어가지 않는다 — 폴러와 같다).
 */
adminRouter.post('/gpu-guest/test', adminOnly, async (req, res) => {
  const { vcenterId, items } = req.body || {};
  const revealCreds = !!req.body?.revealCreds; // 관리자 디버그: 실행 로그에 실제 id/pw 평문 표시(응답에만, 디스크/중앙 미기록)
  if (!vcenterId || !Array.isArray(items) || !items.length) return res.status(400).json({ error: 'vcenterId + items 필요' });
  const snap = store.get();
  if (!inUserScope(req.user, snap, String(vcenterId))) return res.status(404).json({ error: 'vCenter 를 찾을 수 없습니다.' }); // v2.611: 범위 밖 게스트에 로그인하지 않는다
  // 전체 점검 7회차 반증 R-3: 게스트 로그인은 쓰기 등급(형제 deep-search/probe · 게스트 조사 잡과 같게) — 조회는 되지만 쓰기 밖이면 403
  if (!inUserWriteScope(req.user, snap, String(vcenterId))) return res.status(403).json({ error: '조회 전용 범위 — 이 vCenter 는 수정 권한이 없습니다.' });
  const vmById = new Map((snap.vms || []).filter((v) => v.vcenterId === vcenterId).map((v) => [v.id, v]));
  // 호스트명 → 다운로드 후보 호스트(vCenter 실제 IP → ESXi IP → ESXi FQDN).
  const dlByHost = new Map();
  for (const h of snap.hosts || []) if (h.vcenterId === vcenterId) dlByHost.set(h.name, [h.mgmtServerIp, h.mgmtIp, h.name].filter(Boolean));
  const s = loadGpuGuestSettings();

  // 데모(mock) 환경: 실제 게스트가 없으므로 합성 결과.
  if (snap.source === 'mock') {
    return res.json({ mock: true, results: items.map((it) => {
      const v = vmById.get(it.vmId);
      const ok = !!v && v.powerState === 'POWERED_ON' && v.toolsStatus === 'RUNNING';
      return { vmId: it.vmId, login: ok, read: ok, error: ok ? null : 'VM 전원/Tools 미동작(mock)', sample: ok ? { gpus: 1, utilPct: 42 } : null };
    }) });
  }

  const vc = (loadVcenterConfig().vcenters || []).find((x) => x.id === vcenterId);
  if (!vc) return res.status(404).json({ error: '등록된 vCenter 아님' });
  const limit = Math.min(Math.max(1, s.concurrency || 4), 8);
  const results = new Array(items.length);
  const reqMethod = ['guestops', 'ssh', 'auto'].includes(req.body?.method) ? req.body.method : (s.collectMethod || 'guestops');
  // 건너뜀 · 거부 · 끊김의 수(심층 검색 응답 auth 와 같은 뜻 — 화면은 행마다의 사유를 보인다)
  const auth = { acctSkipped: 0, vmAuthFailed: 0, systemSkipped: 0, noCreds: 0, cut: [], vcStopped: [], threshold: ACCT_THRESHOLD, coolMin: COOL_MIN };
  // 16회차(반증 R15-L6): 계정 판정 · vCLS 로 건너뛴 행(acctSkipped — 실패가 아니다)의 실행 로그 줄은 '⏭' 로 — 화면이 실패 색(✗)으로 칠하지 않는다
  const skipRow = (it, error, msg, extra = {}) => ({ vmId: it.vmId, login: false, read: false, error, trace: [{ t: Date.now(), msg: `${extra.acctSkipped === true ? '⏭' : '✗'} 건너뜀 — ${msg || error}` }], ...extra });
  let c;
  let acct = null;
  try {
    c = new VimSoapClient(vc);
    // v2.743(감사 VC-03): 관리자가 누른 테스트 — 주문형 로그인 문을 지난다. 비활성·점검중·엣지 위임(site) vCenter 는 이 포탈이
    //   로그인하지 않고(엣지 위임 vCenter 의 게스트 수집은 담당 엣지가 한다 — 중앙 폴러도 건너뛴다), 인증 정지는 1회 시도하며, vCenter
    //   로그인 거부는 주 폴러와 같은 정지 기록에 올라간다. 막혔으면 409 + 사유 필드와 함께 **행마다** 같은 사유를 싣는다 — 화면이 행을
    //   results 로 갱신하므로 results 가 비면 행이 '테스트 중' 으로 남는다.
    try {
      await onDemandLogin(c, vc, { allowAuthStopped: true });
    } catch (e) {
      if (e?.status !== 409) throw e;
      const t = Date.now();
      return res.status(409).json({
        ok: false, error: e.message, reason: e.message, ...onDemandErrorFields(e),
        results: items.map((it) => ({ vmId: it?.vmId, login: false, read: false, error: e.message, trace: [{ t, msg: `✗ vCenter 로그인 안 함 — ${e.message}` }] })),
      });
    }
    // 1) 대상 준비 — 계정 · 건너뜀 사유를 정한다(로그온 없음)
    const plan = [];
    items.forEach((it, i) => {
      const v = vmById.get(it.vmId);
      if (!v) { results[i] = skipRow(it, 'VM을 찾을 수 없음', 'VM을 스냅샷에서 찾을 수 없음'); return; }
      if (v.toolsStatus !== 'RUNNING') { results[i] = skipRow(it, 'VMware Tools 미실행', `VMware Tools 미실행(status=${v.toolsStatus || '?'}) · 게스트 작업 불가`); return; }
      if (v.powerState !== 'POWERED_ON') { results[i] = skipRow(it, 'VM 전원 꺼짐'); return; }
      if (isSystemVm(v)) { auth.systemSkipped += 1; results[i] = skipRow(it, SYSTEM_VM_TEXT, '', { acctSkipped: true }); return; }
      const isWindows = /windows/i.test(v.guestOS || '');
      const vcShared = s.vcenters[vcenterId] || {};
      // 그 VM 의 주기 도구가 쓰는 계정(Windows VM 에 Linux 공용 계정 금지 — guestCredsOf)
      const cfg = guestCredsOf(resolveVmCreds(s, vcenterId, it.vmId, isWindows), isWindows);
      // 자격증명 결정: useShared면 법인 공용(OS별), 아니면 입력값(빈 비번은 저장값) → 없으면 해석값.
      let picked = null; let typed = false; let noWhy = '';
      if (it.useShared) { const sh = sharedCredsOf(vcShared, isWindows); picked = sh.creds; noWhy = sh.why; }
      // passwordless = 비번 없는 계정 → 빈 비번으로 인증(저장값으로 폴백하지 않음).
      else if (it.username) {
        // 98회차(재현): 저장 경로(gpu/settings.js carriedPw — v2.611 계정명이 바뀌면 저장 비밀번호를 승계하지 않는다)와 같은 판정. 예전에는 입력한 계정명이
        //   저장된 VM 별 계정과 달라도 그 VM 의 저장 비밀번호를 새 계정명으로 보냈다(틀린 조합의 로그인 — 계정 잠금 위험 · 다른 계정에 저장 비밀번호 노출).
        const storedVm = vcShared.vms?.[it.vmId];
        if (!it.passwordless && !it.password && storedVm?.password && accessMoved(storedVm, { username: it.username }, ['username'])) {
          results[i] = skipRow(it, '계정명이 저장값과 달라 저장된 비밀번호를 쓰지 않습니다 — 비밀번호를 입력해 주세요.', '입력한 계정명이 저장된 VM 계정과 달라 저장 비밀번호를 보내지 않음');
          return;
        }
        // 저장된 VM 별 비밀번호를 물려받은 경우(같은 계정명 · 비밀번호 칸 비움)만 설정 계정(VM 별 — source 'vm') · 그 밖은 손으로 넣은 계정(input)
        const inherited = !it.passwordless && !it.password && !!storedVm?.password;
        typed = !inherited;
        picked = { username: it.username, password: it.passwordless ? '' : (it.password || (storedVm?.password || '')), passwordless: !!it.passwordless, ...(inherited ? { source: 'vm' } : {}) };
      } else { picked = cfg; if (!cfg) noWhy = resolveVmCreds(s, vcenterId, it.vmId, isWindows)?.username ? NO_LINUX_ON_WINDOWS : ''; }
      if (!picked || !picked.username) {
        auth.noCreds += 1;
        results[i] = skipRow(it, noWhy || '계정 없음', noWhy || '사용할 계정 없음(공용/별도 계정 미설정)');
        return;
      }
      // 16회차(반증 R15-L2 = R14-L5): 손으로 넣은 계정이 이 vCenter 의 Linux 공용 계정과 같으면 Windows VM 에는 쓰지 않는다(설정 계정 규칙 — 그 거부가 공용 계정 장부에 쌓인다)
      const tc = typed ? typedCredsFor(cfg, picked, { isWindows, vcShared }) : { ...cfgOrInput(cfg, picked, { typed }), why: '' };
      if (!tc.creds) { auth.noCreds += 1; results[i] = skipRow(it, tc.why || '계정 없음', tc.why || '사용할 계정 없음'); return; }
      const { creds, isCfg } = tc;
      // SSH 접속 고정 IP: 요청에 실린 선택값(it.ip, 저장 전 실시간 테스트) 우선, 없으면 저장된 vmIps.
      const preferIp = it.ip !== undefined ? String(it.ip || '').trim() : ((s.vcenters[vcenterId]?.vmIps || {})[it.vmId] || '');
      // v2.480(3차 감사 S5): 요청에 비밀번호를 직접 싣지 않은(공용/저장 자격증명) 테스트는 SSH 대상 IP 를 그 VM 의 알려진 IP 로만 —
      // {vmId, useShared:true, ip:'공격자'} 로 법인 공용 비밀번호를 외부 sshd 에 보내던 경로 차단.
      // 전체 점검 36회차 F1(재현 — 높음): 판정은 '요청에 글자가 있나' 가 아니라 **이번에 쓸 비밀번호가 요청 본문에서 왔나** 다 — 예전에는
      //   useShared:true 에 아무 username/password 를 덧붙이면 이 검사를 건너뛰고 실제로는 저장된 법인 공용 비밀번호를 임의 IP 의 sshd 로 보냈다.
      //   useShared 는 본문 계정을 무시하므로 언제나 핀 검사 · 별도 계정도 비밀번호를 저장값에서 물려받으면 핀 검사.
      const ownSecret = !it.useShared && !!it.username && (!!it.password || !!it.passwordless);
      if (preferIp && !ownSecret) {
        // v2.606(LEFT2606-01): 폴러와 같은 판정 헬퍼(gpu/sshCollect.js pinnedIpCheck)를 쓴다.
        const pin = pinnedIpCheck(v, preferIp);
        if (!pin.ok) { results[i] = { vmId: it.vmId, login: false, read: false, error: '요청 IP 가 이 VM 의 알려진 IP 가 아님', trace: [{ t: Date.now(), msg: `✗ 거부 — ${preferIp} 는 VM 의 알려진 IP(${pin.known.join(', ') || '없음'})가 아닙니다(저장 자격증명 보호)` }] }; return; }
      }
      // 16회차(반증 R15-L1): 손으로 넣은 비밀번호의 테스트는 위 핀 검사를 지나지 않는다(그 비밀번호는 요청자가 준 것 — 저장 자격증명 보호 대상이 아님 · v2.480 · 36회차).
      //   다만 그 IP 가 이 VM 이 보고한 IP 가 아니면 SSH 로그인은 **이 VM 의 근거가 아니다** — 장부의 통함 · vm| · ssh| 기록에 쓰지 않는다(sshLogonCounts).
      const sshPinOk = !preferIp || pinnedIpCheck(v, preferIp).ok;
      plan.push({ it, i, v, isWindows, creds, isCfg, preferIp, sshPinOk });
    });
    // 2) 장부(수동 실행 하나) — 대상 차례는 섞는다(다른 도구와 같은 대상 준비)
    const managers = plan.length ? await guestManagerRefs(c) : null;
    const made = createManualAcctRun({ vcId: vcenterId, session: c, managers, concurrency: limit, targets: plan });
    acct = made.run;
    await poolRun(shuffleManual(plan), limit, async ({ it, i, v, isWindows, creds, isCfg, preferIp, sshPinOk }) => {
      const g = acct.gateOf(creds);
      acct.manualProbation(vcenterId, creds);   // 멈춰 있던 vCenter(soft 기록 · 30분 지남)는 첫 통함까지 하나씩 — 다른 도구와 같은 규칙
      const release = await acct.acquire(g, vcenterId);
      try {
        const bw = acct.blockedWhy(g, vcenterId, creds);
        if (bw) { auth.acctSkipped += 1; results[i] = skipRow(it, manualBlockedText(bw), '', { acctSkipped: true }); return; }
        const moref = morefOf(v.id, v.vcenterId || vcenterId);
        const dlHosts = dlByHost.get(v.host) || [];
        // Windows는 기본적으로 sshd가 없어 SSH 단독이면 실패 → VMware Tools 게스트작업 우선(auto)으로 조정.
        const method = resolveCollectMethod(reqMethod, isWindows);
        const winMethodAdjusted = method !== reqMethod;
        // 디버그(revealCreds): 실제 전송되는 id/pw를 평문으로 trace에 기록(이 응답에만, 디스크/중앙 미기록).
        const seed = revealCreds ? [{ t: Date.now(), msg: `🔓 자격증명: id=${creds.username} · pw=${maskPw(creds.password)} · 방식=${method} · 출처=${it.useShared ? '공용' : (it.passwordless ? '별도(비번없음)' : '별도입력')}` }] : [];
        if (winMethodAdjusted) seed.push({ t: Date.now(), msg: 'ℹ Windows VM — SSH 대신 VMware Tools 게스트작업 우선(auto)으로 수집' });
        const vmDev = { id: `vm|${vcenterId}|${it.vmId}`, username: creds.username, password: creds.password };
        const sshDev = gpuSshStopDev(vcenterId, it.vmId, creds);
        const gen0 = acct.begin(g, vcenterId, creds);
        let gAcc = false; let sAcc = false; let authFail = null; let sshAuthFail = false;
        // 16회차(반증 R15-L1 · R15-L5 ⓐ): SSH 로그인이 이 VM 의 근거인가(그 VM 이 보고한 IP · 비밀번호를 보내 받아들여짐) — 아니면 sshWeak(응답 행에만 보이고 장부 · 기록에 쓰지 않음)
        let sshWeak = false;
        const tookSsh = (x) => { if (sshLogonCounts(x, { pinOk: sshPinOk })) sAcc = true; else sshWeak = true; };
        const ssh = (trace) => testVmGuestSsh(v, creds, { timeoutMs: s.timeoutMs, port: s.sshPort, trace, preferIp }).catch((e) => ({ login: false, read: false, error: e.message, trace: trace.concat({ t: Date.now(), msg: `✗ 예외: ${e.message}` }) }));
        const guest = (trace) => testVmGuest(c, moref, creds, { isWindows, timeoutMs: s.timeoutMs, dlHosts, trace }).catch((e) => ({ login: false, read: false, error: e.message, trace: trace.concat({ t: Date.now(), msg: `✗ 예외: ${e.message}` }) }));
        try {
          let r;
          if (method === 'ssh') {
            r = await ssh(seed);
            if (r.login) tookSsh(r); else if (r.authFailed) { authFail = r.error; sshAuthFail = true; }
          } else if (method === 'auto') {
            // 수집과 동일: VMware Tools 게스트작업 먼저 → 읽지 못하면 SSH 폴백. 단 계정 거부면 폴백하지 않는다(14회차 — 폴러 v2.590 F2).
            r = await guest(seed);
            if (r.login) gAcc = true; else if (r.authFailed) authFail = r.error;
            if (!r.read && !authFail) {
              // SSH 폴백 전용 기록(ssh| — SSH 가 그 계정을 거부한 기록: 확인 통함 · 판정 대기 — 17회차)이 있으면 넘어가지 않는다 — 넘어가면 누를 때마다 SSH 실패 로그온이 쌓인다.
              //   SSH 로만 다시 확인하려면 방식 'ssh' 로 테스트한다(그때는 SSH 거부가 장부의 거부로 셈).
              const sh = isCfg ? vmStopOf(gpuAuthGuard, sshDev, { grant: false }) : null;
              // 16회차(반증 R15-L4): 푸는 길을 함께 말한다(sshd 만 고치면 지문이 같아 기록이 남는다 — 방식 'SSH 직접' 테스트 성공 · Windows VM 은 그 길이 없음)
              // 17회차(반증 R16-M1 · W16-2 — 사용자 결정 '다음 폴에서 확인만 보냄'): 그 기록이 확인 통함인지 판정 대기인지로 글을 고른다(sshCollect sshHeldKindOf — 폴러와 같은 판정).
              //   이번 누름에서 게스트 작업이 계정을 받아들였으면(gAcc — 로그인은 됐고 읽지 못함) 계정이 맞다는 것은 이번 누름의 사실이라 확인 통함 글 · 기록을 못 읽으면 못 읽음 글 ·
              //   판정을 모르는 꼴(null)은 '모름' 쪽(판정 대기 글 — 계정이 맞다고 단정하지 않는다).
              if (sh) {
                const kind = sh.unread ? 'unread' : gAcc ? 'confirmed' : sshHeldKindOf(sh.rec);
                const why = kind === 'unread' ? SSH_HELD_UNREAD_TEXT
                  : kind === 'confirmed' ? `${SSH_HELD_TEXT} — ${sshHeldHowText(isWindows)}` : `${SSH_PENDING_TEXT} — ${sshHeldHowText(isWindows, { pending: true })}`;
                r = { ...r, sshHeld: true, trace: (r.trace || seed).concat({ t: Date.now(), msg: `✗ SSH 로 넘어가지 않음 — ${why}` }), error: `${r.error || '게스트작업 미수집'} / SSH: ${why}` };
              } else {
                const g1 = r;
                const r2 = await ssh((g1?.trace || seed).concat({ t: Date.now(), msg: '게스트작업 미수집 → SSH로 폴백' }));
                if (r2.login) tookSsh(r2); else if (r2.authFailed) { authFail = r2.error; sshAuthFail = true; }
                // 게스트 작업이 계정을 받아들였으면 그 사실을 지운 채 보이지 않는다(로그인 ✓ 는 어느 방식이든 받아들였을 때)
                r = { ...r2, login: !!(r2.login || g1.login), ...(g1.login && !r2.read ? { error: `게스트작업: ${g1.error || '읽기 실패'} / SSH: ${r2.error || '읽기 실패'}` } : {}) };
              }
            } else if (authFail) r = { ...r, trace: (r.trace || seed).concat({ t: Date.now(), msg: '✗ 게스트 계정 거부 — SSH 로 다시 보내지 않음(같은 계정 · 실패 로그온만 늘어난다)' }) };
          } else {
            r = await guest(seed);
            if (r.login) gAcc = true; else if (r.authFailed) authFail = r.error;
          }
          // VM 단위 기록 — 그 VM 의 주기 도구가 쓰는 계정일 때만(손으로 넣은 다른 계정이 설정 계정의 기록을 덮지 않게)
          //   16회차(반증 R15-L1): 그 VM 이 보고한 IP 가 아닌 곳의 SSH 거부는 이 VM 의 거부가 아니다 — vm| · ssh| 기록에 쓰지 않는다(장부의 거부로는 셈 — 실제 실패 로그온)
          const foreignFail = sshAuthFail && !sshPinOk;
          // 16회차(사용자 결정 2 — 폴러와 같은 판정 하나 sshCollect confirmSshRejection): SSH 가 비밀번호를 받고 그 계정을 거부했는데 어느 방식도 받아들이지 않았으면
          //   같은 VM 의 게스트 작업 확인으로 sshd 가 그 계정만 막는 경우와 계정이 틀린 경우를 가른다. 그 함수가 SSH 거부를 먼저 장부에 세고(상한 안에서만 확인을 보냄)
          //   확인의 통함 · 거부도 장부에 넘긴다 — 아래에서 그 SSH 결과로 succeed · reject 를 다시 부르지 않는다. 다른 IP 의 거부(foreignFail)는 그 VM 의 확인 대상이 아니다.
          let chk = null;
          if (sshAuthFail && !gAcc && !sAcc && !foreignFail) {
            chk = await confirmSshRejection(acct, g, { vcId: vcenterId, vmId: it.vmId, moref, creds, client: c, authManager: managers?.authManager || null, toolsRunning: v.toolsStatus === 'RUNNING', msg: String(authFail || '게스트 계정 거부') });
            // 결과 칸(error)에도 확인 결과를 붙인다 — 확인이 받아들인 행이 '계정/비번' 실패로만 보이지 않게(16회차 Rb2 보고 · 낮음)
            // 17회차(반증 R16-M1): 확인을 보내지 못했으면(판정 대기 — 장부에 자리가 없음) 계정이 맞는지 모른다는 사실과 길을 붙인다(그 VM 의 비밀번호도 확인 — 계정은 맞다고 단정하지 않는다)
            const pendHow = chk.verdict === 'skipped' ? ` — ${sshHeldHowText(isWindows, { pending: true })}` : '';
            r = { ...r, error: `${r.error || 'SSH 인증 실패'} — ${chk.note}${pendHow}`, trace: (r.trace || seed).concat({ t: Date.now(), msg: `${chk.logonOk ? 'ℹ' : '✗'} SSH 거부 뒤 게스트 작업 확인 — ${chk.note}${pendHow}` }) };
          }
          const valOk = chk?.logonOk === true;
          const logonOk = gAcc || sAcc || valOk;
          // 장부 — 받아들였으면 통함(확인 후보는 게스트 작업으로 받아들인 VM 만 — 폴러 R14-L2 와 같다) · 아니고 계정 거부면 거부(확인을 거쳤으면 이미 셌다)
          if (chk) { if (!valOk) auth.vmAuthFailed += 1; }
          else if (gAcc || sAcc) acct.succeed(g, vcenterId, gen0, creds, gAcc ? { vcId: vcenterId, moref, creds, vmId: it.vmId } : null);
          else if (authFail) { auth.vmAuthFailed += 1; await acct.reject(g, vcenterId, String(authFail || '게스트 계정 거부'), it.vmId); }
          if (isCfg) {
            if (logonOk) { if (gpuAuthGuard.clearAuthStop(vmDev.id, { dev: vmDev })) r.authStopCleared = true; }
            else if (authFail && !foreignFail && (!chk || chk.record === 'vm')) gpuAuthGuard.markAuthStopped(vmDev.id, vmDev, String(authFail));
            // SSH 만 거부(게스트 작업은 받아들임 · 확인이 받아들임 · 확인을 보내지 않음) → SSH 전용 기록
            //   17회차(R16-M1 이음매 — R-b 보고): 폴러와 같은 쓰기 손잡이 하나(sshCollect markSshHeld) — 확인 통함(게스트가 받아들임 · 확인 통함)과 판정 대기(확인을 보내지 못함)를 사유 머리로 가른다.
            //   예전에는 표지 없이 써서 sshHeldKindOf 가 '판정 대기' 로 읽었다(확인 통함인데 화면이 '계정이 맞는지 모름').
            if (authFail && sshAuthFail && !foreignFail && (logonOk || chk?.record === 'ssh')) markSshHeld(gpuAuthGuard, sshDev, String(authFail), logonOk ? 'confirmed' : (chk?.held || 'pending'));
            if (sAcc) gpuAuthGuard.clearAuthStop(sshDev.id, { dev: sshDev });
          }
          if (sshWeak) r = { ...r, notEvidence: true, trace: (r.trace || []).concat({ t: Date.now(), msg: `ℹ ${SSH_NOT_EVIDENCE_TEXT}` }) };
          else if (foreignFail) r = { ...r, trace: (r.trace || []).concat({ t: Date.now(), msg: `ℹ ${SSH_FOREIGN_FAIL_TEXT}` }) };
          if (r.authFailed !== undefined) delete r.authFailed;
          results[i] = { vmId: it.vmId, ...r, ...(authFail && !logonOk ? { authFailed: true } : {}) };
        } finally {
          try { await acct.end(g, vcenterId); } catch (e2) { console.warn('[gpu-guest/test] 계정 상태 끝 처리 실패:', e2?.message || e2); }
        }
      } finally { release(); }
    });
    auth.cut = made.out.cut; auth.vcStopped = made.out.vcStopped;
  } catch (e) {
    return res.status(500).json({ error: `vCenter 로그인 실패: ${e.message}` });
  } finally { try { acct?.close(); } catch { /* */ } try { await c?.logout(); } catch { /* */ } }
  res.json({ results, auth });
});

// 빠른 단일 테스트(SSH) — VM 목록 로딩/ vCenter 없이 IP+계정만으로 nvidia-smi 1대 테스트.
// Body: { ip, username, password?, port?, revealCreds? }
adminRouter.post('/gpu-guest/test-ssh', adminOnly, rawIpFleetOnly, textFields('ip', 'username', 'password'), async (req, res) => {
  const b = req.body || {};
  const ip = String(b.ip || '').trim();
  const username = String(b.username || '').trim();
  if (!ip || !username) return res.status(400).json({ error: 'ip, username(계정)이 필요합니다.' });
  // v2.621(감사 SEC-02): 접속처는 **정규형 IPv4** 만 받고 SSRF 차단 대역(루프백·링크로컬·미지정)을 거른다. 수집기의 usableIp 는
  //   정규식 + 문자열 접두라 '000.0.0.0' 이 통과해 포탈 호스트 자신(루프백)의 서비스에 닿았다(재현). 비정규 표기는 접속 라이브러리가
  //   8진수로 읽을 수 있으므로(v2.589 strictIpv4Num 규약) 판정 전에 거부한다.
  if (typeof strictIpv4Num(ip) !== 'number') return res.status(400).json({ error: 'ip 는 정규형 IPv4 점표기(예: 10.0.0.5)여야 합니다 — 앞자리 0·축약 표기·호스트명은 받지 않습니다.' });
  {
    const block = ipBlockReason(ip);
    if (block) return res.status(400).json({ error: `대상 IP 가 차단되었습니다: ${block}` });
  }
  const s = loadGpuGuestSettings();
  const port = Number(b.port) || s.sshPort || 22;
  const creds = { username, password: String(b.password || ''), privateKey: b.privateKey || undefined };
  const seed = b.revealCreds ? [{ t: Date.now(), msg: `🔓 자격증명: id=${username} · pw=${maskPw(b.password)} · 포트=${port}` }] : [];
  try {
    const r = await testVmGuestSsh({ ipAddresses: [ip] }, creds, { timeoutMs: s.timeoutMs, port, trace: seed });
    res.json({ ip, port, ...r });
  } catch (e) {
    res.json({ ip, port, login: false, read: false, error: e.message, trace: seed.concat({ t: Date.now(), msg: `✗ 예외: ${e.message}` }) });
  }
});
}

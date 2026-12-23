// 수집기 CRUD/운영·데이터센터·VM 재구성 — admin.js(구 2,410줄) 분할(v2.285.0). 본문은 원본 그대로, 등록 순서는 admin.js 호출 순서가 보존한다.
import { config } from '../../config.js';
import { morefOf } from '../../vcenter/registry.js';   // v2.447: vcenterId 에 콜론이 있어도 안전한 moref 추출(감사 B1)
import { requirePerm, setLocalPassword } from '../../auth/auth.js';
import { isDemoGuest, isAdminDetailUser } from '../../auth/demoGuest.js';
import { inUserScope, inUserWriteScope, scopedVcenterIds } from '../../auth/scope.js';
import { store } from '../../store.js';
import { forceCollectorToken } from '../../agent/deploy.js';
import { listTargets, getTargetRaw, pickSshTarget } from '../../agent/deployRegistry.js';
import { logAudit, logAuditMany } from '../../audit.js';
import { auditChangeFields } from '../../auditChange.js';   // v3.111 A1 · A2 — 전 · 후 값
import { loadVcenterConfig } from '../../config.js';
import { getVmHardware, reconfigVm, tryLockVmReconfig, reconfigBusyBody } from '../../provision/reconfig.js';
import { onDemandErrorFields } from '../../vcenter/dsBrowse.js';   // v2.743(VC-03): 주문형 로그인 문이 막은 409 의 사유 필드
import { setCollectorDatacenterId } from '../../collector/registry.js'; // v2.972: 수집 서버 ↔ 법인 매칭(사용자 지정)
import { matchDatacenterId, resolvePickedDc } from '../../collector/datacenterMatch.js';
import { listCollectors, addCollector, updateCollector, removeCollector, loadCollectors, ssrfBlockReason, collectorInputIssue, identityIssue, registryLoadErrorSummary } from '../../collector/registry.js';
// 2026-10-09 검토 S-09(그룹 J): 평문 HTTP 는 승인된 예외만 — 판정은 transportPolicy, 이 파일은 관리자 문맥·감사·상태만 싣는다.
import { withDefaultScheme, urlTransport, transportSummary, allowlistSummary, rejectedHttpRegistrations, centralUrlTransport } from '../../collector/transportPolicy.js';
import { tlsListenerStatus } from '../../util/httpsServer.js';
import { wanTlsStatus } from '../../util/resilientFetch.js';
import { precheckTarget } from '../../sanswitch/precheck.js';
import { collectorsToCsv, sampleCsv as collectorsSampleCsv, parseCollectorsCsv, analyzeCollectorsImport } from '../../collector/csv.js';
import { clearCollectorServers } from '../../collector/remoteInventory.js';
import { datacenterDemoView, listDatacenters, getDatacenterAssign, addDatacenter, updateDatacenter, removeDatacenter, setVcenterDatacenterMany, getDatacenterOrder, saveDatacenterOrder, datacentersLoadError, getVcenterSiteAssign, setVcenterSiteMany, effectiveSiteOf, DEVICE_SITE_KINDS, deviceSiteKey, effectiveDeviceSiteOf, getDeviceSiteAssign, setDeviceSiteMany } from '../../datacenter/store.js';
import { listScanRanges, scanRangesLoadError } from '../../idrac/scanRanges.js';
import { listAll as listEdgeMoveDevices } from '../../edgemove/index.js';   // 결정 D4 2단계: 장비 목록(비밀 없는 줄) — 담당 엣지 이관과 같은 읽기 하나
import { listSites as rackListSites } from '../../rack/db.js';   // 결정 D4: 물리 데이터센터 = 랙 실장도 원장의 사이트(rack_site) 하나
import { allCollectorStatus, clearCollectorHosts, clearCollectorStatus } from '../../collector/state.js';
import { agentIdentitySummary } from '../../central/agentIdentity.js';
import { pullNow, EDGE_REASON_TEXT } from '../../collector/puller.js';
import { summarizeRegistryError } from '../../util/registryCore.js'; // v2.744(최종 검토 FB — RG2744-04)
import { safeLoadText } from '../../util/atomicWrite.js';
import { pushUpgradeToCollectors, mergeAutoPushStatus } from '../../collector/upgradePush.js';
import { resilientFetch } from '../../util/resilientFetch.js';
import { fetchNo503Retry } from '../../util/postNo503Retry.js'; // v2.744(회귀 검토 GC-R2): 엣지 export 받기 — 503 은 다시 묻지 않는다
import { withOutboundTag } from '../../util/outboundStats.js'; // v2.611 LEFT2611-08: 같은 주소 엣지를 기록에서 나눈다
// v2.605(감사 LEFT2605-01 형제): 엣지 응답은 상한까지만 읽는다 — 비밀번호 변경·오류 본문은 작고, export 는 인벤토리 전량이라 큰 상한.
import { readJsonCapped, EDGE_EXPORT_MAX_BYTES } from '../../util/readCapped.js';
import { codeOf503 } from '../../util/persistent503.js';
const EDGE_SMALL_MAX_BYTES = 256 * 1024;
import { resolveBundleBytes, lastBundleReject } from '../../upgrade/bundleSource.js';
import { upgradeManager } from '../../upgrade/manager.js';
import { adminOnly, ensureCollectorDatacenter, requireSettingsOwner, fullScopeOnlyWith, fullReadWriteScopeOnlyWith, remoteServersResolved, hostVcByTag } from './shared.js';
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400
import { isAdminReq } from '../../auth/addressMask.js';   // v3.65 NIC MAC 가림 판본
import { maskNicList } from '../../inventory/nicMacMask.js';
// v2.643: CSV·텍스트 가져오기/내보내기는 관리자 이상 + 'data.csv' 권한(super_admin 항상, admin 은 권한 설정에서 끌 수 있다).
const csvPerm = requirePerm('data.csv');
// v2.611 AUTHZ2611: 전 법인 등록부·동작은 전체 범위 계정만(v2.607 fleetWideOnly 의 형제 등록부).
const fleetOnly = fullScopeOnlyWith('수집 서버(엣지)·DataCenter 등록부는 전 법인에 걸친 설정이라 전체 범위(vCenter 제한 없는) 계정만 조회·변경할 수 있습니다.');


/**
 * v2.744(최종 검토 FB — RG2744-04): 엣지 export 오류 본문의 **사유 문구**(순수). 원문 조각을 싣지 않는다 — collector/puller.js exportFailError 와
 *   같은 규칙이다. 2.743 엣지는 등록부 손상 503 의 detail·error 에 JSON.parse 오류 원문(손상된 idrac.json 의 조각 — 평문 비밀번호 앞부분)을 실어
 *   보냈고, 이 연결 테스트가 그 error 를 reason·steps 에 그대로 실었다(주기 pull 쪽은 이미 요약했다 — 비대칭).
 *   · 알려진 거절 코드(reason)면 그 고정 문구 + 요약(summarizeRegistryError — registryError 코드가 오면 글자를 보지 않는다). error 는 읽지 않는다.
 *   · 그 밖(export 500 의 err.message 등)은 safeLoadText — 따옴표·제어 문자가 든 원문만 요약하고 사람 문장은 그대로 둔다.
 *   이 라우트는 관리자 + 전체 범위 전용이라 위치(줄·칸) 숫자는 남긴다(summary text).
 * @returns {string}  사유가 없으면 ''
 */
export function edgeExportErrorText(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return '';
  const code = typeof body.reason === 'string' && Object.hasOwn(EDGE_REASON_TEXT, body.reason) ? body.reason : null;
  if (code) {
    const rawDetail = typeof body.detail === 'string' ? body.detail.slice(0, 400) : '';
    const re = body.registryError && typeof body.registryError === 'object' && !Array.isArray(body.registryError) ? body.registryError : null;
    const why = (rawDetail || re) ? (summarizeRegistryError(re ? { ...re, reason: rawDetail } : { reason: rawDetail })?.text || '') : '';
    return `${EDGE_REASON_TEXT[code]}(${code})${why ? ` — ${why}` : ''}`;
  }
  const msg = (typeof body.error === 'string' && body.error) || (typeof body.reason === 'string' && body.reason) || '';
  return safeLoadText(msg, 300);
}

// ── VM 사양 변경(ReconfigVM) — vCPU/RAM/디스크 증설·추가, NIC 추가/삭제 (관리자) ──────────
// vmId 형식 '<vcId>:<moref>'. 스냅샷으로 VM 존재·vCenter 자격증명을 확인한 뒤 SOAP 실행.
export function resolveVmTarget(vmId) {
  const snap = store.get();
  const vm = (snap.vms || []).find((v) => v.id === vmId);
  if (!vm) return { error: 'VM을 찾을 수 없습니다(현재 스냅샷에 없음 — 해당 vCenter 연결이 끊겼거나 폴링 전일 수 있습니다).', code: 404 };
  if (snap.source === 'mock') return { error: '데모(mock) 모드에서는 사양 변경을 사용할 수 없습니다.', code: 400 };
  // v2.598 VC2598-06: id 를 첫 콜론에서 자르지 않는다 — vCenter id 에 콜론이 있으면(registry 가 허용) 엉뚱한 vCenter 를
  // 찾았다. 스냅샷 VM 의 vcenterId 로 자른다(morefOf).
  const vcId = String(vm.vcenterId || '');
  const moref = morefOf(vmId, vcId);
  const vc = (loadVcenterConfig().vcenters || []).find((v) => v.id === vcId);
  // vCenter가 이 포탈에 직접 등록돼 있지 않으면(위임/엣지 수집 vCenter) 자격증명이 없어 사양 변경 불가.
  if (!vc) return { error: `이 VM의 vCenter('${vcId}')가 이 포탈에 등록되어 있지 않아 사양 변경을 할 수 없습니다(위임/엣지 수집 vCenter). 해당 vCenter가 직접 등록된 포탈에서 변경하세요.`, code: 400 };
  return { vm, vc, moref, snap };
}

/**
 * VM 단건 라우트의 데이터 범위 가드(v2.389) — 형제 라우트(vms/:id/console, VM 복제,
 * Tools 업그레이드, 프로비저닝)와 동일한 2단계 규약을 적용한다.
 *
 *  1) 조회 범위 밖  → 404 (존재 은닉. 범위 밖 VM 의 실재 여부를 알려주지 않는다)
 *  2) 조회는 되지만 쓰기 범위 밖 → 403 (존재는 이미 보이므로 은닉 불필요)
 *
 * 배경: /vm/:id/reconfig 는 vCPU·메모리 증설과 디스크/NIC 추가·삭제를 실제로 수행하는
 * 상태변경인데 requirePerm('vm.reconfig') 만 걸려 있었다. vm.reconfig 는 권한 카탈로그에
 * 있어 operator/viewer 에게 위임할 수 있으므로(기본 매트릭스는 admin 전용), 위임한 배포에서는
 * 범위 제한 계정이 범위 밖 vCenter 의 VM 을 재구성할 수 있었다. GET /vm/:id/hardware 도
 * 같은 권한만 요구해 범위 밖 VM 의 하드웨어·네트워크·데이터스토어 구성이 노출됐다.
 *
 * @param {boolean} write true 면 쓰기 범위까지 검사(POST reconfig), false 면 조회 범위만(GET).
 * @returns {null | { code, error }} null = 통과.
 */
function vmScopeDenied(req, vm, write) {
  const snap = store.get();
  if (!inUserScope(req.user, snap, vm.vcenterId)) {
    return { code: 404, error: 'VM 을 찾을 수 없습니다.' };
  }
  if (write && !inUserWriteScope(req.user, snap, vm.vcenterId)) {
    return { code: 403, error: '조회 전용 범위 — 이 vCenter 의 VM 사양을 변경할 수 없습니다.' };
  }
  return null;
}

/** 관리자 문맥(S-09) — 이 문맥만 본문의 평문 HTTP 예외(allowInsecureHttp + insecureHttpReason)를 쓸 수 있다. */
const adminTransport = (req) => ({ source: 'admin', actor: req.user?.username || '' });
/** 감사 문구 — 이번 저장이 평문 HTTP 예외를 새로 남겼으면(사유 포함) 적는다. 사유는 비밀이 아니다. */
function httpExceptionAudit(collector, sinceMs) {
  const ex = collector?.insecureHttp;
  if (!ex || ex.source !== 'admin' || !(Number(ex.at) >= sinceMs)) return '';
  return ` · 평문 HTTP 예외 승인(사유=${String(ex.reason || '').slice(0, 200)})`;
}
/** 화면용 전송 상태 — 이 포탈의 리스너·사설 CA·허용 목록·거부 기록·(엣지면) CENTRAL_URL. 파일 경로는 admin 전체 범위 라우트라 싣는다. */
function transportView(list) {
  const known = new Set(list.flatMap((c) => [String(c.id || '').toLowerCase(), String(c.name || '').toLowerCase()]));
  const l = tlsListenerStatus();
  return {
    summary: transportSummary(list),
    allowlist: allowlistSummary(),
    rejected: rejectedHttpRegistrations().filter((r) => !known.has(String(r.name || '').toLowerCase())),
    listener: { tls: l.tls, tlsPort: l.tlsPort, httpPort: l.httpPort, httpAlso: l.httpAlso, listening: l.listening,
      cert: l.cert ? { subject: l.cert.subject, notAfter: l.cert.notAfter, daysLeft: l.cert.daysLeft, selfSigned: l.cert.selfSigned, san: l.cert.san } : null,
      warnings: l.warnings, reload: l.reload },
    wanTls: wanTlsStatus(),
    centralUrl: centralUrlTransport(config.agent?.centralUrl),
  };
}

/**
 * v2.972: 수집 서버 → { id(법인 id · ''), via: 'manual'|'name'|'', stale?: true }(순수). 순서는 analysisServers.collectorToDatacenterMap 과 같다:
 * 사용자 매칭(datacenterId — 지금 목록에 있을 때만) → 이름 맞춤(datacenter 라벨 · id · 이름 ↔ DataCenter id · 이름).
 */
export function collectorDcMatch(collectors, datacenters, { assign = null, serversOf = null, tagVc = null, vcName = null } = {}) {
  const out = {};
  for (const c of collectors || []) {
    if (!c || c.id == null) continue;
    const picked = String(c.datacenterId || '').trim();
    const hit = resolvePickedDc(picked, datacenters || []);   // P5 · 반증 D2: 정확 일치 → 대소문자 무시(하나의 규칙)
    let r;
    if (hit) r = { id: hit, via: 'manual' };
    else {
      const m = matchDatacenterId([c.datacenter, c.id, c.name], datacenters || []);
      r = { id: m || '', via: m ? 'name' : '', ...(picked ? { stale: true, picked } : {}) };   // picked: 지워진 법인 id — 화면이 그 값을 선택지로 보여 줘야 '자동' 으로 해제할 수 있다(반증 F6)
    }
    const conflicts = dcConflictsOf(c, { assign, serversOf, tagVc, vcName, datacenters });
    out[c.id] = conflicts.length ? { ...r, conflicts } : r;
  }
  return out;
}

/**
 * v2.986(사용자 결정 2026-11-12 '불일치가 생기면 사용자가 매칭을 선택' · 방식 '버튼으로 한쪽에 맞추기'): **서버 한 대 단위**로 판정한다(반증 D1 · D2 — 처음 판은
 * 수집 서버 수준 매칭과 비교해 거짓 경보를 냈고, 그 버튼이 오히려 화면을 갈랐다).
 *   A = 서버 분석이 그 서버에 쓰는 법인(analysisServers.remoteServersResolved 의 datacenterId — 사용자 매칭 > 엣지 태그 > 이름 맞춤).
 *   B = 전력 분석 · 통합 인벤토리가 쓰는 vCenter 할당 법인 — 그 서버의 vCenter 는 전력 분석과 같은 순서: 수집 서버 등록부 vcenterId(전력 샘플 · collector/puller.js) →
 *       서버의 vcenterId → 서비스태그로 찾은 ESXi 호스트의 vCenter(mappedVcenterId · hostVcByTag — 반증 D2).
 *   A · B 가 모두 있고 다르면 불일치. (vCenter, A, B) 로 묶어 대수를 센다(8묶음 상한). 판정 규칙은 바꾸지 않는다 — 원천을 사용자가 한쪽으로 맞춘다:
 *   '수집 서버를 B 로 매칭' 이면 사용자 매칭이 엣지 태그 · 이름 맞춤보다 먼저라 모든 서버가 B, 'vCenter 를 A 에 할당' 이면 B 가 A 가 된다.
 * @returns {Array<{vcenterId:string, vcenterName:string, datacenterId:string, datacenterName:string, serverDatacenterId:string, serverDatacenterName:string, servers:number}>}
 */
export function dcConflictsOf(c, { assign, serversOf, tagVc, vcName, datacenters } = {}) {
  if (!c || !assign || typeof assign !== 'object' || typeof serversOf !== 'function') return [];
  const lowAssign = new Map(Object.entries(assign).map(([k, v]) => [String(k), String(v || '')]));
  const nameOf = (id) => String((datacenters || []).find((d) => String(d.id) === String(id))?.name || id);
  const own = String(c.vcenterId || '').trim();
  const groups = new Map();
  for (const s of serversOf(String(c.id)) || []) {
    const a = String(s?.datacenterId || '').trim();
    if (!a) continue;
    const tag = String(s?.serviceTag || s?.inv?.system?.serviceTag || '').trim().toLowerCase();
    const vc = own || String(s?.vcenterId || '').trim() || (tag && typeof tagVc === 'function' ? String(tagVc(tag) || '') : '');
    if (!vc) continue;
    const b = lowAssign.get(vc) || '';
    if (!b || b.toLowerCase() === a.toLowerCase()) continue;
    const k = `${vc}\u0000${a}\u0000${b}`;
    const g = groups.get(k) || { vcenterId: vc, vcenterName: (typeof vcName === 'function' && vcName(vc)) || vc, datacenterId: b, datacenterName: nameOf(b), serverDatacenterId: a, serverDatacenterName: nameOf(a), servers: 0 };
    g.servers += 1; groups.set(k, g);
  }
  return [...groups.values()].sort((x, y) => y.servers - x.servers || x.vcenterId.localeCompare(y.vcenterId)).slice(0, 8);
}

export function dcMatchContext() {
  let assign = {}; try { assign = getDatacenterAssign() || {}; } catch { assign = {}; }
  const vcNames = new Map(((store.get()?.vcenters) || []).map((v) => [String(v.id), String(v.name || v.id)]));
  const byCollector = new Map();
  try {
    for (const s of remoteServersResolved()) {
      const cid = String(s?.collectorId || ''); if (!cid) continue;
      if (!byCollector.has(cid)) byCollector.set(cid, []);
      byCollector.get(cid).push(s);
    }
  } catch { /* 원격 목록을 못 읽으면 불일치를 말하지 않는다(지어내지 않는다) */ }
  let tags = new Map(); try { tags = hostVcByTag(); } catch { tags = new Map(); }
  return { assign, serversOf: (cid) => byCollector.get(cid) || [], tagVc: (t) => tags.get(t) || '', vcName: (id) => vcNames.get(String(id)) || '' };
}

export function registerCollectorsDc(adminRouter) {

// ---- Distributed collection: remote collector agents ----------------------

// List registered collectors (tokens redacted) + live pull status.
adminRouter.get('/collectors', adminOnly, fleetOnly, (_req, res) => {
  const collectors = listCollectors();
  // v2.972: 수집 서버마다 지금 쓰이는 법인(DataCenter)과 그 근거 — 사용자 매칭(manual) · 이름 맞춤(name) · 없음('') + 매칭한 법인이 지워졌는지(stale).
  //   판정은 insights/analysisServers.js collectorToDatacenterMap 과 같은 순서다(테스트가 대조). 화면은 이 값으로만 '자동(→ X)' 을 그린다.
  let dcMatch = {};
  try { dcMatch = collectorDcMatch(collectors, listDatacenters() || [], dcMatchContext()); } catch { dcMatch = {}; }   // v2.986: + 불일치(conflicts)
  // v2.771(점검 R6-F4-2): 등록부를 읽지 못했으면 빈 목록이 '등록 없음' 으로 보이지 않게 사유 요약(원문 없음)을 함께 싣는다.
  // v2.775: 마지막 자동 적용의 수집 서버 push 결과(재시작 전에 파일로 남긴 것)를 상태에 합치고, 요약(autoPush)을 함께 싣는다 — 화면이 '왜 자동 업그레이드가 안 됐는지' 를 말한다.
  const lr = upgradeManager.lastResult;
  const cp = lr?.collectorPush;
  // 87회차 ⓒ(86회차 남긴 것 — 권장안): '이미 최신'(엣지가 /dl 로 먼저 올라감 — 실패가 아니다 · v2.859) · '설치 대기'(ok 이지만 아직 설치 전 · 51회차 #3) 수를 따로 싣는다 —
  //   예전 한 줄은 ok 만 세어 이미 최신 엣지를 '실패' 로 셌다(화면 'n/m 성공 — 실패한 서버는…'). 항목은 64개까지라(summarizeCollectorPush) 그 안에서 센다.
  const cpItems = Array.isArray(cp?.items) ? cp.items : [];
  const upToDate = cpItems.filter((i) => i && i.ok !== true && i.upToDate === true).length;
  const deferred = cpItems.filter((i) => i && i.ok === true && i.deferred === true).length;
  const autoPush = cp && Number.isFinite(Number(lr.at)) ? { at: lr.at, version: lr.version || null, total: cp.total ?? 0, ok: cp.ok ?? 0, ...(upToDate ? { upToDate } : {}), ...(deferred ? { deferred } : {}), ...(cp.skipped ? { skipped: cp.skipped } : {}) } : null;
  // v2.865 C: 엣지 자동 업그레이드 동기화 상태(켜짐·다음·마지막·뒤처진 엣지) — 수집 서버 화면이 한 줄로 말하고 '구버전 엣지 밀어 넣기' 버튼을 연다.
  res.json({ collectors, dcMatch, loadError: registryLoadErrorSummary(), status: mergeAutoPushStatus(allCollectorStatus(), lr), autoPush, identity: agentIdentitySummary(), transport: transportView(collectors), edgeSync: upgradeManager.edgeSync.status() });
});

adminRouter.post('/collectors', adminOnly, fleetOnly, (req, res) => {
  // 관리자 UI 등록 = 수동 고정(managed) — 엣지 자기등록이 URL/토큰을 덮어쓰지 못하게.
  const t0 = Date.now();
  const result = addCollector(req.body || {}, { managed: true, transport: adminTransport(req) });
  if (result.ok) { ensureCollectorDatacenter(result.collector); pullNow().catch(() => {}); logAudit({ user: req.user?.username, action: '수집 서버 등록', target: result.collector?.id || '', detail: `url=${result.collector?.url || ''} vcenterId=${result.collector?.vcenterId || ''}${httpExceptionAudit(result.collector, t0)}`, ip: req.ip || '' }); }
  res.status(result.ok ? 201 : (result.status || 400)).json(result);   // 97회차 F3: 등록부 읽기 오류는 409
});

adminRouter.put('/collectors/:id', adminOnly, fleetOnly, (req, res) => {
  // 관리자 UI 수정 = 수동 고정(managed) — 저장한 URL/토큰이 자기등록으로 원복되던 버그 방지.
  const t0 = Date.now();
  const result = updateCollector(req.params.id, req.body || {}, { managed: true, transport: adminTransport(req) });
  if (result.ok) {
    ensureCollectorDatacenter(result.collector);
    // 비활성화 시 그 수집기의 원격 데이터도 즉시 걷어낸다 — 풀러는 disabled를 건너뛰므로
    // 남겨두면 서버 분석/전력 화면에 유령 서버가 재시작 전까지 계속 표시된다.
    if (result.collector?.enabled === false) { clearCollectorHosts(req.params.id); clearCollectorServers(req.params.id); }
    pullNow().catch(() => {});
    logAudit({ user: req.user?.username, action: '수집 서버 수정', target: req.params.id, detail: `url=${result.collector?.url || ''} vcenterId=${result.collector?.vcenterId || ''}${httpExceptionAudit(result.collector, t0)}`, ip: req.ip || '' });
  }
  res.status(result.ok ? 200 : (result.status || 400)).json(result);   // 97회차 F3: 등록부 읽기 오류는 409
});

// v2.972(사용자 요청 '수집 서버 agent 와 datacenter id 를 사용자가 매칭하는 기능'): 이 수집 서버(Agent)가 수집한 서버의 법인(DataCenter).
// body: { datacenterId } — '' = 매칭 해제(이름 맞춤으로). 수동 고정(managed)을 바꾸지 않는다(엣지 자기등록의 URL · 토큰 갱신을 막지 않게) · 이 값을 쓰는 길은 여기 하나다 —
// 엣지 자기등록 · 관리자 폼 · CSV 가져오기는 이 값을 덮지 않는다(registry.js normalize 가 이어받는다). 없는 법인은 400 · 등록부를 못 읽으면 503.
// 반증 F4: 전 법인 판정을 바꾸는 쓰기라 조회 ∧ 쓰기 모두 전체 범위(fullReadWriteScopeOnlyWith — v2.904 규칙). F5: datacenterId 는 문자열만('' = 해제) — 없거나 다른 형이면 400.
adminRouter.put('/collectors/:id/datacenter', adminOnly, fullReadWriteScopeOnlyWith('수집 서버의 법인 매칭은 전 법인 판정을 바꾸므로 조회 · 쓰기 모두 전체 범위(vCenter 제한 없는) 관리자만 바꿀 수 있습니다.'), (req, res) => {
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
  if (!b || typeof b.datacenterId !== 'string') return res.status(400).json({ ok: false, reason: 'datacenterId(문자열 — 해제는 빈 문자열)가 필요합니다.' });
  const dc = b.datacenterId;
  let valid = new Set();
  try { valid = new Set((listDatacenters() || []).map((d) => String(d.id))); } catch { valid = new Set(); }
  if (dc.trim() && !valid.size) return res.status(503).json({ ok: false, code: 'datacentersUnreadable', reason: '법인(DataCenter) 목록이 비어 있거나 읽지 못했습니다 — 설정 › DataCenter(법인)를 먼저 확인하세요.' });
  const r = setCollectorDatacenterId(req.params.id, dc, valid);
  if (!r.ok) return res.status(r.status || 400).json({ ok: false, reason: r.reason, ...(r.code ? { [r.code]: true } : {}), ...codeOf503(r) });
  if (r.changed) {
    logAudit({ user: req.user?.username, action: '수집 서버 법인 매칭', target: req.params.id, detail: r.collector?.datacenterId ? `→ ${r.collector.datacenterId}` : '해제(이름 맞춤)', ip: req.ip || '' });
    pullNow().catch(() => {});   // 다음 화면에서 원격 서버 법인이 바로 바뀌게(원격 목록의 datacenterId 해석은 읽을 때 하지만, 상태를 새로 받아 둔다)
  }
  let dcMatch = {};
  try { dcMatch = collectorDcMatch([r.collector], listDatacenters() || [], dcMatchContext()); } catch { dcMatch = {}; }
  res.json({ ok: true, changed: r.changed, collector: r.collector, match: dcMatch[r.collector.id] || null });
});

adminRouter.delete('/collectors/:id', adminOnly, fleetOnly, (req, res) => {
  const result = removeCollector(req.params.id);
  if (result.ok) {
    clearCollectorHosts(req.params.id);   // 원격 전력 병합 상태 제거
    clearCollectorServers(req.params.id); // 서버 분석용 원격 인벤토리 제거(유령 서버 방지)
    clearCollectorStatus(req.params.id);  // v2.583 #31: 수집 상태도(원격 호스트 0개인 수집기는 정리 루프가 못 만난다)
    logAudit({ user: req.user?.username, action: '수집 서버 삭제', target: req.params.id, ip: req.ip || '' });
  }
  res.status(result.ok ? 200 : (result.status || 404)).json(result);   // 97회차 F3: 등록부 읽기 오류는 409
});

/* ── 수집 서버 CSV 일괄 관리(v2.338, 사용자 요구) — 내보내기·샘플·가져오기. ───────────────
 * 스토리지 장비 CSV(v2.313·2.317)와 동일 골격: 기본 export 는 토큰 제외, ?tokens=1 은
 * requireSettingsOwner 게이트(자격증명 덤프 — 백업 라우트와 같은 규칙) + 감사로그.
 * 가져오기는 dryRun(문법·중복·SSRF 검증, 저장 없음) → 커밋 2단계이고, 기존 id 와 겹치는
 * 행(덮어쓰기)은 body.overwrite=true 를 명시해야만 적용된다(사용자 요구 'overwrite 여부 확인').
 */

// 현재 등록 수집 서버를 CSV 로 내보내기. 기본은 토큰 제외(listCollectors redact 계약).
adminRouter.get('/collectors/export.csv', csvPerm, adminOnly, fleetOnly, (req, res) => {
  const withTok = String(req.query.tokens || '') === '1';
  const send = () => {
    const list = loadCollectors();
    const csv = collectorsToCsv(list, { includeTokens: withTok });
    logAudit({ user: req.user?.username, action: withTok ? '수집 서버 CSV 내보내기(토큰 포함)' : '수집 서버 CSV 내보내기', detail: `${list.length}대`, ip: req.ip || '' });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="collectors${withTok ? '-with-tokens' : ''}.csv"`);
    res.send(csv);
  };
  if (withTok) return requireSettingsOwner(req, res, send);
  send();
});

/** 샘플 CSV 템플릿 다운로드 — 헤더 + 컬럼 설명 주석 + 예시 2행. */
adminRouter.get('/collectors/sample.csv', csvPerm, adminOnly, (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="collectors-sample.csv"');
  res.send(collectorsSampleCsv());
});

/**
 * CSV 일괄 가져오기 — body { csv, dryRun?, overwrite? }.
 *  - dryRun=true: 저장하지 않고 행별 판정(add/overwrite/error + 사유)만 반환. 검증 규칙은
 *    실제 저장과 동일(registry.collectorInputIssue — normalize 단일 소스, SSRF/URL 포함).
 *  - 커밋: add 행은 등록, overwrite 행은 **overwrite=true 일 때만** 갱신(아니면 skipped 로
 *    보고 — 기존 URL/토큰/매핑을 실수로 갈아엎는 사고 방지). 행별 성공/실패 정직 반환.
 *  - 가져온 항목은 관리자 수동 등록과 동일하게 managed=true(자기등록이 못 덮어씀).
 */
adminRouter.post('/collectors/import', csvPerm, adminOnly, fleetOnly, textFields('csv'), (req, res) => {
  const { rows, error } = parseCollectorsCsv(String(req.body?.csv || ''));
  if (error) return res.status(400).json({ ok: false, reason: error });
  if (!rows.length) return res.status(400).json({ ok: false, reason: '가져올 데이터 행이 없습니다.' });

  // 대소문자 무시 id 조회 → 기존 항목의 실제 id(registry dedupe 규칙과 동일 키).
  const loaded = loadCollectors();
  const existing = new Map(loaded.map((c) => [String(c.id).toLowerCase(), c.id]));
  const existingId = (id) => existing.get(String(id).toLowerCase());
  const existingEntry = new Map(loaded.map((c) => [String(c.id).toLowerCase(), c]));
  // S-09: 가져오기 전체에 대한 평문 HTTP 예외(관리자 명시 + 사유) — 드라이런과 실행이 같은 값으로 판정한다.
  //   덮어쓰기 행은 기존 항목을 넘긴다(URL 이 그대로면 '기존 항목' 규칙으로 통과 — 예전엔 기존 항목 없이 검증했다).
  const httpEx = req.body?.allowInsecureHttp === true ? { allowInsecureHttp: true, insecureHttpReason: String(req.body?.insecureHttpReason ?? '') } : {};
  const ctx = adminTransport(req);
  const validate = (input) => collectorInputIssue({ ...input, ...httpEx }, existingEntry.get(String(input.id).toLowerCase()) || null, ctx);
  const t0 = Date.now();

  const { report, summary } = analyzeCollectorsImport(rows, { existingId, validate });
  // 평문 HTTP 주소 행 수(화면이 '예외 승인' 칸을 보일지 정한다).
  const insecureRows = report.filter((r) => urlTransport(withDefaultScheme(r.url)).insecure).length;
  if (req.body?.dryRun) {
    return res.json({ ok: true, dryRun: true, report, summary, total: rows.length, insecureRows });
  }

  const allowOverwrite = req.body?.overwrite === true;
  let added = 0, overwritten = 0, httpApproved = 0; const failed = []; const skipped = [];
  const verdictByLine = new Map(report.map((r) => [r.line, r])); // O(rows²) find → O(rows) (v2.342 성능)
  for (const row of rows) {
    const verdict = verdictByLine.get(row._line);
    if (verdict?.action === 'error') { failed.push({ line: verdict.line, id: verdict.id, reason: verdict.reason }); continue; }
    const input = { id: row.id, name: row.name, url: row.url, datacenter: row.datacenter,
      vcenterId: row.vcenterId, enabled: row.enabled, ...httpEx };
    if (row._hasToken) input.token = row.token; // 비우면 기존 유지(normalize 규칙)
    const curId = existingId(row.id);
    if (curId) {
      if (!allowOverwrite) { skipped.push({ line: row._line, id: row.id, reason: '기존 항목 — 덮어쓰기 미허용(overwrite 확인 필요)' }); continue; }
      const r = updateCollector(curId, input, { managed: true, transport: ctx });
      if (r.ok) {
        overwritten++; ensureCollectorDatacenter(r.collector);
        if (httpExceptionAudit(r.collector, t0)) httpApproved++;
        // v2.583 #31: PUT 라우트와 같게 — CSV 로 비활성화해도 원격 데이터를 즉시 걷어낸다(유령 서버 방지).
        if (r.collector?.enabled === false) { clearCollectorHosts(curId); clearCollectorServers(curId); }
      }
      else failed.push({ line: row._line, id: row.id, reason: r.reason });
    } else {
      const r = addCollector(input, { managed: true, transport: ctx });
      if (r.ok) { added++; ensureCollectorDatacenter(r.collector); existing.set(row.id.toLowerCase(), row.id); if (httpExceptionAudit(r.collector, t0)) httpApproved++; }
      else failed.push({ line: row._line, id: row.id, reason: r.reason });
    }
  }
  if (added || overwritten) pullNow().catch(() => {});
  logAudit({ user: req.user?.username, action: '수집 서버 CSV 가져오기', detail: `추가 ${added}·덮어쓰기 ${overwritten}·건너뜀 ${skipped.length}·실패 ${failed.length}${httpApproved ? ` · 평문 HTTP 예외 승인 ${httpApproved}건(사유=${String(httpEx.insecureHttpReason || '').slice(0, 200)})` : ''}`, ip: req.ip || '' });
  res.json({ ok: true, added, overwritten, skipped, failed, total: rows.length, httpApproved });
});

// 엣지 포탈 로컬 계정 비밀번호 일괄 변경 — 기본(admin) 비번을 중앙에서 한 번에 교체.
// Body: { username?='admin', password, ids?: string[](미지정=활성 전체), includeCentral?: boolean }
// 엣지의 /api/collector/set-password(COLLECTOR_TOKEN 가드)로 병렬 푸시. 비밀번호는 어디에도 로깅하지 않는다.
// ⚠ requireSettingsOwner(6차 재감사): username 이 요청 본문으로 완전히 제어되고, 서버가 저장된
// 엣지 토큰을 대신 붙여 푸시하므로 호출자는 COLLECTOR_TOKEN 을 몰라도 된다. 즉 이 라우트는
// '전 엣지의 임의 계정 비밀번호를 심는 권능'이다 — /admin/edge-users* 를 소유자 전용으로 올린
// 것과 정확히 같은 논리인데 그 승격에서 누락됐다. 엣지측에도 방어를 넣었지만(collector.js —
// 보호 계정 거부) 중앙에서도 막아 다층으로 둔다.
adminRouter.post('/collectors/set-password', adminOnly, fleetOnly, requireSettingsOwner, textFields('username', 'password'), async (req, res) => {
  const username = String(req.body?.username || 'admin').trim();
  const password = String(req.body?.password || '');
  if (password.length < 8) return res.status(400).json({ ok: false, reason: '비밀번호는 8자 이상이어야 합니다.' });
  if (password.length > 128) return res.status(400).json({ ok: false, reason: '비밀번호는 128자 이하여야 합니다.' });
  const idFilter = Array.isArray(req.body?.ids) && req.body.ids.length ? new Set(req.body.ids.map(String)) : null;
  const targets = loadCollectors().filter((c) => c.enabled !== false && c.url && (!idFilter || idFilter.has(String(c.id))));

  const results = await Promise.all(targets.map(async (c) => {
    if (!c.token) return { id: c.id, name: c.name || c.id, ok: false, reason: '이 수집 서버에 저장된 토큰이 없습니다(수정에서 토큰 입력).' };
    try {
      const r = await withOutboundTag(c.id, () => resilientFetch(`${String(c.url).replace(/\/+$/, '')}/api/collector/set-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Collector-Token': c.token },
        body: JSON.stringify({ username, password }),
        timeoutMs: 15_000, retries: 1,
      }));
      const body = await readJsonCapped(r, EDGE_SMALL_MAX_BYTES, '엣지 응답').then((j) => (j && typeof j === 'object' && !Array.isArray(j) ? j : {})).catch(() => ({}));
      if (r.status === 404) return { id: c.id, name: c.name || c.id, ok: false, reason: '엣지가 이 기능을 지원하지 않습니다(v2.107 미만 — 먼저 업그레이드하세요).' };
      if (r.status === 403) return { id: c.id, name: c.name || c.id, ok: false, reason: '토큰 불일치(엣지 COLLECTOR_TOKEN 확인).' };
      return { id: c.id, name: c.name || c.id, ok: r.ok && body.ok !== false, reason: body.reason || (r.ok ? null : `HTTP ${r.status}`), edgeVersion: body.version || null, totpEnabled: body.totpEnabled || false };
    } catch (e) {
      return { id: c.id, name: c.name || c.id, ok: false, reason: `연결 실패: ${e.message}` };
    }
  }));

  // 옵션: 중앙 포탈 자신의 동일 계정도 함께 변경(엣지/중앙 비번 통일용).
  let central = null;
  if (req.body?.includeCentral === true) {
    // actor 전달: 관리자 세션 경로이므로 보호 계정(수퍼관리자·설정소유자) 대리 변경 경계를 적용한다
    // (auth.js credentialGuardDenied — 일괄 변경으로 그 경계를 우회하지 못하게).
    const r = setLocalPassword(username, password, { actor: req.user?.username, actorUser: req.user || null });
    central = { ok: r.ok, reason: r.reason || null };
  }

  const okN = results.filter((r) => r.ok).length;
  logAudit({ user: req.user?.username, action: '엣지 비밀번호 일괄 변경', target: username, detail: `성공 ${okN}/${results.length}${central ? ` · 중앙 ${central.ok ? '변경' : '실패'}` : ''}`, ip: req.ip || '' });
  res.json({ ok: true, username, total: results.length, succeeded: okN, results, central });
});

// ── DataCenter(법인) — vCenter의 상위 개념. 설정에서 종류 정의 + vCenter 할당 (관리자) ────────
/**
 * v2.632 AX3-05: 범위 관리자에게는 **허용 vCenter 의 할당**과 그 할당이 가리키는 DataCenter 만 준다(형제 GET
 * /vcenters·/vcenter-order 는 v2.607/v2.611 에 범위로 거른다). 전부 403 으로 막지 않는 이유: 이 목록은 서버 분석·
 * DS 사용량 등 조회 화면의 법인 이름 풀이에 쓰인다 — 범위 안 것은 보여야 한다. 뺀 개수는 밝힌다.
 * @returns {null | {datacenters:object[], assign:object, omittedOutOfScope:number}}
 */
function scopedDatacenterView(req) {
  const allowed = scopedVcenterIds(req.user, store.get());
  if (!allowed) return null;
  const allAssign = getDatacenterAssign() || {};
  const assign = Object.create(null);   // 저장소와 같은 프로토타입 없는 사전 — 보통 객체면 '__proto__' 할당이 조용히 빠져 '범위 밖' 으로 셌다(25회차)
  for (const [vc, dc] of Object.entries(allAssign)) if (allowed.has(String(vc))) assign[vc] = dc;
  const used = new Set(Object.values(assign).map(String));
  const all = listDatacenters();
  const datacenters = all.filter((d) => used.has(String(d.id)));
  return { datacenters, assign, omittedOutOfScope: (all.length - datacenters.length) + (Object.keys(allAssign).length - Object.keys(assign).length) };
}

/**
 * 보안 잔여 11-27 G7 반증 6회차(재현 — 데모 계정이 사람이 등록한 법인의 메모 원문(메일 · 주소)을 받았다): 이 라우트는 관리자 전용(operator 판본 없음)이라
 *   데모 판본은 메모(note)를 비운다 — 칸은 남기고(화면 모양 유지) 뺀 수를 밝힌다. 데모 법인(mock/demo/pdu.js)의 메모도 비운다 — 데모 법인 id 에는 mock- 접두가 없어
 *   법인 단위로 가를 판정이 없다(메모는 데모 안내 문구뿐).
 * G7 반증 7회차(S-3 — 재현): ① **허용 목록**(id · name · region · note) — 예전 판(`{ ...d, note: '' }`)은 등록부 파일에 손으로 넣은 다른 칸도 실었다.
 *   ② 지역(region)은 관리자가 적는 글자(64자)라 메모와 같은 성격이다 — 데모 계정에는 **인벤토리의 vCenter 지역 값과 같은 것만**(operator 도 /vcenters 의 사이트 지역으로 받는 값 —
 *   데모 법인은 vCenter 지역을 그대로 쓴다) 싣고, 다른 글자는 비워 뺀 수(regions)를 밝힌다. 순서 라우트(datacenter-order)도 같은 판정.
 *   재반증 7회차 nit(N-A — 한계): operator 와 같은 것은 지역 '값' 뿐이다 — '이 법인 ↔ 이 지역' 연결(할당 vCenter 가 없는 사람 법인의 지역)은 operator 판본에 없다.
 *   새는 것은 작은 어휘(사이트 지역 몇 개) 중 하나라 수용한다. 범위 계정은 범위 안 사이트의 지역만 근거로 쓴다(시험 DemoLeaks6 T-2).
 */
function knownSiteRegions(req) {
  const known = new Set();
  try {
    const snap = store.get();
    const allowed = scopedVcenterIds(req.user, snap);   // /vcenters 와 같은 범위 — 범위 밖 사이트의 지역은 근거가 아니다
    for (const s of snap?.rollups?.sites || []) if (!allowed || allowed.has(s?.id)) for (const r of [s?.location?.region, s?.region]) if (typeof r === 'string' && r) known.add(r);
  } catch { /* 빈 집합 — 지역을 모두 비운다(안전한 쪽) */ }
  return known;
}
const demoDatacenterView = (req, list) => datacenterDemoView(list, knownSiteRegions(req));

adminRouter.get('/datacenters', adminOnly, (req, res) => {
  const scoped = scopedDatacenterView(req);
  const demo = isDemoGuest(req.user);
  // 범위 계정의 GET 이 전역 등록부(파일)를 바꾸지 않게 한다 — 백필은 전체 범위 계정 GET 에서만(AX3-05).
  if (scoped) return res.json({ ...scoped, ...(demo ? demoDatacenterView(req, scoped.datacenters) : {}), scoped: true });
  // 백필: 등록된 수집 서버의 데이터센터를 DataCenter 목록에 없으면 자동 생성(이미 등록된 OC1 같은
  // 수집기도 재등록 없이 '스캔 대역 추가' 등에서 바로 보이게 한다). idempotent.
  //   G7 반증 6회차 nit E: 데모 계정의 조회는 전역 등록부를 쓰지 않는다(범위 계정과 같은 까닭 — 조회가 쓰기를 일으키지 않게). 백필은 사람 관리자 조회 · 수집 서버 등록 때 돈다.
  if (!demo) { try { for (const c of loadCollectors()) ensureCollectorDatacenter(c); } catch { /* best effort */ } }
  // 결정(56~75 남긴 것) 73 ①: 등록부를 못 읽었으면 표지(사유 요약) — 그동안 법인 추가 · 할당 · 순서 저장은 409(백필도 건너뜀).
  const le = datacentersLoadError();
  const list = listDatacenters();
  res.json({ ...(demo ? demoDatacenterView(req, list) : { datacenters: list }), assign: getDatacenterAssign(), ...(le ? { loadError: le } : {}) });
});
adminRouter.post('/datacenters', adminOnly, fleetOnly, textFields('id', 'name', 'region', 'note'), (req, res) => {   // 165회차: 옆 칸 region · note 도 같은 norm()(String) 을 지난다 — 500 이었다
  const r = addDatacenter(req.body || {});
  if (r.ok) logAudit({ user: req.user?.username, action: 'DataCenter 등록', target: r.datacenter?.id || '', detail: r.datacenter?.name || '', ip: req.ip || '', ...(r.datacenter ? auditChangeFields(null, r.datacenter) : {}) });
  res.status(r.ok ? 201 : r.code === 'settings-unreadable' ? 409 : 400).json(r);   // 73 ①: 파일을 못 읽은 동안은 409
});
// '/datacenters/assign'을 '/:id'보다 먼저 둬야 라우트 충돌이 없다.
// v2.986(반증 D4): vCenter → 법인 할당은 전 법인 판정을 바꾸는 쓰기 — 조회 ∧ 쓰기 모두 전체 범위(수집 서버 매칭 PUT 과 같은 게이트 · v2.904 규칙).
//   예전 fleetOnly 는 조회 범위만 봐서 writeVcenters 로 쓰기만 줄인 관리자가 쓰기 범위 밖 vCenter 의 법인을 바꿀 수 있었다.
adminRouter.put('/datacenters/assign', adminOnly, fullReadWriteScopeOnlyWith('vCenter 의 법인 할당은 전 법인 판정을 바꾸므로 조회 · 쓰기 모두 전체 범위(vCenter 제한 없는) 관리자만 바꿀 수 있습니다.'), (req, res) => {
  const entries = Array.isArray(req.body?.entries) ? req.body.entries.slice(0, 5000) : [];
  if (!entries.length) return res.status(400).json({ ok: false, reason: 'entries가 비었습니다.' });
  const prevAssign = { ...getDatacenterAssign() };
  const r = setVcenterDatacenterMany(entries);
  // v2.632 AX3-08: 모양이 전부 틀렸으면 400 — 원소는 [vcenterId, datacenterId] 또는 {vcenterId, datacenterId}.
  if (r.ok && r.malformed === entries.length) return res.status(400).json({ ok: false, reason: 'entries 원소는 [vcenterId, datacenterId] 또는 {vcenterId, datacenterId} 형식이어야 합니다.', malformed: r.malformed });
  if (r.ok && r.changed) {
    // v3.111 A1 · A2: vCenter 마다 한 줄 · 전 → 후 값(묶음 번호가 한 요청의 줄을 잇는다).
    const nextAssign = getDatacenterAssign();
    const vcs = [...new Set([...Object.keys(prevAssign), ...Object.keys(nextAssign)])].filter((vc) => (prevAssign[vc] || '') !== (nextAssign[vc] || ''));
    logAuditMany(vcs.map((vc) => ({ user: req.user?.username, action: 'vCenter→DataCenter 할당', target: vc, detail: `${prevAssign[vc] || '(없음)'} → ${nextAssign[vc] || '(해제)'}`, ip: req.ip || '', ...auditChangeFields({ datacenter: prevAssign[vc] || '' }, { datacenter: nextAssign[vc] || '' }) })));
  }
  res.status(r.ok ? 200 : r.code === 'settings-unreadable' ? 409 : 400).json(r);   // 73 ①
});
// 결정 D4(2026-12-19 — 법인 · 데이터센터 단계 분리): vCenter → 물리 데이터센터. 데이터센터 목록은 새로 만들지 않고 랙 실장도 원장의 사이트(rack_site)를 쓴다
//   (같은 데이터센터를 두 곳에 적으면 이름 · 개수가 어긋난다). 법인 할당과 같은 게이트 — 전 법인 판정을 바꾸는 쓰기 · 조회도 전 법인 목록이다.
//   원장을 못 열면 503(빈 목록을 내려 '데이터센터 없음' 으로 읽히지 않게 · 그동안 저장도 막는다).
const deviceSiteGate = fullReadWriteScopeOnlyWith('장비의 데이터센터 연결은 전 법인 장비를 다루므로 조회 · 쓰기 모두 전체 범위(vCenter 제한 없는) 관리자만 다룰 수 있습니다.');
// 반증(D4 2단계) 8: 연결 저장값(datacenters.json)을 못 읽었으면 '미지정' 으로 보이지 않게 503(못 읽음 ≠ 없음 — vCenter 연결 조회도 같다).
const dcUnreadable = (res) => res.status(503).json({ ok: false, error: 'settings-unreadable', code: 'settingsUnreadable', reason: 'DataCenter(법인) 설정(datacenters.json)을 읽지 못해 데이터센터 연결을 보여 줄 수 없습니다.' });
const siteGate = fullReadWriteScopeOnlyWith('vCenter 의 데이터센터 연결은 전 법인 판정을 바꾸므로 조회 · 쓰기 모두 전체 범위(vCenter 제한 없는) 관리자만 다룰 수 있습니다.');
async function rackSiteCorp() {
  const sites = await rackListSites();
  return { sites, siteCorp: new Map(sites.map((x) => [x.id, x.corpId])) };
}
// 감사 글에 사이트를 '이름[id]' 로 적는다(id 만이면 기록을 읽는 사람이 어느 데이터센터인지 모른다). 지워진 사이트는 id 만.
const siteLabeler = (sites) => { const m = new Map((sites || []).map((x) => [x.id, x.name])); return (id) => (!id ? '' : m.get(id) ? `${m.get(id)}[${id}]` : id); };
// 반증 1: 사이트 이름은 랙 화면에서 가림(projectSite)을 거치는 글이다 — 관리자 판본이 아닌 계정(데모)에는 원문을 주지 않는다(판정 isAdminDetailUser 하나).
const siteDetailOnly = (req, res, next) => (isAdminDetailUser(req.user) ? next() : res.status(403).json({ ok: false, error: 'forbidden', reason: '데이터센터 연결은 관리자 판본에서만 볼 수 있습니다.' }));
adminRouter.get('/datacenters/sites', adminOnly, siteGate, siteDetailOnly, async (_req, res) => {
  if (datacentersLoadError()) return dcUnreadable(res);
  let r;
  try { r = await rackSiteCorp(); }
  catch { return res.status(503).json({ ok: false, error: 'rack-unreadable', code: 'rackUnreadable', reason: '랙 실장도 원장을 열지 못해 데이터센터 목록을 읽지 못했습니다.' }); }
  const assign = getDatacenterAssign();
  const raw = getVcenterSiteAssign();
  const siteAssign = Object.create(null);   // 반증 3: '__proto__' 키도 빠지지 않게
  const stale = Object.create(null);
  for (const vc of Object.keys(raw)) {
    const eff = effectiveSiteOf(vc, assign, raw, r.siteCorp);
    if (eff) siteAssign[vc] = eff; else stale[vc] = raw[vc];   // 지워진 사이트 · 법인이 다른 사이트 — 화면이 '연결이 풀림' 으로 밝힌다
  }
  res.set('Cache-Control', 'no-store').json({ ok: true, sites: r.sites, siteAssign, stale });
});
adminRouter.put('/datacenters/site-assign', adminOnly, siteGate, siteDetailOnly, async (req, res) => {
  const entries = Array.isArray(req.body?.entries) ? req.body.entries.slice(0, 5000) : [];
  if (!entries.length) return res.status(400).json({ ok: false, reason: 'entries가 비었습니다.' });
  let siteCorp; let label;
  try { const rs = await rackSiteCorp(); siteCorp = rs.siteCorp; label = siteLabeler(rs.sites); }
  catch { return res.status(503).json({ ok: false, error: 'rack-unreadable', code: 'rackUnreadable', reason: '랙 실장도 원장을 열지 못해 저장하지 않았습니다.' }); }
  const prevSite = { ...getVcenterSiteAssign() };
  const r = setVcenterSiteMany(entries, siteCorp);
  if (r.ok && r.malformed === entries.length) return res.status(400).json({ ok: false, reason: 'entries 원소는 {vcenterId, siteId} 형식이어야 합니다.', malformed: r.malformed });
  // 반증 4: 실제로 바꾼 쌍만 적고 건너뛴 수를 함께 적는다(요청 원소를 '연결' 로 적지 않는다).
  // v3.111 A1 · A2 · 결정 D6: vCenter 마다 한 줄 · 전 → 후 값(예전 한 줄 요약은 20건에서 잘려 나머지 연결이 기록에 없었다).
  //   장비 연결(아래)과 같은 꼴 — 건너뛴 원소는 따로 한 줄. 줄들은 한 묶음 번호로 이어진다.
  if (r.ok && (r.changed || ['malformed', 'unknownSite', 'noCorp', 'corpMismatch'].some((k) => r[k]))) {
    const lines = (r.applied || []).map(([vc, site]) => ({ user: req.user?.username, action: 'vCenter→데이터센터 연결', target: vc, detail: `${label(prevSite[vc]) || '(없음)'} → ${label(site) || '(해제)'}`, ip: req.ip || '', ...auditChangeFields({ site: label(prevSite[vc]) || '' }, { site: label(site) || '' }) }));
    const skipped = ['malformed', 'unknownSite', 'noCorp', 'corpMismatch'].filter((k) => r[k]).map((k) => `${k} ${r[k]}`).join(' · ');
    if (skipped) lines.push({ user: req.user?.username, action: 'vCenter→데이터센터 연결 건너뜀', target: `${entries.length}건 요청`, detail: skipped, ip: req.ip || '' });
    if (lines.length) logAuditMany(lines);
  }
  res.status(r.ok ? 200 : r.code === 'settings-unreadable' ? 409 : 400).json(r);
});
// 결정 D4 2단계(2026-12-19): 장비(스토리지 · SAN 스위치 · PDU) → 물리 데이터센터. 장비의 법인은 등록부의 datacenterId · 사이트의 법인과 같아야 한다.
//   게이트 · 503 · 감사는 vCenter 연결과 같다. 등록부를 못 읽은 종류는 unreadable 로 따로 밝히고, 그때는 옛 연결 정리(complete)를 하지 않는다.
function deviceSiteContext() {
  const all = listEdgeMoveDevices();
  // 반증(D4 2단계) 7: 지운 법인의 장비는 '법인 없음' 으로 본다(vCenter 는 법인을 지우면 연결도 지운다 — 장비 법인은 등록부에 남아 있어 여기서 맞춘다).
  const corpOf = new Map(listDatacenters().map((d) => [String(d.id).toLowerCase(), String(d.id)]));
  const devices = all.devices.filter((d) => DEVICE_SITE_KINDS.includes(d.kind))
    .map((d) => ({ kind: d.kind, id: d.id, name: d.name, host: d.host, type: d.type, corp: corpOf.has(String(d.datacenterId || '').toLowerCase()) ? d.datacenterId : '', ...(d.datacenterId && !corpOf.has(String(d.datacenterId).toLowerCase()) ? { corpMissing: d.datacenterId } : {}), key: deviceSiteKey(d.kind, d.id) }))
    .filter((d) => d.key);
  const unreadable = all.unreadable.filter((u) => DEVICE_SITE_KINDS.includes(u.kind));
  // v3.127(iDRAC 법인 전환 5-3 · I3): 스캔 대역도 대역마다 데이터센터를 정한다 — 같은 사이트 목록 · 같은 저장 · 같은 판정.
  if (scanRangesLoadError()) unreadable.push({ kind: 'idracrange', label: 'iDRAC 스캔 대역' });
  else for (const e of listScanRanges()) {
    const key = deviceSiteKey('idracrange', e.id); if (!key) continue;
    const corp = corpOf.has(String(e.datacenterId || '').toLowerCase()) ? e.datacenterId : '';
    devices.push({ kind: 'idracrange', id: e.id, name: e.service || (e.ranges || [])[0] || e.id, host: `${(e.ranges || [])[0] || ''}${(e.ranges || []).length > 1 ? ` 외 ${e.ranges.length - 1}개` : ''}`, type: '', corp, ...(e.datacenterId && !corp ? { corpMissing: e.datacenterId } : {}), key });
  }
  return { devices, unreadable, deviceCorp: new Map(devices.map((d) => [d.key, d.corp])) };
}
adminRouter.get('/datacenters/device-sites', adminOnly, deviceSiteGate, siteDetailOnly, async (_req, res) => {
  if (datacentersLoadError()) return dcUnreadable(res);
  let r;
  try { r = await rackSiteCorp(); }
  catch { return res.status(503).json({ ok: false, error: 'rack-unreadable', code: 'rackUnreadable', reason: '랙 실장도 원장을 열지 못해 데이터센터 목록을 읽지 못했습니다.' }); }
  const ctx = deviceSiteContext();
  const raw = getDeviceSiteAssign();
  const siteAssign = Object.create(null); const stale = Object.create(null);
  for (const d of ctx.devices) {
    if (!Object.prototype.hasOwnProperty.call(raw, d.key)) continue;
    const eff = effectiveDeviceSiteOf(d.key, d.corp, raw, r.siteCorp);
    if (eff) siteAssign[d.key] = eff; else stale[d.key] = raw[d.key];
  }
  res.set('Cache-Control', 'no-store').json({ ok: true, isEdge: !!config.agent?.centralUrl, kinds: DEVICE_SITE_KINDS, sites: r.sites, devices: ctx.devices, unreadable: ctx.unreadable, siteAssign, stale });
});
adminRouter.put('/datacenters/device-site-assign', adminOnly, deviceSiteGate, siteDetailOnly, async (req, res) => {
  const entries = Array.isArray(req.body?.entries) ? req.body.entries.slice(0, 5000) : [];
  if (!entries.length) return res.status(400).json({ ok: false, reason: 'entries가 비었습니다.' });
  let siteCorp; let label;
  try { const rs = await rackSiteCorp(); siteCorp = rs.siteCorp; label = siteLabeler(rs.sites); }
  catch { return res.status(503).json({ ok: false, error: 'rack-unreadable', code: 'rackUnreadable', reason: '랙 실장도 원장을 열지 못해 저장하지 않았습니다.' }); }
  const ctx = deviceSiteContext();
  const before = getDeviceSiteAssign();
  const r = setDeviceSiteMany(entries, { deviceCorp: ctx.deviceCorp, siteCorp, complete: ctx.unreadable.length === 0 });
  if (r.ok && r.malformed === entries.length) return res.status(400).json({ ok: false, reason: 'entries 원소는 {kind, id, siteId} 형식이어야 합니다.', malformed: r.malformed });
  if (r.ok && (r.changed || r.pruned)) {
    const nameOf = new Map(ctx.devices.map((d) => [d.key, d.name]));
    // 장비마다 한 줄 · 전후 값(저장값 기준 — 결정 D11 '변경 이력 전후 값').
    const lines = (r.applied || []).map(([key, site]) => ({ user: req.user?.username, action: '장비→데이터센터 연결', target: `${nameOf.get(key) || key} [${key}]`, detail: `${label(before[key]) || '(없음)'} → ${label(site) || '(해제)'}`, ip: req.ip || '', ...auditChangeFields({ site: label(before[key]) || '' }, { site: label(site) || '' }) }));
    for (const [key, old] of r.prunedKeys || []) lines.push({ user: req.user?.username, action: '장비→데이터센터 연결 정리(장비 없음)', target: key, detail: `${label(old)} → (해제)`, ip: req.ip || '', ...auditChangeFields({ site: label(old) || '' }, { site: '' }) });
    const skipped = ['malformed', 'unknownDevice', 'unknownSite', 'noCorp', 'corpMismatch'].filter((k) => r[k]).map((k) => `${k} ${r[k]}`).join(' · ');
    if (skipped) lines.push({ user: req.user?.username, action: '장비→데이터센터 연결 건너뜀', target: `${entries.length}건 요청`, detail: skipped, ip: req.ip || '' });
    if (lines.length) logAuditMany(lines);
  }
  const { prunedKeys: _pk, ...body } = r;   // 정리한 키 목록은 감사에만(응답은 개수 pruned)
  res.status(r.ok ? 200 : r.code === 'settings-unreadable' ? 409 : 400).json(body);
});
adminRouter.put('/datacenters/:id', adminOnly, fleetOnly, (req, res) => {
  const dcRec = (id) => listDatacenters().find((d) => String(d.id) === String(id)) || null;
  const prevDc = dcRec(req.params.id);
  const r = updateDatacenter(req.params.id, req.body || {});
  if (r.ok) logAudit({ user: req.user?.username, action: 'DataCenter 수정', target: req.params.id, ip: req.ip || '', ...(prevDc ? auditChangeFields(prevDc, dcRec(req.params.id) || r.datacenter || null) : {}) });
  res.status(r.ok ? 200 : r.code === 'settings-unreadable' ? 409 : 400).json(r);   // 73 ①
});
adminRouter.delete('/datacenters/:id', adminOnly, fleetOnly, (req, res) => {
  const prevDc = listDatacenters().find((d) => String(d.id) === String(req.params.id)) || null;
  const r = removeDatacenter(req.params.id);
  if (r.ok) logAudit({ user: req.user?.username, action: 'DataCenter 삭제', target: req.params.id, ip: req.ip || '', ...(prevDc ? auditChangeFields(prevDc, null) : {}) });
  res.status(r.ok ? 200 : r.code === 'settings-unreadable' ? 409 : 404).json(r);   // 73 ①
});
// DataCenter 표시 순서(vCenter 순서와 동일한 개념) — 모든 'DataCenter 선택' 목록에 적용.
adminRouter.get('/datacenter-order', adminOnly, (req, res) => {
  // G7 반증 7회차 S-3: 데모 계정은 지역도 /datacenters 데모 판본과 같은 판정(인벤토리 vCenter 지역 값과 같은 것만)
  const demoView = isDemoGuest(req.user) ? (list) => { const v = demoDatacenterView(req, list); return { datacenters: v.datacenters.map(({ id, name, region }) => ({ id, name, region })), ...(v.demoMasked?.regions ? { demoOnly: true, demoMasked: { regions: v.demoMasked.regions } } : {}) }; } : null;
  const pick = (d) => ({ id: d.id, name: d.name, region: d.region || '' });
  const view = (list) => (demoView ? demoView(list) : { datacenters: list.map(pick) });
  const scoped = scopedDatacenterView(req); // v2.632 AX3-05: 범위 계정은 범위 안 DataCenter 만
  if (scoped) {
    const ids = new Set(scoped.datacenters.map((d) => String(d.id)));
    const all = listDatacenters();
    return res.json({ order: (getDatacenterOrder() || []).filter((id) => ids.has(String(id))), ...view(scoped.datacenters), scoped: true, omittedOutOfScope: all.length - scoped.datacenters.length });
  }
  res.json({ order: getDatacenterOrder(), ...view(listDatacenters()) });
});
adminRouter.put('/datacenter-order', adminOnly, fleetOnly, (req, res) => {
  // v2.620(WEB2620-01): 빈 순서는 명시적 초기화({clear:true})일 때만 — 화면이 조회에 실패한 상태에서
  // 저장하면 전 포탈의 DataCenter 순서가 지워졌다(v2.618 vCenter 순서 WEB-2 와 같은 모양).
  const body = req.body || {};
  const ids = Array.isArray(body.order) ? body.order : [];
  if (!ids.length && body.clear !== true) return res.status(400).json({ ok: false, reason: '빈 순서는 저장하지 않습니다 — 순서를 초기화하려면 clear:true 를 보내세요.' });
  const r = saveDatacenterOrder(ids);
  if (r.ok) logAudit({ user: req.user?.username, action: 'DataCenter 순서 변경', detail: `${(r.order || []).length}개`, ip: req.ip || '' });
  res.status(r.ok ? 200 : r.code === 'settings-unreadable' ? 409 : 400).json(r);   // 73 ①
});

// 현재 하드웨어 + NIC 추가용 네트워크 목록.
adminRouter.get('/vm/:id/hardware', requirePerm('vm.reconfig'), async (req, res) => {
  const t = resolveVmTarget(req.params.id);
  // 조회 범위 밖이면 404(존재 은닉) — 범위 밖 VM 의 하드웨어 구성 노출 차단(v2.389).
  if (t.vm) { const d = vmScopeDenied(req, t.vm, false); if (d) return res.status(d.code).json({ ok: false, reason: d.error }); }
  if (t.error) return res.status(t.code).json({ ok: false, reason: t.error });
  try {
    const hw = await getVmHardware(t.vc, t.moref);
    // 이름 자연정렬(숫자 접미사 고려: uplink1 < uplink10, VMAX-2 < VMAX-10).
    const byName = (a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: 'base' });
    const networks = (t.snap.networks || [])
      .filter((n) => n.vcenterId === t.vc.id)
      .map((n) => ({ id: n.id, name: n.name, type: n.type, moref: morefOf(n.id, n.vcenterId || t.vc.id) }))
      .sort(byName);
    // 디스크 추가 시 선택할 데이터스토어 후보(해당 vCenter). 이름순으로 정렬(여유/총용량은 라벨에 표시).
    const datastores = (t.snap.datastores || [])
      .filter((d) => d.vcenterId === t.vc.id)
      .map((d) => ({ name: d.name, freeGB: d.freeGB, capacityGB: d.capacityGB }))
      .sort(byName);
    // v3.65(사용자 2026-12-02 "그 세 곳도 MAC 가려줘"): 비관리자 판본은 vNIC MAC 을 싣지 않는다(판정 inventory/nicMacMask.js 하나 — VM 상세 NIC 표와 같다)
    const admin = isAdminReq(req);
    res.json({ ok: true, vmName: t.vm.name, powerState: hw.powerState, hw: admin || !hw ? hw : { ...hw, nics: maskNicList(hw.nics) }, networks, datastores, ...(admin ? {} : { macHidden: true }) });
  } catch (e) {
    // v2.743(VC-03): 주문형 로그인 문이 막았거나(비활성·점검중·site·인증 정지) 로그인이 거부되면 409 + 사유 필드 — 502 는 웹이
    //   재시도 대상으로 읽어 같은 거부를 다시 부른다(v2.742 고아 VMDK 스캔과 같은 판단).
    if (e?.status === 409) return res.status(409).json({ ok: false, reason: e.message, ...onDemandErrorFields(e) });
    res.status(502).json({ ok: false, reason: e.message });
  }
});

// 사양 변경 실행. body: { numCPUs?, memoryMB?, diskGrows?, diskAdds?, nicAdds?, nicRemoves? }
adminRouter.post('/vm/:id/reconfig', requirePerm('vm.reconfig'), async (req, res) => {
  const t = resolveVmTarget(req.params.id);
  // 상태변경 — 조회 범위 밖 404, 쓰기 범위 밖 403(v2.389). 형제 라우트와 동일 규약.
  if (t.vm) { const d = vmScopeDenied(req, t.vm, true); if (d) return res.status(d.code).json({ ok: false, reason: d.error }); }
  if (t.error) return res.status(t.code).json({ ok: false, reason: t.error });
  const b = req.body || {};
  const plan = {
    numCPUs: b.numCPUs != null ? Number(b.numCPUs) : undefined,
    coresPerSocket: b.coresPerSocket != null ? Number(b.coresPerSocket) : undefined,
    memoryMB: b.memoryMB != null ? Number(b.memoryMB) : undefined,
    diskGrows: Array.isArray(b.diskGrows) ? b.diskGrows.slice(0, 64) : [],
    diskAdds: Array.isArray(b.diskAdds) ? b.diskAdds.slice(0, 16).map((a) => ({
      sizeGB: a?.sizeGB, controllerKey: a?.controllerKey,
      datastore: a?.datastore ? String(a.datastore) : undefined,
    })) : [],
    nicAdds: Array.isArray(b.nicAdds) ? b.nicAdds.slice(0, 10) : [],
    nicRemoves: Array.isArray(b.nicRemoves) ? b.nicRemoves.slice(0, 10) : [],
    nicConnects: Array.isArray(b.nicConnects) ? b.nicConnects.slice(0, 20) : [],
  };
  // 선택한 데이터스토어가 이 vCenter의 실제 데이터스토어인지 검증(오타·타 vCenter 차단).
  const validDs = new Set((t.snap.datastores || []).filter((d) => d.vcenterId === t.vc.id).map((d) => d.name));
  for (const a of plan.diskAdds) {
    if (a.datastore && !validDs.has(a.datastore)) return res.status(400).json({ ok: false, reason: `데이터스토어 '${a.datastore}'를 찾을 수 없습니다(이 vCenter의 데이터스토어를 선택하세요).` });
  }
  // 결정(56~75 남긴 것) 74 ④: 같은 VM 의 사양 변경이 진행 중이면 두 번째 요청은 409 — 화면 잠금만으로는 두 탭 · 두 사람이 디스크 · NIC 추가를 겹쳐 보냈다.
  //   잠금은 끝나면(성공 · 실패 · 예외) 풀리고, 멈춘 요청의 잠금은 시한(reconfig.js RECONFIG_LOCK_TTL_MS) 뒤 새 요청이 가져간다.
  const unlock = tryLockVmReconfig(t.vm.id);
  if (!unlock) return res.status(409).json(reconfigBusyBody(t.vm.id));   // 반증 후속 ②: 앞 작업이 시간 초과 뒤 확인 중이면 그 사실을 말한다
  try {
    // 반증 후속 ②: 결과 대기가 시간 초과면 잠금을 풀지 않고 같은 세션으로 그 작업을 잠금 시한까지 확인한다(finally 의 unlock 은 그동안 무시된다).
    const r = await reconfigVm(t.vc, t.moref, plan, { onTimeout: (p) => unlock.holdUntil(p), extraWaitMs: unlock.remainingMs() });
    logAudit({
      user: req.user?.username, action: 'VM 사양 변경',
      target: t.vm.name,
      detail: r.ok ? (r.changes || []).join(', ') : `실패: ${r.error}`,
      ip: req.ip || '',
    });
    if (r.ok) { store.refresh().catch(() => {}); return res.json({ ok: true, changes: r.changes }); }
    res.status(400).json({ ok: false, reason: r.error, changes: r.changes });
  } catch (e) {
    logAudit({ user: req.user?.username, action: 'VM 사양 변경', target: t.vm.name, detail: `오류: ${e.message}`, ip: req.ip || '' });
    if (e?.status === 409) return res.status(409).json({ ok: false, reason: e.message, ...onDemandErrorFields(e) });   // v2.743(VC-03)
    res.status(502).json({ ok: false, reason: e.message });
  } finally { unlock(); }
});

// Trigger an immediate pull of all collectors.
adminRouter.post('/collectors/pull', adminOnly, fleetOnly, async (_req, res) => {
  await pullNow();
  res.json({ ok: true, status: allCollectorStatus() });
});

// Push an upgrade bundle to collector agents. Body: { id?, force? }.
// Brings one (id) or all registered agents up to the central portal's version.
adminRouter.post('/collectors/upgrade', adminOnly, fleetOnly, async (req, res) => {
  const { id, force } = req.body || {};
  const bundle = await resolveBundleBytes(upgradeManager.settings);
  if (!bundle) {
    // 무결성 검증 실패(sha 불일치/부재)와 '번들 자체가 없음'을 구분해 알린다.
    const why = lastBundleReject();
    return res.status(409).json({ ok: false, reason: why || '업그레이드 번들을 찾을 수 없습니다 (감시 폴더/원격 소스 확인).' });
  }
  const results = await pushUpgradeToCollectors(bundle.bytes, { ids: id ? [id] : null, force: Boolean(force), manifest: bundle.manifest || null }); // v2.730(S-10): 서명 manifest 를 함께
  const ok = results.filter((r) => r.ok).length;
  res.json({ ok: true, version: bundle.version, source: bundle.source, pushed: results.length, succeeded: ok, results });
});

/** 100회차: 시험 주소 비교 열쇠 — 스킴 기본값(https://) · 앞뒤 공백 · 대소문자 · 끝 슬래시를 같게 본다(정규식 반복 없이 — 외부 입력). */
function collectorUrlKey(u) {
  const t = withDefaultScheme(String(u ?? '').trim()).toLowerCase();
  let end = t.length;
  while (end > 0 && t.charCodeAt(end - 1) === 47) end -= 1;   // '/'
  return t.slice(0, end);
}
// Test connectivity to one collector (saved by id, or an ad-hoc {url, token}).
adminRouter.post('/collectors/test', adminOnly, fleetOnly, textFields('url', 'token', 'id'), async (req, res) => {
  const body = req.body || {};
  let { url, token } = body;
  if (body.id) {
    const saved = loadCollectors().find((c) => c.id === body.id);
    // v2.480(3차 감사 S2): 저장 토큰을 물려받으면 URL 도 저장값으로 고정 — 임의 URL 에 저장 토큰을 헤더로 보내던 경로 차단
    // (토큰 열람은 소유자 전용인데 전송은 admin 이었다). 새 URL 을 시험하려면 토큰도 함께 입력해야 한다.
    // 100회차(98회차 남긴 것 ③ — 결정 · 91ⓐ · 98 F2 와 같은 규칙): 저장 토큰을 쓸 때 본문 주소가 저장 주소와 다르면 예전에는 조용히 저장 주소로 바꿔 시험해
    //   '입력한 주소' 의 결과처럼 보였다(편집 폼에서 URL 만 고치고 시험 → 옛 주소 성공). 이제 거절하고 토큰 입력 · 저장 뒤 시험을 안내한다(비밀은 보내지 않는다).
    if (saved && !token && saved.token && url != null && String(url).trim() !== '' && collectorUrlKey(url) !== collectorUrlKey(saved.url)) {
      return res.json({ ok: false, method: 'carry-refused', code: 'carry-refused', reason: '입력한 URL 이 저장된 주소와 달라 저장된 토큰을 쓰지 않습니다 — 새 주소를 시험하려면 토큰을 함께 입력하거나, 먼저 저장한 뒤 시험하세요.' });
    }
    if (saved) { if (!token) { token = saved.token; url = saved.url; } else { url = url || saved.url; } }
  }
  if (!url) return res.status(400).json({ ok: false, reason: 'url이 필요합니다.' });
  url = withDefaultScheme(String(url)); // S-09: 스킴 없는 주소의 기본은 https://
  // SSRF 방어: 링크로컬/클라우드 메타데이터 주소로는 토큰을 붙여 요청하지 않는다(등록 경로와 동일 가드).
  const ssrf = ssrfBlockReason(url);
  if (ssrf) return res.status(400).json({ ok: false, reason: ssrf });
  const started = Date.now();
  let retried = 0;
  // 단계별 추적(v2.424, 사용자 요구 '중앙→엣지A→엣지B 포워딩 트러블슈팅'): 어디서 막히는지(TCP/토큰/정체) 분리한다.
  const steps = [];
  // S-09: 평문 HTTP 로 시험하면 토큰이 평문으로 나간다 — 막지는 않되(관리자가 누른 1회 시험) 단계에 먼저 적는다.
  if (urlTransport(url).insecure) steps.push({ msg: `평문 HTTP(${url}) — 이 시험의 X-Collector-Token 이 암호화되지 않은 채 전송됩니다. 엣지에 TLS 를 켜고 https:// 로 등록하세요.`, level: 'warn' });
  const entry = body.id ? loadCollectors().find((c) => c.id === body.id) : null;
  let host = '', port = 0;
  try { const u = new URL(url); host = u.hostname.replace(/^\[|\]$/g, ''); port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80); } catch { /* */ }
  const pre = await precheckTarget(host, port, { trace: (m, lv) => steps.push({ msg: m, level: lv || 'info' }), timeoutMs: 8_000 });
  if (!pre.ok) {
    const hint = pre.phase === 'tcp' && /ECONNREFUSED/.test(pre.reason)
      ? `중앙에서 ${host}:${port} 까지는 도달했지만 그 포트에 리스너가 없습니다. 이 URL 이 중계 엣지의 포워딩 포트라면 포워딩 규칙(iptables DNAT/socat/nginx)이 없거나 죽은 것입니다.`
      : pre.phase === 'tcp' ? `중앙에서 ${host}:${port} 로 TCP 가 닿지 않습니다(SYN 무응답) — 방화벽/경로. 이 주소가 중계 엣지(A)라면 A 자체가 중앙에서 닿는지 먼저 확인하세요.` : '';
    return res.json({ ok: false, reason: `${pre.reason}${hint ? ` · ${hint}` : ''}`, phase: pre.phase, steps, ms: Date.now() - started, retried });
  }
  try {
    // 단발 fetch는 고RTT·일시적 네트워크 블립에 '가끔 연결 안 됨'으로 오판된다 → 재시도로 흡수.
    // 연결 테스트는 /export 본문(hosts·agent·version)이 필요하다 — 태그만 붙인다(v2.611 LEFT2611-08).
    // v2.744(회귀 검토 GC-R2): 503 은 다시 묻지 않는다(fetchNo503Retry — 주기 pull 과 같은 규칙). 엣지 export 의 503 은 지속형 거절
    //   (registryUnreadable — Retry-After 60)이라, 예전 resilientFetch(retries 2)는 엣지가 수 ms 만에 거절했는데도 Retry-After 만큼 두 번 기다려
    //   이 버튼이 약 73초 동안 답하지 않았다(export 3회 — 재현). 502·시한 등 그 밖의 일시 상태는 예전처럼 재시도하고 retried 로 센다.
    const r = await withOutboundTag(String(req.body?.id || url), () => fetchNo503Retry(`${url.replace(/\/+$/, '')}/api/collector/export`, {
      headers: { Accept: 'application/json', ...(token ? { 'X-Collector-Token': token } : {}) },
      timeoutMs: config.collector.timeoutMs,
    }, { retries: 2, onRetry: () => { retried++; } }));
    if (!r.ok) {
      // 서버가 준 사유(collector 라우터의 error 필드)와 상태코드별 해결 힌트를 함께 안내한다.
      let serverMsg = '';
      // v2.744(최종 검토 FB — RG2744-04): 본문 원문을 그대로 싣지 않는다(edgeExportErrorText — puller exportFailError 와 같은 요약).
      try { const j = await readJsonCapped(r, EDGE_SMALL_MAX_BYTES, '엣지 오류 응답'); serverMsg = edgeExportErrorText(j); } catch { /* 본문 없음/비JSON */ }
      const hint = r.status === 404
        ? "수집 서버에 COLLECTOR_TOKEN이 설정되지 않았습니다(export 비활성). 그 에이전트를 'COLLECTOR_TOKEN=<토큰>' 환경변수와 함께 실행/재시작하세요(리눅스: /etc/vmware-portal/portal.env)."
        : (r.status === 403 || r.status === 401)
          ? '토큰 불일치(인증 실패). 이 화면의 토큰을 에이전트의 COLLECTOR_TOKEN과 동일하게 맞추세요.'
          : (r.status === 405 || r.status === 400)
            ? '이 주소가 수집 에이전트(포탈)가 아닐 수 있습니다. URL/포트를 확인하세요.'
            : '';
      // 403 이면 '누가 거부했는지' 를 ping 없이도 알 수 있게 topology 힌트를 덧붙인다.
      const fwdHint = (r.status === 403 || r.status === 401) && entry && loadCollectors().some((c) => c.id !== entry.id && (() => { try { return new URL(c.url).hostname === host; } catch { return false; } })())
        ? ` 같은 호스트(${host})에 다른 수집 서버 항목이 있습니다 — 이 URL 이 포워딩 포트라면 거부한 쪽은 포워딩 대상(엣지B)이 아니라 중계 엣지(A) 자신일 수 있습니다(포워딩 규칙 확인). '토큰 강제 동기화'는 URL 호스트(A)에 SSH 하므로 이 항목에는 쓰지 마세요.`
        : '';
      steps.push({ msg: `export HTTP ${r.status}${serverMsg ? ` — ${serverMsg}` : ''}`, level: 'error' });
      return res.json({ ok: false, reason: `HTTP ${r.status}${serverMsg ? ` — ${serverMsg}` : ''}${hint ? ` · ${hint}` : ''}${fwdHint}`, status: r.status, steps, ms: Date.now() - started, retried });
    }
    const data = await readJsonCapped(r, EDGE_EXPORT_MAX_BYTES, '엣지 export 응답');
    steps.push({ msg: `export 200 · 응답 엣지 ${data.agent || '(구버전: 이름 없음)'}${data.hostname ? `(${data.hostname})` : ''} · v${data.version || '?'} · DC ${data.datacenter || '—'} · 호스트 ${data.hosts ?? '—'}대`, level: 'info' });
    const identity = identityIssue(entry || { id: String(body.id || body.name || ''), name: body.name, datacenter: body.datacenter }, data);
    if (identity) steps.push({ msg: identity.reason, level: 'warn' });
    res.json({ ok: true, ms: Date.now() - started, retried, hosts: data.hosts, version: data.version, datacenter: data.datacenter, agent: data.agent || '', hostname: data.hostname || '', identity, steps });
  } catch (err) {
    steps.push({ msg: err.message, level: 'error' });
    res.json({ ok: false, reason: err.message, steps, ms: Date.now() - started, retried });
  }
});

// 토큰 강제 동기화 — 연결 테스트가 403(토큰 불일치)일 때, 수집 서버 URL의 호스트와 일치하는
// 'Edge 노드 포탈 설치' 저장 대상(SSH)을 찾아 엣지 portal.env의 COLLECTOR_TOKEN을 이 화면의
// 토큰으로 교체·재시작하고, 중앙 저장 토큰도 같은 값으로 고정(managed)한 뒤 재검증한다.
adminRouter.post('/collectors/:id/force-token', adminOnly, fleetOnly, async (req, res) => {
  const saved = loadCollectors().find((c) => c.id === req.params.id);
  if (!saved) return res.status(404).json({ ok: false, reason: `없는 수집 서버: ${req.params.id}` });
  const token = String(req.body?.token || saved.token || '').trim();
  if (!token) return res.status(400).json({ ok: false, reason: '토큰이 없습니다. 이 화면에서 토큰을 입력(또는 자동 생성)한 뒤 다시 시도하세요.' });
  // v2.480(3차 감사 S2): 저장 토큰(req.body.token 없음)을 쓰는 동기화는 URL 도 저장값 고정
  let url = String((req.body?.token ? req.body?.url : '') || saved.url || '').trim();
  if (url) url = withDefaultScheme(url); // S-09: 스킴 없는 주소의 기본은 https://
  const ssrf = url ? ssrfBlockReason(url) : 'URL이 없습니다.';
  if (ssrf) return res.status(400).json({ ok: false, reason: ssrf });
  let host = ''; let urlPort = 0;
  try { const u = new URL(url); host = u.hostname; urlPort = Number(u.port) || (u.protocol === 'https:' ? 443 : 80); } catch { /* 아래에서 처리 */ }
  if (!host) return res.status(400).json({ ok: false, reason: '수집 서버 URL에서 호스트를 확인할 수 없습니다.' });
  const pick = pickSshTarget(listTargets().map((t) => getTargetRaw(t.id)).filter(Boolean), host, req.body?.sshTargetId);
  if (!pick.ok) return res.status(pick.candidates ? 409 : 404).json({ ok: false, reason: pick.reason, candidates: pick.candidates });
  const target = pick.target;
  // URL 포트를 실제 서비스 중인 인스턴스를 역추적해 적용 — 같은 호스트 다중 인스턴스(:4000/:4001)나
  // NAT 포워딩(다른 장비)일 때 기본 인스턴스만 고치고 '성공'으로 오판하던 버그 방지.
  // v2.428: 대상이 포워딩 경유(SSH 포트≠22 등 명시 선택)면 URL 포트(중계 엣지의 4068)가 아니라 그 장비의 포탈 포트로 역추적한다.
  const probePort = pick.viaRelay ? (Number(target.portalPort) || 4000) : urlPort;
  const r = await forceCollectorToken(target, token, { urlPort: probePort });
  logAudit({ user: req.user?.username, action: '수집 서버 토큰 강제 동기화', target: `${saved.id} (${host})`, detail: r.ok ? `성공 · 서비스 ${r.active}` : `실패 — ${r.reason}`, ip: req.ip || '' });
  if (!r.ok) return res.status(400).json({ ok: false, reason: r.reason, host, sshTarget: target.id, log: r.log });
  // 중앙 저장 토큰도 동일 값으로 고정(managed) — 엣지 자기등록이 이 값을 덮어쓰지 않게.
  const upd = updateCollector(saved.id, { ...saved, token, url: saved.url }, { managed: true });
  // 재검증: 새 토큰으로 export가 200인지 확인(서비스 기동 직후라 재시도 여유).
  // v2.744(회귀 검토 GC-R2): 503(엣지 지속형 거절)은 다시 묻지 않는다 — 연결 테스트와 같은 이유(Retry-After 만큼 두 번 기다렸다).
  //   기동 직후의 연결 거부(ECONNREFUSED)·시한은 예전처럼 재시도한다.
  let verified = false; let verifyReason = '';
  try {
    const vr = await withOutboundTag(saved.id, () => fetchNo503Retry(`${String(saved.url || url).replace(/\/+$/, '')}/api/collector/export`, {
      headers: { Accept: 'application/json', 'X-Collector-Token': token },
      timeoutMs: config.collector.timeoutMs,
    }, { retries: 2 }));
    try { await vr.body?.cancel?.(); } catch { /* 상태만 본다 — 인벤토리 본문은 읽지 않고 닫는다(v2.611 LEFT2611-08) */ }
    verified = vr.ok;
    if (!vr.ok) verifyReason = `HTTP ${vr.status}`;
  } catch (e) { verifyReason = e.message; }
  if (verified) pullNow().catch(() => {});
  res.json({ ok: true, host, sshTarget: target.id, active: r.active, unit: r.unit, envFile: r.envFile, note: r.note || undefined, savedToken: upd.ok, verified, verifyReason: verified ? undefined : verifyReason });
});
}

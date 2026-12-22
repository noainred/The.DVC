// 데이터 소스·vCenter CRUD/테스트/순서 — admin.js(구 2,410줄) 분할(v2.285.0). 본문은 원본 그대로, 등록 순서는 admin.js 호출 순서가 보존한다.
import { config, loadVcenterConfig } from '../../config.js';
import { vcAuthGuard } from '../../vcenter/restClient.js';
import { authStopView } from '../../util/authGuard.js';   // 130회차: 못 읽음 표지(unread)를 떨구지 않는 공용 view(127 C1 의 남은 사본)
import { store } from '../../store.js';
import { getDataSource, setDataSource, isDataSourceOverridden } from '../../runtime-settings.js';
import { listRegistry, addVcenter, updateVcenter, removeVcenter, testConnection, registryLoadError, registryWriteRefusal } from '../../vcenter/registry.js';
import { getOrder, saveOrder, sortByOrder, orderWriteRefusal } from '../../vcenter/order.js';
import { unreadMark } from '../settingsUnreadMark.js';
import { summarizeRegistryError } from '../../util/registryCore.js';
import { probeRelayPath } from '../../vcenter/relayProbe.js';
import { adminOnly, fullScopeOnlyWith } from './shared.js';
import { scopedVcenterIds, writeScopedVcenterIds, isFullReadWriteScope, WRITE_SCOPE_PARTIAL_REASON } from '../../auth/scope.js';
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400
import { purgeDemoSeedsIfLive } from '../../mock/demo/purge.js';   // v3.76.0 live 전환 시 데모 시드 정리
import { ossecReconcileNow } from '../../ossec/supervisor.js';
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { capStr } from '../../util/capStr.js';
import { edgeVcRegistryLoadError, removeEdgeVcRecord, listEdgeVcRegistry, EDGE_VC_STALE_MS, SWITCH_MIN_MS } from '../../central/edgeVcRegistry.js';
import { convertToCorp, revertToCentral, currentCompare, approveEdgeVc, removeCorpDeleted, dismissEdgeVc, regionChoices, checkPlacement, centralCounts, edgeCounts, countVerdict } from '../../central/vcCorp.js';   // v3.108 법인 전환 2단계 · v3.109 3단계 · v3.111 설계 정렬
import { listEdgeVcDefaults, setEdgeVcDefault, removeEdgeVcDefault, edgeVcDefaultsLoadError } from '../../central/edgeVcDefaults.js';
import { datacenterChoices, getDatacenterAssign } from '../../datacenter/store.js';
import { CORP_DELETE_REASON } from '../../vcenter/registry.js';
import { vcRegistryPushStatus } from '../../agent/vcRegistryPush.js';
import { logAudit, logAuditMany } from '../../audit.js';   // v3.107 법인 전환 1단계   // v3.78 데이터 원천을 바꾸면 보안 서비스의 길을 바로 다시 본다

/*
 * v2.607 AUTHZ2607-03 — vCenter 등록부는 법인 축이 있다. 예전에는 adminOnly 뿐이라 범위 제한 admin 이 범위 밖
 * vCenter 의 관리 주소·계정명을 보고, 수정(collectMode·enabled)·삭제(그 법인 수집 중단)할 수 있었다.
 *   · 목록·순서·전체 테스트는 범위 안만(뺀 개수는 omittedOutOfScope).
 *   · 수정·삭제·단건 테스트는 범위 밖이면 404(존재 은닉), 조회만 되고 쓰기 범위 밖이면 403.
 *   · 새 등록·데이터 소스 전환·표시 순서 저장은 전 법인에 걸친 동작이라 범위 계정 403.
 */
const fleetWideOnly = fullScopeOnlyWith('vCenter 등록·데이터 소스 전환·표시 순서는 전 법인에 걸친 설정이라 전체 범위(vCenter 제한 없는) 계정만 바꿀 수 있습니다.');
/**
 * 대상 vCenter 가 범위 밖이면 응답하고 true — 조회 밖 404 → 쓰기 밖 403.
 * 전체 점검 7회차(2회차 반증 R-2 — 재현): 예전 `if (!read) return false` 가 쓰기 검사보다 앞이라 조회 무제한 · 쓰기 제한 관리자가
 *   쓰기 범위 밖 vCenter 등록을 고치고 지웠다(server/CLAUDE.md v2.733 함정). 판정이 던지면 거부.
 */
function denyVcOutOfScope(req, res, id) {
  const snap = store.get();
  let read; let write;
  try { read = scopedVcenterIds(req.user, snap); write = writeScopedVcenterIds(req.user, snap); } catch { read = new Set(); write = new Set(); }
  if (read && !read.has(String(id))) { res.status(404).json({ ok: false, reason: 'vCenter 를 찾을 수 없습니다.' }); return true; }
  if (write && !write.has(String(id))) { res.status(403).json({ ok: false, error: 'forbidden', reason: '조회 전용 범위 — 이 vCenter 는 수정 권한이 없습니다.' }); return true; }
  return false;
}

/*
 * 118회차: vCenter 등록부 · 표시 순서 파일을 **읽지 못한 동안**(읽기 오류 — 원본은 그대로 있다)의 응답 규약.
 *   · 쓰기 거절은 **503**(`code:'registry-unreadable'` · `registryUnreadable:true` · `readError:true`) — 웹 `putJson`/`delJson` 은 400 · 409 본문을 던지지 않고
 *     돌려주므로(삭제 화면은 반환값을 보지 않는다) 그 상태 코드로 주면 화면이 성공으로 읽는다. 사유는 고정 문구 + 오류 코드뿐이다(파일 조각 없음).
 *   · 조회는 표지(`loadError` — routes/settingsUnreadMark.js 규약)를 싣는다 — 목록은 마지막으로 읽은 것(기동 뒤 한 번도 못 읽었으면 빈 목록)이라
 *     화면이 '등록된 vCenter 가 없습니다' 로 읽고 새로 등록하지 않게. 손상(보존본으로 옮김)은 readError 없이 사유만(저장이 새 등록부를 만든다 — 예전 규약).
 */
function unreadable503(res, ref) {
  res.status(503).json({ ok: false, code: 'registry-unreadable', registryUnreadable: true, readError: true, reason: String(ref?.reason || '등록부를 읽지 못해 저장하지 않았습니다.') });
}
function registryMark() {
  let le = null;
  try { le = registryLoadError(); } catch { le = null; }
  if (!le) return {};
  if (le.readError) return unreadMark(registryWriteRefusal());
  const why = summarizeRegistryError(le)?.text || '손상';
  return { loadError: { reason: `vCenter 등록부(vcenters.json)를 읽지 못했습니다(${why}) — 손상 보존본(vcenters.json.corrupt.*)이 설정 폴더에 있습니다` } };
}

/*
 * v3.111(설계 정렬 — 시안 '중앙 설정 › vCenter 목록에 더해지는 것' · '항목별 주인'):
 *   목록 한 줄에 법인(datacenter — id · 이름) · 관리 주체(managedBy) · 담당 엣지 · 등록 상태(대조 라벨)를 싣는다(V13).
 *   등록 상태 · 담당 엣지(대조 근거)는 대조 화면과 같은 게이트(관리자 판본 ∧ 전체 범위)일 때만 — 그 밖에는 싣지 않는다(화면은 '—').
 *   법인 관리 항목은 계정 이름 · '비밀번호 있음' 표시를 싣지 않는다(V20 — 설계 '보이지 않음') · 법인의 수집 주기 · 시한 · 켜짐 · 점검중은 담당 엣지 요약에서 보기만(V8 · V9).
 *   엣지 포탈은 맨 위 한 줄(이 등록은 중앙에 올라갑니다 · 마지막 올린 시각 · 중앙이 받은 판)과 중앙이 정한 법인 · 지역(마지막 보내기 응답)을 싣는다(V16).
 */
function vcListAnnotator(req, allowed) {
  const isEdge = !!String(config.agent?.centralUrl || '').trim();
  let assign = {}; let dcName = new Map();
  try { assign = getDatacenterAssign(); dcName = new Map(datacenterChoices().map((d) => [String(d.id).toLowerCase(), String(d.name || d.id)])); } catch { assign = {}; }
  const dcOf = (id) => { const d = String(assign[String(id).trim()] || ''); return d ? { id: d, name: dcName.get(d.toLowerCase()) || d } : null; };
  // 대조(등록 상태)는 전체 범위 ∧ 관리자 판본만(대조 조회와 같은 게이트) · 엣지 포탈은 대조할 것이 없다.
  let rows = null;
  if (!isEdge && !allowed && isAdminDetailUser(req.user) && isFullReadWriteScope(req.user, store.get())) {
    try { if (!registryLoadError() && !edgeVcRegistryLoadError()) rows = new Map(currentCompare(Date.now()).rows.map((r) => [r.id, r])); } catch { rows = null; }
  }
  let corpEdge = new Map();   // id → 담당 엣지 요약 항목(보기만)
  try { for (const e of listEdgeVcRegistry()) for (const it of e.items) corpEdge.set(`${String(e.agent).toLowerCase()}\u0000${it.id}`, { ...it, recvAt: e.recvAt || null }); } catch { corpEdge = new Map(); }
  let push = null; let view = null;
  if (isEdge) { try { push = vcRegistryPushStatus(); view = new Map((push?.last?.centralView || []).map((x) => [x.id, x])); } catch { push = null; view = null; } }
  const row = (v) => {
    const out = { ...v, datacenter: dcOf(v.id) };
    if (v.managedBy === 'corp') {
      delete out.username; delete out.hasPassword;   // V20
      const it = corpEdge.get(`${String(v.corpAgent || '').toLowerCase()}\u0000${v.id}`);
      out.corpEdge = it ? { pollIntervalSec: it.pollIntervalSec ?? null, timeoutMs: it.timeoutMs ?? null, enabled: it.enabled !== false, maintenance: it.maintenance === true, recvAt: it.recvAt } : null;
    }
    if (rows) {
      const r = rows.get(String(v.id));
      out.regState = r ? r.state : 'central';
      out.regLabel = r ? r.label : '중앙 관리';
      out.edgeAgent = v.managedBy === 'corp' ? String(v.corpAgent || '') : (r?.prepAgent || r?.edge?.find((x) => !x.stale)?.agent || r?.edge?.[0]?.agent || '');
    }
    if (view) { const c = view.get(String(v.id)); out.centralView = c ? { label: c.label || '', region: c.region || '', datacenter: c.datacenter || '' } : null; }
    return out;
  };
  const extra = {};
  if (rows) extra.regInfo = true;
  if (isEdge) {
    const last = push?.last || null;
    extra.edgePush = { enabled: !!push?.enabled, lastAt: last?.at || null, ok: last ? last.ok === true : null, gen: last?.ok ? (last.gen ?? null) : null, reason: last && !last.ok ? String(last.reason || '') : '', viewKnown: !!view && Array.isArray(last?.centralView) };
  }
  return { row, extra };
}

/**
 * v3.112: 연결 테스트 결과의 '지문 등록' 제안(tlsPeer — security/tlsTrust.js tlsApprovalOffer)을 요청자 권한에 맞춘다.
 *   등록(승인) API(routes/admin/peerTrust.js · POST /security/peer-trust/approve)의 게이트는 fleetOnly — POST 는 조회 ∧ 쓰기 전체 범위
 *   (shared.js fullScopeOnlyWith → writeScopeDenial · isFullReadWriteScope)다. 같은 판정으로 보고, 못 쓰는 계정에게는 누르면 403 이 날 버튼 대신 이유를 준다.
 *   판정이 던지면 못 쓰는 쪽(게이트의 기본값과 같다).
 */
const PEER_APPROVE_SCOPE_WHY = '지문 등록(장비 신뢰 승인)은 전 법인에 공통이라 전체 범위(vCenter 조회 · 쓰기 제한 없는) 관리자만 할 수 있습니다.';
export function scopeTlsOffer(result, user) {
  if (!result?.tlsPeer?.approvable) return result;
  let full = false;
  try { full = isFullReadWriteScope(user, store.get()); } catch { full = false; }
  if (full) return result;
  return { ...result, tlsPeer: { ...result.tlsPeer, approvable: false, why: PEER_APPROVE_SCOPE_WHY } };
}

export function registerVcenters(adminRouter) {

// Read the effective data source (UI override or env default).
adminRouter.get('/data-source', adminOnly, (_req, res) => {
  res.json({ dataSource: getDataSource(), envDefault: config.dataSource, overridden: isDataSourceOverridden() });
});

// Switch the data source at runtime (mock | live | auto) and re-poll.
adminRouter.put('/data-source', adminOnly, fleetWideOnly, async (req, res) => {
  const result = setDataSource((req.body || {}).dataSource);
  if (!result.ok) return res.status(result.status === 503 ? 503 : 400).json(result);   // 107회차: 설정 파일 읽기 오류는 503 settingsUnreadable
  // v3.76.0: live 로 바꿨으면 데모 시드를 바로 걷어 낸다(기다리지 않는다 — 기동 감시가 60초마다 다시 본다 · mock 이면 아무것도 안 함).
  purgeDemoSeedsIfLive().catch((e) => { console.warn(`[mock] 데모 시드 정리 오류: ${String(e?.message || e).slice(0, 160)}`); });
  // v3.78: OS 보안 점검 — 데모(mock)면 데모 전용 보안 서비스(자식), live 면 격리 단위 · 설치 필요. 1분을 기다리지 않고 바로 맞춘다(자식 끄기 · 띄우기).
  try { ossecReconcileNow(); } catch (e) { console.warn(`[ossec] 길 다시 보기 오류: ${String(e?.message || e).slice(0, 160)}`); }
  await store.refresh().catch(() => {});
  res.json({ ...result, overridden: isDataSourceOverridden() });
});

// List registered vCenters (credentials redacted) + current data-source mode.
adminRouter.get('/vcenters', adminOnly, (req, res) => {
  // v2.590(감사 F1): 인증 실패로 **주기 수집을 멈춘** vCenter 를 목록이 말하게 정지 기록을 싣는다.
  // 판정에는 복호된 자격증명이 필요하다(credHash — 비밀번호를 고쳤으면 스스로 해제된다). 응답에는
  // 해시·비밀번호를 싣지 않는다(시각·횟수·사유만).
  let full = new Map();
  try { full = new Map((loadVcenterConfig().vcenters || []).map((v) => [v.id, v])); } catch { /* 목록은 그대로 */ }
  const withStop = (v) => {
    // 130회차(127 반증 — 재현): 목록은 **보기만** 한다(peekAuthStop). authStopFor 로 물으면 정지 기록 파일을 못 읽는 창에서 이 조회가 자격 지문의 탐침을 받아 간다 —
    //   이 목록은 비활성 · 점검중 · 엣지 위임 vCenter(이 포탈이 수집하지 않는다)까지 표시 순서대로 묻기 때문에, 탐침이 수집하지 않는 vCenter 로 가면 결과가 오지 않아
    //   직접 수집 vCenter 가 시한(10분)씩 기다렸다. 자격증명을 고친 경우의 표시는 같다(peek 도 기록과 자격이 다르면 null — 기록 정리는 주 폴러가 한다).
    const rec = full.has(v.id) ? vcAuthGuard.peekAuthStop(full.get(v.id)) : null;
    return rec ? { ...v, authStopped: authStopView(rec) } : v;
  };
  const all = sortByOrder(listRegistry());
  const allowed = scopedVcenterIds(req.user, store.get());
  const annotate = vcListAnnotator(req, allowed);
  if (!allowed) return res.json({ dataSource: getDataSource(), vcenters: all.map(withStop).map(annotate.row), ...annotate.extra, ...registryMark() }); // 저장된 표시 순서 적용
  const mine = all.filter((v) => allowed.has(v.id));
  res.json({ dataSource: getDataSource(), vcenters: mine.map(withStop).map(annotate.row), ...annotate.extra, scoped: true, omittedOutOfScope: all.length - mine.length, ...registryMark() });
});

/*
 * v3.107(vCenter 법인 전환 1단계 — docs/design/corp-federation-vcenter): '법인 등록분 대조' — 중앙 등록부 · 엣지가 올린 등록 요약 · 인벤토리 소유를 id 로 나란히.
 *   읽기 전용(동작 변화 없음). 게이트: 관리자 ∧ 전체 범위(전 법인 vCenter 가 한 목록이다) ∧ 관리자 판본(데모 계정에 실주소를 내리지 않는다).
 *   등록부 · 보관 파일을 못 읽으면 빈 대조(전부 '법인에만' · '중앙에만')를 내리지 않고 503.
 */
adminRouter.get('/vcenter-edge-registry', adminOnly, fleetWideOnly, (req, res) => {
  if (!isAdminDetailUser(req.user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '법인 등록분 대조는 관리자 판본에서만 볼 수 있습니다.' });
  let le = null; try { le = registryLoadError(); } catch { le = { readError: true }; }
  if (le) return res.status(503).json({ ok: false, code: 'registryUnreadable', reason: 'vCenter 등록부(vcenters.json)를 읽지 못해 대조할 수 없습니다.' });
  const er = edgeVcRegistryLoadError();
  if (er) return res.status(503).json({ ok: false, code: 'edgeVcRegistryUnreadable', reason: `엣지 등록 요약 보관 파일(edge-vc-registry.json)을 읽지 못했습니다(${er}).` });
  const r = currentCompare(Date.now());   // v3.109: 로컬 수집 프로세스를 아는 대조(승인 대기 판정)
  // v3.111 전환 절차 나 2단계(자동 + 중앙 관리자): 준비 엣지가 있는 '양쪽 등록' 행에 중앙 · 엣지 VM · 호스트 수와 판정을 나란히 싣는다(모르면 null — 0 이 아니다).
  { const snap = store.get(); const now = Date.now();
    for (const row of r.rows) {
      if (row.state !== 'both' || !row.prepAgent) continue;
      const c = centralCounts(snap, row.id); const e = edgeCounts(row.id, row.prepAgent, { now });
      row.counts = { central: { vms: c.vms, hosts: c.hosts }, edge: { vms: e.vms, hosts: e.hosts }, verdict: countVerdict(c, e) || '' };
    } }
  // 반증 4: 엣지 포탈에는 받은 요약이 없다(자기 등록부가 전부 '중앙 관리' 로 보였다) — 역할을 실어 화면이 안내로 바꾼다.
  const isEdge = !!String(config.agent?.centralUrl || '').trim();
  // v3.109: 엣지별 자동 등록 기본값 · 고를 수 있는 지역 · 법인. 엣지 포탈은 중앙에서 본 자기 등록(마지막 보내기 응답)을 함께.
  const dErr = edgeVcDefaultsLoadError();
  let push = null;
  if (isEdge) { try { push = vcRegistryPushStatus(); } catch { push = null; } }
  res.json({ ok: true, staleMs: EDGE_VC_STALE_MS, switchMs: SWITCH_MIN_MS, isEdge, ...r,
    defaults: dErr ? [] : listEdgeVcDefaults(), ...(dErr ? { defaultsUnreadable: dErr } : {}),
    regions: regionChoices(), datacenters: datacenterChoices(), ...(push ? { edgePush: push } : {}) });
});
/*
 * v3.108(법인 전환 2단계 — 전환 절차 가): 엣지 수집 항목을 '법인 관리' 로 전환 · 되돌림. 게이트는 대조 조회와 같다(관리자 판본 ∧ 전체 범위).
 *   전환은 미리 보기(dryRun)로 지워질 비밀번호 수를 먼저 보이고, 실행하면 항목마다 작업 기록 한 줄. 등록부를 못 읽으면 503.
 */
function corpWriteStatus(r) { return r.code === 'registry-unreadable' || r.code === 'registry-corrupt' ? 503 : r.code === 'not-corp' ? 404 : 400; }
adminRouter.post('/vcenter-edge-registry/convert', adminOnly, fleetWideOnly, (req, res) => {
  if (!isAdminDetailUser(req.user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '법인 관리 전환은 관리자 판본에서만 할 수 있습니다.' });
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (!Array.isArray(body.ids) || body.ids.some((x) => typeof x !== 'string')) return res.status(400).json({ ok: false, code: 'bad-ids', reason: 'ids(문자열 배열)가 필요합니다.' });
  let le = null; try { le = registryLoadError(); } catch { le = { readError: true }; }
  if (le) return res.status(503).json({ ok: false, code: 'registryUnreadable', reason: 'vCenter 등록부(vcenters.json)를 읽지 못해 전환하지 않았습니다.' });
  if (edgeVcRegistryLoadError()) return res.status(503).json({ ok: false, code: 'edgeVcRegistryUnreadable', reason: '엣지 등록 요약 보관 파일을 읽지 못해 전환하지 않았습니다.' });
  // v3.111: 전환 절차 나(중앙 직접 수집 항목)는 중앙 수집분의 수가 필요하다 — 실행도 미리 보기와 같은 판정을 다시 한다.
  // 반증 v3.111-V6: 실행은 미리 본 { id: 담당 엣지 } 에 묶는다 — 없으면(옛 화면 · 직접 호출) 실행하지 않고 미리 보기를 요구한다.
  const expect = body.expect && typeof body.expect === 'object' && !Array.isArray(body.expect) ? body.expect : null;
  if (body.dryRun !== true && !expect) return res.status(400).json({ ok: false, code: 'need-preview', reason: '먼저 미리 보기를 한 뒤 그 결과로 실행하세요(expect 없음).' });
  const r = convertToCorp(body.ids, { dryRun: body.dryRun === true, snapshot: store.get(), expect });
  if (!r.ok) return res.status(corpWriteStatus(r)).json(r);
  if (!r.dryRun && r.converted?.length) {
    // 항목마다 한 줄(중앙 관리자 이름 — 설계 '작업 기록에 항목마다 한 줄') · 전 → 후 값(비밀은 '지움' 여부만).
    const n = (x) => (x == null ? '—' : x);
    logAuditMany(r.converted.map((c) => ({ user: req.user?.username, action: c.from === 'direct' ? 'vCenter 법인 관리로 전환(중앙 직접 수집에서)' : 'vCenter 법인 관리로 전환', target: c.id,
      detail: `관리 주체 중앙 → 법인(담당 엣지 ${c.agent}) · 수집 방식 ${c.from === 'direct' ? '중앙 직접 → 엣지 수집' : '엣지 수집 그대로'} · 중앙 계정 ${c.removeUsername ? '있음 → 지움' : '없음'} · 중앙 비밀번호 ${c.removePassword ? '있음 → 지움' : '없음'}${c.central ? ` · VM 중앙 ${n(c.central.vms)} / 엣지 ${n(c.edge?.vms)} · 호스트 중앙 ${n(c.central.hosts)} / 엣지 ${n(c.edge?.hosts)}` : ''}`, ip: req.ip || '' })));
    store.refresh().catch(() => {});
  }
  res.json(r);
});
adminRouter.post('/vcenter-edge-registry/revert', adminOnly, fleetWideOnly, (req, res) => {
  if (!isAdminDetailUser(req.user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '법인 관리 되돌림은 관리자 판본에서만 할 수 있습니다.' });
  const id = typeof req.body?.id === 'string' ? req.body.id : '';
  if (!id || id.length > 128) return res.status(400).json({ ok: false, reason: 'id 가 필요합니다.' });
  const r = revertToCentral(id);
  if (!r.ok) return res.status(corpWriteStatus(r)).json(r);
  logAudit({ user: req.user?.username, action: 'vCenter 중앙 관리로 되돌림', target: r.reverted.id, detail: `관리 주체 법인(담당 엣지 ${r.reverted.agent || '—'}) → 중앙 · 수집 방식은 엣지 수집 그대로(중앙 직접 수집은 계정 · 비밀번호를 다시 넣어야 합니다)`, ip: req.ip || '' });
  store.refresh().catch(() => {});
  res.json(r);
});
/*
 * v3.109(법인 전환 3단계 — 결정 V1 · V5): 엣지별 자동 등록 기본값 · 승인 대기 승인 · '법인에서 삭제됨' 확인하고 지우기. 게이트는 대조와 같다.
 */
const detailOnly = (req, res, what) => { if (isAdminDetailUser(req.user)) return false; res.status(403).json({ ok: false, error: 'forbidden', reason: `${what}는 관리자 판본에서만 할 수 있습니다.` }); return true; };
const registryGate = (res) => {
  let le = null; try { le = registryLoadError(); } catch { le = { readError: true }; }
  if (le) { res.status(503).json({ ok: false, code: 'registryUnreadable', reason: 'vCenter 등록부(vcenters.json)를 읽지 못해 바꾸지 않았습니다.' }); return true; }
  if (edgeVcRegistryLoadError()) { res.status(503).json({ ok: false, code: 'edgeVcRegistryUnreadable', reason: '엣지 등록 요약 보관 파일을 읽지 못해 바꾸지 않았습니다.' }); return true; }
  return false;
};
const placementStatus = (code) => (code === 'datacenter-unreadable' ? 503 : 400);
adminRouter.put('/vcenter-edge-registry/defaults/:agent', adminOnly, fleetWideOnly, (req, res) => {
  if (detailOnly(req, res, '엣지 자동 등록 기본값')) return;
  const agent = String(req.params.agent || '');
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (['region', 'datacenterId'].some((k) => b[k] != null && typeof b[k] !== 'string')) return res.status(400).json({ ok: false, reason: 'region · datacenterId 는 문자열입니다.' });
  // v3.111(V5): 자동 등록 = 그 엣지에 법인 · 지역이 둘 다 정해져 있음(별도 '자동' 칸 없음 — 옛 화면이 보내는 auto 는 무시). 둘 중 하나만은 저장하지 않는다.
  const region = String(b.region || '').trim();
  const bad = checkPlacement({ region, datacenterId: b.datacenterId });
  if (bad) return res.status(placementStatus(bad.code)).json({ ok: false, ...bad });
  const prev = listEdgeVcDefaults().find((d) => String(d.agent).toLowerCase() === agent.trim().toLowerCase()) || null;
  const r = setEdgeVcDefault(agent, { region, datacenterId: String(b.datacenterId || '').trim() }, { by: req.user?.username || '' });
  if (!r.ok) return res.status(r.code === 'unreadable' ? 503 : r.code === 'write-failed' ? 500 : r.code === 'full' ? 507 : 400).json(r);
  logAudit({ user: req.user?.username, action: '엣지 vCenter 자동 등록 기본값 저장', target: r.value.agent, detail: `지역 ${prev?.region || '—'} → ${r.value.region} · 법인 ${prev?.datacenterId || '—'} → ${r.value.datacenterId} — 이 엣지가 새로 등록하는 vCenter 는 자동으로 법인 관리 항목이 됩니다`, ip: req.ip || '' });
  res.json(r);
});
adminRouter.delete('/vcenter-edge-registry/defaults/:agent', adminOnly, fleetWideOnly, (req, res) => {
  if (detailOnly(req, res, '엣지 자동 등록 기본값')) return;
  const r = removeEdgeVcDefault(String(req.params.agent || ''));
  if (!r.ok) return res.status(r.code === 'not-found' ? 404 : r.code === 'unreadable' ? 503 : 500).json(r);
  logAudit({ user: req.user?.username, action: '엣지 vCenter 자동 등록 기본값 지움', target: String(req.params.agent || '').slice(0, 64), detail: '', ip: req.ip || '' });
  res.json(r);
});
adminRouter.post('/vcenter-edge-registry/approve', adminOnly, fleetWideOnly, (req, res) => {
  if (detailOnly(req, res, '법인 등록 승인')) return;
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (!Array.isArray(b.ids) || b.ids.some((x) => typeof x !== 'string') || typeof b.region !== 'string' || typeof b.datacenterId !== 'string') return res.status(400).json({ ok: false, code: 'bad-body', reason: 'ids(문자열 배열) · region · datacenterId(문자열)가 필요합니다 — 법인 · 지역을 정하고 승인합니다.' });
  if (registryGate(res)) return;
  const r = approveEdgeVc(b.ids, { region: b.region, datacenterId: b.datacenterId || '', dryRun: b.dryRun === true });
  if (!r.ok) return res.status(r.code === 'registry-unreadable' || r.code === 'registry-corrupt' ? 503 : placementStatus(r.code)).json(r);
  if (!r.dryRun && r.added.length) {
    for (const x of r.added) logAudit({ user: req.user?.username, action: 'vCenter 법인 관리 등록 승인', target: x.id, detail: `새 법인 관리 항목(비밀번호 없음) · 담당 엣지 ${x.agent} · 지역 ${b.region} · 법인 ${b.datacenterId}${r.dcFailed.some((d) => d.id === x.id) ? ' · 법인 배정 실패' : ''}`, ip: req.ip || '' });
    store.refresh().catch(() => {});
  }
  res.json(r);
});
// 반증 3: 승인 대기 거절 · 거절 풀기 — 자동 등록이 그 id 를 만들지 않는다(엣지 등록은 그대로 · 대조에 '거절함').
adminRouter.post('/vcenter-edge-registry/dismiss', adminOnly, fleetWideOnly, (req, res) => {
  if (detailOnly(req, res, '승인 대기 거절')) return;
  const id = typeof req.body?.id === 'string' ? req.body.id : '';
  if (!id || id.length > 128 || (req.body?.undo != null && typeof req.body.undo !== 'boolean')) return res.status(400).json({ ok: false, reason: 'id(문자열)가 필요합니다.' });
  if (registryGate(res)) return;
  const r = dismissEdgeVc(id, { undo: req.body?.undo === true });
  if (!r.ok) return res.status(r.code === 'unreadable' ? 503 : r.code === 'write-failed' ? 500 : 409).json(r);
  logAudit({ user: req.user?.username, action: r.dismissed ? 'vCenter 승인 대기 거절' : 'vCenter 승인 대기 거절 풀기', target: r.id, detail: `엣지 ${r.agent}`, ip: req.ip || '' });
  res.json(r);
});
adminRouter.post('/vcenter-edge-registry/remove-deleted', adminOnly, fleetWideOnly, (req, res) => {
  if (detailOnly(req, res, '법인에서 삭제된 항목 지우기')) return;
  const id = typeof req.body?.id === 'string' ? req.body.id : '';
  if (!id || id.length > 128) return res.status(400).json({ ok: false, reason: 'id 가 필요합니다.' });
  if (registryGate(res)) return;
  const r = removeCorpDeleted(id);
  if (!r.ok) return res.status(r.code === 'registry-unreadable' || r.code === 'registry-corrupt' ? 503 : 409).json(r);
  logAudit({ user: req.user?.username, action: 'vCenter 법인에서 삭제됨 확인 후 지움', target: r.removed.id, detail: `담당 엣지였던 ${r.removed.agent || '—'} · ${capStr(r.removed.name, 80)}`, ip: req.ip || '' });
  store.refresh().catch(() => {});
  res.json(r);
});
// 반증 1: 걷어낸 · 이름을 바꾼 엣지의 옛 요약 지우기(요약은 비밀 없는 사본 — 그 엣지가 살아 있으면 다음 주기에 다시 온다). 감사 기록.
adminRouter.delete('/vcenter-edge-registry/:agent', adminOnly, fleetWideOnly, (req, res) => {
  if (!isAdminDetailUser(req.user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '법인 등록분 대조는 관리자 판본에서만 다룰 수 있습니다.' });
  const agent = String(req.params.agent || '');
  if (!agent || agent.length > 64) return res.status(400).json({ ok: false, reason: '엣지 이름이 필요합니다(64자 이하).' });
  const r = removeEdgeVcRecord(agent);
  if (!r.ok) return res.status(r.code === 'not-found' ? 404 : r.code === 'unreadable' ? 503 : 500).json(r);
  logAudit({ user: req.user?.username, action: '엣지 vCenter 요약 기록 지움', target: r.removed.agent, detail: `vCenter ${r.removed.count}건 · 마지막 수신 ${r.removed.recvAt ? new Date(r.removed.recvAt).toISOString() : '—'}`, ip: req.ip || '' });
  res.json(r);
});

// Register a new vCenter, then trigger a re-poll.
adminRouter.post('/vcenters', adminOnly, fleetWideOnly, textFields('host', 'name', 'username', 'password', 'id'), async (req, res) => {
  const result = addVcenter(req.body || {});
  if (!result.ok && result.code === 'registry-unreadable') return unreadable503(res, result);   // 118회차
  if (result.ok) store.refresh().catch(() => {});
  res.status(result.ok ? 201 : 400).json(result);
});

// Update an existing vCenter (omit password to keep it), then re-poll.
adminRouter.put('/vcenters/:id', adminOnly, async (req, res) => {
  if (denyVcOutOfScope(req, res, req.params.id)) return;
  const result = updateVcenter(req.params.id, req.body || {});
  if (!result.ok && result.code === 'registry-unreadable') return unreadable503(res, result);   // 118회차
  if (result.ok) store.refresh().catch(() => {});
  res.status(result.ok ? 200 : 400).json(result);   // v3.108 법인 관리 잠금(corp-locked)도 400 본문 — 화면이 사유를 보인다
});

// Remove a vCenter, then re-poll.
adminRouter.delete('/vcenters/:id', adminOnly, async (req, res) => {
  if (denyVcOutOfScope(req, res, req.params.id)) return;
  const result = removeVcenter(req.params.id);
  if (!result.ok && result.code === 'registry-unreadable') return unreadable503(res, result);   // 118회차
  // v3.111(설계 정렬 V19): 법인 관리 항목은 중앙에서 지우지 않는다(설계 '할 수 있는 일' 에 삭제 없음) — 법인이 지우면 '법인에서 삭제됨' 확인으로만 지운다.
  //   (v3.109 의 '중앙에서 지우면 거절 목록에 넣기' 는 이 길이 막혀 필요 없어졌다.)
  if (!result.ok && result.code === 'corp-managed') return res.status(409).json({ ok: false, code: 'corp-managed', reason: CORP_DELETE_REASON });
  if (result.ok) store.refresh().catch(() => {});
  res.status(result.ok ? 200 : 404).json(result);
});

// Test connectivity to a vCenter (new entry or a saved one by id).
adminRouter.post('/vcenters/test', adminOnly, async (req, res) => {
  // v2.607: 범위 계정은 저장된 범위 안 vCenter 만 시험한다(새 항목 시험은 등록과 같은 전 법인 동작 — 403).
  // 전체 점검 2회차 V-1: 새 항목 시험은 등록(fleetWideOnly — POST 는 조회 ∧ 쓰기 전체)과 같은 판정. 조회만 보면 쓰기만 줄인 관리자가 새 항목(임의 호스트)을 시험했다.
  if (!isFullReadWriteScope(req.user, store.get())) {
    const id = String((req.body || {}).id || '');
    const read = scopedVcenterIds(req.user, store.get());
    if (!id) return res.status(403).json(read ? { ok: false, error: 'forbidden', reason: '새 vCenter 연결 테스트는 전체 범위(vCenter 제한 없는) 계정만 할 수 있습니다.' } : { ok: false, error: 'forbidden', reason: WRITE_SCOPE_PARTIAL_REASON, writeScope: 'partial' });
    if (denyVcOutOfScope(req, res, id)) return;   // 전체 점검 7회차: 저장 항목 시험(저장 비밀로 접속)도 조회 밖 404 → 쓰기 밖 403
    // v2.630 AUTHZ2630-02: 범위 계정의 테스트는 저장된 접속처(host·port)로만 — body.host 로 바꿔 임의 호스트를 두드리지 못하게.
    return res.json(scopeTlsOffer(await testConnection(req.body || {}, { pinSavedHost: true }), req.user));
  }
  res.json(scopeTlsOffer(await testConnection(req.body || {}), req.user));
});

// 등록된 모든 vCenter 연결을 병렬로 한 번에 테스트(느린 1곳이 전체를 막지 않게 per-vCenter 독립).
// ?only=enabled 면 '수집 사용'인 것만. 실패 시 중계 경로(TCP·TLS·HTTP) 단계 진단을 자동 첨부해
// 'TCP부터 안 됨(경로/방화벽)' vs 'TCP는 되는데 TLS만 막힘(HAProxy backend 끊김)'을 바로 구분.
adminRouter.post('/vcenters/test-all', adminOnly, async (req, res) => {
  const onlyEnabled = String(req.query.only || (req.body || {}).only || '') === 'enabled';
  const withRelay = String(req.query.relay || (req.body || {}).relay || 'true') !== 'false';
  let list = sortByOrder(listRegistry());
  // 전체 점검 7회차: 저장 비밀로 접속하는 시험이라 쓰기 범위 안만(writeScopedVcenterIds — 조회 범위와의 교집합 · 둘 다 무제한이면 null). 던지면 빈 목록.
  let allowedAll;
  try { allowedAll = writeScopedVcenterIds(req.user, store.get()); } catch { allowedAll = new Set(); }
  const totalRegistered = list.length;
  if (allowedAll) list = list.filter((v) => allowedAll.has(v.id));   // v2.607: 범위 안만
  const omittedOutOfScope = totalRegistered - list.length;
  if (onlyEnabled) list = list.filter((v) => v.enabled !== false);
  const results = await Promise.all(list.map(async (vc) => {
    const r = scopeTlsOffer(await testConnection({ id: vc.id }).catch((e) => ({ ok: false, reason: e.message })), req.user);
    const base = { id: vc.id, name: vc.name, host: vc.host, enabled: vc.enabled !== false, collectMode: vc.collectMode || 'direct', ...r };
    // 실패 시에만 경로 진단(짧은 6s 단계 타임아웃, 병렬) — 어디서 막혔는지 즉시 노출.
    if (!r.ok && withRelay) base.relay = await probeRelayPath(vc.host, { timeoutMs: 6000 }).catch(() => null);
    return base;
  }));
  res.json({ ok: true, testedAt: Date.now(), total: results.length, okCount: results.filter((r) => r.ok).length, results, ...(allowedAll ? { scoped: true, omittedOutOfScope } : {}) });
});

// vCenter display order (applies to every "vCenter 선택" list in the web).
adminRouter.get('/vcenter-order', adminOnly, (req, res) => {
  const allowed = scopedVcenterIds(req.user, store.get());
  const order = allowed ? getOrder().filter((id) => allowed.has(id)) : getOrder();
  const rank = new Map(order.map((id, i) => [id, i]));
  // Return all registered vCenters in saved order; unsaved ones appended.
  const list = listRegistry().filter((v) => !allowed || allowed.has(v.id)).map((v) => ({ id: v.id, name: v.name, region: v.location?.region || '' }));
  list.sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 1e9) - (rank.has(b.id) ? rank.get(b.id) : 1e9));
  res.json({ order, vcenters: list, ...unreadMark(orderWriteRefusal() || registryWriteRefusal()) });   // 118회차: 순서 · 등록부를 못 읽은 동안의 조회 표지
});
adminRouter.put('/vcenter-order', adminOnly, fleetWideOnly, (req, res) => {
  // v2.618(WEB-2): 빈 순서는 명시적 초기화({clear:true})일 때만 — 화면이 조회에 실패한 상태에서 저장하면 전 포탈 순서가 지워졌다.
  const body = req.body || {};
  const ids = Array.isArray(body.order) ? body.order.filter((x) => String(x ?? '').trim()) : [];
  if (!ids.length && body.clear !== true) return res.status(400).json({ ok: false, reason: '빈 순서는 저장하지 않습니다 — 순서를 초기화하려면 clear:true 를 보내세요.' });
  { const ref = orderWriteRefusal(); if (ref) return unreadable503(res, ref); }   // 118회차: 읽히지 않는 순서 파일을 보존본 없이 덮지 않는다
  res.json({ ok: true, order: saveOrder(ids) });
});
}

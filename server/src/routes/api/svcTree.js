/**
 * routes/api/svcTree.js — 서비스 인벤토리 '서비스 트리'(vCenter 폴더 그대로 + 포탈에서 고친 것). 설계 docs/design/svc-inventory-vcenter-tree/README.md(2026-12-22 컨펌).
 *   GET  /tools/svc-inventory/tree           본 화면(폴더 줄 · 합계 · 켠 추가 자료만)
 *   GET  /tools/svc-inventory/tree/devices   고른 서비스에 든 장비(vc · k) 또는 법인 하나에 든 장비(corp)
 *   GET  /tools/svc-inventory/tree/find      장비 이름이 맞는 폴더(corp = 그 법인 안에서만)
 *   GET  /tools/svc-inventory/tree.csv       장비 한 줄씩(본 화면에 보이는 것 · corp = 그 법인만)
 *   GET  /tools/svc-inventory/tree/settings  설정(쓰기 계정 — 뺀 폴더 · '바꾼 곳' 까지)
 *   GET  /tools/svc-inventory/tree/own       설정에서 고른 폴더 바로 아래의 장비
 *   GET  /tools/svc-inventory/tree/search    찾아서 넣기(같은 법인의 장비만)
 *   POST /tools/svc-inventory/tree/op        쓰기 — **포탈에만** 저장한다(vCenter 에는 아무것도 보내지 않는다)
 * 규칙: 범위 밖 vCenter 는 처음부터 뺀다(조회 밖 404 → 쓰기 밖 403) · '같은 법인' 은 찾기와 넣기 두 곳 모두 여기서 막는다 · 주소(iDRAC · 서비스 IP)는 전체 범위 관리자만 보고 찾는다 ·
 *   볼 수 없는 값은 '맞은 말' 계산에도 들어가지 않는다 · 조회 범위 밖 장비의 기록은 내 폴더에 들어 있어도 줄 · 수 · 순서 어디에도 드러내지 않는다(seesOf) · 장비를 빼고 되돌리는 것도 그 장비의 vCenter 쓰기 권한을 본다(shutOut) · 물리 서버 키 · 이름 가림은 서비스 인벤토리의 것 하나(svcInventory.js pubKey · maskName)를 쓴다.
 * 입력(장비 · 백업 · 장애 · 사용률)은 서비스 인벤토리의 입력 수집 하나(sharedGather)를 같이 쓴다 — 여기서 새로 모으는 것은 GPU 값과 OS 접속 주소뿐이고 vCenter 왕복은 없다.
 */
import { createHash } from 'node:crypto';
import { requirePerm, requireRole } from '../../auth/auth.js';
import { scopedVcenterIds, inUserScope, inUserWriteScope, writeScopedVcenterIds } from '../../auth/scope.js';
import { isDemoGuest, isAdminDetailUser } from '../../auth/demoGuest.js';
import { config } from '../../config.js';
import { store } from '../../store.js';
import { memoJson, scopeKey } from './shared.js';
import { logAudit } from '../../audit.js';
import { auditChangeFields } from '../../auditChange.js';
import { todayStamp } from '../../util/dayKey.js';
import { csvLine, CSV_BOM } from '../../util/csv.js';
import { acquireExport } from '../../util/exportBusy.js';
import { drainGeneratorSliced } from '../../util/timeSlice.js';
import { scopeSig } from '../../util/scopeSig.js';
import { storeUnreadReason, storeResetRefusal } from '../../util/storeUnreadReason.js';
import { codeOf503 } from '../../util/persistent503.js';
import { textFields, stripCoercionTraps } from '../../util/coercionTrap.js';
import { getDatacenterAssign, datacenterChoices, datacentersLoadError, sameCorp } from '../../datacenter/store.js';
import { indexOsHosts, pickOsEntry } from '../../bmusage/targets.js';
import { searchMembers, parseTokens } from '../../bmfolders/build.js';
import { sharedGather, sharedInputRev, vmKeyOf, vmAliasKeys, pubKey, keyMask, keyResolverFor, maskName, visibleOrder, corpWriteAccess, knownCorpsOf, backupMetaFor } from './svcInventory.js';
import { hwLookupFactory } from './bmFolders.js';
import { hostKeyOf } from '../../servicemap/build.js';
import { MAX_DEPTH, namePath, overlayOf, depthOf } from '../../svctree/build.js';
import { prepareSteps, forestSteps, physGpuIndex, changesOf, whereIs, deviceOf, deviceState, recordKeys, originOf, seesRec } from '../../svctree/forest.js';
import { parseExtra, treeView, settingsView, devicesUnder, inView, deviceRow, sortDevices, topOf, searchVms, splitWords, statusOf } from '../../svctree/view.js';
import { corpGroups, corpsView, devicesOfCorp, fileWord } from '../../svctree/corps.js';
import * as ops from '../../svctree/ops.js';
import { LIMITS, CHANGED, isFolderKey, followVcenter, lastGuidOf, peekStore, storeRev, viewToken, changedSince, storeLoadError, storeSaveError, mutate, undo, undoTarget, flushStore, resetCorrupt } from '../../svctree/store.js';

const toolsPerm = requirePerm('tools');
const csvPerm = requirePerm('data.csv');
const writeRole = requireRole('admin', 'operator');
const t = (v) => (typeof v === 'string' ? v.trim() : '');
const WHAT = '서비스 트리 저장소';
const writerOk = (u) => ['admin', 'operator'].includes(u?.role) && !isDemoGuest(u);
const canWriteVc = (u, snap, vc) => writerOk(u) && !corpWriteAccess(u, snap, vc);
const fleetAdmin = (u, snap) => { try { return isAdminDetailUser(u) && !scopedVcenterIds(u, snap) && !writeScopedVcenterIds(u, snap); } catch { return false; } };

// ───────── 입력 · 트리(세대마다 한 번) ─────────
const PREP_MS = 60_000;   // 같은 입력이어도 GPU 값은 따로 돈다 — 이만큼 지나면 다시 만든다
let _prep = { g: null, at: 0, p: null };
const listOf = (fn) => { try { const v = fn(); return Array.isArray(v) ? v : []; } catch { return []; } };
async function makePrep(snap, g) {
  const [{ getAllPhysicalGpu }, { getGuestGpuVms }, { loadGpuGuestSettings }, { listBmServersRaw }, hwOf] = await Promise.all([
    import('../../gpu/physicalStore.js'), import('../../gpu/store.js'), import('../../gpu/settings.js'), import('../../bmstor/registry.js'), hwLookupFactory().catch(() => () => null)]);
  const bmAll = g.members.filter((m) => m.kind === 'bm'); const bms = bmAll.filter((m) => m.corp);
  const osIx = indexOsHosts(listOf(listBmServersRaw), { includeAddrOnly: true });
  const osHost = new Map(); for (const m of bms) { const h = t(pickOsEntry(osIx, { regHost: m.mgmtHost, name: m.name, vc: m.corp }).entry?.host); if (h) osHost.set(m.key, h); }
  const guest = new Map(listOf(getGuestGpuVms).map((x) => [String(x.vmId), x.utilNA ? null : x.utilPct ?? null]));
  const mgmt = new Map(); const gpuBox = new Set();
  for (const m of bms) { const h = hwOf(m); const a = t(m.mgmtHost) || t(h?.mgmt); if (a) mgmt.set(m.key, a); if (Array.isArray(h?.inv?.gpus) && h.inv.gpus.length) gpuBox.add(m.key); }
  const gpuEvery = (() => { try { return Number(loadGpuGuestSettings().pollIntervalMs) || 0; } catch { return 0; } })();
  const prep = await drainGeneratorSliced(prepareSteps({
    snap, bms, bmAll, uuidUnread: g.uuidUnreadCorps, bmHeld: new Set([...g.bmHeldKeys, ...bmAll.filter((m) => !m.corp).flatMap((m) => [m.key, ...(m.aliasKeys || [])])]), vmKeyOf, vmAliasKeys, backupOfVm: g.backupOfVm, unread: g.unreadCorps, gpuOfVm: (vm) => guest.get(String(vm.id)),
    gpuOfBm: physGpuIndex(listOf(getAllPhysicalGpu), bms, (m) => osHost.get(m.key) || '', { staleMs: gpuEvery ? gpuEvery * 3 + 60_000 : Infinity }), hasGpuBm: (m) => gpuBox.has(m.key), refreshMs: config.contentionRefreshMs,
  }));
  // 계산하는 사이 새 스냅샷이 나왔으면 따라가지 않는다 — 옛 폴더 이름 · 자리로 되돌려 적는다(새 것은 follow.js 가 이미 따라갔거나 다음 준비가 따라간다)
  if (store.get() === snap) for (const e of prep.vcs.values()) followVcenter(e.id, e.base);
  for (const e of prep.vcs.values()) if (!e.base.guid) e.base.lastGuid = lastGuidOf(e.id);
  return Object.assign(prep, { osHost, mgmt, faultOf: (k) => { const h = g.hostByKey.get(k); return h ? h.faults ?? null : null; } });
}
async function prepFor(snap) {
  const g = await sharedGather(snap); const now = Date.now();
  if (_prep.g !== g || now - _prep.at > PREP_MS) { const p = makePrep(snap, g); _prep = { g, at: now, p }; p.catch(() => { if (_prep.p === p) _prep = { g: null, at: 0, p: null }; }); }
  return { g, prep: await _prep.p };
}
const FOREST_MAX = 6; const _forest = new Map();   // `${저장소 세대}|${범위}` → { prep, p } — 새 세대가 들어오면 옛 세대는 버린다
async function stateOf(user, snap) {
  const before = viewToken(); const { g, prep } = await prepFor(snap); const allowed = scopedVcenterIds(user, snap); const rev = storeRev();
  // 준비하는 사이 vCenter 를 새로 깐 수집이 들어왔으면(고유 번호가 다르다) 이 모양은 옛것이다 — 준비 전의 번호를 준다: 새 번호를 주면 옛 폴더 이름을 보고 누른 것이 같은 ref 의 다른 폴더에 쓰인다
  const late = [...prep.vcs.values()].some((e) => e.base.mode === 'list' && e.base.guid && lastGuidOf(e.id) && lastGuidOf(e.id) !== e.base.guid); const token = late ? before : viewToken(); const key = `${rev}|${scopeSig(allowed)}`;
  for (const [k, v] of _forest) if (v.prep !== prep || v.rev !== rev) _forest.delete(k);
  let e = _forest.get(key);
  if (!e) {
    e = { prep, rev, p: drainGeneratorSliced(forestSteps(prep, peekStore(), { allowed, unread: g.unreadCorps, hold: g.corpHold })) }; _forest.set(key, e);
    e.p.catch(() => _forest.delete(key)); while (_forest.size > FOREST_MAX) _forest.delete(_forest.keys().next().value);
  }
  const admin = isAdminDetailUser(user); const hide = !!allowed;
  const nameOf = (d) => (d.kind === 'bm' ? maskName(d.m, admin, hide) : d.name); const keyOf = (d) => (d.kind === 'bm' ? pubKey(d.key, keyMask(admin, hide)) : d.key);
  return { g, prep, rev, token, forest: await e.p, allowed, admin, hide, showAddr: admin && !hide, nameOf, keyOf };
}
/** 그 기록을 이 계정이 볼 수 있는가 — 판정은 숲과 한 벌(forest.js seesRec). */
const seesOf = (S) => seesRec(S.prep, S.allowed);
/** 이 계정이 바꿀 수 없는 vCenter 인가. 등록이 풀린 vCenter(스냅샷에도 등록부에도 없음)는 막지 않는다 — 막으면 거기 넣어 둔 장비를 아무도 되찾지 못한다. */
function shutOut(user, snap, id) {
  if (!id) return false;
  if ((snap?.vcenters || []).some((v) => t(v.id) === id)) return !!corpWriteAccess(user, snap, id);
  const known = knownCorpsOf(snap); return !(known && !known.has(id) && !scopedVcenterIds(user, snap) && !writeScopedVcenterIds(user, snap));
}
/** '바꾼 곳' 한 vCenter 몫 — 그 계정에 보이는 이름 · 키로 바꾼 뒤 정렬된 줄 전부. */
function changesFor(x, S, data) {
  const assign = getDatacenterAssign(); const corpUnread = !!datacentersLoadError();   // 법인 배정을 못 읽는 동안에는 '다른 법인의 장비' 라고 하지 않는다
  const mask = (c) => {
    if (c.t !== 'bm') return c;
    const rec = data.bms[c.key]; const d = deviceOf(S.prep, 'bm', c.key, rec);
    const m = d ? d.m : { kind: 'bm', key: c.key, name: rec?.name || '(이름 모름)', serviceTag: c.key.startsWith('st:') ? c.key.slice(3) : '', nameIsAddr: rec?.addr === true };
    return { ...c, key: pubKey(c.key, keyMask(S.admin, S.hide)), name: maskName(m, S.admin, S.hide) };
  };
  return changesOf(x, data, S.prep, S.forest, { bmSure: !S.g.bmBlocked, allowed: S.allowed, sameCorp: (a, b) => a === b || corpUnread || sameCorp(assign[a], assign[b]), mask });
}
/** 이 계정이 그 장비를 바꿀 수 없는가 — id = 장비의 원래 vCenter. 어디 것인지 모르면(''), 범위가 있는 계정은 바꾸지 못한다. */
const noTouch = (user, snap, id) => (id ? shutOut(user, snap, id) : !!(scopedVcenterIds(user, snap) || writeScopedVcenterIds(user, snap)));
/**
 * 되돌리면 놓이거나 빠지는 장비를 이 계정이 지금도 그렇게 할 수 있는가 — 넣기 · 빼기와 같은 판정(장비의 원래 vCenter 쓰기 권한 · 같은 법인). 안 되면 { status, error, reason }.
 *   off = 되돌리려는 쓰기를 하기 **전에 이미** 다른 법인이던 자리(keepFor) — 새로 넣는 것이 아니라 있던 자리로 돌아간다. 막으면 그 장비 한 대 때문에 함께 지운 이름 · 자리까지 되찾지 못한다.
 */
function undoDenied(user, snap, S, { places, off }) {
  const assign = getDatacenterAssign(); const memo = new Map(); const shut = (id) => { if (!memo.has(id)) memo.set(id, noTouch(user, snap, id)); return memo.get(id); };
  for (const p of places) {
    const o = originOf(S.prep, p.kind, p.key, p.rec);
    if (shut(o)) { const d = o ? corpWriteAccess(user, snap, o) : null; return { status: d?.status || 404, error: d?.status === 403 ? 'forbidden' : 'not_found', reason: d?.reason || '되돌릴 장비를 찾지 못했습니다. 화면을 새로 고쳐 주세요.', ...codeOf503(d || {}) }; }
    if (p.back && o && o !== p.back && !sameCorp(assign[o], assign[p.back]) && !off?.has(`${p.kind}|${p.key}`)) return { status: 409, error: 'undo-changed', reason: datacentersLoadError() ? '법인 목록을 읽지 못해 같은 법인의 장비인지 확인할 수 없습니다. 잠시 뒤 다시 되돌려 주세요.' : '되돌릴 수 없습니다 — 그 사이 장비의 법인이 바뀌었습니다. 같은 법인의 장비만 넣을 수 있습니다.' };
  }
  return null;
}
/** 고친 뒤의 트리에 새 겹침(같은 이름 · 고리 · 단계)이 생기는가 — 되돌리기 두 곳(되돌리기 단추 · '바꾼 곳' 한 줄)이 저장 직전에 본다. once = 되돌리려는 쓰기를 하기 전의 겹침. */
const clashCheck = (S, once = null) => (d, prev) => {
  for (const id of d.touched()) {
    const base = S.prep.vcs.get(id)?.base; if (!base) continue;
    const plain = overlayOf(base, null); let vcTop = 0; for (const n of base.nodes.keys()) vcTop = Math.max(vcTop, depthOf(plain, n));
    const why = ops.clashText(overlayOf(base, prev.vcs[id]), overlayOf(base, d.rec(id)), vcTop, once?.[id]); if (why) return { error: why, status: 409, code: 'undo-changed' };
  }
  return null;
};
/** 되돌릴 때 견줄 것 — 이 쓰기를 하기 **전**의 겹침(그 vCenter)과 이미 다른 법인이던 장비의 자리(mutate 의 keep). */
const keepFor = (S, x) => (diff) => {
  const assign = getDatacenterAssign(); const off = new Set();
  for (const [m, , key, was] of diff) { if ((m !== 'vms' && m !== 'bms') || !was) continue; const kind = m === 'vms' ? 'vm' : 'bm'; const o = originOf(S.prep, kind, key, was); if (o && o !== was.vc && !sameCorp(assign[o], assign[was.vc])) off.add(`${kind}|${key}`); }
  return { clash: { [x.id]: ops.clashOf(x.tree) }, off };
};
/** 감사 기록의 [전, 후] — 바뀐 자리 앞 20곳(auditChangeFields 에 그대로 넘긴다). */
function auditSides(diff = []) {
  const a = {}; const b = {}; const bare = (v) => { if (!v) return undefined; const { at: _at, by: _by, ...o } = v; return o; };
  for (const [m, , k, was, now] of diff.slice(0, 20)) { const id = `${m} ${k}`.slice(0, 200); const p = bare(was); const q = bare(now); if (p) a[id] = p; if (q) b[id] = q; }
  return [a, b];
}
export function _resetSvcTreeForTest() { _prep = { g: null, at: 0, p: null }; _forest.clear(); }

// ───────── 응답 틀 ─────────
function unreadable(res) {
  const e = storeLoadError(); if (!e) return false;
  res.status(503).json({ ok: false, error: 'registryUnreadable', reason: storeUnreadReason(e, WHAT) || `${WHAT}(svc-tree.json)를 읽지 못했습니다 — ${e.main}. 빈 트리로 시작하지 않습니다(백업에서 복원하거나, 전체 범위 관리자가 설정 화면에서 초기화할 수 있습니다).`, ...(e.readError ? {} : { corrupt: true }) });
  return true;
}
const fail = (res, e) => { if (!res.headersSent) res.status(500).json({ ok: false, reason: String(e?.message || e).slice(0, 300) }); };
const notFound = (res, reason = '그 폴더를 찾지 못했습니다. 화면을 새로 고쳐 주세요.') => res.status(404).json({ ok: false, error: 'not_found', reason });
const viewOf = (q) => ({ view: q.view === 'vm' || q.view === 'bm' ? q.view : 'all', off: q.off !== '0' });
const cacheKey = (req, snap, C) => `${scopeKey(req.user, snap)}|w${writerOk(req.user) ? scopeSig(writeScopedVcenterIds(req.user, snap)) : '-'}|${isAdminDetailUser(req.user) ? 'a' : 'u'}|r${storeRev()}|i${sharedInputRev()}|s${storeSaveError() ? 1 : 0}|c${C.sig}`;
/**
 * 법인 묶음의 재료 — 요청마다 **한 번만** 읽는다(묶음 · 캐시 열쇠 · 응답의 판이 같은 값을 쓴다). sig = 배정 · 순서 · 이름 · 읽기 실패를 모두 넣은 서명 — 설정에서 법인을 바꾸면 옛 묶음이 나가지 않는다.
 *   못 읽음은 앞뒤로 두 번 본다: 읽는 사이에 되살아나거나 끊기면 빈 목록이 '법인이 없는 포탈' 로 보인다.
 */
function corpInput() {
  const bad = !!datacentersLoadError(); let choices = datacenterChoices(); let assign = getDatacenterAssign(); const unread = bad || !!datacentersLoadError(); if (unread) { choices = []; assign = {}; }
  const sig = createHash('sha256').update(JSON.stringify([unread, choices.map((c) => [c.id, c.name]), Object.entries(assign).sort((a, b) => (a[0] < b[0] ? -1 : 1))])).digest('hex').slice(0, 16);
  return { unread, choices, assign, sig };
}
const corpsOf = (C, forest) => corpGroups(forest.list, { ...C, same: sameCorp });
/** 요청이 고른 법인 — { list: 볼 vCenter, g: 묶음 | null }. 그 법인이 이 계정에 보이지 않으면(없거나 · 범위 밖이거나 · 목록을 못 읽음) null = 404. */
function pickCorp(q, C, forest) { const id = t(q.corp); if (!id) return { list: forest.list, g: null }; const g = corpsOf(C, forest).groups.find((y) => y.id === id); return g ? { list: g.xs, g } : null; }
const noCorp = (res) => notFound(res, '그 법인을 찾지 못했습니다. 화면을 새로 고쳐 주세요.');
/**
 * 본 화면이 '위의 합계와 아래의 장비가 같은 때의 것인가' 를 보는 번호 — 저장소의 판 + **이 계정에 보이는 묶음** 의 서명(묶음만 바뀌어도 트리를 다시 받는다).
 *   C.sig 는 싣지 않는다 — 등록부 전체로 만든 값이라, 못 보는 vCenter 가 어느 법인인지 맞혀 볼 수 있다(그것은 밖으로 나가지 않는 캐시 열쇠에만 쓴다).
 */
const pageRev = (rev, cs) => `${rev}.${createHash('sha256').update(JSON.stringify([cs.unread, cs.groups.map((g) => [g.id, g.label, g.xs.map((x) => x.id)])])).digest('hex').slice(0, 16)}`;
const folderText = (x, k) => (k === '' ? '맨 위' : x.tree.nodes.get(k)?.name || '');

/** 같은 법인 — 그 vCenter 가 든 법인 묶음의 vCenter 전부(묶음에 없으면 그 하나). 조회 범위로 자른다. */
function corpOf(vc, snap, allowed) {
  const assign = getDatacenterAssign(); const dc = t(assign[vc]); const ids = (snap?.vcenters || []).map((v) => t(v.id)).filter(Boolean);
  const set = new Set(ids.filter((id) => (id === vc || sameCorp(assign[id], dc)) && (!allowed || allowed.has(id))));
  const name = dc ? datacenterChoices().find((d) => sameCorp(d.id, dc))?.name || '' : '';
  return { set, name: name || t((snap?.vcenters || []).find((v) => t(v.id) === vc)?.name) || vc, kind: name ? 'corp' : 'vc' };
}

export function registerSvcTree(api) {
  api.get('/tools/svc-inventory/tree', toolsPerm, async (req, res) => {
    if (unreadable(res)) return;
    const C = corpInput();
    await memoJson(req, res, 'svc-tree', async (snap) => {
      const { g, prep, rev, forest, allowed } = await stateOf(req.user, snap); const extra = parseExtra(req.query.extra); const cs = corpsOf(C, forest);
      return {
        ok: true, at: snap?.generatedAt || null, initial: snap?.initial === true, rev: pageRev(rev, cs), canSet: writerOk(req.user) && forest.list.some((x) => canWriteVc(req.user, snap, x.id)),
        ...treeView(forest, { extra, faultOf: prep.faultOf }), corps: corpsView(cs, { extra, faultOf: prep.faultOf, full: !allowed }), meta: { faults: g.faultsMeta, backup: backupMetaFor(g, allowed), unsaved: !!storeSaveError(), ...(g.bmBlocked ? { bmUnread: true } : {}) },
      };
    }, { extraKey: cacheKey(req, store.get(), C), genKey: `r${storeRev()}.i${sharedInputRev()}.c${C.sig}`, dropSuperseded: true });
  });

  api.get('/tools/svc-inventory/tree/devices', toolsPerm, async (req, res) => {
    try {
      if (unreadable(res)) return;
      const snap = store.get(); const { g, prep, rev, forest, allowed, nameOf, keyOf } = await stateOf(req.user, snap);
      const C = corpInput(); const byCorp = !!t(req.query.corp); const c = byCorp ? pickCorp(req.query, C, forest) : null; if (byCorp && !c) return noCorp(res);
      // 법인 줄 — 그 법인 전부를 한 번에(vCenter 마다 나눠 받으면 상한이 vCenter 마다 걸린다) · 소계에 든 장비만
      const x = byCorp ? null : forest.byId.get(t(req.query.vc)); const k = !byCorp && typeof req.query.k === 'string' ? req.query.k : ''; const all = c ? devicesOfCorp(forest.byId, c.g) : x ? devicesUnder(x, k) : null; if (!all) return notFound(res);
      const at = x || (c.g.xs.length === 1 ? c.g.xs[0] : null);   // 폴더가 한 vCenter 의 것일 때만 '어느 폴더에 몇 대' 를 센다 — 두 vCenter 에 같은 이름의 폴더가 있을 수 있다
      const extra = parseExtra(req.query.extra); const v = viewOf(req.query); const list = sortDevices(all.filter((y) => inView(y.d, v)), nameOf, keyOf);
      const where = new Map(); const hosts = new Set(); let on = 0; let os = 0; let bmN = 0;
      for (const y of list) { if (y.d.kind === 'bm') { bmN += 1; if (at) where.set(y.k, (where.get(y.k) || 0) + 1); } else { if (y.d.on) on += 1; if (y.d.hostKey) hosts.add(y.d.hostKey); os += y.d.usedGB ?? 0; } }
      res.json({
        ok: true, at: snap?.generatedAt || null, rev: pageRev(rev, corpsOf(C, forest)), ...(c ? { corp: c.g.id, path: [c.g.label] } : { vc: x.id, k, path: [x.name, ...namePath(x.tree, k)] }), total: list.length, limit: LIMITS.devices, vms: list.length - bmN,
        on, usedGB: Math.round(os * 10) / 10, hosts: hosts.size, where: [...where].map(([kk, n]) => ({ n, name: folderText(at, kk) })), top: extra.size ? topOf(list, nameOf) : undefined,
        rows: list.slice(0, LIMITS.devices).map((y) => deviceRow(y.d, { key: keyOf(y.d), name: nameOf(y.d), folder: folderText(y.x || x, y.k), extra, ...(c ? { vc: null, at: y.x.name } : { vc: x.id }), faultOf: prep.faultOf })), meta: { faults: g.faultsMeta, backup: backupMetaFor(g, allowed), ...(g.bmBlocked ? { bmUnread: true } : {}) },
      });
    } catch (e) { fail(res, e); }
  });

  // 본 화면 찾기 — 폴더 이름은 화면이 맞추고, 장비 이름이 맞는 폴더만 여기서 받는다(뺀 폴더의 장비는 나오지 않는다 · 이름은 그 계정에 보이는 이름)
  api.get('/tools/svc-inventory/tree/find', toolsPerm, async (req, res) => {
    try {
      if (unreadable(res)) return;
      const q = t(req.query.q).slice(0, LIMITS.tokenLen).toLowerCase(); if (!q) return res.json({ ok: true, q, hits: [], n: 0 });
      const { forest, nameOf } = await stateOf(req.user, store.get()); const of = pickCorp(req.query, corpInput(), forest); if (!of) return noCorp(res); const v = viewOf(req.query); const hits = []; let n = 0;
      for (const x of of.list) {
        const skip = new Set(x.roll.rows.filter((r) => r.underHidden || r.node.hidden).map((r) => r.k));
        for (const [k, o] of x.at) { if (skip.has(k)) continue; let c = 0; for (const d of [...o.bms, ...o.vms]) if (inView(d, v) && nameOf(d).toLowerCase().includes(q)) c += 1; if (c) { hits.push([x.id, k, c]); n += c; } }
      }
      res.json({ ok: true, q, hits, n });
    } catch (e) { fail(res, e); }
  });

  api.get('/tools/svc-inventory/tree.csv', toolsPerm, csvPerm, async (req, res) => {
    if (unreadable(res)) return;
    const lock = acquireExport('svc-tree-csv', req); if (!lock.ok) return res.status(lock.status).json(lock.body);
    try {
      const { prep, forest, nameOf, keyOf } = await stateOf(req.user, store.get()); const v = viewOf(req.query);
      const C = corpInput(); const c = pickCorp(req.query, C, forest); if (!c) return noCorp(res);
      // 맨 앞의 '법인' 칸 — 법인을 하나도 정하지 않은 포탈의 파일만 예전 그대로다
      const cs = corpsOf(C, forest); const corpText = new Map(cs.groups.flatMap((y) => y.xs.map((x) => [x.id, y.label]))); const corpCell = (x) => (cs.defined ? [corpText.get(x.id) || '읽지 못함'] : []);
      const ST = { on: '켜짐', off: '꺼짐', sus: '일시 중지', unk: '모름', ok: '정상', fault: '장애' }; const BK = { ok: '성공', fail: '실패·지연', never: '백업 전', off: '잡 꺼짐', cancel: '취소', none: '잡 없음' };
      const lines = [CSV_BOM + csvLine([...(cs.defined ? ['법인'] : []), 'vCenter', '폴더', '종류', '이름', '상태', 'OS · 모델', 'vCPU · 코어', '메모리 GB', '디스크 GB(할당)', '디스크 GB(사용)', '호스트', 'CPU %', '메모리 %', '디스크 MB/s', '네트워크 Mbps', 'GPU %', '백업', '장애', 'vCenter 상태'])];
      const VC = { ok: '정상', unread: '읽지 못함(마지막으로 읽은 값)', pending: '첫 수집 전', disabled: '수집 꺼짐(마지막으로 읽은 값)', nofold: '폴더를 읽지 못함' };   // 화면의 합계는 읽지 못한 vCenter 를 뺀다 — 표는 줄을 남기고 **그 장비의 원래 vCenter** 의 상태를 적는다(다른 vCenter 의 폴더로 옮겨 둔 장비)
      const mb = (n) => (n == null ? '' : Math.round((n / 1048576) * 100) / 100); const mbps = (n) => (n == null ? '' : Math.round(((n * 8) / 1e6) * 100) / 100); const gb = (n) => (n == null ? '' : Math.round((n / 1024) * 10) / 10);
      for (const x of c.list) for (const { d, k } of sortDevices((devicesUnder(x, '') || []).filter((y) => inView(y.d, v)), nameOf, keyOf)) {
        const isVm = d.kind === 'vm'; const flt = isVm ? (d.hostKey ? prep.faultOf(d.hostKey) : null) : d.faults;
        lines.push(csvLine([...corpCell(x), x.name, namePath(x.tree, k).join(' / '), isVm ? 'VM' : '물리 서버', nameOf(d), ST[statusOf(d)], isVm ? d.os : d.model, (isVm ? d.vcpu : d.cores) ?? '', isVm ? gb(d.memMB) : d.memGB ?? '', isVm && d.diskGB != null ? Math.round(d.diskGB * 10) / 10 : '', isVm ? d.usedGB ?? '' : '', isVm ? d.host : '',
          d.cpu ?? '', d.memPct ?? '', mb(d.io), mbps(d.net), d.hasGpu ? d.gpu ?? '모름' : '', isVm && d.backup !== undefined ? (Object.hasOwn(BK, String(d.backup)) ? BK[d.backup] : '모름') : '', flt == null ? '' : isVm ? `호스트 ${flt}` : flt, VC[deviceState(forest.byId, d, x)]]));
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8'); const day = todayStamp(); const word = c.g ? fileWord(c.g.label) : '';
      res.setHeader('Content-Disposition', `attachment; filename="svc-inventory-${day}.csv"${word ? `; filename*=UTF-8''${encodeURIComponent(`svc-inventory-${word}-${day}.csv`).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)}` : ''}`); res.send(lines.join('\r\n'));
    } catch (e) { fail(res, e); } finally { lock.release(); }
  });

  // ───────── 설정(쓰기 계정만 — 결정 18) ─────────
  const settingsGate = (req, res, vc) => {
    if (!writerOk(req.user)) { res.status(403).json({ ok: false, error: 'forbidden', reason: '서비스 인벤토리 설정은 쓰기 권한이 있는 계정만 열 수 있습니다.' }); return true; }
    if (vc === undefined) return false;
    const deny = corpWriteAccess(req.user, store.get(), vc); if (!deny) return false;
    res.status(deny.status).json({ ok: false, error: deny.status === 403 ? 'forbidden' : 'not_found', reason: deny.reason, ...codeOf503(deny) }); return true;
  };
  api.get('/tools/svc-inventory/tree/settings', toolsPerm, async (req, res) => {
    try {
      if (settingsGate(req, res) || unreadable(res)) return;
      const snap = store.get(); const S = await stateOf(req.user, snap); const data = peekStore(); const sees = seesOf(S);
      if (storeRev() !== S.rev) return res.status(409).json({ ok: false, error: CHANGED.code, reason: CHANGED.error });   // 계산하는 사이 저장소가 바뀌었다 — 섞인 모양을 주지 않는다
      const rows = S.forest.list.filter((x) => canWriteVc(req.user, snap, x.id)).map((x) => ({ x, ch: changesFor(x, S, data) })); const mine = new Set(rows.map(({ x }) => x.id));
      res.set('Cache-Control', 'no-store');
      res.json({
        ok: true, rev: S.token, at: snap?.generatedAt || null, unsaved: !!storeSaveError(), limits: { depth: MAX_DEPTH, name: LIMITS.name, batch: LIMITS.batch, changes: LIMITS.changeRows },
        // 다른 vCenter 의 폴더로 옮긴 VM 은 두 vCenter 의 '바꾼 곳' 에 모두 나온다 — 전체 수에는 한 번만 센다
        changesN: rows.reduce((a, { ch }) => a + ch.filter((c) => !(c.away && mine.has(c.away))).length, 0),
        vcs: rows.map(({ x, ch }) => ({ ...settingsView(x, data, sees), changesN: ch.length, changes: ch.slice(0, LIMITS.changeRows) })),
      });
    } catch (e) { fail(res, e); }
  });
  api.get('/tools/svc-inventory/tree/own', toolsPerm, async (req, res) => {
    try {
      const vc = t(req.query.vc); if (settingsGate(req, res, vc) || unreadable(res)) return;
      const S = await stateOf(req.user, store.get()); const x = S.forest.byId.get(vc); const list = x ? devicesUnder(x, typeof req.query.k === 'string' ? req.query.k : '', { own: true }) : null; if (!list) return notFound(res);
      const rows = sortDevices(list, S.nameOf, S.keyOf); const vms = rows.filter((y) => y.d.kind === 'vm'); const bms = rows.filter((y) => y.d.kind === 'bm');
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, rev: S.token, vmN: vms.length, bmN: bms.length, limit: LIMITS.devices, vms: vms.slice(0, LIMITS.devices).map(({ d }) => ({ key: d.key, n: d.name, os: d.os, vcpu: d.vcpu, mem: d.memMB, st: statusOf(d) })), bms: bms.slice(0, LIMITS.devices).map(({ d }) => ({ key: S.keyOf(d), n: S.nameOf(d), model: d.model })) });
    } catch (e) { fail(res, e); }
  });

  // 찾아서 넣기 — kind=bm|vm · vc · k(넣을 폴더) · q. 결과는 그 vCenter 가 든 법인의 장비만(다른 법인은 수도 알리지 않는다)
  api.get('/tools/svc-inventory/tree/search', toolsPerm, async (req, res) => {
    try {
      const vc = t(req.query.vc); if (settingsGate(req, res, vc) || unreadable(res)) return;
      const snap = store.get(); const S = await stateOf(req.user, snap); const x = S.forest.byId.get(vc); const k = typeof req.query.k === 'string' ? req.query.k : '';
      const vmKind = req.query.kind === 'vm';
      if (!x || !(k === '' ? vmKind : x.tree.nodes.has(k) && !x.tree.nodes.get(k).removed)) return notFound(res);
      const corp = corpOf(vc, snap, S.allowed); const tokens = parseTokens(splitWords(req.query.q)); const multi = corp.set.size > 1; const vcName = (id) => (multi ? S.forest.byId.get(id)?.name || id : undefined);
      const at = (d) => { const w = whereIs(S.forest, d.key); return !w || (d.kind === 'vm' && w.k === '' && w.vc === d.vc) ? null : { p: w.path, ...(w.vc !== vc ? { vc: w.vcName } : {}), ...(w.hidden ? { hidden: true } : {}) }; };
      const here = (d) => { const p = S.forest.placeOf.get(d.key); return !!p && p.vc === vc && p.k === k; };
      let total; let rows; let hits;
      if (vmKind) {
        const devs = [...corp.set].flatMap((id) => S.prep.vcs.get(id)?.vms || []); const r = searchVms(devs, tokens); hits = r.hits; total = r.rows.length;
        rows = visibleOrder(r.rows, S.admin, S.hide, { nameOf: (y) => y.d.name, keyOf: (y) => y.d.key, always: true }).slice(0, LIMITS.searchRows).map(({ d, ip }) => ({ key: d.key, n: d.name, hn: d.hn, ip, ipN: d.ips.length, st: statusOf(d), vc: vcName(d.vc), at: at(d), ...(here(d) ? { here: true } : {}), ...(S.prep.dupVm.has(d.key) ? { dup: true } : {}) }));
      } else {
        hits = new Set(); const by = S.prep.bmBy; const sipOf = (m) => S.prep.osHost.get(m.key) || ''; const adrOf = (m) => S.prep.mgmt.get(m.key) || '';
        const r = searchMembers(S.prep.bms.map((d) => (S.showAddr ? { ...d.m, mgmtHost: adrOf(d.m) } : d.m)), new Map(), { include: tokens, fields: { name: true, tag: true, model: true, addr: true, sip: true }, corps: corp.set, showAddr: S.showAddr, hideTag: S.hide, nameFn: (m) => maskName(m, S.admin, S.hide), sipOf, hits });
        total = r.total;
        rows = visibleOrder(r.rows, S.admin, S.hide, { nameOf: (y) => maskName(y.m, S.admin, S.hide), keyOf: (y) => pubKey(y.m.key, keyMask(S.admin, S.hide)), always: true }).slice(0, LIMITS.searchRows).map(({ m }) => {
          const d = by.get(m.key);
          return { key: S.keyOf(d), n: S.nameOf(d), model: d.model, ...(S.showAddr ? { addr: adrOf(m), sip: sipOf(m) } : {}), ...(S.hide ? {} : { tag: d.tag }), vc: vcName(d.vc), at: at(d), ...(here(d) ? { here: true } : {}) };
        });
      }
      res.set('Cache-Control', 'no-store');
      res.json({ ok: true, rev: S.token, corp: { name: corp.name, kind: corp.kind, multi }, total, limit: LIMITS.searchRows, batch: LIMITS.batch, tokens, missed: tokens.filter((w) => !hits.has(w)), show: vmKind ? { ip: true } : { addr: S.showAddr, tag: !S.hide }, rows });
    } catch (e) { fail(res, e); }
  });

  // ───────── 쓰기 하나로 ─────────
  api.post('/tools/svc-inventory/tree/op', writeRole, toolsPerm, textFields('op', 'vc', 'k', 'to', 'parent', 'name', 'what', 'token', 'rev'), (req, _res, next) => { stripCoercionTraps(req.body); next(); }, async (req, res) => {
    try {
      const user = req.user; const snap = store.get(); const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}; const op = t(b.op); const who = user?.username || 'unknown';
      if (isDemoGuest(user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '데모 계정은 바꿀 수 없습니다.' });
      const audit = (target, detail, diff) => logAudit({ user: who, action: `svc-tree.${op}`, target: String(target || '').slice(0, 200), detail: String(detail || '').slice(0, 900), ...auditChangeFields(...auditSides(diff)) });
      const send = (r, S) => {
        if (!flushStore()) return res.status(500).json({ ok: false, applied: true, error: 'saveFailed', reason: '바뀌었지만 디스크에 저장하지 못했습니다 — 자동으로 다시 저장을 시도합니다. 그 전에 포탈이 다시 시작되면 이 변경은 사라집니다(디스크 공간 · 권한을 확인해 주세요).' });
        const sees = S ? seesOf(S) : null; const seen = r.diff.filter(([m, , k, was, now]) => !sees || (m !== 'vms' && m !== 'bms') || sees(m === 'vms' ? 'vm' : 'bm', k, now || was)).length;   // 범위 밖 장비의 기록이 함께 옮겨진 수는 알리지 않는다
        return res.json({ ok: true, prev: r.prev, rev: viewToken(), changed: seen, undo: r.undo || null, result: r.result || null });   // prev = 이 쓰기 바로 앞의 판 — 화면이 들고 있던 것과 같으면 다시 받기 전에도 이어서 쓸 수 있다
      };
      if (op === 'store.reset') {
        if (!fleetAdmin(user, snap)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '초기화는 전체 범위 관리자만 할 수 있습니다.' });
        const le = storeLoadError(); if (!le) return res.status(409).json({ ok: false, reason: '저장소가 정상입니다 — 초기화할 것이 없습니다.' });
        if (le.readError) return res.status(409).json({ ok: false, error: 'readError', reason: storeResetRefusal(le) });
        const r = resetCorrupt(); audit('svc-tree.json', `손상본 보존: ${r.moved.join(', ') || '(없음)'}${r.notMoved ? ' · 옮기지 못해 초기화하지 않음' : ''}`);
        if (!r.ok) return res.status(500).json({ ok: false, ...(r.notMoved ? {} : { applied: true }), error: r.notMoved ? 'preserveFailed' : 'saveFailed', reason: r.notMoved ? '손상된 파일을 옮기지 못해 초기화하지 않았습니다 — 파일 권한 · 디스크를 확인해 주세요.' : '빈 저장소로 바꿨지만 디스크에 쓰지 못했습니다 — 디스크 공간 · 권한을 확인해 주세요.' });
        return res.json({ ok: true, rev: viewToken(), result: r });
      }
      if (unreadable(res)) return;
      if (op === 'undo') {
        const u = undoTarget(t(b.token)); if (!u) return res.status(409).json({ ok: false, error: 'undo-gone', reason: undo('').error });
        if (u.by !== who) return res.status(403).json({ ok: false, error: 'forbidden', reason: '자기가 바꾼 것만 되돌릴 수 있습니다.' });
        for (const vc of u.vcs) if (shutOut(user, snap, vc)) { const deny = corpWriteAccess(user, snap, vc); return res.status(deny.status).json({ ok: false, reason: deny.reason, ...codeOf503(deny) }); }
        const S = await stateOf(user, snap); const no = undoDenied(user, snap, S, u); if (no) { const { status, ...o } = no; return res.status(status).json({ ok: false, ...o }); }
        const r = undo(t(b.token), { by: who, check: clashCheck(S, u.clash) }); if (!r.ok) return res.status(r.status).json({ ok: false, error: r.code, reason: r.error, ...codeOf503(r) });
        audit(u.vcs.join(', '), `되돌림 ${r.changed}건`, r.diff); return send(r, S);
      }
      const vc = t(b.vc); const deny = corpWriteAccess(user, snap, vc);
      if (deny) return res.status(deny.status).json({ ok: false, error: deny.status === 403 ? 'forbidden' : 'not_found', reason: deny.reason, ...codeOf503(deny) });
      // 화면이 본 뒤로 이 vCenter 의 몫이 바뀌었으면 쓰지 않는다 — 동작마다 따로 견주지 않고 판 번호 하나로(store.js viewToken). 고른 장비와 다른 vCenter 는 mutate 가 바뀔 줄에서 마저 본다
      if (!b.rev) return res.status(400).json({ ok: false, error: 'norev', reason: '화면이 받은 판 번호(rev)가 없습니다. 화면을 새로 고쳐 다시 해 주세요.' });
      if (changedSince(b.rev, vc)) return res.status(409).json({ ok: false, error: CHANGED.code, reason: CHANGED.error });
      const S = await stateOf(user, snap); const x = S.forest.byId.get(vc); if (!x) return notFound(res, 'vCenter 를 찾지 못했습니다.');
      if (changedSince(b.rev, vc)) return res.status(409).json({ ok: false, error: CHANGED.code, reason: CHANGED.error });   // 기다리는 사이 남의 쓰기가 끝났을 수 있다 — 여기서 mutate 까지는 기다리는 곳이 없다(x.tree 와 저장소가 같은 판이다)
      const at = Date.now(); const ctx = { by: who, at }; const homeOf = (key) => { const d = S.prep.vmBy.get(key); return d && d.vc === vc ? x.tree.placeKey(d.home) : null; };
      if ([b.k, b.to, b.parent].some((q) => typeof q === 'string' && !isFolderKey(q))) return notFound(res);
      const sees = seesOf(S);
      // 폴더를 받지 못한 동안(첫 수집 전 · REST 폴백)에는 화면의 자리가 임시다 — 고친 기록이 아직 없어도 그 자리를 보고 폴더를 만들거나 옮기지 않는다(돌아오면 같은 이름이 둘이 된다). '바꾼 곳' 의 되돌리기 · 폴더에서 빼기 · 모두 지우기는 된다
      if (x.tree.mode === 'none' && (/^(?:folder\.(?:add|rename|move|hide|remove)|vms\.place|bms\.place)$/.test(op) || (op === 'folder.revert' && b.what === 'added'))) return res.status(409).json({ ok: false, error: 'nofold', reason: x.at.size ? '지금 이 vCenter 의 폴더 목록을 읽지 못했습니다. 다시 읽은 뒤에 해 주세요.' : '이 vCenter 의 폴더 목록을 아직 받지 못했습니다. 받은 뒤에 해 주세요 — 법인 엣지가 옛 판이면 VM 이 하나도 없는 동안은 폴더를 알 수 없습니다.' });
      const k = typeof b.k === 'string' ? b.k : ''; let fn = null; let check = null; let detail = { k, name: b.name, to: b.to, parent: b.parent, what: b.what, hidden: b.hidden };
      if (op === 'folder.add') fn = (d) => ops.addFolder(d, x.tree, { vc, parent: b.parent, name: b.name }, ctx);
      else if (op === 'folder.rename') fn = (d) => ops.renameFolder(d, x.tree, { vc, k, name: b.name }, ctx);
      else if (op === 'folder.move') fn = (d) => ops.moveFolder(d, x.tree, { vc, k, to: b.to }, ctx);
      else if (op === 'folder.hide') fn = (d) => ops.hideFolder(d, x.tree, { vc, k, hidden: b.hidden }, ctx);
      else if (op === 'folder.remove') fn = (d) => ops.removeFolder(d, x.tree, { vc, k }, ctx, homeOf);
      else if (op === 'folder.revert') { check = clashCheck(S); fn = (d) => ops.revertFolder(d, x.tree, { vc, k, what: b.what }, ctx, homeOf); }
      else if (op === 'vc.reset') {
        const data = peekStore(); let kept = 0;
        const keep = (kind, key, rec) => { const o = originOf(S.prep, kind, key, rec); const no = [o, rec.vc].some((id) => id !== vc && noTouch(user, snap, id)); if (no && sees(kind, key, rec)) kept += 1; return no; };
        // 한 장비의 기록이 둘이면 지금 쓰이는 줄이 여기 것일 때 옛 줄까지 — 옛 줄만 여기 있으면 그 줄만
        const here = (kind, p) => p.vc === vc || (kind === 'vm' && p.from === vc); const keysOf = (kind, key, rec) => { const d = deviceOf(S.prep, kind, key, rec); const all = d ? recordKeys(S.prep, data, d) : [key]; return here(kind, data[`${kind}s`][all[0]]) ? all : [key]; };
        fn = (d) => { kept = 0; const r = ops.resetVc(d, x.tree, vc, { keep, keysOf }, ctx); if (kept) r.result.kept = kept; return r; };
      }
      else if (['vms.place', 'bms.place', 'vms.revert', 'bms.remove'].includes(op)) {
        const vmKind = op.startsWith('vms'); const data = peekStore(); const raw = [...new Set((Array.isArray(b.keys) ? b.keys : []).filter((q) => typeof q === 'string' && q && q.length <= 200))];
        if (!raw.length) return res.status(400).json({ ok: false, reason: '고른 장비가 없습니다.' });
        if (raw.length > LIMITS.batch) return res.status(400).json({ ok: false, reason: `한 번에 ${LIMITS.batch}대까지 넣을 수 있습니다.` });
        const recs = vmKind ? data.vms : data.bms; const corp = corpOf(vc, snap, S.allowed);
        if (op === 'vms.revert' || op === 'bms.remove') {
          const kind = vmKind ? 'vm' : 'bm'; const here = (p) => p.vc === vc || (vmKind && p.from === vc);   // 이 vCenter 에 놓인 것 · 이 vCenter 의 VM 을 다른 vCenter 로 보낸 것
          const mine = Object.keys(recs).filter((q) => here(recs[q]) && sees(kind, q, recs[q]));
          const back = vmKind ? (q) => q : keyResolverFor(keyMask(S.admin, S.hide), [...mine, ...mine.length ? S.prep.bms.filter((d) => corp.set.has(d.vc)).map((d) => d.key) : []]);
          // 한 장비의 기록이 둘이면(그 사이 식별값을 못 읽은 적이 있다) 지금 쓰이는 줄이 이 vCenter 의 것일 때 둘 다 지운다 — 옛 줄이 남으면 그 자리로 되살아난다
          const set = new Set(mine); const now = new Set(); const all = new Set();
          for (const q of new Set(raw.map(back))) { const d = deviceOf(S.prep, kind, q, recs[q]); const ks = d ? recordKeys(S.prep, data, d) : [q]; if (!set.has(ks[0])) continue; now.add(ks[0]); for (const w of ks) all.add(w); }
          const keys = [...all]; const live = [...now];
          if (!keys.length) return notFound(res, '되돌릴 장비를 찾지 못했습니다. 화면을 새로 고쳐 주세요.');
          if ([...new Set(keys.flatMap((q) => [originOf(S.prep, kind, q, recs[q]), recs[q].vc]))].some((id) => id !== vc && noTouch(user, snap, id))) return res.status(403).json({ ok: false, error: 'forbidden', reason: '고른 장비 가운데 이 계정으로 바꿀 수 없는 곳의 장비가 있습니다.' });
          detail = { keys: keys.slice(0, 20), n: live.length, from: [...new Set(live.map((q) => { const y = S.forest.byId.get(recs[q].vc); return y ? folderText(y, y.tree.placeKey(recs[q].folder)) : recs[q].vc; }))].slice(0, 5) };
          fn = (d) => { for (const q of keys) d.rec(recs[q].vc); ops.dropPlaces(vmKind ? d.vms : d.bms, keys); return { result: { moved: live.length, name: vmKind ? recs[live[0]].name : undefined } }; };
        } else {
          // 넣기 — '같은 법인' 을 여기서도 막는다(결정 36). 다른 법인 · 범위 밖 · 없는 장비를 가르지 않는 한 가지 답을 준다(있다는 것도 알리지 않는다).
          const pool = vmKind ? S.prep.vmBy : S.prep.bmBy; const back = vmKind ? (q) => q : keyResolverFor(keyMask(S.admin, S.hide), S.prep.bms.filter((d) => corp.set.has(d.vc)).map((d) => d.key));
          const devs = raw.map((q) => pool.get(back(q)));
          if (devs.some((d) => !d || !corp.set.has(d.vc))) return notFound(res, '고른 장비 가운데 이 법인에 없는 것이 있습니다. 같은 법인의 장비만 넣을 수 있습니다.');
          if (vmKind && devs.some((d) => S.prep.dupVm.has(d.key))) return res.status(409).json({ ok: false, reason: '같은 식별값(instanceUuid)을 가진 VM 이 둘 있어 어느 것인지 알 수 없습니다. vCenter 에서 복제된 VM 의 식별값을 확인해 주세요.' });
          const touch = new Set(devs.map((d) => d.vc)); for (const d of devs) for (const q of recordKeys(S.prep, data, d)) touch.add(recs[q].vc);
          if ([...touch].some((id) => id !== vc && shutOut(user, snap, id))) return res.status(403).json({ ok: false, error: 'forbidden', reason: '고른 장비 가운데 이 계정으로 바꿀 수 없는 곳의 장비가 있습니다.' });
          const items = devs.map((d) => ({ key: d.key, olds: recordKeys(S.prep, data, d), name: d.name, vc: d.vc, ...(vmKind ? { home: d.home } : { addr: d.nameIsAddr }) }));
          fn = (d) => ops[vmKind ? 'placeVms' : 'placeBms'](d, x.tree, { vc, to: b.to, items }, ctx); detail = { to: b.to, n: items.length, names: items.slice(0, 20).map((i) => i.name), was: devs.slice(0, 20).map((d) => whereIs(S.forest, d.key)?.path.join('/') ?? '') };
        }
      } else return res.status(400).json({ ok: false, reason: '모르는 동작입니다.' });
      const r = mutate(fn, { by: who, check, keep: keepFor(S, x), seen: b.rev }); if (!r.ok) return res.status(r.status).json({ ok: false, ...(r.code ? { error: r.code } : {}), reason: r.error, ...codeOf503(r) });
      if (r.changed) audit(vc, JSON.stringify({ ...detail, result: r.result }), r.diff);
      return send(r, S);
    } catch (e) { fail(res, e); }
  });
}

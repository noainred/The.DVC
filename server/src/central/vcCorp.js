/**
 * central/vcCorp.js — vCenter 법인 전환 2단계(v3.108 · 시안 docs/design/corp-federation-vcenter '전환 절차 가' · 결정 V2 · V3 · V4 · 사용자 '4단계까지 진행해').
 *
 *   이미 엣지가 수집하는(collectMode 'site') vCenter 를 '법인 관리' 로 바꾼다 — 수집 경로는 그대로이고 표지와 비밀만 바뀐다(수집이 멈추는 순간이 없다).
 *    - 전환(convertToCorp): 대조가 '일치' 이고 근거가 신선한 엣지 하나 · 자료 주인과 같은 엣지인 항목만. 중앙의 계정 · 비밀번호를 지우고(V2),
 *      이름 · 위치 · 켜짐은 엣지 요약 값으로(V3), 지역(귀속)은 중앙 값을 둔다. 미리 보기(dryRun)는 지워질 비밀번호 수를 센다.
 *    - 되돌림(revertToCentral): 표지만 뗀다(수집 방식은 site 그대로 — 중앙 직접 수집으로 돌리려면 사람이 계정 · 비밀번호를 다시 넣는다).
 *    - 반영(syncCorpFromEdge): 그 엣지의 새 요약이 오면 담당 법인 관리 항목의 이름 · 주소 · 위치 · 켜짐을 따라 고친다(비밀 없음 — 접속처가 바뀌어도 승계할 비밀이 없다).
 *      엣지가 못 읽음이면 아무것도 바꾸지 않는다. 요약에 없는 항목은 지우지 않는다(3단계 '법인에서 삭제됨' 표시).
 */
import { listRegistry, mutateCorpEntries, isCorpManaged, corpSwitchAgent, corpSwitchExpired } from '../vcenter/registry.js';
import { listEdgeVcRegistry, compareVcRegistries, normVcHost, newIdAllowed, EDGE_VC_STALE_MS as EDGE_VC_STALE_MS_LOCAL } from './edgeVcRegistry.js';
import { edgeVcDefaultFor, dismissedKeys, setEdgeVcDismissed } from './edgeVcDefaults.js';
import { listDatacenters, setVcenterDatacenter } from '../datacenter/store.js';
import { REGIONS } from '../util/regions.js';
import { listInventory, getInventory as getInventoryFn, dropInventory } from './inventory.js';
import { collectorDirState } from '../localCollector/assign.js';
import { listTargetsRaw } from '../agent/deployRegistry.js';
import { capStr } from '../util/capStr.js';

const lc = (v) => String(v || '').toLowerCase();
/** 이 중앙의 로컬 수집 프로세스 이름(없으면 '') — 그것은 중앙 자신의 수집이라 법인 관리로 바꾸지 않는다(중앙 비밀번호를 복사해 수집한다). */
function localCollectorAgent() { try { const st = collectorDirState(); return st.ok ? lc(st.agent) : ''; } catch { return ''; } }
export const CORP_CONVERT_MAX = 200;

/** vcenterId → 인벤토리 소유 엣지(모르면 빈 Map). */
export function inventoryOwners() {
  const owners = new Map();
  try { for (const x of listInventory()) if (x && x.vcenterId != null) owners.set(String(x.vcenterId), String(x.agent || '')); } catch { /* 소유를 모르면 표지만 빠진다 */ }
  return owners;
}

/** 지금 대조(등록부 · 요약 · 소유). */
export function currentCompare(now = Date.now()) {
  return compareVcRegistries({ central: listRegistry(), edges: listEdgeVcRegistry(), owners: inventoryOwners(), now, localAgent: localCollectorAgent(), dismissed: safeDismissed() });
}
function safeDismissed() { try { return dismissedKeys(); } catch { return new Set(); }
}

/** 엣지 요약 항목 → 중앙 항목에 옮길 법인 소유 칸(V3). 비어 있는 좌표는 비운다(0 이 아니다). */
function corpFieldsFrom(item) {
  const loc = item.location || {};
  return {
    name: String(item.name || '').trim(),
    enabled: item.enabled !== false,
    city: String(loc.city || '').trim(), country: String(loc.country || '').trim(),
    lat: Number.isFinite(loc.lat) ? loc.lat : undefined, lon: Number.isFinite(loc.lon) ? loc.lon : undefined,
  };
}
/** 항목 v 에 엣지 값을 쓴다 — 바뀌었으면 true. name 이 비면 중앙 이름을 둔다(이름은 필수 칸). */
function applyEdgeFields(v, item) {
  const f = corpFieldsFrom(item);
  const snap = () => ({ 이름: v.name, 켜짐: v.enabled !== false, 주소: v.host, 도시: v.location?.city || '', 국가: v.location?.country || '', 위도: v.location?.lat ?? null, 경도: v.location?.lon ?? null });
  const was = snap();
  const before = JSON.stringify(Object.values(was));
  if (f.name) v.name = f.name;
  v.enabled = f.enabled;
  if (item.host && normVcHost(v.host) !== item.host) v.host = item.host;   // 같은 곳이면 중앙의 경로(/sdk 등)를 둔다
  v.location = { ...(v.location || {}), city: f.city, country: f.country, lat: f.lat, lon: f.lon };
  const now = snap();
  if (JSON.stringify(Object.values(now)) === before) return false;
  v._diff = Object.keys(now).filter((k) => JSON.stringify(now[k]) !== JSON.stringify(was[k])).map((k) => `${k} ${capStr(String(was[k] ?? '—'), 80)} → ${capStr(String(now[k] ?? '—'), 80)}`).join(' · ');
  return true;
}

/**
 * 전환(전환 절차 가). ids 중 전환할 수 있는 것만 바꾸고 나머지는 사유와 함께 돌려준다.
 * @param {string[]} ids
 * @param {{dryRun?:boolean, now?:number}} [o]
 * @returns {{ok:boolean, code?:string, reason?:string, plan?:object[], skipped?:object[], converted?:object[]}}
 */
export function convertToCorp(ids, { dryRun = false, now = Date.now() } = {}) {
  if (!Array.isArray(ids) || !ids.length) return { ok: false, code: 'bad-ids', reason: '전환할 vCenter id 를 고르세요.' };
  if (ids.length > CORP_CONVERT_MAX) return { ok: false, code: 'bad-ids', reason: `한 번에 ${CORP_CONVERT_MAX}개까지 전환합니다.` };
  const want = [...new Set(ids.map((x) => String(x ?? '')).filter(Boolean))];
  const cmp = currentCompare(now);
  const rows = new Map(cmp.rows.map((r) => [r.id, r]));
  const edges = new Map(listEdgeVcRegistry().map((e) => [lc(e.agent), e]));
  const central = new Map(listRegistry().map((v) => [String(v.id), v]));
  const plan = []; const skipped = [];
  const localAgent = localCollectorAgent();
  for (const id of want) {
    const r = rows.get(id);
    if (!r) { skipped.push({ id, reason: '대조에 없는 id 입니다.' }); continue; }
    if (!r.convertible) { skipped.push({ id, reason: r.blockReason || `전환 대상이 아닙니다(${r.label}).` }); continue; }
    const fresh = r.edge.filter((x) => !x.stale);
    const agent = fresh[0].agent;
    if (localAgent && lc(agent) === localAgent) { skipped.push({ id, reason: '중앙의 로컬 수집 프로세스가 수집하는 항목입니다 — 법인 엣지가 아니라 전환하지 않습니다.' }); continue; }
    const item = (edges.get(lc(agent))?.items || []).find((it) => it.id === id);
    if (!item) { skipped.push({ id, reason: '엣지 요약에서 항목을 찾지 못했습니다.' }); continue; }
    const c = central.get(id);
    plan.push({ id, agent, item, removePassword: !!c?.hasPassword, removeUsername: !!String(c?.username || '') });
  }
  // 반증 5: 같은 vCenter 계정이 다른 저장소(에이전트 배포 대상의 GPU 게스트 자동 구성)에 따로 남아 있으면 센다 — 그 기능의 설정이라 여기서 지우지 않는다(사람이 정리).
  let deploy = [];
  try { deploy = listTargetsRaw(); } catch { deploy = []; }
  const otherSecretsOf = (id) => deploy.filter((t) => t?.gpuGuest && String(t.gpuGuest.vcenterId || '') === id && t.gpuGuest.vcenterPass).map((t) => capStr(String(t.agentName || t.host || t.id || ''), 64));
  const view = (p) => { const o = otherSecretsOf(p.id); return { id: p.id, agent: p.agent, removePassword: p.removePassword, removeUsername: p.removeUsername, name: p.item.name || '', ...(o.length ? { otherSecrets: o } : {}) }; };
  if (dryRun || !plan.length) return { ok: true, dryRun: !!dryRun, plan: plan.map(view), skipped, passwords: plan.filter((p) => p.removePassword).length };
  const r = mutateCorpEntries((list) => {
    const changed = [];
    for (const p of plan) {
      const v = list.find((x) => String(x.id) === p.id);
      // 미리 본 뒤에 바뀌었으면(다른 관리자가 직접 수집으로 돌렸거나 이미 전환) 건드리지 않는다.
      if (!v || v.collectMode !== 'site' || isCorpManaged(v)) { skipped.push({ id: p.id, reason: '그 사이 등록이 바뀌었습니다 — 다시 읽고 확인하세요.' }); continue; }
      applyEdgeFields(v, p.item); delete v._diff;
      v.username = ''; v.password = '';
      v.managedBy = 'corp'; v.corpAgent = p.agent; v.corpSince = now;
      changed.push(p.id);
    }
    return { changed };
  });
  if (!r.ok) return r;
  const done = new Set(r.changed);
  return { ok: true, converted: plan.filter((p) => done.has(p.id)).map(view), skipped };
}

/** 되돌림 — 표지만 뗀다. */
export function revertToCentral(id) {
  const key = String(id ?? '');
  let found = null;
  const r = mutateCorpEntries((list) => {
    const v = list.find((x) => String(x.id) === key);
    if (!v || !isCorpManaged(v)) return { changed: [] };
    found = { id: key, agent: v.corpAgent || '' };
    delete v.managedBy; delete v.corpAgent; delete v.corpSince;
    return { changed: [key] };
  });
  if (!r.ok) return r;
  if (!found) return { ok: false, code: 'not-corp', reason: '법인 관리 항목이 아닙니다.' };
  return { ok: true, reverted: found };
}

/**
 * 그 엣지의 요약을 담당 법인 관리 항목에 반영한다(수신 라우트가 요약이 바뀌었을 때 부른다).
 * @returns {{ok:boolean, changed:string[], code?:string, reason?:string}}
 */
export function syncCorpFromEdge(agent) {
  const rec = listEdgeVcRegistry().find((e) => lc(e.agent) === lc(agent));
  if (!rec || rec.unreadable || rec.listed === false) return { ok: true, changed: [] };
  const items = new Map(rec.items.map((it) => [it.id, it]));
  const details = [];
  const r = mutateCorpEntries((list) => {
    const changed = [];
    for (const v of list) {
      if (!isCorpManaged(v) || lc(v.corpAgent) !== lc(agent)) continue;
      const it = items.get(String(v.id));
      if (it && applyEdgeFields(v, it)) { changed.push(String(v.id)); details.push({ id: String(v.id), text: v._diff || '' }); }
      delete v._diff;
    }
    return { changed };
  });
  return r.ok ? { ...r, details } : r;
}

/*
 * v3.109 — 3단계(시안 '새 vCenter 자동 표시' · 결정 V1 · V3 · V5):
 *   엣지가 새로 등록한 vCenter(중앙에 없는 id)는 중앙에 '법인 관리' 항목으로 들어온다 — 비밀번호 없이(D3).
 *    - 그 엣지에 기본값(법인 · 지역 · 자동)이 있으면 요약을 받을 때 바로 만든다(autoAddFromEdge).
 *    - 없으면 대조 화면에 '승인 대기' 로 남고, 관리자가 지역 · 법인을 골라 승인한다(approveEdgeVc).
 *   지역은 범위 판정 입력이라 반드시 정한다(비면 범위 계정에 보이지 않는다). 법인 배정은 고르지 않아도 된다.
 *   담당 엣지의 확실한 목록에서 빠진 법인 관리 항목은 '법인에서 삭제됨' 으로 표시만 하고, 중앙 관리자가 확인하고 지운다(removeCorpDeleted).
 */
export const CORP_APPROVE_MAX = 200;
// eslint-disable-next-line no-control-regex
const CTRL = /[\x00-\x1f\x7f]/;

/** 고를 수 있는 지역 — 표준 지역 + 등록부에 이미 쓰인 지역(손으로 넣은 지역을 막지 않게). */
export function regionChoices() {
  const set = new Set(REGIONS);
  try { for (const v of listRegistry()) { const r = String(v.location?.region || '').trim(); if (r && r !== 'Unknown' && r.length <= 64 && !CTRL.test(r)) set.add(r); } } catch { /* 표준만 */ }
  return [...set];
}
/** 법인(DataCenter) id 검사 — 비었으면 통과(배정 안 함). */
export function checkDatacenter(datacenterId) {
  const dc = String(datacenterId ?? '').trim().toLowerCase();
  if (!dc) return null;
  let ids = null;
  try { ids = new Set(listDatacenters().map((d) => String(d.id).toLowerCase())); } catch { ids = null; }
  if (!ids) return { code: 'datacenter-unreadable', reason: '법인 목록을 읽지 못했습니다.' };
  if (!ids.has(dc)) return { code: 'bad-datacenter', reason: '없는 법인입니다.' };
  return null;
}
/** 지역 · 법인 검사 — 통과하면 null, 아니면 {code, reason}. 지역은 반드시. */
export function checkPlacement({ region, datacenterId }) {
  const r = String(region ?? '').trim();
  if (!r) return { code: 'need-region', reason: '지역을 정하세요(계정 범위 판정에 쓰입니다).' };
  if (!regionChoices().includes(r)) return { code: 'bad-region', reason: '알 수 없는 지역입니다 — 목록에서 고르세요.' };
  return checkDatacenter(datacenterId);
}

/** 엣지 요약 항목 → 새 법인 관리 항목(비밀 없음). */
function newCorpEntry(item, agent, region, now) {
  const f = corpFieldsFrom(item);
  return {
    id: item.id, name: f.name || item.id, host: item.host, username: '', password: '',
    location: { city: f.city, country: f.country, region, lat: f.lat, lon: f.lon },
    enabled: f.enabled, pollIntervalSec: 0, timeoutMs: 0, collectMode: 'site', maintenance: item.maintenance === true,
    managedBy: 'corp', corpAgent: agent, corpSince: now,
  };
}

/**
 * 승인 대기 행들을 법인 관리 항목으로 만든다(자동 · 승인 공용).
 * @param {object[]} picks [{id, agent, item}]
 * @returns {{ok:boolean, added:object[], skipped:object[], dcFailed:object[], code?:string, reason?:string}}
 */
function addCorpEntries(picks, { region, datacenterId, now }, skipped) {
  const r = mutateCorpEntries((list) => {
    const changed = [];
    for (const p of picks) {
      // 그 사이 같은 id 가 생겼으면(사람이 직접 등록 · 다른 엣지 승인) 만들지 않는다.
      if (list.some((x) => String(x.id) === p.id)) { skipped.push({ id: p.id, reason: '그 사이 같은 id 가 중앙에 등록됐습니다.' }); continue; }
      list.push(newCorpEntry(p.item, p.agent, region, now));
      changed.push(p.id);
    }
    return { changed };
  });
  if (!r.ok) return { ...r, added: [], skipped, dcFailed: [] };
  const done = new Set(r.changed);
  const added = picks.filter((p) => done.has(p.id)).map((p) => ({ id: p.id, agent: p.agent, name: p.item.name || p.id, host: p.item.host }));
  const dcFailed = [];
  const dc = String(datacenterId ?? '').trim().toLowerCase();
  if (dc) for (const a of added) {
    let d; try { d = setVcenterDatacenter(a.id, dc); } catch (e) { d = { ok: false, reason: String(e?.message || e) }; }
    if (!d?.ok) dcFailed.push({ id: a.id, reason: capStr(String(d?.reason || '법인 배정 실패'), 160) });
  }
  return { ok: true, added, skipped, dcFailed };
}

/** 시험 전용 — 미리 본 뒤 같은 id 가 생긴 경쟁을 재현한다. */
export const _addCorpEntriesForTest = (picks, o) => addCorpEntries(picks, o, []);

/** 대조 행 → 만들 재료(엣지 · 요약 항목). 승인할 수 없으면 사유. */
function pickOf(row, edges) {
  if (!row) return { reason: '대조에 없는 id 입니다.' };
  if (row.state !== 'edge-only') return { reason: `승인 대상이 아닙니다(${row.label}).` };
  if (!row.approvable) return { reason: row.approveBlock || '승인할 수 없습니다.' };
  const agent = row.edge.find((x) => !x.stale)?.agent;
  const item = (edges.get(lc(agent))?.items || []).find((it) => it.id === row.id);
  if (!item || !item.host || !newIdAllowed(row.id)) return { reason: '엣지 요약에서 항목을 찾지 못했습니다.' };
  return { pick: { id: row.id, agent, item } };
}

/** 관리자 승인 — ids 를 지역 · 법인과 함께 법인 관리 항목으로 만든다(dryRun 이면 계획만). */
export function approveEdgeVc(ids, { region, datacenterId = '', dryRun = false, now = Date.now() } = {}) {
  if (!Array.isArray(ids) || !ids.length) return { ok: false, code: 'bad-ids', reason: '승인할 vCenter id 를 고르세요.' };
  if (ids.length > CORP_APPROVE_MAX) return { ok: false, code: 'bad-ids', reason: `한 번에 ${CORP_APPROVE_MAX}개까지 승인합니다.` };
  const bad = checkPlacement({ region, datacenterId });
  if (bad) return { ok: false, ...bad };
  const want = [...new Set(ids.map((x) => String(x ?? '')).filter(Boolean))];
  const rows = new Map(currentCompare(now).rows.map((r) => [r.id, r]));
  const edges = new Map(listEdgeVcRegistry().map((e) => [lc(e.agent), e]));
  const picks = []; const skipped = [];
  for (const id of want) { const p = pickOf(rows.get(id), edges); if (p.pick) picks.push(p.pick); else skipped.push({ id, reason: p.reason }); }
  if (dryRun || !picks.length) return { ok: true, dryRun: !!dryRun, plan: picks.map((p) => ({ id: p.id, agent: p.agent, name: p.item.name || p.id, host: p.item.host })), skipped, added: [], dcFailed: [] };
  const r = addCorpEntries(picks, { region: String(region).trim(), datacenterId, now }, skipped);
  // 직접 승인은 거절을 푼다(다음에 지우면 다시 넣는다).
  if (r.ok) for (const a of r.added) { try { setEdgeVcDismissed(a.agent, a.id, false); } catch { /* 표시만 남는다 */ } }
  return r;
}

/** 승인 대기 거절(또는 undo 로 풀기) — 그 엣지의 거절 목록에 넣는다. 자동 등록이 만들지 않고, 대조에 '거절함' 표지가 붙는다. */
export function dismissEdgeVc(id, { undo = false, now = Date.now() } = {}) {
  const key = String(id ?? '');
  const row = currentCompare(now).rows.find((r) => r.id === key);
  if (!row || row.state !== 'edge-only') return { ok: false, code: 'not-pending', reason: row ? `승인 대기 항목이 아닙니다(${row.label}).` : '대조에 없는 id 입니다.' };
  const agent = (row.edge.find((x) => !x.stale) || row.edge[0])?.agent;
  if (!agent) return { ok: false, code: 'not-pending', reason: '엣지를 찾지 못했습니다.' };
  const r = setEdgeVcDismissed(agent, key, !undo);
  return r.ok ? { ok: true, id: key, agent, dismissed: !undo } : r;
}

/**
 * 자동 등록 — 그 엣지에 '자동' 기본값이 있으면 그 엣지의 승인 대기 항목을 바로 만든다(수신 라우트가 부른다).
 *   기본값의 지역 · 법인이 지금 유효하지 않으면(지역 목록에서 빠짐 · 법인 삭제) 만들지 않고 사유를 돌려준다(승인 대기로 남는다).
 */
export function autoAddFromEdge(agent, { now = Date.now() } = {}) {
  let def = null;
  try { def = edgeVcDefaultFor(agent); } catch { def = null; }
  if (!def || !def.auto) return { ok: true, added: [], skipped: [], dcFailed: [] };
  const bad = checkPlacement({ region: def.region, datacenterId: def.datacenterId });
  if (bad) return { ok: true, added: [], skipped: [], dcFailed: [], blocked: bad.reason };
  const cmp = currentCompare(now);
  const edges = new Map(listEdgeVcRegistry().map((e) => [lc(e.agent), e]));
  const picks = [];
  for (const row of cmp.rows) {
    if (row.state !== 'edge-only' || !row.approvable) continue;
    const p = pickOf(row, edges);
    // 반증 3: 관리자가 거절했거나 중앙에서 지운 id 는 자동으로 다시 만들지 않는다(직접 승인만).
    if (p.pick && lc(p.pick.agent) === lc(agent) && !row.flags.includes('dismissed')) picks.push(p.pick);
    if (picks.length >= CORP_APPROVE_MAX) break;
  }
  if (!picks.length) return { ok: true, added: [], skipped: [], dcFailed: [] };
  return addCorpEntries(picks, { region: def.region, datacenterId: def.datacenterId, now }, []);
}

/** '법인에서 삭제됨' 확인하고 지우기 — 지금도 그 상태일 때만. */
export function removeCorpDeleted(id, { now = Date.now() } = {}) {
  const key = String(id ?? '');
  const row = currentCompare(now).rows.find((r) => r.id === key);
  if (!row || row.state !== 'corp-deleted') return { ok: false, code: 'not-deleted', reason: row ? `'법인에서 삭제됨' 상태가 아닙니다(${row.label}).` : '대조에 없는 id 입니다.' };
  let removed = null;
  const r = mutateCorpEntries((list) => {
    const i = list.findIndex((x) => String(x.id) === key);
    if (i < 0 || !isCorpManaged(list[i])) return { changed: [] };
    removed = { id: key, agent: list[i].corpAgent || '', name: list[i].name || '' };
    list.splice(i, 1);
    return { changed: [key] };
  });
  if (!r.ok) return r;
  if (!removed) return { ok: false, code: 'not-deleted', reason: '그 사이 등록이 바뀌었습니다.' };
  try { setVcenterDatacenter(key, ''); } catch { /* 배정이 남아도 vCenter 가 없으면 쓰이지 않는다 */ }
  return { ok: true, removed };
}

/** 엣지에 돌려줄 '중앙에서 본 내 등록' — 그 엣지가 올린 id 별 상태(비밀 · 다른 엣지 정보 없음). */
export function centralViewForAgent(agent, { now = Date.now() } = {}) {
  const out = [];
  for (const r of currentCompare(now).rows) {
    if (!r.edge.some((x) => lc(x.agent) === lc(agent))) continue;
    out.push({ id: capStr(r.id, 128), state: r.state, label: r.label, region: r.central?.region || '', ...(r.approveBlock ? { note: r.approveBlock } : {}) });
    if (out.length >= 500) break;
  }
  return out;
}

/*
 * v3.110 — 4단계(시안 '전환 절차 나' · 결정 V6 · V7): 중앙이 직접 수집하던 vCenter 를 법인 관리로 옮긴다.
 *   ① 법인이 같은 id 로 엣지에 등록한다(대조 '양쪽 등록').
 *   ② 시작: 구조 검사(같은 주소 · 신선한 엣지 하나 · 자료 주인)와 중앙 수집 정상만 보고 '전환 중' 표지를 붙인다(중앙 수집은 계속 — 끊김 없음).
 *      전환 중인 동안만 그 엣지의 인벤토리를 받는다(중앙 직접 수집 vCenter 는 원래 받지 않는다 — v2.607).
 *   ③ 마침(finishDirectSwitches): 한 주기(SWITCH_MIN_MS) 이상 지나고 엣지가 시작 뒤 인벤토리를 올렸으며 VM · 호스트 수가 중앙 수집과 맞으면(차이가 크면 막고 사유) —
 *      수집 방식을 엣지 수집(site)으로, 중앙 계정 · 비밀번호를 지우고(V2) '법인 관리' 표지를 붙인다. 엣지 요약 수신 · 관리자 '지금 확인' 이 부른다.
 *   ④ 되돌림: 법인 관리 → 중앙 관리(revertToCentral) 뒤 vCenter 수정에서 계정 · 비밀번호를 다시 넣고 중앙 직접 수집으로(V7 — 중앙엔 비밀 사본이 없다).
 */
export const SWITCH_MIN_MS = 5 * 60_000;   // 한 주기(엣지 요약 · 인벤토리 기본 주기)
export const SWITCH_TOLERANCE = Object.freeze({ vms: { abs: 2, pct: 0.05 }, hosts: { abs: 1, pct: 0.05 } });
const BAD_CENTRAL = new Set(['unreachable', 'pending', 'disabled', 'maintenance', 'error']);

/** 차이가 허용 안인가 — |a-b| ≤ max(abs, ceil(큰 값 × pct)). 둘 중 하나라도 모름(null)이면 false. */
export function withinTolerance(a, b, { abs, pct }) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= Math.max(abs, Math.ceil(Math.max(a, b) * pct));
}

/** 중앙 직접 수집 결과의 수(스냅샷) — 못 읽었거나 낡았으면 null(0 이 아니다). */
export function centralCounts(snapshot, id) {
  const vc = (snapshot?.vcenters || []).find((x) => x && String(x.id) === id);
  if (!vc) return { vms: null, hosts: null, why: '중앙 수집 결과에 없습니다.' };
  if (vc.stale || BAD_CENTRAL.has(String(vc.status || '')) || vc.collectSource === 'site') return { vms: null, hosts: null, why: `중앙 직접 수집이 정상이 아닙니다(${capStr(String(vc.status || '상태 모름'), 32)}${vc.stale ? ' · 낡음' : ''}).` };
  const own = (a) => (Array.isArray(a) ? a.filter((x) => x && String(x.vcenterId) === id).length : null);
  return { vms: own(snapshot.vms), hosts: own(snapshot.hosts) };
}

/** 엣지가 올린 인벤토리의 수 — 그 엣지 것 · 신선함 · 보존(held) 아님일 때만. */
export function edgeCounts(id, agent, { now = Date.now(), since = 0, get = getInventoryFn } = {}) {
  const inv = get(id);
  if (!inv) return { vms: null, hosts: null, why: '엣지가 아직 이 vCenter 의 인벤토리를 올리지 않았습니다.' };
  if (lc(inv.agent) !== lc(agent)) return { vms: null, hosts: null, why: `인벤토리 주인이 다른 엣지(${capStr(String(inv.agent || '—'), 64)})입니다.` };
  const at = Number(inv.pushAt || inv.at) || 0;
  if (now - at > EDGE_VC_STALE_MS_LOCAL) return { vms: null, hosts: null, why: '엣지 인벤토리가 낡았습니다.' };
  if (since && at <= since) return { vms: null, hosts: null, why: '전환 시작 뒤 엣지가 아직 인벤토리를 새로 올리지 않았습니다.' };
  const v = inv.data?.vcenter || {};
  // 반증 6: 엣지가 '오래된 값'(이월) 표지를 붙인 조각도 정상이 아니다.
  if (v.held || v.stale === true || BAD_CENTRAL.has(String(v.status || ''))) return { vms: null, hosts: null, why: `엣지 수집이 정상이 아닙니다(${capStr(String(v.status || '상태 모름'), 32)}${v.stale === true ? ' · 오래된 값' : ''}).` };
  // 반증 2: 목록이 아예 없으면 0 이 아니라 모름이다.
  if (!Array.isArray(inv.data?.vms) || !Array.isArray(inv.data?.hosts)) return { vms: null, hosts: null, why: '엣지 인벤토리에 VM · 호스트 목록이 없습니다.' };
  const own = (a) => a.filter((x) => x && (x.vcenterId == null || String(x.vcenterId) === id)).length;
  return { vms: own(inv.data.vms), hosts: own(inv.data.hosts) };
}

/** 수량 판정 — 통과면 null, 아니면 사유. */
export function countVerdict(c, e) {
  if (c.why) return c.why;
  if (e.why) return e.why;
  if (c.vms == null || e.vms == null || c.hosts == null || e.hosts == null) return '수를 읽지 못했습니다.';
  // 반증 2: 한쪽만 0 이면 허용폭(작은 vCenter 의 abs)과 상관없이 통과시키지 않는다 — 빈 목록 push 가 마침을 통과했다.
  if ((c.hosts === 0) !== (e.hosts === 0)) return `호스트 수가 한쪽만 0 입니다(중앙 ${c.hosts} · 엣지 ${e.hosts}).`;
  if ((c.vms === 0) !== (e.vms === 0)) return `VM 수가 한쪽만 0 입니다(중앙 ${c.vms} · 엣지 ${e.vms}).`;
  if (!withinTolerance(c.vms, e.vms, SWITCH_TOLERANCE.vms)) return `VM 수 차이가 큽니다(중앙 ${c.vms} · 엣지 ${e.vms}).`;
  if (!withinTolerance(c.hosts, e.hosts, SWITCH_TOLERANCE.hosts)) return `호스트 수 차이가 큽니다(중앙 ${c.hosts} · 엣지 ${e.hosts}).`;
  return null;
}

/**
 * 전환 시작(dryRun 이면 수량 대조만). snapshot = store.get().
 * @returns {{ok:boolean, plan?:object[], started?:object[], skipped:object[], code?:string, reason?:string}}
 */
export function startDirectSwitch(ids, { dryRun = false, now = Date.now(), snapshot } = {}) {
  if (!Array.isArray(ids) || !ids.length) return { ok: false, code: 'bad-ids', reason: '전환할 vCenter id 를 고르세요.' };
  if (ids.length > CORP_CONVERT_MAX) return { ok: false, code: 'bad-ids', reason: `한 번에 ${CORP_CONVERT_MAX}개까지 전환합니다.` };
  const want = [...new Set(ids.map((x) => String(x ?? '')).filter(Boolean))];
  const rows = new Map(currentCompare(now).rows.map((r) => [r.id, r]));
  const plan = []; const skipped = [];
  for (const id of want) {
    const r = rows.get(id);
    if (!r) { skipped.push({ id, reason: '대조에 없는 id 입니다.' }); continue; }
    if (r.state !== 'both') { skipped.push({ id, reason: `중앙 직접 수집 · 엣지 등록이 함께 있는 항목이 아닙니다(${r.label}).` }); continue; }
    if (!r.switchable) { skipped.push({ id, reason: r.switchBlock || '전환할 수 없습니다.' }); continue; }
    const agent = r.edge.find((x) => !x.stale).agent;
    // 시작 때는 중앙 수집이 정상인지만 본다 — 중앙 직접 수집 vCenter 의 엣지 인벤토리는 '전환 중' 이 된 뒤에야 받는다(central.js /inventory).
    const c = centralCounts(snapshot, id);
    if (c.why) { skipped.push({ id, reason: c.why }); continue; }
    plan.push({ id, agent, central: { vms: c.vms, hosts: c.hosts } });
  }
  if (dryRun || !plan.length) return { ok: true, dryRun: !!dryRun, plan, skipped, started: [] };
  const r = mutateCorpEntries((list) => {
    const changed = [];
    for (const p of plan) {
      const v = list.find((x) => String(x.id) === p.id);
      if (!v || v.collectMode === 'site' || isCorpManaged(v) || v.corpSwitch) { skipped.push({ id: p.id, reason: '그 사이 등록이 바뀌었습니다 — 다시 읽고 확인하세요.' }); continue; }
      v.corpSwitch = { agent: p.agent, since: now, central: p.central };
      changed.push(p.id);
    }
    return { changed };
  });
  if (!r.ok) return { ...r, skipped };
  const done = new Set(r.changed);
  return { ok: true, started: plan.filter((p) => done.has(p.id)), skipped };
}

/** 전환 취소 — '전환 중' 표지만 뗀다(중앙 직접 수집 그대로). */
export function cancelDirectSwitch(id) {
  const key = String(id ?? '');
  let found = null;
  const r = mutateCorpEntries((list) => {
    const v = list.find((x) => String(x.id) === key);
    if (!v || !v.corpSwitch) return { changed: [] };
    found = { id: key, agent: String(v.corpSwitch.agent || '') };
    delete v.corpSwitch;
    return { changed: [key] };
  });
  if (!r.ok) return r;
  if (!found) return { ok: false, code: 'not-switching', reason: '전환 중인 항목이 아닙니다.' };
  // 전환 중에 받은 엣지 인벤토리(그 엣지가 소유로 기록됨)를 지운다 — 중앙 직접 수집 vCenter 를 엣지가 소유한 채 남기지 않는다(v2.607 CEN2607-06).
  try { dropInventory(key); } catch { /* 다음 정리에 맡긴다 */ }
  return { ok: true, cancelled: found };
}

/**
 * 전환 마침 — '전환 중' 항목을 확인해 조건이 맞으면 법인 관리로 바꾼다. agent 를 주면 그 엣지 담당분만.
 * @returns {{ok:boolean, finished:object[], waiting:object[], code?:string}}
 */
export function finishDirectSwitches({ now = Date.now(), snapshot, agent = '' } = {}) {
  const all = listRegistry();
  // 반증 4: 시한이 지난(또는 모양이 틀린) 표지는 어느 엣지의 수신이든 떼고 인벤토리를 지운다 — 엣지가 멈춰도 무기한 남지 않게.
  const expired = all.filter((v) => v.corpSwitch && corpSwitchExpired(v, now)).map((v) => String(v.id));
  const expiredDone = expired.length ? expireDirectSwitches(expired, now) : [];
  const pending = all.filter((v) => corpSwitchAgent(v, now) && (!agent || corpSwitchAgent(v, now) === lc(agent)));
  if (!pending.length) return { ok: true, finished: [], waiting: [], expired: expiredDone };
  const rows = new Map(currentCompare(now).rows.map((r) => [r.id, r]));
  const edges = new Map(listEdgeVcRegistry().map((e) => [lc(e.agent), e]));
  const verdict = new Map();   // id → { ok, reason, item, counts }
  for (const v of pending) {
    const id = String(v.id); const sw = v.corpSwitch; const a = String(sw.agent || '');
    const row = rows.get(id);
    let reason = '';
    const since = Number(sw.since) || 0;
    if (now - since < SWITCH_MIN_MS) reason = '한 주기를 기다리는 중입니다.';
    else if (!row || row.state !== 'switching') reason = `대조 상태가 바뀌었습니다(${row ? row.label : '없음'}).`;
    else if (row.flags.includes('host-diff')) reason = '중앙 · 엣지 주소가 달라졌습니다.';
    else if (!row.edge.some((x) => !x.stale && lc(x.agent) === lc(a)) || row.edge.filter((x) => !x.stale).length !== 1) reason = '그 엣지의 신선한 요약에 이 vCenter 가 없거나 다른 엣지도 올립니다.';
    else if (row.owner && lc(row.owner) !== lc(a)) reason = '자료 주인 엣지가 바뀌었습니다.';
    let counts = null;
    if (!reason) {
      const c = centralCounts(snapshot, id); const e = edgeCounts(id, a, { now, since });
      counts = { central: { vms: c.vms, hosts: c.hosts }, edge: { vms: e.vms, hosts: e.hosts } };
      reason = countVerdict(c, e) || '';
    }
    const item = (edges.get(lc(a))?.items || []).find((it) => it.id === id) || null;
    if (!reason && !item) reason = '엣지 요약에서 항목을 찾지 못했습니다.';
    verdict.set(id, { ok: !reason, reason, item, counts, agent: a });
  }
  const finished = []; const waiting = [];
  const r = mutateCorpEntries((list) => {
    const changed = [];
    for (const v of list) {
      const d = verdict.get(String(v.id));
      if (!d || !v.corpSwitch || v.collectMode === 'site' || isCorpManaged(v)) continue;
      if (d.ok) {
        applyEdgeFields(v, d.item); delete v._diff;
        const hadPassword = !!v.password; const hadUsername = !!String(v.username || '');
        v.collectMode = 'site'; v.username = ''; v.password = '';
        v.managedBy = 'corp'; v.corpAgent = d.agent; v.corpSince = now;
        delete v.corpSwitch;
        finished.push({ id: String(v.id), agent: d.agent, removePassword: hadPassword, removeUsername: hadUsername, ...d.counts });
        changed.push(String(v.id));
      } else {
        waiting.push({ id: String(v.id), reason: d.reason });
        // 사유가 바뀔 때만 적는다(매 수신마다 등록부를 다시 쓰지 않게) — '한 주기 대기' 는 적지 않는다.
        if (d.reason !== '한 주기를 기다리는 중입니다.' && v.corpSwitch.lastCheck?.reason !== d.reason) { v.corpSwitch = { ...v.corpSwitch, lastCheck: { at: now, reason: capStr(d.reason, 200) } }; changed.push(String(v.id)); }
      }
    }
    return { changed };
  });
  if (!r.ok) return { ...r, finished: [], waiting, expired: expiredDone };
  return { ok: true, finished, waiting, expired: expiredDone };
}

/** 시한이 지난 '전환 중' 표지를 뗀다(중앙 직접 수집 그대로) — 엣지 인벤토리도 지운다. @returns 뗀 id */
function expireDirectSwitches(ids, now) {
  const want = new Set(ids); const done = [];
  const r = mutateCorpEntries((list) => {
    const changed = [];
    for (const v of list) if (want.has(String(v.id)) && v.corpSwitch && corpSwitchExpired(v, now)) { delete v.corpSwitch; changed.push(String(v.id)); }
    return { changed };
  });
  if (!r.ok) return [];
  for (const id of r.changed) { done.push(id); try { dropInventory(id); } catch { /* 다음 수집 주기 정리(store pruneInventory)에 맡긴다 */ } }
  return done;
}

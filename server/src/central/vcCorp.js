/**
 * central/vcCorp.js — vCenter 법인 전환(시안 docs/design/corp-federation-vcenter · 결정 V1 ~ V8 추천대로 · v3.108 ~ v3.111).
 *
 *   전환 절차 가 — 이미 엣지가 수집하는(collectMode 'site') vCenter: 대조 '일치' → '법인 관리로 전환'(수집 경로 그대로 · 표지와 비밀만 바뀐다).
 *   전환 절차 나 — 중앙이 직접 수집하는 vCenter(v3.111 설계 정렬 — v3.110 의 '전환 중' 표지 · 24시간 시한 · 자동 마침을 없앴다):
 *     1) 법인이 같은 id 로 엣지에 등록 → 대조 '양쪽 등록 — 전환 준비'(화면은 중앙 수집분).
 *     2) 자동: 준비 엣지(대조 prepAgent — central/vcPrep.js)의 인벤토리를 중앙이 받아 둔다(화면에는 싣지 않는다).
 *     3) 중앙 관리자 '법인 관리로 전환': 미리 보기가 항목마다 중앙 · 엣지 VM · 호스트 수를 나란히, 지워질 비밀번호 수를 보이고, 차이가 크거나 한쪽을 모르면 막는다.
 *        실행은 다시 확인한 뒤 한 번의 쓰기로 수집 방식 site · 계정 · 비밀번호 지움 · 법인 관리 표지(corpAgent · corpSince) · 전환 시각(corpSwitchedAt — 한 주기 동안 '전환 중').
 *     4) 되돌림: '중앙 관리로 되돌림'(revertToCentral) + 비밀번호 다시 입력.
 *    - 반영(syncCorpFromEdge): 그 엣지의 새 요약이 오면 담당 법인 관리 항목의 이름 · 주소 · 위치 · 켜짐을 따라 고친다(비밀 없음 — 접속처가 바뀌어도 승계할 비밀이 없다).
 *      엣지가 못 읽음이면 아무것도 바꾸지 않는다. 요약에 없는 항목은 지우지 않는다('법인에서 삭제됨' 표시).
 */
import { listRegistry, mutateCorpEntries, isCorpManaged } from '../vcenter/registry.js';
import { listEdgeVcRegistry, listSharedEdgeVcRegistry, compareVcRegistries, normVcHost, newIdAllowed, EDGE_VC_STALE_MS as EDGE_VC_STALE_MS_LOCAL, SWITCH_MIN_MS } from './edgeVcRegistry.js';
import { localCollectorAgent, corpMaps, LOCAL_UNKNOWN } from './vcPrep.js';
import { edgeVcDefaultFor, dismissedKeys, setEdgeVcDismissed } from './edgeVcDefaults.js';
import { listDatacenters, setVcenterDatacenter, getDatacenterAssign } from '../datacenter/store.js';
import { REGIONS } from '../util/regions.js';
import { listInventory, getInventory as getInventoryFn, setInventoryOwner } from './inventory.js';
import { listTargetsRaw } from '../agent/deployRegistry.js';
import { capStr } from '../util/capStr.js';

const lc = (v) => String(v || '').toLowerCase();
export const CORP_CONVERT_MAX = 200;
export { SWITCH_MIN_MS };

/** vcenterId → 인벤토리 소유 엣지(모르면 빈 Map). */
export function inventoryOwners() {
  const owners = new Map();
  try { for (const x of listInventory()) if (x && x.vcenterId != null) owners.set(String(x.vcenterId), String(x.agent || '')); } catch { /* 소유를 모르면 표지만 빠진다 */ }
  return owners;
}

/** 지금 대조(등록부 · 요약 · 소유). */
export function currentCompare(now = Date.now()) {
  return compareVcRegistries({ central: listRegistry(), edges: listEdgeVcRegistry(), shared: safeShared(), owners: inventoryOwners(), now, localAgent: localCollectorAgent(), dismissed: safeDismissed(), ...corpMaps() });
}
function safeDismissed() { try { return dismissedKeys(); } catch { return new Set(); } }
function safeShared() { try { return listSharedEdgeVcRegistry(); } catch { return []; } }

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
 * 전환 — 대조 '일치'(전환 절차 가 · 엣지 수집 항목)와 '양쪽 등록 — 전환 준비'(전환 절차 나 · 중앙 직접 수집 항목)를 함께 받는다.
 *   나는 snapshot(store.get())으로 중앙 수집분의 VM · 호스트 수를 세고 준비 엣지가 올린 인벤토리의 수와 나란히 비교한다 — 차이가 크거나 한쪽을 모르면 막는다(수치를 싣는다).
 *   미리 보기(dryRun)는 아무것도 바꾸지 않는다. 실행은 같은 판정을 **다시** 하고 통과한 것만 한 번의 쓰기로 바꾼다.
 * @param {string[]} ids
 * @param {{dryRun?:boolean, now?:number, snapshot?:object, getInv?:Function}} [o]
 * @returns {{ok:boolean, code?:string, reason?:string, plan?:object[], skipped?:object[], converted?:object[], passwords?:number}}
 */
export function convertToCorp(ids, { dryRun = false, now = Date.now(), snapshot = null, getInv = getInventoryFn, expect = null } = {}) {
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
    const c = central.get(id);
    const base = { removePassword: !!c?.hasPassword, removeUsername: !!String(c?.username || '') };
    if (r.state === 'both') {
      // 전환 절차 나 — 준비 엣지 · 수량 대조
      if (!r.prepAgent) { skipped.push({ id, reason: r.switchBlock || '전환 준비가 되지 않았습니다.' }); continue; }
      const agent = r.prepAgent;
      const cc = centralCounts(snapshot, id); const ec = edgeCounts(id, agent, { now, get: getInv });
      const counts = { central: { vms: cc.vms, hosts: cc.hosts }, edge: { vms: ec.vms, hosts: ec.hosts } };
      const why = countVerdict(cc, ec);
      if (why) { skipped.push({ id, agent, from: 'direct', reason: why, ...counts, ...base }); continue; }
      const item = (edges.get(lc(agent))?.items || []).find((it) => it.id === id);
      if (!item) { skipped.push({ id, reason: '엣지 요약에서 항목을 찾지 못했습니다.' }); continue; }
      plan.push({ id, agent, item, from: 'direct', host: String(c?.host || ''), ...counts, ...base });
      continue;
    }
    if (!r.convertible) { skipped.push({ id, reason: r.blockReason || `전환 대상이 아닙니다(${r.label}).` }); continue; }
    const fresh = r.edge.filter((x) => !x.stale);
    const agent = fresh[0].agent;
    if (localAgent === LOCAL_UNKNOWN) { skipped.push({ id, reason: '중앙의 로컬 수집 프로세스 설정을 읽지 못했습니다 — 다시 시도하세요.' }); continue; }
    if (localAgent && lc(agent) === localAgent) { skipped.push({ id, reason: '중앙의 로컬 수집 프로세스가 수집하는 항목입니다 — 법인 엣지가 아니라 전환하지 않습니다.' }); continue; }
    const item = (edges.get(lc(agent))?.items || []).find((it) => it.id === id);
    if (!item) { skipped.push({ id, reason: '엣지 요약에서 항목을 찾지 못했습니다.' }); continue; }
    plan.push({ id, agent, item, from: 'site', host: String(c?.host || ''), ...base });
  }
  // 반증 5: 같은 vCenter 계정이 다른 저장소(에이전트 배포 대상의 GPU 게스트 자동 구성)에 따로 남아 있으면 센다 — 그 기능의 설정이라 여기서 지우지 않는다(사람이 정리).
  let deploy = [];
  try { deploy = listTargetsRaw(); } catch { deploy = []; }
  const otherSecretsOf = (id) => deploy.filter((t) => t?.gpuGuest && String(t.gpuGuest.vcenterId || '') === id && t.gpuGuest.vcenterPass).map((t) => capStr(String(t.agentName || t.host || t.id || ''), 64));
  const view = (p) => {
    const o = otherSecretsOf(p.id);
    return { id: p.id, agent: p.agent, from: p.from, removePassword: p.removePassword, removeUsername: p.removeUsername, name: p.item.name || '',
      ...(p.central ? { central: p.central, edge: p.edge } : {}), ...(o.length ? { otherSecrets: o } : {}) };
  };
  // 반증 v3.111-V6: 실행은 미리 본 담당 엣지와 같을 때만(그 사이 다른 엣지가 같은 id 를 올려 준비 엣지가 바뀌면 관리자가 본 적 없는 엣지로 전환됐다).
  if (!dryRun && expect) {
    for (let i = plan.length - 1; i >= 0; i -= 1) {
      const want = expect[plan[i].id];
      if (typeof want !== 'string' || lc(want) !== lc(plan[i].agent)) { skipped.push({ id: plan[i].id, reason: `미리 본 뒤 담당 엣지가 바뀌었습니다(미리 본 ${capStr(String(want || '없음'), 64)} → 지금 ${capStr(plan[i].agent, 64)}) — 다시 미리 보기 하세요.` }); plan.splice(i, 1); }
    }
  }
  const passwords = plan.filter((p) => p.removePassword).length;
  if (dryRun || !plan.length) return { ok: true, dryRun: !!dryRun, plan: plan.map(view), skipped, passwords };
  const r = mutateCorpEntries((list) => {
    const changed = [];
    for (const p of plan) {
      const v = list.find((x) => String(x.id) === p.id);
      // 미리 본 뒤(또는 판정 뒤) 바뀌었으면(다른 관리자가 수집 방식 · 주소를 바꿨거나 이미 전환) 건드리지 않는다.
      const wantMode = p.from === 'direct' ? 'direct' : 'site';
      if (!v || (v.collectMode || 'direct') !== wantMode || isCorpManaged(v) || String(v.host || '') !== p.host) { skipped.push({ id: p.id, reason: '그 사이 등록이 바뀌었습니다 — 다시 읽고 확인하세요.' }); continue; }
      applyEdgeFields(v, p.item); delete v._diff;
      v.collectMode = 'site';
      v.username = ''; v.password = '';
      v.managedBy = 'corp'; v.corpAgent = p.agent; v.corpSince = now;
      if (p.from === 'direct') v.corpSwitchedAt = now;   // 전환 직후 한 주기 '전환 중'(대조가 SWITCH_MIN_MS 동안 보인다)
      delete v.corpSwitch;
      changed.push(p.id);
    }
    return { changed };
  });
  if (!r.ok) return { ...r, skipped };
  const done = new Set(r.changed);
  return { ok: true, converted: plan.filter((p) => done.has(p.id)).map(view), skipped, passwords: plan.filter((p) => done.has(p.id) && p.removePassword).length };
}

/** 되돌림 — 표지만 뗀다. */
export function revertToCentral(id) {
  const key = String(id ?? '');
  let found = null;
  const r = mutateCorpEntries((list) => {
    const v = list.find((x) => String(x.id) === key);
    if (!v || !isCorpManaged(v)) return { changed: [] };
    found = { id: key, agent: v.corpAgent || '' };
    delete v.managedBy; delete v.corpAgent; delete v.corpSince; delete v.corpSwitchedAt;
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
/** 법인(DataCenter) id 검사 — v3.111(V6): 반드시 정한다(설계 '법인 · 지역을 정하고 승인'). */
export function checkDatacenter(datacenterId) {
  const dc = String(datacenterId ?? '').trim().toLowerCase();
  if (!dc) return { code: 'need-datacenter', reason: '법인을 정하세요(설계: 법인 · 지역을 정하고 승인).' };
  let ids = null;
  try { ids = new Set(listDatacenters().map((d) => String(d.id).toLowerCase())); } catch { ids = null; }
  if (!ids) return { code: 'datacenter-unreadable', reason: '법인 목록을 읽지 못했습니다.' };
  if (!ids.has(dc)) return { code: 'bad-datacenter', reason: '없는 법인입니다.' };
  return null;
}
/** 지역 · 법인 검사 — 통과하면 null, 아니면 {code, reason}. 둘 다 반드시(v3.111 V5 · V6). */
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
    // v3.111(V9): 중앙 점검중은 중앙 표시분이다(결정 V4) — 엣지의 점검중을 옮기지 않고 끈 채로 시작한다(엣지 점검중은 대조 · 목록에 따로 보인다).
    enabled: f.enabled, pollIntervalSec: 0, timeoutMs: 0, collectMode: 'site', maintenance: false,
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
 * 자동 등록 — 그 엣지에 법인 · 지역 기본값이 있으면 그 엣지의 승인 대기 항목을 바로 만든다(수신 라우트가 부른다).
 *   기본값의 지역 · 법인이 지금 유효하지 않으면(지역 목록에서 빠짐 · 법인 삭제) 만들지 않고 사유를 돌려준다(승인 대기로 남는다).
 */
export function autoAddFromEdge(agent, { now = Date.now() } = {}) {
  let def = null;
  try { def = edgeVcDefaultFor(agent); } catch { def = null; }
  // v3.111(V5): 자동은 그 엣지에 법인 · 지역이 **둘 다** 정해져 있을 때만이다(별도 '자동' 칸 없음 — 설계 V1 추천 '나').
  if (!def || !String(def.region || '').trim() || !String(def.datacenterId || '').trim()) return { ok: true, added: [], skipped: [], dcFailed: [] };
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
  // v3.111(V16): 엣지 화면이 법인 · 지역을 읽기 전용으로 보인다 — 법인은 이름까지(id 는 엣지가 모른다).
  let dcName = new Map();
  try { dcName = new Map(listDatacenters().map((d) => [String(d.id).toLowerCase(), String(d.name || d.id)])); } catch { dcName = new Map(); }
  let assign = {};
  try { assign = getDatacenterAssign(); } catch { assign = {}; }
  // 반증 v3.111-V2: 엣지가 id 만 맞혀 보내면 중앙 주소 · 지역 · 법인이 회신에 실렸다(남의 vCenter 열거 → 준비 엣지 가로채기의 앞 단계).
  //   중앙 항목의 상세(상태 · 사유 · 지역 · 법인)는 그 엣지 소관일 때만 — 담당(corpAgent) · 준비 엣지 · 그 엣지에 정해 둔 법인 = 그 vCenter 의 법인.
  //   아니면 '중앙 확인 대기' 만 알린다(중앙에 있는지도 말하지 않는다 — 엣지에만 있는 항목과 같은 글).
  const { corpOf, edgeCorp } = corpMaps();
  const myCorps = edgeCorp.get(lc(agent)) || new Set();
  for (const r of currentCompare(now).rows) {
    if (!r.edge.some((x) => lc(x.agent) === lc(agent))) continue;
    const mine = !r.central || lc(r.central.corpAgent) === lc(agent) || lc(r.prepAgent) === lc(agent) || myCorps.has(corpOf.get(String(r.id).trim()) || '\u0000');
    if (!mine) { out.push({ id: capStr(r.id, 128), state: 'pending', label: '중앙 확인 대기' }); if (out.length >= 500) break; continue; }
    const dc = r.central ? String(assign[String(r.id).trim()] || '') : '';
    out.push({ id: capStr(r.id, 128), state: r.state, label: r.label, region: r.central?.region || '', ...(dc ? { datacenter: capStr(dcName.get(dc.toLowerCase()) || dc, 64) } : {}),
      ...(r.approveBlock ? { note: r.approveBlock } : r.blockReason ? { note: r.blockReason } : {}) });
    if (out.length >= 500) break;
  }
  return out;
}

/*
 * 전환 절차 나의 수량 대조(v3.110 에서 이어 쓰는 판정 — 모름은 통과가 아니다 · 한쪽만 0 은 불통).
 */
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
export function edgeCounts(id, agent, { now = Date.now(), get = getInventoryFn } = {}) {
  const inv = get(id);
  if (!inv) return { vms: null, hosts: null, why: '엣지가 아직 이 vCenter 의 인벤토리를 올리지 않았습니다.' };
  if (lc(inv.agent) !== lc(agent)) return { vms: null, hosts: null, why: `인벤토리 주인이 다른 엣지(${capStr(String(inv.agent || '—'), 64)})입니다.` };
  const at = Number(inv.pushAt || inv.at) || 0;
  if (now - at > EDGE_VC_STALE_MS_LOCAL) return { vms: null, hosts: null, why: '엣지 인벤토리가 낡았습니다.' };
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
  // 반증 2(v3.110): 한쪽만 0 이면 허용폭(작은 vCenter 의 abs)과 상관없이 통과시키지 않는다 — 빈 목록 push 가 통과했다.
  if ((c.hosts === 0) !== (e.hosts === 0)) return `호스트 수가 한쪽만 0 입니다(중앙 ${c.hosts} · 엣지 ${e.hosts}).`;
  if ((c.vms === 0) !== (e.vms === 0)) return `VM 수가 한쪽만 0 입니다(중앙 ${c.vms} · 엣지 ${e.vms}).`;
  if (!withinTolerance(c.vms, e.vms, SWITCH_TOLERANCE.vms)) return `VM 수 차이가 큽니다(중앙 ${c.vms} · 엣지 ${e.vms}).`;
  if (!withinTolerance(c.hosts, e.hosts, SWITCH_TOLERANCE.hosts)) return `호스트 수 차이가 큽니다(중앙 ${c.hosts} · 엣지 ${e.hosts}).`;
  return null;
}


/*
 * v3.111(설계 정렬 V10 — 시안 '항목별 주인': 담당 엣지(자료의 주인) — 중앙 · 해제 · 지정, 지금의 해제 · 지정 기능을 엣지 이관 화면에 잇는다):
 *   법인 관리 vCenter 의 담당 엣지(corpAgent)를 바꾼다. 비밀은 옮기지 않는다(중앙에는 원래 없다 — 결정 V7 '새 엣지에서 다시 입력').
 *   인벤토리 소유도 새 엣지로 지정한다(setInventoryOwner — 옛 엣지가 계속 올려도 받지 않는다). 중앙 직접('')으로는 옮기지 않는다 — '중앙 관리로 되돌림' 을 쓴다.
 */
/** 엣지 이관 화면 한 줄의 재료 — 법인 관리 항목만(비밀 없음). */
export function listCorpVcentersForMove() {
  return listRegistry().filter(isCorpManaged).map((v) => ({ id: String(v.id), name: v.name || v.id, host: v.host || '', type: 'vCenter', agent: String(v.corpAgent || ''), enabled: v.enabled !== false }));
}
/**
 * @param {string[]} ids
 * @param {string} to 새 담당 엣지(중앙이 아는 엣지 — 호출부가 고른다)
 * @returns {{changed:{id:string,name:string,from:string}[], same:string[], missing:string[]}} 등록부 setAgentMany 와 같은 모양(쓰기 실패는 던진다)
 */
export function setCorpAgentMany(ids, to) {
  const want = [...new Set((Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string' && x))];
  const target = String(to || '').trim();
  if (!target) throw Object.assign(new Error('법인 관리 vCenter 는 중앙 직접으로 옮기지 않습니다 — vCenter 설정의 \'중앙 관리로 되돌림\' 을 쓰세요(비밀번호를 다시 넣어야 합니다).'), { code: 'corp-to-central' });
  const changed = []; const same = []; const missing = []; const notListed = [];
  // 반증 v3.111-V3: 새 담당 엣지의 신선한 요약에 같은 id · 같은 주소가 있어야 옮긴다 — 없으면 옮기는 순간 대조가 '법인에서 삭제됨' 이 되어
  //   '확인하고 지움' 으로 이력 · 귀속을 잃을 수 있었다(설계 V7: 새 엣지에 먼저 등록 · 비밀번호 입력 → 그 뒤 담당 바꾸기).
  const now = Date.now();
  const dest = listEdgeVcRegistry().find((e) => lc(e.agent) === lc(target));
  const destFresh = !!dest && Number.isFinite(dest.recvAt) && now - dest.recvAt <= EDGE_VC_STALE_MS_LOCAL && !dest.unreadable;
  const destHost = new Map((dest?.items || []).map((it) => [String(it.id), normVcHost(it.host)]));
  const r = mutateCorpEntries((list) => {
    const ch = [];
    for (const id of want) {
      const v = list.find((x) => String(x.id) === id);
      if (!v || !isCorpManaged(v)) { missing.push(id); continue; }
      if (lc(v.corpAgent) === lc(target)) { same.push(id); continue; }
      if (!destFresh || !destHost.has(id) || destHost.get(id) !== normVcHost(v.host)) { notListed.push(id); continue; }
      changed.push({ id, name: String(v.name || id), from: String(v.corpAgent || '') });
      v.corpAgent = target;
      ch.push(id);
    }
    return { changed: ch };
  });
  if (!r.ok) throw Object.assign(new Error(r.reason || '저장 실패'), { code: r.code });
  // 인벤토리 캐시가 없으면 소유 지정이 빠지지만, 법인 관리 항목은 수신이 corpAgent 로 판정하므로(routes/central.js corpAgentOf) 새 담당의 다음 push 가 주인이 된다.
  for (const c of changed) { try { setInventoryOwner(c.id, target); } catch { /* 위와 같음 */ } }
  return { changed, same, missing, notListed };
}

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
import { listRegistry, mutateCorpEntries, isCorpManaged } from '../vcenter/registry.js';
import { listEdgeVcRegistry, compareVcRegistries, normVcHost } from './edgeVcRegistry.js';
import { listInventory } from './inventory.js';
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
  return compareVcRegistries({ central: listRegistry(), edges: listEdgeVcRegistry(), owners: inventoryOwners(), now });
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

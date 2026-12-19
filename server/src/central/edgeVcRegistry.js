/**
 * central/edgeVcRegistry.js — 엣지(법인 포탈)가 올린 **vCenter 등록 요약**의 중앙 보관 + 중앙 등록부와의 대조(v3.107.0 —
 * vCenter 법인 전환 시안 1판 1단계 · 사용자 컨펌 2026-12-19 '추천대로 Opus 로 1단계 구현' · 시안 docs/design/corp-federation-vcenter/).
 *
 * 왜: 엣지는 자기 vcenters.json 으로 vCenter 를 수집해 인벤토리를 올리지만, 중앙 스냅샷에는 **중앙 등록부에 같은 id 가 site 로 있을 때만**
 *   실린다(store.js 사이트 위임 분기). 그래서 같은 vCenter 를 법인과 중앙에 두 번 등록하고, 두 곳이 어긋나도 알 길이 없었다.
 *   1단계는 **동작을 바꾸지 않는다** — 엣지 요약을 받아 두고, 중앙 등록부와 나란히 대조해 보여 줄 뿐이다(전환 · 자동 생성은 2 · 3단계).
 *
 * 규칙(엣지가 보낸 것은 정제한다 — CLAUDE.md):
 *  - 개별 토큰으로 인증한 엣지만(이름 = 인증된 agent). 공유 토큰은 라우트가 403.
 *  - 아는 칸만: id · name · host(스킴 + 호스트[:포트] — 계정 · 경로 · 질의는 버린다) · enabled · maintenance · location(city · country · lat · lon).
 *    **비밀번호 · 계정 · 지역(region)은 받지 않는다** — 지역은 범위 판정 입력이라 중앙 등록부가 주인이다(v2.611 · 시안 '귀속은 중앙').
 *  - 판 번호(gen): 같은 엣지의 더 작은 판이 **직전 수신 뒤 15분 안에** 오면 늦게 온 옛 판으로 보고 버린다. 그보다 늦게 온 작은 판은
 *    엣지 시계가 뒤로 간 것으로 보고 받는다(영원히 굳지 않게).
 *  - 엣지가 등록부를 못 읽었으면 목록 없이 `unreadable` 로 온다 — 지난 목록을 지우지 않고 표지만 세운다(빈 목록 ≠ 0대).
 *  - 보관 파일(edge-vc-registry.json)을 읽지 못하면(읽기 오류) 덮어쓰지 않는다 — 수신은 503 성격으로 거절, 조회도 503.
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { readJsonFile } from '../util/jsonFileRead.js';   // 읽기 오류 ≠ 손상(손상만 보존본으로)
import { capStr } from '../util/capStr.js';   // central/* 상주 문자열은 평탄화해 자른다(TIM2607-01)
import { numOrNull } from '../util/numOrNull.js';
import { wellFormed, LEDGER_KEY_PREFIX } from '../util/ledgerId.js';
import { CORP_SWITCH_MAX_MS } from '../vcenter/registry.js';   // v3.110 전환 중 표지 시한(반증 4)   // v3.109 승인 · 자동 등록 id 는 등록부 규칙과 같게

const FILE = () => path.join(config.configDir, 'edge-vc-registry.json');
export const EDGE_VC_MAX_ITEMS = 500;     // 엣지 하나가 올릴 수 있는 vCenter 수(넘으면 잘라 받고 truncated 로 센다)
export const EDGE_VC_MAX_AGENTS = 1000;
export const EDGE_VC_OLD_GEN_WINDOW_MS = 15 * 60_000;
/** 요약이 이보다 오래되면 '낡음'(엣지 기본 주기 5분의 4배). */
export const EDGE_VC_STALE_MS = 20 * 60_000;

let _db = null;            // { agents: { [lc]: rec } }
let _readError = null;     // 읽기 오류 코드(있으면 쓰지 않는다)

const lc = (s) => String(s ?? '').trim().toLowerCase();
const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// eslint-disable-next-line no-control-regex
const CTRL = /[\x00-\x1f\x7f]/;

/** 주소 정규화 — 스킴 + 호스트[:포트] 만(계정 · 경로 · 질의 · 조각은 버린다). 못 읽으면 ''. 대조는 소문자로. */
export function normVcHost(v) {
  if (typeof v !== 'string' || !v || v.length > 2048) return '';
  let u; try { u = new URL(v.trim()); } catch { return ''; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  return capStr(`${u.protocol}//${u.host}`.toLowerCase(), 300);
}

/** 한 항목 정제 — 아는 칸만. 못 쓰면 null. */
export function sanitizeEdgeVcItem(raw) {
  if (!isPlain(raw)) return null;
  const id = typeof raw.id === 'string' || typeof raw.id === 'number' ? String(raw.id).trim() : '';
  if (!id || id.length > 128 || CTRL.test(id)) return null;
  const loc = isPlain(raw.location) ? raw.location : {};
  const lat = numOrNull(loc.lat); const lon = numOrNull(loc.lon);
  return {
    id,
    name: capStr(typeof raw.name === 'string' ? raw.name : '', 128),
    host: normVcHost(raw.host),
    enabled: raw.enabled !== false,
    maintenance: raw.maintenance === true,
    location: {
      city: capStr(typeof loc.city === 'string' ? loc.city : '', 64),
      country: capStr(typeof loc.country === 'string' ? loc.country : '', 64),
      lat: lat != null && lat >= -90 && lat <= 90 ? lat : null,
      lon: lon != null && lon >= -180 && lon <= 180 ? lon : null,
    },
  };
}

const parseDb = (text) => {
  const p = JSON.parse(text);
  if (!isPlain(p)) throw new Error('형식 오류');
  const agents = Object.create(null);
  if (isPlain(p.agents)) {
    for (const [k, r] of Object.entries(p.agents)) {
      if (!isPlain(r) || typeof r.agent !== 'string') continue;
      const items = Array.isArray(r.items) ? r.items.map(sanitizeEdgeVcItem).filter(Boolean).slice(0, EDGE_VC_MAX_ITEMS) : [];
      agents[lc(k)] = {
        agent: capStr(r.agent, 64), gen: Number.isFinite(r.gen) ? r.gen : 0, recvAt: Number.isFinite(r.recvAt) ? r.recvAt : 0,
        ...(Number.isFinite(r.edgeAt) ? { edgeAt: r.edgeAt } : {}),
        unreadable: isPlain(r.unreadable) ? { code: capStr(r.unreadable.code, 40), since: Number.isFinite(r.unreadable.since) ? r.unreadable.since : 0 } : null,
        items, truncated: Math.max(0, Number(r.truncated) || 0), dropped: Math.max(0, Number(r.dropped) || 0), listed: r.listed !== false,
      };
    }
  }
  return { agents };
};

function load() {
  if (_db && !_readError) return _db;
  const r = readJsonFile(FILE(), { parse: parseDb });
  if (r.kind === 'ok') { _db = r.value; _readError = null; return _db; }
  if (r.kind === 'read-error') {
    _readError = capStr(r.error?.code || 'read-error', 32);
    if (!_db) _db = { agents: Object.create(null) };
    return _db;
  }
  _readError = null;   // missing · corrupt(보존본으로 옮겨짐) — 빈 보관으로 시작
  _db = { agents: Object.create(null) };
  return _db;
}

function persist() {
  const out = {};
  for (const [k, r] of Object.entries(_db.agents)) out[k] = r;
  atomicWriteFileSync(FILE(), JSON.stringify({ v: 1, agents: out }), { mode: 0o600 });
}

/** 보관 파일 읽기 오류 코드(없으면 null). */
export function edgeVcRegistryLoadError() { load(); return _readError; }

/**
 * 엣지 요약 받기.
 * @param {string} agent 인증된 엣지 이름
 * @param {object} body { v, gen, edgeAt?, items?:[], unreadable?:{code} }
 * @returns {{ok:boolean, code?:string, reason?:string, stale?:true, accepted?:number, truncated?:number, dropped?:number, changed?:boolean}}
 */
export function ingestEdgeVcRegistry(agent, body, now = Date.now()) {
  // 반증 6: 자르면 앞 64자가 같은 두 엣지가 한 기록을 덮어쓴다 — 넘으면 거절(인증 이름은 그대로 대조된다).
  if (typeof agent !== 'string' || agent.trim().length > 64) return { ok: false, code: 'bad-agent', reason: '엣지 이름은 64자까지입니다.' };
  const name = capStr(agent, 64);
  if (!name) return { ok: false, code: 'bad-agent', reason: '엣지 이름이 없습니다.' };
  if (!isPlain(body)) return { ok: false, code: 'bad-body', reason: '본문은 객체여야 합니다.' };
  const gen = Number(body.gen);
  if (!Number.isFinite(gen) || gen <= 0) return { ok: false, code: 'bad-gen', reason: 'gen(판 번호)이 필요합니다.' };
  const unread = isPlain(body.unreadable);
  if (!unread && !Array.isArray(body.items)) return { ok: false, code: 'bad-items', reason: 'items(배열) 또는 unreadable 이 필요합니다.' };
  const db = load();
  if (_readError) return { ok: false, code: 'unreadable', reason: `중앙 보관 파일(edge-vc-registry.json)을 읽지 못했습니다(${_readError}) — 덮어쓰지 않습니다.` };
  const key = lc(name);
  const prev = db.agents[key] || null;
  if (!prev && Object.keys(db.agents).length >= EDGE_VC_MAX_AGENTS) return { ok: false, code: 'full', reason: `엣지 수 상한(${EDGE_VC_MAX_AGENTS})을 넘었습니다.` };
  if (prev && gen < prev.gen && now - prev.recvAt < EDGE_VC_OLD_GEN_WINDOW_MS) return { ok: true, stale: true, accepted: 0 };
  const edgeAt0 = Number(body.edgeAt);
  const edgeAt = Number.isFinite(edgeAt0) && edgeAt0 > 0 ? Math.min(edgeAt0, now) : null;   // 엣지 시각은 수신 시각으로 자른다
  let rec;
  if (unread) {
    rec = { ...(prev || { items: [], truncated: 0, dropped: 0, listed: false }), agent: name, gen, recvAt: now, ...(edgeAt != null ? { edgeAt } : {}),
      unreadable: { code: capStr(body.unreadable.code, 40) || 'unreadable', since: prev?.unreadable?.since || now } };
  } else {
    const seen = new Set(); const items = []; let dropped = 0; let truncated = 0;
    for (const raw of body.items) {
      const it = sanitizeEdgeVcItem(raw);
      if (!it || seen.has(it.id)) { dropped += 1; continue; }
      if (items.length >= EDGE_VC_MAX_ITEMS) { truncated += 1; continue; }
      seen.add(it.id); items.push(it);
    }
    rec = { agent: name, gen, recvAt: now, ...(edgeAt != null ? { edgeAt } : {}), unreadable: null, items, truncated, dropped, listed: true };
  }
  const sig = (r) => crypto.createHash('sha1').update(JSON.stringify([r.items, r.unreadable?.code || '', r.truncated, r.dropped])).digest('hex');
  const changed = !prev || sig(prev) !== sig(rec);
  db.agents[key] = rec;
  try { persist(); } catch (e) {
    // 반증 7: 쓰기에 실패하면 메모리도 되돌린다(500 을 받았는데 조회에는 새 값이 보이고 재시작하면 사라지지 않게).
    if (prev) db.agents[key] = prev; else delete db.agents[key];
    return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(e?.code || e?.message || e, 80)}` };
  }
  return { ok: true, accepted: unread ? 0 : rec.items.length, truncated: rec.truncated, dropped: rec.dropped, changed };
}

/**
 * 엣지 기록 지우기(반증 1 — 걷어낸 · 이름을 바꾼 엣지의 옛 요약이 '충돌' · '법인에만' 을 영원히 남겼다). 관리자 라우트만 부른다.
 * @returns {{ok:boolean, code?:string, reason?:string, removed?:object}}
 */
export function removeEdgeVcRecord(agent) {
  const db = load();
  if (_readError) return { ok: false, code: 'unreadable', reason: `중앙 보관 파일(edge-vc-registry.json)을 읽지 못했습니다(${_readError}) — 지우지 않았습니다.` };
  const key = lc(agent);
  const prev = db.agents[key];
  if (!prev) return { ok: false, code: 'not-found', reason: '그 엣지의 기록이 없습니다.' };
  delete db.agents[key];
  try { persist(); } catch (e) { db.agents[key] = prev; return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(e?.code || e?.message || e, 80)}` }; }
  return { ok: true, removed: { agent: prev.agent, count: prev.items.length, recvAt: prev.recvAt } };
}

/** 엣지별 보관 기록(사본). */
export function listEdgeVcRegistry() {
  const db = load();
  return Object.values(db.agents).map((r) => ({ ...r, items: r.items.map((it) => ({ ...it, location: { ...it.location } })) }));
}

/** 대조 상태 — API · 화면 · 시험이 함께 쓰는 키(바꾸지 않는다). */
export const VC_COMPARE_STATES = Object.freeze({
  match: '일치',
  'host-diff': '주소 다름',
  both: '양쪽 등록 — 전환 준비',
  'edge-only': '법인에만 있음',
  'central-only': '중앙에만 있음',
  conflict: '충돌 — 여러 엣지가 같은 id',
  central: '중앙 관리',
  corp: '법인 관리',   // v3.108 — 전환을 마친 항목(접속 정보는 법인, 중앙은 귀속만)
  'corp-deleted': '법인에서 삭제됨',   // v3.109(V5) — 담당 엣지의 신선한 목록에 없다 · 표시 후 중앙 확인
  switching: '전환 중',   // v3.110(전환 절차 나) — 중앙 직접 수집을 유지한 채 엣지 수집분과 수량을 맞춰 보는 중(한 주기 이상)
});

/** v3.110: 전환 중 표지 → 화면 값(아는 칸만). */
export function switchingView(sw, now = null) {
  const n = (x) => { const v = numOrNull(x); return v != null && v >= 0 ? v : null; };
  const cnt = (o) => (o && typeof o === 'object' ? { vms: n(o.vms), hosts: n(o.hosts) } : { vms: null, hosts: null });
  return {
    agent: capStr(sw?.agent, 64), since: n(sw?.since), central: cnt(sw?.central), edge: cnt(sw?.edge),
    ...(n(sw?.since) != null ? { until: n(sw.since) + CORP_SWITCH_MAX_MS } : {}),
    ...(now != null && switchExpired(sw, now) ? { expired: true } : {}),
    ...(sw?.lastCheck && typeof sw.lastCheck === 'object' ? { lastCheck: { at: n(sw.lastCheck.at), reason: capStr(sw.lastCheck.reason, 200) } } : {}),
  };
}

/** v3.110: 표지의 시한이 지났거나 모양이 틀렸나(vcenter/registry.js corpSwitchAgent 와 같은 규칙 — 대조는 순수 함수라 시각을 인자로 받는다). */
function switchExpired(sw, now) {
  if (!sw || typeof sw !== 'object' || typeof sw.agent !== 'string' || !sw.agent.trim()) return true;
  const since = Number(sw.since);
  return !Number.isFinite(since) || now - since > CORP_SWITCH_MAX_MS || since - now > 5 * 60_000;
}

/** v3.109: 중앙 등록부에 새로 만들 수 있는 id 인가(registry.js normalize 의 새 id 규칙과 같다). */
export function newIdAllowed(id) {
  const s = String(id ?? '');
  return !!s && s.length <= 128 && ![...s].some((c) => c.charCodeAt(0) < 32) && wellFormed(s) && !s.startsWith(LEDGER_KEY_PREFIX);
}

/**
 * 중앙 등록부 · 엣지 요약 · 인벤토리 소유를 id 로 대조한다(순수 — 파일 · 시계를 보지 않는다).
 * @param {{ central: object[], edges: object[], owners?: Map<string,string>, now: number, staleMs?: number }} a
 *   central = vcenter/registry listRegistry()(hasPassword 포함, 비밀 없음) · edges = listEdgeVcRegistry() · owners = vcenterId → 인벤토리 소유 엣지
 */
export function compareVcRegistries({ central = [], edges = [], owners = new Map(), now, staleMs = EDGE_VC_STALE_MS, localAgent = '', dismissed = new Set() }) {
  const byId = new Map();   // id → { central, edge:[{agent, item}] }
  const slot = (id) => { if (!byId.has(id)) byId.set(id, { central: null, edge: [] }); return byId.get(id); };
  for (const c of central) if (c && (typeof c.id === 'string' || typeof c.id === 'number') && String(c.id)) slot(String(c.id)).central = c;   // 반증 5: 손으로 고친 숫자 id
  const edgeRows = [];
  const edgeState = new Map();   // v3.109: 엣지 이름 → { fresh, readable, listed } — '법인에서 삭제됨' 은 담당 엣지의 확실한 목록에서만
  const uncertainAgents = new Set();   // 못 읽음 · 낡음 — 그 엣지의 목록은 지금 등록이라고 단정할 수 없다
  for (const e of edges) {
    const stale = !Number.isFinite(e.recvAt) || now - e.recvAt > staleMs;
    // 반증 2: 목록을 한 번도 받지 못한 엣지(첫 보고부터 못 읽음)의 수는 0 이 아니라 모름(null)이다.
    edgeRows.push({ agent: e.agent, recvAt: e.recvAt || null, stale, unreadable: e.unreadable ? { code: e.unreadable.code, since: e.unreadable.since || null } : null, count: e.listed === false ? null : e.items.length, truncated: e.truncated || 0, dropped: e.dropped || 0 });
    if (e.unreadable || stale) uncertainAgents.add(lc(e.agent));
    // 반증 4(v3.109): 상한을 넘겨 잘린 목록(truncated)은 '없음' 을 단정할 수 없다 — 법인에서 삭제됨 판정에서 뺀다.
    edgeState.set(lc(e.agent), { sure: !stale && !e.unreadable && e.listed !== false && !(e.truncated > 0) });
    for (const it of e.items) slot(it.id).edge.push({ agent: e.agent, item: it, stale });
  }
  const hostIds = new Map();   // 정규화 주소 → 중앙 id(반증 2)
  for (const c of central) { const h = c ? normVcHost(c.host) : ''; if (h && !hostIds.has(h)) hostIds.set(h, String(c.id)); }
  const rows = [];
  for (const [id, s] of byId) {
    const c = s.central;
    const site = !!c && c.collectMode === 'site';
    // 반증 1: 낡은 요약은 충돌 판정에 넣지 않는다 — 걷어낸 엣지의 옛 기록이 새 엣지와 영원히 '충돌' 로 보였다. 신선한 것이 있으면 그것을 쓴다.
    const fresh = s.edge.filter((x) => !x.stale);
    const use = fresh.length ? fresh : s.edge;
    const agents = [...new Set(use.map((x) => lc(x.agent)))];
    const owner = owners.get(id) || '';
    const e0 = use[0] || null;
    const cHost = c ? normVcHost(c.host) : '';
    const eHost = e0 ? e0.item.host : '';
    const corp = !!c && c.managedBy === 'corp';
    const corpAgent = corp ? String(c.corpAgent || '') : '';
    // 반증 4(v3.110): '전환 중' 표지가 있으면 다른 상태(엣지가 요약에서 뺌 · 여러 엣지 · 낡음)보다 먼저 보인다 — 취소 버튼이 사라져 표지를 뗄 수 없었다.
    const hasSwitch = !!c && !site && !corp && !!c.corpSwitch && typeof c.corpSwitch === 'object';
    let state;
    if (hasSwitch) state = 'switching';
    else if (agents.length > 1) state = 'conflict';
    else if (corp) {
      // V5: 담당 엣지가 신선하고 읽을 수 있는 목록을 보냈는데 이 id 가 없다 → 법인에서 지웠다(표시만 — 중앙 확인을 기다린다).
      const listedByOwner = s.edge.some((x) => !x.stale && lc(x.agent) === lc(corpAgent));
      state = !listedByOwner && edgeState.get(lc(corpAgent))?.sure ? 'corp-deleted' : 'corp';
    }
    else if (!c) state = 'edge-only';
    else if (!e0) state = site ? 'central-only' : 'central';
    else if (!site) state = 'both';
    else state = cHost && eHost && cHost === eHost ? 'match' : 'host-diff';
    const flags = [];
    if (c && site && c.hasPassword) flags.push('central-password');   // 중앙에 비밀번호가 남은 엣지 수집 항목(결정 D3 와 어긋남 — 전환 때 지울 대상)
    if ((state === 'both' || state === 'switching') && cHost && eHost && cHost !== eHost) flags.push('host-diff');
    if (e0 && owner && lc(owner) !== lc(e0.agent)) flags.push('owner-diff');   // 자료 주인(첫 push 엣지)과 요약을 올린 엣지가 다르다
    if (e0 && !fresh.length) flags.push('edge-stale');
    if (hasSwitch) {
      if (switchExpired(c.corpSwitch, now)) flags.push('switch-expired');
      if (!s.edge.some((x) => !x.stale && lc(x.agent) === lc(c.corpSwitch.agent))) flags.push('switch-edge-missing');
      if (agents.length > 1) flags.push('multi-edge');
    }   // 이 행의 엣지 근거가 낡은 요약뿐이다
    if (fresh.length && fresh.length < s.edge.length) flags.push('stale-dup');   // 낡은 다른 엣지에도 같은 id 가 남아 있다(걷어낸 엣지면 기록을 지울 것)
    if (corp) {
      // v3.108: 법인 관리 항목 — 담당 엣지의 요약에 없거나(3단계 '법인에서 삭제됨' 전의 표지) 다른 엣지가 올리거나 주소가 아직 반영되지 않았으면 표시만.
      if (!e0) { if (state !== 'corp-deleted') flags.push(uncertainAgents.has(lc(corpAgent)) || !edgeState.has(lc(corpAgent)) ? 'owner-unreadable' : 'corp-not-listed'); }
      else if (lc(e0.agent) !== lc(corpAgent)) flags.push('corp-agent-diff');
      if (e0 && cHost && eHost && cHost !== eHost) flags.push('host-diff');
    }
    if (state === 'central-only') {
      // 담당 엣지가 못 읽는 중 · 낡음이면 빠졌다고 단정하지 않는다. 담당을 모르면 그런 엣지가 하나라도 있을 때 표지(반증 2).
      if (owner ? uncertainAgents.has(lc(owner)) : uncertainAgents.size > 0) flags.push('owner-unreadable');
    }
    // v3.108 전환 절차 가: '일치' 이고 근거가 신선한 엣지 하나 · 자료 주인과 같은 엣지일 때만 전환할 수 있다(아니면 사유).
    let convertible = false; let blockReason = '';
    if (state === 'match') {
      if (!fresh.length) blockReason = '엣지 요약이 낡았습니다 — 엣지가 다시 보낸 뒤 전환하세요.';
      else if (flags.includes('owner-diff')) blockReason = '자료 주인 엣지와 요약을 올린 엣지가 다릅니다 — 엣지 이관 화면에서 담당을 먼저 맞추세요.';
      else if (uncertainAgents.has(lc(e0.agent))) blockReason = '그 엣지가 등록부를 못 읽는 중입니다.';
      else convertible = true;
    }
    // v3.110 전환 절차 나: '양쪽 등록'(중앙 직접 + 엣지 등록) — 근거가 신선한 엣지 하나 · 같은 주소 · 자료 주인과 같음 · 못 읽는 중 아님 · 로컬 수집 프로세스 아님.
    //   수량 대조(중앙 수집 결과 ↔ 엣지 인벤토리)는 스냅샷이 필요해 central/vcCorp.js 가 한다.
    let switchable = false; let switchBlock = '';
    if (state === 'both') {
      if (!fresh.length) switchBlock = '엣지 요약이 낡았습니다 — 엣지가 다시 보낸 뒤 전환하세요.';
      else if (flags.includes('host-diff') || !cHost || !eHost) switchBlock = '중앙 · 엣지 주소가 다릅니다 — 같은 vCenter 인지 먼저 맞추세요.';
      else if (flags.includes('owner-diff')) switchBlock = '자료 주인 엣지와 요약을 올린 엣지가 다릅니다 — 엣지 이관 화면에서 담당을 먼저 맞추세요.';
      else if (uncertainAgents.has(lc(e0.agent))) switchBlock = '그 엣지가 등록부를 못 읽는 중입니다.';
      else if (localAgent && lc(e0.agent) === lc(localAgent)) switchBlock = '중앙의 로컬 수집 프로세스입니다(법인 엣지가 아님).';
      else switchable = true;
    }
    // v3.109 승인 대기(V1): 엣지에만 있는 항목 — 근거가 신선한 엣지 하나 · 그 엣지가 읽을 수 있음 · 새로 만들 수 있는 id · 주소 있음 · 로컬 수집 프로세스 아님.
    let approvable = false; let approveBlock = '';
    if (state === 'edge-only') {
      if (!fresh.length) approveBlock = '엣지 요약이 낡았습니다.';
      else if (uncertainAgents.has(lc(e0.agent))) approveBlock = '그 엣지가 등록부를 못 읽는 중입니다.';
      else if (localAgent && lc(e0.agent) === lc(localAgent)) approveBlock = '중앙의 로컬 수집 프로세스입니다(법인 엣지가 아님).';
      else if (!newIdAllowed(id)) approveBlock = 'id 에 등록부가 받지 않는 문자가 있습니다 — 엣지에서 id 를 바꾸세요.';
      else if (!eHost) approveBlock = '주소가 없습니다.';
      // 반증 1: 인벤토리 주인(먼저 자료를 올린 엣지)이 다른 엣지면 그 자료를 이 엣지의 법인 · 지역으로 귀속하게 된다 — 엣지 이관으로 맞춘 뒤.
      else if (owner && lc(owner) !== lc(e0.agent)) approveBlock = '자료 주인 엣지가 다릅니다 — 엣지 이관 화면에서 담당을 먼저 맞추세요.';
      // 반증 2: 같은 주소가 다른 id 로 중앙에 있으면 같은 vCenter 를 두 번 수집한다.
      else if (hostIds.has(eHost) && hostIds.get(eHost) !== id) approveBlock = `같은 주소가 중앙에 id ${capStr(hostIds.get(eHost), 64)} 로 등록돼 있습니다 — 한쪽 id 를 맞추세요.`;
      else approvable = true;
      if (dismissed.has(`${lc(e0.agent)}\u0000${id}`)) flags.push('dismissed');
    }
    rows.push({
      id, state, label: VC_COMPARE_STATES[state], flags, convertible, ...(blockReason ? { blockReason } : {}),
      approvable, ...(approveBlock ? { approveBlock } : {}), switchable, ...(switchBlock ? { switchBlock } : {}),
      central: c ? { name: capStr(c.name, 128), host: cHost, collectMode: site ? 'site' : 'direct', enabled: c.enabled !== false, maintenance: c.maintenance === true, region: capStr(c.location?.region, 32),
        ...(corp ? { managedBy: 'corp', corpAgent: capStr(corpAgent, 64), corpSince: Number(c.corpSince) || null } : {}),
        ...(state === 'switching' ? { switching: switchingView(c.corpSwitch, now) } : {}) } : null,
      edge: s.edge.map((x) => ({ agent: x.agent, name: x.item.name, host: x.item.host, enabled: x.item.enabled, maintenance: x.item.maintenance, stale: x.stale })),
      owner: owner || '',
    });
  }
  rows.sort((a, b) => a.id.localeCompare(b.id));
  const counts = Object.fromEntries(Object.keys(VC_COMPARE_STATES).map((k) => [k, 0]));
  let centralPassword = 0;
  for (const r of rows) { counts[r.state] += 1; if (r.flags.includes('central-password')) centralPassword += 1; }
  edgeRows.sort((a, b) => a.agent.localeCompare(b.agent));
  return { rows, edges: edgeRows, labels: VC_COMPARE_STATES, summary: { counts, centralPassword, total: rows.length } };
}

export function _resetEdgeVcRegistryForTest() { _db = null; _readError = null; }

/**
 * central/edgeVcRegistry.js — 엣지(법인 포탈)가 올린 **vCenter 등록 요약**의 중앙 보관 + 중앙 등록부와의 대조(v3.107.0 —
 * vCenter 법인 전환 시안 1판 1단계 · 사용자 컨펌 2026-12-19 '추천대로 Opus 로 1단계 구현' · 시안 docs/design/corp-federation-vcenter/).
 *
 * 왜: 엣지는 자기 vcenters.json 으로 vCenter 를 수집해 인벤토리를 올리지만, 중앙 스냅샷에는 **중앙 등록부에 같은 id 가 site 로 있을 때만**
 *   실린다(store.js 사이트 위임 분기). 그래서 같은 vCenter 를 법인과 중앙에 두 번 등록하고, 두 곳이 어긋나도 알 길이 없었다.
 *   1단계는 **동작을 바꾸지 않는다** — 엣지 요약을 받아 두고, 중앙 등록부와 나란히 대조해 보여 줄 뿐이다(전환 · 자동 생성은 2 · 3단계).
 *
 * 규칙(엣지가 보낸 것은 정제한다 — CLAUDE.md):
 *  - 개별 토큰으로 인증한 엣지의 요약만 대조 · 전환 · 자동 등록의 근거다(이름 = 인증된 agent).
 *    v3.111(설계 정렬 V4 — 시안 '공유 토큰 엣지가 올림 → 승인 대기 — 개별 토큰 필요'): 공유 토큰 요약은 403 대신 **따로**(shared) 받아 두고 표시만 한다 —
 *    같은 이름의 개별 토큰 기록을 덮지 못하고(따로 보관) 항목을 만들거나 인벤토리를 받는 근거가 되지 않는다. 이름 수 상한 EDGE_VC_MAX_SHARED.
 *  - 아는 칸만: id · name · host(스킴 + 호스트[:포트] — 계정 · 경로 · 질의는 버린다) · enabled · maintenance · pollIntervalSec · timeoutMs(v3.111 V8 — 보기만) ·
 *    location(city · country · lat · lon).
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

const FILE = () => path.join(config.configDir, 'edge-vc-registry.json');
export const EDGE_VC_MAX_ITEMS = 500;     // 엣지 하나가 올릴 수 있는 vCenter 수(넘으면 잘라 받고 truncated 로 센다)
export const EDGE_VC_MAX_AGENTS = 1000;
/** v3.111(V4): 공유 토큰으로 온 요약을 받아 둘 엣지 이름 수 상한 — 이름이 인증되지 않아 아무 이름이나 만들 수 있으므로 작게 둔다. */
export const EDGE_VC_MAX_SHARED = 20;   // 반증 v3.111-V7: 100 × 500 항목이면 보관 파일 수십 MB · 보고마다 수백 ms 동기 쓰기(공유 토큰은 여러 엣지가 나눠 가진 옛 토큰)
export const EDGE_VC_MAX_SHARED_ITEMS = 50;   // 공유 토큰 요약은 표시만 — 이름당 항목 상한
export const EDGE_VC_SHARED_EXPIRE_MS = 7 * 86_400_000;   // 7일 넘게 안 온 공유 토큰 기록은 다음 수신 때 버린다
const PERSIST_QUIET_MS = 5 * 60_000;   // 내용이 같으면 수신 시각만 메모리에서 바꾸고 5분에 한 번만 파일에 쓴다
/** v3.111(전환 절차 나 3단계): 중앙 직접 수집에서 법인 관리로 바꾼 뒤 '전환 중' 으로 보이는 기간(엣지 요약 · 인벤토리 기본 주기 한 번). */
export const SWITCH_MIN_MS = 5 * 60_000;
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

/** 범위 안 정수(글자 수치도 수로) — 아니면 null. */
function intIn(v, min, max) { const n = numOrNull(v); return n != null && Number.isInteger(n) && n >= min && n <= max ? n : null; }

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
    // v3.111(V8): 수집 주기(초) · 시한(ms) — 법인이 주인 · 중앙은 보기만. 수가 아니거나 범위 밖이면 null(모름 — 0 이 아니다).
    pollIntervalSec: intIn(raw.pollIntervalSec, 0, 86_400),
    timeoutMs: intIn(raw.timeoutMs, 0, 600_000),
    location: {
      city: capStr(typeof loc.city === 'string' ? loc.city : '', 64),
      country: capStr(typeof loc.country === 'string' ? loc.country : '', 64),
      lat: lat != null && lat >= -90 && lat <= 90 ? lat : null,
      lon: lon != null && lon >= -180 && lon <= 180 ? lon : null,
    },
  };
}

function parseRec(r) {
  const items = Array.isArray(r.items) ? r.items.map(sanitizeEdgeVcItem).filter(Boolean).slice(0, EDGE_VC_MAX_ITEMS) : [];
  return {
    agent: capStr(r.agent, 64), gen: Number.isFinite(r.gen) ? r.gen : 0, recvAt: Number.isFinite(r.recvAt) ? r.recvAt : 0,
    ...(Number.isFinite(r.edgeAt) ? { edgeAt: r.edgeAt } : {}),
    unreadable: isPlain(r.unreadable) ? { code: capStr(r.unreadable.code, 40), since: Number.isFinite(r.unreadable.since) ? r.unreadable.since : 0 } : null,
    items, truncated: Math.max(0, Number(r.truncated) || 0), dropped: Math.max(0, Number(r.dropped) || 0), listed: r.listed !== false,
  };
}

const parseDb = (text) => {
  const p = JSON.parse(text);
  if (!isPlain(p)) throw new Error('형식 오류');
  const agents = Object.create(null);
  if (isPlain(p.agents)) {
    for (const [k, r] of Object.entries(p.agents)) {
      if (!isPlain(r) || typeof r.agent !== 'string') continue;
      agents[lc(k)] = parseRec(r);
    }
  }
  const shared = Object.create(null);
  if (isPlain(p.shared)) {
    for (const [k, r] of Object.entries(p.shared)) {
      if (!isPlain(r) || typeof r.agent !== 'string') continue;
      if (Object.keys(shared).length >= EDGE_VC_MAX_SHARED) break;
      shared[lc(k)] = { ...parseRec(r), shared: true };
    }
  }
  return { agents, shared };
};

function load() {
  if (_db && !_readError) return _db;
  const r = readJsonFile(FILE(), { parse: parseDb });
  if (r.kind === 'ok') { _db = r.value; _readError = null; return _db; }
  if (r.kind === 'read-error') {
    _readError = capStr(r.error?.code || 'read-error', 32);
    if (!_db) _db = { agents: Object.create(null), shared: Object.create(null) };
    return _db;
  }
  _readError = null;   // missing · corrupt(보존본으로 옮겨짐) — 빈 보관으로 시작
  _db = { agents: Object.create(null), shared: Object.create(null) };
  return _db;
}

function persist() {
  const out = {};
  for (const [k, r] of Object.entries(_db.agents)) out[k] = r;
  const sh = {};
  for (const [k, r] of Object.entries(_db.shared || {})) sh[k] = r;
  atomicWriteFileSync(FILE(), JSON.stringify({ v: 1, agents: out, shared: sh }), { mode: 0o600 });
}

/** 보관 파일 읽기 오류 코드(없으면 null). */
export function edgeVcRegistryLoadError() { load(); return _readError; }

/**
 * 엣지 요약 받기.
 * @param {string} agent 인증된 엣지 이름
 * @param {object} body { v, gen, edgeAt?, items?:[], unreadable?:{code} }
 * @returns {{ok:boolean, code?:string, reason?:string, stale?:true, accepted?:number, truncated?:number, dropped?:number, changed?:boolean}}
 */
export function ingestEdgeVcRegistry(agent, body, now = Date.now(), { shared = false } = {}) {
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
  // v3.111(V4): 공유 토큰 요약은 따로 둔다 — 이름이 인증되지 않았으므로 같은 이름의 개별 토큰 엣지 기록을 덮지 못하고, 대조 · 전환 · 자동 등록의 근거가 되지 않는다.
  if (!db.shared) db.shared = Object.create(null);
  const box = shared ? db.shared : db.agents;
  const cap = shared ? EDGE_VC_MAX_SHARED : EDGE_VC_MAX_AGENTS;
  if (shared) for (const [k, r] of Object.entries(box)) if (k !== key && !(now - (Number(r?.recvAt) || 0) <= EDGE_VC_SHARED_EXPIRE_MS)) delete box[k];
  const prev = box[key] || null;
  if (!prev && Object.keys(box).length >= cap) return { ok: false, code: 'full', reason: `${shared ? '공유 토큰 ' : ''}엣지 수 상한(${cap})을 넘었습니다.` };
  if (prev && gen < prev.gen && now - prev.recvAt < EDGE_VC_OLD_GEN_WINDOW_MS) return { ok: true, stale: true, accepted: 0, gen: prev.gen };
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
      if (items.length >= (shared ? EDGE_VC_MAX_SHARED_ITEMS : EDGE_VC_MAX_ITEMS)) { truncated += 1; continue; }
      seen.add(it.id); items.push(it);
    }
    rec = { agent: name, gen, recvAt: now, ...(edgeAt != null ? { edgeAt } : {}), unreadable: null, items, truncated, dropped, listed: true };
  }
  const sig = (r) => crypto.createHash('sha1').update(JSON.stringify([r.items, r.unreadable?.code || '', r.truncated, r.dropped])).digest('hex');
  const changed = !prev || sig(prev) !== sig(rec);
  if (shared) rec.shared = true;
  // 반증 v3.111-V7: 내용이 그대로면 매 보고 전체 파일을 동기로 다시 쓰지 않는다(수신 시각은 메모리에 · 5분에 한 번 기록).
  const lastPersist = Number(prev?.persistAt) || 0;
  if (!changed && prev && !prev.unreadable === !rec.unreadable && now - lastPersist >= 0 && now - lastPersist < PERSIST_QUIET_MS) {
    box[key] = { ...rec, persistAt: lastPersist };
    return { ok: true, accepted: unread ? 0 : rec.items.length, truncated: rec.truncated, dropped: rec.dropped, changed, gen };
  }
  rec.persistAt = now;
  box[key] = rec;
  try { persist(); } catch (e) {
    // 반증 7: 쓰기에 실패하면 메모리도 되돌린다(500 을 받았는데 조회에는 새 값이 보이고 재시작하면 사라지지 않게).
    if (prev) box[key] = prev; else delete box[key];
    return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(e?.code || e?.message || e, 80)}` };
  }
  return { ok: true, accepted: unread ? 0 : rec.items.length, truncated: rec.truncated, dropped: rec.dropped, changed, gen };
}

/**
 * 엣지 기록 지우기(반증 1 — 걷어낸 · 이름을 바꾼 엣지의 옛 요약이 '충돌' · '법인에만' 을 영원히 남겼다). 관리자 라우트만 부른다.
 * @returns {{ok:boolean, code?:string, reason?:string, removed?:object}}
 */
export function removeEdgeVcRecord(agent) {
  const db = load();
  if (_readError) return { ok: false, code: 'unreadable', reason: `중앙 보관 파일(edge-vc-registry.json)을 읽지 못했습니다(${_readError}) — 지우지 않았습니다.` };
  const key = lc(agent);
  // v3.111(V4): 개별 토큰 기록과 공유 토큰 기록을 함께 지운다(같은 이름이면 둘 다 — 걷어낸 엣지).
  const prevA = db.agents[key]; const prevS = db.shared?.[key];
  if (!prevA && !prevS) return { ok: false, code: 'not-found', reason: '그 엣지의 기록이 없습니다.' };
  delete db.agents[key]; if (db.shared) delete db.shared[key];
  try { persist(); } catch (e) { if (prevA) db.agents[key] = prevA; if (prevS) db.shared[key] = prevS; return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(e?.code || e?.message || e, 80)}` }; }
  const prev = prevA || prevS;
  return { ok: true, removed: { agent: prev.agent, count: (prevA?.items.length || 0) + (prevS?.items.length || 0), recvAt: Math.max(prevA?.recvAt || 0, prevS?.recvAt || 0) } };
}

const copyRec = (r) => ({ ...r, items: r.items.map((it) => ({ ...it, location: { ...it.location } })) });
/** 엣지별 보관 기록(사본) — 개별 토큰으로 온 것만(대조 · 전환 · 자동 등록의 근거). */
export function listEdgeVcRegistry() {
  const db = load();
  return Object.values(db.agents).map(copyRec);
}
/** v3.111(V4): 공유 토큰으로 온 요약(사본, shared:true) — 표시만('승인 대기 — 개별 토큰 필요'). */
export function listSharedEdgeVcRegistry() {
  const db = load();
  return Object.values(db.shared || {}).map(copyRec);
}

/** 대조 상태 — API · 화면 · 시험이 함께 쓰는 키(바꾸지 않는다). 라벨은 설계서(시안 '어긋나는 경우 아홉 가지' · 중앙 화면 표) 문구. */
export const VC_COMPARE_STATES = Object.freeze({
  match: '일치',
  'host-diff': '주소 다름',   // v3.111(V14): 엣지 수집 항목뿐 아니라 중앙 직접 수집 항목도 — 전환 대상에서 빼고 양쪽 주소를 나란히 보인다
  both: '양쪽 등록 — 전환 준비',
  'edge-only': '승인 대기',   // v3.111(V14): 법인에만 있는 항목 = 승인 대기(설계 표 문구)
  'need-token': '승인 대기 — 개별 토큰 필요',   // v3.111(V4): 공유 토큰 엣지만 올린 항목 — 이름이 인증되지 않아 만들지 않는다
  'central-only': '중앙에만 있음',
  conflict: '충돌 — 다른 엣지와 같은 id',   // v3.111(V11)
  central: '중앙 관리',
  corp: '법인 관리',   // v3.108 — 전환을 마친 항목(접속 정보는 법인, 중앙은 귀속만)
  'corp-deleted': '법인에서 삭제됨',   // v3.109(V5) — 담당 엣지의 신선한 목록에 없다 · 표시 후 중앙 확인
  switching: '전환 중',   // v3.111(전환 절차 나 3단계): 중앙 직접 수집에서 법인 관리로 바꾼 **직후 한 주기**(SWITCH_MIN_MS)
});

/** v3.109: 중앙 등록부에 새로 만들 수 있는 id 인가(registry.js normalize 의 새 id 규칙과 같다). */
export function newIdAllowed(id) {
  const s = String(id ?? '');
  return !!s && s.length <= 128 && ![...s].some((c) => c.charCodeAt(0) < 32) && wellFormed(s) && !s.startsWith(LEDGER_KEY_PREFIX);
}

/**
 * 중앙 등록부 · 엣지 요약 · 인벤토리 소유를 id 로 대조한다(순수 — 파일 · 시계를 보지 않는다).
 * @param {{ central: object[], edges: object[], shared?: object[], owners?: Map<string,string>, now: number, staleMs?: number, localAgent?: string, dismissed?: Set<string> }} a
 *   central = vcenter/registry listRegistry()(hasPassword 포함, 비밀 없음) · edges = listEdgeVcRegistry()(개별 토큰) · shared = listSharedEdgeVcRegistry()(공유 토큰 — 표시만) ·
 *   owners = vcenterId → 인벤토리 소유 엣지
 *
 * v3.111(설계 정렬 — 전환 절차 나 2단계): '양쪽 등록' 행의 prepAgent = 전환 준비 중인 엣지 — 중앙 직접 수집 항목과 **같은 주소**로 그 id 를 올린 **신선한 개별 토큰 엣지가 하나**이고
 *   그 엣지가 못 읽는 중이 아니며 중앙의 로컬 수집 프로세스가 아닐 때. 중앙은 그 엣지의 인벤토리만 **받아 두고**(화면은 중앙 수집분 — store.js 는 site 항목만 엣지 자료를 싣는다)
 *   관리자가 '법인 관리로 전환' 을 누를 때 VM · 호스트 수를 나란히 비교한다(central/vcCorp.js). 수신 허용 · 정리(central/vcPrep.js directPrepOwners)도 이 값 하나를 쓴다.
 */
export function compareVcRegistries({ central = [], edges = [], shared = [], owners = new Map(), now, staleMs = EDGE_VC_STALE_MS, localAgent = '', dismissed = new Set(), corpOf = null, edgeCorp = null }) {
  const localUnknown = localAgent === '\u0000local-unknown';   // vcPrep.LOCAL_UNKNOWN — 로컬 수집 프로세스를 못 읽음(안전측: 준비 · 승인 근거 없음)
  const byId = new Map();   // id → { central, edge:[{agent, item, stale}], shared:[{agent, stale}] }
  const slot = (id) => { if (!byId.has(id)) byId.set(id, { central: null, edge: [], shared: [] }); return byId.get(id); };
  for (const c of central) if (c && (typeof c.id === 'string' || typeof c.id === 'number') && String(c.id)) slot(String(c.id)).central = c;   // 반증 5: 손으로 고친 숫자 id
  const edgeRows = [];
  const edgeInfo = new Map();   // 엣지 이름(소문자) → { stale, unreadable, sure, recvAt }
  const mkEdgeRow = (e, isShared) => {
    const stale = !Number.isFinite(e.recvAt) || now - e.recvAt > staleMs;
    // 반증 2: 목록을 한 번도 받지 못한 엣지(첫 보고부터 못 읽음)의 수는 0 이 아니라 모름(null)이다.
    edgeRows.push({ agent: e.agent, recvAt: e.recvAt || null, stale, unreadable: e.unreadable ? { code: e.unreadable.code, since: e.unreadable.since || null } : null,
      count: e.listed === false ? null : e.items.length, truncated: e.truncated || 0, dropped: e.dropped || 0, ...(isShared ? { shared: true } : {}) });
    return stale;
  };
  for (const e of edges) {
    const stale = mkEdgeRow(e, false);
    // 반증 4(v3.109): 상한을 넘겨 잘린 목록(truncated)은 '없음' 을 단정할 수 없다 — 법인에서 삭제됨 판정에서 뺀다.
    edgeInfo.set(lc(e.agent), { stale, unreadable: !!e.unreadable, recvAt: e.recvAt || null, sure: !stale && !e.unreadable && e.listed !== false && !(e.truncated > 0) });
    for (const it of e.items) slot(it.id).edge.push({ agent: e.agent, item: it, stale });
  }
  for (const e of shared) {
    const stale = mkEdgeRow(e, true);
    for (const it of e.items) slot(it.id).shared.push({ agent: e.agent, item: it, stale, recvAt: e.recvAt || 0 });
  }
  const hostIds = new Map();   // 정규화 주소 → 중앙 id(반증 2)
  for (const c of central) { const h = c ? normVcHost(c.host) : ''; if (h && !hostIds.has(h)) hostIds.set(h, String(c.id)); }
  const anyUnreadable = [...edgeInfo.values()].some((x) => x.unreadable);
  const anyStale = [...edgeInfo.values()].some((x) => x.stale);
  const rows = [];
  for (const [id, s] of byId) {
    const c = s.central;
    const site = !!c && c.collectMode === 'site';
    // 반증 1: 낡은 요약은 충돌 판정에 넣지 않는다 — 걷어낸 엣지의 옛 기록이 새 엣지와 영원히 '충돌' 로 보였다. 신선한 것이 있으면 그것을 쓴다.
    const fresh = s.edge.filter((x) => !x.stale);
    const use = fresh.length ? fresh : s.edge;
    const agents = [...new Set(use.map((x) => lc(x.agent)))];
    const owner = owners.get(id) || '';
    const corp = !!c && c.managedBy === 'corp';
    const corpAgent = corp ? String(c.corpAgent || '') : '';
    // v3.111(V11): 법인 관리 항목은 담당 엣지(corpAgent)의 요약이 기준이다 — 다른 엣지가 같은 id 를 올려도 주인을 바꾸지 않는다.
    const e0 = corp ? (s.edge.find((x) => lc(x.agent) === lc(corpAgent)) || null) : (use[0] || null);
    const cHost = c ? normVcHost(c.host) : '';
    const eHost = e0 ? normVcHost(e0.item.host) : '';   // 보관분은 수신 때 정규화됐지만 대조는 순수 함수 — 다시 맞춘다(멱등)
    let state;
    if (corp) {
      // V5: 담당 엣지가 신선하고 읽을 수 있는 목록을 보냈는데 이 id 가 없다 → 법인에서 지웠다(표시만 — 중앙 확인을 기다린다).
      const listedByOwner = s.edge.some((x) => !x.stale && lc(x.agent) === lc(corpAgent));
      const switchedAt = Number(c.corpSwitchedAt) || 0;
      if (!listedByOwner && edgeInfo.get(lc(corpAgent))?.sure) state = 'corp-deleted';
      else if (switchedAt > 0 && now >= switchedAt && now - switchedAt < SWITCH_MIN_MS) state = 'switching';
      else state = 'corp';
    }
    else if (agents.length > 1) state = 'conflict';
    else if (!c) state = e0 ? 'edge-only' : 'need-token';
    else if (!e0) state = site ? 'central-only' : 'central';
    else if (cHost && eHost && cHost === eHost) state = site ? 'match' : 'both';
    else state = 'host-diff';   // v3.111(V14): 중앙 직접 수집 + 다른 주소도 '주소 다름'(전환 대상에서 뺀다)
    const flags = [];
    if (c && site && c.hasPassword) flags.push('central-password');   // 중앙에 비밀번호가 남은 엣지 수집 항목(결정 D3 와 어긋남 — 전환 때 지울 대상)
    if (e0 && owner && lc(owner) !== lc(e0.agent) && !corp) flags.push('owner-diff');   // 자료 주인(첫 push 엣지)과 요약을 올린 엣지가 다르다
    if (fresh.length && fresh.length < s.edge.length) flags.push('stale-dup');   // 낡은 다른 엣지에도 같은 id 가 남아 있다(걷어낸 엣지면 기록을 지울 것)
    if (corp) {
      // V11: 다른 신선한 엣지도 같은 id 를 올리면 충돌 표지(상태 · 담당은 그대로).
      if (fresh.some((x) => lc(x.agent) !== lc(corpAgent))) flags.push('conflict');
      if (!e0 && state !== 'corp-deleted' && edgeInfo.has(lc(corpAgent)) && !edgeInfo.get(lc(corpAgent)).stale && !edgeInfo.get(lc(corpAgent)).unreadable) flags.push('corp-not-listed');   // 잘린 목록 · 목록 없음
      if (e0 && cHost && eHost && cHost !== eHost) flags.push('host-diff');
    }
    // v3.111(V12): '법인 등록분 못 읽음' · '등록 요약 낡음' 을 따로 단다 — 이 행의 근거 엣지(법인 관리 = 담당 · 그 밖 = 자료 주인 또는 요약을 올린 엣지).
    const rel = corp ? corpAgent : (e0 ? e0.agent : owner);
    const ri = rel ? edgeInfo.get(lc(rel)) : null;
    let lastRecvAt = ri ? ri.recvAt : null;
    if (rel) {
      if (ri?.unreadable) flags.push('owner-unreadable');
      if (ri ? ri.stale : corp) flags.push('owner-stale');   // 낡음(법인 관리 항목은 담당 엣지 기록이 없어도 — 받은 적 없음) — 마지막 수신 시각을 함께 보인다
    } else if (state === 'central-only') {
      // 담당을 모르면 그런 엣지가 하나라도 있을 때 표지(반증 2 — 빠졌다고 단정하지 않는다).
      if (anyUnreadable) flags.push('owner-unreadable');
      if (anyStale) flags.push('owner-stale');
    }
    if (s.shared.length && state !== 'need-token') flags.push('shared-token');   // V4: 공유 토큰 엣지도 같은 id 를 올림(개별 토큰이 필요 — 근거로 쓰지 않는다)
    if (state === 'need-token') lastRecvAt = Math.max(...s.shared.map((x) => Number(x.recvAt) || 0), 0) || null;
    // v3.108 전환 절차 가: '일치' 이고 근거가 신선한 엣지 하나 · 자료 주인과 같은 엣지일 때만 전환할 수 있다(아니면 사유).
    let convertible = false; let blockReason = '';
    if (state === 'match') {
      if (!fresh.length) blockReason = '엣지 요약이 낡았습니다 — 엣지가 다시 보낸 뒤 전환하세요.';
      else if (flags.includes('owner-diff')) blockReason = '자료 주인 엣지와 요약을 올린 엣지가 다릅니다 — 엣지 이관 화면에서 담당을 먼저 맞추세요.';
      else if (ri?.unreadable) blockReason = '그 엣지가 등록부를 못 읽는 중입니다.';
      else convertible = true;
    }
    if (state === 'host-diff') blockReason = `중앙 · 엣지 주소가 다릅니다(중앙 ${cHost || '없음'} · 엣지 ${eHost || '없음'}) — 같은 vCenter 인지 사람이 정하세요. 전환 대상에서 뺐습니다.`;
    // v3.111 전환 절차 나 2단계: 전환 준비 중인 엣지(prepAgent) — 이 엣지의 인벤토리만 받아 두고 전환 때 수를 비교한다.
    let prepAgent = ''; let switchBlock = '';
    if (state === 'both') {
      if (!fresh.length) switchBlock = '엣지 요약이 낡았습니다 — 엣지가 다시 보낸 뒤 전환하세요.';
      else if (ri?.unreadable) switchBlock = '그 엣지가 등록부를 못 읽는 중입니다.';
      else if (localUnknown) switchBlock = '중앙의 로컬 수집 프로세스 설정을 읽지 못했습니다 — 그 동안은 전환 준비를 받지 않습니다.';
      else if (localAgent && lc(e0.agent) === lc(localAgent)) switchBlock = '중앙의 로컬 수집 프로세스입니다(법인 엣지가 아님).';
      else {
        // 반증 v3.111-V1: 귀속(법인)이 맞아야 준비 엣지다 — 엣지가 스스로 올린 id · 주소만으로 남의 vCenter 인벤토리를 받지 않는다.
        const vcCorp = corpOf ? (corpOf.get(id) || '') : '';
        const eg = edgeCorp ? edgeCorp.get(lc(e0.agent)) : null;
        const egSet = eg instanceof Set ? eg : new Set(eg ? [eg] : []);
        if (!vcCorp) switchBlock = '이 vCenter 의 법인 배정이 없습니다 — 법인을 먼저 정하세요(전환 준비 엣지는 같은 법인의 엣지만).';
        else if (!egSet.size) switchBlock = '이 엣지의 법인을 모릅니다 — 수집 서버 등록의 법인 매칭이나 엣지별 기본값에서 법인을 먼저 정하세요.';
        else if (!egSet.has(vcCorp)) switchBlock = '이 vCenter 의 법인과 엣지에 정해 둔 법인이 다릅니다 — 다른 법인의 엣지로는 전환하지 않습니다.';
        else prepAgent = e0.agent;
      }
    }
    // v3.109 승인 대기(V1): 엣지에만 있는 항목 — 근거가 신선한 엣지 하나 · 그 엣지가 읽을 수 있음 · 새로 만들 수 있는 id · 주소 있음 · 로컬 수집 프로세스 아님.
    let approvable = false; let approveBlock = '';
    if (state === 'edge-only') {
      if (!fresh.length) approveBlock = '엣지 요약이 낡았습니다.';
      else if (ri?.unreadable) approveBlock = '그 엣지가 등록부를 못 읽는 중입니다.';
      else if (localUnknown) approveBlock = '중앙의 로컬 수집 프로세스 설정을 읽지 못했습니다.';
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
    if (state === 'need-token') approveBlock = '공유 토큰으로 올라온 등록입니다 — 어느 엣지인지 인증되지 않아 만들지 않습니다. 그 엣지에 개별 토큰을 발급하세요.';
    rows.push({
      id, state, label: VC_COMPARE_STATES[state], flags, convertible, ...(blockReason ? { blockReason } : {}),
      approvable, ...(approveBlock ? { approveBlock } : {}), switchable: !!prepAgent, ...(prepAgent ? { prepAgent } : {}), ...(switchBlock ? { switchBlock } : {}),
      ...(lastRecvAt ? { lastRecvAt } : {}),
      central: c ? { name: capStr(c.name, 128), host: cHost, collectMode: site ? 'site' : 'direct', enabled: c.enabled !== false, maintenance: c.maintenance === true, region: capStr(c.location?.region, 32),
        ...(corp ? { managedBy: 'corp', corpAgent: capStr(corpAgent, 64), corpSince: Number(c.corpSince) || null, ...(Number(c.corpSwitchedAt) > 0 ? { corpSwitchedAt: Number(c.corpSwitchedAt) } : {}) } : {}) } : null,
      edge: s.edge.map((x) => ({ agent: x.agent, name: x.item.name, host: x.item.host, enabled: x.item.enabled, maintenance: x.item.maintenance, pollIntervalSec: x.item.pollIntervalSec ?? null, timeoutMs: x.item.timeoutMs ?? null, stale: x.stale })),
      ...(s.shared.length ? { sharedEdge: s.shared.map((x) => ({ agent: x.agent, name: x.item.name, host: x.item.host, stale: x.stale })) } : {}),
      owner: owner || '',
    });
  }
  rows.sort((a, b) => a.id.localeCompare(b.id));
  const counts = Object.fromEntries(Object.keys(VC_COMPARE_STATES).map((k) => [k, 0]));
  let centralPassword = 0;
  for (const r of rows) { counts[r.state] += 1; if (r.flags.includes('central-password')) centralPassword += 1; }
  edgeRows.sort((a, b) => a.agent.localeCompare(b.agent) || Number(!!a.shared) - Number(!!b.shared));
  return { rows, edges: edgeRows, labels: VC_COMPARE_STATES, summary: { counts, centralPassword, total: rows.length } };
}

export function _resetEdgeVcRegistryForTest() { _db = null; _readError = null; }

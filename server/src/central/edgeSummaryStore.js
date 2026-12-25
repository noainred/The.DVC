/**
 * central/edgeSummaryStore.js — 엣지(법인 포탈)가 주기로 올리는 **등록 요약**의 중앙 보관 한 벌(v3.124.0).
 *
 * vCenter 등록 요약(central/edgeVcRegistry.js — v3.107)과 iDRAC 스캔 대역 요약(central/edgeIdracRanges.js — v3.124)이 같은 규칙을 쓴다:
 *  - 개별 토큰 요약(agents)과 공유 토큰 요약(shared)을 따로 둔다 — 공유 토큰 이름은 인증되지 않았으므로 표시만 하고 근거로 쓰지 않는다(이름 수 상한 · 오래되면 버림).
 *  - 판 번호(gen): 직전 수신 뒤 oldGenWindowMs 안에 온 더 작은 판은 늦게 온 옛 판으로 보고 버린다. 그보다 늦으면 엣지 시계가 뒤로 간 것으로 보고 받는다.
 *  - 엣지가 등록부를 못 읽었으면(unreadable) 지난 목록을 지우지 않고 표지만 세운다(빈 목록 ≠ 0건).
 *  - 보관 파일 읽기 오류면 덮어쓰지 않는다(손상은 공용 읽기가 보존본으로 옮긴다) · 쓰기 실패면 메모리도 되돌린다.
 *  - 내용이 그대로면 수신 시각은 메모리에서만 바꾸고 5분에 한 번만 파일에 쓴다.
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { readJsonFile } from '../util/jsonFileRead.js';   // 읽기 오류 ≠ 손상(손상만 보존본으로)
import { capStr } from '../util/capStr.js';   // central/* 상주 문자열은 평탄화해 자른다(TIM2607-01)

const PERSIST_QUIET_MS = 5 * 60_000;
const lc = (s) => String(s ?? '').trim().toLowerCase();
const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const newBox = () => ({ agents: Object.create(null), shared: Object.create(null) });

/**
 * @param {object} o
 * @param {string} o.fileName CONFIG_DIR 아래 파일 이름
 * @param {(raw:any, ctx:object)=>object|null} o.sanitizeItem 한 항목 정제(아는 칸만 · 못 쓰면 null). ctx 는 한 묶음 동안 이어지는 빈 객체(묶음 상한을 셀 때).
 * @param {(body:any)=>object} [o.sanitizeExtra] 목록 밖의 칸(엣지 전체 값) 정제 — 저장 · 다시 읽기 둘 다 지난다.
 * @param {(item:object)=>object} [o.copyItem]
 */
export function createEdgeSummaryStore({ fileName, sanitizeItem, sanitizeExtra = () => ({}), copyItem = (it) => structuredClone(it),
  maxItems = 500, maxAgents = 1000, maxShared = 20, maxSharedItems = 50, sharedExpireMs = 7 * 86_400_000, oldGenWindowMs = 15 * 60_000 }) {
  const FILE = () => path.join(config.configDir, fileName);
  let _db = null;            // { agents, shared }
  let _readError = null;     // 읽기 오류 코드(있으면 쓰지 않는다)

  function parseRec(r) {
    const ctx = {};
    return {
      agent: capStr(r.agent, 64), gen: Number.isFinite(r.gen) ? r.gen : 0, recvAt: Number.isFinite(r.recvAt) ? r.recvAt : 0,
      ...(Number.isFinite(r.edgeAt) ? { edgeAt: r.edgeAt } : {}),
      unreadable: isPlain(r.unreadable) ? { code: capStr(r.unreadable.code, 40), since: Number.isFinite(r.unreadable.since) ? r.unreadable.since : 0 } : null,
      items: Array.isArray(r.items) ? r.items.map((it) => sanitizeItem(it, ctx)).filter(Boolean).slice(0, maxItems) : [],
      truncated: Math.max(0, Number(r.truncated) || 0), dropped: Math.max(0, Number(r.dropped) || 0), listed: r.listed !== false,
      ...sanitizeExtra(r),
    };
  }
  const parseDb = (text) => {
    const p = JSON.parse(text);
    if (!isPlain(p)) throw new Error('형식 오류');
    const db = newBox();
    if (isPlain(p.agents)) {
      for (const [k, r] of Object.entries(p.agents)) if (isPlain(r) && typeof r.agent === 'string') db.agents[lc(k)] = parseRec(r);
    }
    if (isPlain(p.shared)) {
      for (const [k, r] of Object.entries(p.shared)) {
        if (!isPlain(r) || typeof r.agent !== 'string') continue;
        if (Object.keys(db.shared).length >= maxShared) break;
        db.shared[lc(k)] = { ...parseRec(r), shared: true };
      }
    }
    return db;
  };

  function load() {
    if (_db && !_readError) return _db;
    const r = readJsonFile(FILE(), { parse: parseDb });
    if (r.kind === 'ok') { _db = r.value; _readError = null; return _db; }
    if (r.kind === 'read-error') { _readError = capStr(r.error?.code || 'read-error', 32); if (!_db) _db = newBox(); return _db; }
    _readError = null;   // missing · corrupt(보존본으로 옮겨짐) — 빈 보관으로 시작
    _db = newBox();
    return _db;
  }
  function persist() {
    atomicWriteFileSync(FILE(), JSON.stringify({ v: 1, agents: { ..._db.agents }, shared: { ..._db.shared } }), { mode: 0o600 });
  }
  const refuse = (tail) => ({ ok: false, code: 'unreadable', reason: `중앙 보관 파일(${fileName})을 읽지 못했습니다(${_readError}) — ${tail}` });
  const sig = (r) => crypto.createHash('sha1').update(JSON.stringify([r.items, r.unreadable?.code || '', r.truncated, r.dropped, sanitizeExtra(r)])).digest('hex');

  /**
   * 엣지 요약 받기.
   * @param {string} agent 인증된 엣지 이름
   * @param {object} body { v, gen, edgeAt?, items?:[], unreadable?:{code}, …엣지 전체 칸 }
   * @returns {{ok:boolean, code?:string, reason?:string, stale?:true, accepted?:number, truncated?:number, dropped?:number, changed?:boolean, gen?:number}}
   */
  function ingest(agent, body, now = Date.now(), { shared = false } = {}) {
    // 자르면 앞 64자가 같은 두 엣지가 한 기록을 덮어쓴다 — 넘으면 거절(인증 이름은 그대로 대조된다).
    if (typeof agent !== 'string' || agent.trim().length > 64) return { ok: false, code: 'bad-agent', reason: '엣지 이름은 64자까지입니다.' };
    const name = capStr(agent, 64);
    if (!name) return { ok: false, code: 'bad-agent', reason: '엣지 이름이 없습니다.' };
    if (!isPlain(body)) return { ok: false, code: 'bad-body', reason: '본문은 객체여야 합니다.' };
    const gen = Number(body.gen);
    if (!Number.isFinite(gen) || gen <= 0) return { ok: false, code: 'bad-gen', reason: 'gen(판 번호)이 필요합니다.' };
    const unread = isPlain(body.unreadable);
    if (!unread && !Array.isArray(body.items)) return { ok: false, code: 'bad-items', reason: 'items(배열) 또는 unreadable 이 필요합니다.' };
    const db = load();
    if (_readError) return refuse('덮어쓰지 않습니다.');
    const key = lc(name);
    const box = shared ? db.shared : db.agents;
    const cap = shared ? maxShared : maxAgents;
    if (shared) for (const [k, r] of Object.entries(box)) if (k !== key && !(now - (Number(r?.recvAt) || 0) <= sharedExpireMs)) delete box[k];
    const prev = box[key] || null;
    if (!prev && Object.keys(box).length >= cap) return { ok: false, code: 'full', reason: `${shared ? '공유 토큰 ' : ''}엣지 수 상한(${cap})을 넘었습니다.` };
    if (prev && gen < prev.gen && now - prev.recvAt < oldGenWindowMs) return { ok: true, stale: true, accepted: 0, gen: prev.gen };
    const edgeAt0 = Number(body.edgeAt);
    const edgeAt = Number.isFinite(edgeAt0) && edgeAt0 > 0 ? Math.min(edgeAt0, now) : null;   // 엣지 시각은 수신 시각으로 자른다
    let rec;
    if (unread) {
      rec = { ...(prev || { items: [], truncated: 0, dropped: 0, listed: false, ...sanitizeExtra({}) }), agent: name, gen, recvAt: now, ...(edgeAt != null ? { edgeAt } : {}),
        unreadable: { code: capStr(body.unreadable.code, 40) || 'unreadable', since: prev?.unreadable?.since || now } };
    } else {
      const seen = new Set(); const items = []; const ctx = { now }; let dropped = 0; let truncated = 0;
      const lim = shared ? maxSharedItems : maxItems;
      for (const raw of body.items) {
        const it = sanitizeItem(raw, ctx);
        if (!it || seen.has(it.id)) { dropped += 1; continue; }
        if (items.length >= lim) { truncated += 1; continue; }
        seen.add(it.id); items.push(it);
      }
      rec = { agent: name, gen, recvAt: now, ...(edgeAt != null ? { edgeAt } : {}), unreadable: null, items, truncated, dropped, listed: true, ...sanitizeExtra(body) };
    }
    const changed = !prev || sig(prev) !== sig(rec);
    if (shared) rec.shared = true;
    const out = { ok: true, accepted: unread ? 0 : rec.items.length, truncated: rec.truncated, dropped: rec.dropped, changed, gen };
    // 내용이 그대로면 매 보고 전체 파일을 동기로 다시 쓰지 않는다(수신 시각은 메모리에 · 5분에 한 번 기록).
    const lastPersist = Number(prev?.persistAt) || 0;
    if (!changed && prev && !prev.unreadable === !rec.unreadable && now - lastPersist >= 0 && now - lastPersist < PERSIST_QUIET_MS) {
      box[key] = { ...rec, persistAt: lastPersist };
      return out;
    }
    rec.persistAt = now;
    box[key] = rec;
    try { persist(); } catch (e) {
      // 쓰기에 실패하면 메모리도 되돌린다(500 을 받았는데 조회에는 새 값이 보이고 재시작하면 사라지지 않게).
      if (prev) box[key] = prev; else delete box[key];
      return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(e?.code || e?.message || e, 80)}` };
    }
    return out;
  }

  /** 엣지 기록 지우기(걷어낸 · 이름을 바꾼 엣지) — 개별 토큰 기록과 공유 토큰 기록을 함께. 관리자 라우트만 부른다. */
  function remove(agent) {
    const db = load();
    if (_readError) return refuse('지우지 않았습니다.');
    const key = lc(agent);
    const prevA = db.agents[key]; const prevS = db.shared[key];
    if (!prevA && !prevS) return { ok: false, code: 'not-found', reason: '그 엣지의 기록이 없습니다.' };
    delete db.agents[key]; delete db.shared[key];
    try { persist(); } catch (e) {
      if (prevA) db.agents[key] = prevA; if (prevS) db.shared[key] = prevS;
      return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(e?.code || e?.message || e, 80)}` };
    }
    return { ok: true, removed: { agent: (prevA || prevS).agent, count: (prevA?.items.length || 0) + (prevS?.items.length || 0), recvAt: Math.max(prevA?.recvAt || 0, prevS?.recvAt || 0) } };
  }

  const copyRec = (r) => ({ ...r, items: r.items.map(copyItem) });
  return {
    loadError: () => { load(); return _readError; },
    ingest, remove,
    list: () => Object.values(load().agents).map(copyRec),
    listShared: () => Object.values(load().shared).map(copyRec),
    _reset: () => { _db = null; _readError = null; },
  };
}

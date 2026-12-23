/**
 * idrac/historyLinks.js — 중앙이 직접 수집하던 서버의 이력을 법인 관리로 바꾼 뒤에도 **서비스 태그로 이어** 본다(v3.128.0 — iDRAC 법인 전환 5-4 · 전환 절차 나 3단계).
 *
 *  - 중앙이 수집한 전력은 등록 id 로, 엣지가 보낸 같은 서버의 전력은 `rmt:<호스트>` 로 쌓인다. 전환할 때 { 서비스 태그 → 옛 등록 id · 전환 시각 } 을 적어 두고,
 *    엣지 표본이 오면(collector/puller.js noteLiveKey) 그 태그의 지금 열쇠를 알아 읽을 때 옛 열쇠의 **전환 전** 값으로 빈 구간을 채운다. 행을 옮기거나 고치지 않는다.
 *  - 같은 버킷에 지금 열쇠의 값이 있으면 그것이 이긴다(전환 준비 동안 두 곳이 함께 수집한 구간을 두 번 세지 않는다).
 *  - 자리표시 태그('To Be Filled…')는 잇지 않는다(다른 서버의 이력이 붙는다).
 */
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeLoadError } from '../util/registryCore.js';
import { createYielder } from '../util/timeSlice.js';
import { isPlaceholderTag } from '../bmusage/commonTag.js';

const FILE = path.join(config.configDir, 'idrac-history-links.json');
export const HISTORY_LINKS_MAX = 20_000;
const WHAT = 'iDRAC 이력 연결(idrac-history-links.json)';
const loadErr = makeLoadError({ label: 'iDRAC 이력 연결', file: FILE });
const tagOf = (v) => { const t = typeof v === 'string' ? v.trim().toLowerCase() : ''; return t && t.length <= 128 && !isPlaceholderTag(t) ? t : ''; };
const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
let _links = null;            // Map 태그 → { id, at, agent }
const _live = new Map();      // 지금 열쇠(rmt:…) → 태그

function load() {
  if (_links && !loadErr.readPending()) return _links;
  const r = loadErr.read(FILE, (text) => {
    const j = JSON.parse(text); const m = new Map();
    for (const [k, v] of Object.entries(isPlain(j?.links) ? j.links : {})) if (tagOf(k) && isPlain(v) && typeof v.id === 'string' && v.id && Number(v.at) > 0) m.set(tagOf(k), { id: v.id, at: Number(v.at), agent: typeof v.agent === 'string' ? v.agent : '' });
    return m;
  });
  if (r.kind === 'ok') loadErr.clear();
  _links = r.kind === 'ok' ? r.value : new Map();
  return _links;
}
export function historyLinksWriteRefusal() { load(); return loadErr.writeRefusal(WHAT); }

/** 전환한 서버들의 옛 등록 id 를 적는다. 상한을 넘으면 오래된 것부터 버린다. @returns {string|null} 오류 문구 */
export function saveHistoryLinks(rows, { agent = '', now = Date.now() } = {}) {
  const ref = historyLinksWriteRefusal(); if (ref) return ref.reason;
  const m = new Map(load());
  for (const r of rows) { const t = tagOf(r.tag); if (t && r.id) { m.delete(t); m.set(t, { id: String(r.id), at: now, agent }); } }
  while (m.size > HISTORY_LINKS_MAX) m.delete(m.keys().next().value);
  try { atomicWriteFileSync(FILE, JSON.stringify({ links: Object.fromEntries(m) }), { mode: 0o600 }); } catch (e) { return e.message || String(e); }
  loadErr.clear(); _links = m;
  return null;
}
/** 전환을 마치지 못했을 때 되돌린다 — before = historyLinksSnapshot(). */
export const historyLinksSnapshot = () => new Map(load());
export function restoreHistoryLinks(before) { try { atomicWriteFileSync(FILE, JSON.stringify({ links: Object.fromEntries(before) }), { mode: 0o600 }); _links = new Map(before); } catch { /* 남은 연결은 옛 id 의 전환 전 값만 읽는다 — 해가 없다 */ } }

/** 서비스 태그의 옛 등록 id · 전환 시각 또는 null. */
export function historyLinkOf(tag) { const t = tagOf(tag); return t ? load().get(t) || null : null; }
/** 이 서버(엣지 수집분)가 중앙에서 쓰던 다른 등록 id { id, at } 또는 null — 온도 · CPU 이력은 등록 id 로 쌓인다(같은 id 면 저절로 이어진다). */
export function olderIdOf(s) { const l = s?.remote ? historyLinkOf(s.serviceTag || s.inv?.system?.serviceTag) : null; return l && l.id !== String(s.id) ? l : null; }
/** 옛 등록 id 들 — '고아 전력 정리' 가 지우지 않게. */
export const linkedOldIds = () => [...load().values()].map((v) => v.id);

/** 엣지 표본의 전력 열쇠 ↔ 태그(당길 때마다). 연결이 없는 태그는 적지 않는다. */
export function noteLiveKey(key, tag) {
  const links = load(); if (!links.size && !_live.size) return;
  const t = tagOf(tag);
  if (t && links.has(t)) _live.set(String(key), t); else _live.delete(String(key));
}
/** 이 전력 열쇠 앞에 이어 볼 옛 열쇠 { id, at } 또는 null. */
export function olderKeyOf(key) {
  const t = _live.get(String(key)); const l = t ? load().get(t) : null;
  return l && l.id !== String(key) ? l : null;
}

/** 지금 열쇠의 점들 + 옛 열쇠의 전환 전 점들(지금 열쇠에 같은 시각의 점이 없는 것만). 시각 오름차순. */
export function fillOlder(rows, older, at) {
  const cur = rows || []; const have = new Set(cur.map((r) => r.ts)); const add = (older || []).filter((r) => r.ts <= at && !have.has(r.ts));
  return add.length ? add.concat(cur).sort((a, b) => a.ts - b.ts) : cur;
}
/** 구간 통계 둘을 합친다(함께 수집한 준비 구간은 평균의 무게에 두 번 든다). */
function mergeStat(a, b) {
  if (!a) return b; if (!b) return a;
  const count = a.count + b.count;
  return { peak: Math.max(a.peak, b.peak), min: Math.min(a.min, b.min), avg: count ? Math.round((a.avg * a.count + b.avg * b.count) / count) : a.avg, last: a.last, count };
}

/** 전력 DB 읽기에 옛 열쇠를 잇는다. 연결이 없으면 그대로 지난다. */
export function withHistoryLinks(db) {
  const wrap = (fn) => (typeof fn !== 'function' ? fn : (key, start, end, ...rest) => {
    const o = olderKeyOf(key); const rows = fn(key, start, end, ...rest);
    return o && start < o.at ? fillOlder(rows, fn(o.id, start, Math.min(end, o.at), ...rest), o.at) : rows;
  });
  // 옛 열쇠에 전환 뒤 표본이 있으면(되돌려 중앙이 다시 수집 · 같은 주소의 다른 서버) 묶음 값을 쓸 수 없다 — 그 서버만 전환 시각까지의 시간당 롤업으로 다시 센다(전환한 시각이 든 한 시간은 들어간다).
  const joinOne = (m, since, k) => {
    const o = olderKeyOf(k); if (!o || since >= o.at || !m.has(o.id)) return false;
    const redo = (db.latest?.(o.id)?.ts ?? Infinity) > o.at && typeof db.statsUntil === 'function';
    const v = mergeStat(m.get(k), redo ? db.statsUntil(o.id, since, o.at) : m.get(o.id)); if (v) m.set(k, v);
    return redo;
  };
  const stats = (m, since) => { for (const k of _live.keys()) joinOne(m, since, k); return m; };
  const statsAsync = async (m, since) => { const y = createYielder(); for (const k of [..._live.keys()]) if (joinOne(m, since, k)) await y(); return m; };
  return {
    ...db,
    ...(db.bucketRange ? { bucketRange: wrap(db.bucketRange) } : {}),
    ...(db.hourlyStats ? { hourlyStats: wrap(db.hourlyStats) } : {}),
    history: (key, since, limit) => {
      const o = olderKeyOf(key); const rows = db.history(key, since, limit);
      if (!o || since >= o.at || rows.length >= limit) return rows;
      const first = rows.length ? Math.min(rows[0].ts, o.at) : o.at;
      return db.history(o.id, since, limit).filter((r) => r.ts < first).concat(rows).slice(-limit);
    },
    ...(db.statsSince ? { statsSince: (since) => stats(db.statsSince(since), since) } : {}),
    ...(db.statsSinceAsync ? { statsSinceAsync: async (since, opts) => statsAsync(await db.statsSinceAsync(since, opts), since) } : {}),
  };
}
export function _resetHistoryLinksForTest() { _links = null; _live.clear(); loadErr.clear(); }

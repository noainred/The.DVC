/**
 * central/cvpCfgEdge.js — 엣지가 보낸 CVP 설정 백업(가린 판 · 상태) 수신 정제 · 적재(v3.60).
 *
 * 수신 규약(CENTRAL 규약 — cvpEdge.js 와 같다):
 *  - 저장 키는 **인증된 agent**(라우트가 정한다). **소유 검사**: 그 엣지에 위임된 CVP 의 id 만 받는다(뺀 개수를 밝힌다).
 *  - 원소는 객체만 · 아는 필드만 · 상한(조용한 상한 금지 — 개수를 밝힌다). 시각은 수신 시각으로 자른다(미래 시각 금지).
 *  - 판 본문은 gzip base64 — 풀 때 상한(maxOutputLength). **중앙이 같은 가림을 한 번 더 돌린다**(엣지 판본이 낮아 규칙이 옛것이어도
 *    중앙 규칙으로 — 가림은 멱등이라 이미 가린 줄은 그대로). 그때 새로 가린 줄은 지문이 없다(비교할 수 없음)고 판에 적는다.
 *  - 응답의 saved.cfg.ids = 받은(또는 이미 있던) 엣지 판 번호 — 엣지는 이것만 '보냄' 으로 친다(구버전 중앙은 이 칸이 없다).
 */
import zlib from 'node:zlib';
import { numOrNull } from '../util/numOrNull.js';
import { capStr } from '../util/capStr.js';
import { maskConfig, CONFIG_MAX_CHARS, LINES_MAX, WORD_RE, normalizeWords } from '../cvp/cfgbak/core.js';
import { CANDIDATE_IDS } from '../cvp/cfgbak/fetch.js';
import { loadCfgSettings } from '../cvp/cfgbak/settings.js';
import * as store from '../cvp/cfgbak/store.js';

export const STATES_MAX = 20_000;
export const VERSIONS_MAX = 500;
const BODY_B64_MAX = 12 * 1024 * 1024;
const CLOCK_TOLERANCE_MS = 5_000;
const ERR_KINDS = new Set(['no-path', 'denied', 'conn', 'unread', 'too-large', 'server', 'auth', 'auth-stopped', 'timeout', 'empty', 'too-many-lines', 'no-devices', 'no-mac']);
const GEN_RE = /^[0-9a-f]{12}$/;
const FP_RE = /^[0-9a-f]{24}$/;
const BAD_KEY = new Set(['__proto__', 'constructor', 'prototype']);
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const sOrNull = (v, n) => (typeof v === 'string' && v ? capStr(v, n) : null);
const tOrNull = (v, now) => { const n = numOrNull(v); return n == null || n <= 0 ? null : Math.min(n, now + CLOCK_TOLERANCE_MS); };

/** 상태 한 줄 정제(순수). */
export function cleanCfgState(x, owned, now = Date.now()) {
  if (!isObj(x)) return null;
  const cvpId = typeof x.cvpId === 'string' ? x.cvpId : '';
  if (!cvpId || !owned.has(cvpId)) return { notOwned: true };
  const key = typeof x.key === 'string' ? x.key.slice(0, 200) : '';
  if (BAD_KEY.has(key)) return null;
  const errKind = typeof x.errKind === 'string' && ERR_KINDS.has(x.errKind) ? x.errKind : null;
  return {
    cvpId, key, hostname: sOrNull(x.hostname, 200), lastTryAt: tOrNull(x.lastTryAt, now), lastOkAt: tOrNull(x.lastOkAt, now), checkedAt: tOrNull(x.checkedAt, now),
    errKind, err: errKind ? sOrNull(x.err, 600) : null, path: typeof x.path === 'string' && CANDIDATE_IDS.includes(x.path) ? x.path : null,
    failCount: Math.max(0, Math.min(100_000, Math.floor(numOrNull(x.failCount) ?? 0))),
  };
}

/** 판 하나 정제(순수 — 본문을 풀고 다시 가린다). 실패하면 { drop: 사유 }. */
export function cleanCfgVersion(x, owned, { words = [], now = Date.now() } = {}) {
  if (!isObj(x)) return { drop: 'shape' };
  const cvpId = typeof x.cvpId === 'string' ? x.cvpId : '';
  if (!cvpId || !owned.has(cvpId)) return { drop: 'notOwned' };
  const key = typeof x.key === 'string' ? x.key.slice(0, 200) : '';
  const srcId = Number.isInteger(x.srcId) && x.srcId > 0 ? x.srcId : null;
  if (!key || BAD_KEY.has(key) || srcId == null) return { drop: 'shape' };
  if (typeof x.bodyGz !== 'string' || !x.bodyGz || x.bodyGz.length > BODY_B64_MAX) return { drop: 'body' };
  let text;
  try { text = zlib.gunzipSync(Buffer.from(x.bodyGz, 'base64'), { maxOutputLength: CONFIG_MAX_CHARS * 3 }).toString('utf8'); }
  catch { return { drop: 'body' }; }
  if (text.length > CONFIG_MAX_CHARS) return { drop: 'body' };
  // 지문: 줄 번호(정수 문자열) → 24자 16진 또는 null
  const fps = {};
  if (isObj(x.fps)) {
    let n = 0;
    for (const [k, v] of Object.entries(x.fps)) {
      if (++n > LINES_MAX) break;
      if (!/^\d{1,6}$/.test(k)) continue;
      fps[k] = typeof v === 'string' && FP_RE.test(v) ? v : null;
    }
  }
  const keyGen = typeof x.keyGen === 'string' && GEN_RE.test(x.keyGen) ? x.keyGen : '';
  const edgeWords = Array.isArray(x.words) ? x.words.slice(0, 200).filter((w) => typeof w === 'string' && WORD_RE.test(w)) : [];
  // 중앙 규칙 ∪ 엣지 규칙으로 한 번 더(멱등 — 이미 가린 줄은 들어온 지문을 그대로)
  const m = maskConfig(text, { words: [...new Set([...normalizeWords(words), ...edgeWords])], key: null, keepFps: fps });
  text = null;
  if (!m.ok) return { drop: m.reason };
  return {
    cvpId, key, srcId,
    seenAt: tOrNull(x.seenAt, now) ?? now, checkedAt: tOrNull(x.checkedAt, now),
    masked: { ...m, keyGen },
    centralMasked: m.newlyMasked,
  };
}

/**
 * 본문 정제 + 적재. owned = 이 엣지에 위임된 CVP id 집합.
 * @returns {Promise<{ ok:boolean, ids:number[], states:number, dropped:object, unavailable?:boolean, centralMasked:number }>}
 */
export async function importEdgeCfg(agent, body, owned, { now = Date.now() } = {}) {
  const dropped = {};
  const bump = (k, n = 1) => { dropped[k] = (dropped[k] || 0) + n; };
  const statesIn = Array.isArray(body?.states) ? body.states : [];
  if (statesIn.length > STATES_MAX) bump('statesCapped', statesIn.length - STATES_MAX);
  const byCvp = new Map();
  for (const x of statesIn.slice(0, STATES_MAX)) {
    const c = cleanCfgState(x, owned, now);
    if (!c) { bump('shape'); continue; }
    if (c.notOwned) { bump('notOwned'); continue; }
    if (!byCvp.has(c.cvpId)) byCvp.set(c.cvpId, []);
    byCvp.get(c.cvpId).push(c);
  }
  const hostOf = new Map();
  for (const [cvpId, list] of byCvp) for (const s of list) if (s.key && s.hostname) hostOf.set(`${cvpId}\u0000${s.key}`, s.hostname);
  const versIn = Array.isArray(body?.versions) ? body.versions : [];
  if (versIn.length > VERSIONS_MAX) bump('versionsCapped', versIn.length - VERSIONS_MAX);
  const words = loadCfgSettings().extraWords;
  const ids = []; let unavailable = false; let centralMasked = 0;
  // 판은 엣지 번호 순(장비마다 직전 판과 비교하므로 순서가 뜻을 갖는다)
  const sorted = versIn.slice(0, VERSIONS_MAX).filter(isObj).sort((a, b) => (Number(a.srcId) || 0) - (Number(b.srcId) || 0));
  for (const x of sorted) {
    const v = cleanCfgVersion(x, owned, { words, now });
    if (v.drop) { bump(v.drop); continue; }
    const r = await store.addVersion({ agent, cvpId: v.cvpId, key: v.key, hostname: hostOf.get(`${v.cvpId}\u0000${v.key}`) || null, masked: v.masked, at: v.seenAt, srcId: v.srcId, centralMasked: v.centralMasked });
    if (r.unavailable) { unavailable = true; break; }
    if (r.ok) {
      ids.push(v.srcId);
      if (v.centralMasked && !r.dup) {
        centralMasked += v.centralMasked;
      }
    }
  }
  let states = 0;
  if (!unavailable) {
    for (const [cvpId, list] of byCvp) {
      const r = await store.importStates(agent, cvpId, list);
      if (r.unavailable) { unavailable = true; break; }
      states += r.n || 0;
    }
  }
  if (centralMasked) console.warn(`[central] cvp-cfg: ${String(agent).slice(0, 64)} 판에서 엣지가 가리지 않은 줄 ${centralMasked}개를 중앙이 가렸습니다(엣지 판본 · 가림 규칙 확인)`);
  return { ok: !unavailable, ids, states, dropped, centralMasked, ...(unavailable ? { unavailable: true } : {}) };
}

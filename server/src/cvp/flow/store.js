/**
 * cvp/flow/store.js — ⑪ 트래픽 흐름 요약 저장소(v3.62). 파일: <dbDir|configDir>/cvp-flow.db — 0600 · WAL(util/sqliteOpen) · dbLocation MIGRATABLE 등재.
 * 엣지와 중앙이 같은 표를 쓴다(agent '' = 이 노드가 직접 받은 것 · 중앙의 그 밖 = 엣지 이름).
 *
 *  - flow_bucket : 구간 합계 한 줄(res 초 · ts 시작 ms · exporter — '' = 노드 전체). bytes · pkts · samples · unparsed · unscaled · dup ·
 *                  throttled · overflow · other(차원별 상위 N 밖 바이트 JSON) · partial(구간 일부만 받음) · cover_ms · pushed(엣지 노드 줄만 뜻이 있다).
 *  - flow_top    : 구간 × 차원 상위 N 행(k · bytes · pkts). 장비 레인(exporter ≠ '')은 엣지에만 있다.
 *  - flow_exp    : 보낸 장비 상태(마지막 받은 때 · 데이터그램 · 레코드 · 잃은 순번 · 표본 비율 · 장비 이름) — 엣지는 수신기가, 중앙은 push 가 갈아 끼운다.
 *  - flow_dirty  : (중앙) 시간 행이 새로 들어온 날 — 하루 묶음(res 86400)을 다시 만들 날 목록.
 *  - flow_node   : (중앙) 엣지 수신기 상태(push 가 갈아 끼운다 — 켜짐 · 소켓 · 버린 송신원 수). 엣지 자기 상태는 메모리(receiver.js)다.
 * 쓰기는 구간 하나 = 트랜잭션 하나(안에 await 없음) · 보존 정리는 청크(util/chunkedPrune) · 조회는 시간 조각 + 시간 기준 양보.
 * '키별 최신값' 을 GROUP BY + MAX 로 만들지 않는다(장비 상태는 flow_exp 한 줄).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.js';
import { openSqlite, createLockRetry } from '../../util/sqliteOpen.js';
import { chunkedDelete } from '../../util/chunkedPrune.js';
import { createYielder } from '../../util/timeSlice.js';
import { capStr } from '../../util/capStr.js';
import { DIMS, mergeTops, addTops, topOfMap, localDayStart, setFlowDayOffset, flowDayOffsetMin, TOP_NODE, TOP_EXPORTER } from './agg.js';
import { DAY_OFFSET_MIN } from '../../util/dayKey.js';

export const LOCAL_AGENT = '';
export const RES = Object.freeze({ fine: 300, hour: 3600, day: 86_400 });
const lockRetry = createLockRetry();
const FILE = () => path.join(config.dbDir || config.configDir, 'cvp-flow.db');
let _db = null;
let _opening = null;

async function open() {
  if (_db) return _db === 'unavailable' ? null : _db;
  if (lockRetry.blocked()) return null;
  if (_opening) return _opening;
  _opening = openInner().finally(() => { _opening = null; });
  return _opening;
}
async function openInner() {
  if (_db) return _db === 'unavailable' ? null : _db;
  let conn = null;
  try {
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    conn = openSqlite(new DatabaseSync(FILE()));
    try { fs.chmodSync(FILE(), 0o600); } catch { /* best effort */ }
    conn.exec(`CREATE TABLE IF NOT EXISTS flow_bucket (
        agent TEXT NOT NULL, res INTEGER NOT NULL, ts INTEGER NOT NULL, exporter TEXT NOT NULL,
        bytes REAL NOT NULL DEFAULT 0, pkts REAL NOT NULL DEFAULT 0, samples INTEGER NOT NULL DEFAULT 0,
        unparsed REAL NOT NULL DEFAULT 0, unscaled REAL NOT NULL DEFAULT 0, unscaled_n INTEGER NOT NULL DEFAULT 0, dup REAL NOT NULL DEFAULT 0,
        assumed REAL NOT NULL DEFAULT 0, dropped INTEGER NOT NULL DEFAULT 0, bad INTEGER NOT NULL DEFAULT 0,
        throttled INTEGER NOT NULL DEFAULT 0, overflow INTEGER NOT NULL DEFAULT 0, other_json TEXT,
        rate_min INTEGER, rate_max INTEGER, partial INTEGER NOT NULL DEFAULT 0, cover_ms INTEGER, approx INTEGER NOT NULL DEFAULT 0,
        pushed INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL,
        PRIMARY KEY (agent, res, ts, exporter));
      CREATE INDEX IF NOT EXISTS idx_fb_ts ON flow_bucket (res, ts);
      CREATE INDEX IF NOT EXISTS idx_fb_push ON flow_bucket (pushed, res, ts);
      CREATE INDEX IF NOT EXISTS idx_fb_q ON flow_bucket (res, exporter, ts);
      CREATE TABLE IF NOT EXISTS flow_top (
        agent TEXT NOT NULL, res INTEGER NOT NULL, ts INTEGER NOT NULL, exporter TEXT NOT NULL, dim TEXT NOT NULL, k TEXT NOT NULL,
        bytes REAL NOT NULL, pkts REAL NOT NULL,
        PRIMARY KEY (agent, res, ts, exporter, dim, k));
      CREATE INDEX IF NOT EXISTS idx_ft_q ON flow_top (res, dim, exporter, ts);
      CREATE TABLE IF NOT EXISTS flow_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_ft_ts ON flow_top (res, ts);
      CREATE TABLE IF NOT EXISTS flow_exp (
        agent TEXT NOT NULL, exporter TEXT NOT NULL, proto TEXT NOT NULL,
        cvp_id TEXT, dev_key TEXT, hostname TEXT, first_at INTEGER, last_at INTEGER,
        datagrams INTEGER NOT NULL DEFAULT 0, records INTEGER NOT NULL DEFAULT 0, seq_lost INTEGER NOT NULL DEFAULT 0,
        rate_last INTEGER, unscaled INTEGER NOT NULL DEFAULT 0, rate_setting INTEGER NOT NULL DEFAULT 0, no_template INTEGER NOT NULL DEFAULT 0, bad INTEGER NOT NULL DEFAULT 0,
        dropped INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL,
        PRIMARY KEY (agent, exporter, proto));
      CREATE TABLE IF NOT EXISTS flow_dirty (agent TEXT NOT NULL, day INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (agent, day));
      CREATE TABLE IF NOT EXISTS flow_node (agent TEXT NOT NULL PRIMARY KEY, status_json TEXT, at INTEGER NOT NULL);`);
    // 하루 묶음 날짜 경계는 DB 를 처음 만들 때의 값으로 고정한다(agg.setFlowDayOffset — 반증 F5''')
    const pinned = conn.prepare("SELECT v FROM flow_meta WHERE k='day_offset_min'").get();
    if (!pinned) conn.prepare("INSERT INTO flow_meta (k, v) VALUES ('day_offset_min', ?)").run(String(DAY_OFFSET_MIN));
    const off = pinned ? Number(pinned.v) : DAY_OFFSET_MIN;
    setFlowDayOffset(off);
    if (pinned && off !== DAY_OFFSET_MIN) console.warn(`[cvp-flow] 흐름 하루 묶음은 처음 정한 날짜 경계(UTC${off >= 0 ? '+' : '-'}${Math.abs(off) / 60})를 그대로 씁니다 — 날짜 경계 설정(PORTAL_TZ_OFFSET_MIN)이 바뀌어도 흐름 하루 행은 바꾸지 않습니다(바꾸려면 흐름 DB 를 지우세요)`);
    _db = { conn };
    return _db;
  } catch (e) {
    try { conn?.close(); } catch { /* */ }
    if (lockRetry.onError(e)) return null;
    console.warn(`[cvp-flow] DB 를 열지 못했습니다: ${e.message}`);
    _db = 'unavailable';
    return null;
  }
}

const tx = (conn, fn) => { conn.exec('BEGIN'); try { const r = fn(); conn.exec('COMMIT'); return r; } catch (e) { try { conn.exec('ROLLBACK'); } catch { /* */ } throw e; } };
const fin = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const intOrNull = (v) => (Number.isInteger(v) && v > 0 ? v : null);
const jparse = (s, d) => { if (s == null) return d; try { return JSON.parse(s); } catch { return d; } };

/** 저장된 같은 구간과 합치기(순수에 가깝다 — 읽기만). 합계는 더하고 상위 목록은 키별 합 후 다시 상위 N · 덮은 시간은 더해 구간 길이로 자른다. */
function mergeWithStored(conn, agent, b) {
  const rows = conn.prepare('SELECT * FROM flow_bucket WHERE agent=? AND res=? AND ts=?').all(agent, b.res, b.ts);
  if (!rows.length) return b;
  const tops = conn.prepare('SELECT exporter, dim, k, bytes, pkts FROM flow_top WHERE agent=? AND res=? AND ts=?').all(agent, b.res, b.ts);
  const topsOf = (ex) => { const o = {}; for (const r of tops) if (r.exporter === ex) (o[r.dim] ||= []).push([r.k, Number(r.bytes), Number(r.pkts)]); return o; };
  const merge = (a, r, caps) => {
    const out = { ...a };
    for (const f of ['bytes', 'pkts', 'samples', 'unparsed', 'unscaled', 'unscaledSamples', 'assumed', 'dropped', 'bad', 'dup', 'overflow']) out[f] = fin(a[f]) + fin(r[f]);
    const other = { ...(r.other || {}) };
    for (const [k, v] of Object.entries(a.other || {})) other[k] = (other[k] || 0) + fin(v);
    out.tops = {};
    for (const dim of new Set([...Object.keys(a.tops || {}), ...Object.keys(r.tops || {})])) {
      const m = mergeTops([a.tops?.[dim] || [], r.tops?.[dim] || []], caps[dim] ?? 0);
      out.tops[dim] = m.top; other[dim] = (other[dim] || 0) + m.rest;
    }
    out.other = other;
    out.rateMin = [a.rateMin, r.rateMin].filter((x) => Number.isInteger(x)).reduce((m, x) => Math.min(m, x), Infinity);
    out.rateMax = [a.rateMax, r.rateMax].filter((x) => Number.isInteger(x)).reduce((m, x) => Math.max(m, x), -Infinity);
    if (!Number.isFinite(out.rateMin)) out.rateMin = null;
    if (!Number.isFinite(out.rateMax)) out.rateMax = null;
    return out;
  };
  const storedLane = (r) => ({ ...laneOf(r, topsOf(r.exporter)) });
  const node0 = rows.find((r) => r.exporter === '');
  const node = node0 ? merge(b.node || {}, storedLane(node0), TOP_NODE) : b.node;
  const exps = new Map((b.exporters || []).map((e) => [e.exporter, e]));
  for (const r of rows) {
    if (r.exporter === '') continue;
    const cur = exps.get(r.exporter);
    exps.set(r.exporter, cur ? merge(cur, storedLane(r), TOP_EXPORTER) : { exporter: r.exporter, ...storedLane(r) });
  }
  const full = b.res * 1000;
  const coverOld = node0 ? (node0.cover_ms == null ? full : Number(node0.cover_ms)) : 0;
  const coverNew = b.coverMs == null ? full : b.coverMs;
  const cover = Math.min(full, coverOld + coverNew);
  const partial = cover < full - 5_000;
  return { ...b, node, exporters: [...exps.values()], throttled: fin(b.throttled) + (node0 ? Number(node0.throttled) : 0), partial, coverMs: partial ? cover : null };
}

/**
 * 구간 하나를 쓴다(같은 agent · res · ts 의 이전 행을 지우고 갈아 끼운다 — 멱등).
 * @param {{ agent?:string, res:number, ts:number, node:object, exporters?:Array, throttled?:number, partial?:boolean, coverMs?:number|null,
 *           approx?:boolean, pushed?:boolean, dirty?:boolean, at?:number }} b  dirty = (중앙) 시간 행이면 그날을 하루 묶음 대상으로  node/exporters 는 agg.result() 모양(tops: {dim: [[k,bytes,pkts]]}).
 */
export async function writeBucket(b0) {
  const db = await open();
  if (!db) return { ok: false, unavailable: true };
  const { conn } = db;
  const agent = String(b0.agent ?? LOCAL_AGENT);
  // merge(로컬 수신만): 같은 구간이 이미 있으면 합친다 — 수신 스레드가 다시 떠 같은 구간을 또 닫아도 앞부분을 덮지 않는다(점검 반증 F1 · 정확성 M1).
  //   중앙 수신은 갈아 끼운다(엣지가 같은 구간을 다시 보내면 그 판본이 맞다 — 멱등).
  const b = b0.merge ? mergeWithStored(conn, agent, b0) : b0;
  // 판본: 같은 구간을 다시 쓰면 at 이 커진다 — 엣지 push 는 보낸 판본과 같을 때만 '보냄' 으로 친다(markBucketsPushed)
  const prevAt = conn.prepare("SELECT at FROM flow_bucket WHERE agent=? AND res=? AND ts=? AND exporter=''").get(agent, b.res, b.ts)?.at;
  const at = Math.max(b.at ?? Date.now(), prevAt != null ? Number(prevAt) + 1 : 0);
  const insB = conn.prepare(`INSERT INTO flow_bucket (agent,res,ts,exporter,bytes,pkts,samples,unparsed,unscaled,unscaled_n,dup,assumed,dropped,bad,throttled,overflow,other_json,rate_min,rate_max,partial,cover_ms,approx,pushed,at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insT = conn.prepare('INSERT OR REPLACE INTO flow_top (agent,res,ts,exporter,dim,k,bytes,pkts) VALUES (?,?,?,?,?,?,?,?)');
  let rows = 0;
  tx(conn, () => {
    conn.prepare('DELETE FROM flow_bucket WHERE agent=? AND res=? AND ts=?').run(agent, b.res, b.ts);
    conn.prepare('DELETE FROM flow_top WHERE agent=? AND res=? AND ts=?').run(agent, b.res, b.ts);
    const lanes = [{ exporter: '', ...(b.node || {}) }, ...(Array.isArray(b.exporters) ? b.exporters : [])];
    for (const l of lanes) {
      const ex = String(l.exporter ?? '');
      insB.run(agent, b.res, b.ts, ex, fin(l.bytes), fin(l.pkts), Math.floor(fin(l.samples)), fin(l.unparsed), fin(l.unscaled), Math.floor(fin(l.unscaledSamples)), fin(l.dup),
        fin(l.assumed), Math.floor(fin(l.dropped)), Math.floor(fin(l.bad)),
        ex === '' ? Math.floor(fin(b.throttled)) : 0, Math.floor(fin(l.overflow)), l.other ? JSON.stringify(l.other) : null, intOrNull(l.rateMin), intOrNull(l.rateMax),
        b.partial ? 1 : 0, b.coverMs == null ? null : Math.floor(fin(b.coverMs)), b.approx ? 1 : 0, b.pushed ? 1 : 0, at);
      rows += 1;
      for (const [dim, list] of Object.entries(l.tops || {})) {
        for (const x of Array.isArray(list) ? list : []) { insT.run(agent, b.res, b.ts, ex, dim, String(x[0]), fin(x[1]), fin(x[2])); rows += 1; }
      }
    }
    // 중앙만: 하루 묶음을 다시 만들 날(엣지는 하루 행을 만들지 않는다 — 호출부가 dirty 를 정한다)
    if (b.dirty && b.res === RES.hour) conn.prepare('INSERT OR REPLACE INTO flow_dirty (agent, day, at) VALUES (?,?,?)').run(agent, localDayStart(b.ts), at);
  });
  return { ok: true, rows };
}

/* ── 엣지 → 중앙 ───────────────────────────────────────────────────────────── */

/** 아직 보내지 않은 구간(노드 줄 기준 · 오래된 것부터). 구간마다 노드 줄 + 장비 합계 줄 + 노드 상위 N(5분은 tops 를 호출부가 줄인다). */
export async function unpushedBuckets({ maxBuckets = 24 } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const { conn } = db;
  const heads = conn.prepare("SELECT res, ts FROM flow_bucket WHERE pushed=0 AND agent='' AND exporter='' ORDER BY ts ASC, res ASC LIMIT ?").all(maxBuckets + 1);
  const left = heads.length > maxBuckets;
  const out = [];
  const bq = conn.prepare("SELECT * FROM flow_bucket WHERE agent='' AND res=? AND ts=?");
  const tq = conn.prepare("SELECT dim, k, bytes, pkts FROM flow_top WHERE agent='' AND res=? AND ts=? AND exporter='' ORDER BY dim, bytes DESC");
  for (const h of heads.slice(0, maxBuckets)) {
    const bs = bq.all(h.res, h.ts);
    const node = bs.find((r) => r.exporter === '');
    if (!node) continue;
    const tops = {};
    for (const r of tq.all(h.res, h.ts)) (tops[r.dim] ||= []).push([r.k, Number(r.bytes), Number(r.pkts)]);
    out.push({
      res: Number(h.res), ts: Number(h.ts), at: Number(node.at), partial: node.partial === 1, coverMs: node.cover_ms == null ? null : Number(node.cover_ms), throttled: Number(node.throttled),
      node: laneOf(node, tops),
      exporters: bs.filter((r) => r.exporter !== '').map((r) => laneOf(r, null)),
    });
  }
  return { rows: out, left };
}
function laneOf(r, tops) {
  return {
    exporter: r.exporter, bytes: Number(r.bytes), pkts: Number(r.pkts), samples: Number(r.samples), unparsed: Number(r.unparsed), unscaled: Number(r.unscaled),
    unscaledSamples: Number(r.unscaled_n), dup: Number(r.dup), overflow: Number(r.overflow), other: jparse(r.other_json, null),
    assumed: Number(r.assumed || 0), dropped: Number(r.dropped || 0), bad: Number(r.bad || 0),
    rateMin: r.rate_min == null ? null : Number(r.rate_min), rateMax: r.rate_max == null ? null : Number(r.rate_max), ...(tops ? { tops } : {}),
  };
}
export async function markBucketsPushed(keys = []) {
  const db = await open();
  if (!db) return { unavailable: true };
  const { conn } = db;
  const up = conn.prepare("UPDATE flow_bucket SET pushed=1 WHERE agent='' AND res=? AND ts=?");
  // 판본(at)을 주면 같을 때만 — 보내는 사이 합쳐 다시 쓴 구간은 다음 push 에 다시 간다
  const upAt = conn.prepare("UPDATE flow_bucket SET pushed=1 WHERE agent='' AND res=? AND ts=? AND (SELECT at FROM flow_bucket n WHERE n.agent='' AND n.res=flow_bucket.res AND n.ts=flow_bucket.ts AND n.exporter='')=?");
  let n = 0;
  tx(conn, () => { for (const k of keys) { const r = k.at != null ? upAt.run(k.res, k.ts, k.at) : up.run(k.res, k.ts); n += Number(r.changes || 0); } });
  return { n };
}

/* ── 장비 상태 ─────────────────────────────────────────────────────────────── */

/** 장비 상태 갈아 끼우기(agent 몫 전부). rows = [{exporter, proto, cvpId, key, hostname, firstAt, lastAt, datagrams, records, seqLost, rateLast, unscaled, noTemplate, bad}] */
export async function replaceExporters(agent, rows, { at = Date.now() } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  const { conn } = db;
  const ins = conn.prepare(`INSERT INTO flow_exp (agent,exporter,proto,cvp_id,dev_key,hostname,first_at,last_at,datagrams,records,seq_lost,rate_last,unscaled,rate_setting,no_template,bad,dropped,at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  tx(conn, () => {
    conn.prepare('DELETE FROM flow_exp WHERE agent=?').run(String(agent));
    for (const r of rows) {
      ins.run(String(agent), String(r.exporter), String(r.proto), r.cvpId ?? null, r.key ?? null, r.hostname ? capStr(r.hostname, 200) : null, r.firstAt ?? null, r.lastAt ?? null,
        Math.floor(fin(r.datagrams)), Math.floor(fin(r.records)), Math.floor(fin(r.seqLost)), intOrNull(r.rateLast), r.unscaled ? 1 : 0, r.rateFromSetting ? 1 : 0,
        Math.floor(fin(r.noTemplate)), Math.floor(fin(r.bad)), Math.floor(fin(r.dropped)), at);
    }
  });
  return { ok: true, n: rows.length };
}
export async function listExporters({ agents = null } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const rows = db.conn.prepare('SELECT * FROM flow_exp ORDER BY agent, exporter, proto LIMIT 20000').all()
    .filter((r) => !agents || agents.has(r.agent))
    .map((r) => ({
      agent: r.agent, exporter: r.exporter, proto: r.proto, cvpId: r.cvp_id, key: r.dev_key, hostname: r.hostname, firstAt: r.first_at, lastAt: r.last_at,
      datagrams: Number(r.datagrams), records: Number(r.records), seqLost: Number(r.seq_lost), rateLast: r.rate_last == null ? null : Number(r.rate_last),
      unscaled: r.unscaled === 1, rateFromSetting: r.rate_setting === 1, noTemplate: Number(r.no_template), bad: Number(r.bad), dropped: Number(r.dropped), at: Number(r.at),
    }));
  return { rows };
}

/** (중앙) 위임이 빠진 엣지의 수신기 · 장비 상태 줄 지우기(live = 지금 등록부에 있는 엣지 이름들 — 소문자 비교). 구간 기록은 남긴다. */
export async function dropStaleNodeStatus(live = new Set()) {
  const db = await open();
  if (!db) return { unavailable: true };
  const lc = new Set([...live].map((x) => String(x).toLowerCase()));
  let n = 0;
  for (const t of ['flow_node', 'flow_exp']) {
    const agents = db.conn.prepare(`SELECT DISTINCT agent FROM ${t} WHERE agent<>''`).all().map((r) => r.agent);
    for (const a of agents) if (!lc.has(String(a).toLowerCase())) n += Number(db.conn.prepare(`DELETE FROM ${t} WHERE agent=?`).run(a).changes || 0);
  }
  return { n };
}

/** (중앙) 엣지 수신기 상태 한 줄 갈아 끼우기 · 목록. */
export async function setNodeStatus(agent, status, { at = Date.now() } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  db.conn.prepare('INSERT OR REPLACE INTO flow_node (agent, status_json, at) VALUES (?,?,?)').run(String(agent), JSON.stringify(status ?? null), at);
  return { ok: true };
}
export async function listNodeStatus() {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  return { rows: db.conn.prepare('SELECT agent, status_json, at FROM flow_node ORDER BY agent LIMIT 2000').all().map((r) => ({ agent: r.agent, status: jparse(r.status_json, null), at: Number(r.at) })) };
}

/* ── 조회 ─────────────────────────────────────────────────────────────────── */

const SLICE_ROWS = 20_000;
/**
 * 범위 상위 N — 구간 행을 시간 조각으로 읽어 JS 에서 합친다(조각 사이 양보). agents = Set | null(전부).
 * 합친 결과는 근사다(구간마다 상위 N 밖 몫이 빠진다 — mergeTops 머리말).
 * @returns {Promise<{ top:Array<[string,number,number]>, rest:number, keys:number, rows:number, unavailable?:boolean }>}
 */
export async function rangeTop({ res, dim, from, to, agents = null, exporter = '', n = 50, stop = null, perAgent = false } = {}) {
  const db = await open();
  if (!db) return { top: [], rest: 0, keys: 0, rows: 0, unavailable: true };
  if (!DIMS.includes(dim)) return { top: [], rest: 0, keys: 0, rows: 0 };
  const q = db.conn.prepare('SELECT agent, k, bytes, pkts FROM flow_top WHERE res=? AND dim=? AND exporter=? AND ts>=? AND ts<?');
  const step = Math.max(res * 1000, sliceSpan(res));
  // 누적 맵 하나에 더하고 마지막에 한 번만 고른다(점검 성능 #7 — 조각마다 키 전부를 정렬했다). perAgent: 키 앞에 엣지 이름(법인끼리 같은 사설 주소를 한 줄로 합치지 않게).
  const m = new Map(); let rows = 0;
  const y = createYielder(15);
  for (let t = from; t < to; t += step) {
    const part = [];
    for (const r of q.all(res, dim, exporter, t, Math.min(to, t + step))) {
      if (agents && !agents.has(r.agent)) continue;
      part.push([perAgent ? `${r.agent}\u0001${r.k}` : r.k, Number(r.bytes), Number(r.pkts)]);
    }
    rows += part.length;
    addTops(m, part);
    await y();
    stop?.();
  }
  const t = topOfMap(m, n);
  return { top: t.top, rest: t.rest, keys: t.keys, rows };
}
/** LIKE 글자 이스케이프(\ % _ — ESCAPE '\'). */
const likeEsc = (s) => String(s).replace(/[\\%_]/g, (c) => `\\${c}`);
/** 주소 꼴(IPv4 · IPv6 — 흐름 레코드가 쓰는 소문자 표기). 이것만 대화 키 조회에 넣는다. */
export const FLOW_IP_RE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:.]{2,45})$/;
/**
 * 한 주소가 끝(보내는 쪽 · 받는 쪽)인 대화 행만(v3.87 통신 경로 점검 — 노드 줄 exporter='' · 구간별 상위 N 에 든 대화만 있다).
 *   키 `'<src>><dst>|<proto>|<svc>'` 를 LIKE 두 갈래로 거른다(인덱스 (res,dim,exporter,ts) 범위 + 키 거르기). 시간 조각 + 양보는 rangeTop 과 같다.
 * @returns {Promise<{ rows:Array<[agent:string, k:string, bytes:number, pkts:number]>, truncated?:boolean, unavailable?:boolean }>}
 */
export const CONV_FOR_MAX = 50_000;
export async function rangeConvFor({ res, from, to, ip, agents = null, stop = null, max = CONV_FOR_MAX } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const a = String(ip ?? '').toLowerCase();
  if (!FLOW_IP_RE.test(a)) return { rows: [] };
  const q = db.conn.prepare("SELECT agent, k, bytes, pkts FROM flow_top WHERE res=? AND dim='conv' AND exporter='' AND ts>=? AND ts<? AND (k LIKE ? ESCAPE '\\' OR k LIKE ? ESCAPE '\\')");
  const pSrc = `${likeEsc(a)}>%`; const pDst = `%>${likeEsc(a)}|%`;
  const step = Math.max(res * 1000, sliceSpan(res));
  const out = []; let truncated = false;
  const y = createYielder(15);
  for (let t = from; t < to; t += step) {
    for (const r of q.all(res, t, Math.min(to, t + step), pSrc, pDst)) {
      if (agents && !agents.has(r.agent)) continue;
      // 끝이 글자 그대로 이 주소인지 한 번 더 — SQLite LIKE 는 ASCII 대소문자를 가리지 않아 'FD00::1>…' 같은 대문자 IPv6 키도 걸린다
      //   (이 서버 주소는 소문자로 비교한다 — partnersOf 와 같은 기준). 경계('>' · '|')는 패턴이 이미 고정한다(10.0.0.1 이 10.0.0.10 에 걸리지 않는다).
      //   v3.87 정정: 처음 주석은 이 줄이 경계를 막는다고 적었다(변이 검증에서 패턴만으로 막힘을 확인 — 이 줄의 실제 역할은 대소문자).
      const k = String(r.k); const gt = k.indexOf('>'); const bar = k.indexOf('|', gt + 1);
      if (gt < 0 || bar < 0) continue;
      if (k.slice(0, gt) !== a && k.slice(gt + 1, bar) !== a) continue;
      if (out.length >= max) { truncated = true; break; }
      out.push([r.agent, k, Number(r.bytes), Number(r.pkts)]);
    }
    if (truncated) break;
    await y();
    stop?.();
  }
  return { rows: out, ...(truncated ? { truncated: true } : {}) };
}
/** 조각 하나가 대략 SLICE_ROWS 행이 되게 하는 시간 폭(ms) — 구간 하나에 상위 N 200행 · 노드 28 가정. */
function sliceSpan(res) { return Math.max(1, Math.floor(SLICE_ROWS / (200 * 28))) * res * 1000; }

/** 범위의 구간 합계(노드 줄 또는 장비 줄) — 추이 · 합계 · 부분 표지. */
export async function rangeBuckets({ res, from, to, agents = null, exporter = '' } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const rows = db.conn.prepare('SELECT * FROM flow_bucket WHERE res=? AND exporter=? AND ts>=? AND ts<? ORDER BY ts LIMIT 200000').all(res, exporter, from, to)
    .filter((r) => !agents || agents.has(r.agent))
    .map((r) => ({ agent: r.agent, ts: Number(r.ts), ...laneOf(r, null), throttled: Number(r.throttled), partial: r.partial === 1, coverMs: r.cover_ms == null ? null : Number(r.cover_ms), approx: r.approx === 1 }));
  return { rows };
}
/** 장비 합계(구간 × 장비) — 장비 순위 · 장비별 추이. */
export async function rangeExporterTotals({ res, from, to, agents = null } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const rows = db.conn.prepare("SELECT agent, exporter, ts, bytes, pkts, samples, unscaled_n, rate_min, rate_max FROM flow_bucket WHERE res=? AND exporter<>'' AND ts>=? AND ts<? LIMIT 400000").all(res, from, to)
    .filter((r) => !agents || agents.has(r.agent));
  return { rows: rows.map((r) => ({ agent: r.agent, exporter: r.exporter, ts: Number(r.ts), bytes: Number(r.bytes), pkts: Number(r.pkts), samples: Number(r.samples), unscaledSamples: Number(r.unscaled_n), rateMin: r.rate_min, rateMax: r.rate_max })) };
}
/** 이 범위에 실제 행이 있는 가장 이른 구간(해상도별) — '기록 시작 전' 판정. MIN 단독 문장(규약). */
export async function earliest(res, { agents = null } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  // 노드 하나를 골랐으면 그 노드의 첫 구간(PK 접두 — 단독 MIN)
  const one = agents && agents.size === 1 ? [...agents][0] : null;
  const r = one != null ? db.conn.prepare('SELECT MIN(ts) AS t FROM flow_bucket WHERE agent=? AND res=?').get(one, res) : db.conn.prepare('SELECT MIN(ts) AS t FROM flow_bucket WHERE res=?').get(res);
  return { ts: r?.t == null ? null : Number(r.t) };
}

/* ── 중앙: 하루 묶음 ───────────────────────────────────────────────────────── */

/**
 * 시간 행이 새로 들어온 날 가운데 끝난 날(현지 자정 + grace 지남)을 하루 행(res 86400)으로 다시 만든다. 노드 줄만(장비 레인은 중앙에 없다).
 * 하루 행은 근사(approx=1) — 시간별 상위 N 의 합. 합계(bytes · pkts …)는 시간 줄의 정확한 합이다.
 */
export async function rollDays({ now = Date.now(), graceMs = 2 * 3600_000, maxDays = 40, topN = null } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  const { conn } = db;
  const today = localDayStart(now);
  const due = conn.prepare('SELECT agent, day FROM flow_dirty ORDER BY day LIMIT ?').all(maxDays * 4)
    .filter((d) => Number(d.day) < today && now >= nextDay(Number(d.day)) + graceMs).slice(0, maxDays);
  const y = createYielder(15);
  let made = 0; let skipped = 0;
  for (const d of due) {
    const day = Number(d.day); const end = nextDay(day);
    const bs = conn.prepare("SELECT * FROM flow_bucket WHERE agent=? AND res=3600 AND exporter='' AND ts>=? AND ts<?").all(d.agent, day, end);
    const ts = conn.prepare("SELECT dim, k, bytes, pkts FROM flow_top WHERE agent=? AND res=3600 AND exporter='' AND ts>=? AND ts<?").all(d.agent, day, end);
    const byDim = {};
    for (const r of ts) (byDim[r.dim] ||= []).push([r.k, Number(r.bytes), Number(r.pkts)]);
    const node = { exporter: '', bytes: 0, pkts: 0, samples: 0, unparsed: 0, unscaled: 0, unscaledSamples: 0, assumed: 0, dropped: 0, bad: 0, dup: 0, overflow: 0, other: {}, tops: {} };
    let throttled = 0; let cover = 0; let partialHours = 0;
    for (const b of bs) {
      node.bytes += Number(b.bytes); node.pkts += Number(b.pkts); node.samples += Number(b.samples); node.unparsed += Number(b.unparsed); node.unscaled += Number(b.unscaled);
      node.unscaledSamples += Number(b.unscaled_n); node.dup += Number(b.dup); node.overflow += Number(b.overflow); throttled += Number(b.throttled);
      node.assumed += Number(b.assumed || 0); node.dropped += Number(b.dropped || 0); node.bad += Number(b.bad || 0);
      cover += b.cover_ms == null ? 3600_000 : Number(b.cover_ms);
      if (b.partial === 1) partialHours += 1;
      const o = jparse(b.other_json, {}) || {};
      for (const [k, v] of Object.entries(o)) node.other[k] = (node.other[k] || 0) + fin(v);
    }
    for (const dim of DIMS) {
      const m = mergeTops([byDim[dim] || []], topN?.[dim] ?? 50);
      node.tops[dim] = m.top;
      node.other[dim] = (node.other[dim] || 0) + m.rest;
    }
    const hours = Math.round((end - day) / 3600_000);
    // 방어(경계는 DB 에 고정이라 정상이면 생기지 않는다): 이 날과 **겹치는** 다른 자정 기준 하루 행이 있으면 이 날은 묶지 않는다 — 하루 행은 **지우지 않는다**
    //   (반증 F5'' — 지우고 이웃 날을 다시 묶던 것이 연쇄로 번져, 시간 행이 이미 지워진 옛날의 하루 행을 0 으로 바꿨다 · 되돌릴 수 없음).
    //   그 날의 시간은 시간 행 보관 동안 시간 행으로 보이고, 조회는 경계를 넘는 옛 하루 행 앞에서 시간 행으로 바꿔 읽는다(routes/api/cvpFlow.js — 중복 없음).
    const overlap = conn.prepare("SELECT COUNT(*) AS n FROM flow_bucket WHERE agent=? AND res=86400 AND exporter='' AND ts>? AND ts<? AND ts<>?").get(d.agent, day - 86_400_000, end, day);
    if (Number(overlap?.n || 0) > 0) {
      conn.prepare('DELETE FROM flow_dirty WHERE agent=? AND day=?').run(d.agent, day);
      skipped += 1;
      continue;
    }
    await writeBucket({ agent: d.agent, res: RES.day, ts: day, node, throttled, partial: bs.length < hours || partialHours > 0, coverMs: cover, approx: true, at: now });
    conn.prepare('DELETE FROM flow_dirty WHERE agent=? AND day=?').run(d.agent, day);
    made += 1;
    await y();
  }
  return { made, ...(skipped ? { skippedOverlap: skipped } : {}) };
}
/** 다음 현지 자정(서머타임 날도 맞게 — 날짜 더하기). */
/** 다음 하루 시작(포탈 날짜 경계 — 고정 오프셋이라 늘 24시간 · agg.localDayStart 와 같은 코어). */
export function nextDay(dayStart) { return localDayStart(Number(dayStart) + 36 * 3600_000); }

/* ── 보존 정리 ─────────────────────────────────────────────────────────────── */

/**
 * 해상도별 보존. 엣지는 아직 보내지 않은 노드 구간을 지우지 않는다(keepUnpushed — 중앙이 오래 꺼져 있었을 때 보내기 전에 지우지 않게 · 대신 상한 2배에서 지운다).
 * @param {{ fineHours:number, hourlyDays:number, dailyDays?:number, keepUnpushed?:boolean, now?:number }} o
 */
export async function pruneFlow({ fineHours, hourlyDays, dailyDays = null, keepUnpushed = false, now = Date.now() } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  const { conn } = db;
  let deleted = 0;
  const cut = [[RES.fine, now - fineHours * 3600_000], [RES.hour, now - hourlyDays * 86_400_000]];
  if (dailyDays != null) cut.push([RES.day, now - dailyDays * 86_400_000]);
  for (const [res, c] of cut) {
    // 보내지 않은 구간은 보존의 2배까지 지키고(엣지) 그 뒤에는 지운다 — 디스크를 무한정 쓰지 않게
    const hard = now - (now - c) * 2;
    // 보내지 않은 구간(노드 줄)의 시각 목록을 먼저 한 번 구한다(상관 서브쿼리는 행마다 돌아 0 행을 지우는 데 1초가 걸렸다 — 점검 성능 #6)
    const keep = keepUnpushed ? ` AND NOT (agent='' AND ts IN (SELECT ts FROM flow_bucket WHERE agent='' AND res=${res} AND exporter='' AND pushed=0 AND ts>=${Math.floor(hard)}))` : '';
    const delT = conn.prepare(`DELETE FROM flow_top WHERE rowid IN (SELECT rowid FROM flow_top t WHERE res=? AND ts<?${keep} LIMIT ?)`);
    deleted += (await chunkedDelete(delT, [res, Math.floor(c)], { chunk: 5000 })).deleted;
    const keepB = keepUnpushed ? ` AND NOT (agent='' AND pushed=0 AND ts>=${Math.floor(hard)})` : '';
    const delB = conn.prepare(`DELETE FROM flow_bucket WHERE rowid IN (SELECT rowid FROM flow_bucket WHERE res=? AND ts<?${keepB} LIMIT ?)`);
    deleted += (await chunkedDelete(delB, [res, Math.floor(c)], { chunk: 5000 })).deleted;
  }
  // 오래 소식 없는 장비 · 엣지 상태(30일) · 남은 하루 묶음 표지(엣지는 쓰지 않는다 — 혹시 남은 것)
  conn.prepare('DELETE FROM flow_exp WHERE at<?').run(now - 30 * 86_400_000);
  conn.prepare('DELETE FROM flow_node WHERE at<?').run(now - 30 * 86_400_000);
  if (dailyDays == null) conn.prepare('DELETE FROM flow_dirty WHERE at<?').run(now - 2 * 86_400_000);
  return { deleted };
}

/** 엣지 위임에서 빠진 agent 의 중앙 행(중앙 등록부 정리 — 호출부가 명시 목록으로). */
export async function dropAgents(agents = []) {
  const db = await open();
  if (!db) return { unavailable: true };
  const { conn } = db;
  let n = 0;
  for (const a of agents) {
    if (!a) continue;
    for (const t of ['flow_bucket', 'flow_exp', 'flow_dirty', 'flow_node']) n += Number(conn.prepare(`DELETE FROM ${t} WHERE agent=?`).run(String(a)).changes || 0);
    n += (await chunkedDelete(conn.prepare('DELETE FROM flow_top WHERE rowid IN (SELECT rowid FROM flow_top WHERE agent=? LIMIT ?)'), [String(a)], { chunk: 5000 })).deleted;
  }
  return { n };
}

/** DB 크기 · 행 수(화면 · DB 안내) — COUNT 단독 문장. */
let _statsCache = null;
/** 행 수 · 크기 — 1분 기억(점검 성능 #10: 상태 요청마다 큰 표 COUNT 두 번이 167ms 였다). */
/** 흐름 하루 묶음의 날짜 경계(분 — DB 에 고정된 값). DB 를 못 열면 null. 조회는 하루 경계 계산 전에 이것을 먼저 부른다. */
export async function dayOffsetMin() { const db = await open(); return db ? flowDayOffsetMin() : null; }
export async function flowDbStats({ maxAgeMs = 60_000 } = {}) {
  if (_statsCache && Date.now() - _statsCache.at < maxAgeMs) return _statsCache.v;
  const v = await flowDbStatsInner();
  if (!v.unavailable) _statsCache = { at: Date.now(), v };
  return v;
}
async function flowDbStatsInner() {
  const db = await open();
  if (!db) return { unavailable: true };
  const c = (t) => Number(db.conn.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n);
  let bytes = null;
  try { bytes = fs.statSync(FILE()).size; } catch { bytes = null; }
  return { buckets: c('flow_bucket'), tops: c('flow_top'), exporters: c('flow_exp'), bytes };
}

export function flowDbFile() { return FILE(); }
export function _closeFlowDbForTest() { try { if (_db && _db !== 'unavailable') _db.conn.close(); } catch { /* */ } _db = null; _opening = null; _statsCache = null; }

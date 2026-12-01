/**
 * cvp/l3/store.js — ⑭ 경로 추적용 L3 자료 저장소(v3.62). 파일: <dbDir|configDir>/cvp-l3.db — 0600 · WAL · dbLocation MIGRATABLE 등재.
 *
 * 장비마다 최신 한 벌(이력 없음 — MAC 표 · LLDP 와 같은 규약): 인터페이스 IP · 경로 표 · ARP 를 gzip JSON 으로 한 줄에 둔다(경로 표는 장비당 수천 줄이라
 *   행으로 펼치면 수백만 행이 된다 — 경로 계산은 경로 위 장비 몇 대만 푼다). 인터페이스 IP 는 '이 주소 · 대역을 가진 장비' 찾기에 늘 쓰므로
 *   따로 펼친 표(l3_ip)에도 둔다.
 *  - 배열을 받았을 때만 그 종류를 바꾸고, null(못 읽음)은 실패 시각만 적는다(이전 값은 남고 화면이 시각으로 오래됨을 말한다).
 *  - 내용 해시(hash)로 엣지 push 가 바뀐 장비만 보낸다(pushed_hash).
 *  - 오래된 줄(7일 소식 없음)은 지운다 — 경로 계산이 오래된 경로 표로 길을 지어내지 않게(화면은 '경로 표 시각' 을 함께 보인다).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { openSqlite, createLockRetry } from '../../util/sqliteOpen.js';
import { createYielder } from '../../util/timeSlice.js';
import { ipToNum } from '../../util/ipv4.js';
import { netOf } from './parse.js';

export const LOCAL_AGENT = '';
export const STALE_DROP_MS = 7 * 86_400_000;
const KINDS = ['ips', 'routes', 'arp'];
const lockRetry = createLockRetry();
const FILE = () => path.join(config.dbDir || config.configDir, 'cvp-l3.db');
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
    conn.exec(`CREATE TABLE IF NOT EXISTS l3_dev (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, dev_key TEXT NOT NULL, hostname TEXT,
        ips_at INTEGER, routes_at INTEGER, arp_at INTEGER, ips_fail_at INTEGER, routes_fail_at INTEGER, arp_fail_at INTEGER,
        ips_n INTEGER, routes_n INTEGER, arp_n INTEGER, trunc_json TEXT, body BLOB, hash TEXT, pushed_hash TEXT, at INTEGER NOT NULL,
        PRIMARY KEY (agent, cvp_id, dev_key));
      CREATE INDEX IF NOT EXISTS idx_l3_at ON l3_dev (at);
      CREATE TABLE IF NOT EXISTS l3_ip (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, dev_key TEXT NOT NULL, intf TEXT NOT NULL, ip TEXT NOT NULL, len INTEGER NOT NULL, net INTEGER NOT NULL,
        vrf TEXT NOT NULL, virtual INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (agent, cvp_id, dev_key, intf, ip, virtual));
      CREATE INDEX IF NOT EXISTS idx_l3ip_ip ON l3_ip (ip);`);
    _db = { conn };
    return _db;
  } catch (e) {
    try { conn?.close(); } catch { /* */ }
    if (lockRetry.onError(e)) return null;
    console.warn(`[cvp-l3] DB 를 열지 못했습니다: ${e.message}`);
    _db = 'unavailable';
    return null;
  }
}
const tx = (conn, fn) => { conn.exec('BEGIN'); try { const r = fn(); conn.exec('COMMIT'); return r; } catch (e) { try { conn.exec('ROLLBACK'); } catch { /* */ } throw e; } };
const jparse = (s, d) => { if (s == null) return d; try { return JSON.parse(s); } catch { return d; } };
const bodyOf = (b) => { if (!b) return {}; try { return JSON.parse(zlib.gunzipSync(b).toString('utf8')); } catch { return {}; } };
/** 경로 한 줄 — 접두 'a.b.c.d/n' 에서 len · net(망 주소 수)을 계산한다. 접두를 못 읽으면 버린다(null). */
export function normRoute(r) {
  const m = typeof r?.prefix === 'string' ? /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(r.prefix) : null;
  const n = m ? ipToNum(m[1]) : null; const len = m ? Number(m[2]) : NaN;
  if (n == null || !(len >= 0 && len <= 32)) return null;
  return { ...r, len, net: netOf(n, len) };
}
export const l3Hash = (body) => crypto.createHash('sha1').update(JSON.stringify(body)).digest('hex').slice(0, 24);

/**
 * 장비별 적재(로컬 수집 · 엣지 push 공용). items: [{ key, hostname?, ts, ips?: 배열|null|undefined, routes?: …, arp?: …, truncated?: {…} }].
 * 장비마다 트랜잭션 1회 · COMMIT 뒤 양보.
 * @returns {Promise<{ devices:number, unavailable?:true }>}
 */
export async function saveL3(agent, cvpId, items = []) {
  const db = await open();
  if (!db) return { devices: 0, unavailable: true };
  const { conn } = db;
  const get = conn.prepare('SELECT * FROM l3_dev WHERE agent=? AND cvp_id=? AND dev_key=?');
  const y = createYielder(15);
  let n = 0;
  for (const it of items) {
    if (!it || typeof it.key !== 'string' || !it.key) continue;
    const ts = Number(it.ts) || Date.now();
    const cur = get.get(agent, cvpId, it.key);
    const body = cur ? bodyOf(cur.body) : {};
    const at = { ips: cur?.ips_at ?? null, routes: cur?.routes_at ?? null, arp: cur?.arp_at ?? null };
    const fail = { ips: cur?.ips_fail_at ?? null, routes: cur?.routes_fail_at ?? null, arp: cur?.arp_fail_at ?? null };
    let changed = false;
    for (const k of KINDS) {
      // 경로는 접두에서 len · net 을 다시 계산해 둔다(받은 곳이 어디든 — 로컬 수집 · 엣지 · 데모 — 최장 일치가 같은 값을 쓰게)
      if (Array.isArray(it[k])) { body[k] = k === 'routes' ? it[k].map(normRoute).filter(Boolean) : it[k]; at[k] = ts; fail[k] = null; changed = true; }
      else if (it[k] === null) fail[k] = ts;
    }
    const hash = l3Hash({ ips: body.ips ?? null, routes: body.routes ?? null, arp: body.arp ?? null });
    const trunc = it.truncated && typeof it.truncated === 'object' ? JSON.stringify(it.truncated) : (cur?.trunc_json ?? null);
    tx(conn, () => {
      conn.prepare(`INSERT INTO l3_dev (agent,cvp_id,dev_key,hostname,ips_at,routes_at,arp_at,ips_fail_at,routes_fail_at,arp_fail_at,ips_n,routes_n,arp_n,trunc_json,body,hash,pushed_hash,at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(agent,cvp_id,dev_key) DO UPDATE SET hostname=COALESCE(excluded.hostname, hostname), ips_at=excluded.ips_at, routes_at=excluded.routes_at, arp_at=excluded.arp_at,
          ips_fail_at=excluded.ips_fail_at, routes_fail_at=excluded.routes_fail_at, arp_fail_at=excluded.arp_fail_at, ips_n=excluded.ips_n, routes_n=excluded.routes_n, arp_n=excluded.arp_n,
          trunc_json=excluded.trunc_json, body=excluded.body, hash=excluded.hash, at=excluded.at`)
        .run(agent, cvpId, it.key, typeof it.hostname === 'string' ? it.hostname.slice(0, 200) : null, at.ips, at.routes, at.arp, fail.ips, fail.routes, fail.arp,
          Array.isArray(body.ips) ? body.ips.length : null, Array.isArray(body.routes) ? body.routes.length : null, Array.isArray(body.arp) ? body.arp.length : null,
          trunc, zlib.gzipSync(Buffer.from(JSON.stringify(body))), hash, cur?.pushed_hash ?? null, ts);
      if (Array.isArray(it.ips)) {
        conn.prepare('DELETE FROM l3_ip WHERE agent=? AND cvp_id=? AND dev_key=?').run(agent, cvpId, it.key);
        const ins = conn.prepare('INSERT OR IGNORE INTO l3_ip (agent,cvp_id,dev_key,intf,ip,len,net,vrf,virtual) VALUES (?,?,?,?,?,?,?,?,?)');
        for (const x of it.ips) {
          const n = ipToNum(String(x.ip)); const len = Number(x.len);
          if (n == null || !Number.isInteger(len) || len < 0 || len > 32) continue;
          ins.run(agent, cvpId, it.key, String(x.intf), String(x.ip), len, netOf(n, len), String(x.vrf || 'default'), x.virtual ? 1 : 0);
        }
      }
    });
    void changed;
    n += 1;
    await y();
  }
  return { devices: n };
}

/** 장비 하나의 L3 자료 — { ips, routes, arp, at:{…}, failAt:{…}, truncated } | null. */
export async function l3Of(agent, cvpId, key) {
  const db = await open();
  if (!db) return { unavailable: true };
  const r = db.conn.prepare('SELECT * FROM l3_dev WHERE agent=? AND cvp_id=? AND dev_key=?').get(String(agent ?? ''), String(cvpId), String(key));
  if (!r) return null;
  const b = bodyOf(r.body);
  return {
    agent: r.agent, cvpId: r.cvp_id, key: r.dev_key, hostname: r.hostname || '', ips: b.ips ?? null, routes: b.routes ?? null, arp: b.arp ?? null,
    at: { ips: r.ips_at, routes: r.routes_at, arp: r.arp_at }, failAt: { ips: r.ips_fail_at, routes: r.routes_fail_at, arp: r.arp_fail_at }, truncated: jparse(r.trunc_json, null),
  };
}

/** 전 장비 인터페이스 IP(펼친 표) — 주소 · 대역 주인 찾기. */
export async function allIps() {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  return { rows: db.conn.prepare('SELECT agent, cvp_id, dev_key, intf, ip, len, net, vrf, virtual FROM l3_ip LIMIT 400000').all()
    .map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.dev_key, intf: r.intf, ip: r.ip, len: Number(r.len), net: Number(r.net), vrf: r.vrf, virtual: r.virtual === 1 })) };
}

/** 장비별 메타(읽은 시각 · 개수 · 실패) — 상태 화면 · '경로 표를 못 읽은 장비' 판정. */
export async function l3Meta() {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  return { rows: db.conn.prepare('SELECT agent, cvp_id, dev_key, hostname, ips_at, routes_at, arp_at, ips_fail_at, routes_fail_at, arp_fail_at, ips_n, routes_n, arp_n, trunc_json, at FROM l3_dev LIMIT 20000').all()
    .map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.dev_key, hostname: r.hostname || '', at: { ips: r.ips_at, routes: r.routes_at, arp: r.arp_at },
      failAt: { ips: r.ips_fail_at, routes: r.routes_fail_at, arp: r.arp_fail_at }, n: { ips: r.ips_n, routes: r.routes_n, arp: r.arp_n }, truncated: jparse(r.trunc_json, null), seenAt: r.at })) };
}

/* ── 엣지 → 중앙 ───────────────────────────────────────────────────────────── */

/** 해시가 바뀐(아직 중앙이 받지 않은) 로컬 장비 — cvpIds 는 이 엣지 몫. */
export async function unpushedL3({ cvpIds = null, max = 8 } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const rows = db.conn.prepare("SELECT * FROM l3_dev WHERE agent='' AND (pushed_hash IS NULL OR pushed_hash<>hash) ORDER BY at LIMIT ?").all(max * 4)
    .filter((r) => !cvpIds || cvpIds.includes(r.cvp_id)).slice(0, max);
  return {
    rows: rows.map((r) => {
      const b = bodyOf(r.body);
      return { cvpId: r.cvp_id, key: r.dev_key, hostname: r.hostname || null, hash: r.hash, ts: r.at, ips: r.ips_at != null ? b.ips ?? null : undefined, routes: r.routes_at != null ? b.routes ?? null : undefined,
        arp: r.arp_at != null ? b.arp ?? null : undefined, truncated: jparse(r.trunc_json, null) };
    }),
    left: rows.length >= max,
  };
}
export async function markL3Pushed(acks = []) {
  const db = await open();
  if (!db) return { unavailable: true };
  const up = db.conn.prepare("UPDATE l3_dev SET pushed_hash=? WHERE agent='' AND cvp_id=? AND dev_key=? AND hash=?");
  let n = 0;
  tx(db.conn, () => { for (const a of acks) n += Number(up.run(a.hash, a.cvpId, a.key, a.hash).changes || 0); });
  return { n };
}

/** 빠진 CVP 의 줄(엣지 pull 이 명시 목록으로) · 오래된 줄. */
export async function dropL3Cvps(cvpIds = [], { agent = LOCAL_AGENT } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  let n = 0;
  tx(db.conn, () => {
    for (const id of cvpIds) {
      n += Number(db.conn.prepare('DELETE FROM l3_dev WHERE agent=? AND cvp_id=?').run(agent, String(id)).changes || 0);
      db.conn.prepare('DELETE FROM l3_ip WHERE agent=? AND cvp_id=?').run(agent, String(id));
    }
  });
  return { n };
}
export async function pruneL3({ now = Date.now(), staleMs = STALE_DROP_MS } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  const old = db.conn.prepare('SELECT agent, cvp_id, dev_key FROM l3_dev WHERE at<? LIMIT 2000').all(now - staleMs);
  if (!old.length) return { deleted: 0 };
  tx(db.conn, () => {
    for (const r of old) {
      db.conn.prepare('DELETE FROM l3_dev WHERE agent=? AND cvp_id=? AND dev_key=?').run(r.agent, r.cvp_id, r.dev_key);
      db.conn.prepare('DELETE FROM l3_ip WHERE agent=? AND cvp_id=? AND dev_key=?').run(r.agent, r.cvp_id, r.dev_key);
    }
  });
  return { deleted: old.length };
}
export function l3DbFile() { return FILE(); }
export function _closeL3DbForTest() { try { if (_db && _db !== 'unavailable') _db.conn.close(); } catch { /* */ } _db = null; _opening = null; }

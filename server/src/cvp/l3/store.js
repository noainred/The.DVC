/**
 * cvp/l3/store.js — ⑭ 경로 추적용 L3 자료 저장소(v3.62 · 점검 반영 재설계). 파일: <dbDir|configDir>/cvp-l3.db — 0600 · WAL · dbLocation MIGRATABLE 등재.
 *
 * 장비마다 최신 한 벌(이력 없음 — MAC 표 · LLDP 와 같은 규약): 인터페이스 IP · 경로 표 · ARP 를 gzip JSON 본문 하나에 둔다(경로 표는 장비당 수천 줄이라
 *   행으로 펼치면 수백만 행 — 경로 계산은 경로 위 장비 몇 대만 푼다). 주소 찾기에 늘 쓰는 인터페이스 IP · ARP 는 펼친 표(l3_ip · l3_arp — 주소 색인)에도 둔다.
 *
 * 종류(ips · routes · arp)마다 따로 센다(점검 반영):
 *  - 읽은 시각 · 실패 시각 · 개수 · **내용 해시** · (엣지) 보낸 해시. 배열을 받았을 때만 그 종류를 바꾸고, null(못 읽음)은 실패 시각만 — 이전 값은 남는다.
 *  - 엣지 push 는 **바뀐 종류만** 싣는다(ARP 만 바뀌어도 경로 표 전체를 다시 보내던 것 — 성능 #11 · 413 — 엣지 F1).
 *  - 내용이 그대로여도 엣지는 6시간마다(또는 읽은 · 실패 시각이 바뀌면 바로) **살아 있음(beat)** 을 보낸다 — 중앙은 해시가 같으면 시각만 올린다.
 *    예전에는 내용이 7일 그대로인 장비(스파인)의 중앙 줄이 지워지고 다시 오지 않았다(정확성 H1 · 엣지 F2) · 엣지의 '못 읽음' 이 중앙에 가지 않았다(엣지 F3 · 반증 P6).
 *  - seen_at = 마지막으로 소식을 받은 때(로컬 = 수집 시도 · 중앙 = push · beat). 7일 넘게 소식이 없는 줄만 지운다.
 * 인터페이스 IP 색인은 세대(gen)로 기억한다 — 요청마다 40만 행을 다시 읽지 않는다(성능 #4).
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
export const BEAT_MS = 6 * 3600_000;
export const KINDS = Object.freeze(['ips', 'routes', 'arp']);
export const IPS_INDEX_MAX = 400_000;
const lockRetry = createLockRetry();
const FILE = () => path.join(config.dbDir || config.configDir, 'cvp-l3.db');
let _db = null;
let _opening = null;
let _gen = 0;              // l3_ip 세대(바뀔 때마다 +1 — 색인 기억 무효화)
let _ipsCache = null;      // { gen, rows, truncated }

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
        ips_n INTEGER, routes_n INTEGER, arp_n INTEGER, ips_hash TEXT, routes_hash TEXT, arp_hash TEXT,
        ips_pushed TEXT, routes_pushed TEXT, arp_pushed TEXT, pushed_state TEXT, beat_at INTEGER, hold_until INTEGER,
        trunc_json TEXT, body BLOB, seen_at INTEGER NOT NULL,
        PRIMARY KEY (agent, cvp_id, dev_key));
      CREATE INDEX IF NOT EXISTS idx_l3_seen ON l3_dev (seen_at);
      CREATE TABLE IF NOT EXISTS l3_ip (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, dev_key TEXT NOT NULL, intf TEXT NOT NULL, ip TEXT NOT NULL, len INTEGER NOT NULL, net INTEGER NOT NULL,
        vrf TEXT NOT NULL, virtual INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (agent, cvp_id, dev_key, intf, ip, virtual));
      CREATE INDEX IF NOT EXISTS idx_l3ip_ip ON l3_ip (ip);
      CREATE TABLE IF NOT EXISTS l3_arp (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, dev_key TEXT NOT NULL, ip TEXT NOT NULL, mac TEXT NOT NULL, intf TEXT, vrf TEXT NOT NULL,
        PRIMARY KEY (agent, cvp_id, dev_key, vrf, ip));
      CREATE INDEX IF NOT EXISTS idx_l3arp_ip ON l3_arp (ip);
      CREATE INDEX IF NOT EXISTS idx_l3arp_mac ON l3_arp (mac);`);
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
export const l3Hash = (v) => crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 24);

/** 경로 한 줄 — 접두 'a.b.c.d/n' 에서 len · net(망 주소 수)을 계산한다. 접두를 못 읽으면 버린다(null). */
export function normRoute(r) {
  const m = typeof r?.prefix === 'string' ? /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(r.prefix) : null;
  const n = m ? ipToNum(m[1]) : null; const len = m ? Number(m[2]) : NaN;
  if (n == null || !(len >= 0 && len <= 32)) return null;
  return { ...r, len, net: netOf(n, len) };
}
const stateOf = (r) => JSON.stringify(KINDS.map((k) => [r[`${k}_at`] ?? null, r[`${k}_fail_at`] ?? null]));

/**
 * 장비별 적재(로컬 수집 · 엣지 push 공용). items: [{ key, hostname?, ts, ips?|routes?|arp?: 배열 | null(못 읽음) | undefined(건드리지 않음),
 *   atOf?: {ips,routes,arp}, failOf?: {…}(엣지가 보낸 종류별 시각 — 없으면 ts), truncated?: {…} }].
 * 장비마다 트랜잭션 1회 · COMMIT 뒤 양보.
 * @returns {Promise<{ devices:number, stored:Array<{key, hashes}>, unavailable?:true }>} stored = 적재 뒤 종류별 해시(중앙이 엣지 해시와 대조).
 */
export async function saveL3(agent, cvpId, items = [], { now = Date.now() } = {}) {
  const db = await open();
  if (!db) return { devices: 0, unavailable: true };
  const { conn } = db;
  const get = conn.prepare('SELECT * FROM l3_dev WHERE agent=? AND cvp_id=? AND dev_key=?');
  const y = createYielder(15);
  const clamp = (t, d) => { const n = Number(t); return t != null && Number.isFinite(n) && n > 0 ? Math.min(n, now + 5_000) : d; };
  let n = 0; const stored = [];
  for (const it of items) {
    if (!it || typeof it.key !== 'string' || !it.key) continue;
    const ts = clamp(it.ts, now);
    const cur = get.get(agent, cvpId, it.key) || null;
    const body = cur ? bodyOf(cur.body) : {};
    const col = {};
    for (const k of KINDS) {
      col[`${k}_at`] = cur?.[`${k}_at`] ?? null; col[`${k}_fail_at`] = cur?.[`${k}_fail_at`] ?? null;
      col[`${k}_n`] = cur?.[`${k}_n`] ?? null; col[`${k}_hash`] = cur?.[`${k}_hash`] ?? null; col[`${k}_pushed`] = cur?.[`${k}_pushed`] ?? null;
      if (it.full === true && !Array.isArray(it[k])) {
        // 통째 교체(엣지의 처음 · need 뒤 전송 — 반증 L1): 실리지 않은 종류는 엣지에도 없는 값이다 — 옛 값을 지우고 엣지 해시(null)와 맞춘다
        delete body[k];
        col[`${k}_at`] = null; col[`${k}_n`] = null; col[`${k}_hash`] = null;
        col[`${k}_fail_at`] = it.failOf ? clamp(it.failOf[k], null) : null;
        continue;
      }
      if (Array.isArray(it[k])) {
        // 경로는 접두에서 len · net 을 다시 계산해 둔다(받은 곳이 어디든 최장 일치가 같은 값을 쓰게)
        body[k] = k === 'routes' ? it[k].map(normRoute).filter(Boolean) : it[k];
        // 엣지가 보낸 해시가 있으면 그것을 둔다(중앙 정제가 모양을 조금 바꿔도 엣지 해시와 대조가 맞게 — 살아 있음 판정)
        col[`${k}_at`] = clamp(it.atOf?.[k], ts); col[`${k}_n`] = body[k].length;
        col[`${k}_hash`] = typeof it.hashes?.[k] === 'string' && /^[0-9a-f]{24}$/.test(it.hashes[k]) ? it.hashes[k] : l3Hash(body[k]);
        col[`${k}_fail_at`] = it.failOf ? clamp(it.failOf[k], null) : null;
      } else if (it[k] === null) col[`${k}_fail_at`] = clamp(it.failOf?.[k], ts);
      else if (it.failOf && Object.hasOwn(it.failOf, k)) col[`${k}_fail_at`] = clamp(it.failOf[k], null);   // 엣지가 종류 없이 보낸 실패 시각
    }
    const trunc = it.truncated && typeof it.truncated === 'object' ? JSON.stringify(it.truncated) : (cur?.trunc_json ?? null);
    const ipsChanged = Array.isArray(it.ips) || it.full === true;
    const arpChanged = Array.isArray(it.arp) || it.full === true;
    tx(conn, () => {
      conn.prepare(`INSERT INTO l3_dev (agent,cvp_id,dev_key,hostname,ips_at,routes_at,arp_at,ips_fail_at,routes_fail_at,arp_fail_at,ips_n,routes_n,arp_n,ips_hash,routes_hash,arp_hash,
          ips_pushed,routes_pushed,arp_pushed,pushed_state,beat_at,trunc_json,body,seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(agent,cvp_id,dev_key) DO UPDATE SET hostname=COALESCE(excluded.hostname, l3_dev.hostname),
          ips_at=excluded.ips_at, routes_at=excluded.routes_at, arp_at=excluded.arp_at, ips_fail_at=excluded.ips_fail_at, routes_fail_at=excluded.routes_fail_at, arp_fail_at=excluded.arp_fail_at,
          ips_n=excluded.ips_n, routes_n=excluded.routes_n, arp_n=excluded.arp_n, ips_hash=excluded.ips_hash, routes_hash=excluded.routes_hash, arp_hash=excluded.arp_hash,
          trunc_json=excluded.trunc_json, body=excluded.body, seen_at=excluded.seen_at`)
        .run(agent, cvpId, it.key, typeof it.hostname === 'string' ? it.hostname.slice(0, 200) : null,
          col.ips_at, col.routes_at, col.arp_at, col.ips_fail_at, col.routes_fail_at, col.arp_fail_at, col.ips_n, col.routes_n, col.arp_n,
          col.ips_hash, col.routes_hash, col.arp_hash, col.ips_pushed, col.routes_pushed, col.arp_pushed, cur?.pushed_state ?? null, cur?.beat_at ?? null,
          trunc, zlib.gzipSync(Buffer.from(JSON.stringify(body))), ts);
      if (ipsChanged) {
        conn.prepare('DELETE FROM l3_ip WHERE agent=? AND cvp_id=? AND dev_key=?').run(agent, cvpId, it.key);
        const ins = conn.prepare('INSERT OR IGNORE INTO l3_ip (agent,cvp_id,dev_key,intf,ip,len,net,vrf,virtual) VALUES (?,?,?,?,?,?,?,?,?)');
        for (const x of Array.isArray(it.ips) ? it.ips : []) {
          const nn = ipToNum(String(x.ip)); const len = Number(x.len);
          if (nn == null || !Number.isInteger(len) || len < 0 || len > 32) continue;
          ins.run(agent, cvpId, it.key, String(x.intf), String(x.ip), len, netOf(nn, len), String(x.vrf || 'default'), x.virtual ? 1 : 0);
        }
      }
      if (arpChanged) {
        conn.prepare('DELETE FROM l3_arp WHERE agent=? AND cvp_id=? AND dev_key=?').run(agent, cvpId, it.key);
        const ins = conn.prepare('INSERT OR IGNORE INTO l3_arp (agent,cvp_id,dev_key,ip,mac,intf,vrf) VALUES (?,?,?,?,?,?,?)');
        for (const x of Array.isArray(it.arp) ? it.arp : []) if (typeof x?.ip === 'string' && typeof x?.mac === 'string') ins.run(agent, cvpId, it.key, x.ip, x.mac, x.intf ?? null, String(x.vrf || 'default'));
      }
    });
    if (ipsChanged) _gen += 1;
    n += 1;
    stored.push({ key: it.key, hashes: Object.fromEntries(KINDS.map((k) => [k, col[`${k}_hash`] ?? null])) });
    await y();
  }
  return { devices: n, stored };
}

/** (중앙) 엣지 살아 있음 — 종류별 해시가 저장된 것과 같으면 시각만 올린다. 다르거나 줄이 없으면 need(엣지가 그 장비를 통째로 다시 보낸다). */
export async function beatL3(agent, cvpId, b, { now = Date.now() } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  const cur = db.conn.prepare('SELECT * FROM l3_dev WHERE agent=? AND cvp_id=? AND dev_key=?').get(agent, cvpId, b.key);
  if (!cur) return { need: true };
  for (const k of KINDS) if ((b.hashes?.[k] ?? null) !== (cur[`${k}_hash`] ?? null)) return { need: true };
  const clamp = (t, d) => { const n = Number(t); return t != null && Number.isFinite(n) && n > 0 ? Math.min(n, now + 5_000) : d; };
  const sets = []; const args = [];
  for (const k of KINDS) { sets.push(`${k}_at=?`, `${k}_fail_at=?`); args.push(clamp(b.at?.[k], cur[`${k}_at`]), clamp(b.failAt?.[k], null)); }
  db.conn.prepare(`UPDATE l3_dev SET ${sets.join(',')}, seen_at=? WHERE agent=? AND cvp_id=? AND dev_key=?`).run(...args, now, agent, cvpId, b.key);
  return { ok: true };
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

/** 전 장비 인터페이스 IP(펼친 표) — 세대가 같으면 기억한 배열을 그대로(요청마다 다시 읽지 않는다). truncated = 상한에 걸림. */
export async function allIps() {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  if (_ipsCache && _ipsCache.gen === _gen) return { rows: _ipsCache.rows, truncated: _ipsCache.truncated, gen: _gen };
  const gen = _gen;
  const raw = db.conn.prepare('SELECT agent, cvp_id, dev_key, intf, ip, len, net, vrf, virtual FROM l3_ip LIMIT ?').all(IPS_INDEX_MAX + 1);
  const truncated = raw.length > IPS_INDEX_MAX;
  const rows = raw.slice(0, IPS_INDEX_MAX).map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.dev_key, intf: r.intf, ip: r.ip, len: Number(r.len), net: Number(r.net), vrf: r.vrf, virtual: r.virtual === 1 }));
  _ipsCache = { gen, rows, truncated };
  return { rows, truncated, gen };
}
export const ipsGen = () => _gen;

/** 주소 → ARP 줄(전 장비 — 주소 색인 점 조회). */
export async function arpByIp(ip) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  return { rows: db.conn.prepare('SELECT agent, cvp_id, dev_key, ip, mac, intf, vrf FROM l3_arp WHERE ip=? LIMIT 64').all(String(ip)).map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.dev_key, ip: r.ip, mac: r.mac, intf: r.intf, vrf: r.vrf })) };
}

/** MAC → ARP 줄(전 장비 — 여러 NIC 끝에서 그 MAC 의 주소를 찾을 때). */
export async function arpByMac(mac) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  return { rows: db.conn.prepare('SELECT agent, cvp_id, dev_key, ip, mac, intf, vrf FROM l3_arp WHERE mac=? LIMIT 64').all(String(mac)).map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.dev_key, ip: r.ip, mac: r.mac, intf: r.intf, vrf: r.vrf })) };
}

/** 장비별 메타(읽은 시각 · 개수 · 실패) — 상태 화면 · '경로 표를 못 읽은 장비' 판정. */
export async function l3Meta() {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  return { rows: db.conn.prepare('SELECT agent, cvp_id, dev_key, hostname, ips_at, routes_at, arp_at, ips_fail_at, routes_fail_at, arp_fail_at, ips_n, routes_n, arp_n, trunc_json, seen_at FROM l3_dev LIMIT 20000').all()
    .map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.dev_key, hostname: r.hostname || '', at: { ips: r.ips_at, routes: r.routes_at, arp: r.arp_at },
      failAt: { ips: r.ips_fail_at, routes: r.routes_fail_at, arp: r.arp_fail_at }, n: { ips: r.ips_n, routes: r.routes_n, arp: r.arp_n }, truncated: jparse(r.trunc_json, null), seenAt: r.seen_at })) };
}

/* ── 엣지 → 중앙 ───────────────────────────────────────────────────────────── */

/**
 * 보낼 것(엣지 · 이 엣지 몫 CVP 만 — SQL 에서 거른다(점검 F13)): ① 바뀐 종류가 있는 장비 = 그 종류만 싣는다 ② 다 보냈는데 beat 가 밀렸거나 시각이 바뀐 장비 = beat.
 * 바이트 예산(maxBytes — JSON 글자 기준)을 넘기 전까지만(점검 엣지 F1 — 8대 고정이 16MB 를 넘어 413 으로 영구히 멈췄다). 첫 장비는 늘 싣는다.
 */
export async function pendingL3({ cvpIds = [], maxBytes = 6 * 1024 * 1024, maxDevices = 64, now = Date.now(), beatMs = BEAT_MS } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  if (!cvpIds.length) return { rows: [], left: false };
  const ph = cvpIds.map(() => '?').join(',');
  // 중앙이 받지 않은 장비의 보류(hold_until)는 SQL 에서 거른다 — 상한(LIMIT) 뒤에 거르면 보류 장비가 앞자리를 차지해 다른 장비를 0대로 봤다(반증 S1)
  const cand = db.conn.prepare(`SELECT * FROM l3_dev WHERE agent='' AND cvp_id IN (${ph}) AND (hold_until IS NULL OR hold_until<=?) AND (
      COALESCE(ips_hash,'')<>COALESCE(ips_pushed,'') OR COALESCE(routes_hash,'')<>COALESCE(routes_pushed,'') OR COALESCE(arp_hash,'')<>COALESCE(arp_pushed,'')
      OR beat_at IS NULL OR beat_at<?) ORDER BY seen_at LIMIT ?`).all(...cvpIds, now, now - beatMs, maxDevices * 4);
  // 시각만 바뀐 장비도 beat(그 사이 '못 읽음' 이 생겼으면 바로 알린다)
  const seen = new Set(cand.map((r) => `${r.cvp_id}\u0000${r.dev_key}`));
  const stateRows = db.conn.prepare(`SELECT * FROM l3_dev WHERE agent='' AND cvp_id IN (${ph}) AND (hold_until IS NULL OR hold_until<=?) AND beat_at IS NOT NULL AND beat_at>=? LIMIT ?`).all(...cvpIds, now, now - beatMs, maxDevices * 4)
    .filter((r) => !seen.has(`${r.cvp_id}\u0000${r.dev_key}`) && r.pushed_state != null && stateOf(r) !== r.pushed_state
      && KINDS.every((k) => (r[`${k}_hash`] ?? '') === (r[`${k}_pushed`] ?? '')));
  const rows = []; let bytes = 0; let left = false;
  for (const r of [...cand, ...stateRows]) {
    if (rows.length >= maxDevices) { left = true; break; }
    // 중앙이 아직 이 장비를 모른다(처음 · need 뒤 — pushed_state 없음) = 읽은 종류를 모두 싣는다(못 읽기만 한 장비도 줄이 생겨 '못 읽음' 이 간다 — beat ↔ need 되풀이 방지)
    const fresh = r.pushed_state == null;
    const changed = KINDS.filter((k) => (fresh && r[`${k}_at`] != null) || (r[`${k}_hash`] ?? '') !== (r[`${k}_pushed`] ?? ''));
    const hashes = Object.fromEntries(KINDS.map((k) => [k, r[`${k}_hash`] ?? null]));
    const at = Object.fromEntries(KINDS.map((k) => [k, r[`${k}_at`] ?? null]));
    const failAt = Object.fromEntries(KINDS.map((k) => [k, r[`${k}_fail_at`] ?? null]));
    let item;
    if (changed.length || fresh) {
      const b = bodyOf(r.body);
      // fresh = 통째 교체(full) — 중앙은 실리지 않은 종류를 비운다(엣지에 없는 옛 값을 들고 need 를 되풀이하던 것 — 반증 L1)
      item = { cvpId: r.cvp_id, key: r.dev_key, hostname: r.hostname || null, ts: r.seen_at, hashes, at, failAt, truncated: jparse(r.trunc_json, null), ...(fresh ? { full: true } : {}) };
      for (const k of changed) if (r[`${k}_at`] != null) item[k] = b[k] ?? null;
    } else item = { cvpId: r.cvp_id, key: r.dev_key, beat: true, ts: r.seen_at, hashes, at, failAt };
    const size = JSON.stringify(item).length;
    if (rows.length && bytes + size > maxBytes) { left = true; break; }
    rows.push({ ...item, _state: stateOf(r) }); bytes += size;
  }
  return { rows, left: left || cand.length > rows.length, bytes };
}
/** 중앙이 받은 장비 — 보낸 해시(종류별)가 지금 해시와 같을 때만 보냄으로 · beat 시각 · 보낸 상태. need = 중앙에 없음(다음에 통째로). */
export async function markL3Pushed(acks = [], { now = Date.now() } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  let n = 0;
  tx(db.conn, () => {
    for (const a of acks) {
      if (a.need) { n += Number(db.conn.prepare("UPDATE l3_dev SET ips_pushed=NULL, routes_pushed=NULL, arp_pushed=NULL, pushed_state=NULL, beat_at=NULL, hold_until=NULL WHERE agent='' AND cvp_id=? AND dev_key=?").run(a.cvpId, a.key).changes || 0); continue; }
      const sets = []; const args = [];
      for (const k of KINDS) { sets.push(`${k}_pushed=CASE WHEN COALESCE(${k}_hash,'')=? THEN ${k}_hash ELSE ${k}_pushed END`); args.push(a.hashes?.[k] ?? ''); }
      n += Number(db.conn.prepare(`UPDATE l3_dev SET ${sets.join(',')}, beat_at=?, pushed_state=?, hold_until=NULL WHERE agent='' AND cvp_id=? AND dev_key=?`).run(...args, now, a.state ?? null, a.cvpId, a.key).changes || 0);
    }
  });
  return { n };
}
/** 중앙이 받지 않은 장비(위임 밖 · 장비 목록에 없음 · 모양) — until 까지 보내지 않는다(DB 칸 — 재기동에도 남고 SQL 에서 거른다). */
export async function holdL3(keys = [], until) {
  const db = await open();
  if (!db) return { unavailable: true };
  tx(db.conn, () => { for (const k of keys) db.conn.prepare("UPDATE l3_dev SET hold_until=? WHERE agent='' AND cvp_id=? AND dev_key=?").run(until, k.cvpId, k.key); });
  return { n: keys.length };
}
/** 보류 중인 장비 수(상태 표시). */
export async function heldL3Count({ now = Date.now() } = {}) {
  const db = await open();
  if (!db) return null;
  return Number(db.conn.prepare("SELECT COUNT(*) AS n FROM l3_dev WHERE agent='' AND hold_until>?").get(now)?.n || 0);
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
      db.conn.prepare('DELETE FROM l3_arp WHERE agent=? AND cvp_id=?').run(agent, String(id));
    }
  });
  _gen += 1;
  return { n };
}
/** 7일 넘게 소식이 없는 장비 줄(로컬 = 수집 시도 · 중앙 = push · beat 기준). */
export async function pruneL3({ now = Date.now(), staleMs = STALE_DROP_MS } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  const old = db.conn.prepare('SELECT agent, cvp_id, dev_key FROM l3_dev WHERE seen_at<? LIMIT 2000').all(now - staleMs);
  if (!old.length) return { deleted: 0 };
  tx(db.conn, () => {
    for (const r of old) for (const t of ['l3_dev', 'l3_ip', 'l3_arp']) db.conn.prepare(`DELETE FROM ${t} WHERE agent=? AND cvp_id=? AND dev_key=?`).run(r.agent, r.cvp_id, r.dev_key);
  });
  _gen += 1;
  return { deleted: old.length };
}
export function l3DbFile() { return FILE(); }
export function _closeL3DbForTest() { try { if (_db && _db !== 'unavailable') _db.conn.close(); } catch { /* */ } _db = null; _opening = null; _ipsCache = null; _gen += 1; }

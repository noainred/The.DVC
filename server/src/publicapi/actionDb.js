/**
 * publicapi/actionDb.js — 공개 API 쓰기의 저장소(`<dbDir|configDir>/publicapi-actions.db`, node:sqlite).
 *   설계(사용자 컨펌 시안): docs/design/public-api-write/ — 승인 요청(24시간) · 중복 방지 기록(24시간) · 쓰기 기록.
 *
 * ⚠ 이 DB 는 **없으면 쓰기를 받지 않는다**(503 — 메모리로 대신하지 않는다). 중복 방지 · 승인 기록을 잃은 채 실행하면 같은 백업이 두 번 돈다.
 * ⚠ JSON 이 아니라 DB 인 까닭: 쓰기 상한(분당 60)이면 하루 8만 건이라 파일 통째 쓰기로는 요청마다 수십 MB 를 쓴다. 그리고 포탈 백업 · 복원은
 *   CONFIG_DIR 의 `*.json` 만 다룬다 — 승인 대기 · 중복 방지 기록은 '이미 한 일' 의 원장이라 **복원으로 되살아나면 안 된다**(stagedRestore KEEP_RUN 과 같은 까닭).
 * ⚠ 비밀을 담지 않는다 — 키 평문 · 해시 없음(지문 8자만). 요청 본문은 지문(sha256)만 둔다.
 * 성능 규약(docs/rules/perf-db.md): WAL · 묶음 쓰기는 트랜잭션 · 진행 중인 open 공유 · 집계 함수는 한 문장에 하나 · prune 은 ts 인덱스 + 청크.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { openSqlite, withOpenCleanup, createLockRetry } from '../util/sqliteOpen.js';
import { chunkedDelete } from '../util/chunkedPrune.js';

export class ActionDbUnavailable extends Error {
  constructor(reason) { super(`쓰기 요청 저장소를 열 수 없습니다 — ${reason}`); this.code = 'unavailable'; this.status = 503; }
}
export const DAY = 86_400_000;
/** 승인 대기 시한 · 중복 방지 기록 보관(시안 §2 · §6-2). */
export const PENDING_TTL_MS = DAY;
export const IDEM_TTL_MS = DAY;
/** 쓰기 기록 보관 — 화면의 '최근' 용이다(감사 로그가 원본 · 3년). */
export const LOG_KEEP_MS = 90 * DAY;

const FILE = () => path.join(config.dbDir || config.configDir, 'publicapi-actions.db');
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY, key_id TEXT NOT NULL, key_name TEXT, fp TEXT, ip TEXT, action TEXT NOT NULL,
    target_id TEXT NOT NULL, vcenter_id TEXT NOT NULL, vm_name TEXT, job_name TEXT,
    state TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, precheck TEXT, precheck_at INTEGER, changed INTEGER NOT NULL DEFAULT 0,
    decided_at INTEGER, decided_by TEXT, note TEXT, ref TEXT, finished_at INTEGER, detail TEXT, unknown INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_req_state ON requests (state, expires_at);
  CREATE INDEX IF NOT EXISTS idx_req_created ON requests (created_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_req_open ON requests (action, target_id) WHERE state = 'pending';
  CREATE TABLE IF NOT EXISTS idem (
    key_id TEXT NOT NULL, idem TEXT NOT NULL, hash TEXT NOT NULL, at INTEGER NOT NULL, target TEXT, status INTEGER, body TEXT,
    PRIMARY KEY (key_id, idem)
  );
  CREATE INDEX IF NOT EXISTS idx_idem_at ON idem (at);
  CREATE TABLE IF NOT EXISTS log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, key_id TEXT, key_name TEXT, fp TEXT, ip TEXT, action TEXT,
    vcenter_id TEXT, target TEXT, status INTEGER NOT NULL, outcome TEXT NOT NULL, code TEXT, req_id TEXT, note TEXT, n INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS idx_log_at ON log (at);
  CREATE INDEX IF NOT EXISTS idx_log_vc ON log (vcenter_id, at);
`;

let _db = null;
let _opening = null;   // 진행 중인 open 공유(arch2580)
const _lock = createLockRetry(30_000);

function wrap(conn) {
  const cache = new Map();
  const q = (sql) => { let s = cache.get(sql); if (!s) { s = conn.prepare(sql); cache.set(sql, s); } return s; };
  return { conn, run: (sql, ...a) => q(sql).run(...a), get: (sql, ...a) => q(sql).get(...a), all: (sql, ...a) => q(sql).all(...a) };
}

async function openInner() {
  if (_db) return _db;
  if (_lock.blocked()) throw new ActionDbUnavailable(_lock.note() || 'DB 파일이 잠겨 있습니다');
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); }
  catch (e) { throw new ActionDbUnavailable(`이 Node 에 SQLite 모듈이 없습니다(${String(e.message).slice(0, 80)})`); }
  try {
    return await withOpenCleanup(async () => {
      const conn = openSqlite(new DatabaseSync(FILE()));
      try { fs.chmodSync(FILE(), 0o600); } catch { /* best effort */ }
      conn.exec(SCHEMA);
      _db = wrap(conn);
      _lock.ok();
      return _db;
    });
  } catch (e) {
    if (_lock.onFail(e)) throw new ActionDbUnavailable('DB 파일이 잠겨 있습니다(30초 뒤 다시 엽니다)');
    throw new ActionDbUnavailable(String(e.message || e).slice(0, 160));
  }
}
/** DB 핸들. 열지 못하면 ActionDbUnavailable(503). */
export async function actionDb() {
  if (_db) return _db;
  if (!_opening) _opening = openInner().finally(() => { _opening = null; });
  return _opening;
}
/** 테스트 전용. */
export function _closeActionDbForTest() { try { _db?.conn.close(); } catch { /* */ } _db = null; _opening = null; _lock.ok(); }

/* ── 중복 방지 ─────────────────────────────────────────────────────────────── */

/**
 * 같은 키 + 같은 Idempotency-Key 의 첫 요청인가 — **동기**(DB 핸들을 받은 뒤 양보 없이 읽고 넣는다 — 동시에 온 두 요청이 둘 다 첫 요청이 되지 않게).
 * @returns {{fresh:true} | {fresh:false, row:{hash:string, at:number, status:number|null, body:string|null}}}
 */
export function idemBegin(db, keyId, idem, hash, target = null, now = Date.now()) {
  const row = db.get('SELECT hash, at, target, status, body FROM idem WHERE key_id = ? AND idem = ?', keyId, idem);
  if (row && now - row.at < IDEM_TTL_MS) return { fresh: false, row };
  db.run('INSERT OR REPLACE INTO idem (key_id, idem, hash, at, target, status, body) VALUES (?, ?, ?, ?, ?, NULL, NULL)', keyId, idem, hash, now, target ? JSON.stringify(target) : null);
  return { fresh: true };
}
/** 기록만 본다(사전 점검 — 남기지 않는다). */
export function idemPeek(db, keyId, idem, now = Date.now()) {
  const row = db.get('SELECT hash, at, target, status, body FROM idem WHERE key_id = ? AND idem = ?', keyId, idem);
  return row && now - row.at < IDEM_TTL_MS ? { ...row, target: parse(row.target) } : null;
}
export function idemFinish(db, keyId, idem, status, body) { db.run('UPDATE idem SET status = ?, body = ? WHERE key_id = ? AND idem = ?', status, JSON.stringify(body), keyId, idem); }
/** 실행하지 않고 거절된 요청 — 같은 키로 다시 시도할 수 있게 지운다. */
export function idemClear(db, keyId, idem) { db.run('DELETE FROM idem WHERE key_id = ? AND idem = ?', keyId, idem); }

/* ── 승인 요청 ─────────────────────────────────────────────────────────────── */

const reqRow = (r) => (r ? { ...r, precheck: parse(r.precheck), ref: parse(r.ref), changed: !!r.changed, unknown: !!r.unknown } : null);
function parse(t) { try { return t ? JSON.parse(t) : null; } catch { return null; } }

/** 시한이 지난 대기 요청을 만료로 — 읽기 · 승인 전에 부른다(만료는 실행하지 않는다). */
export function expireDue(db, now = Date.now()) {
  return db.run("UPDATE requests SET state = 'expired', finished_at = expires_at WHERE state = 'pending' AND expires_at <= ?", now).changes;
}
export function insertRequest(db, r) {
  db.run(`INSERT INTO requests (id, key_id, key_name, fp, ip, action, target_id, vcenter_id, vm_name, job_name, state, created_at, expires_at, precheck, precheck_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
  r.id, r.keyId, r.keyName, r.fp, r.ip, r.action, r.targetId, r.vcenterId, r.vmName, r.jobName, r.createdAt, r.expiresAt, JSON.stringify(r.precheck), r.createdAt);
}
export const getRequest = (db, id) => reqRow(db.get('SELECT * FROM requests WHERE id = ?', String(id)));
export const pendingFor = (db, action, targetId) => reqRow(db.get("SELECT * FROM requests WHERE action = ? AND target_id = ? AND state = 'pending'", action, String(targetId)));
export const listPending = (db) => db.all("SELECT * FROM requests WHERE state = 'pending' ORDER BY created_at DESC LIMIT 1000").map(reqRow);
/** 승인돼 실행을 보냈고 결과를 아직 모르는 것. '모름' 으로 적은 것도 since 뒤에 정해졌으면 다시 본다 — 늦은 보고가 오면 결과가 된다. */
export const listRunning = (db, since = 0) => db.all("SELECT * FROM requests WHERE state = 'approved' AND (unknown = 0 OR decided_at > ?) ORDER BY decided_at LIMIT 1000", since).map(reqRow);
export function savePrecheck(db, id, precheck, now = Date.now()) { db.run("UPDATE requests SET precheck = ?, precheck_at = ?, changed = 1 WHERE id = ? AND state = 'pending'", JSON.stringify(precheck), now, id); }
/** 대기 → 승인 · 거절. 먼저 한 쪽만 이긴다(true = 내가 정했다). */
export function decide(db, id, state, by, now = Date.now()) {
  return db.run("UPDATE requests SET state = ?, decided_at = ?, decided_by = ?, finished_at = ? WHERE id = ? AND state = 'pending' AND expires_at > ?",
    state, now, by, state === 'rejected' ? now : null, id, now).changes === 1;
}
export function setRef(db, id, ref) { db.run('UPDATE requests SET ref = ? WHERE id = ?', JSON.stringify(ref), id); }
/** 끝(done · failed). 결과를 모르면 markUnknown — 실패라고 적지 않는다. */
export function finishRequest(db, id, state, detail, now = Date.now()) { db.run("UPDATE requests SET state = ?, detail = ?, finished_at = ?, unknown = 0 WHERE id = ? AND state = 'approved'", state, String(detail || '').slice(0, 300), now, id); }
export function markUnknown(db, id, detail) { db.run("UPDATE requests SET unknown = 1, detail = ? WHERE id = ? AND state = 'approved'", String(detail || '').slice(0, 300), id); }

/* ── 쓰기 기록 ─────────────────────────────────────────────────────────────── */

/** outcome: 'run'(실행) | 'accepted'(접수) | 'dry'(사전 점검만) | 'replayed'(첫 결과를 다시 줌) | 'denied'(문에서 막힘) | 'failed' */
export function addLog(db, l) {
  return db.run('INSERT INTO log (at, key_id, key_name, fp, ip, action, vcenter_id, target, status, outcome, code, req_id, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    l.at, l.keyId || '', l.keyName || '', l.fp || '', l.ip || '', l.action || '', l.vcenterId || '', String(l.target || '').slice(0, 300), l.status, l.outcome, l.code || '', l.reqId || '', String(l.note || '').slice(0, 200)).lastInsertRowid;
}
/*
 * 분당 상한 초과(429)는 **상한이 없는 유일한 거절**이라 줄마다 적지 않는다 — 키마다 1분에 한 줄, 그 1분의 나머지는 세어 그 줄의 n 에 더한다.
 *   더하기는 기록을 읽을 때와 1분 틱에 한다(요청마다 쓰지 않는다). 재시작하면 마지막 1분의 센 수는 잃는다.
 */
const _rate = new Map();   // keyId → { id, until, more }
export function logRateDenied(db, line, now = Date.now()) {
  const c = _rate.get(line.keyId);
  if (c && now < c.until) { c.more += 1; return; }
  flushRateDenied(db, now);
  _rate.set(line.keyId, { id: addLog(db, line), until: now + 60_000, more: 0 });
}
export function flushRateDenied(db, now = Date.now()) {
  for (const [k, c] of _rate) {
    if (c.more) { db.run('UPDATE log SET n = n + ? WHERE id = ?', c.more, c.id); c.more = 0; }
    if (now >= c.until) _rate.delete(k);
  }
}
export function _resetRateDeniedForTest() { _rate.clear(); }
/** 최근 기록 + 그 요청의 지금 상태. vcenters(Set)를 주면 그 범위의 줄만(대상 없는 줄은 전 법인 것이라 뺀다). */
export function listLog(db, { limit = 200, vcenters = null } = {}) {
  flushRateDenied(db);
  if (vcenters) {   // vCenter 마다 색인(vcenter_id, at)의 끝에서 limit 줄만 — IN (…) + 정렬은 드문 vCenter 일 때 기록 전체를 훑는다(100만 줄 실측 0.2초 동기)
    const out = [];
    for (const vc of vcenters) for (const r of listLogRows(db, limit, String(vc))) out.push(r);
    return out.sort((a, b) => b.at - a.at || b.id - a.id).slice(0, limit);
  }
  return listLogRows(db, limit);
}
function listLogRows(db, limit, vc = null) {
  const where = vc == null ? '' : 'WHERE l.vcenter_id = ?';
  return db.all(`SELECT l.*, r.state AS req_state, r.decided_at, r.decided_by, r.finished_at, r.detail AS req_detail, r.unknown AS req_unknown
                 FROM log l LEFT JOIN requests r ON r.id = l.req_id ${where} ORDER BY l.at DESC, l.id DESC LIMIT ?`, ...(vc == null ? [] : [vc]), limit);
}
/** 오늘 숫자 — 실행(바로 · 승인 뒤)과 문에서 막힌 것(사유별). */
export function todayCounts(db, since, { vcenters = null } = {}) {
  const ids = vcenters ? JSON.stringify([...vcenters]) : null;
  const inVc = (col) => (ids ? ` AND ${col} IN (SELECT value FROM json_each(?))` : '');
  const a = ids ? [ids] : [];
  const now = db.get(`SELECT COUNT(*) AS n FROM log WHERE at >= ? AND outcome = 'run'${inVc('vcenter_id')}`, since, ...a).n;
  const approved = db.get(`SELECT COUNT(*) AS n FROM requests WHERE created_at >= ? AND decided_at >= ? AND ref IS NOT NULL${inVc('vcenter_id')}`, since - 2 * DAY, since, ...a).n;
  const denied = db.all(`SELECT code, SUM(n) AS n FROM log WHERE at >= ? AND outcome = 'denied'${inVc('vcenter_id')} GROUP BY code ORDER BY n DESC`, since, ...a).map((r) => ({ code: r.code, n: r.n }));
  return { now, approved, denied };
}

/** 기한이 지난 줄 정리(1시간 틱). 승인 요청은 쓰기 기록과 같이 90일 남긴다(기록의 결과 칸이 이 표를 본다). */
export async function pruneActionDb(now = Date.now()) {
  const db = await actionDb();
  const del = (t, col, before) => chunkedDelete(db.conn.prepare(`DELETE FROM ${t} WHERE rowid IN (SELECT rowid FROM ${t} WHERE ${col} < ? LIMIT ?)`), [before], { targetMs: 20 });
  await del('idem', 'at', now - IDEM_TTL_MS);
  await del('log', 'at', now - LOG_KEEP_MS);
  await del('requests', 'created_at', now - LOG_KEEP_MS);
}

/**
 * pwrotate/db.js — 관리자 비밀번호 일괄 변경의 저장소(`<dbDir|configDir>/pwrotate.db`, node:sqlite).
 *
 * ⚠ 이 DB 는 **없으면 기능을 쓰지 않는다** — 다른 이력 DB 처럼 메모리로 대신하지 않는다(원장을 메모리에만 두면
 *   변경한 값을 잃는다). 열지 못하면 `PwDbUnavailable` 을 던지고 라우트가 503 으로 답한다.
 * ⚠ 비밀 값 열(ledger.cur/prev/plan · op_cands.sealed · ledger_hist.value · ad_links.password)에는 **암호문만** 들어간다 —
 *   쓰는 쪽(ledger.js · ops.js · ad.js)이 `vault.assertSealed` 를 지난 값만 넘긴다. 이 파일은 `SECRET_FILES` 에 등록하지 않는다
 *   (저장 방식 '평문' 전환이 원장을 풀어 쓰지 않게 — 설계 §4-2 E3).
 * 성능 규약(docs/rules/perf-db.md): WAL · 대량 쓰기는 `tx()` 한 트랜잭션 · 진행 중인 open 공유 · 집계 함수는 한 문장에 하나.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { openSqlite, withOpenCleanup, createLockRetry } from '../util/sqliteOpen.js';

export class PwDbUnavailable extends Error {
  constructor(reason) { super(`비밀번호 변경 저장소를 열 수 없습니다 — ${reason}`); this.code = 'PWROTATE_DB_UNAVAILABLE'; this.status = 503; }
}

const FILE = () => path.join(config.dbDir || config.configDir, 'pwrotate.db');
export const pwDbFile = FILE;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
  CREATE TABLE IF NOT EXISTS ops (
    id TEXT PRIMARY KEY, campaign TEXT NOT NULL, kind TEXT NOT NULL, scope TEXT NOT NULL, title TEXT,
    status TEXT NOT NULL, phase TEXT NOT NULL, wave INTEGER NOT NULL DEFAULT -1, cfg TEXT NOT NULL,
    created_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, finished_at INTEGER,
    digest TEXT, approvals TEXT, note TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_ops_created ON ops (created_at);
  CREATE TABLE IF NOT EXISTS op_cands (
    op_id TEXT NOT NULL, idx INTEGER NOT NULL, account TEXT, fp TEXT NOT NULL, sealed TEXT NOT NULL, PRIMARY KEY (op_id, idx)
  );
  CREATE TABLE IF NOT EXISTS op_targets (
    op_id TEXT NOT NULL, key TEXT NOT NULL, seq INTEGER NOT NULL, corp TEXT NOT NULL, exec TEXT NOT NULL, kind TEXT NOT NULL, channel TEXT NOT NULL,
    name TEXT, ip TEXT, ref TEXT, ad TEXT, wave INTEGER NOT NULL DEFAULT -1, pilot INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL, reason TEXT, detail TEXT, login_account TEXT, escalation TEXT, accounts TEXT, combo TEXT,
    pre_state TEXT, pre_reason TEXT, pre_at INTEGER,
    started_at INTEGER, sent_at INTEGER, done_at INTEGER, ms INTEGER, hint TEXT, reason_prev TEXT, edge_unsaved TEXT,
    PRIMARY KEY (op_id, key)
  );
  CREATE INDEX IF NOT EXISTS idx_opt_corp ON op_targets (op_id, corp, wave, state);
  CREATE INDEX IF NOT EXISTS idx_opt_key ON op_targets (key);
  CREATE INDEX IF NOT EXISTS idx_opt_done ON op_targets (op_id, wave, done_at);
  CREATE TABLE IF NOT EXISTS ledger (
    key TEXT NOT NULL, account TEXT NOT NULL, name TEXT, ip TEXT, corp TEXT, kind TEXT,
    cur TEXT, prev TEXT, plan TEXT, plan_op TEXT, phase TEXT NOT NULL, campaign TEXT,
    changed_at INTEGER, verified_at INTEGER, updated_at INTEGER NOT NULL, seen TEXT, past TEXT, how TEXT, addr TEXT,
    PRIMARY KEY (key, account)
  );
  CREATE INDEX IF NOT EXISTS idx_ledger_corp ON ledger (corp);
  CREATE TABLE IF NOT EXISTS ledger_stale (
    key TEXT NOT NULL, account TEXT NOT NULL, ts INTEGER NOT NULL, op_id TEXT,
    PRIMARY KEY (key, account)
  );
  CREATE TABLE IF NOT EXISTS reverify_sent (
    key TEXT NOT NULL, account TEXT NOT NULL, fp TEXT NOT NULL, ts INTEGER NOT NULL, op_id TEXT,
    PRIMARY KEY (key, account, fp)
  );
  CREATE TABLE IF NOT EXISTS ledger_hist (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, key TEXT NOT NULL, account TEXT NOT NULL,
    op_id TEXT, event TEXT NOT NULL, value TEXT, by TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_hist_key ON ledger_hist (key, account, ts);
  CREATE INDEX IF NOT EXISTS idx_hist_ts ON ledger_hist (ts);
  CREATE INDEX IF NOT EXISTS idx_hist_op ON ledger_hist (op_id, key);
  CREATE TABLE IF NOT EXISTS attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, key TEXT NOT NULL, account TEXT NOT NULL, fp TEXT NOT NULL, result TEXT NOT NULL, op_id TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_att_key ON attempts (key, ts);
  CREATE INDEX IF NOT EXISTS idx_att_ts ON attempts (ts);
  CREATE TABLE IF NOT EXISTS survey (
    key TEXT PRIMARY KEY, ts INTEGER NOT NULL, corp TEXT, kind TEXT, name TEXT, ip TEXT, family TEXT,
    login TEXT, account TEXT, escalation TEXT, cls TEXT, is_local INTEGER, is_dc INTEGER, is_admin INTEGER,
    builtin_admin TEXT, accounts TEXT, reason TEXT, op_id TEXT, combo TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_survey_corp ON survey (corp);
  CREATE TABLE IF NOT EXISTS locks (key TEXT PRIMARY KEY, op_id TEXT NOT NULL, until INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS extra_targets (
    id TEXT PRIMARY KEY, corp TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL, port INTEGER, agent TEXT, note TEXT, created_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS seen_base (kind TEXT NOT NULL, src TEXT NOT NULL, corp TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, src, corp));
  CREATE TABLE IF NOT EXISTS seen_targets (key TEXT PRIMARY KEY, kind TEXT NOT NULL, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, late INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS marks (key TEXT PRIMARY KEY, kind TEXT, laps INTEGER, note TEXT, by TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS ad_links (
    corp TEXT PRIMARY KEY, cfg TEXT NOT NULL, password TEXT, updated_at INTEGER, last_at INTEGER, last_ok INTEGER, last_reason TEXT, complete INTEGER, count INTEGER
  );
  CREATE TABLE IF NOT EXISTS ad_computers (
    corp TEXT NOT NULL, name TEXT NOT NULL, dns TEXT, os TEXT, last_logon INTEGER, disabled INTEGER, dc INTEGER, laps INTEGER, PRIMARY KEY (corp, name)
  );
`;

/**
 * 나중에 더한 칸(이미 만들어진 DB 에는 `CREATE TABLE IF NOT EXISTS` 가 칸을 더해 주지 않는다) — 없을 때만 더한다. 옛 판은 이 칸들을 모르고도 그대로 돈다(이름 붙인 INSERT · SELECT *).
 *  · op_targets.hint        — 대상 행의 표지(v3.118: 'twin' = '같은 서버의 다른 통로에서 이미 변경됨' 메모가 붙은 불일치 · 화면 배지와 차단기 중립이 이 칸만 본다)
 *  · op_targets.reason_prev — 사유를 잠깐 덮을 때(검증의 `via-rejected`) 덮기 전 사유(풀리면 되돌린다)
 *  · ledger.seen             — `<회차>|<지문들>`: 원장에 확정하는 순간 포탈의 저장 계정에 있던 값의 지문(‘?’ = 못 읽음). 앞에 ‘=’ 가 있거나 지문이 비면 포탈에 적은 것을 확인함 · NULL 이나 다른 회차의 것이면 모름(ledger.js seenFor)
 *  · ledger.past             — 이 계정이 지나온 값들의 지문(새것부터 · 원장의 이전 값은 한 세대뿐이라 두 회차 전의 백업을 되돌린 것을 몰랐다 — ledger.js pastFps)
 *  · ledger.how              — `<변경 시각>|<방식>`: 지금 값을 어떤 방식으로 만들었는가(정책 준수 현황 — policyView.js). 변경 시각이 다르면 믿지 않고 이력에서 다시 찾는다
 *  · ledger.addr             — `<변경 시각>|<주소>`: 지금 값을 넣은 곳(정책 준수 현황 — 등록 주소가 그 뒤 다른 서버로 바뀌었는지). `ledger.ip` 는 새 회차의 예정이 덮어 쓰므로 여기에 쓰지 못한다. 변경 시각이 다르면 믿지 않고 이력의 회차에서 다시 찾는다
 *  · seen_targets.addr · addr_at · addr_ok — 마지막으로 본 주소 · 그 주소로 **바뀐** 때(처음 본 주소면 NULL) · 그 주소로 있는 것을 마지막으로 본 때(하루 한 번). 꺼진 VM 의 주소와, 등록 항목의 주소를 그 뒤에 고쳤는지를 안다(정책 준수 현황)
 *  · op_targets.edge_unsaved — 법인 엣지가 자기 등록부에 적지 못한 계정(JSON — 계정 → 까닭 코드 · 값 없음) · '' = 엣지가 모두 적었다고 답함 · NULL = 모름(이 칸을 모르는 엣지 · 옛 회차)
 */
const ADDED_COLUMNS = Object.freeze([['op_targets', 'hint', 'TEXT'], ['op_targets', 'reason_prev', 'TEXT'], ['op_targets', 'edge_unsaved', 'TEXT'], ['ledger', 'seen', 'TEXT'], ['ledger', 'past', 'TEXT'], ['ledger', 'how', 'TEXT'], ['ledger', 'addr', 'TEXT'], ['seen_targets', 'addr', 'TEXT'], ['seen_targets', 'addr_at', 'INTEGER'], ['seen_targets', 'addr_ok', 'INTEGER']]);
function addColumns(conn) {
  const have = new Map();
  for (const [table, col, type] of ADDED_COLUMNS) {
    if (!have.has(table)) have.set(table, new Set(conn.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name)));
    if (!have.get(table).has(col)) conn.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  }
}

let _db = null;
let _opening = null;   // 진행 중인 open 공유(arch2580 — 같은 파일에 핸들이 둘 생기지 않게)
const _lock = createLockRetry(30_000);

function wrap(conn) {
  const cache = new Map();
  const q = (sql) => { let s = cache.get(sql); if (!s) { s = conn.prepare(sql); cache.set(sql, s); } return s; };
  let depth = 0;
  return {
    conn,
    run: (sql, ...a) => q(sql).run(...a),
    get: (sql, ...a) => q(sql).get(...a),
    all: (sql, ...a) => q(sql).all(...a),
    /** 한 트랜잭션으로 묶는다(중첩 호출은 바깥 트랜잭션에 합친다). 던지면 전부 되돌린다. */
    tx(fn) {
      if (depth > 0) return fn();
      conn.exec('BEGIN IMMEDIATE'); depth = 1;
      try { const r = fn(); conn.exec('COMMIT'); return r; }
      catch (e) { try { conn.exec('ROLLBACK'); } catch { /* 이미 되돌려짐 */ } throw e; }
      finally { depth = 0; }
    },
  };
}

async function openInner() {
  if (_db) return _db;
  if (_lock.blocked()) throw new PwDbUnavailable(_lock.note() || 'DB 파일이 잠겨 있습니다');
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); }
  catch (e) { throw new PwDbUnavailable(`이 Node 에 SQLite 모듈이 없습니다(${String(e.message).slice(0, 80)})`); }
  try {
    return await withOpenCleanup(async () => {
      const conn = openSqlite(new DatabaseSync(FILE()));   // 0600 + busy_timeout + WAL
      try { fs.chmodSync(FILE(), 0o600); } catch { /* best effort */ }
      conn.exec(SCHEMA);
      addColumns(conn);
      _db = wrap(conn);
      _lock.ok();
      return _db;
    });
  } catch (e) {
    if (_lock.onFail(e)) throw new PwDbUnavailable('DB 파일이 잠겨 있습니다(30초 뒤 다시 엽니다)');
    throw new PwDbUnavailable(String(e.message || e).slice(0, 160));
  }
}

/** DB 핸들. 열지 못하면 PwDbUnavailable 을 던진다. */
export async function pwDb() {
  if (_db) return _db;
  if (_opening) return _opening;
  _opening = openInner().finally(() => { _opening = null; });
  return _opening;
}

export const jparse = (s, d = null) => { if (s == null || s === '') return d; try { return JSON.parse(s); } catch { return d; } };

export const opError = (status, reason, extra = {}) => Object.assign(new Error(reason), { status, expose: true, ...extra });
/** 회차 한 줄(설정 · 승인은 풀어서). ops.js 가 아니라 여기 둔다 — 저장 계정 갱신(credsync.js)도 읽는데, ops.js 는 화면 판정(unsaved.js)을 거쳐 credsync.js 로 되돌아온다. */
export async function opRow(id) {
  const db = await pwDb();
  const r = db.get('SELECT * FROM ops WHERE id = ?', String(id || ''));
  if (!r) throw opError(404, '없는 회차입니다');
  return { ...r, cfg: jparse(r.cfg, {}), approvals: jparse(r.approvals, null) };
}

/** 테스트 전용 — 핸들을 닫고 잊는다. */
export function _closePwDbForTest() { try { _db?.conn.close(); } catch { /* */ } _db = null; _opening = null; _lock.ok(); }

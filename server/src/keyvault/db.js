/**
 * keyvault/db.js — 키볼트의 저장소(`<dbDir|configDir>/keyvault.db`, node:sqlite). 설계 docs/design/key-vault/README.md §4 · D2.
 *
 * ⚠ 비밀 값 열(own_cred.sealed · kv_acct.sealed)에는 **암호문만** 들어간다 — 쓰는 쪽(own.js · accounts.js)이 `pwrotate/vault.js` 의 sealAlways → assertSealed 를 지난 값만 넘긴다.
 *   이 파일은 `SECRET_FILES` 에 등록하지 않는다(‘암호화 → 평문’ 전환이 풀어 쓰지 않게 — pwrotate.db 와 같은 규칙).
 * 왜 동기로 여는가: 값을 받아 가는 등록부(bmstor/registry.js)의 읽기 · 쓰기가 동기다(선례 inventory/osDb.js — createRequire 로 node:sqlite 를 읽는다).
 *   푼 값은 메모리에 두므로(own.js) 수집마다 디스크를 보지 않는다 — 여는 것은 기동 뒤 첫 사용 때 한 번이다.
 * 열지 못한 이유를 셋으로 가른다(부르는 쪽이 다르게 다룬다):
 *   · 'absent'     — 파일이 없다(또는 0바이트 — 만들다 만 것). 아직 옮긴 적이 없다.
 *   · 'unreadable' — 파일은 있는데 열지 못한다(잠금 · 손상 · 입출력 오류 · SQLite 없음). **없는 것으로 보지 않는다** — 붙지 않는다(설계 §4 ‘바꾸지 않는 규칙’).
 *   · 잠금 · 디스크 오류는 래치하지 않고 잠시 뒤 다시 연다. 그 밖(손상)도 1분에 한 번 다시 본다(사람이 파일을 되돌리면 재시작 없이 풀린다).
 * 열어 둔 손잡이는 **그 이름의 파일이 연 때의 그 파일일 때만** 쓴다 — 사람이 손상된 파일을 옮겨도 열린 손잡이는 옮겨진 파일을 계속 읽고 쓴다(재현: 안내대로 옮겨도
 *   재시작 전까지 풀리지 않았다). 파일이 바뀌면 다시 열고 번호(`gen`)를 올린다 — 쓰는 쪽(own.js)이 그 번호로 ‘전부 다시 써야 하는가’ 를 안다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { config } from '../config.js';
import { openSqlite, createLockRetry } from '../util/sqliteOpen.js';
import { inRetryWindow } from '../util/jsonFileRead.js';

export const FILE = () => path.join(config.dbDir || config.configDir, 'keyvault.db');
/** 변경 이력(값 없음) 상한 — 넘으면 오래된 것부터 지운다. */
export const HIST_MAX = 20_000;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
  CREATE TABLE IF NOT EXISTS own_cred (
    target TEXT PRIMARY KEY,
    sealed TEXT NOT NULL,
    src TEXT NOT NULL,
    moved_at INTEGER,
    changed_at INTEGER,
    updated_at INTEGER NOT NULL,
    addr TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS hist (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, target TEXT NOT NULL, event TEXT NOT NULL, by TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_kv_hist_target ON hist (target, ts);
  CREATE TABLE IF NOT EXISTS kv_kind (
    key TEXT PRIMARY KEY, name TEXT NOT NULL, base TEXT NOT NULL, auths TEXT NOT NULL, features TEXT, note TEXT NOT NULL DEFAULT '',
    ord INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS kv_pref (key TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', ord INTEGER, hidden INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS kv_acct (
    id TEXT PRIMARY KEY, corp TEXT NOT NULL, kind TEXT NOT NULL, sealed TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    pw_set_at INTEGER, verified_at INTEGER, verified_on TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT '', stop TEXT,
    UNIQUE (corp, kind)
  );
  CREATE TABLE IF NOT EXISTS kv_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, target TEXT NOT NULL, event TEXT NOT NULL, by TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_kv_log_ts ON kv_log (ts);
  CREATE TABLE IF NOT EXISTS kv_meta (
    place TEXT PRIMARY KEY, expires INTEGER, note TEXT NOT NULL DEFAULT '', sig TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS kv_hold (
    id TEXT PRIMARY KEY, place TEXT NOT NULL UNIQUE, info TEXT NOT NULL, sealed TEXT NOT NULL, import_id TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '', until INTEGER NOT NULL, tried_at INTEGER, tried_on TEXT NOT NULL DEFAULT '', why TEXT NOT NULL DEFAULT '', rejected INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS kv_import (
    id TEXT PRIMARY KEY, ts INTEGER NOT NULL, by TEXT NOT NULL DEFAULT '', file TEXT NOT NULL DEFAULT '', total INTEGER NOT NULL, kinds TEXT NOT NULL, counts TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_kv_import_ts ON kv_import (ts);
`;

const TABLES = Object.freeze([...SCHEMA.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1])); const CORE = Object.freeze(['meta', 'own_cred', 'hist']);   // CORE — 3.123 부터 있던 표
const RETRY_MS = 60_000;
const BUSY_MS = 3000;   // 잠금을 기다리는 시한(동기) — 쓰기 한 번의 최악
const lockRetry = createLockRetry();
let _db = null; let _failAt = 0; let _fail = null;
let _ident = ''; let _gen = 0;   // 연 파일의 신원(장치 · inode) · 연 횟수
let _sqlite;
function sqliteMod() {
  if (_sqlite !== undefined) return _sqlite;
  try { _sqlite = createRequire(import.meta.url)('node:sqlite'); } catch { _sqlite = null; }
  return _sqlite;
}

const identOf = (st) => `${st.dev}:${st.ino}`;
/** 열어 둔 파일이 아직 그 이름에 있는가 — 확인하지 못하면(권한 · 입출력) 그대로 본다(열린 손잡이는 살아 있다). */
function sameFile() { try { return identOf(fs.statSync(FILE())) === _ident; } catch (e) { return e?.code !== 'ENOENT'; } }
/** 지금 열려 있는 저장소의 번호(닫혔거나 파일이 바뀌었으면 0) — 쓰는 쪽이 ‘내가 맞춰 둔 그 파일인가’ 를 묻는다. 여는 일은 하지 않는다. */
export const vaultGen = () => (_db && sameFile() ? _gen : 0);
/** 손잡이를 놓는다 — 손상을 봤을 때(own.js) · 파일이 바뀌었을 때. 다음에 부르면 다시 연다. */
export function dropVaultDb() { try { _db?.conn.close(); } catch { /* 이미 닫힘 */ } _db = null; _ident = ''; }
/** SQLite 가 ‘파일이 깨졌다’ 고 말한 오류인가(SQLITE_CORRUPT 11 · SQLITE_NOTADB 26 — 확장 코드는 아래 8비트). */
export const isCorruptError = (e) => typeof e?.errcode === 'number' && [11, 26].includes(e.errcode & 0xff);
/** 읽을 수만 있는 파일인가(SQLITE_READONLY 8) — 소유자 · 권한이 바뀐 파일은 **열리고 읽힌다**. 연 손잡이는 고친 뒤에도 읽기 전용이라 놓아야 한다. */
export const isReadonlyError = (e) => typeof e?.errcode === 'number' && (e.errcode & 0xff) === 8;

/** 파일이 있는가 — 'absent' 는 ENOENT(또는 0바이트)일 때만. 확인하지 못한 것은 'present'(닫힌 쪽 — 134회차 규칙). */
export function dbFileState() {
  try { return fs.statSync(FILE()).size > 0 ? 'present' : 'absent'; } catch (e) { return e?.code === 'ENOENT' ? 'absent' : 'present'; }
}

function wrap(conn) {
  const cache = new Map();
  const q = (sql) => { let s = cache.get(sql); if (!s) { s = conn.prepare(sql); cache.set(sql, s); } return s; };
  let depth = 0;
  const lacks = (sql) => db.lacks.size > 0 && [...db.lacks].some((name) => new RegExp(`\\b${name}\\b`).test(sql));   // 아직 만들지 못한 표를 읽는다 — 빈 표와 같다(이 판이 처음 여는 앞 판의 파일)
  const db = {
    conn, lacks: new Set(), histBy: false, late: false,   // look 이 채운다
    /** 쓴 것을 본체 파일로 내린다(기다리지 않는다 · 실패해도 -wal 에 있다). WAL 은 본체가 4KB · 표 0개인 채 내용이 전부 -wal 에 남을 수 있어, 본체만 옮기거나 복사하면 다 잃는다(재현). */
    checkpoint() { try { conn.exec('PRAGMA busy_timeout=0;'); conn.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* 다음 쓰기 · 닫을 때 */ } finally { conn.exec(`PRAGMA busy_timeout=${BUSY_MS};`); } },
    run: (sql, ...a) => q(sql).run(...a),
    get: (sql, ...a) => (lacks(sql) ? undefined : q(sql).get(...a)),
    all: (sql, ...a) => (lacks(sql) ? [] : q(sql).all(...a)),
    /** 한 트랜잭션(중첩은 바깥에 합친다). 던지면 전부 되돌린다. wait:false 면 잠겨 있을 때 기다리지 않고 곧바로 던진다. */
    tx(fn, { wait = true } = {}) {
      if (depth > 0) return fn();
      if (!wait) conn.exec('PRAGMA busy_timeout=0;');   // 끝까지(COMMIT 포함) — WAL 을 못 쓰는 폴더에서는 BEGIN 이 되고 COMMIT 이 막힌다
      try {
        conn.exec('BEGIN IMMEDIATE'); depth = 1; const late = db.late;
        try { if (late) fit(db); const r = fn(); conn.exec('COMMIT'); return r; }
        catch (e) { try { conn.exec('ROLLBACK'); } catch { /* 이미 되돌려짐 */ } if (late) { try { look(db); } catch { /* 손잡이가 못 쓰게 됐다 — 앞의 오류를 말한다 */ } } throw e; }   // 되돌리면 방금 만든 표 · 칸도 사라진다
      } finally { depth = 0; if (!wait) conn.exec(`PRAGMA busy_timeout=${BUSY_MS};`); }
    },
  };
  return db;
}

const UNDO = new Error('probe');
/**
 * 지금 쓰이는가 — **실제로 한 줄 써 본다**(못 쓰면 SQLite 오류를 던진다). 빈 트랜잭션은 읽기 전용 파일에서도 성공한다(실측 — BEGIN IMMEDIATE · COMMIT 은 되고 INSERT 에서야 거절).
 *   keep 이 아니면 되돌린다. 디스크 가득은 COMMIT 에서야 드러나므로, 방금 못 쓴 저장소를 다시 볼 때는 keep 으로 끝까지 써 본다.
 */
export function probeWrite(db, { wait = false, keep = false } = {}) {
  try { db.tx(() => { db.run("INSERT OR REPLACE INTO meta (k, v) VALUES ('probe', ?)", String(Date.now())); if (!keep) throw UNDO; }, { wait }); } catch (e) { if (e !== UNDO) throw e; }
}

/**
 * DB 핸들. `create:false` 면 없는 파일을 만들지 않는다. quiet = 콘솔 경고 없이(평문 포탈은 접속에 이 저장소를 쓰지 않아 ‘접속하지 않습니다’ 가 거짓이 된다).
 * @returns {{ok:true, db:object, gen:number} | {ok:false, state:'absent'|'unreadable', code:string, reason:string}}  reason 은 화면에 실어도 되는 고정 문구(원문 없음)
 */
export function openVaultDb({ create = false, now = Date.now(), quiet = false } = {}) {
  if (_db) { if (sameFile()) return { ok: true, db: _db, gen: _gen }; dropVaultDb(); }
  const st = dbFileState();
  if (st === 'absent' && !create) return { ok: false, state: 'absent', code: 'absent', reason: '키볼트 저장소가 아직 없습니다.' };
  const state = st === 'absent' ? 'absent' : 'unreadable';
  if (lockRetry.blocked(now)) return { ok: false, state, code: 'locked', reason: '키볼트 저장소(keyvault.db)가 잠겨 있습니다 — 잠시 뒤 다시 엽니다.' };
  if (_fail && _fail.state === state && inRetryWindow(now, _failAt + RETRY_MS, RETRY_MS)) return _fail;
  const done = (code, reason) => { _fail = { ok: false, state, code, reason }; _failAt = now; return _fail; };
  const mod = sqliteMod();
  if (!mod?.DatabaseSync) return done('no-sqlite', '이 Node 에 SQLite 모듈이 없어 키볼트 저장소를 쓸 수 없습니다.');
  let conn = null;
  try {
    // 본체가 없는데(0바이트 포함) 남은 -wal 은 옮겨진 옛 파일의 것이다 — 새 파일이 그 내용을 되살리지 않게 비키되 **지우지 않는다**: 마지막 쓰기가 거기에만 있을 수 있다(본체만 옮긴 포탈에서 구분 · 구분 전체 계정이 영구 손실 — 재현)
    if (st === 'absent') setAsideSidecars(now);
    conn = openSqlite(new mod.DatabaseSync(FILE()), { busyMs: BUSY_MS });   // 0600(본체 · -wal · -shm) + busy_timeout + WAL
    try { fs.chmodSync(FILE(), 0o600); } catch { /* best effort — openSqlite 가 이미 했다 */ }
    const db = wrap(conn); look(db);
    if (CORE.some((name) => db.lacks.has(name))) { conn.exec(SCHEMA); look(db); }   // 새 파일
    if (db.late) { try { db.tx(() => {}, { wait: false }); } catch (e) { if (isCorruptError(e)) throw e; } }   // 앞 판의 파일 — 지금 못 맞추면 다음 쓰기가 맞춘다
    _ident = identOf(fs.statSync(FILE()));
    _db = db; _gen += 1;
    if (st === 'absent') _db.checkpoint();
    lockRetry.ok(); _fail = null; _failAt = 0;
    return { ok: true, db: _db, gen: _gen };
  } catch (e) {
    try { conn?.close(); } catch { /* 이미 닫힘 */ }
    _db = null; _ident = '';
    if (lockRetry.onFail(e, now)) return { ok: false, state, code: 'locked', reason: '키볼트 저장소(keyvault.db)가 잠겨 있습니다 — 잠시 뒤 다시 엽니다.' };
    // 만들다 실패했으면(디스크 가득 등) 반쪽 파일을 치운다 — 남기면 다음 기동이 ‘있는데 못 읽음’ 으로 보고 접속을 멈춘다. 우리가 이번에 만든 것만.
    if (st === 'absent') { try { fs.unlinkSync(FILE()); } catch { /* 없음 */ } dropSidecars(); }
    if (!quiet) console.warn(`[keyvault] 저장소를 열지 못했습니다(${String(e?.code || e?.errcode || 'error').slice(0, 32)}) — ${state === 'absent' ? '아직 만들지 못함(지금 저장소를 그대로 씁니다)' : '있는 파일을 읽지 못함(이 저장소의 계정으로는 접속하지 않습니다)'}`);
    if (st !== 'absent' && !isCorruptError(e) && denied()) return done('open-denied', '키볼트 저장소(keyvault.db)를 열 권한이 없습니다 — 파일(-wal · -shm 포함)의 소유자 · 권한을 포탈을 돌리는 계정의 것으로 고치세요. 고치면 1분 안에 재시작 없이 이어집니다. 파일을 옮기거나 지우지 마세요.');
    return done('open-failed', st === 'absent' ? '키볼트 저장소를 만들지 못했습니다(디스크 여유 · 폴더 권한을 확인하세요).' : '키볼트 저장소(keyvault.db)를 읽지 못했습니다(손상 · 권한 · 디스크 오류).');
  }
}

/**
 * 앞 판이 만든 파일 — 이 판이 쓰는 표(3.130 까지는 CORE 셋뿐)와 hist 의 ‘누가’ 칸이 없다. 무엇이 없는지는 **읽어서** 알고(look), 만드는 것(fit)은 쓰기 트랜잭션 안에서만 한다:
 * 여는 순간 다른 프로그램이 잠갔으면 기다리지 않고 없는 채로 연다(late) — 없는 표는 빈 표로 읽고, 다음 쓰기가 잠금을 얻은 뒤 먼저 맞춘다. 열 때 표를 만들었더니 이벤트 루프가 3초 멈춘 뒤 저장소를 못 연 것이 되어, 업그레이드한 포탈이 1분 동안 전용 비밀번호로 붙지 못했다(재현).
 * 잠금이 아닌 까닭으로 못 맞추면(읽기 전용 · 디스크) 그것만 되돌리고 없는 채로 쓴다 — 이력의 이름 하나 때문에 저장을 거절하지 않는다. 앞 판은 더한 표와 칸을 모르고 그대로 쓴다.
 */
function look(db) {
  const has = new Set(db.conn.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name)); db.lacks = new Set(TABLES.filter((name) => !has.has(name)));
  db.histBy = has.has('hist') && db.conn.prepare('PRAGMA table_info(hist)').all().some((c) => c.name === 'by'); db.late = db.lacks.size > 0 || !db.histBy;
}
function fit(db) {
  const { conn } = db; conn.exec('SAVEPOINT fit');
  try { conn.exec(SCHEMA); if (!db.histBy) conn.exec("ALTER TABLE hist ADD COLUMN by TEXT NOT NULL DEFAULT ''"); } catch (e) { if (isCorruptError(e)) throw e; conn.exec('ROLLBACK TO fit'); }
  conn.exec('RELEASE fit'); look(db);
}

/** 열 권한이 없는가 — 파일을 fs 로 열지 않는다(여닫기만 해도 이 프로세스의 SQLite 잠금이 풀린다). */
function denied() { return [FILE(), `${FILE()}-wal`, `${FILE()}-shm`].some((f) => { try { fs.accessSync(f, fs.constants.R_OK | fs.constants.W_OK); return false; } catch (e) { return e?.code === 'EACCES' || e?.code === 'EPERM' || e?.code === 'EROFS'; } }); }
/** 주인 없는 -wal · -shm 을 옆으로(`keyvault.db-wal.orphan-<시각>`) — 옮겨 둔 본체와 이름을 되돌려 합치면 살아난다. 못 비키면 던진다(새 파일이 옛 내용을 되살리거나 지운다). */
function setAsideSidecars(now) {
  for (const x of ['-wal', '-shm']) {
    const f = `${FILE()}${x}`; let size = 0;
    try { size = fs.statSync(f).size; } catch (e) { if (e?.code === 'ENOENT') continue; throw e; }
    if (!size) { fs.unlinkSync(f); continue; }
    fs.renameSync(f, `${f}.orphan-${now}`);
    if (x === '-wal') console.warn(`[keyvault] 본체 없이 남은 ${path.basename(f)} 를 ${path.basename(f)}.orphan-${now} 로 옮겨 두었습니다 — 옮긴 keyvault.db 의 마지막 내용이 여기에 있을 수 있습니다`);
  }
}
function dropSidecars() { for (const f of [`${FILE()}-wal`, `${FILE()}-shm`]) { try { fs.unlinkSync(f); } catch { /* 없음 */ } } }

/** 닫고 처음 상태로 — 시험. */
export function _resetVaultDbForTest() {
  dropVaultDb(); _fail = null; _failAt = 0; lockRetry.ok();
}

/**
 * keyvault/db.js — 키볼트의 저장소(`<dbDir|configDir>/keyvault.db`, node:sqlite). 설계 docs/design/key-vault/README.md §4 · D2.
 *
 * ⚠ 비밀 값 열(own_cred.sealed)에는 **암호문만** 들어간다 — 쓰는 쪽(own.js)이 `pwrotate/vault.js` 의 sealAlways → assertSealed 를 지난 값만 넘긴다.
 *   이 파일은 `SECRET_FILES` 에 등록하지 않는다(‘암호화 → 평문’ 전환이 풀어 쓰지 않게 — pwrotate.db 와 같은 규칙).
 * 왜 동기로 여는가: 값을 받아 가는 등록부(bmstor/registry.js)의 읽기 · 쓰기가 동기다(선례 inventory/osDb.js — createRequire 로 node:sqlite 를 읽는다).
 *   푼 값은 메모리에 두므로(own.js) 수집마다 디스크를 보지 않는다 — 여는 것은 기동 뒤 첫 사용 때 한 번이다.
 * 열지 못한 이유를 셋으로 가른다(부르는 쪽이 다르게 다룬다):
 *   · 'absent'     — 파일이 없다(또는 0바이트 — 만들다 만 것). 아직 옮긴 적이 없다.
 *   · 'unreadable' — 파일은 있는데 열지 못한다(잠금 · 손상 · 입출력 오류 · SQLite 없음). **없는 것으로 보지 않는다** — 붙지 않는다(설계 §4 ‘바꾸지 않는 규칙’).
 *   · 잠금 · 디스크 오류는 래치하지 않고 잠시 뒤 다시 연다. 그 밖(손상)도 1분에 한 번 다시 본다(사람이 파일을 되돌리면 재시작 없이 풀린다).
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
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS hist (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, target TEXT NOT NULL, event TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_kv_hist_target ON hist (target, ts);
`;

const RETRY_MS = 60_000;
const lockRetry = createLockRetry();
let _db = null; let _failAt = 0; let _fail = null;
let _sqlite;
function sqliteMod() {
  if (_sqlite !== undefined) return _sqlite;
  try { _sqlite = createRequire(import.meta.url)('node:sqlite'); } catch { _sqlite = null; }
  return _sqlite;
}

/** 파일이 있는가 — 'absent' 는 ENOENT(또는 0바이트)일 때만. 확인하지 못한 것은 'present'(닫힌 쪽 — 134회차 규칙). */
export function dbFileState() {
  try { return fs.statSync(FILE()).size > 0 ? 'present' : 'absent'; } catch (e) { return e?.code === 'ENOENT' ? 'absent' : 'present'; }
}

function wrap(conn) {
  const cache = new Map();
  const q = (sql) => { let s = cache.get(sql); if (!s) { s = conn.prepare(sql); cache.set(sql, s); } return s; };
  let depth = 0;
  return {
    conn,
    run: (sql, ...a) => q(sql).run(...a),
    get: (sql, ...a) => q(sql).get(...a),
    all: (sql, ...a) => q(sql).all(...a),
    /** 한 트랜잭션(중첩은 바깥에 합친다). 던지면 전부 되돌린다. */
    tx(fn) {
      if (depth > 0) return fn();
      conn.exec('BEGIN IMMEDIATE'); depth = 1;
      try { const r = fn(); conn.exec('COMMIT'); return r; }
      catch (e) { try { conn.exec('ROLLBACK'); } catch { /* 이미 되돌려짐 */ } throw e; }
      finally { depth = 0; }
    },
  };
}

/**
 * DB 핸들. `create:false` 면 없는 파일을 만들지 않는다.
 * @returns {{ok:true, db:object} | {ok:false, state:'absent'|'unreadable', code:string, reason:string}}  reason 은 화면에 실어도 되는 고정 문구(원문 없음)
 */
export function openVaultDb({ create = false, now = Date.now() } = {}) {
  if (_db) return { ok: true, db: _db };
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
    conn = openSqlite(new mod.DatabaseSync(FILE()));   // 0600(본체 · -wal · -shm) + busy_timeout + WAL
    try { fs.chmodSync(FILE(), 0o600); } catch { /* best effort — openSqlite 가 이미 했다 */ }
    conn.exec(SCHEMA);
    _db = wrap(conn);
    lockRetry.ok(); _fail = null; _failAt = 0;
    return { ok: true, db: _db };
  } catch (e) {
    try { conn?.close(); } catch { /* 이미 닫힘 */ }
    _db = null;
    if (lockRetry.onFail(e, now)) return { ok: false, state, code: 'locked', reason: '키볼트 저장소(keyvault.db)가 잠겨 있습니다 — 잠시 뒤 다시 엽니다.' };
    // 만들다 실패했으면(디스크 가득 등) 반쪽 파일을 치운다 — 남기면 다음 기동이 ‘있는데 못 읽음’ 으로 보고 접속을 멈춘다. 우리가 이번에 만든 것만.
    if (st === 'absent') for (const f of [FILE(), `${FILE()}-wal`, `${FILE()}-shm`]) { try { fs.unlinkSync(f); } catch { /* 없음 */ } }
    console.warn(`[keyvault] 저장소를 열지 못했습니다(${String(e?.code || e?.errcode || 'error').slice(0, 32)}) — ${state === 'absent' ? '아직 만들지 못함(지금 저장소를 그대로 씁니다)' : '있는 파일을 읽지 못함(이 저장소의 계정으로는 접속하지 않습니다)'}`);
    return done('open-failed', st === 'absent' ? '키볼트 저장소를 만들지 못했습니다(디스크 여유 · 폴더 권한을 확인하세요).' : '키볼트 저장소(keyvault.db)를 읽지 못했습니다(손상 · 권한 · 디스크 오류).');
  }
}

/** 닫고 처음 상태로 — 시험 · 저장소 교체. */
export function _resetVaultDbForTest() {
  try { _db?.conn.close(); } catch { /* */ }
  _db = null; _fail = null; _failAt = 0; lockRetry.ok();
}

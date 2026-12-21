/**
 * test/_rawDb.js — 시험이 모듈과 **따로** 여는 SQLite 연결(원시 연결)의 공용 헬퍼(v3.87.3 릴리스 실행 실패 후속 · 시험 전용이라 릴리스 없음).
 *
 * 왜: 오래 사는 DB 파일(지표 · iDRAC · bm-usage · CVP · PDU · 링크 점검 · OS 인벤토리 …)은 v3.80 부터 `openSqlite(db, { walWorker: true })` 로 열리고,
 *   WAL 체크포인트 워커 스레드가 WAL 을 다시 시작하는 동안 **쓰기 잠금을 쥔다**(src/util/walCheckpointer.js 머리말 ⚠ v3.82 정정).
 *   시험이 `new DatabaseSync(p)` 로 따로 연 연결은 busy_timeout 이 0 이라 그 순간과 겹치면 기다리지 않고 곧바로 `database is locked` 로 던진다 —
 *   v3.87.3 릴리스 실행에서 stall2675 ⑦ 이 0.6ms 만에 실패했다(PR CI 에서는 통과 — 겹치는 순간에만 드러난다).
 *   또 늦춘 `BEGIN` 으로 **먼저 읽고 나중에 쓰는** 트랜잭션은 busy_timeout 이 있어도, 읽은 뒤 다른 연결의 커밋이 끼면 첫 쓰기가 SQLITE_BUSY(snapshot)로
 *   곧바로 던진다(busy_timeout 은 읽기 트랜잭션을 연 연결을 다시 시도시키지 않는다) — 그래서 쓰기 트랜잭션은 `BEGIN IMMEDIATE` 로 연다.
 *   두 성질은 rawDbBusySweep.test.js ① 이 실제 스레드로 재현해 고정한다.
 *
 * 규칙(rawDbBusySweep.test.js 가 시험 소스 전체를 훑어 지킨다):
 *   · 원시 연결로 쓰면(BEGIN IMMEDIATE · INSERT · UPDATE · DELETE · CREATE …) `openRawDb` 로 연다(busy_timeout 을 다른 무엇보다 먼저 건다).
 *   · 쓰기 트랜잭션은 `withWriteTxn(db, fn)` 또는 `BEGIN IMMEDIATE` — 늦춘 `BEGIN` 은 쓰지 않는다.
 *   · 잠금 자체를 시험하는 연결(일부러 기다리지 않게 하는 쪽 · 잠금을 쥐는 쪽)은 그대로 `new DatabaseSync` 로 열고, 스윕의 허용 목록에 사유를 적는다.
 */
// node:sqlite 는 **부를 때** 가져온다(process.getBuiltinModule — 동기). 정적 import 로 두면 'node:sqlite 가 없으면 건너뛴다' 는 시험(옛 22.x 를
//   플래그 없이 돌릴 때)이 건너뛰기 전에 파일 적재부터 실패한다 — 헬퍼를 쓰게 바꾼 시험의 의미가 달라지지 않게.
function sqliteCtor() {
  const mod = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('node:sqlite') : null;
  if (!mod?.DatabaseSync) throw new Error('openRawDb: node:sqlite 를 쓸 수 없습니다(Node 22.5+ · --experimental-sqlite)');
  return mod.DatabaseSync;
}

/** 원시 연결의 기본 대기(ms) — 워커의 WAL 다시 시작(fsync 한 번)은 보통 수 ms ~ 수백 ms 다. 모듈 쪽 기본(3초)보다 넉넉히. */
export const RAW_DB_TIMEOUT_MS = 5_000;

/**
 * 원시 연결을 연다 — busy_timeout 을 먼저 건다. 나머지 옵션은 DatabaseSync 생성자에 그대로 넘긴다(예: `{ readOnly: true }`).
 * @param {string} file DB 파일 경로
 * @param {{ timeoutMs?: number } & Record<string, unknown>} [opts]
 * @returns {import('node:sqlite').DatabaseSync}
 */
export function openRawDb(file, { timeoutMs = RAW_DB_TIMEOUT_MS, ...options } = {}) {
  const ms = Number(timeoutMs);
  // 0 · 음수면 이 헬퍼를 쓰는 의미가 없다 — 기다리지 않는 연결이 필요한 시험은 new DatabaseSync 로 열고 스윕 허용 목록에 사유를 적는다.
  if (!Number.isInteger(ms) || ms <= 0) throw new TypeError(`openRawDb: timeoutMs 는 양의 정수여야 합니다(받은 값 ${timeoutMs})`);
  const DatabaseSync = sqliteCtor();
  const db = new DatabaseSync(file, options);
  try {
    db.exec(`PRAGMA busy_timeout = ${ms}`);
  } catch (e) {
    try { db.close(); } catch { /* 이미 닫힘 */ }
    throw e;
  }
  return db;
}

/**
 * 쓰기 트랜잭션 — `BEGIN IMMEDIATE`(쓰기 잠금을 BEGIN 에서 잡아 busy_timeout 안에서 기다린다) … `COMMIT`.
 * fn 이 던지면 ROLLBACK 하고 다시 던진다. fn 은 **동기**여야 한다(Promise 를 돌려주면 되돌리고 TypeError — await 너머로 쓰기 잠금을 쥐지 않는다).
 * @template T
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {(db: import('node:sqlite').DatabaseSync) => T} fn
 * @returns {T}
 */
export function withWriteTxn(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  let out;
  try {
    out = fn(db);
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* SQLite 가 이미 되돌렸다 */ }
    throw e;
  }
  if (out && typeof out.then === 'function') {
    try { db.exec('ROLLBACK'); } catch { /* */ }
    throw new TypeError('withWriteTxn: fn 은 동기여야 합니다(Promise 를 돌려받아 되돌렸습니다)');
  }
  try {
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* 트랜잭션이 이미 끝났다 */ }
    throw e;
  }
  return out;
}

/**
 * periodic/db.js — 정기 점검 보고 보관 DB. 파일: `<dbDir>/periodic.db`(설계 §4.4).
 *
 *  · `pr_runs` — 회차 한 줄: 요약 열(주기 · 기간 · 종합 · 판정별 수 · 법인 수) + `matrix`(법인 × 항목 판정 부호 — 범위 계정 목록을 문서 없이 다시 센다)
 *    + `doc`(회차 문서 JSON — 항목 · 법인 행 · 근거). 회차 문서는 수십~수백 KB 라 목록은 doc 을 읽지 않는다.
 *  · `pr_deliveries` — 전달 기록(메일 · 채널 · 공지 · 이슈) — 실패는 재시도 시각(next_at)을 두고 틱이 다시 보낸다(생성과 분리).
 *  · 인덱스: 생성 시각 단독 · (주기, 생성 시각) — 정리는 주기별 보관 일수로(perf-db '시계열 prune 은 ts 인덱스 + 청크').
 * 규약: 회차 적재는 한 트랜잭션 · 파일 0600 · open 은 진행 중인 시도를 공유하고 잠금이면 래치하지 않는다(util/sqliteOpen.js) · 정리는 청크(util/chunkedPrune.js).
 * DB 를 못 열면 null 을 돌려준다(빈 목록과 구분 — 라우트가 503).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { openSqlite, createLockRetry } from '../util/sqliteOpen.js';
import { chunkedDelete, createPruneFlight } from '../util/chunkedPrune.js';
import { KINDS } from './rules.js';
import { fileMissing } from '../util/fileMissing.js';   // v3.76.0 데모 정리 — DB 가 없으면 만들지 않는다
import { corruptBackupPath } from '../util/atomicWrite.js';
import { inRetryWindow } from '../util/jsonFileRead.js';

const FILE = () => path.join(config.dbDir || config.configDir, 'periodic.db');
/**
 * v3.59 백업 적재(3절 — backupLedger.js · backupStore.js). 날은 포탈 시각의 dayIndex(util/dayKey.js) — 정리는 날 단독 인덱스 + 청크.
 *  · pr_bk_obs    끝난 실행 관측(백업 · VM · 끝난 시각이 키 — 같은 실행을 두 번 넣지 않는다 · kv = 1 이면 이 판의 원장 키(원래 id) — 없으면 3.86 까지의 다듬은 키) — RAW_KEEP_DAYS 보관
 *  · pr_bk_seen   법인 · 백업 · 날의 관측 범위(신선한 관측 첫 · 마지막 데이터 시각 · 그날에 걸친 가장 긴 틈 · 그날 걸친 틈이 잃은 것이 있는가(lossy) · 그날 대상 목록 ·
 *                 tkv = 1 이면 그 목록이 이 판의 원장 키) — RAW_KEEP_DAYS
 *  · pr_bk_cursor 법인 · 백업의 마지막 데이터 시각 · 적재 시작 날 · 확정한 마지막 날 · 마지막으로 본 시각 · 결과 출처(복제 — 바뀌면 그 틈은 잃은 틈)
 *  · pr_bk_day    날의 확정 결과(법인 · 백업 한 줄 — 확인 불가면 수 칸은 NULL) — 설정 보관 일수
 *  · pr_bk_vmday  그날 마지막 결과가 실패인 VM(목록 · 되풀이 실패) — 설정 보관 일수
 *  pr_bk_day · pr_bk_vmday 는 기본 키가 day 로 시작해 정리 · 기간 조회가 그 키를 탄다(따로 날 인덱스를 두지 않는다 — 성능 축 P8 EXPLAIN 확인).
 *
 * 데모 원장 분리(반증 5회차 — 사용자 결정 '출처 표지 + 데모 파일 분리'): 같은 표를 **두 파일**에 둔다 — 실제 원장은 periodic.db, 데모(목) 자료에서 온 관측은
 *   periodic-demo.db(getDemoLedgerDb). 관측마다 출처를 그 자료를 만든 곳에서 정하고(backupLedger.observeOf · demo), live 는 실제 파일만 · 데모 모드는 데모 파일만
 *   읽는다. 데모 정리(live)는 데모 파일을 비운다. 한 법인 · 백업에 데모와 실제가 같이 와도 파일이 달라 섞이지 않는다(묶음 하나에 표지 하나로는 가를 수 없었다 — F1 · F2 · F5).
 *  · pr_bk_meta  실제 파일의 한 번 하는 일 표지(옛 기록 가르기 — backupStore.splitLegacyDemo)
 */
const BACKUP_SCHEMA = `CREATE TABLE IF NOT EXISTS pr_bk_obs (
    product TEXT NOT NULL, vm TEXT NOT NULL, ended_at INTEGER NOT NULL, vc TEXT NOT NULL, day INTEGER NOT NULL, state TEXT NOT NULL,
    started_at INTEGER, name TEXT, reason TEXT, reason_pub TEXT, run_id TEXT, seen_at INTEGER NOT NULL, kv INTEGER, PRIMARY KEY (product, vm, ended_at)
  );
  CREATE INDEX IF NOT EXISTS pr_bk_obs_day ON pr_bk_obs(day);
  CREATE INDEX IF NOT EXISTS pr_bk_obs_pvd ON pr_bk_obs(product, vc, day);
  CREATE TABLE IF NOT EXISTS pr_bk_seen (
    product TEXT NOT NULL, vc TEXT NOT NULL, day INTEGER NOT NULL, first_at INTEGER, last_at INTEGER, max_gap INTEGER NOT NULL DEFAULT 0, lossy INTEGER NOT NULL DEFAULT 0,
    n_fresh INTEGER NOT NULL DEFAULT 0, n_stale INTEGER NOT NULL DEFAULT 0, targets TEXT, tkv INTEGER, PRIMARY KEY (product, vc, day)
  );
  CREATE INDEX IF NOT EXISTS pr_bk_seen_day ON pr_bk_seen(day);
  CREATE TABLE IF NOT EXISTS pr_bk_cursor (
    product TEXT NOT NULL, vc TEXT NOT NULL, last_at INTEGER, first_day INTEGER, sealed_to INTEGER, active_at INTEGER, src TEXT, PRIMARY KEY (product, vc)
  );
  CREATE TABLE IF NOT EXISTS pr_bk_day (
    day INTEGER NOT NULL, product TEXT NOT NULL, vc TEXT NOT NULL, status TEXT NOT NULL, targets INTEGER, ended INTEGER, ok INTEGER, warn INTEGER,
    fail INTEGER, norun INTEGER, sealed_at INTEGER NOT NULL, late INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, product, vc)
  );
  CREATE TABLE IF NOT EXISTS pr_bk_vmday (
    day INTEGER NOT NULL, product TEXT NOT NULL, vm TEXT NOT NULL, vc TEXT NOT NULL, state TEXT NOT NULL, name TEXT, ended_at INTEGER,
    reason TEXT, reason_pub TEXT, PRIMARY KEY (day, product, vm)
  );
`;
/** 나중에 더한 칸(표 · 칸 · 정의) — CREATE TABLE IF NOT EXISTS 는 있는 표에 칸을 더하지 않는다. */
const BACKUP_COLUMNS = Object.freeze([
  // 옛 줄은 잃은 것이 있었는지 모른다 — 잃은 틈으로 본다(다시 확정해도 '다 봤다' 로 뒤집히지 않게 · 반증 3회차 N5).
  //   Veeam 은 빼다 — Veeam 의 잃은 틈은 '틈 > 3시간' 하나이고(출처 교대 판정은 복제만) 옛 판도 max_gap 을 적었다. 확정이 max_gap 으로 같은 판정을 하므로
  //   표시하면 정보 없이 '알았음' 날을 버린다(반증 4회차 N5). Bareos · 복제는 옛 판이 지평(horizon) · 출처를 적지 않아 모른다.
  ['pr_bk_seen', 'lossy', 'INTEGER NOT NULL DEFAULT 0', "UPDATE pr_bk_seen SET lossy = 1 WHERE product <> 'veeam'"],
  ['pr_bk_cursor', 'src', 'TEXT', null],
  // 원장 키 판 표지(반증 18회차 F1) — 이 판부터 쓰는 관측 줄은 kv = 1 · 대상 목록은 tkv = 1. 옛 줄(릴리스 3.86 까지 — VM 키를 다듬어 128자로 자름)은 NULL 로 남는다.
  //   업그레이드 뒤 '옛 키로 이미 센 실행' · '옛 키가 섞인 날' 을 옛 줄에서만 찾는다(글자만 견주면 다듬은 옛 키가 다른 VM 의 새 키와 같을 때 새 줄을 옛 줄로 본다).
  ['pr_bk_obs', 'kv', 'INTEGER', null],
  ['pr_bk_seen', 'tkv', 'INTEGER', null],
]);
/**
 * 나중에 더한 칸을 앞 판 표에 더한다(순수 — conn 만 쓴다 · 시험이 경합을 흉내 낸 conn 으로 부른다).
 *   칸 하나마다 **쓰기 잠금 트랜잭션 하나**(BEGIN IMMEDIATE) 안에서 다시 보고 → 더하고 → 옛 줄을 고친다(반증 4회차 N1 — 따로 자동 커밋하면
 *   칸만 더해지고 옛 줄 고치기가 빠진 채(잠금 · 종료) 다음 기동이 '칸 있음' 으로 건너뛰었고, 다른 프로세스가 그 사이 쓴 새 줄까지 옛 줄로 고쳤다).
 *   실패하면 되돌린다(칸도 없던 것으로 — 다음 열기가 다시 한다) · 잠금이면 던진다(openDb 가 잠금 재시도로 다룬다).
 *   'duplicate column' 은 잠금 안에서 다시 보므로 생기지 않지만 생기면 이미 더해진 것으로 본다(반증 3회차 N1 — periodic.db 전체가 닫히지 않게).
 */
export function addBackupColumns(conn) {
  const colsOf = (table) => conn.prepare(`PRAGMA table_info(${table})`).all();
  const has = (table, col) => colsOf(table).some((c) => c.name === col);
  for (const [table, col, ddl, after] of BACKUP_COLUMNS) {
    const present = colsOf(table);
    if (!present.length) continue;   // 표가 아직 없다 — BACKUP_SCHEMA 가 칸과 함께 만든다(더할 옛 표가 없다)
    if (present.some((c) => c.name === col)) continue;
    conn.exec('BEGIN IMMEDIATE');
    try {
      if (!has(table, col)) {   // 잠금을 잡은 뒤 다시 본다 — 그사이 다른 프로세스가 더하고 고쳤다면 건너뛴다
        conn.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
        if (after) conn.exec(after);   // 더한 순간의 옛 줄만 고친다(같은 트랜잭션 — 다른 프로세스의 새 줄은 커밋 뒤에야 쓰인다)
      }
      conn.exec('COMMIT');
    } catch (e) {
      try { conn.exec('ROLLBACK'); } catch { /* 이미 끝남 */ }
      if (!/duplicate column/i.test(String(e?.message || e))) throw e;
    }
  }
}
/**
 * 칸을 더한 **뒤에** 만드는 색인 — 앞 판 표에는 아직 그 칸이 없어 BACKUP_SCHEMA 안에 둘 수 없다(`WHERE kv IS NULL` 이 'no such column').
 *  · pr_bk_obs_old: 옛 판(3.86) 관측 줄만 담는 부분 색인 — 업그레이드 뒤 '그날 그 법인에 옛 키 줄이 있는가' 를 (백업, 법인, 날, 옛 키) 같음 넷으로 찾는다
 *    (backupStore LEGACY_LOOKUP_SQL.oldOnDay 가 INDEXED BY 로 고정 · 반증 20회차 P20-1 — 3.86 이 VM id 를 128자에서 잘라 VM 여럿이 한 옛 키를 나눠 쓰는 법인에서
 *    기본 키 앞부분(product, vm)으로 찾으면 그 키의 줄 전체를 새 실행마다 훑었다). 새 판 줄(kv = 1)은 담지 않아 쓰기 비용이 없고, 옛 줄이 보관 기간(RAW_KEEP_DAYS)을
 *    지나 지워지면 빈 색인이다. 업그레이드 뒤 첫 열기에 옛 줄 전부로 한 번 만든다(실측: 디스크 원장 46.8만 줄 · 307MB 에 1.3초 — 그 뒤 열기는 있음 확인만).
 */
const BACKUP_INDEXES_AFTER_COLUMNS = 'CREATE INDEX IF NOT EXISTS pr_bk_obs_old ON pr_bk_obs(product, vc, day, vm) WHERE kv IS NULL;';
const lockRetry = createLockRetry();
const DAY = 86_400_000;
const META_SCHEMA = 'CREATE TABLE IF NOT EXISTS pr_bk_meta (k TEXT PRIMARY KEY, v TEXT)';
/** 옛 기록 가르기를 했다는 표지(pr_bk_meta 키 — backupStore.splitLegacyDemo 가 같은 값을 쓴다). */
export const LEGACY_SPLIT_KEY = 'legacy-demo-split';

let _db = null; let _tried = false; let _opening = null; let _err = '';

export function periodicDbFile() { return FILE(); }
/** DB 를 아직 열지 않았고 파일도 없다(정리 단계가 빈 DB 를 만들지 않게 — deleteRunsBy 와 같은 판단). */
export function periodicDbAbsent() { return !_db && fileMissing(FILE()); }
export function periodicDbError() { return _db ? '' : (lockRetry.note() || _err); }

export async function getPeriodicDb() {
  if (_db) return _db;
  if (lockRetry.blocked()) return null;
  if (_opening) return _opening;
  if (_tried) return _db;
  _opening = openDb().finally(() => { _opening = null; });
  return _opening;
}

async function openDb() {
  let conn = null;
  try {
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    const { DatabaseSync } = await import('node:sqlite');
    conn = openSqlite(new DatabaseSync(FILE()));
    try { fs.chmodSync(FILE(), 0o600); } catch { /* best effort — openSqlite 가 이미 걸었다 */ }
    conn.exec(`CREATE TABLE IF NOT EXISTS pr_runs (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, slot INTEGER, period_from INTEGER, period_to INTEGER, generated_at INTEGER NOT NULL,
        by_user TEXT, manual INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, overall TEXT,
        n_ok INTEGER, n_warn INTEGER, n_crit INTEGER, n_unknown INTEGER, n_info INTEGER,
        corps_total INTEGER, corps_reported INTEGER, duration_ms INTEGER, error TEXT, matrix TEXT, doc TEXT
      );
      CREATE INDEX IF NOT EXISTS pr_runs_gen ON pr_runs(generated_at);
      CREATE INDEX IF NOT EXISTS pr_runs_kind_gen ON pr_runs(kind, generated_at);
      CREATE TABLE IF NOT EXISTS pr_deliveries (
        id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, kind TEXT NOT NULL, channel TEXT NOT NULL, target TEXT,
        state TEXT NOT NULL, at INTEGER NOT NULL, reason TEXT, attempt INTEGER NOT NULL DEFAULT 1, next_at INTEGER, recipients INTEGER
      );
      CREATE INDEX IF NOT EXISTS pr_deliv_run ON pr_deliveries(run_id);
      CREATE INDEX IF NOT EXISTS pr_deliv_next ON pr_deliveries(state, next_at);
      CREATE INDEX IF NOT EXISTS pr_deliv_kind_at ON pr_deliveries(kind, at);`);
    // 백업 적재 표가 이번에 처음 생기면 옛 기록이 없다 — 옛 기록 가르기(backupStore.splitLegacyDemo)를 한 것으로 적는다(나중에 쌓인 실제 줄을 옛 기록으로 옮기지 않게)
    const freshLedger = !conn.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'pr_bk_cursor'").get();
    conn.exec(BACKUP_SCHEMA);
    conn.exec(META_SCHEMA);
    if (freshLedger) conn.prepare('INSERT OR IGNORE INTO pr_bk_meta(k, v) VALUES (?, ?)').run(LEGACY_SPLIT_KEY, JSON.stringify({ at: Date.now(), fresh: true }));
    // 칸 더하기 — 앞 판(릴리스 전 빌드 포함)이 만든 표에 새 칸이 없으면 더한다(반증 R5 — 'no such column' 으로 3절 전체가 읽히지 않았다). 다음 칸도 여기에.
    addBackupColumns(conn);
    conn.exec(BACKUP_INDEXES_AFTER_COLUMNS);
    lockRetry.ok();
    _db = conn; _err = '';
  } catch (e) {
    try { conn?.close(); } catch { /* 이미 닫힘 */ }
    if (lockRetry.onFail(e)) { console.warn(`[periodic-db] ${lockRetry.note()}`); return null; }
    _err = String(e?.message || e).slice(0, 200);
    console.warn('[periodic-db] 사용 불가(정기 점검 보고를 보관하지 못합니다):', _err);
    _db = null;
  }
  _tried = true;
  return _db;
}

/* ── 데모 원장(periodic-demo.db — 백업 적재 표만 · 같은 규약: 0600 · 열기 공유 · 잠금은 래치하지 않음 · 못 열면 null) ── */
const DEMO_FILE = () => path.join(config.dbDir || config.configDir, 'periodic-demo.db');
const demoLockRetry = createLockRetry();
let _demo = null; let _demoTried = false; let _demoOpening = null; let _demoErr = '';
/** 잠금이 아닌 열기 실패 뒤 다시 열어 보는 간격 — 재시작 전까지 영영 막히지 않게(반증 6회차 R6-3). 손상(파일이 DB 가 아님 · 깨짐)은 기다리지 않고 옮긴 뒤 새로 만든다. */
export const DEMO_RETRY_MS = 10 * 60_000;
let _demoFailAt = 0;
/** 데모 원장을 손상으로 옮긴 횟수 — 바뀌면 그 원장에 대한 기억(대상 목록 글자 · 이미 넣은 관측)을 버린다(새 파일에는 없다). */
let _demoGen = 0;
export function demoLedgerGen() { return _demoGen; }
/** SQLite 손상 오류인가(SQLITE_CORRUPT 11 · SQLITE_NOTADB 26 — 잠금 · 권한 · 디스크 오류는 아니다). */
export function isSqliteCorruptError(e) {
  const c = Number(e?.errcode) & 0xff;
  return c === 11 || c === 26 || /file is not a database|database disk image is malformed|SQLITE_(CORRUPT|NOTADB)/i.test(String(e?.message || e));
}
/**
 * 손상된 데모 원장을 `<파일>.corrupt.<시각>` 으로 옮긴다(-wal · -shm 도) — 데모 자료라 새 파일에 다시 쌓으면 된다(실제 원장은 이렇게 다루지 않는다).
 *   연결을 닫고 다음 열기가 새 파일을 만든다. 옮기지 못하면 null(그 자리에 그대로 — 다음 열기도 실패하고 DEMO_RETRY_MS 뒤 다시 본다).
 */
export function quarantineDemoLedger(reason = '') {
  // 연결을 닫는다(wipeDemoLedger 와 다르다): 손상된 파일이라 진행 중인 읽기도 실패할 자리이고, 닫힌 연결을 쥔 읽기는 '읽지 못했습니다' 로 끝난다(지어내지 않는다).
  try { _demo?.close(); } catch { /* 이미 닫힘 */ }
  _demo = null; _demoTried = false; _demoFailAt = 0;
  const file = DEMO_FILE();
  if (fileMissing(file)) return null;
  try {
    const dst = corruptBackupPath(file);
    fs.renameSync(file, dst);
    for (const sfx of ['-wal', '-shm']) { try { fs.renameSync(file + sfx, dst + sfx); } catch { /* 없음 */ } }
    _demoGen += 1;
    console.warn(`[periodic-db] 데모 원장이 손상돼(${String(reason).slice(0, 120)}) ${path.basename(dst)} 로 옮기고 새로 만듭니다(데모 자료 — 데모 모드 관측이 다시 쌓습니다)`);
    return dst;
  } catch (e) {
    console.warn(`[periodic-db] 손상된 데모 원장을 옮기지 못했습니다: ${String(e?.message || e).slice(0, 160)}`);
    return null;
  }
}
export function demoLedgerFile() { return DEMO_FILE(); }
/** 데모 원장을 아직 열지 않았고 파일도 없다(live 의 정리 · 확정 · 정리 틱이 빈 파일을 만들지 않게). */
export function demoLedgerAbsent() { return !_demo && fileMissing(DEMO_FILE()); }
export function demoLedgerError() { return _demo ? '' : (demoLockRetry.note() || _demoErr); }
export async function getDemoLedgerDb() {
  if (_demo) return _demo;
  if (demoLockRetry.blocked()) return null;
  if (_demoOpening) return _demoOpening;
  // 못 연 뒤 잠시는 다시 열지 않는다(매 틱 시도 · 콘솔 채움 방지) — 그 뒤 다시 본다 · 시계가 뒤로 가면 곧바로 다시(공용 판정 — 그 차만큼 굳지 않게 · leftover128 A0)
  if (_demoTried && inRetryWindow(Date.now(), _demoFailAt + DEMO_RETRY_MS, DEMO_RETRY_MS)) return null;
  _demoOpening = openDemoDb().finally(() => { _demoOpening = null; });
  return _demoOpening;
}
async function openDemoDb(retry = true) {
  let conn = null;
  try {
    fs.mkdirSync(path.dirname(DEMO_FILE()), { recursive: true });
    const { DatabaseSync } = await import('node:sqlite');
    conn = openSqlite(new DatabaseSync(DEMO_FILE()));
    try { fs.chmodSync(DEMO_FILE(), 0o600); } catch { /* best effort */ }
    conn.exec(BACKUP_SCHEMA);
    addBackupColumns(conn);
    conn.exec(BACKUP_INDEXES_AFTER_COLUMNS);
    demoLockRetry.ok();
    _demo = conn; _demoErr = '';
  } catch (e) {
    try { conn?.close(); } catch { /* 이미 닫힘 */ }
    if (demoLockRetry.onFail(e)) { console.warn(`[periodic-db] 데모 원장 ${demoLockRetry.note()}`); return null; }
    // 손상이면 옮기고 한 번만 다시 연다(반증 6회차 R6-3 — 손상본이 옛 기록 가르기 · 데모 3절 · 정리를 재시작 전까지 막았다)
    if (retry && isSqliteCorruptError(e) && quarantineDemoLedger(e?.message || e)) return openDemoDb(false);
    _demoErr = String(e?.message || e).slice(0, 200);
    console.warn('[periodic-db] 데모 원장 사용 불가:', _demoErr);
    _demo = null;
    _demoFailAt = Date.now();
  }
  _demoTried = true;
  return _demo;
}

const RUN_COLS = 'id, kind, slot, period_from, period_to, generated_at, by_user, manual, status, overall, n_ok, n_warn, n_crit, n_unknown, n_info, corps_total, corps_reported, duration_ms, error';
let _stmts = null; let _stmtsFor = null;
function stmts(db) {
  if (_stmtsFor === db && _stmts) return _stmts;
  _stmts = {
    putRun: db.prepare(`INSERT INTO pr_runs(${RUN_COLS}, matrix, doc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, slot = excluded.slot, period_from = excluded.period_from, period_to = excluded.period_to,
        generated_at = excluded.generated_at, by_user = excluded.by_user, manual = excluded.manual, status = excluded.status, overall = excluded.overall,
        n_ok = excluded.n_ok, n_warn = excluded.n_warn, n_crit = excluded.n_crit, n_unknown = excluded.n_unknown, n_info = excluded.n_info,
        corps_total = excluded.corps_total, corps_reported = excluded.corps_reported, duration_ms = excluded.duration_ms, error = excluded.error,
        matrix = excluded.matrix, doc = excluded.doc`),
    getRun: db.prepare(`SELECT ${RUN_COLS}, matrix, doc FROM pr_runs WHERE id = ?`),
    hasRun: db.prepare('SELECT 1 AS x FROM pr_runs WHERE id = ?'),
    listAll: db.prepare(`SELECT ${RUN_COLS}, matrix FROM pr_runs WHERE generated_at >= ? AND generated_at < ? ORDER BY generated_at DESC LIMIT ? OFFSET ?`),
    listKind: db.prepare(`SELECT ${RUN_COLS}, matrix FROM pr_runs WHERE kind = ? AND generated_at >= ? AND generated_at < ? ORDER BY generated_at DESC LIMIT ? OFFSET ?`),
    countAll: db.prepare('SELECT COUNT(*) AS n FROM pr_runs WHERE generated_at >= ? AND generated_at < ?'),
    countKind: db.prepare('SELECT COUNT(*) AS n FROM pr_runs WHERE kind = ? AND generated_at >= ? AND generated_at < ?'),
    prevRun: db.prepare(`SELECT ${RUN_COLS}, matrix, doc FROM pr_runs WHERE kind = ? AND manual = 0 AND status = 'done' AND period_from < ? ORDER BY period_from DESC LIMIT 1`),
    // v3.76.0(재반증 3차 C1): live 의 '직전 회차' 는 데모 백필 회차(by_user = demo-seed)를 건너뛴다 — 정리 전에 만든 실제 회차가 데모 값을 '직전 대비' 로 실었다
    prevRunExcl: db.prepare(`SELECT ${RUN_COLS}, matrix, doc FROM pr_runs WHERE kind = ? AND manual = 0 AND status = 'done' AND period_from < ? AND (by_user IS NULL OR by_user <> ?) ORDER BY period_from DESC LIMIT 1`),
    lastOfKind: db.prepare(`SELECT ${RUN_COLS} FROM pr_runs WHERE kind = ? ORDER BY generated_at DESC LIMIT 1`),
    addDeliv: db.prepare('INSERT INTO pr_deliveries(run_id, kind, channel, target, state, at, reason, attempt, next_at, recipients) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    updDeliv: db.prepare('UPDATE pr_deliveries SET state = ?, at = ?, reason = ?, attempt = ?, next_at = ?, recipients = ? WHERE id = ?'),
    delivOfRun: db.prepare('SELECT id, run_id, kind, channel, target, state, at, reason, attempt, next_at, recipients FROM pr_deliveries WHERE run_id = ? ORDER BY id'),
    delivDue: db.prepare("SELECT id, run_id, kind, channel, target, state, at, reason, attempt, next_at, recipients FROM pr_deliveries WHERE state = 'retry' AND next_at <= ? ORDER BY next_at LIMIT ?"),
    delivRetryCount: db.prepare("SELECT COUNT(*) AS n FROM pr_deliveries WHERE state = 'retry'"),
    pruneRuns: db.prepare('DELETE FROM pr_runs WHERE rowid IN (SELECT rowid FROM pr_runs WHERE kind = ? AND generated_at < ? LIMIT ?)'),
    pruneDeliv: db.prepare('DELETE FROM pr_deliveries WHERE rowid IN (SELECT rowid FROM pr_deliveries WHERE kind = ? AND at < ? LIMIT ?)'),
    countRuns: db.prepare('SELECT COUNT(*) AS n FROM pr_runs'),
    idsBy: db.prepare('SELECT id FROM pr_runs WHERE by_user = ? LIMIT 500'),
    idIfBy: db.prepare('SELECT id FROM pr_runs WHERE id = ? AND by_user = ?'),
    delRun: db.prepare('DELETE FROM pr_runs WHERE id = ?'),
    delDelivOfRun: db.prepare('DELETE FROM pr_deliveries WHERE run_id = ?'),
  };
  _stmtsFor = db;
  return _stmts;
}

const jsonOr = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const rowOf = (r) => (r ? {
  id: r.id, kind: r.kind, slot: r.slot, periodFrom: r.period_from, periodTo: r.period_to, generatedAt: r.generated_at, by: r.by_user, manual: !!r.manual,
  status: r.status, overall: r.overall, counts: { ok: r.n_ok ?? 0, warn: r.n_warn ?? 0, crit: r.n_crit ?? 0, unknown: r.n_unknown ?? 0, info: r.n_info ?? 0 },
  corpsTotal: r.corps_total, corpsReported: r.corps_reported, durationMs: r.duration_ms, error: r.error || null,
  ...(r.matrix != null ? { matrix: jsonOr(r.matrix, null) } : {}),
} : null);

/**
 * 회차 하나를 한 트랜잭션으로 넣는다(같은 ID 면 덮어쓴다 — 실패한 회차를 다시 만들 때).
 * @returns {Promise<{ok:boolean, reason?:string}>}
 */
export async function putRun(run, matrix) {
  const db = await getPeriodicDb();
  if (!db) return { ok: false, reason: periodicDbError() || 'db-unavailable' };
  const st = stmts(db);
  const c = run.counts || {};
  db.exec('BEGIN IMMEDIATE');
  try {
    st.putRun.run(run.id, run.kind, run.slot ?? null, run.periodFrom ?? null, run.periodTo ?? null, run.generatedAt, run.by ?? null, run.manual ? 1 : 0,
      run.status, run.overall ?? null, c.ok ?? 0, c.warn ?? 0, c.crit ?? 0, c.unknown ?? 0, c.info ?? 0, run.corpsTotal ?? null, run.corpsReported ?? null,
      run.durationMs ?? null, run.error ?? null, matrix ? JSON.stringify(matrix) : null, run.status === 'done' ? JSON.stringify(run) : null);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ }
    return { ok: false, reason: String(e?.message || e).slice(0, 200) };
  }
  return { ok: true };
}

/** 회차 하나(문서 포함). 없으면 { run: null } · DB 를 못 열면 null. */
export async function getRun(id) {
  const db = await getPeriodicDb();
  if (!db) return null;
  const r = stmts(db).getRun.get(String(id));
  if (!r) return { run: null };
  return { run: { ...rowOf(r), doc: jsonOr(r.doc, null) } };
}
export async function hasRun(id) {
  const db = await getPeriodicDb();
  if (!db) return null;
  return !!stmts(db).hasRun.get(String(id));
}
/** 같은 주기의 직전 예약 회차(완료) — 지난 회차 대비. */
/** @param {{excludeBy?:string}} [o] 이 만든 사람의 회차는 건너뛴다(live 에서 데모 회차 — 재반증 3차 C1) */
export async function previousRun(kind, periodFrom, { excludeBy = null } = {}) {
  const db = await getPeriodicDb();
  if (!db) return null;
  const st = stmts(db);
  const r = excludeBy ? st.prevRunExcl.get(String(kind), Number(periodFrom), String(excludeBy)) : st.prevRun.get(String(kind), Number(periodFrom));
  return r ? { ...rowOf(r), doc: jsonOr(r.doc, null) } : null;
}
export async function lastRunOfKind(kind) {
  const db = await getPeriodicDb();
  if (!db) return null;
  return rowOf(stmts(db).lastOfKind.get(String(kind)));
}

/** 목록(문서 없이 · 행렬 포함). DB 를 못 열면 null. */
export async function listRuns({ kind = '', from = 0, to = Date.now() + DAY, limit = 50, offset = 0 } = {}) {
  const db = await getPeriodicDb();
  if (!db) return null;
  const st = stmts(db);
  const lim = Math.max(1, Math.min(500, Math.floor(Number(limit) || 50)));
  const off = Math.max(0, Math.floor(Number(offset) || 0));
  const k = KINDS.includes(kind) ? kind : '';
  const rows = k ? st.listKind.all(k, from, to, lim, off) : st.listAll.all(from, to, lim, off);
  const total = (k ? st.countKind.get(k, from, to) : st.countAll.get(from, to))?.n ?? 0;
  return { runs: rows.map(rowOf), total };
}

/* ── 전달 기록 ── */
export async function addDelivery(d) {
  const db = await getPeriodicDb();
  if (!db) return null;
  const r = stmts(db).addDeliv.run(d.runId, d.kind, d.channel, d.target ?? null, d.state, d.at ?? Date.now(), d.reason ?? null, d.attempt ?? 1, d.nextAt ?? null, d.recipients ?? null);
  return Number(r.lastInsertRowid);
}
export async function updateDelivery(id, d) {
  const db = await getPeriodicDb();
  if (!db) return false;
  stmts(db).updDeliv.run(d.state, d.at ?? Date.now(), d.reason ?? null, d.attempt ?? 1, d.nextAt ?? null, d.recipients ?? null, Number(id));
  return true;
}
const delivOf = (r) => ({ id: r.id, runId: r.run_id, kind: r.kind, channel: r.channel, target: r.target, state: r.state, at: r.at, reason: r.reason, attempt: r.attempt, nextAt: r.next_at, recipients: r.recipients });
export async function deliveriesOfRun(runId) {
  const db = await getPeriodicDb();
  if (!db) return null;
  return stmts(db).delivOfRun.all(String(runId)).map(delivOf);
}
export async function dueDeliveries(now = Date.now(), limit = 20) {
  const db = await getPeriodicDb();
  if (!db) return [];
  return stmts(db).delivDue.all(now, limit).map(delivOf);
}
export async function retryCount() {
  const db = await getPeriodicDb();
  if (!db) return null;
  return stmts(db).delivRetryCount.get()?.n ?? 0;
}

const _pruneFlight = createPruneFlight();
/** 주기별 보관 일수 밖의 회차 · 전달 기록을 청크로 지운다. */
export async function prunePeriodic(retainDays, now = Date.now()) {
  const db = await getPeriodicDb();
  if (!db) return { deleted: 0 };
  return _pruneFlight.run('all', async () => {
    const st = stmts(db);
    let deleted = 0;
    for (const k of KINDS) {
      const days = Number(retainDays?.[k]);
      if (!Number.isFinite(days) || days <= 0) continue;
      const cut = now - days * DAY;
      deleted += Number((await chunkedDelete(st.pruneRuns, [k, cut], { label: `periodic.runs.${k}` }))?.deleted) || 0;
      await chunkedDelete(st.pruneDeliv, [k, cut], { label: `periodic.deliveries.${k}` });
    }
    return { deleted };
  });
}

/**
 * v3.76.0: 만든 사람이 by 인 회차와 그 전달 기록을 지운다(데모 정리 — 데모 회차는 수십 개라 한 트랜잭션 · 상한 500). DB 를 못 열면 null.
 * DB 파일이 없으면 열지 않는다(정기 보고를 쓰지 않는 설치본에 빈 DB 를 만들지 않게). @returns {Promise<number|null>}
 */
export async function deleteRunsBy(by) {
  if (!_db && fileMissing(FILE())) return 0;
  const db = await getPeriodicDb();
  if (!db) return null;
  const st = stmts(db);
  const ids = st.idsBy.all(String(by)).map((r) => r.id);
  if (!ids.length) return 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const id of ids) { st.delDelivOfRun.run(id); st.delRun.run(id); }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ }
    console.warn(`[periodic-db] 회차를 지우지 못했습니다: ${String(e?.message || e).slice(0, 160)}`);
    return null;
  }
  return ids.length;
}

/** v3.76.0(재반증 N7): 회차 하나를 그 회차의 만든 사람이 by 일 때만 지운다(전달 기록 포함 · 한 트랜잭션). 지웠으면 true · 아니면 false · DB 를 못 열면 null. */
export async function deleteRunIfBy(id, by) {
  if (!_db && fileMissing(FILE())) return false;
  const db = await getPeriodicDb();
  if (!db) return null;
  const st = stmts(db);
  if (!st.idIfBy.get(String(id), String(by))) return false;
  db.exec('BEGIN IMMEDIATE');
  try {
    st.delDelivOfRun.run(String(id)); st.delRun.run(String(id));
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ }
    console.warn(`[periodic-db] 회차를 지우지 못했습니다: ${String(e?.message || e).slice(0, 160)}`);
    return null;
  }
  return true;
}

/** 화면 '지금 상태' — 파일 크기 · 회차 수. */
export async function periodicDbInfo() {
  const db = await getPeriodicDb();
  let size = null;
  try { size = fs.statSync(FILE()).size; } catch { size = null; }
  if (!db) return { ok: false, size, runs: null, error: periodicDbError() || 'db-unavailable' };
  let runs = null;
  try { runs = stmts(db).countRuns.get()?.n ?? 0; } catch { runs = null; }
  return { ok: true, size, runs, error: '' };
}

export function _resetPeriodicDbForTest() {
  try { _db?.close(); } catch { /* 이미 닫힘 */ } _db = null; _tried = false; _opening = null; _err = ''; _stmts = null; _stmtsFor = null;
  try { _demo?.close(); } catch { /* 이미 닫힘 */ } _demo = null; _demoTried = false; _demoOpening = null; _demoErr = ''; _demoFailAt = 0;
}

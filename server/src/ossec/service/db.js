/**
 * ossec/service/db.js — 보안 서비스 전용 DB(`ossec.db`). **보안 서비스 프로세스만** 연다 — 포탈 코드는 이 파일을 열지 않는다
 * (운영 격리 단위에서는 DB 가 0600 · 보안 계정 소유라 포탈 계정이 열지 못한다 · 데모 자식은 같은 계정이라 코드 규칙 — 시험이 소스를 본다. 설계 §5-14 '나' · 목업 ㉔).
 *
 * 계열 수(루트 CLAUDE.md 성능 규칙 — 먼저 센다):
 *  · latest  : 대상 수만큼(VM 5,850 + 베어메탈 212 ≈ 6,062행 · 행마다 항목 18개 JSON 약 3KB → 약 18MB). 못 읽은 · 겹친 행은 지난 판정이 견준 판정(prev_base)을
 *              하나 더 든다(그 행만 · 항목 JSON 한 벌 — 못 읽음이 10%면 약 +2MB).
 *  · history : 대상 × 회차. 주 1회 × 6,062 × 400일 ≈ 35만행(행 약 200B → 약 70MB). 400일 넘은 행은 정리한다(조각 · 스로틀).
 *  · latest 의 범위 밖 행(gone_at)은 조회가 SQL 로 걸러 읽지 않고, 범위 밖이 된 지 400일이 지나면 정리한다(교체되는 VM 이 쌓이지 않게).
 *  · runs    : 회차마다 1행(cut — 끊긴 회차 표지 · resume_of — 같은 슬롯 한 번 더가 잇는 끊긴 회차 · retry_stopped — '정지 대상도 시도' 표지). kv : 설정 문서 1행.
 * 적재는 대상 하나에 트랜잭션 하나(latest + history 두 행) — 대량 적재가 없다(대상마다 따로 온다).
 */
import fs from 'node:fs';
import path from 'node:path';
import { openSqlite, chmodDbFiles } from '../../util/sqliteOpen.js';
import { LIMIT_BYTES as WAL_LIMIT_BYTES } from '../../util/walCheckpointer.js';

export const HISTORY_KEEP_DAYS = 400;
const DAY = 86_400_000;

export async function openOssecDb(file) {
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); } catch { DatabaseSync = null; }
  if (!DatabaseSync) throw Object.assign(new Error('node:sqlite 를 쓸 수 없습니다(--experimental-sqlite 필요)'), { code: 'no-sqlite' });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = openSqlite(new DatabaseSync(file));
  // 큰 조회의 읽기 연결(openOssecReadDb)이 스냅샷을 쥔 동안은 WAL 을 다시 쓰지 못해 파일이 커질 수 있다(반증 12회차 S12-4) — 다시 시작할 때 이 크기로 자른다
  // (공용 WAL 상한과 같은 값 · util/walCheckpointer.js 머리말 'WAL 크기 상한' — 커진 채 남아 디스크를 채운 실례)
  try { db.exec(`PRAGMA journal_size_limit=${WAL_LIMIT_BYTES};`); } catch { /* 없어도 동작한다 — 파일이 줄지 않을 뿐 */ }
  db.exec(`
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY, started INTEGER NOT NULL, finished INTEGER, trigger TEXT NOT NULL, actor TEXT NOT NULL DEFAULT '',
      planned INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, skipped TEXT NOT NULL DEFAULT '{}', note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_runs_started ON runs (started);
    CREATE TABLE IF NOT EXISTS latest (
      target_id TEXT PRIMARY KEY, vcenter_id TEXT NOT NULL, name TEXT NOT NULL, os TEXT NOT NULL, kind TEXT NOT NULL,
      guest_os TEXT NOT NULL DEFAULT '', id_stable INTEGER NOT NULL DEFAULT 1,
      run_id TEXT NOT NULL, at INTEGER NOT NULL, ms INTEGER, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', admin INTEGER,
      score INTEGER, score_state TEXT NOT NULL DEFAULT 'none',
      pass INTEGER, fail INTEGER, na INTEGER, unread INTEGER, exception INTEGER, high_fail INTEGER,
      items TEXT NOT NULL DEFAULT '[]', prev_score INTEGER, prev_at INTEGER, prev_fails TEXT NOT NULL DEFAULT '', ignored INTEGER NOT NULL DEFAULT 0,
      prev_items TEXT NOT NULL DEFAULT '[]', gone_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_latest_vc ON latest (vcenter_id);
    CREATE INDEX IF NOT EXISTS idx_latest_at ON latest (at);
    CREATE TABLE IF NOT EXISTS history (
      target_id TEXT NOT NULL, at INTEGER NOT NULL, run_id TEXT NOT NULL, state TEXT NOT NULL,
      score INTEGER, pass INTEGER, fail INTEGER, high_fail INTEGER, fails TEXT NOT NULL DEFAULT '', score_state TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_hist_at ON history (at);
    CREATE INDEX IF NOT EXISTS idx_hist_target ON history (target_id, at);
    CREATE TABLE IF NOT EXISTS kv ( k TEXT PRIMARY KEY, v TEXT NOT NULL, at INTEGER NOT NULL );
  `);
  // 칸을 더한 판(v3.78 5축 점검 반영) — 먼저 만든 DB 에도 칸을 더한다(없을 때만 · 값은 기본값)
  ensureColumn(db, 'latest', 'prev_items', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'latest', 'gone_at', 'INTEGER');
  ensureColumn(db, 'history', 'score_state', "TEXT NOT NULL DEFAULT ''");
  // 끊긴 회차 표지(반증 10회차 S10-2 · 계약 C2) — 보안 서비스가 '포탈 재시작 · 업그레이드로 멈춤' 으로 끝 기록을 적었거나 실행기가 멈춘 회차(halted)라고 알린 회차.
  // 주기 확인(config.js scheduleDue)이 그 슬롯을 한 번 더 돌지 정하는 데 쓴다 — 노트 글을 대조하지 않는다.
  ensureColumn(db, 'runs', 'cut', 'INTEGER NOT NULL DEFAULT 0');
  // 같은 슬롯 한 번 더(반증 11회차 S11-1 · 사용자 결정 2026-12-12 '(a) 끊긴 회차는 지난 판정 기준에서 뺌') — 이 주기 회차가 이어 도는 끊긴 주기 회차의 id(없으면 NULL).
  // 적재가 그 회차의 결과를 '지난 판정' 으로 쓰지 않고 그 앞의 온전한 판정과 견준다(handlers.js prevBasisOf).
  ensureColumn(db, 'runs', 'resume_of', 'TEXT');
  // '정지 대상도 시도' 표지(반증 13회차 계약 C11 — 메인 결정): 실행기가 회차 시작(begin)에 실은 선택(=== true 일 때만 1). 실행기의 메모리 상태(last)는 포탈이
  // 다시 시작하면 사라지므로 마지막 회차의 표지를 이 칸이 이어 준다(회차 목록 · 현황 · health 의 lastRun.retryStopped). 옛 행은 0(실리지 않음 — 모름이 아니라 그 판엔 표지가 없었다).
  ensureColumn(db, 'runs', 'retry_stopped', 'INTEGER NOT NULL DEFAULT 0');
  // 지난 판정의 출처(반증 12회차 S12-1 · S12-2 — handlers.js prevBasisOf): prev_run = prev_* 를 낸 회차 id(옛 행은 NULL — 모름) ·
  // prev_base = 못 읽은 · 겹친 행에서 그 지난 판정(가장 새 판정)이 견준 판정(JSON — 점수 · 시각 · 실패 · 항목 · 회차). 판정된 행은 ''.
  // 같은 슬롯 한 번 더가 그 가장 새 판정을 낸 끊긴 회차를 건너뛸 때 그 앞의 온전한 판정을 잃지 않게 한다(조회는 읽지 않는다 — 적재만).
  ensureColumn(db, 'latest', 'prev_run', 'TEXT');
  ensureColumn(db, 'latest', 'prev_base', "TEXT NOT NULL DEFAULT ''");
  // 범위 밖 행을 조회에서 SQL 로 거르고(항목 JSON 을 읽지 않게) 오래된 것을 정리한다(dbg1 f1-3) — 칸을 더한 뒤에 만든다(옛 DB 에도).
  db.exec('CREATE INDEX IF NOT EXISTS idx_latest_gone ON latest (gone_at, vcenter_id, target_id)');
  // 0600(v2.503 S-5 — 보안 기록). 본 파일은 chmodDbFiles 도 0600 으로 하지만(겹침 — 반증 10회차 S10-11 · 변이 M48 동치) 이 줄은 둔다:
  // DB 를 여는 모듈마다 'chmodSync(…0o600' 을 소스로 고정하는 보안 스윕(secAudit2535 ★)이 이 줄을 본다.
  try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
  chmodDbFiles(file);   // -wal · -shm 도
  return db;
}

/**
 * 큰 조회의 읽기 연결(반증 12회차 S12-4 · handlers.js queryAsync) — 같은 파일의 **둘째 연결**. 조회 한 번을 읽기 트랜잭션 하나로 감싸 쪽마다 읽고 양보해도
 * 한 시점(WAL 스냅샷)만 보게 한다 — 주 연결(적재 · 다시 판정 · 설정)은 그동안 그대로 쓴다. 쓰지 않는다(query_only).
 * 주 연결(openOssecDb)이 표 · 칸을 만든 **뒤에** 연다(스키마를 만들지 않는다). 권한 · WAL · busy_timeout 은 같은 공용 규칙(openSqlite).
 */
export async function openOssecReadDb(file) {
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); } catch { DatabaseSync = null; }
  if (!DatabaseSync) throw Object.assign(new Error('node:sqlite 를 쓸 수 없습니다(--experimental-sqlite 필요)'), { code: 'no-sqlite' });
  const db = openSqlite(new DatabaseSync(file));
  try { db.exec('PRAGMA query_only = 1'); } catch (e) { try { db.close(); } catch { /* 이미 닫힘 */ } throw e; }
  return db;
}

/**
 * 칸 더하기 — 옛 DB 를 두 프로세스가 같은 순간 처음 열면 진 쪽의 ALTER 가 'duplicate column' 으로 던진다(이미 더해졌으니 그대로 간다 —
 * periodic/db.js addBackupColumns 와 같은 방식). 다른 오류는 숨기지 않는다.
 */
export function ensureColumn(db, table, col, decl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (cols.includes(col)) return;
  try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`); } catch (e) { if (!/duplicate column/i.test(String(e?.message || e))) throw e; }
}

/** 400일 넘은 이력 — 한 번에 최대 n 행(스로틀은 부르는 쪽). 지운 수. */
export function pruneHistory(db, now, { limit = 5000 } = {}) {
  const cutoff = now - HISTORY_KEEP_DAYS * DAY;
  const r = db.prepare('DELETE FROM history WHERE rowid IN (SELECT rowid FROM history WHERE at < ? ORDER BY at LIMIT ?)').run(cutoff, limit);
  return Number(r.changes || 0);
}

/**
 * 범위 밖이 된 지 보관일이 지난 latest 행 — 한 번에 최대 n 행(스로틀 · 이어 지우기는 부르는 쪽 · idx_latest_gone). 지운 수.
 * 보관일은 **이력과 같은 상수**(따로 놀지 않게 — 시험이 같음을 본다). 기준은 범위 밖이 된 시각(gone_at)이지 마지막 점검 시각(at)이 아니다.
 * 지우는 것은 DB 가 범위 밖으로 표시한 행(gone_at — 포탈의 범위 알림)뿐 — gone_at 이 없는 행(범위 안 · 조회 때 설정으로만 범위 밖인
 * 끈 vCenter · 고르지 않은 대상)은 아무리 오래돼도 지우지 않는다(설정을 되돌리면 바로 다시 보여야 한다). 그 대상의 이력(history)은 이력 보관 규칙(pruneHistory)으로만 지운다.
 */
export const GONE_KEEP_DAYS = HISTORY_KEEP_DAYS;
export function pruneGone(db, now, { limit = 5000 } = {}) {
  const cutoff = now - GONE_KEEP_DAYS * DAY;
  const r = db.prepare('DELETE FROM latest WHERE rowid IN (SELECT rowid FROM latest WHERE gone_at IS NOT NULL AND gone_at < ? ORDER BY gone_at LIMIT ?)').run(cutoff, limit);
  return Number(r.changes || 0);
}

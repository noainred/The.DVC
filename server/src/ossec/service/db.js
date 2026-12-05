/**
 * ossec/service/db.js — 보안 서비스 전용 DB(`ossec.db`). **보안 서비스 프로세스만** 연다 — 포탈 코드는 이 파일을 열지 않는다
 * (운영 격리 단위에서는 DB 가 0600 · 보안 계정 소유라 포탈 계정이 열지 못한다 · 데모 자식은 같은 계정이라 코드 규칙 — 시험이 소스를 본다. 설계 §5-14 '나' · 목업 ㉔).
 *
 * 계열 수(루트 CLAUDE.md 성능 규칙 — 먼저 센다):
 *  · latest  : 대상 수만큼(VM 5,850 + 베어메탈 212 ≈ 6,062행 · 행마다 항목 18개 JSON 약 3KB → 약 18MB).
 *  · history : 대상 × 회차. 주 1회 × 6,062 × 400일 ≈ 35만행(행 약 200B → 약 70MB). 400일 넘은 행은 정리한다(조각 · 스로틀).
 *  · runs    : 회차마다 1행. kv : 설정 문서 1행.
 * 적재는 대상 하나에 트랜잭션 하나(latest + history 두 행) — 대량 적재가 없다(대상마다 따로 온다).
 */
import fs from 'node:fs';
import path from 'node:path';
import { openSqlite, chmodDbFiles } from '../../util/sqliteOpen.js';

export const HISTORY_KEEP_DAYS = 400;
const DAY = 86_400_000;

export async function openOssecDb(file) {
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); } catch { DatabaseSync = null; }
  if (!DatabaseSync) throw Object.assign(new Error('node:sqlite 를 쓸 수 없습니다(--experimental-sqlite 필요)'), { code: 'no-sqlite' });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = openSqlite(new DatabaseSync(file));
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
  try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }   // 0600(v2.503 S-5 — 보안 기록) · -wal/-shm 도 chmodDbFiles 가
  chmodDbFiles(file);
  return db;
}

function ensureColumn(db, table, col, decl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`);
}

/** 400일 넘은 이력 — 한 번에 최대 n 행(스로틀은 부르는 쪽). 지운 수. */
export function pruneHistory(db, now, { limit = 5000 } = {}) {
  const cutoff = now - HISTORY_KEEP_DAYS * DAY;
  const r = db.prepare('DELETE FROM history WHERE rowid IN (SELECT rowid FROM history WHERE at < ? ORDER BY at LIMIT ?)').run(cutoff, limit);
  return Number(r.changes || 0);
}

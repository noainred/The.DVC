/**
 * SQLite 첫 open 공용 규칙(v2.599 감사 DB2599-02 후속).
 *
 * 왜: 다른 연결(외부 도구·백업 스크립트·다른 프로세스)이 잠금을 쥐고 있는 순간 첫 open 이 걸리면, 예전 모듈들은
 * `PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000;` 을 **한 exec** 로 보내 기다리지도
 * 않고 'database is locked' 로 실패했고, 그 실패를 initError·'unavailable' 로 **래치**해 프로세스 수명 동안 그 기능의
 * 저장이 꺼졌다. 잠금은 일시적이다 — storage/db.js·metrics/db.js(v2.597 L2597-02)가 먼저 고친 규칙을 여기로 모은다.
 *
 * 규칙:
 *  1) `PRAGMA busy_timeout` 을 **먼저 단독으로** 건다 — journal_mode 전환·스키마 생성도 잠금을 기다리게.
 *     ⚠ v3.78.1 정정: WAL 전환이 **다른 연결의 전환과 겹치면** busy_timeout 이 기다려 주지 않는다(교착 회피로 즉시 SQLITE_BUSY) —
 *     `applyStdPragmas` 가 같은 시한 안에서 다시 한다(아래 주석).
 *  2) journal_mode/synchronous 실패는 구버전 폴백으로 넘기되, **잠금 오류는 다시 던진다**(삼키면 뒤 CREATE 가 같은
 *     잠금으로 실패하는데 원인이 가려진다).
 *  3) 잠금 오류로 open 이 실패하면 호출부는 **핸들을 닫고 래치하지 않는다** — `createLockRetry` 가 재시도 시각을 쥔다.
 *
 * 사용법 두 가지:
 *  · NDJSON 폴백을 가진 모듈(idrac·ping·logs·capacity) — `retryOnLock(initSqlite, {tag})` 로 몇 번 기다렸다 다시 연다
 *    (metrics/db.js v2.597 과 같은 방식). 잠금이 아닌 오류만 폴백으로 간다.
 *  · 'unavailable' 을 래치하는 모듈 — `createLockRetry()` 로 잠금이면 래치하지 않고 잠시 뒤 다시 연다.
 *  두 경우 모두 `openSqlite(new DatabaseSync(…))` 로 핸들을 만들면, 시도가 실패했을 때 그 시도에서 연 핸들이 닫힌다
 *  (`withOpenCleanup` — AsyncLocalStorage 로 그 시도의 핸들만 추적한다. 동시에 다른 모듈이 열어도 섞이지 않는다).
 */
import fs from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';

const attempt = new AsyncLocalStorage();

/** SQLITE_BUSY(5)·SQLITE_LOCKED(6) 또는 그 문구. */
export function isSqliteLockError(e) {
  const code = e && (e.errcode ?? e.errno);
  return code === 5 || code === 6 || /database is (locked|busy)|SQLITE_(BUSY|LOCKED)/i.test(String(e?.message || ''));
}

const WAIT_CELL = new Int32Array(new SharedArrayBuffer(4));
const sleepSync = (ms) => { if (ms > 0) Atomics.wait(WAIT_CELL, 0, 0, ms); };

/**
 * 표준 PRAGMA 묶음(WAL + NORMAL + busy_timeout) — busy_timeout 을 먼저. 잠금 오류만 던진다.
 *
 * v3.78.1: 롤백 저널 파일을 WAL 로 바꾸는 순간이 겹치면(두 프로세스가 같은 순간 처음 연다) SQLite 는 교착을 피하려고 진 쪽에
 *   busy 처리기를 부르지 않고 곧바로 SQLITE_BUSY 를 준다 — busy_timeout 이 지켜 주지 않는다(실측 0~1ms 에 실패 · 120회 중 22회).
 *   진 쪽은 그 문장이 끝나며 잠금을 놓았으므로, 잠깐 뒤 다시 하면 이긴 쪽이 바꾼 WAL 을 그대로 본다. 그래서 짧게 쉬며 다시 한다 —
 *   v3.78.0 릴리스 실행과 v3.76.1 릴리스 실행이 이 경합(periodicBackup3590 ⑭)으로 실패했다.
 *   ⚠ 다시 하기의 예산은 **WAL_RACE_MS(1초)와 busy_timeout 중 작은 것**이고, 다시 하는 동안 busy_timeout 을 **남은 예산으로 줄였다가 되돌린다**
 *   (반증 16회차 K1 — 처음 판은 예산을 busy_timeout 전체로 두고 다시 하는 문장도 busy_timeout 을 통째로 기다려, 다른 연결이 롤백 저널 파일의
 *   쓰기 예약 잠금을 쥔 경우 예전 0ms(즉시 실패)가 3초 · 예약 뒤 공유 잠금이면 6초 동기 대기가 됐다 — retryOnLock 5회면 그만큼 곱해진다).
 *   경합의 진 쪽은 이긴 쪽이 전환을 끝내는 몇 ms 만 기다리면 되므로 1초면 넉넉하고, 넘으면 예전처럼 잠금 오류(호출부의 30초 재시도 · retryOnLock)로 간다.
 *   예전에 곧바로 실패하던 경우의 추가 동기 대기는 최대 이 예산(1초)이다. 시한 0 이면 다시 하지 않는다 · 잠금이 아닌 오류는 예전처럼 폴백.
 */
const WAL_RACE_MS = 1_000;
export function applyStdPragmas(db, { busyMs = 3000, wal = true } = {}) {
  const ms = Math.max(0, Math.floor(Number(busyMs) || 0));
  db.exec(`PRAGMA busy_timeout=${ms};`);
  if (!wal) return;
  const until = performance.now() + Math.min(ms, WAL_RACE_MS);   // 단조 시계 — 벽시계가 움직여도 예산이 늘거나 줄지 않게
  let shortened = false;
  try {
    for (let step = 5; ; step = Math.min(step * 2, 50)) {
      try { db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;'); return; }
      catch (e) {
        if (!isSqliteLockError(e)) return;   // 구버전 폴백
        const left = until - performance.now();
        if (left <= 0) throw e;
        sleepSync(Math.min(step, Math.ceil(left)));
        // 다시 하는 문장의 busy 처리기도 남은 예산까지만 — 예산 밖으로 기다리지 않게(K1)
        db.exec(`PRAGMA busy_timeout=${Math.max(1, Math.floor(until - performance.now()))};`);
        shortened = true;
      }
    }
  } finally {
    if (shortened) { try { db.exec(`PRAGMA busy_timeout=${ms};`); } catch { /* busy_timeout 은 잠금을 잡지 않는다 — 원래 오류를 가리지 않게 */ } }
  }
}

/**
 * 잠금 재시도 상태. `onFail(e)` 가 true 면 잠금이라 래치하지 말 것(호출부는 핸들을 닫는다).
 * `blocked()` 가 true 인 동안은 다시 열지 않는다(매 호출마다 3초 busy_timeout 을 태우지 않게).
 */
export function createLockRetry(retryMs = 30_000) {
  let retryAt = 0;
  let lastLock = null;
  return {
    // 125회차 F2: 벽시계가 잠금을 본 시각보다 앞으로 돌아갔으면(NTP 보정) 막지 않는다 — `now < retryAt` 만 보면 그 차만큼(예: 9시간) 다시 열지 않았다.
    blocked: (now = Date.now()) => retryAt > 0 && now < retryAt && now >= retryAt - retryMs,
    onFail(e, now = Date.now()) {
      if (!isSqliteLockError(e)) return false;
      lastLock = e; retryAt = now + retryMs;
      return true;
    },
    ok() { retryAt = 0; lastLock = null; },
    lastLock: () => lastLock,
    /** 화면·상태용 문구(잠금 중일 때만). */
    note: () => (lastLock ? `DB 파일이 잠겨 있어 열지 못했습니다(잠시 뒤 다시 시도합니다): ${String(lastLock.message || lastLock).slice(0, 160)}` : ''),
    _expire() { retryAt = 0; },
  };
}

/**
 * v2.611(DB2611-01): DB 본체와 **기존 -wal/-shm** 을 0600 으로(없는 파일은 무시). `new DatabaseSync()` 는 umask 로 본체를 0644 로
 *   만들고, WAL 은 첫 쓰기 때 **그 순간의 본체 권한**을 따라 생긴다 — chmod 가 첫 쓰기 뒤면 -wal/-shm 이 0644 로 남고, 닫지 않고
 *   종료하면 다음 기동이 그 파일을 재사용해 계속 0644 였다(재현). **PRAGMA·스키마 생성(첫 쓰기) 전에** 부를 것.
 * @param {string} file  DB 파일 경로(':memory:'·빈 값은 건너뜀)
 */
export function chmodDbFiles(file) {
  const p = typeof file === 'string' ? file : '';
  if (!p || p === ':memory:') return;
  for (const f of [p, `${p}-wal`, `${p}-shm`]) {
    try { fs.chmodSync(f, 0o600); } catch { /* 없는 파일·권한 없음 — best effort */ }
  }
}

/**
 * 방금 만든 핸들을 이번 시도에 등록하고 표준 PRAGMA 를 건다: `openSqlite(new DatabaseSync(file))`.
 * `withOpenCleanup`/`retryOnLock` 안에서 부르면 시도 실패 시 자동으로 닫힌다. PRAGMA 단계에서 잠금으로 실패하면
 * 여기서 바로 닫고 던진다. (핸들 생성을 호출부에 두는 이유: 'DatabaseSync 를 여는 모듈' 을 찾는 소스 스윕 —
 * 파일 권한 0600·open 공유 검사 — 이 그대로 그 모듈을 본다.)
 */
export function openSqlite(db, opts = {}) {
  attempt.getStore()?.push(db);
  // 파일 권한은 PRAGMA(첫 쓰기) 전에(DB2611-01). ⚠ wal:false(ipam.db — 외부 프로그램이 직접 읽는 공유 파일)는 건드리지 않는다 —
  //   그 파일의 권한은 외부 리더 계약이다(ipam/db.js 가 스스로 정한다).
  if (opts.wal !== false) {
    let loc = null;
    try { loc = typeof db.location === 'function' ? db.location() : null; } catch { loc = null; }
    chmodDbFiles(loc);
  }
  try { applyStdPragmas(db, opts); } catch (e) { try { db.close(); } catch { /* */ } throw e; }
  return db;
}

/** fn 을 한 번 실행하고, 던지면 그 안에서 `openSqlite` 로 연 핸들을 닫은 뒤 다시 던진다. */
export async function withOpenCleanup(fn) {
  const opened = [];
  try { return await attempt.run(opened, fn); }
  catch (e) { for (const db of opened) { try { db.close(); } catch { /* 이미 닫힘 */ } } throw e; }
}

/** 잠금 오류면 waitMs 기다렸다 다시(최대 tries 회). 잠금이 아닌 오류·마지막 시도는 그대로 던진다. */
export async function retryOnLock(fn, { tries = 5, waitMs = 3_000, tag = 'sqlite' } = {}) {
  for (let i = 1; ; i++) {
    try { return await withOpenCleanup(fn); } catch (e) {
      if (i >= tries || !isSqliteLockError(e)) throw e;
      console.warn(`[${tag}] SQLite 잠금(${e.message}) — ${Math.round(waitMs / 1000)}초 뒤 다시 엽니다(${i}/${tries})`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

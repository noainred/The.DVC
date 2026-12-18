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
 *     ⚠ v3.86.1 정정: WAL 전환이 **다른 연결의 전환과 겹치면** busy_timeout 이 기다려 주지 않는다(교착 회피로 즉시 SQLITE_BUSY) —
 *     `applyStdPragmas` 가 같은 시한(busy_timeout) 안에서 SQLite 의 잠금 대기로 기다렸다 다시 한다(아래 주석).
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
import { offloadWal } from './walCheckpointer.js';
import { inCollectWorker, WORKER_READONLY_CODE } from './workerMode.js';

const attempt = new AsyncLocalStorage();

/** SQLITE_BUSY(5)·SQLITE_LOCKED(6) 또는 그 문구. */
export function isSqliteLockError(e) {
  const code = e && (e.errcode ?? e.errno);
  return code === 5 || code === 6 || /database is (locked|busy)|SQLITE_(BUSY|LOCKED)/i.test(String(e?.message || ''));
}

/**
 * 표준 PRAGMA 묶음(WAL + NORMAL + busy_timeout) — busy_timeout 을 먼저. 잠금 오류만 던진다.
 *
 * v3.86.1: 롤백 저널 파일을 WAL 로 바꾸는 순간이 겹치면(두 프로세스가 같은 순간 처음 연다 · 빈 새 파일 포함) SQLite 는 교착을 피하려고 진 쪽에
 *   busy 처리기를 부르지 않고 곧바로 SQLITE_BUSY 를 준다 — busy_timeout 이 지켜 주지 않는다(실측 0~1ms 에 실패 · 120회 중 22회. 전환은 읽기
 *   트랜잭션을 연 채 쓰기로 올리므로, 다른 연결이 쓰기 예약 잠금을 쥐고 있으면 기다리지 않는다). v3.76.1 · v3.78.0 릴리스 실행이 이 경합
 *   (periodicBackup3590 ⑭)으로 실패했다.
 *   고친 방법 — **'전환할 수 있는가' 는 전환 자체로만 확인하고, 그 사이는 잠금을 아는 짧은 조각으로 기다린다**: 곧바로 BUSY 면 `BEGIN IMMEDIATE`
 *   (잠금 없이 시작하는 쓰기 트랜잭션 — 교착 회피 대상이 아니라 busy 처리기가 기다린다)로 최대 한 조각(WAL_SLICE_MS) 기다리고, 얻었으면 곧바로
 *   ROLLBACK 하고, 얻었든 못 얻었든 전환을 다시 한다. 모든 문장의 busy_timeout 은 min(조각, 남은 시간) 이고 전체 시한은 **busy_timeout 한 번**이다
 *   (끝나면 원래 값으로 되돌린다). 시한까지 못 바꾸면 잠금 오류를 그대로 던져 예전처럼 호출부의 재시도(createLockRetry 30초 · retryOnLock)로 간다.
 *   시한 0 이면 다시 하지 않는다 · 잠금이 아닌 오류는 예전처럼 폴백 · BEGIN 의 잠금이 아닌 오류(읽기 전용 등)는 원래 잠금 오류로.
 *   세 번 다시 짠 까닭(반증 16 · 17 · 18회차) — 셋 다 '무엇을 · 언제까지 기다릴지' 를 우리가 짐작한 탓이었다:
 *    · 우리가 쉬며 다시 하기(예산 = busy_timeout): 다시 하는 문장도 busy_timeout 을 통째로 기다려 최대 2배(K1 — 0ms → 3 · 6초).
 *      v3.81 의 main 판(다른 세션이 따로 고친 '20ms 씩 쉬며 다시 하기 · busy_timeout 그대로')도 같은 구조라 K1 을 가졌다 — 쓰기 예약 2.99초 뒤
 *      공유 잠금이 이어지면 5,974ms 동기 대기(조각 판 3,000ms · 실측). v3.86.1 에서 이 판으로 바꿨다.
 *    · 예산 1초: 이긴 쪽의 전환이 느린 디스크(fsync 약 250ms 이상)에서 1초를 넘으면 원래 증상(L1).
 *    · 쓰기 예약 잠금이 풀릴 때까지 BEGIN IMMEDIATE 한 번(시한 전체): 이긴 쪽이 전환을 끝내 파일이 WAL 이 되면 그 BEGIN 은 이긴 쪽의 **WAL 쓰기**를
 *      기다린다 — 전환은 쓰기 잠금 없이 끝나는데도(D1 — 이긴 쪽이 곧바로 5초 쓰면 3초 뒤 잠금 오류 · 이미 'wal'). 또 첫 전환이 busy 대기로 쓴 시간을
 *      빼지 않는 변이를 시험이 못 잡았다(D2).
 *   달라진 대기: 다른 연결이 롤백 저널 파일의 쓰기 예약 잠금을 오래 쥔 경우 예전 0ms(즉시 실패) → 최대 busy_timeout 동기 대기. 쓰는 연결을 busy_timeout
 *   만큼 기다리는 것은 다른 모든 쓰기의 약속과 같고, 그 최악(시도당 busy_timeout)은 main 에서 배타 · 공유 잠금을 쥔 연결이 있을 때와 같다.
 */
const WAL_SLICE_MS = 100;   // 한 조각 — 파일이 다른 쪽 손에 WAL 로 바뀐 것을 이 안에 알아챈다(전환을 다시 해 본다)
export function applyStdPragmas(db, { busyMs = 3000, wal = true } = {}) {
  const ms = Math.max(0, Math.floor(Number(busyMs) || 0));
  db.exec(`PRAGMA busy_timeout=${ms};`);
  if (!wal) return;
  const until = performance.now() + ms;   // 단조 시계 — 벽시계가 움직여도 시한이 늘거나 줄지 않게 · 첫 전환이 기다린 시간도 여기서 빠진다
  const maxRounds = 8 + 2 * Math.ceil(ms / WAL_SLICE_MS);   // 잠금이 곧바로 풀렸다 다시 잡히기를 되풀이하는 병적인 경우에도 헛돌지 않게
  let shortened = false;
  const slice = () => { db.exec(`PRAGMA busy_timeout=${Math.max(1, Math.floor(Math.min(WAL_SLICE_MS, until - performance.now())))};`); shortened = true; };
  try {
    for (let round = 1; ; round += 1) {
      try { db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;'); return; }
      catch (e) {
        if (!isSqliteLockError(e)) return;   // 구버전 폴백
        if (until - performance.now() < 1 || round >= maxRounds) throw e;
        slice();
        // 쥔 쪽이 놓을 때까지 SQLite 가 최대 한 조각 기다린다. 못 얻어도(조각 끝 · 파일이 WAL 이 되어 이긴 쪽의 쓰기를 기다리는 중) 전환을 다시 해 본다
        let got = false;
        try { db.exec('BEGIN IMMEDIATE'); got = true; } catch (e2) { if (!isSqliteLockError(e2)) throw e; }
        if (got) { try { db.exec('ROLLBACK'); } catch { throw e; } }   // 트랜잭션을 쥔 채 지나가지 않는다(던지면 openSqlite 가 핸들을 닫는다)
        slice();   // 다시 하는 전환도 한 조각 · 남은 시간까지만(최소 1ms)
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
  // 수집 작업자는 DB 를 열지 않는다(이력 · 판정 적재는 포탈 — collectWorker/CLAUDE.md). Node 권한 모델은 node:sqlite 를 막지 않는다(Node 22 실측) —
  //   그래서 여기서 닫고 던진다. PRAGMA(첫 쓰기) · WAL 전환 전이다. 작업자가 싣는 모듈에 `new DatabaseSync` 가 없다는 것은 소스 스윕이 따로 고정한다
  //   (핸들 생성은 호출부에 있어 여기서는 파일이 이미 만들어진 뒤다 — collectWorkerReadonly 시험).
  if (inCollectWorker()) {
    try { db.close(); } catch { /* */ }
    throw Object.assign(new Error('수집 작업자는 DB 를 열지 않습니다 — 적재는 포탈이 합니다'), { code: WORKER_READONLY_CODE });
  }
  attempt.getStore()?.push(db);
  // 파일 권한은 PRAGMA(첫 쓰기) 전에(DB2611-01). ⚠ wal:false(ipam.db — 외부 프로그램이 직접 읽는 공유 파일)는 건드리지 않는다 —
  //   그 파일의 권한은 외부 리더 계약이다(ipam/db.js 가 스스로 정한다).
  if (opts.wal !== false) {
    let loc = null;
    try { loc = typeof db.location === 'function' ? db.location() : null; } catch { loc = null; }
    chmodDbFiles(loc);
  }
  try { applyStdPragmas(db, opts); } catch (e) { try { db.close(); } catch { /* */ } throw e; }
  // v3.80: 오래 사는 DB 파일은 WAL 체크포인트(fsync)를 워커 스레드로(util/walCheckpointer.js 머리말 — 대량 쓰기 뒤 COMMIT 이 디스크를 1초 넘게 기다렸다).
  //   ⚠ 수명 중 지우거나 다시 만드는 파일(기간 파일 등)에는 켜지 말 것(같은 머리말 ⚠).
  if (opts.walWorker === true && opts.wal !== false) {
    let loc = null;
    try { loc = typeof db.location === 'function' ? db.location() : null; } catch { loc = null; }
    offloadWal(db, loc);
  }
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

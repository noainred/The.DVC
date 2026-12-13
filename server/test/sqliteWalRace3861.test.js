import './_isolateConfig.js';
/**
 * v3.86.1 — 롤백 저널 파일을 두 프로세스가 같은 순간 처음 열 때 WAL 전환 경합(util/sqliteOpen.js applyStdPragmas).
 *
 * 무엇이 깨졌나: `PRAGMA journal_mode=WAL` 은 읽기 트랜잭션을 연 채 쓰기 잠금으로 올린다. 그때 다른 연결이 쓰기 예약 잠금을 쥐고 있으면
 *   SQLite 는 교착을 피하려고 busy 처리기 없이 곧바로 SQLITE_BUSY 를 준다 — busy_timeout 이 지켜 주지 않는다(장벽으로 맞춘 재현 120회 중
 *   22회 · 0~1ms 에 실패). 그 모듈은 잠금이면 30초 뒤 다시 열 뿐이라 그동안 저장이 꺼졌고, 시험 periodicBackup3590 ⑭ 가 v3.76.1 · v3.78.0
 *   릴리스 실행을 막았다.
 * 고친 방법: '전환할 수 있는가' 는 전환 자체로만 확인한다 — 곧바로 BUSY 면 `BEGIN IMMEDIATE`(잠금 없이 시작 — busy 처리기가 기다린다)로
 *   최대 한 조각(100ms) 기다리고(얻으면 곧바로 ROLLBACK) 전환을 다시 한다. 모든 문장의 busy_timeout 은 min(조각, 남은 시간) · 전체는 busy_timeout 한 번.
 * 고정하는 것
 *  ① 쥔 쪽이 시한 안에 놓으면 연다 — 반증 17회차 L1(이긴 쪽 전환이 느린 디스크에서 1초를 넘김: 1초 예산 판은 실패)도 · 트랜잭션을 남기지 않는다 ·
 *     줄인 busy_timeout 은 원래 값으로.
 *  ② 끝내 못 얻으면 잠금 오류를 그대로 던진다(삼키지 않는다) · 대기는 busy_timeout 한 번 — 반증 16회차 K1(처음 판은 다시 하는 문장도
 *     busy_timeout 을 통째로 기다려 3 · 6초) · 시한 0 이면 다시 하지 않는다.
 *  ③ 잠금이 곧바로 다시 잡히기를 되풀이해도 헛돌지 않는다(시도 횟수 상한).
 *  ⑦ 반증 18회차 D1 — 이긴 쪽이 전환을 끝내 파일이 WAL 이 된 뒤 곧바로 길게 쓰면, 그 쓰기를 기다리지 않고 조각 안에 다시 전환해 연다
 *     (BEGIN IMMEDIATE 한 번으로 시한까지 기다린 판은 이긴 쪽의 WAL 쓰기를 기다리다 잠금 오류 — 그 연결은 이미 'wal' 이었다).
 *     D2 — 첫 전환이 busy 대기로 쓴 시간도 시한에서 빠진다(전체가 busy_timeout 한 번).
 *  ④ 잠금이 아닌 오류는 예전처럼 구버전 폴백 · BEGIN IMMEDIATE 가 잠금이 아닌 오류면 원래 잠금 오류 · wal:false 는 전환하지 않는다.
 *  ⑤ 실제 SQLite — 다른 프로세스가 쓰기 예약 잠금을 1.5초 쥐었다 놓으면 연다(흉내가 아닌 진짜 잠금 대기) · 끝내 놓지 않으면 시한에 던진다.
 *  ⑥ 실제 두 프로세스가 장벽으로 맞춰 같은 순간 처음 열어도 둘 다 열고 WAL 이 된다(여러 번 — 부하 아래에서는 수정 전 판본도 가끔 통과한다 ·
 *     확정적으로 막는 것은 ① · ⑤).
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { openRawDb } from './_rawDb.js';

const SQ = await import('../src/util/sqliteOpen.js');
const SQ_URL = new URL('../src/util/sqliteOpen.js', import.meta.url).href;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'walrace3861-'));
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const lockErr = () => Object.assign(new Error('database is locked'), { errcode: 5 });
const CELL = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms) => { if (ms > 0) Atomics.wait(CELL, 0, 0, Math.ceil(ms)); };
/**
 * 흉내 연결 — 다른 연결 하나가 쓰기 예약 잠금을 reservedMs 까지, 그 뒤 공유 잠금을 sharedMs 까지 쥔다(만든 때부터).
 *  · journal_mode: 쓰기 예약 잠금이 잡혀 있으면 **기다리지 않고** 곧바로 err()(교착 회피) · 공유 잠금만 남았으면 busy 처리기처럼 지금 busy_timeout 만큼
 *    기다리고(배타 잠금 대기) 그래도 남아 있으면 잠금 오류. immediate 번째 시도까지는 잠금이 곧바로 다시 잡힌 것처럼 늘 곧바로 err().
 *    firstWaitMs 면 첫 시도는 그만큼(최대 지금 busy_timeout) busy 처리기로 기다린 뒤 곧바로 err()(배타 잠금이 풀리자마자 다른 연결이 쓰기 예약 — D2).
 *  · BEGIN IMMEDIATE: 잠금 없이 시작 — busy 처리기처럼 쓰기 잠금이 풀릴 때까지(최대 지금 busy_timeout) 기다린다 · beginErr 면 그 오류.
 *    beginWaitMs 면 매번 그만큼 기다린 뒤 얻는다(여러 연결이 짧게 쓰기를 되풀이 — immediate 와 함께).
 *    beginMs(기본 reservedMs)는 그 쓰기 잠금이 풀리는 때 — reservedMs 보다 크면 '이긴 쪽이 WAL 로 바꾼 뒤 곧바로 길게 쓴다'(D1: 전환은 되지만 BEGIN 은 기다린다).
 */
function fakeDb({ reservedMs = 0, sharedMs = 0, immediate = 0, err = lockErr, beginErr = null, beginMs = reservedMs, firstWaitMs = 0, beginWaitMs = 0 } = {}) {
  const calls = [];
  const waits = [];   // 잠금을 기다릴 수 있는 문장마다 그때의 busy_timeout · 시각(만든 때부터)
  const t0 = performance.now();
  let busy = 0;
  let jmN = 0;
  const db = {
    calls, waits, inTx: false, t0,
    exec(sql) {
      calls.push(sql);
      const m = /^PRAGMA busy_timeout=(\d+);$/.exec(sql);
      if (m) { busy = Number(m[1]); return; }
      const now = () => performance.now() - t0;
      if (/journal_mode/.test(sql) || sql === 'BEGIN IMMEDIATE') waits.push({ sql: sql.slice(0, 16), busy, at: Math.round(now() * 10) / 10 });
      if (/journal_mode/.test(sql)) {
        jmN += 1;
        if (jmN === 1 && firstWaitMs > 0) { sleep(Math.min(busy, firstWaitMs)); throw err(); }
        if (jmN <= immediate || now() < reservedMs) throw err();
        if (now() < sharedMs) { sleep(Math.min(busy, sharedMs - now())); if (now() < sharedMs) throw lockErr(); }
        return;
      }
      if (sql === 'BEGIN IMMEDIATE') {
        if (beginErr) throw beginErr();
        if (beginWaitMs > 0) sleep(Math.min(busy, beginWaitMs));   // 다른 연결들이 잠깐씩 쓰기 예약을 쥐었다 놓기를 되풀이(얻기까지 매번 이만큼)
        if (now() < beginMs) { sleep(Math.min(busy, beginMs - now())); if (now() < beginMs) throw lockErr(); }
        db.inTx = true; return;
      }
      if (sql === 'ROLLBACK') { db.inTx = false; return; }
      throw new Error(`흉내에 없는 문장: ${sql}`);
    },
  };
  return db;
}
const busyVals = (db) => db.calls.map((s) => /^PRAGMA busy_timeout=(\d+);$/.exec(s)).filter(Boolean).map((m) => Number(m[1]));
const jm = (db) => db.calls.filter((s) => /journal_mode/.test(s)).length;
const begins = (db) => db.calls.filter((s) => s === 'BEGIN IMMEDIATE').length;
// 시한(busyMs) 약속: 잠금을 기다릴 수 있는 모든 문장의 busy_timeout 이 그 순간 남은 시간 안(5ms 여유 · 최소 1ms) — 끝에서 한 조각을 넘겨 기다리지 않는다
const overDeadline = (db, busyMs) => db.waits.filter((w) => w.busy > Math.max(1, busyMs - w.at) + 5);
const timed = (fn) => { const t = performance.now(); let e = null; try { fn(); } catch (x) { e = x; } return { e, ms: performance.now() - t }; };

test('① 쥔 쪽이 시한 안에 놓으면 연다(반증 17회차 L1 포함) · 트랜잭션을 남기지 않는다 · busy_timeout 을 되돌린다', { timeout: 30_000 }, () => {
  const a = fakeDb({ reservedMs: 300 });
  const ra = timed(() => SQ.applyStdPragmas(a, { busyMs: 3000 }));
  assert.equal(ra.e, null, `300ms 뒤 놓으면 연다 — ${ra.e?.message}`);
  assert.equal(a.calls[0], 'PRAGMA busy_timeout=3000;', 'busy_timeout 이 먼저(단독)');
  assert.ok(jm(a) >= 2 && jm(a) <= 8, `조각마다 전환을 다시 해 본다 — ${jm(a)}회`);
  assert.equal(a.calls.filter((x) => x === 'ROLLBACK').length, 1, '얻은 잠금은 곧바로 놓는다(한 번 얻었다)');
  assert.ok(a.calls.lastIndexOf('ROLLBACK') > a.calls.lastIndexOf('BEGIN IMMEDIATE'));
  assert.equal(a.inTx, false, '트랜잭션을 쥔 채 지나가지 않는다');
  assert.equal(a.calls.at(-1), 'PRAGMA busy_timeout=3000;', '줄인 busy_timeout 을 원래 값으로 되돌린다');
  assert.ok(busyVals(a).slice(1, -1).every((v) => v >= 1 && v <= 100), `기다리는 동안의 busy_timeout 은 한 조각(≤ 100ms) — ${busyVals(a)}`);
  assert.ok(ra.ms >= 280 && ra.ms < 2500, `쥔 쪽이 놓을 때까지만 — ${ra.ms.toFixed(1)}ms`);

  // 반증 19회차 A3: 시한 끝 무렵(2.85초)에 놓아도 연다 — 시도 횟수 상한이 정당한 대기를 먼저 끊지 않는다(조각 약 29번)
  const late = fakeDb({ reservedMs: 2850 });
  const rlate = timed(() => SQ.applyStdPragmas(late, { busyMs: 3000 }));
  assert.equal(rlate.e, null, `시한 안이면 상한에 걸리지 않고 연다 — ${rlate.e?.message} · 전환 ${jm(late)}회 · ${rlate.ms.toFixed(0)}ms`);
  assert.equal(late.inTx, false);
  // 같은 까닭 — 쓰기가 잦아 회차마다 반 조각(50ms)씩만 기다리고 전환은 곧바로 다시 막혀도, 시한(3초) 전 2.5초에 풀리면 연다(상한은 헛돌기만 끊는다)
  const churn = fakeDb({ immediate: 50, beginWaitMs: 50 });
  const rch = timed(() => SQ.applyStdPragmas(churn, { busyMs: 3000 }));
  assert.equal(rch.e, null, `반 조각씩 기다리는 회차는 시한 전에 상한에 걸리지 않는다 — ${rch.e?.message} · 전환 ${jm(churn)}회 · ${rch.ms.toFixed(0)}ms`);
  assert.equal(churn.inTx, false);

  // L1: 이긴 쪽의 전환이 느린 디스크에서 1.5초 걸렸다 — 1초 예산 판(1315100b1)은 여기서 실패했다
  const l1 = fakeDb({ reservedMs: 1500 });
  const rl = timed(() => SQ.applyStdPragmas(l1, { busyMs: 3000 }));
  assert.equal(rl.e, null, `1.5초 뒤 놓아도 busy_timeout(3초) 안이면 연다 — ${rl.e?.message}`);
  assert.ok(rl.ms >= 1400, `${rl.ms.toFixed(1)}ms`);
  assert.equal(l1.inTx, false);
  assert.equal(l1.calls.at(-1), 'PRAGMA busy_timeout=3000;');
});

test('② 끝내 못 얻으면 잠금 오류를 그대로 · 대기는 busy_timeout 한 번(반증 16회차 K1) · 시한 0 이면 다시 하지 않는다', { timeout: 30_000 }, () => {
  const big = fakeDb({ reservedMs: Infinity });
  const rb = timed(() => SQ.applyStdPragmas(big, { busyMs: 1000 }));
  assert.ok(rb.e && SQ.isSqliteLockError(rb.e), '시한을 넘으면 잠금 오류를 그대로 던진다(삼키지 않는다)');
  assert.ok(rb.ms >= 950 && rb.ms < 1800, `busy_timeout(1초) 한 번만 — ${rb.ms.toFixed(1)}ms`);
  assert.ok(jm(big) >= 2 && jm(big) <= 40, `조각마다 다시 해 보되 헛돌지 않는다 — ${jm(big)}회`);
  assert.ok(busyVals(big).slice(1, -1).every((v) => v >= 1 && v <= 100), `모든 문장이 한 조각까지만 — ${busyVals(big).slice(0, 6)}…`);
  assert.equal(big.inTx, false);
  assert.equal(big.calls.at(-1), 'PRAGMA busy_timeout=1000;', '던질 때도 되돌린다');

  // K1(res_then_shared): 쓰기 예약 잠금은 700ms 에 놓지만 공유 잠금을 더 쥔다 — 다시 하는 전환의 배타 잠금 대기도 남은 시간(약 300ms)까지만
  const k1 = fakeDb({ reservedMs: 700, sharedMs: 5000 });
  const rk = timed(() => SQ.applyStdPragmas(k1, { busyMs: 1000 }));
  assert.ok(rk.e && SQ.isSqliteLockError(rk.e));
  assert.ok(rk.ms >= 950 && rk.ms < 1500, `전체가 busy_timeout(1초) 한 번 — 처음 판은 이 경우 busy_timeout 을 통째로 한 번 더 기다렸다(1.7초) — ${rk.ms.toFixed(1)}ms`);
  const second = k1.calls.findIndex((s, i) => /journal_mode/.test(s) && k1.calls.slice(0, i).some((x) => /journal_mode/.test(x)));
  const busyAtRetry = Number(/=(\d+);$/.exec(k1.calls.slice(0, second).filter((x) => /^PRAGMA busy_timeout=/.test(x)).at(-1))[1]);
  assert.ok(busyAtRetry <= 100, `다시 하는 전환의 busy_timeout 은 한 조각 — ${busyAtRetry}ms(${busyVals(k1)})`);
  assert.equal(k1.calls.at(-1), 'PRAGMA busy_timeout=1000;');

  const b = fakeDb({ reservedMs: Infinity });
  const r80 = timed(() => SQ.applyStdPragmas(b, { busyMs: 80 }));
  assert.ok(r80.e && SQ.isSqliteLockError(r80.e));
  assert.ok(r80.ms >= 75 && r80.ms < 1500, `시한(80ms)만큼만 — ${r80.ms.toFixed(1)}ms`);

  assert.deepEqual(overDeadline(big, 1000), [], '모든 문장의 잠금 대기가 남은 시간 안');
  assert.deepEqual(overDeadline(k1, 1000), []);
  // 조각이 남은 시간을 넘지 않는다(끝 무렵 — 250ms 면 세 번째 조각은 약 50ms 여야 한다)
  const tight = fakeDb({ reservedMs: Infinity });
  assert.throws(() => SQ.applyStdPragmas(tight, { busyMs: 250 }), (e) => SQ.isSqliteLockError(e));
  assert.deepEqual(overDeadline(tight, 250), [], `시한 끝에서 한 조각을 통째로 더 기다리지 않는다 — ${JSON.stringify(tight.waits)}`);

  const c = fakeDb({ reservedMs: Infinity });
  assert.throws(() => SQ.applyStdPragmas(c, { busyMs: 0 }), (e) => SQ.isSqliteLockError(e));
  assert.equal(jm(c), 1, 'busy_timeout 0 — 기다리지 않는 설정이면 다시 하지 않는다');
  assert.equal(begins(c), 0);
});

test('③ 잠금이 곧바로 다시 잡히기를 되풀이해도 헛돌지 않는다', { timeout: 30_000 }, () => {
  const two = fakeDb({ immediate: 2 });
  SQ.applyStdPragmas(two, { busyMs: 3000 });
  assert.equal(jm(two), 3, '두 번 다시 잡혀도 세 번째에 연다');
  assert.equal(two.inTx, false);
  const inf = fakeDb({ immediate: Infinity });
  const r = timed(() => SQ.applyStdPragmas(inf, { busyMs: 3000 }));
  assert.ok(r.e && SQ.isSqliteLockError(r.e));
  assert.ok(jm(inf) >= 2 && jm(inf) <= 80, `시도 횟수에 상한 — ${jm(inf)}회`);
  assert.ok(r.ms < 1000, `헛돌며 시한을 다 쓰지 않는다 — ${r.ms.toFixed(1)}ms`);
  assert.equal(inf.inTx, false);
  assert.equal(inf.calls.at(-1), 'PRAGMA busy_timeout=3000;');
});

test('⑦ 반증 18회차 D1 — 파일이 WAL 이 된 뒤 이긴 쪽이 길게 써도 기다리지 않고 연다 · D2 — 첫 전환이 기다린 시간도 시한에서 뺀다', { timeout: 30_000 }, () => {
  const d1 = fakeDb({ reservedMs: 300, beginMs: 5000 });
  const r1 = timed(() => SQ.applyStdPragmas(d1, { busyMs: 3000 }));
  assert.equal(r1.e, null, `이긴 쪽이 WAL 로 바꿨으면 그 쓰기를 기다리지 않고 연다 — ${r1.e?.message}`);
  assert.ok(r1.ms < 1000, `한두 조각 안에 — ${r1.ms.toFixed(1)}ms(BEGIN 한 번으로 기다린 판은 3초 뒤 잠금 오류)`);
  assert.equal(d1.inTx, false);
  assert.equal(d1.calls.at(-1), 'PRAGMA busy_timeout=3000;');

  const d2 = fakeDb({ firstWaitMs: 600, reservedMs: Infinity });
  const r2 = timed(() => SQ.applyStdPragmas(d2, { busyMs: 1000 }));
  assert.ok(r2.e && SQ.isSqliteLockError(r2.e));
  assert.ok(r2.ms >= 950 && r2.ms < 1350, `첫 전환의 600ms 를 포함해 전체가 busy_timeout(1초) 한 번 — ${r2.ms.toFixed(1)}ms(빼지 않으면 1.6초)`);
  assert.equal(d2.calls.at(-1), 'PRAGMA busy_timeout=1000;');
  assert.deepEqual(overDeadline(d2, 1000), [], `첫 전환이 쓴 600ms 뒤의 문장들도 남은 시간 안 — ${JSON.stringify(d2.waits.slice(0, 4))}`);
});

test('④ 잠금이 아닌 오류는 구버전 폴백 · BEGIN IMMEDIATE 의 잠금이 아닌 오류는 원래 잠금 오류로 · wal:false 는 전환하지 않음', () => {
  const d = fakeDb({ reservedMs: Infinity, err: () => new Error('near "WAL": syntax error') });
  assert.doesNotThrow(() => SQ.applyStdPragmas(d, { busyMs: 3000 }));
  assert.equal(jm(d), 1, '잠금이 아니면 다시 하지 않는다');
  assert.equal(begins(d), 0);

  const ro = fakeDb({ reservedMs: Infinity, beginErr: () => Object.assign(new Error('attempt to write a readonly database'), { errcode: 8 }) });
  assert.throws(() => SQ.applyStdPragmas(ro, { busyMs: 3000 }), (e) => SQ.isSqliteLockError(e), '원래의 잠금 오류를 던진다(호출부의 잠금 재시도로)');
  assert.equal(begins(ro), 1, '잠금이 아닌 BEGIN 오류는 삼키고 돌지 않는다 — 곧바로(반증 19회차 A5)');
  assert.equal(ro.inTx, false);
  assert.equal(ro.calls.at(-1), 'PRAGMA busy_timeout=3000;');

  const e = fakeDb();
  SQ.applyStdPragmas(e, { busyMs: 3000, wal: false });
  assert.deepEqual(e.calls, ['PRAGMA busy_timeout=3000;']);
});

function rollbackDb(dir) {
  const d = fs.mkdtempSync(path.join(TMP, dir));
  const f = path.join(d, 'x.db');
  const od = openRawDb(f);   // 옛 판 · 외부 도구가 만든 파일 — 롤백 저널(기본 delete)
  od.exec('CREATE TABLE t (a INTEGER); INSERT INTO t VALUES (1);');
  assert.equal(od.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
  od.close();
  return { d, f };
}
// 다른 프로세스가 쓰기 예약 잠금을 holdMs 쥐었다가 놓는다('H' 를 알린 뒤). thenWalWriteMs 면 놓은 뒤 곧바로 WAL 로 바꾸고 그만큼 길게 쓴다(D1)
// 반증 19회차 T1: 보유 쪽도 busy_timeout 을 건다 — 0 이면(node:sqlite 기본) 여는 쪽이 공유 잠금을 잠깐 쥔 순간의 COMMIT(배타 잠금 필요)이 곧바로 SQLITE_BUSY 로
//   죽어 종료 코드 1(약 2,900 커밋에 1번). T2: 쓰기 전에 정말 WAL 인지 확인한다 — 전환이 여는 쪽과 겹쳐 실패한 채 롤백 모드로 쓰면 D1 의 전제가 아니다(종료 코드 7).
function holder(file, holdMs, thenWalWriteMs = 0) {
  const code = `import { DatabaseSync } from 'node:sqlite';
    const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    const db = new DatabaseSync(${JSON.stringify(file)});
    db.exec('PRAGMA busy_timeout=3000;');
    db.exec('BEGIN IMMEDIATE; INSERT INTO t VALUES (2);');
    process.stdout.write('H\\n');
    sleep(${Number(holdMs)});
    db.exec('COMMIT');
    if (${Number(thenWalWriteMs)} > 0) {
      let mode = '';
      for (let i = 0; i < 200 && mode !== 'wal'; i += 1) {   // 전환이 여는 쪽의 탐침과 겹치면 곧바로 BUSY — 될 때까지(진 쪽이 먼저 바꿨으면 그대로 'wal')
        try { mode = db.prepare('PRAGMA journal_mode=WAL').get().journal_mode; } catch { sleep(5); }
      }
      if (mode !== 'wal') process.exit(7);
      db.exec('BEGIN IMMEDIATE; INSERT INTO t VALUES (3);');
      if (db.prepare('PRAGMA journal_mode').get().journal_mode !== 'wal') process.exit(7);
      sleep(${Number(thenWalWriteMs)});
      db.exec('COMMIT');
    }
    db.close();`;
  const ch = spawn(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', code], { timeout: 30_000 });
  let o = '';
  let heldFn; const held = new Promise((r) => { heldFn = r; });
  ch.stdout.on('data', (x) => { o += x; if (o.includes('H\n')) heldFn(); });
  const done = new Promise((resolve) => ch.on('close', (codeN) => { heldFn(); resolve(codeN); }));
  return { held, done };
}

test('⑤ 실제 SQLite — 다른 프로세스가 쓰기 예약 잠금을 1.5초 쥐었다 놓으면 연다 · 놓지 않으면 시한에 던진다 · 놓고 곧바로 WAL 로 길게 써도 연다(D1)', { timeout: 60_000 }, async () => {
  const { f } = rollbackDb('h-');
  const h = holder(f, 1500);
  await h.held;
  const db = new DatabaseSync(f);
  const r = timed(() => SQ.openSqlite(db));
  try {
    assert.equal(r.e, null, `쥔 쪽이 놓을 때까지 기다려 연다 — ${r.e?.message}`);
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    assert.equal(db.isTransaction, false, '트랜잭션을 남기지 않는다');
    assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout, 3000, 'busy_timeout 을 되돌린다');
    assert.ok(r.ms >= 1000, `수정 전에는 0~1ms 에 SQLITE_BUSY — ${r.ms.toFixed(1)}ms`);
  } finally { try { db.close(); } catch { /* openSqlite 가 이미 닫음 */ } }
  assert.equal(await h.done, 0);

  const g = rollbackDb('g-');
  const h2 = holder(g.f, 2500);
  await h2.held;
  const db2 = new DatabaseSync(g.f);
  const r2 = timed(() => SQ.openSqlite(db2, { busyMs: 800 }));
  assert.ok(r2.e && SQ.isSqliteLockError(r2.e), '시한 안에 놓지 않으면 잠금 오류(호출부의 잠금 재시도로)');
  assert.ok(r2.ms >= 700 && r2.ms < 2500, `busy_timeout(0.8초) 한 번 — ${r2.ms.toFixed(1)}ms`);
  assert.equal(await h2.done, 0);

  // D1(실제): 쥔 쪽이 300ms 뒤 놓고 곧바로 WAL 로 바꿔 2.5초 쓴다 — 그 쓰기를 기다리지 않고 연다
  const w = rollbackDb('w-');
  const h3 = holder(w.f, 300, 2500);
  await h3.held;
  const db3 = new DatabaseSync(w.f);
  const r3 = timed(() => SQ.openSqlite(db3));
  try {
    assert.equal(r3.e, null, `${r3.e?.message}`);
    assert.equal(db3.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    assert.equal(db3.isTransaction, false);
    assert.ok(r3.ms < 1500, `이긴 쪽의 쓰기(2.5초)를 기다리지 않는다 — ${r3.ms.toFixed(1)}ms`);
  } finally { try { db3.close(); } catch { /* */ } }
  assert.equal(await h3.done, 0);
});

// 자식: 모듈을 불러 놓고 'R' 을 알린 뒤 go 파일이 생길 때까지 돌다가 같은 순간 openSqlite
function child(file, go) {
  const code = `import fs from 'node:fs'; import { DatabaseSync } from 'node:sqlite';
    const { openSqlite } = await import(${JSON.stringify(SQ_URL)});
    process.stdout.write('R\\n');
    while (!fs.existsSync(${JSON.stringify(go)})) { /* 장벽 */ }
    let out;
    try {
      const db = openSqlite(new DatabaseSync(${JSON.stringify(file)}));
      db.exec('CREATE TABLE IF NOT EXISTS t2 (a INTEGER)');
      out = { ok: true, mode: db.prepare('PRAGMA journal_mode').get().journal_mode };
      db.close();
    } catch (e) { out = { ok: false, code: e.errcode, msg: String(e.message).slice(0, 80) }; }
    process.stdout.write(JSON.stringify(out) + '\\n');`;
  const ch = spawn(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', code], { timeout: 30_000 });
  let o = '';
  let readyFn; const ready = new Promise((r) => { readyFn = r; });
  ch.stdout.on('data', (x) => { o += x; if (o.includes('R\n')) readyFn(); });
  const done = new Promise((resolve) => ch.on('close', () => { readyFn(); resolve(o.trim().split('\n').pop()); }));
  return { ready, done };
}

test('⑥ 실제 두 프로세스가 같은 순간 롤백 저널 파일을 처음 열어도 둘 다 열고 WAL 이 된다(16회)', { timeout: 120_000 }, async () => {
  const bad = [];
  for (let i = 0; i < 16; i++) {
    const { d, f } = rollbackDb('r-');
    const go = path.join(d, 'go');
    const kids = [child(f, go), child(f, go)];
    await Promise.all(kids.map((k) => k.ready));
    fs.writeFileSync(go, '1');
    const res = (await Promise.all(kids.map((k) => k.done))).map((x) => { try { return JSON.parse(x); } catch { return { ok: false, raw: x }; } });
    if (!res.every((r) => r.ok && r.mode === 'wal')) bad.push({ i, res });
  }
  assert.deepEqual(bad, [], `같은 순간 처음 열어도 둘 다 연다 — ${JSON.stringify(bad).slice(0, 600)}`);
});

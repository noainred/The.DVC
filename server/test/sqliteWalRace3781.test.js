import './_isolateConfig.js';
/**
 * v3.78.1 — 롤백 저널 파일을 두 프로세스가 같은 순간 처음 열 때 WAL 전환 경합(util/sqliteOpen.js applyStdPragmas).
 *
 * 무엇이 깨졌나: `PRAGMA journal_mode=WAL` 은 읽기 트랜잭션을 연 채 쓰기 잠금으로 올린다. 그때 다른 연결이 쓰기 예약 잠금을 쥐고 있으면
 *   SQLite 는 교착을 피하려고 busy 처리기 없이 곧바로 SQLITE_BUSY 를 준다 — busy_timeout 이 지켜 주지 않는다(장벽으로 맞춘 재현 120회 중
 *   22회 · 0~1ms 에 실패). 그 모듈은 잠금이면 30초 뒤 다시 열 뿐이라 그동안 저장이 꺼졌고, 시험 periodicBackup3590 ⑭ 가 v3.76.1 · v3.78.0
 *   릴리스 실행을 막았다.
 * 고친 방법: 곧바로 BUSY 면 `BEGIN IMMEDIATE`(잠금 없이 시작 — busy 처리기가 기다린다)로 쥔 쪽이 끝날 때까지 기다렸다가 ROLLBACK 하고
 *   한 번 더 전환한다. 전체 대기는 busy_timeout 한 번.
 * 고정하는 것
 *  ① 쥔 쪽이 시한 안에 놓으면 연다 — 반증 17회차 L1(이긴 쪽 전환이 느린 디스크에서 1초를 넘김: 1초 예산 판은 실패)도 · 트랜잭션을 남기지 않는다 ·
 *     줄인 busy_timeout 은 원래 값으로.
 *  ② 끝내 못 얻으면 잠금 오류를 그대로 던진다(삼키지 않는다) · 대기는 busy_timeout 한 번 — 반증 16회차 K1(처음 판은 다시 하는 문장도
 *     busy_timeout 을 통째로 기다려 3 · 6초) · 시한 0 이면 다시 하지 않는다.
 *  ③ 잠금이 곧바로 다시 잡히기를 되풀이해도 헛돌지 않는다(시도 횟수 상한).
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

const SQ = await import('../src/util/sqliteOpen.js');
const SQ_URL = new URL('../src/util/sqliteOpen.js', import.meta.url).href;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'walrace3781-'));
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const lockErr = () => Object.assign(new Error('database is locked'), { errcode: 5 });
const CELL = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms) => { if (ms > 0) Atomics.wait(CELL, 0, 0, Math.ceil(ms)); };
/**
 * 흉내 연결 — 다른 연결 하나가 쓰기 예약 잠금을 reservedMs 까지, 그 뒤 공유 잠금을 sharedMs 까지 쥔다(만든 때부터).
 *  · journal_mode: 쓰기 예약 잠금이 잡혀 있으면 **기다리지 않고** 곧바로 err()(교착 회피) · 공유 잠금만 남았으면 busy 처리기처럼 지금 busy_timeout 만큼
 *    기다리고(배타 잠금 대기) 그래도 남아 있으면 잠금 오류. immediate 번째 시도까지는 잠금이 곧바로 다시 잡힌 것처럼 늘 곧바로 err().
 *  · BEGIN IMMEDIATE: 잠금 없이 시작 — busy 처리기처럼 쓰기 예약 잠금이 풀릴 때까지(최대 지금 busy_timeout) 기다린다 · beginErr 면 그 오류.
 */
function fakeDb({ reservedMs = 0, sharedMs = 0, immediate = 0, err = lockErr, beginErr = null } = {}) {
  const calls = [];
  const t0 = performance.now();
  let busy = 0;
  let jmN = 0;
  const db = {
    calls, inTx: false, t0,
    exec(sql) {
      calls.push(sql);
      const m = /^PRAGMA busy_timeout=(\d+);$/.exec(sql);
      if (m) { busy = Number(m[1]); return; }
      const now = () => performance.now() - t0;
      if (/journal_mode/.test(sql)) {
        jmN += 1;
        if (jmN <= immediate || now() < reservedMs) throw err();
        if (now() < sharedMs) { sleep(Math.min(busy, sharedMs - now())); if (now() < sharedMs) throw lockErr(); }
        return;
      }
      if (sql === 'BEGIN IMMEDIATE') {
        if (beginErr) throw beginErr();
        if (now() < reservedMs) { sleep(Math.min(busy, reservedMs - now())); if (now() < reservedMs) throw lockErr(); }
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
const timed = (fn) => { const t = performance.now(); let e = null; try { fn(); } catch (x) { e = x; } return { e, ms: performance.now() - t }; };

test('① 쥔 쪽이 시한 안에 놓으면 연다(반증 17회차 L1 포함) · 트랜잭션을 남기지 않는다 · busy_timeout 을 되돌린다', { timeout: 30_000 }, () => {
  const a = fakeDb({ reservedMs: 300 });
  const ra = timed(() => SQ.applyStdPragmas(a, { busyMs: 3000 }));
  assert.equal(ra.e, null, `300ms 뒤 놓으면 연다 — ${ra.e?.message}`);
  assert.equal(a.calls[0], 'PRAGMA busy_timeout=3000;', 'busy_timeout 이 먼저(단독)');
  assert.equal(jm(a), 2, '곧바로 BUSY 한 번 → 기다렸다 한 번 더');
  assert.equal(begins(a), 1);
  assert.ok(a.calls.indexOf('ROLLBACK') > a.calls.indexOf('BEGIN IMMEDIATE'), '얻은 잠금은 곧바로 놓는다');
  assert.equal(a.inTx, false, '트랜잭션을 쥔 채 지나가지 않는다');
  assert.equal(a.calls.at(-1), 'PRAGMA busy_timeout=3000;', '줄인 busy_timeout 을 원래 값으로 되돌린다');
  assert.ok(busyVals(a).slice(1, -1).every((v) => v >= 1 && v <= 3000), `기다리는 동안의 busy_timeout 은 남은 시간 — ${busyVals(a)}`);
  assert.ok(ra.ms >= 280 && ra.ms < 2500, `쥔 쪽이 놓을 때까지만 — ${ra.ms.toFixed(1)}ms`);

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
  assert.equal(jm(big), 1, '얻지 못했으면 전환을 다시 하지 않는다');
  assert.equal(big.inTx, false);
  assert.equal(big.calls.at(-1), 'PRAGMA busy_timeout=1000;', '던질 때도 되돌린다');

  // K1(res_then_shared): 쓰기 예약 잠금은 700ms 에 놓지만 공유 잠금을 더 쥔다 — 다시 하는 전환의 배타 잠금 대기도 남은 시간(약 300ms)까지만
  const k1 = fakeDb({ reservedMs: 700, sharedMs: 5000 });
  const rk = timed(() => SQ.applyStdPragmas(k1, { busyMs: 1000 }));
  assert.ok(rk.e && SQ.isSqliteLockError(rk.e));
  assert.ok(rk.ms >= 950 && rk.ms < 1500, `전체가 busy_timeout(1초) 한 번 — 처음 판은 이 경우 busy_timeout 을 통째로 한 번 더 기다렸다(1.7초) — ${rk.ms.toFixed(1)}ms`);
  const second = k1.calls.findIndex((s, i) => /journal_mode/.test(s) && k1.calls.slice(0, i).some((x) => /journal_mode/.test(x)));
  const busyAtRetry = Number(/=(\d+);$/.exec(k1.calls.slice(0, second).filter((x) => /^PRAGMA busy_timeout=/.test(x)).at(-1))[1]);
  assert.ok(busyAtRetry <= 400, `다시 하는 전환의 busy_timeout 은 남은 시간 — ${busyAtRetry}ms(${busyVals(k1)})`);
  assert.equal(k1.calls.at(-1), 'PRAGMA busy_timeout=1000;');

  const b = fakeDb({ reservedMs: Infinity });
  const r80 = timed(() => SQ.applyStdPragmas(b, { busyMs: 80 }));
  assert.ok(r80.e && SQ.isSqliteLockError(r80.e));
  assert.ok(r80.ms >= 75 && r80.ms < 1500, `시한(80ms)만큼만 — ${r80.ms.toFixed(1)}ms`);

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
  assert.ok(jm(inf) >= 2 && jm(inf) <= 10, `시도 횟수에 상한 — ${jm(inf)}회`);
  assert.ok(r.ms < 1000, `헛돌며 시한을 다 쓰지 않는다 — ${r.ms.toFixed(1)}ms`);
  assert.equal(inf.inTx, false);
  assert.equal(inf.calls.at(-1), 'PRAGMA busy_timeout=3000;');
});

test('④ 잠금이 아닌 오류는 구버전 폴백 · BEGIN IMMEDIATE 의 잠금이 아닌 오류는 원래 잠금 오류로 · wal:false 는 전환하지 않음', () => {
  const d = fakeDb({ reservedMs: Infinity, err: () => new Error('near "WAL": syntax error') });
  assert.doesNotThrow(() => SQ.applyStdPragmas(d, { busyMs: 3000 }));
  assert.equal(jm(d), 1, '잠금이 아니면 다시 하지 않는다');
  assert.equal(begins(d), 0);

  const ro = fakeDb({ reservedMs: Infinity, beginErr: () => Object.assign(new Error('attempt to write a readonly database'), { errcode: 8 }) });
  assert.throws(() => SQ.applyStdPragmas(ro, { busyMs: 3000 }), (e) => SQ.isSqliteLockError(e), '원래의 잠금 오류를 던진다(호출부의 잠금 재시도로)');
  assert.equal(ro.inTx, false);
  assert.equal(ro.calls.at(-1), 'PRAGMA busy_timeout=3000;');

  const e = fakeDb();
  SQ.applyStdPragmas(e, { busyMs: 3000, wal: false });
  assert.deepEqual(e.calls, ['PRAGMA busy_timeout=3000;']);
});

function rollbackDb(dir) {
  const d = fs.mkdtempSync(path.join(TMP, dir));
  const f = path.join(d, 'x.db');
  const od = new DatabaseSync(f);   // 옛 판 · 외부 도구가 만든 파일 — 롤백 저널(기본 delete)
  od.exec('CREATE TABLE t (a INTEGER); INSERT INTO t VALUES (1);');
  assert.equal(od.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
  od.close();
  return { d, f };
}
// 다른 프로세스가 쓰기 예약 잠금을 holdMs 쥐었다가 놓는다('H' 를 알린 뒤)
function holder(file, holdMs) {
  const code = `import { DatabaseSync } from 'node:sqlite';
    const db = new DatabaseSync(${JSON.stringify(file)});
    db.exec('BEGIN IMMEDIATE; INSERT INTO t VALUES (2);');
    process.stdout.write('H\\n');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${Number(holdMs)});
    db.exec('COMMIT'); db.close();`;
  const ch = spawn(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', code], { timeout: 30_000 });
  let o = '';
  let heldFn; const held = new Promise((r) => { heldFn = r; });
  ch.stdout.on('data', (x) => { o += x; if (o.includes('H\n')) heldFn(); });
  const done = new Promise((resolve) => ch.on('close', (codeN) => { heldFn(); resolve(codeN); }));
  return { held, done };
}

test('⑤ 실제 SQLite — 다른 프로세스가 쓰기 예약 잠금을 1.5초 쥐었다 놓으면 연다 · 놓지 않으면 시한에 던진다', { timeout: 60_000 }, async () => {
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

import './_isolateConfig.js';
/**
 * v3.78.1 — 롤백 저널 파일을 두 프로세스가 같은 순간 처음 열 때 WAL 전환 경합(util/sqliteOpen.js applyStdPragmas).
 *
 * 무엇이 깨졌나: `PRAGMA journal_mode=WAL` 은 배타 잠금이 필요하다. 두 연결이 동시에 전환하면 SQLite 는 교착을 피하려고 진 쪽에
 *   busy 처리기 없이 곧바로 SQLITE_BUSY 를 준다 — busy_timeout 이 지켜 주지 않는다(장벽으로 맞춘 재현 120회 중 22회 · 0~1ms 에 실패).
 *   그 모듈은 잠금이면 30초 뒤 다시 열 뿐이라 그동안 저장이 꺼졌고, 시험 periodicBackup3590 ⑭ 가 v3.76.1 · v3.78.0 릴리스 실행을 막았다.
 * 고정하는 것
 *  ① 잠금 오류면 예산(1초와 busy_timeout 중 작은 것) 안에서 다시 한다 · 넘으면 잠금 오류를 그대로 던진다 · 시한 0 이면 다시 하지 않는다 ·
 *     다시 하는 동안 줄인 busy_timeout 은 끝나면 원래 값으로.
 *  ② 잠금이 아닌 오류는 예전처럼 구버전 폴백(던지지 않고 한 번만) · busy_timeout 이 먼저.
 *  ③ 실제 두 프로세스가 장벽으로 맞춰 같은 순간 처음 열어도 둘 다 열고 WAL 이 된다(여러 번 — 부하 아래에서는 수정 전 판본도 가끔 통과한다 ·
 *     확정적으로 막는 것은 ① · ④).
 *  ④ 반증 16회차 K1 — 다시 하는 문장의 busy 처리기도 남은 예산까지만 기다린다(처음 판은 busy_timeout 을 통째로 기다려 0ms → 3 · 6초 동기 대기).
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
// journal_mode 문장만 앞의 k 번 err() 로 던지는 흉내 연결. handler 면 둘째 시도부터는 busy 처리기처럼 지금 busy_timeout 만큼 기다린 뒤 던진다
// (다른 연결이 쓰기 예약 잠금을 놓고 공유 잠금만 쥔 경우 — 반증 16회차 K1 의 res_then_shared).
// releaseMs 면 그 시각(만든 때부터)에 잠금이 풀린다 — busy 처리기는 풀릴 때까지(최대 busy_timeout) 기다린다.
function fakeDb(k, err = lockErr, { handler = false, releaseMs = Infinity } = {}) {
  const calls = [];
  const t0 = performance.now();
  let busy = 0;
  return {
    calls,
    exec(sql) {
      calls.push(sql);
      const m = /^PRAGMA busy_timeout=(\d+);$/.exec(sql);
      if (m) busy = Number(m[1]);
      const n = calls.filter((s) => /journal_mode/.test(s)).length;
      if (/journal_mode/.test(sql) && n <= k) {
        if (handler && n > 1 && busy > 0) {
          const wait = Math.min(busy, t0 + releaseMs - performance.now());
          if (wait > 0) Atomics.wait(CELL, 0, 0, Math.ceil(wait));
        }
        if (performance.now() >= t0 + releaseMs) return;   // 풀렸다
        throw err();
      }
    },
  };
}
const busyVals = (db) => db.calls.map((s) => /^PRAGMA busy_timeout=(\d+);$/.exec(s)).filter(Boolean).map((m) => Number(m[1]));
const jm = (db) => db.calls.filter((s) => /journal_mode/.test(s)).length;

test('① 잠금이면 예산 안에서 다시 한다 · 넘으면 잠금 오류 · 시한 0 이면 한 번 · 줄인 busy_timeout 은 되돌린다', { timeout: 30_000 }, () => {
  const a = fakeDb(3);
  SQ.applyStdPragmas(a, { busyMs: 3000 });
  assert.equal(jm(a), 4, '세 번 잠금 → 네 번째에 연다');
  assert.equal(a.calls[0], 'PRAGMA busy_timeout=3000;', 'busy_timeout 이 먼저(단독)');
  assert.equal(a.calls.at(-1), 'PRAGMA busy_timeout=3000;', '다시 하며 줄인 busy_timeout 을 원래 값으로 되돌린다');
  assert.ok(busyVals(a).slice(1, -1).every((v) => v >= 1 && v <= 1000), `다시 하는 동안의 busy_timeout 은 남은 예산(≤ 1초) — ${busyVals(a)}`);

  const big = fakeDb(Infinity);
  const tb = performance.now();
  assert.throws(() => SQ.applyStdPragmas(big, { busyMs: 3000 }), (e) => SQ.isSqliteLockError(e));
  const tookBig = performance.now() - tb;
  assert.ok(tookBig >= 950 && tookBig < 2000, `busy_timeout 3초여도 다시 하기는 1초 예산까지 — ${tookBig.toFixed(1)}ms`);
  assert.equal(big.calls.at(-1), 'PRAGMA busy_timeout=3000;', '던질 때도 되돌린다');

  const b = fakeDb(Infinity);
  const t0 = performance.now();
  assert.throws(() => SQ.applyStdPragmas(b, { busyMs: 80 }), (e) => SQ.isSqliteLockError(e), '시한을 넘으면 잠금 오류를 그대로 던진다(삼키지 않는다)');
  const took = performance.now() - t0;
  assert.ok(took >= 75 && took < 1500, `시한(80ms)만큼만 기다린다 — ${took.toFixed(1)}ms`);
  assert.ok(jm(b) >= 3 && jm(b) <= 20, `짧게 쉬며 다시 한다(헛돌지 않는다) — ${jm(b)}회`);

  const c = fakeDb(Infinity);
  assert.throws(() => SQ.applyStdPragmas(c, { busyMs: 0 }), (e) => SQ.isSqliteLockError(e));
  assert.equal(jm(c), 1, 'busy_timeout 0 — 기다리지 않는 설정이면 다시 하지 않는다');
});

test('④ 반증 16회차 K1 — 다시 하는 문장의 busy 처리기도 남은 예산까지만(통째로 busy_timeout 을 더 기다리지 않는다)', { timeout: 30_000 }, () => {
  const h = fakeDb(Infinity, lockErr, { handler: true });
  const t0 = performance.now();
  assert.throws(() => SQ.applyStdPragmas(h, { busyMs: 3000 }), (e) => SQ.isSqliteLockError(e));
  const took = performance.now() - t0;
  assert.ok(took < 2000, `첫 시도가 곧바로 실패한 뒤의 동기 대기는 예산(1초) 안 — ${took.toFixed(1)}ms(처음 판 약 3초 · 6초)`);
  // 첫 시도는 곧바로 실패하고 잠금은 300ms 뒤 풀린다 — 다시 하는 문장의 busy 처리기가 그때까지 기다려 연다(예산 1초 안)
  const ok = fakeDb(Infinity, lockErr, { handler: true, releaseMs: 300 });
  assert.doesNotThrow(() => SQ.applyStdPragmas(ok, { busyMs: 3000 }), '예산 안에서 풀리면 연다');
  assert.equal(ok.calls.at(-1), 'PRAGMA busy_timeout=3000;', '연 뒤에도 busy_timeout 을 되돌린다');
});

test('② 잠금이 아닌 오류는 예전처럼 구버전 폴백(한 번 · 던지지 않음) · wal:false 는 전환하지 않음', () => {
  const d = fakeDb(Infinity, () => new Error('near "WAL": syntax error'));
  assert.doesNotThrow(() => SQ.applyStdPragmas(d, { busyMs: 3000 }));
  assert.equal(jm(d), 1, '잠금이 아니면 다시 하지 않는다');
  const e = fakeDb(0);
  SQ.applyStdPragmas(e, { busyMs: 3000, wal: false });
  assert.deepEqual(e.calls, ['PRAGMA busy_timeout=3000;']);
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

test('③ 실제 두 프로세스가 같은 순간 롤백 저널 파일을 처음 열어도 둘 다 열고 WAL 이 된다(16회)', { timeout: 120_000 }, async () => {
  const bad = [];
  for (let i = 0; i < 16; i++) {
    const d = fs.mkdtempSync(path.join(TMP, 'r-'));
    const f = path.join(d, 'x.db');
    const od = new DatabaseSync(f);   // 옛 판 · 외부 도구가 만든 파일 — 롤백 저널(기본 delete)
    od.exec("CREATE TABLE t (a INTEGER); INSERT INTO t VALUES (1);");
    assert.equal(od.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
    od.close();
    const go = path.join(d, 'go');
    const kids = [child(f, go), child(f, go)];
    await Promise.all(kids.map((k) => k.ready));
    fs.writeFileSync(go, '1');
    const res = (await Promise.all(kids.map((k) => k.done))).map((x) => { try { return JSON.parse(x); } catch { return { ok: false, raw: x }; } });
    if (!res.every((r) => r.ok && r.mode === 'wal')) bad.push({ i, res });
  }
  assert.deepEqual(bad, [], `같은 순간 처음 열어도 둘 다 연다 — ${JSON.stringify(bad).slice(0, 600)}`);
});

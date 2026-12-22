/**
 * v3.81 — 롤백 저널 파일을 WAL 로 바꾸는 순간의 경합(util/sqliteOpen.js applyStdPragmas ⚠).
 *   ① 엔진 성질: 다른 연결이 쓰기 잠금을 쥔 동안 `PRAGMA journal_mode=WAL` 은 busy_timeout(3초)을 거치지 않고 곧바로 SQLITE_BUSY
 *   ② applyStdPragmas: 다른 스레드가 쓰기 잠금을 잠깐 쥐고 있으면 busy_timeout 안에서 기다렸다가 WAL 로 바꾼다(CI periodicBackup3590 ⑭ 간헐 실패의 원인)
 *   ③ busy_timeout 을 넘겨 쥐고 있으면 예전처럼 잠금 오류를 던진다(한없이 기다리지 않는다) · 잠금이 아닌 오류는 예전처럼 조용히 넘긴다
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { openRawDb } from './_rawDb.js';

let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
const { applyStdPragmas, isSqliteLockError } = await import('../src/util/sqliteOpen.js');
const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'walrace-'));
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

function rollbackFile(name) {
  const { DatabaseSync } = globalThis.__sqlite;
  const f = path.join(DIR, name);
  const o = openRawDb(f); o.exec('CREATE TABLE t (k INTEGER)'); o.close();   // 앞 판 파일(롤백 저널)
  return f;
}
// 다른 스레드가 쓰기 잠금(BEGIN IMMEDIATE)을 holdMs 동안 쥔다 — 이 스레드가 동기로 기다리는 동안에도 풀리게
function holdWriteLock(file, holdMs) {
  const sab = new SharedArrayBuffer(4); const flag = new Int32Array(sab);
  const w = new Worker(`
    const { workerData } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    const f = new Int32Array(workerData.sab);
    const c = new DatabaseSync(workerData.file);
    c.exec('BEGIN IMMEDIATE'); c.exec('INSERT INTO t VALUES (1)');
    Atomics.store(f, 0, 1); Atomics.notify(f, 0);
    Atomics.wait(f, 0, 1, workerData.holdMs);
    c.exec('COMMIT'); c.close();
    Atomics.store(f, 0, 2); Atomics.notify(f, 0);
  `, { eval: true, workerData: { file, holdMs, sab } });
  Atomics.wait(flag, 0, 0, 5_000);
  assert.equal(Atomics.load(flag, 0), 1, '다른 스레드가 쓰기 잠금을 쥐었다');
  return { done: () => new Promise((r) => w.once('exit', r)) };
}

test('① 엔진 — 쓰기 잠금 중 journal_mode=WAL 은 busy_timeout 을 거치지 않고 곧바로 던진다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  globalThis.__sqlite = await import('node:sqlite');
  const f = rollbackFile('e1.db');
  const h = holdWriteLock(f, 400);
  const b = new globalThis.__sqlite.DatabaseSync(f); b.exec('PRAGMA busy_timeout=3000');
  const t0 = performance.now();
  assert.throws(() => b.exec('PRAGMA journal_mode=WAL'), (e) => isSqliteLockError(e));
  // 던졌다는 것 자체가 '기다리지 않음' 의 증거다(기다렸다면 400ms 뒤 잠금이 풀려 WAL 전환이 성공한다). 시간 상한은 busy_timeout(3초)과 확실히 갈리는 값만 —
  //   200ms 이하 절대 상한은 CPU 에 따라 깨진다(TESTDOC2613-02 · v2.603·v2.611 규약 — 3.81 첫 CI 가 이 규약 검사에 걸렸다).
  assert.ok(performance.now() - t0 < 2_000, `busy_timeout(3초)을 기다리지 않았다 — ${Math.round(performance.now() - t0)}ms`);
  b.close(); await h.done();
});

test('② applyStdPragmas — 잠깐 쥔 쓰기 잠금은 busy_timeout 안에서 기다렸다가 WAL 로 바꾼다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  globalThis.__sqlite = await import('node:sqlite');
  const f = rollbackFile('e2.db');
  const h = holdWriteLock(f, 150);
  const b = new globalThis.__sqlite.DatabaseSync(f);
  const t0 = performance.now();
  applyStdPragmas(b, { busyMs: 3_000 });
  const took = performance.now() - t0;
  assert.equal(b.prepare('PRAGMA journal_mode').get().journal_mode, 'wal', 'WAL 로 바뀌었다');
  assert.equal(Number(b.prepare('PRAGMA synchronous').get().synchronous), 1, 'synchronous=NORMAL 까지 적용');
  assert.ok(took >= 100 && took < 2_000, `잠금이 풀릴 때까지 기다렸다(${Math.round(took)}ms)`);
  assert.equal(b.prepare('SELECT COUNT(*) c FROM t').get().c, 1, '다른 스레드의 커밋이 보인다');
  b.close(); await h.done();
});

test('③ busy_timeout 을 넘기면 예전처럼 잠금 오류 · 잠금 아닌 오류는 조용히', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  globalThis.__sqlite = await import('node:sqlite');
  const f = rollbackFile('e3.db');
  const h = holdWriteLock(f, 1_500);
  const b = new globalThis.__sqlite.DatabaseSync(f);
  const t0 = performance.now();
  assert.throws(() => applyStdPragmas(b, { busyMs: 200 }), (e) => isSqliteLockError(e));
  const took = performance.now() - t0;
  assert.ok(took >= 150 && took < 1_000, `busy_timeout(200ms) 만큼만 기다렸다(${Math.round(took)}ms)`);
  b.close(); await h.done();
  // 잠금이 아닌 오류(구버전 · 메모리 DB 등)는 예전처럼 넘긴다
  const fake = { exec: (sql) => { if (/journal_mode/.test(sql)) throw new Error('not supported'); } };
  assert.doesNotThrow(() => applyStdPragmas(fake, { busyMs: 100 }));
});

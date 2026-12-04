import './_isolateConfig.js';
/**
 * v3.78.1 — 롤백 저널 파일을 두 프로세스가 같은 순간 처음 열 때 WAL 전환 경합(util/sqliteOpen.js applyStdPragmas).
 *
 * 무엇이 깨졌나: `PRAGMA journal_mode=WAL` 은 배타 잠금이 필요하다. 두 연결이 동시에 전환하면 SQLite 는 교착을 피하려고 진 쪽에
 *   busy 처리기 없이 곧바로 SQLITE_BUSY 를 준다 — busy_timeout 이 지켜 주지 않는다(장벽으로 맞춘 재현 120회 중 22회 · 0~1ms 에 실패).
 *   그 모듈은 잠금이면 30초 뒤 다시 열 뿐이라 그동안 저장이 꺼졌고, 시험 periodicBackup3590 ⑭ 가 v3.76.1 · v3.78.0 릴리스 실행을 막았다.
 * 고정하는 것
 *  ① 잠금 오류면 busy_timeout 과 같은 시한 안에서 다시 한다 · 시한을 넘으면 잠금 오류를 그대로 던진다 · 시한 0 이면 다시 하지 않는다.
 *  ② 잠금이 아닌 오류는 예전처럼 구버전 폴백(던지지 않고 한 번만) · busy_timeout 이 먼저.
 *  ③ 실제 두 프로세스가 장벽으로 맞춰 같은 순간 처음 열어도 둘 다 열고 WAL 이 된다(여러 번).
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
// journal_mode 문장만 앞의 k 번 err() 로 던지는 흉내 연결
function fakeDb(k, err = lockErr) {
  const calls = [];
  return {
    calls,
    exec(sql) {
      calls.push(sql);
      if (/journal_mode/.test(sql) && calls.filter((s) => /journal_mode/.test(s)).length <= k) throw err();
    },
  };
}
const jm = (db) => db.calls.filter((s) => /journal_mode/.test(s)).length;

test('① 잠금이면 시한 안에서 다시 한다 · 시한을 넘으면 잠금 오류 · 시한 0 이면 한 번', { timeout: 30_000 }, () => {
  const a = fakeDb(3);
  SQ.applyStdPragmas(a, { busyMs: 3000 });
  assert.equal(jm(a), 4, '세 번 잠금 → 네 번째에 연다');
  assert.equal(a.calls[0], 'PRAGMA busy_timeout=3000;', 'busy_timeout 이 먼저(단독)');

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

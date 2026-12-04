import './_isolateConfig.js';
/**
 * v3.79 — WAL 체크포인트 워커(util/walCheckpointer.js) 회귀 고정.
 *   ① walWorker 로 연 연결: 워커가 답하면 주 연결 자동 체크포인트 0 · 워커가 WAL 을 본체로 옮긴다(주 스레드가 체크포인트하지 않아도)
 *   ② 주 연결을 닫으면 워커 연결도 닫는다(등록 해제) · 다시 열면 다시 등록
 *   ③ 워커가 죽으면 모든 주 연결의 자동 체크포인트를 1,000 으로 되돌린다(WAL 이 끝없이 자라지 않게) · 그 뒤에는 옮기지 않는다
 *   ④ walWorker 를 주지 않은 연결 · SQLITE_WAL_WORKER=0 · 메모리 DB 는 예전 그대로
 *   ⑤ 운영 배선: 오래 사는 DB(metrics · iDRAC 전력 · bmstor 12시간 이력 — 2026-12-04 strace 로 주 스레드 fsync 가 컸던 셋)만 walWorker — 기간 파일(monthStore)은 켜지 않는다(머리말 ⚠ — 지우고 다시 만드는 파일)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
const W = await import('../src/util/walCheckpointer.js');
const { openSqlite } = await import('../src/util/sqliteOpen.js');
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'walck-'));
test.after(async () => { await W._resetWalCheckpointerForTest(); fs.rmSync(DIR, { recursive: true, force: true }); });

const until = async (fn, ms = 5_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };
const auto = (db) => Number(Object.values(db.prepare('PRAGMA wal_autocheckpoint').get())[0]);

async function openDb(name, opts) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = openSqlite(new DatabaseSync(path.join(DIR, name)), opts);
  db.exec('CREATE TABLE IF NOT EXISTS t (k INTEGER PRIMARY KEY, v TEXT)');
  return db;
}
function burst(db, n, from = 0) {
  const st = db.prepare('INSERT OR REPLACE INTO t (k, v) VALUES (?, ?)');
  db.exec('BEGIN'); for (let i = 0; i < n; i++) st.run(from + i, 'x'.repeat(200)); db.exec('COMMIT');
}

test('① ② 워커가 체크포인트한다 · 닫으면 해제', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 50, gapMs: 0 });
  const db = await openDb('a.db', { walWorker: true });
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1), '워커가 답한다');
  assert.equal(auto(db), 0, '주 연결 자동 체크포인트 끔');
  burst(db, 20_000);   // 약 5MB — 자동 체크포인트(1,000쪽)였다면 이 COMMIT 안에서 주 스레드가 옮겼다
  // 주 연결은 옮기지 않았다 — 옮겨지지 않은 프레임이 남아 있다가 워커가 옮긴다
  assert.ok(await until(() => W.walOffloadStatus().checkpoints >= 1), '워커가 체크포인트했다');
  const r = db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
  assert.equal(Number(r.log), Number(r.checkpointed), `워커가 다 옮겼다(남은 프레임 없음) — ${JSON.stringify(r)}`);
  db.close();
  assert.equal(W.walOffloadStatus().files.on, 0, '닫으면 등록 해제');
  const db2 = await openDb('a.db', { walWorker: true });
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1), '다시 열면 다시 등록');
  assert.equal(Number(db2.prepare('SELECT COUNT(*) c FROM t').get().c), 20_000, '내용은 그대로');
  db2.close();
});

test('③ 워커가 죽으면 자동 체크포인트를 되돌리고 다시 옮기지 않는다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 50, gapMs: 0 });
  const a = await openDb('b1.db', { walWorker: true });
  const b = await openDb('b2.db', { walWorker: true });
  assert.ok(await until(() => W.walOffloadStatus().files.on === 2));
  assert.equal(auto(a), 0); assert.equal(auto(b), 0);
  // 실제 종료 경로(워커 exit 이벤트)로 — 시험 전용 fail 이 아니라 워커를 끝낸다
  const warn = console.warn; const seen = []; console.warn = (m) => seen.push(String(m));
  try {
    await W._walWorkerForTest().terminate();
    assert.ok(await until(() => !!W.walOffloadStatus().dead), '종료를 알아챈다');
  } finally { console.warn = warn; }
  assert.match(seen.join('\n'), /WAL 체크포인트 워커를 쓸 수 없어/);
  assert.equal(auto(a), 1000, '되돌림'); assert.equal(auto(b), 1000, '되돌림');
  const c = await openDb('b3.db', { walWorker: true });
  assert.equal(auto(c), 1000, '죽은 뒤 새 연결은 옮기지 않는다');
  assert.equal(W.walOffloadStatus().running, false);
  a.close(); b.close(); c.close();
});

test('④ 옵션 없음 · 꺼짐 · 메모리 DB 는 예전 그대로', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 50, gapMs: 0 });
  const plain = await openDb('c1.db', {});
  assert.equal(auto(plain), 1000); assert.equal(W.walOffloadStatus().running, false, '옵션 없으면 워커도 만들지 않는다');
  process.env.SQLITE_WAL_WORKER = '0';
  try {
    const off = await openDb('c2.db', { walWorker: true });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(auto(off), 1000); assert.equal(W.walOffloadStatus().running, false);
    off.close();
  } finally { delete process.env.SQLITE_WAL_WORKER; }
  const { DatabaseSync } = await import('node:sqlite');
  const mem = openSqlite(new DatabaseSync(':memory:'), { walWorker: true });
  assert.equal(W.walOffloadStatus().running, false, '메모리 DB 는 옮기지 않는다');
  mem.close(); plain.close();
});

test('⑤ 운영 배선 — 오래 사는 DB 만 walWorker · 기간 파일은 아니다', () => {
  const src = (f) => stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
  for (const f of ['metrics/db.js', 'idrac/db.js', 'bmstor/historyDb.js']) assert.match(src(f), /walWorker:\s*true/, `${f} 는 워커로 옮긴다`);
  assert.doesNotMatch(src('bmusage/monthStore.js'), /walWorker/, '기간 파일(지우고 다시 만든다)은 옮기지 않는다');
  // 시험 파일 전체에서 walWorker 를 켜는 곳 = 허용 목록(새로 켤 때는 그 파일이 수명 중 지워지지 않는지 확인하고 여기에 더한다)
  const ALLOWED = new Set(['metrics/db.js', 'idrac/db.js', 'bmstor/historyDb.js']);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
  const users = walk(SRC).map((f) => path.relative(SRC, f).split(path.sep).join('/')).filter((f) => f !== 'util/sqliteOpen.js' && /walWorker:\s*true/.test(src(f)));
  assert.deepEqual(users.sort(), [...ALLOWED].sort());
});

test('⑥ 박동은 와도 체크포인트가 실패만 하면 · 박동이 끊기면 되돌린다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const warn = console.warn; const seen = []; console.warn = (m) => seen.push(String(m));
  try {
    // (가) 실패만 하는 박동 — stallMs 넘게 이어지면 되돌림. 성공이 한 번 끼면 처음부터 다시 센다(박동 자체는 100ms 마다 — 감시 타이머와 섞이지 않게).
    await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0, stallMs: 300 });
    const a = await openDb('d1.db', { walWorker: true });
    assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
    const beat = async (done, errors) => { W._onMessageForTest({ op: 'beat', done, errors }); await new Promise((r) => setTimeout(r, 100)); };
    await beat(0, 1); await beat(0, 1); await beat(0, 1);   // 200ms 연속 실패
    await beat(1, 0);                                       // 성공 — 연속이 끊긴다
    await beat(0, 1); await beat(0, 1);
    assert.equal(W.walOffloadStatus().dead, null, '성공이 끼면 연속 실패가 아니다');
    await beat(0, 1); await beat(0, 1); await beat(0, 1);
    assert.ok(W.walOffloadStatus().dead, '실패만 stallMs 넘게 → 되돌림');
    assert.match(W.walOffloadStatus().dead.reason, /실패만 함/);
    assert.equal(auto(a), 1000);
    a.close();
    // (나) 박동이 끊김 — 감시 타이머가 되돌린다
    await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0, stallMs: 600 });
    const b = await openDb('d2.db', { walWorker: true });
    assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
    assert.equal(auto(b), 0);
    assert.ok(await until(() => !!W.walOffloadStatus().dead, 3_000), '박동이 없으면 되돌린다');
    assert.equal(auto(b), 1000);
    b.close();
  } finally { console.warn = warn; }
  assert.ok(seen.some((m) => /실패만 함/.test(m)) && seen.some((m) => /박동이/.test(m)), seen.join('\n'));
});

test('⑦ 워커가 프로세스 종료를 막지 않는다(unref 는 리스너 뒤 — 재현: 시험 파일이 시한까지 멈췄다)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const { spawnSync } = await import('node:child_process');
  const mod = new URL('../src/util/sqliteOpen.js', import.meta.url).href;
  const code = `import { openSqlite } from ${JSON.stringify(mod)}; import { DatabaseSync } from 'node:sqlite';
    const db = openSqlite(new DatabaseSync(${JSON.stringify(path.join(DIR, 'exit.db'))}), { walWorker: true });
    db.exec('CREATE TABLE IF NOT EXISTS t (a)'); setTimeout(() => { console.log('done'); }, 300);`;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 15_000, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  assert.equal(r.signal, null, `시한(15초)에 죽였다 — 워커가 종료를 막는다 · stderr: ${String(r.stderr).slice(0, 300)}`);
  assert.equal(r.status, 0, String(r.stderr).slice(0, 300));
  assert.match(r.stdout, /done/);
  assert.ok(Date.now() - t0 < 10_000, `종료까지 ${Date.now() - t0}ms`);
});

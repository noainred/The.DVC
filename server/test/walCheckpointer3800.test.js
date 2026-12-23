import './_isolateConfig.js';
/**
 * v3.80 — WAL 체크포인트 워커(util/walCheckpointer.js) 회귀 고정.
 *   ① walWorker 로 연 연결: 주 연결 자동 체크포인트는 최후 방어선 HARD_PAGES(v3.84 — 처음 판 0) · 워커가 WAL 을 본체로 옮긴다(주 스레드가 체크포인트하지 않아도)
 *   ② 주 연결을 닫으면 워커 연결도 닫는다(등록 해제) · 다시 열면 다시 등록
 *   ③ 워커가 죽으면 모든 주 연결의 자동 체크포인트를 1,000 으로 되돌린다(WAL 이 끝없이 자라지 않게) · 그 뒤에는 옮기지 않는다
 *   ④ walWorker 를 주지 않은 연결 · SQLITE_WAL_WORKER=0 · 메모리 DB 는 예전 그대로
 *   ⑤ 운영 배선: walWorker 대상은 허용 목록(v3.80 다섯 + v3.82 여덟 — 수명 중 지우는 기간 파일 · vmperf 는 walReleased 뒤에만 지운다 · walRelease3820). 예전 문구: 기간 파일(monthStore)은 켜지 않는다(머리말 ⚠ — 지우고 다시 만드는 파일)
 *   ⑧ WAL 다시 시작도 워커가 한다 — 다 옮긴 뒤 주 연결의 첫 쓰기가 WAL 을 다시 시작(헤더 fsync)하지 않는다(WAL 머리의 체크포인트 순번으로 확인) · user_version · 내용 그대로
 *   ⑨ 쓰기 차례 — 주 스레드가 쥐면 워커는 그 틱을 건너뛴다 · 워커가 쥐면 주 스레드는 이벤트 루프를 막지 않고 기다린다 · 너무 오래면 되돌린다
 *   ⑩ 3차(strace 확정) — 등록 답(ack)이 오기 전에도 주 연결의 자동 체크포인트는 꺼져 있다(연 직후 첫 저장이 주 스레드에서 체크포인트하던 것) · 거절이면 1,000쪽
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
test.after(async () => { await W._resetWalCheckpointerForTest(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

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
  assert.equal(auto(db), W.HARD_PAGES, '주 연결 자동 체크포인트는 최후 방어선(HARD_PAGES — v3.84 · 처음 판 0 은 WAL 이 끝없이 자랐다)');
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
  assert.equal(auto(a), W.HARD_PAGES); assert.equal(auto(b), W.HARD_PAGES);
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

test('⑤ 운영 배선 — walWorker 대상은 허용 목록 · 수명 중 지우는 파일은 walReleased 뒤에만 지운다', () => {
  const src = (f) => stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
  for (const f of ['metrics/db.js', 'idrac/db.js', 'bmstor/historyDb.js', 'storage/db.js', 'cvp/db.js']) assert.match(src(f), /walWorker:\s*true/, `${f} 는 워커로 옮긴다`);
  // v3.82: 기간 파일(monthStore) · vmperf 도 옮겼다 — 지우기 전에 워커 연결 해제 답을 기다린다(walRelease3820 ⑤ ⑥ ⑦)
  for (const f of ['bmusage/monthStore.js', 'metrics/vmperfDb.js']) assert.match(src(f), /await walRelease(?:d|State)\(/, `${f} — 지우기 전 walReleased(또는 까닭까지 주는 walReleaseState — 반증 R3)`);
  // 허용 목록(새로 켤 때: 그 파일을 수명 중 지우면 walReleased 뒤에만 지우는지 확인하고 여기에 더한다 — util/walCheckpointer.js 머리말 ⚠)
  const ALLOWED = new Set(['metrics/db.js', 'idrac/db.js', 'bmstor/historyDb.js', 'storage/db.js', 'cvp/db.js',   // 3차: 스토리지 이력 · CVP(깨끗한 측정 2/2)
    // v3.82(디스크 경합 실험 io2 — 주 스레드 fsync 가 컸던 DB): bm-usage · 기간 파일(Top-N 날 · 시간 포함) · vmperf · ping · OS 인벤토리 · PDU · 게스트 디스크 · 통신 점검
    'bmusage/db.js', 'bmusage/monthStore.js', 'metrics/vmperfDb.js', 'ping/db.js', 'inventory/osDb.js', 'pdu/db.js', 'guestdisk/db.js', 'linkcheck/db.js']);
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
    assert.equal(auto(b), W.HARD_PAGES);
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
  const wmod = new URL('../src/util/walCheckpointer.js', import.meta.url).href;
  // ⚠ 자식은 파일로 띄운다 — '--input-type=module -e' 로 띄우면 워커가 그 플래그를 물려받아 만들어지지 못하고(곧바로 되돌림) 이 시험이 워커 없이 통과했다
  //   (변이 검증에서 unref 를 지워도 살아남아 확인 — 2026-12-04). 워커가 실제로 떴는지(on 1 · dead 없음)도 함께 본다.
  const child = path.join(DIR, 'exitchild.mjs');
  fs.writeFileSync(child, `import { openSqlite } from ${JSON.stringify(mod)}; import { DatabaseSync } from 'node:sqlite';
    const W = await import(${JSON.stringify(wmod)});
    const db = openSqlite(new DatabaseSync(${JSON.stringify(path.join(DIR, 'exit.db'))}), { walWorker: true });
    db.exec('CREATE TABLE IF NOT EXISTS t (a)');
    setTimeout(() => { const s = W.walOffloadStatus(); console.log('done', JSON.stringify({ on: s.files.on, dead: s.dead })); }, 300);`);
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [child], { encoding: 'utf8', timeout: 15_000, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  assert.equal(r.signal, null, `시한(15초)에 죽였다 — 워커가 종료를 막는다 · stderr: ${String(r.stderr).slice(0, 300)}`);
  assert.equal(r.status, 0, String(r.stderr).slice(0, 300));
  assert.match(r.stdout, /done \{"on":1,"dead":null\}/, `워커가 실제로 떠 있었다 — ${r.stdout}`);
  assert.ok(Date.now() - t0 < 10_000, `종료까지 ${Date.now() - t0}ms`);
});

/** WAL 머리(32바이트)의 체크포인트 순번 — WAL 을 처음부터 다시 쓸 때마다 하나 오른다(그 쓰기를 한 연결이 헤더를 fsync 한다). */
const walSeq = (file) => { const h = Buffer.alloc(32); const fd = fs.openSync(`${file}-wal`, 'r'); try { fs.readSync(fd, h, 0, 32, 0); } finally { fs.closeSync(fd); } return h.readUInt32BE(12); };

test('⑧ 다 옮긴 WAL 의 다시 시작은 워커가 한다 — 주 연결의 다음 쓰기는 덧붙일 뿐(헤더 fsync 없음)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 50, gapMs: 0 });
  const file = path.join(DIR, 'e.db');
  // 준비 쓰기(표 · user_version)는 워커에 맡기기 전에 끝낸다. 맡긴 뒤 차례 없이 쓰면 그 순간 워커의 다시 시작(BEGIN IMMEDIATE)이 겹쳐 restartMiss 가 1 이 된다
  //   (느린 러너의 간헐 실패 — 2026-12-23 CI. 차례 없는 쓰기를 150ms 쥐게 하면 25/25 재현). 이렇게 열면 주 연결의 쓰기는 아래처럼 모두 차례 안이라 0 이 확정이다.
  const prep = await openDb('e.db', {}); prep.exec('PRAGMA user_version=42'); prep.close();
  const db = await openDb('e.db', { walWorker: true });
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
  for (let round = 0; round < 3; round++) {
    const done = await W.walWriteTurn(db);
    try { burst(db, 3_000, round * 3_000); } finally { done(); }
    const before = W.walOffloadStatus().restarts;
    assert.ok(await until(() => W.walOffloadStatus().restarts > before), `워커가 다시 시작했다(회차 ${round})`);
    const s1 = walSeq(file);
    const d2 = await W.walWriteTurn(db);
    try { burst(db, 10, 900_000 + round * 10); } finally { d2(); }
    assert.equal(walSeq(file), s1, `주 연결의 쓰기는 WAL 을 다시 시작하지 않았다(회차 ${round} — 순번 그대로)`);
  }
  assert.equal(Number(Object.values(db.prepare('PRAGMA user_version').get())[0]), 42, 'user_version 그대로');
  assert.equal(Number(db.prepare('SELECT COUNT(*) c FROM t').get().c), 9_030);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(W.walOffloadStatus().restartMiss, 0);
  db.close();
});

test('⑨ 쓰기 차례 — 주 스레드가 쥐면 워커가 건너뛰고 · 워커가 쥐면 주 스레드는 막히지 않고 기다리고 · 너무 오래면 되돌린다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 30, gapMs: 0, gateWaitMs: 60_000 });
  const db = await openDb('f.db', { walWorker: true });
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
  // (가) 주 스레드가 쥔 동안 워커는 체크포인트하지 않는다
  const hold = await W.walWriteTurn(db);
  burst(db, 2_000);
  const ck0 = W.walOffloadStatus().checkpoints;
  assert.ok(await until(() => W.walOffloadStatus().busySkips >= 2), '워커가 건너뛴다');
  assert.equal(W.walOffloadStatus().checkpoints, ck0, '쥔 동안 체크포인트 없음');
  hold();
  assert.ok(await until(() => W.walOffloadStatus().checkpoints > ck0), '놓으면 옮긴다');
  // (나) 워커가 쥔 것처럼(잠금 낱말 2) — 기다리는 동안 타이머가 돈다(이벤트 루프를 막지 않는다) · 풀리면 차례를 받는다
  const L = W._walGateForTest(db);
  Atomics.store(L, 0, 2);
  let ticks = 0; const iv = setInterval(() => { ticks++; }, 5);
  let got = false;
  const p = W.walWriteTurn(db).then((d) => { got = true; return d; });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(got, false, '워커가 쥔 동안 차례를 받지 않는다');
  assert.ok(ticks >= 5, `기다리는 동안 이벤트 루프가 돈다(틱 ${ticks})`);
  Atomics.store(L, 0, 0); Atomics.notify(L, 0);
  const d = await p; clearInterval(iv);
  assert.equal(Atomics.load(L, 0), 1, '주 스레드 차례');
  d(); d();
  assert.equal(Atomics.load(L, 0), 0, '해제(두 번 불러도 한 번)');
  db.close();
  // (다) 너무 오래 쥐고 있으면 되돌린다 — 자동 체크포인트 1,000 · 차례 없이 간다
  const warn = console.warn; const seen = []; console.warn = (m) => seen.push(String(m));
  try {
    await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0, gateWaitMs: 200 });
    const g = await openDb('g.db', { walWorker: true });
    assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
    Atomics.store(W._walGateForTest(g), 0, 2);
    const t0 = Date.now();
    const dn = await W.walWriteTurn(g);
    assert.ok(Date.now() - t0 >= 150, '시한까지 기다렸다');
    assert.match(String(W.walOffloadStatus().dead?.reason), /쓰기 차례/);
    assert.equal(auto(g), 1000, '되돌림');
    assert.equal(Atomics.load(W._walGateForTest(g), 0), 0, '잠금을 풀었다');
    dn();
    g.close();
  } finally { console.warn = warn; }
  assert.ok(seen.some((m) => /쓰기 차례/.test(m)));
});

test('⑩ 등록 답이 오기 전에도 자동 체크포인트는 꺼져 있다 · 워커가 거절하면 1,000쪽으로 돌린다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000 });
  const { DatabaseSync } = await import('node:sqlite');
  // (가) 연 바로 그 동기 구간(답이 올 수 없다) — 이미 0
  const a = openSqlite(new DatabaseSync(path.join(DIR, 'pre-ack.db')), { walWorker: true });
  assert.equal(W.walOffloadStatus().files.pending, 1, '아직 답 전');
  assert.equal(auto(a), W.HARD_PAGES, '답 전에도 주 연결은 체크포인트하지 않는다(예전: 1,000 — 첫 저장이 주 스레드에서 옮겼다)');
  a.exec('CREATE TABLE IF NOT EXISTS t (k INTEGER PRIMARY KEY, v TEXT)');
  burst(a, 8_000);   // 약 2MB — 1,000쪽이었다면 이 COMMIT 안에서 주 스레드가 본체로 옮겼다(본체 파일이 MB 단위로 커진다)
  const mainSize = fs.statSync(path.join(DIR, 'pre-ack.db')).size;   // 같은 동기 구간 — 답이 끼어들 수 없다
  assert.ok(mainSize < 512 * 1024, `주 스레드가 체크포인트하지 않았다(본체 ${mainSize}B · WAL ${fs.statSync(path.join(DIR, 'pre-ack.db-wal')).size}B)`);
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1), '답이 오면 on');
  assert.equal(auto(a), W.HARD_PAGES);
  a.close();
  // (나) 워커가 거절(그 사이 파일이 사라짐 — 워커는 없는 파일을 새로 만들지 않는다) → 1,000쪽
  //     워커 스레드는 주 스레드와 동시에 돈다 — 등록 뒤에 지우면 경합이다. 연 연결의 파일을 **등록 전에** 지운다(열린 fd 로는 계속 쓴다).
  const f = path.join(DIR, 'refuse.db');
  const raw = new DatabaseSync(f);
  fs.rmSync(f);
  const b = openSqlite(raw, { walWorker: true });
  assert.equal(auto(b), W.HARD_PAGES, '보내는 순간 방어선 값으로(1,000쪽 아님)');
  assert.ok(await until(() => W.walOffloadStatus().files.off === 1), '거절');
  assert.equal(auto(b), 1000, '거절이면 주 연결이 다시 체크포인트한다(WAL 이 끝없이 자라지 않게)');
  assert.equal(W.walOffloadStatus().refused, 1);
  b.close();
});

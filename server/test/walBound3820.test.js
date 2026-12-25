import './_isolateConfig.js';
/**
 * v3.84 — WAL 크기 상한(util/walCheckpointer.js 머리말 'WAL 크기 상한') 회귀 고정.
 *
 * 재현(3.81.0 · 목 서버 A/B): 체크포인트를 '파일마다 10초 간격' 으로만 하고 주 연결 자동 체크포인트가 0 이라, 대량 쓰기 동안 WAL 이 10초에 1.49GB 까지 자랐다
 *   (60초 WAL 합 4.05GB — 끄기 스위치 SQLITE_WAL_WORKER=0 이면 58MB · 병합 전 판 57MB). journal_size_limit 이 없어 다시 시작한 뒤에도 파일이 줄지 않았다.
 *
 *   ① 간격이 아무리 길어도(gapMs 60초) 차례를 거친 쓰기가 이어지면 WAL 은 상한 + 쓰기 한 번 근처에서 멈춘다(되밀기 — 워커가 옮기고 다시 시작) · 내용 · 무결성 그대로
 *   ② 되밀기는 이벤트 루프를 막지 않는다(기다리는 동안 타이머가 돈다)
 *   ③ 다시 시작하면 WAL 파일이 자르는 크기(LIMIT_BYTES ≤ 상한 — 예전 평소 크기 약 4MB)로 잘린다(journal_size_limit — 두 연결 모두)
 *   ④ 읽는 쪽이 체크포인트를 막으면 시한까지만 기다리고 쓴다 · 그 뒤 식힘 동안은 기다리지 않는다 · 되돌림(fail)은 하지 않는다
 *   ⑤ 주 연결 자동 체크포인트는 0 이 아니라 HARD_PAGES · 되돌리면 1,000
 *   ⑥ 소스 고정 — 주 연결에 0 을 넣는 줄 · 크기를 보지 않는 간격 판정이 돌아오지 않게
 *   ⑦ 다 옮겼는데 다시 시작을 못 한(차례 없는 쓰기 잠금) 큰 WAL 은 mtime 이 그대로여도 워커가 다시 본다(변이 MW_bigUnchangedSkip)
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
const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'walbound-'));
test.after(async () => { await W._resetWalCheckpointerForTest(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const until = async (fn, ms = 8_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };
const auto = (db) => Number(Object.values(db.prepare('PRAGMA wal_autocheckpoint').get())[0]);
const jlimit = (db) => Number(Object.values(db.prepare('PRAGMA journal_size_limit').get())[0]);
const walSize = (f) => { try { return fs.statSync(`${f}-wal`).size; } catch { return 0; } };
const MB = 1024 * 1024;

async function openDb(name) {
  const { DatabaseSync } = await import('node:sqlite');
  const file = path.join(DIR, name);
  const db = openSqlite(new DatabaseSync(file), { walWorker: true });
  db.exec('CREATE TABLE IF NOT EXISTS t (k INTEGER PRIMARY KEY, v TEXT)');
  return { db, file };
}
/** 차례를 거친 쓰기 한 번 — 행 n 개(행마다 약 1KB · 새 키라 쪽이 계속 늘어난다). */
async function gatedWrite(db, n, from) {
  const done = await W.walWriteTurn(db);
  try {
    const st = db.prepare('INSERT OR REPLACE INTO t (k, v) VALUES (?, ?)');
    db.exec('BEGIN'); for (let i = 0; i < n; i++) st.run(from + i, 'y'.repeat(1000)); db.exec('COMMIT');
  } finally { done(); }
}

test('① ② 간격이 길어도 WAL 은 상한 근처에서 멈춘다(되밀기) · 이벤트 루프를 막지 않는다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  // 간격 60초 · 틱 60초 — 크기 기준(kick)이 없으면 이 시험 안에서는 체크포인트가 한 번도 돌지 않는다(3.81.0 그대로면 WAL 이 쓴 만큼 자란다).
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, softBytes: 1 * MB, pressureWaitMs: 8_000 });
  const { db, file } = await openDb('bound.db');
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1), '워커가 답한다');
  let ticks = 0; const iv = setInterval(() => { ticks++; }, 5);
  let maxWal = 0; const ROUNDS = 40; const PER = 400;   // 쓰기 한 번 약 0.45MB · 합 약 18MB
  try {
    for (let r = 0; r < ROUNDS; r++) { await gatedWrite(db, PER, r * PER); maxWal = Math.max(maxWal, walSize(file)); }
  } finally { clearInterval(iv); }
  const s = W.walOffloadStatus();
  assert.ok(maxWal < 3 * MB, `WAL 최대 ${(maxWal / MB).toFixed(2)}MB — 상한(1MB) + 쓰기 한 번 근처에서 멈춰야 한다(되밀기 없으면 약 18MB) · ${JSON.stringify(s)}`);
  assert.ok(s.pressureWaits >= 3, `되밀기가 여러 번 기다렸다(${s.pressureWaits})`);
  // v3.84 반증 S1(재현 — CPU 를 나눠 쓰는 러너에서 흔들림): restarts 는 틱이 끝난 뒤 박동(beat)으로 늦게 더해진다 — 파일이 잘린 것보다 늦을 수 있어 기다린다
  assert.ok(await until(() => W.walOffloadStatus().restarts >= 3, 3_000), `워커가 다시 시작했다(${W.walOffloadStatus().restarts})`);
  assert.equal(s.pressureGiveUps, 0, '읽는 쪽이 없으면 시한까지 가지 않는다');
  assert.equal(s.dead, null, '되돌리지 않았다');
  assert.ok(ticks >= 10, `기다리는 동안 이벤트 루프가 돈다(틱 ${ticks})`);
  assert.equal(Number(db.prepare('SELECT COUNT(*) c FROM t').get().c), ROUNDS * PER, '내용 그대로');
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  db.close();
});

test('③ 다시 시작하면 WAL 파일이 상한으로 잘린다(journal_size_limit — 두 연결)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, softBytes: 1 * MB, limitBytes: 128 * 1024, pressureWaitMs: 8_000 });
  const { db, file } = await openDb('trunc.db');
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
  assert.equal(jlimit(db), 128 * 1024, '주 연결 journal_size_limit = 자르는 크기(상한과 따로)');
  // 차례 한 번에 큰 쓰기(약 6MB) — 상한을 크게 넘긴 WAL 을 만든다
  await gatedWrite(db, 6_000, 0);
  assert.ok(walSize(file) > 4 * MB, `큰 WAL(${walSize(file)})`);
  // 다음 쓰기는 되밀기 — 워커가 옮기고 다시 시작하며 파일을 자른다
  await gatedWrite(db, 10, 100_000);
  assert.ok(walSize(file) <= 128 * 1024 + 64 * 1024, `자르는 크기로 잘렸다(${walSize(file)}B ≤ 128KB + 쓰기 한 번 — 상한 1MB 가 아니라)`);
  assert.ok(await until(() => W.walOffloadStatus().restarts >= 1, 3_000), '다시 시작 계수(박동으로 늦게 온다 — 반증 S1)');
  assert.equal(Number(db.prepare('SELECT COUNT(*) c FROM t').get().c), 6_010);
  db.close();
});

test('④ 읽는 쪽이 체크포인트를 막으면 시한까지만 기다리고 쓴다 · 식힘 동안 다시 기다리지 않는다 · 되돌리지 않는다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, softBytes: 256 * 1024, pressureWaitMs: 400, pressureCoolMs: 60_000 });
  const { DatabaseSync } = await import('node:sqlite');
  const { db, file } = await openDb('pinned.db');
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
  await gatedWrite(db, 50, 0);
  // 다른 연결이 읽기 트랜잭션을 연 채로 둔다 — 그 뒤 프레임은 체크포인트가 본체로 옮기지 못한다(다시 시작도 못 한다)
  const reader = new DatabaseSync(file);
  reader.exec('PRAGMA busy_timeout=0; BEGIN'); reader.prepare('SELECT COUNT(*) c FROM t').get();
  try {
    await gatedWrite(db, 2_000, 1_000);   // 약 2MB — 상한(256KB)을 넘긴다
    assert.ok(walSize(file) > 256 * 1024);
    const t0 = Date.now();
    await gatedWrite(db, 10, 10_000);     // 되밀기 — 줄지 않으니 시한(400ms)까지 기다리고 쓴다
    const waited = Date.now() - t0;
    assert.ok(waited >= 300 && waited < 5_000, `시한까지 기다렸다(${waited}ms)`);
    assert.equal(W.walOffloadStatus().pressureGiveUps, 1);
    const t1 = Date.now();
    await gatedWrite(db, 10, 20_000);     // 식힘 — 바로 쓴다
    assert.ok(Date.now() - t1 < 300, `식힘 동안은 기다리지 않는다(${Date.now() - t1}ms)`);
    assert.equal(W.walOffloadStatus().pressureGiveUps, 1);
    assert.equal(W.walOffloadStatus().dead, null, '읽는 쪽이 막는 것은 워커 고장이 아니다 — 되돌리지 않는다');
  } finally { try { reader.exec('COMMIT'); } catch { /* */ } reader.close(); }
  assert.equal(Number(db.prepare('SELECT COUNT(*) c FROM t').get().c), 2_070);
  db.close();
});

test('⑤ 주 연결 자동 체크포인트는 HARD_PAGES(0 아님) · 되돌리면 1,000', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  assert.ok(W.HARD_PAGES >= 4_096 && W.HARD_PAGES * 4096 >= 2 * W.SOFT_BYTES, '방어선은 상한보다 넉넉히 위 — 평소에는 닿지 않는다');
  assert.ok(W.SOFT_BYTES >= 8 * MB && W.SOFT_BYTES <= 128 * MB, '상한은 MB 단위(너무 작으면 체크포인트가 잦고 너무 크면 디스크를 먹는다)');
  // v3.84 반증 S3(변이 생존 — 동작 시험은 모두 주입값을 쓴다): 운영 상수 자체의 범위
  assert.ok(W.LIMIT_BYTES <= W.SOFT_BYTES / 4 && W.LIMIT_BYTES <= 8 * MB, `자르는 크기는 평소 크기(약 4MB) — 상한과 같으면 다시 시작한 WAL 이 상한 크기로 남는다(${W.LIMIT_BYTES})`);
  assert.ok(W.HARD_PAGES * 4096 <= 4 * W.SOFT_BYTES, `방어선이 사실상 없음(3.81.0 꼴)이 되지 않게 — 상한의 4배 안(${W.HARD_PAGES}쪽)`);
  assert.ok(W.PRESSURE_WAIT_MS >= 1_000 && W.PRESSURE_WAIT_MS <= 30_000, `되밀기 시한은 초 단위 — 읽는 쪽이 막는 동안 쓰기가 분 단위로 늦지 않게(${W.PRESSURE_WAIT_MS})`);
  assert.ok(W.PRESSURE_COOL_MS >= W.PRESSURE_WAIT_MS, `식힘 ≥ 시한 — 0 이면 막힌 동안 쓰기마다 시한만큼 기다린다(${W.PRESSURE_COOL_MS})`);
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000 });
  const { db } = await openDb('hard.db');
  assert.equal(auto(db), W.HARD_PAGES, '보내는 순간');
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
  assert.equal(auto(db), W.HARD_PAGES, '답이 온 뒤');
  assert.equal(jlimit(db), W.LIMIT_BYTES);
  assert.ok(W.LIMIT_BYTES <= W.SOFT_BYTES, '자르는 크기 ≤ 상한 — 아니면 다시 시작해도 상한 넘음이 풀리지 않는다');
  const warn = console.warn; console.warn = () => {};
  try { W._failWalCheckpointerForTest('시험'); } finally { console.warn = warn; }
  assert.equal(auto(db), 1000, '되돌리면 예전 값');
  db.close();
});

test('⑦ 다 옮겼는데 다시 시작을 못 한 큰 WAL — 바뀌지 않았어도 워커가 다시 보고 다시 시작한다(되밀기가 시한까지 가지 않는다)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, softBytes: 256 * 1024, pressureWaitMs: 4_000 });
  const { DatabaseSync } = await import('node:sqlite');
  const { db, file } = await openDb('miss.db');
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
  await gatedWrite(db, 2_000, 0);   // 약 2MB — 상한을 넘긴 WAL(이 쓰기 앞에서는 아직 작아 기다리지 않았다)
  // 다른 연결이 차례 없이 쓰기 잠금을 쥔다(아무것도 쓰지 않는다) — 워커는 다 옮기지만 다시 시작(BEGIN IMMEDIATE)을 못 한다
  const x = new DatabaseSync(file);
  x.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
  const t0 = Date.now();
  const p = gatedWrite(db, 10, 50_000);   // 되밀기 — kick
  try {
    assert.ok(await until(() => W.walOffloadStatus().restartMiss >= 1, 3_000), '첫 kick 은 다시 시작을 못 했다');
  } finally { x.exec('COMMIT'); x.close(); }   // 빈 쓰기 — WAL 은 그대로(mtime 도 그대로)
  await p;
  const waited = Date.now() - t0;
  const s = W.walOffloadStatus();
  assert.equal(s.pressureGiveUps, 0, `시한까지 가지 않았다(${waited}ms · ${JSON.stringify(s)})`);
  assert.ok(waited < 3_000, `잠금이 풀린 뒤 곧 다시 시작했다(${waited}ms)`);
  assert.ok(await until(() => W.walOffloadStatus().restarts >= 1, 3_000), '다시 시작 계수(박동으로 늦게 온다 — 반증 S1)');
  assert.ok(walSize(file) <= 256 * 1024 + 64 * 1024, `잘렸다(${walSize(file)}B — 자르는 크기 기본값 4MB 는 상한 256KB 로 묶인다)`);
  assert.equal(Number(db.prepare('SELECT COUNT(*) c FROM t').get().c), 2_010);
  db.close();
});

test('⑧ 되밀기를 기다리는 중 연결이 닫히거나 워커를 되돌리면 시한까지 기다리지 않고 곧 풀린다(반증 S3 — 변이 N23 생존)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const { DatabaseSync } = await import('node:sqlite');
  // 시한 8초 — 풀림이 시한 때문이 아니라 닫힘 · 되돌림 때문임을 가른다
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, softBytes: 256 * 1024, pressureWaitMs: 8_000, pressureCoolMs: 60_000 });
  const pin = async (name) => {
    const { db, file } = await openDb(name);
    assert.ok(await until(() => W.walOffloadStatus().files.on >= 1));
    await gatedWrite(db, 2_000, 0);   // 약 2MB — 상한(256KB)을 넘긴 WAL
    const reader = new DatabaseSync(file);   // 읽는 쪽이 다시 시작을 막는다 — 되밀기가 스스로 풀리지 않는다
    reader.exec('PRAGMA busy_timeout=0; BEGIN'); reader.prepare('SELECT COUNT(*) c FROM t').get();
    return { db, file, reader };
  };
  const settled = (p) => { const o = { done: false }; p.then(() => { o.done = true; }, () => { o.done = true; }); return o; };
  // (가) 연결 닫힘
  const a = await pin('waitclose.db');
  try {
    const p = W.walWriteTurn(a.db); const st = settled(p);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(st.done, false, '되밀기로 기다리는 중');
    const t0 = Date.now(); a.db.close();
    const release = await p; release();
    assert.ok(Date.now() - t0 < 1_500, `닫으면 곧 풀린다(${Date.now() - t0}ms — 시한 8초가 아니라)`);
  } finally { try { a.reader.exec('COMMIT'); } catch { /* */ } a.reader.close(); }
  // (나) 워커 되돌림(fail)
  const b = await pin('waitfail.db');
  try {
    const p = W.walWriteTurn(b.db); const st = settled(p);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(st.done, false, '되밀기로 기다리는 중');
    const warn = console.warn; console.warn = () => {};
    const t0 = Date.now();
    try { W._failWalCheckpointerForTest('시험'); } finally { console.warn = warn; }
    const release = await p; release();
    assert.ok(Date.now() - t0 < 1_500, `되돌리면 곧 풀린다(${Date.now() - t0}ms)`);
    assert.equal(W.walOffloadStatus().pressureGiveUps, 0, '시한 포기가 아니다');
  } finally { try { b.reader.exec('COMMIT'); } catch { /* */ } b.reader.close(); b.db.close(); }
});

test('⑥ 소스 고정 — 주 연결에 0 을 넣는 줄 · 크기를 보지 않는 간격 판정이 돌아오지 않게', () => {
  const main = stripComments(fs.readFileSync(path.join(SRC, 'util/walCheckpointer.js'), 'utf8'));
  assert.doesNotMatch(main, /setAuto\(\s*db\s*,\s*0\s*\)/, '주 연결 자동 체크포인트 0 금지(3.81.0 회귀)');
  // 3.84.0 병합: 되밀기는 FIFO 줄 머리에서 펌프가 기다린다 — 상한을 넘으면 빠른 길 · 바로 넘김을 쓰지 않는다(줄 앞에서 따로 기다리면 부른 순서가 깨졌다)
  assert.match(main, /const pressured = overSoft\(e\);\s*if \(!pressured && !e\.q\?\.length && Atomics\.compareExchange/, 'walWriteTurn 빠른 길은 상한 아래에서만');
  assert.match(main, /mono\(\) - e\.chainAt < HANDOFF_BUDGET_MS && !overSoft\(e\)\)/, '바로 넘김도 상한 아래에서만');
  assert.match(main, /if \(overSoft\(e\)\) \{[\s\S]{0,400}_stat\.pressureWaits\+\+/, '펌프가 줄 머리에서 되밀기를 기다린다');
  assert.doesNotMatch(main, /walPressure\(/, '줄 앞에서 따로 기다리는 옛 되밀기 없음');
  assert.match(main, /journal_size_limit=\$\{_limitBytes\}/, '주 연결 journal_size_limit');
  assert.match(main, /_limitBytes = Math\.min\(opts\.limitBytes \?\? LIMIT_BYTES, _softBytes\)/, '자르는 크기 ≤ 상한(시험 주입도)');
  const wk = stripComments(fs.readFileSync(path.join(SRC, 'util/walCheckpointerWorker.js'), 'utf8'));
  assert.match(wk, /if \(!big && now - c\.lastAt < GAP_MS\) continue;/, '상한을 넘으면 간격을 기다리지 않는다');
  assert.match(wk, /journal_size_limit=\$\{LIMIT\}/, '워커 연결 journal_size_limit(다시 시작한 첫 커밋이 자른다)');
  assert.match(wk, /const LIMIT = Math\.min\(SOFT,/, '워커도 자르는 크기 ≤ 상한');
  assert.match(wk, /m\.op === 'kick'/, '주 스레드의 kick 을 받는다');
});

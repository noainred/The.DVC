import './_isolateConfig.js';
/**
 * v3.84 WAL 반증 2 — 워커 등록 다시 시도(X1) · 쓰기 차례 깨우기(R3) · 기본 주기(R2) 회귀 고정(util/walCheckpointer.js · walCheckpointerWorker.js).
 *
 *  X1(v3.80 부터 — 재현): 워커 연결은 busy_timeout 0 이라 등록 중 스키마 읽기가 주 스레드 쓰기와 겹치면 'database is locked' 로 한 번에 실패했고
 *    (켬 회차 10번 중 3번은 추정 — 사유 포착 1회 + strace 추정 2회 · WAL 반증 3 모형(부하 섞임): **새 DB 파일**에 첫 스키마 · 쓰기가 들어가는 순간 3/40 · 1/80, 남은 WAL · 기존 파일은 0),
 *    그 파일은 프로세스가 끝날 때까지 'off'(주 스레드 1,000쪽 자동 체크포인트 — host-temp.db 가 빠진 회차는 주 스레드 fsync 432회 · 51초) · 다시 시도도 로그도 없었다.
 *    → 잠김이면 다시 시도(간격 주입) · 끝내 못 하면 거절 + 파일 이름 · 사유 · 시도 수 로그 · 그 사이 닫히면 그만둔다 · 잠김이 아닌 실패는 다시 시도하지 않는다.
 *    잠김은 다른 연결의 locking_mode=EXCLUSIVE 로 만든다(WAL 에서 그 연결이 닫힐 때까지 다른 연결의 쓰기 · 스키마 읽기가 'database is locked').
 *  R3(변이 생존): 연결을 닫을 때 쓰기 차례를 기다리던 쓰기를 깨우는 Atomics.notify 를 지워도 녹색이었다(최대 1초 늦음).
 *  R2(변이 생존): 워커 기본 주기(TICK_MS)가 시험에 없었다. WAL 반증 3 T2: 모듈 첫 값(_opts) · 워커 쪽 기본값 리터럴도 시험 밖이었다(Y13 · Y14 생존).
 *  WAL 반증 3 T1(재현 — 부하에서 거짓 실패): ① · ④ 가 고정 sleep(120 · 250ms) 안에 워커가 첫 시도를 해야 통과했다(CPU 하나로 묶으면 ④ 12/12 · ① 8/8 실패) →
 *    워커의 'add-retry' 알림(addRetries)을 기다린다 · ④ 의 '남은 시도 간격이 지났다' 는 벽시계가 아니라 워커 박동 수로 잰다(부하에도 헛통과 · 거짓 실패 없이).
 *  WAL 반증 3 T6: 같은 파일의 둘째 연결은 'add' 를 다시 보내지 않고 마지막 연결이 닫힐 때만 'remove' — X12 동치가 기대는 불변조건.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openRawDb } from './_rawDb.js';

let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
const W = await import('../src/util/walCheckpointer.js');
const { openSqlite } = await import('../src/util/sqliteOpen.js');
// WAL 반증 4 R-c: 실제 경로로 — 연결의 db.location() 은 심볼릭 링크를 풀어 돌려준다(임시 폴더가 링크면 등록 키 · /proc 핸들 비교가 어긋난다)
const DIR = fs.realpathSync(fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'waladd-')));
test.after(async () => { await W._resetWalCheckpointerForTest(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(20); } return false; };
const warnsOf = () => { const list = []; const orig = console.warn; console.warn = (...a) => { list.push(a.map(String).join(' ')); }; return { list, restore: () => { console.warn = orig; } }; };

/** 잠긴 파일 — 다른 연결이 locking_mode=EXCLUSIVE 로 쓴 뒤 쥐고 있다. 주 연결(db)은 잠김 중에도 열린다(쓰지 않는다). */
async function lockedFile(name) {
  const { DatabaseSync } = await import('node:sqlite');
  const file = path.join(DIR, name);
  const z = openRawDb(file); z.exec('PRAGMA journal_mode=WAL; CREATE TABLE t (x); INSERT INTO t VALUES (1);'); z.close();
  const holder = new DatabaseSync(file);
  holder.exec('PRAGMA locking_mode=EXCLUSIVE;'); holder.exec('BEGIN IMMEDIATE; INSERT INTO t VALUES (2); COMMIT;');
  const db = new DatabaseSync(file);
  // 시험 전제: 정말 잠겼다(워커의 등록 첫 단계와 같은 문장)
  const probe = new DatabaseSync(file);
  assert.throws(() => probe.exec('PRAGMA busy_timeout=0; PRAGMA synchronous=NORMAL; PRAGMA journal_size_limit=4194304;'), /locked/, '시험 전제: 잠김');
  probe.close();
  return { file, holder, db };
}

test('X1 ① 잠겼다 풀리면 다시 시도해 워커가 맡는다(거절 · 로그 없음)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, addRetryMs: [50, 200, 400, 800, 1600] });
  const { file, holder, db } = await lockedFile('busy-then-free.db');
  const w = warnsOf();
  try {
    assert.equal(W.offloadWal(db, file), true);
    // 첫 시도가 잠김으로 실패해 다시 시도를 잡았다는 알림을 기다린다(T1 — 고정 sleep 은 워커가 늦게 뜨면 거짓 실패)
    assert.ok(await until(() => W.walOffloadStatus().addRetries >= 1, 10_000), `다시 시도 알림(${JSON.stringify(W.walOffloadStatus())})`);
    assert.equal(W.walOffloadStatus().files.pending, 1, '잠긴 동안 거절하지 않고 기다린다(예전에는 바로 off)');
    assert.equal(W.walOffloadStatus().refused, 0);
    holder.close();
    assert.ok(await until(() => W.walOffloadStatus().files.on === 1, 5_000), JSON.stringify(W.walOffloadStatus().files));
    assert.ok(W.walOffloadStatus().addRetries >= 1, `다시 시도 수(${W.walOffloadStatus().addRetries})`);
    assert.equal(W.walOffloadStatus().refused, 0);
    assert.equal(w.list.filter((x) => /맡지 못했습니다/.test(x)).length, 0);
  } finally { w.restore(); db.close(); }
});

test('X1 ② 끝내 잠겨 있으면 시도 수만큼 다시 시도한 뒤 거절하고 로그를 남긴다(파일 이름만 — 경로 없음)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, addRetryMs: [10, 10, 10, 10, 10] });
  const { file, holder, db } = await lockedFile('busy-forever.db');
  const w = warnsOf();
  try {
    assert.equal(W.offloadWal(db, file), true);
    assert.ok(await until(() => W.walOffloadStatus().files.off === 1, 5_000), JSON.stringify(W.walOffloadStatus().files));
    const st = W.walOffloadStatus();
    assert.equal(st.refused, 1);
    assert.equal(st.addRetries, 5, '주입한 간격 5개 = 다시 시도 5번');
    const line = w.list.find((x) => /맡지 못했습니다/.test(x)) || '';
    assert.match(line, /busy-forever\.db 를 맡지 못했습니다/);
    assert.match(line, /locked/);
    assert.match(line, /6번 시도/);
    assert.ok(!line.includes(DIR), '경로는 싣지 않는다');
  } finally { w.restore(); holder.close(); db.close(); }
});

test('X1 ③ 잠김이 아닌 실패(데이터베이스가 아닌 파일)는 다시 시도하지 않고 바로 거절 · 로그', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const { DatabaseSync } = await import('node:sqlite');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, addRetryMs: [200, 200, 200, 200, 200] });
  const file = path.join(DIR, 'not-a-db.db');
  fs.writeFileSync(file, 'x'.repeat(8192));
  const db = new DatabaseSync(file);
  const w = warnsOf();
  try {
    assert.equal(W.offloadWal(db, file), true);
    assert.ok(await until(() => W.walOffloadStatus().files.off === 1, 3_000));
    assert.equal(W.walOffloadStatus().addRetries, 0, '잠김이 아니면 다시 시도하지 않는다');
    assert.match(w.list.find((x) => /맡지 못했습니다/.test(x)) || '', /not-a-db\.db 를 맡지 못했습니다\(.+ · 1번 시도\)/);
  } finally { w.restore(); try { db.close(); } catch { /* */ } }
});

test('X1 ④ 다시 시도 중에 연결이 닫히면(remove) 그 등록은 그만둔다 — 잠김이 풀려도 워커가 그 파일을 열지 않는다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 100, gapMs: 60_000, addRetryMs: [150, 150, 150, 150, 150] });
  const { file, holder, db } = await lockedFile('busy-closed.db');
  const beats = []; const added = []; const removed = [];
  try {
    assert.equal(W.offloadWal(db, file), true);
    W._walWorkerForTest().on('message', (m) => { if (m?.op === 'beat') beats.push(Number(m.files)); if (m?.op === 'added') added.push(m); if (m?.op === 'removed') removed.push(m); });
    // 시험 전제: 등록이 실제로 잠김으로 한 번 이상 실패해 다시 시도를 기다린다(변이 검증 정정 — 처음 판은 워커가 뜨기(약 70ms) 전에 닫아
    //   'add' 가 아예 가지 않았고, 다시 시도 경로를 한 번도 지나지 않은 채 통과했다 · X02 · X03 생존). WAL 반증 3 T1: 고정 250ms 대신 다시 시도 알림을 기다린다.
    assert.ok(await until(() => W.walOffloadStatus().addRetries >= 1, 10_000), `다시 시도 알림(${JSON.stringify(W.walOffloadStatus())})`);
    assert.equal(W.walOffloadStatus().files.pending, 1, '잠겨서 다시 시도를 기다린다');
    assert.equal(added.length, 0, '아직 답(맡음 · 거절)이 없다');
    db.close();          // release → remove
    assert.ok(await until(() => removed.length >= 1, 10_000), '워커가 remove 를 받았다(그 뒤에 잠김을 푼다 — 순서를 시간에 맡기지 않는다)');
    holder.close();      // 이제 열 수 있다 — 그만둔 시도가 살아 있으면 다음 간격에 연다
    // 남은 시도 간격(150ms × 최대 5)을 워커 시계로 넘긴다 — 박동 12번(100ms 간격 = 워커 안에서 1.2초 · 타이머는 시각 순으로 돈다).
    //   벽시계 sleep 이면 부하에서 워커 타이머가 아직 안 돌아 헛통과할 수 있었다.
    const b0 = beats.length;
    assert.ok(await until(() => beats.length - b0 >= 12, 20_000), `박동(${beats.length - b0})`);
    assert.equal(beats.at(-1), 0, `워커가 연 파일 수(${beats.join(',')}) — 닫힌 파일을 다시 열지 않는다`);
    assert.equal(added.length, 0, `닫힌 파일의 등록 답이 없어야 한다(${JSON.stringify(added)})`);
  } finally { try { holder.close(); } catch { /* */ } }
});

test('X1 ⑤ 실패한 등록 연결은 닫는다 — 끝내 거절해도 그 파일의 핸들이 시도 수만큼 남지 않는다(리눅스 /proc)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  try { fs.readdirSync('/proc/self/fd'); } catch { return t.skip('/proc 없음'); }
  const fdsOf = (file) => { let n = 0; for (const fd of fs.readdirSync('/proc/self/fd')) { try { if (fs.readlinkSync(`/proc/self/fd/${fd}`) === file) n++; } catch { /* 닫힘 */ } } return n; };
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, addRetryMs: [10, 10, 10, 10, 10] });
  const { file, holder, db } = await lockedFile('busy-fds.db');
  const w = warnsOf();
  try {
    const before = fdsOf(file);
    assert.equal(W.offloadWal(db, file), true);
    assert.ok(await until(() => W.walOffloadStatus().files.off === 1, 5_000));
    assert.equal(W.walOffloadStatus().addRetries, 5, '다시 시도 5번을 지났다(전제)');
    assert.equal(fdsOf(file), before, `등록 전 ${before}개 → 거절 뒤 ${fdsOf(file)}개 — 실패한 연결 6개가 열린 채 남지 않는다`);
  } finally { w.restore(); holder.close(); db.close(); }
});

test('R3 연결을 닫으면 쓰기 차례를 기다리던 쓰기가 곧 풀린다(Atomics.notify — 1초 쪼개기까지 기다리지 않는다)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const { DatabaseSync } = await import('node:sqlite');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000 });
  const db = openSqlite(new DatabaseSync(path.join(DIR, 'notify.db')), { walWorker: true });
  db.exec('CREATE TABLE IF NOT EXISTS t (k INTEGER PRIMARY KEY)');
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
  const gate = W._walGateForTest(db);
  Atomics.store(gate, 0, 2);   // 워커가 차례를 쥔 것처럼
  const p = W.walWriteTurn(db);
  const st = { done: false }; p.then(() => { st.done = true; }, () => { st.done = true; });
  await sleep(150);
  assert.equal(st.done, false, '차례를 기다리는 중');
  const t0 = Date.now();
  db.close();
  const release = await p; release();
  assert.ok(Date.now() - t0 < 500, `닫으면 곧 풀린다(${Date.now() - t0}ms — 1초 쪼개기가 아니라)`);
});

test('R2 운영 상수 — 워커 주기 · 간격 · 등록 다시 시도 간격 · 자르는 크기 하한 · 식힘 상한', async () => {
  const WK = await import('../src/util/walCheckpointerWorker.js');
  assert.ok(W.TICK_MS >= 500 && W.TICK_MS <= 5_000, `워커 주기는 초 단위 — 상한을 넘은 WAL 을 늦게 보지 않게(${W.TICK_MS})`);
  assert.ok(W.GAP_MS >= W.TICK_MS && W.GAP_MS <= 60_000, `간격(${W.GAP_MS})`);
  assert.ok(W.LIMIT_BYTES >= 1024 * 1024, `자르는 크기 하한(${W.LIMIT_BYTES}) — 0 · 음수면 다시 시작마다 파일을 잘라 늘리기를 되풀이한다`);
  assert.ok(W.PRESSURE_COOL_MS <= 5 * 60_000, `식힘 상한(${W.PRESSURE_COOL_MS}) — 길면 막힌 뒤 오래 되밀기가 꺼져 WAL 이 방어선까지 자란다`);
  const r = WK.ADD_RETRY_MS;
  assert.ok(r.length >= 3 && r.length <= 10, `다시 시도 횟수(${r.length})`);
  assert.ok(r.every((x, i) => x > 0 && (i === 0 || x >= r[i - 1])), '간격은 양수 · 늘어난다');
  assert.ok(r.reduce((a, b) => a + b, 0) <= 60_000, '다 합해 1분 안 — 그 뒤에는 거절하고 로그를 남긴다');
  assert.equal(WK.isBusyError(new Error('database is locked')), true);
  assert.equal(WK.isBusyError(new Error('database table is locked')), true);
  assert.equal(WK.isBusyError(new Error('file is not a database')), false);
  // WAL 반증 3 T2: 워커 쪽 기본값 = 주 스레드 상수 · 모듈 첫 값(시험 재설정 전)도 상수(새 모듈 인스턴스로 본다 — 앞 시험의 재설정이 덮지 않게)
  assert.equal(WK.DEFAULT_TICK_MS, W.TICK_MS);
  assert.equal(WK.DEFAULT_GAP_MS, W.GAP_MS);
  const fresh = await import(`../src/util/walCheckpointer.js?t2=${process.pid}`);
  const st = fresh.walOffloadStatus();
  assert.deepEqual([st.tickMs, st.gapMs], [W.TICK_MS, W.GAP_MS], `모듈 첫 주기(${st.tickMs} · ${st.gapMs})`);
  // WAL 반증 4 U1: 인자 없는 재설정의 기본값도 상수(변이 Y14 · V9 생존)
  await W._resetWalCheckpointerForTest();
  assert.deepEqual([W.walOffloadStatus().tickMs, W.walOffloadStatus().gapMs], [W.TICK_MS, W.GAP_MS], '재설정 기본 주기');
});

test('T6 같은 파일의 둘째 연결은 등록을 다시 보내지 않는다 · 마지막 연결이 닫힐 때만 remove · 다시 열면 새 순번으로 add', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const { DatabaseSync } = await import('node:sqlite');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000 });
  const file = path.join(DIR, 'two-conns.db');
  const a = openSqlite(new DatabaseSync(file), { walWorker: true });
  a.exec('CREATE TABLE IF NOT EXISTS t (k INTEGER PRIMARY KEY)');
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
  const wk = W._walWorkerForTest();
  const sent = []; const orig = wk.postMessage.bind(wk);
  wk.postMessage = (m, ...r) => { if (m && (m.op === 'add' || m.op === 'remove')) sent.push(`${m.op}:${path.basename(m.file)}:${m.seq ?? ''}`); return orig(m, ...r); };
  try {
    const b = openSqlite(new DatabaseSync(file), { walWorker: true });
    assert.deepEqual(sent, [], '둘째 연결 — add 없음(같은 등록을 함께 쓴다)');
    a.close();
    assert.deepEqual(sent, [], '연결이 남아 있으면 remove 없음');
    b.close();
    assert.equal(sent.length, 1); assert.match(sent[0], /^remove:two-conns\.db:\d+$/, '마지막 연결이 닫힐 때 remove 한 번(v3.84.0 병합: main v3.82 의 remove 는 순번을 싣는다 — walReleased 가 그 답을 기다린다)');
    const c = openSqlite(new DatabaseSync(file), { walWorker: true });
    assert.equal(sent.length, 2); assert.match(sent[1], /^add:two-conns\.db:\d+$/, '다시 열면 add(새 순번)');
    // 다시 시도 알림은 지금 등록의 순번일 때만 센다(닫았다 다시 연 파일에 늦게 온 옛 시도의 알림은 세지 않는다 — 변이 Z10)
    const seq = Number(sent[1].split(':').pop());
    const r0 = W.walOffloadStatus().addRetries;
    W._onMessageForTest({ op: 'add-retry', file, seq: seq - 1, attempt: 1 });
    assert.equal(W.walOffloadStatus().addRetries, r0, '옛 순번 알림은 세지 않는다');
    W._onMessageForTest({ op: 'add-retry', file, seq, attempt: 1 });
    assert.equal(W.walOffloadStatus().addRetries, r0 + 1, '지금 순번 알림은 센다');
    c.close();
  } finally { wk.postMessage = orig; }
});

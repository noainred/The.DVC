import './_isolateConfig.js';
/**
 * v3.82 — WAL 체크포인트 워커를 수명 중 **지우는 파일**(기간 파일 · vmperf)까지 넓힌 것의 회귀 고정(util/walCheckpointer.js 머리말 ⚠).
 *   ① walReleased: 주 연결을 닫은 직후에는 아직(워커 답 전 — false) · 답이 오면 true · 등록한 적 없는 파일은 바로 true · 다른 표기(상대 경로)도 같은 파일 ·
 *      답을 기다리는 사이 다시 열리면 false · 모르는 seq 의 답은 다른 지우기를 풀지 않는다 · 워커가 죽으면 스레드가 끝난 뒤 true
 *   ② 워커 안전망: 지우고 같은 이름으로 다시 만든 파일 — 옛 워커 연결을 닫지 않는다(닫으면 SQLite 가 새 파일의 `-wal` · `-shm` 을 경로로 지워
 *      커밋된 행이 다른 연결에 보이지 않았다) · 박동이 그 수(zombies)를 싣는다
 *   ③ walTryTurn: 비어 있으면 잡는다 · 워커가 쥐면 기다리지 않고 빈 해제(trySkips) · 등록 안 된 연결 · 되돌린 뒤는 빈 해제 · 두 번 놓아도 한 번
 *   ④ withWalTurn: fn 이 도는 동안 차례를 쥔다 · 값을 돌려준다 · 던져도 놓는다 · fn 이 Promise 를 돌려주면 TypeError(차례를 await 너머로 쥐지 않는다)
 *   ⑤ 기간 파일 지우기(pruneMonthFiles): 워커 답 뒤에 지운다(파일 · -wal · -shm 이 다 사라진다) · 답을 기다리는 사이 다시 열리면 지우지 않고 미룬다
 *   ⑥ vmperf 파일 지우기(dropVmperfDb — 비동기): 답 뒤에 지운다 · 그 사이 다시 열리면 null(미룸 — 지울 파일 없음 0 과 구별 · 반증 S2) · 파일 유지
 *   ⑦ 운영 배선(소스): 넓힌 DB 8개가 walWorker · 지우는 파일 둘은 지우기 전에 walReleased · 차례를 잡은 쓰기는 BEGIN 이 던져도 놓는다 ·
 *      ping 롤업 시드는 경계를 차례를 얻은 **뒤에** 읽고 끝 표지도 차례 안에서(반증 F1)
 *   ⑧ ping 창 쓰기: 주기 창은 차례를 기다린다(워커가 쥐면 쓰지 않고 기다렸다가 놓으면 쓴다) · 종료 창은 동기 — 기다리던 앞 창을 먼저 쓰고
 *      기다리던 쪽은 다시 쓰지 않는다(창이 사라지거나 두 번 들어가지 않게) · 동기판은 워커가 쥐어도 기다리지 않는다
 *   ⑩ 워커 대상 연결을 빌려 쓰는 모듈(bm-usage 작업 DB · 로그 보관 · 월 이관 · Top-N · OS 인벤토리 기록기 · 저장소): 정리 조각 · 조각 트랜잭션마다 차례 ·
 *      쓰기가 있는 함수는 확실한 차례 · 동기 API 는 inTx 로만 · **목록 밖 모듈이 그 연결로 쓰면 걸린다**
 *   ⑪ 빌려 쓰는 모듈의 실제 쓰기(작업 DB 주기 · 변경 · 집중 · 로그 보관): 워커가 쥔 동안 기다렸다가 놓으면 쓴다 · 로그 보관 여러 묶음은 묶음마다 놓는다
 *   ⑨ 쓰기 트랜잭션은 모두 BEGIN IMMEDIATE(util/walCheckpointer.js 머리 ⚠ v3.82 정정): (가) 엔진 — 늦춘 BEGIN · 읽기 · 워커 커밋 · 쓰기 =
 *      busy_timeout 과 무관하게 곧바로 SQLITE_BUSY, IMMEDIATE 면 워커가 건너뛴다 (나) 실제 OS 인벤토리 inTx 를 워커가 차례를 쥔 동안 — 읽은 뒤 워커 커밋
 *      시도가 실패하고 쓰기가 들어간다(realOsStamp3761 간헐 실패의 원인) (다) 소스 — 워커 대상 13개 DB · 빌려 쓰는 모듈 · runSlicedTxn 에 늦춘 BEGIN 이
 *      **한 줄도 없다**(반증 F2 — '확실한 차례 안이면 늦춘 BEGIN 도 된다' 던 예전 규칙은 되돌린 직후(fail) 차례가 빈 해제가 되어 깨졌다)
 *   ⑫ ping 롤업 시드(반증 F1 재현): 차례를 기다리는 사이 대상 지우기 롤업이 경계를 내리고 새 행이 들어와도 같은 행을 두 번 세지 않는다(실행 시험 · 자식 프로세스)
 *   ⑬ 되돌린 직후(반증 F2 재현): 워커 스레드가 쓰기 잠금을 아직 쥐어도 먼저 읽는 쓰기 트랜잭션이 busy_timeout 안에서 기다렸다가 들어간다(자식 프로세스)
 *   ⑭ vmperf 삭제 미룸을 감추지 않는다(반증 S2 · R2 · R3 — 배선만. 실제 라우트 실행은 vmperfDrop3820): 응답 dropDeferred(+ 까닭 dropDeferredTimeout) · 감사 기록 · 데이터 삭제 409 · await 뒤 설정으로 판정 ·
 *      전체 합계는 끈 순간 · 미룬 표지가 있을 때만(N1 — 파일 존재로 판정하지 않는다) · 병렬(N3) · 표지를 못 남긴 미룸은 따로(반증 4차 E1 dropRetryLost)
 *   ⑮ 쓰기 차례는 부른 순서대로(FIFO — 반증 N4): 워커가 놓은 순간 막 온 쪽이 먼저 기다린 쪽을 앞지르지 않는다 · 주 스레드끼리는 바로 넘긴다 · 되돌리면 줄이 풀린다
 *   ⑯ 게스트 디스크 고아 정리 — 알려진 vCenter 목록을 차례 안에서 다시 계산(반증 N5)
 *   ⑰ 차례 대기 시한 — 주 스레드끼리 계속 넘기면(줄이 시한보다 오래 차 있어도) 해제 누락이 아니다 · 정말 놓지 않으면 되돌린다(변이 N18 생존 → 추가) ·
 *      ⑰-2 예산 안의 바로 넘김 직후 오래 쥐어도 시한은 넘겨받은 때부터(재설계 뒤 ⑰ 이 N18 을 가르지 못해 추가)
 *   ⑱ 넘김 사슬의 시간 예산(반증 R1 · Y1 · Z1): 워커가 놓은 순간 줄에 쌓인 쓰기들이 한 마이크로태스크 사슬로 이벤트 루프를 한꺼번에 막지 않는다(타이머가 사슬 사이에 낀다 — I/O 콜백에서 시작해도) · 순서는 그대로
 *   ⑲ 포화 부하에서도 워커가 체크포인트 차례를 얻는다(반증 Y2 — 양보할 때 잠금을 풀고 · 워커는 풀리기를 잠깐 기다린다) · 그 기다림에는 상한(E5)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { stripComments } from './_stripComments.js';
import { openRawDb } from './_rawDb.js';

let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
const W = await import('../src/util/walCheckpointer.js');
const { openSqlite } = await import('../src/util/sqliteOpen.js');
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'walrel-'));
process.env.VMPERF_DB_DIR = path.join(DIR, 'vmperf');
test.after(async () => { await W._resetWalCheckpointerForTest(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const until = async (fn, ms = 5_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };
const src = (f) => stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));

async function openDb(file, opts) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = openSqlite(new DatabaseSync(file), opts);
  db.exec('CREATE TABLE IF NOT EXISTS t (k INTEGER PRIMARY KEY, v TEXT)');
  return db;
}
function burst(db, n, from = 0) {
  const st = db.prepare('INSERT OR REPLACE INTO t (k, v) VALUES (?, ?)');
  db.exec('BEGIN'); for (let i = 0; i < n; i++) st.run(from + i, 'x'.repeat(100)); db.exec('COMMIT');
}

test('① walReleased — 워커 답을 기다린다 · 다른 표기 · 다시 열림 · 모르는 seq · 되돌림', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 50, gapMs: 0 });
  const p = path.join(DIR, 'r1.db');
  assert.equal(await W.walReleased(p), true, '등록한 적 없는 파일');

  let db = await openDb(p, { walWorker: true });
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
  burst(db, 200);
  assert.equal(await W.walReleased(p, { timeoutMs: 0 }), false, '열려 있는 동안은 false');
  db.close();
  // 같은 동기 구간 — 워커 답('removed')은 아직 이 스레드에 오지 않았다
  assert.equal(await W.walReleased(p, { timeoutMs: 0 }), false, '닫은 직후(답 전) false');
  const rel = path.relative(process.cwd(), p);
  assert.equal(await W.walReleased(rel, { timeoutMs: 0 }), false, '상대 경로 표기도 같은 파일');
  W._onMessageForTest({ op: 'removed', file: p, seq: 987_654_321 });
  assert.equal(await W.walReleased(p, { timeoutMs: 0 }), false, '모르는 seq 의 답은 이 지우기를 풀지 않는다');
  assert.equal(await W.walReleased(p), true, '워커 답이 오면 true');

  // 답을 기다리는 사이 다시 열림 → false
  db = await openDb(p, { walWorker: true });
  db.close();
  const pending = W.walReleased(p);
  const db2 = await openDb(p, { walWorker: true });
  assert.equal(await pending, false, '다시 열려 워커에 등록되면 false(지우지 말 것)');
  db2.close();
  assert.equal(await W.walReleased(p), true);

  // 워커가 죽으면(되돌림) 기다리던 지우기는 스레드가 끝난 뒤 true
  const warn = console.warn; console.warn = () => {};
  try {
    const db3 = await openDb(p, { walWorker: true });
    assert.ok(await until(() => W.walOffloadStatus().files.on === 1));
    db3.close();
    const wk = W._walWorkerForTest();
    wk.removeAllListeners('message');   // 워커의 'removed' 답이 먼저 와서 풀지 않게(fsync 에 멈춘 워커처럼 — 되돌림만 풀 수 있다)
    let exited = false; wk.once('exit', () => { exited = true; });
    W._failWalCheckpointerForTest('시험');
    assert.equal(await W.walReleased(p, { timeoutMs: 2_000 }), true, '되돌린 뒤 — 워커 스레드가 끝나면 풀린다');
    assert.equal(exited, true, '풀린 것은 워커 스레드가 끝난 **뒤**(그 연결이 사라진 뒤 — 반증 T3: 되돌리는 순간 풀면 변이가 살아남았다)');
    // 되돌린 뒤 연 연결은 등록되지 않는다 — 닫고 바로 true
    const db4 = await openDb(p, { walWorker: true });
    db4.close();
    assert.equal(await W.walReleased(p, { timeoutMs: 0 }), true);
  } finally { console.warn = warn; }
});

test('② 워커 안전망 — 지우고 다시 만든 파일의 WAL 을 옛 워커 연결이 지우지 않는다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const { DatabaseSync } = await import('node:sqlite');
  await W._resetWalCheckpointerForTest({ tickMs: 50, gapMs: 60_000 });   // 체크포인트는 하지 않게(첫 틱만) — 닫힘 경로만 본다
  const p = path.join(DIR, 'z.db');
  const old = await openDb(p, { walWorker: true });
  burst(old, 300);
  assert.ok(await until(() => W.walOffloadStatus().files.on === 1), '워커가 그 파일 연결을 열었다');
  // walReleased 없이 지우고(시험 정리 · 운영의 예외 경로) 같은 이름으로 새 DB 를 만든다 — 옛 주 연결 · 옛 워커 연결은 지워진 inode 를 쥐고 있다
  for (const x of ['', '-wal', '-shm']) fs.rmSync(`${p}${x}`, { force: true });
  const fresh = openRawDb(p);
  fresh.exec('PRAGMA journal_mode=WAL; CREATE TABLE n (k INTEGER PRIMARY KEY, v TEXT)');
  fresh.exec('BEGIN IMMEDIATE'); for (let i = 0; i < 50; i++) fresh.prepare('INSERT INTO n VALUES (?, ?)').run(i, 'new'); fresh.exec('COMMIT');
  assert.ok(fs.existsSync(`${p}-wal`), '새 파일의 WAL');
  old.close();   // → 워커 'remove' — 옛 inode 의 마지막 연결
  assert.equal(await W.walReleased(p), true, '워커 답');
  assert.ok(fs.existsSync(`${p}-wal`), '새 파일의 -wal 이 남아 있다(옛 연결이 경로로 지우지 않았다)');
  assert.ok(fs.existsSync(`${p}-shm`), '새 파일의 -shm 이 남아 있다');
  const other = new DatabaseSync(p);
  try {
    assert.equal(Number(other.prepare('SELECT COUNT(*) c FROM n').get().c), 50, '다른 연결에도 새 파일의 커밋이 보인다');
  } finally { other.close(); }
  assert.ok(await until(() => W.walOffloadStatus().zombies >= 1), `박동이 닫지 않고 쥔 연결 수를 싣는다(${W.walOffloadStatus().zombies})`);
  fresh.close();
});

test('③ walTryTurn — 비어 있으면 잡고 · 워커가 쥐면 기다리지 않는다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0 });
  const db = await openDb(path.join(DIR, 'try.db'), { walWorker: true });
  const lock = W._walGateForTest(db);
  assert.ok(lock);
  const done = W.walTryTurn(db);
  assert.equal(Atomics.load(lock, 0), 1, '주 스레드가 잡았다');
  done(); assert.equal(Atomics.load(lock, 0), 0, '놓았다');
  Atomics.store(lock, 0, 1);   // 남이 다시 잡은 것처럼
  done(); assert.equal(Atomics.load(lock, 0), 1, '두 번 놓아도 한 번 — 남의 차례를 풀지 않는다');
  Atomics.store(lock, 0, 2);   // 워커가 쥔 것처럼
  const skips0 = W.walOffloadStatus().trySkips;
  const t0 = performance.now();
  const d2 = W.walTryTurn(db);
  // 기다렸다면 워커 차례 대기 시한(GATE_WAIT_MS 60초)까지 멈춘다 — 상한은 그것과 확실히 갈리는 값(200ms 이하 절대 상한 금지 — TESTDOC2613-02)
  assert.ok(performance.now() - t0 < 5_000, '기다리지 않는다');
  assert.equal(Atomics.load(lock, 0), 2, '워커 차례를 건드리지 않는다');
  assert.equal(W.walOffloadStatus().trySkips, skips0 + 1);
  d2(); assert.equal(Atomics.load(lock, 0), 2, '빈 해제 — 워커 차례를 풀지 않는다');
  Atomics.store(lock, 0, 0);
  const { DatabaseSync } = await import('node:sqlite');
  const plain = new DatabaseSync(':memory:');
  W.walTryTurn(plain)();   // 등록 안 된 연결 — 빈 해제
  plain.close();
  const warn = console.warn; console.warn = () => {};
  try {
    W._failWalCheckpointerForTest('시험');
    const d3 = W.walTryTurn(db);
    assert.equal(Atomics.load(lock, 0), 0, '되돌린 뒤에는 잡지 않는다');
    d3();
  } finally { console.warn = warn; }
  db.close();
});

test('④ withWalTurn — fn 동안 쥐고 · 던져도 놓고 · 비동기 fn 은 거부', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0 });
  const db = await openDb(path.join(DIR, 'with.db'), { walWorker: true });
  const lock = W._walGateForTest(db);
  let inside = null;
  const v = await W.withWalTurn(db, () => { inside = Atomics.load(lock, 0); return db.prepare('INSERT INTO t (k, v) VALUES (1, ?)').run('a').changes; });
  assert.equal(inside, 1, 'fn 이 도는 동안 차례를 쥐었다');
  assert.equal(v, 1, '값을 돌려준다');
  assert.equal(Atomics.load(lock, 0), 0);
  await assert.rejects(W.withWalTurn(db, () => { throw new Error('일부러'); }), /일부러/);
  assert.equal(Atomics.load(lock, 0), 0, '던져도 놓는다');
  await assert.rejects(W.withWalTurn(db, async () => 1), TypeError);
  assert.equal(Atomics.load(lock, 0), 0, '비동기 fn 을 거부하고 놓는다');
  db.close();
});

test('⑤ 기간 파일 지우기 — 워커 답 뒤에 · 기다리는 사이 다시 열리면 미룬다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 50, gapMs: 0 });
  const M = await import('../src/bmusage/monthStore.js');
  const DAY = 86_400_000;
  const now = Date.now();
  const make = async (ts) => {
    const key = M.periodKeyOf('top', ts);
    await M.withPeriodFile('top', key, { create: true }, async (db) => { assert.ok(db, '기간 파일을 만들었다'); db.exec('PRAGMA user_version=7'); });
    return key;
  };
  const k1 = await make(now - 40 * DAY);
  const name = M.listFamilyFiles('top').find((f) => f.key === k1).name;
  const base = path.join(M.dbDir(), name);
  // 다시 열기 경합: 지우기가 워커 답을 기다리는 사이 같은 파일을 연다 → 지우지 않고 미룬다
  const pr = M.pruneMonthFiles({ keepDays: { top: 7 }, now });
  const reopened = M.withPeriodFile('top', k1, { create: false }, async (db) => { assert.ok(db, '다시 열었다'); });
  const r1 = await pr; await reopened;
  assert.ok(r1.deferred.some((d) => d === `${name}:wal` || d === `${name}:reopened`), `미룸 ${JSON.stringify(r1.deferred)}`);
  assert.ok(!r1.filesDeleted.includes(name));
  assert.ok(M.listFamilyFiles('top').some((f) => f.key === k1), '파일이 남았다');
  // 경합이 없으면 지운다 — 파일 · -wal · -shm 이 모두 사라진다
  const r2 = await M.pruneMonthFiles({ keepDays: { top: 7 }, now });
  assert.ok(r2.filesDeleted.includes(name), JSON.stringify(r2));
  assert.ok(!M.listFamilyFiles('top').some((f) => f.key === k1), '지웠다');
  for (const x of ['', '-wal', '-shm']) assert.equal(fs.existsSync(`${base}${x}`), false, `${x || '본체'} 없음`);
  assert.equal(W.walOffloadStatus().zombies, 0, '정상 경로에서는 닫지 못한 워커 연결이 없다');
});

test('⑥ vmperf 지우기 — 워커 답 뒤에 · 그 사이 다시 열리면 지우지 않는다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 50, gapMs: 0 });
  const V = await import('../src/metrics/vmperfDb.js');
  const ts = Date.now();
  await V.insertVmperf('vc-race', [{ metric: 'vm_cpu_alloc_mhz', k: 'vc-race', v: 1 }], ts);
  const file = path.join(process.env.VMPERF_DB_DIR, `${V.dbFileName('vc-race')}.db`);
  assert.ok(fs.existsSync(file));
  const warn = console.warn; const seen = []; console.warn = (m) => seen.push(String(m));
  let n1;
  try {
    const pd = V.dropVmperfDb('vc-race');
    const ins = V.insertVmperf('vc-race', [{ metric: 'vm_cpu_alloc_mhz', k: 'vc-race', v: 2 }], ts + 1);   // 기다리는 사이 다시 연다
    n1 = await pd; await ins;
  } finally { console.warn = warn; }
  assert.equal(n1, null, '다시 열렸으면 지우지 않는다(null = 미룸 — 지울 파일 없음 0 과 구별: 반증 S2)');
  assert.ok(fs.existsSync(file), '파일 유지');
  assert.ok(seen.some((m) => /지우지 않았습니다/.test(m)), '경고를 남긴다');
  const n2 = await V.dropVmperfDb('vc-race');
  assert.ok(n2 >= 1, `지운 파일 ${n2}`);
  for (const x of ['', '-wal', '-shm']) assert.equal(fs.existsSync(`${file}${x}`), false, `${x || '본체'} 없음`);
});

test('⑦ 운영 배선 — 넓힌 DB · 지우기 전 walReleased · BEGIN 이 던져도 차례를 놓는다', () => {
  const WIDE = ['bmusage/db.js', 'bmusage/monthStore.js', 'metrics/vmperfDb.js', 'ping/db.js', 'inventory/osDb.js', 'pdu/db.js', 'guestdisk/db.js', 'linkcheck/db.js'];
  for (const f of WIDE) assert.match(src(f), /walWorker:\s*true/, `${f} 는 워커로 옮겼다`);
  // 모든 BEGIN 은 차례 안에서 — 같은 맨 앞 칸 함수 안에서 BEGIN 수 ≤ 차례 수(walGate3800 ③ 과 같은 판정). 내보내지 않는 동기 도우미(function x(…))는
  //   그 도우미를 부르는 자리마다 같은 판정. 여는 때 한 번 도는 마이그레이션(아래 OPEN_ONCE — OS 인벤토리 upgrade 는 디스크가 가득일 때 1분마다 다시)만 예외 —
  //   워커 등록 직후라 차례 경합이 드물고 기동 1회다.
  const OPEN_ONCE = { 'bmusage/db.js': /^async function openDb|^function openDb|^async function open\b|^function open\b/, 'inventory/osDb.js': /^function upgrade\(/, 'linkcheck/db.js': /^export function migrateLinkDailyMsN\(/ };
  const TURN = /(walWriteTurn|walTryTurn|withWalTurn|inWriteTurn)\(/g;
  for (const f of WIDE) {
    const L = src(f).split('\n');
    // 맨 앞 칸 함수마다: 차례가 필요한 쓰기 수(BEGIN + BEGIN 을 품은 내보내지 않는 동기 도우미 호출) ≤ 차례 수.
    //   도우미 자신의 BEGIN 은 그 도우미를 부르는 함수가 진다(변이 검증 — 함수 끝이 아니라 BEGIN 줄까지만 세던 앞 판은 같은 함수의 다른 차례에 기대 빠진 차례를 놓쳤다).
    const starts = L.map((x, i) => (/^(export\s+)?(async\s+)?function\b/.test(x) ? i : -1)).filter((i) => i >= 0);
    const fns = starts.map((st, n) => ({ st, head: L[st], body: L.slice(st, n + 1 < starts.length ? starts[n + 1] : L.length).join('\n') }));
    //   ping/db.js 는 여는 함수(initSqlite) 하나에 BEGIN 이 셋이라 이 셈 대신 아래에서 자리마다 본다.
    const helpers = f === 'ping/db.js' ? [] : fns.filter((x) => /^function\s+\w+\(/.test(x.head) && /exec\('BEGIN/.test(x.body) && !(OPEN_ONCE[f] && OPEN_ONCE[f].test(x.head))).map((x) => /^function\s+(\w+)\(/.exec(x.head)[1]);
    let begins = 0;
    for (const fn of fns) {
      const nb = (fn.body.match(/exec\('BEGIN/g) || []).length;
      begins += nb;
      const isHelper = helpers.some((h) => new RegExp(`^function\\s+${h}\\(`).test(fn.head));
      if (isHelper) continue;
      if (OPEN_ONCE[f] && OPEN_ONCE[f].test(fn.head)) continue;
      if (f === 'ping/db.js') continue;
      const calls = helpers.reduce((acc, h) => acc + (fn.body.match(new RegExp(`\\b${h}\\(`, 'g')) || []).length, 0);
      const turns = (fn.body.match(TURN) || []).length - (fn.body.match(/turn: \(\) => walWriteTurn\(/g) || []).length;   // 조각 함수의 turn 옵션은 아래에서 따로 본다
      assert.ok(turns >= nb + calls, `${f}:${fn.st + 1} ${fn.head.trim().slice(0, 60)} — BEGIN ${nb} + 도우미 호출 ${calls} > 차례 ${turns}`);
    }
    for (const h of helpers) assert.ok(fns.some((x) => !new RegExp(`^function\\s+${h}\\(`).test(x.head) && new RegExp(`\\b${h}\\(`).test(x.body)), `${f}: 도우미 ${h} 를 부르는 곳`);
    assert.ok(begins >= 1 || f === 'bmusage/monthStore.js' || f === 'linkcheck/db.js', `${f} BEGIN ${begins}`);
    for (const l of L.filter((x) => x.includes('chunkedDelete(') && !/import/.test(x))) assert.match(l, /turn: \(\) => walWriteTurn\(/, `${f}: ${l.trim().slice(0, 90)} — 정리 조각도 차례`);
    // runSlicedTxn 호출(괄호 짝으로 끝까지)마다 turn
    const S = L.join('\n');
    for (let k = S.indexOf('runSlicedTxn('); k >= 0; k = S.indexOf('runSlicedTxn(', k + 1)) {
      if (/import[^;]*$/.test(S.slice(Math.max(0, k - 200), k)) && !/;\s*$/.test(S.slice(Math.max(0, k - 200), k))) continue;
      let d = 0; let e = k + 'runSlicedTxn'.length;
      for (; e < S.length; e++) { if (S[e] === '(') d++; else if (S[e] === ')') { d--; if (d === 0) break; } }
      const call = S.slice(k, e + 1);
      if (/^runSlicedTxn\(db, list|^runSlicedTxn\(db, rows|^runSlicedTxn\(db, results/.test(call) || call.length > 60) assert.match(call, /turn: \(\) => walWriteTurn\(/, `${f}: runSlicedTxn 조각도 차례 — ${call.slice(0, 60)}`);
    }
  }
  // ping 은 여는 함수 하나 안에 BEGIN 셋이라 위 셈이 무르다 — 자리마다 본다
  const pg = src('ping/db.js');
  assert.equal((pg.match(/\binsertRows\(/g) || []).length, 2, 'insertRows 를 부르는 곳은 둘(주기 · 종료)');
  assert.match(pg, /const turnDone = await walWriteTurn\(db\);\s*try \{ if \(skip && skip\(\)\) return false; insertRows\(rows\); return true; \} finally \{ turnDone\(\); \}/, '주기 창 — 차례를 기다린다');
  assert.match(pg, /const turnDone = walTryTurn\(db\);\s*try \{ insertRows\(rows\); \} finally \{ turnDone\(\); \}/, '종료 창 — 비어 있으면 잡는다');
  // 시드 조각 — 경계(seedUpto)는 차례를 얻은 **뒤에** 읽는다(반증 F1: 기다리기 전에 계산한 next 로 시드하면 재사용 rowid 행을 두 번 센다 — 실행은 ⑫)
  assert.match(pg, /let next;\s*const turnDone = await walWriteTurn\(db\);\s*try \{\s*if \(!\(at < seedUpto\)\) break;\s*next = Math\.min\(seedUpto, at \+ SEED_CHUNK_ROWS\);\s*db\.exec\('BEGIN IMMEDIATE'\);\s*try \{ seedChunk\.run/, '롤업 시드 조각');
  assert.doesNotMatch(pg, /Math\.min\(seedUpto, at \+ SEED_CHUNK_ROWS\);\s*const turnDone = await walWriteTurn/, '시드 경계를 차례 전에 계산하지 않는다');
  assert.match(pg, /await withWalTurn\(db, \(\) => metaSet\.run\('rollup_v1', 'done'\)\);/, '시드 끝 표지도 차례 안에서(차례 없는 자동 커밋은 워커의 다시 시작 fsync 를 주 스레드가 기다릴 수 있다)');
  assert.match(pg, /const turnDone = walTryTurn\(db\);\s*try \{ db\.exec\('BEGIN IMMEDIATE'\); \} catch \(e\) \{ turnDone\(\); throw e; \}\s*try \{\s*if \(!bounded\) dropHourAll/, '대상 지우기 롤업');
  assert.match(src('ping/monitor.js'), /write: createPingWriter\(\(\) => dbNow, getPingDb\)/, '연속 측정 엔진은 차례를 기다리는 창 쓰기');
  assert.match(src('ping/monitor.js'), /write\(rows, \{ final: reason === 'stop' \}\)/, '종료 창 표지');
  for (const f of ['bmusage/topStore.js']) {
    const S = src(f);
    assert.equal((S.match(/runSlicedTxn\(db, /g) || []).length, (S.match(/turn: \(\) => walWriteTurn\(db\)/g) || []).length, 'Top-N 조각 트랜잭션마다 차례');
    assert.ok((S.match(/runSlicedTxn\(db, /g) || []).length >= 2);
  }
  // 지우는 파일 둘 — unlink · rm 앞에 같은 함수 안에서 await walReleased
  const ms = src('bmusage/monthStore.js');
  assert.match(ms, /if \(!\(await walReleased\(path\.join\(dbDir\(\), f\.name\)\)\)\) \{ out\.deferred\.push\(`\$\{f\.name\}:wal`\); continue; \}\s*if \(_open\.has\(f\.name\) \|\| opening\.has\(f\.name\)\) \{[\s\S]{0,80}?continue; \}\s*try \{\s*for \(const x of \['', '-wal', '-shm'\]\) \{ try \{ fs\.unlinkSync/, '기간 파일 — 답 · 다시 열림 확인 뒤 같은 동기 구간에서 지운다');
  const vp = src('metrics/vmperfDb.js');
  // 반증 R3: 까닭까지(walReleaseState) — 'released' 이고 이 모듈이 다시 열지 않았을 때만 지운다. 그 밖은 null + why.cause
  assert.match(vp, /const state = await walReleaseState\(base, \{ timeoutMs: releaseTimeoutMs \}\);\s*const cause = \(open\.has\(file\) \|\| opening\.has\(file\)\) \? 'reopened' : \(state === 'released' \? null : state\);\s*if \(cause\) \{\s*if \(why\) why\.cause = cause;[\s\S]{0,300}?return null;\s*\}\s*let removed = 0;\s*for \(const p of \[base/, 'vmperf — 답 · 다시 열림 확인 뒤 지운다');
  // 지우는 다른 곳이 생기면(새 unlink · rm) 여기서 걸린다 — 같은 규약을 지키는지 보고 더할 것
  for (const f of WIDE.concat(['bmusage/topStore.js'])) {
    // vmperf 의 전체 합계 미룬 삭제 표지(.total-drop-pending — DB 가 아닌 표지 파일 · 반증 S2)는 세지 않는다
    const hits = (src(f).match(/fs\.(unlinkSync|rmSync|unlink|rm)\((?!TOTAL_PENDING\(\))/g) || []).length;
    const expect = f === 'bmusage/monthStore.js' || f === 'metrics/vmperfDb.js' ? 1 : 0;
    assert.equal(hits, expect, `${f} 파일 지우기 ${hits}곳`);
  }
  // 차례를 변수로 잡은 곳은 BEGIN 이 던지는 경로 · 끝(finally)에서 놓는다
  for (const f of WIDE) {
    const L = src(f).split('\n');
    L.forEach((l, i) => {
      const m = /(?:const|let)?\s*(\w+) = (?:await walWriteTurn|walTryTurn)\(/.exec(l) || /^\s*(\w+) = await walWriteTurn\(/.exec(l);
      if (!m) return;
      const v = m[1];
      const after = L.slice(i, i + 40).join('\n');
      const rel = new RegExp(`finally \\{[^}]*\\b${v}(\\?\\.)?\\(\\)`);
      assert.match(after, rel, `${f}:${i + 1} ${v} — finally 에서 놓는다`);
      // 차례를 잡은 바로 다음은 ⓐ finally 로 놓는 try 의 시작 ⓑ 'BEGIN 이 던지면 놓고 던진다' 한 줄 ⓒ 이미 그 try 안(바로 위가 try {) 중 하나 —
      //   그 사이에 BEGIN 이 맨몸으로 있으면 던질 때 차례를 쥔 채 나간다(워커가 그 파일을 영영 옮기지 못한다)
      const nx = (L[i + 1] || '').trim();
      const ok = nx === 'try {' || /^try \{ if \(skip/.test(nx) || /^try \{ insertRows\(rows\); \}/.test(nx)
        || new RegExp(`^try \\{ [\\w.]+\\.exec\\('BEGIN(?: IMMEDIATE)?'\\); \\} catch \\(e\\) \\{ ${v}\\(\\); throw e; \\}`).test(nx)
        || (L[i - 1] || '').trim() === 'try {' || (L[i - 2] || '').trim() === 'try {';
      assert.ok(ok, `${f}:${i + 2} 차례 다음 줄 '${nx.slice(0, 80)}' — BEGIN 이 던져도 놓는가`);
    });
  }
});

test('⑧ ping 창 쓰기 — 주기 창은 차례를 기다리고 · 종료 창은 기다리던 창을 먼저 동기로', async (t) => {
  const { createPingWriter } = await import('../src/ping/monitor.js');
  // (가) 가짜 DB — 차례를 손으로 연다
  const wrote = []; let open = null; const gate = new Promise((r) => { open = r; });
  const fake = {
    insertMany: (rows) => { wrote.push(rows[0].ts); },
    insertManyAsync: async (rows, { skip }) => { await gate; if (skip && skip()) return false; wrote.push(rows[0].ts); return true; },
  };
  const write = createPingWriter(() => fake, async () => fake);
  const p1 = write([{ target: 'a', ts: 1 }]);
  const p2 = write([{ target: 'a', ts: 2 }]);
  assert.deepEqual(wrote, [], '주기 창은 차례를 기다린다');
  write([{ target: 'a', ts: 3 }], { final: true });
  assert.deepEqual(wrote, [1, 2, 3], '종료 창 — 기다리던 창을 먼저(순서대로) 동기로 쓴다');
  open(); await Promise.all([p1, p2]);
  assert.deepEqual(wrote, [1, 2, 3], '기다리던 쪽은 다시 쓰지 않는다');
  // 종료가 없으면 차례를 얻은 뒤 쓴다
  const wrote2 = []; let open2 = null; const gate2 = new Promise((r) => { open2 = r; });
  const fake2 = { insertMany: (rows) => wrote2.push(['sync', rows[0].ts]), insertManyAsync: async (rows, { skip }) => { await gate2; if (skip()) return false; wrote2.push(['async', rows[0].ts]); return true; } };
  const w2 = createPingWriter(() => fake2, async () => fake2);
  const q = w2([{ ts: 9 }]); open2(); await q;
  assert.deepEqual(wrote2, [['async', 9]]);
  w2([{ ts: 10 }], { final: true });
  assert.deepEqual(wrote2, [['async', 9], ['sync', 10]], '이미 쓴 창은 종료 때 다시 쓰지 않는다');
  // 비동기판이 없는 DB(메모리 대체) · 아직 안 열린 DB
  const w3 = []; const mem = { insertMany: (rows) => w3.push(rows[0].ts) };
  createPingWriter(() => mem, async () => mem)([{ ts: 5 }]);
  assert.deepEqual(w3, [5]);
  await createPingWriter(() => null, async () => mem)([{ ts: 6 }]);
  assert.deepEqual(w3, [5, 6]);

  // (나) 실제 ping DB — 워커가 차례를 쥐면 비동기판은 기다리고, 놓으면 쓴다 · 동기판은 기다리지 않는다
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0 });
  const { getPingDb } = await import('../src/ping/db.js');
  const pdb = await getPingDb();
  assert.equal(pdb.kind, 'sqlite');
  const lock = W._walGateForTest(pdb._connForTest());
  assert.ok(lock, 'ping DB 는 워커 체크포인트 대상');
  const now = Math.floor(Date.now() / 60_000) * 60_000;
  Atomics.store(lock, 0, 2);
  let done = false;
  const pa = pdb.insertManyAsync([{ target: 't-async', ts: now, rtt: 1.5, ok: true, n: 1, fail: 0, rn: 1, mn: 1.5, mx: 1.5 }]).then((v) => { done = v; });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(done, false, '워커가 쥔 동안은 쓰지 않고 기다린다');
  assert.equal(pdb.latest('t-async'), null);
  const t0 = performance.now();
  pdb.insertMany([{ target: 't-sync', ts: now, rtt: 2, ok: true, n: 1, fail: 0, rn: 1, mn: 2, mx: 2 }]);
  assert.ok(performance.now() - t0 < 5_000, '동기판은 차례를 기다리지 않는다(기다렸다면 GATE_WAIT_MS 60초 — TESTDOC2613-02 규약상 큰 상한)');
  assert.equal(pdb.latest('t-sync')?.rtt, 2);
  assert.equal(Atomics.load(lock, 0), 2, '동기판이 워커 차례를 풀지 않았다');
  Atomics.store(lock, 0, 0); Atomics.notify(lock, 0);
  await pa;
  assert.equal(done, true);
  assert.equal(pdb.latest('t-async')?.rtt, 1.5, '놓으면 쓴다');
  assert.equal(Atomics.load(lock, 0), 0, '쓴 뒤 놓았다');
});

test('⑨ 차례를 확실히 쥐지 않은 트랜잭션은 BEGIN IMMEDIATE — 늦춘 BEGIN 은 읽은 뒤 워커 커밋이 끼면 곧바로 SQLITE_BUSY(snapshot)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const { DatabaseSync } = await import('node:sqlite');
  // 워커의 다시 시작(util/walCheckpointerWorker.js restart)과 같은 쓰기 — 다른 연결 · busy_timeout 0 · 값이 그대로인 user_version
  const workerCommit = (c) => {
    try { c.exec('BEGIN IMMEDIATE'); } catch { return false; }
    const v = Number(c.prepare('PRAGMA user_version').get().user_version);
    c.exec(`PRAGMA user_version=${v}`); c.exec('COMMIT');
    return true;
  };
  // (가) 엔진 성질 — 왜 IMMEDIATE 인가
  const p = path.join(DIR, 'snap.db');
  const a = new DatabaseSync(p);
  a.exec('PRAGMA journal_mode=WAL'); a.exec('PRAGMA busy_timeout=2000'); a.exec('CREATE TABLE t (k INTEGER PRIMARY KEY, v TEXT)');
  const b = new DatabaseSync(p); b.exec('PRAGMA busy_timeout=0');
  a.exec('BEGIN'); a.prepare('SELECT COUNT(*) c FROM t').get();
  assert.equal(workerCommit(b), true, '늦춘 BEGIN 은 쓰기 잠금을 쥐지 않는다 — 워커 커밋이 끼어든다');
  const t0 = performance.now();
  assert.throws(() => a.prepare('INSERT INTO t (k, v) VALUES (1, ?)').run('x'), (e) => (Number(e.errcode) & 0xff) === 5, 'SQLITE_BUSY');
  assert.ok(performance.now() - t0 < 1_000, 'busy_timeout(2초)을 기다리지 않고 곧바로 던진다');
  a.exec('ROLLBACK');
  a.exec('BEGIN IMMEDIATE'); a.prepare('SELECT COUNT(*) c FROM t').get();
  assert.equal(workerCommit(b), false, 'IMMEDIATE 는 BEGIN 에서 쓰기 잠금을 쥔다 — 워커는 그 틱을 건너뛴다');
  a.prepare('INSERT INTO t (k, v) VALUES (1, ?)').run('x'); a.exec('COMMIT');
  assert.equal(workerCommit(b), true, '놓은 뒤에는 워커가 다시 시작한다');
  a.close(); b.close();

  // (나) 실제 OS 인벤토리 inTx — 워커가 차례를 쥔 동안(walTryTurn 빈 해제 · 차례 없이 연다) 읽고 → 워커 커밋 시도 → 쓴다
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0 });
  const O = await import('../src/inventory/osDb.js');
  O._resetOsDb();
  const x = O.osDb();
  assert.ok(x, `OS 인벤토리 DB 를 열었다 ${O.osDbError()}`);
  const lock = W._walGateForTest(x.db);
  assert.ok(lock, 'OS 인벤토리 DB 는 워커 대상');
  const w = new DatabaseSync(O.FILE()); w.exec('PRAGMA busy_timeout=0');
  let wc = null;
  Atomics.store(lock, 0, 2);   // 워커가 차례를 쥔 것처럼
  try {
    O.inTx(x, () => {
      x.db.prepare('SELECT COUNT(*) c FROM vm_os_guest').get();   // switchToDb · 기록기처럼 먼저 읽는다
      wc = workerCommit(w);
      O.metaSet(x, 'snap3820', 'ok');
    });
  } finally { Atomics.store(lock, 0, 0); }
  assert.equal(wc, false, '읽는 동안에도 쓰기 잠금을 쥐고 있었다(BEGIN IMMEDIATE)');
  assert.equal(O.metaGet(x, 'snap3820'), 'ok', '쓰기가 들어갔다');
  w.close(); O._resetOsDb();

  // (다) 소스 — 워커 대상 13개 DB · Top-N · 빌려 쓰는 모듈 · 조각 트랜잭션 공용 함수: **늦춘 BEGIN 0**(v3.82 반증 F2 — 차례 안이어도 IMMEDIATE).
  //   되돌린 뒤에는 walWriteTurn 이 빈 해제를 바로 주는데 워커 스레드가 쓰기 잠금을 아직 쥘 수 있다 — 먼저 읽는 늦춘 BEGIN 은 곧바로 SQLITE_BUSY(실행은 ⑬).
  //   꼴: 'BEGIN' · "BEGIN" · `BEGIN` · BEGIN DEFERRED · BEGIN TRANSACTION · 'BEGIN;' 무엇이든(반증 T2 — 앞 판은 exec('BEGIN') 한 꼴만 셌다).
  const ALL = ['metrics/db.js', 'idrac/db.js', 'bmstor/historyDb.js', 'storage/db.js', 'cvp/db.js',
    'bmusage/db.js', 'bmusage/monthStore.js', 'metrics/vmperfDb.js', 'ping/db.js', 'inventory/osDb.js', 'pdu/db.js', 'guestdisk/db.js', 'linkcheck/db.js',
    'bmusage/topStore.js', 'bmusage/opsDb.js', 'bmusage/logs/store.js', 'bmusage/monthMigrate.js', 'inventory/osStore.js', 'inventory/osRecorder.js', 'util/timeSlice.js'];
  const NOT_IMMEDIATE = /['"`]\s*BEGIN\b(?!\s+IMMEDIATE\b)/g;
  let immediateTotal = 0;
  for (const f of ALL) {
    const S = src(f);
    const bad = S.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => { NOT_IMMEDIATE.lastIndex = 0; return NOT_IMMEDIATE.test(l); });
    assert.deepEqual(bad.map(([n, l]) => `${f}:${n} ${l.trim().slice(0, 80)}`), [], `${f} 늦춘 BEGIN 없음(쓰기 트랜잭션은 BEGIN IMMEDIATE)`);
    immediateTotal += (S.match(/['"`]BEGIN IMMEDIATE['"`]/g) || []).length;
  }
  // 검사기 자체(다른 꼴도 잡는가)
  for (const x of ["db.exec('BEGIN')", 'db.exec("BEGIN")', 'db.exec(`BEGIN`)', "db.exec('BEGIN DEFERRED')", "db.exec('BEGIN TRANSACTION')", "db.exec('BEGIN;')"]) { NOT_IMMEDIATE.lastIndex = 0; assert.ok(NOT_IMMEDIATE.test(x), `검사기가 ${x} 를 잡는다`); }
  for (const x of ["db.exec('BEGIN IMMEDIATE')", 'CREATE TRIGGER x AFTER INSERT ON t BEGIN SELECT 1; END']) { NOT_IMMEDIATE.lastIndex = 0; assert.ok(!NOT_IMMEDIATE.test(x), `검사기가 ${x} 는 넘긴다`); }
  // 여는 때 · 차례 없는 자리 — 이름으로 고정(되돌리면 위 셈이 잡지만 어느 자리인지 바로 보이게)
  assert.match(src('inventory/osDb.js'), /function upgrade\(db\) \{\s*db\.exec\('BEGIN IMMEDIATE'\);/, 'OS 인벤토리 upgrade');
  assert.match(src('inventory/osDb.js'), /const turnDone = walTryTurn\(x\.db\);\s*try \{\s*x\.db\.exec\('BEGIN IMMEDIATE'\);/, 'OS 인벤토리 inTx');
  assert.match(src('bmusage/db.js'), /if \(any\) \{\s*conn\.exec\('BEGIN IMMEDIATE'\);/, 'bm-usage 여는 때 이관');
  assert.match(src('util/timeSlice.js'), /db\.exec\('BEGIN IMMEDIATE'\);\s*try \{\s*do \{ step/, '조각 트랜잭션(runSlicedTxn)');
  assert.ok(immediateTotal >= 45, `셈이 비지 않았다(IMMEDIATE ${immediateTotal})`);
});

test('⑩ 워커 대상 연결을 빌려 쓰는 모듈 — 트랜잭션 · 정리 조각 · 쓰기도 차례 안에서(새로 빌려 쓰는 모듈은 여기서 걸린다)', () => {
  const CORE = ['metrics/db.js', 'idrac/db.js', 'bmstor/historyDb.js', 'storage/db.js', 'cvp/db.js',
    'bmusage/db.js', 'bmusage/monthStore.js', 'metrics/vmperfDb.js', 'ping/db.js', 'inventory/osDb.js', 'pdu/db.js', 'guestdisk/db.js', 'linkcheck/db.js'];
  const abs = new Set(CORE.map((f) => path.join(SRC, f)));
  // 비동기 쓰기 모듈(모든 쓰기 차례) · 동기 API 모듈(OS 인벤토리 — inTx 의 walTryTurn + IMMEDIATE, 정리 조각만 차례) · 읽기만/파일 이름만 쓰는 모듈
  const ASYNC = ['bmusage/opsDb.js', 'bmusage/logs/store.js', 'bmusage/monthMigrate.js', 'bmusage/topStore.js'];
  const SYNC_API = ['inventory/osStore.js', 'inventory/osRecorder.js'];
  const SAFE = ['vmseries/db.js', 'routes/api/toolsCapacity.js'];   // vmperfDb 의 파일 이름 · 지우기 함수만(쓰기 문장 없음 — 지우기는 ⑥)
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
  const found = [];
  for (const file of walk(SRC)) {
    if (abs.has(file)) continue;
    const raw = fs.readFileSync(file, 'utf8');
    const imps = [...raw.matchAll(/from\s+'(\.{1,2}\/[^']+)'/g)].map((m) => path.resolve(path.dirname(file), m[1]));
    if (!imps.some((p) => abs.has(p))) continue;
    const S = stripComments(raw);
    if (/exec\('BEGIN|chunkedDelete\(|runSlicedTxn\(|\.prepare\([^)]*\)\s*\.run\(|\b(ins|upd|del|put\w*)\.run\(/.test(S)) found.push(path.relative(SRC, file));
  }
  const known = new Set([...ASYNC, ...SYNC_API, ...SAFE]);
  for (const f of found) assert.ok(known.has(f), `${f} 가 워커 대상 연결로 쓴다 — 쓰기 차례 규약(walRelease3820 ⑩)에 넣을 것`);
  //   확실한 차례 = await walWriteTurn · withWalTurn · inWriteTurn, 또는 조각 도구(runSlicedTxn · chunkedDelete)의 turn 옵션 — 조각 도구 호출마다 turn 이 있는지는 아래 줄 검사 · ⑦ 이 본다
  const SURE = /(await walWriteTurn|withWalTurn|inWriteTurn)\(|turn: \(\) => walWriteTurn\(/;
  for (const f of [...ASYNC, ...SYNC_API]) {
    const S = src(f); const L = S.split('\n');
    for (const l of L.filter((x) => /chunkedDelete\(/.test(x) && !/import/.test(x))) assert.match(l, /turn: \(\) => walWriteTurn\(/, `${f}: ${l.trim().slice(0, 90)} — 정리 조각도 차례`);
    // 조각 트랜잭션 호출(괄호 짝으로 끝까지)마다 turn 옵션
    for (let k = S.indexOf('runSlicedTxn('); k >= 0; k = S.indexOf('runSlicedTxn(', k + 1)) {
      if (/import\s*\{[^}]*$/.test(S.slice(Math.max(0, k - 200), k))) continue;
      let d = 0; let e = k + 'runSlicedTxn'.length;
      for (; e < S.length; e++) { if (S[e] === '(') d++; else if (S[e] === ')') { d--; if (d === 0) break; } }
      assert.match(S.slice(k, e + 1), /turn: \(\) => walWriteTurn\(/, `${f}: 조각 트랜잭션마다 차례 — ${S.slice(k, k + 60)}`);
    }
    const starts = L.map((x, i) => (/^(export\s+)?(async\s+)?function\b/.test(x) ? i : -1)).filter((i) => i >= 0);
    for (const [n, st] of starts.entries()) {
      const body = L.slice(st, n + 1 < starts.length ? starts[n + 1] : L.length).join('\n');
      const nd = (body.match(/exec\('BEGIN(?: IMMEDIATE)?'\)/g) || []).length;
      if (SYNC_API.includes(f)) { assert.equal(nd, 0, `${f}:${st + 1} 동기 API 는 inTx(walTryTurn + IMMEDIATE)로만 트랜잭션`); continue; }
      const writes = body.replace(/\w+Flight\.run\(/g, '').match(/\.run\(/g) || [];
      if (nd || writes.length) assert.match(body, SURE, `${f}:${st + 1} ${L[st].trim().slice(0, 60)} — 쓰기(BEGIN ${nd} · run ${writes.length})는 확실한 차례 안에서`);
    }
  }
  assert.ok(found.includes('bmusage/opsDb.js') && found.includes('bmusage/logs/store.js') && found.includes('inventory/osRecorder.js'), `빌려 쓰는 모듈을 찾았다: ${found.join(', ')}`);
});

test('⑪ 빌려 쓰는 모듈의 실제 쓰기 — 워커가 차례를 쥔 동안 기다렸다가 놓으면 쓴다(bm-usage 작업 DB · 로그 보관)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0, gateWaitMs: 1_500 });
  const B = await import('../src/bmusage/db.js');
  const O = await import('../src/bmusage/opsDb.js');
  const LS = await import('../src/bmusage/logs/store.js');
  B._resetForTest();
  const db = await B.mainDb();
  assert.ok(db, 'bm-usage 메인 DB 를 열었다');
  const lock = W._walGateForTest(db);
  assert.ok(lock, 'bm-usage 메인 DB 는 워커 대상');
  const cases = [
    ['수집 주기 기록', () => O.cycleInsert({ agent: 'w', ts: 1_000, ms: 5 }), () => db.prepare("SELECT COUNT(*) c FROM collect_cycle WHERE agent='w'").get().c === 1],
    ['변경 일괄 쓰기', () => O.changeWriteBatch({ agent: 'w', items: [{ key: 'k1', at: 1_000, facts: { a: 1 }, events: [{ ts: 1_000, kind: 'x', item: 'y' }] }] }),
      () => db.prepare("SELECT COUNT(*) c FROM change_event WHERE agent='w'").get().c === 1],
    ['집중 세션', () => O.focusInsert({ id: 's1', agent: 'w', key: 'k1', created: 1_000, intervalS: 60, count: 1, status: 'queued' }),
      () => db.prepare("SELECT COUNT(*) c FROM focus_session WHERE id='s1'").get().c === 1],
    ['로그 보관', () => LS.logWriteBatch({ agent: 'w', items: [{ key: 'k1', at: 1_000, state: {}, status: {}, patterns: [], hours: [], sec: [] }] }),
      () => db.prepare("SELECT COUNT(*) c FROM log_cursor WHERE agent='w'").get().c === 1],
  ];
  for (const [name, run, wrote] of cases) {
    Atomics.store(lock, 0, 2);   // 워커가 차례를 쥔 것처럼
    let settled = false;
    const p = Promise.resolve().then(run).then((r) => { settled = true; return r; });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(settled, false, `${name} — 워커가 쥔 동안은 쓰지 않고 기다린다`);
    assert.equal(wrote(), false, `${name} — 아직 쓰지 않았다`);
    Atomics.store(lock, 0, 0); Atomics.notify(lock, 0);
    const r = await p;
    assert.ok(r?.ok !== false, `${name} — ${JSON.stringify(r)}`);
    assert.equal(wrote(), true, `${name} — 놓은 뒤 썼다`);
    assert.equal(Atomics.load(lock, 0), 0, `${name} — 쓴 뒤 놓았다`);
  }
  // 로그 보관 여러 묶음(sliceMs 0 — 서버마다 COMMIT · 양보): 묶음마다 차례를 놓고 다시 잡는다 — 양보 너머로 쥐면 다음 묶음이 자기 차례를 기다리다
  //   gateWaitMs 뒤 워커를 되돌렸다(변이 검증 M43)
  const t0 = performance.now();
  const r3 = await LS.logWriteBatch({ agent: 'w3', sliceMs: 0, items: [1, 2, 3].map((i) => ({ key: `k${i}`, at: 1_000, state: {}, status: {}, patterns: [], hours: [], sec: [] })) });
  assert.equal(r3.ok, true, JSON.stringify(r3));
  assert.equal(r3.batches, 3, '서버마다 한 묶음');
  assert.equal(r3.written, 3);
  assert.ok(performance.now() - t0 < 1_000, `묶음 사이에 자기 차례를 기다리지 않는다(${Math.round(performance.now() - t0)}ms)`);
  assert.equal(W.walOffloadStatus().dead, null, '워커를 되돌리지 않았다');
  assert.equal(Atomics.load(lock, 0), 0, '끝나면 놓았다');
  B._resetForTest();
});

// 자식 프로세스로 돈다(ping/db.js 는 모듈 하나에 DB 하나 — 옛 판 DB 를 새로 만들어 여는 시드 경로를 이 프로세스에서 다시 열 수 없다)
const url = (p) => JSON.stringify(pathToFileURL(path.join(SRC, p)).href);
function child(code, env = {}) {
  const dir = fs.mkdtempSync(path.join(DIR, 'c-'));
  // 스크립트 파일로 돈다 — --input-type 은 워커 스레드에 물려져 체크포인트 워커가 뜨지 못한다(워커 오류 → 되돌림 · 차례가 늘 빈 해제)
  const file = path.join(dir, 'run.mjs'); fs.writeFileSync(file, code);
  const r = spawnSync(process.execPath, ['--experimental-sqlite', '--no-warnings', file], {
    encoding: 'utf8', cwd: path.resolve(SRC, '..'), timeout: 120_000, env: { ...process.env, CONFIG_DIR: dir, TMPDIR: dir, ...env },
  });
  assert.equal(r.status, 0, `자식 실패: ${(r.stderr || '').slice(-1500)}`);
  const line = (r.stdout || '').split('\n').find((l) => l.startsWith('@@'));
  assert.ok(line, `출력 없음: ${(r.stdout || '').slice(-600)} ${(r.stderr || '').slice(-600)}`);
  return JSON.parse(line.slice(2));
}

test('⑫ ping 롤업 시드 — 차례를 기다리는 사이 경계가 내려가도 같은 행을 두 번 세지 않는다(반증 F1 재현)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  // 옛 판 DB(롤업 없음 · 표본 12만): 시드 첫 조각 (0, 50000] 을 마친 뒤 둘째 조각은 워커가 차례를 쥔 동안 기다린다 → 그 사이 최상위 행이 지워지고
  //   재사용 rowid(≤ 경계) 행이 들어와 경계를 낮춘다(DB2612-02). 기다리기 전에 계산한 next 로 시드하면 롤업 n 합이 원시보다 1 많았다.
  //   (a) 그 행을 종료 창(동기 · walTryTurn)으로 (b) 차례가 풀리는 순간 새로 온 주기 창(insertManyAsync — 기다리던 시드보다 먼저 잡는다)으로
  for (const mode of ['a', 'b']) {
    const file = path.join(DIR, `seed-${mode}.db`);
    const o = child(`
      const { DatabaseSync } = await import('node:sqlite');
      const HOUR = 3_600_000; const T0 = Math.floor(Date.now() / HOUR) * HOUR - 200 * HOUR;
      { const d = new DatabaseSync(${JSON.stringify(file)}); d.exec('PRAGMA busy_timeout = 5000');
        d.exec('PRAGMA journal_mode=WAL; CREATE TABLE samples (target TEXT NOT NULL, ts INTEGER NOT NULL, rtt REAL, ok INTEGER NOT NULL)');
        const st = d.prepare('INSERT INTO samples (target, ts, rtt, ok) VALUES (?, ?, ?, 1)');
        d.exec('BEGIN IMMEDIATE'); for (let i = 1; i <= 120000; i++) st.run('a', T0 + i * 5000, 1.0); d.exec('COMMIT'); d.close(); }
      const W = await import(${url('util/walCheckpointer.js')});
      await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0 });
      // 첫 조각 COMMIT 바로 뒤(차례를 놓은 뒤 · 양보에서 돌아오기 전) 워커가 차례를 잡은 것처럼 — 둘째 조각이 차례를 기다리게
      const FILE = ${JSON.stringify(file)};
      const ex = DatabaseSync.prototype.exec;
      let armed = false;
      DatabaseSync.prototype.exec = function (sql) {
        const r = ex.call(this, sql);
        if (!armed && sql === 'COMMIT' && this.location() === FILE && Number(this.prepare("SELECT v FROM ping_meta WHERE k='rollup_v1_progress'").get()?.v || 0) >= 50000) {
          armed = true; const lk = W._walGateForTest(this); queueMicrotask(() => Atomics.store(lk, 0, 2));
        }
        return r;
      };
      const { getPingDb } = await import(${url('ping/db.js')});
      const pdb = await getPingDb();
      const conn = pdb._connForTest();
      const lock = W._walGateForTest(conn);
      const prog = () => Number(conn.prepare("SELECT v FROM ping_meta WHERE k='rollup_v1_progress'").get()?.v || 0);
      for (let i = 0; i < 200 && !(armed && Atomics.load(lock, 0) === 2); i++) await new Promise((r) => setTimeout(r, 10));
      await new Promise((r) => setTimeout(r, 50));
      const waited = prog();
      const gateWaits = W.walOffloadStatus().gateWaits;
      conn.exec('DELETE FROM samples WHERE rowid > 60000');
      const row = { target: 'a', ts: T0 + 60001 * 5000 + 1, rtt: 1.0, ok: true };
      if (${JSON.stringify(mode)} === 'a') { pdb.insertMany([row]); Atomics.store(lock, 0, 0); Atomics.notify(lock, 0); }
      else { Atomics.store(lock, 0, 0); Atomics.notify(lock, 0); await pdb.insertManyAsync([row]); }
      const rid = Number(conn.prepare('SELECT MAX(rowid) m FROM samples').get().m);
      await pdb._rollupSeed();
      const raw = Number(conn.prepare('SELECT COUNT(*) c FROM samples').get().c);
      const hourN = Number(conn.prepare('SELECT SUM(n) s FROM samples_hourly').get().s);
      const done = conn.prepare("SELECT v FROM ping_meta WHERE k='rollup_v1'").get()?.v;
      await W._resetWalCheckpointerForTest();
      console.log('@@' + JSON.stringify({ waited, gateWaits, rid, raw, hourN, done }));
      process.exit(0);
    `, { PING_DB_PATH: file });
    assert.equal(o.waited, 50_000, `(${mode}) 시드가 첫 조각 뒤 차례를 기다렸다 ${JSON.stringify(o)}`);
    assert.ok(o.gateWaits >= 1, `(${mode}) 차례 대기가 실제로 있었다(워커가 살아 있다) ${JSON.stringify(o)}`);
    assert.ok(o.rid <= 120_000, `(${mode}) 새 행은 재사용 rowid(경계 안) ${o.rid}`);
    assert.equal(o.done, 'done', `(${mode}) 시드를 끝냈다`);
    assert.equal(o.hourN, o.raw, `(${mode}) 시간당 롤업 n 합 = 원시 표본 수(이중 계수 없음) ${JSON.stringify(o)}`);
  }
});

test('⑬ 되돌린 직후 — 워커 스레드가 쓰기 잠금을 아직 쥐어도 먼저 읽는 쓰기 트랜잭션이 곧바로 실패하지 않는다(반증 F2 재현)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  // 모의 워커: 잠금 낱말 2 + 다른 연결의 BEGIN IMMEDIATE 를 HOLD ms 동안 쥔다(다시 시작 fsync 에서 멈춘 워커 — terminate 는 네이티브 fsync 를 끊지 못한다).
  //   gateWaitMs 300 → 주 스레드가 되돌리고 빈 해제를 받는다. storage 고장 행 정리(purgeZeroCapacityRows — 표식을 먼저 읽고 지운다)는
  //   늦춘 BEGIN 이면 300ms 만에 SQLITE_BUSY 였다. IMMEDIATE 면 busy_timeout 안에서 기다렸다가 끝난다.
  const o = child(`
    import('node:sqlite').then(async ({ DatabaseSync }) => {
      const fs = await import('node:fs'); const path = await import('node:path'); const { Worker } = await import('node:worker_threads');
      let conn = null;
      const ex = DatabaseSync.prototype.exec;
      DatabaseSync.prototype.exec = function (sql) { if (!conn && /api_latest/.test(String(sql))) conn = this; return ex.call(this, sql); };
      const W = await import(${url('util/walCheckpointer.js')});
      await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0, gateWaitMs: 300 });
      const S = await import(${url('storage/db.js')});
      await S.purgeZeroCapacityRows();
      for (let i = 0; i < 100 && !(W.walOffloadStatus().files.on >= 1); i++) await new Promise((r) => setTimeout(r, 20));
      const lock = W._walGateForTest(conn);
      const hf = path.join(process.env.TMPDIR, 'hold.mjs');
      fs.writeFileSync(hf, \`
        import { workerData, parentPort } from 'node:worker_threads';
        import { DatabaseSync } from 'node:sqlite';
        const lock = new Int32Array(workerData.buf);
        const db = new DatabaseSync(workerData.file); db.exec('PRAGMA busy_timeout=0');
        Atomics.store(lock, 0, 2);
        db.exec('BEGIN IMMEDIATE'); db.exec('PRAGMA user_version=0');
        parentPort.postMessage('holding');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, workerData.hold);
        db.exec('COMMIT'); db.close();\`);
      const w = new Worker(hf, { workerData: { file: conn.location(), buf: lock.buffer, hold: 1200 } });
      const exited = new Promise((r) => w.on('exit', r));
      await new Promise((res) => w.once('message', res));
      const warn = console.warn; console.warn = () => {};
      const t0 = performance.now(); let err = null; let r = null;
      try { r = await S.purgeZeroCapacityRows(); } catch (e) { err = e; }
      const ms = Math.round(performance.now() - t0);
      console.warn = warn;
      const dead = !!W.walOffloadStatus().dead;
      await exited; await W._resetWalCheckpointerForTest();
      console.log('@@' + JSON.stringify({ ms, err: err ? String(err.message) : null, ran: r?.ran ?? null, dead }));
      process.exit(0);
    });
  `);
  assert.equal(o.dead, true, `되돌렸다(차례를 ${300}ms 넘게 못 얻음) ${JSON.stringify(o)}`);
  assert.equal(o.err, null, `곧바로 SQLITE_BUSY 로 던지지 않는다 ${JSON.stringify(o)}`);
  assert.equal(o.ran, true);
  assert.ok(o.ms >= 1_000, `워커 스레드가 쓰기 잠금을 놓을 때까지 기다렸다(${o.ms}ms)`);
});


test('⑭ vmperf 삭제 미룸을 감추지 않는다 — 배선(소스). 실제 라우트 실행은 vmperfDrop3820(반증 S2 · N1 · N2 · N3)', () => {
  const r = src('routes/api/toolsCapacity.js');
  assert.match(r, /const deferred = n === null && stillDrop\(id\);[\s\S]{0,300}?if \(deferred\) \{ dropDeferred\.push\(label\); if \(cause === 'timeout'\) dropDeferredTimeout\.push\(label\); \}\s*else if \(n\) dropped\.push\(label\);/, '미룸(null)은 지운 것과 따로 센다 · 까닭이 시한인 것은 따로(R3) · 다음 저장이 다시 지울 것만(R2)');
  assert.match(r, /if \(id === ''\) \{\s*setTotalDropPending\(deferred\);\s*if \(deferred && !totalDropPending\(\)\) \{ dropRetryLost\.push\(label\); continue; \}/, "표지를 못 남긴 미룸은 '다음 저장 때 다시' 에서 빼고 따로(반증 4차 E1) — 판정은 다음 저장이 보는 실제 상태로(5차 K1)");
  assert.match(r, /\.\.\.\(dropRetryLost\.length \? \{ dropRetryLost \} : \{\}\)/, '응답에 실린다(E1)');
  // 반증 R2: 미룸 안내 · 표지는 await 뒤의 **지금** 설정으로(기다리기 전 next 로 세우면 그 사이 다시 켠 전체 합계에 표지 — F1 꼴)
  assert.match(r, /await Promise\.all\(toDrop\.map\([\s\S]{0,400}?const cur = vmperfSettingsRefusal\(\) \? next : loadVmperfSettings\(\);[\s\S]{0,900}?const deferred = n === null && stillDrop\(id\);[\s\S]{0,300}?setTotalDropPending\(deferred\)/, '표지는 await 뒤 설정으로 판정한다(R2)');
  assert.doesNotMatch(r, /setTotalDropPending\(n === null\);/, '기다리기 전 판단만으로 표지를 세우지 않는다(R2)');
  assert.match(r, /\.\.\.\(dropDeferred\.length \? \{ dropDeferred \} : \{\}\), \.\.\.\(dropDeferredTimeout\.length \? \{ dropDeferredTimeout \} : \{\}\)/, '설정 저장 응답이 미룬 것과 그 까닭을 싣는다');
  assert.match(r, /삭제 미룸\(다음 저장 때 다시\): \$\{dropDeferred\.map\(\(x\) => `\$\{x\}\(\$\{dropDeferredTimeout\.includes\(x\) \? '워커 답 시한' : '그 사이 다시 열림'\}\)`\)/, '감사 기록에도 까닭과 함께 남긴다');
  assert.match(r, /if \(removed === null\) \{[\s\S]{0,400}?status\(409\)\.json\(\{ ok: false, deferred: true, cause: timeout \? 'timeout' : 'reopened'/, '데이터 삭제 API 는 미룸을 409 로 · 까닭과 함께(R3)');
  assert.match(r, /!next\.trackTotal && \(before\.trackTotal \|\| totalDropPending\(\)\)/, '끈 전체 합계는 끈 순간 · 미룬 표지가 있을 때만 지운다(파일 존재로 판정하지 않는다 — N1)');
  assert.doesNotMatch(r, /vmperfDiskUsage\(\)\.some\(\(u\) => u\.vcenterId === ''\)/, "'파일이 있으면 지운다' 조건으로 되돌리지 않는다(N1 — env 로 꺼 둔 설치의 옛 이력을 지웠다)");
  assert.match(r, /await Promise\.all\(toDrop\.map\(/, '파일마다 차례로 기다리지 않는다(N3)');
  assert.doesNotMatch(r, /if \(await dropVmperfDb\(/, '반환값을 참/거짓으로만 보지 않는다(null 과 0 을 구별)');
  const v = src('metrics/vmperfDb.js');
  assert.match(v, /다음 설정 저장 · 삭제 때 다시\)`\);\s*return null;/, '미룸은 null');
  assert.doesNotMatch(v, /existsSync\(TOTAL_PENDING\(\)\)/, '표지는 ENOENT 로만 없음(확인하지 못함을 없음으로 보지 않는다 — fileMissing 규약)');
});

test('⑮ 쓰기 차례는 부른 순서대로(FIFO) — 워커가 놓은 순간 막 온 쪽이 먼저 기다린 쪽을 앞지르지 않는다 · 주 스레드끼리는 바로 넘긴다(반증 N4)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0 });
  const f = path.join(DIR, 'fifo.db');
  const { DatabaseSync } = await import('node:sqlite');
  const db = openSqlite(new DatabaseSync(f), { walWorker: true });
  try {
    const lock = W._walGateForTest(db);
    assert.ok(lock, '워커에 등록된 연결');
    // (가) 워커가 쥔 동안 A 가 기다린다 → 워커가 놓는 바로 그 동기 구간에서 B 가 온다 → A 가 먼저
    const order = [];
    Atomics.store(lock, 0, 2);
    const pA = W.walWriteTurn(db).then((d) => { order.push('A'); d(); });
    await new Promise((r) => setTimeout(r, 30));
    Atomics.store(lock, 0, 0); Atomics.notify(lock, 0);
    const pB = W.walWriteTurn(db).then((d) => { order.push('B'); d(); });
    await Promise.all([pA, pB]);
    assert.deepEqual(order, ['A', 'B'], '먼저 부른 쪽이 먼저 쓴다(예전: B 가 비어 있는 잠금을 바로 잡아 앞질렀다 — 집중 세션 INSERT/UPDATE 순서 뒤바뀜)');
    // (나) 주 스레드끼리: 쥔 차례를 놓으면 줄 머리에게 바로 넘긴다(잠금은 MAIN 그대로) — 부른 순서 C, D, E
    const order2 = [];
    const y0 = W.walOffloadStatus().handoffYields;
    const dC = await W.walWriteTurn(db);
    const ps = ['D', 'E'].map((k) => W.walWriteTurn(db).then((d) => { order2.push(k); assert.equal(Atomics.load(lock, 0), 1, `${k}: 넘겨받은 차례(MAIN)`); d(); }));
    order2.push('C'); dC();
    await Promise.all(ps);
    assert.deepEqual(order2, ['C', 'D', 'E']);
    assert.equal(W.walOffloadStatus().handoffYields, y0, '짧은 쓰기는 양보 없이 바로 넘긴다(빠른 길로 받은 차례부터 사슬 시간을 잰다 — 변이 N38)');
    assert.equal(Atomics.load(lock, 0), 0, '줄이 비면 잠금을 푼다');
    // (다) 되돌리면 남은 줄은 빈 해제로 풀린다(영영 기다리지 않는다)
    Atomics.store(lock, 0, 2);
    const pF = W.walWriteTurn(db);
    await new Promise((r) => setTimeout(r, 20));
    W._failWalCheckpointerForTest('시험');
    const dF = await pF; dF();
    assert.ok(W.walOffloadStatus().dead, '되돌림');
  } finally { db.close(); await W._resetWalCheckpointerForTest(); }
});

test('⑯ 게스트 디스크 고아 정리 — 알려진 vCenter 목록은 차례를 얻은 뒤 다시 계산한다(반증 N5)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0 });
  const G = await import('../src/guestdisk/db.js');
  const now = Date.now();
  const vm = (vc, n) => ({ vmId: `${vc}:${n}`, vmName: n, allocGB: 50, usedGB: 10, partCount: 1, parts: [{ path: '/', capGB: 50, usedGB: 10 }] });
  assert.ok((await G.commitCollection('n5-old', 'OLD', [vm('n5-old', 'v1')], { ts: now })).ok);
  assert.ok((await G.commitCollection('n5-new', 'NEW', [vm('n5-new', 'v2')], { ts: now })).ok);
  const db = await G.getDb();
  const lock = W._walGateForTest(db);
  assert.ok(lock, '게스트 디스크 연결이 워커에 등록돼 있어야 시험이 뜻이 있다');
  // 차례를 기다리기 전에는 n5-new 를 모른다 → 기다리는 사이 등록됨(목록이 바뀜) → 차례 안에서 다시 계산한 목록으로 판정
  let known = new Set(['n5-other']);
  Atomics.store(lock, 0, 2);   // 워커가 차례를 쥔 것처럼
  const p = G.pruneOrphanVcenters(() => known);
  await new Promise((r) => setTimeout(r, 30));
  known = new Set(['n5-other', 'n5-new']);
  Atomics.store(lock, 0, 0); Atomics.notify(lock, 0);
  const r = await p;
  assert.equal(r.ok, true);
  assert.deepEqual(r.vcenters, ['n5-old'], `차례 안에서 다시 계산한 목록으로 판정한다 — 기다리는 사이 등록된 vCenter 의 최신 행을 지우지 않는다: ${JSON.stringify(r)}`);
  assert.equal((await G.listPartLatest(['n5-new'])).length, 1, 'n5-new 의 최신 값은 남는다');
  assert.match(src('guestdisk/service.js'), /return pruneOrphanVcenters\(\(\) => knownOf\(snap \?\? store\.get\(\)\)\.ids\);/, '운영 호출부도 함수로 넘긴다');
  await W._resetWalCheckpointerForTest();
});

// 시한(timeout): 해제 누락 판정이 빠지면 (나)의 대기가 영영 풀리지 않는다 — 멈춘 채 두지 않고 실패로(반증 재확인 2차 T · 변이 M4)
test('⑰ 차례 대기 시한 — 주 스레드끼리 계속 넘기면 해제 누락이 아니다 · 정말 놓지 않으면 되돌린다(변이 N18)', { timeout: 60_000 }, async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  // 시한을 1.5초로 줄여 — 운영 60초와 같은 판정을 짧게 본다
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0, gateWaitMs: 1_500 });
  const f = path.join(DIR, 'handoff.db');
  const { DatabaseSync } = await import('node:sqlite');
  const db = openSqlite(new DatabaseSync(f), { walWorker: true });
  try {
    assert.ok(W._walGateForTest(db), '워커에 등록된 연결');
    // (가) 쥔 쪽이 놓기 전에 다음이 줄에 선다 — 잠금은 MAIN 인 채 넘김만 이어진다. 줄은 시한의 3배 동안 비지 않는다.
    //      시한은 '같은 보유자가 이어서' 쥔 시간이어야 한다 — 넘김을 세지 않으면 1.5초 뒤 '해제 누락' 으로 잘못 되돌린다.
    const t0 = performance.now(); let n = 0;
    let d = await W.walWriteTurn(db);
    while (performance.now() - t0 < 4_500) {
      const next = W.walWriteTurn(db);
      await new Promise((r) => setTimeout(r, 20));
      d(); d = await next; n++;
    }
    d();
    assert.equal(W.walOffloadStatus().dead, null, `정상 넘김을 해제 누락으로 보지 않는다: ${JSON.stringify(W.walOffloadStatus().dead)}`);
    assert.ok(n >= 20, `넘김이 이어졌다(${n}회)`);
    // (나) 쥔 채 놓지 않으면 — 줄에 선 쪽이 시한 뒤 되돌림으로 풀린다(영영 기다리지 않는다)
    const held = await W.walWriteTurn(db);
    const r = await W.walWriteTurn(db);
    r(); held();
    const dead = W.walOffloadStatus().dead;
    assert.ok(dead, '놓지 않은 차례는 시한 뒤 되돌린다');
    assert.match(dead.reason, /해제 누락/);
  } finally { db.close(); await W._resetWalCheckpointerForTest(); }
});

test('⑰-2 예산 안의 바로 넘김 직후 오래 쥐어도 — 시한은 넘겨받은 쪽이 쥔 때부터 잰다(변이 N18 — 재설계 뒤 ⑰ 이 가르지 못해 추가)', { timeout: 60_000 }, async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  // 예산(15ms) 안에서 넘기면 잠금은 MAIN 그대로 · 펌프는 그 사이 깨지 않는다. 시한을 넘김 횟수 없이 재면 A 가 쥔 때부터 세어
  //   B 가 시한보다 짧게 쥐었어도 '해제 누락' 으로 되돌린다(펌프는 400ms 에 처음 깬다 — 그때 원본만 시계를 다시 잰다 · B 600ms < 다시 잰 뒤 400ms + 400ms).
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0, gateWaitMs: 400 });
  const f = path.join(DIR, 'handoff2.db');
  const { DatabaseSync } = await import('node:sqlite');
  const db = openSqlite(new DatabaseSync(f), { walWorker: true });
  try {
    assert.ok(W._walGateForTest(db), '워커에 등록된 연결');
    const y0 = W.walOffloadStatus().handoffYields;
    const a = await W.walWriteTurn(db);            // 빠른 길 — 사슬 시작
    const pb = W.walWriteTurn(db);                 // 줄에 선다 → 펌프가 MAIN 을 보고 시계를 건다
    const pc = W.walWriteTurn(db);                 // 줄이 비지 않게 — 펌프는 줄에 선 쪽이 있을 때만 시한을 잰다(없으면 B 를 넘겨받는 순간 펌프가 끝난다)
    a();                                           // 같은 동기 구간에서 놓는다 → 예산 안이라 B 에게 바로 넘김(잠금 MAIN 그대로). 펌프는 A 가 쥔 때 시계를 걸었다.
    //   ⚠ 놓기 전에 타이머를 기다리면 과부하에서 타이머가 늦어 예산(15ms)을 넘겨 양보 → 전제 단언이 거짓 실패했다(반증 6차 T2 — 바쁜 프로세스 12개에서 20회 중 9회)
    const b = await pb;
    assert.equal(W.walOffloadStatus().handoffYields, y0, 'A → B 는 예산 안의 바로 넘김이었다(양보 없음 — 시험의 전제)');
    await new Promise((r) => setTimeout(r, 600));  // B 가 오래 쥔다(시한보다 길지만 넘겨받은 때부터는 정상 범위)
    b();
    const c = await pc; c();
    assert.equal(W.walOffloadStatus().dead, null, `넘겨받은 쪽의 보유를 앞사람 시간까지 더해 해제 누락으로 보지 않는다: ${JSON.stringify(W.walOffloadStatus().dead)}`);
  } finally { db.close(); await W._resetWalCheckpointerForTest(); }
});

test('⑱ 넘김 사슬의 시간 예산 — 워커가 놓은 순간 줄에 쌓인 쓰기들이 이벤트 루프를 한꺼번에 막지 않는다(타이머가 사슬 사이에 낀다) · 순서는 그대로(반증 R1 · Y1)', { timeout: 60_000 }, async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0 });
  const f = path.join(DIR, 'budget.db');
  const { DatabaseSync } = await import('node:sqlite');
  const db = openSqlite(new DatabaseSync(f), { walWorker: true });
  try {
    const lock = W._walGateForTest(db);
    assert.ok(lock, '워커에 등록된 연결');
    const N = 30; const ev = []; const order = [];
    Atomics.store(lock, 0, 2);   // 워커가 쥔 동안 30개가 줄에 선다(디스크가 바쁠 때 쓰기가 쌓이는 꼴)
    const ps = [];
    for (let i = 0; i < N; i++) {
      ps.push(W.walWriteTurn(db).then((d) => {
        const s0 = performance.now(); while (performance.now() - s0 < 10) { /* 10ms 동기 쓰기 */ }
        ev.push('w'); order.push(i); d();
      }));
    }
    let done = false;
    const tick = () => { ev.push('t'); if (!done) setTimeout(tick, 1); };   // 1ms 타이머 — 타이머 단계가 돌 때마다 't'
    setTimeout(tick, 1);
    const y0 = W.walOffloadStatus().handoffYields;
    await new Promise((r) => setTimeout(r, 5));
    Atomics.store(lock, 0, 0); Atomics.notify(lock, 0);   // 워커가 놓는다
    await Promise.all(ps); done = true;
    assert.deepEqual(order, [...Array(N).keys()], '부른 순서 그대로(양보하는 틈에도 줄이 차 있어 새로 온 쪽이 끼지 못한다)');
    let run = 0; let maxRun = 0;
    for (const x of ev) { if (x === 'w') { run += 1; maxRun = Math.max(maxRun, run); } else run = 0; }
    // 예산 15ms · 쓰기 10ms → 한 사슬에 2개(펌프가 준 맨 앞 차례부터 잰다 — Y1). 사슬 사이마다 타이머가 돈다.
    //   예산이 없으면 30개가 이어지고(301ms — R1), 잠금을 쥔 채 setImmediate 로 넘기면 사슬 둘이 타이머 없이 이어졌다(4개 · 51ms — Y1).
    assert.ok(maxRun <= 3, `타이머 사이에 이어서 돈 쓰기 최대 ${maxRun}개(예산 15ms · 쓰기 10ms)`);
    assert.ok(W.walOffloadStatus().handoffYields > y0, '사슬이 예산을 넘으면 양보한다(통계)');
    // (나) 짧은 쓰기 30개는 워커가 놓은 뒤 한 사슬로 끝난다 — 펌프가 준 맨 앞 차례부터 사슬 시간을 잰다(재지 않으면 넘김마다 양보 — 변이 N35)
    Atomics.store(lock, 0, 2);
    const ps2 = []; const order3 = [];
    for (let i = 0; i < N; i++) ps2.push(W.walWriteTurn(db).then((d) => { order3.push(i); d(); }));
    const y1 = W.walOffloadStatus().handoffYields;
    Atomics.store(lock, 0, 0); Atomics.notify(lock, 0);
    await Promise.all(ps2);
    assert.deepEqual(order3, [...Array(N).keys()]);
    assert.equal(W.walOffloadStatus().handoffYields, y1, '짧은 쓰기 줄은 양보 없이 한 사슬로');
    // (다) 사슬이 I/O 콜백(fs)에서 시작해도 양보 뒤 다음 사슬은 타이머 단계를 거친 뒤에(반증 4차 Z1 — waitAsync 깨어남이 같은 비동기 핸들 회차에서 돌아
    //     사슬 둘이 타이머 없이 이어졌다: 쓰기 4개 · 41~44ms). 펌프가 양보 표지를 보면 setTimeout 0 을 한 번 기다린다.
    const ev2 = []; const order4 = []; let done2 = false;
    const tick2 = () => { ev2.push('t'); if (!done2) setTimeout(tick2, 1); };
    setTimeout(tick2, 1);
    const ps3 = await new Promise((res) => fs.stat(f, () => {
      const arr = [];
      for (let i = 0; i < N; i++) {
        arr.push(W.walWriteTurn(db).then((d) => {
          const s0 = performance.now(); while (performance.now() - s0 < 10) { /* 10ms 동기 쓰기 */ }
          ev2.push('w'); order4.push(i); d();
        }));
      }
      res(arr);
    }));
    await Promise.all(ps3); done2 = true;
    assert.deepEqual(order4, [...Array(N).keys()]);
    let run2 = 0; let maxRun2 = 0;
    for (const x of ev2) { if (x === 'w') { run2 += 1; maxRun2 = Math.max(maxRun2, run2); } else run2 = 0; }
    assert.ok(maxRun2 <= 3, `I/O 콜백에서 시작한 사슬 — 타이머 사이에 이어서 돈 쓰기 최대 ${maxRun2}개`);
  } finally { db.close(); await W._resetWalCheckpointerForTest(); }
});

test('⑲ 포화 부하에서도 워커가 체크포인트 차례를 얻는다 — 넘김 사슬은 양보할 때 잠금을 풀고 · 워커는 풀리기를 잠깐 기다린다(반증 재확인 3차 Y2)', { timeout: 60_000 }, async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  await W._resetWalCheckpointerForTest({ tickMs: 20, gapMs: 0 });
  const f = path.join(DIR, 'saturate.db');
  const { DatabaseSync } = await import('node:sqlite');
  const db = openSqlite(new DatabaseSync(f), { walWorker: true });
  try {
    db.exec('CREATE TABLE IF NOT EXISTS t (v)');
    assert.ok(await until(() => W.walOffloadStatus().files.on >= 1), '워커가 맡았다');
    const ins = db.prepare('INSERT INTO t (v) VALUES (?)');
    const c0 = W.walOffloadStatus().checkpoints;
    // 8개가 쉬지 않고 쓴다(5ms 쓰기 · 5ms 쉼) — 줄이 거의 비지 않는다
    const stopAt = performance.now() + 3_000; let writes = 0;
    const loop = async () => {
      while (performance.now() < stopAt) {
        const d = await W.walWriteTurn(db);
        try { ins.run(writes); const s0 = performance.now(); while (performance.now() - s0 < 5) { /* 5ms */ } writes += 1; } finally { d(); }
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    await Promise.all(Array.from({ length: 8 }, loop));
    const st = W.walOffloadStatus();
    assert.equal(st.dead, null, `되돌리지 않았다: ${JSON.stringify(st.dead)}`);
    // 재설계 전(잠금을 쥔 채 양보 · 워커는 틱마다 CAS 한 번): 4초에 체크포인트 1~2회 · 건너뜀 78~80회(반증 e17). 재설계 뒤 약 80회.
    assert.ok(st.checkpoints - c0 >= 10, `포화 3초 동안 워커 체크포인트 ${st.checkpoints - c0}회(쓰기 ${writes}건)`);
    // (나) 워커의 기다림에는 상한이 있다(LOCK_WAIT_MS) — 주 스레드가 차례를 놓지 않아도(해제를 잊은 프로그램 오류) 박동은 계속 온다(반증 4차 E5 — 상한을 5초로 바꾼 변이가 살아남았다)
    //     주 스레드가 차례를 **정식으로** 쥔다(워커가 체크포인트 중이면 끝나기를 기다린다). 잠금 낱말을 직접 덮어쓰면 그 순간 체크포인트 중이던 워커의 finally 가
    //     FREE 로 되돌려 워커가 기다리지 않고 체크포인트를 돌았다 — 상한을 시험하지 않은 채 통과(반증 6차 T3 — 과부하 10회 중 6회 · 박동 41번 · 건너뜀 0).
    const holdTurn = await W.walWriteTurn(db);
    ins.run(-1);   // 바뀐 WAL — 워커가 차례를 잡으려 한다
    const sk0 = W.walOffloadStatus().busySkips;
    const beats = new Set(); const t1 = performance.now();
    while (performance.now() - t1 < 2_000) { beats.add(W.walOffloadStatus().lastBeatAt); await new Promise((r) => setTimeout(r, 25)); }
    const skips = W.walOffloadStatus().busySkips - sk0;
    holdTurn();
    assert.ok(skips >= 3, `워커가 실제로 차례를 기다렸다가 건너뛰었다(시험의 전제) — 건너뜀 ${skips}번`);
    // 실측: 상한 200ms → 10번 · 500ms → 4번(반증 5차 C2 — 문턱 4 는 500ms 변이를 놓쳤다). 문턱 7 은 약 300ms 넘는 상한을 잡는다.
    assert.ok(beats.size >= 7, `차례를 못 잡아도 틱은 상한 뒤 끝난다 — 2초 동안 박동 ${beats.size}번(틱 20ms + 기다림 상한 200ms → 약 10번)`);
  } finally { db.close(); await W._resetWalCheckpointerForTest(); }
});

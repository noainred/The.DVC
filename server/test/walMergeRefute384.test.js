import './_isolateConfig.js';
/**
 * 3.84.0 병합(main 3.83.0 FIFO 차례 대기열 + 이 브랜치의 WAL 되밀기) 반증(merge-refute1) — 행동으로 고정한다.
 *
 *  M1(재현 — 보통): 되밀기 갈래가 25ms 마다 차례 시한 시계를 0 으로 되돌려, WAL 이 상한을 넘은 채 잠금이 풀리지 않으면(워커 fsync 묶임 · 주 스레드 해제 누락)
 *     60초 되돌림이 오지 않고 정지 감시(5분)까지 갔다(시한 600ms 탐침: 5초에도 끝나지 않음 — 두 부모는 700 · 600ms). 이제 되밀기 중에도 같은 쪽이 이어서 쥔 시간을 잰다.
 *     ① 잠금 고정(워커 값 · 주 스레드 값) + 큰 WAL → 시한 안에 되돌림 ② 대조: 잠금이 비거나 바뀌는 보통 되밀기는 시한을 넘겨 길어져도 되돌리지 않는다
 *  M2(시험 공백): 되밀기 중에도 부른 순서(FIFO) — 줄 머리(A)가 기다리는 사이 WAL 이 줄어든 직후 온 쓰기(B)가 A 를 앞지르지 않는다(브랜치식 '줄 앞 되밀기' 변이는 7/8 뒤집혔다)
 *  M3(시험 공백): 바로 넘김(passOn)도 상한 아래에서만 — 넘김 사슬이 상한을 넘긴 WAL 위에서 다음 쓰기에 차례를 주지 않는다
 *
 * 병합 반증 2 N1(재현 — 낮음): 쥔 쪽을 잠금 값(워커 2)만으로 가려, 워커가 놓고 1ms 안쪽에 다시 잡으면 따로 쥔 여러 번을 이어서 쥔 한 번으로 더했다 —
 *   한 번도 시한을 넘지 않은 워커를 '멈춤' 으로 되돌렸다(탐침: 짧은 쥠 + 0.2ms 틈 + 시한보다 짧은 긴 쥠). 이제 워커는 잡을 때마다 lock[1](쥠 표)을 올리고
 *   주 스레드는 같은 표가 이어질 때만 이어 센다. N1-① 오탐 없음 ② 대조(시한을 넘긴 한 번은 되돌림) ③ 진짜 워커가 표를 올린다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
const W = await import('../src/util/walCheckpointer.js');
const { openSqlite } = await import('../src/util/sqliteOpen.js');
const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'walmerge384-'));
test.after(async () => { await W._resetWalCheckpointerForTest(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const SOFT = 256 * 1024;
const walSize = (f) => { try { return fs.statSync(`${f}-wal`).size; } catch { return 0; } };
const until = async (fn, ms = 8_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 10)); } return false; };
let n = 0;
async function openDb() {
  const { DatabaseSync } = await import('node:sqlite');
  const file = path.join(DIR, `m${++n}.db`);
  const db = openSqlite(new DatabaseSync(file), { walWorker: true });
  db.exec('CREATE TABLE IF NOT EXISTS t (k INTEGER PRIMARY KEY, v TEXT)');
  assert.ok(await until(() => W.walOffloadStatus().files.on >= 1), '시험 전제: 워커가 파일을 맡았다');
  return { db, file };
}
const rows = (db, count, from = 0) => { const st = db.prepare('INSERT OR REPLACE INTO t (k, v) VALUES (?, ?)'); db.exec('BEGIN IMMEDIATE'); for (let i = 0; i < count; i++) st.run(from + i, 'y'.repeat(1000)); db.exec('COMMIT'); };
const quietWarn = async (fn) => { const w = console.warn; const got = []; console.warn = (m) => { got.push(String(m)); }; try { return { v: await fn(), got }; } finally { console.warn = w; } };

// 설정 둘: (가) 반증 탐침 꼴 — 되밀기 · 식힘이 시한보다 짧다(되밀기마다 시계를 되돌리면 영영 차지 않는다) · (나) 되밀기가 시한보다 길고 식힘이 짧다 —
//   되밀기 갈래 안에서 시한을 보지 않으면(보통 갈래에서만 보면) 되밀기 한 번(3초)을 다 기다린 뒤에야 되돌렸다(변이 W5 — (가)만으로는 생존).
const M1_CFG = [['가 되밀기 100ms · 식힘 300ms', { pressureWaitMs: 100, pressureCoolMs: 300 }], ['나 되밀기 3초 · 식힘 50ms', { pressureWaitMs: 3_000, pressureCoolMs: 50 }]];
for (const [holder, label, re] of [[2, '워커 값(fsync 에 묶인 워커)', /쓰기 차례를 \d+초 넘게 기다림/], [1, '주 스레드 값(해제 누락)', /해제 누락/]]) for (const [cfgName, cfg] of M1_CFG) {
  test(`M1 — WAL 이 상한을 넘은 채 잠금이 ${label} 으로 고정되면 차례 시한 안에 되돌린다(되밀기 순환이 시계를 되돌리지 않는다 · ${cfgName})`, { skip: sqlite ? false : 'node:sqlite 없음' }, async () => {
    const GATE = 600;
    await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, softBytes: SOFT, ...cfg, gateWaitMs: GATE, stallMs: 600_000 });
    const { db, file } = await openDb();
    const done = await W.walWriteTurn(db); rows(db, 2_000); done();
    assert.ok(walSize(file) > SOFT, `시험 전제: 상한을 넘긴 WAL(${walSize(file)})`);
    const lock = W._walGateForTest(db);
    Atomics.store(lock, 0, holder);   // 쥔 채로 멈춘 쪽(값 그대로 · 넘김 수 그대로)
    try {
      const { v: res, got } = await quietWarn(async () => {
        const t0 = Date.now(); let settled = null;
        W.walWriteTurn(db).then((rel) => { settled = Date.now() - t0; rel(); });
        await until(() => settled != null, 5_000);
        return { settled, status: W.walOffloadStatus() };
      });
      assert.ok(res.settled != null && res.settled < GATE * 3, `시한(${GATE}ms) 근처에서 풀린다 — ${res.settled}ms(예전: 5초에도 풀리지 않음 · 정지 감시 5분까지)`);
      assert.match(String(res.status.dead?.reason || ''), re, `되돌렸다(주 스레드 자동 체크포인트로) — 까닭: ${JSON.stringify(res.status.dead)}`);
      assert.ok(got.some((m) => re.test(m)), `되돌림을 알린다: ${got.join(' | ')}`);
      assert.ok(res.status.pressureWaits >= 1, '대조: 되밀기 갈래를 탔다(상한 아래의 보통 시한 갈래가 아니라)');
    } finally { Atomics.store(lock, 0, 0); Atomics.notify(lock, 0); db.close(); await W._resetWalCheckpointerForTest(); }
  });
}

test('M1 대조 — 보통 되밀기(워커가 잡았다 놓는다 · 읽는 쪽이 다시 시작을 막음)는 차례 시한보다 길어져도 되돌리지 않는다(되밀기 시한에서 포기하고 쓴다)', { skip: sqlite ? false : 'node:sqlite 없음' }, async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const GATE = 1_500;
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, softBytes: SOFT, pressureWaitMs: GATE * 2, pressureCoolMs: 60_000, gateWaitMs: GATE, stallMs: 600_000 });
  const { db, file } = await openDb();
  const done = await W.walWriteTurn(db); rows(db, 2_000); done();
  const reader = new DatabaseSync(file);   // 다시 시작을 막는다 — 되밀기가 스스로 풀리지 않는다(시한까지 간다)
  reader.exec('PRAGMA busy_timeout=0; BEGIN'); reader.prepare('SELECT COUNT(*) c FROM t').get();
  try {
    const t0 = Date.now();
    const rel = await W.walWriteTurn(db); const waited = Date.now() - t0; rel();
    const s = W.walOffloadStatus();
    assert.equal(s.dead, null, `되돌리지 않는다 — 기다림 ${waited}ms(시한 ${GATE}ms 보다 길다 · 잠금은 이어서 쥔 쪽이 없었다)`);
    assert.ok(waited >= GATE, `대조: 차례 시한보다 오래 기다렸다(${waited}ms) — 되밀기 시간을 시한으로 셌다면 되돌렸을 길이`);
    assert.equal(s.pressureGiveUps, 1, '되밀기 시한에서 포기하고 쓴다');
  } finally { try { reader.exec('COMMIT'); } catch { /* */ } reader.close(); db.close(); await W._resetWalCheckpointerForTest(); }
});

test('M1 대조 2 — 되밀기 중 잠금을 짧게 쥐었다 놓기를 되풀이하면(쥠 150ms · 빔 100ms) 쥔 시간이 이어지지 않는다 — 합이 시한을 넘어도 되돌리지 않는다(변이 W2 — 빈 잠금에 시계를 되돌림)', { skip: sqlite ? false : 'node:sqlite 없음' }, async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const GATE = 600;
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, softBytes: SOFT, pressureWaitMs: 2_500, pressureCoolMs: 60_000, gateWaitMs: GATE, stallMs: 600_000 });
  const { db, file } = await openDb();
  const done = await W.walWriteTurn(db); rows(db, 2_000); done();
  const reader = new DatabaseSync(file);   // 다시 시작을 막는다 — 빈 틈에 워커가 WAL 을 줄여 되밀기가 끝나지 않게(되밀기 갈래를 계속 탄다)
  reader.exec('PRAGMA busy_timeout=0; BEGIN'); reader.prepare('SELECT COUNT(*) c FROM t').get();
  const lock = W._walGateForTest(db);
  let stop = false;
  const toggler = (async () => {   // 워커가 잡았다 놓는 모양 — 값은 워커(2) · 한 번 쥔 시간은 시한의 1/4
    const t0 = Date.now();
    while (!stop && Date.now() - t0 < 2_000) {
      Atomics.store(lock, 0, 2); await new Promise((r) => setTimeout(r, 150));
      Atomics.store(lock, 0, 0); Atomics.notify(lock, 0); await new Promise((r) => setTimeout(r, 100));
    }
  })();
  try {
    const t0 = Date.now();
    const rel = await W.walWriteTurn(db); const waited = Date.now() - t0; rel();
    stop = true; await toggler;
    const s = W.walOffloadStatus();
    assert.equal(s.dead, null, `되돌리지 않는다 — 기다림 ${waited}ms · ${JSON.stringify(s.dead)}`);
    assert.ok(waited >= 1_500, `대조: 쥔 시간의 합이 시한(${GATE}ms)을 여러 번 넘을 만큼 기다렸다(${waited}ms)`);
    assert.equal(s.pressureGiveUps, 1, '되밀기 시한에서 포기하고 쓴다');
  } finally { stop = true; await toggler; Atomics.store(lock, 0, 0); Atomics.notify(lock, 0); try { reader.exec('COMMIT'); } catch { /* */ } reader.close(); db.close(); await W._resetWalCheckpointerForTest(); }
});

test('M2 — 되밀기 중에도 부른 순서: 줄 머리(A)가 기다리는 사이 WAL 이 줄어든 직후 온 쓰기(B)가 A 를 앞지르지 않는다(4회)', { skip: sqlite ? false : 'node:sqlite 없음' }, async () => {
  const seen = [];
  for (let it = 0; it < 4; it++) {
    await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, softBytes: SOFT, pressureWaitMs: 8_000 });
    const { db, file } = await openDb();
    try {
      const done = await W.walWriteTurn(db); rows(db, 2_000); done();
      assert.ok(walSize(file) > SOFT, '시험 전제: 상한을 넘긴 WAL');
      const order = [];
      const pA = W.walWriteTurn(db).then((rel) => { order.push('A'); rel(); });
      const t0 = Date.now();
      while (walSize(file) > SOFT && Date.now() - t0 < 10_000) await new Promise((r) => setImmediate(r));   // 워커가 줄이는 순간을 잡는다
      assert.ok(walSize(file) <= SOFT, '시험 전제: 되밀기가 WAL 을 줄였다');
      const pB = W.walWriteTurn(db).then((rel) => { order.push('B'); rel(); });
      await Promise.all([pA, pB]);
      seen.push(order.join(''));
    } finally { db.close(); }
  }
  assert.deepEqual(seen, ['AB', 'AB', 'AB', 'AB'], `먼저 부른 쓰기가 먼저 — ${seen.join(' ')}`);
  await W._resetWalCheckpointerForTest();
});

test('M3 — 바로 넘김도 상한 아래에서만: 쥔 쓰기가 WAL 을 상한 위로 올리고 놓으면 줄의 다음 쓰기는 WAL 이 줄어든 뒤에 차례를 받는다', { skip: sqlite ? false : 'node:sqlite 없음' }, async () => {
  const got = [];
  for (let it = 0; it < 3; it++) {
    await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, softBytes: SOFT, pressureWaitMs: 8_000 });
    const { db, file } = await openDb();
    try {
      const doneA = await W.walWriteTurn(db);   // 빠른 길(WAL 작음) — 넘김 사슬의 시작
      let atB = null;
      const pB = W.walWriteTurn(db).then((rel) => { atB = walSize(file); rel(); });   // 줄에 선다(A 가 쥐고 있다)
      rows(db, 320);   // 약 0.4MB — 짧은 쓰기(넘김 예산 15ms 안)로 상한을 넘긴다
      const after = walSize(file);
      doneA();
      await pB;
      got.push({ after, atB });
    } finally { db.close(); }
  }
  for (const g of got) assert.ok(g.after > SOFT, `시험 전제: A 가 상한을 넘겼다(${g.after})`);
  assert.ok(got.every((g) => g.atB <= SOFT), `B 는 WAL 이 줄어든 뒤 차례를 받는다(상한 위에서 바로 넘기지 않는다) — ${JSON.stringify(got)}`);
  await W._resetWalCheckpointerForTest();
});

// ── 병합 반증 2 N1 ───────────────────────────────────────────────────────────────────────────────────────────────
// 워커 흉내(따로 도는 스레드 — 주 스레드의 25ms 표본과 겹치지 않는 틈을 만들려면 실제로 다른 스레드여야 한다): 워커와 같은 규약으로 잡는다
//   (CAS 0→2 뒤 lock[1] 을 올린다 — walCheckpointerWorker acquire). 앞 단계 P ms 동안 H ms 쥠과 GAP 마이크로초 틈을 되풀이하고, 이어서 L ms 한 번 쥔다.
//   쥠은 ctl[0] 을 기다리는 것이라 시험이 끝낼 때 바로 깬다.
const HOLDER = `
const { workerData: d } = require('node:worker_threads');
const lock = new Int32Array(d.sab); const ctl = new Int32Array(d.ctl);
const now = () => Number(process.hrtime.bigint() / 1000n) / 1000;
const grab = () => { while (Atomics.compareExchange(lock, 0, 0, 2) !== 0) { if (Atomics.load(ctl, 0)) return false; } Atomics.add(lock, 1, 1); return true; };
const hold = (ms) => { const a = now(); Atomics.wait(ctl, 0, 0, ms); const h = Math.round(now() - a); if (h > ctl[2]) ctl[2] = h; };
const free = () => { Atomics.store(lock, 0, 0); Atomics.notify(lock, 0); };
const spin = (us) => { const a = now(); while (now() - a < us / 1000) { /* 틈 */ } };
const s = now();
if (grab()) {
  Atomics.store(ctl, 4, 1);
  let held = true;
  while (now() - s < d.P && !Atomics.load(ctl, 0)) { if (!held && !grab()) break; held = true; hold(d.H); free(); held = false; Atomics.add(ctl, 1, 1); spin(d.gapUs); }
  if (!Atomics.load(ctl, 0) && (held || grab())) { hold(d.L); free(); }
}
Atomics.store(ctl, 3, 1);
`;
async function holdRun({ P, H, L, gapUs, GATE, pressureWaitMs }) {
  const { DatabaseSync } = await import('node:sqlite');
  const { Worker } = await import('node:worker_threads');
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, softBytes: SOFT, pressureWaitMs, pressureCoolMs: 60_000, gateWaitMs: GATE, stallMs: 600_000 });
  const { db, file } = await openDb();
  const done = await W.walWriteTurn(db); rows(db, 2_000); done();
  assert.ok(walSize(file) > SOFT, `시험 전제: 상한을 넘긴 WAL(${walSize(file)})`);
  const reader = new DatabaseSync(file);   // 다시 시작을 막는다 — 되밀기가 스스로 풀리지 않게(되밀기 갈래를 계속 탄다)
  reader.exec('PRAGMA busy_timeout=0; BEGIN'); reader.prepare('SELECT COUNT(*) c FROM t').get();
  const lock = W._walGateForTest(db);
  const ctl = new Int32Array(new SharedArrayBuffer(20));   // [0] 끝내라 · [1] 틈 수 · [2] 가장 긴 한 번 쥠(ms) · [3] 끝남 · [4] 처음 잡음
  const tw = new Worker(HOLDER, { eval: true, workerData: { sab: lock.buffer, ctl: ctl.buffer, P, H, L, gapUs } });
  try {
    assert.ok(await until(() => Atomics.load(ctl, 4) === 1, 5_000), '시험 전제: 흉내 워커가 잠금을 잡았다');
    const { v: res } = await quietWarn(async () => {
      const t0 = Date.now(); let settled = null;
      W.walWriteTurn(db).then((rel) => { settled = Date.now() - t0; rel(); });
      await until(() => settled != null, P + L + pressureWaitMs + 3_000);
      return { settled, status: W.walOffloadStatus() };
    });
    return { ...res, gaps: Atomics.load(ctl, 1), longest: Atomics.load(ctl, 2), finished: Atomics.load(ctl, 3) };
  } finally {
    Atomics.store(ctl, 0, 1); Atomics.notify(ctl, 0); await tw.terminate();
    Atomics.store(lock, 0, 0); Atomics.notify(lock, 0);
    try { reader.exec('COMMIT'); } catch { /* */ } reader.close(); db.close(); await W._resetWalCheckpointerForTest();
  }
}

test('N1-① 병합 반증 2 — 따로 쥔 짧은 쥠들(0.2ms 틈) 뒤 시한보다 짧은 긴 쥠은 되돌리지 않는다(예전: 틈을 못 봐 이어 세어 시한 전에 되돌림)', { skip: sqlite ? false : 'node:sqlite 없음' }, async () => {
  const GATE = 1_000;
  const r = await holdRun({ P: 600, H: 40, L: 700, gapUs: 200, GATE, pressureWaitMs: 2_500 });
  assert.ok(r.gaps >= 5, `시험 전제: 짧은 쥠과 틈을 되풀이했다(틈 ${r.gaps}번)`);
  assert.ok(r.longest >= 650 && r.longest < GATE, `시험 전제: 마지막 한 번 쥠이 시한(${GATE}ms)보다 짧다(${r.longest}ms)`);
  assert.equal(r.status.dead, null, `되돌리지 않는다 — 한 번도 시한을 넘게 쥐지 않았다 · ${JSON.stringify(r.status.dead)} · 기다림 ${r.settled}ms`);
  assert.ok(r.settled != null && r.settled >= 1_000, `대조: 이어 셌다면 시한을 넘었을 만큼 기다렸다(${r.settled}ms — 앞 단계 600 + 긴 쥠 700)`);
  assert.equal(r.status.pressureGiveUps, 1, '되밀기 시한에서 포기하고 쓴다');
});

test('N1-② 대조 — 같은 규약으로 시한을 넘게 한 번 쥐면(표가 그대로) 시한 근처에서 되돌린다', { skip: sqlite ? false : 'node:sqlite 없음' }, async () => {
  const GATE = 1_000;
  const r = await holdRun({ P: 0, H: 0, L: 3_000, gapUs: 0, GATE, pressureWaitMs: 5_000 });
  assert.match(String(r.status.dead?.reason || ''), /쓰기 차례를 \d+초 넘게 기다림/, `되돌렸다 — ${JSON.stringify(r.status.dead)}`);
  assert.ok(r.settled != null && r.settled < GATE * 2.5, `시한 근처에서 풀린다(${r.settled}ms)`);
});

test('N1-③ 진짜 워커가 잡을 때마다 쥠 표(lock[1])를 올린다 — 잠금 공유 메모리는 두 낱말', { skip: sqlite ? false : 'node:sqlite 없음' }, async () => {
  await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 60_000, softBytes: SOFT, pressureWaitMs: 8_000 });
  const { db, file } = await openDb();
  try {
    const lock = W._walGateForTest(db);
    assert.equal(lock.length, 2, '잠금 낱말 [0] + 쥠 표 [1]');
    const k0 = Atomics.load(lock, 1);
    const done = await W.walWriteTurn(db); rows(db, 2_000); done();
    assert.ok(walSize(file) > SOFT, '시험 전제: 상한을 넘긴 WAL');
    const rel = await W.walWriteTurn(db); rel();   // 되밀기 → 워커를 부른다 → 워커가 잡고 옮기고 다시 시작한다
    assert.ok(Atomics.load(lock, 1) > k0, `워커가 잡으며 표를 올렸다(${k0} → ${Atomics.load(lock, 1)})`);
    assert.equal(W.walOffloadStatus().dead, null);
  } finally { db.close(); await W._resetWalCheckpointerForTest(); }
});

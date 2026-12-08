import './_isolateConfig.js';
/**
 * v3.80 — 이벤트 루프 멈춤(2026-12-04 프로파일 확정) 수정의 회귀 고정.
 *   ① runSlicedTxn(util/timeSlice.js) 규약: 항목 사이에서만 자른다 · 양보는 COMMIT 뒤 · onCommit 은 COMMIT 뒤 · 실패 조각만 되돌리고 멈춘다 · 첫 항목은 시간과 무관
 *   ② topStore(프로세스 Top-N) 날 파일: 조각이 나뉘어도 결과가 한 트랜잭션 판과 같다 · 실패 조각 뒤는 쓰지 않는다 · 반증 F3(COMMIT 된 조각만 기준)
 *   ③ topStore 월 파일(시간 집계): 조각이 나뉘어도 합이 같다 · 실패하면 인메모리 comm 집합을 버린다(반증 F4)
 *   ④ 쓰는 동안 타이머가 돈다(멈춤이 조각 하나 길이로 줄었다 — 1.55초 멈춤의 원인 경로)
 * 기준 시각: 실제 시각을 5분 경계로 떨어뜨린다(common.md — 제품이 실제 시각으로 날 파일을 고른다).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
const { runSlicedTxn } = await import('../src/util/timeSlice.js');
const { dayKey } = await import('../src/util/dayKey.js');
const T = await import('../src/bmusage/topStore.js');
const M = await import('../src/bmusage/monthStore.js');

const STEP = 300_000; const HOUR = 3_600_000;
let NOW = Math.floor(Date.now() / STEP) * STEP - 40 * HOUR;
while (dayKey(NOW - 6 * STEP) !== dayKey(NOW + 6 * STEP)) NOW -= STEP;

/** 가짜 연결 — exec 순서를 적는다. */
function fakeDb() {
  const log = [];
  return { log, exec(sql) { log.push(sql); } };
}

test('① runSlicedTxn — 경계 · 양보 · onCommit · 실패 조각', async () => {
  // 시간을 손으로 민다: 항목마다 10ms → sliceMs 25 이면 3개씩
  let clock = 0; const now = () => clock;
  const db = fakeDb(); const seen = []; const commits = []; let yields = 0;
  const r = await runSlicedTxn(db, [1, 2, 3, 4, 5, 6, 7], (x) => { seen.push(x); db.log.push(`run${x}`); clock += 10; }, {
    sliceMs: 25, now, onCommit: (a, b) => { commits.push([a, b]); db.log.push(`commit-cb${a}-${b}`); }, yieldFn: async () => { yields++; db.log.push('yield'); },
  });
  assert.deepEqual(r, { ok: true, done: 7, chunks: 3 });
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(commits, [[0, 3], [3, 6], [6, 7]]);
  assert.equal(yields, 2, '마지막 조각 뒤에는 양보하지 않는다');
  // v3.82(반증 F2): 조각 트랜잭션은 BEGIN IMMEDIATE — 되돌린 직후 워커 스레드가 쓰기 잠금을 쥐어도 먼저 읽는 조각이 곧바로 BUSY 로 던지지 않게(walRelease3820 ⑬).
  assert.deepEqual(db.log, ['BEGIN IMMEDIATE', 'run1', 'run2', 'run3', 'COMMIT', 'commit-cb0-3', 'yield', 'BEGIN IMMEDIATE', 'run4', 'run5', 'run6', 'COMMIT', 'commit-cb3-6', 'yield', 'BEGIN IMMEDIATE', 'run7', 'COMMIT', 'commit-cb6-7'],
    '양보는 COMMIT · onCommit 뒤에만(트랜잭션을 연 채 양보하지 않는다)');

  // 첫 항목은 시간과 무관 · sliceMs 0 이면 항목마다 한 조각
  const d2 = fakeDb(); const c2 = [];
  const r2 = await runSlicedTxn(d2, ['a', 'b', 'c'], () => { clock += 1000; }, { sliceMs: 0, now, onCommit: (a, b) => c2.push([a, b]), yieldFn: async () => {} });
  assert.deepEqual(r2, { ok: true, done: 3, chunks: 3 }); assert.deepEqual(c2, [[0, 1], [1, 2], [2, 3]]);

  // 실패: 둘째 조각 안에서 던지면 그 조각만 되돌리고 멈춘다(뒤 항목은 손대지 않는다 · 그 조각의 onCommit 은 없다)
  const d3 = fakeDb(); const s3 = []; const c3 = [];
  const r3 = await runSlicedTxn(d3, [1, 2, 3, 4, 5], (x) => { if (x === 4) throw new Error('디스크 가득'); s3.push(x); }, { sliceMs: 0, now, onCommit: (a, b) => c3.push([a, b]), yieldFn: async () => {} });
  assert.equal(r3.ok, false); assert.equal(r3.done, 3); assert.equal(r3.chunks, 3); assert.match(String(r3.error?.message), /디스크 가득/);
  assert.deepEqual(s3, [1, 2, 3], '실패 뒤 항목(5)은 처리하지 않는다');
  assert.deepEqual(c3, [[0, 1], [1, 2], [2, 3]]);
  assert.deepEqual(d3.log.slice(-2), ['BEGIN IMMEDIATE', 'ROLLBACK']);

  // COMMIT 자체가 실패해도 되돌리고 멈춘다
  const d4 = { log: [], exec(sql) { this.log.push(sql); if (sql === 'COMMIT') throw new Error('잠김'); } };
  const r4 = await runSlicedTxn(d4, [1, 2], () => {}, { sliceMs: 0, now, yieldFn: async () => {} });
  assert.equal(r4.ok, false); assert.equal(r4.done, 0); assert.deepEqual(d4.log, ['BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK']);

  // 빈 목록은 트랜잭션을 열지 않는다
  const d5 = fakeDb();
  assert.deepEqual(await runSlicedTxn(d5, [], () => {}), { ok: true, done: 0, chunks: 0 }); assert.deepEqual(d5.log, []);
});

const proc = (pid, start, cpu, { comm = 'postgres', user = 'gpadmin', rss = 3_000_000, cpuS = 1000 } = {}) => ({ pid, start, cpu, comm, user, rssKb: rss, state: 'R', cpuS, rd: 1e6, wr: 1e5, ioPerm: false });
const topOf = (cpu, { upS = 100_000 } = {}) => ({ src: 'top', dtS: 1.1, clk: 100, pageKb: 4, uptimeS: upS, nproc: 400, nrun: 3, nd: 1, cpuTotal: 50,
  candidates: cpu.length, cpu, mem: cpu.map((x) => ({ pid: x.pid, user: x.user, rssKb: x.rssKb, state: 'R', etimes: 100, comm: x.comm, start: x.start })), io: cpu, ioPerm: 0, ioUnknown: 0, unparsed: 0, capped: false });

async function dump(key, ts) {
  return M.withPeriodFile('top', M.periodKeyOf('top', ts), { create: false }, async (db) => {
    if (!db) return null;
    return {
      heads: db.prepare('SELECT key, ts, base_ts FROM top_sample WHERE key LIKE ? ORDER BY key, ts').all(`${key}%`).map((r) => `${r.key}@${(Number(r.ts) - NOW) / STEP}:${(Number(r.base_ts) - NOW) / STEP}`),
      procs: Number(db.prepare('SELECT COUNT(*) c FROM top_proc WHERE key LIKE ?').get(`${key}%`).c),
    };
  });
}
async function hourly(key, ts) {
  return M.withPeriodFile('toph', M.periodKeyOf('toph', ts), { create: false }, async (db) => (db ? db.prepare('SELECT key, comm, cpu_s, samples FROM top_proc_hourly WHERE key LIKE ? ORDER BY key, comm').all(`${key}%`).map((r) => `${r.key}/${r.comm}=${Number(r.cpu_s)}x${Number(r.samples)}`) : null));
}

test('② ③ topStore — 조각이 나뉘어도 결과가 한 트랜잭션 판과 같다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  // 서버 40대 × 3주기(전체 → 같음 → 다름) — 한 덩어리(기본 15ms 안에 끝나는 작은 묶음) vs 서버마다 한 조각
  const cycle = (pfx, k) => Array.from({ length: 40 }, (_, i) => ({ key: `${pfx}${String(i).padStart(2, '0')}`, ts: NOW + k * STEP,
    top: topOf([proc(100 + i, 7, k === 2 ? 70 : 30, { cpuS: 1000 + k * 60 }), proc(200 + i, 8, 5, { comm: 'java', cpuS: 50 + k * 6 })], { upS: 100_000 + k * 300 }) }));
  const run = async (pfx, slice) => {
    T._resetTopStoreForTest(); T._setTopSliceMsForTest(slice);
    try {
      const res = [];
      for (let k = 0; k < 3; k++) res.push(await T.topWriteBatch({ agent: '', items: cycle(pfx, k) }));
      return res.map((r) => ({ ok: r.ok, samples: r.samples, full: r.full, procRows: r.procRows, hourlyRows: r.hourlyRows }));
    } finally { T._setTopSliceMsForTest(null); }
  };
  const one = await run('A', 1e9);
  const many = await run('B', 0);
  assert.deepEqual(many, one, '세는 값이 같다');
  assert.deepEqual(one.map((r) => r.full), [40, 0, 40], '전체 → 같음(머리만) → 다름(전체)');
  const da = await dump('A', NOW); const db = await dump('B', NOW);
  assert.deepEqual(db.heads.map((x) => x.slice(1)), da.heads.map((x) => x.slice(1)), '머리(시각 · 기준 시각)가 같다');
  assert.equal(db.procs, da.procs);
  const ha = await hourly('A', NOW); const hb = await hourly('B', NOW);
  assert.deepEqual(hb.map((x) => x.slice(1)), ha.map((x) => x.slice(1)), '시간 집계 합이 같다');
});

test('② 반증 F3 — 실패 조각 뒤는 쓰지 않고, COMMIT 된 조각만 기준이 된다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  T._resetTopStoreForTest(); T._setTopSliceMsForTest(0);
  try {
    const boom = { toString() { throw new Error('주입 — 이 서버 행 쓰기 실패'); } };
    const items = ['F0', 'F1', 'F2'].map((key, i) => ({ key, ts: NOW + STEP, top: topOf([proc(300 + i, 9, 20, { user: key === 'F1' ? boom : 'root' })]) }));
    const w = await T.topWriteBatch({ agent: '', items });
    assert.equal(w.ok, false); assert.match(w.errors[0], /주입/);
    assert.equal(w.samples, 1, '세는 값은 COMMIT 된 조각만(예전: 되돌린 표본도 셌다)'); assert.equal(w.full, 1);
    const d = await dump('F', NOW + STEP);
    assert.deepEqual(d.heads, ['F0@1:1'], 'F1 조각은 되돌렸고 F2 는 쓰지 않았다');
    // 다음 주기 — F0 은 기준이 있어 ‘같음’(머리만), F1 · F2 는 기준이 없어 전체(빈 기준을 가리키는 ‘같음’ 머리가 없다)
    const again = ['F0', 'F1', 'F2'].map((key, i) => ({ key, ts: NOW + 2 * STEP, top: topOf([proc(300 + i, 9, 21)], { upS: 100_300 }) }));
    const w2 = await T.topWriteBatch({ agent: '', items: again });
    assert.equal(w2.ok, true); assert.equal(w2.samples, 3); assert.equal(w2.full, 2);
    const d2 = await dump('F', NOW + STEP);
    assert.deepEqual(d2.heads, ['F0@1:1', 'F0@2:1', 'F1@2:2', 'F2@2:2']);
  } finally { T._setTopSliceMsForTest(null); }
});

test('③ 반증 F4 — 조각으로 나눠 써도 시간당 comm 상한은 재시작 뒤에 다시 열리지 않는다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  T._resetTopStoreForTest();
  const h0 = Math.floor((NOW - 3 * HOUR) / HOUR) * HOUR + 5 * 60_000;
  // 30개 comm(상한 24 넘음) — 첫 주기는 증분이 없어 RSS 만 · 둘째 주기부터 CPU 초
  const many = (pfx, n, cpuS) => topOf(Array.from({ length: n }, (_, i) => proc(1000 + i, 3, 1, { comm: `${pfx}${i}`, cpuS })));
  await T.topWriteBatch({ agent: '', items: [{ key: 'H4', ts: h0, top: many('a', 30, 10) }] });
  const first = await hourly('H4', h0);
  assert.equal(first.filter((x) => !x.includes('(기타)')).length, T.HOURLY_COMMS_MAX, '상한 24 + (기타)');
  // 재시작을 흉내(인메모리 비움) → 새 comm 20개 — 파일의 기존 24개로 집합을 채워 모두 (기타)
  T._resetTopStoreForTest();
  await T.topWriteBatch({ agent: '', items: [{ key: 'H4', ts: h0 + STEP, top: many('c', 20, 20) }] });
  const second = await hourly('H4', h0);
  assert.equal(second.filter((x) => !x.includes('(기타)')).length, T.HOURLY_COMMS_MAX, '재시작 뒤에도 상한이 다시 열리지 않는다');
});

test('④ 쓰는 동안 타이머가 돈다 — 서버 3,000대 한 주기(조각 · 양보)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  T._resetTopStoreForTest();
  const items = (k) => Array.from({ length: 3000 }, (_, i) => ({ key: `L${i}`, ts: NOW - 20 * STEP + k * STEP,
    top: topOf(Array.from({ length: 5 }, (_, j) => proc(10 * i + j, 4, 10 + j + k * 7, { comm: `p${j}`, cpuS: 100 + k * 30 + j })), { upS: 200_000 + k * 300 }) }));
  await T.topWriteBatch({ agent: '', items: items(0) });   // 파일 · 준비문 데우기
  let maxGap = 0; let last = performance.now(); let ticks = 0;
  const iv = setInterval(() => { const n2 = performance.now(); maxGap = Math.max(maxGap, n2 - last); last = n2; ticks++; }, 5);
  const t0 = performance.now();
  const w = await T.topWriteBatch({ agent: '', items: items(1) });
  const total = performance.now() - t0;
  clearInterval(iv);
  assert.equal(w.ok, true); assert.equal(w.samples, 3000);
  // 전체 시간이 길 때만 판정한다(빠른 장비에서 시간이 짧으면 볼 것이 없다). 최장 간격 ≤ 전체의 1/3 이면 쪼개졌다(한 덩어리면 간격 ≈ 전체 —
  //   변이 실측: 조각을 끈 판 최장 66ms/전체 102ms(1,200대) · 고친 판 34~37ms/125~150ms).
  console.log(`[④] 최장 간격 ${Math.round(maxGap)}ms · 전체 ${Math.round(total)}ms · 틱 ${ticks}`);
  if (total >= 120) assert.ok(maxGap <= Math.max(total / 3, 60), `최장 간격 ${Math.round(maxGap)}ms · 전체 ${Math.round(total)}ms · 틱 ${ticks}`);
});

test('⑤ metrics insertManyAsync — 조각으로 나눠도 insertMany 와 같은 원본 · 롤업 · 최신값', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const { getMetricsDb } = await import('../src/metrics/db.js');
  const db = await getMetricsDb();
  assert.equal(db.kind, 'sqlite');
  const { DatabaseSync } = await import('node:sqlite');
  const { config } = await import('../src/config.js');
  const H = Math.floor((NOW - 5 * HOUR) / HOUR) * HOUR;
  // 온도(dead-band 대상)와 일반 계열 — 둘째 표본은 온도가 그대로라 원본에서 생략되고 롤업에는 들어간다
  const rowsAt = (pfx, k) => [
    ...Array.from({ length: 30 }, (_, i) => ({ metric: `temp_${pfx}`, k: `h${i}`, v: 40 + (i % 3) })),
    ...Array.from({ length: 30 }, (_, i) => ({ metric: `cpu_${pfx}`, k: `h${i}`, v: 10 + i + k })),
  ];
  // 최신값 캐시를 먼저 채운다(빈 계열도 캐시가 생긴다) — 그 뒤 적재가 캐시를 고쳐야 한다(DB 를 다시 읽지 않는다)
  db.latestAll('cpu_a'); db.latestAll('cpu_b');
  for (let k = 0; k < 3; k++) {
    const ts = H + 60_000 * (k + 1);
    db.insertMany(rowsAt('a', k), ts);
    const r = await db.insertManyAsync(rowsAt('b', k), ts, { sliceMs: 0 });
    assert.equal(r.chunks, 60, '행마다 한 조각(sliceMs 0)');
  }
  const raw = new DatabaseSync(config.temp.dbPath, { readOnly: true });
  try {
    const pick = (sql, pfx) => raw.prepare(sql).all(`%\\_${pfx}`).map((x) => JSON.stringify({ ...x, metric: String(x.metric).replace(/_[ab]$/, '') }));
    const sa = pick("SELECT metric, k, v, ts FROM samples WHERE metric LIKE ? ESCAPE '\\' ORDER BY metric, k, ts", 'a');
    const sb = pick("SELECT metric, k, v, ts FROM samples WHERE metric LIKE ? ESCAPE '\\' ORDER BY metric, k, ts", 'b');
    assert.equal(sa.length, 30 + 90, '온도는 첫 표본만 원본(dead-band) · 일반은 3번 모두');
    assert.deepEqual(sb, sa, '원본이 같다');
    const ha = pick("SELECT metric, k, h, n, sum, mn, mx FROM samples_hourly WHERE metric LIKE ? ESCAPE '\\' ORDER BY metric, k, h", 'a');
    const hb = pick("SELECT metric, k, h, n, sum, mn, mx FROM samples_hourly WHERE metric LIKE ? ESCAPE '\\' ORDER BY metric, k, h", 'b');
    assert.equal(ha.length, 60); assert.deepEqual(hb, ha, '시간 롤업(생략분 포함)이 같다');
  } finally { raw.close(); }
  const la = db.latestAll('cpu_a'); const lb = db.latestAll('cpu_b');
  assert.deepEqual([...lb.entries()], [...la.entries()], '최신값이 같다');
});

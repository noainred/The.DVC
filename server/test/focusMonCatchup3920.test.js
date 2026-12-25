/**
 * 서버 집중 모니터링 — 요약 따라잡기(1분 요약 백필 · 1시간 요약 할 일 찾기)가 대상 수와 무관하게 짧게 끊기고, 재시작 때 이어서 한다.
 *
 * 왜(2026-12-16 운영 CPU 프로파일 — 메인 스레드가 바쁜 시간의 78% 가 focusmon/db.js): 예전 질의는 minute 색인으로 **전 대상**의 줄을 훑으며 줄마다
 *   target 을 읽으러 표를 찾아갔다. 6시간 조각 한 번(동기 SQL)이 100대 60ms · 400대 369ms(실측)라 '한 번에 60ms 만 일한다' 는 조각 약속이 깨졌고,
 *   포탈이 재시작할 때마다(자동 업그레이드) 보관 기간 전체를 다시 훑었다(400대 × 2일 실측: 96회 · 11초 — 30일이면 그 15배).
 *
 * 고정하는 것:
 *  - 조각 질의는 **색인만** 읽는다(기본 키 색인 — 원본 줄을 읽지 않는다 · 실행 계획) · 대상 목록은 색인을 대상 단위로 건너뛴다(전체 훑기 없음).
 *  - 새 질의의 결과 = 예전 한 문장 질의의 결과(같은 구멍을 찾는다).
 *  - 시간 기준으로 **대상 사이에서** 멈추고 다음 호출이 그 대상부터 잇는다(대상이 많아도 한 호출이 조각 시한을 크게 넘지 않는다) · 빠뜨리는 대상이 없다.
 *  - **디스크에 남기는 진행 상태가 없다**(세 번째 설계 — rollup.js 머리말): 진행 표지를 두 번 만들었고 두 번 다 반증이 깼다('여기까지 끝' 과 메모리의 할 일이 어긋나는 순서).
 *    질의가 싸졌으므로 기동 때마다 처음부터 찾는다 — 아래 '반증 A · B · C · E · 2회차 Q' 시험은 그 순서들이 이제 재시작 한 번으로(또는 같은 프로세스에서) 낫는다는 것을 고정한다.
 *  - 찾기는 지금 시간도 본다 · 조각의 끝은 조각을 시작할 때 굳힌다 · 할 일이 상한이면 버리지 않고 기다린다 · 기록기가 적지 못한 할 일은 자리가 나면 다시 찾는다 ·
 *    1시간 요약 쓰기가 실패하면 할 일을 되돌린다 · DB 를 못 연 기동은 '끝' 이라 하지 않는다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fmcatch-'));
process.env.CONFIG_DIR = DIR;
after(() => { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* */ } });

const db = await import('../src/focusmon/db.js');
const rollup = await import('../src/focusmon/rollup.js');
const CODEC = await import('../src/focusmon/codec.js');
const SUM = await import('../src/focusmon/summary.js');
const { stripComments } = await import('./_stripComments.js');

const HOUR = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const NOW = HOUR + 30 * 60_000;
const MIN = (t) => Math.floor(t / 60_000);
function blockOf(minute, v) { const b = CODEC.newBlock(minute); for (const s of [1000, 3000]) CODEC.appendToBlock(b, minute * 60_000 + s, new Map([['s.cpu', v], ['c.pct', v]]), null); return b; }
const mRow = (target, minute, v = 10) => ({ kind: 'm', target, minute, n: 2, data: CODEC.encodeBlock(blockOf(minute, v)) });
const sRow = (target, minute, v = 10) => ({ kind: 's1', target, minute, data: SUM.encodeSum(SUM.summarizeBlock(blockOf(minute, v))) });
const T = Array.from({ length: 12 }, (_, i) => `t-${String(i).padStart(2, '0')}`);
const START = MIN(NOW) - 20 * 60;          // 20시간 전부터
const END = MIN(NOW) - 5;
// 대상 12 · 20시간(10분 간격) — 구멍: t-03 은 요약이 하나도 없다 · t-07 은 3시간 전 한 시간만 요약이 없다. 원본이 없는 분은 없다.
const HOLE7 = [MIN(NOW) - 4 * 60, MIN(NOW) - 3 * 60];
{
  const rows = [];
  for (let m = START; m < END; m += 10) for (const t of T) {
    rows.push(mRow(t, m));
    const hole = t === 't-03' || (t === 't-07' && m >= HOLE7[0] && m < HOLE7[1]);
    if (!hole) rows.push(sRow(t, m));
  }
  assert.ok((await db.writeBlocks(rows)).ok);
}
const drain = async (fn, max = 5000) => { let n = 0; for (let i = 0; i < max && fn(); i++) n += 1; return n; };

test('조각 질의는 색인만 읽는다 — 원본 줄을 훑지 않는다(실행 계획) · 대상 목록은 색인을 대상 단위로 건너뛴다', async () => {
  const plan = (sql) => db._planForTest(sql);
  const p1 = plan("SELECT m.minute FROM fm_metric m WHERE m.target = 'x' AND m.minute > ? AND m.minute < ? AND NOT EXISTS (SELECT 1 FROM fm_sum1 s WHERE s.target = m.target AND s.minute = m.minute) ORDER BY m.minute");
  assert.match(p1, /SEARCH m USING COVERING INDEX sqlite_autoindex_fm_metric_1 \(target=\? AND minute>\? AND minute<\?\)/, p1);
  assert.match(p1, /SEARCH s USING COVERING INDEX sqlite_autoindex_fm_sum1_1 \(target=\? AND minute=\?\)/, p1);
  const p2 = plan("SELECT DISTINCT s.minute / 60 FROM fm_sum1 s WHERE s.target = 'x' AND s.minute >= ? AND s.minute < ? AND NOT EXISTS (SELECT 1 FROM fm_sum60 h WHERE h.target = s.target AND h.hour = s.minute / 60)");
  assert.match(p2, /SEARCH s USING COVERING INDEX sqlite_autoindex_fm_sum1_1 \(target=\? AND minute>\? AND minute<\?\)/, p2);
  assert.match(p2, /SEARCH h USING COVERING INDEX sqlite_autoindex_fm_sum60_1/, p2);
  // 소스가 실제로 그 문장을 쓴다(계획 시험이 다른 문장을 보지 않게)
  const src = stripComments(fs.readFileSync(new URL('../src/focusmon/db.js', import.meta.url), 'utf8'));
  assert.ok(src.includes("FROM fm_metric m WHERE m.target = ? AND m.minute > ? AND m.minute < ? AND NOT EXISTS (SELECT 1 FROM fm_sum1 s WHERE s.target = m.target AND s.minute = m.minute) ORDER BY m.minute LIMIT ?"));
  assert.ok(src.includes('FROM fm_sum1 s WHERE s.target = ? AND s.minute >= ? AND s.minute < ? AND NOT EXISTS (SELECT 1 FROM fm_sum60 h WHERE h.target = s.target AND h.hour = s.minute / 60) LIMIT ?'));
  assert.deepEqual(await db.targetsIn('fm_metric'), T, '대상 전부 · 이름 순');
  assert.deepEqual(await db.targetsIn('fm_sum1'), T.filter((t) => t !== 't-03'), '요약이 없는 대상은 요약 표에 없다');
  assert.deepEqual(await db.targetsIn('fm_metric', 3), T.slice(0, 3));
  await assert.rejects(db.targetsIn('fm_event; DROP TABLE fm_metric'), TypeError, '표 이름은 아는 것만');
  // 따라잡기 본문은 전 대상 한 문장 질의를 부르지 않는다
  const r = stripComments(fs.readFileSync(new URL('../src/focusmon/rollup.js', import.meta.url), 'utf8'));
  assert.ok(!/db\.metricsWithoutSum\(|db\.hoursWithoutSum60\(/.test(r), 'rollup 은 대상별 질의만 쓴다');
  assert.ok(/db\.minutesWithoutSum\(/.test(r) && /db\.hoursWithoutSum60For\(/.test(r));
});

test('새 질의는 예전 한 문장 질의와 같은 구멍을 찾는다', async () => {
  const oldM = (await db.metricsWithoutSum(START - 1, END + 1, 100_000)).map((r) => `${r.target}|${r.minute}`).sort();
  const newM = [];
  for (const t of await db.targetsIn('fm_metric')) for (const m of await db.minutesWithoutSum(t, START - 1, END + 1, 100_000)) newM.push(`${t}|${m}`);
  assert.deepEqual(newM.sort(), oldM);
  assert.equal(oldM.length, Math.ceil((END - START) / 10) + 6, 't-03 전부 + t-07 한 시간(6분)');
  const oldH = (await db.hoursWithoutSum60(START, END, 100_000)).map((r) => `${r.target}|${r.hour}`).sort();
  const newH = [];
  for (const t of await db.targetsIn('fm_sum1')) for (const h of await db.hoursWithoutSum60For(t, START, END)) newH.push(`${t}|${h}`);
  assert.deepEqual(newH.sort(), oldH);
  assert.ok(oldH.length > 100, '1시간 요약이 아직 없다 — 전부 할 일');
  assert.equal(await db.readMetricAt('t-00', START) != null, true);
  assert.equal(await db.readMetricAt('t-00', START + 1), null);
});

test('백필 — 대상 사이에서 시간 기준으로 멈추고 다음 호출이 잇는다 · 빠뜨리는 대상이 없다 · 재시작은 처음부터 다시 본다(진행 표지 없음)', async () => {
  rollup._resetForTest();
  // 시한 0 — 한 호출은 '적어도 한 걸음(대상 하나)' 만 하고 멈춘다
  await rollup.backfillSlice(NOW, 0);
  const c0 = rollup.backfillState().cursorMinute;
  assert.equal(c0, START - 1, '첫 조각의 대상을 다 보기 전에는 커서가 나아가지 않는다(대상 12 중 1 만 봤다)');
  let calls = 1;
  while (rollup.backfillState().cursorMinute === c0 && calls < 100) { await rollup.backfillSlice(NOW, 0); calls += 1; }
  assert.ok(calls >= T.length && calls <= T.length + 12, `한 조각을 대상 수만큼의 호출로 지난다(${calls}회 — 구멍이 있는 대상은 꽉 찬 묶음 뒤 한 번 더)`);
  assert.ok(rollup.backfillState().cursorMinute <= c0 + rollup.SCAN_SLICE_MIN);
  const bfAll = async () => { for (let i = 0; i < 2000; i++) { await rollup.backfillSlice(NOW, 1000); if (rollup.backfillState().cursorMinute >= MIN(NOW) - 3) break; } };
  await bfAll();
  const left = [];
  for (const t of T) for (const m of await db.minutesWithoutSum(t, START - 1, END + 1, 1000)) left.push(`${t}|${m}`);
  assert.deepEqual(left, [], '모든 대상의 구멍에 요약이 생겼다(t-03 · t-07)');
  assert.equal((await db.readSum1('t-03', START, END, 5000)).length, Math.ceil((END - START) / 10));
  const st = rollup.backfillState();
  assert.equal(st.processed, Math.ceil((END - START) / 10) + 6);
  assert.equal(st.errors, 0);
  // 끝난 뒤에는 하는 일이 없다(같은 프로세스)
  assert.equal(await rollup.backfillSlice(NOW, 1000), 0);
  // 재시작(= 메모리 비움 — 디스크에 남긴 진행 상태가 없다): 앞쪽에 구멍이 생겨 있으면 그것도 메운다(표지가 있으면 다시 보지 않았다)
  assert.ok((await db.writeBlocks([mRow('t-00', START + 5)])).ok);
  rollup._resetForTest();
  await rollup.backfillSlice(NOW, 0);
  assert.equal(rollup.backfillState().cursorMinute, START - 1, '재시작은 가장 오래된 원본부터');
  await bfAll();
  assert.deepEqual(await db.minutesWithoutSum('t-00', START - 1, END + 1), []);
});

const CUR = Math.floor(NOW / 3_600_000) * 60;          // 지금 시간의 시작(분)
const hoursOf = async (t, fromH, toH) => (await db.readSum60(t, fromH, toH, 1000)).map((r) => r.hour);
const seedAll = async (now = NOW) => { for (let i = 0; i < 5000 && !rollup.backfillState().seedDone; i++) await rollup.seedDirty(now, 1000); };
const rollAll = async (now) => { for (let i = 0; i < 500; i++) { await rollup.rollupTick(now, 1000, 5_000); if (rollup.dirtyCount() === 0) break; } };

test('1시간 요약 할 일 찾기 — 대상별로 끊기고 · 지금 시간도 본다 · 재시작은 가장 오래된 요약부터 다시 본다', async () => {
  rollup._resetForTest();
  // 시한 0 — 한 호출에 대상 하나
  const first = await rollup.seedDirty(NOW, 0);
  assert.ok(first > 0 && first <= 7, `첫 호출은 대상 하나의 6시간 조각만(${first}시간)`);
  assert.ok(rollup.backfillState().seedCursorMinute < CUR - 600, '가장 오래된 요약에서 시작');
  await seedAll();
  assert.ok(rollup.dirtyCount() >= 12 * 19, `끝난 시간 전부가 할 일(${rollup.dirtyCount()})`);
  assert.equal(rollup.backfillState().seedCursorMinute, CUR + 60, '찾기의 끝 = 찾기를 시작한 시간의 끝(지금 시간 포함)');
  assert.equal(rollup.seedPending(), false);
  for (let i = 0; i < 300; i++) { await rollup.rollupTick(NOW, 1000, 5_000); if (rollup.backfillState().hoursPending <= 13) break; }
  assert.ok((await hoursOf('t-05', Math.floor(START / 60), Math.floor(END / 60))).length >= 19);
  // 지금 시간의 요약도 할 일에 들어 있다(그 시간이 끝나면 쓴다)
  assert.ok(rollup.dirtyCount() >= 12, `지금 시간의 (대상, 시간)이 할 일에 남아 있다(${rollup.dirtyCount()})`);
  // 재시작 — 처음부터 다시 찾는다. 이미 1시간 요약이 있는 시간은 다시 넣지 않는다(지금 시간만)
  rollup._resetForTest();
  await rollup.seedDirty(NOW, 0);
  assert.ok(rollup.backfillState().seedCursorMinute < CUR - 600, '재시작은 처음부터');
  await seedAll();
  assert.ok(rollup.dirtyCount() >= 12 && rollup.dirtyCount() <= 13, `다시 찾은 할 일은 지금 시간뿐(${rollup.dirtyCount()})`);
  // 디스크에 남기는 진행 상태가 없다 — DB 구조가 예전과 같다(소스)
  const r = stripComments(fs.readFileSync(new URL('../src/focusmon/rollup.js', import.meta.url), 'utf8'));
  const d = stripComments(fs.readFileSync(new URL('../src/focusmon/db.js', import.meta.url), 'utf8'));
  assert.ok(!/setMeta|getMeta|lowerMeta|fm_meta/.test(r) && !/fm_meta/.test(d), '진행 표지를 다시 들이지 말 것(rollup.js 머리말 — 두 번 만들었고 두 번 다 반증이 깼다)');
});

test('반증 A — 시간 중간에 재시작해도 그 시간의 1시간 요약이 생긴다(재시작 뒤 그 대상이 다시 쓰이지 않아도)', async () => {
  // 1차 실행: 다 따라잡은 상태에서 지금 시간(CUR)에 대상 a 의 1분 요약이 쓰인다(기록기가 할 일로 적는다) → 재시작(할 일은 메모리와 함께 사라진다)
  rollup._resetForTest();
  await seedAll(); await rollAll(NOW);
  const a = 't-a-midhour';
  assert.ok((await db.writeBlocks([sRow(a, CUR + 5, 21), sRow(a, CUR + 20, 22)])).ok);
  rollup.markDirty(a, CUR + 5);
  // 2차 실행: 같은 시간 안에서 다시 뜬다. a 는 더 쓰이지 않는다. 시간이 끝난 뒤(CUR+60 이후) 1시간 요약이 있어야 한다.
  rollup._resetForTest();
  const later = NOW + 20 * 60_000;                               // 같은 시간 안(CUR+50분)
  await seedAll(later);
  assert.ok(rollup.dirtyCount() >= 1, '찾기가 지금 시간의 (a, 시간)을 할 일에 넣었다');
  const nextHour = (CUR + 60) * 60_000 + 5 * 60_000;             // 그 시간이 끝난 뒤
  for (let i = 0; i < 50; i++) await rollup.rollupTick(nextHour + i * 61_000, 1000, 5_000);
  assert.deepEqual(await hoursOf(a, CUR / 60, CUR / 60), [CUR / 60], '재시작 전에 쓴 지금 시간의 1시간 요약이 생겼다');
});

test('반증 E — 찾기가 조각 도중 시간 경계를 넘어도 먼저 본 대상과 나중 본 대상의 범위가 같다(조각의 끝을 굳힌다)', async () => {
  // 따로 띄운 프로세스 · 빈 DB — 찾기 1차 호출은 H시 59분 58초(대상 하나만), 2차부터는 다음 시간. 백필 쪽은 호출 사이에 분이 넘어간다.
  const { spawnSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmcatch-e-'));
  const src = new URL('../src/focusmon/', import.meta.url).href;
  const code = `
    process.env.CONFIG_DIR = ${JSON.stringify(dir)};
    const db = await import(${JSON.stringify(`${src}db.js`)}); const r = await import(${JSON.stringify(`${src}rollup.js`)});
    const C = await import(${JSON.stringify(`${src}codec.js`)}); const S = await import(${JSON.stringify(`${src}summary.js`)});
    const HMS = 3_600_000; const H = (Math.floor(Date.now() / HMS) - 3) * HMS; const hH = H / HMS;
    const blk = (m) => { const b = C.newBlock(m); for (const s of [1000, 3000]) C.appendToBlock(b, m * 60_000 + s, new Map([['c.pct', 10]]), null); return b; };
    const sRow = (t, m) => ({ kind: 's1', target: t, minute: m, data: S.encodeSum(S.summarizeBlock(blk(m))) });
    const mRow = (t, m) => ({ kind: 'm', target: t, minute: m, n: 2, data: C.encodeBlock(blk(m)) });
    const T = Array.from({ length: 6 }, (_, i) => 't' + i);
    const mode = process.argv.at(-1);
    if (mode === 'seed') {
      const rows = []; for (const t of T) { rows.push(sRow(t, (hH - 2) * 60 + 5)); for (let m = 0; m < 20; m++) rows.push(sRow(t, hH * 60 + m)); }
      await db.writeBlocks(rows);
      await r.seedDirty(H + 59 * 60_000 + 58_000, 0);
      for (let i = 0; i < 50; i++) await r.seedDirty(H + HMS + 3000, 0);
      await r.rollupTick(H + HMS + 20 * 60_000, 1000, 1e9);   // 쓰기 전 여유(ROLLUP_GRACE_MIN)가 지난 뒤
      const have = {}; for (const t of T) have[t] = (await db.readSum60(t, hH - 3, hH + 1)).map((q) => q.hour - hH);
      console.log(JSON.stringify(have));
    } else {
      const now1 = H + 30 * 60_000 + 59_000; const B = Math.floor(now1 / 60_000) - 2;
      const rows = []; for (const t of T) { rows.push(mRow(t, B - 50)); rows.push(mRow(t, B)); }
      await db.writeBlocks(rows);
      await r.backfillSlice(now1, 0);
      for (let i = 0; i < 50; i++) await r.backfillSlice(now1 + 2000, 0);
      const left = []; for (const t of T) for (const m of await db.minutesWithoutSum(t, 0, B + 1, 100)) left.push(t + '@B' + (m - B));
      console.log(JSON.stringify({ left, done: !r.backfillState().building }));
    }`;
  const runIt = (mode) => { const r = spawnSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', code, mode], { encoding: 'utf8', timeout: 60_000 }); assert.equal(r.status, 0, r.stderr.slice(0, 500)); return JSON.parse(r.stdout.trim().split('\n').pop()); };
  try {
    const have = runIt('seed');
    for (const t of Object.keys(have)) assert.deepEqual(have[t], [-2, 0], `${t} — 두 시간 모두(먼저 본 대상이 그 시간을 건너뛰지 않는다)`);
    assert.equal(Object.keys(have).length, 6);
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const bf = runIt('backfill');
    // 호출 사이에 넘어간 분(B)은 이 조각의 범위 밖이라 **모든** 대상에 똑같이 남는다 — 먼저 본 대상만 빠뜨리지 않는다(다음 조각 · 다음 기동이 본다)
    assert.ok(bf.left.length === 0 || bf.left.length === 6, `대상마다 범위가 같다(${JSON.stringify(bf.left)})`);
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('반증 B — 할 일이 상한이면 찾기는 버리지 않고 기다린다 · 기록기가 적지 못한 할 일은 자리가 나면 이 프로세스 안에서 다시 찾는다', async () => {
  rollup._resetForTest();
  await seedAll(); await rollAll(NOW);
  const cur = Math.floor(NOW / 3_600_000);
  const hole = 't-b-hole'; const hMin = CUR - 5 * 60;
  assert.ok((await db.writeBlocks([sRow(hole, hMin + 1, 9)])).ok);            // 1시간 요약 없는 끝난 시간
  rollup._resetForTest();
  for (let i = 0; i < 50_000; i++) rollup.markDirty(`bulk-${i}`, cur * 60);   // 지금 시간 항목으로 상한을 채운다(DB 에는 없는 대상 — 시간이 끝나면 쓸 것 없이 지워진다)
  assert.equal(rollup.dirtyCount(), 50_000);
  for (let i = 0; i < 200; i++) await rollup.seedDirty(NOW, 1000);
  assert.equal(rollup.backfillState().seedDone, false, '상한이면 찾기는 끝내지 않는다(넣지 못한 시간을 건너뛰지 않는다)');
  assert.equal(rollup.dirtyCount(), 50_000);
  assert.equal(rollup.seedPending(), true);
  // 자리가 나면(그 시간이 끝나 할 일이 비워진다) 멈춘 대상부터 잇는다 — 재시작 없이
  const nextHour = (CUR + 60) * 60_000 + 20 * 60_000;           // 그 시간이 끝나고 쓰기 전 여유도 지난 뒤
  for (let i = 0; i < 400 && rollup.dirtyCount() > 1000; i++) await rollup.rollupTick(nextHour, 60_000, 60_000);
  await seedAll();
  assert.equal(rollup.backfillState().seedDone, true);
  for (let i = 0; i < 100 && (await hoursOf(hole, hMin / 60, hMin / 60)).length === 0; i++) await rollup.rollupTick(nextHour, 1000, 5_000);
  assert.deepEqual(await hoursOf(hole, hMin / 60, hMin / 60), [hMin / 60], '상한 때문에 기다린 시간의 1시간 요약이 같은 프로세스에서 생겼다');
  // 기록기 경로: 찾기가 끝난 뒤 markDirty 가 상한으로 적지 못한 시간 — 자리가 나면 그 시간부터 다시 찾는다
  await rollAll(nextHour);
  const drop = 't-b-drop'; const dMin = CUR - 9 * 60;
  const drop2 = 't-b-drop2'; const d2Min = CUR + 60;             // 이 프로세스가 찾기를 시작한 시간 **뒤**의 시간 — 다시 찾기는 끝도 지금으로 늘려야 한다
  assert.ok((await db.writeBlocks([sRow(drop, dMin + 2, 7), sRow(drop2, d2Min + 5, 8)])).ok);
  rollup.markDirty('t-b-live', CUR + 125);                        // 뒤에서 볼 시각(later)의 '지금 시간' 할 일 — 상한이 차기 전에 적어 둔다
  for (let i = 0; i < 50_000; i++) rollup.markDirty(`bulk-${i}`, cur * 60 + 60);
  assert.equal(rollup.dirtyCount(), 50_000);
  rollup.markDirty(drop, dMin + 2); rollup.markDirty(drop2, d2Min + 5);
  assert.equal(rollup.dirtyCount(), 50_000, '상한 — 적지 못했다');
  assert.equal(rollup.seedPending(), true, '적지 못한 할 일이 있다는 것을 기억한다(타이머가 찾기를 다시 부른다)');
  assert.equal(await rollup.seedDirty(nextHour, 1000), 0, '아직 자리가 없으면 기다린다');
  const later = (CUR + 120) * 60_000 + 20 * 60_000;
  // 수집 중인 대상의 '지금 시간' 할 일은 늘 남아 있다 — 다시 찾기는 할 일이 0 이 되기를 기다리지 않는다(반쯤 비면 시작 · 반증 3회차 X2: 0 을 기다리면 그 시간이 끝날 때까지 안 써졌다)
  for (let i = 0; i < 400 && rollup.dirtyCount() > 1000; i++) await rollup.rollupTick(later, 60_000, 60_000);
  assert.ok(rollup.dirtyCount() >= 1, '지금 시간의 할 일이 남아 있는 채로');
  for (let i = 0; i < 200 && rollup.seedPending(); i++) await rollup.seedDirty(later, 1000);
  assert.equal(rollup.seedPending(), false);
  for (let i = 0; i < 100 && (await hoursOf(drop, dMin / 60, dMin / 60)).length === 0; i++) await rollup.rollupTick(later, 1000, 5_000);
  assert.deepEqual(await hoursOf(drop, dMin / 60, dMin / 60), [dMin / 60], '기록기가 적지 못한 시간의 1시간 요약도 같은 프로세스에서 생겼다');
  for (let i = 0; i < 100 && (await hoursOf(drop2, d2Min / 60, d2Min / 60)).length === 0; i++) await rollup.rollupTick(later, 1000, 5_000);
  assert.deepEqual(await hoursOf(drop2, d2Min / 60, d2Min / 60), [d2Min / 60], '찾기를 시작한 시간 뒤의 시간도(다시 찾기의 끝 = 그때의 지금 시간)');
  rollup._resetForTest();
});

test('반증 C · 2회차 Q — 1시간 요약을 쓰기 전에 끝난 일은 다음 기동이 찾는다(백필 직후 재시작 · 종료 직전 쓰기 · 찾기 전의 기록)', async () => {
  // C: 요약 없는 원본 3시간(1대) → 백필이 1분 요약을 만든 직후 재시작
  rollup._resetForTest();
  await seedAll(); await rollAll(NOW);
  const c = 't-c-raw'; const from = CUR - 4 * 60;
  const rows = []; for (let m = from; m < from + 180; m += 10) rows.push(mRow(c, m, 30));
  assert.ok((await db.writeBlocks(rows)).ok);
  rollup._resetForTest();
  for (let i = 0; i < 500 && (await db.minutesWithoutSum(c, from - 1, CUR, 500)).length; i++) await rollup.backfillSlice(NOW, 1000);
  assert.equal((await db.readSum1(c, from, CUR, 500)).length, 18, '백필이 1분 요약을 만들었다');
  rollup._resetForTest();                                         // 1시간 요약을 쓰기 전에 재시작
  await seedAll(); for (let i = 0; i < 100; i++) await rollup.rollupTick(NOW, 1000, 5_000);
  assert.deepEqual(await hoursOf(c, from / 60, CUR / 60 - 1), [from / 60, from / 60 + 1, from / 60 + 2]);
  // Q: 기동 직후 — 찾기를 시작하기 전에 — 늦게 온 표본을 쓰고(종료 직전의 동기 쓰기 포함) 프로세스가 끝난다. 다음 기동이 그 시간도 · 그 앞의 밀린 시간도 찾는다.
  const late = MIN(NOW) - 7 * 60 + 2; const old = MIN(NOW) - 11 * 60 + 3;
  assert.ok((await db.writeBlocks([sRow('t-q-old', old, 5)])).ok);            // 지난 실행이 남긴 밀린 시간
  rollup._resetForTest();
  assert.equal(db.writeBlocksSync([sRow('t-q-exit', late, 33), sRow('t-q-exit', MIN(NOW) - 1, 44)]), 2);   // 종료 직전(할 일로 적을 틈이 없다)
  rollup.markDirty('t-q-exit', MIN(NOW) - 1);                    // 찾기 전에 기록기가 적은 할 일(메모리 — 곧 사라진다)
  rollup._resetForTest();
  await seedAll(); for (let i = 0; i < 50; i++) await rollup.rollupTick(NOW, 1000, 5_000);
  assert.deepEqual(await hoursOf('t-q-exit', Math.floor(late / 60), Math.floor(late / 60)), [Math.floor(late / 60)], '종료 직전에 쓴 늦은 표본의 시간');
  assert.deepEqual(await hoursOf('t-q-old', Math.floor(old / 60), Math.floor(old / 60)), [Math.floor(old / 60)], '그 앞의 밀린 시간(표지가 있었다면 건너뛰었다)');
  const rec = stripComments(fs.readFileSync(new URL('../src/focusmon/recorder.js', import.meta.url), 'utf8'));
  assert.match(rec, /if \(r\.ok\) \{ for \(const x of rows\) if \(x\.kind === 's1'\) markDirty\(x\.target, x\.minute\); \}/, '기록기: 쓴 1분 요약의 시간을 할 일로');
  rollup._resetForTest();
});

test('반증 2회차 ⑦ — 1시간 요약 쓰기가 실패하면 할 일을 되돌린다(같은 프로세스가 다시 쓴다)', async () => {
  rollup._resetForTest();
  await seedAll(); await rollAll((CUR + 60) * 60_000 + 60_000);
  const w = 't-w-fail'; const wMin = CUR - 6 * 60;
  assert.ok((await db.writeBlocks([sRow(w, wMin + 3, 12)])).ok);
  rollup.markDirty(w, wMin + 3);
  const before = rollup.dirtyCount();
  // 쓰기 실패를 만든다 — 다른 연결로 fm_sum60 에 '넣으면 중단' 을 건다(가득 찬 디스크 · 잠금을 흉내)
  const { openRawDb } = await import('./_rawDb.js');   // 시험이 따로 여는 연결은 대기(busy_timeout)를 먼저 건다(rawDbBusySweep)
  const side = openRawDb(db.dbPath());
  side.exec("CREATE TRIGGER fm_test_fail BEFORE INSERT ON fm_sum60 BEGIN SELECT RAISE(ABORT, 'test'); END");
  try {
    await rollup.rollupTick(NOW, 1000, 5_000);
    assert.equal(rollup.dirtyCount(), before, '쓰지 못한 시간은 할 일에 남는다');
    assert.deepEqual(await hoursOf(w, wMin / 60, wMin / 60), []);
  } finally { side.exec('DROP TRIGGER fm_test_fail'); side.close(); }
  await rollup.rollupTick(NOW, 1000, 5_000);
  assert.deepEqual(await hoursOf(w, wMin / 60, wMin / 60), [wMin / 60], '다음 틱이 쓴다');
  rollup._resetForTest();
});

test('반증 3회차 S — 끝난 시간은 여유를 두고 쓴다: 정시 직후에 쓰지 않고 · 그 사이 재시작해도 마지막 분까지 든 1시간 요약이 생긴다', async () => {
  rollup._resetForTest();
  const H = CUR - 2 * 60;                                          // 두 시간 전(끝난 시간)
  const t = 't-s-stale'; const hourEnd = (H + 60) * 60_000;
  const cnt = async () => { const r = (await db.readSum60(t, H / 60, H / 60, 1))[0]; if (!r) return null; const sm = SUM.decodeSum(r.data); return sm.n[sm.keys.indexOf('c.pct')]; };
  // 그 시간의 0분 · 30분 요약이 쓰였고(표본 2개씩) 정시가 막 지났다 — 59분 묶음은 아직 닫히지 않았다
  assert.ok((await db.writeBlocks([sRow(t, H, 1), sRow(t, H + 30, 2)])).ok);
  rollup.markDirty(t, H);
  await rollup.rollupTick(hourEnd + 5_000, 1000, 5_000);
  assert.equal(await cnt(), null, '정시 5초 뒤 — 아직 쓰지 않는다(마지막 분이 빠진 채 굳지 않게)');
  await rollup.rollupTick(hourEnd + (rollup.ROLLUP_GRACE_MIN * 60_000) - 1_000, 1000, 5_000);
  assert.equal(await cnt(), null, '여유가 끝나기 직전까지');
  // 59분 묶음이 닫혀 쓰이고, 늦게 온 표본(45분)도 쓰였다 → 그 직후 재시작(할 일은 메모리와 함께 사라진다)
  assert.ok((await db.writeBlocks([sRow(t, H + 59, 3), sRow(t, H + 45, 4)])).ok);
  rollup._resetForTest();
  await seedAll(hourEnd + 90_000);                                 // 1시간 요약이 아직 없으므로 찾기가 찾는다
  await rollup.rollupTick(hourEnd + rollup.ROLLUP_GRACE_MIN * 60_000 + 1_000, 1000, 5_000);
  assert.equal(await cnt(), 8, '네 분의 표본 8개가 모두 들었다(0 · 30 · 45 · 59분 — 마지막 분 · 늦은 표본 포함)');
  // 여유의 산수: 늦은 표본 한도 + 기록기의 1분 틱 + 묶음을 닫는 여유(+15초)보다 길다
  const store = await import('../src/focusmon/store.js');
  const { EDGE_BACKLOG_MS } = await import('../src/central/focusMonEdge.js');
  assert.ok(rollup.ROLLUP_GRACE_MIN * 60_000 >= Math.max(store.LATE_MAX_MS, EDGE_BACKLOG_MS) + 60_000 + 15_000 + 10_000, '여유 ≥ 늦은 표본 한도(엣지의 밀린 표본 10분 포함) + 1분 틱 + 닫는 여유 + 기록기 틱');
  assert.ok(rollup.ROLLUP_GRACE_MIN < 60, '여유 안의 앞 시간은 긴 구간 조회가 1분 요약으로 메운다(longq PARTIAL_HOURS = 지금 시간과 바로 앞 시간) — 한 시간을 넘기면 구멍이 난다');
  // 엣지의 밀린 표본(반증 4회차 A): 정시+8분 30초에 도착 → 아직 쓰지 않았으므로 그 표본까지 든다
  const t2 = 't-s-edge';
  assert.ok((await db.writeBlocks([sRow(t2, H, 1)])).ok); rollup.markDirty(t2, H);
  await rollup.rollupTick(hourEnd + 8 * 60_000 + 30_000, 1000, 5_000);
  assert.deepEqual(await hoursOf(t2, H / 60, H / 60), [], '엣지 한도(10분) 안에는 쓰지 않는다');
  const r = stripComments(fs.readFileSync(new URL('../src/focusmon/rollup.js', import.meta.url), 'utf8'));
  assert.match(r, /function pendingDone\(now = Date\.now\(\)\) \{ const cur = doneHourBefore\(now\);/, "'요약 만드는 중' 판정도 같은 경계(여유 안의 시간을 밀린 일로 세지 않는다 — 31대 넘으면 매 시간 7분씩 켜진다)");
  // 평소(할 일 30개 이하)에 1시간 요약을 쓰는 길은 기록기의 1분 틱 하나다(반증 3회차 X19 — 지워도 시험이 전부 통과했다)
  const rec = stripComments(fs.readFileSync(new URL('../src/focusmon/recorder.js', import.meta.url), 'utf8'));
  assert.match(rec, /if \(tick % 6 === 0 && !st\.paused\) await rollupTick\(now\);/, '기록기: 1분마다 끝난 시간의 1시간 요약');
  rollup._resetForTest();
});

test('대상이 한 쪽(5,000)을 넘어도 전부 본다(쪽 나눠 읽기)', async () => {
  assert.deepEqual(await db.targetsIn('fm_metric', 3, 't-01'), ['t-02', 't-03', 't-04'], '그 뒤 대상부터(쪽 나눠 읽기)');
  assert.deepEqual(await db.targetsIn('fm_metric', 5000, 'zzzz'), []);
  const all = await db.targetsIn('fm_metric', 20_000);
  const paged = []; let after = null;
  for (;;) { const page = await db.targetsIn('fm_metric', 4, after); paged.push(...page); if (page.length < 4) break; after = page[page.length - 1]; }
  assert.deepEqual(paged, all, '쪽으로 읽어도 빠지거나 겹치는 대상이 없다');
  const r = stripComments(fs.readFileSync(new URL('../src/focusmon/rollup.js', import.meta.url), 'utf8'));
  assert.match(r, /const list = await db\.targetsIn\(table, TARGET_PAGE, after\);[\s\S]{0,200}if \(list\.length < TARGET_PAGE\) return out;\s*after = list\[list\.length - 1\];/, '대상 목록은 쪽으로 끝까지 읽는다');
});

test('빈 DB 에서 시작 · DB 를 못 연 기동 — 요약이 없으면 찾기를 끝내되, 못 열었으면 끝내지 않는다(다음에 다시)', async () => {
  const { spawnSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmcatch-empty-'));
  const src = new URL('../src/focusmon/', import.meta.url).href;
  // 따로 띄운 프로세스(빈 DB): 찾기(요약 없음 → 곧바로 끝) → 2시간 뒤 요약이 쓰이고 할 일로 적힘 → 1시간 요약을 쓰기 전에 끝남 → 다시 뜬 프로세스가 찾아 쓴다
  const code = `
    process.env.CONFIG_DIR = process.argv.at(-2);
    const db = await import(${JSON.stringify(`${src}db.js`)}); const r = await import(${JSON.stringify(`${src}rollup.js`)});
    const C = await import(${JSON.stringify(`${src}codec.js`)}); const S = await import(${JSON.stringify(`${src}summary.js`)});
    const H = Math.floor(Date.now() / 3_600_000) * 60; const run = process.argv.at(-1);   // -e 로 돌리면 인자는 argv[1] 부터다
    const blk = (m) => { const b = C.newBlock(m); C.appendToBlock(b, m * 60_000 + 1000, new Map([['s.cpu', 5], ['c.pct', 5]]), null); return b; };
    if (run === '1') {
      await db.available();
      const n0 = await r.seedDirty(H * 60_000 + 60_000, 1000);
      const done0 = r.backfillState().seedDone;
      await db.writeBlocks([{ kind: 's1', target: 'x', minute: H + 70, data: S.encodeSum(S.summarizeBlock(blk(H + 70))) }]);
      r.markDirty('x', H + 70);
      console.log(JSON.stringify({ n0, done0 }));
    } else if (run === '2') {
      const now = (H + 200) * 60_000;
      for (let i = 0; i < 200 && !r.backfillState().seedDone; i++) await r.seedDirty(now, 1000);
      for (let i = 0; i < 20; i++) await r.rollupTick(now, 1000, 5000);
      console.log(JSON.stringify({ hours: (await db.readSum60('x', H / 60, H / 60 + 3, 10)).map((q) => q.hour - H / 60) }));
    } else {
      const avail = await db.available();
      const n = await r.seedDirty(Date.now(), 1000); const b = await r.backfillSlice(Date.now(), 1000);
      console.log(JSON.stringify({ avail, n, b, seedDone: r.backfillState().seedDone, pending: r.seedPending() }));
    }`;
  const runIt = (cfg, n) => { const r = spawnSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', code, cfg, n], { encoding: 'utf8', timeout: 60_000 }); assert.equal(r.status, 0, r.stderr.slice(0, 500)); return JSON.parse(r.stdout.trim().split('\n').pop()); };
  try {
    assert.deepEqual(runIt(dir, '1'), { n0: 0, done0: true }, '요약이 없으면 찾기는 곧바로 끝(타이머가 500ms 로 돌지 않는다)');
    assert.deepEqual(runIt(dir, '2').hours, [1], '다음 기동이 그 시간의 1시간 요약을 만든다');
    // DB 를 못 여는 설정 폴더(파일을 폴더 자리에) — 끝이라 하지 않고 null(타이머는 바쁘다고 치지 않는다 — 다음 주기에 다시)
    const notDir = path.join(dir, 'not-a-dir'); fs.writeFileSync(notDir, 'x');
    const u = runIt(notDir, '3');
    assert.equal(u.avail, false, 'DB 를 못 열었다(시험 전제)');
    assert.deepEqual({ n: u.n, b: u.b, seedDone: u.seedDone, pending: u.pending }, { n: null, b: null, seedDone: false, pending: true });
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
  const r = stripComments(fs.readFileSync(new URL('../src/focusmon/rollup.js', import.meta.url), 'utf8'));
  assert.match(r, /if \(seedPending\(\)\) \{ if \(\(await seedDirty\(\)\) != null\) busy = true; \}\s*if \(!bf\.done\) \{ if \(\(await backfillSlice\(\)\) != null\) busy = true; \}/, '타이머: 못 열었으면 바쁘다고 치지 않는다');
});

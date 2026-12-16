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
 *  - 진행 위치를 DB 에 남기고 재시작(메모리 초기화)은 거기서 잇는다 — 보관 기간 전체를 다시 훑지 않는다.
 *  - 1시간 요약의 '여기까지 끝' 은 보수적이다(같은 날 반증이 처음 규칙이 깨지는 순서 다섯을 재현 — 아래 시험들이 그 순서다):
 *    **이 프로세스가 찾기를 시작한 시간의 시작을 넘지 않는다**(그 뒤의 할 일은 메모리에만 있다) · 남은 할 일 · 상한으로 적지 못한 할 일(찾기가 버린 것도)의 가장 이른 시간까지만 ·
 *    표지보다 앞의 할 일이 생기면 그 자리에서 되돌린다(기록기 · 백필 · 종료 직전) · 찾기는 지금 시간도 본다 · 조각의 끝은 조각을 시작할 때 굳힌다.
 *  - 표지가 이상하면(글자 · 미래 · 가장 오래된 줄보다 앞) 무시하고 처음부터 · 표지 표를 만들 수 없어도 DB 는 열린다(느릴 뿐 틀리지 않는다).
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

test('백필 — 대상 사이에서 시간 기준으로 멈추고 다음 호출이 잇는다 · 빠뜨리는 대상이 없다 · 끝난 뒤 재시작은 훑지 않는다', async () => {
  rollup._resetForTest();
  // 시한 0 — 한 호출은 '적어도 한 걸음(대상 하나)' 만 하고 멈춘다
  await rollup.backfillSlice(NOW, 0);
  const c0 = rollup.backfillState().cursorMinute;
  assert.equal(c0, START - 1, '첫 조각의 대상을 다 보기 전에는 커서가 나아가지 않는다(대상 12 중 1 만 봤다)');
  let calls = 1;
  while (rollup.backfillState().cursorMinute === c0 && calls < 100) { await rollup.backfillSlice(NOW, 0); calls += 1; }
  assert.ok(calls >= T.length && calls <= T.length + 12, `한 조각을 대상 수만큼의 호출로 지난다(${calls}회 — 구멍이 있는 대상은 꽉 찬 묶음 뒤 한 번 더)`);
  assert.ok(rollup.backfillState().cursorMinute <= c0 + rollup.SCAN_SLICE_MIN);
  for (let i = 0; i < 2000 && rollup.backfillState().processed < 1e9; i++) { await rollup.backfillSlice(NOW, 1000); if ((await db.getMeta('bf')) != null && rollup.backfillState().cursorMinute >= MIN(NOW) - 3) break; }
  const left = [];
  for (const t of T) for (const m of await db.minutesWithoutSum(t, START - 1, END + 1, 1000)) left.push(`${t}|${m}`);
  assert.deepEqual(left, [], '모든 대상의 구멍에 요약이 생겼다(t-03 · t-07)');
  assert.equal((await db.readSum1('t-03', START, END, 5000)).length, Math.ceil((END - START) / 10));
  const st = rollup.backfillState();
  assert.equal(st.processed, Math.ceil((END - START) / 10) + 6);
  assert.equal(st.errors, 0);
  // 진행 위치가 DB 에 있다 → 재시작(메모리만 비움)은 거기서 잇는다: 첫 호출에 끝
  const saved = Number(await db.getMeta('bf'));
  assert.ok(saved >= MIN(NOW) - 4 && saved <= MIN(NOW), `백필 표지 ${saved - MIN(NOW)}`);
  rollup._resetForTest({ keepProgress: true });
  // 표지보다 앞에 구멍을 하나 만든다(직접 쓴 줄 — 기록기는 요약을 함께 쓴다). 표지를 따르면 다시 보지 않는다.
  assert.ok((await db.writeBlocks([mRow('t-00', START + 5)])).ok);
  assert.equal(await rollup.backfillSlice(NOW, 1000), 0);
  assert.equal(rollup.backfillState().cursorMinute >= saved, true, '표지에서 시작했다');
  assert.deepEqual(await db.minutesWithoutSum('t-00', START - 1, END + 1), [START + 5], '표지 앞은 다시 훑지 않는다');
  // 표지를 무시하면(예전 동작 — 처음부터) 그 구멍도 메운다
  rollup._resetForTest();
  for (let i = 0; i < 500; i++) { await rollup.backfillSlice(NOW, 1000); if (rollup.backfillState().cursorMinute >= MIN(NOW) - 3) break; }
  assert.deepEqual(await db.minutesWithoutSum('t-00', START - 1, END + 1), []);
});

test('표지가 이상하면 무시하고 처음부터 — 글자 · 미래 · 가장 오래된 줄보다 앞', async () => {
  for (const bad of ['abc', '', String(MIN(NOW) + 10_000), String(START - 99_999), 'NaN', '1e999']) {
    await db.setMeta('bf', bad);
    rollup._resetForTest({ keepProgress: true });
    await rollup.backfillSlice(NOW, 0);
    assert.equal(rollup.backfillState().cursorMinute, START - 1, `백필 표지 ${JSON.stringify(bad)} 는 무시`);
  }
  await db.setMeta('bf', String(START + 600));
  rollup._resetForTest({ keepProgress: true });
  await rollup.backfillSlice(NOW, 0);
  assert.equal(rollup.backfillState().cursorMinute, START + 600, '올바른 표지는 따른다');
});

const CUR = Math.floor(NOW / 3_600_000) * 60;          // 지금 시간의 시작(분)
const s60 = async () => { const v = await db.getMeta('s60'); return v == null ? null : Number(v); };
const hoursOf = async (t, fromH, toH) => (await db.readSum60(t, fromH, toH, 1000)).map((r) => r.hour);
const seedAll = async (now = NOW) => { for (let i = 0; i < 5000 && !rollup.backfillState().seedDone; i++) await rollup.seedDirty(now, 1000); };
const rollAll = async (now) => { for (let i = 0; i < 500; i++) { await rollup.rollupTick(now, 1000, 5_000); if (rollup.dirtyCount() === 0) break; if (![...Array(1)].length) break; } };

test('1시간 요약 할 일 찾기 — 대상별로 끊기고 · 지금 시간도 본다 · 표지는 찾기를 시작한 시간을 넘지 않는다 · 재시작은 거기서 잇는다', async () => {
  rollup._resetForTest();
  // 시한 0 — 한 호출에 대상 하나
  const first = await rollup.seedDirty(NOW, 0);
  assert.ok(first > 0 && first <= 7, `첫 호출은 대상 하나의 6시간 조각만(${first}시간)`);
  await seedAll();
  assert.ok(rollup.dirtyCount() >= 12 * 19, `끝난 시간 전부가 할 일(${rollup.dirtyCount()})`);
  // 찾은 직후의 표지는 가장 이른 할 일(= 처음)보다 앞서지 않는다
  assert.ok((await s60()) <= Math.floor(START / 60) * 60 + 60, '할 일이 남아 있는 동안 표지는 처음에 머문다');
  // 끝난 시간을 다 쓴다 → 표지는 **찾기를 시작한 시간의 시작**까지만 간다(그 뒤의 할 일은 메모리에만 있으므로 끝이라 말하지 않는다)
  for (let i = 0; i < 300; i++) { await rollup.rollupTick(NOW, 1000, 5_000); if (rollup.backfillState().hoursPending <= 12) break; }
  await rollup.rollupTick(NOW + 31_000, 1000, 5_000);
  assert.ok((await hoursOf('t-05', Math.floor(START / 60), Math.floor(END / 60))).length >= 19);
  // 지금 시간의 요약도 할 일에 들어 있다(그 시간이 끝나면 쓴다) — 그래서 표지는 지금 시간의 시작
  assert.ok(rollup.dirtyCount() >= 1, '지금 시간의 (대상, 시간)이 할 일에 남아 있다');
  await rollup.saveProgressNow();
  // 재시작(표지 유지) — 찾기가 표지에서 시작한다(처음부터가 아니다)
  const saved = await s60();
  assert.equal(saved, CUR, `끝난 시간을 다 쓴 뒤의 표지 = 찾기를 시작한 시간의 시작(${saved - CUR}분) — 그 뒤로는 가지 않는다`);
  // 시간이 흘러 다음 시간의 요약까지 다 써도 표지는 이 프로세스가 뜬 시간에 머문다
  rollup.markDirty('t-00', CUR + 61); await rollup.rollupTick((CUR + 180) * 60_000, 1000, 5_000); await rollup.saveProgressNow();
  assert.equal(await s60(), CUR, '다음 시간으로 넘어가지 않는다(그 시간의 할 일은 메모리에만 있었다)');
  rollup._resetForTest({ keepProgress: true });
  await rollup.seedDirty(NOW, 0);
  assert.equal(rollup.backfillState().seedCursorMinute >= saved, true, '찾기 커서가 저장해 둔 표지에서 시작');
  // 표지를 무시하면(예전 동작) 가장 오래된 요약부터 다시 훑는다 — 대조
  rollup._resetForTest();
  await rollup.seedDirty(NOW, 0);
  assert.ok(rollup.backfillState().seedCursorMinute < CUR - 600, '표지 없이는 처음부터');
  // 미래 표지 · 가장 오래된 요약보다 앞 · 글자 — 무시
  for (const bad of [String(CUR + 600), 'abc', '']) {
    await db.setMeta('s60', bad);
    rollup._resetForTest({ keepProgress: true });
    await rollup.seedDirty(NOW, 0);
    assert.ok(rollup.backfillState().seedCursorMinute < CUR - 600, `1시간 요약 표지 ${JSON.stringify(bad)} 는 무시(처음부터)`);
  }
  await db.setMeta('s60', String(Math.floor(START / 60) * 60));
});

test('반증 A — 시간 중간에 재시작해도 그 시간의 1시간 요약이 생긴다(재시작 뒤 그 대상이 다시 쓰이지 않아도)', async () => {
  // 1차 실행: 다 따라잡은 상태에서 지금 시간(CUR)에 대상 a 의 1분 요약이 쓰인다(기록기가 할 일로 적는다) → 재시작(할 일은 메모리와 함께 사라진다)
  rollup._resetForTest({ keepProgress: true });
  await seedAll(); await rollAll(NOW);
  const a = 't-a-midhour';
  assert.ok((await db.writeBlocks([sRow(a, CUR + 5, 21), sRow(a, CUR + 20, 22)])).ok);
  rollup.markDirty(a, CUR + 5); await rollup.flushProgress();
  await rollup.rollupTick(NOW + 61_000, 1000, 5_000); await rollup.saveProgressNow();
  assert.ok((await s60()) <= CUR, '지금 시간에 쓴 요약이 있는 동안 표지는 지금 시간의 시작을 넘지 않는다');
  // 2차 실행: 같은 시간 안에서 다시 뜬다. a 는 더 쓰이지 않는다. 시간이 끝난 뒤(CUR+60 이후) 1시간 요약이 있어야 한다.
  rollup._resetForTest({ keepProgress: true });
  const later = NOW + 20 * 60_000;                               // 같은 시간 안(CUR+50분)
  await seedAll(later);
  assert.ok(rollup.dirtyCount() >= 1, '찾기가 지금 시간의 (a, 시간)을 할 일에 넣었다');
  const nextHour = (CUR + 60) * 60_000 + 5 * 60_000;             // 그 시간이 끝난 뒤
  for (let i = 0; i < 50; i++) await rollup.rollupTick(nextHour + i * 61_000, 1000, 5_000);
  assert.deepEqual(await hoursOf(a, CUR / 60, CUR / 60), [CUR / 60], '재시작 전에 쓴 지금 시간의 1시간 요약이 생겼다');
  // 3차 실행: 2차가 찾기를 시작한 시간(CUR)부터 다시 본다 — 표지가 그 뒤로 가 있지 않다
  assert.ok((await s60()) <= CUR, `2차 실행의 표지(${(await s60()) - CUR}분)는 그 실행이 뜬 시간을 넘지 않는다`);
});

test('반증 E — 찾기가 조각 도중 시간 경계를 넘어도 먼저 본 대상과 나중 본 대상의 범위가 같다(조각의 끝을 굳힌다)', async () => {
  rollup._resetForTest();
  const ts = ['e-0', 'e-1', 'e-2'];
  const base = CUR - 60;                                          // 앞 시간(끝난 시간)
  const rows = []; for (const t of ts) rows.push(sRow(t, base + 10, 5), sRow(t, CUR + 10, 6));
  assert.ok((await db.writeBlocks(rows)).ok);
  await db.setMeta('s60', String(base));                          // 찾기는 앞 시간부터
  rollup._resetForTest({ keepProgress: true });
  await rollup.seedDirty(NOW, 0);                                 // 1차 호출 — 대상 하나만
  const afterBoundary = (CUR + 60) * 60_000 + 3_000;              // 2차부터는 다음 시간으로 넘어간 뒤
  for (let i = 0; i < 2000 && !rollup.backfillState().seedDone; i++) await rollup.seedDirty(afterBoundary, 0);
  for (let i = 0; i < 100; i++) await rollup.rollupTick(afterBoundary + i * 61_000, 1000, 5_000);
  for (const t of ts) assert.deepEqual(await hoursOf(t, base / 60, CUR / 60), [base / 60, CUR / 60], `${t} — 두 시간 모두(먼저 본 대상이 지금 시간을 건너뛰지 않는다)`);
});

test('반증 B — 찾기가 상한으로 적지 못한 할 일이 있으면 표지가 그 시간을 넘지 않는다(다음 기동이 다시 찾는다)', async () => {
  rollup._resetForTest();
  const cur = Math.floor(NOW / 3_600_000);
  for (let i = 0; i < 50_000; i++) rollup.markDirty(`bulk-${i}`, cur * 60);   // 지금 시간 항목으로 상한을 채운다
  assert.equal(rollup.dirtyCount(), 50_000);
  const hole = 't-b-hole'; const hMin = CUR - 5 * 60;
  assert.ok((await db.writeBlocks([sRow(hole, hMin + 1, 9)])).ok);            // 1시간 요약 없는 끝난 시간 — 찾기가 발견하지만 넣을 자리가 없다
  await db.setMeta('s60', String(hMin - 60));
  rollup._resetForTest({ keepProgress: true });
  for (let i = 0; i < 50_000; i++) rollup.markDirty(`bulk-${i}`, cur * 60);
  await seedAll();
  assert.equal(rollup.dirtyCount(), 50_000, '상한 — 찾은 시간을 넣지 못했다');
  assert.ok((await s60()) <= hMin, `표지(${(await s60()) - hMin}분)가 적지 못한 시간을 넘지 않는다`);
  // 다음 기동(상한이 풀린 뒤) — 그 시간을 다시 찾아 쓴다
  rollup._resetForTest({ keepProgress: true });
  await seedAll(); for (let i = 0; i < 100 && (await hoursOf(hole, hMin / 60, hMin / 60)).length === 0; i++) await rollup.rollupTick(NOW, 1000, 5_000);
  assert.deepEqual(await hoursOf(hole, hMin / 60, hMin / 60), [hMin / 60]);
  // markDirty 가 상한으로 버린 것도 같다(기록기 경로)
  rollup._resetForTest({ keepProgress: true });
  await seedAll();
  for (let i = 0; i < 50_000; i++) rollup.markDirty(`bulk-${i}`, cur * 60);
  rollup.markDirty('t-02', (cur - 9) * 60);
  await rollup.flushProgress();
  assert.ok((await s60()) <= (cur - 9) * 60, '기록기가 적지 못한 시간도 표지에 반영된다');
  rollup._resetForTest();
});

test('반증 C — 백필이 만든 1분 요약의 시간이 표지보다 앞이면 그 자리에서 되돌린다(1시간 요약을 쓰기 전에 재시작해도 다시 찾는다)', async () => {
  // 다 따라잡은 DB(표지 = 지금 시간)에 요약 없는 원본 3시간(1대)을 둔다 → 한 틱(찾기 끝 → 백필) 직후 재시작
  rollup._resetForTest({ keepProgress: true });
  await seedAll(); await rollAll(NOW);
  const c = 't-c-raw'; const from = CUR - 4 * 60;
  const rows = []; for (let m = from; m < from + 180; m += 10) rows.push(mRow(c, m, 30));
  assert.ok((await db.writeBlocks(rows)).ok);
  await db.setMeta('s60', String(CUR)); await db.setMeta('bf', String(from - 1));
  rollup._resetForTest({ keepProgress: true });
  await seedAll();                                                // 찾을 것 없음(1분 요약이 아직 없다)
  for (let i = 0; i < 50 && (await db.minutesWithoutSum(c, from - 1, CUR, 500)).length; i++) await rollup.backfillSlice(NOW, 1000);
  assert.equal((await db.readSum1(c, from, CUR, 500)).length, 18, '백필이 1분 요약을 만들었다');
  assert.ok((await s60()) <= from, `백필 직후 표지(${(await s60()) - from}분)가 그 시간으로 되돌아갔다(30초 묶음을 기다리지 않는다)`);
  // 1시간 요약을 쓰기 전에 재시작 — 다음 기동이 그 시간들을 찾아 쓴다
  rollup._resetForTest({ keepProgress: true });
  await seedAll(); for (let i = 0; i < 100; i++) await rollup.rollupTick(NOW, 1000, 5_000);
  assert.deepEqual(await hoursOf(c, from / 60, CUR / 60 - 1), [from / 60, from / 60 + 1, from / 60 + 2]);
});

test('종료 직전에 쓴 줄 · 기동 직후(찾기 전)에 온 늦은 표본 — 표지를 그 시간으로 되돌린다(앞으로만)', async () => {
  rollup._resetForTest({ keepProgress: true });
  await seedAll(); await rollAll(NOW);
  await db.setMeta('s60', String(CUR));
  // 종료 직전: 7시간 전의 표본(늦게 온 것)과 지금 분의 표본을 동기로 쓴다 — markDirty 를 부를 틈이 없다
  const late = MIN(NOW) - 7 * 60 + 2;
  const rows = [sRow('t-exit', late, 33), sRow('t-exit', MIN(NOW) - 1, 44), mRow('t-exit', MIN(NOW) - 1, 44)];
  assert.equal(db.writeBlocksSync(rows), 3);
  rollup._resetForTest({ keepProgress: true });                   // 남은 할 일 없음(메모리 비움)
  assert.equal(rollup.noteExitRows(rows), true);
  assert.equal(await s60(), Math.floor(late / 60) * 60, '표지가 가장 이른 줄의 시간으로 되돌아갔다');
  assert.equal(db.lowerMetaSync('s60', CUR), true);               // 더 늦은 값으로는 당기지 않는다(앞으로만)
  assert.equal(await s60(), Math.floor(late / 60) * 60);
  assert.equal(db.lowerMetaSync('s60', 'x'), false);
  assert.equal(rollup.noteExitRows([{ kind: 'm', target: 'q', minute: 5 }]), false, '1분 요약 줄이 없고 남은 할 일도 없으면 하는 일이 없다');
  rollup._resetForTest({ keepProgress: true });
  await seedAll(); for (let i = 0; i < 50; i++) await rollup.rollupTick(NOW, 1000, 5_000);
  assert.deepEqual(await hoursOf('t-exit', Math.floor(late / 60), Math.floor(late / 60)), [Math.floor(late / 60)], '종료 직전에 쓴 늦은 표본의 시간에 1시간 요약이 생겼다');
  // 기동 직후(찾기를 시작하기 전)에 기록기가 늦은 표본을 쓴 경우 — 무엇이 적혀 있는지 모르므로 되돌리기만 한다
  await db.setMeta('s60', String(CUR));
  rollup._resetForTest({ keepProgress: true });
  rollup.markDirty('t-early', CUR - 9 * 60 + 1);
  await rollup.flushProgress();
  assert.equal(await s60(), CUR - 9 * 60, '찾기 전이어도 표지를 되돌린다');
  rollup.markDirty('t-early', CUR + 3); await rollup.flushProgress();
  assert.equal(await s60(), CUR - 9 * 60, '앞으로는 당기지 않는다');
  const rec = stripComments(fs.readFileSync(new URL('../src/focusmon/recorder.js', import.meta.url), 'utf8'));
  assert.match(rec, /const n = db\.writeBlocksSync\(rows\); try \{ noteExitRows\(rows\); \}/, '종료 flush 가 표지를 되돌린다');
  assert.match(rec, /if \(r\.ok\) \{ for \(const x of rows\) if \(x\.kind === 's1'\) markDirty\(x\.target, x\.minute\); \}[^\n]*\n\s*if \(r\.ok\) await flushProgress\(\);/, '기록기: 할 일을 적은 직후 표지 되돌리기');
  rollup._resetForTest();
});

test('대상이 한 쪽(5,000)을 넘어도 전부 본다 · 표지 표를 만들 수 없는 DB 도 열린다(소스)', async () => {
  assert.deepEqual(await db.targetsIn('fm_metric', 3, 't-01'), ['t-02', 't-03', 't-04'], '그 뒤 대상부터(쪽 나눠 읽기)');
  assert.deepEqual(await db.targetsIn('fm_metric', 5000, 'zzzz'), []);
  const all = await db.targetsIn('fm_metric', 20_000);
  const paged = []; let after = null;
  for (;;) { const page = await db.targetsIn('fm_metric', 4, after); paged.push(...page); if (page.length < 4) break; after = page[page.length - 1]; }
  assert.deepEqual(paged, all, '쪽으로 읽어도 빠지거나 겹치는 대상이 없다');
  const r = stripComments(fs.readFileSync(new URL('../src/focusmon/rollup.js', import.meta.url), 'utf8'));
  assert.match(r, /const list = await db\.targetsIn\(table, TARGET_PAGE, after\);[\s\S]{0,200}if \(list\.length < TARGET_PAGE\) return out;\s*after = list\[list\.length - 1\];/, '대상 목록은 쪽으로 끝까지 읽는다');
  assert.match(r, /meta\.truncated = true;/); assert.match(r, /async function saveS60\(force = false\) \{\s*if \(meta\.truncated\) return;/, '다 보지 못했으면 표지를 적지 않는다');
  const d = stripComments(fs.readFileSync(new URL('../src/focusmon/db.js', import.meta.url), 'utf8'));
  assert.match(d, /try \{ conn\.exec\('CREATE TABLE IF NOT EXISTS fm_meta \(k TEXT PRIMARY KEY, v TEXT NOT NULL\)'\); \} catch \{/, '표지 표는 따로 만든다 — 못 만들어도 DB 는 연다');
  assert.ok(!/CREATE INDEX IF NOT EXISTS idx_fm_event_at ON fm_event\(at\);\s*CREATE TABLE IF NOT EXISTS fm_meta/.test(d), '본 표 문장에 섞지 않는다');
});

test('요약이 하나도 없는 DB 에서 시작해도 표지는 찾기를 시작한 시간을 넘지 않는다(그 뒤 생긴 요약은 다음 기동이 찾는다)', async () => {
  const fs2 = await import('node:fs'); const os2 = await import('node:os'); const path2 = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'fmcatch-empty-'));
  const src = new URL('../src/focusmon/', import.meta.url).href;
  // 별도 프로세스(빈 DB): 찾기(요약 없음 → 곧바로 끝) → 2시간 뒤 요약이 쓰이고 할 일로 적힘 → 1시간 요약을 쓰기 전에 끝남 → 다시 뜬 프로세스가 찾아 쓴다
  const code = `
    process.env.CONFIG_DIR = ${JSON.stringify(dir)};
    const db = await import(${JSON.stringify(`${src}db.js`)}); const r = await import(${JSON.stringify(`${src}rollup.js`)});
    const C = await import(${JSON.stringify(`${src}codec.js`)}); const S = await import(${JSON.stringify(`${src}summary.js`)});
    const H = Math.floor(Date.now() / 3_600_000) * 60; const run = process.argv.at(-1);   // -e 로 돌리면 인자는 argv[1] 이다
    const blk = (m) => { const b = C.newBlock(m); C.appendToBlock(b, m * 60_000 + 1000, new Map([['s.cpu', 5], ['c.pct', 5]]), null); return b; };
    if (run === '1') {
      r._resetForTest({ keepProgress: true });
      await db.available();
      const n0 = await r.seedDirty(H * 60_000 + 60_000, 1000);
      const m0 = await db.getMeta('s60');
      await db.writeBlocks([{ kind: 's1', target: 'x', minute: H + 70, data: S.encodeSum(S.summarizeBlock(blk(H + 70))) }]);
      r.markDirty('x', H + 70); await r.flushProgress(); await r.saveProgressNow();
      console.log(JSON.stringify({ n0, m0: Number(m0), m1: Number(await db.getMeta('s60')), H }));
    } else {
      r._resetForTest({ keepProgress: true });
      const now = (H + 200) * 60_000;
      for (let i = 0; i < 200 && !r.backfillState().seedDone; i++) await r.seedDirty(now, 1000);
      for (let i = 0; i < 20; i++) await r.rollupTick(now, 1000, 5000);
      console.log(JSON.stringify({ hours: (await db.readSum60('x', H / 60, H / 60 + 3, 10)).map((q) => q.hour - H / 60) }));
    }`;
  const runIt = (n) => { const r = spawnSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', code, n], { encoding: 'utf8', timeout: 60_000 }); assert.equal(r.status, 0, r.stderr.slice(0, 500)); return JSON.parse(r.stdout.trim().split('\n').pop()); };
  try {
    const a = runIt('1');
    assert.equal(a.n0, 0);
    assert.equal(a.m0, a.H, '요약이 없어도 표지 = 찾기를 시작한 시간의 시작');
    assert.equal(a.m1, a.H, '그 뒤 생긴 요약의 할 일이 있어도 표지는 그 시간을 넘지 않는다');
    assert.deepEqual(runIt('2').hours, [1], '다음 기동이 그 시간의 1시간 요약을 만든다');
  } finally { fs2.rmSync(dir, { recursive: true, force: true }); }
});

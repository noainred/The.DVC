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
 *  - 진행 위치를 DB 에 남기고 재시작(메모리 초기화)은 거기서 잇는다 — 다 끝낸 뒤의 재시작은 훑지 않는다.
 *  - '여기까지 끝' 은 보수적이다: 메모리에 남은 할 일 · 상한으로 적지 못한 할 일 · 늦게 온 표본(끝 표지보다 앞의 시간)이 있으면 그 시간까지만.
 *    늦게 온 표본은 기록기가 쓴 직후 표지를 되돌려 적는다(flushProgress).
 *  - 표지가 이상하면(글자 · 미래 · 가장 오래된 줄보다 앞) 무시하고 처음부터(느릴 뿐 틀리지 않는다).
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

test('1시간 요약 할 일 찾기 — 대상별로 끊기고 · 끝낸 뒤 재시작은 다시 찾지 않는다 · 표지는 남은 할 일보다 앞서지 않는다', async () => {
  rollup._resetForTest();
  const curHourMin = Math.floor(NOW / 3_600_000) * 60;
  // 시한 0 — 한 호출에 대상 하나
  const first = await rollup.seedDirty(NOW, 0);
  assert.ok(first > 0 && first <= 7, `첫 호출은 대상 하나의 6시간 조각만(${first}시간)`);
  let total = first;
  for (let i = 0; i < 5000 && rollup.backfillState().hoursPending < 12 * 19; i++) { const n = await rollup.seedDirty(NOW, 1000); total += n; if (!n && (await db.getMeta('s60')) != null) break; }
  const pending = rollup.dirtyCount();
  assert.ok(pending >= 12 * 19, `끝난 시간 전부가 할 일(${pending})`);
  // 찾는 중 · 찾은 직후의 표지는 가장 이른 할 일(= 처음)보다 앞서지 않는다
  const s0 = Number(await db.getMeta('s60'));
  assert.ok(s0 <= Math.floor(START / 60) * 60 + 60, `할 일이 남아 있는 동안 표지는 처음에 머문다(${s0 - START})`);
  // 다 쓴다 → 표지가 지금 시간으로 당겨진다(할 일을 다 비운 순간 바로)
  for (let i = 0; i < 200 && rollup.dirtyCount() > 0; i++) await rollup.rollupTick(NOW, 1000, 5_000);
  assert.equal(rollup.dirtyCount(), 0);
  assert.equal(Number(await db.getMeta('s60')), curHourMin, '끝난 시간을 다 썼으면 표지 = 지금 시간의 시작');
  assert.equal((await db.readSum60('t-05', Math.floor(START / 60), Math.floor(END / 60), 100)).length >= 19, true);
  // 재시작(표지 유지) — 다시 찾지 않는다: 찾기가 표지에서 시작한다(처음부터가 아니다)
  rollup._resetForTest({ keepProgress: true });
  assert.equal(await rollup.seedDirty(NOW, 0), 0);
  assert.equal(rollup.backfillState().seedCursorMinute, curHourMin, '찾기 커서 = 저장해 둔 표지(지금 시간의 시작)');
  assert.equal(rollup.dirtyCount(), 0);
  // 표지를 무시하면(예전 동작) 가장 오래된 요약부터 다시 훑는다 — 대조
  rollup._resetForTest();
  await rollup.seedDirty(NOW, 0);
  assert.ok(rollup.backfillState().seedCursorMinute < curHourMin - 600, '표지 없이는 처음부터');
  rollup._resetForTest({ keepProgress: true });
  assert.equal(await rollup.seedDirty(NOW, 1000), 0);
  // 늦게 온 표본: 끝 표지보다 앞의 시간에 할 일이 생기면(기록기가 markDirty) 표지를 곧바로 되돌려 적는다
  const lateMin = MIN(NOW) - 6 * 60 + 3;
  assert.ok((await db.writeBlocks([sRow('t-01', lateMin, 55)])).ok);
  rollup.markDirty('t-01', lateMin);
  await rollup.flushProgress(NOW);
  assert.equal(Number(await db.getMeta('s60')), Math.floor(lateMin / 60) * 60, '표지가 그 시간으로 되돌아갔다(그 사이 재시작해도 다시 찾는다)');
  await rollup.flushProgress(NOW);   // 되돌릴 것이 없으면 하는 일이 없다
  for (let i = 0; i < 20 && rollup.dirtyCount() > 0; i++) await rollup.rollupTick(NOW, 1000, 5_000);
  assert.equal(Number(await db.getMeta('s60')), curHourMin);
});

test('상한으로 적지 못한 할 일이 있으면 표지는 그 시간을 넘지 않는다 · 기록기는 쓴 직후 표지를 되돌린다(소스)', async () => {
  rollup._resetForTest({ keepProgress: true });
  assert.equal(await rollup.seedDirty(NOW, 1000), 0);   // 찾기 끝(표지 = 지금 시간)
  const cur = Math.floor(NOW / 3_600_000);
  for (let i = 0; i < 50_000; i++) rollup.markDirty(`bulk-${i}`, cur * 60);            // 지금 시간 항목으로 상한을 채운다
  assert.equal(rollup.dirtyCount(), 50_000);
  const droppedMin = (cur - 9) * 60;
  rollup.markDirty('t-02', droppedMin);                                                    // 상한 — 적지 못한다
  assert.equal(rollup.dirtyCount(), 50_000);
  await rollup.rollupTick(NOW + 31_000, 1, 1);
  await rollup.flushProgress(NOW);
  const s = Number(await db.getMeta('s60'));
  assert.ok(s <= droppedMin, `표지(${s - cur * 60}분)가 적지 못한 시간(${droppedMin - cur * 60}분)을 넘지 않는다`);
  rollup._resetForTest();
  const rec = stripComments(fs.readFileSync(new URL('../src/focusmon/recorder.js', import.meta.url), 'utf8'));
  assert.match(rec, /if \(r\.ok\) \{ for \(const x of rows\) if \(x\.kind === 's1'\) markDirty\(x\.target, x\.minute\); \}[^\n]*\n\s*if \(r\.ok\) await flushProgress\(now\);/, '기록기: 할 일을 적은 직후 표지 되돌리기');
});

test('종료 직전에 쓴 줄 — 표지를 그 시간으로 되돌린다(앞으로만 · 뒤로는 당기지 않는다) → 다음 기동이 그 시간의 1시간 요약을 만든다', async () => {
  rollup._resetForTest({ keepProgress: true });
  assert.equal(await rollup.seedDirty(NOW, 1000), 0);
  for (let i = 0; i < 20 && rollup.dirtyCount() > 0; i++) await rollup.rollupTick(NOW, 1000, 5_000);
  const cur = Math.floor(NOW / 3_600_000) * 60;
  await db.setMeta('s60', cur);
  // 종료 직전: 7시간 전의 표본(늦게 온 것)과 지금 분의 표본을 동기로 쓴다 — markDirty 를 부를 틈이 없다
  const late = MIN(NOW) - 7 * 60 + 2;
  const rows = [sRow('t-exit', late, 33), sRow('t-exit', MIN(NOW) - 1, 44), mRow('t-exit', MIN(NOW) - 1, 44)];
  assert.equal(db.writeBlocksSync(rows), 3);
  assert.equal(rollup.noteExitRows(rows), true);
  assert.equal(Number(await db.getMeta('s60')), Math.floor(late / 60) * 60, '표지가 가장 이른 줄의 시간으로 되돌아갔다');
  // 더 늦은 값으로는 당기지 않는다(앞으로만)
  assert.equal(db.lowerMetaSync('s60', cur), true);
  assert.equal(Number(await db.getMeta('s60')), Math.floor(late / 60) * 60);
  assert.equal(db.lowerMetaSync('s60', 'x'), false);
  assert.equal(rollup.noteExitRows([{ kind: 'm', target: 'q', minute: 5 }]), false, '1분 요약 줄이 없고 남은 할 일도 없으면 하는 일이 없다');
  // 재시작 — 그 시간을 다시 찾아 1시간 요약을 만든다
  rollup._resetForTest({ keepProgress: true });
  for (let i = 0; i < 2000; i++) { await rollup.seedDirty(NOW, 1000); if (rollup.backfillState().hoursPending > 0 || Number(await db.getMeta('s60')) >= cur) break; }
  for (let i = 0; i < 50 && rollup.dirtyCount() > 0; i++) await rollup.rollupTick(NOW, 1000, 5_000);
  assert.equal((await db.readSum60('t-exit', Math.floor(late / 60), Math.floor(late / 60))).length, 1, '종료 직전에 쓴 늦은 표본의 시간에 1시간 요약이 생겼다');
  const rec = stripComments(fs.readFileSync(new URL('../src/focusmon/recorder.js', import.meta.url), 'utf8'));
  assert.match(rec, /const n = db\.writeBlocksSync\(rows\); try \{ noteExitRows\(rows\); \}/, '종료 flush 가 표지를 되돌린다');
});

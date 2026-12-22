/**
 * focusmon/rollup.js — 요약 표 채우기(v3.13.0 ⑭ — 시안 History · 컨펌 ② ③).
 *
 *  · 1시간 요약: 1분 요약이 쓰인 (대상, 시간)을 '할 일' 로 적어 두고(`markDirty` — 기록기가 대기열을 쓴 뒤 부른다), **끝난 시간만** 그 시간의 1분 요약을 합쳐 쓴다(`rollupTick`).
 *    기동 때는 보관 기간 전체에서 1시간 요약이 없는 끝난 시간을 조각으로 찾아 할 일에 넣는다(앞 프로세스가 마치지 못한 시간 — 반증 F4).
 *  · 백필(컨펌 ③ '한 번 조각으로 · 쉬어 가며'): 원본 분 가운데 1분 요약이 없는 것을 minute 순으로 조금씩 — 한 번에 `BACKFILL_SLICE_MS` 남짓 일하고 `BACKFILL_GAP_MS` 쉰다.
 *    끝까지 가면 멈추고(`done`), 그동안 긴 구간 조회는 '요약 만드는 중' 을 밝힌다(`backfillState`). 못 읽은 묶음에는 빈 요약을 남겨 같은 분을 되풀이하지 않는다.
 *  · 이벤트 루프를 오래 막지 않는다 — 조각마다 시간 기준으로 끊고 setImmediate 로 넘긴다(perf-db 규약).
 */
import * as db from './db.js';
import { decodeBlock } from './codec.js';
import { summarizeBlock, mergeSums, encodeSum, decodeSum, SUM_VERSION } from './summary.js';
import { yieldTurn } from '../util/timeSlice.js';

export const BACKFILL_SLICE_MS = 60;
export const BACKFILL_GAP_MS = 500;
export const BACKFILL_BATCH = 20;
/** 백필 · 할 일 찾기가 한 번에 보는 범위(분) — 동기 SQL 한 번이 보는 줄 수를 묶는다(30일 × 20대여도 한 번에 7,200줄). */
export const SCAN_SLICE_MIN = 360;
/** 1시간 요약 한 번에 쓰는 시간(틱마다 일하는 시간) — 따라잡는 동안은 백필 타이머에서도 부른다(반증 F4: 1분에 30개면 14,400시간에 8시간). */
export const ROLLUP_SLICE_MS = 60;
const DIRTY_MAX = 50_000;
/**
 * 끝난 시간의 1시간 요약을 쓰기 전에 기다리는 여유(분). 정시가 지나자마자 쓰면 그 시간의 **마지막 분**(묶음은 다음 표본이 오거나 +15초 뒤에 닫혀 쓰인다)과
 * 늦게 온 표본(store.LATE_MAX_MS = 5분 · 엣지가 끊겼다 다시 붙어 올리는 밀린 표본은 central/focusMonEdge EDGE_BACKLOG_MS = 10분)이 빠진 채 쓰인다. 빠진 분이 뒤에 쓰이면 할 일로 다시 적히지만 메모리뿐이라, 그 전에 재시작하면 다음 기동의 찾기는
 * '1시간 요약이 **없는** 시간' 만 보므로 그 요약은 빠진 채 굳었다(반증 3회차 S — 옛 판부터 · 재현: 1,800 표본 중 1,770). 여유 안에 재시작하면 요약이 아직 없으므로 찾기가 찾는다.
 * 그동안 그 시간은 긴 구간 조회가 1분 요약으로 메운다(longq PARTIAL_HOURS). 산수는 시험이 고정한다(여유 ≥ 두 한도 가운데 긴 것 + 1분 틱 + 닫는 여유 · 반증 4회차 A:
 * 처음에는 7분으로 두어 엣지의 10분 한도를 놓쳤다 — 정시+8분 30초에 도착한 밀린 표본 뒤 재시작에 46개 누락 재현).
 */
export const ROLLUP_GRACE_MIN = 12;
/** 이 시간(시) **앞**이 '써도 되는 끝난 시간' 이다. */
const doneHourBefore = (now) => Math.floor((now - ROLLUP_GRACE_MIN * 60_000) / 3_600_000);

const dirty = new Map(); // `${target}|${hour}` → { target, hour }
const bf = { started: false, done: false, cursor: null, targets: null, ti: 0, sliceEnd: null, processed: 0, empty: 0, errors: 0, lastAt: 0, timer: null };
const seed = { cursor: null, done: false, found: 0, targets: null, ti: 0, to: null, end: null };

/** 1분 요약이 쓰인 (대상, 분) → 그 시간을 할 일로. */
export function markDirty(target, minute) {
  const hour = Math.floor(minute / 60);
  // 상한 — 적지 못한 할 일의 가장 이른 시간을 기억한다. 자리가 나면 찾기가 그 시간부터 **이 프로세스 안에서** 다시 본다(seedDirty — 재시작을 기다리지 않는다).
  if (dirty.size >= DIRTY_MAX && !dirty.has(`${target}|${hour}`)) {
    if (meta.dropped == null || hour * 60 < meta.dropped) meta.dropped = hour * 60;
    return;
  }
  dirty.set(`${target}|${hour}`, { target: String(target), hour });
}
export function dirtyCount() { return dirty.size; }

/** 끝난 시간들의 1시간 요약을 쓴다(한 번에 maxHours 까지 · sliceMs 남짓 일하고 멈춘다). 쓴 시간 수. */
export async function rollupTick(now = Date.now(), maxHours = 200, sliceMs = ROLLUP_SLICE_MS) {
  const curHour = doneHourBefore(now);
  const todo = [...dirty.values()].filter((x) => x.hour < curHour).sort((a, b) => a.hour - b.hour).slice(0, maxHours);
  const rows = [];
  const t0 = Date.now();
  for (const x of todo) {
    if (rows.length && Date.now() - t0 > sliceMs) break;
    const list = await db.readSum1(x.target, x.hour * 60, x.hour * 60 + 59, 120);
    if (list == null) return 0; // DB 를 못 열었다 — 할 일은 남긴다
    const sums = list.map((r) => decodeSum(r.data)).filter((s) => s && s.keys.length);
    const m = mergeSums(sums);
    dirty.delete(`${x.target}|${x.hour}`);
    if (m) rows.push({ kind: 's60', target: x.target, hour: x.hour, data: encodeSum({ ...m, h: x.hour }) });
    await yieldTurn();
  }
  if (rows.length) { const w = await db.writeBlocks(rows); if (!w.ok) for (const r of rows) dirty.set(`${r.target}|${r.hour}`, { target: r.target, hour: r.hour }); }
  return rows.length;
}

/* ── 진행 위치(2026-12-16 · 반증 2회 뒤 세 번째 설계) ───────────────────────────────────
 * 예전에는 포탈이 뜰 때마다 보관 기간 전체를 **전 대상을 훑는 질의**로 다시 봤다(그것이 메인 스레드를 막았다). 질의를 대상 하나씩 · 색인 전용으로 바꾼 뒤에는
 * 전체를 다시 보는 값이 싸다(반증 2회차 실측: 400대 × 7일의 찾기 CPU 합 1.35초 · 60ms 조각).
 *
 *  · **1시간 요약 찾기에는 진행 표지를 두지 않는다.** 두 번 만들었고 두 번 다 반증이 깼다 — '여기까지 끝' 을 디스크에 적으면 그 앞은 다시 보지 않는데,
 *    할 일은 메모리에만 있어서 둘이 어긋나는 순서가 계속 나왔다(시간 중간의 재시작 · 상한으로 버린 할 일 · 백필이 만든 요약 · 조각 도중의 시간 경계 ·
 *    표지가 없는 첫 기동의 종료 직전 쓰기 · 쓰기 실패와 겹친 틱). 진실은 DB 하나다 — '1분 요약은 있는데 1시간 요약이 없는 시간' 을 기동 때마다 처음부터 찾는다.
 *    찾기는 **지금 시간도** 본다(끝난 시간만 보면 재시작 전에 쓴 지금 시간의 요약이 할 일에서 빠진다 — 그 대상이 그 시간에 다시 쓰이지 않으면 다음 재시작까지).
 *    조각의 끝은 조각을 시작할 때 굳힌다. 할 일이 상한이면 **버리지 않고 기다린다**(1시간 요약이 쓰여 자리가 나면 그 대상부터 잇는다).
 *    기록기 · 백필이 상한으로 적지 못한 할 일은 가장 이른 시간을 기억했다가 자리가 나면 그 시간부터 이 프로세스 안에서 다시 찾는다.
 *  · 백필(원본 → 1분 요약)도 같다 — 기동 때마다 가장 오래된 원본부터 다시 본다. 표지('여기까지는 요약이 있다')를 두면 그 앞에 생긴 구멍을 다시 보지 않게 되고,
 *    아끼는 것은 조각으로 나뉜 색인 읽기 몇 초뿐이다(같은 실측: 400대 × 7일 백필 CPU 합 1.71초). **디스크에 남기는 파생 상태가 없다 — DB 구조도 예전과 같다.**
 */
const TARGET_PAGE = 5_000;
const TARGET_PAGES_MAX = 20;   // 대상 10만 — 넘으면 그 뒤 대상은 보지 못한다(경고 한 번)
const meta = { dropped: null, warned: false };

/** 표에 줄이 있는 대상 전부(쪽으로 나눠 읽는다). 못 읽으면 null. 상한(10만)에 닿으면 경고를 한 번 남긴다. */
async function allTargets(table) {
  const out = []; let after = null;
  for (let page = 0; page < TARGET_PAGES_MAX; page++) {
    const list = await db.targetsIn(table, TARGET_PAGE, after);
    if (list == null) return null;
    for (const t of list) out.push(t);
    if (list.length < TARGET_PAGE) return out;
    after = list[list.length - 1];
    await yieldTurn();
  }
  if (!meta.warned) { meta.warned = true; console.warn(`[focusmon] 기록에 든 대상이 ${out.length}개를 넘어 요약 따라잡기가 그 뒤 대상을 보지 못합니다.`); }
  return out;
}

/** 찾기가 할 일이 남았는가 — 아직 안 끝났거나 · 상한으로 적지 못한 할 일을 다시 찾아야 한다(타이머가 본다). */
export function seedPending() { return !seed.done || meta.dropped != null; }

/**
 * 기동 때 — 1시간 요약이 없는 시간을 할 일에(반증 F4: 예전에는 48시간만 봐서, 따라잡는 도중에 재시작하면 그 앞 시간이 영영 비었다).
 * 한 번에 SCAN_SLICE_MIN 분 범위를 **대상 하나씩**(색인 전용 질의 — 한 번의 SQL 이 대상 수와 무관하다) · 대상 사이에서 시간을 보고 멈춘다(다음 호출이 이어 간다).
 * 시작은 늘 가장 오래된 요약(진행 표지 없음 — 위 머리말) · 끝은 **찾기를 시작한 시간의 끝**(지금 시간 포함 — 그 뒤의 요약은 기록기가 할 일로 적는다).
 * @returns 이번에 넣은 할 일 수 · DB 를 못 열었으면 null(끝내지 않는다 — 다음에 다시)
 */
export async function seedDirty(now = Date.now(), sliceMs = BACKFILL_SLICE_MS) {
  if (seed.done) {
    // 기록기 · 백필이 상한으로 적지 못한 할 일 — 자리가 났으면 그 시간부터 다시 찾는다(메모리의 기억뿐이라 재시작하면 처음부터 찾으므로 잃지 않는다)
    if (meta.dropped == null || dirty.size >= DIRTY_MAX / 2) return 0;
    seed.cursor = Math.floor(meta.dropped / 60) * 60; seed.end = Math.floor(now / 3_600_000) * 60 + 60;
    meta.dropped = null; seed.done = false; seed.targets = null; seed.ti = 0;
  }
  if (seed.cursor == null) {
    // DB 를 못 연 것과 '요약이 없다' 를 가른다 — 못 열었는데 끝이라 하면 이 프로세스는 밀린 시간을 찾지 않는다(반증 2회차 추정 1)
    if (!(await db.available())) return null;
    const o = await db.oldestSumMinute();
    // 요약이 하나도 없으면 찾을 것이 없다 — 끝(반증 재검토 N3: 요약이 없는 노드에서 타이머가 영구히 500ms 로 돌았다 · 새 요약은 기록기가 할 일로 적는다)
    if (o == null) { seed.done = true; return 0; }
    seed.cursor = Math.floor(o / 60) * 60;
    seed.end = Math.floor(now / 3_600_000) * 60 + 60;   // 찾기를 시작한 시간의 끝(굳힌다)
  }
  const t0 = Date.now(); let n = 0;
  for (let first = true; ; first = false) {
    if (seed.cursor >= seed.end) { seed.done = true; break; }
    if (!seed.targets) {
      const ts = await allTargets('fm_sum1');
      if (ts == null) return n;
      seed.targets = ts; seed.ti = 0; seed.to = Math.min(seed.end, seed.cursor + SCAN_SLICE_MIN);   // 조각의 끝을 굳힌다
    }
    let stop = false;
    while (seed.ti < seed.targets.length) {
      // 상한 — 버리지 않고 기다린다(1시간 요약이 쓰여 자리가 나면 이 대상부터 잇는다). 한 대상이 한 조각에서 넣는 시간은 SCAN_SLICE_MIN/60 개라 넘쳐도 그만큼이다.
      if (dirty.size >= DIRTY_MAX) { stop = true; break; }
      const target = seed.targets[seed.ti];
      const hours = await db.hoursWithoutSum60For(target, seed.cursor, seed.to);
      if (hours == null) return n;
      for (const hour of hours) {
        const k = `${target}|${hour}`;
        if (dirty.has(k)) continue;
        dirty.set(k, { target, hour }); n += 1;
      }
      seed.ti += 1;
      if (Date.now() - t0 >= sliceMs) { stop = true; break; } // 적어도 한 대상은 했다
    }
    if (seed.ti >= seed.targets.length) { seed.cursor = seed.to; seed.targets = null; seed.ti = 0; }
    if (stop || (!first && Date.now() - t0 >= sliceMs)) break;
    await yieldTurn();
  }
  seed.found += n;
  await yieldTurn();   // 다음 단계(백필 · 1시간 요약)로 곧바로 이어지지 않게 한 번 넘긴다
  return n;
}

/**
 * 백필 한 조각(시간 기준) — 요약이 없는 원본 분을 요약해 쓴다. 남은 것이 없으면 done.
 * 범위를 SCAN_SLICE_MIN 분씩 · **대상 하나씩** 묻는다(색인 전용 — 원본 줄은 요약을 만들 분만 읽는다). 대상 사이에서 시간을 보고 멈추고 다음 호출이 그 대상부터 잇는다.
 */
export async function backfillSlice(now = Date.now(), sliceMs = BACKFILL_SLICE_MS) {
  if (bf.done) return 0;
  const t0 = Date.now();
  const before = Math.floor(now / 60_000) - 2; // 아직 열린 분 · 막 닫힌 분은 기록기 몫
  if (bf.cursor == null) {
    if (!(await db.available())) return null;   // 못 열었다 — 끝내지 않는다(찾기와 같다)
    const o = await db.oldestMinute();
    if (o == null) { bf.done = true; return 0; }
    bf.cursor = o - 1;
  }
  let n = 0;
  for (let first = true; ; first = false) {
    // 조각 도중에는 끝 판정을 하지 않는다(굳혀 둔 조각을 끝까지 본 뒤에)
    if (!bf.targets) {
      if (bf.cursor >= before - 1) { bf.done = true; break; }
      const ts = await allTargets('fm_metric');
      if (ts == null) return n;
      bf.targets = ts; bf.ti = 0; bf.sliceEnd = Math.min(before, bf.cursor + 1 + SCAN_SLICE_MIN);   // 조각의 끝을 굳힌다
    }
    let stop = false;
    while (bf.ti < bf.targets.length) {
      const target = bf.targets[bf.ti];
      const mins = await db.minutesWithoutSum(target, bf.cursor, bf.sliceEnd, BACKFILL_BATCH);
      if (mins == null) return n; // DB 없음 — 다음에
      if (mins.length) {
        const out = [];
        for (const minute of mins) {
          let sm = null;
          try { const data = await db.readMetricAt(target, minute); const b = data ? decodeBlock(data) : null; sm = b ? summarizeBlock(b) : null; } catch { sm = null; }
          if (!sm) { bf.empty += 1; sm = { v: SUM_VERSION, m: minute, t0: null, t1: null, keys: [], n: [], a: [], lo: [], hi: [], meta: {} }; } // 빈 요약 — 같은 분을 되풀이하지 않게
          out.push({ kind: 's1', target, minute, data: encodeSum(sm) });
        }
        const w = await db.writeBlocks(out);
        if (!w.ok) { bf.errors += 1; return n; }
        for (const r of out) markDirty(r.target, r.minute);
        n += out.length; bf.processed += out.length;
      }
      // 꽉 찬 묶음이면 같은 대상에 더 있을 수 있다 — 다시 묻는다(방금 쓴 분은 NOT EXISTS 가 거른다)
      if (mins.length < BACKFILL_BATCH) bf.ti += 1;
      if (Date.now() - t0 >= sliceMs) { stop = true; break; } // 적어도 한 걸음은 했다
    }
    if (bf.ti >= bf.targets.length) { bf.cursor = bf.sliceEnd - 1; bf.targets = null; bf.ti = 0; }
    if (stop || (!first && Date.now() - t0 >= sliceMs)) break;
    await yieldTurn();
  }
  bf.lastAt = now;
  await yieldTurn();
  return n;
}

/** 백필 · 1시간 요약 타이머 시작(서비스 기동 때 한 번 · 테스트는 부르지 않는다). */
export function startRollup({ paused = () => false } = {}) {
  if (bf.started) return;
  bf.started = true;
  const tick = async () => {
    // 기록기가 여유 공간 부족으로 멈췄으면 백필도 쉰다(쓰지 못할 요약을 만들지 않는다)
    let busy = false;
    try {
      if (!paused()) {
        // null = DB 를 못 열었다 — 바쁘다고 치지 않는다(500ms 로 계속 두드리지 않고 다음 주기에 다시)
        if (seedPending()) { if ((await seedDirty()) != null) busy = true; }
        if (!bf.done) { if ((await backfillSlice()) != null) busy = true; }
        // 따라잡는 동안(할 일이 많을 때)은 여기서도 1시간 요약을 쓴다 — 기록기 틱(1분)만으로는 몇 시간 걸린다(반증 F4)
        if (pendingDone() > 30) { await rollupTick(); busy = true; }
      }
    } catch { bf.errors += 1; }
    bf.timer = setTimeout(tick, busy ? BACKFILL_GAP_MS : 60_000); bf.timer.unref?.();
  };
  bf.timer = setTimeout(tick, 5_000); bf.timer.unref?.();
}
export function stopRollup() { clearTimeout(bf.timer); bf.started = false; }

/** 화면용 상태 — 긴 구간 응답이 '요약 만드는 중' 을 밝힌다. */
/** 끝난 시간의 할 일 수 — 지금 시간 항목(수집 서버마다 늘 하나)은 세지 않는다(반증 재검토 N2: 31대 넘게 수집하면 '요약 만드는 중' 이 꺼지지 않았다). */
function pendingDone(now = Date.now()) { const cur = doneHourBefore(now); let n = 0; for (const x of dirty.values()) if (x.hour < cur) n += 1; return n; }
export function backfillState(now = Date.now()) { return { building: !bf.done || pendingDone(now) > 30, processed: bf.processed, empty: bf.empty, errors: bf.errors, cursorMinute: bf.cursor ?? null, seedCursorMinute: seed.cursor ?? null, seedDone: seed.done, hoursPending: dirty.size }; }
/** 시험용 — 메모리 상태를 비운다(= 새 프로세스 — 디스크에 남기는 진행 상태가 없으므로 이것이 곧 재시작이다). */
export function _resetForTest() { dirty.clear(); Object.assign(bf, { started: false, done: false, cursor: null, targets: null, ti: 0, sliceEnd: null, processed: 0, empty: 0, errors: 0, lastAt: 0 }); Object.assign(seed, { cursor: null, done: false, found: 0, targets: null, ti: 0, to: null, end: null }); Object.assign(meta, { dropped: null, warned: false }); clearTimeout(bf.timer); bf.timer = null; }

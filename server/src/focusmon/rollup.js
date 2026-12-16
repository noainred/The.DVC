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

const dirty = new Map(); // `${target}|${hour}` → { target, hour }
const bf = { started: false, done: false, cursor: null, targets: null, ti: 0, sliceEnd: null, processed: 0, empty: 0, errors: 0, lastAt: 0, timer: null };
const seed = { cursor: null, done: false, found: 0, targets: null, ti: 0, to: null };

/** 1분 요약이 쓰인 (대상, 분) → 그 시간을 할 일로. */
export function markDirty(target, minute) {
  const hour = Math.floor(minute / 60);
  // 적지 못한 할 일(상한)의 가장 이른 시간을 기억한다 — '여기까지 끝' 표지가 그 시간을 넘어가지 않게(아래 saveS60).
  if (dirty.size >= DIRTY_MAX && !dirty.has(`${target}|${hour}`)) {
    if (meta.dropped == null || hour * 60 < meta.dropped) meta.dropped = hour * 60;
    if (meta.s60Last == null || hour * 60 < meta.s60Last) meta.regress = true;   // 적어 둔 '끝' 보다 앞(또는 무엇이 적혀 있는지 아직 모름) — 표지를 곧 되돌린다
    return;
  }
  dirty.set(`${target}|${hour}`, { target: String(target), hour });
  // 이미 '끝' 으로 적어 둔 시간보다 앞의 할 일(늦게 온 표본) — 표지를 곧 되돌려 적는다(flushProgress — 기록기가 쓴 직후 부른다).
  if (meta.s60Last == null || hour * 60 < meta.s60Last) meta.regress = true;
}
export function dirtyCount() { return dirty.size; }

/** 끝난 시간들의 1시간 요약을 쓴다(한 번에 maxHours 까지 · sliceMs 남짓 일하고 멈춘다). 쓴 시간 수. */
export async function rollupTick(now = Date.now(), maxHours = 200, sliceMs = ROLLUP_SLICE_MS) {
  const curHour = Math.floor(now / 3_600_000);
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
  // 남은 할 일에 맞춰 '여기까지 끝' 을 다시 적는다(찾기가 끝난 뒤에만 — 찾는 중에는 seedDirty 가 적는다 · 30초에 한 번).
  if (seed.done) await saveS60(false);
  return rows.length;
}

/* ── 진행 위치를 DB 에 남긴다(2026-12-16 · 같은 날 반증 뒤 다시 설계) ───────────────────────
 * 예전에는 포탈이 뜰 때마다(자동 업그레이드로 잦다) 보관 기간 전체를 처음부터 다시 훑었다. 이제 '여기까지는 다 봤다' 를 fm_meta 에 적고 다음 기동은 거기서 잇는다.
 * 표지는 **보수적**이어야 한다(실제로 끝나지 않은 곳을 '끝' 이라 적으면 그 시간의 1시간 요약이 영영 생기지 않는다 — 다음 기동이 다시 찾지 않으니까).
 * 처음 구현은 '찾기가 끝나고 할 일을 다 비우면 지금 시간까지 끝' 으로 적었고, 반증이 그 규칙이 깨지는 순서 다섯 가지를 재현했다(시간 중간의 재시작 등).
 * 그래서 규칙을 하나로 줄였다:
 *
 *   **s60 = 이 프로세스가 찾기를 시작한 시간(bootHour)의 시작을 넘지 않는다.**
 *
 *   그 시간부터의 1분 요약은 기록기가 메모리에 할 일로 적는데(markDirty), 메모리는 재시작하면 사라진다 — 그러니 '이 프로세스가 본 뒤' 는 끝이라 말하지 않고
 *   다음 기동이 그 시간부터 다시 찾는다(다시 훑는 범위 = 지난 실행이 떠 있던 시간 · 보관 기간 전체가 아니다). 그 안에서 더 당기는 것은:
 *   찾는 중이면 찾기 커서 · 메모리에 남은 할 일의 가장 이른 시간 · 상한(DIRTY_MAX)으로 적지 못한 할 일의 가장 이른 시간(찾기가 버린 것도).
 *   표지보다 앞의 할 일이 생기면(늦게 온 표본 · 백필이 만든 요약) **그 자리에서** 되돌려 적는다(flushProgress — 30초 묶음을 기다리지 않는다).
 *   찾기는 **지금 시간도** 본다(끝난 시간만 보면 재시작 전에 쓴 지금 시간의 요약이 할 일에서 빠진다 — 그 대상이 그 시간에 다시 쓰이지 않으면 영영).
 *   조각의 끝은 조각을 시작할 때 굳힌다(대상을 하나씩 보는 도중에 시각이 시간 경계를 넘어도 먼저 본 대상과 나중 본 대상의 범위가 같다).
 *   · bf — 이 분까지의 원본에는 1분 요약이 있다(백필 커서 — 조각 하나를 전 대상에 대해 끝낸 뒤에만 나아간다).
 * 표지를 못 읽거나 · 못 쓰거나(fm_meta 를 만들 수 없는 읽기 전용 DB) · 값이 이상하면 처음부터(예전 동작) — 느릴 뿐 틀리지 않는다.
 */
const META_EVERY_MS = 30_000;
const TARGET_PAGE = 5_000;
const TARGET_PAGES_MAX = 20;   // 대상 10만 — 넘으면 다 보지 못한 것이므로 표지를 적지 않는다(끝이라 말하지 않는다)
const meta = { bfAt: 0, s60At: 0, s60Last: null, dropped: null, regress: false, ignoreSaved: false, bootHour: null, truncated: false, warned: false };
const numOr = (v) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : null; };

/** 표에 줄이 있는 대상 전부(쪽으로 나눠 읽는다). 못 읽으면 null. 상한(10만)에 닿으면 표지를 적지 않게 표시한다. */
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
  meta.truncated = true;
  if (!meta.warned) { meta.warned = true; console.warn(`[focusmon] 기록에 든 대상이 ${out.length}개를 넘어 요약 따라잡기가 그 뒤 대상을 보지 못합니다 — 진행 위치를 저장하지 않습니다(다음 기동에 다시 봅니다).`); }
  return out;
}

async function saveBf(force = false) {
  if (bf.cursor == null || meta.truncated) return;
  const now = Date.now();
  if (!force && now - meta.bfAt < META_EVERY_MS) return;
  meta.bfAt = now;
  await db.setMeta('bf', bf.cursor);
}
/** 메모리에 남은 할 일 · 적지 못한 할 일의 가장 이른 시간(분). 없으면 null. */
function pendingLow() {
  let m = meta.dropped;
  for (const x of dirty.values()) if (m == null || x.hour * 60 < m) m = x.hour * 60;
  return m;
}
/** 1시간 요약의 '여기까지 끝'(분) — 머리말의 규칙. 찾기를 아직 시작하지 않았으면 null(그때는 되돌리기만 한다). */
function s60Frontier() {
  if (seed.cursor == null || meta.bootHour == null) return null;
  let m = seed.done ? meta.bootHour : Math.min(seed.cursor, meta.bootHour);
  const low = pendingLow();
  if (low != null && low < m) m = low;
  return m;
}
async function saveS60(force = false) {
  if (meta.truncated) return;
  const t = Date.now();
  if (!force && !meta.regress && t - meta.s60At < META_EVERY_MS) return;
  meta.s60At = t; meta.regress = false;
  const m = s60Frontier();
  if (m == null) {
    // 찾기 전(기동 직후) — 무엇이 적혀 있는지 모른다. 남은 할 일보다 뒤를 가리키고 있으면 되돌리기만 한다(앞으로 당기지 않는다).
    const low = pendingLow();
    if (low != null) await db.lowerMeta('s60', low);
    return;
  }
  if (m === meta.s60Last) return;
  if (await db.setMeta('s60', m)) meta.s60Last = m;
}
/**
 * 종료 직전(동기)에 쓴 줄 — 그 1분 요약의 시간은 할 일로 적히지 못한 채 프로세스가 끝난다(메모리의 할 일은 사라진다). '여기까지 끝' 표지를 그 가장 이른 시간으로
 * 되돌려 적어 다음 기동이 그 시간부터 다시 찾게 한다. 메모리에 남아 있던 할 일의 가장 이른 시간도 함께(30초 묶음 저장이 아직 안 적었을 수 있다).
 */
export function noteExitRows(rows = []) {
  let m = pendingLow();
  for (const r of rows) if (r && r.kind === 's1' && Number.isFinite(r.minute)) { const h = Math.floor(r.minute / 60) * 60; if (m == null || h < m) m = h; }
  if (m == null) return false;
  return db.lowerMetaSync('s60', m);
}
/** 진행 위치를 지금 적는다(30초 묶음을 기다리지 않는다 — 시험 · 진단). 규칙은 같다(보수적). */
export async function saveProgressNow() { await saveBf(true); await saveS60(true); }
/** 할 일을 적은 직후 부른다(기록기 · 백필) — 표지보다 앞의 시간이 할 일이 됐으면 표지를 그 자리에서 되돌려 적는다(그 사이 재시작해도 그 시간을 다시 찾는다). */
export async function flushProgress() { if (meta.regress) await saveS60(true); }

/**
 * 기동 때 — 1시간 요약이 없는 시간을 할 일에(반증 F4: 예전에는 48시간만 봐서, 따라잡는 도중에 재시작하면 그 앞 시간이 영영 비었다).
 * 한 번에 SCAN_SLICE_MIN 분 범위를 **대상 하나씩**(색인 전용 질의 — 한 번의 SQL 이 대상 수와 무관하다) · 대상 사이에서 시간을 보고 멈춘다(다음 호출이 이어 간다).
 * 시작 위치는 지난 실행이 남긴 표지(없으면 가장 오래된 요약) · 끝은 **찾기를 시작한 시간의 끝**(지금 시간 포함 — 그 시간의 요약은 시간이 끝난 뒤 rollupTick 이 쓴다).
 */
export async function seedDirty(now = Date.now(), sliceMs = BACKFILL_SLICE_MS) {
  if (seed.done) return 0;
  if (seed.cursor == null) {
    const cur = Math.floor(now / 3_600_000) * 60;
    const o = await db.oldestSumMinute();
    // 요약이 하나도 없으면 찾을 것이 없다 — 끝(반증 재검토 N3: 요약이 없는 노드에서 타이머가 영구히 500ms 로 돌았다 · 새 요약은 기록기가 할 일로 적는다)
    meta.bootHour = cur;
    // 찾을 것이 없어도 '찾기를 시작한 시간' 은 굳힌다 — 이 뒤에 생기는 요약의 할 일은 메모리에만 있으므로 표지는 여기를 넘지 않아야 한다.
    if (o == null) { seed.cursor = cur; seed.done = true; await saveS60(true); return 0; }
    const saved = meta.ignoreSaved ? null : numOr(await db.getMeta('s60'));
    const first = Math.floor(o / 60) * 60;
    meta.s60Last = saved;
    seed.cursor = saved != null && saved > first && saved <= cur ? Math.floor(saved / 60) * 60 : first;
    await saveS60(true);   // 기동 직후에 적힌 할 일(늦게 온 표본)이 표지보다 앞이면 여기서 되돌린다
  }
  const end = meta.bootHour + 60;   // 찾기를 시작한 시간의 끝 — 그 뒤는 기록기가 할 일로 적는다
  const t0 = Date.now(); let n = 0;
  for (let first = true; ; first = false) {
    if (seed.cursor >= end) { seed.done = true; await saveS60(true); break; }
    if (!seed.targets) {
      const ts = await allTargets('fm_sum1');
      if (ts == null) return n;
      seed.targets = ts; seed.ti = 0; seed.to = Math.min(end, seed.cursor + SCAN_SLICE_MIN);   // 조각의 끝을 굳힌다
    }
    let stop = false;
    while (seed.ti < seed.targets.length) {
      const target = seed.targets[seed.ti];
      const hours = await db.hoursWithoutSum60For(target, seed.cursor, seed.to);
      if (hours == null) return n;
      for (const hour of hours) {
        const k = `${target}|${hour}`;
        if (dirty.has(k)) continue;
        // 상한 — 적지 못한 시간을 기억해 표지가 그 시간을 넘지 않게 한다(조용히 버리면 커서가 끝까지 가서 '끝' 으로 적힌다)
        if (dirty.size >= DIRTY_MAX) { if (meta.dropped == null || hour * 60 < meta.dropped) meta.dropped = hour * 60; continue; }
        dirty.set(k, { target, hour }); n += 1;
      }
      seed.ti += 1;
      if (Date.now() - t0 >= sliceMs) { stop = true; break; } // 적어도 한 대상은 했다
    }
    if (seed.ti >= seed.targets.length) { seed.cursor = seed.to; seed.targets = null; seed.ti = 0; await saveS60(); }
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
    const o = await db.oldestMinute();
    if (o == null) { bf.done = true; return 0; }
    const saved = meta.ignoreSaved ? null : numOr(await db.getMeta('bf'));
    bf.cursor = saved != null && saved > o - 1 && saved < before ? Math.floor(saved) : o - 1;
  }
  let n = 0;
  for (let first = true; ; first = false) {
    // 조각 도중에는 끝 판정을 하지 않는다(굳혀 둔 조각을 끝까지 본 뒤에)
    if (!bf.targets) {
      if (bf.cursor >= before - 1) { bf.done = true; await saveBf(true); break; }
      const ts = await allTargets('fm_metric');
      if (ts == null) return n;
      bf.targets = ts; bf.ti = 0; bf.sliceEnd = Math.min(before, bf.cursor + 1 + SCAN_SLICE_MIN);   // 조각의 끝을 굳힌다
    }
    let stop = false; let wrote = false;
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
        wrote = true;
        n += out.length; bf.processed += out.length;
      }
      // 꽉 찬 묶음이면 같은 대상에 더 있을 수 있다 — 다시 묻는다(방금 쓴 분은 NOT EXISTS 가 거른다)
      if (mins.length < BACKFILL_BATCH) bf.ti += 1;
      if (Date.now() - t0 >= sliceMs) { stop = true; break; } // 적어도 한 걸음은 했다
    }
    // 방금 만든 1분 요약의 시간이 '여기까지 끝' 표지보다 앞이면 그 자리에서 되돌린다(1시간 요약을 쓰기 전에 재시작해도 다시 찾게)
    if (wrote) await flushProgress();
    if (bf.ti >= bf.targets.length) { bf.cursor = bf.sliceEnd - 1; bf.targets = null; bf.ti = 0; await saveBf(); }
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
        if (!seed.done) { await seedDirty(); busy = true; }
        if (!bf.done) { await backfillSlice(); busy = true; }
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
function pendingDone(now = Date.now()) { const cur = Math.floor(now / 3_600_000); let n = 0; for (const x of dirty.values()) if (x.hour < cur) n += 1; return n; }
export function backfillState() { return { building: !bf.done || pendingDone() > 30, processed: bf.processed, empty: bf.empty, errors: bf.errors, cursorMinute: bf.cursor ?? null, seedCursorMinute: seed.cursor ?? null, seedDone: seed.done, hoursPending: dirty.size }; }
/** 시험용 — 메모리 상태를 비운다. DB 에 남긴 진행 표지는 기본으로 **무시**한다(처음부터 찾는다 — 예전 시험들의 전제). 표지를 따르게 하려면 keepProgress. */
export function _resetForTest({ keepProgress = false } = {}) { dirty.clear(); Object.assign(bf, { started: false, done: false, cursor: null, targets: null, ti: 0, sliceEnd: null, processed: 0, empty: 0, errors: 0, lastAt: 0 }); Object.assign(seed, { cursor: null, done: false, found: 0, targets: null, ti: 0, to: null }); Object.assign(meta, { bfAt: 0, s60At: 0, s60Last: null, dropped: null, regress: false, ignoreSaved: !keepProgress, bootHour: null, truncated: false, warned: false }); clearTimeout(bf.timer); bf.timer = null; }

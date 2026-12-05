/**
 * snaphist/poller.js — VM 별 스냅샷 이력 기록 폴러(v3.26.0 · 설계 docs/design/snapshots §5 · §8 ⑧ 기본값 ‘하루 1번(새벽)’).
 *
 * 60초 틱:
 *   · 로컬 시각이 기록 시각(SNAPHIST_HOUR, 기본 3시) 이후이고 오늘 아직 'ok' 로 기록하지 않은 vCenter 가 있으면, 그 vCenter 들만 기록한다.
 *     그날 못 읽은 vCenter(점검중 · 수집 실패 · 낡음 · 첫 수집 중)는 그 사유만 남기고(빠진 날), **읽을 수 있게 되면 같은 날 안에 다시 시도**한다.
 *     포탈이 3시에 꺼져 있었으면 켜진 뒤 첫 틱에 채운다(누락보다 늦게 채우는 편이 낫다 — vmtrack 과 같은 판단).
 *   · 다시 시도는 10분에 한 번만(못 읽은 vCenter 가 남아 있는 동안 매분 트랜잭션을 열지 않는다).
 *   · 재진입 가드 · 정리(prune)는 12시간마다 · **기동 첫 틱에는 정리하지 않는다**(v2.453 규약).
 * vCenter 왕복 없음 — 이미 받은 인벤토리(store.get())만 읽는다.
 */
import { store } from '../store.js';
import { loadVmHygieneSettings } from '../vmhygiene/settings.js';
import { unreadVcenterReasons } from '../metrics/unreadVcenters.js';
import { snapshotFrozenByStop } from '../metrics/sampler.js'; // 164회차: 긴급중단으로 얼어 있는 스냅샷 판정(샘플러와 같은 것)
import { dayRecord, dayKeyOf, isDemoVcenterRecord } from './record.js';
import { commitDay, okVcentersOfDay, demoVcentersOfDay, pruneSnapHist, getSnapHistDb, retentionDays } from './db.js';
import { envPositive } from '../util/envNumber.js';
import { isMockMode } from '../mock/demo/flags.js';

const TICK_MS = 60_000;
export const RETRY_MS = 10 * 60_000;
const PRUNE_EVERY_MS = 12 * 3_600_000;
export function recordHour() {
  // 0시는 '0' 이 양수가 아니라 envPositive 로 읽지 못한다 — 1~23 만 받고, 자정 기록은 24 로 적는다(24 → 0)
  const n = envPositive(process.env.SNAPHIST_HOUR, 3, { max: 24 });
  return n === 24 ? 0 : n;
}

let running = false;
let lastTry = { day: null, at: 0 };
let lastResult = null;
let lastPruneAt = Date.now();   // 기동 첫 틱에 정리하지 않는다
// 138회차: 마지막 틱(기록하지 않은 틱 포함) — 포탈 상태(health/services.js pollerCheck)는 lastRun · intervalMs 로 ‘폴러가 도는가’ 를 본다.
//   예전에는 lastResult(하루 1번 기록) 하나라 기록 30분 뒤부터 다음 기록까지 ‘주기의 2배를 넘겼습니다’(거짓 주의)였다.
let lastTick = null;   // { at, ok, reason }

export function snapHistPollerStatus() {
  // DB 사용 불가 · 예외(이 틱) 또는 **마지막 기록 시도(lastResult)의 실패** — 틱은 돌아도 정상이 아니다.
  // 143회차(재현): 틱만 보면 실패한 기록 뒤 다시 시도를 기다리는 틱(10분 중 9분 · 'waiting')이 ok 로 덮어 디스크 가득처럼 매번 실패해도 대부분 ‘정상’ 이었다.
  //   lastResult 는 다음 기록 시도가 성공해야 바뀐다.
  const why = lastTick && !lastTick.ok ? String(lastTick.reason || '기록 실패') : lastResult && lastResult.ok === false ? `기록 실패: ${String(lastResult.reason || '')}` : null;
  return { running, lastRun: lastTick ? { at: lastTick.at } : null, intervalMs: TICK_MS, ...(why ? { warn: true, warnText: why.slice(0, 200) } : {}),
    lastResult, recordHour: recordHour(), retentionDays: retentionDays(), ...(lastTick?.emergencyStop ? { emergencyStop: true } : {}) };   // 164회차: 긴급중단으로 기록 보류(의도한 정지)
}

/** 기록이 필요한 vCenter — 등록된 것 중 오늘 'ok' 가 아닌 것. 순수(시험용). */
export function pendingVcenters(snap, okSet) {
  return (snap?.vcenters || []).filter((vc) => vc && vc.id != null && !okSet.has(String(vc.id))).map((vc) => String(vc.id));
}

/** 그 중 지금 읽을 수 있는 것(못 읽음 · 첫 수집 중 · 비활성 제외). 순수(시험용). */
export function readableNow(snap, ids) {
  const unread = unreadVcenterReasons(snap);
  const byId = new Map((snap?.vcenters || []).filter(Boolean).map((vc) => [String(vc.id), vc]));
  return ids.filter((id) => !unread.has(id) && byId.get(id)?.status !== 'pending' && byId.get(id)?.status !== 'disabled');
}

/** 한 번 실행(폴러 · 시험 공용). force 면 기록 시각 · 다시 시도 간격을 보지 않는다. 틱 시각 · 성패를 lastTick 에 남긴다(겹친 호출은 남기지 않는다). */
export async function runSnapHistOnce(opts = {}) {
  let r = null;
  try { r = await runInner(opts); return r; } finally {
    if (!r?.skipped) lastTick = { at: opts.now ?? Date.now(), ok: !!r && r.ok !== false, reason: r ? r.reason || null : '예외', ...(r?.idle === 'emergency-stop' ? { emergencyStop: true } : {}) };
  }
}
async function runInner({ now = Date.now(), force = false, trigger = 'tick' } = {}) {
  if (running) return { ok: false, skipped: true, reason: '이미 기록 중입니다.' };
  running = true;
  try {
    const db = await getSnapHistDb();
    if (!db) return { ok: false, reason: 'snap-history DB 사용 불가' };
    // v3.76.0 데모(mock — 코드 표지 v3.75.0 · 이 판에서 처음 생겼다): 기록이 하나도 없으면 첫 기록 전에 과거분을 같은 함수로 채운다(mock/demo/snaphist.js — 기록 시각 · 시작 표지 앞).
    // 모든 vCenter 를 지금 읽을 수 있을 때만(첫 수집 중이면 과거 100일이 전부 '빠진 날' 로 남는다 — 다음 틱에 다시).
    const snap0 = store.get();
    const allIds = (snap0?.vcenters || []).filter((vc) => vc && vc.id != null).map((vc) => String(vc.id));
    if (isMockMode() && allIds.length && readableNow(snap0, allIds).length === allIds.length) {
      try {
        const m = await import('../mock/demo/snaphist.js');
        let hygiene = null; try { hygiene = loadVmHygieneSettings(); } catch { hygiene = null; }
        await m.backfillSnapHistDemo({ getDb: getSnapHistDb, commitDay, dayRecord, recordHour, hygiene, snap: snap0 }, { now });
      } catch (e) { console.warn(`[snaphist] 데모 과거분 실패: ${String(e?.message || e).slice(0, 160)}`); }
    }
    if (!force && new Date(now).getHours() < recordHour()) return { ok: true, idle: 'before-hour' };
    const snap = store.get();
    if (!snap?.vcenters?.length) return { ok: true, idle: 'no-inventory' };
    // v3.76.0(재반증 6차 X4): 데이터 소스를 mock 에서 바꾼 뒤 첫 수집 전까지 스토어에 남은 **목 인벤토리**는 오늘 기록으로 남기지 않는다 — 표지가 붙어도
    //   정리(처음 몇 번)가 끝난 뒤면 다음 기동까지 남고, 그 사이 예제 id 를 쓰는 실제 vCenter 의 그날 기록이 하루 한 번 규칙으로 건너뛰어진다(첫 수집 뒤 다시 시도).
    if (snap.source === 'mock' && !isMockMode()) return { ok: true, idle: 'mock-inventory' };
    // 164회차(결정 6): 긴급중단 중 · 푼 뒤 다음 병합 전에는 스냅샷이 얼어 있다 — 그 값을 오늘 기록으로 남기지 않는다(오늘 'ok' 가 아니니 풀리고 병합되면 같은 날 다시 시도)
    if (snapshotFrozenByStop(snap)) return { ok: true, idle: 'emergency-stop' };
    const day = dayKeyOf(now);
    const okSet = await okVcentersOfDay(day);
    if (!okSet) return { ok: false, reason: 'snap-history DB 사용 불가' };
    // 재반증 7차 Y3: 데모가 쓴 날(표지)은 지금 실제 값을 읽는 vCenter 에게는 '끝난 날' 이 아니다 — 같은 날 실제 값으로 다시 쓴다(commitDay 가 덮는다)
    const demoSet = await demoVcentersOfDay(day);
    if (demoSet?.size) for (const vc of snap.vcenters) if (vc && demoSet.has(String(vc.id)) && !isDemoVcenterRecord(snap, vc)) okSet.delete(String(vc.id));
    const todo = pendingVcenters(snap, okSet);
    if (!todo.length) return { ok: true, idle: 'done' };
    const firstToday = lastTry.day !== day;
    const readable = readableNow(snap, todo);
    // 오늘 첫 시도는 전부(못 읽은 것은 사유만 남긴다) · 그 뒤는 읽을 수 있게 된 것만, 10분에 한 번
    if (!force && !firstToday && (!readable.length || now - lastTry.at < RETRY_MS)) return { ok: true, idle: 'waiting' };
    lastTry = { day, at: now };
    let hygiene = null;
    try { hygiene = loadVmHygieneSettings(); } catch { hygiene = null; }
    const only = new Set(firstToday || force ? todo : readable);
    const rec = dayRecord(snap, { now, hygiene, only });
    const r = await commitDay(rec);
    lastResult = { at: now, day, trigger, ...r };
    if (!r.ok) console.warn(`[snaphist] 기록 실패: ${String(r.reason || '').slice(0, 200)}`);
    return r;
  } finally {
    running = false;
  }
}

export function startSnapHistPoller() {
  setInterval(async () => {
    try {
      await runSnapHistOnce();
      if (Date.now() - lastPruneAt > PRUNE_EVERY_MS) { lastPruneAt = Date.now(); pruneSnapHist().catch(() => {}); }
    } catch (e) {
      console.error('[snaphist] 기록 실패:', e?.message || e);
    }
  }, TICK_MS).unref?.();
}

/**
 * mock/demo/snaphist.js — 데모(DATA_SOURCE=mock) VM 별 스냅샷 이력 과거분(v3.76.0 — 이 판에서 처음 생겼다 · 재반증 7차 D3 정정: 예전 머리말은 'v3.75.0' 이었다).
 *
 * 그전에는 데모 설치본의 스냅샷 화면이 '7일 전 기록이 없습니다(기록 시작 전) — 7일이 쌓이면 보입니다' 로 추이 · 7/30/90일 변화 · 정리된 스냅샷이 비어 있었다
 * (이력 DB 는 하루 한 번 쌓이고, 기록 시작 전의 과거는 채우지 않는다 — 실환경의 정직한 규칙이다).
 * 데모에서만, **이력 DB 에 기록이 하나도 없을 때** 지난 DAYS 일을 하루씩 기록한다 — 실제 기록과 **같은 함수**(record.dayRecord → db.commitDay)로,
 * 하루치 입력만 '그날의 인벤토리' 로 바꿔 넣는다:
 *   · 지금 있는 스냅샷은 생성 시각(줄기 ts) 이후의 날에만 있다(크기는 그 비율만큼).
 *   · VM 일부에는 과거에 있다가 지워진 스냅샷(합성)을 둔다 — '정리된 스냅샷' 목록 · 개수 추이의 오르내림이 보이게.
 *   · 개수를 못 읽은 VM 은 그날도 못 읽음(지어내지 않는다) · 크기를 못 읽은 VM 은 그날도 못 읽음.
 * 첫 기록 뒤에는 하지 않는다(열린 · 닫힌 항목의 순서가 어긋난다). 날마다 트랜잭션 하나 + 양보.
 */
import { isMockMode, demoHash } from './flags.js';
import { numOrNull } from '../../util/numOrNull.js';
import { yieldTurn } from '../../util/timeSlice.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
export const SNAPHIST_DEMO_DAYS = 100;   // 화면의 가장 긴 기본 창(90일)보다 조금 길게
const GONE_NAMES = ['pre-patch-monthly', 'before-upgrade', 'app-deploy-rollback', 'DB 백업 전', 'vendor-support-case', 'kernel-update'];
const r1 = (v) => Math.round(v * 10) / 10;
const yieldNow = () => yieldTurn();

/** VM 하나의 '지워진 스냅샷'(합성) — 없으면 null. 시작 · 끝(끝 < 어제) · 크기(GB) · 줄기 노드. 결정적. */
export function goneSnapOf(vmId, now) {
  const h = demoHash(`snapgone|${vmId}`);
  if (h % 12 !== 5) return null;
  const s = now - (8 + (h >>> 4) % 90) * DAY - ((h >>> 12) % 20) * HOUR;
  const e = s + (1 + (h >>> 8) % 24) * DAY;
  if (e >= now - 2 * DAY) return null;   // 오늘 · 어제까지 남아 있으면 '지금 있는 스냅샷' 과 섞인다 — 지워진 것만
  const name = GONE_NAMES[(h >>> 3) % GONE_NAMES.length];
  return { s, e, gb: 2 + (h >>> 5) % 40, node: { d: 0, name, desc: '데모(합성) — 지금은 지워진 스냅샷', ts: s, state: (h >>> 7) % 4 === 0 ? 'poweredOn' : 'poweredOff', quiesced: false, current: true } };
}

/**
 * 시각 t 의 VM(스냅샷 칸만 그날 모습으로). 지금 줄기의 생성 시각 이후만 · 합성 지워진 스냅샷은 그 기간에만. 순수.
 */
export function vmAt(v, t, now) {
  const cnt0 = numOrNull(v?.snapshotCount);
  if (cnt0 == null) return v;   // 못 읽음은 그날도 못 읽음
  const tree = Array.isArray(v.snapshotTree) ? v.snapshotTree : [];
  const extra = goneSnapOf(v.id, now);
  const extraOn = !!extra && extra.s <= t && t < extra.e;
  if (!tree.length && !extraOn) return v;   // 줄기 없이 개수만 있는 VM · 스냅샷 없는 VM 은 그대로(생성 시각을 모른다 — 지어내지 않는다)
  const keep = tree.filter((n) => Number(n?.ts) > 0 && n.ts <= t);
  const nodes = extraOn ? [...keep, extra.node] : keep;
  if (!nodes.length) return { ...v, snapshotCount: 0, snapshotSizeGB: 0, snapshotTree: [], snapshotOldestTs: null, snapshotNewestTs: null, snapshotNames: [] };
  const curGb = numOrNull(v.snapshotSizeGB);
  // 지금 크기를 못 읽은(개수 > 0 인데 0 · null) VM 은 그날도 못 읽음 — 지운 스냅샷만 있는 날은 그 크기
  const baseGb = keep.length && tree.length ? (curGb != null && curGb > 0 ? r1(curGb * (keep.length / tree.length) * (0.7 + 0.3 * Math.min(1, (t - Math.min(...keep.map((n) => n.ts))) / (90 * DAY)))) : null) : 0;
  const gb = baseGb == null ? (keep.length ? curGb : null) : r1(baseGb + (extraOn ? extra.gb : 0));
  const tsList = nodes.map((n) => n.ts).filter((x) => x > 0);
  return { ...v, snapshotCount: nodes.length, snapshotSizeGB: gb, snapshotTree: nodes, snapshotOldestTs: tsList.length ? Math.min(...tsList) : null,
    snapshotNewestTs: tsList.length ? Math.max(...tsList) : null, snapshotNames: nodes.map((n) => n.name) };
}

/** 그날의 인벤토리(스냅샷 칸만 바꾼 얕은 사본). */
export function snapAt(snap, t, now) {
  return { ...snap, vms: (snap?.vms || []).map((v) => vmAt(v, t, now)) };
}

let _state = null;   // null | 'running' | 'done'
/**
 * 과거 DAYS 일 기록(데모 · 기록이 하나도 없을 때만 · 한 번). 폴러(runInner)가 오늘 기록 전에 부른다.
 * @param deps { getDb, commitDay, dayRecord, dayKeyOf, recordHour, hygiene, snap }
 */
export async function backfillSnapHistDemo(deps, { now = Date.now(), days = SNAPHIST_DEMO_DAYS } = {}) {
  if (!isMockMode()) return { skipped: 'not-mock' };
  if (_state) return { skipped: _state };
  const x = await deps.getDb();
  if (!x) return { skipped: 'no-db' };
  if (x.st.metaGet.get('started')) { _state = 'done'; return { skipped: 'started' }; }
  const snap = deps.snap;
  if (!snap?.vcenters?.length || !snap?.vms?.length) return { skipped: 'no-inventory' };
  _state = 'running';
  let ok = 0; let fail = 0;
  try {
    // 실제 기록(snaphist/poller · history dayKeyAgo)과 같은 달력 — 프로세스 시각의 k일 전 기록 시각(서머타임에도 날짜가 하루씩 · 날짜 생성자로 — setHours 자정 자르기 금지 스윕)
    const base = new Date(now);
    for (let k = days; k >= 1; k--) {
      const t = new Date(base.getFullYear(), base.getMonth(), base.getDate() - k, deps.recordHour(), 7).getTime();
      const rec = deps.dayRecord(snapAt(snap, t, now), { now: t, hygiene: deps.hygiene });
      const r = await deps.commitDay({ ...rec, demo: true });   // v3.76.0: 데모 표지(db.commitDay) — live 로 바꾸면 정리가 이것만 걷는다
      if (r?.ok) ok += 1; else fail += 1;
      await yieldNow();
    }
  } finally { _state = 'done'; }
  console.log(`[mock] 스냅샷 이력 데모 과거분: ${ok}일 기록${fail ? ` · 실패 ${fail}일` : ''}(실제 기록과 같은 함수 · 그날 모습의 인벤토리)`);
  return { ok, fail };
}
/** 시험 전용. */
export function _resetSnapHistDemoForTest() { _state = null; }

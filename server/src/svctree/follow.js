/**
 * svctree/follow.js — 수집마다 서비스 트리의 기록이 vCenter 의 폴더를 따라가게 한다(store.js followVcenter). 주 저장소(src/store.js)가 스냅샷을 새로 게시할 때마다 부른다.
 *   화면을 열 때만 따라가면, 아무도 보지 않는 사이 이름이 바뀐 뒤 없어진 폴더의 장비가 가장 가까운 위 폴더가 아니라 맨 위로 떨어진다(적어 둔 길이 옛 이름이다).
 *   고친 기록이 있는 vCenter 만 폴더를 훑는다 — vCenter 마다 양보하고, 폴더 목록이 지난번 그 객체 그대로이고 저장소도 그대로면 건너뛴다.
 */
import { baseOf } from './build.js';
import { followVcenter, peekStore, storeRev } from './store.js';
import { nextLoopTurn } from '../util/timeSlice.js';

const last = new Map();   // vCenter id → { list, guid, rev }
let running = null; let queued = null; let warned = 0;

async function once(snap) {
  for (const v of snap?.vcenters || []) {
    const id = typeof v?.id === 'string' ? v.id : ''; const vf = v?.vmFolders; if (!id || !vf) continue;
    const was = last.get(id); const guid = v.instanceUuid || ''; if (was && was.list === vf && was.guid === guid && was.rev === storeRev()) continue;
    const mine = !!peekStore().vcs[id]; followVcenter(id, mine ? baseOf(v) : { mode: 'list', guid }); last.set(id, { list: vf, guid, rev: storeRev() });
    if (mine) await nextLoopTurn();
  }
  const live = new Set((snap?.vcenters || []).map((v) => v?.id)); for (const id of last.keys()) if (!live.has(id)) last.delete(id);
}
/** 겹쳐 부르면 마지막 것만 이어서 한 번 더 돈다. 실패는 수집을 막지 않는다(1시간에 한 줄). */
export function followSnapshot(snap) {
  if (running) { queued = snap; return running; }
  running = (async () => {
    for (let s = snap; s; s = queued) {
      queued = null;
      try { await once(s); } catch (e) { if (Date.now() - warned > 3_600_000) { warned = Date.now(); console.warn(`[svctree] vCenter 폴더를 따라가지 못했습니다 — ${String(e?.message || e).slice(0, 200)}`); } }
    }
  })().finally(() => { running = null; });
  return running;
}
export function _resetFollowForTest() { last.clear(); queued = null; warned = 0; }

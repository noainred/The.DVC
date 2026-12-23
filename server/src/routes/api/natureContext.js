/**
 * routes/api/natureContext.js — 성격 지정이 **판정에 붙지 않은** 까닭(natureView.naturePresenceOf)의 재료 한 벌: 스냅샷 색인 + 정리 범위.
 *   지정 목록(guestOsNature.js)과 Summary(inventory.js)가 함께 쓴다 — 라우트마다 만들면 한쪽만 고쳐져 '다시 확인' 수와 목록이 어긋난다(디버깅 1 · 2회차에 두 번).
 */
import { store } from '../../store.js';
import { pruneScopeOf, registryVcIds } from '../../inventory/osStore.js';
import { samplingUnreadReasons } from '../../metrics/sampler.js';
import { restCollected } from '../../inventory/vcSource.js';
import { natureVmIndex } from '../../inventory/natureView.js';

/** @returns {{ idx: ReturnType<typeof natureVmIndex>, scope: {complete:Set<string>, known:Set<string>, registryKnown:boolean}|null }} */
export function natureContextOf(snap) {
  // 첫 병합 전(기동 직후 빈 스냅샷)에는 '다 읽은 vCenter' 를 모른다 — 정리 범위 없이(모두 '확인 못 함' · 디버깅 2회차: 1초 동안 모든 지정이 'vCenter 가 등록에서 빠짐')
  let scope = null;
  if (!store.beforeFirstCollection()) { try { scope = pruneScopeOf(snap, { registryIds: registryVcIds(), unread: samplingUnreadReasons(snap) }); } catch { scope = null; } }
  return { idx: natureVmIndex(snap, restCollected), scope };
}

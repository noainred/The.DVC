/**
 * routes/api/natureContext.js — 성격 지정이 **판정에 붙지 않은** 까닭(natureView.naturePresenceOf)의 재료 한 벌: 스냅샷 색인 + 정리 범위.
 *   지정 목록 · 저장(guestOsNature.js) · Summary(inventory.js) · VM 목록(toolsInfo.js)이 함께 쓴다 — 라우트마다 만들면 한쪽만 고쳐져 '다시 확인' 수와 목록이 어긋난다(디버깅 1 · 2회차에 두 번).
 */
import { store } from '../../store.js';
import { pruneScopeOf, registryVcIds } from '../../inventory/osStore.js';
import { samplingUnreadReasons } from '../../metrics/sampler.js';
import { restCollected } from '../../inventory/vcSource.js';
import { natureVmIndex, natureVcUnread } from '../../inventory/natureView.js';
import { osLatestByKey } from '../../inventory/osRecorder.js';

/** @returns {{complete:Set<string>, known:Set<string>, registryKnown:boolean}|null} 정리 범위 — 첫 수집 전이면 null(모두 '모름') */
function natureScopeOf(snap) {
  // 첫 병합 전(기동 직후 빈 스냅샷)에는 '다 읽은 vCenter' 를 모른다 — 정리 범위 없이(모두 '확인 못 함' · 디버깅 2회차: 1초 동안 모든 지정이 'vCenter 가 등록에서 빠짐')
  if (store.beforeFirstCollection()) return null;
  try { return pruneScopeOf(snap, { registryIds: registryVcIds(), unread: samplingUnreadReasons(snap) }); } catch { return null; }
}

/** @returns {{ idx: ReturnType<typeof natureVmIndex>, scope: ReturnType<typeof natureScopeOf> }} */
export function natureContextOf(snap) { return { idx: natureVmIndex(snap, restCollected, rowIdOf), scope: natureScopeOf(snap) }; }
/** 기록기가 그 고유 ID 로 마지막에 적은 VM id — 저장소를 못 읽으면 모른다(null). */
const rowIdOf = (vc, uuid) => { try { return osLatestByKey(vc, uuid)?.vm_id ?? null; } catch { return null; } };

/**
 * 다 읽지 못했고 **실린 VM 도 하나 없는** vCenter 의 id — VM 목록 화면이 그 vCenter 의 고른 줄을 '없어졌다' 고 빼지 않게(디버깅 4회차).
 *   못 읽는 동안에도 마지막으로 읽은 VM 이 실려 있으면(접속 실패 · 점검 중의 직전 목록) 넣지 않는다 — 그 목록에 없는 줄은 고른 조건에 맞지 않게 된 것이다(붙들면 옛 판으로 저장이 되풀이해 막힌다).
 *   데모로 채운 vCenter 의 VM 은 실제 인벤토리가 아니고 목록에도 나오지 않는다 — 없는 것으로 친다.
 * @param {object} snap
 * @param {object[]} vcenters  스냅샷의 vCenter(범위로 거른 것)
 * @param {object[]} vms       그 범위의 VM(요청 필터 전)
 */
export function unreadVcIdsOf(snap, vcenters, vms) {
  const scope = natureScopeOf(snap); const list = (vcenters || []).filter((v) => v && v.id != null);
  const mock = new Set(list.filter((v) => v.mock === true).map((v) => String(v.id)));
  const listed = new Set((vms || []).map((v) => String(v?.vcenterId)));
  return list.map((v) => String(v.id)).filter((id) => natureVcUnread(id, { mock, scope }) && (mock.has(id) || !listed.has(id)));
}

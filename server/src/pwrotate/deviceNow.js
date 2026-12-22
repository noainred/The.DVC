/**
 * pwrotate/deviceNow.js — 등록된 iDRAC 이 **지금 어느 장비인가**(서비스 태그)를 비밀번호를 보낼 쪽이 읽은 것으로 답한다(랙 75회차 R75S-2).
 *
 * `idrac/deviceTag.js` 는 이 포탈이 스스로 읽은 인벤토리 → 등록부 순이다. 엣지가 맡은 법인의 iDRAC 은 이 포탈이 읽지 않으므로 늘 등록부의 옛 태그였다 — 엣지가 새 태그를 올려 포탈이 갖고 있는데도
 *   같은 주소에 새로 들어온 장비를 앞 장비로 보고 앞 장비의 지금 비밀번호를 보냈다(재현).
 *  · 엣지가 맡은 서버는 **그 엣지가 올린 목록**에서 같은 접속처(스킴 · 주소 · 포트)의 태그를 먼저 본다. 엣지의 목록도 장비가 답한 것(인벤토리)이 등록 때의 값보다 먼저다.
 *  · 엣지의 목록이 오는 길은 둘이다 — 중앙이 당겨 온 것(`collector/remoteInventory.js`)과 엣지가 밀어 올린 것(`central/fleet.js` — 베어메탈만). 당겨 올 수 없는 엣지는 밀어 올린 것뿐이라 둘 다 본다
 *    (76회차 R76S-3). 둘이 다르면 **나중에 받은 것**이 지금 것이다.
 *  · 다른 엣지의 같은 사설 주소는 보지 않는다. 그 엣지가 아직 올리지 않았거나 그 주소를 모르면 예전 순서로 답한다(당겨 온 목록은 메모리뿐이라 포탈을 다시 켠 직후에는 없다).
 */
import { findCollectorByName } from '../collector/registry.js';
import { collectorServersAt, collectorServersShared } from '../collector/remoteInventory.js';
import { edgeFleetShared } from '../central/fleet.js';
import { deviceTagOf } from '../bmusage/commonTag.js';
import { idracTagNow } from '../idrac/deviceTag.js';
import { idracEndpointMoves } from '../idrac/hostForm.js';
import { hostKey } from './endpoint.js';

const byHost = new WeakMap();   // 엣지가 올린 목록(받을 때마다 통째로 새 배열) → Map(주소 → 항목들)
/** 그 항목의 접속처 — 밀어 올린 항목의 관리 주소에는 스킴이 없다(`mgmtHostOf`). 비밀번호는 https 로만 나가므로 https 로 견준다. */
const hostOf = (x) => (x.type === 'ome' ? '' : x.host || (x.mgmtHost ? `https://${x.mgmtHost}` : ''));
function indexOf(list) {
  let m = byHost.get(list);
  if (!m) { m = new Map(); for (const x of list) { const k = hostKey(hostOf(x)); if (k) { const l = m.get(k); if (l) l.push(x); else m.set(k, [x]); } } byHost.set(list, m); }
  return m;
}
/** 그 목록에서 같은 접속처의 태그 — 없거나 갈리면 ''. */
function tagIn(list, host) {
  const tags = new Set((list && indexOf(list).get(hostKey(host)) || []).filter((x) => !idracEndpointMoves(hostOf(x), host)).map((x) => deviceTagOf(x.inv?.system?.serviceTag) || deviceTagOf(x.serviceTag)).filter(Boolean));
  return tags.size === 1 ? [...tags][0] : '';
}
/**
 * 답하는 함수를 만든다 — 엣지 이름 → 수집 서버는 한 번만 찾는다(등록부는 부를 때마다 파일을 읽는다).
 * @returns {(entry:object, exec:string, known?:(entry:object)=>string) => string} 소문자 태그('' = 모름) · known = 엣지가 올린 것이 없을 때 이 포탈이 아는 태그(보관해 둔 항목은 등록부에 없다)
 */
export function deviceReader() {
  const ids = new Map();
  return (entry, exec, known = idracTagNow) => {
    const agent = String(exec || '').startsWith('edge:') ? exec.slice(5) : '';
    if (agent) {
      if (!ids.has(agent)) ids.set(agent, findCollectorByName(agent)?.id || agent);
      const id = ids.get(agent); const push = edgeFleetShared(agent);
      const pulled = tagIn(collectorServersShared(id), entry?.host); const pushed = tagIn(push?.list, entry?.host);
      if (pulled || pushed) return pulled && pushed && pulled !== pushed ? (push.at > collectorServersAt(id) ? pushed : pulled) : pulled || pushed;
    }
    return known(entry);
  };
}

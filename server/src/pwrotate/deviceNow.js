/**
 * pwrotate/deviceNow.js — 등록된 iDRAC 이 **지금 어느 장비인가**(서비스 태그)를 비밀번호를 보낼 쪽이 읽은 것으로 답한다(랙 75회차 R75S-2).
 *
 * `idrac/deviceTag.js` 는 이 포탈이 스스로 읽은 인벤토리 → 등록부 순이다. 엣지가 맡은 법인의 iDRAC 은 이 포탈이 읽지 않으므로 늘 등록부의 옛 태그였다 — 엣지가 새 태그를 올려 포탈이 갖고 있는데도
 *   같은 주소에 새로 들어온 장비를 앞 장비로 보고 앞 장비의 지금 비밀번호를 보냈다(재현).
 *  · 엣지가 맡은 서버는 **그 엣지가 올린 목록**에서 같은 접속처(스킴 · 주소 · 포트)의 태그를 먼저 본다. 엣지의 목록도 장비가 답한 것(인벤토리)이 등록 때의 값보다 먼저다.
 *  · 다른 엣지의 같은 사설 주소는 보지 않는다. 그 엣지가 아직 올리지 않았거나 그 주소를 모르면 예전 순서로 답한다(목록은 메모리뿐이라 포탈을 다시 켠 직후에는 없다).
 */
import { findCollectorByName } from '../collector/registry.js';
import { collectorServersShared } from '../collector/remoteInventory.js';
import { deviceTagOf } from '../bmusage/commonTag.js';
import { idracTagNow } from '../idrac/deviceTag.js';
import { idracEndpointMoves } from '../idrac/hostForm.js';
import { hostKey } from './endpoint.js';

const byHost = new WeakMap();   // 엣지가 올린 목록(당길 때마다 통째로 새 배열) → Map(주소 → 항목들)
function indexOf(list) {
  let m = byHost.get(list);
  if (!m) { m = new Map(); for (const x of list) { const k = x.type === 'ome' ? '' : hostKey(x.host); if (k) { const l = m.get(k); if (l) l.push(x); else m.set(k, [x]); } } byHost.set(list, m); }
  return m;
}
/** 답하는 함수를 만든다 — 엣지 이름 → 수집 서버는 한 번만 찾는다(등록부는 부를 때마다 파일을 읽는다). @returns {(entry:object, exec:string) => string} 소문자 태그('' = 모름) */
export function deviceReader() {
  const ids = new Map();
  return (entry, exec) => {
    const agent = String(exec || '').startsWith('edge:') ? exec.slice(5) : '';
    if (agent) {
      if (!ids.has(agent)) ids.set(agent, findCollectorByName(agent)?.id || agent);
      const list = collectorServersShared(ids.get(agent));
      const tags = new Set((list && indexOf(list).get(hostKey(entry?.host)) || []).filter((x) => !idracEndpointMoves(x.host, entry.host)).map((x) => deviceTagOf(x.inv?.system?.serviceTag) || deviceTagOf(x.serviceTag)).filter(Boolean));
      if (tags.size === 1) return [...tags][0];
    }
    return idracTagNow(entry);
  };
}

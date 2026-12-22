/**
 * idrac/deviceTag.js — 등록된 iDRAC 이 **지금 어느 장비인가**(서비스 태그 · 랙 74회차 R74S-3).
 *
 * 등록부의 `serviceTag` 는 등록할 때의 값이다: 주소만으로 대량 등록하면 비어 있고, 장비를 바꾼 뒤 비밀번호만 고치면 앞 장비의 것이 남는다. 장비가 스스로 답한 태그는 수집 인벤토리에 있다 —
 *   비밀번호 일괄 변경이 등록부 값만 보고 '같은 장비' 라고 판단해, 같은 주소에 새로 들어온 장비에 앞 장비의 비밀번호를 보냈다.
 *  · 인벤토리의 태그 → 마지막으로 읽었던 태그(`lastTag` — 이번 읽기가 태그를 못 읽었을 때) → 등록부의 태그 순이다. 공장 기본 값은 태그가 아니다(`deviceTagOf`).
 *  · 등록부가 인벤토리보다 새것일 수 있는 자리(주소를 바꿈 · 다른 태그로 다시 등록 · 스캔이 다른 태그를 읽음)에서는 등록부가 그 인벤토리를 버린다(`registry.js staleInventory`) — 그래서 있으면 믿는다.
 *  · 등록부의 태그를 이 값으로 고쳐 쓰지는 않는다(v2.611 — 등록부는 사람 · 스캔이 쓴 값이다).
 */
import { deviceTagOf } from '../bmusage/commonTag.js';
import { getInventory } from './invCache.js';

/** @param {{id?:string, serviceTag?:string}} entry 등록부 항목 @returns {string} 소문자 태그('' = 모름) */
export function idracTagNow(entry, getInv = getInventory) {
  const inv = getInv(entry?.id);
  return deviceTagOf(inv?.system?.serviceTag) || deviceTagOf(inv?.lastTag) || deviceTagOf(entry?.serviceTag);
}

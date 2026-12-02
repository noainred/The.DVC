/**
 * util/macShape.js — MAC 모양 판정 하나(v3.65 — 예전 routes/api/cvp.js 안에 있던 것을 옮겼다 · 동작 같음).
 *   글자 안 MAC 찾기(MAC_TOKEN) · 아닌 것 거르기(looksMac) · 글자 전체가 MAC 인가(isMacString) · 12자리 소문자로 맞추기(macHex).
 *   쓰는 곳: CVP LLDP 가림(maskMacText) · 위치 찾기 · 경로 추적 · CVP 장비 키 가림(cvp/keyMask.js) · 호스트 · VM NIC 가림(inventory/macMask.js).
 */
/** 비관리자 판본에서 MAC 모양 글자를 바꿔 넣는 글자 하나(v3.47 LLDP 가림 · v3.65 CVP 공통 가림 · 호스트 업링크 근거가 같이 쓴다). */
export const MAC_HIDDEN = '(MAC 가림)';
export const MAC_TOKEN = /(?<![0-9a-f][:.-])\b(?:(?:[0-9a-f]{1,2}:){5}[0-9a-f]{1,2}|(?:[0-9a-f]{2}-){5}[0-9a-f]{2}|(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}|(?:[0-9a-f]{4}-){2}[0-9a-f]{4}|[0-9a-f]{12})\b(?![:.-][0-9a-f])/gi;   // 앞뒤로 마디가 더 붙은 것(8바이트 WWN 등)은 MAC 이 아니다
/**
 * 수정 검토 V5: 새 표기(4-4-4 하이픈 · 콜론 앞자리 생략)는 MAC 아닌 값과 겹친다 — 십진수만인 4-4-4('1588-1234-5678' 전화 · 날짜 꼴)와
 *   십진수만이면서 한 자리 마디가 있는 콜론 표기('1:1:1:1:1:1' 슬롯 경로)는 MAC 으로 보지 않는다. 16진 글자가 섞인 4-4-4('dc01-a001-b002')는 MAC 과 구별할 수 없어 가린다(가리는 쪽).
 */
export function looksMac(m) {
  if (/^\d{4}-\d{4}-\d{4}$/.test(m)) return false;
  if (/^[\d:]+$/.test(m) && m.includes(':') && m.split(':').some((x) => x.length === 1)) return false;
  return true;
}
/** 글자 전체가 MAC 하나인가(maskMacText 와 같은 표기 · 같은 looksMac 판정 — 위치 찾기 · 경로 추적의 '키가 시스템 MAC 인 장비' 판정 하나 · v3.64 반증 NL2). */
const MAC_EXACT = /^(?:(?:[0-9a-f]{1,2}:){5}[0-9a-f]{1,2}|(?:[0-9a-f]{2}-){5}[0-9a-f]{2}|(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}|(?:[0-9a-f]{4}-){2}[0-9a-f]{4}|[0-9a-f]{12})$/i;
export function isMacString(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return s.length >= 12 && s.length <= 17 && MAC_EXACT.test(s) && looksMac(s);
}
/** MAC 글자 → 12자리 소문자(콜론 앞자리 생략도 채운다). MAC 이 아니면 null — 표기가 달라도 같은 MAC 인지 비교할 때(v3.64 반증 NL3). */
export function macHex(v) {
  if (!isMacString(v)) return null;
  const s = v.trim().toLowerCase();
  if (s.includes(':')) return s.split(':').map((x) => x.padStart(2, '0')).join('');
  return s.replace(/[^0-9a-f]/g, '');
}

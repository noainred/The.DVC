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

/**
 * v3.65 반증 4차 U1: **가림 전용** MAC 찾기 — MAC_TOKEN(표시 · LLDP 가림)은 앞뒤에 `\b` 와 '16진 + 구분자' 제외를 둬 WWN(8바이트)을 거르는데,
 *   그 조건 때문에 다른 글자와 붙은 MAC('leaf-001c73aabbcc' · 'host001c73aabbcc' · '001c73aabbcc-eth1' · 'spine-00:1c:73:aa:bb:cc')을 놓쳤다.
 *   비관리자 CVP 응답의 유일한 방어선(cvp/keyMask.js)이 된 뒤로는 놓치면 원문이다. 그래서 표기마다:
 *   - 앞뒤가 **16진 글자가 아니면** 잡는다(\b 대신 — 글자 · 밑줄 · 하이픈에 붙어도 잡는다)
 *   - 같은 구분자로 마디가 더 이어질 때만 뺀다(콜론 표기 앞뒤 '16진:' · 하이픈 '16진-' · 점 '16진.' — WWN 20:00:00:24:… 은 그대로 빠진다)
 *   - 12자리 줄 앞이 **UUID 앞 네 마디 전체**('8-4-4-4-')이면 뺀다(UUID 끝 마디 — 반증 5차 V2 · CVP 식별자에 흔하다). 6차 X1: '16진 4개 + 하이픈' 으로 넓게 빼면
 *     'face-001c…' · 'rack-1234-001c…' 의 MAC 이 다시 원문이 됐다. UUID v1 의 끝 마디(노드 = MAC)는 UUID 로 보고 남긴다(남긴 위험).
 *   선형(모든 반복에 상한 · 고정 길이 뒤돌아보기 — 정규식 규약). 판정은 looksMacMask(십진 콜론 한 자리 마디 '1:1:1:1:1:1' 슬롯 경로만 뺀다 —
 *   십진 4-4-4 는 MAC 과 구별할 수 없어 가리는 쪽: VMware OUI '0050-5612-3456' 이 그 꼴이다).
 */
export const MAC_MASK_TOKEN = /(?<![0-9a-f])(?<![0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-)[0-9a-f]{12}(?![0-9a-f])|(?<![0-9a-f]:)(?<![0-9a-f])(?:[0-9a-f]{1,2}:){5}[0-9a-f]{1,2}(?![0-9a-f]|:[0-9a-f])|(?<![0-9a-f]-)(?<![0-9a-f])(?:[0-9a-f]{2}-){5}[0-9a-f]{2}(?![0-9a-f]|-[0-9a-f])|(?<![0-9a-f]\.)(?<![0-9a-f])(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}(?![0-9a-f]|\.[0-9a-f])|(?<![0-9a-f]-)(?<![0-9a-f])(?:[0-9a-f]{4}-){2}[0-9a-f]{4}(?![0-9a-f]|-[0-9a-f])/gi;
export function looksMacMask(m) {
  return !(/^[\d:]+$/.test(m) && m.includes(':') && m.split(':').some((x) => x.length === 1));
}
/** 글자 안에 (가림 기준) MAC 이 있는가 — 검색 대조 · 통합 검색 가림 · 요청 키 칸 판정. */
// 빠른 거르기 — 어느 표기의 MAC 이든 '16진 4개 연속' 또는 '16진 1~2 + 구분자 + 16진 1~2 + 구분자' 를 품는다(필요조건). 없으면 큰 정규식을 돌리지 않는다(3만 행 실측 124 → 아래 측정).
const MAC_PRE = /[0-9a-f]{4}|[0-9a-f]{1,2}[:.-][0-9a-f]{1,2}[:.-]/i;
const MAC_MASK_ONE = new RegExp(MAC_MASK_TOKEN.source, 'i');   // 첫 하나만(전역 · matchAll 은 반복자 · 배열 할당 — 3만 행 실측 90ms 의 대부분)
export function hasMac(v) {
  if (typeof v !== 'string' || v.length < 11 || !MAC_PRE.test(v)) return false;   // 11 = 콜론 앞자리 생략 'a:b:c:d:e:f'(반증 5차 V4)
  const m = MAC_MASK_ONE.exec(v);
  if (!m) return false;
  if (looksMacMask(m[0])) return true;
  for (const x of v.matchAll(MAC_MASK_TOKEN)) if (looksMacMask(x[0])) return true;   // 드묾 — 첫 것이 십진 슬롯 경로일 때만
  return false;
}

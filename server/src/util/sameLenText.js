/**
 * util/sameLenText.js — **같은 길이**로 글자(UTF-16 단위)만 바꾼 글을 평평한 문자열로 만드는 재료(56회차 R56L-3).
 *
 * 쓰는 곳: `util/ruleName.js lowSameLen`(글자마다 소문자) · `rack/layout.js matchFold`(판정용 접기) — 둘 다 위치가 1:1 인 글을 돌려준다.
 * 왜: 글자마다 `out +=` 는 사슬 문자열로 남아 가림 세대 색인(주소 집합 · 바늘)의 메모리를 키웠고(55회차 R55L-1 — 255자 한글 6만 대 힙 3.2GB),
 *   55회차의 '조각을 모아 한 번에 잇기' 는 바뀌는 글자 · 안 바뀌는 글자가 번갈아 나오면 글자마다 조각을 만들어 사슬 판보다 1.4~2배 느렸다(56회차 L 재현).
 * 방식(두 함수가 같은 꼴): 처음 바뀐 자리까지는 아무것도 만들지 않는다(바뀐 것이 없으면 원문) · 그 뒤(꼬리)는 **꼬리 길이로 미리 만든 배열에 칸 번호로** 코드 단위를 써
 *   `codesText` 로 한 번에 · 바뀌지 않은 머리는 잘라 `withHead`(`join`) 로 붙인다 — 결과는 늘 평평한 글(`+` 는 두 마디 사슬 · 잘라 낸 SlicedString 은 원문을 붙잡는다 —
 *   평평하게 두면 뒤의 해시 · 비교가 평탄화 비용을 내지 않는다 · `capStr.js` 머리말).
 * 버린 것(56회차 메인 실측): 배열을 `push` 로 쌓으면(먼 구간을 잘라 붙이던 첫 판 포함) 실행 이력에 따라 JIT 가 느린 판을 굳혀 교대 꼴이 사슬 판의 1.5~2배였다
 *   (R56L-3 시험 둘만 돌리면 매번 · 라우트 시험 뒤에는 8번 중 1~2번) · `Uint16Array` 를 호출마다 만드는 것은 255자에 약 3µs ·
 *   사슬을 만든 뒤 글자 하나를 읽어 평탄화하는 것은 최적화가 그 읽기를 지워 사슬이 남았다(글 하나 약 7KB) · `Buffer` utf16le 는 고르지 않았다(웹 시험(jsdom)도 이 모듈을 불러 쓴다 — Node 전용 전역에 기대지 않는다).
 */
const CHUNK = 8192;   // fromCharCode.apply 인자 수 상한(스택) 안쪽
/** 코드 단위 배열 → 평평한 글. */
export function codesText(codes) {
  if (codes.length <= CHUNK) return String.fromCharCode.apply(null, codes);
  const out = [];
  for (let a = 0; a < codes.length; a += CHUNK) out.push(String.fromCharCode.apply(null, codes.slice(a, a + CHUNK)));
  return out.join('');
}
/** 바뀌지 않은 머리(`s` 의 앞 `i` 단위) + 만든 꼬리 → 평평한 글. */
export function withHead(s, i, tail) {
  return i === 0 ? tail : [s.slice(0, i), tail].join('');
}

/**
 * util/timeSlice.js — 시간 기준 양보(v2.672).
 *
 * 개수 기준 양보('N개마다 setImmediate')는 한 건이 느리면 아무것도 막지 못한다. 2026-10-01 운영 장애에서
 * /tools/capacity-forecast 는 데이터스토어 100개마다 양보했는데, 한 개가 원본 표본 17만 행을 집계하느라
 * 100개 사이가 64~70초였다(운영 stallwatch 스택). 그래서 '마지막 양보 뒤 sliceMs 가 지났는가' 로 판단한다.
 *
 * 대가와 한계: 동기 SQL 한 번이 sliceMs 보다 길면 그 한 번은 막는다 — 양보는 '사이' 에서만 가능하다.
 * 그래서 이 도구는 한 건의 비용을 줄이는 수정(롤업 전용 조회 등)과 함께 쓴다.
 */

/**
 * 값 하나의 비용이 **길이에 비례하는** 고리(눈 · 주소 변형 · 바늘 꼴 · 태그 꼴)의 양보 묶음 — `(++i & VALUE_SLICE) === 0` 이면 16개마다 `pause()`(시간 기준이라 15ms 안이면 곧바로 돌아온다).
 * 56회차 R56L-1(L 재현): 1,024 · 512개 묶음이면 2,000자 한글 주소 4천 개가 고리 하나에 0.2~0.5초 한 덩어리였다(55회차가 `withCurrentEye` 만 16개로 줄였다).
 * 값이 상수 비용인 고리(집합 합치기 · 길이 표 · 개수 세기)는 4,095 묶음 그대로 둔다.
 */
export const VALUE_SLICE = 15;
/**
 * @param {number} [sliceMs=15] 이만큼 연속으로 돌았으면 양보한다
 * @returns {() => Promise<boolean>} 양보했으면 true
 */
export function createYielder(sliceMs = 15) {
  const ms = Number.isFinite(sliceMs) && sliceMs > 0 ? sliceMs : 15;
  let last = performance.now();
  let yields = 0;
  const maybeYield = async () => {
    if (performance.now() - last < ms) return false;
    await new Promise((r) => { setImmediate(r); });
    last = performance.now();
    yields++;
    return true;
  };
  maybeYield.count = () => yields;
  return maybeYield;
}

/**
 * 이벤트 루프 한 바퀴를 넘기는 양보 — 타이머 · 새 I/O 차례가 반드시 한 번 돈다.
 * `setImmediate` 한 번은 I/O(폴 단계) 처리기 안에서 부르면 **같은 바퀴의** check 단계에서 곧바로 이어져 그 사이에 타이머 · I/O 가 끼지 못한다
 * (2026-12-01 랙 10회차 P10-4 실측: 등록부 읽기 60ms 뒤 setImmediate 로 양보해도 타이머는 다음 양보 뒤에야 돌았다). 긴 동기 블록 바로 뒤에 쓴다.
 */
export function nextLoopTurn() {
  return new Promise((r) => { setImmediate(() => setImmediate(r)); });
}

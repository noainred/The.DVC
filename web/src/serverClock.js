/**
 * serverClock.js — 중앙 시계와 이 PC 시계의 차이(ms). 서버가 찍은 시각을 ‘N초 전’ 으로 셀 때 PC 시각에 더한다(어긋난 만큼 전부 틀리므로).
 *
 * 중앙이 응답 머리줄에 찍는 `X-Server-Time`(`server/src/util/serverTime.js`) 하나로만 잰다.
 * 본문의 generatedAt 으로 재면 **묵은 응답**(서버 캐시 · 늦게 온 응답)과 **어긋난 시계**를 구분할 수 없고(첫 응답이 5분 묵었는데 ‘조회 2초 전’),
 * 표준 `Date` 는 앞단(nginx 등)이 자기 시계로 바꾼다 — 둘 다 v3.138.0 반증이 재현했다.
 */
import { numOrNull } from './numOrNull.js';

let gap = 0;

/** 응답 머리가 온 그 순간에 부른다 — 본문을 다 받은 뒤에 재면 받는 시간만큼 어긋난다. 머리줄이 없으면(앞단이 만든 오류 등) 직전 값을 그대로 둔다. */
export function noteServerTime(res, now = Date.now()) {
  const at = numOrNull(res?.headers?.get?.('X-Server-Time'));
  if (at != null) gap = at - now;
}
export const serverGapMs = () => gap;

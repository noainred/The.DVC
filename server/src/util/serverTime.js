/**
 * serverTime.js — 응답 머리줄 `X-Server-Time`(중앙 시계 · epoch ms). 웹이 PC 시계와의 차이를 잰다(`web/src/serverClock.js`).
 *
 * 표준 `Date` 를 쓰지 않는 까닭: 앞단(nginx 등)이 자기 시계로 바꾸고, 앞단이 스스로 만든 오류 응답에도 붙는다.
 * 요청이 온 때가 아니라 **머리줄을 내보내는 순간**에 찍는다 — 오래 걸린 응답이 그만큼 어긋난 시계로 보이지 않게.
 */
export function stampServerTime(res) {
  const write = res.writeHead;
  res.writeHead = function writeHead(...args) {
    if (!res.headersSent) res.setHeader('X-Server-Time', String(Date.now()));
    return write.apply(this, args);
  };
}

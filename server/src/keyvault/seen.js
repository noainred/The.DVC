/**
 * keyvault/seen.js — **화면이 본 회차(rev)**. 저장 · 지우기는 ‘화면이 본 그 값’ 위에서만 한다: 두 사람이 같은 자리를 열어 두었거나 옛 화면(서버 접속 · 게스트 설정 · 스캔 대역)이 그 사이 바꾸면,
 *   늦게 누른 쪽이 본 적 없는 새 계정을 덮거나 지웠다(재현 — 계정 id · 고정된 열쇠 · 주소만 견주었다).
 *
 *  · 자리(묶음 · 대상 전용)마다 { 지금 내용의 서명, 무작위 rev } 하나 — 이 프로세스의 메모리에만. 재시작하면 rev 가 달라져 ‘다시 읽으세요’ 가 된다(덮는 쪽으로 틀리지 않는다).
 *  · 서명은 켤 때마다 새로 만드는 열쇠의 HMAC 이다. **서명은 응답 · 로그 · 파일 어디에도 싣지 않는다** — 응답에는 rev 만. 저장할 때마다 새 rev(renew) — 같은 값을 다시 넣었는지를 rev 로 알 수 없게.
 *  · rev 가 없는 요청은 대조하지 않는다(다른 호출부 · 옛 화면). 대상은 하나를 열 때만, 묶음은 목록에 싣는다 — 대상 목록의 줄(만 개)마다 만들지 않는다.
 */
import crypto from 'node:crypto';

/** 어댑터가 자리의 서명을 얹는 칸 — 기호라 JSON 응답에 실리지 않는다. 값이 아니라 서명이라 콘솔에 찍혀도 비밀이 아니다. */
export const SEEN = Symbol('seen');
const KEY = crypto.randomBytes(32); const MAX = 20_000; const seats = new Map();
/** 지금 내용(비밀 포함)의 서명. */
export const markOf = (...parts) => crypto.createHmac('sha256', KEY).update(JSON.stringify(parts)).digest('base64');
/** 그 자리의 지금 rev — 내용이 달라졌으면 새로 만든다. mark 가 없으면 ''(그 자리에 아무것도 없다). */
export function revOf(seat, mark) {
  if (!mark) return '';
  const had = seats.get(seat); seats.delete(seat);
  const cur = had?.mark === mark ? had : { mark, rev: crypto.randomBytes(12).toString('base64url') };
  seats.set(seat, cur); if (seats.size > MAX) seats.delete(seats.keys().next().value);   // 오래 안 읽은 자리부터 — 잊은 자리는 다시 읽게 될 뿐이다
  return cur.rev;
}
/** 저장했다 — 다음에 읽을 때 새 rev 가 된다. */
export const renew = (seat) => { seats.delete(seat); };

/**
 * scrollLock.js — 쪽(body)의 스크롤 잠금. 겹쳐 잠그면 **마지막 하나가 풀 때** 처음 값으로 되돌린다.
 * 저마다 ‘이전 값’ 을 적어 두고 되돌리면, 나중에 연 창이 먼저 닫히지 않을 때 ‘hidden’ 을 이전 값으로 되돌려 쪽이 잠긴 채 남는다(v3.138.0 — 메뉴 서랍과 관제판).
 */
let locks = 0, before = '';

/** 잠그고, 푸는 함수를 돌려준다(두 번 불러도 한 번만 푼다). */
export function lockScroll() {
  const { style } = document.body;
  if (locks === 0) { before = style.overflow; style.overflow = 'hidden'; }
  locks += 1;
  let held = true;
  return () => { if (!held) return; held = false; locks -= 1; if (locks === 0) style.overflow = before; };
}

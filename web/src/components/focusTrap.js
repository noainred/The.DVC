/**
 * focusTrap.js — 화면을 다 덮는 판의 초점 — 어느 창이 위에 있는지는 **실제 층(z-index)** 으로 가른다.
 *
 * aria-modal 은 화면 낭독기에게만 알리는 표시라 Tab 을 막지 않는다 — 가두지 않으면 덮개 뒤의 보이지 않는 단추(로그아웃 등)가 초점을 받고 Enter 로 눌린다.
 * ⚠ 위에 뜨는 창을 이름으로 나열하지 않는다(v3.137.0 반증): 목록에 없던 원격 콘솔은 글자를 칠 수 없었고, 로그인 만료 경고의 ‘연장’ 은 키보드로 누를 수 없었다.
 *   규칙은 셋이다 — ① 판보다 **위층**이 받은 초점은 뺏지 않는다 ② Tab 은 판과 위층만 돌고, 다른 창에 **가려진** 단추에는 서지 않는다
 *   ③ 글쇠(ESC)는 **사용자의 손이 있는 창**의 것이다 — 초점만 보면 안 된다: 원격 데스크톱 화면은 눌러도 초점을 받지 않아 그 ESC 가 판을 닫았다.
 */
import { useEffect, useRef } from 'react';

const FOCUSABLE = 'button, input, select, textarea, summary, a[href], [tabindex]';

/** 놓인 창 — 맨 바깥 조상 가운데 z-index 를 가진 것(안쪽 값은 그 안에서만 통한다). 없으면 { root: null, z: 0 }. */
function windowOf(el) {
  let root = null, z = 0;
  for (let n = el; n?.nodeType === 1; n = n.parentElement) {
    const cs = getComputedStyle(n), v = parseInt(cs.zIndex, 10);
    if (Number.isFinite(v) && cs.position !== 'static') { root = n; z = v; }
  }
  return { root, z };
}
export const layerOf = (el) => windowOf(el).z;

/** 그 자리(가로 · 세로 비율)가 위층 창에 가려졌는가 — 화면 밖이면 가장 가까운 자리를 짚는다. 짚을 수 없으면 가려지지 않은 것으로 본다. */
function coveredAt(el, fx, fy) {
  const r = el.getBoundingClientRect(), at = (v, max) => Math.min(Math.max(v, 0), max - 1);
  const hit = document.elementFromPoint(at(r.left + r.width * fx, window.innerWidth), at(r.top + r.height * fy, window.innerHeight));
  return !!hit && !el.contains(hit) && layerOf(hit) > layerOf(el);
}
/** 단추처럼 작은 것 — 한가운데로 가른다. */
export const isCovered = (el) => coveredAt(el, 0.5, 0.5);
/** 판이 통째로 덮였는가(로그인 만료 경고 · 최대화한 콘솔) — 아홉 자리가 모두 가려졌을 때만. 작은 창이 한가운데 떠 있는 것은 덮인 것이 아니다. */
const PARTS = [1 / 6, 1 / 2, 5 / 6];
export const isBuried = (el) => PARTS.every((fx) => PARTS.every((fy) => coveredAt(el, fx, fy)));

/** 판 밖이지만 판보다 위에 뜬 창의 것인가. */
export const isAbove = (el, root) => !root.contains(el) && layerOf(el) > layerOf(root);

/** 글쇠를 받는 창인가 — 입력칸 · 터미널 · 원격 화면이 있다. 단추뿐인 것(새 버전 알림 · 최소화한 콘솔 단추)은 ESC 를 쓸 데가 없으므로 판에 넘긴다. */
const takesKeys = (win) => !!win.querySelector('input, select, textarea, [contenteditable], [tabindex="0"]');

/** Tab 이 설 곳 — 판의 단추와 위층 창의 단추(문서 순서). 잠김 · 안 보임 · 가려짐은 뺀다. */
function tabStops(root) {
  return Array.from(document.querySelectorAll(FOCUSABLE)).filter((x) => x.tabIndex >= 0 && !x.disabled && x.getClientRects().length > 0
    && getComputedStyle(x).visibility !== 'hidden' && (root.contains(x) || isAbove(x, root)) && !isCovered(x));
}

/** Tab · Shift+Tab 을 판과 위층 안에서 돌린다. 이미 처리한 입력(터미널의 Tab · 팔레트의 종류 넘기기)은 건드리지 않는다. */
export function trapTab(e, root) {
  if (e.key !== 'Tab' || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || !root) return;
  e.preventDefault();
  const stops = tabStops(root);
  if (!stops.length) return;
  const held = document.activeElement, now = !held || held === document.body ? root : held, i = stops.indexOf(now), back = e.shiftKey;
  const beside = (x) => now.compareDocumentPosition(x) & (back ? 2 : 4); // 서는 곳이 아닌 자리(판 자신 등)에서는 문서 순서로 바로 옆
  const next = i >= 0 ? stops[i + (back ? -1 : 1)] : (back ? stops.filter(beside).pop() : stops.find(beside));
  (next || (back ? stops[stops.length - 1] : stops[0])).focus();
}

/**
 * 화면을 덮는 판의 초점 — 열면 받고 닫으면 돌려준다. 판에는 tabIndex={-1} 을 단다.
 * @returns 지금 누른 글쇠가 이 판의 것인가를 답하는 함수 — 손(마지막으로 누르거나 초점을 준 곳)이 글쇠를 받는 위층 창에 있거나 판이 통째로 덮였으면 아니다.
 */
export function useLayerFocus(ref) {
  const hand = useRef(null);
  useEffect(() => {
    const back = document.activeElement, root = ref.current;
    root?.focus({ preventScroll: true });
    return () => {
      const at = document.activeElement; // 위층 창(콘솔 등)이 쥐고 있으면 그대로 둔다
      if ((!at || at === document.body || root?.contains(at)) && back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    };
  }, [ref]);
  // 쥔 단추가 잠기거나 사라지거나 위층 창에 가려지면(그대로 두면 Enter 가 보이지 않는 단추를 누른다) 판이 쥔다.
  useEffect(() => {
    const el = ref.current, at = document.activeElement;
    if (!el || at === el) return;
    const lost = !at || at === document.body;
    if (lost ? !isCovered(el) : el.contains(at) && (at.disabled || isCovered(at))) el.focus({ preventScroll: true });
  });
  // 뒤 화면이 초점을 받으면 되가져온다.
  useEffect(() => {
    // 누른 단추가 아니라 그 단추가 있던 **창**을 적는다 — 콘솔의 ‘접속’ · 세션 탭의 ✕ 는 누르면 사라지지만 손은 여전히 그 창에 있다.
    const onDown = (e) => { hand.current = windowOf(e.target).root; };
    const onFocus = (e) => {
      const el = ref.current;
      if (e.target !== el) onDown(e); // 판 자신이 받은 초점은 되쥔 것이지 사용자의 손이 아니다
      if (el && !el.contains(e.target) && !isAbove(e.target, el)) el.focus({ preventScroll: true });
    };
    const onKey = (e) => trapTab(e, ref.current); // 판 밖(위층 창 · 쪽)에서 누른 Tab 도 받아야 하므로 문서에서 듣는다
    document.addEventListener('focusin', onFocus); document.addEventListener('keydown', onKey); document.addEventListener('pointerdown', onDown, true); // 가로채는 창(원격 데스크톱)보다 먼저 듣는다
    return () => { document.removeEventListener('focusin', onFocus); document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown, true); };
  }, [ref]);
  return () => {
    const el = ref.current, win = hand.current;
    if (!el) return true;
    return !(win && win.getClientRects().length > 0 && isAbove(win, el) && takesKeys(win)) && !isBuried(el); // 닫혔거나 최소화한 창(그려지지 않는다)에는 손이 없다
  };
}

/** 위 조작 줄에서 펼치는 목록(추가 자료 · 법인 고르기)의 공통 동작 — 바깥을 누르거나 초점이 나가거나 Esc 면 닫고, 창 밖으로 넘치지 않게 자리와 높이를 맞춘다. */
import { useEffect, useLayoutEffect, useState } from 'react';
import { shellPx } from './prefs.js';

/** 연 단추 아래에서 창 바닥(상태 막대 위)까지의 높이 · 도구 줄 안에서의 자리(px). 창이 아주 낮으면 160px 는 지킨다(쪽이 스크롤된다). */
export function fitPop({ btn, box, width, win, bar = 34, narrow = false, end = false }) {
  const top = btn.bottom - box.top + 6; const max = Math.max(160, Math.floor(win - bar - btn.bottom - 6 - 10)); if (narrow) return { top, maxHeight: max };
  const want = end ? btn.right - box.left - width : btn.left - box.left; return { top, left: Math.max(0, Math.min(want, box.width - width)), maxHeight: max };
}
/**
 * ref = 펼친 목록(도구 줄의 자식) · opener = 연 단추를 찾는 선택자. 돌려주는 값 = 목록의 style.
 *   닫으면 초점을 연 단추로 돌려준다 — 바깥의 다른 칸을 눌러 닫은 것이면 그 칸에 둔다.
 */
export function usePop(ref, opener, onClose, { narrow = false, end = false } = {}) {
  const [style, setStyle] = useState({});
  useEffect(() => {
    const box = ref.current; const btn = box?.parentNode?.querySelector(opener) || null;
    const out = (e) => { if (box && !box.contains(e.target) && !btn?.contains(e.target)) onClose(); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('pointerdown', out); document.addEventListener('focusin', out); document.addEventListener('keydown', esc);   // focusin — Tab 으로 나가도 닫는다(열린 채면 초점이 목록에 가려진 칸으로 간다)
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('focusin', out); document.removeEventListener('keydown', esc); if (document.activeElement === document.body) btn?.focus({ preventScroll: true }); };
  }, [ref, opener, onClose]);
  useLayoutEffect(() => {
    const read = () => {
      const box = ref.current; const btn = box?.parentNode?.querySelector(opener); if (!btn) return;
      const next = fitPop({ btn: btn.getBoundingClientRect(), box: box.parentNode.getBoundingClientRect(), width: box.offsetWidth, win: window.innerHeight, bar: shellPx('--statusbar-h', 34), narrow, end });
      setStyle((c) => (c.top === next.top && c.left === next.left && c.maxHeight === next.maxHeight ? c : next));
    };
    read(); window.addEventListener('resize', read); window.addEventListener('scroll', read, true); return () => { window.removeEventListener('resize', read); window.removeEventListener('scroll', read, true); };
  }, [ref, opener, narrow, end]);
  return style;
}

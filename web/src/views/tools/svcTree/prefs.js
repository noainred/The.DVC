/** 이 브라우저에만 기억하는 것(편 묶음 · 고른 법인 · 보기 · 추가 자료 — 옛 판의 아래 칸 높이 ‘panelH’ · 보는 기준 ‘by’ 는 남아 있어도 읽지 않는다)과 포탈 틀의 크기 — 저장소를 못 쓰는 환경에서도 화면은 그대로 돈다. */
const K = 'svcTree.';
export function readPref(key) { try { return window.localStorage.getItem(K + key); } catch { return null; } }
export function writePref(key, v) { try { if (v == null) window.localStorage.removeItem(K + key); else window.localStorage.setItem(K + key, Array.isArray(v) ? v.join(',') : String(v)); } catch { /* 기억하지 못할 뿐이다 */ } }
/** 포탈 틀의 CSS 변수(px) — App 이 .app-body 에 적어 둔다. */
export function shellPx(name, fallback) {
  try {
    const v = parseFloat(getComputedStyle(document.querySelector('.svt') || document.querySelector('.app-body') || document.documentElement).getPropertyValue(name));
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  } catch { return fallback; }
}

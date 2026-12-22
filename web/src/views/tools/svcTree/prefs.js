/** 이 브라우저에만 기억하는 것(보기 · 추가 자료 · 아래 칸 높이)과 포탈 틀의 크기 — 저장소를 못 쓰는 환경에서도 화면은 그대로 돈다. */
const K = 'svcTree.';
export function readPref(key) { try { return window.localStorage.getItem(K + key); } catch { return null; } }
export function writePref(key, v) { try { if (v == null) window.localStorage.removeItem(K + key); else window.localStorage.setItem(K + key, Array.isArray(v) ? v.join(',') : String(v)); } catch { /* 기억하지 못할 뿐이다 */ } }
/** 글의 폭(px) — 옆에 들어갈지 정할 때만 쓴다. 캔버스를 못 쓰면 넉넉히 어림한다. */
let cv = null; const seen = new Map();
export function textWidth(text, font) {
  const k = `${font}|${text}`; if (seen.has(k)) return seen.get(k); let w = String(text).length * 9;
  try { cv = cv || document.createElement('canvas').getContext('2d'); cv.font = `${font} ${getComputedStyle(document.querySelector('.svt') || document.body).fontFamily}`; w = Math.ceil(cv.measureText(text).width); } catch { /* 어림값 */ }
  if (seen.size > 500) seen.clear(); seen.set(k, w); return w;
}
/** 포탈 틀의 CSS 변수(px) — App 이 .app-body 에 적어 둔다. */
export function shellPx(name, fallback) {
  try {
    const v = parseFloat(getComputedStyle(document.querySelector('.svt') || document.querySelector('.app-body') || document.documentElement).getPropertyValue(name));
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  } catch { return fallback; }
}

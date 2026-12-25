/**
 * boardFit.js — 관제판의 상자를 재는 함수(holdHeights 말고는 DOM 을 읽기만 한다 — 상태를 바꾸지 않는다). 좌표 계산은 boardGeom.js 가 한다.
 * offset* 값은 확대(transform)의 영향을 받지 않는 논리 좌표다 — 확대 배율이 바뀌어도 가닥 좌표가 같다.
 */

/** 판이 놓인 자리(뷰포트) — sb = 세로 스크롤 막대의 폭. */
export function measureViewport(el) {
  return { w: el.offsetWidth, h: el.offsetHeight, sb: Math.max(0, el.offsetWidth - el.clientWidth) };
}

/** 글자의 폭(px) — 캔버스로 잰다(화면의 글자를 재면 이미 줄인 이름의 폭이 나온다). 못 재면 null. */
let pen; const penCache = new Map();
function textWidth(text, font) {
  const k = `${font}\n${text}`;
  if (penCache.has(k)) return penCache.get(k);
  try { pen ||= document.createElement('canvas').getContext('2d'); } catch { /* 캔버스가 없는 환경 */ }
  if (!pen) return null;
  pen.font = font;
  const w = pen.measureText(text).width;
  if (penCache.size > 5000) penCache.clear();
  penCache.set(k, w);
  return w;
}

const fontOf = (el) => { const cs = getComputedStyle(el); return `${cs.fontSize} ${cs.fontFamily}`; }; // 비추는 줄은 굵다 — 굵기에 따라 이름이 바뀌지 않게 보통 굵기로 잰다
/**
 * 칸의 실제 폭(px · 소수까지). offsetWidth 는 정수로 반올림된다 — 141.94px 칸을 142 로 읽고 1px 을 봐주었더니 142.70px 로 줄인 이름이 들어가는 것으로 나왔고,
 * 화면의 말줄임이 구분되는 끝 글자를 다시 잘라 28곳이 같은 글자가 됐다(v3.138.0 반증). 이것도 확대(transform)의 영향을 받지 않는다.
 */
const widthOf = (el) => parseFloat(getComputedStyle(el).width) || 0;
const MIN_CHARS = 4;
const count = (s) => Array.from(s).length;

/**
 * 칸에 들어가는 가장 긴 이름표의 글자 수. 글자 수 × 평균 폭으로 어림하지 않는다 — 영문 뒤에 한글이 오는 이름은 남긴 뒷부분이 평균보다 넓어 칸을 넘고, 화면의 말줄임이
 * 구분되는 끝 글자를 다시 잘라 28곳이 두 가지 글자로 보였다(v3.138.0 반증). 실제로 줄인 글자를 재며 반씩 좁혀 간다 — 돌려주는 값은 **재 본 값**이다.
 */
function longestFit(full, chars, make, fits) {
  let lo = MIN_CHARS, hi = chars - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2), s = make(mid);
    if (s === full || fits(s)) lo = mid; else hi = mid - 1; // 전체 이름이 돌아왔으면 그 글자 수로는 못 가른다는 뜻이다 — 더 길게 찾는다
  }
  return lo;
}

/**
 * 이름이 제 칸에 들어가는가 — 안 들어가는 이름만 { 전체 이름: 들어가는 글자 수 } 로 돌려준다. 앞부분만 남기고 자르면 앞이 같은 두 엣지가 같은 글자로
 * 보이므로 화면이 이 수로 줄인다(boardView). 전체 이름은 title 에서 읽는다(보이는 글자는 이미 줄인 것일 수 있다).
 */
function fitNames(cells, label) {
  const out = {};
  let font = null;
  for (const cell of cells) {
    const [name = cell, ...tags] = Array.from(cell.children), full = name.title || '';
    if (!full) continue;
    font ||= fontOf(name);
    const gap = tags.length ? parseFloat(getComputedStyle(cell).columnGap) || 0 : 0;
    const room = widthOf(cell) - tags.reduce((a, t) => a + widthOf(t) + gap, 0), fits = (s) => textWidth(s, font) <= room; // 꼬리표는 줄지 않는다
    if (!fits(full)) out[full] = longestFit(full, count(full), (n) => label(full, n), fits);
  }
  return out;
}

/** 확인 칸의 첫 줄(‘이름 · 종류 경로’)이 넘치면 이름에 남길 글자 수 — 이름이 길어 경로가 통째로 밀려나면 같은 엣지의 세 줄이 구분되지 않는다. */
function fitWhat(cells, label) {
  const out = {};
  let font = null;
  for (const cell of cells) {
    const full = cell.title || '', n = Number(cell.dataset.n) || 0;
    if (!full || !n) continue;
    font ||= fontOf(cell);
    const chars = Array.from(full), name = chars.slice(0, n).join(''), rest = chars.slice(n).join(''), room = widthOf(cell), fits = (s) => textWidth(s, font) <= room;
    if (!fits(full)) out[full] = longestFit(full, n, (m) => label(name, m) + rest, fits);
  }
  return out;
}

/**
 * 이름 칸 세 곳(목록 · 최근 통신 · 확인 칸)을 잰다. 좁은 판의 확인 칸은 줄을 바꾸므로 줄이지 않는다. 글자를 잴 수 없는 환경에서는 아무것도 줄이지 않는다.
 * @param label (이름, 글자 수) → 이름표 — 화면이 쓰는 그 함수(boardView shortName). 재는 글자와 보이는 글자가 같아야 한다.
 */
export function measureNames(root, narrow, label) {
  const all = (k) => Array.from(root.querySelectorAll(`[data-cfl="${k}"]`));
  return { list: fitNames(all('name'), label), log: fitNames(all('lgname'), label), attn: narrow ? {} : fitWhat(all('what'), label) };
}

/**
 * 좁은 판 — 글이 길어 줄이 늘면 그 높이를 붙든다(걸음마다 아래 칸이 밀리지 않게). 폭이 바뀌거나 칸의 열쇠(data-hold="이름:열쇠")가 바뀌면 다시 잰다.
 * @param memo { w, h } — 부르는 쪽이 들고 있는 기억(처음은 {})
 */
export function holdHeights(root, on, memo) {
  const w = on ? root.offsetWidth : 0;
  if (memo.w !== w) { memo.w = w; memo.h = {}; }
  const els = Array.from(root.querySelectorAll('[data-hold]'), (el) => {
    const name = el.dataset.hold.split(':')[0];
    if (memo.h[name]?.key !== el.dataset.hold) { memo.h[name] = { key: el.dataset.hold, h: 0 }; if (el.style.minHeight) el.style.minHeight = ''; }
    return [el, memo.h[name]];
  });
  if (!on) return;
  const hs = els.map(([el]) => el.getBoundingClientRect().height); // 좁은 판은 확대하지 않으므로 그대로 쓴다(offsetHeight 는 반올림돼 1px 이 밀린다) · 읽기를 먼저 모은다 — 쓰고 읽기를 섞으면 칸마다 배치를 다시 한다
  els.forEach(([el, m], i) => { if (hs[i] > m.h) { m.h = hs[i]; el.style.minHeight = `${hs[i]}px`; } });
}

/**
 * 본문 상자 기준으로 줄 · 포트 · 축 · 목록의 자리를 잰다. 아직 그릴 수 없으면 null.
 * @param memo { lsTop1 } — 한 열일 때 잰 목록 머리 높이를 기억한다. 두 열에서는 머리줄이 줄어, 그 값으로 다시 판정하면 한 열 ↔ 두 열을 오간다.
 */
export function measureBoard(root, { narrow, twoCol, nPorts }, memo) {
  const main = root.querySelector('[data-cfl="main"]');
  if (!main || !main.offsetWidth || !main.offsetHeight) return null;
  const off = (el) => {
    let x = 0, y = 0, n = el;
    while (n && n !== main) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
    return { x, y, w: el.offsetWidth, h: el.offsetHeight };
  };
  const all = (k) => Array.from(main.querySelectorAll(`[data-cfl="${k}"]`), off);
  const one = (k) => { const el = main.querySelector(`[data-cfl="${k}"]`); return el ? off(el) : null; };
  const geo = { w: main.offsetWidth, h: main.offsetHeight, rows: all('row'), ports: all('port'), spine: one('spine'), rail: one('rail'), listBox: one('list'), narrow };
  if (!geo.spine || !geo.rail || !geo.listBox || geo.ports.length < nPorts) return null;
  const body = one('lsbody');
  geo.hasBody = !!body;
  const banner = root.querySelector('[data-cfl="banner"]');
  geo.bannerH = banner ? banner.offsetHeight + (parseFloat(getComputedStyle(root).rowGap) || 0) : 0;
  const top = body ? body.y - geo.listBox.y : 0;
  if (!narrow && !twoCol) memo.lsTop1 = top;
  geo.lsTop = narrow || memo.lsTop1 == null ? top : memo.lsTop1;
  return geo;
}

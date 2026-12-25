/** 상자 재기 — 가짜 상자로 좌표 · 띠 높이 · 목록 머리의 기억 · 이름 칸을 본다(실제 배치는 Chromium 으로 본다). */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { holdHeights, measureBoard, measureNames as measureAll, measureViewport } from './boardFit.js';
import { shortName } from './boardView.js';

const headOnly = (name, n) => { const c = Array.from(name); return c.length <= n ? name : `${c.slice(0, n - 1).join('')}…`; }; // 앞을 남기는 가장 단순한 이름표
const measureNames = (root, narrow, label = headOnly) => measureAll(root, narrow, label);

/** 아주 작은 상자 나무 — offsetParent 를 따라 더한 값이 본문 기준 좌표다. */
const el = (key, x, y, w, h, kids = []) => { const n = { key, offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h, offsetParent: null, kids }; for (const k of kids) k.offsetParent = n; return n; };
const flat = (n) => [n, ...n.kids.flatMap(flat)];
const query = (n) => { const find = (sel) => { const k = /data-cfl="(\w+)"/.exec(sel)[1]; return flat(n).filter((c) => c !== n && c.key === k); }; n.querySelectorAll = find; n.querySelector = (s) => find(s)[0] || null; return n; };
function board({ head = 40, banner = 0, ports = 6, rows = 3, w = 1400 } = {}) {
  const row = (i) => el('row', 1, i * 20, 370, 20, [el('name', 24, 2, 150, 16)]);
  const list = el('list', 1040, 0, 372, 570, [el('lsbody', 0, head, 372, 500, Array.from({ length: rows }, (_, i) => row(i)))]);
  const rail = el('rail', 640, 0, 54, 570, Array.from({ length: ports }, (_, i) => el('port', 0, i * 95, 54, 90)));
  const main = query(el('main', 0, 100, w, 570, [rail, el('spine', 860, 0, 20, 570), list]));
  return query(el('root', 0, 0, 1440, 900, [...(banner ? [el('banner', 0, 40, 1400, banner)] : []), main]));
}
const opt = { narrow: false, twoCol: false, nPorts: 6 };
const fonts = [], pen = { set font(v) { fonts.push(v); }, measureText: (s) => ({ width: Array.from(s).reduce((a, c) => a + (wideKo && /[가-힣]/.test(c) ? 18 : 10), 0) }) }; let wideKo = false;
beforeEach(() => { vi.stubGlobal('getComputedStyle', (el) => ({ width: `${el?.w ?? 0}px`, rowGap: '8px', columnGap: '8px', fontSize: '11.5px', fontWeight: '700', font: '700 11.5px Mono', fontFamily: 'Mono' })); vi.stubGlobal('document', { createElement: () => ({ getContext: () => pen }) }); });
afterEach(() => vi.unstubAllGlobals());

describe('measureBoard', () => {
  it('줄 · 포트는 본문을 원점으로 한 좌표다 — 안쪽 상자의 자리를 더한다', () => {
    const g = measureBoard(board({ rows: 3 }), opt, {}); expect(g.ports).toHaveLength(6); expect(g.ports[2]).toEqual({ x: 640, y: 190, w: 54, h: 90 });
    expect(g.rows.map((r) => [r.x, r.y])).toEqual([[1041, 40], [1041, 60], [1041, 80]]); expect(g.lsTop).toBe(40); expect(g.hasBody).toBe(true);
  });
  it('그릴 수 없으면 null — 포트가 모자람 · 폭이 0(가려진 판)', () => {
    expect(measureBoard(board({ ports: 5 }), opt, {})).toBe(null); expect(measureBoard(board({ w: 0 }), opt, {})).toBe(null); expect(measureBoard(query(el('root', 0, 0, 10, 10)), opt, {})).toBe(null);
  });
  it('띠가 뜨면 그 높이(칸 사이 간격까지)를 따로 잰다 — 두 열로 바꾸는 판정이 띠를 빼고 센다', () => { expect(measureBoard(board(), opt, {}).bannerH).toBe(0); expect(measureBoard(board({ banner: 30 }), opt, {}).bannerH).toBe(38); });
  it('두 열일 때 줄어든 목록 머리로 다시 판정하지 않는다 — 한 열일 때 잰 높이를 기억한다(한 열 ↔ 두 열을 오가지 않게)', () => {
    const memo = {}; expect(measureBoard(board({ head: 40 }), opt, memo).lsTop).toBe(40);
    expect(measureBoard(board({ head: 22 }), { ...opt, twoCol: true }, memo).lsTop).toBe(40); expect(measureBoard(board({ head: 22 }), { ...opt, twoCol: true }, {}).lsTop).toBe(22);
    expect(measureBoard(board({ head: 30 }), { ...opt, narrow: true }, memo).lsTop).toBe(30); expect(measureBoard(board({ head: 44 }), opt, memo).lsTop).toBe(44); expect(memo.lsTop1).toBe(44);
  });
});
describe('measureNames — 칸에 안 들어가는 이름만 { 전체 이름: 글자 수 }', () => { // 글자 하나 = 10px · 간격 8px
  const cell = (w, title, tags = [], shown = title) => ({ w, offsetWidth: Math.round(w), children: [{ title, textContent: shown }, ...tags.map((x) => ({ w: x, offsetWidth: Math.round(x) }))] }); // offsetWidth 는 브라우저처럼 정수로 반올림한다
  const flatCell = (w, title, n) => ({ w, offsetWidth: Math.round(w), title, children: [], dataset: { n: n == null ? undefined : String(n) } });
  const root = (o) => ({ querySelectorAll: (sel) => o[/data-cfl="(\w+)"/.exec(sel)[1]] || [] });
  const list = (cells) => measureNames(root({ name: cells }), false).list;
  it('목록 — 꼬리표와 간격만큼 자리가 준다', () => {
    expect(list([cell(100, 'abcdefghij'), cell(100, 'abcdefghijk'), cell(100, 'ABCDEFGHIJ', [30]), cell(100, 'abcdefg', [20])])).toEqual({ abcdefghijk: 10, ABCDEFGHIJ: 6 });
    expect(list([cell(100, 'abcdefghij', [20, 20]), cell(100, 'abcd', [80])])).toEqual({ abcdefghij: 4, abcd: 4 }); // 아무리 좁아도 네 글자는 남긴다
  });
  it('소수까지의 실제 폭으로 잰다(정수로 반올림한 폭이나 1px 여유를 쓰면 줄인 이름이 또 넘친다) · 이미 줄인 글자가 아니라 전체 이름(title)으로 잰다 · 이름이 없으면 재지 않는다', () => {
    expect(list([cell(100, 'abcdefghij'), cell(100.4, 'ABCDEFGHIJ')])).toEqual({}); expect(list([cell(99.94, 'abcdefghij'), cell(89.6, 'ABCDEFGHIJ'), cell(118.3, 'zzzzzzzzzz', [20.4])])).toEqual({ abcdefghij: 9, ABCDEFGHIJ: 8, zzzzzzzzzz: 8 }); expect(list([cell(50, 'abcdefghij', [], 'ab…')])).toEqual({ abcdefghij: 5 }); expect(list([cell(50, '')])).toEqual({});
  });
  it('비추는 줄(굵은 글자)에서도 보통 굵기로 잰다', () => { fonts.length = 0; list([cell(50, 'zz')]); expect(fonts).toEqual(['11.5px Mono']); });
  it('영문 뒤에 한글이 오는 이름 — 줄인 글자를 재므로 칸을 넘지 않고, 28곳이 모두 다르게 보인다(글자 수 × 평균 폭으로 어림하지 않는다)', () => {
    wideKo = true; const px = (s) => pen.measureText(s).width, z = (i) => String(i).padStart(2, '0');
    try {
      for (const make of [(i) => `edge-poland-wroclaw-mil 폴란드 브로츠와프 생산법인 ${z(i)}호기`, (i) => `Edge-Site-Tijuana-${i % 2 ? 'A' : 'B'} 멕시코티후아나공장${z(i)}동`, (i) => `EDGE-Illinois-Will ${z(i)} 미국 일리노이 물류센터`]) for (const w of [90, 141.94, 189.6, 260]) {
        const names = Array.from({ length: 28 }, (_, i) => make(i)), edges = names.map((name) => ({ name })), label = (n, k) => shortName(edges, n, k), fit = measureAll(root({ name: names.map((n, i) => cell(w, n, i % 5 ? [] : [20])) }), false, label).list, shown = names.map((n) => label(n, fit[n]));
        expect(new Set(shown).size).toBe(28); shown.forEach((s, i) => { expect(px(s)).toBeLessThanOrEqual(w - (i % 5 ? 0 : 28)); }); if (w === 260) expect(px(shown[1])).toBeGreaterThan(260 - 40); // 남는 자리를 버리지 않는다
      }
    } finally { wideKo = false; }
  });
  it('그 글자 수로는 못 가르는 이름(전체 이름이 돌아온다)은 더 길게 찾는다 — 짧은 쪽으로 내려가 포기하지 않는다', () => {
    const nm = 'abcdefghijklmnopqrstu'; expect(measureAll(root({ name: [cell(100, nm)] }), false, (n, k) => (k < 9 ? n : headOnly(n, k))).list).toEqual({ [nm]: 10 });
    const names = Array.from({ length: 28 }, (_, i) => `KR-Ochang-Line${String(1 + i % 7).padStart(2, '0')}-Bldg${String(1 + Math.floor(i / 7)).padStart(2, '0')}-Server`), edges = names.map((name) => ({ name })), label = (n, k) => shortName(edges, n, k);
    const fit = measureAll(root({ name: names.map((n) => cell(125, n)) }), false, label).list, shown = names.map((n) => label(n, fit[n])); expect(new Set(shown).size).toBe(28); shown.forEach((s) => { expect(pen.measureText(s).width).toBeLessThanOrEqual(125); expect(s).toMatch(/\d-Bldg\d\d/); });
  });
  it('최근 통신 — 이름만 든 칸을 잰다', () => { expect(measureNames(root({ lgname: [flatCell(70, 'abcdefghij'), flatCell(70, 'abcdefg')] }), false).log).toEqual({ abcdefghij: 7 }); });
  it('확인 칸 — 넘친 만큼 이름에서만 뺀다(경로는 남긴다) · 좁은 판은 줄을 바꾸므로 줄이지 않는다', () => {
    const full = `${'n'.repeat(20)} · /path`, a = { what: [flatCell(200, full, 20), flatCell(200, 'ab · /p', 2)] }; // 28자 = 280px, 80px 넘침 → 이름 20자에서 8자를 뺀다
    expect(measureNames(root(a), false).attn).toEqual({ [full]: 12 }); expect(measureNames(root(a), true).attn).toEqual({}); expect(measureNames(root({ what: [flatCell(10, full, 20)] }), false).attn).toEqual({ [full]: 4 }); expect(measureNames(root({ what: [flatCell(199.9, full, 20)] }), false).attn).toEqual({ [full]: 11 }); // 여기도 여유를 두지 않는다
  });
});
describe('holdHeights — 좁은 판에서 가장 길었던 높이를 붙든다', () => {
  const box = (hold, h) => ({ dataset: { hold }, h, offsetHeight: Math.round(h), getBoundingClientRect() { return { height: this.h }; }, style: {} }); const root = (w, els) => ({ offsetWidth: w, querySelectorAll: () => els });
  it('늘면 따라 늘고 줄어도 그대로다 · 폭이 바뀌면 다시 잰다 · 넓은 판에서는 비운다', () => {
    const a = box('cmd', 48.6), m = {}; holdHeights(root(400, [a]), true, m); expect(a.style.minHeight).toBe('48.6px'); a.h = 65; holdHeights(root(400, [a]), true, m); expect(a.style.minHeight).toBe('65px');
    a.h = 49; holdHeights(root(400, [a]), true, m); expect(a.style.minHeight).toBe('65px'); holdHeights(root(500, [a]), true, m); expect(a.style.minHeight).toBe('49px');
    holdHeights(root(1440, [a]), false, m); expect(a.style.minHeight).toBe('');
  });
  it('칸의 열쇠가 바뀌면(엣지 수 · 이름 길이 · 확인할 연결 수) 옛 높이를 버린다 · 다른 칸은 그대로 둔다', () => {
    const a = box('attn:3', 160), b = box('cmd', 65), m = {}; holdHeights(root(400, [a, b]), true, m); a.dataset.hold = 'attn:1'; a.h = 60; b.h = 49; holdHeights(root(400, [a, b]), true, m);
    expect(a.style.minHeight).toBe('60px'); expect(b.style.minHeight).toBe('65px');
  });
});
it('뷰포트 — 세로 스크롤 막대의 폭을 따로 센다(음수가 되지 않는다)', () => { expect(measureViewport({ offsetWidth: 1440, offsetHeight: 900, clientWidth: 1425 })).toEqual({ w: 1440, h: 900, sb: 15 }); expect(measureViewport({ offsetWidth: 1440, offsetHeight: 900, clientWidth: 1441 }).sb).toBe(0); });

/** 화면을 덮는 판의 초점 · 창의 층 순서(ESC 를 누가 받는가) · 겹친 스크롤 잠금. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import React from 'react';
import { makeLayerDom } from '../test/_layerDom.js';

const H = await vi.hoisted(async () => (await import('../test/_miniReact.js')).makeMini());
vi.mock('react', async (orig) => H.mockReact(await orig()));
const { trapTab, layerOf, isCovered, isAbove } = await import('./focusTrap.js');
const { lockScroll } = await import('./scrollLock.js');
const { default: EscClose } = await import('./EscClose.jsx');
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

let keys, d;
beforeEach(() => {
  keys = new Set(); d = makeLayerDom(); vi.stubGlobal('document', d.doc); vi.stubGlobal('getComputedStyle', d.style);
  vi.stubGlobal('window', { innerWidth: 100, innerHeight: 100, addEventListener: (k, f) => keys.add(f), removeEventListener: (k, f) => keys.delete(f) });
});
afterEach(() => vi.unstubAllGlobals());

describe('어느 창이 위인가 — 이름이 아니라 실제 층으로', () => {
  it('맨 바깥 조상의 층이 이긴다 · 위치를 잡지 않은 z-index 는 층이 아니다', () => {
    const w = d.box(250), inner = d.btn(w, undefined, { z: 9999 }), flat = d.btn(d.body, undefined, { z: 9999, position: 'static' });
    expect([layerOf(w), layerOf(inner), layerOf(flat), layerOf(d.body)]).toEqual([250, 250, 0, 0]);
  });
  it('위층만 위다 — 같은 층 · 아래층 · 판 안은 아니다', () => {
    const board = d.box(205), mine = d.btn(board), up = d.btn(d.box(250)), same = d.btn(d.box(205)), low = d.btn(d.box(200)), page = d.btn(d.body);
    expect([mine, up, same, low, page].map((x) => isAbove(x, board))).toEqual([false, true, false, false, false]);
  });
  it('가려짐 — 위층이 그 자리를 덮을 때만 · 화면 밖은 가장 가까운 자리로 본다 · 같은 층의 글자가 겹친 것은 가려짐이 아니다', () => {
    const plain = d.btn(d.body, [30, 0, 20, 10]); d.btn(plain, [30, 0, 20, 10], { z: 5, focusable: false }); expect(isCovered(plain)).toBe(false); // 제 안의 그림은 저를 가리지 않는다
    const board = d.box(205), left = d.btn(board, [0, 0, 20, 10]), right = d.btn(board, [70, 0, 20, 10]), out = d.btn(board, [70, 400, 20, 10]);
    d.btn(board, [0, 0, 20, 10], { focusable: false }); expect([left, right, out].map(isCovered)).toEqual([false, false, false]);
    d.box(250, [60, 0, 40, 100]); expect([left, right, out].map(isCovered)).toEqual([false, true, true]);
  });
});
describe('trapTab', () => {
  const press = (root, o = {}) => { const e = { key: 'Tab', shiftKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...o }; const was = e.defaultPrevented; trapTab(e, root); return e.defaultPrevented && !was; };
  const at = () => d.doc.activeElement;
  it('판의 단추를 차례로 돌고 끝에서 처음으로 · Shift 는 거꾸로 · 뒤 화면의 단추는 건너뛴다', () => {
    const before = d.btn(d.body), board = d.box(205), [a, b, c] = [0, 20, 40].map((x) => d.btn(board, [x, 0, 10, 10])), after = d.btn(d.body);
    b.focus(); press(board); expect(at()).toBe(c); press(board); expect(at()).toBe(a); press(board, { shiftKey: true }); expect(at()).toBe(c); press(board, { shiftKey: true }); expect(at()).toBe(b); expect(before.focused + after.focused).toBe(0);
  });
  it('판 자신이나 쪽이 쥐고 있으면 첫 단추로 · Shift+Tab 은 마지막 단추로', () => {
    const board = d.box(205), [a, b] = [0, 20].map((x) => d.btn(board, [x, 0, 10, 10]));
    for (const from of [board, d.body]) { d.doc.activeElement = from; press(board); expect(at()).toBe(a); d.doc.activeElement = from; press(board, { shiftKey: true }); expect(at()).toBe(b); }
  });
  it('설 곳이 아닌 자리(누른 글)에서는 문서 순서로 바로 옆 단추로 간다', () => {
    const board = d.box(205), a = d.btn(board, [0, 0, 10, 10]), text = d.btn(board, [20, 0, 10, 10], { tabIndex: -1 }), b = d.btn(board, [40, 0, 10, 10]), c = d.btn(board, [60, 0, 10, 10]);
    text.focus(); press(board); expect(at()).toBe(b); text.focus(); press(board, { shiftKey: true }); expect(at()).toBe(a); expect(c.focused).toBe(0);
  });
  it('판이 화면을 다 덮지 않아도 보이는 뒤 화면의 단추에는 서지 않는다', () => { const board = d.box(205, [0, 0, 50, 100]), a = d.btn(board), page = d.btn(d.body, [70, 0, 10, 10]); a.focus(); press(board); expect(at()).toBe(a); expect(page.focused).toBe(0); });
  it('위층 창이 판을 다 덮으면 그 창 안에서만 돈다(로그인 만료 경고의 ‘연장’) · 일부만 덮으면 가려지지 않은 판의 단추도 돈다', () => {
    const board = d.box(205), a = d.btn(board, [0, 0, 10, 10]), b = d.btn(board, [80, 80, 10, 10]), modal = d.box(9999), ok = d.btn(modal, [40, 40, 10, 10]), no = d.btn(modal, [60, 40, 10, 10]);
    a.focus(); a.focused = 0; for (const want of [ok, no, ok]) { press(board); expect(at()).toBe(want); } expect(a.focused + b.focused).toBe(0); d.remove(modal);
    const con = d.box(250, [50, 50, 50, 50]), ssh = d.btn(con, [60, 60, 10, 10]); a.focus(); press(board); expect(at()).toBe(ssh); press(board); expect(at()).toBe(a); expect(b.focused).toBe(0);
  });
  it('잠긴 단추 · 안 보이는 단추 · 순서에서 뺀 것(tabIndex −1)에는 서지 않는다', () => {
    const board = d.box(205), a = d.btn(board), z = d.btn(board, [50, 0, 10, 10]); for (const o of [{ disabled: true }, { hidden: true }, { invisible: true }, { tabIndex: -1 }]) d.btn(board, [70, 0, 10, 10], o);
    z.focus(); press(board); expect(at()).toBe(a); press(board, { shiftKey: true }); expect(at()).toBe(z);
  });
  it('설 곳이 없으면 나가지 못하게만 한다 · 이미 처리한 Tab(터미널 · 팔레트) · 다른 글쇠 · Ctrl+Tab 은 건드리지 않는다', () => {
    const board = d.box(205); board.focus(); expect(press(board)).toBe(true); expect(at()).toBe(board); const a = d.btn(board);
    for (const o of [{ defaultPrevented: true }, { key: 'Enter' }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) expect(press(board, o)).toBe(false); expect(a.focused).toBe(0); expect(press(null)).toBe(false);
  });
});

describe('EscClose 의 층', () => {
  const esc = () => { const e = { key: 'Escape', stopPropagation() {} }; for (const f of [...keys]) f(e); }; // 한 번의 입력은 모든 듣개에 같은 객체로 간다
  it('위층 창이 먼저 열렸더라도 ESC 는 위층이 받는다 · 같은 층은 나중에 연 창이 받는다', () => {
    const top = vi.fn(), a = vi.fn(), b = vi.fn(); const n = H.mount(React.createElement(EscClose, { onClose: top, level: 1 })), x = H.mount(React.createElement(EscClose, { onClose: a })), y = H.mount(React.createElement(EscClose, { onClose: b }));
    esc(); expect([top, a, b].map((f) => f.mock.calls.length)).toEqual([1, 0, 0]); H.unmount(n); esc(); expect([top, a, b].map((f) => f.mock.calls.length)).toEqual([1, 0, 1]); H.unmount(y); esc(); expect(a).toHaveBeenCalledTimes(1); H.unmount(x); expect(keys.size).toBe(0);
  });
  it('위층 창이 닫히며 곧바로 사라져도 같은 입력이 아래 창까지 닫지 않는다', () => {
    const below = vi.fn(); const top = { n: null }; top.n = H.mount(React.createElement(EscClose, { level: 1, onClose: () => H.unmount(top.n) })); const x = H.mount(React.createElement(EscClose, { onClose: below }));
    esc(); expect(below).not.toHaveBeenCalled(); esc(); expect(below).toHaveBeenCalledTimes(1); H.unmount(x);
  });
  it('보이는 층(z-index)과 닫히는 층(level)이 맞는다 — 공용 창 < 관제판 < 팔레트 < 원격 콘솔 < 새 버전 알림 < 접속 공지 < 로그인 만료 경고', () => {
    const css = read('../styles.css'), z = (src, re) => Number(re.exec(src)?.[1]);
    const order = [z(css, /\n\.modal-overlay \{[^}]*z-index: (\d+)/), z(read('../views/tools/collectFlow/collectFlow.css'), /\.cfl-vp \{[^}]*z-index: (\d+)/), z(css, /\.v4-palette-back \{[^}]*z-index: (\d+)/), z(read('../remote/RemoteConsoleWindow.jsx'), /zIndex: (\d+)/), z(css, /\.up-toast \{[^}]*z-index: (\d+)/), z(css, /\.notice-popup-overlay \{ z-index: (\d+)/), z(read('./SessionExpiryGuard.jsx'), /zIndex: (\d+)/)];
    expect(order.every(Number.isFinite)).toBe(true); expect([...order].sort((a, b) => a - b)).toEqual(order); expect(new Set(order).size).toBe(order.length);
    expect(read('../views/board/NoticePopup.jsx')).toMatch(/<EscClose onClose=\{close\} level=\{2\} \/>/);
    expect(read('./Palette.jsx')).toMatch(/<EscClose onClose=\{stepBack\} level=\{1\} \/>/); // 칸 밖(칩 · 빈 곳)을 누른 뒤의 ESC 도 팔레트가 받는다
    expect(read('./Palette.jsx')).toMatch(/if \(e\.key === 'Escape'\) \{\s*e\.preventDefault\(\);\s*e\.stopPropagation\(\);/);
  });
});

describe('lockScroll — 겹친 잠금', () => {
  it('어느 창이 먼저 닫혀도 마지막에 처음 값으로 돌아간다 · 두 번 풀어도 한 번만 센다', () => {
    const { style } = d.body; style.overflow = 'auto'; const drawer = lockScroll(), board = lockScroll(); expect(style.overflow).toBe('hidden');
    drawer(); drawer(); expect(style.overflow).toBe('hidden'); board(); expect(style.overflow).toBe('auto'); const again = lockScroll(); expect(style.overflow).toBe('hidden'); again(); expect(style.overflow).toBe('auto');
  });
});

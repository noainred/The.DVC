// v3.133 — 시안 대조 결함 B29(Monitoring 트리 우클릭 메뉴): 메뉴 높이 약 410px 인데 위치를 'innerHeight - 320' 으로만 보정해
// 1440×900 에서 아래 약 90px 가 화면 밖(고정 위치라 스크롤로도 못 닿음 — '폴더 이름 변경 · 폴더 삭제' 를 누를 수 없었다).
// 고정: 잰 메뉴 크기로 화면 안에 놓는다 · 화면보다 크면 위 여백에 붙이고 maxHeight 로 줄인다 · 화면이 SvcMonitor 에서 이 함수를 쓴다(소스 대조).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fitMenu, MENU_MARGIN } from './ctxMenuPos.js';
import { stripComments } from '../../test/_stripComments.js';

const here = path.dirname(fileURLToPath(import.meta.url));   // eslint 전역에 here 이 없다(no-undef) — full161web.test.js 와 같은 방식

const VW = 1440;
const VH = 900;

describe('fitMenu', () => {
  it('재현 자리 — 트리 아래쪽(y 640)에서 410px 메뉴가 화면 안에 들어온다', () => {
    const p = fitMenu({ x: 431, y: 640, w: 268, h: 410, vw: VW, vh: VH });
    expect(p.top + 410).toBeLessThanOrEqual(VH - MENU_MARGIN);
    expect(p.top).toBe(VH - 410 - MENU_MARGIN);
    expect(p.left).toBe(431);
  });
  it('공간이 넉넉하면 누른 자리 그대로', () => {
    expect(fitMenu({ x: 300, y: 120, w: 260, h: 410, vw: VW, vh: VH })).toEqual({ left: 300, top: 120, maxHeight: VH - 2 * MENU_MARGIN });
  });
  it('오른쪽 끝 — 잰 폭만큼 왼쪽으로', () => {
    expect(fitMenu({ x: 1430, y: 100, w: 300, h: 200, vw: VW, vh: VH }).left).toBe(VW - 300 - MENU_MARGIN);
  });
  it('화면보다 큰 메뉴 — 위 여백에 붙이고 maxHeight 로 줄인다(어느 항목도 화면 밖에 남지 않음)', () => {
    const p = fitMenu({ x: 100, y: 500, w: 260, h: 700, vw: 1280, vh: 600 });
    expect(p.top).toBe(MENU_MARGIN);
    expect(p.maxHeight).toBe(600 - 2 * MENU_MARGIN);
    expect(p.top + p.maxHeight).toBeLessThanOrEqual(600 - MENU_MARGIN);
  });
  it('잰 값이 없으면(첫 그리기) 누른 자리 · 이상한 값은 0 으로', () => {
    expect(fitMenu({ x: 200, y: 300, vw: VW, vh: VH })).toMatchObject({ left: 200, top: 300 });
    expect(fitMenu({ x: NaN, y: '5', w: null, h: undefined, vw: VW, vh: VH })).toMatchObject({ left: MENU_MARGIN, top: MENU_MARGIN });
  });
});

describe('SvcMonitor 가 우클릭 메뉴를 fitMenu 로 놓는다(소스 대조)', () => {
  const src = stripComments(fs.readFileSync(path.join(here, '..', 'SvcMonitor.jsx'), 'utf8'));
  it('옛 고정 보정(innerHeight - 320)이 없다', () => {
    expect(src).not.toMatch(/innerHeight\s*-\s*320/);
    expect(src).not.toMatch(/innerWidth\s*-\s*260/);
  });
  it('pc-ctx 는 ref 로 재고 fitMenu 로 위치 · 최대 높이를 받는다', () => {
    // 화면 폭 · 높이는 스크롤 막대를 뺀 값(clientWidth · clientHeight) — innerWidth 면 오른쪽 끝에서 연 메뉴가 세로 스크롤 막대 아래로 7px 들어갔다(반증 L1)
    expect(src).toMatch(/className="pc-ctx" ref=\{ctxRef\} style=\{fitMenu\(\{ x: ctx\.x, y: ctx\.y, w: ctxBox\?\.w, h: ctxBox\?\.h, vw: document\.documentElement\.clientWidth, vh: document\.documentElement\.clientHeight \}\)\}/);
    expect(src).toMatch(/useLayoutEffect\(\(\) => \{\s*const el = ctxRef\.current;/);
    expect(src).toMatch(/h: el\.scrollHeight \+ \(el\.offsetHeight - el\.clientHeight\)/);
    // 다시 재는 때 = 열 때(ctx) + 상자 크기가 바뀔 때(ResizeObserver) — 매 그리기마다 재지 않는다(반증 L7)
    expect(src).toMatch(/new ResizeObserver\(measure\);\s*ro\.observe\(el\);\s*return \(\) => ro\.disconnect\(\);\s*\}, \[ctx\]\);/);
  });
  it('메뉴 상자는 화면보다 크면 안에서 스크롤(styles.css)', () => {
    const css = fs.readFileSync(path.join(here, '..', '..', 'styles.css'), 'utf8');
    const rule = css.slice(css.indexOf('.pc-ctx {'), css.indexOf('}', css.indexOf('.pc-ctx {')));
    expect(rule).toMatch(/overflow-y:\s*auto/);
    expect(rule).toMatch(/max-height:\s*calc\(100vh - 16px\)/);
  });
});

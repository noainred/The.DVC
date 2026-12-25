/** 관제판을 실제로 눌러 본다 — 넘김 타이머 · 고정 · 조회 실패 · 주소 · 떠날 때의 정리. 배치 · 색은 Chromium 으로 본다. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import React from 'react';
import { stripComments } from '../../../test/_stripComments.js';

const H = await vi.hoisted(async () => (await import('../../../test/_miniReact.js')).makeMini());
vi.mock('react', async (orig) => H.mockReact(await orig()));
vi.mock('react-dom', async (orig) => ({ ...(await orig()), createPortal: (x) => x }));
vi.mock('./collectFlow.css', () => ({}));
const fake = vi.hoisted(() => ({ boxes: null, names: null, drawn: [], cleared: 0 }));
vi.mock('./boardFit.js', async (orig) => ({ ...(await orig()), measureBoard: (...a) => (fake.boxes ? fake.boxes(...a) : null), measureNames: () => (typeof fake.names === 'function' ? fake.names() : fake.names) || { list: {}, log: {}, attn: {} } }));
vi.mock('./flowLight.js', async (orig) => ({ ...(await orig()), drawFlow: (...a) => { fake.drawn.push(a); }, clearFlow: () => { fake.cleared += 1; } }));
const { all, textOf, button, click, flush } = await import('../../../test/_miniReact.js');
const { usual, flow, wide, POLL, M } = await import('../../../test/_flowKit.js');
const { makeLayerDom } = await import('../../../test/_layerDom.js');
const { noteServerTime } = await import('../../../serverClock.js');

let listeners, docOn, media, body;
beforeEach(() => {
  listeners = new Map(); docOn = new Map(); const on = (m) => ({ addEventListener: (k, f) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(f); }, removeEventListener: (k, f) => m.get(k)?.delete(f) }); media = { matches: false, on: null, addEventListener: (_, f) => { media.on = f; }, removeEventListener: () => { media.on = null; } };
  body = { style: { overflow: 'auto' } };
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('document', { body, hidden: false, activeElement: {}, elementFromPoint: () => null, ...on(docOn) });
  vi.stubGlobal('window', { innerWidth: 1440, innerHeight: 900, matchMedia: () => media, ...on(listeners) });
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] }); // Date 도 함께 간다 — 실제 시계로 두면 두 번의 ‘1초’ 가 같은 밀리초에 끝나 다시 그리지 않는다(가끔 깨졌다)
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const answer = { data: null, error: null };
vi.mock('../../../api.js', async (orig) => ({ ...(await orig()), usePolling: () => ({ data: answer.data, error: answer.error, errorInfo: null, loading: false }) }));
const { default: Board } = await import('./CollectFlowBoard.jsx');
const { default: DataFlow } = await import('../DataFlow.jsx');
const open = async (data, o = {}) => { const r = H.mount(<Board data={data} lost={false} pollMs={POLL} onClose={o.onClose || (() => {})} {...o} />); await flush(); return r; };
const pos = (r) => /^(\d+) \/ (\d+)/.exec(textOf(all(r, (n) => n.props.className === 'cfl-cm-right')))?.slice(1).map(Number) || null;
const cmd = (r) => textOf(all(r, (n) => /^cfl-cm-text/.test(n.props.className || '')));
/** 머리줄 가운데(‘조회 N초 전 …’). */
const mid = (r) => textOf(all(r, (n) => /^cfl-mid( |$)/.test(n.props.className || '')));
const tick = async (ms) => { vi.advanceTimersByTime(ms); await flush(); };

describe('CollectFlowBoard', () => {
  it('자동으로 넘긴다 — 걸음마다 하나씩, 끝에서 처음으로', async () => {
    const r = await open(usual(3)); const [a, n] = pos(r); expect(a).toBe(1); expect(n).toBe(9);
    await tick(1600); expect(pos(r)[0]).toBe(2); await tick(1600 * (n - 1)); expect(pos(r)[0]).toBe(1); H.unmount(r);
  });
  it('재생 멈춤 · 재생 — 멈춘 동안에는 넘어가지 않는다', async () => {
    const r = await open(usual(3)); click(r, '재생 멈춤'); await flush(); await tick(8000); expect(pos(r)[0]).toBe(1);
    click(r, '재생'); await flush(); await tick(1600); expect(pos(r)[0]).toBe(2); H.unmount(r);
  });
  it('▶ 를 이어 눌러도 눌린 만큼 간다 · 누르면 멈춘다', async () => {
    const r = await open(usual(3)); const b = button(r, '다음 연결 비추기'); click(r, b); click(r, b); click(r, b); await flush(); expect(pos(r)[0]).toBe(4);
    await tick(8000); expect(pos(r)[0]).toBe(4); expect(button(r, '재생')).toBeTruthy(); H.unmount(r);
  });
  it('확인 칸의 줄을 누르면 고정되고 다시 누르면 풀려 이어 넘어간다', async () => {
    const r = await open(usual(3)); const row = () => all(r, (n) => n.type === 'button' && 'aria-pressed' in n.props);
    expect(row()).toHaveLength(2); click(r, row()[1]); await flush(); expect(row()[1].props['aria-pressed']).toBe(true); expect(row()[0].props['aria-pressed']).toBe(false);
    expect(cmd(r)).toContain('/storage-data'); await tick(8000); expect(cmd(r)).toContain('/storage-data');
    click(r, row()[1]); await flush(); expect(row()[1].props['aria-pressed']).toBe(false); await tick(1600); expect(cmd(r)).not.toContain('/export'); H.unmount(r);
  });
  it('조회가 실패하면 넘김을 멈추고 재생 단추를 잠근다 — 돌아오면 저절로 이어진다', async () => {
    const d = usual(3); const r = await open(d, { lost: true });
    expect(button(r, '자동 넘김 꺼짐').locked).toBe(true); expect(all(r, (n) => n.props.role === 'status')).toHaveLength(1); await tick(8000); expect(pos(r)[0]).toBe(1);
    click(r, '다음 연결 비추기'); await flush(); expect(pos(r)[0]).toBe(2);
    H.update(r, <Board data={d} lost={false} pollMs={POLL} onClose={() => {}} />); await flush(); await tick(1600); expect(pos(r)[0]).toBe(3); H.unmount(r);
  });
  it('움직임 줄이기가 처음부터 켜져 있으면 넘기지 않고, 조회가 와도 비추는 연결이 바뀌지 않는다', async () => {
    media.matches = true; const r = await open(usual(3)); const name = () => cmd(r).replace(/\d+(초|분) 전/, ''), before = name(); expect(button(r, '자동 넘김 꺼짐').locked).toBe(true); await tick(8000); expect(pos(r)[0]).toBe(1);
    H.update(r, <Board data={usual(3, { out: [{ e: 'e01', m: 'POST', path: '/bmstor-collect', failAgo: 100, err: 'x' }] })} lost={false} pollMs={POLL} onClose={() => {}} />); await flush();
    expect(name()).toBe(before); expect(pos(r)[0]).toBe(2); H.unmount(r); // 새 실패가 앞에 끼어들어 자리는 하나 밀리고 연결은 그대로다
  });
  it('움직임 줄이기 설정이면 넘기지 않는다 · 도중에 켜도 멈춘다', async () => {
    const r = await open(usual(3)); media.matches = true; media.on(); await flush(); await tick(8000); expect(pos(r)[0]).toBe(1);
    expect(all(r, (n) => n.props['data-cfl'] === 'root')[0].props.className).toContain('cfl-static'); H.unmount(r);
  });
  it('가려진 탭에서는 넘기지 않는다', async () => { const r = await open(usual(3)); document.hidden = true; await tick(8000); expect(pos(r)[0]).toBe(1); document.hidden = false; await tick(1600); expect(pos(r)[0]).toBe(2); H.unmount(r); });
  it('비추는 도중 새 자료가 와도 비추는 연결과 걸음 시계가 그대로다', async () => {
    const r = await open(usual(3)); await tick(1600); const before = cmd(r).replace(/\d+(초|분) 전/, ''); await tick(1000);
    H.update(r, <Board data={usual(3, { out: [{ e: 'e01', m: 'POST', path: '/bmstor-collect', failAgo: 100, err: 'x' }] })} lost={false} pollMs={POLL} onClose={() => {}} />); await flush();
    expect(cmd(r).replace(/\d+(초|분) 전/, '')).toBe(before); await tick(599); expect(cmd(r).replace(/\d+(초|분) 전/, '')).toBe(before); await tick(1); expect(cmd(r).replace(/\d+(초|분) 전/, '')).not.toBe(before); H.unmount(r);
  });
  it('고정한 연결이 자료에서 사라지면 고정을 푼다', async () => {
    const r = await open(usual(3)); click(r, all(r, (n) => 'aria-pressed' in n.props)[0]); await flush();
    H.update(r, <Board data={flow({ push: [{ e: 'e01', ep: '/inventory', ago: 50 * M }, { e: 'e02', ep: '/fleet', ago: 5 }] })} lost={false} pollMs={POLL} onClose={() => {}} />); await flush();
    expect(all(r, (n) => n.props['aria-pressed'] === true)).toHaveLength(0); await tick(1600); expect(pos(r)).toEqual([2, 2]); H.unmount(r);
  });
  it('사라졌던 연결이 다시 나타나도 고정이 저절로 되살아나지 않는다', async () => {
    const d = usual(3), up = (r, x) => H.update(r, <Board data={x} lost={false} pollMs={POLL} onClose={() => {}} />);
    const r = await open(d); click(r, '재생 멈춤'); await flush(); click(r, all(r, (n) => 'aria-pressed' in n.props)[0]); await flush(); expect(all(r, (n) => n.props['aria-pressed'] === true)).toHaveLength(1);
    up(r, flow({ push: [{ e: 'e01', ep: '/inventory', ago: 5 }] })); await flush(); up(r, d); await flush();
    expect(all(r, (n) => n.props['aria-pressed'] === true)).toHaveLength(0); H.unmount(r);
  });
  it('닫기 단추 · Esc 가 같은 일을 한다', async () => {
    const onClose = vi.fn(); const r = await open(usual(3), { onClose }); click(r, '닫기 (Esc)'); expect(onClose).toHaveBeenCalledTimes(1);
    for (const f of listeners.get('keydown')) f({ key: 'Escape', stopPropagation() {} }); expect(onClose).toHaveBeenCalledTimes(2); H.unmount(r);
  });
  it('떠나면 타이머 · 듣개 · 스크롤 잠금을 남기지 않는다', async () => {
    const r = await open(usual(3)); expect(body.style.overflow).toBe('hidden'); expect(vi.getTimerCount()).toBeGreaterThan(0);
    H.unmount(r); expect(vi.getTimerCount()).toBe(0); expect(body.style.overflow).toBe('auto'); expect([...listeners.values(), ...docOn.values()].every((s) => s.size === 0)).toBe(true); expect(docOn.has('focusin')).toBe(true); expect(media.on).toBe(null);
  });
  it('기록 없음 · 빈 응답에서도 열린다 — 넘길 것이 없으면 단추가 잠긴다', async () => {
    for (const d of [flow({}), {}]) { const r = await open(d); expect(button(r, '다음 연결 비추기').locked).toBe(true); expect(cmd(r)).toContain('비출 연결이 없습니다'); await tick(5000); H.unmount(r); }
  });
  it('PC 시계가 어긋나도 ‘N초 전’ 이 맞다 — 중앙이 응답 머리줄에 찍은 시각으로 세고, 묵은 응답은 묵은 대로 적는다', async () => {
    const server = (min) => noteServerTime({ headers: { get: () => String(Date.now() + min * M) } }), at = (ageMs, min) => ({ ...usual(3), generatedAt: Date.now() + min * M - ageMs });
    try {
      for (const min of [0, -20, 20]) { // 같은 시계 · PC 가 20분 빠름 · 20분 늦음
        server(min); let r = await open(at(1000, min)); expect(mid(r)).toMatch(/^조회 (방금|[0-2]초 전)/); H.unmount(r);
        r = await open(at(5 * M, min)); expect(mid(r)).toMatch(/^조회 5분 전/); await tick(3000); expect(mid(r)).toMatch(/^조회 5분 전/); H.unmount(r); // 첫 응답이 묵었어도 새 값이라 하지 않는다
      }
      const r = await open(at(1000, 20)); server(0); await tick(1000); expect(mid(r)).toMatch(/^조회 (방금|[0-2]초 전)/); H.unmount(r); // 도중에 PC 시계를 바로잡으면 다음 응답부터 따라간다
    } finally { server(0); }
  });
  it('엣지가 많으면 다시 그리기가 되풀이되지 않는다(1초에 몇 번 그리는지)', async () => {
    const r = await open(usual(56)); const a = r.renders; await tick(1000); expect(r.renders - a).toBeLessThanOrEqual(2); H.unmount(r);
  });
});

describe('상자를 잴 수 있을 때(가짜 상자)', () => {
  let frames, cancelled, held;
  const vp = (w, h) => ({ offsetWidth: w, offsetHeight: h, clientWidth: w, focus() {}, contains: () => false, getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }), querySelectorAll: (sel) => (sel === '[data-hold]' ? held : []) });
  const root = (r) => all(r, (n) => n.props['data-cfl'] === 'root')[0].props, names = (r) => all(r, (n) => n.props.className === 'cfl-ls-n').map((n) => [textOf(n), n.props.title]);
  beforeEach(() => {
    frames = []; cancelled = []; held = []; fake.names = null; fake.drawn = []; fake.cleared = 0; fake.boxes = (_, o) => ({ ...wide(3), twoCol: o.twoCol });
    vi.stubGlobal('requestAnimationFrame', (f) => { frames.push(f); return frames.length; }); vi.stubGlobal('cancelAnimationFrame', (i) => { cancelled.push(i); }); H.setHost(() => vp(1440, 900));
  });
  afterEach(() => { H.setHost(null); fake.boxes = null; });
  it('자동으로 넘기는 동안 빛이 흐르고, 멈추면 지우고 다음 그리기를 취소한다', async () => {
    const r = await open(usual(3)); expect(root(r).className).not.toMatch(/cfl-static|cfl-noflow/); expect(frames.length).toBeGreaterThan(0); const f = frames.at(-1); f(1000); expect(fake.drawn).toHaveLength(1);
    fake.cleared = 0; cancelled = []; const id = frames.length; click(r, '재생 멈춤'); await flush(); expect(root(r).className).toMatch(/cfl-static/); expect(root(r).className).toMatch(/cfl-noflow/); expect(fake.cleared).toBe(1); expect(cancelled).toEqual([id]); H.unmount(r);
  });
  it('판은 화면 폭에 맞춰 배율로 그린다', async () => { H.setHost(() => vp(1728, 1080)); const r = await open(usual(3)); expect(root(r).style.transform).toBe('scale(1.2)'); H.unmount(r); });
  it('상자가 잴 때마다 달라져도 다시 그리기가 끝난다(한 번에 정한 횟수까지)', async () => {
    let n = 0; fake.boxes = () => ({ ...wide(3), h: 572 + (n += 1) }); const r = await open(usual(3)); const first = n; expect(first).toBeGreaterThan(1); expect(first).toBeLessThan(20);
    await tick(1000); expect(n - first).toBeLessThan(20); H.unmount(r); // 1초 시계가 다시 재게 하되 그때도 끝난다
  });
  it('좁은 이름 칸에서는 줄인 이름을 보이고 전체 이름은 title 에 둔다', async () => {
    let r = await open(usual(3)); expect(names(r)[0]).toEqual(['Edge-e01', 'Edge-e01']); H.unmount(r);
    fake.names = { list: { 'Edge-e01': 6 }, log: {}, attn: {} }; r = await open(usual(3)); expect(names(r)[0][0]).toMatch(/…/); expect(names(r)[0][1]).toBe('Edge-e01'); H.unmount(r);
  });
  it('확인 칸 · 최근 통신 — 줄인 이름의 전체 글은 title 과 읽어 주는 글에 남는다', async () => {
    const row = (r) => all(r, (n) => n.type === 'button' && 'aria-pressed' in n.props), what = (r) => all(r, (n) => n.props['data-cfl'] === 'what').map((n) => n.props); let r = await open(usual(3)); const [w] = what(r), full = w.title;
    expect(full).toBe(w.children); expect(full.slice(0, w['data-n'])).toBe('Edge-e02'); expect(row(r)[0].props['aria-label']).toBe(undefined); H.unmount(r);
    fake.names = { list: {}, log: { 'Edge-e02': 5 }, attn: { [full]: 5 } }; r = await open(usual(3)); expect(what(r)[0].children).not.toBe(full); expect(what(r)[0].title).toBe(full); expect(row(r)[0].props['aria-label']).toContain(full); expect(row(r)[0].props['aria-label']).toContain('마지막 성공'); expect(row(r)[1].props['aria-label']).toBe(undefined);
    const lg = all(r, (n) => n.props['data-cfl'] === 'lgname').map((n) => [textOf(n), n.props.title]).filter(([, t]) => t === 'Edge-e02'); expect(lg.length).toBeGreaterThan(0); for (const [x] of lg) expect(x).toMatch(/…/); H.unmount(r);
  });
  it('조회 실패 띠 — 1초마다 바뀌는 경과는 알림에서 뺀다', async () => {
    const r = await open(usual(3), { lost: true }); const age = all(r, (n) => n.props['data-cfl'] === 'banner')[0].kids.flat().find((n) => n?.type === 'span'); expect(age.props['aria-live']).toBe('off'); expect(textOf(age)).toMatch(/전|방금/); H.unmount(r);
  });
  it('좁은 판에서만 칸 높이를 붙든다 — 중간 폭 · 넓은 판은 그때그때의 높이다 · 확인 칸은 줄 수가 바뀌면 다시 잰다', async () => {
    const box = () => ({ dataset: { hold: 'cmd' }, style: {}, getBoundingClientRect: () => ({ height: 40 }) });
    for (const [w, want] of [[400, '40px'], [820, undefined], [1440, undefined]]) { const b = box(); held = [b]; H.setHost(() => vp(w, 900)); const r = await open(usual(3)); expect(b.style.minHeight).toBe(want); expect(all(r, (n) => n.props['data-hold']).map((n) => n.props['data-hold']).sort()).toEqual(['attn:3/8/2', 'cards:3/8/2', 'cmd:3/8/2']); H.unmount(r); }
  });
  it('이름 칸이 잴 때마다 달라져도 다시 그리기가 끝난다', async () => { let n = 0; fake.names = () => ({ list: { 'Edge-e01': 4 + (n += 1) }, log: {}, attn: {} }); const r = await open(usual(3)); expect(n).toBeGreaterThan(1); expect(n).toBeLessThan(40); H.unmount(r); });
  it('머리줄의 다섯 수가 제 이름 옆에 있다', async () => {
    const d = usual(3); const r = await open(d); const t = d.totals; const sum = all(r, (n) => /^cfl-sm( |$)/.test(n.props.className || '')).map(textOf);
    expect(new Set([t.ok, t.skip, t.fail]).size).toBe(3); expect(sum).toEqual([`정상 ${t.ok}`, `낡음 ${t.stale}`, `✕ 실패 ${t.fail}`, `판정 안 함 ${t.skip}`, '기록 없는 엣지 0']); H.unmount(r);
  });
});
describe('초점 — 층이 있는 가짜 문서(판 205)', () => {
  let d, vp, inside, page, now, captured;
  const fire = (kind, o = {}) => { const e = { key: 'Tab', shiftKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...o }; for (const f of [...docOn.get(kind)]) f(e); return e; };
  const esc = () => { const e = { key: 'Escape', stopPropagation() {} }; for (const f of [...listeners.get('keydown')]) f(e); };
  beforeEach(() => {
    d = makeLayerDom({ w: 1440, h: 900 }); page = d.btn(d.body, [10, 10, 80, 20]); vp = d.box(205, [0, 0, 1440, 900], { offsetWidth: 1440, offsetHeight: 900, clientWidth: 1440, querySelectorAll: () => [] }); inside = [d.btn(vp, [1200, 10, 40, 20]), d.btn(vp, [1300, 10, 40, 20])];
    const old = document; captured = {}; Object.assign(d.doc, { hidden: false, addEventListener: (k, f, o) => { captured[k] = o; old.addEventListener(k, f, o); }, removeEventListener: old.removeEventListener }); d.body.style = body.style;
    vi.stubGlobal('document', d.doc); vi.stubGlobal('getComputedStyle', d.style); class HTMLElement { static [Symbol.hasInstance](x) { return x?.nodeType === 1; } } vi.stubGlobal('HTMLElement', HTMLElement);
    H.setHost(() => vp); now = () => d.doc.activeElement; page.focus();
  });
  afterEach(() => H.setHost(null));
  it('열면 판이 쥐고 닫으면 연 단추로 돌려준다 · 위층 창(원격 콘솔)이 쥐고 있으면 그대로 둔다', async () => {
    let r = await open(usual(3)); expect(now()).toBe(vp); H.unmount(r); expect(now()).toBe(page);
    r = await open(usual(3)); const field = d.btn(d.box(250, [900, 500, 500, 300]), [950, 550, 100, 20]); field.focus(); H.unmount(r); expect(now()).toBe(field);
  });
  it('뒤 화면이 받은 초점은 되가져온다 · 이름을 모르는 위층 창이 받은 초점은 뺏지 않는다', async () => {
    const r = await open(usual(3)); page.focus(); fire('focusin', { target: page }); expect(now()).toBe(vp);
    const field = d.btn(d.box(250, [900, 500, 500, 300]), [950, 550, 100, 20]); field.focus(); fire('focusin', { target: field }); await tick(3000); expect(now()).toBe(field); inside[0].focus(); fire('focusin', { target: inside[0] }); expect(now()).toBe(inside[0]); H.unmount(r);
  });
  it('쥔 단추가 잠기거나 사라지거나 위층에 가려지면 판이 쥔다 — 멀쩡하면 건드리지 않는다 · 위층이 판을 덮고 있으면 쪽으로 떨어진 초점을 끌어오지 않는다', async () => {
    const r = await open(usual(3)); inside[0].focus(); await tick(1000); expect(now()).toBe(inside[0]); inside[0].disabled = true; await tick(1000); expect(now()).toBe(vp);
    d.doc.activeElement = d.body; await tick(1000); expect(now()).toBe(vp); inside[1].focus(); const modal = d.box(1200); await tick(1000); expect(now()).toBe(vp); d.doc.activeElement = d.body; await tick(1000); expect(now()).toBe(d.body); d.remove(modal); await tick(1000); expect(now()).toBe(vp); H.unmount(r);
  });
  it('Tab 은 판과 위층만 돈다 — 판 밖(위층 창)에서 누른 Tab 도 받는다', async () => {
    const r = await open(usual(3)); expect(fire('keydown').defaultPrevented).toBe(true); expect(now()).toBe(inside[0]); fire('keydown'); expect(now()).toBe(inside[1]); fire('keydown'); expect(now()).toBe(inside[0]);
    const ok = d.btn(d.box(9999), [700, 400, 80, 20]); fire('keydown'); expect(now()).toBe(ok); fire('keydown'); expect(now()).toBe(ok); H.unmount(r);
  });
  it('위층 창에서 글자를 치는 동안의 ESC 는 관제판을 닫지 않는다 · 판이나 쪽이 쥐고 있으면 닫는다', async () => {
    const onClose = vi.fn(), r = await open(usual(3), { onClose }), field = d.btn(d.box(250, [900, 500, 500, 300]), [950, 550, 100, 20], { tag: 'input' }); field.focus(); fire('focusin', { target: field }); esc(); expect(onClose).not.toHaveBeenCalled();
    inside[0].focus(); fire('focusin', { target: inside[0] }); esc(); d.doc.activeElement = d.body; esc(); expect(onClose).toHaveBeenCalledTimes(2); H.unmount(r);
  });
  it('초점을 받지 않는 위층 창(원격 데스크톱 화면 · 콘솔 머리줄)을 누른 뒤의 ESC 도 그 창의 것이다 — 판을 다시 누르거나 그 창이 닫히면 판의 것이다', async () => {
    const onClose = vi.fn(), r = await open(usual(3), { onClose }), con = d.box(250, [900, 500, 500, 300]), rdp = d.btn(con, [910, 510, 400, 200], { focusable: false, tag: 'div', attrs: { tabindex: '0' } }), down = (target) => fire('pointerdown', { target });
    expect(captured.pointerdown).toBe(true); // 누름을 가로채는 창보다 먼저 들어야 한다
    down(rdp); esc(); await tick(3000); expect(now()).toBe(vp); fire('focusin', { target: vp }); esc(); expect(onClose).not.toHaveBeenCalled(); // 판이 초점을 되쥐어도 손은 콘솔에 있다
    down(vp); esc(); expect(onClose).toHaveBeenCalledTimes(1); down(rdp); esc(); expect(onClose).toHaveBeenCalledTimes(1); con.hidden = true; esc(); expect(onClose).toHaveBeenCalledTimes(2); con.hidden = false; esc(); expect(onClose).toHaveBeenCalledTimes(2);
    d.remove(con); esc(); expect(onClose).toHaveBeenCalledTimes(3); down(page); esc(); expect(onClose).toHaveBeenCalledTimes(4); H.unmount(r);
  });
  it('단추뿐인 위층(새 버전 알림 · 최소화한 콘솔 단추)에 손이 있으면 ESC 는 판의 것이다 — 아무 일도 하지 않는 ESC 를 만들지 않는다', async () => {
    const onClose = vi.fn(), r = await open(usual(3), { onClose }), x = d.btn(d.box(400, [1100, 700, 300, 60]), [1350, 710, 20, 20]); x.focus(); fire('focusin', { target: x }); esc(); fire('pointerdown', { target: x }); esc(); expect(onClose).toHaveBeenCalledTimes(2); H.unmount(r);
  });
  it('누른 단추가 사라져도(콘솔의 ‘접속’ · 세션 탭의 ✕) 창이 남아 있으면 ESC 는 그 창의 것이다 · 창이 사라지면 판의 것이다', async () => {
    const onClose = vi.fn(), r = await open(usual(3), { onClose }), con = d.box(250, [900, 500, 500, 300]), go = d.btn(con, [950, 700, 60, 20]); d.btn(con, [910, 510, 400, 180], { focusable: false, tag: 'div', attrs: { tabindex: '0' } });
    fire('pointerdown', { target: go }); go.focus(); fire('focusin', { target: go }); d.remove(go); await tick(3000); expect(now()).toBe(vp); fire('focusin', { target: vp }); esc(); expect(onClose).not.toHaveBeenCalled();
    d.remove(con); esc(); expect(onClose).toHaveBeenCalledTimes(1); H.unmount(r);
  });
  it('안쪽 층(콘솔 머리줄의 z-index)이 아니라 창 전체로 본다 · 아래층 창의 입력칸은 손이 아니다', async () => {
    const onClose = vi.fn(), r = await open(usual(3), { onClose }), con = d.box(250, [900, 500, 500, 300]), bar = d.btn(con, [900, 500, 500, 30], { z: 3, focusable: false, tabIndex: -1 }); d.btn(con, [950, 550, 100, 20], { tag: 'input' });
    fire('pointerdown', { target: bar }); esc(); expect(onClose).not.toHaveBeenCalled(); d.remove(con);
    const low = d.btn(d.box(40, [0, 0, 200, 900]), [10, 50, 100, 20], { tag: 'input' }); low.focus(); fire('focusin', { target: low }); expect(now()).toBe(vp); esc(); expect(onClose).toHaveBeenCalledTimes(1); H.unmount(r);
  });
  it('위층 창이 판을 통째로 덮고 있으면(로그인 만료 경고 · 최대화한 콘솔) ESC 가 보이지 않는 판을 닫지 않는다 — 작은 창이 한가운데 떠 있는 것은 덮인 것이 아니다', async () => {
    const onClose = vi.fn(), r = await open(usual(3), { onClose }), small = d.box(250, [420, 250, 600, 400]); esc(); expect(onClose).toHaveBeenCalledTimes(1); d.remove(small);
    const warn = d.box(9999); esc(); expect(onClose).toHaveBeenCalledTimes(1); d.remove(warn); esc(); expect(onClose).toHaveBeenCalledTimes(2); H.unmount(r);
  });
  it('연 단추가 그 사이 사라졌으면 닫을 때 초점을 주지 않는다', async () => { const r = await open(usual(3)), n = page.focused; d.remove(page); H.unmount(r); expect(page.focused).toBe(n); });
});
describe('여닫기 — 지도에서 실제로 눌러 본다', () => {
  let loc, clockNow;
  const moved = () => { for (const f of listeners.get('hashchange') || []) f(); }, go = (hash) => { loc.hash = hash; moved(); };
  beforeEach(() => {
    let h = '#/tools/data-flow'; const log = []; clockNow = 5000; vi.stubGlobal('performance', { now: () => clockNow });
    loc = { get hash() { return h; }, set hash(v) { h = v; window.history.state = null; log.push(['push', v]); }, replace(v) { h = v; log.push(['replace', v]); }, log };
    for (const k of ['localStorage', 'sessionStorage']) vi.stubGlobal(k, { getItem: () => null, setItem() {}, removeItem() {} });
    // 기록 한 칸의 표(state) — 주소를 새로 쌓으면 비고, 뒤로 가면 앞 칸이 된다
    window.location = loc; window.history = { state: null, replaceState(s) { this.state = s; }, back() { log.push(['back']); } }; answer.data = usual(3); answer.error = null;
  });
  const shown = (r) => all(r, (n) => n.props['data-cfl'] === 'root').length;
  it('단추 → 주소가 바뀌고 관제판이 열린다 · 닫으면 연 자리로 돌아간다(같은 주소가 두 번 쌓이지 않는다)', async () => {
    const r = H.mount(<DataFlow />); await flush(); expect(shown(r)).toBe(0);
    click(r, /관제판으로 보기/); expect(loc.log).toEqual([['push', '#/tools/data-flow/live']]); moved(); await flush(); expect(shown(r)).toBe(1);
    loc.log.length = 0; click(r, '닫기 (Esc)'); expect(loc.log).toEqual([['back']]); go('#/tools/data-flow'); await flush(); expect(shown(r)).toBe(0); H.unmount(r); expect(listeners.get('hashchange').size).toBe(0);
  });
  it('닫기를 이어 눌러도 한 번만 뒤로 간다(지도를 지나쳐 다른 화면으로 가지 않는다) · 주소가 바뀌면 다시 닫을 수 있다 · 뒤로 가지 못했으면 1초 뒤 다시 눌린다', async () => {
    const r = H.mount(<DataFlow />); await flush(); const openIt = async () => { click(r, /관제판으로 보기/); moved(); await flush(); loc.log.length = 0; }; await openIt(); const b = button(r, '닫기 (Esc)');
    click(r, b); click(r, b); for (const f of [...listeners.get('keydown')]) f({ key: 'Escape', stopPropagation() {} }); expect(loc.log).toEqual([['back']]); go('#/tools/data-flow'); await flush(); await openIt(); click(r, '닫기 (Esc)'); expect(loc.log).toEqual([['back']]);
    clockNow += 1001; click(r, '닫기 (Esc)'); expect(loc.log).toEqual([['back'], ['back']]); go('#/tools/data-flow'); await flush(); H.unmount(r);
  });
  it('주소로 바로 들어왔으면 닫을 때 주소를 바꿔 끼운다 — 앞자리가 지도가 아니다', async () => {
    go('#/tools/data-flow/live'); loc.log.length = 0; const r = H.mount(<DataFlow />); await flush(); click(r, '닫기 (Esc)'); expect(loc.log).toEqual([['replace', '#/tools/data-flow']]); H.unmount(r);
  });
  it('주소로 바로 열린다 · 다른 하위 주소에서는 열리지 않는다 · 자료가 오기 전에는 열지 않는다', async () => {
    loc.hash = '#/tools/data-flow/live'; let r = H.mount(<DataFlow />); await flush(); expect(shown(r)).toBe(1); H.unmount(r);
    loc.hash = '#/tools/data-flow/other'; r = H.mount(<DataFlow />); await flush(); expect(shown(r)).toBe(0); H.unmount(r);
    loc.hash = '#/tools/data-flow/live'; answer.data = null; r = H.mount(<DataFlow />); await flush(); expect(shown(r)).toBe(0); H.unmount(r);
  });
  it('첫 응답이 늦게 와도 중앙 시계로 센다(PC 가 20분 빠르다)', async () => {
    loc.hash = '#/tools/data-flow/live'; answer.data = null; const r = H.mount(<DataFlow />); await flush(); const at = Date.now() - 20 * M; noteServerTime({ headers: { get: () => String(at) } });
    try { answer.data = { ...usual(3), generatedAt: at }; H.update(r, <DataFlow />); await flush(); expect(mid(r)).toMatch(/^조회 (방금|[0-2]초 전)/); H.unmount(r); } finally { noteServerTime({ headers: { get: () => String(Date.now()) } }); }
  });
  it('조회가 실패하면 관제판에 직전 값과 함께 알린다', async () => {
    loc.hash = '#/tools/data-flow/live'; answer.error = '시간이 초과되었습니다'; const r = H.mount(<DataFlow />); await flush(); expect(all(r, (n) => n.props['data-cfl'] === 'banner')).toHaveLength(1); H.unmount(r);
  });
});
describe('들어가는 곳(DataFlow.jsx) — 소스 대조', () => {
  const src = stripComments(fs.readFileSync(new URL('../DataFlow.jsx', import.meta.url), 'utf8'));
  it('지도가 받은 응답을 그대로 넘긴다 — 관제판이 따로 조회하지 않는다', () => {
    expect(src).toMatch(/\{live && <CollectFlowBoard data=\{data\} lost=\{!!error\} pollMs=\{POLL_MS\} onClose=\{closeBoard\} \/>\}/);
    expect(src).toMatch(/usePolling\([^;]*POLL_MS/);
    for (const f of ['CollectFlowBoard.jsx', 'boardModel.js', 'boardView.js']) expect(stripComments(fs.readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'))).not.toMatch(/\bfetch\(|\bapi\.|usePolling/);
  });
});
void React;

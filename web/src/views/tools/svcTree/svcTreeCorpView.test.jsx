/**
 * 서비스 인벤토리 — 법인별로 나눠 보기의 **그린 결과**(시안 README 12절, 결정 47 ~ 60). 계산은 svcTreeCorp.test.js 가 고정하고, 여기서는 그 값이 화면의 어느 칸에 어떤 글로 놓이는지 본다.
 *   브라우저 없이 그린다(react-dom/server) — 누름 · 초점 · 스크롤은 Chromium 으로 본다.
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from './svcTreeText.js';
import { corpLayout, liveSel, corpAbove, findQuery, csvQuery, deviceRange, emptyText, carrySel, corpSegments } from './svcTreeCorp.js';
import { CorpList, CorpButton } from './CorpPicker.jsx';
import { Summary } from './Summary.jsx';
import { TreeBody, rowBelow, rowTops, windowOf } from './TreeBody.jsx';
import { DeviceTable, Panel } from './Panel.jsx';

// 상세 화면 링크는 누를 때에야 vCenter 를 쓴다 — 어느 vCenter 를 넘겼는지 보이게 바꿔 그린다
vi.mock('../../../components/ui.jsx', async (orig) => ({ ...(await orig()), VmLink: ({ name, vcenterId, vmId }) => React.createElement('a', { 'data-vc': vcenterId, 'data-id': vmId }, name) }));

const h = React.createElement; const html = (c, p) => renderToStaticMarkup(h(c, p)); const text = (s) => s.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); const no = () => {};
const st = (vm, b = 0) => ({ v: [vm, vm * 2, 0, vm * 1024, 0, vm * 10, 0, vm * 5, 0, 1], o: 0, on: vm, b }); const { idOf: id, corpIdOf: C } = T;
const V = (vc, vm, o = {}) => ({ vc, name: `vcenter-${vc}`, state: 'ok', mode: 'list', hid: [0, 0, 0], s: st(vm, o.b), rows: [{ k: 'f:1', p: '', d: 1, n: 'A.Platform', s: st(o.f ?? vm, o.b) }], ...o });
const make = (corps, extra = {}) => { const vcs = corps.flatMap((c) => c[1]); const sum = (l, own) => { if (own) return own; const ok = l.filter((v) => v.state === 'ok'); return st(ok.reduce((a, v) => a + v.s.v[0], 0), ok.reduce((a, v) => a + v.s.b, 0)); };
  const list = corps.map(([name, l, own], i) => ({ id: name ? `c${i}` : '*none', name, label: name ? `${name} 법인` : '법인 미지정', ...(name ? {} : { none: true }), vcs: l.map((v) => v.vc), s: sum(l, own) }));
  return { vcs, total: st(list.reduce((a, g) => a + g.s.v[0], 0), list.reduce((a, g) => a + g.s.b, 0)), corps: { list, ...extra } }; };
const DATA = make([['KR', [V('kr1', 40, { b: 3, f: 10 }), V('kr2', 20)]], ['US', [V('us1', 30, { b: 1 })]], ['', [V('lab', 10)]]]);

describe('고르기 목록 · 단추(결정 50 · 51)', () => {
  const list = (data, pick, o = {}) => html(CorpList, { data, lay: corpLayout(data, pick), view: 'all', off: true, narrow: false, onPick: no, onClose: no, ...o }); const opts = (s) => [...s.matchAll(/<button[^>]*role="option"[^>]*aria-selected="(\w+)"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => [m[1], text(m[2])]);
  it('맨 위는 전체 법인, 그 아래 법인마다 이름 · vCenter 수 · 수 — 고른 줄만 aria-selected', () => {
    expect(opts(list(DATA, null))).toEqual([['true', '전체 법인 법인 2곳 · vCenter 4곳 100 VM'], ['false', 'KR 법인 vCenter 2곳 60 VM'], ['false', 'US 법인 vCenter 1곳 30 VM'], ['false', '법인 미지정 vCenter 1곳 10 VM']]);
    expect(opts(list(DATA, 'c1')).map((x) => x[0])).toEqual(['false', 'false', 'true', 'false']); expect(opts(list(DATA, null, { view: 'bm' })).map((x) => x[1].split('곳 ').at(-1))).toEqual(['물리 4', '물리 3', '물리 1', '물리 0']);
    const s = list(DATA, null); expect(s).toContain('role="dialog"'); expect(s).toContain('aria-label="법인 고르기"'); expect(s).not.toContain('<input');
  });
  it("못 읽은 곳은 수가 '—' · 노란 글, 좁은 화면은 그 줄에서만 vCenter 수를 뺀다", () => {
    const d = make([['KR', [V('a', 4), V('b', 4, { state: 'unread' })]], ['US', [V('c', 4, { state: 'unread' })]], ['EU', [V('e', 2)]]]); expect(opts(list(d, null)).slice(1).map((x) => x[1])).toEqual(['KR 법인 vCenter 2곳 1곳 읽지 못함 4 VM', 'US 법인 vCenter 1곳 읽지 못함 —', 'EU 법인 vCenter 1곳 2 VM']);
    expect(opts(list(d, null, { narrow: true })).slice(1).map((x) => x[1])).toEqual(['KR 법인 1곳 읽지 못함 4 VM', 'US 법인 읽지 못함 —', 'EU 법인 vCenter 1곳 2 VM']);
    expect(opts(list(make([['A', [V('a', 1, { state: 'unread' })]], ['B', [V('b', 1, { state: 'unread' })]]]), null))[0][1]).toBe('전체 법인 법인 2곳 · vCenter 2곳 —');
  });
  it('찾기 칸은 법인이 아홉 곳부터(미지정은 세지 않는다) · vCenter 가 없는 법인 수는 서버가 준 때만', () => {
    const many = (n) => make([...Array.from({ length: n }, (_, i) => [`N${i}`, [V(`v${i}`, 1)]]), ['', [V('x', 1)]]]); expect(list(many(8), null)).not.toContain('<input'); expect(list(many(9), null)).toContain('placeholder="법인 이름 찾기"');
    expect(text(list({ ...DATA, corps: { ...DATA.corps, empty: 3 } }, null))).toContain('순서는 포탈의 법인 표시 순서입니다. vCenter 가 없는 법인 3곳은 목록에 없습니다.'); expect(list(DATA, null)).not.toContain('목록에 없습니다');
  });
  it('단추 — 전체면 하나, 고르면 이름과 ✕, 법인 하나뿐이면 이름만, 묶지 않으면 없다', () => {
    const b = (d, pick) => html(CorpButton, { lay: corpLayout(d, pick), open: false, onOpen: no, onPick: no }); const all = b(DATA, null); expect(text(all)).toBe('전체 법인'); expect(all.match(/<button/g)).toHaveLength(1); expect(all).toContain('aria-haspopup="dialog"'); expect(all).toContain('aria-label="법인 고르기 — 지금 전체 법인"');
    const one = b(DATA, 'c1'); expect(text(one)).toBe('US 법인'); expect(one).toContain('aria-label="전체 법인으로 돌아가기"'); const only = b(make([['KR', [V('a', 1)]]]), null); expect(text(only)).toBe('KR 법인'); expect(only).not.toContain('<button'); expect(b(make([['', [V('a', 1)]]]), null)).toBe('');
  });
});

describe('위 요약(결정 50 · 55 · 58)', () => {
  const sum = (data, pick, o = {}) => { const lay = corpLayout(data, pick); return html(Summary, { data, lay, total: T.statOf(lay.total, { view: o.view || 'all', off: true }), view: 'all', off: true, extras: [], narrow: false, busy: false, onPick: no, ...o }); }; const bar = (s) => s.match(/role="img" aria-label="([^"]*)"/)?.[1] || '';
  it('전체면 법인별 막대 · 한 법인이면 그 법인의 수와 vCenter 별 막대', () => {
    const a = sum(DATA, null); expect(text(a)).toContain('전체 법인 들어간 자원 · vCenter 4곳 100 VM 4 물리 서버'); expect(bar(a)).toBe('법인별 VM 수 — KR 법인 60대(60%) · US 법인 30대(30%) · 법인 미지정 10대(10%)');
    const k = sum(DATA, 'c0'); expect(text(k)).toContain('KR 법인 들어간 자원 · vCenter 2곳 60 VM 3 물리 서버'); expect(bar(k)).toBe('vCenter 별 VM 수 — vcenter-kr1 40대(67%) · vcenter-kr2 20대(33%)'); expect(bar(sum(DATA, null, { view: 'bm' }))).toBe('법인별 물리 서버 수 — KR 법인 3대(75%) · US 법인 1대(25%)');
  });
  it('추가 자료의 제목은 지금 범위의 이름 — 한 법인의 값에 전체라고 적지 않는다', () => { const x = T.shownExtras(['cpu'], 'all'); expect(text(sum(DATA, null, { extras: x }))).toContain('추가 자료 · 전체'); const k = text(sum(DATA, 'c0', { extras: x })); expect(k).toContain('추가 자료 · KR 법인'); expect(k).not.toContain('추가 자료 · 전체'); });
  it("하나도 못 읽은 법인을 고르면 수는 모두 '—' 이고 막대가 없다 — 읽은 다른 vCenter 의 장비가 그 폴더에 있어도", () => {
    const d = make([['KR', [V('a', 5, { t: [3, 0, 0] })]], ['US', [V('b', 9, { state: 'unread', t: [2, 0, 0] })], st(2)], ['EU', [V('e', 1)]]]); const s = sum(d, 'c1'); expect(text(s)).toContain('vCenter 0곳 vCenter 1곳 읽지 못함 — 합계에서 빠졌습니다 — VM — 물리 서버'); expect(bar(s)).toBe(''); expect(s).not.toContain('svt-leg');
    const all = corpSegments(corpLayout(d, null).tree, 'all', true); expect(all.segs.map((x) => [x.name, x.n])).toEqual([['KR 법인', 5], ['US 법인', 2], ['EU 법인', 1]]); expect(all.total, '막대의 합 = 전체 합계').toBe(d.total.v[0]);
  });
  it('법인 묶음을 못 읽음 · 법인 하나뿐', () => { const u = text(sum({ ...DATA, corps: { list: [], unread: true } }, 'c0')); expect(u).toContain('법인 묶음을 읽지 못해 vCenter 로만 보입니다'); expect(u).not.toContain('전체 법인'); expect(text(sum(make([['KR', [V('a', 1)]]]), null))).toMatch(/^KR 법인 들어간 자원 · vCenter 1곳/); });
});

describe('트리의 줄(결정 48 · 54 · 58)', () => {
  const body = (data, opened, o = {}) => { const lay = corpLayout(data, null); const tree = T.indexTree({ vcs: lay.vcs }, lay.tree); const view = o.view || 'all'; const cols = T.columnsOf({ view, extras: [], narrow: !!o.narrow }); const total = T.countOf(T.statOf(lay.total, { view, off: true }), view); const rows = T.visibleRows(tree, { opened: new Set(opened), view });
    return html(TreeBody, { rows, tree, cols, sel: '', total, view, off: true, narrow: false, rowH: 34, width: 1344, minWidth: 700, hxRef: { current: null }, onSelect: no, onToggle: no, found: null, empty: '', keep: '', busy: false, ...o }); }; const share = (s) => [...s.matchAll(/상위에서 차지하는 비중\([^)]*\) ([^"]*)"/g)].map((m) => m[1]);
  it('비중 — 법인은 전체 대비, vCenter 는 그 법인 대비, 폴더는 바로 위 줄 대비', () => { expect(share(body(DATA, [C('c0'), id('kr1', '')]))).toEqual(['60%', '67%', '25%', '33%', '30%', '10%']); });
  it("하나도 못 읽은 법인 줄은 모든 칸이 '—' · 비중 막대 없음 · 까닭은 법인으로", () => {
    const s = body(make([['KR', [V('a', 4, { state: 'unread' }), V('b', 4, { state: 'unread' })]], ['US', [V('c', 4)]]]), []); const row = s.slice(s.indexOf('KR 법인'), s.indexOf('US 법인')); expect(text(row).match(/—/g)).toHaveLength(5); expect(row).toContain('이 법인의 지금 값을 알 수 없습니다'); expect(share(row)).toEqual([]); expect(text(row)).toContain('vCenter 2곳 모두 읽지 못함');
  });
  it('합친 줄의 수는 법인 소계 — 고르기 목록 · 위 요약과 같다(못 읽는 vCenter 의 장비가 이 폴더에 있어도)', () => {
    const d = make([['KR', [V('a', 5, { b: 1, t: [3, 0, 0] })], st(3, 0)], ['US', [V('c', 4)]]]); const lay = corpLayout(d, null); const n = T.indexTree({ vcs: lay.vcs }, lay.tree).nodes.get(id('a', '')); expect(T.statOf(n.s, { view: 'all', off: true })).toMatchObject({ vm: 3, bm: 0 }); expect(share(body(d, []))).toEqual(['43%', '57%']);
    expect(T.indexTree({ vcs: lay.vcs }, null).nodes.get(id('a', '')).s, '묶지 않으면 vCenter 줄의 수 그대로').toBe(d.vcs[0].s);
  });
  it('합친 줄 — 이름은 법인 · 옅은 vCenter 이름 · 마우스를 올리면 둘 다 · 폴더 정보가 없으면 그 글도', () => { const s = body(make([['KR', [V('a', 1, { mode: 'path' })]], ['US', [V('c', 4)]]]), []); expect(text(s)).toContain('KR 법인 vcenter-a / vm VM 이 든 폴더만'); expect(s).toContain('title="KR 법인 · vcenter-a"'); });
  it('못 읽음 글은 옆에 들어가면 옆에, 모자라면 줄 아래 · 좁은 화면의 뺀 폴더 글은 늘 줄 아래', () => {
    const lay = corpLayout(make([['KR', [V('a', 1), V('b', 1, { state: 'unread' })]], ['US', [V('c', 1, { hid: [1, 2, 0] })]]]), null); const tree = T.indexTree({ vcs: lay.vcs }, lay.tree); const at = (x) => tree.nodes.get(x); const G = { grouped: true }; const kr = at(C('c0')); const us = at(id('c', ''));
    expect(rowBelow(kr, { ...G, room: 600 })).toBe(false); expect(rowBelow(kr, { ...G, room: 200 })).toBe(true); expect(rowBelow(us, { ...G, room: 600 })).toBe(false); expect(rowBelow(us, { ...G, room: 600, narrow: true })).toBe(true); expect(rowBelow(at(id('c', 'f:1')), { ...G, room: 10 })).toBe(false); expect(rowBelow({ ...us, hid: 0, root: { ...us.root, hid: [0, 0, 0] } }, { ...G, room: 10 })).toBe(false);
    const b = at(id('b', '')); let w = 100; while (rowBelow({ ...b, d: 0 }, { ...G, room: w })) w += 1; expect(rowBelow(b, { ...G, room: w }), '들여쓴 만큼 자리가 준다').toBe(true); expect(rowBelow(b, { ...G, room: w + 25 })).toBe(false);
    const s = body(make([['KR', [V('a', 1), V('b', 1, { state: 'unread' })]], ['US', [V('c', 1)]]]), []); expect(s).not.toContain('svt-hidl');
  });
});

describe('줄이 아주 많을 때의 자리', () => {
  const lay = corpLayout(make([['KR', [V('a', 1), V('b', 1, { state: 'unread' })]], ['US', [V('c', 1, { hid: [1, 2, 0] })]], ['', [V('d', 1, { hid: [1, 2, 0] })]]]), null); const tree = T.indexTree({ vcs: lay.vcs }, lay.tree); const rows = T.visibleRows(tree, { opened: new Set([C('c0'), C('*none')]) });
  it('줄 아래 글이 붙은 줄은 그만큼 높다 — 법인 줄 18 · vCenter 줄 15px', () => { expect(rows.map((r) => r.n.n)).toEqual(['KR 법인', 'vcenter-a', 'vcenter-b', 'US 법인', '법인 미지정', 'vcenter-d']); expect(rowTops(rows, 36, { grouped: true, narrow: true, room: 120 })).toEqual([0, 54, 90, 141, 195, 231, 282]); expect(rowTops(rows, 34, { grouped: true, room: 900 })).toEqual([0, 34, 68, 102, 136, 170, 204]); expect(rowTops([], 34, {})).toEqual([0]); });
  it('높이는 모양 규칙과 같다', () => { const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'svcTree.css'), 'utf8'); const line = css.match(/\n\.svt-hidl \{([^}]*)\}/)[1]; const hh = Number(line.match(/height: (\d+)px/)[1]); expect(hh + Number(line.match(/margin-top: (-?\d+)px/)[1])).toBe(15); expect(hh + Number(css.match(/\n\.svt-hidl\.cp \{ margin-top: (-?\d+)px/)[1])).toBe(18); });
  it('보이는 곳의 새 값은 갱신 함수 밖에서 한 번만 만든다 — 안에서 만들면 스크롤 직후에 펼 때 다시 그리기가 끝없이 되풀이되어 화면이 오류로 바뀐다(v3.122.0 까지의 결함 · 브라우저에서 재현)', () => {
    const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'TreeBody.jsx'), 'utf8'); const calls = [...src.matchAll(/setWin\(\((\w+)\) => ([^;]*)\);/g)]; expect(calls).toHaveLength(1); expect(calls[0][2], '갱신 함수는 화면을 읽지도, 새 객체를 만들지도 않는다').not.toMatch(/[{}]|el\./); expect(calls[0][2]).toMatch(/\? w : next\)$/);
  });
  it('보이는 곳과 위아래 16줄 — 처음 · 가운데 · 끝을 넘어서도 빈 구간이 없다', () => { const tops = Array.from({ length: 501 }, (_, i) => i * 34); expect(windowOf(tops, 0, 300)).toEqual([0, 25]); expect(windowOf(tops, 3400, 340)).toEqual([84, 127]); expect(windowOf(tops, 1e6, 300)).toEqual([484, 500]); expect(windowOf([0], 0, 300)).toEqual([0, 0]); });
});

describe('고른 줄 이어 가기', () => {
  const two = T.indexTree({ vcs: DATA.vcs }, corpLayout(DATA, null).tree); const less = make([['KR', [V('kr1', 40)]], ['US', [V('us1', 30), V('kr2', 20)]]]); const one = T.indexTree({ vcs: less.vcs }, corpLayout(less, null).tree);
  it('법인의 vCenter 가 하나로 줄어 합친 줄이 되어도 고른 것이 풀리지 않는다', () => { expect(one.nodes.has(C('c0'))).toBe(false); expect(liveSel(one, C('c0'))).toBe(id('kr1', '')); expect(liveSel(two, C('c0'))).toBe(C('c0')); expect(liveSel(one, C('gone'))).toBe(C('gone')); expect(liveSel(one, id('kr1', 'f:1'))).toBe(id('kr1', 'f:1')); expect(liveSel(null, 'x')).toBe('x'); expect(liveSel(T.indexTree(DATA), C('c0'))).toBe(C('c0')); expect(carrySel(one, liveSel(one, C('c0')), corpLayout(less, null).groups[0])).toBe(id('kr1', '')); });
  it('고른 줄 위의 법인 줄 — 합친 줄 · 법인 줄 자신 · 묶지 않은 트리에는 없다', () => { expect(corpAbove(two, id('kr1', 'f:1'))).toBe(C('c0')); expect(corpAbove(two, id('kr1', ''))).toBe(C('c0')); expect(corpAbove(two, C('c0'))).toBe(''); expect(corpAbove(two, id('us1', 'f:1'))).toBe(''); expect(corpAbove(two, '')).toBe(''); expect(corpAbove(T.indexTree(DATA), id('kr1', 'f:1'))).toBe(''); expect(corpAbove(null, 'x')).toBe(''); });
});

describe('요청의 범위 — 찾기 · CSV · 장비가 고른 법인을 보낸다(결정 57)', () => {
  it('찾기 · CSV', () => { expect(findQuery({ q: 'db', view: 'vm', off: false, corp: 'c1' })).toEqual({ q: 'db', view: 'vm', off: 0, corp: 'c1' }); expect(findQuery({ q: 'db', view: 'all', off: true, corp: '' }).corp).toBe(undefined); expect(csvQuery({ view: 'bm', off: true, corp: '*none' })).toBe('view=bm&off=1&corp=*none'); expect(csvQuery({ view: 'all', off: false, corp: 'a&b' })).toBe('view=all&off=0&corp=a%26b'); expect(csvQuery({ view: 'all', off: true, corp: '' })).toBe('view=all&off=1'); });
  it('장비 — 법인 줄과 합친 줄은 법인으로, 나머지는 vCenter · 폴더로', () => { const lay = corpLayout(DATA, null); const t = T.indexTree({ vcs: lay.vcs }, lay.tree); const r = (x) => deviceRange(t.nodes.get(x)); expect(r(C('c0'))).toEqual({ corp: 'c0' }); expect(r(id('us1', ''))).toEqual({ corp: 'c1' }); expect(r(id('kr1', ''))).toEqual({ vc: 'kr1', k: '' }); expect(r(id('us1', 'f:1'))).toEqual({ vc: 'us1', k: 'f:1' }); });
  it("맞는 것이 없을 때 — 법인 이름 · 장비 이름을 못 찾았으면 '없다' 고 하지 않는다", () => { expect(emptyText('x', 'KR 법인', false)).toBe('KR 법인에는 ‘x’ 에 맞는 서비스 · VM · 서버가 없습니다'); expect(emptyText('x', '', false)).toBe('‘x’ 에 맞는 서비스 · VM · 서버가 없습니다'); expect(emptyText('x', 'KR 법인', true)).toBe('KR 법인에는 ‘x’ 에 맞는 폴더가 없습니다 — 장비 이름은 찾지 못했습니다'); });
  it('본 화면이 그 함수들에 지금 고른 법인을 넣는다', () => {
    const m = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'Main.jsx'), 'utf8'); expect(m).toContain('findQuery({ q: word, view, off, corp })'); expect(m).toContain('csvQuery({ view, off, corp })'); expect(m).toMatch(/hitKey = `\$\{view\}\|\$\{off \? 1 : 0\}\|\$\{corp\}\|\$\{word\}`/); expect(m).toContain("statOf(lay.total, {"); expect(m).toContain('indexTree({ vcs: lay.vcs }, lay.tree)');
    expect(m).toContain("useStored('corp'"); expect(m).toContain('carrySel(tree, liveSel(tree, c.sel), g)'); expect(m).toContain('emptyText(word, lay.cur?.label, missed)'); expect(m).toContain('[word, view, corp]'); expect(m).toContain('scope={corp}');
    const p = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'Panel.jsx'), 'utf8'); expect(p).toMatch(/fetchJson\(`\$\{API\}\/devices`, \{ corp, vc, k, view,/); expect(p).toContain('= deviceRange(node)'); expect(p).toMatch(/corp=\{!!g\}/);
  });
});

describe("아래 칸 — 제목과 장비 표(결정 56)", () => {
  const rows = [{ key: 'a', t: 'vm', n: 'srv-1', vn: 'vcenter-kr1', vc: 'kr2', id: 'kr2:vm-1', f: 'A.Platform', os: 'Rocky', st: 'on', vcpu: 2, mem: 1024, disk: 10, host: 'esx' }, { key: 'b', t: 'bm', n: 'bm-1', vn: 'vcenter-kr2', f: 'B.Data', os: 'R760', st: 'ok' }]; const tbl = (o) => html(DeviceTable, { data: { rows }, vc: 'kr1', corp: true, view: 'all', extras: [], got: [], fail: false, q: '', narrow: false, ...o });
  const heads = (s) => [...s.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => text(m[1])); const cells = (s) => [...s.slice(s.indexOf('<tbody')).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => text(c[1])));
  it("법인 줄을 골랐을 때만 'vCenter' 칸이 폴더 앞에 — 제목과 줄의 칸이 같은 자리", () => {
    const s = tbl(); const i = heads(s).indexOf('vCenter'); expect(heads(s)[i + 1]).toBe('폴더'); for (const [n, r] of cells(s).entries()) { expect(r).toHaveLength(heads(s).length); expect([r[i], r[i + 1]]).toEqual([rows[n].vn, rows[n].f]); }
    const b = tbl({ view: 'bm', data: { rows: [rows[1]] } }); expect(heads(b)).toEqual(['이름', '상태', 'vCenter', '폴더', '모델']); expect(cells(b)).toEqual([['bm-1', '정상', 'vcenter-kr2', 'B.Data', 'R760']]); expect(heads(tbl({ corp: false }))).not.toContain('vCenter'); expect(cells(tbl({ corp: false }))[0]).toHaveLength(9);
  });
  it('상세 화면은 놓인 폴더의 vCenter 가 아니라 원래 vCenter 로 — 줄에 적혀 있지 않으면 고른 vCenter', () => { expect(tbl()).toContain('<a data-vc="kr2" data-id="kr2:vm-1">srv-1</a>'); expect(tbl({ corp: false, data: { rows: [{ ...rows[0], vc: undefined }] } })).toContain('data-vc="kr1"'); });
  it('좁은 화면은 그 칸만큼 넓어진다', () => { const w = (o) => Number(tbl({ narrow: true, ...o }).match(/min-width:(\d+)px/)[1]); expect(w({}) - w({ corp: false })).toBe(120); });
  const panel = (data, sel, o = {}) => { const lay = corpLayout(data, null); const tree = T.indexTree({ vcs: lay.vcs }, lay.tree); const node = tree.nodes.get(sel); return text(html(Panel, { tree, rev: '1', node, st: T.statOf(node.s, { view: 'all', off: true }), view: 'all', off: true, extras: [], extraKey: '', nonce: 0, q: '', narrow: false, folded: false, onFold: no, onRefresh: no, busy: false, height: 332, panelRef: { current: null }, ...o })); };
  it('제목 옆 글 — 법인은 vCenter 수, 합친 줄은 vCenter 이름 · 하위 폴더 수', () => { expect(panel(DATA, C('c0'))).toMatch(/^KR 법인 vCenter 2곳 · 하위 폴더 2개 포함/); expect(panel(DATA, id('us1', ''))).toMatch(/^US 법인 vcenter-us1 · 하위 폴더 1개 포함/); expect(panel(DATA, id('kr1', ''))).toMatch(/^vcenter-kr1 \/ vm KR 법인 › vcenter-kr1/); });
  it("일부만 읽었으면 그 글과 읽은 곳의 수, 전부 못 읽었으면 '—' 와 법인의 글 · 합친 줄은 vCenter 의 글", () => {
    const d = make([['KR', [V('a', 4), V('b', 4, { state: 'unread' })]], ['US', [V('c', 4, { state: 'unread' }), V('e', 4, { state: 'unread' })]], ['EU', [V('f', 4, { state: 'unread' })]]]); expect(panel(d, C('c0'))).toMatch(/^KR 법인 vCenter 2곳 중 1곳 읽지 못함 vCenter 2곳/); expect(panel(d, C('c0'))).toContain('VM 4 켜짐 4');
    const u = panel(d, C('c1')); expect(u).toMatch(/^US 법인 vCenter 2곳 모두 읽지 못함 vCenter 2곳/); expect(u).toContain('이 법인의 vCenter 를 하나도 읽지 못해 지금 값을 알 수 없습니다'); expect(panel(d, id('f', ''))).toContain('이 vCenter 를 읽지 못해 지금 값을 알 수 없습니다');
  });
});

describe('순위 · 정렬 · 화면 틀', () => {
  it('VM 수가 같은 법인은 법인 표시 순서가 앞서고, 이름 정렬에서 합친 줄은 법인 이름으로', () => {
    const d = make([['나', [V('a', 5)]], ['가', [V('z', 5)]], ['다', [V('m', 5), V('n', 0)]]]); const lay = corpLayout(d, null); expect(lay.groups.map((g) => g.rank)).toEqual([0, 1, 2]); const t = T.indexTree({ vcs: lay.vcs }, lay.tree); expect(T.visibleRows(t, { opened: new Set(), sort: { k: 'name', dir: 'asc' } }).map((r) => r.n.n)).toEqual(['가 법인', '나 법인', '다 법인']);
  });
  it('단추 때문에 머리 글이 한 줄 내려가도 화면 틀은 그대로 — 트리가 그만큼 준다. 두 줄부터는 봐 주지 않는다', () => {
    const base = { avail: 900, head: 340 }; expect(T.frameOf(base)).toMatchObject({ stacked: false, panelH: 332 }); expect(T.frameOf({ ...base, head: 361 }).stacked).toBe(true); expect(T.frameOf({ ...base, head: 361, wrap: 21 })).toMatchObject({ stacked: false, panelH: 332 }); expect(T.frameOf({ ...base, head: 382, wrap: T.wrapOf({ grid: 120, cell: 120, label: 70, one: 26 }) }).stacked).toBe(true);
    expect(T.wrapOf({ grid: 99, cell: 99, label: 47, one: 26 }), '머리 글이 내려감').toBe(21); expect(T.wrapOf({ grid: 89, cell: 78, label: 26, one: 26 }), '막대 이름표가 접힘').toBe(11); expect(T.wrapOf({ grid: 78, cell: 78, label: 26, one: 26 })).toBe(0); expect(T.wrapOf({ grid: 120, cell: 120, label: 70, one: 26 })).toBe(24); expect(T.wrapOf({ grid: 99, cell: 99, label: 40, one: 0 }), '단추가 없는 포탈은 지금 그대로').toBe(0); expect(T.wrapOf()).toBe(0);
  });
});

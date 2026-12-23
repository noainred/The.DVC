/**
 * 서비스 인벤토리 — 법인별로 나눠 보기(시안 docs/design/svc-inventory-vcenter-tree/Corp*.dc.html · README 12절, 결정 47 ~ 60)의 화면 쪽 계산과 글.
 *   어느 vCenter 가 어느 법인인가 · 소계 · 가림 · 범위는 서버 시험(svcTreeCore · svcTreeRoutes)이 고정한다.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from './svcTreeText.js';
import { corpName } from './svcSetText.js';
import { corpLayout, corpSegments, carrySel, CORP_GRAY, PICK_FIND_AT } from './svcTreeCorp.js';
import { treeMinWidth, indentOf, rowText, sideFits, nameEdge } from './TreeBody.jsx';
import { corpLabel, NO_CORP_TEXT } from '../../../../../server/src/svctree/corps.js';

const st = (vm, b = 0, off = 0) => ({ v: [vm, vm * 2, 0, vm * 1024, 0, vm * 10, 0, vm * 5, 0, 1], o: off ? [off, off * 2, 0, off * 1024, 0, off * 10, 0, off * 5, 0, 0] : 0, on: vm - off, b });
const R = (k, p, d, n, vm, b = 0) => ({ k, p, d, n, s: st(vm, b) });
const V = (vc, vm, o = {}) => ({ vc, name: `vcenter-${vc}`, state: 'ok', mode: 'list', hid: [0, 0, 0], s: st(vm, o.b || 0, o.off || 0), rows: [R('f:1', '', 1, 'A.Platform', vm, o.b || 0), R('f:2', 'f:1', 2, 'Jump_Host', 1)], ...(o.state ? { state: o.state } : {}), ...(o.hid ? { hid: o.hid } : {}) });
const add = (list) => { const ok = list.filter((v) => v.state === 'ok'); const n = (f) => ok.reduce((a, v) => a + f(v), 0); return st(n((v) => v.s.v[0]), n((v) => v.s.b), n((v) => (v.s.o ? v.s.o[0] : 0))); };
/** corps = [[이름, vCenter 들]] — 이름 '' 이면 '법인 미지정' */
const make = (corps, extra = {}) => { const vcs = corps.flatMap((c) => c[1]); return { vcs, total: add(vcs), corps: { list: corps.map(([name, list], i) => ({ id: name ? `c${i}` : '*none', name, label: name ? corpLabel(name) : NO_CORP_TEXT, ...(name ? {} : { none: true }), vcs: list.map((v) => v.vc), s: add(list) })), ...extra } }; };
const DATA = make([['KR', [V('kr1', 40, { b: 2 }), V('kr2', 20)]], ['US', [V('us1', 30, { b: 5, hid: [1, 21, 0] })]], ['EU', [V('eu1', 90), V('eu2', 5)]], ['', [V('lab', 200)]]]);
const treeOf = (data, pick) => { const lay = corpLayout(data, pick); return { lay, tree: T.indexTree({ vcs: lay.vcs }, lay.tree) }; };
const names = (rows) => rows.map((r) => r.n.n);

describe('묶음 — 언제 묶고 무엇을 고르나(결정 47 ~ 53 · 59)', () => {
  it('둘 이상일 때만 묶는다 · 하나뿐이면 그 이름만 · 미지정뿐이거나 없으면 지금 화면 그대로', () => {
    const many = corpLayout(DATA, null); expect(many).toMatchObject({ grouped: true, cur: null, only: null, unread: false, empty: 0 }); expect(many.tree).toHaveLength(4); expect(many.vcs).toHaveLength(6);
    const one = corpLayout(make([['KR', [V('kr1', 4)]]]), 'c0'); expect(one).toMatchObject({ grouped: false, cur: null, tree: null }); expect(one.only.label).toBe('KR 법인');
    for (const d of [make([['', [V('a', 1), V('b', 2)]]]), { vcs: [V('a', 1)], total: st(1) }, { vcs: [], corps: { list: [] } }, null]) expect(corpLayout(d, 'c0')).toMatchObject({ grouped: false, cur: null, only: null, tree: null, unread: false });
  });
  it('고른 법인 — 범위와 합계가 그 법인 것 · 목록에 없는 기억은 전체로 보인다', () => {
    const k = corpLayout(DATA, 'c0'); expect(k.cur.name).toBe('KR'); expect(k.vcs.map((v) => v.vc)).toEqual(['kr1', 'kr2']); expect(k.total).toBe(DATA.corps.list[0].s); expect(k.tree).toBe(null);
    expect(corpLayout(DATA, '*none').vcs.map((v) => v.vc)).toEqual(['lab']); expect(corpLayout(DATA, 'gone')).toMatchObject({ cur: null, grouped: true }); expect(corpLayout(DATA, 'gone').total).toBe(DATA.total);
  });
  it('법인 묶음을 읽지 못하면 묶지 않고 그 사실만 알린다', () => { expect(corpLayout({ ...DATA, corps: { list: [], unread: true } }, 'c0')).toMatchObject({ grouped: false, only: null, cur: null, tree: null, unread: true }); });
  it('vCenter 가 없는 법인 수는 서버가 준 때만', () => { expect(corpLayout(make([['KR', [V('a', 1)]], ['US', [V('b', 1)]]], { empty: 3 }), null).empty).toBe(3); });
  it('색은 VM 이 많은 순위대로 — 미지정은 수가 가장 많아도 회색 · 맨 끝, 꺼진 VM 을 빼도 색은 그대로', () => {
    const g = corpLayout(DATA, null).groups; expect(g.map((x) => x.rank)).toEqual([1, 2, 0, Number.MAX_SAFE_INTEGER]); expect(g.map((x) => x.color)).toEqual([T.VC_COLORS[1], T.VC_COLORS[2], T.VC_COLORS[0], CORP_GRAY]);
    const off = make([['A', [V('a', 50, { off: 45 })]], ['B', [V('b', 40)]]]); expect(corpSegments(corpLayout(off, null).tree, 'all', false).segs.map((s) => [s.name, s.n])).toEqual([['A 법인', 5], ['B 법인', 40]]);
  });
  it('찾기 칸은 법인 아홉 곳부터', () => { expect(PICK_FIND_AT).toBe(9); });
});

describe('못 읽은 vCenter(결정 58) — 0 으로 적지 않고 줄에 말한다', () => {
  const g = (...list) => corpLayout(make([['X', list], ['Y', [V('y', 1)]]]), null).groups[0];
  it('일부 · 전부 · 하나뿐 · 까닭이 섞임', () => {
    const bad = (vc, state = 'unread') => V(vc, 7, { state });
    expect(g(V('a', 1), bad('b'), V('c', 1))).toMatchObject({ lost: 'vCenter 3곳 중 1곳 읽지 못함', short: '1곳 읽지 못함', off: '', okN: 2, merged: false });
    expect(g(bad('a'), bad('b'))).toMatchObject({ lost: 'vCenter 2곳 모두 읽지 못함', short: '읽지 못함', off: 'unread', okN: 0 });
    expect(g(bad('a'))).toMatchObject({ lost: '읽지 못함', short: '읽지 못함', off: 'unread', merged: true }); expect(g(bad('a', 'disabled'))).toMatchObject({ lost: '수집 꺼짐', off: 'disabled' });
    expect(g(V('a', 1), bad('b'), bad('c', 'pending'))).toMatchObject({ lost: 'vCenter 3곳 중 2곳 값 없음', short: '2곳 값 없음', off: '' }); expect(g(bad('b'), bad('c', 'pending'))).toMatchObject({ short: '값 없음', off: 'mixed' });
    expect(g(V('a', 1), V('b', 1))).toMatchObject({ lost: '', short: '', off: '' });
  });
  it('전부 못 읽은 법인은 막대에서 빠지고, 줄의 수는 정렬에서도 값이 없는 것으로 친다', () => {
    const { lay, tree } = treeOf(make([['A', [V('a', 9, { state: 'unread' }), V('b', 9, { state: 'unread' })]], ['B', [V('c', 3)]], ['C', [V('d', 8)]]])); expect(corpSegments(lay.tree, 'all', true).segs.map((s) => s.name)).toEqual(['C 법인', 'B 법인']);
    const rows = (dir) => names(T.visibleRows(tree, { opened: new Set(), sort: { k: 'vm', dir } })); expect(rows('asc')).toEqual(['B 법인', 'C 법인', 'A 법인']); expect(rows('desc')).toEqual(['C 법인', 'B 법인', 'A 법인']); expect(tree.nodes.get(T.corpIdOf('c0')).off).toBe('unread');
  });
});

describe('트리 — 법인 › vCenter › 폴더(결정 48 · 49 · 54)', () => {
  const { tree } = treeOf(DATA); const id = T.idOf; const C = T.corpIdOf;
  it('vCenter 가 하나뿐인 법인은 한 줄로 합치고, 미지정은 하나여도 합치지 않는다', () => {
    expect(tree.grouped).toBe(true); expect(tree.roots).toEqual([C('c0'), id('us1', ''), C('c2'), C('*none')]);
    expect(tree.nodes.get(id('us1', ''))).toMatchObject({ n: 'US 법인', vcn: 'vcenter-us1', d: 0, p: '' }); expect(tree.nodes.get(id('us1', '')).root.vc).toBe('us1'); expect(tree.nodes.get(id('us1', 'f:2'))).toMatchObject({ d: 2, lv: 2 });
    expect(tree.nodes.get(id('kr1', ''))).toMatchObject({ n: 'vcenter-kr1', d: 1, p: C('c0'), hollow: true }); expect(tree.nodes.get(id('kr1', 'f:2'))).toMatchObject({ d: 3, lv: 2 }); expect(tree.kids.get(C('*none'))).toEqual([id('lab', '')]);
    const c = tree.nodes.get(C('c0')); expect(c).toMatchObject({ vc: '', k: '', n: 'KR 법인', off: '' }); expect(c.root).toBe(undefined); expect(c.color).toBe(tree.nodes.get(id('kr1', 'f:1')).color);
  });
  it('처음에는 법인 줄만 · 편 만큼만 · 색인의 줄 수', () => {
    expect(names(T.visibleRows(tree, { opened: new Set() }))).toEqual(['KR 법인', 'US 법인', 'EU 법인', '법인 미지정']); expect(names(T.visibleRows(tree, { opened: new Set([C('c0'), id('us1', '')]) }))).toEqual(['KR 법인', 'vcenter-kr1', 'vcenter-kr2', 'US 법인', 'A.Platform', 'EU 법인', '법인 미지정']);
  });
  it('경로는 셋을 모두 · 하위 폴더 수에 vCenter 줄은 넣지 않는다', () => {
    expect(T.pathOf(tree, id('us1', 'f:2'))).toEqual(['US 법인', 'vcenter-us1', 'A.Platform', 'Jump_Host']); expect(T.pathOf(tree, id('kr1', 'f:1'))).toEqual(['KR 법인', 'vcenter-kr1', 'A.Platform']); expect(T.descendants(tree, C('c0'))).toBe(4); expect(T.descendants(tree, id('us1', ''))).toBe(2);
  });
  it("정렬해도 '법인 미지정' 은 맨 아래(결정 53)", () => {
    for (const k of ['vm', 'name', 'bm']) for (const dir of ['asc', 'desc']) expect(names(T.visibleRows(tree, { opened: new Set(), sort: { k, dir } })).at(-1), `${k} ${dir}`).toBe('법인 미지정');
    expect(names(T.visibleRows(tree, { opened: new Set(), sort: { k: 'vm', dir: 'desc' } }))).toEqual(['EU 법인', 'KR 법인', 'US 법인', '법인 미지정']);
  });
  it("'물리 서버만' — 물리 서버가 없는 법인 · vCenter 줄은 남고 폴더는 든 것만", () => { expect(names(T.visibleRows(tree, { opened: new Set([C('c0'), id('kr1', ''), id('kr2', ''), C('c2')]), view: 'bm' }))).toEqual(['KR 법인', 'vcenter-kr1', 'A.Platform', 'vcenter-kr2', 'US 법인', 'EU 법인', 'vcenter-eu1', 'vcenter-eu2', '법인 미지정']); });
  it('찾기 — 법인 이름은 찾지 않고, 합친 줄은 옅게 적힌 vCenter 이름으로(결정 57)', () => {
    const find = (q, hits) => names(T.visibleRows(tree, { opened: new Set(), found: T.searchTree(tree, q, hits) })); expect(find('KR 법인')).toEqual([]); expect(find('미지정')).toEqual([]); expect(find('us1')).toEqual(['US 법인']); expect(find('kr2')).toEqual(['KR 법인', 'vcenter-kr2']);
    expect(find('없는말', [['eu2', 'f:2', 1]])).toEqual(['EU 법인', 'vcenter-eu2', 'A.Platform', 'Jump_Host']);
  });
  it('묶지 않으면 지금까지와 같은 색인이다', () => { const flat = T.indexTree(DATA); expect(flat.grouped).toBe(false); expect(flat.roots).toEqual(DATA.vcs.map((v) => id(v.vc, ''))); const n = flat.nodes.get(id('kr1', '')); expect(n).toMatchObject({ d: 0, p: '', n: 'vcenter-kr1' }); expect(n.hollow || n.corp || n.vcn).toBe(undefined); });
});

describe('위 막대(결정 55)', () => {
  it('넷까지는 이름표 전부, 넘으면 많은 셋 + 외 N곳 + 법인 미지정(수에 넣지 않는다)', () => {
    const four = corpSegments(corpLayout(DATA, null).tree, 'all', true); expect(four.segs.map((s) => s.name)).toEqual(['EU 법인', 'KR 법인', 'US 법인', '법인 미지정']); expect(four).toMatchObject({ more: 0, tail: '', total: 385 }); expect(four.legend).toHaveLength(4);
    const big = make([...[5, 60, 30, 20, 10, 8].map((n, i) => [`C${i}`, [V(`v${i}`, n)]]), ['', [V('x', 500)]]]); const b = corpSegments(corpLayout(big, null).tree, 'all', true);
    expect(b.legend.map((s) => s.name)).toEqual(['C1 법인', 'C2 법인', 'C3 법인']); expect(b).toMatchObject({ more: 3, tail: '법인 미지정' }); expect(b.segs.at(-1)).toMatchObject({ name: '법인 미지정', color: CORP_GRAY }); expect(b.segs.map((s) => s.color).slice(0, 4)).toEqual([...T.VC_COLORS.slice(0, 3), T.VC_COLORS[0]]);
    expect(corpSegments(corpLayout(make(big.corps.list.slice(0, 5).map((g) => [g.name, big.vcs.filter((v) => g.vcs.includes(v.vc))])), null).tree, 'all', true)).toMatchObject({ more: 2, tail: '' });
  });
  it("'물리 서버만' 이면 크기만 그 수로 바뀌고 순서 · 색은 VM 순위 그대로, 0 인 법인은 조각이 없다", () => { const b = corpSegments(corpLayout(DATA, null).tree, 'bm', true); expect(b.segs.map((s) => [s.name, s.n, s.text, s.color])).toEqual([['KR 법인', 2, '29%', T.VC_COLORS[1]], ['US 법인', 5, '71%', T.VC_COLORS[2]]]); });
  it('아주 작은 조각은 <1%', () => { const b = corpSegments(corpLayout(make([['A', [V('a', 1000)]], ['B', [V('b', 1)]]]), null).tree, 'all', true); expect(b.segs.map((s) => s.text)).toEqual(['100%', '<1%']); });
});

describe('법인을 바꿀 때 고른 줄(결정 56 의 세부)', () => {
  const { lay, tree } = treeOf(DATA); const [kr, us] = lay.groups; const id = T.idOf;
  it('새 범위 안이면 그대로 · 합친 줄은 그 vCenter 줄로 이어 간다 · 법인 줄이거나 밖이면 비운다 · 전체로 돌아가면 그대로', () => {
    expect(carrySel(tree, id('kr1', 'f:1'), kr)).toBe(id('kr1', 'f:1')); expect(carrySel(tree, id('us1', ''), us)).toBe(id('us1', '')); expect(carrySel(tree, T.corpIdOf('c0'), kr)).toBe(''); expect(carrySel(tree, id('eu1', 'f:1'), kr)).toBe('');
    expect(carrySel(tree, id('kr1', 'f:1'), null)).toBe(id('kr1', 'f:1')); expect(carrySel(tree, '', kr)).toBe(''); expect(carrySel(null, id('kr1', ''), kr)).toBe('');
    const one = T.indexTree({ vcs: us.list }, null); expect(one.nodes.has(carrySel(tree, id('us1', ''), us))).toBe(true);
  });
});

describe('줄의 글과 자리(화면 C1 · C3 · C4)', () => {
  const { tree } = treeOf(make([['KR', [V('kr1', 4), V('kr2', 4, { state: 'unread' })]], ['US', [V('us1', 30, { hid: [1, 21, 3] })]], ['EU', [V('eu1', 9, { state: 'unread' })]], ['AP', [V('ap1', 1), V('ap2', 1)]]])); const at = (x) => tree.nodes.get(x); const id = T.idOf; const C = T.corpIdOf; const G = { grouped: true };
  it('넓은 화면 — 법인은 vCenter 수(못 읽음 글이 있으면 그 글이 대신), 합친 줄은 vCenter 이름', () => {
    expect(rowText(at(C('c3')), G)).toMatchObject({ label: 'AP 법인', sub: 'vCenter 2곳', warn: '', hid: '' }); expect(rowText(at(C('c0')), G)).toMatchObject({ sub: '', warn: 'vCenter 2곳 중 1곳 읽지 못함' });
    expect(rowText(at(id('us1', '')), G)).toMatchObject({ label: 'US 법인', sub: 'vcenter-us1 / vm', hid: '뺀 폴더 1 · VM 21', hidT: '뺀 폴더 1 · VM 21 · 물리 서버 3' }); expect(rowText(at(id('eu1', '')), G)).toMatchObject({ sub: 'vcenter-eu1 / vm', warn: '읽지 못함', hid: '' });
    expect(rowText(at(id('kr2', '')), G)).toMatchObject({ label: 'vcenter-kr2 / vm', warn: '읽지 못함', sub: '' }); expect(rowText(at(id('us1', '')), { ...G, view: 'bm' }).hid).toBe('뺀 폴더 1 · 물리 서버 3'); expect(rowText(at(id('us1', 'f:1')), G)).toMatchObject({ label: 'A.Platform', sub: '', warn: '', hid: '' });
  });
  it("좁은 화면 — 법인 줄에 옅은 글이 없고, 묶였을 때만 vCenter 줄의 ' / vm' 을 뺀다", () => { const N = { ...G, narrow: true }; expect(rowText(at(C('c3')), N).sub).toBe(''); expect(rowText(at(id('us1', '')), N).sub).toBe(''); expect(rowText(at(id('kr1', '')), N).label).toBe('vcenter-kr1'); expect(rowText(T.indexTree(DATA).nodes.get(id('kr1', '')), { narrow: true }).label).toBe('vcenter-kr1 / vm'); });
  it('곁글은 다 들어갈 때만 옆에 — 폭이 넉넉하면 참, 모자라면 거짓', () => { const t = rowText(at(id('us1', '')), G); expect(sideFits(t, { room: 500, ...G, corp: true })).toBe(true); expect(sideFits(t, { room: 240, ...G, corp: true })).toBe(false); expect(sideFits({ label: 'a' }, { room: 60 })).toBe(true); });
  it('들여쓰기 — 좁은 화면에서 묶였을 때만 11px', () => { expect([indentOf(false, false), indentOf(false, true), indentOf(true, false), indentOf(true, true)]).toEqual([25, 25, 15, 11]); });
  it('추가 자료를 모두 켜도 본문 1344px · 법인 › vCenter › 3단계 폴더까지 옆으로 밀지 않는다', () => { const cols = T.columnsOf({ view: 'all', extras: T.shownExtras(T.EXTRA_DEFS.map((d) => d.k), 'all') }); expect(treeMinWidth(cols, 4, false, true)).toBeLessThanOrEqual(1344 - 4 - 10); });
  it('가장 깊은 줄에도 이름의 최소 폭이 남는다(묶였을 때)', () => { for (const narrow of [false, true]) for (let d = 0; d <= 33; d += 1) { const cols = [{ w: 60 }, { w: 80 }]; expect(nameEdge(cols, treeMinWidth(cols, d, narrow, true), narrow, 1000).end - (narrow ? 0 : 6) - 20 - d * indentOf(narrow, true)).toBeGreaterThanOrEqual(96); } });
});

describe('시안 · 서버와 같은 글', () => {
  const here = path.dirname(fileURLToPath(import.meta.url)); const root = path.resolve(here, '../../../../..'); const read = (f) => fs.readFileSync(path.join(here, f), 'utf8');
  const board = (n) => fs.readFileSync(path.join(root, 'docs/design/svc-inventory-vcenter-tree', `${n}.dc.html`), 'utf8').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
  const src = ['Main.jsx', 'Panel.jsx', 'Summary.jsx', 'TreeBody.jsx', 'CorpPicker.jsx', 'svcTreeCorp.js', 'svcTreeText.js'].map(read).join('\n');
  it.each([
    ['CorpTree', ['전체 법인', '들어간 자원 · vCenter ']], ['CorpPick', ['법인 이름 찾기', '순서는 포탈의 법인 표시 순서입니다.', '곳은 목록에 없습니다.']],
    ['CorpCases', ['법인 묶음을 읽지 못해 vCenter 로만 보입니다', '— 합계에서 빠졌습니다', '에 맞는 서비스 · VM · 서버가 없습니다', '읽지 못함']], ['CorpNarrow', ['전체 법인', '순서는 포탈의 법인 표시 순서입니다.']],
  ])('%s', (name, list) => { const b = board(name); for (const t of list) { expect(b, `시안 ${name}: ${t}`).toContain(t); expect(src, `화면: ${t}`).toContain(t); } });
  it('시안의 줄 글이 계산과 같다', () => { const c = board('CorpCases'); for (const t of ['vCenter 3곳 중 1곳 읽지 못함', 'vCenter 2곳 모두 읽지 못함']) expect(c).toContain(t); expect(board('CorpTree')).toContain('외 4곳 · 법인 미지정'); });
  it('법인 이름의 규칙은 서버와 같다', () => { for (const n of ['US-East', 'US-East 법인', '한국법인', '법인', '법인 A']) expect(corpName(n), n).toBe(corpLabel(n)); });
  it("장비 표 — 법인 줄을 골랐을 때만 'vCenter' 칸이 폴더 칸 바로 앞에, 그 순서 · 폭은 시안 그대로", () => {
    const raw = fs.readFileSync(path.join(root, 'docs/design/svc-inventory-vcenter-tree/CorpTree.dc.html'), 'utf8'); const head = raw.match(/<table class="t[^"]*"[\s\S]*?<\/thead>/)[0]; const th = [...head.matchAll(/<th\b([^>]*)>([\s\S]*?)<\/th>/g)].map((m) => [m[2].replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, '').replace(/\d+$/, '').trim(), Number(m[1].match(/width:\s*(\d+)%/)?.[1])]);
    const p = read('Panel.jsx'); const cols = [...p.slice(p.indexOf('const COLS ='), p.indexOf('];', p.indexOf('const COLS ='))).matchAll(/\['(\w+)', '([^']+)'/g)].map((m) => [m[1], m[2]]).flatMap((c) => (c[0] === 'f' ? [['vn', 'vCenter'], c] : [c]));
    const w = Object.fromEntries([...p.match(/cbase: \{([^}]*)\}/)[1].matchAll(/(\w+): (\d+)/g)].map((m) => [m[1], Number(m[2])])); expect(th.map((x) => x[0])).toEqual(cols.map((c) => c[1])); expect(th.map((x) => x[1])).toEqual(cols.map((c) => w[c[0]]));
    for (const k of ['cbase', 'cxt', 'cbm']) expect([...p.match(new RegExp(`${k}: \\{([^}]*)\\}`))[1].matchAll(/: (\d+)/g)].reduce((a, m) => a + Number(m[1]), 0), k).toBeLessThanOrEqual(100); expect(p).toContain("c[0] === 'f' ? [['vn', 'vCenter'], c] : [c]");
  });
  it('정렬 — vCenter 칸은 이름 순, 빈 값은 뒤', () => { const rows = [{ key: 1, vn: 'b' }, { key: 2, vn: '' }, { key: 3, vn: 'a' }]; expect(T.sortDeviceRows(rows, { k: 'vn', dir: 'asc' }).map((r) => r.key)).toEqual([3, 1, 2]); });
});

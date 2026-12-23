/**
 * 서비스 인벤토리 — 법인별로 나눠 보기(시안 docs/design/svc-inventory-vcenter-tree/Corp*.dc.html · README 12절, 결정 47 ~ 60)의 화면 쪽 계산과 글. 좌우로 나눈 화면(14절)에서도 그대로 쓰는 것만.
 *   어느 vCenter 가 어느 법인인가 · 소계 · 가림 · 범위는 서버 시험(svcTreeCore · svcTreeRoutes)이 고정한다.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from './svcTreeText.js';
import { corpName } from './svcSetText.js';
import { corpLayout, carrySel, CORP_GRAY, PICK_FIND_AT } from './svcTreeCorp.js';
import { targetOf, segsOf, barLabel, rowTitle } from './svcTreeSplit.js';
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
/** 아무것도 고르지 않은 오른쪽 칸의 막대 */
const barOf = (data, view = 'all', off = true) => { const { lay, tree } = treeOf(data); return segsOf(targetOf({ data, lay, tree, view, off }), { view, off }); };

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
    const off = make([['A', [V('a', 50, { off: 45 })]], ['B', [V('b', 40)]]]); const c = (x) => Object.fromEntries(barOf(off, 'all', x).segs.map((s) => [s.name, [s.n, s.color]])); expect(c(true)).toEqual({ 'A 법인': [50, T.VC_COLORS[0]], 'B 법인': [40, T.VC_COLORS[1]] }); expect(c(false)).toEqual({ 'A 법인': [5, T.VC_COLORS[0]], 'B 법인': [40, T.VC_COLORS[1]] });
  });
  it('찾기 칸은 법인 아홉 곳부터', () => { expect(PICK_FIND_AT).toBe(9); });
});

describe('못 읽은 vCenter(결정 58) — 0 으로 적지 않고 줄에 말한다', () => {
  const g = (...list) => corpLayout(make([['X', list], ['Y', [V('y', 1)]]]), null).groups[0];
  it('일부 · 전부 · 하나뿐 · 까닭이 섞임', () => {
    const bad = (vc, state = 'unread') => V(vc, 7, { state });
    expect(g(V('a', 1), bad('b'), V('c', 1))).toMatchObject({ lost: 'vCenter 3곳 중 1곳 읽지 못함', short: '1곳 읽지 못함', off: '', okN: 2, merged: false });
    expect(g(bad('a'), bad('b'))).toMatchObject({ lost: 'vCenter 2곳 모두 읽지 못함', short: '읽지 못함', off: 'unread', okN: 0 });
    expect(g(bad('a')), '읽지 못한 법인은 한 줄로 합치지 않는다 — 어느 vCenter 인지 아래 줄로 보인다(시안 SplitUnread)').toMatchObject({ lost: '읽지 못함', short: '읽지 못함', off: 'unread', merged: false }); expect(g(V('a', 1)).merged).toBe(true); expect(g(bad('a', 'disabled'))).toMatchObject({ lost: '수집 꺼짐', off: 'disabled' });
    expect(g(V('a', 1), bad('b'), bad('c', 'pending'))).toMatchObject({ lost: 'vCenter 3곳 중 2곳 값 없음', short: '2곳 값 없음', off: '' }); expect(g(bad('b'), bad('c', 'pending'))).toMatchObject({ short: '값 없음', off: 'mixed' });
    expect(g(V('a', 1), V('b', 1))).toMatchObject({ lost: '', short: '', off: '' });
  });
  it('전부 못 읽은 법인은 막대에 없고, 줄에는 표시가 남는다', () => {
    const d = make([['A', [V('a', 9, { state: 'unread' }), V('b', 9, { state: 'unread' })]], ['B', [V('c', 3)]], ['C', [V('d', 8)]]]); expect(barOf(d).segs.map((s) => s.name)).toEqual(['C 법인', 'B 법인']); const { tree } = treeOf(d); expect(tree.nodes.get(T.corpIdOf('c0')).off).toBe('unread'); expect(names(T.visibleRows(tree, { opened: new Set() }))).toEqual(['A 법인', 'B 법인', 'C 법인']);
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
  it("'물리 서버만' — 물리 서버가 없는 법인 · vCenter 줄은 남고 폴더는 든 것만", () => { expect(names(T.visibleRows(tree, { opened: new Set([C('c0'), id('kr1', ''), id('kr2', ''), C('c2')]), view: 'bm' }))).toEqual(['KR 법인', 'vcenter-kr1', 'A.Platform', 'vcenter-kr2', 'US 법인', 'EU 법인', 'vcenter-eu1', 'vcenter-eu2', '법인 미지정']); });
  it('찾기 — 법인 이름은 찾지 않고, 합친 줄은 옅게 적힌 vCenter 이름으로(결정 57)', () => { const find = (q) => T.searchTree(tree, q).map((n) => n.n); expect(find('KR 법인')).toEqual([]); expect(find('미지정')).toEqual([]); expect(find('us1')).toEqual(['US 법인']); expect(find('kr2')).toEqual(['vcenter-kr2']); });
  it('묶지 않으면 지금까지와 같은 색인이다', () => { const flat = T.indexTree(DATA); expect(flat.grouped).toBe(false); expect(flat.roots).toEqual(DATA.vcs.map((v) => id(v.vc, ''))); const n = flat.nodes.get(id('kr1', '')); expect(n).toMatchObject({ d: 0, p: '', n: 'vcenter-kr1' }); expect(n.hollow || n.corp || n.vcn).toBe(undefined); });
});

describe('비중 막대 — 법인(결정 55 · 69)', () => {
  it('많은 순 · 법인 미지정은 수가 많아도 맨 끝 · 회색 — 합하면 전체다', () => {
    const b = barOf(DATA); expect(b.segs.map((s) => s.name)).toEqual(['EU 법인', 'KR 법인', 'US 법인', '법인 미지정']); expect(b.total).toBe(385); expect(b.segs.reduce((a, s) => a + s.n, 0)).toBe(385); expect(b.segs.at(-1).color).toBe(CORP_GRAY); expect(b.more).toBe(0); expect(b.segs.map((s) => s.go)).toEqual([T.corpIdOf('c2'), T.corpIdOf('c0'), T.idOf('us1', ''), T.corpIdOf('*none')].map((sel) => ({ sel })));
  });
  it('이름표는 다섯까지 · 나머지는 외 N곳, 조각은 많은 열둘까지 따로 그리고 나머지는 한 조각으로(시안 SplitAll)', () => {
    const many = (n) => barOf(make(Array.from({ length: n }, (_, i) => [`C${i}`, [V(`v${i}`, 100 - i)]]))); const five = many(5); expect(five.legend).toHaveLength(5); expect(five.more).toBe(0); const b = many(20); expect(b.segs).toHaveLength(13); expect(b.segs.at(-1)).toMatchObject({ id: '*more', name: '나머지', go: null }); expect(b.legend.map((s) => s.name)).toEqual(['C0 법인', 'C1 법인', 'C2 법인', 'C3 법인', 'C4 법인']); expect(b.more).toBe(15);
    expect(b.segs.reduce((a, s) => a + s.n, 0)).toBe(b.total); expect(many(13).segs.map((s) => s.id)).not.toContain('*more'); for (let i = 1; i < 13; i += 1) expect(b.segs[i].color).not.toBe(b.segs[i - 1].color);
  });
  it("'물리 서버만' 이면 크기만 그 수로 — 색은 VM 순위 그대로 · 0 인 법인은 조각이 없다", () => { const b = barOf(DATA, 'bm'); expect(b.segs.map((s) => [s.name, s.n, s.text, s.color])).toEqual([['US 법인', 5, '71%', T.VC_COLORS[2]], ['KR 법인', 2, '29%', T.VC_COLORS[1]]]); });
  it('좁은 조각에는 글을 적지 않고 마우스 글에만 — 아주 작아도 0% 라고 하지 않는다', () => { const b = barOf(make([['A', [V('a', 1000)]], ['B', [V('b', 1)]]])); expect(b.segs.map((s) => [s.text, s.title])).toEqual([['100%', 'A 법인 — VM 1,000대(100%)'], ['', 'B 법인 — VM 1대(<1%)']]); });
  it('막대의 글', () => { const { lay, tree } = treeOf(DATA); const t = (sel) => targetOf({ data: DATA, lay, tree, sel }); expect(barLabel(t(''), 'all')).toBe('법인별 VM — 조각을 누르면 그 법인으로 갑니다'); expect(barLabel(t(T.corpIdOf('c0')), 'bm')).toBe('vCenter별 물리 서버 — 조각을 누르면 그 vCenter 로 갑니다'); expect(barLabel(t(T.idOf('kr1', '')), 'all')).toBe('하위 폴더별 VM — 조각을 누르면 그 폴더로 갑니다'); });
});

describe('법인을 바꿀 때 고른 줄(결정 56 의 세부)', () => {
  const { lay } = treeOf(DATA); const [kr, us] = lay.groups; const id = T.idOf;
  it('새 범위 안이면 그대로 · 합친 줄은 그 vCenter 줄로 이어 간다 · 법인 줄이거나 밖이면 비운다 · 전체로 돌아가면 그대로', () => {
    expect(carrySel(id('kr1', 'f:1'), kr)).toBe(id('kr1', 'f:1')); expect(carrySel(id('us1', ''), us)).toBe(id('us1', '')); expect(carrySel(T.corpIdOf('c0'), kr)).toBe(''); expect(carrySel(id('eu1', 'f:1'), kr)).toBe(''); expect(carrySel(id('kr1', 'f:1'), null)).toBe(id('kr1', 'f:1')); expect(carrySel('', kr)).toBe('');
    const one = T.indexTree({ vcs: us.list }, null); expect(one.nodes.has(carrySel(id('us1', ''), us))).toBe(true);
  });
  it('설정에서 다른 법인의 줄을 고르고 돌아와 그 법인을 고르면 그 줄이 남는다 — 지금 트리에 없어도 vCenter 로 본다(v3.122.0 까지의 결함)', () => { const one = corpLayout(DATA, 'c1'); const tree = T.indexTree({ vcs: one.vcs }, one.tree); const sel = id('kr2', 'f:2'); expect(tree.nodes.has(sel)).toBe(false); expect(carrySel(sel, kr)).toBe(sel); });
});

describe('왼쪽 줄의 마우스 글 — 줄에는 이름과 수만(결정 63)', () => {
  const { tree } = treeOf(make([['KR', [V('kr1', 4), V('kr2', 4, { state: 'unread' })]], ['US', [V('us1', 30, { hid: [1, 21, 3] })]], ['AP', [{ ...V('ap1', 1), mode: 'path' }, { ...V('ap2', 1), over: true }]]])); const at = (x, view) => rowTitle(tree.nodes.get(x), view); const id = T.idOf;
  it('전체 이름 · 합친 줄은 vCenter 이름도 · 못 읽음 · 뺀 폴더 · 폴더 목록을 못 받음', () => {
    expect(at(id('kr1', 'f:1'))).toBe('A.Platform'); expect(at(T.corpIdOf('c0'))).toBe('KR 법인\nvCenter 2곳 중 1곳 읽지 못함'); expect(at(id('us1', ''))).toBe('US 법인 · vcenter-us1\n뺀 폴더 1 · VM 21 · 물리 서버 3'); expect(at(id('us1', ''), 'bm')).toContain('뺀 폴더 1 · 물리 서버 3');
    expect(at(id('ap1', ''))).toContain('폴더 목록을 아직 받지 못해'); expect(at(id('ap2', ''))).toContain('상한을 넘어 일부만'); expect(at(id('kr2', '')), '읽지 못한 곳의 뺀 폴더 수는 지금 값이 아니다').toBe('vcenter-kr2');
  });
});

describe('시안 · 서버와 같은 글', () => {
  const here = path.dirname(fileURLToPath(import.meta.url)); const root = path.resolve(here, '../../../../..'); const read = (f) => fs.readFileSync(path.join(here, f), 'utf8');
  const board = (n) => fs.readFileSync(path.join(root, 'docs/design/svc-inventory-vcenter-tree', `${n}.dc.html`), 'utf8').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
  const src = ['Main.jsx', 'Detail.jsx', 'TreeBody.jsx', 'CorpPicker.jsx', 'svcTreeCorp.js', 'svcTreeSplit.js', 'svcTreeText.js'].map(read).join('\n');
  it.each([
    ['CorpPick', ['법인 이름 찾기', '순서는 포탈의 법인 표시 순서입니다.', '곳은 목록에 없습니다.']],
    ['CorpCases', ['법인 묶음을 읽지 못해 vCenter 로만 보입니다', '— 합계에서 빠졌습니다', '읽지 못함']], ['CorpNarrow', ['전체 법인', '순서는 포탈의 법인 표시 순서입니다.']],
  ])('%s', (name, list) => { const b = board(name); for (const t of list) { expect(b, `시안 ${name}: ${t}`).toContain(t); expect(src, `화면: ${t}`).toContain(t); } });
  it('시안의 줄 글이 계산과 같다', () => { const c = board('CorpCases'); for (const t of ['vCenter 3곳 중 1곳 읽지 못함', 'vCenter 2곳 모두 읽지 못함']) expect(c).toContain(t); });
  it('법인 이름의 규칙은 서버와 같다', () => { for (const n of ['US-East', 'US-East 법인', '한국법인', '법인', '법인 A']) expect(corpName(n), n).toBe(corpLabel(n)); });
  it('정렬 — vCenter 칸은 이름 순, 빈 값은 뒤', () => { const rows = [{ key: 1, vn: 'b' }, { key: 2, vn: '' }, { key: 3, vn: 'a' }]; expect(T.sortRows(rows, T.deviceSortValue, 'vn', 'asc').map((r) => r.key)).toEqual([3, 1, 2]); });
});

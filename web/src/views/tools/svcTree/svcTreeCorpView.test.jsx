/**
 * 서비스 인벤토리 본 화면의 **그린 결과**(시안 docs/design/svc-inventory-vcenter-tree/Split*.dc.html · CorpPick — README 12 · 14 ~ 16절 · 왼쪽 칸은 docs/design/svc-inventory-tree — 한 트리). 계산은 svcTreeSplit.test.js · svcTreeCorp.test.js 가 고정하고, 여기서는 그 값이 화면의 어느 칸에 어떤 글로 놓이는지 본다.
 *   브라우저 없이 그린다(react-dom/server) — 누름 · 초점 · 스크롤 · 판 맞추기는 Chromium 으로 본다.
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from './svcTreeText.js';
import * as P from './svcTreeSplit.js';
import { corpLayout, liveSel, carrySel, findQuery, csvQuery, emptyText } from './svcTreeCorp.js';
import { CorpList, CorpButton } from './CorpPicker.jsx';
import { NavTree, FoundList, HEIGHT, stepOf, rowTops, windowOf, paneHead, navItems, jumpTop, anchorOf, underOf } from './TreeBody.jsx';
const { GROUP_EMPTY } = P;
import { Tiles, ShareBar, SubTable, DeviceTable, Crumbs, Title, Bad, Detail, isLater, isFresh } from './Detail.jsx';
import { GearTab, GearSection, GearTable } from './Links.jsx';

// 상세 화면 링크는 누를 때에야 vCenter 를 쓴다 — 어느 vCenter 를 넘겼는지 보이게 바꿔 그린다
vi.mock('../../../components/EntityDetail.jsx', async (orig) => ({ ...(await orig()), VmLink: ({ name, vcenterId, vmId }) => React.createElement('a', { 'data-vc': vcenterId, 'data-id': vmId }, name) }));

const h = React.createElement; const html = (c, p) => renderToStaticMarkup(h(c, p)); const text = (s) => s.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); const no = () => {};
const here = path.dirname(fileURLToPath(import.meta.url)); const read = (f) => fs.readFileSync(path.join(here, f), 'utf8');
const st = (vm, b = 0, k) => ({ v: [vm, vm * 2, 0, vm * 1024, 0, vm * 10, 0, vm * 5, 0, 1], o: 0, on: vm, b, k: k || [vm, vm, 0, 0, 0, 0], ko: 0 }); const { idOf: id, corpIdOf: C } = T;
const V = (vc, vm, o = {}) => ({ vc, name: `vcenter-${vc}`, state: 'ok', mode: 'list', hid: [0, 0, 0], s: st(vm, o.b), rows: [{ k: 'f:1', p: '', d: 1, n: 'A.Platform', s: st(o.f ?? vm, o.b) }], ...o });
const make = (corps, extra = {}) => { const vcs = corps.flatMap((c) => c[1]); const sum = (l, own) => { if (own) return own; const ok = l.filter((v) => v.state === 'ok'); return st(ok.reduce((a, v) => a + v.s.v[0], 0), ok.reduce((a, v) => a + v.s.b, 0)); };
  const list = corps.map(([name, l, own], i) => ({ id: name ? `c${i}` : '*none', name, label: name ? `${name} 법인` : '법인 미지정', ...(name ? {} : { none: true }), vcs: l.map((v) => v.vc), s: sum(l, own) }));
  return { rev: '1', vcs, total: st(list.reduce((a, g) => a + g.s.v[0], 0), list.reduce((a, g) => a + g.s.b, 0)), corps: { list, ...extra } }; };
const DATA = make([['KR', [V('kr1', 40, { b: 3, f: 10 }), V('kr2', 20)]], ['US', [V('us1', 30, { b: 1 })]], ['', [V('lab', 10)]]]);
const SVC = { ...DATA, svcs: { by: 'corp', rest: st(5), list: [{ id: 'web', n: 'Web', s: st(60), corps: [{ id: 'c0', label: 'KR 법인', s: st(40), at: [['kr1', 'f:1']] }, { id: 'c1', label: 'US 법인', s: st(20), at: [['us1', 'f:1']] }] }, { id: 'db', n: 'DB', s: st(35), corps: [{ id: 'c0', label: 'KR 법인', s: st(35), at: [['kr2', 'f:1']] }] }] } };
/** 고른 것 하나의 자료 한 벌 */
const at = (data, sel = '', o = {}) => { const lay = corpLayout(data, o.pick || null); const tree = T.indexTree({ vcs: lay.vcs }, lay.tree); const svcs = P.svcView(data, lay); return { lay, tree, svcs, t: P.targetOf({ data, lay, tree, svcs, by: o.svc != null ? 'svc' : 'corp', sel, svc: o.svc || '', view: o.view || 'all', off: true }) }; };
const heads = (s) => [...s.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => text(m[1]).replace(/ [⇅▲▼]$/, '')); const cells = (s) => [...s.slice(s.indexOf('<tbody')).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => text(c[1])));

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
    const one = b(DATA, 'c1'); expect(text(one)).toBe('US 법인'); expect(one).toContain('aria-label="전체 법인으로"'); const only = b(make([['KR', [V('a', 1)]]]), null); expect(text(only)).toBe('KR 법인'); expect(only).not.toContain('<button'); expect(b(make([['', [V('a', 1)]]]), null)).toBe('');
  });
});

describe('오른쪽 칸의 제목 · 요약 · 막대(결정 67 ~ 69)', () => {
  const top = (data, sel, o = {}) => { const { t } = at(data, sel, o); const v = o.view || 'all'; return { title: html(Title, { t }), tiles: html(Tiles, { t, view: v, off: true, narrow: !!o.narrow }), bar: html(ShareBar, { t, view: v, off: true, onGo: no }), bad: html(Bad, { t }), cr: html(Crumbs, { t, onGo: no }) }; };
  it('전체 · 법인 · 합친 줄의 제목과 곁글', () => { expect(text(top(DATA, '').title)).toBe('전체 법인 법인 2곳 · vCenter 4곳'); expect(text(top(DATA, C('c0')).title)).toBe('KR 법인 vCenter 2곳'); expect(text(top(DATA, id('us1', '')).title)).toBe('US 법인 vcenter-us1 · 하위 폴더 1개 포함'); });
  it('경로 — 앞의 것은 단추, 지금 것은 글 · 전체에는 없다', () => { const s = top(DATA, id('kr1', 'f:1')).cr; expect(text(s)).toBe('KR 법인 vcenter-kr1 A.Platform'); expect(s.match(/<button/g)).toHaveLength(2); expect(s).toMatch(/<span title="A.Platform" aria-current="page">/); expect(top(DATA, '').cr).toBe(''); });
  it('요약 칸 — 합계 한 벌과 VM 백업', () => {
    expect(text(top(DATA, C('c0')).tiles)).toBe('VM 60 물리 서버 3 vCPU 120 메모리 60 GB 디스크 600 GB 올라간 호스트 1 대 VM 백업 · Veeam 60 · Bareos 0 60 / 60 VM 안 됨 0'); expect(top(DATA, C('c0')).tiles, '모두 되면 노란 글이 아니다').not.toContain('<i class="y"'); expect(text(top(DATA, C('c0'), { view: 'bm' }).tiles)).toBe('물리 서버 3');
    const part = make([['A', [V('a', 10, { s: st(10, 0, [6, 6, 0, 0, 1, 0]) })], st(10, 0, [6, 6, 0, 0, 1, 0])], ['B', [V('b', 1)]]]); const s = top(part, id('a', '')).tiles; expect(text(s)).toContain('6 / 10 VM 안 됨 3'); expect(s).toContain('<i class="y">안 됨 3</i>'); expect(s).toContain('백업되는지 모르는 VM 1대');
    const none = make([['A', [V('a', 10, { s: st(10, 0, [0, 0, 0, 0, 0, 10]) })], st(10, 0, [0, 0, 0, 0, 0, 10])], ['B', [V('b', 1)]]]); const n = top(none, id('a', '')).tiles; expect(text(n)).toMatch(/VM 백업 —$/); expect(n).toContain('이어지지 않아');
  });
  it('막대 — 누르면 가는 조각은 단추 · 이름은 제목 글 그대로 · 화면읽기에 묶음의 이름', () => { const s = top(DATA, '').bar; expect(text(s)).toBe('법인별 VM — 조각을 누르면 그 법인으로 갑니다 60% 30% 10% KR 법인 VM 60 US 법인 VM 30 법인 미지정 VM 10'); expect(s).toContain('role="group" aria-label="법인별 VM — 조각을 누르면 그 법인으로 갑니다"'); expect([...s.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((m) => m[1])).toEqual(['KR 법인 — VM 60대(60%)', 'US 법인 — VM 30대(30%)', '법인 미지정 — VM 10대(10%)']); });
  it("하나도 못 읽은 법인 — 모든 칸이 '—' 이고 단위도 없다 · 까닭 상자 · 막대 없음", () => {
    const d = make([['KR', [V('a', 4, { state: 'unread', last: 0 }), V('b', 4, { state: 'unread' })]], ['US', [V('c', 4)]]]); const s = top(d, C('c0')); expect(text(s.tiles)).toBe('VM — 물리 서버 — vCPU — 메모리 — 디스크 — 올라간 호스트 — VM 백업 —'); expect(s.bar).toBe('');
    expect(text(s.bad)).toContain('이 법인의 vCenter 2곳을 읽지 못했습니다. 합계와 장비를 알 수 없어 ‘—’ 로 둡니다. 전체 합계에서도 빠져 있습니다.'); expect(s.bad).toContain('role="status"'); expect(top(d, '').title, '전체에는 노란 글로').toContain('class="s y"'); expect(top(d, '').bad).toBe('');
  });
  it('일부만 읽은 법인 — 읽은 곳의 합과 노란 글', () => { const d = make([['KR', [V('a', 4), V('b', 4, { state: 'unread' })]], ['US', [V('c', 4)]]]); const s = top(d, C('c0')); expect(text(s.title)).toBe('KR 법인 vCenter 2곳 · vCenter 2곳 중 1곳 읽지 못함'); expect(s.title).toContain('class="y"'); expect(text(s.tiles)).toMatch(/^VM 4 /); });
});

/** 한 트리를 그린다 — o.open 편 묶음(없으면 처음 모습: 법인별만) · o.key 고른 줄의 열쇠 · o.pick 고른 법인. */
const nav = (data, opened = [], o = {}) => { const x = at(data, '', { pick: o.pick }); const rows = T.visibleRows(x.tree, { opened: new Set(opened), view: o.view || 'all' }); return html(NavTree, { heads: P.groupHeads(x.lay, x.svcs), open: o.open || ['corp'], svcs: x.svcs, rows, pick: o.key || 'h:corp', view: o.view || 'all', off: true, scope: '', keep: '', onHead: no, onFold: no, onSvc: no, onSelect: no, onToggle: no }); };
const lineOf = (s) => s.split(/<div class="svp-ln[^"]*">/).slice(1); const lines = (s) => lineOf(s).map(text); const svcLines = (s) => lineOf(s).filter((x) => x.includes('class="svp-r sv')).map(text);

describe('왼쪽 칸 — 한 트리(시안 svc-inventory-tree · 결정 48 · 63 ~ 66)', () => {
  it('이름과 수 하나(알약) — 합친 줄은 법인 이름 · 고른 줄만 aria-current · 펴는 단추에 이름과 상태', () => {
    const s = nav(DATA, [C('c0')], { key: `n:${id('kr1', '')}` }); expect(lines(s)).toEqual(['법인별 2곳', 'KR 법인 60', 'vcenter-kr1 40', 'vcenter-kr2 20', 'US 법인 30', '법인 미지정 10']); expect(s.match(/aria-current="true"/g)).toHaveLength(1); expect(s).toContain('aria-label="KR 법인 접기" aria-expanded="true"'); expect(s).toContain('aria-label="vcenter-kr1 펴기" aria-expanded="false"'); expect(s).toContain('title="US 법인 · vcenter-us1"');
    expect(s, '수는 알약').toContain('<span class="svp-vn">60</span>'); expect(s.match(/class="svp-r sel"/g), '고른 줄 하나만 파랗다').toHaveLength(1); expect(s).toContain('role="region" aria-label="탐색"');
  });
  it('묶음 머리 아래의 줄은 첫 칸(g0) 하나에 깊이만큼의 칸 — 머리에는 칸이 없다', () => {
    const cols = lineOf(nav(SVC, [C('c0'), id('kr1', '')], { open: ['svc', 'corp'] })).map((x) => [(x.match(/<i class="g0"/g) || []).length, (x.match(/<i aria-hidden="true">/g) || []).length]);
    expect(cols).toEqual([[0, 0], [1, 0], [1, 0], [0, 0], [1, 0], [1, 1], [1, 2], [1, 1], [1, 0], [1, 0]]);
  });
  it("못 읽은 곳은 알약 없이 '—' 와 노란 글 — 법인 줄과 그 vCenter 줄 둘 다", () => { const d = make([['KR', [V('a', 4), V('b', 4, { state: 'unread' })]], ['AP', [V('c', 4, { state: 'unread' })]]]); const s = nav(d, [C('c0'), C('c1')]); expect(lines(s)).toEqual(['법인별 2곳', 'KR 법인 1곳 읽지 못함 4', 'vcenter-a 4', 'vcenter-b 읽지 못함 —', 'AP 법인 읽지 못함 —', 'vcenter-c 읽지 못함 —']); expect(s.match(/<span class="svp-ds">—<\/span>/g)).toHaveLength(3); expect(s.match(/class="svp-vn"/g)).toHaveLength(2); });
  it('머리 — 첫 머리와 둘째 머리의 붙는 자리가 다르다 · 화살표에 이름과 상태 · 접은 묶음의 줄은 그리지 않는다', () => {
    const s = nav(SVC, [], { open: ['corp'] }); expect(lines(s)).toEqual(['서비스별 2개', '법인별 2곳', 'KR 법인 60', 'US 법인 30', '법인 미지정 10']); expect(s).toContain('<div class="svp-ln gh g1"><div class="svp-r gh"'); expect(s).toContain('<div class="svp-ln gh g2"><div class="svp-r gh sel"');
    expect(s).toContain('aria-label="서비스별 펴기" aria-expanded="false"'); expect(s).toContain('aria-label="법인별 접기" aria-expanded="true"'); expect(s).toMatch(/<button type="button" class="nm" aria-current="true" title="법인 › vCenter › 폴더">법인별<\/button><span class="cx">2곳<\/span>/);
    expect(lines(nav(SVC, [], { open: [] })), '둘 다 접음').toEqual(['서비스별 2개', '법인별 2곳']); expect(lines(nav(SVC, [], { open: ['svc'], key: 'h:svc' }))).toEqual(['서비스별 2개', 'Web 법인 2 60', 'DB 법인 1 35', '법인별 2곳']);
    const one = nav(DATA, []); expect(one, '머리가 하나뿐이면 그것이 첫 머리 자리에 붙는다').toContain('<div class="svp-ln gh g1"><div class="svp-r gh sel"'); expect(one).not.toContain('gh g2');
  });
  it('머리의 그림 — 서비스별 · 법인별 · vCenter별', () => { const pathOf = (s) => lineOf(s).filter((x) => x.includes('svp-r gh')).map((x) => x.match(/<span class="svp-gi"><svg[^>]*width="15" height="15"[^>]*stroke-width="1.8"[^>]*>(.*?)<\/svg>/)?.[1].slice(0, 22)); expect(pathOf(nav(SVC, []))).toEqual(['<path d="m12 3 9 5-9 5', '<path d="M4 21V5a2 2 0']); expect(pathOf(nav(make([['', [V('a', 1)]]]), []))).toEqual(['<rect x="3" y="4" widt']); });
  it('빈 묶음에는 머리 아래에 까닭을 적는다 — 머리의 수는 읽어서 0', () => {
    expect(text(nav(make([]), []))).toBe('vCenter별 0곳 아직 가져온 폴더가 없습니다'); const d = { ...make([]), svcs: { by: 'vc', list: [] } }; expect(text(nav(d, [], { open: ['svc', 'corp'] }))).toBe(`서비스별 0개 ${GROUP_EMPTY.svc} vCenter별 0곳 ${GROUP_EMPTY.corp}`); expect(nav(d, [], { open: ['svc', 'corp'] }).match(/class="svp-en"/g)).toHaveLength(2); expect(text(nav(d, [], { open: [] })), '접으면 글도 없다').toBe('서비스별 0개 vCenter별 0곳');
  });
  it('서비스 줄 — 있는 법인 수와 VM 수, 한 법인을 고른 동안에는 법인 수가 없다 · 머리 오른쪽에 그 법인의 이름', () => {
    const both = { open: ['svc', 'corp'], key: 's:web' }; const s = nav(SVC, [], both); expect(svcLines(s)).toEqual(['Web 법인 2 60', 'DB 법인 1 35']); expect(s).toMatch(/svp-r sv sel/); expect(s.match(/aria-current="true"/g), '고른 줄은 트리에 하나').toHaveLength(1); expect(s).toContain('<span class="svp-co" title="법인 2곳에 있습니다">법인 2</span>');
    const k = nav(SVC, [], { ...both, pick: 'c0' }); expect(svcLines(k)).toEqual(['Web 40', 'DB 35']); expect(lines(k).filter((x) => x.includes('별 '))).toEqual(['서비스별 2개', '법인별 KR 법인']); expect(k).not.toContain('svp-co');
  });
  it('줄 목록 — 머리의 순번(늘 그린다)과 줄마다의 높이', () => {
    const x = at(SVC); const heads = P.groupHeads(x.lay, x.svcs); const rows = T.visibleRows(x.tree, { opened: new Set(), view: 'all' }); const n = navItems({ heads, open: ['svc', 'corp'], svcs: x.svcs, rows });
    expect(n.items.map((i) => i.key)).toEqual(['h:svc', 's:web', 's:db', 'h:corp', `n:${C('c0')}`, `n:${id('us1', '')}`, `n:${C('*none')}`]); expect(n.pins).toEqual([0, 3]); expect(n.heights).toEqual([HEIGHT.head, HEIGHT.row, HEIGHT.row, HEIGHT.head + HEIGHT.gap, HEIGHT.row, HEIGHT.row, HEIGHT.row]);
    const shut = navItems({ heads, open: [], svcs: x.svcs, rows }); expect([shut.items.map((i) => i.key), shut.pins]).toEqual([['h:svc', 'h:corp'], [0, 1]]); const none = navItems({ heads, open: ['svc', 'corp'], svcs: { ...x.svcs, rows: [] }, rows: [] }); expect(none.items.map((i) => i.key)).toEqual(['h:svc', 'e:svc', 'h:corp', 'e:corp']); expect(none.heights[1]).toBe(HEIGHT.note);
  });
  it('찾은 것 — 맞은 글을 표시하고 경로를 아래에 · 폴더를 모르는 장비는 그렇게 말한다', () => {
    const { tree } = at(DATA); const found = P.foundItems(tree, 'plat', { n: 3, devs: [{ key: 'v', t: 'vm', n: 'platform-1', vc: 'kr1', k: 'f:1' }, { key: 'x', t: 'bm', n: 'plat-2', vc: 'zz', k: '' }] }); const s = html(FoundList, { found, word: 'plat', pick: 'h:corp', dev: 'v', keep: '', empty: '', onPick: no });
    expect(s).toContain('A.<mark>Plat</mark>form'); expect(s).toContain('이 장비가 든 폴더를 찾지 못했습니다'); expect(text(s)).toContain('장비 3'); expect(text(s)).toContain('… 외 1대'); expect(s.match(/aria-current="true"/g), '고른 장비 한 줄만').toHaveLength(1); expect(s.slice(s.indexOf('aria-current="true"'))).toMatch(/^aria-current="true" title="platform-1/);
    expect(s, '찾은 폴더의 수도 알약').toMatch(/<span class="svp-vn">\d+<\/span>/);
  });
  it('찾은 것 맨 위의 서비스 묶음 — 고른 서비스 한 줄만 표시 · 일부만 읽은 수는 점선 알약', () => {
    const none = { id: '*none', label: '법인 미지정', none: true, s: st(9), at: [['lab', 'f:1']] }; const bad = { id: 'c1', label: 'US 법인', bad: true, st: 'pending', s: st(0), at: [['us1', 'f:1']] }; const d = { ...DATA, svcs: { by: 'corp', list: [{ id: 'plat', n: 'A.Platform', s: st(49), corps: [{ id: 'c0', label: 'KR 법인', s: st(40), at: [['kr1', 'f:1']] }, bad, none] }] } };
    const { tree, svcs } = at(d); const found = P.foundItems(tree, 'plat', null, { svcs }); const f = (o) => html(FoundList, { found, word: 'plat', pick: 'h:corp', dev: '', keep: '', empty: '', onPick: no, ...o }); const s = f({ pick: 's:plat' });
    expect(text(s)).toMatch(/^서비스 1 A\. Plat form 서비스 · 법인 2곳 · 법인 미지정의 이름이 같은 폴더 49 폴더 4 /); expect(s.match(/aria-current="true"/g)).toHaveLength(1); expect(s.match(/svp-r fr sel/g)).toHaveLength(1); expect(s).toMatch(/<span class="svp-vn pt" title="[^"]* — 그 몫은 이 수에 들어 있지 않습니다">49<\/span>/);
    expect(f({ pick: `n:${id('kr1', 'f:1')}` }).match(/aria-current="true"/g), '폴더를 고르면 폴더 줄만').toHaveLength(1); expect(f({ pick: `n:${id('kr1', 'f:1')}` }).indexOf('svp-r fr sel')).toBeGreaterThan(s.indexOf('svp-r fr sel')); expect(f({}).match(/aria-current="true"/g), '머리를 고른 동안에는 표시가 없다').toBe(null);
  });
  it('머리글 — 무엇이 든 트리인지는 묶음 머리가 말한다', () => { const p = (o) => paneHead({ word: '', found: null, view: 'all', ...o }); expect(p({})).toEqual(['탐색', 'VM']); expect(p({ view: 'bm' })).toEqual(['탐색', '물리 서버']); expect(p({ word: 'x', found: { items: [1], n: 7 } })).toEqual(['찾은 것 7', '지우면 트리로 돌아갑니다']); expect(p({ word: 'x', found: { items: [] } })).toEqual(['찾은 것', '지우면 트리로 돌아갑니다']); });
});

describe('붙는 머리 — 누른 뒤의 스크롤 · 가리는 높이', () => {
  // 서비스별(34) + 서비스 7줄 + 법인별(위 틈 2 + 34) + 법인 쪽 30줄 · 목록의 위 여백 6px
  const K = (heights, pins, keys) => ({ heights, pins, tops: rowTops(heights), items: heights.map((_, i) => ({ key: keys[i], ...(pins.includes(i) ? { head: {} } : {}) })) });
  const S = Array.from({ length: 7 }, (_, i) => `s${i}`); const N = Array.from({ length: 30 }, (_, i) => `n${i}`);
  const both = K([34, ...Array(7).fill(32), 36, ...Array(30).fill(32)], [0, 8], ['h:svc', ...S, 'h:corp', ...N]); const y2 = 6 + 34 + 7 * 32 + 2;   // y2 = 둘째 머리의 제자리
  const shut1 = K([34, 36, ...Array(30).fill(32)], [0, 1], ['h:svc', 'h:corp', ...N]); const shut2 = K([34, ...Array(7).fill(32), 36], [0, 8], ['h:svc', ...S, 'h:corp']);   // 서비스별을 접은 뒤 · 법인별을 접은 뒤
  const J = (o, k = both) => jumpTop({ ...k, h: 400, was: true, ...o });
  it('② 펴 있던 묶음의 글 — 그 묶음의 줄이 한 줄도 보이지 않을 때만 옮긴다(보던 자리를 잃지 않는다)', () => {
    expect(J({ at: 0, open: true, top: 600 }), '법인 쪽을 깊이 내려가 있을 때의 서비스별 → 맨 위').toBe(0); expect(J({ at: 0, open: true, top: 0 }), '줄이 보이면 그대로').toBe(null); expect(J({ at: 0, open: true, top: 190 }), '서비스 줄이 아직 한 줄 보인다').toBe(null); expect(J({ at: 0, open: true, top: 240 }), '머리에 가려 한 줄도 안 보인다').toBe(0);
    expect(J({ at: 8, open: true, top: 0, h: 200 }), '바닥에 붙은 법인별 → 첫 머리 바로 아래로').toBe(y2 - 34); expect(J({ at: 8, open: true, top: y2 - 34, h: 200 }), '옮긴 뒤에는 그대로').toBe(null); expect(J({ at: 8, open: true, top: 900 }), '그 묶음 안을 보고 있으면 그대로').toBe(null);
    expect(J({ at: 8, open: true, top: 0, h: y2 + 34 + 31 }), '제자리에 있어도 아래로 한 줄이 안 보이면 옮긴다').toBe(y2 - 34); expect(J({ at: 8, open: true, top: 0, h: y2 + 34 + 32 })).toBe(null);
    // 붙은 머리가 가리는 몫은 보이는 것으로 치지 않는다 — 위에 붙은 이 머리(34) · 그 위의 머리들 · 바닥에 붙은 다음 머리(34)
    expect(J({ at: 0, open: true, top: 215 }), '남은 49px 중 34px 는 붙은 머리 밑').toBe(0); expect(J({ at: 0, open: true, top: 0, h: 100 }), '칸이 낮아 줄이 바닥의 머리 밑에만 있다').toBe(0); expect(J({ at: 0, open: true, top: 0, h: 106 })).toBe(null);
    expect(J({ at: 8, open: true, top: 1190 }), '둘째 묶음은 머리 둘(68px) 밑').toBe(y2 - 34); expect(J({ at: 8, open: true, top: 1160 })).toBe(null);
  });
  it('① 방금 편 묶음 — 첫 줄이 온전히 보이지 않으면 처음부터 보이게(그 자리에 우연히 온 가운데 줄을 세지 않는다)', () => {
    const O = (o, k = both) => J({ open: true, was: false, ...o }, k);
    expect(O({ at: 0, top: 0 }), '첫 줄이 보인다').toBe(null); expect(O({ at: 0, top: 6 }), '머리가 막 제자리').toBe(null); expect(O({ at: 0, top: 7 }), '머리가 붙어 첫 줄이 1px 가렸다').toBe(0);
    expect(O({ at: 0, top: 190 }), '펴 있던 묶음이라면 그대로였을 자리 — 편 순간에는 첫 줄로').toBe(0); expect(O({ at: 0, top: 600 }), '법인 쪽을 보다가 서비스별을 폈다').toBe(0);
    expect(O({ at: 0, top: 0, h: 105 }), '칸이 낮아 첫 줄이 바닥의 머리에 걸린다').toBe(0); expect(O({ at: 0, top: 0, h: 106 })).toBe(null);
    expect(O({ at: 8, top: 0, h: 200 }), '바닥에 붙은 법인별을 폈다').toBe(y2 - 34); expect(O({ at: 8, top: y2 - 34, h: 200 }), '머리가 제자리 · 첫 줄이 그 아래').toBe(null); expect(O({ at: 8, top: y2 - 33, h: 200 })).toBe(y2 - 34);
    expect(O({ at: 8, top: 900 }), '묶음 가운데 — 편 순간에는 첫 줄로(②와 다르다)').toBe(y2 - 34); expect(O({ at: 8, top: 0, h: y2 + 34 + 31 }), '첫 줄이 칸 아래로 잘린다').toBe(y2 - 34); expect(O({ at: 8, top: 0, h: y2 + 34 + 32 })).toBe(null);
    const note = K([34, 46, 36, 32], [0, 2], ['h:svc', 'e:svc', 'h:corp', 'n0']); expect(O({ at: 0, top: 0 }, note), '빈 글도 줄이다').toBe(null); expect(O({ at: 0, top: 30 }, note)).toBe(0);
  });
  it('③ 방금 접은 묶음 — 누르는 순간 보던 줄이 남아 있으면 그 줄을 제자리에, 사라졌으면 그 머리의 제자리로', () => {
    const F = (o, k, top) => J({ open: false, was: true, ...o, before: top == null ? null : { ...both, top } }, k);
    // 법인 쪽을 보다가 위에 붙은 '서비스별' 을 접는다 — 보던 줄은 그대로다(서비스 7줄 = 224px 만큼 당긴다). 잘린 scrollTop(지금 값)이 아니라 누르기 전의 자리로 센다
    expect(anchorOf({ ...both, top: 513 })).toBe(17); expect(both.items[17].key).toBe('n8'); expect(F({ at: 0, top: 513 }, shut1, 513), '보던 줄 n8 이 같은 자리에').toBe(513 - 7 * 32); expect(F({ at: 0, top: 380 }, shut1, 900), '지금 값이 잘려 있어도').toBe(900 - 224);
    expect(F({ at: 0, top: 289 }, shut1, 513), '이미 그 자리면 그대로').toBe(null);
    // 접은 묶음의 줄을 보고 있었으면 그 줄은 사라졌다 — 머리의 제자리(첫 머리는 맨 위)
    expect(anchorOf({ ...both, top: 100 })).toBe(3); expect(F({ at: 0, top: 100 }, shut1, 100)).toBe(0); expect(F({ at: 0, top: 0 }, shut1, 0)).toBe(0);
    // 바닥에 붙은 '법인별' 을 접는다 — 보던 서비스 줄이 그대로라 움직이지 않는다 · 법인 쪽을 보다가 접었으면 그 머리의 제자리(브라우저가 끝에 맞춰 자른다)
    expect(F({ at: 8, top: 0, h: 200 }, shut2, 0)).toBe(null); expect(F({ at: 8, top: 100, h: 200 }, shut2, 100)).toBe(null); expect(F({ at: 8, top: 60 }, shut2, 900)).toBe(y2 - 34);
    expect(F({ at: 0, top: 513 }, shut1, null), '누른 자리를 모르면 그대로').toBe(null); expect(anchorOf({ ...K([34], [0], ['h:svc']), top: 0 }), '줄이 없다').toBe(-1);
    // 위에 붙은 머리 밑에 가린 줄은 보던 줄이 아니다 — 아래 끝이 머리 밑으로 나온 첫 줄
    expect(anchorOf({ ...both, top: 0 })).toBe(1); expect(anchorOf({ ...both, top: 37 }), 's0 이 머리 밑으로 1px 나와 있다').toBe(1); expect(anchorOf({ ...both, top: 38 }), 's0 은 머리에 다 가렸다').toBe(2); expect(anchorOf({ ...both, top: y2 - 34 }), '둘째 머리가 막 붙었다 — 그 아래 첫 줄').toBe(9);
  });
  it('머리가 하나뿐일 때 · 머리가 아닌 순번', () => { const one = K([34, ...Array(40).fill(32)], [0], ['h:corp', ...Array.from({ length: 40 }, (_, i) => `n${i}`)]); expect(J({ at: 0, open: true, top: 700 }, one), '묶음 안을 보고 있다').toBe(null); expect(J({ at: 0, open: true, was: false, top: 700 }, one), '방금 폈다').toBe(0); expect(J({ at: 0, open: false, top: 0, before: { ...one, top: 700 } }, K([34], [0], ['h:corp']))).toBe(0); expect(J({ at: 3, open: true, top: 700 })).toBe(null); expect(J({ at: -1, open: true, top: 0 })).toBe(null); });
  it('줄을 가릴 수 있는 붙은 머리의 높이 — 위의 머리들은 위에, 아래의 머리는 바닥에', () => { expect(underOf([0, 8], 3)).toEqual([34, 34]); expect(underOf([0, 8], 12)).toEqual([68, 0]); expect(underOf([0], 5)).toEqual([34, 0]); expect(HEIGHT.head).toBe(34); });
  it('키보드 초점이 붙은 머리 밑으로 들어가지 않게 — 여백은 줄의 단추에(칸에 주면 붙은 머리에 초점이 갈 때 목록이 움직인다) · 머리 수만큼 · 찾은 것 목록에는 없다', () => {
    expect(nav(SVC, [])).toMatch(/class="svp-sc svp-ls" style="[^"]*--pt:72px;--pb:38px"/); expect(nav(DATA, []), '머리가 하나').toMatch(/--pt:38px;--pb:0px"/);
    const found = P.foundItems(at(DATA).tree, 'plat', null, {}); expect(html(FoundList, { found, word: 'plat', pick: '', dev: '', keep: '', empty: '', onPick: no })).not.toContain('--pt');
    const css = read('svcTreeSplit.css'); expect(css).toContain('\n.svp-ln:not(.gh) button { scroll-margin: var(--pt, 0px) 0 var(--pb, 0px); }'); expect(css.replace(/\/\*[\s\S]*?\*\//g, ''), '칸에는 여백을 주지 않는다').not.toMatch(/scroll-padding/); expect(read('TreeBody.jsx').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')).not.toMatch(/scrollPadding/);
    // 스크롤 칸의 초점 테두리는 붙는 머리(z-index 2)보다 위에 — 왼쪽 칸 전체에 덧그린다
    expect(css).toMatch(/\.svp-left:has\(> \.svp-ls:focus-visible\)::after \{[^}]*z-index: 3;[^}]*pointer-events: none; \}/); expect(css).toMatch(/\n\.svp-ln\.gh \{[^}]*z-index: 2;/); expect(css).toContain('@supports selector(:has(*))');
  });
  it('줄의 마우스 글은 줄 전체에 — 이름 밖(그림 · 수 · 옆글)에 올려도 나온다(시안의 줄 틀과 같다)', () => {
    const s = nav(SVC, [], { open: ['svc', 'corp'] }); expect(s).toContain('<div class="svp-r gh" title="이름이 같은 폴더를 모은 서비스">'); expect(s).toContain('<div class="svp-r gh sel" title="법인 › vCenter › 폴더">'); expect(s).toContain('<div class="svp-r sv" title="Web">'); expect(s).toMatch(/<div class="svp-r cpr" title="KR 법인[^"]*">/);
  });
  it('오른쪽 표의 빈 글도 같은 판정을 읽는다 — 서비스를 알 수 없으면 없다고 하지 않는다(왼쪽은 — 인데 오른쪽은 0개 · 없습니다 였다 — 점검 2026-12-26)', () => {
    const lost = { ...DATA, vcs: DATA.vcs.map((v) => ({ ...v, state: 'unread', rows: [] })), svcs: { by: 'corp', list: [] } }; const x = at(lost, '', { svc: '' }); expect(x.t.kind).toBe('svcAll');
    const draw = (d) => html(SubTable, { t: at(d, '', { svc: '' }).t, view: 'all', off: true, extras: [], narrow: false, tight: false, busy: false, data: d, tree: at(d).tree, counts: null, countsWhy: '', faultWhy: '', onGo: no });
    expect(draw(lost)).toBe('<div class="svp-em">서비스를 알 수 없습니다 — vCenter 읽지 못함</div>'); const zero = { ...DATA, svcs: { by: 'corp', list: [] } }; expect(draw(zero), '다 읽었는데 없으면 없다').toBe(`<div class="svp-em">${GROUP_EMPTY.svc}</div>`);
    const none = make([]); expect(html(SubTable, { t: at(none).t, view: 'all', off: true, extras: [], narrow: false, tight: false, busy: false, data: none, tree: at(none).tree, counts: null, countsWhy: '', faultWhy: '', onGo: no }), '다른 대상의 빈 글은 그대로').toBe('<div class="svp-em">vCenter 가 없습니다</div>');
  });
  it('빈 묶음의 글은 머리가 정한다 — 서비스를 알 수 없을 때는 까닭', () => {
    const lost = { ...DATA, vcs: DATA.vcs.map((v) => ({ ...v, state: 'unread', rows: [] })), svcs: { by: 'corp', list: [] } }; const s = nav(lost, [], { open: ['svc', 'corp'] }); expect(s).toContain('<div class="svp-en" title="서비스를 알 수 없습니다 — vCenter 읽지 못함">서비스를 알 수 없습니다 — vCenter 읽지 못함</div>'); expect(s).toMatch(/서비스별<\/button><span class="cx">—<\/span>/); expect(s).not.toContain('0개');
  });
});

describe('줄이 아주 많을 때의 자리', () => {
  it('높이는 모양 규칙과 같다', () => { const css = read('svcTreeSplit.css'); const px = (re) => Number(css.match(re)[1]); expect(HEIGHT).toEqual({ row: px(/\n\.svp-r \{[^}]*height: (\d+)px/), find: px(/\n\.svp-r\.fr \{ height: (\d+)px/), title: px(/\n\.svp-gt \{ height: (\d+)px/), head: px(/\n\.svp-r\.gh \{ height: (\d+)px/), gap: px(/\n\.svp-ln\.g2 \{[^}]*margin-top: (\d+)px/), note: px(/\n\.svp-en \{ box-sizing: border-box; height: (\d+)px/) }); expect(px(/\n\.svp-ln\.g2 \{ top: (\d+)px/), '둘째 머리가 붙는 자리 = 첫 머리의 높이 − 위 여백').toBe(HEIGHT.head - 6); expect(css).toMatch(/\n\.svp-ln\.g1 \{ top: -6px; \}/); expect(css).toMatch(/\n\.svp-ln\.g2 \{[^}]*bottom: -6px/); expect(css, '목록의 위 여백 — 고른 줄을 맞출 때 더한다').toMatch(/\n\.svp-ls \{[^}]*padding: 6px /); expect(read('TreeBody.jsx')).toContain('n.tops[n.at] + PAD'); });
  it('보이는 곳의 새 값은 갱신 함수 밖에서 한 번만 만든다 — 안에서 만들면 스크롤 직후에 펼 때 다시 그리기가 끝없이 되풀이되어 화면이 오류로 바뀐다(v3.122.0 까지의 결함 · 브라우저에서 재현)', () => {
    const calls = [...read('TreeBody.jsx').matchAll(/setWin\(\((\w+)\) => ([^;]*)\);/g)]; expect(calls).toHaveLength(1); expect(calls[0][2], '갱신 함수는 화면을 읽지도, 새 객체를 만들지도 않는다').not.toMatch(/[{}]|el\./); expect(calls[0][2]).toMatch(/\? w : next\)$/);
  });
  it('보이는 곳과 위아래 16줄 — 처음 · 가운데 · 끝을 넘어서도 빈 구간이 없다', () => { const tops = rowTops(new Array(500).fill(34)); expect(tops).toHaveLength(501); expect(tops.at(-1)).toBe(17000); expect(windowOf(tops, 0, 300)).toEqual([0, 25]); expect(windowOf(tops, 3400, 340)).toEqual([84, 127]); expect(windowOf(tops, 1e6, 300)).toEqual([484, 500]); expect(windowOf([0], 0, 300)).toEqual([0, 0]); expect(rowTops([30, 46, 32])).toEqual([0, 30, 76, 108]); expect(rowTops([])).toEqual([0]); });
  it('수천 줄이어도 보이는 곳만 그린다', () => { const big = make([['KR', [V('a', 1, { rows: Array.from({ length: 3000 }, (_, i) => ({ k: `f:${i}`, p: '', d: 1, n: `F${i}`, s: st(1) })) })]], ['US', [V('b', 1)]]]); const { tree } = at(big); const rows = T.visibleRows(tree, { opened: new Set([id('a', '')]), view: 'all' }); expect(rows).toHaveLength(3002); const s = html(NavTree, { heads: P.groupHeads(at(big).lay, null), open: ['corp'], svcs: null, rows, pick: 'h:corp', view: 'all', off: true, scope: '', keep: '', onHead: no, onFold: no, onSvc: no, onSelect: no, onToggle: no }); expect(s.match(/svp-ln/g).length).toBeLessThan(60); expect(s, '그리지 않은 줄의 자리는 같은 높이의 빈 칸으로').toMatch(/<div aria-hidden="true" style="height:(\d+)px"><\/div><\/div><\/div>$/); const drawn = s.match(/class="svp-ln"/g).length; expect(Number(s.match(/style="height:(\d+)px"><\/div><\/div><\/div>$/)[1])).toBe((3002 - drawn) * HEIGHT.row); });
  it('보이는 곳 밖의 묶음 머리도 늘 그린다 — 붙어 있어야 한다(서비스가 수천 개여도 법인별 머리가 있다)', () => {
    const many = { ...DATA, svcs: { by: 'corp', list: Array.from({ length: 3000 }, (_, i) => ({ id: `s${i}`, n: `S${i}`, s: st(1), corps: [{ id: 'c0', label: 'KR 법인', s: st(1), at: [['kr1', 'f:1']] }] })) } }; const s = nav(many, [], { open: ['svc', 'corp'] }); const all = lines(s);
    expect(all[0]).toBe('서비스별 3,000개'); expect(all.filter((x) => x.startsWith('법인별 '))).toEqual(['법인별 2곳']); expect(all.length).toBeLessThan(60); const i = s.indexOf('<div class="svp-ln gh g2">'); expect(s.slice(0, i), '머리 앞의 빈 칸 = 그리지 않은 서비스 줄').toMatch(/<div aria-hidden="true" style="height:\d+px"><\/div>$/);
    const gap = Number(s.slice(0, i).match(/style="height:(\d+)px"><\/div>$/)[1]); const svcDrawn = svcLines(s).length; expect(gap).toBe((3000 - svcDrawn) * HEIGHT.row); expect(all.at(-1), '머리 뒤는 다시 빈 칸').toBe('법인별 2곳');
  });
  it('아주 깊은 폴더도 이름 자리가 남는다', () => { expect([0, 1, 6].map(stepOf)).toEqual([21, 21, 21]); for (const d of [7, 12, 30, 64]) expect(stepOf(d) * d).toBeLessThanOrEqual(Math.max(130, 2 * d)); expect(stepOf(64)).toBe(2); });
});

describe('고른 줄 이어 가기', () => {
  const { tree: two } = at(DATA); const less = make([['KR', [V('kr1', 40)]], ['US', [V('us1', 30), V('kr2', 20)]]]); const { tree: one } = at(less);
  it('법인의 vCenter 가 하나로 줄어 합친 줄이 되어도 고른 것이 풀리지 않는다', () => { expect(one.nodes.has(C('c0'))).toBe(false); expect(liveSel(one, C('c0'))).toBe(id('kr1', '')); expect(liveSel(two, C('c0'))).toBe(C('c0')); expect(liveSel(one, C('gone'))).toBe(C('gone')); expect(liveSel(one, id('kr1', 'f:1'))).toBe(id('kr1', 'f:1')); expect(liveSel(null, 'x')).toBe('x'); expect(liveSel(T.indexTree(DATA), C('c0'))).toBe(C('c0')); expect(carrySel(liveSel(one, C('c0')), corpLayout(less, null).groups[0])).toBe(id('kr1', '')); });
});

describe('요청의 범위 — 찾기 · CSV · 장비가 고른 법인을 보낸다(결정 57)', () => {
  it('찾기 · CSV', () => { expect(findQuery({ q: 'db', view: 'vm', off: false, corp: 'c1' })).toEqual({ q: 'db', view: 'vm', off: 0, corp: 'c1' }); expect(findQuery({ q: 'db', view: 'all', off: true, corp: '' }).corp).toBe(undefined); expect(csvQuery({ view: 'bm', off: true, corp: '*none' })).toBe('view=bm&off=1&corp=*none'); expect(csvQuery({ view: 'all', off: false, corp: 'a&b' })).toBe('view=all&off=0&corp=a%26b'); expect(csvQuery({ view: 'all', off: true, corp: '' })).toBe('view=all&off=1'); });
  it('장비 · 이음 — 법인 줄과 합친 줄은 법인으로, 나머지는 vCenter · 폴더로, 서비스는 서비스로', () => { const r = (x) => at(DATA, x).t.range; expect(r(C('c0'))).toEqual({ corp: 'c0' }); expect(r(id('us1', ''))).toEqual({ corp: 'c1' }); expect(r(id('kr1', ''))).toEqual({ vc: 'kr1', k: '' }); expect(r(id('us1', 'f:1'))).toEqual({ vc: 'us1', k: 'f:1' }); expect(at(SVC, '', { svc: 'web', pick: 'c1' }).t.range).toEqual({ svc: 'web', corp: 'c1' }); expect(r('')).toBe(null); });
  it("맞는 것이 없을 때 — 법인 이름 · 장비 이름을 못 찾았으면 '없다' 고 하지 않는다", () => { expect(emptyText('x', 'KR 법인', false)).toBe('KR 법인에는 ‘x’ 에 맞는 폴더 · 장비가 없습니다'); expect(emptyText('x', '', false)).toBe('‘x’ 에 맞는 폴더 · 장비가 없습니다'); expect(emptyText('x', 'KR 법인', true)).toBe('KR 법인에는 ‘x’ 에 맞는 폴더가 없습니다 — 장비 이름은 찾지 못했습니다'); });
  it('본 화면이 그 함수들에 지금 고른 법인을 넣는다', () => {
    const m = read('Main.jsx'); for (const x of ['findQuery({ q: word, view, off, corp })', 'csvQuery({ view, off, corp })', 'indexTree({ vcs: lay.vcs }, lay.tree)', "useStored('corp'", 'carrySel(liveSel(tree, c.sel), g)', 'emptyText(word, lay.cur?.label, missed)', '[word, view, off, corp, hitKey, nonce, runFind]', 'scope={corp}']) expect(m).toContain(x); expect(m).toContain("const hitKey = `${view}|${off ? 1 : 0}|${corp}|${word}`"); const d = read('Detail.jsx'); expect(d).toContain('({ ...(r || {}), off: off ? 1 : 0 })'); expect(d).toContain('fetchJson(`${API}/links`, query)'); expect(d).toContain('fetchJson(`${API}/devices`, { ...query, view,');
  });
  it('판 맞추기 · 찾기 404 의 다시 받기에는 상한이 있다', () => { const m = read('Main.jsx'); expect(m).toContain('if (tries.current >= RETRY) return;'); expect(m).toContain('if (n <= RETRY) setNonce'); expect(m).toMatch(/const RETRY = 3;/); });
});

describe('바로 아래 줄들의 표', () => {
  const tbl = (data, sel, o = {}) => { const x = at(data, sel, o); return html(SubTable, { t: x.t, view: 'all', off: true, extras: [], narrow: false, tight: false, busy: false, data, tree: x.tree, counts: null, countsWhy: '', faultWhy: '', onGo: no, ...o }); };
  it('비중은 고른 줄 대비 · 이름은 단추 · 줄 전체를 눌러도 된다', () => { const s = tbl(DATA, C('c0')); expect(cells(s).map((c) => c.slice(0, 4))).toEqual([['vcenter-kr1 폴더 1개', '67%', '40', '3'], ['vcenter-kr2 폴더 1개', '33%', '20', '0']]); expect(s.match(/<tr class="go"/g)).toHaveLength(2); expect(s).toContain('<button type="button" title="vcenter-kr1">'); });
  it("못 읽은 줄은 모든 칸이 '—'", () => { const s = tbl(make([['KR', [V('a', 4, { state: 'unread' })]], ['US', [V('c', 4)]]]), ''); const r = cells(s).find((c) => c[0].startsWith('KR')); expect(r[0]).toContain('읽지 못함'); expect(r.slice(1)).toEqual(Array.from({ length: 6 }, () => '—')); });
  it("서비스 — 이어진 장비 수는 아직이면 '—' 와 까닭, 받으면 대 · 있는 곳", () => {
    const a = tbl(SVC, '', { svc: 'web' }); expect(cells(a)[0]).toEqual(['KR 법인', 'vcenter-kr1 › A.Platform', '67%', '40', '0', '—', '—']); expect(a).toContain('세는 중입니다'); const b = tbl(SVC, '', { svc: 'web', counts: { st: { c0: 3, c1: 0 }, net: {}, netIssue: { reason: 'SAN 스위치를 읽지 못했습니다' } } }); expect(cells(b).map((c) => c.slice(5))).toEqual([['3 대', '—'], ['0 대', '—']]); expect(b).toContain('title="SAN 스위치를 읽지 못했습니다"');
    const c = tbl(SVC, '', { svc: 'web', counts: { st: { c0: 0, c1: 2 }, net: { c0: 0, c1: 0 }, stUnk: { c0: 5, c1: 1 }, netUnk: {} } }); expect(cells(c).map((r) => r.slice(5))).toEqual([['—', '0 대'], ['2 대', '0 대']]); expect(c).toContain('어느 스토리지에 이어졌는지 알 수 없는 장비 5대 — 이어진 것이 없다고 할 수 없습니다'); expect(c).toContain('어느 스토리지에 이어졌는지 알 수 없는 장비 1대의 몫은 이 수에 들어 있지 않습니다'); expect(c.match(/svp-pt/g), '다 세지 못한 수에만 점선').toHaveLength(1);
    const none = { id: '*none', label: '법인 미지정', none: true, s: st(9), at: [['lab', 'f:1']] }; const bad = { id: 'c1', label: 'US 법인', bad: true, st: 'pending', s: st(0), at: [['us1', 'f:1']] }; const d = { ...DATA, svcs: { by: 'corp', list: [{ id: 'web', n: 'Web', s: st(49), corps: [{ id: 'c0', label: 'KR 법인', s: st(40), at: [['kr1', 'f:1']] }, bad, none] }, { id: 'db', n: 'DB', s: st(9), corps: [none] }] } };
    expect(cells(tbl(d, '', { svc: '' })).map((r) => r[1]), '법인 미지정뿐이면 0 곳이 아니다').toEqual(['2 곳', '미지정']); const l = nav(d, [], { open: ['svc'] }); expect(svcLines(l), '일부만 읽은 서비스 — 글을 적으면 이름이 잘린다. 수를 점선 알약으로 두고 까닭은 마우스 글에').toEqual(['Web 법인 2 49', 'DB 미지정 9']); expect(l.match(/svp-vn pt/g)).toHaveLength(1); expect(l).toMatch(/<span class="svp-vn pt" title="[^"]*1곳 [^"]* — 그 몫은 이 수에 들어 있지 않습니다">49<\/span>/);
    const gone = { ...d, svcs: { by: 'corp', list: [{ id: 'web', n: 'Web', s: st(0), corps: [bad] }] } }; const g = nav(gone, [], { open: ['svc'] }); expect(svcLines(g), '하나도 못 읽었으면 글과 — (알약 없음)').toEqual([`Web ${T.STATE_TEXT.pending} 법인 1 —`]); expect(g).not.toContain('svp-vn pt'); expect(g).toContain('<span class="svp-ds">—</span>');
    const sv = tbl(d, '', { svc: '' }); expect(sv, '표의 줄에는 짧은 글, 긴 까닭은 마우스 글').toMatch(new RegExp(`<span class="y" title="[^"]*1곳[^"]*">일부 ${T.STATE_TEXT.pending}</span>`));
  });
  it('가진 답이 지금 것인가 — 대상 · 판이 같아도 트리가 더 나중 수집이면 다시 받는다 · 실패한 것은 늘 다시', () => {
    const h = { key: 'a', data: { rev: '1-2', at: '2026-12-23T01:00:00.000Z' } }; const f = (o, x = h) => isFresh(x, { key: 'a', rev: '1-2', at: '2026-12-23T01:00:00.000Z', ...o }); expect(f()).toBe(true); expect([f({ key: 'b' }), f({ rev: '1-3' }), f({ at: '2026-12-23T01:00:30.000Z' }), f({}, { ...h, err: new Error('x') }), f({}, null)]).toEqual([false, false, false, false, false]); expect(f({ at: '2026-12-23T00:59:00.000Z' }), '가진 것이 더 나중이면 그대로').toBe(true);
  });
  it('수집 시각의 앞뒤 — 하나라도 모르면 뒤라고 하지 않는다(끝없이 다시 받지 않게)', () => { const [a, b] = ['2026-12-23T01:00:00.000Z', '2026-12-23T01:00:30.000Z']; expect([isLater(b, a), isLater(a, b), isLater(a, a), isLater(null, a), isLater(a, undefined), isLater('x', a)]).toEqual([true, false, false, false, false, false]); });
  it('좁힌 표 — 폭을 정하고 모든 칸이 남는다 · 넓은 화면은 그대로', () => { const f = tbl(DATA, '', { tight: true }); expect(f).toMatch(/class="[^"]*svp-t pin fit/); expect(f).toMatch(/<th class="nb"[^>]*style="width:36%"/); expect(f, '아주 좁으면 접는 칸').toMatch(/<th class="wr"[^>]*style="width:1%"/); expect(heads(f)).toEqual(heads(tbl(DATA, ''))); expect(tbl(DATA, '')).not.toMatch(/ fit|min-width/); });
});

describe('장비 표(결정 56 · 86 · 87)', () => {
  const rows = [{ key: 'a', t: 'vm', n: 'srv-1', vn: 'vcenter-kr1', vc: 'kr2', id: 'kr2:vm-1', f: 'A.Platform', os: 'Rocky', st: 'on', vcpu: 2, mem: 1024, disk: 10, host: 'esx' }, { key: 'b', t: 'bm', n: 'bm-1', vn: 'vcenter-kr2', f: 'B.Data', os: 'RHEL 9', md: 'R760', st: 'fault', flt: 2, pw: true }];
  const tbl = (sel, o = {}) => { const x = at(DATA, sel, o); return html(DeviceTable, { data: { rows, total: 2 }, t: x.t, svcs: null, view: 'all', extras: [], got: [], fail: false, hit: '', narrow: false, tight: false, faultWhy: '', ...o }); };
  it("법인 줄을 골랐을 때만 'vCenter' 칸이 폴더 앞에 — 제목과 줄의 칸이 같은 자리", () => {
    const s = tbl(C('c0')); const i = heads(s).indexOf('vCenter'); expect(heads(s)[i + 1]).toBe('폴더'); for (const [n, r] of cells(s).entries()) { expect(r).toHaveLength(heads(s).length); expect([r[i], r[i + 1]]).toEqual([rows[n].vn, rows[n].f]); }
    expect(heads(tbl(id('kr1', '')))).not.toContain('vCenter'); expect(cells(tbl(id('kr1', '')))).toEqual([['srv-1', 'VM', '켜짐', 'A.Platform', 'Rocky', '2', '1 GB', '10 GB', 'esx'], ['bm-1', '물리 서버', '켜짐 장애 2', 'B.Data', 'RHEL 9', '—', '—', '—', '—']]);
    const b = tbl(C('c0'), { view: 'bm', data: { rows: [rows[1]], total: 1 } }); expect(heads(b)).toEqual(['이름', '상태', 'vCenter', '폴더', '운영체제', '모델', 'vCPU', '메모리', '디스크']); expect(cells(b)[0][5]).toBe('R760');
  });
  it('상세 화면은 놓인 폴더의 vCenter 가 아니라 원래 vCenter 로 — 줄에 적혀 있지 않으면 고른 vCenter', () => { for (const sel of [C('c0'), id('kr1', '')]) expect(tbl(sel)).toContain('<a data-vc="kr2" data-id="kr2:vm-1">srv-1</a>'); expect(tbl(id('kr1', ''), { data: { rows: [{ ...rows[0], vc: undefined }], total: 1 } })).toContain('data-vc="kr1"'); });
  it('추가 자료 — 받는 중은 … · 최근 백업의 시각과 없음 · 물리 서버의 백업과 못 읽은 장애는 까닭이 있는 —', () => {
    const X = T.shownExtras(['cpu', 'backup', 'faults'], 'all'); const d = { rows: [{ ...rows[0], bkAt: 0, x: { cpu: 41 } }, { ...rows[1], bkAt: 5, x: {} }], total: 2 }; const o = { extras: X, data: d, faultWhy: '부품 장애 기능이 꺼져 있어 장애 수를 모릅니다' }; expect(cells(tbl(id('kr1', ''), o)).map((c) => c.slice(-3))).toEqual([['…', '…', '…'], ['…', '…', '…']]); expect(cells(tbl(id('kr1', ''), { ...o, fail: true }))[0].slice(-3)).toEqual(['—', '—', '—']);
    const s = tbl(id('kr1', ''), { ...o, got: ['cpu', 'backup', 'faults'] }); expect(cells(s).map((c) => c.slice(-3))).toEqual([['41%', '없음', '—'], ['—', '—', '—']]); expect(s).toContain('백업은 VM 단위입니다'); expect(s, '까닭을 단정하지 않고 서버가 준 까닭으로').toContain('title="부품 장애 기능이 꺼져 있어 장애 수를 모릅니다"'); expect(s, '이름 칸을 고정하고 옆으로 민다').toMatch(/class="[^"]*svp-t pin"[^>]*min-width:1120px/);
  });
  it('찾아서 고른 장비의 줄을 표시한다 · 통합 탭은 앞의 몇 줄만 · 비었으면 그렇게 말한다', () => { const s = tbl(id('kr1', ''), { hit: 'b' }); expect(s.match(/<tr class="hit"/g)).toHaveLength(1); expect(s.indexOf('class="hit"')).toBeGreaterThan(s.indexOf('srv-1')); expect(cells(tbl(id('kr1', ''), { top: 1 }))).toHaveLength(1); expect(text(tbl(id('kr1', 'f:1'), { data: { rows: [], total: 0 } }))).toBe('이 서비스에 든 장비가 없습니다'); expect(text(tbl(C('c0'), { data: { rows: [], total: 0 } }))).toBe('이 법인에 든 장비가 없습니다'); });
  it('넓은 화면에서 서버 표 · 하위 표가 넘치면 그 표만 맞춘다 — 창의 폭이 아니라 표를 재어 정한다(물리 서버의 줄 · 긴 서비스 이름이 더 넓다) · 여백은 시안 그대로', () => { const m = read('Main.jsx'); expect(m).toMatch(/const TIGHT_AT = 1300;/); expect(m).toContain('tight={size.w > 0 && size.w < TIGHT_AT}'); const d = read('Detail.jsx'); expect(d.match(/const \[over, body\] = useSnug\(!tight && !mw, list, cols\); const fit = \(tight \|\| over\) && !mw;/g), '두 표 모두 보이는 줄로 잰다 — 통합 탭은 정렬하면 다른 세 줄이 된다').toHaveLength(2); expect(d.match(/<tbody ref=\{body\}>/g)).toHaveLength(2); expect(d, '바깥 칸의 ref 는 처음 그릴 때 아직 비어 있다 — 자기 표로 찾는다').toContain("const el = on ? body.current?.closest('table') : null;"); expect(d, '그릴 때마다 새 배열이면 끝없이 다시 잰다').toContain('const list = useMemo(() => (top ? sorted.slice(0, top) : sorted), [sorted, top]);'); expect(d, '맞추지 않은 폭을 기억해 두고 그만큼 넓어지면 되돌린다').toContain('if (!need && el.offsetWidth > w) setC({ rows, cols, w: el.offsetWidth }); else if (need && w >= need) setC(null);'); expect(d, '줄 · 칸이 바뀌면 다시 잰다').toContain('c.rows === rows && c.cols === cols ? c.w : 0'); expect(d).toMatch(/<SubTable [^\n]*?tight=\{tight\}/); expect(d, '그릴 때마다 새 칸 목록이면 끝없이 다시 잰다').toContain('const cols = useMemo(() => subColumns(t, { view, extras, narrow }), [t, view, extras, narrow]);'); });
  it('메뉴를 편 보통 화면에서도 칸이 모두 남는다 — 추가 자료를 켜면 옆으로 민다', () => { const f = tbl(C('c0'), { tight: true }); expect(heads(f)).toEqual(heads(tbl(C('c0')))); expect(f).toMatch(/svp-t pin fit/); expect(tbl(C('c0'), { tight: true, extras: T.shownExtras(['cpu'], 'all') })).not.toContain(' fit'); });
});

describe('스토리지 · 네트워크 탭(결정 72 ~ 80 · 92 ~ 98)', () => {
  const row = { id: 's1', n: 'st-01', model: 'PS5200T', hosts: 7, bms: 2, how: 'sure', why: 'zone1', link: '#/tools/storage' }; const { t } = at(DATA, id('kr1', 'f:1')); const L = (o = {}) => ({ st: { n: 2, sure: 1, guess: 0, hand: 1, rows: [row, { id: 'h1', n: 'l4-01', hand: true, how: 'hand', memo: '업무망' }] }, net: { n: 0, rows: [] }, ds: { n: 1, rows: [{ id: 'd', n: 'ds-1', type: 'VMFS', vms: 3, cap: 2048, pct: 71 }] }, ...o });
  it('줄마다 이어진 서버와 근거 · 직접 넣은 것은 어느 서버인지 계산하지 않는다 · 설정 링크는 쓸 수 있는 계정만', () => {
    const s = html(GearTab, { side: 'st', links: L(), t, canSet: true, narrow: false }); expect(cells(s.slice(0, s.indexOf('데이터스토어')))).toEqual([['st-01', 'PS5200T', '호스트 7 · 물리 서버 2', expect.stringMatching(/^확정/)], ['l4-01', '—', '—', '직접 넣음']]); expect(s).toContain('href="#/tools/storage"'); expect(s).toContain('직접 넣기 · 빼기는 설정에서 ›'); expect(html(GearTab, { side: 'st', links: L(), t, canSet: false, narrow: false })).not.toContain('설정에서');
    expect(cells(s.slice(s.lastIndexOf('<table')))).toEqual([['ds-1', 'VMFS', '3', '2.0 TB', '71%']]); expect(heads(s)[2]).toBe('이 서비스의 VM 이 올라간 호스트');
  });
  it("계산하지 못했으면 '없습니다' 가 아니라 까닭 — 직접 넣은 줄은 그대로 나온다", () => {
    const bad = L({ net: { n: 1, hand: 1, issue: { reason: 'SAN 스위치를 읽지 못했습니다' }, rows: [{ id: 'h', n: 'san-9', how: 'hand', hand: true }] } }); const s = text(html(GearTab, { side: 'net', links: bad, t, canSet: false, narrow: false })); expect(s).toMatch(/^네트워크 장비 —/); expect(s).toContain('자동으로 이어진 네트워크 장비를 다 알 수 없습니다 — SAN 스위치를 읽지 못했습니다'); expect(s).toContain('san-9');
    const none = L({ net: { n: 0, issue: { reason: 'x' }, rows: [] } }); expect(text(html(GearTab, { side: 'net', links: none, t, canSet: false, narrow: false }))).not.toContain('이어진 네트워크 장비가 없습니다'); expect(text(html(GearTab, { side: 'net', links: L(), t, canSet: false, narrow: false }))).toBe('네트워크 장비 0 이어진 네트워크 장비가 없습니다');
  });
  it('이음을 모르는 서버가 있으면 — 0 · 없습니다 가 아니라 — 와 까닭(탭 · 통합 묶음 · 데이터스토어)', () => {
    const x = L({ net: { n: 0, unk: 3, rows: [] }, ds: { n: 0, noCfg: 2, rows: [] } }); for (const s of [text(html(GearTab, { side: 'net', links: x, t, canSet: false, narrow: false })), text(html(GearSection, { side: 'net', links: x, t, narrow: false, onAll: no }))]) { expect(s).toMatch(/^네트워크( 장비)? —/); expect(s).toContain('이어진 것으로 확인된 네트워크 장비가 없습니다'); expect(s).toContain('호스트 3대는'); }
    const st1 = text(html(GearTab, { side: 'st', links: x, t, canSet: false, narrow: false })); expect(st1).toContain('VM 이 쓰는 것으로 확인된 데이터스토어가 없습니다'); expect(st1).not.toContain('VM 이 쓰는 데이터스토어가 없습니다');
  });
  it('통합 탭의 묶음 — 앞의 네 줄과 모두 보기', () => { const many = L({ st: { n: 9, sure: 9, rows: Array.from({ length: 9 }, (_, i) => ({ ...row, id: `s${i}`, n: `st-${i}` })) } }); const s = html(GearSection, { side: 'st', links: many, t, narrow: false, onAll: no }); expect(cells(s.slice(0, s.indexOf('데이터스토어')))).toHaveLength(4); expect(text(s)).toContain('스토리지 모두 보기 ›'); expect(html(GearTable, { side: 'st', g: many.st, t, narrow: false }).match(/<tr/g)).toHaveLength(10); });
});

describe('칸 전체 — 처음 그릴 때(자료를 받기 전)', () => {
  const det = (data, sel, o = {}) => { const x = at(data, sel, o); return html(Detail, { t: x.t, data, tree: x.tree, svcs: x.svcs?.ready && o.svc != null ? x.svcs : null, view: 'all', off: true, extras: [], extraKey: '', narrow: false, busy: false, stamp: 1, onRev: no, onGo: no, picked: null, onTab: no, hit: '', ...o }); }; const tabs = (s) => [...s.matchAll(/<button[^>]*role="tab"[^>]*aria-selected="(\w+)"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => [text(m[2]), m[1] === 'true']);
  it("이음을 세기 전의 탭은 '—' 와 까닭 — 0 이 아니다", () => { const s = det(DATA, id('kr1', '')); expect(tabs(s)).toEqual([['통합', false], ['서버 43', true], ['스토리지 —', false], ['네트워크 —', false], ['하위 폴더 1', false]]); expect(s).toContain('title="이어진 장비를 찾는 중입니다"'); expect(s).toContain('role="tabpanel" aria-label="서버"'); });
  it('전체 · 법인 · 못 읽은 법인 · 좁은 화면', () => {
    expect(tabs(det(DATA, '')), '제목의 ‘법인 2곳’ 과 같게 — 법인 미지정은 법인이 아니다').toEqual([['법인 2', true]]); expect(tabs(det(DATA, C('c0'))).filter((x) => x[1])).toEqual([['vCenter 2', true]]); const bad = det(make([['KR', [V('a', 4, { state: 'unread' })]], ['US', [V('c', 4)]]]), C('c0')); expect(text(bad)).toContain('읽지 못해 보여 줄 장비가 없습니다'); expect(bad).toContain('title="읽지 못한 곳입니다"');
    const n = det(DATA, id('kr1', ''), { narrow: true }); expect(n, '좁은 화면은 경로 단추가 제목을 대신한다').not.toContain('<h2'); expect(text(n)).not.toContain('조각을 누르면');
  });
  it('추가 자료의 부품 장애는 까닭별 글로(꺼짐 · 기록 없음 · 못 읽음)', () => { const d = read('Detail.jsx'); expect(d).toContain('FAULT_REASON[data.meta.faults.reason] || FAULT_REASON.unreadable'); });
});

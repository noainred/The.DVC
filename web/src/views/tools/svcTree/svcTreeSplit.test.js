/**
 * 서비스 인벤토리 — 좌우로 나눈 본 화면(시안 docs/design/svc-inventory-vcenter-tree/Split*.dc.html · README 14 ~ 16절, 결정 61 ~ 98)의 순수 계산과 글.
 *   합계 · 이음 · 백업 판정 · 범위는 서버 시험(svcTreeCore · svcTreeRoutes · svcTreeSplit · svcTreeLinks)이 고정한다. 여기는 그 값을 화면이 어떻게 읽고 말하는가.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from './svcTreeText.js';
import * as P from './svcTreeSplit.js';
import { corpLayout, closedAbove, CORP_GRAY } from './svcTreeCorp.js';

const id = T.idOf; const C = T.corpIdOf;
const st = (vm, o = {}) => ({ v: [vm, vm * 2, 0, vm * 1024, 0, vm * 10, 0, vm * 5, 0, 1], o: 0, on: vm, b: 0, k: [vm, vm, 0, 0, 0, 0], ko: 0, ...o });
const F = (k, p, d, n, vm, o) => ({ k, p, d, n, s: st(vm, o) }); const V = (vc, vm, rows, o = {}) => ({ vc, name: `vcenter-${vc}`, state: 'ok', mode: 'list', hid: [0, 0, 0], s: st(vm, o.s), rows, ...o, ...(o.s ? { s: st(vm, o.s) } : {}) });
const VCS = [V('kr1', 40, [F('f:1', '', 1, 'Commerce', 30), F('f:2', 'f:1', 2, 'Web', 20), F('f:3', 'f:1', 2, 'Order', 8), F('f:4', '', 1, 'Data', 6)]), V('kr2', 10, [F('f:9', '', 1, 'Commerce', 10)]), V('us1', 25, [F('f:1', '', 1, 'Commerce', 25)]), V('ap1', 9, [F('f:1', '', 1, 'Data', 9)], { state: 'unread' })];
const DATA = { vcs: VCS, total: st(75), corps: { list: [{ id: 'kr', name: 'KR', label: 'KR 법인', vcs: ['kr1', 'kr2'], s: st(50) }, { id: 'us', name: 'US', label: 'US 법인', vcs: ['us1'], s: st(25) }, { id: 'ap', name: 'AP', label: 'AP 법인', vcs: ['ap1'], s: st(0) }] },
  svcs: { by: 'corp', rest: st(4), restBy: { kr: st(4) }, list: [{ id: 'commerce', n: 'Commerce', s: st(65), corps: [{ id: 'kr', label: 'KR 법인', s: st(40), at: [['kr1', 'f:1'], ['kr2', 'f:9']] }, { id: 'us', label: 'US 법인', s: st(25), at: [['us1', 'f:1']] }] }, { id: 'data', n: 'Data', s: st(6), corps: [{ id: 'kr', label: 'KR 법인', s: st(6), at: [['kr1', 'f:4']] }, { id: 'ap', label: 'AP 법인', s: st(0), at: [['ap1', 'f:1']], bad: true }] }] } };
const at = (o = {}, data = DATA) => { const lay = corpLayout(data, o.pick || null); const tree = T.indexTree({ vcs: lay.vcs }, lay.tree); const svcs = P.svcView(data, lay, { view: o.view || 'all', off: true }); return { lay, tree, svcs, t: P.targetOf({ data, lay, tree, svcs, by: 'corp', view: 'all', off: true, ...o }) }; };
const NOW = new Date(2026, 11, 23, 14, 0).getTime(); const ago = (d, h, m = 0) => new Date(2026, 11, 23 - d, h, m).getTime();

describe('오른쪽 칸의 대상 — 무엇을 골랐든 하나의 꼴(결정 67 · 71)', () => {
  it('고른 것이 없으면 전체 — 장비 요청이 없고 법인 줄이 나온다', () => {
    const { t } = at(); expect(t).toMatchObject({ key: 'all', kind: 'all', name: '전체 법인', range: null, word: '법인', side: '법인 3곳 · vCenter 4곳', warn: 'vCenter 1곳 읽지 못함 — 합계에서 빠졌습니다' }); expect(t.s).toBe(DATA.total); expect(t.crumbs).toEqual([]); expect(t.kids.map((k) => k.n)).toEqual(['KR 법인', 'US 법인', 'AP 법인']);
  });
  it('법인 — 합계는 서버의 소계 그대로(vCenter 줄을 더하지 않는다) · 요청은 법인으로 · 그 vCenter 들이 아래 줄', () => {
    const { t } = at({ sel: C('kr') }); expect(t).toMatchObject({ kind: 'corp', name: 'KR 법인', range: { corp: 'kr' }, side: 'vCenter 2곳', word: 'vCenter', of: '법인' }); expect(t.s).toBe(DATA.corps.list[0].s); expect(t.kids.map((k) => [k.n, k.count, k.sub])).toEqual([['vcenter-kr1', 40, '폴더 2개'], ['vcenter-kr2', 10, '폴더 1개']]); expect(t.crumbs).toEqual([{ t: 'KR 법인' }]);
  });
  it('vCenter · 폴더 — 경로는 법인부터 · 마지막은 누를 수 없다 · 요청은 vCenter 와 폴더로', () => {
    const v = at({ sel: id('kr1', '') }).t; expect(v).toMatchObject({ kind: 'vc', name: 'vcenter-kr1', range: { vc: 'kr1', k: '' }, side: '하위 폴더 2개 포함', word: '하위 폴더' }); const f = at({ sel: id('kr1', 'f:1') }).t; expect(f).toMatchObject({ kind: 'folder', name: 'Commerce', range: { vc: 'kr1', k: 'f:1' } });
    expect(f.crumbs).toEqual([{ t: 'KR 법인', go: { sel: C('kr') } }, { t: 'vcenter-kr1', go: { sel: id('kr1', '') } }, { t: 'Commerce' }]); expect(f.kids.map((k) => k.n)).toEqual(['Web', 'Order']); expect(at({ sel: id('kr1', 'f:4') }).t).toMatchObject({ side: '', kids: [] });
  });
  it('합친 줄(vCenter 하나인 법인) — 이름은 법인, vCenter 이름은 제목 옆 · 요청은 법인으로', () => { const { t } = at({ sel: id('us1', '') }); expect(t).toMatchObject({ kind: 'vc', name: 'US 법인', side: 'vcenter-us1 · 하위 폴더 1개 포함', range: { corp: 'us' }, of: '법인' }); expect(t.crumbs).toEqual([{ t: 'US 법인' }]); });
  it('한 법인을 고른 동안 — 아무 줄도 고르지 않으면 그 법인 · 경로의 첫 칸은 그 법인으로 돌아가는 단추', () => { const a = at({ pick: 'kr' }).t; expect(a).toMatchObject({ kind: 'corp', name: 'KR 법인', range: { corp: 'kr' } }); expect(at({ pick: 'kr', sel: id('kr1', 'f:2') }).t.crumbs).toEqual([{ t: 'KR 법인', go: { sel: '' } }, { t: 'vcenter-kr1', go: { sel: id('kr1', '') } }, { t: 'Commerce', go: { sel: id('kr1', 'f:1') } }, { t: 'Web' }]); });
  it('읽지 못한 법인 — 전체 합계에서 빠졌다고 말하고 그 vCenter 와 마지막으로 읽은 때를 적는다', () => {
    const { t, tree } = at({ sel: C('ap') }, { ...DATA, vcs: DATA.vcs.map((v) => (v.vc === 'ap1' ? { ...v, last: ago(0, 9, 40) } : v)) }); expect(t).toMatchObject({ kind: 'corp', off: 'unread' }); expect(tree.kids.get(C('ap')), '법인 줄 아래 vCenter 줄을 따로 보인다').toEqual([id('ap1', '')]);
    expect(P.badBox(t, NOW)).toEqual({ head: '이 법인의 vCenter 1곳을 읽지 못했습니다.', text: '합계와 장비를 알 수 없어 ‘—’ 로 둡니다. 전체 합계에서도 빠져 있습니다.', lines: ['vcenter-ap1 · 마지막으로 읽은 때 오늘 09:40'] }); expect(P.badBox(at().t, NOW)).toBe(null);
    expect(P.tilesOf({ s: t.s, bad: true }).map((x) => [x.v, x.unit, x.note])).toEqual(Array.from({ length: 6 }, () => ['—', undefined, undefined])); expect(P.segsOf(t, { view: 'all', off: true })).toBe(null); expect(P.tabsOf(t, { dev: 9, st: 1, net: 1 }).map((x) => x.n)).toEqual(['', '—', '—', '—', '1']);
  });
  it('없는 줄을 골라 두었으면(폴더가 사라짐) 전체로 그린다', () => { expect(at({ sel: id('kr1', 'f:없음') }).t.kind).toBe('all'); });
});

describe('서비스별 보기(결정 72 · 73)', () => {
  it('목록 — 서비스의 합계는 서버 값 그대로 · 줄은 법인 · 일부를 못 읽었으면 그 글', () => {
    const { svcs } = at(); expect(svcs.rows.map((r) => [r.n, r.s.v[0], r.lines.length, r.off, r.lost])).toEqual([['Commerce', 65, 2, '', ''], ['Data', 6, 2, '', '법인 1곳 읽지 못함']]); expect(svcs.rest.v[0]).toBe(4); expect(svcs.word).toBe('법인');
  });
  it('한 법인을 고르면 그 법인의 줄만 — 더하지 않고 그 줄의 값을 쓴다', () => { const { svcs } = at({ pick: 'us' }); expect(svcs.rows.map((r) => [r.n, r.s.v[0]])).toEqual([['Commerce', 25]]); expect(svcs.rest).toBe(null); expect(at({ pick: 'kr' }).svcs.rest.v[0]).toBe(4); expect(at({ pick: 'ap' }).svcs.rows[0]).toMatchObject({ n: 'Data', off: 'unread', lost: '읽지 못함' }); });
  it('전체 서비스 · 서비스 하나', () => {
    const a = at({ by: 'svc' }).t; expect(a).toMatchObject({ kind: 'svcAll', name: '전체 서비스', side: '서비스 2개 · 법인 3곳', range: null, word: '서비스', sub: '법인' }); const one = at({ by: 'svc', svc: 'commerce' }).t;
    expect(one).toMatchObject({ kind: 'svc', name: 'Commerce', side: '법인 2곳에 있습니다 · 이름이 같은 폴더 3개를 모았습니다', range: { svc: 'commerce', corp: undefined }, word: '법인', of: '서비스' }); expect(one.kids.map((k) => [k.n, k.count])).toEqual([['KR 법인', 40], ['US 법인', 25]]);
    expect(one.kids[0].go, '폴더가 여러 곳이면 첫 폴더가 아니라 그 법인의 이 서비스로 — 줄의 합계와 같은 것이 열린다').toEqual({ corp: 'kr' }); expect(one.kids[0].tip).toContain('폴더가 2곳입니다'); expect(one.kids[1].go, '한 곳이면 그 폴더로').toEqual({ place: ['us1', 'f:1'] }); expect(one.kids[1].tip).toBe(''); expect(one.kids[0].bar, '막대는 그 법인의 이 서비스로').toEqual({ corp: 'kr' }); expect(P.barLabel(one, 'all')).toBe('법인별 VM — 조각을 누르면 그 법인의 이 서비스로 갑니다'); expect(P.barLabel(a, 'all')).toBe('서비스별 VM — 조각을 누르면 그 서비스로 갑니다');
    expect(at({ by: 'svc', svc: 'commerce', pick: 'kr' }).t).toMatchObject({ side: 'KR 법인에 있습니다 · 이름이 같은 폴더 2개를 모았습니다', range: { svc: 'commerce', corp: 'kr' } }); expect(at({ by: 'svc', svc: 'data' }).t.warn).toBe('법인 1곳 읽지 못함 — 합계에서 빠졌습니다'); expect(at({ by: 'svc', svc: '없음' }).t.kind).toBe('svcAll');
  });
  it('서비스의 합과 폴더 밖의 몫을 더하면 막대가 전체를 채운다', () => { const b = P.segsOf(at({ by: 'svc' }).t, { view: 'all', off: true }); expect(b.segs.map((s) => [s.name, s.n, s.go])).toEqual([['Commerce', 65, { svc: 'commerce' }], ['Data', 6, { svc: 'data' }], ['폴더 밖(맨 위)', 4, null]]); expect(b.total).toBe(75); expect(b.segs[2].color).toBe(CORP_GRAY); });
  it('왜 값이 없는지 상태의 말로 — 첫 수집 전 · 수집 꺼짐을 읽지 못했다고 하지 않는다 · 까닭이 섞이면 지금 값 없음', () => {
    const line = (id, o) => ({ id, label: `${id} 법인`, s: st(0), at: [[id === 'kr' ? 'kr1' : 'us1', 'f:1']], ...o }); const mk = (...corps) => ({ ...DATA, svcs: { by: 'corp', list: [{ id: 'x', n: 'X', s: st(0), corps }] } }); const view = (...c) => at({ by: 'svc', svc: 'x' }, mk(...c));
    for (const [s, word, head] of [['pending', '첫 수집 전', '는 모두 아직 수집한 값이 없습니다.'], ['disabled', '수집 꺼짐', '는 모두 수집이 꺼져 있습니다.'], ['unread', '읽지 못함', '를 모두 읽지 못했습니다.']]) {
      const a = view(line('kr', { bad: true, st: s }), line('us', { bad: true, st: s })); expect(a.svcs.rows[0]).toMatchObject({ off: s, lost: T.STATE_TEXT[s] }); expect(T.STATE_TEXT[s], word).toBeTruthy(); expect(P.badBox(a.t, NOW).head).toBe(`이 자원이 든 vCenter ${head}`);
    }
    const m = view(line('kr', { bad: true, st: 'pending' }), line('us', { bad: true, st: 'disabled' })); expect(m.svcs.rows[0]).toMatchObject({ off: 'mixed', lost: '지금 값 없음' }); expect(P.badBox(m.t, NOW).head).toBe('이 자원이 든 vCenter 모두 지금 값이 없습니다.'); expect(m.t.warn, '모두 없으면 합계에서 뺐다고 말하지 않는다 — 합계가 없다').toBe('');
    const p = view(line('kr', { bad: true, st: 'pending' }), line('us', { part: true, st: 'unread' })); expect(p.svcs.rows[0].off).toBe(''); expect(p.svcs.rows[0].short).toBe('일부 지금 값 없음'); expect(p.t.warn).toMatch(/— 합계에서 빠졌습니다$/); expect(view(line('kr', { part: true, st: 'unread' }), line('us')).svcs.rows[0]).toMatchObject({ short: '일부 읽지 못함' }); expect(view(line('kr'), line('us')).svcs.rows[0]).toMatchObject({ lost: '', short: '' });
    expect(view(line('kr', { bad: true }), line('us', { bad: true })).svcs.rows[0].off, '까닭을 주지 않는 옛 서버').toBe('unread');
  });
  it('법인 미지정은 법인으로 세지 않는다 · 줄은 늘 맨 뒤', () => {
    const none = { id: '*none', label: '법인 미지정', s: st(90), at: [['kr2', 'f:9']], none: true }; const us = { id: 'us', label: 'US 법인', s: st(25), at: [['us1', 'f:1']] }; const d = { ...DATA, corps: { list: [...DATA.corps.list.slice(1), { id: '*none', name: '', label: '법인 미지정', none: true, vcs: ['kr1', 'kr2'], s: st(50) }] }, svcs: { by: 'corp', list: [{ id: 'commerce', n: 'Commerce', s: st(115), corps: [none, us] }, { id: 'data', n: 'Data', s: st(90), corps: [none] }] } };
    const { svcs, t } = at({ by: 'svc', svc: 'commerce' }, d); expect(svcs.rows.map((r) => [r.places, !!r.unset, r.lines.at(-1).id])).toEqual([[1, true, '*none'], [0, true, '*none']]); expect([P.placesText(svcs.rows[0], '법인'), P.placesText(svcs.rows[1], '법인')]).toEqual(['법인 1곳 · 법인 미지정', '법인 미지정']); expect(t.side).toContain('법인 1곳 · 법인 미지정에 있습니다'); expect(P.tabsOf(t, {})[0].n).toBe('1');
    expect(at({ by: 'svc' }, d).t.kids.map((k) => [k.n, k.corps, k.where])).toEqual([['Commerce', 1, '법인 1곳 · 법인 미지정'], ['Data', 0, '법인 미지정']]);
  });
  it('물리 서버만 볼 때 — 줄의 순서는 물리 서버 수로, 색은 VM 순위 그대로(결정: 보기를 바꿔도 색이 바뀌지 않는다)', () => {
    const a = { id: 'kr', label: 'KR 법인', s: st(40, { b: 1 }), at: [['kr1', 'f:1']] }; const b = { id: 'us', label: 'US 법인', s: st(25, { b: 9 }), at: [['us1', 'f:1']] }; const d = { ...DATA, svcs: { by: 'corp', list: [{ id: 'x', n: 'X', s: st(65, { b: 10 }), corps: [a, b] }] } }; const lay = corpLayout(d, null); const [vm, bm] = ['all', 'bm'].map((view) => P.svcView(d, lay, { view, off: true }).rows[0].lines);
    expect([vm.map((l) => l.id), bm.map((l) => l.id)]).toEqual([['kr', 'us'], ['us', 'kr']]); const hue = (l) => Object.fromEntries(l.map((x) => [x.id, x.color])); expect(hue(bm)).toEqual(hue(vm)); expect(hue(vm).kr).toBeTruthy();
  });
  it('법인이 없는 포탈은 vCenter 로 말한다', () => { const d = { ...DATA, corps: { list: [] }, svcs: { by: 'vc', list: [{ id: 'commerce', n: 'Commerce', s: st(65), corps: [{ id: 'vc:kr1', label: 'vcenter-kr1', s: st(30), at: [['kr1', 'f:1']] }] }] } }; const { t } = at({ by: 'svc', svc: 'commerce' }, d); expect(t).toMatchObject({ word: 'vCenter', side: 'vCenter 1곳에 있습니다 · 이름이 같은 폴더 1개를 모았습니다' }); expect(P.barLabel(t, 'all')).toBe('vCenter별 VM — 조각을 누르면 그 vCenter 의 이 폴더로 갑니다'); expect(at({}, d).t).toMatchObject({ name: '전체 vCenter', side: 'vCenter 4곳' }); });
  it('있는 곳 — 첫 곳과 외 N곳, 전부는 마우스 글에', () => { const { tree } = at(); expect(P.placeOf([['kr1', 'f:1'], ['kr2', 'f:9']], DATA, tree)).toEqual({ text: 'vcenter-kr1 › Commerce 외 1곳', title: 'vcenter-kr1 › Commerce\nvcenter-kr2 › Commerce' }); expect(P.placeOf([], DATA, tree).text).toBe('—'); });
});

describe('요약 칸(결정 68 · 82 ~ 84)', () => {
  const s = st(10, { v: [10, 40, 0, 20480, 0, 3072, 0, 1024, 0, 3], o: [2, 8, 0, 4096, 0, 1024, 0, 0, 0, 0], on: 8, b: 2 }); const row = (o) => P.tilesOf({ s, ...o }).map((x) => [x.label, x.v, x.unit || '', x.note || '']);
  it('시안의 칸 · 단위 · 꺼짐 곁글', () => { expect(row({})).toEqual([['VM', '10', '', '꺼짐 2'], ['물리 서버', '2', '', ''], ['vCPU', '40', '', ''], ['메모리', '20', 'GB', ''], ['디스크', '3.0', 'TB', ''], ['올라간 호스트', '3', '대', '']]); expect(row({ off: false })[0]).toEqual(['VM', '8', '', '']); });
  it('보기 — VM 만이면 물리 서버 칸이, 물리 서버만이면 VM 의 칸이 없다 · 좁은 화면은 짧게', () => { expect(row({ view: 'vm' }).map((x) => x[0])).toEqual(['VM', 'vCPU', '메모리', '디스크', '올라간 호스트']); expect(row({ view: 'bm' })).toEqual([['물리 서버', '2', '', '']]); expect(row({ narrow: true }).at(-1)).toEqual(['호스트', '3', '', '']); expect(row({ narrow: true })[0][3]).toBe(''); });
  it('못 읽은 값은 0 이 아니라 — (단위도 없다) · 일부만이면 합과 그 사실', () => { const x = P.tilesOf({ s: st(4, { v: [4, 0, 4, 2048, 1, 0, 0, 0, 0, 0] }) }); expect(x.find((c) => c.k === 'vcpu')).toEqual({ k: 'vcpu', label: 'vCPU', v: '—', title: '값을 읽지 못했습니다' }); expect(x.find((c) => c.k === 'mem')).toMatchObject({ v: '2', unit: 'GB', part: true }); });
});

describe('VM 백업 — 모르는 것을 안 됨으로 세지 않는다(결정 82)', () => {
  it('안 됨 = VM − 됨 − 모름 − 이어지지 않음 · 꺼진 VM 의 몫은 화면이 뺀다', () => {
    const s = { k: [60, 50, 14, 4, 10, 5], ko: [10, 8, 2, 0, 1, 0] }; expect(P.backupOf(s, true, 100)).toMatchObject({ ok: 60, veeam: 50, bareos: 14, both: 4, unk: 10, none: 5, no: 25 }); expect(P.backupOf(s, false, 80)).toMatchObject({ ok: 50, veeam: 42, bareos: 12, unk: 9, no: 16 });
    const t = P.backupOf(s, true, 100).title; expect(t).toContain('두 솔루션 모두 4'); expect(t).toContain('백업되는지 모르는 VM 10대'); expect(t).toContain('이어지지 않은 VM 5대'); expect(t).toContain('물리 서버의 백업 여부는 아직 알 수 없어 세지 않습니다');
  });
  it('템플릿 · vCLS 는 분모에서도 안 됨에서도 뺀다 — 몇 대를 뺐는지는 마우스 글 · 그것뿐이면 — · 자리가 없는 옛 응답은 0', () => {
    const s = { k: [60, 50, 14, 4, 10, 5, 12], ko: [10, 8, 2, 0, 1, 0, 9] }; expect(P.backupOf(s, true, 100)).toMatchObject({ ok: 60, unk: 10, none: 5, sys: 12, vm: 88, no: 13 }); expect(P.backupOf(s, false, 80)).toMatchObject({ ok: 50, unk: 9, none: 5, sys: 3, vm: 77, no: 13 });
    expect(P.backupOf(s, true, 100).title.split('\n')).toContain('템플릿 · vCLS 12대는 백업 대상이 아니라 세지 않았습니다'); expect(P.backupOf({ k: [3, 3, 0, 0, 0, 0, 0], ko: 0 }, true, 3).title).not.toContain('템플릿');
    expect(P.backupOf({ k: [0, 0, 0, 0, 0, 0, 4], ko: 0 }, true, 4)).toEqual({ ok: null, why: '템플릿 · vCLS 뿐이라 백업을 셀 VM 이 없습니다' }); expect(P.backupOf({ k: [0, 0, 0, 0, 0, 3, 2], ko: 0 }, true, 5)).toMatchObject({ ok: null, why: expect.stringContaining('이어지지 않아') });
    expect(P.backupOf({ k: [2, 2, 0, 0, 0, 0, 2], ko: 0 }, true, 4)).toMatchObject({ ok: 2, no: 0, vm: 2 }); expect(P.backupOf({ k: [1, 1, 0, 0, 0, 0], ko: 0 }, true, 4)).toMatchObject({ vm: 4, no: 3, sys: 0 });
  });
  it('Hyper-V VM(k[7])은 백업 분모에서 뺀다 — 그것뿐인 폴더를 ‘이 vCenter 는 이어지지 않아’ 라고 하지 않는다', () => {
    expect(P.backupOf({ k: [0, 0, 0, 0, 0, 0, 0, 2], ko: 0 }, true, 2)).toEqual({ ok: null, why: 'Hyper-V VM 의 백업은 대조하지 않습니다 — 백업을 셀 VM 이 없습니다' });
    const m = P.backupOf({ k: [2, 2, 0, 0, 0, 0, 0, 2], ko: 0 }, true, 5); expect(m).toMatchObject({ ok: 2, no: 1, vm: 3, hv: 2 }); expect(m.title).toContain('Hyper-V VM 2대는 백업을 대조하지 않아 세지 않았습니다');
  });
  it('하나도 판정하지 못했으면 — 와 까닭(이어지지 않음 · 못 읽음 · VM 없음 · 자료 없음)', () => { const w = (k, vm = 10) => P.backupOf({ k, ko: 0 }, true, vm); expect(w([0, 0, 0, 0, 0, 10])).toMatchObject({ ok: null, why: expect.stringContaining('이어지지 않아') }); expect(w([0, 0, 0, 0, 10, 0])).toMatchObject({ ok: null, why: expect.stringContaining('읽지 못해') }); expect(w([0, 0, 0, 0, 0, 0], 0).ok).toBe(null); expect(P.backupOf({}, true, 3).ok).toBe(null); expect(w([0, 0, 0, 0, 0, 0]), '모두 안 됨으로 확인됨은 0 이다').toMatchObject({ ok: 0, no: 10 }); });
  it('최근 백업 칸 — 오늘 · 어제는 시각까지, 그보다 오래면 며칠 전(노란 글) · 0 은 없음 · 모르면 null', () => {
    expect(P.backupWhen(ago(0, 2, 5), NOW)).toMatchObject({ text: '오늘 02:05', old: false }); expect(P.backupWhen(ago(1, 23, 0), NOW)).toMatchObject({ text: '어제 23:00', old: false, title: '2026-12-22 23:00' }); expect(P.backupWhen(ago(4, 1), NOW)).toMatchObject({ text: '4일 전', old: true }); expect(P.backupWhen(0, NOW)).toMatchObject({ text: '없음', old: true }); for (const x of [undefined, null, '', 'x', -1]) expect(P.backupWhen(x, NOW)).toBe(null);
    expect(P.lastText(null, NOW)).toBe('마지막으로 읽은 때를 알 수 없습니다'); expect(P.lastText(ago(1, 8), NOW)).toBe('마지막으로 읽은 때 어제 08:00');
  });
});

describe('비중 막대(결정 69)', () => {
  it('바로 아래의 수로 나누고, 폴더에 바로 든 것은 회색 조각으로 — 합하면 고른 줄의 수', () => { const b = P.segsOf(at({ sel: id('kr1', 'f:1') }).t, { view: 'all', off: true }); expect(b.segs.map((s) => [s.name, s.n, s.text])).toEqual([['Web', 20, '67%'], ['Order', 8, '27%'], ['이 폴더에 바로 든 것', 2, '']]); expect(b.segs.reduce((a, s) => a + s.n, 0)).toBe(b.total); });
  it('하위가 없거나 모두 0 이면 막대가 없다', () => { expect(P.segsOf(at({ sel: id('kr1', 'f:4') }).t, { view: 'all', off: true })).toBe(null); expect(P.segsOf(at({ sel: C('kr') }).t, { view: 'bm', off: true })).toBe(null); });
});

describe('탭(결정 70 · 71 · 85)', () => {
  const tabs = (o, n) => P.tabsOf(at(o).t, n).map((x) => [x.k, x.label, x.n]);
  it('무엇을 골랐는가에 따른 탭과 순서 · 모르는 수는 —', () => {
    expect(tabs({})).toEqual([['sub', '법인', '3']]); expect(tabs({ sel: C('kr') }, { dev: 52, st: 4, net: null })).toEqual([['all', '통합', ''], ['dev', '서버', '52'], ['st', '스토리지', '4'], ['net', '네트워크', '—'], ['sub', 'vCenter', '2']]);
    expect(tabs({ sel: id('kr1', 'f:4') }).map((x) => x[0]), '하위가 없으면 하위 폴더 탭도 없다').toEqual(['all', 'dev', 'st', 'net']); expect(tabs({ by: 'svc', svc: 'commerce' })[0]).toEqual(['sub', '법인', '2']); expect(tabs({ by: 'svc' })).toEqual([['sub', '서비스', '2']]);
  });
  it('처음 탭 — 폴더 · vCenter 는 서버, 법인 · 서비스 · 전체는 아래 줄들 · 읽지 못했으면 서버(까닭)', () => { const f = (o) => P.firstTab(at(o).t); expect([f({}), f({ sel: C('kr') }), f({ sel: id('kr1', '') }), f({ sel: id('kr1', 'f:1') }), f({ by: 'svc', svc: 'commerce' }), f({ by: 'svc' }), f({ sel: C('ap') })]).toEqual(['sub', 'sub', 'dev', 'dev', 'sub', 'sub', 'dev']); });
  it('사람이 고른 탭은 다른 자원으로 옮겨도 남는다 — 하위 탭은 뜻이 같을 때만', () => {
    const go = (o, picked) => { const { t } = at(o); return P.tabOf(t, P.tabsOf(t), picked); }; expect(go({ sel: id('kr1', 'f:1') }, { tab: 'st', kind: '하위 폴더' })).toBe('st'); expect(go({ sel: C('kr') }, { tab: 'st', kind: '하위 폴더' })).toBe('st'); expect(go({ sel: id('kr1', 'f:1') }, { tab: 'sub', kind: '하위 폴더' })).toBe('sub');
    expect(go({ sel: id('kr1', 'f:1') }, { tab: 'sub', kind: '법인' })).toBe('dev'); expect(go({ sel: id('kr1', 'f:4') }, { tab: 'sub', kind: '하위 폴더' }), '하위가 없는 폴더').toBe('dev'); expect(go({}, { tab: 'st', kind: '' })).toBe('sub');
  });
  it('안내 글은 시안 그대로', () => {
    const n = (o, tab, x) => P.noteOf(at(o).t, tab, x); expect(n({ sel: id('kr1', 'f:1') }, 'dev')).toBe('물리 서버 먼저 · 제목을 누르면 정렬'); expect(n({ sel: id('kr1', 'f:1') }, 'dev', { extraN: 4 })).toBe('추가 자료 4가지 켬 · 옆으로 밀어 봅니다'); expect(n({ sel: id('kr1', 'f:1') }, 'dev', { cut: 5000 })).toBe('앞의 5,000대만 보입니다 · 물리 서버 먼저 · 제목을 누르면 정렬'); expect(n({ sel: id('kr1', 'f:1') }, 'dev', { view: 'vm' })).toBe('제목을 누르면 정렬');
    expect(n({ sel: C('kr') }, 'sub')).toBe('줄을 누르면 그 vCenter 로 갑니다 · 제목을 누르면 정렬'); expect(n({}, 'sub')).toBe('장비 표는 법인이나 폴더를 고르면 나옵니다'); expect(n({ sel: C('kr') }, 'st')).toBe('호스트 단위로 이어집니다 — 이 법인만 쓰는 용량은 나누지 못합니다'); expect(n({ sel: id('kr1', '') }, 'st')).toContain('이 vCenter 만 쓰는'); expect(n({ sel: C('ap') }, 'dev')).toBe('');
  });
});

describe('장비 표의 칸(결정 86 · 87)', () => {
  const heads = (o) => P.deviceColumns(o).map((c) => c[1]); const X = (...k) => T.shownExtras(k, 'all');
  it('모두 · 물리 서버만 · 추가 자료 · 법인과 서비스를 골랐을 때', () => {
    expect(heads({})).toEqual(['이름', '종류', '상태', '폴더', '운영체제', 'vCPU', '메모리', '디스크', '호스트']); expect(heads({ view: 'bm' })).toEqual(['이름', '상태', '폴더', '운영체제', '모델', 'vCPU', '메모리', '디스크']); expect(heads({ extras: X('cpu', 'mem', 'backup', 'faults') })).toEqual(['이름', '종류', '상태', '폴더', 'vCPU', '메모리', '디스크', 'CPU 사용률', '메모리 사용률', '최근 백업', '장애']);
    expect(heads({ at: 'vn' }).slice(2, 5)).toEqual(['상태', 'vCenter', '폴더']); expect(heads({ at: 'cn' })[3]).toBe('법인'); expect(heads({ narrow: true })).toEqual(['이름', '종류', '상태', '폴더', 'vCPU', '메모리']);
  });
  it('어디 것인지 적는 칸 — 법인이면 vCenter, 서비스면 법인(한 법인 안에서는 vCenter), 폴더면 없다', () => { const k = (o) => { const a = at(o); return P.placeKey(a.t, a.svcs); }; expect([k({ sel: C('kr') }), k({ by: 'svc', svc: 'commerce' }), k({ by: 'svc', svc: 'commerce', pick: 'kr' }), k({ sel: id('kr1', 'f:1') }), k({ sel: id('us1', '') })]).toEqual(['vn', 'cn', 'vn', '', '']); });
  it('메뉴를 편 1440px 화면(표 810px)에서도 추가 자료가 없으면 옆으로 밀지 않는다 — 긴 글 칸이 남는 폭을 나눈다', () => {
    for (const o of [{}, { view: 'bm' }, { view: 'vm' }, { at: 'vn' }, { at: 'cn' }, { at: 'vn', view: 'bm' }]) expect(P.fitMin(P.deviceColumns(o)), JSON.stringify(o)).toBeLessThanOrEqual(810); for (const o of [{}, { sel: C('kr') }, { by: 'svc' }, { by: 'svc', svc: 'commerce' }]) for (const view of ['all', 'vm', 'bm']) expect(P.fitMin(P.subColumns(at(o).t, { view }))).toBeLessThanOrEqual(810);
    expect(['n', 'f', 'os', 'host', 'vn', 'cn', 'md', 'at'].every((k) => P.fitWidth(k) > 0)).toBe(true); expect(P.fitWidth('vcpu')).toBe(undefined); expect(P.fitWidth('share', 26)).toBe(26); expect(P.fitWidth('share', 26, true), '하위 표의 비중 칸은 남는 폭을 이름에 내준다').toBe(1); expect(P.fitWidth('n', undefined, true)).toBeGreaterThan(P.fitWidth('n'));
    expect(P.deviceMinWidth({}), '넓은 화면은 칸에 맞춘다').toBe(0); expect(P.deviceMinWidth({ extras: X('cpu', 'mem', 'backup', 'faults') }), '시안 SplitExtra 의 표 폭').toBe(1260); expect(P.subMinWidth(at().t, {})).toBe(0);
  });
  it('상태 — 켜짐 · 꺼짐. 물리 서버의 전원을 모르면 정상 · 장애 N, 알면 전원과 장애를 따로', () => {
    const r = (x, o) => { const s = P.runState(x, o); return [s.text, s.bad || '']; }; expect(r({ t: 'vm', st: 'on' })).toEqual(['켜짐', '']); expect(r({ t: 'vm', st: 'off' })).toEqual(['꺼짐', '']); expect(r({ t: 'vm', st: 'sus' })).toEqual(['일시 중지', '']); expect(r({ t: 'vm', st: '모르는값' })).toEqual(['모름', '']);
    expect(r({ t: 'bm', st: 'fault', flt: 2, pw: true })).toEqual(['켜짐', '장애 2']); expect(r({ t: 'bm', st: 'fault', flt: 2, pw: true }, { faultsOn: true })).toEqual(['켜짐', '']); expect(r({ t: 'bm', st: 'ok', pw: false })).toEqual(['꺼짐', '']); expect(r({ t: 'bm', st: 'ok' })).toEqual(['정상', '']); expect(r({ t: 'bm', st: 'fault', flt: 3 })).toEqual(['장애 3', '']);
  });
  it('최근 백업의 정렬 — 없음이 가장 오래됨 · 모르는 것과 물리 서버는 늘 뒤', () => { const rows = [{ n: 'a', t: 'vm', bkAt: 50 }, { n: 'b', t: 'vm' }, { n: 'c', t: 'vm', bkAt: 0 }, { n: 'd', t: 'bm', bkAt: 9 }]; const by = (dir) => T.sortRows(rows, P.cellSort, 'x.backup', dir).map((r) => r.n).join(''); expect(by('asc')).toBe('cabd'); expect(by('desc')).toBe('acbd'); });
});

describe('바로 아래 줄들의 표', () => {
  const heads = (o, x = {}) => P.subColumns(at(o).t, x).map((c) => c[1]);
  it('무엇을 골랐는가에 따른 칸', () => {
    expect(heads({})).toEqual(['법인', '상위에서 차지하는 비중(VM)', 'VM', '물리 서버', 'vCPU', '메모리', '디스크']); expect(heads({ sel: id('kr1', 'f:1') })[0]).toBe('폴더'); expect(heads({ by: 'svc' })).toEqual(['서비스', '있는 법인', '전체에서 차지하는 비중(VM)', 'VM', '물리 서버', '스토리지', '네트워크', 'vCPU', '메모리']);
    expect(heads({ by: 'svc', svc: 'commerce' })).toEqual(['법인', '있는 곳', '이 서비스에서 차지하는 비중(VM)', 'VM', '물리 서버', '스토리지', '네트워크']); expect(heads({ by: 'svc', pick: 'kr' }), '한 법인을 고른 동안에는 있는 법인이 늘 한 곳이다').not.toContain('있는 법인'); expect(heads({}, { view: 'bm' })).toEqual(['법인', '상위에서 차지하는 비중(물리 서버)', '물리 서버']);
  });
  it('이어진 장비 수를 못 읽었으면 0 이 아니라 null · 읽지 못한 줄은 모든 칸이 값이 없다', () => {
    const { t } = at({ by: 'svc', svc: 'data' }); const rows = P.subRows(t, { view: 'all', off: true, counts: { st: { kr: 2 }, net: { kr: 5 }, netIssue: { reason: 'x' } } }); expect(rows.map((r) => [r.k.n, r.st, r.net, r.share?.text ?? null])).toEqual([['KR 법인', 2, null, '100%'], ['AP 법인', null, null, null]]); expect(P.subRows(t, { view: 'all', off: true })[0].st).toBe(null); expect(P.subSort(rows[1], 'vm')).toBe(null); expect(P.subSort(rows[1], 'n')).toBe('AP 법인');
  });
  it('찾은 것이 0 인데 이음을 모르는 서버가 있으면 0 이 아니라 모름 · 찾은 것이 있으면 그 수와 모르는 수 · 객체에 본래 있는 이름의 서비스', () => {
    const { t } = at({ by: 'svc', svc: 'commerce' }); const rows = P.subRows(t, { view: 'all', off: true, counts: { st: { kr: 0, us: 3 }, net: { kr: 0, us: 0 }, stUnk: { kr: 4, us: 2 }, netUnk: {} } }); expect(rows.map((r) => [r.st, r.stU, r.net, r.netU])).toEqual([[null, 4, 0, 0], [3, 2, 0, 0]]);
    const d = { ...DATA, svcs: { by: 'corp', list: [{ id: 'constructor', n: 'constructor', s: st(6), corps: [{ id: 'kr', label: 'KR 법인', s: st(6), at: [['kr1', 'f:4']] }] }] } }; expect(P.subRows(at({ by: 'svc' }, d).t, { view: 'all', off: true, counts: { st: {}, net: { constructor: 2 } } }).map((r) => [r.st, r.net])).toEqual([[null, 2]]);
  });
});

describe('이어진 스토리지 · 네트워크(결정 72 ~ 80 · 92 ~ 98)', () => {
  it('계산하지 못했으면 수가 아니라 — 와 까닭 · 직접 넣은 줄이 있어도 전체 수는 모른다', () => { const g = { n: 1, hand: 1, issue: { reason: ['SAN 스위치를 읽지 못했습니다', ''] } }; expect(P.gearCount(g)).toBe(null); expect(P.issuesOf(g)).toEqual(['SAN 스위치를 읽지 못했습니다']); expect(P.gearCount({ n: 0 })).toBe(0); expect(P.gearCount(null)).toBe(null); expect(P.howText('net', { sure: 2, guess: 3, hand: 0 })).toBe('확정 2 · 후보 3'); expect(P.howText('st', { sure: 1, guess: 2, hand: 1 })).toBe('확정 1 · 추정 2 · 직접 넣음 1'); });
  it('이어진 서버 — 직접 넣기만 한 것은 모른다', () => { expect(P.serversText({ hosts: 7, bms: 2 })).toBe('호스트 7 · 물리 서버 2'); expect(P.serversText({ hosts: 3, bms: 0 })).toBe('호스트 3'); expect(P.serversText({ hosts: 0, bms: 2 })).toBe('물리 서버 2'); expect(P.serversText({})).toBe(null); });
  it('FC 가 없는 호스트 · 호스트를 모르는 VM 도 말없는 0 이 아니다', () => {
    expect([P.gearCount({ n: 0, noFc: 1 }), P.gearCount({ n: 0, noHost: 1 }), P.gearCount({ n: 0 }), P.gearCount({ n: 2, noFc: 9 })]).toEqual([null, null, 0, 2]);
    const s = P.gearNotes('st', { noFc: 4, noHost: 2 }); expect(s).toHaveLength(2); expect(s[0]).toBe('호스트 4대는 FC HBA 가 없습니다 — iSCSI · NFS 로 쓰는 스토리지는 이 자료로 알 수 없습니다'); expect(s[1]).toMatch(/^VM 2대는 올라간 호스트를 읽지 못해 어느 스토리지에 /); expect(P.gearNotes('net', { noHost: 2 })[0]).toMatch(/어느 네트워크 장비에 /);
  });
  it('막대 글 — 한 법인을 고른 동안에는 조각이 폴더로 가므로 그렇게 말한다', () => {
    expect(P.barLabel(at({ by: 'svc', svc: 'commerce' }).t, 'all')).toContain('그 법인의 이 서비스로 갑니다'); const t = at({ by: 'svc', svc: 'commerce', pick: 'kr' }).t; expect(t.kids[0].bar).toEqual({ place: ['kr1', 'f:1'] }); expect(P.barLabel(t, 'all')).toContain('그 법인의 이 폴더로 갑니다'); expect(P.noteOf(t, 'sub')).toBe('줄을 누르면 그 법인의 이 폴더로 갑니다 · 제목을 누르면 정렬'); expect(t.kids[0].tip).toBe('폴더가 2곳입니다 — 첫 폴더로 갑니다');
  });
  it('모르는 서버를 없다고 하지 않는다', () => { expect(P.gearNotes('st', { unk: 3, unkBm: 2 })).toEqual(['호스트 3대는 어느 스토리지에 이어져 있는지 알 수 없습니다 — HBA 나 스위치 쪽 자료를 읽지 못했습니다', '물리 서버 2대는 스토리지로 이어지는 자료를 수집하지 않습니다']); expect(P.gearNotes('net', {})).toEqual([]); expect(P.dsNote({ noCfg: 4 })).toContain('VM 4대는'); expect(P.dsNote({ noCfg: 0 })).toBe(''); });
  it('찾은 것이 없고 모르는 것이 있으면 수는 — · 빈 글은 ‘확인된 것이 없다’ — 없다고 단정하지 않는다', () => {
    expect([P.gearCount({ n: 0, unk: 2 }), P.gearCount({ n: 0, unkBm: 1 }), P.gearCount({ n: 0, noCfg: 3 }), P.gearCount({ n: 2, unk: 9 }), P.gearCount({ n: 0, unk: 0, unkBm: 0 })]).toEqual([null, null, null, 2, 0]);
    expect([P.gearEmpty('st', { n: 0 }), P.gearEmpty('net', { n: 0, unk: 1 }), P.gearEmpty('ds', {}), P.gearEmpty('ds', { noCfg: 1 })]).toEqual(['이어진 스토리지가 없습니다', '이어진 것으로 확인된 네트워크 장비가 없습니다', 'VM 이 쓰는 데이터스토어가 없습니다', 'VM 이 쓰는 것으로 확인된 데이터스토어가 없습니다']);
  });
  it('정렬 — 확정 · 추정 · 직접 넣음 순, 모르는 수는 뒤', () => { const rows = [{ n: 'a', how: 'hand' }, { n: 'b', how: 'sure', hosts: 2 }, { n: 'c', how: 'guess', hosts: 9, bms: 1 }]; const by = (k, d) => T.sortRows(rows, P.gearSort, k, d).map((r) => r.n).join(''); expect(by('how', 'asc')).toBe('bca'); expect(by('hosts', 'desc')).toBe('cba'); expect(by('hosts', 'asc')).toBe('bca'); });
});

describe('찾은 것(결정 64 · 65)', () => {
  const res = { n: 7, devs: [{ key: 'v1', t: 'vm', n: 'web-01', vc: 'kr1', k: 'f:2' }, { key: 'b1', t: 'bm', n: 'web-db', vc: 'zz', k: 'f:9' }] };
  it('폴더 다음 장비 · 경로는 바로 위까지 · 장비는 든 폴더까지 · 더 있으면 외 N대', () => {
    const { tree } = at(); const f = P.foundItems(tree, 'WEB', res); expect(f.items.map((x) => x.h || x.more || [x.n, x.path, x.ct ?? null, x.dev || ''])).toEqual(['폴더 1', ['Web', 'KR 법인 › vcenter-kr1 › Commerce', '20', ''], '장비 7', ['web-01', 'KR 법인 › vcenter-kr1 › Commerce › Web', null, 'v1'], ['web-db', '', null, 'b1'], '… 외 5대']); expect(f).toMatchObject({ n: 8, folders: 1 });
    expect(P.foundItems(tree, 'us1', null).items[1]).toMatchObject({ n: 'vcenter-us1', path: 'US 법인' }); expect(P.foundItems(tree, 'data', null).items.map((x) => x.ct ?? x.h)).toEqual(['폴더 2', '6', '—']);
  });
  it('한 법인을 고른 동안 경로 앞에 그 법인을 붙인다', () => { const { tree, lay } = at({ pick: 'kr' }); expect(P.foundItems(tree, 'web', null, { prefix: lay.cur.label }).items[1].path).toBe('KR 법인 › vcenter-kr1 › Commerce'); });
  it('고른 줄까지의 길만 편다 — 이미 편 것 · 다른 줄은 건드리지 않는다(지난 결함: 찾는 동안 훑은 폴더가 모두 펴진 채 남음)', () => { const { tree } = at(); expect(closedAbove(tree, id('kr1', 'f:2'), new Set())).toEqual([id('kr1', 'f:1'), id('kr1', ''), C('kr')]); expect(closedAbove(tree, id('kr1', 'f:2'), new Set([C('kr'), id('us1', '')]))).toEqual([id('kr1', 'f:1'), id('kr1', '')]); expect(closedAbove(tree, '', new Set())).toEqual([]); expect(closedAbove(tree, id('kr1', '없음'), new Set())).toEqual([]); expect(closedAbove(null, 'x', new Set())).toEqual([]); });
});

describe('위 줄 · 좁은 화면의 경로 단추', () => {
  it('합계 글 — 보기에 맞는 수만 · 읽은 곳이 없으면 —', () => { const s = (o, view, d) => P.totalsOf(at(o, d).lay, { view, off: true }); expect(s({}, 'all')).toEqual({ name: '전체', nums: [['75', 'VM'], ['0', '물리 서버']], vcs: 'vCenter 4곳' }); expect(s({ pick: 'kr' }, 'vm')).toEqual({ name: 'KR 법인', nums: [['50', 'VM']], vcs: 'vCenter 2곳' }); expect(s({}, 'all', { ...DATA, vcs: DATA.vcs.map((v) => ({ ...v, state: 'unread' })) }).nums[0][0]).toBe('—'); });
  it('경로 단추 — 바로 위까지만 옅게, 이름은 굵게', () => { const p = (o) => { const x = P.pickText(at(o).t); return [x.pre, x.name, x.side]; }; expect(p({})).toEqual(['', '전체 법인', ' · 법인 3곳 · vCenter 4곳']); expect(p({ sel: id('kr1', 'f:1') })).toEqual(['… › vcenter-kr1 › ', 'Commerce', '']); expect(p({ by: 'svc', svc: 'commerce' })).toEqual(['전체 서비스 › ', 'Commerce', ' · 법인 2곳']); expect(p({ sel: id('us1', '') })).toEqual(['', 'US 법인', ' · vcenter-us1']); });
  it('기억해 둔 보는 기준은 아는 것만', () => { expect([P.byOr('svc'), P.byOr('corp'), P.byOr(null), P.byOr('constructor')]).toEqual(['svc', 'corp', 'corp', 'corp']); });
});

describe('시안의 글 · 값과 같다', () => {
  const here = path.dirname(fileURLToPath(import.meta.url)); const dir = path.resolve(here, '../../../../../docs/design/svc-inventory-vcenter-tree'); const raw = (n) => fs.readFileSync(path.join(dir, `${n}.dc.html`), 'utf8'); const board = (n) => raw(n).replace(/<[^>]*>/g, '').replace(/\s+/g, ' '); const read = (f) => fs.readFileSync(path.join(here, f), 'utf8');
  const src = ['Main.jsx', 'Detail.jsx', 'Links.jsx', 'TreeBody.jsx', 'CorpPicker.jsx', 'svcTreeSplit.js', 'svcTreeCorp.js', 'svcTreeText.js'].map(read).join('\n');
  it.each([
    ['SplitAll', ['법인별', '서비스별', '폴더 · 장비 이름 찾기', '꺼진 VM 포함', '추가 자료', '법인 · vCenter · 폴더', '올라간 호스트']], ['SplitFolder', ['물리 서버 먼저 · ', '제목을 누르면 정렬', '운영체제']], ['SplitFind', ['지우면 폴더 구조로 돌아갑니다', '찾은 것']],
    ['SplitSvcAll', ['서비스 — 이름이 같은 폴더를 모음', '있는 ', '전체에서 차지하는 비중']], ['SplitSvc', ['개를 모았습니다', '이 서비스에서 차지하는 비중', '있는 곳']], ['SplitUnread', ['합계와 장비를 알 수 없어 ‘—’ 로 둡니다.', '전체 합계에서도 빠져 있습니다.', '읽지 못해 보여 줄 장비가 없습니다', '마지막으로 읽은 때 ']],
    ['SplitUnified', ['서버 · 스토리지 · 네트워크를 한 화면에', '모두 보기 ›', 'VM 이 쓰는 데이터스토어', ' · VM 이 많은 순']], ['SplitStorage', ['스토리지 장비', '직접 넣기 · 빼기는 설정에서 ›', '이어진 근거', 'SAN 조닝 · 스토리지 하나', 'SAN 조닝 · 스토리지 여럿', '전체 용량']], ['SplitNetwork2', ['네트워크 장비', '이어진 서버', '확정 · 후보 · 직접 넣음을 나눠 보입니다', '직접 맞춘 포트', 'HBA WWN 로그인', '포트 설명에 서버 이름']],
    ['SplitExtra', ['CPU 사용률', '메모리 사용률', '최근 백업', '옆으로 밀어 봅니다']], ['SplitNarrowTree', ['줄을 누르면 닫히고 아래에 그 자원이 나옵니다']],
  ])('%s', (name, list) => { const b = board(name); for (const t of list) { expect(b, `시안 ${name}: ${t}`).toContain(t); expect(src, `화면: ${t}`).toContain(t); } });
  const heads = (n) => [...raw(n).matchAll(/<table\b[\s\S]*?<\/thead>/g)].map((m) => [...m[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((x) => x[1].replace(/<[^>]*>/g, '').replace(/[⇅▲▼]/g, '').trim()));
  it('표의 칸 이름과 순서', () => {
    const c = (list) => list.map((x) => x[1]); expect(heads('SplitFolder')[0]).toEqual(c(P.deviceColumns({}))); expect(heads('SplitExtra')[0]).toEqual(c(P.deviceColumns({ extras: T.shownExtras(['cpu', 'mem', 'backup', 'faults'], 'all') }))); expect(heads('SplitAll')[0]).toEqual(c(P.subColumns(at().t, {}))); expect(heads('SplitSub')[0]).toEqual(c(P.subColumns(at({ sel: id('kr1', 'f:1') }).t, {})));
    expect(heads('SplitSvcAll')[0]).toEqual(c(P.subColumns(at({ by: 'svc' }).t, {}))); expect(heads('SplitSvc')[0]).toEqual(c(P.subColumns(at({ by: 'svc', svc: 'commerce' }).t, {}))); expect(heads('SplitNarrow')[0]).toEqual(c(P.deviceColumns({ narrow: true })));
  });
  it('막대의 글 · 안내 글', () => { expect(board('SplitAll')).toContain(P.barLabel(at().t, 'all')); expect(board('SplitFolder')).toContain(P.barLabel(at({ sel: id('kr1', 'f:1') }).t, 'all')); expect(board('SplitCorp')).toContain(P.barLabel(at({ sel: C('kr') }).t, 'all')); expect(board('SplitSvc')).toContain(P.barLabel(at({ by: 'svc', svc: 'commerce' }).t, 'all')); expect(board('SplitSvcAll')).toContain(P.barLabel(at({ by: 'svc' }).t, 'all')); expect(board('SplitStorage')).toContain(P.hostNote(at({ sel: id('kr1', 'f:1') }).t)); });
  it('막대의 마우스 글 — 많은 열둘 다음의 나머지', () => { expect(raw('SplitAll')).toMatch(/title="나머지 — VM [\d,]+대\(\d+%\)"/); expect(src).toContain("n: '나머지'"); });
  it('세 색과 법인 미지정의 회색 · 대문자 변환 없음 · 쓰는 호출 없음', () => { for (const c of [...T.VC_COLORS, CORP_GRAY]) expect(raw('SplitAll')).toContain(c); const css = read('svcTreeSplit.css') + read('svcTree.css'); expect(css).not.toMatch(/text-transform/); for (const m of read('svcTree.css').matchAll(/^\.([a-z]+)/gm)) expect(m[1]).toBe('svt'); expect(src).not.toMatch(/sendJson|postJson|putJson|deleteJson/); });
});

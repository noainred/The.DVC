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
import { corpLayout, CORP_GRAY } from './svcTreeCorp.js';
import { stripComments } from '../../../test/_stripComments.js';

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
  it('고른 줄까지의 길만 편다 — 이미 편 것 · 다른 줄은 건드리지 않는다(지난 결함: 찾는 동안 훑은 폴더가 모두 펴진 채 남음)', () => {
    const { tree } = at(); const up = T.ancestorsOf(tree, id('kr1', 'f:2')); expect(up).toEqual([id('kr1', 'f:1'), id('kr1', ''), C('kr')]); const open = (opened, o = {}) => P.pathPlan({ path: '', key: 'k', rowKey: 'n:x', above: up, opened: new Set(opened), ...o })?.open;
    expect(open([])).toEqual(up); expect(open([C('kr'), id('us1', '')])).toEqual([id('kr1', 'f:1'), id('kr1', '')]); expect(open(up)).toEqual([]); expect(open([], { above: [] })).toEqual([]);
  });
  it('길 펴기의 판정(pathPlan) — 묶음은 방금 고른 때만 · 위 줄 하나는 고른 뒤 한 번만(장부 = 고른 뒤 본 위 줄 전부) · 접은 뒤에는 묶음을 펴지 않는다', () => {
    const K = (rowKey, above = []) => P.pathKeyOf({ rowKey, above }); const plan = (o) => P.pathPlan({ rowKey: 'n:a', above: ['f1', 'vc'], opened: new Set(), ...o, key: o.key ?? K(o.rowKey ?? 'n:a', o.above ?? ['f1', 'vc']) });
    // 할 일 없음 — 열쇠가 없다(찾는 중 · 대역) · 같은 줄이고 새 위 줄이 없다
    expect(P.pathPlan()).toBe(null); expect(plan({ key: '' })).toBe(null); expect(plan({ path: K('n:a', ['f1', 'vc']) })).toBe(null);
    // 방금 골랐다(path 가 빔) — 묶음 · 닫힌 위 줄 전부 · 보이게 맞춤. 장부(next)에는 펴 있던 위 줄도 적는다(이미 다뤘다)
    expect(plan({ path: '' })).toEqual({ unfold: true, open: ['f1', 'vc'], show: true, next: K('n:a', ['f1', 'vc']) }); expect(plan({ path: '', opened: new Set(['vc']) })).toMatchObject({ open: ['f1'], next: K('n:a', ['f1', 'vc']) });
    // 다른 줄의 장부가 적혀 있다(사람이 고른 것이 아니다 — 고른 줄이 없어졌다 돌아옴 · 묶는 꼴이 바뀜) — 묶음은 그대로, 위 줄은 닫힌 것 전부 · 장부는 새로
    expect(plan({ path: K('n:b', ['f1', 'vc', 'zz']) })).toEqual({ unfold: false, open: ['f1', 'vc'], show: true, next: K('n:a', ['f1', 'vc']) }); expect(plan({ path: K('h:corp') })).toEqual({ unfold: false, open: ['f1', 'vc'], show: true, next: K('n:a', ['f1', 'vc']) });
    // 같은 줄 — 위 줄만 달라졌다: 새로 생긴 위 줄만 편다. 장부에 있는 것이 닫혀 있으면 사람이 접은 것(3차 점검 — 자료를 다시 받기만 해도 접은 vCenter 줄이 펴졌다)
    expect(plan({ path: K('n:a', ['f1', 'vc']), above: ['f1', 'vc', 'c:kr'] }), '법인 줄이 생김 — 접어 둔 vc 는 그대로 · 맞춤은 요청하지 않는다(보고 있었는지는 목록이 안다 — watchStep)').toEqual({ unfold: false, open: ['c:kr'], show: false, next: K('n:a', ['f1', 'vc', 'c:kr']) });
    expect(plan({ path: K('n:a', ['f9', 'vc']), above: ['f1', 'vc'] }), '폴더가 옮겨짐 — 옛 위 줄도 장부에 남는다').toMatchObject({ open: ['f1'], next: K('n:a', ['f9', 'vc', 'f1']) });
    expect(plan({ path: K('n:a', ['f1']), above: ['f1', 'vc'], opened: new Set(['vc']) }), '새 위 줄이 이미 펴 있다 — 펴지 않고 장부에만').toMatchObject({ open: [], next: K('n:a', ['f1', 'vc']) }); expect(plan({ path: K('n:ab', ['f1', 'vc']) }).open, '이름이 앞부분만 같은 다른 줄').toEqual(['f1', 'vc']);
    // ★ 위 줄이 없어졌다 돌아온다([f1, vc, 법인] → [f1, vc] → [f1, vc, 법인] — 법인을 골랐다 '전체 법인' 으로 · 법인 목록을 한 번 못 읽음): 없어진 동안 장부를 줄이지 않는다 —
    //   돌아온 법인 줄은 새 위 줄이 아니다. 접어 두었으면 그대로다(4차 점검 — 바로 앞의 위 줄만 기억하던 판은 다시 폈다)
    expect(plan({ path: K('n:a', ['f1', 'vc', 'c:kr']), above: ['f1', 'vc'] }), '법인 줄이 없어짐 — 할 일도 없고 장부도 그대로').toBe(null);
    expect(plan({ path: K('n:a', ['f1', 'vc', 'c:kr']), above: ['f1', 'vc', 'c:kr'] }), '법인 줄이 돌아옴 — 접어 둔 채').toBe(null);
    // 고른 뒤 그 줄이 나타나기 전에 사람이 묶음의 화살표를 눌렀다(PATH_HELD) — 묶음을 펴지 않는다. 위 줄은 편다(접은 묶음 안이라 보이지 않는다)
    expect(plan({ path: P.PATH_HELD })).toEqual({ unfold: false, open: ['f1', 'vc'], show: true, next: K('n:a', ['f1', 'vc']) }); expect(P.PATH_HELD).not.toBe(''); expect([K('h:corp'), K('s:web'), K('n:a', ['x'])]).not.toContain(P.PATH_HELD);
    // 머리 — 펼 길도 맞출 줄도 없다(장부만 적는다) · 서비스 줄 — 위 줄이 없다
    expect(P.pathPlan({ path: '', key: K('h:corp'), rowKey: 'h:corp' })).toEqual({ unfold: false, open: [], show: false, next: 'h:corp' }); expect(P.pathPlan({ path: '', key: K('s:web'), rowKey: 's:web' })).toEqual({ unfold: true, open: [], show: true, next: 's:web' });
    expect(P.pathPlan({ path: 'h:corp', key: K('h:corp'), rowKey: 'h:corp' }), '머리 — 두 번째는 할 일 없음').toBe(null);
  });
  it('고른 줄을 보고 있었는가(watchStep · rowSeen) — 자료가 바뀌어 밀려났을 때: 보고 있었으면 맞춘다 · 사람이 접고 편 것이면 그대로 · 숨은 동안은 기억한다(5차 점검)', async () => {
    const B = await import('./TreeBody.jsx'); const S = B.watchStep; const W = (o) => ({ ...B.WATCH0, gen: 1, trail: 'a', there: true, ...o }); const N = (o) => ({ there: true, seen: true, gen: 1, trail: 'a', ...o });
    // 온전히 보이는가 — 위 · 아래 4px 여유 + 붙은 머리가 가리는 높이
    expect(B.rowSeen({ y: 4, b: 36, top: 0, h: 200 })).toBe(true); expect(B.rowSeen({ y: 3, b: 35, top: 0, h: 200 })).toBe(false); expect(B.rowSeen({ y: 164, b: 196, top: 0, h: 200 })).toBe(true); expect(B.rowSeen({ y: 165, b: 197, top: 0, h: 200 })).toBe(false);
    expect(B.rowSeen({ y: 40, b: 72, top: 0, h: 200, hid: [36, 0] })).toBe(true); expect(B.rowSeen({ y: 39, b: 71, top: 0, h: 200, hid: [36, 0] })).toBe(false); expect(B.rowSeen({ y: 130, b: 162, top: 0, h: 200, hid: [0, 34] })).toBe(true); expect(B.rowSeen({ y: 131, b: 163, top: 0, h: 200, hid: [0, 34] })).toBe(false);
    expect(B.rowSeen({ y: 540, b: 572, top: 500, h: 200 })).toBe(true); expect(B.rowSeen({ y: 440, b: 472, top: 500, h: 200 }), '위로 지나갔다').toBe(false);
    // 처음 — 아무것도 보고 있지 않다. 줄이 보이면 보고 있는 것이 된다(맞추지는 않는다)
    expect(S(B.WATCH0, N({}))).toEqual({ show: false, next: { on: true, want: false, gen: 1, trail: 'a', there: true } }); expect(S(B.WATCH0, N({ seen: false })).next.on).toBe(false); expect(S(B.WATCH0, N({ there: false, seen: undefined }))).toEqual({ show: false, next: { on: false, want: false, gen: 1, trail: 'a', there: false } });
    // ① 보고 있었는데 자료가 바뀌어 안 보인다 — 맞춘다(맞춘 뒤에는 보고 있다)
    expect(S(W({ on: true }), N({ seen: false, gen: 2 }))).toEqual({ show: true, next: { on: true, want: false, gen: 2, trail: 'a', there: true } }); expect(S(W({ on: true }), N({ seen: false, trail: 'a\u0001c' })).show, '길을 폈다').toBe(true);
    expect(S(W({ on: true }), N({ gen: 2 })).show, '여전히 보인다').toBe(false); expect(S(W({ on: false }), N({ seen: false, gen: 2 })), '딴 데를 보고 있었다').toEqual({ show: false, next: { on: false, want: false, gen: 2, trail: 'a', there: true } });
    // ② 사람이 접고 편 그리기(자료 · 길이 그대로) — 밀려나도 맞추지 않고, 이제 보고 있지 않다
    expect(S(W({ on: true }), N({ seen: false }))).toEqual({ show: false, next: { on: false, want: false, gen: 1, trail: 'a', there: true } }); expect(S(W({ on: false }), N({})).next.on, '다시 보이게 됐다').toBe(true);
    // ③ 줄이 목록에 없다 — 사람이 접어 숨겼으면 보고 있지 않다 · 자료(길) 탓이면 앞의 값을 지킨다 · 계속 없으면 그대로
    expect(S(W({ on: true }), N({ there: false })).next, '사람이 접었다').toEqual({ on: false, want: false, gen: 1, trail: 'a', there: false }); expect(S(W({ on: true }), N({ there: false, gen: 2 })).next, '자료 탓').toEqual({ on: true, want: false, gen: 2, trail: 'a', there: false });
    expect(S(W({ on: true, there: false }), N({ there: false })).next.on, '그 뒤 다른 것이 다시 그려져도').toBe(true); expect(S(W({ on: false, there: false }), N({ there: false, gen: 2 })).next.on).toBe(false);
    // ④ 숨었다 돌아옴 — 길을 펴서 돌아왔으면(장부가 바뀐다) 맞춘다. 자료만으로 돌아왔으면 맞추지 않는다(숨은 동안 딴 데를 봤을 수 있다) · 사람이 펴서 돌아온 것도
    const hid = S(W({ on: true }), N({ there: false, gen: 2 })).next; expect(S(hid, N({ seen: false, gen: 2, trail: 'a\u0001c' })).show, '길 펴기').toBe(true); expect(S(hid, N({ seen: false, gen: 3 })), '자료만').toEqual({ show: false, next: { on: false, want: false, gen: 3, trail: 'a', there: true } });
    expect(S(hid, N({ seen: false, gen: 2 })).show, '사람이 폈다').toBe(false); expect(S(hid, N({ seen: true, gen: 2, trail: 'a\u0001c' })), '돌아왔는데 이미 보인다').toEqual({ show: false, next: { on: true, want: false, gen: 2, trail: 'a\u0001c', there: true } });
    // ⑤ 갚지 못한 맞춤(want — 6차 점검) — 사람이 골랐을 때(범위를 바꿨을 때 · 새로 그렸을 때) 그 줄이 목록에 없었다. 길이 펴져 나타난 그리기에서 갚는다(보고 있지 않았어도) · 한 번만
    const owe = W({ want: { gen: 1 }, there: false }); expect(S(owe, N({ seen: false, trail: 'a\u0001c' })), '길이 펴져 나타났다').toEqual({ show: true, next: { on: true, want: false, gen: 1, trail: 'a\u0001c', there: true } });
    expect(S(owe, N({ trail: 'a\u0001c' })), '나타났는데 이미 보인다').toEqual({ show: false, next: { on: true, want: false, gen: 1, trail: 'a\u0001c', there: true } });
    expect(S(owe, N({ seen: false })), '사람이 펴서 나타났다 — 갚지 않고 지운다(편 줄을 보려는 것이다)').toEqual({ show: false, next: { on: false, want: false, gen: 1, trail: 'a', there: true } }); expect(S(owe, N({ seen: false, gen: 2 })), '자료만으로 나타났다').toEqual({ show: false, next: { on: false, want: false, gen: 2, trail: 'a', there: true } });
    for (const now of [N({ there: false }), N({ there: false, trail: 'b' })]) expect(S(owe, now), '같은 자료 안에서 줄이 없는 동안에는 그대로 둔다(다른 것이 다시 그려져도 · 길이 바뀌어도)').toEqual({ show: false, next: { on: false, want: { gen: 1 }, gen: 1, trail: now.trail, there: false } });
    expect(S(S(S(owe, N({ there: false })).next, N({ there: false })).next, N({ seen: false, trail: 'c' })).show, '여러 그리기 뒤에 길이 펴져도 갚는다').toBe(true); expect(S(W({ want: false, there: false }), N({ seen: false, trail: 'b' })).show, '빚이 없으면 맞추지 않는다').toBe(false);
    // 빚은 그때의 자료에서만 유효하다(7차 점검) — 줄이 없는 채 자료가 바뀌면 지운다: 한참 뒤 폴더가 옮겨져(새 위 줄 → 길이 바뀐다) 나타나도 갚지 않는다. 갚는 그리기에 자료가 함께 바뀐 것은 갚는다(아직 지우기 전이다)
    const stale = S(owe, N({ there: false, gen: 2 })).next; expect(stale, '자료가 바뀌었다 — 지운다').toEqual({ on: false, want: false, gen: 2, trail: 'a', there: false }); expect(S(stale, N({ seen: false, gen: 2, trail: 'a\u0001c' })).show, '뒤늦게 갚지 않는다').toBe(false);
    expect(S(owe, N({ seen: false, gen: 2, trail: 'a\u0001c' })).show, '길 펴기와 자료가 한 그리기에').toBe(true); expect(S(W({ want: { gen: 1 }, gen: 0, there: false }), N({ there: false })).next.want, '빚을 적은 그리기에 자료도 바뀌었다(자료가 와서 고른 줄이 정해진 때) — 그 자료의 빚이다').toEqual({ gen: 1 });
    // 불변식 — 맞추는 것은 '(보고 있었거나 갚을 것이 있고) · 지금 안 보이고 · 자료나 길이 바뀐 그리기' 뿐이다 · 갚는 것은 길이 바뀐 그리기뿐. 받은 것을 고치지 않는다
    let seed = 5; const rnd = (n) => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; }; let shows = 0; let paid = 0;
    for (let k = 0; k < 4000; k += 1) { const w = Object.freeze({ on: !!rnd(2), want: rnd(2) ? Object.freeze({ gen: rnd(2) }) : false, gen: rnd(2), trail: ['a', 'b'][rnd(2)], there: !!rnd(2) }); const now = { there: !!rnd(2), seen: !!rnd(2), gen: rnd(2), trail: ['a', 'b'][rnd(2)] }; const o = S(w, now); if (o.show) shows += 1;
      if (o.show) { expect((w.on || w.want) && now.there && !now.seen && (w.gen !== now.gen || w.trail !== now.trail), JSON.stringify([w, now])).toBe(true); expect(o.next.on).toBe(true); if (!w.on) { expect(w.trail !== now.trail, '갚는 것은 길이 바뀐 때만').toBe(true); paid += 1; } }
      if (w.gen === now.gen && w.trail === now.trail) expect(o.show, '사람이 접고 편 그리기').toBe(false); if (!w.on && !w.want) expect(o.show).toBe(false); expect(o.next.want, '나타나면 지우고 · 자료가 바뀌면 지우고 · 그 밖에는 그대로').toBe(!now.there && w.want && w.want.gen === now.gen ? w.want : false); expect(o.next).toMatchObject({ gen: now.gen, trail: now.trail, there: now.there }); if (now.there && !o.show) expect(o.next.on).toBe(now.seen); }
    expect(shows, '헛돌지 않았다').toBeGreaterThan(100); expect(paid, '갚은 것도 돌았다').toBeGreaterThan(30);
  });
  it('길 펴기의 불변식 — 사람이 고른 뒤, 위 줄 하나를 저절로 펴는 것은 많아야 한 번이다(위 줄이 어떻게 오가든 · 사람이 무엇을 접든)', () => {
    // 무작위로 위 줄을 바꾸고(자료 재수신 · 법인 고르기 · 폴더 옮김) 사람이 접는다 — 판정과 적기를 Main 의 효과처럼 잇는다(할 일이 없을 때까지)
    let seed = 20261226; const rnd = (n) => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };   // mulberry32 — 곱을 Math.imul 로(그냥 곱하면 2^53 을 넘어 아래 비트가 죽는다: rnd(2) 가 늘 0)
    const U = ['f1', 'f2', 'vc', 'c:kr', 'c:us']; let folds = 0; let back = 0;
    for (let round = 0; round < 60; round += 1) {
      let nav = { sel: 'a', grp: 'corp', path: '', opened: new Set() }; const auto = new Map(); let unfolds = 0; const gone = new Set();
      for (let step = 0; step < 40; step += 1) {
        const above = U.filter(() => rnd(3) > 0); const key = P.pathKeyOf({ rowKey: 'n:a', above }); above.forEach((id) => { if (gone.has(id) && !nav.opened.has(id)) back += 1; }); U.forEach((id) => (above.includes(id) ? gone.delete(id) : auto.has(id) && gone.add(id)));
        for (let k = 0; k < 4; k += 1) { const was = nav.path || ''; const plan = P.pathPlan({ path: was, key, rowKey: 'n:a', above, opened: nav.opened }); if (!plan) break; expect(k, '두 번 안에 가라앉는다').toBeLessThan(2); if (plan.unfold) unfolds += 1; plan.open.forEach((id) => auto.set(id, (auto.get(id) || 0) + 1)); nav = P.navTo.path(nav, { was: { path: was, grp: nav.grp, sel: nav.sel, svc: nav.svc }, key: plan.next, open: plan.open }); }
        expect(above.every((id) => nav.path.split(P.PATH_SEP).includes(id)), '지금의 위 줄은 모두 장부에 있다').toBe(true);
        if (rnd(2)) { const open = [...nav.opened]; if (open.length) { const next = new Set(nav.opened); next.delete(open[rnd(open.length)]); nav = { ...nav, opened: next }; folds += 1; } }   // 사람이 하나를 접는다
      }
      expect([...auto.values()].every((n) => n === 1), `저절로 편 횟수 ${JSON.stringify([...auto])}`).toBe(true); expect(unfolds, '묶음은 고른 그때 한 번').toBe(1);
    }
    expect(folds, '헛돌지 않았다 — 사람이 접은 횟수(불변식이 지켜지면 위 줄마다 한 번씩이 끝이다: 60회 × 5)').toBe(300); expect(back, '헛돌지 않았다 — 없어졌던 위 줄이 접힌 채 돌아온 횟수').toBeGreaterThan(1000);
  });
  it('길 펴기 효과는 판정 때 본 것(path · 고른 것)을 그대로 넘긴다 — 적는 순간의 값(c)을 넘기면 ‘그 사이 다시 골랐다’ 를 가릴 수 없다(소스 단언 — 시험 도구는 갱신을 바로 반영해 그 틈을 만들지 못한다)', () => {
    const m = stripComments(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'Main.jsx'), 'utf8')); expect(m).toMatch(/const was = \{ path: nav\.path \|\| '', grp: nav\.grp, sel: nav\.sel, svc: nav\.svc \}; const plan = pathPlan\(\{ path: was\.path, key: pathKey, rowKey, above, opened: nav\.opened \}\); if \(!plan\) return;/);
    expect(m).toMatch(/setNav\(\(c\) => navTo\.path\(c, \{ was, key: plan\.next, open: plan\.open \}\)\)/); expect(m).toMatch(/setNav\(\(c\) => navTo\.arrow\(c, id\)\)/);
  });
  it('길을 폈다고 적기(navTo.path) · 묶음의 화살표(navTo.arrow) — 그 사이에 사람이 다시 골랐으면 적지 않는다 · 고른 줄이 나타나기 전에 접은 묶음은 끝난 것으로', () => {
    const c = { sel: 'a', grp: 'corp', path: '', opened: new Set(['x']) }; const W = (o) => ({ path: o.path || '', grp: o.grp, sel: o.sel, svc: o.svc }); const n = P.navTo.path(c, { was: W(c), key: 'k1', open: ['y'] }); expect(n).toMatchObject({ sel: 'a', path: 'k1' }); expect([...n.opened]).toEqual(['x', 'y']); expect(c.opened.has('y'), '받은 것을 고치지 않는다').toBe(false);
    expect(P.navTo.path(c, { was: W(c), key: 'k1' }).opened, '펼 것이 없으면 그대로').toBe(c.opened); const bare = { sel: 'a', opened: c.opened }; expect(P.navTo.path(bare, { was: W(bare), key: 'k1' }).path, '처음(path · grp 가 없다)').toBe('k1');
    // 판정을 낸 뒤에 사람이 다시 골랐다(path 가 달라졌다) — 옛 장부를 덮어쓰지 않는다('방금 골랐다' 가 지워지면 접힌 묶음이 펴지지 않는다)
    const again = { ...c, path: '' }; expect(P.navTo.path(again, { was: { ...W(c), path: 'k0' }, key: 'k1', open: ['y'] }), '받은 그대로').toBe(again); const done = { ...c, path: 'k1' }; expect(P.navTo.path(done, { was: W(c), key: 'k1' }), '두 번 돌아도 한 번').toBe(done);
    // ★ path 는 그대로('')인데 고른 것이 달라졌다 — 대역이던 줄이 나타나 적으려는 사이 사람이 다른 것을 골랐다(4차 점검: path 만 견줘 옛 줄의 장부를 새로 고른 것 위에 적었다)
    for (const [name, next] of [['서비스를 고름', P.navTo.svc(c, 'x')], ['다른 줄을 고름', P.navTo.row(c, 'b')], ['머리를 고름', P.navTo.head(c, 'corp')], ['서비스별 머리', P.navTo.head(c, 'svc')]]) { expect(next.path, name).toBe(''); expect(P.navTo.path(next, { was: W(c), key: 'kA', open: ['y'] }), name).toBe(next); }
    const sameAgain = P.navTo.row(c, 'a'); expect(P.navTo.path(sameAgain, { was: W(c), key: 'kA' }).path, '같은 줄을 다시 골랐으면 그 줄의 장부다 — 적는다').toBe('kA');
    const s0 = P.navTo.svc(c, 'x'); expect(P.navTo.path(P.navTo.svc(s0, 'y'), { was: W(s0), key: 's:x' }).path, '다른 서비스').toBe(''); expect(P.navTo.path(s0, { was: W(s0), key: 's:x' }).path).toBe('s:x');
    // 접기 — 대역 중(path 가 빔)에 그 줄이 든 묶음의 화살표를 누르면 표지를 적는다. 다른 묶음 · 이미 편 길은 그대로
    expect(P.navTo.arrow(c, 'corp')).toMatchObject({ sel: 'a', path: P.PATH_HELD }); expect(P.navTo.arrow(c, 'svc'), '다른 묶음').toBe(c); expect(P.navTo.arrow(done, 'corp'), '이미 폈다').toBe(done);
    expect(P.navTo.arrow({ ...c, grp: 'svc' }, 'svc').path).toBe(P.PATH_HELD); expect(P.navTo.arrow({ sel: '', opened: new Set() }, 'corp').path, '묶음을 정한 적이 없으면 법인 쪽').toBe(P.PATH_HELD);
  });
});

describe('위 줄 · 좁은 화면의 경로 단추', () => {
  it('합계 글 — 보기에 맞는 수만 · 읽은 곳이 없으면 —', () => { const s = (o, view, d) => P.totalsOf(at(o, d).lay, { view, off: true }); expect(s({}, 'all')).toEqual({ name: '전체', nums: [['75', 'VM'], ['0', '물리 서버']], vcs: 'vCenter 4곳' }); expect(s({ pick: 'kr' }, 'vm')).toEqual({ name: 'KR 법인', nums: [['50', 'VM']], vcs: 'vCenter 2곳' }); expect(s({}, 'all', { ...DATA, vcs: DATA.vcs.map((v) => ({ ...v, state: 'unread' })) }).nums[0][0]).toBe('—'); });
  it('경로 단추 — 바로 위까지만 옅게, 이름은 굵게', () => { const p = (o) => { const x = P.pickText(at(o).t); return [x.pre, x.name, x.side]; }; expect(p({})).toEqual(['', '전체 법인', ' · 법인 3곳 · vCenter 4곳']); expect(p({ sel: id('kr1', 'f:1') })).toEqual(['… › vcenter-kr1 › ', 'Commerce', '']); expect(p({ by: 'svc', svc: 'commerce' })).toEqual(['전체 서비스 › ', 'Commerce', ' · 법인 2곳']); expect(p({ sel: id('us1', '') })).toEqual(['', 'US 법인', ' · vcenter-us1']); });
  it('기억해 둔 편 묶음은 아는 것만 — 기억이 없으면 법인별만 편다(처음 모습) · 빈 글은 둘 다 접음 · 옛 보는 기준 값은 쓰지 않는다', () => {
    expect([P.groupsOr(null), P.groupsOr(undefined), P.groupsOr(''), P.groupsOr('corp,svc'), P.groupsOr('svc'), P.groupsOr('constructor,corp,corp')]).toEqual([['corp'], ['corp'], [], ['svc', 'corp'], ['svc'], ['corp']]);
    expect([P.grpOr('svc'), P.grpOr('corp'), P.grpOr(undefined), P.grpOr('constructor')]).toEqual(['svc', 'corp', 'corp', 'corp']); expect(P.byOr, '보는 기준 단추는 없앴다').toBe(undefined); expect(P.BYS).toBe(undefined);
  });
});

describe('한 트리 — 묶음 머리 · 고른 줄 · 찾기의 서비스(시안 svc-inventory-tree · 2026-12-25 컨펌)', () => {
  const heads = (o, data) => { const a = at(o, data); return P.groupHeads(a.lay, a.svcs).map((h) => [h.id, h.name, h.side, h.icon]); };
  it('머리 둘 — 서비스별(서비스 수) · 법인별(법인 수 — 법인 미지정은 세지 않는다)', () => {
    expect(heads()).toEqual([['svc', '서비스별', '2개', 'layers'], ['corp', '법인별', '3곳', 'corp']]);
    const none = { ...DATA, corps: { list: [...DATA.corps.list.slice(0, 2), { id: '*none', name: '', label: '법인 미지정', none: true, vcs: ['ap1'], s: st(0) }] } }; expect(heads({}, none)[1]).toEqual(['corp', '법인별', '2곳', 'corp']);
    const a = at(); expect(P.groupHeads(a.lay, a.svcs).map((h) => h.title)).toEqual(['이름이 같은 폴더를 모은 서비스', '법인 › vCenter › 폴더']);
  });
  it('한 법인만 볼 때 — 머리 오른쪽에 그 법인의 이름 · 서비스는 그 법인의 것만 센다', () => {
    expect(heads({ pick: 'us' })).toEqual([['svc', '서비스별', '1개', 'layers'], ['corp', '법인별', 'US 법인', 'corp']]); const a = at({ pick: 'kr' }); expect(P.groupHeads(a.lay, a.svcs)[1].title).toBe('KR 법인의 vCenter · 폴더');
    const only = { ...DATA, corps: { list: [{ id: 'kr', name: 'KR', label: 'KR 법인', vcs: ['kr1', 'kr2', 'us1', 'ap1'], s: st(75) }] } }; expect(heads({}, only)[1], '법인이 하나뿐인 포탈은 법인 묶음이 없다 — vCenter별(시안 결정 8)').toEqual(['corp', 'vCenter별', '4곳', 'net']); const o = at({}, only); expect(P.groupHeads(o.lay, o.svcs)[1].title).toBe('vCenter › 폴더');
  });
  it('서비스가 하나도 없는데 값을 받지 못한 vCenter 가 있으면 0개가 아니라 — 와 까닭(못 읽은 값은 0 이 아니다)', () => {
    const lost = (state) => ({ ...DATA, vcs: VCS.map((v) => ({ ...v, state, rows: [] })), svcs: { by: 'corp', list: [] } }); const head = (d, o = {}) => { const a = at(o, d); return P.groupHeads(a.lay, a.svcs)[0]; };
    expect(head(lost('unread'))).toMatchObject({ id: 'svc', name: '서비스별', side: '—', empty: '서비스를 알 수 없습니다 — vCenter 읽지 못함', title: '서비스를 알 수 없습니다 — vCenter 읽지 못함' }); expect(head(lost('pending')).empty, '첫 수집 전을 읽지 못함이라고 하지 않는다').toBe('서비스를 알 수 없습니다 — vCenter 첫 수집 전');
    const mixed = { ...DATA, vcs: VCS.map((v, i) => ({ ...v, state: i ? 'disabled' : 'unread', rows: [] })), svcs: { by: 'corp', list: [] } }; expect(head(mixed).empty).toBe('서비스를 알 수 없습니다 — vCenter 지금 값 없음');
    // 다 읽었는데 없으면 읽어서 0 · 서비스가 하나라도 있으면 그 수(못 읽은 vCenter 는 줄과 위 글이 알린다)
    const read0 = { ...DATA, vcs: VCS.map((v) => ({ ...v, state: 'ok', rows: [] })), svcs: { by: 'corp', list: [] } }; expect(head(read0)).toMatchObject({ side: '0개', empty: P.GROUP_EMPTY.svc }); expect(head(DATA)).toMatchObject({ side: '2개', empty: P.GROUP_EMPTY.svc, title: '이름이 같은 폴더를 모은 서비스' });
    // 한 법인만 볼 때는 그 법인의 vCenter 만 본다 — 다른 법인의 못 읽음으로 '모른다' 고 하지 않는다
    const part = { ...DATA, svcs: { by: 'corp', list: [] } }; expect(head(part, { pick: 'kr' }).side).toBe('0개'); expect(head(part, { pick: 'ap' }).side).toBe('—'); expect(head(part).side).toBe('—');
    expect(P.groupHeads(at().lay, at().svcs)[1].empty).toBe(P.GROUP_EMPTY.corp);
    // 같은 판정 하나(svcView 의 unknown)를 오른쪽 칸도 읽는다 — 왼쪽은 '—' 인데 오른쪽은 '서비스 0개 · 없습니다' 가 되지 않게(제목 옆글 · 탭의 수 · 빈 글 · 좁은 화면의 경로 단추)
    const R = (d, o = {}) => at({ by: 'svc', ...o }, d); const u = R(lost('unread')); expect(u.svcs).toMatchObject({ unknown: 'vCenter 읽지 못함', empty: '서비스를 알 수 없습니다 — vCenter 읽지 못함' }); expect(u.t.kind).toBe('svcAll');
    expect(u.t.side).toBe('서비스 — · 법인 3곳'); expect(u.t.empty).toBe(u.svcs.empty); expect(P.tabsOf(u.t)).toEqual([{ k: 'sub', label: '서비스', n: '—' }]); expect(P.pickText(u.t).side).toBe(' · 서비스 — · 법인 3곳'); expect(u.t.side).not.toContain('0개');
    const z = R(read0); expect(z.svcs).toMatchObject({ unknown: '', empty: P.GROUP_EMPTY.svc }); expect(z.t.side).toBe('서비스 0개 · 법인 3곳'); expect(z.t.empty).toBe(P.GROUP_EMPTY.svc); expect(P.tabsOf(z.t)[0].n).toBe('0');
    const k = R(DATA); expect(k.svcs.unknown).toBe(''); expect(k.t.side).toMatch(/^서비스 2개 · /); expect(P.tabsOf(k.t)[0].n).toBe('2');
    expect(R(part, { pick: 'ap' }).t.side, '한 법인만 볼 때').toBe('서비스 — · AP 법인'); expect(R(part, { pick: 'kr' }).t.side).toBe('서비스 0개 · KR 법인');
    // 첫 수집 전(서버 응답의 initial) — vCenter 목록도 아직 없다. 그때의 0개 · 0곳은 읽은 값이 아니다
    const first = { ...DATA, initial: true, vcs: [], corps: { list: [] }, svcs: { by: 'vc', list: [] } }; const f = at({}, first); expect(f.svcs.unknown).toBe('첫 수집 전'); expect(at({}, { ...DATA, initial: true }).svcs.unknown, '서비스가 하나라도 있으면 모름이 아니다').toBe('');
    expect(P.groupHeads(f.lay, f.svcs, { initial: true }).map((h) => [h.name, h.side, h.empty])).toEqual([['서비스별', '—', '서비스를 알 수 없습니다 — 첫 수집 전'], ['vCenter별', '—', 'vCenter 를 알 수 없습니다 — 첫 수집 전']]); expect(f.t.empty, '왼쪽 둘째 머리와 오른쪽 칸이 같은 글').toBe(P.groupHeads(f.lay, f.svcs, { initial: true })[1].empty); expect(P.groupHeads(f.lay, f.svcs)[1], '수집을 했는데 없으면 읽어서 0 — 지금 화면의 빈 글').toMatchObject({ side: '0곳', empty: P.GROUP_EMPTY.corp });
    // 오른쪽 칸 · 위 머리글도 같은 말 — vCenter 0곳 · 없습니다 · 합계 0 이 아니다(왼쪽은 — 인데 오른쪽은 0곳이었다)
    expect(f.t).toMatchObject({ kind: 'all', name: '전체 vCenter', side: 'vCenter —', off: 'pending', unknown: true, empty: 'vCenter 를 알 수 없습니다 — 첫 수집 전' }); expect(P.tabsOf(f.t)[0]).toMatchObject({ label: 'vCenter', n: '—' }); expect(P.badBox(f.t, 0).head).toBe('이 자원이 든 vCenter 는 모두 아직 수집한 값이 없습니다.');
    const fs = at({ by: 'svc', svc: '' }, first).t; expect(fs).toMatchObject({ kind: 'svcAll', side: '서비스 — · vCenter —', off: 'pending' }); expect(P.totalsOf(f.lay, { view: 'all', off: true, initial: true })).toEqual({ name: '전체', nums: [['—', 'VM'], ['—', '물리 서버']], vcs: 'vCenter —' });
    // 수 글은 한 도우미로 — 갈래마다 따로 적어 한 갈래가 '0곳' 으로 남았다(3차 점검: 법인을 정한 포탈의 전체 서비스 '법인 0곳'). 법인 목록이 있어도(서버는 그렇게 보내지 않는다) 머리 · 제목 옆글 · 탭이 같은 말
    expect(at({ by: 'svc', svc: '' }, { ...first, svcs: { by: 'corp', list: [] } }).t.side, '법인을 정한 포탈').toBe('서비스 — · 법인 —');
    const fy = at({}, { ...first, corps: DATA.corps }); expect(fy.t.side).toBe('법인 — · vCenter —'); expect(P.tabsOf(fy.t)[0].n).toBe('—'); expect(P.groupHeads(fy.lay, fy.svcs, { initial: true }).map((h) => h.side)).toEqual(['—', '—']);
    const zt = at({}, { ...first, initial: false }).t; expect(zt, '수집을 했는데 없으면 읽어서 0').toMatchObject({ side: 'vCenter 0곳', off: '', unknown: false, empty: '' }); expect(P.totalsOf(f.lay, { view: 'all', off: true }).vcs).toBe('vCenter 0곳'); expect(P.totalsOf(at().lay, { view: 'all', off: true, initial: true }).vcs, '아는 수는 적는다').toBe('vCenter 4곳'); expect(at({}, { ...DATA, initial: true }).t).toMatchObject({ off: '', unknown: false });
    const none = { ...first, initial: false }; const n0 = at({}, none); expect(P.groupHeads(n0.lay, n0.svcs).map((h) => h.side), '수집을 했는데 없으면 읽어서 0').toEqual(['0개', '0곳']); expect(P.groupHeads(at().lay, at().svcs, { initial: true })[1].side, '첫 수집 전이라도 아는 수는 적는다').toBe('3곳');
  });
  it('서비스 목록이 배열이 아니면(객체 · 글) 받지 못한 것이다 — 화면이 멈추지 않는다', () => { for (const list of [{}, 'x', 3, null]) { const d = { ...DATA, svcs: { by: 'corp', list } }; const a = at({}, d); expect(a.svcs.ready, String(list)).toBe(false); expect(a.svcs.rows).toEqual([]); expect(P.groupHeads(a.lay, a.svcs)).toHaveLength(1); } });
  it('법인 묶음이 없으면 둘째 머리는 vCenter별 — vCenter 수', () => {
    const flat = { ...DATA, corps: { list: [] }, svcs: { ...DATA.svcs, by: 'vc' } }; expect(heads({}, flat)).toEqual([['svc', '서비스별', '2개', 'layers'], ['corp', 'vCenter별', '4곳', 'net']]); const a = at({}, flat); expect(P.groupHeads(a.lay, a.svcs)[1].title).toBe('vCenter › 폴더');
    const noneOnly = { ...DATA, corps: { list: [{ id: '*none', name: '', label: '법인 미지정', none: true, vcs: ['kr1', 'kr2', 'us1', 'ap1'], s: st(75) }] } }; expect(heads({}, noneOnly)[1], '법인 미지정뿐이어도 법인 묶음이 아니다').toEqual(['corp', 'vCenter별', '4곳', 'net']);
    expect(heads({}, { ...DATA, vcs: [], corps: { list: [] }, svcs: { by: 'vc', list: [] } }), '가져온 것이 없으면 읽어서 0').toEqual([['svc', '서비스별', '0개', 'layers'], ['corp', 'vCenter별', '0곳', 'net']]);
  });
  it('서비스 목록을 받지 못했으면 서비스별 머리가 없다 — 0개라고 적지 않는다', () => { const d = { ...DATA }; delete d.svcs; expect(heads({}, d)).toEqual([['corp', '법인별', '3곳', 'corp']]); expect(heads({}, { ...DATA, svcs: { by: 'corp' } })).toHaveLength(1); });
  it('사람이 고른 것 → 탐색 상태 — 고른 것이 든 묶음이 바뀌고, 길을 다시 펴게 path 를 비운다(같은 줄을 다시 골라도)', () => {
    const c = { sel: 'a', svc: 'x', grp: 'corp', opened: new Set(['a']), path: 'n:a||1' };
    expect(P.navTo.svc(c, 'web')).toEqual({ ...c, grp: 'svc', svc: 'web', path: '' }); expect(P.navTo.row(c, 'b')).toEqual({ ...c, grp: 'corp', sel: 'b', path: '' }); expect(P.navTo.row({ ...c, grp: 'svc' }, 'b').grp, '서비스를 보다가 줄을 고르면 법인 쪽으로').toBe('corp');
    expect(P.navTo.head(c, 'svc'), '서비스별 머리 = 전체 서비스(고른 서비스를 푼다 · 법인 쪽에서 고른 줄은 그대로 둔다)').toEqual({ ...c, grp: 'svc', svc: '', path: '' }); expect(P.navTo.head({ ...c, grp: 'svc' }, 'corp'), '법인별 머리 = 전체 요약(고른 줄을 푼다)').toEqual({ ...c, grp: 'corp', sel: '', path: '' });
    expect(P.navTo.head(c, 'zz').grp, '모르는 묶음은 법인별').toBe('corp'); expect(P.navTo.svc(c, 'web').opened, '편 줄은 그대로').toBe(c.opened);
  });
  it('편 묶음 — 화살표는 그 묶음만 뒤집고 · 펴기는 이미 펴져 있으면 그대로(순서는 늘 서비스별 · 법인별)', () => {
    expect(P.foldOf(['corp'], 'svc')).toEqual(['svc', 'corp']); expect(P.foldOf(['svc', 'corp'], 'svc')).toEqual(['corp']); expect(P.foldOf(['svc', 'corp'], 'corp')).toEqual(['svc']); expect(P.foldOf(['corp'], 'corp')).toEqual([]); expect(P.foldOf([], 'corp')).toEqual(['corp']);
    const both = ['svc', 'corp']; expect(P.unfoldOf(both, 'svc'), '바뀌지 않으면 받은 배열 그대로').toBe(both); expect(P.unfoldOf(['corp'], 'svc')).toEqual(['svc', 'corp']); expect(P.unfoldOf(['svc'], 'corp')).toEqual(['svc', 'corp']); expect(P.unfoldOf([], 'svc')).toEqual(['svc']); const one = ['corp']; expect(P.unfoldOf(one, 'zz')).toBe(one);
  });
  it('길을 펼 줄의 열쇠 — 찾는 동안 · 머리를 고른 동안은 펴지 않는다 · 법인이나 묶는 꼴이 바뀌면 다른 열쇠', () => {
    expect(P.pathKeyOf({ word: '', rowKey: 's:web' })).toBe('s:web'); expect(P.pathKeyOf({ word: '', rowKey: 'n:a', above: ['vc', 'c:kr'] })).toBe(['n:a', 'vc', 'c:kr'].join(P.PATH_SEP)); expect(T.idOf('a', 'b'), '칸막이는 줄 id 에 없는 글자').not.toContain(P.PATH_SEP);
    expect(P.pathKeyOf({ rowKey: '', above: ['x'] })).toBe(''); expect(P.pathKeyOf({ word: 'x', rowKey: 's:web' }), '찾는 동안').toBe(''); expect(P.pathKeyOf({ word: 'x', rowKey: 'h:svc' })).toBe('');
    // 머리를 고른 동안에도 열쇠가 있다(펼 길은 없다) — nav.path 가 빈 것은 '사람이 방금 골랐다' 하나만 뜻한다
    // 머리가 고른 줄 대신 보이는 중(자료를 받는 중 · 없어진 줄 · 그 법인에 없는 서비스)에는 열쇠를 적지 않는다 — 본 화면이 이 판정으로 '' 를 쓴다
    const st = (o) => P.isStandIn({ rowKey: 'h:corp', ready: true, by: 'corp', sel: '', svc: '', ...o }); expect(st({})).toBe(false); expect(st({ sel: 'n1' }), '고른 줄이 트리에 없다').toBe(true); expect(st({ ready: false }), '자료를 받기 전').toBe(true);
    expect(st({ svc: 'web' }), '법인 쪽을 볼 때 고른 서비스는 상관없다').toBe(false); expect(st({ rowKey: 'h:svc', by: 'svc', svc: 'web' }), '그 법인에 없는 서비스').toBe(true); expect(st({ rowKey: 'h:svc', by: 'svc', sel: 'n1' }), '서비스 쪽을 볼 때 고른 줄은 상관없다').toBe(false);
    expect(st({ rowKey: 'n:n1', sel: 'n1' }), '줄이 보이면 대신이 아니다').toBe(false);
    // 보려던 묶음과 그리는 묶음이 다르다 — 서비스를 골랐는데 서비스 목록을 받지 못해 법인 쪽이 대신 보인다(3차 점검: 여기서 법인 쪽 열쇠를 적어 목록이 돌아와도 안 펴졌다)
    expect(st({ grp: 'svc' }), '머리').toBe(true); expect(st({ grp: 'svc', rowKey: 'n:n1', sel: 'n1' }), '법인 쪽에 고른 줄이 보여도').toBe(true); expect(st({ grp: 'corp' })).toBe(false); expect(st({ rowKey: 's:web', by: 'svc', grp: 'svc', svc: 'web' })).toBe(false); expect(st({ rowKey: 's:web', by: 'svc', svc: 'web', ready: false })).toBe(false);
    expect(P.pathKeyOf({ rowKey: 'h:svc' })).toBe('h:svc'); expect(P.pathKeyOf({ rowKey: 'h:corp' })).toBe('h:corp'); expect(['h:svc', 'h:corp', 's:web', 'n:a', '', null, undefined].map(P.isHeadKey)).toEqual([true, true, false, false, false, false, false]);
    // 같은 줄이라도 위 줄이 달라지면 다른 열쇠 — 법인 줄이 생김/없어짐(법인 고르기 · 묶는 꼴) · 합친 줄이 갈림 · 폴더가 옮겨짐
    const key = (above) => P.pathKeyOf({ rowKey: 'n:a', above }); expect(key(['vc'])).not.toBe(key(['vc', 'c:kr'])); expect(key([])).not.toBe(key(['c:us'])); expect(key(['f:1', 'vc'])).not.toBe(key(['f:9', 'vc'])); expect(key(['vc', 'c:kr'])).toBe(key(['vc', 'c:kr']));
  });
  it('고른 줄의 열쇠 — 오른쪽 대상과 같은 규칙: 고른 서비스 · 줄이 없으면 그 묶음의 머리', () => {
    const k = (o, data) => { const a = at(o, data); return [P.pickKey({ tree: a.tree, svcs: a.svcs, by: 'corp', ...o }), a.t.kind]; };
    expect(k({})).toEqual(['h:corp', 'all']); expect(k({ pick: 'kr' })).toEqual(['h:corp', 'corp']); expect(k({ sel: C('kr') })).toEqual([`n:${C('kr')}`, 'corp']); expect(k({ sel: id('kr1', 'f:2') })).toEqual([`n:${id('kr1', 'f:2')}`, 'folder']); expect(k({ sel: id('kr1', '없음') }), '없어진 줄').toEqual(['h:corp', 'all']);
    expect(k({ by: 'svc' })).toEqual(['h:svc', 'svcAll']); expect(k({ by: 'svc', svc: 'commerce' })).toEqual(['s:commerce', 'svc']); expect(k({ by: 'svc', svc: '없음' }), '없어진 서비스').toEqual(['h:svc', 'svcAll']); expect(k({ by: 'svc', svc: 'commerce', sel: id('kr1', 'f:2') }), '서비스를 고른 동안 앞서 고른 줄은 풀려 있다').toEqual(['s:commerce', 'svc']);
    expect(k({ sel: id('kr1', 'f:2'), svc: 'commerce' }), '줄을 고른 동안 앞서 고른 서비스는 풀려 있다').toEqual([`n:${id('kr1', 'f:2')}`, 'folder']); expect(P.pickKey({ tree: null }), '트리를 받기 전').toBe('h:corp');
    const a = at(); expect(P.pickKey({ tree: a.tree, svcs: null, by: 'svc', svc: 'commerce' }), '서비스 목록이 없으면 법인별 묶음').toBe('h:corp'); expect(P.targetOf({ data: DATA, lay: a.lay, tree: a.tree, svcs: null, by: 'svc', svc: 'commerce' }).kind).toBe('all');
  });
  it('찾은 것 맨 위에 서비스 묶음 — 줄의 수 · 못 읽음 표시는 서비스 줄과 같다', () => {
    const { tree, svcs } = at(); const f = P.foundItems(tree, 'COMM', null, { svcs }); expect(f.items.map((x) => x.h || [x.svc ?? x.id, x.icon, x.n, x.path, x.ct])).toEqual(['서비스 1', ['commerce', 'layers', 'Commerce', '서비스 · 법인 2곳의 이름이 같은 폴더', '65'], '폴더 3', [id('kr1', 'f:1'), 'folderL', 'Commerce', 'KR 법인 › vcenter-kr1', '30'], [id('kr2', 'f:9'), 'folderL', 'Commerce', 'KR 법인 › vcenter-kr2', '10'], [id('us1', 'f:1'), 'folderL', 'Commerce', 'US 법인 › vcenter-us1', '25']]);
    expect(f).toMatchObject({ n: 4, folders: 3, svcs: 1 }); expect(P.foundItems(tree, 'comm', { n: 2, devs: [] }, { svcs }).n, '서비스 + 폴더 + 장비').toBe(6);
    const d = P.foundItems(tree, 'data', null, { svcs }).items[1]; expect(d).toMatchObject({ svc: 'data', ct: '6', part: '법인 1곳 읽지 못함 — 그 몫은 이 수에 들어 있지 않습니다' }); expect(f.items[1].part).toBe(undefined);
    const one = at({ pick: 'kr' }); expect(P.foundItems(one.tree, 'comm', null, { svcs: one.svcs }).items[1]).toMatchObject({ path: '서비스 · KR 법인의 이름이 같은 폴더', ct: '40' });
    expect(P.foundItems(tree, 'comm', null).items[0], '서비스 목록 없이 부르면 지금처럼 폴더부터').toEqual({ h: '폴더 3' }); expect(P.foundItems(tree, 'comm', null, { svcs: { ...svcs, ready: false } }).svcs).toBe(0); expect(P.foundItems(tree, '   ', null, { svcs }).items).toEqual([]);
  });
  it('찾은 서비스의 있는 곳 — 법인 미지정 · vCenter(법인 묶음이 없을 때) · 하나도 읽지 못한 서비스는 —', () => {
    const none = { id: '*none', label: '법인 미지정', s: st(9), at: [['kr2', 'f:9']], none: true }; const d = { ...DATA, corps: { list: [...DATA.corps.list.slice(0, 2), { id: '*none', name: '', label: '법인 미지정', none: true, vcs: ['ap1'], s: st(0) }] }, svcs: { by: 'corp', list: [{ id: 'lab', n: 'Lab', s: st(9), corps: [none] }, { id: 'lab2', n: 'Lab2', s: st(12), corps: [{ id: 'kr', label: 'KR 법인', s: st(3), at: [['kr1', 'f:1']] }, none] }] } };
    const a = at({}, d); expect(P.foundItems(a.tree, 'lab', null, { svcs: a.svcs }).items.filter((x) => x.svc).map((x) => x.path)).toEqual(['서비스 · 법인 1곳 · 법인 미지정의 이름이 같은 폴더', '서비스 · 법인 미지정의 이름이 같은 폴더']);
    const flat = { ...DATA, corps: { list: [] }, svcs: { by: 'vc', list: [{ id: 'commerce', n: 'Commerce', s: st(65), corps: [{ id: 'vc:kr1', label: 'vcenter-kr1', s: st(30), at: [['kr1', 'f:1']] }, { id: 'vc:us1', label: 'vcenter-us1', s: st(25), at: [['us1', 'f:1']] }] }] } }; const b = at({}, flat); expect(P.foundItems(b.tree, 'comm', null, { svcs: b.svcs }).items[1].path).toBe('서비스 · vCenter 2곳의 이름이 같은 폴더');
    const gone = { ...DATA, svcs: { by: 'corp', list: [{ id: 'x', n: 'Xdata', s: st(0), corps: [{ id: 'ap', label: 'AP 법인', s: st(0), at: [['ap1', 'f:1']], bad: true }] }] } }; const c = at({}, gone); expect(P.foundItems(c.tree, 'xdata', null, { svcs: c.svcs }).items[1]).toMatchObject({ ct: '—' }); expect(P.foundItems(c.tree, 'xdata', null, { svcs: c.svcs }).items[1].part).toBe(undefined);
  });
});

describe('시안의 글 · 값과 같다', () => {
  const here = path.dirname(fileURLToPath(import.meta.url)); const dir = path.resolve(here, '../../../../../docs/design/svc-inventory-vcenter-tree'); const raw = (n) => fs.readFileSync(path.join(dir, `${n}.dc.html`), 'utf8'); const board = (n) => raw(n).replace(/<[^>]*>/g, '').replace(/\s+/g, ' '); const read = (f) => fs.readFileSync(path.join(here, f), 'utf8');
  const src = ['Main.jsx', 'Detail.jsx', 'Links.jsx', 'TreeBody.jsx', 'CorpPicker.jsx', 'svcTreeSplit.js', 'svcTreeCorp.js', 'svcTreeText.js'].map(read).join('\n');
  it.each([
    ['SplitAll', ['법인별', '서비스별', '폴더 · 장비 이름 찾기', '꺼진 VM 포함', '추가 자료', '올라간 호스트']], ['SplitFolder', ['물리 서버 먼저 · ', '제목을 누르면 정렬', '운영체제']], ['SplitFind', ['찾은 것']],
    ['SplitSvcAll', ['있는 ', '전체에서 차지하는 비중']], ['SplitSvc', ['개를 모았습니다', '이 서비스에서 차지하는 비중', '있는 곳']], ['SplitUnread', ['합계와 장비를 알 수 없어 ‘—’ 로 둡니다.', '전체 합계에서도 빠져 있습니다.', '읽지 못해 보여 줄 장비가 없습니다', '마지막으로 읽은 때 ']],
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

describe('한 트리 시안(docs/design/svc-inventory-tree · 2026-12-25 컨펌)의 글 · 값과 같다', () => {
  const here = path.dirname(fileURLToPath(import.meta.url)); const dir = path.resolve(here, '../../../../../docs/design/svc-inventory-tree'); const raw = (f) => fs.readFileSync(path.join(dir, f), 'utf8'); const board = (n) => raw(`${n}.dc.html`).replace(/<[^>]*>/g, '').replace(/\s+/g, ' '); const read = (f) => fs.readFileSync(path.join(here, f), 'utf8');
  const src = ['Main.jsx', 'TreeBody.jsx', 'svcTreeSplit.js'].map(read).join('\n'); const ours = read('svcTreeSplit.css'); const theirs = raw('src/style.css');
  /** 규칙 하나의 선언 — { 속성: 값 }. 띄어쓰기만 다른 것은 같은 값이다. 규칙이 없으면 null */
  const decl = (css, sel) => { const m = css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&').replace(/ /g, ' ?')} ?\\{([^}]*)\\}`)); return m ? Object.fromEntries(m[1].split(';').map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf(':'); return [x.slice(0, i).trim(), x.slice(i + 1).trim().replace(/,\s+/g, ',').replace(/\s+/g, ' ')]; })) : null; };
  it.each([
    ['.r .pl', '.svp-vn'], ['.r.sel .pl', '.svp-r.sel .svp-vn'], ['.r .pl.pt', '.svp-r .svp-vn.pt'], ['.r .ds', '.svp-ds'], ['.r .co', '.svp-co'], ['.r .cx', '.svp-r .cx'], ['.r.gh .nm', '.svp-r.gh .nm'], ['.ln.gh', '.svp-ln.gh'], ['.ln.g1', '.svp-ln.g1'], ['.ln.g2', '.svp-ln.g2'],
    ['.r.gh', '.svp-r.gh'], ['.r.gh .gi', '.svp-gi'], ['.r.gh.sel .gi', '.svp-r.gh.sel .svp-gi'], ['.en', '.svp-en'], ['.ln>i.g0', '.svp-ln > i.g0'], ['.r button.tw:hover', '.svp-r button.tw:hover'],
  ])('모양 — 시안 %s = 화면 %s', (a, b) => { const want = decl(theirs, a); expect(want, `시안에 ${a} 가 있다`).not.toBe(null); expect(Object.keys(want).length).toBeGreaterThan(0); expect(decl(ours, b), `화면 ${b}`).toEqual(want); });
  it('모양 — 줄의 여백 · 안내선 색 · 서비스 줄의 들여쓰기 · 칸 폭', () => {
    expect(decl(ours, '.svp-ln .svp-r').padding).toBe(decl(theirs, '.ln .r').padding); expect(decl(ours, '.svp-ln > i::before')['border-left']).toBe(decl(theirs, '.ln>i::before')['border-left']); expect(decl(ours, '.svp-ln > i.g0::before').left).toBe(decl(theirs, '.ln>i::before').left);
    // 시안은 줄 안에 누르는 칸(.hit)을 하나 더 두었다 — 줄의 왼쪽 여백 4px + 그 칸의 여백 = 화면의 줄 여백
    const hit = decl(theirs, '.r.sv .hit'); const sv = decl(ours, '.svp-ln .svp-r.sv'); expect(parseInt(sv['padding-left'], 10)).toBe(4 + parseInt(hit['padding-left'], 10)); expect(sv.gap).toBe(hit.gap);
    const w = Number(raw('src/build.mjs').match(/export const PANE_W = (\d+);/)[1]); expect(w).toBe(336); expect(decl(ours, '.svp-left').flex, '안쪽 폭 + 테두리 2px').toBe(`0 0 ${w + 2}px`); expect(ours).not.toMatch(/\.svp-seg\.by/);
  });
  it.each([
    ['Main', ['탐색', '서비스별', '법인별', '폴더 · 장비 이름 찾기']], ['MainFind', ['찾은 것', '지우면 트리로 돌아갑니다']], ['NarrowTree', ['탐색', '줄을 누르면 닫히고 아래에 그 자원이 나옵니다']],
    ['States', ['vCenter별', '이름이 같은 폴더를 모을 서비스가 없습니다', '아직 가져온 폴더가 없습니다', '의 이름이 같은 폴더', '물리 서버']],
  ])('글 — %s', (name, list) => { const b = board(name); for (const t of list) { expect(b, `시안 ${name}: ${t}`).toContain(t); expect(src, `화면: ${t}`).toContain(t); } });
  it('글 — 머리와 알약의 마우스 글 · 찾은 서비스의 아래 글', () => {
    const st8 = raw('States.dc.html'); for (const t of ['title="이름이 같은 폴더를 모은 서비스"', 'title="법인 › vCenter › 폴더"', 'title="vCenter › 폴더"', '법인의 vCenter · 폴더"', ' — 그 몫은 이 수에 들어 있지 않습니다"']) expect(st8, t).toContain(t);
    for (const t of ['이름이 같은 폴더를 모은 서비스', '법인 › vCenter › 폴더', 'vCenter › 폴더', '의 vCenter · 폴더', ' — 그 몫은 이 수에 들어 있지 않습니다']) expect(src, t).toContain(t);
    const a = at(); const f = P.foundItems(a.tree, 'comm', null, { svcs: a.svcs }).items[1].path; expect(board('States'), '찾은 서비스의 아래 글은 시안의 꼴 그대로').toContain(f); expect(board('States')).toContain('서비스 1');
  });
  it('글 · 값 — 서비스를 알 수 없을 때(상태 ⑪) · 법인이 하나뿐인 포탈(상태 ⑨) · 머리를 눌렀을 때의 스크롤(상태 ④) · 찾은 것 묶음 제목의 높이', () => {
    const lost = { ...DATA, vcs: VCS.map((v) => ({ ...v, state: 'unread', rows: [] })), svcs: { by: 'corp', list: [] } }; const a = at({}, lost); const h = P.groupHeads(a.lay, a.svcs)[0]; const st = raw('States.dc.html');
    expect(board('States'), '빈 글').toContain(h.empty); expect(st, '머리의 마우스 글').toContain(`title="${h.title}"`); expect(board('States')).toContain('‘0개’ 가 아니라 ‘—’'); expect(board('States')).toContain('법인이 하나뿐인 포탈'); for (const w of ['묶음의 줄이 화면 밖이면 첫 줄로 스크롤합니다', '접어도 보던 줄은 되도록 제자리에 둡니다', '오른쪽 칸도 같은 말을 합니다']) expect(board('States'), w).toContain(w);
    expect(read('TreeBody.jsx')).toContain('export function jumpTop'); expect(read('Main.jsx')).toMatch(/jump=\{jump\}/);
    // 스크롤 목록은 숨긴 글(.svp-vh — absolute)의 기준 칸이다 — 없으면 그 글이 바깥 칸으로 새어 칸이 넘치고, 초점이 들어올 때 왼쪽 칸이 통째로 밀린다(3차 점검 · Chromium 으로 확인)
    expect(stripComments(read('svcTreeSplit.css'))).toMatch(/\n\.svp-ls \{[^}]*position: relative;[^}]*\}/); expect(stripComments(read('svcTreeSplit.css'))).toMatch(/\.svp-vh \{ position: absolute;/);
    // 초점 테두리는 border 로 — 고대비(강제 색) 모드가 box-shadow 를 지운다(칸의 outline 을 끈 자리라 초점 표시가 없어졌다 · 3차 점검)
    expect(stripComments(read('svcTreeSplit.css'))).toMatch(/\.svp-left:has\(> \.svp-ls:focus-visible\)::after \{[^}]*border: 2px solid #3b82f6;[^}]*pointer-events: none; \}/); expect(stripComments(read('svcTreeSplit.css'))).not.toMatch(/::after \{[^}]*box-shadow: inset 0 0 0 2px/);
    // 보이는 구간은 칠하기 전에(레이아웃 효과) · 자리를 옮기는 효과들 뒤에 잰다 — 시험 대역(_miniReact)은 useEffect 와 useLayoutEffect 를 구별하지 못해 이 한 줄은 소스로 본다(순서는 svcTreeMainNav 의 '같은 그리기' 시험이 본다)
    //   그 효과가 '보고 있었는가'(watchStep)로 자리를 옮긴 뒤에 잰다 — 의존 배열 없이(그릴 때마다) · 누른 머리 효과([jn]) 뒤에
    expect(stripComments(read('TreeBody.jsx'))).toMatch(/\}, \[jn\]\);\s+useLayoutEffect\(\(\) => \{\s+const el = ref\.current; if \(el\) \{ const r = rowAt\(\); const st = watchStep\(watch\.current, \{ there: !!r, seen: r\?\.seen, gen, trail \}\); if \(st\.show\) el\.scrollTop = Math\.max\(0, r\.y - el\.clientHeight \/ 2\); watch\.current = st\.next; \}\s+measure\(\);\s+\}\);/);
    expect(stripComments(read('TreeBody.jsx')), '사람이 고르면(keep · scope) 보고 있었는가를 지우고 · 줄이 없으면 갚지 못한 맞춤을 적는다').toMatch(/useLayoutEffect\(\(\) => \{\s+watch\.current = \{ \.\.\.watch\.current, on: false, want: now\.current\.at < 0 \? \{ gen: now\.current\.gen \} : false \};/); expect(stripComments(read('Main.jsx'))).toMatch(/gen=\{data\} trail=\{nav\.path \|\| ''\}/);
    const gt = raw('MainFind.dc.html').match(/height: (\d+)px; padding: 9px 10px 4px; font-size: 11\.5px; line-height: (\d+)px/); expect(gt, '시안의 묶음 제목은 높이를 정해 둔다').not.toBe(null); const mine = decl(ours, '.svp-gt'); expect(mine.height).toBe(`${gt[1]}px`); expect(mine['line-height']).toBe(`${gt[2]}px`); expect(mine.padding).toBe('9px 10px 4px');
  });
  it('새 모양 이름은 이 파일의 다른 규칙과 겹치지 않는다 — 같은 이름의 규칙이 둘이면 뒤의 것이 앞의 것을 덮는다(실례: 수 알약이 이음 화면의 알약 이름과 겹쳐 글자가 11px 로 나왔다)', () => {
    for (const n of ['svp-vn', 'svp-ds', 'svp-co', 'svp-en', 'svp-gi']) expect(ours.match(new RegExp(`(?:^|\n)\\.${n} \\{`, 'g')), n).toHaveLength(1);
    const others = fs.readdirSync(here).filter((f) => /\.jsx$/.test(f) && !/test|TreeBody/.test(f)).map(read).join('\n'); for (const n of ['svp-vn', 'svp-ds', 'svp-co', 'svp-en', 'svp-gi']) expect(others, `${n} 은 왼쪽 칸만 쓴다`).not.toMatch(new RegExp(`${n}(?![\\w-])`));
  });
  it('보는 기준 단추는 본 화면에 없다 — 머리 둘이 그 일을 한다', () => { const m = read('Main.jsx'); expect(m).not.toMatch(/svp-seg by|보는 기준|useStored\('by'|setBy|onBy/); expect(m).toContain("useStored('groups', groupsOr)"); expect(board('Main')).not.toContain('보는 기준'); for (const k of ['onHead', 'onFold', 'onSvc', 'onSelect', 'onToggle']) expect(m).toContain(`${k}={${k}}`); expect(stripComments(read('Settings.jsx')), '설정에서 고른 줄도 본 화면과 같은 규칙으로 고른다(주석이 아니라 코드에)').toContain('setNav((c) => navTo.row(c, id))'); expect(stripComments(read('Settings.jsx'))).not.toMatch(/setNav\(\(c\) => \(\{ \.\.\.c, sel: id/); });
});

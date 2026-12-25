/**
 * 서비스 인벤토리(vCenter 폴더 그대로 · 시안 docs/design/svc-inventory-vcenter-tree) — 화면의 순수 계산과 글.
 *   합계 · 가림 · 같은 법인 · 쓰기 규칙은 서버 시험(svcTreeCore · svcTreeRoutes)이 고정한다. 여기는 그 값을 화면이 어떻게 읽고 말하는가.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from './svcTreeText.js';
import * as S from './svcSetText.js';
import { nextSort } from './icons.jsx';
import { fitPop } from './Pop.jsx';
import { badBox, badEmpty } from './svcTreeSplit.js';

const st = (vm, o = {}) => ({ v: [vm, vm * 2, 0, vm * 1024, 0, vm * 10, 0, vm * 5, 0, 1], o: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], on: vm, b: 0, ...o });
const ROW = (k, p, d, n, vm, o) => ({ k, p, d, n, s: st(vm, o) });
const DATA = { vcs: [
  { vc: 'a', name: 'vc-a', state: 'ok', s: st(10, { b: 1 }), rows: [ROW('f:1', '', 1, 'A.Platform', 6, { b: 1 }), ROW('f:2', 'f:1', 2, '10.Backup', 4, { b: 1 }), ROW('f:3', 'f:1', 2, '2.Proxy', 2), ROW('f:4', '', 1, 'B.Business', 4)] },
  { vc: 'b', name: 'vc-b', state: 'ok', s: st(30), rows: [ROW('f:1', '', 1, 'Zeta', 30)] },
] };

describe('경로 · 보기 · 추가 자료 기억', () => {
  it('설정 화면은 그 해시에서만 — 글자를 이어 붙인 다른 도구가 열리지 않는다', () => {
    expect(T.routeOf('#/tools/svc-inventory/settings')).toBe('settings'); expect(T.routeOf('#/tools/svc-inventory')).toBe('main'); expect(T.routeOf('#/tools/svc-inventory-x/settings')).toBe('main');
  });
  it('기억해 둔 값은 아는 것만 쓴다', () => {
    expect(T.viewOr('bm')).toBe('bm'); expect(T.viewOr('toString')).toBe('all'); expect(T.parseExtras('gpu,cpu,x,__proto__')).toEqual(['cpu', 'gpu']); expect(T.parseExtras(null)).toEqual([]);
    expect(T.shownExtras(['cpu', 'backup'], 'bm').map((d) => d.k)).toEqual(['cpu']);   // 물리 서버에는 백업 값이 없다
  });
});

describe('합계 한 벌 — 못 읽은 것은 0 이 아니다', () => {
  it('꺼진 VM 의 몫은 화면이 뺀다(서버를 다시 부르지 않는다)', () => {
    const s = { v: [5, 20, 0, 5120, 0, 100, 0, 50, 0, 2], o: [2, 8, 0, 2048, 0, 40, 0, 20, 0, 0], on: 3, b: 1 };
    expect(T.statOf(s, { off: true })).toMatchObject({ vm: 5, vcpu: 20, mem: 5120, disk: 100, on: 3, bm: 1 }); expect(T.statOf(s, { off: false })).toMatchObject({ vm: 3, vcpu: 12, mem: 3072, disk: 60, on: 3, bm: 1 });
  });
  it('전부 모르면 null(—), 일부만 모르면 합과 모르는 수', () => {
    const s = { v: [2, 0, 2, 1024, 1, 0, 0, 0, 0, 0], o: [], on: 0, b: 0 }; const r = T.statOf(s);
    expect(r.vcpu).toBe(null); expect(r.mem).toBe(1024); expect(r.memU).toBe(1); expect(r.disk).toBe(0); expect(T.int(r.vcpu)).toBe('—'); expect(T.partTitle(r.memU)).toContain('1대'); expect(T.partTitle(0)).toBe(undefined);
  });
  it('추가 자료 — 최고값은 큰 쪽 · 속도는 합 · 한쪽을 모르면 다른 쪽만, 둘 다 모르면 null', () => {
    const s = { ...st(3), b: 2, x: { cpu: [40, 1, 90, 0], io: [100, 0, null, 2], net: [null, 3, null, 2], backup: [2, 3, 0, 1, 1, 0], faults: [1, 0, 2, 0, 1, 0] } };
    const all = T.statOf(s, { view: 'all' }).x; expect(all.cpu.v).toBe(90); expect(all.io).toMatchObject({ v: 100, uVm: 0, uBm: 2 }); expect(all.net.v).toBe(null); expect(all.faults).toMatchObject({ bm: 1, host: 2, v: 3 }); expect(all.backup).toEqual({ ok: 2, n: 3, u: 0 });
    const vm = T.statOf(s, { view: 'vm', off: false }).x; expect(vm.cpu).toMatchObject({ v: 40, uBm: 0 }); expect(vm.backup).toEqual({ ok: 1, n: 2, u: 0 }); expect(vm.faults).toMatchObject({ bm: 0, host: 1 }); expect(T.statOf(s, { view: 'bm' }).x.cpu.v).toBe(90);
  });
  it('비중 — 위가 0 이면 없음, 아주 작으면 <1%', () => { expect(T.shareOf(3, 0)).toBe(null); expect(T.shareOf(1, 1000).text).toBe('<1%'); expect(T.shareOf(0, 10).text).toBe('0%'); expect(T.shareOf(1, 3).text).toBe('33%'); });
  it('단위 — 값이 없으면 단위도 없다', () => {
    expect(T.partsText(T.memParts(null))).toBe('—'); expect(T.gbParts('')).toBe(null); expect(T.gbParts(2048)).toEqual(['2.0', 'TB']); expect(T.gbParts(1000)).toEqual(['1,000', 'GB']); expect(T.netParts(125e6)[1]).toBe('Gbps'); expect(T.netParts(1e6)).toEqual(['8', 'Mbps']); expect(T.ioParts(1048576 * 2048)).toEqual(['2.0', 'GB/s']);
  });
  it('시안의 표기 — TB · GB/s · Gbps · 100 미만의 MB/s 는 늘 소수 한 자리, Mbps 와 100 이상의 MB/s 는 정수', () => {
    const mb = (n) => T.partsText(T.ioParts(n * 1048576)); const bps = (n) => T.partsText(T.netParts(n * 1e6 / 8));
    expect(T.gbParts(40 * 1024)).toEqual(['40.0', 'TB']); expect(T.gbParts(218.94 * 1024)).toEqual(['218.9', 'TB']); expect(T.gbParts(730)).toEqual(['730', 'GB']);
    expect([mb(8), mb(99.94), mb(99.96), mb(412.4)]).toEqual(['8.0 MB/s', '99.9 MB/s', '100 MB/s', '412 MB/s']); expect([bps(3.4), bps(640), bps(1200)]).toEqual(['3 Mbps', '640 Mbps', '1.2 Gbps']);
    expect([mb(0), mb(0.01), bps(0), bps(0.2)]).toEqual(['0.0 MB/s', '<0.1 MB/s', '0 Mbps', '<1 Mbps']);   // 0 이 아닌 값을 0 으로 적지 않는다
  });
});

describe('트리 줄', () => {
  const tree = T.indexTree(DATA); const id = T.idOf;
  it('색인 — 같은 폴더 키라도 vCenter 가 다르면 다른 줄이다', () => {
    expect(tree.nodes.size).toBe(7); expect(T.pathOf(tree, id('a', 'f:2'))).toEqual(['vc-a', 'A.Platform', '10.Backup']); expect(T.pathOf(tree, id('b', 'f:1'))).toEqual(['vc-b', 'Zeta']); expect(T.descendants(tree, id('a', 'f:1'))).toBe(2);
  });
  it('펼친 것만 — 순서는 서버가 준 그대로 · 물리 서버만이면 든 폴더와 그 위, vCenter 줄은 늘', () => {
    const open = new Set([id('a', ''), id('a', 'f:1')]); const rows = (o) => T.visibleRows(tree, { opened: open, ...o }); const names = (o) => rows(o).map((r) => r.n.n);
    expect(names({})).toEqual(['vc-a', 'A.Platform', '10.Backup', '2.Proxy', 'B.Business', 'vc-b']); expect(names({ opened: new Set() })).toEqual(['vc-a', 'vc-b']); expect(names({ view: 'bm' })).toEqual(['vc-a', 'A.Platform', '10.Backup', 'vc-b']);
    expect(rows({}).map((r) => [r.kids, r.open])).toEqual([[2, true], [2, true], [0, false], [0, false], [0, false], [1, false]]); expect(rows({ view: 'bm' })[1].kids, '보이지 않는 하위는 펴는 단추를 만들지 않는다').toBe(1);
  });
  it('찾기 — 이름이 맞는 vCenter · 폴더를 트리 순서로 · 그 위는 넣지 않는다', () => {
    const f = (q, o) => T.searchTree(tree, q, o).map((n) => n.id); expect(f(' backup ')).toEqual([id('a', 'f:2')]); expect(f('')).toEqual([]); expect(f('  ')).toEqual([]); expect(f('없는말')).toEqual([]); expect(f('A')).toEqual([id('a', ''), id('a', 'f:1'), id('a', 'f:2'), id('b', 'f:1')]);
    expect(f('proxy', { view: 'bm' }), '물리 서버가 없는 폴더').toEqual([]); expect(f('backup', { view: 'bm' })).toEqual([id('a', 'f:2')]); expect(f('vc-b', { view: 'bm' }), 'vCenter 이름이 맞으면 그 줄은 남는다').toEqual([id('b', '')]);
  });
  it('읽지 못한 vCenter 는 그 아래 폴더까지 표시를 단다', () => {
    const t = T.indexTree({ vcs: [{ ...DATA.vcs[1], state: 'unread' }, DATA.vcs[0]] }); expect(t.nodes.get(id('b', '')).off).toBe('unread'); expect(t.nodes.get(id('b', 'f:1')).off).toBe('unread'); expect(t.nodes.get(id('a', 'f:1')).off).toBe('');
  });
  it('값이 없는 것은 어느 방향이든 뒤로', () => { expect([null, 1, 3].sort((a, b) => T.cmpBy(a, b, 'desc'))).toEqual([3, 1, null]); expect([null, 1, 3].sort((a, b) => T.cmpBy(a, b, 'asc'))).toEqual([1, 3, null]); });
});

describe('색', () => {
  const vcs = (ns) => ns.map((n, i) => ({ vc: `v${i}`, name: `v${i}`, state: 'ok', s: st(n) }));
  it('셋까지는 시안의 세 색 그대로, 많아지면 큰 셋이 서로 다른 색 · 맞닿은 둘은 다른 색', () => {
    expect(T.vcColors(vcs([1, 2, 3]))).toEqual([...T.VC_COLORS]);
    for (const ns of [[1, 9, 2, 8, 7, 1], [9, 1, 1, 8, 1, 1, 7], Array.from({ length: 30 }, (_, i) => (i * 7) % 11)]) { const c = T.vcColors(vcs(ns)); expect(c.every(Boolean)).toBe(true); const top = ns.map((n, i) => [n, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, 3).map((x) => c[x[1]]); expect(new Set(top).size).toBe(3); }
    const many = T.vcColors(vcs(Array.from({ length: 20 }, () => 1))); for (let i = 4; i < 20; i += 1) expect(many[i]).not.toBe(many[i - 1]);
  });
});

describe('합계에 들어간 몫', () => {
  // a 의 폴더에 읽지 못한 b 의 VM 이 5대 들어 있다(줄은 15, 합계는 10) · b 의 폴더에는 a 의 VM 3대가 있다(b 는 읽지 못함)
  it('줄의 수가 아니라 합계의 몫으로 센다 — 합하면 늘 전체다', () => {
    const d = [{ vc: 'a', state: 'ok', s: st(15), t: [10, 4, 1] }, { vc: 'b', state: 'unread', s: st(9), t: [3, 1, 2] }, { vc: 'c', state: 'unread', s: st(7) }]; const sum = (view, off) => d.map((v) => T.sumOf(v, view, off));
    expect(sum('all', true)).toEqual([10, 3, 0]); expect(sum('vm', false)).toEqual([6, 2, 0]); expect(sum('bm', true)).toEqual([1, 2, 0]); expect(T.sumOf(null, 'all', true)).toBe(0);
  });
  it('합계에서 빠진 vCenter 는 까닭별로 말한다', () => { const v = (...list) => list.map((state) => ({ state })); expect(T.excludedText(v('ok', 'unread', 'pending'))).toBe('vCenter 1곳 읽지 못함 · vCenter 1곳 첫 수집 전'); expect(T.excludedText(v('ok', 'unread', 'unread', 'disabled'))).toBe('vCenter 2곳 읽지 못함 · vCenter 1곳 수집 꺼짐'); expect(T.excludedText(v('ok'))).toBe(''); });
});

describe('장비 표', () => {
  it('상태 · 백업 · 정렬', () => {
    expect(T.stateOf({ t: 'bm', st: 'fault', flt: 2 }).text).toBe('장애 2'); expect(T.stateOf({ t: 'vm', st: '이상한값' }).text).toBe('모름');
    const rows = [{ t: 'vm', n: 'b', vcpu: null }, { t: 'vm', n: 'a', vcpu: 4 }, { t: 'bm', n: 'c', vcpu: 64 }]; const by = (k, dir) => T.sortRows(rows, T.deviceSortValue, k, dir).map((r) => r.n); expect(by('vcpu', 'desc')).toEqual(['c', 'a', 'b']); expect(by('vcpu', 'asc')).toEqual(['a', 'c', 'b']); expect(by('t', 'asc'), '같은 값이면 받은 순서').toEqual(['c', 'b', 'a']); expect(T.sortRows(rows, T.deviceSortValue)).toBe(rows);
    expect(T.whereText([{ name: 'DB', n: 3 }, { name: 'Web', n: 5 }, { name: 'X', n: 1 }])).toBe('Web 에 5 · DB 에 3 외 1곳'); expect(T.whereText(null)).toBe('');
  });
  it('식별값이 같은 VM(복제본)이 둘이어도 줄 키는 겹치지 않고, 정렬해도 같은 줄은 같은 키다', () => {
    const rows = [{ key: 'u1', id: 'v:1', n: 'a' }, { key: 'u1', id: 'v:1', n: 'a-copy' }, { key: 'u1', id: 'v:2', n: 'b' }, { key: 'st:x', n: 'c' }]; const k = T.rowKeys(rows);
    expect(new Set(k.values()).size).toBe(4); expect(T.sortRows(rows, T.deviceSortValue, 'n', 'desc').map((r) => k.get(r))).toEqual([k.get(rows[3]), k.get(rows[2]), k.get(rows[1]), k.get(rows[0])]);
  });
});

describe('조사 — 끝소리에 맞춘다', () => {
  it.each([['10.Backup', '을', '를', '을'], ['10.Backup', '으로', '로', '으로'], ['23.Network', '으로', '로', '로'], ['bm-us-db-01', '은', '는', '은'], ['Templates', '과', '와', '와'], ['물류팀', '을', '를', '을'], ['스토리지', '이', '가', '가'], ['서울', '으로', '로', '로'], ['서울', '을', '를', '을'], ['02.DB', '을', '를', '를'], ['Test 7', '으로', '로', '로'], ['Lab 3', '으로', '로', '으로'], ['A(구)', '을', '를', '를'], ['', '을', '를', '를'], ['***', '을', '를', '를']])('%s', (w, a, b, want) => { expect(S.josa(w, a, b)).toBe(want); });
  it('아주 긴 이름에서도 선형', () => { const t = performance.now(); for (let i = 0; i < 20; i += 1) S.josa(`가${'-'.repeat(40000)}가${'-'.repeat(9)}`, '을', '를'); expect(performance.now() - t).toBeLessThan(2000); });
});

const SET = { vcs: [{ vc: 'a', name: 'vc-a', state: 'ok', v: 31, b: 2, ov: 0, ob: 0, changesN: 4, changes: [], rows: [
  { k: 'f:1', p: '', d: 1, n: 'A.Platform', v: 10, b: 2, ov: 0, ob: 0 }, { k: 'f:2', p: 'f:1', d: 2, n: '10.Backup', v: 4, b: 2, ov: 4, ob: 2, put: true }, { k: 'f:3', p: 'f:1', d: 2, n: '23.Network', was: '23.Net', v: 6, b: 0, ov: 6, ob: 0 },
  { k: 'f:4', p: '', d: 1, n: 'Templates', hidden: true, v: 21, b: 0, ov: 21, ob: 0 }, { k: 'f:5', p: 'f:4', d: 2, n: 'Old', under: true, v: 0, b: 0, ov: 0, ob: 0 }, { k: 'p:1', p: '', d: 1, n: 'New', portal: true, v: 0, b: 0, ov: 0, ob: 0 }] },
{ vc: 'b', name: 'vc-b', state: 'unread', v: 0, b: 0, ov: 0, ob: 0, put: true, changesN: 1, changes: [], rows: [] }] };

describe('설정 — 폴더 구조', () => {
  const tree = S.indexSettings(SET); const id = T.idOf; const names = (f) => S.settingRows(tree, { opened: new Set(), found: f }).map((r) => r.n.n);
  it('줄의 수와 이름표', () => { expect(tree.nodes.get(id('a', '')).s.v).toBe(31); expect(S.tagsOf(tree.nodes.get(id('a', 'f:3')).s)).toEqual(['이름 바꿈']); expect(S.tagsOf(tree.nodes.get(id('a', 'f:4')).s)).toEqual(['뺌']); expect(S.tagsOf(tree.nodes.get(id('a', 'p:1')).s)).toEqual(['포탈']); expect(S.tagsOf(tree.nodes.get(id('a', 'f:2')).s)).toEqual([]); expect(S.countHidden(tree)).toBe(1); });
  it("'바꾼 곳' 은 장비만 넣은 폴더도 남긴다 · '뺀 폴더' 는 뺀 것만(위 때문에 함께 안 보이는 것은 아님)", () => { expect(names(S.filterSettings(tree, '', 'changed'))).toEqual(['vc-a', 'A.Platform', '10.Backup', '23.Network', 'Templates', 'New', 'vc-b']); expect(names(S.filterSettings(tree, '', 'hidden'))).toEqual(['vc-a', 'Templates']); expect(names(S.filterSettings(tree, 'back', 'changed'))).toEqual(['vc-a', 'A.Platform', '10.Backup']); expect(S.filterSettings(tree, '', '')).toBe(null); });
  it('옮길 곳 — 자기 자신과 그 하위', () => { expect([...S.selfAndUnder(tree, id('a', 'f:1'))].sort()).toEqual([id('a', 'f:1'), id('a', 'f:2'), id('a', 'f:3')].sort()); expect(S.selfAndUnder(tree, id('a', '')).size).toBe(7); });
  it('위 폴더가 빠져 있으면 그 이름을 말한다', () => { expect(S.hiddenAbove(tree, id('a', 'f:5'))).toBe('Templates'); expect(S.hiddenAbove(tree, id('a', 'f:4'))).toBe(''); });
  it('시안의 문장 그대로', () => {
    const n = (k) => tree.nodes.get(id('a', k));
    expect(S.hideText(n('f:2'), false)).toEqual(['켜면 이 폴더와 안의 VM 4대 · 물리 서버 2대가 본 화면 · 합계 · 찾기에 나오지 않습니다. 여기서 다시 끌 수 있습니다.']);
    expect(S.hideText(n('f:4'), false)).toEqual(['Templates 와 안의 VM 21대가 본 화면 · 합계 · 찾기에 나오지 않습니다. 끄면 바로 다시 보입니다.', '빼 둔 동안 vCenter 에서 이 폴더에 새로 생긴 VM 도 함께 빠집니다.']);
    const r = S.removeText(tree, n('f:2')); expect(r.note).toBe('폴더 줄만 없어집니다. 안의 VM 4대 · 물리 서버 2대는 한 단계 위(A.Platform)로 올라갑니다.'); expect(r.ask).toBe('‘10.Backup’ 폴더를 없앱니다. 안의 VM 4대 · 물리 서버 2대는 ‘A.Platform’ 바로 아래로 올라갑니다. vCenter 의 폴더는 그대로입니다.');
    expect(S.hideText(n('f:1'), true)).toEqual(['켜면 이 폴더와 안의 VM 10대 · 물리 서버 2대가 본 화면 · 합계 · 찾기에 나오지 않습니다.']);   // 하위 폴더에 든 것까지
    expect(S.whereLabel(S.upName(tree, n('f:2')))).toBe('A.Platform 아래'); expect(S.whereLabel(S.upName(tree, n('f:4')))).toBe('맨 위');
  });
  it('비어 있는 폴더 · 포탈이 만든 폴더 · 맨 위', () => { const n = tree.nodes.get(id('a', 'p:1')); expect(S.hideText(n)[0]).toMatch(/^켜면 이 폴더가 /); const r = S.removeText(tree, n); expect(r.note).toContain('안에 든 것이 없습니다'); expect(r.ask).toBe('‘New’ 폴더를 없앱니다.'); expect(S.removeText(tree, tree.nodes.get(id('a', 'f:1'))).ask).toContain('안의 하위 폴더 2개는 맨 위로 올라갑니다.'); });
});

describe('바꾼 곳 · 알림', () => {
  it('한 줄의 글과 그 줄만 되돌리는 요청', () => {
    const l = (c) => S.changeLine('a', c);
    expect(l({ t: 'hidden', k: 'f:4', name: 'Templates', vms: 21, bms: 0 })).toMatchObject({ tag: '뺌', teal: false, text: 'Templates', sub: 'VM 21', op: { op: 'folder.revert', vc: 'a', k: 'f:4', what: 'hidden' } });
    expect(l({ t: 'name', k: 'f:3', was: '23.Net', name: '23.Network' }).text).toBe('23.Net → 23.Network'); expect(l({ t: 'bm', key: 'x', name: 'bm-us-kvm-01', to: '00.Access › Jump_Host' })).toMatchObject({ tag: '물리 서버', teal: true, text: 'bm-us-kvm-01 → 00.Access › Jump_Host', op: { op: 'bms.remove', keys: ['x'] } });
    expect(l({ t: 'vm', key: 'v', name: 'vm-1', to: 'A', gone: 'maybe' })).toMatchObject({ sub: '지금 있는지 확인하지 못함', op: { op: 'vms.revert', vc: 'a', keys: ['v'] } }); expect(l({ t: 'name', k: 'f:9', name: 'x', gone: 'sure' }).sub).toBe('vCenter 에 이제 없는 폴더');
  });
  it.each([
    [{ op: 'folder.rename' }, { was: '23.Net', name: '23.Network' }, {}, '‘23.Net’ 의 이름을 ‘23.Network’ 로 바꿨습니다.'], [{ op: 'folder.move' }, { name: '10.Backup', to: 'B.Business' }, {}, '‘10.Backup’ 을 ‘B.Business’ 아래로 옮겼습니다.'], [{ op: 'folder.move' }, { name: 'X', to: '맨 위' }, {}, '‘X’ 를 맨 위로 옮겼습니다.'],
    [{ op: 'folder.hide' }, { hidden: true }, { name: 'Templates' }, '‘Templates’ 를 화면에서 뺐습니다.'], [{ op: 'bms.place' }, { to: 'A' }, { n: 2 }, '2대를 넣었습니다.'], [{ op: 'vms.place' }, { to: '11.Storage' }, { n: 2, moved: true }, 'VM 2대를 ‘11.Storage’ 로 옮겼습니다.'], [{ op: 'vms.place' }, { moved: 1, to: '11.Storage' }, { n: 3, moved: true }, 'VM 1대를 ‘11.Storage’ 로 옮겼습니다.'], [{ op: 'bms.place' }, { moved: 1 }, { n: 2 }, '1대를 넣었습니다.'], [{ op: 'bms.place' }, { moved: 0, to: 'A' }, { n: 2 }, '이미 그 자리에 있습니다.'], [{ op: 'bms.remove' }, {}, { name: 'bm-01' }, '‘bm-01’ 을 폴더에서 뺐습니다.'], [{ op: 'undo' }, null, {}, '되돌렸습니다.'],
  ])('%o', (b, r, x, want) => { expect(S.doneText(b, r, x)).toBe(want); });
  it('바꾸는 요청은 모두 화면이 받은 판 번호를 함께 보낸다 — 보내는 곳은 하나이고, 빼는 것은 되돌리기와 초기화뿐', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url)); const set = fs.readFileSync(path.join(dir, 'Settings.jsx'), 'utf8'); expect(set.match(/sendJsonStatus\(/g)).toHaveLength(1); expect(set).toContain("NO_REV.has(body.op) ? body : { ...body, rev: olderRev(revRef.current, x.rev) }"); expect(set).toContain("const NO_REV = new Set(['undo', 'store.reset']);");
    for (const f of ['AddDlg', 'SetDialogs', 'Main', 'Detail', 'Links', 'TreeBody', 'CorpPicker', 'Pop']) expect(fs.readFileSync(path.join(dir, `${f}.jsx`), 'utf8')).not.toMatch(/sendJson|postJson|putJson/);
    expect(set).toMatch(/revRef\.current = d\.rev;/); expect(set).toContain('const nx = nextRev(revRef.current, ok, r); revRef.current = nx.rev; if (nx.behind) setBehind(true);'); expect(S.nextRev('a-1', true, { prev: 'a-1', rev: 'a-2' })).toEqual({ rev: 'a-2', behind: false }); expect(set).toContain('changes={data.changesN}');   // 전체 수는 서버가 센 것(두 vCenter 에 나오는 줄은 한 번)
  });
  it('함께 보는 것이 서로 다른 때의 것이면 가장 오래된 판으로 보낸다 — 새 번호로 보내면 그 사이 남이 옮긴 것을 말없이 덮는다', () => {
    expect(S.olderRev('ab-9', 'ab-10')).toBe('ab-9'); expect(S.olderRev('ab-10', undefined, 'ab-9', 'ab-11')).toBe('ab-9'); expect(S.olderRev('ab-3', '')).toBe('ab-3'); expect(S.olderRev()).toBe('');
    expect(S.olderRev('ab-9', 'cd-1')).toBe('-'); expect(S.olderRev('ab-1', 'cd-9', 'ab-2')).toBe('-');   // 포탈이 다시 시작됨 — 견줄 수 없다
    const read = (f) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), f), 'utf8'); const set = read('Settings.jsx');
    // 장비를 고르는 창은 고른 줄의 판을 함께 넘기고, 거절되면 고른 것을 비운다
    expect(read('AddDlg.jsx')).toMatch(/n\.set\(r\.key, \{ \.\.\.r, rev: now\.rev \}\)/); expect(read('AddDlg.jsx')).toMatch(/if \(stale\) \{ setLost\(had\.current\); setPicked\(new Map\(\)\); box\.current\?\.focus\(\); \}/); expect(read('SetDialogs.jsx')).toMatch(/x\.set\(k, own\.rev\)/);
    const dl = read('SetDialogs.jsx'); expect(dl).toMatch(/if \(!all\.length\) \{ e\.preventDefault\(\); return; \}/); expect(dl).toMatch(/if \(busy\) \{ if \(at === document\.body \|\| \(el\.contains\(at\) && at\.disabled\)\) \{ [^}]*el\.focus\(\); \} return; \}/);   // 보내는 동안 단추가 잠겨도 초점은 창 안에 있다
    expect(set.match(/<(MoveDlg|PickVmDlg) stale=\{stale\} wait=\{late && !err\}/g)).toHaveLength(2); expect(set).toMatch(/<AddDlg [^>]*stale=\{stale\}/); expect(set.match(/r\?\.error === 'changed'\) \{ askRev\.current = r\.rev \|\| ''; setStale/g)).toHaveLength(1); expect(set).toMatch(/op: 'bms\.remove'[^}]*\}, 'bm', \{ name: b\.n, rev: own\.rev \}/);
  });
  it('적용하지 않는 기록은 까닭을 말한다', () => {
    const sub = (c) => S.changeLine('a', { t: 'vm', key: 'v', name: 'x', to: 'A', ...c }).sub;
    expect([sub({ off: 'lost', was: 'B.Old' }), sub({ off: 'lost', to: '' }), sub({ off: 'dup' }), sub({ off: 'corp' }), sub({ gone: 'sure' })]).toEqual(['넣은 폴더(B.Old)를 찾지 못해 위 폴더에 둠', '넣은 폴더의 vCenter 를 찾지 못해 적용하지 않음', '같은 식별값의 VM 이 둘이라 적용하지 않음', '지금은 다른 법인의 장비', '지금은 없는 장비']);
    const fold = (off) => S.changeLine('a', { t: 'parent', k: 'f:1', name: 'x', to: 'A', off }).sub; expect([fold('lost'), fold('loop')]).toEqual(['옮길 곳의 폴더를 찾지 못해 적용하지 않음', '서로의 안이 되어 적용하지 않음']);
  });
  it('모두 되돌린 뒤 남은 장비의 수 · 초기화의 글', () => {
    expect(S.doneText({ op: 'vc.reset' }, { vms: 1, bms: 0, kept: 2 }, { name: 'vc-a' })).toBe('vc-a 의 바꾼 곳을 모두 vCenter 모양으로 되돌렸습니다. 이 계정으로 바꿀 수 없는 장비 2대는 그대로 두었습니다.'); expect(S.doneText({ op: 'vc.reset' }, { vms: 1, bms: 0 }, { name: 'vc-a' })).toBe('vc-a 의 바꾼 곳을 모두 vCenter 모양으로 되돌렸습니다.');
    expect(S.doneText({ op: 'store.reset' }, {})).toBe('손상된 파일을 보관하고 초기화했습니다.');
  });
  it('빼 둔 폴더를 없애면 안의 것이 다시 보인다고 미리 말한다', () => { const tree = S.indexSettings(SET); expect(S.removeText(tree, tree.nodes.get(T.idOf('a', 'f:4'))).ask).toContain('화면에서 빼 둔 것도 함께 풀려 안의 것이 본 화면에 다시 나옵니다.'); expect(S.removeText(tree, tree.nodes.get(T.idOf('a', 'f:2'))).ask).not.toContain('다시 나옵니다');
    const up = structuredClone(SET); const rows = up.vcs.find((v) => v.vc === 'a').rows; rows.find((r) => r.k === 'f:1').hidden = true; rows.find((r) => r.k === 'f:2').hidden = true; const t2 = S.indexSettings(up); expect(S.removeText(t2, t2.nodes.get(T.idOf('a', 'f:2'))).ask).not.toContain('다시 나옵니다');   // 위 폴더도 빠져 있으면 다시 나오지 않는다
  });
  it('포탈 폴더가 원래 자리를 잃었으면 그 줄에 말한다', () => { expect(S.changeLine('a', { t: 'added', k: 'n:1', name: 'P', to: '맨 위', was: 'B.Business', off: 'lost' }).sub).toBe('맨 위 · 원래 자리(B.Business)의 폴더를 찾지 못함'); expect(S.changeLine('a', { t: 'added', k: 'n:1', name: 'P', to: 'A' }).sub).toBe('A 아래'); });
  it('읽지 못한 vCenter 의 글 — 까닭이 저마다 다르고, 합계에서 빠졌다고 말한다', () => {
    const keys = ['unread', 'pending', 'disabled', 'nofold']; expect(Object.keys(T.STATE_TEXT)).toEqual(keys); const box = (off) => badBox({ kind: 'vc', off, bads: [{ name: 'vc-a' }] }); expect(new Set(keys.map((k) => box(k).head)).size).toBe(4); expect(new Set(keys.map((off) => badEmpty({ off }))).size).toBe(4);
    for (const k of keys) { expect(box(k).head).toMatch(/^이 vCenter/); expect(box(k).text).toContain('전체 합계에서도 빠져 있습니다'); } expect(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'Main.jsx'), 'utf8')).toMatch(/data\.meta\?\.bmUnread && '물리 서버 목록을 일부 읽지 못했습니다 — 물리 서버 수가 실제보다 적을 수 있습니다'/);
  });
});

describe('찾아서 넣기', () => {
  it('나누는 글자 앞의 말은 조각이 된다 — 같은 말은 한 번', () => {
    expect(S.splitTyped([], 'bm-us')).toEqual({ chips: [], text: 'bm-us' }); expect(S.splitTyped([], 'a, b\nc')).toEqual({ chips: ['a', 'b'], text: 'c' }); expect(S.splitTyped(['a'], 'A b ')).toEqual({ chips: ['a', 'b'], text: '' }); expect(S.splitTyped([], '   ')).toEqual({ chips: [], text: '' }); expect(S.wordsOf(['a'], ' b ')).toEqual(['a', 'b']); expect(S.wordsOf([], ' ')).toEqual([]);
  });
  it('맞은 글자 — 대소문자 · 겹침 · 정규식 글자', () => { expect(S.markParts('Backup-us', ['BACK'])).toEqual([['Back', true], ['up-us', false]]); expect(S.markParts('aabb', ['aab', 'abb'])).toEqual([['aabb', true]]); expect(S.markParts('a.b', ['.*', '.'])).toEqual([['a', false], ['.', true], ['b', false]]); expect(S.markParts('', ['a'])).toEqual([]); expect(S.markParts('x', [])).toEqual([['x', false]]); });
  it('가린 값의 칸은 만들지 않고, 찾는 말의 안내에서도 뺀다', () => {
    const k = (c) => c.map((x) => x[1]); expect(k(S.addColumns('bm', { addr: true, tag: true }, false))).toEqual(['호스트 이름', 'iDRAC 주소', '서비스 IP', '서비스 태그', '모델', '지금 폴더']); expect(k(S.addColumns('bm', { addr: false, tag: false }, false))).toEqual(['이름', '모델', '지금 폴더']); expect(k(S.addColumns('vm', { ip: true }, true))).toEqual(['VM 이름', '호스트 이름', 'IP', '전원', 'vCenter', '지금 폴더']);
    expect(S.addHints('bm', { addr: false, tag: false })[1]).not.toMatch(/iDRAC|서비스/); expect(S.addHints('bm', { addr: true, tag: true })[0]).toBe('iDRAC 주소 · 호스트 이름 · 서비스 IP'); expect(S.addHints('bm', null)[1]).toBe('iDRAC 주소 · 호스트 이름 · 서비스 IP · 서비스 태그 · 모델에서 찾습니다. 일부만 적어도 되고, 여러 개는 띄어쓰기 · 쉼표 · 줄바꿈으로 나눕니다.');
  });
  it('찾는 범위 — 법인 묶음이면 법인, 아니면 그 vCenter', () => { expect(S.scopeText({ kind: 'corp', name: 'US-East' })).toBe('US-East 법인 장비만'); expect(S.scopeText({ kind: 'vc', name: 'vc-a' })).toBe('vc-a 의 장비만'); expect(S.atCorp({ kind: 'corp', name: 'US-East' })).toBe('US-East 법인에'); expect([S.scopeText({ kind: 'corp', name: '북미 법인' }), S.atCorp({ kind: 'corp', name: '북미 법인' })]).toEqual(['북미 법인 장비만', '북미 법인에']); });
  it('표의 폭 — 칸이 늘면(vCenter 칸) ‘지금 폴더’ 가 밀려 잘리지 않게 함께 는다', () => {
    expect(S.addMinWidth(S.addColumns('bm', {}, false))).toBe(560); expect(S.addMinWidth(S.addColumns('vm', {}, false))).toBe(860); const all = S.addColumns('bm', { addr: true, tag: true }, true); expect(S.addMinWidth(all)).toBe(36 + 148 + 128 + 132 + 104 + 152 + 130 + 150);
  });
  it('다른 폴더에서 옮겨 오는 것만 알린다', () => {
    const none = { n: 'a', at: null }; const here = { n: 'b', here: true, at: { p: ['X'] } }; const from = { n: 'bm-us-db-01', at: { p: ['B.Business', '02.DB'] } }; expect(S.carryText([none, here], '10.Backup')).toBe(null); expect(S.carryText([none, from], '10.Backup').join('')).toBe('bm-us-db-01 은 지금 ‘B.Business › 02.DB’ 에 있습니다. 넣으면 그쪽에서 빠지고 ‘10.Backup’ 으로 옵니다.');
    expect(S.carryText([from, { n: 'z', at: { p: [] } }], 'A').join('')).toContain('외 1대는 지금 다른 폴더에'); expect(S.placeOf({ at: { p: ['T'], hidden: true, vc: 'vc-b' } })).toEqual({ t: 'at', text: 'vc-b › T', hidden: true }); expect(S.addSortValue(none, 'at')).toBe(null);
  });
});

describe('시안의 글이 화면에 그대로 있다', () => {
  const here = path.dirname(fileURLToPath(import.meta.url)); const root = path.resolve(here, '../../../../..'); const board = (n) => fs.readFileSync(path.join(root, 'docs/design/svc-inventory-vcenter-tree', `${n}.dc.html`), 'utf8');
  const src = ['Main', 'Detail', 'Links', 'TreeBody', 'CorpPicker', 'Pop', 'Settings', 'SetDialogs', 'AddDlg'].map((f) => fs.readFileSync(path.join(here, `${f}.jsx`), 'utf8')).join('\n') + ['svcTreeText', 'svcTreeSplit', 'svcTreeCorp', 'svcSetText'].map((f) => fs.readFileSync(path.join(here, `${f}.js`), 'utf8')).join('\n');
  it.each([
    ['Settings', ['여기서 바꾼 것은 포탈에만 저장됩니다. vCenter 의 폴더는 바뀌지 않습니다.', '바꾸는 즉시 저장되고, 바로 앞의 것은 ‘되돌리기’ 로 무를 수 있습니다.', '오른쪽 수는 그 폴더의 VM 수입니다.', '몇 단계든 만들 수 있습니다.', '물리 서버 넣기…', 'VM 찾아 넣기…', 'VM 골라 옮기기…', '옮기기…', '이름 저장', '폴더에서 빼기', '꺼짐 — 본 화면에 보입니다', '켜짐 — 본 화면에서 빠져 있습니다', '폴더만 없애기…', '옮기기 — 옮길 곳 고르기', '자기 자신과 그 하위 폴더 · 다른 vCenter 는 고를 수 없습니다.', '옮긴 VM 은 vCenter 에서 폴더가 바뀌어도 포탈의 자리를 지킵니다(‘바꾼 곳’ 에 남음).', '폴더만 없애기 — 확인', 'vCenter 와 다르게 해 둔 것입니다', '모두 vCenter 모양으로…']],
    ['Add', ['찾을 말을 적으면 결과가 나옵니다. 창을 열자마자', '다른 폴더에 든 서버를 고르면 그쪽에서 빠지고 이리로 옵니다 — 한 서버는 한 폴더에만 있습니다.', '넣은 VM 은 포탈에서만 이 폴더로 옵니다 — vCenter 의 폴더는 그대로입니다. 설정의 ‘바꾼 곳’ 에 남아 되돌릴 수 있습니다.', '이미 이 폴더에 있음', '폴더 없음', '이름이나 주소의 일부만 적어도 찾습니다.', '말을 더 적어 좁혀 주세요. 한 번에 보이는 수는 서버가 정한 한도입니다', '못 찾은 것 —']],
  ])('%s', (name, list) => { const b = board(name).replace(/\s+/g, ' '); for (const t of list) { expect(b, `시안 ${name}: ${t}`).toContain(t); expect(src, `화면: ${t}`).toContain(t); } });
  const read = (f) => fs.readFileSync(path.join(here, f), 'utf8');
  it('좁은 화면의 폭은 담는 칸으로 잰다 — 뿌리로 재면 여백만큼 넓어져 두 모양을 오간다', () => { expect(read('Settings.jsx')).toContain('el.parentElement'); expect(read('Main.jsx')).toContain('w: innerW(r.parentElement)'); });
  it('화면은 vCenter 로 쓰지 않는다 — 부르는 주소는 이 도구의 API 하나', () => { expect([...src.matchAll(/`(\/[^`]*)`/g)].map((m) => m[1]).filter((u) => !u.startsWith('/tools/svc-inventory'))).toEqual([]); });
});

describe('칸 제목 · 폭', () => {
  it('정렬 — 처음 누르면 오름차순, 추가 자료 칸은 가장 바쁜 장비가 위로(시안 화면 6)', () => {
    let c = null; const seq = (k) => { c = null; return [0, 1, 2].map(() => { c = nextSort(c, k); return c?.dir ?? null; }); }; expect(seq('n')).toEqual(['asc', 'desc', null]); expect(seq('x.cpu')).toEqual(['desc', 'asc', null]); expect(nextSort({ k: 'n', dir: 'desc' }, 'x.io')).toEqual({ k: 'x.io', dir: 'desc' });
  });
  it('펼침 목록 — 연 단추 바로 아래, 옆으로도 아래로도 창 밖에 나가지 않는다', () => {
    const btn = { left: 300, right: 400, bottom: 90 }; const box = { left: 20, top: 60, width: 1100 }; const at = (o) => fitPop({ btn, box, width: 440, win: 900, bar: 34, ...o });
    expect(at({})).toEqual({ top: 36, left: 280, maxHeight: 760 }); expect(at({ btn: { left: 900, right: 1000, bottom: 90 } }).left, '오른쪽 끝을 넘지 않게 당긴다').toBe(660); expect(at({ end: true, btn: { left: 1000, right: 1120, bottom: 90 }, width: 640 }).left, '단추의 오른쪽 끝에 맞춘다').toBe(460); expect(at({ end: true, width: 640 }).left).toBe(0);
    expect(at({ win: 200 }).maxHeight, '아주 낮은 창에서도 160px 는 지킨다').toBe(160); expect(at({ narrow: true })).toEqual({ top: 36, maxHeight: 760 }); expect(at({ bar: 52 }).maxHeight).toBe(742);
  });
});

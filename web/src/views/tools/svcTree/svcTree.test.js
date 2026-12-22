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
import { treeMinWidth, nameEdge } from './TreeBody.jsx';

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
  it('펼친 것만 · 정렬은 같은 단계 안에서 · 숫자가 든 이름은 수로', () => {
    const open = new Set([id('a', ''), id('a', 'f:1')]); const names = (o) => T.visibleRows(tree, { opened: open, ...o }).map((r) => r.n.n);
    expect(names({})).toEqual(['vc-a', 'A.Platform', '10.Backup', '2.Proxy', 'B.Business', 'vc-b']); expect(names({ sort: { k: 'name', dir: 'asc' } })).toEqual(['vc-a', 'A.Platform', '2.Proxy', '10.Backup', 'B.Business', 'vc-b']);
    expect(names({ sort: { k: 'vm', dir: 'desc' } })).toEqual(['vc-b', 'vc-a', 'A.Platform', '10.Backup', '2.Proxy', 'B.Business']);
    expect(names({ view: 'bm' })).toEqual(['vc-a', 'A.Platform', '10.Backup', 'vc-b']);   // 물리 서버가 든 폴더와 그 위, vCenter 줄은 늘
  });
  it('찾기 — 맞는 폴더와 그 위를 펼치고, 서버가 알려 준 장비 폴더도 넣는다', () => {
    const f = T.searchTree(tree, ' backup '); expect([...f.hit]).toEqual([id('a', 'f:2')]); expect(T.visibleRows(tree, { opened: new Set(), found: f }).map((r) => r.n.n)).toEqual(['vc-a', 'A.Platform', '10.Backup']);
    const g = T.searchTree(tree, 'zz', [['b', 'f:1', 3], ['b', '없는폴더', 9]]); expect(g.dev.get(id('b', 'f:1'))).toBe(3); expect(g.hit.size).toBe(1); expect(T.searchTree(tree, '  ')).toBe(null);
    expect(T.visibleRows(tree, { opened: new Set(), found: f, closed: new Set([id('a', '')]) }).map((r) => r.n.n)).toEqual(['vc-a']);
  });
  it('찾는 중 — 맞는 폴더가 이 보기에 없으면 그 위와 vCenter 줄도 남기지 않는다', () => {
    const f = T.searchTree(tree, 'proxy'); const names = (o) => T.visibleRows(tree, { opened: new Set(), found: f, ...o }).map((r) => r.n.n); expect(names({})).toEqual(['vc-a', 'A.Platform', '2.Proxy']); expect(names({ view: 'bm' })).toEqual([]);   // 2.Proxy 에는 물리 서버가 없다
    expect(T.visibleRows(tree, { opened: new Set(), view: 'bm', found: T.searchTree(tree, 'vc-b') }).map((r) => r.n.n)).toEqual(['vc-b']);   // vCenter 이름이 맞으면 그 줄은 남는다
  });
  it('읽지 못한 vCenter 는 그 아래 폴더까지 표시를 달고, 정렬에서는 값이 없는 것으로 친다', () => {
    const t = T.indexTree({ vcs: [{ ...DATA.vcs[1], state: 'unread' }, DATA.vcs[0]] }); expect(t.nodes.get(id('b', '')).off).toBe('unread'); expect(t.nodes.get(id('b', 'f:1')).off).toBe('unread'); expect(t.nodes.get(id('a', 'f:1')).off).toBe('');
    expect(T.visibleRows(t, { opened: new Set(), sort: { k: 'vm', dir: 'desc' } }).map((r) => r.n.n)).toEqual(['vc-a', 'vc-b']); for (const k of ['unread', 'pending', 'disabled', 'nofold']) expect(T.OFF_TEXT[k]).toMatch(/vCenter/);
  });
  it('값이 없는 것은 어느 방향이든 뒤로', () => { expect([null, 1, 3].sort((a, b) => T.cmpBy(a, b, 'desc'))).toEqual([3, 1, null]); expect([null, 1, 3].sort((a, b) => T.cmpBy(a, b, 'asc'))).toEqual([1, 3, null]); });
});

describe('요약 막대 · 색', () => {
  const vcs = (ns) => ns.map((n, i) => ({ vc: `v${i}`, name: `v${i}`, state: 'ok', s: st(n) }));
  it('셋까지는 시안의 세 색 그대로, 많아지면 큰 셋이 서로 다른 색 · 맞닿은 둘은 다른 색', () => {
    expect(T.vcColors(vcs([1, 2, 3]))).toEqual([...T.VC_COLORS]);
    for (const ns of [[1, 9, 2, 8, 7, 1], [9, 1, 1, 8, 1, 1, 7], Array.from({ length: 30 }, (_, i) => (i * 7) % 11)]) { const c = T.vcColors(vcs(ns)); expect(c.every(Boolean)).toBe(true); const top = ns.map((n, i) => [n, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, 3).map((x) => c[x[1]]); expect(new Set(top).size).toBe(3); }
    const many = T.vcColors(vcs(Array.from({ length: 20 }, () => 1))); for (let i = 4; i < 20; i += 1) expect(many[i]).not.toBe(many[i - 1]);
  });
  it('이름표는 넷까지 전부, 넘으면 많은 셋 + 외 N곳 · 읽지 못한 곳은 합에 없다', () => {
    const d = { vcs: vcs([10, 40, 5, 30, 20, 0]) }; const r = T.vcSegments(d, 'all', true); expect(r.legend.map((x) => x.n)).toEqual([40, 30, 20]); expect(r.more).toBe(3); expect(r.total).toBe(105);
    d.vcs[1].state = 'unread'; d.vcs[2].state = 'pending'; const u = T.vcSegments(d, 'all', true); expect(u.total).toBe(60); expect(u.segs).toHaveLength(4); expect(T.excludedText(d.vcs)).toBe('vCenter 1곳 읽지 못함 · vCenter 1곳 첫 수집 전'); expect(T.excludedText(vcs([1]))).toBe('');
  });
});

describe('합계에 들어간 몫', () => {
  // a 의 폴더에 읽지 못한 b 의 VM 이 5대 들어 있다(줄은 15, 합계는 10) · b 의 폴더에는 a 의 VM 3대가 있다(b 는 읽지 못함)
  it('막대와 뿌리 줄의 비중은 줄의 수가 아니라 합계의 몫으로 센다 — 합하면 늘 전체다', () => {
    const d = { vcs: [{ vc: 'a', name: 'a', state: 'ok', s: st(15), t: [10, 4, 1] }, { vc: 'b', name: 'b', state: 'unread', s: st(9), t: [3, 1, 2] }, { vc: 'c', name: 'c', state: 'unread', s: st(7) }] };
    expect(T.sumOf(d.vcs[0], 'all', true)).toBe(10); expect(T.sumOf(d.vcs[0], 'vm', false)).toBe(6); expect(T.sumOf(d.vcs[1], 'bm', true)).toBe(2); expect(T.sumOf(d.vcs[2], 'all', true)).toBe(0); expect(T.sumOf(null, 'all', true)).toBe(0);
    const r = T.vcSegments(d, 'all', true); expect(r.total).toBe(13); expect(r.segs.map((x) => [x.vc, x.n])).toEqual([['a', 10], ['b', 3]]); expect(r.okN).toBe(1);
  });
});
describe("'고른 서비스' 칸이 아래로 밀리지 않게", () => {
  it('트리 6줄 + 332px 이 들어가면 화면 아래 고정, 아니면 쌓기', () => {
    expect(T.frameOf({ avail: 900, head: 300 })).toMatchObject({ stacked: false, panelH: 332 }); expect(T.frameOf({ avail: 855, head: 300 }).stacked).toBe(true); expect(T.frameOf({ avail: 856, head: 300 }).stacked).toBe(false);
    expect(T.frameOf({ avail: 1400, head: 300 }).panelH).toBe(332);   // 창이 높아지면 늘어난 만큼은 트리 칸으로
    expect(T.frameOf({ avail: 900, head: 300, narrow: true }).stacked).toBe(true); expect(T.frameOf({ avail: 0, head: 300 }).stacked).toBe(true);
  });
  it('추가 자료를 켜도 처음 높이는 332px(결정 30) — 폴더 줄만 36px 이 되고 그만큼 고정에 드는 높이가 커진다', () => {
    expect([T.rowHeight(false, false), T.rowHeight(false, true), T.rowHeight(true, false)]).toEqual([34, 36, 36]);
    expect(T.frameOf({ avail: 1400, head: 300, rowH: 36 }).panelH).toBe(332); expect(T.frameOf({ avail: 867, head: 300, rowH: 36 }).stacked).toBe(true); expect(T.frameOf({ avail: 868, head: 300, rowH: 36 }).stacked).toBe(false);
  });
  it('끌어 정한 높이는 최소와 최대 사이로', () => { expect(T.frameOf({ avail: 900, head: 300, saved: 10, min: 128 }).panelH).toBe(128); const r = T.frameOf({ avail: 900, head: 300, saved: 5000 }); expect(r.panelH).toBe(r.max); });
});

describe('장비 표', () => {
  it('상태 · 백업 · 정렬', () => {
    expect(T.stateOf({ t: 'bm', st: 'fault', flt: 2 }).text).toBe('장애 2'); expect(T.stateOf({ t: 'vm', st: '이상한값' }).text).toBe('모름');
    const rows = [{ t: 'vm', n: 'b', vcpu: null }, { t: 'vm', n: 'a', vcpu: 4 }, { t: 'bm', n: 'c', vcpu: 64 }]; expect(T.sortDeviceRows(rows, { k: 'vcpu', dir: 'desc' }).map((r) => r.n)).toEqual(['c', 'a', 'b']); expect(T.sortDeviceRows(rows, { k: 'vcpu', dir: 'asc' }).map((r) => r.n)).toEqual(['a', 'c', 'b']); expect(T.sortDeviceRows(rows, null)).toBe(rows);
    expect(T.maxOf(rows).vcpu).toBe(64); expect(T.whereText([{ name: 'DB', n: 3 }, { name: 'Web', n: 5 }, { name: 'X', n: 1 }])).toBe('Web 에 5 · DB 에 3 외 1곳');
  });
  it('식별값이 같은 VM(복제본)이 둘이어도 줄 키는 겹치지 않고, 정렬해도 같은 줄은 같은 키다', () => {
    const rows = [{ key: 'u1', id: 'v:1', n: 'a' }, { key: 'u1', id: 'v:1', n: 'a-copy' }, { key: 'u1', id: 'v:2', n: 'b' }, { key: 'st:x', n: 'c' }]; const k = T.rowKeys(rows);
    expect(new Set(k.values()).size).toBe(4); expect(T.sortDeviceRows(rows, { k: 'n', dir: 'desc' }).map((r) => k.get(r))).toEqual([k.get(rows[3]), k.get(rows[2]), k.get(rows[1]), k.get(rows[0])]);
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
    for (const f of ['AddDlg', 'SetDialogs', 'Main', 'Panel']) expect(fs.readFileSync(path.join(dir, `${f}.jsx`), 'utf8')).not.toMatch(/sendJson|postJson|putJson/);
    expect(set).toMatch(/revRef\.current = d\.rev;/); expect(set).toMatch(/if \(r\.prev === revRef\.current\) revRef\.current = r\.rev;/); expect(set).toContain('changes={data.changesN}');   // 전체 수는 서버가 센 것(두 vCenter 에 나오는 줄은 한 번)
  });
  it('함께 보는 것이 서로 다른 때의 것이면 가장 오래된 판으로 보낸다 — 새 번호로 보내면 그 사이 남이 옮긴 것을 말없이 덮는다', () => {
    expect(S.olderRev('ab-9', 'ab-10')).toBe('ab-9'); expect(S.olderRev('ab-10', undefined, 'ab-9', 'ab-11')).toBe('ab-9'); expect(S.olderRev('ab-3', '')).toBe('ab-3'); expect(S.olderRev()).toBe('');
    expect(S.olderRev('ab-9', 'cd-1')).toBe('-'); expect(S.olderRev('ab-1', 'cd-9', 'ab-2')).toBe('-');   // 포탈이 다시 시작됨 — 견줄 수 없다
    const read = (f) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), f), 'utf8'); const set = read('Settings.jsx');
    // 장비를 고르는 창은 고른 줄의 판을 함께 넘기고, 거절되면 고른 것을 비운다
    expect(read('AddDlg.jsx')).toMatch(/n\.set\(r\.key, \{ \.\.\.r, rev: now\.rev \}\)/); expect(read('AddDlg.jsx')).toMatch(/if \(stale\) \{ setPicked\(new Map\(\)\); box\.current\?\.focus\(\); \}/); expect(read('SetDialogs.jsx')).toMatch(/x\.set\(k, own\.rev\)/);
    const dl = read('SetDialogs.jsx'); expect(dl).toMatch(/if \(!all\.length\) \{ e\.preventDefault\(\); return; \}/); expect(dl).toMatch(/if \(busy\) \{ if \(at === document\.body \|\| \(el\.contains\(at\) && at\.disabled\)\) \{ [^}]*el\.focus\(\); \} return; \}/);   // 보내는 동안 단추가 잠겨도 초점은 창 안에 있다
    expect(set.match(/<(MoveDlg|PickVmDlg) key=\{stale\}/g)).toHaveLength(2); expect(set).toMatch(/<AddDlg [^>]*stale=\{stale\}/); expect(set).toMatch(/if \(dlg \|\| !shutBy\.current\) return; shutBy\.current = false; if \(document\.activeElement === document\.body\) cardRef\.current\?\.focus/); expect(set.match(/r\?\.error === 'changed'\) setStale/g)).toHaveLength(1); expect(set).toMatch(/op: 'bms\.remove'[^}]*\}, 'bm', \{ name: b\.n, rev: own\.rev \}/);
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
    expect(Object.keys(T.OFF_TEXT)).toEqual(Object.keys(T.STATE_TEXT)); expect(Object.keys(T.STATE_TEXT)).toEqual(['unread', 'pending', 'disabled', 'nofold']); expect(new Set(Object.values(T.OFF_TEXT)).size).toBe(4); expect(T.excludedText([{ state: 'ok' }, { state: 'unread' }, { state: 'unread' }, { state: 'disabled' }])).toBe('vCenter 2곳 읽지 못함 · vCenter 1곳 수집 꺼짐'); expect(T.excludedText([{ state: 'ok' }])).toBe('');
    const sum = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'Summary.jsx'), 'utf8'); expect(sum).toMatch(/meta\?\.bmUnread \? <span/); expect(sum).toContain('물리 서버 수가 실제보다 적을 수 있습니다');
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
  const src = ['Main', 'Panel', 'Summary', 'TreeBody', 'Settings', 'SetDialogs', 'AddDlg', 'parts'].map((f) => fs.readFileSync(path.join(here, `${f}.jsx`), 'utf8')).join('\n') + ['svcTreeText', 'svcSetText'].map((f) => fs.readFileSync(path.join(here, `${f}.js`), 'utf8')).join('\n');
  it.each([
    ['Settings', ['여기서 바꾼 것은 포탈에만 저장됩니다. vCenter 의 폴더는 바뀌지 않습니다.', '바꾸는 즉시 저장되고, 바로 앞의 것은 ‘되돌리기’ 로 무를 수 있습니다.', '오른쪽 수는 그 폴더의 VM 수입니다.', '몇 단계든 만들 수 있습니다.', '물리 서버 넣기…', 'VM 찾아 넣기…', 'VM 골라 옮기기…', '옮기기…', '이름 저장', '폴더에서 빼기', '꺼짐 — 본 화면에 보입니다', '켜짐 — 본 화면에서 빠져 있습니다', '폴더만 없애기…', '옮기기 — 옮길 곳 고르기', '자기 자신과 그 하위 폴더 · 다른 vCenter 는 고를 수 없습니다.', '옮긴 VM 은 vCenter 에서 폴더가 바뀌어도 포탈의 자리를 지킵니다(‘바꾼 곳’ 에 남음).', '폴더만 없애기 — 확인', 'vCenter 와 다르게 해 둔 것입니다', '모두 vCenter 모양으로…']],
    ['Add', ['찾을 말을 적으면 결과가 나옵니다. 창을 열자마자', '다른 폴더에 든 서버를 고르면 그쪽에서 빠지고 이리로 옵니다 — 한 서버는 한 폴더에만 있습니다.', '넣은 VM 은 포탈에서만 이 폴더로 옵니다 — vCenter 의 폴더는 그대로입니다. 설정의 ‘바꾼 곳’ 에 남아 되돌릴 수 있습니다.', '이미 이 폴더에 있음', '폴더 없음', '이름이나 주소의 일부만 적어도 찾습니다.', '말을 더 적어 좁혀 주세요. 한 번에 보이는 수는 서버가 정한 한도입니다', '못 찾은 것 —']],
    ['Tree', ['꺼진 VM 포함', '추가 자료', '서비스 · VM · 서버 이름 찾기', '들어간 자원']],
    ['View', ['VM 만', '물리 서버만']],
    ['Extra', ['물리 서버에는 백업 값이 없습니다(백업은 VM 단위).', '사용량 — 가장 최근 수집값', '모두 끄기', '고른 것은 이 브라우저에 기억합니다.', '백업 칸에 나오는 글자']],
  ])('%s', (name, list) => { const b = board(name).replace(/\s+/g, ' '); for (const t of list) { expect(b, `시안 ${name}: ${t}`).toContain(t); expect(src, `화면: ${t}`).toContain(t); } });
  const read = (f) => fs.readFileSync(path.join(here, f), 'utf8');
  it("장비 표의 칸은 보기마다 시안 그대로 — '모두' · 'VM 만' 아홉('VM 만' 의 그림은 셋을 줄여 그렸다고 시안이 말한다) · '물리 서버만' 넷", () => {
    const heads = (n) => [...board(n).matchAll(/<table class="t[^"]*"[\s\S]*?<\/thead>/g)].map((m) => [...m[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((x) => x[1].replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, '').trim()));
    const p = read('Panel.jsx'); const list = (name) => [...p.slice(p.indexOf(`const ${name} =`), p.indexOf('];', p.indexOf(`const ${name} =`))).matchAll(/\['(\w+)', '([^']+)'/g)].map((m) => m[2]);
    expect(list('COLS')).toHaveLength(9); expect(heads('Tree')).toContainEqual(list('COLS')); expect(heads('View')).toContainEqual(list('BM_COLS')); expect(p).toContain("const cols = view === 'bm' ? BM_COLS : COLS;");
    expect(board('View')).toContain('장비 표의 칸은 화면 1 과 같습니다 — 이 그림은 반 폭이라 종류 · OS · 호스트 칸을 줄여 그렸습니다');
  });
  it('‘백업 칸에 나오는 글자’ 는 고른 서비스 칸 밖의 카드다 · 처음 높이에 추가 자료 몫을 더하지 않는다', () => {
    expect(read('Panel.jsx')).not.toContain('BackupLegend'); expect(read('Main.jsx')).toContain('<BackupLegend />'); expect(T.PANEL).not.toHaveProperty('extra');
  });
  it('좁은 화면의 폭은 담는 칸으로 잰다 — 뿌리로 재면 여백만큼 넓어져 두 모양을 오간다', () => { expect(read('Settings.jsx')).toContain('el.parentElement'); expect(read('Main.jsx')).toContain('r.parentElement.getBoundingClientRect().width'); });
  it('화면은 vCenter 로 쓰지 않는다 — 부르는 주소는 이 도구의 API 하나', () => { expect([...src.matchAll(/`(\/[^`]*)`/g)].map((m) => m[1]).filter((u) => !u.startsWith('/tools/svc-inventory'))).toEqual([]); });
});

describe('칸 제목 · 폭', () => {
  it('정렬 — 처음 누르면 오름차순, 추가 자료 칸은 가장 바쁜 장비가 위로(시안 화면 6)', () => {
    let c = null; const seq = (k) => { c = null; return [0, 1, 2].map(() => { c = nextSort(c, k); return c?.dir ?? null; }); }; expect(seq('n')).toEqual(['asc', 'desc', null]); expect(seq('x.cpu')).toEqual(['desc', 'asc', null]); expect(nextSort({ k: 'n', dir: 'desc' }, 'x.io')).toEqual({ k: 'x.io', dir: 'desc' });
  });
  it('추가 자료를 모두 켜도 본문 1344px · 3단계 폴더까지는 옆으로 밀지 않는다', () => { const cols = T.columnsOf({ view: 'all', extras: T.shownExtras(T.EXTRA_DEFS.map((d) => d.k), 'all') }); expect(treeMinWidth(cols, 3, false)).toBeLessThanOrEqual(1344 - 4 - 10); });
  it('옆으로 밀 때 남는 이름 칸 — 끝은 첫 숫자 칸 바로 앞, 폭은 그 자리까지이되 보이는 폭의 상한을 넘지 않는다', () => {
    const cols = [{ w: 100 }, { w: 60 }]; expect(nameEdge(cols, 600, false, 1000)).toEqual({ end: 600 - 12 - 100 - 60 - 16, w: 412 - 6 }); expect(nameEdge(cols, 600, false, 200).w).toBe(220); expect(nameEdge(cols, 400, true, 1000)).toEqual({ end: 400 - 6 - 160 - 12, w: 222 - 2 });
    const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'svcTree.css'), 'utf8'); expect(css).toMatch(/\.svt-tree\.svt-hs \.svt-nmb \{[^}]*--bw: calc\(max\(var\(--ne\), min\(var\(--ne\) \+ 2 \* var\(--sx, 0px\), var\(--sx, 0px\) \+ var\(--nw\)\)\) - max\(var\(--at\), var\(--sx, 0px\) \+ 20px\)\);[^}]*margin-right: calc\(0px - var\(--at\) - var\(--bw\)\)/);
    expect(css).toMatch(/\.svt-tree\.svt-hs \.svt-nmb \+ \* \{ margin-left: var\(--ne\); \}/); expect(css).toMatch(/@supports selector\(::-webkit-scrollbar\) \{ \.svt-tree \{ overflow-y: scroll; scrollbar-gutter: auto; \} \}/); expect(css).toMatch(/\.svt-nar \.svt-tree \{[^}]*overflow-y: auto/); 
    // 제목 줄도 같은 끝 · 같은 되물림 — 줄만 넓어지면 가려진 칸의 제목 조각이 남는다(화면 점검 N-7)
    const endOf = (sel, v) => { const i = css.indexOf(sel); expect(i).toBeGreaterThan(-1); const b = css.slice(i, css.indexOf('}', i)); return b.slice(b.indexOf(`${v}: calc(`) + v.length + 7, b.lastIndexOf(' - max(', b.indexOf('; position'))); };
    expect(endOf('.svt-hx.svt-hs .svt-th > span:first-child {', '--hw')).toBe(endOf('.svt-tree.svt-hs .svt-nmb {', '--bw')); expect(css).toMatch(/svt-hx\.svt-hs [^{]*first-child \{[^}]*flex: 0 0 var\(--hw\); margin-right: calc\(0px - var\(--np\) - var\(--hw\)\)/); expect(css).toMatch(/\.svt-tree\.svt-hs, \.svt-hx\.svt-hs \{ --np: 6px; \}/); expect(css).toMatch(/\.svt-nar \.svt-hx\.svt-hs \{ --np: 2px; \}/); expect(css).toMatch(/svt-hx\.svt-hs [^{]*first-child \+ \* \{ margin-left: var\(--ne\); \}/);
  });
  it('끝까지 밀면 이름 칸의 끝이 숫자 칸의 경계와 맞는다 — 어중간하면 수의 앞자리만 가려져 다른 수로 읽힌다', () => {
    const keys = T.EXTRA_DEFS.map((d) => d.k); const cut = []; let n = 0;
    for (const view of ['all', 'vm', 'bm']) for (let m = 0; m < 1 << keys.length; m += 1) for (const narrow of [false, true]) {
      const cols = T.columnsOf({ view, extras: T.shownExtras(keys.filter((_, i) => m & (1 << i)), view), narrow }); const gap = narrow ? 6 : 8;
      for (const depth of [0, 1, 2, 4, 8]) for (const wide of narrow ? [326, 356, 396, 500, 700] : [830, 960, 1100, 1210, 1240, 1344]) {
        const min = treeMinWidth(cols, depth, narrow); const lim = min - wide; if (lim <= 1) continue; const cap = Math.round(wide * .52); const e = nameEdge(cols, min, narrow, cap, lim); n += 1;
        expect(e.w).toBeLessThanOrEqual(Math.max(cap * 1.35, cap + 20)); expect(e.w).toBeGreaterThanOrEqual(116); expect(e.w).toBeLessThanOrEqual(e.end + lim);
        const at = lim + e.w; let x = e.end + gap; for (const c of cols) { if (c.k !== 'share' && at > x && at < x + c.w) cut.push([view, m, narrow, depth, wide, c.k]); x += c.w + gap; }   // 비중 막대가 잘리는 것은 수가 아니다
      }
    }
    expect(n).toBeGreaterThan(1000); expect(cut).toEqual([]);
    expect(nameEdge([{ w: 100 }], 600, false, 200, 0).w).toBe(220); expect(nameEdge([{ w: 700 }], 1000, false, 200, 200).w).toBe(220);   // 맞는 경계가 없으면 상한 그대로
  });
  it('가장 깊은 줄에도 이름의 최소 폭이 숫자 칸 앞에 남는다', () => {
    for (const narrow of [false, true]) for (let depth = 0; depth <= 32; depth += 1) { const cols = [{ w: 60 }, { w: 80 }]; const min = treeMinWidth(cols, depth, narrow); const at = (narrow ? 0 : 6) + 20 + depth * (narrow ? 15 : 25); expect(nameEdge(cols, min, narrow, 1000).end - at).toBeGreaterThanOrEqual(96); }
  });
});

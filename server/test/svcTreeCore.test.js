// 서비스 트리(svctree) 판정 · 동작 · 저장소 — 설계 docs/design/svc-inventory-vcenter-tree/README.md
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const B = await import('../src/svctree/build.js');
const O = await import('../src/svctree/ops.js');
const St = await import('../src/svctree/store.js');
const F = await import('../src/svctree/forest.js');

const FILE = path.join(process.env.CONFIG_DIR, 'svc-tree.json');
const fresh = () => { try { fs.rmSync(FILE); } catch { /* 없음 */ } St._resetForTest(); };
const VC = 'vc-a';
/** ref:이름:부모 목록 → vCenter 폴더 목록. 뿌리 ref 는 r. */
const vcOf = (spec, id = VC, roots = [{ ref: 'r', dc: 'DC1' }]) => ({ id, name: id, vmFolders: { roots, list: spec.map(([ref, name, parent = 'r']) => ({ ref, parent, name })) } });
const T3 = [['g1', 'A.Platform'], ['g2', 'B.Business'], ['g3', '01.Dir', 'g1'], ['g4', '23.Net', 'g1'], ['g5', 'Jump', 'g3'], ['g6', 'Templates']];
let seq = 0;
const vm = (folderRef, x = {}) => { seq += 1; const n = `vm-${String(seq).padStart(3, '0')}`; return { id: `${x.vcenterId || VC}:${n}`, vcenterId: VC, name: n, instanceUuid: `u-${n}`, folderRef, vcDcPath: 'DC1', powerState: 'POWERED_ON', cpuCount: 2, memMB: 4096, storageGB: 40, uncommittedGB: 10, host: 'esx-1', cpuUsagePct: 10, memUsagePct: 20, ...x }; };
const keyOf = (v) => ({ key: `iu:${v.vcenterId}:${v.instanceUuid}`, keyKind: 'instanceUuid' });
const prep = (vcs, vms, bms = [], x = {}) => F.prepare({ snap: { vcenters: vcs, vms }, bms, vmKeyOf: keyOf, vmAliasKeys: (v) => [`vm:${v.id}`], now: 1_000_000_000, refreshMs: 60_000, ...x });
const forest = (p, o) => F.buildForest(p, St.peekStore(), o);
const treeNow = (vc = vcOf(T3), id = VC) => B.overlayOf(B.baseOf(vc), St.peekStore().vcs[id]);
const who = { by: 'kim', at: 5 };
const run = (fn) => St.mutate((d) => fn(d), { by: 'kim' });
const names = (x, k = '') => x.roll.rows.filter((r) => r.p === k).map((r) => r.node.name);
const row = (x, k) => x.roll.rows.find((r) => r.k === k);
/** 라우트가 넘기는 꼴 — 이 장비의 기록 키 전부. */
const oldsOf = (p, kind, key) => F.recordKeys(p, St.peekStore(), (kind === 'vm' ? p.vmBy : p.bmBy).get(key));
const follow = (vc, id = VC) => St.followVcenter(id, B.baseOf(vc));

test('바탕: 폴더 목록이 있으면 ref 로 · 빈 폴더도 · 이름의 %2f 를 되돌려 보인다', () => {
  const b = B.baseOf(vcOf([...T3, ['g7', 'a%2fb%5cc%25d%zz']]));
  assert.equal(b.mode, 'list'); assert.equal(b.nodes.get('f:g7').name, 'a/b\\c%d%zz');
  assert.equal(b.nodes.get('f:g5').path, 'DC1|/A.Platform/01.Dir/Jump'); assert.equal(b.keyOfVm({ folderRef: 'g5' }), 'f:g5'); assert.equal(b.keyOfVm({ folderRef: 'r' }), '');
  assert.equal(b.manyDc, false);
  assert.equal(B.baseOf(vcOf([['g1', 'X'], ['h1', 'X', 'r2']], VC, [{ ref: 'r', dc: 'DC1' }, { ref: 'r2', dc: 'DC2' }])).manyDc, true);
});
test('바탕: 목록이 없으면(구버전 엣지) VM 의 경로로 만든다 — folderPath · 화면용 folder · 위치 없음', () => {
  const b = B.baseOf({ id: VC }, [{ vcDcPath: 'x/DC1', folderPath: '/A/B' }, { vcDcPath: 'DC1', folder: 'A/C' }, { vcDcPath: 'DC1', folder: 'vm' }, { vmParentless: true, folder: 'Z' }]);
  assert.equal(b.mode, 'path'); assert.deepEqual([...b.nodes.values()].map((n) => n.name), ['A', 'B', 'C']);
  assert.equal(b.keyOfVm({ vcDcPath: 'DC1', folderPath: '/A/B' }), 'p:DC1|/A/B'); assert.equal(b.keyOfVm({ vmParentless: true }), '');
  assert.equal(B.baseOf({ id: VC }, []).mode, 'none');
});
test('이름 · 자리 · 빼기 · 없애기 · 만들기 — 겹쳐서 보이고 합계가 따라온다', () => {
  fresh(); const vc = vcOf(T3);
  const vms = [vm('g5'), vm('g5', { powerState: 'POWERED_OFF' }), vm('g4'), vm('g2'), vm('g6', { template: true, powerState: 'POWERED_OFF' }), vm('r')];
  const p = prep([vc], vms);
  let x = forest(p).list[0];
  assert.deepEqual(names(x), ['A.Platform', 'B.Business', 'Templates']);
  assert.equal(x.roll.root.stat.a.n, 6); assert.equal(x.roll.root.stat.f.n, 2); assert.equal(row(x, 'f:g1').stat.a.n, 3); assert.equal(row(x, 'f:g5').depth, 3);
  assert.equal(run((d) => O.renameFolder(d, treeNow(), { vc: VC, k: 'f:g4', name: ' 23.Network ' }, who)).ok, true);
  assert.equal(run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g4', to: 'f:g2' }, who)).ok, true);
  assert.equal(run((d) => O.hideFolder(d, treeNow(), { vc: VC, k: 'f:g6', hidden: true }, who)).ok, true);
  assert.equal(run((d) => O.removeFolder(d, treeNow(), { vc: VC, k: 'f:g3' }, who)).ok, true);
  const add = run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: 'f:g5', name: '새 폴더' }, who)); assert.equal(add.ok, true);
  x = forest(p).list[0];
  assert.deepEqual(names(x, 'f:g1'), ['Jump'], '없앤 폴더의 하위 폴더는 한 단계 위로'); assert.deepEqual(names(x, 'f:g2'), ['23.Network']); assert.deepEqual(names(x, 'f:g5'), ['새 폴더']);
  assert.equal(x.roll.root.stat.a.n, 5, '뺀 폴더의 VM 은 합계에서 빠진다'); assert.equal(x.roll.root.hiddenN, 1); assert.equal(x.roll.root.hiddenVm, 1);
  assert.equal(row(x, 'f:g6').stat.a.n, 1, '설정에서는 뺀 폴더 자기 수를 보인다');
  assert.deepEqual(F.changesOf(x, St.peekStore(), p).map((c) => [c.t, c.name, c.was, c.to, c.vms]), [
    ['hidden', 'Templates', undefined, undefined, 1], ['name', '23.Network', '23.Net', undefined, undefined], ['parent', '23.Network', 'A.Platform', 'B.Business', undefined],
    ['added', '새 폴더', undefined, 'A.Platform › Jump', undefined], ['removed', '01.Dir', undefined, 'A.Platform', undefined]]);
});
test('합계: 못 읽은 값은 0 이 아니다 · 꺼진 VM 은 사용량에 넣지 않는다 · 물리 서버의 코어는 vCPU 합에 넣지 않는다', () => {
  fresh(); const vc = vcOf(T3);
  const pf = (d, n, at = 1_000_000_000 - 1000) => ({ at, diskKBps: { avg: d, max: d }, netKBps: n == null ? null : { avg: n, max: n } });
  const p = prep([vc], [vm('g5', { cpuCount: null, perfc: pf(10, 5) }), vm('g5', { cpuUsagePct: 90, powerState: 'POWERED_OFF', perfc: pf(999, 999) }), vm('g5', { cpuUsagePct: null, storageGB: null, perfc: pf(1, null), gpu: { count: 1 } })],
    [{ key: 'st:t1', corp: VC, name: 'bm1', cores: 64, memGB: 512, usage: { state: 'ok', cpuPct: 70, memPct: 30, io: { diskBps: 100, netBps: null } }, faults: 2 }, { key: 'st:t2', corp: VC, name: 'bm2', usage: { state: 'stale', cpuPct: 99, memPct: 99 }, faults: null }]);
  run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g5', items: [{ key: 'st:t1', name: 'bm1' }, { key: 'st:t2', name: 'bm2' }] }, who));
  const s = row(forest(p).list[0], 'f:g1').stat;
  assert.equal(s.a.vcpu, 4); assert.equal(s.a.vcpuU, 1); assert.equal(s.a.disk, 100); assert.equal(s.a.diskU, 1); assert.equal(s.a.used, 80); assert.equal(s.f.disk, 50);
  assert.equal(s.b, 2); assert.equal(s.vu.cpu, 10); assert.equal(s.vu.cpuU, 1); assert.equal(s.vu.io, 11 * 1024); assert.equal(s.vu.net, 5 * 1024); assert.equal(s.vu.netU, 1);
  assert.equal(s.vu.gpuN, 1); assert.equal(s.vu.gpu, null); assert.equal(s.vu.gpuU, 1);
  assert.equal(s.bu.cpu, 70); assert.equal(s.bu.cpuU, 1); assert.equal(s.bu.io, 100); assert.equal(s.bu.netU, 2); assert.equal(s.flt, 2); assert.equal(s.fltU, 1); assert.equal(s.hosts.size, 1);
});
test('오래된 성능값 · 미래 시각 · 못 읽는 vCenter 의 사용량은 쓰지 않는다 · 못 읽는 vCenter 는 전체 합에서 빠진다', () => {
  fresh(); const pf = (at) => ({ perfc: { at, diskKBps: { avg: 1 }, netKBps: { avg: 1 } } });
  const p = prep([vcOf(T3)], [vm('g1', pf(1)), vm('g1', pf(2_000_000_000)), vm('g1', pf(999_999_999))]);
  assert.deepEqual(p.vcs.get(VC).vms.map((d) => d.io), [null, null, 1024]);
  const un = new Set(['vc-b']); const p2 = prep([vcOf(T3), vcOf(T3, 'vc-b')], [vm('g1'), vm('g1', { vcenterId: 'vc-b' })], [], { unread: un });
  const f = F.buildForest(p2, St.peekStore(), { unread: un, hold: new Map([['vc-c', 'corp-pending']]) });
  assert.equal(f.total.a.n, 1); assert.equal(f.unread, 1); assert.equal(f.byId.get('vc-b').state, 'unread'); assert.equal(p2.vcs.get('vc-b').vms[0].cpu, null);
});
test('옮긴 VM 은 vCenter 에서 자리가 바뀌어도 포탈 자리를 지키고, vCenter 자리로 되돌리면 다시 따라간다', () => {
  fresh(); const vc = vcOf(T3); const a = vm('g5'); let p = prep([vc], [a]); const k = keyOf(a).key;
  const it = (to, home) => [{ key: k, olds: oldsOf(p, 'vm', k), name: a.name, vc: VC, home }];
  assert.equal(run((d) => O.placeVms(d, treeNow(), { vc: VC, to: 'f:g2', items: it('f:g2', 'f:g5') }, who)).result.moved, 1);
  assert.equal(forest(p).placeOf.get(k).k, 'f:g2');
  p = prep([vc], [{ ...a, folderRef: 'g4' }]); assert.equal(forest(p).placeOf.get(k).k, 'f:g2', '포탈 자리를 지킨다');
  assert.equal(run((d) => O.placeVms(d, treeNow(), { vc: VC, to: 'f:g4', items: it('f:g4', 'f:g4') }, who)).result.moved, 1);
  assert.deepEqual(St.peekStore().vms, {}, 'vCenter 자리와 같으면 기록을 지운다'); assert.equal(forest(p).placeOf.get(k).k, 'f:g4');
  assert.equal(run((d) => O.placeVms(d, treeNow(), { vc: VC, to: 'f:g4', items: it('f:g4', 'f:g4') }, who)).changed, 0);
});
test('VM 의 uuid 를 나중에 읽어 키가 바뀌어도 옛 키의 기록을 잇는다 · 같은 uuid 가 둘이면 어느 쪽에도 쓰지 않는다', () => {
  fresh(); const a = vm('g5');
  run((d) => O.placeVms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ key: `vm:${a.id}`, name: a.name, vc: VC, home: 'f:g5' }] }, who));
  const k = keyOf(a).key; assert.equal(forest(prep([vcOf(T3)], [a])).placeOf.get(k).k, 'f:g2');
  run((d) => O.placeVms(d, treeNow(), { vc: VC, to: 'f:g4', items: [{ key: k, olds: oldsOf(prep([vcOf(T3)], [a]), 'vm', k), name: a.name, vc: VC, home: 'f:g5' }] }, who));
  assert.deepEqual(Object.keys(St.peekStore().vms), [k], '옛 키의 기록은 지운다');
  const f = forest(prep([vcOf(T3)], [a, { ...a, id: `${VC}:other`, folderRef: 'g1' }]));
  assert.equal(f.byId.get(VC).at.get('f:g5').vms.length, 1); assert.equal(f.byId.get(VC).at.get('f:g1').vms.length, 1); assert.equal(f.byId.get(VC).at.has('f:g4'), false);
});
test('물리 서버는 한 폴더에만 · 태그를 나중에 읽어도 이어지고 · 폴더가 없어지면 남은 가장 가까운 위 폴더로', () => {
  fresh(); const bm = { key: 'st:t1', aliasKeys: ['fl:0123456789abcdef'], corp: VC, name: 'bm1' };
  run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g5', items: [{ key: 'fl:0123456789abcdef', name: 'bm1', vc: VC }] }, who));
  assert.equal(forest(prep([vcOf(T3)], [], [bm])).placeOf.get('st:t1').k, 'f:g5');
  run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g4', items: [{ key: 'st:t1', olds: oldsOf(prep([vcOf(T3)], [], [bm]), 'bm', 'st:t1'), name: 'bm1', vc: VC }] }, who));
  assert.deepEqual(Object.entries(St.peekStore().bms).map(([k, v]) => [k, v.folder]), [['st:t1', 'f:g4']]);
  const gone = vcOf(T3.filter((x) => x[0] !== 'g4')); assert.equal(forest(prep([gone], [], [bm])).placeOf.get('st:t1').k, 'f:g1');
  assert.match(run((d) => O.placeBms(d, treeNow(), { vc: VC, to: '', items: [] }, who)).error, /폴더를 골라/);
});
test('수집 방식이 바뀌거나(ref ↔ 경로) 폴더를 새로 만들어 ref 가 바뀌어도 길로 다시 찾는다', () => {
  fresh(); run((d) => O.renameFolder(d, treeNow(), { vc: VC, k: 'f:g4', name: 'N' }, who)); run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g4', to: 'f:g2' }, who));
  const vms = [vm('g4', { folderPath: '/A.Platform/23.Net' }), vm('g2', { folderPath: '/B.Business' })];
  const old = prep([{ id: VC, name: VC }], vms); let x = forest(old).list[0];
  assert.deepEqual(names(x, 'p:DC1|/B.Business'), ['N'], '경로 방식에서도 이름 · 자리가 남는다');
  const re = vcOf(T3.map((r) => (r[0] === 'g4' ? ['g44', r[1], r[2]] : r))); x = forest(prep([re], [])).list[0]; assert.deepEqual(names(x, 'f:g2'), ['N']);
  // 옛 키의 기록을 고치면 지금 키로 합쳐진다
  run((d) => O.renameFolder(d, treeNow(re), { vc: VC, k: 'f:g44', name: 'M' }, who));
  assert.deepEqual(Object.entries(St.peekStore().vcs[VC].edits).map(([k, e]) => [k, e.name, e.parent]), [['f:g44', 'M', 'f:g2']]);
});
test('옮긴 자리의 폴더가 없어지면 vCenter 자리로 돌아가고 · 포탈 폴더는 가장 가까운 위로', () => {
  fresh(); run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g4', to: 'f:g5' }, who)); run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: 'f:g5', name: '포탈것' }, who));
  const x = forest(prep([vcOf(T3.filter((r) => r[0] !== 'g5'))], [])).list[0];
  assert.deepEqual(names(x, 'f:g1'), ['01.Dir', '23.Net']); assert.deepEqual(names(x, 'f:g3'), ['포탈것']);
});
test('vCenter 의 이동과 포탈의 이동이 겹쳐 고리가 되면 포탈 이동 하나를 풀고, 어느 폴더도 사라지지 않는다', () => {
  fresh(); run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g1', to: 'f:g2' }, who));
  const x = forest(prep([vcOf(T3.map((r) => (r[0] === 'g2' ? ['g2', 'B.Business', 'g3'] : r)))], [vm('g5')])).list[0];
  assert.equal(x.roll.rows.length, 6); assert.equal(x.roll.root.stat.a.n, 1); assert.equal(x.tree.nodes.get('f:g1').loop, true); assert.deepEqual(names(x), ['A.Platform', 'Templates']);
});
test('막는 것: 빈 이름 · / · 같은 이름 · 자기 하위로 · 32단계 · 없는 폴더', () => {
  fresh(); const t = treeNow(); const e = (fn) => { const r = run(fn); assert.equal(r.ok, false); return `${r.status} ${r.error}`; };
  assert.match(e((d) => O.renameFolder(d, t, { vc: VC, k: 'f:g4', name: '  ' }, who)), /400 폴더 이름을 적어/);
  assert.match(e((d) => O.renameFolder(d, t, { vc: VC, k: 'f:g4', name: 'a/b' }, who)), /‘\/’ 를 쓸 수 없습니다/);
  assert.match(e((d) => O.addFolder(d, t, { vc: VC, parent: '', name: 'x'.repeat(81) }, who)), /80자/);
  assert.equal(e((d) => O.renameFolder(d, t, { vc: VC, k: 'f:g4', name: '01.Dir' }, who)), '409 ‘A.Platform’ 안에 이미 ‘01.Dir’ 가 있습니다. 다른 이름을 적어 주세요.');
  assert.match(e((d) => O.addFolder(d, t, { vc: VC, parent: '', name: 'Templates' }, who)), /‘맨 위’ 안에 이미 ‘Templates’/);
  assert.match(e((d) => O.moveFolder(d, t, { vc: VC, k: 'f:g1', to: 'f:g5' }, who)), /하위 폴더로는/); assert.match(e((d) => O.moveFolder(d, t, { vc: VC, k: 'f:g1', to: 'f:g1' }, who)), /하위 폴더로는/);
  assert.match(e((d) => O.moveFolder(d, t, { vc: VC, k: 'f:zz', to: '' }, who)), /404/); assert.match(e((d) => O.hideFolder(d, t, { vc: VC, k: '', hidden: true }, who)), /404/);
  let parent = ''; for (let i = 1; i <= B.MAX_DEPTH; i += 1) { const r = run((d) => O.addFolder(d, treeNow(), { vc: VC, parent, name: `깊이${i}` }, who)); assert.equal(r.ok, true, String(i)); parent = r.result.k; }
  assert.match(e((d) => O.addFolder(d, treeNow(), { vc: VC, parent, name: '33' }, who)), /32단계까지/);
  const lv31 = treeNow().nodes.get(parent).up; assert.match(e((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g3', to: lv31 }, who)), /32단계까지/, '하위 폴더까지 합쳐 센다');
});
test('이름이 겹치는 이동 · 없애기는 막는다', () => {
  fresh(); run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: 'f:g2', name: '23.Net' }, who));
  assert.match(run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g4', to: 'f:g2' }, who)).error, /이름을 바꾼 뒤 옮겨/);
  run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: '', name: 'Jump' }, who)); run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g3', to: '' }, who));
  assert.match(run((d) => O.removeFolder(d, treeNow(), { vc: VC, k: 'f:g3' }, who)).error, /이름을 바꾼 뒤 없애/);
});
test('포탈 폴더를 없애면 안의 폴더 · VM · 물리 서버가 한 단계 위로 — 되돌리기로 그대로 돌아온다', () => {
  fresh(); const a = vm('g5'); const b = vm('g4'); const p = prep([vcOf(T3)], [a, b], [{ key: 'st:t1', corp: VC, name: 'bm1' }]);
  const k = run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: 'f:g5', name: 'P' }, who)).result.k;
  const k2 = run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: k, name: 'Q' }, who)).result.k;
  run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g2', to: k }, who));
  run((d) => O.placeVms(d, treeNow(), { vc: VC, to: k, items: [{ key: keyOf(a).key, name: a.name, vc: VC, home: 'f:g5' }, { key: keyOf(b).key, name: b.name, vc: VC, home: 'f:g4' }] }, who));
  run((d) => O.placeBms(d, treeNow(), { vc: VC, to: k, items: [{ key: 'st:t1', name: 'bm1' }] }, who));
  const before = St.peekStore(); const home = new Map([[keyOf(a).key, 'f:g5'], [keyOf(b).key, 'f:g4']]);
  const r = run((d) => O.removeFolder(d, treeNow(), { vc: VC, k }, who, (x) => home.get(x)));
  const x = forest(p).list[0]; assert.deepEqual(names(x, 'f:g5'), ['B.Business', 'Q']); assert.equal(row(x, 'f:g5').ownVm, 2); assert.equal(row(x, 'f:g5').ownBm, 1);
  assert.equal(St.peekStore().vms[keyOf(a).key], undefined, '한 단계 위가 vCenter 자리면 기록을 지운다'); assert.ok(St.peekStore().vms[keyOf(b).key]);
  assert.equal(St.undo(r.undo, { by: 'kim' }).ok, true); const s = St.peekStore();
  assert.deepEqual([s.vcs, s.vms, s.bms], [before.vcs, before.vms, before.bms]); assert.equal(s.rev, before.rev + 2); assert.ok(s.vcs[VC].added[k2]);
});
test('되돌리기: 그 vCenter 가 그 뒤로 바뀌었으면 거절(어느 자리든) · 다른 vCenter 의 변경은 막지 않는다 · 두 번은 안 된다', () => {
  fresh(); const other = () => run((d) => O.placeBms(d, treeNow(vcOf(T3, 'vc-b'), 'vc-b'), { vc: 'vc-b', to: 'f:g5', items: [{ key: `st:o${seq += 1}`, name: 'o' }] }, who));
  const r1 = run((d) => O.renameFolder(d, treeNow(), { vc: VC, k: 'f:g4', name: 'N1' }, who)); const r2 = run((d) => O.renameFolder(d, treeNow(), { vc: VC, k: 'f:g4', name: 'N2' }, who));
  assert.equal(St.undo(r1.undo).code, 'undo-changed'); assert.equal(other().ok, true); assert.equal(St.undo(r2.undo).ok, true); assert.equal(treeNow().nodes.get('f:g4').name, 'N1'); assert.equal(St.undo(r2.undo).code, 'undo-gone');
  // 다른 자리라도 같은 vCenter 면 거절한다 — '다시 보이기' 를 무르면 그 사이 남이 넣은 장비가 함께 화면에서 사라진다
  const show = (h) => run((d) => O.hideFolder(d, treeNow(), { vc: VC, k: 'f:g6', hidden: h }, who)); show(true); const back = show(false); run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g6', items: [{ key: 'st:b', name: 'b' }] }, who));
  assert.equal(St.undo(back.undo).code, 'undo-changed'); assert.ok(!treeNow().nodes.get('f:g6').hidden); assert.deepEqual(St.undoTarget('x'), null);
});
test('되돌리면 쓰기 앞의 모양 그대로 — 그 쓰기가 적은 길(seen)도 남지 않고, 되살린 기록에는 길이 있다', () => {
  fresh(); const put = (key, to = 'f:g5') => run((d) => O.placeBms(d, treeNow(), { vc: VC, to, items: [{ key, name: key }] }, who)); const cut = (key) => run((d) => { d.rec(VC); return O.dropPlaces(d.bms, [key]); });
  const a = put('st:a'); assert.ok(St.peekStore().vcs[VC].seen['f:g5']); assert.equal(St.undo(a.undo).undo, null, '되돌린 것을 다시 되돌리는 단추는 없다'); assert.deepEqual([St.peekStore().vcs, St.peekStore().bms], [{}, {}], '남은 길이 있으면 폴더를 못 받은 동안 고친 것이 있는 줄 안다');
  put('st:a'); const c = cut('st:a'); assert.deepEqual(St.peekStore().vcs, {}); assert.equal(St.undo(c.undo).ok, true); assert.equal(St.peekStore().vcs[VC].seen['f:g5'].path, 'DC1|/A.Platform/01.Dir/Jump');
  // 그 쓰기가 폴더의 새 이름을 적었으면 되돌려도 새 이름이 남는다
  fresh(); put('st:c', 'f:g4'); const T5 = vcOf(T3.map((r) => (r[0] === 'g4' ? ['g4', '23.Network', 'g1'] : r))); const e = run((d) => O.placeBms(d, treeNow(T5), { vc: VC, to: 'f:g4', items: [{ key: 'st:d', name: 'd' }] }, who)); assert.equal(St.undo(e.undo).ok, true); assert.equal(St.peekStore().vcs[VC].seen['f:g4'].name, '23.Network'); fresh(); put('st:a');
  // 둘을 차례로 뺀 뒤 앞의 것만 무르면 길이 없는 기록이 된다(다시 깐 vCenter 에서 엉뚱한 폴더로 간다) — 뒤에 바뀐 것이 있으니 받지 않는다
  put('st:b'); const first = cut('st:a'); cut('st:b'); assert.equal(St.undo(first.undo).code, 'undo-changed'); assert.deepEqual(St.peekStore().bms, {});
});
test('쓰기의 판 번호 — prev 는 그 쓰기 바로 앞의 것 · 상관없는 vCenter 의 변경으로 막지 않는다', () => {
  fresh(); const vcb = vcOf(T3, 'vc-b'); const tree = (id) => treeNow(vcOf(T3, id), id); const by = (fn, seen) => St.mutate(fn, { by: 'kim', seen });
  const t0 = St.viewToken(); const r1 = run((d) => O.renameFolder(d, tree('vc-b'), { vc: 'vc-b', k: 'f:g4', name: 'N' }, who)); assert.equal(r1.prev, t0); const t1 = St.viewToken(); assert.notEqual(t1, t0);
  const r2 = by((d) => O.renameFolder(d, tree(VC), { vc: VC, k: 'f:g4', name: 'N' }, who), t0); assert.equal(r2.ok, true); assert.equal(r2.prev, t1, '화면이 t0 을 들고 있었으면 prev 가 달라 새 번호로 올리지 않는다'); assert.equal(run(() => ({})).prev, St.viewToken(), '바뀐 것이 없어도 준다');
  // 물리 서버 — 원래 vCenter(from)는 넣는 폴더와 상관없다
  const bm = (seen) => by((d) => O.placeBms(d, tree(VC), { vc: VC, to: 'f:g2', items: [{ key: 'st:x', name: 'x', vc: 'vc-b' }] }, who), seen); let t = St.viewToken(); run((d) => O.renameFolder(d, tree('vc-b'), { vc: 'vc-b', k: 'f:g4', name: 'N2' }, who)); assert.equal(bm(t).ok, true);
  // VM — 처음 옮길 때는 원래 vCenter 의 화면도 바뀐다(그쪽 폴더에서 빠진다): 그쪽이 바뀌었으면 거절
  const v = vm('g4', { vcenterId: 'vc-b' }); const mv = (to, seen) => by((d) => O.placeVms(d, tree(VC), { vc: VC, to, items: [{ key: keyOf(v).key, olds: Object.keys(St.peekStore().vms), name: v.name, vc: 'vc-b', home: 'f:g4' }] }, who), seen);
  t = St.viewToken(); run((d) => O.renameFolder(d, tree('vc-b'), { vc: 'vc-b', k: 'f:g4', name: 'N3' }, who)); assert.equal(mv('f:g5', t).code, 'changed'); assert.equal(mv('f:g5', St.viewToken()).ok, true); assert.equal(St.changedSince(t, 'vc-b'), true);
  const pk = run((d) => O.addFolder(d, tree(VC), { vc: VC, parent: 'f:g3', name: 'P' }, who)).result.k; assert.equal(mv(pk, St.viewToken()).ok, true);
  // 그 VM 이 든 폴더를 없애 한 단계 위로 — 원래 vCenter 쪽의 상관없는 변경으로 막지 않고, 원래 vCenter 의 판도 올리지 않는다(그쪽 폴더의 모양은 그대로다 — 그쪽 화면의 상관없는 쓰기를 막지 않게)
  t = St.viewToken(); run((d) => O.renameFolder(d, tree('vc-b'), { vc: 'vc-b', k: 'f:g4', name: 'N4' }, who)); const t2 = St.viewToken(); assert.equal(by((d) => O.removeFolder(d, tree(VC), { vc: VC, k: pk }, who), t).ok, true); assert.equal(St.peekStore().vms[keyOf(v).key].folder, 'f:g3'); assert.equal(St.changedSince(t2, 'vc-b'), false); assert.ok(vcb);
  // 그래도 그 VM 자신은 바뀐 것이다 — 원래 vCenter 의 화면에서 옛 번호로 그 VM 을 되돌리려 하면 거절
  const back = (seen) => by((d) => O.dropPlaces(d.vms, [keyOf(v).key]), seen); assert.equal(back(t2).code, 'changed'); assert.equal(back(St.viewToken()).ok, true);
  // 다른 두 vCenter 사이로 옮기면 원래 vCenter 도 바뀐 것이다 — 새로 놓인 곳을 볼 수 없는 계정에게는 원래 자리에 다시 보인다
  const to = (vc) => by((d) => O.placeVms(d, tree(vc), { vc, to: 'f:g3', items: [{ key: keyOf(v).key, olds: Object.keys(St.peekStore().vms), name: v.name, vc: 'vc-b', home: 'f:g4' }] }, who)); to(VC); t = St.viewToken(); to('vc-c'); assert.equal(St.changedSince(t, 'vc-b'), true); assert.equal(St.changedSince(t, VC), true); assert.equal(St.changedSince(t, 'vc-c'), true); assert.equal(St.changedSince(t, 'vc-d'), false);
  assert.equal(St.changedSince(St.viewToken(), VC), false); assert.equal(St.changedSince('zz-9', VC), true); assert.equal(St.changedSince(St.viewToken().split('-')[0], VC), true, '번호가 없으면 바뀐 것으로 본다');
});
test('되돌리기는 장비의 판도 본다 — 뺀 물리 서버를 그 사이 남이 다른 vCenter 의 폴더에 넣었으면 덮지 않는다', () => {
  const put = (vc, to) => run((d) => O.placeBms(d, treeNow(vcOf(T3, vc), vc), { vc, to, items: [{ key: 'st:t1', name: 'db', vc: VC }] }, who)); const cut = () => run((d) => { d.rec(VC); return O.dropPlaces(d.bms, ['st:t1']); });
  fresh(); put(VC, 'f:g4'); const kim = cut(); const lee = put('vc-b', 'f:g3'); assert.equal(St.undo(kim.undo).code, 'undo-changed'); assert.deepEqual([St.peekStore().bms['st:t1'].vc, St.peekStore().bms['st:t1'].folder], ['vc-b', 'f:g3']); assert.equal(St.undo(lee.undo).ok, true);
  fresh(); put(VC, 'f:g4'); const all = run((d) => O.resetVc(d, treeNow(), VC, {}, who)); put('vc-b', 'f:g3'); assert.equal(St.undo(all.undo).code, 'undo-changed', "'모두 vCenter 모양으로' 의 되돌리기도");
  fresh(); put(VC, 'f:g4'); const u = cut(); run((d) => O.renameFolder(d, treeNow(vcOf(T3, 'vc-b'), 'vc-b'), { vc: 'vc-b', k: 'f:g4', name: 'N' }, who)); assert.equal(St.undo(u.undo).ok, true, '상관없는 vCenter 의 변경은 막지 않는다');
});
test('바꾼 곳 한 줄씩 되돌리기 · 모두 vCenter 모양으로 · 없어진 폴더의 기록도 지울 수 있다', () => {
  fresh(); run((d) => O.renameFolder(d, treeNow(), { vc: VC, k: 'f:g4', name: 'N' }, who)); run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g4', to: '' }, who)); run((d) => O.hideFolder(d, treeNow(), { vc: VC, k: 'f:g4', hidden: true }, who));
  run((d) => O.revertFolder(d, treeNow(), { vc: VC, k: 'f:g4', what: 'parent' }, who)); let n = treeNow().nodes.get('f:g4'); assert.deepEqual([n.name, n.parent, n.hidden], ['N', 'f:g1', true]);
  const cut = vcOf(T3.filter((r) => r[0] !== 'g4')); const ch = F.changesOf(forest(prep([cut], [])).list[0], St.peekStore(), prep([cut], []));
  assert.deepEqual(ch.map((c) => [c.t, c.name, c.gone]), [['hidden', '23.Net', 'sure'], ['name', 'N', 'sure']]);
  run((d) => O.revertFolder(d, treeNow(cut), { vc: VC, k: 'f:g4', what: 'name' }, who)); run((d) => O.revertFolder(d, treeNow(cut), { vc: VC, k: 'f:g4', what: 'hidden' }, who));
  assert.deepEqual(St.peekStore().vcs, {}, '가리키는 기록이 없으면 길(seen)도 남지 않는다');
  // 되돌릴 자리가 지금 자기 안에 있으면 막는다
  run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g3', to: 'f:g2' }, who)); run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g1', to: 'f:g3' }, who));
  assert.match(run((d) => O.revertFolder(d, treeNow(), { vc: VC, k: 'f:g3', what: 'parent' }, who)).error, /먼저 되돌려 주세요/);
  run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g5', items: [{ key: 'st:a', name: 'a' }] }, who)); const r = run((d) => O.resetVc(d, treeNow(), VC));
  assert.deepEqual(r.result, { vms: 0, bms: 1 }); assert.deepEqual([St.peekStore().vcs, St.peekStore().bms], [{}, {}]); assert.equal(St.undo(r.undo).ok, true); assert.equal(treeNow().nodes.get('f:g1').parent, 'f:g3');
});
test('범위: 볼 수 없는 vCenter 의 VM 은 내 폴더로 옮겨 둔 것이어도 나오지 않고, 내 VM 이 밖으로 옮겨져 있으면 원래 자리에 보인다', () => {
  fresh(); const a = vm('g5'); const z = vm('g5', { vcenterId: 'vc-b' }); const p = prep([vcOf(T3), vcOf(T3, 'vc-b')], [a, z], [{ key: 'st:t1', corp: 'vc-b', name: 'bm-b' }]);
  run((d) => O.placeVms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ key: keyOf(z).key, name: z.name, vc: 'vc-b', home: 'f:g5' }] }, who));
  run((d) => O.placeVms(d, treeNow(vcOf(T3, 'vc-b'), 'vc-b'), { vc: 'vc-b', to: 'f:g2', items: [{ key: keyOf(a).key, name: a.name, vc: VC, home: 'f:g5' }] }, who));
  run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ key: 'st:t1', name: 'bm-b' }] }, who));
  const all = forest(p); assert.equal(all.total.a.n, 2); assert.equal(all.byId.get(VC).at.get('f:g2').vms[0].key, keyOf(z).key); assert.equal(all.total.b, 1);
  const mine = F.buildForest(p, St.peekStore(), { allowed: new Set([VC]) }); assert.equal(mine.list.length, 1); assert.equal(mine.total.a.n, 1); assert.equal(mine.total.b, 0);
  assert.deepEqual([mine.placeOf.get(keyOf(a).key).k, mine.placeOf.get(keyOf(a).key).vc], ['f:g5', VC]); assert.equal(mine.placeOf.has(keyOf(z).key), false);
});
test('장비의 지금 폴더 · 뺀 폴더 표시', () => {
  fresh(); const a = vm('g5'); const p = prep([vcOf(T3)], [a]); run((d) => O.hideFolder(d, treeNow(), { vc: VC, k: 'f:g1', hidden: true }, who));
  assert.deepEqual(F.whereIs(forest(p), keyOf(a).key), { vc: VC, vcName: VC, k: 'f:g5', path: ['A.Platform', '01.Dir', 'Jump'], hidden: true }); assert.equal(F.whereIs(forest(p), 'x'), null);
  assert.deepEqual([...B.subtreeKeys(forest(p).list[0].roll.rows, 'f:g1')], ['f:g1', 'f:g3', 'f:g5', 'f:g4']);
});
test('물리 GPU 서버는 같은 법인에서 한 대로 정해질 때만 붙인다', () => {
  const m = (key, name, corp = VC, mgmtHost = '') => ({ key, name, corp, mgmtHost });
  const ix = F.physGpuIndex([{ vcenterId: VC, name: 'GPU1', host: 'h1', utilPct: 40 }, { vcenterId: VC, name: 'x', host: '192.0.2.9', utilPct: 70 }, { vcenterId: VC, name: 'dup', host: 'q', utilPct: 1 }, { vcenterId: 'vc-b', name: 'gpu1', host: 'z', utilPct: 99 }, { vcenterId: VC, name: 'bad', host: 'w', error: 'e', utilPct: 5 }],
    [m('a', 'gpu1'), m('b', 'zz'), m('c', 'dup'), m('d', 'dup'), m('e', 'bad')], (x) => (x.key === 'b' ? '192.0.2.9' : ''));
  assert.deepEqual([...ix], [['a', 40], ['b', 70], ['e', null]]);
});

// ───────── 저장소 ─────────
test('저장: 다시 읽어도 같고 · 모르는 꼴은 버리고 · 위험한 키는 받지 않는다', () => {
  fresh(); run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: 'f:g5', name: '가' }, who)); run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g5', items: [{ key: 'st:a b', name: 'a', addr: true }] }, who));
  assert.equal(St.flushStore(), true); const s = JSON.stringify(St.peekStore()); St._resetForTest(); assert.equal(JSON.stringify(St.peekStore()), s);
  const n = St.normalizeStore(JSON.parse('{"rev":3,"vcs":{"__proto__":{"edits":{"f:g1":{"name":"x"}}},"v":{"edits":{"f:g1":{"name":"a/b"},"n:0123456789abcdef":{"name":"z"},"f:g2":{"hidden":"yes","parent":"f:g2"},"f:g3":{"hidden":true}},"added":{"n:zz":{"name":"q","parent":""}},"seen":{"f:g3":{"path":"no-bar"}}}},"vms":{"iu:v:1":{"vc":"v","folder":"bad"},"iu:v:2":{"vc":"v","folder":""}},"bms":{"zz":{"vc":"v","folder":""}}}'));
  assert.deepEqual(n, { rev: 3, vcs: { v: { edits: { 'f:g3': { hidden: true, at: 0, by: '' } }, added: {}, gears: {}, seen: {} } }, vms: { 'iu:v:2': { vc: 'v', folder: '', name: '', at: 0, by: '' } }, bms: {}, hands: {} });
});
test('저장소를 못 읽으면 빈 트리로 시작하지 않고 쓰기를 막는다 · 초기화는 손상본을 남긴다', () => {
  fresh(); fs.writeFileSync(FILE, '{ broken'); St._resetForTest();
  const e = St.storeLoadError(); assert.ok(e.main); assert.equal(e.readError, undefined); assert.equal(run(() => ({})).code, 'registryUnreadable'); assert.equal(fs.readFileSync(FILE, 'utf8'), '{ broken');
  const before = St.storeRev(); const r = St.resetCorrupt(); assert.equal(r.ok, true); assert.equal(r.moved.length, 1); assert.equal(St.storeLoadError(), null); assert.notEqual(St.storeRev(), before);
  fs.writeFileSync(FILE, '[]'); St._resetForTest(); assert.ok(St.storeLoadError(), '객체가 아닌 파일도 손상이다');
  fresh(); fs.mkdirSync(FILE); assert.equal(St.storeLoadError().readError, true); assert.equal(St.resetCorrupt().readError, true); fs.rmdirSync(FILE); fresh();
});
test('읽기 오류에서 회복하면 세대가 바뀐다 — 오류 동안 만든 응답(빈 트리)이 남지 않게', () => {
  fresh(); run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: '', name: '가' }, who)); assert.equal(St.flushStore(), true);
  const good = St.storeRev(); const keep = fs.readFileSync(FILE);
  fs.rmSync(FILE); fs.mkdirSync(FILE); St._resetForTest();   // 폴더를 파일로 읽으면 EISDIR — 손상이 아니라 읽기 오류
  assert.equal(St.storeLoadError().readError, true); const bad = St.storeRev(); assert.notEqual(bad, good);
  assert.equal(St.undo('x').ok, false); assert.deepEqual(St.peekStore().vcs, {});
  fs.rmdirSync(FILE); fs.writeFileSync(FILE, keep); fs.utimesSync(FILE, new Date(), new Date(Date.now() + 5_000));
  const back = St.storeRev(); assert.notEqual(back, bad); assert.notEqual(back, good, '회복한 세대는 오류 전과도 다르다 — 그 사이 캐시를 쓰지 않는다');
  assert.equal(St.storeLoadError(), null); assert.equal(Object.keys(St.peekStore().vcs[VC].added).length, 1); fresh();
});
test('바꾼 것이 없으면 기록 세대도 그대로 · 오류면 아무것도 바뀌지 않는다', () => {
  fresh(); const rev = St.storeRev(); assert.equal(run((d) => O.renameFolder(d, treeNow(), { vc: VC, k: 'f:g4', name: '23.Net' }, who)).changed, 0); assert.equal(St.storeRev(), rev);
  assert.equal(run((d) => { d.rec(VC).added['n:0123456789abcdef'] = { name: 'x', parent: '' }; return { error: '막음' }; }).ok, false); assert.deepEqual(St.peekStore().vcs, {});
});
test('이 폴더의 코드는 vCenter 에 접속하지 않는다(쓰기 없음)', () => {
  const dir = new URL('../src/svctree/', import.meta.url); const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js')); assert.ok(files.length >= 4);
  for (const f of files) {
    const src = fs.readFileSync(new URL(f, dir), 'utf8'); const mods = [...src.matchAll(/(?:from|import\()\s*'([^']+)'/g)].map((m) => m[1]);
    for (const m of mods) assert.ok(!/soapClient|restClient|vsphere|vcenterPool|undici|node:https?|node:net/.test(m), `${f} → ${m}`);
    assert.ok(!/\bfetch\s*\(|_Task\b|RenameEntity|MoveIntoFolder|CreateFolder/.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), f);
  }
});
test('뺀 폴더 안에서 또 뺀 것은 한 번만 센다 · vCenter 의 자리로 옮겨 오면 바꾼 기록이 남지 않는다', () => {
  fresh(); const vc = vcOf(T3); const p = prep([vc], [vm('g1'), vm('g3'), vm('g5'), vm('g2')]);
  run((d) => O.hideFolder(d, treeNow(), { vc: VC, k: 'f:g3', hidden: true }, who)); run((d) => O.hideFolder(d, treeNow(), { vc: VC, k: 'f:g1', hidden: true }, who));
  const x = forest(p).byId.get(VC); assert.deepEqual([x.roll.root.hiddenN, x.roll.root.hiddenVm], [1, 3]); assert.equal(x.roll.root.stat.a.n, 1);
  fresh(); run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g4', to: 'f:g2' }, who)); assert.equal(Object.keys(St.peekStore().vcs[VC].edits).length, 1);
  run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g4', to: 'f:g1' }, who)); assert.equal(St.peekStore().vcs[VC], undefined, '제자리면 vCenter 를 다시 따른다');
});
// ───────── 점검(2026-12-22)에서 찾은 것 ─────────
const bm = (key, x = {}) => ({ key, corp: VC, name: key, usage: { state: 'ok' }, faults: 0, ...x });
const ch = (p, x = {}, o = {}) => { const f = forest(p, x); return F.changesOf(f.byId.get(VC), St.peekStore(), p, f, o).map((c) => [c.t, c.name, c.to, c.gone || c.off]); };
test('적용하지 않는 기록도 숨기지 않는다 — 옮길 곳이 없어짐 · 서로의 안 · 같은 식별값 · 다른 법인', () => {
  fresh(); run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g4', to: 'f:g2' }, who));
  let p = prep([vcOf(T3.filter((r) => r[0] !== 'g2'))], [vm('g4')]); assert.deepEqual(ch(p), [['parent', '23.Net', 'B.Business', 'lost']]); assert.deepEqual(names(forest(p).list[0], 'f:g1'), ['01.Dir', '23.Net'], '원래 자리에 보인다');
  fresh(); run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g1', to: 'f:g2' }, who)); p = prep([vcOf([['g1', 'A.Platform'], ['g2', 'B.Business', 'g1']])], []); assert.deepEqual(ch(p), [['parent', 'A.Platform', 'A.Platform › B.Business', 'loop']]);
  fresh(); const a = vm('g1', { instanceUuid: 'same' }); run((d) => O.placeVms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ key: keyOf(a).key, name: a.name, vc: VC, home: 'f:g1' }] }, who));
  p = prep([vcOf(T3)], [a, vm('g4', { instanceUuid: 'same' })]); assert.deepEqual(ch(p).map((c) => c[3]), ['dup']); assert.equal(forest(p).byId.get(VC).at.get('f:g2'), undefined);
  fresh(); run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ key: 'st:t1', name: 'b' }] }, who)); p = prep([vcOf(T3), vcOf(T3, 'vc-b')], [], [bm('st:t1', { corp: 'vc-b' })]);
  assert.deepEqual(ch(p).map((c) => c[3]), [undefined], '같은 법인이면 표시하지 않는다'); assert.deepEqual(ch(p, {}, { sameCorp: () => false }).map((c) => c[3]), ['corp']);
});
test('‘지금은 없는 장비’ 는 다 읽었을 때만 말한다 — 그 VM 의 vCenter · 식별값 · 물리 서버 원천', () => {
  fresh(); const b = vm('g1', { vcenterId: 'vc-b' }); const rest = vm('g1', { vcenterId: 'vc-b' }); const vcs = [vcOf(T3), vcOf(T3, 'vc-b')];
  run((d) => O.placeVms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ key: keyOf(b).key, name: b.name, vc: 'vc-b', home: 'f:g1' }] }, who)); run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ key: 'st:gone', name: 'g', vc: VC }] }, who));
  const g = (p, x, o) => ch(p, x, o).map((c) => [c[0], c[3]]);
  assert.deepEqual(g(prep(vcs, [rest])), [['bm', 'sure'], ['vm', 'sure']]); assert.deepEqual(g(prep(vcs, [rest]), { unread: new Set(['vc-b']) }), [['bm', 'sure'], ['vm', 'maybe']], '원래 vCenter 를 못 읽는 중');
  const kOf = (v) => (v.instanceUuid ? keyOf(v) : { key: `vm:${v.id}`, keyKind: 'moid' }); assert.deepEqual(g(prep(vcs, [rest, vm('g1', { vcenterId: 'vc-b', instanceUuid: null })], [], { vmKeyOf: kOf }))[1], ['vm', 'maybe'], '식별값을 못 읽은 VM 이 한 대라도 있으면 그것일 수 있다');
  assert.deepEqual(g(prep(vcs, []))[1], ['vm', 'maybe'], '그 vCenter 의 VM 이 하나도 없으면 단정하지 않는다');
  assert.deepEqual(g(prep(vcs, [rest]), {}, { bmSure: false })[0], ['bm', 'maybe']); assert.deepEqual(g(prep(vcs, [rest], [], { bmHeld: new Set(['st:gone']) }))[0], ['bm', 'maybe'], '법인이 비어 목록에서 빠진 서버');
});
test('범위 계정의 ‘바꾼 곳’: 범위 밖 장비의 기록은 줄이 없고, 원래 vCenter 를 모르는 기록도 싣지 않는다 · 가린 이름으로 정렬한다', () => {
  fresh(); const b = vm('g1', { vcenterId: 'vc-b' }); const p = prep([vcOf(T3), vcOf(T3, 'vc-b')], [b], [bm('st:1', { name: 'z' }), bm('st:2', { name: 'a' })]);
  run((d) => O.placeVms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ key: keyOf(b).key, name: b.name, vc: 'vc-b', home: '' }] }, who)); run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g2', items: ['st:1', 'st:2', 'st:x'].map((key) => ({ key, name: key })) }, who));
  assert.equal(ch(p).length, 4); const mine = { allowed: new Set([VC]) }; assert.deepEqual(ch(p, mine, mine).map((c) => c[1]), ['a', 'z']);
  assert.deepEqual(ch(p, mine, { ...mine, mask: (c) => ({ ...c, name: c.name === 'a' ? 'q' : 'b' }) }).map((c) => c[1]), ['b', 'q'], '원래 이름(a · z)의 순서가 드러나지 않는다');
});
test('별칭 키를 두 서버가 같이 쓰면 어느 쪽의 기록도 아니다 · 한 서버만 쓰면 옛 기록을 잇고 다시 넣을 때 옛 줄을 지운다', () => {
  fresh(); run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g1', items: [{ key: 'fl:0123456789abcdef', name: 'b', vc: VC }] }, who)); const rec = St.peekStore().bms['fl:0123456789abcdef']; const dev = (p) => F.deviceOf(p, 'bm', 'fl:0123456789abcdef', rec);
  const one = bm('st:n', { aliasKeys: ['fl:0123456789abcdef'] }); let p = prep([vcOf(T3)], [], [one]); assert.equal(forest(p).placeOf.get('st:n').k, 'f:g1'); assert.equal(dev(p).key, 'st:n'); assert.equal(F.deviceOf(p, 'bm', 'fl:0123456789abcdef'), null, '원래 vCenter 를 모르는 기록은 별칭으로 잇지 않는다');
  p = prep([vcOf(T3)], [], [one, bm('st:m', { aliasKeys: ['fl:0123456789abcdef'] })]); assert.equal(forest(p).placeOf.size, 0); assert.equal(dev(p), null); assert.deepEqual(ch(p).map((c) => c[3]), ['maybe'], '둘 가운데 하나의 것이다 — ‘지금은 없는 장비’ 라고 하지 않는다');
  p = prep([vcOf(T3)], [], [one, bm('st:m', { corp: '', aliasKeys: ['fl:0123456789abcdef'] })]); assert.equal(forest(p).placeOf.size, 0, 'vCenter 를 모르는 서버도 그것일 수 있다');
  run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ key: 'st:n', olds: oldsOf(prep([vcOf(T3)], [], [one]), 'bm', 'st:n'), name: 'b', vc: VC }] }, { by: 'kim', at: 9 })); assert.deepEqual(Object.keys(St.peekStore().bms), ['st:n']);
  // 두 줄이 남은 옛 파일 — 나중 것이 이긴다
  run((d) => { d.bms['fl:0123456789abcdef'] = { vc: VC, folder: 'f:g4', name: 'b', from: VC, at: 99, by: 'x' }; return {}; }); p = prep([vcOf(T3)], [], [one]); assert.equal(forest(p).placeOf.get('st:n').k, 'f:g4'); assert.equal(ch(p).length, 1, '같은 서버가 두 줄로 나오지 않는다');
});
test('되돌리기: 그 사이 안에 다른 것이 들어 있거나 돌아갈 폴더가 없어졌으면 거절한다(말없이 맨 위로 떨어뜨리지 않는다)', () => {
  fresh(); const add = run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: 'f:g2', name: 'N' }, who)); const k = add.result.k;
  run((d) => O.placeBms(d, treeNow(), { vc: VC, to: k, items: [{ key: 'st:t1', name: 'b' }] }, who)); let u = St.undo(add.undo); assert.equal(u.status, 409); assert.equal(u.code, 'undo-changed'); assert.equal(St.peekStore().bms['st:t1'].folder, k);
  const mv = run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g1', items: [{ key: 'st:t1', name: 'b' }] }, who)); run((d) => O.removeFolder(d, treeNow(), { vc: VC, k }, who)); u = St.undo(mv.undo); assert.equal(u.status, 409, '돌아갈 폴더(N)가 없어졌다'); assert.equal(St.peekStore().bms['st:t1'].folder, 'f:g1');
});
test('되돌린 트리의 겹침 — 같은 이름(포탈 폴더는 어느 데이터센터와도) · 고리 · 32단계 · 원래 있던 겹침은 막지 않는다', () => {
  fresh(); const t0 = () => treeNow(); run((d) => O.renameFolder(d, t0(), { vc: VC, k: 'f:g2', name: 'X' }, who)); run((d) => O.addFolder(d, t0(), { vc: VC, parent: '', name: 'B.Business' }, who));
  const now = t0(); const back = B.overlayOf(B.baseOf(vcOf(T3)), { ...St.peekStore().vcs[VC], edits: {} }); assert.match(O.clashText(now, back), /‘B\.Business’ 가 둘이 됩니다/); assert.equal(O.clashText(now, now), '');
  const two = [{ ref: 'r', dc: 'DC1' }, { ref: 'r2', dc: 'DC2' }]; const v2 = vcOf([['a', 'Templates'], ['b', 'Templates', 'r2'], ['c', 'App']], VC, two); const ov = (e) => B.overlayOf(B.baseOf(v2), { edits: e, added: {}, seen: {} });
  assert.equal(O.clashText(ov({ 'f:b': { name: 'T2', at: 1, by: '' } }), ov({})), '', '데이터센터가 다른 두 폴더의 같은 이름은 vCenter 의 원래 모양이다'); assert.notEqual(O.clashText(ov({}), ov({ 'f:c': { name: 'Templates', at: 1, by: '' } })), '');
  fresh(); assert.equal(run((d) => O.renameFolder(d, B.overlayOf(B.baseOf(v2)), { vc: VC, k: 'f:b', name: 'T2' }, who)).ok, true); assert.equal(run((d) => O.renameFolder(d, B.overlayOf(B.baseOf(v2), St.peekStore().vcs[VC]), { vc: VC, k: 'f:b', name: 'Templates' }, who)).ok, true, '원래 이름으로 돌아갈 수 있다');
  const chain = [['z1', 'L1']]; for (let i = 2; i <= 33; i += 1) chain.push([`z${i}`, `L${i}`, `z${i - 1}`]); const deep = B.overlayOf(B.baseOf(vcOf(chain))); const flat = B.overlayOf(B.baseOf(vcOf(T3))); assert.match(O.clashText(flat, deep), /32단계/); assert.equal(O.clashText(flat, deep, 33), '', 'vCenter 가 원래 그만큼 깊으면 제자리로는 돌아간다');
});
test('빼 둔 폴더를 없앴다가 되돌리면 다시 빠진 채로 · 위 폴더를 못 찾는 동안 없애도 회복한 뒤 제자리로', () => {
  fresh(); run((d) => O.hideFolder(d, treeNow(), { vc: VC, k: 'f:g3', hidden: true }, who)); run((d) => O.removeFolder(d, treeNow(), { vc: VC, k: 'f:g3' }, who)); assert.deepEqual(ch(prep([vcOf(T3)], [])).map((c) => c[0]), ['removed']);
  run((d) => O.revertFolder(d, treeNow(), { vc: VC, k: 'f:g3', what: 'removed' }, who)); assert.equal(treeNow().nodes.get('f:g3').hidden, true);
  fresh(); const k = run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: 'f:g2', name: 'P' }, who)).result.k; run((d) => O.placeBms(d, treeNow(), { vc: VC, to: k, items: [{ key: 'st:t1', name: 'b' }] }, who));
  const lost = { id: VC }; assert.equal(treeNow(lost).nodes.get(k).parentLost, true); run((d) => O.removeFolder(d, treeNow(lost), { vc: VC, k }, who)); assert.equal(St.peekStore().bms['st:t1'].folder, 'f:g2');
});
test('모두 vCenter 모양으로 — 남기는 장비는 가장 가까운 vCenter 폴더로 옮겨 적고 지운 수에 넣지 않는다', () => {
  fresh(); const k = run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: 'f:g2', name: 'P' }, who)).result.k; run((d) => O.placeBms(d, treeNow(), { vc: VC, to: k, items: [{ key: 'st:t1', name: 'b' }, { key: 'st:t2', name: 'c' }] }, who));
  const r = run((d) => O.resetVc(d, treeNow(), VC, { keep: (kind, key) => key === 'st:t2' }, who)); assert.deepEqual(r.result, { vms: 0, bms: 1 }); assert.deepEqual(Object.entries(St.peekStore().bms).map(([q, v]) => [q, v.folder]), [['st:t2', 'f:g2']]); assert.deepEqual(Object.keys(St.peekStore().vcs[VC].added), []);
});
test('vCenter 를 새로 깔면(고유 번호가 바뀜) 옛 ref 로 적힌 기록을 폴더의 길로 다시 잇는다 — 같은 ref 의 다른 폴더에 붙지 않는다', () => {
  fresh(); const G = (g, spec) => ({ ...vcOf(spec), instanceUuid: g }); const v1 = G('guid-0001', T3); run((d) => O.hideFolder(d, treeNow(v1), { vc: VC, k: 'f:g2', hidden: true }, who)); run((d) => O.placeBms(d, treeNow(v1), { vc: VC, to: 'f:g4', items: [{ key: 'st:t1', name: 'b' }] }, who));
  assert.equal(follow(v1), false, '바뀐 것이 없으면 쓰지 않는다'); assert.equal(follow({ id: VC }), false, '폴더 목록을 못 받은 때는 손대지 않는다');
  const v2 = G('guid-0002', [['g2', 'A.Platform'], ['g4', 'Templates'], ['g9', 'B.Business'], ['g8', '23.Net', 'g2']]); assert.equal(B.baseOf(v2).guid, 'guid-0002'); assert.equal(follow(v2), true);
  const x = forest(prep([v2], [], [bm('st:t1')])).list[0]; assert.deepEqual(x.roll.rows.filter((r) => r.node.hidden).map((r) => r.node.name), ['B.Business']); assert.equal(x.at.get('f:g8').bms.length, 1); assert.equal(follow(v2), false, '한 번만');
});
test('모르는 꼴의 기록이 든 파일은 첫 저장 전에 원본을 옆에 남긴다 · 정상 파일은 남기지 않는다', () => {
  fresh(); const dir = path.dirname(FILE); const baks = () => fs.readdirSync(dir).filter((f) => f.startsWith('svc-tree.json.corrupt.')); const n0 = baks().length;
  fs.writeFileSync(FILE, JSON.stringify({ rev: 3, vcs: {}, vms: {}, bms: {}, later: { a: 1 } })); St._resetForTest(); run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: '', name: 'P' }, who)); assert.equal(St.flushStore(), true); assert.equal(baks().length, n0 + 1); assert.match(fs.readFileSync(path.join(dir, baks().sort().at(-1)), 'utf8'), /later/);
  St._resetForTest(); run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: '', name: 'Q' }, who)); St.flushStore(); assert.equal(baks().length, n0 + 1); for (const f of baks()) fs.rmSync(path.join(dir, f));
});
test('못 읽은 값: vCPU · 메모리 0 과 남은 할당량을 모르는 디스크는 합에 넣지 않고 센다 · 빈 이름의 GPU 행은 아무 서버에도 붙이지 않는다 · 오래된 GPU 값은 버린다', () => {
  fresh(); const s = forest(prep([vcOf(T3)], [vm('g1', { cpuCount: 0, memMB: 0 }), vm('g1', { storageGB: 100, uncommittedGB: null }), vm('g1')])).list[0].roll.root.stat.a; assert.deepEqual([s.vcpu, s.vcpuU, s.memU, s.diskU], [4, 1, 1, 1]);
  const m = [{ key: 'a', name: 'GPU1', corp: VC, mgmtHost: '' }, { key: 'b', name: '', corp: VC, mgmtHost: '' }]; assert.equal(F.physGpuIndex([{ vcenterId: VC, name: 'x', host: '', utilPct: 9 }], m).size, 0);
  const at = (t, x) => F.physGpuIndex([{ vcenterId: VC, name: 'gpu1', host: '', utilPct: 9, at: t }], m, undefined, x).get('a'); assert.equal(at(1_000, { now: 100_000, staleMs: 60_000 }), null); assert.equal(at(90_000, { now: 100_000, staleMs: 60_000 }), 9);
});
test('목록에서 잘린 폴더의 VM 은 남아 있는 가장 가까운 위 폴더에 보인다 · 폴더 이름이 constructor 여도 된다', () => {
  fresh(); const v = vcOf(T3.filter((r) => r[0] !== 'g5')); v.vmFolders.over = 1; const x = forest(prep([v], [vm('g5', { folderPath: '/A.Platform/01.Dir/Jump' })])).list[0]; assert.deepEqual([...x.at.keys()], ['f:g3']);
  assert.doesNotThrow(() => B.overlayOf(B.baseOf(vcOf([['constructor', 'constructor'], ['toString', 'x']])), St.peekStore().vcs[VC]));
});

test('포탈 폴더를 없앨 때 — 지금 vCenter 에서 안 보이는 폴더가 그 아래로 옮겨져 있던 기록도 위 폴더로 고쳐 적는다(다시 보이면 제자리)', () => {
  fresh(); const k = run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: 'f:g2', name: 'P' }, who)).result.k; assert.equal(run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g4', to: k }, who)).ok, true);
  const less = vcOf(T3.filter(([r]) => r !== 'g4')); assert.deepEqual(treeNow(less).gone.map((g) => g.k), ['f:g4']);
  assert.equal(run((d) => O.removeFolder(d, treeNow(less), { vc: VC, k }, who)).ok, true); assert.equal(St.peekStore().vcs[VC].edits['f:g4'].parent, 'f:g2');
  const back = treeNow().nodes.get('f:g4'); assert.deepEqual([back.up, !!back.parentLost], ['f:g2', false]);
});

test('다른 vCenter 에 같은 이름의 호스트가 있어도 배치가 섞이지 않는다 — 별칭 기록은 적을 때의 vCenter 에 있는 서버의 것이다', () => {
  fresh(); const fl = 'fl:0123456789abcdef'; const vcs = [vcOf(T3), vcOf(T3, 'vc-b')]; const a = bm('st:a', { aliasKeys: [fl] }); const b = bm('st:b', { corp: 'vc-b', aliasKeys: [fl] });
  run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g1', items: [{ key: fl, name: 'host', vc: VC }] }, who));
  let p = prep(vcs, [], [a, b]); assert.deepEqual([...forest(p).placeOf].map(([k, v]) => [k, v.k]), [['st:a', 'f:g1']], '둘 다 있어도 가를 수 있다');
  p = prep(vcs, [], [b]); assert.equal(forest(p).placeOf.size, 0, '원래 서버가 목록에서 빠진 동안 다른 호스트가 자리를 가져가지 않는다');
  run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ ...b, vc: 'vc-b' }] }, who)); assert.deepEqual(Object.entries(St.peekStore().bms).map(([k, v]) => [k, v.folder]), [[fl, 'f:g1'], ['st:b', 'f:g2']], '다른 호스트를 넣어도 남의 기록을 지우지 않는다');
  assert.equal(F.originOf(p, 'bm', fl, St.peekStore().bms[fl]), VC); p = prep(vcs, [], [a, b]); assert.deepEqual([VC, 'vc-b', 'vc-z'].map((from) => F.deviceOf(p, 'bm', fl, { from })?.key), ['st:a', 'st:b', undefined]);
});
test('없애기의 이름 겹침은 올라오는 폴더의 데이터센터로 본다 — 없앨 폴더의 데이터센터가 아니다', () => {
  const two = [{ ref: 'r', dc: 'DC1' }, { ref: 'r2', dc: 'DC2' }]; const v = vcOf([['a', 'Top1'], ['b', 'Mail', 'r2'], ['c', 'Mail', 'r'], ['e', 'Top2', 'r2'], ['h', 'Mail', 'e']], VC, two);
  // DC1 의 Top1 안에 DC2 의 폴더 b(Mail)를 넣어 두고, 맨 위에는 DC1 의 Mail(c)과 …
  fresh(); assert.equal(run((d) => O.moveFolder(d, treeNow(v), { vc: VC, k: 'f:b', to: 'f:a' }, who)).ok, true);
  assert.equal(run((d) => O.removeFolder(d, treeNow(v), { vc: VC, k: 'f:a' }, who)).ok, true, 'DC2 의 Mail 은 DC1 의 Mail 과 나란히 있어도 된다(vCenter 의 원래 모양)');
  // DC2 의 Top2 안에 DC1 의 Mail(c)을 넣어 두면, 맨 위로 올라올 때 DC1 에는 포탈 폴더 Mail 이 있다
  fresh(); const w = vcOf([['a', 'Top1'], ['c', 'Mail', 'a'], ['m', 'Mail', 'r'], ['e', 'Top2', 'r2']], VC, two); run((d) => O.renameFolder(d, treeNow(w), { vc: VC, k: 'f:m', name: 'Mail2' }, who)); run((d) => O.moveFolder(d, treeNow(w), { vc: VC, k: 'f:c', to: 'f:e' }, who)); run((d) => O.renameFolder(d, treeNow(w), { vc: VC, k: 'f:m', name: 'Mail' }, who));
  const r = run((d) => O.removeFolder(d, treeNow(w), { vc: VC, k: 'f:e' }, who)); assert.equal(r.status, 409, 'DC1 의 Mail 이 맨 위에 둘이 된다'); assert.equal(!!treeNow(w).nodes.get('f:e').removed, false);
  const same = vcOf([['a', 'Mail'], ['b', 'Mail', 'a']]); fresh(); assert.equal(run((d) => O.removeFolder(d, treeNow(same), { vc: VC, k: 'f:a' }, who)).ok, true, '없앨 폴더와 이름이 같은 하위 폴더는 올라와도 하나다');
});
test('바로 되돌리기는 그 쓰기가 없앤 겹침 때문에 막히지 않는다 — 원래 있던 겹침(clashOf)으로만 풀리고, 그 뒤에 새로 생긴 것은 막는다', () => {
  fresh(); run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: '', name: 'Mail' }, who)); const v = vcOf([...T3, ['g9', 'Mail']]);   // 그 뒤 vCenter 에도 같은 이름의 폴더가 생겼다
  const before = O.clashOf(treeNow(v)); assert.equal(before.groups.size, 2); assert.equal(new Set(before.groups.values()).size, 1);
  const r = St.mutate((d) => O.resetVc(d, treeNow(v), VC), { by: 'kim', keep: () => ({ clash: { [VC]: before } }) }); assert.equal(r.ok, true); const now = treeNow(v);
  const u = St.undoTarget(r.undo); assert.equal(u.clash[VC], before); const key = [...before.groups.keys()].find((k) => k.startsWith('n:')); const back = B.overlayOf(B.baseOf(v), { edits: {}, seen: {}, added: { [key]: { name: 'Mail', parent: '', at: 1, by: '' } } });
  assert.equal(O.clashText(now, back, 0, u.clash[VC]), ''); assert.notEqual(O.clashText(now, back), '', '원래 있던 것을 모르면 새 겹침으로 본다');
  const three = B.overlayOf(B.baseOf(v), { edits: { 'f:g6': { name: 'Mail', at: 1, by: '' } }, seen: {}, added: { [key]: { name: 'Mail', parent: '', at: 1, by: '' } } }); assert.notEqual(O.clashText(now, three, 0, u.clash[VC]), '', '하나가 더 겹치면 막는다');
  // 고리도 같다
  fresh(); run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g1', to: 'f:g2' }, who)); const loop = vcOf([['g1', 'A.Platform'], ['g2', 'B.Business', 'g1']]); const lt = treeNow(loop); assert.equal(O.clashOf(lt).loops.size, 1); const clean = B.overlayOf(B.baseOf(loop)); assert.equal(O.clashText(clean, lt, 0, O.clashOf(lt)), ''); assert.match(O.clashText(clean, lt), /자기 안에/);
});
test('되돌리기 표 — 건드린 vCenter 와 옮겨진 장비는 바뀐 줄에서 뽑는다 · 거절하는 글은 까닭을 가르지 않는다', () => {
  fresh(); const vcb = { vc: VC, to: 'f:g1', items: [{ key: 'st:b', name: 'b', vc: 'vc-b' }, { key: 'st:a', name: 'a', vc: VC }] }; run((d) => O.placeBms(d, treeNow(), vcb, who));
  const r = run((d) => O.resetVc(d, treeNow(), VC)); const u = St.undoTarget(r.undo); assert.deepEqual(u.vcs, [VC]); assert.deepEqual(u.places.map((p) => [p.kind, p.key, p.rec.from, p.back]), [['bm', 'st:b', 'vc-b', VC], ['bm', 'st:a', VC, VC]], '모두 되돌리기도 장비의 원래 vCenter 를 안다');
  St.undo(r.undo); const m = run((d) => O.placeBms(d, treeNow(), { ...vcb, to: 'f:g2' }, who)); assert.deepEqual(St.undoTarget(m.undo).places, [], '같은 vCenter 안에서 폴더만 바뀌면 넣지 않는다');
  const t = B.overlayOf(B.baseOf(vcOf(T3, 'vc-b')), St.peekStore().vcs['vc-b']); const x = run((d) => O.placeBms(d, t, { ...vcb, vc: 'vc-b' }, who)); const ux = St.undoTarget(x.undo); assert.deepEqual([[...ux.vcs].sort(), ux.places.map((p) => p.back)], [[VC, 'vc-b'], [VC, VC]]);
  const add = run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: '', name: 'N' }, who)); run((d) => O.placeBms(d, treeNow(), { vc: VC, to: add.result.k, items: [{ key: 'st:z', name: 'z', vc: VC }] }, who)); const n1 = run((d) => O.renameFolder(d, treeNow(), { vc: VC, k: 'f:g4', name: 'N1' }, who)); run((d) => O.renameFolder(d, treeNow(), { vc: VC, k: 'f:g4', name: 'N2' }, who));
  const e = [St.undo(add.undo), St.undo(n1.undo)]; assert.deepEqual(e.map((y) => y.code), ['undo-changed', 'undo-changed']); assert.equal(e[0].error, e[1].error, '안에 든 것(볼 수 없는 장비일 수 있다)이 까닭인지 글로 알 수 없다');
});
test('다 읽지 못한 목록에서는 ‘없는 폴더’ 라고 단정하지 않는다 — 상한에서 잘린 목록 · 자리를 잃은 포탈 폴더', () => {
  fresh(); run((d) => O.renameFolder(d, treeNow(), { vc: VC, k: 'f:g4', name: 'N' }, who)); const cut = vcOf(T3.filter((r) => r[0] !== 'g4')); assert.deepEqual(ch(prep([cut], [])).map((c) => c[3]), ['sure']);
  cut.vmFolders.over = 3; assert.deepEqual(ch(prep([cut], [])).map((c) => c[3]), ['maybe']);
  fresh(); run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: 'f:g2', name: 'P' }, who)); const p = prep([vcOf(T3.filter((r) => r[0] !== 'g2'))], []); const f = forest(p); assert.deepEqual(F.changesOf(f.byId.get(VC), St.peekStore(), p, f).map((c) => [c.t, c.name, c.to, c.was, c.off]), [['added', 'P', '맨 위', 'B.Business', 'lost']]);
});
test('폴더를 없앨 때 딸려 고쳐지는 옛 기록의 시각은 올리지 않는다 — 같은 폴더의 더 새 기록을 이기지 않게', () => {
  fresh(); const k = run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: 'f:g2', name: 'P' }, who)).result.k; run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g4', to: k }, { by: 'kim', at: 7 }));
  assert.equal(run((d) => O.removeFolder(d, treeNow(vcOf(T3.filter((r) => r[0] !== 'g4'))), { vc: VC, k }, { by: 'lee', at: 50 })).ok, true); const e = St.peekStore().vcs[VC].edits['f:g4']; assert.deepEqual([e.parent, e.at, e.by], ['f:g2', 7, 'kim']);
});
test('이름의 특별한 글자 — 데이터센터 이름의 | · 폴더 이름의 제어 문자(기록이 사라지지 않는다)', () => {
  const b = B.baseOf({ id: VC }, [{ vcDcPath: 'Main|DR', folderPath: '/A/B' }]); assert.deepEqual([...b.nodes.values()].map((n) => [n.name, n.dc]), [['A', 'Main|DR'], ['B', 'Main|DR']]); assert.equal(b.keyOfVm({ vcDcPath: 'Main|DR', folderPath: '/A/B' }), 'p:Main|DR|/A/B');
  const G = (g, spec) => ({ ...vcOf(spec), instanceUuid: g }); const T = (ref, up) => [...T3, [ref, 'Tab\there', up]]; fresh(); const v1 = G('guid-0001', T('gt', 'r')); run((d) => O.renameFolder(d, treeNow(v1), { vc: VC, k: 'f:gt', name: 'N' }, who)); run((d) => O.placeBms(d, treeNow(v1), { vc: VC, to: 'f:gt', items: [{ key: 'st:t', name: 't', vc: VC }] }, who)); follow(v1);
  const v2 = G('guid-0002', T('gu', 'r')); assert.equal(follow(v2), true); const f = forest(prep([v2], [], [bm('st:t')])); assert.equal(f.byId.get(VC).tree.nodes.get('f:gu').name, 'N'); assert.equal(f.placeOf.get('st:t').k, 'f:gu', '같은 길의 새 폴더로 이어진다');
  St.flushStore(); St._resetForTest(); assert.equal(Object.keys(St.peekStore().bms).length, 1, '다시 읽어도 남는다');
});
test('경로로 만든 트리도 길 글자의 합에 상한이 있다 — 넘친 폴더는 세고, 그 안의 VM 은 남은 가장 가까운 위 폴더에 보인다', () => {
  const vms = Array.from({ length: 80 }, (_, i) => ({ vcDcPath: 'DC1', folderPath: `/${Array.from({ length: 60 }, () => `${'나'.repeat(60)}${i}`).join('/')}` })); const b = B.baseOf({ id: VC }, vms);
  const sum = [...b.nodes.values()].reduce((a, n) => a + n.path.length, 0); assert.ok(sum <= 2_000_000 && sum > 1_900_000, `${sum}`); assert.ok(b.over > 0); assert.ok(vms.every((v) => { const k = b.keyOfVm(v); return k === '' || b.nodes.has(k); }));
});
test('vCenter 를 따라간다 ① 이름 · 자리가 바뀐 폴더의 길을 새로 적는다 — 그 폴더가 나중에 없어지면 지금의 위 폴더로', () => {
  fresh(); const G = (spec) => ({ ...vcOf(spec), instanceUuid: 'guid-0001' }); run((d) => O.placeBms(d, treeNow(G(T3)), { vc: VC, to: 'f:g5', items: [{ key: 'st:t1', name: 'b', vc: VC }] }, who));
  // A.Platform → C.New 로 이름이 바뀌고, 옛 이름의 새 폴더가 생겼다
  const v2 = G([['g1', 'C.New'], ['g2', 'B.Business'], ['g3', '01.Dir', 'g1'], ['g5', 'Jump', 'g3'], ['h1', 'A.Platform'], ['h3', '01.Dir', 'h1']]); assert.equal(follow(v2), true); assert.equal(St.peekStore().vcs[VC].seen['f:g5'].path, 'DC1|/C.New/01.Dir/Jump'); assert.equal(follow(v2), false);
  const v3 = G([['g1', 'C.New'], ['g2', 'B.Business'], ['g3', '01.Dir', 'g1'], ['h1', 'A.Platform'], ['h3', '01.Dir', 'h1']]); assert.equal(forest(prep([v3], [], [bm('st:t1')])).placeOf.get('st:t1').k, 'f:g3', '옛 길이면 h3(남의 폴더)로 갔다');
});
test('vCenter 를 따라간다 ② 지워진 폴더와 같은 이름의 새 폴더에 옛 기록을 잇지 않는다 — 같은 vCenter 의 목록이면 ref 가 답이다', () => {
  fresh(); const G = (spec, g = 'guid-0001') => ({ ...vcOf(spec), instanceUuid: g }); run((d) => O.hideFolder(d, treeNow(G(T3)), { vc: VC, k: 'f:g4', hidden: true }, who)); const again = G([...T3.filter((r) => r[0] !== 'g4'), ['g44', '23.Net', 'g1']]); follow(again);
  const t = treeNow(again); assert.equal(t.resolveKey('f:g4'), null); assert.equal(!!t.nodes.get('f:g44').hidden, false, '새 폴더가 말없이 빠지지 않는다'); assert.deepEqual(ch(prep([again], [])).map((c) => c[3]), ['sure']);
  const old = treeNow(vcOf([...T3.filter((r) => r[0] !== 'g4'), ['g44', '23.Net', 'g1']])); assert.equal(old.resolveKey('f:g4'), 'f:g44', '고유 번호를 모르면(옛 엣지) 길로 잇는다');
});
test('vCenter 를 따라간다 ③ 길로 적은 기록(구버전 엣지)을 ref 로 옮긴다 — 같은 폴더의 기록이 둘이면 나중 것 · 안의 것까지', () => {
  fresh(); const old = [vm('', { folderRef: undefined, folderPath: '/A.Platform/23.Net' })]; const pt = () => B.overlayOf(B.baseOf({ id: VC }, old), St.peekStore().vcs[VC]); const pk = 'p:DC1|/A.Platform/23.Net';
  run((d) => O.renameFolder(d, pt(), { vc: VC, k: pk, name: 'Old' }, { by: 'a', at: 3 })); run((d) => O.placeBms(d, pt(), { vc: VC, to: pk, items: [{ key: 'st:t1', name: 'b', vc: VC }] }, who)); const add = run((d) => O.addFolder(d, pt(), { vc: VC, parent: pk, name: 'Kid' }, who)).result.k;
  const v = { ...vcOf(T3), instanceUuid: 'guid-0001' }; run((d) => { const r = d.rec(VC); r.edits['f:g4'] = { name: 'New', at: 9, by: 'b' }; r.seen['f:g4'] = { name: '23.Net', path: 'DC1|/A.Platform/23.Net', g: 'guid-0001' }; return {}; });
  assert.equal(follow(v), true); const r = St.peekStore().vcs[VC]; assert.deepEqual(Object.keys(r.seen), ['f:g4']); assert.deepEqual([r.edits['f:g4'].name, Object.keys(r.edits)], ['New', ['f:g4']]); assert.equal(r.added[add].parent, 'f:g4'); assert.equal(St.peekStore().bms['st:t1'].folder, 'f:g4');
  // 데이터센터 이름이 없던 아주 옛 길 — 후보가 하나일 때만 잇는다
  const b1 = B.baseOf(v); assert.equal(b1.find('|/A.Platform/23.Net'), 'f:g4'); const two = B.baseOf(vcOf([['a', 'X'], ['b', 'X', 'r2']], VC, [{ ref: 'r', dc: 'DC1' }, { ref: 'r2', dc: 'DC2' }])); assert.equal(two.find('|/X'), undefined); assert.equal(two.find('DC2|/X'), 'f:b');
});
test('vCenter 를 따라간다 ④ vCenter 가 포탈과 같아지면 기록을 지운다 — 다시 바뀌면 vCenter 를 따라간다(뺀 것은 그대로)', () => {
  fresh(); const G = (spec) => ({ ...vcOf(spec), instanceUuid: 'guid-0001' }); const v1 = G(T3); run((d) => O.renameFolder(d, treeNow(v1), { vc: VC, k: 'f:g4', name: 'Net' }, who)); run((d) => O.moveFolder(d, treeNow(v1), { vc: VC, k: 'f:g4', to: 'f:g2' }, who)); run((d) => O.hideFolder(d, treeNow(v1), { vc: VC, k: 'f:g4', hidden: true }, who));
  const same = (up) => G([...T3.filter((r) => r[0] !== 'g4'), ['g4', 'Net', up]]); assert.equal(follow(same('g1')), true); assert.deepEqual(Object.keys(St.peekStore().vcs[VC].edits['f:g4']).sort(), ['at', 'by', 'hidden', 'parent']);
  assert.equal(follow(same('g2')), true); assert.deepEqual(Object.keys(St.peekStore().vcs[VC].edits['f:g4']).sort(), ['at', 'by', 'hidden']); assert.equal(treeNow(G([...T3.filter((r) => r[0] !== 'g4'), ['g4', 'Net2', 'g1']])).nodes.get('f:g4').name, 'Net2');
  assert.equal(follow({ ...vcOf(T3), vmFolders: undefined }), false);
});
test('기록 ↔ 장비 — 서버의 vCenter 가 바뀌고 옛 vCenter 에 같은 이름의 서버가 새로 와도 각자의 기록이다 · 별칭은 있는데 주인을 못 고르면 ‘없는 장비’ 라고 하지 않는다', () => {
  const fl = 'fl:0123456789abcdef'; const vcs = [vcOf(T3), vcOf(T3, 'vc-b')]; fresh();
  run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g1', items: [{ key: fl, name: 'host', vc: VC }] }, who));
  // 태그를 못 읽는 서버(fl 키 그대로)가 vc-b 로 배정이 바뀌고, vc-a 에는 같은 이름의 태그 있는 서버가 있다
  let p = prep(vcs, [], [bm(fl, { corp: 'vc-b' }), bm('st:a', { aliasKeys: [fl] })]); assert.equal(F.deviceOf(p, 'bm', fl, { from: VC }).key, 'st:a'); assert.deepEqual([...forest(p).placeOf].map(([k, v]) => [k, v.k]), [['st:a', 'f:g1']]);
  assert.deepEqual(F.recordKeys(p, St.peekStore(), p.bmBy.get(fl)), [], '새 서버를 넣을 때 남의 기록을 지우지 않는다'); assert.deepEqual(F.recordKeys(p, St.peekStore(), p.bmBy.get('st:a')), [fl]);
  p = prep(vcs, [], [bm('st:b', { corp: 'vc-b', aliasKeys: [fl] })]); assert.deepEqual(ch(p).map((c) => c[3]), ['maybe'], '그 사이 vCenter 배정이 바뀐 그 서버일 수 있다');
  p = prep(vcs, [], []); assert.deepEqual(ch(p).map((c) => c[3]), ['sure']); const f = forest(p, { unread: new Set([VC]) }); assert.deepEqual(F.changesOf(f.byId.get(VC), St.peekStore(), p, f).map((c) => c.gone), ['maybe'], '그 vCenter 를 못 읽는 동안에는 단정하지 않는다');
});
test('바꾼 곳 — 폴더를 잃은 장비는 그렇게 적는다 · 뺀 폴더의 수는 안에서 또 뺀 폴더의 것까지', () => {
  fresh(); run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g4', items: [{ key: 'st:t1', name: 'b', vc: VC }] }, who)); const v = vcOf(T3.filter((r) => r[0] !== 'g4')); const p = prep([v], [], [bm('st:t1')]); const f = forest(p);
  assert.deepEqual(F.changesOf(f.byId.get(VC), St.peekStore(), p, f).map((c) => [c.t, c.to, c.off, c.was]), [['bm', 'A.Platform', 'lost', '23.Net']]);
  fresh(); run((d) => O.hideFolder(d, treeNow(), { vc: VC, k: 'f:g3', hidden: true }, who)); run((d) => O.hideFolder(d, treeNow(), { vc: VC, k: 'f:g1', hidden: true }, who)); const q = prep([vcOf(T3)], [vm('g5'), vm('g4')]); const g = forest(q); assert.deepEqual(F.changesOf(g.byId.get(VC), St.peekStore(), q, g).map((c) => [c.name, c.vms]), [['01.Dir', 1], ['A.Platform', 2]]); assert.equal(g.byId.get(VC).roll.root.hiddenVm, 2);
});
test('합계는 장비의 원래 vCenter 로 가른다 — 읽은 vCenter 의 VM 은 못 읽는 vCenter 의 폴더에 있어도 세고, 못 읽은 VM 은 어디에 있어도 세지 않는다', () => {
  fresh(); const a = vm('g5'); const z = vm('g5', { vcenterId: 'vc-b' }); const p = prep([vcOf(T3), vcOf(T3, 'vc-b')], [a, vm('g4'), z, vm('g4', { vcenterId: 'vc-b' })]);
  run((d) => O.placeVms(d, treeNow(vcOf(T3, 'vc-b'), 'vc-b'), { vc: 'vc-b', to: 'f:g2', items: [{ key: keyOf(a).key, name: a.name, vc: VC, home: 'f:g5' }] }, who)); run((d) => O.placeVms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ key: keyOf(z).key, name: z.name, vc: 'vc-b', home: 'f:g5' }] }, who));
  assert.equal(forest(p).total.a.n, 4); const f = forest(p, { unread: new Set(['vc-b']) }); assert.equal(f.total.a.n, 2, 'a 와 vc-a 의 다른 VM'); assert.equal(f.unread, 1);
  assert.equal(F.deviceState(f.byId, p.vmBy.get(keyOf(z).key), f.byId.get(VC)), 'unread'); assert.equal(F.deviceState(f.byId, p.vmBy.get(keyOf(a).key), f.byId.get('vc-b')), 'ok');
  run((d) => O.hideFolder(d, treeNow(vcOf(T3, 'vc-b'), 'vc-b'), { vc: 'vc-b', k: 'f:g2', hidden: true }, who)); assert.equal(forest(p).total.a.n, 3, '뺀 폴더로 옮겨 둔 것은 세지 않는다');
  // vc-b 의 폴더만 못 받았다(값은 읽었다) — 그 VM 이 vc-a 의 폴더에 있으면 자리를 아니까 센다. vc-b 안에 있는 것은 세지 않는다
  const bare = (v) => ({ ...v, folderRef: undefined, vcDcPath: undefined }); const p3 = prep([vcOf(T3), { id: 'vc-b', name: 'vc-b' }], [vm('g4'), bare(z), bare(vm('g4', { vcenterId: 'vc-b' }))]); const g = forest(p3); assert.equal(g.byId.get('vc-b').state, 'nofold'); assert.equal(g.total.a.n, 2); assert.equal(F.deviceState(g.byId, p3.vmBy.get(keyOf(z).key), g.byId.get(VC)), 'ok');
});
test('겹침 판정은 수가 아니라 폴더끼리 본다 — 겹친 짝이 바뀌면 새 겹침이다', () => {
  const v = vcOf([['a', 'Mail'], ['b', 'App'], ['c', 'Web']]); const ov = (added, e = {}) => B.overlayOf(B.baseOf(v), { edits: e, seen: {}, added }); const n1 = { 'n:0123456789abcdef': { name: 'Mail', parent: '', at: 1, by: '' } }; const n2 = { 'n:fedcba9876543210': { name: 'Mail', parent: '', at: 1, by: '' } };
  assert.equal(O.clashText(ov(n1), ov(n1)), ''); assert.notEqual(O.clashText(ov(n1), ov(n2)), '', '수는 같지만 다른 폴더끼리다'); assert.notEqual(O.clashText(ov(n1), ov({ ...n1, ...n2 })), '');
  assert.equal(O.clashText(ov({}), ov(n1), 0, O.clashOf(ov(n1))), '', '되돌리려는 쓰기 전에 있던 짝'); assert.notEqual(O.clashText(ov({}), ov(n1), 0, O.clashOf(ov({}, { 'f:b': { name: 'Mail', at: 1, by: '' } }))), '');
});
test('폴더 이름 — 보이지 않는 글자 · 갈라진 자모 · 길이 · vCenter 의 원래 이름은 규칙에 맞지 않아도 그대로 둔다', () => {
  for (const v of ['\u200b', ' \u2060\u3164 ', '\ufeff', '', '  ']) assert.equal(St.cleanFolderName(v).error, '폴더 이름을 적어 주세요.', JSON.stringify(v));
  assert.equal(St.cleanFolderName('한글'.normalize('NFD')).value, '한글'); assert.match(St.cleanFolderName('가'.repeat(81)).error, /80자까지/); assert.equal(St.cleanFolderName('가'.repeat(80)).value.length, 80);
  fresh(); const v = vcOf([['g1', 'a%2fb'], ['g2', '한글'.normalize('NFD')], ['g3', 'X']]); const name = (k) => treeNow(v).nodes.get(k).name;
  assert.equal(run((d) => O.renameFolder(d, treeNow(v), { vc: VC, k: 'f:g1', name: 'a/b' }, who)).changed, 0); run((d) => O.renameFolder(d, treeNow(v), { vc: VC, k: 'f:g1', name: 'ab' }, who)); assert.equal(name('f:g1'), 'ab'); assert.equal(run((d) => O.renameFolder(d, treeNow(v), { vc: VC, k: 'f:g1', name: 'a/b' }, who)).ok, true); assert.equal(name('f:g1'), 'a/b'); assert.deepEqual(St.peekStore().vcs[VC]?.edits || {}, {});
  assert.match(run((d) => O.renameFolder(d, treeNow(v), { vc: VC, k: 'f:g3', name: 'a/b' }, who)).error, /‘\/’/); assert.equal(run((d) => O.renameFolder(d, treeNow(v), { vc: VC, k: 'f:g3', name: '한글' }, who)).status, 409, '눈에 같은 이름이 둘 생기지 않는다');
});
test('고리로 끊긴 폴더를 없앨 때 안의 폴더가 자기 자신을 가리키지 않는다 · 저장 파일의 모르는 칸도 버린 것으로 센다', () => {
  fresh(); const k = run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: 'f:g2', name: 'P' }, who)).result.k; run((d) => O.moveFolder(d, treeNow(), { vc: VC, k: 'f:g4', to: k }, who)); const loop = vcOf([['g1', 'A.Platform'], ['g2', 'B.Business', 'g4'], ['g4', '23.Net', 'g1']]);
  run((d) => O.removeFolder(d, treeNow(loop), { vc: VC, k }, who)); for (const [q, e] of Object.entries(St.peekStore().vcs[VC].edits)) assert.notEqual(e.parent, q);
  const n = (raw) => { const st = { dropped: 0 }; St.normalizeStore(raw, st); return st.dropped; }; const ok = { rev: 1, vcs: { [VC]: { edits: { 'f:g1': { name: 'X', at: 1, by: 'a' } }, added: {}, seen: { 'f:g1': { name: 'A', path: 'DC1|/A' } } } }, vms: {}, bms: { 'st:a': { vc: VC, folder: 'f:g1', name: 'b', from: VC, at: 1, by: 'a' } } };
  assert.equal(n(ok), 0); const c = () => JSON.parse(JSON.stringify(ok)); let x = c(); x.vcs[VC].edits['f:g1'].color = 'red'; assert.equal(n(x), 1); x = c(); x.vcs[VC].groups = {}; assert.equal(n(x), 1); x = c(); x.bms['st:a'].note = 'n'; assert.equal(n(x), 1); St.flushStore();
  assert.equal(n(JSON.parse(fs.readFileSync(path.join(process.env.CONFIG_DIR, 'svc-tree.json'), 'utf8'))), 0, '우리가 쓴 파일은 버릴 것이 없다');
});
test('vCenter 를 새로 깔면 그 전의 되돌리기도, 열려 있던 화면의 쓰기도 받지 않는다 — 같은 번호가 다른 폴더다 · 그때 기록이 하나도 없어도', () => {
  const G = (g, spec) => ({ ...vcOf(spec), instanceUuid: g }); const v1 = G('guid-0001', T3); const v2 = G('guid-0002', [['g4', 'Templates'], ['g7', 'A.Platform'], ['g8', '23.Net', 'g7']]);
  const put = (key) => run((d) => O.placeBms(d, treeNow(v1), { vc: VC, to: 'f:g4', items: [{ key, name: key, vc: VC }] }, who)); const cut = () => run((d) => { d.rec(VC); return O.dropPlaces(d.bms, ['st:t1']); });
  fresh(); follow(v1); put('st:t1'); put('st:t2'); let u = cut(); assert.equal(follow(v2), true); assert.equal(St.peekStore().bms['st:t2'].folder, 'f:g8'); assert.equal(St.undo(u.undo).code, 'undo-changed'); assert.deepEqual(Object.keys(St.peekStore().bms), ['st:t2']);
  fresh(); follow(v1); put('st:t1'); u = cut(); assert.deepEqual(St.peekStore().vcs, {}); assert.equal(follow(v2), false); assert.equal(St.undo(u.undo).code, 'undo-changed', '기록이 비어 있던 vCenter');
  fresh(); follow(v1); const seen = St.viewToken(); const r0 = St.storeRev(); assert.equal(St.changedSince(seen, VC), false); follow(v1); assert.equal(St.viewToken(), seen, '같은 vCenter 면 그대로'); follow(v2); assert.equal(St.changedSince(seen, VC), true, '고친 적이 없는 vCenter 의 화면도 옛것이 된다'); assert.notEqual(St.storeRev(), r0, '옛 번호를 담은 응답 캐시가 남지 않는다'); assert.equal(St.changedSince(seen, 'vc-b'), false);
  fresh(); follow(v1); put('st:t1'); u = cut(); follow({ ...v1, instanceUuid: undefined }); follow(v1); assert.equal(St.undo(u.undo).ok, true, '고유 번호를 한 번 못 받은 것은 새로 깐 것이 아니다');
});
test('고유 번호를 못 받은 수집으로는 따라가지 않는다 — 같은 vCenter 인지 모르는 채로 길이나 번호를 고쳐 적으면 새로 깔린 것을 알아보지 못한다', () => {
  const G = (g, spec) => ({ ...vcOf(spec), instanceUuid: g }); fresh(); follow(G('guid-0001', T3)); run((d) => O.placeBms(d, treeNow(G('guid-0001', T3)), { vc: VC, to: 'f:g4', items: [{ key: 'st:t1', name: 't', vc: VC }] }, who)); follow(G('guid-0001', T3));
  const ren = T3.map((r) => (r[0] === 'g4' ? ['g4', '23.Network', 'g1'] : r)); const s4 = () => { const s = St.peekStore().vcs[VC].seen['f:g4']; return [s.name, s.g]; }; assert.equal(follow(G(undefined, ren)), false); assert.deepEqual(s4(), ['23.Net', 'guid-0001']); follow(G('guid-0001', ren)); assert.deepEqual(s4(), ['23.Network', 'guid-0001'], '번호가 돌아오면 따라간다');
  follow(G('guid-0002', [['g4', 'Templates'], ['g7', 'A.Platform'], ['g8', '23.Network', 'g7']])); assert.equal(St.peekStore().bms['st:t1'].folder, 'f:g8');
  // 새로 깐 뒤의 첫 수집에 번호가 빠져도 남의 폴더에 굳지 않는다
  fresh(); follow(G('guid-0001', T3)); run((d) => O.placeBms(d, treeNow(G('guid-0001', T3)), { vc: VC, to: 'f:g4', items: [{ key: 'st:t1', name: 't', vc: VC }] }, who)); const v2 = [['g4', 'Templates'], ['g7', 'A.Platform'], ['g8', '23.Net', 'g7']]; follow(G(undefined, v2)); follow(G('guid-0002', v2)); assert.equal(St.peekStore().bms['st:t1'].folder, 'f:g8');
  // 번호가 빠진 동안에 적은 기록에도 마지막으로 받은 번호를 단다 — 없이 적으면 새로 깐 뒤 옛 ref 를 그대로 믿는다
  fresh(); follow(G('guid-0001', T3)); follow(G(undefined, T3)); assert.equal(St.lastGuidOf(VC), 'guid-0001'); assert.equal(St.lastGuidOf('vc-none'), '');
  { const v = G('guid-0009', T3); follow(v); run((d) => O.hideFolder(d, treeNow(v), { vc: VC, k: 'f:g2', hidden: true }, who)); St.flushStore(); St._resetForTest(); assert.equal(St.lastGuidOf(VC), '', '아직 읽지 않았다'); St.peekStore(); assert.equal(St.lastGuidOf(VC), 'guid-0009', '다시 시작한 뒤에는 기록에 달린 번호'); fresh(); follow(G('guid-0001', T3)); follow(G(undefined, T3)); } const bare = B.baseOf(G(undefined, T3)); bare.lastGuid = St.lastGuidOf(VC);
  run((d) => O.hideFolder(d, B.overlayOf(bare, null), { vc: VC, k: 'f:g4', hidden: true }, who)); assert.equal(St.peekStore().vcs[VC].seen['f:g4'].g, 'guid-0001'); follow(G('guid-0002', [['g4', 'Templates'], ['g7', 'A.Platform'], ['g8', '23.Net', 'g7']])); assert.deepEqual(Object.keys(St.peekStore().vcs[VC].edits), ['f:g8']);
});
test('따라가기는 저장되는 꼴로 견준다 — 이름에 앞뒤 빈칸이 있거나 긴 폴더가 있어도 수집마다 다시 쓰지 않는다', () => {
  for (const name of ['  앞뒤 빈칸  ', '긴'.repeat(170)]) { const v = vcOf(T3.map((r) => (r[0] === 'g4' ? ['g4', name, 'g1'] : r))); fresh(); run((d) => O.hideFolder(d, treeNow(v), { vc: VC, k: 'f:g4', hidden: true }, who)); follow(v); const r = St.storeRev(); for (let i = 0; i < 3; i += 1) assert.equal(follow(v), false); assert.equal(St.storeRev(), r); }
});
test('포탈 폴더를 없앨 때 고리로 끊긴 폴더에 물려준 위 폴더의 길도 적는다 — 새로 깐 뒤에도 그 자리를 찾는다', () => {
  // 백업(g4)을 포탈 폴더 아래로 옮겼고, 그 포탈 폴더의 위(g3)를 없애 운영(g5) 밑에 있는데, vCenter 에서 운영이 백업 안으로 들어가 고리가 됐다
  const L = (up) => vcOf([['g5', '운영', up], ['g3', '중간', 'g5'], ['g4', '백업'], ['g7', '시험']]); const v0 = L(); fresh(); const p = run((d) => O.addFolder(d, treeNow(v0), { vc: VC, parent: 'f:g3', name: '포탈' }, who)).result.k;
  run((d) => O.removeFolder(d, treeNow(v0), { vc: VC, k: 'f:g3' }, who)); run((d) => O.moveFolder(d, treeNow(v0), { vc: VC, k: 'f:g4', to: p }, who)); const loop = treeNow(L('g4')); assert.notEqual(loop.nodes.get('f:g4').parent, p, '고리로 끊긴 자리');
  run((d) => O.removeFolder(d, loop, { vc: VC, k: p }, who)); const rec = St.peekStore().vcs[VC]; assert.equal(rec.edits['f:g4'].parent, 'f:g5'); assert.equal(rec.seen['f:g5'].name, '운영', '물려준 위 폴더의 길');
});
test('수집마다 폴더를 따라간다 — 화면을 연 사람이 없어도 · 기록이 없는 vCenter 는 읽지 않는다 · 실패가 수집을 막지 않는다', async () => {
  const W = await import('../src/svctree/follow.js'); fresh(); W._resetFollowForTest(); const snap = (spec, x = {}) => ({ vcenters: [{ ...vcOf(spec), ...x }], vms: [] });
  await W.followSnapshot(snap(T3)); assert.deepEqual(St.peekStore().vcs, {}); run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g5', items: [{ key: 'st:t1', name: 't', vc: VC }] }, who));
  const T4 = T3.map((r) => (r[0] === 'g3' ? ['g3', '01.Directory', 'g1'] : r)); await W.followSnapshot(snap(T4)); assert.equal(St.peekStore().vcs[VC].seen['f:g5'].path, 'DC1|/A.Platform/01.Directory/Jump');
  // 그 뒤 vCenter 에서 Jump 가 없어지면 장비는 맨 위가 아니라 가장 가까운 위 폴더에 있다
  const cut = vcOf(T4.filter((r) => r[0] !== 'g5')); const x = forest(prep([cut], [], [{ key: 'st:t1', corp: VC, name: 't' }])).list[0]; assert.equal(row(x, 'f:g3').ownBm, 1);
  const rev = St.storeRev(); await W.followSnapshot(snap(T4)); assert.equal(St.storeRev(), rev, '바뀐 것이 없으면 쓰지 않는다');
  const warn = console.warn; const said = []; console.warn = (m) => said.push(String(m)); try { await W.followSnapshot({ vcenters: [{ id: VC, get vmFolders() { throw new Error('깨짐'); } }] }); await W.followSnapshot(null); } finally { console.warn = warn; } assert.equal(said.length, 1); assert.match(said[0], /깨짐/);
  await Promise.all([W.followSnapshot(snap(T3)), W.followSnapshot(snap(T3)), W.followSnapshot(snap(T4))]); assert.equal(St.peekStore().vcs[VC].seen['f:g5'].path, 'DC1|/A.Platform/01.Directory/Jump', '겹쳐 부르면 마지막 것까지 돈다');
});
test('주 저장소가 스냅샷을 게시할 때마다 따라가기를 부른다(데모 · 실제 두 곳)', () => {
  const src = fs.readFileSync(new URL('../src/store.js', import.meta.url), 'utf8'); assert.equal(src.match(/followSnapshot\(this\.snapshot\);/g).length, 2); assert.equal(src.match(/this\.syncLedger\(\);\n\s+followSnapshot\(this\.snapshot\);/g).length, 2);
});
test('폴더를 모르는 vCenter — VM 이 모두 맨 위인 것은 아는 것이고, 걸린 기록이 하나라도 있으면 모른다고 말한다', () => {
  const top = vm('', { folderRef: undefined, vcDcPath: 'DC1', folder: 'vm' }); const lost = vm('', { folderRef: undefined, vcDcPath: undefined, folder: undefined }); const old = { id: VC, name: VC };
  assert.equal(B.baseOf(old, [top]).mode, 'path'); assert.equal(B.baseOf(old, [lost]).mode, 'none'); assert.equal(B.baseOf(old, []).mode, 'none');
  const st = (vms, ps = [old]) => forest(prep(ps, vms, [{ key: 'st:t1', corp: VC, name: 'b' }])).byId.get(VC).state; fresh(); run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g5', items: [{ key: 'st:t1', name: 'b' }] }, who)); assert.equal(st([top]), 'ok'); assert.equal(st([lost]), 'nofold');
  fresh(); assert.equal(st([lost]), 'ok', '고친 것이 없으면 맨 위에 있는 것으로 보인다'); const z = vm('g5', { vcenterId: 'vc-b' }); run((d) => O.placeVms(d, treeNow(), { vc: VC, to: '', items: [{ key: keyOf(z).key, name: z.name, vc: 'vc-b', home: 'f:g5' }] }, who)); assert.deepEqual(St.peekStore().vcs, {}); assert.equal(st([lost, z], [old, vcOf(T3, 'vc-b')]), 'nofold', '맨 위로 옮겨 온 다른 vCenter 의 VM — 길(seen)이 없는 기록');
  fresh(); run((d) => O.addFolder(d, treeNow(), { vc: VC, parent: '', name: 'P' }, who)); assert.equal(st([lost]), 'nofold', '포탈이 만든 폴더');
  fresh(); const a = vm('g5'); run((d) => O.placeVms(d, treeNow(vcOf(T3, 'vc-b'), 'vc-b'), { vc: 'vc-b', to: 'f:g2', items: [{ key: keyOf(a).key, name: a.name, vc: VC, home: 'f:g5' }] }, who)); assert.equal(st([lost], [old, vcOf(T3, 'vc-b')]), 'nofold', '다른 vCenter 로 보낸 VM');
});
test('합계에 들어간 몫(sum) — 읽지 못한 vCenter 의 장비가 여기 폴더에 있거나 그 반대일 때도 더하면 늘 전체다', () => {
  fresh(); const a = [vm('g5'), vm('g4')]; const b = [vm('g5', { vcenterId: 'vc-b' }), vm('g2', { vcenterId: 'vc-b' }), vm('g2', { vcenterId: 'vc-b', powerState: 'POWERED_OFF' })];
  run((d) => O.placeVms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ key: keyOf(b[0]).key, name: 'x', vc: 'vc-b', home: 'f:g5' }] }, who)); run((d) => O.placeVms(d, treeNow(vcOf(T3, 'vc-b'), 'vc-b'), { vc: 'vc-b', to: 'f:g1', items: [{ key: keyOf(a[0]).key, name: 'y', vc: VC, home: 'f:g5' }] }, who));
  run((d) => O.placeBms(d, treeNow(), { vc: VC, to: 'f:g2', items: [{ key: 'st:p1', name: 'p1', vc: VC }, { key: 'st:p2', name: 'p2', vc: 'vc-b' }] }, who));
  const p = prep([vcOf(T3), vcOf(T3, 'vc-b')], [...a, ...b], [{ key: 'st:p1', corp: VC, name: 'p1' }, { key: 'st:p2', corp: 'vc-b', name: 'p2' }]); const f = forest(p, { unread: new Set(['vc-b']) }); assert.deepEqual([f.byId.get(VC).roll.root.stat.b, f.byId.get(VC).sum.b, f.total.b], [2, 1, 1]); const [x, y] = ['vc-a', 'vc-b'].map((id) => f.byId.get(id)); assert.equal(y.state, 'unread'); assert.deepEqual([x.roll.root.stat.a.n, y.roll.root.stat.a.n], [2, 3]); assert.deepEqual([x.sum.a.n, y.sum.a.n, f.total.a.n], [1, 1, 2]);
  const ok = forest(p); for (const z of ok.list) assert.equal(z.sum.a.n, z.roll.root.stat.a.n); assert.equal(ok.total.a.n, 5);
});
test('서로의 안에 든 포탈 폴더 둘(저장 파일이 그렇게 된 때) — 하나를 없애도 남은 하나가 사라지지 않는다', () => {
  const [a, b] = ['n:00000000000000aa', 'n:00000000000000bb'];
  for (const k of [a, b]) { fresh(); run((d) => { const r = d.rec(VC); r.added[a] = { name: 'A1', parent: b, at: 1, by: '' }; r.added[b] = { name: 'B1', parent: a, at: 1, by: '' }; return {}; }); const other = k === a ? b : a; const s = run((d) => O.removeFolder(d, treeNow(), { vc: VC, k }, who)); assert.equal(s.ok, true); assert.deepEqual(Object.entries(St.peekStore().vcs[VC]?.added || {}).map(([q, e]) => [q, e.parent]), [[other, '']]); }
});

// ── 법인 묶음(corps.js) ──
const C = await import('../src/svctree/corps.js');
const { sameCorp } = await import('../src/datacenter/store.js');
const same = sameCorp; const shape = (r) => r.groups.map((g) => [g.id, g.label, g.xs.map((x) => x.id)]);
test('법인 묶음: 법인 표시 순서 · 목록에 없는 id 가 배정에 남아 있으면 미지정 · 한 vCenter 는 한 묶음에만', () => {
  const list = ['a', 'b', 'c', 'd'].map((id) => ({ id })); const choices = [{ id: 'kr', name: 'KR' }, { id: 'pl', name: '폴란드 법인' }, { id: 'us', name: 'US' }];
  let r = C.corpGroups(list, { assign: { a: 'us', b: 'KR', c: 'gone' }, choices, same }); assert.deepEqual(shape(r), [['kr', 'KR 법인', ['b']], ['us', 'US 법인', ['a']], [C.NO_CORP, '법인 미지정', ['c', 'd']]], '대소문자가 달라도 같은 법인(sameCorp)'); assert.deepEqual([r.empty, r.defined, r.unread], [1, true, false]);
  r = C.corpGroups(list, { assign: { a: 'us', b: 'us', c: 'us', d: 'us' }, choices: [{ id: 'us', name: 'US' }, { id: 'US', name: 'US 둘' }, null, { id: '' }], same }); assert.deepEqual(shape(r), [['us', 'US 법인', ['a', 'b', 'c', 'd']]], '대소문자만 다른 두 법인이 있어도 두 번 세지 않는다'); assert.equal(r.empty, 1);
  r = C.corpGroups(list, { assign: {}, choices: [], same }); assert.deepEqual([shape(r).length, r.defined, r.groups[0].none], [1, false, true]); r = C.corpGroups(list, { assign: { a: 'us' }, choices, unread: true, same }); assert.deepEqual([r.unread, r.defined, r.groups], [true, true, []], '못 읽음은 법인이 없는 포탈이 아니다');
  assert.deepEqual(C.corpGroups([], { choices, same }).groups, []);
});
test('법인 소계는 전체 합계의 몫 — 다른 vCenter 의 폴더로 옮긴 VM · 못 읽는 vCenter · 두 vCenter 에 걸친 호스트', () => {
  fresh(); const a = [vm('g4'), vm('g4')]; const b = [vm('g4', { vcenterId: 'vc-b' }), vm('g4', { vcenterId: 'vc-b' }), vm('g4', { vcenterId: 'vc-b' })]; const c = [vm('g4', { vcenterId: 'vc-c' })]; const p = prep([vcOf(T3), vcOf(T3, 'vc-b'), vcOf(T3, 'vc-c')], [...a, ...b, ...c]);
  run((d) => { d.rec(VC); d.vms[keyOf(b[0]).key] = { vc: VC, folder: 'f:g2', name: 'x', from: 'vc-b', at: 1, by: '' }; return {}; });
  const o = { assign: { [VC]: 'k1', 'vc-b': 'k1', 'vc-c': 'k2' }, choices: [{ id: 'k1', name: '가' }, { id: 'k2', name: '나' }], same };
  for (const unread of [new Set(), new Set(['vc-b']), new Set([VC]), new Set([VC, 'vc-b', 'vc-c'])]) {
    const f = forest(p, { unread }); const g = C.corpGroups(f.list, o); const v = C.corpsView(g, { full: true }); for (let i = 0; i < 9; i += 1) assert.equal(v.list.reduce((s, x) => s + x.s.v[i], 0), f.total.a[['n', 'vcpu', 'vcpuU', 'mem', 'memU', 'disk', 'diskU', 'used', 'usedU'][i]], `${[...unread]} 칸 ${i}`);
    for (const [i, y] of g.groups.entries()) { const d = C.devicesOfCorp(f.byId, y); assert.equal(d.length, v.list[i].s.v[0] + v.list[i].s.b, '장비 목록의 수 = 소계'); assert.equal(d.every((z) => y.xs.includes(z.x)), true); }
  }
  const f = forest(p); const g = C.corpGroups(f.list, o).groups[0]; const one = f.byId.get(VC).sum.a.n; C.corpsView({ unread: false, empty: 0, groups: [g] }); C.corpsView({ unread: false, empty: 0, groups: [g] }); assert.equal(f.byId.get(VC).sum.a.n, one, '더하면서 원본을 바꾸지 않는다(숲은 여러 요청이 함께 쓴다)');
  assert.equal('empty' in C.corpsView({ unread: false, empty: 3, groups: [] }), false); assert.equal(C.corpsView({ unread: false, empty: 3, groups: [] }, { full: true }).empty, 3);
});
test('법인 이름 — 뒤에 ‘법인’ 을 붙이되 겹치지 않게 · 파일 이름에 넣을 글', () => {
  assert.deepEqual(['KR', '폴란드 법인', '서울법인', ' US ', 'x법인 '].map(C.corpLabel), ['KR 법인', '폴란드 법인', '서울법인', 'US 법인', 'x법인']);
  assert.equal(C.fileWord('US-East 법인'), 'US-East법인'); assert.equal(C.fileWord('a/b\\c:d*e?f"g<h>i|j\r\nk\u0000l\u202Em\ud800n'), 'abcdefghijklmn'); assert.equal(C.fileWord('가'.repeat(500)).length, 60); assert.equal(C.fileWord(null), ''); assert.doesNotThrow(() => encodeURIComponent(C.fileWord('😀'.repeat(200))));
});

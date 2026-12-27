// 랙 실장도 — 2026-12-22 73회차: 온보딩의 신원 판정(bmusage/onboard/rowIdentity.js).
//   R73M-1(7b 부터 — 메인이 수정 중 찾음): 화이트박스 기본 태그(‘To Be Filled By O.E.M.’)를 장비를 가리키는 값으로 써서, 그런 서버가 하나 등록되어 있으면 다른 화이트박스의 행이 그 서버를 자기 것으로
//      덮어썼고(이름 · 주소 · 계정이 바뀐다), 엣지에 하나 배포되어 있으면 다른 화이트박스를 올리지 못했다.
//   R73W-8(시험 공백): 신원 판정의 조각을 하나씩 비틀어도(변이) 알아채지 못하던 자리들 — 6만 입력 비교로 찾은 가장 작은 입력을 그대로 시험으로 둔다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeRowIdentity } from '../src/bmusage/onboard/rowIdentity.js';
import { deviceTagOf } from '../src/bmusage/commonTag.js';
import { pwRig } from './_pwRig.js';

const I = (id, name, vcenterId, host, serviceTag = '', hid = false) => ({ id, name, vcenterId, host, serviceTag, hid });
const O = (id, name, vcenterId, host, port = 22, hid = false) => ({ id, name, vcenterId, host, port, hid });
const mk = (idr = [], osr = [], o = {}) => makeRowIdentity({ idr, osr, idracKeyOf: (h) => h, hostKeyOf: (h) => h, hiddenEntry: (e) => !!e?.hid, ...o });
const ask = (idr, osr, q, o) => { const r = mk(idr, osr, o).of({ name: 'a', vc: 'v1', tag: '', ik: '', oh: '', port: null, ...q }); const id = (e) => e?.id || '';
  return { i: id(r.exIdr), o: id(r.exOs), si: r.sIdr, so: r.sOs, prev: id(r.osPrev), now: id(r.osNow), many: r.many, mate: r.viaMate, hidden: r.hidden, box: r.box.map((x) => `${x.part}:${x.e.id}`), others: r.others.map((x) => `${x.part}:${x.e.id}${x.mate ? ':짝' : ''}`) }; };
const has = (got, want, why) => assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, got[k]])), want, why);
const T0 = 'To Be Filled By O.E.M.';
const G = await pwRig('rackr73id'); after(G.done);

test('R73M-1 장비를 가리키는 태그 — 기본값 · 짧은 자리표시는 근거가 아니다', () => {
  for (const x of [T0, '0000000', 'N/A', 'NA', '-', '.', '0', 'oem', 'none', '', null, ' ', 'x'.repeat(300)]) assert.equal(deviceTagOf(x), '', String(x));
  assert.deepEqual(['ABC1234', ' t1 ', 'KR-9'].map(deviceTagOf), ['abc1234', 't1', 'kr-9']);
});

test('R73M-1 화이트박스 기본 태그는 다른 서버를 가리키지도, 같은 서버를 갈라놓지도 않는다', () => {
  has(ask([I('w1', 'wb1', 'v1', 'h1', T0)], [], { name: 'wb2', tag: T0, ik: 'h2' }), { i: '', box: [], others: [] });
  has(ask([I('w1', 'wb1', 'v1', 'h1', T0)], [], { name: 'wb1', tag: 'REAL123', ik: 'h2' }), { i: 'w1', si: 2 }, '기본값으로 읽힌 서버에 진짜 태그를 적는 행 — 이름만 같은 다른 장비로 보지 않는다');
  has(ask([I('w1', 'wb1', 'v1', 'h1', T0)], [], { name: 'wb9', tag: 'REAL123', ik: 'h1' }), { i: 'w1', si: 1, box: [] });
  has(ask([I('w1', 'wb1', 'v1', 'h1', 'REAL123')], [], { name: 'wb1', tag: T0, ik: 'h2' }), { i: 'w1', si: 2, box: [] }, '기본값을 적은 행이 태그를 아는 서버를 다른 장비로 만들지 않는다'); has(ask([I('w1', 'wb1', 'v1', 'h1', 'REAL123')], [], { name: 'wb9', tag: T0, ik: 'h1' }), { i: 'w1', si: 1, box: [] });
  const X = { elsewhere: [I('x1', 'wb1', 'v1', 'h7', T0)] }; const q = { name: 'wb9', tag: 'REAL123', oh: 'h1' };   // 엣지에 있는 짝의 태그가 기본값이면 주소로 견준다
  has(ask([], [O('o1', 'wb1', 'v1', 'h1')], { ...q, ik: 'h9' }, X), { o: '', box: ['os:o1'] }); has(ask([], [O('o1', 'wb1', 'v1', 'h1')], { ...q, ik: 'h7' }, X), { o: 'o1', box: [] });
});

test('R73M-1 화이트박스 여러 대 — 차례로 올려도 한 파일로 올려도 앞 서버를 바꾸지 않는다(중앙 · 엣지)', async () => {
  const { acct, up, look, IDR } = G; acct('ci', 'idrac', 'root', 'I1');
  const row = (n, vc, h, where = 'central') => `${n},${vc},https://${h},ci,${T0},,,,${where}`; const list = () => IDR.loadRegistry().map((e) => [e.name, e.host.slice(8), e.serviceTag]).sort();
  await up(row('wa', 'vcC', '10.8.8.1')); const { ap } = await up(row('wb', 'vcC', '10.8.8.2')); assert.equal(ap.ok, true); assert.deepEqual(list(), [['wa', '10.8.8.1', T0], ['wb', '10.8.8.2', T0]]);
  await up([row('wc', 'vcD', '10.8.8.3'), row('wd', 'vcD', '10.8.8.4')]); assert.deepEqual(list().map((x) => x[0]), ['wa', 'wb', 'wc', 'wd']); assert.equal(new Set(IDR.loadRegistry().map((e) => e.id)).size, 4); assert.equal(IDR.loadRegistry().some((e) => String(e.id).includes('Filled')), false, '등록 id 는 이름');
  await up(row('we', 'vcE', '10.8.8.5', 'edge')); const r = (await look(row('wf', 'vcE', '10.8.8.6', 'edge'))).rows[0]; assert.equal(r.action, 'new', JSON.stringify([r.code, r.reason]));
  const back = (await look(row('wa', 'vcC', '10.8.8.1'))).rows[0]; assert.equal(back.action, 'unchanged', '다시 올려도 같은 서버');
});

test('R73M-1 엣지 — 진짜 태그로 배포한 서버의 이름을 바꾸며 태그 칸에 기본값을 적어도 같은 서버로 잇는다(id · 사용량 이력) · 화이트박스끼리는 태그로 잇지 않는다', async () => {
  const D = await (await import('../src/bmusage/onboard/onboardRun.js')).defaultOnboardDeps(); G.acct('ce', 'idrac', 'root', 'I1'); const EA = await import('../src/bmusage/onboard/edgeApply.js'); const ED = await import('../src/bmusage/onboard/edgeDeploy.js');
  G.acct('ceos', 'os', 'root', 'O1'); const e = (name, i, serviceTag, o = 0) => ({ name, corp: 'vcE', serviceTag, idracHost: i ? `https://10.8.9.${i}` : '', idracCred: i ? 'ce' : '', osHost: o ? `10.8.10.${o}` : '', osPort: o ? 22 : null, osCred: o ? 'ceos' : '', osKey: o ? 'password' : '', mounts: o ? ['/'] : [], enabled: true, bindOk: true });
  const put = async (rows) => { const r = await EA.applyEdgeDeployment(rows, { sig: ED.sigOf(rows), D, corps: [{ id: 'vcE', name: 'KR-EDGE' }], myCorps: ['vcE'], pending: [], now: Date.now() }); assert.deepEqual([r.ok, r.rejected], [true, 0], JSON.stringify(r)); return Object.fromEntries(G.IDR.loadRegistry().filter((x) => x.vcenterId === 'vcE').map((x) => [x.name, x.id])); };
  const a = await put([e('ea', 1, 'REALEA1')]); const b = await put([e('eb', 1, T0)]); assert.deepEqual(b, { eb: a.ea }, '주소가 같고 이름만 바뀐 서버');
  const c = await put([e('eb', 1, T0), e('ec', 2, T0)]); const d = await put([e('eb', 3, T0), e('ec', 1, T0)]); assert.deepEqual(d, c, '주소를 이어받은 화이트박스가 앞 서버의 항목을 가져가지 않는다');
  const g = await put([e('eb', 3, T0), e('eg', 0, T0, 7)]); const h = await put([e('eg', 3, T0, 7)]); assert.deepEqual([Object.keys(h), h.eg === g.eb], [['eg'], false], '이미 아는 화이트박스가 빠진 화이트박스의 iDRAC 주소를 이어받아도 그 항목(이력)을 잇지 않는다');
});

test('R73W-8 이름 — 미귀속 행은 어느 법인의 같은 이름이든 · 볼 수 없는 옮기는 짝 · 태그가 가리키는 볼 수 없는 서버는 고르지 않고 숨김', () => {
  has(ask([], [O('o1', 'a', 'v2', 'h1')], { vc: '', oh: 'h9' }), { o: 'o1', so: 2 });
  has(ask([I('i1', 'a', 'v1', 'h1', 'TT1', true)], [O('o1', 'a', 'v1', 'h1')], { vc: 'v2', tag: 'TT1', ik: 'h1', oh: 'h1' }), { i: '', si: 0, prev: '', hidden: true });
  has(ask([I('i1', 'b', '', '', 'TT2', true)], [], { tag: 'TT2', oh: 'h1' }), { i: '', si: 0, hidden: true });
  has(ask([I('i0', 'b', '', 'h2', '', true), I('i1', 'b', 'v1', '', 'TT1'), I('i3', 'b', 'v1', 'h1')], [O('o1', 'b', 'v2', 'h2')], { name: 'b', tag: 'TT2', oh: 'h2' }), { hidden: false }, '이름이 여럿이면 옮기는 짝을 찾지 않는다 — 보지도 않은 것을 숨김이라 하지 않는다');
});

test('R73W-8 태그 — 진짜 태그가 겹치면 같은 법인의 같은 이름 하나 · 태그 없이 등록한 서버에 태그를 채운다 · 겹친 태그로 찾은 것이 가장 세다', () => {
  const two = (vc) => [I('i0', 'b', vc, 'h7', 'DUP1'), I('i1', 'a', vc, '', 'DUP1')];
  has(ask(two('v1'), [], { tag: 'DUP1', ik: 'h1' }), { i: 'i1', si: 3 }); has(ask(two('v2'), [], { tag: 'DUP1', ik: 'h1' }), { i: '', si: 0 });
  has(ask([I('i1', 'old', 'v1', 'h1')], [], { tag: 'ABC1234', ik: 'h1' }), { i: 'i1', si: 1, box: [] });
  has(ask([I('i0', 'b', 'v1', 'h2', '', true), I('i1', 'b', '', 'h1', 'TT1'), I('i2', 'b', 'v1', 'h2', 'TT1')], [], { name: 'b', tag: 'TT1', ik: 'h2' }), { many: '' }, '태그로 찾았으면 이름이 여럿인 것은 문제가 아니다');
});

test('R73W-8 주소 — 같은 주소가 둘이면 나중 등록 · 이름까지 같으면 이름만큼 · 다른 법인의 것은 옮기는 만큼 · 포트는 자기 법인 먼저', () => {
  has(ask([I('i1', 'x', 'v1', 'h1'), I('i2', 'y', 'v1', 'h1')], [], { ik: 'h1' }), { i: 'i2', si: 1 });
  has(ask([], [O('o0', 'a', '', 'h1'), O('o1', 'a', 'v1', 'h1', 22)], { oh: 'h1', port: 22 }), { o: 'o1', so: 2 }, '이름 · 주소가 같은 둘 — 이 법인의 것(미귀속은 스캔이 다시 만든 것 · 77회차)'); has(ask([], [O('o1', 'a', 'v1', 'h1', 22), O('o0', 'a', '', 'h1')], { oh: 'h1', port: 22 }), { o: 'o1', so: 2 }, '등록 순서가 답을 바꾸지 않는다');
  has(ask([], [O('o0', 'a', '', 'h1')], { oh: 'h1', port: 22 }), { o: 'o0', so: 2 });
  has(ask([], [O('o0', 'b', 'v2', 'h2')], { name: 'b', tag: 'TT1', ik: 'h2', oh: 'h2' }), { o: 'o0', so: 1.5 });
  has(ask([], [O('t1', 'a', 'v1', 'h1', 2222), O('o1', 'a', '', 'h1', 2222)], { vc: 'v2', oh: 'h1' }), { now: 'o1' });
});

test('R73W-8 법인을 옮기는 행 — 짝도 옮기는 만큼만 세다 · 같은 이름 같은 주소가 둘이면 고르지 않는다', () => {
  has(ask([I('i0', 'a', 'v1', 'h1', 'TT2')], [O('o0', 'a', 'v1', 'h2', 2222)], { vc: 'v2', ik: 'h2', oh: 'h2' }), { i: 'i0', o: 'o0', si: 1.5, so: 1.5 });
  has(ask([], [O('o1', 'a', 'v2', 'h1', 22), O('o2', 'a', 'v2', 'h1', 2222)], { oh: 'h1', port: 2200 }), { o: '', so: 0 });
  const t1 = [O('t1', 'b', 'v2', 'h1', 2222)]; const q = { name: 'b', tag: 'TT2', ik: 'h1', oh: 'h1' }; has(ask([I('i0', 'b', '', 'h1', 'TT1')], t1, q), { i: 'i0', o: '', others: [] }, '미귀속 등록의 짝은 이 행의 법인에서만 찾는다(77회차 규칙 10) — 태그가 다른 장비의 다른 법인 OS 등록을 가져가지 않는다');
  has(ask([I('i0', 'b', '', 'h1', 'TT2')], t1, q), { i: 'i0', o: 't1', so: 1.5, mate: false }, '태그가 맞으면 법인을 옮기는 행이다');
  has(ask([I('i0', 'b', '', 'h1', 'TT1'), I('i1', 'b', '', 'h2')], t1, q), { o: 't1', so: 1.5, mate: false }, '그 이름의 iDRAC 이 둘이면 짝으로 잇지 않는다(75회차 규칙 7) — 이름과 주소가 맞아 옮기는 것으로만');
});

test('R73W-8 짝 — 여럿인 다른 서버의 OS 주소 · 태그 없는 짝은 겹침이 아니다 · 함께 맞은 다른 등록과 그것이 짝인지 말한다', () => {
  has(ask([I('i1', 'app', 'v1', 'h1', 'TA1'), I('i2', 'app', 'v1', 'h2', 'TA2')], [O('o1', 'app', 'v1', 'h5')], { tag: 'TA9', ik: 'h9', oh: 'h5' }), { o: '', box: ['os:o1'] });
  has(ask([I('i0', 'a', '', 'h2')], [O('o0', 'a', 'v1', 'h2', 2222)], { name: 'c', vc: '', tag: 'TT2', oh: 'h2', port: 2222 }), { o: 'o0', so: 1, box: [] });
  has(ask([I('i0', 'a', '', 'h1'), I('i1', 'a', 'v1', '', 'TT1')], [], { vc: '', tag: 'TT1', ik: 'h2', oh: 'h1' }), { i: 'i1', others: ['idrac:i0'] });
  has(ask([I('i0', 'b', 'v2', 'h2')], [O('o0', 'c', '', 'h1'), O('t1', 'b', '', 'h1')], { name: 'c', vc: '', ik: 'h2', oh: 'h1', port: 22 }), { o: 'o0', others: ['os:t1:짝'] });
  has(ask([I('i0', 'b', 'v1', 'h2', 'TT1')], [O('o1', 'b', 'v2', 'h2', 2222), O('o2', 'b', 'v1', '', 2222), O('o3', 'a', 'v2', 'h2', 2222)], { name: 'b', vc: '', tag: 'TT2', oh: 'h2' }, { isEdge: true }), { others: ['os:o2:짝'] });
  has(ask([I('i0', 'a', 'v1', 'h1', 'TT2')], [O('o0', 'a', 'v2', 'h1', 2222), O('t1', 'a', 'v1', 'h1', 2222)], { vc: '', tag: 'TT2', ik: 'h2', oh: 'h1', port: 22 }), { mate: false });
  has(ask([I('i0', 'b', '', 'h1', 'TT1')], [O('o0', 'b', 'v2', 'h2', 2222), O('o1', 'b', 'v2', '', 22)], { name: 'b', tag: 'TT2', ik: 'h1', oh: 'h2', port: 22 }), { o: '', many: '', others: [] }, '다른 법인의 것은 짝이 아니다(77회차 규칙 10)');
  has(ask([I('i0', 'b', '', 'h1', 'TT1')], [O('o0', 'b', 'v1', 'h2', 2222), O('o1', 'b', 'v1', '', 22)], { name: 'b', tag: 'TT2', ik: 'h1', oh: 'h2', port: 22 }), { o: '', many: 'os' }, '짝이 여럿이라 고르지 못했다고 말한다');
});

test('R73W-8 법인을 읽지 못한 행 — 그 이름의 등록을 이미 같은 세기로 잡은 행에게서 뺏지 않는다', () => {
  const o = O('o0', 'a', 'v1', ''); const R = mk([], [o]); const q = { name: 'a', vc: 'v1', tag: 'TT1', ik: 'h1', oh: 'h2', port: 22 }; const who = R.of(q); assert.equal(who.exOs, o);
  R.claim(2, who, q); R.claimName(3, 'a', { ik: 'h1', oh: 'h2' }); assert.equal(R.takenBy('os', o, 2), 0); assert.equal(R.takenBy('os', o, 3), 2);
  const S = mk([], [o]); S.claimName(2, 'a', { ik: '', oh: 'h2' }); assert.equal(S.takenBy('os', o, 3), 2, '앞 행이면 그 행이 잡는다');
});

test('R73W-8 범위 계정 — 태그가 볼 수 없는 법인의 서버를 가리키면 고르지 않고 다른 칸에도 싣지 않는다', () => {
  const R = mk([I('i1', 'hid', 'v2', 'h1', 'HID0001', true)], []).of({ name: 'new', vc: 'v1', tag: 'HID0001', ik: 'h9', oh: '', port: null });
  assert.deepEqual([R.exIdr, R.hidden, R.others, R.box], [null, true, [], []]);
});

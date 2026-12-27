// 랙 실장도 77회차 K(공통 계정의 사본 기록) 회귀 — 근거는 docs/rules/rack.md 77회차.
//   사본 기록은 등록 id 다. 엣지로 옮기는 중(보관)이라 등록부에 없는 동안 그 id 를 **다른 등록**이 쓰면, 보관이 끝난 뒤에도 앞 서버의 기록이 남아 한 번도 사본이 아닌 새 등록이 '이 서버만 따로 바꾼 값' 이 됐다 —
//   공통 계정을 지정해 올려도 그 비밀번호가 저장되지 않았다. 되살린 등록 · 빼지 못하고 남은 그 등록의 기록은 남아야 한다(따로 바꾼 비밀번호를 공통 값으로 덮지 않는다).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77k', { edge: 'edge-a' }); after(() => G.done()); const { S, KS, IDR, BM, ED, HOLD, up, addI, scan } = G; await import(`${S}/bmusage/onboard/refs.js`);
const A = G.acct('COMMON', 'idrac', 'root', 'Common-9'); const copies = () => KS.accountById(A).copies || []; const reg = () => IDR.loadRegistry().map((e) => `${e.id} ${e.password}`).sort();
const own = (r) => r.rows.map((x) => [x.action, x.warnings.some((w) => /^idrac-cred-own/.test(w.code))].join()).join(); const settle = (rejected = 0) => { const sig = ED.sigOf(ED.edgeRowsFor('edge-a')); ED.settlePending('edge-a', sig); return HOLD.settleHold('edge-a', { appliedSig: sig, rejected }, { ED, BM, IDR }); };
const central = (n, ip) => up([`${n},KR-CENTRAL,${ip},COMMON,,,,,central,`]); const edge = (n, ip, tag = '') => up([`${n},KR-EDGE,${ip},COMMON,${tag},,,,edge,`]);

test('엣지가 받아 보관이 끝난 서버 — 그 사이 같은 id 로 등록된 다른 서버는 사본이 아니다(공통 계정을 지정하면 저장한다)', { timeout: 60_000 }, async () => {
  await central('db01', '10.1.0.3'); assert.deepEqual(copies(), ['db01']); await edge('db01', '10.1.0.3'); assert.deepEqual([copies(), IDR.loadRegistry().length, HOLD.heldEntries('idrac').length], [['db01'], 0, 1], '옮기는 중에는 남는다 — 되살아나면 다시 이 계정의 사본이다');
  addI('db01', '10.1.0.77', { password: 'Hand-1' }); assert.equal(settle().dropped, 1); assert.deepEqual(copies(), []); assert.equal(own(await central('db01', '10.1.0.77')), 'update,false'); assert.deepEqual(reg(), ['db01 Common-9']); assert.deepEqual(copies(), ['db01']);
});

test('옮기는 중에 다른 id 로 다시 등록한 서버를 다시 옮긴다 — 보관에서 밀려난 앞 등록의 기록도 치운다 · 스캔이 만든 등록은 보관을 밀어내지 않고 중앙에 남는다', { timeout: 60_000 }, async () => {
  await central('db02', '10.1.0.4'); await edge('db02', '10.1.0.4'); scan('10.1.0.4', 'TAGDB02', 'vcE'); const left = await edge('db02', '10.1.0.4', 'TAGDB02'); assert.ok(left.rows[0].warnings.some((w) => w.code === 'scan-left-edge'), JSON.stringify(left.rows[0].warnings));
  assert.deepEqual([HOLD.heldEntries('idrac').map((e) => e.id), copies().includes('db02'), IDR.loadRegistry().some((e) => e.id === '10.1.0.4')], [['db02'], true, true]); IDR.removeServersBatch(['10.1.0.4']);
  addI('x-db02', '10.1.0.4', { name: 'db02', vcenterId: 'vcE', serviceTag: 'TAGDB02', password: 'Hand-1' }); await edge('db02', '10.1.0.4', 'TAGDB02'); assert.deepEqual(HOLD.heldEntries('idrac').map((e) => e.id), ['x-db02']); assert.equal(copies().includes('db02'), false);
  assert.equal(settle().dropped, 1); addI('db02', '10.1.0.78', { password: 'Hand-2' }); assert.equal(own(await central('db02', '10.1.0.78')), 'update,false');
});

test('배포 목록을 쓰지 못해 되돌린 이동 — 밀려날 뻔한 앞 등록의 기록은 그대로다', { timeout: 60_000 }, async () => {
  await central('db03', '10.1.0.5'); await edge('db03', '10.1.0.5'); const prev = HOLD.heldEntries('idrac').find((e) => e.id === 'db03'); assert.ok(prev);
  const h = HOLD.addHold([{ name: 'db03', corp: 'vcE', agent: 'edge-a', os: null, idrac: { ...prev, id: 'x-db03' } }], { by: 't' }); assert.equal(h.ok, true); h.undo(); assert.equal(copies().includes('db03'), true); assert.ok(HOLD.heldEntries('idrac').some((e) => e.id === 'db03')); settle();
});

test('되살린 서버 · 빼지 못하고 남은 그 등록의 기록은 남긴다 — 그 서버만 따로 바꾼 비밀번호를 공통 값으로 덮지 않는다', { timeout: 60_000 }, async () => {
  await central('db04', '10.1.0.6'); IDR.updateServer('db04', { password: 'Own-4' }); await edge('db04', '10.1.0.6'); ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'db04' }] }, { by: 't' }); assert.equal(settle().restored, 1); assert.equal(copies().includes('db04'), true); assert.equal(own(await central('db04', '10.1.0.6')).split(',')[1], 'true'); assert.ok(reg().includes('db04 Own-4'));
  await central('db05', '10.1.0.7'); IDR.updateServer('db05', { password: 'Own-5' }); const e = IDR.loadRegistry().find((x) => x.id === 'db05'); assert.equal(HOLD.addHold([{ name: 'db05', corp: 'vcE', agent: 'edge-a', os: null, idrac: e }], { by: 't' }).ok, true);   // 보관은 했는데 등록부에서 빼지 못했다(적용이 도중에 멈춤)
  ED.applyEdgeChanges({ upserts: [{ agent: 'edge-a', row: { name: 'db05', corp: 'vcE', idracHost: '10.1.0.7', idracAccount: 'COMMON' } }] }, { by: 't' }); assert.equal(settle().dropped, 1); assert.equal(copies().includes('db05'), true);
});

test('보관하는 사이 같은 id 로 들어온 다른 서버도 같은 공통 계정의 지금 값이면 그 기록은 남는다 — 계정을 바꾸면 그 서버에도 간다', { timeout: 60_000 }, async () => {
  await central('db06', '10.1.0.8'); await edge('db06', '10.1.0.8'); assert.equal(KS.saveAccount({ id: A, name: 'COMMON', kind: 'idrac', username: 'root', password: 'Common-10' }, { by: 't' }).ok, true);
  addI('db06', '10.1.0.79', { password: 'Common-10' }); assert.equal(settle().dropped, 1); assert.equal(copies().includes('db06'), true);
});

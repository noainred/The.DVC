// 랙 실장도 — 2026-12-22 74회차 L 축(등록 · 이동 · 전력): 이름만 같은 두 서버를 하나로 보지 않는다.
//   R74L-1(69회차부터 — 72 · 73회차는 다른 법인 · 되살리기만 막았다): 엣지에 있는 서버와 이름만 같은 다른 서버를 같은 엣지로 옮기면, 앞 서버가 배포 목록과 보관(따로 바꾼 비밀번호)에서 말없이 사라졌다.
//   R74L-2(73회차가 덜 고친 것): 다른 법인의 같은 이름 서버 — 표시 이름만 고쳐, 호스트명을 함께 적는 스캔 등록은 그대로 한 대로 셌다(전력도 한 대 값).
//   R74M-2(L-1 을 고치다 메인이 찾음): 이동을 취소한(원래 법인으로 되돌아갈) 보관을 늘 옮겨 가는 법인의 것으로 봤다.   R74M-3(같다): 제거 대기가 두 엣지에 같은 이름으로 있으면 하나만 봤다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr74l'); const { S, KS, BM, IDR, ED, HOLD, C, look, up, giveBack, addI, tmp } = G; after(G.done);
const INV = await import(`${S}/idrac/invCache.js`);
KS.saveAccount({ name: 'ci', kind: 'idrac', username: 'root', password: 'P1-common' }, { by: 't' }); KS.saveAccount({ name: 'co', kind: 'os', username: 'mon', password: 'O1-common' }, { by: 't' });
const line = (n, corp, ip, tag, os, via) => `${n},${corp},${ip ? `https://${ip},ci` : ','},${tag},${os ? `${os},,co` : ',,'},${via}`;
const one = async (...x) => (await look(line(...x))).rows[0]; const put = async (...x) => { const { rows, ap } = await up(line(...x)); assert.equal(ap.ok, true, JSON.stringify(ap)); return rows[0]; }; const code = (r) => `${r.action}${r.code ? `:${r.code}` : ''}`;
const rotate = (tag, pw) => { const e = IDR.loadRegistry().find((x) => x.serviceTag === tag); return C.syncStored({ key: `idrac:${e.id}`, channel: 'idrac', host: e.host, port: 0, name: e.name, vcenterId: e.vcenterId }, 'root', pw); };
const drop = (n, agent = 'edge-a') => ED.applyEdgeChanges({ removes: [{ agent, name: n }] }, { by: 't' }); const settle = (agent = 'edge-a') => { const { sig } = ED.deployFor(agent, { verified: true }); ED.settlePending(agent, sig); return HOLD.settleHold(agent, { appliedSig: sig, rejected: 0 }, { ED, BM, IDR }); };
const heldPw = (n) => HOLD.heldEntries('idrac').filter((e) => e.name === n).map((e) => [e.serviceTag, e.password]); const edge = (n) => ED.allEdgeRows().filter((r) => r.name === n).map((r) => [r.serviceTag, r.idracHost.replace('https://', ''), r.osHost]); const reg = (n) => IDR.loadRegistry().filter((e) => e.name === n).map((e) => [e.serviceTag, e.vcenterId, e.password]);

test('R74L-1 엣지에 있는 서버와 이름만 같은 다른 서버(다른 법인에 따로 등록됨)를 같은 엣지로 옮기지 않는다 — 앞 서버의 배포와 보관이 그대로다', async () => {
  await put('db1', 'KR-CENTRAL', '10.51.1.1', 'KR0101', '10.51.2.1', 'central'); await rotate('KR0101', 'OWN-1'); await put('db1', 'KR-EDGE', '10.51.1.1', 'KR0101', '10.51.2.1', 'edge'); await put('db1', 'DE', '10.52.1.9', 'DE0202', '10.52.2.9', 'central');
  let r = await one('db1', 'KR-EDGE', '10.52.1.9', 'DE0202', '10.52.2.9', 'edge'); assert.equal(code(r), 'reject:edge-name-taken', JSON.stringify(r)); assert.match(r.reason, /다른 서버가 이 이름을 이미 쓰고 있습니다/); assert.doesNotMatch(r.reason, /다른 법인의 서버/);
  r = await one('db1', 'KR-EDGE', '', 'DE0202', '10.52.2.9', 'edge'); assert.equal(code(r), 'reject:edge-name-taken', 'OS 만 적은 행도 — 예전에는 앞 서버의 iDRAC 주소에 뒤 서버의 태그가 붙었다'); r = await one('db1', 'KR-EDGE', '10.52.1.9', '', '10.52.2.9', 'edge'); assert.equal(code(r), 'reject:edge-name-taken', '태그를 적지 않아도 주소가 그 서버를 가리킨다');
  assert.deepEqual([edge('db1'), heldPw('db1')], [[['KR0101', '10.51.1.1', '10.51.2.1']], [['KR0101', 'OWN-1']]]);
  assert.equal(code(await one('db1', 'KR-EDGE', '10.51.1.1', 'KR0101', '10.51.2.1', 'edge')), 'unchanged', '그 서버 자신의 행'); assert.equal(code(await one('db1', 'KR-EDGE', '10.51.1.7', 'KR0101', '10.51.2.1', 'edge')), 'update', '그 서버의 주소가 바뀐 행');
});

test('R74L-1 OS 만 있는 다른 서버 · 중앙에 등록이 없는 새 장비 — 앞은 거부하고, 뒤는 예전처럼 이름을 이어받는다', async () => {
  await put('db2', 'KR-EDGE', '10.51.3.1', 'KR0301', '10.51.4.1', 'edge'); await put('db2', 'DE', '', 'DE0402', '10.52.4.9', 'central'); assert.equal(code(await one('db2', 'KR-EDGE', '', 'DE0402', '10.52.4.9', 'edge')), 'reject:edge-name-taken'); assert.deepEqual(edge('db2'), [['KR0301', '10.51.3.1', '10.51.4.1']]);
  await put('db3', 'KR-EDGE', '10.51.5.1', 'KR0501', '10.51.6.1', 'edge'); assert.equal(code(await one('db3', 'KR-EDGE', '10.51.5.9', 'KR0599', '10.51.6.9', 'edge')), 'update', '따로 등록된 것이 없으면 그 이름을 이어받은 새 장비다');
  // OS 쪽만 바꾸는 행: 태그는 iDRAC 의 값이라 iDRAC 주소가 비면 배포 행의 태그 그대로 — 쓰지 않은 칸을 말한다
  const r = await put('db3', 'KR-EDGE', '', 'KR0599', '10.51.6.8', 'edge'); assert.deepEqual(edge('db3'), [['KR0501', '10.51.5.1', '10.51.6.8']]); assert.match(r.warnings.find((w) => w.code === 'cells-unused')?.text || '', /service_tag/, JSON.stringify(r.warnings));
});

test('R74M-2 이동을 취소하는 중인 서버의 보관은 원래 법인의 것이다 — 이름만 같은 서버가 그 보관을 바꾸지 못하고, 엣지가 반영하면 비밀번호까지 되살아난다', async () => {
  await put('db4', 'KR-CENTRAL', '10.51.7.1', 'KR0701', '10.51.8.1', 'central'); await rotate('KR0701', 'OWN-4'); await put('db4', 'KR-EDGE', '10.51.7.1', 'KR0701', '10.51.8.1', 'edge'); assert.equal(HOLD.heldAddrs().find((h) => h.name === 'db4').home, 'vcC'); drop('db4');
  assert.equal(code(await one('db4', 'KR-EDGE', '10.51.7.9', 'KR0799', '10.51.8.9', 'edge')), 'reject:edge-name-taken', '중앙에 등록하지 않은 새 서버도'); await put('db4', 'DE', '10.52.7.9', 'DE0702', '10.52.8.9', 'central'); assert.equal(code(await one('db4', 'KR-EDGE', '10.52.7.9', 'DE0702', '10.52.8.9', 'edge')), 'reject:edge-name-taken');
  assert.deepEqual(heldPw('db4'), [['KR0701', 'OWN-4']]); assert.equal(settle().restored, 1); assert.deepEqual(reg('db4').sort(), [['DE0702', 'vcD', 'P1-common'], ['KR0701', 'vcC', 'OWN-4']]);
});

test('R74M-3 배포에서 뺀 서버를 되살아나기 전에 다시 등록하지 않는다(보관의 비밀번호가 버려진다) · 같은 이름의 다른 서버는 등록한다', async () => {
  await put('db5', 'KR-CENTRAL', '10.51.9.1', 'KR0901', '10.51.10.1', 'central'); await rotate('KR0901', 'OWN-5'); await put('db5', 'KR-EDGE', '10.51.9.1', 'KR0901', '10.51.10.1', 'edge'); drop('db5'); const { sig } = ED.deployFor('edge-a', { verified: true }); ED.settlePending('edge-a', sig); assert.equal(ED.allPendingRemovals().some((r) => r.name === 'db5'), false);
  const r = await one('db5', 'KR-CENTRAL', '10.51.9.1', 'KR0901', '10.51.10.1', 'central'); assert.equal(r.action, 'reject', JSON.stringify(r)); assert.equal(code(await one('db5', 'KR-CENTRAL', '10.51.9.9', 'KR0999', '10.51.10.9', 'central')), 'new', '태그가 다르면 다른 서버다');
  assert.equal(HOLD.settleHold('edge-a', { appliedSig: sig, rejected: 0 }, { ED, BM, IDR }).restored, 1); assert.deepEqual(reg('db5'), [['KR0901', 'vcC', 'OWN-5']]);
});

test('75회차 시험 공백 — 되살아날 서버를 그 사이 다른 화면에서 이미 등록했으면 그 등록을 고치는 행이다(막지 않는다) · 두 엣지의 제거 대기 중 하나라도 이 서버의 것이면 되살리지 않는다', async () => {
  await put('db9', 'KR-CENTRAL', '10.51.11.1', 'KR0911', '10.51.12.1', 'central'); await put('db9', 'KR-EDGE', '10.51.11.1', 'KR0911', '10.51.12.1', 'edge'); drop('db9'); ED.settlePending('edge-a', ED.deployFor('edge-a', { verified: true }).sig); assert.equal(code(await one('db9', 'KR-CENTRAL', '10.51.11.1', 'KR0911', '10.51.12.1', 'central')), 'reject:edge-to-central');
  addI('KR0911', '10.51.11.1', { name: 'db9', serviceTag: 'KR0911' }); const r = await one('db9', 'KR-CENTRAL', '10.51.11.1', 'KR0911', '10.51.12.1', 'central'); assert.deepEqual([r.action, r.idrac === 'new', r.os], ['new', false, 'new'], JSON.stringify(r)); settle();
  const o = { edgeOf: (vc) => (vc === 'vcE' ? { agent: 'edge-a', online: true } : vc === 'vcD' ? { agent: 'edge-b', online: true } : null) }; const go = async (...x) => { const { ap } = await up(line(...x), o); assert.equal(ap.ok, true, JSON.stringify(ap)); };
  await go('dc1', 'DE', '10.52.13.9', 'DE0913', '10.52.14.9', 'edge'); drop('dc1', 'edge-b'); await go('dc1', 'KR-CENTRAL', '10.51.13.1', 'KR0913', '10.51.14.1', 'central'); await go('dc1', 'KR-EDGE', '10.51.13.1', 'KR0913', '10.51.14.1', 'edge'); drop('dc1');
  assert.deepEqual(ED.allPendingRemovals().filter((r) => r.name === 'dc1').map((r) => r.serviceTag), ['KR0913', 'DE0913'], '이 서버의 대기가 앞에 있다'); const { sig } = ED.deployFor('edge-b', { verified: true }); assert.equal(HOLD.settleHold('edge-b', { appliedSig: sig, rejected: 0 }, { ED, BM, IDR }).restored, 0, 'edge-a 가 아직 반영하지 않았다'); assert.equal(settle().restored, 1); settle('edge-b');
});

test('R74M-3 답하지 않는 다른 엣지의 같은 이름 때문에 되살아나지 못하지 않는다 — 태그를 모르거나 같으면 기다린다 · 두 엣지의 제거 대기를 다 본다', async () => {
  const edgeOf = (vc) => (vc === 'vcE' ? { agent: 'edge-a', online: true } : vc === 'vcD' ? { agent: 'edge-b', online: true } : null); const o = { edgeOf }; const go = async (...x) => { const { ap } = await up(line(...x), o); assert.equal(ap.ok, true, JSON.stringify(ap)); };
  const both = async (n, x, tag2) => { await go(n, 'DE', `10.53.${x}.9`, tag2, `10.54.${x}.9`, 'edge'); drop(n, 'edge-b'); await go(n, 'KR-CENTRAL', `10.53.${x}.1`, `KRX${x}1`, `10.54.${x}.1`, 'central'); await go(n, 'KR-EDGE', `10.53.${x}.1`, `KRX${x}1`, `10.54.${x}.1`, 'edge'); drop(n, 'edge-a'); };
  await both('db6', 1, 'DEX11'); assert.equal(ED.allPendingRemovals().filter((r) => r.name === 'db6').length, 2); const b = (await look(line('db6', 'DE', '10.53.1.9', 'DEX11', '10.54.1.9', 'central'), o)).rows[0]; const a = (await look(line('db6', 'KR-CENTRAL', '10.53.1.1', 'KRX11', '10.54.1.1', 'central'), o)).rows[0];
  assert.deepEqual([a.action, b.action], ['reject', 'reject'], '어느 엣지에서 기다리든 그 서버의 행은 막는다'); assert.equal(settle().restored, 1); assert.deepEqual(reg('db6').map((x) => x[0]), ['KRX11']);
  await both('db7', 2, ''); const s = settle(); assert.equal(s.restored, 0, '태그를 모르는 대기는 같은 서버일 수 있다'); assert.equal(HOLD.heldEntries('idrac').some((e) => e.name === 'db7'), true); settle('edge-b'); assert.deepEqual(reg('db7').map((x) => x[0]), ['KRX21']);
});

test('옮기는 중인 서버의 주소를 태그 없이 바꾼 행 — 그 서버의 행이다 · 같은 법인의 다른 서버라도 엣지로 배포한 이름을 중앙 행으로 되가져오지 않는다', async () => {
  await put('mv1', 'KR-CENTRAL', '10.56.1.1', 'KRMV1', '10.56.2.1', 'central'); await put('mv1', 'KR-EDGE', '10.56.1.1', 'KRMV1', '10.56.2.1', 'edge'); assert.equal(heldPw('mv1').length, 1);
  assert.equal(code(await one('mv1', 'KR-EDGE', '10.56.1.9', '', '10.56.2.9', 'edge')), 'update', '보관이 아직 남아 있어도 — 옮겨 간 법인의 행이다');
  await put('mv2', 'KR-EDGE', '10.56.3.1', 'KRMV2', '10.56.4.1', 'edge'); G.addI('mv2-old', '10.56.3.9', { name: 'mv2', serviceTag: 'KRMV9', vcenterId: 'vcE' }); const r = await one('mv2', 'KR-EDGE', '10.56.3.9', 'KRMV9', '', 'central'); assert.equal(code(r), 'reject:edge-to-central', JSON.stringify(r));
});

test('옮기는 중인 서버의 OS 주소는 포트까지 견준다 — 같은 주소의 다른 포트(NAT)는 다른 서버다', async () => {
  const mv = (n, port, vc, via) => up(`${n},${vc},https://10.56.5.1,ci,KRNAT1,10.56.6.1,${port},co,${via}`); await mv('nat1', 2222, 'KR-CENTRAL', 'central'); assert.equal((await mv('nat1', 2222, 'KR-EDGE', 'edge')).ap.ok, true); assert.equal(HOLD.heldAddrs().find((h) => h.name === 'nat1').osPort, 2222); drop('nat1');
  const at = async (port) => code((await look(`nat2,KR-CENTRAL,,,,10.56.6.1,${port},co,central`)).rows[0]); assert.deepEqual([await at(2222), await at(22)], ['reject:existing-conflict', 'new']);
});

test('75회차 시험 공백 — 배포한 서버에 OS 를 더하는 행: 적은 포트로 견준다(같은 주소의 다른 포트에 등록된 중앙 서버는 다른 서버다)', async () => {
  await put('nt1', 'KR-EDGE', '10.56.7.9', '', '10.56.8.5', 'edge'); G.addB('nt9', '10.56.8.1', { vcenterId: 'vcE' }); const at = async (port) => (await look(`nt1,KR-EDGE,,,,10.56.8.1,${port},co,edge`)).rows[0]; const r = await at(2222); assert.equal(code(r), 'update', JSON.stringify(r)); assert.equal((await at(22)).action, 'reject');
});

test('두 엣지가 아직 여는 같은 이름 — 어느 쪽 서버의 행이든 막는다(중앙에 보관이 없는 서버)', async () => {
  const edgeOf = (vc) => (vc === 'vcE' ? { agent: 'edge-a', online: true } : vc === 'vcD' ? { agent: 'edge-b', online: true } : null); const o = { edgeOf }; const rows = { a: line('db8', 'KR-EDGE', '10.57.1.1', 'KRY81', '10.57.2.1', 'edge'), b: line('db8', 'DE', '10.58.1.1', 'DEY81', '10.58.2.1', 'edge') };
  for (const [k, agent] of [['a', 'edge-a'], ['b', 'edge-b']]) { assert.equal((await up(rows[k], o)).ap.ok, true); drop('db8', agent); } assert.equal(ED.allPendingRemovals().filter((r) => r.name === 'db8').length, 2);
  const central = async (k) => (await look(rows[k].replace(/edge$/, 'central'), o)).rows[0]; assert.deepEqual([(await central('a')).action, (await central('b')).action], ['reject', 'reject']);
});

test('보관의 태그 · 최근 목록 — OS 를 나중에 더해도 앞에 적은 태그가 남는다 · 최근 목록에는 상한이 있다', async () => {
  const k = addI('TAGK', '10.59.1.1', { serviceTag: 'REG1' }); INV.setInventory('TAGK', { system: { serviceTag: 'BOX1' }, collectedAt: Date.now() }); const e = IDR.loadRegistry().find((x) => `idrac:${x.id}` === k); const b = G.osOf(G.addB('TAGK', '10.59.2.1'));
  const add = (x) => assert.equal(HOLD.addHold([{ name: 'TAGK', corp: 'vcE', agent: 'edge-a', ...x }], { by: 't' }).ok, true); add({ idrac: e }); add({ os: b }); assert.equal(HOLD.heldTagOf(HOLD.heldEntries('idrac').find((x) => x.id === 'TAGK')), 'box1');
  assert.ok(HOLD.MAX_RECENT >= 1000, 'CSV 한 번에 되살리는 만큼은 남긴다 — 밀려난 서버는 화면이 세지도, 확인할 것이라고 말하지도 못한다'); const many = Array.from({ length: HOLD.MAX_RECENT + 5 }, (_, i) => ({ name: `rc${i}`, corp: 'vcE', agent: 'edge-a', idrac: { ...e, id: `rc${i}`, name: `rc${i}`, host: `https://10.${59 + (i >> 8)}.3.${i & 255}`, serviceTag: `RC${i}` } })); assert.equal(HOLD.addHold(many, { by: 't' }).ok, true); settle(); assert.equal(HOLD.recentRestored().length, HOLD.MAX_RECENT);
});

test('두 서버인가(apart) — 태그가 먼저 · 모르면 주소 · 종류가 다르면 한 서버의 두 쪽', async () => {
  const { makeRowIdentity } = await import(`${S}/bmusage/onboard/rowIdentity.js`); const k = (h) => String(h || '').replace(/^https:\/\//, '').replace(/\/$/, ''); const I = makeRowIdentity({ idracKeyOf: k, hostKeyOf: k });
  const i = (serviceTag, host, vcenterId = 'vcC') => ({ exIdr: { serviceTag, host, vcenterId }, exOs: null }); const o = (host, vcenterId = 'vcC') => ({ exIdr: null, exOs: { host, vcenterId } }); const x = { corp: 'vcC', serviceTag: 'AA01', idracHost: 'https://10.1.0.1', osHost: '10.2.0.1' };
  const T = [['태그가 같다', x, i('aa01', 'https://10.1.0.9'), '', false], ['태그가 다르다', x, i('BB02', 'https://10.1.0.1'), '', true], ['태그가 다르고 배포 행에 iDRAC 주소가 없다', { ...x, idracHost: '' }, i('BB02', 'https://10.1.0.1'), '', true], ['태그를 모르고 주소가 같다', x, i('', 'https://10.1.0.1/'), '', false], ['태그를 모르고 주소가 다르다', x, i('', 'https://10.1.0.9'), '', true], ['공장 기본 태그는 근거가 아니다', x, i('To Be Filled By O.E.M.', 'https://10.1.0.1'), '', false],
    ['행이 적은 태그', x, i('', 'https://10.1.0.1'), 'BB02', true], ['OS — 행의 태그가 같다', x, o('10.2.0.9'), 'aa01', false], ['OS — 주소가 같다', x, o('10.2.0.1'), '', false], ['OS — 주소가 다르다', x, o('10.2.0.9'), '', true], ['등록이 없다', x, { exIdr: null, exOs: null }, 'BB02', false],
    ['한 서버의 두 쪽(중앙 OS · 엣지 iDRAC)', { ...x, serviceTag: '', osHost: '' }, o('10.2.0.9'), '', false], ['법인이 다르다', { ...x, serviceTag: '', osHost: '' }, o('10.2.0.9', 'vcD'), '', true], ['한쪽이라도 맞으면 같은 서버', x, { exIdr: i('', 'https://10.1.0.9').exIdr, exOs: o('10.2.0.1').exOs }, '', false]];
  for (const [name, row, who, tag, want] of T) assert.equal(I.apart(row, who, tag), want, name);
});

test('R74L-2 스캔으로 등록한 다른 법인의 같은 호스트명 — 통합 인벤토리 · 사용률 대상 · 전력이 모두 두 대다', async () => {
  const scan = (ip, serviceTag, hostName, vc) => assert.equal(IDR.registerScanned([{ ip, serviceTag, hostName }], 'root', 'P1', 'merge', vc).ok, true); scan('10.55.1.1', 'KRSC01', 'pw01', 'vcC'); scan('10.55.2.1', 'DESC02', 'pw01', 'vcD'); scan('10.55.1.2', 'KRSC03', 'localhost', 'vcC'); scan('10.55.1.3', 'KRSC04', 'localhost', 'vcC');
  const { getDb } = await import(`${S}/idrac/db.js`); const d = await getDb(); d.insertMany([['10.55.1.1', 300], ['10.55.2.1', 280], ['10.55.1.2', 100], ['10.55.1.3', 90]].map(([serverId, watts]) => ({ serverId, watts, ts: Date.now() }))); const ids = ['10.55.1.1', '10.55.1.2', '10.55.1.3', '10.55.2.1'];
  const { allMeasuredPower } = await import(`${S}/idrac/service.js`); const m = (await allMeasuredPower({ hosts: [] })).filter((x) => ids.includes(String(x.serverId))); assert.deepEqual([m.length, m.reduce((n, x) => n + x.watts, 0)], [4, 770]);
  const { getFleetInventory } = await import(`${S}/insights/fleetInventory.js`); const inv = await getFleetInventory({ hosts: [], vcenters: [{ id: 'vcC', name: 'KR' }, { id: 'vcD', name: 'DE' }] }); assert.deepEqual(inv.bareMetal.filter((b) => ids.includes(String(b.serverId))).map((b) => b.serviceTag).sort(), ['DESC02', 'KRSC01', 'KRSC03', 'KRSC04']);
  // 태그를 모르는 서버는 예전처럼 이름으로 · 태그가 같으면 이름이 달라도 한 대 — 한 장비를 두 번 세지 않는다
  scan('10.55.4.1', 'KRONE1', 'one-a', 'vcC'); addI('one-b', '10.55.4.2', { serviceTag: 'krone1' }); scan('10.55.5.1', '', 'nt01', 'vcC'); scan('10.55.5.2', 'KRNT02', 'nt01', 'vcC'); d.insertMany([['10.55.4.1', 70], ['one-b', 71], ['10.55.5.1', 80], ['10.55.5.2', 81]].map(([serverId, watts]) => ({ serverId, watts, ts: Date.now() })));
  const pw = (await allMeasuredPower({ hosts: [] })).map((x) => String(x.serverId)); assert.deepEqual([['10.55.4.1', 'one-b'], ['10.55.5.1', '10.55.5.2']].map((l) => l.filter((x) => pw.includes(x)).length), [1, 1], pw.join(' '));
  // 등록부에 적은 태그가 틀려도 장비가 알린 태그로 견준다(전력을 못 읽은 서버)
  addI('tag-wrong', '10.55.6.1', { serviceTag: 'KRSC01' }); INV.setInventory('tag-wrong', { system: { serviceTag: 'KRREAL6' }, collectedAt: Date.now() }); assert.equal((await getFleetInventory({ hosts: [], vcenters: [{ id: 'vcC', name: 'KR' }] })).bareMetal.find((b) => b.serverId === 'tag-wrong')?.serviceTag, 'KRREAL6');
  // 전력을 못 읽은 서버도(등록부에서 온 행)
  scan('10.55.1.4', 'KRSC05', 'pw05', 'vcC'); scan('10.55.2.4', 'DESC06', 'pw05', 'vcD'); const inv2 = await getFleetInventory({ hosts: [], vcenters: [{ id: 'vcC', name: 'KR' }, { id: 'vcD', name: 'DE' }] }); assert.equal(inv2.bareMetal.filter((b) => ['KRSC05', 'DESC06'].includes(b.serviceTag)).length, 2);
});

test('이름이 같은 두 서버를 같은 장비로 볼 것인가(sameBox) — 태그가 근거가 되는 자리', async () => {
  const { createNameClaims } = await import(`${S}/idrac/sameBox.js`); const idr = (serviceTag, vcenterId = 'vcC') => ({ source: 'idrac', serviceTag, vcenterId }); const ed = (remoteAgent, serviceTag, vcenterId) => ({ source: 'edge', remoteAgent, serviceTag, vcenterId }); const rm = (collectorId, serviceTag, vcenterId) => ({ source: 'remote', collectorId, serviceTag, vcenterId });
  const T = [['한 등록부의 두 항목', idr('TAGA'), idr('TAGB'), false], ['태그를 모르는 앞 서버', idr(''), idr('TAGB'), true], ['태그를 모르는 뒤 서버', idr('TAGA'), idr(''), true], ['공장 기본 태그', idr('0000000'), idr('TAGB'), true], ['중앙과 엣지 · 다른 법인', idr('TAGA', 'vcC'), ed('e1', 'TAGB', 'vcD'), false], ['중앙과 엣지 · 같은 법인', idr('TAGA', 'vcD'), ed('e1', 'TAGB', 'vcD'), true],
    ['중앙과 엣지 · 법인을 모름', idr('TAGA', ''), ed('e1', 'TAGB', 'vcD'), true], ['뒤 서버의 법인을 모름', idr('TAGA', 'vcC'), ed('e1', 'TAGB', ''), true], ['같은 엣지', ed('e1', 'TAGA', 'vcD'), ed('e1', 'TAGB', 'vcD'), false], ['다른 엣지 · 같은 법인', ed('e1', 'TAGA', 'vcD'), ed('e2', 'TAGB', 'vcD'), true], ['같은 원격 수집기', rm('c1', 'TAGA', 'vcD'), rm('c1', 'TAGB', 'vcD'), false], ['다른 원격 수집기 · 같은 법인', rm('c1', 'TAGA', 'vcD'), rm('c2', 'TAGB', 'vcD'), true], ['OME', idr('TAGA'), { source: 'ome', serviceTag: 'TAGB', vcenterId: 'vcD' }, true]];
  for (const [name, first, second, want] of T) { const c = createNameClaims(); assert.equal(c.same(['n'], second), ''); c.add(['n'], first); assert.equal(c.same(['other'], second), ''); assert.equal(c.same(['n'], second), want ? 'n' : '', name); }
});

test('보관은 그 iDRAC 이 답한 태그를 함께 적는다 — 파일을 다시 읽어도 · 태그가 없던 예전 보관은 등록할 때의 태그', async () => {
  const k = addI('HT1', '10.56.0.1', { serviceTag: 'HREG01' }); INV.setInventory('HT1', { system: { serviceTag: 'HBOX01' }, collectedAt: Date.now() }); G.hold('HT1', { idrac: k }); const F = path.join(tmp, 'bm-onboard-hold.json'); const it = () => HOLD.heldEntries('idrac').find((e) => e.id === 'HT1'); assert.equal(HOLD.heldTagOf(it()), 'hbox01');
  HOLD._resetMoveHoldForTest(); assert.equal(HOLD.heldTagOf(it()), 'hbox01'); const j = JSON.parse(fs.readFileSync(F, 'utf8')); for (const x of j.items) delete x.tag; fs.writeFileSync(F, JSON.stringify(j)); HOLD._resetMoveHoldForTest(); assert.equal(HOLD.heldTagOf(it()), 'hreg01');
  assert.equal(HOLD.addHold([{ name: 'HT1', corp: 'vcE', agent: 'edge-a', os: { id: 'x', name: 'HT1', host: '10.56.1.1', vcenterId: 'vcC' } }], { by: 't' }).ok, true); assert.equal(HOLD.heldTagOf(it()), 'hreg01', 'OS 만 더 보관해도 iDRAC 쪽은 그대로'); assert.equal(giveBack('HT1').ok, true); assert.equal('tag' in IDR.loadRegistry().find((e) => e.id === 'HT1'), false);
});

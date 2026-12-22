// 랙 실장도 — 2026-12-23 75회차 R75W-7: 74회차 고침을 되돌려도 통과하던 줄(시험 공백). W 축이 원본은 통과 · 되돌리면 실패함을 확인한 시험들이다.
//   nowAt(법인 없는 iDRAC · 관리 주소를 못 읽은 ESXi · 장비 번호 배우기) · credsync(장비가 바뀐 사본 · 첫 등록의 인벤토리) · runner(재검증 까닭의 주소와 장비 · 앞 메모) · 이름 장부(엣지끼리 · 물리 합계 · 법인 집합) · 스캔(못 읽은 태그).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwRig } from './_pwRig.js';

process.env.CENTRAL_TOKEN = 'central-token-for-test-1234567890';
const G = await pwRig('rackr75wg'); after(G.done);
const { S, R, DB, IDR, KS, store, fleet, sent, targets, wait, run, close, reverify, addI, scan, idracOf, acct, tmp } = G;
const N = await import(`${S}/pwrotate/nowAt.js`); const INV = await import(`${S}/idrac/invCache.js`); const FL = await import(`${S}/central/fleet.js`); const { getFleetInventory } = await import(`${S}/insights/fleetInventory.js`); const { createNameClaims } = await import(`${S}/idrac/sameBox.js`); const PWR = await import(`${S}/idrac/service.js`); const watts = await (await import(`${S}/idrac/db.js`)).getDb(); const db = await DB.pwDb();
const inv = (id, tag) => INV.setInventory(id, { system: tag ? { serviceTag: tag } : {}, collectedAt: Date.now() }); const got = (h) => sent.filter(([x]) => x === h).map((x) => x[2]);
const NEW = 'Shared#New-Value-9'; const one = async (op, k) => (await targets(op)).get(k); const epOf = (k) => JSON.parse(db.get('SELECT cur_ep FROM ledger WHERE key = ?', k).cur_ep);
const snap = { hosts: [], vcenters: [{ id: 'vcC', name: 'KR' }, { id: 'vcD', name: 'DE' }] }; const bare = async (n) => (await getFleetInventory(snap)).bareMetal.filter((b) => String(b.serverName || b.name || '').startsWith(n) || String(b.serviceTag).startsWith(n)).length;
const push = (agent, rows) => FL.setEdgeFleet(agent, rows.map((r) => ({ fleetId: r.name, source: 'idrac', ...r })), Date.now());
const esxHost = (id, ip, tag) => ({ id: `vcC:host-${id}`, name: `gesx${id}.kr`, vcenterId: 'vcC', mgmtIp: ip, serviceTag: tag });

test('N20 법인을 모르는 iDRAC 의 두 등록도 함께 저장한다', async () => {
  const h = '10.71.0.1'; const a = addI('GA1', h, { vcenterId: '', serviceTag: 'GTAG1' }); const b = scan(h, 'GTAG1', ''); const op = await run('g20', [a]); assert.equal((await one(op, a)).state, 'changed'); const now = fleet.get(h).root; assert.deepEqual([a, b].map((k) => idracOf(k).password === now), [true, true]); await close(op);
});
test('N23 관리 주소를 못 읽은 동안 태그가 다른 ESXi 는 다른 장비다', async () => {
  const base = store.snapshot; const k = 'esxi:vcC:host-23'; store.snapshot = { ...base, hosts: [esxHost(23, '10.71.2.3', 'GE23A')] }; fleet.set('10.71.2.3', { root: 'OLD-1' }); const op = await run('g23', [k], { kind: 'esxi' }); await close(op); sent.length = 0;
  store.snapshot = { ...base, hosts: [esxHost(23, '', 'GE23B')] }; await reverify(op); assert.deepEqual(got('10.71.2.3'), []); store.snapshot = base;
});
test('N25 · N26 주기 정리가 VM · ESXi 의 번호도 배운다', async () => {
  const base = store.snapshot; const k = 'esxi:vcC:host-26'; store.snapshot = { ...base, hosts: [esxHost(26, '10.71.2.6', 'GE26A')], vms: [] }; fleet.set('10.71.2.6', { root: 'OLD-1' }); const op = await run('g26', [k], { kind: 'esxi' }); await close(op);
  db.run("UPDATE ledger SET cur_ep = json_set(cur_ep, '$.u', '') WHERE key = ?", k); await R.tick(); assert.equal(epOf(k).u, 'ge26a', 'ESXi');
  const v = 'vm:vcC:vm-25'; store.snapshot = { ...store.snapshot, vms: [{ id: 'vcC:vm-25', name: 'gvm25', vcenterId: 'vcC', instanceUuid: 'UU-25' }] }; db.run("INSERT INTO ledger (key, account, cur, cur_ep, phase, updated_at) SELECT ?, account, cur, ?, phase, updated_at FROM ledger WHERE key = ?", v, JSON.stringify({ k: 'vm', c: 'guest', h: '', p: 0, u: '' }), k); await R.tick(); assert.equal(epOf(v).u, 'uu-25', 'VM'); db.run('DELETE FROM ledger WHERE key = ?', v); store.snapshot = base;
});
test('A20 재검증 — 계정의 값을 확인한 곳이 다른 주소이면 주소라고 말한다', async () => {
  const a = addI('GA20', '10.71.3.1'); const op = await run('g20a', [a]); db.run("UPDATE ledger SET cur_ep = json_set(cur_ep, '$.h', 'https://10.71.3.77') WHERE key = ?", a); await reverify(op); assert.match((await one(op, a)).detail, /재검증 안 함 — 회차를 만든 뒤 서버의 접속 주소가 바뀌었습니다/); await close(op);
});
test('A26 검증하지 않은 까닭을 적어도 앞의 메모는 남는다', async () => {
  const a = addI('GA26', '10.71.4.1'); const op = await run('g26a', [a]); db.run("UPDATE op_targets SET state = 'sent', detail = '앞의 메모' WHERE op_id = ?", op); IDR.updateServer('GA26', { host: 'https://10.71.4.9', password: 'OLD-1' }); await wait(R.startVerify(op)); assert.match((await one(op, a)).detail, /^검증 안 함 — .* · 앞의 메모$/); await R.closeOp(op, {});
});
test('C20 공통 iDRAC 계정 — 주소는 그대로인데 장비가 바뀐 사본은 확인한 것이 아니다', async () => {
  const id = acct('g20', 'idrac', 'root', 'OLD-1'); const a = addI('GC1', '10.71.5.1', { serviceTag: 'GC1A' }); const b = addI('GC2', '10.71.5.2', { serviceTag: 'GC2A' }); KS.noteAccountCopies(id, ['GC1', 'GC2']); await close(await run('gc', [a], { value: NEW })); const op = await run('gc', [b], { value: NEW });
  IDR.updateServer('GC2', { serviceTag: 'GC2OTHER', password: NEW }); const r = await close(op); assert.equal(r.idracAccounts.updated, 0, JSON.stringify(r.idracAccounts));
});
test('C23 포탈이 스스로 바꾼 비밀번호 — 첫 등록의 인벤토리도 다시 읽을 까닭이 없다', async () => {
  const a = addI('GC23', '10.71.7.1'); inv('GC23', 'GC23TAG'); const op = await run('gc23', [a]); assert.equal(INV.inventoryStale('GC23', 1e12), false); await close(op);
});
test('N34 한 등록부를 못 읽어도 다른 종류의 번호는 배운다', async () => {
  const base = store.snapshot; const k = 'esxi:vcC:host-34'; store.snapshot = { ...base, hosts: [esxHost(34, '10.71.2.34', 'GE34A')] }; fleet.set('10.71.2.34', { root: 'OLD-1' }); const op = await run('g34', [k], { kind: 'esxi' }); await close(op); const a = addI('GB34', '10.71.8.1'); await close(await run('g34i', [a]));
  db.run("UPDATE ledger SET cur_ep = json_set(cur_ep, '$.u', '') WHERE key IN (?, ?)", k, a); const F = path.join(tmp, 'idrac.json'); const keep = fs.readFileSync(F); fs.writeFileSync(F, keep.subarray(0, keep.length >> 1)); IDR._resetForTest?.(); const w = console.warn; console.warn = () => {}; try { await N.learnDevices(db, await N.nowIndex(db)).catch(() => {}); } finally { console.warn = w; } assert.equal(epOf(k).u, 'ge34a'); store.snapshot = base;
});
test('S1 이름 하나를 두 법인이 쓰면 법인마다 견준다', async () => {
  const c = createNameClaims(); const idr = (serviceTag, vcenterId) => ({ source: 'idrac', serviceTag, vcenterId });
  c.add(['db01'], idr('TAGAAA1', 'vcC')); c.add(['db01'], idr('TAGBBB2', 'vcD')); assert.equal(c.same(['db01'], { source: 'edge', remoteAgent: 'e1', serviceTag: 'P12345-B21', vcenterId: 'vcD' }), 'db01', '같은 법인(vcD)의 다른 출처 — 같은 장비로 본다');
});
test('F7 두 엣지가 같은 태그를 다른 법인 · 다른 이름으로 알리면 한 대다', async () => { push('e1', [{ name: 'f7a', serviceTag: 'F7TAG01', vcenterId: 'vcC' }]); push('e2', [{ name: 'f7b', serviceTag: 'F7TAG01', vcenterId: 'vcD' }]); assert.equal(await bare('F7TAG01'), 1); FL.resetEdgeFleet(); });
test('F8 두 엣지가 같은 이름을 태그 없이 알리면 한 대다', async () => { push('e1', [{ name: 'f8a', serviceTag: '', vcenterId: 'vcC' }]); push('e2', [{ name: 'f8a', serviceTag: '', vcenterId: 'vcC' }]); assert.equal(await bare('f8a'), 1); FL.resetEdgeFleet(); });
test('F11 물리 합계도 태그가 다르면 두 대로 센다', async () => {
  const scan = (ip, serviceTag, hostName, vc) => IDR.registerScanned([{ ip, serviceTag, hostName }], 'root', 'P1', 'merge', vc); scan('10.58.1.1', 'F11TAG1', 'pwx', 'vcC'); scan('10.58.2.1', 'F11TAG2', 'pwx', 'vcD'); watts.insertMany([['10.58.1.1', 300], ['10.58.2.1', 280]].map(([serverId, w]) => ({ serverId, watts: w, ts: Date.now() })));
  const phys = {}; const l = await PWR.allMeasuredPower({ hosts: [], physicalOut: phys }); assert.deepEqual([l.length, phys.idrac], [2, 2]);
});
test('Q1 · Q3 · Q4 값을 보내지 않은 서버 · 아직 묻지 않은 서버의 태그도 근거다 — 전력 합 · 통합 인벤토리 · 엣지가 알린 목록', async () => {
  const st = await import(`${S}/collector/state.js`); const far = (id, serviceTag, hostName, w) => st.setRemoteHost(hostName, { collectorId: 'c1', serverId: id, serverName: hostName, watts: w, serviceTag, hostNames: [hostName], vcenterId: 'vcC', ts: Date.now() }); const reg = (ip, serviceTag, hostName) => IDR.registerScanned([{ ip, serviceTag, hostName }], 'root', 'P1', 'merge', 'vcC');
  reg('10.59.1.1', 'Q1TAG1', 'q1x'); reg('10.59.1.2', 'Q1TAG2', 'q1x'); watts.insertMany([{ serverId: '10.59.1.1', watts: 300, ts: Date.now() }]); reg('10.59.3.1', 'Q3TAG1', 'q3x'); reg('10.59.3.2', 'Q3TAG2', 'q3x'); far('rq1', 'Q1TAG2', 'q1x', 280); far('rq3', 'Q3TAG2', 'q3x', 210);
  assert.deepEqual((await PWR.allMeasuredPower({ hosts: [] })).filter((x) => /^(10\.59\.1\.|remote:c1:rq1$)/.test(x.serverId)).map((x) => x.watts).sort(), [280, 300]); assert.equal(await bare('Q1TAG'), 2); assert.equal(await bare('Q3TAG'), 2, '앞에 묻는 등록이 뒤에 물을 등록의 장비에 품기지 않는다'); st.clearCollectorHosts('c1');
  reg('10.59.4.1', 'Q4TAG1', 'q4x'); push('e1', [{ name: 'q4x', hostNames: ['q4x'], serviceTag: 'Q4TAG2', vcenterId: 'vcC' }, { name: 'q4x', hostNames: ['q4x'], serviceTag: 'Q4TAG1', vcenterId: 'vcC' }]); assert.equal(await bare('Q4TAG'), 2); FL.resetEdgeFleet();
});
test('Q2 공장 기본 태그가 같은 두 서버 — 전력 합 · 통합 인벤토리 · 엣지가 알린 목록의 대수가 같다(태그가 같으면 한 대로 세고, 등록부의 것은 겹침 목록이 말한다)', async () => {
  const T = 'To Be Filled By O.E.M.'; [1, 2].forEach((i) => { IDR.registerScanned([{ ip: `10.59.2.${i}`, serviceTag: T, hostName: `q2-${i}` }], 'root', 'P1', 'merge', 'vcC'); }); watts.insertMany([1, 2].map((i) => ({ serverId: `10.59.2.${i}`, watts: 100, ts: Date.now() })));
  const pw = (await PWR.allMeasuredPower({ hosts: [] })).filter((x) => String(x.serverId).startsWith('10.59.2.')).length; const f = (await getFleetInventory(snap)).bareMetal.filter((b) => String(b.serverId).startsWith('10.59.2.')).length;
  [1, 2].forEach((i) => IDR.removeServer(`10.59.2.${i}`)); push('e1', [1, 2].map((i) => ({ name: `q2e-${i}`, hostNames: [`q2e-${i}`], serviceTag: T, vcenterId: 'vcC' }))); const e = await bare('q2e-'); FL.resetEdgeFleet(); assert.deepEqual([pw, f, e], [1, 1, 1]);
});
test('H21 되살아날 법인은 iDRAC 등록의 것(OS 등록에는 법인이 비어 있을 수 있다)', async () => {
  const { HOLD, addB, hold } = G;
  hold('gh21', { idrac: addI('GH21', '10.71.9.2', { vcenterId: 'vcD' }), os: addB('gh21', '10.71.9.3', { vcenterId: '' }) }); assert.deepEqual(HOLD.heldAddrs().filter((x) => x.name === 'gh21').map((x) => x.home), ['vcD']);
});
test('F6 이름으로 겹쳐 빠진 서버 — 겹침 목록에는 장비가 답한 태그를 적는다', async () => {
  const st = await import(`${S}/collector/state.js`); IDR.registerScanned([{ ip: '10.59.6.1', serviceTag: 'F6REG', hostName: 'f6x' }], 'root', 'P1', 'merge', 'vcC'); inv('10.59.6.1', 'F6DEV'); st.setRemoteHost('f6x', { collectorId: 'c1', serverId: 'rf6', serverName: 'f6x', watts: 200, serviceTag: 'F6FAR', hostNames: ['f6x'], vcenterId: 'vcC', ts: Date.now() });
  const d = (await getFleetInventory(snap)).bareMetalDupes.filter((x) => x.serverId === '10.59.6.1'); st.clearCollectorHosts('c1'); assert.deepEqual(d.map((x) => [x.why, x.serviceTag]), [['host', 'F6DEV']], JSON.stringify(d));
});
test('G10 · G12 주소의 꼴만 바뀐 저장 · 태그를 모르던 인벤토리 — 버리지 않는다', async () => {
  const F = path.join(tmp, 'idrac.json'); addI('GG10', '10.71.9.7'); const j = JSON.parse(fs.readFileSync(F, 'utf8')); (Array.isArray(j) ? j : j.servers).find((x) => x.id === 'GG10').host = 'https://10.71.9.7/'; fs.writeFileSync(F, JSON.stringify(j)); IDR._resetForTest?.(); inv('GG10', 'GG10TAG');
  assert.equal(IDR.updateServer('GG10', { host: 'https://10.71.9.7', name: 'gg10', password: 'OLD-1' }).ok, true); assert.ok(INV.getInventory('GG10'), '같은 접속처다'); assert.equal(IDR.updateServer('GG10', { host: 'https://10.71.9.8', password: 'OLD-1' }).ok, true); assert.equal(INV.getInventory('GG10') ?? null, null);
  IDR.registerScanned([{ ip: '10.58.3.2', serviceTag: '', hostName: 'g12' }], 'root', 'P1', 'merge', 'vcC'); inv('10.58.3.2', ''); IDR.registerScanned([{ ip: '10.58.3.2', serviceTag: 'G12TAG1', hostName: 'g12' }], 'root', 'P1', 'merge', 'vcC'); assert.ok(INV.getInventory('10.58.3.2'));
});
test('G13 태그를 못 읽은 스캔은 앞 인벤토리를 버리지 않는다', async () => {
  IDR.registerScanned([{ ip: '10.58.3.1', serviceTag: 'G13TAG1', hostName: 'g13' }], 'root', 'P1', 'merge', 'vcC'); INV.setInventory('10.58.3.1', { system: { serviceTag: 'G13TAG1' }, collectedAt: Date.now() }); IDR.registerScanned([{ ip: '10.58.3.1', serviceTag: '', hostName: 'g13' }], 'root', 'P1', 'merge', 'vcC'); assert.ok(INV.getInventory('10.58.3.1'));
});

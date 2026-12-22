// 랙 실장도 — 2026-12-23 76회차 W 축: 규칙은 있는데 시험이 없던 자리 — 같은 장비 묶기(idrac/sameBox.js) · 그것을 쓰는 전력 합과 통합 인벤토리 · 올린 행이 가리키는 서버(onboard/rowIdentity.js).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

process.env.CENTRAL_TOKEN = 'shared-central-token-1234567890abcdef';   // 엣지가 올린 서버는 중앙(토큰이 있는 포탈)에서만 합친다
const G = await pwRig('rackr76wc'); after(() => G.done()); const { S, IDR } = G;
const { createNameClaims } = await import(`${S}/idrac/sameBox.js`); const { makeRowIdentity } = await import(`${S}/bmusage/onboard/rowIdentity.js`); const INV = await import(`${S}/idrac/invCache.js`); const FI = await import(`${S}/insights/fleetInventory.js`); const PWR = await import(`${S}/idrac/service.js`);
const watts = await (await import(`${S}/idrac/db.js`)).getDb(); const ST = await import(`${S}/collector/state.js`); const FL = await import(`${S}/central/fleet.js`);
const A = 'TAGAAA1'; const B = 'TAGBBB2'; const C = 'TAGCCC3';

test('같은 장비 묶기 — 한 장비로 품은 서버의 등록부 · 법인 · 태그를 모두 기억한다', () => {
  /** 'idrac/태그/법인/이름+이름' 목록 → 센 것은 '+', 겹친 것은 '=이름'. */
  const count = (list) => { const L = list.map((x) => { const [src, serviceTag, vcenterId, names] = x.split('/'); const [source, id] = src.split(':'); return { source, collectorId: id, remoteAgent: id, serviceTag, vcenterId, names: names.split('+') }; }); const c = createNameClaims(L); return L.map((s) => { const h = c.same(s.names, s); if (h) return `=${h}`; c.add(s.names, s); return '+'; }).join(' '); };
  for (const [what, list, want] of [
    ['이름이 달라도 태그가 같으면 한 장비다(OME 둘)', [`ome/${B}/C/db`, `ome/${B}/D/x`], '+ =db'],
    ['태그로 겹친 다른 법인의 등록도 그 장비가 품는다 — 이름만 같은 다음 엣지 서버는 따로 센다', [`idrac/${C}/C/db`, `idrac/${C}/D/db+x`, `edge:e1/${A}/C/db`], '+ =db +'],
    ['같은 태그를 두 법인이 가진 장비 — 한쪽 법인만 맞는 이름은 다른 장비다', [`edge:e1/${C}/C/db`, `edge:e1/${C}/D/x`, `idrac/${A}/C/db+x`], '+ =db +'],
    ['묶음은 등록부도 가른다 — 엣지만 품은 장비가 중앙의 다음 서버를 품는다', [`idrac/${A}/C/db+x`, `edge:e1/${B}/C/db`, `idrac/${C}//db+x`, `edge:e1/${A}/C/db`], '+ + =db =db'],
    ['법인이 맞는 장비가, 먼저 맞은 법인 모르는 이름보다 먼저다', [`edge:e1/${C}/C/x`, 'edge:e1//D/db', `idrac/${B}/C/db+x`, `idrac/${A}/C/x`], '+ + =x +'],
  ]) assert.equal(count(list), want, what);
});

const snap = { hosts: [], vcenters: [{ id: 'vcC', name: 'KR' }, { id: 'vcD', name: 'DE' }] }; let n = 0;
/** 등록 [주소 끝, 등록부 태그, 법인, 호스트명, 장비가 알린 태그, 전력] */
const scan = (ip, tag, vc, hostName, invTag = '', w = 0) => { const r = IDR.registerScanned([{ ip, serviceTag: tag, hostName }], 'root', 'x', 'merge', vc); assert.ok(r.ok, r.reason); if (invTag) INV.setInventory(ip, { system: { serviceTag: invTag }, collectedAt: Date.now() }); if (w) watts.insertMany([{ serverId: ip, watts: w, ts: Date.now() }]); };
const remote = (c, tag, vc, hostName, w) => { n += 1; ST.setRemoteHost(hostName, { collectorId: c, serverId: `r${n}`, serverName: hostName, watts: w, serviceTag: tag, hostNames: [hostName], vcenterId: vc, ts: Date.now() }); };
const edge = (agent, list) => FL.setEdgeFleet(agent, list.map(([tag, vc, name]) => ({ fleetId: tag, name, hostNames: [name], source: 'idrac', serviceTag: tag, vcenterId: vc })), Date.now());
const power = async () => (await PWR.allMeasuredPower({ hosts: [] })).map((x) => x.watts).sort((a, b) => a - b); const metal = async () => (await FI.getFleetInventory(snap)).bareMetal.map((b) => String(b.serviceTag).toUpperCase()).sort();
const clear = () => { for (const s of IDR.loadRegistry()) { INV.dropInventory?.(s.id); IDR.removeServer(s.id); } ST.clearCollectorHosts('c1'); ST.clearCollectorHosts('c2'); FL.resetEdgeFleet(); };

test('전력 합 — 엣지가 두 태그를 따로 알렸으면(Q5) 이름이 같아도 두 장비다 · 태그로 겹친 서버도 그 장비가 품는다(Q12)', async () => {
  try { scan('10.98.1.1', A, 'vcC', 'pdb1', A, 101); remote('c1', B, 'vcC', 'pdb1', 202); remote('c1', A, 'vcC', 'pdbx', 303); assert.deepEqual(await power(), [101, 202]); clear();
    scan('10.98.2.1', A, 'vcC', 'pdb2', A, 111); scan('10.98.2.2', A, 'vcD', 'pdb2', A, 112); remote('c1', B, 'vcC', 'pdb2', 222); const p = await power(); assert.equal(p.length, 2, String(p)); assert.equal(p[1], 222); } finally { clear(); }
});

test('통합 인벤토리 — 장비가 알린 태그로 두 장비를 가른다(Q10) · 태그로 겹친 엣지 서버도 그 장비가 품는다(Q11)', async () => {
  try { remote('c1', A, 'vcC', 'mdb1', 100); scan('10.98.3.1', B, 'vcC', 'mdb1', B); scan('10.98.3.2', 'TAGOLD9', 'vcC', 'mdbx', A); assert.deepEqual(await metal(), [A, B]); clear();
    scan('10.98.4.1', A, 'vcC', 'mdb2', A); edge('e1', [[A, 'vcD', 'mdb2']]); edge('e2', [[B, 'vcC', 'mdb2']]); assert.deepEqual(await metal(), [A, B]); } finally { clear(); }
});

test('올린 행이 가리키는 서버 — 이름만 맞는 OS 등록(R30 · R32 · R33 · R35 · W9o)', () => {
  const who = (idr, osr, q, hid = []) => { const r = makeRowIdentity({ idr: idr.map(([id, name, host, serviceTag, vcenterId]) => ({ id, name, host, serviceTag, vcenterId })), osr: osr.map(([id, name, host, port, vcenterId]) => ({ id, name, host, port, vcenterId })), idracKeyOf: String, hostKeyOf: String, hiddenEntry: (e) => hid.includes(e.id) }).of({ name: 'db', vc: 'C', tag: '', ik: '', oh: '', port: null, ...q }); return { i: r.exIdr?.id, o: r.exOs?.id, os: r.others.filter((z) => z.part === 'os').map((z) => [z.e.id, z.mate]), un: r.unsure?.id, many: r.many }; };
  assert.equal(who([['i0', 'db', '1', A, 'D'], ['i1', 'db', '2', '', 'D']], [['o0', 'db', '9', 22, '']], { ik: '3' }).o, 'o0', 'R30 이 행의 iDRAC 을 정하지 못했으면 짝을 따지지 않고 이름대로 간다');
  assert.deepEqual(who([['i0', 'db', '3', A, 'D'], ['i1', 'db', '1', '', 'C']], [['o0', 'db', '9', 22, 'C'], ['o1', 'db', '9', 2222, '']], { vc: '', tag: A, ik: '1', oh: '9' }), { i: 'i0', o: 'o0', os: [['o1', false]], un: 'o1', many: '' }, 'R32 누구의 것인지 모르는 OS 등록은 짝이 아니라 다른 등록이다');
  const two = [['i0', 'db2', '1', A, ''], ['i1', 'db2', '3', B, '']]; const q = { tag: A, ik: '3', oh: '8', port: 22 }; const os = [['o0', 'db2', '9', 2222, '']]; assert.deepEqual([who(two, os, q).un, who(two, os, q, ['o0']).un], ['o0', undefined], 'R33 볼 수 없는 등록은 이름도 말하지 않는다');
  assert.equal(who([['i0', 'db', '1', A, ''], ['i1', 'db', '2', B, '']], [['o0', 'db', '9', 22, 'C'], ['o1', 'db', '9', 22, 'D']], { vc: 'D', tag: A, oh: '7', port: 22 }).many, 'pair', 'R35 어느 iDRAC 의 것인지 모르는 것이 거부한 까닭이다');
  assert.equal(who([['i0', 'db', '2', '', 'C'], ['i1', 'db', '2', '', 'D']], [['o0', 'db', '9', 22, '']], { tag: C, ik: '3', oh: '8' }).many, 'pair', 'W9o 법인이 다르면 사설 주소가 같아도 한 장비라고 하지 않는다');
});

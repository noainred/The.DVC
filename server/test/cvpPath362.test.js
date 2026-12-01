import './_isolateConfig.js';
/**
 * test/cvpPath362.test.js — v3.62 ⑭ 경로 추적 회귀.
 *  ① L3 해석(모양으로 찾기 — 추정 경로) · ② 최단 경로 · 최장 일치 · ③ 경로 계산(같은 대역 · anycast · VXLAN · CVP 밖 · 못 읽음 · 못 찾음 · 고리)
 *  ④ 저장소(못 읽음은 이전 값 유지 · 해시 · 보냄) · ⑤ 중앙 정제(위임 밖 · 주소 모양 · 상한)
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cvppath362-'));
process.env.CONFIG_DIR = tmp;
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

const L3P = await import('../src/cvp/l3/parse.js');
const PT = await import('../src/cvp/pathTrace.js');
const L3S = await import('../src/cvp/l3/store.js');
const CE = await import('../src/central/cvpL3Edge.js');
const RT = await import('../src/routes/api/cvpPath.js');

const notif = (path, updates) => JSON.stringify({ notifications: [{ timestamp: '1', path, updates }] });

// ── ① L3 해석 ───────────────────────────────────────────────────────────────
test('L3 해석 — 인터페이스 IP(문자열 · {address,len} · virtual) · VRF', () => {
  const t = notif('/Sysdb/ip/config/ipIntfConfig', {
    Vlan10: { key: 'Vlan10', value: { addrWithMask: '10.1.0.2/24', virtualAddrWithMask: '10.1.0.1/24', vrf: 'TENANT' } },
    Loopback1: { key: 'Loopback1', value: { addrWithMask: { address: '10.255.0.1', len: 32 } } },
    Ethernet3: { key: 'Ethernet3', value: { addrWithMask: '0.0.0.0/0' } },
  });
  const r = L3P.parseIpIntf(t);
  const by = (intf, v) => r.ips.find((x) => x.intf === intf && x.virtual === v);
  assert.equal(by('Vlan10', false).ip, '10.1.0.2');
  assert.equal(by('Vlan10', true).ip, '10.1.0.1');
  assert.equal(by('Vlan10', true).vrf, 'TENANT');
  assert.equal(by('Loopback1', false).len, 32);
  assert.equal(r.ips.some((x) => x.ip === '0.0.0.0'), false);
});

test('L3 해석 — 경로 표(키 접두 · 다음 홉 배열 · FEC 번호) · IPv6 는 세고 버림 · 빈 응답은 못 읽음(null)', () => {
  const t = notif('/Smash/routing/status/route', {
    '10.3.0.0/24': { key: '10.3.0.0/24', value: { routeType: 'bgp', via: [{ hop: '10.255.0.2', intfId: 'Vxlan1' }, { hop: '10.255.0.3', intfId: 'Vxlan1' }] } },
    '10.9.0.0/16': { key: '10.9.0.0/16', value: { routeType: 'static', fecId: 77 } },
    '2001:db8::/64': { key: '2001:db8::/64', value: { routeType: 'connected' } },
  });
  const r = L3P.parseRoutes(t, { vrf: 'TENANT' });
  const a = r.routes.find((x) => x.prefix === '10.3.0.0/24');
  assert.equal(a.vias.length, 2);
  assert.equal(a.vrf, 'TENANT');
  assert.equal(r.v6Skipped, 1);
  const f = L3P.parseFec(notif('/Smash/forwarding/status/fec', { 77: { key: 77, value: { via: [{ hop: '10.0.0.254', intfId: 'Ethernet48' }] } } }));
  const filled = L3P.resolveFec(r.routes, f.fec);
  assert.equal(filled.find((x) => x.fec === '77').vias[0].ip, '10.0.0.254');
  assert.equal(L3P.parseRoutes('{"notifications":[]}').routes, null, '빈 응답은 읽은 것이 아니다');
  assert.equal(L3P.parseRoutes(notif('/x', { a: { key: 'a', value: { foo: 1 } } })).routes, null, '개체는 있는데 접두가 없으면 못 읽음');
});

test('L3 해석 — ARP(IP · MAC · 인터페이스)', () => {
  const t = notif('/Smash/arp/status/arpEntry', { e1: { key: { addr: '10.0.0.254', intfId: 'Ethernet48' }, value: { ethAddr: '00:1c:73:aa:bb:cc' } } });
  const r = L3P.parseArp(t);
  assert.equal(r.arp.length, 1);
  assert.equal(r.arp[0].mac, '001c73aabbcc');
  assert.equal(r.arp[0].ip, '10.0.0.254');
});

// ── ② 최단 경로 · 최장 일치 ─────────────────────────────────────────────────
const L = (a, aPort, b, bPort) => ({ a, aPort, b, bPort, kind: 'both' });
// leaf1 · leaf2 · spine1 · spine2 — 리프마다 스파인 둘
const LINKS = [L('leaf1', 'Ethernet49/1', 'spine1', 'Ethernet1'), L('leaf1', 'Ethernet50/1', 'spine2', 'Ethernet1'),
  L('leaf2', 'Ethernet49/1', 'spine1', 'Ethernet2'), L('leaf2', 'Ethernet50/1', 'spine2', 'Ethernet2'), L('leaf2', 'Ethernet48', 'border', 'Ethernet9')];
test('최단 경로 — 같은 길이 갈래 둘 · 포트 · 같은 장비', () => {
  const g = PT.linkGraph(LINKS);
  const p = PT.shortestPaths(g, 'leaf1', 'leaf2');
  assert.equal(p.length, 2);
  assert.deepEqual(p[0].map((h) => h.dev)[1].startsWith('spine'), true);
  const viaS1 = p.find((x) => x[1].dev === 'spine1');
  assert.equal(viaS1[0].outPort, 'Ethernet49/1');
  assert.equal(viaS1[1].inPort, 'Ethernet1');
  assert.equal(viaS1[1].outPort, 'Ethernet2');
  assert.equal(viaS1[2].inPort, 'Ethernet49/1');
  assert.deepEqual(PT.shortestPaths(g, 'leaf1', 'leaf1')[0].map((h) => h.dev), ['leaf1']);
  assert.deepEqual(PT.shortestPaths(g, 'leaf1', 'nowhere'), []);
});

test('최장 일치 — 긴 접두 · VRF 가름', () => {
  const routes = [{ vrf: 'default', net: 0, len: 0, prefix: '0.0.0.0/0' }, { vrf: 'default', net: (10 << 24) >>> 0, len: 8, prefix: '10.0.0.0/8' },
    { vrf: 'default', net: ((10 << 24) | (3 << 8)) >>> 0, len: 24, prefix: '10.0.3.0/24' }, { vrf: 'T', net: ((10 << 24) | (3 << 8)) >>> 0, len: 24, prefix: '10.0.3.0/24' }];
  assert.equal(PT.lpm(routes, '10.0.3.7').prefix, '10.0.3.0/24');
  assert.equal(PT.lpm(routes, '10.9.9.9').prefix, '10.0.0.0/8');
  assert.equal(PT.lpm(routes, '8.8.8.8').prefix, '0.0.0.0/0');
  assert.equal(PT.lpm(routes, '8.8.8.8', 'T'), null);
});

// ── ③ 경로 계산 ─────────────────────────────────────────────────────────────
const ip = (dev, intf, a, len, { vrf = 'T', virtual = false } = {}) => { const [x, y, z, w] = a.split('.').map(Number); const n = (((x << 24) | (y << 16) | (z << 8) | w) >>> 0); return { dev, intf, ip: a, len, net: len ? ((n & ((0xffffffff << (32 - len)) >>> 0)) >>> 0) : 0, vrf, virtual }; };
const IPS = [
  ip('leaf1', 'Vlan10', '10.1.0.1', 24, { virtual: true }), ip('leaf2', 'Vlan10', '10.1.0.1', 24, { virtual: true }),
  ip('leaf1', 'Vlan20', '10.2.0.1', 24, { virtual: true }), ip('leaf2', 'Vlan20', '10.2.0.1', 24, { virtual: true }),
  ip('leaf2', 'Vlan30', '10.3.0.1', 24), ip('leaf2', 'Vlan90', '10.9.1.1', 24),
  ip('leaf1', 'Loopback1', '10.255.0.1', 32, { vrf: 'default' }), ip('leaf2', 'Loopback1', '10.255.0.2', 32, { vrf: 'default' }),
];
const end = (label, ipA, dev, port) => ({ label, ip: ipA, edge: dev ? { dev, port } : null });
const routeTo = (prefix, vias, vrf = 'T') => { const [b, len] = prefix.split('/'); const r = ip('x', 'x', b, Number(len)); return { vrf, prefix, len: r.len, net: r.net, type: 'bgp', vias }; };

test('경로 — 같은 대역이면 L2 · 스파인 갈래 둘 · 끝 포트', () => {
  const t = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.1.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: IPS });
  assert.equal(t.mode, 'l2');
  assert.equal(t.status, 'ok');
  assert.equal(t.paths.length, 2);
  assert.equal(t.ecmp.found, 2);
  assert.equal(t.paths[0].hops[0].inPort, 'Ethernet5');
  assert.equal(t.paths[0].hops.at(-1).outPort, 'Ethernet6');
  assert.equal(t.paths[0].hops.at(-1).role, 'edge-b');
  assert.equal(t.paths[0].complete, true);
});

test('경로 — 대역이 달라도 가장자리 장비가 B 대역 SVI 를 가지면(anycast) 거기서 connected → B 리프까지', () => {
  const t = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.2.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: IPS, l3: new Map() });
  assert.equal(t.mode, 'l3');
  assert.equal(t.status, 'ok');
  assert.equal(t.steps.find((s) => s.kind === 'connected').hostname, 'leaf1');
  assert.deepEqual(t.paths[0].hops.map((h) => h.dev), ['leaf1', t.paths[0].hops[1].dev, 'leaf2']);
});

test('경로 — 경로 표의 VXLAN 다음 홉(VTEP 루프백) → 언더레이 최단 경로 · ECMP 갈래 표시', () => {
  const l3 = new Map([['leaf1', { routes: [routeTo('10.3.0.0/24', [{ ip: '10.255.0.2', intf: 'Vxlan1' }, { ip: '10.255.0.3', intf: 'Vxlan1' }])], arp: [] }]]);
  const t = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.3.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: IPS, l3 });
  // 두 번째 다음 홉(10.255.0.3)은 CVP 장비가 아니다 — 갈래 둘 가운데 하나는 이어지고 하나는 끊긴다(갈래마다 끝 상태)
  assert.equal(t.status, 'partial');
  assert.equal(t.ecmp.found, 2);
  assert.equal(t.paths.length, 2, 'ECMP 갈래를 펼친다(첫 갈래만 그리지 않는다)');
  const p = t.paths.find((x) => x.complete).hops;
  assert.deepEqual([p[0].dev, p.at(-1).dev], ['leaf1', 'leaf2']);
  assert.equal(p.at(-1).outPort, 'Ethernet6');
  assert.ok(t.notes.some((n) => /ECMP/.test(n)));
  assert.equal(p[0].outPort != null, true, '게이트웨이에서 나가는 포트가 이어진다');
  assert.equal(t.paths.find((x) => !x.complete).gaps[0].kind, 'outside');
});

test('경로 — CVP 밖 다음 홉에서 끊고(ARP MAC) B 쪽 구간을 따로', () => {
  const l3 = new Map([['leaf1', { routes: [routeTo('10.9.0.0/16', [{ ip: '10.0.0.254', intf: 'Ethernet48' }])], arp: [{ ip: '10.0.0.254', mac: '001c73aabbcc' }] }]]);
  const t = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.9.1.5', 'leaf2', 'Ethernet7'), links: LINKS, ips: IPS, l3 });
  assert.equal(t.status, 'partial');
  const g = t.gaps.find((x) => x.kind === 'outside');
  assert.equal(g.nh, '10.0.0.254');
  assert.equal(g.mac, '001c73aabbcc');
  assert.ok(t.bSide && t.bSide.at(-1).dev === 'leaf2');
  assert.equal(t.paths[0].complete, false);
});

test('경로 — 경로 표를 못 읽은 게이트웨이에서 끊는다 · 위치 못 찾음 · 고리', () => {
  const t = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.3.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: IPS, l3: new Map() });
  assert.equal(t.gaps[0].kind, 'routes-unread');
  // 읽었는데 아직 안 실은 장비 — needs 로 돌려준다(호출부가 싣고 다시 부른다)
  const pend = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.3.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: IPS, l3: new Map(), l3Read: new Set(['leaf1']) });
  assert.deepEqual(pend.needs, ['leaf1']);
  const u = PT.tracePath({ a: end('A', '10.1.0.5', null), b: end('B', '10.3.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: IPS });
  assert.equal(u.status, 'unknown');
  assert.match(u.gaps[0].reason, /찾지 못함 ≠ 없음/);
  // 고리: leaf1 → leaf2 → leaf1(서로를 다음 홉으로)
  const l3 = new Map([
    ['leaf1', { routes: [routeTo('10.77.0.0/16', [{ ip: '10.255.0.2', intf: 'Vxlan1' }])] }],
    ['leaf2', { routes: [routeTo('10.77.0.0/16', [{ ip: '10.255.0.1', intf: 'Vxlan1' }])] }],
  ]);
  const ips2 = [...IPS, ip('leaf2', 'Vlan77', '10.78.0.1', 24)];
  const lp = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.77.1.1', 'leaf2', 'Ethernet6'), links: LINKS, ips: ips2, l3 });
  assert.ok(lp.gaps.some((x) => x.kind === 'loop'));
});

test('경로 — B 위치를 못 찾아도 주소가 있으면 L3 로 나가는 곳(CVP 밖 다음 홉)까지 그린다', () => {
  const ips = [...IPS, ip('border', 'Loopback1', '10.255.0.9', 32, { vrf: 'T' })];
  const l3 = new Map([
    ['leaf1', { routes: [routeTo('0.0.0.0/0', [{ ip: '10.255.0.9', intf: 'Vxlan1' }])] }],
    ['border', { routes: [routeTo('0.0.0.0/0', [{ ip: '192.0.2.2', intf: 'Ethernet48' }])], arp: [{ ip: '192.0.2.2', mac: '00005e000101' }] }],
  ]);
  const t = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: { label: '8.8.8.8', ip: '8.8.8.8', edge: null }, links: LINKS, ips, l3 });
  assert.equal(t.mode, 'l3');
  assert.deepEqual(t.paths[0].hops.map((h) => h.dev).at(-1), 'border');
  assert.equal(t.paths[0].hops[0].dev, 'leaf1');
  assert.equal(t.gaps.find((g) => g.kind === 'outside').mac, '00005e000101');
  const u = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: { label: 'x', ip: null, edge: null }, links: LINKS, ips });
  assert.equal(u.status, 'unknown', '주소도 위치도 없으면 모름');
});

test('경로(점검 반영) — B 대역 게이트웨이에서 B 스위치까지 링크가 없으면 끊김(예전: 이어짐으로 냄 · 게이트웨이를 B 로 표시)', () => {
  // leaf3 은 링크가 없다 — B 는 leaf3 에 붙었고 B 대역 SVI 는 leaf1 에만
  const ips = [ip('leaf1', 'Vlan10', '10.1.0.1', 24), ip('leaf1', 'Vlan50', '10.5.0.1', 24)];
  const t = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.5.0.9', 'leaf3', 'Ethernet7'), links: LINKS, ips, l3: new Map() });
  assert.notEqual(t.status, 'ok');
  assert.equal(t.paths[0].complete, false);
  assert.ok(t.gaps.some((g) => g.kind === 'no-link'));
  assert.notEqual(t.paths[0].hops.at(-1).outPort, 'Ethernet7', '다른 장비 포트를 끝에 붙이지 않는다');
});

test('경로(점검 반영) — 홉 상한에 닿으면 끊김 · 경로 표의 나가는 포트와 맞는 링크를 그린다 · SVI 주인이 닿지 않으면 그 사유', () => {
  // 나가는 포트: leaf1 → spine2 를 Ethernet50/1 로(첫 링크 Ethernet49/1 이 아니라)
  const ips = [...IPS, ip('spine2', 'Ethernet1', '10.9.9.2', 31), ip('spine2', 'Vlan99', '10.99.0.1', 24)];
  const l3 = new Map([['leaf1', { routes: [routeTo('10.99.0.0/24', [{ ip: '10.9.9.2', intf: 'Ethernet50/1' }])] }]]);
  const t = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.99.0.7', 'spine2', 'Ethernet30'), links: LINKS, ips, l3 });
  assert.equal(t.paths[0].hops[0].outPort, 'Ethernet50/1');
  assert.equal(t.paths[0].complete, true);
  // SVI 주인(leaf9)은 있지만 링크로 닿지 않음
  const u = PT.tracePath({ a: end('A', '10.7.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.3.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: [...IPS, ip('leaf9', 'Vlan70', '10.7.0.1', 24)] });
  assert.equal(u.gaps[0].kind, 'gateway-unreachable');
  assert.equal(u.status, 'unknown', '그린 경로가 0개면 일부만 이어짐이 아니다');
  // 홉 상한: r0 → r1 → … 사슬
  const chainLinks = []; const chainIps = [ip('r0', 'Vlan1', '10.1.0.1', 24)]; const chainL3 = new Map();
  for (let i = 0; i < 20; i++) {
    chainLinks.push(L(`r${i}`, 'Ethernet1', `r${i + 1}`, 'Ethernet2'));
    chainIps.push(ip(`r${i + 1}`, 'Ethernet2', `10.200.${i}.2`, 30));
    chainL3.set(`r${i}`, { routes: [routeTo('10.250.0.0/24', [{ ip: `10.200.${i}.2`, intf: 'Ethernet1' }])] });
  }
  const h = PT.tracePath({ a: end('A', '10.1.0.5', 'r0', 'Ethernet9'), b: end('B', '10.250.0.5', 'r20', 'Ethernet9'), links: chainLinks, ips: chainIps, l3: chainL3 });
  assert.ok(h.gaps.some((g) => g.kind === 'hop-limit'));
  assert.notEqual(h.status, 'ok');
});

test('경로 끝 — 위치 찾기 답에서 CVP 위치 근거 · LLDP 근거를 먼저 · VM 앞 구간', () => {
  const body = { edge: [{ agent: '', cvpId: 'c', key: 'k2', hostname: 'leaf2', port: 'Ethernet9', mac: 'aa', basis: 'nolldp', sources: ['fdb'] },
    { agent: '', cvpId: 'c', key: 'k1', hostname: 'leaf1', port: 'Ethernet5', mac: 'aa', basis: 'lldp', sources: ['cvp'] }],
  subjects: [{ type: 'vm', name: 'web01', host: 'esx01', ips: ['10.1.0.5'] }] };
  const e = RT.endOf({ kind: 'name', name: 'web01' }, body);
  assert.equal(e.edge.hostname, 'leaf1');
  assert.equal(e.ip, '10.1.0.5');
  assert.deepEqual(e.front.map((x) => x.kind), ['vm', 'host']);
});

// ── ④ 저장소 ───────────────────────────────────────────────────────────────
test('L3 저장소 — 못 읽음(null)은 이전 값 유지 · 실패 시각 · 해시가 바뀐 장비만 보낼 것 · 보냄 표시', async () => {
  await L3S.saveL3('', 'c1', [{ key: 'k1', hostname: 'leaf1', ts: 1000, ips: [{ intf: 'Vlan10', ip: '10.1.0.1', len: 24, vrf: 'T', virtual: true }], routes: [routeTo('10.3.0.0/24', [])], arp: [] }]);
  await L3S.saveL3('', 'c1', [{ key: 'k1', ts: 2000, routes: null }]);
  const x = await L3S.l3Of('', 'c1', 'k1');
  assert.equal(x.routes.length, 1, '못 읽은 주기가 이전 경로 표를 지우지 않는다');
  assert.equal(x.failAt.routes, 2000);
  const ips = await L3S.allIps();
  assert.equal(ips.rows[0].net, ((10 << 24) | (1 << 16)) >>> 0, '대역 주소를 계산해 둔다');
  const up = await L3S.unpushedL3({ cvpIds: ['c1'] });
  assert.equal(up.rows.length, 1);
  await L3S.markL3Pushed([{ cvpId: 'c1', key: 'k1', hash: up.rows[0].hash }]);
  assert.equal((await L3S.unpushedL3({ cvpIds: ['c1'] })).rows.length, 0);
  assert.equal((await L3S.unpushedL3({ cvpIds: ['other'] })).rows.length, 0, '이 엣지 몫이 아니면 보내지 않는다');
});

// ── ⑤ 중앙 정제 ────────────────────────────────────────────────────────────
test('L3 중앙 정제 — 위임 밖 거절 · 주소 모양 · 대역 계산 · 상한을 밝힘', () => {
  const owned = new Set(['c1']);
  const dropped = {};
  assert.equal(CE.cleanL3Device({ cvpId: 'x', key: 'k' }, owned, { dropped }), null);
  assert.equal(dropped.notOwned, 1);
  const c = CE.cleanL3Device({ cvpId: 'c1', key: 'k', hash: 'a'.repeat(24), ips: [{ intf: 'Vlan10', ip: '10.1.0.9', len: 24 }, { intf: '<x>', ip: '1.1.1.1', len: 8 }, { intf: 'Vlan9', ip: '010.1.1.1', len: 8 }],
    routes: [{ prefix: '10.3.0.7/24', vias: [{ ip: '10.0.0.1', intf: 'Ethernet1' }, { ip: 'bad' }] }], arp: null, ts: 9e15 }, owned, { now: 1e12, dropped });
  assert.equal(c.ips.length, 1);
  assert.equal(c.ips[0].net, ((10 << 24) | (1 << 16)) >>> 0);
  assert.equal(c.routes[0].prefix, '10.3.0.0/24', '접두는 망 주소로');
  assert.equal(c.routes[0].vias.length, 1);
  assert.equal(c.arp, null, '못 읽음은 그대로 넘긴다(이전 값 유지)');
  assert.ok(c.ts <= 1e12 + 5000, '엣지 시각은 수신 시각으로 자른다');
  assert.equal(dropped.badIp, 2);
});

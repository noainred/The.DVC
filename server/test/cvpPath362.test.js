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

test('경로 — 대역을 확인하지 못한 L2 는 이어져도 일부 확인(net-unknown) · 같은 대역 확인은 ok(반증 P2)', () => {
  const noIp = PT.tracePath({ a: end('A', null, 'leaf1', 'Ethernet5'), b: end('B', '10.1.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: IPS });
  assert.equal(noIp.mode, 'l2');
  assert.equal(noIp.status, 'partial');
  assert.equal(noIp.gaps[0].kind, 'net-unknown');
  const noSvi = PT.tracePath({ a: end('A', '192.168.10.5', 'leaf1', 'Ethernet5'), b: end('B', '172.16.99.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: IPS });
  assert.equal(noSvi.status, 'partial', 'SVI 가 없으면 게이트웨이(CVP 밖)를 건너뛰었을 수 있다');
  assert.equal(noSvi.paths[0].complete, true, '그린 경로 자체는 끝까지 이어진다');
  const same = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.1.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: IPS });
  assert.equal(same.status, 'ok');
  const amb = PT.tracePath({ a: { ...end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), ambiguous: 2 }, b: end('B', '10.1.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: IPS });
  assert.equal(amb.status, 'partial', '끝을 하나로 못 정하면 일부 확인');
  assert.equal(amb.gaps[0].kind, 'end-ambiguous');
});

test('경로 — 법인(수집 노드)끼리 주소가 겹치면 같은 법인 주인을 고른다 · 행 순서와 무관(반증 P4 · 보안 F6)', () => {
  const K = (ag, d) => `${ag}\u0000c\u0000${d}`;
  const corp = (ag) => ({
    links: [L(K(ag, 'leaf1'), 'Ethernet49/1', K(ag, 'spine1'), 'Ethernet1'), L(K(ag, 'leaf2'), 'Ethernet49/1', K(ag, 'spine1'), 'Ethernet2')],
    ips: [ip(K(ag, 'leaf1'), 'Vlan10', '10.1.0.1', 24), ip(K(ag, 'spine1'), 'Ethernet1', '10.0.0.0', 31, { vrf: 'T' }), ip(K(ag, 'leaf1'), 'Ethernet49/1', '10.0.0.1', 31),
      ip(K(ag, 'spine1'), 'Ethernet2', '10.0.0.2', 31), ip(K(ag, 'leaf2'), 'Ethernet49/1', '10.0.0.3', 31), ip(K(ag, 'leaf2'), 'Vlan20', '10.2.0.1', 24)],
  });
  const X = corp('edgeX'); const Y = corp('edgeY');
  const l3 = new Map([
    [K('edgeX', 'leaf1'), { routes: [routeTo('10.2.0.0/24', [{ ip: '10.0.0.0', intf: 'Ethernet49/1' }])] }],
    [K('edgeX', 'spine1'), { routes: [routeTo('10.2.0.0/24', [{ ip: '10.0.0.3', intf: 'Ethernet2' }])] }],
    [K('edgeY', 'spine1'), { routes: [] }],
  ]);
  const run = (ips) => PT.tracePath({ a: end('A', '10.1.0.5', K('edgeX', 'leaf1'), 'Ethernet5'), b: end('B', '10.2.0.6', K('edgeX', 'leaf2'), 'Ethernet6'),
    links: [...X.links, ...Y.links], ips, l3 });
  const r1 = run([...Y.ips, ...X.ips]); const r2 = run([...X.ips, ...Y.ips]);
  assert.equal(r1.status, 'ok');
  assert.deepEqual(r1.paths[0].hops.map((h) => h.dev), r2.paths[0].hops.map((h) => h.dev), 'DB 행 순서가 결과를 바꾸지 않는다');
  assert.ok(r1.paths[0].hops.every((h) => h.dev.startsWith('edgeX')), '다른 법인 장비로 건너가지 않는다');
  assert.ok(!r1.steps.some((x) => String(x.dev).startsWith('edgeY')), '다른 법인 경로 표를 근거로 보이지 않는다');
});

test('주인 고르기 — 이웃이 아닌 다음 홉(루프백)은 같은 법인 장비를 먼저 · 대역(SVI)도 같은 법인 먼저(반증 P4 · 보안 F6)', () => {
  const K = (ag, d) => `${ag}\u0000c\u0000${d}`;
  const g = PT.linkGraph([L(K('X', 'leaf1'), 'Ethernet1', K('X', 'spine1'), 'Ethernet1'), L(K('X', 'spine1'), 'Ethernet2', K('X', 'border'), 'Ethernet1'),
    L(K('Y', 'leaf1'), 'Ethernet1', K('Y', 'spine1'), 'Ethernet1'), L(K('Y', 'spine1'), 'Ethernet2', K('Y', 'border'), 'Ethernet1')]);
  // X 의 leaf1 에서 루프백 10.255.0.9(이웃 아님) — X border 와 Y border 가 같은 주소
  const owners = [{ dev: K('A-corp', 'border'), vrf: 'default' }, { dev: K('X', 'border'), vrf: 'default' }, { dev: K('Y', 'border'), vrf: 'default' }];
  const pk = PT.pickOwner(owners, K('X', 'leaf1'), 'default', { g });
  assert.equal(pk.pick.dev, K('X', 'border'), '같은 법인 장비(키 순으로 앞선 다른 법인보다 먼저)');
  assert.equal(pk.cross, false);
  const other = PT.pickOwner([owners[2]], K('X', 'leaf1'), 'default', { g });
  assert.equal(other.cross, true, '다른 법인 장비뿐이면 cross 로 밝힌다');
  // 대역: A 의 대역 SVI 가 두 법인에 있으면 A 쪽 법인 것을 게이트웨이로
  const ips = [ip(K('A-corp', 'leaf1'), 'Vlan10', '10.1.0.1', 24), ip(K('X', 'leaf1'), 'Vlan10', '10.1.0.1', 24), ip(K('X', 'leaf1'), 'Vlan20', '10.2.0.1', 24)];
  const t = PT.tracePath({ a: end('A', '10.1.0.5', K('X', 'leaf1'), 'Ethernet5'), b: end('B', '10.2.0.6', K('X', 'leaf1'), 'Ethernet6'),
    links: [L(K('X', 'leaf1'), 'Ethernet1', K('X', 'spine1'), 'Ethernet1')], ips });
  assert.equal(t.steps.find((x) => x.kind === 'gateway').dev, K('X', 'leaf1'));
  assert.equal(t.status, 'ok');
});

test('주인 고르기 · 가까운 게이트웨이(BFS 한 번) · 대역 색인(긴 접두)', () => {
  const g = PT.linkGraph(LINKS);
  // LLDP 이웃이 같은 VRF 다른 장비보다 앞선다 · 같은 등급 같은 VRF 둘이면 모호
  const o = [{ dev: 'zzz', vrf: 'T' }, { dev: 'spine2', vrf: 'X' }, { dev: 'spine1', vrf: 'T' }];
  assert.equal(PT.pickOwner(o, 'leaf1', 'T', { g }).pick.dev, 'spine1');
  assert.equal(PT.pickOwner([{ dev: 'aaa', vrf: 'T' }, { dev: 'spine2', vrf: 'T' }], 'leaf1', 'T', { g }).pick.dev, 'spine2', 'LLDP 이웃이 키 순보다 먼저');
  assert.equal(PT.pickOwner([{ dev: 'spine1', vrf: 'X' }, { dev: 'spine2', vrf: 'T' }], 'leaf1', 'T', { g }).pick.dev, 'spine2', '같은 등급이면 같은 VRF 먼저');
  assert.equal(PT.pickOwner([{ dev: 'spine1', vrf: 'X' }, { dev: 'spine2', vrf: 'T' }], 'leaf1', 'T', { g, ignoreVrf: true }).pick.dev, 'spine1', 'VXLAN(VRF 무시)은 키 순');
  const two = PT.pickOwner([{ dev: 'spine2', vrf: 'T' }, { dev: 'spine1', vrf: 'T' }], 'leaf1', 'T', { g });
  assert.equal(two.pick.dev, 'spine1', '같은 등급이면 장비 키 순');
  assert.equal(two.ambiguous, 2);
  // 가까운 주인: border 는 leaf2 에 바로 · spine1 은 leaf2 에서 1홉
  assert.equal(PT.nearestOwner(g, 'leaf2', [{ dev: 'leaf1' }, { dev: 'border' }]).owner.dev, 'border');
  assert.equal(PT.nearestOwner(g, 'leaf1', [{ dev: 'spine2' }, { dev: 'spine1' }]).owner.dev, 'spine1', '같은 거리면 장비 키 순');
  assert.deepEqual(PT.nearestOwner(g, 'leaf1', [{ dev: 'island' }]), { owner: null, unreachable: true });
  const idx = PT.ipIndex([ip('a', 'Vlan1', '10.0.0.1', 8), ip('b', 'Vlan2', '10.1.0.1', 16), ip('c', 'Vlan3', '10.1.2.1', 24)]);
  assert.deepEqual(idx.subnet('10.1.2.9').map((x) => x.dev), ['c']);
  assert.deepEqual(idx.subnet('10.1.9.9').map((x) => x.dev), ['b']);
  assert.deepEqual(idx.subnet('10.9.9.9').map((x) => x.dev), ['a']);
  assert.deepEqual(idx.subnet('11.0.0.1'), []);
});

test('경로 끝 — IP 로 찾으면 ARP 가 아는 그 IP 의 NIC 포트 · 이름 대상의 IP 는 고른 NIC 의 것(반증 P3)', () => {
  const body = { edge: [{ agent: '', cvpId: 'c', key: 'bk', hostname: 'leafBK', port: 'Ethernet7', mac: 'm2', basis: 'lldp', sources: ['cvp'] },
    { agent: '', cvpId: 'c', key: 'k1', hostname: 'leaf1', port: 'Ethernet5', mac: 'm1', basis: 'lldp', sources: ['fdb'] }],
  subjects: [{ type: 'vm', name: 'app01', ips: ['10.9.0.5', '10.1.0.5'] }] };
  const byIp = RT.endOf({ kind: 'ip', ip: '10.1.0.5' }, body, { ipMacs: new Set(['m1']) });
  assert.equal(byIp.edge.hostname, 'leaf1', 'IP 의 NIC(m1) 포트');
  assert.equal(byIp.ambiguous, undefined);
  const noArp = RT.endOf({ kind: 'ip', ip: '10.1.0.5' }, body);
  assert.equal(noArp.ambiguous, 2, 'ARP 근거가 없고 다른 장비에 다른 MAC 이면 모호');
  const byName = RT.endOf({ kind: 'name', name: 'app01' }, body, { macIps: new Set(['10.1.0.5']) });
  assert.equal(byName.ip, '10.1.0.5', '고른 NIC(m2 가 아니라 ARP 가 맞는 주소)');
  const byName0 = RT.endOf({ kind: 'name', name: 'app01' }, { ...body, edge: [body.edge[0]] });
  assert.equal(byName0.ambiguous, 2, 'IP 가 둘인데 NIC 를 대조하지 못하면 모호');
});

test('L3 해석 — 직접 연결 경로의 0.0.0.0 다음 홉은 주소가 아니다(인터페이스만)', () => {
  const v = L3P.viasOf({ via: { hop: '0.0.0.0', intfId: 'Vlan10' } });
  assert.deepEqual(v, [{ ip: null, intf: 'Vlan10' }]);
});

test('경로 — 다음 홉 주소 없이 인터페이스만 있는 경로는 직접 연결이 아니다: LLDP 이웃이 CVP 면 잇고 · 아니면 그 포트에서 끊는다(반증 N1)', () => {
  const ipsN = [...IPS.filter((x) => x.intf !== 'Vlan30')];   // B 대역 SVI 없음(방화벽 뒤)
  const fw = new Map([['leaf1', { routes: [{ ...routeTo('10.3.0.0/24', [{ ip: null, intf: 'Ethernet48' }]), type: 'static' }] }]]);
  const t = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.3.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: ipsN, l3: fw });
  assert.notEqual(t.status, 'ok', '방화벽을 건너뛴 경로를 지어내지 않는다');
  assert.equal(t.gaps.find((g) => g.kind === 'outside')?.intf, 'Ethernet48');
  // 인터페이스가 CVP 장비(spine1)로 이어지면 그 장비로 따라간다
  const viaSpine = new Map([['leaf1', { routes: [{ ...routeTo('10.3.0.0/24', [{ ip: null, intf: 'Ethernet49/1' }]), type: 'static' }] }],
    ['spine1', { routes: [{ ...routeTo('10.3.0.0/24', [{ ip: null, intf: 'Ethernet2' }]), type: 'static' }] }]]);
  const t2 = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.3.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: IPS, l3: viaSpine });
  assert.equal(t2.status, 'ok');
  assert.deepEqual(t2.paths[0].hops.map((h) => h.dev), ['leaf1', 'spine1', 'leaf2']);
  // 경로 종류가 connected 면 직접 연결
  const conn = new Map([['leaf1', { routes: [{ ...routeTo('10.3.0.0/24', [{ ip: null, intf: 'Vlan30' }]), type: 'connected' }] }]]);
  const t3 = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.3.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: ipsN, l3: conn });
  assert.equal(t3.steps.some((x) => x.kind === 'route' && x.type === 'connected'), true);
  assert.equal(t3.gaps.length, 0);
});

test('경로 — 포트 채널로 나가는 경로는 멤버 포트의 LLDP 링크로 잇는다 · 못 이으면 논리 인터페이스라고 밝힌다(반증 N1\')', () => {
  const po = new Map([['leaf1', { routes: [{ ...routeTo('10.3.0.0/24', [{ ip: null, intf: 'Port-Channel10' }]), type: 'static' }] }],
    ['spine1', { routes: [{ ...routeTo('10.3.0.0/24', [{ ip: '10.0.0.9', intf: 'Ethernet2' }]), type: 'bgp' }] }]]);
  const ipsP = [...IPS, ip('leaf2', 'Ethernet49/1', '10.0.0.9', 31)];
  const lagOf = (dev, port) => (dev === 'leaf1' && port === 'Ethernet49/1' ? 'Port-Channel10' : null);
  const t = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.3.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: ipsP, l3: po, lagOf });
  assert.equal(t.paths[0].hops[1].dev, 'spine1', '멤버 포트(Ethernet49/1)의 링크로 spine1 에 잇는다');
  assert.equal(t.paths[0].hops[0].outPort, 'Ethernet49/1');
  const t2 = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.3.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: ipsP, l3: po });
  assert.match(t2.gaps.find((g) => g.kind === 'outside').reason, /논리 인터페이스/);
});

test('경로 — 포트 채널 멤버가 두 이웃(MLAG 스파인 쌍)으로 가면 둘 다 갈래로(반증 N1\'\')', () => {
  const po = new Map([['leaf1', { routes: [{ ...routeTo('10.3.0.0/24', [{ ip: null, intf: 'Port-Channel10' }]), type: 'static' }] }],
    ['spine1', { routes: [{ ...routeTo('10.3.0.0/24', [{ ip: null, intf: 'Ethernet2' }]), type: 'static' }] }],
    ['spine2', { routes: [{ ...routeTo('10.3.0.0/24', [{ ip: null, intf: 'Ethernet2' }]), type: 'static' }] }]]);
  const lagOf = (dev, port) => (dev === 'leaf1' && /^Ethernet(49|50)\/1$/.test(port) ? 'Port-Channel10' : null);
  const t = PT.tracePath({ a: end('A', '10.1.0.5', 'leaf1', 'Ethernet5'), b: end('B', '10.3.0.6', 'leaf2', 'Ethernet6'), links: LINKS, ips: IPS, l3: po, lagOf });
  assert.equal(t.ecmp.found, 2);
  assert.deepEqual(t.paths.map((p) => p.hops[1].dev).sort(), ['spine1', 'spine2']);
  assert.equal(t.status, 'ok');
});

test('경로 끝 — 같은 스위치의 다른 포트에 붙은 두 NIC 는 모호(반증 N2) · 같은 MAC 두 포트(MLAG)는 모호 아님', () => {
  const e = (port, mac, src = 'fdb') => ({ agent: '', cvpId: 'c', key: 'k1', hostname: 'leaf1', port, mac, basis: 'lldp', sources: [src] });
  assert.equal(RT.endOf({ kind: 'ip', ip: '10.1.0.5' }, { edge: [e('Ethernet7', 'm2', 'cvp'), e('Ethernet5', 'm1')] }).ambiguous, 2);
  assert.equal(RT.endOf({ kind: 'ip', ip: '10.1.0.5' }, { edge: [e('Ethernet7', 'm1', 'cvp'), { ...e('Ethernet7', 'm1'), key: 'k2', hostname: 'leaf2' }] }).ambiguous, undefined);
});

test('L3 통째 교체 — 엣지에 없는 종류는 중앙에서도 비운다(need 되풀이 없음 — 반증 L1)', async () => {
  const H = (c) => c.repeat(24);
  // 중앙에 옛 경로 표(해시 b)가 있다
  await L3S.saveL3('edgeL', 'cL', [{ key: 'd1', ts: 1, hashes: { ips: H('a'), routes: H('b'), arp: null }, ips: [], routes: [routeTo('10.9.0.0/16', [])] }], { now: 1000 });
  // 엣지 줄이 새로 생겼고 경로 표는 못 읽는 중 — 통째 교체로 ips 만 싣는다
  const c = CE.cleanL3Device({ cvpId: 'cL', key: 'd1', ts: 2, full: true, hashes: { ips: H('a'), routes: null, arp: null }, failAt: { routes: 1500 }, ips: [] }, new Set(['cL']), { now: 2000 });
  assert.equal(c.full, true);
  const r = await CE.importEdgeL3('edgeL', { devices: [{ cvpId: 'cL', key: 'd1', ts: 2, full: true, hashes: { ips: H('a'), routes: null, arp: null }, failAt: { routes: 1500 }, ips: [] }] }, new Set(['cL']), { now: 2000, deviceKeysOf: async () => new Set(['d1']) });
  assert.equal(r.acks.length, 1, '받았다 — need 를 되풀이하지 않는다');
  assert.equal(r.need.length, 0);
  const x = await L3S.l3Of('edgeL', 'cL', 'd1');
  assert.equal(x.routes, null, '엣지에 없는 옛 경로 표를 들고 있지 않는다');
  assert.equal(x.failAt.routes, 1500, '못 읽음 시각은 남긴다');
  // 엣지 쪽: 처음 전송은 full 표지
  await L3S.saveL3('', 'cE', [{ key: 'd9', ts: 5, ips: [], routes: null }], { now: 5 });
  const up = await L3S.pendingL3({ cvpIds: ['cE'], now: 10 });
  assert.equal(up.rows[0].full, true);
});

// ── ④ 저장소 ───────────────────────────────────────────────────────────────
test('L3 저장소 — 못 읽음(null)은 이전 값 유지 · 실패 시각 · 처음은 통째로 · 바뀐 종류만 · 살아 있음 · need 뒤 통째로', async () => {
  const T0 = 1_000_000;
  await L3S.saveL3('', 'c1', [{ key: 'k1', hostname: 'leaf1', ts: T0, ips: [{ intf: 'Vlan10', ip: '10.1.0.1', len: 24, vrf: 'T', virtual: true }], routes: [routeTo('10.3.0.0/24', [])], arp: [{ ip: '10.1.0.5', mac: 'aabbccddeeff', intf: 'Vlan10', vrf: 'T' }] }], { now: T0 });
  await L3S.saveL3('', 'c1', [{ key: 'k1', ts: T0 + 1000, routes: null }], { now: T0 + 1000 });
  const x = await L3S.l3Of('', 'c1', 'k1');
  assert.equal(x.routes.length, 1, '못 읽은 주기가 이전 경로 표를 지우지 않는다');
  assert.equal(x.failAt.routes, T0 + 1000);
  const ips = await L3S.allIps();
  assert.equal(ips.rows[0].net, ((10 << 24) | (1 << 16)) >>> 0, '대역 주소를 계산해 둔다');
  assert.equal((await L3S.allIps()).rows, ips.rows, '세대가 같으면 기억한 색인을 그대로');
  assert.equal((await L3S.arpByIp('10.1.0.5')).rows[0].mac, 'aabbccddeeff', 'ARP 주소 색인');
  // 처음 = 통째로(세 종류 모두) · 실패 시각 동봉
  let up = await L3S.pendingL3({ cvpIds: ['c1'], now: T0 + 2000 });
  assert.equal(up.rows.length, 1);
  assert.ok(Array.isArray(up.rows[0].ips) && Array.isArray(up.rows[0].routes) && Array.isArray(up.rows[0].arp));
  assert.equal(up.rows[0].failAt.routes, T0 + 1000, '못 읽음 시각도 간다(점검 F3)');
  assert.equal((await L3S.pendingL3({ cvpIds: ['other'], now: T0 + 2000 })).rows.length, 0, '이 엣지 몫이 아니면 보내지 않는다');
  const r0 = up.rows[0];
  await L3S.markL3Pushed([{ cvpId: 'c1', key: 'k1', hashes: r0.hashes, state: r0._state }], { now: T0 + 2000 });
  assert.equal((await L3S.pendingL3({ cvpIds: ['c1'], now: T0 + 3000 })).rows.length, 0, '보냈으면 없음');
  // ARP 만 바뀜 → ARP 만 싣는다(경로 표를 다시 보내지 않는다 — 점검 F1 · 성능 #11)
  await L3S.saveL3('', 'c1', [{ key: 'k1', ts: T0 + 4000, arp: [] }], { now: T0 + 4000 });
  up = await L3S.pendingL3({ cvpIds: ['c1'], now: T0 + 5000 });
  assert.equal(up.rows.length, 1);
  assert.ok(Array.isArray(up.rows[0].arp));
  assert.equal(up.rows[0].routes, undefined, '바뀌지 않은 경로 표는 싣지 않는다');
  assert.equal(up.rows[0].ips, undefined);
  await L3S.markL3Pushed([{ cvpId: 'c1', key: 'k1', hashes: up.rows[0].hashes, state: up.rows[0]._state }], { now: T0 + 5000 });
  // 시각만 바뀜(못 읽음) → 바로 beat
  await L3S.saveL3('', 'c1', [{ key: 'k1', ts: T0 + 6000, ips: null }], { now: T0 + 6000 });
  up = await L3S.pendingL3({ cvpIds: ['c1'], now: T0 + 7000 });
  assert.equal(up.rows.length, 1);
  assert.equal(up.rows[0].beat, true, '내용이 그대로면 살아 있음만');
  assert.equal(up.rows[0].failAt.ips, T0 + 6000);
  await L3S.markL3Pushed([{ cvpId: 'c1', key: 'k1', hashes: up.rows[0].hashes, state: up.rows[0]._state }], { now: T0 + 7000 });
  // 6시간 뒤 → beat(중앙 줄이 7일 뒤 지워지지 않게 — 점검 H1 · F2)
  assert.equal((await L3S.pendingL3({ cvpIds: ['c1'], now: T0 + 8000 })).rows.length, 0);
  up = await L3S.pendingL3({ cvpIds: ['c1'], now: T0 + 7000 + L3S.BEAT_MS + 1 });
  assert.equal(up.rows[0]?.beat, true, '6시간마다 살아 있음');
  // need → 다음에 통째로(beat ↔ need 되풀이 없음)
  await L3S.markL3Pushed([{ cvpId: 'c1', key: 'k1', need: true }]);
  up = await L3S.pendingL3({ cvpIds: ['c1'], now: T0 + 9000 });
  assert.notEqual(up.rows[0].beat, true, 'need 뒤에는 beat 가 아니라 통째로');
  assert.ok(Array.isArray(up.rows[0].routes) && Array.isArray(up.rows[0].ips));
});

test('L3 저장소 — 못 읽기만 한 장비도 처음엔 줄을 만든다(beat ↔ need 되풀이 방지) · 바이트 예산 · 건너뛸 장비', async () => {
  await L3S.saveL3('', 'c2', [{ key: 'f1', ts: 5000, ips: null, routes: null, arp: null }], { now: 5000 });
  let up = await L3S.pendingL3({ cvpIds: ['c2'], now: 6000 });
  assert.equal(up.rows.length, 1);
  assert.notEqual(up.rows[0].beat, true, '중앙이 모르는 장비는 beat 로 보내지 않는다');
  assert.equal(up.rows[0].failAt.routes, 5000);
  // 중앙 쪽 적재 → 해시(모두 null)가 같다 → beat 를 받아 준다
  const CEN = 'edgeX';
  await L3S.saveL3(CEN, 'c2', [{ key: 'f1', ts: 6000, hashes: up.rows[0].hashes, failOf: up.rows[0].failAt, atOf: up.rows[0].at }], { now: 6000 });
  assert.deepEqual(await L3S.beatL3(CEN, 'c2', { key: 'f1', hashes: up.rows[0].hashes, at: {}, failAt: { routes: 7000 } }, { now: 7000 }), { ok: true });
  assert.equal((await L3S.l3Of(CEN, 'c2', 'f1')).failAt.routes, 7000);
  assert.deepEqual(await L3S.beatL3(CEN, 'c2', { key: 'f1', hashes: { ips: 'a'.repeat(24), routes: null, arp: null } }, { now: 7000 }), { need: true }, '해시가 다르면 need');
  assert.deepEqual(await L3S.beatL3(CEN, 'c2', { key: 'nope', hashes: {} }), { need: true }, '줄이 없으면 need');
  // 바이트 예산 — 큰 장비 둘이면 한 묶음에 하나(첫 장비는 늘 싣는다)
  const big = Array.from({ length: 3000 }, (_, i) => routeTo(`10.${(i >> 8) & 255}.${i & 255}.0/24`, [{ ip: '10.0.0.1', intf: 'Ethernet1' }]));
  await L3S.saveL3('', 'c3', [{ key: 'b1', ts: 1, routes: big }, { key: 'b2', ts: 2, routes: big }], { now: 10 });
  up = await L3S.pendingL3({ cvpIds: ['c3'], maxBytes: 200_000, now: 20 });
  assert.equal(up.rows.length, 1);
  assert.equal(up.left, true, '남은 장비가 있다고 알린다');
  await L3S.holdL3([{ cvpId: 'c3', key: 'b1' }], 1000);
  up = await L3S.pendingL3({ cvpIds: ['c3'], maxBytes: 200_000, maxDevices: 1, now: 20 });
  assert.equal(up.rows[0]?.key, 'b2', '보류 장비는 SQL 에서 걸러 다른 장비를 막지 않는다(반증 S1 — maxDevices 1 에서도)');
  assert.equal(await L3S.heldL3Count({ now: 20 }), 1);
  up = await L3S.pendingL3({ cvpIds: ['c3'], maxBytes: 200_000, now: 2000 });
  assert.ok(up.rows.some((r) => r.key === 'b1'), '보류가 끝나면 다시 보낸다');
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

test('L3 중앙 적재 — 장비 목록에 없는 장비 거절 · 목록을 못 읽으면 받지 않음 · 엣지 해시로 대조 · beat · need', async () => {
  const owned = new Set(['c9']);
  const keys = new Set(['k1']);
  const H = (ch) => ch.repeat(24);
  const body = { devices: [
    { cvpId: 'c9', key: 'k1', ts: 100, hashes: { ips: H('a'), routes: H('b'), arp: null }, ips: [{ intf: 'Vlan10', ip: '10.9.0.1', len: 24 }], routes: [{ prefix: '10.8.0.0/16', vias: [{ ip: '0.0.0.0', intf: 'Ethernet1' }] }] },
    { cvpId: 'c9', key: 'ghost', ts: 100, hashes: { ips: H('c'), routes: null, arp: null }, ips: [] },
  ] };
  let r = await CE.importEdgeL3('edgeY', body, owned, { now: 1000, deviceKeysOf: async () => keys });
  assert.deepEqual(r.acks.map((a) => a.key), ['k1']);
  assert.equal(r.dropped.unknownDevice, 1, '장비 레코드로 보고되지 않은 장비는 받지 않는다(점검 F6)');
  const got = await L3S.l3Of('edgeY', 'c9', 'k1');
  assert.equal(got.routes[0].vias.length, 1);
  assert.equal(got.routes[0].vias[0].ip, null, '0.0.0.0 다음 홉은 주소로 쓰지 않는다');
  r = await CE.importEdgeL3('edgeY', body, owned, { now: 1000, deviceKeysOf: async () => null });
  assert.equal(r.acks.length, 0);
  assert.equal(r.dropped.deviceListUnreadable, 2, '장비 목록을 못 읽으면 받지 않는다(빈 목록으로 치지 않는다)');
  // beat — 엣지 해시와 같으면 받음 · 다르면 need
  r = await CE.importEdgeL3('edgeY', { devices: [{ cvpId: 'c9', key: 'k1', beat: true, hashes: { ips: H('a'), routes: H('b'), arp: null }, at: { ips: 900 }, failAt: { arp: 950 } }] }, owned, { now: 1000, deviceKeysOf: async () => keys });
  assert.equal(r.acks.length, 1);
  assert.equal((await L3S.l3Of('edgeY', 'c9', 'k1')).failAt.arp, 950);
  r = await CE.importEdgeL3('edgeY', { devices: [{ cvpId: 'c9', key: 'k1', beat: true, hashes: { ips: H('z'), routes: H('b'), arp: null } }] }, owned, { now: 1000, deviceKeysOf: async () => keys });
  assert.deepEqual(r.need, [{ cvpId: 'c9', key: 'k1' }]);
  // 일부 종류만 실었는데 중앙의 나머지 종류가 다르다 → need(엣지가 통째로 다시)
  r = await CE.importEdgeL3('edgeY', { devices: [{ cvpId: 'c9', key: 'k1', ts: 100, hashes: { ips: H('a'), routes: H('d'), arp: H('e') }, arp: [] }] }, owned, { now: 1000, deviceKeysOf: async () => keys });
  assert.deepEqual(r.need.map((x) => x.key), ['k1'], '싣지 않은 경로 표가 중앙과 다르면 받았다고 하지 않는다');
});

test('L3 push 답 해석 — 종류별 해시 · need · 구버전 중앙', async () => {
  const P = await import('../src/cvp/l3/push.js');
  const H = 'f'.repeat(24);
  const a = P.l3AckOf({ saved: { l3: { acks: [{ cvpId: 'c', key: 'k', hashes: { ips: H, routes: 'x', arp: null } }, { cvpId: 1 }], need: [{ cvpId: 'c', key: 'n' }, {}] } } });
  assert.equal(a.kind, 'acked');
  assert.deepEqual(a.acks, [{ cvpId: 'c', key: 'k', hashes: { ips: H, routes: null, arp: null } }]);
  assert.deepEqual(a.need, [{ cvpId: 'c', key: 'n', need: true }]);
  assert.equal(P.l3AckOf({ saved: {} }).kind, 'old-central');
  assert.equal(P.l3AckOf(null).kind, 'unknown');
});

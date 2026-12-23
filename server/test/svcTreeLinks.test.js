/**
 * 서비스 트리의 스토리지 · 네트워크 이음 계산(svctree/links.js · routes/api/svcTreeLinks.js — 설계 docs/design/svc-inventory-vcenter-tree/README.md 14 · 15절).
 *  ① 호스트 하나의 SAN 이음 — 확정/추정 · 조닝만 · FC 없음 · 못 읽음을 가른다
 *  ② 합치기 — 모든 호스트가 확정일 때만 확정 · 확정 > 추정 > 직접 넣음 · 넣은 것과 자동이 겹치면 한 줄 · linksOf 의 n = countsOf
 *  ③ 포트 설명 색인 — 전수 대조와 같은 결과(esx1 ≠ esx10 · 주소 이름 · MAC)
 *  ④ 실제 등록부 · 스냅샷 · CVP DB — 전체 범위 · 범위 계정(다른 법인 장비가 줄 · 수 · 근거 · 판정 어디에도 없음) · 직접 맞춘 포트
 *  ⑤ 권한 없음 · 등록부 못 읽음 · CVP 자료 없음은 0 이 아니라 까닭
 *  ⑥ 가림 · 되받기(MAC 열쇠 · 주소 이름) · raw · rawAddr · 주소는 전체 범위 관리자에게만
 *  ⑦ 데이터스토어 — 구성 못 읽은 VM 은 따로 · 같은 이름이 둘이면 용량을 비운다 · 권한
 *  ⑧ 기억 — 같은 입력이면 다시 계산하지 않는다 · 바뀌면 다시 계산한다 · 동시에 부르면 한 번
 *  ⑨ 큰 규모 — 서버 4,000 · 포트 5만의 색인 대조가 서버 수에 비례해 늘지 않는다 · 계산 사이에 양보한다
 */
import './_isolateConfig.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'svctreelinks-'));
after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
Object.assign(process.env, { CONFIG_DIR: DIR, DATA_SOURCE: 'live', AUTH_ENABLED: 'true' });
fs.writeFileSync(path.join(DIR, 'runtime.json'), JSON.stringify({ dataSource: 'live' }));
fs.writeFileSync(path.join(DIR, 'permissions.json'), JSON.stringify({ schemaVersion: 3, matrix: {
  operator: ['dashboard', 'tools', 'inv.hosts', 'inv.datastores'], viewer: ['dashboard', 'tools', 'inv.hosts'],
  toolsDenied: { operator: [], viewer: ['san-switch'] } } }));

const S = await import('../src/svctree/links.js');
const L = await import('../src/routes/api/svcTreeLinks.js');
const { buildFabrics } = await import('../src/sanswitch/attribution.js');
const { matchUplinks } = await import('../src/cvp/hostMatch.js');
const stReg = await import('../src/storage/registry.js');
const stStore = await import('../src/storage/store.js');
const sanReg = await import('../src/sanswitch/registry.js');
const sanStore = await import('../src/sanswitch/store.js');
const cvpReg = await import('../src/cvp/registry.js');
const cdb = await import('../src/cvp/db.js');
const pmap = await import('../src/bmusage/portMap.js');
const pull = await import('../src/central/bmUsageEdgePull.js');
const { drainGenerator, drainGeneratorSliced } = await import('../src/util/timeSlice.js');

const HOUR = 3_600_000;
const NOW = Math.floor(Date.now() / HOUR) * HOUR;   // 정시로 떨어뜨린 실제 시각(docs/rules/common.md)
const wwn = (p, n) => `${p}:${String(n).padStart(2, '0')}`;
const HW = (n) => wwn('10:00:00:10:9b:00:00', n); const TW = (n) => wwn('50:00:09:73:00:00:00', n);
const fc = (...w) => w.map((x, i) => ({ name: `vmhba${i + 1}`, type: 'FibreChannel', wwn: x }));
const arr = (serial, p) => `SYMMETRIX::${serial}::FA-${p}D:4`;
const SN = { a1: '000100000001', a2: '000100000002', b1: '000200000001', x: '000900000009' };

/** 스위치 스냅샷 — hosts · arrays 는 [wwn, 이름], zones 는 구성원 목록 */
const swSnap = (deviceId, { hosts = [], arrays = [], zones = [], ns = true } = {}) => ({ deviceId, ok: true, collectedAt: NOW,
  ports: { list: [...hosts.map((w, i) => ({ index: i, name: `p${i}`, state: 'online', attached: [w], attachedName: `Emulex PPN-${w}` })), ...arrays.map(([w, n], i) => ({ index: 50 + i, name: `t${i}`, state: 'online', attached: [w], attachedName: n }))] },
  zoning: { available: true, zones: zones.map((m, i) => ({ name: `z${i}`, members: m })) },
  nsRoles: ns ? { ...Object.fromEntries(hosts.map((w) => [w, 'initiator'])), ...Object.fromEntries(arrays.map(([w]) => [w, 'target'])) } : {} });

// ───────── 실제 등록부 · 저장소에 심는 자료(이름 · 주소는 모두 지어낸 것) ─────────
const ST = {};
for (const [k, name, host, dc, type] of [['a1', 'stg-alpha', '192.0.2.10', 'corp-a', 'powermax'], ['a2', 'stg-beta', '192.0.2.11', 'corp-a', 'powermax'], ['b1', 'stg-gamma', '198.51.100.10', 'corp-b', 'powermax'], ['ip', '192.0.2.77', '192.0.2.78', 'corp-a', 'unity480'], ['n1', 'stg-none', '203.0.113.10', '', 'xtremio']])
  ST[k] = stReg.saveDevice({ type, name, host, username: 'u', password: 'p', datacenterId: dc }).id;
for (const k of ['a1', 'a2', 'b1']) stStore.putSnapshot({ deviceId: ST[k], ok: true, collectedAt: NOW, serial: SN[k], extra: k === 'a1' ? { model: 'PowerMax_2000' } : {} });
const SW = {};
for (const [k, name, host, dc] of [['a', 'san-alpha', '192.0.2.21', 'corp-a'], ['b', 'san-beta', '198.51.100.21', 'corp-b'], ['n', 'san-none', '203.0.113.21', '']])
  SW[k] = sanReg.saveDevice({ type: 'brocade', name, host, username: 'u', password: 'p', datacenterId: dc }).id;
// 법인 A 스위치: h1 → a1 하나(확정) · h2 → a1 · a2 둘(추정) · h3 → 조닝만 · h4 → 다른 법인에 등록된 b1
sanStore.putSnapshot(swSnap(SW.a, { hosts: [HW(1), HW(2), HW(4)], arrays: [[TW(1), arr(SN.a1, 1)], [TW(2), arr(SN.a2, 1)], [TW(5), arr(SN.b1, 1)]], zones: [[HW(1), TW(1)], [HW(2), TW(1)], [HW(2), TW(2)], [HW(3), TW(1)], [HW(4), TW(5)]] }));
// 법인 B 스위치: h5 → b1 확정. h1 의 둘째 포트도 여기 꽂혀 있다(전체 범위에서만 보인다)
sanStore.putSnapshot(swSnap(SW.b, { hosts: [HW(5), HW(11)], arrays: [[TW(3), arr(SN.b1, 2)]], zones: [[HW(5), TW(3)], [HW(11), TW(3)]] }));
sanStore.putSnapshot(swSnap(SW.n, { hosts: [HW(6)], arrays: [[TW(4), arr(SN.a1, 3)]], zones: [[HW(6), TW(4)]] }));

const CV = {};
for (const [k, name, host, dc] of [['a', 'cvp-alpha', '192.0.2.31', 'corp-a'], ['b', 'cvp-beta', '198.51.100.31', 'corp-b'], ['n', 'cvp-none', '203.0.113.31', '']])
  CV[k] = cvpReg.saveServer({ name, host, authMode: 'token', token: 'tok-test', datacenterId: dc }).id;
const MAC_KEY = '02:aa:bb:cc:dd:01';
const port = (name, desc) => ({ name, oper: 'up', admin: 'up', speedBps: 25e9, desc });
await cdb.saveDevices({ cvpId: CV.a, devices: [
  { key: 'SNA1', ts: NOW, hostname: 'leaf-a1', model: 'DCS-7050', mgmtIp: '192.0.2.41', ports: [port('Ethernet1', 'TO esx1 vmnic0'), port('Ethernet2', 'esx10_vmnic0'), port('Ethernet3', 'db-one eth0'), port('Ethernet4', '')] },
  { key: MAC_KEY, ts: NOW, hostname: '', model: 'DCS-7060', mgmtIp: '192.0.2.42', ports: [port('Ethernet1', 'esx2 vmnic1')] },
  { key: 'SNA3', ts: NOW, hostname: 'leaf-a3', model: '', ports: [port('Ethernet1', 'spare')] }] });
await cdb.saveDevices({ cvpId: CV.b, devices: [{ key: 'SNB1', ts: NOW, hostname: 'leaf-b1', model: 'DCS-7050', ports: [port('Ethernet1', 'esx1 vmnic0'), port('Ethernet2', 'db-one eth0')] }] });
await cdb.saveDevices({ cvpId: CV.n, devices: [{ key: 'SNN1', ts: NOW, hostname: 'leaf-n1', model: 'DCS-7050', ports: [port('Ethernet1', 'esx5 vmnic0')] }] });

const DC = { 'vc-a': 'corp-a', 'vc-b': 'corp-b', 'vc-n': '' };
const dcOf = (v) => DC[v] || '';
const host = (vc, name, hbas) => ({ id: `${vc}:${name}`, vcenterId: vc, name: `${name}.example.test`, hbas, nics: [] });
const mkSnap = () => ({ vcenters: [{ id: 'vc-a', name: 'vc-alpha' }, { id: 'vc-b', name: 'vc-beta' }, { id: 'vc-n', name: 'vc-none' }], vms: [],
  hosts: [host('vc-a', 'esx1', fc(HW(1), HW(11))), host('vc-a', 'esx2', fc(HW(2))), host('vc-a', 'esx3', fc(HW(3))), host('vc-a', 'esx4', fc(HW(4))), host('vc-a', 'esx10', [{ name: 'vmhba0', type: 'Block', wwn: '' }]), host('vc-a', 'esx7', undefined), host('vc-b', 'esx5', fc(HW(5))), host('vc-n', 'esx6', fc(HW(6)))],
  datastores: [{ id: 'vc-a:ds-1', vcenterId: 'vc-a', name: 'DS-1', type: 'VMFS', capacityGB: 1000, usagePct: 40, accessible: true }, { id: 'vc-a:ds-2', vcenterId: 'vc-a', name: 'DS-2', type: 'NFS', capacityGB: null, usagePct: null, accessible: false },
    { id: 'vc-a:ds-3', vcenterId: 'vc-a', name: 'DS-3', type: 'VMFS', capacityGB: 10, usagePct: 1 }, { id: 'vc-a:ds-4', vcenterId: 'vc-a', name: 'DS-3', type: 'VMFS', capacityGB: 20, usagePct: 2 }, { id: 'vc-b:ds-1', vcenterId: 'vc-b', name: 'DS-1', type: 'VMFS', capacityGB: 5, usagePct: 90 }] });
const bm = (key, vc, name, extra = {}) => ({ kind: 'bm', key, vc, name, tag: '', m: { key, name, corp: vc, serviceTag: '', usageKey: '', ...extra } });
const mkPrep = () => ({ bms: [bm('st:TAG1', 'vc-a', 'db-one', { usageKey: 'use-1', serviceTag: 'TAG1' }), bm('st:TAG2', 'vc-a', 'db-two')], osHost: new Map() });
const vm = (key, hostName, vc = 'vc-a', ds = null) => ({ d: { kind: 'vm', key, vc, hostKey: hostName ? `${vc}|${hostName}.example.test` : '', ds } });
const U = { adm: { username: 'adm', role: 'admin' }, op: { username: 'op', role: 'operator' }, view: { username: 'view', role: 'viewer' },
  opA: { username: 'opa', role: 'operator', scope: { vcenters: ['vc-a'] } }, admA: { username: 'adma', role: 'admin', scope: { vcenters: ['vc-a'] } }, opN: { username: 'opn', role: 'operator', scope: { vcenters: ['vc-n'] } } };
const dcsOf = (u) => (u.scope ? new Set(u.scope.vcenters.map(dcOf).filter(Boolean)) : null);
async function look(user, { snap = SNAP, prep = PREP, devs, gears = [] }) {
  const table = await L.linkTable({ user, snap, prep, dcOf }); const catalog = await L.gearCatalog({ user, snap, dcs: dcsOf(user) });
  const r = L.linksOf({ table, catalog, devs, gears, snap, user });
  const c = L.countsOf({ table, catalog, devs, gears }); assert.deepEqual(c, { st: r.st.n, net: r.net.n, unkSt: sumUnk(r.st), unkNet: sumUnk(r.net) }, '줄의 수 · 모르는 서버의 수와 countsOf 는 늘 같다');
  for (const k of ['st', 'net']) { assert.equal(r[k].rows.length, r[k].n); assert.equal(r[k].sure + r[k].guess + r[k].hand, r[k].n); }
  return { ...r, table, catalog };
}
const SNAP = mkSnap(); const PREP = mkPrep();
const brief = (rows) => rows.map((r) => [r.n, r.how, r.why, r.hosts]);

// ───────── ① ─────────
const idx = (serial) => ({ [SN.a1]: { id: 'A1', name: 'a1' }, [SN.a2]: { id: 'A2', name: 'a2' } })[serial] || null;
const one = (h, ...snaps) => S.sanLinksOf(h, buildFabrics(snaps), idx);
test('① 호스트 하나 — 후보가 하나면 확정 · 둘이면 둘 다 추정 · 두 포트 가운데 하나라도 추정이면 추정', () => {
  const sw = swSnap('sw1', { hosts: [HW(1), HW(2)], arrays: [[TW(1), arr(SN.a1, 1)], [TW(2), arr(SN.a2, 1)]], zones: [[HW(1), TW(1)], [HW(2), TW(1)], [HW(2), TW(2)]] });
  assert.deepEqual(one({ hbas: fc(HW(1)) }, sw), { st: [['s:A1', true]], sw: ['w:sw1'], names: [], state: 'ok', login: true });
  assert.deepEqual(one({ hbas: fc(HW(2)) }, sw).st.sort(), [['s:A1', false], ['s:A2', false]]);
  assert.deepEqual(new Map(one({ hbas: fc(HW(1), HW(2)) }, sw).st).get('s:A1'), false, '포트 하나는 확정이어도 다른 포트가 추정이면 이 호스트는 추정');
});
test('① 역할을 모르는 스위치(네임서버 자료 없음)의 후보 하나는 추정', () => {
  assert.deepEqual(one({ hbas: fc(HW(1)) }, swSnap('sw1', { hosts: [HW(1)], arrays: [[TW(1), arr(SN.a1, 1)]], zones: [[HW(1), TW(1)]], ns: false })).st, [['s:A1', false]]);
});
test('① 조닝만 된 것은 이어진 것이 아니다 — 스토리지도 스위치도 없고 ‘모름’ 도 아니다', () => {
  const sw = swSnap('sw1', { hosts: [], arrays: [[TW(1), arr(SN.a1, 1)]], zones: [[HW(3), TW(1)]] });
  assert.deepEqual(one({ hbas: fc(HW(3)) }, sw), { st: [], sw: [], names: [], state: 'none', login: false });
});
test('① 못 읽음 · FC 없음 · 스위치에서 안 보임 · 조닝을 못 봄을 가른다', () => {
  const sw = swSnap('sw1', { hosts: [HW(1)], arrays: [[TW(1), arr(SN.a1, 1)]], zones: [] });
  assert.equal(one({}, sw).state, 'unk', 'HBA 칸이 없음(REST 폴백)'); assert.equal(one({ hbas: [] }, sw).state, 'unk', '빈 목록은 못 읽은 것');
  assert.equal(one({ hbas: [{ name: 'vmhba0', type: 'Block', wwn: '' }] }, sw).state, 'nofc'); assert.equal(one({ hbas: [{ name: 'vmhba1', type: 'FibreChannel', wwn: '' }] }, sw).state, 'unk', 'FC 인데 WWN 을 못 읽음');
  assert.equal(one({ hbas: fc(HW(9)) }, sw).state, 'unk', '어느 스위치에서도 안 보임');
  const r = one({ hbas: fc(HW(1)) }, sw); assert.deepEqual([r.state, r.sw], ['unk', ['w:sw1']], '로그인은 했는데 조닝이 하나도 없으면 스토리지는 모름 · 스위치는 확정');
});
test('① 등록 안 된 어레이는 벤더 시리얼로 · 다른 호스트로 보이는 끝점은 스토리지로 세지 않는다', () => {
  const sw = swSnap('sw1', { hosts: [HW(1), HW(2)], arrays: [[TW(9), arr(SN.x, 1)], [TW(8), 'backup-host-01']], zones: [[HW(1), TW(9)], [HW(2), TW(8)]] });
  const a = one({ hbas: fc(HW(1)) }, sw); assert.deepEqual(a.st, [[`x:key:SYMMETRIX::${SN.x}`, true]]); assert.match(a.names[0][1], new RegExp(SN.x));
  const b = one({ hbas: fc(HW(2)) }, sw); assert.deepEqual([b.st, b.state], [[], 'unk']);
});

/** 알 수 없는 장비의 수 — 못 읽은 호스트 · FC 가 없는 호스트 · 호스트를 모르는 VM · 물리 서버. */
const sumUnk = (g) => ['unk', 'noFc', 'noHost', 'unkBm'].reduce((a, k) => a + (g[k] || 0), 0);

// ───────── ② ─────────
const tbl = (hosts, bms = {}, issues = {}) => ({ hosts: new Map(Object.entries(hosts)), bms: new Map(Object.entries(bms)), names: new Map(), issues: { st: null, san: null, cvp: null, port: null, ...issues } });
const cat = (keys, extra = {}) => ({ items: new Map(keys.map((k) => [k, { key: k, g: S.sideOf(k), name: `이름 ${k}`, model: 'M', kind: 'K', addr: '', dc: '', link: '', raw: k, rawAddr: false }])), issues: { st: null, san: null, cvp: null }, sure: { st: true, san: true, cvp: true }, out: new Set(), ...extra });
const H = (st, sw = [], ar = [], state = 'ok') => ({ st, sw, ar, state });
const dv = (...k) => k.map((x) => ({ d: { kind: 'vm', key: `v-${x}`, vc: 'v', hostKey: x } }));
const bd = (...k) => k.map((x) => ({ d: { kind: 'bm', key: x, vc: 'v' } }));
test('② 이어진 호스트가 모두 확정일 때만 확정 — 하나라도 추정이면 추정(why many)', () => {
  const table = tbl({ h1: H([['s:1', true]]), h2: H([['s:1', true], ['s:2', false]]), h3: H([['s:1', false]]) }); const catalog = cat(['s:1', 's:2']);
  const r = (d) => S.linksView({ table, catalog, devs: d }).st.rows.map((x) => [x.id, x.how, x.why, x.hosts]);
  assert.deepEqual(r(dv('h1', 'h2')), [['s:1', 'sure', 'one', 2], ['s:2', 'guess', 'many', 1]]);
  assert.deepEqual(r(dv('h1', 'h2', 'h3')), [['s:1', 'guess', 'many', 3], ['s:2', 'guess', 'many', 1]]);
});
test('② 같은 호스트의 VM 여러 대는 호스트 하나로 센다', () => {
  const r = S.linksView({ table: tbl({ h1: H([['s:1', true]]) }), catalog: cat(['s:1']), devs: [...dv('h1'), ...dv('h1'), ...dv('h1')] });
  assert.equal(r.st.rows[0].hosts, 1);
});
test('② 네트워크 — 직접 맞춘 포트 > 로그인 > 설명, 한 장비가 둘 다 가지면 확정 · 물리 서버는 따로 센다', () => {
  const table = tbl({ h1: H([], ['w:1'], ['a:c/1'], 'none'), h2: H([], [], ['a:c/2'], 'none') }, { b1: { port: ['a:c/1'], desc: ['a:c/1', 'a:c/2'] } });
  const r = S.linksView({ table, catalog: cat(['w:1', 'a:c/1', 'a:c/2']), devs: [...dv('h1', 'h2'), ...bd('b1')] });
  assert.deepEqual(r.net.rows.map((x) => [x.id, x.how, x.why, x.hosts, x.bms]), [['a:c/1', 'sure', 'port', 1, 1], ['w:1', 'sure', 'wwn', 1, 0], ['a:c/2', 'guess', 'desc', 1, 1]]);
  assert.deepEqual([r.net.sure, r.net.guess, r.net.hand], [2, 1, 0]);
});
test('② 직접 넣은 것 — 자동과 같으면 한 줄(put) · 아니면 hand · 손으로 적은 것 · 없어진 것은 sure/maybe · 범위 밖은 알리지 않음', () => {
  const table = tbl({ h1: H([['s:1', true]]) });
  const gears = [{ key: 's:1', name: '옛 이름' }, { key: 's:2', name: '둘' }, { key: 's:gone', name: '없어진 것' }, { key: 's:out', name: '다른 법인' }, { key: 'h:aa', name: '적은 것', hand: { g: 'st', name: '적은 것', kind: '파일', model: 'M9', memo: '메모' } }, { key: 'h:bb', name: 'L4', hand: { g: 'net', name: 'L4 한 대', kind: 'L4 스위치', model: '', memo: '' } }];
  const c = cat(['s:1', 's:2'], { out: new Set(['s:out']) }); const r = S.linksView({ table, catalog: c, devs: dv('h1'), gears, admin: true });
  const by = Object.fromEntries(r.st.rows.map((x) => [x.id, x]));
  assert.equal(r.st.n, 4); assert.deepEqual([by['s:1'].how, by['s:1'].put, by['s:1'].n], ['sure', true, '이름 s:1']);
  assert.deepEqual([by['s:2'].how, by['s:2'].why, by['s:2'].hosts, by['s:2'].put], ['hand', null, null, undefined]);
  assert.deepEqual([by['s:gone'].gone, by['s:gone'].n], ['sure', '없어진 것']); assert.equal(by['s:out'], undefined);
  assert.deepEqual([by['h:aa'].hand, by['h:aa'].kind, by['h:aa'].model, by['h:aa'].memo], [true, '파일', 'M9', '메모']);
  assert.deepEqual(r.net.rows.map((x) => [x.n, x.kind, x.hand, x.bms]), [['L4 한 대', 'L4 스위치', true, null]]);
  assert.deepEqual(S.countsView({ table, catalog: c, devs: dv('h1'), gears }), { st: 4, net: 1, unkSt: 0, unkNet: 1 }, 'h1 은 네트워크 쪽 이음이 없다 — 모르는 서버로 센다');
  assert.deepEqual(S.linksView({ table, catalog: { ...c, sure: { st: false, san: false, cvp: false } }, devs: [], gears: [{ key: 'h:cc', name: '내용을 잃은 것', g: 'net' }] }).net.rows.map((x) => [x.n, x.gone]), [['내용을 잃은 것', 'sure']], '손으로 적은 것의 내용이 없어도 말없이 빠지지 않는다');
  const m = S.linksView({ table, catalog: cat([], { sure: { st: false, san: false, cvp: false } }), devs: [], gears: [{ key: 's:9', name: '192.0.2.5' }] });
  assert.equal(m.st.rows[0].gone, 'maybe'); assert.doesNotMatch(m.st.rows[0].n, /192\.0\.2\.5/, '저장된 이름이 주소면 비관리자에게 가린다');
});
test('② 목록에 없는 자동 이음은 줄에도 수에도 근거에도 없고, 그 호스트는 ‘모름’ 으로만 센다', () => {
  const table = tbl({ h1: H([['s:secret', true]], ['w:secret'], ['a:c/secret']) }); const o = { table, catalog: cat([]), devs: dv('h1') };
  const r = S.linksView(o); assert.deepEqual([r.st.n, r.net.n, r.st.unk, r.net.unk], [0, 0, 1, 1]); assert.doesNotMatch(JSON.stringify(r), /secret/); assert.equal(S.basisView(o).size, 0);
});
test('② 줄 순서 — 확정 → 추정 → 직접, 그 안에서 많은 순 · 이름 순', () => {
  const table = tbl({ h1: H([['s:c', true], ['s:b', true], ['s:g', false]]), h2: H([['s:b', true], ['s:a', true]]) });
  const r = S.linksView({ table, catalog: cat(['s:a', 's:b', 's:c', 's:g', 's:p']), devs: dv('h1', 'h2'), gears: [{ key: 's:p', name: 'p' }] });
  assert.deepEqual(r.st.rows.map((x) => x.id), ['s:b', 's:a', 's:c', 's:g', 's:p']);
});
test('② 까닭이 있으면 자동 줄도 수도 만들지 않고 까닭만 — 직접 넣은 줄은 그대로 · 네트워크는 되는 쪽만', () => {
  const table = tbl({ h1: H([['s:1', true]], ['w:1'], ['a:c/1']) }, {}, { san: '권한 없음' }); const catalog = cat(['s:1', 'w:1', 'a:c/1', 's:2']);
  const r = S.linksView({ table, catalog, devs: dv('h1'), gears: [{ key: 's:2', name: '둘' }] });
  assert.deepEqual(r.st.rows.map((x) => [x.id, x.how]), [['s:2', 'hand']]); assert.deepEqual(r.st.issue, { reason: '권한 없음' }); assert.equal(r.st.unk, undefined);
  assert.deepEqual(r.net.rows.map((x) => x.id), ['a:c/1']); assert.deepEqual(r.net.issue, { reason: '권한 없음' });
  assert.deepEqual([...S.basisView({ table, devs: dv('h1') }).keys()], ['a:c/1'], '근거에도 SAN 쪽이 새지 않는다');
});

// ───────── ③ ─────────
test('③ 색인으로 좁힌 결과 = 모든 서버를 다 대본 결과', () => {
  const names = ['esx1', 'esx10', 'esx-1', 'web.example.test', 'db-one', 'db-one-2', 'app_srv 3', '192.0.2.11', 'ab', 'rack-07-node'];
  const list = names.map((n, i) => ({ id: n, subject: S.hostSubject({ name: n, nics: [{ device: 'vmnic0', mac: `02:00:00:00:00:${String(i + 10)}` }] }), desc: new Set() }));
  const descs = ['TO esx1 vmnic0', 'esx10', 'ESX1_vmnic1', 'xesx1', 'esx-1:p1', 'esx 1', 'web', 'web.example.test', 'WEB-uplink', 'db-one', 'db-one-2', 'db-one-22', 'app_srv 3', '192.0.2.11 p1', '192.0.2.110', 'to 192.0.2.99', '0200.0000.0010', '02-00-00-00-00-14', 'ab', 'rack-07-node-1', '', '   ', 'esx1'.repeat(600)];
  const ports = descs.map((desc, i) => ({ agent: '', cvpId: 'c', key: `d${i}`, port: 'Ethernet1', desc }));
  drainGenerator(S.descSteps(S.nameIndex(list), ports, () => true));
  for (const x of list) assert.deepEqual([...x.desc].sort(), ports.filter((p) => p.desc && matchUplinks([p], x.subject).uplinks.length).map((p) => `a:c/${p.key}`).sort(), x.id);
  const of = (n) => [...list.find((x) => x.id === n).desc].map((k) => descs[Number(k.slice(5))]);
  assert.ok(!of('esx1').includes('esx10'), 'esx1 은 esx10 의 포트를 갖지 않는다'); assert.ok(!of('esx10').includes('TO esx1 vmnic0'));
  assert.deepEqual(of('192.0.2.11').filter((d) => d.startsWith('192') || d.startsWith('to')), ['192.0.2.11 p1'], '주소 이름은 주소 전체로만 찾는다(192 로 줄이지 않는다)');
});

// ───────── ④ ─────────
test('④ 전체 범위 — 스토리지 확정/추정 · 스위치 로그인 · 포트 설명', async () => {
  const r = await look(U.adm, { devs: [vm('v1', 'esx2'), vm('v2', 'esx2')] });
  assert.deepEqual(brief(r.st.rows), [['stg-alpha', 'guess', 'many', 1], ['stg-beta', 'guess', 'many', 1]]);
  assert.deepEqual([r.st.rows[0].id, r.st.rows[0].model, r.st.rows[0].link], [`s:${ST.a1}`, 'PowerMax_2000', '#/tools/storage-mon/devices']); assert.equal(r.st.rows[1].model, 'PowerMax', '스냅샷에 모델이 없으면 종류 이름');
  assert.deepEqual(r.net.rows.map((x) => [x.n, x.how, x.why, x.hosts, x.bms]), [['san-alpha', 'sure', 'wwn', 1, 0], [MAC_KEY, 'guess', 'desc', 1, 0]]);
  assert.equal(r.net.rows[0].kind, 'SAN 스위치'); assert.equal(r.net.rows[1].kind, 'Arista 스위치', '이웃 자료가 없으면 층을 지어내지 않는다'); assert.equal(r.st.unk, undefined);
});
test('④ 같은 짧은 이름의 다른 법인 포트에 붙지 않는다(전체 범위도 그 호스트 법인 + 법인 미지정 CVP 만)', async () => {
  const r = await look(U.adm, { devs: [vm('v1', 'esx1')] });
  assert.deepEqual(r.net.rows.filter((x) => x.id.startsWith('a:')).map((x) => x.n), ['leaf-a1']);
  const n = await look(U.adm, { devs: [vm('v5', 'esx5', 'vc-b')] }); assert.deepEqual(n.net.rows.filter((x) => x.id.startsWith('a:')).map((x) => x.n), ['leaf-n1'], '법인 미지정 CVP 는 전체 범위에 보인다');
});
test('④ 범위 계정 — 다른 법인의 스토리지 · 스위치 · 수 · 근거가 어디에도 없다', async () => {
  const devs = [vm('v1', 'esx1'), vm('v4', 'esx4'), vm('v6', 'esx6', 'vc-n')]; const full = await look(U.adm, { devs });
  assert.deepEqual(full.st.rows.map((x) => x.n).sort(), ['stg-alpha', 'stg-gamma'], '전체 범위에는 다른 법인 것도 보인다'); assert.ok(full.net.rows.some((x) => x.n === 'san-beta'));
  for (const u of [U.opA, U.admA]) {
    const r = await look(u, { devs: devs.slice(0, 2), gears: [{ key: `s:${ST.b1}`, name: 'stg-gamma' }, { key: `w:${SW.b}`, name: 'san-beta' }, { key: `s:${ST.n1}`, name: 'stg-none' }] });
    assert.deepEqual(r.st.rows.filter((x) => x.id.startsWith('s:')).map((x) => [x.n, x.hosts]), [['stg-alpha', 1]]);
    assert.deepEqual(r.net.rows.filter((x) => x.id.startsWith('w:')).map((x) => [x.n, x.hosts]), [['san-alpha', 2]]);
    const raw = JSON.stringify({ st: r.st, net: r.net }); for (const s of ['stg-gamma', 'san-beta', 'stg-none', ST.b1, SW.b, SW.n, 'leaf-b1', 'leaf-n1']) assert.ok(!raw.includes(s), `${u.username}: ${s}`);
    const b = [...L.basisFor({ table: r.table, devs: devs.slice(0, 2) }).keys()]; for (const s of [ST.b1, SW.b, SW.n]) assert.ok(!b.some((k) => k.includes(s)), `근거에도 없다 ${s}`);
    assert.ok([...r.catalog.items.values()].every((x) => x.dc === 'corp-a')); assert.ok(r.catalog.out.has(`s:${ST.n1}`), '법인 미지정 장비는 범위 계정에 알리지 않는다');
  }
});
test('④ 범위 계정 — 다른 법인 장비를 뺐다고 후보가 줄어 거짓 확정이 되지 않는다', async () => {
  // esx-mix 의 포트 하나는 법인 A 스위치에서 a1 과 (다른 법인에 등록된) b1 둘에 닿는다. b1 의 등록 정보를 빼도 후보는 둘이다.
  sanStore.putSnapshot(swSnap(SW.a, { hosts: [HW(1), HW(2), HW(4), HW(20)], arrays: [[TW(1), arr(SN.a1, 1)], [TW(2), arr(SN.a2, 1)], [TW(5), arr(SN.b1, 1)]], zones: [[HW(1), TW(1)], [HW(2), TW(1)], [HW(2), TW(2)], [HW(3), TW(1)], [HW(4), TW(5)], [HW(20), TW(1)], [HW(20), TW(5)]] }));
  const snap = mkSnap(); snap.hosts.push(host('vc-a', 'esx-mix', fc(HW(20))));
  for (const u of [U.adm, U.opA]) assert.deepEqual((await look(u, { snap, devs: [vm('m', 'esx-mix')] })).st.rows.filter((x) => x.id === `s:${ST.a1}`).map((x) => [x.how, x.why]), [['guess', 'many']], u.username);
});
test('④ 법인 미지정 vCenter 만 보는 계정 — 아무 장비도 없고 ‘모름’ 이다(0 이라고 하지 않는다)', async () => {
  const r = await look(U.opN, { devs: [vm('v6', 'esx6', 'vc-n')] }); assert.deepEqual([r.st.n, r.net.n, r.st.unk, r.net.unk, r.catalog.items.size], [0, 0, 1, 1, 0]);
});
test('④ 못 읽음은 unk · FC 가 없는 호스트 · 호스트를 모르는 VM 은 따로 센다 · 조닝만인 호스트는 어느 쪽도 아니다', async () => {
  const r = await look(U.adm, { devs: [vm('a', 'esx7'), vm('b', 'esx10'), vm('c', 'esx3'), vm('d', 'no-such-host'), vm('e', '')] });
  assert.equal(r.st.n, 0); assert.equal(r.st.unk, 2, 'HBA 를 못 읽은 esx7 · 스냅샷에 없는 호스트'); assert.deepEqual([r.st.noFc, r.st.noHost, r.net.noFc, r.net.noHost], [1, 1, undefined, 1], 'FC 가 없는 esx10 · 호스트가 빈 VM');
  const n = L.countsOf({ table: r.table, catalog: r.catalog, devs: [vm('a', 'esx7'), vm('b', 'esx10'), vm('c', 'esx3'), vm('d', 'no-such-host'), vm('e', '')] }); assert.deepEqual([n.unkSt, n.unkNet], [4, 4], '수의 답도 같은 것을 센다');
  for (const [dev, st, net] of [[vm('e', ''), { noHost: 1 }, { noHost: 1 }], [vm('b', 'esx10'), { noFc: 1 }, {}], [vm('c', 'esx3'), {}, { unk: 1 }]]) { const o = await look(U.adm, { devs: [dev] }); const of = (g) => Object.fromEntries(['unk', 'noFc', 'noHost'].filter((k) => g[k]).map((k) => [k, g[k]])); assert.deepEqual([o.st.n, of(o.st), of(o.net)], [0, st, net], '하나뿐이어도 말없는 0 이 아니다'); }
  assert.deepEqual(r.net.rows.map((x) => x.n), ['leaf-a1'], 'esx10 의 포트 설명'); assert.equal(r.net.unk, 3);
});
test('④ 직접 맞춘 포트 — 확정(port), 설명 근거와 겹쳐도 한 줄 · 다른 법인의 같은 키에는 붙지 않는다', async () => {
  const tgt = (key, vcenterId) => ({ key, vcenterId, name: 'db-one', sources: [] });
  pull.putEdgeBmUsage('edge-a', { ok: true, snap: { at: NOW, targets: [tgt('use-1', 'vc-a')], latest: [] } }); pull.putEdgeBmUsage('edge-b', { ok: true, snap: { at: NOW, targets: [tgt('use-1', 'vc-b')], latest: [] } });
  const d = [{ d: PREP.bms[0] }, { d: PREP.bms[1] }];
  const before = await look(U.adm, { devs: d }); assert.deepEqual(before.net.rows.map((x) => [x.n, x.how, x.why, x.bms]), [['leaf-a1', 'guess', 'desc', 1]]); assert.equal(before.net.unkBm, 1); assert.equal(before.st.unkBm, 2, '물리 서버의 HBA 는 수집하지 않는다');
  assert.ok(pmap.setPortMapping({ agent: 'edge-a', key: 'use-1', nic: 'eno1', cvpId: CV.a, deviceKey: 'SNA1', port: 'Ethernet3' }).ok); assert.ok(pmap.setPortMapping({ agent: 'edge-b', key: 'use-1', nic: 'eno1', cvpId: CV.a, deviceKey: 'SNA3', port: 'Ethernet1' }).ok);
  for (const u of [U.adm, U.opA]) assert.deepEqual((await look(u, { devs: d })).net.rows.map((x) => [x.n, x.how, x.why, x.bms]), [['leaf-a1', 'sure', 'port', 1]], u.username);
});

// ───────── ⑤ ─────────
test('⑤ SAN 도구 권한이 없으면 스토리지 이음은 까닭 — 0 이 아니다 · 스토리지 이름 고르기는 된다', async () => {
  const r = await look(U.view, { devs: [vm('v1', 'esx1')], gears: [{ key: `s:${ST.a2}`, name: 'stg-beta' }] });
  assert.match(r.st.issue.reason, /san-switch.*차단/); assert.deepEqual(r.st.rows.map((x) => [x.n, x.how]), [['stg-beta', 'hand']]); assert.ok(r.net.issue); assert.deepEqual(r.net.rows.map((x) => x.id), [`a:${CV.a}/SNA1`]);
  assert.ok(![...r.catalog.items.keys()].some((k) => k.startsWith('w:'))); assert.equal(r.catalog.sure.san, false); assert.ok(![...L.basisFor({ table: r.table, devs: [vm('v1', 'esx1')] }).keys()].some((k) => /^[sw]:/.test(k)));
  assert.deepEqual(r.ds, { n: null, rows: [], vms: null, noCfg: null, issue: { reason: '데이터스토어 조회 권한이 없습니다.' } });
  assert.ok(L.issuesOf(r).st && L.issuesOf(r).net);
});
test('⑤ 등록부를 못 읽으면 sure=false + 까닭 · 직접 넣은 것은 ‘없어짐’ 이 아니라 maybe', async () => {
  const f = path.join(DIR, 'storage-devices.json'); assert.ok(fs.existsSync(f)); const keep = fs.readFileSync(f);
  try {
    fs.rmSync(f); fs.mkdirSync(f); stReg._resetForTest(); L._resetForTest();
    const r = await look(U.adm, { snap: mkSnap(), devs: [vm('v1', 'esx1')], gears: [{ key: `s:${ST.a1}`, name: 'stg-alpha' }] });
    assert.equal(r.catalog.sure.st, false); assert.match(r.catalog.issues.st, /읽지 못했습니다/); assert.match(r.st.issue.reason, /읽지 못했습니다/); assert.deepEqual(r.st.rows.map((x) => [x.n, x.how, x.gone]), [['stg-alpha', 'hand', 'maybe']]);
  } finally { fs.rmSync(f, { recursive: true, force: true }); fs.writeFileSync(f, keep, { mode: 0o600 }); stReg._resetForTest(); L._resetForTest(); }
  assert.equal((await L.gearCatalog({ user: U.adm, snap: SNAP, dcs: null })).sure.st, true);
});
test('⑤ 장비를 아직 못 받은 CVP 가 있으면 sure.cvp 는 거짓(그 법인을 보는 계정에만)', async () => {
  const id = cvpReg.saveServer({ name: 'cvp-new', host: '198.51.100.32', authMode: 'token', token: 'tok-test', datacenterId: 'corp-b' }).id;
  try {
    const c = await L.gearCatalog({ user: U.adm, snap: SNAP, dcs: null }); assert.equal(c.sure.cvp, false); assert.equal(c.issues.cvp, null);
    assert.equal(L.narrowCatalog(c, new Set(['corp-a'])).sure.cvp, true); assert.equal(L.narrowCatalog(c, new Set(['corp-b'])).sure.cvp, false);
  } finally { cvpReg.deleteServer(id); }
});

// ───────── ⑥ ─────────
test('⑥ 비관리자 판본에는 MAC · 주소 이름이 없고, 원문 MAC 으로 되받지 않는다', async () => {
  const devs = [vm('v2', 'esx2')]; const key = `a:${CV.a}/${MAC_KEY}`; const r = await look(U.op, { devs });
  const row = r.net.rows.find((x) => x.id.startsWith('a:')); assert.doesNotMatch(JSON.stringify(r.net) + JSON.stringify(r.st), /02:aa:bb/i); assert.notEqual(row.id, key); assert.ok(row.id.startsWith('a:')); assert.ok(row.n);
  const open = L.gearResolver(false, r.catalog.items.keys()); assert.equal(open(row.id), key); assert.equal(open(key), '', '원문은 받지 않는다'); assert.equal(open(`s:${ST.a1}`), `s:${ST.a1}`);
  assert.equal(L.gearResolver(true, r.catalog.items.keys())(key), key); assert.equal(L.gearResolver(false, [`s:${ST.a1}`])(row.id), '', '후보에 없으면 풀지 않는다'); assert.equal(open({}), '');
  const it = r.catalog.items.get(`s:${ST.ip}`); assert.doesNotMatch(it.name, /192\.0\.2\.77/); assert.deepEqual([it.raw, it.rawAddr], ['192.0.2.77', true]); assert.deepEqual([r.catalog.items.get(`s:${ST.a1}`).raw, r.catalog.items.get(`s:${ST.a1}`).rawAddr], ['stg-alpha', false]);
  assert.equal((await L.gearCatalog({ user: U.adm, snap: SNAP, dcs: null })).items.get(`s:${ST.ip}`).name, '192.0.2.77');
});
test('⑥ 관리 주소는 전체 범위 관리자에게만 · 응답 줄에는 누구에게도 없다', async () => {
  const addrs = async (u) => [...(await L.gearCatalog({ user: u, snap: SNAP, dcs: dcsOf(u) })).items.values()].filter((x) => x.addr).length;
  assert.ok(await addrs(U.adm) > 0); for (const u of [U.op, U.opA, U.admA, { username: 'demo', role: 'operator' }]) assert.equal(await addrs(u), 0, u.username);
  const r = await look(U.adm, { devs: [vm('v1', 'esx1'), vm('v2', 'esx2')], gears: [{ key: `s:${ST.n1}`, name: 'stg-none' }] }); const s = JSON.stringify({ st: r.st, net: r.net, ds: r.ds });
  assert.doesNotMatch(s, /192\.0\.2\.|198\.51\.100\.|203\.0\.113\.|tok-test|"raw|"addr/);
  assert.ok((await look(U.opA, { devs: [vm('v1', 'esx1')] })).st.rows.every((x) => x.link === undefined), '범위 계정은 그 화면을 열 수 없어 누르는 글이 아니다');
});

// ───────── ⑦ ─────────
test('⑦ 데이터스토어 — VM 수 · 구성을 못 읽은 VM 은 따로 · 못 읽은 용량은 null · 같은 이름이 둘이면 비움 · 접근 불가', async () => {
  const devs = [vm('1', 'esx1', 'vc-a', ['DS-1', 'DS-2', 'DS-1']), vm('2', 'esx1', 'vc-a', ['DS-1']), vm('3', 'esx1', 'vc-a', null), vm('4', 'esx1', 'vc-a', []), vm('5', 'esx1', 'vc-a', ['DS-3', 'DS-X']), { d: PREP.bms[0] }];
  const { ds } = await look(U.adm, { devs }); assert.deepEqual([ds.n, ds.vms, ds.noCfg], [4, 5, 1]);
  assert.deepEqual(ds.rows[0], { id: 'vc-a:ds-1', n: 'DS-1', type: 'VMFS', vms: 2, cap: 1000, pct: 40 });
  const by = Object.fromEntries(ds.rows.map((r) => [r.n, r])); assert.deepEqual([by['DS-2'].cap, by['DS-2'].pct, by['DS-2'].down], [null, null, true]); assert.deepEqual([by['DS-3'].cap, by['DS-3'].pct, by['DS-3'].type], [null, null, 'VMFS']); assert.deepEqual([by['DS-X'].cap, by['DS-X'].type], [null, '']);
  const two = (await look(U.adm, { devs: [devs[1], vm('9', 'esx5', 'vc-b', ['DS-1'])] })).ds; assert.deepEqual(two.rows.map((r) => [r.n, r.at, r.cap]).sort((a, b) => a[2] - b[2]), [['DS-1', 'vc-beta', 5], ['DS-1', 'vc-alpha', 1000]]);
  for (const st of [{ status: 'maintenance' }, { status: 'unreachable' }, { stale: true }]) {
    const snap = mkSnap(); Object.assign(snap.vcenters[0], st); const o = S.dsRows({ devs: [devs[0]], snap }).rows; assert.deepEqual(o.map((r) => [r.n, r.cap, r.pct, r.down]), [['DS-1', 1000, null, undefined], ['DS-2', null, null, undefined]], `수집이 멈춘 vCenter(${JSON.stringify(st)})의 사용률은 지금 값이 아니다`);
  }
});

// ───────── ⑧ ─────────
test('⑧ 같은 입력이면 다시 계산하지 않고, 동시에 부르면 한 번 · 등록부 · 스냅샷 · 물리 서버가 바뀌면 다시', async () => {
  L._resetForTest(); const snap = mkSnap(); const prep = mkPrep(); const go = (o = {}) => L.linkTable({ user: U.adm, snap, prep, dcOf, ...o }); const n = L._tableBuildsForTest;
  await Promise.all([go(), go(), go({ user: U.op })]); assert.equal(n(), 1); await go(); assert.equal(n(), 1);
  await Promise.all([go({ user: U.opA }), go({ user: U.admA }), go({ user: U.opN })]); assert.equal(n(), 2, '범위 계정은 한 벌을 함께 쓴다'); await go(); assert.equal(n(), 2);
  await go({ prep: mkPrep() }); assert.equal(n(), 2, '준비 자료를 새로 만들어도 내용이 같으면 그대로');
  const p2 = mkPrep(); p2.bms[1].name = 'db-new'; p2.bms[1].m.name = 'db-new'; await go({ prep: p2 }); assert.equal(n(), 3);
  await go({ prep: p2, dcOf: (v) => (v === 'vc-n' ? 'corp-b' : dcOf(v)) }); assert.equal(n(), 4, '법인 배정이 바뀌면'); await go({ prep: p2, snap: mkSnap() }); assert.equal(n(), 5);
  const d = sanReg.saveDevice({ type: 'brocade', name: 'san-new', host: '192.0.2.99', username: 'u', password: 'p', datacenterId: 'corp-a' }); try { await go({ prep: p2 }); assert.equal(n(), 6); } finally { sanReg.deleteDevice(d.id); }
});
test('⑧ 두 도구 모두 막힌 계정에는 표를 만들지 않는다', async () => {
  L._resetForTest(); const r = await L.linkTable({ user: { username: 'x', role: 'none' }, snap: SNAP, prep: PREP, dcOf }); assert.equal(L._tableBuildsForTest(), 0); assert.ok(r.issues.st && r.issues.san && r.issues.cvp);
  const v = L.linksOf({ table: r, catalog: await L.gearCatalog({ user: { username: 'x', role: 'none' }, snap: SNAP, dcs: null }), devs: [vm('v1', 'esx1')], gears: [], snap: SNAP, user: { username: 'x', role: 'none' } }); assert.ok(v.st.issue && v.net.issue && v.ds.issue);
});

// ───────── ⑨ ─────────
test('⑨ 색인 대조는 서버 수에 비례해 느려지지 않고, 사이사이 양보한다', async () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ subject: S.hostSubject({ name: `node-${String(i).padStart(5, '0')}.example.test` }), desc: new Set() }));
  const ports = Array.from({ length: 10_000 }, (_, i) => ({ agent: '', cvpId: 'c', key: `d${i % 200}`, port: `Ethernet${i}`, desc: `TO node-${String(i % 250).padStart(5, '0')} vmnic${i % 4}` }));
  const run = (n) => { const ix = S.nameIndex(mk(n)); let best = Infinity; for (let k = 0; k < 3; k++) { const t0 = performance.now(); drainGenerator(S.descSteps(ix, ports, () => true)); best = Math.min(best, performance.now() - t0); } return best; };
  run(250); const small = run(250); const big = run(4000);
  assert.ok(big < small * 6 + 20, `서버 16배에 시간 ${(big / small).toFixed(1)}배(전수 대조면 약 16배) — ${small.toFixed(1)}ms → ${big.toFixed(1)}ms`);
  let turns = 0; await drainGeneratorSliced(S.descSteps(S.nameIndex(mk(4000)), ports, () => true), 1, { yieldFn: async () => { turns += 1; } }); assert.ok(turns > 0, '한 조각을 넘으면 양보한다');
});

// ───────── ⑩ 5축 점검에서 나온 것(2026-12-23) ─────────
test('⑩ 도구 권한이 막혔거나 Arista 장비 줄이 없어도 다른 법인의 장비는 알리지 않는다 · 지워진 것과 손으로 적은 것은 알린다', async () => {
  const viewA = { username: 'va', role: 'viewer', scope: { vcenters: ['vc-a'] } }; const gears = [{ key: `w:${SW.b}`, name: 'san-beta' }, { key: `w:${SW.n}`, name: 'san-none' }, { key: `w:${SW.a}`, name: 'san-alpha' }, { key: `a:${CV.b}/NEVER-SEEN`, name: 'leaf-b9' }, { key: `a:${CV.a}/NEVER-SEEN`, name: 'leaf-a9' }, { key: `a:cvp-gone/X`, name: 'leaf-old' }, { key: 'h:0123456789abcdef', name: '적은 것', hand: { g: 'net', name: '적은 것', kind: '방화벽', model: '', memo: '' } }];
  const r = await look(viewA, { devs: [vm('v1', 'esx1')], gears }); assert.ok(r.catalog.issues.san, '이 역할은 SAN 도구가 막혀 있다');
  assert.deepEqual(r.net.rows.filter((x) => x.how === 'hand').map((x) => x.n).sort(), ['leaf-a9', 'leaf-old', 'san-alpha', '적은 것']); for (const s of ['san-beta', 'san-none', 'leaf-b9']) assert.equal(JSON.stringify(r.net).includes(s), false, s);
  assert.equal((await look(U.view, { devs: [], gears })).net.rows.length, gears.length, '전체 범위 계정에는 모두 보인다');
});
test('⑩ 등록부를 못 읽으면 범위 계정에는 그 쪽의 넣은 것을 알리지 않는다(어느 법인의 것인지 모른다) · 다른 쪽은 그대로', async () => {
  const f = path.join(DIR, 'storage-devices.json'); const keep = fs.readFileSync(f); const gears = [{ key: `s:${ST.b1}`, name: 'stg-gamma' }, { key: `s:${ST.a1}`, name: 'stg-alpha' }, { key: `w:${SW.a}`, name: 'san-alpha' }, { key: 'h:0123456789abcdef', name: 'nas', hand: { g: 'st', name: 'nas', kind: '파일', model: '', memo: '' } }];
  try {
    fs.rmSync(f); fs.mkdirSync(f); stReg._resetForTest(); L._resetForTest(); const r = await look(U.opA, { snap: mkSnap(), devs: [], gears }); assert.deepEqual([r.st.rows.map((x) => x.n), r.net.rows.map((x) => x.n)], [['nas'], ['san-alpha']]); assert.match(r.st.issue.reason, /읽지 못했습니다/); assert.equal(r.catalog.own.s, null);
  } finally { fs.rmSync(f, { recursive: true, force: true }); fs.writeFileSync(f, keep, { mode: 0o600 }); stReg._resetForTest(); L._resetForTest(); }
});
test('⑩ 법인 id 의 표기가 달라도 같은 법인 — 이음 표 · 고르기 목록이 같은 표기(canon)로 견준다', async () => {
  const canon = (dc) => (/^corp-[abu]$/i.test(dc || '') ? dc.toLowerCase() : dc || ''); const put = (dc) => { stReg.saveDevice({ id: ST.a1, type: 'powermax', name: 'stg-alpha', host: '192.0.2.10', username: 'u', password: 'p', datacenterId: dc }); sanReg.saveDevice({ id: SW.a, type: 'brocade', name: 'san-alpha', host: '192.0.2.21', username: 'u', password: 'p', datacenterId: dc }); cvpReg.saveServer({ id: CV.a, name: 'cvp-alpha', host: '192.0.2.31', authMode: 'token', token: 'tok-test', datacenterId: dc }); L._resetForTest(); };
  const at = async () => { const snap = mkSnap(); const table = await L.linkTable({ user: U.opA, snap, prep: mkPrep(), dcOf, canon }); const catalog = await L.gearCatalog({ user: U.opA, snap, dcs: dcsOf(U.opA), canon }); const r = L.linksOf({ table, catalog, devs: [vm('v1', 'esx1')], gears: [], snap, user: U.opA }); return [r.st.rows.map((x) => [x.n, x.how]), r.net.rows.map((x) => x.n).sort()]; };
  const want = await at(); assert.deepEqual(want, [[['stg-alpha', 'sure']], ['leaf-a1', 'san-alpha']]); put('CORP-A'); try { assert.deepEqual(await at(), want); } finally { put('corp-a'); } assert.deepEqual(await at(), want);
});
test('⑩ 장비 키가 통째로 주소인 Arista — 비관리자의 열쇠에도 주소가 없고, 그 열쇠로 되받는다', () => {
  const key = 'a:cvp1/192.0.2.9'; const id = S.gearPub(key, false); assert.doesNotMatch(id, /192\.0\.2/); assert.equal(S.gearResolver(false, [key])(id), key); assert.equal(S.gearResolver(false, [key])(key), ''); assert.equal(S.gearPub(key, true), key); assert.equal(S.gearPub('a:cvp1/SNA1', false), 'a:cvp1/SNA1');
});

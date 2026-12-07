// 랙 실장도 24회차(전체 디버깅 6회차) 보안 · 가림 축 수정의 회귀.
//   R24S-1 엣지가 인벤토리 서비스 태그를 수로 올리면(`collector/remoteInventory.js scalar` 가 수를 수로 둔다) 연결 · 미배치(`corpServers` — `String()`)는 태그로 보고
//          가림 재료(`addMaterialOf` — `typeof === 'string'`)는 빠뜨려, 시리얼을 못 보는 계정의 표시 이름 · 이력 글에 그 태그가 원문으로 나갔다 — 글자화 하나(`tagTextOf`).
//   R24S-2 vCenter → 법인 할당이 보통 객체라 엣지가 올린 vCenter id 가 'constructor' · '__proto__' · 'toString' 꼴이면 `assign[vc]` 가 Object 의 함수 · 객체를 돌려줘
//          '할당 있음' 으로 읽혔다(스캔 대역 법인을 건너뛰어 같은 대역의 서버를 랙이 '없음(not-found)' 으로 단정) — 저장소는 프로토타입 없는 사전 · 판정 함수는 자기 키만.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr24-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
const CF = (n) => path.join(tmp, n);
const EA = { id: 'c-ea', name: 'edge-a', url: 'https://ea.example:8443', token: 'tok', datacenter: 'zzz-nomatch', datacenterId: '' };
fs.writeFileSync(CF('collectors.json'), JSON.stringify({ collectors: [EA] }));

const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const L = await import(`${S}/rack/layout.js`);
const AS = await import(`${S}/insights/analysisServers.js`);
const SC = await import(`${S}/insights/analysisScope.js`);
const SR = await import(`${S}/idrac/scanRanges.js`);
const { setDataSource } = await import(`${S}/runtime-settings.js`);
after(() => R._closeForTest());

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader(k, v) { this.headers[k] = v; }, set() { return this; }, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin');
const OP_A = U('op-a', 'operator', ['vc-a']);   // kr 만 보는 범위 조회 계정(시리얼을 가리는 판본)
const VCS = ['a', 'b'].map((x) => ({ id: `vc-${x}`, name: x, status: 'ok' }));
const bumpSnap = () => { store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + Math.random(), vcenters: VCS, hosts: [], vms: [] }; };
bumpSnap();
setDataSource('live');
for (const [c, v] of [['kr', 'a'], ['us', 'b']]) { dc.addDatacenter({ id: c, name: c.toUpperCase() }); dc.setVcenterDatacenter(`vc-${v}`, c); }
const okOp = async (body, user = ADMIN) => { const r = await call('POST /tools/rack/op', { user, body }); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
const push = (c, srv) => RI.setCollectorServers(c.id, '', RI.sanitizeRemoteServers(srv).servers);
const PROTO_KEYS = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'];
const W = {};

test('준비 — 엣지 서버(수 태그 · 글 태그 · 불리언 태그 · 프로토타입 이름 vCenter 5종 · 모르는 vCenter)와 kr 전산실', async () => {
  const sr = SR.saveScanRanges({ datacenterId: 'kr', ranges: ['10.50.0.0/24'] });
  assert.equal(sr.ok, true, JSON.stringify(sr));
  push(EA, [
    { id: 'n-num', name: 'num-srv', host: 'idrac-num.kr.example', serviceTag: '', vcenterId: 'vc-a', inv: { system: { serviceTag: 81234567, model: 'R650' } } },
    { id: 'n-str', name: 'str-srv', host: 'idrac-str.kr.example', serviceTag: '', vcenterId: 'vc-a', inv: { system: { serviceTag: '81234568', model: 'R650' } } },
    { id: 'n-bool', name: 'bool-srv', host: 'idrac-bool.kr.example', serviceTag: '', vcenterId: 'vc-a', inv: { system: { serviceTag: true, model: 'R650' } } },
    ...PROTO_KEYS.map((k, i) => ({ id: `n-p${i}`, name: `p${i}-srv`, host: `10.50.0.${11 + i}`, serviceTag: `PRT000${i}`, vcenterId: k, inv: { system: { serviceTag: `PRT000${i}`, model: 'R650' } } })),
    { id: 'n-unk', name: 'unk-srv', host: '10.50.0.30', serviceTag: 'UNK0001', vcenterId: 'vc-nope', inv: { system: { serviceTag: 'UNK0001', model: 'R650' } } },
  ]);
  // 엣지 정제가 수 · 불리언을 그대로 두는지(이 시험이 보는 경계) — 바뀌면 시험의 전제가 사라진 것
  const inv = (id) => AS.invForServer(AS.remoteServersResolved().find((s) => s.id === id));
  assert.equal(inv('n-num')?.system?.serviceTag, 81234567);
  assert.equal(inv('n-bool')?.system?.serviceTag, true);
  bumpSnap();
  const site = (await okOp({ op: 'site.add', corpId: 'kr', name: 'S-kr' })).id;
  W.room = (await okOp({ op: 'room.add', siteId: site, name: 'R-kr' })).id;
  const k = await okOp({ op: 'rack.add', roomId: W.room, rev: 0, rack: { name: 'A-kr', heightU: 42 } });
  let rev = k.rev;
  const places = [
    { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: 'spare for 81234567' },
    { face: 'full', uStart: 2, uSize: 1, kind: 'other', label: 'spare for 81234568' },
    ...PROTO_KEYS.map((key, i) => ({ face: 'full', uStart: 3 + i, uSize: 1, kind: 'server', label: `proto-${key}`, serial: `PRT000${i}` })),
    { face: 'full', uStart: 10, uSize: 1, kind: 'server', label: 'unk', serial: 'UNK0001' },
  ];
  for (const place of places) rev = (await okOp({ op: 'place.add', rackId: k.id, rev, place })).rev;
});

test('R24S-1: 태그 글자화(tagTextOf) — 글은 그대로 · 유한한 수는 글 · 그 밖은 빈 값(엣지 정제 remoteStr 과 같은 규칙)', () => {
  assert.equal(M.tagTextOf('ABC1234'), 'ABC1234');
  assert.equal(M.tagTextOf(' x '), ' x ');   // 다듬기는 cleanTag 몫
  assert.equal(M.tagTextOf(81234567), '81234567');
  assert.equal(M.tagTextOf(0), '0');
  for (const v of [NaN, Infinity, -Infinity, true, false, null, undefined, {}, [], ['A'], () => 'x']) assert.equal(M.tagTextOf(v), '', String(v));
  for (const v of ['A', 12, 3.5, -7, NaN, true, null, {}]) assert.equal(M.tagTextOf(v), RI.remoteStr(v) ?? '', `remoteStr 와 같은 규칙: ${String(v)}`);
});

test('R24S-1: 수로 온 인벤토리 태그도 가림 재료 — 시리얼을 못 보는 계정에는 글 태그와 똑같이 가린다 · 관리자 미배치는 그대로', async () => {
  const a = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: W.room } })).body;
  const un = Object.fromEntries(a.unplaced.map((x) => [x.serverId, x.serviceTag]));
  assert.equal(un['n-num'], '81234567');   // 연결 · 미배치는 예전에도 태그
  assert.equal(un['n-str'], '81234568');
  assert.equal(Object.hasOwn(un, 'n-bool'), false, '불리언은 태그가 아니다 — 태그 없는 서버로 센다(가림 재료와 같은 판정 · 예전 corpServers 는 \'true\' 태그로 봤다)');
  assert.equal(a.serversNoTag, 1);
  const o = await call('GET /tools/rack/room/:id', { user: OP_A, params: { id: W.room } });
  assert.equal(o.statusCode, 200, JSON.stringify(o.body));
  assert.equal(o.body.serialsHidden, true);
  const labels = o.body.places.map((p) => p.label);
  assert.ok(labels.includes('spare for •••'));
  assert.ok(!labels.some((x) => /81234567|81234568/.test(x)), `가림에서 빠진 태그: ${JSON.stringify(labels)}`);
  assert.equal(labels.filter((x) => x === 'spare for •••').length, 2);
  // 재료 함수가 직접 — 인벤토리 수 태그를 재료로
  const { tags } = M.fleetMaterial(AS.remoteServersResolved(), { invTags: true });
  assert.ok(tags.includes('81234567') && tags.includes('81234568'));
  assert.ok(!tags.includes('true'));
});

test('R24S-1: 배선 — 연결 쪽(corpServers)과 재료 쪽(addMaterialOf)이 같은 글자화 하나로 태그를 읽는다', () => {
  const rk = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const mt = stripComments(fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8'));
  const corp = rk.slice(rk.indexOf('function corpServers('), rk.indexOf('function corpServers(') + 2500);
  assert.match(corp, /const regTag = cleanTag\(tagTextOf\(s\.serviceTag\)\); const invTag = cleanTag\(tagTextOf\(inv\?\.system\?\.serviceTag\)\);/);
  const add = mt.slice(mt.indexOf('function addMaterialOf('), mt.indexOf('export function fleetMaterial('));
  assert.match(add, /const reg = tagTextOf\(s\.serviceTag\);/);
  assert.match(add, /t = tagTextOf\(invForServer\(s\)\?\.system\?\.serviceTag\);/);
  assert.match(add, /if \(t && t !== reg\)/);
  for (const src of [corp, add]) {
    assert.doesNotMatch(src, /String\((s|inv)[^)]*serviceTag/);
    assert.doesNotMatch(src, /typeof (s\.serviceTag|t) === 'string'/);
  }
});

test('R24S-2: 법인 할당 저장소는 프로토타입 없는 사전 — Object 의 이름이 할당으로 읽히지 않는다', () => {
  const a = dc.getDatacenterAssign();
  assert.equal(Object.getPrototypeOf(a), null);
  assert.equal(a['vc-a'], 'kr');
  for (const k of PROTO_KEYS) {
    assert.equal(a[k], undefined, k);
    assert.equal(dc.datacenterOfVcenter(k), '', k);
  }
  // 사본 — 고쳐도 저장소에 닿지 않는다
  a['vc-a'] = 'zz';
  assert.equal(dc.getDatacenterAssign()['vc-a'], 'kr');
  // 없는 할당을 지우면 '바뀐 것 없음'(예전: 'toString' in {} 가 참이라 바뀜 1 · 저장)
  const before = fs.readFileSync(CF('datacenters.json'), 'utf8');
  for (const k of PROTO_KEYS) assert.equal(dc.setVcenterDatacenterMany([[k, '']]).changed, 0, k);
  assert.equal(fs.readFileSync(CF('datacenters.json'), 'utf8'), before);
});

test('R24S-2: 프로토타입 이름도 진짜 vCenter id 로 할당 · 저장 · 다시 읽기(보통 객체에 \'__proto__\' 를 넣으면 조용히 버려졌다)', () => {
  assert.equal(dc.setVcenterDatacenter('__proto__', 'us').ok, true);
  assert.equal(dc.setVcenterDatacenterMany([['constructor', 'us']]).changed, 1);
  assert.equal(dc.datacenterOfVcenter('__proto__'), 'us');
  assert.equal(dc.datacenterOfVcenter('constructor'), 'us');
  const saved = JSON.parse(fs.readFileSync(CF('datacenters.json'), 'utf8'));
  assert.ok(Object.hasOwn(saved.assign, '__proto__') && Object.hasOwn(saved.assign, 'constructor'));
  // 파일에서 다시 읽기(크기가 바뀌면 캐시를 버린다) — 읽는 길도 자기 키로 옮긴다
  fs.writeFileSync(CF('datacenters.json'), JSON.stringify({ ...saved, assign: { ...saved.assign } }, null, 1));
  const a = dc.getDatacenterAssign();
  assert.equal(Object.getPrototypeOf(a), null);
  assert.equal(a.__proto__, 'us');   // eslint-disable-line no-proto
  assert.equal(a.constructor, 'us');
  // 읽은 표 자체도 사전이어야 한다 — 할당 사본(getDatacenterAssign)만 사전이고 표가 보통 객체면 datacenterOfVcenter 가 Object 의 이름을 할당으로 읽는다
  for (const k of ['toString', 'hasOwnProperty', 'valueOf']) assert.equal(dc.datacenterOfVcenter(k), '', `다시 읽은 뒤 ${k}`);
  assert.equal(dc.datacenterOfVcenter('constructor'), 'us');
  // 지우기(removeDatacenter 를 거치지 않는 해제) — 원상태
  assert.equal(dc.setVcenterDatacenterMany([['__proto__', ''], ['constructor', '']]).changed, 2);
  assert.equal(dc.datacenterOfVcenter('__proto__'), '');
  assert.equal(Object.hasOwn(dc.getDatacenterAssign(), 'constructor'), false);
  // 법인을 지우면 그 법인 할당도 지우고 남은 사전도 프로토타입이 없다
  dc.addDatacenter({ id: 'tmpdc', name: 'TMP' });
  dc.setVcenterDatacenter('valueOf', 'tmpdc');
  assert.equal(dc.removeDatacenter('tmpdc').ok, true);
  assert.equal(dc.datacenterOfVcenter('valueOf'), '');
  assert.equal(Object.getPrototypeOf(dc.getDatacenterAssign()), null);
});

test('R24S-2: 판정 함수는 넘겨받은 맵이 보통 객체여도 자기 키만 본다(serverCorpOf · serverInScope · withScanDatacenter)', () => {
  const plain = { 'vc-a': 'kr' };
  const idx = AS.scanSiteIndex();
  for (const k of PROTO_KEYS) {
    assert.equal(L.serverCorpOf({ vcenterId: k }, plain), '', `serverCorpOf ${k}`);
    assert.equal(L.serverCorpOf({ mappedVcenterId: k }, plain), '', `serverCorpOf mapped ${k}`);
    assert.equal(SC.serverInScope({ vcenterId: k }, { datacenterId: '__unmapped__' }, plain), true, `serverInScope ${k}`);
    const w = AS.withScanDatacenter({ id: 'x', host: '10.50.0.40', vcenterId: k }, idx, plain);
    assert.equal(w.datacenterId, 'kr', `withScanDatacenter ${k}`);
    assert.equal(w.dcSource, 'scan-range');
  }
  // 진짜 할당은 그대로
  assert.equal(L.serverCorpOf({ vcenterId: 'vc-a' }, plain), 'kr');
  assert.equal(L.serverCorpOf({ vcenterId: 'vc-a', datacenterId: 'us' }, plain), 'us');
  assert.equal(L.serverCorpOf({ vcenterId: 'vc-a' }, null), '');
  assert.equal(SC.serverInScope({ vcenterId: 'vc-a' }, { datacenterId: 'kr' }, plain), true);
  const v = { id: 'y', host: '10.50.0.41', vcenterId: 'vc-a' };
  assert.equal(AS.withScanDatacenter(v, idx, plain), v);   // 할당 있는 vCenter 는 스캔 대역을 입히지 않는다
  // 진짜 vCenter id 가 프로토타입 이름이고 할당이 있으면 그 할당
  const own = Object.assign(Object.create(null), { constructor: 'us' });
  assert.equal(L.serverCorpOf({ vcenterId: 'constructor' }, own), 'us');
  assert.equal(L.serverCorpOf({ vcenterId: 'constructor' }, { constructor: 'us' }), 'us');
});

test('R24S-2: 끝까지 — 프로토타입 이름 vCenter 의 엣지 서버도 스캔 대역 법인을 받고 랙에 연결된다(예전: not-found 로 단정)', async () => {
  const all = AS.analysisServersWithRemote({ query: {} });
  const by = Object.fromEntries(all.map((s) => [s.id, s]));
  PROTO_KEYS.forEach((k, i) => {
    assert.equal(by[`n-p${i}`]?.datacenterId, 'kr', k);
    assert.equal(by[`n-p${i}`]?.dcSource, 'scan-range', k);
  });
  assert.equal(by['n-unk']?.datacenterId, 'kr');
  const a = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: W.room } })).body;
  assert.equal(!!a.registryUnreadable, false);
  const st = Object.fromEntries(a.places.map((p) => [p.label, p.linkState]));
  for (const k of PROTO_KEYS) assert.equal(st[`proto-${k}`], 'linked', k);
  assert.equal(st.unk, 'linked');
});

test('R24S-2: 파일이 없을 때(빈 등록부)도 프로토타입 없는 사전', () => {
  dc.resetDatacenters();
  const a = dc.getDatacenterAssign();
  assert.equal(Object.getPrototypeOf(a), null);
  for (const k of PROTO_KEYS) assert.equal(dc.datacenterOfVcenter(k), '', k);
});

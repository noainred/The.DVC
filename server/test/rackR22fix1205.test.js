// 랙 실장도 — 2026-12-05 22회차(전체 디버깅 4회차 — 반증 3축) 서버 쪽 확정분 수정의 회귀.
//   R22S-1 다른 법인(us)에 매칭된 엣지를 받지 못한 동안, 이미 받은 **법인 없는** 같은 서버(매칭 없는 엣지가 올림 — vCenter 로 kr 귀속)는
//          그 엣지가 들어오면 원격 합치기(`dedupRemoteServers` — 법인이 있는 쪽으로 바꿔 넣음)로 us 판이 된다 — kr 전산실은 공백 없이 '연결' 로 단정했다.
//          공백에 그런 서버의 합치기 키(`floating`)를 싣고, 그 키의 서버가 든 법인(kr)에도 닿는다 · 무관한 법인(jp)은 그대로.
//   R22S-2 등록부와 엣지 목록을 함께 못 읽으면 기록 관리 503 사유에 첫 재료만(엣지 · 수집 서버 이름이 빠짐) — 모두 합친다.
//   R22W-4(서버 쪽) 받지 못한 수집 서버 이름은 10곳까지 · 나머지는 '외 N곳'(재시작 직후 28곳 모두 받지 못함 — 사유 길이를 지키는 유일한 장치인데 시험이 없었다).
//   R22L-1 전체 범위 계정의 목록이 원장 훑기(`listTree`)를 두 번 돌리고 첫 결과를 버렸다 — 한 번만(배선 대조).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr22fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
const CF = (n) => path.join(tmp, n);
// E1 = us 에 매칭(아직 받지 못함) · E2 = 매칭 없음 · 이름도 법인과 맞지 않음(그 서버는 vCenter 로 법인이 정해진다)
const E1 = { id: 'c-e1', name: 'edge-1', url: 'https://edge1.example:8443', token: 'tok', datacenter: '', datacenterId: 'us' };
const E2 = { id: 'c-e2', name: 'edge-2', url: 'https://edge2.example:8443', token: 'tok', datacenter: 'zzz-nomatch', datacenterId: '' };
const writeCollectors = (list) => fs.writeFileSync(CF('collectors.json'), JSON.stringify({ collectors: list }));
writeCollectors([E1, E2]);

const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const colReg = await import(`${S}/collector/registry.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const JR = await import(`${S}/util/jsonFileRead.js`);
const { setDataSource } = await import(`${S}/runtime-settings.js`);
const { isMockMode } = await import(`${S}/mock/demo/flags.js`);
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
const OP_A = U('op-a', 'operator', ['vc-a']);   // kr 만 보는 조회 계정
const VCS = ['a', 'b', 'c'].map((x) => ({ id: `vc-${x}`, name: x, status: 'ok' }));
const bumpSnap = () => { store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + Math.random(), vcenters: VCS, hosts: [], vms: [] }; };
bumpSnap();
setDataSource('live');
for (const [c, v] of [['kr', 'a'], ['us', 'b'], ['jp', 'c']]) { dc.addDatacenter({ id: c, name: c.toUpperCase() }); dc.setVcenterDatacenter(`vc-${v}`, c); }
registry.importServers([{ id: 's-c', name: 'srv-c', host: 'https://idrac-c1.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVC0001', vcenterId: 'vc-c' }]);
const DUAL = [{ id: 'x-1', name: 'dual', host: 'idrac-dual.edge.example', serviceTag: 'DUAL001', vcenterId: 'vc-a' }];
const pushE2 = (srv = DUAL) => RI.setCollectorServers(E2.id, '', RI.sanitizeRemoteServers(srv).servers);
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
const roomOf = (user, id) => call('GET /tools/rack/room/:id', { user, params: { id } });
const linkOf = async (user, corp) => { const v = (await roomOf(user, W[corp].room)).body; return { state: v.places[0].linkState, unread: v.registryUnreadable === true }; };
function setCollectors(list) {
  writeCollectors(list);
  const t = new Date(Date.now() + Math.floor(Math.random() * 100000) + 5000);
  fs.utimesSync(CF('collectors.json'), t, t);
  colReg.registryLoadError?.();
  assert.deepEqual(colReg.loadCollectors().map((c) => c.id).sort(), list.map((c) => c.id).sort(), '전제: 등록부가 새 목록을 읽었다');
}
const W = {};

test('준비 — kr(DUAL001 놓음) · jp(SVC0001 놓음 · 중앙 등록부) · us(빈 랙) · E2 만 받음', async () => {
  assert.equal(isMockMode(), false, '전제: 실서비스');
  pushE2();
  bumpSnap();
  for (const [c, serial] of [['kr', 'DUAL001'], ['jp', 'SVC0001'], ['us', 'USX0001']]) {
    const site = (await okOp({ op: 'site.add', corpId: c, name: `S-${c}` })).id;
    const room = (await okOp({ op: 'room.add', siteId: site, name: `R-${c}` })).id;
    const k = await okOp({ op: 'rack.add', roomId: room, rev: 0, rack: { name: `A-${c}`, heightU: 42 } });
    await okOp({ op: 'place.add', rackId: k.id, rev: k.rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'server', label: `srv-${c}`, serial } });
    W[c] = { site, room };
  }
});

test('R22S-1: 매칭된 엣지(us)를 받지 못한 동안 — 합치기가 바꿔 넣을 수 있는 법인 없는 서버가 든 kr 도 못 읽음 · 무관한 jp 는 그대로 · 받은 뒤 kr 은 찾지 못함', async () => {
  const g = M.fleetSourceGaps().find((x) => x.code === 'remotePending');
  assert.deepEqual(g.corps, ['us'], '전제: 매칭된 엣지만 받지 못함');
  assert.ok(g.floating instanceof Set && g.floating.has('dual001'), `받은 서버 가운데 법인 없는 것의 합치기 키 — ${JSON.stringify([...(g.floating || [])])}`);
  for (const user of [ADMIN, OP_A]) {
    const kr = await linkOf(user, 'kr');
    assert.equal(kr.unread, true, `${user.username}: kr 은 us 엣지가 들어오면 판정이 바뀐다 — 단정하지 않는다`);
    assert.equal(kr.state, 'linked', `${user.username}: 지금 목록으로는 이어져 있다(그 서버의 상태는 보인다)`);
  }
  const jp = await linkOf(ADMIN, 'jp');
  assert.equal(jp.unread, false, 'jp 서버는 중앙 등록부 것 — 받지 못한 엣지와 무관하다');
  assert.equal(jp.state, 'linked');
  assert.equal((await linkOf(ADMIN, 'us')).unread, true, 'us 는 그대로 못 읽음');
  // 받은 뒤: 합치기가 us 판으로 바꿔 넣어 kr 은 찾지 못함(이제 다 읽었으니 단정한다) — 받기 전 '못 읽음' 이 옳았다
  RI.setCollectorServers(E1.id, '', RI.sanitizeRemoteServers(DUAL).servers);
  bumpSnap();
  try {
    assert.ok(!M.fleetSourceGaps().some((x) => x.code === 'remotePending'));
    const kr = await linkOf(ADMIN, 'kr');
    assert.deepEqual(kr, { state: 'not-found', unread: false }, '받은 뒤 kr 판정이 바뀐다');
  } finally { RI.clearCollectorServers(E1.id); bumpSnap(); }
});

test('R22S-1: 받은 서버가 모두 법인이 정해져 있으면(엣지 태그) floating 없음 — kr 은 단정한다(21회차 법인 한정 그대로)', async () => {
  pushE2(DUAL.map((s) => ({ ...s, datacenterId: 'kr' })));
  bumpSnap();
  try {
    const g = M.fleetSourceGaps().find((x) => x.code === 'remotePending');
    assert.deepEqual(g.corps, ['us']);
    assert.equal(g.floating, undefined, '법인 없는 받은 서버가 없다');
    assert.deepEqual(await linkOf(ADMIN, 'kr'), { state: 'linked', unread: false });
  } finally { pushE2(); bumpSnap(); }
  // 이름 맞춤으로 법인이 정해지는 엣지(라벨 = 법인 id)도 법인 없는 서버가 아니다
  setCollectors([E1, { ...E2, datacenter: 'kr' }]);
  try {
    assert.equal(M.fleetSourceGaps().find((x) => x.code === 'remotePending').floating, undefined, '이름 맞춤 엣지의 서버');
    assert.equal((await linkOf(ADMIN, 'kr')).unread, false);
  } finally { setCollectors([E1, E2]); }
});

test('R22S-1: gapAppliesTo — floating 은 그 법인 서버 가운데 원격 서버의 합치기 키로만 · 서버 목록을 모르면 닿는 것으로', () => {
  const g = { code: 'remotePending', material: true, corps: ['us'], floating: new Set(['dual001']) };
  assert.equal(M.gapAppliesTo(g, 'us', []), true, 'corps');
  assert.equal(M.gapAppliesTo(g, 'kr', [{ remote: true, serviceTag: ' Dual001 ' }]), true, '합치기 키는 다듬고 소문자');
  assert.equal(M.gapAppliesTo(g, 'kr', [{ remote: false, serviceTag: 'DUAL001' }]), false, '중앙 등록부 서버는 합치기 대상이 아니다');
  assert.equal(M.gapAppliesTo(g, 'kr', [{ remote: true, serviceTag: 'OTHER01' }]), false);
  assert.equal(M.gapAppliesTo(g, 'kr'), true, '서버 목록을 주지 않으면 단정하지 않는다');
  assert.equal(M.gapAppliesTo({ ...g, floating: new Set() }, 'kr'), false, '빈 floating = corps 만');
  assert.equal(M.gapAppliesTo({ ...g, corps: null }, 'kr', []), true, 'corps null = 전 법인');
  // 키는 합치기와 같은 함수 — 태그가 없으면 id, id 도 없으면 주소(스킴 뗌)
  assert.equal(RI.remoteDedupKey({ serviceTag: '', id: 'X-9' }), 'x-9');
  assert.equal(RI.remoteDedupKey({ host: 'https://Idrac.EX' }), 'idrac.ex');
  assert.equal(RI.remoteDedupKey({}), '');
});

test('R22S-2: 등록부와 엣지 목록을 함께 못 읽으면 기록 관리 503 사유에 둘 다 · 받지 못한 수집 서버 이름', async () => {
  // 합치기 단위
  const merged = M.materialGapOf([
    { code: 'registry', what: 'iDRAC 등록부', material: true },
    { code: 'scanRanges', what: 'iDRAC 스캔 대역', material: false },
    { code: 'remotePending', what: '엣지 목록', material: true, corps: ['us'], edges: ['edge-1'] },
  ]);
  assert.equal(merged.code, 'registry');
  assert.equal(merged.what, 'iDRAC 등록부 · 엣지 목록', 'material 재료만 · 모두');
  assert.deepEqual(merged.edges, ['edge-1']);
  const one = { code: 'registry', what: 'iDRAC 등록부', material: true };
  assert.equal(M.materialGapOf([one]), one, '하나면 그대로');
  assert.equal(M.materialGapOf([{ code: 'scanRanges', what: 'x', material: false }]), null);
  // 라우트: iDRAC 등록부를 읽기 오류(디렉터리)로 · E1 은 받지 못한 그대로
  let clock = Date.now();
  JR._setJsonFileLoadClockForTest(() => clock);
  const keep = fs.readFileSync(CF('idrac.json'));
  fs.rmSync(CF('idrac.json'), { force: true }); fs.mkdirSync(CF('idrac.json'));
  clock += JR.READ_RETRY_MS + 1000;
  try {
    assert.ok(registry.registryLoadError(), '전제: iDRAC 등록부를 못 읽는다');
    const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
    assert.equal(seen.statusCode, 503);
    assert.match(seen.body.reason, /iDRAC 등록부 · 수집 서버\(엣지\)가 보고한 서버 목록/);
    assert.match(seen.body.reason, /받지 못한 수집 서버: edge-1/);
    const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'idrac-dual.edge.example' }] });
    assert.equal(f.statusCode, 503);
    assert.match(f.body.reason, /edge-1/);
  } finally {
    fs.rmSync(CF('idrac.json'), { recursive: true, force: true }); fs.writeFileSync(CF('idrac.json'), keep);
    clock += JR.READ_RETRY_MS + 1000;
    try { registry.registryLoadError(); } finally { JR._setJsonFileLoadClockForTest(); }
  }
  assert.ok(!registry.registryLoadError(), '되돌림');
});

test('R22W-4(서버): 받지 못한 수집 서버가 10곳을 넘으면 이름 10개 + 외 N곳(사유 길이 상한)', async () => {
  const many = Array.from({ length: 13 }, (_, i) => ({ id: `c-m${String(i).padStart(2, '0')}`, name: `edge-many-${String(i).padStart(2, '0')}`, url: `https://m${i}.example:8443`, token: 'tok', datacenter: '', datacenterId: 'us' }));
  setCollectors([E2, ...many]);
  try {
    const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
    assert.equal(seen.statusCode, 503);
    const names = (seen.body.reason.match(/edge-many-\d\d/g) || []);
    assert.equal(names.length, 10, `이름은 10개까지 — ${seen.body.reason}`);
    assert.match(seen.body.reason, /edge-many-09 외 3곳 —/);
    assert.ok(!seen.body.reason.includes('edge-many-10'));
  } finally { setCollectors([E1, E2]); }
});

test('R22L-1: 목록은 원장 훑기(listTree)를 한 번만 — 전체 범위 계정이 범위 목록으로 한 번 더 훑고 버리지 않는다', async () => {
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const body = src.slice(src.indexOf('async function treeView('), src.indexOf('\n}\n', src.indexOf('async function treeView(')));
  assert.equal(body.split('R.listTree(').length - 1, 1, body);
  assert.match(body, /R\.listTree\(acc\.read \? ids : null\)/);
  // 동작은 그대로: 전체 범위 관리자는 전 법인 · 범위 조회 계정은 kr 만
  const all = (await call('GET /tools/rack', { user: ADMIN })).body;
  assert.deepEqual(all.sites.map((s) => s.corpId).sort(), ['jp', 'kr', 'us']);
  const a = (await call('GET /tools/rack', { user: OP_A })).body;
  assert.deepEqual(a.sites.map((s) => s.corpId), ['kr']);
  assert.ok(!a.corps.some((c) => c.orphan));
});

// 서비스 트리 라우트(routes/api/svcTree.js) — 범위 · 가림 · 같은 법인 · 쓰기 권한 · 되돌리기 · 저장소 손상 · CSV.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const tmp = process.env.CONFIG_DIR; const FILE = path.join(tmp, 'svc-tree.json');
// 데모(mock)로 두면 스토리지 · SAN · CVP 데모 시드가 시험 도중 법인 목록에 데모 법인을 더한다 — 실제 모드로 돌린다(값은 아래에서 직접 넣는다)
process.env.DATA_SOURCE = 'live'; process.env.PARTFAULT_ENABLED = 'true'; fs.writeFileSync(path.join(tmp, 'runtime.json'), JSON.stringify({ dataSource: 'live' }));
const registry = await import('../src/idrac/registry.js');
const dc = await import('../src/datacenter/store.js');
const { store } = await import('../src/store.js');
const St = await import('../src/svctree/store.js');
const R = await import('../src/routes/api/svcTree.js');


const routes = new Map();
R.registerSvcTree({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
const sc = (vcenters = [], writeVcenters = []) => ({ vcenters, regions: [], writeVcenters });
const ADMIN = { username: 'admin', role: 'admin', scope: sc() };
const OPER = { username: 'oper', role: 'operator', scope: sc() };
const P = await import('../src/auth/permissions.js'); const mx = P.loadMatrix(); P.saveMatrix({ ...mx, viewer: [...new Set([...(mx.viewer || []), 'tools'])] });   // 도구를 볼 수 있게 해 준 viewer
const VIEWER = { username: 'view', role: 'viewer', scope: sc() };
const SC_A = { username: 'op-a', role: 'operator', scope: sc(['vc-a']) };
const SC_AB_W_A = { username: 'op-ab', role: 'operator', scope: sc(['vc-a', 'vc-b'], ['vc-a']) };
let seq = 0;
async function call(key, { user = ADMIN, query = {}, body = {}, n = (seq += 1) } = {}) {
  const res = { statusCode: 200, headers: {}, body: undefined, headersSent: false,
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = JSON.parse(JSON.stringify(o)); this.headersSent = true; return this; },
    setHeader(k, v) { this.headers[k] = v; }, set(k, v) { this.headers[k] = v; return this; }, end() { this.headersSent = true; return this; }, send(x) { this.body = x; this.headersSent = true; return this; } };
  const req = { user, query, body: JSON.parse(JSON.stringify(body)), ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `${key.replace(/^\w+ /, '/api')}?${new URLSearchParams(query)}&n=${n}` };
  for (const h of routes.get(key)) { let next = false; await h(req, res, (e) => { if (e) throw e; next = true; }); if (!next) break; }
  return res;
}
const TREE = 'GET /tools/svc-inventory/tree'; const DEV = 'GET /tools/svc-inventory/tree/devices'; const FIND = 'GET /tools/svc-inventory/tree/find'; const SET = 'GET /tools/svc-inventory/tree/settings';
const OWN = 'GET /tools/svc-inventory/tree/own'; const SEARCH = 'GET /tools/svc-inventory/tree/search'; const OP = 'POST /tools/svc-inventory/tree/op'; const CSV = 'GET /tools/svc-inventory/tree.csv';
/** 화면은 쓸 때마다 자기가 받은 판 번호를 함께 보낸다 — 시험이 따로 주지 않으면 지금 것. */
const op = (body, user = ADMIN) => call(OP, { user, body: { rev: St.viewToken(), ...body } });

// 법인 묶음: corp1 = vc-a · vc-b, vc-c 는 다른 법인(corp2)
let gen = 0;
const folders = { roots: [{ ref: 'r', dc: 'DC1' }], list: [{ ref: 'g1', parent: 'r', name: 'A.Platform' }, { ref: 'g2', parent: 'g1', name: '10.Backup' }, { ref: 'g3', parent: 'r', name: 'B.Business' }, { ref: 'g9', parent: 'r', name: 'Templates' }] };
const vm = (vc, n, ref, x = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `${vc}-srv-${n}`, instanceUuid: `u-${vc}-${n}`, folderRef: ref, vcDcPath: 'DC1', powerState: 'POWERED_ON', cpuCount: 4, memMB: 8192, storageGB: 60, uncommittedGB: 40, host: 'esx-1', guestFullName: 'Rocky Linux 9', cpuUsagePct: 10 * n, memUsagePct: 50, ipAddress: `198.51.100.${n}`, ipAddresses: [`198.51.100.${n}`], ...x });
const snapOf = () => ({ ...store.snapshot, initial: false, generatedAt: Date.now() + 1000 + (gen += 7),
  vcenters: ['vc-a', 'vc-b', 'vc-c'].map((id) => ({ id, name: `name-${id}`, status: 'connected', vmFolders: folders })), hosts: [],
  vms: [vm('vc-a', 1, 'g2'), vm('vc-a', 2, 'g2', { powerState: 'POWERED_OFF' }), vm('vc-a', 3, 'g3', { host: 'esx-2' }), vm('vc-a', 4, 'g9', { template: true, powerState: 'POWERED_OFF' }), vm('vc-b', 5, 'g1', { cfg: { guestHostName: 'app.example.test' } }), vm('vc-c', 6, 'g1')] });
const prev = store.snapshot; after(() => { store.snapshot = prev; });
function reset() {
  try { fs.rmSync(FILE); } catch { /* 없음 */ } St._resetForTest(); R._resetSvcTreeForTest(); store.snapshot = snapOf();
}
registry.importServers([['s1', 'kr-db-01', 'TAGA1', 'vc-a', 11], ['s2', 'kr-db-02', 'TAGA2', 'vc-a', 12], ['s3', 'pl-db-01', 'TAGB1', 'vc-b', 13], ['s4', 'us-db-01', 'TAGC1', 'vc-c', 14]]
  .map(([id, name, serviceTag, vcenterId, n]) => ({ id, name, host: `https://192.0.2.${n}`, username: 'root', password: 'x', serviceTag, vcenterId })), 'replace');
const c1 = dc.addDatacenter({ id: 'corp1', name: '첫째 법인' }); const c2 = dc.addDatacenter({ id: 'corp2', name: '둘째 법인' });
const idOf = (r, name) => r?.datacenter?.id || r?.id || dc.listDatacenters().find((d) => d.name === name).id;
const G1 = idOf(c1, '첫째 법인'); const G2 = idOf(c2, '둘째 법인');
const assignFn = (m) => Object.entries(m).forEach(([v, g]) => dc.setVcenterDatacenter(v, g));
test('준비: 법인 묶음을 배정한다', () => {
  assignFn({ 'vc-a': G1, 'vc-b': G1, 'vc-c': G2 }); assert.equal(dc.datacenterOfVcenter('vc-b'), G1);
});
const bmKey = async (name, user = ADMIN, vc = 'vc-a', k = 'f:g2') => (await call(SEARCH, { user, query: { kind: 'bm', vc, k, q: name } })).body.rows[0]?.key;
const vmKey = async (name, user = ADMIN, vc = 'vc-a', k = 'f:g2') => (await call(SEARCH, { user, query: { kind: 'vm', vc, k, q: name } })).body.rows[0]?.key;

test('본 화면: 폴더 줄 · 합계 · 꺼진 몫 · 뺀 폴더는 줄도 합계도 없다', async () => {
  reset(); let r = await call(TREE); assert.equal(r.statusCode, 200); const a = r.body.vcs.find((x) => x.vc === 'vc-a');
  assert.deepEqual(a.rows.map((x) => [x.k, x.p, x.d, x.n, x.s.v[0]]), [['f:g1', '', 1, 'A.Platform', 2], ['f:g2', 'f:g1', 2, '10.Backup', 2], ['f:g3', '', 1, 'B.Business', 1], ['f:g9', '', 1, 'Templates', 1]]);
  assert.equal(r.body.total.v[0], 6); assert.equal(r.body.canSet, true); assert.equal(a.s.x, undefined, '추가 자료는 켠 것만');
  assert.deepEqual(a.rows[1].s.v, [2, 8, 0, 16384, 0, 200, 0, 120, 0, 1]); assert.deepEqual(a.rows[1].s.o, [1, 4, 0, 8192, 0, 100, 0, 60, 0, 0], '꺼진 VM 몫 — 호스트는 켜진 VM 도 있어 0'); assert.deepEqual(a.rows[3].s.o[9], 1, '꺼진 VM 만 있는 호스트');
  assert.equal((await op({ op: 'folder.hide', vc: 'vc-a', k: 'f:g9', hidden: true })).statusCode, 200);
  r = await call(TREE); const a2 = r.body.vcs.find((x) => x.vc === 'vc-a'); assert.equal(a2.rows.some((x) => x.k === 'f:g9'), false); assert.deepEqual(a2.hid, [1, 1, 0]); assert.equal(r.body.total.v[0], 5);
  assert.equal((await call(DEV, { query: { vc: 'vc-a', k: 'f:g9' } })).statusCode, 404, '뺀 폴더는 본 화면의 장비로도 열리지 않는다');
  assert.deepEqual((await call(FIND, { query: { q: 'vc-a-srv-4' } })).body.hits, [], '찾기에도 나오지 않는다'); assert.equal(String((await call(CSV)).body).includes('vc-a-srv-4'), false, 'CSV 에도 없다');
});
test('본 화면: 첫 수집 전(initial) — 골격만이 아니라 골격 게시 전의 빈 스냅샷도(기동 직후 · 등록부를 못 읽어 수집을 건너뛰는 중). 화면이 0곳 · 0개라고 하지 않게', async () => {
  reset(); assert.equal((await call(TREE)).body.initial, false, '첫 병합 뒤');
  // 골격 게시 전 — 생성자의 빈 스냅샷에는 initial 표지가 없다(정체성으로 본다)
  reset(); store.snapshot = prev; assert.equal(store.beforeFirstCollection(), true); assert.notEqual(prev.initial, true); let r = await call(TREE); assert.equal(r.statusCode, 200); assert.equal(r.body.initial, true); assert.deepEqual(r.body.vcs, []); assert.deepEqual(r.body.corps.list, []); assert.deepEqual(r.body.svcs.list, []);
  // 골격(vCenter 목록만) — 전부터 initial
  reset(); store.snapshot = { ...snapOf(), initial: true, vms: [] }; r = await call(TREE); assert.equal(r.body.initial, true); assert.equal(r.body.vcs.length, 3);
  // 비어 있어도 병합한 스냅샷(등록 0대)은 첫 수집 전이 아니다 — 읽어서 0
  reset(); store.snapshot = { ...prev, generatedAt: Date.now() + 1000 + (gen += 7) }; assert.equal(store.beforeFirstCollection(), false); r = await call(TREE); assert.equal(r.body.initial, false); assert.deepEqual(r.body.vcs, []);
  // 표지는 응답을 만든 **그 스냅샷**의 것이다 — 계산을 기다리는 사이 첫 병합이 끝나도(스냅샷이 바뀌어도) '빈 목록 + initial:false' 가 나가지 않는다
  reset(); store.snapshot = prev; const pending = call(TREE); store.snapshot = snapOf(); r = await pending; assert.ok((r.body.initial === true && r.body.vcs.length === 0) || (r.body.initial === false && r.body.vcs.length === 3), `initial ${r.body.initial} · vcs ${r.body.vcs.length}`);
  const src = fs.readFileSync(new URL('../src/routes/api/svcTree.js', import.meta.url), 'utf8'); const at = src.indexOf("async (snap) => {", src.indexOf("api.get('/tools/svc-inventory/tree'"));
  assert.match(src.slice(at, src.indexOf('await stateOf', at)), /const first = snap\?\.initial === true \|\| \(store\.get\(\) === snap && store\.beforeFirstCollection\?\.\(\) === true\);/, '첫 await 앞에서 읽는다'); assert.match(src.slice(at), /initial: first, rev:/);
  reset();
});
test('장비: 하위 폴더 포함 · 물리 서버 먼저 · 보기 · 꺼진 VM · 추가 자료 · 범위 밖은 404', async () => {
  reset(); const key = await bmKey('kr-db-01'); assert.equal((await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [key] })).body.result.moved, 1);
  let b = (await call(DEV, { query: { vc: 'vc-a', k: 'f:g1', extra: 'cpu,backup' } })).body;
  assert.deepEqual(b.rows.map((x) => [x.t, x.n, x.f]), [['bm', 'kr-db-01', '10.Backup'], ['vm', 'vc-a-srv-1', '10.Backup'], ['vm', 'vc-a-srv-2', '10.Backup']]); assert.deepEqual(b.path, ['name-vc-a', 'A.Platform']); assert.deepEqual(b.where, [{ n: 1, name: '10.Backup' }]);
  assert.equal(b.vms, 2); assert.equal(b.on, 1); assert.equal(b.usedGB, 120); assert.equal(b.hosts, 1); assert.deepEqual(b.top.cpu, { n: 'vc-a-srv-1', v: 10 }); assert.equal('backup' in b.rows[0].x, false, '물리 서버에는 백업 값이 없다');
  assert.deepEqual((await call(DEV, { query: { vc: 'vc-a', k: 'f:g1', view: 'bm' } })).body.rows.map((x) => x.t), ['bm']); assert.deepEqual((await call(DEV, { query: { vc: 'vc-a', k: 'f:g1', view: 'vm', off: '0' } })).body.rows.map((x) => x.n), ['vc-a-srv-1']);
  assert.equal((await call(DEV, { query: { vc: 'vc-a', k: '' } })).body.total, 5, '맨 위 = vCenter 전체');
  assert.equal((await call(DEV, { user: SC_A, query: { vc: 'vc-b', k: '' } })).statusCode, 404); assert.equal((await call(DEV, { query: { vc: 'vc-a', k: 'f:zz' } })).statusCode, 404);
  b = (await call(TREE, { query: { extra: 'cpu,gpu,faults' } })).body; assert.deepEqual(Object.keys(b.total.x), ['cpu', 'gpu', 'faults']); assert.equal(b.total.x.cpu[0], 60);
});
test('범위 계정: 범위 밖 vCenter 는 어디에도 없다 · 물리 서버 키 · 태그를 가린다 · 설정은 쓰기 계정만', async () => {
  reset(); await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [await bmKey('kr-db-01')] });
  const t = (await call(TREE, { user: SC_A })).body; assert.deepEqual(t.vcs.map((x) => x.vc), ['vc-a']); assert.equal(t.total.v[0], 4);
  for (const user of [SC_A, OPER]) { const d = (await call(DEV, { user, query: { vc: 'vc-a', k: '' } })).body; assert.equal(JSON.stringify(d).toLowerCase().includes('taga1'), user === OPER ? JSON.stringify(d).toLowerCase().includes('taga1') : false, '범위 계정에는 서비스 태그가 없다'); }
  assert.deepEqual((await call(FIND, { user: SC_A, query: { q: 'srv' } })).body.hits.map((x) => x[0]), ['vc-a', 'vc-a', 'vc-a']);
  assert.equal((await call(SET, { user: VIEWER })).statusCode, 403); assert.equal((await call(TREE, { user: VIEWER })).body.canSet, false);
  assert.deepEqual((await call(SET, { user: SC_AB_W_A })).body.vcs.map((x) => x.vc), ['vc-a'], '쓰기 범위의 vCenter 만'); assert.deepEqual((await call(SET, { user: SC_A })).body.vcs.map((x) => x.vc), ['vc-a']);
  const ch = (await call(SET, { user: SC_A })).body.vcs[0].changes; assert.equal(ch.length, 1); assert.equal(ch[0].key.includes('taga1') || ch[0].key.includes('TAGA1'), false, '바꾼 곳의 키도 가린다');
  assert.equal((await op({ op: 'bms.remove', vc: 'vc-a', keys: [ch[0].key] }, SC_A)).statusCode, 200, '가린 키로 되돌릴 수 있다'); assert.equal(Object.keys(St.peekStore().bms).length, 0);
});
test('찾아서 넣기(물리 서버): 이름 · iDRAC 주소 · 태그로 찾고 · 같은 법인만 · 못 찾은 말을 알린다', async () => {
  reset(); const q = (s, user = ADMIN, vc = 'vc-a') => call(SEARCH, { user, query: { kind: 'bm', vc, k: 'f:g2', q: s } });
  let b = (await q('db')).body; assert.deepEqual(b.rows.map((x) => [x.n, x.vc]), [['kr-db-01', 'name-vc-a'], ['kr-db-02', 'name-vc-a'], ['pl-db-01', 'name-vc-b']], '같은 법인(vc-a · vc-b)만 — vc-c 의 us-db-01 은 없다'); assert.equal(b.corp.name, '첫째 법인'); assert.equal(b.total, 3); assert.equal(b.corp.multi, true);
  b = (await q('192.0.2.11 192.0.2.77\n192.0.2.14,taga2')).body; assert.deepEqual(b.rows.map((x) => x.n), ['kr-db-01', 'kr-db-02']); assert.deepEqual(b.missed, ['192.0.2.77', '192.0.2.14'], '다른 법인의 주소는 못 찾은 말로만(있다는 것을 알리지 않는다)'); assert.equal(b.rows[0].addr.includes('192.0.2.11'), true); assert.equal(b.rows[0].tag.toLowerCase(), 'taga1');
  for (const [user, n] of [[OPER, 'operator'], [SC_A, '범위 계정']]) { const r = (await q('192.0.2.11', user)).body; assert.deepEqual([r.rows.length, r.missed], [0, ['192.0.2.11']], `${n}: 볼 수 없는 주소로는 찾지 못한다`); assert.equal(r.show.addr, false); }
  const s = (await q('taga1', SC_A)).body; assert.deepEqual([s.rows.length, s.missed], [0, ['taga1']], '범위 계정: 볼 수 없는 태그로는 찾지 못한다'); const o = (await q('kr-db', SC_A)).body; assert.deepEqual(Object.keys(o.rows[0]).sort(), ['at', 'key', 'model', 'n']); assert.equal(o.show.tag, false);
  assert.equal((await q('')).body.rows.length, 0, '적기 전에는 목록을 주지 않는다'); assert.equal((await call(SEARCH, { query: { kind: 'bm', vc: 'vc-a', k: '', q: 'db' } })).statusCode, 404, '물리 서버는 맨 위에 넣지 못한다');
  assert.equal((await q('db', VIEWER)).statusCode, 403); assert.equal((await q('db', SC_A, 'vc-b')).statusCode, 404); assert.equal((await q('db', SC_AB_W_A, 'vc-b')).statusCode, 403);
});
test('찾아서 넣기(VM): 이름 · 게스트 호스트 이름 · IP · 지금 폴더 · 이미 있음', async () => {
  reset(); const q = (s, user = ADMIN) => call(SEARCH, { user, query: { kind: 'vm', vc: 'vc-a', k: 'f:g2', q: s } });
  let b = (await q('app.example')).body; assert.deepEqual(b.rows.map((x) => [x.n, x.hn, x.ip, x.at?.p, x.at?.vc]), [['vc-b-srv-5', 'app.example.test', '198.51.100.5', ['A.Platform'], 'name-vc-b']]);
  b = (await q('198.51.100.1 198.51.100.6')).body; assert.deepEqual(b.rows.map((x) => x.n), ['vc-a-srv-1']); assert.deepEqual(b.missed, ['198.51.100.6']); assert.equal(b.rows[0].here, true);
  assert.deepEqual((await q('srv-5', SC_A)).body.rows, [], '범위 계정에는 같은 법인이어도 못 보는 vCenter 의 VM 이 없다');
  assert.equal((await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g3', keys: [await vmKey('srv-5')] })).statusCode, 200); assert.equal((await call(TREE)).body.vcs.find((x) => x.vc === 'vc-b').s.v[0], 0, '다른 vCenter 폴더로 옮긴 VM 은 그쪽에서 센다');
  assert.equal((await call(TREE, { user: SC_A })).body.total.v[0], 4, '범위 밖 vCenter 에서 온 VM 은 범위 계정에 보이지 않는다');
});
test('넣기: 다른 법인 · 없는 장비는 요청 전체를 거절한다(직접 부른 요청도) · 쓰기 밖 vCenter 의 장비는 403', async () => {
  reset(); const other = await bmKey('us-db-01', ADMIN, 'vc-c', 'f:g1'); const mine = await bmKey('kr-db-01'); assert.ok(other && mine);
  let r = await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [mine, other] }); assert.equal(r.statusCode, 404); assert.equal(Object.keys(St.peekStore().bms).length, 0, '하나라도 틀리면 아무것도 넣지 않는다');
  r = await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g2', keys: [await vmKey('srv-6', ADMIN, 'vc-c', 'f:g2')] }); assert.equal(r.statusCode, 404); assert.match(r.body.reason, /같은 법인/);
  const wb = await bmKey('pl-db-01', SC_AB_W_A); assert.equal((await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [wb] }, SC_AB_W_A)).statusCode, 403, '조회만 되는 vCenter 의 장비');
  assert.equal((await op({ op: 'bms.place', vc: 'vc-a', to: '', keys: [mine] })).statusCode, 400); assert.equal((await op({ op: 'bms.place', vc: 'vc-a', to: 'f:zz', keys: [mine] })).statusCode, 404); assert.equal((await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [] })).statusCode, 400);
  assert.equal((await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: Array.from({ length: 501 }, (_, i) => `x${i}`) })).statusCode, 400);
});
test('쓰기 권한: 조회 밖 404 → 쓰기 밖 403 · viewer 403 · 되돌리기는 자기 것 · 범위 안에서', async () => {
  reset(); const add = { op: 'folder.add', vc: 'vc-b', parent: '', name: '새 폴더' };
  assert.equal((await op(add, VIEWER)).statusCode, 403); assert.equal((await op(add, SC_A)).statusCode, 404); assert.equal((await op(add, SC_AB_W_A)).statusCode, 403); assert.equal((await op({ ...add, vc: 'nope' })).statusCode, 404);
  const r = await op(add); assert.equal(r.statusCode, 200); assert.ok(r.body.undo); assert.equal((await op({ op: 'undo', token: r.body.undo }, OPER)).statusCode, 403, '남이 바꾼 것');
  assert.equal((await op({ op: 'undo', token: r.body.undo }, { ...ADMIN, scope: sc(['vc-a']) })).statusCode, 404, '그 사이 범위가 줄었으면 되돌리지 못한다'); assert.equal((await op({ op: 'undo', token: r.body.undo })).statusCode, 200); assert.equal((await op({ op: 'undo', token: r.body.undo })).statusCode, 409);
  assert.equal((await op({ op: 'constructor', vc: 'vc-a' })).statusCode, 400); assert.equal((await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g1', name: 'B.Business' })).statusCode, 409); assert.equal((await op({ op: 'folder.hide', vc: 'vc-a', k: 'f:g1', hidden: 'yes' })).statusCode, 400);
});
test('설정: 뺀 폴더까지 전부 · 바꾼 곳 · 폴더 바로 아래 장비', async () => {
  reset(); await op({ op: 'folder.hide', vc: 'vc-a', k: 'f:g9', hidden: true }); await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: '새 이름' }); await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g3', keys: [await vmKey('srv-1')] });
  const b = (await call(SET)).body; const a = b.vcs.find((x) => x.vc === 'vc-a'); assert.equal(b.limits.depth, 32); assert.equal(a.v, 4); assert.deepEqual(a.rows.map((x) => [x.n, x.v, x.hidden || false, x.was || '']), [['새 이름', 2, false, 'B.Business'], ['A.Platform', 1, false, ''], ['10.Backup', 1, false, ''], ['Templates', 1, true, '']].sort((p, q) => a.rows.findIndex((x) => x.n === p[0]) - a.rows.findIndex((x) => x.n === q[0])));
  assert.deepEqual(a.changes.map((c) => [c.t, c.name]), [['hidden', 'Templates'], ['name', '새 이름'], ['vm', 'vc-a-srv-1']]);
  assert.deepEqual(a.rows.filter((x) => x.put).map((x) => x.n), ['새 이름'], '포탈이 넣은 장비가 든 폴더 — ‘바꾼 곳’ 추리기에 남는다'); assert.equal('put' in a, false); assert.equal('put' in b.vcs.find((x) => x.vc === 'vc-b'), false);
  const o = (await call(OWN, { query: { vc: 'vc-a', k: 'f:g9' } })).body; assert.deepEqual(o.vms.map((x) => [x.n, x.vcpu, x.mem]), [['vc-a-srv-4', 4, 8192]]); assert.equal((await call(OWN, { user: SC_A, query: { vc: 'vc-b', k: '' } })).statusCode, 404);
  const r = await op({ op: 'vc.reset', vc: 'vc-a' }); assert.deepEqual(r.body.result, { vms: 1, bms: 0 }); assert.equal((await call(SET)).body.vcs.find((x) => x.vc === 'vc-a').changesN, 0); assert.equal((await op({ op: 'undo', token: r.body.undo })).statusCode, 200); assert.equal((await call(SET)).body.vcs.find((x) => x.vc === 'vc-a').changesN, 3);
});
test('저장소를 못 읽으면 빈 트리를 보이지 않고 503 · 초기화는 전체 범위 관리자만', async () => {
  reset(); fs.writeFileSync(FILE, '{ 깨진'); St._resetForTest();
  for (const k of [TREE, DEV, FIND, SET, CSV]) { const r = await call(k, { query: { vc: 'vc-a', q: 'x' } }); assert.equal(r.statusCode, 503, k); assert.equal(r.body.error, 'registryUnreadable'); assert.equal(JSON.stringify(r.body).includes('깨진'), false, '파일 조각을 싣지 않는다'); }
  assert.equal((await op({ op: 'folder.add', vc: 'vc-a', parent: '', name: 'x' })).statusCode, 503); assert.equal((await op({ op: 'store.reset' }, OPER)).statusCode, 403); assert.equal((await op({ op: 'store.reset' }, { ...ADMIN, scope: sc([], ['vc-a']) })).statusCode, 403, '쓰기 범위가 좁은 관리자');
  assert.equal((await op({ op: 'store.reset' })).statusCode, 200); assert.equal((await call(TREE)).statusCode, 200); assert.ok(fs.readdirSync(tmp).some((f) => f.startsWith('svc-tree.json.corrupt.')), '손상본을 남긴다'); assert.equal((await op({ op: 'store.reset' })).statusCode, 409);
});
test('CSV: 머리글 · 폴더 경로 · 보기 · 수식 주입 막기', async () => {
  reset(); await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: '=cmd' }); const r = await call(CSV, { query: { view: 'vm', off: '0' } }); assert.equal(r.statusCode, 200); const t = String(r.body); const lines = t.split('\r\n');
  assert.match(lines[0], /^\uFEFF법인,vCenter,폴더,종류,이름/); assert.equal(lines.length, 5, '켜진 VM 4대'); assert.ok(t.includes('A.Platform / 10.Backup')); assert.equal(/(^|,)=cmd/m.test(t), false); assert.equal((await call(CSV, { user: SC_A })).statusCode, 403, 'CSV 는 data.csv 권한'); const own = await call(CSV, { user: { ...ADMIN, scope: sc(['vc-a']) } }); assert.equal(own.statusCode, 200); assert.equal(own.body.includes('vc-b'), false);
});
test('이 라우트에는 vCenter 쓰기 호출이 없다(포탈에만 저장)', () => {
  const src = fs.readFileSync(new URL('../src/routes/api/svcTree.js', import.meta.url), 'utf8');
  assert.deepEqual([...src.matchAll(/from '([^']+)'|import\('([^']+)'\)/g)].map((m) => m[1] || m[2]).filter((m) => m.includes('vcenter/')), []);
  for (const w of ['MoveIntoFolder', 'Rename_Task', 'CreateFolder', 'Destroy_Task', 'soapClient', 'restClient']) assert.equal(src.includes(w), false, w);
});
test('같은 주소라도 계정의 범위 · 저장소 세대가 다르면 다른 응답이다(응답 캐시)', async () => {
  reset(); const ids = async (user) => (await call(TREE, { user, n: 'same' })).body.vcs.map((x) => x.vc);
  assert.deepEqual(await ids(ADMIN), ['vc-a', 'vc-b', 'vc-c']); assert.deepEqual(await ids(SC_A), ['vc-a'], '전체 범위의 응답이 범위 계정에 가지 않는다'); assert.deepEqual(await ids(SC_AB_W_A), ['vc-a', 'vc-b']); assert.deepEqual(await ids(ADMIN), ['vc-a', 'vc-b', 'vc-c']);
  assert.equal((await call(TREE, { user: VIEWER, n: 'same' })).body.canSet, false); assert.equal((await call(TREE, { user: OPER, n: 'same' })).body.canSet, true);
  await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g1', name: '바뀐 이름' }); assert.ok((await call(TREE, { n: 'same' })).body.vcs[0].rows.some((x) => x.n === '바뀐 이름'), '바꾼 뒤 옛 응답을 주지 않는다');
});
test('두 사람이 같은 때에 바꾸면 뒤의 것은 409 — 옛 트리로 판정한 쓰기를 넣지 않는다', async () => {
  reset(); await call(TREE);
  const r = await Promise.all([op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g1', name: '하나' }), op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: '하나' }, OPER)]);
  assert.deepEqual(r.map((x) => x.statusCode).sort(), [200, 409]); assert.equal(r.find((x) => x.statusCode === 409).body.error, 'changed');
  assert.equal((await call(SET)).body.vcs.find((x) => x.vc === 'vc-a').rows.filter((x) => x.n === '하나').length, 1, '같은 자리에 같은 이름이 둘 생기지 않는다');
});
test('같은 식별값의 VM 이 둘이면 넣지 않는다 · 데모 계정은 쓰지 못한다', async () => {
  reset(); const s = snapOf(); store.snapshot = { ...s, vms: [...s.vms, vm('vc-a', 9, 'g3', { instanceUuid: 'u-vc-a-1' })] };
  const rows = (await call(SEARCH, { query: { kind: 'vm', vc: 'vc-a', k: 'f:g1', q: 'srv-1 srv-9' } })).body.rows; const two = rows.filter((x) => x.dup); assert.equal(two.length, 2);
  assert.equal((await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g1', keys: [two[0].key] })).statusCode, 409);
  const demo = { username: 'demo', role: 'admin', demoGuest: true, scope: sc() }; assert.equal((await op({ op: 'folder.add', vc: 'vc-a', parent: '', name: 'x' }, demo)).statusCode, 403); assert.equal((await call(SET, { user: demo })).statusCode, 403); assert.equal((await call(TREE, { user: demo })).body.canSet, false);
});
test('디스크에 저장하지 못하면 성공으로 답하지 않는다 — 메모리에는 남고 화면에 알린다', async () => {
  reset(); await call(TREE); fs.mkdirSync(path.join(FILE, 'x'), { recursive: true });   // 파일 자리에 폴더가 있다 — 바꿔치기가 실패한다
  try {
    const r = await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g1', name: '저장 안 됨' }); assert.equal(r.statusCode, 500); assert.equal(r.body.applied, true); assert.equal(r.body.error, 'saveFailed');
    const b = (await call(TREE)).body; assert.equal(b.meta.unsaved, true); assert.ok(b.vcs[0].rows.some((x) => x.n === '저장 안 됨')); assert.equal((await call(SET)).body.unsaved, true);
  } finally { fs.rmSync(FILE, { recursive: true, force: true }); St._resetForTest(); }
});
const setOf = async (user = ADMIN, vc = 'vc-a') => (await call(SET, { user })).body.vcs.find((x) => x.vc === vc);
test('범위 계정의 ‘바꾼 곳’ — 볼 수 없는 vCenter 의 장비는 줄도 수도 없고, 그 장비를 되돌리려 하면 404 · 볼 수만 있으면 403', async () => {
  reset(); await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g3', keys: [await vmKey('srv-5'), await vmKey('srv-1')] }); await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [await bmKey('pl-db-01')] });
  const full = await setOf(); assert.equal(full.changesN, 3); const vb = full.changes.find((c) => c.name === 'vc-b-srv-5'); const pl = full.changes.find((c) => c.name === 'pl-db-01');
  const mine = await setOf(SC_A); assert.deepEqual([mine.changesN, mine.changes.map((c) => c.name)], [1, ['vc-a-srv-1']], '범위 밖 장비가 내 폴더에 들어 있어도 알리지 않는다'); assert.deepEqual([mine.v, mine.b], [4, 0]);
  for (const [o, key] of [['vms.revert', vb.key], ['bms.remove', pl.key]]) { assert.equal((await op({ op: o, vc: 'vc-a', keys: [key] }, SC_A)).statusCode, 404, `${o}: 있다는 것도 알리지 않는다`); const seen = (await setOf(SC_AB_W_A)).changes.find((c) => c.name === (o === 'bms.remove' ? 'pl-db-01' : 'vc-b-srv-5')).key; assert.equal(seen === key, o === 'vms.revert', '물리 서버 키는 가려서 준다'); assert.equal((await op({ op: o, vc: 'vc-a', keys: [seen] }, SC_AB_W_A)).statusCode, 403, `${o}: 조회만 되는 vCenter 의 장비`); }
  assert.deepEqual([Object.keys(St.peekStore().vms).length, Object.keys(St.peekStore().bms).length], [2, 1], '거절한 요청은 아무것도 바꾸지 않았다');
  const r = await op({ op: 'vc.reset', vc: 'vc-a' }, SC_AB_W_A); assert.equal(r.statusCode, 200); assert.deepEqual(r.body.result, { vms: 1, bms: 0, kept: 2 }, '바꿀 수 없는 장비는 남기고 그 수를 알린다'); assert.equal((await setOf()).changesN, 2);
  await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g3', keys: [await vmKey('srv-1')] }); const q = await op({ op: 'vc.reset', vc: 'vc-a' }, SC_A); assert.equal(q.statusCode, 200); assert.deepEqual(q.body.result, { vms: 1, bms: 0 }, '볼 수도 없는 장비가 남은 것은 말하지 않는다'); assert.equal(q.body.changed, 1);
  assert.equal(Object.keys(St.peekStore().vms).length + Object.keys(St.peekStore().bms).length, 2);
});
test('화면이 본 뒤로 그 vCenter 가 바뀌었으면 어떤 쓰기도 하지 않는다 — 판 번호(rev) 하나로 · 다른 vCenter 의 변경은 막지 않는다', async () => {
  reset(); const at0 = (await call(SET)).body.rev; const key = await bmKey('kr-db-01'); await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: '하나' }, OPER); await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [key] }, OPER); const was = JSON.stringify(St.peekStore());
  const all = [{ op: 'folder.add', parent: '', name: 'N' }, { op: 'folder.rename', k: 'f:g3', name: '둘' }, { op: 'folder.move', k: 'f:g9', to: 'f:g3' }, { op: 'folder.hide', k: 'f:g3', hidden: true }, { op: 'folder.remove', k: 'f:g3' }, { op: 'folder.revert', k: 'f:g3', what: 'name' }, { op: 'vc.reset' },
    { op: 'vms.place', to: 'f:g3', keys: ['iu:vc-a:u-vc-a-1'] }, { op: 'bms.place', to: 'f:g3', keys: [key] }, { op: 'vms.revert', keys: ['iu:vc-a:u-vc-a-1'] }, { op: 'bms.remove', keys: [key] }];
  for (const b of all) { const r = await op({ ...b, vc: 'vc-a', rev: at0 }); assert.deepEqual([r.statusCode, r.body.error, r.body.rev], [409, 'changed', St.viewToken()], `${b.op} — 거절한 때의 판을 함께 준다`); }
  for (const b of all) { const r = await op({ ...b, vc: 'vc-a', rev: undefined }); assert.deepEqual([r.statusCode, r.body.error], [400, 'norev'], `${b.op} — 판 번호 없이 쓰는 길은 없다`); }
  for (const rev of ['x', '-1', `${at0.split('-')[0]}-`, `${at0.split('-')[0]}-1.5`, `${at0.split('-')[0]}-NaN`, 'deadbeef-999']) assert.equal((await op({ op: 'vc.reset', vc: 'vc-a', rev })).statusCode, 409, rev);
  assert.equal(JSON.stringify(St.peekStore()), was, '아무것도 바뀌지 않았다');
  const o = await op({ op: 'folder.rename', vc: 'vc-b', k: 'f:g3', name: '셋', rev: at0 }); assert.equal(o.statusCode, 200, 'vc-b 는 그대로다'); assert.notEqual(o.body.prev, at0, '그 사이 다른 쓰기가 있었다는 것을 화면이 알 수 있다');
  const n = await op({ op: 'folder.rename', vc: 'vc-b', k: 'f:g3', name: '넷', rev: o.body.rev }); assert.deepEqual([n.statusCode, n.body.prev], [200, o.body.rev]);
  St.flushStore(); const last = St.viewToken(); St._resetForTest(); assert.equal((await op({ op: 'vc.reset', vc: 'vc-a', rev: last })).statusCode, 409, '포탈이 다시 시작되면 옛 번호는 모두 옛것이다'); assert.equal((await op({ op: 'vc.reset', vc: 'vc-a' })).statusCode, 200);
});
test('다른 vCenter 의 장비를 건드리는 쓰기는 그 vCenter 도 본 뒤로 그대로여야 한다 — 두 사람이 같은 VM 을 옮길 때', async () => {
  reset(); const key = await vmKey('vc-b-srv-5'); const seen = (await call(SET)).body.rev; assert.equal((await op({ op: 'vms.place', vc: 'vc-b', to: 'f:g3', keys: [key] }, OPER)).statusCode, 200);
  let r = await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g2', keys: [key], rev: seen }); assert.deepEqual([r.statusCode, r.body.error, r.body.rev], [409, 'changed', St.viewToken()], 'vc-a 는 그대로지만 그 VM 의 vCenter 가 바뀌었다'); assert.equal(St.peekStore().vms[key].vc, 'vc-b');
  r = await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g2', keys: [key] }); assert.equal(r.statusCode, 200); assert.equal(St.peekStore().vms[key].vc, 'vc-a');
  r = await op({ op: 'folder.rename', vc: 'vc-b', k: 'f:g3', name: 'Z', rev: seen }); assert.equal(r.statusCode, 409, '떠난 쪽도 바뀐 것이다');
  reset(); const s0 = (await call(SET)).body.rev; await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g2', keys: [key] }, OPER); r = await op({ op: 'folder.rename', vc: 'vc-b', k: 'f:g3', name: 'Z', rev: s0 }); assert.equal(r.statusCode, 409, '기록이 없던 VM 을 처음 보낸 것도 원래 vCenter 의 바뀜이다');
});
test('다른 vCenter 의 폴더로 옮긴 VM — 두 vCenter 의 ‘바꾼 곳’ 에 나오고 어느 쪽에서나 되돌린다 · 수는 한 번만 · 모두 되돌리기도 떠난 것까지', async () => {
  const key = 'iu:vc-b:u-vc-b-5'; const put = () => op({ op: 'vms.place', vc: 'vc-a', to: 'f:g2', keys: [key] });
  reset(); assert.equal((await put()).statusCode, 200); const s = (await call(SET)).body; const [a, b] = ['vc-a', 'vc-b'].map((id) => s.vcs.find((v) => v.vc === id)); assert.equal(s.changesN, 1);
  assert.deepEqual([a.changesN, a.changes[0].to, a.changes[0].away], [1, 'A.Platform › 10.Backup', undefined]); assert.deepEqual([b.changesN, b.changes[0].to, b.changes[0].away], [1, 'name-vc-a › A.Platform › 10.Backup', 'vc-a']);
  assert.equal((await op({ op: 'vms.revert', vc: 'vc-b', keys: [key] })).statusCode, 200); assert.deepEqual(St.peekStore().vms, {});
  await put(); const r = await op({ op: 'vc.reset', vc: 'vc-b' }); assert.deepEqual([r.statusCode, r.body.result.vms], [200, 1]); assert.deepEqual(St.peekStore().vms, {}); assert.equal((await op({ op: 'undo', token: r.body.undo })).statusCode, 200); assert.equal(St.peekStore().vms[key].vc, 'vc-a');
  // 범위: vc-b 만 보는 계정에는 어디로 갔는지 알리지 않는다(원래 자리에 보인다)
  const ONLY_B = { username: 'op-b', role: 'operator', scope: sc(['vc-b']) }; const mine = await setOf(ONLY_B, 'vc-b'); assert.deepEqual([mine.changesN, JSON.stringify(mine).includes('vc-a')], [0, false]);
  const W_B = { username: 'op-wb', role: 'operator', scope: sc(['vc-a', 'vc-b'], ['vc-b']) }; const w = (await call(SET, { user: W_B })).body; assert.deepEqual([w.vcs.map((v) => v.vc), w.vcs[0].changesN, w.changesN], [['vc-b'], 1, 1], '받은 쪽이 목록에 없으면 떠난 쪽의 줄로 센다');
  // 장비 표는 원래 vCenter 를 함께 준다(상세 화면은 그쪽에 있다)
  const rows = (await call(DEV, { query: { vc: 'vc-a', k: 'f:g2' } })).body.rows; assert.deepEqual(rows.filter((x) => x.t === 'vm').map((x) => x.vc), [undefined, undefined, 'vc-b'].slice(-rows.filter((x) => x.t === 'vm').length));
});
test('폴더를 받지 못한 동안(첫 수집 전 · REST 폴백) — 모두 맨 위에 있는 척하지 않는다 · 폴더를 고치거나 넣지 않고 되돌리기만', async () => {
  reset(); const mk = (await op({ op: 'folder.add', vc: 'vc-a', parent: 'f:g1', name: 'P' })).body.result.k; await op({ op: 'folder.hide', vc: 'vc-a', k: 'f:g9', hidden: true }); await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'N' }); const s = snapOf(); store.snapshot = { ...s, vcenters: s.vcenters.map((v) => (v.id === 'vc-a' ? { ...v, vmFolders: undefined } : v)), vms: s.vms.map((v) => (v.vcenterId === 'vc-a' ? { ...v, folderRef: undefined, vcDcPath: undefined, folderPath: undefined, folder: undefined } : v)) }; R._resetSvcTreeForTest();
  const t = (await call(TREE)).body; assert.equal(t.vcs.find((v) => v.vc === 'vc-a').state, 'nofold'); assert.equal(t.total.v[0], 2, '뺀 폴더의 VM 이 합계로 되살아나지 않는다'); assert.match(String((await call(CSV)).body), /폴더를 읽지 못함/);
  for (const b of [{ op: 'folder.add', parent: '', name: 'Q' }, { op: 'folder.rename', k: 'f:g3', name: 'Q' }, { op: 'folder.hide', k: 'f:g3', hidden: true }, { op: 'folder.move', k: 'f:g3', to: '' }, { op: 'folder.remove', k: 'f:g3' }, { op: 'folder.revert', k: mk, what: 'added' }, { op: 'vms.place', to: '', keys: ['iu:vc-a:u-vc-a-1'] }, { op: 'bms.place', to: 'f:g3', keys: [await bmKey('kr-db-01', ADMIN, 'vc-b')] }]) { const r = await op({ vc: 'vc-a', ...b }); assert.deepEqual([r.statusCode, r.body.error], [409, 'nofold'], b.op); }
  assert.equal((await op({ op: 'folder.revert', vc: 'vc-a', k: 'f:g3', what: 'name' })).statusCode, 200); assert.equal((await op({ op: 'vc.reset', vc: 'vc-a' })).statusCode, 200); assert.equal((await call(TREE)).body.vcs.find((v) => v.vc === 'vc-a').state, 'ok');
});
test('되돌리기 두 곳은 같은 이름 · 고리를 만들지 않는다(그 사이 다른 사람이 만든 것)', async () => {
  reset(); const u = await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'C' }); await op({ op: 'folder.add', vc: 'vc-a', parent: '', name: 'B.Business' }, OPER);
  for (const [body, why] of [[{ op: 'undo', token: u.body.undo }, /그 뒤로 서비스 트리가 바뀌었습니다/], [{ op: 'folder.revert', vc: 'vc-a', k: 'f:g3', what: 'name' }, /B\.Business/]]) { const r = await op(body); assert.deepEqual([r.statusCode, r.body.error], [409, 'undo-changed'], body.op); assert.match(r.body.reason, why); }
  assert.equal((await setOf()).rows.filter((x) => x.n === 'B.Business').length, 1);
  reset(); const p1 = (await op({ op: 'folder.add', vc: 'vc-a', parent: '', name: 'P1' })).body.result.k; const p2 = (await op({ op: 'folder.add', vc: 'vc-a', parent: p1, name: 'P2' })).body.result.k; const m = await op({ op: 'folder.move', vc: 'vc-a', k: p2, to: '' }); await op({ op: 'folder.move', vc: 'vc-a', k: p1, to: p2 }, OPER);
  assert.equal((await op({ op: 'undo', token: m.body.undo })).statusCode, 409, 'P1 이 P2 안에 든 뒤에 P2 를 P1 안으로 되돌리면 고리'); assert.deepEqual((await setOf()).rows.filter((x) => /^P\d$/.test(x.n)).map((x) => [x.n, x.d]), [['P2', 1], ['P1', 2]]);
});
test('되돌리기 — 그 사이 vCenter 쪽에 같은 이름의 폴더가 생겼으면 막고 그 이름을 말한다', async () => {
  reset(); const u = await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'C' }); const s = snapOf(); store.snapshot = { ...s, vcenters: s.vcenters.map((v) => (v.id === 'vc-a' ? { ...v, vmFolders: { ...folders, list: [...folders.list, { ref: 'g7', parent: 'r', name: 'B.Business' }] } } : v)) }; R._resetSvcTreeForTest();
  const r = await op({ op: 'undo', token: u.body.undo }); assert.deepEqual([r.statusCode, r.body.error], [409, 'undo-changed']); assert.match(r.body.reason, /B\.Business/); assert.equal((await setOf()).rows.filter((x) => x.n === 'B.Business').length, 1);
});
test('폴더를 받지 못한 동안에는 고친 기록이 아직 없는 vCenter 에도 쓰지 않는다 — 돌아오면 같은 이름이 둘이 된다', async () => {
  reset(); const s = snapOf(); store.snapshot = { ...s, vcenters: s.vcenters.map((v) => (v.id === 'vc-a' ? { ...v, vmFolders: undefined } : v)), vms: s.vms.map((v) => (v.vcenterId === 'vc-a' ? { ...v, folderRef: undefined, vcDcPath: undefined, folderPath: undefined, folder: undefined } : v)) }; R._resetSvcTreeForTest();
  assert.equal((await call(TREE)).body.vcs.find((v) => v.vc === 'vc-a').state, 'ok'); const r = await op({ op: 'folder.add', vc: 'vc-a', parent: '', name: 'A.Platform' }); assert.deepEqual([r.statusCode, r.body.error], [409, 'nofold']); assert.equal((await op({ op: 'folder.add', vc: 'vc-b', parent: '', name: 'P' })).statusCode, 200);
});
test('폴더를 받지 못한 vCenter — 볼 수 없는 장비의 기록만 걸려 있으면 범위 계정에는 정상이다(합계가 비어 그 기록이 있다는 것이 드러나지 않게)', async () => {
  const vb = 'iu:vc-b:u-vc-b-5'; const rest = () => { const s = snapOf(); store.snapshot = { ...s, vcenters: s.vcenters.map((v) => (v.id === 'vc-a' ? { ...v, vmFolders: undefined } : v)), vms: s.vms.map((v) => (v.vcenterId === 'vc-a' ? { ...v, folderRef: undefined, vcDcPath: undefined, folderPath: undefined, folder: undefined } : v)) }; R._resetSvcTreeForTest(); };
  const view = async (user) => { const b = (await call(TREE, { user })).body; return [b.vcs.find((v) => v.vc === 'vc-a').state, b.total.v[0]]; };
  reset(); assert.equal((await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g3', keys: [vb] })).statusCode, 200); rest(); assert.deepEqual(await view(SC_A), ['ok', 4]); assert.equal((await view(ADMIN))[0], 'nofold', '볼 수 있는 계정에는 그대로 모름');
  reset(); assert.equal((await op({ op: 'vms.place', vc: 'vc-b', to: 'f:g3', keys: ['iu:vc-a:u-vc-a-1'] })).statusCode, 200); rest(); assert.equal((await view(SC_A))[0], 'ok', '볼 수 없는 곳으로 보낸 것도'); assert.equal((await view(ADMIN))[0], 'nofold');
  reset(); assert.equal((await op({ op: 'folder.hide', vc: 'vc-a', k: 'f:g3', hidden: true })).statusCode, 200); rest(); assert.equal((await view(SC_A))[0], 'nofold', '폴더를 고친 것은 누구에게나 보인다');
  // VM 이 하나도 없는 vCenter 는 다시 읽어도 풀리지 않을 수 있다 — 까닭을 그대로 말한다
  reset(); rest(); store.snapshot = { ...store.snapshot, vms: store.snapshot.vms.filter((v) => v.vcenterId !== 'vc-a') }; R._resetSvcTreeForTest(); const r = await op({ op: 'folder.add', vc: 'vc-a', parent: '', name: 'Q' }); assert.deepEqual([r.statusCode, r.body.error], [409, 'nofold']); assert.match(r.body.reason, /옛 판/);
});
test('다른 vCenter 안에서만 움직인 것은 이 vCenter 의 쓰기 · 되돌리기를 막지 않는다 — 그 장비를 건드릴 때만 막는다', async () => {
  const va = 'iu:vc-a:u-vc-a-1'; reset(); await op({ op: 'vms.place', vc: 'vc-b', to: 'f:g3', keys: [va] }); const u = await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g9', name: 'T2' }, SC_A); const seen = St.viewToken(); assert.equal((await op({ op: 'vms.place', vc: 'vc-b', to: 'f:g1', keys: [va] }, OPER)).statusCode, 200);
  assert.equal((await op({ op: 'undo', token: u.body.undo }, SC_A)).statusCode, 200); assert.equal((await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'B2', rev: seen }, OPER)).statusCode, 409, '되돌리기가 그 vCenter 를 바꿨다'); const now = St.viewToken();
  assert.equal((await op({ op: 'vms.place', vc: 'vc-b', to: 'f:g3', keys: [va] }, OPER)).statusCode, 200); assert.equal((await op({ op: 'vms.revert', vc: 'vc-a', keys: [va], rev: now })).body.error, 'changed', '옛 화면에서 그 VM 을 되돌리는 것은 막는다'); assert.equal((await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'B2', rev: now })).statusCode, 200);
});
test('준비하는 사이 새 스냅샷이 나왔으면 옛 스냅샷으로 따라가지 않는다 — 적어 둔 길이 옛 이름으로 돌아가지 않게', async () => {
  const { baseOf } = await import('../src/svctree/build.js'); const named = (s) => ({ ...s, vcenters: s.vcenters.map((v) => ({ ...v, vmFolders: { ...folders, list: folders.list.map((f) => (f.ref === 'g1' ? { ...f, name: 'A.Platform-2027' } : f)) } })) });
  reset(); await op({ op: 'folder.hide', vc: 'vc-a', k: 'f:g2', hidden: true }); const old = snapOf(); const next = named(snapOf()); let swapped = 0; const path0 = () => St.peekStore().vcs['vc-a'].seen['f:g2'].path;
  // 옛 스냅샷의 폴더를 읽는 바로 그때 새 스냅샷이 나오고 따라가기가 끝난다
  old.vcenters = old.vcenters.map((v) => (v.id !== 'vc-a' ? v : Object.defineProperty({ ...v }, 'vmFolders', { enumerable: true, get() { if (!swapped) { swapped = 1; store.snapshot = next; St.followVcenter('vc-a', baseOf(next.vcenters[0])); } return folders; } })));
  store.snapshot = old; R._resetSvcTreeForTest(); await call(TREE); assert.equal(swapped, 1); assert.match(path0(), /2027/); await call(TREE); assert.match(path0(), /2027/);
});
test('거의 동시에 온 두 쓰기 — 뒤의 것은 기다리는 사이 바뀐 것을 보고 409 다(없어진 폴더에 쓰다 500 이 나거나 바뀐 것 없이 됐다고 하지 않는다)', async () => {
  for (const f of [(k) => ({ op: 'folder.hide', k, hidden: true }), (k) => ({ op: 'folder.rename', k, name: 'Q' }), (k) => ({ op: 'folder.move', k, to: 'f:g3' }), (k) => ({ op: 'folder.remove', k })]) {
    reset(); const k = (await op({ op: 'folder.add', vc: 'vc-a', parent: 'f:g1', name: 'P' })).body.result.k; const rev = St.viewToken(); R._resetSvcTreeForTest();   // 새 수집 직후처럼 둘이 준비를 함께 기다린다
    const [a, b] = await Promise.all([op({ op: 'folder.remove', vc: 'vc-a', k, rev }), op({ vc: 'vc-a', rev, ...f(k) }, OPER)]); assert.deepEqual([a.statusCode, b.statusCode, b.body.error], [200, 409, 'changed'], f(k).op);
  }
});
test('준비하는 사이 vCenter 를 새로 깐 수집이 들어왔으면 옛 모양에 새 번호를 주지 않는다 — 옛 이름을 보고 누른 것이 같은 번호의 다른 폴더에 쓰이지 않게', async () => {
  const { baseOf } = await import('../src/svctree/build.js'); const uid = (s, g, list = folders.list) => ({ ...s, vcenters: s.vcenters.map((v) => ({ ...v, instanceUuid: g, vmFolders: { ...folders, list } })) });
  for (const [route, q] of [[SET, {}], [OWN, { vc: 'vc-a', k: 'f:g2' }], [SEARCH, { kind: 'vm', vc: 'vc-a', k: 'f:g2', q: 'srv' }]]) {
    reset(); store.snapshot = uid(snapOf(), 'guid-0001'); await call(TREE); const old = uid(snapOf(), 'guid-0001'); const next = uid(snapOf(), 'guid-0002', [{ ref: 'g2', parent: 'r', name: 'A.Platform' }, { ref: 'g8', parent: 'g2', name: '10.Backup' }]); let hit = 0;
    old.vcenters = old.vcenters.map((v) => (v.id !== 'vc-a' ? v : Object.defineProperty({ ...v }, 'vmFolders', { enumerable: true, get() { if (!hit) { hit = 1; store.snapshot = next; for (const w of next.vcenters) St.followVcenter(w.id, baseOf(w)); } return folders; } })));
    store.snapshot = old; R._resetSvcTreeForTest(); const r = await call(route, { query: q }); assert.equal(hit, 1); if (r.statusCode === 409) continue; assert.equal(r.statusCode, 200);
    const w = await op({ op: 'folder.hide', vc: 'vc-a', k: 'f:g2', hidden: true, rev: r.body.rev }); assert.deepEqual([w.statusCode, w.body.error], [409, 'changed'], route); assert.deepEqual(St.peekStore().vcs, {});
  }
});
test('고유 번호가 빠진 수집 동안의 쓰기에도 마지막으로 받은 번호를 단다', async () => {
  const uid = (g) => { const s = snapOf(); store.snapshot = { ...s, vcenters: s.vcenters.map((v) => ({ ...v, ...(g ? { instanceUuid: g } : {}) })) }; R._resetSvcTreeForTest(); };
  reset(); uid('guid-0001'); await call(TREE); uid(''); assert.equal((await op({ op: 'folder.hide', vc: 'vc-a', k: 'f:g2', hidden: true })).statusCode, 200); assert.equal(St.peekStore().vcs['vc-a'].seen['f:g2'].g, 'guid-0001');
});
test('쓰기 응답의 prev 는 그 쓰기 바로 앞의 판 — 두 쓰기가 겹치면 뒤의 것은 앞의 것 뒤의 번호를 준다(요청이 도착한 때의 번호가 아니다)', async () => {
  reset(); const base = St.viewToken(); const [a, b] = await Promise.all([op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'N', rev: base }), op({ op: 'folder.rename', vc: 'vc-b', k: 'f:g3', name: 'N', rev: base }, OPER)]);
  assert.deepEqual([a.statusCode, b.statusCode], [200, 200]); const [first, second] = a.body.prev === base ? [a.body, b.body] : [b.body, a.body]; assert.equal(first.prev, base); assert.equal(second.prev === base, false, '남의 쓰기를 본 것으로 치지 않는다'); assert.equal(second.prev, first.rev);
});
test('폴더의 장비 · 찾은 장비에도 판 번호가 있다 — 그 뒤 남이 옮긴 것을 옛 목록에서 골라 덮지 않는다', async () => {
  reset(); const own = (await call(OWN, { query: { vc: 'vc-a', k: 'f:g2' } })).body; const hit = (await call(SEARCH, { query: { kind: 'vm', vc: 'vc-a', k: 'f:g3', q: 'srv-1' } })).body; assert.equal(own.rev, St.viewToken()); assert.equal(hit.rev, St.viewToken());
  const key = own.vms[0].key; assert.equal((await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g9', keys: [key] }, OPER)).statusCode, 200);
  for (const rev of [own.rev, hit.rev]) { const r = await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g3', keys: [key], rev }); assert.deepEqual([r.statusCode, r.body.error], [409, 'changed']); assert.doesNotMatch(r.body.reason, /다른 사람/, '포탈이 다시 시작된 때에도 나오는 글이다'); }
  assert.equal(St.peekStore().vms[key].folder, 'f:g9');
});
test('범위 계정 — 내 VM 이 볼 수 없는 vCenter 로 옮겨져 있어도 그 사실을 어디로도 알리지 않는다(되돌리기 404 · 남은 수 없음)', async () => {
  reset(); const key = await vmKey('vc-a-srv-1'); assert.equal((await op({ op: 'vms.place', vc: 'vc-b', to: 'f:g3', keys: [key] })).statusCode, 200); assert.equal((await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'N' })).statusCode, 200);
  const set = await setOf(SC_A); assert.equal(JSON.stringify(set.changes).includes('srv-1'), false); const r = await op({ op: 'vms.revert', vc: 'vc-a', keys: [key] }, SC_A); assert.equal(r.statusCode, 404); assert.deepEqual(r.body.reason, (await op({ op: 'vms.revert', vc: 'vc-a', keys: ['iu:vc-a:no-such'] }, SC_A)).body.reason, '없는 장비와 같은 답');
  const z = await op({ op: 'vc.reset', vc: 'vc-a' }, SC_A); assert.equal(z.statusCode, 200); assert.equal(z.body.result.kept, undefined); assert.equal(St.peekStore().vms[key].vc, 'vc-b');
});
test('막대의 몫 — 줄의 수와 합계가 다른 vCenter 에만 따로 싣고, 더하면 전체 합계다', async () => {
  reset(); assert.ok((await call(TREE)).body.vcs.every((v) => v.t === undefined)); assert.equal((await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g3', keys: [await vmKey('srv-5')] })).statusCode, 200); assert.ok((await call(TREE)).body.vcs.every((v) => v.t === undefined), '둘 다 읽히면 줄의 수가 곧 몫이다');
  const s = snapOf(); store.snapshot = { ...s, vcenters: s.vcenters.map((v) => (v.id === 'vc-b' ? { ...v, status: 'unreachable' } : v)) }; R._resetSvcTreeForTest(); const b = (await call(TREE)).body; const v = (id) => b.vcs.find((x) => x.vc === id);
  assert.equal(v('vc-b').state, 'unread'); assert.equal(v('vc-a').s.v[0], 5); assert.deepEqual(v('vc-a').t, [4, 2, 0]); assert.equal(b.vcs.reduce((a, x) => a + (x.t ? x.t[0] : x.state === 'ok' ? x.s.v[0] : 0), 0), b.total.v[0]);
});
test('되돌리기 — 내가 바꾼 것이라도 지금 쓰기 범위 밖의 vCenter 가 걸려 있으면 막는다(그 장비의 원래 vCenter 까지)', async () => {
  reset(); const both = { username: 'mv', role: 'admin', scope: sc(['vc-a', 'vc-b']) }; const r = await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g3', keys: [await vmKey('srv-5', both)] }, both); assert.equal(r.statusCode, 200);
  assert.equal((await op({ op: 'undo', token: r.body.undo }, { ...both, scope: sc(['vc-a', 'vc-b'], ['vc-a']) })).statusCode, 403); assert.equal((await op({ op: 'undo', token: r.body.undo }, { ...both, scope: sc(['vc-a']) })).statusCode, 404); assert.equal((await op({ op: 'undo', token: r.body.undo }, both)).statusCode, 200);
});
test('폴더 키 꼴이 아닌 값은 저장소 근처에도 가지 않는다', async () => {
  reset(); const before = JSON.stringify(St.peekStore());
  for (const k of ['__proto__', 'constructor', 'f:', 'x:1', 'f:a b', `p:${'가'.repeat(5000)}`]) for (const b of [{ op: 'folder.rename', k, name: 'z' }, { op: 'folder.move', k: 'f:g3', to: k }, { op: 'folder.add', parent: k, name: 'z' }, { op: 'folder.revert', k, what: 'name' }]) assert.equal((await op({ vc: 'vc-a', ...b })).statusCode, 404, `${b.op} ${k.slice(0, 12)}`);
  assert.equal(JSON.stringify(St.peekStore()), before); assert.equal(fs.existsSync(FILE), false);
  const key = await bmKey('kr-db-01'); await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [key] }); assert.equal((await op({ op: 'bms.remove', vc: 'vc-a', k: 'x:1', keys: [key] })).statusCode, 404);
});
test('물리 서버의 출처를 일부 못 읽으면 두 응답 모두 그 사실을 싣고, ‘지금은 없는 장비’ 라고 단정하지 않는다', async () => {
  reset(); const FT = path.join(tmp, 'fleet-tags.json'); await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [await bmKey('kr-db-01')] }); assert.equal('bmUnread' in (await call(TREE)).body.meta, false); assert.equal((await setOf()).changes[0].gone, undefined);
  try {
    fs.writeFileSync(FT, '{ 깨진'); store.snapshot = snapOf(); R._resetSvcTreeForTest();
    assert.equal((await call(TREE)).body.meta.bmUnread, true); assert.equal((await call(DEV, { query: { vc: 'vc-a', k: '' } })).body.meta.bmUnread, true);
  } finally { fs.rmSync(FT, { force: true }); for (const f of fs.readdirSync(tmp)) if (f.startsWith('fleet-tags.json.corrupt')) fs.rmSync(path.join(tmp, f), { force: true }); }
});
test('CSV 의 끝 칸은 vCenter 상태 — 읽지 못한 vCenter 의 줄은 남기되 마지막으로 읽은 값이라고 적는다', async () => {
  reset(); const s = snapOf(); store.snapshot = { ...s, vcenters: s.vcenters.map((v) => (v.id === 'vc-b' ? { ...v, status: 'unreachable' } : v)) }; R._resetSvcTreeForTest();
  const lines = String((await call(CSV)).body).split('\r\n'); assert.match(lines[0], /,장애,vCenter 상태$/); const of = (n) => lines.find((l) => l.includes(n)); assert.match(of('vc-a-srv-1'), /,정상$/); assert.match(of('vc-b-srv-5'), /,읽지 못함\(마지막으로 읽은 값\)$/);
  assert.equal((await call(TREE)).body.total.v[0], 5, '화면의 합계에서는 빠진다');
  await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g3', keys: [await vmKey('srv-5')] }); assert.match(String((await call(CSV)).body).split('\r\n').find((l) => l.includes('vc-b-srv-5')), /^첫째 법인,name-vc-a,.*,읽지 못함\(마지막으로 읽은 값\)$/, '놓인 곳이 아니라 그 VM 의 원래 vCenter 상태'); assert.equal((await call(TREE)).body.total.v[0], 5);
});

test('쓰기 응답의 바뀐 수 — 볼 수 없는 vCenter 의 장비가 함께 옮겨진 것은 세지 않는다(그 폴더에 남의 장비가 있다는 사실을 알리지 않는다)', async () => {
  const setup = async () => { reset(); const k = (await op({ op: 'folder.add', vc: 'vc-a', parent: 'f:g1', name: 'P' })).body.result.k; assert.equal((await op({ op: 'bms.place', vc: 'vc-a', to: k, keys: [await bmKey('pl-db-01', ADMIN, 'vc-a', k)] })).statusCode, 200); return k; };
  const all = await op({ op: 'folder.remove', vc: 'vc-a', k: await setup() }); assert.deepEqual([all.statusCode, all.body.changed], [200, 2], '폴더 하나 + 옮겨진 물리 서버 하나');
  const some = await op({ op: 'folder.remove', vc: 'vc-a', k: await setup() }, SC_A); assert.deepEqual([some.statusCode, some.body.changed], [200, 1]);
  assert.equal(Object.values(St.peekStore().bms)[0].folder, 'f:g1', '기록은 위 폴더로 옮겨져 있다');
});
test('모두 되돌리기의 되돌리기도 장비의 원래 vCenter 로 권한을 본다 · 폴더를 없앨 때 딸려 움직인 볼 수 없는 장비는 막지 않는다', async () => {
  reset(); const u = (r, w = []) => ({ username: 'mv', role: 'admin', scope: sc(r, w) }); const both = u(['vc-a', 'vc-b']);
  await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g3', keys: [await vmKey('srv-5', both)] }, both); await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [await bmKey('pl-db-01', both)] }, both);
  const r = await op({ op: 'vc.reset', vc: 'vc-a' }, both); assert.deepEqual(r.body.result, { vms: 1, bms: 1 }); const undo = (user) => op({ op: 'undo', token: r.body.undo }, user);
  assert.equal((await undo(u(['vc-a', 'vc-b'], ['vc-a']))).statusCode, 403); const no = await undo(u(['vc-a'])); assert.deepEqual([no.statusCode, JSON.stringify(no.body).includes('vc-b')], [404, false]); assert.equal(Object.keys(St.peekStore().vms).length, 0);
  assert.equal((await undo(both)).statusCode, 200); assert.deepEqual([Object.keys(St.peekStore().vms).length, Object.keys(St.peekStore().bms).length], [1, 1]);
  const k = (await op({ op: 'folder.add', vc: 'vc-a', parent: 'f:g1', name: 'P' }, SC_A)).body.result.k; await op({ op: 'bms.place', vc: 'vc-a', to: k, keys: [await bmKey('pl-db-01', ADMIN, 'vc-a', k)] });
  const rm = await op({ op: 'folder.remove', vc: 'vc-a', k }, SC_A); assert.equal(rm.statusCode, 200); assert.equal((await op({ op: 'undo', token: rm.body.undo }, SC_A)).statusCode, 200, '자기가 한 일은 바로 되돌릴 수 있다'); assert.equal(Object.values(St.peekStore().bms)[0].folder, k);
});
test('되돌리기도 같은 법인만 — 그 사이 vCenter 의 법인이 바뀌었으면 다른 법인의 장비를 도로 넣지 않는다(빼는 쪽은 된다)', async () => {
  reset(); const put = await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [await bmKey('pl-db-01')] }); const key = Object.keys(St.peekStore().bms)[0]; const rm = await op({ op: 'bms.remove', vc: 'vc-a', keys: [key] }); assert.equal(rm.statusCode, 200);
  try {
    assignFn({ 'vc-b': G2 }); const no = await op({ op: 'undo', token: rm.body.undo }); assert.deepEqual([no.statusCode, no.body.error], [409, 'undo-changed']); assert.match(no.body.reason, /같은 법인/); assert.equal(Object.keys(St.peekStore().bms).length, 0);
  } finally { assignFn({ 'vc-b': G1 }); }
  assert.equal((await op({ op: 'undo', token: rm.body.undo })).statusCode, 200);
  // 이미 다른 법인이 된 뒤에 지운 것은 있던 자리로 돌아간다 — 그 한 대 때문에 함께 지운 폴더 이름까지 잃지 않는다
  await op({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'N' });
  try { assignFn({ 'vc-b': G2 }); const all = await op({ op: 'vc.reset', vc: 'vc-a' }); assert.equal(Object.keys(St.peekStore().bms).length, 0); assert.equal((await op({ op: 'undo', token: all.body.undo })).statusCode, 200); assert.equal(Object.keys(St.peekStore().bms).length, 1); } finally { assignFn({ 'vc-b': G1 }); }
  assert.equal(put.statusCode, 200); await op({ op: 'bms.remove', vc: 'vc-a', keys: [key] }); const fresh = await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [key] });
  try { assignFn({ 'vc-b': G2 }); assert.equal((await op({ op: 'undo', token: fresh.body.undo })).statusCode, 200, '넣은 것을 무르는 것은 법인이 달라도 된다'); assert.equal(Object.keys(St.peekStore().bms).length, 0); } finally { assignFn({ 'vc-b': G1 }); }
});
test('같은 이름의 폴더가 vCenter 에도 생긴 뒤 ‘모두 vCenter 모양으로’ 를 눌러도 한 번에 되돌릴 수 있다', async () => {
  reset(); await op({ op: 'folder.add', vc: 'vc-a', parent: '', name: 'Mail' }); const s = snapOf(); const withMail = { ...folders, list: [...folders.list, { ref: 'g8', parent: 'r', name: 'Mail' }] };
  store.snapshot = { ...s, vcenters: s.vcenters.map((v) => (v.id === 'vc-a' ? { ...v, vmFolders: withMail } : v)) }; R._resetSvcTreeForTest(); const mails = async () => (await setOf()).rows.filter((x) => x.n === 'Mail').length; assert.equal(await mails(), 2);
  const r = await op({ op: 'vc.reset', vc: 'vc-a' }); assert.equal(await mails(), 1); const u = await op({ op: 'undo', token: r.body.undo }); assert.deepEqual([u.statusCode, await mails()], [200, 2]);
});
test('한 장비의 기록이 둘이면 ‘되돌리기’ 가 둘 다 지운다 — 옛 줄이 남아 다른 vCenter 의 폴더로 되살아나지 않게(그 vCenter 도 바꿀 수 있어야 한다)', async () => {
  const setup = () => { reset(); St.mutate((d) => { d.rec('vc-b'); d.vms['vm:vc-b:vm-5'] = { vc: 'vc-b', folder: 'f:g3', name: 's', from: 'vc-b', at: 1, by: '' }; d.vms['iu:vc-b:u-vc-b-5'] = { vc: 'vc-a', folder: 'f:g3', name: 's', from: 'vc-b', at: 9, by: '' }; return {}; }); };
  setup(); const line = (await setOf()).changes; assert.deepEqual(line.map((c) => c.t), ['vm']); assert.equal((await op({ op: 'vms.revert', vc: 'vc-a', keys: [line[0].key] }, SC_AB_W_A)).statusCode, 403);
  const r = await op({ op: 'vms.revert', vc: 'vc-a', keys: [line[0].key] }); assert.equal(r.statusCode, 200); assert.deepEqual(St.peekStore().vms, {}); assert.equal((await op({ op: 'undo', token: r.body.undo })).statusCode, 200); assert.equal(Object.keys(St.peekStore().vms).length, 2);
  reset(); St.mutate((d) => { d.rec('vc-b'); d.vms['vm:vc-b:vm-5'] = { vc: 'vc-a', folder: 'f:g3', name: 's', from: 'vc-b', at: 1, by: '' }; d.vms['iu:vc-b:u-vc-b-5'] = { vc: 'vc-b', folder: 'f:g3', name: 's', from: 'vc-b', at: 9, by: '' }; return {}; });
  assert.equal((await op({ op: 'vms.revert', vc: 'vc-a', keys: ['vm:vc-b:vm-5'] })).statusCode, 404, '지금 쓰이지 않는 옛 줄만 가리켜 지금의 배치를 지울 수 없다'); assert.equal(Object.keys(St.peekStore().vms).length, 2);
  reset(); St.mutate((d) => { d.rec('vc-b'); d.vms['vm:vc-a:vm-1'] = { vc: 'vc-b', folder: 'f:g3', name: 's', from: 'vc-a', at: 1, by: '' }; d.vms['iu:vc-a:u-vc-a-1'] = { vc: 'vc-a', folder: 'f:g3', name: 's', from: 'vc-a', at: 9, by: '' }; return {}; }); assert.equal((await op({ op: 'vms.revert', vc: 'vc-a', keys: ['iu:vc-a:u-vc-a-1'] }, SC_AB_W_A)).statusCode, 403, '함께 지울 옛 줄이 바꿀 수 없는 vCenter 의 폴더에 있다');
});
test('법인 배정을 못 읽는 동안에는 ‘지금은 다른 법인의 장비’ 라고 하지 않는다', async () => {
  reset(); await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [await bmKey('pl-db-01')] }); const DCF = path.join(tmp, 'datacenters.json'); const good = fs.readFileSync(DCF); const off = async () => (await setOf()).changes[0].off;
  try { assignFn({ 'vc-b': G2 }); assert.equal(await off(), 'corp'); fs.writeFileSync(DCF, '{ 깨진'); store.snapshot = snapOf(); assert.ok(dc.datacentersLoadError()); assert.equal(await off(), undefined); } finally { fs.writeFileSync(DCF, good); for (const f of fs.readdirSync(tmp)) if (f.startsWith('datacenters.json.corrupt')) fs.rmSync(path.join(tmp, f), { force: true }); }
  assert.equal(dc.datacentersLoadError(), null); assert.equal(dc.datacenterOfVcenter('vc-b'), G1);
});
test('어느 vCenter 의 것인지 모르는 기록은 쓰기 범위가 있는 계정이 지우지 못한다 — 모두 되돌리기는 남겨 두고 몇 대인지 말한다', async () => {
  const W_A = { username: 'op-wa', role: 'operator', scope: sc([], ['vc-a']) }; reset(); St.mutate((d) => { d.rec('vc-a'); d.bms['st:gone1'] = { vc: 'vc-a', folder: 'f:g3', name: '없어진 서버', at: 1, by: '' }; return {}; });
  assert.equal((await op({ op: 'bms.remove', vc: 'vc-a', keys: ['st:gone1'] }, W_A)).statusCode, 403); const r = await op({ op: 'vc.reset', vc: 'vc-a' }, W_A); assert.deepEqual([r.statusCode, r.body.result.bms, r.body.result.kept], [200, 0, 1]); assert.equal(Object.keys(St.peekStore().bms).length, 1);
  assert.equal((await op({ op: 'bms.remove', vc: 'vc-a', keys: ['st:gone1'] })).statusCode, 200, '전체 범위 계정은 지운다');
});
test('모두 되돌리기 — 지금 쓰이지 않는 옛 줄만 이 vCenter 에 있으면 그 줄만 지운다(다른 vCenter 의 지금 배치는 그대로)', async () => {
  reset(); St.mutate((d) => { d.rec('vc-a'); d.rec('vc-b'); d.vms['vm:vc-b:vm-5'] = { vc: 'vc-a', folder: 'f:g3', name: 's', from: 'vc-b', at: 1, by: '' }; d.vms['iu:vc-b:u-vc-b-5'] = { vc: 'vc-b', folder: 'f:g3', name: 's', from: 'vc-b', at: 9, by: '' }; return {}; });
  assert.equal((await op({ op: 'vc.reset', vc: 'vc-a' })).statusCode, 200); assert.deepEqual(Object.keys(St.peekStore().vms), ['iu:vc-b:u-vc-b-5']);
});
test('설정을 계산하는 사이 저장소가 바뀌면 섞인 모양을 주지 않는다 — 준 판 번호와 내용이 늘 맞는다', async () => {
  let no = 0; const seen = new Set();
  for (let n = 0; n < 40; n += 1) {
    reset(); await call(SET); await op({ op: 'folder.hide', vc: 'vc-c', k: 'f:g9', hidden: true }); const was = (await call(SET)).body.changesN; await op({ op: 'folder.hide', vc: 'vc-c', k: 'f:g3', hidden: true }); const old = St.viewToken();
    const wait = call(SET); for (let i = 0; i < n; i += 1) await null;   // 입력은 만들어 둔 채 트리만 새로 만든다 — 그 사이의 틈을 한 칸씩 옮겨 가며 바꾼다
    St.mutate((d) => { d.rec('vc-a'); d.vms['iu:vc-a:u-vc-a-1'] = { vc: 'vc-a', folder: 'f:g3', name: 's', from: 'vc-a', at: 1, by: '' }; return {}; });
    const r = await wait; if (r.statusCode === 409) { no += 1; assert.equal(r.body.error, 'changed'); continue; }
    assert.equal(r.statusCode, 200); seen.add(r.body.rev === old); assert.equal(r.body.changesN, was + 1 + (r.body.rev === old ? 0 : 1), `${n}번째 — 번호와 내용이 다른 판이다`);
  }
  assert.ok(no > 0, '계산하는 사이에 바뀐 때가 한 번은 있어야 이 시험에 뜻이 있다');
});
test('이미 그 폴더에 있는 장비를 다시 넣으면 0대 — 저장하지 않는다', async () => {
  reset(); const v = await vmKey('srv-1'); const b = await bmKey('kr-db-01'); for (const [what, to, key] of [['vms.place', 'f:g3', v], ['bms.place', 'f:g3', b]]) {
    const one = await op({ op: what, vc: 'vc-a', to, keys: [key] }); assert.equal(one.body.result.moved, 1); const two = await op({ op: what, vc: 'vc-a', to, keys: [key] }); assert.deepEqual([two.statusCode, two.body.result.moved, two.body.changed, two.body.rev], [200, 0, 0, one.body.rev], what);
  }
  assert.equal((await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g2', keys: [await vmKey('srv-2')] })).body.result.moved, 0, 'vCenter 에서도 그 폴더다');
});

// ── 법인별로 나눠서 보기(README 12절 — 결정 47 ~ 60) ──
const corpList = (b) => b.corps.list.map((c) => [c.id, c.label, c.vcs, c.s.v[0], c.s.b]);
const SC_AC = { ...ADMIN, username: 'ac', scope: sc(['vc-a', 'vc-c']) };
const withDc = async (fn) => { const DCF = path.join(tmp, 'datacenters.json'); const good = fs.readFileSync(DCF); try { await fn(DCF); } finally { fs.writeFileSync(DCF, good); for (const f of fs.readdirSync(tmp)) if (f.startsWith('datacenters.json.corrupt')) fs.rmSync(path.join(tmp, f), { force: true }); store.snapshot = snapOf(); assert.equal(dc.datacentersLoadError(), null); assert.equal(dc.datacenterOfVcenter('vc-b'), G1); } };
test('법인 묶음: 표시 순서 · 소계를 더하면 전체 · 추가 자료 · 미지정은 맨 뒤 · 범위 계정은 보이는 것만', async () => {
  reset(); await op({ op: 'bms.place', vc: 'vc-a', to: 'f:g2', keys: [await bmKey('kr-db-01')] }); let b = (await call(TREE, { query: { extra: 'cpu,gpu' } })).body;
  assert.deepEqual(corpList(b), [[G1, '첫째 법인', ['vc-a', 'vc-b'], 5, 1], [G2, '둘째 법인', ['vc-c'], 1, 0]]); assert.equal(b.corps.empty, undefined); assert.equal(b.corps.unread, undefined);
  for (let i = 0; i < 9; i += 1) assert.equal(b.corps.list.reduce((a, c) => a + c.s.v[i], 0), b.total.v[i], `칸 ${i} — 더하면 전체`); assert.deepEqual(Object.keys(b.corps.list[0].s.x), ['cpu', 'gpu']); assert.equal(b.corps.list[0].s.x.cpu[0], 50);
  b = (await call(TREE, { user: SC_AC })).body; assert.deepEqual(corpList(b), [[G1, '첫째 법인', ['vc-a'], 4, 1], [G2, '둘째 법인', ['vc-c'], 1, 0]], '같은 법인에 못 보는 vCenter 가 있어도 알리지 않는다'); assert.equal(JSON.stringify(b).includes('vc-b'), false);
  await withDc(async () => {
    dc.saveDatacenterOrder([G2, G1]); dc.setVcenterDatacenter('vc-a', ''); dc.addDatacenter({ id: 'corp3', name: '빈 곳' }); b = (await call(TREE)).body;
    assert.deepEqual(corpList(b).map((c) => c.slice(0, 3)), [[G2, '둘째 법인', ['vc-c']], [G1, '첫째 법인', ['vc-b']], ['*none', '법인 미지정', ['vc-a']]]); assert.equal(b.corps.list[2].none, true); assert.equal(b.corps.empty, 1, 'vCenter 가 없는 법인 수');
    assert.equal('empty' in (await call(TREE, { user: SC_AC })).body.corps, false, '범위 계정에는 vCenter 가 없는 법인 수를 말하지 않는다 — 못 보는 vCenter 가 든 법인일 수 있다');
    assert.equal((await call(DEV, { query: { corp: '*none' } })).body.path[0], '법인 미지정'); assert.deepEqual((await call(FIND, { query: { q: 'srv', corp: '*none' } })).body.hits.map((x) => x[0]), ['vc-a', 'vc-a', 'vc-a']);
  });
});
test('법인을 바꾸면(배정 · 순서 · 이름) 같은 주소의 응답도 바뀐다 — 옛 묶음이 캐시에서 나가지 않고 판 번호도 바뀐다', async () => {
  reset(); await withDc(async () => {
    const get = async () => (await call(TREE, { n: 'corp-same' })).body; const a = await get(); const dev = async () => (await call(DEV, { query: { vc: 'vc-a', k: '' } })).body.rev; assert.equal(await dev(), a.rev, '본 화면과 장비 목록의 판 번호는 같은 규칙이다'); assert.ok(a.rev.startsWith(`${St.storeRev()}.`));
    dc.updateDatacenter(G2, { name: '새 이름' }); const b = await get(); assert.deepEqual(b.corps.list.map((c) => c.label), ['첫째 법인', '새 이름 법인']); assert.notEqual(b.rev, a.rev); assert.equal(await dev(), b.rev);
    dc.saveDatacenterOrder([G2, G1]); const c = await get(); assert.deepEqual(c.corps.list.map((x) => x.id), [G2, G1]); assert.notEqual(c.rev, b.rev); dc.setVcenterDatacenter('vc-b', G2); const d = await get(); assert.deepEqual(d.corps.list.map((x) => x.vcs), [['vc-b', 'vc-c'], ['vc-a']]); assert.notEqual(d.rev, c.rev);
  });
});
test('판 번호는 그 계정에 보이는 묶음으로만 만든다 — 못 보는 vCenter 의 법인이 바뀌어도 같다(번호로 맞혀 볼 수 없다)', async () => {
  reset(); await withDc(async () => {
    const seen = async () => { const t = (await call(TREE, { user: SC_AC })).body.rev; assert.equal((await call(DEV, { user: SC_AC, query: { vc: 'vc-a', k: '' } })).body.rev, t); assert.equal((await call(DEV, { user: SC_AC, query: { corp: G1 } })).body.rev, t); return t; };
    const all = async () => (await call(TREE)).body.rev; const a = await seen(); const w = await all(); dc.setVcenterDatacenter('vc-b', G2); assert.equal(await seen(), a, 'vc-b 는 이 계정에 보이지 않는다'); assert.notEqual(await all(), w, '전체를 보는 계정은 바뀐다');
    dc.addDatacenter({ id: 'corp9', name: '빈 법인' }); assert.equal(await seen(), a, 'vCenter 가 없는 법인이 생긴 것도 알리지 않는다'); dc.setVcenterDatacenter('vc-a', G2); assert.notEqual((await call(TREE, { user: SC_AC })).body.rev, a, '보이는 vCenter 의 법인이 바뀌면 바뀐다');
  });
});
test('법인 하나의 장비: vCenter 가 하나뿐인 법인은 폴더 글도 준다 · 폴더 이름은 놓인 vCenter 의 것', async () => {
  reset(); await op({ op: 'bms.place', vc: 'vc-c', to: 'f:g1', keys: [await bmKey('us-db-01', ADMIN, 'vc-c', 'f:g1')] });
  let b = (await call(DEV, { query: { corp: G2 } })).body; assert.deepEqual([b.where, b.total, b.vms], [[{ n: 1, name: 'A.Platform' }], 2, 1], '본 화면의 합친 줄(vCenter 하나뿐인 법인)은 물리 서버 칸에 어느 폴더인지도 적는다');
  const s = snapOf(); const other = { ...folders, list: folders.list.map((f) => ({ ...f, name: `${f.name}-B` })) }; store.snapshot = { ...s, vcenters: s.vcenters.map((v) => (v.id === 'vc-b' ? { ...v, vmFolders: other } : v)) }; R._resetSvcTreeForTest();
  b = (await call(DEV, { query: { corp: G1 } })).body; assert.deepEqual(b.rows.map((x) => [x.n, x.vn, x.f]), [['vc-a-srv-1', 'name-vc-a', '10.Backup'], ['vc-a-srv-2', 'name-vc-a', '10.Backup'], ['vc-a-srv-3', 'name-vc-a', 'B.Business'], ['vc-a-srv-4', 'name-vc-a', 'Templates'], ['vc-b-srv-5', 'name-vc-b', 'A.Platform-B']]);
});
test('법인 소계의 장애 — 호스트의 부품 장애를 vCenter · 전체와 같은 값으로 싣는다', async () => {
  reset(); const pf = await import('../src/partfault/db.js'); const s = snapOf(); store.snapshot = { ...s, hosts: [{ id: 'vc-a:h1', vcenterId: 'vc-a', name: 'esx-1', serviceTag: 'TAGH1' }, { id: 'vc-c:h1', vcenterId: 'vc-c', name: 'esx-1', serviceTag: 'TAGH2' }] };
  assert.equal((await pf.applyTransition({ opened: [1, 2].map((i) => ({ agent: '', partKey: `idrac:TAGH1:psu:${i}`, scope: 'idrac', deviceId: 'd', deviceKey: 'TAGH1', state: 'fault' })) })).saved, true);
  try {
    R._resetSvcTreeForTest(); const b = (await call(TREE, { query: { extra: 'faults' } })).body; const of = (v) => v.s.x.faults; const [g1, g2] = b.corps.list; const [va, vb, vc] = b.vcs;
    assert.equal(of(va)[2], 2, 'esx-1 의 열린 장애 둘'); assert.equal(of(va)[3], 1, 'esx-2 는 목록에 없어 모름'); assert.deepEqual(of(g1), of(va).map((n, i) => n + of(vb)[i])); assert.deepEqual(of(g2), of(vc)); assert.deepEqual(of(g2).slice(2, 4), [0, 0], '장애가 없는 것은 0 — 모름이 아니다');
    const d = (await call(DEV, { query: { corp: G1, extra: 'faults' } })).body; assert.deepEqual(d.rows.map((x) => x.x.faults), [{ host: 2 }, { host: 2 }, { host: null }, { host: 2 }, { host: null }]);
  } finally { await pf.applyTransition({ closed: [1, 2].map((i) => ({ agent: '', partKey: `idrac:TAGH1:psu:${i}`, state: 'fault' })) }); }
});
test('부품 장애 기능을 끄면 DB 에 옛 장애가 남아 있어도 세지 않고 꺼짐(off)이라고 말한다', async () => {
  reset(); const pf = await import('../src/partfault/db.js'); const s = snapOf(); store.snapshot = { ...s, hosts: [{ id: 'vc-a:h1', vcenterId: 'vc-a', name: 'esx-1', serviceTag: 'TAGOFF' }] };
  assert.equal((await pf.applyTransition({ opened: [{ agent: '', partKey: 'idrac:TAGOFF:psu:1', scope: 'idrac', deviceId: 'd', deviceKey: 'TAGOFF', state: 'fault' }] })).saved, true);
  const was = process.env.PARTFAULT_ENABLED;
  const see = async () => { R._resetSvcTreeForTest(); store.snapshot = { ...store.snapshot, generatedAt: store.snapshot.generatedAt + 1 }; const b = (await call(TREE, { query: { extra: 'faults' } })).body; return [b.meta.faults, b.vcs.find((x) => x.vc === 'vc-a').s.x.faults]; };
  try {
    process.env.PARTFAULT_ENABLED = 'true'; const on = await see(); assert.equal(on[0].available, true); assert.equal(on[1][2], 1, '켜면 센다');
    process.env.PARTFAULT_ENABLED = 'false'; const off = await see(); assert.deepEqual(off[0], { available: false, reason: 'off' }); assert.equal(off[1][2], 0); assert.equal(off[1][3], 2, '끄면 모든 호스트가 모름 — 장애 0 이 아니다');
  } finally {
    if (was === undefined) delete process.env.PARTFAULT_ENABLED; else process.env.PARTFAULT_ENABLED = was;
    await pf.applyTransition({ closed: [{ agent: '', partKey: 'idrac:TAGOFF:psu:1', state: 'fault' }] });
  }
});
test('법인 하나의 장비: vCenter 칸 · 상한 한 번 · 물리 서버 먼저 · 소계와 같은 수 · 폴더 글은 싣지 않는다', async () => {
  reset(); await op({ op: 'bms.place', vc: 'vc-b', to: 'f:g1', keys: [await bmKey('pl-db-01', ADMIN, 'vc-b', 'f:g1')] }); await op({ op: 'vms.place', vc: 'vc-a', to: 'f:g3', keys: [await vmKey('srv-5')] });
  let b = (await call(DEV, { query: { corp: G1, extra: 'cpu' } })).body; assert.deepEqual(b.rows.map((x) => [x.n, x.vn, x.f]), [['pl-db-01', 'name-vc-b', 'A.Platform'], ['vc-a-srv-1', 'name-vc-a', '10.Backup'], ['vc-a-srv-2', 'name-vc-a', '10.Backup'], ['vc-a-srv-3', 'name-vc-a', 'B.Business'], ['vc-a-srv-4', 'name-vc-a', 'Templates'], ['vc-b-srv-5', 'name-vc-a', 'B.Business']], 'vCenter 칸 = 놓인 폴더의 vCenter');
  assert.deepEqual([b.corp, b.path, b.where, b.total, b.vms, b.on, 'vc' in b, 'k' in b], [G1, ['첫째 법인'], [], 6, 5, 3, false, false]); assert.equal(b.rows[5].vc, 'vc-b', '상세 화면은 원래 vCenter 의 것'); assert.equal(b.rows[1].vc, 'vc-a'); assert.ok(b.top.cpu);
  const s = (await call(TREE)).body.corps.list.find((c) => c.id === G1).s; assert.deepEqual([s.v[0], s.b, s.v[9]], [b.vms, b.total - b.vms, b.hosts]); assert.equal('vn' in (await call(DEV, { query: { vc: 'vc-a', k: '' } })).body.rows[0], false, 'vCenter 줄 · 폴더 줄에는 그 칸이 없다');
  assert.deepEqual((await call(DEV, { query: { corp: G1, view: 'bm' } })).body.rows.map((x) => x.t), ['bm']); assert.deepEqual((await call(DEV, { query: { corp: G1, view: 'vm', off: '0' } })).body.rows.map((x) => x.n), ['vc-a-srv-1', 'vc-a-srv-3', 'vc-b-srv-5']);
  assert.equal((await call(DEV, { query: { corp: G1, vc: 'vc-c', k: 'f:zz' } })).body.total, 6, '법인을 적었으면 vCenter · 폴더는 보지 않는다');
  const snap = snapOf(); store.snapshot = { ...snap, vms: [...snap.vms, ...Array.from({ length: 1300 }, (_, i) => vm('vc-a', 1000 + i, 'g3')), ...Array.from({ length: 1300 }, (_, i) => vm('vc-b', 3000 + i, 'g3'))] }; R._resetSvcTreeForTest(); b = (await call(DEV, { query: { corp: G1 } })).body; assert.deepEqual([b.total, b.limit, b.rows.length], [2606, 2000, 2000]);
});
test('법인 하나의 장비: 읽지 못한 vCenter 의 것과 뺀 폴더의 것은 없다 — 소계와 같다', async () => {
  reset(); await op({ op: 'folder.hide', vc: 'vc-a', k: 'f:g9', hidden: true }); const s = snapOf(); store.snapshot = { ...s, vcenters: s.vcenters.map((v) => (v.id === 'vc-b' ? { ...v, status: 'unreachable' } : v)) }; R._resetSvcTreeForTest();
  const b = (await call(DEV, { query: { corp: G1 } })).body; assert.deepEqual(b.rows.map((x) => x.n), ['vc-a-srv-1', 'vc-a-srv-2', 'vc-a-srv-3']); const t = (await call(TREE)).body; assert.equal(t.corps.list[0].s.v[0], 3); assert.deepEqual(t.vcs.map((v) => v.state), ['ok', 'unread', 'ok']);
});
test('법인으로 거르기 — 없는 법인 · 범위 밖 법인 · 묶음을 못 읽을 때는 404(전체를 대신 주지 않는다)', async () => {
  reset(); assert.deepEqual((await call(FIND, { query: { q: 'srv', corp: G2 } })).body.hits, [['vc-c', 'f:g1', 1]]);
  for (const k of [DEV, FIND, CSV]) {
    for (const corp of ['nope', '__proto__', 'constructor', '*none']) { const r = await call(k, { query: { q: 'srv', corp } }); assert.equal(r.statusCode, 404, `${k} ${corp}`); assert.match(r.body.reason, /법인/); }
    assert.equal((await call(k, { user: { ...ADMIN, scope: sc(['vc-a']) }, query: { q: 'srv', corp: G2 } })).statusCode, 404, `${k} — 못 보는 vCenter 만 든 법인은 있다는 것도 알리지 않는다`);
  }
  await withDc(async (DCF) => {
    fs.writeFileSync(DCF, '{ 깨진'); store.snapshot = snapOf(); R._resetSvcTreeForTest(); assert.ok(dc.datacentersLoadError()); const t = (await call(TREE)).body; assert.deepEqual(t.corps, { unread: true, list: [] }); assert.equal(t.total.v[0], 6, '합계는 그대로'); assert.equal(JSON.stringify(t).includes('깨진'), false);
    for (const k of [DEV, FIND, CSV]) assert.equal((await call(k, { query: { q: 'srv', corp: G1 } })).statusCode, 404, k); const l = String((await call(CSV)).body).split('\r\n'); assert.match(l[0], /^\uFEFF법인,vCenter,/); assert.equal(l.slice(1).every((x) => x.startsWith('읽지 못함,')), true, '법인 칸은 빈칸이 아니라 읽지 못했다고 적는다');
  });
});
test('CSV: 고른 법인만 · 파일 이름에 법인 · 미지정 · 법인을 하나도 정하지 않은 포탈은 예전 파일 그대로', async () => {
  reset(); let r = await call(CSV, { query: { corp: G2 } }); const lines = String(r.body).split('\r\n'); assert.equal(lines.length, 2); assert.match(lines[1], /^둘째 법인,name-vc-c,A\.Platform,VM,vc-c-srv-6,/);
  const head = (x) => x.headers['Content-Disposition']; const day = /filename="svc-inventory-(\d{4}-\d\d-\d\d)\.csv"/.exec(head(r))[1]; assert.equal(head(r), `attachment; filename="svc-inventory-${day}.csv"; filename*=UTF-8''${encodeURIComponent(`svc-inventory-둘째법인-${day}.csv`)}`); assert.equal(head(await call(CSV)), `attachment; filename="svc-inventory-${day}.csv"`);
  await withDc(async () => {
    dc.updateDatacenter(G2, { name: `A/B "x"; y'(1)*\r\nZ:?` }); r = await call(CSV, { query: { corp: G2 } }); assert.match(head(r), /^[\x20-\x7e]+$/); assert.equal(decodeURIComponent(/filename\*=UTF-8''([A-Za-z0-9%._-]+)$/.exec(head(r))[1]), `svc-inventory-ABx;y'(1)Z법인-${day}.csv`);
    dc.setVcenterDatacenter('vc-c', ''); r = await call(CSV, { query: { corp: '*none' } }); assert.match(String(r.body).split('\r\n')[1], /^법인 미지정,name-vc-c,/); assert.match(decodeURIComponent(head(r)), /svc-inventory-법인미지정-/);
    dc.removeDatacenter(G1); dc.removeDatacenter(G2); r = await call(CSV); assert.match(String(r.body).split('\r\n')[0], /^\uFEFFvCenter,폴더,/); assert.match(String(r.body).split('\r\n')[1], /^name-vc-a,/); assert.deepEqual((await call(TREE)).body.corps.list.map((c) => c.id), ['*none']);
  });
});

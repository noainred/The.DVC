/**
 * 서비스 트리 — 좌우로 나눈 화면의 서버 쪽(routes/api/svcTree.js · svctree/{services,backup}.js · 설계 docs/design/svc-inventory-vcenter-tree/README.md 14 · 15 · 16절).
 *  ① VM 백업 — Backup › Summary 와 같은 기준 · 모름과 안 됨을 가른다 · 더하면 전체
 *  ② 서비스별 — 같은 이름의 폴더를 모은다 · 서비스의 합 + 폴더 밖 = 전체 · 법인 하나의 몫 · 없는 서비스는 404
 *  ③ 응답 캐시의 열쇠(ETag) — 범위 계정은 안 보이는 법인의 변경을 알 수 없다
 *  ④ 스토리지 · 네트워크 직접 넣기 — 같은 법인만 · 여러 폴더 · 손으로 적기 · 고치기 · 빼기 · 되돌리기 · 폴더 없애기 · 모두 지우기
 *  ⑤ 범위 · 가림 — 다른 법인 장비가 줄 · 수 · 찾기 · 바꾼 곳 · 오류 글 어디에도 없다 · 관리 주소는 전체 범위 관리자만
 *  ⑥ 이음 줄의 수 = counts · 폴더 · 법인 · 서비스가 같은 판정
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const tmp = process.env.CONFIG_DIR; const FILE = path.join(tmp, 'svc-tree.json');
process.env.DATA_SOURCE = 'live'; fs.writeFileSync(path.join(tmp, 'runtime.json'), JSON.stringify({ dataSource: 'live' }));
const dc = await import('../src/datacenter/store.js');
const { store } = await import('../src/store.js');
const St = await import('../src/svctree/store.js'); const { LIMITS } = St;
const R = await import('../src/routes/api/svcTree.js');
const L = await import('../src/routes/api/svcTreeLinks.js');
const stReg = await import('../src/storage/registry.js');
const sanReg = await import('../src/sanswitch/registry.js');
const cvpReg = await import('../src/cvp/registry.js');
const { actualBackup } = await import('../src/svctree/backup.js');
const { emptyStat, mergeStat, addVm } = await import('../src/svctree/build.js'); const { vmScope } = await import('../src/veeam/backupStatus.js');
const { svcId } = await import('../src/svctree/services.js');
const { deviceRow, packStat } = await import('../src/svctree/view.js');

const routes = new Map();
R.registerSvcTree({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
const sc = (vcenters = [], writeVcenters = []) => ({ vcenters, regions: [], writeVcenters });
const ADMIN = { username: 'admin', role: 'admin', scope: sc() }; const OPER = { username: 'oper', role: 'operator', scope: sc() };
const AD_A = { username: 'ad-a', role: 'admin', scope: sc(['vc-a']) }; const AD_C = { username: 'ad-c', role: 'admin', scope: sc(['vc-c']) }; const AD_AB_W_A = { username: 'ad-ab', role: 'admin', scope: sc(['vc-a', 'vc-b'], ['vc-a']) };
const B = '/tools/svc-inventory/tree';
let seq = 0;
async function call(key, { user = ADMIN, query = {}, body = {}, n = (seq += 1), headers = {} } = {}) {
  const res = { statusCode: 200, headers: {}, body: undefined, headersSent: false,
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = JSON.parse(JSON.stringify(o)); this.headersSent = true; return this; },
    setHeader(k, v) { this.headers[k] = v; }, set(k, v) { this.headers[k] = v; return this; }, end() { this.headersSent = true; return this; }, send(x) { this.body = x; this.headersSent = true; return this; } };
  const req = { user, query, body: JSON.parse(JSON.stringify(body)), ip: '127.0.0.1', headers, method: key.split(' ')[0], originalUrl: `${key.replace(/^\w+ /, '/api')}?${new URLSearchParams(query)}&n=${n}` };
  for (const h of routes.get(key)) { let next = false; await h(req, res, (e) => { if (e) throw e; next = true; }); if (!next) break; }
  return res;
}
const get = async (p, query = {}, user = ADMIN) => { const r = await call(`GET ${B}${p}`, { user, query }); assert.equal(r.statusCode, 200, `${p} ${JSON.stringify(query)} → ${r.statusCode} ${r.body?.reason || ''}`); return r.body; };
const code = async (p, query, user = ADMIN) => (await call(`GET ${B}${p}`, { user, query })).statusCode;
const op = (body, user = ADMIN) => call(`POST ${B}/op`, { user, body: { rev: St.viewToken(), ...body } });
const did = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, r.body.reason); return r.body; };

let gen = 0;
const folders = (names = {}) => ({ roots: [{ ref: 'r', dc: 'DC1' }], list: [{ ref: 'g1', parent: 'r', name: names.g1 || 'A.Platform' }, { ref: 'g2', parent: 'g1', name: '10.Backup' }, { ref: 'g3', parent: 'r', name: 'B.Business' }] });
const vm = (vc, n, ref, x = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `${vc}-srv-${n}`, instanceUuid: `u-${vc}-${n}`, folderRef: ref, vcDcPath: 'DC1', powerState: 'POWERED_ON', cpuCount: 4, memMB: 8192, storageGB: 60, uncommittedGB: 40, host: 'esx-1', guestFullName: 'Rocky Linux 9', cpuUsagePct: 10, memUsagePct: 50, ipAddress: `198.51.100.${n}`, ipAddresses: [`198.51.100.${n}`], ...x });
const snapOf = (o = {}) => ({ ...store.snapshot, initial: false, generatedAt: Date.now() + 1000 + (gen += 7),
  vcenters: ['vc-a', 'vc-b', 'vc-c'].map((id) => ({ id, name: `name-${id}`, status: 'connected', vmFolders: folders(id === 'vc-c' ? { g1: ' a.platform ' } : {}) })), hosts: [], datastores: [],
  vms: [vm('vc-a', 1, 'g2'), vm('vc-a', 2, 'g1', { powerState: 'POWERED_OFF' }), vm('vc-a', 3, 'g3'), vm('vc-a', 4, 'r'), vm('vc-b', 5, 'g1'), vm('vc-c', 6, 'g1'), vm('vc-c', 7, 'g3')], ...o });
const prev = store.snapshot; after(() => { store.snapshot = prev; });
function use(o) { R._resetSvcTreeForTest(); L._resetForTest(); store.snapshot = snapOf(o); }
function reset(o) { try { fs.rmSync(FILE); } catch { /* 없음 */ } St._resetForTest(); use(o); }

const [G1, G2] = ['첫째 법인', '둘째 법인'].map((name, i) => { const r = dc.addDatacenter({ id: `corp${i + 1}`, name }); return r?.datacenter?.id || r?.id || dc.listDatacenters().find((d) => d.name === name).id; });
for (const [v, g] of [['vc-a', G1], ['vc-b', G1], ['vc-c', G2]]) dc.setVcenterDatacenter(v, g);
const ST = {}; for (const [k, name, host, corp] of [['a', 'stor-kr-01', '192.0.2.21', G1], ['a2', 'stor-kr-02', '192.0.2.22', G1], ['ip', '192.0.2.23', '192.0.2.23', G1], ['c', 'stor-us-01', '192.0.2.31', G2], ['n', 'stor-none-01', '192.0.2.41', '']]) ST[k] = `s:${stReg.saveDevice({ type: 'powermax', name, host, username: 'u', password: 'p', datacenterId: corp }).id}`;
const SW = {}; for (const [k, name, host, corp] of [['a', 'san-kr-01', '192.0.2.51', G1], ['c', 'san-us-01', '192.0.2.61', G2]]) SW[k] = `w:${sanReg.saveDevice({ type: 'brocade', name, host, username: 'u', password: 'p', datacenterId: corp }).id}`;
const find = async (kind, q, o = {}) => get('/search', { kind, vc: 'vc-a', k: 'f:g2', q, ...o.query }, o.user);
const own = async (k = 'f:g2', vc = 'vc-a', user = ADMIN) => get('/own', { vc, k }, user);
const setVc = async (vc = 'vc-a', user = ADMIN) => (await get('/settings', { vc }, user)).vcs.find((v) => v.vc === vc);
const vsum = (s) => [...s.v]; const add = (a, b) => a.map((n, i) => n + b[i]);

// ───────── ① VM 백업 ─────────
test('VM 백업 판정 — 됨 · 안 됨 · 모름 · 이어지지 않음을 가르고 마지막 성공 시각은 아는 것만', () => {
  const V = (byVm = {}, absentKnown = true) => ({ known: true, absentKnown, byVm }); const J = (job, ok = null) => ({ job, ok });
  const go = (v, b) => { const r = actualBackup(v, 'x', b); return [r.v, r.b, r.at]; };
  assert.deepEqual(go(null, undefined), [undefined, undefined, undefined], '두 솔루션 모두 이어지지 않음');
  assert.deepEqual(go(V({ x: { lb: 500, rp: 3 } }), undefined), [true, undefined, 500]); assert.deepEqual(go(V(), undefined), [false, undefined, 0], '대조에 없다고 확인');
  assert.deepEqual(go(V({}, false), undefined), [null, undefined, undefined], '대조에 없는 것을 모를 때 — 안 됨이 아니다'); assert.deepEqual(go({ known: false, absentKnown: false, byVm: {} }, undefined), [null, undefined, undefined]);
  assert.deepEqual(go({ known: false, absentKnown: false, byVm: { x: { lb: 5 } } }, undefined)[0], null, '아직 모르는 대조의 줄은 쓰지 않는다');
  assert.deepEqual(go(null, J(true, 700)), [undefined, true, 700]); assert.deepEqual(go(null, J(false)), [undefined, false, 0]); assert.deepEqual(go(null, J(null)), [undefined, null, undefined]);
  assert.deepEqual(go(V({ x: { lb: 500, rp: 3 } }), J(true, 700)), [true, true, 700], '늦은 것'); assert.deepEqual(go(V({ __proto__: null }), J(true, null))[0], false);
  assert.equal(actualBackup(V(), 'constructor', undefined).v, false, '이름이 우연히 객체의 속성이어도 백업된 것이 아니다');
});
test('VM 백업 합계 — 됨 + 모름 + 이어지지 않음 + 안 됨 = VM · 두 솔루션은 겹쳐 센다 · 꺼진 VM 의 몫', () => {
  const s = emptyStat(); const d = (bk, on = true) => ({ kind: 'vm', vcpu: 1, memMB: 1, diskGB: 1, usedGB: 1, on, off: !on, bk });
  for (const [bk, on] of [[{ v: true, b: false }, true], [{ v: true, b: true }, true], [{ v: undefined, b: true }, false], [{ v: null, b: false }, true], [{ v: false, b: null }, true], [{ v: undefined, b: undefined }, true], [{ v: false, b: false }, false], [{ v: true, b: null }, true]]) addVm(s, d(bk, on));
  const a = s.a; assert.deepEqual([a.n, a.kOk, a.kV, a.kB, a.kBoth, a.kU, a.kNone], [8, 4, 3, 2, 1, 2, 1]); assert.equal(a.n - a.kOk - a.kU - a.kNone, 1, '안 됨 — 확인된 한 대뿐');
  assert.deepEqual([s.f.n, s.f.kOk, s.f.kB], [2, 1, 1]);
});
test('VM 백업 합계 — 템플릿 · vCLS 는 세지 않는다: 분모가 Backup › Summary 와 같고, 백업된 템플릿도 어느 수에 들지 않으며, 합친 줄 · 꺼진 VM 의 몫도 같다', async () => {
  const s = emptyStat(); const d = (bk, sys, on = true) => ({ kind: 'vm', on, off: !on, bk, sys });
  for (const [bk, sys, on] of [[{ v: true, b: true }, true, false], [{ v: null }, true, true], [{}, true, true], [{ v: false }, true, false], [{ v: true }, false, true], [{ v: false }, false, false]]) addVm(s, d(bk, sys, on));
  assert.deepEqual(packStat(s, new Set()).k, [1, 1, 0, 0, 0, 0, 4, 0]); assert.deepEqual(packStat(s, new Set()).ko, [0, 0, 0, 0, 0, 0, 2, 0]);   // 끝 칸 = Hyper-V VM(v3.134 — 백업을 대조하지 않아 분모에서 뺀다) assert.equal(s.a.n, 6, 'VM 수에는 그대로 센다(결정 14)');
  const sum = mergeStat(mergeStat(emptyStat(), s), s); assert.deepEqual([sum.a.kSys, sum.f.kSys, sum.a.kOk], [8, 4, 2]);
  const odd = [vm('vc-a', 1, 'g2'), vm('vc-a', 2, 'g2', { template: true, powerState: 'POWERED_OFF' }), vm('vc-a', 3, 'g2', { name: 'vCLS-4c4c4544-0001' }), vm('vc-a', 4, 'g2', { name: 'VCLS (1)', powerState: 'POWERED_OFF' }), vm('vc-a', 5, 'g3', { name: 'my-vcls' }), vm('vc-a', 6, 'g3', { template: 'true' }), vm('vc-c', 7, 'g1', { template: true })];
  reset({ vms: odd }); const t = await get(''); const n = (list) => vmScope(list).vms.length; const of = (x) => x.v[0] - x.k[6];
  assert.deepEqual([t.total.v[0], t.total.k[6], of(t.total)], [7, 4, n(odd)]); assert.deepEqual([t.total.ko[6], t.total.o[0]], [2, 2]);
  for (const v of t.vcs) assert.equal(of(v.s), n(odd.filter((x) => x.vcenterId === v.vc)), v.vc);
  assert.deepEqual(t.vcs.find((v) => v.vc === 'vc-a').rows.filter((r) => ['f:g2', 'f:g3'].includes(r.k)).map((r) => [r.k, r.s.v[0], r.s.k[6]]), [['f:g2', 4, 3], ['f:g3', 2, 0]]);
  assert.equal(t.corps.list.reduce((a, c) => a + c.s.k[6], 0), 4); assert.equal(t.svcs.list.reduce((a, x) => a + x.s.k[6], 0) + (t.svcs.rest.k?.[6] || 0), 4, '서비스별로 더해도 같다');
});

// ───────── ② 서비스별 ─────────
test('서비스 — 같은 이름의 1단계 폴더를 모은다 · 법인 줄 · 합 + 폴더 밖 = 전체 · 뺀 폴더는 없다', async () => {
  reset(); const t = await get(''); const sv = t.svcs; assert.equal(sv.by, 'corp');
  assert.deepEqual(sv.list.map((x) => [x.id, x.n, x.s.v[0], x.corps.map((c) => [c.label, c.s.v[0], c.at])]), [['a.platform', 'A.Platform', 4, [['첫째 법인', 3, [['vc-a', 'f:g1'], ['vc-b', 'f:g1']]], ['둘째 법인', 1, [['vc-c', 'f:g1']]]]], ['b.business', 'B.Business', 2, [['첫째 법인', 1, [['vc-a', 'f:g3'], ['vc-b', 'f:g3']]], ['둘째 법인', 1, [['vc-c', 'f:g3']]]]]], '앞뒤 공백 · 대소문자는 가르지 않는다');
  const sums = [...sv.list.map((x) => vsum(x.s)), vsum(sv.rest)].reduce(add); for (let i = 0; i < 9; i += 1) assert.equal(sums[i], t.total.v[i], `칸 ${i} — 더하면 전체`); assert.equal(sv.rest.v[0], 1);
  for (const x of sv.list) assert.deepEqual(x.corps.map((c) => vsum(c.s).slice(0, 9)).reduce(add), vsum(x.s).slice(0, 9)); assert.equal(Object.values(sv.restBy).reduce((a, s) => a + s.v[0], 0), 1); assert.equal(sv.restBy[G1].v[0], 1);
  await did({ op: 'folder.hide', vc: 'vc-a', k: 'f:g3', hidden: true }); const t2 = await get(''); assert.equal(t2.svcs.list.find((x) => x.id === 'b.business').s.v[0], 1); assert.deepEqual(t2.svcs.list.find((x) => x.id === 'b.business').corps[0].at, [['vc-b', 'f:g3']]);
  assert.equal(t2.svcs.list.reduce((a, x) => a + x.s.v[0], 0) + t2.svcs.rest.v[0], t2.total.v[0]); assert.equal(svcId('  Ａ '), 'ａ');
});
test('서비스 — 읽지 못한 vCenter 의 값은 들어가지 않고 bad · part 로 말한다 · 옮겨 온 장비는 원래 vCenter 로 가른다', async () => {
  reset(); const k5 = (await get('/search', { kind: 'vm', vc: 'vc-a', k: 'f:g3', q: 'srv-5' })).rows[0].key; await did({ op: 'vms.place', vc: 'vc-a', to: 'f:g3', keys: [k5] });
  const s = snapOf(); store.snapshot = { ...s, vcenters: s.vcenters.map((v) => (v.id === 'vc-b' ? { ...v, status: 'unreachable', staleSince: 1_700_000_000_000 } : v)) }; R._resetSvcTreeForTest();
  let t = await get(''); const pf = t.svcs.list.find((x) => x.id === 'a.platform'); assert.equal(pf.corps[0].part, true); assert.equal(pf.corps[0].bad, undefined); assert.equal(pf.s.v[0], 3); assert.equal(t.svcs.list.find((x) => x.id === 'b.business').s.v[0], 2, '못 읽는 vc-b 에서 온 srv-5 는 세지 않는다');
  assert.equal(t.svcs.list.reduce((a, x) => a + x.s.v[0], 0) + t.svcs.rest.v[0], t.total.v[0]); assert.equal(t.vcs.find((v) => v.vc === 'vc-b').last, 1_700_000_000_000, '마지막으로 읽은 때'); assert.equal('last' in t.vcs.find((v) => v.vc === 'vc-a'), false);
  const d = await get('/devices', { svc: 'B.Business' }); assert.deepEqual([d.svc, d.path, d.total, d.rows.map((x) => [x.n, x.cn, x.vn])], ['b.business', ['B.Business'], 2, [['vc-a-srv-3', '첫째 법인', 'name-vc-a'], ['vc-c-srv-7', '둘째 법인', 'name-vc-c']]]);
  store.snapshot = { ...s, generatedAt: s.generatedAt + 1, vcenters: s.vcenters.map((v) => (v.id === 'vc-c' ? { ...v, status: 'unreachable' } : v)) }; R._resetSvcTreeForTest(); t = await get(''); const c2 = t.svcs.list[0].corps.find((c) => c.id === G2); assert.deepEqual([c2.bad, c2.s.v[0]], [true, 0], '못 읽은 vCenter 만 있는 법인의 몫은 0 이고 bad 로 말한다'); assert.equal(t.svcs.list.reduce((a, x) => a + x.s.v[0], 0) + t.svcs.rest.v[0], t.total.v[0]);
});
test('서비스의 장비 — 법인 하나의 몫 · 없는 서비스 · 볼 수 없는 법인은 404 · 범위 계정은 보이는 것만', async () => {
  reset(); const all = await get('/devices', { svc: 'a.platform' }); assert.deepEqual(all.rows.map((x) => x.n), ['vc-a-srv-1', 'vc-a-srv-2', 'vc-b-srv-5', 'vc-c-srv-6']);
  const one = await get('/devices', { svc: 'a.platform', corp: G2 }); assert.deepEqual([one.corp, one.path, one.rows.map((x) => x.n)], [G2, ['A.Platform', '둘째 법인'], ['vc-c-srv-6']]);
  for (const q of [{ svc: 'nope' }, { svc: '__proto__' }, { svc: 'a.platform', corp: 'nope' }]) for (const p of ['/devices', '/links']) assert.equal(await code(p, q), 404, `${p} ${JSON.stringify(q)}`);
  const t = await get('', {}, AD_A); assert.deepEqual(t.svcs.list.map((x) => [x.id, x.s.v[0], x.corps.length]), [['a.platform', 2, 1], ['b.business', 1, 1]]); assert.equal(JSON.stringify(t).includes('vc-c'), false); assert.equal(await code('/devices', { svc: 'a.platform', corp: G2 }, AD_A), 404);
  assert.deepEqual((await get('/devices', { svc: 'a.platform' }, AD_A)).rows.map((x) => x.n), ['vc-a-srv-1', 'vc-a-srv-2']);
});
test('장비 줄 — 물리 서버의 전원은 읽은 것만 싣는다(모르면 칸이 없다) · VM 줄에는 없다', () => {
  const row = (d) => deviceRow({ vc: 'vc-a', name: 'x', on: true, ...d }, { key: 'k', name: 'x', folder: '', extra: new Set() });
  assert.deepEqual([true, false, null, undefined].map((powered) => { const r = row({ kind: 'bm', powered }); return ['pw' in r, r.pw]; }), [[true, true], [true, false], [false, undefined], [false, undefined]]); assert.equal('pw' in row({ kind: 'vm', powered: true }), false);
});
test('찾기 — 장비 앞 50대를 이름 순으로 함께 준다 · 폴더 수와 같은 판정 · 빈 말은 빈 목록', async () => {
  reset({ vms: [...Array.from({ length: 60 }, (_, i) => vm('vc-a', 100 + i, 'g2')), vm('vc-a', 9, 'g3')] }); const r = await get('/find', { q: 'srv-1' }); assert.equal(r.n, 60); assert.equal(r.devs.length, 50); assert.equal(r.limit, 50); assert.deepEqual(r.devs[0], { key: r.devs[0].key, t: 'vm', n: 'vc-a-srv-100', vc: 'vc-a', k: 'f:g2' }); assert.deepEqual((await get('/find', { q: '' })).devs, []);
});

// ───────── ③ 캐시 열쇠 ─────────
test('ETag — 범위 계정은 안 보이는 법인의 이름 · 순서가 바뀐 것을 알 수 없다 · 전체 범위 계정에게는 바뀐다', async () => {
  reset(); const tag = async (user) => { const r = await call(`GET ${B}`, { user, query: {}, n: 'same' }); assert.equal(r.statusCode, 200); const e = r.headers.ETag || r.headers.etag; assert.ok(e, 'ETag 가 있어야 이 시험에 뜻이 있다'); return e; };
  const [a0, full0] = [await tag(AD_A), await tag(ADMIN)]; assert.equal(await tag(AD_A), a0, '아무것도 바뀌지 않으면 같다');
  dc.updateDatacenter(G2, { name: '둘째 법인(새 이름)' });
  try { assert.equal(await tag(AD_A), a0, '안 보이는 법인의 이름'); assert.notEqual(await tag(ADMIN), full0); dc.updateDatacenter(G1, { name: '첫째 법인(새 이름)' }); assert.notEqual(await tag(AD_A), a0, '보이는 법인의 이름은 바뀐다'); } finally { dc.updateDatacenter(G1, { name: '첫째 법인' }); dc.updateDatacenter(G2, { name: '둘째 법인' }); }
});

// ───────── ④ 직접 넣기 ─────────
test('직접 넣기 — 찾아서 여러 폴더에 넣고 빼고 되돌린다 · 위 폴더 · 법인 · 서비스에도 보인다 · 판 번호', async () => {
  reset(); let r = await find('st', 'stor-kr'); assert.deepEqual(r.rows.map((x) => [x.key, x.n, x.putN, x.put]), [[ST.a, 'stor-kr-01', 0, []], [ST.a2, 'stor-kr-02', 0, []]]); assert.deepEqual([r.corp.name, r.show.addr, r.rows[0].addr], ['첫째 법인', true, '192.0.2.21']); assert.deepEqual((await find('st', '')).rows, []);
  const one = await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a, ST.a2] }); assert.deepEqual([one.result.moved, one.changed], [2, 2]); assert.match(one.result.to, /10\.Backup/);
  await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g3', g: 'st', keys: [ST.a] }); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'net', keys: [SW.a] });
  assert.equal((await op({ op: 'gear.place', vc: 'vc-a', to: 'f:g3', g: 'st', keys: [ST.a] })).body.result.moved, 0, '이미 그 폴더에 있다');
  let o = await own(); assert.deepEqual([o.stor.map((x) => x.n), o.net.map((x) => [x.n, x.kind])], [['stor-kr-01', 'stor-kr-02'], [['san-kr-01', 'SAN 스위치']]]); r = await find('st', 'stor-kr-01'); assert.deepEqual([r.rows[0].putN, r.rows[0].here], [2, true]);
  const v = await setVc(); assert.deepEqual(v.rows.map((x) => [x.k, x.gs, x.gn]), [['f:g1', undefined, undefined], ['f:g2', 2, 1], ['f:g3', 1, undefined]], '설정의 수 = 그 폴더에 바로 넣은 것'); assert.deepEqual(v.changes.slice(0, 4).map((c) => c.t), ['st', 'st', 'st', 'net']);
  for (const q of [{ vc: 'vc-a', k: 'f:g1' }, { corp: G1 }, { svc: 'a.platform' }, { svc: 'a.platform', corp: G1 }]) { const l = await get('/links', q); const want = q.corp && !q.svc ? ['stor-kr-01', 'stor-kr-02'] : ['stor-kr-01', 'stor-kr-02']; assert.deepEqual([l.st.rows.map((x) => [x.n, x.how]), l.net.rows.map((x) => x.n)], [want.map((n) => [n, 'hand']), ['san-kr-01']], JSON.stringify(q)); }
  assert.deepEqual((await get('/links', { svc: 'a.platform', corp: G2 })).st.rows, []);
  const cut = await did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [ST.a] }); assert.deepEqual([cut.result.moved, cut.result.name, cut.result.hand], [1, 'stor-kr-01', undefined]); assert.deepEqual((await own()).stor.map((x) => x.n), ['stor-kr-02']); assert.deepEqual((await own('f:g3')).stor.map((x) => x.n), ['stor-kr-01'], '다른 폴더의 것은 그대로');
  assert.equal((await did({ op: 'undo', token: cut.undo })).changed, 1); assert.equal((await own()).stor.length, 2); assert.equal((await op({ op: 'gear.remove', vc: 'vc-a', k: 'f:g1', keys: [ST.a] })).statusCode, 404, '그 폴더에 바로 넣은 것만 뺀다');
});
test('직접 넣기 — 같은 법인만 · 다른 법인 · 법인 없는 장비 · 없는 장비 · 쪽이 다른 것은 같은 404', async () => {
  reset(); assert.deepEqual((await find('st', 'stor')).rows.map((x) => x.n), ['stor-kr-01', 'stor-kr-02']); assert.deepEqual((await get('/search', { kind: 'st', vc: 'vc-c', k: 'f:g1', q: 'stor' })).rows.map((x) => x.n), ['stor-us-01']); assert.deepEqual((await find('st', 'us-01')).missed, ['us-01'], '다른 법인에 있다고 알리지 않는다');
  const why = new Set(); for (const [g, k] of [['st', ST.c], ['st', ST.n], ['st', 's:none'], ['st', SW.a], ['net', ST.a], ['net', SW.c], ['st', 'h:0123456789abcdef']]) { const r = await op({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g, keys: [k] }); assert.equal(r.statusCode, 404, k); why.add(r.body.reason); } assert.equal(why.size, 1);
  for (const [b, c] of [[{ to: '' }, 400], [{ to: 'f:zz' }, 404], [{ g: 'x' }, 400], [{ keys: [] }, 400], [{ keys: Array.from({ length: 501 }, (_, i) => `s:${i}`) }, 400]]) assert.equal((await op({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a], ...b })).statusCode, c, JSON.stringify(b).slice(0, 60));
  assert.equal((await op({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a], rev: 'old-1' })).statusCode, 409, '화면이 본 것과 다르면 쓰지 않는다');
});
test('손으로 적기 — 이름 · 종류 필수 · 겹침 409 · 다른 폴더에도 넣기 · 고치면 모두 바뀐다 · 마지막에서 빼면 없어지고 되돌리면 돌아온다', async () => {
  reset(); const put = (hand, x = {}) => op({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'net', keys: [], hand, ...x });
  for (const [h, re] of [[{ name: '', kind: '방화벽' }, /이름을 적어/], [{ name: 'fw-kr-01', kind: '없는 종류' }, /종류를 골라/], [{ name: 'a'.repeat(81), kind: '방화벽' }, /이름은 80자까지/], [{ name: 'fw', kind: '방화벽', memo: 'm'.repeat(201) }, /메모는 200자까지/], [{ name: 'fw', kind: '방화벽', model: 'm'.repeat(81) }, /모델은 80자까지/]]) { const r = await put(h); assert.equal(r.statusCode, 400); assert.match(r.body.reason, re); }
  const r = await put({ name: '  fw-kr-01 ', kind: '방화벽', model: 'FW-100', memo: '2층 랙' }); assert.equal(r.statusCode, 200, r.body.reason); assert.deepEqual([r.body.result.moved, r.body.result.hand, r.body.changed], [1, true, 1], '줄과 적은 내용은 한 건이다');
  const x = (await own()).net[0]; assert.deepEqual({ ...x, key: 0 }, { key: 0, n: 'fw-kr-01', model: 'FW-100', kind: '방화벽', memo: '2층 랙', hand: true });
  const dup = await put({ name: 'FW-KR-01', kind: '라우터' }, { to: 'f:g3' }); assert.deepEqual([dup.statusCode, dup.body.error], [409, 'hand-dup']); assert.equal((await put({ name: 'san-KR-01', kind: '그 밖' })).statusCode, 409, '등록된 장비의 이름'); assert.equal((await put({ name: 'stor-kr-01', kind: '그 밖' })).statusCode, 200, '스토리지의 이름은 네트워크와 견주지 않는다');
  assert.equal((await op({ op: 'gear.place', vc: 'vc-c', to: 'f:g1', g: 'net', keys: [], hand: { name: 'fw-kr-01', kind: '방화벽' } })).statusCode, 200, '다른 법인의 같은 이름은 막지 않는다 — 있다는 것도 알리지 않는다');
  const f = await find('net', '방화벽'); assert.deepEqual(f.rows.map((y) => [y.n, y.hand, y.memo, y.putN]), [['fw-kr-01', true, '2층 랙', 1]]); await did({ op: 'gear.place', vc: 'vc-b', to: 'f:g1', g: 'net', keys: [f.rows[0].key] });
  const e = await did({ op: 'gear.edit', vc: 'vc-a', key: x.key, hand: { name: 'fw-kr-02', kind: '방화벽', memo: '' } }); assert.deepEqual(e.result, { name: 'fw-kr-02', folders: 2 }); assert.deepEqual((await own('f:g1', 'vc-b')).net.map((y) => [y.n, y.memo, y.model]), [['fw-kr-02', undefined, '']]); assert.equal((await op({ op: 'gear.edit', vc: 'vc-a', key: x.key, hand: { name: 'san-kr-01', kind: '방화벽' } })).statusCode, 409);
  const c1 = await did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [x.key] }); assert.equal(c1.result.hand, undefined, '다른 폴더에 남아 있다'); const c2 = await did({ op: 'gear.remove', vc: 'vc-b', k: 'f:g1', keys: [x.key] }); assert.deepEqual([c2.result.hand, c2.result.name], [true, 'fw-kr-02']); assert.equal(St.peekStore().hands[x.key], undefined, '적은 내용도 없어진다');
  assert.equal((await op({ op: 'gear.edit', vc: 'vc-a', key: x.key, hand: { name: 'z', kind: '방화벽' } })).statusCode, 404); await did({ op: 'undo', token: c2.undo }); assert.deepEqual((await own('f:g1', 'vc-b')).net.map((y) => [y.n, y.kind, y.hand]), [['fw-kr-02', '방화벽', true]], '되돌리면 내용까지 돌아온다');
  St._resetForTest(); R._resetSvcTreeForTest(); assert.deepEqual((await own('f:g1', 'vc-b')).net.map((y) => y.n), ['fw-kr-02'], '파일에서 다시 읽어도 같다');
});
test('직접 넣은 것 — 폴더를 없애면 위로 · 이 vCenter 의 것을 모두 지우면 함께 · 되돌리기 · 등록에서 지운 장비는 없어짐으로 남는다', async () => {
  reset(); const f = (await did({ op: 'folder.add', vc: 'vc-a', parent: 'f:g1', name: '새 폴더' })).result.k; await did({ op: 'gear.place', vc: 'vc-a', to: f, g: 'st', keys: [ST.a], hand: { name: 'nas-old', kind: '파일' } });
  const rm = await did({ op: 'folder.remove', vc: 'vc-a', k: f }); assert.deepEqual((await own('f:g1')).stor.map((x) => x.n), ['nas-old', 'stor-kr-01']); await did({ op: 'undo', token: rm.undo }); assert.deepEqual((await own(f)).stor.length, 2); assert.equal((await own('f:g1')).stor.length, 0);
  const id = stReg.saveDevice({ type: 'powermax', name: 'stor-temp', host: '192.0.2.29', username: 'u', password: 'p', datacenterId: G1 }).id; await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [`s:${id}`] }); stReg.deleteDevice(id); L._resetForTest();
  assert.deepEqual((await own()).stor.map((x) => [x.n, x.gone]), [['stor-temp', 'sure']]); const l = await get('/links', { vc: 'vc-a', k: 'f:g2' }); assert.deepEqual(l.st.rows.map((x) => [x.n, x.gone]), [['stor-temp', 'sure']]); assert.equal((await find('st', 'stor-temp')).rows.length, 0, '없어진 장비는 새로 넣을 수 없다');
  assert.equal((await did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [`s:${id}`] })).result.name, 'stor-temp', '뺄 수는 있다');
  const all = await did({ op: 'vc.reset', vc: 'vc-a' }); assert.deepEqual((await setVc()).changes, []); assert.deepEqual(St.peekStore().hands, {}); await did({ op: 'undo', token: all.undo }); assert.deepEqual((await own(f)).stor.map((x) => x.n), ['nas-old', 'stor-kr-01']);
});
test('적은 내용을 잃은 손으로 적은 장비 — 말없이 빠지지 않는다(제 쪽에 없어짐으로 · 줄 수 = 수)', async () => {
  reset(); for (const [g, name, kind] of [['st', 'nas-old', '파일'], ['net', 'l4-old', 'L4 스위치']]) await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g1', g, keys: [], hand: { name, kind } });
  const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); assert.equal(Object.keys(j.hands).length, 2); j.hands = {}; St._resetForTest(); fs.writeFileSync(FILE, JSON.stringify(j)); use();
  const l = await get('/links', { vc: 'vc-a', k: 'f:g1' }); assert.deepEqual([l.st.rows, l.net.rows].map((r) => r.map((x) => x.gone)), [['sure'], ['sure']]); assert.deepEqual([l.st.n, l.net.n], [1, 1]);
  const o = await own('f:g1'); assert.deepEqual([o.stor.map((x) => x.gone), o.net.map((x) => x.gone)], [['sure'], ['sure']]);
});
test('되돌리기 — 그 사이 장비의 법인이 바뀌었어도 막지 않는다: 그 자리로 돌아가고, 넣은 뒤 법인이 바뀐 것과 똑같이 off 로 말한다', async () => {
  reset(); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a2] }); await did({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'C' }); const move = (corp) => saveSt(ST.a2, 'stor-kr-02', corp);
  const cut = await did({ op: 'vc.reset', vc: 'vc-a' }); move(G2);
  try { const u = await did({ op: 'undo', token: cut.undo }); assert.deepEqual([u.changed, u.result], [2, null], '그 장비 하나 때문에 함께 지운 폴더 이름까지 못 되찾지 않는다'); assert.deepEqual((await own()).stor.map((x) => [x.n, x.off]), [['stor-kr-02', 'corp']]); } finally { move(G1); }
  assert.deepEqual((await own()).stor.map((x) => [x.n, x.off]), [['stor-kr-02', undefined]]);
});

// ───────── ⑤ 범위 · 가림 ─────────
test('범위 계정 — 다른 법인의 장비가 된 것은 줄 · 수 · 바꾼 곳 · 찾기에 없다 · 손으로 적은 것은 넣은 vCenter 로 본다', async () => {
  reset(); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a, ST.a2], hand: { name: 'nas-old', kind: '파일' } }); const id = ST.a2.slice(2); const move = (corp) => { stReg.saveDevice({ id, type: 'powermax', name: 'stor-kr-02', host: '192.0.2.22', username: 'u', password: 'p', datacenterId: corp }); L._resetForTest(); }; move(G2);
  try {
    for (const [p, q] of [['/own', { vc: 'vc-a', k: 'f:g2' }], ['/settings', {}], ['/links', { vc: 'vc-a', k: 'f:g1' }], ['/search', { kind: 'st', vc: 'vc-a', k: 'f:g2', q: 'stor' }]]) { const b = await get(p, q, AD_A); assert.equal(JSON.stringify(b).includes('stor-kr-02'), false, p); assert.equal(JSON.stringify(b).includes(id), false, p); }
    assert.deepEqual((await own('f:g2', 'vc-a', AD_A)).stor.map((x) => x.n), ['nas-old', 'stor-kr-01']); const v = await setVc('vc-a', AD_A); assert.equal(v.rows.find((x) => x.k === 'f:g2').gs, 2); assert.equal(v.changes.length, 2); assert.equal((await setVc()).rows.find((x) => x.k === 'f:g2').gs, 3, '전체 범위 계정은 셋 다 본다');
    assert.equal((await op({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [ST.a2] }, AD_A)).statusCode, 404, '없는 장비와 같은 답'); const w = await did({ op: 'vc.reset', vc: 'vc-a' }, AD_A); assert.equal(w.changed, 2, '지운 수에도 싣지 않는다'); assert.deepEqual((await own()).stor.map((x) => x.n), ['stor-kr-02'], '볼 수 없는 것은 지우지 않는다');
    const nf = (await did({ op: 'folder.add', vc: 'vc-a', parent: 'f:g1', name: '새 폴더' })).result.k; move(G1); await did({ op: 'gear.place', vc: 'vc-a', to: nf, g: 'st', keys: [ST.a, ST.a2] }); move(G2);
    const gone = await did({ op: 'folder.remove', vc: 'vc-a', k: nf }, AD_A); assert.equal(gone.changed, 3, '없앤 폴더 한 줄 · 위로 옮긴 장비 두 줄(뺀 자리 · 넣은 자리) — 볼 수 없는 장비가 함께 옮겨진 것은 세지 않는다'); assert.equal(JSON.stringify(gone).includes('stor-kr-02'), false);
  } finally { move(G1); }
  assert.equal(await code('/own', { vc: 'vc-a', k: 'f:g2' }, AD_C), 404); assert.equal((await op({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a] }, AD_C)).statusCode, 404);
});
test('손으로 적은 것 고치기 — 넣은 곳 하나라도 바꿀 수 없는 vCenter 면 403(어디인지는 말하지 않는다) · 빼기는 볼 수 있는 것만 말한다', async () => {
  reset(); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [], hand: { name: 'nas-old', kind: '파일' } }); const key = (await own()).stor[0].key; await did({ op: 'gear.place', vc: 'vc-b', to: 'f:g1', g: 'st', keys: [key] });
  for (const u of [AD_A, AD_AB_W_A]) { const r = await op({ op: 'gear.edit', vc: 'vc-a', key, hand: { name: 'nas-new', kind: '파일' } }, u); assert.equal(r.statusCode, 403); assert.equal(/vc-b/.test(JSON.stringify(r.body)), false); }
  assert.equal(St.peekStore().hands[key].name, 'nas-old'); assert.equal((await op({ op: 'gear.place', vc: 'vc-b', to: 'f:g1', g: 'st', keys: [ST.a] }, AD_AB_W_A)).statusCode, 403);
  assert.equal((await did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [key] }, AD_A)).result.hand, true, '이 계정이 볼 수 있는 자리는 더 없다 — 다른 곳에 남았다고 알리지 않는다'); assert.equal(St.peekStore().hands[key].name, 'nas-old', '실제로는 남아 있다');
});
test('가림 — 관리 주소는 전체 범위 관리자에게만 · 볼 수 없는 값으로는 찾을 수도 없다 · 이름이 주소인 장비', async () => {
  reset(); assert.deepEqual((await find('st', '192.0.2.21')).rows.map((x) => x.n), ['stor-kr-01']); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.ip] });
  for (const u of [AD_A, OPER]) { const r = await find('st', '192.0.2.21', { user: u }); assert.deepEqual([r.rows, r.missed, r.show.addr], [[], ['192.0.2.21'], false], u.username); assert.equal(JSON.stringify(await find('st', 'stor-kr', { user: u })).includes('192.0.2.'), false); }
  assert.equal('addr' in (await find('st', 'stor-kr-01', { user: OPER })).rows[0], false, '빈 값으로도 싣지 않는다');
  for (const [p, q] of [['/own', { vc: 'vc-a', k: 'f:g2' }], ['/links', { vc: 'vc-a', k: 'f:g2' }], ['/search', { kind: 'st', vc: 'vc-a', k: 'f:g2', q: 'powermax' }], ['/settings', {}]]) assert.equal(JSON.stringify(await get(p, q, OPER)).includes('192.0.2.'), false, `${p} — 비관리자에게 주소로 된 이름을 주지 않는다`);
  const id = (await own('f:g2', 'vc-a', OPER)).stor[0].key; assert.equal((await did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [id] }, OPER)).result.moved, 1, '가려서 준 열쇠로 되받는다'); assert.equal((await op({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a] }, { username: 'v', role: 'viewer', scope: sc() })).statusCode, 403);
});
test('법인 목록을 못 읽는 동안 — 넣기는 503 · 이미 넣은 것은 그대로 보이고 뺄 수 있다', async () => {
  reset(); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a] }); const DCF = path.join(tmp, 'datacenters.json'); const good = fs.readFileSync(DCF);
  try {
    fs.writeFileSync(DCF, '{ 깨진'); use(); assert.ok(dc.datacentersLoadError()); const r = await op({ op: 'gear.place', vc: 'vc-a', to: 'f:g3', g: 'st', keys: [ST.a] }); assert.deepEqual([r.statusCode, r.body.error], [503, 'registryUnreadable']); const f = await find('st', 'stor'); assert.deepEqual(f.rows, []); assert.ok(f.issue.reason, '맞는 것이 없는 것이 아니라 확인할 수 없는 것이다');
    assert.deepEqual((await own()).stor.map((x) => [x.n, x.off]), [['stor-kr-01', undefined]]); const t = await get(''); assert.equal(t.svcs.by, 'vc'); assert.equal(t.svcs.list.reduce((a, x) => a + x.s.v[0], 0) + t.svcs.rest.v[0], t.total.v[0]); assert.equal((await op({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [ST.a] })).statusCode, 200);
  } finally { fs.writeFileSync(DCF, good); for (const f of fs.readdirSync(tmp)) if (f.startsWith('datacenters.json.corrupt')) fs.rmSync(path.join(tmp, f), { force: true }); use(); assert.equal(dc.datacentersLoadError(), null); }
});

// ───────── ⑥ 이음 수 ─────────
test('이음 수 — 서비스마다 · 한 서비스의 법인마다 준 수가 links 의 줄 수와 같다 · 범위 계정은 보이는 줄만', async () => {
  reset(); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a] }); await did({ op: 'gear.place', vc: 'vc-b', to: 'f:g1', g: 'st', keys: [ST.a, ST.a2] }); await did({ op: 'gear.place', vc: 'vc-c', to: 'f:g1', g: 'net', keys: [SW.c] });
  const c = await get('/links/counts', { by: 'svc' }); assert.deepEqual([c.st, c.net], [{ 'a.platform': 2, 'b.business': 0 }, { 'a.platform': 1, 'b.business': 0 }], '같은 장비는 한 번만');
  for (const [id, n] of Object.entries(c.st)) { const l = await get('/links', { svc: id }); assert.deepEqual([l.st.n, l.net.n, l.st.rows.length], [n, c.net[id], n]); }
  const k = await get('/links/counts', { by: 'corp', svc: 'a.platform' }); assert.deepEqual([k.st, k.net], [{ [G1]: 2, [G2]: 0 }, { [G1]: 0, [G2]: 1 }]); assert.deepEqual((await get('/links/counts', { by: 'svc', corp: G1 })).st, { 'a.platform': 2, 'b.business': 0 });
  const g2 = await get('/links/counts', { by: 'svc', corp: G2 }); assert.deepEqual([g2.st, g2.net], [{ 'a.platform': 0, 'b.business': 0 }, { 'a.platform': 1, 'b.business': 0 }], '그 법인의 자리만 센다');
  assert.equal(await code('/links/counts', { by: 'corp', svc: 'nope' }), 404); assert.equal(await code('/links/counts', { by: 'svc', corp: 'nope' }), 404); const a = await get('/links/counts', { by: 'corp', svc: 'a.platform' }, AD_A); assert.deepEqual(a.st, { [G1]: 1 }, 'vc-b 의 것은 이 계정에 없다'); assert.equal(JSON.stringify(a).includes(G2), false);
});

// ───────── ⑦ 5축 점검에서 나온 것(2026-12-23) ─────────
const uid = (g, list) => use({ vcenters: ['vc-a', 'vc-b', 'vc-c'].map((id) => ({ id, name: `name-${id}`, status: 'connected', instanceUuid: id === 'vc-a' ? g : undefined, vmFolders: id === 'vc-a' && list ? { roots: [{ ref: 'r', dc: 'DC1' }], list } : folders(id === 'vc-c' ? { g1: ' a.platform ' } : {}) })) });
const saveSt = (id, name, corp, o = {}) => { const r = stReg.saveDevice({ ...(id ? { id: id.slice(2) } : {}), type: 'powermax', name, host: '192.0.2.22', username: 'u', password: 'p', datacenterId: corp, ...o }); L._resetForTest(); return `s:${r.id}`; };
test('vCenter 를 새로 깔아 폴더 번호가 밀리거나 서로 바뀌어도 넣어 둔 장비의 자리가 하나도 사라지지 않는다', async () => {
  const at = async () => { const v = await setVc(); return Object.fromEntries(v.rows.filter((x) => x.gs).map((x) => [x.k, x.gs])); };
  for (const [name, next] of [
    ['밀림', [{ ref: 'g2', parent: 'r', name: 'A.Platform' }, { ref: 'g3', parent: 'g2', name: '10.Backup' }, { ref: 'g4', parent: 'r', name: 'B.Business' }]],
    ['서로 바뀜', [{ ref: 'g3', parent: 'r', name: 'A.Platform' }, { ref: 'g2', parent: 'g3', name: '10.Backup' }, { ref: 'g1', parent: 'r', name: 'B.Business' }]]]) {
    reset(); uid('guid-0001'); for (const to of ['f:g1', 'f:g2', 'f:g3']) await did({ op: 'gear.place', vc: 'vc-a', to, g: 'st', keys: [ST.a] });
    assert.deepEqual(await at(), { 'f:g1': 1, 'f:g2': 1, 'f:g3': 1 }); uid('guid-0002', next); assert.deepEqual(await at(), Object.fromEntries(next.map((f) => [`f:${f.ref}`, 1])), name);
    const v = St.peekStore().vcs['vc-a']; assert.equal(Object.keys(v.gears).length, 3, name); for (const [k, p] of Object.entries(v.gears)) assert.equal(k, St.gearSlot(p.key, p.folder), '열쇠와 내용이 맞는다');
  }
});
test('되돌리기 — 볼 수 없는 장비가 함께 옮겨졌어도 폴더 없애기를 무를 수 있다(그 vCenter 를 떠나지 않았다)', async () => {
  reset(); const nf = (await did({ op: 'folder.add', vc: 'vc-a', parent: 'f:g1', name: '새 폴더' })).result.k; await did({ op: 'gear.place', vc: 'vc-a', to: nf, g: 'st', keys: [ST.a, ST.a2] }); saveSt(ST.a2, 'stor-kr-02', G2);
  try {
    const gone = await did({ op: 'folder.remove', vc: 'vc-a', k: nf }, AD_A); const u = await op({ op: 'undo', token: gone.undo }, AD_A); assert.equal(u.statusCode, 200, u.body.reason); assert.equal(JSON.stringify(u.body).includes('stor-kr-02'), false);
    assert.deepEqual((await own(nf)).stor.map((x) => x.n), ['stor-kr-01', 'stor-kr-02'], '둘 다 제자리로');
    // 그 뒤로 바뀌었으면 장비를 따지기 전에 그것부터 답한다
    const again = await did({ op: 'folder.remove', vc: 'vc-a', k: nf }, AD_A); await did({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'C' }); const late = await op({ op: 'undo', token: again.undo }, AD_A); assert.deepEqual([late.statusCode, late.body.error], [409, 'undo-changed']); assert.doesNotMatch(late.body.reason, /법인/);
  } finally { saveSt(ST.a2, 'stor-kr-02', G1); }
});
test('되돌리기 — 볼 수 없는 vCenter 에서 온 VM 이 딸려 움직였어도 무를 수 있다 · 그 사이 볼 수 없게 된 장비도 말없이 제자리로 돌아간다 · 그 뒤로 바뀌었으면 까닭을 가르지 않고 409', async () => {
  reset(); const nf = (await did({ op: 'folder.add', vc: 'vc-a', parent: 'f:g1', name: '새 폴더' })).result.k; const k5 = (await get('/search', { kind: 'vm', vc: 'vc-a', k: nf, q: 'srv-5' })).rows[0].key; await did({ op: 'vms.place', vc: 'vc-a', to: nf, keys: [k5] });
  const gone = await did({ op: 'folder.remove', vc: 'vc-a', k: nf }, AD_A); assert.equal(St.peekStore().vms[k5].folder, 'f:g1', '한 단계 위로'); const u = await op({ op: 'undo', token: gone.undo }, AD_A); assert.equal(u.statusCode, 200, u.body.reason); assert.equal(St.peekStore().vms[k5].folder, nf);
  await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a2] }); const off = async () => did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [ST.a2] }, AD_A); const x = await off(); saveSt(ST.a2, 'stor-kr-02', G2);
  try {
    const u2 = await op({ op: 'undo', token: x.undo }, AD_A); assert.deepEqual([u2.statusCode, u2.body.changed, u2.body.result, JSON.stringify(u2.body).includes('stor-kr-02')], [200, 0, null, false], '볼 수 없게 된 장비가 있다는 말을 하지 않는다'); assert.equal(Object.keys(St.peekStore().vcs['vc-a'].gears).length, 1); assert.deepEqual((await own('f:g2', 'vc-a', AD_A)).stor, []);
    saveSt(ST.a2, 'stor-kr-02', G1); const x2 = await off(); saveSt(ST.a2, 'stor-kr-02', G2);
    await did({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'C' }); const late = await op({ op: 'undo', token: x2.undo }, AD_A); assert.deepEqual([late.statusCode, late.body.error, JSON.stringify(late.body).includes('stor-kr-02')], [409, 'undo-changed', false]);
  } finally { saveSt(ST.a2, 'stor-kr-02', G1); }
});
test('폴더를 못 받는 동안 — 장비 빼기도 거절한다(모든 폴더의 자리가 함께 지워지지 않게) · 넣은 장비만 있어도 자리를 모르는 것이다', async () => {
  reset(); for (const to of ['f:g2', 'f:g3']) await did({ op: 'gear.place', vc: 'vc-a', to, g: 'st', keys: [ST.a] }); const bare = () => use({ vcenters: ['vc-a', 'vc-b', 'vc-c'].map((id) => ({ id, name: `name-${id}`, status: 'connected', ...(id === 'vc-a' ? {} : { vmFolders: folders() }) })), vms: [vm('vc-a', 1, undefined, { vcDcPath: undefined }), vm('vc-b', 5, 'g1')] });
  bare(); const state = async (user) => (await get('', {}, user)).vcs.find((v) => v.vc === 'vc-a').state; assert.equal(await state(ADMIN), 'nofold'); assert.equal(await state(AD_A), 'ok', '등록된 장비는 이 계정이 볼 수 없는 것일 수 있다 — 있다는 것을 알리지 않는다');
  const r = await op({ op: 'gear.remove', vc: 'vc-a', k: '', keys: [ST.a] }); assert.deepEqual([r.statusCode, r.body.error], [409, 'nofold']); assert.equal(Object.keys(St.peekStore().vcs['vc-a'].gears).length, 2);
  use(); assert.deepEqual([(await own('f:g2')).stor.length, (await own('f:g3')).stor.length], [1, 1]); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [], hand: { name: 'nas-old', kind: '파일' } }); bare(); assert.equal(await state(AD_A), 'nofold', '손으로 적은 것은 언제나 그 vCenter 의 것이다');
});
test('되돌리면 같은 이름의 장비가 둘이 될 때 — 막지 않고 되돌린 뒤 알린다 · 볼 수 없는 것과 겹치는 것은 말하지 않는다 · 이름이 돌아온 것만 본다', async () => {
  const hand = (name, to = 'f:g2', x = {}, u = ADMIN) => did({ op: 'gear.place', vc: 'vc-a', to, g: 'st', keys: [], hand: { name, kind: '파일' }, ...x }, u); const keyOf = async (n, k = 'f:g2') => (await own(k)).stor.find((y) => y.n === n).key; const B1 = { vc: 'vc-b', to: 'f:g1' }; const TWIN = /같은 이름의 장비가 또 있습니다/;
  const cutOf = async (n, u = ADMIN) => did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [await keyOf(n)] }, u); const back = async (c, u = ADMIN) => did({ op: 'undo', token: c.undo }, u);
  reset(); await hand('nas-old'); const cut = await cutOf('nas-old'); await hand('NAS-old', 'f:g1', B1); let u = await back(cut); assert.match(u.result.warn, /^‘nas-old’ — 같은 이름의 장비가 또 있습니다\. 하나를 빼거나 이름을 바꿔 주세요\.$/, '다른 vCenter 라도 같은 법인이다'); assert.deepEqual((await own()).stor.map((x) => x.n), ['nas-old']);
  reset(); await hand('nas-old'); const mine = await cutOf('nas-old', AD_A); await hand('nas-old', 'f:g1', B1); u = await back(mine, AD_A); assert.equal(u.result, null, '볼 수 없는 vCenter 의 것과 겹친다고 알리지 않는다');
  // 이름을 바꾼 것을 되돌릴 때도 같다 · 종류만 고친 것을 되돌리는 데에는 이름이 상관없다
  reset(); await hand('nas-one'); const e = await did({ op: 'gear.edit', vc: 'vc-a', key: await keyOf('nas-one'), hand: { name: 'nas-two', kind: '파일' } }); await hand('nas-one', 'f:g1', B1); u = await back(e); assert.match(u.result.warn, TWIN); assert.deepEqual((await own()).stor.map((x) => x.n), ['nas-one']);
  const e2 = await did({ op: 'gear.edit', vc: 'vc-a', key: await keyOf('nas-one'), hand: { name: 'nas-one', kind: '블록' } }); assert.equal((await back(e2)).result, null);
  // 나중에 등록된 장비와 겹치는 것 · 다른 묶음(네트워크)이나 다른 법인의 같은 이름은 겹침이 아니다
  reset(); await hand('nas-reg'); const c2 = await cutOf('nas-reg'); await hand('nas-reg', 'f:g1', { ...B1, g: 'net', hand: { name: 'nas-reg', kind: '방화벽' } }); await hand('nas-reg', 'f:g1', { vc: 'vc-c' }); assert.equal((await back(c2)).result, null); const c3 = await cutOf('nas-reg'); const reg = saveSt('', 'NAS-Reg', G1, { host: '192.0.2.28' });
  try { assert.match((await back(c3)).result.warn, TWIN); } finally { stReg.deleteDevice(reg.slice(2)); L._resetForTest(); }
  // 여럿이면 셋까지 이름을 들고 나머지는 수로 · 모두 지운 폴더 이름까지 한 번에 돌아온다
  reset(); for (const n of [1, 2, 3, 4, 5]) await hand(`nas-${n}`); await did({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'C' }); const all = await did({ op: 'vc.reset', vc: 'vc-a' }); for (const n of [1, 2, 3, 4, 5]) await hand(`nas-${n}`, 'f:g1', B1);
  u = await back(all); assert.match(u.result.warn, /^‘nas-\d’ · ‘nas-\d’ · ‘nas-\d’ 외 2대 — /); assert.equal((await own()).stor.length, 5); assert.equal(St.peekStore().vcs['vc-a'].edits['f:g3'].name, 'C');
});
test('가린 이름의 겹침 — 되돌린 뒤 알릴 때도 이 계정에 보이는 글자로만 견준다', async () => {
  reset(); await did(word('192.0.2.99')); const key = (await own('f:g2', 'vc-a', OPER)).stor[0].key; const cut = await did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [key] }, OPER); await did(word('192.0.2.99', { vc: 'vc-b', to: 'f:g1' }));
  const u = await did({ op: 'undo', token: cut.undo }, OPER); assert.equal(u.result, null, '가린 주소가 같다는 것을 알리지 않는다'); assert.doesNotMatch(JSON.stringify(u), /192\.0\.2/);
});
test('이름 목록은 한 법인에 한 번만 만든다 — 넣어 둔 vCenter 마다 만들지 않는다', async () => {
  reset(); await did(word('nas-both')); const key = (await own()).stor[0].key; await did({ op: 'gear.place', vc: 'vc-b', to: 'f:g1', g: 'st', keys: [key] }); const n = R._poolBuildsForTest; let was = n();
  const e = await did({ op: 'gear.edit', vc: 'vc-a', key, hand: { name: 'nas-new', kind: '파일' } }); assert.equal(n() - was, 1); was = n(); await did({ op: 'undo', token: e.undo }); assert.equal(n() - was, 1);
  const c = await did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [ST.a, key] }); was = n(); await did({ op: 'undo', token: c.undo }); assert.equal(n() - was, 0, '이름이 돌아온 것이 없으면 견줄 것이 없다');
});
test('손으로 적은 장비가 놓인 곳은 물을 때 한 번만 훑는다 · 고친 폴더 수는 기록 줄이 아니라 보이는 자리다', async () => {
  let reads = 0; const gears = Object.fromEntries(Array.from({ length: 50 }, (_, i) => { const key = `h:${String(i).padStart(16, '0')}`; return [St.gearSlot(key, 'f:g1'), { key, folder: 'f:g1' }]; })); const side = (vc) => ({ [vc]: { get gears() { reads += 1; return gears; } } });
  const of = St.homesIn(side('x'), side('y')); assert.equal(reads, 0, '묻지 않으면 훑지 않는다'); for (let i = 0; i < 50; i++) assert.deepEqual([...of(`h:${String(i).padStart(16, '0')}`)], ['x', 'y']); assert.deepEqual([...of('h:없음')], []); assert.equal(reads, 2);
  reset(); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [], hand: { name: 'nas-old', kind: '파일' } }); const key = (await own()).stor[0].key; await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g1', g: 'st', keys: [key] });
  use({ vcenters: ['vc-a', 'vc-b', 'vc-c'].map((id) => ({ id, name: `name-${id}`, status: 'connected', vmFolders: id === 'vc-a' ? { roots: [{ ref: 'r', dc: 'DC1' }], list: folders().list.filter((f) => f.ref !== 'g2') } : folders() })) });
  assert.equal(Object.keys(St.peekStore().vcs['vc-a'].gears).length, 2); const e = await did({ op: 'gear.edit', vc: 'vc-a', key, hand: { name: 'nas-new', kind: '파일' } }); assert.deepEqual(e.result, { name: 'nas-new', folders: 1 }, '없어진 폴더의 것은 위 폴더 하나로 모여 보인다');
});
test('이름이 접속 주소와 같은 장비(호스트 이름 꼴) — 등록이 풀린 뒤에도 비관리자에게 가린다', async () => {
  reset(); const key = saveSt('', 'stor-kr-09.example.test', G1, { host: 'STOR-kr-09.example.test' }); let left = true;
  try {
    await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [key] }); const seen = async (u) => JSON.stringify([await own('f:g2', 'vc-a', u), await get('/links', { vc: 'vc-a', k: 'f:g2' }, u), await get('/settings', {}, u)]);
    assert.doesNotMatch(await seen(OPER), /stor-kr-09/i); stReg.deleteDevice(key.slice(2)); left = false; L._resetForTest(); assert.doesNotMatch(await seen(OPER), /stor-kr-09/i, '없어진 장비'); assert.match(await seen(ADMIN), /stor-kr-09/);
    const cut = await did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [key] }, OPER); assert.doesNotMatch(JSON.stringify(cut), /stor-kr-09/i);
  } finally { if (left) stReg.deleteDevice(key.slice(2)); L._resetForTest(); }
});
test('손으로 적은 이름이 주소일 때 — 비관리자의 모든 응답에서 가리고, 손대지 않은 가린 이름을 새 이름으로 적지 않는다', async () => {
  reset(); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [], hand: { name: '192.0.2.99', kind: '파일' } }); const x = (await own('f:g2', 'vc-a', OPER)).stor[0]; assert.doesNotMatch(x.n, /192\.0\.2/); assert.equal((await own()).stor[0].n, '192.0.2.99');
  const f = await find('st', '파일', { user: OPER }); assert.equal(JSON.stringify(f).includes('192.0.2.99'), false); assert.deepEqual((await find('st', '192.0.2.99', { user: OPER })).rows, [], '볼 수 없는 이름으로는 찾을 수도 없다');
  const e = await did({ op: 'gear.edit', vc: 'vc-a', key: x.key, hand: { name: x.n, kind: '블록' } }, OPER); assert.equal(JSON.stringify(e).includes('192.0.2.99'), false); assert.deepEqual([St.peekStore().hands[x.key].name, St.peekStore().hands[x.key].kind], ['192.0.2.99', '블록']);
  assert.equal(JSON.stringify(await did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [x.key] }, OPER)).includes('192.0.2.99'), false);
});
test('법인 id 의 대소문자가 달라도 같은 법인의 장비다 · 등록부를 못 읽는 동안 범위 계정에는 줄 대신 까닭을 준다', async () => {
  reset(); const key = saveSt('', 'stor-kr-07', String(G1).toUpperCase(), { host: '192.0.2.27' });
  try {
    assert.deepEqual((await find('st', 'stor-kr-07', { user: AD_A })).rows.map((x) => x.n), ['stor-kr-07']); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [key] }, AD_A); const o = await own('f:g2', 'vc-a', AD_A); assert.deepEqual([o.stor.map((x) => [x.n, x.off]), o.storWhy, o.netWhy], [[['stor-kr-07', undefined]], undefined, undefined]);
    const f = path.join(tmp, 'storage-devices.json'); const keep = fs.readFileSync(f);
    try {
      fs.rmSync(f); fs.mkdirSync(f); stReg._resetForTest(); L._resetForTest(); const a = await own('f:g2', 'vc-a', AD_A); assert.deepEqual(a.stor, [], '어느 법인의 장비인지 모른다'); assert.match(a.storWhy.join(), /읽지 못했습니다/); assert.equal(a.netWhy, undefined);
      const m = await own(); assert.deepEqual([m.stor.map((x) => [x.n, x.gone]), m.storWhy], [[['stor-kr-07', 'maybe']], undefined], '전체 범위 계정에는 그대로');
      const w = await did({ op: 'vc.reset', vc: 'vc-a' }, AD_A); assert.equal(w.changed, 0, '볼 수 없는 것은 지우지 않는다'); assert.equal(Object.keys(St.peekStore().vcs['vc-a'].gears).length, 1);
    } finally { fs.rmSync(f, { recursive: true, force: true }); fs.writeFileSync(f, keep, { mode: 0o600 }); stReg._resetForTest(); L._resetForTest(); }
  } finally { stReg.deleteDevice(key.slice(2)); L._resetForTest(); }
});
test('이상한 말 — 스토리지 · 네트워크가 아닌 것은 400 · 이름이 __proto__ 인 서비스의 수도 싣는다', async () => {
  reset(); for (const g of ['constructor', '__proto__', 'toString', ['st'], null]) { const r = await op({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g, keys: [ST.a] }); assert.equal(r.statusCode, 400, String(g)); }
  await did({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: '__proto__' }); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g3', g: 'st', keys: [ST.a] }); const c = await get('/links/counts', { by: 'svc' }); assert.ok(Object.hasOwn(c.st, '__proto__')); assert.equal(Object.getOwnPropertyDescriptor(c.st, '__proto__').value, 1);
});
test('이음 수 — 모르는 서버가 있는 줄은 그 수를 함께 준다(0 이 없음이 아니다)', async () => {
  reset(); const c = await get('/links/counts', { by: 'svc' }); for (const [id, n] of Object.entries(c.stUnk)) { const l = await get('/links', { svc: id }); const sum = (g) => ['unk', 'noFc', 'noHost', 'unkBm'].reduce((a, k) => a + (g[k] || 0), 0); assert.equal(n, sum(l.st), id); assert.equal(c.netUnk[id] || 0, sum(l.net), id); } assert.ok(c.stUnk['a.platform'] > 0, '이 시험의 호스트는 스냅샷에 없다');
});
test('이름이 빈칸뿐인 1단계 폴더 — 서비스는 아니지만 그 몫을 빠뜨리지 않는다(서비스의 합 + 나머지 = 전체)', async () => {
  const blank = (o = {}) => ({ vcenters: ['vc-a', 'vc-b', 'vc-c'].map((id) => ({ id, name: `name-${id}`, status: 'connected', vmFolders: id === 'vc-a' ? { roots: [{ ref: 'r', dc: 'DC1' }], list: [{ ref: 'g1', parent: 'r', name: 'A.Platform' }, { ref: 'g3', parent: 'r', name: '   ' }, { ref: 'g2', parent: 'g3', name: '10.Backup' }] } : folders() })), ...o });
  const nine = (s) => vsum(s).slice(0, 9);   // 끝 칸(호스트)은 서비스끼리 겹쳐 더할 수 없다
  const plus = (l) => l.reduce((a, s) => add(a, nine(s)), Array(9).fill(0)); const check = async () => { const t = await get(''); const s = t.svcs; assert.deepEqual(plus([...s.list.map((x) => x.s), s.rest]), nine(t.total)); assert.deepEqual(plus(Object.values(s.restBy)), nine(s.rest)); return s; };
  reset(blank()); const s = await check(); assert.equal(s.rest.v[0], 3, '맨 위의 한 대 + 이름 없는 폴더(그 아래까지)의 두 대'); assert.equal(s.list.some((x) => !x.id), false);
  await did({ op: 'vms.place', vc: 'vc-a', to: 'f:g2', keys: ['iu:vc-b:u-vc-b-5'] }); const g = await check(); assert.equal(g.rest.v[0], 4, '다른 vCenter 에서 온 장비가 있을 때(따로 센다)도 같다');
});
test('Bareos 원장을 읽지 못하면 매핑이 없는 vCenter 의 VM 도 모름이다 — 이어지지 않음이라고 하지 않는다', async () => {
  const reg = await import('../src/bareos/registry.js'); const f = path.join(tmp, reg.FILE_NAME); reset(); const before = (await get('')).total.k; assert.deepEqual([before[4], before[5]], [0, 7]);
  try { fs.rmSync(f, { recursive: true, force: true }); fs.mkdirSync(f); reg._resetForTest?.(); use(); const k = (await get('')).total.k; assert.deepEqual([k[0], k[4], k[5]], [0, 7, 0]); } finally { fs.rmSync(f, { recursive: true, force: true }); reg._resetForTest?.(); use(); }
});
test('서비스의 줄 — 값이 없는 까닭(st)을 준다 · 첫 수집 전과 수집 꺼짐을 읽지 못함으로 뭉치지 않는다 · 섞이면 mixed', async () => {
  const vcs = (m) => use({ vcenters: ['vc-a', 'vc-b', 'vc-c'].map((id) => ({ id, name: `name-${id}`, status: 'connected', vmFolders: folders(id === 'vc-c' ? { g1: ' a.platform ' } : {}), ...(m[id] || {}) })) }); const line = async (g) => (await get('')).svcs.list.find((x) => x.id === 'a.platform').corps.find((c) => c.id === g);
  reset(); for (const g of [G1, G2]) assert.equal('st' in (await line(g)), false, '다 읽었으면 칸이 없다');
  vcs({ 'vc-c': { status: 'unreachable' } }); const bad = await line(G2); assert.deepEqual([bad.bad, bad.st], [true, (await get('')).vcs.find((v) => v.vc === 'vc-c').state], '그 vCenter 의 상태 그대로');
  vcs({ 'vc-b': { status: 'unreachable' } }); const part = await line(G1); assert.deepEqual([part.bad, part.part, part.st], [undefined, true, 'unread']);
  vcs({ 'vc-a': { status: 'disabled' }, 'vc-b': { status: 'unreachable' } }); const mix = await line(G1); assert.equal(mix.bad, true); assert.equal(mix.st, 'mixed');
});
test('장비 목록 — 찾아서 고른 장비(pin)가 상한 밖이면 그 한 줄을 끝에 더 준다 · 상한 안이거나 없는 키면 그대로 · 이 계정이 받는 키로만', async () => {
  reset({ vms: Array.from({ length: LIMITS.devices + 5 }, (_, i) => vm('vc-a', String(i + 1).padStart(5, '0'), 'g1')) }); const q = { vc: 'vc-a', k: 'f:g1' }; const a = await get('/devices', q); assert.deepEqual([a.total, a.rows.length, a.limit], [LIMITS.devices + 5, LIMITS.devices, LIMITS.devices]);
  const name = `vc-a-srv-${String(LIMITS.devices + 3).padStart(5, '0')}`; const hit = (await get('/find', { q: name })).devs[0]; assert.equal(hit.n, name); assert.equal(a.rows.some((x) => x.key === hit.key), false, '상한 밖에 있다');
  const b = await get('/devices', { ...q, pin: hit.key }); assert.equal(b.rows.length, LIMITS.devices + 1); assert.deepEqual([b.rows.at(-1).key, b.rows.at(-1).n], [hit.key, name]); assert.equal(b.total, a.total, '합계는 그대로'); assert.deepEqual(b.rows.slice(0, -1).map((x) => x.key), a.rows.map((x) => x.key), '앞의 줄 · 순서는 그대로');
  for (const pin of [a.rows[0].key, 'nope', '', ['x', 'y']]) assert.equal((await get('/devices', { ...q, pin })).rows.length, LIMITS.devices, String(pin)); assert.equal((await get('/devices', { ...q, k: 'f:g3', pin: hit.key })).rows.length, 0, '다른 폴더의 장비를 끼워 넣지 않는다');
});
// ───────── 반증에서 나온 것 — 잠깐 못 읽는 동안 ─────────
const DCF = path.join(tmp, 'datacenters.json'); const STF = path.join(tmp, 'storage-devices.json'); const CVF = path.join(tmp, 'cvp-servers.json');
/** 파일 하나를 깨 두고 fn 을 돌린 뒤 되돌린다. */
async function broken(which, fn) {
  const f = { corp: DCF, st: STF, cvp: CVF }[which]; const good = fs.existsSync(f) ? fs.readFileSync(f) : null; const again = () => { stReg._resetForTest(); cvpReg._resetForTest(); use(); };
  try { fs.rmSync(f, { force: true }); if (which === 'corp') fs.writeFileSync(f, '{ 깨진'); else fs.mkdirSync(f); again(); if (which === 'corp') assert.ok(dc.datacentersLoadError()); await fn(); }
  finally { fs.rmSync(f, { recursive: true, force: true }); if (good) fs.writeFileSync(f, good, { mode: 0o600 }); for (const y of fs.readdirSync(tmp)) if (y.includes('.json.corrupt')) fs.rmSync(path.join(tmp, y), { force: true }); again(); assert.equal(dc.datacentersLoadError(), null); }
}
const word = (name, x = {}) => ({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [], hand: { name, kind: '파일' }, ...x });
test('법인 목록 · 등록부를 못 읽는 동안 범위 계정 — 줄어든 목록 · 이음 · 수 · 바꾼 곳이 모두 까닭을 말하고, 모두 지우기는 남겼을 수 있다고 한다', async () => {
  for (const [which, re] of [['corp', /법인 목록을 읽지 못해/], ['st', /스토리지 등록부를 읽지 못했습니다/]]) {
    reset(); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a] }); await did(word('nas-old')); const all = await own('f:g2', 'vc-a', AD_A); assert.equal(all.stor.length, 2);
    const fine = await get('/settings', {}, AD_A); assert.equal(fine.gearWhy, undefined); const ok = await did({ op: 'vc.reset', vc: 'vc-a' }, AD_A); assert.equal(ok.result.unsure, undefined); await did({ op: 'undo', token: ok.undo }, AD_A);
    await broken(which, async () => {
      const o = await own('f:g2', 'vc-a', AD_A); assert.deepEqual(o.stor.map((x) => x.n), ['nas-old']); assert.match(o.storWhy.join(), re); assert.equal(!!o.netWhy, which === 'corp');
      const l = await get('/links', { vc: 'vc-a', k: 'f:g2' }, AD_A); assert.match([l.st.issue.reason].flat().join(), re); assert.match([(await get('/links/counts', { by: 'svc' }, AD_A)).stIssue.reason].flat().join(), re); assert.match((await get('/settings', {}, AD_A)).gearWhy.join(), re);
      assert.equal((await get('/settings')).gearWhy, undefined, '전체 범위 계정은 다 본다'); if (which === 'corp') assert.doesNotMatch(JSON.stringify((await get('/links', { vc: 'vc-a', k: 'f:g2' })).st.issue || ''), re, '법인을 몰라도 전체 범위 계정의 이음은 센다'); assert.equal((await own()).stor.length, 2);
      const w = await did({ op: 'vc.reset', vc: 'vc-a' }, AD_A); assert.equal(w.result.unsure, true);
    });
    assert.deepEqual((await own('f:g2', 'vc-a', AD_A)).stor.map((x) => x.n), ['stor-kr-01'], '볼 수 없던 것은 남아 있다');
  }
});
test('등록부 · 법인 목록을 못 읽는 동안에도 스토리지 · 네트워크의 되돌리기는 된다 — 그 쓰기 앞의 모양으로 돌아갈 뿐이다', async () => {
  const OP_A = { username: 'op-a', role: 'operator', scope: sc(['vc-a']) };
  for (const which of ['corp', 'st', 'cvp']) for (const u of [ADMIN, AD_A, OP_A]) {
    reset(); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a] }, u); await did(word('nas-hand'), u); const cut = await did({ op: 'vc.reset', vc: 'vc-a' }, u);
    await broken(which, async () => { const r = await op({ op: 'undo', token: cut.undo }, u); assert.equal(r.statusCode, 200, `${which} ${u.username} ${r.body.reason}`); if (u !== ADMIN && which !== 'cvp') assert.doesNotMatch(JSON.stringify(r.body), /stor-kr-01/); });
    assert.deepEqual((await own('f:g2', 'vc-a', u)).stor.map((x) => x.n), ['nas-hand', 'stor-kr-01']);
  }
  // 못 읽는 동안 지운 것을 돌아온 뒤에 되돌린다 — 그 전부터 다른 법인이던 것 · 이미 같은 이름이 둘이던 것 때문에 폴더 이름까지 거절되지 않는다
  for (const which of ['corp', 'st']) {
    reset(); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a2] }); await did(word('nas-dup')); await did({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'C' }); saveSt(ST.a2, 'stor-kr-02', G2); const reg = saveSt('', 'nas-dup', G1, { host: '192.0.2.28' });
    try { let cut; await broken(which, async () => { cut = await did({ op: 'vc.reset', vc: 'vc-a' }); }); await did({ op: 'undo', token: cut.undo }); assert.deepEqual((await own()).stor.map((x) => [x.n, x.off]), [['nas-dup', undefined], ['stor-kr-02', 'corp']]); assert.equal(St.peekStore().vcs['vc-a'].edits['f:g3'].name, 'C'); } finally { saveSt(ST.a2, 'stor-kr-02', G1); stReg.deleteDevice(reg.slice(2)); L._resetForTest(); }
  }
  // 다른 vCenter 로 옮긴 VM 은 같은 법인인지 봐야 한다 — 법인 목록을 못 읽는 동안에는 잠시 뒤 다시(503)이고, 돌아오면 같은 표로 된다
  reset(); const key = (await find('vm', 'vc-b-srv-5')).rows[0].key; await did({ op: 'vms.place', vc: 'vc-a', to: 'f:g2', keys: [key] }); const c = await did({ op: 'vms.revert', vc: 'vc-a', keys: [key] });
  await broken('corp', async () => { const r = await op({ op: 'undo', token: c.undo }); assert.deepEqual([r.statusCode, r.body.error], [503, 'registryUnreadable']); assert.match(r.body.reason, /잠시 뒤 다시 되돌려/); }); assert.equal((await op({ op: 'undo', token: c.undo })).statusCode, 200);
});
test('이미 있는 이름을 다 볼 수 없는 동안 — 손으로 적기 · 이름 바꾸기는 막지 않고 확인하지 못했다고 알린다 · 등록된 장비를 고른 것은 503', async () => {
  const UN = /같은 이름의 장비가 이미 있는지는 확인하지 못했습니다\.$/; reset(); await did(word('nas-one')); const key = (await own()).stor[0].key;
  for (const which of ['corp', 'st']) await broken(which, async () => {
    const a = await did(word(`nas-${which}`, { to: 'f:g3' })); assert.match(a.result.warn, UN); assert.match(a.result.warn, which === 'corp' ? /^법인 목록을 읽지 못해/ : /^스토리지 등록부를 읽지 못했습니다/); assert.equal(a.result.moved, 1);
    const dup = await op(word(`NAS-${which}`)); assert.deepEqual([dup.statusCode, dup.body.error], [409, 'hand-dup'], '보이는 것과 겹치는 것은 그대로 막는다');
    const e = await did({ op: 'gear.edit', vc: 'vc-a', key, hand: { name: `nas-new-${which}`, kind: '파일' } }); assert.match(e.result.warn, UN); assert.equal((await did({ op: 'gear.edit', vc: 'vc-a', key, hand: { name: `NAS-new-${which}`, kind: '파일', memo: which } })).result.warn, undefined, '이름이 그대로면 겹칠 것이 없다');
    const r = await op({ op: 'gear.place', vc: 'vc-a', to: 'f:g3', g: 'st', keys: [ST.a], hand: { name: 'nas-x', kind: '파일' } }); assert.deepEqual([r.statusCode, r.body.error], [503, 'registryUnreadable'], '고른 장비가 없는 것이 아니라 지금 볼 수 없는 것이다'); assert.match(r.body.reason, /잠시 뒤 다시 넣어/);
  });
  await broken('st', async () => { assert.equal((await did(word('fw-1', { g: 'net', hand: { name: 'fw-1', kind: '방화벽' } }))).result.warn, undefined, '네트워크 장비의 이름은 스토리지 등록부와 상관없다'); });
  await broken('cvp', async () => { const r = await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g3', g: 'net', keys: [SW.a] }); assert.equal(r.result.warn, undefined, '고른 장비가 다 보이면 할 말이 없다'); assert.match((await did(word('fw-2', { g: 'net', hand: { name: 'fw-2', kind: '방화벽' } }))).result.warn, UN); assert.equal((await did(word('nas-cvp'))).result.warn, undefined); });
  assert.equal((await did(word('nas-fine'))).result.warn, undefined);
  // 되돌리기로 이름이 돌아올 때도 같은 말을 한다 — 폴더 이름 · 등록된 장비만 돌아오면 할 말이 없다
  for (const which of ['corp', 'st']) {
    reset(); await did(word('nas-old')); const k = (await own()).stor[0].key; const e = await did({ op: 'gear.edit', vc: 'vc-a', key: k, hand: { name: 'nas-other', kind: '파일' } });
    await broken(which, async () => { const r = await did({ op: 'undo', token: e.undo }); assert.match(r.result.warn, UN); assert.match(r.result.warn, which === 'corp' ? /^법인 목록을 읽지 못해/ : /^스토리지 등록부를 읽지 못했습니다/); });
    const c = await did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [k] }); await did(word('NAS-old', { vc: 'vc-b', to: 'f:g1' })); await broken(which, async () => { const r = await did({ op: 'undo', token: c.undo }); assert.match(r.result.warn, UN); assert.equal(/또 있습니다/.test(r.result.warn), which === 'st', '보이는 것과 겹치면 둘 다 알린다'); });
    for (const x of [{ op: 'folder.rename', k: 'f:g3', name: 'C' }, { op: 'gear.place', to: 'f:g3', g: 'st', keys: [ST.a] }, { op: 'gear.remove', k: 'f:g3', keys: [ST.a] }]) {
      if (x.op === 'gear.remove') await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g3', g: 'st', keys: [ST.a] });
      const y = await did({ vc: 'vc-a', ...x }); await broken(which, async () => { assert.equal((await did({ op: 'undo', token: y.undo })).result?.warn, undefined, x.op); });
    }
  }
});
test('못 읽는 동안에도 가린 이름은 맞혀 볼 수 없다 — 맞는 주소와 틀린 주소의 답이 같다', async () => {
  const OP_A = { username: 'op-a', role: 'operator', scope: sc(['vc-a']) }; reset(); await did(word('192.0.2.99'));
  for (const which of ['corp', 'st']) for (const u of [OPER, OP_A]) await broken(which, async () => {
    const x = (await own('f:g2', 'vc-a', u)).stor[0]; const seen = [];
    for (const name of ['192.0.2.97', '192.0.2.99', '192.0.2.98']) { const e = await op({ op: 'gear.edit', vc: 'vc-a', key: x.key, hand: { name, kind: '파일' } }, u); const z = await did({ op: 'undo', token: e.body.undo }, u); seen.push(JSON.stringify([e.statusCode, e.body.changed, !!e.body.undo, e.body.result, z.changed, z.result])); assert.match(z.result.warn, /확인하지 못했습니다/); }
    assert.equal(new Set(seen).size, 1, `${which} ${u.username} ${seen.join(' | ')}`); assert.match(seen[0], /확인하지 못했습니다/); assert.equal((await did({ op: 'gear.edit', vc: 'vc-a', key: x.key, hand: { name: x.n, kind: '파일' } }, u)).result.warn, undefined);
  });
});
test('Arista 저장소를 열 수 없을 때 — 등록한 CVP 가 없으면 상관없는 일이고, 있으면 막지 않고 알린다', async () => {
  const cdb = await import('../src/cvp/db.js'); const f = path.join(tmp, 'cvp.db'); cdb._resetForTest(); for (const x of ['', '-wal', '-shm']) fs.rmSync(f + x, { force: true }); fs.mkdirSync(f); reset(); const net = (name) => word(name, { g: 'net', hand: { name, kind: '방화벽' } }); let id = '';
  try {
    assert.equal(cvpReg.listServers().length, 0); const a = await did(net('fw-1')); assert.equal(a.result.warn, undefined); assert.equal((await get('/links', { vc: 'vc-a', k: 'f:g2' })).net.issue?.reason?.toString().includes('Arista') || false, false); assert.equal((await op({ op: 'undo', token: a.undo })).statusCode, 200);
    // 다른 법인에만 CVP 가 있으면 범위 계정에는 등록이 하나도 없을 때와 같은 답이다 — 까닭이 나오면 거기 CVP 가 있다는 것이 드러난다
    const seen = async (u, name) => { use(); const w = await did(net(name), u); const l = await get('/links', { vc: 'vc-a', k: 'f:g2' }, u); const c = await get('/links/counts', { by: 'svc' }, u); return [w.result.warn, l.net.issue, l.net.n, c.netIssue]; };
    const none = await seen(AD_A, 'fw-n1'); id = cvpReg.saveServer({ name: 'cvp-1', host: '192.0.2.71', authMode: 'token', token: 'tok-test', datacenterId: G2 }).id;
    const hid = await seen(AD_A, 'fw-n2'); hid[2] -= 1; assert.deepEqual(hid, none); assert.equal(none[0], undefined); assert.equal(none[1], undefined); assert.match((await seen(ADMIN, 'fw-n3'))[0], /^Arista 장비 자료를/, '전체 범위 계정에는 그대로 알린다');
    cvpReg.saveServer({ id, name: 'cvp-1', host: '192.0.2.71', authMode: 'token', datacenterId: G1 }); const mine = await seen(AD_A, 'fw-n4'); assert.match(mine[0], /^Arista 장비 자료를/); assert.match(JSON.stringify(mine[1]), /Arista/); assert.match(JSON.stringify(mine[3]), /Arista/); cvpReg.deleteServer(id); reset();
    id = cvpReg.saveServer({ name: 'cvp-1', host: '192.0.2.71', authMode: 'token', token: 'tok-test', datacenterId: G1 }).id; use(); assert.match((await did(net('fw-2'))).result.warn, /^Arista 장비 자료를 읽지 못했습니다\. 같은 이름의/); const k = (await own()).net[0].key;
    const e = await did({ op: 'gear.edit', vc: 'vc-a', key: k, hand: { name: 'fw-3', kind: '방화벽' } }); assert.match(e.result.warn, /확인하지 못했습니다/); assert.equal((await op({ op: 'undo', token: e.undo })).statusCode, 200); const c = await did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys: [k] }); assert.equal((await op({ op: 'undo', token: c.undo })).statusCode, 200); assert.deepEqual((await own()).net.map((x) => x.n), ['fw-2']);
  } finally { if (id) cvpReg.deleteServer(id); cdb._resetForTest(); fs.rmSync(f, { recursive: true, force: true }); use(); }
});
test('등록한 CVP 가 없으면 쓰기 한 번이 Arista 저장소를 열지도 만들지도 않는다', async () => {
  const cdb = await import('../src/cvp/db.js'); const f = path.join(tmp, 'cvp.db'); cdb._resetForTest(); for (const x of ['', '-wal', '-shm']) fs.rmSync(f + x, { force: true, recursive: true }); assert.equal(cvpReg.listServers().length, 0); reset();
  await did({ op: 'folder.rename', vc: 'vc-a', k: 'f:g3', name: 'C' }); await did(word('fw-1', { g: 'net', hand: { name: 'fw-1', kind: '방화벽' } })); await get('/links', { vc: 'vc-a', k: 'f:g2' }); await get('/links/counts', { by: 'svc' }); assert.equal(fs.existsSync(f), false);
});
test('못 읽는 동안의 빼기 — 범위 계정에는 없다(404)고도 일부만 빼고 됐다고도 하지 않는다 · 손으로 적은 것은 된다 · 없는 열쇠에도 같은 답', async () => {
  for (const [which, no] of [['corp', 's:nope'], ['st', 's:nope']]) {
    reset(); await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g2', g: 'st', keys: [ST.a] }); await did(word('nas-h')); const hk = (await own()).stor.find((x) => x.hand).key; const cut = (keys, u = AD_A) => op({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys }, u);
    await broken(which, async () => {
      const [a, b, c] = [await cut([ST.a]), await cut([hk, ST.a]), await cut([no])]; for (const r of [a, b, c]) assert.deepEqual([r.statusCode, r.body.error, r.body.reason], [503, 'registryUnreadable', a.body.reason]); assert.match(a.body.reason, /잠시 뒤 다시 빼 주세요/); assert.equal((await own()).stor.length, 2, '하나도 빠지지 않았다');
      assert.equal((await cut([hk])).statusCode, 200); if (which === 'st') { const n = await cut(['w:nope']); assert.equal(n.statusCode, 404, 'SAN 등록부는 읽었다'); } assert.equal((await cut([ST.a], ADMIN)).statusCode, 200, '전체 범위 계정은 다 본다');
    });
  }
});
test('여러 대를 한꺼번에 뺄 때 — 하나라도 마지막 자리였으면 적은 내용이 없어졌다고 하고, 모두 다른 곳에 남아 있으면 하지 않는다', async () => {
  reset(); for (const n of ['a', 'b']) await did(word(`nas-${n}`)); const keys = (await own()).stor.map((x) => x.key); await did({ op: 'gear.place', vc: 'vc-b', to: 'f:g1', g: 'st', keys }); const one = await did({ op: 'gear.remove', vc: 'vc-a', k: 'f:g2', keys }); assert.deepEqual([one.result.moved, one.result.hand], [2, undefined]);
  await did({ op: 'gear.place', vc: 'vc-a', to: 'f:g3', g: 'st', keys: [keys[0]] }); const two = await did({ op: 'gear.remove', vc: 'vc-b', k: 'f:g1', keys }); assert.deepEqual([two.result.moved, two.result.hand], [2, true]); assert.deepEqual(Object.keys(St.peekStore().hands), [keys[0]]);
});
test('가린 이름은 맞혀 볼 수 없다 — 맞는 주소를 적어도 틀린 주소와 같은 답 · 가린 표는 이름이 아니라 장비마다 다르다', async () => {
  reset(); await did(word('192.0.2.99')); const x = (await own('f:g2', 'vc-a', OPER)).stor[0]; const tries = [];
  for (const name of ['192.0.2.97', '192.0.2.99', '192.0.2.98']) { const e = await did({ op: 'gear.edit', vc: 'vc-a', key: x.key, hand: { name, kind: '파일' } }, OPER); tries.push([e.changed, !!e.undo, e.result.name]); await did({ op: 'undo', token: e.undo }, OPER); }
  assert.deepEqual(tries, Array(3).fill([1, true, x.n])); assert.equal(St.peekStore().hands[x.key].name, '192.0.2.99');
  await did(word('192.0.2.99', { to: 'f:g3' }), OPER); const y = (await own('f:g3', 'vc-a', OPER)).stor[0]; assert.match(y.n, /이름 가림/); assert.notEqual(y.n, x.n, '같은 주소를 적어 보고 표를 견줘도 알 수 없다'); const links = await get('/links', { vc: 'vc-a', k: 'f:g3' }, OPER); assert.deepEqual(links.st.rows.map((r) => r.n), [y.n], '이음 표의 글자도 같다');
  const same = await did({ op: 'gear.edit', vc: 'vc-a', key: x.key, hand: { name: x.n, kind: '파일' } }, OPER); assert.deepEqual([same.changed, same.undo], [0, null], '손대지 않은 것은 바뀐 것이 없다'); const adm = await did({ op: 'gear.edit', vc: 'vc-a', key: x.key, hand: { name: '192.0.2.99', kind: '파일' } }); assert.equal(adm.changed, 0, '이름을 보는 계정에는 그대로');
});
test('데이터스토어 — 디스크는 있는데 이름을 하나도 모르거나 장치가 하나도 없는 VM 은 없음이 아니라 모름이다', async () => {
  const dev = (o) => ({ at: 1, cdroms: [], floppies: [], disks: [], usb: 0, serial: 0, parallel: 0, omitted: 0, nics: [], ...o }); const of = async (d) => { reset({ vms: [vm('vc-a', 1, 'g2', { dev: d })] }); const r = (await get('/links', { vc: 'vc-a', k: 'f:g2' })).ds; return [r.n, r.noCfg]; };
  assert.deepEqual(await of(undefined), [0, 1]); assert.deepEqual(await of(dev({})), [0, 1], 'vCenter 가 장치 칸을 주지 않은 VM 은 빈 목록으로 저장된다'); assert.deepEqual(await of(dev({ disks: [{ datastore: null }, { datastore: '' }], nics: [{ label: 'n' }] })), [0, 1]);
  assert.deepEqual(await of(dev({ nics: [{ label: 'n' }] })), [0, 0], '다른 장치는 있는데 디스크만 없는 VM'); assert.deepEqual(await of(dev({ usb: 1 })), [0, 0]); assert.deepEqual(await of(dev({ disks: [{ datastore: 'DS-1' }, { datastore: null }] })), [1, 0]);
});

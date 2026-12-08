// 랙 실장도 33회차 확정분(재현) 회귀.
//   R33L-1(낮음 · 그 전부터): 엣지가 올린 서버 목록이 상한(COLLECTOR_REMOTE_SERVERS_MAX)을 넘거나 형식이 틀린 원소가 있어 **일부만** 받았어도
//     랙은 받은 목록을 '다 읽음' 으로 봤다 — 잘려 나간 서버에 붙은 장비가 '연결 없음' · 미배치 수가 확정값으로 보였고, 기록 관리는 잘려 나간 서버의
//     관리 주소 · 태그를 '지금 등록부에 없음(지울 후보)' 으로 내놓았다(지우면 그 값이 든 이름이 조회 계정에 원문으로 나간다).
//     고침: `setCollectorServers` 가 정제에서 버린 원소 수를 수집 서버마다 둔다(`collectorServersDropped`) → `fleetSourceGaps` 가 `remotePartial`(재료 공백 ·
//     그 수집 서버가 매칭된 법인만 · 매칭 없으면 전 법인) → 전산실 조회 '못 읽음' · 기록 관리 503(사유에 그 수집 서버 이름).
//   R33S-1(보통 · 그 전부터): 원장 시리얼 기록(`rack_serial_seen` — 장비 시리얼 칸에 한 번 들어간 값)은 장비를 고치거나 빼도 남아 **전 법인** 조회 계정의 글을 가린다(S19-2).
//     범위 관리자가 시리얼 칸에 낱말('Database' · 'R740')을 잘못 넣었다 고치면 다른 법인의 랙 이름 · 모델이 '•••' 로 계속 가려졌고, 볼 곳도 지울 곳도 없었다.
//     고침: 기록 관리(`GET mask-seen` · `mask.forget`)에 종류 's'(원장 시리얼) — 지금 원장 어느 법인에도 없는 값만 후보 · 지우기는 지금 원장에 있는 값을 건너뛴다 ·
//     지운 법인의 원장 쓰기 번호를 올려 법인 시리얼 색인 캐시를 버린다 · 기록 · 키 색인을 아직 못 채웠으면 그 몫만 못 읽음(목록) · 503(지우기).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
process.env.COLLECTOR_REMOTE_SERVERS_MAX = '100';   // 상한의 바닥(100) — 원소 101개로 잘림을 만든다
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr33-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
const CF = (n) => path.join(tmp, n);
// 수집 서버(엣지) 둘 — us 법인에 매칭(사용자 지정 datacenterId) · 매칭 없음(전 법인에 닿는다). 둘 다 끌어오기 대상(켜짐 · 주소 있음 · 데모 아님).
const EDGE_US = { id: 'c-edge-us', name: 'edge-us-ashburn', url: 'https://edge-us.example:8443', token: 'tok', datacenter: '', datacenterId: 'us' };
const EDGE_FREE = { id: 'c-edge-free', name: 'edge-unmatched', url: 'https://edge-free.example:8443', token: 'tok', datacenter: '', datacenterId: '' };
fs.writeFileSync(CF('collectors.json'), JSON.stringify({ collectors: [EDGE_US, EDGE_FREE] }));

const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const A = await import(`${S}/audit.js`);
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
const ADMIN_A = U('admin-a', 'admin', ['vc-a']);    // kr 만 보는 범위 관리자
const OP_B = U('op-b', 'operator', ['vc-b']);       // us 만 보는 조회 계정
const VCS = ['a', 'b'].map((x) => ({ id: `vc-${x}`, name: x, status: 'ok' }));
const bumpSnap = () => { store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + Math.random(), vcenters: VCS, hosts: [], vms: [] }; };
bumpSnap();
setDataSource('live');
for (const [c, v] of [['kr', 'a'], ['us', 'b']]) { dc.addDatacenter({ id: c, name: c.toUpperCase() }); dc.setVcenterDatacenter(`vc-${v}`, c); }
registry.importServers([
  { id: 's-a', name: 'srv-a', host: 'https://idrac-a1.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVA0001', vcenterId: 'vc-a' },
]);
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
const roomOf = (user, id) => call('GET /tools/rack/room/:id', { user, params: { id } });
const seenOf = (user = ADMIN) => call('GET /tools/rack/mask-seen', { user });
const edgeList = (p, n, from = 0) => Array.from({ length: n }, (_, j) => { const i = from + j; return { id: `${p}-${i}`, name: `${p}-srv-${i}`, host: `idrac-${p}${i}.edge.example`, serviceTag: `${p.toUpperCase()}${String(i).padStart(4, '0')}` }; });
const W = {};
async function room(c, rackName = `A-${c}`) {
  const site = (await okOp({ op: 'site.add', corpId: c, name: `S-${c}` })).id;
  const rm = (await okOp({ op: 'room.add', siteId: site, name: `R-${c}` })).id;
  const k = await okOp({ op: 'rack.add', roomId: rm, rev: 0, rack: { name: rackName, heightU: 42 } });
  W[c] = { site, room: rm, rack: k.id, rev: k.rev };
}
const place = async (c, p, user = ADMIN) => { const r = await okOp({ op: 'place.add', rackId: W[c].rack, rev: W[c].rev, place: { face: 'full', uSize: 1, kind: 'server', ...p } }, user); W[c].rev = r.rev; return r; };
const linkOf = (body, label) => body.places?.find((x) => x.label === label)?.linkState;

test('R33L-1 ① 상한 안이면 공백이 없고 엣지 서버에 연결된다(전제)', async () => {
  assert.equal(RI.REMOTE_SERVERS_MAX, 100, '전제: 상한 100');
  RI.setCollectorServers(EDGE_US.id, '', edgeList('e', 100));
  RI.setCollectorServers(EDGE_FREE.id, '', RI.sanitizeRemoteServers(edgeList('f', 3)).servers);
  bumpSnap();
  await room('us', 'Database-01'); await room('kr');
  await place('us', { uStart: 1, label: 'edge-75', serial: 'E0075' });
  await place('kr', { uStart: 1, label: 'kr-a', serial: 'SVA0001' });
  bumpSnap();
  assert.equal(RI.collectorServersDropped(EDGE_US.id), 0);
  assert.deepEqual(M.fleetSourceGaps().map((g) => g.code), []);
  const v = await roomOf(ADMIN, W.us.room);
  assert.equal(v.statusCode, 200);
  assert.equal(linkOf(v.body, 'edge-75'), 'linked');
  assert.notEqual(v.body.registryUnreadable, true);
  assert.equal(typeof v.body.unplacedTotal, 'number');
  assert.equal((await seenOf()).statusCode, 200);
});

test('R33L-1 ② 상한을 넘겨 일부만 받으면 그 법인은 못 읽음 · 기록 관리는 503(사유에 수집 서버) · 매칭 안 된 법인은 그대로', async () => {
  // 엣지가 새 서버 50대를 앞에 붙여 150대를 올린다 → 중앙은 앞 100대만 받는다(e-50 ~ e-99 를 버림 — edge-75 가 붙은 e-75 포함)
  const list = [...edgeList('n', 50), ...edgeList('e', 100)];
  const r = RI.sanitizeRemoteServers(list);
  assert.equal(r.servers.length, 100); assert.equal(r.dropped.overCount, 50);
  RI.setCollectorServers(EDGE_US.id, '', r.servers);   // 정제한 목록(표시가 붙은 것)을 넘기는 길
  bumpSnap();
  assert.equal(RI.collectorServersDropped(EDGE_US.id), 50);
  const gaps = M.fleetSourceGaps();
  const g = gaps.find((x) => x.code === 'remotePartial');
  assert.ok(g, `remotePartial 공백: ${JSON.stringify(gaps)}`);
  assert.equal(g.material, true);
  assert.deepEqual(g.corps, ['us'], '매칭된 법인에만');
  assert.deepEqual(g.cutEdges, [EDGE_US.name]);
  const v = await roomOf(ADMIN, W.us.room);
  assert.equal(v.body.registryUnreadable, true);
  assert.equal(linkOf(v.body, 'edge-75'), 'unknown', "잘려 나간 서버에 붙은 장비를 '연결 없음' 으로 단정하지 않는다");
  assert.equal(v.body.unplacedTotal, null);
  const k = await roomOf(ADMIN, W.kr.room);
  assert.notEqual(k.body.registryUnreadable, true, '그 수집 서버가 매칭되지 않은 법인은 묶지 않는다');
  assert.equal(linkOf(k.body, 'kr-a'), 'linked');
  const s = await seenOf();
  assert.equal(s.statusCode, 503);
  assert.match(s.body.reason, /일부만 받/);
  assert.match(s.body.reason, /일부만 받은 수집 서버: edge-us-ashburn/);
  assert.ok(!JSON.stringify(s.body).includes('idrac-e75.edge.example'), '잘려 나간 서버 주소를 지울 후보로 내놓지 않는다');
  const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'idrac-e75.edge.example' }] });
  assert.equal(f.statusCode, 503, '지우기도 막는다');
});

test('R33L-1 ③ 정제하지 않은 목록을 넘겨도(스스로 정제) · 형식이 틀린 원소만 있어도 일부만 받음', async () => {
  RI.setCollectorServers(EDGE_US.id, '', [...edgeList('e', 100), 'junk', { name: 'no-id' }]);
  bumpSnap();
  assert.equal(RI.collectorServersDropped(EDGE_US.id), 2);
  assert.ok(M.fleetSourceGaps().some((x) => x.code === 'remotePartial'));
  assert.equal((await roomOf(ADMIN, W.us.room)).body.registryUnreadable, true);
});

test('R33L-1 ④ 매칭 없는 수집 서버가 일부만 보내면 전 법인(corps null) · 다시 다 받으면 풀린다', async () => {
  RI.setCollectorServers(EDGE_US.id, '', RI.sanitizeRemoteServers(edgeList('e', 100)).servers);
  RI.setCollectorServers(EDGE_FREE.id, '', [...edgeList('f', 3), null]);
  bumpSnap();
  const g = M.fleetSourceGaps().find((x) => x.code === 'remotePartial');
  assert.ok(g);
  assert.equal(g.corps, null, '어느 법인 서버인지 모른다 — 전 법인');
  assert.deepEqual(g.cutEdges, [EDGE_FREE.name]);
  assert.equal((await roomOf(ADMIN, W.kr.room)).body.registryUnreadable, true);
  RI.setCollectorServers(EDGE_FREE.id, '', edgeList('f', 3));
  bumpSnap();
  assert.deepEqual(M.fleetSourceGaps().map((x) => x.code), []);
  const v = await roomOf(ADMIN, W.us.room);
  assert.notEqual(v.body.registryUnreadable, true);
  assert.equal(linkOf(v.body, 'edge-75'), 'linked');
  assert.equal((await seenOf()).statusCode, 200);
});

test('R33L-1 ⑤ 받지 못한 수집 서버와 일부만 받은 수집 서버가 함께면 — 기록 관리 사유에 둘 다(합친 공백이 일부만 받은 쪽을 잃지 않는다)', async () => {
  const EDGE_NEW = { id: 'c-edge-new', name: 'edge-new-warsaw', url: 'https://edge-new.example:8443', token: 'tok', datacenter: '', datacenterId: 'us' };
  const writeAt = (list) => {
    fs.writeFileSync(CF('collectors.json'), JSON.stringify({ collectors: list }));
    const t = new Date(Date.now() + Math.floor(Math.random() * 100000) + 5000);
    fs.utimesSync(CF('collectors.json'), t, t);
  };
  writeAt([EDGE_US, EDGE_FREE, EDGE_NEW]);
  RI.setCollectorServers(EDGE_US.id, '', [...edgeList('e', 100), 'junk']);
  bumpSnap();
  try {
    const codes = M.fleetSourceGaps().map((x) => x.code).sort();
    assert.deepEqual(codes, ['remotePartial', 'remotePending']);
    const s = await seenOf();
    assert.equal(s.statusCode, 503);
    assert.match(s.body.reason, /edge-new-warsaw/);
    assert.match(s.body.reason, /일부만 받은 수집 서버: edge-us-ashburn/);
  } finally {
    writeAt([EDGE_US, EDGE_FREE]);
    RI.setCollectorServers(EDGE_US.id, '', edgeList('e', 100));
    bumpSnap();
  }
  assert.deepEqual(M.fleetSourceGaps().map((x) => x.code), []);
});

const pick = (b) => JSON.stringify({ racks: (b.racks || []).map((r) => r.name), places: (b.places || []).map((x) => [x.label, x.model]) });

test('R33S-1 ① 다른 법인 관리자가 시리얼 칸에 잘못 넣은 낱말 — 목록에 원장 시리얼로 보이고, 지우면 가림이 풀린다(감사 · 캐시)', async () => {
  await place('us', { uStart: 3, label: 'Database primary', model: 'PowerEdge R740' });
  bumpSnap();
  assert.ok(!pick((await roomOf(OP_B, W.us.room)).body).includes('•••'), '전제: 처음엔 가리지 않는다');
  // kr 범위 관리자의 실수 — 시리얼 칸에 낱말 → 고침 → 뺌(기록은 남는다)
  const a = await place('kr', { uStart: 5, label: 'kr-x', serial: 'Database', extraSerials: ['R740'] }, ADMIN_A);
  let u = await okOp({ op: 'place.update', id: a.id, rev: W.kr.rev, place: { serial: 'KRX1234', extraSerials: [] } }, ADMIN_A); W.kr.rev = u.rev;
  u = await okOp({ op: 'place.remove', id: a.id, rev: W.kr.rev }, ADMIN_A); W.kr.rev = u.rev;
  bumpSnap();
  const masked = pick((await roomOf(OP_B, W.us.room)).body);
  assert.match(masked, /•••-01/, '전제(결함): 다른 법인의 랙 이름이 가려진다');
  // 주소 · 태그 기록을 지워도 풀리지 않는다(예전엔 여기서 끝 — 볼 곳도 지울 곳도 없었다)
  const s = await seenOf();
  assert.equal(s.statusCode, 200);
  const sv = s.body.serials;
  assert.ok(sv && !sv.unavailable, JSON.stringify(sv));
  const keys = sv.stale.map((x) => x.key);
  assert.deepEqual(keys, ['database', 'krx1234', 'r740'], '지금 원장 어디에도 없는 시리얼만 · 값 순');
  assert.ok(sv.stale.every((x) => x.kind === 's' && JSON.stringify(x.corps) === '["KR"]'), '들어간 법인은 이름으로');
  assert.equal(sv.staleTotal, 3);
  assert.ok(!keys.includes('e0075') && !keys.includes('sva0001'), '지금 원장에 있는 시리얼은 후보가 아니다');
  const before = A.auditEntriesWithAction('rack.mask.forget').length;
  const f = await op({ op: 'mask.forget', items: [{ kind: 's', key: 'database' }, { kind: 's', key: 'r740' }, { kind: 's', key: 'e0075' }] });
  assert.equal(f.statusCode, 200, JSON.stringify(f.body));
  assert.equal(f.body.removed, 2);
  assert.equal(f.body.skippedCurrent, 1, '지금 원장(us)에 있는 시리얼은 건너뛴다');
  const au = A.auditEntriesWithAction('rack.mask.forget');
  assert.equal(au.length, before + 1);
  assert.match(au[au.length - 1].detail, /^2건\(주소 0 · 태그 0 · 원장 시리얼 2\) · 지금 등록부 · 원장에 있어 건너뜀 1$/);
  // 법인 시리얼 색인 캐시가 버려져 곧바로 풀린다(스냅숏을 바꾸지 않고)
  const un = pick((await roomOf(OP_B, W.us.room)).body);
  assert.ok(!un.includes('•••'), `가림이 풀린다: ${un}`);
  assert.match(un, /Database-01/); assert.match(un, /PowerEdge R740/);
  const again = (await seenOf()).body.serials;
  assert.deepEqual(again.stale.map((x) => x.key), ['krx1234']);
  // 지금 원장에 있는 값은 지워지지 않았다 — 'E0075' 는 그대로 가린다(관리자 아닌 조회 계정의 글에 그 시리얼이 들면)
  const db = await R.openRackDb();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rack_serial_seen WHERE key = 'e0075'").get().n, 1);
});

test('R33S-1 ② 전체 범위 관리자만 — 범위 관리자 · 조회 계정은 403(목록 · 지우기)', async () => {
  assert.equal((await seenOf(ADMIN_A)).statusCode, 403);
  assert.equal((await seenOf(OP_B)).statusCode, 403);
  assert.equal((await op({ op: 'mask.forget', items: [{ kind: 's', key: 'krx1234' }] }, ADMIN_A)).statusCode, 403);
  assert.equal((await op({ op: 'mask.forget', items: [{ kind: 's', key: 'krx1234' }] }, OP_B)).statusCode, 403);
  const db = await R.openRackDb();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rack_serial_seen WHERE key = 'krx1234'").get().n, 1, '지우지 않았다');
});

test('R33S-1 ③ 시리얼 기록을 아직 채우지 못했으면 — 목록은 그 몫만 못 읽음(주소 · 태그는 그대로) · 시리얼 지우기는 503 · 주소 · 태그도 함께 지우지 않는다', async () => {
  await R.maskAbsorb(['gone-host.example'], []);
  R._holdSeenForTest(true);
  try {
    const s = await seenOf();
    assert.equal(s.statusCode, 200);
    assert.equal(s.body.serials.unavailable, true);
    assert.match(s.body.serials.reason, /채우지 못했습니다/);
    assert.ok(s.body.stale.some((x) => x.key === 'gone-host.example'), '주소 · 태그 관리는 막지 않는다');
    const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'gone-host.example' }, { kind: 's', key: 'krx1234' }] });
    assert.equal(f.statusCode, 503);
    assert.equal(f.body.code, 'maskUnavailable');
    const after = await seenOf();
    assert.ok(after.body.stale.some((x) => x.key === 'gone-host.example'), '시리얼을 못 지우면 주소도 지우지 않는다(한쪽만 지운 채 답하지 않는다)');
    // 시리얼이 없는 지우기는 그대로 된다
    const h = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'gone-host.example' }] });
    assert.equal(h.statusCode, 200); assert.equal(h.body.removed, 1);
  } finally { R._holdSeenForTest(false); }
  const s2 = await seenOf();
  assert.ok(s2.body.serials && !s2.body.serials.unavailable, '놓으면 다시 채워 목록에 싣는다');
});

test('R33S-1 ④ 종류 · 키 걸러내기 — 모르는 종류 · 빈 키 · 긴 키는 버린다', async () => {
  const f = await op({ op: 'mask.forget', items: [{ kind: 'x', key: 'krx1234' }, { kind: 's', key: '' }, { kind: 's', key: 'k'.repeat(256) }] });
  assert.equal(f.statusCode, 400, JSON.stringify(f.body));
  const db = await R.openRackDb();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rack_serial_seen WHERE key = 'krx1234'").get().n, 1);
});

test('R33S-1 ⑤ 주소 · 태그를 지운 뒤 원장 시리얼에서 멈추면 — 일부만 지웠다고 답하고(지우지 않았다 아님) 지운 몫을 감사에 남긴다', async () => {
  await R.maskAbsorb(['partial-host.example'], []);
  const before = A.auditEntriesWithAction('rack.mask.forget').length;
  R._faultSerialForgetOnceForTest(new R.MaskUnavailable('원장을 다시 여는 중입니다.'));
  const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'partial-host.example' }, { kind: 's', key: 'krx1234' }] });
  assert.equal(f.statusCode, 503);
  assert.equal(f.body.code, 'maskPartial');
  assert.equal(f.body.removed, 1);
  assert.match(f.body.reason, /^주소 · 태그 1건은 지웠지만 원장 시리얼 기록은 지우지 못했습니다 — 원장을 다시 여는 중입니다\./);
  assert.ok(!f.body.reason.includes('지우지 않았습니다'), '지운 것을 지우지 않았다고 하지 않는다');
  const au = A.auditEntriesWithAction('rack.mask.forget');
  assert.equal(au.length, before + 1, '지운 몫은 감사에 남는다');
  assert.match(au[au.length - 1].detail, /^1건\(주소 1 · 태그 0 · 원장 시리얼 0 — 원장 시리얼은 지우지 못함\) · 지금 등록부에 있어 건너뜀 0$/);   // 35회차: 건너뜀도 남긴다
  const s = await seenOf();
  assert.ok(!s.body.stale.some((x) => x.key === 'partial-host.example'), '주소는 지워졌다');
  assert.ok(s.body.serials.stale.some((x) => x.key === 'krx1234'), '원장 시리얼은 남았다');
  // 주소 · 태그를 하나도 지우지 않았으면 그대로 '지우지 않았습니다'
  R._faultSerialForgetOnceForTest(new R.MaskUnavailable('원장을 다시 여는 중입니다.'));
  const g = await op({ op: 'mask.forget', items: [{ kind: 's', key: 'krx1234' }] });
  assert.equal(g.statusCode, 503); assert.equal(g.body.code, 'maskUnavailable');
  assert.match(g.body.reason, /기록은 지우지 않았습니다\.$/);
  assert.equal(A.auditEntriesWithAction('rack.mask.forget').length, before + 1);
});

test('R33S-1 ⑥ 기록이 여러 쪽(2,000행)에 걸쳐도 — 법인을 합치고 · 값 순 · 상한만큼 · 전체 수는 따로', async () => {
  const db = await R.openRackDb();
  const ins = db.prepare('INSERT OR IGNORE INTO rack_serial_seen (corp_id, key) VALUES (?, ?)');
  const k = (i) => `pg${String(i).padStart(4, '0')}`;
  db.exec('BEGIN');
  for (let i = 0; i < 2500; i += 1) ins.run('kr', k(i));
  for (let i = 400; i < 2500; i += 1) ins.run('us', k(i));   // 쪽 경계를 넘어 두 법인에 같은 키
  ins.run('us', 'aa0001');   // 뒤 법인에만 있고 값으로는 앞 — 읽은 순서(법인 → 값)가 아니라 값 순으로 세운다
  db.exec('COMMIT');
  try {
    const all = await R.serialSeenStale({ limit: 100000 });
    const pg = all.stale.filter((x) => x.key.startsWith('pg'));
    assert.equal(pg.length, 2500, '쪽을 넘어도 빠짐 · 겹침 없이');
    assert.deepEqual(pg.find((x) => x.key === k(10)).corps, ['kr']);
    assert.deepEqual(pg.find((x) => x.key === k(2499)).corps, ['kr', 'us'], '다른 쪽에서 읽은 같은 키의 법인을 합친다');
    assert.equal(all.stale[0].key, 'aa0001');
    assert.deepEqual(all.stale.map((x) => x.key), [...all.stale.map((x) => x.key)].sort(), '값 순');
    assert.ok(!all.stale.some((x) => x.key === 'e0075'), '지금 원장에 있는 키는 빠진다');
    assert.ok(!all.stale.some((x) => x.key === 'sva0001'));
    assert.equal(all.total, all.staleTotal + 2, '전체 수 = 후보 + 지금 원장에 있는 것(e0075 · sva0001)');
    const s = await seenOf();
    assert.equal(s.body.serials.stale.length, 1000, '응답에는 앞 1,000건만');
    assert.equal(s.body.serials.staleTotal, all.staleTotal, '전체 후보 수는 따로');
    const cut = await R.serialSeenStale({ limit: 3 });
    assert.deepEqual(cut.stale.map((x) => x.key), all.stale.slice(0, 3).map((x) => x.key));
  } finally { db.exec("DELETE FROM rack_serial_seen WHERE key LIKE 'pg%' OR key = 'aa0001'"); }
});

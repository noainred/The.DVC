// 랙 실장도 — 2026-12-04 21회차(전체 디버깅 3회차 — 반증 3축) 확정분 수정의 회귀.
//   R21S-1 받지 못한 엣지 하나가 모든 법인의 연결 · 미배치를 '못 읽음' 으로 묶었다(꺼진 엣지면 끌어오기가 실패해도 · 재시작마다) —
//          법인에 매칭된 엣지는 그 법인에만 · 매칭 없는 엣지는 전 법인(그대로) · 기록 관리(전 법인 공용 기록)는 닫힌 채 사유에 그 수집 서버 이름.
//   R21S-2 demo.accept 가 조회 범위보다 먼저 원장을 훑어 범위 계정이 404 가 걸리는 시간으로 '법인 목록에 있는 id 인가' 를 알 수 있었다 — 범위 먼저 · 원장 훑기는 전체 조회 범위만.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr21fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
const DB = path.join(tmp, 'rack.db');
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = DB; process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
const CF = (n) => path.join(tmp, n);
// 수집 서버(엣지) 하나 — us 법인에 매칭(사용자 지정 datacenterId) · 끌어오기 대상(켜짐 · 주소 있음 · 데모 아님).
const EDGE_US = { id: 'c-edge-us', name: 'edge-us-ashburn', url: 'https://edge-us.example:8443', token: 'tok', datacenter: '', datacenterId: 'us' };
const writeCollectors = (list) => fs.writeFileSync(CF('collectors.json'), JSON.stringify({ collectors: list }));
writeCollectors([EDGE_US]);

const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const colReg = await import(`${S}/collector/registry.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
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
const OP_A = U('op-a', 'operator', ['vc-a']);       // kr 만 보는 조회 계정
const ADMIN_A = U('admin-a', 'admin', ['vc-a']);    // kr 만 보는 범위 관리자
const ADMIN_B = U('admin-b', 'admin', ['vc-b']);    // us 만 보는 범위 관리자
const VCS = ['a', 'b'].map((x) => ({ id: `vc-${x}`, name: x, status: 'ok' }));
const bumpSnap = () => { store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + Math.random(), vcenters: VCS, hosts: [], vms: [] }; };
bumpSnap();
setDataSource('live');
for (const [c, v] of [['kr', 'a'], ['us', 'b']]) { dc.addDatacenter({ id: c, name: c.toUpperCase() }); dc.setVcenterDatacenter(`vc-${v}`, c); }
registry.importServers([
  { id: 's-a', name: 'srv-a', host: 'https://idrac-a1.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVA0001', vcenterId: 'vc-a' },
  { id: 's-a2', name: 'srv-a2', host: 'https://idrac-a2.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVA0002', vcenterId: 'vc-a' },
  { id: 's-b', name: 'srv-b', host: 'https://idrac-b1.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVB0001', vcenterId: 'vc-b' },
]);
const pushEdge = () => RI.setCollectorServers(EDGE_US.id, '', RI.sanitizeRemoteServers([{ id: 'e-1', name: 'edge-srv', host: 'idrac-e1.edge.example', serviceTag: 'EDG0001' }]).servers);
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
const roomOf = (user, id) => call('GET /tools/rack/room/:id', { user, params: { id } });
/** collectors.json 을 바꾸고 등록부가 다시 읽었는지 확인한다(파일 시각으로 다시 읽는다 — 같은 초 안이면 시각을 밀어 준다). */
function setCollectors(list) {
  writeCollectors(list);
  const t = new Date(Date.now() + Math.floor(Math.random() * 100000) + 5000);
  fs.utimesSync(CF('collectors.json'), t, t);
  colReg.registryLoadError?.();
  assert.deepEqual(colReg.loadCollectors().map((c) => c.id).sort(), list.map((c) => c.id).sort(), '전제: 등록부가 새 목록을 읽었다');
}
const W = {};

test('준비 — kr(서버 s-a 놓음 · s-a2 미배치) · us(서버 s-b 미배치) · 엣지 목록 받음', async () => {
  assert.equal(isMockMode(), false, '전제: 실서비스');
  pushEdge();
  for (const c of ['kr', 'us']) {
    const site = (await okOp({ op: 'site.add', corpId: c, name: `S-${c}` })).id;
    const room = (await okOp({ op: 'room.add', siteId: site, name: `R-${c}` })).id;
    const k = await okOp({ op: 'rack.add', roomId: room, rev: 0, rack: { name: `A-${c}`, heightU: 42 } });
    W[c] = { site, room, rack: k.id, rev: k.rev };
  }
  const p = await okOp({ op: 'place.add', rackId: W.kr.rack, rev: W.kr.rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'server', label: 'web-1', serial: 'SVA0001' } });
  W.kr.rev = p.rev;
  bumpSnap();
  const v = await roomOf(ADMIN, W.kr.room);
  assert.equal(v.statusCode, 200, JSON.stringify(v.body));
  assert.ok(!('registryUnreadable' in v.body));
  assert.deepEqual(v.body.unplaced.map((x) => x.serverId), ['s-a2']);
});

// ── R21S-1 ──
test('R21S-1: us 에 매칭된 엣지를 받지 못했으면 — us 전산실만 못 읽음 · kr(무관한 법인)의 연결 · 미배치는 그대로 · 기록 관리는 닫히고 사유에 수집 서버 이름', async () => {
  RI.clearCollectorServers(EDGE_US.id);   // 재시작 직후 · 꺼진 엣지와 같은 꼴
  bumpSnap();
  try {
    const g = M.fleetSourceGaps().find((x) => x.code === 'remotePending');
    assert.ok(g && g.material, '전제: 받지 못한 엣지 = 재료 틈');
    assert.deepEqual(g.corps, ['us'], '매칭된 법인만');
    assert.deepEqual(g.edges, ['edge-us-ashburn']);
    assert.equal(M.gapAppliesTo(g, 'kr'), false);
    assert.equal(M.gapAppliesTo(g, 'us'), true);
    for (const user of [ADMIN, ADMIN_A]) {
      const kr = await roomOf(user, W.kr.room);
      assert.equal(kr.statusCode, 200, JSON.stringify(kr.body));
      assert.ok(!('registryUnreadable' in kr.body), `${user.username}: kr 은 받지 못한 us 엣지와 무관하다 — ${JSON.stringify(kr.body.registryGaps)}`);
      assert.deepEqual(kr.body.unplaced.map((x) => x.serverId), ['s-a2'], '관리자가 끌어 놓을 미배치 목록이 비지 않는다');
      assert.equal(kr.body.unplacedTotal, 1);
      assert.equal(kr.body.places.find((x) => x.label === 'web-1').linkState, 'linked');
    }
    const us = await roomOf(ADMIN, W.us.room);
    assert.equal(us.body.registryUnreadable, true, 'us 는 그 법인 엣지 목록 없이 단정하지 않는다');
    assert.ok(us.body.registryGaps.some((x) => x.includes('아직 받지 못함')), JSON.stringify(us.body.registryGaps));
    assert.equal(us.body.unplacedTotal, null);
    assert.deepEqual(us.body.unplaced, []);
    assert.ok(!JSON.stringify(us.body).includes('edge-us-ashburn'), '전산실 응답(조회 계정도 받는 꼴)에는 수집 서버 이름을 싣지 않는다');
    // 기록 관리(전 법인 공용 기록)는 법인을 가리지 않고 닫힌다 — 사유에 어느 수집 서버인지 · 할 일
    const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
    assert.equal(seen.statusCode, 503, JSON.stringify(seen.body).slice(0, 300));
    assert.equal(seen.body.code, 'registryUnreadable');
    assert.match(seen.body.reason, /받지 못한 수집 서버: edge-us-ashburn/);
    assert.match(seen.body.reason, /쓰지 않는 수집 서버면 끄세요/);
    const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'idrac-e1.edge.example' }] });
    assert.equal(f.statusCode, 503, JSON.stringify(f.body));
    assert.match(f.body.reason, /edge-us-ashburn/);
    assert.match(f.body.reason, /기록은 지우지 않았습니다/);
  } finally { pushEdge(); bumpSnap(); }
  assert.equal((await call('GET /tools/rack/mask-seen', { user: ADMIN })).statusCode, 200, '받으면 다시 연다');
  assert.ok(!('registryUnreadable' in (await roomOf(ADMIN, W.us.room)).body));
});

test('R21S-1: 법인에 매칭되지 않은 엣지를 받지 못했으면 — 그 서버가 어느 법인일지 모르므로 모든 법인이 못 읽음(예전 그대로)', async () => {
  const unmapped = { ...EDGE_US, id: 'c-edge-x', name: 'edge-unmapped', datacenterId: '' };
  setCollectors([EDGE_US, unmapped]);
  bumpSnap();
  try {
    const g = M.fleetSourceGaps().find((x) => x.code === 'remotePending');
    assert.ok(g, '전제: 매칭 없는 엣지를 받지 못함');
    assert.equal(g.corps, null, '법인을 모른다 — 전 법인');
    assert.deepEqual(g.edges, ['edge-unmapped']);
    for (const room of [W.kr.room, W.us.room]) {
      const v = await roomOf(ADMIN, room);
      assert.equal(v.body.registryUnreadable, true, JSON.stringify(v.body.registryGaps));
      assert.equal(v.body.unplacedTotal, null);
    }
    const v = await roomOf(OP_A, W.kr.room);
    assert.equal(v.body.registryUnreadable, true);
    assert.ok(!JSON.stringify(v.body).includes('edge-unmapped'), '조회 계정 응답에 수집 서버 이름 없음');
    // 매칭된 엣지(받음)와 매칭 없는 엣지(못 받음)가 섞여도 법인을 모르는 쪽이 이긴다
    RI.clearCollectorServers(EDGE_US.id);
    const g2 = M.fleetSourceGaps().find((x) => x.code === 'remotePending');
    assert.equal(g2.corps, null);
    assert.deepEqual(g2.edges.sort(), ['edge-unmapped', 'edge-us-ashburn']);
    const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
    assert.match(seen.body.reason, /받지 못한 수집 서버: edge-us-ashburn, edge-unmapped|받지 못한 수집 서버: edge-unmapped, edge-us-ashburn/);
  } finally { pushEdge(); setCollectors([EDGE_US]); bumpSnap(); }
  assert.ok(!M.fleetSourceGaps().some((x) => x.code === 'remotePending'));
});

test('R21S-1: 수집 서버 목록 자체를 못 읽으면(collectors 틈) 법인을 가리지 않는다 · 사유 이름 없음', async () => {
  // fleetSourceGaps 의 collectors 틈은 corps 가 없다(어느 법인 엣지가 있는지조차 모른다)
  const g = { code: 'collectors', what: '수집 서버(엣지) 목록', material: true };
  assert.equal(M.gapAppliesTo(g, 'kr'), true);
  assert.equal(M.gapAppliesTo({ ...g, corps: [] }, 'kr'), false, '빈 법인 목록 = 어느 법인에도 닿지 않음');
  assert.equal(M.gapAppliesTo({ ...g, corps: null }, 'kr'), true);
});

// ── R21S-2 ──
test('R21S-2: demo.accept — 범위 계정의 조회 범위 밖 · 모르는 법인은 원장을 읽기 전에 404(원장을 못 여는 동안에도 404 — 읽었다면 404 가 아니다)', async () => {
  R._closeForTest();
  const bad = path.join(tmp, 'rack-dir.db');
  fs.mkdirSync(bad, { recursive: true });
  process.env.RACK_DB = bad;   // 원장 파일 자리에 디렉터리 — 원장을 읽는 순간 실패한다
  try {
    for (const corpId of ['zz-unknown', 'kr']) {
      const r = await op({ op: 'demo.accept', corpId }, ADMIN_B);
      assert.equal(r.statusCode, 404, `${corpId}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.reason, '법인을 찾지 못했습니다.');
    }
    // 대조: 전체 조회 범위 관리자의 모르는 id 는 원장이 남은 법인인지 원장을 본다(지워진 법인) — 원장을 못 열면 404 가 아니다
    const full = await op({ op: 'demo.accept', corpId: 'zz-unknown' }, ADMIN);
    assert.notEqual(full.statusCode, 404, `전제: 전체 범위의 모르는 id 는 원장을 읽는다 — ${JSON.stringify(full.body)}`);
  } finally {
    R._closeForTest();
    process.env.RACK_DB = DB;
    fs.rmSync(bad, { recursive: true, force: true });
  }
  const ok = await op({ op: 'demo.accept', corpId: 'zz-unknown' }, ADMIN);
  assert.equal(ok.statusCode, 404, '원장이 돌아오면 모르는 법인은 404');
  assert.equal((await op({ op: 'demo.accept', corpId: 'us' }, ADMIN_B)).statusCode, 200, '자기 법인은 그대로(지울 것 없음)');
});

// ── 21회차 L 축 추정 → 구조로 닫음 ── 데모 표시도 같은 한 시점 읽기(stableRead) 안에서
async function markDemo(kinds, ver) {
  const db = await R.openRackDb();
  const ins = db.prepare('INSERT OR REPLACE INTO rack_demo (kind, id, ver, sig) VALUES (?, ?, ?, ?)');
  for (const [kind, table, id] of kinds) ins.run(kind, id, ver, R.demoSigOf(kind, db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id)));
}
test('21회차: 전산실 응답 — 데모 표시를 읽기 직전에 그 법인 장비를 고치는 쓰기가 끼면 다시 읽어 장비 내용과 표시가 같은 시점(고친 이름 · 표시 없음)', async () => {
  const db = await R.openRackDb();
  const web1 = db.prepare("SELECT id FROM rack_place WHERE label = 'web-1'").get().id;
  await markDemo([['place', 'rack_place', web1]], 910001);
  const v0 = await roomOf(ADMIN, W.kr.room);
  assert.equal(v0.body.places.find((p) => p.id === web1).demo, true, '전제: 넣은 그대로면 데모');
  let fired = 0;
  RT._setBeforeDemoMarksForTest(async (out) => {
    if (fired++) return;
    assert.equal(out.places.find((p) => p.id === web1).label, 'web-1', '전제: 끼어들기 앞의 응답은 옛 이름');
    const rev = (await R.getRoom(W.kr.room)).room.rev;   // 전산실 판 번호
    const r = await op({ op: 'place.update', id: web1, rev, place: { label: 'web-1-real' } });
    assert.equal(r.statusCode, 200, `끼어든 쓰기: ${JSON.stringify(r.body)}`);
  });
  let v;
  try { v = await roomOf(ADMIN, W.kr.room); } finally { RT._setBeforeDemoMarksForTest(null); }
  assert.equal(v.statusCode, 200, JSON.stringify(v.body));
  assert.ok(fired >= 2, `다시 읽었다(표시 읽기 앞 끼움 ${fired}회)`);
  const p = v.body.places.find((x) => x.id === web1);
  assert.equal(p.label, 'web-1-real', '장비 내용은 쓰기 뒤');
  assert.equal(p.demo, undefined, '표시도 쓰기 뒤(고쳤으면 데모가 아니다) — 옛 내용 + 새 판정이 섞이지 않는다');
  // 엑셀도 같은 길(roomView)을 탄다
  const x = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN, params: { id: W.kr.room } });
  assert.equal(x.statusCode, 200, JSON.stringify(x.body));
});

test('21회차: 목록 응답 — 데모 표시를 읽기 직전에 그 법인 데이터센터 이름을 고치는 쓰기가 끼면 다시 읽어 이름과 표시가 같은 시점', async () => {
  await markDemo([['site', 'rack_site', W.kr.site]], 910002);
  const treeOf = async () => { const r = await call('GET /tools/rack', { user: ADMIN }); assert.equal(r.statusCode, 200, JSON.stringify(r.body)); return r.body; };
  const t0 = await treeOf();
  assert.equal(t0.sites.find((x) => x.id === W.kr.site).demo, true, '전제: 넣은 그대로면 데모');
  let fired = 0;
  RT._setBeforeDemoMarksForTest(async (what) => {
    if (what !== 'tree' || fired++) return;
    assert.equal((await op({ op: 'site.rename', id: W.kr.site, name: 'S-kr-real' })).statusCode, 200);
  });
  let t;
  try { t = await treeOf(); } finally { RT._setBeforeDemoMarksForTest(null); }
  assert.ok(fired >= 2, `다시 읽었다(${fired}회)`);
  const site = t.sites.find((x) => x.id === W.kr.site);
  assert.equal(site.name, 'S-kr-real');
  assert.equal(site.demo, undefined, '이름을 고쳤으면 데모가 아니다 — 옛 이름 + 새 판정이 섞이지 않는다');
  assert.ok(!t.demoLeft.some((x) => x.corpId === 'kr' && x.sites), JSON.stringify(t.demoLeft));
});

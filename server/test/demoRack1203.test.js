import './_isolateConfig.js';
// 랙 실장도 데모(mock) 원장(2026-12-03 사용자 요청 'mock 데이터 빠졌는데 추가해줘' · 선택 '시연 규모 전부') — `mock/demo/rack.js` · `rack/db.js demoSeed*` · `demoPurge`.
//   고정하는 것: ① 준비(목 vCenter 스냅샷 · 법인 할당 · 등록부의 데모 서버) 전이면 아무것도 하지 않는다 — 원장 파일도 만들지 않는다(가짜 스냅샷을 쓰는 랙 시험 전부가 여기서 끝난다)
//   ② 실패가 이어지면 상한에서 멈춘다 ③ 넣은 원장의 모양(법인 30 · 서버는 등록부 태그로 · 미배치 · 반납 대기 · 시리얼 미기재 · 판 하나) — 원장 규칙(겹침 · 시리얼 고유)을 지킨다
//   ④ 라우트가 같은 법인 판정(`serverCorpOf`)으로 잇는다 · 조회 계정 가림 ⑤ 한 번 끝나면 다시 넣지 않는다 · 중단은 남은 법인만 · 사람이 쓴 원장이면 넣지 않는다
//   ⑥ 실서비스 정리는 사람 손이 닿지 않은 법인만 · 데이터 소스를 모르거나 원장 파일이 없으면 아무것도 하지 않는다 ⑦ 엣지(EDGE_ALL · CENTRAL_URL)에는 넣지 않는다 ⑧ 조회 라우트 배선.
//   반증(2026-12-03) 반영: D1 남긴 법인은 정리 전후 원장(데이터센터 · 전산실 · 랙 · 장비 · 이력 · 판 · 시리얼 기록)이 같다 · D2 사람이 만들었다 지운 법인(판 · 이력만)에는 넣지 않는다 ·
//   D3 넣는 중 데이터 소스가 바뀌면 멈추고 정리는 진행 중인 넣기를 기다린다 · D4 SAN 스위치는 머리만(planSanHeads = planSanDemo 의 머리) · D7 CENTRAL_URL 엣지.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'demorack1203-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.DB_DIR = tmp; process.env.DATA_SOURCE = 'mock';
const DB1 = path.join(tmp, 'rack.db');
process.env.RACK_DB = DB1; process.env.RACK_SELF_CHECK = '1';   // 조각 캐시 · 키 색인을 원장 훑기와 매번 대조(다르면 던진다)

const { generateSnapshot } = await import(`${S}/mock/generator.js`);
const { store } = await import(`${S}/store.js`);
const { demoCorps } = await import(`${S}/mock/demo/pdu.js`);
const { mockIdracPollTick } = await import(`${S}/mock/seed.js`);
const IDM = await import(`${S}/mock/demo/idrac.js`);
const D = await import(`${S}/mock/demo/rack.js`);
const R = await import(`${S}/rack/db.js`);
const L = await import(`${S}/rack/layout.js`);
const M = await import(`${S}/rack/material.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const reg = await import(`${S}/idrac/registry.js`);
const dcs = await import(`${S}/datacenter/store.js`);
const { config } = await import(`${S}/config.js`);
const { setDataSource } = await import(`${S}/runtime-settings.js`);
after(() => R._closeForTest());

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {}, set() { return this; }, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role) => ({ username: name, role, scope: { vcenters: [], regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin');
const OP = U('op', 'operator');   // 전체 범위 · 관리자 아님(가림 판본)

const SNAP = generateSnapshot();
/** 원장 파일의 데모 표시 행 수(종류별) — 정리가 장비 표시까지 지우는지 본다(원장 함수는 남은 장비와 이은 수만 센다). */
async function demoRows(file) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try { return Object.fromEntries(db.prepare('SELECT kind, COUNT(*) AS n FROM rack_demo GROUP BY kind').all().map((r) => [r.kind, Number(r.n)])); } finally { db.close(); }
}
store.snapshot = { ...SNAP, initial: false, generatedAt: Date.now() };

/** 원장을 바꿔 연다(파일 · 데모 상태를 처음부터). */
function useLedger(file) { R._closeForTest(); M._dropIndexForTest?.(); M._resetAbsorbForTest?.(); process.env.RACK_DB = file; D._resetRackDemoForTest(); }
/** 등록부의 데모 서버 중 넣을 수 있는 것(태그를 쓸 수 있고 법인이 있다) — 넣기와 같은 판정. */
function demoRegistryServers() {
  const assign = dcs.getDatacenterAssign() || {};
  return reg.loadRegistry().filter((s) => String(s?.id || '').startsWith('mock-') && M.usableTag(M.cleanTag(String(s.serviceTag || ''))) && L.serverCorpOf(s, assign));
}
/** 그 원장의 전산실 전부를 관리자로 조회한다(라우트 그대로). */
async function allRooms(user = ADMIN) {
  const t = await R.listTree(null);
  const corpOfSite = new Map(t.sites.map((s) => [s.id, s.corpId]));
  const out = [];
  for (const m of t.rooms) {
    const r = await call('GET /tools/rack/room/:id', { user, params: { id: m.id } });
    assert.equal(r.statusCode, 200, JSON.stringify(r.body).slice(0, 300));
    out.push({ corpId: corpOfSite.get(m.siteId), room: m, body: r.body });
  }
  return out;
}

/** 법인 하나의 원장 전부(라우트 · 원장 함수로 읽은 값 — 정리 전후 대조용). 연결 상태처럼 등록부에서 오는 값은 빼고 원장에 든 것만. */
async function corpLedger(corpId) {
  const t = await R.listTree(new Set([corpId]));
  const rooms = [];
  for (const m of t.rooms) {
    const r = await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: m.id } });
    assert.equal(r.statusCode, 200);
    rooms.push({
      id: m.id, name: m.name, rev: r.body.rev,
      racks: r.body.racks.map((k) => [k.id, k.name, k.typeId, k.heightU]),
      places: r.body.places.map((x) => [x.id, x.rackId, x.uStart, x.uSize, x.kind, x.serial, x.label, x.note || '']),
      logs: (r.body.logs || []).map((l) => [l.ts, l.action, l.detail]),
    });
  }
  return { sites: t.sites.map((x) => [x.id, x.name]), rooms, versions: (await R.listVersions(corpId)).map((v) => [v.id, v.action ?? '', v.detail ?? '']), serials: [...(await R.corpSerials(corpId))].sort() };
}

test('serverCorpOf: 서버의 법인 > 그 vCenter 의 법인 할당(vcenterId → mappedVcenterId) > 없음', () => {
  const assign = { 'vc-1': 'kr', 'vc-2': 'pl' };
  assert.equal(L.serverCorpOf({ datacenterId: 'us', vcenterId: 'vc-1' }, assign), 'us');
  assert.equal(L.serverCorpOf({ vcenterId: 'vc-1' }, assign), 'kr');
  assert.equal(L.serverCorpOf({ mappedVcenterId: 'vc-2' }, assign), 'pl');
  assert.equal(L.serverCorpOf({ vcenterId: 'vc-9' }, assign), '');
  assert.equal(L.serverCorpOf(null, assign), '');
  assert.equal(L.serverCorpOf({ vcenterId: 'vc-1' }, null), '');
});

test('① 준비 전(가짜 스냅샷 · 법인 할당 전 · 등록부 전)이면 대기만 — 원장 파일을 만들지 않는다', async () => {
  D._resetRackDemoForTest();
  assert.deepEqual(await D.ensureRackDemo({ snapshot: { vcenters: [{ id: 'vc-a', name: 'a' }], hosts: [] } }), { pending: 'snapshot' }, '목 vCenter 가 아니면(랙 시험의 가짜 스냅샷) 대기');
  assert.deepEqual(await D.ensureRackDemo({ snapshot: SNAP }), { pending: 'corps' });
  await demoCorps(SNAP);
  assert.deepEqual(await D.ensureRackDemo({ snapshot: SNAP }), { pending: 'registry' });
  assert.equal(fs.existsSync(DB1), false, '대기 중에는 원장을 열지 않는다');
  // 데모 등록부(ESXi · 베어메탈 · 법인 연결 — mock 폴러가 하는 순서)
  await mockIdracPollTick(SNAP);
  await IDM.ensureBareMetalSeed(SNAP);
  await IDM.linkDemoServerDatacenters();
  assert.ok(demoRegistryServers().length >= 1000, `등록부 데모 서버 ${demoRegistryServers().length}대`);
});

test('② 넣기 실패가 이어지면 상한에서 멈춘다(조회마다 재료를 다시 모으며 경고하지 않게) — 원장은 그대로', async () => {
  D._resetRackDemoForTest();
  const bad = { ...SNAP, hosts: {} };   // 재료 모으기에서 던진다(준비 확인은 통과)
  const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
  try {
    for (let i = 1; i <= D.RACK_DEMO_MAX_FAILS; i++) {
      const r = await D.ensureRackDemo({ snapshot: bad });
      assert.ok(r.error, JSON.stringify(r)); assert.equal(r.fails, i);
    }
    const again = await D.ensureRackDemo({ snapshot: bad });
    assert.equal(again.fails, D.RACK_DEMO_MAX_FAILS, '상한 뒤에는 다시 시도하지 않는다');
  } finally { console.warn = ow; }
  assert.equal(warns.filter((w) => w.includes('랙 실장도 데모 원장을 넣지 못했습니다')).length, D.RACK_DEMO_MAX_FAILS);
  const st = await R.demoSeedState();
  assert.equal(st.flag, 0); assert.equal(st.untouched, true); assert.equal(st.corps.size, 0);
});

let SEED = null;
test('③ 넣기: 법인 30곳 · 등록부 데모 서버는 놓이거나 미배치 · 법인마다 판 하나 · 원장 표식', async () => {
  D._resetRackDemoForTest();
  const mark0 = R.ledgerMark();
  const logs = []; const ol = console.log; console.log = (m) => logs.push(String(m));
  try { SEED = await D.ensureRackDemo({ snapshot: SNAP }); } finally { console.log = ol; }
  assert.equal(SEED.seeded, true, JSON.stringify(SEED));
  assert.equal(SEED.corps, 30); assert.equal(SEED.skippedCorps, 0);
  assert.ok(logs.some((l) => l.includes('[mock] 랙 실장도 데모 원장')));
  const servers = demoRegistryServers();
  // 놓인 서버(시리얼 있는 것) = 등록부 서버 중 놓인 것 + 법인마다 반납 대기 1대(등록부에 없는 시리얼)
  assert.equal(SEED.servers - SEED.corps + SEED.unplaced, servers.length, '등록부의 데모 서버는 하나도 빠지지 않고 놓이거나 미배치');
  assert.ok(SEED.unplaced >= 1 && SEED.unplaced <= servers.length * 0.06, `미배치 ${SEED.unplaced}대`);
  const st = await R.demoSeedState();
  assert.equal(st.flag, 2); assert.equal(st.corps.size, 30);
  const t = await R.listTree(null);
  const corps = [...new Set(t.sites.map((s) => s.corpId))];
  assert.equal(corps.length, 30);
  // 표식은 법인마다 — 전 법인 표식은 랙 종류를 넣는 시작 한 번만(법인 넣기가 전 법인 표식을 올리면 넣는 동안 모든 조회가 다시 읽는다)
  assert.equal(R.ledgerMark().all - mark0.all, 1, '전 법인 표식은 시작(랙 종류) 한 번');
  for (const c of corps) {
    assert.ok(R.ledgerChanged(mark0, [c]), `${c} 원장 표식이 올라간다(읽기 도중의 넣기를 stableRead 가 본다)`);
    assert.equal(R.ledgerMark().corp.get(c) - (mark0.corp.get(c) || 0), 1, `${c} 법인 표식 한 번(트랜잭션 하나)`);
    const n = t.sites.filter((s) => s.corpId === c).length;
    assert.ok(n === 1 || n === 2, `${c} 데이터센터 ${n}곳`);
    const v = await R.listVersions(c);
    assert.equal(v.length, 1, `${c} 판 ${v.length}개`); assert.equal(v[0].action, 'demo.seed');
  }
  const types = await R.listTypes();
  assert.deepEqual(types.map((x) => x.name).sort(), D.DEMO_RACK_TYPES.map((x) => x.name).sort());
});

test('④ 원장 모양 · 연결 상태(라우트): 겹침 없음 · 중복 0 · 반납 대기 = 미연결 · 시리얼 미기재 · 미배치 수가 넣기와 같다', async () => {
  const rooms = await allRooms();
  const count = { linked: 0, 'not-found': 0, 'no-serial': 0, dup: 0, 'n/a': 0 };
  const unplacedByCorp = new Map();
  const keysByCorp = new Map();
  let empties = 0; let blanks = 0; let notes = 0; let extras = 0;
  for (const { corpId, body } of rooms) {
    unplacedByCorp.set(corpId, body.unplacedTotal);
    for (const k of body.racks) {
      const ps = body.places.filter((p) => p.rackId === k.id);
      if (!ps.length) empties += 1;
      const placed = [];
      for (const p of ps) { assert.equal(L.placementIssue(k, placed, p), null, `${k.name} ${p.label}`); placed.push(p); }
    }
    for (const p of body.places) {
      count[p.linkState] += 1;
      assert.equal(p.serialDupWith, undefined, '겹친 시리얼 없음');
      if (p.opW == null) blanks += 1;
      if (p.note) notes += 1;
      if ((p.extraSerials || []).length) extras += 1;
      if (!keysByCorp.has(corpId)) keysByCorp.set(corpId, new Set());
      for (const s of [p.serial, ...(p.extraSerials || [])].filter(Boolean)) {
        const key = L.serialKeyOf(s);
        assert.ok(!keysByCorp.get(corpId).has(key), `${corpId} 시리얼 ${s} 겹침`);
        keysByCorp.get(corpId).add(key);
      }
    }
  }
  assert.equal(count.dup, 0);
  assert.equal(count['not-found'], SEED.corps, '법인마다 반납 대기 1대(등록부에 없는 시리얼)');
  assert.equal(count.linked, SEED.servers - SEED.corps, '놓인 등록부 서버는 모두 연결됨');
  assert.ok(count['no-serial'] >= 5 && count['no-serial'] <= SEED.corps, `시리얼 미기재 ${count['no-serial']}대`);
  assert.equal(count.linked + count['not-found'] + count['no-serial'] + count['n/a'], SEED.places);
  const unplaced = [...unplacedByCorp.values()].reduce((a, b) => a + b, 0);
  assert.equal(unplaced, SEED.unplaced, '라우트의 미배치(같은 법인 판정 serverCorpOf) = 넣기의 미배치');
  assert.ok(empties >= 1, '빈 예비 랙'); assert.ok(blanks >= 1, '운전 전력을 비운 장비'); assert.ok(notes >= 1, '메모'); assert.ok(extras >= 1, '추가 시리얼(섀시 · 노드)');
});

test('⑤ 조회 계정: iDRAC 주소를 적은 이름은 가려 보이고 미배치 목록은 대수만', async () => {
  const admin = await allRooms(ADMIN);
  const hit = admin.flatMap((r) => r.body.places.map((p) => ({ r, p }))).filter((x) => /\(iDRAC /.test(x.p.label));
  assert.equal(new Set(hit.map((x) => x.r.corpId)).size, SEED.corps, '법인마다 1대');
  const { r, p } = hit[0];
  const ip = /\(iDRAC ([^)]+)\)/.exec(p.label)[1];
  assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);
  const v = await call('GET /tools/rack/room/:id', { user: OP, params: { id: r.room.id } });
  assert.equal(v.statusCode, 200);
  const vp = v.body.places.find((x) => x.id === p.id);
  assert.ok(vp, '같은 장비'); assert.ok(!vp.label.includes(ip), `조회 계정 이름에 주소가 보인다: ${vp.label}`);
  assert.deepEqual(v.body.unplaced, []); assert.equal(v.body.unplacedListed, false);
  assert.equal(v.body.unplacedTotal, r.body.unplacedTotal);
  assert.ok(v.body.places.every((x) => !x.note), '메모는 관리자 전용');
});

test('⑥ 한 번 끝나면 다시 넣지 않는다(상태 2) — 다시 불러도 · 새 프로세스여도', async () => {
  D._resetRackDemoForTest();
  assert.deepEqual(await D.ensureRackDemo({ snapshot: SNAP }), { skipped: 'done' });
  R._closeForTest(); D._resetRackDemoForTest();
  assert.deepEqual(await D.ensureRackDemo({ snapshot: SNAP }), { skipped: 'done' }, '다시 연 원장도');
  assert.equal((await R.listTree(null)).sites.length, SEED.sites);
});

test('⑦ 중단된 넣기(상태 1)는 남은 법인만 이어서 — 이미 넣은 법인 · 그 사이 사람이 원장을 만든 법인은 건드리지 않는다', async () => {
  useLedger(path.join(tmp, 'rack-resume.db'));
  const types = await R.demoSeedBegin({ types: D.DEMO_RACK_TYPES });
  assert.ok(types.ok);
  const [x, y, z] = dcs.listDatacenters().map((d) => d.id);
  // x: 중단 전에 넣은 법인(데모 표시만 있고 원장은 비었다 — 사람이 데모 원장을 지운 꼴) · y: 그 사이 사람이 만든 데이터센터
  // z(반증 D2 — 재현): 그 사이 사람이 데이터센터를 만들었다 지운 법인 — 데이터센터는 없고 판 · 이력만 있다. 넣으면 실서비스 정리가 그 사람의 판 · 이력까지 지웠다.
  assert.ok((await R.demoSeedCorp({ corpId: x, detail: '중단 전에 넣은 법인', sites: [] })).ok);
  await R.addSite({ corpId: y, name: '사람이 만든 센터', user: 'admin' });
  const zs = await R.addSite({ corpId: z, name: '만들었다 지운 센터', user: 'admin' });
  await R.removeSite({ id: zs.id, user: 'admin' });
  const zBefore = await R.listVersions(z);
  assert.ok(zBefore.length >= 1, '전제: z 에 사람의 판이 있다');
  const r = await D.ensureRackDemo({ snapshot: SNAP });
  assert.equal(r.seeded, true); assert.equal(r.corps, 27); assert.equal(r.skippedCorps, 3);
  const t = await R.listTree(null);
  assert.deepEqual(t.sites.filter((s) => s.corpId === x), [], '데모 표시가 있는 법인은 다시 넣지 않는다');
  assert.deepEqual(t.sites.filter((s) => s.corpId === y).map((s) => s.name), ['사람이 만든 센터'], '원장이 있는 법인은 그대로');
  assert.deepEqual(t.sites.filter((s) => s.corpId === z), [], '판 · 이력이 있는 법인(만들었다 지움)에도 넣지 않는다');
  assert.deepEqual(await R.listVersions(z), zBefore, 'z 의 판은 그대로');
  assert.equal((await R.demoSeedCorp({ corpId: z, sites: [] })).skipped ?? 'x', 'not-started', '끝난 뒤에는 넣지 않는다(상태 2)');
  assert.equal((await R.demoSeedState()).flag, 2);
  assert.equal((await R.listTypes()).length, 3, '랙 종류를 다시 만들지 않는다');
});

test('⑧ 사람이 쓴 원장(상태 0 · 데이터센터 하나)이면 넣지 않는다', async () => {
  useLedger(path.join(tmp, 'rack-human.db'));
  const corpId = dcs.listDatacenters()[0].id;
  await R.addSite({ corpId, name: '사람이 만든 센터', user: 'admin' });
  assert.deepEqual(await D.ensureRackDemo({ snapshot: SNAP }), { skipped: 'not-empty' });
  assert.deepEqual((await R.listTree(null)).sites.map((s) => s.name), ['사람이 만든 센터']);
  assert.equal((await R.demoSeedState()).flag, 0);
  assert.equal((await R.listTypes()).length, 0);
  // 랙 종류만 만든 원장도 '쓴 원장'
  useLedger(path.join(tmp, 'rack-type.db'));
  await R.addType({ name: '사람 랙', heightU: 45, widthMm: null, depthMm: null });
  assert.deepEqual(await D.ensureRackDemo({ snapshot: SNAP }), { skipped: 'not-empty' });
});

test('⑨ 엣지(EDGE_ALL)에는 넣지 않는다 · mock 아니면 넣지 않는다', async () => {
  useLedger(path.join(tmp, 'rack-edge.db'));
  const was = config.edgeAll;
  config.edgeAll = true;
  try { assert.equal(await D.ensureRackDemo({ snapshot: SNAP }), null); } finally { config.edgeAll = was; }
  assert.equal(fs.existsSync(path.join(tmp, 'rack-edge.db')), false);
  // 반증 D7: EDGE_ALL 없이 CENTRAL_URL 만 둔 엣지(다른 모듈의 엣지 판정 — `bareos/service.js isEdgeNode`)
  const cu = config.agent.centralUrl;
  config.agent.centralUrl = 'https://central.example';
  try { D._resetRackDemoForTest(); assert.equal(await D.ensureRackDemo({ snapshot: SNAP }), null); } finally { config.agent.centralUrl = cu; }
  assert.equal(fs.existsSync(path.join(tmp, 'rack-edge.db')), false);
  setDataSource('live');
  try { D._resetRackDemoForTest(); assert.equal(await D.ensureRackDemo({ snapshot: SNAP }), null); } finally { setDataSource('mock'); }
  assert.equal(fs.existsSync(path.join(tmp, 'rack-edge.db')), false);
});

test('⑩ 실서비스 정리: 데이터 소스를 모르거나 · 원장 파일이 없거나 · mock 이면 아무것도 하지 않는다', async () => {
  useLedger(path.join(tmp, 'rack-none.db'));
  assert.equal(await D.purgeRackDemoIfLive({ mock: false, sourceUnread: () => null }), null);
  assert.equal(fs.existsSync(path.join(tmp, 'rack-none.db')), false, '원장 파일을 만들지 않는다(엣지 · 랙을 쓰지 않는 설치본)');
  useLedger(DB1);
  const before = (await R.listTree(null)).sites.length;
  assert.equal(await D.purgeRackDemoIfLive({ mock: false, sourceUnread: () => ({ readError: true, code: 'EACCES' }) }), null);
  assert.equal(await D.purgeRackDemoIfLive({ mock: true, sourceUnread: () => null }), null);
  assert.equal(await D.purgeRackDemoIfLive({ mock: false, sourceUnread: () => { throw new Error('x'); } }), null);
  assert.equal((await R.listTree(null)).sites.length, before);
});

test('⑪ 실서비스 정리: 사람 손이 닿은 법인 · 그 법인이 쓰는 랙 종류는 남기고 나머지 데모 원장만 걷어 낸다(감사 · 표식)', async () => {
  useLedger(DB1);
  const t = await R.listTree(null);
  const room = t.rooms[0];
  const kept = t.sites.find((s) => s.id === room.siteId).corpId;
  const rv = await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: room.id } });
  // 사람 손: 연결된 서버 한 대를 뺀다 — 그 시리얼은 '한 번이라도 원장에 있었던 시리얼'(가림 재료)로 남아야 한다(넣기가 seeSerials 를 같은 트랜잭션에)
  const gone = rv.body.places.find((p) => p.linkState === 'linked');
  const w = await call('POST /tools/rack/op', { user: ADMIN, body: { op: 'place.remove', id: gone.id, rev: rv.body.rev } });
  assert.equal(w.statusCode, 200, JSON.stringify(w.body));
  assert.ok((await R.corpSerials(kept)).includes(L.serialKeyOf(gone.serial)), '뺀 데모 서버의 시리얼도 가림 재료로 남는다');
  const keptBefore = await corpLedger(kept);
  assert.ok(keptBefore.rooms.length >= 1 && keptBefore.rooms.every((m) => m.racks.length && m.places.length && m.logs.length), '전제: 남길 법인에 랙 · 장비 · 이력이 있다');
  const mark0 = R.ledgerMark();
  const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
  let out;
  try { out = await D.purgeRackDemoIfLive({ mock: false, sourceUnread: () => null }); } finally { console.warn = ow; }
  assert.equal(out.corps, SEED.corps - 1); assert.equal(out.skippedCorps, 1);
  assert.ok(warns.some((x) => x.includes('랙 실장도 데모 원장을 걷어 냈습니다')));
  const after1 = await R.listTree(null);
  assert.deepEqual([...new Set(after1.sites.map((s) => s.corpId))], [kept], '사람 손이 닿은 법인만 남는다');
  for (const c of new Set(t.sites.map((s) => s.corpId))) {
    if (c === kept) continue;
    assert.equal((await R.listVersions(c)).length, 0, `${c} 판도 지운다`);
    assert.deepEqual(await R.corpSerials(c), [], `${c} 시리얼 기록(rack_serial_seen)도 지운다`);
    assert.ok(R.ledgerChanged(mark0, [c]), `${c} 원장 표식`);
  }
  assert.ok((await R.listVersions(kept)).length >= 2, '남긴 법인의 판 · 이력은 그대로');
  // 반증 D1: 남긴 법인은 원장 전부(데이터센터 · 전산실 · 랙 · 장비 · 이력 · 판 · 시리얼 기록)가 정리 전과 같다(정리가 그 법인 것을 지우고 '닿음' 을 나중에 보면 잡힌다)
  assert.deepEqual(await corpLedger(kept), keptBefore, '남긴 법인의 원장은 정리 전과 같다');
  // 반증 D5: 남긴 법인에는 데모 장비가 섞여 있다 — 몇 대인지 화면이 밝힌다(넣은 장비 − 사람이 뺀 1대). 장비 표시는 그 법인 것만 남는다.
  const keptPlaces = keptBefore.rooms.reduce((a, m) => a + m.places.length, 0);
  assert.deepEqual([...(await R.demoLeftByCorp())], [[kept, keptPlaces]], '남긴 법인의 데모 장비 = 지금 그 법인 장비(전부 데모가 넣은 것)');
  // 19회차 L19-1: 표시는 데이터센터 · 전산실 · 랙 · 장비 모두(서명과 함께) — 정리한 법인 것은 모두 지우고, 남긴 법인 것만 남는다.
  //   20회차(R20 데모 재설계): 랙 종류는 전 법인 공용이라 데모 표시를 두지 않는다 — 정리는 쓰는 랙이 남아도 종류 표시를 지운다('type-kept' 없음).
  const keptRacks = keptBefore.rooms.reduce((a, m) => a + m.racks.length, 0);
  const keptSites = new Set((await R.listTree(new Set([kept]))).rooms.map((m) => m.siteId)).size;
  assert.deepEqual(await demoRows(DB1), { place: keptPlaces + 1, rack: keptRacks, room: keptBefore.rooms.length, site: keptSites },
    '정리한 법인의 표시는 지운다(남긴 법인 것만 — 뺀 장비의 표시 1행은 세지 않을 뿐 남는다)');
  const LEFT = (places) => [{ corpId: kept, places, racks: keptRacks, rooms: keptBefore.rooms.length, sites: keptSites }];
  setDataSource('live');
  try {
    const tr = await call('GET /tools/rack', { user: OP });
    assert.equal(tr.statusCode, 200);
    assert.deepEqual(tr.body.demoLeft, LEFT(keptPlaces), '실서비스 목록 조회가 남은 데모 자료(장비 · 랙 · 전산실 · 데이터센터)를 법인별 대수로 알린다');
    // 19회차 L19-1: 데모인 데이터센터 · 전산실 · 랙 종류에 표시(목록에 든 것만)
    assert.equal(tr.body.sites.filter((x) => x.demo === true).length, keptSites, '데모 데이터센터 표시');
    assert.equal(tr.body.rooms.filter((x) => x.demo === true).length, keptBefore.rooms.length, '데모 전산실 표시');
    assert.equal(tr.body.types.filter((x) => x.demo === true).length, 0, '랙 종류는 데모 표시가 없다(20회차 — 전 법인 공용)');
    assert.ok(!JSON.stringify(tr.body.demoLeft).includes(gone.serial), '대수만(시리얼 · 이름을 싣지 않는다)');
    // 범위 계정: 남긴 법인이 범위 밖이면 그 법인의 대수도 싣지 않는다(보이는 법인만)
    const assign = dcs.getDatacenterAssign() || {};
    const otherVc = Object.keys(assign).find((vc) => assign[vc] && assign[vc] !== kept);
    const SC = { username: 'sc', role: 'operator', scope: { vcenters: [otherVc], regions: [], writeVcenters: [] } };
    const ts = await call('GET /tools/rack', { user: SC });
    assert.equal(ts.statusCode, 200);
    assert.ok(ts.body.corps.length >= 1 && !ts.body.corps.some((c) => c.id === kept), '전제: 범위 계정에는 남긴 법인이 안 보인다');
    assert.deepEqual(ts.body.demoLeft, [], '범위 밖 법인의 남은 데모 장비는 알리지 않는다');
    assert.ok(!ts.body.sites.some((x) => x.demo) && !ts.body.rooms.some((x) => x.demo), '범위 밖 데이터센터 · 전산실은 목록에 없다(표시도 없다)');
  } finally { setDataSource('mock'); }
  assert.deepEqual((await call('GET /tools/rack', { user: ADMIN })).body.demoLeft, [], 'mock 이면 알리지 않는다(원장 전부가 데모)');
  const usedTypes = new Set((await allRooms()).flatMap((r) => r.body.racks.map((k) => k.typeId)).filter(Boolean));
  assert.deepEqual(new Set((await R.listTypes()).map((x) => x.id)), usedTypes, '쓰는 랙 종류만 남는다');
  assert.equal(await R.demoRowsLeft(), false);
  assert.equal((await R.demoSeedState()).flag, 2, '사람 손이 닿은 법인이 있으면 상태를 남긴다(다시 mock 이어도 넣지 않는다)');
  D._resetRackDemoForTest();
  assert.equal(await D.purgeRackDemoIfLive({ mock: false, sourceUnread: () => null }), null, '두 번째는 할 일 없음');
  D._resetRackDemoForTest();
  assert.deepEqual(await D.ensureRackDemo({ snapshot: SNAP }), { skipped: 'done' });
  // 반증 2차 N1: 실서비스 전산실 조회가 데모 장비에 표시(demo)를 싣는다 — 어느 장비가 데모인지 화면이 가리킬 수 있게.
  //   사람이 이름 · 시리얼 · 모델을 고치면 사람 장비로 보고 표시를 지운다(안내 대수에서도 빠진다). 메모 · 옮기기만이면 남긴다. mock 이면 싣지 않는다.
  {
    const rid = (await R.listTree(new Set([kept]))).rooms[0].id;
    const room = async (user = OP) => { const r = await call('GET /tools/rack/room/:id', { user, params: { id: rid } }); assert.equal(r.statusCode, 200); return r.body; };
    assert.ok((await room(ADMIN)).places.every((x) => !('demo' in x)), 'mock 이면 표시를 싣지 않는다(원장 전부가 데모)');
    setDataSource('live');
    try {
      let v = await room();
      assert.ok(v.places.length >= 5, `전제: 장비 5대 이상(${v.places.length})`);
      assert.ok(v.places.every((x) => x.demo === true), '남긴 법인 장비는 전부 데모 표시');
      assert.ok(v.racks.every((x) => x.demo === true) && v.room.demo === true && v.site.demo === true, '랙 · 전산실 · 데이터센터도 데모 표시(19회차 L19-1)');
      // 원장 함수 계약: 그 전산실 장비만(다른 전산실 · 법인의 표시 id 를 섞지 않는다 — 조회마다 원장 전체 표시를 싣는 비용을 막는다)
      assert.deepEqual([...(await R.demoPlaceIdsInRoom(rid))].sort(), v.places.map((x) => x.id).sort());
      assert.equal((await R.demoPlaceIdsInRoom('no-such-room')).size, 0);
      // 옮길 수 있는 장비 하나(같은 랙 안 빈 자리 — 면과 상관없이 빈 U 로 보수적으로 찾는다)
      const rackH = new Map(v.racks.map((k) => [k.id, k.heightU]));
      let mv = null;
      for (const x of v.places) {
        const used = new Set(v.places.filter((y) => y.rackId === x.rackId && y.id !== x.id).flatMap((y) => Array.from({ length: y.uSize }, (_, i) => y.uStart + i)));
        for (let u = 1; u + x.uSize - 1 <= rackH.get(x.rackId) && !mv; u++) {
          if (u !== x.uStart && Array.from({ length: x.uSize }, (_, i) => u + i).every((k) => !used.has(k))) mv = { id: x.id, uStart: u };
        }
        if (mv) break;
      }
      assert.ok(mv, '전제: 옮길 빈 자리가 있다');
      const rest = v.places.filter((x) => x.id !== mv.id);
      const [pl, ps, pm, pn] = rest;
      let rev = v.rev;
      const op = async (id, place) => {
        const w = await call('POST /tools/rack/op', { user: ADMIN, body: { op: 'place.update', id, rev, place } });
        assert.equal(w.statusCode, 200, JSON.stringify(w.body)); assert.ok(!w.body.unchanged, '바뀐 저장'); rev = w.body.rev;
      };
      await op(pl.id, { label: `${pl.label || 'x'}-real` });
      await op(ps.id, { serial: 'HUMANFIX01' });
      await op(pm.id, { model: `${pm.model || 'm'} R2` });
      await op(pn.id, { note: '사람 메모' });
      await op(mv.id, { uStart: mv.uStart });
      v = await room();
      const demoOf = new Map(v.places.map((x) => [x.id, x.demo === true]));
      assert.deepEqual([pl.id, ps.id, pm.id].map((id) => demoOf.get(id)), [false, false, false], '이름 · 시리얼 · 모델을 고친 장비는 데모가 아니다(서명이 다르다)');
      assert.deepEqual([pn.id, mv.id].map((id) => demoOf.get(id)), [true, true], '메모 · 옮기기만 한 장비는 데모 그대로');
      assert.equal(v.places.find((x) => x.id === mv.id).uStart, mv.uStart, '전제: 옮겨졌다');
      assert.equal((await R.demoLeftByCorp()).get(kept), keptPlaces - 3, '고친 3대는 남은 데모 대수에서 빠진다');
      assert.deepEqual((await call('GET /tools/rack', { user: OP })).body.demoLeft, LEFT(keptPlaces - 3));
    } finally { setDataSource('mock'); }
  }
  // 사람이 남긴 법인의 데모 장비를 다 빼면 남은 데모 장비가 0 — 19회차 L19-1: 안내는 사라지지 않는다(데모 랙 · 전산실 · 데이터센터가 남았다 — 예전엔 장비만 세어 안내가 사라졌다)
  for (const m of (await R.listTree(new Set([kept]))).rooms) {
    let rev = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: m.id } })).body.rev;
    const ids = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: m.id } })).body.places.map((x) => x.id);
    for (const id of ids) rev = (await R.removePlace({ roomId: m.id, rev, user: 'admin', id })).rev;
  }
  assert.deepEqual([...(await R.demoLeftByCorp())], [], '데모 장비 대수에서는 법인이 빠진다');
  setDataSource('live');
  try {
    assert.deepEqual((await call('GET /tools/rack', { user: OP })).body.demoLeft, LEFT(0), '남은 데모 랙 · 전산실 · 데이터센터는 계속 알린다');
  } finally { setDataSource('mock'); }
});

test('⑫ 실서비스 정리에서 닿은 법인이 없으면 상태를 지워 — 다시 mock 이면 다시 넣는다', async () => {
  useLedger(path.join(tmp, 'rack-cycle.db'));
  const a = await D.ensureRackDemo({ snapshot: SNAP });
  assert.equal(a.seeded, true);
  D._resetRackDemoForTest();
  const p = await D.purgeRackDemoIfLive({ mock: false, sourceUnread: () => null });
  assert.equal(p.skippedCorps, 0); assert.equal(p.corps, 30); assert.equal(p.types, 3);
  const st = await R.demoSeedState();
  assert.equal(st.flag, 0); assert.equal(st.untouched, true, '판 · 이력까지 지워 빈 원장');
  assert.deepEqual(await demoRows(path.join(tmp, 'rack-cycle.db')), {}, '데모 표시(법인 · 랙 종류 · 장비)도 남지 않는다');
  D._resetRackDemoForTest();
  const b = await D.ensureRackDemo({ snapshot: SNAP });
  assert.equal(b.seeded, true); assert.equal(b.places, a.places, '결정적 — 같은 원장');
});

/** 넣기가 법인 하나 이상을 넣을 때까지 기다린다(이벤트 루프 차례마다 원장을 본다 — 넣기는 법인 사이마다 양보한다). */
async function untilSomeCorpSeeded(file) {
  for (let i = 0; i < 200_000; i++) {
    await new Promise((r) => setImmediate(r));
    if (!fs.existsSync(file)) continue;
    if ((await R.demoSeedState()).corps.size) return;
  }
  throw new Error('넣기가 법인을 넣지 않았다');
}

test('⑫-2 넣는 중 데이터 소스가 실서비스로 바뀌면 멈춘다(반증 D3) — 정리가 넣은 것을 걷어 내고 · 다시 mock 이면 처음부터 넣는다', async () => {
  const file = path.join(tmp, 'rack-switch.db');
  useLedger(file);
  const seeding = D.ensureRackDemo({ snapshot: SNAP });
  await untilSomeCorpSeeded(file);
  setDataSource('live');
  let s; let p;
  try {
    const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
    try { [s, p] = await Promise.all([seeding, D.purgeRackDemoIfLive({ sourceUnread: () => null })]); } finally { console.warn = ow; }
  } finally { setDataSource('mock'); }
  assert.equal(s.pending, 'not-mock', JSON.stringify(s));
  assert.ok(s.partial.corps >= 1 && s.partial.corps < 30, `법인 사이에서 멈춘다(${s.partial?.corps})`);
  assert.equal(p.corps, s.partial.corps, '정리는 넣기가 멈춘 뒤에(넣은 법인 전부를 걷어 낸다)');
  assert.equal(p.skippedCorps, 0);
  const st = await R.demoSeedState();
  assert.equal(st.flag, 0); assert.equal(st.untouched, true, '실서비스 원장에 데모가 남지 않는다');
  const again = await D.ensureRackDemo({ snapshot: SNAP });
  assert.equal(again.seeded, true, '다시 mock 이면 넣는다(멈춘 넣기가 끝남으로 남지 않는다)');
  assert.equal(again.corps, 30);
});

test('⑫-3 정리는 진행 중인 넣기를 기다린다(반증 D3 — 기다리지 않으면 넣기가 끝에 끝남을 덮어써 다시 넣지 않았다)', async () => {
  const file = path.join(tmp, 'rack-await.db');
  useLedger(file);
  const seeding = D.ensureRackDemo({ snapshot: SNAP });   // 데이터 소스는 mock 그대로 — 넣기는 끝까지 간다
  await untilSomeCorpSeeded(file);
  const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
  let s; let p;
  try { [s, p] = await Promise.all([seeding, D.purgeRackDemoIfLive({ mock: false, sourceUnread: () => null })]); } finally { console.warn = ow; }
  assert.equal(s.seeded, true); assert.equal(s.corps, 30, '넣기가 먼저 끝난다');
  assert.equal(p.corps, 30, '정리는 넣기가 끝난 뒤 전부를 본다');
  assert.equal((await R.demoSeedState()).flag, 0);
  const again = await D.ensureRackDemo({ snapshot: SNAP });
  assert.equal(again.seeded, true, '정리가 푼 상태를 넣기가 덮어쓰지 않는다 — 다시 넣는다');
});

test('⑫-4 넣는 중 실서비스로 바뀌고 정리가 없으면 멈춘 채로 두고 · 다시 mock 이면 남은 법인만 이어 넣는다', async () => {
  const file = path.join(tmp, 'rack-pause.db');
  useLedger(file);
  const seeding = D.ensureRackDemo({ snapshot: SNAP });
  await untilSomeCorpSeeded(file);
  setDataSource('live');
  let s;
  try { s = await seeding; assert.equal(await D.ensureRackDemo({ snapshot: SNAP }), null, '실서비스에서는 넣지 않는다'); } finally { setDataSource('mock'); }
  assert.equal(s.pending, 'not-mock');
  const n = (await R.demoSeedState()).corps.size;
  assert.equal(n, s.partial.corps, '멈춘 뒤로는 쓰지 않는다');
  assert.equal((await R.demoSeedState()).flag, 1, '넣는 중(상태 1)으로 남는다');
  const r = await D.ensureRackDemo({ snapshot: SNAP });
  assert.equal(r.seeded, true); assert.equal(r.corps, 30 - n, '남은 법인만'); assert.equal(r.skippedCorps, n);
});

test('⑫-7 정리가 넣기를 기다리는 사이 다시 mock 으로 바뀌면 걷어 내지 않는다(반증 2차 N2 — 기다린 뒤 데이터 소스를 다시 본다)', async () => {
  const file = path.join(tmp, 'rack-flipback.db');
  useLedger(file);
  const seeding = D.ensureRackDemo({ snapshot: SNAP });
  await untilSomeCorpSeeded(file);
  setDataSource('live');
  let purging;
  // 정리는 실서비스에서 시작해 진행 중인 넣기를 기다린다 — 그 사이(같은 차례) 다시 mock 으로 돌린다. 넣기는 mock 이라 끝까지 간다.
  try { purging = D.purgeRackDemoIfLive({ sourceUnread: () => null }); } finally { setDataSource('mock'); }
  const [s, p] = await Promise.all([seeding, purging]);
  assert.equal(s.seeded, true, JSON.stringify(s)); assert.equal(s.corps, 30);
  assert.equal(p, null, '기다린 뒤 mock 이면 정리하지 않는다');
  assert.equal(new Set((await R.listTree(null)).sites.map((x) => x.corpId)).size, 30, 'mock 원장(데모)이 그대로 남는다');
  assert.equal((await R.demoSeedState()).flag, 2);
});

test('⑫-8 넣기가 원장을 열기 전에 실서비스로 바뀌면 원장 파일을 만들지 않는다(반증 2차 N4)', async () => {
  const file = path.join(tmp, 'rack-early.db');
  useLedger(file);
  let r;
  const seeding = D.ensureRackDemo({ snapshot: SNAP });   // 시작 판정(mock)은 지나고 — 같은 차례에 실서비스로
  setDataSource('live');
  try { r = await seeding; } finally { setDataSource('mock'); }
  assert.deepEqual(r, { pending: 'not-mock' }, '아무것도 넣지 않고 멈춘다');
  assert.equal(fs.existsSync(file), false, '실서비스에서 원장 파일(빈 원장)을 만들지 않는다');
  D._resetRackDemoForTest();
  const again = await D.ensureRackDemo({ snapshot: SNAP });
  assert.equal(again.seeded, true, '다시 mock 이면 처음부터 넣는다'); assert.equal(again.corps, 30);
});

test('⑫-6 실서비스에서 정리할 것이 없었던 프로세스가 mock 으로 바뀌어 넣었다가 다시 실서비스면 걷어 낸다(넣기가 정리 표시를 푼다)', async () => {
  const file = path.join(tmp, 'rack-flip.db');
  useLedger(file);
  await R.listTypes();   // 원장 파일만 만든다(데모 표시 없음)
  assert.equal(await D.purgeRackDemoIfLive({ mock: false, sourceUnread: () => null }), null, '할 일 없음 — 이 프로세스는 정리 표시를 기억한다');
  const a = await D.ensureRackDemo({ snapshot: SNAP });
  assert.equal(a.seeded, true);
  const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
  let p;
  try { p = await D.purgeRackDemoIfLive({ mock: false, sourceUnread: () => null }); } finally { console.warn = ow; }
  assert.ok(p && p.corps === 30, `넣은 뒤의 정리는 다시 본다(${JSON.stringify(p)})`);
});

test('⑫-5 SAN 스위치 머리(반증 D4): planSanHeads 는 planSanDemo 의 머리와 같다 · 넣기는 머리만 쓴다', async () => {
  const SAN = await import(`${S}/mock/demo/sanswitch.js`);
  const head = (x) => [x.id, x.vcId, x.fabric, x.k, x.name, x.model, x.serial, x.P, x.licensed, x.wwn, x.host, x.fos];
  assert.deepEqual(SAN.planSanHeads(SNAP).map(head), SAN.planSanDemo(SNAP).map(head));
  const src = fs.readFileSync(new URL('../src/mock/demo/rack.js', import.meta.url), 'utf8');
  assert.match(src, /planSanHeads\(snapshot\)/);
  assert.doesNotMatch(src, /planSanDemo\(/, '넣기가 포트까지 만드는 배치를 부르지 않는다');
});

test('⑬ 조회 라우트 배선: mock 이면 첫 조회가 넣고 · 실서비스면 첫 조회가 걷어 낸다', async () => {
  useLedger(path.join(tmp, 'rack-route.db'));
  const r1 = await call('GET /tools/rack', { user: ADMIN });
  assert.equal(r1.statusCode, 200, JSON.stringify(r1.body).slice(0, 300));
  assert.equal(new Set(r1.body.sites.map((s) => s.corpId)).size, 30, '조회가 데모 원장을 넣었다');
  setDataSource('live');
  try {
    const r2 = await call('GET /tools/rack', { user: ADMIN });
    assert.equal(r2.statusCode, 200);
    assert.equal(r2.body.sites.length, 0, '실서비스 조회가 손대지 않은 데모 원장을 걷어 냈다');
  } finally { setDataSource('mock'); }
});

test('⑭ 기동 감시 배선 · 화면 이력 이름', () => {
  const idx = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.match(idx, /import \{ startRackDemoWatch \} from '\.\/mock\/demo\/rack\.js'/);
  assert.match(idx, /^\s*startRackDemoWatch,/m, '기동 순차 목록에 있다');
  const web = fs.readFileSync(new URL('../../web/src/views/tools/rackView.js', import.meta.url), 'utf8');
  assert.match(web, /'demo\.seed': '데모\(mock\) 자료 넣기'/);
});

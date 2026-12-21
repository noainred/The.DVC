// 랙 실장도 — 2026-12-05 21회차(전체 디버깅 3회차) 화면 · 시험 축 R21W-1 의 회귀(시험 공백 — 19회차 L19-1 · W19-1 수정의 네 갈래가 어떤 시험에도 걸리지 않았다).
//   ① 데모 장비 없이 데이터센터 · 전산실 · 랙만 데모 — 전산실 응답이 표시를 싣는다(`withDemoMarks` 가 장비 표시가 없다고 일찍 돌아가면 L19-1 결함 그대로 — 목록 안내는 '남았다' 인데 전산실엔 표시 없음).
//   ② 전산실 · 데이터센터만 데모 — 엑셀 머리 안내(`demoNoteOf` 가 장비 · 랙 수만 보면 빠진다).
//   ③ 후면 장비 하나만 데모 — 엑셀 후면 줄 '(데모)' · 머리 안내(장비 수로 센다).
//   ④ 데모 장비를 고치면 그 장비 표시만 빠지고 같은 전산실의 랙 · 전산실 · 데이터센터 표시는 그대로.
//   (사본 변이 SM2 · SM3 · SM4 · SM5 가 랙 · 데모 시험 65파일을 모두 통과했다 — 반증 R21W-1.)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr21w-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const { setDataSource } = await import(`${S}/runtime-settings.js`);
const { isMockMode } = await import(`${S}/mock/demo/flags.js`);
const ExcelJS = (await import('exceljs')).default;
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
const VCS = ['a', 'b'].map((x) => ({ id: `vc-${x}`, name: x, status: 'ok' }));
const bumpSnap = () => { store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + Math.random(), vcenters: VCS, hosts: [], vms: [] }; };
bumpSnap();
setDataSource('live');
for (const [c, v] of [['kr', 'a'], ['us', 'b']]) { dc.addDatacenter({ id: c, name: c.toUpperCase() }); dc.setVcenterDatacenter(`vc-${v}`, c); }
registry.importServers([{ id: 's-a', name: 'srv-a', host: 'https://idrac-a1.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVA0001', vcenterId: 'vc-a' }]);
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
const roomOf = (user, id) => call('GET /tools/rack/room/:id', { user, params: { id } });
const revOf = async (room) => (await R.getRoom(room)).room.rev;
const W = {};
const NOTE = '데모(mock) 자료가 섞여 있습니다';

/** 데모 표시를 이 목록만으로 바꾼다(넣은 판 id = kr 최신 판 · 서명 = 지금 내용 — 넣은 그대로). */
async function markOnly(kinds) {
  const db = await R.openRackDb();
  db.prepare('DELETE FROM rack_demo').run();
  const ver = db.prepare("SELECT id FROM rack_version WHERE corp_id = 'kr' ORDER BY id DESC LIMIT 1").get().id;
  const ins = db.prepare('INSERT OR REPLACE INTO rack_demo (kind, id, ver, sig) VALUES (?, ?, ?, ?)');
  for (const [kind, table, id] of kinds) ins.run(kind, id, ver, R.demoSigOf(kind, db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id)));
}
async function xlsxCells(user = ADMIN) {
  const x = await call('GET /tools/rack/room/:id/xlsx', { user, params: { id: W.room } });
  assert.equal(x.statusCode, 200, JSON.stringify(x.body));
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.raw);
  const cells = []; wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((c) => cells.push(String(c.value ?? '')))));
  return cells;
}

test('준비 — kr 전산실 하나 · 랙 하나 · 서버(앞) 하나 · 후면 장비 하나', async () => {
  assert.equal(isMockMode(), false, '전제: 실서비스(데모 표시는 실서비스에서만 실린다)');
  W.site = (await okOp({ op: 'site.add', corpId: 'kr', name: 'S-kr' })).id;
  W.room = (await okOp({ op: 'room.add', siteId: W.site, name: 'R-kr' })).id;
  const k = await okOp({ op: 'rack.add', roomId: W.room, rev: 0, rack: { name: 'A-kr', heightU: 42 } });
  W.rack = k.id;
  W.web = (await okOp({ op: 'place.add', rackId: W.rack, rev: k.rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'server', label: 'web-1', serial: 'SVA0001' } })).id;
  W.rear = (await okOp({ op: 'place.add', rackId: W.rack, rev: await revOf(W.room), place: { face: 'rear', uStart: 20, uSize: 1, kind: 'other', label: 'rear-pdu-x' } })).id;
  bumpSnap();
  await markOnly([]);
  const cells = await xlsxCells();
  assert.ok(!cells[0].includes(NOTE), '전제: 표시가 없으면 머리 안내도 없다');
});

test('R21W-1 ①: 데모 장비 없이 데이터센터 · 전산실 · 랙만 데모 — 목록 안내와 전산실 응답(관리자 · 조회 계정)이 같은 말', async () => {
  await markOnly([['site', 'rack_site', W.site], ['room', 'rack_room', W.room], ['rack', 'rack_rack', W.rack]]);
  const tree = await call('GET /tools/rack', { user: OP_A });
  assert.deepEqual(tree.body.demoLeft, [{ corpId: 'kr', places: 0, racks: 1, rooms: 1, sites: 1 }]);
  for (const user of [ADMIN, OP_A]) {
    const v = (await roomOf(user, W.room)).body;
    assert.equal(v.site.demo, true, `${user.username}: 데이터센터`);
    assert.equal(v.room.demo, true, `${user.username}: 전산실`);
    assert.equal(v.racks.find((r) => r.id === W.rack).demo, true, `${user.username}: 랙`);
    assert.equal(v.places.filter((p) => p.demo).length, 0, `${user.username}: 장비는 데모가 아니다`);
  }
  const cells = await xlsxCells();
  assert.ok(cells[0].includes(NOTE), '엑셀 머리 안내');
  assert.ok(cells.some((c) => c.startsWith('A-kr') && c.endsWith(' (데모)')), '엑셀 랙 제목 (데모)');
});

test('R21W-1 ②: 전산실 · 데이터센터만 데모(랙 · 장비 아님) — 엑셀 머리 안내 · 전산실 응답 표시', async () => {
  for (const kinds of [[['room', 'rack_room', W.room]], [['site', 'rack_site', W.site]]]) {
    await markOnly(kinds);
    const v = (await roomOf(ADMIN, W.room)).body;
    assert.equal(kinds[0][0] === 'room' ? v.room.demo : v.site.demo, true, kinds[0][0]);
    assert.ok(!v.racks.some((r) => r.demo) && !v.places.some((p) => p.demo));
    const cells = await xlsxCells();
    assert.ok(cells[0].includes(NOTE), `${kinds[0][0]} 만 데모여도 머리 안내 — ${cells[0]}`);
    assert.ok(!cells.slice(1).some((c) => c.includes('(데모)')), '랙 · 장비 칸에는 (데모) 없음');
  }
});

test('R21W-1 ③: 후면 장비 하나만 데모 — 엑셀 후면 줄 (데모) · 머리 안내(장비 수로) · 앞 장비는 그대로', async () => {
  await markOnly([['place', 'rack_place', W.rear]]);
  const v = (await roomOf(ADMIN, W.room)).body;
  assert.equal(v.places.find((p) => p.id === W.rear).demo, true);
  const cells = await xlsxCells();
  assert.ok(cells[0].includes(NOTE), '머리 안내');
  const rearRow = cells.find((c) => c.includes('rear-pdu-x'));
  assert.ok(rearRow && rearRow.includes('(데모)'), `후면 줄 (데모) — ${rearRow}`);
  assert.ok(!cells.some((c) => c.includes('web-1') && c.includes('(데모)')), '앞 장비는 데모가 아니다');
  assert.ok(!cells.some((c) => c.startsWith('A-kr') && c.includes('(데모)')), '랙 제목은 데모가 아니다');
});

test('R21W-1 ④: 데모 장비를 고치면 그 장비 표시만 빠진다 — 같은 전산실의 랙 · 전산실 · 데이터센터 표시는 그대로', async () => {
  await markOnly([['site', 'rack_site', W.site], ['room', 'rack_room', W.room], ['rack', 'rack_rack', W.rack], ['place', 'rack_place', W.web]]);
  let v = (await roomOf(ADMIN, W.room)).body;
  assert.equal(v.places.find((p) => p.id === W.web).demo, true, '전제');
  await okOp({ op: 'place.update', id: W.web, rev: await revOf(W.room), place: { label: 'web-1-real' } });
  v = (await roomOf(ADMIN, W.room)).body;
  assert.equal(v.places.find((p) => p.id === W.web).demo, undefined, '고친 장비는 데모가 아니다');
  assert.equal(v.site.demo, true);
  assert.equal(v.room.demo, true);
  assert.equal(v.racks.find((r) => r.id === W.rack).demo, true);
  const tree = await call('GET /tools/rack', { user: ADMIN });
  assert.deepEqual(tree.body.demoLeft, [{ corpId: 'kr', places: 0, racks: 1, rooms: 1, sites: 1 }], '목록 안내도 같은 말');
});

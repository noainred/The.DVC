// 서비스 인벤토리 8차 검토(사용자 '서비스 인벤토리 8차 진행해, 표준으로') — 반증 1인 지적 F1~F6 회귀.
//   F1 물리서버 폴더 저장소를 못 읽는 동안 그 규칙을 '없음' 처럼 건너뛰어 규칙을 뒤집은 고정이 '불필요한 고정' 으로 보였고, 그 지우기가 사람이 정한 소속을 지웠다
//      (같은 계열: VM 태그를 못 읽는데 이름 규칙으로 정해진 판정) — 판정에 '확인 안 됨' · 불필요/드리프트 보류 · 고정 쓰기 409 · meta 표지
//   F2 mock 에서 넣은 데모 트리가 live 로 바꾼 뒤에도 운영 저장소에 남아 실제 판정 · 응답에 섞였다 — mock 이 아니면 데모 표지 항목만 걷어 낸다
//   F3 물리서버 폴더 경로 · 규칙 미리보기를 bm-folders 도구 접근 없이 열었다 · F4 bmrule prefix 등 글자 칸이 객체 · 배열이면 엉뚱한 규칙 저장 · 500
//   F5 비관리자(전체 범위) 판본이 이름은 가리면서 키 fl:sha1(주소)를 원문으로 실어 주소가 되돌아왔다 · F6 법인 항목 정리 개수에 물리서버 폴더 규칙이 없었다
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
const rmTmpDirs = () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 늦게 flush 되는 기록기와의 경합 — exit 에서 한 번 더 */ } } };
after(() => { rmTmpDirs(); process.once('exit', () => { try { rmTmpDirs(); } catch { /* 종료 중 */ } }); });

const tmp = tmpDir('svcinv-r8-');
process.env.CONFIG_DIR = tmp;

const { buildInventory } = await import('../src/servicemap/build.js');
const sm = await import('../src/servicemap/store.js');
const bs = await import('../src/bmfolders/store.js');
const registry = await import('../src/idrac/registry.js');
const { store } = await import('../src/store.js');
const { registerSvcInventory, vmKeyOf } = await import('../src/routes/api/svcInventory.js');
const { registerBmFolders } = await import('../src/routes/api/bmFolders.js');
const { MASK_TOKEN_PREFIX } = await import('../src/auth/addressMask.js');
const perms = await import('../src/auth/permissions.js');
const demo = await import('../src/mock/demo/svcinv.js');
const gen = await import('../src/mock/generator.js');
const { setDataSource } = await import('../src/runtime-settings.js');

const S = (id, name, extra = {}) => ({ id, name, path: '', tier: 2, owner: '', note: '', globalId: '', ...extra });
const corpOf = (c = {}) => ({ folders: [], services: [], folderRules: [], aliases: [], nameRules: [], bmFolderRules: [], tagEnabled: false, ...c });
// 라우트의 미들웨어까지 그대로 돈다(textFields · 역할 · 기능 권한 — F4 는 미들웨어가 막는다)
const routes = new Map();
const reg = { get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h), put: (p, ...h) => routes.set(`PUT ${p}`, h), delete: (p, ...h) => routes.set(`DELETE ${p}`, h) };
registerSvcInventory(reg); registerBmFolders(reg);
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
const OPER = { username: 'oper8', role: 'operator', scope: { vcenters: [], regions: [], writeVcenters: [] } };
let seq = 0;
async function call(key, { user = ADMIN, query = {}, body = {} } = {}) {
  const res = { statusCode: 200, headers: {}, body: undefined, headersSent: false,
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.headersSent = true; return this; },
    setHeader(k, v) { this.headers[k] = v; }, set(k, v) { this.headers[k] = v; return this; }, end() { this.headersSent = true; return this; }, send(x) { this.body = x; this.headersSent = true; return this; } };
  const req = { user, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `${key.replace(/^\w+ /, '/api')}?n=${(seq += 1)}` };
  for (const h of routes.get(key)) {
    let next = false;
    await h(req, res, (e) => { if (e) throw e; next = true; });
    if (!next) break;
  }
  return res;
}
let genN = 0;
const snapOf = (extra = {}) => ({ ...store.snapshot, initial: false, generatedAt: Date.now() + 5000 + (genN += 13), vcenters: [{ id: 'vc-a', name: 'vcenter-a', status: 'ok' }], hosts: [], vms: [], ...extra });
function setup({ corps, pins = {}, globals = [], settings = { tagCategory: '' } } = {}) {
  sm._resetForTest();
  fs.writeFileSync(path.join(tmp, 'service-map.json'), JSON.stringify({ rev: 0, globals, settings, corps }));
  fs.writeFileSync(path.join(tmp, 'service-map-pins.json'), JSON.stringify({ rev: 0, pins }));
}
const BMF_MAIN = JSON.stringify({ rev: 1, corps: { 'vc-a': { folders: ['DB'] } }, rules: [], settings: { autoRules: false } });
function bmf(main = BMF_MAIN, assign = { 'st:tag1': { corp: 'vc-a', path: 'DB', name: 'kr-db-01', by: 'kim', at: 1 } }) {
  fs.writeFileSync(path.join(tmp, 'bm-folders.json'), main);
  fs.writeFileSync(path.join(tmp, 'bm-folders-assign.json'), JSON.stringify({ rev: 1, assign }));
  bs._resetForTest();
}

// ───────── F1 ─────────
test('8차 F1(순수): VM 태그를 못 읽은 채 이름 규칙으로 정해진 판정은 확인 안 됨 — 그 고정은 불필요한 고정 · 드리프트가 아니다', () => {
  const map = { settings: { tagCategory: 'Team' }, corps: { A: corpOf({ services: [S('s1', 'ERP'), S('s2', 'DB')], nameRules: [{ match: 'prefix', value: 'erp-', serviceId: 's1' }], tagEnabled: true }) } };
  const vm = (tags) => ({ key: 'iu:A:u1', kind: 'vm', corp: 'A', name: 'erp-db-01', folderPath: '/x', tags });
  const same = { 'iu:A:u1': { serviceId: 's1', corp: 'A', by: 'kim', at: 1 } };
  const other = { 'iu:A:u1': { serviceId: 's2', corp: 'A', by: 'kim', at: 1 } };
  const unread = buildInventory({ members: [vm(null)], map, pins: same });
  const r = unread.resolved.get('iu:A:u1');
  assert.equal(r.auto.serviceId, 's1'); assert.equal(r.auto.unchecked, true, '이름 규칙 판정이지만 태그를 확인하지 못했다');
  assert.equal(r.redundant, false); assert.equal(unread.queues.redundant.length, 0);
  const unread2 = buildInventory({ members: [vm(null)], map, pins: other });
  assert.equal(unread2.resolved.get('iu:A:u1').drift, false, '모르는 자동 판정으로 드리프트를 묻지 않는다'); assert.equal(unread2.queues.drift.length, 0);
  // 태그를 읽었으면(카테고리 태그 없음) 그대로 — 불필요한 고정 · 드리프트가 보인다
  const read = buildInventory({ members: [vm([])], map, pins: same });
  assert.equal(read.resolved.get('iu:A:u1').auto.unchecked, undefined); assert.equal(read.queues.redundant.length, 1);
  assert.equal(buildInventory({ members: [vm([])], map, pins: other }).queues.drift.length, 1);
});

test('8차 F1(순수): 물리서버 폴더 저장소를 못 읽으면 그 규칙이 있는 법인의 베어메탈만 확인 안 됨 — 규칙이 없는 법인은 그대로', () => {
  const bm = (corp) => ({ key: `st:${corp}`, kind: 'bm', corp, name: 'kr-db-01' });
  const map = { settings: { tagCategory: '' }, corps: {
    A: corpOf({ services: [S('s1', 'ERP'), S('s2', 'DB')], nameRules: [{ match: 'prefix', value: 'kr-', serviceId: 's1' }], bmFolderRules: [{ prefix: 'DB', serviceId: 's2' }] }),
    B: corpOf({ services: [S('s1', 'ERP')], nameRules: [{ match: 'prefix', value: 'kr-', serviceId: 's1' }] }) } };
  const pins = { 'st:A': { serviceId: 's1', corp: 'A', by: 'kim', at: 1 }, 'st:B': { serviceId: 's1', corp: 'B', by: 'kim', at: 1 } };
  const inv = buildInventory({ members: [bm('A'), bm('B')], map, pins, bmFolderOf: null, bmFolderUnread: true });
  assert.equal(inv.resolved.get('st:A').auto.unchecked, true);
  assert.equal(inv.resolved.get('st:B').auto.unchecked, undefined, '물리서버 폴더 규칙이 없는 법인은 확인할 것이 없다');
  assert.deepEqual(inv.queues.redundant.map((x) => x.key), ['st:B']);
  // 못 읽음 표지가 없으면(예전 호출 · 규칙 없음) 판정이 같다
  assert.equal(buildInventory({ members: [bm('A')], map, pins }).resolved.get('st:A').auto.unchecked, undefined);
});

test('8차 F1(라우트): 물리서버 폴더 저장소 손상 동안 규칙을 뒤집은 고정이 불필요한 고정으로 안 보이고 지우기 · 고정 유지가 409 — 복구 뒤 사람이 정한 소속 그대로', async () => {
  const prev = store.snapshot;
  try {
    registry.importServers([{ id: 'srv1', name: 'kr-db-01', host: 'https://192.0.2.11', username: 'root', password: 'x', serviceTag: 'TAG1', vcenterId: 'vc-a' }], 'replace');
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP'), S('s2', 'DB')], nameRules: [{ match: 'prefix', value: 'kr-', serviceId: 's1' }], bmFolderRules: [{ prefix: 'DB', serviceId: 's2' }] }) },
      pins: { 'st:tag1': { serviceId: 's1', corp: 'vc-a', by: 'kim', at: 1, reviewed: true, reviewedAuto: 's2' } } });
    bmf();
    store.snapshot = snapOf();
    const ok = await call('GET /tools/svc-inventory/members', { query: { corp: 'vc-a' } });
    const row0 = ok.body.members.find((x) => x.key === 'st:tag1');
    assert.equal(row0.autoServiceId, 's2'); assert.equal(row0.unchecked, false);

    fs.writeFileSync(path.join(tmp, 'bm-folders.json'), '{ broken'); bs._resetForTest();
    store.snapshot = snapOf();
    const main = await call('GET /tools/svc-inventory');
    assert.equal(main.body.meta.bmFoldersUnread, true, '화면이 띄울 표지');
    const row1 = (await call('GET /tools/svc-inventory/members', { query: { corp: 'vc-a' } })).body.members.find((x) => x.key === 'st:tag1');
    assert.equal(row1.serviceId, 's1'); assert.equal(row1.drift, false);
    const q = await call('GET /tools/svc-inventory/queues', { query: { corp: 'vc-a' } });
    assert.equal(q.body.redundant.n, 0, '손상 동안 불필요한 고정으로 묻지 않는다');
    const del = await call('POST /tools/svc-inventory/op', { body: { op: 'pins.clear', corp: 'vc-a', keys: ['st:tag1'], onlyIfRedundant: true } });
    assert.equal(del.statusCode, 409, JSON.stringify(del.body)); assert.match(del.body.reason, /확인하지 못했습니다/);
    const rv = await call('POST /tools/svc-inventory/op', { body: { op: 'pins.review', corp: 'vc-a', keys: ['st:tag1'] } });
    assert.equal(rv.statusCode, 409, '모르는 자동 판정을 검토한 값으로 적지 않는다');
    assert.ok(sm.getPins().pins['st:tag1'], '사람의 고정이 그대로');
    assert.equal(sm.getPins().pins['st:tag1'].reviewedAuto, 's2');

    bmf(); store.snapshot = snapOf();
    const row2 = (await call('GET /tools/svc-inventory/members', { query: { corp: 'vc-a' } })).body.members.find((x) => x.key === 'st:tag1');
    assert.equal(row2.serviceId, 's1', '복구 뒤에도 사람이 정한 ERP'); assert.equal(row2.src, 'pin');
    assert.equal((await call('GET /tools/svc-inventory')).body.meta.bmFoldersUnread, false);
  } finally { store.snapshot = prev; registry.importServers([], 'replace'); }
});

// ───────── F5 ─────────
test('8차 F5: 비관리자(전체 범위) 판본은 fl: 키를 토큰으로 — 주소 전수로 되돌릴 수 없다 · 관리자는 원문 · 쓰기는 토큰을 받고 원문 fl: 은 받지 않는다', async () => {
  const prev = store.snapshot;
  try {
    registry.importServers([{ id: '10.20.31.77', name: '10.20.31.77', host: 'https://10.20.31.77', username: 'root', password: 'x', vcenterId: 'vc-a' }], 'replace');
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')] }) } });
    store.snapshot = snapOf();
    const raw = `fl:${crypto.createHash('sha1').update('10.20.31.77').digest('hex').slice(0, 16)}`;
    const adminRow = (await call('GET /tools/svc-inventory/members', { query: { corp: 'vc-a' } })).body.members.find((x) => x.kind === 'bm');
    assert.equal(adminRow.key, raw, '관리자 판본은 그대로(가릴 것이 없다)');
    // viewer 는 기본 '도구' 기능 권한이 없어 이 화면에 못 온다 — 비관리자 판본은 운영자(또는 도구 권한을 받은 viewer)가 본다
    for (const u of [OPER]) {
      const row = (await call('GET /tools/svc-inventory/members', { user: u, query: { corp: 'vc-a' } })).body.members.find((x) => x.kind === 'bm');
      assert.ok(row.key.startsWith(MASK_TOKEN_PREFIX), `${u.role}: ${row.key}`);
      assert.notEqual(row.key, raw);
    }
    // 미지정 큐 · 후보도 같은 판정
    const qv = await call('GET /tools/svc-inventory/queues', { user: OPER, query: { corp: 'vc-a' } });
    assert.equal(qv.statusCode, 200);
    assert.ok(!JSON.stringify(qv.body).includes(raw), '큐 응답에 원문 fl: 키가 없다');
    // 운영자 쓰기: 받은 토큰으로 고정 → 원래 키에 저장 · 원문 fl: 키는 받지 않는다
    const tok = (await call('GET /tools/svc-inventory/members', { user: OPER, query: { corp: 'vc-a' } })).body.members.find((x) => x.kind === 'bm').key;
    const bad = await call('POST /tools/svc-inventory/op', { user: OPER, body: { op: 'pins.set', corp: 'vc-a', keys: [raw], serviceId: 's1' } });
    assert.equal(bad.body.result?.changed ?? 0, 0, JSON.stringify(bad.body)); assert.equal(sm.getPins().pins[raw], undefined);
    const good = await call('POST /tools/svc-inventory/op', { user: OPER, body: { op: 'pins.set', corp: 'vc-a', keys: [tok], serviceId: 's1' } });
    assert.equal(good.statusCode, 200, JSON.stringify(good.body)); assert.equal(good.body.result.changed, 1);
    assert.equal(sm.getPins().pins[raw]?.serviceId, 's1');
    // 물리서버 폴더 화면도 같은 판정(pubKey · keyResolverFor 를 함께 쓴다)
    const bmA = await call('GET /tools/bm-folders');
    assert.equal(bmA.statusCode, 200, JSON.stringify(bmA.body).slice(0, 200)); assert.ok(JSON.stringify(bmA.body).includes(raw), '관리자 판본은 원문');
    const bmO = await call('GET /tools/bm-folders', { user: OPER });
    assert.equal(bmO.statusCode, 200); assert.ok(!JSON.stringify(bmO.body).includes(raw), '운영자 판본에 원문 fl: 키가 없다');
    // CSV 는 관리자 전용 기능 권한(data.csv — 운영자 · viewer 행에 줄 수 없다)이라 비관리자 판본이 없다 — 라우트는 같은 판정(keyMask)을 쓴다
  } finally { store.snapshot = prev; registry.importServers([], 'replace'); }
});

// ───────── F3 · F4 · F6 ─────────
test('8차 F3: bm-folders 도구 접근이 없는 계정에는 물리서버 폴더 경로를 싣지 않고 규칙 만들기 · 바꾸기(미리보기 포함)는 403 · 지우기는 된다', async () => {
  const prev = store.snapshot;
  try {
    registry.importServers([{ id: 'srv1', name: 'kr-db-01', host: 'https://192.0.2.11', username: 'root', password: 'x', serviceTag: 'TAG1', vcenterId: 'vc-a' }], 'replace');
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP'), S('s2', 'DB')], bmFolderRules: [{ prefix: 'DB', serviceId: 's2' }] }) } });
    bmf(); store.snapshot = snapOf();
    assert.deepEqual((await call('GET /tools/svc-inventory', { user: OPER })).body.corps.find((c) => c.vcenterId === 'vc-a').bmFolders, ['DB'], '접근이 있으면 그대로');
    const set = perms.setUserTools(OPER.username, { mode: 'deny', tools: ['bm-folders'], by: 'test' });
    assert.equal(set.ok, true, JSON.stringify(set));
    const c = (await call('GET /tools/svc-inventory', { user: OPER })).body.corps.find((x) => x.vcenterId === 'vc-a');
    assert.deepEqual(c.bmFolders, []); assert.equal(c.bmFoldersDenied, true);
    for (const body of [{ op: 'bmrule.add', corp: 'vc-a', prefix: 'DB', serviceId: 's1', dry: true }, { op: 'bmrule.add', corp: 'vc-a', prefix: 'DB\\X', serviceId: 's1' }, { op: 'bmrule.update', corp: 'vc-a', prefix: 'DB', serviceId: 's1' }]) {
      assert.equal((await call('POST /tools/svc-inventory/op', { user: OPER, body })).statusCode, 403, JSON.stringify(body));
    }
    const rm = await call('POST /tools/svc-inventory/op', { user: OPER, body: { op: 'bmrule.remove', corp: 'vc-a', prefix: 'DB' } });
    assert.equal(rm.statusCode, 200, JSON.stringify(rm.body));
    assert.deepEqual(sm.getMap().corps['vc-a'].bmFolderRules, []);
  } finally { perms.setUserTools(OPER.username, { mode: 'off', by: 'test' }); store.snapshot = prev; registry.importServers([], 'replace'); }
});

test('8차 F4: 쓰기 본문의 글자 칸이 객체 · 배열이면 400 — 엉뚱한 규칙을 저장하거나 500 이 나지 않는다', async () => {
  const prev = store.snapshot;
  try {
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')] }) } });
    store.snapshot = snapOf();
    for (const body of [
      { op: 'bmrule.add', corp: 'vc-a', prefix: {}, serviceId: 's1' }, { op: 'bmrule.add', corp: 'vc-a', prefix: ['DB', 'X'], serviceId: 's1' },
      { op: 'bmrule.add', corp: 'vc-a', prefix: JSON.parse('{"toString":1}'), serviceId: 's1' }, { op: 'folder.add', corp: 'vc-a', path: ['a', 'b'] },
      { op: 'service.add', corp: 'vc-a', name: { x: 1 } }, { op: 'rule.add', corp: 'vc-a', prefix: '/x', serviceId: ['s1'] },
    ]) {
      const r = await call('POST /tools/svc-inventory/op', { body });
      assert.equal(r.statusCode, 400, JSON.stringify(body));
    }
    assert.deepEqual(sm.getMap().corps['vc-a'].bmFolderRules, []); assert.deepEqual(sm.getMap().corps['vc-a'].folders, []);
    // 정상 본문(웹이 보내는 모양)은 그대로 통과
    assert.equal((await call('POST /tools/svc-inventory/op', { body: { op: 'service.add', corp: 'vc-a', name: 'MES', path: '', tier: 2, owner: '', note: '' } })).statusCode, 200);
  } finally { store.snapshot = prev; }
});

test('8차 F6: 법인 항목 정리 미리보기 개수에 물리서버 폴더 규칙이 있다(지우는 것과 같은 개수)', async () => {
  const prev = store.snapshot;
  const regFile = path.join(tmp, 'vcenters.json');
  try {
    fs.writeFileSync(regFile, JSON.stringify({ vcenters: [{ id: 'vc-a', name: 'vcenter-a', host: 'vc-a.corp' }] }));
    setup({ corps: { 'vc-a': corpOf(), 'vc-gone': corpOf({ services: [S('g1', 'Old')], bmFolderRules: [{ prefix: 'DB', serviceId: 'g1' }, { prefix: 'WEB', serviceId: 'g1' }] }) } });
    store.snapshot = snapOf();
    const dry = await call('POST /tools/svc-inventory/op', { body: { op: 'corp.purge', corp: 'vc-gone', dry: true } });
    assert.equal(dry.statusCode, 200, JSON.stringify(dry.body)); assert.equal(dry.body.result.counts.bmFolderRules, 2);
    const real = await call('POST /tools/svc-inventory/op', { body: { op: 'corp.purge', corp: 'vc-gone', expect: dry.body.result.counts } });
    assert.equal(real.statusCode, 200, JSON.stringify(real.body)); assert.equal(sm.getMap().corps['vc-gone'], undefined);
  } finally { store.snapshot = prev; try { fs.rmSync(regFile); } catch { /* 없음 */ } }
});

// ───────── F2 ─────────
test('8차 F2: mock 에서 넣은 데모 항목은 mock 이 아니면 걷어 낸다 — 사람이 만든 서비스 · 그것이 쓰는 데모 전역 · 사람의 고정은 남긴다', () => {
  const SNAP = gen.generateSnapshot();
  try {
    setup({ corps: {} });
    setDataSource('mock');
    demo._resetSvcInvDemoForTest(); demo._resetSvcInvDemoPurgeForTest();
    const seeded = demo.ensureSvcInvDemo(SNAP, { vmKeyOf });
    assert.equal(seeded?.seeded, true, JSON.stringify(seeded));
    assert.equal(demo.purgeSvcInvDemoIfLive(), null, 'mock 에서는 아무것도 하지 않는다');
    const demoCorps = Object.keys(sm.peekMap().corps);
    assert.ok(demoCorps.length > 1 && sm.peekMap().globals.length > 1 && Object.keys(sm.peekPins()).length > 0);
    // 사람이 데모 법인 하나에 서비스를 만들어 데모 전역 'ERP' 에 연결하고, 다른 데모 법인 VM 하나를 그 서비스에 고정했다
    const keepCorp = demoCorps[0];
    sm.mutateMap((d) => { d.corps[keepCorp].services.push(S('mine', '내 서비스', { globalId: 'g_demo_erp' })); return { result: {} }; });
    sm.mutatePins((d) => { d.pins['iu:x:mine'] = { serviceId: 'mine', corp: keepCorp, by: 'kim', at: 1 }; d.pins['iu:x:other'] = { serviceId: 'mine', corp: demoCorps[1], by: 'kim', at: 1 }; return {}; });

    setDataSource('live');
    const out = demo.purgeSvcInvDemoIfLive();
    assert.ok(out && out.services > 0 && out.pins > 0, JSON.stringify(out));
    const map = sm.peekMap();
    assert.deepEqual(Object.keys(map.corps), [keepCorp], '사람의 서비스가 있는 법인만 남는다');
    assert.deepEqual(map.corps[keepCorp].services.map((x) => x.id), ['mine']);
    assert.deepEqual([...new Set([...map.corps[keepCorp].folderRules, ...map.corps[keepCorp].aliases, ...map.corps[keepCorp].nameRules].map((r) => r.serviceId))], [], '데모 서비스를 가리키던 규칙은 없다');
    assert.deepEqual(map.globals.map((g) => g.id), ['g_demo_erp'], '사람이 연결해 쓰는 데모 전역만 남는다');
    const pins = sm.peekPins();
    assert.deepEqual(Object.keys(pins).sort(), ['iu:x:mine'], '데모 고정 · 지운 법인의 고정은 없다');
    assert.ok(!Object.values(pins).some((p) => p.by === 'demo'));
    assert.equal(demo.purgeSvcInvDemoIfLive(), null, '같은 세대는 다시 보지 않는다 · 남은 것에 데모 표지가 없다');
  } finally { setDataSource('mock'); }
});

test('8차 F2: 사람이 손대지 않은 데모만 있으면 live 에서 전부 걷어 낸다(태그 카테고리 포함) — 실제 VM 이 데모 규칙으로 정해지지 않는다', () => {
  const SNAP = gen.generateSnapshot();
  try {
    setup({ corps: {} });
    setDataSource('mock');
    demo._resetSvcInvDemoForTest(); demo._resetSvcInvDemoPurgeForTest();
    assert.equal(demo.ensureSvcInvDemo(SNAP, { vmKeyOf })?.seeded, true);
    assert.equal(sm.peekMap().settings.tagCategory, demo.DEMO_TAG_CATEGORY);
    setDataSource('live');
    demo.purgeSvcInvDemoIfLive();
    const map = sm.peekMap();
    assert.deepEqual(Object.keys(map.corps), []); assert.deepEqual(map.globals, []); assert.equal(map.settings.tagCategory, '');
    assert.deepEqual(Object.keys(sm.peekPins()), []);
    const inv = buildInventory({ members: [{ key: 'iu:vc-us-east:real', kind: 'vm', corp: 'vc-us-east', name: 'prod-web-77', folderPath: '/Production/Web' }], map, pins: sm.peekPins() });
    assert.equal(inv.resolved.get('iu:vc-us-east:real').serviceId, null, '실제 VM 이 데모 폴더 규칙으로 정해지지 않는다');
  } finally { setDataSource('mock'); }
});

// ───────── 재확인(G1~G4) ─────────
test('8차 재확인 G1: 사용자 이름이 demo 인 실제 계정의 고정은 지우지 않는다(by 가 아니라 가리키는 서비스로 고른다)', () => {
  try {
    setDataSource('live');
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')] }) }, pins: { 'iu:vc-a:u1': { serviceId: 's1', corp: 'vc-a', by: 'demo', at: 1 } } });
    demo._resetSvcInvDemoPurgeForTest();
    assert.equal(demo.purgeSvcInvDemoIfLive(), null, '데모 표지(s_demo_)가 없으면 아무것도 하지 않는다');
    assert.ok(sm.peekPins()['iu:vc-a:u1'], 'demo 라는 실제 계정의 고정이 그대로');
  } finally { setDataSource('mock'); }
});

test('8차 재확인 G2: 저장된 데이터 소스를 읽지 못한 동안에는 걷어 내지 않는다', () => {
  const SNAP = gen.generateSnapshot();
  try {
    setup({ corps: {} });
    setDataSource('mock');
    demo._resetSvcInvDemoForTest(); demo._resetSvcInvDemoPurgeForTest();
    assert.equal(demo.ensureSvcInvDemo(SNAP, { vmKeyOf })?.seeded, true);
    const n = Object.keys(sm.peekMap().corps).length;
    assert.equal(demo.purgeSvcInvDemoIfLive({ mock: false, sourceUnread: () => ({ readError: true, code: 'EIO' }) }), null);
    assert.equal(Object.keys(sm.peekMap().corps).length, n, '데모 트리 그대로');
  } finally { setDataSource('mock'); }
});

test('8차 재확인 G3: 사람 손이 닿은 데모 법인(속성 수정 · 시드에 없는 규칙 · 사람의 고정)은 통째로 건너뛴다 — 손대지 않은 법인만 걷어 낸다', () => {
  const SNAP = gen.generateSnapshot();
  try {
    setup({ corps: {} });
    setDataSource('mock');
    demo._resetSvcInvDemoForTest(); demo._resetSvcInvDemoPurgeForTest();
    assert.equal(demo.ensureSvcInvDemo(SNAP, { vmKeyOf })?.seeded, true);
    const corps = Object.keys(sm.peekMap().corps);
    const [renamed, ruled, pinned] = corps;
    const sidOf = (vc) => sm.peekMap().corps[vc].services[0].id;
    const sR = sidOf(renamed); const sU = sidOf(ruled); const sP = sidOf(pinned);
    sm.mutateMap((d) => {
      d.corps[renamed].services = d.corps[renamed].services.map((x) => (x.id === sR ? { ...x, owner: '실제 담당팀' } : x));
      d.corps[ruled].folderRules.push({ prefix: '/Real/App', serviceId: sU });
      return { result: {} };
    });
    sm.mutatePins((d) => { d.pins['iu:x:human'] = { serviceId: sP, corp: pinned, by: 'kim', at: 1 }; return {}; });
    assert.deepEqual([...demo.touchedDemoCorps(sm.peekMap(), sm.peekPins())].sort(), [renamed, ruled, pinned].sort());
    setDataSource('live');
    const out = demo.purgeSvcInvDemoIfLive();
    assert.equal(out.skippedCorps, 3, JSON.stringify(out));
    const map = sm.peekMap();
    assert.deepEqual(Object.keys(map.corps).sort(), [renamed, ruled, pinned].sort(), '손이 닿은 법인만 남는다');
    assert.ok(map.corps[renamed].services.some((x) => x.id === sR && x.owner === '실제 담당팀'));
    assert.ok(map.corps[ruled].folderRules.some((r) => r.prefix === '/Real/App'));
    assert.ok(sm.peekPins()['iu:x:human'], '사람의 고정 그대로');
    assert.ok(map.globals.length > 0, '남은 법인이 연결한 데모 전역은 남는다');
    assert.equal(map.settings.tagCategory, demo.DEMO_TAG_CATEGORY, '남은 법인이 태그를 켜 두었으면 카테고리도 남는다');
  } finally { setDataSource('mock'); }
});

test('8차 재확인 G4: 미지정 묶음의 확인 안 됨은 VM(태그) · 베어메탈(물리서버 폴더)로 따로 센다', () => {
  const map = { settings: { tagCategory: 'Team' }, corps: { A: corpOf({ services: [S('s1', 'ERP')], bmFolderRules: [{ prefix: 'DB', serviceId: 's1' }], tagEnabled: true }) } };
  const members = [{ key: 'st:a', kind: 'bm', corp: 'A', name: 'x1' }, { key: 'st:b', kind: 'bm', corp: 'A', name: 'x2' }, { key: 'iu:A:1', kind: 'vm', corp: 'A', name: 'v', folderPath: '/x', tags: null }];
  const inv = buildInventory({ members, map, pins: {}, bmFolderOf: null, bmFolderUnread: true });
  const bmG = inv.queues.unassigned.find((g) => g.bm);
  assert.equal(bmG.uncheckedBm, 2); assert.equal(bmG.unchecked, 0, '베어메탈을 태그 확인 안 됨으로 세지 않는다');
  const vmG = inv.queues.unassigned.find((g) => g.vm);
  assert.equal(vmG.unchecked, 1);
});

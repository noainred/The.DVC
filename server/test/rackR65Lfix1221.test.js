// 랙 실장도 — 2026-12-21 65회차 R65L-1(L 재현 · 메인 재현 · 64회차 수정이 만든 것 · 낮음) 회귀.
//   64회차 판 가림 집계는 법인 글을 다시 읽을 때마다 재료 흡수 · 첫 마디 · 출처부터 다시 해(`censusCorpRead` 의 `censusMaterial`) 대조 창이 '흡수 + 파생 + 색인 + 읽기' 로 넓어졌다 —
//   등록부 6만 · 조회 계정 동시 · 큰 법인에 사람 속도(약 2초) 쓰기에서 재료는 그대로인데 503 이 났다(L 25/28 · 63 판 0/28). 이제 법인 글은
//   ① 재료 흡수 표식 뒤에 그 법인 쓰기가 없으면 재료 순간의 글(64회차 그대로) ② 아니면 읽기 직전 새 표식으로 대조한 읽기 순간의 글 — 다시 읽을 때 재료를 흡수하지 않는다 —
//   이고, ② 로 센 법인이 있으면 다 센 뒤 흡수 한 번으로 재료 세대를 확인해 바뀌었으면 처음 법인부터 새 재료로 센다(`routes/api/rack.js censusCount`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr65lfix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}`, on() {}, socket: { on() {}, destroyed: false } };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin'); const OPU = U('op-u', 'operator', ['vc-b']);
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }, { id: 'vc-b', name: 'b', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
dc.addDatacenter({ id: 'us', name: 'US' }); dc.setVcenterDatacenter('vc-b', 'us');
const srv = (n, host, vc = 'vc-b') => ({ name: `s${n}`, username: 'root', password: 'x', serviceTag: `SVR${String(n).padStart(3, '0')}`, vcenterId: vc, id: `q${n}`, host });
// 등록부: kr 서버 하나 · 지울 기록 넷(등록했다가 뺀다 — 기록에 남아 계속 가린다 · 넷째는 kr 글에 적는다)
registry.importServers([srv(1, 'idrac-kr01.mgmt.example', 'vc-a'), srv(11, 'idrac-gone1.mgmt.example'), srv(12, 'idrac-gone2.mgmt.example'), srv(13, 'idrac-gone3.mgmt.example'), srv(14, 'idrac-gone4.mgmt.example', 'vc-a')]);
const op = async (body) => { const r = await call('POST /tools/rack/op', { user: ADMIN, body }); assert.equal(r.statusCode, 200, JSON.stringify(r.body)); return r.body; };
const ks = (await op({ op: 'site.add', corpId: 'kr', name: 'KS' })).id; const kroom = (await op({ op: 'room.add', siteId: ks, name: 'KR-R' })).id;
const kroom2 = (await op({ op: 'room.add', siteId: ks, name: 'KR-R2' })).id;   // kr 전산실 둘 — 그 사이 양보 틈에 끼운다
let krev = 0; const krk = await op({ op: 'rack.add', roomId: kroom, rev: krev, rack: { name: 'K1', heightU: 42 } }); krev = krk.rev;
krev = (await op({ op: 'place.add', rackId: krk.id, rev: krev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: 'plain kr' } })).rev;
const GONE4 = 'bmc idrac-gone4.mgmt.example kr';
krev = (await op({ op: 'place.add', rackId: krk.id, rev: krev, place: { face: 'full', uStart: 3, uSize: 1, kind: 'other', label: GONE4 } })).rev;
await op({ op: 'rack.add', roomId: kroom2, rev: 0, rack: { name: 'K2', heightU: 42 } });
const us = (await op({ op: 'site.add', corpId: 'us', name: 'USS' })).id; const uroom = (await op({ op: 'room.add', siteId: us, name: 'US-R' })).id;
let urev = 0; const urk = await op({ op: 'rack.add', roomId: uroom, rev: urev, rack: { name: 'U1', heightU: 42 } }); urev = urk.rev;
const GONE = (n) => `bmc idrac-gone${n}.mgmt.example x`;
for (const n of [1, 2, 3]) urev = (await op({ op: 'place.add', rackId: urk.id, rev: urev, place: { face: 'full', uStart: n * 2, uSize: 1, kind: 'other', label: GONE(n) } })).rev;
for (const n of [11, 12, 13, 14]) registry.removeServer(`q${n}`);
const census = () => call('GET /tools/rack/mask-census', { user: ADMIN });
const viewerLabels = async () => ((await call('GET /tools/rack/room/:id', { user: OPU, params: { id: uroom } })).body?.places || []).map((p) => p.label);
const addUs = async (label, u) => { urev = (await op({ op: 'place.add', rackId: urk.id, rev: urev, place: { face: 'full', uStart: u, uSize: 1, kind: 'other', label } })).rev; };
const forget = async (n) => {
  const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  const item = (seen.body?.stale || []).find((x) => (x.key || '').includes(`idrac-gone${n}`));
  assert.ok(item, JSON.stringify(seen.body?.stale));
  await op({ op: 'mask.forget', items: [{ kind: item.kind, key: item.key }] });
};
const hitOf = (c, text) => c.body.samples.find((s) => s.text === text)?.hits || [];
/** 갈고리를 걸고 집계 — `on(corpId, try, where)` 가 한 번 일을 하고 기록을 남긴다. */
async function censusWith(on) {
  const log = [];
  RT._setCensusRoomPauseForTest(async (c, i, w) => { log.push(`${c}:${i}:${w}`); await on(c, i, w); });
  try { return { c: await census(), log }; } finally { RT._setCensusRoomPauseForTest(null); }
}


test('R65L-1 ① 법인을 읽는 동안 그 법인 쓰기 — 그 법인만 다시 읽고 재료는 다시 흡수하지 않는다 · 다 센 뒤 흡수 한 번(64회차 판: 다시 읽을 때마다 재료 흡수)', async () => {
  const before = await census(); assert.equal(before.statusCode, 200);
  let did = false;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'us' && i === 0 && w === 'room' && !did) { did = true; await addUs('plain us r1', 8); }
  });
  assert.equal(c.statusCode, 200); assert.ok(did);
  assert.ok(log.includes('us:1:index') && !log.includes('us:2:index'), log.join(' '));
  assert.deepEqual(log.filter((x) => x.endsWith(':material')), ['null:0:material'], `재료 흡수는 처음 한 번: ${log.join(' ')}`);
  assert.deepEqual(log.filter((x) => x.endsWith(':final')), ['null:0:final'], log.join(' '));   // 읽기 순간의 글로 센 법인 — 다 센 뒤 재료 세대 확인
  assert.equal(c.body.fields.label.total, before.body.fields.label.total + 1);
  assert.equal(c.body.material.hosts, before.body.material.hosts);
});

test('R65L-1 ② 법인을 읽는 동안 매번 그 법인 쓰기 — STABLE_TRIES 번 다시 읽고 503 + 사유 · 그동안 재료 흡수는 처음 한 번뿐 · 잠금 풀림', async () => {
  let u = 9;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'us' && w === 'room') { u += 1; await addUs('plain us churn', u); }
  });
  assert.equal(c.statusCode, 503, JSON.stringify(c.body));
  assert.equal(c.body.code, 'ledgerBusy');
  assert.match(c.body.reason, /세는 동안 랙 원장이나 가림 재료가 계속 바뀌어/);
  assert.equal(log.filter((x) => /^us:\d+:index$/.test(x)).length, RT.STABLE_TRIES, log.join(' '));
  assert.deepEqual(log.filter((x) => x.endsWith(':material')), ['null:0:material'], log.join(' '));
  assert.equal((await census()).statusCode, 200);
});

test('R65L-1 ③ 앞 법인을 읽는 동안 뒤 법인 쓰기 — 뒤 법인은 다시 읽지 않고 읽기 순간의 글 · 재료는 그대로(처음부터 다시 세지 않는다)', async () => {
  const before = await census();
  let did = false;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'kr' && i === 0 && w === 'room' && !did) { did = true; await addUs('plain us r3', 20); }
  });
  assert.equal(c.statusCode, 200); assert.ok(did);
  assert.ok(!log.includes('us:1:index') && !log.includes('kr:1:index'), log.join(' '));
  assert.equal(log.filter((x) => x === 'kr:0:index').length, 1, log.join(' '));
  assert.ok(log.includes('null:0:final'), log.join(' '));
  assert.equal(c.body.fields.label.total, before.body.fields.label.total + 1);
});

test('R65L-1 ④ 그 법인을 읽는 동안 서버 등록 + 그 주소를 그 법인 이름에 — 다 센 뒤 흡수가 새 재료를 보고 처음부터(글 +1 · 주소 가림 +1 · 재료 수 +1)', async () => {
  const base = await census(); assert.equal(base.statusCode, 200);
  let did = false;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'us' && i === 0 && w === 'room' && !did) {
      did = true;
      registry.importServers([srv(3, 'idrac-new65.mgmt.example')]);
      await addUs('bmc idrac-new65.mgmt.example x', 22);
    }
  });
  assert.equal(c.statusCode, 200); assert.ok(did);
  assert.equal(c.body.fields.label.total, base.body.fields.label.total + 1);
  assert.equal(c.body.fields.label.addr, base.body.fields.label.addr + 1);
  assert.deepEqual(hitOf(c, 'bmc idrac-new65.mgmt.example x'), ['addr']);
  assert.equal(c.body.material.hosts, base.body.material.hosts + 1);
  assert.equal(log.filter((x) => x.endsWith(':material')).length, 2, log.join(' '));   // 처음 + 처음부터 다시 센 회차
  assert.equal(log.filter((x) => x === 'kr:0:index').length, 2, log.join(' '));
});

test('R65L-1 ⑤ 읽기 순간의 글로 센 뒤 · 다 센 뒤 흡수 앞에 기록이 바뀌면(조회 계정 요청이 새 서버를 흡수) 처음부터 — 섞인 재료로 세지 않는다', async () => {
  const base = await census();
  let did = false; let fin = 0;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'kr' && i === 0 && w === 'room' && !did) {
      did = true;
      registry.importServers([srv(4, 'idrac-new66.mgmt.example')]);
      await addUs('bmc idrac-new66.mgmt.example x', 24);
    }
    if (w === 'final') { fin += 1; if (fin === 1) assert.equal((await call('GET /tools/rack/room/:id', { user: OPU, params: { id: uroom } })).statusCode, 200); }
  });
  assert.equal(c.statusCode, 200); assert.ok(did);
  assert.equal(c.body.fields.label.addr, base.body.fields.label.addr + 1);
  assert.equal(c.body.material.hosts, base.body.material.hosts + 1);
  assert.equal(log.filter((x) => x.endsWith(':material')).length, 2, log.join(' '));
});

test('R65L-1 ⑦ 그 법인을 읽는 동안 인벤토리에 새 태그 + 그 태그를 그 법인 이름에 — 다 센 뒤 흡수도 인벤토리 태그까지(처음 재료와 같은 꼴) · 처음부터(태그 가림 +1)', async () => {
  const invCache = await import(`${S}/idrac/invCache.js`);
  const base = await census(); assert.equal(base.statusCode, 200);
  let did = false;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'us' && i === 0 && w === 'room' && !did) {
      did = true;
      invCache.setInventory('q1', { system: { serviceTag: 'INVNEW65Q' }, collectedAt: Date.now() });
      await addUs('node INVNEW65Q x', 26);
    }
  });
  assert.equal(c.statusCode, 200); assert.ok(did);
  assert.deepEqual(hitOf(c, 'node INVNEW65Q x'), ['tag']);
  assert.equal(c.body.fields.label.tag, base.body.fields.label.tag + 1);
  assert.equal(c.body.material.tags, base.body.material.tags + 1);
  assert.equal(log.filter((x) => x.endsWith(':material')).length, 2, log.join(' '));
});

test('R65L-1 ⑥ 쓰기 없음 — 다 센 뒤 흡수를 하지 않는다(모든 법인이 재료 순간의 글) · 기록 지우기만이면 지우기 앞 한 순간 그대로(64회차 ② 와 같음)', async () => {
  const { c, log } = await censusWith(async () => {});
  assert.equal(c.statusCode, 200);
  assert.ok(!log.some((x) => x.endsWith(':final')), log.join(' '));
  assert.deepEqual(log.filter((x) => x.endsWith(':material')), ['null:0:material']);
});

test('R65L-1 배선 — 법인 다시 읽기에서 재료를 흡수하지 않는다 · 표식 둘(재료 · 읽기 직전) · 다 센 뒤 흡수는 읽기 순간의 법인이 있을 때만 · 처음부터 다시는 새 재료', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const read = src.slice(src.indexOf('async function censusCorpRead('), src.indexOf('async function maskCensus('));
  assert.ok(!/censusMaterial\(|absorbFleet\(/.test(read), '법인 읽기에서 재료를 흡수하지 않는다');
  assert.match(read, /const mark = R\.ledgerMark\(\);\s*const ids = await R\.ledgerCorpIds\(\);/, '새 표식은 읽기 직전');
  assert.match(read, /if \(!R\.ledgerChanged\(M\.mark, \[corpId\]\)\) return \{ t, corpIdx, at: 'material' \};\s*if \(!R\.ledgerChanged\(mark, \[corpId\]\)\) return \{ t, corpIdx, at: 'read' \};/, '재료 표식 먼저');
  const mc = src.slice(src.indexOf('async function maskCensus('), src.indexOf('async function censusCount('));
  assert.match(mc, /for \(let round = 0; round < STABLE_TRIES; round \+= 1\) \{[\s\S]*const M = await censusMaterial\(pause\);[\s\S]*censusCount\(req, corpIds, pause, M\)/);
  const cc = src.slice(src.indexOf('async function censusCount('), src.indexOf('async function treeDemoMarks('));
  assert.match(cc, /if \(at === 'read'\) readMoment = true;/);
  assert.match(cc, /if \(readMoment\) \{[\s\S]{0,200}if \(\(await absorbFleet\(null, \{ forceInv: true \}\)\) !== M\.gen\) return \{ restart: true \};/);
});

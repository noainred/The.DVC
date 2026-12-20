// 랙 실장도 26회차 R26L-2(재현): 판 상세(versionDetail)는 판 풀기 · 검사 · 차이 두 번이 양보 없는 한 덩어리였고(장비 2만 대 회당 약 0.35초 · 최대 0.6초 정지),
//   비관리자 요청도 응답에서 버릴 '되돌리기 미리 보기' 를 계산했다.
//   ① 시간 · 양보: 원장 읽기는 한 시점(첫 양보 앞) · 계산 단계 사이에 양보 ② restore:false 는 미리 보기를 계산하지 않고 차이 · 가림 재료(_tags)는 같다
//   ③ 라우트: 비관리자는 restore:false · 관리자 결과는 비관리자도 쓴다 ④ 같은 키 계산은 하나 ⑤ 계산 도중 캐시가 비워지면 그 결과를 넣지 않는다
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackvd-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp;
process.env.RACK_DB = path.join(tmp, 'rack.db');
process.env.RACK_SELF_CHECK = '1';

const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const L = await import(`${S}/rack/layout.js`);
const strip = (await import('./_stripComments.js')).stripComments;

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; },
    setHeader(k, v) { this.headers[k] = v; }, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = [], writeVcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters } });
const ADMIN = U('admin', 'admin');
const OP_A = U('op-a', 'operator', ['vc-a']);   // 범위 비관리자 — 시리얼을 가리는 판본
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
const runs = () => R._detailCacheForTest().runs;
const lastKey = () => R._detailCacheForTest().keys.at(-1);

let BIG_VIDS = [];
test('준비 — 큰 법인(데모 넣기 · 장비 6,000대)을 먼저(쓴 적 없는 원장) · 작은 법인 kr', async () => {
  const N = 6000; let k = 0; const rooms = [];
  for (let m = 0; k < N; m += 1) {
    const racks = [];
    for (let r = 0; r < 150 && k < N; r += 1) {
      const places = [];
      for (let u = 1; u <= 40 && k < N; u += 1, k += 1) places.push(L.cleanPlaceInput({ face: 'full', uStart: u, uSize: 1, kind: 'server', label: `srv-${k}`, model: 'PowerEdge R650', serial: `B${String(k).padStart(7, '0')}`, ratedW: 1100, opW: 380, weightKg: 21 }).value);
      racks.push({ input: L.cleanRackInput({ name: `R${m}-${r}`, heightU: 42 }).value, places });
    }
    rooms.push({ name: `Room-${m}`, racks });
  }
  await R.demoSeedBegin({ types: [] });
  await R.demoSeedCorp({ corpId: 'big', sites: [{ name: 'S', rooms }] });
  const roomId = (await R.listTree(null)).rooms[0].id; const room = await R.getRoom(roomId); let rev = room.room.rev;
  for (let i = 0; i < 8; i += 1) rev = (await R.updatePlace({ roomId, rev, user: 'u', id: room.places[i].id, input: { label: `x${i}` } })).rev;
  BIG_VIDS = (await R.listVersions('big')).map((v) => v.id);
  assert.ok(BIG_VIDS.length >= 8);
  store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'vc-a', status: 'ok' }], hosts: [], vms: [] };
  dc.addDatacenter({ id: 'kr', name: 'KR 법인' }); dc.setVcenterDatacenter('vc-a', 'kr');
});

test('① 큰 판 상세는 계산 도중 이벤트 루프에 양보한다(먼저 걸어 둔 타이머가 끝나기 전에 돈다) · 읽기는 첫 양보 앞', async () => {
  let fired = false; setTimeout(() => { fired = true; }, 0);
  const t0 = performance.now();
  const d = await R.versionDetail('big', BIG_VIDS[2], { restore: true });
  const el = performance.now() - t0;
  assert.ok(d?.readable && d.restore, '미리 보기 포함');
  assert.ok(el > 40, `측정할 만큼 커야 뜻이 있다(실제 ${el.toFixed(0)}ms)`);
  assert.equal(fired, true, `양보가 없으면 타이머가 계산 뒤에야 돈다(${el.toFixed(0)}ms)`);
  // 원장 읽기(판 · 앞 판 · 지금 원장 · 랙 종류)는 모두 첫 양보(step) 앞 — 양보 뒤에 핸들을 만지면 다른 쓰기 · 닫힌 핸들과 섞인다
  const src = strip(fs.readFileSync(path.resolve(HERE, '../src/rack/db.js'), 'utf8'));
  const body = src.slice(src.indexOf('async function versionDetailRaw('), src.indexOf('export async function restoreVersion('));
  const firstStep = body.indexOf('await step()');
  assert.ok(firstStep > 0);
  for (const m of body.matchAll(/db\.prepare\(|currentSnapshot\(/g)) assert.ok(m.index < firstStep, `원장 읽기가 양보 뒤에 있다: ${body.slice(m.index, m.index + 60)}`);
  assert.ok((body.match(/await step\(\);/g) || []).length >= 5, '단계 사이 양보');
  // 28회차 ⑧: 시작한 계산은 끝까지 간다 — 단계 사이에 양보만 하고 끊김으로 멈추지 않는다(멈추면 시한 뒤 다시 보낸 요청이 처음부터 한다 — R28L-2)
  assert.match(body, /const step = async \(\) => \{\s*if \(performance\.now\(\) - last < 15\) return;\s*await nextLoopTurn\(\); last = performance\.now\(\);\s*\};/);
  assert.doesNotMatch(body, /aborted|detailAborted|signal/, '계산 본체는 끊김을 보지 않는다');
});

let kr;
test('② restore:false — 미리 보기는 계산하지 않고(null) 차이 · 가림 재료(지금 원장의 시리얼 포함)는 restore:true 와 같다', async () => {
  const sid = (await op({ op: 'site.add', corpId: 'kr', name: 'KR-1' })).body.id;
  const rid = (await op({ op: 'room.add', siteId: sid, name: 'R1' })).body.id;
  const rk = (await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'A1', heightU: 42 } })).body;
  const p = await op({ op: 'place.add', rackId: rk.id, rev: rk.rev, place: { face: 'full', uStart: 1, uSize: 2, kind: 'server', label: 'DEV OLDSER01', serial: 'OLDSER01' } });
  assert.equal(p.statusCode, 200, JSON.stringify(p.body));
  const vAdd = (await R.listVersions('kr'))[0].id;   // 장비를 넣은 판
  const u = await op({ op: 'place.update', id: p.body.id, rev: p.body.rev, place: { serial: 'NEWSER02' } });   // 그 뒤 시리얼이 바뀜(지금 원장에만 NEWSER02)
  assert.equal(u.statusCode, 200, JSON.stringify(u.body));
  kr = { sid, rid, vAdd };
  const seen = (into) => (name, tags) => { into.push([name, [...tags].sort()]); return name; };
  const a = []; const b = [];
  const r0 = runs();
  const slim = await R.versionDetail('kr', vAdd, { maskItem: seen(b), restore: false });   // 먼저(미리 보기를 담은 결과가 캐시에 없을 때)
  const full = await R.versionDetail('kr', vAdd, { maskItem: seen(a), restore: true });
  assert.equal(runs(), r0 + 2, '각자 계산');
  assert.ok(full.restore && full.restore.items.length > 0, '관리자 판본은 미리 보기');
  assert.equal(slim.restore, null, '미리 보기 없음');
  assert.deepEqual(slim.changes, full.changes);
  // 51회차 R51L-1: 되돌리기의 '없어진 랙 종류' 서명(restoreTypes)은 미리 보기와 함께 관리자 판본에만 — 나머지는 같다
  const { restoreTypes, ...fullRest } = full;
  assert.equal(restoreTypes, '', '없어진 랙 종류 없음');
  assert.equal('restoreTypes' in slim, false);
  assert.deepEqual({ ...slim, restore: null }, { ...fullRest, restore: null });
  const aChanges = a.slice(0, b.length);   // full 은 changes 다음에 restore 항목을 부른다
  assert.deepEqual(b, aChanges, '차이 항목의 가림 재료가 같다');
  const placeTags = b.find(([name]) => /DEV/.test(name))?.[1];
  assert.deepEqual(placeTags, ['NEWSER02', 'OLDSER01'], '지금 원장의 시리얼도 가림 재료에 든다(예전과 같은 가림)');
});

test('③ 라우트: 비관리자 요청은 미리 보기를 계산하지 않는다 · 관리자가 계산한 결과는 비관리자도 쓴다', async () => {
  const vid = (await R.listVersions('kr'))[0].id;   // 아직 아무도 열지 않은 최신 판
  const r0 = runs();
  const o1 = await call('GET /tools/rack/versions/:vid', { user: OP_A, params: { vid: String(vid) }, query: { corp: 'kr' } });
  assert.equal(o1.statusCode, 200, JSON.stringify(o1.body)); assert.equal(o1.body.restore, null);
  assert.equal(runs(), r0 + 1); assert.equal(lastKey().at(-1), '-', '비관리자 → 미리 보기 없는 계산');
  const a1 = await call('GET /tools/rack/versions/:vid', { user: ADMIN, params: { vid: String(vid) }, query: { corp: 'kr' } });
  assert.equal(a1.statusCode, 200); assert.ok(a1.body.restore, '관리자 → 미리 보기');
  assert.equal(runs(), r0 + 2); assert.equal(lastKey().at(-1), 'r');
  const o2 = await call('GET /tools/rack/versions/:vid', { user: OP_A, params: { vid: String(vid) }, query: { corp: 'kr' } });
  assert.deepEqual(o2.body, o1.body, '같은 응답');
  const a2 = await call('GET /tools/rack/versions/:vid', { user: ADMIN, params: { vid: String(vid) }, query: { corp: 'kr' } });
  assert.deepEqual(a2.body, a1.body);
  assert.equal(runs(), r0 + 2, '두 번째는 둘 다 캐시');
  // 관리자가 먼저 열면(미리 보기를 담은 결과) 비관리자는 계산하지 않고 그 결과에서 미리 보기만 뺀다
  const vOld = (await R.listVersions('kr')).at(-1).id;
  const r1 = runs();
  const a3 = await call('GET /tools/rack/versions/:vid', { user: ADMIN, params: { vid: String(vOld) }, query: { corp: 'kr' } });
  assert.equal(a3.statusCode, 200); assert.equal(runs(), r1 + 1);
  const o3 = await call('GET /tools/rack/versions/:vid', { user: OP_A, params: { vid: String(vOld) }, query: { corp: 'kr' } });
  assert.equal(o3.statusCode, 200); assert.equal(o3.body.restore, null);
  assert.equal(runs(), r1 + 1, '관리자가 계산한 결과를 쓴다(다시 계산하지 않는다)');
  const route = strip(fs.readFileSync(path.resolve(HERE, '../src/routes/api/rack.js'), 'utf8'));
  assert.match(route, /const opts = mask\.admin \? \{ restore: true \} : \{ maskRow: mask\.row, maskItem: mask\.name, restore: false \};\s*return \{ mask, d: await R\.versionDetail\(corpId, Number\(req\.params\.vid\), \{ \.\.\.opts, signal: ac\.signal \}\) \};/);
});

test('④ 같은 키의 계산은 하나 — 동시 두 요청 · 미리 보기 계산 중의 비관리자 요청', async () => {
  const [v1, v2, v3] = BIG_VIDS.slice(3, 6);
  let r0 = runs();
  const [x, y] = await Promise.all([R.versionDetail('big', v1, { restore: true }), R.versionDetail('big', v1, { restore: true })]);
  assert.equal(runs(), r0 + 1); assert.deepEqual(x, y); assert.notEqual(x, y, '사본을 돌려준다');
  r0 = runs();
  const [f, s] = await Promise.all([R.versionDetail('big', v2, { restore: true }), R.versionDetail('big', v2, { restore: false })]);
  assert.equal(runs(), r0 + 1, '미리 보기를 담는 계산을 함께 쓴다'); assert.ok(f.restore); assert.ok(s.restore, '함께 쓴 결과(미리 보기는 라우트가 비관리자 응답에서 뺀다)');
  r0 = runs();
  await Promise.all([R.versionDetail('big', v3, { restore: false }), R.versionDetail('big', v3, { restore: true })]);
  assert.equal(runs(), r0 + 2, '미리 보기 없는 계산은 미리 보기 요청을 채우지 못한다');
  assert.equal(R._detailCacheForTest().inflight, 0, '끝나면 진행 중 표에서 빠진다');
});

test('⑤ 계산 도중 캐시가 비워지면(새 핸들 · 데모 정리) 그 결과를 넣지 않는다 — 결과는 그대로 돌려준다', async () => {
  const vid = BIG_VIDS[6];
  const p = R.versionDetail('big', vid, { restore: true });
  let settled = false; p.finally(() => { settled = true; });
  while (!settled && R._detailCacheForTest().inflight === 0) await new Promise((r) => setImmediate(r));
  assert.equal(settled, false, '계산이 양보하는 동안 비워야 시험이 뜻이 있다');
  R._closeForTest();   // clearDetailCache — 읽기는 이미 끝났다(양보 뒤에는 핸들을 만지지 않는다)
  const d = await p;
  assert.ok(d?.readable && d.restore, '결과는 그대로');
  assert.deepEqual(R._detailCacheForTest().keys, [], '비운 뒤의 결과는 캐시에 넣지 않는다');
});

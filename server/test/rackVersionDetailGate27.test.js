// 랙 실장도 27회차 R27L-1(재현): 26회차가 판 상세 계산에 양보를 넣은 뒤, 서로 다른 판의 상세가 동시에 돌면 이벤트 루프 한 바퀴에 계산마다 한 단계씩 이어 붙어
//   정지가 '단계 × 동시 수' 가 되고(장비 2만 대 · 판 10개 동시 최대 1,115ms — 순서대로면 215ms) 판 2~3개씩을 함께 쥐어 힙 최고 +290MB 였다(26회차 전 요청당 약 0.5초 한 덩어리).
//   ① 계산은 한 번에 하나(들어온 순서) ② 줄 서 있는 동안 받을 사람이 떠나면 시작하지 않는다 ③ 같은 계산을 기다리는 다른 요청이 있으면 계속한다
//   ④ 모두 떠나면 도는 계산도 다음 단계에서 멈추고 캐시에 넣지 않는다 ⑤ 줄 선 사이 원장이 바뀌면 옛 키에 넣지 않는다 ⑥ 라우트: 떠난 요청에 응답하지 않고 줄에서 빠진다
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackvdg-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp;
process.env.RACK_DB = path.join(tmp, 'rack.db');
process.env.RACK_SELF_CHECK = '1';

const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const L = await import(`${S}/rack/layout.js`);

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
function fakeRes() {
  const res = { statusCode: 200, headers: {}, body: undefined, writableEnded: false, closeFn: null,
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.writableEnded = true; return this; },
    setHeader(k, v) { this.headers[k] = v; }, end(b) { this.raw = b; this.writableEnded = true; return this; }, on(ev, fn) { if (ev === 'close') this.closeFn = fn; } };
  return res;
}
async function run(key, { user, params = {}, query = {}, body = {} }, res = fakeRes()) {
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
const op = (body) => run('POST /tools/rack/op', { user: ADMIN, body });
const st = (o) => R._detailCacheForTest(o);
const turn = () => new Promise((r) => { setImmediate(r); });
const until = async (cond, what, ms = 20000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error(`기다림 시한: ${what}`); await turn(); } };
const keyHas = (corp, vid) => st().keys.some((k) => k[0] === corp && k[1] === String(vid));

let V = [];
test('준비 — 큰 법인(장비 6,000대 · 판 15개 넘게) · 작은 법인 kr', async () => {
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
  for (let i = 0; i < 16; i += 1) rev = (await R.updatePlace({ roomId, rev, user: 'u', id: room.places[i].id, input: { label: `x${i}` } })).rev;
  V = (await R.listVersions('big')).map((v) => v.id);
  assert.ok(V.length >= 16);
  store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'vc-a', status: 'ok' }], hosts: [], vms: [] };
  dc.addDatacenter({ id: 'kr', name: 'KR 법인' }); dc.setVcenterDatacenter('vc-a', 'kr');
});

test('① 서로 다른 판 다섯을 동시에 — 계산은 한 번에 하나(들어온 순서) · 모두 받는다', async () => {
  st({ resetPeak: true });
  const r0 = st().runs;
  const order = [];
  const ds = await Promise.all(V.slice(1, 6).map((v) => R.versionDetail('big', v, { restore: true }).then((d) => { order.push(v); return d; })));
  assert.ok(ds.every((d) => d?.readable && d.restore), '모두 미리 보기까지');
  assert.equal(st().runs, r0 + 5);
  assert.equal(st().peak, 1, '동시에 도는 계산은 하나(양보 단계가 한 바퀴에 이어 붙지 않는다)');
  assert.deepEqual(order, V.slice(1, 6), '들어온 순서로 끝난다');
  assert.equal(st().inflight, 0);
});

test('② 줄 서 있는 동안 받을 사람이 떠나면 그 계산은 시작하지 않는다 — 앞뒤 요청은 그대로', async () => {
  const [va, vb, vc] = V.slice(6, 9);
  const r0 = st().runs; const s0 = st().skipped;
  const acB = new AbortController();
  const a = R.versionDetail('big', va, { restore: true });
  const b = R.versionDetail('big', vb, { restore: true, signal: acB.signal });
  const c = R.versionDetail('big', vc, { restore: true });
  await until(() => st().inflight === 3, '세 요청이 줄에 섰다');
  acB.abort();
  await assert.rejects(b, (e) => e.code === 'aborted');
  const [da, dcx] = await Promise.all([a, c]);
  assert.ok(da?.readable && dcx?.readable);
  assert.equal(st().runs, r0 + 2, '떠난 요청의 계산은 돌지 않았다');
  assert.equal(st().skipped, s0 + 1);
  assert.ok(keyHas('big', va) && keyHas('big', vc) && !keyHas('big', vb));
  assert.equal(st().inflight, 0);
  await assert.rejects(R.versionDetail('big', vb, { restore: true, signal: acB.signal }), (e) => e.code === 'aborted', '이미 끊긴 신호는 줄에 서지 않는다');
  assert.equal(st().inflight, 0);
});

test('③ 같은 계산을 기다리는 다른 요청이 있으면 한 요청이 떠나도 계속한다', async () => {
  const v = V[9];
  const r0 = st().runs;
  const ac1 = new AbortController(); const ac2 = new AbortController();
  const p1 = R.versionDetail('big', v, { restore: true, signal: ac1.signal });
  const p2 = R.versionDetail('big', v, { restore: true, signal: ac2.signal });
  await until(() => st().active === 1, '계산이 시작됐다');
  ac1.abort();
  await assert.rejects(p1, (e) => e.code === 'aborted');
  const d = await p2;
  assert.ok(d?.readable && d.restore, '남은 요청은 결과를 받는다');
  assert.equal(st().runs, r0 + 1);
  assert.ok(keyHas('big', v), '끝까지 돈 결과는 캐시에');
});

test('④ 모두 떠나면 도는 계산도 다음 단계에서 멈추고 캐시에 넣지 않는다 — 다음 요청은 곧바로 돈다', async () => {
  const [vd, ve] = V.slice(10, 12);
  const s0 = st().skipped;
  st({ resetPeak: true });
  const ac = new AbortController();
  const d = R.versionDetail('big', vd, { restore: true, signal: ac.signal });
  await until(() => st().active === 1, '계산이 시작됐다');
  ac.abort();
  await assert.rejects(d, (e) => e.code === 'aborted');
  assert.equal(st().inflight, 0, '진행 표에서 곧바로 빠진다');
  const e = await R.versionDetail('big', ve, { restore: true });
  assert.ok(e?.readable);
  await until(() => st().active === 0, '멈춘 계산이 끝났다');
  assert.equal(keyHas('big', vd), false, '멈춘 계산의 결과는 없다(끝까지 돌았으면 캐시에 들어갔다)');
  assert.equal(st().skipped, s0, '시작한 뒤 떠난 것은 건너뜀이 아니다');
  assert.equal(st().peak, 1);
});

test('⑤ 줄 선 사이 원장이 바뀌면(새 판) 계산은 그때 원장으로 하고 옛 키에는 넣지 않는다', async () => {
  const sid = (await op({ op: 'site.add', corpId: 'kr', name: 'KR-1' })).body.id;
  const rid = (await op({ op: 'room.add', siteId: sid, name: 'R1' })).body.id;
  const rk = (await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'A1', heightU: 42 } })).body;
  const p = await op({ op: 'place.add', rackId: rk.id, rev: rk.rev, place: { face: 'full', uStart: 1, uSize: 2, kind: 'server', label: 'DEV-1', serial: 'SER00001' } });
  assert.equal(p.statusCode, 200, JSON.stringify(p.body));
  const vAdd = (await R.listVersions('kr'))[0].id;
  const blocker = R.versionDetail('big', V[12], { restore: true });   // 줄을 붙잡는다
  const k = R.versionDetail('kr', vAdd, { restore: true });
  await until(() => st().inflight === 2, '두 요청이 줄에 섰다');
  const u = await op({ op: 'place.update', id: p.body.id, rev: p.body.rev, place: { label: 'DEV-1-NEW' } });   // 줄 선 사이 새 판
  assert.equal(u.statusCode, 200, JSON.stringify(u.body));
  await blocker;
  const d = await k;
  assert.ok(d?.readable);
  // 줄 서기 전 원장 = 이 판(차이 0) · 계산할 때 원장 = 이름이 바뀐 원장(차이 1) — 계산은 그때 원장으로
  assert.equal(d.restore.items.length, 1, `미리 보기는 계산할 때의 원장과의 차이 ${JSON.stringify(d.restore.items)}`);
  assert.equal(keyHas('kr', vAdd), false, '옛 최신 판 키에 넣지 않는다');
  const r0 = st().runs;
  await R.versionDetail('kr', vAdd, { restore: true });
  assert.equal(st().runs, r0 + 1, '다음 요청은 새 키로 계산');
  assert.ok(keyHas('kr', vAdd));
});

test('⑥ 라우트: 받을 사람이 줄에서 떠나면 응답하지 않고 계산도 하지 않는다 · 남아 있으면 응답한다', async () => {
  const blocker = R.versionDetail('big', V[13], { restore: true });
  const s0 = st().skipped;
  const gone = fakeRes();
  const p = run('GET /tools/rack/versions/:vid', { user: ADMIN, params: { vid: String(V[14]) }, query: { corp: 'big' } }, gone);
  await until(() => !!gone.closeFn && st().inflight === 2, '라우트 요청이 줄에 섰다');
  gone.closeFn();
  await p;
  assert.equal(gone.body, undefined, '떠난 요청에 응답(오류 포함)을 쓰지 않는다');
  assert.equal(gone.statusCode, 200);
  await blocker;
  assert.equal(st().skipped, s0 + 1, '그 계산은 시작하지 않았다');
  const ok = await run('GET /tools/rack/versions/:vid', { user: ADMIN, params: { vid: String(V[14]) }, query: { corp: 'big' } });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.ok(ok.body.restore, '남아 있는 요청은 관리자 판본');
  assert.equal(typeof ok.closeFn, 'function', '라우트가 끊김 처리기를 건다');
});

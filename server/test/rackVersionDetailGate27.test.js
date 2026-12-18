// 랙 실장도 27회차 R27L-1(재현): 26회차가 판 상세 계산에 양보를 넣은 뒤, 서로 다른 판의 상세가 동시에 돌면 이벤트 루프 한 바퀴에 계산마다 한 단계씩 이어 붙어
//   정지가 '단계 × 동시 수' 가 되고(장비 2만 대 · 판 10개 동시 최대 1,115ms — 순서대로면 215ms) 판 2~3개씩을 함께 쥐어 힙 최고 +290MB 였다(26회차 전 요청당 약 0.5초 한 덩어리).
// 28회차 R28L-1 · R28L-2(재현 — 27회차가 만든 것): 요청 때 정한 키로 넣어 줄 선 사이 쓰기가 있으면 라우트가 다시 읽을 때 같은 판을 또 계산했고(R28L-1),
//   받을 사람이 모두 떠나면 도는 계산을 멈춰 시한(20초)보다 오래 걸리는 판은 다시 보내도 영원히 끝나지 않았다(R28L-2). 단순화(2026-12-08 사용자 결정):
//   ① 계산은 한 번에 하나(들어온 순서) ② 줄 서 있는 동안 받을 사람이 모두 떠나면 시작하지 않는다 ③ 같은 계산을 기다리는 다른 요청이 있으면 한 요청이 떠나도 받는다
//   ④ 시작한 계산은 모두 떠나도 끝까지 돌아 캐시에 든다 — 다시 보낸 요청은 그 계산에 붙거나 캐시로 받는다 ⑤ 캐시 키는 계산하는 시점에 정한다 — 줄 선 사이 쓰기가 있어도
//   라우트가 다시 읽을 때 캐시로 받는다 · 이미 캐시에 있으면 계산하지 않는다 ⑥ 라우트: 떠난 요청에 응답하지 않고 줄에서 빠진다 ⑦ 거절이 처리되지 않은 채 남지 않는다.
//   줄 선 사이는 계산 시간에 기대지 않고 `_holdDetailGateForTest` 로 만든다(빠른 기계에서 줄이 비어 시험이 뜻을 잃지 않게 — 28회차 R28W 추정).
import './_isolateConfig.js';
import { test, after, afterEach } from 'node:test';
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
const keyHas = (corp, vid, latest = null) => st().keys.some((k) => k[0] === corp && k[1] === String(vid) && (latest === null || k[2] === String(latest)));
const HOLDS = [];
const hold = () => { const r = R._holdDetailGateForTest(); HOLDS.push(r); return r; };
afterEach(() => { while (HOLDS.length) HOLDS.pop()(); });   // 단언이 실패해도 줄을 풀어 뒤 시험이 시한으로 번지지 않게(두 번 풀어도 무해)
const isAborted = (e) => e?.code === 'aborted';
const latestOf = async (corp) => (await R.listVersions(corp))[0].id;
const unhandled = [];
process.on('unhandledRejection', (e) => { unhandled.push(e); });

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

test('② 줄 서 있는 동안 받을 사람이 떠나면 그 계산은 시작하지 않는다 — 앞뒤 요청은 그대로 · 이미 끊긴 신호는 줄에 서지 않는다', async () => {
  const [va, vb, vc] = V.slice(6, 9);
  const r0 = st().runs; const s0 = st().skipped;
  const acB = new AbortController();
  const release = hold();
  const a = R.versionDetail('big', va, { restore: true });
  const b = R.versionDetail('big', vb, { restore: true, signal: acB.signal });
  const c = R.versionDetail('big', vc, { restore: true });
  await until(() => st().inflight === 3, '세 요청이 줄에 섰다');
  acB.abort();
  await assert.rejects(b, isAborted);
  assert.equal(st().active, 0, '줄을 붙잡은 동안 아무 계산도 시작하지 않았다');
  release();
  const [da, dcx] = await Promise.all([a, c]);
  assert.ok(da?.readable && dcx?.readable);
  assert.equal(st().runs, r0 + 2, '떠난 요청의 계산은 돌지 않았다');
  assert.equal(st().skipped, s0 + 1);
  assert.ok(keyHas('big', va) && keyHas('big', vc) && !keyHas('big', vb));
  assert.equal(st().inflight, 0);
  await assert.rejects(R.versionDetail('big', vb, { restore: true, signal: acB.signal }), isAborted, '이미 끊긴 신호');
  assert.equal(st().inflight, 0, '이미 끊긴 신호는 줄에 서지 않는다');
  assert.equal(st().skipped, s0 + 1, '줄에 서지 않았으니 건너뜀으로 세지 않는다');
});

test('③ 같은 계산을 기다리는 다른 요청이 있으면 한 요청이 떠나도 받는다 — 줄에서 · 계산 중 둘 다', async () => {
  // 줄에서 떠남
  const v = V[9];
  const r0 = st().runs;
  const ac1 = new AbortController(); const ac2 = new AbortController();
  const release = hold();
  const p1 = R.versionDetail('big', v, { restore: true, signal: ac1.signal });
  const p2 = R.versionDetail('big', v, { restore: true, signal: ac2.signal });
  await until(() => st().inflight === 1, '두 요청이 같은 계산에 붙었다');
  ac1.abort();
  await assert.rejects(p1, isAborted);
  release();
  const d = await p2;
  assert.ok(d?.readable && d.restore, '남은 요청은 결과를 받는다');
  assert.equal(st().runs, r0 + 1);
  // 계산 중 떠남
  const w = V[10];
  const ac3 = new AbortController();
  const p3 = R.versionDetail('big', w, { restore: true, signal: ac3.signal });
  const p4 = R.versionDetail('big', w, { restore: false });   // 관리자 판본(r) 계산에 붙는다
  await until(() => st().active === 1, '계산이 시작됐다');
  ac3.abort();
  await assert.rejects(p3, isAborted);
  const e = await p4;
  assert.ok(e?.readable, 'restore:false 요청도 받는다(미리 보기를 담은 결과를 쓴다 — 비관리자 응답에서 빼는 것은 라우트)');
  assert.equal(st().runs, r0 + 2);
  assert.ok(keyHas('big', w), '끝까지 돈 결과는 캐시에');
});

test('④ 시작한 계산은 받을 사람이 모두 떠나도 끝까지 돌아 캐시에 든다 — 다시 보낸 요청은 처음부터 하지 않는다(R28L-2)', async () => {
  const [vd, ve] = V.slice(11, 13);
  const r0 = st().runs; const s0 = st().skipped;
  st({ resetPeak: true });
  // 도는 동안 다시 보냄 — 그 계산에 붙는다
  const ac = new AbortController();
  const d = R.versionDetail('big', vd, { restore: true, signal: ac.signal });
  await until(() => st().active === 1, '계산이 시작됐다');
  ac.abort();
  await assert.rejects(d, isAborted);
  assert.equal(st().inflight, 1, '도는 계산은 진행 표에 남는다');
  const again = await R.versionDetail('big', vd, { restore: true });
  assert.ok(again?.readable && again.restore);
  assert.equal(st().runs, r0 + 1, '다시 보낸 요청은 도는 계산에 붙는다');
  // 다 돈 뒤 다시 보냄 — 캐시로 받는다
  const ac2 = new AbortController();
  const e = R.versionDetail('big', ve, { restore: true, signal: ac2.signal });
  await until(() => st().active === 1, '두 번째 계산이 시작됐다');
  ac2.abort();
  await assert.rejects(e, isAborted);
  await until(() => st().active === 0 && st().inflight === 0, '떠난 계산이 끝났다');
  assert.ok(keyHas('big', ve), '아무도 기다리지 않아도 끝까지 돈 결과는 캐시에');
  const later = await R.versionDetail('big', ve, { restore: true });
  assert.ok(later?.readable && later.restore);
  assert.equal(st().runs, r0 + 2, '캐시로 받는다(계산 없음)');
  assert.equal(st().skipped, s0, '시작한 뒤 떠난 것은 건너뜀이 아니다');
  assert.equal(st().peak, 1);
});

let kr = null;
test('⑤ 캐시 키는 계산하는 시점에 — 줄 선 사이 새 판이 생겨도 그 원장으로 계산해 그 키로 넣는다 · 이미 캐시에 있으면 계산하지 않는다(R28L-1)', async () => {
  const sid = (await op({ op: 'site.add', corpId: 'kr', name: 'KR-1' })).body.id;
  const rid = (await op({ op: 'room.add', siteId: sid, name: 'R1' })).body.id;
  const rk = (await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'A1', heightU: 42 } })).body;
  const p = await op({ op: 'place.add', rackId: rk.id, rev: rk.rev, place: { face: 'full', uStart: 1, uSize: 2, kind: 'server', label: 'DEV-1', serial: 'SER00001' } });
  assert.equal(p.statusCode, 200, JSON.stringify(p.body));
  const vAdd = await latestOf('kr');
  const r0 = st().runs;
  const release = hold();
  const k1 = R.versionDetail('kr', vAdd, { restore: true });   // 요청 때 최신 = vAdd
  await until(() => st().inflight === 1, '첫 요청이 줄에 섰다');
  const u = await op({ op: 'place.update', id: p.body.id, rev: p.body.rev, place: { label: 'DEV-1-NEW' } });   // 줄 선 사이 새 판
  assert.equal(u.statusCode, 200, JSON.stringify(u.body));
  const latest = await latestOf('kr');
  assert.ok(latest > vAdd);
  const k2 = R.versionDetail('kr', vAdd, { restore: true });   // 요청 때 최신 = latest — 요청 키가 달라 따로 줄에 선다
  await until(() => st().inflight === 2, '두 번째 요청이 따로 줄에 섰다');
  release();
  const [d1, d2] = await Promise.all([k1, k2]);
  // 요청 때 원장 = 이 판(차이 0) · 계산할 때 원장 = 이름이 바뀐 원장(차이 1) — 계산은 그때 원장으로
  assert.equal(d1.restore.items.length, 1, `미리 보기는 계산할 때의 원장과의 차이 ${JSON.stringify(d1.restore.items)}`);
  assert.deepEqual(d2, d1);
  assert.equal(st().runs, r0 + 1, '두 번째는 계산 시점에 캐시를 보고 계산하지 않았다');
  assert.ok(keyHas('kr', vAdd, latest), '계산할 때의 최신 판 키로 넣었다');
  assert.equal(keyHas('kr', vAdd, vAdd), false, '요청 때의 옛 키에는 넣지 않았다');
  const d3 = await R.versionDetail('kr', vAdd, { restore: true });
  assert.equal(st().runs, r0 + 1, '다음 요청도 캐시로');
  assert.deepEqual(d3, d1);
  kr = { vAdd, id: p.body.id, rev: u.body.rev };
});

test('⑤-2 라우트: 줄 선 사이 그 법인에 쓰기가 있어 다시 읽어도 계산은 한 번이다(R28L-1 — 27회차는 두 번)', async () => {
  const u0 = await op({ op: 'place.update', id: kr.id, rev: kr.rev, place: { label: 'DEV-1-NEWER' } });   // 캐시에 없는 키로 시작하게(⑤ 의 결과는 옛 최신 판 키)
  assert.equal(u0.statusCode, 200, JSON.stringify(u0.body));
  const r0 = st().runs;
  const release = hold();
  const res = fakeRes();
  let p;
  try {
    p = run('GET /tools/rack/versions/:vid', { user: ADMIN, params: { vid: String(kr.vAdd) }, query: { corp: 'kr' } }, res);
    await until(() => st().inflight === 1, '라우트 요청이 줄에 섰다');
    const u = await op({ op: 'place.update', id: kr.id, rev: u0.body.rev, place: { label: 'DEV-1-NEWEST' } });   // 줄 선 사이 그 법인에 쓰기
    assert.equal(u.statusCode, 200, JSON.stringify(u.body));
  } finally { release(); }
  await p;
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.restore.items.length, 1);
  assert.equal(st().runs, r0 + 1, '라우트가 다시 읽을 때 캐시로 받는다');
  assert.ok(keyHas('kr', kr.vAdd, await latestOf('kr')));
});

test('⑥ 라우트: 받을 사람이 줄에서 떠나면 응답하지 않고 계산도 하지 않는다 · 계산 중에 떠나면 끝까지 돌아 다시 보낸 요청이 받는다', async () => {
  const s0 = st().skipped; const r0 = st().runs;
  const release = hold();
  const gone = fakeRes();
  const p = run('GET /tools/rack/versions/:vid', { user: ADMIN, params: { vid: String(V[14]) }, query: { corp: 'big' } }, gone);
  await until(() => !!gone.closeFn && st().inflight === 1, '라우트 요청이 줄에 섰다');
  gone.closeFn();
  await p;
  assert.equal(gone.body, undefined, '떠난 요청에 응답(오류 포함)을 쓰지 않는다');
  assert.equal(gone.statusCode, 200);
  release();
  await until(() => st().inflight === 0, '줄이 비었다');
  assert.equal(st().skipped, s0 + 1, '그 계산은 시작하지 않았다');
  assert.equal(st().runs, r0);
  // 계산 중에 떠남(시한으로 끊김) — 다시 보낸 요청은 처음부터 하지 않는다
  const cut = fakeRes();
  const q = run('GET /tools/rack/versions/:vid', { user: ADMIN, params: { vid: String(V[15]) }, query: { corp: 'big' } }, cut);
  await until(() => !!cut.closeFn && st().active === 1, '라우트 계산이 시작됐다');
  cut.closeFn();
  await q;
  assert.equal(cut.body, undefined);
  const ok = await run('GET /tools/rack/versions/:vid', { user: ADMIN, params: { vid: String(V[15]) }, query: { corp: 'big' } });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.ok(ok.body.restore, '관리자 판본');
  assert.equal(st().runs, r0 + 1, '끊긴 계산이 끝까지 돌아 다시 보낸 요청이 받았다');
  assert.equal(typeof ok.closeFn, 'function', '라우트가 끊김 처리기를 건다');
});

test('⑦ 줄에 서는 사이 끊긴 요청(받을 사람이 하나도 붙지 않은 계산)도 거절이 처리되지 않은 채 남지 않는다', async () => {
  const s0 = st().skipped;
  const ac = new AbortController();
  const d = R.versionDetail('big', V[0], { restore: true, signal: ac.signal });   // 입구 검사는 지났다 — 핸들을 기다리는 사이 끊긴다
  ac.abort();
  await assert.rejects(d, isAborted);
  await until(() => st().inflight === 0, '그 계산이 줄에서 빠졌다');
  for (let i = 0; i < 5; i += 1) await turn();
  assert.equal(st().skipped, s0 + 1, '받을 사람이 없어 시작하지 않았다');
  assert.equal(keyHas('big', V[0]), false);
  assert.deepEqual(unhandled.map((e) => e?.message), [], '처리되지 않은 거절이 없다');
});

test('⑧ 미리 보기 없는 결과(비관리자 계산)는 관리자 요청에 쓰지 않는다 — 계산할 때 캐시를 볼 때도', async () => {
  const fresh = V.find((x) => !keyHas('big', x));
  assert.ok(fresh, '캐시에 없는 판');
  const r0 = st().runs;
  const release = hold();
  const nonAdmin = R.versionDetail('big', fresh, { restore: false });
  await until(() => st().inflight === 1, '비관리자 요청이 줄에 섰다');
  const admin = R.versionDetail('big', fresh, { restore: true });   // 요청 때 캐시 · 진행 표에 'r' 이 없다 — 따로 줄에 선다
  await until(() => st().inflight === 2, '관리자 요청이 따로 줄에 섰다');
  release();
  const [a, b] = await Promise.all([nonAdmin, admin]);
  assert.equal(a.restore, null, '비관리자 계산은 미리 보기를 하지 않는다');
  assert.ok(b.restore && Array.isArray(b.restore.items), '관리자는 미리 보기를 받는다(계산할 때 본 캐시의 \'-\' 결과를 쓰지 않는다)');
  assert.equal(st().runs, r0 + 2);
});

test('⑨ 원문: 캐시 키(최신 판 읽기)와 계산의 원장 읽기 사이에 await 가 없다 — 그 사이 쓰기가 끼면 키와 내용이 어긋난다', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const src = stripComments(fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src/rack/db.js'), 'utf8'));
  const job = src.slice(src.indexOf('function startDetailRun('), src.indexOf('function joinDetailRun('));
  const a = job.indexOf('const base = detailBase(db, corpId, versionId);');
  const b = job.indexOf('await versionDetailRaw(db, corpId, versionId');
  assert.ok(a > 0 && b > a, '키를 정한 뒤 계산한다');
  assert.doesNotMatch(job.slice(a, b), /await|\.then\(/, '키와 원장 읽기는 같은 동기 덩어리');
  const raw = src.slice(src.indexOf('async function versionDetailRaw('), src.indexOf('export async function restoreVersion('));
  assert.ok(raw.indexOf('db.prepare(') < raw.indexOf('await '), '계산의 첫 원장 읽기는 첫 await 앞');
});

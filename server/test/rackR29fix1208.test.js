// 랙 실장도 29회차 확정분(모두 낮음 · 28회차 판 상세 줄 · 16회차 K16-1 에서 온 것).
//  R29S-1(재현 — 28회차 657c41d7 이 만든 것): 받을 요청이 없어 건너뛴 계산이 거절을 던진 뒤 진행 표에서 빠지기(finally)까지 몇 마이크로태스크 사이에
//    같은 키로 들어온 요청이 그 항목에 합류해 남의 '끊김' 거절을 받았다(함수 수준 15번 중 k=0 · 1 — 라우트는 그 요청에 응답하지 않아 화면이 시한까지 기다렸다 ·
//    라우트 경로로는 재현하지 못함). 건너뛰기 판정과 진행 표 지우기를 한 동기 덩어리에서 · 라우트는 **이 요청의** 신호가 끊겼을 때만 응답을 생략한다.
//  R29L-1(재현 — 16회차 K16-1 부터 · 28회차 ⑨ 뒤로는 불필요): 관리자 판 상세는 계산 하나가 곧 한 시점(키와 원장 읽기가 첫 await 앞 · 응답은 그 결과 하나)인데
//    한 시점 읽기(stableRead)가 그 법인 쓰기마다 맞는 결과를 버리고 다시 계산했다(계산마다 쓰기 1건 → 계산 3번 · 503 ledgerBusy · 장비 2만 대 쓰기 300ms 간격 18/18).
//    관리자 판본만 표식 비교를 건너뛴다(못 읽음 검사는 그대로) — 조회 계정은 가림 재료와 원장을 맞춰야 하므로 그대로 다시 읽는다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr29-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp;
process.env.RACK_DB = path.join(tmp, 'rack.db');
process.env.RACK_SELF_CHECK = '1';

const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const L = await import(`${S}/rack/layout.js`);
after(() => R._closeForTest());

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
function fakeRes() {
  return { statusCode: 200, body: undefined, writableEnded: false, closeFn: null,
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.writableEnded = true; return this; },
    setHeader() {}, end() { this.writableEnded = true; return this; }, on(ev, fn) { if (ev === 'close') this.closeFn = fn; } };
}
async function run(key, { user, params = {}, query = {} }, res = fakeRes()) {
  const req = { user, params, query, body: {}, ip: '127.0.0.1', headers: {}, method: 'GET', originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const scope = { vcenters: [], regions: [], writeVcenters: [] };
const ADMIN = { username: 'admin', role: 'admin', scope };
const OP = { username: 'op', role: 'operator', scope };   // 전체 조회 비관리자 — 가림 판본
const st = () => R._detailCacheForTest();
const turn = () => new Promise((r) => { setImmediate(r); });
const until = async (cond, what, ms = 20000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error(`기다림 시한: ${what}`); await turn(); } };
const micro = (n) => { let p = Promise.resolve(); for (let i = 0; i < n; i += 1) p = p.then(() => {}); return p; };
const unhandled = [];
process.on('unhandledRejection', (e) => { unhandled.push(e); });

let V = []; let roomId = ''; let rev = 0; let placeId = '';
test('준비 — 법인 big(장비 6,000대 · 판 몇 개) · 조회 계정이 볼 수 있게 vCenter 할당', async () => {
  const N = 6000; let k = 0; const rooms = [];
  for (let m = 0; k < N; m += 1) {
    const racks = [];
    for (let r = 0; r < 150 && k < N; r += 1) {
      const places = [];
      for (let u = 1; u <= 40 && k < N; u += 1, k += 1) places.push(L.cleanPlaceInput({ face: 'full', uStart: u, uSize: 1, kind: 'server', label: `srv-${k}`, model: 'PowerEdge R650', serial: `B${String(k).padStart(7, '0')}` }).value);
      racks.push({ input: L.cleanRackInput({ name: `R${m}-${r}`, heightU: 42 }).value, places });
    }
    rooms.push({ name: `Room-${m}`, racks });
  }
  store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'vc-a', status: 'ok' }], hosts: [], vms: [] };
  dc.addDatacenter({ id: 'big', name: 'BIG 법인' }); dc.setVcenterDatacenter('vc-a', 'big');
  await R.demoSeedBegin({ types: [] });
  await R.demoSeedCorp({ corpId: 'big', sites: [{ name: 'S', rooms }] });
  await R.demoSeedCorp({ corpId: 'sm', sites: [{ name: 'S2', rooms: [{ name: 'R2', racks: [{ input: L.cleanRackInput({ name: 'K2', heightU: 42 }).value, places: [L.cleanPlaceInput({ face: 'full', uStart: 1, uSize: 1, kind: 'server', label: 'sm-1', serial: 'SM00001' }).value] }] }] }] });
  roomId = (await R.listTree(new Set(['big']))).rooms[0].id;
  const room = await R.getRoom(roomId); rev = room.room.rev; placeId = room.places[0].id;
  for (let i = 0; i < 8; i += 1) rev = (await R.updatePlace({ roomId, rev, user: 'u', id: room.places[i + 1].id, input: { label: `x${i}` } })).rev;
  V = (await R.listVersions('big')).map((v) => v.id);
  assert.ok(V.length >= 8);
});

test('R29S-1: 건너뛴 계산의 거절은 그 뒤 같은 키로 들어온 요청에 가지 않는다 — 줄을 푼 뒤 몇 마이크로태스크 뒤에 와도 새 계산을 연다', async () => {
  const got = [];
  for (let k = 0; k <= 8; k += 1) {
    R._closeForTest(); await R.listVersions('big');   // 새 핸들 — 캐시를 비워 매번 계산하게
    const v = V[1 + (k % 6)];
    const s0 = st().skipped;
    const release = R._holdDetailGateForTest();
    const acA = new AbortController();
    const a = R.versionDetail('big', v, { restore: true, signal: acA.signal });
    await until(() => st().inflight === 1, 'A 가 줄에 섰다');
    acA.abort();
    await assert.rejects(a, (e) => e?.code === 'aborted');
    release();
    await micro(k);   // 줄이 풀린 뒤 k 마이크로태스크 — k=0 · 1 이 건너뛰기 거절과 진행 표 지우기 사이였다
    const out = await R.versionDetail('big', v, { restore: true, signal: new AbortController().signal }).then((d) => (d?.readable ? 'ok' : 'empty'), (e) => `rej:${e?.code}`);
    got.push(`${k}:${out}`);
    assert.equal(st().skipped, s0 + 1, `k=${k}: A 의 계산은 건너뛰었다`);
    await until(() => st().inflight === 0, '진행 표가 비었다');
  }
  assert.deepEqual(got, got.map((x) => x.replace(/:.*/, ':ok')), got.join(' '));
  assert.deepEqual(unhandled, []);
});

test('R29S-1 원문: 건너뛰기는 진행 표 지우기와 같은 동기 덩어리 · 라우트는 이 요청의 신호가 끊겼을 때만 응답을 생략한다', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const here = path.dirname(new URL(import.meta.url).pathname);
  const db = stripComments(fs.readFileSync(path.resolve(here, '../src/rack/db.js'), 'utf8'));
  const start = db.slice(db.indexOf('function startDetailRun('), db.indexOf('function joinDetailRun('));
  assert.match(start, /const skip = \(\) => \{ DETAIL_SKIPPED \+= 1; if \(DETAIL_INFLIGHT\.get\(key\) === ent\) DETAIL_INFLIGHT\.delete\(key\); throw detailAborted\(\); \};/);
  assert.equal((start.match(/if \(ent\.live === 0\) skip\(\);/g) || []).length, 2, '두 건너뛰기 자리 모두');
  assert.doesNotMatch(start, /throw detailAborted\(\)(?![^\n]*\};\s*$)/m, '진행 표를 지우지 않고 던지는 자리가 없다');
  const rt = stripComments(fs.readFileSync(path.resolve(here, '../src/routes/api/rack.js'), 'utf8'));
  const body = rt.slice(rt.indexOf("api.get('/tools/rack/versions/:vid'"), rt.indexOf("api.get('/tools/rack/room/:id'"));
  assert.match(body, /async \(req, res\) => \{\s*const ac = new AbortController\(\);\s*try \{/, '신호는 try 밖 — catch 가 본다');
  assert.match(body, /if \(e\?\.code === 'aborted' && ac\.signal\.aborted\) return undefined;/);
  assert.doesNotMatch(body, /if \(e\?\.code === 'aborted'\) return/);
});

/** 계산이 돌 때마다(새 계산 하나당 한 번) 그 법인에 쓰기 하나. 멈추면 쓴 수. */
function writerDuringRuns() {
  let stop = false; let n = 0;
  const done = (async () => {
    let last = -1;
    while (!stop) {
      const s = st();
      if (s.active === 1 && s.runs !== last) { last = s.runs; n += 1; rev = (await R.updatePlace({ roomId, rev, user: 'u', id: placeId, input: { label: `w${Date.now()}-${n}` } })).rev; }
      await turn();
    }
  })();
  return async () => { stop = true; await done; return n; };
}

test('R29L-1: 관리자 판 상세 — 계산 도중 그 법인에 쓰기가 끼어도 그 결과(한 시점)로 200 · 계산 한 번', async () => {
  R._closeForTest(); await R.listVersions('big');
  const r0 = st().runs;
  const stop = writerDuringRuns();
  const res = await run('GET /tools/rack/versions/:vid', { user: ADMIN, params: { vid: String(V[2]) }, query: { corp: 'big' } });
  const writes = await stop();
  assert.ok(writes >= 1, '계산 도중 쓰기가 있었다');
  assert.equal(res.statusCode, 200, JSON.stringify(res.body)?.slice(0, 200));
  assert.ok(res.body.restore && Array.isArray(res.body.restore.items), '관리자 판본(미리 보기 포함)');
  assert.equal(st().runs - r0, 1, '맞는 결과를 버리고 다시 계산하지 않는다');
});

test('R29L-1: 조회 계정은 그대로 다시 읽는다(가림 재료와 원장을 맞춘다) — 계산마다 쓰기면 다시 계산 · 503', async () => {
  R._closeForTest(); await R.listVersions('big');
  const r0 = st().runs;
  const stop = writerDuringRuns();
  const res = await run('GET /tools/rack/versions/:vid', { user: OP, params: { vid: String(V[3]) }, query: { corp: 'big' } });
  const writes = await stop();
  assert.ok(st().runs - r0 >= 2, `다시 읽었다(계산 ${st().runs - r0} · 쓰기 ${writes})`);
  assert.equal(res.statusCode, 503, JSON.stringify(res.body)?.slice(0, 200));
  assert.equal(res.body.code, 'ledgerBusy');
});

test('R29L-1 원문: 관리자 한 시점 생략은 판 상세 라우트 하나 · 못 읽음 검사 뒤', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const rt = stripComments(fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src/routes/api/rack.js'), 'utf8'));
  assert.equal((rt.match(/adminOnePoint: true/g) || []).length, 1, '판 상세 라우트만');
  const body = rt.slice(rt.indexOf("api.get('/tools/rack/versions/:vid'"), rt.indexOf("api.get('/tools/rack/room/:id'"));
  assert.match(body, /\}, \[corpId\], \{ adminOnePoint: true \}\);/);
  const fn = rt.slice(rt.indexOf('async function stableRead('), rt.indexOf('function linkView('));
  assert.match(fn, /\{ const ce = corpListUnreadable\(\); if \(ce\) throw ce; \}\s*if \(adminOnePoint && v\.admin\) return out;\s*if \(!R\.ledgerChanged\(mark, corpIds\)\) return out;/);
});

test('R29W-3: 판 상세 캐시 상한(40) — 넘치면 들어온 지 오래된 것부터 빠지고, 방금 넣은 결과는 남아 다시 열면 계산하지 않는다', async () => {
  const sm = (await R.listTree(new Set(['sm']))).rooms[0];
  const smRoom = await R.getRoom(sm.id); let smRev = smRoom.room.rev;
  for (let i = 0; i < 32; i += 1) smRev = (await R.updatePlace({ roomId: sm.id, rev: smRev, user: 'u', id: smRoom.places[0].id, input: { label: `sm-${i}` } })).rev;
  R._closeForTest();
  const vs = (await R.listVersions('sm')).map((v) => v.id);
  assert.equal(vs.length, 30, '법인마다 판 30개');
  for (const v of vs) await R.versionDetail('sm', v, { restore: false });
  const first = st().keys.map((k) => k.join('/'));
  assert.equal(first.length, 30);
  smRev = (await R.updatePlace({ roomId: sm.id, rev: smRev, user: 'u', id: smRoom.places[0].id, input: { label: 'sm-last' } })).rev;   // 최신 판이 바뀌어 같은 판도 새 키
  const vs2 = (await R.listVersions('sm')).map((v) => v.id);
  for (const v of vs2.slice(0, 15)) await R.versionDetail('sm', v, { restore: false });
  const now = st().keys.map((k) => k.join('/'));
  assert.equal(now.length, 40, '상한 40');
  assert.deepEqual(now.slice(0, 25), first.slice(5), '들어온 지 오래된 다섯이 빠졌다(나머지는 순서 그대로)');
  assert.equal(now.filter((k) => !first.includes(k)).length, 15, '새로 넣은 열다섯은 모두 남았다');
  const r0 = st().runs;
  await R.versionDetail('sm', vs2[14], { restore: false });   // 방금 넣은 것
  await R.versionDetail('sm', vs2[0], { restore: false });
  await R.versionDetail('sm', vs[20], { restore: false });   // 쓰기 전에만 열어 본 판 — 최신 판이 바뀌어 다시 계산한다(낡은 결과를 쓰지 않는다)
  assert.equal(st().runs, r0 + 1);
});

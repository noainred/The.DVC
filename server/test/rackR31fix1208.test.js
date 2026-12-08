// 랙 실장도 31회차 R31S-1(낮음 · 그 전부터 — 26회차 R26L-1 엑셀 · 27회차 R27L-1 판 상세의 끊김 감지부터 · 재현):
//   HTTP/1.1 파이프라인으로 줄 선 요청은 연결이 끊겨도(RST · FIN) res 'close' 가 오지 않는다 — 그 응답은 앞 응답이 끝날 때까지 소켓을 받지 못한다.
//   라우트가 res 'close' 하나만 들어, 받을 사람 없는 엑셀을 끝까지 만들며 공용 잠금(동시 1건)을 쥐고(뒤 요청 409) 감사에 'rack.export' 를 남겼고(실제 서버 3/3),
//   판 상세는 줄에서 빠지지 못했다. 고침: `util/clientGone.js abortWhenClientGone` — res 'close' · **소켓 'close'** · 이미 끊긴 소켓을 함께 본다.
//   ⚠ 정정(32회차 R32S-1 — 재현): 31회차는 req 'close' 를 들었고 '② Node 의 req close 는 응답 뒤에 온다' 를 전제로 적었다 — **틀렸다**. 본문을 읽은 요청
//   (전역 express.json 이 읽는 `Content-Type: application/json` GET)은 응답 전에 req 'close' 가 온다(autoDestroy). 그래서 소켓 'close' 로 바꿨다 — `rackR32fix1208.test.js`.
//   ① 실제 http 서버: 파이프라인 + RST · FIN 에서 줄 선 요청도 끊긴다(대조: res 'close' 만이면 놓친다 — 이 환경에서 결함이 재현됨을 함께 보인다)
//   ② 실제 http 서버: 끝까지 받은 요청(keep-alive · 파이프라인)은 끊지 않는다(본문 없는 요청 — 본문 있는 요청은 32회차 시험)
//   ③ 가짜 req · res: 이미 끊긴 소켓 · on 없는 가짜 · 소켓 없는 가짜의 req close ④ 엑셀 라우트: 줄 선 요청(res close 없음)의 소켓이 닫히면 응답 · 감사 없이 잠금을 푼다 · 이미 끊긴 소켓
//   ⑤ 판 상세 라우트: 줄 선 요청의 소켓이 닫히면 응답하지 않고 그 계산을 시작하지 않는다
import './_isolateConfig.js';
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { EventEmitter } from 'node:events';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr31-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp;
process.env.RACK_DB = path.join(tmp, 'rack.db');

const { abortWhenClientGone } = await import(`${S}/util/clientGone.js`);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** 처리기마다 AbortController 를 걸고 holdMs 뒤 응답한다 — 경로별 끊김 여부를 모은다. useHelper=false 면 예전 꼴(res 'close' 만). */
function pipeServer({ useHelper = true } = {}) {
  const seen = new Map();
  const srv = http.createServer((req, res) => {
    const ac = new AbortController();
    if (useHelper) abortWhenClientGone(req, res, ac);
    else res.on('close', () => { if (!res.writableEnded) ac.abort(); });
    const rec = { aborted: false, ended: false };
    seen.set(req.url, rec);
    ac.signal.addEventListener('abort', () => { rec.aborted = true; }, { once: true });
    setTimeout(() => { rec.ended = true; res.end('x'); }, req.url === '/a' ? 250 : 400);
  });
  srv.keepAliveTimeout = 5000;
  return { srv, seen };
}
/** 한 연결에 payload 를 쓰고 cutMs 뒤 cut('rst' | 'fin' | null) — waitMs 동안 지켜본다. */
async function drive({ useHelper = true, payload, cut, cutMs = 50, waitMs = 700 }) {
  const { srv, seen } = pipeServer({ useHelper });
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  const s = net.connect(srv.address().port, '127.0.0.1');
  s.on('error', () => {}); s.on('data', () => {});
  await new Promise((r) => { s.once('connect', r); });
  s.write(payload);
  if (cut) setTimeout(() => (cut === 'rst' ? s.resetAndDestroy() : s.end()), cutMs);
  await sleep(waitMs);
  s.destroy(); srv.closeAllConnections?.(); await new Promise((r) => { srv.close(r); });
  return Object.fromEntries([...seen].map(([k, v]) => [k, { ...v }]));
}
const A = 'GET /a HTTP/1.1\r\nHost: x\r\n\r\n';
const B = 'GET /b HTTP/1.1\r\nHost: x\r\n\r\n';

test('① 파이프라인 + RST · FIN: 줄 선 요청(/b)도 끊긴다 — 대조: res close 만 들으면 /b 를 놓친다(결함이 이 환경에서 재현됨)', async () => {
  for (const cut of ['rst', 'fin']) {
    const fixed = await drive({ payload: A + B, cut });
    assert.deepEqual(Object.keys(fixed).sort(), ['/a', '/b'], `${cut}: 두 요청이 처리기에 닿았다(파이프라인)`);
    assert.equal(fixed['/a'].aborted, true, `${cut}: 앞 요청 끊김`);
    assert.equal(fixed['/b'].aborted, true, `${cut}: 줄 선 요청도 끊김`);
    const old = await drive({ useHelper: false, payload: A + B, cut });
    assert.equal(old['/a'].aborted, true, `${cut}: 대조 — 앞 요청은 res close 로도 끊긴다`);
    assert.equal(old['/b'].aborted, false, `${cut}: 대조 — res close 만이면 줄 선 요청을 놓친다(R31S-1)`);
  }
});

test('② 끝까지 받은 요청은 끊지 않는다 — 보통 요청 · keep-alive 로 이어 보낸 요청 · 끊지 않은 파이프라인', async () => {
  const one = await drive({ payload: A, cut: null, waitMs: 500 });
  assert.deepEqual(one['/a'], { aborted: false, ended: true });
  const pipe = await drive({ payload: A + B, cut: null, waitMs: 800 });
  assert.deepEqual(pipe['/a'], { aborted: false, ended: true });
  assert.deepEqual(pipe['/b'], { aborted: false, ended: true });
  // 응답이 끝난 뒤 연결을 끊어도 끊김으로 치지 않는다(이미 보냈다)
  const late = await drive({ payload: A, cut: 'rst', cutMs: 400, waitMs: 600 });
  assert.deepEqual(late['/a'], { aborted: false, ended: true });
});

test('③ 이미 끊긴 소켓은 등록 자리에서 끊는다 · 이미 보낸 응답은 끊지 않는다 · on · socket 없는 가짜도 깨지지 않는다', () => {
  const ac1 = new AbortController();
  abortWhenClientGone({ socket: { destroyed: true } }, { writableEnded: false }, ac1);
  assert.equal(ac1.signal.aborted, true);
  const ac2 = new AbortController();
  abortWhenClientGone({ socket: { destroyed: true } }, { writableEnded: true }, ac2);
  assert.equal(ac2.signal.aborted, false);
  const ac3 = new AbortController();
  assert.equal(abortWhenClientGone({}, {}, ac3), ac3.signal);
  assert.equal(ac3.signal.aborted, false);
  const req = new EventEmitter(); const res = new EventEmitter(); res.writableEnded = false;
  const ac4 = new AbortController();
  abortWhenClientGone(req, res, ac4);
  req.emit('close');
  assert.equal(ac4.signal.aborted, true, '소켓 없는 가짜 req(라우트를 직접 부르는 시험)만 req close 로 본다');
  // 소켓이 있으면 req close 로는 끊지 않는다(32회차 R32S-1 — 본문을 읽으면 연결이 살아 있어도 온다) · 소켓 close 로 끊는다
  const sock = new EventEmitter(); sock.destroyed = false;
  const req5 = Object.assign(new EventEmitter(), { socket: sock }); const res5 = new EventEmitter(); res5.writableEnded = false;
  const ac5 = new AbortController();
  abortWhenClientGone(req5, res5, ac5);
  req5.emit('close');
  assert.equal(ac5.signal.aborted, false, '소켓이 살아 있으면 req close 는 떠남이 아니다');
  sock.emit('close');
  assert.equal(ac5.signal.aborted, true, '소켓 close 로 끊는다(줄 선 응답에는 res close 가 오지 않는다)');
});

// ── 라우트 ───────────────────────────────────────────────────────────────
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const X = await import(`${S}/rack/roomXlsx.js`);
const AU = await import(`${S}/audit.js`);
const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
/** 가짜 응답 — 'close' 처리기는 받아 두기만 한다(줄 선 파이프라인 응답처럼 res close 가 오지 않는다). */
function fakeRes() {
  return { statusCode: 200, headers: {}, body: undefined, raw: undefined, writableEnded: false, closeFn: null,
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.writableEnded = true; return this; },
    setHeader(k, v) { this.headers[k] = v; }, end(b) { this.raw = b; this.writableEnded = true; return this; }, on(ev, fn) { if (ev === 'close') this.closeFn = fn; } };
}
/** 가짜 요청 — EventEmitter(req 'close' 를 낼 수 있다) · socket 은 고를 수 있다. */
function fakeReq(key, { user, params = {}, query = {}, body = {}, socket } = {}) {
  return Object.assign(new EventEmitter(), { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0],
    originalUrl: `/api${key.replace(/^\w+ /, '')}`, ...(socket ? { socket } : {}) });
}
async function run(key, req, res = fakeRes()) {
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
const op = async (b) => run('POST /tools/rack/op', fakeReq('POST /tools/rack/op', { user: ADMIN, body: b }));
/** p 가 ms 안에 끝나면 true — 아니면 false(고치기 전 판본이 시험을 매달지 않고 실패하게). */
const settlesWithin = (p, ms) => Promise.race([p.then(() => true, () => true), sleep(ms).then(() => false)]);
const exportCount = () => AU.auditEntriesWithAction('rack.export').length;
const HOLDS = [];
afterEach(() => { while (HOLDS.length) HOLDS.pop()(); });

let roomId = null;
test('준비 — 법인 kr · 전산실 · 랙 · 판 몇 개', async () => {
  store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'vc-a', status: 'ok' }], hosts: [], vms: [] };
  dc.addDatacenter({ id: 'kr', name: 'KR 법인' }); dc.setVcenterDatacenter('vc-a', 'kr');
  const sid = (await op({ op: 'site.add', corpId: 'kr', name: 'KR-31' })).body.id;
  roomId = (await op({ op: 'room.add', siteId: sid, name: 'R31' })).body.id;
  assert.equal((await op({ op: 'rack.add', roomId, rev: 0, rack: { name: 'A1', heightU: 10 } })).statusCode, 200);
  assert.equal((await op({ op: 'site.rename', id: sid, name: 'KR-31b' })).statusCode, 200);
  assert.ok((await R.listVersions('kr')).length >= 3);
});

test('④ 엑셀: 만드는 중 줄 선 요청이 끊기면(소켓 close · res close 없음) 응답 · 감사 없이 워커를 끝내고 잠금을 푼다 · 이미 끊긴 소켓이면 만들지 않는다', async () => {
  const KEY = 'GET /tools/rack/room/:id/xlsx';
  const e0 = exportCount();
  const hang = path.join(tmp, 'hang-worker.mjs'); fs.writeFileSync(hang, 'setInterval(() => {}, 1000);\n');
  X._setRackXlsxWorkerUrlForTest(new URL(`file://${hang}`));
  const sock = Object.assign(new EventEmitter(), { destroyed: false });
  const req = fakeReq(KEY, { user: ADMIN, params: { id: roomId }, socket: sock });
  const res = fakeRes();
  try {
    const running = run(KEY, req, res);
    const t0 = Date.now(); while (!res.closeFn && Date.now() - t0 < 5000) await sleep(5);
    assert.ok(res.closeFn, '처리기가 끊김 감지를 걸었다');
    await sleep(150);   // 워커는 준비 신호를 보내지 않는다 — 만드는 중
    sock.destroyed = true; sock.emit('close');   // 줄 선 파이프라인 요청 — 연결이 끊겨도 res close 는 오지 않는다(소켓 close 만 온다)
    const done = await settlesWithin(running, 5000);
    if (!done) { res.closeFn(); await running; }   // 고치기 전 판본 — 시험을 매달지 않게 풀고 실패로
    assert.equal(done, true, '소켓 close 로 끝났다(워커 시한까지 잠금을 쥐지 않는다)');
    assert.equal(res.body, undefined, '끊긴 요청에 JSON 을 쓰지 않는다');
    assert.equal(res.raw, undefined, '끊긴 요청에 파일을 쓰지 않는다');
  } finally { X._setRackXlsxWorkerUrlForTest(null); }
  assert.equal(exportCount(), e0, '받지 않은 내보내기를 감사에 남기지 않는다');
  // 이미 끊긴 소켓 — 만들지도 응답하지도 않는다(res close 가 오지 않는 줄 선 요청이 처리기에 늦게 닿은 경우)
  const goneRes = await run(KEY, fakeReq(KEY, { user: ADMIN, params: { id: roomId }, socket: { destroyed: true } }));
  assert.equal(goneRes.body, undefined);
  assert.equal(goneRes.raw, undefined);
  assert.equal(exportCount(), e0);
  const ok = await run(KEY, fakeReq(KEY, { user: ADMIN, params: { id: roomId } }));
  assert.equal(ok.statusCode, 200, `잠금이 풀렸다(409 아님) ${JSON.stringify(ok.body)}`);
  assert.ok(Buffer.byteLength(ok.raw) > 0);
  assert.equal(exportCount(), e0 + 1, '받은 내보내기만 감사에 남는다');
});

test('⑤ 판 상세: 줄 선 요청의 소켓이 닫히면 응답하지 않고 그 계산을 시작하지 않는다', async () => {
  const KEY = 'GET /tools/rack/versions/:vid';
  const vid = (await R.listVersions('kr'))[1].id;
  const st = () => R._detailCacheForTest();
  const s0 = st().skipped; const r0 = st().runs;
  const release = R._holdDetailGateForTest(); HOLDS.push(release);
  const sock = Object.assign(new EventEmitter(), { destroyed: false });
  const req = fakeReq(KEY, { user: ADMIN, params: { vid: String(vid) }, query: { corp: 'kr' }, socket: sock });
  const res = fakeRes();
  const p = run(KEY, req, res);
  const t0 = Date.now(); while (!(res.closeFn && st().inflight === 1) && Date.now() - t0 < 5000) await sleep(2);
  assert.equal(st().inflight, 1, '줄에 섰다');
  req.emit('close');   // 본문을 읽은 요청은 연결이 살아 있어도 req close 가 온다 — 떠남이 아니다(32회차 R32S-1)
  await sleep(30);
  assert.equal(st().inflight, 1, 'req close 로는 줄에서 빠지지 않는다');
  sock.destroyed = true; sock.emit('close');
  const done = await settlesWithin(p, 2000);
  release();
  await p;
  assert.equal(done, true, '줄이 풀리기 전에 떠났다');
  assert.equal(res.body, undefined, '떠난 요청에 응답하지 않는다');
  const t1 = Date.now(); while (st().inflight !== 0 && Date.now() - t1 < 5000) await sleep(2);
  assert.equal(st().skipped, s0 + 1, '그 계산은 시작하지 않았다');
  assert.equal(st().runs, r0);
});

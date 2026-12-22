// 랙 실장도 32회차 R32S-1(낮음 · 31회차 R31S-1 수정이 만든 결함 · 재현): 끊김 감지가 req 'close' 를 들어, 본문을 읽은 요청을 응답 전에 '떠난 요청' 으로 봤다.
//   Node 16+ 의 요청 객체는 본문을 다 읽으면 연결이 살아 있어도 'close' 를 낸다(autoDestroy). 전역 express.json 은 GET 이라도
//   `Content-Type: application/json` + 본문 머리(Content-Length 0 포함 · chunked)가 있으면 본문을 읽으므로 — 판 상세는 응답하지 않아 영영 매달렸고(시한 없음),
//   엑셀은 만들지 않고 빈 연결을 남겼다. 파이프라인에 줄 선 본문 요청은 거꾸로 req 'close' 가 등록 전에 지나가 RST 를 놓쳐 엑셀 잠금을 쥐었다.
//   고침: `util/clientGone.js` — req 'close' 대신 **소켓 'close'**(소켓마다 리스너 하나 · 응답이 끝나면 그 요청 몫을 뗀다) · res 'close' · 이미 끊긴 소켓.
//   ① 실제 express + express.json: 본문 머리가 있는 GET 도 끊지 않는다(대조: 31회차 꼴은 같은 요청을 끊어 응답하지 않는다 — 이 환경에서 재현)
//   ② 파이프라인: 본문을 읽은 뒤에 감지를 건 줄 선 요청도 RST · FIN 에 끊긴다(대조: 31회차 꼴은 놓친다)
//   ③ keep-alive · 파이프라인으로 요청이 많아도 소켓 'close' 리스너가 늘지 않는다(MaxListenersExceededWarning 없음)
//   ④ 라우트(실제 express + express.json + 랙 라우트): 본문 머리가 있는 판 상세 · 엑셀도 응답한다
//   ⑤ 라우트: 파이프라인 [판 상세(줄을 막아 둠) · 본문 있는 엑셀(멈춘 워커)] + RST → 엑셀이 끊겨 잠금을 풀고 감사를 남기지 않는다
import './_isolateConfig.js';
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import express from 'express';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr32-'));
process.env.CONFIG_DIR = tmp;
process.env.RACK_DB = path.join(tmp, 'rack.db');

const { abortWhenClientGone, _pendingOnSocketForTest } = await import(`${S}/util/clientGone.js`);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** 31회차 판본(대조용) — res · req 'close' 와 이미 끊긴 소켓. */
function oldHelper(req, res, ac) {
  const gone = () => { if (!res?.writableEnded) ac.abort(); };
  res?.on?.('close', gone);
  req?.on?.('close', gone);
  if (req?.socket?.destroyed === true) gone();
  return ac.signal;
}

/** express + express.json(운영과 같은 전역 본문 파서) — 경로별 끊김 여부를 모은다. */
async function bodyApp() {
  const seen = new Map();
  const counts = [];
  const sockets = new Set();
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  const handler = (helper, { delayMs = 0, holdMs = 120 } = {}) => async (req, res) => {
    const rec = { aborted: false, ended: false };
    seen.set(`${req.path}${req.query.k ? `#${req.query.k}` : ''}`, rec);
    if (delayMs) await sleep(delayMs);   // 본문을 읽은 뒤(req 'close' 가 이미 지나간 뒤)에 감지를 거는 처리기
    const ac = new AbortController();
    helper(req, res, ac);
    counts.push(req.socket.listenerCount('close'));
    sockets.add(req.socket);
    ac.signal.addEventListener('abort', () => { rec.aborted = true; }, { once: true });
    if (ac.signal.aborted) rec.aborted = true;
    await sleep(holdMs);
    if (ac.signal.aborted) return;   // 라우트와 같은 꼴 — 떠났으면 응답하지 않는다
    rec.ended = true;
    res.json({ ok: true });
  };
  app.get('/new', handler(abortWhenClientGone));
  app.get('/old', handler(oldHelper));
  app.get('/slow', handler(abortWhenClientGone, { holdMs: 300 }));
  app.get('/late', handler(abortWhenClientGone, { delayMs: 80 }));
  app.get('/late-old', handler(oldHelper, { delayMs: 80 }));
  app.get('/later', handler(abortWhenClientGone, { delayMs: 250 }));   // 연결이 이미 끊긴 뒤에 감지를 거는 처리기
  app.get('/fast', handler(abortWhenClientGone, { holdMs: 5 }));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => { srv.once('listening', r); });
  srv.keepAliveTimeout = 5000;
  return { srv, seen, counts, sockets, port: srv.address().port };
}
/** 한 연결에 payload 를 쓰고 cutMs 뒤 cut('rst' | 'fin' | null) — waitMs 동안 받은 글을 돌려준다. */
async function exchange(port, payload, { cut = null, cutMs = 150, waitMs = 700 } = {}) {
  const s = net.connect(port, '127.0.0.1');
  let text = '';
  s.on('error', () => {}); s.on('data', (d) => { text += d; });
  await new Promise((r) => { s.once('connect', r); });
  s.write(payload);
  if (cut) setTimeout(() => (cut === 'rst' ? s.resetAndDestroy() : s.end()), cutMs);
  await sleep(waitMs);
  s.destroy();
  return text;
}
// 상태 줄 — JSON 본문 뒤에 줄바꿈이 없어 다음 응답이 줄 머리에 오지 않는다(^ 로 묶지 않는다)
const statuses = (text) => [...text.matchAll(/HTTP\/1\.1 (\d{3}) /g)].map((m) => Number(m[1]));
const closeApp = async ({ srv }) => { srv.closeAllConnections?.(); await new Promise((r) => { srv.close(r); }); };
const get = (p, head = '', body = '') => `GET ${p} HTTP/1.1\r\nHost: x\r\n${head}\r\n${body}`;
const JSON_CASES = {
  '본문 없음': ['', ''],
  'JSON {}': ['Content-Type: application/json\r\nContent-Length: 2\r\n', '{}'],
  'JSON 길이 0': ['Content-Type: application/json\r\nContent-Length: 0\r\n', ''],
  'JSON chunked': ['Content-Type: application/json\r\nTransfer-Encoding: chunked\r\n', '2\r\n{}\r\n0\r\n\r\n'],
};

test('① 본문 머리가 있는 GET 도 끊지 않는다(200) — 대조: req close 를 듣는 31회차 꼴은 응답 전에 끊는다(이 환경에서 재현)', async () => {
  const app = await bodyApp();
  try {
    for (const [name, [head, body]] of Object.entries(JSON_CASES)) {
      app.seen.clear();
      const text = await exchange(app.port, get('/new', head, body), { waitMs: 400 });
      assert.deepEqual(statuses(text), [200], `${name}: 응답했다`);
      assert.deepEqual(app.seen.get('/new'), { aborted: false, ended: true }, name);
    }
    app.seen.clear();
    const [head, body] = JSON_CASES['JSON {}'];
    const old = await exchange(app.port, get('/old', head, body), { waitMs: 400 });
    assert.deepEqual(statuses(old), [], '대조 — 31회차 꼴은 응답하지 않는다(R32S-1)');
    assert.equal(app.seen.get('/old').aborted, true, '대조 — 연결이 살아 있는데 끊겼다고 봤다');
  } finally { await closeApp(app); }
});

test('② 파이프라인: 본문을 읽은 뒤 감지를 건 줄 선 요청도 RST · FIN 에 끊긴다 — 대조: 31회차 꼴은 놓친다 · 끊지 않으면 둘 다 응답', async () => {
  const [head, body] = JSON_CASES['JSON {}'];
  for (const cut of ['rst', 'fin']) {
    const app = await bodyApp();
    try {
      await exchange(app.port, get('/slow') + get('/late', head, body), { cut, cutMs: 150, waitMs: 600 });
      assert.equal(app.seen.get('/slow')?.aborted, true, `${cut}: 앞 요청 끊김`);
      assert.equal(app.seen.get('/late')?.aborted, true, `${cut}: 줄 선 본문 요청도 끊김`);
      app.seen.clear();
      await exchange(app.port, get('/slow') + get('/late-old', head, body), { cut, cutMs: 150, waitMs: 600 });
      assert.equal(app.seen.get('/late-old')?.aborted, false, `${cut}: 대조 — 31회차 꼴은 줄 선 본문 요청의 끊김을 놓친다`);
      // 연결이 이미 끊긴 뒤에 감지를 걸어도 끊긴다(닫힌 소켓의 close 는 다시 오지 않는다 — 등록 자리에서 본다)
      app.seen.clear();
      await exchange(app.port, get('/slow') + get('/later', head, body), { cut, cutMs: 100, waitMs: 600 });
      assert.equal(app.seen.get('/later')?.aborted, true, `${cut}: 끊긴 뒤 등록`);
    } finally { await closeApp(app); }
  }
  const app = await bodyApp();
  try {
    const text = await exchange(app.port, get('/slow') + get('/late', head, body), { waitMs: 800 });
    assert.deepEqual(statuses(text), [200, 200], '끊지 않으면 둘 다 응답');
    assert.deepEqual([app.seen.get('/slow'), app.seen.get('/late')], [{ aborted: false, ended: true }, { aborted: false, ended: true }]);
  } finally { await closeApp(app); }
});

test('③ keep-alive · 파이프라인으로 요청이 많아도 소켓 close 리스너가 늘지 않는다 · MaxListeners 경고 없음', async () => {
  const warnings = [];
  const onWarn = (w) => { if (w?.name === 'MaxListenersExceededWarning') warnings.push(w.message); };
  process.on('warning', onWarn);
  const app = await bodyApp();
  try {
    // 한 번에 20개 파이프라인(처리기가 겹쳐 돈다) — 본문 있는 것 · 없는 것 섞어서
    const [head, body] = JSON_CASES['JSON {}'];
    let payload = '';
    for (let i = 0; i < 20; i += 1) payload += i % 2 ? get(`/fast?k=${i}`, head, body) : get(`/fast?k=${i}`);
    const text = await exchange(app.port, payload, { waitMs: 900 });
    assert.equal(statuses(text).length, 20, '20개 모두 응답');
    assert.ok(app.counts.length === 20, `처리기 20번 ${app.counts.length}`);
    assert.equal(Math.max(...app.counts), Math.min(...app.counts), `리스너 수가 늘지 않는다 ${JSON.stringify(app.counts)}`);
    assert.ok(Math.max(...app.counts) <= 5, `소켓 close 리스너 ${Math.max(...app.counts)}`);
    // keep-alive 로 30번 이어 보내기(한 연결)
    app.counts.length = 0;
    const s = net.connect(app.port, '127.0.0.1');
    let text2 = ''; s.on('data', (d) => { text2 += d; }); s.on('error', () => {});
    await new Promise((r) => { s.once('connect', r); });
    for (let i = 0; i < 30; i += 1) {
      const before = statuses(text2).length;
      s.write(get(`/fast?k=ka${i}`, head, body));
      const t0 = Date.now(); while (statuses(text2).length === before && Date.now() - t0 < 2000) await sleep(2);
    }
    assert.equal(app.sockets.size, 2, '파이프라인 연결 하나 · keep-alive 연결 하나');
    const ka = [...app.sockets].at(-1);
    assert.equal(ka.destroyed, false, 'keep-alive 연결이 살아 있다');
    assert.equal(_pendingOnSocketForTest(ka), 0, '끝난 요청을 소켓에 쥐고 있지 않다(응답이 끝나면 뗀다)');
    s.destroy();
    assert.equal(statuses(text2).length, 30);
    assert.equal(Math.max(...app.counts), Math.min(...app.counts), `keep-alive: 리스너 수가 늘지 않는다 ${JSON.stringify(app.counts)}`);
    await sleep(20);
    assert.deepEqual(warnings, []);
  } finally { process.off('warning', onWarn); await closeApp(app); }
});

// ── 라우트(실제 express + express.json + 랙 라우트) ──────────────────────────────
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const X = await import(`${S}/rack/roomXlsx.js`);
const AU = await import(`${S}/audit.js`);
const { exportBusyOf } = await import(`${S}/util/exportBusy.js`);
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
const HOLDS = [];
afterEach(() => { while (HOLDS.length) HOLDS.pop()(); });
const exportCount = () => AU.auditEntriesWithAction('rack.export').length;

const rackApp = express();
rackApp.use(express.json({ limit: '1mb' }));
rackApp.use((req, _res, next) => { req.user = ADMIN; next(); });
const api = express.Router();
RT.registerRack(api);
rackApp.use('/api', api);
// 여는 것과 기다리는 것을 한 문장으로 — 닫는 훅을 등록하기 전에 '열린 채 다음 await 를 기다리는' 틈을 두지 않는다(tmpCleanup3188 ③).
const rackSrv = await new Promise((r) => { const s = rackApp.listen(0, '127.0.0.1', () => r(s)); });
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
rackSrv.keepAliveTimeout = 5000;
after(async () => { rackSrv.closeAllConnections?.(); await new Promise((r) => { rackSrv.close(r); }); });
const BASE = `http://127.0.0.1:${rackSrv.address().port}`;
const op = async (b) => {
  const r = await fetch(`${BASE}/api/tools/rack/op`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json() };
};

let roomId = null;
let vid = null;
let vid2 = null;
test('준비 — 법인 kr · 전산실 · 랙 · 판 몇 개', async () => {
  store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'vc-a', status: 'ok' }], hosts: [], vms: [] };
  dc.addDatacenter({ id: 'kr', name: 'KR 법인' }); dc.setVcenterDatacenter('vc-a', 'kr');
  const sid = (await op({ op: 'site.add', corpId: 'kr', name: 'KR-32' })).body.id;
  roomId = (await op({ op: 'room.add', siteId: sid, name: 'R32' })).body.id;
  assert.equal((await op({ op: 'rack.add', roomId, rev: 0, rack: { name: 'A1', heightU: 10 } })).status, 200);
  assert.equal((await op({ op: 'site.rename', id: sid, name: 'KR-32b' })).status, 200);
  const vs = await R.listVersions('kr');
  assert.ok(vs.length >= 3);
  vid = vs[1].id;
  vid2 = vs[2].id;   // ⑤ 용 — ④ 가 캐시에 넣은 판이면 줄을 막지 못한다
});

test('④ 본문 머리가 있는 판 상세 · 엑셀도 응답한다(31회차 꼴은 판 상세가 영영 매달렸다)', async () => {
  const port = rackSrv.address().port;
  for (const [name, [head, body]] of Object.entries(JSON_CASES)) {
    const text = await exchange(port, get(`/api/tools/rack/versions/${vid}?corp=kr`, head, body), { waitMs: 1500 });
    assert.deepEqual(statuses(text), [200], `판 상세 ${name}`);
    assert.match(text, /"ok":true/, `판 상세 ${name}`);
  }
  const e0 = exportCount();
  const [head, body] = JSON_CASES['JSON {}'];
  const text = await exchange(port, get(`/api/tools/rack/room/${roomId}/xlsx`, head, body), { waitMs: 8000 });
  assert.deepEqual(statuses(text), [200], '엑셀');
  assert.match(text, /spreadsheetml/);
  assert.equal(exportCount(), e0 + 1);
  assert.equal(exportBusyOf('rack-xlsx'), null);
});

test('⑤ 파이프라인 [판 상세(줄을 막아 둠) · 본문 있는 엑셀(멈춘 워커)] + RST — 엑셀이 끊겨 잠금을 풀고 감사를 남기지 않는다 · 다음 엑셀 200', async () => {
  const port = rackSrv.address().port;
  const e0 = exportCount();
  const release = R._holdDetailGateForTest(); HOLDS.push(release);
  const hang = path.join(tmp, 'hang-worker.mjs'); fs.writeFileSync(hang, 'setInterval(() => {}, 1000);\n');
  X._setRackXlsxWorkerUrlForTest(new URL(`file://${hang}`));
  const [head, body] = JSON_CASES['JSON {}'];
  try {
    const s = net.connect(port, '127.0.0.1');
    let text = ''; s.on('data', (d) => { text += d; }); s.on('error', () => {});
    await new Promise((r) => { s.once('connect', r); });
    s.write(get(`/api/tools/rack/versions/${vid2}?corp=kr`) + get(`/api/tools/rack/room/${roomId}/xlsx`, head, body));
    const t0 = Date.now(); while (!exportBusyOf('rack-xlsx') && Date.now() - t0 < 5000) await sleep(5);
    assert.ok(exportBusyOf('rack-xlsx'), '엑셀이 잠금을 쥐고 만드는 중');
    await sleep(150);
    s.resetAndDestroy();
    const t1 = Date.now(); while (exportBusyOf('rack-xlsx') && Date.now() - t1 < 3000) await sleep(5);
    assert.equal(exportBusyOf('rack-xlsx'), null, '끊김을 보고 잠금을 풀었다(워커 시한까지 쥐지 않는다)');
    assert.equal(text, '', '끊긴 연결에 응답하지 않았다');
  } finally { X._setRackXlsxWorkerUrlForTest(null); release(); }
  assert.equal(exportCount(), e0, '받지 않은 내보내기를 감사에 남기지 않는다');
  const r = await fetch(`${BASE}/api/tools/rack/room/${roomId}/xlsx`);
  assert.equal(r.status, 200);
  assert.ok((await r.arrayBuffer()).byteLength > 0);
  assert.equal(exportCount(), e0 + 1);
});

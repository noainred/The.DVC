// 랙 실장도 27회차 R27S-1(재현): 엑셀 만들기가 시한 · 워커 메모리 · 워커 오류로 실패하면 공용 워커는 사람이 읽을 문구를 실어 던지는데,
//   라우트가 'aborted' 만 골라내고 나머지를 일반 500 '처리하지 못했습니다(서버 오류).' 로 바꿨다 — 5분 기다린 사람이 까닭을 몰랐다(26회차 워커 이전이 만든 것).
//   ① 시한 — 500 · code xlsx-timeout · 사유에 공용 워커 문구 · 잠금이 풀린다 ② 워커 오류 — code xlsx-worker-error · 원문 조각(200자까지)
//   ③ 본문 함수 — 마침표 한 번 · 모르는 code 는 xlsx-failed · 원문 200자 상한 ④ 배선 — 만들기 단계에서만(전산실 읽기 오류는 예전 sendErr)
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackxlsxfail-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp;
process.env.RACK_DB = path.join(tmp, 'rack.db');

const X = await import(`${S}/rack/roomXlsx.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const strip = (await import('./_stripComments.js')).stripComments;

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, writableEnded: false, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.writableEnded = true; return this; },
    setHeader(k, v) { this.headers[k] = v; }, end(b) { this.raw = b; this.writableEnded = true; return this; }, on() {} };
  const req = { user, params, query: {}, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };

async function makeRoom() {
  const dc = await import(`${S}/datacenter/store.js`);
  const { store } = await import(`${S}/store.js`);
  store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'vc-a', status: 'ok' }], hosts: [], vms: [] };
  dc.addDatacenter({ id: 'kr', name: 'KR 법인' }); dc.setVcenterDatacenter('vc-a', 'kr');
  const op = (b) => call('POST /tools/rack/op', { user: ADMIN, body: b });
  const sid = (await op({ op: 'site.add', corpId: 'kr', name: 'KR-F' })).body.id;
  const rid = (await op({ op: 'room.add', siteId: sid, name: 'XF' })).body.id;
  assert.equal((await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'A1', heightU: 10 } })).statusCode, 200);
  return rid;
}
const ridP = makeRoom();

/** 공용 워커 규약을 흉내 내는 워커 파일 — mode: 'stall'(준비만 하고 끝내지 않음) · 'error'(만들기 요청에 오류 메시지). */
function fakeWorker(mode) {
  const f = path.join(tmp, `w-${mode}.mjs`);
  const onBuild = mode === 'error'
    ? `parentPort.postMessage({ type: 'error', message: 'boom ' + 'x'.repeat(400) });`
    : '/* 끝내지 않는다 */';
  fs.writeFileSync(f, `import { parentPort } from 'node:worker_threads';\nparentPort.on('message', (m) => { if (m?.type === 'build') { ${onBuild} } });\nparentPort.postMessage({ type: 'ready' });\nsetInterval(() => {}, 1000);\n`);
  return new URL(`file://${f}`);
}

test('① 시한 — 사유를 싣는다(일반 서버 오류로 바꾸지 않는다) · 잠금이 풀린다', async () => {
  const rid = await ridP;
  const errs = []; const orig = console.error; console.error = (...a) => errs.push(a.join(' '));
  process.env.RACK_XLSX_TIMEOUT_MS = '1000';
  X._setRackXlsxWorkerUrlForTest(fakeWorker('stall'));
  let r;
  try { r = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN, params: { id: rid } }); } finally {
    X._setRackXlsxWorkerUrlForTest(null); delete process.env.RACK_XLSX_TIMEOUT_MS; console.error = orig;
  }
  assert.equal(r.statusCode, 500);
  assert.equal(r.body.ok, false);
  assert.equal(r.body.code, 'xlsx-timeout');
  assert.equal(r.body.reason, '엑셀을 만들지 못했습니다 — 엑셀 생성이 1초 안에 끝나지 않아 멈췄습니다.');
  assert.doesNotMatch(r.body.reason, /서버 오류/);
  assert.equal(r.raw, undefined);
  assert.ok(errs.some((s) => s.includes('[rack] 엑셀 만들기 실패') && s.includes('1초')), `콘솔에도 남긴다 ${JSON.stringify(errs)}`);
  const ok = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN, params: { id: rid } });
  assert.equal(ok.statusCode, 200, `잠금이 풀렸다 ${JSON.stringify(ok.body)}`);
  assert.ok(Buffer.isBuffer(ok.raw) && ok.raw.length > 0);
});

test('② 워커 오류 — code xlsx-worker-error · 원문 조각은 200자까지', async () => {
  const rid = await ridP;
  const orig = console.error; console.error = () => {};
  X._setRackXlsxWorkerUrlForTest(fakeWorker('error'));
  let r;
  try { r = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN, params: { id: rid } }); } finally { X._setRackXlsxWorkerUrlForTest(null); console.error = orig; }
  assert.equal(r.statusCode, 500);
  assert.equal(r.body.code, 'xlsx-worker-error');
  assert.match(r.body.reason, /^엑셀을 만들지 못했습니다 — 엑셀 생성 실패: boom x+\.$/);
  assert.ok(r.body.reason.length <= '엑셀을 만들지 못했습니다 — '.length + 200 + 1, `200자 상한 ${r.body.reason.length}`);
});

test('③ 본문 함수 — 마침표 한 번 · 코드 사상 · 모르는 오류', () => {
  const orig = console.error; console.error = () => {};
  try {
    const b = (code, message) => RT.xlsxFailBody(Object.assign(new Error(message), code ? { code } : {}));
    assert.deepEqual(b('worker-oom', '엑셀 워커가 메모리 한도를 넘어 끝났습니다(포탈은 영향 없음).'),
      { ok: false, code: 'xlsx-worker-oom', reason: '엑셀을 만들지 못했습니다 — 엑셀 워커가 메모리 한도를 넘어 끝났습니다(포탈은 영향 없음).' });
    assert.equal(b('worker-exit', '끝났습니다(코드 1).').code, 'xlsx-worker-exit');
    assert.equal(b(null, 'Invalid worksheet').code, 'xlsx-failed', '인라인(코드 없는) 오류');
    assert.equal(b('EACCES', 'x').code, 'xlsx-failed', '공용 워커 코드가 아닌 것은 싣지 않는다');
    assert.equal(b(null, '').reason, '엑셀을 만들지 못했습니다.');
    assert.equal(b(null, 'a。').reason, '엑셀을 만들지 못했습니다 — a.');
  } finally { console.error = orig; }
});

test('④ 배선 — 만들기 단계에서만 사유 본문 · 원장 오류(RackError)는 예전대로 · 끊김은 응답하지 않는다', () => {
  const src = strip(fs.readFileSync(path.resolve(HERE, '../src/routes/api/rack.js'), 'utf8'));
  const at = src.indexOf("api.get('/tools/rack/room/:id/xlsx'");
  const body = src.slice(at, src.indexOf("api.post('/tools/rack/op'", at));
  assert.match(body, /if \(v && !ac\.signal\.aborted\) \{ making = true; buf = await renderRoomXlsx\(v, \{ signal: ac\.signal \}\); \}/);
  const c = body.slice(body.indexOf('} catch (e) {'));
  const iAbort = c.indexOf("if (e?.code === 'aborted' || ac.signal.aborted) return undefined;");
  const iFail = c.indexOf('if (making && !(e instanceof R.RackError)) return res.status(500).json(xlsxFailBody(e));');
  assert.ok(iAbort >= 0 && iFail > iAbort, '끊김 먼저(응답할 곳이 없다) — 그다음 만들기 실패 본문');
  assert.ok(c.indexOf('throw e;') > iFail, '그 밖은 바깥 sendErr');
});

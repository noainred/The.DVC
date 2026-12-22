// 랙 실장도 26회차 R26L-1(재현): 전산실 엑셀의 직렬화(writeBuffer)가 메인 이벤트 루프를 랙 400대에서 0.6~0.9초 멈췄다 — 조립 · 직렬화를 공용 엑셀 워커로 옮겼다.
//   ① 기본 경로가 워커이고 결과가 인라인과 같다(시트 모델 통째로) ② 워커로 넘기는 줄인 보기(xlsxViewOf)가 엑셀이 읽는 칸을 모두 담는다
//   ③ 워커를 못 띄우면 메인에서 · RACK_XLSX_WORKER=0 은 메인에서 ④ 요청이 끊기면 멈춘다(워커 · 라우트 — 응답하지 않고 잠금을 푼다)
//   ⑤ 라우트 · 워커 파일 배선 ⑥ 워커 경로는 큰 전산실에서도 메인 루프를 오래 멈추지 않는다(인라인 대비 비율)
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackxlsxw-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp;
process.env.RACK_DB = path.join(tmp, 'rack.db');

const X = await import(`${S}/rack/roomXlsx.js`);
const strip = (await import('./_stripComments.js')).stripComments;

const STAMP = '2000-01-02';   // 오늘과 다른 날 — 받은 날짜를 쓰는지 가른다
/** 엑셀이 읽는 칸을 모두 쓰고, 엑셀이 읽지 않는 큰 칸(연결 정보 · 하드웨어 요약 · 가림 표시)도 섞은 보기. */
function richView(nRacks = 3) {
  const racks = Array.from({ length: nRacks }, (_, i) => ({
    id: `r${i}`, name: `R${String(i).padStart(3, '0')}`, role: i % 2 ? 'NW' : '', row: i % 3 ? `${i % 3}` : '', demo: i === 1, heightU: 12,
    pduA: i, pduB: i + 1, totals: { usePct: i === 2 ? null : 25, usedU: 3, devices: 3, opW: i === 0 ? null : 500, opRead: 2, ratedW: 900, ratedRead: 3, weightKg: 40, weightRead: 1 },
    extraBig: 'x'.repeat(200), masked: true,
  }));
  const places = [];
  for (const [i, r] of racks.entries()) {
    places.push({ rackId: r.id, face: 'full', uStart: 1, uSize: 2, label: `DEV-${i}`, model: 'PowerEdge R760', serial: `SN${i}`, extraSerials: [`EX${i}a`, `EX${i}b`],
      link: { hostname: `host-${i}.corp.example`, mgmtHost: '192.0.2.10', hw: { cpu: 'x'.repeat(500) } }, demo: i === 0, weightKg: 20, opW: 300, ratedW: 600, kind: 'server', id: `p${i}a` });
    places.push({ rackId: r.id, face: 'front', uStart: 5, uSize: 1, label: '', model: 'SW', serial: '', weightKg: null, opW: null, ratedW: 100, id: `p${i}b` });
    places.push({ rackId: r.id, face: 'rear', uStart: 7, uSize: 1, label: `REAR-${i}`, model: 'PDU', serial: `RS${i}`, extraSerials: [], link: null, demo: i === 2, weightKg: 3, opW: null, ratedW: 50, id: `p${i}c` });
  }
  return { corp: { id: 'kr', name: 'KR 법인', extra: 1 }, site: { id: 's', name: 'KR-1', demo: false }, room: { id: 'rm', name: '3층 A', demo: false, rev: 7 }, racks, places,
    unplaced: [{ id: 'u1', serviceTag: 'UNPL' }], canEdit: true, serialsHidden: false };
}
async function sheetModels(buf) {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
  return wb.worksheets.map((ws) => ({ name: ws.name, model: JSON.stringify(ws.model) }));
}

test('② 줄인 보기(xlsxViewOf)로 만든 엑셀 = 전체 보기로 만든 엑셀(시트 모델 통째로) · 엑셀이 읽지 않는 큰 칸은 싣지 않는다', async () => {
  const view = richView(14);   // 시트 2장(RACKS_PER_SHEET 12)
  const full = await sheetModels(await X.buildRoomXlsx(view, { stamp: STAMP }));
  const slim = await sheetModels(await X.buildRoomXlsx(X.xlsxViewOf(view), { stamp: STAMP }));
  assert.equal(full.length, 2);
  assert.deepEqual(slim, full);
  const sv = JSON.stringify(X.xlsxViewOf(view));
  for (const k of ['mgmtHost', 'extraBig', '"hw"', 'unplaced', 'UNPL', '"masked"']) assert.ok(!sv.includes(k), `줄인 보기에 ${k} 가 없다`);
  // 데모 표시 · 후면 줄 · 추가 시리얼 · 호스트 이름이 실제로 시트에 있다(대조가 빈 시트끼리의 헛통과가 아님)
  const all = full.map((s) => s.model).join('\n');
  for (const k of ['(데모)', '후면 U7', 'EX0a', 'host-0.corp.example', '(앞 반깊이)', '데모(mock) 자료가 섞여', `포탈 원장 · ${STAMP}`]) assert.ok(all.includes(k), k);
});

test('② 보탬: 보기에 칸이 없어도 깨지지 않는다(연결 없음 · 추가 시리얼 없음 · 랙 없음)', async () => {
  const v = X.xlsxViewOf({ corp: { name: 'c' }, site: { name: 's' }, room: { name: 'EMPTY' }, racks: [], places: [] });
  const m = await sheetModels(await X.buildRoomXlsx(v, { stamp: STAMP }));
  assert.equal(m.length, 1); assert.ok(m[0].model.includes('EMPTY'));
  assert.deepEqual(X.xlsxViewOf(null), { corp: {}, site: {}, room: {}, racks: [], places: [] });
});

test('① 기본은 워커 — 결과가 인라인과 같다(날짜는 메인이 정해 넘긴다)', async () => {
  const view = richView(5);
  const viaWorker = await X.renderRoomXlsx(view);
  assert.equal(X.rackXlsxLastRenderMode(), 'worker');
  const { todayStamp } = await import(`${S}/util/dayKey.js`);
  const inline = await X.buildRoomXlsx(view, { stamp: todayStamp() });
  assert.deepEqual(await sheetModels(viaWorker), await sheetModels(inline));
});

test('③ 워커를 띄우지 못하면 메인에서 만든다 · RACK_XLSX_WORKER=0 은 메인', async () => {
  const view = richView(2);
  X._setRackXlsxWorkerUrlForTest(new URL('file:///nonexistent/rack-xlsx-worker-1208.js'));
  const warn = console.warn; const warned = []; console.warn = (...a) => warned.push(a.join(' '));
  try {
    const buf = await X.renderRoomXlsx(view);
    assert.equal(X.rackXlsxLastRenderMode(), 'inline');
    assert.equal((await sheetModels(buf)).length, 1);
    assert.ok(warned.some((w) => w.includes('[rack-xlsx]')), '못 띄운 사유를 콘솔에 남긴다');
  } finally { X._setRackXlsxWorkerUrlForTest(null); console.warn = warn; }
  process.env.RACK_XLSX_WORKER = '0';
  try { await X.renderRoomXlsx(view); assert.equal(X.rackXlsxLastRenderMode(), 'inline'); } finally { delete process.env.RACK_XLSX_WORKER; }
  await X.renderRoomXlsx(view); assert.equal(X.rackXlsxLastRenderMode(), 'worker', '끈 뒤 다시 워커');
});

test('④ 요청이 끊기면 멈춘다 — 이미 끊김 · 만드는 중 끊김 둘 다 code aborted', async () => {
  const view = richView(3);
  const ac0 = new AbortController(); ac0.abort();
  await assert.rejects(X.renderRoomXlsx(view, { signal: ac0.signal }), (e) => e.code === 'aborted');
  const ac = new AbortController();
  const p = X.renderRoomXlsx(view, { signal: ac.signal });
  setTimeout(() => ac.abort(), 5);   // 워커 기동(exceljs 적재)만으로 5ms 를 넘는다
  await assert.rejects(p, (e) => e.code === 'aborted');
});

test('④ 라우트: 받을 사람이 떠나면 응답하지 않고 잠금을 푼다 · 남아 있으면 워커로 만든 파일을 보낸다', async () => {
  const dc = await import(`${S}/datacenter/store.js`);
  const { store } = await import(`${S}/store.js`);
  const RT = await import(`${S}/routes/api/rack.js`);
  const routes = new Map();
  RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
  const call = async (key, { user, params = {}, body = {}, leave = false }) => {
    const res = { statusCode: 200, headers: {}, body: undefined, writableEnded: false, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.writableEnded = true; return this; },
      setHeader(k, v) { this.headers[k] = v; }, end(b) { this.raw = b; this.writableEnded = true; return this; },
      on(ev, fn) { if (ev === 'close' && leave) fn(); } };   // leave — 등록하자마자 연결이 끊긴 것처럼
    const req = { user, params, query: {}, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
    for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
    return res;
  };
  const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
  store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'vc-a', status: 'ok' }], hosts: [], vms: [] };
  dc.addDatacenter({ id: 'kr', name: 'KR 법인' }); dc.setVcenterDatacenter('vc-a', 'kr');
  const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
  const sid = (await op({ op: 'site.add', corpId: 'kr', name: 'KR-X' })).body.id;
  const rid = (await op({ op: 'room.add', siteId: sid, name: 'XW' })).body.id;
  assert.equal((await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'A1', heightU: 10 } })).statusCode, 200);
  const gone = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN, params: { id: rid }, leave: true });
  assert.equal(gone.body, undefined, '끊긴 요청에 JSON(500 등)을 쓰지 않는다');
  assert.equal(gone.raw, undefined, '끊긴 요청에 파일을 쓰지 않는다');
  assert.equal(gone.statusCode, 200, '상태 코드를 건드리지 않는다');
  // 만드는 도중에 끊김 — 준비 신호를 보내지 않는 워커로 붙잡아 두고 끊는다: 워커를 끝내고(aborted) 응답하지 않으며 잠금을 푼다
  const hang = path.join(tmp, 'hang-worker.mjs'); fs.writeFileSync(hang, 'setInterval(() => {}, 1000);\n');
  X._setRackXlsxWorkerUrlForTest(new URL(`file://${hang}`));
  let closeFn = null;
  const midRes = { statusCode: 200, headers: {}, body: undefined, writableEnded: false, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.writableEnded = true; return this; },
    setHeader(k, v) { this.headers[k] = v; }, end(b) { this.raw = b; this.writableEnded = true; return this; }, on(ev, fn) { if (ev === 'close') closeFn = fn; } };
  const midReq = { user: ADMIN, params: { id: rid }, query: {}, body: {}, ip: '127.0.0.1', headers: {}, method: 'GET', originalUrl: '/api/tools/rack/room/x/xlsx' };
  try {
    const h = routes.get('GET /tools/rack/room/:id/xlsx');
    const running = (async () => { for (const fn of h) { let n = false; await fn(midReq, midRes, () => { n = true; }); if (!n) break; } })();
    const t0 = Date.now(); while (!closeFn && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 5));
    assert.ok(closeFn, '끊김 처리기를 걸었다');
    await new Promise((r) => setTimeout(r, 150));   // 워커는 준비 신호를 보내지 않는다 — 만드는 중
    closeFn();
    await running;
    assert.equal(midRes.body, undefined, '만드는 도중 끊긴 요청에 오류 JSON 을 쓰지 않는다');
    assert.equal(midRes.raw, undefined);
  } finally { X._setRackXlsxWorkerUrlForTest(null); }
  const ok = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN, params: { id: rid } });
  assert.equal(ok.statusCode, 200, `잠금이 풀렸다(409 아님) ${JSON.stringify(ok.body)}`);
  assert.equal(X.rackXlsxLastRenderMode(), 'worker', '라우트는 워커 경로');
  const m = await sheetModels(ok.raw);
  assert.equal(m.length, 1); assert.ok(m[0].model.includes('A1'));
});

test('⑤ 배선 — 라우트는 renderRoomXlsx(+끊김 신호)만 · 워커 파일은 같은 조립 함수 · 워커가 라우터 · 원장을 불러오지 않는다', () => {
  const route = strip(fs.readFileSync(path.resolve(HERE, '../src/routes/api/rack.js'), 'utf8'));
  assert.match(route, /buf = await renderRoomXlsx\(v, \{ signal: ac\.signal \}\);/);
  assert.doesNotMatch(route, /await buildRoomXlsx\(/);
  assert.doesNotMatch(route, /writeBuffer\(/);
  assert.equal((route.match(/abortWhenClientGone\(req, res, ac\);/g) || []).length, 2, '엑셀 · 판 상세 두 곳 — 끊김 감지는 공용 도우미로(31회차 R31S-1 · res close 만 듣는 줄은 없다)');
  assert.doesNotMatch(route, /res\.on\?\.\('close'/);
  const w = strip(fs.readFileSync(path.resolve(HERE, '../src/rack/roomXlsxWorker.js'), 'utf8'));
  assert.match(w, /serveXlsxWorker\(parentPort, buildRoomXlsxPayload\)/);
  const mod = strip(fs.readFileSync(path.resolve(HERE, '../src/rack/roomXlsx.js'), 'utf8'));
  const imports = [...mod.matchAll(/^import .* from '([^']+)';$/gm)].map((x) => x[1]).sort();
  // timeSlice.js 는 가져오는 모듈이 없는 잎 모듈이다(main 의 '모든 양보를 공용 yieldTurn 으로' 와 병합 — yieldQueueAll3800) · cutUnits.js 도 의존 없는 모듈(48회차 — 시트 이름 자르기)
  assert.deepEqual(imports, ['../util/cutUnits.js', '../util/dayKey.js', '../util/timeSlice.js', '../util/xlsxWorkerRun.js', 'exceljs'], '워커가 싣는 모듈 — 원장 · 설정 · 라우터를 열지 않는다');
  assert.doesNotMatch(strip(fs.readFileSync(path.resolve(HERE, '../src/util/timeSlice.js'), 'utf8')), /^import /m, 'timeSlice.js 는 잎 모듈로 남는다');
  assert.match(mod, /payload: \{ view: xlsxViewOf\(view\), stamp: todayStamp\(\) \}/, '워커에는 줄인 보기와 메인의 날짜를 넘긴다');
});

test('⑥ 큰 전산실(랙 200대): 워커 경로의 최대 루프 정지는 인라인의 절반보다 짧다', async () => {
  const view = richView(200);
  const maxGap = async (fn) => {
    let last = performance.now(); let max = 0; let on = true;
    const tick = () => { const t = performance.now(); max = Math.max(max, t - last); last = t; if (on) setImmediate(tick); };
    setImmediate(tick);
    try { await fn(); } finally { on = false; }
    return max;
  };
  await X.renderRoomXlsx(richView(1));   // 첫 워커 기동 비용(모듈 적재)을 빼고 잰다
  const inline = await maxGap(() => X.buildRoomXlsxPayload({ view: X.xlsxViewOf(view), stamp: STAMP }));
  const worker = await maxGap(() => X.renderRoomXlsx(view));
  assert.equal(X.rackXlsxLastRenderMode(), 'worker');
  assert.ok(inline > 50, `인라인 정지가 측정할 만큼 커야 비교가 뜻이 있다(실제 ${inline.toFixed(0)}ms)`);
  assert.ok(worker < inline / 2, `워커 ${worker.toFixed(0)}ms < 인라인 ${inline.toFixed(0)}ms / 2`);
});

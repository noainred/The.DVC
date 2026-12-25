/**
 * 데이터 흐름 지도 — **기록 지점**과 **API 응답**(v3.131.1 점검 2차 · 독립 검토에서 재현한 것).
 * 기록 지점 네 곳(라우터 GET 훅 · POST 훅 · 본문 파서 오류 · 큰 본문 게이트)을 실제 라우터와 실제 HTTP 로 통과시킨다 —
 * 손으로 만든 입력으로는 '어느 글자가 키가 되는가' 를 볼 수 없다(결함이 전부 그 자리였다).
 *   R1 토큰 없는 깨진 본문이 가짜 엣지 '(unknown)' 과 요청자가 고른 경로를 지도에 만들었다
 *   R2 `/FLEET` · `/fleet/` 이 `/fleet` 과 다른 칸이 됐다(정상 수신이 '라우터에 없는 경로' 로 그려졌다)
 *   R3 헤더에 못 싣는 이름(한글)의 엣지는 `?agent=` 로만 이름을 보낸다 — POST 기록이 '(unknown)' 한 칸에 합쳐졌다
 *   R4 토큰 없는 POST 한 건의 vcenterId 가 '인벤토리 점검' 의 그 vCenter 를 '거부됨' 으로 만들었다
 *   R5 거부의 검증 여부가 그 요청의 것으로 적힌다(개별 토큰 = 검증됨)
 *   R6 큰 본문 게이트의 거부도 같은 규칙
 *   A1 등록부를 못 읽었는데 세 지도가 표지 없이 '수집 서버가 없습니다 · 등록부에 없음' 으로 그렸다
 *   A2 계측이 바뀌어도 화면(If-None-Match)은 스냅샷 세대가 바뀔 때까지 304 로 옛 지도를 받았다
 *   A3 리다이렉트 초과 오류 문구에 URL 전체가 실렸다(이 문구는 지도의 사유 칸으로 나간다)
 */
import './_isolateConfig.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { stripComments } from './_stripComments.js';

const SHARED = 'shared-token-31311-0123456789abcdef';
process.env.CENTRAL_TOKEN = SHARED;
process.env.DATA_SOURCE = 'live';
process.env.AUTH_ENABLED = 'true';

const C = await import('../src/routes/central.js');
const { issueAgentToken, revokeAgentToken, agentTokenLive, resolveAgentToken, resolveAgentByToken, _resetAgentTokenCache } = await import('../src/central/agentTokens.js');
const { rejectStats, resetRejects } = await import('../src/central/ingestReject.js');
const { getIngestStats, resetIngestStats } = await import('../src/central/ingestStats.js');
const { pullStats, resetPullStats, PULL_UNAUTH_KEY } = await import('../src/central/pullStats.js');
const { buildDataFlow } = await import('../src/dataflow/build.js');
const { declaredRoutes } = await import('../src/routes/api/dataFlow.js');
const { scanInventory, INV_STATE } = await import('../src/portalcheck/invScan.js');

let srv; let base; let T1;
before(async () => {
  const express = (await import('express')).default;
  T1 = issueAgentToken('gm1').token;
  assert.ok(T1, '전제: 개별 토큰 발급');
  const app = express();
  // index.js 와 같은 순서: 전역 파서(원문 사전 거름) → 봉인 모양 입력 거절(거절을 거부 기록에 남긴다) → central 라우터
  const G = await import('../src/security/sealedInput.js');
  app.use(express.json({ limit: '32kb', verify: G.sealScanVerify }));
  app.use(G.sealedInputGuard({ onReject: (req, info) => C.recordCentralInputReject(req, info) }));
  // 반증 3차(회수 경합): 이 헤더가 있으면 응답을 끝내기 **직전에** 그 이름의 개별 토큰을 회수한다 — 요청은 인증을 통과했고(시작 때) 기록은 응답 끝에서 남는다.
  app.use((req, res, next) => {
    const n = req.get('X-Test-Revoke-Before-End');
    if (n) { const end = res.end.bind(res); res.end = (...a) => { revokeAgentToken(n); return end(...a); }; }
    // 반증 4차 H4(회전 경합): 응답을 끝내기 직전에 같은 이름으로 **다시 발급**한다 — 옛 토큰은 죽고 그 이름에는 새 토큰이 있다.
    const r = req.get('X-Test-Rotate-Before-End');
    if (r) { const end = res.end.bind(res); res.end = (...a) => { issueAgentToken(r); return end(...a); }; }
    next();
  });
  app.use('/api/central', C.centralRouter);
  // 라우터를 지나간 뒤 4xx 오류를 던지는 요청(핸들러가 던진 오류가 전역 오류 처리기로 가는 꼴 — 두 번 적히면 안 된다)
  app.post('/api/central/zz-throws-after-router', (_req, _res, next) => next(Object.assign(new Error('x'), { status: 400 })));
  // index.js 의 SPA 폴백과 같은 꼴 — 없는 경로의 GET 은 이 라우트가 받고 req.route.path 가 '*' 가 된다(반증 D4 · 아래 소스 대조가 index.js 에 이 라우트가 있음을 본다)
  app.get('*', (_req, res) => res.status(404).type('html').send('<!doctype html>'));
  // index.js 전역 오류 처리기와 같은 호출(그쪽이 이 함수를 부르는지는 맨 아래 소스 대조가 본다)
  app.use((err, req, res, _next) => {
    const status = Number(err?.status || err?.statusCode) || 500;
    if (status >= 400 && status < 500) C.recordCentralBodyReject(req, { status, err });
    res.status(status).json({ ok: false });
  });
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api/central`;
});
after(() => { srv?.close(); });

const reset = () => { resetRejects(); resetIngestStats(); resetPullStats(); };
const send = async (method, p, { token, body, raw, headers = {} } = {}) => {
  const r = await fetch(`${base}${p}`, {
    method,
    headers: { ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'X-Central-Token': token } : {}), ...headers },
    ...(method === 'POST' ? { body: raw ?? JSON.stringify(body ?? {}) } : {}),
  });
  const text = await r.text();
  // 기록은 응답 finish 에서 남는다 — 응답을 받은 뒤 한 틱 양보
  await new Promise((ok) => setImmediate(ok));
  let json = null; try { json = JSON.parse(text); } catch { /* 본문이 JSON 이 아닐 수 있다 */ }
  return { status: r.status, body: json };
};
/** 요청줄 · 헤더 · 본문을 글자 그대로 보낸다 — fetch 는 GET 본문 · 절대형 요청줄 · 대문자 마운트를 그대로 못 보낸다. 응답 첫 줄을 돌려준다. */
const rawSend = (text) => new Promise((ok) => {
  const sock = net.connect(srv.address().port, '127.0.0.1', () => sock.write(text));
  let buf = '';
  sock.on('data', (d) => { buf += d; });
  sock.on('end', () => setImmediate(() => ok(buf.split('\r\n')[0])));
  sock.on('error', (e) => ok(`ERR ${e.message}`));
});
const rawReq = (method, target, { token, name, body = '{bad', type = 'application/json' } = {}) => rawSend(
  `${method} ${target} HTTP/1.1\r\nHost: x\r\n${token ? `X-Central-Token: ${token}\r\n` : ''}${name ? `X-Agent-Name: ${name}\r\n` : ''}Content-Type: ${type}\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
const DECLARED_GET = new Set(declaredRoutes().filter((r) => r.side === 'central' && r.method === 'GET').map((r) => r.path));
const flow = () => buildDataFlow({ now: Date.now() + 5_000, routes: declaredRoutes(), collectors: [{ id: 'gm1', url: 'https://10.0.0.1:3000' }],
  ingest: getIngestStats(), pulls: pullStats(), rejects: rejectStats() });
const DECLARED_POST = new Set(declaredRoutes().filter((r) => r.side === 'central' && r.method === 'POST').map((r) => r.path));

test('전제 — 선언 POST 경로 수 + 1 이 거부 기록의 경로 종류 상한 안이다(넘으면 엣지 한 곳의 거부가 (기타) 로 합쳐진다)', async () => {
  const { REJECT_MAX_ENDPOINTS } = await import('../src/central/ingestReject.js');
  assert.ok(DECLARED_POST.size >= 40, `선언 POST 경로 ${DECLARED_POST.size}`);
  assert.ok(DECLARED_POST.size + 1 <= REJECT_MAX_ENDPOINTS, `선언 POST ${DECLARED_POST.size} + 1 > 상한 ${REJECT_MAX_ENDPOINTS} — 상한을 올릴 것`);
});

test('R1 토큰 없는 깨진 본문 — 인증 실패 한 칸에만 남는다(가짜 엣지 · 요청자가 고른 경로가 생기지 않는다)', async () => {
  reset();
  const paths = ['/inventory', '/INVENTORY/', '/fleet'];
  for (let i = 0; i < 37; i++) paths.push(`/attacker-${i}/x`);
  for (const p of paths) {
    const r = await send('POST', p, { raw: '{"agent":"victim-edge","vcenterId":"vc-1",,,', headers: { 'X-Agent-Name': 'victim-edge' } });
    assert.equal(r.status, 400, p);
  }
  const rj = rejectStats();
  assert.deepEqual(rj.rows.map((r) => r.agent), [PULL_UNAUTH_KEY], '인증 실패 요청이 주장한 이름 · (unknown) 으로 행이 생기면 안 된다');
  const by = rj.rows[0].byEndpoint;
  assert.deepEqual(Object.keys(by).sort(), [C.UNKNOWN_ROUTE_KEY, '/fleet', '/inventory'].sort(), '경로 칸은 선언 경로 또는 한 칸');
  assert.equal(by['/inventory'], 2, '대소문자 · 끝 슬래시 변형은 같은 선언 경로다');
  assert.equal(by[C.UNKNOWN_ROUTE_KEY], 37);
  assert.ok(rj.recent.every((r) => r.agent === PULL_UNAUTH_KEY && (DECLARED_POST.has(r.endpoint) || r.endpoint === C.UNKNOWN_ROUTE_KEY)));
  assert.ok(rj.recent.every((r) => !r.vcenterId), '인증 실패 요청의 본문 값은 기록하지 않는다');
  const f = flow();
  assert.ok(!f.edges.some((e) => e.name === '(unknown)' || e.name === 'victim-edge'), '가짜 엣지가 그려지면 안 된다');
  assert.equal(f.links.length, 0, '인증 실패는 선이 아니다');
  assert.equal(f.totals.fail, 0);
  assert.equal(f.unauth.count, 40);
  assert.deepEqual(f.undeclared, [`central:POST ${C.UNKNOWN_ROUTE_KEY}`], '라우터에 없는 경로는 한 칸으로만 밝힌다');
});

test('R1 토큰 있는 깨진 본문 — 그 엣지의 선언 경로에 남는다(개별 토큰 = 검증됨 · 공유 토큰 = 주장한 이름)', async () => {
  reset();
  assert.equal((await send('POST', '/Inventory?x=1', { token: T1, raw: '{bad' })).status, 400);
  assert.equal((await send('POST', '/fleet', { token: SHARED, raw: '{bad', headers: { 'X-Agent-Name': 'edge-shared' } })).status, 400);
  const rj = rejectStats();
  const a = rj.rows.find((r) => r.agent === 'gm1');
  assert.deepEqual(a.byEndpoint, { '/inventory': 1 });
  assert.equal(a.verified, true);
  assert.equal(a.lastByEndpoint['/inventory'].verified?.reason, '본문 JSON 을 읽지 못했습니다');
  const b = rj.rows.find((r) => r.agent === 'edge-shared');
  assert.deepEqual(b.byEndpoint, { '/fleet': 1 });
  assert.equal(b.verified, false);
  const f = flow();
  const l = f.links.find((x) => x.edge === 'gm1');
  assert.equal(l.state, 'fail');
  assert.equal(l.unverified, false);
  assert.equal(f.links.find((x) => x.edge !== 'gm1').unverified, true);
});

test('R2 경로 변형 — 대소문자 · 끝 슬래시가 달라도 선언 경로 한 칸에 적힌다(수신 · 거부 · 요청 모두)', async () => {
  reset();
  for (const p of ['/fleet', '/FLEET', '/fleet/', '/Fleet/']) {
    const r = await send('POST', p, { token: SHARED, body: { agent: 'edge-a', baremetal: [] } });
    assert.equal(r.status, 200, `${p} ${JSON.stringify(r.body)}`);
  }
  const row = getIngestStats().rows.find((r) => r.agent === 'edge-a');
  assert.deepEqual(row.byEndpoint.map((e) => [e.endpoint, e.count]), [['/fleet', 4]], '변형 경로가 다른 칸이 되면 지도에 ‘라우터에 없는 경로’ 가 생긴다');
  // 거부(핸들러 400 — agent 없음)도 같은 칸
  for (const p of ['/FLEET', '/fleet/']) assert.equal((await send('POST', p, { token: SHARED, body: { baremetal: [] } })).status, 400);
  const rej = rejectStats().rows.find((r) => r.agent === '(unknown)');
  assert.deepEqual(rej.byEndpoint, { '/fleet': 2 });
  // GET
  for (const p of ['/storage-config?agent=edge-a', '/STORAGE-CONFIG/?agent=edge-a']) await send('GET', p, { token: SHARED });
  const pr = pullStats().rows.find((r) => r.agent === 'edge-a');
  assert.deepEqual(pr.byEndpoint.map((e) => [e.endpoint, e.count]), [['/storage-config', 2]]);
  const f = flow();
  assert.deepEqual(f.undeclared, [], '선언 경로로 온 요청이 undeclared 로 그려지면 안 된다');
  assert.deepEqual(f.unmapped, []);
});

test('R3 헤더에 못 싣는 이름의 엣지 — POST 기록의 이름은 쿼리 agent 에서도 읽는다', async () => {
  reset();
  const name = '서울-엣지';
  // 본문에 agent 가 없는 push(엣지 agentNameCarry 가 ?agent= 를 붙인다) — 핸들러는 400 이지만 기록의 이름 칸을 본다
  const r = await send('POST', `/fleet?agent=${encodeURIComponent(name)}`, { token: SHARED, body: { baremetal: [] } });
  assert.equal(r.status, 400);
  assert.deepEqual(rejectStats().rows.map((x) => x.agent), [name], '이름을 못 읽어 (unknown) 한 칸에 합쳐지면 엣지를 가를 수 없다');
  // 인증 실패는 쿼리 이름도 믿지 않는다
  reset();
  await send('POST', `/fleet?agent=${encodeURIComponent(name)}`, { body: { baremetal: [] } });
  assert.deepEqual(rejectStats().rows.map((x) => x.agent), [PULL_UNAUTH_KEY]);
});

test('R4 토큰 없는 POST 의 vcenterId 는 기록하지 않는다 — 인벤토리 점검이 그 vCenter 를 ‘거부됨’ 으로 만들지 않는다', async () => {
  reset();
  const r = await send('POST', '/inventory', { body: { agent: 'edge-a', vcenterId: 'vc-victim', hosts: [], vms: [] } });
  assert.equal(r.status, 403);
  const rj = rejectStats();
  assert.equal(rj.recent.length, 1);
  assert.equal(rj.recent[0].vcenterId, '', '인증 실패 요청의 본문 vcenterId 를 믿으면 안 된다');
  const scan = scanInventory({
    now: Date.now() + 1_000,
    vcenters: [{ id: 'vc-victim', name: 'V', collectMode: 'site' }],
    rejects: rj,
  });
  const row = (scan.rows || []).find((x) => x.id === 'vc-victim' || x.vcenterId === 'vc-victim');
  assert.ok(row, `전제: 점검 행이 있다 — ${JSON.stringify(Object.keys(scan))}`);
  assert.notEqual(row.state, INV_STATE.REJECTED, '토큰 없는 요청 한 건이 vCenter 를 거부됨(장애)으로 만들면 안 된다');
});

test('R5 거부의 검증 여부는 그 요청의 것 — 개별 토큰으로 인증된 뒤 핸들러가 거부한 것만 검증됨', async () => {
  reset();
  // 개별 토큰: 인증은 통과하고 핸들러가 400(vcenterId 없음)
  const a = await send('POST', '/inventory', { token: T1, body: { hosts: [], vms: [] } });
  assert.ok(a.status >= 400 && a.status < 500, `개별 토큰 거부 ${a.status}`);
  // 공유 토큰이 같은 이름을 주장
  const b = await send('POST', '/inventory', { token: SHARED, body: { agent: 'gm1', hosts: [], vms: [] } });
  assert.ok(b.status >= 400 && b.status < 500, `공유 토큰 거부 ${b.status}`);
  const rj = rejectStats();
  const rec = rj.recent.filter((r) => r.agent === 'gm1');
  assert.deepEqual(rec.map((r) => r.verified), [false, true], '최근 원문(새 것 먼저)에 요청별 검증 여부가 실린다');
  const last = rj.rows.find((r) => r.agent === 'gm1').lastByEndpoint['/inventory'];
  assert.ok(last.verified?.at > 0, '경로별 마지막 **검증된** 거부가 따로 남는다(공유 토큰 거부가 덮지 않는다)');
});

test('R6 큰 본문 게이트의 거부 — 이름 · 경로 칸이 라우터 훅과 같은 규칙이다', () => {
  reset();
  const req = (headers, url) => ({ method: 'POST', originalUrl: url, query: {}, get: (k) => headers[String(k).toLowerCase()] });
  C.recordCentralGateReject(req({ 'x-central-token': SHARED }, '/api/central/INVENTORY/?agent=x'), { who: 'edge-b', status: 503, len: 1234, reason: '동시 처리 한도' });
  C.recordCentralGateReject(req({ 'x-central-token': T1 }, '/api/central/guest-disk'), { who: 'someone-else', status: 503, len: 9, reason: '동시 처리 한도' });
  C.recordCentralGateReject(req({}, '/api/central/whatever/else'), { who: 'ghost', status: 503, len: 9, reason: '동시 처리 한도' });
  const rows = Object.fromEntries(rejectStats().rows.map((r) => [r.agent, r]));
  assert.deepEqual(Object.keys(rows).sort(), [PULL_UNAUTH_KEY, 'edge-b', 'gm1'].sort());
  assert.deepEqual(rows['edge-b'].byEndpoint, { '/inventory': 1 });
  assert.equal(rows['edge-b'].lastKind, 'busy');
  assert.equal(rows['edge-b'].verified, false);
  assert.deepEqual(rows.gm1.byEndpoint, { '/guest-disk': 1 }, '개별 토큰이면 주장한 이름이 아니라 토큰의 이름이다');
  assert.equal(rows.gm1.verified, true);
  assert.deepEqual(rows[PULL_UNAUTH_KEY].byEndpoint, { [C.UNKNOWN_ROUTE_KEY]: 1 });
});

// ── 반증(2026-12-24)에서 재현한 것 ────────────────────────────────────────────────────────────────────────
test('D2 본문이 깨진 GET — 거부 기록(POST 저장소)에 적지 않는다(‘POST /<GET 경로>’ 라는 없는 경로가 생기지 않는다)', async () => {
  reset();
  const getOnly = [...DECLARED_GET].filter((p) => !DECLARED_POST.has(p));
  assert.ok(getOnly.length >= 10, `전제: GET 전용 선언 경로 ${getOnly.length}`);
  for (const p of getOnly) assert.match(await rawReq('GET', `/api/central${p}`), / 400 /, p);       // 토큰 없음
  assert.match(await rawReq('GET', `/api/central${getOnly[0]}`, { token: SHARED, name: 'gm1' }), / 400 /); // 공유 토큰 + 주장한 이름
  assert.match(await rawReq('GET', '/api/central/no-such-get'), / 400 /);                              // 없는 경로의 GET — 세지 않는다
  for (const m of ['PUT', 'DELETE', 'PATCH', 'OPTIONS']) assert.match(await rawReq(m, '/api/central/inventory'), / 400 /, m);
  assert.deepEqual(rejectStats().rows, [], '거부 기록은 POST 저장소다 — GET · 다른 메서드의 본문 오류를 적으면 지도가 그것을 POST 경로로 그린다');
  const pulls = Object.fromEntries(pullStats().rows.map((r) => [r.agent, r]));
  assert.deepEqual(Object.keys(pulls).sort(), [PULL_UNAUTH_KEY, 'gm1'].sort());
  assert.deepEqual(pulls[PULL_UNAUTH_KEY].byEndpoint.map((e) => e.endpoint).sort(), [...getOnly].sort(), '선언 GET 경로만 · 요청 기록의 실패로');
  assert.ok(pulls[PULL_UNAUTH_KEY].byEndpoint.every((e) => e.lastStatus === 400 && e.failCount === 1 && e.okCount === 0));
  assert.equal(pulls.gm1.verified, false);
  const f = flow();
  assert.deepEqual(f.undeclared, [], '라우터에 없는 경로가 그려지면 안 된다');
  assert.ok(f.routes.every((r) => !(r.method === 'POST' && getOnly.includes(r.path))), 'GET 전용 경로의 POST 판본이 생기면 안 된다');
  const l = f.links.filter((x) => x.edge === 'gm1');
  assert.deepEqual(l.map((x) => [x.route, x.state, x.unverified]), [[`central:GET ${getOnly[0]}`, 'fail', true]]);
  assert.equal(f.unauth.count, getOnly.length);
  assert.ok(f.unauth.routes.every((r) => r.method === 'GET'));
  // 반증 3차(살아남은 변이 G28): 라우터 밖에서 끝난 GET 도 **그 요청의 검증 여부**로 적는다 — 개별 토큰 엣지의 깨진 GET 은 확인된 실패다
  //   (늘 미검증으로 적으면 확인된 근거로 판정하는 연결에서 이 실패가 '주장만 한 것' 으로 빠진다).
  assert.match(await rawReq('GET', `/api/central${getOnly[1]}`, { token: T1 }), / 400 /);
  const vrow = pullStats().rows.find((r) => r.agent === 'gm1');
  assert.equal(vrow.verified, true);
  const ve = vrow.byEndpoint.find((e) => e.endpoint === getOnly[1]);
  assert.ok(ve.lastVerifiedFailAt > 0 && ve.lastVerifiedFailStatus === 400 && ve.lastVerifiedAt === ve.lastVerifiedFailAt, JSON.stringify(ve));
  assert.equal(vrow.byEndpoint.find((e) => e.endpoint === getOnly[0]).lastVerifiedAt, 0, '공유 토큰이 주장한 요청은 확인된 시각을 올리지 않는다');
});

test('D4 없는 경로 — 뒤쪽 앱 라우트의 경로 글자(‘*’)가 지도의 경로가 되지 않는다', async () => {
  reset();
  assert.equal((await send('GET', '/no-such-path?agent=gm1', { token: SHARED })).status, 404);
  assert.equal((await send('GET', '/no-such-path', {})).status, 404);
  assert.equal((await send('GET', '/storage-config?agent=gm1', { token: SHARED })).status, 200);
  const eps = pullStats().rows.flatMap((r) => r.byEndpoint.map((e) => e.endpoint));
  assert.deepEqual(eps, ['/storage-config'], '없는 경로의 GET 은 세지 않는다(요청자가 고른 글자 · 다른 라우트의 경로 글자 모두)');
  assert.deepEqual(flow().undeclared, []);
  assert.equal(C.centralRecordPath('GET', '*', '/no-such-path'), '');
  assert.equal(C.centralRecordPath('GET', '*', '/storage-config'), '/storage-config', '매칭 경로가 선언에 없으면 요청 경로를 접어 찾는다');
  assert.equal(C.centralRecordPath('POST', '/storage-config', '/zzz'), DECLARED_POST.has('/storage-config') ? '/storage-config' : '', '다른 메서드의 선언 경로를 믿지 않는다');
});

test('경로 접기는 라우터의 실제 매칭과 같다 — 라우터가 받지 않는 변형의 404 는 없는 경로 한 칸이다', async () => {
  reset();
  assert.equal((await send('POST', '/fleet/', { token: SHARED, body: { agent: 'edge-v', baremetal: [] } })).status, 200);
  assert.equal((await send('POST', '/fleet//', { token: SHARED, body: { agent: 'edge-v', baremetal: [] } })).status, 404);
  assert.match(await rawReq('POST', '/api/central/fleet/.', { token: SHARED, name: 'edge-v', body: '{}' }), / 404 /);
  const row = rejectStats().rows.find((r) => r.agent === 'edge-v');
  assert.deepEqual(row.byEndpoint, { [C.UNKNOWN_ROUTE_KEY]: 2 });
  assert.deepEqual(Object.keys(row.byKind), ['unknown-route'], '선언 경로의 거부(수신 꺼짐)로 적지 않는다');
  assert.deepEqual(getIngestStats().rows.find((r) => r.agent === 'edge-v').byEndpoint.map((e) => e.endpoint), ['/fleet']);
});

test('D7 마운트 변형 — 대문자 마운트 · 절대형 요청줄의 깨진 본문도 같은 칸에 남고, 사유는 오류 종류를 따른다', async () => {
  reset();
  assert.match(await rawReq('POST', '/API/CENTRAL/inventory'), / 400 /);
  assert.match(await rawReq('POST', 'http://x/api/central/Inventory/?a=1'), / 400 /);
  assert.match(await rawReq('POST', '/api/central/fleet', { type: 'application/json; charset=klingon', body: '{}' }), / 415 /);
  assert.match(await rawReq('POST', '/api/centralx/inventory'), / 400 /); // 다른 경로 — 적지 않는다
  const row = rejectStats().rows.find((r) => r.agent === PULL_UNAUTH_KEY);
  assert.deepEqual(row.byEndpoint, { '/inventory': 2, '/fleet': 1 });
  assert.equal(rejectStats().rows.length, 1);
  assert.equal(row.lastByEndpoint['/inventory'].reason, '본문 JSON 을 읽지 못했습니다');
  assert.equal(row.lastByEndpoint['/fleet'].status, 415);
  assert.equal(row.lastByEndpoint['/fleet'].reason, '본문의 문자 집합 · 압축 형식을 중앙이 받지 않습니다', '415 를 ‘JSON 을 읽지 못했습니다’ 로 적지 않는다');
  // 순수 판정
  assert.equal(C.centralRelPath('/API/Central/inventory?x=1'), '/inventory');
  assert.equal(C.centralRelPath('http://host:3000/api/central/fleet'), '/fleet');
  assert.equal(C.centralRelPath('http://host'), null);
  assert.equal(C.centralRelPath('/api/centralx/fleet'), null);
  assert.equal(C.centralRelPath('/api/tools/data-flow'), null);
  assert.equal(C.centralRelPath('fleet'), null);
  assert.equal(C.centralRelPath(undefined), null);
});

test('봉인 모양 입력 거절(400) — 라우터 앞에서 막힌 엣지 push 도 거부 기록에 남는다(이름 · 경로 칸은 같은 규칙)', async () => {
  reset();
  const sealed = 'enc$1$aes-256-gcm$15$x';
  // 개별 토큰 엣지 · 공유 토큰 엣지(본문 agent) · 토큰 없음
  const a = await send('POST', '/register-collector', { token: T1, body: { name: 'gm1', url: 'https://10.0.0.1:3000', collectorToken: sealed } });
  assert.equal(a.status, 400); assert.equal(a.body?.code, 'SEALED_INPUT');
  assert.equal((await send('POST', '/Register-Collector/', { token: SHARED, body: { agent: 'edge-s', collectorToken: sealed } })).status, 400);
  assert.equal((await send('POST', '/register-collector', { body: { agent: 'victim', collectorToken: sealed } })).status, 400);
  const rows = Object.fromEntries(rejectStats().rows.map((r) => [r.agent, r]));
  assert.deepEqual(Object.keys(rows).sort(), [PULL_UNAUTH_KEY, 'edge-s', 'gm1'].sort(), '주장한 이름은 토큰이 맞을 때만 · 인증 실패는 한 칸');
  for (const k of Object.keys(rows)) assert.deepEqual(rows[k].byEndpoint, { '/register-collector': 1 }, k);
  assert.equal(rows.gm1.verified, true);
  assert.equal(rows['edge-s'].verified, false);
  assert.equal(rows.gm1.lastByEndpoint['/register-collector'].status, 400);
  // 종류는 '잘못된 요청'(서버 과부하 · 수신 꺼짐이 아니다 — 화면의 안내가 종류를 따른다) · 사유는 고정 문구(칸 이름 · 값 없음)
  const lastRej = rejectStats().recent.filter((r) => r.agent === 'gm1').pop();
  assert.equal(lastRej.kind, 'bad-request');
  assert.equal(lastRej.reason, '비밀 칸에 봉인된 값 모양의 글자가 있어 받지 않았습니다');
  assert.ok(!JSON.stringify(rejectStats()).includes('enc$1$'), '칸의 값은 기록하지 않는다');
  assert.ok(!JSON.stringify(rejectStats()).includes('collectorToken'), '칸 이름도 기록하지 않는다');
  const l = flow().links.find((x) => x.edge === 'gm1');
  assert.deepEqual([l.route, l.state, l.unverified], ['central:POST /register-collector', 'fail', false]);
  // /api/central 밖의 거절은 이 기록과 무관하다
  reset();
  C.recordCentralInputReject({ method: 'POST', originalUrl: '/api/admin/vcenters', body: { agent: 'x' }, query: {}, get: () => undefined }, { status: 400 });
  assert.deepEqual(rejectStats().rows, []);
});

test('라우터 훅을 지나간 요청은 한 번만 적힌다 — 뒤에서 4xx 오류가 던져져 전역 오류 처리기로 가도', async () => {
  reset();
  assert.equal((await send('POST', '/zz-throws-after-router', { token: SHARED, body: { agent: 'edge-x' } })).status, 400);
  const row = rejectStats().rows.find((r) => r.agent === 'edge-x');
  assert.equal(row?.total, 1, '훅(응답 끝)과 전역 오류 처리기가 같은 요청을 둘 다 적으면 거부 수가 2배다');
  assert.equal(rejectStats().rows.length, 1);
});

test('T2 인증 실패 칸은 실제 경로에서 고정(pinned)으로 적힌다 — 이름 폭주가 밀어내지 못한다(훅 · 라우터 밖 둘 다)', async () => {
  const flood = async () => { for (let i = 0; i < 520; i++) await rawReq('POST', '/api/central/fleet', { token: SHARED, name: `ghost-${i}` }); };
  // ① 라우터 훅: 토큰 없는 온전한 본문 → 인증 미들웨어 403 → 훅이 적는다
  reset();
  assert.equal((await send('POST', '/fleet', { body: { agent: 'x' } })).status, 403);
  await flood();
  let rows = rejectStats().rows;
  assert.ok(rows.length <= 500, `행 수 상한 ${rows.length}`);
  assert.ok(rows.some((r) => r.agent === PULL_UNAUTH_KEY), '훅이 적은 인증 실패 칸이 밀려났다(pinned 가 실리지 않았다)');
  // ② 라우터 밖: 토큰 없는 깨진 본문 → 본문 파서 400 → 전역 오류 처리기가 적는다
  reset();
  assert.match(await rawReq('POST', '/api/central/fleet'), / 400 /);
  await flood();
  rows = rejectStats().rows;
  assert.ok(rows.some((r) => r.agent === PULL_UNAUTH_KEY), '라우터 밖 기록이 적은 인증 실패 칸이 밀려났다(pinned 가 실리지 않았다)');
});

test('기록 칸 함수 — 순수 판정(경로는 선언 집합에서만 · 이름은 인증 결과에서만)', () => {
  assert.equal(C.centralRecordPath('POST', '/fleet', '/zzz'), '/fleet', '매칭된 라우트의 선언 경로가 먼저');
  assert.equal(C.centralRecordPath('POST', null, '/FLEET/'), '/fleet');
  // 라우터가 받지 않는 변형(실측 404)은 선언 경로로 접지 않는다 — 접으면 없는 경로의 404 가 선언 경로의 거부(‘수신 꺼짐’)로 적힌다
  assert.equal(C.centralRecordPath('POST', null, '/FLEET//'), '');
  assert.equal(C.centralRecordPath('POST', null, '/fleet/.'), '');
  assert.equal(C.centralRecordPath('GET', null, '/fleet'), '', 'POST 전용 경로는 GET 선언에 없다');
  assert.equal(C.centralRecordPath('DELETE', null, '/fleet'), '');
  assert.equal(C.centralRecordPath('POST', null, `/${'a'.repeat(5000)}`), '');
  assert.equal(C.centralRecordPath('POST', null, { toString: () => '/fleet' }), '', '글자가 아닌 경로는 버린다');
  assert.deepEqual(C.centralRecordAgent(null, 'x'), { agent: PULL_UNAUTH_KEY, verified: false, unauth: true });
  assert.deepEqual(C.centralRecordAgent({ ok: false }, 'x'), { agent: PULL_UNAUTH_KEY, verified: false, unauth: true });
  assert.deepEqual(C.centralRecordAgent({ ok: true, mode: 'agent', agent: 'gm1' }, 'x', () => true), { agent: 'gm1', verified: true, unauth: false });
  assert.deepEqual(C.centralRecordAgent({ ok: true, mode: 'agent', agent: 'gm1' }, 'x'), { agent: 'gm1', verified: false, unauth: false }, '손으로 만든 인증 객체는 토큰 지문이 없다 — 이름에 토큰이 있어도 미검증(반증 4차)');
  assert.deepEqual(C.centralRecordAgent({ ok: true, mode: 'shared', agent: null }, ' x '), { agent: 'x', verified: false, unauth: false });
  assert.deepEqual(C.centralRecordAgent({ ok: true, mode: 'shared', agent: null }, ['x']), { agent: '(unknown)', verified: false, unauth: false });
  assert.equal(C.centralRelPath('/api/central/inventory?agent=a%2Fb'), '/inventory');
  assert.equal(C.centralRelPath('/api/central'), '/');
  assert.equal(C.centralRecordPath('POST', '*', '/zzz'), '', '선언에 없는 매칭 경로 글자는 버린다');
});

test('봉인 모양 입력 거절 — 거부 기록이 던져도 400 SEALED_INPUT 은 그대로 나간다(기록은 판정을 바꾸지 못한다)', async () => {
  // 반증 2차(살아남은 변이 N15): onReject 를 감싼 try 가 빠지면 기록기의 예외가 next(err) 로 가 500 이 되거나, 요청이 그대로 통과한다.
  const express = (await import('express')).default;
  const G = await import('../src/security/sealedInput.js');
  const app = express();
  let called = 0; let reached = 0;
  app.use(express.json({ limit: '32kb', verify: G.sealScanVerify }));
  app.use(G.sealedInputGuard({ onReject: () => { called++; throw new Error('기록 실패'); } }));
  app.post('/api/central/register-collector', (_req, res) => { reached++; res.json({ ok: true }); });
  app.use((err, _req, res, _next) => res.status(500).json({ ok: false, leaked: String(err?.message || '') }));
  const s2 = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  try {
    const r = await fetch(`http://127.0.0.1:${s2.address().port}/api/central/register-collector`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'gm1', collectorToken: 'enc$1$aes-256-gcm$15$x' }) });
    const body = await r.json();
    assert.equal(r.status, 400); assert.equal(body.code, 'SEALED_INPUT');
    assert.equal(called, 1, '전제: 기록 훅이 불렸다'); assert.equal(reached, 0, '핸들러에 닿지 않는다');
    assert.ok(!JSON.stringify(body).includes('기록 실패'));
  } finally { s2.close(); }
});

// ── 반증 2차(2026-12-24)에서 재현한 것 ────────────────────────────────────────────────────────────────────
test('E2 큰 본문 게이트의 거부 — 메서드는 요청의 것이다(PUT · DELETE 는 적지 않고 GET 은 선언 GET 경로일 때만)', () => {
  reset();
  const req = (method, url, headers = { 'x-central-token': SHARED }) => ({ method, originalUrl: url, query: {}, get: (k) => headers[String(k).toLowerCase()] });
  const info = { who: 'edge-b', status: 503, len: 10, reason: '동시 처리 한도' };
  for (const m of ['PUT', 'DELETE', 'PATCH', 'OPTIONS']) C.recordCentralGateReject(req(m, '/api/central/inventory'), info);
  C.recordCentralGateReject(req('GET', '/api/central/inventory'), info);       // GET 선언에 없는 경로 — 적지 않는다
  assert.deepEqual(rejectStats().rows, [], '다른 메서드의 503 이 ‘POST /inventory 거부’ 로 적히면 안 된다');
  assert.deepEqual(pullStats().rows, []);
  C.recordCentralGateReject(req('GET', '/api/central/storage-config'), info);  // 선언 GET 경로 — 요청 기록의 실패로
  C.recordCentralGateReject(req('head', '/api/central/storage-config'), info); // HEAD 는 GET 으로(아래 E3)
  C.recordCentralGateReject(req('post', '/api/central/inventory'), info);
  C.recordCentralGateReject(req(undefined, '/api/central/inventory'), info);   // 메서드를 모르면 적지 않는다
  assert.deepEqual(rejectStats().rows.map((r) => [r.agent, r.byEndpoint]), [['edge-b', { '/inventory': 1 }]]);
  const pr = pullStats().rows;
  assert.deepEqual(pr.map((r) => [r.agent, r.byEndpoint.map((e) => [e.endpoint, e.count, e.failCount, e.lastStatus])]), [['edge-b', [['/storage-config', 2, 2, 503]]]]);
});

test('E3 HEAD 는 GET 으로 적는다 — 라우터가 GET 핸들러를 실행한다(성공 · 인증 실패 · 깨진 본문 모두)', async () => {
  reset();
  const head = (p, token) => fetch(`${base}${p}`, { method: 'HEAD', headers: token ? { 'X-Central-Token': token } : {} }).then(async (r) => { await new Promise((ok) => setImmediate(ok)); return r.status; });
  const getStatus = (await send('GET', '/storage-config', { token: T1 })).status;
  const bytesOf = (ep) => pullStats().rows.find((r) => r.agent === 'gm1')?.byEndpoint.find((e) => e.endpoint === ep)?.lastBytes;
  const getBytes = bytesOf('/storage-config');
  assert.ok(getBytes > 0, `전제: GET 응답에는 본문 크기가 있다(${getBytes})`);
  assert.equal(await head('/storage-config', T1), getStatus, '전제: HEAD 는 GET 과 같은 핸들러 · 같은 상태 코드');
  assert.equal(bytesOf('/storage-config'), getBytes, '반증 3차 F5: HEAD 는 보낸 본문이 없다 — 크기 칸을 건드리지 않는다(0 으로도 덮지 않는다)');
  assert.equal(await head('/storage-config'), 403);
  assert.match(await rawReq('HEAD', '/api/central/storage-config', { token: T1 }), / 400 /); // 깨진 본문 — 전역 오류 처리기(라우터 밖)
  const rows = Object.fromEntries(pullStats().rows.map((r) => [r.agent, r.byEndpoint.map((e) => [e.endpoint, e.count, e.failCount])]));
  assert.deepEqual(rows.gm1, [['/storage-config', 3, getStatus < 400 ? 1 : 3]], 'GET 1 + HEAD 1 + 깨진 본문 HEAD 1(실패)');
  assert.deepEqual(rows[PULL_UNAUTH_KEY], [['/storage-config', 1, 1]], '토큰 없는 HEAD 도 인증 실패 한 칸에');
  assert.deepEqual(rejectStats().rows, [], 'HEAD 는 거부 기록(POST 저장소)에 적지 않는다');
  assert.equal(C.centralRecordMethod('head'), 'GET'); assert.equal(C.centralRecordMethod('GET'), 'GET'); assert.equal(C.centralRecordMethod('post'), 'POST');
  assert.equal(C.centralRecordMethod('PUT'), 'PUT'); assert.equal(C.centralRecordMethod(undefined), ''); assert.equal(C.centralRecordMethod(['GET']), '');
  // 반증 3차 F5: HEAD 만 온 경로 — 크기는 0(보낸 본문이 없다). 예전에는 응답의 Content-Length(같은 GET 이라면 보냈을 크기)를 그대로 적었다.
  reset();
  await head('/pdu-config', T1);
  const only = pullStats().rows.find((r) => r.agent === 'gm1').byEndpoint;
  assert.deepEqual(only.map((e) => [e.endpoint, e.count, e.lastBytes]), [['/pdu-config', 1, 0]]);
  await send('GET', '/pdu-config', { token: T1 });
  assert.ok(bytesOf('/pdu-config') > 0, '전제: 같은 경로의 GET 은 크기를 적는다(HEAD 의 Content-Length 도 이 값이었다)');
});

test('E3 주소의 ‘#’ 뒤는 경로가 아니다 — 라우터 밖 기록도 라우터의 매칭과 같은 칸에 적는다', async () => {
  reset();
  // 라우터 안: express 는 '#' 앞까지를 경로로 본다(전제 — 선언 경로로 매칭돼 인증 미들웨어가 403 을 낸다)
  assert.match(await rawReq('POST', '/api/central/fleet#frag', { body: '{}' }), / 403 /);
  // 라우터 밖: 깨진 본문 — 같은 경로 칸이어야 한다
  assert.match(await rawReq('POST', '/api/central/fleet#frag'), / 400 /);
  assert.match(await rawReq('POST', '/api/central/fleet#a?b=1', { token: T1 }), / 400 /);
  assert.match(await rawReq('GET', '/api/central/storage-config#frag', { token: T1 }), / 400 /);
  const rej = Object.fromEntries(rejectStats().rows.map((r) => [r.agent, r.byEndpoint]));
  assert.deepEqual(rej[PULL_UNAUTH_KEY], { '/fleet': 2 }, '‘(없는 경로)’ 칸으로 가면 안 된다');
  assert.deepEqual(rej.gm1, { '/fleet': 1 });
  assert.deepEqual(pullStats().rows.map((r) => [r.agent, r.byEndpoint.map((e) => e.endpoint)]), [['gm1', ['/storage-config']]]);
  assert.equal(C.centralRelPath('/api/central/inventory#x'), '/inventory');
  assert.equal(C.centralRelPath('/api/central/inventory#x?y=1'), '/inventory');
  assert.equal(C.centralRelPath('/api/central/inventory?y=1#x'), '/inventory');
  assert.equal(C.centralRelPath('/api/central#x'), '/');
  assert.equal(C.centralRelPath('/api/centralx#/api/central/fleet'), null);
  assert.equal(C.centralRelPath('http://h/api/central/fleet#x'), '/fleet');
});

/** 반증 5차 R1 — express 가 이 라우터로 보내지 않는 절대형 요청줄(authority 에 host 가 될 수 없는 글자). 예전 판본은 전부 `/fleet` 로 읽었다(재현). */
const R1_LINES = ['http://x;y/api/central/fleet', 'http://x%41/api/central/fleet', 'http://x%2Fy/api/central/fleet', "http://x'y/api/central/fleet",
  'http://x:abc/api/central/fleet', 'http://x:y/api/central/fleet', `http://${'u'.repeat(600)}@x;y/api/central/fleet`];

test('반증 3차 F4 — 쿼리 속 경로 글자 · 역슬래시 · 겹친 슬래시: 경로 자르기가 express 의 마운트 · 매칭과 같다', async () => {
  reset();
  // 이 시험 앱(전역 파서 + `/api/central` 마운트 — 경로를 붙여 건 다른 미들웨어 없음)의 실제 응답이 전제다.
  //   역슬래시가 마운트 경계에 있으면 '#' 가 있어도 어느 경로도 아니고(404), 안쪽 경로 끝에 있으면 그 경로다(`/pdu-data\#` → `/pdu-data/` — 인증 403).
  //   ⚠ 실제 서버(index.js)는 큰 본문 경로에 한해 다르다 — `app.use('/api/central/fleet', BIG_JSON)` 을 지나면 express 가 주소를 되돌리며 역슬래시를 '/' 로 바꿔
  //     `\fleet#x` 가 /fleet 핸들러로 간다(목 서버에서 재현 · 아래 '경로를 붙여 건 미들웨어' 가 그 원인을 고정한다). centralRelPath 는 맨 마운트를 따른다(문서의 한계).
  assert.match(await rawReq('POST', '/api/central\\fleet#x', { body: '{}' }), / 404 /);
  assert.match(await rawReq('POST', '/api/central/pdu-data\\#', { body: '{}' }), / 403 /);
  assert.match(await rawReq('POST', '/api/central\\fleet', { body: '{}' }), / 404 /);
  assert.match(await rawReq('POST', '/api/central//pdu-data', { body: '{}' }), / 403 /, '마운트 뒤의 겹친 슬래시 하나는 그 경로다');
  assert.match(await rawReq('POST', '/api/central///pdu-data', { body: '{}' }), / 404 /);
  // 라우터 밖(깨진 본문): 같은 칸이어야 한다 — 예전에는 `/pdu-data\#` · `//pdu-data` 가 '(없는 경로)' 로, 쿼리 속 글자(`http://x?/api/central/pdu-data`)가 `/pdu-data` 로 적혔다
  assert.match(await rawReq('POST', '/api/central/pdu-data\\#', { token: T1 }), / 400 /);
  assert.match(await rawReq('POST', '/api/central//pdu-data', { token: T1 }), / 400 /);
  assert.match(await rawReq('POST', 'http://x?/api/central/pdu-data', { token: T1 }), / 400 /);   // express 에게 경로는 '/' — 이 라우터의 요청이 아니다
  assert.match(await rawReq('POST', 'http://x#/api/central/pdu-data', { token: T1 }), / 400 /);
  assert.match(await rawReq('POST', '/api/central\\fleet', { token: T1 }), / 400 /);              // '#' 없는 역슬래시 — 마운트에 안 맞는다
  assert.match(await rawReq('POST', '/api/central///pdu-data', { token: T1 }), / 400 /);          // 세 겹 — 없는 경로 한 칸
  assert.deepEqual(Object.fromEntries(rejectStats().rows.filter((r) => r.agent === 'gm1').map((r) => [r.agent, r.byEndpoint])), { gm1: { '/pdu-data': 2, [C.UNKNOWN_ROUTE_KEY]: 1 } });
  assert.equal(C.centralRelPath('http://x?/api/central/pdu-data'), null);
  assert.equal(C.centralRelPath('/api/central\\fleet'), null);
  assert.notEqual(C.centralRecordPath('POST', null, C.centralRelPath('/api/central\\fleet#x')), '/fleet', '맨 마운트가 /fleet 으로 보내지 않는 요청을 /fleet 에 적지 않는다');
  assert.equal(C.centralRecordPath('POST', null, C.centralRelPath('/api/central/pdu-data\\#')), '/pdu-data');
  assert.equal(C.centralRecordPath('POST', null, C.centralRelPath('/api/central//fleet')), '/fleet');

  // 차등 대조 — 진짜 express 에 같은 요청줄을 보내 안쪽 라우터가 본 경로(req.path)와 비교한다(손으로 적은 기대값이 아니다)
  const express = (await import('express')).default;
  const mk = (preMount) => {
    const app2 = express(); const inner = express.Router();
    if (preMount) app2.use(preMount, (_req, _res, next) => next());
    inner.use((req, res) => res.json({ rel: req.path }));
    app2.use('/api/central', inner);
    app2.use((_req, res) => res.json({ rel: null }));
    return new Promise((r) => { const x = app2.listen(0, '127.0.0.1', () => r(x)); });
  };
  const ask = (srv, target) => new Promise((ok) => {
    const sock = net.connect(srv.address().port, '127.0.0.1', () => sock.write(Buffer.from(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`, 'latin1')));
    let buf = '';
    sock.on('data', (d) => { buf += d; });
    sock.on('end', () => { const m = /\r\n\r\n([\s\S]*)$/.exec(buf); let j = null; try { j = JSON.parse(m[1]); } catch { /* 파서가 막았다 */ } ok(/^HTTP\/1\.1 200/.test(buf) && j ? j : 'parser-reject'); });
    sock.on('error', () => ok('parser-reject'));
  });
  const cases = ['/api/central/fleet', '/api/central', '/api/central/', '/API/Central/Fleet/', '/api/central\\fleet', '/api/central\\fleet#x', '/api/central\\fleet?a=1', '/api/central\\fleet?a=1#x',
    '/api/central/pdu-data\\#', '/api/central/pdu-data\\', '/api/central/a\\b', '/api/central/a\\b#', '/api\\central/fleet#x', '/api\\central\\fleet#x', '//api/central/x', '//api/central/x#y',
    '/api/central#', '/api/central\\#', '/api/central?x=\\#y', '/api/centralx\\fleet#x', '/api/centralx#/api/central/fleet', '/api/central.x', '/api/central/fleet#a?b=1',
    '/api/central//fleet', '/api/central//', '/api/central///fleet', '/api/central//fleet?x=1', '/api/central//fleet#x', '/api/central/\\fleet#x', '/api/central\\/fleet#x', '/api/central\\\\fleet#x',
    '/api/central//?a', '/api/central/#', '/api/central//#', '/API/CENTRAL//Fleet//', '/api/central\\fleet\u00a0', '/api/central/fleet\u00a0x',
    'http://x?/api/central/pdu-data', 'http://x#/api/central/pdu-data', 'http://x/api/central/fleet?q=/api/central/zz', 'http://u@h:1/api/central/fleet#x', 'http://h', 'http://h/',
    'https://h/API/Central/Fleet/', 'http://h/api/central\\fleet', 'http://h/api/central/pdu-data\\#', 'http://h/api/central//fleet', 'http://h/api/central//', 'http://h/api/central', 'http://h/api/central/',
    // 반증 4차 H6 — 절대형 요청줄의 authority 가 길어도(512자 상한을 authority 가 먹지 않는다) 경로는 같다
    `http://${'u'.repeat(520)}@x/api/central/fleet`, `http://${'u'.repeat(500)}@x/api/central/ping-result`, `http://${'h'.repeat(600)}/api/central//fleet?x=1`, `http://${'h'.repeat(600)}/API/Central/Fleet/#x`,
    `http://${'h'.repeat(600)}`, `http://${'h'.repeat(600)}?/api/central/fleet`, `http://${'h'.repeat(600)}#/api/central/fleet`, `http://${'h'.repeat(600)}/x?/api/central/fleet`, `http://${'u'.repeat(3000)}@x/api/central/fleet`,
    // 반증 5차 R1 — authority 의 글자. express(Node url.parse)가 host 를 끊는 글자(; % ' · 글자 포트 · 남는 ':')면 나머지가 경로가 되어 이 라우터로 가지 않는다
    ...R1_LINES, 'http://x#y/api/central/fleet', 'http://x;/api/central/fleet', 'http://x:1:2/api/central/fleet', 'http://%zz@x/api/central/fleet', 'http://x/;/api/central/fleet',
    'http://x:8080/api/central/fleet', 'http://x,y/api/central/fleet', 'http://x:/api/central/fleet', 'http://a:b@x/api/central/fleet', 'http://a@b@c/api/central/fleet', 'http://[::1]/api/central/fleet',
    'http://[::1]:80/api/central/fleet', 'http:///api/central/fleet', 'HTTP://X/API/CENTRAL/fleet', 'ftp://x/api/central/fleet', 'http://x/api/central/fleet;v=1', 'http://x_y+z-.w/api/central/fleet',
    // 반증 6차(살아남은 변이 — '://' 를 뒤에서부터 찾아도 통과했다): 쿼리 · '#' 뒤에 **둘째 '://'** 가 있는 요청줄. authority 는 첫 '://' 뒤다
    'http://x/api/central/fleet?u=a://b/c', 'http://x/api/central/fleet?a=http://y/z', 'http://x/api/central/fleet#http://y/api', 'http://x/api/central/pdu-data?next=https://h/api/central/fleet',
    'http://x/api/central?u=a://b/api/central/fleet', 'http://x/a://b/api/central/fleet', 'a://b://c/api/central/fleet',
    // 절대형의 경로 쪽 변형 — 역슬래시 · 겹친 '/' · 마운트만(6차 화면 밖 대조에서 본 꼴을 시험에 고정)
    'http://x/api\\central\\fleet', 'http://x/api/central\\fleet', 'http://x/api/central', 'http://x/api/central/', 'http://x/api/central//fleet', 'http://x//api/central/fleet', 'http://x/./api/central/fleet',
    'http://x/\\api/central/fleet', 'http://x/api//central/fleet', 'http://x/api/centralx/fleet', 'http://x/api/central;p/fleet', 'ws://x/api/central/fleet', 'http://x/api/central/pdu-data\\#'];
  let compared = 0;
  const srv2 = await mk(null);
  try {
    for (const u of cases) {
      const got = await ask(srv2, u);
      if (got === 'parser-reject') continue;           // Node 의 HTTP 파서가 막은 요청줄은 express 에 오지 않는다
      compared += 1;
      assert.equal(C.centralRelPath(u), got.rel, `${JSON.stringify(u)} — express 는 ${JSON.stringify(got.rel)}`);
    }
  } finally { srv2.close(); }
  assert.ok(compared >= 80, `전제: 대부분의 요청줄이 express 까지 간다(${compared}/${cases.length})`);
  assert.equal(C.centralRelPath('http://x/api/central/fleet?u=a://b/c'), '/fleet', "쿼리 속 '://' 는 authority 가 아니다");
  // 길이 상한(512)은 **경로**에 건다 — 돌려주는 글자는 그 안이고(인증 전 입력), authority 는 상한 밖이다(위 대조의 긴 authority 요청줄들)
  assert.ok(C.centralRelPath(`/api/central/${'a'.repeat(5000)}`).length <= 512);
  assert.ok(C.centralRelPath(`http://${'h'.repeat(900)}/api/central/${'a'.repeat(5000)}`).length <= 512);
  assert.equal(C.centralRelPath(`http://${'u'.repeat(520)}@x/api/central/fleet`), '/fleet');
  assert.equal(C.centralRelPath(`x${'y'.repeat(600)}/api/central/fleet`), null, "'://' 가 없는 요청줄은 이 라우터의 것이 아니다");
  assert.equal(C.centralRelPath(`http${'?'.repeat(1)}://x/api/central/fleet`), null, "'://' 가 '?' 뒤에 있으면 scheme 이 아니다");

  // 한계의 원인을 고정한다 — 경로를 붙여 건 미들웨어를 지나면 express 가 주소를 되돌리며 그 앞부분의 역슬래시를 '/' 로 바꾼다(실제 서버의 큰 본문 경로가 이 꼴).
  //   이 전제가 깨지면(express 가 바뀌면) 문서의 한계 · centralRelPath 의 주석을 다시 볼 것.
  const srv3 = await mk('/api/central/fleet');
  try {
    assert.deepEqual(await ask(srv3, '/api/central\\fleet#x'), { rel: '/fleet' });
    assert.deepEqual(await ask(srv3, '/api/central\\pdu-data#x'), { rel: '//pdu-data' }, '그 미들웨어가 걸리지 않은 경로는 그대로다');
    assert.equal(C.centralRelPath('/api/central\\fleet#x'), '//fleet', '여기서는 맨 마운트를 따른다(알고 남긴 차이)');
  } finally { srv3.close(); }
  // index.js 가 실제로 그런 미들웨어를 걸고 있다 — 큰 본문 경로들
  const idx = stripComments(fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'));
  assert.ok((idx.match(/app\.use\('\/api\/central\/[a-z-]+', BIG_JSON\);/g) || []).length >= 10);
});

test('반증 5차 R1 — express 가 이 라우터로 보내지 않는 절대형 요청줄의 깨진 본문은 선언 경로의 거부로 적히지 않는다', async () => {
  reset();
  // 전제: 이 시험 앱도 그 요청줄을 중앙 라우터로 보내지 않는다(정상 본문 — SPA 폴백이 없는 POST 라 404)
  for (const u of R1_LINES) assert.match(await rawReq('POST', u, { token: T1, body: '{}' }), / 404 /, u);
  assert.deepEqual(rejectStats().rows, [], '라우터가 받지 않은 요청은 어느 칸에도 없다');
  // 깨진 본문: 전역 파서가 400 으로 끊는다 — 예전에는 살아 있는 개별 토큰이면 그 엣지의 `/fleet` 거부(확인됨)로 남았다
  for (const u of R1_LINES) assert.match(await rawReq('POST', u, { token: T1 }), / 400 /, u);
  for (const u of R1_LINES) assert.match(await rawReq('POST', u.replace('/fleet', '/pdu-data'), { token: T1 }), / 400 /, u);
  assert.deepEqual(rejectStats().rows, [], '그 요청줄의 깨진 본문도 적지 않는다(라우터가 받는 것만 선언 경로로)');
  for (const u of R1_LINES) assert.equal(C.centralRelPath(u), null, u);
  // express 의 파서가 **던지는** 요청줄(깨진 % · 닫히지 않은 '[' · 못 푸는 punycode)은 express 가 어디에도 보내지 않는다(404) — 여기서도 던지지 않고 null 이다
  //   (던지면 오류 처리기 안의 기록이 그 요청의 응답을 500 으로 바꾼다).
  for (const u of ['http://%zz@x/api/central/fleet', 'http://[::1/api/central/fleet', 'http://x]/api/central/fleet', 'http://xn--/api/central/fleet']) {
    assert.doesNotThrow(() => C.centralRelPath(u), u);
    assert.equal(C.centralRelPath(u), null, u);
    assert.match(await rawReq('POST', u, { token: T1 }), / (400|404) /, u);
  }
  assert.deepEqual(rejectStats().rows, [], '던지는 요청줄도 어느 칸에도 없다');
  // 반대쪽: express 가 받는 절대형(포트 · userinfo · 쉼표 · IPv6)은 예전처럼 그 경로에 남는다
  for (const u of ['http://x:8080/api/central/pdu-data', 'http://a:b@x/api/central/pdu-data', 'http://x,y/api/central/pdu-data', 'http://[::1]:80/api/central/pdu-data']) {
    assert.match(await rawReq('POST', u, { token: T1 }), / 400 /, u);
  }
  assert.deepEqual(Object.fromEntries(rejectStats().rows.filter((r) => r.agent === 'gm1').map((r) => [r.agent, r.byEndpoint])), { gm1: { '/pdu-data': 4 } });
  // 경로를 읽는 함수는 express 의 것이다 — 손으로 옮긴 규칙이 아니라(소스 대조)
  const src = stripComments(fs.readFileSync(new URL('../src/routes/central.js', import.meta.url), 'utf8'));
  assert.match(src, /createRequire\(createRequire\(import\.meta\.url\)\.resolve\('express'\)\)\('parseurl'\)/, 'express 자리에서 찾은 parseurl');
  assert.match(src, /expressParseUrl\(\{ url: full \}\)\?\.pathname/);
});

test('반증 3차 — 검증 표지는 기록하는 지금 토큰이 있는 이름에만 선다(회수 뒤에 끝난 요청이 표지를 되살리지 않는다)', async () => {
  // 순수: 판정을 주입 — 엄격히 true 일 때만 검증됨. 이름 칸은 그대로다(요청은 그 이름의 것이었다).
  const auth = { ok: true, mode: 'agent', agent: 'gmX' };
  assert.deepEqual(C.centralRecordAgent(auth, 'x', () => true), { agent: 'gmX', verified: true, unauth: false });
  for (const v of [false, undefined, null, 1, 'true', {}]) assert.deepEqual(C.centralRecordAgent(auth, 'x', () => v), { agent: 'gmX', verified: false, unauth: false }, String(v));
  assert.deepEqual(C.centralRecordAgent({ ok: true, mode: 'shared', agent: null }, 'gmX', () => true), { agent: 'gmX', verified: false, unauth: false }, '공유 토큰은 토큰이 있는 이름을 주장해도 미검증');
  // 기본값 = **그 요청을 인증한 토큰**이 지금도 살아 있는가(반증 4차 — 이름이 아니라 토큰 자체). 인증 객체는 resolveCentralAuth 가 만든 것만 지문을 갖는다.
  const reqOf = (token) => ({ get: (h) => (String(h).toLowerCase() === 'x-central-token' ? token : undefined) });
  const TL = issueAgentToken('live1').token;
  const hit = resolveAgentToken(TL);
  assert.equal(hit.agent, 'live1'); assert.match(hit.mark, /^[0-9a-f]{64}$/); assert.notEqual(hit.mark, TL, '지문은 평문이 아니다');
  assert.equal(resolveAgentByToken(TL), 'live1', '이름만 돌려주는 옛 함수는 그대로다');
  assert.equal(resolveAgentToken('nope'), null); assert.equal(resolveAgentToken(''), null);
  assert.equal(agentTokenLive(hit.mark, 'live1'), true);
  assert.equal(agentTokenLive(hit.mark, ' LIVE1 '), true, '이름 대조는 회수와 같은 접기(공백 · 대소문자)');
  for (const v of ['', null, undefined, 1, {}, 'live1', TL, hit.mark.toUpperCase(), `${hit.mark} `]) assert.equal(agentTokenLive(v, 'live1'), false, String(v));
  // 반증 5차 R4: 지문만으로는 살아 있지 않다 — **그 이름의** 그 토큰이어야 한다(이름이 없거나 다른 이름이면 false)
  for (const who of [undefined, null, '', 'gm1', 'live', 'live11', 1, {}]) assert.equal(agentTokenLive(hit.mark, who), false, String(who));
  const a1 = C.resolveCentralAuth(reqOf(TL));
  assert.deepEqual(a1, { ok: true, mode: 'agent', agent: 'live1' });
  assert.deepEqual(Object.keys(a1), ['ok', 'mode', 'agent'], '지문은 인증 객체의 칸으로 싣지 않는다');
  assert.equal(JSON.stringify(a1).includes(hit.mark), false);
  assert.equal(C.centralRecordAgent(a1, '').verified, true);
  assert.equal(C.centralRecordAgent({ ...a1 }, '').verified, false, '복사본은 지문이 없다 — 미검증 쪽으로 틀린다');
  assert.equal(C.centralRecordAgent({ ok: true, mode: 'agent', agent: 'live1' }, '').verified, false);
  // H4 회전: 같은 이름으로 다시 발급하면 옛 토큰의 인증은 더 이상 검증 근거가 아니다(이름에는 새 토큰이 있다)
  const TL2 = issueAgentToken('live1').token;
  assert.equal(agentTokenLive(hit.mark, 'live1'), false);
  assert.equal(C.centralRecordAgent(a1, '').verified, false, '옛 토큰으로 인증한 요청 — 그 이름에 새 토큰이 있어도 미검증');
  const a2 = C.resolveCentralAuth(reqOf(TL2));
  assert.equal(C.centralRecordAgent(a2, '').verified, true);
  assert.equal(C.resolveCentralAuth(reqOf(TL)).ok, false, '옛 토큰은 인증도 안 된다');
  // 회수하면 내려가고, 파일을 다시 읽어도(캐시 무효) 살아 있는 토큰은 살아 있다
  _resetAgentTokenCache();
  assert.equal(C.centralRecordAgent(a2, '').verified, true, '캐시를 다시 읽어도 지문(해시)으로 찾는다 — 객체 참조가 아니다');
  assert.equal(revokeAgentToken('LIVE1').ok, true);
  assert.equal(C.centralRecordAgent(a2, '').verified, false);
  assert.equal(agentTokenLive(resolveAgentToken(T1)?.mark, 'gm1'), true, '다른 엣지의 토큰은 그대로다');
  // 손으로 고친 등록부에 해시 없는 항목이 있어도, 지문 없는 인증 객체가 ‘살아 있음’ 이 되지 않는다 — 그런 항목은 읽을 때 걸러진다(parseTokens).
  //   `agentTokenLive` 의 형식 검사는 그 위의 이중 방어다(그래서 그 줄을 뺀 변이 R04 는 동등하다 — 이 시험은 두 방어 가운데 하나라도 있으면 통과한다).
  const TF = path.join(process.env.CONFIG_DIR, 'central-agent-tokens.json');
  const savedTokens = fs.readFileSync(TF, 'utf8');
  const edited = JSON.parse(savedTokens); edited.tokens.push({ agent: 'nohash', createdAt: 1 });
  fs.writeFileSync(TF, JSON.stringify(edited)); _resetAgentTokenCache();
  try {
    assert.equal(agentTokenLive(undefined, 'nohash'), false); assert.equal(agentTokenLive(null, 'nohash'), false);
    assert.equal(C.centralRecordAgent({ ok: true, mode: 'agent', agent: 'nohash' }, '').verified, false);
    assert.equal(agentTokenLive(resolveAgentToken(T1)?.mark, 'gm1'), true, '전제: 고친 파일을 실제로 다시 읽었다(다른 토큰은 살아 있다)');
  } finally { fs.writeFileSync(TF, savedTokens); _resetAgentTokenCache(); }
  assert.equal(agentTokenLive(resolveAgentToken(T1)?.mark, 'gm1'), true);
  // 반증 5차 R4(손으로 고친 파일에서만 — 재현): 같은 해시가 두 이름에 적혀 있으면, 한 이름을 회수한 뒤 그 이름으로 인증된 요청이 다른 이름의 항목 덕에
  //   '살아 있음' 이 됐다(회수된 이름에 확인 표지). 발급 API 로는 만들 수 없는 파일이다(토큰은 난수).
  const TD = issueAgentToken('dup1').token;
  const dupFile = JSON.parse(fs.readFileSync(TF, 'utf8'));
  dupFile.tokens.push({ ...dupFile.tokens.find((t) => t.agent === 'dup1'), agent: 'dup2' });
  fs.writeFileSync(TF, JSON.stringify(dupFile)); _resetAgentTokenCache();
  try {
    const ad = C.resolveCentralAuth(reqOf(TD));
    assert.equal(ad.agent, 'dup2', '전제: 같은 해시면 뒤의 항목 이름으로 인증된다');
    assert.equal(C.centralRecordAgent(ad, '').verified, true);
    assert.equal(revokeAgentToken('dup2').ok, true);
    assert.equal(resolveAgentByToken(TD), 'dup1', '전제: 해시는 다른 이름의 항목으로 살아 있다');
    assert.deepEqual(C.centralRecordAgent(ad, ''), { agent: 'dup2', verified: false, unauth: false }, '회수된 이름으로 인증된 요청은 확인된 근거가 아니다');
    assert.equal(C.centralRecordAgent(C.resolveCentralAuth(reqOf(TD)), '').verified, true, '남은 이름(dup1)의 요청은 확인된다');
  } finally { fs.writeFileSync(TF, savedTokens); _resetAgentTokenCache(); }

  // 실제 요청 — 인증은 통과했고(토큰이 있었다) 응답이 끝나기 직전에 회수된다
  reset();
  const TR = issueAgentToken('race1').token;
  assert.ok(TR);
  const ok1 = await send('GET', '/storage-config', { token: TR });
  assert.ok(ok1.status !== 401 && ok1.status !== 403, `전제: 회수 전 요청은 인증을 통과한다(${ok1.status})`);
  await send('POST', '/fleet', { token: TR, body: {} });
  const before = { p: pullStats().rows.find((r) => r.agent === 'race1'), i: getIngestStats().rows.find((r) => r.agent === 'race1'), j: rejectStats().rows.find((r) => r.agent === 'race1') };
  assert.equal(before.p.verified, true, '전제: 회수 전에는 검증됨으로 적힌다');
  assert.ok(before.i?.verified === true || before.j?.verified === true, '전제: POST 도 검증됨으로 적힌다(수신 또는 거부)');
  // 진행 중 요청 ①: GET — 응답 끝 직전에 회수
  const r1 = await send('GET', '/storage-config', { token: TR, headers: { 'X-Test-Revoke-Before-End': 'race1' } });
  assert.equal(r1.status, ok1.status, '전제: 그 요청 자체는 인증을 통과했다(회수는 응답 끝 직전)');
  assert.equal(resolveAgentByToken(TR), null, '전제: 회수됐다');
  const p = pullStats().rows.find((r) => r.agent === 'race1');
  assert.equal(p.verified, false, '회수가 내린 표지를 그 요청이 되살리면 안 된다');
  assert.ok(p.byEndpoint.every((e) => !e.lastVerifiedAt && !e.lastVerifiedOkAt && !e.lastVerifiedFailAt), JSON.stringify(p.byEndpoint));
  assert.equal(p.byEndpoint.find((e) => e.endpoint === '/storage-config').count, 2, '요청 자체는 그 이름의 기록에 남는다(미검증 근거로)');
  // 진행 중 요청 ②: POST — 다시 발급 → 요청 → 응답 끝 직전에 회수
  const TR2 = issueAgentToken('race1').token;
  await send('POST', '/fleet', { token: TR2, body: {}, headers: { 'X-Test-Revoke-Before-End': 'race1' } });
  const i = getIngestStats().rows.find((r) => r.agent === 'race1'); const j = rejectStats().rows.find((r) => r.agent === 'race1');
  assert.ok(i || j, '전제: POST 가 수신 또는 거부로 적혔다');
  if (i) { assert.equal(i.verified, false); assert.ok(i.byEndpoint.every((e) => !e.lastVerifiedAt)); }
  if (j) { assert.equal(j.verified, false); assert.equal(j.verifiedTotal, 0); assert.ok(Object.values(j.lastByEndpoint).every((x) => !x.verified)); }
  // 회수된 토큰의 다음 요청은 인증 실패 한 칸으로 간다(이름을 믿지 않는다)
  assert.equal((await send('GET', '/storage-config', { token: TR2 })).status, 403);
  assert.equal(pullStats().rows.find((r) => r.agent === 'race1').byEndpoint.find((e) => e.endpoint === '/storage-config').count, 2);
  // 소스 — 두 훅은 판정을 주입하지 않는다(기본값 = 실제 등록부)
  const src = stripComments(fs.readFileSync(new URL('../src/routes/central.js', import.meta.url), 'utf8'));
  assert.equal((src.match(/centralRecordAgent\(/g) || []).length, 4, '선언 1 + 훅 2 + 라우터 밖 1');
  assert.match(src, /export function centralRecordAgent\(auth, claimed, live = authTokenLive\)/);
  assert.match(src, /verified: !!a && live\(auth\) === true/, '판정 주입은 선언의 인자와 그 한 번의 사용뿐 — 호출부가 넘기지 않는다');
  assert.match(src, /const authTokenLive = \(auth\) => agentTokenLive\(AUTH_MARK\.get\(auth\), auth\?\.agent\);/, '지문과 그 인증의 이름을 함께 넘긴다(반증 5차 R4)');
  assert.match(src, /const auth = \{ ok: true, mode: 'agent', agent: hit\.agent \}; AUTH_MARK\.set\(auth, hit\.mark\); return auth;/);
  assert.equal(/hasAgentTokenFor/.test(src), false, '이름으로 묻던 옛 판정은 없다');

  // 반증 4차 H4 — 회전에 걸친 옛 토큰 요청: 응답 끝 직전에 같은 이름으로 다시 발급된다
  reset();
  const TO = issueAgentToken('rot1').token;
  const g1 = await send('GET', '/storage-config', { token: TO, headers: { 'X-Test-Rotate-Before-End': 'rot1' } });
  assert.ok(g1.status !== 401 && g1.status !== 403, `전제: 그 요청은 옛 토큰으로 인증을 통과했다(${g1.status})`);
  assert.equal(resolveAgentByToken(TO), null, '전제: 옛 토큰은 죽었다');
  const pr = pullStats().rows.find((r) => r.agent === 'rot1');
  assert.equal(pr.verified, false, '옛 토큰 요청이 새 토큰의 검증 근거가 되면 안 된다');
  assert.ok(pr.byEndpoint.every((e) => !e.lastVerifiedAt && !e.lastVerifiedOkAt), JSON.stringify(pr.byEndpoint));
  assert.equal(pr.byEndpoint.find((e) => e.endpoint === '/storage-config').count, 1, '요청 자체는 그 이름의 기록에 남는다');
});

test('E4 공유 토큰이 인증 실패 칸의 이름을 주장해도 그 칸에 섞이지 않는다(수신 · 거부 · 요청 · 라우터 밖)', async () => {
  reset();
  const name = encodeURIComponent(PULL_UNAUTH_KEY);
  assert.equal((await send('POST', '/fleet', { token: SHARED, body: { agent: PULL_UNAUTH_KEY, baremetal: [] } })).status, 200);
  await send('POST', `/fleet?agent=${name}`, { token: SHARED, body: { baremetal: 'x' } });       // 핸들러 거부(본문 agent 없음 → 쿼리 이름)
  await send('GET', `/storage-config?agent=${name}`, { token: SHARED });
  assert.match(await rawReq('POST', `/api/central/fleet?agent=${name}`, { token: SHARED }), / 400 /); // 라우터 밖(깨진 본문)
  const names = [...getIngestStats().rows.map((r) => r.agent), ...rejectStats().rows.map((r) => r.agent), ...pullStats().rows.map((r) => r.agent)];
  assert.ok(names.length >= 3, `전제: 기록이 남았다 ${JSON.stringify(names)}`);
  assert.ok(!names.includes(PULL_UNAUTH_KEY), `인증된 요청이 인증 실패 칸에 적혔다 ${JSON.stringify(names)}`);
  assert.ok(names.every((n) => n === '(unknown)'), JSON.stringify(names));
  const f = flow();
  assert.equal(f.unauth, null, '지도의 인증 실패 묶음이 인증된 요청으로 생기면 안 된다');
  assert.deepEqual(C.centralRecordAgent({ ok: true, mode: 'shared', agent: null }, PULL_UNAUTH_KEY), { agent: '(unknown)', verified: false, unauth: false });
  assert.deepEqual(C.centralRecordAgent({ ok: true, mode: 'shared', agent: null }, ` ${PULL_UNAUTH_KEY} `), { agent: '(unknown)', verified: false, unauth: false });
});

test('E3 요청 제한(429)에 막힌 엣지 요청 — 거부 기록에 남는다(이름 · 경로 · 메서드 규칙은 같다 · 종류는 따로)', async () => {
  reset();
  const { rateLimit, API_RATE_MAX } = await import('../src/util/rateLimit.js');
  const express = (await import('express')).default;
  const app = express();
  const seen = [];
  // index.js 와 같은 배선(아래 소스 대조가 그쪽에 이 호출이 있음을 본다) — 한도까지는 통과, 넘으면 429 + 기록
  app.use(rateLimit({ onLimit: (req, info) => { seen.push(info.status); C.recordCentralRateReject(req, info); } }));
  app.use((_req, res) => res.json({ ok: true }));
  const s2 = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const b2 = `http://127.0.0.1:${s2.address().port}`;
  try {
    assert.ok(API_RATE_MAX >= 1 && API_RATE_MAX <= 5000, `전제: 한도 ${API_RATE_MAX}`);
    // 한도를 채운다(8개씩 — 순서는 상관없다)
    for (let i = 0; i < API_RATE_MAX; i += 8) await Promise.all(Array.from({ length: Math.min(8, API_RATE_MAX - i) }, () => fetch(`${b2}/api/x`).then((r) => r.arrayBuffer())));
    const hit = async (method, p, headers = {}) => { const r = await fetch(`${b2}${p}`, { method, headers, ...(method === 'POST' ? { body: '{}' } : {}) }); await r.arrayBuffer(); return r.status; };
    assert.equal(await hit('POST', '/api/central/inventory', { 'X-Central-Token': T1 }), 429);
    assert.equal(await hit('POST', '/api/central/INVENTORY/?agent=edge-b', { 'X-Central-Token': SHARED }), 429);
    assert.equal(await hit('POST', '/api/central/fleet'), 429);                                  // 토큰 없음 — 인증 실패 한 칸
    assert.equal(await hit('GET', '/api/central/storage-config', { 'X-Central-Token': T1 }), 429); // GET — 요청 기록의 실패
    assert.equal(await hit('PUT', '/api/central/inventory', { 'X-Central-Token': T1 }), 429);    // 다른 메서드 — 적지 않는다
    assert.equal(await hit('POST', '/api/tools/x', { 'X-Central-Token': T1 }), 429);             // /api/central 밖 — 적지 않는다
    assert.equal(seen.length, 6, '한도를 넘긴 요청마다 한 번 불린다');
    const rej = Object.fromEntries(rejectStats().rows.map((r) => [r.agent, r]));
    assert.deepEqual(Object.keys(rej).sort(), [PULL_UNAUTH_KEY, 'edge-b', 'gm1'].sort());
    assert.deepEqual(rej.gm1.byEndpoint, { '/inventory': 1 }); assert.equal(rej.gm1.verified, true);
    assert.equal(rej.gm1.lastKind, 'rate-limit'); assert.equal(rej.gm1.lastByEndpoint['/inventory'].status, 429);
    assert.deepEqual(rej['edge-b'].byEndpoint, { '/inventory': 1 }); assert.equal(rej['edge-b'].verified, false);
    assert.deepEqual(rej[PULL_UNAUTH_KEY].byEndpoint, { '/fleet': 1 }); assert.equal(rej[PULL_UNAUTH_KEY].lastKind, 'rate-limit');
    assert.deepEqual(pullStats().rows.map((r) => [r.agent, r.byEndpoint.map((e) => [e.endpoint, e.lastStatus, e.failCount])]), [['gm1', [['/storage-config', 429, 1]]]]);
    // 기록이 던져도 429 는 그대로 나간다
    const app3 = express(); app3.use(rateLimit({ onLimit: () => { throw new Error('기록 실패'); } })); app3.use((_q, res) => res.json({ ok: true }));
    const s3 = await new Promise((r) => { const x = app3.listen(0, '127.0.0.1', () => r(x)); });
    try { const r = await fetch(`http://127.0.0.1:${s3.address().port}/api/central/fleet`, { method: 'POST', body: '{}' }); await r.arrayBuffer(); assert.equal(r.status, 429); assert.ok(r.headers.get('retry-after')); }
    finally { s3.close(); }
  } finally { s2.close(); }
  // 종류 판정 · 화면 라벨 — 서버의 거부 종류는 전부 웹 라벨이 있다(없으면 화면이 코드 글자를 그대로 보인다)
  const R = await import('../src/central/ingestReject.js');
  assert.equal(R.rejectKindOf(429, 'rate-limit'), 'rate-limit'); assert.equal(R.REJECT_KIND.RATE, 'rate-limit');
  assert.equal(R.rejectKindOf(429, ''), 'other', '상태 코드만으로는 요청 제한이 아니다 — 핸들러의 429(엣지 자기등록 상한)가 요청 제한으로 안내되면 안 된다');
  const web = stripComments(fs.readFileSync(new URL('../../web/src/views/tools/invCheckText.js', import.meta.url), 'utf8'));
  const labels = web.slice(web.indexOf('export const REJECT_KIND_LABEL'), web.indexOf('export const rejectKindLabel'));
  for (const k of Object.values(R.REJECT_KIND)) assert.ok(new RegExp(`(?:'${k}'|\\b${k}):`).test(labels), `웹 라벨에 없는 거부 종류: ${k}`);
  assert.match(web, /k === 'rate-limit'/, '종류별 문장(rejectKindLine)에도 있다');
});

test('소스 — index.js 의 두 기록 지점이 이 함수들을 부르고, 훅은 요청 글자(req.path)를 키로 쓰지 않는다', () => {
  const idx = stripComments(fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'));
  assert.match(idx, /recordCentralBodyReject\(req, \{ status, err \}\)/);
  assert.match(idx, /recordCentralGateReject\(req, \{ who, status, len, reason \}\)/);
  assert.match(idx, /sealedInputGuard\(\{ onReject: \(req, info\) => recordCentralInputReject\(req, info\) \}\)/, '봉인 모양 입력 거절도 거부 기록에 남긴다');
  assert.match(idx, /app\.use\(rateLimit\(\{[\s\S]{0,700}onLimit: \(req, info\) => recordCentralRateReject\(req, info\) \}\)\)/, '요청 제한(429)도 거부 기록에 남긴다');
  assert.doesNotMatch(idx, /recordReject\(/, 'index.js 가 거부를 직접 적으면 이름 · 경로 규칙이 다시 갈린다');
  assert.doesNotMatch(idx, /originalUrl[^\n]*startsWith\('\/api\/central/, 'index.js 가 마운트를 글자로 가르지 말 것(centralRelPath — 대소문자 · 절대형 요청줄)');
  assert.match(idx, /app\.get\('\*'/, '전제: index.js 에 SPA 폴백이 있다(D4 시험의 하네스가 같은 꼴을 둔다)');
  const cen = stripComments(fs.readFileSync(new URL('../src/routes/central.js', import.meta.url), 'utf8'));
  assert.doesNotMatch(cen, /record(Ingest|Reject|Pull)\([^)]*req\.path/, '기록의 경로 칸에 req.path 를 직접 넘기지 말 것(centralRecordPath)');
});

// ── API 응답(실제 api 라우터 — 자식 프로세스 · dataFlow2587 ⑦ 과 같은 방식) ───────────────────────────────
const runChild = (script) => {
  const out = execFileSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', script],
    { cwd: new URL('.', import.meta.url).pathname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 90_000 });
  return JSON.parse(out.trim().split('\n').filter((l) => l.startsWith('{')).pop());
};
// auth = 'true' 면 역할 게이트가 req.user 의 역할을 본다(꺼져 있으면 익명 역할 하나로 판정해 req.user 를 보지 않는다 — auth.js requireRole).
const BOOT = (dir, auth = 'false') => `
  process.env.CONFIG_DIR = ${JSON.stringify(dir)}; process.env.DATA_SOURCE = 'mock'; process.env.AUTH_ENABLED = '${auth}'; process.env.COLLECTOR_PULL_INTERVAL_MS = '0';
  const express = (await import('express')).default;
  const { store } = await import('../src/store.js');
  try { await store.refresh(); } catch {}
  const { api } = await import('../src/routes/api.js');
  const app = express();
  app.use((req, _res, next) => { req.user = { username: 'ad', role: req.get('x-test-role') || 'admin', scope: null }; next(); });
  app.use('/api', api);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = 'http://127.0.0.1:' + srv.address().port;
  const get = async (p, h = {}) => { const r = await fetch(base + p, { headers: h }); const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch {} return { status: r.status, etag: r.headers.get('etag'), text: t, body: b }; };
`;
const MAPS = ['/api/tools/data-flow', '/api/tools/comm-map', '/api/tools/device-flow'];

test('A0 세 지도는 관리자 전용이다 — 전체 범위여도 운영자 · 조회 계정은 403(범위 검사와 따로 고정한다)', () => {
  // 예전 시험(dataFlow2587 ⑦)의 비관리자는 범위 계정이라 범위 게이트만으로도 403 이었다 — 관리자 게이트를 떼도 통과했다(반증 변이 M32 생존).
  //   지도에는 전 법인 엣지 이름 · 주소 · 인증 실패 기록이 실린다.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df31311g-'));
  try {
    const r = runChild(`${BOOT(dir, 'true')}
      const out = {};
      for (const p of ${JSON.stringify(MAPS)}) for (const role of ['admin', 'operator', 'viewer']) { const x = await get(p, { 'x-test-role': role }); out[p + '|' + role] = x.status; }
      console.log(JSON.stringify(out)); srv.close(); process.exit(0);
    `);
    for (const p of MAPS) {
      assert.equal(r[`${p}|admin`], 200, p);
      assert.equal(r[`${p}|operator`], 403, `${p}: 운영자`);
      assert.equal(r[`${p}|viewer`], 403, `${p}: 조회 계정`);
    }
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('A1 등록부를 못 읽으면 세 지도가 그 사실을 싣는다 — 파일 조각 없이', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df31311a-'));
  try {
    // 손상된 등록부(자격증명 파일) — JSON.parse 오류 원문에는 오류 위치 앞뒤 글자가 실린다
    fs.writeFileSync(path.join(dir, 'collectors.json'), '{"collectors":[{"id":"gm1","url":"https://10.0.0.1:3000","token": SuperSecretToken123!');
    const r = runChild(`${BOOT(dir)}
      const { recordOutbound } = await import('../src/util/outboundStats.js');
      const { config } = await import('../src/config.js'); config.collector.pullIntervalMs = 60000; // 이 시험의 부팅은 당김을 꺼 둔다(꺼짐이면 판정하지 않는 것이 맞다)
      recordOutbound('https://10.9.9.9:3000/api/collector/export', { status: 200, bytes: 10 });
      const out = {};
      for (const p of ${JSON.stringify(MAPS)}) { const x = await get(p); out[p] = { status: x.status, state: (x.body?.links || []).find((l) => l.route.endsWith('GET /export'))?.state, sourceErrors: x.body?.sourceErrors, flag: x.body?.registryUnreadable, leak: /SuperSecre|Token123/.test(x.text) }; }
      console.log(JSON.stringify(out)); srv.close(); process.exit(0);
    `);
    for (const p of MAPS) {
      const x = r[p];
      assert.equal(x.status, 200, p);
      const e = (x.sourceErrors || []).filter((s) => s.source === 'collectors');
      assert.equal(e.length, 1, `${p}: 등록부를 못 읽었다는 사실이 응답에 없다 — ${JSON.stringify(x.sourceErrors)}`);
      assert.equal(e[0].code, 'registry-unreadable');
      assert.match(e[0].error, /수집 서버 등록부를 읽지 못했습니다 — JSON 형식 오류/);
      assert.equal(x.flag, true, `${p}: registryUnreadable`);
      if (p.endsWith('/data-flow')) assert.equal(x.state, 'ok', '등록 여부를 모르는 주소의 당김을 ‘등록을 지운 엣지’ 로 보고 판정에서 빼지 않는다');
      assert.equal(x.leak, false, `${p}: 응답에 등록부 파일 조각이 실렸다`);
    }
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('A1b 세 지도의 라우트가 같은 근거를 받는다 — 확인된 pull 만 있는 엣지에 같은 이름의 공유 토큰 거부가 와도 어느 지도도 거부로 판정하지 않는다(반증 4차 변이 M37)', () => {
  // 순수 조립 시험(commMapEvidence ⑪)은 buildCommMap 에 pulls 를 직접 넘긴다 — **라우트가** 그 입력을 싣는지는 보지 않았다(3단 지도 라우트가 pulls 를 빼도 통과했다).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df31311m-'));
  try {
    fs.writeFileSync(path.join(dir, 'collectors.json'), JSON.stringify({ collectors: [{ id: 'gm1', name: 'gm1', url: 'https://127.0.0.1:1', token: 't', enabled: true }] }));
    const r = runChild(`${BOOT(dir)}
      const { recordPull } = await import('../src/central/pullStats.js');
      const { recordReject } = await import('../src/central/ingestReject.js');
      const now = Date.now();
      for (let i = 5; i >= 1; i--) recordPull('gm1', '/storage-config', { status: 200, bytes: 5, verified: true, now: now - i * 60_000 });
      recordReject('gm1', '/pdu-data', { status: 400, kind: 'bad-request', reason: 'x', verified: false, now: now - 20_000 });
      const out = {};
      const c = (await get('/api/tools/comm-map')).body; const d = (await get('/api/tools/device-flow')).body; const f = (await get('/api/tools/data-flow')).body;
      const ce = c.edges.find((e) => e.id === 'gm1'); const de = d.edges.find((e) => e.id === 'gm1');
      out.comm = { push: ce.push.state, verified: ce.push.verified, claimed: ce.push.claimed && ce.push.claimed.rejects, reasons: ce.reasons };
      out.dev = { reasons: de.reasons, state: de.state, commState: ce.state };
      const l = f.links.find((x) => x.edge === 'gm1' && x.route === 'central:POST /pdu-data');
      out.flow = l ? { claimed: l.claimed, unverified: l.unverified } : null;
      console.log(JSON.stringify(out)); srv.close(); process.exit(0);
    `);
    assert.equal(r.comm.push, 'none', `통신 지도: ${JSON.stringify(r.comm)}`); assert.equal(r.comm.verified, true); assert.equal(r.comm.claimed, 1);
    assert.ok(!r.comm.reasons.includes('push-rejected')); assert.ok(r.comm.reasons.some((x) => /^push-claimed-only/.test(x)), JSON.stringify(r.comm.reasons));
    assert.deepEqual(r.dev.reasons, r.comm.reasons, '3단 지도의 엣지 사유는 통신 지도와 같다(같은 입력으로 조립한다)');
    assert.equal(r.dev.state, r.dev.commState);
    assert.deepEqual(r.flow, { claimed: true, unverified: true }, '데이터 흐름 지도도 그 요청을 주장만 한 연결로 뺀다');
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('A2 계측이 바뀌면 화면의 조건부 요청(If-None-Match)이 TTL 뒤에 새 지도를 받는다 — 스냅샷 세대가 그대로여도', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df31311b-'));
  try {
    fs.writeFileSync(path.join(dir, 'collectors.json'), JSON.stringify({ collectors: [{ id: 'gm1', name: 'GM1', url: 'https://127.0.0.1:1', token: 't', enabled: true }] }));
    const r = runChild(`${BOOT(dir)}
      const { INSTRUMENT_TTL_MS } = await import('../src/routes/api/flowShared.js');
      const { recordPull } = await import('../src/central/pullStats.js');
      // 시계를 버킷 경계에서 떨어뜨려 고정한다(실제 시각 기준 — 고정 epoch 아님). 타이머 · 소켓은 Date.now 를 쓰지 않는다.
      const real = Date.now.bind(Date);
      let T = Math.floor(real() / INSTRUMENT_TTL_MS) * INSTRUMENT_TTL_MS + 3_000;
      Date.now = () => T;
      const out = { ttl: INSTRUMENT_TTL_MS };
      for (const p of ${JSON.stringify(MAPS)}) {
        const first = await get(p);
        const same = await get(p, { 'If-None-Match': first.etag });
        recordPull('gm1', '/storage-config', { status: 500, verified: true });   // 계측이 바뀐다(스냅샷은 그대로)
        const within = await get(p, { 'If-None-Match': first.etag });             // TTL 안 — 아직 옛 값이어도 된다
        T += INSTRUMENT_TTL_MS + 1_000;
        const after = await get(p, { 'If-None-Match': first.etag });              // TTL 뒤 — 새 값이어야 한다
        out[p] = { first: first.status, same: same.status, within: within.status, after: after.status, etagChanged: after.etag !== first.etag,
          gen: first.body?.generatedAt, genAfter: after.body?.generatedAt, hasNew: /storage-config/.test(after.text) && /"fail"/.test(after.text) };
        T += INSTRUMENT_TTL_MS + 1_000;
      }
      console.log(JSON.stringify(out)); srv.close(); process.exit(0);
    `);
    for (const p of MAPS) {
      const x = r[p];
      assert.equal(x.first, 200, p);
      assert.equal(x.same, 304, `${p}: 바뀐 것이 없으면 304 로 아낀다`);
      assert.equal(x.after, 200, `${p}: 계측이 바뀌고 TTL 이 지났는데도 304 — 화면이 옛 지도를 붙든다`);
      assert.equal(x.etagChanged, true, p);
    }
    assert.equal(r['/api/tools/data-flow'].hasNew, true, '새 응답에 방금 기록한 실패가 들어 있다');
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('A3 리다이렉트 초과 오류 문구에는 host 만 싣는다(경로 · 쿼리 없음)', async () => {
  const { resilientFetch } = await import('../src/util/resilientFetch.js');
  const s = http.createServer((req, res) => { res.writeHead(302, { Location: `/loop/secret-path?token=SECRET-Q&n=${Date.now()}` }); res.end(); });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${s.address().port}/start/secret-path?token=SECRET-Q`;
    let msg = '';
    const prev = process.env.SSRF_ALLOW_LOOPBACK;
    process.env.SSRF_ALLOW_LOOPBACK = 'true'; // 리다이렉트 대상 검사가 루프백을 막는다 — 이 시험만 연다(호출 시점에 읽는다)
    try { await resilientFetch(url, { retries: 0, timeoutMs: 5_000 }); } catch (e) { msg = String(e?.message || e); }
    finally { if (prev === undefined) delete process.env.SSRF_ALLOW_LOOPBACK; else process.env.SSRF_ALLOW_LOOPBACK = prev; }
    assert.match(msg, /리다이렉트가 \d+회를 넘었습니다: 127\.0\.0\.1:\d+$/, msg);
    assert.doesNotMatch(msg, /secret-path|SECRET-Q|token=/);
  } finally { s.close(); }
});

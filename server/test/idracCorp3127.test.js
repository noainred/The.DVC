import './_isolateConfig.js';
// v3.127.0(iDRAC 법인 전환 5-3 · docs/design/corp-federation-idrac): 자동 등록 · 승인 대기 · 대역 겹침 · 법인에서 삭제됨 · 대역의 데이터센터 · 비밀 없는 '지금 스캔' 요청 · 서버의 법인.
//   스캔 요청은 다른 프로세스(다른 CONFIG_DIR)의 실제 엣지 워커를 진짜 라우트에 붙여 돌린다.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.CENTRAL_TOKEN = 'shared-central-token-3127';
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
let C; let S; let R; let Q; let O; let D; let V; let RI; let AS; let config; let srv; let base; let pl1; let pl2; let us1;
const T = {};
const edgeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge3127-'));
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

before(async () => {
  ({ config } = await import('../src/config.js'));
  C = await import('../src/central/idracCorp.js'); S = await import('../src/idrac/scanRanges.js'); R = await import('../src/central/edgeIdracRanges.js'); Q = await import('../src/central/idracScanRequests.js');
  O = await import('../src/central/idracRangeOwner.js'); D = await import('../src/datacenter/store.js'); V = await import('../src/central/edgeVcDefaults.js'); RI = await import('../src/collector/remoteInventory.js');
  AS = await import('../src/insights/analysisServers.js');
  const { addCollector } = await import('../src/collector/registry.js'); const K = await import('../src/rack/db.js');
  for (const id of ['dc-pl', 'dc-us']) D.addDatacenter({ id, name: id === 'dc-pl' ? '폴란드' : '미국' });
  pl1 = (await K.addSite({ corpId: 'dc-pl', name: '브로츠와프 A동', user: 'x' })).id; pl2 = (await K.addSite({ corpId: 'dc-pl', name: 'B동', user: 'x' })).id; us1 = (await K.addSite({ corpId: 'dc-us', name: '오스틴', user: 'x' })).id;
  ['edge-pl', 'edge-pl2', 'edge-us', 'edge-x'].forEach((id, i) => { const r = addCollector({ id, name: id, url: `https://10.1.1.${i + 1}:8080`, token: `collector-token-3127-${i}` }); assert.equal(r.ok, true, JSON.stringify(r)); });
  const auth = await import('../src/auth/auth.js'); auth.createUser({ username: 'sadm3127', role: 'admin', name: 'S', scope: { vcenters: ['vc-a'] } }, { trusted: true });
  const express = (await import('express')).default;
  const { centralRouter } = await import('../src/routes/central.js'); const { adminRouter } = await import('../src/routes/admin.js');
  const app = express(); app.use(express.json({ limit: '1mb' })); app.use('/api/central', centralRouter);
  app.use((req, _r, n) => { const u = req.headers['x-u']; req.user = u === 'demo' ? { username: 'demo', role: 'admin', scope: null, demoGuest: true } : u === 'scoped' ? { username: 'sadm3127', role: 'admin', scope: { vcenters: ['vc-a'] } } : { username: 'full', role: 'admin', scope: null }; n(); });
  app.use('/api/admin', adminRouter);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); base = `http://127.0.0.1:${srv.address().port}`;
  const TK = await import('../src/central/agentTokens.js'); for (const a of ['edge-pl', 'edge-pl2', 'edge-us', 'edge-x']) T[a] = TK.issueAgentToken(a).token;
  V.setEdgeVcDefault('edge-pl', { datacenterId: 'dc-pl', region: 'Europe' }); V.setEdgeVcDefault('edge-pl2', { datacenterId: 'dc-pl', region: 'Europe' }); V.setEdgeVcDefault('edge-us', { datacenterId: 'dc-us', region: 'Americas' });
});
after(() => { srv?.close(); try { fs.rmSync(edgeDir, { recursive: true, force: true }); } catch { /* 정리 실패가 시험을 실패시키지 않는다 */ } });
beforeEach(() => { for (const f of ['idrac-scan-ranges.json', 'edge-idrac-ranges.json']) fs.rmSync(path.join(config.configDir, f), { force: true }); R._resetEdgeIdracRangesForTest(); S.listScanRanges(); Q._resetRangeScanRequestsForTest(); O.resetRangeOwner(); });

const req = async (url, method, body, headers = {}) => { const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: await r.json() }; };
const admin = (p, method = 'GET', body = null, u = 'full') => req(`/api/admin${p}`, method, body, { 'x-u': u });
let gen = Date.now();
const item = (id, range, o = {}) => ({ id, service: `S-${range}`, ranges: [range], enabled: true, mode: 'merge', ...o });
const report = (agent, items, o = {}) => req('/api/central/idrac-range-report', 'POST', { v: 1, gen: gen = Math.max(Date.now(), gen + 1), handover: 1, scanReq: 1, ver: '3.127.0', intervalMs: 3_600_000, items, ...o }, { 'X-Central-Token': T[agent] });
const jobs = (agent, q = '') => req(`/api/central/idrac-scan-jobs?agent=${agent}${q}`, 'GET', null, { 'X-Central-Token': T[agent] });
const reply = (agent, body) => req('/api/central/idrac-range-scan-result', 'POST', body, { 'X-Central-Token': T[agent] });
const rows = async () => (await admin('/idrac-edge-ranges')).body.rows;
const find = async (rangeId, agent) => (await rows()).find((r) => r.edge.some((e) => e.id === rangeId && (!agent || e.agent === agent)));

test('자동 등록 — 법인이 하나로 정해진 엣지의 새 대역은 바로 법인 관리(계정 없음) · 다시 받아도 늘지 않고 요약을 따라간다', async () => {
  const r = await report('edge-pl', [item(U(1), '10.94.10.0/24', { last: { at: Date.now() - 1000, state: 'ok', found: 7, authFailed: 0 } }), item('not-a-uuid', '10.94.11.0/24')]);
  assert.deepEqual([r.body.corp.added, r.body.centralView.map((x) => [x.state, x.corp, x.site])], [2, [['corp', '폴란드', ''], ['corp', '폴란드', '']]]);
  const l = S.listScanRanges(); const a = l.find((e) => e.corpRangeId === U(1)); const b = l.find((e) => e.corpRangeId === 'not-a-uuid');
  assert.deepEqual([a.id, a.datacenterId, a.managedBy, a.corpAgent, a.corpBy, a.username, a.hasPassword, a.iloHasPassword, a.lastRun.found, a.ranges], [U(1), 'dc-pl', 'corp', 'edge-pl', 'preset', '', false, false, 7, ['10.94.10.0/24']]);
  assert.match(b.id, /^[0-9a-f-]{36}$/); assert.equal(S.enabledScanRanges().length, 0, '중앙은 스캔하지 않는다');
  const r2 = await report('edge-pl', [item(U(1), '10.94.12.0/24', { enabled: false }), item('not-a-uuid', '10.94.11.0/24')]);
  assert.equal(r2.body.corp.added, undefined); assert.equal(S.listScanRanges().length, 2);
  assert.deepEqual([S.getScanRangeRaw(U(1)).ranges, S.getScanRangeRaw(U(1)).enabled], [['10.94.12.0/24'], false]);
  assert.match(fs.readFileSync(path.join(config.configDir, 'audit.ndjson'), 'utf8'), /법인 관리로 등록/);
});

test('자동 등록 — 남의 번호를 올려도 그 항목을 덮지 않는다 · 주소 없는 대역 · 중앙 대역과 짝이 된 대역은 만들지 않는다', async () => {
  const cid = S.saveScanRanges({ datacenterId: 'dc-us', service: 'C', ranges: ['10.50.0.0/24'], username: 'root', password: 'pw', agent: 'edge-us' }).id;
  await report('edge-pl', [item(cid, '10.94.30.0/24'), item(U(2), 'bad'), item('__proto__', '10.94.31.0/24')]);
  assert.deepEqual([S.getScanRangeRaw(cid).managedBy, S.getScanRangeRaw(cid).password], [undefined, 'pw']);
  const corp = S.listScanRanges().filter((e) => e.managedBy === 'corp'); assert.deepEqual(corp.map((e) => e.corpRangeId).sort(), ['__proto__', cid].sort());
  assert.ok(corp.every((e) => e.id !== cid && e.id !== '__proto__'));
  await report('edge-us', [item(U(3), '10.50.0.0/24')]);
  assert.equal((await find(U(3))).state, 'both'); assert.equal(S.listScanRanges().filter((e) => e.corpAgent === 'edge-us').length, 0);
});

test('승인 대기 — 법인이 없는 엣지는 만들지 않고, 관리자가 법인 · 데이터센터를 정해 승인한다', async () => {
  const r = await report('edge-x', [item(U(4), '10.51.4.0/24')]);
  assert.deepEqual([r.body.corp.added, r.body.centralView], [undefined, [{ id: U(4), state: 'pending' }]]);
  const w = await find(U(4)); assert.deepEqual([w.state, w.approvable, w.corps, S.listScanRanges().length], ['edge-only', true, [], 0]);
  const go = (o, u) => admin('/idrac-edge-ranges/approve', 'POST', { agent: 'edge-x', rangeId: U(4), ...o }, u);
  assert.equal((await go({ datacenterId: 'dc-us' }, 'demo')).status, 403); assert.equal((await go({ datacenterId: 'dc-us' }, 'scoped')).status, 403);
  assert.equal((await go({})).body.code, 'bad-datacenter'); assert.equal((await go({ datacenterId: 'nope' })).body.code, 'bad-datacenter');
  assert.equal((await go({ datacenterId: 'dc-us', siteId: pl1 })).body.code, 'bad-site'); assert.equal(S.listScanRanges().length, 0, '데이터센터가 틀리면 승인도 하지 않는다');
  assert.equal((await go({ datacenterId: { x: 1 } })).status, 400);
  const ok = await go({ datacenterId: 'dc-us', siteId: us1 }); assert.deepEqual([ok.status, ok.body.created, ok.body.id], [200, true, U(4)]);
  const c = await find(U(4)); assert.deepEqual([c.state, c.central.datacenterId, c.site.name, S.listScanRanges()[0].corpBy], ['corp', 'dc-us', '오스틴', 'admin']);
  assert.deepEqual((await report('edge-x', [item(U(4), '10.51.4.0/24')])).body.centralView, [{ id: U(4), state: 'corp', corp: '미국', site: '오스틴' }]);
  // 관리자가 승인한 항목은 법인을 고칠 수 있다 — 법인이 바뀌면 옛 법인의 데이터센터는 쓰지 않는다
  assert.equal((await go({ datacenterId: 'dc-pl' })).body.from, 'dc-us');
  const c2 = await find(U(4)); assert.deepEqual([c2.central.datacenterId, c2.site, c2.siteStale], ['dc-pl', null, true]);
  // 데이터센터만 고치기 — 장비 → 데이터센터 연결과 같은 저장
  assert.equal((await admin('/datacenters/device-site-assign', 'PUT', { entries: [{ kind: 'idracrange', id: U(4), siteId: us1 }] })).body.corpMismatch, 1);
  assert.equal((await admin('/datacenters/device-site-assign', 'PUT', { entries: [{ kind: 'idracrange', id: U(4), siteId: pl2 }] })).body.changed, 1);
  assert.equal((await find(U(4))).site.name, 'B동');
});

test('정해 둔 법인 — 다른 법인으로 승인할 수 없고, 값이 바뀌면 자동으로 만든 항목만 따라간다', async () => {
  await report('edge-pl', [item(U(5), '10.94.10.0/24')]);
  assert.equal((await admin('/idrac-edge-ranges/approve', 'POST', { agent: 'edge-pl', rangeId: U(5), datacenterId: 'dc-us' })).body.code, 'preset-corp');
  assert.equal((await admin('/idrac-edge-ranges/approve', 'POST', { agent: 'edge-pl', rangeId: U(5), datacenterId: 'dc-pl' })).body.code, 'preset-corp');
  V.setEdgeVcDefault('edge-pl', { datacenterId: 'dc-us', region: 'Americas' });
  try { await report('edge-pl', [item(U(5), '10.94.10.0/24')]); assert.equal(S.getScanRangeRaw(U(5)).datacenterId, 'dc-us'); }
  finally { V.setEdgeVcDefault('edge-pl', { datacenterId: 'dc-pl', region: 'Europe' }); }
  // 정해 둔 법인이 둘이면(수집 서버 매칭 ≠ 엣지 기본값) 승인 대기 — 그 둘 가운데서만 고른다
  const { setCollectorDatacenterId } = await import('../src/collector/registry.js'); assert.equal(setCollectorDatacenterId('edge-pl2', 'dc-us').ok, true);
  try {
    await report('edge-pl2', [item(U(6), '10.95.10.0/24')]); assert.deepEqual([(await find(U(6))).state, (await find(U(6))).corps.sort()], ['edge-only', ['dc-pl', 'dc-us']]);
    assert.equal((await admin('/idrac-edge-ranges/approve', 'POST', { agent: 'edge-pl2', rangeId: U(6), datacenterId: 'dc-us' })).status, 200);
  } finally { setCollectorDatacenterId('edge-pl2', ''); }
});

test('대역 겹침 — 막지 않고 엣지 이름 · 겹치는 IP 수를 표시 · 다른 법인 · 꺼진 대역 · 같은 엣지는 세지 않는다', async () => {
  await report('edge-pl', [item(U(10), '10.70.1.0-10.70.1.127'), item(U(11), '10.70.1.200-10.70.1.209')]);
  await report('edge-pl2', [item(U(12), '10.70.1.64-10.70.1.255'), item(U(13), '10.70.1.100-10.70.1.110')]);
  await report('edge-us', [item(U(14), '10.70.1.0-10.70.1.200')]);
  await report('edge-x', [item(U(15), '10.70.1.120-10.70.1.121')]);
  const a = await find(U(10), 'edge-pl');
  assert.deepEqual([a.state, a.overlaps], ['corp', [{ agent: 'edge-pl2', ips: 64 }, { agent: 'edge-x', ips: 2, unknownCorp: true }]], '두 항목이 겹쳐도 같은 주소는 한 번만 센다');
  assert.deepEqual((await find(U(14))).overlaps, [{ agent: 'edge-x', ips: 2, unknownCorp: true }]);
  assert.deepEqual((await find(U(15))).overlaps.map((o) => o.agent).sort(), ['edge-pl', 'edge-pl2', 'edge-us']);
  await report('edge-pl2', [item(U(12), '10.70.1.64-10.70.1.255', { enabled: false })]);
  assert.deepEqual((await find(U(10))).overlaps, [{ agent: 'edge-x', ips: 2, unknownCorp: true }]);
  assert.equal((await find(U(12))).overlaps, undefined, '꺼진 대역은 스캔하지 않는다');
  // 중앙이 다른 엣지에 맡긴 대역 · 중앙 직접 대역도 같은 주소에 로그인한다
  S.saveScanRanges({ datacenterId: 'dc-pl', service: 'C', ranges: ['10.70.1.200-10.70.1.204'], username: 'root', password: 'pw', agent: 'edge-pl2' });
  assert.deepEqual((await find(U(11))).overlaps, [{ agent: 'edge-pl2', ips: 5 }]);
});

test('법인에서 삭제됨 — 확실한 목록에 없을 때만 · 확인하고 지운다 · 못 읽음 · 일부만 받음은 삭제가 아니다', async () => {
  await report('edge-pl', [item(U(20), '10.94.10.0/24'), item(U(21), '10.94.11.0/24')]);
  const st = async () => (await rows()).find((r) => r.central?.id === U(20));
  const del = (u) => admin('/idrac-edge-ranges/remove-deleted', 'POST', { id: U(20) }, u);
  assert.equal((await del()).body.code, 'not-deleted');
  await report('edge-pl', null, { items: undefined, unreadable: { code: 'EIO' } }); assert.equal((await st()).state, 'corp'); assert.equal((await del()).body.code, 'not-deleted');
  await report('edge-pl', [item(U(21), '10.94.11.0/24')], { omitted: 3 }); assert.deepEqual([(await st()).state, (await st()).flags], ['corp', ['partial']]);
  await report('edge-pl', [item(U(21), '10.94.11.0/24')]); assert.equal((await st()).state, 'corp-deleted'); assert.ok(S.getScanRangeRaw(U(20)), '표시만 바꾼다');
  assert.equal((await admin('/idrac-edge-ranges/scan', 'POST', { id: U(20) })).body.code, 'not-listed');
  assert.equal((await del('demo')).status, 403); assert.equal((await del('scoped')).status, 403);
  assert.equal((await del()).status, 200); assert.equal(S.getScanRangeRaw(U(20)), null); assert.ok(S.getScanRangeRaw(U(21)));
});

test('스캔 요청 — 대역 번호만 한 번 · 이미 요청 중이면 거절 · 엣지 스캔 중 · 전달 실패 · 옛 엣지', async () => {
  await report('edge-pl', [item(U(30), '10.94.10.0/24')]); await report('edge-us', [item(U(31), '10.50.1.0/24')], { scanReq: undefined });
  const go = (id, u) => admin('/idrac-edge-ranges/scan', 'POST', { id }, u);
  assert.equal((await go(U(30), 'demo')).status, 403); assert.equal((await go(U(30), 'scoped')).status, 403);
  assert.equal((await go(U(31))).body.code, 'edge-old'); assert.equal((await go('x')).status, 404);
  const cid = S.saveScanRanges({ datacenterId: 'dc-us', service: 'C', ranges: ['10.50.9.0/24'], username: 'root', password: 'pw' }).id; assert.equal((await go(cid)).body.code, 'not-corp');
  assert.equal((await go(U(30))).body.request.state, 'queued'); assert.equal((await go(U(30))).status, 409);
  assert.equal((await jobs('edge-us')).body.rangeScans, undefined, '다른 엣지에는 싣지 않는다');
  assert.equal((await req('/api/central/idrac-scan-jobs?agent=edge-pl', 'GET', null, { 'X-Central-Token': process.env.CENTRAL_TOKEN })).body.rangeScans, undefined, '공유 토큰에는 싣지 않는다');
  assert.equal((await jobs('edge-pl', '&busy=1')).body.rangeScans, undefined);
  assert.match((await admin('/idrac-edge-ranges/scan-requests')).body.requests[U(30)].text, /엣지 스캔 중/);
  const got = (await jobs('edge-pl')).body.rangeScans; assert.deepEqual([got.length, Object.keys(got[0]).sort(), got[0].id], [1, ['id', 'reqId'], U(30)], '대역 번호만(계정 · 대역 없음)');
  assert.equal((await jobs('edge-pl')).body.rangeScans, undefined, '다시 보내지 않는다');
  assert.equal((await reply('edge-us', { reqId: got[0].reqId, state: 'done' })).status, 410, '남의 요청에는 회신할 수 없다');
  assert.equal((await reply('edge-pl', { reqId: got[0].reqId, state: 'nope' })).status, 400);
  assert.equal((await req('/api/central/idrac-range-scan-result?agent=edge-pl', 'POST', { reqId: got[0].reqId, state: 'done' }, { 'X-Central-Token': process.env.CENTRAL_TOKEN })).status, 403);
  await reply('edge-pl', { reqId: got[0].reqId, state: 'started' }); assert.equal((await find(U(30))).scanRequest.state, 'started');
  await reply('edge-pl', { reqId: got[0].reqId, state: 'done', found: '9', authFailed: null });
  const d = (await find(U(30))).scanRequest; assert.deepEqual([d.state, d.active, d.found, d.authFailed], ['done', false, 9, null]);
  await reply('edge-pl', { reqId: got[0].reqId, state: 'failed', reason: 'x' }); assert.equal((await find(U(30))).scanRequest.state, 'done', '끝난 요청은 바뀌지 않는다');
  assert.equal((await go(U(30))).status, 200, '끝났으면 다시 요청할 수 있다');
  for (const [ownFailed, want] of [[2, 2], [9, 3], [-1, undefined], ['x', undefined], [1e12, undefined], [null, undefined]]) {   // 거부 가운데 자기 비밀번호로 등록된 장비 — 거부보다 많을 수 없고, 이상한 값은 싣지 않는다
    const [{ reqId }] = (await jobs('edge-pl')).body.rangeScans; await reply('edge-pl', { reqId, state: 'started' }); await reply('edge-pl', { reqId, state: 'done', found: 0, authFailed: 3, ownFailed });
    const v = (await find(U(30))).scanRequest; assert.deepEqual([v.authFailed, v.ownFailed], [3, want], String(ownFailed)); await go(U(30));
  }
  const t = Date.now(); Q._resetRangeScanRequestsForTest(); Q.requestRangeScan(U(30), { now: t });
  assert.equal(Q.takeRangeScanRequests('edge-pl', t + Q.REQ_QUEUE_MS + 1).length, 0, '오래된 요청은 뒤늦게 보내지 않는다');
  assert.match(Q.listRangeScanRequests(t + Q.REQ_QUEUE_MS + 1)[U(30)].text, /요청 전달 실패/);
  Q._resetRangeScanRequestsForTest(); Q.requestRangeScan(U(30), { now: t }); Q.takeRangeScanRequests('edge-pl', t);
  assert.deepEqual([Q.listRangeScanRequests(t + Q.REQ_REPLY_MS - 1)[U(30)].state, Q.listRangeScanRequests(t + Q.REQ_REPLY_MS + 1)[U(30)].state], ['sent', 'lost']);
  // 되돌린 뒤에는 남은 요청을 보내지 않는다
  Q._resetRangeScanRequestsForTest(); Q.requestRangeScan(U(30), {}); C.revertRange(U(30)); assert.equal((await jobs('edge-pl')).body.rangeScans, undefined);
});

/** 실제 엣지 프로세스 — 한 번 폴링하고 받은 스캔 요청이 끝나길 기다린다. */
const edge = (code) => new Promise((ok, no) => {
  execFile(process.execPath, ['--input-type=module', '-e', `const S=await import(${JSON.stringify(`${SRC}/idrac/scanRanges.js`)});const W=await import(${JSON.stringify(`${SRC}/agent/idracScanWorker.js`)});const P=await import(${JSON.stringify(`${SRC}/agent/idracRangePush.js`)});const L=await import(${JSON.stringify(`${SRC}/idrac/scanPoller.js`)});${code};await W._rangeScanIdleForTest();console.log('@@'+JSON.stringify({w:W.getIdracScanWorkerStatus().lastRangeScan,list:S.listScanRanges(),push:P.idracRangePushStatus().last}));process.exit(0)`],
    { env: { ...process.env, CONFIG_DIR: edgeDir, CENTRAL_URL: base, CENTRAL_TOKEN: T['edge-pl'], AGENT_NAME: 'edge-pl', NODE_TEST_CONTEXT: '' }, timeout: 60_000 },
    (e, so, se) => { const l = so.split('\n').find((x) => x.startsWith('@@')); return l ? ok(JSON.parse(l.slice(2))) : no(new Error(`${e?.message || ''}\n${so}\n${se}`)); });
});
test('스캔 요청 — 실제 엣지가 자기 대역 · 계정으로 스캔하고 결과를 회신한다 · 꺼진 대역 · 스캔 중이면 실행하지 않는다', async () => {
  const e1 = await edge(`S.saveScanRanges({datacenterId:'local',service:'E',ranges:['127.0.0.9'],username:'root',password:'edge-only-pw'});await P.pushIdracRangesNow()`);
  const id = e1.list[0].id; assert.deepEqual([e1.push.centralView, S.getScanRangeRaw(id).managedBy], [[{ id, state: 'corp', corp: '폴란드', site: '' }], 'corp']);
  assert.equal((await admin('/idrac-edge-ranges/scan', 'POST', { id })).status, 200);
  const e2 = await edge('await W.runIdracScanWorkerOnce()');
  assert.deepEqual([e2.w.state, e2.w.postError, e2.list[0].lastRun.scanned != null], ['done', undefined, true]);
  const r = (await find(id)).scanRequest; assert.deepEqual([r.state, r.found], ['done', 0]);
  await admin('/idrac-edge-ranges/scan', 'POST', { id });
  await edge(`L.tryAcquireScan('adhoc');const J=await fetch(${JSON.stringify(`${base}/api/central/idrac-scan-jobs?agent=edge-pl`)},{headers:{'X-Central-Token':${JSON.stringify(T['edge-pl'])}}}).then((r)=>r.json());await W._runRangeScansForTest(J.rangeScans)`);
  assert.equal((await find(id)).scanRequest.state, 'busy');
  await admin('/idrac-edge-ranges/scan', 'POST', { id });
  const at = (await edge('0')).list[0].lastRun.at;
  const e4 = await edge(`S.saveScanRanges({id:${JSON.stringify(id)},datacenterId:'local',enabled:false});await W.runIdracScanWorkerOnce()`);
  assert.deepEqual([(await find(id)).scanRequest.state, e4.list[0].lastRun.at], ['refused', at], '법인이 끈 대역은 스캔하지 않는다');
});

test('서버의 법인 — 대역의 법인이 엣지가 붙인 법인 · 이름 맞춤보다 먼저 · 승인 대기면 법인 미지정 · 모르는 대역은 예전대로', async () => {
  const sv = (id, scanRangeId, o = {}) => ({ id, name: id, host: `10.99.0.${id.length}`, serviceTag: `TAG-${id}`, type: 'idrac', scanRangeId, ...o });
  RI.setCollectorServers('edge-pl', '', [sv('a', U(40), { datacenterId: 'dc-us' }), sv('bb', 'unknown', { datacenterId: 'dc-us' })]); RI.setCollectorServers('edge-x', 'dc-us', [sv('ccc', U(41), { datacenterId: 'dc-us', host: '10.51.4.5' })]);
  const dc = () => Object.fromEntries(AS.analysisServersWithRemote({ query: {}, user: { role: 'admin', scope: null } }).filter((s) => s.remote).map((s) => [s.id, s.datacenterId]));
  assert.deepEqual(dc(), { a: 'dc-us', bb: 'dc-us', ccc: 'dc-us' });
  await report('edge-pl', [item(U(40), '10.94.10.0/24')]); await report('edge-x', [item(U(41), '10.51.4.0/24')]); O.resetRangeOwner();
  assert.deepEqual(dc(), { a: 'dc-pl', bb: 'dc-us', ccc: '' });
  // 승인 대기 서버를 다른 중앙 대역의 IP 로 채우지 않는다
  S.saveScanRanges({ datacenterId: 'dc-pl', service: 'C', ranges: ['10.51.4.5'], username: 'root', password: 'pw' }); O.resetRangeOwner();
  assert.equal(dc().ccc, '', '법인을 모르는 엣지는 중앙 대역과 주소가 겹쳐도 그 법인이 아니다');
  const both = (await admin('/idrac-edge-ranges')).body.rows; assert.deepEqual([both.find((r) => r.central?.service === 'C').flags.includes('corp-unknown'), both.filter((r) => r.state === 'edge-only').length], [true, 1], '나란히 보이되 승인 대기로도 남는다');
  S.removeScanRanges(S.listScanRanges().find((e) => e.service === 'C').id); O.resetRangeOwner(); assert.equal(dc().ccc, '');
  await admin('/idrac-edge-ranges/approve', 'POST', { agent: 'edge-x', rangeId: U(41), datacenterId: 'dc-pl' }); assert.equal(dc().ccc, 'dc-pl', '승인하면 서버가 바로 보인다(I4)');
});

test('되돌린 뒤 — 같은 대역이 저절로 다시 법인 관리가 되지 않는다', async () => {
  await report('edge-pl', [item(U(50), '10.94.10.0/24')]); assert.equal((await admin('/idrac-edge-ranges/revert', 'POST', { id: U(50) })).status, 200);
  await report('edge-pl', [item(U(50), '10.94.10.0/24')]); assert.deepEqual([S.getScanRangeRaw(U(50)).managedBy, S.getScanRangeRaw(U(50)).corpBy, S.listScanRanges().length], [undefined, undefined, 1]);
});

test('반증 1 — 엣지가 스스로 등록한 대역은 중앙에 등록한 다른 서버의 법인을 바꾸거나 지우지 않는다(사설 주소는 겹친다)', async () => {
  S.saveScanRanges({ datacenterId: 'dc-us', service: 'C', ranges: ['10.60.0.0/24'], username: 'root', password: 'pw' });
  const of = (host) => AS.withScanDatacenter({ id: 'c1', host }, AS.scanSiteIndex());
  const before = [of('10.60.0.5').datacenterId, of('10.60.1.5').datacenterId];
  await report('edge-pl', [item(U(60), '10.60.0.0/22')]); assert.equal(S.getScanRangeRaw(U(60)).managedBy, 'corp');
  assert.deepEqual([[of('10.60.0.5').datacenterId, of('10.60.1.5').datacenterId], before], [before, ['dc-us', undefined]]);
});
test('반증 2 — 엣지가 대역을 지우거나 요약이 없어져도 관리자가 확인할 때까지 서버의 법인은 그대로다', async () => {
  RI.setCollectorServers('edge-x', '', [{ id: 's1', name: 's1', host: '10.51.4.5', serviceTag: 'TAG-s1', type: 'idrac', scanRangeId: U(61), datacenterId: 'dc-pl' }]);
  await report('edge-x', [item(U(61), '10.51.4.0/24'), item(U(62), '10.51.5.0/24')]);
  await admin('/idrac-edge-ranges/approve', 'POST', { agent: 'edge-x', rangeId: U(61), datacenterId: 'dc-us' });
  const dc = () => { O.resetRangeOwner(); return AS.analysisServersWithRemote({ query: {}, user: { role: 'admin', scope: null } }).find((s) => s.id === 's1').datacenterId; };
  assert.equal(dc(), 'dc-us');
  await report('edge-x', [item(U(62), '10.51.5.0/24')]); assert.equal((await rows()).find((r) => r.central?.id === U(61)).state, 'corp-deleted'); assert.equal(dc(), 'dc-us');
  R.removeEdgeIdracRanges('edge-x'); assert.equal(dc(), 'dc-us', '요약이 아예 없어도');
});
test('반증 3 — 상태 보드(GET /admin/idrac)도 승인 대기 서버를 다른 대역의 법인으로 채우지 않는다', async () => {
  RI.setCollectorServers('edge-x', '', [{ id: 's3', name: 's3', host: '10.51.4.6', serviceTag: 'TAG-s3', type: 'idrac', scanRangeId: U(63) }]);
  await report('edge-x', [item(U(63), '10.51.4.0/24')]); S.saveScanRanges({ datacenterId: 'dc-pl', service: 'C', ranges: ['10.51.4.0/24'], username: 'root', password: 'pw' }); O.resetRangeOwner();
  const s = (await admin('/idrac')).body.servers.find((x) => x.id === 's3'); assert.deepEqual([s.datacenterId, s.scanDatacenterId, s.dcSource], ['', undefined, 'range-pending']);
});
test('반증 5 · 6 — 엣지에는 한 번에 하나 · 앞 요청이 도는 동안은 시한을 세지 않는다 · 엣지가 안고 있지 않은 요청은 끝낸다', async () => {
  await report('edge-pl', [item(U(70), '10.94.10.0/24'), item(U(71), '10.94.11.0/24')]); const t = Date.now(); const st = (id, at) => Q.listRangeScanRequests(at)[id];
  Q.requestRangeScan(U(70), { now: t }); Q.requestRangeScan(U(71), { now: t });
  const [a, none] = [Q.takeRangeScanRequests('edge-pl', t), Q.takeRangeScanRequests('edge-pl', t + 1)]; assert.deepEqual([a.length, a[0].id, none.length], [1, U(70), 0]);
  Q.applyRangeScanReply('edge-pl', { reqId: a[0].reqId, state: 'started' }, t + 1000);
  const hour = t + 3_600_000; assert.deepEqual([st(U(71), hour).state, st(U(71), hour).active], ['queued', true]); assert.match(st(U(71), hour).text, /앞 스캔 요청/);
  Q.applyRangeScanReply('edge-pl', { reqId: a[0].reqId, state: 'done', found: 3 }, hour);
  assert.equal(st(U(71), hour + Q.REQ_QUEUE_MS - 1).state, 'queued');
  const b = Q.takeRangeScanRequests('edge-pl', hour + 5000); assert.equal(b[0].id, U(71)); Q.applyRangeScanReply('edge-pl', { reqId: b[0].reqId, state: 'started' }, hour + 6000);
  Q.noteRangeScanRun('edge-pl', b[0].reqId, hour + 6000 + Q.REQ_RUN_GRACE_MS * 2); assert.equal(st(U(71), hour + 7000).state, 'started', '엣지가 안고 있다');
  Q.noteRangeScanRun('edge-pl', '', hour + 6000 + 1000); assert.equal(st(U(71), hour + 8000).state, 'started', '시작 전에 만든 요약일 수 있다');
  const late = hour + 6000 + Q.REQ_RUN_GRACE_MS + 1; Q.noteRangeScanRun('edge-x', '', late); assert.equal(st(U(71), late).state, 'started', '다른 엣지의 요약');
  Q.noteRangeScanRun('edge-pl', '', late); assert.deepEqual([st(U(71), late).state, st(U(71), late).active], ['lost', false]);
  Q.applyRangeScanReply('edge-pl', { reqId: b[0].reqId, state: 'done', found: 2 }, late + 1); assert.deepEqual([st(U(71), late + 1).state, st(U(71), late + 1).found], ['done', 2], '늦은 끝 회신은 받는다');
});
test('반증 5 — 중앙에 없는 요청이면 엣지는 스캔하지 않는다', async () => {
  const e = await edge(`S.saveScanRanges({datacenterId:'local',service:'G',ranges:['127.0.0.9'],username:'root',password:'x'});await W._runRangeScansForTest([{reqId:'gone',id:S.listScanRanges().find((x)=>x.service==='G').id}])`);
  assert.deepEqual([e.w.state, e.list.find((x) => x.service === 'G').lastRun], ['refused', null]);
});
test('반증 4 · 9 — 관리자가 승인한 대역은 나중에 정한 법인으로 고칠 수 있고 다르면 표지 · 데이터센터를 미지정으로 되돌린다', async () => {
  await report('edge-x', [item(U(80), '10.51.4.0/24')]); await admin('/idrac-edge-ranges/approve', 'POST', { agent: 'edge-x', rangeId: U(80), datacenterId: 'dc-us' });
  D.setDeviceSiteMany([{ kind: 'idracrange', id: U(80), siteId: 'S1' }], { deviceCorp: new Map([[D.deviceSiteKey('idracrange', U(80)), 'dc-us']]), siteCorp: new Map([['S1', 'dc-us']]) });
  const linked = () => D.deviceSiteKey('idracrange', U(80)) in D.getDeviceSiteAssign();
  const go = (o) => admin('/idrac-edge-ranges/approve', 'POST', { agent: 'edge-x', rangeId: U(80), datacenterId: 'dc-us', ...o });
  await go({}); assert.equal(linked(), true, '싣지 않으면 그대로'); await go({ siteId: '' }); assert.equal(linked(), false);
  V.setEdgeVcDefault('edge-x', { datacenterId: 'dc-pl', region: 'Europe' });
  try { assert.ok((await find(U(80))).flags.includes('corp-differs')); assert.equal((await go({ datacenterId: 'dc-pl' })).status, 200); assert.equal(S.getScanRangeRaw(U(80)).datacenterId, 'dc-pl'); assert.ok(!(await find(U(80))).flags.includes('corp-differs')); }
  finally { V.removeEdgeVcDefault('edge-x'); }
});

test('반증 2차 1 — 실패로 알린 요청은 다른 요청이 들어와도 되살아나지 않는다 · 늦은 시작 회신은 410(엣지가 스캔하지 않는다)', async () => {
  await report('edge-pl', [item(U(72), '10.94.10.0/24'), item(U(73), '10.94.11.0/24')]); const m = 60_000; const t = Date.now() - 40 * m;
  Q.requestRangeScan(U(72), { now: t }); Q.requestRangeScan(U(73), { now: t });
  assert.equal(Q.requestRangeScan(U(72), { now: t + 16 * m }).ok, true);   // 그 사이 아무도 상태를 보지 않았다
  const a = Q.takeRangeScanRequests('edge-pl', t + 17 * m); assert.equal(a[0].id, U(72));
  Q.applyRangeScanReply('edge-pl', { reqId: a[0].reqId, state: 'started' }, t + 17 * m); Q.applyRangeScanReply('edge-pl', { reqId: a[0].reqId, state: 'done' }, t + 30 * m);
  assert.deepEqual([Q.listRangeScanRequests(t + 30 * m)[U(73)].state, Q.takeRangeScanRequests('edge-pl', t + 30 * m).length], ['lost', 0]);
  Q.requestRangeScan(U(73), { now: t + 31 * m }); const b = Q.takeRangeScanRequests('edge-pl', t + 31 * m)[0]; const late = t + 31 * m + Q.REQ_REPLY_MS + 1;
  assert.equal(Q.applyRangeScanReply('edge-pl', { reqId: b.reqId, state: 'started' }, late).code, 'unknown');
});
test('반증 3차 1 · 2 — 중앙이 재시작해 잊은 요청을 엣지가 스캔하는 동안은 또 요청하지 않는다 · 끝나면 바로 풀린다 · 이미 요청 중이 먼저다', async () => {
  const go = (n) => admin('/idrac-edge-ranges/scan', 'POST', { id: U(n) }); const two = [item(U(74), '10.94.10.0/24'), item(U(78), '10.94.11.0/24')];
  await report('edge-pl', two, { scanRun: 'before-restart' }); assert.equal((await go(74)).body.code, 'edge-busy', '폴을 받기 전이면 요약의 값');
  await jobs('edge-pl', '&scanRun=before-restart'); assert.equal((await go(74)).status, 200, '스캔은 끝나고 회신만 남았다');
  Q._resetRangeScanRequestsForTest(); await report('edge-pl', two, { scanRun: '' }); assert.equal((await go(74)).status, 200, '재시작 직후 — 아직 모른다');
  await jobs('edge-pl', '&busy=1&scanRun=before-restart'); assert.equal((await find(U(74))).scanRequest.state, 'busy', '돌고 있다는 폴이 오면 보내지 않고 끝낸다'); assert.equal((await go(78)).body.code, 'edge-busy');
  assert.equal((await jobs('edge-pl')).body.rangeScans, undefined); assert.equal((await go(74)).status, 200);
  const r = (await jobs('edge-pl')).body.rangeScans[0]; await reply('edge-pl', { reqId: r.reqId, state: 'started' }); await jobs('edge-pl', `&busy=1&scanRun=${r.reqId}`);
  assert.equal((await go(74)).body.code, 'already'); assert.equal((await go(78)).status, 200, '아는 요청이 도는 중이면 기다린다');
});
test('반증 3차 3 — 앞 요청이 결과 없이 끝나면 오래 기다린 요청을 뒤늦게 보내지 않는다', async () => {
  await report('edge-pl', [item(U(74), '10.94.10.0/24'), item(U(78), '10.94.11.0/24')]); const t = Date.now(); Q.requestRangeScan(U(74), { now: t }); Q.requestRangeScan(U(78), { now: t });
  const a = Q.takeRangeScanRequests('edge-pl', t)[0]; Q.applyRangeScanReply('edge-pl', { reqId: a.reqId, state: 'started' }, t); const h5 = t + 5 * 3_600_000;
  assert.equal(Q.listRangeScanRequests(h5)[U(78)].state, 'queued'); Q.noteRangeScanRun('edge-pl', '', h5); assert.deepEqual([Q.takeRangeScanRequests('edge-pl', h5).length, Q.listRangeScanRequests(h5)[U(78)].state], [0, 'lost']);
});
test('반증 2차 2 · 6 — 정해 둔 법인을 못 읽은 동안은 승인 대기라고 하지 않고, 승인 · 자동 등록도 하지 않는다', async () => {
  const f = path.join(config.configDir, 'edge-vc-defaults.json'); const raw = fs.readFileSync(f);
  S.saveScanRanges({ datacenterId: 'dc-pl', service: 'C', ranges: ['10.94.10.0/24'], username: 'root', password: 'pw' }); await report('edge-pl', [item(U(75), '10.94.10.0/24')]); await report('edge-x', [item(U(76), '10.51.4.0/24')]); O.resetRangeOwner();
  assert.deepEqual([O.rangeCorpOf('edge-pl', U(75)), O.rangeCorpOf('edge-x', U(76))], ['dc-pl', '']);
  try {
    fs.rmSync(f); fs.mkdirSync(f); V._resetEdgeVcDefaultsForTest(); O.resetRangeOwner();
    assert.deepEqual([O.rangeCorpOf('edge-pl', U(75)), O.rangeCorpOf('edge-x', U(76))], [undefined, undefined], '모름은 승인 대기가 아니다');
    assert.equal((await admin('/idrac-edge-ranges/approve', 'POST', { agent: 'edge-x', rangeId: U(76), datacenterId: 'dc-us' })).status, 503);
    const e = (await rows()).filter((r) => r.state === 'edge-only'); assert.ok(e.length && e.every((r) => !r.approvable && r.flags.includes('corp-unread')));
  } finally { fs.rmSync(f, { recursive: true }); fs.writeFileSync(f, raw); V._resetEdgeVcDefaultsForTest(); O.resetRangeOwner(); }
});
test('반증 2차 3 — 중앙이 요청한 스캔은 엣지가 재시작해도 이어 돌리지 않는다', async () => {
  const P = await import('../src/idrac/scanPoller.js'); const id = S.saveScanRanges({ datacenterId: 'dc-pl', service: 'R', ranges: ['127.0.0.9'], username: 'root', password: 'pw' }).id;
  assert.deepEqual([(await P.resumeIdracScan({ since: Date.now(), meta: { ids: [id], manual: true, noResume: true } })).outcome, S.getScanRangeRaw(id).lastRun], ['skipped', null]);
});
test('반증 2차 4 · 5 — 법인이 둘인 엣지는 주소가 겹친 중앙 대역의 법인으로 정하지 않는다 · 되돌린 엣지 등록 대역도 법인 짐작에 쓰지 않는다', async () => {
  const c = R.compareIdracRanges({ central: [{ id: 'c', datacenterId: 'dc-us', service: '', ranges: ['10.96.0.5'], agent: '' }], edges: [{ agent: 'e2', recvAt: 1, items: [{ id: 'r', service: '', ranges: ['10.96.0.0/24'], enabled: true, mode: 'merge', last: null }] }], now: 1, edgeCorp: new Map([['e2', new Set(['dc-pl', 'dc-us'])]]) });
  assert.deepEqual([c.rows.map((r) => r.state), O.ownerMapOf(c.rows).get('e2\u0000r')], [['diff', 'edge-only'], '']);
  S.saveScanRanges({ datacenterId: 'dc-us', service: 'C', ranges: ['10.60.0.0/24'], username: 'root', password: 'pw' }); await report('edge-pl', [item(U(77), '10.60.0.0/22')]); await admin('/idrac-edge-ranges/revert', 'POST', { id: U(77) });
  const of = (host) => AS.withScanDatacenter({ id: 'c1', host }, AS.scanSiteIndex()).datacenterId; assert.deepEqual([of('10.60.0.5'), of('10.60.1.5')], ['dc-us', undefined]);
});
test('법인에서 삭제됨 — 엣지가 자기 파일을 못 읽는 동안은 목록에 없어도 삭제됨이 아니다', () => {
  const state = (o) => R.compareIdracRanges({ central: [{ id: 'c', datacenterId: 'dc-pl', ranges: ['10.1.1.1'], managedBy: 'corp', corpAgent: 'e', corpRangeId: 'r' }], edges: [{ agent: 'e', recvAt: 1, items: [], ...o }], now: 1 }).rows[0].state;
  assert.deepEqual([state({}), state({ unreadable: { code: 'EIO' } })], ['corp-deleted', 'corp']);
});

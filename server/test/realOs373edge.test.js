/**
 * test/realOs373edge.test.js — 실제 OS 5단계(v3.73): 엣지 로컬 게스트 조회의 중앙 ↔ 엣지 경로를 **실제로 호출**한다(루트 CLAUDE.md '테스트 — push/pull 진입 함수는 실제로 호출').
 *  ① 중앙 수신(POST /api/central/os-scan — 실제 centralRouter): 정제 · direct/미등록/데모 vCenter 거부 · 스냅샷에 없는 VM · 미래 시각 자름 · 같은 결과 재전송은 'same' · 엣지 상태
 *  ② 중앙 설정 배포(GET /api/central/os-scan-config): 범위(scope)가 다른 엣지의 vCenter 면 꺼짐 · 이 엣지의 것이면 그 범위
 *  ③ 엣지 설정 pull(pullOsScanConfigNow — 가짜 중앙): 보낸 칸만 적용 · 같은 값은 쓰지 않음 · 503 은 직전 유지 · OSSCAN_LOCAL=1 은 받지 않음
 *  ④ 엣지 push(pushOsScanNow — 가짜 중앙): gzip · 청크(300) · 청크 0 의 상태 · 이름 · 위치 칸은 싣지 않음 · 413 은 상태에 · 틱은 바뀐 것이 있을 때만
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'realos371e-'));
process.env.CONFIG_DIR = DIR;
process.env.SSRF_ALLOW_LOOPBACK = 'true';
process.env.CENTRAL_TOKEN = 'ctok-371';
process.env.DATA_SOURCE = 'live';
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [
  { id: 'vc-site1', name: 'Site1', host: 'https://10.0.0.1', collectMode: 'site', remoteAgent: 'edge-371' },
  { id: 'vc-site2', name: 'Site2', host: 'https://10.0.0.2', collectMode: 'site', remoteAgent: 'edge-other' },
  { id: 'vc-direct', name: 'Direct', host: 'https://10.0.0.3' },
] }));

const H = 3_600_000;
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
let central; let centralPort; let fake; let fakePort; let fakeReply = null; const fakeGot = [];
let config; let store; let osStore; let osScanner; let edge; let push; let pull;

before(async () => {
  const express = (await import('express')).default;
  const { centralRouter } = await import('../src/routes/central.js');
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use('/api/central', centralRouter);
  central = http.createServer(app);
  centralPort = await listen(central);
  // 가짜 중앙 — 엣지 push/pull 의 프로토콜을 본다(본문은 gzip 이면 푼다)
  fake = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let buf = Buffer.concat(chunks);
      if (req.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf);
      fakeGot.push({ method: req.method, url: req.url, headers: req.headers, body: buf.length ? JSON.parse(buf.toString('utf8')) : null });
      const r = typeof fakeReply === 'function' ? fakeReply(req) : (fakeReply || { status: 200, body: { ok: true } });
      res.writeHead(r.status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(r.body));
    });
  });
  fakePort = await listen(fake);
  ({ config } = await import('../src/config.js'));
  ({ store } = await import('../src/store.js'));
  osStore = await import('../src/inventory/osStore.js');
  osScanner = await import('../src/inventory/osScanner.js');
  edge = await import('../src/central/osScanEdge.js');
  push = await import('../src/agent/osScanPush.js');
  pull = await import('../src/agent/osScanConfigPull.js');
  config.agent.centralToken = 'ctok-371';
  config.agent.name = 'edge-371';
  config.agent.pushOsScan = true;
});
after(() => { try { central?.close(); fake?.close(); } catch { /* */ } try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const T = Date.now();
const vm = (vc, i, extra = {}) => ({ id: `${vc}:vm-${i}`, vcenterId: vc, name: `${vc}-n${i}`, host: 'esx1', cluster: 'cl', instanceUuid: `${vc}-u${i}`, guestOS: 'Rocky Linux (64-bit)', ...extra });
const rec = (v, over = {}) => ({ vmId: v.id, vcenterId: v.vcenterId, os: 'Rocky Linux 9.4 (Blue Onyx)', osId: 'rocky', osVersion: '9.4', kernel: 'Linux 5.14', error: '', at: T - H, okAt: T - H, ...over });
const postCentral = (body, token = 'ctok-371') => fetch(`http://127.0.0.1:${centralPort}/api/central/os-scan?agent=edge-371`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Central-Token': token } : {}) }, body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('E1 정제(순수) — 아는 칸 · 상한 · 수 · 미래 시각 자름 · 시도 시각 없는 결과 버림 · 상태는 수 · 짧은 글자만', () => {
  const now = T;
  const r = edge.sanitizeOsScanRecord({ vmId: 'vc-site1:vm-1', vcenterId: 'vc-site1', os: 'x'.repeat(900), osVersion: 9, at: now + 5 * H, okAt: now + H, evil: '<script>', vmName: '위조' }, now);
  assert.equal(r.clamped, true);
  assert.equal(r.rec.at, now); assert.equal(r.rec.okAt, now);
  assert.equal(r.rec.os.length, 256);
  assert.equal(r.rec.osVersion, '', '수를 글자 칸에 받았다');
  assert.equal(r.rec.evil, undefined); assert.equal(r.rec.vmName, undefined, '이름은 엣지 값을 받지 않는다(중앙 스냅샷이 정본)');
  assert.equal(edge.sanitizeOsScanRecord({ vmId: 'a', vcenterId: 'b', os: 'x' }, now).rec, null, '시도 시각이 없는 결과를 받았다');
  assert.equal(edge.sanitizeOsScanRecord(['x'], now).rec, null);
  assert.equal(edge.sanitizeOsScanRecord({ vmId: 'a', vcenterId: 'b', at: now - 1 }, now).rec.error, '결과 없음');
  const st = edge.sanitizeOsScanEdgeStatus({ enabled: true, intervalMin: 60, lastRun: now + H, lastFound: -3, lastErr: 'e'.repeat(900), auth: { vcStopped: 2, vmStopped: 'x' }, version: '3.73.0', secret: 'pw' }, now);
  assert.deepEqual(st, { enabled: true, intervalMin: 60, lastRun: now, lastFound: null, lastToolsCovered: null, lastErr: 'e'.repeat(300), auth: { vcStopped: 2, vmStopped: 0, vmSkipped: 0 }, version: '3.73.0', fullMs: null });
});

test('E2 중앙 수신(실제 centralRouter) — direct · 미등록 vCenter 거부 · 스냅샷에 없는 VM 은 반영하지 않음 · 같은 결과 재전송은 same · 이름은 스냅샷 값 · 엣지 상태', async () => {
  const a = vm('vc-site1', 1); const b = vm('vc-site1', 2); const d = vm('vc-direct', 1);
  store.snapshot = { source: 'live', vcenters: [{ id: 'vc-site1', status: 'connected' }, { id: 'vc-direct', status: 'connected' }], vms: [a, b, d], hosts: [] };
  edge._resetOsScanEdgeForTest();
  const body = { agent: 'edge-371', chunk: 0, chunks: 1, status: { enabled: true, intervalMin: 720, lastRun: T - H, lastFound: 2, lastToolsCovered: 40, lastErr: 'e'.repeat(900), auth: {}, password: 'pw', hosts: ['10.0.0.9'] },
    records: [rec(a, { vmName: '엣지가 바꾼 이름' }), rec(d), rec({ id: 'vc-nowhere:vm-1', vcenterId: 'vc-nowhere' }), rec({ id: 'vc-site1:ghost', vcenterId: 'vc-site1' }), rec(b, { at: T + 10 * H, okAt: T + 10 * H }),
      // direct vCenter 의 VM id 를 자기(site) vCenter 것이라 주장 — 스냅샷의 VM 과 vCenter 가 다르면 받지 않는다
      { ...rec(d), vcenterId: 'vc-site1' }] };
  const r1 = await postCentral(body);
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.deepEqual(r1.body.rejected.sort(), ['vc-direct', 'vc-nowhere'], 'direct · 미등록 vCenter 의 결과를 받았다');
  assert.equal(r1.body.unknownVm, 2, '스냅샷에 없는 VM · 다른 vCenter 의 VM id 를 받았다');
  assert.equal(r1.body.kept, 2);
  assert.equal(r1.body.clamped, 1);
  const st1 = edge.osScanEdgeList()[0];
  assert.deepEqual([st1.agent, st1.status.lastToolsCovered, st1.kept, st1.unknownVm, st1.clamped, st1.rejected.sort().join(',')], ['edge-371', 40, 2, 2, 1, 'vc-direct,vc-nowhere']);
  assert.equal(st1.status.password, undefined, '엣지 상태의 모르는 칸을 남겼다');
  assert.equal(st1.status.hosts, undefined);
  assert.equal(st1.status.lastErr.length, 300);
  const ga = osStore.getScanInfo(a.id);
  assert.equal(ga.vmName, a.name, '엣지가 보낸 이름을 썼다');
  assert.equal(ga.family, 'Rocky Linux');
  assert.ok(osStore.getScanInfo(b.id).at <= Date.now(), '엣지의 미래 시각을 그대로 썼다');
  assert.equal(osStore.getScanInfo(d.id), null);
  // 이름이 바뀐 VM — OS 는 더 새롭고 시도는 더 오래된 결과가 와도 이름 · 위치는 지금 스냅샷 값
  store.snapshot = { ...store.snapshot, vms: [{ ...a, name: '새 이름', host: 'esx9' }, b, d] };
  await postCentral({ agent: 'edge-371', chunk: 1, records: [rec(a, { at: T - 2 * H, okAt: T - 30 * 60_000 })] });
  assert.deepEqual([osStore.getScanInfo(a.id).vmName, osStore.getScanInfo(a.id).host], ['새 이름', 'esx9'], '옛 시도 칸의 이름을 남겼다');
  const r2 = await postCentral({ ...body, records: [rec(a, { at: T - 2 * H, okAt: T - 30 * 60_000 })] });
  assert.equal(r2.body.kept, 0); assert.equal(r2.body.same, 1, '같은 결과 재전송이 다시 반영됐다');
  // 더 새로운 실패는 시도 칸만 — 직전 OS 는 남는다(칸 묶음별 병합)
  await postCentral({ agent: 'edge-371', chunk: 0, records: [rec(a, { os: 'Rocky Linux 9.4 (Blue Onyx)', error: '로그인 실패', at: T - 60_000, okAt: T - H })] });
  assert.equal(osStore.getScanInfo(a.id).error, '로그인 실패');
  assert.equal(osStore.getScanInfo(a.id).os, 'Rocky Linux 9.4 (Blue Onyx)');
  const list = edge.osScanEdgeList();
  assert.equal(list.length, 1); assert.equal(list[0].agent, 'edge-371');
  assert.equal(list[0].status, null, '청크 0 이 새 주기 — 상태 없는 청크 0 이면 직전 주기 상태를 남기지 않는다');
  // 토큰 없음 → 거부
  assert.notEqual((await postCentral(body, '')).status, 200);
  // 배열이 아닌 records 는 400
  assert.equal((await postCentral({ agent: 'edge-371', records: { x: 1 } })).status, 400);
});

test('E3 중앙 설정 배포 — 범위가 이 엣지의 vCenter 면 그 범위 · 다른 엣지의 것이면 꺼짐 · 전체면 그대로', async () => {
  const get = (agent) => fetch(`http://127.0.0.1:${centralPort}/api/central/os-scan-config?agent=${agent}`, { headers: { 'X-Central-Token': 'ctok-371' } }).then((r) => r.json());
  osScanner.saveOsScanSettings({ enabled: true, intervalMin: 90, maxVms: 30, rescanDays: 5, concurrency: 3, scope: 'all' });
  let r = await get('edge-371');
  assert.deepEqual(r.settings, { enabled: true, intervalMin: 90, maxVms: 30, rescanDays: 5, concurrency: 3, scope: 'all' });
  osScanner.saveOsScanSettings({ scope: 'vc-site1' });
  r = await get('edge-371');
  assert.equal(r.settings.enabled, true); assert.equal(r.settings.scope, 'vc-site1');
  r = await get('edge-other');
  assert.equal(r.settings.enabled, false, '범위 밖 엣지에 켜짐을 내려줬다');
  assert.equal(r.settings.scope, 'all', '다른 법인 id 를 내려줬다');
  osScanner.saveOsScanSettings({ scope: 'all', enabled: false });
});

test('E4 엣지 설정 pull(가짜 중앙) — 보낸 칸만 적용 · 같은 값은 쓰지 않음 · 503 은 직전 유지 · OSSCAN_LOCAL=1 은 받지 않음', async () => {
  config.agent.centralUrl = `http://127.0.0.1:${fakePort}`;
  pull._resetOsScanConfigPullForTest();
  osScanner.saveOsScanSettings({ enabled: false, intervalMin: 720, maxVms: 200, rescanDays: 30, concurrency: 4, scope: 'all' });
  fakeReply = { status: 200, body: { ok: true, settings: { enabled: true, intervalMin: 60, maxVms: 50 } } };
  let r = await pull.pullOsScanConfigNow();
  assert.deepEqual([r.ok, r.applied], [true, true], JSON.stringify(r));
  let s = osScanner.loadOsScanSettings();
  assert.deepEqual([s.enabled, s.intervalMin, s.maxVms, s.rescanDays, s.concurrency], [true, 60, 50, 30, 4], '보내지 않은 칸을 바꿨다');
  assert.equal(fakeGot.at(-1).headers['x-central-token'], 'ctok-371');
  r = await pull.pullOsScanConfigNow();
  assert.equal(r.applied, false, '같은 값을 다시 썼다');
  fakeReply = { status: 503, body: { ok: false, reason: 'settingsUnreadable' } };
  r = await pull.pullOsScanConfigNow();
  assert.equal(r.ok, false);
  s = osScanner.loadOsScanSettings();
  assert.equal(s.enabled, true, '503 에 직전 설정을 버렸다');
  assert.equal(pull.osScanConfigPullStatus().last.ok, false);
  process.env.OSSCAN_LOCAL = '1';
  try { assert.equal((await pull.pullOsScanConfigNow()).ok, false); assert.equal(pull.osScanConfigPullStatus().enabled, false); } finally { delete process.env.OSSCAN_LOCAL; }
});

test('E5 엣지 push(가짜 중앙) — gzip · 300개 청크 · 청크 0 에 상태와 판 · 이름 · 위치 칸 없음 · 413 은 상태에 · 틱은 바뀐 것이 있을 때만', async () => {
  config.agent.centralUrl = `http://127.0.0.1:${fakePort}`;
  push._resetOsScanPushForTest();
  const many = Array.from({ length: 301 }, (_, i) => vm('vc-site1', 1000 + i)); const late = vm('vc-site1', 5000);
  const snap0 = store.snapshot;
  store.snapshot = { ...snap0, vms: [...(snap0?.vms || []), ...many, late] };   // 지금 인벤토리에 있는 VM 의 결과만 보낸다(디버깅 4회차)
  for (const v of many) osStore.upsertOs(v, { os: 'Rocky Linux 9.4 (Blue Onyx)', osId: 'rocky', osVersion: '9.4', family: '', kernel: '' });
  osStore.upsertOs(vm('vc-site1', 4999), { os: 'CentOS Linux 7 (Core)', osId: 'centos', osVersion: '7', family: '', kernel: '' });   // 지워진 VM — 저장소에는 남아 있어도 보내지 않는다
  fakeReply = { status: 200, body: { ok: true } };
  const before = fakeGot.length;
  const r = await push.pushOsScanNow();
  assert.equal(r.ok, true, JSON.stringify(r));
  const sent = fakeGot.slice(before).filter((g) => g.url.startsWith('/api/central/os-scan'));
  assert.ok(sent.length >= 2, '300개를 넘는 결과를 청크로 나누지 않았다');
  assert.ok(sent.every((g) => g.headers['content-encoding'] === 'gzip'));
  assert.ok(sent[0].body.status && typeof sent[0].body.status.enabled === 'boolean' && sent[0].body.status.version, '청크 0 에 상태 · 판이 없다');
  assert.equal(sent[1].body.status, undefined);
  const one = sent[0].body.records[0];
  assert.ok(one.vmId && one.vcenterId && one.os && Number.isFinite(one.at));
  assert.equal(one.vmName, undefined); assert.equal(one.host, undefined);
  const total = sent.reduce((a, g) => a + g.body.records.length, 0);
  assert.ok(total >= 301); assert.equal(total, osStore.guestRecordsAll(store.get()).length);
  assert.equal(osStore.guestRecordsAll().length - total, 1, '보내지 않은 것은 지워진 VM 하나 — 저장소에서 지우지는 않는다');
  assert.ok(!sent.some((g) => g.body.records.some((x) => x.vmId === 'vc-site1:vm-4999')), '지워진 VM 의 결과를 보냈다');
  // 바뀐 것이 없으면 틱은 보내지 않는다 · 바뀌면 보낸다
  assert.equal(push.osScanPushTick(), null);
  osStore.upsertOs(late, { os: 'Rocky Linux 9.5', osId: 'rocky', osVersion: '9.5', family: '', kernel: '' });
  const p = push.osScanPushTick();
  assert.ok(p && typeof p.then === 'function', '바뀐 결과가 있는데 보내지 않았다');
  await p;
  // 413 — 재시도 대상이 아니다 · 상태에 남는다(무음 실패 금지)
  fakeReply = { status: 413, body: { ok: false } };
  const r3 = await push.pushOsScanNow();
  assert.equal(r3.ok, false);
  assert.match(push.osScanPushStatus().last.error, /413/);
  // 레코드 0건이어도 상태를 올린다(꺼진 엣지가 '받은 적 없음' 으로 보이지 않게)
  fakeReply = { status: 200, body: { ok: true } };
  for (const x of osStore.guestRecordsAll()) osStore.pruneMissing({ vcenters: [{ id: 'vc-site1', status: 'connected' }], vms: [] }, { registryIds: ['vc-site1'] }) && x;
  const n0 = fakeGot.length;
  const r4 = await push.pushOsScanNow();
  assert.equal(r4.ok, true);
  assert.equal(fakeGot.length - n0, 1, '0건이면 상태 청크 하나');
  assert.ok(fakeGot.at(-1).body.status);
  store.snapshot = snap0;
});

test('E6 보고 없는 엣지 — 위임 vCenter 의 인벤토리를 올리는 엣지(인벤토리 소유 · 대소문자 무시) 중 결과를 보낸 적 없는 곳 · 소유 엣지가 없는 위임 vCenter 는 따로 · direct 는 빼고', () => {
  edge._resetOsScanEdgeForTest();
  edge.receiveOsScanChunk({ agent: 'Edge-371', body: { chunk: 0, records: [] }, snap: { vms: [] }, denied: () => false });
  const reg = [
    { id: 'vc-site1', collectMode: 'site' }, { id: 'vc-site2', collectMode: 'site' }, { id: 'vc-site3', collectMode: 'site' },
    { id: 'vc-site4', collectMode: 'site' }, { id: 'vc-direct' },
    { id: 'vc-off', collectMode: 'site', enabled: false }, { id: 'vc-mnt', collectMode: 'site', maintenance: true },   // 꺼 둠 · 점검 중 — 조치를 권하지 않는다(반증 D 3회차 C1)
  ];
  const inv = [{ vcenterId: 'vc-site1', agent: 'edge-371' }, { vcenterId: 'vc-site2', agent: 'edge-other' }, { vcenterId: 'vc-site3', agent: 'EDGE-OTHER' }, { vcenterId: 'vc-direct', agent: 'x' }];
  assert.deepEqual(edge.osScanEdgeMissing(reg, inv), [{ agent: '', vcenters: ['vc-site4'] }, { agent: 'edge-other', vcenters: ['vc-site2', 'vc-site3'] }]);
  assert.deepEqual(edge.osScanEdgeMissing(null, inv), []);
});

test('E7 5축 D · 반증 2회차 A1 — 다른 엣지가 인벤토리를 올리는 vCenter 는 공유 토큰이어도 거부(사유 owner) · 데모 vCenter(스냅샷 표지) 거부(mock) · 시계가 앞선 엣지의 같은 결과는 다시 쓰지 않음 · 상한 초과 · 버린 수', async () => {
  const a = vm('vc-site1', 71); const o = vm('vc-site2', 71); const m = vm('vc-site1m', 1);
  // 실제 등록부 모양(remoteAgent 칸이 없다 — 등록부 normalize 가 버린다) · 소유는 인벤토리 push 가 정한다
  fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [
    { id: 'vc-site1', name: 'Site1', host: 'https://10.0.0.1', collectMode: 'site' },
    { id: 'vc-site2', name: 'Site2', host: 'https://10.0.0.2', collectMode: 'site' },
    { id: 'vc-site1m', name: 'SiteM', host: 'https://10.0.0.4', collectMode: 'site' },
    { id: 'vc-direct', name: 'Direct', host: 'https://10.0.0.3' },
  ] }));
  const { _resetVcModesForTest } = await import('../src/routes/central.js');
  const inv = await import('../src/central/inventory.js');
  _resetVcModesForTest();
  inv.setInventory('vc-site1', { hosts: [], vms: [] }, 'Edge-371', Date.now());
  inv.setInventory('vc-site2', { hosts: [], vms: [] }, 'edge-other', Date.now());
  store.snapshot = { source: 'live', vcenters: [{ id: 'vc-site1', status: 'connected' }, { id: 'vc-site2', status: 'connected' }, { id: 'vc-site1m', name: 'SiteM', status: 'connected', mock: true }], vms: [a, o, m], hosts: [] };
  edge._resetOsScanEdgeForTest();
  const r = await postCentral({ agent: 'edge-371', chunk: 0, records: [rec(a), rec(o), rec(m), { vmId: 'x'.repeat(301), vcenterId: 'vc-site1', at: Date.now() - 1 }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.rejected.sort(), ['vc-site1m', 'vc-site2'], '남의 vCenter · 데모 vCenter 의 결과를 받았다(공유 토큰)');
  assert.deepEqual(r.body.rejectedWhy, { 'vc-site2': 'owner', 'vc-site1m': 'mock' });
  assert.equal(r.body.invalid, 1, '형식이 틀려 버린 레코드를 세지 않았다');
  assert.equal(r.body.kept, 1, '자기 vCenter(소유 이름 대소문자 다름)의 결과를 받지 않았다');
  assert.equal(osStore.getScanInfo(o.id), null);
  // 시계가 앞선 엣지 — 같은 원본을 다시 보내면 same · 열쇠는 정제한 수만(원본 글자가 커도 열쇠는 짧다)
  const fut = rec(a, { at: Date.now() + 5 * H, okAt: Date.now() + 5 * H, os: 'Rocky Linux 9.5', osVersion: '9.5' });
  const r1 = await postCentral({ agent: 'edge-371', chunk: 1, records: [fut] });
  assert.deepEqual([r1.body.kept, r1.body.clamped], [1, 1]);
  const g0 = osStore.osStoreGen();
  const r2 = await postCentral({ agent: 'edge-371', chunk: 1, records: [{ ...fut, errorAt: 'x'.repeat(10_000) }] });
  assert.deepEqual([r2.body.kept, r2.body.same], [0, 1], '시계가 앞선 엣지의 같은 결과를 다시 썼다');
  assert.equal(osStore.osStoreGen(), g0);
  // 정리로 지워진 뒤 같은 원본이 오면 되살린다(반증 D 2회차 B4)
  osStore.pruneMissing({ vcenters: [{ id: 'vc-site1', status: 'connected' }], vms: [] }, { registryIds: ['vc-site1', 'vc-site2', 'vc-site1m', 'vc-direct'] });
  assert.equal(osStore.getScanInfo(a.id), null, '시험 준비 — 정리됐어야 한다');
  const r3 = await postCentral({ agent: 'edge-371', chunk: 1, records: [fut] });
  assert.equal(r3.body.kept, 1, '정리된 기록을 같은 원본이라고 건너뛰었다');
  const many = Array.from({ length: 5003 }, () => rec({ id: 'vc-site1:none', vcenterId: 'vc-site1' }));
  const r4 = await postCentral({ agent: 'edge-371', chunk: 1, records: many });
  assert.equal(r4.body.overLimit, 3);
});

test('E8 5축 D M1 — Tools 로 확인돼 다시 조회하지 않는 VM 의 결과도 지금 스냅샷의 설정값 · 이름으로 불일치를 다시 본다', () => {
  const v = vm('vc-site1', 81, { guestOS: 'CentOS 7 (64-bit)', name: 'web01' });
  osStore.upsertOs(v, { os: 'Rocky Linux 9.4 (Blue Onyx)', osId: 'rocky', osVersion: '9.4', family: '', kernel: '' });
  assert.equal(osStore.getOsResults().find((r) => r.vmId === v.id).mismatch, true);
  const snap = { vcenters: [{ id: 'vc-site1' }], vms: [{ ...v, guestOS: 'Rocky Linux (64-bit)', name: 'web01-new' }] };
  const row = osStore.getOsResults({ snap }).find((r) => r.vmId === v.id);
  assert.deepEqual([row.mismatch, row.esxiGuestOS, row.vmName], [false, 'Rocky Linux (64-bit)', 'web01-new'], '저장된 옛 설정값 · 이름으로 불일치를 말했다');
  assert.equal(osStore.getOsResults({ snap, mismatch: true }).some((r) => r.vmId === v.id), false);
  const before = osStore.osSummary(null).mismatches;
  assert.equal(osStore.osSummary(null, snap).mismatches, before - 1, '요약의 불일치 수가 지금 설정값을 보지 않는다');
});

test('E9 5축 D L5 · L7 — 엣지는 중앙이 반영하지 않은 수를 상태에 싣고, 전체 전송 주기를 상태로 알린다', async () => {
  config.agent.centralUrl = `http://127.0.0.1:${fakePort}`;
  push._resetOsScanPushForTest();
  osStore.upsertOs(vm('vc-site1', 9001), { os: 'Rocky Linux 9.4', osId: 'rocky', osVersion: '9.4', family: '', kernel: '' });
  fakeReply = { status: 200, body: { ok: true, kept: 1, same: 2, unknownVm: 3, clamped: 4, overLimit: 0, rejected: [] } };
  const before = fakeGot.length;
  const r = await push.pushOsScanNow();
  assert.equal(r.ok, true);
  assert.deepEqual(push.osScanPushStatus().last.central, { kept: 1 * r.chunks, same: 2 * r.chunks, unknownVm: 3 * r.chunks, clamped: 4 * r.chunks, overLimit: 0 });
  assert.ok(Number.isFinite(fakeGot[before].body.status.fullMs) && fakeGot[before].body.status.fullMs > 0, '전체 전송 주기를 싣지 않았다');
  assert.equal(edge.sanitizeOsScanEdgeStatus({ fullMs: 99 * 86_400_000 }).fullMs, 7 * 86_400_000, '상한 없이 받았다');
});

test('E10 반증 D — 엣지 상태 수 상한(B2) · 긴 id 는 버림(B8) · 거부 id 는 64자(B3) · 가장 오래 소식 없는 엣지부터 밀어냄(B4) · 엣지 설정을 못 읽으면 pull 이 그 사실을 말함(B5)', async () => {
  const st = edge.sanitizeOsScanEdgeStatus({ intervalMin: 1e300, lastFound: 1e300, lastToolsCovered: 5, auth: { vcStopped: 1e300, vmStopped: 3 } });
  assert.deepEqual([st.intervalMin, st.lastFound, st.lastToolsCovered, st.auth.vcStopped, st.auth.vmStopped], [null, null, 5, 0, 3]);
  assert.equal(edge.sanitizeOsScanRecord({ vmId: 'x'.repeat(301), vcenterId: 'vc-site1', at: Date.now() - 1 }).rec, null, '긴 id 를 잘라 받았다');
  edge._resetOsScanEdgeForTest();
  const long = 'v'.repeat(150);
  const r = edge.receiveOsScanChunk({ agent: 'edge-x', body: { chunk: 0, records: [{ vmId: 'a', vcenterId: long, at: Date.now() - 1 }] }, snap: { vms: [], vcenters: [] }, denied: () => true });
  assert.equal(r.rejected[0].length, 64);
  // 256 개 상한 — 매번 보고하는 엣지는 남는다
  edge._resetOsScanEdgeForTest();
  const send = (a) => edge.receiveOsScanChunk({ agent: a, body: { chunk: 0, records: [] }, snap: { vms: [] }, denied: () => false });
  send('edge-a');
  for (let i = 0; i < 255; i += 1) send(`fake-${i}`);   // 상한(256)까지 채운다 — edge-a 가 가장 먼저 들어왔다
  send('edge-a');                                       // edge-a 가 다시 보고(가장 최근)
  send('fake-new');                                     // 하나 더 — 가장 오래 소식 없는 fake-0 이 밀려나야 한다
  assert.ok(edge.osScanEdgeList().some((e) => e.agent === 'edge-a'), '방금 보고한 정상 엣지를 밀어냈다(처음 들어온 순서로 밀어냄)');
  assert.ok(!edge.osScanEdgeList().some((e) => e.agent === 'fake-0'));
  assert.ok(edge.osScanEdgeList().length <= 256);
  // B5 — 엣지 자기 설정 파일을 못 읽는 중(폴더로 바꿔 EISDIR)
  config.agent.centralUrl = `http://127.0.0.1:${fakePort}`;
  pull._resetOsScanConfigPullForTest();
  fakeReply = { status: 200, body: { ok: true, settings: { enabled: true, intervalMin: 61 } } };
  const F = path.join(DIR, 'os-scan.json');
  const keep = fs.existsSync(F) ? fs.readFileSync(F) : null;
  fs.rmSync(F, { force: true }); fs.mkdirSync(F);
  osScanner._resetOsScanSettingsCacheForTest();
  try {
    const p = await pull.pullOsScanConfigNow();
    assert.equal(p.ok, false, '설정 파일을 못 읽는데 정상으로 보였다');
    assert.match(p.error, /읽지 못해/);
  } finally { fs.rmSync(F, { recursive: true, force: true }); if (keep) fs.writeFileSync(F, keep); osScanner._resetOsScanSettingsCacheForTest(); }
});

test('E11 반증 D 2회차 B5 — push 를 끈 엣지는 중앙 배포값으로 켜 둔 주기 조회를 거둬들인다 · 이 엣지에서 직접 저장한 값은 그대로', async () => {
  osScanner._resetOsScanSettingsCacheForTest();
  config.agent.centralUrl = `http://127.0.0.1:${fakePort}`;
  config.agent.pushOsScan = true;
  pull._resetOsScanConfigPullForTest();
  osScanner.saveOsScanSettings({ enabled: false });
  fakeReply = { status: 200, body: { ok: true, settings: { enabled: true, intervalMin: 30 } } };
  const pr = await pull.pullOsScanConfigNow();
  assert.equal(osScanner.loadOsScanSettings().enabled, true, JSON.stringify(pr));
  assert.equal(osScanner.loadOsScanSettings().centralManaged, true);
  config.agent.pushOsScan = false;
  try {
    pull.startOsScanConfigPull();
    assert.equal(osScanner.loadOsScanSettings().enabled, false, 'push 를 끈 엣지가 중앙 배포값으로 계속 조회한다');
    // 중앙 배포값을 받은 뒤 이 엣지에서 직접 저장하면 로컬 값이다 — push 를 꺼도 거둬들이지 않는다
    config.agent.pushOsScan = true;
    fakeReply = { status: 200, body: { ok: true, settings: { enabled: true, intervalMin: 45 } } };
    await pull.pullOsScanConfigNow();
    assert.equal(osScanner.loadOsScanSettings().centralManaged, true);
    // 반증 D 3회차 B1: 스캔 기록 쓰기(데모 경로 — 같은 write({ ...rawSettings(), … }))가 중앙 배포값 표지를 지우지 않는다
    const rt = await import('../src/runtime-settings.js');
    const setMode = (m) => (rt.setDataSource ? rt.setDataSource(m) : rt.saveRuntimeSettings?.({ dataSource: m }));
    const prevSnap = store.snapshot;
    try {
      setMode('mock');
      store.snapshot = { source: 'mock', vcenters: [{ id: 'vc-demo', status: 'connected' }], vms: [], hosts: [] };
      const sr = await osScanner.runOsScanNow('vc-demo');
      assert.equal(sr.ok, true, JSON.stringify(sr));
    } finally { store.snapshot = prevSnap; setMode('live'); }
    assert.equal(osScanner.loadOsScanSettings().centralManaged, true, '스캔 기록 쓰기가 중앙 배포값 표지를 지웠다');
    osScanner.saveOsScanSettings({ enabled: true, intervalMin: 50 });
    assert.equal(osScanner.loadOsScanSettings().centralManaged, false, '직접 저장했는데 중앙 배포값 표지가 남았다');
    config.agent.pushOsScan = false;
    pull.startOsScanConfigPull();
    assert.equal(osScanner.loadOsScanSettings().enabled, true, '이 엣지에서 직접 켠 값을 껐다');
  } finally { config.agent.pushOsScan = true; osScanner.saveOsScanSettings({ enabled: false }); }
});

test('E12 반증 D 3회차 B2 — 거부 사유 표는 청크를 거듭해도 50개까지', () => {
  edge._resetOsScanEdgeForTest();
  for (let c = 0; c < 30; c += 1) {
    const recs = Array.from({ length: 10 }, (_, i) => ({ vmId: `v${c}-${i}`, vcenterId: `vc-r${c}-${i}`, at: Date.now() - 1 }));
    edge.receiveOsScanChunk({ agent: 'edge-w', body: { chunk: c === 0 ? 0 : c, records: recs }, snap: { vms: [] }, denied: () => 'site' });
  }
  const e = edge.osScanEdgeList().find((x) => x.agent === 'edge-w');
  assert.ok(Object.keys(e.rejectedWhy).length <= 50, `사유 표가 ${Object.keys(e.rejectedWhy).length}개로 커졌다`);
  assert.ok(e.rejected.length <= 50);
  // 4회차: 숫자 모양 id 가 섞여도 rejected 와 사유 표가 같은 50개(객체 열쇠 정렬에 휘둘리지 않게)
  edge._resetOsScanEdgeForTest();
  for (let c = 0; c < 3; c += 1) {
    const recs = Array.from({ length: 30 }, (_, i) => ({ vmId: `n${c}-${i}`, vcenterId: c === 2 ? String(100 + i) : `vc-${c}-${i}`, at: Date.now() - 1 }));
    edge.receiveOsScanChunk({ agent: 'edge-n', body: { chunk: c, records: recs }, snap: { vms: [] }, denied: () => 'owner' });
  }
  const n = edge.osScanEdgeList().find((x) => x.agent === 'edge-n');
  assert.equal(n.rejected.length, 50);
  assert.deepEqual(n.rejected.filter((id) => n.rejectedWhy[id] !== 'owner'), [], '사유가 빠진 거부 id 가 있다');
});


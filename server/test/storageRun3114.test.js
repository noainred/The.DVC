import './_isolateConfig.js';
/**
 * test/storageRun3114.test.js — 스토리지 '바로 수집'(v3.114 — 메인 → 엣지 storage-run).
 *
 * 사용자 신고(2026-12-21): "스토리지 현황에서 아이실론 노드의 패스워드가 변경되었을 때 수정 메뉴로 고쳐도 업데이트가 안 된다 ·
 *   수집 버튼을 눌러도 반응이 없다 · 엣지에 연결된 스토리지들" + "다음 수집주기까지 기다리지 않고 바로 수집하는 기능".
 *
 * 순수 헬퍼만 고정하면 v2.566(push 진입 함수가 첫 줄에서 죽었는데 시험은 통과) 같은 결함을 놓친다 — 여기서는 한 프로세스가
 *   · 중앙(실제 centralRouter — /storage-config 가 새 비밀번호 · 요청을 내려준다)과
 *   · 엣지(실제 collectorRouter — /storage-run 이 그 pull 을 지금 돌린다)를 함께 맡고
 *   · 화면 API(실제 api 라우터)의 저장 · 수집 · 전체 새로고침을 불러 엣지까지 실제로 닿는 것을 본다.
 * 장비 주소는 루프백의 닫힌 포트(수집은 곧바로 실패한다 — 시험 주제는 '엣지가 새 설정을 지금 받아 수집을 시작했는가' 다).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 가짜 아이실론(HTTPS — 자체서명 픽스처): 받은 Basic 비밀번호를 기록하고 delayMs 뒤 401. 반증 1(옛 비밀번호로 수집 중 새 비밀번호 저장)을 재현한다.
const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'rvI-tls');
const DEVICE = { delayMs: 0, auths: [] };
const devSrv = https.createServer({ key: fs.readFileSync(path.join(FX, 'self-a.key')), cert: fs.readFileSync(path.join(FX, 'self-a.crt')) }, (req, res) => {
  const pw = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString().split(':').slice(1).join(':');
  DEVICE.auths.push({ t: Date.now(), pw });
  setTimeout(() => { res.statusCode = 401; res.setHeader('content-type', 'application/json'); res.end('{"message":"unauthorized"}'); }, DEVICE.delayMs);
});
await new Promise((r) => devSrv.listen(0, '127.0.0.1', r));
process.env.STORAGE_ISILON_PORT = String(devSrv.address().port);
process.env.STORAGE_TLS_VERIFY = 'false';   // 가짜 장비 자체서명 — 명시적 예외(모듈 로드 때 읽는다)
process.env.STORAGE_HTTP_TIMEOUT_MS = '8000';

process.env.DATA_SOURCE = 'live';
process.env.SSRF_ALLOW_LOOPBACK = 'true';
process.env.CENTRAL_TOKEN = 'ctok-3114';
process.env.COLLECTOR_TOKEN = 'coltok-3114';   // 같은 프로세스가 엣지의 collector 라우트도 맡는다

const closers = [() => new Promise((r) => { devSrv.closeAllConnections?.(); devSrv.close(() => r()); })];
after(async () => { for (const c of closers.reverse()) { try { await c(); } catch { /* */ } } });

const express = (await import('express')).default;
const { config } = await import('../src/config.js');
const reg = await import('../src/storage/registry.js');
const creg = await import('../src/collector/registry.js');
const CR = await import('../src/storage/collectRequests.js');
const RM = await import('../src/central/storageRemote.js');
const EO = await import('../src/storage/edgeOps.js');
const pull = await import('../src/agent/storageConfigPull.js');
const { EDGE_PULL_KINDS } = await import('../src/central/edgePull.js');
const SM = await import('../src/routes/api/storageMon.js');
const PL = await import('../src/storage/poller.js');

const listen = (app) => new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const closeOf = (s) => () => new Promise((r) => { s.closeAllConnections?.(); s.close(() => r()); });

// 중앙
const { centralRouter } = await import('../src/routes/central.js');
const capp = express();
capp.use(express.json({ limit: '16mb' }));
capp.use('/api/central', centralRouter);
const cs = await listen(capp);
closers.push(closeOf(cs));
// 엣지(collector 라우트 — 전역 파서 없이, 운영처럼 collector 가 먼저 mount)
const { collectorRouter } = await import('../src/routes/collector.js');
const eapp = express();
eapp.use('/api/collector', collectorRouter);
eapp.use('/api', (_req, res) => res.status(401).json({ error: 'unauthorized' }));   // 경로 없음 → 사용자 인증(401)
// eslint-disable-next-line no-unused-vars
eapp.use((err, _req, res, _next) => res.status(err?.status || 500).json({ ok: false, error: String(err?.type || 'error') }));   // 운영의 오류 처리기 자리(413 스택을 시험 출력에 찍지 않게)
const es = await listen(eapp);
closers.push(closeOf(es));
// 구버전 엣지(경로 없음 → 401)
const oapp = express(); oapp.use((_req, res) => res.status(401).json({ error: 'unauthorized' }));
const os2 = await listen(oapp);
closers.push(closeOf(os2));
const EDGE = `http://127.0.0.1:${es.address().port}`;

assert.equal(creg.addCollector({ id: 'edge-a', name: 'edge-a', url: EDGE, token: 'coltok-3114' }).ok, true);
assert.equal(creg.addCollector({ id: 'edge-old', name: 'edge-old', url: `http://127.0.0.1:${os2.address().port}`, token: 'coltok-3114' }).ok, true);
assert.equal(creg.addCollector({ id: 'edge-down', name: 'edge-down', url: 'http://127.0.0.1:1', token: 'coltok-3114' }).ok, true);

async function call(user, method, url, body) {
  const { api } = await import('../src/routes/api.js');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api', api);
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => res.status(500).json({ error: String(err?.message || err) }));
  const srv = await listen(app);
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* */ }
    return { status: res.status, body: json, text };
  } finally { srv.closeAllConnections?.(); srv.close(); }
}
const ADMIN = { username: 'root', role: 'admin', superAdmin: true, scope: {} };

/** 엣지 역할을 켠 채로 fn 을 돌린다(이 프로세스의 config.agent 가 엣지 설정이다). 콘솔 경고는 시험 출력에서 뺀다. */
async function asEdge(fn) {
  const keep = { ...config.agent };
  const qw = console.warn; const ql = console.log;
  console.warn = () => {}; console.log = () => {};
  try {
    config.agent.centralUrl = `http://127.0.0.1:${cs.address().port}`;
    config.agent.centralToken = 'ctok-3114';
    config.agent.name = 'edge-a';
    return await fn();
  } finally {
    await pull.storageCollectJobSettled();
    console.warn = qw; console.log = ql;
    Object.assign(config.agent, keep);
  }
}

const DEV = { type: 'isilon', name: 'PL-ISI-01', host: '127.0.0.1', username: 'root', agent: 'edge-a', datacenterId: '' };
/** 가짜 장비는 127.0.0.1 하나에서만 듣는다 — 같은 host · 타입 중복 등록 거부를 피해 앞 시험의 장비를 치운다. */
const freeLoopback = () => { for (const d of reg.listDevices().filter((x) => x.host === '127.0.0.1')) reg.deleteDevice(d.id); };

test('① 비밀번호 수정 저장 → 그 엣지가 새 설정을 **지금** 받아 수집을 시작한다(다음 설정 pull 을 기다리지 않는다)', async () => {
  const d0 = reg.saveDevice({ ...DEV, password: 'old-pw' });
  await asEdge(async () => {
    // 엣지가 옛 비밀번호를 이미 받아 둔 상태(주기 pull 1회)
    const first = await pull.pullStorageConfigNow();
    assert.equal(first.ok, true, JSON.stringify(first));
    const before = pull.storageConfigPullStatus().at;

    const r = await call(ADMIN, 'POST', '/tools/storage/devices', { id: d0.id, ...DEV, password: 'new-pw' });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.device.password, undefined, '응답에 비밀번호를 싣지 않는다');
    assert.ok(!('changedSecrets' in r.body.device), '비밀 키 목록도 응답에 싣지 않는다(v3.111)');
    const ac = r.body.autoCollect;
    assert.ok(ac, '자격증명을 바꾼 수정은 바로 수집한다(사용자 선택 — 자격증명 바뀔 때만 자동)');
    assert.equal(ac.mode, 'edge');
    assert.deepEqual(ac.why, ['password']);
    assert.equal(ac.nudge.ok, true, JSON.stringify(ac));
    assert.equal(ac.nudge.applied, true, '엣지가 바뀐 장비 설정(새 비밀번호)을 지금 적용했다');
    assert.ok(ac.nudge.collectRequested >= 1, '그 pull 이 이 장비의 수집 요청을 가져갔다');
    assert.ok(['taken', null].includes(ac.requestState), `엣지가 요청을 가져갔다(또는 결과가 이미 왔다): ${ac.requestState}`);
    assert.match(ac.text, /바로 전달했/);
    assert.doesNotMatch(ac.text, /new-pw|old-pw/, '문구에 비밀을 싣지 않는다');
    const st = pull.storageConfigPullStatus();
    assert.ok(st.at >= before && st.applied === true, '엣지 pull 이 저장 직후 실제로 돌았다');
    assert.equal(EO.storageEdgeOpsStatus().ok, true);
    // 엣지 쪽 등록부(이 프로세스는 같은 파일)에 새 비밀번호가 들어갔다
    assert.equal(reg.getDeviceWithSecret(d0.id).password, 'new-pw');
  });
  await pull.storageCollectJobSettled();
  const run = pull.storageConfigPullStatus().collectRun;
  assert.ok(run && run.requested >= 1, `엣지 '지금 수집' 작업이 이 장비를 수집했다: ${JSON.stringify(run)}`);
});

test('② 이름만 바꾼 저장 · 빈 비밀번호(유지) 저장은 수집하지 않는다 — 새 등록도 하지 않는다', async () => {
  const d = reg.saveDevice({ ...DEV, name: 'NAME-ONLY', host: '127.0.0.2', password: 'pw-1' });
  const r = await call(ADMIN, 'POST', '/tools/storage/devices', { id: d.id, ...DEV, name: 'NAME-ONLY-2', host: '127.0.0.2', password: '' });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.body.autoCollect, undefined, '자격증명이 그대로면 저장만 한다');
  assert.equal(CR.hasPendingRequest(d.id), false, '요청도 남기지 않는다');
  const n = await call(ADMIN, 'POST', '/tools/storage/devices', { ...DEV, name: 'NEW-ONE', host: '127.0.0.3', password: 'pw-2' });
  assert.equal(n.status, 201, n.text);
  assert.equal(n.body.autoCollect, undefined, '새 등록은 자동 수집 대상이 아니다(사용자 선택 범위 — 수정)');
});

test('③ 수집 버튼(엣지 장비) → 202 + 바로 전달 결과 · 거짓 "수집 완료" 없음', async () => {
  const d = reg.listDevices().find((x) => x.name === 'PL-ISI-01');
  await asEdge(async () => {
    const r = await call(ADMIN, 'POST', `/tools/storage/devices/${encodeURIComponent(d.id)}/collect`, {});
    assert.equal(r.status, 202, r.text);
    assert.equal(r.body.requested, true);
    assert.equal(r.body.nudge.ok, true, JSON.stringify(r.body));
    assert.match(r.body.reason, /엣지 ‘edge-a’ 에 바로 전달했/);
    assert.doesNotMatch(r.body.reason, /≤5분/, '옛 문구(다음 pull ≤5분)를 박지 않는다');
  });
});

test('④ 전체 새로고침 → 엣지마다 한 번 바로 전달(nudged · edgeText)', async () => {
  await asEdge(async () => {
    const r = await call(ADMIN, 'POST', '/tools/storage/collect-all', {});
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.ok, true);
    assert.ok(r.body.edge >= 1);
    const a = r.body.nudged.filter((x) => x.agent.toLowerCase() === 'edge-a');
    assert.equal(a.length, 1, '같은 엣지의 장비가 여럿이어도 알림은 하나');
    assert.equal(a[0].ok, true, JSON.stringify(a[0]));
    assert.match(r.body.edgeText, /곳에 바로 전달/);
  });
});

test('⑤ 전달 실패는 종류로 — 구버전(401) · 불통 · 미등록 · 엣지 pull 실패 · 토큰 틀림 403 · 큰 본문 413', async () => {
  const qw = console.warn; console.warn = () => {};
  try {
    assert.equal((await RM.nudgeStorageEdge('edge-old')).kind, 'old-version', '경로가 없는 구버전 엣지(401)는 토큰이 아니라 버전 문제다');
    assert.equal((await RM.nudgeStorageEdge('edge-down')).kind, 'unreachable');
    assert.equal((await RM.nudgeStorageEdge('edge-none')).kind, 'not-registered');
    // 엣지가 중앙 설정 pull 을 하지 않는 노드(CENTRAL_URL 없음) → 엣지 본문 ok:false → 'edge-pull' + 사유
    const keep = { ...config.agent };
    config.agent.centralUrl = ''; config.agent.centralToken = '';
    try {
      const n = await RM.nudgeStorageEdge('edge-a');
      assert.equal(n.ok, false);
      assert.equal(n.kind, 'edge-pull');
      assert.match(n.reason, /CENTRAL_URL/);
      assert.match(RM.edgeCollectText({ agent: 'edge-a', nudge: n, pull: { ms: 300_000, source: 'default' } }), /엣지 로그/);
    } finally { Object.assign(config.agent, keep); }
  } finally { console.warn = qw; }
  const bad = await fetch(`${EDGE}/api/collector/storage-run`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Collector-Token': 'wrong' }, body: '{}' });
  assert.equal(bad.status, 403, '토큰이 틀리면 엣지가 거부한다');
  const big = await fetch(`${EDGE}/api/collector/storage-run`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Collector-Token': 'coltok-3114' }, body: JSON.stringify({ pad: 'x'.repeat(8 * 1024) }) });
  assert.equal(big.status, 413, '본문은 쓰지 않으므로 4KB 상한(라우트 파서)');
});

test('⑥ 엣지: 다른 pull 이 진행 중이면 그것이 끝난 뒤 한 번 더 받는다(busy 는 실패가 아니다) · pull 실패는 사유째', async () => {
  await asEdge(async () => {
    const p1 = pull.pullStorageConfigNow();
    const n = await EO.edgeStorageNudge();
    const r1 = await p1;
    assert.equal(r1.ok, true);
    assert.equal(n.ok, true, JSON.stringify(n));
    assert.equal(EO.storageEdgeOpsStatus().waitedBusy, true, '겹친 pull 을 기다렸다');
    // 시한 안에 계속 busy 면 busy 로 돌려준다(가짜 pull)
    const b = await EO.edgeStorageNudge({ waitMs: 0, pull: async () => ({ ok: false, busy: true, reason: '이전 pull 진행 중(겹침 방지)' }) });
    assert.equal(b.ok, false); assert.equal(b.busy, true);
    // pull 실패(등록부 쓰기 실패 등)는 사유를 그대로 — 예전에는 엣지 콘솔에만 남았다
    const f = await EO.edgeStorageNudge({ pull: async () => ({ ok: false, reason: 'EACCES: storage-devices.json' }) });
    assert.equal(f.ok, false); assert.match(f.reason, /EACCES/);
  });
  // 가드의 busy 표지(겹친 호출)
  await asEdge(async () => {
    const p1 = pull.pullStorageConfigNow();
    const p2 = await pull.pullStorageConfigNow();
    await p1;
    assert.equal(p2.ok, false); assert.equal(p2.busy, true);
  });
});

test('⑦ 순수 — 자동 수집 판정 · 실패 문구 사전 · 화면 문구', () => {
  const prev = { id: 'x', type: 'isilon', host: '10.0.0.1', username: 'root', collectMethod: 'api' };
  const saved = { ...prev, enabled: true, hasPassword: true };
  assert.deepEqual(SM.autoCollectReasons(prev, { host: '10.0.0.1', username: 'root' }, saved, ['password']), ['password']);
  assert.deepEqual(SM.autoCollectReasons(prev, { host: '10.0.0.2', username: 'root' }, { ...saved, host: '10.0.0.2' }, []), ['access']);
  assert.deepEqual(SM.autoCollectReasons(prev, { host: '10.0.0.1', username: 'admin' }, { ...saved, username: 'admin' }, ['password']), ['password', 'access']);
  assert.deepEqual(SM.autoCollectReasons(prev, { host: '10.0.0.1', username: 'root', name: 'new name' }, saved, []), [], '이름만 바뀜');
  assert.deepEqual(SM.autoCollectReasons(null, {}, saved, ['password']), [], '새 등록');
  assert.deepEqual(SM.autoCollectReasons(prev, {}, { ...saved, enabled: false }, ['password']), [], '비활성 장비');
  assert.deepEqual(SM.autoCollectReasons(prev, { host: '10.0.0.2' }, { ...saved, host: '10.0.0.2', hasPassword: false }, []), [], '접속처를 바꾸고 비밀번호를 안 줬다(폐기됨) — 접속하지 않는다');

  const keys = Object.keys(RM.NUDGE_FAIL_TEXT).sort();
  assert.deepEqual(keys, [...EDGE_PULL_KINDS, 'edge-pull', 'edge-busy', 'demo-edge'].sort(), '실패 종류마다 사람이 할 일이 있다');

  const pullDef = { ms: 300_000, source: 'default' };
  assert.match(RM.edgeCollectText({ agent: 'e', nudge: { ok: true }, state: 'taken', pull: pullDef }), /바로 전달했습니다/);
  assert.match(RM.edgeCollectText({ agent: 'e', nudge: { ok: true }, state: null, pull: pullDef }), /결과가 이미 도착/);
  assert.match(RM.edgeCollectText({ agent: 'e', nudge: { ok: true, collectRequested: 1 }, state: 'pending', pull: pullDef, takeMax: 20 }), /AGENT_NAME/);
  assert.match(RM.edgeCollectText({ agent: 'e', nudge: { ok: true, collectRequested: 20 }, state: 'pending', pull: pullDef, takeMax: 20 }), /한 번에 20대/);
  assert.match(RM.edgeCollectText({ agent: 'e', nudge: { ok: false, kind: 'old-version' }, pull: pullDef }), /v3\.114\.0 이전 판.*기본 5분 간격/);
  assert.match(RM.pullWaitText({ ms: 120_000, source: 'central' }), /중앙 지정 2분 간격/);
  assert.equal(RM.pullWaitText(null), '엣지의 다음 설정 pull', '모르면 숫자를 지어내지 않는다');
  assert.equal(RM.edgeRefreshText({ edge: 0 }), '');
  const rt = RM.edgeRefreshText({ edge: 2, requested: 2, nudged: [{ agent: 'a', ok: true }, { agent: 'b', ok: false, kind: 'unreachable', pull: pullDef }], pull: pullDef });
  assert.match(rt, /2곳 중 1곳에 바로 전달.*b: 중앙에서 엣지 포탈에 닿지 않습니다 — 엣지의 다음 설정 pull\(기본 5분 간격\) 때 수집/);
  assert.doesNotMatch(rt, /^\s*·/, '반증 3: 앞 구분자 없음(화면이 붙인다 — 두 번 찍히던 결함)');
  // 반증 2: 전달은 됐지만 가져가지 않은 요청은 단건과 같은 판정으로 말한다(이름 불일치 · 차례)
  assert.match(RM.edgeRefreshText({ edge: 21, requested: 21, takeMax: 20, nudged: [{ agent: 'a', ok: true, collectRequested: 20, notTaken: 1, pull: pullDef }] }), /a: 1건 — 앞선 수집 요청이 많아.*한 번에 20대/);
  assert.match(RM.edgeRefreshText({ edge: 3, requested: 3, takeMax: 20, nudged: [{ agent: 'a', ok: true, collectRequested: 0, notTaken: 3, pull: pullDef }] }), /a: 3건 — 엣지가 이 요청을 가져가지 않았습니다.*AGENT_NAME/);
  assert.doesNotMatch(RM.edgeRefreshText({ edge: 3, requested: 3, takeMax: 20, nudged: [{ agent: 'a', ok: true, collectRequested: 0, notTaken: 3 }] }), /지금 수집 중/, '가져가지 않았는데 "수집 중" 이라고 하지 않는다');
  assert.match(RM.edgeRefreshText({ edge: 1, requested: 1, nudged: [{ agent: 'w', ok: false, waiting: true, kind: 'waiting' }] }), /응답을 기다리는 엣지 1곳\(w/);
  assert.doesNotMatch(RM.edgeRefreshText({ edge: 1, requested: 1, nudged: [{ agent: 'm', ok: false, kind: 'demo-edge', pull: pullDef }] }), /설정 pull.*때 수집/, '데모 엣지는 수집이 일어나지 않는다');
  assert.match(RM.edgeCollectText({ agent: 'm', nudge: { ok: false, kind: 'demo-edge' }, pull: pullDef }), /실제 수집은 일어나지 않습니다/);
  assert.match(RM.edgeCollectText({ agent: 'e', nudge: { ok: false, waiting: true }, pull: pullDef }), /알리는 중입니다/);
  assert.match(RM.edgeCollectText({ agent: 'e', nudge: { ok: true, collectRequested: 1, collectQueued: 0, collectAlready: 1 }, state: 'taken', pull: pullDef }), /같은 설정으로 이미 수집하는 중이라 그 결과로 대신/);
  assert.match(RM.edgeCollectText({ agent: 'e', nudge: { ok: false, kind: 'edge-busy' }, pull: pullDef }), /다른 설정 pull.*다음 설정 pull\(기본 5분 간격\) 때 수집됩니다/, '반증 A: busy 는 pull 실패로 말하지 않는다');
  // 응답 필드 고정 — 엣지 본문을 그대로 넘기지 않는다
  assert.deepEqual(Object.keys(RM.publicNudge({ ok: true, ms: 3, applied: true, collectRequested: 1, collectQueued: 1, collectAlready: 0, secret: 'x' })).sort(), ['applied', 'collectAlready', 'collectQueued', 'collectRequested', 'ms', 'ok']);
  assert.deepEqual(RM.publicNudge({ ok: false, waiting: true, kind: 'waiting', reason: 'x', ms: 5 }), { ok: false, waiting: true, kind: 'waiting', ms: 5 });
  assert.equal(SM.configPullOf('nobody').source, 'default');
});

test('⑧ 배선 — 엣지 로그 표 · 구조 점검 · 데이터 흐름이 새 경로를 안다', async () => {
  const fs = await import('node:fs');
  const read = (rel) => fs.readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
  assert.match(read('edgelog/spec.js'), /pull\.storageRemote[^\n]*storageEdgeOpsStatus/);
  assert.match(read('portalcheck/archScan.js'), /'collector:\/storage-run'/);
  assert.match(read('dataflow/build.js'), /storage-run/);
  assert.match(read('routes/collector.js'), /post\('\/storage-run', tokenFirst\('storage-run'\), express\.json\(\{ limit: '4kb' \}\)/);
});

test('⑨ 시한 산수 · 응답 상한 · busy 분류(반증 A · B · C)', async () => {
  // 엣지 쪽 예산(겹친 pull 대기 + pull 한 번) + WAN 여유 5초 ≤ 중앙 시한 — 넘기면 중앙은 '시한 초과' 인데 엣지는 그 뒤에 수집한다
  assert.ok(EO.EDGE_NUDGE_BUDGET_MS + 5_000 <= RM.NUDGE_TIMEOUT_MS, `엣지 ${EO.EDGE_NUDGE_BUDGET_MS}ms + 5초 > 중앙 ${RM.NUDGE_TIMEOUT_MS}ms`);
  assert.equal(EO.NUDGE_PULL.retries, 0, 'nudge 의 pull 은 재시도하지 않는다(예산 안에 한 번)');
  assert.ok(RM.NUDGE_REPLY_WAIT_MS < RM.NUDGE_TIMEOUT_MS, '화면 응답 상한은 전달 시한보다 짧다(그래야 의미가 있다)');
  const fs2 = await import('node:fs');
  const src = (rel) => fs2.readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
  assert.match(src('storage/edgeOps.js'), /pull = \(\) => pullStorageConfigNow\(NUDGE_PULL\)/, 'nudge 는 짧은 예산으로 pull 한다');
  assert.match(src('agent/storageConfigPull.js'), /resilientFetch\(url, \{ method: 'GET', headers: \{ 'X-Central-Token': config\.agent\.centralToken \}, timeoutMs, retries \}\)/, 'pull 이 넘겨받은 예산을 쓴다');
  // 응답 상한: 끝나지 않는 전달은 '알리는 중' 으로 먼저 답한다
  const t0 = Date.now();
  const w = await RM.nudgeWithin(new Promise(() => {}), 50);
  assert.equal(w.waiting, true); assert.ok(Date.now() - t0 < 2_000);
  const f = await RM.nudgeWithin(Promise.reject(new Error('boom')), 1_000);
  assert.equal(f.ok, false); assert.equal(f.kind, 'unreachable', '던지지 않는다');
  // 엣지 busy(겹친 pull 이 대기 상한을 넘김)는 'edge-pull'(설정 pull 실패)이 아니다
  const busyFetch = async () => new Response(JSON.stringify({ ok: false, busy: true, reason: '이전 pull 진행 중(겹침 방지)' }), { status: 200, headers: { 'content-type': 'application/json' } });
  const nb = await RM.nudgeStorageEdge('edge-a', { fetchImpl: busyFetch });
  assert.equal(nb.kind, 'edge-busy', JSON.stringify(nb));
  // 반증 3: 서버 문구는 구분자로 시작하지 않는다(화면이 ' · ' 를 붙인다 — 두 번 붙지 않게)
  const one = RM.edgeRefreshText({ edge: 1, requested: 1, takeMax: 20, nudged: [{ agent: 'a', ok: true, collectRequested: 1, notTaken: 0 }] });
  assert.ok(one && !/^\s*·/.test(one), one);
  // 반증 E: 저장 감사는 엣지 전달(최대 12초)을 기다리기 **전에** 남긴다 — 저장 라우트 안의 순서
  const mon = src('routes/api/storageMon.js');
  const iAudit = mon.indexOf("action: '스토리지 장비 저장'");
  const iNudge = mon.indexOf('await edgeCollectNow(', iAudit > 0 ? iAudit - 4000 : 0);
  assert.ok(iAudit > 0 && iNudge > iAudit, `감사(${iAudit}) 가 전달(${iNudge}) 보다 먼저`);
});

test('⑩ 반증 1 재현 — 엣지가 옛 비밀번호로 수집하는 도중 새 비밀번호를 저장하면, 끝난 뒤 새 비밀번호로 한 번 더 수집한다', async () => {
  const DEVS = { type: 'isilon', name: 'ISI-STALE', host: '127.0.0.1', username: 'root', agent: 'edge-a', datacenterId: '', collectMethod: 'api' };
  freeLoopback();
  const d0 = reg.saveDevice({ ...DEVS, password: 'old-10' });
  DEVICE.delayMs = 1500;
  try {
    await asEdge(async () => {
      assert.equal((await pull.pullStorageConfigNow()).ok, true);
      const n0 = DEVICE.auths.length;
      const c1 = await call(ADMIN, 'POST', `/tools/storage/devices/${encodeURIComponent(d0.id)}/collect`, {});
      assert.equal(c1.status, 202, c1.text);
      for (let i = 0; i < 100 && DEVICE.auths.length === n0; i++) await new Promise((r) => setTimeout(r, 20));
      assert.equal(DEVICE.auths.at(-1)?.pw, 'old-10', '엣지가 옛 비밀번호로 수집을 시작했다(장비 응답 대기 중)');
      // 같은 정보로 다시 누르면 새로 돌지 않는다(그 결과로 대신 — 세션 하나)
      const c2 = await call(ADMIN, 'POST', `/tools/storage/devices/${encodeURIComponent(d0.id)}/collect`, {});
      assert.equal(c2.body.nudge.collectQueued, 0, JSON.stringify(c2.body.nudge));
      assert.ok(c2.body.nudge.collectAlready >= 1);
      assert.match(c2.body.reason, /같은 설정으로 이미 수집하는 중/);
      // 그 사이 새 비밀번호 저장
      // '저장 뒤' 는 **순서**(그때까지 기록된 로그인 수)로 가른다 — 시각(ms)으로 가르면 옛 로그인과 기준 시각이 같은 ms 에 떨어질 때
      // 옛 로그인이 '저장 뒤' 로 세어진다(a.t >= tSave). ⑪ 이 CI 에서 ["old-11","new-11"] 로 실패한 원인이다(2026-12-22).
      const nSave = DEVICE.auths.length;
      const s = await call(ADMIN, 'POST', '/tools/storage/devices', { id: d0.id, ...DEVS, password: 'new-10' });
      assert.equal(s.status, 201, s.text);
      assert.equal(s.body.autoCollect.nudge.collectQueued, 1, `옛 정보로 도는 수집이면 끝난 뒤 한 번 더 돌도록 넣는다: ${JSON.stringify(s.body.autoCollect.nudge)}`);
      await pull.storageCollectJobSettled();
      const after = DEVICE.auths.slice(nSave).map((a) => a.pw);
      assert.deepEqual(after, ['new-10'], `저장 뒤 장비 로그인은 새 비밀번호로 정확히 한 번: ${JSON.stringify(after)}`);
      assert.equal(DEVICE.auths.slice(n0).filter((a) => a.pw === 'old-10').length, 1, '옛 비밀번호 로그인은 처음 한 번뿐(같은 정보 재클릭은 세션을 늘리지 않았다)');
    });
  } finally { DEVICE.delayMs = 0; }
});

test('⑪ 반증 1(중앙 변형) — 진행 중 수집이 옛 정보면 기다렸다 새 정보로 · 같은 정보면 그 결과로 대신(false)', async () => {
  const qw = console.warn; console.warn = () => {};
  const DEVC = { type: 'isilon', name: 'ISI-CENTRAL', host: '127.0.0.1', username: 'root', agent: '', datacenterId: '', collectMethod: 'api' };
  freeLoopback();
  const d0 = reg.saveDevice({ ...DEVC, password: 'old-11' });
  DEVICE.delayMs = 1000;
  try {
    // 같은 정보: 진행 중이면 false(세션 하나)
    const n0 = DEVICE.auths.length;
    const p1 = PL.collectDeviceNow(d0.id);
    for (let i = 0; i < 100 && DEVICE.auths.length === n0; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(await PL.collectDeviceNow(d0.id, { waitStaleMs: 10_000 }), false, '같은 정보면 기다리지 않고 그 결과로 대신');
    // 접속 키(자격 지문 · 주소)는 상태 응답에 실리지 않는다 — 처음 판이 항목 객체에 실어 '/tools/storage' poller.inFlight 로 새었다(audit2604b 가 잡음)
    const fl = PL.storagePollerStatus().inFlight;
    assert.equal(fl.length, 1);
    assert.deepEqual(Object.keys(fl[0]).sort(), ['at', 'id', 'name']);
    const page = await call(ADMIN, 'GET', '/tools/storage');
    const flAdmin = page.body.poller.inFlight.find((x) => x.id === d0.id);
    assert.ok(flAdmin, '관리자 화면에도 진행 중 항목은 있다');
    assert.deepEqual(Object.keys(flAdmin).sort(), ['at', 'id', 'name'], '관리자에게도 접속 키는 없다');
    assert.ok(PL.inFlightKeyOf(d0.id), '키는 안에서만 읽힌다');
    await p1;
    // 옛 정보로 진행 중 → 저장(화면 API) → 끝난 뒤 새 정보로
    const n1 = DEVICE.auths.length;
    const p2 = PL.collectDeviceNow(d0.id);
    for (let i = 0; i < 100 && DEVICE.auths.length === n1; i++) await new Promise((r) => setTimeout(r, 20));
    const nSave = DEVICE.auths.length; // 순서로 가른다(⑩ 의 설명) — 바로 위 루프가 옛 로그인을 본 직후라 같은 ms 가 실제로 난다
    const s = await call(ADMIN, 'POST', '/tools/storage/devices', { id: d0.id, ...DEVC, password: 'new-11' });
    assert.equal(s.status, 201, s.text);
    assert.equal(s.body.autoCollect.mode, 'central');
    await p2;
    for (let i = 0; i < 200 && !DEVICE.auths.slice(nSave).some((a) => a.pw === 'new-11'); i++) await new Promise((r) => setTimeout(r, 20));
    const after = DEVICE.auths.slice(nSave).map((a) => a.pw);
    assert.deepEqual(after, ['new-11'], `저장 뒤 로그인은 새 비밀번호로 한 번: ${JSON.stringify(after)}`);
    // 상한 안에 안 끝나면 false(세션을 겹쳐 열지 않는다)
    const p3 = PL.collectDeviceNow(d0.id);
    reg.saveDevice({ id: d0.id, ...DEVC, password: 'newer-11' });
    assert.equal(await PL.collectDeviceNow(d0.id, { waitStaleMs: 50 }), false);
    await p3;
  } finally { DEVICE.delayMs = 0; console.warn = qw; }
  // 키는 비밀을 연 레코드로 — 주기 수집이 넘기는 원본(봉인 값일 수 있다)으로 만들면 늘 '낡음' 이 된다
  const fs2 = await import('node:fs');
  assert.match(fs2.readFileSync(new URL('../src/storage/poller.js', import.meta.url), 'utf8'), /keyDev = getDeviceWithSecret\(dev\.id\) \|\| dev/);
});

/* ══════ 변이 검증에서 살아남은 셋(M13 · M16 · M9)을 잡는 시험 ══════ */

test('⑫ 엣지: 주기 수집(작업 밖)이 옛 비밀번호로 잡고 있으면 바로 수집 작업이 그 끝을 기다렸다 새 비밀번호로 돈다(waitStaleMs 를 넘긴다)', async () => {
  const DEVP = { type: 'isilon', name: 'ISI-PERIODIC', host: '127.0.0.1', username: 'root', agent: 'edge-a', datacenterId: '', collectMethod: 'api' };
  freeLoopback();
  const d0 = reg.saveDevice({ ...DEVP, password: 'old-12' });
  DEVICE.delayMs = 1200;
  try {
    await asEdge(async () => {
      assert.equal((await pull.pullStorageConfigNow()).ok, true);
      const n0 = DEVICE.auths.length;
      // ⑩ 과 달리 진행 중 수집이 엣지 '지금 수집' 작업이 아니다(주기 수집 자리) — 대기열은 그 id 를 '현재 작업' 으로 보지 않고 넣는다
      const periodic = PL.collectDeviceNow(d0.id, { flush: false }).catch(() => {});
      for (let i = 0; i < 100 && DEVICE.auths.length === n0; i++) await new Promise((r) => setTimeout(r, 20));
      assert.equal(DEVICE.auths.at(-1)?.pw, 'old-12');
      const nSave = DEVICE.auths.length; // 순서로 가른다(⑩ 의 설명)
      const s = await call(ADMIN, 'POST', '/tools/storage/devices', { id: d0.id, ...DEVP, password: 'new-12' });
      assert.equal(s.status, 201, s.text);
      assert.equal(s.body.autoCollect.nudge.collectQueued, 1, JSON.stringify(s.body.autoCollect.nudge));
      await periodic;
      await pull.storageCollectJobSettled();
      const after = DEVICE.auths.slice(nSave).map((a) => a.pw);
      assert.deepEqual(after, ['new-12'], `옛 수집이 끝난 뒤 새 비밀번호로 한 번: ${JSON.stringify(after)}`);
    });
  } finally { DEVICE.delayMs = 0; }
});

test('⑬ 기다리는 동안 비밀번호가 또 바뀌면 끝난 뒤 **가장 새** 비밀번호로 돈다(기다린 뒤 등록부를 다시 읽는다)', async () => {
  const qw = console.warn; console.warn = () => {};
  const DEVN = { type: 'isilon', name: 'ISI-NEWEST', host: '127.0.0.1', username: 'root', agent: '', datacenterId: '', collectMethod: 'api' };
  freeLoopback();
  const d0 = reg.saveDevice({ ...DEVN, password: 'old-13' });
  DEVICE.delayMs = 1000;
  try {
    const n0 = DEVICE.auths.length;
    const p = PL.collectDeviceNow(d0.id);
    for (let i = 0; i < 100 && DEVICE.auths.length === n0; i++) await new Promise((r) => setTimeout(r, 20));
    const nSave = DEVICE.auths.length; // 순서로 가른다(⑩ 의 설명)
    reg.saveDevice({ id: d0.id, ...DEVN, password: 'new-13' });
    const w = PL.collectDeviceNow(d0.id, { waitStaleMs: 10_000 });
    reg.saveDevice({ id: d0.id, ...DEVN, password: 'newest-13' });
    await p;
    assert.equal(await w, true);
    const after = DEVICE.auths.slice(nSave).map((a) => a.pw);
    assert.deepEqual(after, ['newest-13'], JSON.stringify(after));
    // 기다리는 동안 장비가 지워지면 수집하지 않는다(지운 장비에 로그인하거나 고아 스냅샷을 만들지 않는다)
    const n1 = DEVICE.auths.length;
    const p2 = PL.collectDeviceNow(d0.id);
    for (let i = 0; i < 100 && DEVICE.auths.length === n1; i++) await new Promise((r) => setTimeout(r, 20));
    reg.saveDevice({ id: d0.id, ...DEVN, password: 'gone-13' });
    const w2 = PL.collectDeviceNow(d0.id, { waitStaleMs: 10_000 });
    reg.deleteDevice(d0.id);
    await p2;
    await assert.rejects(w2, /장비를 찾을 수 없습니다/);
    assert.equal(DEVICE.auths.slice(n1).length, 1, `지운 뒤 로그인 없음: ${JSON.stringify(DEVICE.auths.slice(n1).map((x) => x.pw))}`);
  } finally { DEVICE.delayMs = 0; console.warn = qw; }
});

test('⑭ 전체 새로고침 — 엣지가 한 번에 다 가져가지 못한 요청(TAKE_MAX 초과)은 그 엣지 몫으로 따로 말한다(notTaken)', async () => {
  const made = [];
  for (let i = 1; i <= 21; i++) made.push(reg.saveDevice({ type: 'isilon', name: `ISI-MANY-${i}`, host: `127.0.1.${i}`, username: 'root', password: 'x', agent: 'edge-a', datacenterId: '', collectMethod: 'api' }));
  try {
    await asEdge(async () => {
      const r = await call(ADMIN, 'POST', '/tools/storage/collect-all', {});
      assert.equal(r.status, 200, r.text);
      const a = r.body.nudged.find((x) => x.agent.toLowerCase() === 'edge-a');
      assert.ok(a?.ok, JSON.stringify(a));
      assert.ok(a.notTaken >= 1, `21대 이상 요청 · 한 번에 20대 — 남은 요청이 있다: ${JSON.stringify(a)}`);
      assert.match(r.body.edgeText, /요청을 다 가져가지 않은 엣지 1곳/);
      assert.match(r.body.edgeText, /한 번에 20대/);
    });
  } finally { for (const d of made) { try { reg.deleteDevice(d.id); } catch { /* */ } } }
});

test('⑮ 중앙 장비 수집 버튼 — 수집이 끝났어도 장비 응답이 실패면 "수집 완료" 가 아니라 그 사유(Chromium 확인에서 드러남)', async () => {
  const qw = console.warn; console.warn = () => {};
  const DEVF = { type: 'isilon', name: 'ISI-FAIL', host: '127.0.0.1', username: 'root', agent: '', datacenterId: '', collectMethod: 'api' };
  freeLoopback();
  const d0 = reg.saveDevice({ ...DEVF, password: 'wrong-15' });
  try {
    const r = await call(ADMIN, 'POST', `/tools/storage/devices/${encodeURIComponent(d0.id)}/collect`, {});
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.failed, true, `가짜 장비는 401 — 실패로 알려야 한다: ${r.text}`);
    assert.match(r.body.reason, /^수집했지만 장비 응답이 실패했습니다 — ./);
    assert.ok(!r.body.reason.includes('wrong-15'), '비밀번호를 싣지 않는다');
  } finally { console.warn = qw; }
});

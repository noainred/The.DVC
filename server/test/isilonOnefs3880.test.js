/**
 * test/isilonOnefs3880.test.js — 아이실론 OneFS 내장 메뉴(v3.88.0 · 시안 docs/design/isilon-onefs).
 *
 * 순수 헬퍼만 고정하지 않는다(v2.566 교훈) — 가짜 OneFS HTTPS 서버를 띄우고 실제 api 라우터 · 실제 centralRouter · 실제 엣지 워커
 * (runOnefsOpWorkerOnce — 같은 프로세스가 잠시 엣지가 된다)를 부른다. 고정하는 것:
 *  ① 카탈로그 무결성(동작 → 탭 · 키 중복 · 위험 작업 목록 · 화면 카탈로그에 경로 · 본문 없음)
 *  ② 요청 조립(경로 인코딩 · '..' 거부 · 존 · 비밀 칸 · 일반 수정 범위 · 감사 한 줄에 비밀 없음)
 *  ③ 등록부 변경용 계정(분리 저장 · 응답 가림 · 주소 · 계정 이름이 바뀌면 비밀번호 폐기 · 엣지 배정에는 실린다)
 *  ④ 라우트(조회 = 조회용 계정 · 변경 = 변경용 계정만 · 없으면 409 · 이름 확인 · 슈퍼 관리자 · 범위 · 장비에 보내기 전 판정)
 *  ⑤ 위험 작업 OTP(인증 켜짐 — 입력 판정이 먼저 · OTP 미등록 403 · 장비에 안 보냄)
 *  ⑥ 엣지 대행(개별 토큰 · 자기 몫만 · 비밀은 secretArgs 로 인출 한 번 · 남의 회신 403 · 엣지가 카탈로그로 다시 조립)
 *  ⑦ 데모 합성(비밀 칸을 메모리 사본에 넣지 않는다)
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FX = path.join(HERE, 'fixtures', 'rvI-tls');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'onefs3880-'));
process.env.CONFIG_DIR = TMP;
process.env.DATA_SOURCE = 'live';
process.env.AUTH_ENABLED = 'false';
process.env.SSRF_ALLOW_LOOPBACK = 'true';
process.env.STORAGE_TLS_VERIFY = 'false';   // 가짜 장비 자체서명 — 명시적 예외(모듈 로드 때 읽는다)
process.env.CENTRAL_TOKEN = 'shared-token-onefs-3880-abcdefghijklmnop';
process.env.STORAGE_ONEFS_WRITE_TIMEOUT_MS = '1500';   // ⑧ 결과 모름 — 응답하지 않는 장비
fs.writeFileSync(path.join(TMP, 'users.json'), JSON.stringify({ users: [{ username: 'sa', role: 'super_admin' }, { username: 'adm', role: 'admin' }] }));

// ── 가짜 OneFS ──
const REQS = [];
const userOf = (req) => { const h = String(req.headers.authorization || ''); return h.startsWith('Basic ') ? Buffer.from(h.slice(6), 'base64').toString().split(':')[0] : ''; };
const fake = https.createServer({ key: fs.readFileSync(path.join(FX, 'self-a.key')), cert: fs.readFileSync(path.join(FX, 'self-a.crt')) }, (req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const u = new URL(req.url, 'https://x');
    const rec = { method: req.method, path: u.pathname, search: u.search, user: userOf(req), body: raw ? JSON.parse(raw) : null };
    REQS.push(rec);
    const send = (code, body) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(body === undefined ? '' : JSON.stringify(body)); };
    if (rec.user === 'badread') return send(401, { errors: [{ message: 'auth' }] });
    if (req.method === 'GET' && u.pathname === '/platform/1/protocols/smb/shares') return send(200, { shares: [{ id: 'design', name: 'design', path: '/ifs/data/design', permissions: [] }], total: 1 });
    if (req.method === 'GET' && u.pathname === '/platform/5/license/licenses') return send(404, { errors: [{ code: 'AEC_NOT_FOUND', message: 'Path not found' }] });
    if (req.method === 'GET' && u.pathname === '/platform/1/license/licenses') return send(200, { licenses: [{ name: 'SmartQuotas', status: 'Activated' }] });
    if (req.method === 'GET' && u.pathname === '/platform/1/protocols/smb/settings/global') return send(200, { settings: { server_string: 'PL cluster', enable_security_signatures: false } });
    if (req.method === 'POST' && u.pathname === '/platform/1/protocols/smb/shares') return send(201, { id: rec.body?.name });
    if (req.method === 'POST' && u.pathname === '/platform/1/auth/users') return send(201, { id: 'SID:1' });
    if (req.method === 'POST' && u.pathname === '/platform/1/job/jobs') return undefined;   // 응답하지 않는다(⑧)
    if (req.method === 'PUT' || req.method === 'DELETE') return send(204);
    return send(404, { errors: [{ code: 'AEC_NOT_FOUND', message: `no ${u.pathname}` }] });
  });
});
fake.keepAliveTimeout = 1;
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
process.env.STORAGE_ISILON_PORT = String(fake.address().port);

const { config } = await import('../src/config.js');
const M = await import('../src/onefs/menu.js');
const P = await import('../src/onefs/plan.js');
const E = await import('../src/onefs/edgeOps.js');
const D = await import('../src/onefs/demo.js');
const reg = await import('../src/storage/registry.js');
const worker = await import('../src/agent/onefsOpWorker.js');
const tokens = await import('../src/central/agentTokens.js');
const audit = await import('../src/audit.js');

let srv; let central; let curUser;
const SA = { username: 'sa', role: 'admin', superAdmin: true, scope: null };
const ADM = { username: 'adm', role: 'admin', scope: null };
before(async () => {
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const { centralRouter } = await import('../src/routes/central.js');
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use('/api/central', centralRouter);
  app.use((req, _res, next) => { req.user = curUser; next(); });
  app.use('/api', api);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  central = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  E._resetForTest();
  try { srv?.closeAllConnections?.(); srv?.close(); } catch { /* */ }
  await new Promise((r) => { fake.closeAllConnections?.(); fake.close(() => r()); });
  try { (await import('../src/security/peerTrust.js')).flushPeerTrust(); } catch { /* */ }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
});
async function call(user, method, p, body) {
  curUser = user;
  const r = await fetch(`${central}/api/tools/isilon-onefs${p}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { s: r.status, j, t };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined)).toString();

/* ① 카탈로그 */
test('① 카탈로그 — 6그룹 · 30메뉴 · 동작은 있는 탭만 · 키 중복 없음 · 위험 작업 · 화면 카탈로그에 경로 · 본문 없음', () => {
  assert.equal(M.GROUPS.length, 6);
  assert.equal(M.MENUS.length, 30);
  const danger = [];
  for (const m of M.MENUS) {
    assert.ok(M.GROUPS.some((g) => g.key === m.group), m.key);
    const tabs = new Set(m.tabs.map((t) => t.key));
    const keys = new Set();
    for (const a of m.actions) {
      assert.ok(tabs.has(a.tab), `${m.key}.${a.key} → 없는 탭 ${a.tab}`);
      assert.ok(!keys.has(a.key), `${m.key} 동작 키 중복 ${a.key}`); keys.add(a.key);
      assert.ok(['create', 'edit', 'delete', 'settings', 'command'].includes(a.kind), a.key);
      if (a.risk === 'danger') danger.push(`${m.key}.${a.key}`);
    }
  }
  // 사용자 결정 ② — 위험 작업도 조회와 변경 둘 다(조회만으로 막지 않는다)
  for (const k of ['hardware.drives.smartfail', 'network.pools.create', 'upgrade.cluster.upgrade', 'authp.ads.join', 'smartlock.domains.create', 'synciq.targets.allow_write'])
    assert.ok(danger.includes(k), `${k} 는 위험 작업`);
  // 화면이 응답에서 목록을 꺼낼 키(예: 'shares')를 싣는다 — 불리언이면 화면 표가 늘 비었다(v3.88.0 Chromium 판독에서 발견)
  const smbTab = M.catalogView().menus.find((m) => m.key === 'smb').tabs.find((t) => t.key === 'shares');
  assert.equal(smbTab.list, 'shares');
  const view = JSON.stringify(M.catalogView());
  assert.ok(!view.includes('/platform/'), '화면 카탈로그에 장비 경로를 싣지 않는다');
  assert.ok(!/"body"/.test(view));
});

/* ② 요청 조립 */
test("② 경로 칸은 인코딩 · '..' · /ifs 밖 거부 · 존 검증 · 비밀 칸 분리 · 일반 수정은 스칼라만 · 감사 한 줄에 비밀 없음", () => {
  assert.equal(P.planChange('smb', 'shares.delete', { row: { id: 'a/../b?x#y' } }).path, '/platform/1/protocols/smb/shares/a%2F..%2Fb%3Fx%23y');
  assert.throws(() => P.planChange('explorer', 'dir.delete', { row: { name: 'x', '@path': '/ifs/../etc' } }), /'\.\.'/);
  assert.throws(() => P.planRead('explorer', 'dir', { path: '/etc' }), /\/ifs/);
  assert.equal(P.planRead('explorer', 'dir', { path: '/ifs/data/한 글' }).urls[0].split('?')[0], '/namespace/ifs/data/%ED%95%9C%20%EA%B8%80');
  assert.throws(() => P.planRead('smb', 'shares', { zone: 'Sys tem' }), /존/);
  assert.match(P.planRead('smb', 'shares', { zone: 'System' }).urls[0], /zone=System$/);
  const u = P.planChange('users', 'users.create', { params: { '@zone': 'System', name: 'kim', password: 'Top-Secret-9' } });
  assert.deepEqual(u.secretKeys, ['password']);
  assert.match(u.path, /zone=System/);
  assert.ok(!P.planSummary(u).includes('Top-Secret-9'));
  assert.throws(() => P.planChange('smb', 'global.settings', { changes: { nested: { a: 1 } } }), /객체/);
  assert.throws(() => P.planChange('smb', 'global.settings', { changes: { 'bad.key': 1 } }), /형식/);
  assert.throws(() => P.planChange('smb', 'global.settings', { changes: { s: 'a\nb' } }), /제어/);
  assert.throws(() => P.planChange('smb', 'shares.create', { params: { name: 'x' } }), /경로/, '필수 칸');
  assert.throws(() => P.planChange('smb', 'shares.create', { params: { name: 'x\r', path: '/ifs/x' } }), /제어/);
  const q = P.planChange('quotas', 'quotas.create', { params: { path: '/ifs/data/q', type: 'directory', 'thresholds.hard': '1099511627776' } });
  assert.deepEqual(q.body.thresholds, { hard: 1099511627776 });
  assert.equal(P.planChange('synciq', 'targets.allow_write', { row: { name: 'pol-1' } }).body.id, 'pol-1');
});

/* ③ 등록부 */
test('③ 변경용 계정 — 분리 저장 · 응답 가림 · 주소/계정 이름 바뀌면 비밀번호 폐기 · 빈 이름이면 지움 · 엣지 배정에는 실린다', () => {
  const d = reg.saveDevice({ type: 'isilon', name: 'ISI-REG', host: '10.1.1.1', username: 'ro', password: 'ro-pw', opUsername: 'rw', opPassword: 'rw-Secret-1', agent: 'edge-a' });
  assert.equal(d.opUsername, 'rw'); assert.equal(d.hasOpPassword, true);
  assert.ok(!JSON.stringify(reg.listDevices()).includes('rw-Secret-1'), '목록 응답에 변경용 비밀번호 없음');
  assert.equal(reg.getDeviceWithSecret(d.id).opAccount.password, 'rw-Secret-1');
  assert.equal(reg.devicesForAgent('edge-a').find((x) => x.id === d.id).opAccount.password, 'rw-Secret-1', '엣지는 그 계정으로 로그인해야 한다');
  // 다른 칸만 바꾸면 유지
  reg.saveDevice({ ...reg.listDevices().find((x) => x.id === d.id), name: 'ISI-REG2' });
  assert.equal(reg.getDeviceWithSecret(d.id).opAccount.password, 'rw-Secret-1');
  // 주소가 바뀌면 폐기
  const r1 = reg.saveDevice({ id: d.id, type: 'isilon', name: 'ISI-REG2', host: '10.1.1.2', username: 'ro', password: 'ro-pw2' });
  assert.ok(r1.droppedSecrets.includes('opPassword'));
  assert.equal(reg.getDeviceWithSecret(d.id).opAccount.password, undefined);
  // 계정 이름이 바뀌면 폐기(새 비밀번호를 주면 그것)
  reg.saveDevice({ id: d.id, type: 'isilon', name: 'ISI-REG2', host: '10.1.1.2', username: 'ro', opUsername: 'rw', opPassword: 'p1' });
  reg.saveDevice({ id: d.id, type: 'isilon', name: 'ISI-REG2', host: '10.1.1.2', username: 'ro', opUsername: 'rw2' });
  assert.equal(reg.getDeviceWithSecret(d.id).opAccount.password, undefined);
  reg.saveDevice({ id: d.id, type: 'isilon', name: 'ISI-REG2', host: '10.1.1.2', username: 'ro', opUsername: '' });
  assert.equal(reg.getDeviceWithSecret(d.id).opAccount, undefined, '빈 이름은 변경용 계정을 지운다');
  assert.throws(() => reg.saveDevice({ type: 'isilon', name: 'X', host: '10.1.1.9', username: 'ro', password: 'p', opUsername: 'a', opPassword: 'x\ny' }), /제어문자/);
  reg.deleteDevice(d.id);
});

/* ④ 라우트 — 중앙 직접 장비 */
let DEV;
test('④ 조회는 조회용 계정 · 후보 경로 404 는 다음으로 · 변경은 변경용 계정만 · 없으면 409 · 이름 확인 · 권한', async () => {
  DEV = reg.saveDevice({ type: 'isilon', name: 'PL-ISI-01', host: '127.0.0.1', username: 'ro', password: 'ro-pw', agent: '' });
  REQS.length = 0;
  let r = await call(SA, 'GET', `/${DEV.id}/read?${qs({ menu: 'smb', tab: 'shares', zone: 'System' })}`);
  assert.equal(r.s, 200, r.t); assert.equal(r.j.ok, true, r.t);
  assert.equal(r.j.value.data.shares[0].name, 'design');
  assert.equal(REQS.at(-1).user, 'ro'); assert.equal(REQS.at(-1).search, '?limit=1000&zone=System');
  r = await call(ADM, 'GET', `/${DEV.id}/read?${qs({ menu: 'license', tab: 'licenses' })}`);
  assert.equal(r.j.ok, true, '관리자도 조회는 된다');
  assert.equal(r.j.value.endpoint, '/platform/1/license/licenses', '판 차이(404)는 다음 후보');
  assert.equal(r.j.value.tried.length, 1);
  // 변경 — 변경용 계정 없음 → 409 · 장비에 안 보냄
  REQS.length = 0;
  const create = { menu: 'smb', action: 'shares.create', params: { name: 'proj', path: '/ifs/data/proj' }, confirm: 'PL-ISI-01' };
  r = await call(SA, 'POST', `/${DEV.id}/change`, create);
  assert.equal(r.s, 409); assert.equal(r.j.code, 'no-write-account');
  assert.equal(REQS.length, 0, '조회용 계정으로 대신 바꾸지 않는다');
  reg.saveDevice({ id: DEV.id, type: 'isilon', name: 'PL-ISI-01', host: '127.0.0.1', username: 'ro', opUsername: 'rw', opPassword: 'rw-pw' });
  // 관리자(슈퍼 아님) · 범위 계정 · 이름 틀림 · 잘못된 입력 — 전부 장비에 닿지 않는다
  assert.equal((await call(ADM, 'POST', `/${DEV.id}/change`, create)).s, 403);
  assert.equal((await call({ ...SA, scope: { vcenters: ['vc-x'] } }, 'POST', `/${DEV.id}/change`, create)).s, 403);
  r = await call(SA, 'POST', `/${DEV.id}/change`, { ...create, confirm: 'pl-isi-01' });
  assert.equal(r.s, 400); assert.equal(r.j.code, 'confirm');
  r = await call(SA, 'POST', `/${DEV.id}/change`, { ...create, params: { name: 'proj', path: '/etc' } });
  assert.equal(r.s, 400); assert.equal(r.j.code, 'bad-input');
  assert.equal(REQS.length, 0);
  r = await call(SA, 'POST', `/${DEV.id}/change`, create);
  assert.equal(r.j.ok, true, r.t); assert.equal(r.j.value.status, 201);
  assert.deepEqual(REQS.map((x) => [x.method, x.path, x.user]), [['POST', '/platform/1/protocols/smb/shares', 'rw']]);
  // 일반 수정 — 바꾼 칸만 PUT
  REQS.length = 0;
  r = await call(SA, 'POST', `/${DEV.id}/change`, { menu: 'smb', action: 'global.settings', changes: { server_string: 'new' }, confirm: 'PL-ISI-01' });
  assert.equal(r.j.ok, true, r.t);
  assert.deepEqual([REQS[0].method, REQS[0].path, REQS[0].body], ['PUT', '/platform/1/protocols/smb/settings/global', { server_string: 'new' }]);
  // 비밀 칸 — 감사에 값이 없다
  r = await call(SA, 'POST', `/${DEV.id}/change`, { menu: 'users', action: 'users.create', params: { name: 'kim', password: 'Pw-Audit-77' }, confirm: 'PL-ISI-01' });
  assert.equal(r.j.ok, true, r.t);
  const lines = JSON.stringify(audit.listAudit ? audit.listAudit({ limit: 50 }) : fs.readFileSync(path.join(TMP, 'audit.log'), 'utf8'));
  assert.ok(lines.includes('onefs.change'), '감사에 남는다');
  assert.ok(!lines.includes('Pw-Audit-77'), '감사에 비밀 값 없음');
  assert.ok(!r.t.includes('Pw-Audit-77') && !r.t.includes('rw-pw'), '응답에 비밀 없음');
});

/* ⑤ 위험 작업 OTP */
test('⑤ 위험 작업 — 인증 켜짐이면 입력 판정이 먼저 · OTP 미등록 403 · 장비에 안 보냄', async () => {
  const keep = config.auth.enabled;
  config.auth.enabled = true;
  try {
    REQS.length = 0;
    let r = await call(SA, 'POST', `/${DEV.id}/change`, { menu: 'hardware', action: 'drives.smartfail', row: { '@lnn': 1 }, confirm: 'PL-ISI-01' });
    assert.equal(r.s, 400, '전제(베이 번호)가 틀리면 OTP 를 묻기 전에 거부'); assert.equal(r.j.code, 'bad-input');
    r = await call(SA, 'POST', `/${DEV.id}/change`, { menu: 'hardware', action: 'drives.smartfail', row: { '@lnn': 1, baynum: 3 }, confirm: 'PL-ISI-01', otp: '123456' });
    assert.equal(r.s, 403); assert.equal(r.j.otpRequired, true);
    // 일반 작업은 OTP 없이
    r = await call(SA, 'POST', `/${DEV.id}/change`, { menu: 'smb', action: 'shares.delete', row: { id: 'design' }, confirm: 'PL-ISI-01' });
    assert.equal(r.j.ok, true, r.t);
    assert.deepEqual(REQS.map((x) => [x.method, x.path]), [['DELETE', '/platform/1/protocols/smb/shares/design']]);
  } finally { config.auth.enabled = keep; }
});

/* ⑥ 엣지 대행 */
test('⑥ 엣지 대행 — 개별 토큰 · 자기 몫만 · 비밀은 secretArgs(인출 한 번) · 남의 회신 403 · 엣지가 카탈로그로 다시 조립 · 결과 정제', async () => {
  reg.deleteDevice(DEV.id);   // 같은 주소(가짜 장비 127.0.0.1)의 같은 종류는 하나만 등록된다
  const tA = tokens.issueAgentToken('edge-a').token;
  const tB = tokens.issueAgentToken('edge-b').token;
  const ED = reg.saveDevice({ type: 'isilon', name: 'KR-ISI-01', host: '127.0.0.1', username: 'ro', password: 'ro-pw', opUsername: 'rw', opPassword: 'rw-pw', agent: 'edge-a' });
  // 공유 토큰 거부
  let r = await fetch(`${central}/api/central/onefs-ops`, { headers: { 'X-Central-Token': process.env.CENTRAL_TOKEN } });
  assert.equal(r.status, 403); assert.equal((await r.json()).agentTokenRequired, true);
  // 변경(비밀 칸 포함)을 걸어 두고 큐 모양을 본다
  const pending = call(SA, 'POST', `/${ED.id}/change`, { menu: 'users', action: 'users.create', params: { name: 'lee', password: 'Edge-Secret-5' }, confirm: 'KR-ISI-01' });
  for (let i = 0; i < 200 && !E.pendingView().length; i++) await sleep(10);
  const peek = E._peekForTest()[0];
  assert.equal(peek.kind, 'change');
  assert.ok(!JSON.stringify(peek.args).includes('Edge-Secret-5'), '작업 값(args)에 비밀 없음');
  assert.equal(peek.secretArgs.password, 'Edge-Secret-5');
  assert.ok(!JSON.stringify(peek.args).includes('ro-pw') && !JSON.stringify(peek).includes('rw-pw'), '장비 비밀번호를 싣지 않는다');
  // edge-b 는 가져가지 못한다
  r = await fetch(`${central}/api/central/onefs-ops`, { headers: { 'X-Central-Token': tB } });
  assert.deepEqual((await r.json()).ops, []);
  // 같은 프로세스가 잠시 edge-a 가 되어 워커를 한 번 돌린다(자기 등록부 사본 = 이 등록부)
  const keep = { ...config.agent };
  Object.assign(config.agent, { centralUrl: central, centralToken: tA, name: 'edge-a' });
  REQS.length = 0;
  try { await worker.runOnefsOpWorkerOnce(); } finally { Object.assign(config.agent, keep); }
  const res = await pending;
  assert.equal(res.j.ok, true, res.t);
  assert.deepEqual(REQS.map((x) => [x.method, x.path, x.user, x.body?.password]), [['POST', '/platform/1/auth/users', 'rw', 'Edge-Secret-5']]);
  assert.equal(E.pendingView().length, 0);
  // 읽기도 같은 길 + 남의 회신 403
  const pr = call(SA, 'GET', `/${ED.id}/read?${qs({ menu: 'smb', tab: 'shares' })}`);
  for (let i = 0; i < 200 && !E.pendingView().length; i++) await sleep(10);
  r = await fetch(`${central}/api/central/onefs-ops`, { headers: { 'X-Central-Token': tA } });
  const [op] = (await r.json()).ops;
  assert.equal(op.kind, 'read'); assert.ok(op.ttlMs > 0); assert.equal(op.secretArgs, undefined);
  r = await fetch(`${central}/api/central/onefs-op-result`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': tB }, body: JSON.stringify({ id: op.id, result: { ok: true, value: { data: 1 } } }) });
  assert.equal(r.status, 403);
  // 정제 — 모르는 칸은 버린다
  r = await fetch(`${central}/api/central/onefs-op-result`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': tA },
    body: JSON.stringify({ id: op.id, result: { ok: true, value: { endpoint: '/platform/1/protocols/smb/shares', data: { shares: [] }, status: 200, evil: 'x' }, extra: 'y' } }) });
  assert.equal(r.status, 200);
  const rr = await pr;
  assert.equal(rr.j.ok, true); assert.equal(rr.j.via, 'edge'); assert.equal(rr.j.value.evil, undefined); assert.equal(rr.j.extra, undefined);
  // 담당이 아닌 엣지 사본이면 실행하지 않는다
  const v = await worker.runOnefsEdgeOp({ kind: 'read', deviceId: ED.id, args: { menu: 'smb', tab: 'shares' }, ttlMs: 5000 }, { getDevice: () => ({ ...ED, agent: 'edge-z', type: 'isilon' }) });
  assert.equal(v.notSent, true);
  // 엣지는 중앙이 보낸 경로를 쓰지 않고 카탈로그로 다시 조립한다 — 잘못된 값은 엣지에서도 거부
  const keepName = config.agent.name; config.agent.name = 'edge-a';
  let bad;
  try { bad = await worker.runOnefsEdgeOp({ kind: 'change', deviceId: ED.id, args: { menu: 'smb', action: 'shares.delete', row: { id: '' } }, ttlMs: 5000 }, { getDevice: () => reg.getDeviceWithSecret(ED.id) }); }
  finally { config.agent.name = keepName; }
  assert.equal(bad.ok, false); assert.equal(bad.code, 'bad-input');
});

/* ⑦ 데모 */
test('⑦ 데모 합성 — 비밀 칸은 메모리 사본에 넣지 않는다 · 만들기 · 삭제 반영', () => {
  D._resetDemoForTest();
  const before0 = D.demoRead('mock-x', 'users', 'users').data.users.length;
  const plan = P.planChange('users', 'users.create', { params: { name: 'demo-new', password: 'Demo-Pw-1' } });
  D.demoChange('mock-x', plan, {});
  const rows = D.demoRead('mock-x', 'users', 'users').data.users;
  assert.equal(rows.length, before0 + 1);
  assert.ok(!JSON.stringify(rows).includes('Demo-Pw-1'));
  const del = P.planChange('users', 'users.delete', { row: { name: 'demo-new' } });
  D.demoChange('mock-x', del, { row: { name: 'demo-new' } });
  assert.equal(D.demoRead('mock-x', 'users', 'users').data.users.length, before0);
});

/* ⑧ 반증 확정분(C2 · C3 · C4 · L2 · L5) */
test('⑧ 반증 — 경로 칸 . · .. 거부 · 존은 존 탭 동작에만 · 보낸 뒤 시한 = 결과 모름 · 조회 계정만 바꾸면 변경용 비밀번호 유지 · 꺼진 장비 거부', async () => {
  // C4 — '..' 은 fetch 가 정규화해 다른 엔드포인트를 부른다
  assert.throws(() => P.planChange('quotas', 'quotas.delete', { row: { id: '..' } }), /'\.'/);
  assert.throws(() => P.planChange('snapshots', 'snapshots.delete', { row: { id: '.' } }), /'\.'/);
  assert.throws(() => P.planChange('explorer', 'dir.mkdir', { params: { path: '/ifs/data', name: '..' } }), /'\.'/);
  // C2 — 존 탭이 아닌 동작에는 화면의 존을 붙이지 않는다
  assert.ok(!P.planChange('snapshots', 'snapshots.delete', { row: { id: 7 }, zone: 'Z2' }).path.includes('zone='));
  assert.match(P.planChange('smb', 'shares.delete', { row: { id: 'd' }, zone: 'Z2' }).path, /zone=Z2$/);
  // L2 — 조회 계정 이름만 바꾸면 변경용 비밀번호는 그대로
  const d = reg.saveDevice({ type: 'isilon', name: 'L2', host: '10.9.9.9', username: 'ro', password: 'p', opUsername: 'rw', opPassword: 'keep-me' });
  reg.saveDevice({ id: d.id, type: 'isilon', name: 'L2', host: '10.9.9.9', username: 'ro2', password: 'p2' });
  assert.equal(reg.getDeviceWithSecret(d.id).opAccount.password, 'keep-me');
  reg.deleteDevice(d.id);
  for (const x of reg.listDevices().filter((v) => v.host === '127.0.0.1')) reg.deleteDevice(x.id);   // 같은 주소 · 종류는 하나만
  // C3 — 보낸 뒤 응답이 없으면 '실패' 가 아니라 결과 모름(다시 보내지 않음)
  const C = reg.saveDevice({ type: 'isilon', name: 'C3-ISI', host: '127.0.0.1', username: 'ro', password: 'p', opUsername: 'rw', opPassword: 'rw' });
  REQS.length = 0;
  let r = await call(SA, 'POST', `/${C.id}/change`, { menu: 'jobs', action: 'jobs.start', params: { type: 'SmartPools' }, confirm: 'C3-ISI' });
  assert.equal(r.j.ok, false); assert.equal(r.j.code, 'unknown', r.t); assert.equal(r.j.unknown, true);
  assert.equal(REQS.filter((x) => x.path === '/platform/1/job/jobs').length, 1, '한 번만 보냈다');
  // L5 — 수집을 끈 장비
  reg.saveDevice({ id: C.id, type: 'isilon', name: 'C3-ISI', host: '127.0.0.1', username: 'ro', enabled: false });
  r = await call(SA, 'POST', `/${C.id}/change`, { menu: 'smb', action: 'shares.delete', row: { id: 'x' }, confirm: 'C3-ISI' });
  assert.equal(r.s, 409); assert.equal(r.j.code, 'disabled');
  reg.deleteDevice(C.id);
});

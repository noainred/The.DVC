/**
 * test/isilonOnefs3108.test.js — 아이실론 OneFS 화면 시안 대조 재구현(v3.108.0 · docs/design/isilon-onefs).
 *
 * 사용자 지적(2026-12-19): v3.89.0 화면이 컨펌한 시안과 많이 달랐다. 화면을 시안대로 다시 만들며 서버에 더한 것을 고정한다.
 *  ① summaryOf — 클러스터 개요 · 상태 줄 값(못 읽음은 null · 노드 상태는 healthWord 하나 · 상한)
 *  ② 카탈로그 — 시안 대조로 옮기고 더한 것(숨김 연결 수 탭 · 이름/로그인 문구 → 일반 설정 · 이벤트 이력 · 파일 공급자 · SMB 만들기 칸 순서)
 *  ③ 데모 견본 — 모든 탭이 값을 돌려준다 · 스냅샷 수에 맞춘다 · 존마다 다르다
 *  ④ 라우트 — /summary(수집 스냅샷 · 장비 접속 없음) · /preview(슈퍼 관리자 · 비밀 가림 · 장비 · 감사 없음) · /change 의 timeline · audit
 *  ⑤ 엣지 대행 진행 시각 — 접수 · 가져감 · 결과(중앙 시계)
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'onefs3108-'));
process.env.CONFIG_DIR = TMP;
process.env.DATA_SOURCE = 'live';
process.env.AUTH_ENABLED = 'false';
process.env.SSRF_ALLOW_LOOPBACK = 'true';
process.env.STORAGE_TLS_VERIFY = 'false';   // 가짜 장비 자체서명 — 명시적 예외
fs.writeFileSync(path.join(TMP, 'users.json'), JSON.stringify({ users: [{ username: 'sa', role: 'super_admin' }, { username: 'adm', role: 'admin' }] }));

const REQS = [];
const fake = https.createServer({ key: fs.readFileSync(path.join(FX, 'self-a.key')), cert: fs.readFileSync(path.join(FX, 'self-a.crt')) }, (req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const u = new URL(req.url, 'https://x');
    REQS.push({ method: req.method, path: u.pathname });
    const send = (code, body) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(body === undefined ? '' : JSON.stringify(body)); };
    if (req.method === 'POST' && u.pathname === '/platform/1/protocols/smb/shares') {
      const b = raw ? JSON.parse(raw) : {};
      return b.name === 'dup' ? send(409, { errors: [{ code: 'AEC_EXISTS', message: 'Share name already in use' }] }) : send(201, { id: b.name });
    }
    return send(404, { errors: [{ code: 'AEC_NOT_FOUND', message: `no ${u.pathname}` }] });
  });
});
fake.keepAliveTimeout = 1;
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
process.env.STORAGE_ISILON_PORT = String(fake.address().port);

const M = await import('../src/onefs/menu.js');
const S = await import('../src/onefs/summary.js');
const D = await import('../src/onefs/demo.js');
const P = await import('../src/onefs/plan.js');
const X = await import('../src/onefs/exec.js');
const E = await import('../src/onefs/edgeOps.js');
const { healthWord } = await import('../src/storage/healthWord.js');
const store = await import('../src/storage/store.js');
const reg = await import('../src/storage/registry.js');
const audit = await import('../src/audit.js');

let srv; let base; let curUser;
const SA = { username: 'sa', role: 'admin', superAdmin: true, scope: null };
const ADM = { username: 'adm', role: 'admin', scope: null };
before(async () => {
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use((req, _res, next) => { req.user = curUser; next(); });
  // v3.114.0 반증 시험 1: 실제 배치(index.js)처럼 감사 미들웨어를 붙인다 — 없으면 '미리보기는 감사에 남기지 않는다' 가 아무것도 검사하지 않았다.
  app.use('/api', audit.auditMiddleware, api);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}`;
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
  const r = await fetch(`${base}/api/tools/isilon-onefs${p}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { s: r.status, j, t };
}
const auditText = () => JSON.stringify(audit.listAudit ? audit.listAudit({ limit: 200 }) : (fs.existsSync(path.join(TMP, 'audit.log')) ? fs.readFileSync(path.join(TMP, 'audit.log'), 'utf8') : ''));

/* ① summaryOf */
test('① summaryOf — 스냅샷 없음 · 못 읽은 값은 null(0 이 아니다) · 노드 상태는 healthWord · 상한', () => {
  assert.deepEqual(S.summaryOf(null), { collected: false });
  assert.deepEqual(S.summaryOf(undefined), { collected: false });
  const snap = {
    ok: true, collectedAt: 1_800_000_000_000, version: '9.5.0.8',
    capacity: { totalBytes: 100, usedBytes: '', pct: null },
    media: { hdd: { totalBytes: 90, usedBytes: null, pct: null }, ssd: null },
    nodes: { count: 3, unhealthy: '', unknown: 0, list: [
      { id: 1, health: 'OK', hdd: { totalBytes: 30, usedBytes: 10, pct: 33.3 }, inBps: '', outBps: 8, cpuPct: null },
      { id: 2, health: 'attn smartfail', inBps: 1 },
      { id: 3, health: '' },
    ] },
    alerts: { unresolved: '' },
  };
  const s = S.summaryOf(snap);
  assert.equal(s.collected, true);
  assert.equal(s.ok, true);
  assert.equal(s.error, '');
  assert.equal(s.capacity.usedBytes, null, "'' 는 0 이 아니라 못 읽음");
  assert.equal(s.media.ssd, null);
  assert.equal(s.nodes.unhealthy, null);
  assert.equal(s.alerts.unresolved, null);
  assert.deepEqual(s.nodes.list.map((n) => n.state), snap.nodes.list.map((n) => healthWord(n.health)), '판정 코어는 하나(healthWord)');
  assert.equal(s.nodes.list[0].inBps, null);
  assert.equal(s.nodes.list[0].outBps, 8);
  const big = S.summaryOf({ ok: false, error: 'x'.repeat(900), version: 'v'.repeat(200), nodes: { list: Array.from({ length: 400 }, (_, i) => ({ id: i, health: 'OK' })) } });
  assert.equal(big.error.length, 300);
  assert.equal(big.version.length, 60);
  assert.equal(big.nodes.list.length, 256);
  assert.equal(big.ok, false);
});

/* ② 카탈로그 */
test('② 카탈로그 — 숨김 연결 수 탭 · 일반 설정 첫 탭 = 이름/로그인 문구 · 이벤트 이력 · 파일 공급자 · SMB 만들기 칸(시안 순서)', () => {
  const view = M.catalogView();
  const menu = (k) => view.menus.find((m) => m.key === k);
  assert.equal(view.menus.length, 30);
  assert.equal(view.menus.reduce((n, m) => n + m.tabs.length, 0), 111);
  assert.equal(view.menus.reduce((n, m) => n + m.actions.length, 0), 151);
  const ov = menu('overview');
  assert.deepEqual(ov.tabs.map((t) => [t.key, t.hidden]), [['nodes', false], ['statfs', false], ['config', false], ['clients', true]]);
  assert.equal(ov.tabs[0].label, '노드 상태');
  assert.equal(ov.actions.length, 0);
  const gen = menu('general');
  assert.equal(gen.tabs[0].key, 'identity');
  assert.ok(gen.actions.some((a) => a.key === 'identity.settings'));
  assert.ok(!ov.tabs.some((t) => t.key === 'identity'), '클러스터 개요에서 옮겼다');
  assert.deepEqual(menu('events').tabs.map((t) => t.key), ['open', 'history', 'channels', 'alerts', 'settings']);
  assert.ok(menu('authp').tabs.some((t) => t.key === 'file' && t.list === 'file'));
  const create = menu('smb').actions.find((a) => a.key === 'shares.create');
  assert.deepEqual(create.fields.map((f) => f.k), ['name', 'path', 'create_path', 'description', '@zone', 'permissions', 'directory_create_mask', 'host_acl', 'oplocks', 'browsable', 'access_based_enumeration']);
  assert.equal(create.fields.find((f) => f.k === 'create_path').def, true, '시안: 경로에 폴더가 없으면 만든다(켜짐)');
  assert.equal(create.fields.find((f) => f.k === 'permissions').ui, 'smbperms');
  // 시안 ② '고급 설정(디렉터리 생성 마스크 · 호스트 제한 · 오플록 등)' — 앞 세 칸이 그 순서
  assert.deepEqual(create.fields.filter((f) => f.adv).map((f) => f.l).slice(0, 3), ['디렉터리 생성 마스크', '호스트 제한', '오플록']);
  assert.deepEqual(create.fields.filter((f) => f.adv).map((f) => f.k), ['directory_create_mask', 'host_acl', 'oplocks', 'browsable', 'access_based_enumeration']);
  assert.equal(create.fields.find((f) => f.k === '@zone').q, 'zone');
  const text = JSON.stringify(view);
  assert.ok(!text.includes('/platform/') && !text.includes('/namespace/'), '화면 카탈로그에 장비 경로를 싣지 않는다');
});

/* ③ 데모 견본 */
test('③ 데모 견본 — 모든 탭이 값을 돌려준다 · 스냅샷의 미해결 수 · 장애 노드에 맞춘다 · 존마다 다르다', () => {
  D._resetDemoForTest();
  for (const m of M.MENUS) {
    for (const t of m.tabs) {
      const v = D.demoRead('mock-t3108', m.key, t.key, { path: t.ask ? '/ifs' : undefined });
      assert.ok(v && v.data !== null && v.data !== undefined, `${m.key}.${t.key} 데모 값 없음`);
    }
  }
  store.putSnapshot({ deviceId: 'mock-snapx', name: 'PS-SNAPX', ok: true, collectedAt: Date.now(),
    nodes: { count: 5, list: [1, 2, 3, 4, 5].map((id) => ({ id, health: id === 3 ? 'attn smartfail' : 'OK' })) }, alerts: { unresolved: 6 } });
  D._resetDemoForTest();
  const ev = D.demoRead('mock-snapx', 'events', 'open').data.eventgroups;
  assert.equal(ev.length, 6, '미해결 이벤트 수 = 스냅샷 미해결 알림 수(화면 사이가 어긋나지 않게)');
  assert.equal(ev[0].severity, 'critical');
  const drives = D.demoRead('mock-snapx', 'hardware', 'drives').data.nodes;
  assert.equal(drives.length, 5);
  assert.deepEqual(drives.map((n) => n.drives.filter((d) => d.ui_state === 'REPLACE').length), [0, 0, 1, 0, 0], '장애 노드에만 교체 드라이브');
  const sys = D.demoRead('mock-snapx', 'smb', 'shares', {}).data.shares.map((s) => s.name);
  assert.deepEqual(sys, ['design', 'home', 'qa-logs', 'scan$'], '시안의 공유 네 개');
  assert.deepEqual(D.demoRead('mock-snapx', 'smb', 'shares', { zone: 'research' }).data.shares.map((s) => s.name), ['research-data'], '존마다 다른 목록');
  const quotas = D.demoRead('mock-snapx', 'quotas', 'quotas', {}).data.quotas;
  assert.ok(quotas.some((q) => q.thresholds.advisory_exceeded) && quotas.some((q) => q.thresholds.hard_exceeded), '시안의 권고 초과 · 하드 한도 도달');
  const snaps = D.demoRead('mock-snapx', 'snapshots', 'snapshots', {}).data.snapshots;
  assert.ok(snaps.some((s) => s.expires === null), '만료 없는 스냅샷');
  store.dropSnapshot('mock-snapx');
});

/* ④ 라우트 */
let DEV;
test('④ /summary — 수집 스냅샷만(장비 접속 없음) · 범위 계정 403(역할 게이트는 인증 꺼짐 시험이라 여기서 보지 않는다)', async () => {
  DEV = reg.saveDevice({ type: 'isilon', name: 'PL-ISI-08', host: '127.0.0.1', username: 'ro', password: 'ro-pw', opUsername: 'rw', opPassword: 'rw-pw', agent: '' });
  REQS.length = 0;
  let r = await call(SA, 'GET', `/${DEV.id}/summary`);
  assert.equal(r.s, 200, r.t);
  assert.deepEqual(r.j.summary, { collected: false });
  store.putSnapshot({ deviceId: DEV.id, ok: true, collectedAt: Date.now(), version: '9.5.0.8', capacity: { totalBytes: 864, usedBytes: 612, pct: 70.8 },
    nodes: { count: 2, list: [{ id: 1, health: 'OK', inBps: 9 }, { id: 2, health: 'down' }] }, alerts: { unresolved: 4 } });
  r = await call(ADM, 'GET', `/${DEV.id}/summary`);
  assert.equal(r.s, 200, '관리자는 조회한다');
  assert.equal(r.j.summary.version, '9.5.0.8');
  assert.deepEqual(r.j.summary.nodes.list.map((n) => n.state), ['ok', 'bad']);
  assert.equal(REQS.length, 0, '요약은 장비에 접속하지 않는다');
  assert.equal((await call({ ...ADM, scope: { vcenters: ['vc-x'] } }, 'GET', `/${DEV.id}/summary`)).s, 403);
  assert.equal((await call(SA, 'GET', '/nope/summary')).s, 404);
  store.dropSnapshot(DEV.id);
});

test('④ /preview — 실행과 같은 판정 · 비밀 칸 가림 · 장비 · 감사에 닿지 않는다 · 슈퍼 관리자만 · 데모 계정 403', async () => {
  REQS.length = 0;
  const before0 = auditText();
  let r = await call(SA, 'POST', `/${DEV.id}/preview`, { menu: 'smb', action: 'shares.create', zone: 'System',
    params: { name: 'proj-apollo', path: '/ifs/data/projects/apollo', create_path: true, '@zone': 'System', permissions: [{ permission: 'full', permission_type: 'allow', trustee: { name: 'DOM\\apollo-rw', type: 'group' } }] } });
  assert.equal(r.s, 200, r.t);
  assert.equal(r.j.method, 'POST');
  assert.match(r.j.path, /^\/platform\/\d+\/protocols\/smb\/shares\?zone=System$/);
  assert.equal(r.j.body.name, 'proj-apollo');
  assert.equal(r.j.body.create_path, true);
  assert.equal(r.j.body.permissions[0].trustee.name, 'DOM\\apollo-rw');
  r = await call(SA, 'POST', `/${DEV.id}/preview`, { menu: 'users', action: 'users.create', params: { name: 'kim', password: 'Preview-Secret-9' } });
  assert.equal(r.s, 200, r.t);
  assert.equal(r.j.body.password, '(가림)');
  assert.ok(!r.t.includes('Preview-Secret-9'), '미리보기에 비밀 값을 싣지 않는다');
  r = await call(SA, 'POST', `/${DEV.id}/preview`, { menu: 'smb', action: 'shares.create', params: { name: 'x', path: '/etc' } });
  assert.equal(r.s, 400); assert.equal(r.j.code, 'bad-input');
  assert.equal((await call(ADM, 'POST', `/${DEV.id}/preview`, { menu: 'smb', action: 'shares.delete', row: { id: 'design' } })).s, 403, '슈퍼 관리자만');
  assert.equal((await call({ ...SA, demoGuest: true }, 'POST', `/${DEV.id}/preview`, { menu: 'smb', action: 'shares.delete', row: { id: 'design' } })).s, 403);
  assert.equal(REQS.length, 0, '미리보기는 장비에 보내지 않는다');
  await new Promise((res) => setTimeout(res, 40));   // 감사 줄은 응답을 보낸 뒤(finish) 쓰인다
  // 감사 미들웨어를 단 앱에서: 성공한 미리보기는 남기지 않는다. 거부 · 실패(400 · 403)는 v3.111 A7 대로 남는다(건너뛰는 것은 성공 줄뿐)
  const pvLines = audit.listAudit({ limit: 200 }).items.filter((x) => String(x.target || '').endsWith('/preview'));
  assert.equal(before0.includes('/preview'), false);
  assert.equal(pvLines.filter((x) => x.result === 'ok').length, 0, '미리보기 성공 줄은 감사에 남기지 않는다');
  assert.ok(pvLines.some((x) => x.result === 'denied'), '거부는 남는다 — 미들웨어가 실제로 붙어 있다는 증거');
  assert.equal(audit.auditSkipped('POST', `/api/tools/isilon-onefs/${DEV.id}/preview`), true);
  assert.equal(audit.auditSkipped('POST', `/api/tools/isilon-onefs/${DEV.id}/change`), false, '변경은 건너뛰지 않는다');
  assert.equal(audit.auditSkipped('POST', `/api/tools/isilon-onefs/${DEV.id}/preview/x`), false, '모양 전체 일치만');
  assert.equal(audit.auditSkipped('POST', `/api/tools/isilon-onefs/a/b/preview`), false, 'id 는 한 조각');
});

test('④ /change — 결과에 진행 시각(timeline) · 감사 줄 요약(audit) · 실패도 같은 모양', async () => {
  REQS.length = 0;
  const t0 = Date.now();
  let r = await call(SA, 'POST', `/${DEV.id}/change`, { menu: 'smb', action: 'shares.create', params: { name: 'proj', path: '/ifs/data/proj' }, confirm: 'PL-ISI-08' });
  assert.equal(r.j.ok, true, r.t);
  assert.equal(r.j.timeline.via, 'central');
  assert.equal(r.j.timeline.pickedAt, null);
  assert.ok(r.j.timeline.queuedAt >= t0 && r.j.timeline.doneAt >= r.j.timeline.queuedAt);
  assert.deepEqual({ ...r.j.audit, at: 0 }, { at: 0, user: 'sa', device: 'PL-ISI-08', label: '공유 만들기', result: '성공' });
  r = await call(SA, 'POST', `/${DEV.id}/change`, { menu: 'smb', action: 'shares.create', params: { name: 'dup', path: '/ifs/data/dup' }, confirm: 'PL-ISI-08' });
  assert.equal(r.j.ok, false);
  assert.equal(r.j.code, 'http-409');
  assert.equal(r.j.audit.result, 'http-409');
  assert.equal(r.j.timeline.via, 'central');
  assert.deepEqual(REQS.map((x) => x.method), ['POST', 'POST']);
  // 반증 재확인 4: 실제 게이트의 거절 본문(코드 없는 403 포함) → 화면 판정(onefsText.changeOutcome → onefsView.timelineSteps)은 '보내지 않음' 한 줄 — '결과 모름' 이 아니다
  const W = await import('../../web/src/views/tools/onefsText.js');
  const V = await import('../../web/src/views/tools/onefsView.js');
  const gateBody = { menu: 'smb', action: 'shares.create', params: { name: 'gate', path: '/ifs/data/gate' }, confirm: 'PL-ISI-08' };
  for (const [u, code] of [[ADM, 'super-admin-only'], [{ ...SA, scope: { vcenters: ['vc-x'] } }, 'not-sent']]) {
    REQS.length = 0;
    const g = await call(u, 'POST', `/${DEV.id}/change`, gateBody);
    assert.equal(g.s, 403, g.t);
    const out = W.changeOutcome({ status: g.s, data: g.j, redirected: false });
    assert.equal(out.code, code, g.t);
    assert.equal(out.unknown, undefined);
    assert.deepEqual(V.timelineSteps({ dev: DEV, kind: 'create', sentAt: Date.now(), r: out }).map((x) => x.title), ['보내지 않음'], g.t);
    assert.equal(REQS.length, 0, '장비에 닿지 않았다');
  }
  reg.deleteDevice(DEV.id);
});

/* ⑤ 엣지 진행 시각 */
test('⑤ 엣지 대행 — 접수 · 엣지가 가져감 · 결과 시각(중앙 시계) · 비밀은 결과에 없다', async () => {
  E._resetForTest();
  const p = E.enqueueOnefsOp({ id: 'dev-e', agent: 'edge-q' }, 'change', { menu: 'smb', action: 'shares.delete', row: { id: 'a' } });
  await new Promise((r) => setTimeout(r, 5));
  const [op] = E.takeOnefsOps('edge-q', undefined, { proto: E.CHANGE_PROTO });
  assert.ok(op?.id);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(E.completeOnefsOp(op.id, 'edge-q', { ok: true, value: { status: 204 } }), { ok: true });
  const res = await p;
  assert.equal(res.ok, true);
  assert.equal(res.timeline.via, 'edge');
  assert.ok(res.timeline.queuedAt < res.timeline.pickedAt, '가져간 시각은 접수 뒤');
  assert.ok(res.timeline.pickedAt < res.timeline.doneAt, '결과 시각은 가져간 뒤');
  // 가져가지 않은 작업은 pickedAt 이 없다(화면이 '엣지가 가져갔는지 확인하지 못함' 으로 그린다)
  const p2 = E.enqueueOnefsOp({ id: 'dev-e', agent: 'edge-q' }, 'read', { menu: 'smb', tab: 'shares' });
  const peek = E._peekForTest()[0];
  assert.equal(peek.pickedAt, undefined);
  E._resetForTest();
  void p2;
});

/* ⑥ v3.108.0 화면 대조 — 데모가 같은 이름 만들기를 조용히 한 줄 더 넣었다(Chromium 에서 proj-apollo 가 세 줄) */
test('⑥ 데모 — 같은 이름 · id 만들기는 409 로 거절 · 화면 봉투는 http-409(거부) · 새 이름은 통과', () => {
  D._resetDemoForTest();
  const mk = (name) => P.planChange('smb', 'shares.create', { params: { name, path: `/ifs/data/${name}`, '@zone': 'System' } });
  const n0 = D.demoRead('mock-y', 'smb', 'shares', { zone: 'System' }).data.shares.length;
  let err = null;
  try { D.demoChange('mock-y', mk('design'), { zone: 'System' }); } catch (e) { err = e; }   // 픽스처에 이미 있는 공유
  assert.ok(err, '이미 있는 이름은 던져야 한다');
  assert.equal(err.status, 409);
  const env = X.failEnvelope(err);
  assert.equal(env.code, 'http-409');
  assert.match(env.reason, /데모 — 같은 이름\(design\)/);
  D.demoChange('mock-y', mk('proj-apollo'), { zone: 'System' });
  assert.equal(D.demoRead('mock-y', 'smb', 'shares', { zone: 'System' }).data.shares.length, n0 + 1);
  assert.throws(() => D.demoChange('mock-y', mk('proj-apollo'), { zone: 'System' }), (e) => e.status === 409, '두 번째 같은 이름도 거절');
  assert.equal(D.demoRead('mock-y', 'smb', 'shares', { zone: 'System' }).data.shares.length, n0 + 1, '거절된 만들기는 목록을 바꾸지 않는다');
});

/* ⑦ 변이 M5 생존 → 라우트 시험: 데모 장비의 거절도 라우트가 장비 거절과 같은 봉투(http-409 · 시간줄 · 감사)로 낸다 — 던지면 500 이었다 */
test('⑦ 데모 장비 라우트 — 같은 이름 만들기는 200 · ok:false · http-409 · via demo · 감사 실패(http-409)', async () => {
  const rs = await import('../src/runtime-settings.js');
  const keep = rs.getDataSource();
  assert.equal(rs.setDataSource('mock').ok, true);
  try {
    D._resetDemoForTest();
    assert.deepEqual(reg.listDevices().map((d) => d.id), [], '앞 시험이 등록한 장비는 지워져 있어야 데모 시드가 들어간다');
    const { demoStorageDevices } = await import('../src/mock/demo/storage.js');
    reg.seedDevicesIfEmpty(demoStorageDevices());
    const dv = (await call(SA, 'GET', '/devices')).j.devices.find((d) => d.demo);
    assert.ok(dv, '데모 모드에서는 데모 아이실론이 보인다');
    const body = { menu: 'smb', action: 'shares.create', zone: 'System', confirm: dv.name, params: { name: 'design', path: '/ifs/data/design2', '@zone': 'System' } };
    const r = await call(SA, 'POST', `/${encodeURIComponent(dv.id)}/change`, body);
    assert.equal(r.s, 200, r.t);
    assert.equal(r.j.ok, false);
    assert.equal(r.j.code, 'http-409');
    assert.equal(r.j.timeline?.via, 'demo');
    assert.equal(r.j.audit?.result, 'http-409');
    const ok = await call(SA, 'POST', `/${encodeURIComponent(dv.id)}/change`, { ...body, params: { ...body.params, name: 'proj-new' } });
    assert.equal(ok.j.ok, true, ok.t);
  } finally {
    rs.setDataSource(keep); D._resetDemoForTest();
    for (const d of reg.listDevices()) if (String(d.id).startsWith('mock-')) reg.deleteDevice(d.id);
  }
});

/* ⑧ v3.114.0 반증 — 엣지 판 차이(14) · 8진수 마스크 · 존 출처(1) */
test('⑧ 옛 엣지(proto 없음)는 변경을 가져가지 않는다 · 읽기는 가져간다 · 시한 뒤 사유는 옛 판', async () => {
  E._resetForTest();
  const pc = E.enqueueOnefsOp({ id: 'dev-o', agent: 'edge-old' }, 'change', { menu: 'smb', action: 'shares.delete', row: { id: 'a' } });
  const pr = E.enqueueOnefsOp({ id: 'dev-o', agent: 'edge-old' }, 'read', { menu: 'smb', tab: 'shares' });
  const got = E.takeOnefsOps('edge-old');
  assert.deepEqual(got.map((o) => o.kind), ['read'], '옛 엣지에는 읽기만');
  const peek = E._peekForTest().find((o) => o.kind === 'change');
  assert.equal(peek.status, 'queued');
  assert.equal(peek.oldEdgeSeen, true);
  // 새 엣지가 같은 이름으로 오면 가져간다
  const got2 = E.takeOnefsOps('edge-old', undefined, { proto: E.CHANGE_PROTO });
  assert.deepEqual(got2.map((o) => o.kind), ['change']);
  E._resetForTest(); void pc; void pr;
});

test('⑧ 옛 엣지만 찾아온 변경은 시한 뒤 \'옛 판\' 사유로 끝난다(장비에 보내지 않음) · 아무도 안 오면 예전 사유', async (t) => {
  E._resetForTest();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const pOld = E.enqueueOnefsOp({ id: 'dev-t', agent: 'edge-t' }, 'change', { menu: 'smb', action: 'shares.delete', row: { id: 'a' } });
    E.takeOnefsOps('edge-t');   // 옛 엣지(proto 없음) — 변경은 가져가지 않고 표지만
    const pNone = E.enqueueOnefsOp({ id: 'dev-u', agent: 'edge-u' }, 'change', { menu: 'smb', action: 'shares.delete', row: { id: 'b' } });
    t.mock.timers.tick(E.PICKUP_MS + 1);
    const rOld = await pOld; const rNone = await pNone;
    assert.equal(rOld.code, 'not-sent'); assert.equal(rOld.notSent, true);
    assert.match(rOld.reason, /옛 판이라 변경 작업을 가져가지 않았습니다/);
    assert.match(rOld.reason, /장비에 보내지 않았습니다/);
    assert.equal(rNone.code, 'not-sent');
    assert.doesNotMatch(rNone.reason, /옛 판/, '엣지가 오지 않은 것과 옛 엣지는 사유가 다르다');
    assert.equal(rOld.timeline.pickedAt, null);
  } finally { t.mock.timers.reset(); E._resetForTest(); }
});

test('⑧ 요청 지문 — 비밀 값은 들어가지 않고 · 키 순서와 무관 · 칸이 빠지면 다르다', () => {
  const base = { name: 's1', path: '/ifs/data/s1', '@zone': 'research', host_acl: 'deny:ALL' };
  const a = P.planChange('smb', 'shares.create', { params: base });
  const b = P.planChange('smb', 'shares.create', { params: { host_acl: 'deny:ALL', path: '/ifs/data/s1', '@zone': 'research', name: 's1' } });
  assert.equal(P.planFingerprint(a), P.planFingerprint(b), '키 순서와 무관');
  const c = P.planChange('smb', 'shares.create', { params: { name: 's1', path: '/ifs/data/s1', '@zone': 'research' } });
  assert.notEqual(P.planFingerprint(a), P.planFingerprint(c), '호스트 제한이 빠진 요청은 다른 지문');
  const u1 = P.planChange('users', 'users.create', { params: { name: 'kim', password: 'Secret-One-1' } });
  const u2 = P.planChange('users', 'users.create', { params: { name: 'kim', password: 'Other-Two-2' } });
  assert.equal(P.planFingerprint(u1), P.planFingerprint(u2), '비밀 값은 지문에 없다');
  assert.equal(P.planZone(a), 'research');
  assert.equal(P.planZone(P.planChange('smb', 'shares.delete', { row: { id: 'x' } })), null);
});

test('⑧ 디렉터리 생성 마스크 — 8진수 글자만(0700 → 448) · 10진 숫자 · 8 · 9 거부', () => {
  const mk = (m) => P.planChange('smb', 'shares.create', { params: { name: 's', path: '/ifs/data/s', directory_create_mask: m } });
  assert.equal(mk('0700').body.directory_create_mask, 448);
  assert.equal(mk('755').body.directory_create_mask, 493);
  assert.equal(mk(' 0777 ').body.directory_create_mask, 511);
  for (const bad of ['0800', '9', 448, '0x1ff', '07777777', '-1']) assert.throws(() => mk(bad), /8진수/, String(bad));
});

test('⑧ 8진수 판정 — 웹 수정 양식(onefsText parseOctal)과 서버(plan octal)가 같은 입력에 같은 값 · 같은 거부(반증 재확인 1)', async () => {
  const W = await import('../../web/src/views/tools/onefsText.js');
  const mk = (m) => P.planChange('smb', 'shares.create', { params: { name: 's', path: '/ifs/data/s', directory_create_mask: m } });
  const server = (m) => { try { return mk(m).body.directory_create_mask; } catch { return null; } };
  for (const s of ['0700', '700', ' 0777 ', '0', '07', '7777', '07777', '0800', '9', '0x1ff', '07777777', '-1', '1e3', '0o700', '448', '00700']) {
    assert.equal(W.parseOctal(s), server(s), JSON.stringify(s));
  }
  // 빈 칸은 판정이 다른 것이 맞다: 만들기 양식의 빈 고급 칸은 '보내지 않음'(서버 undefined) · 일반 수정 양식의 빈 칸은 형식 오류(웹 null)
  assert.equal(server(''), undefined);
  assert.equal(W.parseOctal(''), null);
  assert.equal(W.OCTAL_RE.source, /^0?[0-7]{1,4}$/.source);
  // 카탈로그의 8진수 칸 = 웹이 일반 수정 양식에 건네는 칸(catalogView 로 화면이 받는 모양 그대로)
  const cat = M.catalogView();
  const smb = cat.menus.find((m) => m.key === 'smb');
  assert.deepEqual([...W.octalKeys(smb)], ['directory_create_mask']);
  // 공유 기본값(설정 탭 · 칸 정의 없음)도 같은 칸을 8진수로 — 데모 견본 응답 → 화면 객체(objectOf) → 수정 칸
  const D = await import('../src/onefs/demoData.js');
  const defAct = smb.actions.find((a) => a.key === 'defaults.settings');
  const defs = W.editFields(W.objectOf(D.demoFixture('smb', 'defaults', { name: 'x', nodes: 3, now: 1_800_000_000 })), { octal: W.octalKeys(smb, defAct) });
  assert.deepEqual(defs.find((x) => x.k === 'directory_create_mask'), { k: 'directory_create_mask', kind: 'octal', initial: '0700' });
  // 사용자 결정 2026-12-21 '권한 칸 모두 8진수' — 위아래 마스크 칸이 같은 모양(반증 3차 R1: 448 옆 0700 이라 '0644' 가 10진 644 로 나갔다)
  assert.deepEqual(defs.find((x) => x.k === 'file_create_mask'), { k: 'file_create_mask', kind: 'octal', initial: '0700' });
  assert.equal(defs.find((x) => x.k === 'oplocks')?.kind, 'bool', '권한 칸이 아닌 칸은 그대로');
  // 카탈로그가 동작마다 적는다(이름 규칙으로 짐작하지 않는다) — SMB 공유 수정 · 공유 기본값 수정 · S3 존 설정 수정
  const perm = ['directory_create_mask', 'directory_create_mode', 'file_create_mask', 'file_create_mode'];
  assert.deepEqual(smb.actions.find((a) => a.key === 'shares.edit').octal, perm);
  assert.deepEqual(defAct.octal, perm);
  const s3 = cat.menus.find((m) => m.key === 's3');
  const zoneAct = s3.actions.find((a) => a.key === 'zone.settings');
  assert.deepEqual(zoneAct.octal, ['bucket_directory_create_mode']);
  const zf = W.editFields(W.objectOf(D.demoFixture('s3', 'zone', { name: 'x', nodes: 3, now: 1_800_000_000 })), { octal: W.octalKeys(s3, zoneAct) });
  assert.deepEqual(zf.find((x) => x.k === 'bucket_directory_create_mode'), { k: 'bucket_directory_create_mode', kind: 'octal', initial: '0755' });
  assert.deepEqual(W.diffChanges(zf, { bucket_directory_create_mode: '0750' }).changes, { bucket_directory_create_mode: 488 });
  // 사용자 결정(2026-12-21 반증 4차 D3 'FTP umask 도 8진수') — FTP 설정 수정의 umask 두 칸(이름은 기억 · 실장비 미확인)
  const ftp = cat.menus.find((m) => m.key === 'ftphttp');
  const ftpAct = ftp.actions.find((a) => a.key === 'ftp.settings');
  assert.deepEqual(ftpAct.octal, ['local_umask', 'anon_umask']);
  const ftf = W.editFields({ service: true, local_umask: 18, anon_umask: 63, accept_timeout: 60 }, { octal: W.octalKeys(ftp, ftpAct) });
  assert.deepEqual(ftf.find((x) => x.k === 'local_umask'), { k: 'local_umask', kind: 'octal', initial: '0022' });
  assert.deepEqual(ftf.find((x) => x.k === 'anon_umask'), { k: 'anon_umask', kind: 'octal', initial: '0077' });
  assert.equal(ftf.find((x) => x.k === 'accept_timeout').kind, 'num', '권한 칸이 아닌 수 칸은 그대로');
  const ftc = W.diffChanges(ftf, { local_umask: '027' }).changes;
  assert.deepEqual(ftc, { local_umask: 23 });
  assert.equal(P.planChange('ftphttp', 'ftp.settings', { changes: ftc }).body.local_umask, 23);
  assert.throws(() => P.planChange('ftphttp', 'ftp.settings', { changes: { anon_umask: '022' } }), /0 ~ 7777\(8진수\)/);
  assert.equal(ftp.actions.find((a) => a.key === 'http.settings').octal, null);
  // 다른 동작에는 적지 않는다(8진수 칸이 없는 메뉴 · 동작은 null)
  assert.equal(smb.actions.find((a) => a.key === 'global.settings').octal, null);
  // 서버 판정: 8진수로 적은 칸은 0 ~ 0o7777 정수만 — 글자 · 범위 밖 · 소수는 거부, 적지 않은 칸은 예전처럼 어떤 수든
  const ed = (changes) => P.planChange('smb', 'shares.edit', { row: { id: 'design' }, changes });
  assert.equal(ed({ file_create_mask: 420 }).body.file_create_mask, 420);
  assert.equal(ed({ directory_create_mode: 0 }).body.directory_create_mode, 0);
  assert.equal(ed({ file_create_mode: 0o7777 }).body.file_create_mode, 4095);
  for (const bad of ['0644', 4096, -1, 1.5]) assert.throws(() => ed({ file_create_mask: bad }), /0 ~ 7777\(8진수\)/, String(bad));
  assert.equal(ed({ description: 'x', oplocks: false }).body.oplocks, false);
  assert.throws(() => P.planChange('s3', 'zone.settings', { changes: { bucket_directory_create_mode: 9999 } }), /8진수/);
  assert.equal(P.planChange('s3', 'zone.settings', { changes: { bucket_directory_create_mode: 488 } }).body.bucket_directory_create_mode, 488);
  const f = W.editFields({ name: 's', directory_create_mask: 448 }, { octal: W.octalKeys(smb) });
  assert.deepEqual(f.find((x) => x.k === 'directory_create_mask'), { k: 'directory_create_mask', kind: 'octal', initial: '0700' });
  assert.deepEqual(W.diffChanges(f, { directory_create_mask: '0755' }).changes, { directory_create_mask: 493 });
  // 반증 4차 D1 · D2(재현): 장비 값이 null · 글자 · 범위 밖이어도 웹이 보내는 값을 서버가 받는다(웹 → 서버 왕복)
  //   — 예전엔 null · 글자는 글자 '0755' 로 나가 서버가 거부했고(영영 못 바꿈), 4096 은 10진 칸이라 '0644' 가 644 로 나갔다.
  for (const v of [null, '0755', 'abc', ' abc ', '420', 4096, -1, 1.5]) {
    const ff = W.editFields({ name: 's', file_create_mode: v }, { octal: W.octalKeys(smb, defAct) });
    const { changes } = W.diffChanges(ff, { file_create_mode: '0644' });
    assert.deepEqual(changes, { file_create_mode: 420 }, String(v));
    assert.equal(P.planChange('smb', 'defaults.settings', { changes }).body.file_create_mode, 420, String(v));
  }
  // 반증 6차 F1(재현): 원문 '420' 칸에 '0420' 을 넣으면 272 로 나가고 서버가 받는다('안 바뀜' 으로 빼먹지 않음)
  {
    const ff = W.editFields({ file_create_mask: '420' }, { octal: W.octalKeys(smb, defAct) });
    const { changes } = W.diffChanges(ff, { file_create_mask: '0420' });
    assert.deepEqual(changes, { file_create_mask: 272 });
    assert.equal(P.planChange('smb', 'defaults.settings', { changes }).body.file_create_mask, 272);
  }
});

test('⑧ 엣지 워커 — 지문이 다르면 장비에 보내지 않는다(not-sent) · 같으면 보낸다', async () => {
  const W = await import('../src/agent/onefsOpWorker.js');
  const { config } = await import('../src/config.js');
  const prev = config.agent.name; config.agent.name = 'edge-w';
  const dev = { id: 'dev-w', type: 'isilon', agent: 'edge-w', host: '127.0.0.1', username: 'u', password: 'p' };
  const args = { menu: 'smb', action: 'shares.create', params: { name: 's9', path: '/ifs/data/s9', '@zone': 'System' } };
  const good = P.planFingerprint(P.planChange('smb', 'shares.create', { params: args.params }));
  let sent = 0;
  const request = async () => { sent += 1; return { status: 201, json: { id: 's9' } }; };
  try {
    let r = await W.runOnefsEdgeOp({ kind: 'change', deviceId: 'dev-w', ttlMs: 30_000, args: { ...args, expect: 'f'.repeat(64) } }, { getDevice: () => dev, request });
    assert.equal(r.ok, false); assert.equal(r.code, 'not-sent'); assert.match(r.reason, /판이 달라/);
    assert.equal(sent, 0, '지문이 다르면 장비에 요청하지 않는다');
    r = await W.runOnefsEdgeOp({ kind: 'change', deviceId: 'dev-w', ttlMs: 30_000, args: { ...args, expect: good } }, { getDevice: () => dev, request });
    assert.equal(sent, 1, '같은 지문이면 보낸다');
  } finally { config.agent.name = prev; }
});

test('⑧ 라우트 → 엣지 — 중앙이 실은 지문 = 확인 단계 요청의 지문 · 지금 판 엣지는 그대로 받아 장비에 같은 본문을 보낸다', async () => {
  E._resetForTest();
  const W = await import('../src/agent/onefsOpWorker.js');
  const { config } = await import('../src/config.js');
  const prev = config.agent.name; config.agent.name = 'edge-r';
  const dv = reg.saveDevice({ type: 'isilon', name: 'PL-ISI-E', host: '127.0.0.1', username: 'ro', password: 'ro-pw', opUsername: 'rw', opPassword: 'rw-pw', agent: 'edge-r' });
  const params = { name: 's7', path: '/ifs/data/s7', host_acl: 'deny:ALL', directory_create_mask: '0700' };
  try {
    const pending = call(SA, 'POST', `/${dv.id}/change`, { menu: 'smb', action: 'shares.create', zone: 'System', params, confirm: 'PL-ISI-E' });
    let op = null;
    for (let i = 0; i < 200 && !op; i += 1) { await new Promise((r) => setTimeout(r, 10)); [op] = E.takeOnefsOps('edge-r', undefined, { proto: E.CHANGE_PROTO }); }
    assert.ok(op, '작업이 엣지 앞으로 올라갔다');
    const plan = P.planChange('smb', 'shares.create', { params, zone: 'System' });
    assert.equal(op.args.expect, P.planFingerprint(plan), '확인 단계(미리 보기)와 같은 판정의 지문');
    let sent = null;
    const request = async (_d, o) => { sent = o; return { status: 201, data: { id: 's7' } }; };
    const er = await W.runOnefsEdgeOp(op, { getDevice: () => ({ id: dv.id, type: 'isilon', agent: 'edge-r', host: '127.0.0.1', username: 'u', password: 'p' }), request });
    assert.equal(er.ok, true, JSON.stringify(er));
    assert.deepEqual(sent.body, plan.body, '장비에 보낸 본문 = 확인 단계 본문(호스트 제한 · 8진수 마스크 포함)');
    assert.equal(sent.body.directory_create_mask, 448);
    assert.match(sent.path, /\?zone=System$/, '존 System 도 그대로 싣는다(반증 1)');
    assert.deepEqual(E.completeOnefsOp(op.id, 'edge-r', er), { ok: true });
    const r = await pending;
    assert.equal(r.j.ok, true, r.t);
    assert.equal(r.j.timeline.via, 'edge');
  } finally { config.agent.name = prev; reg.deleteDevice(dv.id); E._resetForTest(); }
});

test('④ /summary — 낡음 판정 재료(judge)는 스토리지 현황과 같은 함수 값 · 엣지 보고 나이(staleMs)를 싣는다(반증 8)', async () => {
  const SM = await import('../src/routes/api/storageMon.js');
  const { storagePollerStatus } = await import('../src/storage/poller.js');
  const dv = reg.saveDevice({ type: 'isilon', name: 'PL-ISI-J', host: '127.0.0.1', username: 'ro', password: 'ro-pw', agent: '' });
  try {
    store.putSnapshot({ deviceId: dv.id, ok: true, collectedAt: Date.now() - 1000, staleMs: 4321, nodes: { count: 0, list: [] } });
    let r = await call(ADM, 'GET', `/${dv.id}/summary`);
    assert.equal(r.s, 200, r.t);
    assert.equal(r.j.summary.staleMs, 4321);
    assert.deepEqual(r.j.judge, { poller: { intervalMs: storagePollerStatus()?.intervalMs ?? null }, pollMsByAgent: SM.pollMsByAgentMap(), edgeIntervals: SM.edgeIntervalsInfo() });
    assert.ok(Number.isFinite(r.j.judge.poller.intervalMs) && r.j.judge.poller.intervalMs > 0, '중앙 주기를 알아야 화면이 낡음을 판정한다');
    assert.ok(Number.isFinite(r.j.judge.edgeIntervals?.push?.ms), '엣지 push 주기(엣지 장비 경계에 더한다)');
    assert.equal(r.j.agent, '');
    store.putSnapshot({ deviceId: dv.id, ok: true, collectedAt: Date.now(), staleMs: '', nodes: { count: 0, list: [] } });
    r = await call(ADM, 'GET', `/${dv.id}/summary`);
    assert.equal(r.j.summary.staleMs, null, "못 읽은 나이는 0 이 아니다('' → null)");
  } finally { store.dropSnapshot(dv.id); reg.deleteDevice(dv.id); }
});

test('⑧ 엣지 인출에 판(proto)을 싣고 · 중앙은 그 값을 그대로 넘긴다(옛 엣지 판별의 배선)', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const w = stripComments(fs.readFileSync(path.join(HERE, '../src/agent/onefsOpWorker.js'), 'utf8'));
  assert.match(w, /\/api\/central\/onefs-ops\?max=\$\{free\}&proto=\$\{CHANGE_PROTO\}/);
  const o = stripComments(fs.readFileSync(path.join(HERE, '../src/routes/central/opsRoutes.js'), 'utf8'));
  assert.match(o, /takeOnefsOps\(req\.centralAuth\.agent, max, \{ proto \}\)/);
  assert.match(o, /const proto = \/\^\[0-9\]\{1,2\}\$\/\.test\(String\(req\.query\.proto \?\? ''\)\) \? Number\(req\.query\.proto\) : 0;/);
});

test('⑧ 화면 배선 — 일반 수정 양식에 8진수 칸 · 변경은 상태를 버리지 않는 쓰기 + 판정 하나 · 연결 태그는 자기 시계(반증 재확인 1 · 4 · 8)', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const ui = stripComments(fs.readFileSync(path.join(HERE, '../../web/src/views/tools/IsilonOnefsTool.jsx'), 'utf8'));
  assert.match(ui, /const octKeys = useMemo\(\(\) => octalKeys\(menu, a\), \[menu, a\]\);/);
  assert.match(ui, /editFields\(genericBase, \{ octal: octKeys \}\)/);
  // 사용자 결정(2026-12-21 반증 5차 E3 '빈 칸 안내 넣기'): 일반 수정 양식의 8진수 칸에 만들기 양식과 같은 빈 칸 안내
  assert.match(ui, /placeholder=\{f\.kind === 'octal' \? OCTAL_PH : undefined\}/);
  {
    const Wt = await import('../../web/src/views/tools/onefsText.js');
    const Mm = await import('../src/onefs/menu.js');
    const smbCreate = Mm.catalogView().menus.find((m) => m.key === 'smb').actions.find((a) => a.key === 'shares.create');
    assert.equal(Wt.OCTAL_PH, smbCreate.fields.find((f) => f.k === 'directory_create_mask').ph, '만들기 양식과 같은 글자');
  }
  assert.match(ui, /V\.previewLines\(pv\?\.v, \{ octal: octKeys \}\)/);
  assert.match(ui, /r = changeOutcome\(await sendJsonStatus\(`\/tools\/isilon-onefs\/\$\{enc\(dev\.id\)\}\/change`/);
  assert.match(ui, /catch \(e\) \{ r = changeOutcome\(null, e\); \}/);
  assert.doesNotMatch(ui, /sendJson\(`\/tools\/isilon-onefs\/\$\{enc\(dev\.id\)\}\/change`/, '변경은 sendJson(4xx 를 던져 상태를 잃는다)으로 보내지 않는다');
  const tag = ui.slice(ui.indexOf('function ConnTag('), ui.indexOf('function deviceFromHash('));
  assert.match(tag, /setInterval\(\(\) => setNow\(Date\.now\(\)\), CONN_TICK_MS\)/);
  assert.match(tag, /clearInterval\(t\)/);
  assert.match(tag, /useEffect\(\(\) => \{ setNow\(Date\.now\(\)\); \}, \[summary, judge, agent\]\)/);
  assert.match(ui, /<ConnTag summary=\{summary\}/);
  assert.equal(ui.replace(tag, '').includes('V.connTag('), false, '연결 태그 판정은 ConnTag 안에서만 — 상위 컴포넌트의 멈춘 시계로 그리지 않는다');
});

test('변경 요청의 끊김 — TLS 가 서기 전에 끊긴 것은 보내지 않은 것이라 ‘결과 모름’ 이 아니고, 붙은 뒤의 끊김 · 시한은 결과 모름이다(코드는 둘 다 ECONNRESET)', async () => {
  const { markNotSent } = await import('../src/util/notSent.js'); const plan = { method: 'POST', path: '/x', body: {}, headers: {} }; const cut = (cause, netCode) => X.runChange({}, plan, { request: async () => { throw Object.assign(new Error('fetch failed'), { transport: true, netCode, cause }); } }).then(() => 'ok', (e) => e.code || 'plain');
  const reset = () => Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
  assert.deepEqual([await cut(markNotSent(reset()), 'ECONNRESET'), await cut(reset(), 'ECONNRESET'), await cut(undefined, 'ECONNRESET'), await cut(undefined, 'ECONNREFUSED'), await cut(undefined, 'UND_ERR_HEADERS_TIMEOUT')], ['plain', 'unknown', 'unknown', 'plain', 'unknown']);
});

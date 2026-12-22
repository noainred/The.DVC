import './_isolateConfig.js';
// 결정 D7(2026-12-19 — 사용자 '법인별 엣지 수는 유동적' · 카드 답 '엣지 이관 화면 하나'): 담당 엣지 일괄 이관.
//   등록부 다섯 곳(스토리지 · SAN · PDU · Veeam · CVP)의 setAgentMany · 모듈 판정(pickTarget · groupItems · edgeSummary) ·
//   실제 관리자 라우터로 게이트 · 검증 · 비밀 승계 · 감사 줄 · 엣지 노드 거절 · 등록부 읽기 오류를 본다.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

let adminRouter; let M; let config; let AUDIT; let RS; let RC; let RP; let RV; let RN;
const FULL = { username: 'root', role: 'admin', scope: {} };
const SCOPED = { username: 'kr-admin', role: 'admin', scope: { vcenters: ['vc-a'] } };
const OPER = { username: 'op', role: 'operator', scope: {} };
const DEMO = { username: 'demo', role: 'admin', scope: {}, demoGuest: true };

async function call(user, method, url, body) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/admin', adminRouter);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/admin${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  } finally { srv.close(); }
}
const write = (name, obj) => fs.writeFileSync(path.join(config.configDir, name), JSON.stringify(obj));
const auditLines = () => (fs.existsSync(AUDIT) ? fs.readFileSync(AUDIT, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const resetAll = () => { RS._resetForTest(); RN._resetForTest(); RP._resetForTest(); RV._resetForTest(); RC._resetForTest(); };

function seed() {
  write('storage-devices.json', { version: 1, devices: [
    { id: 'st-1', type: 'isilon', name: 'isi-kr', host: '10.0.0.1', username: 'u', password: 'pw-st-1', agent: 'edge-old' },
    { id: 'st-2', type: 'unity', name: 'unity-kr', host: '10.0.0.2', username: 'u', password: 'pw-st-2', agent: '' },
  ] });
  write('sanswitch-devices.json', { version: 1, devices: [
    { id: 'san-1', type: 'brocade', name: 'san-kr', host: '10.0.1.1', username: 'u', password: 'pw-san', agent: 'Edge-Old' },
  ] });
  write('pdu-devices.json', { devices: [{ id: 'pdu-1', name: 'pdu-kr', host: '10.0.2.1', username: 'u', password: 'pw-pdu', agent: 'edge-old' }] });
  write('veeam-servers.json', { version: 1, servers: [{ id: 'vb-1', name: 'vbr-kr', host: '10.0.3.1', port: 9419, username: 'u', password: 'pw-vb', agent: 'edge-old', vcenterIds: [] }] });
  write('cvp-servers.json', { version: 1, servers: [
    { id: 'cvp-1', name: 'cvp-kr', host: 'cvp.kr', authMode: 'token', token: 'tk-1', agent: 'edge-old' },
    { id: 'cvp-2', name: 'cvp-kr-dup', host: 'cvp.kr', authMode: 'token', token: 'tk-2', agent: 'edge-new' },
  ] });
  resetAll();
}

before(async () => {
  ({ config } = await import('../src/config.js'));
  AUDIT = path.join(config.configDir, 'audit.ndjson');
  RS = await import('../src/storage/registry.js');
  RN = await import('../src/sanswitch/registry.js');
  RP = await import('../src/pdu/registry.js');
  RV = await import('../src/veeam/registry.js');
  RC = await import('../src/cvp/registry.js');
  M = await import('../src/edgemove/index.js');
  ({ adminRouter } = await import('../src/routes/admin.js'));
  const { issueAgentToken } = await import('../src/central/agentTokens.js');
  issueAgentToken('edge-new');
});

test('setAgentMany — 담당만 바꾸고 비밀은 승계한다(다섯 등록부)', () => {
  seed();
  const r = RS.setAgentMany(['st-1', 'st-2', 'nope', 7], 'edge-new');
  assert.deepEqual(r.changed.map((c) => [c.id, c.from]), [['st-1', 'edge-old'], ['st-2', '']]);
  assert.deepEqual(r.missing, ['nope']);
  assert.equal(RS.getDeviceWithSecret('st-1').password, 'pw-st-1');
  assert.equal(RS.getDeviceWithSecret('st-1').agent, 'edge-new');
  assert.equal(RS.setAgentMany(['st-1'], 'edge-new').same.length, 1, '이미 그 담당이면 same');
  // 파일에도 썼다(메모리만이 아니다)
  RS._resetForTest();
  assert.equal(RS.getDeviceWithSecret('st-2').agent, 'edge-new');
  assert.equal(RN.setAgentMany(['san-1'], '').changed.length, 1);
  assert.equal(RN.getDeviceWithSecret('san-1').agent, '');
  assert.equal(RN.getDeviceWithSecret('san-1').password, 'pw-san');
  assert.equal(RP.setAgentMany(['pdu-1'], 'edge-new').changed.length, 1);
  assert.equal(RP.getDeviceWithSecret('pdu-1').password, 'pw-pdu');
  assert.equal(RV.setAgentMany(['vb-1'], 'edge-new').changed.length, 1);
  assert.equal(RV.getServerWithSecret('vb-1').password, 'pw-vb');
  // 디스크에서 다시 읽어도 새 담당(메모리만이 아니다 — 반증 T1)
  resetAll();
  assert.equal(RN.getDeviceWithSecret('san-1').agent, '');
  assert.equal(RP.getDeviceWithSecret('pdu-1').agent, 'edge-new');
  assert.equal(RV.getServerWithSecret('vb-1').agent, 'edge-new');
  assert.ok(Number(RP.getDeviceWithSecret('pdu-1').updatedAt) > 0, 'PDU 는 고친 시각을 갱신한다');
  // 대소문자만 다르면 같은 엣지 — 이관으로 세지 않는다(반증 L2)
  const ci = RV.setAgentMany(['vb-1'], 'EDGE-NEW');
  assert.equal(ci.changed.length, 0);
  assert.equal(ci.same.length, 1);
});

test('CVP — 같은 주소를 새 담당이 이미 갖고 있으면 옮기지 않는다', () => {
  seed();
  const r = RC.setAgentMany(['cvp-1'], 'EDGE-NEW');
  assert.equal(r.changed.length, 0);
  assert.equal(r.conflict.length, 1);
  assert.equal(RC.getServerWithSecret('cvp-1').agent, 'edge-old');
  const r2 = RC.setAgentMany(['cvp-1'], '');
  assert.equal(r2.changed.length, 1);
  assert.equal(RC.getServerWithSecret('cvp-1').token, 'tk-1');
  RC._resetForTest();
  assert.equal(RC.getServerWithSecret('cvp-1').agent, '', '디스크에도 새 담당');
  // 같은 주소 두 대를 한 번에 같은 새 담당으로 — 한 대만 옮기고 다른 한 대는 중복으로 건너뛴다(반증 T4)
  const r3 = RC.setAgentMany(['cvp-1', 'cvp-2'], 'edge-x');
  assert.equal(r3.changed.length, 1);
  assert.equal(r3.conflict.length, 1);
  const agents = ['cvp-1', 'cvp-2'].map((id) => RC.getServerWithSecret(id).agent.toLowerCase());
  assert.equal(agents.filter((a) => a === 'edge-x').length, 1);
});

test('acceptsOf · refuseKindFor — Veeam 은 개별 토큰 엣지만 · CVP 는 낮은 판 거절(모르는 판은 주의만)', () => {
  const tok = new Set(['edge-a']);
  const a = M.acceptsOf('Edge-A', { tokenAgents: tok, versionOf: () => '3.100.0' });
  assert.equal(a.veeam.state, 'ok');
  assert.equal(a.cvp.state, 'ok');
  const b = M.acceptsOf('edge-b', { tokenAgents: tok, versionOf: () => '2.500.0' });
  assert.equal(b.veeam.state, 'no');
  assert.equal(b.cvp.state, 'no');
  const c = M.acceptsOf('edge-c', { tokenAgents: null, versionOf: () => '' });
  assert.equal(c.veeam.state, 'unknown', '토큰 목록을 못 읽으면 모름(발급 없음이 아니다)');
  assert.equal(c.cvp.state, 'unknown-version');
  assert.ok(M.refuseKindFor('veeam', 'edge-b', b));
  assert.ok(M.refuseKindFor('veeam', 'edge-c', c), '모르면 Veeam 은 막는다');
  assert.ok(M.refuseKindFor('cvp', 'edge-b', b));
  assert.equal(M.refuseKindFor('cvp', 'edge-c', c), null, '판을 모르면 막지 않는다');
  assert.equal(M.refuseKindFor('storage', 'edge-b', b), null);
  assert.equal(M.refuseKindFor('veeam', '', b), null, '중앙은 언제나 받는다');
  seed();
  const r = M.moveDevices(new Map([['veeam', ['vb-1']], ['cvp', ['cvp-1']]]), 'edge-c', { accepts: c });
  const by = Object.fromEntries(r.results.map((x) => [x.kind, x]));
  assert.equal(by.veeam.code, 'target-cannot-accept');
  assert.equal(RV.getServerWithSecret('vb-1').agent, 'edge-old');
  assert.equal(by.cvp.changed.length, 1);
  assert.ok(by.cvp.note, '판을 모르는 엣지로 옮긴 CVP 는 주의를 싣는다');
});

test('pickTarget · groupItems — 목록에 없는 이름 · 틀린 모양은 거절하고 센다', () => {
  assert.equal(M.pickTarget('', ['a']), '');
  assert.equal(M.pickTarget('x'.repeat(65), ['x'.repeat(65)]), null);
  assert.equal(M.pickTarget('  ', ['a']), '');
  assert.equal(M.pickTarget('EDGE-A', ['edge-a']), 'edge-a', '표기는 목록 쪽');
  assert.equal(M.pickTarget('typo', ['edge-a']), null);
  assert.equal(M.pickTarget(null, ['edge-a']), null);
  assert.equal(M.pickTarget(['edge-a'], ['edge-a']), null);
  const g = M.groupItems([{ kind: 'storage', id: 'a' }, { kind: 'storage', id: 'a' }, { kind: 'bogus', id: 'x' }, { kind: 'pdu' }, null, { kind: '__proto__', id: 'y' }]);
  assert.deepEqual([...g.byKind], [['storage', ['a']]]);
  assert.equal(g.malformed, 4);
  assert.equal(M.groupItems(Array.from({ length: M.MAX_ITEMS + 1 }, () => ({ kind: 'pdu', id: 'p' }))).tooMany, true);
});

test('edgeSummary — 아는 엣지 ∪ 등록부 담당 · 대소문자 하나로 · 중앙 직접은 따로 센다', () => {
  const devs = [{ kind: 'storage', agent: 'Edge-A' }, { kind: 'pdu', agent: 'edge-a' }, { kind: 'pdu', agent: '' }, { kind: 'cvp', agent: 'gone' }];
  const s = M.edgeSummary(devs, { known: ['edge-a', 'idle'], lastContact: (n) => (n === 'edge-a' ? 123 : null) });
  const by = Object.fromEntries(s.edges.map((e) => [e.name, e]));
  assert.equal(by['edge-a'].total, 2);
  assert.equal(by['edge-a'].known, true);
  assert.equal(by['edge-a'].lastContact, 123);
  assert.equal(by.idle.total, 0);
  assert.equal(by.gone.known, false, '등록부에만 남은 이름');
  assert.equal(s.central.total, 1);
  assert.equal(s.central.byKind.pdu, 1);
});

test('라우트 — 게이트(범위 · 역할 · 데모)', async () => {
  seed();
  assert.equal((await call(SCOPED, 'GET', '/edge-move')).status, 403);
  assert.equal((await call(OPER, 'GET', '/edge-move')).status, 403);
  const d = await call(DEMO, 'GET', '/edge-move');
  assert.equal(d.status, 403);
  assert.ok(!JSON.stringify(d.body).includes('isi-kr'), '데모 계정에 장비 이름을 싣지 않는다');
  assert.equal((await call(SCOPED, 'POST', '/edge-move', { items: [{ kind: 'storage', id: 'st-1' }], to: '' })).status, 403);
  assert.equal((await call(DEMO, 'POST', '/edge-move', { items: [{ kind: 'storage', id: 'st-1' }], to: '' })).status, 403, '데모 계정 옮기기(반증 T2)');
  const W = { username: 'w', role: 'admin', scope: { vcenters: [], writeVcenters: ['vc-a'] } };
  assert.equal((await call(W, 'GET', '/edge-move')).status, 403, '쓰기 범위만 좁힌 계정도 막는다(반증 T3)');
  assert.equal((await call(W, 'POST', '/edge-move', { items: [{ kind: 'storage', id: 'st-1' }], to: '' })).status, 403);
  assert.equal(RS.getDeviceWithSecret('st-1').agent, 'edge-old');
});

test('라우트 — 목록은 비밀 없이, 옮기기는 감사 줄과 함께', async () => {
  seed();
  const g = await call(FULL, 'GET', '/edge-move');
  assert.equal(g.status, 200);
  assert.equal(g.body.isEdge, false);
  const txt = JSON.stringify(g.body);
  for (const sec of ['pw-st-1', 'pw-san', 'pw-pdu', 'pw-vb', 'tk-1']) assert.ok(!txt.includes(sec), `비밀 ${sec} 가 응답에 없다`);
  assert.equal(g.body.devices.length, 7);
  const names = g.body.edges.map((e) => e.name.toLowerCase());
  assert.ok(names.includes('edge-new') && names.includes('edge-old'));
  assert.equal(g.body.edges.filter((e) => e.name.toLowerCase() === 'edge-old').length, 1, "'edge-old' · 'Edge-Old' 는 한 엣지");

  const before = auditLines().length;
  const bad = await call(FULL, 'POST', '/edge-move', { items: [{ kind: 'storage', id: 'st-1' }], to: 'typo-edge' });
  assert.equal(bad.status, 400);
  assert.equal(RS.getDeviceWithSecret('st-1').agent, 'edge-old', '거절이면 아무것도 바꾸지 않는다');
  assert.equal((await call(FULL, 'POST', '/edge-move', { items: [], to: '' })).status, 400);
  const ro = await call(FULL, 'POST', '/edge-move', { items: [{ kind: 'storage', id: 'st-2' }], to: 'edge-old' });
  assert.equal(ro.status, 400, '등록부에만 남은 이름(중앙이 모르는 엣지)으로는 옮기지 않는다(반증 M2)');
  assert.equal(RS.getDeviceWithSecret('st-2').agent, '');

  const r = await call(FULL, 'POST', '/edge-move', { items: [{ kind: 'storage', id: 'st-1' }, { kind: 'pdu', id: 'pdu-1' }, { kind: 'cvp', id: 'cvp-1' }, { kind: 'x', id: 'y' }], to: 'EDGE-NEW' });
  assert.equal(r.status, 200);
  assert.equal(r.body.to, 'edge-new');
  assert.equal(r.body.malformed, 1);
  const byKind = Object.fromEntries(r.body.results.map((x) => [x.kind, x]));
  assert.equal(byKind.storage.changed, 1);
  assert.equal(byKind.pdu.changed, 1);
  assert.equal(byKind.cvp.changed, 0);
  assert.equal(byKind.cvp.conflict.length, 1);
  assert.equal(RS.getDeviceWithSecret('st-1').agent, 'edge-new');
  assert.equal(RS.getDeviceWithSecret('st-1').password, 'pw-st-1');
  const lines = auditLines().slice(before).filter((l) => l.action === '담당 엣지 이관');
  assert.equal(lines.length, 2, '옮긴 장비마다 한 줄(CVP 는 옮기지 않아 줄이 없다)');
  const st = lines.find((l) => String(l.target).includes('[st-1]'));
  assert.equal(st.detail, 'edge-old → edge-new', '전후 값');
  assert.match(st.target, /^스토리지 isi-kr \[st-1\]$/);
  assert.equal(st.user, 'root');
  assert.ok(auditLines().slice(before).some((l) => l.action === '담당 엣지 이관 건너뜀' && /cvp-kr \[cvp-1\]/.test(l.detail)), '건너뛴 것도 남긴다');
});

test('라우트 — 엣지 노드에서는 옮기지 않는다(409)', async () => {
  seed();
  const prev = config.agent.centralUrl;
  config.agent.centralUrl = 'https://central.example:8443';
  try {
    const r = await call(FULL, 'POST', '/edge-move', { items: [{ kind: 'storage', id: 'st-1' }], to: '' });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'edge-node');
    assert.equal(RS.getDeviceWithSecret('st-1').agent, 'edge-old');
  } finally { config.agent.centralUrl = prev; }
});

test('라우트 — 못 읽은 등록부는 목록에서 따로 세고 그 종류만 거절한다', async () => {
  seed();
  fs.writeFileSync(path.join(config.configDir, 'pdu-devices.json'), '{ not json');
  RP._resetForTest();
  const g = await call(FULL, 'GET', '/edge-move');
  assert.deepEqual(g.body.unreadable.map((u) => u.kind), ['pdu']);
  assert.equal(g.body.devices.filter((d) => d.kind === 'pdu').length, 0);
  const r = await call(FULL, 'POST', '/edge-move', { items: [{ kind: 'pdu', id: 'pdu-1' }, { kind: 'storage', id: 'st-1' }], to: '' });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, false);
  const byKind = Object.fromEntries(r.body.results.map((x) => [x.kind, x]));
  assert.ok(byKind.pdu.error);
  assert.equal(byKind.storage.changed, 1);
  assert.ok(auditLines().some((l) => l.action === '담당 엣지 이관 실패' && l.target === 'PDU'));
  const only = await call(FULL, 'POST', '/edge-move', { items: [{ kind: 'pdu', id: 'pdu-1' }], to: '' });
  assert.equal(only.status, 409, '모든 종류가 실패하면 409');
});

test('라우트 — 등록부 읽기 오류(EISDIR)도 그 종류만 거절하고 원본을 덮지 않는다', async () => {
  seed();
  const f = path.join(config.configDir, 'veeam-servers.json');
  fs.rmSync(f); fs.mkdirSync(f);
  RV._resetForTest();
  try {
    const g = await call(FULL, 'GET', '/edge-move');
    assert.ok(g.body.unreadable.some((u) => u.kind === 'veeam'));
    const r = await call(FULL, 'POST', '/edge-move', { items: [{ kind: 'veeam', id: 'vb-1' }], to: '' });
    assert.equal(r.status, 409);
    assert.ok(fs.statSync(f).isDirectory(), '원본(디렉터리)을 그대로 둔다');
  } finally { fs.rmSync(f, { recursive: true, force: true }); RV._resetForTest(); }
});

test('라우트 — CVP 를 옮기면 옛 담당의 열린 장애를 지우고 새 담당 행은 남긴다(반증 M3)', async () => {
  seed();
  const cdb = await import('../src/cvp/db.js');
  const now = Date.now();
  const s0 = await cdb.saveDevices({ agent: 'edge-old', cvpId: 'cvp-1', devices: [{ key: 'SN1', hostname: 'sw1', ts: now, ports: [] }] });
  if (s0?.unavailable) return;   // sqlite 없는 환경
  const { openRawDb } = await import('./_rawDb.js');
  const d = openRawDb(path.join(config.configDir, 'cvp.db'));
  const ins = d.prepare("INSERT INTO cvp_fault_state (agent,cvp_id,device_key,fault_key,kind,state,first_seen,last_seen) VALUES (?,'cvp-1','SN1',?,'psu','fault',?,?)");
  ins.run('Edge-Old', 'psu:P1', now - 1000, now - 10);
  ins.run('edge-new', 'psu:P2', now - 1000, now - 10);
  ins.run('', 'psu:P3', now - 1000, now - 10);
  const r = await call(FULL, 'POST', '/edge-move', { items: [{ kind: 'cvp', id: 'cvp-1' }], to: '' });
  assert.equal(r.status, 200);
  assert.equal(r.body.results[0].changed, 1);
  assert.equal(r.body.cvpFaultCleanup.removed, 2);
  const left = d.prepare("SELECT agent FROM cvp_fault_state WHERE cvp_id='cvp-1'").all().map((x) => x.agent);
  assert.deepEqual(left, [''], '새 담당(중앙 직접 = 빈 이름) 행만 남는다');
  d.close();
});

test('결정 D7(12-22 권고) — 이 화면의 지난 이관: 작업 기록의 이관 줄(옮김 · 건너뜀 · 실패)만 최신 먼저 · 같은 게이트', async () => {
  seed();
  fs.rmSync(AUDIT, { force: true });
  const AU = await import('../src/audit.js');
  AU._resetAuditChainForTest?.();
  AU.logAudit({ user: 'root', action: '스토리지 장비 저장', target: 'x' });
  const mv = await call(FULL, 'POST', '/edge-move', { items: [{ kind: 'storage', id: 'st-1' }, { kind: 'storage', id: 'nope' }], to: 'edge-new' });
  assert.equal(mv.status, 200, JSON.stringify(mv.body));
  const h = await call(FULL, 'GET', '/edge-move/history');
  assert.equal(h.status, 200, JSON.stringify(h.body));
  assert.ok(h.body.items.length >= 2);
  assert.ok(h.body.items.every((e) => e.action.startsWith('담당 엣지 이관')), '다른 작업 줄은 싣지 않는다');
  assert.ok(h.body.items.some((e) => e.action === '담당 엣지 이관' && /st-1/.test(e.target)));
  assert.ok(h.body.items.some((e) => e.action === '담당 엣지 이관 건너뜀'));
  for (const u of [SCOPED, OPER, DEMO]) assert.equal((await call(u, 'GET', '/edge-move/history')).status, 403, u.username);
  assert.equal((await call(FULL, 'GET', '/edge-move/history?limit=1')).body.items.length, 1);
});

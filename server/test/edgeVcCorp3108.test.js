import './_isolateConfig.js';
// v3.108.0(vCenter 법인 전환 2단계 — 시안 docs/design/corp-federation-vcenter '전환 절차 가' · 결정 V2 · V3 · V4 · 사용자 '4단계까지 진행해'):
//   '법인 관리' 표지(registry.js) · 잠금 · 전환/되돌림(central/vcCorp.js) · 요약 반영 · 대조 상태 'corp' · 라우트 게이트 · 로컬 수집기 거절을 실제로 부른다.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TOKEN = 'shared-central-token-3108';
process.env.CENTRAL_TOKEN = TOKEN;
const COLLECTOR_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lc3108-'));
process.env.LOCAL_COLLECTOR_DIR = COLLECTOR_DIR;

let R; let C; let V; let config; let srv; let base; let TOK_PL; let TOK_US; let audit; let LC; let WEB;

before(async () => {
  ({ config } = await import('../src/config.js'));
  R = await import('../src/central/edgeVcRegistry.js');
  C = await import('../src/central/vcCorp.js');
  V = await import('../src/vcenter/registry.js');
  audit = await import('../src/audit.js');
  LC = await import('../src/localCollector/assign.js');
  WEB = await import('../../web/src/views/edgeVcRegistryText.js');
  const auth = await import('../src/auth/auth.js');
  const express = (await import('express')).default;
  const { centralRouter } = await import('../src/routes/central.js');
  const { adminRouter } = await import('../src/routes/admin.js');
  auth.createUser({ username: 'sadm3108', role: 'admin', name: 'S', scope: { vcenters: ['vc-pl'] } }, { trusted: true });
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/central', centralRouter);
  app.use((req, _r, n) => {
    const name = req.headers['x-u'];
    if (name === 'full') req.user = { username: 'full', role: 'admin', scope: null };
    else if (name === 'demo') req.user = { username: 'demo', role: 'admin', scope: null, demoGuest: true };
    else if (name) { const u = auth.listUsers().find((x) => x.username === name); req.user = u ? { username: u.username, role: u.role, scope: u.scope } : null; }
    n();
  });
  app.use('/api/admin', adminRouter);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}`;
  const { issueAgentToken } = await import('../src/central/agentTokens.js');
  TOK_PL = issueAgentToken('edge-pl').token;
  TOK_US = issueAgentToken('edge-us').token;
});
after(() => { srv?.close(); try { fs.rmSync(COLLECTOR_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const VCF = () => path.join(config.configDir, 'vcenters.json');
const readReg = () => JSON.parse(fs.readFileSync(VCF(), 'utf8')).vcenters;
const item = (id, host, name = '', extra = {}) => ({ id, host, name, enabled: true, maintenance: false, location: { city: '', country: '', lat: null, lon: null }, ...extra });
const report = (token, body) => fetch(`${base}/api/central/vc-registry-report`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': token }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
// 반증 v3.111-V6: 전환 실행은 미리 본 { id: 담당 엣지 }(expect)가 있어야 한다 — 화면처럼 먼저 미리 보고 그 결과로 실행하는 도우미(expect 를 직접 주면 그대로).
const adm = async (method, p, body, u = 'full') => {
  if (p === '/vcenter-edge-registry/convert' && body && body.dryRun !== true && !body.expect && Array.isArray(body.ids)) {
    const pre = await adm0(method, p, { ...body, dryRun: true }, u);
    if (pre.status === 200 && pre.body?.plan) body = { ...body, expect: Object.fromEntries(pre.body.plan.map((x) => [x.id, x.agent])) };
    else body = { ...body, expect: {} };
  }
  return adm0(method, p, body, u);
};
const adm0 = (method, p, body, u = 'full') => fetch(`${base}/api/admin${p}`, { method, headers: { 'Content-Type': 'application/json', 'x-u': u }, ...(body ? { body: JSON.stringify(body) } : {}) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
let gen = 1000;

beforeEach(() => {
  R._resetEdgeVcRegistryForTest();
  fs.rmSync(path.join(config.configDir, 'edge-vc-registry.json'), { force: true, recursive: true });
  fs.writeFileSync(VCF(), JSON.stringify({ vcenters: [
    { id: 'vc-pl', name: 'PL old', host: 'https://vc-pl.example/sdk', username: 'admin@vsphere.local', password: 'S3cret-pl', collectMode: 'site', enabled: true, maintenance: false, location: { region: 'EMEA', city: 'Old', country: 'PL' } },
    { id: 'vc-us', name: 'US', host: 'https://vc-us.example', username: 'u', password: 'p-us', collectMode: 'site', location: { region: 'AMER' } },
    { id: 'vc-kr', name: 'KR', host: 'https://vc-kr.example', username: 'u', password: 'p-kr', collectMode: 'direct', location: { region: 'APAC' } },
  ] }, null, 2));
});

test('전환 미리 보기 → 실행: 일치 항목만 · 중앙 계정 · 비밀번호를 지우고 이름 · 위치 · 켜짐은 엣지 값, 지역 · 경로는 중앙 값(V2 · V3)', async () => {
  assert.equal((await report(TOK_PL, { gen: ++gen, items: [item('vc-pl', 'https://VC-PL.example', 'Poland', { location: { city: 'Warsaw', country: 'PL', lat: 52.2, lon: 21 } }), item('vc-kr', 'https://vc-kr.example', 'KR')] })).status, 200);
  const pre = await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-pl', 'vc-kr', 'vc-us', 'nope'], dryRun: true });
  assert.equal(pre.status, 200, JSON.stringify(pre.body));
  assert.deepEqual(pre.body.plan.map((p) => [p.id, p.agent, p.removePassword, p.removeUsername]), [['vc-pl', 'edge-pl', true, true]]);
  assert.equal(pre.body.passwords, 1);
  assert.deepEqual(pre.body.skipped.map((x) => x.id).sort(), ['nope', 'vc-kr', 'vc-us'], '직접 수집(양쪽 등록) · 요약 없음 · 없는 id 는 제외(사유와 함께)');
  assert.ok(readReg().find((v) => v.id === 'vc-pl').password, '미리 보기는 아무것도 바꾸지 않는다');
  const run = await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-pl'] });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.deepEqual(run.body.converted.map((c) => c.id), ['vc-pl']);
  const v = readReg().find((x) => x.id === 'vc-pl');
  assert.equal(v.managedBy, 'corp'); assert.equal(v.corpAgent, 'edge-pl'); assert.ok(v.corpSince > 0);
  assert.equal(v.password, ''); assert.equal(v.username, '');
  assert.ok(!fs.readFileSync(VCF(), 'utf8').includes('S3cret-pl'), '비밀번호가 파일에서 사라진다');
  assert.equal(v.name, 'Poland'); assert.equal(v.location.city, 'Warsaw'); assert.equal(v.location.lat, 52.2);
  assert.equal(v.location.region, 'EMEA', '지역(귀속)은 중앙 값');
  assert.equal(v.host, 'https://vc-pl.example/sdk', '같은 곳이면 중앙 주소(경로 포함)를 둔다');
  assert.equal(v.collectMode, 'site');
  assert.ok(audit.listAudit({ q: 'vc-pl', limit: 50 }).items.some((a) => a.action === 'vCenter 법인 관리로 전환'), '작업 기록 한 줄');
  const cmp = await adm('GET', '/vcenter-edge-registry');
  const row = cmp.body.rows.find((r) => r.id === 'vc-pl');
  assert.equal(row.state, 'corp'); assert.equal(row.central.managedBy, 'corp'); assert.equal(row.central.corpAgent, 'edge-pl');
  assert.equal(row.convertible, false);
  const again = await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-pl'] });
  assert.equal(again.body.converted, undefined); assert.equal(again.body.skipped[0].id, 'vc-pl', '이미 전환한 것은 다시 하지 않는다');
});

test('전환을 막는 경우 — 자료 주인 엣지 다름 · 낡은 요약 · 못 읽는 엣지 · 로컬 수집 프로세스', async () => {
  const now = 10_000_000;
  const central = [{ id: 'a', collectMode: 'site', host: 'https://a.example' }, { id: 'b', collectMode: 'site', host: 'https://b.example' }, { id: 'c', collectMode: 'site', host: 'https://c.example' }];
  const edges = [
    { agent: 'E1', recvAt: now - 1000, unreadable: null, items: [item('a', 'https://a.example')] },
    { agent: 'E2', recvAt: now - R.EDGE_VC_STALE_MS - 5, unreadable: null, items: [item('b', 'https://b.example')] },
    { agent: 'E3', recvAt: now - 1000, unreadable: { code: 'EIO', since: now }, items: [item('c', 'https://c.example')] },
  ];
  const r = R.compareVcRegistries({ central, edges, owners: new Map([['a', 'other']]), now });
  const by = Object.fromEntries(r.rows.map((x) => [x.id, x]));
  assert.equal(by.a.state, 'match'); assert.equal(by.a.convertible, false); assert.match(by.a.blockReason, /자료 주인/);
  assert.equal(by.b.convertible, false); assert.match(by.b.blockReason, /낡/);
  assert.equal(by.c.convertible, false); assert.match(by.c.blockReason, /못 읽/);
  // 로컬 수집 프로세스(중앙 자신의 수집)는 법인이 아니다
  fs.writeFileSync(path.join(COLLECTOR_DIR, 'portal.env'), 'LOCAL_COLLECTOR=1\nAGENT_NAME=edge-pl\n');
  try {
    assert.equal((await report(TOK_PL, { gen: ++gen, items: [item('vc-pl', 'https://vc-pl.example')] })).status, 200);
    const pre = await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-pl'], dryRun: true });
    assert.equal(pre.body.plan.length, 0); assert.match(pre.body.skipped[0].reason, /로컬 수집 프로세스/);
  } finally { fs.rmSync(path.join(COLLECTOR_DIR, 'portal.env'), { force: true }); }
});

test('법인 관리 항목 잠금 — 주소 · 계정 · 비밀번호 · 이름 · 위치 · 수집 설정은 거절, 지역 · 점검중은 허용 · 가져오기는 건드리지 않음', async () => {
  await report(TOK_PL, { gen: ++gen, items: [item('vc-pl', 'https://vc-pl.example', 'Poland')] });
  assert.equal((await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-pl'] })).status, 200);
  const put = (body) => adm('PUT', '/vcenters/vc-pl', body);
  for (const [body, label] of [[{ host: 'https://evil.example' }, '주소'], [{ password: 'x' }, '비밀번호'], [{ username: 'root' }, '계정'], [{ name: 'X' }, '이름'],
    [{ location: { city: 'Seoul' } }, '도시'], [{ collectMode: 'direct' }, '수집 방식'], [{ enabled: false }, '수집 사용'], [{ pollIntervalSec: 60 }, '수집 주기']]) {
    const r = await put(body);
    assert.equal(r.status, 400, label); assert.equal(r.body.code, 'corp-locked', label); assert.ok(r.body.locked.includes(label), `${label}: ${JSON.stringify(r.body.locked)}`);
  }
  // 반증 1: 화면 그대로의 본문(같은 값 · 빈 수치) · 점검중 버튼 본문은 잠금에 걸리지 않는다
  const cur = readReg().find((x) => x.id === 'vc-pl');
  assert.equal((await put({ maintenance: true, password: '' })).status, 200, '점검중 버튼');
  assert.equal((await put({ name: cur.name, host: cur.host, username: '', pollIntervalSec: '', timeoutMs: '', enabled: true, collectMode: 'site', location: { region: 'EMEA', city: '', lat: '' } })).status, 200, '같은 값');
  const ok = await put({ location: { region: 'APAC' }, maintenance: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const v = readReg().find((x) => x.id === 'vc-pl');
  assert.equal(v.location.region, 'APAC'); assert.equal(v.maintenance, true); assert.equal(v.managedBy, 'corp'); assert.equal(v.name, 'Poland');
  assert.equal(v.username, '', '계정 칸이 비어도 저장된다(법인 관리)');
  const imp = V.importVcenters([{ id: 'vc-pl', name: 'X', host: 'https://x.example', username: 'u', password: 'pw' }], 'merge');
  assert.equal(imp.ok, true); assert.equal(imp.skipped[0].id, 'vc-pl');
  const rep = V.importVcenters([{ id: 'vc-new', name: 'N', host: 'https://n.example', username: 'u', password: 'pw' }], 'replace');
  assert.equal(rep.ok, true);
  assert.deepEqual(readReg().map((x) => x.id).sort(), ['vc-new', 'vc-pl'], '전체 교체도 법인 관리 항목은 남긴다');
  const lc = LC.setLocalCollectorVcenters(['vc-pl']);
  assert.equal(lc.ok, false);   // 폴더가 없어 먼저 거절될 수 있다 — 아래에서 표지 폴더로 다시
  fs.writeFileSync(path.join(COLLECTOR_DIR, 'portal.env'), 'LOCAL_COLLECTOR=1\nAGENT_NAME=lc\n');
  try {
    const r2 = LC.setLocalCollectorVcenters(['vc-pl']);
    assert.equal(r2.ok, false); assert.equal(r2.status, 409); assert.match(r2.reason, /법인 관리/);
    assert.equal(readReg().find((x) => x.id === 'vc-pl').collectMode, 'site', '거절하면 아무것도 바꾸지 않는다');
  } finally { fs.rmSync(path.join(COLLECTOR_DIR, 'portal.env'), { force: true }); }
});

test('요약 반영 — 담당 엣지가 이름 · 주소 · 위치 · 켜짐을 바꾸면 따라 고친다 · 못 읽음 · 다른 엣지는 반영하지 않는다 · 요약에서 빠져도 지우지 않는다', async () => {
  await report(TOK_PL, { gen: ++gen, items: [item('vc-pl', 'https://vc-pl.example', 'Poland')] });
  await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-pl'] });
  const r1 = await report(TOK_PL, { gen: ++gen, items: [item('vc-pl', 'https://vc-pl2.example:8443', 'Poland 2', { enabled: false, location: { city: 'Krakow', country: 'PL', lat: 50, lon: 19.9 } })] });
  assert.equal(r1.status, 200); assert.deepEqual(r1.body.corpSync, { changed: 1 });
  let v = readReg().find((x) => x.id === 'vc-pl');
  assert.deepEqual([v.name, v.host, v.enabled, v.location.city, v.location.region, v.password, v.username], ['Poland 2', 'https://vc-pl2.example:8443', false, 'Krakow', 'EMEA', '', '']);
  await report(TOK_US, { gen: ++gen, items: [item('vc-pl', 'https://hijack.example', 'Hijack')] });
  assert.equal(readReg().find((x) => x.id === 'vc-pl').host, 'https://vc-pl2.example:8443', '담당이 아닌 엣지의 요약은 반영하지 않는다');
  { // 못 읽음 보고는 마지막 목록을 지금 등록으로 쓰지 않는다 — 중앙 값을 엣지의 옛 값으로 되돌리지 않는다
    const all = JSON.parse(fs.readFileSync(VCF(), 'utf8'));
    all.vcenters.find((x) => x.id === 'vc-pl').name = 'Manual';
    fs.writeFileSync(VCF(), JSON.stringify(all));
  }
  const u = await report(TOK_PL, { gen: ++gen, unreadable: { code: 'EIO' } });
  assert.equal(u.status, 200);
  assert.equal(readReg().find((x) => x.id === 'vc-pl').name, 'Manual');
  await report(TOK_PL, { gen: ++gen, items: [] });
  v = readReg().find((x) => x.id === 'vc-pl');
  assert.equal(v.managedBy, 'corp', '요약에서 빠져도 지우지 않는다(3단계 표시)');
  const cmp = await adm('GET', '/vcenter-edge-registry');
  const row = cmp.body.rows.find((x) => x.id === 'vc-pl');
  assert.equal(row.state, 'corp-deleted', 'v3.109: 담당 엣지의 확실한 목록에서 빠졌다 — 법인에서 삭제됨(V5)'); assert.ok(row.flags.includes('conflict'), 'v3.111(V11): 담당이 아닌 엣지가 같은 id 를 올리면 충돌 표지(담당은 그대로)'); assert.equal(row.central.corpAgent, 'edge-pl');
});

test('되돌림 — 표지만 떼고 수집 방식은 site 그대로 · 작업 기록 · 법인 관리가 아니면 404', async () => {
  await report(TOK_PL, { gen: ++gen, items: [item('vc-pl', 'https://vc-pl.example', 'Poland')] });
  await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-pl'] });
  const r = await adm('POST', '/vcenter-edge-registry/revert', { id: 'vc-pl' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const v = readReg().find((x) => x.id === 'vc-pl');
  assert.equal(v.managedBy, undefined); assert.equal(v.corpAgent, undefined); assert.equal(v.collectMode, 'site'); assert.equal(v.password, '');
  assert.ok(audit.listAudit({ q: 'vc-pl', limit: 50 }).items.some((a) => a.action === 'vCenter 중앙 관리로 되돌림'));
  assert.equal((await adm('POST', '/vcenter-edge-registry/revert', { id: 'vc-pl' })).status, 404);
  // 되돌린 뒤에는 일반 항목 — 계정이 없으면 수정이 계정을 요구한다(중앙 직접 수집으로 돌리려면 다시 넣는다)
  const put = await adm('PUT', '/vcenters/vc-pl', { collectMode: 'direct' });
  assert.equal(put.status, 400); assert.match(put.body.reason, /username/);
});

test('대조 상태 키 · 표지 문구는 서버와 화면이 같다(판정 코어 하나)', () => {
  assert.deepEqual(Object.keys(WEB.STATE_TONE).sort(), Object.keys(R.VC_COMPARE_STATES).sort());
  for (const f of ['central-password', 'host-diff', 'owner-diff', 'owner-unreadable', 'owner-stale', 'stale-dup', 'corp-not-listed', 'conflict', 'shared-token', 'dismissed']) assert.ok(WEB.FLAG_TEXT[f], f);
});

test('반증 1 — 도시가 있고 좌표가 없는(지오코딩되는) 법인 항목 · 앞뒤 공백 도시 · 범위 밖 시한이어도 점검중 · 지역 저장이 된다', async () => {
  const all = JSON.parse(fs.readFileSync(VCF(), 'utf8'));
  all.vcenters.find((x) => x.id === 'vc-pl').timeoutMs = 500;   // 옛 등록부의 범위 밖 값
  fs.writeFileSync(VCF(), JSON.stringify(all));
  await report(TOK_PL, { gen: ++gen, items: [item('vc-pl', 'https://vc-pl.example', 'Poland', { location: { city: ' Warsaw ', country: 'Poland', lat: null, lon: null } })] });
  assert.equal((await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-pl'] })).status, 200);
  let v = readReg().find((x) => x.id === 'vc-pl');
  assert.equal(v.location.city, 'Warsaw', '도시 앞뒤 공백은 떼고 옮긴다');
  assert.equal(v.location.lat, undefined, '좌표가 없으면 없음(0 이 아니다)');
  const r = await adm('PUT', '/vcenters/vc-pl', { maintenance: true, password: '' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const r2 = await adm('PUT', '/vcenters/vc-pl', { location: { region: 'APAC' } });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  v = readReg().find((x) => x.id === 'vc-pl');
  assert.deepEqual([v.maintenance, v.location.region, v.location.lat, v.timeoutMs], [true, 'APAC', undefined, 500], '저장값에서 지역 · 점검중만 바뀐다(지오코딩 · 보정 없음)');
  assert.equal((await adm('PUT', '/vcenters/vc-pl', { location: { region: '' } })).status, 400, '빈 지역은 거절');
});

test('반증 2 · 3 · 5 — 같은 요약도 매번 대조해 반영 · 연결 점검에 비밀번호 없음 오탐 없음 · 다른 저장소의 같은 vCenter 계정을 미리 보기에 센다', async () => {
  await report(TOK_PL, { gen: ++gen, items: [item('vc-pl', 'https://vc-pl.example', 'Poland')] });
  await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-pl'] });
  const all = JSON.parse(fs.readFileSync(VCF(), 'utf8'));
  all.vcenters.find((x) => x.id === 'vc-pl').name = 'Drifted';
  fs.writeFileSync(VCF(), JSON.stringify(all));
  const same = await report(TOK_PL, { gen: ++gen, items: [item('vc-pl', 'https://vc-pl.example', 'Poland')] });
  assert.equal(same.body.changed, false); assert.deepEqual(same.body.corpSync, { changed: 1 }, '요약이 같아도 중앙 값이 다르면 맞춘다(한 번 실패한 반영이 남지 않게)');
  assert.equal(readReg().find((x) => x.id === 'vc-pl').name, 'Poland');
  assert.ok(audit.listAudit({ q: 'vc-pl', limit: 50 }).items.some((a) => a.action === '법인 관리 vCenter 엣지 요약 반영' && /Drifted → Poland/.test(a.detail)), '무엇이 바뀌었는지 작업 기록');
  const again = await report(TOK_PL, { gen: ++gen, items: [item('vc-pl', 'https://vc-pl.example', 'Poland')] });
  assert.deepEqual(again.body.corpSync, { changed: 0 }, '같으면 쓰지 않는다');
  const { buildSettingsTargets } = await import('../src/linkcheck/settingsLinks.js');
  const { configFindings } = await import('../src/linkcheck/remedy.js');
  const st = await buildSettingsTargets({ vcenters: V.listRegistry() });
  const tg = st.targets.find((x) => x.ref === 'vc-pl');
  assert.ok(tg, '대상 목록에 있다'); assert.equal(tg.agent, 'edge-pl', '담당 엣지 = corpAgent');
  assert.ok(!configFindings(tg).some((f) => f.code === 'no-password'), '법인 관리 항목은 비밀번호 없음이 정상');
  const us = st.targets.find((x) => x.ref === 'vc-us');
  assert.ok(us && configFindings({ ...us, facts: { ...us.facts, hasPassword: false } }).some((f) => f.code === 'no-password'), '대조군: 일반 항목은 그대로 판정');
  // 다른 저장소(에이전트 배포 대상의 GPU 게스트 자동 구성)에 같은 vCenter 계정
  const D = await import('../src/agent/deployRegistry.js');
  D.saveTarget({ host: '10.9.9.9', port: 22, username: 'root', password: 'x', agentName: 'gpu-node', gpuGuest: { enabled: true, vcenterId: 'vc-us', vcenterHost: 'https://vc-us.example', vcenterUser: 'u', vcenterPass: 'pw' } });
  await report(TOK_US, { gen: ++gen, items: [item('vc-us', 'https://vc-us.example', 'US')] });
  const pre = await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-us'], dryRun: true });
  assert.deepEqual(pre.body.plan[0].otherSecrets, ['gpu-node']);
});

test('반증 4 · 6 — 되돌린 항목도 점검중 · 지역은 바로 고친다(계정은 직접 수집으로 바꿀 때만 필수)', async () => {
  await report(TOK_PL, { gen: ++gen, items: [item('vc-pl', 'https://vc-pl.example', 'Poland')] });
  await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-pl'] });
  await adm('POST', '/vcenter-edge-registry/revert', { id: 'vc-pl' });
  const r = await adm('PUT', '/vcenters/vc-pl', { maintenance: true, password: '' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
});

test('게이트 — 범위 관리자 · 데모 계정 403 · 형식 오류 400 · 등록부를 못 읽으면 503', async () => {
  for (const u of ['sadm3108', 'demo']) {
    assert.equal((await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-pl'], dryRun: true }, u)).status, 403, u);
    assert.equal((await adm('POST', '/vcenter-edge-registry/revert', { id: 'vc-pl' }, u)).status, 403, u);
  }
  assert.equal((await adm('POST', '/vcenter-edge-registry/convert', { ids: 'vc-pl' })).status, 400);
  assert.equal((await adm('POST', '/vcenter-edge-registry/convert', { ids: [1] })).status, 400);
  assert.equal((await adm('POST', '/vcenter-edge-registry/revert', {})).status, 400);
  // 마지막 시험 — 손상 표지는 저장으로만 풀린다(v2.612 규약)
  fs.writeFileSync(VCF(), '{broken');
  const r = await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-pl'], dryRun: true });
  assert.equal(r.status, 503); assert.equal(r.body.code, 'registryUnreadable');
  assert.equal((await adm('POST', '/vcenter-edge-registry/revert', { id: 'vc-pl' })).status, 503);
  for (const n of fs.readdirSync(config.configDir)) if (n.startsWith('vcenters.json.corrupt')) fs.rmSync(path.join(config.configDir, n), { force: true });
});

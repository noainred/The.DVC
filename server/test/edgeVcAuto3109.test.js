import './_isolateConfig.js';
// v3.109.0(vCenter 법인 전환 3단계 — 시안 docs/design/corp-federation-vcenter '새 vCenter 자동 표시' · 결정 V1 · V3 · V5 · 사용자 '4단계까지 진행해'):
//   엣지별 기본값(central/edgeVcDefaults.js) · 자동 등록 · 승인 대기 승인 · '법인에서 삭제됨' 판정과 확인 후 지우기 · 엣지에 돌려주는 중앙 보기를 실제 라우트로 부른다.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TOKEN = 'shared-central-token-3109';
process.env.CENTRAL_TOKEN = TOKEN;
const COLLECTOR_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lc3109-'));
process.env.LOCAL_COLLECTOR_DIR = COLLECTOR_DIR;

let R; let D; let C; let DC; let INV; let STORE; let config; let srv; let base; let TOK_PL; let TOK_US; let TOK_LC; let audit; let PUSH; let WEB;

before(async () => {
  ({ config } = await import('../src/config.js'));
  R = await import('../src/central/edgeVcRegistry.js');
  D = await import('../src/central/edgeVcDefaults.js');
  C = await import('../src/central/vcCorp.js');
  DC = await import('../src/datacenter/store.js');
  INV = await import('../src/central/inventory.js');
  audit = await import('../src/audit.js');
  PUSH = await import('../src/agent/vcRegistryPush.js');
  WEB = await import('../../web/src/views/edgeVcRegistryText.js');
  const express = (await import('express')).default;
  const { centralRouter } = await import('../src/routes/central.js');
  const { adminRouter } = await import('../src/routes/admin.js');
  const auth = await import('../src/auth/auth.js');
  auth.createUser({ username: 'sadm3109', role: 'admin', name: 'S', scope: { vcenters: ['vc-pl'] } }, { trusted: true });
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
  TOK_LC = issueAgentToken('lc-local').token;
  DC.addDatacenter({ id: 'corp-pl', name: '폴란드 법인' });
});
after(() => { srv?.close(); try { fs.rmSync(COLLECTOR_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const VCF = () => path.join(config.configDir, 'vcenters.json');
const DEFF = () => path.join(config.configDir, 'edge-vc-defaults.json');
const readReg = () => JSON.parse(fs.readFileSync(VCF(), 'utf8')).vcenters;
const item = (id, host, name = '', extra = {}) => ({ id, host, name, enabled: true, maintenance: false, location: { city: 'Warsaw', country: 'PL', lat: null, lon: null }, ...extra });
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
const rowOf = async (id) => { const g = await adm("GET", "/vcenter-edge-registry"); assert.equal(g.status, 200, JSON.stringify(g.body)); return g.body.rows.find((x) => x.id === id); };
let gen = 5000;

beforeEach(() => {
  R._resetEdgeVcRegistryForTest(); D._resetEdgeVcDefaultsForTest();
  fs.rmSync(path.join(config.configDir, 'edge-vc-registry.json'), { force: true, recursive: true });
  fs.rmSync(DEFF(), { force: true, recursive: true });
  fs.rmSync(path.join(COLLECTOR_DIR, 'portal.env'), { force: true });
  fs.writeFileSync(VCF(), JSON.stringify({ vcenters: [
    { id: 'vc-kr', name: 'KR', host: 'https://vc-kr.example', username: 'u', password: 'p-kr', collectMode: 'direct', location: { region: '아시아' } },
  ] }, null, 2));
  DC.setVcenterDatacenter('vc-new', '');
});

test('승인 대기 — 기본값이 없으면 만들지 않고 승인 대기 · 지역을 골라 승인하면 비밀 없는 법인 관리 항목 + 법인 배정 + 작업 기록', async () => {
  const r = await report(TOK_PL, { gen: ++gen, items: [item('vc-new', 'https://vc-new.example', 'New PL')] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.corpAuto, { added: 0 });
  assert.equal(readReg().some((x) => x.id === 'vc-new'), false, '기본값 없음 → 자동 등록하지 않는다');
  assert.deepEqual(r.body.centralView, [{ id: 'vc-new', state: 'edge-only', label: '승인 대기', region: '' }], '엣지에 돌려주는 중앙 보기(v3.111 V14 문구)');
  const row = await rowOf('vc-new');
  assert.equal(row.state, 'edge-only'); assert.equal(row.approvable, true);
  // 지역 없음 · 모르는 지역 · 없는 법인은 거절
  assert.equal((await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-new'], region: '', datacenterId: 'corp-pl' })).body.code, 'need-region');
  // v3.111(V6): 법인도 반드시 — 빠지면 400(본문) · 빈 값이면 need-datacenter
  assert.equal((await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-new'], region: '유럽' })).status, 400);
  assert.equal((await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-new'], region: '유럽', datacenterId: '' })).body.code, 'need-datacenter');
  assert.equal((await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-new'], region: '화성', datacenterId: 'corp-pl' })).body.code, 'bad-region');
  assert.equal((await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-new'], region: '유럽', datacenterId: 'nope' })).body.code, 'bad-datacenter');
  assert.equal(readReg().some((x) => x.id === 'vc-new'), false);
  // 게이트: 범위 계정 403 · 데모 403 · 본문 형식 400
  assert.equal((await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-new'], region: '유럽' }, 'sadm3109')).status, 403);
  assert.equal((await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-new'], region: '유럽' }, 'demo')).status, 403);
  assert.equal((await adm('POST', '/vcenter-edge-registry/approve', { ids: 'vc-new', region: '유럽' })).status, 400);
  const ok = await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-new', 'vc-kr', 'zz'], region: '유럽', datacenterId: 'corp-pl' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(ok.body.added.map((x) => [x.id, x.agent]), [['vc-new', 'edge-pl']]);
  assert.deepEqual(ok.body.skipped.map((x) => x.id).sort(), ['vc-kr', 'zz']);
  const v = readReg().find((x) => x.id === 'vc-new');
  assert.deepEqual([v.managedBy, v.corpAgent, v.collectMode, v.username, v.password, v.name, v.host, v.location.region, v.location.city], ['corp', 'edge-pl', 'site', '', '', 'New PL', 'https://vc-new.example', '유럽', 'Warsaw']);
  assert.equal(DC.datacenterOfVcenter('vc-new'), 'corp-pl', '법인 배정');
  assert.ok(audit.listAudit({ limit: 50 }).items.some((a) => a.action === 'vCenter 법인 관리 등록 승인' && a.target === 'vc-new'));
  assert.equal((await rowOf('vc-new')).state, 'corp');
  // 두 번 승인해도 다시 만들지 않는다
  const again = await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-new'], region: '유럽', datacenterId: 'corp-pl' });
  assert.equal(again.body.added.length, 0); assert.equal(readReg().filter((x) => x.id === 'vc-new').length, 1);
});

test('자동 등록 — 기본값(자동 + 지역)이 있는 엣지의 새 vCenter 는 요약 수신 때 바로 만든다 · 다른 엣지 · 낡음 · 로컬 수집 프로세스 · 기본값이 무효면 만들지 않는다', async () => {
  // v3.111(V5): 자동 = 법인 · 지역을 둘 다 정해 둠(별도 '자동' 칸 없음) — 하나라도 없으면 저장하지 않는다
  assert.equal((await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', {})).body.code, 'need-region');
  assert.equal((await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', { region: '유럽' })).body.code, 'need-datacenter');
  assert.equal((await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', { region: '유럽', datacenterId: 'nope' })).body.code, 'bad-datacenter');
  assert.equal((await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', { region: 5, datacenterId: 'corp-pl' })).status, 400);
  assert.equal((await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', { region: '유럽', datacenterId: 'corp-pl' }, 'sadm3109')).status, 403);
  const s = await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', { region: '유럽', datacenterId: 'corp-pl', auto: false });   // 옛 화면의 auto 는 무시(둘 다 있으면 자동)
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(JSON.parse(fs.readFileSync(DEFF(), 'utf8')).agents['edge-pl'].region, '유럽');
  assert.equal(fs.statSync(DEFF()).mode & 0o777, 0o600);
  // 다른 엣지(기본값 없음)는 승인 대기
  await report(TOK_US, { gen: ++gen, items: [item('vc-us-new', 'https://vc-us-new.example', 'US')] });
  assert.equal(readReg().some((x) => x.id === 'vc-us-new'), false);
  const r = await report(TOK_PL, { gen: ++gen, items: [item('vc-auto', 'https://vc-auto.example', 'Auto PL'), item('vc-kr', 'https://vc-kr.example', 'KR dup')] });
  assert.equal(r.status, 200); assert.equal(r.body.corpAuto.added, 1);
  const v = readReg().find((x) => x.id === 'vc-auto');
  assert.deepEqual([v.managedBy, v.corpAgent, v.password, v.location.region], ['corp', 'edge-pl', '', '유럽']);
  assert.equal(DC.datacenterOfVcenter('vc-auto'), 'corp-pl');
  assert.equal(readReg().find((x) => x.id === 'vc-kr').collectMode, 'direct', '이미 중앙에 있는 id 는 건드리지 않는다');
  assert.ok(audit.listAudit({ limit: 50 }).items.some((a) => a.action === 'vCenter 법인 관리 자동 등록' && a.target === 'vc-auto' && a.user === 'edge:edge-pl'));
  assert.equal(r.body.centralView.find((x) => x.id === 'vc-auto').state, 'corp');
  // 기본값의 법인이 지워지면 자동 등록을 멈춘다(승인 대기로 남는다)
  DC.removeDatacenter('corp-pl');
  try {
    const r2 = await report(TOK_PL, { gen: ++gen, items: [item('vc-auto', 'https://vc-auto.example', 'Auto PL'), item('vc-auto2', 'https://vc-auto2.example', 'A2')] });
    assert.equal(r2.body.corpAuto.added, 0); assert.match(r2.body.corpAuto.blocked, /없는 법인/);
    assert.equal(readReg().some((x) => x.id === 'vc-auto2'), false);
  } finally { DC.addDatacenter({ id: 'corp-pl', name: '폴란드 법인' }); }
  // 로컬 수집 프로세스(중앙 자신)는 자동 등록 · 승인 대상이 아니다
  fs.writeFileSync(path.join(COLLECTOR_DIR, 'portal.env'), 'LOCAL_COLLECTOR=1\nAGENT_NAME=lc-local\n');
  assert.equal((await adm('PUT', '/vcenter-edge-registry/defaults/lc-local', { region: '아시아', datacenterId: 'corp-pl' })).status, 200);
  const r3 = await report(TOK_LC, { gen: ++gen, items: [item('vc-lc', 'https://vc-lc.example', 'LC')] });
  assert.equal(r3.body.corpAuto.added, 0);
  const row = await rowOf('vc-lc');
  assert.equal(row.approvable, false); assert.match(row.approveBlock, /로컬 수집/);
  // 기본값 지우기 + 작업 기록 · 조회에 실린다
  const g = await adm('GET', '/vcenter-edge-registry');
  assert.ok(g.body.defaults.some((d) => d.agent === 'edge-pl' && d.region === '유럽' && d.datacenterId === 'corp-pl' && !('auto' in d)));
  assert.ok(g.body.regions.includes('유럽')); assert.ok(g.body.datacenters.some((d) => d.id === 'corp-pl'));
  assert.equal((await adm('DELETE', '/vcenter-edge-registry/defaults/edge-pl')).status, 200);
  assert.equal((await adm('DELETE', '/vcenter-edge-registry/defaults/edge-pl')).status, 404);
  assert.ok(audit.listAudit({ limit: 50 }).items.some((a) => a.action === '엣지 vCenter 자동 등록 기본값 지움'));
});

test('승인 대기 판정 — 낡은 요약 · 못 읽는 엣지 · 등록부가 받지 않는 id · 여러 엣지(충돌)는 승인할 수 없다', () => {
  const now = Date.UTC(2026, 11, 19, 12);
  const it = (id, host = 'https://x.example') => ({ id, name: id, host, enabled: true, maintenance: false, location: { city: '', country: '', lat: null, lon: null } });
  const edges = [
    { agent: 'e-fresh', recvAt: now - 1000, items: [it('ok'), it('dup'), it('bad\u0000id'), it('nohost', '')], listed: true },
    { agent: 'e-old', recvAt: now - R.EDGE_VC_STALE_MS - 1, items: [it('old')], listed: true },
    { agent: 'e-unread', recvAt: now - 1000, unreadable: { code: 'EIO' }, items: [it('unr')], listed: true },
    { agent: 'e-other', recvAt: now - 1000, items: [it('dup')], listed: true },
  ];
  const rows = new Map(R.compareVcRegistries({ central: [], edges, now }).rows.map((r) => [r.id, r]));
  assert.equal(rows.get('ok').approvable, true);
  assert.equal(rows.get('old').approvable, false); assert.match(rows.get('old').approveBlock, /낡/);
  assert.equal(rows.get('unr').approvable, false); assert.match(rows.get('unr').approveBlock, /못 읽/);
  assert.equal(rows.get('dup').state, 'conflict'); assert.equal(rows.get('dup').approvable, false);
  assert.equal(rows.get('nohost').approvable, false);
  assert.equal(rows.get('bad\u0000id').approvable, false); assert.match(rows.get('bad\u0000id').approveBlock, /id/);
  assert.equal(R.newIdAllowed('ok'), true); assert.equal(R.newIdAllowed(''), false); assert.equal(R.newIdAllowed('a\u0001b'), false); assert.equal(R.newIdAllowed('x'.repeat(129)), false);
});

test("법인에서 삭제됨(V5) — 담당 엣지의 신선하고 읽은 목록에서 빠졌을 때만 · 못 읽음 · 낡음 · 첫 목록 전에는 아니다 · 확인하고 지우기", async () => {
  await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', { region: '유럽', datacenterId: 'corp-pl' });
  await report(TOK_PL, { gen: ++gen, items: [item('vc-gone', 'https://vc-gone.example', 'Gone')] });
  assert.equal(readReg().find((x) => x.id === 'vc-gone').managedBy, 'corp');
  // 지우기는 그 상태일 때만(409)
  assert.equal((await adm('POST', '/vcenter-edge-registry/remove-deleted', { id: 'vc-gone' })).status, 409);
  // 못 읽음 보고 — 삭제로 보지 않는다
  await report(TOK_PL, { gen: ++gen, unreadable: { code: 'EIO' } });
  let row = await rowOf('vc-gone');
  assert.equal(row.state, 'corp', '못 읽음 — 마지막 목록을 두고 삭제로 보지 않는다');
  // 빈 목록(확실) — 법인에서 삭제됨
  await report(TOK_PL, { gen: ++gen, items: [] });
  row = await rowOf('vc-gone');
  assert.equal(row.state, 'corp-deleted'); assert.equal(row.label, '법인에서 삭제됨');
  assert.equal(readReg().find((x) => x.id === 'vc-gone').managedBy, 'corp', '표시만 — 저절로 지우지 않는다');
  // 순수 판정: 담당 엣지가 낡았으면 삭제로 보지 않는다
  const now = Date.now();
  const c = [{ id: 'z', name: 'z', host: 'https://z.example', collectMode: 'site', managedBy: 'corp', corpAgent: 'e1' }];
  assert.equal(R.compareVcRegistries({ central: c, edges: [{ agent: 'e1', recvAt: now - R.EDGE_VC_STALE_MS - 5, items: [], listed: true }], now }).rows[0].state, 'corp');
  assert.equal(R.compareVcRegistries({ central: c, edges: [{ agent: 'e1', recvAt: now, items: [], listed: false, unreadable: { code: 'x' } }], now }).rows[0].state, 'corp');
  assert.equal(R.compareVcRegistries({ central: c, edges: [], now }).rows[0].state, 'corp', '요약을 받은 적 없는 엣지');
  // 게이트
  assert.equal((await adm('POST', '/vcenter-edge-registry/remove-deleted', { id: 'vc-gone' }, 'demo')).status, 403);
  assert.equal((await adm('POST', '/vcenter-edge-registry/remove-deleted', { id: 'vc-gone' }, 'sadm3109')).status, 403);
  const del = await adm('POST', '/vcenter-edge-registry/remove-deleted', { id: 'vc-gone' });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(readReg().some((x) => x.id === 'vc-gone'), false);
  assert.equal(DC.datacenterOfVcenter('vc-gone') || '', '', '법인 배정도 지운다');
  assert.ok(audit.listAudit({ limit: 50 }).items.some((a) => a.action === 'vCenter 법인에서 삭제됨 확인 후 지움' && a.target === 'vc-gone'));
  // 다시 나타나면 기본값으로 다시 만들어진다(자동)
  const back = await report(TOK_PL, { gen: ++gen, items: [item('vc-gone', 'https://vc-gone.example', 'Gone')] });
  assert.equal(back.body.corpAuto.added, 1);
});

test('v3.111(V5) — 법인 · 지역 중 하나만으로는 자동이 아니다(옛 파일의 auto · 지역만 기본값) · 경쟁으로 생긴 같은 id', async () => {
  // 옛 판(v3.109)이 남긴 '지역만 + auto' 기본값 — 자동 등록하지 않는다(승인 대기)
  fs.writeFileSync(DEFF(), JSON.stringify({ v: 1, agents: { 'edge-pl': { agent: 'edge-pl', region: '유럽', datacenterId: '', auto: true } } }));
  D._resetEdgeVcDefaultsForTest();
  const r = await report(TOK_PL, { gen: ++gen, items: [item('vc-off', 'https://vc-off.example', 'Off')] });
  assert.equal(r.body.corpAuto.added, 0); assert.equal(readReg().some((x) => x.id === 'vc-off'), false, '법인이 없으면 승인 대기');
  assert.equal((await rowOf('vc-off')).label, '승인 대기');
  assert.equal(D.setEdgeVcDefault('edge-x', { region: '유럽' }).code, 'need-placement', '모듈도 하나만은 거절한다');
  assert.equal(D.setEdgeVcDefault('edge-x', { datacenterId: 'corp-pl' }).code, 'need-placement');
  const it = { id: 'vc-kr', name: 'dup', host: 'https://dup.example', enabled: true, maintenance: false, location: { city: '', country: '', lat: null, lon: null } };
  const a = C._addCorpEntriesForTest([{ id: 'vc-kr', agent: 'edge-pl', item: it }], { region: '유럽', datacenterId: '', now: Date.now() });
  assert.equal(a.added.length, 0); assert.equal(readReg().filter((x) => x.id === 'vc-kr').length, 1);
  assert.equal(readReg().find((x) => x.id === 'vc-kr').password, 'p-kr', '중앙 직접 항목을 덮지 않는다');
});

test('반증 1 · 2 — 인벤토리 주인이 다른 엣지 · 같은 주소가 다른 id 로 중앙에 있으면 승인 · 자동 등록하지 않는다', async () => {
  assert.equal((await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', { region: '유럽', datacenterId: 'corp-pl' })).status, 200);
  INV.setInventory('vc-owned', { vcenter: { id: 'vc-owned', name: 'US owned', status: 'ok' }, hosts: [], vms: [] }, 'edge-us', Date.now());
  try {
    const r = await report(TOK_PL, { gen: ++gen, items: [item('vc-owned', 'https://vc-owned.example', 'Hijack'), item('kr-dup', 'https://vc-kr.example/', 'KR dup')] });
    assert.equal(r.body.corpAuto.added, 0, JSON.stringify(r.body.corpAuto));
    assert.equal(readReg().some((x) => x.id === 'vc-owned' || x.id === 'kr-dup'), false);
    const o = await rowOf('vc-owned'); assert.equal(o.approvable, false); assert.match(o.approveBlock, /자료 주인/);
    const d = await rowOf('kr-dup'); assert.equal(d.approvable, false); assert.match(d.approveBlock, /같은 주소.*vc-kr/);
    const ap = await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-owned', 'kr-dup'], region: '유럽', datacenterId: 'corp-pl' });
    assert.equal(ap.body.added.length, 0);
  } finally { INV.pruneInventory(new Set(['vc-kr'])); }
});

test('반증 1 — 스냅샷 병합은 법인 관리 항목에 담당 엣지가 아닌 엣지의 인벤토리를 싣지 않는다(siteInventoryForVc · store.js 가 쓴다)', () => {
  const inv = { agent: 'Edge-US', data: {} };
  const get = () => inv;
  assert.deepEqual(INV.siteInventoryForVc({ id: 'a', managedBy: 'corp', corpAgent: 'edge-pl' }, get), { inv: null, corpMismatch: true });
  assert.equal(INV.siteInventoryForVc({ id: 'a', managedBy: 'corp', corpAgent: 'edge-us' }, get).inv, inv, '대소문자만 다른 담당은 같다');
  assert.equal(INV.siteInventoryForVc({ id: 'a', collectMode: 'site' }, get).inv, inv, '법인 관리가 아니면 예전 그대로');
  const src = fs.readFileSync(new URL('../src/store.js', import.meta.url), 'utf8');
  assert.match(src, /const \{ inv, corpMismatch \} = siteInventoryForVc\(vc\);/, 'store.js 사이트 분기가 이 판정을 쓴다');
});

test('반증 3 — 중앙에서 지운 법인 관리 항목 · 거절한 항목은 자동 등록이 되살리지 않는다 · 직접 승인은 거절을 푼다', async () => {
  await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', { region: '유럽', datacenterId: 'corp-pl' });
  const items = [item('vc-r', 'https://vc-r.example', 'R'), item('vc-d', 'https://vc-d.example', 'D')];
  // 거절 먼저(자동 등록 전): 기본값 없이 올려 승인 대기로 만든 뒤 거절
  await adm('DELETE', '/vcenter-edge-registry/defaults/edge-pl');
  await report(TOK_PL, { gen: ++gen, items });
  const dz = await adm('POST', '/vcenter-edge-registry/dismiss', { id: 'vc-d' });
  assert.equal(dz.status, 200, JSON.stringify(dz.body));
  assert.ok((await rowOf('vc-d')).flags.includes('dismissed'));
  assert.equal((await adm('POST', '/vcenter-edge-registry/dismiss', { id: 'vc-kr' })).status, 409, '승인 대기가 아니면 409');
  assert.equal((await adm('POST', '/vcenter-edge-registry/dismiss', { id: 'vc-d' }, 'demo')).status, 403);
  await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', { region: '유럽', datacenterId: 'corp-pl' });
  const r1 = await report(TOK_PL, { gen: ++gen, items });
  assert.equal(r1.body.corpAuto.added, 1, '거절한 vc-d 는 만들지 않는다');
  assert.equal(readReg().some((x) => x.id === 'vc-d'), false);
  // v3.111(V19): 법인 관리 vc-r 은 중앙에서 지울 수 없다(409 · 그대로 남음) — 지우는 길은 '법인에서 삭제됨' 확인뿐
  const del = await adm('DELETE', '/vcenters/vc-r');
  assert.equal(del.status, 409, JSON.stringify(del.body)); assert.equal(del.body.code, 'corp-managed');
  assert.ok(readReg().some((x) => x.id === 'vc-r' && x.managedBy === 'corp'));
  // 거절한 항목도 직접 승인은 된다 + 거절이 풀린다
  const ap = await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-d'], region: '유럽', datacenterId: 'corp-pl' });
  assert.equal(ap.body.added.length, 1);
  assert.equal(D.dismissedKeys().has('edge-pl\u0000vc-d'), false);
  // 다시 승인 대기로 만들어 거절 · 풀기 왕복
  // 거절 · 풀기 왕복(새 승인 대기 vc-e)
  await adm('DELETE', '/vcenter-edge-registry/defaults/edge-pl');
  const items2 = [...items, item('vc-e', 'https://vc-e.example', 'E')];
  await report(TOK_PL, { gen: ++gen, items: items2 });
  assert.equal((await adm('POST', '/vcenter-edge-registry/dismiss', { id: 'vc-e' })).status, 200);
  assert.equal((await adm('POST', '/vcenter-edge-registry/dismiss', { id: 'vc-e', undo: true })).status, 200);
  await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', { region: '유럽', datacenterId: 'corp-pl' });
  const r3 = await report(TOK_PL, { gen: ++gen, items: items2 });
  assert.equal(r3.body.corpAuto.added, 1);
  assert.ok(readReg().some((x) => x.id === 'vc-e'));
});

test('반증 4 — 상한 초과로 잘린 목록은 법인에서 삭제됨으로 보지 않는다', async () => {
  const now = Date.now();
  const c = [{ id: 'z', name: 'z', host: 'https://z.example', collectMode: 'site', managedBy: 'corp', corpAgent: 'e1' }];
  assert.equal(R.compareVcRegistries({ central: c, edges: [{ agent: 'e1', recvAt: now, items: [], listed: true, truncated: 1 }], now }).rows[0].state, 'corp');
  await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', { region: '유럽', datacenterId: 'corp-pl' });
  await report(TOK_PL, { gen: ++gen, items: [item('vc-z', 'https://vc-z.example', 'Z')] });
  const many = Array.from({ length: R.EDGE_VC_MAX_ITEMS }, (_, i) => item(`f${i}`, `https://f${i}.example`, 'F'));
  await adm('DELETE', '/vcenter-edge-registry/defaults/edge-pl');
  await report(TOK_PL, { gen: ++gen, items: [...many, item('vc-z', 'https://vc-z.example', 'Z')] });
  assert.equal((await rowOf('vc-z')).state, 'corp');
  assert.equal((await adm('POST', '/vcenter-edge-registry/remove-deleted', { id: 'vc-z' })).status, 409);
});

test('엣지 쪽 — 중앙 응답의 centralView 를 정제해 보관한다(아는 칸만 · 상한 · 없으면 null)', () => {
  assert.equal(PUSH.sanitizeCentralView(undefined), null);
  assert.equal(PUSH.sanitizeCentralView({}), null);
  const v = PUSH.sanitizeCentralView([{ id: 'a', state: 'corp', label: '법인 관리', region: '유럽', password: 'x', note: 'n' }, { id: 1 }, null, ...Array.from({ length: 600 }, (_, i) => ({ id: `x${i}` }))]);
  assert.deepEqual(v[0], { id: 'a', state: 'corp', label: '법인 관리', region: '유럽', note: 'n' });
  assert.ok(v.length <= 500);
});

test('웹 · 서버 상태 키가 같다(corp-deleted 포함)', () => {
  for (const k of Object.keys(R.VC_COMPARE_STATES)) assert.ok(WEB.STATE_TONE[k], k);
  assert.ok(WEB.STATE_ORDER.includes('corp-deleted'));
});

test('기본값 파일을 못 읽으면 덮어쓰지 않고 조회는 빈 기본값 + 표지 · 저장은 503', async () => {
  fs.mkdirSync(DEFF(), { recursive: true });   // 디렉터리 → 읽기 오류(EISDIR)
  D._resetEdgeVcDefaultsForTest();
  const g = await adm('GET', '/vcenter-edge-registry');
  assert.equal(g.status, 200); assert.ok(g.body.defaultsUnreadable); assert.deepEqual(g.body.defaults, []);
  const s = await adm('PUT', '/vcenter-edge-registry/defaults/edge-pl', { region: '유럽', datacenterId: 'corp-pl' });
  assert.equal(s.status, 503);
  // 자동 등록도 만들지 않는다(기본값을 모름)
  const r = await report(TOK_PL, { gen: ++gen, items: [item('vc-x', 'https://vc-x.example', 'X')] });
  assert.equal(r.body.corpAuto.added, 0);
  fs.rmSync(DEFF(), { recursive: true, force: true });
});

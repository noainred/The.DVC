import './_isolateConfig.js';
// v3.111(vCenter 법인 전환 설계 정렬 — 사용자 '설계서에서 벗어나는 구현은 하면 안 돼'): 시안 docs/design/corp-federation-vcenter 대로
//   전환 절차 나(① 양쪽 등록 — 전환 준비 ② 준비 엣지의 인벤토리를 받아 두고 수 비교 ③ 관리자 '법인 관리로 전환' — 미리 보기 수치 · 비밀번호 수 · 한 번의 쓰기 · 전환 중 한 주기 ④ 되돌림)와
//   V4(공유 토큰 → 승인 대기 — 개별 토큰 필요) · V8(주기 · 시한 보기만) · V9(중앙 점검중 false) · V10(엣지 이관의 vCenter) · V11(충돌) · V13(목록 열) ·
//   V16(엣지 화면 맨 위 한 줄 · 법인 · 지역) · V17(등록부 못 읽음 503) · V19(법인 관리 항목 중앙 삭제 막음) · V20(계정 · 비밀번호 숨김 · 거절)을 실제 라우트로 부른다.
//   v3.110 의 '전환 중' 표지 · 24시간 시한 · 자동 마침 · 취소 · 지금 확인은 없앴다(디스크에 남은 표지는 무해 · 다음 저장에서 뗀다).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TOKEN = 'shared-central-token-3111';
process.env.CENTRAL_TOKEN = TOKEN;
const COLLECTOR_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lc3111-'));
process.env.LOCAL_COLLECTOR_DIR = COLLECTOR_DIR;

let R; let C; let V; let INV; let PREP; let DC; let PUSH; let store; let config; let srv; let base; let TOK_KR; let TOK_US; let audit; let WEB; let resetModes;

before(async () => {
  ({ config } = await import('../src/config.js'));
  R = await import('../src/central/edgeVcRegistry.js');
  C = await import('../src/central/vcCorp.js');
  V = await import('../src/vcenter/registry.js');
  INV = await import('../src/central/inventory.js');
  PREP = await import('../src/central/vcPrep.js');
  DC = await import('../src/datacenter/store.js');
  PUSH = await import('../src/agent/vcRegistryPush.js');
  audit = await import('../src/audit.js');
  WEB = await import('../../web/src/views/edgeVcRegistryText.js');
  ({ store } = await import('../src/store.js'));
  store.refresh = async () => {};   // 라우트가 부르는 다시 읽기가 시험이 넣은 스냅샷을 덮지 않게(비동기 경쟁)
  const express = (await import('express')).default;
  const central = await import('../src/routes/central.js');
  resetModes = central._resetVcModesForTest;
  const { adminRouter } = await import('../src/routes/admin.js');
  const auth = await import('../src/auth/auth.js');
  auth.createUser({ username: 'sadm3111', role: 'admin', name: 'S', scope: { vcenters: ['vc-kr'] } }, { trusted: true });
  const app = express();
  app.use(express.json({ limit: '4mb' }));
  app.use('/api/central', central.centralRouter);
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
  TOK_KR = issueAgentToken('edge-kr').token;
  TOK_US = issueAgentToken('edge-us').token;
  DC.addDatacenter({ id: 'corp-kr', name: '한국 법인' });
  // 반증 v3.111-V1: 준비 엣지는 같은 법인의 엣지만 — 엣지 법인 근거(수집 서버 등록의 법인 매칭)를 둔다. edge-us 는 시험마다 필요하면 따로.
  fs.writeFileSync(path.join(config.configDir, 'collectors.json'), JSON.stringify({ collectors: [
    { id: 'c-kr', name: 'edge-kr', url: 'http://127.0.0.1:1', datacenterId: 'corp-kr' },
    { id: 'c-us', name: 'edge-us', url: 'http://127.0.0.1:1', datacenterId: 'corp-kr' },
  ] }));
});
after(() => { srv?.close(); try { fs.rmSync(COLLECTOR_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const VCF = () => path.join(config.configDir, 'vcenters.json');
const readReg = () => JSON.parse(fs.readFileSync(VCF(), 'utf8')).vcenters;
const writeReg = (list) => { fs.writeFileSync(VCF(), JSON.stringify({ vcenters: list }, null, 2)); resetModes(); };
const item = (id, host, name = '', extra = {}) => ({ id, host, name, enabled: true, maintenance: false, location: { city: 'Seoul', country: 'KR', lat: null, lon: null }, ...extra });
const post = (p, token, body, q = '') => fetch(`${base}/api/central${p}${q}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': token }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const report = async (token, body, q = '') => { const r = await post('/vc-registry-report', token, body, q); resetModes(); return r; };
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
const rowOf = async (id) => { const g = await adm('GET', '/vcenter-edge-registry'); assert.equal(g.status, 200, JSON.stringify(g.body)); return g.body.rows.find((x) => x.id === id); };
const listOf = (id, n, kind) => Array.from({ length: n }, (_, i) => ({ id: `${id}:${kind}-${i}`, vcenterId: id, name: `${kind}${i}` }));
const snap = (id, vms, hosts, extra = {}) => ({ source: 'live', generatedAt: new Date().toISOString(), vcenters: [{ id, name: id, status: 'connected', ...extra }], vms: listOf(id, vms, 'vm'), hosts: listOf(id, hosts, 'host'), datastores: [], networks: [], alarms: [] });
const pushInv = (token, id, vms, hosts) => post('/inventory', token, { vcenterId: id, vcenter: { id, name: id, status: 'connected' }, vms: listOf(id, vms, 'vm'), hosts: listOf(id, hosts, 'host'), datastores: [], networks: [], alarms: [] });
const auditOf = (action, target) => audit.listAudit({ limit: 200 }).items.filter((a) => a.action === action && a.target === target);
let gen = 31_000;

beforeEach(async () => {
  R._resetEdgeVcRegistryForTest();
  fs.rmSync(path.join(config.configDir, 'edge-vc-registry.json'), { force: true, recursive: true });
  fs.rmSync(path.join(COLLECTOR_DIR, 'portal.env'), { force: true });
  INV.pruneInventory(new Set());
  writeReg([
    { id: 'vc-kr', name: 'KR', host: 'https://vc-kr.example/sdk', username: 'admin@vsphere.local', password: 'S3cret-kr', collectMode: 'direct', location: { region: '아시아' } },
    { id: 'vc-jp', name: 'JP', host: 'https://vc-jp.example', username: 'u', password: 'p-jp', collectMode: 'direct', location: { region: '아시아' } },
  ]);
  store.snapshot = snap('vc-kr', 10, 3);
  DC.setVcenterDatacenter('vc-kr', 'corp-kr'); DC.setVcenterDatacenter('vc-jp', 'corp-kr');
});

test('전환 절차 나 — ① 양쪽 등록(전환 준비) ② 준비 엣지 인벤토리만 받아 둠 · 수 나란히 ③ 관리자 전환(미리 보기 → 한 번의 쓰기 · 작업 기록 한 줄) · 한 주기 전환 중 ④ 되돌림', async () => {
  // 요약 전: 중앙 직접 수집 vCenter 의 엣지 인벤토리는 받지 않는다(v2.607)
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 403);
  // ① 법인이 같은 id · 같은 주소로 등록
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR edge')] });
  let row = await rowOf('vc-kr');
  assert.deepEqual([row.state, row.label, row.prepAgent, row.switchable], ['both', '양쪽 등록 — 전환 준비', 'edge-kr', true]);
  // ② 준비 엣지의 인벤토리는 받는다 · 다른 엣지 · 공유 토큰은 받지 않는다
  assert.equal((await pushInv(TOK_US, 'vc-kr', 10, 3)).status, 403);
  assert.equal((await post('/inventory?agent=edge-kr', TOKEN, { vcenterId: 'vc-kr', vcenter: { id: 'vc-kr', status: 'connected' }, vms: [], hosts: [] })).status, 403, '공유 토큰은 준비 엣지가 아니다');
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 5, 3)).status, 200);
  assert.equal(INV.getInventory('vc-kr').agent, 'edge-kr');
  assert.equal(readReg().find((x) => x.id === 'vc-kr').collectMode, 'direct', '받아 두기만 — 등록부는 그대로');
  // 화면 자료는 중앙 수집분 — store.js 는 site 항목만 엣지 자료를 싣는다(소스 고정)
  const src = fs.readFileSync(new URL('../src/store.js', import.meta.url), 'utf8');
  assert.match(src, /const c = vc\.collectMode === 'site' \? null : this\.vcCache\.get\(vc\.id\);/);
  assert.match(src, /if \(vc\.collectMode === 'site'\) \{\s*\n\s*\/\/[^\n]*\n\s*const \{ inv, corpMismatch \} = siteInventoryForVc\(vc\);/);
  assert.match(src, /const directOwner = directPrepOwners\(vcenters, Date\.now\(\)\);\s*\n\s*pruneInventory\(ids, \{ directOwner \}\);/);
  // 대조 화면에 수를 나란히(차이가 크면 판정 사유)
  row = await rowOf('vc-kr');
  assert.deepEqual(row.counts.central, { vms: 10, hosts: 3 }); assert.deepEqual(row.counts.edge, { vms: 5, hosts: 3 }); assert.match(row.counts.verdict, /VM 수 차이.*중앙 10.*엣지 5/);
  // ③ 미리 보기 — 차이가 크면 막고 수치를 싣는다
  let pre = await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-kr'], dryRun: true });
  assert.equal(pre.status, 200, JSON.stringify(pre.body));
  assert.equal(pre.body.plan.length, 0);
  assert.deepEqual([pre.body.skipped[0].central.vms, pre.body.skipped[0].edge.vms], [10, 5]); assert.match(pre.body.skipped[0].reason, /VM 수 차이/);
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 9, 3)).status, 200);
  pre = await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-kr', 'vc-jp'], dryRun: true });
  assert.deepEqual(pre.body.plan.map((p) => [p.id, p.from, p.central.vms, p.edge.vms, p.central.hosts, p.edge.hosts, p.removePassword]), [['vc-kr', 'direct', 10, 9, 3, 3, true]]);
  assert.equal(pre.body.passwords, 1, '지워질 비밀번호 수(V15)');
  assert.equal(pre.body.skipped[0].id, 'vc-jp');
  assert.match(WEB.convertPreviewText(pre.body), /비밀번호 1개.*1개는 중앙 직접 수집을 멈추고/);
  assert.equal(readReg().find((x) => x.id === 'vc-kr').password, 'S3cret-kr', '미리 보기는 바꾸지 않는다');
  // 게이트
  assert.equal((await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-kr'] }, 'sadm3111')).status, 403);
  assert.equal((await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-kr'] }, 'demo')).status, 403);
  const t0 = Date.now();
  const go = await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-kr'] });
  assert.equal(go.status, 200, JSON.stringify(go.body));
  assert.deepEqual(go.body.converted.map((c) => [c.id, c.from, c.agent]), [['vc-kr', 'direct', 'edge-kr']]);
  const v = readReg().find((x) => x.id === 'vc-kr');
  assert.deepEqual([v.collectMode, v.managedBy, v.corpAgent, v.username, v.password, v.name, v.host], ['site', 'corp', 'edge-kr', '', '', 'KR edge', 'https://vc-kr.example/sdk']);
  assert.ok(v.corpSwitchedAt >= t0 && v.corpSince === v.corpSwitchedAt);
  // 작업 기록 — 항목마다 한 줄 · 중앙 관리자 이름 · 전 → 후
  const a = auditOf('vCenter 법인 관리로 전환(중앙 직접 수집에서)', 'vc-kr');
  assert.equal(a.length, 1); assert.equal(a[0].user, 'full');
  assert.match(a[0].detail, /수집 방식 중앙 직접 → 엣지 수집.*중앙 비밀번호 있음 → 지움.*VM 중앙 10 \/ 엣지 9/);
  assert.ok(!a[0].detail.includes('S3cret'), '비밀은 싣지 않는다');
  // 전환 직후 한 주기 '전환 중' → 그 뒤 '법인 관리'
  row = await rowOf('vc-kr');
  assert.deepEqual([row.state, row.label], ['switching', '전환 중']);
  const later = R.compareVcRegistries({ central: V.listRegistry(), edges: R.listEdgeVcRegistry(), now: v.corpSwitchedAt + R.SWITCH_MIN_MS });
  assert.equal(later.rows.find((x) => x.id === 'vc-kr').state, 'corp');
  // 전환 뒤 받아 둔 인벤토리는 법인 관리 항목의 자료로 남는다(site · 담당 엣지 것)
  INV.pruneInventory(new Set(['vc-kr', 'vc-jp']), { directOwner: PREP.directPrepOwners(V.listRegistry()) });
  assert.equal(INV.getInventory('vc-kr').agent, 'edge-kr');
  assert.equal(INV.siteInventoryForVc(V.listRegistry().find((x) => x.id === 'vc-kr')).inv.agent, 'edge-kr');
  // ④ 되돌림 — 표지 · 전환 시각을 떼고 수집 방식은 site 그대로(비밀번호는 다시 넣는다)
  const rv = await adm('POST', '/vcenter-edge-registry/revert', { id: 'vc-kr' });
  assert.equal(rv.status, 200);
  const v2 = readReg().find((x) => x.id === 'vc-kr');
  assert.deepEqual([v2.managedBy, v2.corpAgent, v2.corpSwitchedAt, v2.collectMode], [undefined, undefined, undefined, 'site']);
});

test('전환 실행은 다시 확인한다 — 미리 본 뒤 수가 달라지거나 엣지가 빠지면 바꾸지 않는다 · 모름은 통과가 아니다', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 200);
  assert.equal((await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-kr'], dryRun: true })).body.plan.length, 1);
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 3, 3)).status, 200);
  const go = await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-kr'] });
  assert.equal(go.body.converted?.length || 0, 0); assert.match(go.body.skipped[0].reason, /VM 수 차이/);
  assert.equal(readReg().find((x) => x.id === 'vc-kr').collectMode, 'direct');
  // 중앙 수집이 낡았거나 끊겼으면 모름 — 막는다
  store.snapshot = snap('vc-kr', 10, 3, { stale: true });
  assert.match((await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-kr'], dryRun: true })).body.skipped[0].reason, /낡음/);
  store.snapshot = { vcenters: [], vms: [], hosts: [] };
  assert.match((await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-kr'], dryRun: true })).body.skipped[0].reason, /수집 결과에 없/);
  // 엣지가 요약에서 빼면 준비가 풀리고 받은 인벤토리는 정리가 지운다
  store.snapshot = snap('vc-kr', 10, 3);
  await report(TOK_KR, { gen: ++gen, items: [] });
  const r = await rowOf('vc-kr');
  assert.equal(r.state, 'central'); assert.equal(r.prepAgent, undefined);
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 403);
  INV.pruneInventory(new Set(['vc-kr', 'vc-jp']), { directOwner: PREP.directPrepOwners(V.listRegistry()) });
  assert.equal(INV.getInventory('vc-kr'), null);
  // 수량 판정(v3.110 에서 이어 씀)
  const t = C.SWITCH_TOLERANCE;
  assert.equal(C.withinTolerance(10, 8, t.vms), true); assert.equal(C.withinTolerance(10, 7, t.vms), false);
  assert.equal(C.withinTolerance(null, 0, t.vms), false);
  assert.match(C.countVerdict({ vms: 2, hosts: 1 }, { vms: 0, hosts: 0 }), /한쪽만 0/);
  assert.match(C.countVerdict({ vms: 1, hosts: 1 }, { vms: null, hosts: 1 }), /읽지 못/);
  const now = Date.now();
  assert.match(C.edgeCounts('x', 'edge-kr', { now, get: () => ({ agent: 'edge-kr', at: now, data: { vcenter: { status: 'connected' } } }) }).why, /목록이 없습니다/);
  assert.match(C.edgeCounts('x', 'edge-kr', { now, get: () => ({ agent: 'edge-kr', at: now - R.EDGE_VC_STALE_MS - 1, data: { vcenter: {}, vms: [], hosts: [] } }) }).why, /낡/);
  assert.match(C.edgeCounts('x', 'edge-kr', { now, get: () => ({ agent: 'edge-kr', at: now, data: { vcenter: { stale: true }, vms: [], hosts: [] } }) }).why, /오래된 값/);
});

test('준비 엣지 판정(대조 하나) — 같은 주소 · 신선한 개별 토큰 엣지 하나만 · 충돌 · 주소 다름 · 낡음 · 못 읽음 · 로컬 수집 프로세스 · 보관 파일 못 읽음은 아니다', async () => {
  const now = Date.now();
  const central = [
    { id: 'a', host: 'https://a.example/sdk', collectMode: 'direct' }, { id: 'b', host: 'https://b.example', collectMode: 'direct' },
    { id: 'c', host: 'https://c.example', collectMode: 'direct' }, { id: 'd', host: 'https://d.example', collectMode: 'direct' },
    { id: 'e', host: 'https://e.example', collectMode: 'direct' }, { id: 's', host: 'https://s.example', collectMode: 'site' },
    { id: 'p', host: 'https://p.example', collectMode: 'site', managedBy: 'corp', corpAgent: 'e1' },
  ];
  const it = (id, host) => ({ id, name: id, host, enabled: true, maintenance: false, location: {} });
  const edges = [
    { agent: 'E1', recvAt: now, items: [it('a', 'https://A.example'), it('b', 'https://b.example'), it('c', 'https://c2.example'), it('s', 'https://s.example')], listed: true },
    { agent: 'e2', recvAt: now, items: [it('b', 'https://b.example')], listed: true },
    { agent: 'old', recvAt: now - R.EDGE_VC_STALE_MS - 1, items: [it('d', 'https://d.example')], listed: true },
    { agent: 'unr', recvAt: now, unreadable: { code: 'EIO' }, items: [it('e', 'https://e.example')], listed: true },
  ];
  // 반증 v3.111-V1: 귀속(법인)이 맞아야 준비 엣지 — 모든 항목을 k 법인에, E1 · e2 · old · unr 엣지도 k 법인으로
  const corp = { corpOf: new Map(['a', 'b', 'c', 'd', 'e'].map((x) => [x, 'k'])), edgeCorp: new Map(['e1', 'e2', 'old', 'unr'].map((x) => [x, 'k'])) };
  const m = PREP.directPrepOwners(central, now, { edges, localAgent: '', corp });
  assert.deepEqual(Object.fromEntries(m), { a: 'e1', b: '', c: '', d: '', e: '' }, 'site · 법인 관리 항목은 담지 않는다');
  // 법인이 다르거나 · 엣지 법인 미정 · vCenter 법인 미배정이면 준비 엣지가 아니다(사유)
  const other = { corpOf: corp.corpOf, edgeCorp: new Map([['e1', 'z']]) };
  assert.equal(PREP.directPrepOwners(central, now, { edges, localAgent: '', corp: other }).get('a'), '', '다른 법인의 엣지');
  assert.match(R.compareVcRegistries({ central, edges, now, ...other }).rows.find((r) => r.id === 'a').switchBlock, /법인/);
  assert.equal(PREP.directPrepOwners(central, now, { edges, localAgent: '', corp: { corpOf: corp.corpOf, edgeCorp: new Map() } }).get('a'), '', '엣지 법인 미정');
  assert.equal(PREP.directPrepOwners(central, now, { edges, localAgent: '', corp: { corpOf: new Map(), edgeCorp: corp.edgeCorp } }).get('a'), '', 'vCenter 법인 미배정');
  assert.equal(PREP.directPrepOwners(central, now, { edges, localAgent: PREP.LOCAL_UNKNOWN, corp }).get('a'), '', '로컬 수집 프로세스를 못 읽으면 아무도 준비 엣지가 아니다');
  const rows = new Map(R.compareVcRegistries({ central, edges, now }).rows.map((r) => [r.id, r]));
  assert.equal(rows.get('b').state, 'conflict'); assert.equal(rows.get('b').label, '충돌 — 다른 엣지와 같은 id');
  assert.equal(rows.get('c').state, 'host-diff'); assert.match(rows.get('c').blockReason, /주소가 다릅니다/);
  assert.match(rows.get('d').switchBlock, /낡/); assert.match(rows.get('e').switchBlock, /못 읽/);
  assert.equal(PREP.directPrepOwners(central, now, { edges, localAgent: 'e1' }).get('a'), '', '중앙의 로컬 수집 프로세스는 법인 엣지가 아니다');
  // 보관 파일을 못 읽으면 아무도 준비 엣지가 아니다(안전측)
  const f = path.join(config.configDir, 'edge-vc-registry.json');
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  assert.equal(PREP.directPrepOwners(V.listRegistry()).get('vc-kr'), 'edge-kr');
  R._resetEdgeVcRegistryForTest(); fs.rmSync(f, { force: true }); fs.mkdirSync(f);
  try { assert.equal(PREP.directPrepOwners(V.listRegistry()).get('vc-kr'), ''); } finally { fs.rmSync(f, { recursive: true, force: true }); R._resetEdgeVcRegistryForTest(); }
  // 다른 엣지가 같은 id 를 올리면(충돌) 준비가 풀린다 → 인벤토리 403
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 200);
  await report(TOK_US, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR dup')] });
  assert.equal((await rowOf('vc-kr')).state, 'conflict');
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 403);
});

test('옛 판(v3.110) 표지는 무해 — 디스크에 남은 corpSwitch 로는 인벤토리를 받지 않고 상태도 바꾸지 않으며 다음 저장에서 뗀다 · 옛 라우트는 없다', async () => {
  writeReg([
    { id: 'vc-jp', name: 'JP', host: 'https://vc-jp.example', username: 'u', password: 'p-jp', collectMode: 'direct', location: { region: '아시아' }, corpSwitch: { agent: 'edge-kr', since: Date.now() } },
  ]);
  assert.equal((await pushInv(TOK_KR, 'vc-jp', 1, 1)).status, 403);
  const g = await adm('GET', '/vcenter-edge-registry');
  assert.equal(g.body.rows.find((x) => x.id === 'vc-jp').state, 'central');
  assert.equal(V.updateVcenter('vc-jp', { maintenance: true }).ok, true);
  assert.equal(Object.hasOwn(readReg().find((x) => x.id === 'vc-jp'), 'corpSwitch'), false, '저장하면 뗀다');
  for (const p of ['/vcenter-edge-registry/switch', '/vcenter-edge-registry/switch/check', '/vcenter-edge-registry/switch/cancel']) {
    assert.equal((await adm('POST', p, { ids: ['vc-jp'], id: 'vc-jp' })).status, 404, p);
  }
  for (const n of ['startDirectSwitch', 'cancelDirectSwitch', 'finishDirectSwitches']) assert.equal(C[n], undefined, n);
  assert.equal(V.corpSwitchAgent, undefined); assert.equal(V.CORP_SWITCH_MAX_MS, undefined);
  // 요약 수신이 전환을 마치지 않는다(관리자만 전환)
  writeReg([{ id: 'vc-kr', name: 'KR', host: 'https://vc-kr.example', username: 'u', password: 'p', collectMode: 'direct', location: { region: '아시아' } }]);
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 200);
  const rep = await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  assert.equal(rep.body.corpAuto.switched, undefined);
  assert.equal(readReg().find((x) => x.id === 'vc-kr').collectMode, 'direct');
});

test('V4 — 공유 토큰 요약: 받아 두고 승인 대기 — 개별 토큰 필요 · 근거(준비 엣지 · 충돌 · 자동 등록)로 쓰지 않는다 · 개별 토큰 기록을 덮지 않는다', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  // 같은 이름(edge-kr)을 대며 공유 토큰으로 빈 목록 — 개별 토큰 기록은 그대로
  const s = await report(TOKEN, { gen: ++gen + 10, items: [item('vc-kr', 'https://vc-kr.example', 'fake'), item('vc-only-shared', 'https://os.example', 'OS')] }, '?agent=edge-kr');
  assert.equal(s.status, 200); assert.equal(s.body.needAgentToken, true);
  assert.equal(R.listEdgeVcRegistry().find((x) => x.agent === 'edge-kr').items[0].name, 'KR');
  const kr = await rowOf('vc-kr');
  assert.deepEqual([kr.state, kr.prepAgent], ['both', 'edge-kr'], '공유 토큰 요약은 충돌로 세지 않는다');
  assert.ok(kr.flags.includes('shared-token'));
  const os1 = await rowOf('vc-only-shared');
  assert.deepEqual([os1.state, os1.label, os1.approvable], ['need-token', '승인 대기 — 개별 토큰 필요', false]);
  assert.ok(!readReg().some((x) => x.id === 'vc-only-shared'));
  assert.equal((await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-only-shared'], region: '아시아', datacenterId: 'corp-kr' })).body.added.length, 0);
  // 공유 토큰 엣지 이름 수 상한
  R._resetEdgeVcRegistryForTest(); fs.rmSync(path.join(config.configDir, 'edge-vc-registry.json'), { force: true });   // 보관 파일의 edge-kr 공유 기록까지 비운다
  for (let i = 0; i < R.EDGE_VC_MAX_SHARED; i += 1) { const r = R.ingestEdgeVcRegistry(`sh-${i}`, { gen: 1, items: [] }, Date.now(), { shared: true }); assert.equal(r.ok, true, `${i} ${JSON.stringify(r)}`); }
  assert.equal(R.ingestEdgeVcRegistry('sh-over', { gen: 1, items: [] }, Date.now(), { shared: true }).code, 'full');
  assert.equal(R.ingestEdgeVcRegistry('agent-ok', { gen: 1, items: [] }, Date.now()).ok, true, '개별 토큰 상한과 따로');
});

test('V17 — 중앙 등록부를 못 읽으면 요약 수신은 503 registryUnreadable · 요약도 받지 않고 항목을 만들지 않는다', async () => {
  await adm('PUT', '/vcenter-edge-registry/defaults/edge-kr', { region: '아시아', datacenterId: 'corp-kr' });
  const before = fs.readFileSync(VCF());
  fs.writeFileSync(VCF(), '{broken');
  try {
    const r = await report(TOK_KR, { gen: ++gen, items: [item('vc-new17', 'https://n17.example', 'N')] });
    assert.equal(r.status, 503, JSON.stringify(r.body)); assert.equal(r.body.code, 'registryUnreadable'); assert.equal(r.body.registryUnreadable, true);
    assert.equal(R.listEdgeVcRegistry().length, 0, '요약을 받지 않았다');
  } finally {
    for (const n of fs.readdirSync(config.configDir)) if (n.startsWith('vcenters.json.corrupt')) fs.rmSync(path.join(config.configDir, n), { force: true });
    fs.writeFileSync(VCF(), before);
    assert.equal(V.addVcenter({ id: 'tmp-clear-3111', name: 't', host: 'https://t.example', username: 'u', password: 'p' }).ok, true);   // 손상 표지는 저장으로 풀린다(v2.612)
    assert.equal(V.removeVcenter('tmp-clear-3111').ok, true);
  }
  assert.ok(!readReg().some((x) => x.id === 'vc-new17'));
  const ok = await report(TOK_KR, { gen: ++gen, items: [item('vc-new17', 'https://n17.example', 'N')] });
  assert.equal(ok.status, 200); assert.equal(ok.body.corpAuto.added, 1, '읽히면 다음 주기에 만든다');
  await adm('DELETE', '/vcenter-edge-registry/defaults/edge-kr');
});

test('V19 · V20 · V13 · V8 · V9 — 법인 관리 항목: 중앙 삭제 409 · 계정 · 비밀번호 숨김 · 넣으면 거절 · 목록 열(법인 · 관리 주체 · 담당 엣지 · 등록 상태) · 주기 · 시한 · 엣지 점검중은 보기만', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-c', 'https://vc-c.example', 'C', { maintenance: true, pollIntervalSec: 300, timeoutMs: 60000 })] });
  const ap = await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-c'], region: '아시아', datacenterId: 'corp-kr' });
  assert.equal(ap.body.added.length, 1, JSON.stringify(ap.body));
  const v = readReg().find((x) => x.id === 'vc-c');
  assert.equal(v.maintenance, false, 'V9: 중앙 점검중은 끈 채로 시작(엣지 점검중을 옮기지 않는다)');
  // V19
  const del = await adm('DELETE', '/vcenters/vc-c');
  assert.equal(del.status, 409); assert.equal(del.body.code, 'corp-managed'); assert.match(del.body.reason, /법인에서 삭제됨/);
  assert.ok(readReg().some((x) => x.id === 'vc-c'));
  assert.equal(V.removeVcenter('vc-c').code, 'corp-managed', '모듈도 거절(마지막 방어선)');
  assert.equal((await adm('DELETE', '/vcenters/vc-jp')).status, 200, '중앙 관리 항목은 예전처럼 지운다');
  // V20
  for (const body of [{ username: 'x@vsphere.local' }, { password: 'pw' }]) {
    const p = await adm('PUT', '/vcenters/vc-c', body);
    assert.equal(p.status, 400); assert.equal(p.body.code, 'corp-locked');
  }
  assert.equal(readReg().find((x) => x.id === 'vc-c').password, '');
  // V13 · V8 · V20 목록
  const list = await adm('GET', '/vcenters');
  const c = list.body.vcenters.find((x) => x.id === 'vc-c');
  assert.equal(Object.hasOwn(c, 'username'), false); assert.equal(Object.hasOwn(c, 'hasPassword'), false);
  assert.deepEqual(c.datacenter, { id: 'corp-kr', name: '한국 법인' });
  assert.deepEqual([c.managedBy, c.edgeAgent, c.regState, c.regLabel], ['corp', 'edge-kr', 'corp', '법인 관리']);
  assert.deepEqual([c.corpEdge.pollIntervalSec, c.corpEdge.timeoutMs, c.corpEdge.maintenance], [300, 60000, true]);
  const k = list.body.vcenters.find((x) => x.id === 'vc-kr');
  assert.equal(k.username, 'admin@vsphere.local', '중앙 관리 항목은 예전 그대로'); assert.equal(k.regState, 'central');
  assert.equal(list.body.regInfo, true);
  // 범위 관리자 — 등록 상태(전 법인 대조)는 싣지 않는다
  const sl = await adm('GET', '/vcenters', null, 'sadm3111');
  assert.equal(sl.status, 200); assert.ok(sl.body.vcenters.every((x) => !('regState' in x) && !('edgeAgent' in x)));
  const row = await rowOf('vc-c');
  assert.deepEqual([row.edge[0].pollIntervalSec, row.edge[0].timeoutMs], [300, 60000]);
});

test('V11 — 법인 관리 항목에 다른 엣지가 같은 id 를 올려도 담당은 그대로 · 충돌 표지만', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-c11', 'https://c11.example', 'C')] });
  await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-c11'], region: '아시아', datacenterId: 'corp-kr' });
  await report(TOK_US, { gen: ++gen, items: [item('vc-c11', 'https://other.example', 'Hijack')] });
  const row = await rowOf('vc-c11');
  assert.deepEqual([row.state, row.central.corpAgent], ['corp', 'edge-kr']);
  assert.ok(row.flags.includes('conflict')); assert.ok(!row.flags.includes('host-diff'), '주소 비교는 담당 엣지 요약과만');
  assert.equal(WEB.FLAG_TEXT.conflict, '충돌 — 다른 엣지와 같은 id');
  // 다른 엣지 요약은 반영하지 않는다
  assert.equal(readReg().find((x) => x.id === 'vc-c11').name, 'C');
  assert.match(WEB.flagText('owner-stale', { lastRecvAt: null }), /등록 요약 낡음 · 마지막 수신 받은 적 없음/);
});

test('V10 — 엣지 이관 화면의 법인 관리 vCenter: 담당 엣지 바꾸기(비밀 없음 · 인벤토리 소유도) · 중앙 직접 · 공유 토큰 엣지로는 안 옮김 · 작업 기록', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-m', 'https://m.example', 'M')] });
  await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-m'], region: '아시아', datacenterId: 'corp-kr' });
  INV.setInventory('vc-m', { vcenter: { id: 'vc-m', status: 'connected' }, vms: [], hosts: [] }, 'edge-kr', Date.now());
  INV.setInventory('vc-x', { vcenter: { id: 'vc-x', status: 'connected' }, vms: [], hosts: [] }, 'edge-notoken', Date.now());   // 중앙이 아는(토큰 없는) 엣지
  const g = await adm('GET', '/edge-move');
  assert.equal(g.status, 200, JSON.stringify(g.body));
  assert.ok(g.body.kinds.some((k) => k.key === 'vcenter'));
  const d = g.body.devices.find((x) => x.kind === 'vcenter' && x.id === 'vc-m');
  assert.deepEqual([d.agent, d.type], ['edge-kr', 'vCenter']);
  assert.ok(!g.body.devices.some((x) => x.kind === 'vcenter' && x.id === 'vc-kr'), '중앙 관리 vCenter 는 담당 엣지가 없다');
  assert.ok(!JSON.stringify(g.body).includes('S3cret'));
  // 중앙 직접으로는 안 옮긴다
  const toCentral = await adm('POST', '/edge-move', { items: [{ kind: 'vcenter', id: 'vc-m' }], to: '' });
  assert.match(toCentral.body.results[0].error, /중앙 관리로 되돌림/);
  // 개별 토큰이 없는 엣지로는 안 옮긴다
  const noTok = await adm('POST', '/edge-move', { items: [{ kind: 'vcenter', id: 'vc-m' }], to: 'edge-notoken' });
  assert.match(noTok.body.results[0].error, /개별 토큰/);
  // 반증 v3.111-V3: 새 담당 엣지의 신선한 요약에 같은 id · 주소가 없으면 옮기지 않는다('법인에서 삭제됨' 으로 보이지 않게)
  const early = await adm('POST', '/edge-move', { items: [{ kind: 'vcenter', id: 'vc-m' }], to: 'edge-us' });
  assert.equal(early.status, 200, JSON.stringify(early.body));
  assert.equal(early.body.results[0].changed.length ?? early.body.results[0].changed, 0);
  assert.deepEqual(early.body.results[0].notListed, ['vc-m']);
  assert.equal(readReg().find((x) => x.id === 'vc-m').corpAgent, 'edge-kr');
  await report(TOK_US, { gen: ++gen, items: [item('vc-m', 'https://m.example', 'M')] });
  const mv = await adm('POST', '/edge-move', { items: [{ kind: 'vcenter', id: 'vc-m' }], to: 'edge-us' });
  assert.equal(mv.status, 200, JSON.stringify(mv.body));
  assert.equal(mv.body.results[0].changed, 1);
  assert.equal(readReg().find((x) => x.id === 'vc-m').corpAgent, 'edge-us');
  assert.equal(INV.getInventory('vc-m').agent, 'edge-us', '인벤토리 소유도 새 담당으로');
  assert.ok(audit.listAudit({ limit: 100 }).items.some((a) => a.action === '담당 엣지 이관' && a.target.includes('[vc-m]') && /edge-kr → edge-us/.test(a.detail)));
  INV.pruneInventory(new Set());
});

test('V16 — 엣지 화면: 맨 위 한 줄 재료(마지막 올린 시각 · 중앙이 받은 판)와 중앙이 정한 법인 · 지역(읽기 전용)', async () => {
  writeReg([{ id: 'vc-e16', name: 'E16', host: 'https://e16.example', username: 'u', password: 'p', collectMode: 'site', location: { region: '아시아' } }]);
  DC.setVcenterDatacenter('vc-e16', 'corp-kr');
  PUSH._resetVcRegistryPushForTest();
  const saved = { ...config.agent };
  Object.assign(config.agent, { centralUrl: base, centralToken: TOK_KR, name: 'edge-kr' });
  try {
    const r = await PUSH.pushVcRegistryNow();
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(r.gen > 0, '중앙이 받은 판');
    const v = r.centralView.find((x) => x.id === 'vc-e16');
    assert.deepEqual([v.region, v.datacenter], ['아시아', '한국 법인']);
    const list = await adm('GET', '/vcenters');
    assert.equal(list.body.edgePush.ok, true); assert.equal(list.body.edgePush.gen, r.gen); assert.ok(list.body.edgePush.lastAt > 0);
    const row = list.body.vcenters.find((x) => x.id === 'vc-e16');
    assert.deepEqual(row.centralView, { label: '일치', region: '아시아', datacenter: '한국 법인' });
    assert.equal(list.body.regInfo, undefined, '엣지 포탈은 대조 열을 싣지 않는다');
  } finally { Object.assign(config.agent, saved); DC.setVcenterDatacenter('vc-e16', ''); }
});

test('V8 — 엣지 요약에 수집 주기 · 시한을 싣는다(비밀 없음)', () => {
  const s = PUSH.summarizeVc({ id: 'a', host: 'https://u:p@a.example/sdk', username: 'u', password: 'p', pollIntervalSec: 300, timeoutMs: 60000, location: { region: 'X' } });
  assert.deepEqual([s.pollIntervalSec, s.timeoutMs, s.host], [300, 60000, 'https://a.example']);
  assert.ok(!JSON.stringify(s).includes('"p"') && !('region' in s.location) && !('username' in s));
  assert.equal(PUSH.summarizeVc({ id: 'b', host: 'https://b.example' }).pollIntervalSec, undefined, '없으면 싣지 않는다(중앙은 모름)');
});

test('웹 · 서버 상태 키가 같다(need-token · switching 포함) · 설계 문구', () => {
  assert.deepEqual(Object.keys(WEB.STATE_TONE).sort(), Object.keys(R.VC_COMPARE_STATES).sort());
  assert.ok(WEB.STATE_ORDER.includes('need-token'));
  assert.equal(R.VC_COMPARE_STATES['edge-only'], '승인 대기');
  assert.equal(R.VC_COMPARE_STATES.conflict, '충돌 — 다른 엣지와 같은 id');
  assert.equal(WEB.FLAG_TEXT['owner-unreadable'], '법인 등록분 못 읽음');
  assert.match(WEB.edgeStatusText({ stale: true, recvAt: Date.now() - 30 * 60_000 }), /등록 요약 낡음 — 마지막 수신 30분 전/);
  assert.match(WEB.defaultText({ region: '아시아', datacenterId: 'corp-kr' }, [{ id: 'corp-kr', name: '한국 법인' }]), /자동 — 법인 한국 법인 · 지역 아시아/);
  assert.match(WEB.defaultText({ region: '아시아', datacenterId: '' }, []), /승인 대기/);
});

test('반증 3 근거(v3.110 에서 이어 씀) — vcenterConfigGeneration 은 등록부 원문이 바뀔 때만 오른다(같은 원문 · 다른 파일은 그대로 · 지움은 오름)', async () => {
  const CFG = await import('../src/config.js');
  const f = VCF();
  const g0 = CFG.vcenterConfigGeneration();
  CFG.noteVcenterConfigText(f, '{"vcenters":[{"id":"a"}]}');
  const g1 = CFG.vcenterConfigGeneration();
  assert.ok(g1 > g0);
  CFG.noteVcenterConfigText(f, '{"vcenters":[{"id":"a"}]}');
  assert.equal(CFG.vcenterConfigGeneration(), g1, '같은 원문이면 그대로');
  CFG.noteVcenterConfigText(f + '.other', null);
  assert.equal(CFG.vcenterConfigGeneration(), g1, '다른 파일을 지움은 그대로');
  CFG.noteVcenterConfigText(f, null);
  assert.ok(CFG.vcenterConfigGeneration() > g1, '지우면(없어짐 · 손상) 오른다');
  CFG.loadVcenterConfig();
  // 수집 방식을 바꾼 직후(5초 캐시 안)에도 옛 판정으로 받지 않는다
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 200);   // 캐시가 '준비' 로 찼다
  assert.equal(V.updateVcenter('vc-kr', { host: 'https://vc-kr2.example', password: 'n' }).ok, true);
  assert.equal((await post('/inventory', TOK_KR, { vcenterId: 'vc-kr', vcenter: { id: 'vc-kr', status: 'connected' }, vms: listOf('vc-kr', 10, 'vm'), hosts: listOf('vc-kr', 3, 'host') })).status, 403, 'resetModes 없이 — 등록부 세대가 바뀌어 다시 판정');
});

// ── 반증 v3.111(vCenter 2차) 재발 방지 ──
test('반증 V1 · V2 — 다른 법인 엣지는 남의 중앙 직접 vCenter 의 준비 엣지가 아니고(인벤토리 403), 회신에 중앙 주소 · 지역 · 법인이 실리지 않는다', async () => {
  DC.addDatacenter({ id: 'corp-us', name: '미국 법인' });
  fs.writeFileSync(path.join(config.configDir, 'collectors.json'), JSON.stringify({ collectors: [
    { id: 'c-kr', name: 'edge-kr', url: 'http://127.0.0.1:1', datacenterId: 'corp-kr' },
    { id: 'c-us', name: 'edge-us', url: 'http://127.0.0.1:1', datacenterId: 'corp-us' },
  ] }));
  try {
    // 주소를 맞혀 보낸 다른 법인 엣지
    const r1 = await report(TOK_US, { gen: ++gen, items: [item('vc-jp', 'https://guess.example')] });
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    const v1 = r1.body.centralView.find((x) => x.id === 'vc-jp');
    assert.deepEqual(v1, { id: 'vc-jp', state: 'pending', label: '중앙 확인 대기' }, '남의 vCenter 주소 · 지역 · 법인이 회신에 실리면 안 된다');
    assert.ok(!JSON.stringify(r1.body).includes('vc-jp.example'));
    const r2 = await report(TOK_US, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example')] });
    assert.equal(r2.body.centralView.find((x) => x.id === 'vc-kr').state, 'pending');
    const row = await rowOf('vc-kr');
    assert.equal(row.state, 'both'); assert.equal(row.prepAgent, undefined); assert.match(row.switchBlock, /법인/);
    assert.equal((await pushInv(TOK_US, 'vc-kr', 10, 3)).status, 403, '다른 법인 엣지의 인벤토리는 받지 않는다');
    const pre = await adm('POST', '/vcenter-edge-registry/convert', { ids: ['vc-kr'], dryRun: true });
    assert.equal(pre.body.plan.length, 0); assert.match(pre.body.skipped[0].reason, /법인/);
  } finally {
    fs.writeFileSync(path.join(config.configDir, 'collectors.json'), JSON.stringify({ collectors: [
      { id: 'c-kr', name: 'edge-kr', url: 'http://127.0.0.1:1', datacenterId: 'corp-kr' },
      { id: 'c-us', name: 'edge-us', url: 'http://127.0.0.1:1', datacenterId: 'corp-kr' },
    ] }));
  }
});

test('반증 V5 — 법인 관리 항목의 인벤토리는 담당 엣지(corpAgent)만 · 먼저 올린 다른 엣지가 주인이 되지 못한다', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-f', 'https://f.example', 'F')] });
  assert.equal((await adm('POST', '/vcenter-edge-registry/approve', { ids: ['vc-f'], region: '아시아', datacenterId: 'corp-kr' })).status, 200);
  resetModes();
  assert.equal((await pushInv(TOK_US, 'vc-f', 1, 1)).status, 403, '담당이 아닌 엣지는 거절');
  assert.equal((await pushInv(TOK_KR, 'vc-f', 1, 1)).status, 200);
  assert.equal(INV.getInventory('vc-f').agent, 'edge-kr');
  // 옛 주인이 다른 엣지여도(이관 전 자료) 담당 엣지는 받는다
  INV.setInventory('vc-f', { vcenter: { id: 'vc-f', status: 'connected' }, vms: [], hosts: [] }, 'edge-us', Date.now());
  assert.equal((await pushInv(TOK_KR, 'vc-f', 1, 1)).status, 200, '담당 엣지가 옛 주인에게 막히지 않는다');
  assert.equal(INV.getInventory('vc-f').agent, 'edge-kr');
  INV.pruneInventory(new Set());
});

test('반증 V6 — 실행은 미리 본 담당 엣지에 묶인다(expect 없으면 400 · 다르면 제외)', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example')] });
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 200);
  const noPre = await adm0('POST', '/vcenter-edge-registry/convert', { ids: ['vc-kr'] });
  assert.equal(noPre.status, 400); assert.equal(noPre.body.code, 'need-preview');
  const wrong = await adm0('POST', '/vcenter-edge-registry/convert', { ids: ['vc-kr'], expect: { 'vc-kr': 'edge-us' } });
  assert.equal(wrong.status, 200); assert.equal((wrong.body.converted || []).length, 0); assert.match(wrong.body.skipped[0].reason, /다시 미리 보기/);
  assert.equal(readReg().find((x) => x.id === 'vc-kr').collectMode, 'direct', '바뀌지 않았다');
  INV.pruneInventory(new Set());
});

test('반증 V7 — 공유 토큰 요약은 이름 · 항목 상한이 작고 내용이 같으면 매번 파일을 다시 쓰지 않는다', async () => {
  assert.equal(R.EDGE_VC_MAX_SHARED <= 20 && R.EDGE_VC_MAX_SHARED_ITEMS <= 50, true);
  const now = Date.now();
  const body = { gen: 5, items: Array.from({ length: 80 }, (_, i) => item(`s${i}`, `https://s${i}.example`)) };
  const a = R.ingestEdgeVcRegistry('shared-x', body, now, { shared: true });
  assert.equal(a.ok, true); assert.equal(a.truncated, 30);
  const f = path.join(config.configDir, 'edge-vc-registry.json');
  const m1 = fs.statSync(f).mtimeMs;
  await new Promise((r) => setTimeout(r, 20));
  const b = R.ingestEdgeVcRegistry('shared-x', { ...body, gen: 6 }, now + 1000, { shared: true });
  assert.equal(b.ok, true); assert.equal(b.changed, false);
  assert.equal(fs.statSync(f).mtimeMs, m1, '같은 내용은 5분 안에 다시 쓰지 않는다');
});

test('반증 3차-1 — 엣지 자기등록 값(datacenter 이름) · 검증 안 된 자기등록 · 이름이 겹친 매칭으로는 법인 근거가 생기지 않는다', async () => {
  const CF = path.join(config.configDir, 'collectors.json');
  const restore = () => fs.writeFileSync(CF, JSON.stringify({ collectors: [
    { id: 'c-kr', name: 'edge-kr', url: 'http://127.0.0.1:1', datacenterId: 'corp-kr' },
    { id: 'c-us', name: 'edge-us', url: 'http://127.0.0.1:1', datacenterId: 'corp-kr' },
  ] }));
  const cases = [
    ['이름 맞춤(datacenter 만)', [{ id: 'c-us', name: 'edge-us', url: 'http://127.0.0.1:1', datacenter: 'corp-kr' }]],
    ['검증 안 된 자기등록', [{ id: 'c-us', name: 'edge-us', url: 'http://127.0.0.1:1', datacenterId: 'corp-kr', selfRegUnverified: true }]],
    ['표시 이름 중복', [
      { id: 'c-us', name: 'edge-us', url: 'http://127.0.0.1:1', datacenterId: 'corp-kr' },
      { id: 'c-us2', name: 'edge-us', url: 'http://127.0.0.1:2' },
    ]],
  ];
  try {
    for (const [label, list] of cases) {
      fs.writeFileSync(CF, JSON.stringify({ collectors: [{ id: 'c-kr', name: 'edge-kr', url: 'http://127.0.0.1:1', datacenterId: 'corp-kr' }, ...list] }));
      const r = await report(TOK_US, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example')] });
      assert.equal(r.status, 200, label);
      assert.equal(r.body.centralView.find((x) => x.id === 'vc-kr').state, 'pending', `${label}: 회신은 중앙 확인 대기`);
      const row = await rowOf('vc-kr');
      assert.equal(row.prepAgent, undefined, `${label}: 준비 엣지가 되면 안 된다`);
      assert.equal((await pushInv(TOK_US, 'vc-kr', 10, 3)).status, 403, `${label}: 인벤토리는 받지 않는다`);
    }
  } finally { restore(); }
});

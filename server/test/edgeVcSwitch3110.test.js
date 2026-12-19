import './_isolateConfig.js';
// v3.110.0(vCenter 법인 전환 4단계 — 시안 docs/design/corp-federation-vcenter '전환 절차 나' · 결정 V6 · V7 · 사용자 '4단계까지 진행해'):
//   중앙 직접 수집 → 법인 관리. 시작(구조 검사 · 중앙 수집 정상) → 전환 중(그 엣지의 인벤토리만 받음) → 한 주기 뒤 VM · 호스트 수 대조 → 마침(비밀번호 삭제) · 취소.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TOKEN = 'shared-central-token-3110';
process.env.CENTRAL_TOKEN = TOKEN;
const COLLECTOR_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lc3110-'));
process.env.LOCAL_COLLECTOR_DIR = COLLECTOR_DIR;

let R; let C; let V; let INV; let store; let config; let srv; let base; let TOK_KR; let TOK_US; let audit; let WEB; let resetModes;

before(async () => {
  ({ config } = await import('../src/config.js'));
  R = await import('../src/central/edgeVcRegistry.js');
  C = await import('../src/central/vcCorp.js');
  V = await import('../src/vcenter/registry.js');
  INV = await import('../src/central/inventory.js');
  audit = await import('../src/audit.js');
  WEB = await import('../../web/src/views/edgeVcRegistryText.js');
  ({ store } = await import('../src/store.js'));
  store.refresh = async () => {};   // 라우트가 부르는 다시 읽기가 시험이 넣은 스냅샷을 덮지 않게(비동기 경쟁)
  const express = (await import('express')).default;
  const central = await import('../src/routes/central.js');
  resetModes = central._resetVcModesForTest;
  const { adminRouter } = await import('../src/routes/admin.js');
  const auth = await import('../src/auth/auth.js');
  auth.createUser({ username: 'sadm3110', role: 'admin', name: 'S', scope: { vcenters: ['vc-kr'] } }, { trusted: true });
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
});
after(() => { srv?.close(); fs.rmSync(COLLECTOR_DIR, { recursive: true, force: true }); });

const VCF = () => path.join(config.configDir, 'vcenters.json');
const readReg = () => JSON.parse(fs.readFileSync(VCF(), 'utf8')).vcenters;
const writeReg = (list) => fs.writeFileSync(VCF(), JSON.stringify({ vcenters: list }, null, 2));
const item = (id, host, name = '') => ({ id, host, name, enabled: true, maintenance: false, location: { city: 'Seoul', country: 'KR', lat: null, lon: null } });
const post = (p, token, body) => fetch(`${base}/api/central${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': token }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const report = (token, body) => post('/vc-registry-report', token, body);
const adm = (method, p, body, u = 'full') => fetch(`${base}/api/admin${p}`, { method, headers: { 'Content-Type': 'application/json', 'x-u': u }, ...(body ? { body: JSON.stringify(body) } : {}) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const rowOf = async (id) => { const g = await adm('GET', '/vcenter-edge-registry'); assert.equal(g.status, 200, JSON.stringify(g.body)); return g.body.rows.find((x) => x.id === id); };
const listOf = (id, n, kind) => Array.from({ length: n }, (_, i) => ({ id: `${id}:${kind}-${i}`, vcenterId: id, name: `${kind}${i}` }));
const snap = (id, vms, hosts, extra = {}) => ({ source: 'live', generatedAt: new Date().toISOString(), vcenters: [{ id, name: id, status: 'connected', ...extra }], vms: listOf(id, vms, 'vm'), hosts: listOf(id, hosts, 'host'), datastores: [], networks: [], alarms: [] });
const pushInv = (token, id, vms, hosts) => post('/inventory', token, { vcenterId: id, vcenter: { id, name: id, status: 'connected' }, vms: listOf(id, vms, 'vm'), hosts: listOf(id, hosts, 'host'), datastores: [], networks: [], alarms: [] });
const setSince = (id, since) => { const l = readReg(); l.find((x) => x.id === id).corpSwitch.since = since; writeReg(l); resetModes(); };
let gen = 9000;

beforeEach(async () => {
  R._resetEdgeVcRegistryForTest(); resetModes();
  fs.rmSync(path.join(config.configDir, 'edge-vc-registry.json'), { force: true, recursive: true });
  INV.pruneInventory(new Set());
  writeReg([
    { id: 'vc-kr', name: 'KR', host: 'https://vc-kr.example/sdk', username: 'admin@vsphere.local', password: 'S3cret-kr', collectMode: 'direct', location: { region: '아시아' } },
    { id: 'vc-jp', name: 'JP', host: 'https://vc-jp.example', username: 'u', password: 'p-jp', collectMode: 'direct', location: { region: '아시아' } },
  ]);
  store.snapshot = snap('vc-kr', 10, 3);
});

test('전환 절차 나 — 시작 → 전환 중(그 엣지 인벤토리만 받음) → 한 주기 · 수량 대조 → 마침(비밀번호 삭제 · 법인 관리) · 작업 기록', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR edge')] });
  let row = await rowOf('vc-kr');
  assert.equal(row.state, 'both'); assert.equal(row.switchable, true);
  // 전환 전에는 중앙 직접 수집 vCenter 의 엣지 인벤토리를 받지 않는다(v2.607)
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 403);
  // 게이트
  assert.equal((await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-kr'] }, 'sadm3110')).status, 403);
  assert.equal((await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-kr'] }, 'demo')).status, 403);
  const pre = await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-kr', 'vc-jp'], dryRun: true });
  assert.equal(pre.status, 200, JSON.stringify(pre.body));
  assert.deepEqual(pre.body.plan.map((p) => [p.id, p.agent, p.central.vms, p.central.hosts]), [['vc-kr', 'edge-kr', 10, 3]]);
  assert.equal(pre.body.skipped[0].id, 'vc-jp');
  assert.equal(readReg().find((x) => x.id === 'vc-kr').corpSwitch, undefined, '미리 보기는 바꾸지 않는다');
  const go = await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-kr'] });
  assert.equal(go.body.started.length, 1);
  let v = readReg().find((x) => x.id === 'vc-kr');
  assert.equal(v.collectMode, 'direct'); assert.equal(v.password, 'S3cret-kr', '마칠 때까지 중앙 수집 그대로'); assert.equal(v.corpSwitch.agent, 'edge-kr');
  row = await rowOf('vc-kr');
  assert.equal(row.state, 'switching'); assert.equal(row.central.switching.agent, 'edge-kr');
  // 다른 엣지는 여전히 거절 · 담당 엣지는 받는다
  resetModes();
  assert.equal((await pushInv(TOK_US, 'vc-kr', 10, 3)).status, 403);
  // 한 주기 전 — 기다림
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 5, 3)).status, 200);
  let f = C.finishDirectSwitches({ snapshot: store.snapshot });
  assert.equal(f.finished.length, 0); assert.match(f.waiting[0].reason, /한 주기/);
  // 한 주기 뒤 — 수 차이가 크면 마치지 않고 사유를 남긴다
  setSince('vc-kr', Date.now() - C.SWITCH_MIN_MS - 1000);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 5, 3)).status, 200);
  f = C.finishDirectSwitches({ snapshot: store.snapshot });
  assert.equal(f.finished.length, 0); assert.match(f.waiting[0].reason, /VM 수 차이.*중앙 10.*엣지 5/);
  assert.match(readReg().find((x) => x.id === 'vc-kr').corpSwitch.lastCheck.reason, /VM 수 차이/);
  // 수가 맞으면(허용 안) 요약 수신 때 마친다
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 9, 3)).status, 200);
  const rep = await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR edge')] });
  assert.equal(rep.body.corpAuto.switched, 1, JSON.stringify(rep.body.corpAuto));
  v = readReg().find((x) => x.id === 'vc-kr');
  assert.deepEqual([v.collectMode, v.managedBy, v.corpAgent, v.username, v.password, v.name, v.host, v.corpSwitch], ['site', 'corp', 'edge-kr', '', '', 'KR edge', 'https://vc-kr.example/sdk', undefined]);
  assert.ok(audit.listAudit({ limit: 50 }).items.some((a) => a.action === 'vCenter 법인 관리로 전환(중앙 직접 수집에서)' && a.target === 'vc-kr'));
  assert.ok(audit.listAudit({ limit: 50 }).items.some((a) => a.action === 'vCenter 법인 전환 시작(중앙 직접 수집 → 법인)' && a.target === 'vc-kr'));
  assert.equal((await rowOf('vc-kr')).state, 'corp');
});

test('시작 막음 — 주소 다름 · 중앙 수집 비정상 · 낡은 요약 · 자료 주인 다름 · 중앙에만', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://other.example', 'KR'), item('vc-jp', 'https://vc-jp.example', 'JP')] });
  const kr = await rowOf('vc-kr');
  assert.equal(kr.switchable, false); assert.match(kr.switchBlock, /주소/);
  store.snapshot = snap('vc-jp', 4, 1, { status: 'unreachable' });
  const r = await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-jp'], dryRun: true });
  assert.equal(r.body.plan.length, 0); assert.match(r.body.skipped[0].reason, /정상이 아닙니다/);
  store.snapshot = snap('vc-jp', 4, 1, { stale: true });
  assert.match((await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-jp'], dryRun: true })).body.skipped[0].reason, /낡음/);
  store.snapshot = { vcenters: [], vms: [], hosts: [] };
  assert.match((await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-jp'], dryRun: true })).body.skipped[0].reason, /수집 결과에 없/);
  // 순수 판정 — 낡은 요약 · 자료 주인 다름
  const now = Date.now();
  const central = [{ id: 'x', name: 'x', host: 'https://x.example', collectMode: 'direct' }];
  const e = (recvAt) => [{ agent: 'e1', recvAt, items: [{ id: 'x', name: 'x', host: 'https://x.example', enabled: true, maintenance: false, location: {} }], listed: true }];
  assert.match(R.compareVcRegistries({ central, edges: e(now - R.EDGE_VC_STALE_MS - 1), now }).rows[0].switchBlock, /낡/);
  assert.match(R.compareVcRegistries({ central, edges: e(now), owners: new Map([['x', 'e2']]), now }).rows[0].switchBlock, /자료 주인/);
  assert.equal(R.compareVcRegistries({ central, edges: e(now), now }).rows[0].switchable, true);
});

test('취소 — 표지를 떼고 전환 중 받은 엣지 인벤토리를 지운다 · 다시 받지 않는다 · 작업 기록', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-kr'] });
  resetModes();
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 200);
  assert.ok(INV.getInventory('vc-kr'));
  assert.equal((await adm('POST', '/vcenter-edge-registry/switch/cancel', { id: 'vc-kr' }, 'demo')).status, 403);
  const c = await adm('POST', '/vcenter-edge-registry/switch/cancel', { id: 'vc-kr' });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const v = readReg().find((x) => x.id === 'vc-kr');
  assert.equal(v.corpSwitch, undefined); assert.equal(v.password, 'S3cret-kr'); assert.equal(v.collectMode, 'direct');
  assert.equal(INV.getInventory('vc-kr'), null, '전환 중 받은 인벤토리를 지운다');
  resetModes();
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 403);
  assert.equal((await adm('POST', '/vcenter-edge-registry/switch/cancel', { id: 'vc-kr' })).status, 409);
  assert.ok(audit.listAudit({ limit: 50 }).items.some((a) => a.action === 'vCenter 법인 전환 취소'));
});

test('전환 중 표지 — 주소 · 수집 방식을 바꾸면 버린다 · 본문으로 만들 수 없다 · 마칠 때 조건이 바뀌었으면 기다림', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-kr'] });
  assert.equal(V.updateVcenter('vc-kr', { maintenance: true }).ok, true);
  assert.ok(readReg().find((x) => x.id === 'vc-kr').corpSwitch, '다른 칸 수정은 표지를 둔다');
  assert.equal(V.updateVcenter('vc-kr', { host: 'https://vc-kr2.example' }).ok, true);
  assert.equal(readReg().find((x) => x.id === 'vc-kr').corpSwitch, undefined, '주소가 바뀌면 버린다');
  assert.equal(V.addVcenter({ id: 'vc-new', name: 'N', host: 'https://n.example', username: 'u', password: 'p', corpSwitch: { agent: 'edge-kr', since: 1 } }).ok, true);
  assert.equal(readReg().find((x) => x.id === 'vc-new').corpSwitch, undefined, '본문으로 만들 수 없다');
  // 마칠 때 다른 엣지도 같은 id 를 올리면(충돌) 기다린다
  writeReg(readReg().map((x) => (x.id === 'vc-kr' ? { ...x, host: 'https://vc-kr.example', corpSwitch: { agent: 'edge-kr', since: Date.now() - C.SWITCH_MIN_MS - 1000 } } : x)));
  resetModes();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 200);
  await report(TOK_US, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR dup')] });
  const f = C.finishDirectSwitches({ snapshot: store.snapshot });
  assert.equal(f.finished.length, 0); assert.match(f.waiting[0].reason, /대조 상태|다른 엣지/);
  // 담당 엣지의 기록이 빠지고 다른 엣지만 올리면(상태는 여전히 '전환 중') — 담당 엣지 확인이 막는다
  R.removeEdgeVcRecord('edge-kr');
  assert.equal((await rowOf('vc-kr')).state, 'switching');
  const f2 = C.finishDirectSwitches({ snapshot: store.snapshot });
  assert.equal(f2.finished.length, 0); assert.match(f2.waiting[0].reason, /그 엣지의 신선한 요약/);
  { const v = V.listRegistry().find((x) => x.id === 'vc-kr'); assert.equal(v.managedBy, undefined); assert.equal(v.collectMode, 'direct', '마치지 않았다(주소를 바꿀 때 비밀번호는 secretCarry 로 이미 버려졌다)'); assert.ok(v.corpSwitch); }
});

test('수량 허용 범위 · 모름은 통과가 아니다', () => {
  const t = C.SWITCH_TOLERANCE;
  assert.equal(C.withinTolerance(10, 8, t.vms), true); assert.equal(C.withinTolerance(10, 7, t.vms), false);
  assert.equal(C.withinTolerance(1000, 950, t.vms), true); assert.equal(C.withinTolerance(1000, 949, t.vms), false);
  assert.equal(C.withinTolerance(3, 2, t.hosts), true); assert.equal(C.withinTolerance(3, 1, t.hosts), false);
  assert.equal(C.withinTolerance(null, 0, t.vms), false); assert.equal(C.withinTolerance(0, 0, t.vms), true);
  assert.match(C.countVerdict({ vms: 1, hosts: 1 }, { vms: null, hosts: 1 }), /읽지 못/);
  const old = { agent: 'edge-kr', at: Date.now() - R.EDGE_VC_STALE_MS - 10, data: { vcenter: { status: 'connected' }, vms: [], hosts: [] } };
  assert.match(C.edgeCounts('x', 'edge-kr', { get: () => old }).why, /낡/);
  assert.match(C.edgeCounts('x', 'edge-kr', { get: () => ({ ...old, at: Date.now() }), since: Date.now() + 1 }).why, /새로 올리지/);
  assert.match(C.edgeCounts('x', 'edge-kr', { get: () => ({ ...old, at: Date.now(), agent: 'other' }) }).why, /다른 엣지/);
  assert.match(C.edgeCounts('x', 'edge-kr', { get: () => ({ ...old, at: Date.now(), data: { vcenter: { status: 'unreachable' } } }) }).why, /정상이 아닙니다/);
});

test('웹 · 서버 상태 키가 같다(switching 포함)', () => {
  for (const k of Object.keys(R.VC_COMPARE_STATES)) assert.ok(WEB.STATE_TONE[k], k);
  assert.ok(WEB.STATE_ORDER.includes('switching'));
});

// ── 반증(v3.110) 6건 ──
test('반증 1 · 5 — 표지가 떨어지거나(주소 변경 · 되돌림) 중앙 직접 수집인 동안 남은 엣지 소유는 귀속 · 설정 배포에 쓰지 않고 수집 주기 정리가 지운다', async () => {
  const own = (await import('../src/routes/central.js'))._ownershipForTest();
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-kr'] });
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 200);
  assert.equal(INV.getInventory('vc-kr').agent, 'edge-kr');
  // 전환 중에도 direct 이므로 설정 배포 · 쓰기 소유에 넣지 않는다(엣지는 자기 등록부로 수집한다)
  assert.equal(own.edgeVcenterSet('edge-kr').has('vc-kr'), false);
  assert.equal(own.agentOwnsVcenter('edge-kr', 'vc-kr'), false);
  // 주소를 바꿔 표지가 떨어진다 → 저장 직후(5초 캐시 안)에도 엣지 push 는 403
  assert.equal(V.updateVcenter('vc-kr', { host: 'https://vc-kr2.example', password: 'n' }).ok, true);
  assert.equal(readReg().find((x) => x.id === 'vc-kr').corpSwitch, undefined);
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 403, '저장 직후 캐시가 옛 전환 표지를 쓰지 않는다');
  assert.equal(own.edgeVcenterSet('edge-kr').has('vc-kr'), false);
  // 수집 주기의 정리(store.js 와 같은 입력)가 남은 소유를 지운다
  const directOwner = new Map(V.listRegistry().filter((v) => v.collectMode !== 'site').map((v) => [String(v.id), V.corpSwitchAgent(v)]));
  INV.pruneInventory(new Set(V.listRegistry().map((v) => v.id)), { directOwner });
  assert.equal(INV.getInventory('vc-kr'), null);
  // 전환 중이고 주인이 담당 엣지면 정리가 남긴다 · 다른 엣지 주인은 지운다
  writeReg(readReg().map((x) => (x.id === 'vc-kr' ? { ...x, host: 'https://vc-kr.example', corpSwitch: { agent: 'edge-kr', since: Date.now() } } : x)));
  resetModes();
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 200);
  const dm = () => new Map(V.listRegistry().filter((v) => v.collectMode !== 'site').map((v) => [String(v.id), V.corpSwitchAgent(v)]));
  INV.pruneInventory(new Set(['vc-kr', 'vc-jp']), { directOwner: dm() });
  assert.ok(INV.getInventory('vc-kr'), '전환 중 담당 엣지 것은 남긴다');
  INV.setInventoryOwner('vc-kr', 'edge-us');
  INV.pruneInventory(new Set(['vc-kr', 'vc-jp']), { directOwner: dm() });
  assert.equal(INV.getInventory('vc-kr'), null, '담당이 아닌 엣지 주인은 지운다');
  // store.js 가 그 입력으로 부른다(소스 고정)
  const src = fs.readFileSync(new URL('../src/store.js', import.meta.url), 'utf8');
  assert.match(src, /pruneInventory\(ids, \{ directOwner \}\)/);
  assert.match(src, /corpSwitchAgent\(v, now\)/);
});

test('반증 2 · 6 — 빈 목록 · 목록 없음 · 한쪽만 0 · 오래된 값 표지는 마침을 통과하지 못한다', async () => {
  const now = Date.now();
  const inv = (data) => () => ({ agent: 'edge-kr', at: now, data });
  assert.match(C.edgeCounts('x', 'edge-kr', { now, get: inv({ vcenter: { status: 'connected' } }) }).why, /목록이 없습니다/);
  assert.match(C.edgeCounts('x', 'edge-kr', { now, get: inv({ vcenter: { status: 'connected', stale: true }, vms: [], hosts: [] }) }).why, /오래된 값/);
  assert.match(C.countVerdict({ vms: 2, hosts: 1 }, { vms: 0, hosts: 0 }), /한쪽만 0/);
  assert.match(C.countVerdict({ vms: 2, hosts: 1 }, { vms: 2, hosts: 0 }), /호스트 수가 한쪽만 0/);
  assert.match(C.countVerdict({ vms: 0, hosts: 1 }, { vms: 1, hosts: 1 }), /VM 수가 한쪽만 0/);
  assert.equal(C.countVerdict({ vms: 0, hosts: 0 }, { vms: 0, hosts: 0 }), null, '둘 다 0 이면 같은 상태');
  assert.equal(C.countVerdict({ vms: 2, hosts: 1 }, { vms: 1, hosts: 1 }), null);
  // 끝에서 끝: 작은 vCenter(VM 2 · 호스트 1)에 빈 push → 마치지 않는다
  store.snapshot = snap('vc-kr', 2, 1);
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-kr'] });
  setSince('vc-kr', Date.now() - C.SWITCH_MIN_MS - 1000);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await post('/inventory', TOK_KR, { vcenterId: 'vc-kr', vcenter: { id: 'vc-kr', name: 'vc-kr', status: 'connected' } })).status, 200);
  const f = C.finishDirectSwitches({ snapshot: store.snapshot });
  assert.equal(f.finished.length, 0, JSON.stringify(f));
  const v = readReg().find((x) => x.id === 'vc-kr');
  assert.equal(v.collectMode, 'direct'); assert.equal(v.password, 'S3cret-kr');
});

test('반증 3 — 취소 직후(5초 캐시 안) 같은 엣지 push 는 403 · 소유가 되살아나지 않는다', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-kr'] });
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 200);   // 캐시가 '전환 중' 으로 찼다
  assert.equal((await adm('POST', '/vcenter-edge-registry/switch/cancel', { id: 'vc-kr' })).status, 200);
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 403);   // resetModes 없이
  assert.equal(INV.getInventory('vc-kr'), null);
});

test('반증 4 — 표지에 시한: 지나면 인벤토리를 받지 않고 · 다음 확인이 떼고 지움 · 엣지가 요약에서 빼도 전환 중으로 보여 취소할 수 있다', async () => {
  await report(TOK_KR, { gen: ++gen, items: [item('vc-kr', 'https://vc-kr.example', 'KR')] });
  await adm('POST', '/vcenter-edge-registry/switch', { ids: ['vc-kr'] });
  // 엣지가 요약에서 뺀다 → 여전히 '전환 중' · 표지로 알림 · 취소 가능
  await report(TOK_KR, { gen: ++gen, items: [] });
  let row = await rowOf('vc-kr');
  assert.equal(row.state, 'switching'); assert.ok(row.flags.includes('switch-edge-missing'), row.flags.join());
  assert.ok(row.central.switching.until > Date.now());
  // 시한이 지난다
  setSince('vc-kr', Date.now() - V.CORP_SWITCH_MAX_MS - 1000);
  assert.equal((await pushInv(TOK_KR, 'vc-kr', 10, 3)).status, 403, '시한이 지난 표지로는 받지 않는다');
  row = await rowOf('vc-kr');
  assert.equal(row.state, 'switching'); assert.ok(row.flags.includes('switch-expired')); assert.equal(row.central.switching.expired, true);
  assert.match(WEB.switchingText(row.central.switching), /시한 지남/);
  assert.equal(V.corpSwitchAgent(readReg().find((x) => x.id === 'vc-kr')), '');
  // 아무 엣지의 요약 수신이 떼고 인벤토리를 지운다 · 작업 기록
  INV.setInventory('vc-kr', { vcenter: { status: 'connected' }, vms: [], hosts: [] }, 'edge-kr', new Date().toISOString());
  const rep = await report(TOK_US, { gen: ++gen, items: [] });
  assert.equal(rep.body.corpAuto.switchExpired, 1, JSON.stringify(rep.body.corpAuto));
  assert.equal(readReg().find((x) => x.id === 'vc-kr').corpSwitch, undefined);
  assert.equal(INV.getInventory('vc-kr'), null);
  assert.ok(audit.listAudit({ limit: 50 }).items.some((a) => a.action === 'vCenter 법인 전환 시한 지남 — 자동 취소' && a.target === 'vc-kr'));
  // 미래 시각 표지도 무효
  assert.equal(V.corpSwitchAgent({ id: 'a', collectMode: 'direct', corpSwitch: { agent: 'e', since: Date.now() + 3600_000 } }), '');
  assert.equal(V.corpSwitchAgent({ id: 'a', collectMode: 'direct', corpSwitch: { agent: 'E ', since: Date.now() } }), 'e');
  assert.equal(V.corpSwitchAgent({ id: 'a', collectMode: 'site', corpSwitch: { agent: 'e', since: Date.now() } }), '');
});

test('반증 3 근거 — vcenterConfigGeneration 은 등록부 원문이 바뀔 때만 오른다(같은 원문 · 다른 파일은 그대로 · 지움은 오름)', async () => {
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
  CFG.loadVcenterConfig();   // 원래 상태로(다음 시험이 쓰는 등록부를 다시 읽는다)
});

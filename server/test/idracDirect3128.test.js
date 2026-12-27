import './_isolateConfig.js';
// v3.128.0(iDRAC 법인 전환 5-4 · docs/design/corp-federation-idrac): 절차 나(중앙 직접 스캔 대역) — 서비스 태그 수 대조 · 막는 조건 · 전환 · 되돌림 · 이력 잇기, 그리고 옛 엣지별 배정 → 스캔 대역.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.CENTRAL_TOKEN = 'shared-central-token-3128'; process.env.DATA_SOURCE = 'live'; process.env.SSRF_ALLOW_LOOPBACK = 'true';
let S; let R; let RI; let G; let X; let H; let A; let V; let config; let srv; let base; let P;
const T = {};
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const file = (f) => path.join(config.configDir, f);
const audit = () => fs.readFileSync(file('audit.ndjson'), 'utf8');

before(async () => {
  ({ config } = await import('../src/config.js'));
  S = await import('../src/idrac/scanRanges.js'); R = await import('../src/central/edgeIdracRanges.js'); RI = await import('../src/collector/remoteInventory.js'); G = await import('../src/idrac/registry.js');
  X = await import('../src/central/idracDirect.js'); H = await import('../src/idrac/historyLinks.js'); A = await import('../src/central/assignments.js'); V = await import('../src/central/edgeVcDefaults.js');
  P = await (await import('../src/idrac/db.js')).getDb();
  const D = await import('../src/datacenter/store.js'); const { addCollector } = await import('../src/collector/registry.js');
  for (const id of ['dc-pl', 'dc-us']) D.addDatacenter({ id, name: id });
  ['edge-pl', 'edge-us', 'edge-x'].forEach((id, i) => assert.equal(addCollector({ id, name: id, url: `https://10.1.1.${i + 1}:8080`, token: `collector-token-3128-${i}` }).ok, true));
  const express = (await import('express')).default; const { centralRouter } = await import('../src/routes/central.js'); const { adminRouter } = await import('../src/routes/admin.js');
  const app = express(); app.use(express.json({ limit: '1mb' })); app.use('/api/central', centralRouter);
  app.use((req, _r, n) => { const u = req.headers['x-u']; req.user = u === 'demo' ? { username: 'demo', role: 'admin', scope: null, demoGuest: true } : { username: 'full', role: 'admin', scope: u === 'scoped' ? { vcenters: ['vc-a'] } : null }; n(); });
  app.use('/api/admin', adminRouter);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); base = `http://127.0.0.1:${srv.address().port}`;
  const TK = await import('../src/central/agentTokens.js'); for (const a of ['edge-pl', 'edge-us', 'edge-x']) T[a] = TK.issueAgentToken(a).token;
  V.setEdgeVcDefault('edge-pl', { datacenterId: 'dc-pl', region: 'Europe' }); V.setEdgeVcDefault('edge-us', { datacenterId: 'dc-us', region: 'Americas' });
});
after(() => { srv?.close(); });
beforeEach(() => {
  for (const f of ['idrac-scan-ranges.json', 'edge-idrac-ranges.json', 'idrac-history-links.json']) fs.rmSync(file(f), { force: true, recursive: true });
  fs.writeFileSync(file('agent-assignments.json'), '{"assignments":[]}');   // 지우면 앞 시험의 손상 보존본 때문에 '못 읽음' 이 된다
  R._resetEdgeIdracRangesForTest(); H._resetHistoryLinksForTest(); S.listScanRanges(); G.deleteServers({ all: true }); for (const a of ['edge-pl', 'edge-us', 'edge-x']) RI.clearCollectorServers(a);
});

const req = async (url, method, body, headers = {}) => { const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: await r.json() }; };
const admin = (p, method = 'GET', body = null, u = 'full') => req(`/api/admin${p}`, method, body, { 'x-u': u });
let gen = Date.now();
const ok = (o = {}) => ({ at: Date.now() - 1000, state: 'ok', found: 2, authFailed: 0, cur: 1, ...o });
const report = (agent, items, o = {}) => req('/api/central/idrac-range-report', 'POST', { v: 1, gen: gen = Math.max(Date.now(), gen + 1), handover: 1, scanReq: 1, ver: '3.128.0', intervalMs: 3_600_000, items, ...o }, { 'X-Central-Token': T[agent] });
const NET = '10.94.10.0/24';
const item = (id, o = {}) => ({ id, service: 'S', ranges: [NET], enabled: true, mode: 'merge', last: ok(), ...o });
const esrv = (n, o = {}) => ({ id: `10.94.10.${n}`, name: `e${n}`, host: `10.94.10.${n}`, serviceTag: `TAG${n}`, type: 'idrac', scanRangeId: U(1), inv: { system: { model: 'R750' } }, ...o });
const range = (o = {}) => S.saveScanRanges({ datacenterId: 'dc-pl', service: 'C', ranges: [NET], username: 'root', password: 'range-pw', iloUsername: 'ilo', iloPassword: 'ilo-pw', ...o }).id;
const reg = (id, ns, extra = {}) => G.registerScanned(ns.map((n) => ({ ip: `10.94.10.${n}`, hostName: `c${n}`, serviceTag: `TAG${n}`, ...extra })), 'root', 'srv-pw', 'merge', '', 'dc-pl', { scanRangeId: id, scanRanges: [NET] });
/** 기본 상태 — 중앙 1·2 · 엣지 1·2(수집됨) · 엣지 스캔 정상. */
const ready = async (o = {}) => { const id = range(o.range); reg(id, o.central || [1, 2]); RI.setCollectorServers('edge-pl', '', (o.edge || [1, 2]).map((n) => esrv(n, o.esrv))); await report('edge-pl', [item(U(1), o.item)]); return id; };
const row = async (id) => (await admin('/idrac-edge-ranges')).body.rows.find((r) => r.central?.id === id);
const post = (id, o = {}, u) => admin('/idrac-edge-ranges/convert', 'POST', { ids: [id], expect: { [id]: 'edge-pl' }, ...o }, u);
const seenOf = async (id) => ({ [id]: (await post(id, { dryRun: true })).body.plan[0]?.counts.seen });
const convert = async (id, o = {}, u) => post(id, { seen: o.dryRun ? undefined : await seenOf(id), ...o }, u);

test('대조 — 서비스 태그로 양쪽 · 한쪽에만 있는 수를 세고, 하나씩 등록한 서버는 따로 센다', async () => {
  const id = await ready({ central: [1, 2, 3], edge: [2, 3, 4] });
  G.addServer({ id: 'hand1', name: 'hand1', host: '10.94.10.77', username: 'root', password: 'h', datacenterId: 'dc-pl' }); G.addServer({ id: 'hand2', name: 'hand2', host: '10.94.10.78', username: 'root', password: 'h', datacenterId: 'dc-us' });
  const r = await row(id); assert.equal(r.state, 'both'); assert.equal(r.convertible, true, r.convertBlock); assert.equal(r.handAgent, 'edge-pl');
  const { central, edge, both, centralOnly, centralOnlyNames, edgeOnly, edgeOnlyNames, unknown, manual } = r.counts;
  assert.deepEqual({ central, edge, both, centralOnly, centralOnlyNames, edgeOnly, edgeOnlyNames, unknown, manual }, { central: 3, edge: 3, both: 2, centralOnly: 1, centralOnlyNames: ['c1'], edgeOnly: 1, edgeOnlyNames: ['e4'], unknown: 0, manual: 1 }, '다른 법인의 같은 주소는 세지 않는다'); assert.deepEqual(r.counts.manualNames, ['hand1']);
});

test('태그 맞춤(순수) — 자리표시 · 빈 태그 · 한쪽에서 겹치는 태그는 모름이고 주소로 맞춰 넣지 않는다', () => {
  const m = X.matchByTag([{ tag: 'AB12CD3', name: 'a' }, { tag: 'To Be Filled By O.E.M.', name: 'b' }, { tag: 'DDX1234', name: 'd1' }, { tag: 'ddx1234', name: 'd2' }], [{ tag: ' ab12cd3 ', name: 'a', ok: true }, { tag: '', name: 'x' }, { tag: 'DDX1234', name: 'd' }]);
  assert.deepEqual([m.both, m.collected, m.centralOnly, m.edgeOnly, m.unknown], [1, 1, 0, 0, 5]);
  assert.match(X.countBlock({ central: 3, edge: 0 }), /한쪽만 0/); assert.match(X.countBlock({ central: 0, edge: 3 }), /한쪽만 0/);
  assert.equal(X.countBlock({ central: 0, edge: 0 }, { empty: true, found: 0 }), ''); assert.match(X.countBlock({ central: 0, edge: 0 }, { empty: true, found: null }), /양쪽 모두/); assert.match(X.countBlock({ central: 0, edge: 0 }, { found: 0 }), /양쪽 모두/);
  assert.match(X.countBlock({ central: 2, edge: 2, both: 0 }), /하나도/); assert.match(X.countBlock({ central: 2, edge: 2, both: 2, collected: 0 }), /발견만/);
});

test('막는 조건 — 모름은 통과가 아니고, 막힌 대역은 실행해도 아무것도 바뀌지 않는다', async () => {
  const cases = [
    ['엣지 스캔 전', { item: { last: null } }, /아직 이 대역을 스캔하지/], ['인증 실패', { item: { last: ok({ authFailed: 1 }) } }, /인증 실패/], ['실패', { item: { last: ok({ state: 'fail' }) } }, /실패/],
    ['중지', { item: { last: ok({ state: 'stopped' }) } }, /중지/], ['수 모름', { item: { last: ok({ found: null }) } }, /모릅니다|모름/], ['고친 뒤 스캔 전', { item: { last: ok({ cur: undefined }) } }, /지금의 대역/], ['오래된 스캔', { item: { last: ok({ at: Date.now() - 26 * 3_600_000 }) } }, /마지막 스캔이 오래됐/], ['꺼짐', { item: { enabled: false } }, /꺼진/],
    ['엣지 0대', { edge: [] }, /한쪽만 0/], ['다른 망', { esrv: { serviceTag: 'OTHER' }, edge: [1] }, /하나도/], ['수집 전', { esrv: { inv: null } }, /발견만/], ['다른 대역의 서버', { esrv: { scanRangeId: U(9) } }, /한쪽만 0/],
  ];
  for (const [name, o, re] of cases) {
    fs.rmSync(file('idrac-scan-ranges.json'), { force: true }); S.listScanRanges(); G.deleteServers({ all: true });
    const id = await ready(o); const r = await row(id);
    assert.equal(r.convertible, false, name); assert.match(r.convertBlock, re, name);
    const go = await convert(id); assert.deepEqual([go.status, go.body.started.length], [200, 0], name); assert.match(go.body.skipped[0].reason, re, name);
    assert.deepEqual([S.getScanRangeRaw(id).password, S.getScanRangeRaw(id).managedBy, G.loadRegistry().length], ['range-pw', undefined, 2], name);
  }
});

test('막는 조건 — 엣지 목록을 못 받음 · 오래됨 · 요약 낡음 · 다른 중앙 대역과 겹침 · 미리 본 뒤 담당이 바뀜', async () => {
  const id = await ready(); RI.clearCollectorServers('edge-pl');
  let r = await row(id); assert.match(r.convertBlock, /아직 받지 못/); assert.equal(r.counts.edge, null, '못 받은 수는 0 이 아니다');
  const real = Date.now; Date.now = () => real() - R.EDGE_RANGE_STALE_MS - 60_000; try { RI.setCollectorServers('edge-pl', '', [esrv(1), esrv(2)]); } finally { Date.now = real; }
  assert.match((await row(id)).convertBlock, /오래됐/);
  RI.setCollectorServers('edge-pl', '', [esrv(1), esrv(2)]); assert.equal((await row(id)).convertible, true);
  assert.match(X.switchDirect([id], { now: Date.now() + R.EDGE_RANGE_STALE_MS + 60_000 }).skipped[0].reason, /오래됐/);
  assert.match((await convert(id, { expect: { [id]: 'edge-us' } })).body.skipped[0].reason, /담당 엣지가 바뀌었/);
  S.saveScanRanges({ datacenterId: 'dc-pl', service: 'D', ranges: ['10.94.10.200-10.94.11.5'], username: 'root', password: 'x' });
  assert.match((await row(id)).convertBlock, /겹칩니다/);
});

test('전환 — 계정과 서버를 지우고 전환 중으로 보이다가 엣지 다음 보고에 법인 관리가 된다 · 하나씩 등록한 서버는 남는다', async () => {
  const id = await ready(); G.addServer({ id: 'hand1', name: 'hand1', host: '10.94.10.77', username: 'root', password: 'h', datacenterId: 'dc-pl' });
  assert.equal((await convert(id, {}, 'demo')).status, 403); assert.equal((await convert(id, {}, 'scoped')).status, 403);
  const dry = await convert(id, { dryRun: true }); const p = dry.body.plan[0];
  assert.deepEqual([p.kind, p.agent, p.passwords, p.serverAccounts, dry.body.totals.servers, G.loadRegistry().length, S.getScanRangeRaw(id).password], ['direct', 'edge-pl', 2, 2, 2, 3, 'range-pw']);
  assert.doesNotMatch(JSON.stringify(dry.body), /range-pw|srv-pw|ilo-pw/);
  const go = await convert(id); assert.equal(go.body.started.length, 1, JSON.stringify(go.body));
  const e = S.getScanRangeRaw(id); assert.deepEqual([e.managedBy, e.corpAgent, e.corpRangeId, e.username, e.password, e.ilo], ['corp', 'edge-pl', U(1), '', '', { username: '', password: '' }]);
  assert.deepEqual(G.loadRegistry().map((s) => s.id), ['hand1']); assert.equal(S.enabledScanRanges().length, 0, '중앙은 더 스캔하지 않는다');
  for (const f of ['idrac-scan-ranges.json', 'idrac.json', 'audit.ndjson', 'idrac-history-links.json']) assert.doesNotMatch(fs.readFileSync(file(f), 'utf8'), /range-pw|srv-pw|ilo-pw/, f);
  assert.match(audit(), /중앙 직접 iDRAC 대역 법인 관리로 전환/);
  const r = await row(id); assert.deepEqual([r.state, r.handover], ['switching', undefined]);
  await new Promise((d) => setTimeout(d, 5)); await report('edge-pl', [item(U(1))]); assert.equal((await row(id)).state, 'corp');
  // 되돌림 — 스캔 주체는 다시 중앙 직접 · 계정은 비어 있다 · 엣지로 배정이 내려가지 않는다
  const back = await admin('/idrac-edge-ranges/revert', 'POST', { id }); assert.equal(back.status, 200, JSON.stringify(back.body));
  const b = S.getScanRangeRaw(id); assert.deepEqual([b.managedBy, b.agent, b.password, b.corpSwitchedAt, b.corpFrom], [undefined, '', '', undefined, undefined]);
  assert.match(audit(), /스캔 주체 = 중앙 직접/);
  // 잘못 되돌렸으면 — 계정을 중앙에 다시 넣지 않고 항목만 지우면 법인 관리로 다시 올라온다(안내 문구 그대로)
  assert.match((await row(id)).convertBlock, /중앙 항목을 지우세요/); assert.equal(S.removeScanRanges(id).ok, true); await report('edge-pl', [item(U(1))]);
  assert.deepEqual(S.listScanRanges().map((x) => [x.managedBy, x.corpAgent, x.hasPassword]), [['corp', 'edge-pl', false]]);
});

test('지울 서버 — 이 대역 번호가 붙고 법인이 같은 등록만 지운다(번호 없는 등록 · 사람이 옮긴 서버 · 없어진 대역의 서버는 남기고 이름을 보인다)', async () => {
  const id = await ready();
  G.bulkAddByIps({ ips: '10.94.10.30', username: 'root', password: 'bulk', vcenterId: 'vc-us' });
  G.registerScanned([{ ip: '10.94.10.31', hostName: 'moved', serviceTag: 'TAG31' }], 'root', 'p', 'merge', '', 'dc-pl', { scanRangeId: id }); G.updateServer('10.94.10.31', { datacenterId: 'dc-us' });
  G.registerScanned([{ ip: '10.94.10.32', hostName: 'dead', serviceTag: 'TAG32' }], 'root', 'p', 'merge', '', 'dc-pl', { scanRangeId: U(77) });
  const live = S.saveScanRanges({ datacenterId: 'dc-us', service: 'L', ranges: ['10.99.0.0/24'], username: 'root', password: 'x' }).id; G.registerScanned([{ ip: '10.94.10.33', hostName: 'other', serviceTag: 'TAG33' }], 'root', 'p', 'merge', '', 'dc-pl', { scanRangeId: live });
  const c = (await row(id)).counts; assert.deepEqual([c.central, c.manual, c.manualNames.slice().sort()], [2, 3, ['10.94.10.30', 'dead', 'moved']]);
  assert.equal((await convert(id)).body.started.length, 1); assert.deepEqual(G.loadRegistry().map((s) => s.id).sort(), ['10.94.10.30', '10.94.10.31', '10.94.10.32', '10.94.10.33']);
});

test('미리 본 뒤 지워질 서버 · 엣지 확인이 달라지면 실행하지 않는다 · 엣지가 발견만 한 서버를 이름으로 알린다', async () => {
  const id = await ready({ central: [1, 2, 3], edge: [1, 2, 3] }); RI.setCollectorServers('edge-pl', '', [esrv(1), esrv(2, { inv: null }), esrv(3)]);
  const c = (await row(id)).counts; assert.deepEqual([c.both, c.foundOnly, c.foundOnlyNames], [3, 1, ['c2']]);
  const seen = await seenOf(id); RI.setCollectorServers('edge-pl', '', [esrv(1)]);
  const r = await post(id, { seen }); assert.deepEqual([r.body.started.length, G.loadRegistry().length], [0, 3]); assert.match(r.body.skipped[0].reason, /서버 목록이 바뀌었/);
  assert.match((await post(id, {})).body.skipped[0].reason, /서버 목록이 바뀌었/, '미리 본 값이 없으면 실행하지 않는다');
});

test('난수로 바꾼 서버 — 엣지가 지금도 수집하는 것이 확인되지 않으면 이름으로 알리고, 미리 본 뒤 바뀌면 실행하지 않는다', async () => {
  const id = await ready({ central: [1, 2, 3, 4], edge: [] }); const now = Date.now(); const idOf = (n) => G.loadRegistry().find((x) => x.name === `c${n}`).id; const S1 = (t) => ({ t, temps: { Inlet: 21 } });
  const put = (o = {}) => RI.setCollectorServers('edge-pl', '', [esrv(1, { sensors: S1(now - 60_000), ...o }), esrv(2, { sensors: S1(now - 3 * 3_600_000) }), esrv(3, { serviceTag: '' })]);   // 1 지금 수집 · 2 바꾸기 전의 옛 수집 기록 · 3 태그 모름 · 4 엣지에 없음
  put(); assert.equal('randOnly' in (await row(id)).counts, false, '난수로 바꾼 서버가 없으면 칸도 없다');
  const seen0 = await seenOf(id); assert.equal(G.markRotated([1, 2, 3, 4].map(idOf)), 4);
  const c = (await row(id)).counts; assert.deepEqual([c.randOnly, [...c.randOnlyNames].sort()], [3, ['c2', 'c3', 'c4']]);
  assert.match((await post(id, { seen: seen0 })).body.skipped[0].reason, /서버 목록이 바뀌었/, '미리 본 뒤 난수로 바꿨다');
  const seen = await seenOf(id); put({ sensors: null }); assert.deepEqual([(await row(id)).counts.randOnly, (await post(id, { seen })).body.started.length], [4, 0], '엣지가 그 사이 수집을 멈췄다');
  put(); assert.equal((await convert(id)).body.started.length, 1, '막지는 않는다 — 값은 일괄 변경의 기록에 있다');
});

test('엣지에서 사람이 누른 스캔 — 자기 비밀번호로 등록된 장비의 거부는 대역 계정의 잘못이 아니라 막지 않는다', async () => {
  const id = await ready({ item: { last: ok({ authFailed: 2, ownFailed: 2 }) } }); assert.deepEqual([(await row(id)).convertible, (await row(id)).convertBlock], [true, undefined]);
  await report('edge-pl', [item(U(1), { last: ok({ authFailed: 3, ownFailed: 2 }) })]); assert.match((await row(id)).convertBlock, /인증 실패 1대/);
  await report('edge-pl', [item(U(1), { last: ok({ authFailed: 0, ownFailed: 9, authSkipped: 1 }) })]); assert.match((await row(id)).convertBlock, /인증 실패 1대/);
});

test('막는 조건 — 같은 엣지에 겹치는 옛 배정이 남았거나 배정을 못 읽으면 절차 가 · 나 모두 막는다', async () => {
  const id = await ready(); A.addAssignment({ agent: 'EDGE-PL', ips: '10.94.10.40', username: 'root', password: 'a' }); A.addAssignment({ agent: 'edge-us', ips: '10.94.10.41;10.95.1.7', username: 'root', password: 'a' });
  assert.match((await row(id)).convertBlock, /옛 IP 배정이 남아/); A.removeAssignment('edge-pl'); assert.equal((await row(id)).convertible, true);
  const del = S.saveScanRanges({ datacenterId: 'dc-us', service: 'U', ranges: ['10.95.1.0/24'], username: 'root', password: 'p', agent: 'edge-us' }).id; await report('edge-us', []); assert.match((await row(del)).convertBlock, /옛 IP 배정이 남아/);
  fs.writeFileSync(file('agent-assignments.json'), '{"assignments":[{'); assert.match((await row(id)).convertBlock, /배정을 읽지 못/);
  (await import('../src/util/settingsLoadError.js')).confirmSettingsDefault('agent-assignments.json');
});

test('엣지 요약 — 지금의 대역 · 계정으로 돈 스캔에만 표지를 붙인다', async () => {
  const E = await import('../src/agent/idracRangePush.js'); const id = range(); const cur = () => E.summarizeRange(S.getScanRangeRaw(id)).last?.cur;
  S.recordScanRangeRun(id, { scanned: 254, found: 2, authFailed: 0, forUpdatedAt: S.getScanRangeRaw(id).updatedAt }); assert.equal(cur(), 1);
  S.saveScanRanges({ id, datacenterId: 'dc-pl', password: 'new-pw' }); assert.equal(cur(), undefined);
  S.recordScanRangeRun(id, { scanned: 254, found: 2, forUpdatedAt: S.getScanRangeRaw(id).updatedAt }); await new Promise((d) => setTimeout(d, 5));
  S.saveScanRanges({ id, datacenterId: 'dc-pl', service: '' }); assert.equal(cur(), 1, '이름만 바꾼 저장은 다시 스캔하지 않아도 된다'); await new Promise((d) => setTimeout(d, 5));
  assert.equal(S.setScanRangeLabel(id, '라벨', { datacenterId: 'dc-pl' }).ok, true); assert.equal(cur(), 1);
  S.saveScanRanges({ id, datacenterId: 'dc-pl', ranges: ['10.94.10.0/25'] }); assert.equal(cur(), undefined);
  S.updateScanRangeEntries((e) => { e[id].updatedAt = null; }); S.recordScanRangeRun(id, { scanned: 1, found: 0, forUpdatedAt: null }); assert.equal(cur(), 1, '판이 없는 옛 항목도 스캔하면 풀린다');
  // 스캔이 도는 사이 — 이름만 바꾸면 그 스캔은 지금 것이고, 계정을 바꾸면 아니다
  const { scannedVersion } = await import('../src/idrac/scanPoller.js'); let raw = S.getScanRangeRaw(id); await new Promise((d) => setTimeout(d, 5));
  S.saveScanRanges({ id, datacenterId: 'dc-pl', service: '도는 중 이름' }); S.recordScanRangeRun(id, { scanned: 1, forUpdatedAt: scannedVersion(raw) }); assert.equal(cur(), 1);
  raw = S.getScanRangeRaw(id); await new Promise((d) => setTimeout(d, 5)); S.saveScanRanges({ id, datacenterId: 'dc-pl', iloPassword: 'ilo-new', iloUsername: 'ilo' }); S.recordScanRangeRun(id, { scanned: 1, forUpdatedAt: scannedVersion(raw) }); assert.equal(cur(), undefined);
  S.recordScanRangeRun(id, { scanned: 254, found: 2 }); assert.equal(cur(), undefined, '어느 판인지 모르면 붙이지 않는다');
  assert.equal(S.scannedAsIs({ updatedAt: null, lastRun: { at: 1 } }), false, '옛 판의 기록은 판이 없는 항목이어도 확인된 것이 아니다'); assert.equal(S.scannedAsIs({ lastRun: { forUpdatedAt: undefined }, updatedAt: undefined }), false);
  assert.match(fs.readFileSync(new URL('../src/idrac/scanPoller.js', import.meta.url), 'utf8'), /forUpdatedAt: scannedVersion\(raw\)/);
});

test('폴러 — 읽는 사이 등록이 지워지면 남은 읽기를 하지 않고 인벤토리를 되살리지 않는다', async () => {
  const http = await import('node:http'); let hits = 0; let after = 0; let removed = false;
  const bmc = http.createServer((q, r) => { hits += 1; if (removed) after += 1; if (hits === 1) { G.removeServersBatch(['z1']); removed = true; } setTimeout(() => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(/\/(Chassis|Systems)$/.test(q.url) ? { Members: [{ '@odata.id': `${q.url}/1` }] } : { Id: '1', PowerControl: [{ PowerConsumedWatts: 100 }], Temperatures: [], Fans: [] })); }, 10); });
  await new Promise((d) => bmc.listen(0, '127.0.0.1', d)); const { pollNow } = await import('../src/idrac/poller.js'); const { getInventory } = await import('../src/idrac/invCache.js');
  try {
    fs.writeFileSync(file('idrac.json'), JSON.stringify({ servers: [{ id: 'z1', name: 'z1', host: `http://127.0.0.1:${bmc.address().port}`, username: 'root', password: 'p', type: 'idrac', enabled: true, hostNames: [] }] })); assert.equal(G.loadRegistry().length, 1);
    await pollNow({ manual: true }); assert.ok(hits >= 1); assert.ok(after <= 3, `지운 뒤 요청 ${after}건`); assert.equal(getInventory('z1'), null);
  } finally { bmc.close(); bmc.closeAllConnections?.(); }
});

test('전환 — 서버 등록부 · 이력 연결을 저장하지 못하면 아무것도 바꾸지 않는다', async () => {
  const id = await ready();
  fs.rmSync(file('idrac-history-links.json'), { force: true }); fs.mkdirSync(file('idrac-history-links.json')); H._resetHistoryLinksForTest();
  const r = await convert(id); assert.equal(r.body.ok, false); assert.equal(r.body.code, 'write-failed');
  assert.deepEqual([S.getScanRangeRaw(id).password, S.getScanRangeRaw(id).managedBy, G.loadRegistry().length], ['range-pw', undefined, 2]);
  fs.rmSync(file('idrac-history-links.json'), { recursive: true }); H._resetHistoryLinksForTest(); assert.equal((await convert(id)).body.started.length, 1);
});

test('전환 — 서버를 지우다 실패하면 대역 · 이력 연결을 되돌리고, 되돌리기도 실패하면 바뀐 사실을 실패로 기록한다', async () => {
  const id = await ready(); const seen = await seenOf(id); const real = fs.renameSync; let ranges = 0; let failRanges = 0;
  fs.renameSync = (a, b) => { const n = path.basename(String(b)); if (n === 'idrac.json') throw new Error('EIO'); if (n === 'idrac-scan-ranges.json' && ++ranges === failRanges) throw new Error('EIO'); return real(a, b); };
  try {
    const r = await post(id, { seen }); assert.deepEqual([r.body.ok, r.body.code], [false, 'write-failed']);
    const e = S.getScanRangeRaw(id); assert.deepEqual([e.managedBy, e.password, e.ilo.password, G.loadRegistry().length, H.historyLinkOf('TAG1')], [undefined, 'range-pw', 'ilo-pw', 2, null]);
    ranges = 0; failRanges = 2; const n = audit().split('\n').length; const b = await post(id, { seen });
    assert.deepEqual([b.body.ok, b.body.partial, S.getScanRangeRaw(id).managedBy], [false, undefined, 'corp']); assert.match(b.body.reason, /이미 법인 관리로/); assert.ok(H.historyLinkOf('TAG1')); assert.match(audit(), /지우지 못한 서버별 비밀번호 2개/);
    assert.match(audit().split('\n').slice(n - 1).join('\n'), /중앙 직접 iDRAC 대역 법인 관리로 전환.*"result":"fail"|"result":"fail".*중앙 직접 iDRAC 대역 법인 관리로 전환/);
  } finally { fs.renameSync = real; }
});

test('막는 조건 — 같은 대역을 두 엣지가 등록 · 이미 법인 관리인 대역과 겹침 · 엣지 요약이 낡음(목록은 최신) · OME 는 세지 않는다', async () => {
  V.setEdgeVcDefault('edge-x', { datacenterId: 'dc-pl', region: 'Europe' }); const id = await ready();
  try {
    await report('edge-x', [item(U(2))]); assert.match((await row(id)).convertBlock, /엣지가 둘 이상/); await report('edge-x', []); assert.equal((await row(id)).convertible, true);
    G.addServer({ id: 'ome1', name: 'ome1', type: 'ome', host: '10.94.10.90', username: 'root', password: 'h', datacenterId: 'dc-pl' }); assert.equal((await row(id)).counts.manual, 0);
    const later = Date.now() + R.EDGE_RANGE_STALE_MS + 60_000; const real = Date.now;
    Date.now = () => later; try { RI.setCollectorServers('edge-pl', '', [esrv(1), esrv(2)]); assert.match((await row(id)).convertBlock, /엣지 요약이 오래됐/); } finally { Date.now = real; }
    RI.setCollectorServers('edge-pl', '', [esrv(1), esrv(2)]);
    const c = range({ ranges: ['10.94.10.128/25'] }); S.updateScanRangeEntries((e) => { Object.assign(e[c], { managedBy: 'corp', corpAgent: 'edge-pl', corpRangeId: U(3), agent: 'edge-pl', password: '' }); });
    await report('edge-pl', [item(U(1)), item(U(3), { ranges: ['10.94.10.128/25'] })]); assert.match((await row(id)).convertBlock, /이미 법인 관리인 대역과/);
  } finally { V.removeEdgeVcDefault('edge-x'); }
});

test('양쪽 0대 — 중앙이 지금의 주소로 0대를 확인했을 때만 전환한다(옛 주소의 0대는 아니다)', async () => {
  const id = range({ ranges: ['10.94.99.0/24'] }); const zero = () => S.recordScanRangeRun(id, { scanned: 254, found: 0, authFailed: 0, unreachable: 0, forUpdatedAt: S.getScanRangeRaw(id).updatedAt }); zero();
  S.saveScanRanges({ id, datacenterId: 'dc-pl', ranges: [NET], username: 'root', password: 'p2' }); RI.setCollectorServers('edge-pl', '', []); await report('edge-pl', [item(U(1), { last: ok({ found: 0 }) })]);
  assert.match((await row(id)).convertBlock, /양쪽 모두 서버가 0대.*한 번 스캔/); zero(); const r = await row(id); assert.equal(r.convertible, true, r.convertBlock);
});

test('이력 — 전력은 서비스 태그로 옛 열쇠의 전환 전 값을 잇고, 같은 버킷은 지금 값이 이긴다 · 전환 뒤 옛 id 의 값은 붙이지 않는다', async () => {
  const h = 3_600_000; const at = Math.floor(Date.now() / h) * h - 2 * h; const old = 'old-id'; const live = 'rmt:10.94.10.1';
  P.insertMany([{ serverId: old, watts: 100, ts: at - 3 * h }, { serverId: old, watts: 200, ts: at - h }, { serverId: old, watts: 900, ts: at + h }, { serverId: live, watts: 210, ts: at - h }, { serverId: live, watts: 300, ts: at + h }]);
  const get = () => P.bucketRange(live, at - 10 * h, at + 2 * h, h, 0);
  assert.equal(get().length, 2, '연결이 없으면 그대로');
  assert.equal(H.saveHistoryLinks([{ tag: 'TAG1', id: old }, { tag: 'To Be Filled By O.E.M.', id: 'z' }], { agent: 'edge-pl', now: at }), null);
  H.noteLiveKey(live, 'tag1'); const rows = get(); assert.deepEqual(rows.map((r) => r.ts), [at - 3 * h, at - h, at + h]);
  assert.match(JSON.stringify(rows[1]), /210/); assert.doesNotMatch(JSON.stringify(rows), /900/);
  assert.deepEqual(H.linkedOldIds(), [old]); assert.equal(P.history(live, at - 10 * h, 100)[0].watts, 100);
  const st = P.statsSince(at - 10 * h).get(live); assert.deepEqual([st.peak, st.min, st.count], [300, 100, 4], '옛 열쇠의 전환 뒤 값(900)은 통계에도 섞지 않는다'); assert.equal(P.statsSince(at + 1).get(live).peak, 300);
  assert.deepEqual((await P.statsSinceAsync(at - 10 * h)).get(live), st);
  assert.equal(st.last, at + h, 'last 는 시각이다');
  H.noteLiveKey(live, 'OTHER'); assert.equal(get().length, 2, '그 주소에 다른 서버가 오면 잇지 않는다');
});

test('이력 — 온도 · CPU 는 등록 id 가 달라졌을 때만 옛 id 를 전환 전까지 이어 읽는다', () => {
  assert.equal(H.saveHistoryLinks([{ tag: 'TAG7', id: '10.94.10.7' }], { now: 1000 }), null);
  assert.equal(H.olderIdOf({ id: '10.94.10.7', remote: true, serviceTag: 'TAG7' }), null); assert.equal(H.olderIdOf({ id: 'new', serviceTag: 'TAG7' }), null, '중앙이 직접 등록한 서버에는 잇지 않는다');
  assert.equal(H.olderIdOf({ id: 'new', remote: true, inv: { system: { serviceTag: 'tag7' } } }).id, '10.94.10.7');
  assert.deepEqual(H.fillOlder([{ ts: 5, v: 1 }], [{ ts: 1, v: 2 }, { ts: 5, v: 3 }, { ts: 7, v: 4 }], 6), [{ ts: 1, v: 2 }, { ts: 5, v: 1 }]);
});

test('절차 가와 함께 고르면 — 직접 대역은 바로, 엣지가 스캔하던 대역은 넘겨주기로 시작한다', async () => {
  const id = await ready(); const del = S.saveScanRanges({ datacenterId: 'dc-us', service: 'U', ranges: ['10.95.1.0/24'], username: 'root', password: 'us-pw', agent: 'edge-us' }).id; await report('edge-us', []);
  const seen = { [id]: X.convertAny([id], { dryRun: true }).plan[0].counts.seen };
  const r = X.convertAny([id, del], { seen }); assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.started.map((x) => [x.id === id, x.kind || 'handover']), [[true, 'direct'], [false, 'handover']]);
  assert.deepEqual([S.getScanRangeRaw(del).password, !!S.getScanRangeRaw(del).handover], ['us-pw', true]);
});

// ── 옛 엣지별 IP 배정(I7) ──
const ASG = { agent: 'edge-pl', ips: '10.96.1.0/24\n10.96.2.1-10.96.2.9', username: 'root', password: 'asg-pw', enabled: true };
const fold = (o, u) => admin('/assignments/fold', 'POST', o, u);

test('옛 배정 — 새 배정 · 수정 · 가져오기는 410 이고 남은 배정은 옮길 때까지 엣지가 받아 간다', async () => {
  A.addAssignment(ASG);
  for (const [p, m, b] of [['/assignments', 'POST', { ...ASG, agent: 'edge-us' }], ['/assignments/edge-pl', 'PUT', { ips: '10.0.0.1' }], ['/assignments/import', 'POST', { csv: 'agent,ips,username,password\nedge-us,10.0.0.1,root,x', mode: 'replace' }]]) {
    const r = await admin(p, m, b); assert.deepEqual([r.status, r.body.code], [410, 'assign-closed'], p);
  }
  assert.deepEqual(A.listAssignments().map((a) => [a.agent, a.ips]), [['edge-pl', ASG.ips]]);
  const pull = () => req('/api/central/assignment?agent=edge-pl', 'GET', null, { 'X-Central-Token': T['edge-pl'] });
  assert.equal((await pull()).body.password, 'asg-pw');
  assert.equal((await fold({ dryRun: true }, 'demo')).status, 403); assert.equal((await fold({ dryRun: true }, 'scoped')).status, 403); assert.equal((await fold({})).status, 400);
  const r = await fold({ agents: ['EDGE-PL'] }); assert.equal(r.body.moved.length, 1, JSON.stringify(r.body));
  assert.deepEqual((await fold({ agents: ['Edge-PL'] })).body.skipped, [{ agent: 'Edge-PL', reason: '이미 없는 배정입니다.' }]);
  assert.deepEqual((await pull()).body, { ok: true, assigned: false }); assert.equal(A.listAssignments().length, 0); assert.doesNotMatch(fs.readFileSync(file('agent-assignments.json'), 'utf8'), /asg-pw/);
  const e = S.listScanRanges(); assert.equal(e.length, 1); const raw = S.getScanRangeRaw(e[0].id);
  assert.deepEqual([raw.agent, raw.datacenterId, raw.dispatch, raw.mode, raw.enabled, raw.username, raw.password, raw.ranges], ['edge-pl', 'dc-pl', 'poll', 'merge', true, 'root', 'asg-pw', ['10.96.1.0/24', '10.96.2.1-10.96.2.9']]);
  assert.match(audit(), /옛 엣지별 IP 배정을 iDRAC 스캔 대역으로 옮김/); assert.doesNotMatch(audit(), /asg-pw/);
});

test('옛 배정 — 법인을 모르면 고르게 하고, 정해 둔 법인과 다르게는 옮기지 않는다 · 빈 대역은 막는다', async () => {
  A.addAssignment({ ...ASG, agent: 'edge-x', enabled: false }); A.addAssignment(ASG); A.addAssignment({ ...ASG, agent: 'edge-us', ips: '# 메모만' });
  const plan = (await fold({ dryRun: true, corps: { 'edge-pl': 'dc-us' } })).body; const by = Object.fromEntries(plan.rows.map((r) => [r.agent, r]));
  assert.match(by['edge-x'].block, /법인을 정하세요/); assert.match(by['edge-pl'].block, /다릅니다/); assert.match(by['edge-us'].block, /주소가 없/); assert.doesNotMatch(JSON.stringify(plan), /asg-pw/);
  const r = await fold({ agents: ['edge-x', 'edge-us'], corps: { 'edge-x': 'dc-us' } }); assert.deepEqual([r.body.moved.map((m) => m.agent), r.body.skipped.map((m) => m.agent)], [['edge-x'], ['edge-us']]);
  assert.deepEqual(A.listAssignments().map((a) => a.agent).sort(), ['edge-pl', 'edge-us']); assert.deepEqual([S.listScanRanges()[0].datacenterId, S.listScanRanges()[0].enabled], ['dc-us', false]);
  assert.match((await fold({ dryRun: true, corps: { 'edge-x': 'nope' } })).body.rows.map((x) => x.block).join(), /다릅니다|없/);
});

test('옛 배정 — 같은 엣지에 같은 대역이 있으면 배정만 지운다(계정이 없을 때만 채운다) · 다른 엣지의 대역에는 계정을 넣지 않는다', async () => {
  const mk = (agent, pw) => S.saveScanRanges({ datacenterId: 'dc-pl', service: 'R', ranges: ['10.96.2.1-10.96.2.9', '10.96.1.0/24'], username: pw ? 'own' : '', password: pw, agent }).id;
  const id = mk('edge-pl', ''); A.addAssignment(ASG); assert.equal((await fold({ agents: ['edge-pl'] })).body.moved[0].fill, true);
  assert.deepEqual([S.listScanRanges().length, S.getScanRangeRaw(id).password], [1, 'asg-pw']);
  S.updateScanRangeEntries((e) => { e[id].password = 'own-pw'; }); A.addAssignment(ASG); assert.equal((await fold({ agents: ['edge-pl'] })).body.moved[0].fill, false); assert.equal(S.getScanRangeRaw(id).password, 'own-pw');
  // 켜짐이 다르면 — 스캔이 말없이 멈추거나(켜진 배정 · 꺼진 대역) 시작되지(중지된 배정 · 계정 없는 켜진 대역) 않는다
  S.updateScanRangeEntries((e) => { e[id].enabled = false; }); A.addAssignment(ASG); assert.match((await fold({ agents: ['edge-pl'] })).body.skipped[0].reason, /꺼진 채로/); A.removeAssignment('edge-pl');
  S.updateScanRangeEntries((e) => { e[id].enabled = true; e[id].password = ''; }); A.addAssignment({ ...ASG, enabled: false }); assert.equal((await fold({ agents: ['edge-pl'] })).body.moved[0].fill, false); assert.equal(S.getScanRangeRaw(id).password, '');
  S.updateScanRangeEntries((e) => { e[id].agent = 'edge-us'; e[id].password = ''; }); A.addAssignment(ASG); await fold({ agents: ['edge-pl'] });
  assert.deepEqual([S.listScanRanges().length, S.getScanRangeRaw(id).password], [2, '']);
});

test('옛 배정 — 파일을 못 읽으면 503 이고 빈 목록으로 말하지 않는다', async () => {
  fs.writeFileSync(file('agent-assignments.json'), '{"assignments":[{'); const r = await fold({ dryRun: true }); assert.deepEqual([r.status, r.body.code], [503, 'registry-unreadable']);
  const { confirmSettingsDefault } = await import('../src/util/settingsLoadError.js'); assert.equal(confirmSettingsDefault('agent-assignments.json').ok, true); assert.equal((await fold({ dryRun: true })).status, 200);
});

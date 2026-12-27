// 키볼트 단계 2 — 관리 보드(iDRAC · iLO · OME) 바탕(keyvault/adapters/idrac.js): 대상 줄 · 법인 순서 · 엣지가 등록한 서버 · 대역 계정의 사본 판정 · 저장 전 로그인 한 번 · 못 읽음 · 비밀이 밖으로 안 나감.
//   실제 등록부 · 스캔 대역 · 폴러 + 이 시험이 띄운 가짜 Redfish(127.0.0.0/8 — 주소마다 다른 장비). 실제 장비에는 붙지 않는다. 설계 docs/design/key-vault/README.md §11.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvidrac-'));
process.env.CONFIG_DIR = DIR; process.env.DATA_SOURCE = 'live'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; process.env.TLS_PEER_POLICY = 'observe'; delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const X = await import('../src/keyvault/adapters/idrac.js'); const REG = await import('../src/idrac/registry.js'); const SR = await import('../src/idrac/scanRanges.js'); const POLL = await import('../src/idrac/poller.js');
const DC = await import('../src/datacenter/store.js'); const COL = await import('../src/collector/registry.js'); const REM = await import('../src/collector/remoteInventory.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const { store } = await import('../src/store.js'); const { _setJsonFileLoadClockForTest: setClock } = await import('../src/util/jsonFileRead.js');
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'vCenter A' }, { id: 'vcB', name: 'vCenter B' }] };
for (const [id, name] of [['dca', '한국'], ['dcb', '폴란드']]) assert.equal(DC.addDatacenter({ id, name }).ok, true); for (const [v, d] of [['vcA', 'dca'], ['vcB', 'dcb']]) assert.equal(DC.setVcenterDatacenter(v, d).ok, true);
let pokes = 0; const realPoke = X._setPokeForTest(() => { pokes += 1; });

/** 가짜 Redfish — 접속 시험 한 번을 ‘주소 계정/비밀번호’ 한 줄로 센다(들인 것은 전력 조회마다 — 접속 시험 한 번에 ONE 번 · 거부는 거부한 요청마다). ok 가 거짓이면 401, power 가 거짓이면 전력 값이 없는 장비, onChassis 는 로그인이 도는 사이에 할 일. */
const H = { seen: [], ok: () => true, power: () => true, onChassis: null }; const ALLOW = {}; const basic = (h) => (/^Basic /.test(h || '') ? Buffer.from(h.slice(6), 'base64').toString('utf8').replace(':', '/') : '');
const srv = http.createServer((q, r) => {
  const at = String(q.socket.localAddress || '').replace('::ffff:', ''); const cred = basic(q.headers.authorization); const send = (s, b) => { r.writeHead(s, { 'content-type': 'application/json', ...(s === 401 ? { 'www-authenticate': 'Basic realm="RedfishService"' } : {}) }); r.end(JSON.stringify(b)); };
  const good = !!cred && (ALLOW[at] ? ALLOW[at].includes(cred) : H.ok(at, cred)); if (cred && (!good || /\/Power$/.test(q.url))) H.seen.push(`${at} ${cred}`);
  if (!good) return send(401, { error: { message: 'Unauthorized' } });
  if (q.url === '/redfish/v1/Chassis') { H.onChassis?.(at); return send(200, { Members: [{ '@odata.id': '/redfish/v1/Chassis/1' }] }); }
  if (q.url === '/redfish/v1/Chassis/1/Power' && H.power(at) === 403) return send(403, { error: { message: 'Forbidden' } });
  if (q.url === '/redfish/v1/Chassis/1/Power' && H.power(at)) return send(200, { PowerControl: [{ PowerConsumedWatts: 210 }] });
  return send(404, { error: { message: 'Not Found' } });
});
await new Promise((r) => srv.listen(0, '0.0.0.0', r)); const PORT = srv.address().port; test.after(() => { srv.closeAllConnections?.(); srv.close(); });
const host = (n) => `http://127.0.3.${n}:${PORT}`;
assert.equal((await REG.testServer({ host: host(250), username: 'root', password: 'x' })).ok, true); const ONE = H.seen.length; assert.ok(ONE > 0); H.seen.length = 0;   // 접속 시험 한 번이 남기는 줄 수(전력 · 인벤토리)

const SEC = ['Range#1', 'Range#2', 'Range#3', 'Own#1', 'Own#2', 'Ilo#1', 'Ilo#2', 'Ome#1', 'Common#1', 'Edge#Tok', 'kv1$', 'enc$'];
const noSecret = (x, what = '') => { const s = typeof x === 'string' ? x : JSON.stringify(x); for (const v of SEC) assert.ok(!s.includes(v), `비밀이 실렸다(${what}): ${v}`); return x; };
const logs = []; for (const k of ['log', 'warn', 'error']) { const was = console[k]; console[k] = (...a) => { logs.push(a.map(String).join(' ')); if (process.env.KV_TEST_LOG) was(...a); }; }
const reg = (id) => REG.loadRegistryShared().find((s) => s.id === id); const credAt = (id) => { const s = reg(id); return `${s.username}/${s.password}`; };
const add = (o) => { const r = REG.addServer({ name: o.id, username: 'root', password: 'Range#1', ...o }); assert.equal(r.ok, true, r.reason); return o.id; };
const range = (o) => { const r = SR.saveScanRanges({ datacenterId: 'dca', ...o }); assert.equal(r.ok, true, r.reason); assert.ok(r.id); return r.id; };
const rowsBy = async () => new Map(noSecret(await X.rows({ now: Date.now() }), 'rows').map((r) => [r.ref, r])); const row = async (ref) => (await rowsBy()).get(ref); const expectOf = async (ref) => (await row(ref)).expectAddr;
/** 파일 하나를 읽을 수 없게 했다가 되돌린다 — 파일 자리에 폴더를 둔다(root 로 돌아도 읽기 오류가 난다). 되돌린 뒤에는 재읽기 간격(30초)을 시험 시계로 넘긴다. */
const unreadable = async (name, fn) => { const f = path.join(DIR, name); const keep = `${f}.keep`; fs.renameSync(f, keep); fs.mkdirSync(f); try { return await fn(); } finally { fs.rmdirSync(f); fs.renameSync(keep, f); setClock(() => Date.now() + 60_000); REG.loadRegistryShared(); SR.listScanRanges(); setClock(); } };
const fileOf = (name) => fs.readFileSync(path.join(DIR, name), 'utf8');

// 재료 — 대역 넷(이름 있는 두 벌 · 엣지에 맡긴 것 · 다른 법인의 꺼진 것) · 장비 여럿 · 엣지 하나
const R1 = range({ service: 'A동 1열', ranges: ['127.0.3.1-127.0.3.60'], username: 'root', password: 'Range#1', iloUsername: 'Administrator', iloPassword: 'Ilo#1' });
const R2 = range({ ranges: ['10.20.0.0/24', '10.21.0.0/24'], username: 'root', password: 'Range#2', agent: 'kr-edge-1', dispatch: 'push' });
const R3 = range({ datacenterId: 'dcb', service: '바르샤바', ranges: ['10.40.0.0/24'], enabled: false });
const C1 = COL.addCollector({ id: 'kr-edge-1', name: 'kr-edge-1', url: 'https://edge1.example:4000', token: 'Edge#Tok-0123456789abcdef', enabled: true }, { managed: true }); assert.equal(C1.ok, true, C1.reason);
add({ id: 'g1', host: host(1), scanRangeId: R1 }); add({ id: 'g2', host: host(2), scanRangeId: R1 }); add({ id: 'own1', name: 'kr-db-01', host: host(3), scanRangeId: R1, username: 'svc', password: 'Own#1' });
add({ id: 'ilo1', host: host(4), vendor: 'hpe', scanRangeId: R1, username: 'Administrator', password: 'Ilo#1' }); add({ id: 'ome1', type: 'ome', host: host(5), scanRangeId: R1, username: 'admin', password: 'Ome#1' });
add({ id: 'c-dc', host: '10.9.0.1', datacenterId: 'dcb', vcenterId: 'vcA' }); add({ id: 'c-vc', host: '10.40.0.7', vcenterId: 'vcA' }); add({ id: 'c-scan', host: '10.40.0.8' }); add({ id: 'c-none', host: '10.9.0.2' }); add({ id: 'c-gone', host: '10.9.0.3', datacenterId: 'dc-지운법인' });
add({ id: '한글 이름/1', name: '이상한 id', host: '10.9.0.4', datacenterId: 'dca' }); add({ id: 'edge:kr-edge-1:e1', host: '10.9.0.5', datacenterId: 'dca' }); add({ id: 'tagged', host: '10.9.0.6', datacenterId: 'dca', serviceTag: 'ABC1234' }); add({ id: 'ph', host: '10.9.0.7', datacenterId: 'dca', serviceTag: 'None' });

test('① 대상 줄 — 이름 · 제조사 · 주소 · 대역 계정의 사본인가 · 법인 순서(항목 → vCenter 의 할당 → 스캔 대역)', async () => {
  const m = await rowsBy(); const g1 = m.get('idrac:g1'); assert.deepEqual([g1.name, g1.vendor, g1.sub, g1.addr, g1.kind, g1.base, g1.os, g1.corp], ['g1', 'dell', 'Dell iDRAC', host(1), 'idrac', 'idrac', '', 'dca']);
  assert.deepEqual([g1.level, g1.who, g1.acct, g1.groupId, g1.group, g1.state, g1.setAt, g1.auth, g1.canTest], ['group', 'root', `idrac-range:${R1}|dell`, `${R1}|dell`, 'A동 1열', 'unverified', null, 'password', true]);
  const o = m.get('idrac:own1'); assert.deepEqual([o.name, o.level, o.who, o.acct, o.groupId, o.why], ['kr-db-01', 'target', 'svc', 'idrac-own:own1', `${R1}|dell`, '대역 계정과 다름']); assert.ok(!o.acct.startsWith('own:'), '베어메탈 전용 계정으로 세면 안 된다');
  const i = m.get('idrac:ilo1'); assert.deepEqual([i.vendor, i.sub, i.level, i.groupId, i.group], ['hpe', 'HPE iLO', 'group', `${R1}|ilo`, 'A동 1열 (iLO)']); const e = m.get('idrac:ome1'); assert.deepEqual([e.vendor, e.sub, e.level, e.groupId, e.group, e.why], ['ome', 'OME', 'target', '', '', '']);
  assert.deepEqual(['c-dc', 'c-vc', 'c-scan', 'c-none', 'c-gone'].map((x) => m.get(`idrac:${x}`).corp), ['dcb', 'dca', 'dcb', '', ''], '항목의 법인이 먼저 · 스캔 대역은 마지막 · 지운 법인은 ‘법인 없음’'); assert.equal(m.get('idrac:c-gone').corpMissing, 'dc-지운법인');
  for (const r of m.keys()) assert.match(r, /^idrac:[A-Za-z0-9_.:-]{1,200}$/, '주소에 실을 수 있는 ref'); assert.equal(m.size, REG.loadRegistryShared().length, 'ref 가 겹치지 않는다');
});

test('② 엣지가 등록한 서버 — 중앙에 계정이 없다(‘계정 없음’ 이 아니다) · 겹치는 것은 한 번 · 옛 엣지는 제조사를 단정하지 않는다', async () => {
  const list = [{ id: 'e1', name: 'edge-1', host: 'https://10.20.0.5', vendor: 'dell', scanRangeId: R2, datacenterId: 'dca' }, { id: 'e2', name: 'edge-2', host: 'https://10.20.0.6', vendor: 'hpe', scanRangeId: '', datacenterId: 'dca' }, { id: 'g1', name: '같은 id', host: 'https://10.20.0.7', vendor: 'dell', scanRangeId: '' }, { id: 'dup', name: '같은 태그', host: 'https://10.20.0.8', serviceTag: 'abc1234', vendor: 'dell', scanRangeId: '' }, { id: 'e-ph', name: '자리표시 태그', host: 'https://10.20.0.9', serviceTag: 'None', scanRangeId: '', datacenterId: 'dca' }];
  assert.equal(X.groupChoices({ corp: 'dca' }).find((c) => c.groupId === `${R2}|dell`).targets, null, '엣지 목록을 아직 받지 못했으면 0 이 아니라 모름');
  assert.deepEqual(X.gaps(), [{ corp: 'dca', kinds: ['idrac'], why: '엣지 kr-edge-1 의 장비 목록을 아직 받지 못했습니다' }], '그 엣지의 장비를 ‘없음’ 으로 세지 않는다');
  REM.setCollectorServers('kr-edge-1', 'dca', list); assert.deepEqual(X.gaps(), []); const all = [...(await rowsBy()).values()].filter((r) => r.edge); assert.deepEqual(all.map((r) => r.name).sort(), ['edge-1', 'edge-2', '자리표시 태그'].sort());
  const e = all.find((r) => r.name === 'edge-1'); assert.deepEqual([e.state, e.why, e.level, e.acct, e.who, e.edge, e.canTest, e.groupId, e.corp, e.addr, e.setAt], ['edge', '그 엣지 포탈이 자기 계정으로 붙습니다', '', '', '', 'kr-edge-1', false, `${R2}|dell`, 'dca', '10.20.0.5', null]);
  const both = [...(await rowsBy()).values()]; const twin = both.find((r) => !r.edge && r.name === 'edge:kr-edge-1:e1'); assert.ok(twin); assert.notEqual(twin.ref, e.ref, '중앙 등록부의 같은 모양 id 와 겹치지 않는다'); assert.equal(both.length, REG.loadRegistryShared().length + 3); for (const r of both) assert.match(r.ref, /^idrac:[A-Za-z0-9_.:-]{1,200}$/);
  REM.setCollectorServers('other-edge', 'dca', [{ id: 'z1', name: 'z1', host: 'https://10.20.0.44', vendor: 'dell', scanRangeId: R2, datacenterId: 'dca' }]); const z = [...(await rowsBy()).values()].find((r) => r.name === 'z1'); assert.deepEqual([z.edge, z.groupId, z.group], ['other-edge', '', ''], '그 대역을 맡은 엣지가 보낸 것이 아니면 묶음을 말하지 않는다'); REM.clearCollectorServers('other-edge');
  assert.equal(all.find((r) => r.name === '자리표시 태그').vendor, '', '제조사를 보내지 않는 옛 엣지'); const c = X.groupChoices({ corp: 'dca' }); assert.deepEqual(c.filter((x) => x.groupId.startsWith(R2)).map((x) => [x.group, x.targets, x.has, x.who, x.note]), [['10.20.0.0/24 외 1', 1, true, 'root', '엣지 kr-edge-1 이 수집'], ['10.20.0.0/24 외 1 (iLO)', 0, false, '', '엣지 kr-edge-1 이 수집']]);
  REM.setCollectorServers('kr-edge-1', 'dca', list.map(({ scanRangeId, ...s }) => s)); assert.equal(X.groupChoices({ corp: 'dca' }).find((x) => x.groupId === `${R2}|dell`).targets, null, '대역 표시가 없는 옛 엣지면 수를 모른다'); REM.setCollectorServers('kr-edge-1', 'dca', list);
  const n = H.seen.length; for (const r of [await X.saveOwn({ id: e.ref, expectAddr: e.expectAddr, input: { username: 'a', password: 'Own#2x' }, verify: false }), await X.removeOwn({ id: e.ref, expectAddr: e.expectAddr })]) assert.deepEqual([r.ok, r.code, r.status], [false, 'edge-delegated', 409]); const t = await X.test(e.ref); assert.deepEqual([t.ok, t.code, t.status, H.seen.length], [false, 'cannot-verify', 409, n]);
  const g = noSecret(await X.target(e.ref)); assert.deepEqual([g.steps[0].state, g.steps[1].use, g.steps[1].who, g.lines[0].state], ['edge', 'issue', 'root', 'edge']); assert.match(g.note, /kr-edge-1/);
});

test('③ 묶음 — 대역마다 두 벌 · 계정이 걸린 것만 groups 로 · 법인별 · 못 읽음은 null', async () => {
  const gs = noSecret(X.groups({ corp: 'dca', base: 'idrac' }), 'groups'); assert.deepEqual(gs.map((g) => [g.groupId, g.group, g.acct, g.who, g.auth, g.os, g.state, g.setAt]), [[`${R2}|dell`, '10.20.0.0/24 외 1', `idrac-range:${R2}|dell`, 'root', 'password', '', 'unverified', null], [`${R1}|dell`, 'A동 1열', `idrac-range:${R1}|dell`, 'root', 'password', '', 'unverified', null], [`${R1}|ilo`, 'A동 1열 (iLO)', `idrac-range:${R1}|ilo`, 'Administrator', 'password', '', 'unverified', null]]);
  assert.deepEqual(X.groups({ corp: 'dcb' }), []); const c = noSecret(X.groupChoices({ corp: 'dcb' })); assert.deepEqual(c.map((x) => [x.groupId, x.has, x.targets, x.note]), [[`${R3}|dell`, false, 0, '10.40.0.0/24 · 스캔 꺼짐'], [`${R3}|ilo`, false, 0, '10.40.0.0/24 · 스캔 꺼짐']]); assert.equal(X.groupChoices({ corp: 'dca' }).find((x) => x.groupId === `${R1}|dell`).targets, 3, '자기 계정을 쓰는 장비도 그 대역의 대상이다'); assert.deepEqual([X.groups({ base: 'bm-linux' }), X.groupChoices({ base: 'bm-linux' })], [[], []]);
  await unreadable('idrac-scan-ranges.json', async () => {
    assert.deepEqual([X.groups({ corp: 'dca' }), X.groupChoices({ corp: 'dca' }), X.loadError()], [null, null, null]); const m = await rowsBy(); assert.deepEqual([m.get('idrac:g1').state, m.get('idrac:g1').level, m.get('idrac:g1').who, m.get('idrac:c-dc').state], ['unknown', '', 'root', 'unverified'], '대역을 거친 줄만 모른다'); assert.match(m.get('idrac:g1').why, /읽지 못해/);
    const t = await X.target('g1'); assert.deepEqual([t.steps[0].use, t.steps[1].use], ['issue', 'issue']); const r = await X.saveGroup({ groupId: `${R1}|dell`, input: { username: 'root', password: 'Range#3' } }); assert.deepEqual([r.code, r.status], ['scan-ranges-unreadable', 503]); assert.deepEqual([(await X.removeOwn({ id: 'own1', expectAddr: `${host(3)}|svc` })).code, credAt('own1')], ['scan-ranges-unreadable', 'svc/Own#1']);
  });
  await unreadable('idrac.json', async () => { assert.equal(X.loadError().code, 'registry-unreadable'); assert.deepEqual([(await X.rows({})).length, X.groups({ corp: 'dca' }), X.groupChoices({ corp: 'dca' })], [0, null, null]); for (const r of [await X.saveOwn({ id: 'g1', expectAddr: 'x', input: {} }), await X.removeOwn({ id: 'g1' }), await X.saveGroup({ groupId: `${R1}|dell` }), await X.removeGroup({ groupId: `${R1}|dell` }), await X.test('g1')]) assert.deepEqual([r.ok, r.code, r.status], [false, 'registry-unreadable', 503]); });
  assert.deepEqual([X.loadError(), (await row('idrac:g1')).level], [null, 'group']);
});

test('④ 대상 하나 — 단계 둘 · 자기 계정이 이기면 대역은 가려진다 · 없는 것은 null', async () => {
  const g = noSecret(await X.target('idrac:g1')); assert.deepEqual([g.approved, g.split, g.auths, g.lines.length, g.steps.map((s) => [s.n, s.level, s.use, s.who])], [true, false, ['password'], 1, [[1, 'target', 'none', ''], [3, 'group', 'used', 'root']]]);
  const o = noSecret(await X.target('own1')); assert.deepEqual(o.steps.map((s) => [s.use, s.who]), [['used', 'svc'], ['hidden', 'root']]); const e = await X.target('ome1'); assert.deepEqual(e.steps.map((s) => s.use), ['used', 'none']); assert.deepEqual([await X.target('nope'), await X.target(''), await X.target('constructor')], [null, null, null]);
  const odd = [...(await rowsBy()).values()].find((r) => r.name === '이상한 id'); assert.equal((await X.target(odd.ref)).name, '이상한 id', '주소에 못 싣는 id 도 찾는다');
});

test('⑤ 대상 전용 저장 — 화면과 다르면 거절 · 저장 전에 한 번 로그인 · 거부되면 아무것도 바뀌지 않는다 · 계정 밖 칸은 그대로', async () => {
  const before = reg('own1'); const ex = await expectOf('idrac:own1'); const go = (o = {}) => X.saveOwn({ id: 'own1', expectAddr: ex, input: { auth: 'password', username: 'svc2', password: 'Own#2' }, by: 't', ...o });
  for (const [o, code, status] of [[{ expectAddr: 'x' }, 'moved', 409], [{ expectAddr: null }, 'moved', 409], [{ expectAddr: undefined }, 'moved', 409], [{ id: 'nope' }, 'not-found', 404], [{ input: { auth: 'ssh-key', username: 'a' } }, 'bad-auth', 400], [{ input: { auth: 'token', token: 'x' } }, 'bad-auth', 400], [{ input: { username: 'svc2' } }, 'need-secret', 400], [{ input: { username: 'svc2', password: '********' } }, 'need-secret', 400], [{ input: { username: '', password: 'Own#2' } }, 'bad-username', 400], [{ input: { username: 'CORP\\a', password: 'Own#2' } }, 'bad-username', 400]]) { const r = await go(o); assert.deepEqual([r.ok, r.code, r.status], [false, code, status], JSON.stringify([code, r.reason])); noSecret(r); }
  assert.deepEqual([H.seen.length, pokes, credAt('own1')], [0, 0, 'svc/Own#1'], '거절은 로그인도 저장도 하지 않는다');
  let r = await go({ dryRun: true }); assert.deepEqual([r.ok, r.dry, r.effect.uses, H.seen.length, credAt('own1')], [true, true, 1, 0, 'svc/Own#1']); H.ok = () => false; r = noSecret(await go()); assert.deepEqual([r.ok, r.code, r.status, r.verified, credAt('own1'), pokes], [false, 'verify-failed', 409, { server: 'kr-db-01', ok: false, kind: 'auth-rejected' }, 'svc/Own#1', 0]); assert.match(r.reason, /계정 잠금 방지/);
  const n = H.seen.length; assert.deepEqual([...new Set(H.seen)], ['127.0.3.3 svc2/Own#2'], '저장된 주소로만 · 새 계정으로만'); H.ok = () => true; r = noSecret(await go()); assert.deepEqual([r.ok, r.verified, H.seen.length - n, credAt('own1'), pokes], [true, { server: 'kr-db-01', ok: true }, ONE, 'svc2/Own#2', 1]);
  const after = reg('own1'); for (const k of Object.keys(before)) if (!['username', 'password', 'updatedAt'].includes(k)) assert.deepEqual(after[k], before[k], k); assert.equal((await row('idrac:own1')).state, 'ok', '방금 확인한 값'); assert.ok(!fileOf('idrac.json').includes('Own#2'), '파일에는 봉인된 값');
  r = await go({ expectAddr: await expectOf('idrac:own1'), input: { username: 'svc2' } }); assert.deepEqual([r.ok, r.unchanged, pokes], [true, true, 1], '바뀐 것이 없으면 쓰지도 읽지도 않는다'); r = await go({ expectAddr: await expectOf('idrac:own1'), input: { username: 'svc', password: 'Own#1' }, verify: false }); assert.deepEqual([r.ok, r.unverified, r.verified, H.seen.length - n, credAt('own1'), (await row('idrac:own1')).state], [true, true, undefined, ONE, 'svc/Own#1', 'unverified'], '확인을 끄면 로그인하지 않고 ‘미확인’ 이다');
});

test('⑥ 전력 값이 없는 장비도 로그인이 되면 성공 · 확인하는 사이 바뀐 장비는 덮지 않는다', async () => {
  H.power = () => false; let r = await X.test('own1'); assert.deepEqual([r.ok, r.kind], [true, 'ok']); assert.match(r.reason, /전력 값을 주지 않습니다/);
  H.power = () => 403; r = noSecret(await X.test('own1')); assert.deepEqual([r.ok, r.kind], [false, 'read-failed'], '로그인은 됐지만 읽을 권한이 없는 계정은 ‘로그인 거부’ 도 ‘확인됨’ 도 아니다'); assert.match(r.reason, /권한/); H.power = () => true;
  H.onChassis = () => { H.onChassis = null; assert.equal(REG.updateServer('own1', { username: 'other', password: 'Own#2' }).ok, true); }; r = await X.saveOwn({ id: 'own1', expectAddr: await expectOf('idrac:own1'), input: { username: 'svc9', password: 'Own#1' } }); assert.deepEqual([r.ok, r.code, credAt('own1')], [false, 'moved', 'other/Own#2']); assert.equal((await row('idrac:own1')).state, 'unverified', '앞서 확인한 것은 다른 값이다');
  // 저장 직전에 화면이 본 회차를 다시 묻는다(targets.js 의 still) — 통한 로그인은 말하고 저장하지 않는다
  const still = () => ({ ok: false, code: 'moved', status: 409, reason: 'x' }); r = await X.saveOwn({ id: 'own1', expectAddr: await expectOf('idrac:own1'), input: { username: 'svc9', password: 'Own#1' }, still }); assert.deepEqual([r.code, r.verified?.ok, credAt('own1')], ['moved', true, 'other/Own#2']);
  assert.equal(REG.updateServer('own1', { username: 'svc', password: 'Own#1' }).ok, true); assert.equal((await row('idrac:own1')).state, 'ok', '위에서 붙어 본 바로 그 값으로 돌아왔다'); X._resetForTest(); assert.equal((await row('idrac:own1')).state, 'unverified');
});

test('⑦ 상태 — 주기 수집의 성공은 등록부가 그 뒤 안 바뀌었을 때만 · 거부로 멈춘 장비 · 접속 시험이 정지를 푼다', async () => {
  const dellOf = () => X.groups({ corp: 'dca' }).find((g) => g.groupId === `${R1}|dell`);
  for (const id of ['c-dc', 'c-vc', 'c-scan', 'c-none', 'c-gone', '한글 이름/1', 'edge:kr-edge-1:e1', 'tagged', 'ph', 'ome1']) assert.equal(REG.updateServer(id, { enabled: false }).ok, true);   // 붙을 수 없는 주소는 수집하지 않는다
  const f = path.join(DIR, 'idrac.json'); const old = new Date(Date.now() - 60_000); fs.utimesSync(f, old, old); ALLOW['127.0.3.2'] = ['nobody/x']; const run = await POLL.pollNow(); assert.ok(run?.results?.length >= 4, JSON.stringify(run).slice(0, 200));
  let m = await rowsBy(); assert.deepEqual(['g1', 'g2', 'own1', 'ilo1'].map((x) => m.get(`idrac:${x}`).state), ['ok', 'rejected', 'ok', 'ok']); assert.ok(m.get('idrac:g1').lastOkAt > 0); assert.ok(m.get('idrac:g2').stoppedAt > 0); assert.match(m.get('idrac:g2').why, /거부/); assert.equal(dellOf().state, 'ok', '한 대라도 붙었으면 확인됨');
  const now = new Date(Date.now() + 5_000); fs.utimesSync(f, now, now); m = await rowsBy(); assert.deepEqual([m.get('idrac:g1').state, m.get('idrac:g1').lastOkAt, m.get('idrac:g2').state], ['unverified', 0, 'rejected'], '수집 뒤에 등록부가 바뀌었으면 지금 값의 성공인지 모른다');
  const n = H.seen.length; let r = noSecret(await X.test('g2')); assert.deepEqual([r.ok, r.kind, r.code, r.who], [false, 'auth-rejected', undefined, r.account]); assert.ok(r.who); assert.equal((await row('idrac:g2')).state, 'rejected'); assert.ok(H.seen.length > n); delete ALLOW['127.0.3.2']; r = noSecret(await X.test('idrac:g2')); assert.deepEqual([r.ok, r.kind, r.account], [true, 'ok', 'root']); assert.deepEqual([(await row('idrac:g2')).state, POLL.getPollerStatus().authStops.length], ['ok', 0], '성공한 시험이 정지를 푼다');
  ALLOW['127.0.3.1'] = ALLOW['127.0.3.2'] = ['nobody/x']; X._resetForTest(); await POLL.pollNow(); assert.equal(dellOf().state, 'stopped', '쓰는 장비가 모두 거부했다'); delete ALLOW['127.0.3.1']; delete ALLOW['127.0.3.2']; for (const id of ['g1', 'g2']) assert.equal((await X.test(id)).ok, true);
});

test('⑧ 묶음 저장 — 확인할 장비를 고르게 한다 · 대역의 그 벌과 사본을 함께 · 자기 계정을 쓰는 장비 · 다른 벌 · 다른 칸은 그대로', async () => {
  const gid = `${R1}|dell`; const was = SR.getScanRangeRaw(R1); const go = (o = {}) => X.saveGroup({ groupId: gid, base: 'idrac', input: { auth: 'password', username: 'root', password: 'Range#3' }, by: 't', ...o }); pokes = 0; H.seen.length = 0;
  let r = noSecret(await go({ dryRun: true })); assert.deepEqual([r.ok, r.code, r.status, r.candidates.map((c) => c.id).sort(), r.effect.uses], [false, 'need-verify', 409, ['idrac:g1', 'idrac:g2'], 2]); r = await go({ verifyId: 'idrac:own1' }); assert.equal(r.code, 'need-verify', '자기 계정을 쓰는 장비로는 확인하지 못한다'); r = await go({ verifyId: 'idrac:g1', dryRun: true }); assert.deepEqual([r.ok, r.dry, r.effect.uses, H.seen.length], [true, true, 2, 0]);
  for (const [o, code, status] of [[{ groupId: 'nope|dell' }, 'not-found', 404], [{ groupId: `${R1}|x` }, 'not-found', 404], [{ groupId: 'constructor|dell' }, 'not-found', 404], [{ groupId: R1 }, 'not-found', 404], [{ base: 'bm-linux' }, 'bad-kind', 400], [{ input: { username: 'new' } }, 'need-secret', 400]]) { r = await go(o); assert.deepEqual([r.code, r.status], [code, status]); } assert.equal(SR.listScanRanges().length, 3, '모르는 id 로 새 대역이 생기지 않는다');
  H.ok = () => false; r = noSecret(await go({ verifyId: 'idrac:g1' })); assert.deepEqual([r.code, r.verified.kind, SR.getScanRangeRaw(R1).password, credAt('g1'), pokes], ['verify-failed', 'auth-rejected', 'Range#1', 'root/Range#1', 0]); H.ok = () => true; H.seen.length = 0; const mt = () => fs.statSync(path.join(DIR, 'idrac.json')).ino; const ino = mt();
  r = noSecret(await go({ verifyId: 'idrac:g1' })); assert.deepEqual([r.ok, r.verified, r.effect.uses, r.changed, H.seen, pokes], [true, { server: 'g1', ok: true }, 2, 2, Array(ONE).fill('127.0.3.1 root/Range#3'), 1]); assert.notEqual(mt(), ino); assert.deepEqual([credAt('g1'), credAt('g2'), credAt('own1'), credAt('ilo1')], ['root/Range#3', 'root/Range#3', 'svc/Own#1', 'Administrator/Ilo#1']);
  const now = SR.getScanRangeRaw(R1); assert.deepEqual({ ...now, password: 0, updatedAt: 0 }, { ...was, password: 0, updatedAt: 0 }, '비밀번호 밖은 그대로'); assert.equal(now.password, 'Range#3'); const m = await rowsBy(); assert.deepEqual([m.get('idrac:g1').level, m.get('idrac:g1').state, m.get('idrac:g2').level, m.get('idrac:g2').state], ['group', 'ok', 'group', 'unverified'], '확인한 장비만 확인됨'); assert.ok(!fileOf('idrac-scan-ranges.json').includes('Range#3'));
  r = noSecret(await X.saveGroup({ groupId: `${R1}|ilo`, input: { username: 'Administrator', password: 'Ilo#2' }, verifyId: 'idrac:ilo1' })); assert.deepEqual([r.ok, credAt('ilo1'), credAt('g1'), SR.getScanRangeRaw(R1).ilo.password, SR.getScanRangeRaw(R1).password], [true, 'Administrator/Ilo#2', 'root/Range#3', 'Ilo#2', 'Range#3'], 'iLO 벌만 바뀐다');
});

test('⑨ 묶음 저장 — 장비 항목을 못 쓰면 대역도 되돌린다 · 확인하는 사이 바뀐 대역은 덮지 않는다', async () => {
  const gid = `${R1}|dell`; const go = () => X.saveGroup({ groupId: gid, input: { username: 'root', password: 'Range#1' }, verifyId: 'idrac:g1' }); const f = path.join(DIR, 'idrac.json');
  H.onChassis = () => { H.onChassis = null; assert.equal(SR.saveScanRanges({ id: R1, datacenterId: 'dca', username: 'root', password: 'Range#2' }).ok, true); }; let r = await go(); assert.deepEqual([r.ok, r.code, SR.getScanRangeRaw(R1).password, credAt('g1')], [false, 'moved', 'Range#2', 'root/Range#3']); assert.equal(SR.saveScanRanges({ id: R1, datacenterId: 'dca', username: 'root', password: 'Range#3' }).ok, true);
  const still = () => ({ ok: false, code: 'moved', status: 409, reason: 'x' }); r = await X.saveGroup({ groupId: gid, input: { username: 'root', password: 'Range#1' }, verifyId: 'idrac:g1', still }); assert.deepEqual([r.code, r.verified?.ok, SR.getScanRangeRaw(R1).password], ['moved', true, 'Range#3'], '저장 직전에 화면이 본 회차를 다시 묻는다');
  // 한 파일의 쓰기만 막는다 — 원자적 쓰기의 마지막 rename 을 그 파일에만 실패시킨다
  const blocked = async (file, fn) => { const real = fs.renameSync; fs.renameSync = (a, b) => { if (String(b) === file) throw Object.assign(new Error(`EIO: i/o error, rename '${a}' -> '${b}'`), { code: 'EIO' }); return real(a, b); }; try { return await fn(); } finally { fs.renameSync = real; } };
  r = noSecret(await blocked(f, go)); assert.deepEqual([r.ok, SR.getScanRangeRaw(R1).password, credAt('g1')], [false, 'Range#3', 'root/Range#3'], JSON.stringify(r)); assert.match(r.reason, /되돌려/); assert.ok(!r.reason.includes(DIR), '서버 경로를 싣지 않는다'); assert.equal((await row('idrac:g1')).level, 'group');
  r = noSecret(await blocked(path.join(DIR, 'idrac-scan-ranges.json'), go)); assert.deepEqual([r.ok, r.status, SR.getScanRangeRaw(R1).password, credAt('g1'), credAt('g2')], [false, 409, 'Range#3', 'root/Range#3', 'root/Range#3'], '대역을 못 쓰면 장비도 그대로'); assert.match(r.reason, /저장하지 못했습니다/); assert.ok(!r.reason.includes(DIR) && !r.reason.includes('EIO'), r.reason);
  const ex = await expectOf('idrac:g1'); r = noSecret(await blocked(f, () => X.saveOwn({ id: 'g1', expectAddr: ex, input: { username: 'root', password: 'Own#2' }, verify: false }))); assert.deepEqual([r.ok, r.status, credAt('g1')], [false, 409, 'root/Range#3']); assert.ok(!r.reason.includes(DIR) && !r.reason.includes('EIO'), r.reason);
});

test('⑩ 붙을 장비가 없는 대역 · 엣지에 맡긴 대역 — 확인 없이 저장하고 그렇다고 말한다 · 대역 계정 지우기', async () => {
  let r = noSecret(await X.saveGroup({ groupId: `${R3}|ilo`, input: { username: 'Administrator', password: 'Ilo#1' } })); assert.deepEqual([r.ok, r.unverified, r.verified, r.effect.uses], [true, true, undefined, 0]); assert.match(r.note, /아직 없어/); assert.match(r.note, /꺼져/); const e3 = SR.getScanRangeRaw(R3); assert.deepEqual([e3.username, e3.password, e3.ilo.username, e3.enabled], ['', '', 'Administrator', false], '다른 벌 · 스캔 켜짐은 그대로');
  r = noSecret(await X.saveGroup({ groupId: `${R2}|dell`, input: { username: 'root', password: 'Range#1' } })); assert.deepEqual([r.ok, r.unverified, r.effect.uses, SR.getScanRangeRaw(R2).agent, SR.getScanRangeRaw(R2).dispatch], [true, true, 1, 'kr-edge-1', 'push']); assert.match(r.note, /다음 스캔 때 그 엣지로/);
  pokes = 0; r = await X.removeGroup({ groupId: `${R1}|dell`, dryRun: true }); assert.deepEqual([r.ok, r.dry, r.effect.uses, SR.getScanRangeRaw(R1).username], [true, true, 2, 'root']); r = noSecret(await X.removeGroup({ groupId: `${R1}|dell` })); const e1 = SR.getScanRangeRaw(R1); assert.deepEqual([r.ok, e1.username, e1.password, e1.ilo.username, e1.ilo.password, credAt('g1'), pokes], [true, '', '', 'Administrator', 'Ilo#2', 'root/Range#3', 0]); assert.match(r.effect.note, /이어집니다/);
  assert.deepEqual([(await row('idrac:g1')).level, (await row('idrac:g1')).why, X.groups({ corp: 'dca' }).some((g) => g.groupId === `${R1}|dell`)], ['target', '', false]); r = await X.removeGroup({ groupId: `${R1}|dell` }); assert.deepEqual([r.code, r.status], ['no-account', 404]);
});

test('⑪ 전용 계정 지우기 — 대역 계정이 있으면 그 값을 받고, 없으면 거절한다(등록부는 빈 계정을 받지 않는다)', async () => {
  const ex = await expectOf('idrac:own1'); let r = await X.removeOwn({ id: 'own1', expectAddr: ex }); assert.deepEqual([r.ok, r.code, r.status, credAt('own1')], [false, 'need-account', 409, 'svc/Own#1']); assert.equal((await X.removeOwn({ id: 'own1', expectAddr: 'x' })).code, 'moved');
  assert.equal((await X.saveGroup({ groupId: `${R1}|dell`, input: { username: 'root', password: 'Range#3' } })).ok, true); pokes = 0; H.seen.length = 0; r = await X.removeOwn({ id: 'own1', expectAddr: ex, dryRun: true }); assert.deepEqual([r.ok, r.dry, r.effect.after, credAt('own1')], [true, true, 'inherited', 'svc/Own#1']); r = noSecret(await X.removeOwn({ id: 'own1', expectAddr: ex })); assert.deepEqual([r.ok, r.effect.after, credAt('own1'), pokes, H.seen.length], [true, 'inherited', 'root/Range#3', 1, 0]);
  const g = await row('idrac:own1'); assert.deepEqual([g.level, g.state], ['group', 'unverified']); r = await X.removeOwn({ id: 'own1', expectAddr: g.expectAddr }); assert.deepEqual([r.code, r.status], ['no-own', 404]);
});

test('⑫ 공통 계정에서 복사한 값 — 지금도 같은가를 견주어 말한다 · 스캔이 되돌릴 수 있는 장비', async () => {
  const a = KS.saveAccount({ kind: 'idrac', name: '표준-iDRAC', username: 'root', auth: 'password', password: 'Common#1' }); assert.equal(a.ok, true, a.reason); const cp = KS.noteAccountCopies(a.account.id, ['g2']); assert.ok(cp?.ok !== false, JSON.stringify(cp)); assert.equal(REG.updateServer('g2', { username: 'root', password: 'Common#1' }).ok, true);
  let t = noSecret(await X.target('g2')); assert.match(t.note, /공통 계정 ‘표준-iDRAC’ 에서 복사한 값입니다/); assert.equal(REG.updateServer('g2', { username: 'root', password: 'Own#2' }).ok, true); t = noSecret(await X.target('g2')); assert.match(t.note, /지금 값은 그 계정과 다릅니다/); assert.deepEqual([t.lines[0].level, t.lines[0].why, t.steps[1].use, X.groups({ corp: 'dca' }).length > 0], ['target', '대역 계정과 다름', 'hidden', true], '계정 이름이 같아도 비밀번호가 다르면 대역 계정이 아니다'); assert.equal((await X.target('g1')).note, '');
  add({ id: '127.0.3.9', host: host(9), username: 'svc', password: 'Own#1' }); t = await X.target('127.0.3.9'); assert.match(t.note, /다음 스캔이 대역 계정으로 되돌립니다/); const r = await X.saveOwn({ id: '127.0.3.9', expectAddr: t.expectAddr, input: { username: 'svc', password: 'Own#2' }, dryRun: true }); assert.match(r.effect.note, /되돌립니다/);
});

test('⑬ 열지 못한 비밀번호는 ‘없음’ 이 아니다 · 주소에 적힌 계정은 싣지 않는다', async () => {
  const f = path.join(DIR, 'idrac.json'); const j = JSON.parse(fs.readFileSync(f, 'utf8')); const at = (id) => j.servers.find((s) => s.id === id); const p = at('c-none').password; assert.ok(VAULT.isSealed(p)); at('c-none').password = `${p.slice(0, -6)}${p.slice(-6) === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA'}`; at('c-gone').password = ''; at('tagged').host = 'https://adm:Own#1@10.9.0.6'; fs.writeFileSync(f, JSON.stringify(j));
  const m = await rowsBy(); assert.equal(reg('c-none').password, '', '깨진 암호문은 빈 값으로 열린다'); assert.deepEqual([m.get('idrac:c-none').state, m.get('idrac:c-none').who, m.get('idrac:c-gone').state, m.get('idrac:c-gone').level, m.get('idrac:tagged').addr], ['unknown', 'root', 'none', '', '10.9.0.6']); assert.match(m.get('idrac:c-none').why, /열지 못/); assert.match(m.get('idrac:tagged').expectAddr, /^h\.[0-9a-f]{64}$/);
  assert.deepEqual([(await X.test('c-none')).code, (await X.test('c-gone')).code], ['secret-unreadable', 'no-account']); const t = await X.target('c-gone'); assert.equal(t.steps[0].state, 'none'); const r = await X.saveOwn({ id: 'c-none', expectAddr: m.get('idrac:c-none').expectAddr, input: { username: 'root' }, verify: false }); assert.deepEqual([r.code, r.status], ['need-secret', 400]); noSecret(await X.target('tagged'));
});

test('⑭ 암호화 키를 잃은 채 복원한 포탈 — 전부 ‘모름’ 이고 ‘없음’ 이 아니다 · 새 비밀번호도 저장하지 않는다(암호문을 덮지 않는다)', async () => {
  const dir = path.join(DIR, 'lost'); fs.mkdirSync(dir); for (const n of ['idrac.json', 'idrac-scan-ranges.json', 'secrets-policy.json', 'secrets-policy.trusted.json', 'datacenters.json']) if (fs.existsSync(path.join(DIR, n))) fs.copyFileSync(path.join(DIR, n), path.join(dir, n));
  const url = new URL('../src/keyvault/adapters/idrac.js', import.meta.url).href; const code = `const X = await import(${JSON.stringify(url)}); let pokes = 0; X._setPokeForTest(() => { pokes += 1; }); const rows = await X.rows({}); const at = (n) => rows.find((r) => r.name === n); const by = (r) => [r.state, r.level, r.who];
    const save = await X.saveOwn({ id: 'g1', expectAddr: at('g1').expectAddr, input: { username: 'root', password: 'Own#2' }, verify: false }); const group = await X.saveGroup({ groupId: ${JSON.stringify(`${R1}|dell`)}, input: { username: 'root', password: 'Range#1' } }); const keep = await X.saveGroup({ groupId: ${JSON.stringify(`${R1}|dell`)}, input: { username: 'root' } });
    process.stdout.write('OUT' + JSON.stringify({ states: [...new Set(rows.map((r) => r.state))], g1: by(at('g1')), groups: X.groups({ corp: 'dca' }).map((g) => g.state), save, group, keep, test: await X.test('g1'), own: await X.removeOwn({ id: 'g1', expectAddr: at('g1').expectAddr }), pokes, dry: (await X.saveOwn({ id: 'g1', expectAddr: at('g1').expectAddr, input: { username: 'root', password: 'Own#2' }, dryRun: true })).code }));`;
  const env = { ...process.env, CONFIG_DIR: dir }; delete env.SECRETS_KEY; delete env.NODE_OPTIONS; delete env.NODE_TEST_CONTEXT; const { execFileSync } = await import('node:child_process'); const before = ['idrac.json', 'idrac-scan-ranges.json'].map((n) => fs.readFileSync(path.join(dir, n), 'utf8'));
  const out = execFileSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', code], { env, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] }); noSecret(out.replaceAll('enc$1$…', '')); const o = JSON.parse(out.slice(out.indexOf('OUT') + 3));   // 금고의 안내문에는 봉인 모양의 설명이 들어 있다
  assert.ok(o.states.includes('unknown') && !o.states.includes('ok'), JSON.stringify(o.states)); assert.deepEqual([o.g1.slice(0, 1), o.g1[2], [...new Set(o.groups)]], [['unknown'], 'root', ['unknown']]);
  assert.deepEqual([o.save.code, o.save.status, o.group.code, o.group.status, o.keep.code, o.test.code, o.own.status, o.pokes, o.dry], ['SECRETS_KEY_MISSING', 503, 'SECRETS_KEY_MISSING', 503, 'need-secret', 'secret-unreadable', 503, 0, 'SECRETS_KEY_MISSING'], '저장할 수 없으면 코드도 로그인도 쓰기 전에 말한다 ' + JSON.stringify(o)); assert.deepEqual(['idrac.json', 'idrac-scan-ranges.json'].map((n) => fs.readFileSync(path.join(dir, n), 'utf8')), before, '암호문이 그대로 남는다');
});

test('⑮ 콘솔에 비밀이 없다 · 저장 뒤 읽기는 폴러의 pollNow 다', async () => {
  noSecret(logs.join('\n'), '콘솔'); X._setPokeForTest(realPoke); const was = POLL.getPollerStatus().lastRun; H.seen.length = 0; const r = await X.saveOwn({ id: 'g1', expectAddr: await expectOf('idrac:g1'), input: { username: 'root', password: 'Range#2' }, verify: false }); assert.equal(r.ok, true, r.reason);
  for (let i = 0; i < 100 && POLL.getPollerStatus().lastRun === was; i += 1) await new Promise((ok) => setTimeout(ok, 50)); assert.ok(H.seen.includes('127.0.3.1 root/Range#2'), '새 값으로 한 번 읽는다'); noSecret(logs.join('\n'), '콘솔');
});

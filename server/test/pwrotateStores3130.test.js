import './_isolateConfig.js';
/**
 * pwrotateStores3130.test.js — v3.130: 바꾼 비밀번호는 **그 서버의 저장 자리에만** 적히고, 같은 서버를 가리키는 **다른 저장 자리**에 남은 옛 비밀번호는 사람에게 알린다(`credsync.js` finder · `storeView().others` · `unsaved.js`).
 *   ① 등록 줄이 다른 망의 서버로 바뀌었다  ② 같은 주소의 다른 등록  ③ 다른 통로 — 공통 계정 · vCenter 공용 · 비밀번호로 붙지 않는 줄  ④ 알리지 않아야 하는 것  ⑤ 앞 판의 회차 · 번호를 이어받은 VM  ⑥ 법인 엣지  ⑦ 비용
 * 왜: 4차 반증 재현 — 같은 사설 주소를 쓰는 다른 법인의 서버로 고친 줄의 맞는 비밀번호를 앞 서버의 값으로 덮었고, 공통 계정 · 중복 등록 · 다시 등록한 줄 · 엣지의 겹친 줄에 남은 옛 비밀번호는 아무도 몰랐다(다음 수집부터 로그인이 거부된다).
 * 등록부 · 대상 목록 · 회차는 실제 코드이고 서버만 가짜다. 엣지는 따로 도는 프로세스다. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';
import { edgeProc, driveEdges } from './_pwEdgeProc.js';

const B = await pwBox('pwstores3130', { source: 'live' });
const { E, L, O, R, X, db, C, HOUR, reset, row, st, val, age, precheck, plan, wave, verify } = B;
const CS = await import('../src/pwrotate/credsync.js'); const U = await import('../src/pwrotate/unsaved.js'); const S = await import('../src/pwrotate/sanitize.js');
const Reg = await import('../src/bmstor/registry.js'); const I = await import('../src/idrac/registry.js'); const G = await import('../src/gpu/settings.js'); const AG = await import('../src/central/agentGpuGuestConfig.js');
const KS = await import('../src/bmusage/onboard/keyStore.js'); const ST = await import('../src/sshaccess/state.js'); const { store } = await import('../src/store.js');
const emptySnap = store.snapshot; const e1 = await edgeProc('edge-1');
after(async () => { await e1.stop(); X._setChannelsForTest(null); store.snapshot = emptySnap; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name);
const VCS = path.join(B.tmp, 'vcenters.json'); const OLD = C[0]; const NEW = 'New#Value-2026a'; const OTHERS = 'Right#Of-Other-1';
const LINUX = 'Rocky Linux 9 (64-bit)'; const WIN = 'Microsoft Windows Server 2022 (64-bit)';
/** 법인 — { 번호: 담당 엣지('' = 중앙이 직접) } */
const vcs = (map) => fs.writeFileSync(VCS, JSON.stringify({ vcenters: Object.entries(map).map(([id, agent]) => ({ id, name: id, host: 'https://10.1.0.1', ...(agent ? { collectMode: 'site', managedBy: 'corp', remoteAgent: agent, corpAgent: agent } : { collectMode: 'direct' }) })) }));
/** 스냅샷의 VM 들 — [vCenter, moref, 이름, IP, 고유 번호, OS]. */
const snap = (...vms) => { store.snapshot = { ...emptySnap, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [], vcenters: [...new Set(vms.map((v) => v[0]))].map((id) => ({ id, status: 'connected', instanceUuid: `U-${id}` })), vms: vms.map(([vc, moref, name, ip, iu = 'I-1', guestOS = LINUX]) => ({ powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, guestOS, id: `${vc}:${moref}`, vcenterId: vc, name, ipAddress: ip, instanceUuid: iu })) }; };
/** 그 설정의 VM 전용 항목을 모두 지우는 저장(저장은 합치기라 빈 목록으로는 지워지지 않는다). */
const noVms = (s) => ({ enabled: true, vcenters: Object.fromEntries(Object.entries({ vc1: {}, ...(s.vcenters || {}) }).map(([k, v]) => [k, { username: '', password: '', vms: Object.fromEntries(Object.keys(v.vms || {}).map((id) => [id, null])) }])) });
async function fresh(map = { vc1: '' }, settings = {}) {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`);
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id);
  for (const d of I.loadRegistry()) I.removeServer(d.id);
  G.saveGpuGuestSettings(noVms(G.loadGpuGuestSettings())); for (const { agent } of AG.listAssignedGpuGuestAgents()) AG.setAssignedGpuGuest(agent, noVms(AG.getAssignedGpuGuest(agent)));
  await reset({ credSync: true, ...settings }); R._setExecNowForTest(); vcs(map); snap();
}
const server = (ip, acc = { root: OLD }, o = {}) => { const sv = { acc, log: [], ...o }; B.servers.set(ip, sv); return sv; };
/** 서버 등록부에 한 줄 — 등록 번호를 돌려준다. */
const bm = (name, host, o = {}) => { const r = Reg.saveBmServer({ name, host, os: 'linux', port: 22, username: 'root', password: OLD, mounts: ['/'], vcenterId: 'vc1', enabled: true, ...o }); assert.ok(r.ok, r.reason); return `bm:${r.server.id}`; };
const drop = (key) => Reg.removeBmServer(key.slice(3));
const raw = (key) => Reg.listBmServersRaw().find((s) => `bm:${s.id}` === key);
const edit = (key, o) => { const r = Reg.saveBmServer({ ...raw(key), ...o }); assert.ok(r.ok, r.reason); };
/** 공통 계정 하나 — 번호를 돌려준다. */
const shared = (o = {}) => { const r = KS.saveAccount({ name: `공통-${crypto.randomUUID().slice(0, 6)}`, kind: 'os', corp: '', username: 'root', password: OLD, ...o }, { by: 'a' }); assert.ok(r.ok, r.reason); return r.account.id; };
const link = (key, acc) => { const r = Reg.setBmServerCredRef(key.slice(3), acc); assert.ok(r.ok, r.reason); };
const ROOT = { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] };
const open = async (keys, o = {}) => (await O.createOp({ campaign: '저장 자리', kind: 'os', method: 'random', candidates: C, pilotCount: 50, accounts: ROOT, scope: { keys: [].concat(keys) }, ...o }, { by: 'alice' })).id;
/** 그 서버들을 바꾼 회차(닫지 않는다). */
async function change(keys, o) { const id = await open(keys, o); await precheck(id); await plan(id); await wave(id, { ackAttention: true }); for (const k of [].concat(keys)) assert.deepEqual(st(id, k), ['changed', ''], `${k} 준비`); return id; }
const light = (id, key) => U.lightRow(row(id, key));
const see = async (id) => { U.forgetView(id); const u = (await O.opView(id)).unsaved; return [u.again, u.edge, u.back, u.hand, u.unread, u.left]; };   // 다시 저장 · 엣지 · 되돌아감 · 직접 확인 · 못 읽음 · 남음
const NONE = [0, 0, 0, 0, 0, 0]; const HAND = [0, 0, 0, 1, 0, 1];
const notes = async (id, key) => (await U.unsavedOf(await O.opRow(id))).get(key)?.notes || [];
const memo = async (id, key) => { U.forgetView(id); return (await O.listOpTargets(id)).find((x) => x.key === key).detail || ''; };
const OTHER = (at) => [`같은 서버로 보이는 다른 등록에 저장된 비밀번호가 바꾼 값과 다름(${at} — 이 회차는 그 자리를 고치지 않습니다. 같은 서버이면 원장의 값을 직접 넣으세요)`];

/* ═══ ① 다른 망의 서버로 바뀐 등록 줄 ═══ */

test('① 주소가 같아도 법인과 실행하는 곳이 모두 바뀐 등록 줄은 다른 서버의 것이다 — 새 비밀번호를 적지 않고 세지도 않는다 · 하나만 바뀌었거나 지금 자리를 모르면 같은 서버로 본다', async () => {
  await fresh({ vc1: '', vcE: 'edge-1', vcF: 'edge-2' }); const key = bm('srv1', '10.7.0.1', { vcenterId: 'vcE', agent: 'edge-1' }); const id = await open(key); const t = light(id, key); assert.deepEqual([t.exec, t.corp, t.name], ['edge:edge-1', 'vcE', 'srv1'], '전제');
  const put = async (o) => { edit(key, { password: OLD, ...o }); const [r] = await CS.syncStoredMany([{ row: t, account: 'root', value: NEW }]); return [r.updated, r.skipped.map((x) => x.code), raw(key).password]; };
  assert.deepEqual(await put({ vcenterId: 'vcF', agent: 'edge-2', password: OTHERS }), [[], ['place-changed'], OTHERS]); assert.deepEqual((await CS.storeView()(t, 'root')).map((p) => p.state), ['moved']);
  assert.equal(await CS.storeRefusal([t], { accountsOf: () => ['root'] }), null);
  assert.deepEqual(await put({ vcenterId: 'vcE', agent: 'edge-2' }), [['bmstor'], [], NEW], '엣지만 고친 줄'); assert.deepEqual(await put({ vcenterId: 'vcF', agent: 'edge-1' }), [['bmstor'], [], NEW], '법인만 고친 줄');
  edit(key, { vcenterId: 'vcF', agent: 'edge-2' }); const was = fs.readFileSync(VCS); const warn = console.error; console.error = () => {}; try { fs.writeFileSync(VCS, '{ 깨짐'); assert.deepEqual(await put({}), [['bmstor'], [], NEW], '법인 등록부를 못 읽는 동안에는 주소로만 견준다'); } finally { fs.writeFileSync(VCS, was); console.error = warn; }
  // iDRAC — 실행하는 곳은 늘 그 법인의 담당이라, 법인 칸만 고쳐도 다른 망이다
  I.importServers([{ id: 'd1', name: 'd1', host: 'https://10.7.1.1', username: 'root', password: OLD, vcenterId: 'vcE' }], 'merge'); const d = await open('idrac:d1', { kind: 'idrac', accounts: {} }); const dt = light(d, 'idrac:d1');
  const dev = async (o) => { assert.equal(I.updateServer('d1', { username: 'root', ...o }).ok, true); const [r] = await CS.syncStoredMany([{ row: dt, account: 'root', value: NEW }]); return [r.updated, r.skipped.map((x) => x.code), I.loadRegistry()[0].password]; };
  assert.deepEqual(await dev({ vcenterId: 'vcF', password: OTHERS }), [[], ['place-changed'], OTHERS]); assert.deepEqual(await dev({ vcenterId: 'vcE', password: OLD }), [['idrac'], [], NEW]);
});

test('① 바꾼 결과를 모르는 동안 그 줄을 다른 법인의 서버로 고쳤다 — 뒤늦은 검증이 통해도 그 줄의 맞는 비밀번호는 그대로이고, 대상 메모가 까닭을 말한다', async () => {
  await fresh({ vc1: '', vcE: 'edge-1' }); const key = bm('srv1', '10.7.0.2'); const sv = server('10.7.0.2'); sv.change = () => { sv.down = true; return 'lost'; }; const id = await open(key); await precheck(id); await plan(id); await wave(id, { ackAttention: true }); assert.equal(st(id, key)[0], 'sent', '전제');
  edit(key, { vcenterId: 'vcE', agent: 'edge-1', password: OTHERS }); sv.down = false; await verify(id); assert.equal(st(id, key)[0], 'changed'); assert.equal(raw(key).password, OTHERS); assert.notEqual(sv.acc.root, OLD);
  assert.match(await memo(id, key), /저장 계정 갱신 안 함\(bmstor — 등록된 법인과 실행하는 곳이 회차를 만들 때와 다름 — 같은 주소의 다른 서버일 수 있어 저장 값은 그대로 둡니다\. 같은 서버이면 원장의 값을 직접 넣으세요\)/); assert.deepEqual(await see(id), NONE);
});

/* ═══ ② 같은 주소의 다른 등록 ═══ */

test('② 같은 주소의 다른 줄에 옛 비밀번호가 남았으면 알린다 — 같은 자리(주소 · 포트)이거나 이름이 같을 때다 · 다른 서버일 수 있는 줄은 말하지 않는다 · 값을 고치면 사라진다', async () => {
  await fresh({ vc1: '', vcE: 'edge-1' }); const ip = '10.7.0.3'; const key = bm('srv1', ip); const sv = server(ip); const id = await change(key); assert.deepEqual([raw(key).password, await see(id)], [sv.acc.root, NONE], '전제');
  const add = async (o) => { const k = bm(o.name || 'srv1', ip, o); const r = await see(id); const n = await notes(id, key); drop(k); return [r, n]; };
  for (const [what, o] of [['이름과 포트가 같다', {}], ['이름은 달라도 같은 자리다', { name: 'alias-9' }], ['포트는 달라도 이름이 같다', { port: 2222 }], ['이름의 뒷부분(도메인)만 다르다', { name: 'SRV1.corp.local', port: 2222 }], ['법인 칸만 다르다', { vcenterId: 'vcE' }], ['엣지 칸만 다르다', { agent: 'edge-1' }], ['사용자 칸이 비었다(root)', { username: '' }]]) assert.deepEqual(await add(o), [HAND, OTHER(`베어메탈 스토리지 등록부 ‘${o.name || 'srv1'}’`)], what);
  for (const [what, o] of [['포트로 나뉜 다른 서버', { name: 'other', port: 2222 }], ['Windows 로 등록한 줄', { os: 'windows' }], ['다른 망의 같은 주소', { vcenterId: 'vcE', agent: 'edge-1' }], ['다른 계정', { username: 'svc' }], ['대소문자가 다른 계정', { username: 'Root' }], ['이미 바꾼 값', { password: sv.acc.root }], ['주소만 등록', { addrOnly: true, password: '' }]]) assert.deepEqual(await add(o), [NONE, []], what);
  // 여럿이면 자리마다 한 줄 — 서버 수는 하나다
  const more = [bm('srv1', ip, { port: 2222 }), bm('alias-9', ip)]; assert.deepEqual([await see(id), (await notes(id, key)).length], [HAND, 2]); assert.equal((await R.closeOp(id, {})).unsavedLeft, 1); for (const k of more) edit(k, { password: sv.acc.root }); assert.deepEqual(await see(id), NONE); for (const k of more) drop(k);
  // 바꾼 줄을 지우고 다시 등록했다 — 이름이 같으면 그 서버이고, 다르면 주소를 물려받은 새 서버일 수 있다
  drop(key); assert.deepEqual(await see(id), NONE); assert.deepEqual(await add({}), [HAND, OTHER('베어메탈 스토리지 등록부 ‘srv1’')]); assert.deepEqual(await add({ name: 'brand-new' }), [NONE, []]);
  assert.equal(JSON.stringify(await notes(id, key)).includes(sv.acc.root), false);
});

test('② iDRAC — 같은 주소 · 포트로 두 번 등록한 장비 · 지웠다 다시 등록한 장비 · 포트만 다른 장비(NAT)와 OME 연결은 다른 것이다', async () => {
  await fresh(); const host = 'https://10.7.1.2'; const add = (id, o = {}) => assert.equal(I.addServer({ id, name: id, host, username: 'root', password: OLD, vcenterId: 'vc1', ...o }).ok, true, id); add('d1'); server(host, { root: OLD });
  const id = await change('idrac:d1', { kind: 'idrac', accounts: {} }); assert.deepEqual(await see(id), NONE, '전제'); const with1 = async (x, o) => { add(x, o); const r = [await see(id), await notes(id, 'idrac:d1')]; I.removeServer(x); return r; };
  assert.deepEqual(await with1('d9'), [HAND, OTHER('iDRAC 등록부 ‘d9’')]); assert.deepEqual(await with1('d9', { host: '10.7.1.2:443' }), [HAND, OTHER('iDRAC 등록부 ‘d9’')], '표기만 다른 같은 주소');
  assert.deepEqual(await with1('d9', { host: 'https://10.7.1.2:8443' }), [NONE, []]); assert.deepEqual(await with1('d9', { username: 'admin' }), [NONE, []]); assert.deepEqual(await with1('d9', { type: 'ome' }), [NONE, []]);
  I.removeServer('d1'); assert.deepEqual(await with1('d9'), [NONE, []], '새 장비일 수 있다'); assert.deepEqual(await with1('d9', { name: 'd1' }), [HAND, OTHER('iDRAC 등록부 ‘d1’')]);
});

/* ═══ ③ 다른 통로 ═══ */

test('③ VM 으로 바꾼 서버의 등록 줄이 공통 계정으로 접속한다 — 고치지 않고, 여러 서버의 값이라고 말한다 · 물려받은 계정 · 멈춰 둔 법인의 계정도 같고, 비밀번호로 붙지 않는 줄은 말하지 않는다', async () => {
  await fresh(); const ip = '10.7.0.4'; snap(['vc1', 'vm-1', 'srv1', ip]); const sv = server(ip); const key = bm('srv1', ip, { password: '', addrOnly: true }); const id = await change('vm:vc1:vm-1'); assert.deepEqual(await see(id), NONE, '주소만 등록한 줄에는 저장된 것이 없다');
  const SH = ['같은 서버로 보이는 다른 등록이 쓰는 공통 계정의 비밀번호가 바꾼 값과 다름(베어메탈 스토리지 등록부 ‘srv1’ — 여러 서버가 함께 쓰는 값이라 고치지 않았습니다. 그 서버들도 같은 값으로 바꿨으면 공통 계정을 고치고, 아니면 이 서버에 따로 비밀번호를 넣으세요)']; const look = async () => [await see(id), await notes(id, 'vm:vc1:vm-1')];
  const acc = shared(); link(key, acc); assert.deepEqual(await look(), [HAND, SH]); assert.equal(KS.accountById(acc).password, OLD, '고치지 않는다');
  const stop = ST.setCorpStop('vc1', { by: 'a', reason: '시험', servers: [] }); assert.ok(stop.ok, stop.reason); assert.deepEqual(await look(), [HAND, SH], '긴급 조치로 멈춘 동안에도 저장된 값은 그대로다'); assert.ok(ST.clearCorpStop('vc1', { by: 'a' }).ok);
  assert.ok(KS.saveAccount({ id: acc, password: sv.acc.root }, { by: 'a' }).ok); assert.deepEqual(await look(), [NONE, []], '공통 계정을 고쳤다'); assert.ok(KS.saveAccount({ id: acc, password: OLD, username: 'ops' }, { by: 'a' }).ok); assert.deepEqual(await look(), [NONE, []], '다른 계정이다');
  // 쓰는 기능을 좁혀 둔 계정도 그 기능은 그 값으로 접속한다
  assert.ok(KS.saveAccount({ id: acc, username: 'root', password: OLD, features: ['bm-usage'] }, { by: 'a' }).ok); assert.deepEqual(KS.accountById(acc).features, ['bm-usage'], '전제'); assert.deepEqual(await look(), [HAND, SH]);
  // 공통 계정의 비밀번호를 풀지 못한다 · 공통 계정 파일째 읽지 못한다 — ‘맞다’ 도 ‘다르다’ 도 아니다
  const byRef = bm('srv1', ip, { port: 2022, password: '', keyRef: 'k_0123456789ab', bindApproved: true }); assert.deepEqual([raw(byRef).keyRef, await look()], ['k_0123456789ab', [HAND, SH]], '전제 — 키로 붙는 줄에는 읽을 비밀번호가 없다');
  const F = path.join(B.tmp, 'ssh-keys.json'); const was = fs.readFileSync(F, 'utf8'); const mute = [console.warn, console.error]; console.warn = () => {}; console.error = () => {}; const put = (text) => { fs.writeFileSync(F, text); KS._resetKeyStoreForTest(); }; const UNREAD = [[0, 0, 0, 0, 1, 0], ['저장된 비밀번호를 읽지 못함(베어메탈 스토리지 등록부 ‘srv1’)']];
  try { const j = JSON.parse(was); const a = j.accounts.find((x) => x.id === acc); a.password = a.password.slice(0, -6) + (a.password.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'); put(JSON.stringify(j)); assert.equal(KS.accountPasswordLost(acc), true, '전제'); assert.deepEqual(await look(), UNREAD);
    fs.rmSync(F); /* 시나리오: 파일 자리에 폴더 — 읽기 오류 */ fs.mkdirSync(F); KS._resetKeyStoreForTest(); assert.ok(KS.keyStoreLoadError(), '전제'); assert.deepEqual(await look(), UNREAD);
  } finally { fs.rmSync(F, { recursive: true, force: true }); /* 시나리오: 되돌린다 */ put(was); [console.warn, console.error] = mute; } assert.deepEqual(await look(), [HAND, SH]); drop(byRef);
  // 법인 지정으로 물려받는 줄 — 승인해야 그 계정으로 접속한다
  drop(key); const inh = bm('srv1', ip, { password: '', addrOnly: true }); const root = shared(); assert.ok(ST.setAssign('vc1', 'all', { account: root, auth: '' }, { by: 'a' }).ok); assert.deepEqual(await look(), [NONE, []], '승인 전'); const y = Reg.setBmServerInherit(inh.slice(3), { on: true }); assert.ok(y.ok, y.reason); assert.deepEqual(await look(), [HAND, SH]); assert.ok(ST.setAssign('vc1', 'all', null, { by: 'a' }).ok);
  // SSH 키로 붙는 줄 · 키만 있는 공통 계정 + ‘비밀번호’ 고정(이 줄의 자기 비밀번호로 붙는다)
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }); const k = KS.addKey({ name: 'k1', privateKey }, { by: 'a' }); assert.ok(k.ok, k.reason);
  drop(inh); const byKey = bm('srv1', ip); assert.deepEqual(await look(), [HAND, OTHER('베어메탈 스토리지 등록부 ‘srv1’')], '전제 — 자기 비밀번호'); assert.ok(Reg.setBmServerKeyRef(byKey.slice(3), k.key.id).ok); assert.deepEqual(await look(), [NONE, []], '키로 붙는다');
  drop(byKey); const pin = bm('srv1', ip); link(pin, shared({ password: '', keyRef: k.key.id })); edit(pin, { password: OLD, osAuth: 'password', bindApproved: true }); assert.equal(raw(pin).osAuth, 'password', '전제'); assert.deepEqual(await look(), [HAND, OTHER('베어메탈 스토리지 등록부 ‘srv1’')]);
  // Windows 지정이 WinRM 이면 키가 있는 공통 계정도 비밀번호로 접속한다
  await fresh(); const w = '10.7.0.14'; snap(['vc1', 'vm-4', 'win4', w, 'I-4', WIN]); server(w, { Administrator: OLD }, { family: 'windows' }); const wa = shared({ os: 'windows', logon: 'local', username: 'Administrator', password: OLD, keyRef: k.key.id }); const wl = bm('win4', w, { os: 'windows', username: 'Administrator', password: '', addrOnly: true });
  assert.ok(ST.setAssign('vc1', 'windows', { account: wa, auth: '', via: 'winrm' }, { by: 'a' }).ok); assert.ok(Reg.setBmServerInherit(wl.slice(3), { on: true }).ok); const two = await change('vm:vc1:vm-4', { accounts: { winLogin: ['Administrator'], loginSelf: true, extra: [] } }); assert.deepEqual([await see(two), (await notes(two, 'vm:vc1:vm-4')).map((x) => x.slice(0, 32))], [HAND, [SH[0].slice(0, 32)]]); assert.ok(ST.setAssign('vc1', 'windows', null, { by: 'a' }).ok);
});

test('③ 등록 줄로 바꾼 서버의 VM 이 vCenter 공용 계정을 쓴다 — 다른 VM 도 쓰는 값이라고 말한다 · 엣지로 보내는 설정에 남은 값도 말하고, 줄에 서 있는 새 값은 이미 고친 것이다', async () => {
  await fresh(); const ip = '10.7.0.5'; snap(['vc1', 'vm-1', 'srv1', ip]); const sv = server(ip); const key = bm('srv1', ip); const id = await change(key); assert.deepEqual(await see(id), NONE, '전제'); const guest = (v) => G.saveGpuGuestSettings({ vcenters: { vc1: v } });
  guest({ username: 'root', password: OLD, vms: {} }); assert.deepEqual([await see(id), await notes(id, key)], [HAND, ['같은 서버로 보이는 VM 이 쓰는 vCenter 공용 계정의 비밀번호가 바꾼 값과 다름(게스트 계정 설정 ‘srv1’ — 다른 VM 도 쓰는 값이라 고치지 않았습니다. 이 VM 에만 쓰는 계정으로 원장의 값을 넣으세요)']]);
  guest({ username: 'root', password: OLD, vms: { 'vc1:vm-1': { username: 'root', password: sv.acc.root } } }); assert.deepEqual(await see(id), NONE, 'VM 전용 값이 공용 값보다 먼저다'); guest({ vms: { 'vc1:vm-1': null } }); assert.deepEqual(await see(id), HAND);
  for (const f of [{ cur: 0 }, { named: 0 }]) { const [[col, v]] = Object.entries(f); db.run(`UPDATE twins SET ${col} = ?`, v); assert.deepEqual(await see(id), NONE, `${col} — 지금도 같은 서버이고 이름까지 같은 짝만`); db.run(`UPDATE twins SET ${col} = 1`); } assert.deepEqual(await see(id), HAND);
  assert.deepEqual((await CS.syncStored({ key: 'vm:vc1:vm-1', reg: 'vm:vc1:vm-1', vcenterId: 'vc1', family: 'linux', channel: 'guest', host: ip }, 'root', sv.acc.root, { opId: id })).updated, ['gpu-guest']); assert.deepEqual(await see(id), NONE, '곧 적힐 값'); CS._resetPendingStoresForTest?.();
  await fresh(); snap(['vc1', 'vm-1', 'srv1', ip]); server(ip); const k2 = bm('srv1', ip); AG.setAssignedGpuGuest('edge-9', { enabled: true, vcenters: { vc1: { username: '', password: '', vms: { 'vc1:vm-1': { username: 'root', password: OLD } } } } }); const two = await change(k2); assert.deepEqual([await see(two), await notes(two, k2)], [HAND, OTHER('엣지로 보내는 게스트 계정 설정 ‘srv1’')]);
  const GF = path.join(B.tmp, 'central-agent-gpu-guest.json'); assert.ok(fs.existsSync(GF), '전제'); const kept = fs.readFileSync(GF); const mute = [console.warn, console.error]; console.warn = () => {}; console.error = () => {}; try { fs.rmSync(GF); /* 시나리오: 파일 자리에 폴더 — 읽기 오류 */ fs.mkdirSync(GF); AG._reloadGpuGuestConfigForTest(); assert.ok(AG.gpuGuestConfigLoadError(), '전제'); assert.deepEqual([await see(two), await notes(two, k2)], [NONE, []], '그 VM 의 계정이 들어 있는지도 모른다 — 읽지 못한 것은 게스트 계정 화면이 말한다'); } finally { fs.rmSync(GF, { recursive: true, force: true }); /* 시나리오: 되돌린다 */ fs.writeFileSync(GF, kept); AG._reloadGpuGuestConfigForTest(); [console.warn, console.error] = mute; } assert.deepEqual(await see(two), HAND);
});

test('③ 다시 등록한 짝 — 앞 등록 줄을 지우고 옛 비밀번호로 다시 넣어도 말한다(VM 이름이나 게스트가 알려 준 이름과 같을 때) · Windows 는 계정 이름의 대소문자를 가리지 않는다', async () => {
  // 회차를 만든 뒤에 등록부에 올린 줄(짝으로 적힌 적이 없다)
  await fresh(); snap(['vc1', 'vm-8', 'late-1', '10.7.0.16', 'I-8']); server('10.7.0.16'); const lone = await change('vm:vc1:vm-8'); assert.deepEqual(await see(lone), NONE, '전제'); const late = bm('late-1', '10.7.0.16'); assert.deepEqual([await see(lone), await notes(lone, 'vm:vc1:vm-8')], [HAND, OTHER('베어메탈 스토리지 등록부 ‘late-1’')]); drop(late); bm('other-9', '10.7.0.16'); assert.deepEqual(await see(lone), NONE);
  await fresh(); snap(['vc1', 'vm-9', '운영 웹 (서울)', '10.7.0.18', 'I-9']); store.snapshot.vms[0].guestHostName = 'www9.corp.local'; server('10.7.0.18'); const told = await change('vm:vc1:vm-9'); bm('www9', '10.7.0.18'); assert.deepEqual([light(told, 'vm:vc1:vm-9').hostName, await see(told)], ['www9.corp.local', HAND], '게스트가 알려 준 이름으로 등록했다');
  await fresh(); const ip = '10.7.0.6'; snap(['vc1', 'vm-1', 'WEB 01 (운영)', ip]); store.snapshot.vms[0].guestHostName = 'web01.corp.local'; server(ip); const key = bm('web01', ip); const id = await change('vm:vc1:vm-1'); const t = light(id, 'vm:vc1:vm-1');
  assert.deepEqual([await see(id), await notes(id, 'vm:vc1:vm-1')], [HAND, OTHER('베어메탈 스토리지 등록부 ‘web01’')], '전제'); drop(key); assert.deepEqual(await see(id), NONE); const back = bm('web01', ip, { port: 2200 }); assert.deepEqual(await see(id), HAND); drop(back); bm('mail', ip); assert.deepEqual(await see(id), NONE, '주소를 물려받은 다른 서버일 수 있다'); assert.ok(t.hostName, '전제 — 게스트가 알려 준 이름');
  // 짝의 등록 줄에서 이름과 포트를 고쳤다 — 번호가 그대로이고 아직 그 주소에 있으면 그 서버의 줄이다
  await fresh(); snap(['vc1', 'vm-3', 'srv3', '10.7.0.17', 'I-3']); server('10.7.0.17'); const own = bm('srv3', '10.7.0.17'); const three = await change('vm:vc1:vm-3'); for (const o of [{ name: 'db-main' }, { port: 2222 }]) { edit(own, { ...o, password: OLD }); assert.deepEqual([await see(three), await notes(three, 'vm:vc1:vm-3')], [HAND, OTHER('베어메탈 스토리지 등록부 ‘db-main’')], JSON.stringify(o)); }
  await fresh(); const w = '10.7.0.7'; snap(['vc1', 'vm-2', 'win1', w, 'I-2', WIN]); server(w, { Administrator: OLD }, { family: 'windows' }); bm('win1', w, { os: 'windows', username: 'administrator' }); const two = await change('vm:vc1:vm-2', { accounts: { winLogin: ['Administrator'], loginSelf: true, extra: [] } }); assert.deepEqual([await see(two), await notes(two, 'vm:vc1:vm-2')], [HAND, OTHER('베어메탈 스토리지 등록부 ‘win1’')]);
});

/* ═══ ④ 알리지 않아야 하는 것 ═══ */

test('④ 원장의 값이 지금 것인지 의심스러우면 다른 자리의 값이 틀렸다고 말하지 않는다 · 저장하는 곳이 없는 ESXi · 데모 — 못 읽은 등록부는 한 번만 말한다', async () => {
  await fresh(); const ip = '10.7.0.8'; snap(['vc1', 'vm-1', 'srv1', ip]); server(ip); const key = bm('srv1', ip); const vm = 'vm:vc1:vm-1'; const id = await change(vm); assert.deepEqual(await see(id), HAND, '전제'); const doubt = (v) => db.run('UPDATE ledger SET doubt = ? WHERE key = ?', v, vm);
  doubt(Date.now() + 1000); assert.deepEqual(await see(id), NONE, '다른 번호에서 바뀌었을 수 있다 — 시키는 대로 하면 맞는 값을 옛 값으로 덮는다'); doubt(1); assert.deepEqual(await see(id), HAND, '그 뒤에 다시 확인했다'); doubt(null);
  const at = { reg: 'esxi:vc1:h1', key: 'esxi:vc1:h1', host: ip, family: 'esxi', channel: 'esxi' }; assert.deepEqual(await CS.storeView().others(at, 'root', []), []);
  // 추가 대상(주소만 넣은 줄)은 자기 줄이 등록부에 없다 — 이름이 같을 때만 그 서버의 등록 줄로 본다
  const extra = (name) => CS.storeView().others({ key: 'x:9', reg: 'x:9', host: ip, port: 22, channel: 'ssh', family: 'linux', exec: 'local', corp: 'vc1', name }, 'root', []); assert.deepEqual([(await extra('srv1')).length, (await extra('srv2')).length], [1, 0]);
  const F = path.join(B.tmp, 'bm-storage.json'); assert.ok(fs.existsSync(F), '전제'); const seen = await CS.storeView().others(light(id, vm), 'root', [{ reg: key, host: ip, port: 22, corp: 'vc1', place: 'local', name: 'srv1' }]); assert.deepEqual(seen.map((p) => [p.at, p.state, p.how, p.code]), [['베어메탈 스토리지 등록부 ‘srv1’', 'value', '', '']]);
  // 등록부를 못 읽는다(메모리에 사본이 없는 새 프로세스) — 자기 자리는 앞의 읽기가 이미 말했고, 짝의 자리는 여기서만 말한다
  const dir = fs.mkdtempSync(path.join(B.tmp, 'bad-')); fs.mkdirSync(path.join(dir, 'bm-storage.json')); const near = [{ reg: 'bm:b1', host: ip, port: 22, corp: 'vc1', place: 'local', name: 'srv1' }]; const code = `const { storeView } = await import(${JSON.stringify(new URL('../src/pwrotate/credsync.js', import.meta.url).href)}); const at = (reg) => ({ key: reg, reg, host: ${JSON.stringify(ip)}, port: 22, channel: 'ssh', family: 'linux', exec: 'local', corp: 'vc1', name: 'srv1' }); const v = storeView(); const out = []; for (const [reg, near] of [['bm:b1', []], ['vm:vc1:vm-1', []], ['vm:vc1:vm-1', ${JSON.stringify(near)}]]) out.push((await v.others(at(reg), 'root', near)).map((p) => [p.at, p.state])); process.stdout.write('@@' + JSON.stringify(out)); process.exit(0);`;
  const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { env: { ...process.env, CONFIG_DIR: dir, DATA_SOURCE: 'live' }, encoding: 'utf8' }); assert.equal(r.stdout.split('@@')[1], JSON.stringify([[], [], [['베어메탈 스토리지 등록부 ‘srv1’', 'unreadable']]]), r.stderr.slice(0, 400));
});

/* ═══ ⑤ 앞 판의 회차 · 번호를 이어받은 VM ═══ */

test('⑤ 짝 표가 없던 판이 만든 회차도 그 줄에 적힌 짝으로 말한다 — 그 짝의 등록 줄이 다른 주소로 옮겨 갔거나 이름이 다르면 말하지 않는다', async () => {
  await fresh(); const ip = '10.7.0.9'; const vm = 'vm:vc1:vm-1'; snap(['vc1', 'vm-1', 'srv1', ip]); server(ip); const key = bm('srv1', ip); const id = await change(vm); db.run('DELETE FROM twins'); db.run('DELETE FROM recs WHERE key = ?', key); assert.deepEqual([await see(id), await notes(id, vm)], [HAND, OTHER('베어메탈 스토리지 등록부 ‘srv1’')]);
  edit(key, { host: '10.7.0.99', password: OLD }); assert.deepEqual(await see(id), NONE, '그 줄은 이제 다른 서버의 것이다'); edit(key, { host: ip, password: OLD }); assert.deepEqual(await see(id), HAND);
  drop(key); assert.deepEqual(await see(id), NONE); bm('srv1', ip); assert.deepEqual(await see(id), HAND, '다시 등록했다'); await fresh(); snap(['vc1', 'vm-1', 'srv1', ip]); server(ip); bm('db-main', ip); const two = await change(vm); db.run('DELETE FROM twins'); db.run('DELETE FROM recs'); assert.deepEqual(await see(two), NONE, '이름이 다르면 주소만 같은 다른 서버일 수 있다');
  // 거꾸로 — 등록 줄로 바꾼 앞 판의 회차에서 그 VM 의 게스트 계정
  await fresh(); snap(['vc1', 'vm-1', 'srv1', ip]); server(ip); const b = bm('srv1', ip); G.saveGpuGuestSettings({ vcenters: { vc1: { username: '', password: '', vms: { 'vc1:vm-1': { username: 'root', password: OLD } } } } }); const three = await change(b); db.run('DELETE FROM twins'); db.run('DELETE FROM recs'); assert.deepEqual([await see(three), await notes(three, b)], [HAND, OTHER('게스트 계정 설정 ‘srv1’')]);
});

test('⑤ vCenter 를 다시 세워 같은 번호를 다른 VM 이 이어받았다 — 앞 VM 의 회차는 뒤 VM 의 맞는 비밀번호를 ‘바꾼 값과 다르다’ 고 하지 않는다(게스트 설정 · 엣지가 알려 온 것 · 등록 줄에서 본 VM 모두)', async () => {
  await fresh(); const ip = '10.7.0.10'; const vm = 'vm:vc1:vm-1'; snap(['vc1', 'vm-1', 'srv1', ip]); server(ip); const key = bm('srv1', ip, { username: 'svc' }); const id = await change(vm);
  const guest = (password) => G.saveGpuGuestSettings({ vcenters: { vc1: { username: '', password: '', vms: { 'vc1:vm-1': { username: 'root', password } } } } }); guest(OTHERS); db.run('UPDATE ledger SET seen = ? WHERE key = ?', L.seenMark(id, '?'), vm); assert.deepEqual(await see(id), HAND, '전제 — 저장하지 못한 채 다른 값이 있다');
  const tell = (code) => db.run('UPDATE op_targets SET edge_unsaved = ? WHERE op_id = ?', code ? JSON.stringify({ root: code }) : null, id); tell('write-failed'); assert.deepEqual(await see(id), [0, 1, 0, 1, 0, 1], '전제 — 엣지도 저장하지 못했다고 했다');
  const now = db.get('SELECT at FROM recs WHERE key = ?', vm).at; const heir = (at) => { db.run("DELETE FROM recs WHERE key = 'vm:vc1:vm-1~2'"); db.run("INSERT INTO recs (key, reg, host, vc_uuid, vc_addr, vm_uuid, spot, corp, place, name, port, at) VALUES ('vm:vc1:vm-1~2', ?, ?, 'U-9', '', 'I-9', 'v\nI-9', 'vc1', 'local', 'srv1', 0, ?)", vm, ip, at); };
  heir(now - 5); assert.deepEqual(await see(id), [0, 1, 0, 1, 0, 1], '앞서 쓰던 기록은 상관없다'); heir(now + 5); assert.deepEqual([await see(id), await notes(id, vm)], [NONE, []]); tell(''); assert.deepEqual(await see(id), NONE);
  // 등록 줄로 바꾼 회차에서 본 그 VM — 번호가 뒤 VM 의 것이면 그 게스트 계정은 이 서버의 것이 아니다
  drop(key); await fresh(); snap(['vc1', 'vm-1', 'srv1', ip]); server(ip); const k2 = bm('srv1', ip); guest(OLD); const two = await change(k2); assert.deepEqual(await see(two), HAND, '전제'); heir(Date.now() + 1000); assert.deepEqual(await see(two), NONE);
  // 등록 줄을 다른 서버의 주소로 고쳐 번호를 이어 쓴 것은 다르다 — 엣지는 주소로 찾으므로, 앞 서버의 자리는 그대로 앞 서버의 것이다
  G.saveGpuGuestSettings({ vcenters: { vc1: { vms: { 'vc1:vm-1': null } } } }); db.run("UPDATE op_targets SET edge_unsaved = '{\"root\":\"differs\"}' WHERE op_id = ?", two); db.run("INSERT INTO recs (key, reg, host, vc_uuid, vc_addr, vm_uuid, spot, corp, place, name, port, at) VALUES (?, ?, '10.7.0.77', '', '', '', 'p\n10.7.0.77\n22', 'vc1', 'local', 'srv9', 22, ?)", `${k2}~2`, k2, Date.now() + 5000); assert.deepEqual(await see(two), HAND);
});

/* ═══ ⑥ 법인 엣지 ═══ */

test('⑥ 엣지가 적지 못하는 자리의 옛 비밀번호 — 공통 계정 · 같은 주소의 줄 여럿 · VM 과 같은 서버로 보이는 줄을 서버마다 알리고, 엣지의 값을 고친 뒤 재검증하면 사라진다 · 회차 메모의 수에는 넣지 않는다', async () => {
  await fresh({ vcE: 'edge-1' }); const at = { own: '10.8.0.1', share: '10.8.0.2', many: '10.8.0.3', none: '10.8.0.4', vm: '10.8.0.5', far: '10.8.0.6' }; await e1.call('net', { set: Object.fromEntries(Object.values(at).map((h) => [h, { acc: { root: OLD } }])) });
  for (const n of ['own', 'share', 'many', 'none']) bm(n, at[n], { vcenterId: 'vcE', agent: 'edge-1', password: '', addrOnly: true }); snap(['vcE', 'vm-5', 'web05', at.vm, 'I-5'], ['vcE', 'vm-6', 'web06', at.far, 'I-6']);
  await e1.call('bm', { rows: [{ name: 'e-own', host: at.own, password: OLD }, { name: 'e-share', host: at.share, password: '', addrOnly: true }, { name: 'e-many-1', host: at.many, password: OLD }, { name: 'e-many-2', host: at.many, password: OLD }, { name: 'WEB05.corp.local', host: at.vm, password: OLD }, { name: 'gateway', host: at.far, password: OLD }] }); await e1.call('share', { password: OLD, hosts: [at.share] });
  const id = (await O.createOp({ campaign: '엣지 자리', kind: 'os', method: 'random', candidates: C, scope: {}, pilotCount: 50, accounts: ROOT }, { by: 'alice' })).id; const keyOf = Object.fromEntries(db.all('SELECT key, ip FROM op_targets WHERE op_id = ?', id).map((r) => [Object.keys(at).find((n) => at[n] === r.ip), r.key]));
  await driveEdges(E, R.startPrecheck(id), [e1]); await plan(id); let [t] = await driveEdges(E, R.startWave(id, { by: 'alice', ackAttention: true }), [e1]); assert.deepEqual(db.all('SELECT DISTINCT state FROM op_targets WHERE op_id = ?', id).map((r) => r.state), ['changed']);
  const codes = (x) => Object.fromEntries(x.credsync.unsaved.map((u) => [Object.keys(keyOf).find((n) => keyOf[n] === u.key), u.code])); assert.deepEqual([codes(t), t.credsync.updated], [{ share: 'shared-cred', many: 'ambiguous', vm: 'other-line' }, 1]);
  const ask = '를 누르세요)'; const three = async () => [await see(id), await notes(id, keyOf.own), await notes(id, keyOf.none), await notes(id, keyOf.far), await notes(id, keyOf.share), await notes(id, keyOf.many), await notes(id, keyOf.vm)];
  const said = [[0, 0, 0, 3, 0, 3], [], [], [], ['법인 엣지가 이 서버에 쓰는 공통 계정의 비밀번호가 바꾼 값과 다름(법인 엣지 edge-1 — 여러 서버가 함께 쓰는 값이라 고치지 않았습니다. 그 엣지의 공통 계정을 고치거나 이 서버에 따로 비밀번호를 넣은 뒤 ‘재검증’ 을 누르세요)'],
    ['법인 엣지에 같은 주소로 등록된 줄이 여럿이고 바꾼 값과 다른 비밀번호가 있음(법인 엣지 edge-1 — 어느 줄이 이 서버인지 정할 수 없어 고치지 않았습니다. 맞는 값을 그 엣지에 직접 넣은 뒤 ‘재검증’ 을 누르세요)'],
    ['법인 엣지에서 같은 서버로 보이는 다른 등록의 비밀번호가 바꾼 값과 다름(법인 엣지 edge-1 — 이 회차는 그 자리를 고치지 않습니다. 같은 서버이면 맞는 값을 그 엣지에 직접 넣은 뒤 ‘재검증’ 을 누르세요)']]; assert.ok(ask); assert.deepEqual(await three(), said); db.run("UPDATE op_targets SET state = 'failed' WHERE op_id = ? AND key = ?", id, keyOf.share); assert.deepEqual([...(await U.unsavedOf(await O.opRow(id))).get(keyOf.share).look], ['root'], '일부 계정만 바뀐 서버도 재검증이 다시 묻는다'); db.run("UPDATE op_targets SET state = 'changed' WHERE op_id = ? AND key = ?", id, keyOf.share);
  assert.equal((await O.opRow(id)).note, '법인 엣지 ‘edge-1’ 저장 계정 — 갱신 1, 건너뜀 3(엣지 등록부에 그 서버가 없음 3)', '서버마다 말한 것은 수에 넣지 않는다');
  age(HOUR); [t] = await driveEdges(E, R.startVerify(id, { re: true }), [e1]); assert.deepEqual(codes(t), { share: 'shared-cred', many: 'ambiguous', vm: 'other-line' }); assert.deepEqual(await three(), said, '재검증해도 엣지의 값은 그대로다'); assert.deepEqual(Object.values(t.over).flatMap((v) => Object.values(v)).filter((v) => v.includes('')), [], '적지 못한 것이 아니다 — 비었거나 못 읽는 값을 덮어도 된다고 하지 않는다');
  const { acc } = await e1.call('acc'); await e1.call('share', { password: acc[at.share].root }); for (const n of ['many', 'vm']) await e1.call('fix', { host: at[n], set: { password: acc[at[n]].root } }); age(HOUR); [t] = await driveEdges(E, R.startVerify(id, { re: true }), [e1]); assert.deepEqual([t.credsync.unsaved, await see(id)], [[], NONE]);
});

test('⑥ 엣지의 알림은 중앙이 물었을 때만 — 묻지 않는 옛 중앙에는 예전처럼 수로 답한다 · 자기 자리의 실패가 먼저이고 한 계정에 하나만 · 방금 적은 값까지 보고 말한다', async () => {
  await fresh(); const mk = (n, o) => bm(n, '10.7.2.1', o); const target = { key: 'bm:c-1', host: '10.7.2.1', port: 22, channel: 'ssh', family: 'linux' }; const call = (o = {}) => CS.syncEdgeStored({ mode: 'change', enabled: true, others: true, targets: [target], results: [{ key: 'bm:c-1', state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }], secrets: { 'bm:c-1': { plan: { root: NEW } } }, ...o }); const short = (r) => [r.updated, r.skipped, r.reasons, r.unsaved.map((u) => u.code)];
  const a = mk('a'); const b = mk('b'); assert.deepEqual(short(await call({ others: false })), [0, 1, { ambiguous: 1 }, []]); assert.deepEqual(short(await call()), [0, 1, { ambiguous: 1 }, ['ambiguous']]); for (const k of [a, b]) edit(k, { password: NEW }); assert.deepEqual(short(await call()), [0, 1, { ambiguous: 1 }, []], '줄이 여럿이어도 모두 바꾼 값이면 할 일이 없다'); const both2 = shared(); edit(b, { password: '', credRef: both2, bindApproved: true }); assert.equal(raw(b).credRef, both2, '전제'); assert.deepEqual(short(await call()), [0, 1, { ambiguous: 1 }, ['ambiguous']], '어느 줄이 이 서버인지부터 정해야 한다'); drop(b);
  edit(a, { password: OLD }); assert.deepEqual([short(await call()), raw(a).password], [[1, 0, {}, []], NEW], '이 엣지가 적은 자리는 말하지 않는다'); edit(a, { password: OLD });
  const mv = fs.renameSync; const F = path.join(B.tmp, 'bm-storage.json'); const mute = console.warn; const mute2 = console.error; console.warn = () => {}; console.error = () => {}; fs.renameSync = (x, y) => { if (y === F) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(x, y); }; let r; try { r = await call(); } finally { fs.renameSync = mv; console.warn = mute; console.error = mute2; } assert.deepEqual([r.failed, r.unsaved.length], [1, 1], '적지 못한 것 하나만');
  // 물려받는 계정(이 엣지의 법인 지정)
  drop(a); const acc = shared(); assert.ok(ST.setAssign('vc1', 'all', { account: acc, auth: '' }, { by: 'a' }).ok); const i = mk('i', { password: '', addrOnly: true }); assert.ok(Reg.setBmServerInherit(i.slice(3), { on: true }).ok); assert.deepEqual(short(await call()), [0, 1, { inherit: 1 }, ['inherit']]); assert.ok(ST.setAssign('vc1', 'all', null, { by: 'a' }).ok); drop(i);
  // VM — 이름은 중앙이 준 것으로 견준다(없으면 말하지 않는다 — 옛 중앙)
  mk('web05'); const v = { key: 'vm:vc1:vm-5', vcenterId: 'vc1', host: '10.7.2.1', port: 0, channel: 'guest', family: 'linux' }; const vm = (o) => call({ targets: [{ ...v, ...o }], results: [{ key: v.key, state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }], secrets: { [v.key]: { plan: { root: NEW } } } }); assert.deepEqual(short(await vm({ names: ['Web05'] }))[3], ['other-line']); assert.deepEqual(short(await vm({}))[3], []); assert.deepEqual(short(await vm({ names: ['web06'] }))[3], []); assert.deepEqual(short(await vm({ names: ['Web05'], family: 'windows' }))[3], []);
  assert.deepEqual((await vm({ names: ['Web05'] })).unsaved, [{ key: v.key, account: 'root', code: 'other-line' }], '값도 지문도 싣지 않는다');
  G.saveGpuGuestSettings({ vcenters: { vc1: { vms: { 'vc1:vm-5': { username: 'root', password: OLD } } } } }); const GF = path.join(B.tmp, 'gpu-guest.json'); console.warn = () => {}; console.error = () => {}; fs.renameSync = (x, y) => { if (y === GF) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(x, y); }; let both; try { both = await vm({ names: ['Web05'] }); } finally { fs.renameSync = mv; console.warn = mute; console.error = mute2; } assert.deepEqual(both.unsaved.map((u) => [u.account, u.code]), [['root', 'write-failed']], '적지 못한 것이 먼저다 — 다른 자리의 말로 덮으면 다시 저장할 길이 없다'); assert.deepEqual(short(await vm({ names: ['Web05'] })).slice(0, 1), [1]);
});

test('⑥ 회신 정제와 합계 — 서버마다 알려 온 것은 회차 메모의 수에서 빼고(모자라면 남은 만큼), 알려 오지 않는 옛 엣지의 수는 그대로다', () => {
  const at = (n) => ({ key: `bm:${n}`, account: 'root' }); const cs = S.sanitizeEdgeCredSync({ updated: 1, skipped: 5, failed: 1, reasons: { 'shared-cred': 3, ambiguous: 1, 'not-found': 1, 'write-failed': 1 }, unsaved: [{ ...at(1), code: 'shared-cred' }, { ...at(2), code: 'shared-cred' }, { ...at(3), code: 'ambiguous' }, { ...at(4), code: 'other-line' }, { ...at(5), code: 'write-failed' }] }); assert.deepEqual(cs.unsaved.map((u) => u.code), ['shared-cred', 'shared-cred', 'ambiguous', 'other-line', 'write-failed']);
  assert.deepEqual(S.addCredSync(null, cs), { updated: 1, skipped: 2, failed: 0, reasons: { 'shared-cred': 1, 'not-found': 1 } }); const { unsaved, ...old } = cs; assert.equal(unsaved.length, 5); assert.deepEqual(S.addCredSync(null, old), { updated: 1, skipped: 5, failed: 1, reasons: { 'shared-cred': 3, ambiguous: 1, 'not-found': 1, 'write-failed': 1 } });
  assert.equal(S.addCredSync(null, { ...cs, skipped: 0 }).skipped, 0, '수가 어긋난 회신에도 음수가 되지 않는다'); assert.equal(S.credSyncNote(S.addCredSync(null, S.sanitizeEdgeCredSync({ updated: 0, skipped: 1, failed: 0, reasons: { inherit: 1 }, unsaved: [{ ...at(1), code: 'inherit' }] })), 'e'), '', '모두 서버마다 말했다');
  for (const code of ['shared-cred', 'inherit', 'ambiguous', 'edge-plain']) assert.equal(S.addCredSync(null, { updated: 0, skipped: 1, failed: 0, reasons: { [code]: 1 }, unsaved: [{ ...at(1), code }] }).skipped, 0, code); assert.equal(S.addCredSync(null, { updated: 0, skipped: 1, failed: 1, reasons: { 'write-failed': 1, 'not-found': 1 }, unsaved: [{ ...at(1), code: 'write-failed' }] }).skipped, 1, '실패는 건너뜀이 아니다');
});

/* ═══ ⑦ 비용 ═══ */

test('⑦ 아직 한 대도 확정하지 않은 회차는 짝을 찾지 않는다 · 확정한 것이 있어도 조각마다 한 번이다(서버 수만큼 묻지 않는다)', async () => {
  await fresh(); const keys = Array.from({ length: 12 }, (_, i) => { server(`10.7.3.${i + 1}`); return bm(`n${i + 1}`, `10.7.3.${i + 1}`); }); const all = db.all; let n = 0; const count = async (fn) => { n = 0; db.all = (q, ...a) => { if (/\btwins\b/.test(q)) n += 1; return all.call(db, q, ...a); }; try { await fn(); } finally { db.all = all; } return n; };
  const id = await open(keys); await precheck(id); await plan(id); assert.equal(await count(async () => U.unsavedOf(await O.opRow(id))), 0); await wave(id, { ackAttention: true }); assert.equal(await val(keys[0], 'root'), B.servers.get('10.7.3.1').acc.root, '전제'); const many = await count(async () => U.unsavedOf(await O.opRow(id))); assert.ok(many >= 1 && many <= 4, `짝 표를 ${many}번 물었다`);
});

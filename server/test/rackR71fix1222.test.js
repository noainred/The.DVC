// 랙 실장도 71회차(2026-12-22) — 비밀번호 일괄 변경(pwrotate) ↔ 온보딩 이동 보관(moveHold.js) · 주소가 바뀐 항목.
//   R71S-1(main v3.92 부터): 회차가 검증한 새 비밀번호를, 그 사이 주소만 바뀐 항목(저장 비밀번호는 이미 버려졌다)에 저장해 다음 수집이 새 주소로 보냈다 → 회차가 접속한 주소 · 포트와 견준다.
//   R71S-2(병합이 만든 만남): 회차 닫기가 엣지로 옮기는 중(보관)인 서버를 세지 않아 바뀌지 않은 서버가 쓰는 공통 계정을 새 값으로 바꿨다.
//   R71S-3(같다): 회차 도중 보관으로 넘어간 서버의 새 비밀번호가 저장되지 않고 아무 말이 없었다 — 되살리면 옛 비밀번호.
//   R71S-4(R71M-1 고침이 만든 것): 보관 중 사본이 표지 · 대수에서 빠져, 되살린 뒤 '이 서버만 따로 바꾼 값' 이라는 틀린 안내와 함께 옛 비밀번호로 남았다.
//   R71L-1 · 2 는 위 R71S-2 · 3 과 같은 결함이다(원장 갈래가 따로 찾았다).
//   R71L-3(70회차 R70M-2 의 OS 쪽 — 7b 부터): 이름 · 태그 · iDRAC 주소가 모두 다른 서버가 OS 주소만 이어받으면 앞 서버의 OS 등록(id · 이력 · 저장 자격)이 그 서버로 바뀌었다(엣지 행이면 보관에서도 지워졌다).
//   R71L-4(같다): 태그는 같고 이름과 OS 주소를 함께 바꾸면 OS 항목이 하나 더 생기고 앞 항목이 말없이 남았다.
//   R71L-5(R71M-1 과 7b 가 만난 것): 공통 계정의 사본 기록 쓰기가 실패해도 적용이 '성공' 이라, 뒤에 그 서버만 바꾼 비밀번호를 다음 적용이 덮었다. 기록도 계정마다 한 번씩 써 계정 200개면 2초 넘게 멈췄다.
//   같은 뿌리(메인): 키 회전이 보관 항목의 키 참조를 옮기지 않고 옛 키를 퇴역시켰다 · 키 폴더 충돌이 보관 항목을 세지 않았다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const { ed25519Key } = await import('./_sshKeyFixtures.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr71-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; delete process.env.CENTRAL_URL;
fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcC', name: 'KR-CENTRAL', host: 'c.invalid' }] }));
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const IDR = await import(`${S}/idrac/registry.js`); const BM = await import(`${S}/bmstor/registry.js`);
const KS = await import(`${S}/bmusage/onboard/keyStore.js`); const REFS = await import(`${S}/bmusage/onboard/refs.js`);
const HOLD = await import(`${S}/bmusage/onboard/moveHold.js`); const ED = await import(`${S}/bmusage/onboard/edgeDeploy.js`);
const O = await import(`${S}/pwrotate/ops.js`); const R = await import(`${S}/pwrotate/runner.js`); const X = await import(`${S}/pwrotate/exec.js`);
const CI = await import(`${S}/pwrotate/chIdrac.js`); const St = await import(`${S}/pwrotate/settings.js`); const Lg = await import(`${S}/pwrotate/ledger.js`);
const C = await import(`${S}/pwrotate/credsync.js`); const { pwDb } = await import(`${S}/pwrotate/db.js`);
St.saveSettings({ ...St.loadSettings(), twoPerson: false, waves: [100], reverifyHours: 0 });
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const HOLD_FILE = path.join(tmp, HOLD.HOLD_FILE_NAME);
const it = (id) => IDR.loadRegistry().find((x) => x.id === id);
const osOf = (id) => BM.listBmServersRaw().find((x) => x.id === id);
const addI = (id, host, o = {}) => { const r = IDR.addServer({ id, name: id, host, username: 'root', password: 'OLD-1', ...o }); assert.equal(r.ok, true, r.reason); return id; };
const addB = (name, host, o = {}) => { const r = BM.saveBmServer({ name, host, username: 'root', password: 'OLD-1', mounts: ['/'], vcenterId: 'vcC', bindApproved: true, ...o }); assert.equal(r.ok, true, r.reason); return r.server.id; };
/** 엣지로 옮기는 중 — 온보딩 적용(onboardRun)이 하는 두 걸음 그대로: 보관에 더하고 등록부에서 뺀다. */
const move = ({ idrac = null, os: o = null }) => {
  const name = idrac ? it(idrac).name : osOf(o).name;
  assert.equal(HOLD.addHold([{ name, corp: 'vcC', agent: 'edge-a', os: o ? osOf(o) : null, idrac: idrac ? it(idrac) : null }], { by: 't' }).ok, true);
  if (idrac) assert.equal(IDR.removeServersBatch([idrac]).ok, true);
  if (o) assert.equal(BM.applyBmServerBatch([], { removeIds: [o] }).ok, true);
  return name;
};
const back = (name) => { const r = HOLD.restoreHeld(name, { ED, BM, IDR }); assert.equal(r.ok, true, JSON.stringify(r)); };
const rowI = (id, host) => ({ key: `idrac:${id}`, channel: 'idrac', host, port: 0 });
const rowB = (id, host, port = 22, o = {}) => ({ key: `bm:${id}`, channel: 'ssh', family: 'linux', host, port, ...o });
/** 회차 하나(단일 비밀번호)를 만들고 주어진 대상이 새 값으로 검증된 것으로 원장에 적는다. */
async function verifiedOp(name, kind, list, value) {
  const rows = list.map((t, i) => ({ key: t.key, kind: kind === 'idrac' ? 'idrac' : 'bm-linux', family: kind === 'idrac' ? 'device' : 'linux', channel: t.channel, noChannel: '', name: `n${i}`, hostName: `n${i}`, ip: t.host, port: t.port, corp: 'vcC', corpName: 'x', vcenterId: 'vcC', exec: 'local', account: 'root' }));
  const op = await O.createOp({ campaign: name, kind, method: 'single', singleScope: 'all', candidates: ['OLD-1'], accounts: { device: 'root', linuxLogin: ['root'] }, pilotCount: 5 }, { by: 'alice', _targets: { rows } });
  for (const t of list.filter((x) => x.ok !== false)) {
    await Lg.planValues(op.id, name, [{ key: t.key, account: 'root', value, name: t.key, ip: '', corp: 'vcC', kind: 'x' }], { by: 'alice' });
    await Lg.markSent(op.id, t.key, 'root'); assert.equal((await Lg.commitVerified(op.id, name, t.key, 'root', {})).ok, true);
  }
  return op.id;
}
const acct = (name, kind, password) => { const r = KS.saveAccount({ name, kind, username: 'root', password }, { by: 't' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account.id; };

const SSH = await import(`${S}/sshaccess/service.js`); const ROUTE = await import(`${S}/routes/api/bmOnboard.js`); const posts = new Map(); ROUTE.registerBmOnboard(new Proxy({}, { get: (_t, m) => (p, ...h) => { if (m === 'post') posts.set(p, h.at(-1)); } }));
const post = (p, body) => new Promise((ok) => { const res = { status() { return this; }, set() { return this; }, json(j) { ok(j); return this; } }; posts.get(p)({ body, user: { username: 'own', role: 'admin' }, headers: {}, ip: '', params: {}, query: {} }, res, () => {}); });

/* ── 실제 회차(대상 → 사전 점검 → 새 값 → 실행 → 검증 → 저장 계정 갱신) — 가짜는 iDRAC HTTP 응답 하나 ── */
const devices = new Map();   // 주소 → 장비 비밀번호
let onPatch = null;   // 실행 도중(첫 장비가 새 값을 받는 순간) 한 번 부를 일 — 실행 전에 바뀐 서버에는 이제 보내지 않는다(74회차)
const J = (status, body) => ({ status, headers: { get: () => '' }, json: async () => body });
X._setChannelsForTest(() => ({ idrac: CI.createIdracChannel({ _fetch: async (url, o) => {
  const u = new URL(url); if (!devices.has(u.hostname)) throw new Error('connect ECONNREFUSED');
  if (u.pathname === '/redfish/v1/' && !o.headers.Authorization) return J(404, {});   // 어느 장비인지 묻는다(77회차) — 이 가짜는 태그를 말하지 않는다
  const [, pw] = Buffer.from(o.headers.Authorization.slice(6), 'base64').toString().split(':'); if (pw !== devices.get(u.hostname)) return J(401, {});
  if (o.method === 'PATCH') { const f = onPatch; onPatch = null; f?.(); devices.set(u.hostname, JSON.parse(o.body).Password); return J(200, {}); }
  if (/Accounts$/.test(u.pathname)) return J(200, { Members: [{ '@odata.id': `${u.pathname}/2` }] });
  if (/Accounts\/2$/.test(u.pathname)) return J(200, { '@odata.id': u.pathname, Id: '2', UserName: 'root', RoleId: 'Administrator', Enabled: true });
  return J(200, { AccountService: { '@odata.id': '/redfish/v1/AccountService' }, Accounts: { '@odata.id': '/redfish/v1/AccountService/Accounts' }, Members: [] });
} }) }));
async function realOp(name, ids, during) {
  const op = await O.createOp({ campaign: name, kind: 'idrac', method: 'random', candidates: ['OLD-1'], accounts: { device: 'root' }, pilotCount: ids.length, scope: { keys: ids.map((i) => `idrac:${i}`) } }, { by: 'alice' });
  let r = await R.startPrecheck(op.id); await r.done; await R.makePlan(op.id, {}, { by: 'alice' }); onPatch = during;
  r = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await r.done;
  const db = await pwDb(); const out = Object.fromEntries(db.all('SELECT * FROM op_targets WHERE op_id = ?', op.id).map((t) => [t.key.slice(6), { ...t, detail: O.publicTarget(t).detail }]));
  await R.closeOp(op.id, {}); return out;
}

const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`); const D = await RUN.defaultOnboardDeps();
const look = async (rows, o) => (await RUN.analyzeUpload(Buffer.from(`${HDR}\r\n${rows.map(line).join('\r\n')}\r\n`, 'utf8'), { ctx: ctxOf(o) })).rows;
const put = async (rows) => { const r = await look(rows); const a = RUN.applyOnboard(r, { D, by: 'x' }); assert.equal(a.ok, true, JSON.stringify(a)); return r; };

test('R71S-1 · R71S-3 실제 회차 — 도는 사이 주소가 바뀐 항목에는 새 비밀번호를 저장하지 않고 말한다 · 엣지로 옮기는 중이 된 항목은 보관에 저장하고 말한다 · 그대로인 항목은 예전대로', async () => {
  for (const [id, h] of [['r1', '10.90.1.1'], ['r2', '10.90.1.2'], ['r3', '10.90.1.3']]) { addI(id, `https://${h}`); devices.set(h, 'OLD-1'); }
  const out = await realOp('실제 회차', ['r1', 'r2', 'r3'], () => { assert.deepEqual(IDR.updateServer('r1', { host: 'https://10.66.6.6' }).droppedSecrets, ['password']); move({ idrac: 'r2' }); });
  assert.deepEqual(['r1', 'r2', 'r3'].map((i) => out[i].state), ['changed', 'changed', 'changed']);
  assert.match(out.r1.detail, /저장 계정 갱신 안 함\(iDRAC 계정 — 회차를 만든 뒤 접속 주소나 장비가 바뀐 항목/); assert.ok(!it('r1').password); assert.equal(IDR.isIdracPollTarget(it('r1')), false, '새 주소로 아무 비밀번호도 보내지 않는다');
  assert.match(out.r2.detail, /엣지로 옮기는 중 — 보관한 중앙 항목만 갱신, 엣지의 저장 값은 그대로\(iDRAC 계정\)/); back('r2'); assert.equal(it('r2').password, devices.get('10.90.1.2'));
  assert.equal(out.r3.detail, '저장 계정 갱신(iDRAC 계정)'); assert.equal(it('r3').password, devices.get('10.90.1.3')); assert.notEqual(it('r3').password, 'OLD-1');
});

test('R71S-1 무엇이 다른 곳인가 — 포트 · 스킴 · 주소(겉모양은 아니다) · 접속한 주소를 모르면 저장하지 않는다 · 판정과 저장 사이에 바뀔 틈이 없다 · 주소와 함께 아무 비밀번호를 넣어도', async () => {
  addI('p1', 'https://10.91.1.1'); const go = (host) => C.syncStored(rowI('p1', host), 'root', 'NEW-9'); const same = async (h) => { IDR.updateServer('p1', { password: 'OLD-1' }); return (await go(h)).updated; };
  for (const h of ['https://10.91.1.1', 'https://10.91.1.1/', 'https://10.91.1.1:443', 'HTTPS://10.91.1.1/redfish']) assert.deepEqual(await same(h), ['idrac'], h);
  for (const h of ['https://10.91.1.1:8443', 'http://10.91.1.1', 'https://10.91.1.2', '10.91.1.1', '', undefined]) { const r = await go(h); assert.deepEqual([r.updated, r.skipped.map((x) => x.code)], [[], ['endpoint-moved']], String(h)); }
  // 부르는 순간과 저장 사이에 바뀐 주소
  IDR.updateServer('p1', { password: 'OLD-1' }); const p = go('https://10.91.1.1'); IDR.updateServer('p1', { host: 'https://10.66.6.7' }); assert.deepEqual((await p).skipped.map((x) => x.code), ['endpoint-moved']); assert.ok(!it('p1').password);
  assert.deepEqual((await C.syncStored(rowI('none', 'https://10.91.1.1'), 'root', 'N')), { updated: [], failed: [], skipped: [] }, '지워진 항목은 예전대로 메모 없이'); assert.deepEqual((await C.syncStored(rowI('p1', 'https://10.66.6.7'), 'admin', 'N')).skipped, []);
  // OS 서버 — 주소 · SSH 포트 · WinRM 대상의 포트는 견주지 않는다
  const b = addB('b1', '10.91.2.1'); const bm = (h, port, o) => C.syncStored(rowB(b, h, port, o), 'root', 'NEW-9');
  assert.deepEqual((await bm('10.91.2.1', 22)).updated, ['bmstor']); assert.deepEqual((await bm('10.91.2.1', 0)).updated, ['bmstor'], '포트를 모르면 22'); assert.deepEqual((await bm('10.91.2.1', 5986, { channel: 'winrm', family: 'windows' })).updated, ['bmstor']);
  assert.deepEqual((await bm('10.91.2.1', 2222)).skipped.map((x) => x.code), ['endpoint-moved']);
  assert.equal(BM.saveBmServer({ ...osOf(b), host: '10.66.6.8', password: 'zzz' }).ok, true); assert.deepEqual((await bm('10.91.2.1', 22)).skipped.map((x) => x.code), ['endpoint-moved']); assert.equal(osOf(b).password, 'zzz');
  // 엣지는 자기 등록부에서 회차의 주소로 찾는다 — 스킴을 적지 않은 옛 중앙 항목도 예전 그대로 찾는다(중앙의 접속처 판정을 걸지 않는다)
  addI('p2', 'https://10.91.1.5'); assert.deepEqual((await C.syncStored({ key: 'idrac:central', channel: 'idrac', host: '10.91.1.5', port: 0 }, 'root', 'NEW-9', { match: 'host' })).updated, ['idrac']); assert.equal(it('p2').password, 'NEW-9');
});

test('R71S-3 옮기는 중인 OS 서버 — 자기 비밀번호는 보관에 저장 · 공통 계정을 쓰면 건드리지 않고 말한다 · 주소가 다르면 저장하지 않는다 · 사본 표지는 비밀번호가 바뀔 때만 지운다', async () => {
  const b = addB('h1', '10.92.1.1'); const lin = acct('lin-h', 'os', 'SH-1'); const c = addB('h2', '10.92.1.2', { password: '', credRef: lin }); move({ os: b }); move({ os: c });
  assert.deepEqual(await C.syncStored(rowB(b, '10.92.1.1'), 'root', 'NEW-9'), { updated: ['bmstor-hold'], failed: [], skipped: [] }); assert.equal(fs.readFileSync(HOLD_FILE, 'utf8').includes('NEW-9'), false, '봉인');
  assert.deepEqual((await C.syncStored(rowB(b, '10.92.1.9'), 'root', 'X')).skipped.map((x) => x.code), ['endpoint-moved']); assert.deepEqual((await C.syncStored(rowB(c, '10.92.1.2'), 'root', 'X')).skipped.map((x) => x.code), ['shared-cred']);
  back('h1'); back('h2'); assert.equal(osOf(b).password, 'NEW-9'); assert.equal(osOf(c).credRef, lin); assert.ok(!osOf(c).password);
  addI('m1', 'https://10.92.2.1'); addI('m2', 'https://10.92.2.2'); IDR.markCredCopies({ accountId: 'a_x', set: ['m1', 'm2'] }); move({ idrac: 'm1' }); move({ idrac: 'm2' });
  await C.syncStored(rowI('m1', 'https://10.92.2.1'), 'root', 'OLD-1'); await C.syncStored(rowI('m2', 'https://10.92.2.2'), 'root', 'NEW-9'); back('m1'); back('m2');
  assert.deepEqual([it('m1'), it('m2')].map((x) => [x.password, x.credCopy]), [['OLD-1', 'a_x'], ['NEW-9', undefined]]);
});

test('R71S-2 회차 닫기(OS 공통 계정) — 옮기는 중인 서버도 쓰는 서버다: 검증되지 않았으면 낡음 · 검증됐으면 갱신하되 확인 로그인은 등록부의 서버로 · 주소가 바뀐 서버는 검증된 것이 아니다', async () => {
  const id = acct('lin2', 'os', 'OLD-1'); const s1 = addB('c1', '10.93.1.1', { password: '', credRef: id }); const s2 = addB('c2', '10.93.1.2', { password: '', credRef: id }); const s3 = addB('c3', '10.93.1.3', { password: '', credRef: id }); const win = rowB(s3, '10.93.1.3', 5986, { channel: 'winrm' }); move({ os: s2 });
  const probed = []; const deps = { saveAccountChecked: async ({ input, verifyServerId }) => { probed.push(verifyServerId); return KS.saveAccount(input, { by: 'a' }); } };
  let op = await verifiedOp('닫기 1', 'os', [rowB(s1, '10.93.1.1'), win, { ...rowB(s2, '10.93.1.2'), ok: false }], 'NEW-9');
  assert.deepEqual((await C.syncSharedForOp(op, { _deps: deps })).accounts, { updated: 0, stale: 1, failed: 0 }); assert.equal(KS.accountById(id).password, 'OLD-1'); await R.closeOp(op, {});
  op = await verifiedOp('닫기 2', 'os', [rowB(s1, '10.93.1.99'), win, rowB(s2, '10.93.1.2')], 'NEW-9');
  assert.deepEqual((await C.syncSharedForOp(op, { _deps: deps })).accounts, { updated: 0, stale: 1, failed: 0 }, 's1 은 다른 주소에서 검증됐다'); await R.closeOp(op, {});
  op = await verifiedOp('닫기 3', 'os', [rowB(s1, '10.93.1.1'), win, rowB(s2, '10.93.1.2')], 'NEW-9');
  assert.deepEqual((await C.syncSharedForOp(op, { _deps: deps })).accounts, { updated: 1, stale: 0, failed: 0 }); assert.deepEqual(probed, [s1]); assert.equal(KS.accountById(id).password, 'NEW-9'); await R.closeOp(op, {});
  back('c2'); assert.equal(REFS.resolveOsAuth(osOf(s2), { feature: 'usage' }).password, 'NEW-9');
});

test('R71S-2 회차 닫기(iDRAC 공통 계정 · 스캔 대역) — 옮기는 중인 사본이 검증되지 않았으면 낡음 · 검증됐으면 갱신 · 이 회차가 바꾸지 않은 사본(HPE)의 표지는 보관에 있어도 지운다', async () => {
  const id = acct('ci', 'idrac', 'OLD-1'); addI('k1', 'https://10.94.1.1', { scanRangeId: 'sr1' }); addI('k2', 'https://10.94.1.2', { scanRangeId: 'sr1' }); addI('k3', 'https://10.94.1.3', { vendor: 'hpe' });
  KS.noteAccountCopies(id, ['k1', 'k2', 'k3']); assert.equal(IDR.markCredCopies({ accountId: id, set: ['k1', 'k2', 'k3'] }).changed, 3); move({ idrac: 'k2' }); move({ idrac: 'k3' });
  const saved = []; const range = { id: 'r1', datacenterId: 'dc1', username: 'root', password: 'OLD-1', ranges: ['10.94.1.0/24'] };
  const deps = { scanRanges: { scanRangesLoadError: () => null, listScanRanges: () => [{ id: 'r1' }], getScanRangeRaw: () => ({ ...range }), saveScanRanges: (b) => { saved.push(b.password); return { ok: true }; } }, idrac: { ...IDR, makeScanReplaceScope: () => (s) => s.scanRangeId === 'sr1' } };
  let op = await verifiedOp('장비 닫기 1', 'idrac', [rowI('k1', 'https://10.94.1.1'), { ...rowI('k2', 'https://10.94.1.2'), ok: false }], 'NEW-9'); let r = await C.syncSharedForOp(op, { _deps: deps });
  assert.deepEqual([r.idracAccounts, r.scanRanges], [{ updated: 0, stale: 1, failed: 0 }, { updated: 0, stale: 1, failed: 0 }]); assert.deepEqual([KS.accountById(id).password, saved], ['OLD-1', []]); await R.closeOp(op, {});
  op = await verifiedOp('장비 닫기 2', 'idrac', [rowI('k1', 'https://10.94.1.9'), rowI('k2', 'https://10.94.1.2')], 'NEW-9'); r = await C.syncSharedForOp(op, { _deps: deps });
  assert.deepEqual([r.idracAccounts, r.scanRanges], [{ updated: 0, stale: 1, failed: 0 }, { updated: 0, stale: 1, failed: 0 }], 'k1 은 다른 주소에서 검증됐다'); await R.closeOp(op, {});
  op = await verifiedOp('장비 닫기 3', 'idrac', [rowI('k1', 'https://10.94.1.1'), rowI('k2', 'https://10.94.1.2')], 'NEW-9'); r = await C.syncSharedForOp(op, { _deps: deps });
  assert.deepEqual([r.idracAccounts, r.scanRanges], [{ updated: 1, stale: 0, failed: 0 }, { updated: 1, stale: 0, failed: 0 }]); assert.deepEqual([KS.accountById(id).password, saved], ['NEW-9', ['NEW-9']]); await R.closeOp(op, {});
  back('k2'); back('k3'); assert.deepEqual([it('k1').credCopy, it('k2').credCopy, it('k3').credCopy], [id, id, undefined]);
});

test('R71S-4 공통 iDRAC 계정을 바꾸는 저장 — 옮기는 중인 사본에도 표지를 적고 대수에 센다(되살린 뒤 다시 복사된다) · 따로 바뀐 것은 그대로', async () => {
  const id = acct('ci4', 'idrac', 'OLD-1'); for (const i of [1, 2, 3]) addI(`q${i}`, `https://10.95.1.${i}`); KS.noteAccountCopies(id, ['q1', 'q2', 'q3']); move({ idrac: 'q2' });
  IDR.updateServer('q3', { password: 'OWN' }); move({ idrac: 'q3' }); const input = { id, password: 'NEW-9' };
  assert.equal(REFS.idracAccountIssue(KS.accountById(id), input), null); assert.deepEqual(REFS.markBeforeIdracSave(KS.accountById(id), input), { ok: true, changed: 2 }); assert.equal(KS.saveAccount(input, { by: 't' }).ok, true);
  assert.deepEqual(REFS.idracCopyCounts(id), { copiesStale: 1, copiesMoving: 1, copiesOwn: 1 }); back('q2'); back('q3'); assert.deepEqual([1, 2, 3].map((i) => it(`q${i}`).credCopy), [id, id, undefined]);
  assert.deepEqual([1, 2, 3].map((i) => KS.idracCopyStateOf(KS.accountById(id), it(`q${i}`), true)), ['stale', 'stale', 'own']);
});

test('같은 뿌리 — 키 회전은 옮기는 중인 서버의 키 참조도 옮긴다(되살린 서버가 퇴역한 키를 가리키지 않는다) · 새 키의 폴더가 그 서버를 덮지 않으면 회전하지 않는다', async () => {
  const mk = (name, o = {}) => { const r = KS.addKey({ name, privateKey: ed25519Key().pem, ...o }, { by: 't' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.key.id; };
  const [k1, k2, k3, k4] = [mk('k-old'), mk('k-new'), mk('k-dir'), mk('k-other')]; const q = addB('z3', '10.96.1.3', { password: '', keyRef: k4 }); move({ os: q }); const s = addB('z1', '10.96.1.1', { password: '', keyRef: k1 }); const w = addB('z2', '10.96.1.2', { password: '', keyRef: k1 }); move({ os: s });
  assert.equal(KS.updateKeyPlacement(k3, { folderCorp: 'vcOther' }).ok, true);
  BM.setBmServerKeyRef(w, k2); const no = REFS.rotateKey(k1, k3); assert.deepEqual([no.ok, no.code, no.conflicts?.map((x) => x.name)], [false, 'folder-conflict', ['z1']]);
  const r = await post('/tools/bm-usage/ssh-keys/rotate', { from: k1, to: k2 }); assert.deepEqual([r.ok, r.servers, r.moving], [true, [], 1]);
  const same = fs.statSync(HOLD_FILE).ino; assert.deepEqual(HOLD.editHeld('os', (x) => x), { ok: true, changed: 0 }); assert.equal(fs.statSync(HOLD_FILE).ino, same, '바꿀 것이 없으면 쓰지 않는다');
  back('z1'); back('z3'); assert.deepEqual([osOf(s).keyRef, osOf(q).keyRef], [k2, k4], '다른 키를 쓰던 것은 그대로');
  const r2 = await post('/tools/bm-usage/ssh-keys/rotate', { from: k2, to: k4 }); assert.deepEqual([r2.ok, r2.servers.length, 'moving' in r2], [true, 2, false]);
});

/* ── 온보딩 판정 · 적용 ── */
const CORPS = [{ id: 'vcC', name: 'KR' }, { id: 'vcE', name: 'EDGE' }]; const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,collect_via';
const ctxOf = (o = {}) => RUN.buildOnboardCtx({ D, corps: CORPS, isEdge: false, myCorps: [], edgeOf: (vc) => (vc === 'vcE' ? { agent: 'edge-a', online: true } : null), rttOf: () => null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true, ...o }).ctx;
const ip = (h) => (h ? `https://${h}` : '');
/** [이름, 태그, iDRAC, OS, {법인 · 포트 · 수집 · iDRAC 계정}] → CSV 행 */
const line = ([n, tag, i, o, x = {}]) => `${n},${x.corp || 'KR'},${ip(i)},${i ? x.cred || 'c-idr' : ''},${tag},${o},${o ? x.port ?? '22' : ''},${o ? 'c-os' : ''},${x.via || 'central'}`;
const oss = (h) => BM.listBmServersRaw().filter((x) => x.host.startsWith(h)).map((x) => [x.name, x.host, x.id]); const says = (r, c) => r.warnings.find((w) => w.code === c)?.text || '';

test('R71L-3 OS 주소만 이어받은 다른 서버 — 거부하고 앞 서버의 OS 등록은 그대로 · 엣지로 보내는 행도 · 같은 서버라는 근거(태그 · iDRAC 주소 · 이름)가 있으면 예전대로', async () => {
  acct('c-idr', 'idrac', 'P1'); acct('c-os', 'os', 'O1'); await put([['a1', 'TA1', '10.20.1.1', '10.20.2.1'], ['a2', '', '10.20.1.2', '10.20.2.2'], ['a3', 'TA3', '', '10.20.2.3']]); const was = oss('10.20.'); assert.equal(was.length, 3);
  const no = async (row, o) => { const [r] = await look([row], o); assert.deepEqual([r.action, r.code], ['reject', 'existing-conflict'], JSON.stringify(row)); assert.match(r.reason, /그 OS 주소에 이름이 다른 서버가 iDRAC 과 함께 등록되어 있습니다/); assert.equal(r.reason.includes('a1'), false); };
  await no(['b9', 'TB9', '10.20.1.9', '10.20.2.1']); await no(['b9', '', '10.20.1.9', '10.20.2.1']); await no(['b9', 'TB9', '', '10.20.2.1']); await no(['b9', 'TB9', '10.20.1.9', '10.20.2.2']); await no(['b9', 'TB9', '10.20.1.9', '10.20.2.1', { port: '' }]);
  await put([['e1', 'TE1', '10.21.1.1', '10.21.2.1', { corp: 'EDGE' }]]); await no(['e9', 'TE9', '10.21.1.9', '10.21.2.1', { corp: 'EDGE', via: 'edge' }]); assert.equal(HOLD.holdSummary().some((h) => h.name === 'e9'), false); assert.equal(oss('10.21.')[0][0], 'e1');
  // 이미 등록된 다른 서버(태그로 아는)가 남의 OS 주소를 적어도 — 짝의 태그를 몰라도
  await put([['a4', 'TA4', '10.20.1.4', '']]); await no(['a4x', 'TA4', '', '10.20.2.2']);
  // 근거가 있으면 이름을 바꾸는 것 — 어느 서버인지 말한다
  for (const [row, left] of [[['a1x', 'TA1', '10.20.1.1', '10.20.2.1'], ''], [['a1x', 'TA1', '10.20.1.77', '10.20.2.1'], ''], [['a1x', '', '10.20.1.1', '10.20.2.1'], ''], [['a1x', 'TA1', '', '10.20.2.1'], 'iDRAC ‘a1’'], [['a1x', '', '', '10.20.2.1'], 'iDRAC ‘a1’'], [['a1x', 'TA1', '10.20.1.1', ''], 'OS ‘a1’']]) {
    const [r] = await look([row]); assert.deepEqual([r.action, r.changes.includes('name')], ['update', true], JSON.stringify(row)); assert.match(says(r, 'renames'), /: ‘a1’$/); assert.equal(says(r, 'pair-left').split(': ')[1] || '', left, JSON.stringify(row));
  }
  // iDRAC 짝이 없는 OS 등록 · 같은 이름 — 예전대로(같은 이름은 말하지 않는다)
  let [r] = await look([['a3x', 'TB3', '10.20.1.3', '10.20.2.3']]); assert.deepEqual([r.action, says(r, 'renames').endsWith(': ‘a3’')], ['new', true]); [r] = await look([['A1', 'TA1', '10.20.1.1', '10.20.2.1']]); assert.deepEqual([says(r, 'renames'), says(r, 'pair-left')], ['', '']);
  // 다른 법인의 이름만 같은 iDRAC 은 짝이 아니다
  addI('w5', 'https://10.27.1.5', { vcenterId: 'vcE' }); addB('w5', '10.27.2.5'); [r] = await look([['w5x', 'TW5', '10.27.1.9', '10.27.2.5']]); assert.deepEqual([r.action, says(r, 'renames').endsWith(': ‘w5’')], ['new', true]);
  // 볼 수 없는 짝(미귀속 iDRAC): 그 서버의 OS 주소를 다른 서버가 쓰는 행이면 적용 단계가 막는다 · 이름만 바꾸는 행은 막지 않는다(72회차 R72S-3 — 71회차에는 겹치지 않는 행까지 막았다) · 이름을 말하지 않는다
  addI('zz', 'https://10.22.1.1', { name: 'a5', vcenterId: '' }); addB('a5', '10.22.2.5'); const sc = { fullScope: false, canView: (c) => c === 'vcC', canWrite: (c) => c === 'vcC' };
  [r] = await look([['a5x', '', '', '10.22.2.5']], sc); assert.deepEqual([r.action, r.plan.hidden, says(r, 'pair-left')], ['update', false, '']); [r] = await look([['b5', 'TB5', '10.22.1.5', '10.22.2.5']], sc); assert.deepEqual([r.plan.hidden, says(r, 'pair-left')], [true, '']); assert.deepEqual(oss('10.20.'), was);
});

test('R71L-4 태그 · iDRAC 주소로 이어진 서버의 이름과 OS 주소를 함께 바꾸면 앞 이름의 OS 항목을 고친다(하나 더 만들지 않는다) · 두 이름의 OS 항목이 이미 있으면 거부 · 엣지는 손으로 둔 항목을 건드리지 않는다', async () => {
  await put([['d1', 'TD1', '10.23.1.1', '10.23.2.1'], ['d2', 'TD2', '10.23.1.2', '10.23.2.2']]); const id = oss('10.23.2.1')[0][2];
  let [r] = await put([['d1n', 'TD1', '10.23.1.1', '10.23.2.7']]); assert.deepEqual([r.action, r.changes, says(r, 'renames').endsWith(': ‘d1’'), !!says(r, 'address-moved')], ['update', ['name', 'os_host'], true, true]); assert.deepEqual(oss('10.23.'), [['d1n', '10.23.2.7', id], oss('10.23.2.2')[0]]);
  [r] = await look([['d1n', 'TD1', '10.23.1.1', '10.23.2.7']]); assert.equal(r.action, 'unchanged');
  addB('d2n', '10.23.2.8'); [r] = await look([['d2n', 'TD2', '10.23.1.2', '10.23.2.9']]); assert.deepEqual([r.action, r.code, /OS 계정 등록부/.test(r.reason)], ['reject', 'existing-conflict', true]);
  [r] = await look([['d2n', 'TD2', '10.23.1.2', '']]); assert.deepEqual([r.action, says(r, 'pair-left').endsWith(': OS ‘d2’')], ['update', true], 'OS 칸을 비운 행은 OS 등록을 대조하지 않는다');
  // 다른 법인의 같은 이름은 이 서버의 짝이 아니다
  addI('d5', 'https://10.23.1.5', { serviceTag: 'TD5', vcenterId: 'vcC' }); addB('d5', '10.23.3.5', { vcenterId: 'vcE' }); [r] = await look([['d5n', 'TD5', '10.23.1.5', '10.23.2.5']]); assert.deepEqual([r.action, says(r, 'renames').endsWith(': ‘d5’')], ['new', true]); assert.equal(r.plan.os.id, '');
  // 엣지 — 이 배포가 만든 항목이 아니면 두고 새로 만든다
  const hand = ctxOf({ isEdge: true, myCorps: ['vcC'] }); const { analyzeOnboardRows } = await import(`${S}/bmusage/onboard/importAnalyze.js`); const cells = { name: 'd2x', corp: 'vcC', idrac_host: 'https://10.23.1.2', idrac_cred: 'c-idr', service_tag: 'TD2', os_host: '10.23.2.6', os_port: '22', os_cred: 'c-os', collect_via: 'edge' };
  const edge = (can) => analyzeOnboardRows([{ line: 2, cells, flags: {} }], { ...hand, canUpdateExisting: can }).rows[0].plan.os.id; assert.equal(edge(() => true), oss('10.23.2.2')[0][2]); assert.equal(edge((_e, part) => part === 'idrac'), '');
});

test('파일 안 중복(dup-os)은 등록부와 엇갈려 거부된 행도 센다 — 같은 파일을 두 번 올려도 결과가 같다 · 포트를 비운 행 · 틀린 포트는 예전대로', async () => {
  await put([['f1', 'TF1', '10.24.1.1', '10.24.2.1']]); const rows = [['f8', 'TF8', '10.24.1.1', '10.24.2.8'], ['f9', 'TF9', '10.24.1.9', '10.24.2.8']];
  const r = await look(rows); assert.deepEqual(r.map((x) => x.code), ['existing-conflict', 'dup-os']); assert.match(r[1].reason, /\(2행\)/);
  assert.deepEqual((await look([['f8', 'TF8', '10.24.1.8', '10.24.2.8', { port: '' }], ['f9', 'TF9', '10.24.1.9', '10.24.2.8']])).map((x) => x.code), ['', 'dup-os']); assert.deepEqual((await look([['f8', 'TF8', '10.24.1.8', '10.24.2.8', { port: '2222' }], ['f9', 'TF9', '10.24.1.9', '10.24.2.8', { port: '' }]])).map((x) => x.code), ['', '']);
  for (const port of ['abc', '0', '70000']) assert.equal((await look([['f7', 'TF7', '10.24.1.7', '10.24.2.7', { port }]]))[0].action, 'reject', port);
});

test('R71L-5 사본 기록을 쓰지 못하면 적용이 실패로 말한다(등록 · 분류는 마저 한다) · 같은 파일을 다시 적용하면 기록된다 · 계정이 여럿이어도 한 번만 쓴다 · 상한을 넘으면 오래된 것부터 뺀다', async () => {
  const ids = [1, 2, 3].map((i) => acct(`c-n${i}`, 'idrac', `PN${i}`)); const rows = [1, 2, 3, 4].map((i) => [`g${i}`, `TG${i}`, `10.25.1.${i}`, '', { cred: `c-n${(i % 3) + 1}` }]); const real = fs.renameSync; let n = 0; let bad = true;
  fs.renameSync = (a, b) => { if (String(b).endsWith('ssh-keys.json')) { n += 1; if (bad) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); } return real(a, b); };
  try {
    let a = RUN.applyOnboard(await look(rows), { D, by: 'x' }); assert.deepEqual([a.ok, a.partial, a.step, a.applied.idrac], [false, true, 'idrac-copies', 4]); assert.match(a.reason, /등록은 저장했지만 .* 같은 파일을 다시 적용하세요.*ENOSPC/); assert.equal(it('TG1').credCopy, ids[1]); assert.deepEqual(KS.accountById(ids[1]).copies, []);
    bad = false; n = 0; const r = await look(rows); assert.deepEqual(r.map((x) => x.changes), rows.map(() => ['idrac_cred'])); a = RUN.applyOnboard(r, { D, by: 'x' }); assert.equal(a.ok, true); assert.equal(n, 1, '계정 셋 — 쓰기 한 번'); assert.deepEqual(KS.accountById(ids[1]).copies, ['TG1', 'TG4']);
    n = 0; assert.deepEqual(KS.noteAccountCopies(ids[1], ['TG1']), { ok: true, changed: 0, missing: [] }); assert.equal(n, 0, '바뀔 것이 없으면 쓰지 않는다');
  } finally { fs.renameSync = real; }
  // 다른 계정의 사본이 되면 앞 계정에서 빠진다 · 없는 계정은 나머지를 막지 않는다 · 계정이 바뀌지 않은 쪽은 그대로
  assert.deepEqual(KS.noteCopies([[ids[0], ['TG1', 'X', '']], ['a_none', ['Y']]]), { ok: true, changed: 2, missing: ['a_none'] }); assert.deepEqual(ids.map((i) => KS.accountById(i).copies), [['TG3', 'TG1', 'X'], ['TG4'], ['TG2']]); assert.equal(KS.noteAccountCopies('a_none', ['Y']).code, 'not-found'); assert.equal(KS.noteAccountCopies(acct('c-osx', 'os', 'z'), ['Y']).code, 'not-found');
  const many = Array.from({ length: 5000 }, (_, i) => `M${i}`); KS.noteAccountCopies(ids[2], many); const c = KS.accountById(ids[2]).copies; assert.deepEqual([c.length, c[0], c.at(-1)], [5000, 'M0', 'M4999'], '방금 복사한 것이 남는다');
});

test('되살리면서 등록 id 가 바뀐 항목도 그 공통 계정의 사본으로 남는다(따로 바꾼 비밀번호를 다음 적용이 덮지 않는다)', async () => {
  const id = acct('c-re', 'idrac', 'PR'); await put([['h1', 'TH1', '10.26.1.1', '', { cred: 'c-re' }]]); IDR.updateServer('TH1', { password: 'OWN' }); move({ idrac: 'TH1' });
  addI('TH1', 'https://10.26.1.9', { name: 'other', serviceTag: 'ZZ1' }); back('h1'); const h = IDR.loadRegistry().find((x) => x.name === 'h1'); assert.deepEqual([h.id, h.password], ['TH1-2', 'OWN']); assert.deepEqual(KS.accountById(id).copies, ['TH1-2'], '73회차: 앞 id 는 이제 다른 서버의 것이라 기록에서 뺀다');
  const [r] = await look([['h1', 'TH1', '10.26.1.1', '', { cred: 'c-re' }]]); assert.deepEqual([r.action, !!says(r, 'idrac-cred-own')], ['unchanged', true]);
});

// 읽기 오류 뒤 30초 동안 다시 읽지 않는다(jsonFileRead) — 이 파일의 마지막 시험으로 둔다
test('보관 파일을 못 읽으면 — 없는 것으로 보지 않는다: 저장 실패로 남기고 · 공통 계정은 갱신 · 저장하지 않고 · 회전하지 않는다', async () => {
  const id = acct('ci9', 'idrac', 'OLD-1'); const e1 = addI('e1', 'https://10.97.1.1'); KS.noteAccountCopies(id, [e1]); const lin = acct('lin9', 'os', 'OLD-1'); const b = addB('e2', '10.97.1.2', { password: '', credRef: lin });
  const op = await verifiedOp('못 읽음', 'idrac', [rowI(e1, 'https://10.97.1.1')], 'NEW-9'); const opB = await verifiedOp('못 읽음 OS', 'os', [rowB(b, '10.97.1.2')], 'NEW-9'); const keys = KS.listKeysRaw().filter((k) => k.status === 'active').map((k) => k.id);
  fs.rmSync(HOLD_FILE, { force: true }); fs.mkdirSync(HOLD_FILE); HOLD._resetMoveHoldForTest();
  assert.deepEqual((await C.syncStored(rowI('gone', 'https://10.97.1.9'), 'root', 'N')).failed.map((x) => x.code), ['registry-unreadable']); assert.deepEqual((await C.syncStored(rowB('gone', '10.97.1.9'), 'root', 'N')).failed.map((x) => x.code), ['registry-unreadable']);
  assert.deepEqual((await C.syncStored(rowI(e1, 'https://10.97.1.1'), 'root', 'OLD-1')).updated, ['idrac'], '등록부에 있는 항목은 보관과 상관없다');
  for (const o of [op, opB]) { const r = await C.syncSharedForOp(o, { _deps: { saveAccountChecked: async () => { throw new Error('부르면 안 된다'); } } }); assert.deepEqual([r.errors.includes('registry-unreadable'), r.idracAccounts.updated, r.accounts.updated], [true, 0, 0]); }
  assert.deepEqual([KS.accountById(id).password, KS.accountById(lin).password], ['OLD-1', 'OLD-1']);
  const w = REFS.idracAccountIssue(KS.accountById(id), { id, password: 'N' }); assert.deepEqual([w.code, w.status], ['registry-unreadable', 503]); assert.match(w.reason, /보관\(bm-onboard-hold\.json\)을 읽지 못해/); assert.equal(REFS.markBeforeIdracSave(KS.accountById(id), { id, password: 'N' }).ok, false); assert.equal(it(e1).credCopy, undefined, '반만 적지 않는다');
  const rk = REFS.rotateKey(keys[0], keys[1]); assert.deepEqual([rk.ok, rk.code, rk.status], [false, 'usage-unknown', 503]); assert.match(rk.reason, /보관/); const kp = SSH.setKeyPlacement({ keyId: keys[0], folderCorp: '' }); assert.deepEqual([kp.code, /보관\(bm-onboard-hold\.json\)을 읽지 못해/.test(kp.reason)], ['usage-unknown', true]); assert.equal(HOLD.editHeld('os', () => null).code, 'registry-unreadable');
});

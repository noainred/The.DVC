/**
 * 서버 접속 — ‘이 서버만의 비밀번호’ 와 공통 계정을 바꾸는 길이 겹칠 때(점검에서 재현한 것의 회귀).
 *   ① 되돌리기는 확인한 그 공통 비밀번호가 **지금도** 이 서버의 것일 때만 줄을 지운다 ② 일괄 변경이 바꾸는 중인 서버의 계정은 고르지도 승인하지도 않는다
 *   ③ 화면의 로그인 이름은 실제로 보내는 이름이다 ④ 로그인 이름이 같은 다른 계정으로 옮기면 잠드는 비밀번호가 있는 서버를 저장 전에 말한다.
 * 실제 등록부 · 키 저장소 · 상태 파일 · 실제 ssh2 가짜 sshd(주소마다 하나 — 보낸 비밀번호를 센다) · 실제 api 라우터(설정 소유자 + OTP).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sshsplitfix-')); Object.assign(process.env, { CONFIG_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'live', SETTINGS_OWNERS: 'own', SSRF_ALLOW_LOOPBACK: 'true', SSH_HOSTKEY_POLICY: 'observe' }); delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const { generateSecret, generateToken } = await import('../src/auth/totp.js'); const SECRET = generateSecret();
fs.writeFileSync(path.join(DIR, 'users.json'), JSON.stringify({ users: [{ username: 'own', role: 'admin', totpEnabled: true, totpSecret: SECRET }] }));
(await import('../src/security/secretVault.js')).saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const ssh2 = (await import('ssh2')).default; const { ed25519Key } = await import('./_sshKeyFixtures.js');
const [KS, REFS, BM, ST, SVC] = await Promise.all(['bmusage/onboard/keyStore', 'bmusage/onboard/refs', 'bmstor/registry', 'sshaccess/state', 'sshaccess/service'].map((n) => import(`../src/${n}.js`)));
const { holdServers, splitBefore } = await import('../src/pwrotate/splitShared.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { store } = await import('../src/store.js');
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }] };

let n = 0; const box = new Map(); let seen = []; let during = null; const sshds = []; const label = new Map();
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const sshd = (ip) => new Promise((ok) => { const srv = new ssh2.Server({ hostKeys: [privateKey] }, (c) => { c.on('error', () => {});
  c.on('authentication', async (x) => { if (x.method === 'publickey') { if (x.signature) seen.push(`${x.username} 키`); return x.accept(); } if (x.method !== 'password') return x.reject(['password', 'publickey']); seen.push(`${x.username} ${label.get(x.password) || '?'}`); const h = during; during = null; if (h) await h(); return box.get(ip) === x.password ? x.accept() : x.reject(['password']); });
  c.on('ready', () => c.on('session', (o) => o().on('exec', (g, _r, info) => { const s = g(); s.write(info.command.startsWith('uname') ? 'Linux\n' : 'ok\n'); s.exit(0); s.end(); }))); }); srv.listen(0, ip, () => { sshds.push(srv); ok(srv); }); });
test.after(() => { for (const s of sshds) s.close(); });
/** 공통 계정 — 비밀번호의 별명은 그 계정의 이름(A · B …)이다. */
const acct = (tag, over = {}) => { n += 1; const password = over.password ?? `Pw#${tag}-${n}`; const r = KS.saveAccount({ name: `${tag}-${n}`, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', ...over, password }, { by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); label.set(password, tag); return { ...r.account, pw: password }; };
const raw = (id) => BM.bmServerRawOf(id); const at = (id) => { const s = raw(id); return addrKey(s.host, s.port, s.username); };
const add = async (acc, over = {}) => { n += 1; const ip = `127.0.4.${n}`; const srv = await sshd(ip); box.set(ip, acc?.pw || 'none'); const r = BM.saveBmServer({ name: `t${n}`, host: ip, port: srv.address().port, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...over }); assert.equal(r.ok, true, JSON.stringify(r)); if (acc) assert.equal(BM.setBmServerCredRef(r.server.id, acc.id, { expectAddr: at(r.server.id) }).ok, true); return r.server.id; };
const line = (id, acc, password = `Own#${id}`, login = 'monitor') => { label.set(password, '전용'); const w = BM.putBmServerSplits([{ sid: id, acct: acc.id, login, password, expectAddr: at(id) }]); assert.equal(w.ok, true, JSON.stringify(w)); box.set(raw(id).host, password); };
const inherit = (id) => assert.equal(BM.setBmServerInherit(id, { on: true, clearOwn: true, by: 'own', expectAddr: at(id) }).ok, true);
const assign = (level, acc) => assert.equal(ST.setAssign('vcA', level, acc ? { account: acc.id, auth: '' } : null, { by: 'own' }).ok, true);
const stopped = (acc) => !!ST.accountStopFor(acc.id, KS.accountSecretVersion(KS.accountById(acc.id)));
const auth = (id) => { const a = REFS.resolveOsAuth(raw(id), { feature: 'bm-storage' }); return a.ok ? `${a.username} ${a.privateKey ? '키' : label.get(a.password)}` : a.code; };
const hold = (id) => holdServers([{ key: `bm:${id}`, host: raw(id).host, port: raw(id).port, channel: 'ssh' }]);
const wipe = () => { for (const lv of ST.ASSIGN_LEVELS) ST.setAssign('vcA', lv, null, { by: 'own' }); for (const s of BM.listBmServers()) BM.removeBmServer(s.id); seen = []; during = null; };
const noSecrets = (r) => { const j = JSON.stringify(r); for (const p of label.keys()) assert.ok(!j.includes(p), '응답에 비밀번호가 없다'); return r; };

/* ── ① 공통 비밀번호로 되돌리기: 지우기 직전의 대조 ───────────────────── */
test('되돌리기 — 확인하는 사이 공통 계정의 비밀번호가 바뀌면 줄을 지우지 않는다(지웠으면 새 공통 비밀번호가 그 서버로 나가 계정 전체가 멈춘다)', async () => {
  const A = acct('A'); const a = await add(A); line(a, A); box.set(raw(a).host, A.pw); const live = raw(a).split; seen = [];
  during = () => { label.set('Pw#A-new', 'A새'); assert.equal(KS.saveAccount({ id: A.id, password: 'Pw#A-new' }, { by: 'own' }).ok, true); };
  const r = noSecrets(await SVC.useSharedPassword({ serverId: a, expectAddr: at(a), by: 'own' }));
  assert.deepEqual([r.ok, r.code, r.status, r.test.ok], [false, 'changed', 409, true]); assert.match(r.reason, /^확인하는 사이 공통 계정의 비밀번호나 이 서버의 계정이 바뀌었습니다 — 다시 누르세요/);
  assert.deepEqual(seen, ['monitor A'], '한 번만'); assert.deepEqual(raw(a).split, live, '줄은 그대로'); assert.equal(auth(a), 'monitor 전용'); assert.equal(stopped(A), false);
  // 같은 값을 다시 넣어도 새 판이다 — 확인한 판이 아니다
  during = () => { assert.equal(KS.saveAccount({ id: A.id, password: 'Pw#A-new' }, { by: 'own' }).ok, true); }; box.set(raw(a).host, 'Pw#A-new'); assert.equal((await SVC.useSharedPassword({ serverId: a, expectAddr: at(a) })).code, 'changed'); assert.ok(raw(a).split);
  // 아무것도 바뀌지 않으면 그대로 지운다(대조)
  assert.equal((await SVC.useSharedPassword({ serverId: a, expectAddr: at(a) })).ok, true); assert.equal(raw(a).split, undefined);
  // 넣은 시각을 모르는 옛 비밀번호(판 0)도 되돌릴 수 있다 — ‘판을 모름’ 이 아니다
  const f = path.join(DIR, 'ssh-keys.json'); const j = JSON.parse(fs.readFileSync(f, 'utf8')); delete j.accounts.find((x) => x.id === A.id).pwSetAt; fs.writeFileSync(f, JSON.stringify(j)); KS._resetKeyStoreForTest(); assert.equal(KS.accountSecretVersion(KS.accountById(A.id)), '0', '전제'); line(a, A); box.set(raw(a).host, 'Pw#A-new');
  const r0 = await SVC.useSharedPassword({ serverId: a, expectAddr: at(a) }); assert.equal(r0.ok, true, JSON.stringify(r0)); assert.equal(raw(a).split, undefined); wipe();
});

test('되돌리기 — 확인하는 사이 이 서버의 계정이 바뀌거나(고르기 · 지정 · 승인 거두기) 로그인 이름이 바뀌면 지우지 않는다', async () => {
  const A = acct('A'); const B = acct('B'); const own = await add(A); const inh = await add(null); assign('linux', A); inherit(inh); assert.equal(auth(inh), 'monitor A');
  for (const [name, id, change] of [
    ['다른 계정을 고름', own, () => assert.equal(BM.setBmServerCredRef(own, B.id, { expectAddr: at(own) }).ok, true)],
    ['지정이 바뀜', inh, () => assign('linux', B)],
    ['지정이 지워짐', inh, () => assign('linux', null)],
    ['승인을 거둠', inh, () => assert.equal(BM.setBmServerInherit(inh, { on: false, expectAddr: at(inh) }).ok, true)],
    ['로그인 이름이 바뀜', own, () => assert.equal(KS.saveAccount({ id: A.id, username: 'monitor2', password: A.pw }, { by: 'own' }).ok, true)],
  ]) {
    KS.saveAccount({ id: A.id, username: 'monitor', password: A.pw }, { by: 'own' }); assign('linux', A); assert.equal(BM.setBmServerCredRef(own, A.id, { expectAddr: at(own) }).ok, true); inherit(inh); line(id, A); box.set(raw(id).host, A.pw); during = change;
    const r = await SVC.useSharedPassword({ serverId: id, expectAddr: at(id), by: 'own' }); assert.deepEqual([r.ok, r.code, r.status], [false, 'changed', 409], name); assert.equal(raw(id).split?.password, `Own#${id}`, `${name} — 줄은 그대로`);
  }
  wipe();
});

/* ── ② 일괄 비밀번호 변경이 바꾸는 중인 서버 ───────────────────────────── */
test('계정 고르기 — 바꾸는 중이면 접속도 쓰기도 하지 않는다 · 로그인하는 사이 시작했으면 지정만 거두고 회차가 둔 줄은 그대로다', async () => {
  const A = acct('A'); const a = await add(null, { username: 'monitor', password: A.pw }); box.set(raw(a).host, A.pw); const before = raw(a); let free = await hold(a); seen = [];
  let r = noSecrets(await SVC.chooseServerAccount({ serverId: a, accountId: A.id, expectAddr: at(a), by: 'own' })); assert.deepEqual([r.ok, r.code, r.status], [false, 'busy', 409]); assert.match(r.reason, /바꾸는 중입니다/); assert.deepEqual(seen, []); assert.deepEqual(raw(a), before); free();
  // 확인 로그인 사이에 회차가 시작했다 — 그 회차는 이 서버를 공통 계정 서버로 보고 줄을 둔다(실제 splitBefore)
  const row = { key: `bm:${a}`, host: raw(a).host, port: raw(a).port, channel: 'ssh', exec: 'local' };
  during = async () => { free = await holdServers([row]); const w = await splitBefore([row], () => ['monitor']); assert.equal(w.ok, true, w.reason); assert.equal(w.ids.size, 1, '전제 — 줄을 두었다'); };
  r = await SVC.chooseServerAccount({ serverId: a, accountId: A.id, expectAddr: at(a), by: 'own' }); free();
  assert.deepEqual([r.ok, r.code, r.status, r.reverted, r.test.ok], [false, 'busy', 409, true, true]); const now = raw(a); assert.equal(now.credRef || '', ''); assert.equal(now.password, A.pw, '서버의 비밀번호는 그대로'); assert.equal(now.split?.acct, A.id, '회차가 둔 줄은 지우지 않는다');
  // 끝난 뒤에는 된다(대조)
  r = await SVC.chooseServerAccount({ serverId: a, accountId: A.id, expectAddr: at(a), by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(raw(a).credRef, A.id); wipe();
});

test('물려받기 승인 — 고른 서버 가운데 한 대라도 바꾸는 중이면 OTP 앞에서도 뒤에서도 거절한다 · 확인 로그인 사이 시작했으면 한 대도 승인하지 않는다', async () => {
  const A = acct('A'); assign('linux', A); const a = await add(null); const b = await add(null); for (const x of [a, b]) box.set(raw(x).host, A.pw);
  const args = (o = {}) => ({ ids: [a, b], expectAddrs: { [a]: at(a), [b]: at(b) }, expectKeys: { [a]: BM.inheritKeyOf(raw(a)), [b]: BM.inheritKeyOf(raw(b)) }, by: 'own', ...o });
  let free = await hold(b); seen = []; for (const dryRun of [true, false]) { const r = await SVC.approveInherit(args({ dryRun })); assert.deepEqual([r.ok, r.code, r.status], [false, 'busy', 409]); } assert.deepEqual(seen, []); free();
  during = async () => { free = await hold(b); }; let r = noSecrets(await SVC.approveInherit(args())); free(); assert.deepEqual([r.ok, r.code], [false, 'busy']); assert.deepEqual([a, b].map((x) => BM.inheritActive(raw(x))), [false, false]);
  r = await SVC.approveInherit(args()); assert.deepEqual([r.ok, r.approved], [true, 2], JSON.stringify(r)); wipe();
});

/* ── ③ 화면의 로그인 이름 ─────────────────────────────────────────────── */
test('서버 목록의 로그인 이름은 실제로 보내는 이름이다 — 나눈 뒤 공통 계정의 이름을 바꾸면 줄의 이름 · 공통 계정의 이름은 다를 때만 따로 싣는다', async () => {
  const A = acct('A'); const a = await add(A); const b = await add(A); line(a, A); const of = async (id) => { const v = await SVC.buildView(); noSecrets(v); return v.servers.find((s) => s.id === id); };
  let s = await of(a); assert.deepEqual([s.loginName, s.username, s.accountLogin], ['monitor', 'monitor', undefined]);
  assert.equal(KS.saveAccount({ id: A.id, username: 'svcmon', password: A.pw }, { by: 'own' }).ok, true);
  s = await of(a); assert.deepEqual([s.loginName, s.username, s.accountLogin, s.split], ['monitor', 'monitor', 'svcmon', 'own']); assert.equal(auth(a), 'monitor 전용', '접속이 쓰는 이름과 같다');
  s = await of(b); assert.deepEqual([s.loginName, s.username, s.accountLogin], ['svcmon', 'svcmon', undefined]); wipe();
});

/* ── ④ 다른 계정으로 옮기면 잠드는 비밀번호 — 저장 전에 말한다 ─────────── */
test('지정 바꾸기 — 로그인 이름이 같은 다른 계정이면 이 서버만의 비밀번호가 있는 서버 수와 이름을 싣고, 확인 후보에서는 뒤로 보내고 표시한다(빼지 않는다)', async () => {
  const A = acct('A'); const B = acct('B'); const C = acct('C', { username: 'svcmon' }); assign('linux', A); const ids = []; for (let i = 0; i < 3; i += 1) { const x = await add(null); inherit(x); ids.push(x); } line(ids[0], A); line(ids[1], A); const [n0, n1] = ids.map((x) => raw(x).name); seen = [];
  const go = (acc, more = {}) => SVC.setAssignment({ corp: 'vcA', level: 'linux', accountId: acc.id, by: 'own', ...more });
  let r = noSecrets(await go(B)); assert.deepEqual([r.code, r.splitOther], ['need-verify', { n: 2, names: [n0, n1] }]); assert.deepEqual(r.candidates.map((c) => [c.id, c.splitOther]), [[ids[2], undefined], [ids[0], true], [ids[1], true]]);
  assert.equal((await go(B, { dryRun: true })).splitOther.n, 2, 'OTP 앞의 판정도 말한다'); assert.deepEqual(seen, []);
  box.set(raw(ids[2]).host, B.pw); r = noSecrets(await go(B, { verifyServerId: ids[2] })); assert.deepEqual([r.ok, r.splitOther], [true, { n: 2, names: [n0, n1] }]); assert.deepEqual(seen, ['monitor B']);
  // 서버 비밀번호를 B 의 것으로 맞춘 뒤 고르는 정상 길은 그대로 된다 · 원래 계정으로 돌아가면 말할 것이 없다(그 줄을 다시 쓴다)
  assign('linux', A); box.set(raw(ids[0]).host, B.pw); assert.equal((await go(B, { verifyServerId: ids[0] })).ok, true); r = await go(A); assert.deepEqual([r.code, r.splitOther, r.candidates.map((c) => c.id)], ['need-verify', undefined, [ids[2]]]);
  // 이름이 다르면 말하지 않는다 — 후보 차례도 예전 그대로 · 200
  assign('linux', A); r = await go(C); assert.deepEqual([r.code, r.splitOther], ['need-verify', undefined]); assert.deepEqual(r.candidates, ids.map((x) => ({ id: x, name: raw(x).name }))); box.set(raw(ids[2]).host, C.pw); r = await go(C, { verifyServerId: ids[2] }); assert.deepEqual([r.ok, 'splitOther' in r], [true, false]);
  wipe();
});

test('지정 바꾸기 — 옮겨 갈 서버가 모두 그런 서버여도 후보로 남는다(확인 없이 저장하지 않는다) · 키로 붙을 계정이면 말하지 않는다 · 확인에 실패해도 수를 싣는다', async () => {
  const A = acct('A'); const B = acct('B'); const k = KS.addKey({ name: 'k-split', privateKey: ed25519Key().pem }, { by: 'own' }); assert.equal(k.ok, true, k.reason); const K = acct('K', { keyRef: k.key.id }); assign('linux', A); const a = await add(null); inherit(a); line(a, A); seen = [];
  const go = (acc, more = {}) => SVC.setAssignment({ corp: 'vcA', level: 'linux', accountId: acc.id, by: 'own', ...more });
  let r = await go(B); assert.deepEqual([r.ok, r.code, r.candidates], [false, 'need-verify', [{ id: a, name: raw(a).name, splitOther: true }]]); assert.equal(ST.assignFor('vcA', 'linux').account, A.id, '저장하지 않았다');
  r = await go(B, { verifyServerId: a }); assert.deepEqual([r.ok, r.code, r.splitOther.n], [false, 'verify-failed', 1]); assert.equal(ST.assignFor('vcA', 'linux').account, A.id);
  r = await go(K); assert.deepEqual([r.code, r.splitOther, r.candidates], ['need-verify', undefined, [{ id: a, name: raw(a).name }]], '키로 붙으면 비밀번호가 나가지 않는다'); assert.equal((await go(K, { auth: 'password' })).splitOther.n, 1, '비밀번호 고정이면 나간다'); wipe();
});

test('지정 지우기 — 위 단계 계정으로 옮겨 가는 서버도 센다', async () => {
  const A = acct('A'); const B = acct('B'); assign('all', B); assign('linux', A); const a = await add(null); const b = await add(null); for (const x of [a, b]) inherit(x); line(a, A);
  let r = await SVC.setAssignment({ corp: 'vcA', level: 'linux', accountId: '', by: 'own' }); assert.deepEqual([r.code, r.splitOther, r.candidates.map((c) => c.id)], ['need-verify', { n: 1, names: [raw(a).name] }, [b, a]]);
  box.set(raw(b).host, B.pw); r = await SVC.setAssignment({ corp: 'vcA', level: 'linux', accountId: '', verifyServerId: b, by: 'own' }); assert.deepEqual([r.ok, r.splitOther.n], [true, 1], JSON.stringify(r)); wipe();
});

test('물려받기 승인 · 계정 고르기 — 같은 말을 싣는다 · 확인 서버를 고르지 않으면 그런 서버가 아닌 서버로 먼저 확인한다 · 서버 목록이 저장 전에 말할 재료를 준다', async () => {
  const A = acct('A'); const B = acct('B'); const C = acct('C', { username: 'svcmon' }); assign('linux', B); const a = await add(A); const b = await add(null); line(a, A); box.set(raw(b).host, B.pw); const args = (o = {}) => ({ ids: [a, b], expectAddrs: { [a]: at(a), [b]: at(b) }, expectKeys: { [a]: BM.inheritKeyOf(raw(a)), [b]: BM.inheritKeyOf(raw(b)) }, clearOwn: true, by: 'own', ...o });
  const lineOther = async (id) => (await SVC.buildView()).servers.find((s) => s.id === id).lineOther; let lo = await lineOther(a); assert.equal(lo.inherit, true); assert.ok(lo.pick.includes(B.id) && !lo.pick.includes(A.id) && !lo.pick.includes(C.id)); assert.equal(await lineOther(b), undefined);
  let r = await SVC.approveInherit(args({ verifyServerId: 'none' })); assert.deepEqual([r.code, r.splitOther, r.candidates], ['need-verify', { n: 1, names: [raw(a).name] }, [{ id: b, name: raw(b).name }, { id: a, name: raw(a).name, splitOther: true }]]);
  seen = []; r = noSecrets(await SVC.approveInherit(args())); assert.deepEqual([r.ok, r.splitOther, r.verified.server], [true, { n: 1, names: [raw(a).name] }, raw(b).name], JSON.stringify(r)); assert.deepEqual(seen, ['monitor B']);
  // 계정 고르기 — 실패해 되돌려도 · 통해도 싣는다. 이름이 다른 계정 · 원래 계정이면 싣지 않는다
  const c = await add(A); line(c, A); const pick = (acc) => SVC.chooseServerAccount({ serverId: c, accountId: acc.id, expectAddr: at(c), by: 'own' }); r = noSecrets(await pick(acct('D'))); assert.deepEqual([r.ok, r.code, r.splitOther], [false, 'test-failed', { n: 1, names: [raw(c).name] }]); assert.equal(raw(c).credRef, A.id);
  const E = acct('E'); box.set(raw(c).host, E.pw); r = await pick(E); assert.deepEqual([r.ok, r.splitOther.n], [true, 1]); box.set(raw(c).host, C.pw); r = await pick(C); assert.deepEqual([r.ok, 'splitOther' in r], [true, false]); box.set(raw(c).host, `Own#${c}`); r = await pick(A); assert.deepEqual([r.ok, 'splitOther' in r], [true, false]); lo = await lineOther(c); assert.equal(lo.pick.includes(E.id), true);
  // 주소가 바뀌어 값을 잃은 줄도 센다 — 그 서버의 비밀번호가 새 계정의 것이 아니라는 표지는 그대로다
  assert.equal(BM.saveBmServer({ ...raw(c), split: undefined, password: '', port: raw(c).port + 1 }).ok, true); assert.deepEqual([raw(c).split.password, raw(c).split.gone], ['', 'moved']); lo = await lineOther(c); assert.deepEqual([lo.pick.includes(E.id), lo.inherit], [true, true]);
  // 엣지 담당 서버는 서버 접속에서 계정을 바꾸지 않으므로 싣지 않는다
  assert.equal(BM.saveBmServer({ ...raw(c), split: undefined, password: '', agent: 'edge-1' }).ok, true); assert.equal(await lineOther(c), undefined); wipe();
});

test('라우트 — 저장 전(OTP 없이)에 409 need-verify 로 splitOther 와 표시된 후보를 주고 · 저장한 뒤 200 에도 싣는다 · 감사에는 대수만', async (t) => {
  const express = (await import('express')).default; const { api: router } = await import('../src/routes/api.js'); const app = express(); app.use(express.json()); app.use((q, _r, next) => { q.user = { username: 'own', role: 'admin', scope: null }; next(); }); app.use('/api', router); const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); t.after(() => srv.close());
  const put = async (body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/settings/ssh-access/assign`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { s: r.status, j: await r.json() }; }; const otp = () => generateToken(SECRET);
  const A = acct('A'); const B = acct('B'); assign('linux', A); const a = await add(null); const b = await add(null); for (const x of [a, b]) inherit(x); line(a, A); box.set(raw(b).host, B.pw); const body = { corp: 'vcA', level: 'linux', accountId: B.id };
  let r = await put(body); assert.deepEqual([r.s, r.j.code, r.j.splitOther, r.j.candidates.map((c) => [c.id, c.splitOther === true])], [409, 'need-verify', { n: 1, names: [raw(a).name] }, [[b, false], [a, true]]]);
  r = await put({ ...body, verifyServerId: b, otp: otp() }); assert.deepEqual([r.s, r.j.ok, r.j.splitOther?.n], [200, true, 1], JSON.stringify(r)); noSecrets(r);
  const { listAuditByActionPrefix } = await import('../src/audit.js'); const rows = await listAuditByActionPrefix(['ssh-access.assign'], { limit: 5 }); const d = typeof rows[0].detail === 'string' ? JSON.parse(rows[0].detail) : rows[0].detail; assert.equal(d.splitOther, 1); assert.ok(!JSON.stringify(rows).includes(raw(a).name)); wipe();
});

test('‘한 대로 다시 확인’ 라우트 — 이 서버만의 비밀번호로 WinRM 에 붙는 서버는 화면이 본 접속처를 넘겨 그 비밀번호로 확인한다(본인 OTP 뒤) · SSH 로 붙는 서버는 예전처럼 409 · 감사가 무엇을 확인했는지 가른다', async (t) => {
  const A = acct('W', { os: 'windows', logon: 'local', username: 'svc' }); assert.equal(ST.setAssign('vcA', 'windows', { account: A.id, auth: '', via: 'winrm', port: 1 }, { by: 'own' }).ok, true); const w = await add(null, { os: 'windows' }); inherit(w); line(w, A, `Own#${w}`, 'svc'); const L = acct('A'); const a = await add(L); line(a, L); seen = [];
  assert.equal((await SVC.verifyAccount({ accountId: L.id, serverId: a, expectAddr: at(a) })).code, 'own-password', 'SSH 로 붙는 서버의 정지는 연결 시험 · 지금 수집이 푼다'); assert.deepEqual(seen, []);
  const express = (await import('express')).default; const { api: router } = await import('../src/routes/api.js'); const app = express(); app.use(express.json()); app.use((q, _r, next) => { q.user = { username: 'own', role: 'admin', scope: null }; next(); }); app.use('/api', router); const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); t.after(() => srv.close());
  const post = async (body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/settings/ssh-access/accounts/${A.id}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { s: r.status, j: await r.json() }; };
  assert.equal((await post({ serverId: w, expectAddr: at(w) })).s, 403, '본인 OTP 가 먼저다');
  const r = await post({ serverId: w, expectAddr: at(w), otp: generateToken(SECRET, { counter: Math.floor(Date.now() / 30_000) + 1 }) }); assert.deepEqual([r.s, r.j.code, r.j.kind, r.j.ownPassword], [409, 'verify-failed', 'connect', true], JSON.stringify(r.j)); noSecrets(r); assert.deepEqual(seen, [], 'SSH 로 붙지 않는다');
  const { listAuditByActionPrefix } = await import('../src/audit.js'); const rows = await listAuditByActionPrefix(['ssh-access.account.verify'], { limit: 5 }); const d = typeof rows[0].detail === 'string' ? JSON.parse(rows[0].detail) : rows[0].detail; assert.deepEqual([d.ok, d.kind, d.ownPassword, d.server], [false, 'connect', true, w]); assert.ok(!JSON.stringify(rows).includes(`Own#${w}`)); wipe();
});

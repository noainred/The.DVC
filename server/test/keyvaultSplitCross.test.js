/**
 * 키볼트 단계 2(한 서버에 계정 둘 — 전용은 일부 기능에만, 나머지는 물려받은 계정)와 **이 서버만의 비밀번호**(등록부 splits) · 접속 방식별 정지 자리가 만나는 곳.
 *   설계 docs/design/key-vault/README.md §11.5 · docs/design/admin-password-rotation/README.md ‘규칙 기록 v3.130’.
 *   · 정지 자리는 넷이다: 전용 · 물려받은 쪽 × SSH · WinRM. 섞이면 거부된 비밀번호가 다시 나가고, 푸는 길이 없는 자리는 사람이 고쳐도 멈춰 있다.
 *   · 저장 갱신 · 시작 전 안내는 두 쪽에 같은 판정(같은 서버인가 · 일부러 적지 않는가)을 쓴다.
 *   · 계정이 바뀌는 저장은 어느 화면에서 하든 같은 말을 하고(splitOther) 일괄 변경이 바꾸는 중인 서버는 건드리지 않는다(busy — 접속 전과 쓰기 직전).
 * 실제 등록부 · 저장소 · 상태 파일 · 실제 주기 수집 · 가짜 WinRM(HTTPS + NTLMv2) · 가짜 sshd(127.0.0.0/8 전부).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvcross-')); Object.assign(process.env, { CONFIG_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'live', SETTINGS_OWNERS: 'own', SSRF_ALLOW_LOOPBACK: 'true', SSH_HOSTKEY_POLICY: 'observe' });
for (const k of ['CENTRAL_URL', 'WINRM_TLS_VERIFY', 'TLS_PEER_POLICY']) delete process.env[k];
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
(await import('../src/security/secretVault.js')).saveSecretsPolicy({ mode: 'encrypted', level: 1 });
fs.writeFileSync(path.join(DIR, 'tls-ca-bundle.pem'), fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'rvI-tls', 'ca.crt'))); (await import('../src/security/tlsTrust.js')).loadCaBundle({ force: true });
const ssh2 = (await import('ssh2')).default; const { ed25519Key } = await import('./_sshKeyFixtures.js'); const { fakeWinrm } = await import('./_fakeWinrm.js');
const [KS, REFS, BM, ST, POLL, RS, CT, SVC, OPS, GO, A, V, C, S, DC] = await Promise.all(['bmusage/onboard/keyStore', 'bmusage/onboard/refs', 'bmstor/registry', 'sshaccess/state', 'bmstor/poller', 'sshaccess/readServer', 'bmusage/onboard/connTest', 'sshaccess/service',
  'keyvault/ops', 'keyvault/groupOps', 'keyvault/accounts', 'keyvault/view', 'pwrotate/credsync', 'pwrotate/splitShared', 'datacenter/store'].map((n) => import(`../src/${n}.js`)));
const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'KR-PUS' }] };
assert.equal(DC.addDatacenter({ id: 'dca', name: 'DCA' }).ok, true); for (const v of ['vcA', 'vcB']) assert.equal(DC.setVcenterDatacenter(v, 'dca').ok, true);

const DF = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000 500 500 50% /\n'; const doors = new Map(); const label = new Map(); let ssh = []; let during = null;   // doors: 주소 → 그 서버가 받는 비밀번호 · 'key' 면 키
const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const conns = new Set();
const sshd = new ssh2.Server({ hostKeys: [pem()] }, (c) => { const ip = String(c._sock?.localAddress || '').replace('::ffff:', ''); conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c)); const ok = (v) => [].concat(doors.get(ip) ?? []).includes(v);
  c.on('authentication', async (x) => { const no = () => x.reject(['password', 'publickey']); if (x.method === 'publickey') { if (x.signature || !ok('key')) ssh.push('키'); return ok('key') ? x.accept() : no(); } if (x.method !== 'password') return no(); ssh.push(`${x.username} ${label.get(x.password) || x.password}`); const h = during; during = null; if (h) await h(); return ok(x.password) ? x.accept() : no(); });
  c.on('ready', () => c.on('session', (o) => o().on('exec', (g) => { const s = g(); s.write(DF); s.exit(0); s.end(); }))); });
await new Promise((r) => { sshd.listen(0, '0.0.0.0', r); }); test.after(() => { for (const c of conns) c.end(); sshd.close(); }); const PORT = sshd.address().port;
const winBox = { 'corp\\svc': 'none' }; const W = await fakeWinrm({ accounts: winBox, stdout: '##WINJSON\r\n{}' }); test.after(() => W.close());

const quiet = async (fn) => { const k = [console.warn, console.error, console.log]; console.warn = console.error = console.log = () => {}; try { return await fn(); } finally { [console.warn, console.error, console.log] = k; } };
const raw = (id) => BM.bmServerRawOf(id); const at = (id) => { const s = raw(id); return addrKey(s.host, s.port, s.username); }; const name = (id) => raw(id).name;
let n = 1; const mk = (over = {}) => { n += 1; const r = BM.saveBmServer({ name: `s${n}`, host: `127.0.2.${n}`, port: PORT, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', addrOnly: true, ...over }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const approve = (id) => { const r = BM.setBmServersInherit([{ id, expectAddr: at(id), expectKey: BM.inheritKeyOf(raw(id)), dc: 'dca' }], { by: 'own' }); assert.equal(r.done.length, 1, JSON.stringify(r)); };
const acc = (o = {}) => { n += 1; const r = KS.saveAccount({ name: `acc-${n}`, kind: 'os', corp: '', os: 'linux', username: 'mon', password: `Sh#${n}`, ...o }, { by: 'own' }); assert.equal(r.ok, true, r.reason); label.set(`Sh#${n}`, `공통${n}`); return { id: r.account.id, pw: o.password || `Sh#${n}`, name: r.account.name }; };
const line = (id, account, login = 'mon', password = `Rn#${id}`) => { const r = BM.putBmServerSplits([{ sid: id, acct: account, login, password, expectAddr: at(id) }], { by: 'rotate' }); assert.equal(r.ok, true, r.reason); label.set(password, '줄'); return password; };
const own = (id, o = {}) => { const r = BM.setBmServerOwn(id, { username: 'cmd', password: 'Own#1', features: ['server-cmd'], ...o }, { expectAddr: at(id) }); assert.equal(r.ok, true, r.reason); label.set(o.password || 'Own#1', '전용'); };
const assign = (account, level = 'linux', o = {}) => assert.equal(ST.setAssign('vcA', level, account ? { account, auth: '', via: '', port: null, ...o } : null, { by: 'own' }).ok, true);
const hold = (id) => S.holdServers([{ key: `bm:${id}`, host: raw(id).host, port: raw(id).port, channel: 'ssh' }]); const item = (id) => ({ id, expectAddr: at(id), expectKey: BM.inheritKeyOf(raw(id)) });
const clean = () => { for (const s of BM.listBmServers()) BM.removeBmServer(s.id); for (const x of ST.listAssign() || []) ST.setAssign(x.corp, x.level, null); for (const x of ST.listAccountStops() || []) ST.clearAccountStop(x.account); for (const a of A.listAccts()) A.dropAcct(a.id); for (const k of A.listKinds()) if (k.custom) A.dropKind(k.key); doors.clear(); ssh = []; during = null; winBox['corp\\svc'] = 'none'; };
const noSecret = (r) => { const j = JSON.stringify(r); for (const p of label.keys()) assert.ok(!j.includes(p), `응답에 비밀번호: ${label.get(p)}`); return r; };

const STOPS = path.join(DIR, 'bmstor-auth-stops.json'); /** 이 서버의 정지 기록 자리(파일에 쓰인 것) — '' 전용 SSH · '#winrm' · '#shared' · '#shared#winrm'. */
const lanes = async (id) => { await wait(260); let all = []; try { all = Object.keys(JSON.parse(fs.readFileSync(STOPS, 'utf8'))); } catch { /* 없음 */ } return all.filter((k) => k.startsWith(id)).map((k) => k.slice(id.length)).sort(); };
const PLAN = { linux: { command: 'echo hi', timeoutMs: 5000 }, windows: { command: 'echo hi', timeoutMs: 5000, winrm: { command: 'powershell', args: [] } } };
/** 서버 정보를 한 번 누른다(물려받은 쪽 · WinRM) → [WinRM 로그인 수, 결과]. */
const press = async (id) => { const before = W.st.auths.length; const r = await quiet(() => RS.readServer(id, { feature: 'server-info', plan: PLAN, by: 'u' })); return [W.st.auths.length - before, r.ok ? 'ok' : r.credCode || r.code]; };
/** 서버 명령의 자격(전용 쪽 · SSH)이 거부됐다고 적는다 / 지금 보내도 되는가. */
const ownDev = (id) => REFS.withResolvedAuth([raw(id)], { feature: 'server-cmd' })[0]; const ownStopped = (id) => !!POLL.bmstorAuthStopFor(ownDev(id), 'server-cmd');
const poll = async (trigger = 'interval') => { ssh = []; const r = await quiet(() => POLL.bmCollectNow(trigger)); return [ssh.join(), r.okCount, r.authStopped]; };
/** Windows 서버 — 공통 계정(키가 함께 있을 수 있음)을 WinRM 으로 물려받고 이 서버만의 비밀번호가 있다 · 서버 명령만 전용 계정(SSH). */
const winServer = ({ withKey = false, o = {} } = {}) => {
  clean(); const k = withKey ? KS.addKey({ name: `k${n += 1}`, privateKey: ed25519Key().pem }, { by: 'own' }) : null; const a = acc({ os: 'windows', logon: 'ad', domain: 'CORP', username: 'svc', ...(k ? { keyRef: k.key.id } : {}) }); assign(a.id, 'windows', { via: 'winrm', port: W.port });
  const id = mk({ host: '127.0.0.1', os: 'windows' }); approve(id); own(id, o); const pw = line(id, a.id, 'CORP\\svc'); assert.ok(BM.inheritActive(raw(id)), '전제 — 나눠 쓰면 승인이 남는다'); return { id, a, pw };
};

test('① 정지 자리 넷은 섞이지 않는다 — 전용 SSH · 물려받은 쪽의 SSH(키) · WinRM(이 서버만의 비밀번호)이 저마다 멈추고, 저마다 자기 자격이 통했을 때 풀린다', async () => {
  const { id, pw } = winServer({ withKey: true }); doors.set('127.0.0.1', []);
  POLL.bmstorNoteManualAuth(ownDev(id), { rejected: true, feature: 'server-cmd' }); assert.deepEqual(await lanes(id), ['']); assert.equal(ownStopped(id), true);
  assert.deepEqual(await press(id), [1, 'auth-rejected'], '전용의 정지가 물려받은 쪽을 막지 않는다'); assert.deepEqual(await press(id), [0, 'server-auth-stopped']); assert.deepEqual(await lanes(id), ['', '#shared#winrm']);
  assert.deepEqual(await poll(), ['키', 0, 0], '물려받은 쪽의 SSH 는 키다 — 두 정지와 무관하게 한 번 나간다'); assert.deepEqual(await poll(), ['', 0, 1]); assert.deepEqual(await lanes(id), ['', '#shared', '#shared#winrm']);
  // 넷째 자리 — 전용 자격을 WinRM 으로 쓰는 접속(지금은 없다 · 생겨도 물려받은 쪽의 기록을 덮지 않는다)
  POLL.bmstorNoteManualAuth({ ...ownDev(id), username: 'x', password: 'Win#own', via: 'winrm' }, { rejected: true, feature: 'server-cmd' }); assert.deepEqual(await lanes(id), ['', '#shared', '#shared#winrm', '#winrm']); POLL.bmstorNoteManualAuth({ ...ownDev(id), username: 'x', password: 'Win#own', via: 'winrm' }, { ok: true, feature: 'server-cmd' });
  assert.deepEqual(await lanes(id), ['', '#shared', '#shared#winrm'], '통한 자격과 같은 기록만 풀린다 — 나머지 셋은 그대로');
  // 자리마다 자기 자격이 통해야 풀린다
  winBox['corp\\svc'] = pw; const r = await quiet(() => SVC.verifyAccount({ accountId: raw(id).split.acct, serverId: id, expectAddr: at(id), by: 'own' })); assert.deepEqual([r.ok, r.resumed, r.ownPassword], [true, true, true], JSON.stringify(r)); assert.deepEqual(await lanes(id), ['', '#shared'], '물려받은 쪽의 WinRM 자리만'); assert.deepEqual(await press(id), [1, 'ok']);
  doors.set('127.0.0.1', ['Own#1']); const t = await quiet(() => CT.testSavedOs(raw(id), { by: 'own' })); assert.equal(t.ok, true, t.reason); assert.deepEqual(await lanes(id), ['#shared'], '전용 비밀번호의 연결 시험은 전용 자리만'); assert.equal(ownStopped(id), false);
  assert.deepEqual(await poll(), ['', 0, 1], '키의 정지는 그대로'); assert.equal((await quiet(() => CT.testSavedOs(raw(id), { shared: true }))).ok, false); doors.set('127.0.0.1', ['key']); assert.deepEqual(await poll('manual'), ['키', 1, 0]); assert.deepEqual(await lanes(id), []);
});

test('② 같은 자격이면 어느 자리의 거부든 다른 자리도 멈추고, 통하면 함께 풀린다 — 다른 자격의 정지는 그대로', async () => {
  // 물려받은 쪽은 비밀번호만 있는 계정(SSH · WinRM 이 같은 비밀번호) · 전용은 다른 비밀번호
  const { id, pw } = winServer(); doors.set('127.0.0.1', []); assert.deepEqual(await press(id), [1, 'auth-rejected']); assert.deepEqual(await poll(), ['', 0, 1], 'WinRM 의 거부가 물려받은 쪽의 SSH 를 멈춘다'); assert.equal(ownStopped(id), false, '전용은 다른 자격이다');
  POLL.bmstorNoteManualAuth(ownDev(id), { rejected: true, feature: 'server-cmd' }); doors.set('127.0.0.1', [pw]); const t = await quiet(() => CT.testSavedOs(raw(id), { by: 'own', shared: true })); assert.equal(t.ok, true, t.reason); assert.deepEqual(await lanes(id), [''], '물려받은 쪽의 두 자리만 풀린다(예전에는 shared 의 성공이 ‘지금 자격이 아님’ 으로 버려졌다)'); assert.equal(ownStopped(id), true);
  // 물려받은 쪽의 비밀번호를 바꿔 넣은 뒤의 거부는 새 자격의 기록이 된다 — 앞 기록에 가려 버려지면 다음 누름이 ‘자격이 바뀜’ 으로 읽고 거부된 새 비밀번호를 또 보낸다
  assert.deepEqual(await press(id), [1, 'auth-rejected']); line(id, raw(id).split.acct, 'CORP\\svc', 'Rn#둘째'); const v = await quiet(() => SVC.verifyAccount({ accountId: raw(id).split.acct, serverId: id, expectAddr: at(id), by: 'own' })); assert.deepEqual([v.ok, v.kind], [false, 'auth-rejected']); assert.match(v.reason, /다시 멈췄습니다/); assert.deepEqual(await press(id), [0, 'server-auth-stopped']); assert.deepEqual(await poll(), ['', 0, 1]);
  // 전용 계정이 물려받은 계정과 같은 이름 · 같은 비밀번호 — 한 번의 거부로 두 쪽이 멈춘다
  const x = winServer({ o: { username: 'CORP\\svc', password: 'Same#1' } }); line(x.id, x.a.id, 'CORP\\svc', 'Same#1'); doors.set('127.0.0.1', []); assert.deepEqual(await press(x.id), [1, 'auth-rejected']); assert.equal(ownStopped(x.id), true, '같은 비밀번호를 전용 쪽이 또 보내지 않는다'); assert.deepEqual(await poll(), ['', 0, 1]);
  winBox['corp\\svc'] = 'Same#1'; assert.equal((await quiet(() => SVC.verifyAccount({ accountId: x.a.id, serverId: x.id, expectAddr: at(x.id), by: 'own' }))).ok, true); assert.deepEqual(await lanes(x.id), []); assert.equal(ownStopped(x.id), false);
});

test('③ 보기(peek)는 기록을 바꾸지 않는다 — 자격이 달라 보여도 지우지 않고, 접속할 때의 판정만 지운다', async () => {
  const { id } = winServer(); doors.set('127.0.0.1', []); await press(id); POLL.bmstorNoteManualAuth(ownDev(id), { rejected: true, feature: 'server-cmd' }); const was = await lanes(id); assert.deepEqual(was, ['', '#shared#winrm']);
  const win = () => REFS.withResolvedAuth([raw(id)], { feature: 'server-info', winrm: true, peek: true })[0]; assert.ok(POLL.bmstorAuthStopPeek(win())); assert.ok(POLL.bmstorAuthStopPeek(REFS.withResolvedAuth([raw(id)], { feature: 'bm-storage', peek: true })[0]), 'SSH 로 보아도 같은 자격의 정지를 말한다');
  assert.equal(POLL.bmstorAuthStopPeek({ ...win(), password: '다른 값' }), null); assert.equal(POLL.bmstorAuthStopPeek({ ...ownDev(id), password: '다른 값' }), null); assert.deepEqual(await lanes(id), was, '보기만 했다');
  own(id, { password: 'Own#2' }); assert.equal(POLL.bmstorAuthStopPeek(ownDev(id)), null, '고친 비밀번호는 막힌 것이 아니다'); assert.deepEqual(await lanes(id), was, '그렇게 보여도 지우는 것은 접속할 때다');
  assert.equal(ownStopped(id), false); assert.deepEqual(await lanes(id), ['#shared#winrm'], '접속할 때의 판정은 바뀐 자격의 기록만 지운다');
  const pw2 = line(id, raw(id).split.acct, 'CORP\\svc', 'Rn#새값'); assert.equal(POLL.bmstorAuthStopPeek(win()), null); assert.deepEqual(await lanes(id), ['#shared#winrm'], '물려받은 쪽도 보기는 지우지 않는다'); winBox['corp\\svc'] = pw2; assert.deepEqual(await press(id), [1, 'ok']); assert.deepEqual(await lanes(id), []);
});

test('④ 키볼트 화면 — WinRM 서버의 정지를 보여 주고(키가 함께 있어도), 접속 시험은 WinRM 으로 붙어 그 정지를 푼다 · SSH 로는 보내지 않는다 · 사용 기록이 남아 ‘미확인’ 이 아니다', async () => {
  for (const withKey of [false, true]) {
    const { id, pw } = winServer({ withKey }); doors.set('127.0.0.1', []); const row = async () => { V.invalidate(); const s = await V.buildScope({ corp: 'dca', kind: 'bm-windows' }); return s.rows.find((x) => x.ref === `bm:${id}` && x.level !== 'target'); }; await press(id);
    let r = await row(); assert.equal(r.state, 'rejected', `키 ${withKey}: ${JSON.stringify(r)}`); assert.match(r.why || '', /이 서버가 로그인을 거부했습니다/); ssh = []; const k = W.st.auths.length;
    r = noSecret(await quiet(() => OPS.testTarget({ serverId: id, which: 'shared', by: 'own' }))); assert.deepEqual([r.ok, r.kind, ssh, W.st.auths.length - k], [false, 'auth-rejected', [], 1], JSON.stringify(r)); assert.deepEqual(await lanes(id), ['#shared#winrm']); assert.equal((ST.listAccountStops() || []).length, 0, '공통 계정은 멈추지 않는다');
    winBox['corp\\svc'] = pw; r = noSecret(await quiet(() => OPS.testTarget({ serverId: id, which: 'shared', by: 'own' }))); assert.deepEqual([r.ok, r.kind, ssh], [true, 'ok', []], JSON.stringify(r)); assert.deepEqual(await lanes(id), []); assert.equal((await row()).state, withKey ? 'unverified' : 'ok', '시험이 통하면 그 자리에서 확인됨이다(키를 보여 주는 줄은 키의 기록만 본다)'); assert.deepEqual(await press(id), [1, 'ok']);
  }
});

test('⑤ ‘공통 비밀번호로 되돌리기’ — 줄이 물려받은 쪽에 걸린 서버도 되돌린다(전용 계정은 그대로) · 확인하는 사이 물려받은 계정이 바뀌었으면 지우지 않는다', async () => {
  clean(); const a = acc(); assign(a.id); const id = mk(); approve(id); own(id); line(id, a.id); const go = () => quiet(() => SVC.useSharedPassword({ serverId: id, expectAddr: at(id), by: 'own' })); const ip = raw(id).host; doors.set(ip, [a.pw]); ssh = [];
  const b = acc(); during = () => assign(b.id); let r = noSecret(await go()); assert.deepEqual([r.ok, r.code], [false, 'changed'], JSON.stringify(r)); assert.ok(raw(id).split, '줄은 그대로'); assign(a.id);
  ssh = []; r = noSecret(await go()); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(ssh.map((x) => x.split(' ')[0]), ['mon'], '공통 계정의 이름으로 한 번'); assert.deepEqual([raw(id).split, raw(id).username, raw(id).password, raw(id).ownFeatures], [undefined, 'cmd', 'Own#1', ['server-cmd']]); assert.equal((await go()).code, 'not-split');
});

test('⑥ 계층 지정 — 그 계정의 줄로 붙을 서버는 후보에서 빼고(확인할 것이 없다), 다른 계정의 줄이 잠드는 서버는 뒤로 보내며 말한다 · 전용 계정을 나눠 쓰는 서버도 물려받은 쪽으로 센다', async () => {
  clean(); const A1 = acc(); const B = acc(); assign(A1.id); const [p, q, r0, sp] = [mk(), mk(), mk(), mk()]; for (const id of [p, q, r0, sp]) approve(id); line(p, B.id); line(q, A1.id); own(sp); line(sp, A1.id); ssh = [];
  const set = (o = {}) => quiet(() => SVC.setAssignment({ corp: 'vcA', level: 'linux', accountId: B.id, by: 'own', ...o })); let r = noSecret(await set({ dryRun: true }));
  assert.deepEqual([r.code, r.candidates.map((c) => [c.id, c.splitOther === true])], ['need-verify', [[r0, false], [q, true], [sp, true]]], JSON.stringify(r)); assert.deepEqual([r.splitOther.n, r.splitOther.names.slice().sort()], [2, [name(q), name(sp)].sort()]); assert.match(r.reason, /서버 3대 중/); assert.equal((await set({ verifyServerId: p })).code, 'need-verify', '줄로 붙을 서버는 고를 수 없다'); assert.deepEqual(ssh, []);
  // 후보로 고르지 않은 채 저장되지 않는다 · 고른 서버로 한 번만
  doors.set(raw(r0).host, [B.pw]); r = noSecret(await set({ verifyServerId: r0 })); assert.deepEqual([r.ok, r.splitOther.n, r.willUse], [true, 2, 4], JSON.stringify(r)); assert.equal(ssh.length, 1);
  // 지우면 기본 구분의 계정(이름이 같다)으로 옮겨 간다 — 같은 말을 한다
  const kv = A.putAcct({ corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'mon', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: 'Kv#1' }, { by: 'own', pwChanged: true }); assert.equal(kv.ok, true, kv.reason); label.set('Kv#1', '구분');
  r = noSecret(await set({ accountId: '' })); assert.deepEqual([r.code, r.splitOther.n, r.candidates.map((c) => [c.id, c.splitOther === true])], ['need-verify', 3, [[r0, false], [p, true], [q, true], [sp, true]]], JSON.stringify(r)); assert.match(r.reason, /기본 구분 계정/);
});

test('⑦ 계층 지정 — 일괄 변경이 바꾸는 중이면 하지 않는다: 접속하기 전, 그리고 확인하는 사이 시작했으면 쓰기 직전에 · 계정이 그대로인 서버는 막지 않는다', async () => {
  clean(); const A1 = acc(); const B = acc({ username: 'mon2' }); assign(A1.id); const [a, b, other] = [mk(), mk(), mk({ vcenterId: 'vcB' })]; approve(a); approve(b); doors.set(raw(a).host, [B.pw]); ssh = []; const set = (o = {}) => quiet(() => SVC.setAssignment({ corp: 'vcA', level: 'linux', accountId: B.id, verifyServerId: a, by: 'own', ...o }));
  let free = await hold(b); try { const r = await set(); assert.deepEqual([r.ok, r.code, r.status, ssh], [false, 'busy', 409, []]); assert.match(r.reason, new RegExp(`^일괄 비밀번호 변경이 지금 이 저장으로 계정이 바뀌는 서버 가운데 1대\\(${name(b)}\\)의 비밀번호를 바꾸는 중입니다`)); assert.equal((await set({ dryRun: true })).code, 'busy', 'OTP 를 쓰기 전에'); } finally { free(); }
  free = null; during = async () => { free = await hold(b); }; try { const r = noSecret(await set()); assert.deepEqual([r.ok, r.code, r.verified?.ok, ssh.length], [false, 'busy', true, 1], JSON.stringify(r)); } finally { free?.(); } assert.equal(ST.assignFor('vcA', 'linux').account, A1.id, '쓰지 않았다');
  free = await hold(other); try { assert.equal((await set()).ok, true, '다른 묶음의 서버와는 무관하다'); } finally { free(); } free = await hold(b); try { const r = await set({ auth: 'password' }); assert.equal(r.ok, true, `계정이 그대로다: ${JSON.stringify(r)}`); } finally { free(); }
});

test('⑧ 승인 — 전용 계정을 나눠 쓰는 서버: 줄이 있으면 확인하지 않고, 다른 계정의 줄이면 뒤로 보내며 말하고, 바꾸는 중이면 한 대도 승인하지 않는다', async () => {
  clean(); const A1 = acc(); const B = acc(); assign(B.id); const [x, y, z] = [mk(), mk(), mk()]; own(x); own(y); for (const [id, a] of [[x, A1], [y, B]]) { approve(id); line(id, a.id); assert.equal(SVC.revokeInherit({ serverId: id, expectAddr: at(id), by: 'own' }).ok, true); assert.ok(raw(id).split, '전제 — 승인을 거둬도 줄은 남는다'); } ssh = []; const ids = [x, y, z];
  const go = (o = {}) => quiet(() => SVC.approveInherit({ ids, expectAddrs: Object.fromEntries(ids.map((i) => [i, at(i)])), expectKeys: Object.fromEntries(ids.map((i) => [i, BM.inheritKeyOf(raw(i))])), by: 'own', ...o }));
  let r = noSecret(await go({ verifyServerId: 'none' })); assert.deepEqual([r.code, r.candidates.map((c) => [c.id, c.splitOther === true]), r.splitOther], ['need-verify', [[z, false], [x, true]], { n: 1, names: [name(x)] }], JSON.stringify(r));
  let free = await hold(y); try { assert.equal((await go()).code, 'busy'); } finally { free(); } doors.set(raw(z).host, [B.pw]); free = null; during = async () => { free = await hold(y); }; try { r = await go(); assert.deepEqual([r.code, ssh.length], ['busy', 1]); } finally { free?.(); } assert.deepEqual(ids.map((i) => BM.inheritActive(raw(i))), [false, false, false]);
  ssh = []; r = noSecret(await go()); assert.deepEqual([r.ok, r.approved, r.using, r.verified.server, r.splitOther.n, ssh.length], [true, 3, 3, name(z), 1, 1], JSON.stringify(r)); assert.deepEqual([raw(x).ownFeatures, raw(x).username], [['server-cmd'], 'cmd'], '전용 계정은 그대로');
});

test('⑨ 키볼트의 저장도 같은 규칙이다 — 새 구분 전체 계정 · 묶음 계정 · 구분 바꾸기가 splitOther 를 말하고(막지 않는다) 후보에서 뒤로 보낸다', async () => {
  clean(); const A1 = acc(); const [a, b] = [mk(), mk()]; approve(a); approve(b); line(a, A1.id); const say = (r) => { noSecret(r); return [r.code, r.splitOther, r.candidates?.map((c) => [c.id, c.splitOther === true])]; }; const want = ['need-verify', { n: 1, names: [name(a)] }, [[b, false], [a, true]]];
  const kv = (o = {}) => quiet(() => OPS.saveKindAccount({ input: { corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'mon', password: 'Kv#2' }, by: 'own', ...o })); label.set('Kv#2', '구분'); assert.deepEqual(say(await kv()), want);
  assert.deepEqual(say(await quiet(() => OPS.saveKindAccount({ input: { corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'other', password: 'Kv#2' }, by: 'own' }))), ['need-verify', undefined, [[a, false], [b, false]]], '이름이 다르면 말하지 않는다'); doors.set(raw(b).host, ['Kv#2']); let r = await kv({ verifyServerId: b }); assert.equal(r.ok, true, r.reason);
  const g = await quiet(() => GO.saveBmGroup({ corp: 'dca', groupId: 'vcA', groupName: 'A', base: 'bm-linux', input: { auth: 'password', username: 'mon', password: 'Grp#1' }, by: 'own' })); label.set('Grp#1', '묶음'); assert.deepEqual(say(g), want);
  const kd = A.kindInput({ key: 'db', name: 'DB', base: 'bm-linux' }, { create: true, features: ['bm-usage', 'bm-storage', 'server-cmd', 'server-info'] }); assert.equal(A.putKind(kd.next).ok, true); assert.equal(A.putAcct({ corp: 'dca', kind: 'db', auth: 'password', username: 'mon', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: 'Db#1' }, { by: 'own', pwChanged: true }).ok, true); label.set('Db#1', 'DB');
  assert.deepEqual(say(await quiet(() => OPS.setServersKind({ items: [item(a), item(b)], kind: 'db', approve: true, by: 'own' }))), want);
  // 사용자 구분의 계정을 지우면 기본 구분의 계정(이름이 같다)으로 옮겨 간다
  doors.set(raw(b).host, ['Db#1', 'Kv#2']); r = await quiet(() => OPS.setServersKind({ items: [item(a), item(b)], kind: 'db', approve: true, verifyServerId: b, by: 'own' })); assert.equal(r.ok, true, r.reason); const db = A.listAccts().find((x) => x.kind === 'db').id; const drop = (o = {}) => quiet(() => OPS.removeKindAccount({ id: db, by: 'own', ...o })); assert.deepEqual(say(await drop()), want); assert.equal((await drop({ verifyServerId: b })).ok, true);
  // 서버 목록 — 물려받기를 승인하면 그렇게 되는 서버인가(구분 전체 계정도 본다)
  for (const id of [a, b]) assert.equal(SVC.revokeInherit({ serverId: id, expectAddr: at(id), by: 'own' }).ok, true); const seen = (await SVC.buildView()).servers; assert.deepEqual([a, b].map((id) => seen.find((x) => x.id === id).lineOther?.inherit === true), [true, false]);
});

test('⑩ 키볼트의 저장 — 일괄 변경이 바꾸는 중인 서버의 계정을 바꾸는 것은 접속 전과 쓰기 직전에 막고, 그 회차가 쓰는 길(있던 계정의 비밀번호만)은 막지 않는다', async () => {
  clean(); const [a, b] = [mk(), mk()]; approve(a); approve(b); const all = (pw) => { for (const id of [a, b]) doors.set(raw(id).host, [pw, 'Mine#1']); }; all('Kv#3'); label.set('Kv#3', '구분'); label.set('Mine#1', '전용');
  /** 바꾸는 중 → busy(접속 0회) · 확인하는 사이 시작 → busy(접속 1회) · 어느 쪽도 바꾼 것이 없다. */
  const blocks = async (what, fn, state, { probes = true } = {}) => { const s0 = state(); ssh = []; let free = await hold(b); try { const r = noSecret(await quiet(fn)); assert.deepEqual([r.ok, r.code, r.status, ssh.length], [false, 'busy', 409, 0], `${what}: ${JSON.stringify(r)}`); } finally { free(); } assert.deepEqual(state(), s0, what); if (!probes) return;
    free = null; during = async () => { free = await hold(b); }; try { const r = noSecret(await quiet(fn)); assert.deepEqual([r.ok, r.code, ssh.length, r.verified?.ok], [false, 'busy', 1, true], `${what} — 확인하는 사이: ${JSON.stringify(r)}`); } finally { during = null; free?.(); } assert.deepEqual(state(), s0, what); };
  const srv = () => [a, b].map((id) => { const s = raw(id); return [s.username, s.password || '', s.kind || '', s.ownFeatures || null, BM.inheritActive(s)]; }); const kvs = () => A.listAccts().map((x) => [x.kind, x.username, x.password]).sort();
  const create = () => OPS.saveKindAccount({ input: { corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'mon', password: 'Kv#3' }, verifyServerId: a, by: 'own' }); await blocks('새 구분 전체 계정', create, kvs); assert.equal((await quiet(create)).ok, true); const kv = A.listAccts()[0];
  all('Kv#4'); label.set('Kv#4', '구분'); let free = await hold(b); try { const r = await quiet(() => OPS.saveKindPassword({ input: { id: kv.id, password: 'Kv#4' }, verifyServerId: a, by: 'own' })); assert.equal(r.ok, true, `회차가 닫히며 쓰는 저장: ${JSON.stringify(r)}`); } finally { free(); }
  const save = () => OPS.saveServerOwn({ serverId: b, expectAddr: at(b), input: { auth: 'password', username: 'me', password: 'Mine#1', features: ['server-cmd'] }, by: 'own' }); await blocks('대상 전용 계정', save, srv); assert.equal((await quiet(save)).ok, true);
  await blocks('대상 전용 계정 지우기', () => OPS.removeServerOwn({ serverId: b, expectAddr: at(b), by: 'own' }), srv, { probes: false });
  const kd = A.kindInput({ key: 'db', name: 'DB', base: 'bm-linux' }, { create: true, features: ['bm-usage', 'bm-storage', 'server-cmd', 'server-info'] }); assert.equal(A.putKind(kd.next).ok, true); assert.equal(A.putAcct({ corp: 'dca', kind: 'db', auth: 'password', username: 'dbm', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: 'Kv#4' }, { by: 'own', pwChanged: true }).ok, true);
  await blocks('구분 바꾸기', () => OPS.setServersKind({ items: [item(a), item(b)], kind: 'db', approve: true, verifyServerId: a, by: 'own' }), srv); const w = await quiet(() => OPS.setServersKind({ items: [item(a), item(b)], kind: 'db', approve: true, verifyServerId: a, by: 'own' })); assert.equal(w.ok, true, w.reason);
  await blocks('구분 전체 계정 지우기', () => OPS.removeKindAccount({ id: A.listAccts().find((x) => x.kind === 'db').id, verifyServerId: a, by: 'own' }), kvs);
  const grp = () => GO.saveBmGroup({ corp: 'dca', groupId: 'vcA', groupName: 'A', base: 'bm-linux', input: { auth: 'password', username: 'grp', password: 'Kv#4' }, verifyId: a, by: 'own' }); for (const x of A.listAccts()) if (x.kind === 'db') A.dropAcct(x.id); const gs = () => [ST.assignFor('vcA', 'linux')?.account || '', KS.listAccountsRaw().length]; await blocks('새 묶음 계정', grp, gs); assert.equal((await quiet(grp)).ok, true);
  all('Kv#5'); label.set('Kv#5', '묶음'); free = await hold(b); try { const r = await quiet(() => GO.saveBmGroup({ corp: 'dca', groupId: 'vcA', groupName: 'A', base: 'bm-linux', input: { password: 'Kv#5' }, verifyId: a, by: 'own' })); assert.equal(r.ok, true, `있던 묶음 계정의 비밀번호: ${JSON.stringify(r)}`); } finally { free(); }
});

/** 두 자리 모두 이름이 같은 서버(전용 mon · 물려받은 mon) — 바꾸기 전에는 모두 OLD. */
const OLD = 'Old#Common-1'; const NEW = 'New#Value-2'; const twin = (over = {}, { withLine = true } = {}) => { const a = acc({ password: OLD }); assign(a.id); const id = mk(over); approve(id); own(id, { username: 'mon', password: OLD }); if (withLine) line(id, a.id, 'mon', OLD); return { id, a }; };
const rowOf = (id, over = {}) => ({ key: `bm:${id}`, host: raw(id).host, port: raw(id).port, channel: 'ssh', family: 'linux', exec: 'local', vcenterId: 'vcA', ...over }); const vmRow = (host, over = {}) => ({ key: 'vm:vcA:vm-1', host, channel: 'guest', family: 'linux', exec: 'local', vcenterId: 'vcA', ...over }); const two = (id) => [raw(id).password, raw(id).split?.password];

test('⑪ 저장 갱신 — 전용 · 물려받은 쪽이 같은 판정을 탄다: 포트로 갈라졌을 수 있는 항목은 자기 비밀번호만 · 복제본과 겹치면 둘 다 그대로 · 주소가 바뀐 항목은 둘 다 그대로', async () => {
  clean(); const places = async (row, o = { split: true }) => (await C.storeView(o)(row, 'mon')).map((p) => [p.sid?.endsWith('#shared') ? '물려받은' : '전용', p.state, p.hold === true, p.loose === true]).sort();
  let { id } = twin({ port: PORT }); let row = vmRow(raw(id).host); assert.deepEqual(await places(row), [['물려받은', 'value', true, true], ['전용', 'value', false, true]], '포트 22 가 아니다 — 줄은 공통 비밀번호와 같은 값이라 적지 않는다');
  let r = await C.syncStored(row, 'mon', NEW, { split: true, was: OLD }); assert.deepEqual(two(id), [NEW, OLD]); assert.deepEqual([r.updated, r.skipped.map((x) => x.code)], [['bmstor'], ['same-host-unsure']]);
  clean(); ({ id } = twin({ port: PORT }, { withLine: false })); row = vmRow(raw(id).host); assert.deepEqual(await places(row), [['물려받은', 'unreadable', true, true], ['전용', 'value', false, true]]); r = await C.syncStored(row, 'mon', NEW, { split: true, was: OLD }); assert.deepEqual([two(id), r.skipped.map((x) => x.code)], [[NEW, undefined], ['same-host-unsure']], '줄이 없으면 만들지도 않는다');
  clean(); ({ id } = twin()); row = vmRow(raw(id).host, { sameIp: 'vc' }); assert.deepEqual((await places(row)).map((x) => x[2]), [true, true]); r = await C.syncStored(row, 'mon', NEW, { split: true, was: OLD }); assert.deepEqual([two(id), r.updated], [[OLD, OLD], []], '복제본');
  // WinRM 대상의 번호가 가리키는 바로 그 항목 — SSH 포트가 22 가 아니어도 확실하다(사본으로 물으면 ‘포트로 갈라진 다른 서버일 수 있음’ 이 되어 새 값을 말없이 적지 않는다)
  clean(); ({ id } = twin({ port: PORT })); row = rowOf(id, { channel: 'winrm', port: 5986 }); assert.deepEqual(await places(row), [['물려받은', 'value', false, false], ['전용', 'value', false, false]]); r = await C.syncStored(row, 'mon', NEW, { split: true, was: OLD }); assert.deepEqual([two(id), r.skipped], [[NEW, NEW], []]);
  // 대상 번호의 항목이 그 사이 다른 장비로 고쳐졌다 — 어느 쪽에도 적지 않는다
  clean(); ({ id } = twin()); r = await C.syncStored(rowOf(id, { host: '127.0.3.99' }), 'mon', NEW, { split: true, was: OLD }); assert.deepEqual([two(id), r.updated, r.skipped.map((x) => x.code)], [[OLD, OLD], [], ['address-changed']]); assert.deepEqual((await places(rowOf(id, { host: '127.0.3.99' }))).map((x) => x[1]), ['moved', 'moved']);
  r = await C.syncStored(rowOf(id), 'mon', NEW, { split: true, was: OLD }); assert.deepEqual(two(id), [NEW, NEW], '바로 그 서버면 두 자리 모두'); assert.deepEqual([raw(id).ownFeatures, BM.inheritActive(raw(id))], [['server-cmd'], true]);
});

test('⑫ 다시 저장 — 손대지 않을 자리(hold)는 쪽마다 따로 가린다: 한쪽을 가려도 다른 쪽은 적는다', async () => {
  for (const [side, want] of [['', [OLD, NEW]], ['#shared', [NEW, OLD]]]) { clean(); const { id } = twin(); const sids = (await C.storeView({ split: true })(rowOf(id), 'mon')).map((p) => p.sid); assert.deepEqual(sids, [id, `${id}#shared`]); await C.syncStored(rowOf(id), 'mon', NEW, { split: true, over: new Set([OLD]), hold: new Set([`${id}${side}`]) }); assert.deepEqual(two(id), want, side || '전용'); }
});

test('⑬ 시작 전 안내 — 물려받은 쪽만 이번 계정으로 붙는 서버도 센다(새 값을 적지 않을 항목 · 다른 자리에서 중앙이 수집하는 항목)', async () => {
  clean(); const a = acc({ password: OLD }); assign(a.id); const id = mk({ port: PORT }); approve(id); own(id); const use = async (row, names) => { const u = await S.sharedUse([row], () => names); return [u.n, u.unsureN]; };
  assert.deepEqual(await use(vmRow(raw(id).host), ['mon']), [1, 1]); line(id, a.id, 'mon', OLD); assert.deepEqual(await use(vmRow(raw(id).host), ['mon']), [0, 1], '줄이 아직 공통 비밀번호와 같은 값'); line(id, a.id, 'mon', 'Rnd#7'); assert.deepEqual(await use(vmRow(raw(id).host), ['mon']), [0, 0]); assert.deepEqual(await use(vmRow(raw(id).host), ['nobody']), [0, 0]);
  const far = { ...rowOf(id), key: 'x:1', exec: 'edge:edge-a' }; const hub = async (names) => (await S.elsewhereUse([far], () => names)).hubSame; assert.deepEqual([await hub(['mon']), await hub(['cmd']), await hub(['nobody'])], [1, 1, 0]);
});

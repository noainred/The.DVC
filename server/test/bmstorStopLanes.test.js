/**
 * 베어메탈 스토리지 · 서버 정보가 함께 쓰는 인증 정지 기록(bmstor-auth-stops.json) — **접속 방식마다** 따로 남는다.
 *   Windows 단계 지정이 WinRM 이고 공통 계정에 키와 비밀번호가 둘 다 있으면, 사람이 읽는 서버 정보는 WinRM(비밀번호)으로 · 주기 수집은 SSH(키)로 붙는다. 기록이 하나이던 판은 주기가 한 번 돌 때마다
 *   WinRM 의 거부가 풀려, 거부된 이 서버만의 비밀번호가 누를 때마다 다시 나갔다(재현). 비밀번호만 있는 계정은 두 방식이 같은 비밀번호를 보내므로 한쪽의 거부가 다른 쪽도 멈춘다.
 * 실제 등록부 · 키 저장소 · 상태 파일 · 실제 readServer · 실제 주기 수집 · 가짜 WinRM(HTTPS + NTLMv2 를 서버 쪽에서 검증) · 가짜 sshd.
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

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'stoplane-')); Object.assign(process.env, { CONFIG_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'live', SETTINGS_OWNERS: 'own', SSRF_ALLOW_LOOPBACK: 'true', SSH_HOSTKEY_POLICY: 'observe' }); delete process.env.CENTRAL_URL; delete process.env.WINRM_TLS_VERIFY; delete process.env.TLS_PEER_POLICY;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
(await import('../src/security/secretVault.js')).saveSecretsPolicy({ mode: 'encrypted', level: 1 });
fs.writeFileSync(path.join(DIR, 'tls-ca-bundle.pem'), fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'rvI-tls', 'ca.crt'))); (await import('../src/security/tlsTrust.js')).loadCaBundle({ force: true });
const ssh2 = (await import('ssh2')).default; const { ed25519Key } = await import('./_sshKeyFixtures.js'); const { fakeWinrm } = await import('./_fakeWinrm.js');
const [KS, REFS, BM, ST, POLL, RS, CT, SVC] = await Promise.all(['bmusage/onboard/keyStore', 'bmusage/onboard/refs', 'bmstor/registry', 'sshaccess/state', 'bmstor/poller', 'sshaccess/readServer', 'bmusage/onboard/connTest', 'sshaccess/service'].map((n) => import(`../src/${n}.js`)));
const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }] };
const STOPS = path.join(DIR, 'bmstor-auth-stops.json'); /** 이 서버의 기록(파일에 쓰인 것) — 'ssh' · 'winrm'. */
const recs = async (s) => { await wait(260); let all = []; try { all = Object.keys(JSON.parse(fs.readFileSync(STOPS, 'utf8'))); } catch { /* 없음 */ } return all.filter((k) => k.startsWith(s.id)).map((k) => (k === s.id ? 'ssh' : k.slice(s.id.length + 1))).sort(); };

const DF = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000 500 500 50% /\n'; const box = { pw: '', key: true, out: DF }; let ssh = []; const label = new Map();
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const conns = new Set(); const sshd = new ssh2.Server({ hostKeys: [privateKey] }, (c) => { conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', (x) => { const no = () => x.reject(['password', 'publickey']); if (x.method === 'publickey') { if (!x.signature) ssh.push('키'); return box.key ? x.accept() : no(); } if (x.method !== 'password') return no(); ssh.push(label.get(x.password) || '?'); return x.password === box.pw ? x.accept() : no(); });
  c.on('ready', () => c.on('session', (o) => o().on('exec', (g) => { const s = g(); s.write(box.out); s.exit(0); s.end(); }))); }); await new Promise((r) => { sshd.listen(0, '127.0.0.1', r); }); test.after(() => { for (const c of conns) c.end(); sshd.close(); });
const winBox = { 'corp\\svc': 'none' }; const W = await fakeWinrm({ accounts: winBox, stdout: '##WINJSON\r\n{}' }); test.after(() => W.close());

let n = 0;
/** 공통 계정(키 있음/없음)을 WinRM 으로 물려받는 Windows 서버 한 대 — 이 서버만의 비밀번호가 있다. */
const server = ({ withKey }) => { n += 1; for (const s of BM.listBmServers()) BM.removeBmServer(s.id);
  const k = withKey ? KS.addKey({ name: `k${n}`, privateKey: ed25519Key().pem }, { by: 'own' }) : null; if (k) assert.equal(k.ok, true, k.reason); const shared = `Sh#${n}`; const own = `Rn#${n}`; label.set(shared, '공통'); label.set(own, '전용');
  const a = KS.saveAccount({ name: `win-${n}`, kind: 'os', corp: 'vcA', os: 'windows', logon: 'ad', domain: 'CORP', username: 'svc', password: shared, ...(k ? { keyRef: k.key.id } : {}) }, { by: 'own' }); assert.equal(a.ok, true, a.reason);
  assert.equal(ST.setAssign('vcA', 'windows', { account: a.account.id, auth: '', via: 'winrm', port: W.port }, { by: 'own' }).ok, true);
  const r = BM.saveBmServer({ name: `w${n}`, host: '127.0.0.1', port: sshd.address().port, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'windows', addrOnly: true }); assert.equal(r.ok, true, r.reason); const id = r.server.id; const at = () => { const s = BM.bmServerRawOf(id); return addrKey(s.host, s.port, s.username); };
  assert.equal(BM.setBmServerInherit(id, { on: true, expectAddr: at(), by: 'own' }).ok, true); const line = (password) => { label.set(password, '전용'); const w = BM.putBmServerSplits([{ sid: id, acct: a.account.id, login: 'CORP\\svc', password, expectAddr: at() }]); assert.equal(w.ok, true, w.reason); }; line(own);
  box.pw = 'none'; box.key = true; box.out = DF; winBox['corp\\svc'] = 'none'; return { id, acc: a.account, own, line }; };
const quiet = async (fn) => { const k = [console.warn, console.error, console.log]; console.warn = console.error = console.log = () => {}; try { return await fn(); } finally { [console.warn, console.error, console.log] = k; } };
const PLAN = { linux: { command: 'echo hi', timeoutMs: 5000 }, windows: { command: 'echo hi', timeoutMs: 5000, winrm: { command: 'powershell', args: [] } } };
/** 서버 정보를 한 번 누른다 → WinRM 으로 나간 로그인 수와 결과 코드. */
const press = async (s) => { const before = W.st.auths.length; const r = await quiet(() => RS.readServer(s.id, { feature: 'server-info', plan: PLAN, by: 'u' })); return [W.st.auths.length - before, r.ok ? 'ok' : r.credCode || r.code]; };
const poll = async (trigger = 'interval') => { ssh = []; const r = await quiet(() => POLL.bmCollectNow(trigger)); return [ssh.join(), r.okCount, r.authStopped]; };

test('WinRM 의 거부는 SSH 키로 붙는 주기 수집이 풀지 않는다 — 누를 때마다 다시 나가지 않는다 · 비밀번호를 고치면 한 번 나간다', async () => {
  const s = server({ withKey: true }); assert.deepEqual(await press(s), [1, 'auth-rejected'], '전제 — 이 서버만의 비밀번호가 거부된다'); assert.deepEqual(await press(s), [0, 'server-auth-stopped']);
  for (let i = 0; i < 2; i += 1) { assert.deepEqual(await poll(), ['키', 1, 0], '주기 수집은 키로 그대로 돈다'); assert.deepEqual(await press(s), [0, 'server-auth-stopped'], '주기가 지나도 멈춘 채다'); }
  assert.deepEqual(await recs(s), ['winrm']);
  s.line('Rn#fixed'); assert.deepEqual(await press(s), [1, 'auth-rejected'], '고친 비밀번호는 한 번 보낸다'); assert.deepEqual(await press(s), [0, 'server-auth-stopped']);
});

test('SSH 키의 거부로 멈춘 수집은 WinRM 의 결과가 풀지도 덮지도 않는다', async () => {
  const s = server({ withKey: true }); box.key = false; assert.deepEqual(await poll(), ['키', 0, 0]); assert.deepEqual(await poll(), ['', 0, 1], '전제 — 키가 거부돼 주기 수집이 멈췄다');
  assert.deepEqual(await press(s), [1, 'auth-rejected']); assert.deepEqual(await recs(s), ['ssh', 'winrm']); assert.deepEqual(await poll(), ['', 0, 1]);
  s.line('Rn#good'); winBox['corp\\svc'] = 'Rn#good'; assert.deepEqual(await press(s), [1, 'ok']); assert.deepEqual(await recs(s), ['ssh'], 'WinRM 이 통하면 WinRM 의 기록만'); assert.deepEqual(await poll(), ['', 0, 1]);
});

test('사람이 누른 ‘지금 수집’ 이 통하면 WinRM 의 정지도 풀린다(SSH 가 있는 서버에서 서버 쪽 권한을 고친 뒤에 다시 읽을 수 있어야 한다)', async () => {
  const s = server({ withKey: true }); assert.deepEqual(await press(s), [1, 'auth-rejected']); assert.deepEqual(await poll('manual'), ['키', 1, 0]); assert.deepEqual(await recs(s), []); assert.deepEqual(await press(s), [1, 'auth-rejected']);
  box.out = '없는 꼴\n'; assert.deepEqual(await recs(s), ['winrm']); assert.deepEqual(await poll('manual'), ['키', 0, 0], '로그인은 됐고 df 를 읽지 못했다'); assert.deepEqual(await recs(s), [], '자격은 맞다 — 푼다');
  box.key = false; assert.deepEqual(await press(s), [1, 'auth-rejected']); assert.deepEqual(await poll('manual'), ['키', 0, 0]); assert.deepEqual(await recs(s), ['ssh', 'winrm'], '통하지 않은 수집은 풀지 않는다');
});

test('비밀번호만 있는 계정 — 두 방식이 같은 비밀번호를 보내므로 한쪽의 거부가 다른 쪽도 멈추고, 통하면 두 기록이 함께 풀린다', async () => {
  const s = server({ withKey: false }); assert.deepEqual(await press(s), [1, 'auth-rejected']); assert.deepEqual(await poll(), ['', 0, 1], 'WinRM 의 거부가 SSH 주기 수집도 멈춘다'); const row = POLL.getBmLatest().get(s.id); assert.equal(row.authStopped.attempts, 1, '화면이 정지를 보여 준다'); assert.match(row.error, /인증 실패로 주기 수집 정지\(1회\)/); assert.deepEqual(await press(s), [0, 'server-auth-stopped']);
  // 비밀번호를 고치면 두 쪽 모두 다시 — SSH 가 먼저 거부되면 WinRM 도 보내지 않는다
  s.line('Rn#two'); assert.deepEqual(await poll(), ['전용', 0, 0]); assert.deepEqual(await poll(), ['', 0, 1]); assert.deepEqual(await press(s), [0, 'server-auth-stopped'], 'SSH 의 거부가 WinRM 도 멈춘다');
  // 서버 쪽을 되돌린 뒤 — 지금 수집 · 연결 시험이 통하면 풀린다
  box.pw = 'Rn#two'; assert.deepEqual(await poll('manual'), ['전용', 1, 0]); assert.deepEqual(await recs(s), []); assert.deepEqual(await poll(), ['전용', 1, 0]);
  assert.deepEqual(await press(s), [1, 'auth-rejected']); assert.deepEqual(await poll(), ['', 0, 1], '전제 — WinRM 만 거부(권한 없음 등)'); const t = await quiet(() => CT.testSavedOs(BM.bmServerRawOf(s.id), { by: 'own' })); assert.equal(t.ok, true, t.reason); assert.deepEqual(await recs(s), []); assert.deepEqual(await poll(), ['전용', 1, 0]);
});

test('정지 기록 파일을 못 읽는 동안 — 다른 방식의 ‘모름’ 이 확인할 한 대를 막지 않는다 · 거부된 비밀번호는 어느 방식으로도 다시 나가지 않고, 통한 비밀번호는 두 방식 모두 나간다', async () => {
  // 기록은 처음 읽은 뒤 메모리에 있다 — 못 읽는 창은 새로 읽는 폴러에서만 생기므로 폴러를 하나 더 만든다(등록부 · 계정은 같은 것).
  await wait(260); fs.rmSync(STOPS, { recursive: true, force: true }); fs.mkdirSync(STOPS);   // 읽으면 EISDIR — ‘파일이 없음’ 이 아니라 읽기 오류다
  try {
    for (const [i, good] of [[0, false], [1, true]]) {
      const P = await import(`../src/bmstor/poller.js?unread=${i}`); const run = async () => { ssh = []; const r = await quiet(() => P.bmCollectNow('interval')); return [ssh.join(), r.okCount, r.authStopped]; };
      const s = server({ withKey: false }); if (good) box.pw = s.own; const win = () => REFS.withResolvedAuth([BM.bmServerRawOf(s.id)], { feature: 'server-info', winrm: true })[0]; assert.equal(win().via, 'winrm', '전제');
      assert.deepEqual(await run(), good ? ['전용', 1, 0] : ['전용', 0, 0], '첫 대상은 한 번 시도한다'); assert.equal(!!P.bmstorAuthStopFor(win(), 'server-info'), !good); assert.deepEqual(await run(), good ? ['전용', 1, 0] : ['', 0, 1]);
    }
    // WinRM 이 먼저 확인하는 동안에는 SSH 가 기다리고 — 거부되면 보내지 않는다
    const P = await import('../src/bmstor/poller.js?unread=2'); const s = server({ withKey: false }); const win = REFS.withResolvedAuth([BM.bmServerRawOf(s.id)], { feature: 'server-info', winrm: true })[0]; assert.equal(P.bmstorAuthStopFor(win, 'server-info'), null); P.bmstorNoteManualAuth(win, { rejected: true, feature: 'server-info' });
    ssh = []; const r = await quiet(() => P.bmCollectNow('interval')); assert.deepEqual([ssh, r.authStopped], [[], 1]);
    // 키로 통한 ‘지금 수집’ 은 WinRM 의 비밀번호가 통했다는 뜻이 아니다 — 같은 비밀번호를 쓰는 서버들이 한꺼번에 내보내지 않는다(사람이 푼 그 서버와, 빈 확인 자리를 이어받는 다음 한 대뿐)
    const P3 = await import('../src/bmstor/poller.js?unread=3'); const k = server({ withKey: true }); const more = ['127.0.0.2', '127.0.0.3'].map((host) => { const r2 = BM.saveBmServer({ name: `w-${host}`, host, port: sshd.address().port, username: 'root', password: '', mounts: ['/'], enabled: false, vcenterId: 'vcA', os: 'windows', addrOnly: true }); assert.equal(r2.ok, true, r2.reason); const { id } = r2.server; const at = () => { const x = BM.bmServerRawOf(id); return addrKey(x.host, x.port, x.username); };
      assert.equal(BM.setBmServerInherit(id, { on: true, expectAddr: at(), by: 'own' }).ok, true); assert.equal(BM.putBmServerSplits([{ sid: id, acct: k.acc.id, login: 'CORP\\svc', password: k.own, expectAddr: at() }]).ok, true); return id; });
    const stopped = () => [k.id, ...more].map((id) => !!P3.bmstorAuthStopFor(REFS.withResolvedAuth([BM.bmServerRawOf(id)], { feature: 'server-info', winrm: true })[0], 'server-info'));
    assert.deepEqual(stopped(), [false, true, true], '전제 — 한 대가 먼저 확인한다'); ssh = []; await quiet(() => P3.bmCollectNow('manual')); assert.deepEqual(ssh, ['키']); assert.deepEqual(stopped(), [false, false, true]);
  } finally { fs.rmSync(STOPS, { recursive: true, force: true }); }
});

/** ‘한 대로 다시 확인’ 을 이 서버로 한 번 — [WinRM 로그인 수, SSH 로그인, 답]. */
const again = async (s, over = {}) => { const before = W.st.auths.length; ssh = []; const x = BM.bmServerRawOf(s.id); const r = await quiet(() => SVC.verifyAccount({ accountId: s.acc.id, serverId: s.id, expectAddr: addrKey(x.host, x.port, x.username), by: 'own', ...over })); const j = JSON.stringify(r); for (const p of label.keys()) assert.ok(!j.includes(p), '응답에 비밀번호가 없다'); return [W.st.auths.length - before, ssh.join(), r]; };
test('‘한 대로 다시 확인’ — SSH 가 없는 WinRM 서버는 이 서버만의 비밀번호로 WinRM 에 한 번 로그인해 보고, 통했을 때만 그 정지를 푼다 · 거부되면 다시 적고 그렇게 말한다 · 다시 시도하지 않는다', async () => {
  const s = server({ withKey: false }); assert.deepEqual(await press(s), [1, 'auth-rejected'], '전제 — 비밀번호는 맞는데 권한이 없어 401'); assert.deepEqual(await recs(s), ['winrm']);
  // 안내하던 두 길은 SSH 로만 붙는다 — SSH 가 없으면 풀지 못한다
  const t = await quiet(() => CT.testSavedOs(BM.bmServerRawOf(s.id), { by: 'own' })); assert.equal(t.ok, false); await poll('manual'); assert.ok((await recs(s)).includes('winrm'), '전제'); W.st.auths.length = 0;
  let [win, sh, r] = await again(s); assert.deepEqual([win, sh, r.ok, r.code, r.kind, r.status, r.ownPassword], [1, '', false, 'verify-failed', 'auth-rejected', 409, true], '아직 거부된다 — 한 번만'); assert.match(r.reason, /이 서버의 접속을 다시 멈췄습니다/); assert.match(r.reason, /공통 계정은 멈추지 않았습니다/); assert.deepEqual(await press(s), [0, 'server-auth-stopped']); assert.equal(ST.accountStopFor(s.acc.id), null, '공통 계정은 멈추지 않는다');
  winBox['corp\\svc'] = s.own; assert.deepEqual(await press(s), [0, 'server-auth-stopped'], '서버 쪽을 고쳐도 저절로 풀지 않는다');
  [win, sh, r] = await again(s); assert.deepEqual([win, sh, r.ok, r.ownPassword, r.resumed, r.server], [1, '', true, true, true, BM.bmServerRawOf(s.id).name], JSON.stringify(r)); assert.deepEqual(await recs(s), [], '같은 비밀번호의 기록이 풀린다'); assert.deepEqual(await press(s), [1, 'ok']); assert.equal(KS.accountById(s.acc.id).verifiedAt ?? null, null, '공통 비밀번호를 확인한 기록은 남기지 않는다');
  [win, , r] = await again(s); assert.deepEqual([win, r.ok, r.resumed], [1, true, false], '멈춘 적이 없으면 풀었다고 하지 않는다');
  winBox['corp\\svc'] = 'none'; [win, , r] = await again(s); assert.deepEqual([win, r.ok, r.kind], [1, false, 'auth-rejected']); assert.deepEqual(await recs(s), ['winrm'], '이 확인에서 처음 거부돼도 적는다'); assert.deepEqual(await press(s), [0, 'server-auth-stopped']); assert.deepEqual(await poll(), ['', 0, 1], '같은 비밀번호를 보내는 주기 수집도 멈춘다');
});

test('‘한 대로 다시 확인’ — 공통 계정의 정지는 그대로 둔다 · 다른 자격(SSH 키)의 정지도 그대로 · 키로 통한 연결 시험은 WinRM 의 정지를 풀지 않는다', async () => {
  const s = server({ withKey: true }); box.key = false; await poll(); assert.deepEqual(await press(s), [1, 'auth-rejected']); assert.deepEqual(await recs(s), ['ssh', 'winrm']); const v = KS.accountSecretVersion(KS.accountById(s.acc.id)); assert.equal(ST.setAccountStop(s.acc.id, { version: v, server: 'x', accountName: 'a' }).ok, true);
  winBox['corp\\svc'] = s.own; const [win, sh, r] = await again(s); assert.deepEqual([win, sh, r.ok, r.resumed], [1, '', true, true], JSON.stringify(r)); assert.deepEqual(await recs(s), ['ssh'], 'WinRM 의 자리만'); assert.equal(String(ST.accountStopFor(s.acc.id, v)?.version), String(v), '공통 계정의 정지는 그대로다'); assert.deepEqual(await press(s), [1, 'ok']);
  const k = server({ withKey: true }); assert.deepEqual(await press(k), [1, 'auth-rejected']); const t = await quiet(() => CT.testSavedOs(BM.bmServerRawOf(k.id), { by: 'own' })); assert.equal(t.ok, true, t.reason); assert.deepEqual(await recs(k), ['winrm'], '키로 붙은 성공은 그 비밀번호가 통했다는 뜻이 아니다'); assert.deepEqual(await press(k), [0, 'server-auth-stopped']);
});

test('‘한 대로 다시 확인’ — 보내지 않는 경우: 화면이 본 접속처가 아니면 · 일괄 변경이 바꾸는 중이면 · 비밀번호가 없으면 · 법인 사용 중지면 · 아직 공통 비밀번호와 같은 값인데 그 계정이 멈춰 있으면. 닿지 못한 실패는 정지를 바꾸지 않는다', async () => {
  const { holdServers } = await import('../src/pwrotate/splitShared.js'); const s = server({ withKey: false }); assert.deepEqual(await press(s), [1, 'auth-rejected']); winBox['corp\\svc'] = s.own; const stop0 = await recs(s);
  const no = async (over, code, status) => { const [win, sh, r] = await again(s, over); assert.deepEqual([win, sh, r.ok, r.code, r.status], [0, '', false, code, status], JSON.stringify(r)); assert.deepEqual(await recs(s), stop0, `${code}: 정지는 그대로`); return r.reason; };
  await no({ expectAddr: undefined }, 'need-addr', 400); await no({ expectAddr: '127.0.0.1|1|root' }, 'moved', 409);
  const raw = BM.bmServerRawOf(s.id); const free = await holdServers([{ key: `bm:${s.id}`, host: raw.host, port: raw.port, channel: 'winrm' }]); try { assert.match(await no({}, 'busy', 409), /바꾸는 중입니다/); } finally { free(); }
  assert.equal(ST.setCorpStop('vcA', { by: 'own' }).ok, true); try { assert.match(await no({}, 'not-sent', 409), /사용이 중지됐습니다/); } finally { ST.clearCorpStop('vcA', { by: 'own' }); }
  const at = W.port; assert.equal(ST.setAssign('vcA', 'windows', { account: s.acc.id, auth: '', via: 'winrm', port: 1 }, { by: 'own' }).ok, true); const [, , down] = await again(s); assert.deepEqual([down.ok, down.kind], [false, 'connect']); assert.match(down.reason, /접속 정지는 그대로입니다/); assert.deepEqual(await recs(s), stop0); ST.setAssign('vcA', 'windows', { account: s.acc.id, auth: '', via: 'winrm', port: at }, { by: 'own' });
  // 나눈 뒤 아직 바꾸지 않은 서버 — 값이 멈춘 공통 비밀번호와 같다. ‘한 대로 다시 확인’ 을 하라고 되돌려 말하지 않는다
  const same = server({ withKey: false }); const acc = KS.accountById(same.acc.id); same.line(acc.password); ST.setAccountStop(same.acc.id, { version: KS.accountSecretVersion(acc), server: 'x', accountName: 'a' }); const [w2, , r2] = await again(same); assert.deepEqual([w2, r2.ok, r2.code], [0, false, 'not-sent'], JSON.stringify(r2)); assert.match(r2.reason, /공통 비밀번호로 붙는 서버로 먼저 확인하거나/); ST.clearAccountStop(same.acc.id, { by: 'own' });
  assert.equal(BM.saveBmServer({ ...BM.bmServerRawOf(same.id), split: undefined, password: '', port: 2222 }).ok, true); assert.equal(BM.setBmServerInherit(same.id, { on: true, expectAddr: addrKey('127.0.0.1', 2222, 'root'), by: 'own' }).ok, true); const [w3, , r3] = await again(same); assert.deepEqual([w3, r3.ok, r3.code], [0, false, 'not-sent'], JSON.stringify(r3)); assert.match(r3.reason, /이 서버만의 비밀번호가 없습니다/);
});

test('안내 문구 — WinRM 의 거부 · 정지는 실제로 푸는 길(‘한 대로 다시 확인’ 에서 이 서버)만 말한다 · SSH 로 붙는 서버는 연결 시험 · 지금 수집', async () => {
  const s = server({ withKey: false }); const read = async (id) => (await quiet(() => RS.readServer(id, { feature: 'server-info', plan: PLAN, by: 'u' }))).reason;
  for (const [i, x] of [await read(s.id), await read(s.id)].entries()) { assert.match(x, /공통 계정의 ‘한 대로 다시 확인’ 에서 이 서버를 골라/, `${i}`); assert.doesNotMatch(x, /연결 시험|지금 수집|`/, `${i}`); }
  // SSH 로 붙는 서버(이 서버만의 비밀번호) — 두 길이 실제로 듣는다(위 시험)
  const r = BM.saveBmServer({ name: 'lin', host: '127.0.0.1', port: sshd.address().port, username: 'root', password: 'Own#ssh', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux' }); label.set('Own#ssh', '전용'); assert.equal(r.ok, true, r.reason); assert.match(await read(r.server.id), /로그인이 거부됐습니다/); const x = await read(r.server.id); assert.match(x, /‘연결 시험’ 이나 베어메탈 스토리지의 ‘지금 수집’/); assert.doesNotMatch(x, /한 대로 다시 확인/);
});

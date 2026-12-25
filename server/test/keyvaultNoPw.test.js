// 키볼트(2 · 3단계)의 저장 전 확인 · 접속 시험 — SSH 서버가 **비밀번호를 받기 전에** 로그인을 받아 주면(none 수락 · 빈 비밀번호 허용 · 질문 없는 PAM)
//   그 로그인은 넣은 비밀번호가 맞다는 근거가 아니다: 저장하지 않고(verify-failed) · 확인 표시 · 사용 기록의 '마지막 성공' · 계정 정지 풀기를 하지 않는다.
//   키볼트는 SSH 를 직접 열지 않는다 — sshaccess/service loginOnce(→ sshaccess/loginOnce.js 'pw-unasked') · testSavedServer(→ bmusage/onboard/connTest.js 'pw-unasked')를 부른다.
//   판정 코어는 sshaccess/loginMark.js pwUnprovenLogin 하나(시험 sshNoPwCallers · pwrotateNoPw). 하네스는 keyvaultOps 와 같은 꼴(가짜 SSH 하나가 127.0.0.0/8 을 받음).
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvnopw-'));
process.env.CONFIG_DIR = DIR; process.env.DATA_SOURCE = 'live'; process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const OPS = await import('../src/keyvault/ops.js'); const A = await import('../src/keyvault/accounts.js');
const BM = await import('../src/bmstor/registry.js'); const REFS = await import('../src/bmusage/onboard/refs.js');
const ST = await import('../src/sshaccess/state.js'); const U = await import('../src/sshaccess/usage.js'); const DC = await import('../src/datacenter/store.js');
const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
const { PW_UNASKED_REASON } = await import('../src/sshaccess/loginOnce.js');
for (const id of ['dca']) assert.equal(DC.addDatacenter({ id, name: id.toUpperCase() }).ok, true);
assert.equal(DC.setVcenterDatacenter('vcA', 'dca').ok, true);

/** none = 비밀번호를 받기 전에 받아 줌. seen = 서버가 받은 비밀번호(none 은 세지 않는다 — 비밀번호가 나가지 않았다). */
const H = { seen: [], none: false, ok: () => true };
const hostKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const conns = new Set();
const srv = new ssh2.Server({ hostKeys: [hostKey] }, (c) => { conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', (x) => { if (x.method === 'none') return H.none ? x.accept() : x.reject(['password']); if (x.method === 'password') H.seen.push(`${x.username}/${x.password}`); return x.method === 'password' && H.ok(x.username, x.password) ? x.accept() : x.reject(['password']); });
  c.on('ready', () => c.on('session', (ok) => ok().on('exec', (go) => { const s = go(); s.write('ok\n'); s.exit(0); s.end(); }))); });
await new Promise((r) => srv.listen(0, '0.0.0.0', r)); const PORT = srv.address().port; test.after(() => { for (const c of conns) c.end(); srv.close(); });

let n = 1;
const raw = (id) => BM.listBmServersRaw().find((s) => s.id === id); const addrOf = (id) => { const s = raw(id); return addrKey(s.host, s.port, s.username); };
const mk = (over = {}) => { n += 1; const r = BM.saveBmServer({ name: `nopw${n}`, host: `127.0.2.${n}`, port: PORT, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...over }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const approve = (id, dc = 'dca') => { const r = BM.setBmServersInherit([{ id, expectAddr: addrOf(id), expectKey: BM.inheritKeyOf(raw(id)), dc }], { by: 'own' }); assert.equal(r.done.length, 1, JSON.stringify(r)); };
const at = (id, o = { feature: 'bm-usage' }) => { const a = REFS.resolveOsAuth(raw(id), o); return a.ok ? `${a.username}/${a.password || 'key'}` : a.code; };
const acct = (o = {}, rest = {}) => { const id = A.listAccts().find((x) => x.corp === 'dca' && x.kind === 'bm-linux')?.id; return OPS.saveKindAccount({ input: { ...(id ? { id } : {}), corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'mon', password: 'Mon#1', ...o }, by: 'own', ...rest }); };

test('키볼트 — 비밀번호를 묻지 않고 받아 주는 서버로는 확인하지 않는다: 저장 전 확인은 verify-failed(저장 · 확인 표시 · 마지막 성공 없음) · 접속 시험은 pw-unasked · 비밀번호는 나가지 않았다', async () => {
  const a = mk(); const b = mk();
  assert.equal((await acct()).ok, true); approve(a); approve(b); assert.equal(at(a), 'mon/Mon#1');
  H.none = true; H.seen.length = 0;
  // 구분 전체 계정 — 바로 걸리는 서버 b 로 먼저 확인(수정 전: 그 로그인이 성공이라 틀릴 수 있는 Mon#2 를 저장 · 확인 표시 · 계정 정지 풀기 · 그 서버를 근거로)
  let r = await acct({ password: 'Mon#2' }, { verifyServerId: b });
  assert.deepEqual([r.ok, r.code], [false, 'verify-failed'], JSON.stringify(r).slice(0, 300));
  assert.ok(String(r.reason).includes(PW_UNASKED_REASON), r.reason);
  assert.equal(at(a), 'mon/Mon#1', '예전 값 그대로(저장하지 않았다)');
  assert.equal(A.listAccts().find((x) => x.kind === 'bm-linux').verifiedAt ?? null, null, '확인 표시 없음');
  // 대상 전용 계정 — 그 서버로 먼저 확인
  r = await OPS.saveServerOwn({ serverId: a, expectAddr: addrOf(a), input: { auth: 'password', username: 'svc', password: 'Own#1' }, by: 'own' });
  assert.deepEqual([r.ok, r.code], [false, 'verify-failed'], JSON.stringify(r).slice(0, 300));
  assert.equal(at(a), 'mon/Mon#1');
  const u = U.usageRows().find((x) => x.fingerprint === U.ownUseFingerprint(a));
  assert.equal(u?.lastOkAt ?? 0, 0, '‘마지막 성공’ 이 남지 않는다');
  // 접속 시험(가져오기 뒤 확인 · 화면의 시험 — testTarget)
  const t = await OPS.testTarget({ serverId: a, by: 'own' });
  assert.deepEqual([t.ok, t.kind], [false, 'pw-unasked'], JSON.stringify(t).slice(0, 300));
  assert.deepEqual(H.seen, [], '어느 길에서도 비밀번호가 나가지 않았다');
  assert.equal((ST.listAccountStops() || []).length, 0);
  // 대조 — 비밀번호를 묻는 서버면 예전대로 확인하고 저장한다
  H.none = false; H.ok = (u2, p) => p === 'Mon#2' || p === 'Mon#1';
  r = await acct({ password: 'Mon#2' }, { verifyServerId: b });
  assert.equal(r.ok, true, r.reason); assert.ok(r.account.verifiedAt); assert.equal(at(a), 'mon/Mon#2');
  assert.deepEqual(H.seen, ['mon/Mon#2']);
});

// 키볼트 단계 1 — 변이 검증에서 살아남은 것을 잡는 시험(폴러 · 서버 접속 · 엣지 적용 · 라우트). 설계 docs/design/key-vault/README.md §10 · 규칙 src/keyvault/CLAUDE.md.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvgapr-'));
process.env.CONFIG_DIR = DIR; process.env.AUTH_ENABLED = 'true'; process.env.DATA_SOURCE = 'live'; process.env.SETTINGS_OWNERS = 'own';
process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const { generateSecret, generateToken } = await import('../src/auth/totp.js');
const SECRET = generateSecret();
fs.writeFileSync(path.join(DIR, 'users.json'), JSON.stringify({ users: [{ username: 'own', role: 'admin', totpEnabled: true, totpSecret: SECRET }, { username: 'adm', role: 'admin' }] }));
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const BM = await import('../src/bmstor/registry.js'); const KDB = await import('../src/keyvault/db.js'); const REFS = await import('../src/bmusage/onboard/refs.js');
const KS = await import('../src/bmusage/onboard/keyStore.js'); const ST = await import('../src/sshaccess/state.js'); const SVC = await import('../src/sshaccess/service.js');
const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }] };
async function api(t) {
  const express = (await import('express')).default; const { api: router } = await import('../src/routes/api.js');
  const USERS = { own: { username: 'own', role: 'admin', scope: null }, adm: { username: 'adm', role: 'admin', scope: null } };
  const app = express(); app.use(express.json()); app.use((req, _r, next) => { req.user = USERS[req.headers['x-u']] || null; next(); }); app.use('/api', router);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); t.after(() => srv.close());
  return async (u, method, p, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api${p}`, { method, headers: { 'x-u': u, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const txt = await r.text(); let j = {}; try { j = JSON.parse(txt); } catch { /* */ } return { s: r.status, j, txt }; };
}
function breakVault() {
  const again = () => { VAULT.saveSecretsPolicy({ mode: 'plain' }); BM.listBmServersRaw(); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); };
  KDB._resetVaultDbForTest(); const F = KDB.FILE(); const good = fs.readFileSync(F); for (const f of [`${F}-wal`, `${F}-shm`]) fs.rmSync(f, { force: true });
  fs.writeFileSync(F, Buffer.from('이것은 데이터베이스가 아니다'.repeat(200))); again();
  return () => { KDB._resetVaultDbForTest(); fs.writeFileSync(F, good); again(); };
}
const failCommit = () => { const o = KDB.openVaultDb(); const exec = o.db.conn.exec.bind(o.db.conn); o.db.conn.exec = (sql) => { if (sql === 'COMMIT') { const e = new Error('disk full'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = 13; throw e; } return exec(sql); }; return () => { o.db.conn.exec = exec; }; };
const raw = (id) => BM.listBmServersRaw().find((s) => s.id === id);
let n = 0; const mk = (over = {}) => { n += 1; const r = BM.saveBmServer({ name: `g${n}`, host: `10.66.0.${n}`, port: 22, username: 'root', mounts: ['/'], password: 'Gap#1', enabled: true, ...over }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const clean = () => { for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id); };
const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
const closedPort = async () => { const s = net.createServer(); await new Promise((r) => s.listen(0, '127.0.0.1', r)); const p = s.address().port; await new Promise((r) => s.close(r)); return p; };

test('H1 주기 수집(사람이 누른 것이 아님) — 못 읽는 동안에도 인증 정지 기록을 풀지 않는다', async () => {
  clean(); const P = await import('../src/bmstor/poller.js'); const id = mk({ host: '127.0.0.1', port: await closedPort() });
  P.bmstorNoteManualAuth(raw(id), { rejected: true }); assert.ok(P.bmstorAuthStopFor(raw(id)), '전제');
  const restore = breakVault(); try { await P.bmCollectNow('interval'); } finally { restore(); }
  assert.ok(P.bmstorAuthStopFor(raw(id)), '돌아온 뒤에도 정지(거부된 비밀번호를 다시 보내지 않는다)');
});
test('H2 정지된 엣지 서버 — 못 읽는 동안 늦게 온 거부 회신이 정지 기록을 빈 비밀번호로 덮지 않는다', async () => {
  clean(); const P = await import('../src/bmstor/poller.js'); const id = mk({ agent: 'edgeA' });
  P.bmstorNoteManualAuth(raw(id), { rejected: true }); assert.ok(P.bmstorAuthStopFor(raw(id)), '전제');
  const restore = breakVault(); try { P.applyBmstorResults('edgeA', [{ id, ok: false, error: 'All configured authentication methods failed', authFailed: true, mounts: [] }]); } finally { restore(); }
  assert.ok(P.bmstorAuthStopFor(raw(id)));
});
test('H3 bmusage — 못 읽은 서버로는 정지 기록을 묻지도 남기지도 않는다(돌아온 뒤 정지 그대로)', async () => {
  const U = await import('../src/bmusage/poller.js'); const good = { key: 'TAG-KV', name: 'x', osHost: { id: 'x', host: '10.0.0.9', port: 22, username: 'root', password: 'P#1' } };
  U.recordOsAuthOutcome(good, { ok: false, errorText: 'All configured authentication methods failed' }); assert.ok(U.osAuthStopFor(good), '전제');
  const [lost] = REFS.withResolvedAuth([{ ...good.osHost, password: '', vaultIssue: 'vault-unreadable' }], { feature: 'bm-usage' });
  assert.equal(U.osAuthStopFor({ ...good, osHost: lost }), null); assert.ok(U.osAuthStopFor(good), '정지가 풀리지 않았다');
});
test('H4 키로 접속하는 서버에 남아 있던 옛 비밀번호를 못 읽어도 키 접속은 이어진다', async () => {
  clean(); const k = KS.addKey({ name: 'gapkey', privateKey: pem() }, { by: 'own' }); assert.equal(k.ok, true, k.reason); const id = mk(); assert.equal(BM.setBmServerKeyRef(id, k.key.id).ok, true);
  const restore = breakVault(); try { const s = raw(id); assert.equal(s.vaultIssue, 'vault-unreadable'); const [r] = REFS.withResolvedAuth([s], { feature: 'bm-storage' }); assert.equal(r.authError, undefined, r.authError); assert.ok(r.privateKey); assert.equal(REFS.authLabelOf(s).kind, 'key'); } finally { restore(); }
});
test('H5 서버 접속 화면 — 못 읽은 서버는 ‘비밀번호 있음 · 못 읽음’ 이고, 되돌리기 승인은 물려받을 계정을 먼저 확인한다', async () => {
  clean(); const port = await closedPort(); const acc = KS.saveAccount({ name: 'gap-acc', kind: 'os', corp: 'vcA', username: 'mon', password: 'Acc#1' }, { by: 'own' }); assert.equal(acc.ok, true, acc.reason);
  assert.equal(ST.setAssign('vcA', 'linux', { account: acc.account.id, auth: '' }, { by: 'own' }).ok, true);
  const id = mk({ host: '127.0.0.1', port, vcenterId: 'vcA' }); assert.equal(BM.setBmServerOs(id, 'linux').ok, true);
  const restore = breakVault();
  try {
    const v = (await SVC.buildView()).servers.find((s) => s.id === id); assert.equal(v.hasPassword, true); assert.equal(v.vaultIssue, 'vault-unreadable'); assert.equal(v.keyMode, 'password'); assert.equal(v.source, 'own');
    assert.equal(REFS.authLabelOf(raw(id)).kind, 'password');
    const r = await SVC.approveInherit({ ids: [id], expectAddrs: { [id]: v.addr }, expectKeys: { [id]: v.inheritKey }, clearOwn: true, by: 'own' });
    assert.equal(r.code, 'verify-failed', JSON.stringify(r));
  } finally { restore(); }
  assert.equal(raw(id).password, 'Gap#1');
});
test('H6 엣지 적용 — 빠진 행 제거의 쓰기가 실패하면(키볼트) 던지지 않고 만든 항목 목록에 남긴다', async () => {
  clean(); const EA = await import('../src/bmusage/onboard/edgeApply.js'); const RUN = await import('../src/bmusage/onboard/onboardRun.js'); const D = await RUN.defaultOnboardDeps();
  const o = { D, corps: [{ id: 'vcA', name: 'KR-SEL' }], myCorps: ['vcA'], pending: [], currentTargets: async () => ({ targets: [], skipped: [] }) }; const row = (name, ip) => ({ name, corp: 'vcA', osHost: ip, osUser: 'mon', mounts: ['/'], enabled: true, bindOk: true });
  const a = await EA.applyEdgeDeployment([row('ed-1', '10.41.0.1'), row('ed-2', '10.41.0.2')], { ...o, sig: '1'.repeat(32) }); assert.equal(a.ok, true, JSON.stringify(a)); assert.equal(a.applied, 2, JSON.stringify(a));
  const BM2 = { ...D.BM, applyBmServerBatch: (inputs, x) => { if (x?.removeIds?.length) throw Object.assign(new Error('x'), { code: 'keyvault-write-failed' }); return D.BM.applyBmServerBatch(inputs, x); } };
  const b = await EA.applyEdgeDeployment([row('ed-1', '10.41.0.1')], { ...o, D: { ...D, BM: BM2 }, sig: '2'.repeat(32) }); assert.equal(b.ok, false); assert.equal(b.removed, 0);
  assert.ok(EA.readAppliedState().state.created['ed-2']?.os, '다음 인출에 다시 지울 수 있게 남는다'); assert.notEqual(EA.readAppliedState().state.appliedSig, '2'.repeat(32));
});
test('H7 라우트 — 쓰는 도중 실패(디스크)는 새 비밀번호 저장만 503 과 사유(삭제는 된다) · 공백뿐인 비밀번호도 소유자 게이트', async (t) => {
  clean(); const call = await api(t); const id = mk(); const s = raw(id); const b = { id, name: s.name, host: s.host, port: 22, username: 'root', mounts: ['/'] };
  const sp = await call('adm', 'POST', '/tools/bm-storage/servers', { ...b, password: '   ' }); assert.equal(sp.s, 403); assert.equal(raw(id).password, 'Gap#1');
  const left = 30_000 - (Date.now() % 30_000); if (left < 5000) await new Promise((r) => setTimeout(r, left + 50));
  const code = generateToken(SECRET, { counter: Math.floor(Date.now() / 30_000) }); const undo = failCommit();
  try {
    const r = await call('own', 'POST', '/tools/bm-storage/servers', { ...b, password: 'New#1', otp: code }); assert.equal(r.s, 503, r.txt.slice(0, 200)); assert.equal(r.j.code, 'keyvault-write-failed'); assert.equal(r.txt.includes('New#1'), false); assert.equal(raw(id).password, 'Gap#1');
    const d = await call('adm', 'DELETE', `/tools/bm-storage/servers/${id}`); assert.equal(d.s, 200, d.txt.slice(0, 200)); assert.equal(raw(id), undefined);
    assert.ok(BM.bmVaultStatus().pending, '저장소에 남은 줄은 다음 쓰기가 지운다 — 화면이 안다');
  } finally { undo(); }
});
test('H8 상태 화면 — 지정은 있는데 승인하지 않은 서버는 ‘승인 대기’ 로 센다', async () => {
  clean(); const r = BM.saveBmServer({ name: 'w1', host: '10.66.9.9', username: 'root', mounts: ['/'], vcenterId: 'vcA' }); BM.setBmServerOs(r.server.id, 'linux');
  const { buildKeyVaultView } = await import('../src/keyvault/index.js'); const c = buildKeyVaultView().kinds[0].counts; assert.equal(c.waiting, 1); assert.equal(c.none, 0);
});

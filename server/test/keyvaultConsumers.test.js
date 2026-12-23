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
  const restore = breakVault(); try { const s = raw(id); assert.equal(s.vaultIssue, 'vault-unreadable'); assert.deepEqual(BM.bmServerRawOf(id), s, '한 대만 읽어도 같은 답 — 못 읽은 값을 등록부의 옛 칸으로 채우지 않는다'); const [r] = REFS.withResolvedAuth([s], { feature: 'bm-storage' }); assert.equal(r.authError, undefined, r.authError); assert.ok(r.privateKey); assert.equal(REFS.authLabelOf(s).kind, 'key'); } finally { restore(); }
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
test('H9 ‘이번 한 번만 쓸 비밀번호’ 의 로그인 이름 — 물려받은 계정 이름으로 · 계정이 정지 중이어도 root 로 보내지 않는다 · 이름을 모르면 거절', async () => {
  clean(); const acc = KS.saveAccount({ name: 'once-inh', kind: 'os', corp: 'vcA', username: 'mon', password: 'Acc#2' }, { by: 'own' }).account; assert.equal(ST.setAssign('vcA', 'linux', { account: acc.id, auth: '' }, { by: 'own' }).ok, true);
  const s = (o) => ({ id: 'x', host: '10.66.1.1', port: 22, username: 'root', vcenterId: 'vcA', os: 'linux', password: '', ...o }); const withInherit = (o) => { const b = s(o); return { ...b, inherit: { key: BM.inheritKeyOf(b), at: 1, by: 'own' } }; };
  assert.deepEqual(REFS.onceLoginOf(withInherit()), { ok: true, username: 'mon' }, '물려받는 서버');
  assert.deepEqual(REFS.onceLoginOf(s({ username: 'admin1' })), { ok: true, username: 'admin1' }, '승인하지 않은 서버는 서버 칸 이름');
  assert.deepEqual(REFS.onceLoginOf(s({ credRef: acc.id, vaultIssue: 'vault-unreadable' })), { ok: true, username: 'mon' }, '직접 지정');
  ST.setAccountStop(acc.id, { version: KS.accountSecretVersion(KS.accountById(acc.id)), server: 'x' }); assert.equal(REFS.resolveOsAuth(s({ credRef: acc.id })).ok, false, '전제 — 저장된 비밀번호로는 붙지 않는다');
  assert.equal(REFS.onceLoginOf(s({ credRef: acc.id })).username, 'mon'); assert.equal(REFS.onceLoginOf(withInherit()).username, 'mon');
  const no = REFS.onceLoginOf(s({ credRef: `a_${'f'.repeat(12)}` })); assert.equal(no.ok, false); assert.equal(no.code, 'account-missing'); assert.equal(no.username, undefined);
  const src = fs.readFileSync(new URL('../src/sshaccess/service.js', import.meta.url), 'utf8'); assert.match(src, /REFS\.onceLoginOf\(s\)/, '1회 비밀번호 접속이 이 판정을 쓴다');
});
test('H10 키를 못 찾는 주기가 지나가도 — 거부된 키로 멈춘 기록이 풀리지 않는다(두 폴러)', async () => {
  clean(); const P = await import('../src/bmstor/poller.js'); const U = await import('../src/bmusage/poller.js');
  const k = KS.addKey({ name: 'gapkey2', privateKey: pem() }, { by: 'own' }); assert.equal(k.ok, true, k.reason); const id = mk({ host: '127.0.0.1', port: await closedPort() }); assert.equal(BM.setBmServerKeyRef(id, k.key.id).ok, true);
  const [good] = REFS.withResolvedAuth([raw(id)], { feature: 'bm-storage' }); assert.ok(good.keyFingerprint); P.bmstorNoteManualAuth(good, { rejected: true }); assert.ok(P.bmstorAuthStopFor(good), '전제');
  const tg = (o) => ({ key: 'TAG-K2', name: 'x', osHost: o }); U.recordOsAuthOutcome(tg(good), { ok: false, errorText: 'All configured authentication methods failed' }); assert.ok(U.osAuthStopFor(tg(good)), '전제');
  const [miss] = REFS.withResolvedAuth([{ ...raw(id), keyRef: `k_${'e'.repeat(12)}` }], { feature: 'bm-storage' }); assert.ok(miss.authErrorCode); assert.equal(miss.keyFingerprint, undefined);
  assert.equal(U.osAuthStopFor(tg(miss)), null); assert.ok(U.osAuthStopFor(tg(good)), '사용률 폴러의 정지가 남아 있다');
  BM.setBmServerKeyRef(id, `k_${'e'.repeat(12)}`); await P.bmCollectNow('interval'); BM.setBmServerKeyRef(id, k.key.id);
  assert.ok(P.bmstorAuthStopFor(REFS.withResolvedAuth([raw(id)], { feature: 'bm-storage' })[0]), '스토리지 폴러의 정지가 남아 있다');
});
test('H11 상태 화면 — 키 · 공통 계정을 직접 지정한 서버는 남아 있는 비밀번호가 있어도(못 읽어도) ‘공통 계정 · 키’ 하나로만 센다', async () => {
  clean(); const k = KS.addKey({ name: 'h9key', privateKey: pem() }, { by: 'own' }); assert.equal(k.ok, true, k.reason); const acc = KS.saveAccount({ name: 'h9acc', kind: 'os', username: 'mon', password: 'Acc#1' }, { by: 'own' }); assert.equal(acc.ok, true, acc.reason);
  mk(); mk({ keyRef: k.key.id, bindApproved: true }); mk({ credRef: acc.account.id, bindApproved: true }); const { buildKeyVaultView } = await import('../src/keyvault/index.js');
  const c = () => { const { targets, own, shared, unread, none } = buildKeyVaultView().kinds[0].counts; return { targets, own, shared, unread, none }; };
  assert.deepEqual(c(), { targets: 3, own: 1, shared: 2, unread: 0, none: 0 }); const restore = breakVault(); try { assert.deepEqual(c(), { targets: 3, own: 0, shared: 2, unread: 1, none: 0 }); } finally { restore(); }
});
test('H12 틀린 주소에서 거부된 서버 — 주소를 고치고 같은 비밀번호를 다시 넣으면(두 번에 나눠서도 · 한 번에도) 정지가 풀린다 · 주소가 그대로면 정지 그대로(두 폴러)', async () => {
  const P = await import('../src/bmstor/poller.js'); const U = await import('../src/bmusage/poller.js'); const rej = 'All configured authentication methods failed'; const tg = (o) => ({ key: 'TAG-MV', name: 'x', osHost: o });
  for (const split of [true, false]) {
    clean(); const id = mk({ host: '127.0.0.1', port: await closedPort(), password: 'Right#1' }); const before = raw(id); const body = { id, name: before.name, host: '127.0.0.1', username: 'root', mounts: ['/'], enabled: true };
    P.bmstorNoteManualAuth(before, { rejected: true }); U.recordOsAuthOutcome(tg(before), { ok: false, errorText: rej }); assert.ok(P.bmstorAuthStopFor(before) && U.osAuthStopFor(tg(before)), '전제');
    BM.saveBmServer({ ...body, port: before.port, name: '이름만' }); assert.ok(P.bmstorAuthStopFor(raw(id)) && U.osAuthStopFor(tg(raw(id))), '이름만 고치면 그대로 멈춘다');
    const port = await closedPort();
    if (split) { BM.saveBmServer({ ...body, port }); assert.equal(raw(id).password, '', '전제 — 주소가 바뀌면 폐기'); await P.bmCollectNow('interval'); BM.saveBmServer({ ...body, port, password: 'Right#1' }); }
    else BM.saveBmServer({ ...body, port, password: 'Right#1' });
    assert.equal(P.bmstorAuthStopFor(raw(id)), null, `스토리지 폴러 split=${split}`); assert.equal(U.osAuthStopFor(tg(raw(id))), null, `사용률 폴러 split=${split}`);
  }
});
test('H13 정지 기록의 접속처 — 새 접속처의 거부는 횟수를 새로 센다 · 접속처를 모르는 예전 기록은 예전 판정 그대로 · 기록에 주소 원문이 없다', async () => {
  const { createAuthGuard } = await import('../src/util/authGuard.js'); const file = 'kv-addr-stops.json'; const F = path.join(DIR, file); const d = (addr) => ({ id: 's1', username: 'root', password: 'P#1', ...(addr ? { addr } : {}) });
  const G = createAuthGuard({ file }); assert.equal(G.markAuthStopped('s1', d('10.1.1.1:22|root'), 'x').attempts, 1); assert.equal(G.markAuthStopped('s1', d('10.1.1.1:22|root'), 'x').attempts, 2); assert.equal(fs.readFileSync(F, 'utf8').includes('10.1.1.1'), false);
  assert.ok(G.peekAuthStop(d('10.1.1.1:22|root'))); assert.equal(G.peekAuthStop(d('10.1.1.2:22|root')), null); assert.ok(G.peekAuthStop(d('')), '접속처를 주지 않는 도구는 자격만 본다');
  assert.equal(G.markAuthStopped('s1', d('10.1.1.2:22|root'), 'x').attempts, 1); assert.ok(G.authStopFor(d('10.1.1.2:22|root'))); assert.equal(G.authStopFor(d('10.1.1.3:22|root')), null); assert.equal(G.authStopFor(d('10.1.1.2:22|root')), null, '다른 접속처를 물으면 기록이 풀린다');
  G.markAuthStopped('s1', d(''), 'x'); assert.ok(G.authStopFor(d('10.1.1.9:22|root')), '예전 기록(접속처 없음)은 자격이 같으면 그대로 멈춘다');
});
/** 저장된 계정 · 키의 봉인만 상하게(암호화 키가 바뀐 것처럼) — 되돌리는 함수를 준다. */
const bustStore = (pick) => { const F = path.join(DIR, 'ssh-keys.json'); const good = fs.readFileSync(F, 'utf8'); const j = JSON.parse(good); for (const o of [...j.accounts, ...j.keys]) for (const k of ['password', 'privateKey', 'passphrase']) if (o[k] && pick(o)) o[k] = `${o[k].slice(0, -6)}${o[k].endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'}`; fs.writeFileSync(F, JSON.stringify(j)); KS._resetKeyStoreForTest(); return () => { fs.writeFileSync(F, good); KS._resetKeyStoreForTest(); }; };
test('H14 공통 계정의 비밀번호를 못 풀면 — 이 서버의 비밀번호를 그 계정 이름으로 보내지 않는다 · 키만 있는 계정 + 비밀번호 고정은 예전 그대로', async () => {
  clean(); const key = KS.addKey({ name: 'gapkey4', privateKey: pem() }, { by: 'own' }).key; const acc = (name, o) => { const r = KS.saveAccount({ name, kind: 'os', username: 'mon', ...o }, { by: 'own' }); assert.equal(r.ok, true, r.reason); return r.account.id; };
  const pw = acc('lost-pw', { password: 'Acc#9' }); const ko = acc('lost-ko', { keyRef: key.id }); const both = acc('lost-both', { keyRef: key.id, password: 'Acc#8' });
  const s = (o) => ({ id: 'x', host: '10.66.1.1', port: 22, username: 'root', password: 'Srv#1', ...o }); const go = (o) => { const a = REFS.resolveOsAuth(s(o)); return a.ok ? `${a.username}/${a.password || a.authKind}` : a.code; };
  assert.deepEqual([go({ credRef: pw }), go({ credRef: ko, osAuth: 'password' }), go({ credRef: both, osAuth: 'password' }), go({ credRef: both })], ['mon/Acc#9', 'mon/Srv#1', 'mon/Acc#8', 'mon/key'], '전제');
  const undo = bustStore((o) => !!o.password); try {
    assert.equal(KS.accountPasswordLost(pw), true); assert.equal(KS.accountPasswordLost(ko), false);
    assert.deepEqual([go({ credRef: pw }), go({ credRef: ko, osAuth: 'password' }), go({ credRef: both, osAuth: 'password' }), go({ credRef: both })], ['account-secret-lost', 'mon/Srv#1', 'account-secret-lost', 'mon/key']);
    const [w] = REFS.withResolvedAuth([s({ credRef: pw })], { feature: 'bm-storage' }); assert.deepEqual([w.password, w.authErrorCode], ['', 'account-secret-lost']); assert.match(w.authError, /암호화 키를 되돌리/);
  } finally { undo(); }
  assert.equal(go({ credRef: pw }), 'mon/Acc#9'); assert.equal(KS.accountPasswordLost(pw), false);
});
test('H15 상태 화면의 셈은 실제 해석 결과다 — 키 · 공통 계정의 비밀도 못 풀면 ‘영향 없음’ 이 아니다 · 키만 있는 계정 + 비밀번호 고정은 자기 비밀번호로 센다', async () => {
  clean(); const { buildKeyVaultView } = await import('../src/keyvault/index.js'); const key = KS.addKey({ name: 'gapkey5', privateKey: pem() }, { by: 'own' }).key; const ko = KS.saveAccount({ name: 'use-ko', kind: 'os', username: 'mon', keyRef: key.id }, { by: 'own' }).account.id; const pw = KS.saveAccount({ name: 'use-pw', kind: 'os', username: 'mon', password: 'Acc#7' }, { by: 'own' }).account.id;
  const sv = (o) => ({ id: 'x', host: '10.66.1.1', port: 22, username: 'root', password: 'Srv#1', ...o });
  const uses = () => [sv({}), sv({ keyRef: key.id }), sv({ keyRef: key.id, osAuth: 'password' }), sv({ credRef: ko, osAuth: 'password' }), sv({ credRef: ko }), sv({ credRef: pw }), sv({ credRef: pw, password: '', vaultIssue: 'vault-value-lost' })].map(REFS.ownPasswordUse);
  assert.deepEqual(uses(), ['used', 'idle', 'used', 'used', 'idle', 'idle', 'idle']);
  const undo = bustStore(() => true); try { assert.deepEqual(uses(), ['used', 'blocked', 'used', 'used', 'blocked', 'blocked', 'blocked']); } finally { undo(); }
  const a = mk(); BM.setBmServerKeyRef(a, key.id); const v = buildKeyVaultView(); assert.equal(v.bm.shadowed, 1); assert.deepEqual([v.kinds[0].counts.own, v.kinds[0].counts.shared], [0, 1]); assert.equal(v.bm.lostBlocked, 0);
});
/* 세 번째 반증(2026-12-23)에서 재현된 것 — 접속하는 쪽. */
const denied = (id) => ({ id, ok: false, error: 'All configured authentication methods failed', authFailed: true, mounts: [] });
test('K1 엣지가 수집하는 서버 — 주소를 고치고 같은 비밀번호를 넣으면 정지가 풀린다 · 잡을 보낸 뒤 고친 서버의 늦은 회신(거부 · 성공)은 정지 기록에 쓰지 않는다', async () => {
  clean(); const P = await import('../src/bmstor/poller.js'); const id = mk({ agent: 'edgeK', host: '10.66.9.1' }); const was = { ...raw(id) };
  P.applyBmstorResults('edgeK', [denied(id)], { sent: [was] }); assert.ok(P.bmstorAuthStopFor(raw(id)), '전제: 거부 → 정지');
  assert.equal(BM.saveBmServer({ ...raw(id), host: '10.66.9.2', password: 'Gap#1' }).ok, true); assert.equal(P.bmstorAuthStopFor(raw(id)) || null, null, '다른 접속처의 거부다');
  P.applyBmstorResults('edgeK', [denied(id)], { sent: [was] }); assert.equal(P.bmstorAuthStopFor(raw(id)) || null, null, '옛 주소의 늦은 거부가 새 주소를 멈추지 않는다'); assert.equal(P.getBmLatest().get(id).ok, false, '결과 자체는 반영한다');
  const now = { ...raw(id) }; P.applyBmstorResults('edgeK', [denied(id)], { sent: [now] }); assert.ok(P.bmstorAuthStopFor(raw(id)), '지금 자격의 거부는 멈춘다');
  P.applyBmstorResults('edgeK', [{ id, ok: true, mounts: [] }], { sent: [was] }); assert.ok(P.bmstorAuthStopFor(raw(id)), '옛 주소의 늦은 성공이 정지를 풀지 않는다');
  P.applyBmstorResults('edgeK', [{ id, ok: true, mounts: [] }], { sent: [{ ...now, password: 'Other#1' }] }); assert.ok(P.bmstorAuthStopFor(raw(id)), '옛 비밀번호 · 옛 계정의 회신도 같다'); P.applyBmstorResults('edgeK', [{ id, ok: true, mounts: [] }], { sent: [{ ...now, username: 'was' }] }); assert.ok(P.bmstorAuthStopFor(raw(id)));
  P.applyBmstorResults('edgeK', [{ id, ok: true, mounts: [] }], { sent: [now] }); assert.equal(P.bmstorAuthStopFor(raw(id)) || null, null);
  P.applyBmstorResults('edgeK', [denied(id)]); assert.ok(P.bmstorAuthStopFor(raw(id)), '보낸 것을 모르면 지금 자격의 회신으로 본다');
});
test('K1b 중앙 라우트 — 회신을 반영할 때 그 잡에 실어 보낸 자격을 함께 넘긴다(만료 뒤 늦은 회신 포함)', async (t) => {
  clean(); const P = await import('../src/bmstor/poller.js'); const J = await import('../src/bmstor/jobs.js'); const { centralRouter } = await import('../src/routes/central.js'); const express = (await import('express')).default; const { config } = await import('../src/config.js');
  const tok = config.central?.token; if (config.central) config.central.token = 'kv-central-token-0123456789'; t.after(() => { if (config.central) config.central.token = tok; });
  const app = express(); app.use(express.json()); app.use('/api/central', centralRouter); const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); t.after(() => srv.close());
  const ack = async (reqId, results) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/central/bmstor-result`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer kv-central-token-0123456789', 'x-central-token': 'kv-central-token-0123456789' }, body: JSON.stringify({ reqId, results }) }); return [r.status, await r.text()]; };
  const id = mk({ agent: 'edgeR', host: '10.66.8.1' }); const job = () => { const s = raw(id); const q = J.enqueueBmstorJob('edgeR', [{ id: s.id, host: s.host, port: s.port, username: s.username, password: s.password, mounts: s.mounts }]); J.takeBmstorJobs('edgeR'); return q; };
  const q1 = job(); BM.saveBmServer({ ...raw(id), host: '10.66.8.2', password: 'Gap#1' }); const r1 = await ack(q1, [denied(id)]); assert.equal(r1[0], 200, r1[1]); assert.equal(P.bmstorAuthStopFor(raw(id)) || null, null, '잡을 보낸 뒤 주소가 바뀌었다');
  const r2 = await ack(job(), [denied(id)]); assert.equal(r2[0], 200, r2[1]); assert.ok(P.bmstorAuthStopFor(raw(id)));
});
test('K2 키를 정말 잃었다고 확정하면(SECRETS_KEY_LOST=true) 공통 계정 · 키를 다시 넣을 수 있다 · 아직 다시 넣지 않은 계정은 재시작 뒤에도 ‘못 푼 비밀번호’ 다(서버 비밀번호가 그 이름으로 나가지 않는다)', async () => {
  clean(); const { buildKeyVaultView } = await import('../src/keyvault/index.js'); const key = KS.addKey({ name: 'k2key', privateKey: pem() }, { by: 'own' }).key; const acc = (name, o) => KS.saveAccount({ name, kind: 'os', username: 'mon', ...o }, { by: 'own' }).account.id;
  const a = acc('k2-a', { password: 'Acc#1' }); const both = acc('k2-both', { keyRef: key.id, password: 'Acc#2' }); const go = (o) => { const r = REFS.resolveOsAuth({ id: 'x', host: '10.66.1.1', port: 22, username: 'root', password: 'Srv#1', ...o }); return r.ok ? `${r.username}/${r.password || r.authKind}` : r.code; };
  const undo = bustStore((o) => /^k2/.test(o.name)); try {
    const no = KS.saveAccount({ id: a, password: 'New#1' }, { by: 'own' }); assert.equal(no.code, 'secrets-undecryptable'); assert.match(no.reason, /SECRETS_KEY_LOST=true/); assert.equal(buildKeyVaultView().keyLost, false);
    process.env.SECRETS_KEY_LOST = 'true'; try {
      assert.equal(buildKeyVaultView().keyLost, true); assert.equal(KS.listAccountsRaw().length > 1, true); const r = KS.saveAccount({ id: a, password: 'New#1' }, { by: 'own' }); assert.equal(r.ok, true, r.reason); assert.equal(KS.keyStoreUndecryptable(), 0); assert.equal(go({ credRef: a }), 'mon/New#1');
      assert.equal(KS.addKey({ name: 'k2new', privateKey: pem() }, { by: 'own' }).ok, true);
    } finally { delete process.env.SECRETS_KEY_LOST; }
    for (const again of [() => {}, () => KS._resetKeyStoreForTest()]) { again(); assert.equal(KS.accountPasswordLost(both), true); assert.equal(go({ credRef: both, osAuth: 'password' }), 'account-secret-lost'); assert.equal(go({ credRef: a }), 'mon/New#1'); assert.equal(KS.publicAccountView(KS.accountById(both)).passwordLost, true); }
    const s = KS.saveAccount({ id: both, password: 'New#2', keyRef: '' }, { by: 'own' }); assert.equal(s.ok, true, s.reason); assert.equal(go({ credRef: both, osAuth: 'password' }), 'mon/New#2'); assert.equal(KS.accountPasswordLost(both), false); KS._resetKeyStoreForTest(); assert.equal(KS.accountPasswordLost(both), false);
  } finally { undo(); }
});
test('K5 · K8 화면의 셈 — 비밀번호를 쓰게 해 두고 비밀번호가 없는 서버는 ‘전용 계정’ 이 아니라 ‘계정 없음’ · 셈이 passphrase 키를 풀지 않는다', async () => {
  clean(); const { buildKeyVaultView } = await import('../src/keyvault/index.js'); const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem', cipher: 'aes-128-cbc', passphrase: 'pp' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const kr = KS.addKey({ name: 'k8key', privateKey, passphrase: 'pp' }, { by: 'own' }); assert.equal(kr.ok, true, kr.reason); const ko = KS.saveAccount({ name: 'k8-ko', kind: 'os', username: 'mon', keyRef: kr.key.id }, { by: 'own' }).account.id;
  const pinned = mk({ password: '' }); BM.setBmServerCredRef(pinned, ko); assert.equal(BM.saveBmServer({ ...raw(pinned), osAuth: 'password', bindApproved: true }).ok, true); const s = raw(pinned); assert.deepEqual([s.osAuth, s.password, REFS.ownPasswordUse(s)], ['password', '', 'used'], '전제');
  const byKey = mk(); BM.setBmServerKeyRef(byKey, kr.key.id); REFS._resetParsedKeysForTest(); const c = buildKeyVaultView().kinds[0].counts; assert.deepEqual([c.targets, c.own, c.shared, c.none], [2, 0, 1, 1]); assert.equal(REFS._parsedKeyStats().parses, 0, '키를 풀지 않는다');
  const p = REFS.resolveOsAuth(raw(byKey), { peek: true }); assert.deepEqual([p.ok, p.authKind, p.privateKey, p.passphrase], [true, 'key', undefined, undefined]); assert.equal(REFS.resolveOsAuth(raw(byKey)).ok, true); assert.equal(REFS._parsedKeyStats().parses, 1, '접속할 때는 푼다');
});
test('K7 · K9 기동 때 저장소가 잠겨 있으면 ‘파일을 옮기세요’ 라고 하지 않는다 · 평문 포탈에 남은 못 푸는 암호문은 ‘계정 없음’ 이 아니라 ‘읽지 못함’ 이다', async () => {
  clean(); const { buildKeyVaultView } = await import('../src/keyvault/index.js'); const id = mk(); mk({ password: 'Gap#2' });
  const { DatabaseSync } = (await import('node:module')).createRequire(import.meta.url)('node:sqlite'); KDB._resetVaultDbForTest(); const held = new DatabaseSync(KDB.FILE()); held.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; INSERT OR REPLACE INTO meta(k, v) VALUES(\'zz\', \'1\')');
  const KI = await import('../src/bmstor/registry.js?locked=1'); assert.equal(KI.bmVaultStatus().issue?.code ?? KI.bmVaultStatus().pending?.code, 'locked', '전제'); const again = () => { VAULT.saveSecretsPolicy({ mode: 'plain' }); BM.listBmServersRaw(); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); };
  try { again(); const v = buildKeyVaultView(); assert.equal(v.rebuildGuide, '', JSON.stringify(v.bm.issue)); } finally { held.exec('ROLLBACK'); held.close(); KDB._resetVaultDbForTest(); again(); }
  const restore = breakVault(); try { assert.match(buildKeyVaultView().rebuildGuide, /다른 곳으로 옮기/); } finally { restore(); }
  const F = path.join(DIR, 'bm-storage.json'); const j = JSON.parse(fs.readFileSync(F, 'utf8')); const s = j.servers.find((x) => x.id === id); assert.match(s.password, /^enc\$1\$/); s.password = `${s.password.slice(0, -6)}${s.password.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'}`; const good = fs.readFileSync(F);
  const child = path.join(DIR, 'plain-left'); fs.mkdirSync(child, { recursive: true }); for (const f of ['secrets-key', 'users.json']) if (fs.existsSync(path.join(DIR, f))) fs.copyFileSync(path.join(DIR, f), path.join(child, f)); fs.writeFileSync(path.join(child, 'bm-storage.json'), JSON.stringify(j)); for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(child, f), JSON.stringify({ mode: 'plain', level: 1 }));
  const { execFileSync } = await import('node:child_process'); const url = new URL('../src/keyvault/index.js', import.meta.url).href;
  const out = JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `console.warn = () => {}; console.log = () => {}; const V = await import(${JSON.stringify(url)}); const v = V.buildKeyVaultView(); process.stdout.write(JSON.stringify([v.bm.mode, v.kinds[0].counts])); process.exit(0);`], { env: { ...process.env, CONFIG_DIR: child }, encoding: 'utf8' }));
  assert.equal(out[0], 'off'); assert.deepEqual([out[1].targets, out[1].own, out[1].unread, out[1].none], [2, 1, 1, 0]); fs.writeFileSync(F, good);
});

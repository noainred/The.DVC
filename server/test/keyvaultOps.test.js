// 키볼트 단계 2 — 화면이 바꾸는 것(keyvault/ops.js): 구분 전체 계정 · 대상 전용 계정 · 구분 바꾸기 · 구분 관리. 확인 로그인은 가짜 SSH 서버가 받은 것으로 센다(몇 번 · 어느 서버 · 어떤 자격).
//   규칙: 바로 걸리는 서버가 있으면 한 대 먼저 로그인 · 실패하면 저장하지 않음 · 다시 시도하지 않음 · dryRun 은 로그인도 쓰기도 하지 않음 · 응답에 비밀 없음. 설계 docs/design/key-vault/README.md §11.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvops-'));
process.env.CONFIG_DIR = DIR; process.env.DATA_SOURCE = 'live'; process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const OPS = await import('../src/keyvault/ops.js'); const A = await import('../src/keyvault/accounts.js'); const { isDefaultCred } = await import('../src/keyvault/defaultCreds.js');
const BM = await import('../src/bmstor/registry.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const SVC = await import('../src/sshaccess/service.js');
const ST = await import('../src/sshaccess/state.js'); const U = await import('../src/sshaccess/usage.js'); const DC = await import('../src/datacenter/store.js');
const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
for (const id of ['dca', 'dcb']) assert.equal(DC.addDatacenter({ id, name: id.toUpperCase() }).ok, true);
for (const [v, d] of [['vcA', 'dca'], ['vcB', 'dcb']]) assert.equal(DC.setVcenterDatacenter(v, d).ok, true);

/** 가짜 SSH 서버 하나가 127.0.0.0/8 전부를 받는다 — 서버마다 다른 루프백 주소. seen = ['주소 계정/비밀번호|key'], ok(주소, 계정, 비밀번호|'key') 가 참이면 들인다. */
const H = { seen: [], ok: () => true };
const hostKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const conns = new Set();
const srv = new ssh2.Server({ hostKeys: [hostKey] }, (c) => { const at = String(c._sock?.localAddress || '').replace('::ffff:', ''); conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', (x) => { if (x.method === 'none') return x.reject(['password', 'publickey']); const cred = x.method === 'password' ? x.password : 'key'; if (x.method === 'password' || x.signature) H.seen.push(`${at} ${x.username}/${cred}`); return H.ok(at, x.username, cred) ? x.accept() : x.reject(['password', 'publickey']); });
  c.on('ready', () => c.on('session', (ok) => ok().on('exec', (go) => { const s = go(); s.write('ok\n'); s.exit(0); s.end(); }))); });
await new Promise((r) => srv.listen(0, '0.0.0.0', r)); const PORT = srv.address().port; test.after(() => { for (const c of conns) c.end(); srv.close(); });
const logins = async (fn) => { const n = H.seen.length; const r = await fn(); return [r, H.seen.slice(n)]; };

let n = 1;
const raw = (id) => BM.listBmServersRaw().find((s) => s.id === id); const addrOf = (id) => { const s = raw(id); return addrKey(s.host, s.port, s.username); };
const mk = (over = {}) => { n += 1; const r = BM.saveBmServer({ name: `s${n}`, host: `127.0.1.${n}`, port: PORT, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...over }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const hostOf = (id) => raw(id).host;
const approve = (id, dc = 'dca') => { const r = BM.setBmServersInherit([{ id, expectAddr: addrOf(id), expectKey: BM.inheritKeyOf(raw(id)), dc }], { by: 'own' }); assert.equal(r.done.length, 1, JSON.stringify(r)); };
const at = (id, o = { feature: 'bm-usage' }) => { const a = REFS.resolveOsAuth(raw(id), o); return a.ok ? `${a.username}/${a.password || 'key'}` : a.code; };
const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
/** 저장 — 그 법인 · 구분에 이미 계정이 있으면 그 계정을 여는 화면처럼 id 를 붙인다(id: '' 를 주면 붙이지 않는다). */
const acct = (o = {}, rest = {}) => { const id = A.listAccts().find((x) => x.corp === (o.corp || 'dca') && x.kind === (o.kind || 'bm-linux'))?.id; return OPS.saveKindAccount({ input: { ...(id ? { id } : {}), corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'mon', password: 'Mon#1', ...o }, by: 'own', ...rest }); };
const noSecret = (r, ...xs) => { const s = JSON.stringify(r); for (const x of ['Mon#1', 'Mon#2', 'Own#1', 'PRIVATE KEY', ...xs]) assert.ok(!s.includes(x), `응답에 비밀: ${x}`); };
function clean() {
  for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id); for (const a of A.listAccts()) A.dropAcct(a.id); for (const k of A.listKinds()) if (k.custom) A.dropKind(k.key);
  for (const x of ST.listAssign() || []) ST.setAssign(x.corp, x.level, null); for (const x of ST.listAccountStops() || []) ST.clearAccountStop(x.account); H.ok = () => true;
}

test('① 구분 전체 계정 — 아무도 바로 쓰지 않으면 로그인 없이 저장한다 · 승인 대기 대수를 말한다 · dryRun 은 아무것도 하지 않는다', async () => {
  clean(); mk(); mk(); mk({ vcenterId: 'vcB' });
  let [r, l] = await logins(() => acct({}, { dryRun: true })); assert.deepEqual([r.ok, r.dry, r.effect, l], [true, true, { uses: 0, pending: 2, moving: 0, losing: 0 }, []]); assert.equal(A.listAccts().length, 0);
  [r, l] = await logins(() => acct()); assert.equal(r.ok, true, r.reason); assert.deepEqual([r.created, r.effect.pending, l, r.account.verifiedAt], [true, 2, [], null]); noSecret(r);
});

test('② 승인된 서버에 바로 걸리는 저장 — 한 대를 고르게 하고 그 서버에 한 번만 로그인 · 거부되면 저장하지 않는다(다시 시도하지 않는다)', async () => {
  clean(); const a = mk(); const b = mk(); assert.equal((await acct()).ok, true); approve(a); approve(b); assert.equal(at(a), 'mon/Mon#1');
  assert.equal((await acct({ id: '', password: 'Mon#2' }, { dryRun: true })).code, 'exists', '새로 만들기로는 있던 계정을 덮지 않는다');
  let [r, l] = await logins(() => acct({ password: 'Mon#2' }, { dryRun: true })); assert.deepEqual([r.code, r.candidates.length, r.effect.uses, l], ['need-verify', 2, 2, []], '계정이 이미 있으면 바꾸는 것이다'); noSecret(r);
  H.ok = () => false; [r, l] = await logins(() => acct({ password: 'Mon#2' }, { verifyServerId: b })); assert.equal(r.code, 'verify-failed', JSON.stringify(r)); assert.deepEqual(l, [`${hostOf(b)} mon/Mon#2`]); assert.equal(at(a), 'mon/Mon#1', '예전 값 그대로'); noSecret(r);
  H.ok = (h, u, p) => p === 'Mon#2'; [r, l] = await logins(() => acct({ password: 'Mon#2' }, { verifyServerId: b })); assert.equal(r.ok, true, r.reason); assert.deepEqual([l, r.verified.ok, at(a), at(b)], [[`${hostOf(b)} mon/Mon#2`], true, 'mon/Mon#2', 'mon/Mon#2']); assert.ok(r.account.verifiedAt);
  // 로그인에 쓰이는 것이 그대로인 저장(메모 · 허용 기능)은 묻지 않고 확인 기록도 잇는다
  const was = r.account.verifiedAt; [r, l] = await logins(() => acct({ password: undefined, note: '메모', features: ['bm-usage'] })); assert.equal(r.ok, true, r.reason); assert.deepEqual([l, r.account.note, r.account.verifiedAt, at(a, { feature: 'bm-storage' })], [[], '메모', was, 'account-feature']);
  // 이름이 바뀌면 비밀번호를 다시 넣어야 한다 · 고르지 않은(그 계정을 쓰지 않는) 서버로는 확인할 수 없다
  assert.equal((await acct({ username: 'mon2', password: undefined })).code, 'need-secret'); assert.equal((await acct({ password: 'Mon#3' }, { verifyServerId: 'zzz' })).code, 'need-verify');
});

test('③ 확인하는 사이 다른 사람이 고쳤거나, 화면이 옛것이면 덮지 않는다', async () => {
  clean(); const a = mk(); await acct(); approve(a); const id = A.listAccts()[0].id; const seen = A.acctById(id).updatedAt;
  H.ok = () => { A.putAcct({ ...A.acctById(id), note: '끼어듦' }, { by: 'x', now: seen + 50 }); return true; }; let r = await acct({ password: 'Mon#2' }, { verifyServerId: a }); assert.equal(r.code, 'moved', JSON.stringify(r)); assert.equal(at(a), 'mon/Mon#1');
  H.ok = () => true; r = await acct({ id, updatedAt: seen, password: 'Mon#2' }, { verifyServerId: a }); assert.equal(r.code, 'moved');
});

test('④ SSH 키 — 새 키는 확인 · 저장이 되어야 남는다 · 서버별 폴더 · 다른 법인 폴더의 키는 거절', async () => {
  clean(); const a = mk(); await acct(); approve(a); const n0 = KS.listKeysRaw().length; const nk = { name: 'kv-new', privateKey: pem() };
  H.ok = () => false; let [r, l] = await logins(() => acct({ auth: 'ssh-key', password: undefined, newKey: nk }, { verifyServerId: a })); assert.equal(r.code, 'verify-failed', JSON.stringify(r)); assert.deepEqual([KS.listKeysRaw().length, at(a)], [n0, 'mon/Mon#1']); noSecret(r);
  H.ok = (h, u, c) => c === 'key'; [r, l] = await logins(() => acct({ auth: 'ssh-key', password: undefined, newKey: nk }, { verifyServerId: a })); assert.equal(r.ok, true, r.reason); assert.deepEqual([l, KS.listKeysRaw().length, at(a)], [[`${hostOf(a)} mon/key`], n0 + 1, 'mon/key']); noSecret(r);
  for (const [folder, code] of [[{ folderCorp: 'vcA', folderServer: 's-x' }, 'key-folder'], [{ folderCorp: 'vcB' }, 'key-folder']]) { const k = KS.addKey({ name: `f-${code}-${folder.folderServer || ''}`, privateKey: pem(), ...folder }, { by: 'own' }); assert.equal(k.ok, true, k.reason); assert.equal((await acct({ auth: 'ssh-key', password: undefined, keyRef: k.key.id }, { dryRun: true })).code, code); }
});

test('⑤ 입력 판정 — 아직 옮기지 않은 구분 · 없는 법인 · 받지 않는 인증 · 지난 만료일 · 되물어야 할 비밀번호(제조사 기본값 · 앞뒤 공백)', async () => {
  clean(); const code = async (o) => (await acct(o, { dryRun: true })).code;
  assert.deepEqual([await code({ kind: 'idrac' }), await code({ kind: 'network' }), await code({ kind: 'nope' }), await code({ corp: 'zz' }), await code({ auth: 'token' }), await code({ expires: '2020-01-01' }), await code({ expires: '모름' }), await code({ features: ['zz'] }), await code({ features: [] }), await code({ username: 'a b' }), await code({ domain: 'corp' }), await code({ username: 'a\u0000b' }), await code({ username: 'a\u001b[2Jb' }), await code({ username: 'mon\u007f' })],
    ['not-yet', 'not-yet', 'kind-missing', 'bad-corp', 'bad-auth', 'expired', 'bad-date', 'bad-features', 'bad-features', 'bad-username', 'bad-domain', 'bad-username', 'bad-username', 'bad-username']);
  const r = await acct({ username: 'root', password: 'calvin' }, { dryRun: true }); assert.equal(r.code, 'confirm-password'); assert.ok(!JSON.stringify(r).includes('calvin')); assert.equal((await acct({ username: 'root', password: 'calvin', ackPassword: true }, { dryRun: true })).ok, true); assert.equal(await code({ password: ' Mon#1' }), 'confirm-password');
  assert.deepEqual([isDefaultCred('idrac', 'root', 'calvin'), isDefaultCred('idrac', 'ROOT', 'calvin'), isDefaultCred('idrac', 'root', 'Calvin'), isDefaultCred('bm', 'CORP\\svc', 'svc'), isDefaultCred('bm', 'svc@corp', 'SVC'), isDefaultCred('bm', 'root', 'Zx9!'), isDefaultCred('constructor', 'root', 'x'), isDefaultCred('bm', '', '')], [true, true, false, true, true, false, false, false]);
});

test('⑥ 구분 전체 계정 지우기 — 계정이 없어지는 서버가 있으면 한 번 더 확인 · 다른 계정으로 옮겨 가면 그 계정으로 먼저 로그인', async () => {
  clean(); const a = mk(); await acct(); approve(a); const id = A.listAccts()[0].id;
  assert.deepEqual([(await OPS.removeKindAccount({ id })).code, (await OPS.removeKindAccount({ id, confirmLosing: true, dryRun: true })).dry], ['confirm-losing', true]);
  assert.equal(A.putKind(A.kindInput({ key: 'db', name: 'DB', base: 'bm-linux' }, { create: true, features: OPS.BM_FEATURES.map((f) => f.id) }).next).ok, true); assert.equal(BM.setBmServersKind([{ id: a }], 'db').ok, true); approve(a); assert.equal(at(a), 'mon/Mon#1', '사용자 구분에 계정이 없으면 기본 구분');
  let [r, l] = await logins(() => acct({ kind: 'db', username: 'dbmon', password: 'Mon#2' }, { verifyServerId: a })); assert.equal(r.ok, true, r.reason); assert.deepEqual([l, at(a)], [[`${hostOf(a)} dbmon/Mon#2`], 'dbmon/Mon#2']);
  const db = A.listAccts().find((x) => x.kind === 'db').id; [r, l] = await logins(() => OPS.removeKindAccount({ id: db })); assert.deepEqual([r.code, l], ['need-verify', []]);
  H.ok = () => false; [r, l] = await logins(() => OPS.removeKindAccount({ id: db, verifyServerId: a })); assert.deepEqual([r.code, l, at(a)], ['verify-failed', [`${hostOf(a)} mon/Mon#1`], 'dbmon/Mon#2']);
  for (const x of ST.listAccountStops()) ST.clearAccountStop(x.account);   // 위의 거부가 그 계정을 멈췄다(계정 단위 정지)
  H.ok = () => true; r = await OPS.removeKindAccount({ id: db, verifyServerId: a, by: 'own' }); assert.equal(r.ok, true, r.reason); assert.equal(at(a), 'mon/Mon#1'); noSecret(r);
});

test('⑦ 대상 전용 계정 — 저장 전에 그 서버로 한 번 · 끄면 로그인 없이(미확인) · 일부 기능만 · 지우면 물려받은 계정 · 주소가 화면과 다르면 거절', async () => {
  clean(); const a = mk(); await acct(); approve(a); const own = (input, o = {}) => OPS.saveServerOwn({ serverId: a, expectAddr: addrOf(a), input: { auth: 'password', username: 'svc', password: 'Own#1', ...input }, by: 'own', ...o });
  assert.equal((await OPS.saveServerOwn({ serverId: a, expectAddr: 'x', input: { auth: 'password', username: 'svc', password: 'Own#1' } })).code, 'moved');
  H.ok = () => false; let [r, l] = await logins(() => own({})); assert.deepEqual([r.code, l, at(a)], ['verify-failed', [`${hostOf(a)} svc/Own#1`], 'mon/Mon#1']); noSecret(r);
  H.ok = () => true; [r, l] = await logins(() => own({}, { dryRun: true })); assert.deepEqual([r.dry, l], [true, []]);
  [r, l] = await logins(() => own({ features: ['bm-storage'] })); assert.equal(r.ok, true, r.reason); assert.deepEqual([l, at(a, { feature: 'bm-storage' }), at(a)], [[`${hostOf(a)} svc/Own#1`], 'svc/Own#1', 'mon/Mon#1']); noSecret(r);
  const u = U.usageRows().find((x) => x.fingerprint === U.ownUseFingerprint(a)); assert.ok(u?.lastOkAt > 0, '확인한 로그인이 ‘마지막 성공’ 으로 남는다');
  [r, l] = await logins(() => own({ features: ['bm-storage', 'bm-usage'], password: undefined })); assert.equal(r.ok, true, r.reason); assert.deepEqual([l, at(a)], [[], 'svc/Own#1'], '기능만 넓히는 저장은 로그인하지 않는다'); assert.equal((await own({ username: 'svc9', password: undefined })).code, 'need-secret');
  [r, l] = await logins(() => own({ username: 'svc9', password: 'Own#1' }, { verify: false })); assert.deepEqual([r.ok, l, r.verified], [true, [], undefined]);
  r = await OPS.removeServerOwn({ serverId: a, expectAddr: addrOf(a), dryRun: true }); assert.equal(r.dry, true); r = await OPS.removeServerOwn({ serverId: a, expectAddr: addrOf(a) }); assert.equal(r.ok, true, r.reason); assert.equal((await OPS.removeServerOwn({ serverId: a, expectAddr: addrOf(a) })).code, 'no-own');
  // 엣지가 수집하는 서버 — 스토리지 잡에는 중앙의 비밀번호가 실리므로 비밀번호는 여기서 넣고 지운다(이 포탈이 붙지 않아 확인은 못 한다). 키는 엣지로 보내지 않는다
  const e = mk({ agent: 'edge1' }); const put = (input, o = {}) => OPS.saveServerOwn({ serverId: e, expectAddr: addrOf(e), input: { auth: 'password', username: 'svc', password: 'Edge#1', ...input }, by: 'own', ...o });
  [r, l] = await logins(() => put({})); assert.deepEqual([r.code, l], ['cannot-verify', []]); assert.equal((await put({ auth: 'ssh-key', keyRef: 'k', password: undefined }, { verify: false })).code, 'bad-auth');
  [r, l] = await logins(() => put({}, { verify: false })); assert.deepEqual([r.ok, l, raw(e).password], [true, [], 'Edge#1'], r.reason); noSecret(r); r = await OPS.removeServerOwn({ serverId: e, expectAddr: addrOf(e) }); assert.deepEqual([r.ok, raw(e).password || ''], [true, ''], r.reason);
});

test('⑧ 구분 바꾸기 — 승인은 풀리고(다시 승인할 때까지 붙지 않는다) · 같은 자리에서 승인하면 새 계정으로 한 대 먼저 · OS 가 다르거나 옮기지 않은 구분은 거절', async () => {
  clean(); const a = mk(); const b = mk(); await acct(); approve(a); approve(b); const F = OPS.BM_FEATURES.map((f) => f.id);
  for (const [key, base] of [['db', 'bm-linux'], ['win', 'bm-windows']]) assert.equal(A.putKind(A.kindInput({ key, name: key.toUpperCase(), base }, { create: true, features: F }).next).ok, true);
  assert.equal((await acct({ kind: 'db', username: 'dbmon', password: 'Mon#2' })).ok, true); const items = () => [a, b].map((id) => ({ id, expectAddr: addrOf(id), expectKey: BM.inheritKeyOf(raw(id)) })); const set = (o) => OPS.setServersKind({ items: items(), by: 'own', ...o });
  assert.deepEqual([(await set({ kind: 'win' })).code, (await set({ kind: 'idrac' })).code, (await set({ kind: 'zz' })).code, (await OPS.setServersKind({ items: [{ id: a, expectAddr: addrOf(a), expectKey: 'old' }], kind: 'db' })).code, (await OPS.setServersKind({ items: [], kind: 'db' })).code], ['kind-mismatch', 'not-yet', 'kind-missing', 'moved', 'no-servers']);
  let [r, l] = await logins(() => set({ kind: 'db', dryRun: true })); assert.deepEqual([r.dry, r.effect, l], [true, { servers: 2, using: 2, none: 0, own: 0, inheritLost: 2 }, []]);
  [r, l] = await logins(() => set({ kind: 'db', approve: true })); assert.deepEqual([r.code, l], ['need-verify', []]);
  H.ok = () => false; [r, l] = await logins(() => set({ kind: 'db', approve: true, verifyServerId: b })); assert.deepEqual([r.code, l, raw(a).kind, at(a)], ['verify-failed', [`${hostOf(b)} dbmon/Mon#2`], undefined, 'mon/Mon#1'], '아무것도 바꾸지 않는다'); for (const x of ST.listAccountStops()) ST.clearAccountStop(x.account);
  H.ok = () => true; [r, l] = await logins(() => set({ kind: 'db', approve: true, verifyServerId: b })); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual([r.changed, r.approved, l, at(a), at(b)], [2, 2, [`${hostOf(b)} dbmon/Mon#2`], 'dbmon/Mon#2', 'dbmon/Mon#2']); noSecret(r);
  [r, l] = await logins(() => set({ kind: 'bm-linux' })); assert.equal(r.ok, true, r.reason); assert.deepEqual([l, raw(a).kind], [[], undefined]); assert.notEqual(at(a), 'mon/Mon#1', '승인하기 전에는 붙지 않는다');
});

test('⑨ 구분 관리 — 쓰는 인증을 끄면 거절 · 대상이나 계정이 남으면 지우지 못하고 건수를 말한다 · 기본 구분은 지우지 못한다', async () => {
  clean(); const a = mk(); let r = OPS.saveKind({ input: { key: 'db', name: 'DB', base: 'bm-linux' }, create: true, dryRun: true }); assert.deepEqual([r.dry, A.listKinds().some((k) => k.key === 'db')], [true, false]);
  assert.equal(OPS.saveKind({ input: { key: 'db', name: 'DB', base: 'bm-linux' }, create: true, by: 'own' }).ok, true); assert.equal((await acct({ kind: 'db' })).ok, true); assert.equal(OPS.saveKind({ input: { key: 'db', auths: ['ssh-key'] } }).code, 'auth-in-use'); BM.setBmServersKind([{ id: a }], 'db');
  r = OPS.removeKind({ key: 'db' }); assert.deepEqual([r.code, r.servers, r.accounts], ['in-use', 1, 1]); BM.setBmServersKind([{ id: a }], ''); A.dropAcct(A.listAccts()[0].id); assert.deepEqual([OPS.removeKind({ key: 'db', dryRun: true }).dry, OPS.removeKind({ key: 'db', by: 'own' }).ok, OPS.removeKind({ key: 'bm-linux' }).code, OPS.removeKind({ key: 'db' }).code], [true, true, 'default-kind', 'not-found']);
});

test('⑩ 접속 시험 · 일괄 비밀번호 변경의 저장 — 물려받은 쪽을 따로 시험하고, 구분 계정의 새 값도 한 대 먼저 로그인한 뒤에만 저장된다', async () => {
  clean(); const a = mk(); await acct(); let [r, l] = await logins(() => OPS.testTarget({ serverId: a, which: 'shared', by: 'own' })); assert.deepEqual([r.ok, r.kind, l], [false, 'kind-unapproved', []]);
  approve(a); [r, l] = await logins(() => OPS.testTarget({ serverId: a, which: 'shared', by: 'own' })); assert.deepEqual([r.ok, l, r.who], [true, [`${hostOf(a)} mon/Mon#1`], 'mon']); noSecret(r);
  { const b = mk({ username: 'svc_b', password: 'Own#7' }); const [x, y] = await logins(() => OPS.testTarget({ serverId: b, by: 'own' })); assert.deepEqual([x.ok, x.who, y], [true, 'svc_b', [`${hostOf(b)} svc_b/Own#7`]], JSON.stringify(x)); }   // 결과의 계정은 실제로 보낸 이름이다
  const id = A.listAccts()[0].id; H.ok = (h, u, p) => p === 'Mon#1'; [r, l] = await logins(() => OPS.saveKindPassword({ input: { id, password: 'Mon#2' }, verifyServerId: a, by: 'pw' })); assert.deepEqual([r.code, l, at(a)], ['verify-failed', [`${hostOf(a)} mon/Mon#2`], 'mon/Mon#1']);
  H.ok = () => true; r = await OPS.saveKindPassword({ input: { id, password: 'Mon#2' }, verifyServerId: a, by: 'pw' }); assert.equal(r.ok, true, r.reason); assert.equal(at(a), 'mon/Mon#2'); assert.equal((await OPS.saveKindPassword({ input: { id: 'kv_000000000001', password: 'x' } })).code, 'not-found'); assert.equal((await SVC.saveAccountChecked({ input: { id, password: 'x' } })).code, 'use-key-vault', '서버 접속 화면의 길로는 받지 않는다');
});

test('⑪ 엣지로 넘긴 서버도 사용자 구분에서 뺄 수 있다 — 그래야 그 구분을 지운다. 넣기 · 승인은 그대로 거절', async () => {
  clean(); const a = mk(); const b = mk(); assert.equal(OPS.saveKind({ input: { key: 'edg', name: 'EDG', base: 'bm-linux' }, create: true, by: 'own' }).ok, true); const it = (id) => ({ id, expectAddr: addrOf(id), expectKey: BM.inheritKeyOf(raw(id)) }); const set = (ids, o) => OPS.setServersKind({ items: ids.map(it), by: 'own', ...o });
  assert.equal((await set([a, b], { kind: 'edg' })).ok, true); assert.equal(BM.saveBmServer({ ...raw(a), agent: 'edge-1' }).ok, true); assert.deepEqual([raw(a).kind, OPS.removeKind({ key: 'edg' }).code], ['edg', 'in-use']);
  for (const o of [{ kind: 'edg' }, { kind: 'edg', approve: true }, { kind: '', approve: true }, { kind: 'bm-linux', approve: true }]) assert.equal((await set([a], o)).code, 'edge-delegated', JSON.stringify(o)); assert.equal(BM.setBmServersKind([{ id: a }], 'db').failed[0].code, 'edge-delegated');
  const [r, l] = await logins(() => set([a, b], { kind: 'bm-linux' })); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual([r.changed, r.effect.none, l, raw(a).kind, raw(b).kind, raw(a).agent], [2, 1, [], undefined, undefined, 'edge-1'], '엣지 서버는 ‘물려받을 계정 없음’ 으로 세지 않는다'); assert.equal(OPS.removeKind({ key: 'edg', by: 'own' }).ok, true);
});

test('⑫ 전용 계정을 지운 뒤 — 승인을 기다리는 구분 계정이 있으면 ‘계정 없음’ 이 아니라 승인 대기라고 말한다 · 전용 계정을 넣어 승인이 풀리면 그것도 말한다 · 비운 비밀번호는 그대로 뒀다고 말한다', async () => {
  clean(); const a = mk(); await acct(); approve(a); const own = (input) => OPS.saveServerOwn({ serverId: a, expectAddr: addrOf(a), verify: false, input: { auth: 'password', username: 'svc', password: 'Own#1', ...input }, by: 'own' }); const gone = (o = {}) => OPS.removeServerOwn({ serverId: a, expectAddr: addrOf(a), ...o });
  let r = await own({ features: ['bm-storage'] }); assert.deepEqual([r.ok, r.effect], [true, undefined], '기능을 나눠 쓰면 승인은 남는다'); assert.deepEqual([(await gone({ dryRun: true })).effect, (await gone()).effect, at(a)], [{ after: 'inherited' }, { after: 'inherited' }, 'mon/Mon#1']);
  r = await own({}); assert.deepEqual([r.ok, r.effect], [true, { inheritLost: 1 }]); r = await own({}); assert.equal(r.effect, undefined, '이미 풀려 있었다');
  const T = await import('../src/keyvault/view.js'); assert.deepEqual((await T.buildTarget(`bm:${a}`)).ownGone, { after: 'pending', who: 'mon' }); assert.deepEqual((await gone({ dryRun: true })).effect, { after: 'pending', who: 'mon' }); r = await gone(); assert.deepEqual([r.ok, r.effect], [true, { after: 'pending', who: 'mon' }]); assert.notEqual(at(a), 'mon/Mon#1'); assert.equal((await T.buildTarget(`bm:${a}`)).ownGone, undefined);
  assert.equal((await own({})).ok, true); assert.equal(BM.saveBmServer({ ...raw(a), agent: 'edge-1' }).ok, true); assert.deepEqual([(await gone({ dryRun: true })).effect, (await gone()).effect], [{ after: 'edge' }, { after: 'edge' }], '엣지가 정한 계정은 여기서 모른다'); assert.equal(BM.saveBmServer({ ...raw(a), agent: '' }).ok, true);
  A.dropAcct(A.listAccts()[0].id); assert.equal((await own({})).ok, true); assert.deepEqual([(await gone({ dryRun: true })).effect, (await gone()).effect], [{ after: 'none' }, { after: 'none' }]);
  // 비밀번호 칸을 비운 저장(구분 전체 · 대상 전용) — 넣었거나 키면 말하지 않는다
  const TG = await import('../src/keyvault/targets.js'); assert.equal((await acct()).secretKept, undefined); assert.equal((await acct({ password: undefined, note: 'n' })).secretKept, true); const t = async (password) => TG.saveTargetAccount({ ref: `bm:${a}`, expectAddr: addrOf(a), verify: false, input: { auth: 'password', username: 'svc', password }, by: 'own' }); assert.deepEqual([(await t('Own#1')).secretKept, (await t(undefined)).secretKept, (await t('')).secretKept], [undefined, true, true]);
});

test('⑬ 만료일은 그 값의 것이다 — 일괄 비밀번호 변경이 새 값을 넣거나 SSH 키를 회전하면 옛 만료일은 비우고 메모는 남긴다', async () => {
  clean(); const day = '2030-01-01'; let r = await acct({ expires: day, note: '분기마다 교체' }); const id = r.account.id; assert.ok(A.acctById(id).expires); assert.equal((await acct({ password: 'Mon#2' })).ok, true); assert.ok(A.acctById(id).expires, '화면의 저장은 칸을 보내지 않으면 그대로 둔다');
  r = await OPS.saveKindPassword({ input: { id, password: 'Mon#3' }, by: 'pw' }); assert.equal(r.ok, true, r.reason); assert.deepEqual([A.acctById(id).password, A.acctById(id).expires, A.acctById(id).note], ['Mon#3', null, '분기마다 교체']);
  const [k1, k2] = ['old', 'new'].map((x) => KS.addKey({ name: `rot-${x}`, privateKey: pem(), features: ['bm-usage', 'bm-storage'] }, { by: 'x' }).key.id); r = await acct({ auth: 'ssh-key', password: undefined, keyRef: k1, expires: day }); assert.equal(r.ok, true, r.reason); assert.ok(A.acctById(id).expires);
  r = REFS.rotateKey(k1, k2, { by: 'own' }); assert.equal(r.ok, true, r.reason); assert.deepEqual([A.acctById(id).keyRef, A.acctById(id).expires, A.acctById(id).note], [k2, null, '분기마다 교체']);
});

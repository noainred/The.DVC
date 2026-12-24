// 키볼트 단계 2 — 베어메탈 묶음 계정(keyvault/groupOps.js): 공통 계정과 계층 지정을 한 번에 저장 · 지우기. 확인 로그인은 가짜 SSH 서버가 받은 것으로 센다.
//   규칙: 바로 걸리는 서버가 있으면 한 대 먼저(키를 바꿀 때도) · 실패하면 아무것도 남기지 않음 · 함께 쓰는 곳을 말함 · 응답에 비밀 없음. 설계 docs/design/key-vault/README.md §11.4.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvgrp-'));
process.env.CONFIG_DIR = DIR; process.env.DATA_SOURCE = 'live'; process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const G = await import('../src/keyvault/groupOps.js'); const OPS = await import('../src/keyvault/ops.js'); const A = await import('../src/keyvault/accounts.js'); const { isDefaultCred } = await import('../src/keyvault/defaultCreds.js');
const BM = await import('../src/bmstor/registry.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const SVC = await import('../src/sshaccess/service.js');
const ST = await import('../src/sshaccess/state.js'); const U = await import('../src/sshaccess/usage.js'); const DC = await import('../src/datacenter/store.js');
const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'vCenter A' }, { id: 'vcB', name: 'vCenter B' }] };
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
const mk = (over = {}) => { n += 1; const r = BM.saveBmServer({ name: `s${n}`, host: `127.0.3.${n}`, port: PORT, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...over }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const hostOf = (id) => raw(id).host;
const approve = (id, dc = 'dca') => { const r = BM.setBmServersInherit([{ id, expectAddr: addrOf(id), expectKey: BM.inheritKeyOf(raw(id)), dc }], { by: 'own' }); assert.equal(r.done.length, 1, JSON.stringify(r)); };
const at = (id, o = { feature: 'bm-usage' }) => { const a = REFS.resolveOsAuth(raw(id), o); return a.ok ? `${a.username}/${a.password || 'key'}` : a.code; };
const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
const save = (input = {}, o = {}) => G.saveBmGroup({ corp: 'dca', groupId: 'vcA', groupName: 'Seoul vCenter', base: 'bm-linux', by: 'own', ...o, input: { auth: 'password', username: 'grp', password: 'Mon#1', ...input } });
const drop = (o = {}) => G.removeBmGroup({ corp: 'dca', groupId: 'vcA', base: 'bm-linux', by: 'own', ...o }); const osAccts = () => KS.listAccountsRaw().filter((x) => x.kind === 'os');
const noSecret = (r, ...xs) => { const s = JSON.stringify(r); for (const x of ['Mon#1', 'Mon#2', 'Own#1', 'PRIVATE KEY', ...xs]) assert.ok(!s.includes(x), `응답에 비밀: ${x}`); };
function clean() {
  for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id); for (const a of A.listAccts()) A.dropAcct(a.id); for (const k of A.listKinds()) if (k.custom) A.dropKind(k.key);
  for (const x of ST.listAssign() || []) ST.setAssign(x.corp, x.level, null); for (const x of ST.listAccountStops() || []) ST.clearAccountStop(x.account); for (const x of osAccts()) REFS.deleteAccountIfUnused(x.id); H.ok = () => true;
}

test('① 새 묶음 계정 — 바로 쓰는 서버가 없으면 로그인 없이 계정과 지정을 함께 만든다 · dryRun 은 아무것도 하지 않는다 · 승인 대기를 센다', async () => {
  clean(); mk(); mk(); mk({ vcenterId: 'vcB' }); mk({ os: 'windows' });
  let [r, l] = await logins(() => save({}, { dryRun: true })); assert.deepEqual([r.ok, r.dry, r.effect.uses, r.effect.pending, l, osAccts().length, ST.listAssign().length], [true, true, 0, 2, [], 0, 0], JSON.stringify(r));
  [r, l] = await logins(() => save()); assert.equal(r.ok, true, r.reason); assert.deepEqual([r.created, r.account.name, r.verified, l], [true, 'Seoul-vCenter-Linux', undefined, []]); noSecret(r);
  const x = ST.assignFor('vcA', 'linux'); assert.deepEqual([x.account, x.via || '', KS.accountById(x.account).corp, ST.assignFor('vcA', 'windows')], [r.account.id, '', 'vcA', null]);
});

test('② 승인된 서버가 있으면 한 대에 먼저 — 실패하면 계정도 지정도 남지 않는다 · 성공하면 확인 기록이 남는다', async () => {
  clean(); const a = mk(); const b = mk(); approve(a); approve(b);
  let [r, l] = await logins(() => save()); assert.deepEqual([r.code, r.status, r.candidates.length, r.effect.uses, l, osAccts().length], ['need-verify', 409, 2, 2, [], 0]); noSecret(r);
  H.ok = () => false; [r, l] = await logins(() => save({}, { verifyId: b })); assert.deepEqual([r.code, l, osAccts().length, ST.listAssign().length, at(a)], ['verify-failed', [`${hostOf(b)} grp/Mon#1`], 0, 0, 'no-account'], JSON.stringify(r)); noSecret(r);
  H.ok = () => true; [r, l] = await logins(() => save({}, { verifyId: b })); assert.deepEqual([r.ok, r.verified.ok, l.length, at(a), at(b)], [true, true, 1, 'grp/Mon#1', 'grp/Mon#1'], r.reason); assert.ok(KS.accountById(r.account.id).verifiedAt);
  // 바뀐 것이 없으면(기능만) 묻지 않고, 저장된 비밀번호를 그대로 둔다
  [r, l] = await logins(() => save({ password: undefined, features: ['bm-usage'] })); assert.deepEqual([r.ok, r.created, l, at(a), at(a, { feature: 'bm-storage' })], [true, false, [], 'grp/Mon#1', 'account-feature'], r.reason);
  // 이름을 바꾸면 비밀번호를 다시 넣어야 한다(다른 이름으로 옛 비밀번호를 보내지 않는다)
  assert.equal((await save({ username: 'other', password: undefined }, { verifyId: a })).code, 'need-secret'); assert.equal(at(a), 'grp/Mon#1');
});

test('③ 여러 곳이 함께 쓰는 계정 — 몇 곳인지 말하고 그 서버도 확인 후보에 넣는다 · 한 묶음에서 지우면 계정은 남긴다', async () => {
  clean(); const a = mk(); const b = mk({ vcenterId: 'vcB' }); let r = KS.saveAccount({ name: 'both', kind: 'os', corp: '', username: 'grp', password: 'Mon#1' }, { by: 'x' }); const id = r.account.id; for (const v of ['vcA', 'vcB']) assert.equal(ST.setAssign(v, 'linux', { account: id }, { by: 'x' }).ok, true); approve(b, 'dcb'); assert.equal(at(b), 'grp/Mon#1');
  r = await save({ password: 'Mon#2' }, { dryRun: true }); assert.deepEqual([r.code, r.candidates.map((x) => x.id)], ['need-verify', [b]], '이 묶음에는 바로 쓰는 서버가 없어도 다른 묶음의 서버가 바뀐다'); assert.match(r.effect.note, /다른 묶음 1곳/);
  let l; [r, l] = await logins(() => save({ password: 'Mon#2' }, { verifyId: b })); assert.deepEqual([r.ok, l, at(b)], [true, [`${hostOf(b)} grp/Mon#2`], 'grp/Mon#2'], r.reason);
  approve(a); r = await drop(); assert.deepEqual([r.code, r.effect.losing], ['confirm-losing', 1]); r = await drop({ confirmLosing: true }); assert.deepEqual([r.ok, r.accountRemoved, at(a), at(b)], [true, false, 'no-account', 'grp/Mon#2'], r.reason); assert.match(r.effect.note, /지우지 않고/); assert.ok(KS.accountById(id));
});

test('④ SSH 키 — 키를 바꿀 때도 먼저 확인한다 · 실패하면 새 키를 남기지 않는다 · 비밀번호에서 키로 바꾸면 비밀번호를 지운다', async () => {
  clean(); const a = mk(); approve(a); let r = await save({}, { verifyId: a }); assert.equal(r.ok, true, r.reason); const id = r.account.id;
  // 거부하는 서버는 서명 전에 키를 돌려보낸다(가짜 서버는 서명까지 온 것만 센다)
  const nk = (name) => ({ auth: 'ssh-key', password: undefined, newKey: { name, privateKey: pem() } });
  H.ok = (h, u, p) => p !== 'key'; r = await save(nk('g-key-1'), { dryRun: true }); assert.equal(r.code, 'need-verify'); let l; [r, l] = await logins(() => save(nk('g-key-1'), { verifyId: a })); assert.deepEqual([r.code, l, KS.listKeysRaw().length, at(a)], ['verify-failed', [], 0, 'grp/Mon#1'], JSON.stringify(r)); noSecret(r);
  H.ok = (h, u, p) => p === 'key'; r = await save(nk('g-key-1'), { verifyId: a }); assert.deepEqual([r.ok, r.account.auth, at(a), KS.accountById(id).password || '', KS.listKeysRaw().length], [true, 'ssh-key', 'grp/key', '', 1], r.reason);
  // 키만 다른 키로 — 비밀번호가 없어도 확인한다(예전 화면은 키를 바꿀 때 확인하지 않았다)
  assert.equal((await save(nk('g-key-2'))).code, 'need-verify'); [r, l] = await logins(() => save(nk('g-key-2'), { verifyId: a })); assert.deepEqual([r.ok, l.length], [true, 1], r.reason);
  // 다른 vCenter 폴더 · 서버별 폴더의 키는 받지 않는다
  for (const o of [{ folderCorp: 'vcB' }, { folderCorp: 'vcA', folderServer: 'x1' }]) { const k = KS.addKey({ name: `f-${o.folderCorp}-${o.folderServer || ''}x`, privateKey: pem(), features: ['bm-usage', 'bm-storage'], ...o }); assert.equal(k.ok, true, k.reason); assert.equal((await save({ auth: 'ssh-key', password: undefined, keyRef: k.key.id })).code, 'key-folder'); }
  // 키에서 비밀번호로 — 키 연결을 뗀다
  H.ok = () => true; r = await save({ password: 'Mon#2' }, { verifyId: a }); assert.deepEqual([r.ok, at(a), KS.accountById(id).keyRef || ''], [true, 'grp/Mon#2', ''], r.reason);
});

test('⑤ 법인 단계(all)에 걸린 예전 지정 — 같은 OS 면 그 계정을 고치고, 다른 OS 면 OS 단계에 새로 만든다', async () => {
  clean(); const a = mk(); const old = KS.saveAccount({ name: 'old', kind: 'os', corp: 'vcA', username: 'grp', password: 'Mon#1' }, { by: 'x' }); assert.equal(old.ok, true, old.reason); assert.equal(ST.setAssign('vcA', 'all', { account: old.account.id }, { by: 'x' }).ok, true); approve(a); assert.equal(at(a), 'grp/Mon#1');
  let r = await save({ password: 'Mon#2' }, { verifyId: a }); assert.deepEqual([r.ok, r.created, r.account.id, at(a), ST.assignFor('vcA', 'linux')], [true, false, old.account.id, 'grp/Mon#2', null], r.reason);
  r = await save({ username: 'Administrator', password: 'Win#Pass9' }, { base: 'bm-windows' }); assert.deepEqual([r.ok, r.created, r.account.name], [true, true, 'Seoul-vCenter-Windows'], r.reason); const w = ST.assignFor('vcA', 'windows'); assert.deepEqual([w.account, w.via, at(a)], [r.account.id, 'winrm', 'grp/Mon#2'], 'Windows 묶음은 WinRM 이 기본이다');
});

test('⑥ 지우기 — 다음 계정으로 옮겨 가는 서버는 먼저 확인한다 · 쓰는 곳이 없으면 계정과 정지 기록도 지운다', async () => {
  clean(); const a = mk(); assert.equal((await save()).ok, true); approve(a); assert.equal(at(a), 'grp/Mon#1'); const id = ST.assignFor('vcA', 'linux').account;
  let r = await OPS.saveKindAccount({ input: { corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'kindacc', password: 'Mon#2' }, by: 'own' }); assert.equal(r.ok, true, `묶음이 앞이라 아직 걸리지 않는다: ${r.reason}`); assert.equal(at(a), 'grp/Mon#1');
  let l; [r, l] = await logins(() => drop({ dryRun: true })); assert.deepEqual([r.ok, r.code, r.effect.moving, l], [false, 'need-verify', 1, []], JSON.stringify(r));
  H.ok = () => false; [r, l] = await logins(() => drop({ verifyId: a })); assert.deepEqual([r.ok, l, at(a)], [false, [`${hostOf(a)} kindacc/Mon#2`], 'grp/Mon#1'], '옮겨 갈 계정이 거부되면 그대로 둔다'); H.ok = () => true;
  assert.deepEqual([(await drop({ verifyId: a })).ok, at(a)], [false, 'grp/Mon#1'], '거부된 계정은 멈춰 있다 — 풀기 전에는 다시 보내지 않는다'); for (const x of ST.listAccountStops()) ST.clearAccountStop(x.account);
  [r, l] = await logins(() => drop({ verifyId: a })); assert.deepEqual([r.ok, r.accountRemoved, r.effect.moving, l.length, at(a), KS.accountById(id)], [true, true, 1, 1, 'kindacc/Mon#2', null], r.reason);
  assert.equal((await drop()).code, 'not-found');
});

test('⑦ 확인하는 사이 바뀌었으면 덮지 않는다 · 지정에 실패하면 방금 만든 계정과 키를 도로 지운다 · 상태 파일을 못 읽으면 503', async () => {
  clean(); const a = mk(); approve(a); let r = await save({}, { verifyId: a }); const id = r.account.id;
  H.ok = () => { KS.saveAccount({ id, username: 'grp', password: 'Own#1' }, { by: 'other' }); return true; }; r = await save({ password: 'Mon#2' }, { verifyId: a }); assert.deepEqual([r.code, at(a)], ['moved', 'grp/Own#1'], JSON.stringify(r)); H.ok = () => true;
  assert.equal((await drop({ confirmLosing: true })).ok, true); clean(); mk();
  const F = path.join(DIR, 'ssh-access-state.json'); const was = fs.readFileSync(F); fs.rmSync(F); fs.mkdirSync(F); fs.writeFileSync(path.join(F, 'x'), ''); try { r = await save({ auth: 'ssh-key', password: undefined, newKey: { name: 'roll', privateKey: pem() } }); assert.equal(r.ok, false); assert.deepEqual([osAccts().length, KS.listKeysRaw().filter((k) => k.name === 'roll').length], [0, 0], JSON.stringify(r)); } finally { fs.rmSync(F, { recursive: true }); fs.writeFileSync(F, was); }
});

test('⑧ 묶음의 접속 방식을 바꾸면 이 묶음의 서버로만 확인한다 — 다른 묶음의 서버는 예전 방식으로 붙어 새 방식을 확인하지 못한다. 확인할 서버가 없으면 막지 않고 그렇게 말한다', async () => {
  clean(); const acc = KS.saveAccount({ name: 'win-both', kind: 'os', corp: '', os: 'windows', logon: 'local', username: 'monw', password: 'Mon#1' }, { by: 'x' }).account.id; assert.equal(ST.setAssign('vcA', 'windows', { account: acc }).ok, true);
  const s = mk({ os: 'windows' }); const far = mk({ os: 'windows', vcenterId: 'vcB' }); approve(s); assert.equal(BM.setBmServerCredRef(far, acc, { expectAddr: addrOf(far) }).ok, true); const way = (input = {}, o = {}) => save({ username: 'monw', password: undefined, via: 'winrm', port: PORT, ...input }, { base: 'bm-windows', ...o });
  let [r, l] = await logins(() => way({}, { dryRun: true })); assert.deepEqual([r.code, r.candidates.map((x) => x.id), l], ['need-verify', [s], []]); assert.match(r.reason, /서버 1대 중/);
  [r, l] = await logins(() => way({}, { verifyId: far })); assert.deepEqual([r.code, l, ST.assignFor('vcA', 'windows').via || ''], ['need-verify', [], ''], '다른 묶음의 서버로 확인하고 ‘확인됨’ 으로 저장했다');
  [r, l] = await logins(() => way({}, { verifyId: s })); assert.deepEqual([r.code, ST.assignFor('vcA', 'windows').via || ''], ['verify-failed', ''], '이 묶음의 서버에는 새 방식(WinRM)으로 붙어 본다'); for (const x of ST.listAccountStops() || []) ST.clearAccountStop(x.account);
  // 방식을 바꾸지 않으면 후보는 넓게 둔다
  r = await save({ username: 'monw', password: 'Mon#2' }, { base: 'bm-windows', dryRun: true }); assert.deepEqual(r.candidates.map((x) => x.id).sort(), [s, far].sort());
  // 이 묶음에 확인할 서버가 없다 — 방식만 바꾸면 막지 않고, 비밀번호도 바꾸면 다른 묶음의 서버로 비밀번호만 확인한다. 둘 다 새 방식은 확인하지 못했다고 말한다
  BM.removeBmServer(s); [r, l] = await logins(() => way({}, { dryRun: true })); assert.deepEqual([r.ok, l], [true, []], r.reason); assert.match(r.effect.note, /그 방식은 확인하지 못합니다/); r = await way({ password: 'Mon#2' }, { dryRun: true }); assert.deepEqual([r.code, r.candidates.map((x) => x.id)], ['need-verify', [far]]); assert.match(r.effect.note, /그 방식은 확인하지 못합니다/);
  [r, l] = await logins(() => way()); assert.deepEqual([r.ok, r.verified, l, ST.assignFor('vcA', 'windows').via], [true, undefined, [], 'winrm'], r.reason); assert.match(r.effect.note, /그 방식은 확인하지 못합니다/); noSecret(r);
});

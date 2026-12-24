// 키볼트 단계 2 — 사용자 구분 · 구분 전체 계정 · 전용 계정 나누기의 **접속 판정**(refs · 등록부 · 정지 · 사용 기록). 설계 docs/design/key-vault/README.md §8 재컨펌 ① · §11.
import './_isolateConfig.js';
import test from 'node:test';
import { openRawDb } from './_rawDb.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { stripComments } from './_stripComments.js';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvkind-'));
process.env.CONFIG_DIR = DIR; process.env.DATA_SOURCE = 'live'; delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const A = await import('../src/keyvault/accounts.js'); const KDB = await import('../src/keyvault/db.js'); const K = await import('../src/keyvault/kinds.js');
const BM = await import('../src/bmstor/registry.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const KS = await import('../src/bmusage/onboard/keyStore.js');
const ST = await import('../src/sshaccess/state.js'); const U = await import('../src/sshaccess/usage.js'); const OUT = await import('../src/sshaccess/outcome.js'); const DC = await import('../src/datacenter/store.js');
const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
for (const id of ['dca', 'dcb']) assert.equal(DC.addDatacenter({ id, name: id.toUpperCase() }).ok, true);
const place = (vc, dc) => assert.equal(DC.setVcenterDatacenter(vc, dc).ok, true);
place('vcA', 'dca'); place('vcA2', 'dca'); place('vcB', 'dcb');

const raw = (id) => BM.listBmServersRaw().find((s) => s.id === id);
let n = 0;
const mk = (over = {}) => { n += 1; const r = BM.saveBmServer({ name: `k${n}`, host: `10.70.${n >> 8}.${n & 255}`, port: 22, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...over }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const approve = (id, o = {}) => { const s = raw(id); const r = BM.setBmServersInherit([{ id, expectAddr: addrKey(s.host, s.port, s.username), expectKey: BM.inheritKeyOf(s), dc: 'dca', ...o.item }], { by: 'own', clearOwn: o.clearOwn === true }); assert.equal(r.ok, true, JSON.stringify(r)); };
const kv = (o = {}) => { const r = A.putAcct({ corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'base', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: 'Base#1', ...o }, { by: 'own', pwChanged: true }); assert.equal(r.ok, true, r.reason); return r.account.id; };
const kind = (o = {}) => { const k = A.kindInput({ key: 'db-bm', name: 'DB 서버', base: 'bm-linux', ...o }, { create: true, features: ['bm-usage', 'bm-storage', 'server-cmd', 'server-info'] }); assert.equal(k.ok, true, k.reason); assert.equal(A.putKind(k.next, { by: 'own' }).ok, true); return k.next.key; };
const os_ = (name, o = {}) => { const r = KS.saveAccount({ name, kind: 'os', corp: 'vcA', username: name, password: `${name}#1`, ...o }, { by: 'own' }); assert.equal(r.ok, true, r.reason); return r.account.id; };
const at = (id, o = { feature: 'bm-usage' }) => { const a = REFS.resolveOsAuth(raw(id), o); return a.ok ? `${a.username}/${a.password || 'key'}` : a.code; };
const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
const addKey = (o = {}) => { n += 1; const r = KS.addKey({ name: `key${n}`, privateKey: pem(), ...o }, { by: 'own' }); assert.equal(r.ok, true, r.reason); return r.key.id; };
function clean() {
  for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id);
  for (const a of A.listAccts()) A.dropAcct(a.id); for (const k of A.listKinds()) if (k.custom) A.dropKind(k.key);
  for (const x of ST.listAssign() || []) ST.setAssign(x.corp, x.level, null); for (const x of ST.listAccountStops() || []) ST.clearAccountStop(x.account);
  place('vcA', 'dca');
}
/** 저장소 파일을 밖에서 고치고 새 프로세스처럼 다시 읽는다. */
const edit = async (fn) => { KDB._resetVaultDbForTest(); const d = openRawDb(KDB.FILE()); try { fn(d); } finally { d.close(); } A._resetKvAccountsForTest(); };
function broken(fn) {
  KDB._resetVaultDbForTest(); A._resetKvAccountsForTest(); const F = KDB.FILE(); for (const f of [`${F}-wal`, `${F}-shm`]) fs.rmSync(f, { force: true }); const good = fs.readFileSync(F);
  fs.writeFileSync(F, Buffer.from('이것은 데이터베이스가 아니다'.repeat(200)));
  try { return fn(); } finally { KDB._resetVaultDbForTest(); A._resetKvAccountsForTest(); fs.writeFileSync(F, good); }
}

test('① 고르는 순서 — 대상 전용 → 사용자 구분 → 묶음(OS → 전체) → 기본 구분 → 없음(사용자 결정 2026-12-22)', () => {
  clean(); kind(); const id = mk(); assert.equal(BM.setBmServersKind([{ id }], 'db-bm').ok, true); approve(id); const src = () => { const e = REFS.effectiveAccountOf(raw(id)); return e.source; };
  assert.deepEqual([at(id), src()], ['no-account', 'none']);
  kv(); assert.deepEqual([at(id), src()], ['base/Base#1', 'base']);
  ST.setAssign('vcA', 'all', { account: os_('grp-all') }); assert.deepEqual([at(id), src()], ['grp-all/grp-all#1', 'corp']);
  ST.setAssign('vcA', 'linux', { account: os_('grp-lin') }); assert.deepEqual([at(id), src()], ['grp-lin/grp-lin#1', 'os']);
  kv({ kind: 'db-bm', username: 'dbmon', password: 'Db#1' }); assert.deepEqual([at(id), src()], ['dbmon/Db#1', 'kind']);
  const s = raw(id); assert.equal(BM.setBmServerOwn(id, { username: 'solo', password: 'Solo#1' }, { expectAddr: addrKey(s.host, s.port, s.username) }).ok, true); assert.deepEqual([at(id), src()], ['solo/Solo#1', 'own']);
  // 다른 묶음(vcA2 — 같은 법인)의 서버는 묶음 지정이 없어 기본 구분 계정을 쓴다 · 다른 법인은 아무것도 없다
  const a2 = mk({ vcenterId: 'vcA2' }); approve(a2); assert.equal(at(a2), 'base/Base#1'); const b = mk({ vcenterId: 'vcB' }); approve(b, { item: { dc: 'dcb' } }); assert.equal(at(b), 'no-account');
  // 폴러가 받는 모양 — 계정 출처와 판을 싣고 비밀번호 칸은 해석한 값
  const [r] = REFS.withResolvedAuth([raw(a2)], { feature: 'bm-storage' }); assert.deepEqual([r.username, r.password, r.credSource, A.KV_ACC_ID_RE.test(r.credAccountId), r.credVersion != null], ['base', 'Base#1', 'base', true, true]);
});
test('② 승인 — 승인 전 · 법인을 적지 않은 옛 승인 · 승인 뒤 vCenter 를 다른 법인으로 옮김: 어느 쪽 계정도 보내지 않고, 묶음으로 내려가지도 않는다', () => {
  clean(); kv(); kv({ corp: 'dcb', username: 'other', password: 'Other#1' }); const id = mk({ vcenterId: 'vcA2' });
  assert.deepEqual([REFS.effectiveAccountOf(raw(id)).pending, REFS.effectiveAccountOf(raw(id)).issue], [true, undefined]); assert.equal(REFS.withResolvedAuth([raw(id)], { feature: 'bm-usage' })[0].authErrorCode, 'inherit-pending');
  approve(id, { item: { dc: '' } }); assert.equal(at(id), 'kind-unapproved', '키볼트 이전에 묶음 계정을 물려받겠다고 승인한 것은 구분 전체 계정의 승인이 아니다'); assert.equal(REFS.onceLoginOf(raw(id)).code, 'kind-unapproved');
  approve(id); assert.equal(at(id), 'base/Base#1'); assert.deepEqual(REFS.onceLoginOf(raw(id)), { ok: true, username: 'base' });
  place('vcA2', 'dcb'); assert.equal(at(id), 'kind-unapproved'); assert.equal(raw(id).inherit.dc, undefined, '법인이 바뀐 저장이 옛 승인을 그 자리에서 정리한다'); place('vcA2', ''); assert.equal(at(id), 'no-account', '법인에 넣지 않은 vCenter 에는 구분 전체 계정이 없다');
  place('vcA2', 'dca'); assert.equal(at(id), 'kind-unapproved', '되돌려도 옛 승인은 살아나지 않는다 — 그 사이 계정이 확인 없이 바뀌었을 수 있다(재현)'); approve(id); assert.equal(at(id), 'base/Base#1');
  // 사용자 구분의 계정이 승인 전이면 묶음 계정이 있어도 내려가지 않는다(어느 계정으로 붙는지 화면과 달라진다)
  kind(); ST.setAssign('vcA2', 'linux', { account: os_('grp2', { corp: 'vcA2' }) }); assert.equal(at(id), 'grp2/grp2#1'); kv({ kind: 'db-bm', username: 'dbmon' });
  BM.setBmServersKind([{ id }], 'db-bm'); approve(id, { item: { dc: '' } }); assert.equal(at(id), 'kind-unapproved');
});
test('③ 구분을 모르면(없음 · 못 읽음 · 꺼짐 · OS 다름 · 다른 종류) 묶음 · 기본 구분으로 넘어가지 않고 붙지 않는다', () => {
  clean(); kind(); kv(); ST.setAssign('vcA', 'linux', { account: os_('grp3') }); const id = mk(); BM.setBmServersKind([{ id }], 'db-bm'); approve(id); assert.equal(at(id), 'grp3/grp3#1', '전제 — 구분에 계정이 없으면 묶음');
  A.dropKind('db-bm'); assert.equal(at(id), 'kind-missing'); assert.equal(REFS.effectiveAccountOf(raw(id)).source, 'none'); assert.equal(REFS.onceLoginOf(raw(id)).code, 'kind-missing');
  kind(); assert.equal(at(id), 'grp3/grp3#1'); const plain = mk(); approve(plain); const a2 = mk({ vcenterId: 'vcA2' }); approve(a2);
  broken(() => { assert.deepEqual([at(id), at(a2), at(plain)], ['kv-unreadable', 'kv-unreadable', 'grp3/grp3#1'], '구분을 정하지 않았고 묶음 계정이 있는 서버는 키볼트와 무관하다'); });
  A.dropKind('db-bm'); kind({ base: 'bm-windows' }); assert.equal(at(id), 'kind-mismatch'); A.dropKind('db-bm'); kind({ base: 'vm-linux' }); assert.equal(at(id), 'kind-mismatch', '다른 종류의 구분');
  VAULT.saveSecretsPolicy({ mode: 'plain' }); try { assert.equal(at(id), 'kind-off'); assert.equal(at(a2), 'no-account'); } finally { VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); }
  // 승인하지 않은 서버는 사유만 싣는다(접속 판정은 예전 그대로 ‘정한 계정 없음’)
  const un = mk(); BM.setBmServersKind([{ id: un }], 'none-such'); assert.equal(REFS.effectiveAccountOf(raw(un)).issue, 'kind-missing'); assert.equal(REFS.withResolvedAuth([raw(un)])[0].authErrorCode, 'not-configured');
});
test('④ 구분은 좁힐 수만 있다 — 허용 기능 · 인증 방식 · 계정의 허용 기능이 각각 막고, 연결 시험은 된다', () => {
  clean(); kind({ features: ['bm-usage'], auths: ['password'] }); const acc = { kind: 'db-bm', username: 'dbmon', password: 'Db#1' }; kv(acc); const id = mk(); BM.setBmServersKind([{ id }], 'db-bm'); approve(id);
  assert.deepEqual([at(id), at(id, { feature: 'bm-storage' }), at(id, { feature: 'server-cmd' }), at(id, { feature: 'conn-test' }), at(id, {})], ['dbmon/Db#1', 'kind-feature', 'account-feature', 'dbmon/Db#1', 'kind-feature']);
  kv({ ...acc, features: ['bm-storage'] }); assert.equal(at(id), 'account-feature'); kv({ ...acc, features: ['bm-usage', 'server-cmd'] }); assert.equal(at(id, { feature: 'server-cmd' }), 'kind-feature');
  kv({ ...acc, auth: 'ssh-key', password: '', keyRef: addKey() }); assert.equal(at(id), 'kind-auth'); const k = A.kindInput({ key: 'db-bm', auths: ['ssh-key', 'password'] }, { features: ['bm-usage'] }); A.putKind(k.next); assert.equal(at(id), 'dbmon/key');
  // 기능을 나누지 않은 구분 — ‘직접 켜야 하는 기능’ 은 계정의 목록이 정한다(구분이 한 번 더 막지 않는다)
  A.putKind(A.kindInput({ key: 'db-bm', features: null }).next); kv({ ...acc, features: ['server-cmd'] }); assert.equal(at(id, { feature: 'server-cmd' }), 'dbmon/Db#1');
});
test('⑤ 구분 전체 계정을 못 풀거나 밖에서 바꿨으면 붙지 않는다 — 서버 칸의 root 로 나가지 않는다', async () => {
  clean(); const acc = kv(); kv({ corp: 'dcb', password: 'B#1' }); const id = mk({ vcenterId: 'vcA2' }); approve(id); assert.equal(at(id), 'base/Base#1');
  await edit((d) => { const s = d.prepare("SELECT sealed FROM kv_acct WHERE corp = 'dcb'").get().sealed; d.prepare('UPDATE kv_acct SET sealed = ? WHERE id = ?').run(s, acc); }); assert.equal(at(id), 'account-tampered'); assert.equal(REFS.onceLoginOf(raw(id)).code, 'account-tampered');
  await edit((d) => { const s = d.prepare('SELECT sealed FROM kv_acct WHERE id = ?').get(acc).sealed; d.prepare('UPDATE kv_acct SET sealed = ? WHERE id = ?').run(`${s.slice(0, -6)}AAAAAA`, acc); }); assert.equal(at(id), 'kv-account-lost'); assert.equal(REFS.onceLoginOf(raw(id)).code, 'kv-account-lost');
  const [r] = REFS.withResolvedAuth([raw(id)], { feature: 'bm-usage' }); assert.deepEqual([r.password, r.authErrorCode], ['', 'kv-account-lost']); assert.equal(KS.accountPasswordLost(acc), true);
  // 이 서버에 남은 자기 비밀번호를 그 계정 이름으로 보내지도 않는다 · ‘자기 비밀번호를 쓰는가’ 는 모름이 아니라 막힘
  assert.equal(REFS.ownPasswordUse(raw(id)), 'used', '전용으로 넣으면 그 비밀번호를 쓴다'); kv({ username: 'base2' }); assert.equal(at(id), 'base2/Base#1', '다시 저장하면 풀린다');
});
test('⑥ 전용 계정을 일부 기능에만 — 그 기능은 전용 · 나머지는 물려받은 계정 · 연결 시험은 전용(shared 면 물려받은 쪽)', () => {
  clean(); kv(); const id = mk({ vcenterId: 'vcA2' }); approve(id); const s = raw(id); const own = (o) => BM.setBmServerOwn(id, { username: 'cmd', password: 'Cmd#1', features: ['server-cmd'], ...o }, {});
  assert.equal(own().ok, true); assert.ok(BM.inheritActive(raw(id)), '나눠 쓰면 승인이 남는다');
  assert.deepEqual([at(id, { feature: 'server-cmd' }), at(id), at(id, { feature: 'conn-test' }), at(id, { feature: 'conn-test', shared: true }), at(id, {})], ['cmd/Cmd#1', 'base/Base#1', 'cmd/Cmd#1', 'base/Base#1', 'cmd/Cmd#1']);
  assert.deepEqual([REFS.effectiveAccountOf(raw(id)).source, REFS.effectiveAccountOf(raw(id), { feature: 'bm-usage' }).source, REFS.effectiveAccountOf(raw(id), { feature: 'server-cmd' }).source], ['own', 'base', 'own']);
  const [a] = REFS.withResolvedAuth([raw(id)], { feature: 'bm-storage' }); const [b] = REFS.withResolvedAuth([raw(id)], { feature: 'server-cmd' }); assert.deepEqual([a.username, a.credShared, b.username, b.credShared], ['base', true, 'cmd', undefined]);
  assert.deepEqual([REFS.authCredOf(a).id, REFS.authCredOf(b).id], [`${id}#shared`, id], '두 자격의 정지 기록이 서로를 풀지 않는다'); assert.equal(REFS.ownPasswordUse(raw(id)), 'used');
  // 전용 비밀번호를 못 읽어도 나머지 기능은 이어진다 · 그 기능만 막힌다
  const lost = { ...raw(id), password: '', vaultIssue: 'vault-unreadable' }; assert.deepEqual([REFS.resolveOsAuth(lost, { feature: 'bm-usage' }).username, REFS.resolveOsAuth(lost, { feature: 'server-cmd' }).code], ['base', 'vault-unreadable']);
  // 물려받을 것이 없으면 그 사유(전용 비밀번호를 대신 보내지 않는다)
  for (const x of A.listAccts()) A.dropAcct(x.id); assert.equal(at(id), 'own-feature'); BM.setBmServerInherit(id, { on: false }); assert.equal(at(id), 'own-feature'); assert.equal(REFS.withResolvedAuth([raw(id)], { feature: 'bm-usage' })[0].authErrorCode, 'own-feature');
  // 엣지가 수집하는 서버도 나눈다 — 엣지로 가는 스토리지 잡에 중앙의 비밀번호가 실리므로, 목록에 없는 기능이면 보내지 않는다
  assert.equal(REFS.serverForFeature({ ...raw(id), agent: 'edgeA' }, 'bm-usage').password, ''); assert.equal(own({ features: null }).ok, true); assert.equal(at(id), 'cmd/Cmd#1'); assert.equal(raw(id).ownFeatures, undefined); assert.equal(s.id, id);
});
test('⑥-1 폴러의 정지 기록 — 전용 비밀번호의 거부가 물려받은 키의 수집을 멈추지 않고, 물려받은 쪽의 성공이 전용의 정지를 풀지 않는다', async () => {
  clean(); const P = await import('../src/bmstor/poller.js'); kv({ auth: 'ssh-key', password: '', keyRef: addKey() }); const id = mk({ vcenterId: 'vcA2' }); approve(id); BM.setBmServerOwn(id, { username: 'cmd', password: 'Cmd#1', features: ['server-cmd'] }, {});
  const [own] = REFS.withResolvedAuth([raw(id)], { feature: 'server-cmd' }); const [shared] = REFS.withResolvedAuth([raw(id)], { feature: 'bm-storage' });
  P.bmstorNoteManualAuth(own, { rejected: true, feature: 'server-cmd' }); assert.ok(P.bmstorAuthStopFor(own)); assert.equal(P.bmstorAuthStopFor(shared), null); P.bmstorNoteManualAuth(shared, { ok: true }); assert.ok(P.bmstorAuthStopFor(own), '물려받은 쪽의 성공은 전용의 정지와 무관하다');
  P.bmstorNoteManualAuth(own, { ok: true }); assert.equal(P.bmstorAuthStopFor(own), null);
});
test('⑦ Windows 구분 — WinRM · 포트는 계정이 정하고(WinRM 으로 붙을 때만 비밀번호 고정), AD 계정은 도메인을 붙인다', () => {
  clean(); kv({ kind: 'bm-windows', auth: 'domain', username: 'svc', domain: 'CORP', password: 'Win#1', via: 'winrm', port: 5986 }); const id = mk({ os: 'windows', vcenterId: 'vcA2' }); approve(id);
  const e = REFS.effectiveAccountOf(raw(id)); assert.deepEqual([e.source, e.via, e.port], ['base', 'winrm', 5986]); const a = REFS.resolveOsAuth(raw(id), { feature: 'server-info', winrm: true }); assert.deepEqual([a.username, a.password, a.via, a.viaPort], ['CORP\\svc', 'Win#1', 'winrm', 5986]);
  assert.equal(REFS.resolveOsAuth(raw(id), { feature: 'server-info' }).via, undefined); const lin = mk({ vcenterId: 'vcA2' }); approve(lin); assert.equal(at(lin), 'no-account', 'Linux 서버는 Windows 구분의 계정을 받지 않는다');
  kv({ kind: 'bm-windows', auth: 'password', username: 'local', password: 'Win#2' }); assert.deepEqual([REFS.effectiveAccountOf(raw(id)).via, at(id)], [undefined, 'local/Win#2']);
});
test('⑧ SSH 키 — 구분 계정이 쓰는 키는 지우지 못하고 회전이 함께 옮긴다 · 못 읽으면 사용처를 모른다고 거절', () => {
  clean(); const k1 = addKey(); const k2 = addKey(); kv({ auth: 'ssh-key', password: '', keyRef: k1 }); const id = mk({ vcenterId: 'vcA2' }); approve(id); assert.equal(at(id), 'base/key');
  assert.deepEqual(REFS.refUsage().key(k1), { servers: 0, accounts: 1 }); assert.equal(REFS.deleteKeyIfUnused(k1).code, 'in-use'); assert.equal(REFS.deleteKeyIfUnused(addKey()).ok, true);
  broken(() => { assert.equal(REFS.refUsage().key(k1).accounts, null); assert.equal(REFS.deleteKeyIfUnused(k1).code, 'usage-unknown'); assert.equal(REFS.rotateKey(k1, k2).code, 'usage-unknown'); });
  const scoped = addKey({ folderCorp: 'vcB' }); assert.equal(REFS.rotateKey(k1, scoped).code, 'folder-conflict', '다른 법인의 폴더'); const mine = addKey({ folderCorp: 'vcA2' }); const host = addKey({ folderCorp: 'vcA2', folderServer: raw(id).name }); assert.equal(REFS.rotateKey(k1, host).code, 'folder-conflict', '서버 폴더의 키는 여러 대가 쓰지 못한다');
  const r = REFS.rotateKey(k1, mine, { by: 'own' }); assert.deepEqual([r.ok, r.accounts], [true, 1], r.reason); assert.equal(A.acctFor('dca', 'bm-linux').keyRef, mine); assert.equal(KS.keyById(k1).status, 'retired'); assert.equal(at(id), 'base/key'); assert.ok(A.vaultHistory().some((h) => h.detail === '키 회전' && h.by === 'own'));
  const other = mk({ vcenterId: 'vcA' }); approve(other); assert.equal(at(other), 'key-folder', '같은 법인이라도 폴더 밖 묶음에는 쓰지 않는다'); fs.renameSync(path.join(DIR, 'ssh-keys.json'), path.join(DIR, 'k.bak')); fs.writeFileSync(path.join(DIR, 'ssh-keys.json'), '{'); KS._resetKeyStoreForTest();
  try { assert.equal(at(id), 'store-unreadable'); kv({ corp: 'dca' }); assert.equal(at(id), 'base/Base#1', '비밀번호 구분 계정은 키 저장소가 깨져도 붙는다'); } finally { for (const f of fs.readdirSync(DIR)) if (f.startsWith('ssh-keys.json')) fs.rmSync(path.join(DIR, f)); fs.renameSync(path.join(DIR, 'k.bak'), path.join(DIR, 'ssh-keys.json')); KS._resetKeyStoreForTest(); }
});
test('⑨ 계정 단위 정지 — 구분 계정도 한 대의 거부로 모두 멈추고 새 비밀번호로 풀린다 · 앞 판이 읽어도 파일이 손상으로 보이지 않는다', async () => {
  clean(); const acc = kv(); const id = mk({ vcenterId: 'vcA2' }); const id2 = mk({ vcenterId: 'vcA2' }); approve(id); approve(id2); const [srv] = REFS.withResolvedAuth([raw(id)], { feature: 'bm-usage' });
  assert.equal((await OUT.noteCredOutcome(srv, { ok: false, rejected: true, feature: 'bm-usage' })).accountStopped, true); assert.deepEqual([at(id), at(id2)], ['account-stopped', 'account-stopped']); assert.deepEqual(ST.listAccountStops().map((x) => x.account), [acc]);
  const j = JSON.parse(fs.readFileSync(path.join(DIR, ST.STATE_FILE_NAME), 'utf8')); assert.deepEqual([Object.keys(j.accountStops), Object.keys(j.kvAccountStops)], [[], [acc]], '앞 판은 모르는 id 가 accountStops 에 있으면 파일 전체를 손상으로 보고 키 접속을 멈춘다');
  ST._resetSshAccessStateForTest(); assert.equal(at(id), 'account-stopped', '재시작해도 정지'); kv({ password: 'Base#2' }); assert.equal(at(id), 'base/Base#2'); assert.equal(ST.clearAccountStop(acc, { version: 'x' }).kept, true); assert.equal(ST.clearAccountStop(acc).ok, true); assert.deepEqual(ST.listAccountStops(), []);
  assert.equal(ST.setAccountStop('zz_1', { version: '1' }).code, 'bad-account'); assert.equal(ST.setAssign('vcA', 'linux', { account: acc }).code, 'bad-account', '묶음 지정은 공통 계정만'); assert.equal(ST.MAX_KV_ACCOUNT_STOPS, A.MAX_KV_ACCOUNTS); assert.match(fs.readFileSync(new URL('../src/sshaccess/state.js', import.meta.url), 'utf8'), new RegExp(A.KV_ACC_ID_RE.source.replace(/[\\^$[\]{}]/g, '\\$&')));
});
test('⑩ 사용 기록 — 전용 비밀번호 · 구분 계정도 남고, 마지막 성공을 따로 적는다 · 앞 판 기록의 마지막이 실패면 모름(0) · 키 화면에는 전용이 섞이지 않는다', async () => {
  clean(); U._resetKeyUsageForTest(); const F = path.join(DIR, U.USAGE_FILE_NAME); const key = `SHA256:${'A'.repeat(43)}`; const row = (server, lastOk) => ({ fingerprint: key, server, corp: 'vcA', feature: 'bm-usage', firstAt: 1000, lastAt: 2000, count: 2, okCount: 1, failCount: 1, lastOk, lastCode: lastOk ? 'ok' : 'fail' });
  fs.writeFileSync(F, JSON.stringify({ rows: [row('s1', true), row('s2', false)], recent: [] })); assert.deepEqual(U.usageRows().map((r) => r.lastOkAt), [2000, 0]); assert.equal(U.usageSince(), 1000);
  const own = { id: 'srv-1', name: 'own1', host: '10.0.0.1', vcenterId: 'vcA', password: 'P#1' }; const note = async (s, o) => (await OUT.noteCredOutcome(s, { feature: 'bm-usage', ...o })).recorded; const NOW = Date.now();
  assert.deepEqual([await note(own, { ok: true }), await note({ ...own, agent: 'e' }, { ok: true }), await note({ ...own, id: 'mock-1' }, { ok: true }), await note({ ...own, password: '' }, { ok: true }), await note({ ...own, authErrorCode: 'x' }, { ok: false }), await note(own, { ok: false, authStopped: true })], [true, false, false, false, false, false]);
  const okAt = U.usageRows().find((r) => r.fingerprint === U.ownUseFingerprint('srv-1')).lastOkAt; assert.ok(okAt >= NOW); assert.equal(await note(own, { ok: false, rejected: true }), true); const r = U.usageRows().find((x) => x.fingerprint === 'OWN:srv-1'); assert.deepEqual([r.lastOk, r.lastCode, r.lastOkAt], [false, 'auth-rejected', okAt], '실패해도 마지막 성공은 남는다'); assert.deepEqual(ST.listAccountStops(), [], '전용 비밀번호의 거부는 계정 단위 정지가 아니다');
  assert.equal(await note({ ...own, credAccountId: 'kv_0123456789ab', credVersion: '1', credAccountName: '베어메탈' }, { ok: true }), true); const view = (o) => U.keyUsageView(o).rows.map((x) => x.fingerprint); assert.equal(view({}).includes('OWN:srv-1'), false); assert.equal(view({ own: true }).includes('OWN:srv-1'), true); assert.deepEqual(view({ fingerprint: 'OWN:srv-1' }), ['OWN:srv-1']);
  assert.equal(U.keyUsageView({}).recent.some((e) => e.fingerprint.startsWith('OWN:')), false); assert.equal(U.flushKeyUsage({ now: NOW + 1 }).ok, true); assert.equal(fs.readFileSync(F, 'utf8').includes('P#1'), false); U._resetKeyUsageForTest(); assert.equal(U.usageRows().find((x) => x.fingerprint === 'OWN:srv-1').lastOkAt, okAt); fs.rmSync(F, { force: true }); U._resetKeyUsageForTest();
});
test('⑪ 등록부 — 구분을 바꾸면 승인이 죽고(되돌려도 살아나지 않음) · 일반 저장 본문은 구분 · 나누기 · 승인 법인을 못 바꾼다', () => {
  clean(); kind(); const id = mk(); approve(id); const before = BM.inheritKeyOf(raw(id)); assert.equal(before.includes('|k:'), false, '구분이 없는 서버의 승인 키는 예전 글자 그대로'); const r = BM.setBmServersKind([{ id, expectKey: before }, { id: 'nope' }], 'db-bm'); assert.deepEqual([r.done, r.failed.map((x) => x.code), r.changed, r.inheritLost], [[id], ['not-found'], 1, 1]);
  assert.equal(BM.inheritActive(raw(id)), false); BM.setBmServersKind([{ id }], ''); assert.equal(raw(id).kind, undefined); assert.equal(BM.inheritActive(raw(id)), false); assert.equal(BM.setBmServersKind([{ id, expectKey: 'x' }], 'db-bm').failed[0].code, 'moved'); assert.equal(BM.setBmServersKind([{ id: mk({ agent: 'edgeA' }) }], 'db-bm').failed[0].code, 'edge-delegated');
  approve(id); const s = raw(id); BM.saveBmServer({ ...s, kind: 'x', ownFeatures: ['a'], inherit: { key: BM.inheritKeyOf(s), dc: 'dcb' } }); assert.deepEqual([raw(id).kind, raw(id).ownFeatures, raw(id).inherit.dc], [undefined, undefined, 'dca']);
  // 나눠 쓰던 전용 계정을 떼면 나누기도 사라진다(엣지로 넘겨도 남는다) · 되돌리기는 비밀번호까지
  const own = BM.setBmServerOwn(id, { username: 'cmd', password: 'Cmd#1', features: ['server-cmd', 'server-cmd'] }, {}); assert.deepEqual(raw(id).ownFeatures, ['server-cmd']); assert.equal(own.had.secret, false); assert.equal(own.undo().ok, true); assert.deepEqual([raw(id).username, raw(id).password, raw(id).ownFeatures, BM.inheritActive(raw(id))], ['root', '', undefined, true]);
  BM.setBmServerOwn(id, { username: 'cmd', password: 'Cmd#1', features: ['server-cmd'] }, {}); assert.equal(BM.setBmServerOwn(id, null, {}).had.secret, true); assert.deepEqual([raw(id).password, raw(id).ownFeatures], ['', undefined]);
  BM.setBmServerOwn(id, { username: 'cmd', password: 'Cmd#1', features: ['server-cmd'] }, {}); BM.saveBmServer({ ...raw(id), agent: 'edgeA' }); assert.deepEqual(raw(id).ownFeatures, ['server-cmd']); assert.equal(BM.setBmServerOwn(id, { username: 'cmd', keyRef: 'k_000000000000' }, {}).code, 'edge-delegated', '키는 엣지로 가지 않는다'); assert.equal(BM.setBmServerOwn(id, null, {}).ok, true);
  const x = mk(); assert.deepEqual([BM.setBmServerOwn(x, { username: 'a b', password: 'p' }, {}).code, BM.setBmServerOwn(x, { username: 'ok' }, {}).code, BM.setBmServerOwn(x, { username: 'ok', keyRef: 'bad' }, {}).code, BM.setBmServerOwn(x, { username: 'ok', password: 'p' }, { expectAddr: 'other' }).code, BM.setBmServerOwn('nope', null, {}).code], ['bad-username', 'need-secret', 'bad-ref', 'moved', 'not-found']);
  // 나눠 쓰지 않는 전용 계정은 승인을 지운다 · 이름만 고치면 비밀번호를 다시 묻지 않지만 이름이 바뀌면 묻는다(옛 비밀번호를 새 계정으로 보내지 않는다)
  approve(x); BM.setBmServerOwn(x, { username: 'solo', password: 'S#1' }, {}); assert.equal(raw(x).inherit, undefined); assert.equal(BM.setBmServerOwn(x, { username: 'SOLO' }, {}).ok, true); assert.equal(raw(x).password, 'S#1'); assert.equal(BM.setBmServerOwn(x, { username: 'solo2' }, {}).code, 'need-secret');
});
test('⑫ 소스 대조 — 물려받은 계정인가를 출처 글자로 직접 견주는 곳이 없다(구분 계정을 빠뜨린다)', () => {
  const SRC = new URL('../src/', import.meta.url); const bad = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js') && /source\s*===?\s*'(?:os|corp)'|\[\s*'own',\s*'os',\s*'corp'/.test(stripComments(fs.readFileSync(p, 'utf8')))) bad.push(path.relative(SRC.pathname, p)); } }(SRC.pathname));
  assert.deepEqual(bad, []); assert.deepEqual(['kind', 'os', 'corp', 'base', 'own', 'none', '', 'toString'].map(REFS.isInherited), [true, true, true, true, false, false, false, false]); assert.equal(K.KINDS.length, 6);
});
test('⑬ 구분 전체 계정도 거부 하나로 멈추지 않는다 — 다른 서버로 통하면 거부한 서버만 · 기록은 따로 둔 칸에(앞 판이 읽어도 멀쩡) · 새 비밀번호면 풀린다', async () => {
  clean(); const G = await import('../src/sshaccess/accountGate.js'); const asked = []; let answer = { ok: true }; G._resetAccountGateForTest({ ask: async (s) => { asked.push(s); return answer; } });
  try {
    const acc = kv(); const [a, b, c] = [mk({ vcenterId: 'vcA2' }), mk({ vcenterId: 'vcA' }), mk({ vcenterId: 'vcA' })]; for (const id of [a, b, c]) approve(id);
    const ready = (id) => REFS.withResolvedAuth([raw(id)], { feature: 'bm-usage' })[0]; const { loginStart } = await import('../src/sshaccess/accountTrust.js');
    await OUT.noteCredOutcome(ready(b), { ok: true, feature: 'bm-usage', started: loginStart() });
    const r = await OUT.noteCredOutcome(ready(a), { ok: false, rejected: true, feature: 'bm-usage', started: loginStart() });
    assert.deepEqual([r.accountStopped === true, r.refusedHere, asked], [false, true, [b]]); assert.deepEqual([at(a), at(b), at(c)], ['account-refused-here', 'base/Base#1', 'base/Base#1']); assert.deepEqual(ST.listAccountStops(), []);
    const j = JSON.parse(fs.readFileSync(path.join(DIR, ST.STATE_FILE_NAME), 'utf8')); assert.deepEqual([Object.keys(j.accountRefused), Object.keys(j.kvAccountRefused)], [[], [acc]]); assert.deepEqual(ST.refusedAccountIds(), [acc]);
    // 서버 접속 화면의 ‘거부한 서버’ 표시도 구분 전체 계정까지 본다
    const SVC = await import('../src/sshaccess/service.js'); const view = await SVC.buildView(); assert.deepEqual(view.servers.filter((s) => s.refusedInherit || s.placementIssue === 'account-refused-here' || s.authError?.code === 'account-refused-here' || JSON.stringify(s).includes('account-refused-here')).map((s) => s.id), [a]);
    ST._resetSshAccessStateForTest(); assert.equal(at(a), 'account-refused-here', '재시작해도 그 서버만');
    answer = { ok: false, rejected: true }; const r2 = await OUT.noteCredOutcome(ready(c), { ok: false, rejected: true, feature: 'bm-usage', started: loginStart() }); assert.deepEqual([r2.accountStopped, at(a), at(b)], [true, 'account-stopped', 'account-stopped'], '확인한 서버도 거부하면 모두');
    kv({ password: 'Base#3' }); assert.deepEqual([at(a), at(b)], ['base/Base#3', 'base/Base#3']);
  } finally { G._resetAccountGateForTest(); }
});
test('⑭ 전용 계정을 일부 기능에만 쓰는 서버 — 물려받은 쪽의 거부는 그쪽만 멈추고, 전용 비밀번호의 거부는 공통 계정에 아무것도 남기지 않는다', async () => {
  clean(); const G = await import('../src/sshaccess/accountGate.js'); const asked = []; G._resetAccountGateForTest({ ask: async (s) => { asked.push(s); return { ok: true }; } });
  try {
    const acc = kv(); const [a, b] = [mk({ vcenterId: 'vcA' }), mk({ vcenterId: 'vcA' })]; for (const id of [a, b]) approve(id); assert.equal(BM.setBmServerOwn(a, { username: 'cmd', password: 'Cmd#1', features: ['server-cmd'] }, {}).ok, true);
    const ready = (id, feature) => REFS.withResolvedAuth([raw(id)], { feature })[0]; const { loginStart } = await import('../src/sshaccess/accountTrust.js');
    await OUT.noteCredOutcome(ready(b, 'bm-usage'), { ok: true, feature: 'bm-usage', started: loginStart() });
    await OUT.noteCredOutcome(ready(a, 'server-cmd'), { ok: false, rejected: true, feature: 'server-cmd', started: loginStart() });
    assert.deepEqual([asked, ST.refusedAccountIds().includes(acc), ST.listAccountStops(), at(a), at(a, { feature: 'server-cmd' })], [[], false, [], 'base/Base#1', 'cmd/Cmd#1']);
    const r = await OUT.noteCredOutcome(ready(a, 'bm-usage'), { ok: false, rejected: true, feature: 'bm-usage', started: loginStart() });
    assert.deepEqual([r.refusedHere, asked, at(a), at(a, { feature: 'server-cmd' }), at(b)], [true, [b], 'account-refused-here', 'cmd/Cmd#1', 'base/Base#1']);
  } finally { G._resetAccountGateForTest(); }
});

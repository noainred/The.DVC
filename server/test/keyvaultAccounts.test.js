// 키볼트 단계 2 — 사용자 구분 · 구분 전체 계정의 저장소(src/keyvault/accounts.js). 설계 docs/design/key-vault/README.md §11.
import './_isolateConfig.js';
import test from 'node:test';
import { openRawDb } from './_rawDb.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvacct-'));
process.env.CONFIG_DIR = DIR;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const A = await import('../src/keyvault/accounts.js'); const KDB = await import('../src/keyvault/db.js');
const F = () => KDB.FILE();
const side = () => { for (const f of [`${F()}-wal`, `${F()}-shm`]) fs.rmSync(f, { force: true }); };
/** 새 프로세스처럼 — 메모리와 손잡이를 비운다. */
const restart = () => { KDB._resetVaultDbForTest(); A._resetKvAccountsForTest(); };
const wipe = () => { VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); restart(); fs.rmSync(F(), { force: true }); side(); };
const quiet = (fn) => { const w = console.warn; const l = console.log; console.warn = () => {}; console.log = () => {}; try { return fn(); } finally { console.warn = w; console.log = l; } };
const T0 = 1_800_000_000_000; const FEATS = ['bm-usage', 'bm-storage', 'server-cmd'];
const addKind = (o = {}) => { const k = A.kindInput({ key: 'db-bm', name: 'DB 서버', base: 'bm-linux', ...o }, { create: true, features: FEATS }); assert.equal(k.ok, true, k.reason); const r = A.putKind(k.next, { by: 'own', now: T0 }); assert.equal(r.ok, true, r.reason); return k.next; };
const acct = (o = {}) => ({ corp: 'dcA', kind: 'bm-linux', auth: 'password', username: 'mon', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: 'Kind#1', ...o });
const put = (o = {}, opt = {}) => { const r = A.putAcct(acct(o), { by: 'own', now: T0, pwChanged: true, ...opt }); assert.equal(r.ok, true, r.reason); return r.account; };
/** 저장소 파일을 밖에서 고친다(손잡이를 놓은 뒤). */
const edit = async (fn) => { KDB._resetVaultDbForTest(); const d = openRawDb(F()); try { fn(d); } finally { d.close(); } A._resetKvAccountsForTest(); };

test('① 구분 만들기 — 키 · 이름 · 바탕 · 인증 · 기능 판정 · 바탕과 키는 만든 뒤 못 바꾼다 · 다시 시작해도 남는다', () => {
  wipe(); const make = (o) => A.kindInput({ key: 'db-bm', name: 'DB 서버', base: 'bm-linux', ...o }, { create: true, features: FEATS }).code;
  assert.deepEqual([make({}), make({ key: 'DB' }), make({ key: '1a' }), make({ key: 'a' }), make({ key: `a${'b'.repeat(32)}` }), make({ key: 'vm-linux' }), make({ key: 'target' })], [undefined, 'bad-key', 'bad-key', 'bad-key', 'bad-key', 'reserved-key', 'reserved-key']);
  assert.deepEqual([make({ name: '' }), make({ name: 'x'.repeat(41) }), make({ name: '<b>' }), make({ name: 'iDRAC' }), make({ base: 'nope' }), make({ base: '' })], ['bad-name', 'bad-name', 'bad-name', 'dup-name', 'bad-base', 'bad-base']);
  assert.deepEqual([make({ auths: [] }), make({ auths: ['token'] }), make({ auths: ['password', 'token'] }), make({ auths: ['password'] })], ['bad-auths', 'bad-auths', 'bad-auths', undefined]);
  assert.deepEqual([make({ features: [] }), make({ features: ['nope'] }), make({ features: ['bm-usage'] }), make({ base: 'idrac', features: ['bm-usage'] })], ['bad-features', 'bad-features', undefined, 'bad-features']);
  addKind({ auths: ['ssh-key'], features: ['server-cmd', 'bm-usage'], note: '비고' }); assert.equal(make({ name: '다른 이름' }), 'dup-key'); assert.equal(make({ key: 'db2' }), 'dup-name');
  restart(); const k = A.kindByKey('db-bm'); assert.deepEqual([k.name, k.base, k.family, k.os, k.auths, k.features, k.note, k.custom, k.createdBy], ['DB 서버', 'bm-linux', 'bm', 'linux', ['ssh-key'], ['bm-usage', 'server-cmd'], '비고', true, 'own']);
  const edit1 = A.kindInput({ key: 'db-bm', name: '새 이름' }, { features: FEATS }); assert.equal(edit1.ok, true); assert.deepEqual([edit1.next.auths, edit1.next.features, edit1.next.ord], [['ssh-key'], ['bm-usage', 'server-cmd'], k.ord], '주지 않은 칸은 그대로');
  assert.equal(A.kindInput({ key: 'db-bm', base: 'vm-linux' }).code, 'base-fixed'); assert.equal(A.kindInput({ key: 'none-such', name: 'x' }).code, 'not-found'); assert.equal(A.kindInput({ key: 'bm-linux', name: 'x' }).code, 'not-found', '기본 구분은 이 길로 고치지 않는다');
  assert.equal(A.kindInput({ key: 'db-bm', features: null }, { features: FEATS }).next.features, null, '좁히기를 푼다');
});
test('② 구분 상한 50 · 순서 · 기본 구분의 이름과 숨김 · 화면이 옛 목록이면 거절', () => {
  wipe(); assert.deepEqual(A.listKinds().map((k) => k.key), ['bm-linux', 'bm-windows', 'vm-linux', 'vm-windows', 'idrac', 'network']);
  for (let i = 0; i < 50; i += 1) addKind({ key: `k${String(i).padStart(2, '0')}`, name: `구분 ${i}` });
  assert.equal(A.kindInput({ key: 'more', name: '더', base: 'idrac' }, { create: true }).code, 'too-many'); assert.equal(A.listKinds().length, 56); assert.equal(A.listKinds()[6].key, 'k00', '새 구분은 끝에');
  const order = A.listKinds().map((k) => k.key).reverse(); assert.equal(A.arrangeKinds({ order }, { by: 'own' }).ok, true); assert.deepEqual(A.listKinds().map((k) => k.key), order);
  assert.equal(A.arrangeKinds({ order: order.slice(1) }).code, 'moved'); assert.equal(A.arrangeKinds({ order: [...order.slice(1), order[1]] }).code, 'moved');
  assert.equal(A.arrangeKinds({ prefs: [{ key: 'network', name: '스위치', hidden: true }] }).ok, true); restart(); const n = A.kindByKey('network'); assert.deepEqual([n.name, n.defaultName, n.hidden, n.base], ['스위치', '네트워크 장비', true, 'network']); assert.deepEqual(A.listKinds().map((k) => k.key), order, '순서는 그대로');
  assert.equal(A.arrangeKinds({ prefs: [{ key: 'k00', hidden: true }] }).code, 'not-default'); assert.equal(A.arrangeKinds({ prefs: [{ key: 'network', name: '구분 1' }] }).code, 'dup-name'); assert.equal(A.arrangeKinds({ prefs: [{ key: 'network', name: '', hidden: false }] }).ok, true); assert.equal(A.kindByKey('network').name, '네트워크 장비');
});
test('③ 구분 전체 계정 — 법인 × 구분에 하나 · 파일 · 화면용 값 · 이력에 비밀이 없다 · 비밀번호를 넣을 때마다 새 판', () => {
  wipe(); addKind(); const a = put(); assert.match(a.id, A.KV_ACC_ID_RE); assert.deepEqual([a.hasPassword, a.password, a.sealed, a.pwSetAt], [true, undefined, undefined, T0]);
  assert.equal(fs.readFileSync(F()).includes('Kind#1'), false); assert.equal(fs.readFileSync(F()).includes('"mon"'), false, '계정 이름도 봉인 안에'); assert.equal(JSON.stringify(A.vaultHistory()).includes('Kind#1'), false);
  assert.equal(put({}, { now: T0 }).pwSetAt, T0 + 1, '같은 밀리초의 두 번째 저장도 새 판'); assert.equal(A.listAccts().length, 1, '덮어쓴다'); assert.equal(put({ username: 'mon2' }, { pwChanged: false, now: T0 + 9 }).pwSetAt, T0 + 1, '비밀번호를 넣지 않았으면 판 그대로');
  put({ corp: 'dcB' }); put({ kind: 'db-bm', auth: 'ssh-key', keyRef: `k_${'a'.repeat(12)}`, password: '' }, { pwChanged: false });
  restart(); assert.deepEqual([A.acctFor('dcA', 'bm-linux').username, A.acctFor('dcA', 'bm-linux').password, A.acctFor('dcB', 'bm-linux').corp, A.acctFor('dcC', 'bm-linux')], ['mon2', 'Kind#1', 'dcB', null]);
  const k = A.acctAsOs(A.acctFor('dcA', 'db-bm')); assert.deepEqual([k.kind, k.corp, k.dc, k.kvKind, k.os, k.keyRef, k.password, k.logon], ['os', '', 'dcA', 'db-bm', 'linux', `k_${'a'.repeat(12)}`, '', '']);
  const w = A.acctAsOs({ ...acct({ kind: 'bm-windows', auth: 'domain', domain: 'CORP' }), id: 'x' }); assert.deepEqual([w.os, w.logon, w.domain], ['windows', 'ad', 'CORP']);
  assert.deepEqual([A.dropKind('db-bm').code, A.dropAcct('kv_000000000000').code], ['in-use', 'not-found']); assert.equal(A.dropAcct(A.acctFor('dcA', 'db-bm').id, { by: 'own' }).ok, true); assert.equal(A.dropKind('db-bm', { by: 'own' }).ok, true); assert.equal(A.kindByKey('db-bm'), null);
  assert.deepEqual(['kind-added', 'acct-added', 'acct-changed', 'acct-removed', 'kind-removed'].filter((x) => !A.vaultHistory().some((h) => h.event === x)), []); assert.ok(A.vaultHistory().some((h) => h.event === 'kind-removed' && h.by === 'own'));
});
test('④ 줄을 바꿔치기하면 붙지 않는다 — 다른 법인 · 구분의 줄에 봉인을 옮겨도 그 비밀번호가 나오지 않는다 · 못 풀면 lost', async () => {
  wipe(); const a = put(); const b = put({ corp: 'dcB', password: 'Kind#B' }); await edit((d) => { const s = d.prepare('SELECT sealed FROM kv_acct WHERE id = ?').get(b.id).sealed; d.prepare('UPDATE kv_acct SET sealed = ? WHERE id = ?').run(s, a.id); });
  const x = A.acctFor('dcA', 'bm-linux'); assert.deepEqual([x.bad, x.password, x.username], ['tampered', undefined, undefined]); assert.equal(A.acctAsOs(x).password, ''); assert.equal(A.acctFor('dcB', 'bm-linux').password, 'Kind#B'); assert.equal(A.kvState().lost, 1);
  await edit((d) => { d.prepare('UPDATE kv_acct SET corp = ?, kind = ? WHERE id = ?').run('dcC', 'bm-linux', b.id); }); assert.equal(A.acctFor('dcC', 'bm-linux').bad, 'tampered', '줄의 법인만 바꿔도');
  await edit((d) => { d.prepare("UPDATE kv_acct SET sealed = substr(sealed, 1, length(sealed) - 6) || 'AAAAAA' WHERE id = ?").run(a.id); }); assert.equal(A.acctFor('dcA', 'bm-linux').bad, 'lost');
});
test('⑤ 저장소를 못 읽으면 ‘계정 없음’ 이 아니라 모름 · 한 번 읽은 프로세스는 메모리로 이어지고 저장만 막는다 · 파일을 옮기면 메모리의 것을 다시 쓴다', () => {
  wipe(); addKind(); put(); const good = () => { KDB._resetVaultDbForTest(); side(); };
  good(); const bytes = fs.readFileSync(F()); const junk = Buffer.from('이것은 데이터베이스가 아니다'.repeat(200));
  fs.writeFileSync(F(), junk); assert.equal(quiet(() => A.acctFor('dcA', 'bm-linux')).password, 'Kind#1', '읽어 둔 프로세스'); assert.deepEqual([A.kvState().mode, A.kvState().stale], ['on', true]); assert.equal(A.kvWriteIssue().code, 'keyvault-unreadable'); assert.match(A.kvWriteIssue().reason, /다른 곳으로 옮기세요/);
  fs.renameSync(F(), `${F()}.moved`); side(); assert.equal(quiet(() => A.dropAcct('kv_000000000000')).code, 'not-found', '다시 쓴 뒤 저장이 열린다'); assert.equal(A.kvState().stale, false); restart(); assert.equal(A.acctFor('dcA', 'bm-linux').password, 'Kind#1', '새 파일에 다시 썼다'); assert.equal(A.kindByKey('db-bm').name, 'DB 서버');
  good(); fs.writeFileSync(F(), junk); A._resetKvAccountsForTest(); quiet(() => { assert.deepEqual(A.acctFor('dcA', 'bm-linux'), { unreadable: true }); assert.deepEqual(A.kindByKey('db-bm'), { unreadable: true }); assert.equal(A.kindByKey('bm-linux').key, 'bm-linux', '기본 구분은 안다'); assert.equal(A.kvState().mode, 'unreadable'); assert.equal(A.vaultHistory(), null); });
  fs.rmSync(F(), { force: true }); side(); assert.equal(quiet(() => A.acctFor('dcA', 'bm-linux')), null); restart(); fs.writeFileSync(F(), bytes); assert.equal(A.acctFor('dcA', 'bm-linux').password, 'Kind#1');
});
test('⑥ 못 읽던 저장소가 빈 것으로 바뀌면 — 잃었을 수 있다고 말한다(조용히 ‘계정 없음’ 이 되지 않게)', () => {
  wipe(); KDB._resetVaultDbForTest(); fs.writeFileSync(F(), Buffer.from('x'.repeat(4096))); quiet(() => A.acctFor('dcA', 'bm-linux')); assert.equal(A.kvState().mayBeLost, false);
  fs.rmSync(F(), { force: true }); side(); KDB._resetVaultDbForTest(); assert.equal(KDB.openVaultDb({ create: true }).ok, true); assert.equal(A.kvState().mayBeLost, true); put(); assert.equal(A.kvState().mayBeLost, false, '다시 저장하면 사라진다');
});
test('⑦ 저장 방식 — 평문이면 만들지도 읽지도 않는다 · 못 읽으면 있던 것은 읽고 저장은 거절', () => {
  wipe(); fs.rmSync(F(), { force: true }); VAULT.saveSecretsPolicy({ mode: 'plain' }); restart(); assert.equal(A.acctFor('dcA', 'bm-linux'), null); assert.equal(A.kvState().mode, 'off'); assert.equal(A.putAcct(acct(), { pwChanged: true }).code, 'passwords-need-encryption'); assert.equal(A.kindInput({ key: 'aa', name: 'a', base: 'idrac' }, { create: true }).ok, true); assert.equal(A.putKind({ key: 'aa', name: 'a', base: 'idrac', auths: ['password'], features: null, note: '', ord: 9 }).code, 'passwords-need-encryption'); assert.equal(fs.existsSync(F()), false);
  VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); assert.equal(A.kvState().mode, 'absent'); put(); VAULT.saveSecretsPolicy({ mode: 'plain' }); assert.equal(A.acctFor('dcA', 'bm-linux'), null, '평문으로 바꾸면 쓰지 않는다(화면이 말한다)'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); assert.equal(A.acctFor('dcA', 'bm-linux').password, 'Kind#1', '되돌리면 그대로');
});
test('⑧ 확인 기록 — 그 사이 비밀번호가 바뀌었으면 적지 않는다 · 저장하면 앞의 확인은 지워진다', () => {
  wipe(); const a = put(); assert.equal(A.markAcctVerified(a.id, { serverName: 'srv1', secretVersion: String(T0 - 1), now: T0 + 5 }).code, 'changed'); assert.equal(A.markAcctVerified(a.id, { serverName: 'srv1', secretVersion: String(T0), now: T0 + 5 }).ok, true);
  assert.deepEqual([A.acctById(a.id).verifiedAt, A.acctById(a.id).verifiedOn], [T0 + 5, 'srv1']); put({ password: 'Kind#2' }, { now: T0 + 9 }); assert.equal(A.acctById(a.id).verifiedAt, null); assert.equal(put({}, { verifiedOn: 'srv2', now: T0 + 20 }).verifiedOn, 'srv2'); assert.equal(A.markAcctVerified('kv_000000000000', {}).code, 'not-found');
});
test('⑨ 쓰다가 실패하면 메모리도 예전 그대로 · 사유는 고정 문구', () => {
  wipe(); put(); const o = KDB.openVaultDb(); const exec = o.db.conn.exec.bind(o.db.conn); o.db.conn.exec = (sql) => { if (sql === 'COMMIT') { const e = new Error('disk /secret/path full'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = 13; throw e; } return exec(sql); };
  try { const r = A.putAcct(acct({ password: 'New#1' }), { pwChanged: true }); assert.deepEqual([r.ok, r.status, r.code], [false, 503, 'keyvault-write-failed']); assert.equal(/secret/.test(r.reason), false); assert.equal(A.acctFor('dcA', 'bm-linux').password, 'Kind#1'); } finally { o.db.conn.exec = exec; }
  assert.equal(A.putAcct(acct({ password: 'New#1' }), { pwChanged: true }).ok, true); assert.equal(A.acctFor('dcA', 'bm-linux').password, 'New#1');
});

const bust = (s) => `${s.slice(0, -6)}${s.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'}`;
test('⑩ 열쇠 판정은 저장소 전체로 — 못 푸는 서버 비밀번호만 남은 저장소에는 구분 계정도 새로 넣지 않는다(반대도) · 열린 것이 더 많으면 막지 않고 확인 값을 고쳐 적는다', async () => {
  const OWN = await import('../src/keyvault/own.js'); const mk = () => OWN.createOwnVault({ prefix: 'bm:', what: '시험', addrOf: () => 'h' }); const kc = () => { const v = KDB.openVaultDb().db.get("SELECT v FROM meta WHERE k = 'keyCheck'")?.v; return v ? VAULT.openSecret(v) : ''; };
  const breakKey = (d, own, acct1) => { const u = (q, v, k) => d.prepare(q).run(v, k); for (const r of d.prepare("SELECT k, v FROM meta WHERE k = 'keyCheck'").all()) u('UPDATE meta SET v = ? WHERE k = ?', bust(r.v), r.k); if (own) for (const r of d.prepare('SELECT target, sealed FROM own_cred').all()) u('UPDATE own_cred SET sealed = ? WHERE target = ?', bust(r.sealed), r.target); if (acct1) for (const r of d.prepare('SELECT id, sealed FROM kv_acct').all()) u('UPDATE kv_acct SET sealed = ? WHERE id = ?', bust(r.sealed), r.id); };
  // 서버 비밀번호를 못 품 → 구분 계정 저장 거절
  wipe(); quiet(() => mk().ensure([{ id: 'a', password: 'A#1' }, { id: 'b', password: 'B#1' }], { now: T0 })); await edit((d) => breakKey(d, true, false));
  assert.equal(A.kvWriteIssue({ secret: true }).code, 'key-changed'); assert.equal(A.putAcct(acct(), { pwChanged: true }).code, 'key-changed'); assert.equal(A.kvWriteIssue(), null, '비밀이 없는 저장(구분 이름)은 된다'); addKind(); assert.notEqual(kc(), 'keyvault-key-check-v1', '비밀 없는 저장은 확인 값을 바꾸지 않는다');
  // 구분 계정을 못 품 → 서버 비밀번호 저장 거절 · 그 계정을 지우면 풀린다
  wipe(); const x = put(); assert.equal(kc(), 'keyvault-key-check-v1', '구분 계정만 있어도 확인 값을 적는다'); await edit((d) => breakKey(d, false, true)); const K = mk(); quiet(() => K.ensure([], { now: T0 })); assert.equal(K.writeRefusal(T0).code, 'key-changed'); assert.equal(A.dropAcct(x.id).ok, true); assert.equal(K.writeRefusal(T0), null, '재시작 없이');
  // 열린 것이 더 많다 — 지금 키가 맞다
  wipe(); put(); put({ corp: 'dcB' }); put({ corp: 'dcC' }); await edit((d) => { breakKey(d, false, false); const r = d.prepare("SELECT id, sealed FROM kv_acct WHERE corp = 'dcC'").get(); d.prepare('UPDATE kv_acct SET sealed = ? WHERE id = ?').run(bust(r.sealed), r.id); }); assert.equal(A.kvWriteIssue({ secret: true }), null); put({ corp: 'dcD' }); assert.equal(kc(), 'keyvault-key-check-v1');
});

// 키볼트 단계 1 — 변이 검증에서 살아남은 것을 잡는 시험(손상 · 잠금 · 다시 시도 · CSV). 설계 docs/design/key-vault/README.md §10 · 규칙 src/keyvault/CLAUDE.md.
import './_isolateConfig.js';
import { openRawDb } from './_rawDb.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvmore-')); process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE; process.env.AUTH_ENABLED = 'true'; process.env.SETTINGS_OWNERS = 'own'; process.env.SSRF_ALLOW_LOOPBACK = 'true';
const REG = path.join(tmp, 'bm-storage.json'); const DB = path.join(tmp, 'keyvault.db');
const { generateSecret, generateToken } = await import('../src/auth/totp.js'); const SECRET = generateSecret();
fs.writeFileSync(path.join(tmp, 'users.json'), JSON.stringify({ users: [{ username: 'own', role: 'admin', totpEnabled: true, totpSecret: SECRET }, { username: 'adm', role: 'admin', totpEnabled: true, totpSecret: SECRET }] }));
const SV = await import('../src/security/secretVault.js'); SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const KDB = await import('../src/keyvault/db.js'); const OWN = await import('../src/keyvault/own.js'); const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const V = (over = {}) => OWN.createOwnVault({ prefix: 't:', what: '시험', addrOf: (x) => x.addr || 'h', ...over });
const wipe = () => { KDB._resetVaultDbForTest(); for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) fs.rmSync(f, { force: true }); };
const ro = (sql, ...a) => { const d = new DatabaseSync(DB, { readOnly: true }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const T0 = 1_700_000_000_000;
/** 열리기는 하지만 own_cred 를 읽지 못하는 파일 — 표 · 색인의 뿌리 쪽만 깨뜨린다(머리 쪽은 그대로). */
function breakPages() { KDB._resetVaultDbForTest(); const d = openRawDb(DB); d.exec('PRAGMA wal_checkpoint(TRUNCATE)'); const size = d.prepare('PRAGMA page_size').get().page_size; const roots = d.prepare("SELECT rootpage AS r FROM sqlite_master WHERE tbl_name = 'own_cred'").all().map((x) => x.r); d.close(); for (const f of [`${DB}-wal`, `${DB}-shm`]) fs.rmSync(f, { force: true }); const b = fs.readFileSync(DB); for (const r of roots) b.fill(0xff, (r - 1) * size, r * size); fs.writeFileSync(DB, b); }

test('M1 저장소는 열리지만 표를 읽지 못하면(쪽 손상) — 빈 저장소로 보지 않는다 · 붙지 않는다', () => {
  wipe(); const items = [{ id: 'x', password: 'X#1' }]; V().ensure(items, { now: T0 }); breakPages();
  const K = V(); assert.equal(K.ensure(items, { now: T0 }).mode, 'unreadable'); assert.deepEqual(K.take(items[0]), { issue: 'vault-unreadable' });
});
test('X1 그 상태에서 안내대로 파일을 옮기면 1분 안에 다시 만들어진다(재시작 없이)', () => {
  wipe(); const items = [{ id: 'x', password: 'X#1' }]; V().ensure(items, { now: T0 }); breakPages();
  const K = V(); assert.equal(K.ensure(items, { now: T0 }).mode, 'unreadable');
  fs.renameSync(DB, `${DB}.bad`); for (const f of [`${DB}-wal`, `${DB}-shm`]) fs.rmSync(f, { force: true });
  assert.equal(K.ensure(items, { now: T0 + 61_000 }).mode, 'on', '안내: ' + OWN.REBUILD_GUIDE); assert.equal(fs.existsSync(DB), true);
});
test('X1b 비교 — 파일 전체가 깨진 경우(열기부터 실패)는 옮기면 풀린다', () => {
  wipe(); const items = [{ id: 'x', password: 'X#1' }]; fs.writeFileSync(DB, 'garbage'.repeat(1000)); const K = V(); assert.equal(K.ensure(items, { now: T0 }).mode, 'unreadable');
  fs.renameSync(DB, `${DB}.bad`); assert.equal(K.ensure(items, { now: T0 + 61_000 }).mode, 'on');
});
test('X2 키로 접속하는 서버 — 남아 있던 옛 비밀번호를 못 읽어도 키 거부로 멈춘 것은 멈춘 채여야 한다', async () => {
  const REFS = await import('../src/bmusage/onboard/refs.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const U = await import('../src/bmusage/poller.js');
  const pem = crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
  const k = KS.addKey({ name: 'x2', privateKey: pem }, { by: 'own' }); assert.equal(k.ok, true); const s = { id: 'x2', name: 'x2', host: '10.0.0.8', port: 22, username: 'root', password: 'Old#1', keyRef: k.key.id, mounts: ['/'] };
  const [good] = REFS.withResolvedAuth([s], { feature: 'bm-usage' }); const [lost] = REFS.withResolvedAuth([{ ...s, password: '', vaultIssue: 'vault-unreadable' }], { feature: 'bm-usage' });
  assert.ok(good.privateKey && lost.privateKey && !lost.authError, '둘 다 키로 접속한다');
  const tg = { key: 'TAG-X2', name: 'x2' }; U.recordOsAuthOutcome({ ...tg, osHost: good }, { ok: false, errorText: 'All configured authentication methods failed' }); assert.ok(U.osAuthStopFor({ ...tg, osHost: good }), '전제');
  assert.ok(U.osAuthStopFor({ ...tg, osHost: lost }), '같은 키로 접속하므로 정지도 그대로여야 한다');
});
test('X3 처음 옮길 때 키가 남지 않는다고 미룬 것을 — 1분 뒤 다시 시도가 그 임시 키로 쓰지 않는다', async () => {
  const { execFileSync } = await import('node:child_process'); const dir = fs.mkdtempSync(path.join(tmp, 'x3-'));
  for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.copyFileSync(path.join(tmp, f), path.join(dir, f));
  const out = JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `const fs = (await import('node:fs')).default; const l = console.log; console.log = console.warn = console.error = () => {}; const ren = fs.renameSync; fs.renameSync = function (a, b) { if (String(b).endsWith('secrets-key')) { const e = new Error('ENOSPC'); e.code = 'ENOSPC'; throw e; } return ren.call(this, a, b); };
    const OWN = await import(${JSON.stringify(new URL('../src/keyvault/own.js', import.meta.url).href)}); const SV = await import(${JSON.stringify(new URL('../src/security/secretVault.js', import.meta.url).href)}); const K = OWN.createOwnVault({ prefix: 't:', addrOf: (x) => x.addr || 'h' }); const it = [{ id: 'x', password: 'X#1' }];
    K.ensure(it, { now: ${T0} }); const p1 = K.status(it).pending?.code; K.ensure(it, { now: ${T0 + 61_000} }); const p2 = K.status(it).pending?.code || null; let save = ''; let wrote = 0; const f = { write: () => { wrote += 1; }, keep: () => () => {} }; try { K.commit([{ id: 'x', password: 'X#2' }], f, { now: ${T0 + 62_000} }); } catch (e) { save = e.code; } const pre = K.writeRefusal(${T0 + 62_000})?.code; const w0 = wrote; K.commit([], f, { now: ${T0 + 63_000} }); const del = wrote - w0; const D = await import(${JSON.stringify(new URL('../src/keyvault/db.js', import.meta.url).href)}); l('@@' + JSON.stringify({ p1, p2, save, pre, w0, del, durable: SV.secretsKeyStatus().durable, rows: D.openVaultDb().db.all('SELECT COUNT(*) AS n FROM own_cred')[0].n }));`], { env: { ...process.env, CONFIG_DIR: dir }, encoding: 'utf8' }).split('@@')[1]);
  assert.deepEqual(out, { p1: 'key-ephemeral', p2: 'key-ephemeral', save: 'key-ephemeral', pre: 'key-ephemeral', w0: 0, del: 1, durable: false, rows: 0 }, '새 비밀번호는 거절(OTP 전에 안다) · 지우기는 된다');
});
test('M2 맞추기 쓰기가 실패한 뒤의 다시 시도 — 새 값을 쓰고, 그 사이 이 포탈에서 지운 대상은 지우고, 처음부터 목록에 없던 것은 남긴다', () => {
  wipe(); V().ensure([{ id: 'x', password: 'X#1' }, { id: 'y', password: 'Y#1' }, { id: 'z', password: 'Z#1' }], { now: T0 }); const o = KDB.openVaultDb(); const exec = o.db.conn.exec.bind(o.db.conn); const K = V(); const it = [{ id: 'x', password: 'X#2' }];
  o.db.conn.exec = (sql) => { if (sql === 'COMMIT') { const e = new Error('disk full'); e.code = 'ERR_SQLITE_ERROR'; throw e; } return exec(sql); }; K.ensure([...it, { id: 'y', password: 'Y#1' }], { now: T0 }); assert.ok(K.status(it).pending); K.commit(it, { write: () => {}, keep: () => () => {} }, { now: T0 + 1 }); assert.ok(K.status(it).pending, '전제 — 지우기도 아직 못 씀'); o.db.conn.exec = exec;
  K.ensure(it, { now: T0 + 62_000 }); assert.equal(K.status(it).pending, null); assert.deepEqual(ro('SELECT target FROM own_cred ORDER BY target').map((r) => r.target), ['t:x', 't:z']); assert.equal(K.status(it).orphans.n, 1);
});
test('M3 옮긴 값의 ‘바꾼 때’ 는 모름(null) — 값 나이를 지어내지 않는다 · 사람이 바꾼 것만 시각이 있다', () => {
  wipe(); const it = [{ id: 'x', password: 'X#1' }]; const K = V(); K.ensure(it, { now: T0 }); assert.deepEqual(K.ageOf('x'), { changedAt: null, movedAt: T0, src: 'moved' });
  K.commit([{ id: 'x', password: 'X#2' }], { write() {}, keep: () => () => {} }, { now: T0 + 5 }); assert.deepEqual(K.ageOf('x'), { changedAt: T0 + 5, movedAt: T0, src: 'set' });
});
test('M4 이력은 상한을 넘으면 오래된 것부터 지운다', () => {
  wipe(); const it = [{ id: 'x', password: 'X#1' }]; const K = V(); K.ensure(it, { now: T0 }); const o = KDB.openVaultDb(); o.db.tx(() => { for (let i = 0; i < KDB.HIST_MAX + 50; i += 1) o.db.run('INSERT INTO hist (ts, target, event) VALUES (?, ?, ?)', i, 't:x', 'changed'); });
  K.commit([{ id: 'x', password: 'X#3' }], { write() {}, keep: () => () => {} }, { now: T0 }); assert.ok(o.db.get('SELECT COUNT(*) AS n FROM hist').n <= KDB.HIST_MAX);
});
test('M5 잠겨서 못 연 것은 ‘손상’ 이라고 말하지 않는다 · 파일을 지우지 않고 · 풀리면 이어진다', () => {
  wipe(); const it = [{ id: 'x', password: 'X#1' }]; V().ensure(it, { now: T0 }); KDB._resetVaultDbForTest(); const real = DatabaseSync.prototype.prepare;
  DatabaseSync.prototype.prepare = function (sql) { if (String(sql).includes('sqlite_master')) { const e = new Error('database is locked'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = 5; e.errstr = 'database is locked'; throw e; } return real.call(this, sql); };
  const K = V(); try { assert.equal(K.ensure(it, { now: T0 }).mode, 'unreadable'); } finally { DatabaseSync.prototype.prepare = real; }
  assert.equal(K.status(it).issue.code, 'locked'); assert.match(K.status(it).issue.reason, /잠겨/); assert.equal(K.ensure(it, { now: T0 + 61_000 }).mode, 'on'); assert.deepEqual(K.take(it[0]), { value: 'X#1' });
});
test('M6 못 읽는 동안 비운 비밀번호를 다시 넣는 저장은 거절한다(같은 값이어도)', () => {
  wipe(); fs.writeFileSync(DB, 'garbage'.repeat(1000)); const K = V(); const it = [{ id: 'x', password: 'X#1' }]; K.ensure(it, { now: T0 }); const f = { write() {}, keep: () => () => {} };
  K.commit([{ id: 'x', password: '' }], f, { now: T0 }); assert.throws(() => K.commit(it, f, { now: T0 }), (e) => e.code === 'keyvault-unreadable'); assert.equal(K.status(it).held, 0, '못 읽는 동안에는 가진 것으로 세지 않는다');
});
test('M7 정책을 못 읽는 동안에는 없는 저장소를 새로 만들지 않는다', () => {
  wipe(); const it = [{ id: 'x', password: 'X#1' }]; const real = DatabaseSync.prototype.exec; const K = V();
  DatabaseSync.prototype.exec = function (sql) { if (String(sql).includes('CREATE TABLE')) { const e = new Error('disk full'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = 13; throw e; } return real.call(this, sql); };
  try { K.ensure(it, { now: T0 }); } finally { DatabaseSync.prototype.exec = real; }
  assert.ok(K.status(it).pending); KDB._resetVaultDbForTest(); K.status(it); assert.equal(fs.existsSync(DB), false, '상태를 보는 것만으로 만들지 않는다');
});
test('M8 CSV 적용 — 설정 소유자가 아닌 관리자는 OTP 가 맞아도 403 · 중간 저장 실패는 줄별 사유로', async (t) => {
  wipe(); const BM = await import('../src/bmstor/registry.js'); const express = (await import('express')).default; const { api: router } = await import('../src/routes/api.js');
  const app = express(); app.use(express.json()); app.use((req, _r, next) => { req.user = { username: req.headers['x-u'], role: 'admin', scope: null }; next(); }); app.use('/api', router); const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); t.after(() => srv.close());
  const call = async (u, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/tools/bm-storage/import`, { method: 'POST', headers: { 'x-u': u, 'content-type': 'application/json' }, body: JSON.stringify(body) }); const txt = await r.text(); let j = {}; try { j = JSON.parse(txt); } catch { /* */ } return { s: r.status, j, txt }; };
  const otp = async () => { const left = 30_000 - (Date.now() % 30_000); if (left < 4000) await new Promise((r) => setTimeout(r, left + 50)); return generateToken(SECRET, { counter: Math.floor(Date.now() / 30_000) }); };
  const csv = 'name,host,port,username,password,mounts\ncs1,10.77.8.1,22,root,Csv#1,/\n';
  const a = await call('adm', { csv, otp: await otp() }); assert.equal(a.s, 403, a.txt.slice(0, 200)); assert.equal(BM.listBmServersRaw().length, 0);
  const o = KDB.openVaultDb({ create: true }); const exec = o.db.conn.exec.bind(o.db.conn); o.db.conn.exec = (sql) => { if (sql === 'COMMIT') { const e = new Error('disk full'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = 13; throw e; } return exec(sql); };
  let r; try { r = await call('own', { csv, otp: await otp() }); } finally { o.db.conn.exec = exec; }
  assert.notEqual(r.s, 500, r.txt.slice(0, 200)); assert.match(r.txt, /저장하지 않았습니다/); assert.equal(r.txt.includes('Csv#1'), false); assert.equal(BM.listBmServersRaw().length, 0);
});
void REG;

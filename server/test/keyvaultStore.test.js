// 키볼트 단계 1 — 변이 검증에서 살아남은 것을 잡는 시험(저장소 · 키 · 되돌리기 · 상태 화면). 설계 docs/design/key-vault/README.md §10 · 규칙 src/keyvault/CLAUDE.md.
import './_isolateConfig.js';
import { openRawDb } from './_rawDb.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kvgap-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE;
const REG = path.join(tmp, 'bm-storage.json'); const DB = path.join(tmp, 'keyvault.db'); const KEY = path.join(tmp, 'secrets-key');
const setPolicy = (mode) => { for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode, level: 1 })); SV._resetSecretsPolicyCache(); };
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const SV = await import('../src/security/secretVault.js');
const { config } = await import('../src/config.js');
const KDB = await import('../src/keyvault/db.js');
const OWN = await import('../src/keyvault/own.js');
const KIDX = await import('../src/keyvault/index.js');
const REFS = await import('../src/bmusage/onboard/refs.js');
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
let seq = 0;
async function boot() { KDB._resetVaultDbForTest(); seq += 1; return import(`../src/bmstor/registry.js?g=${seq}`); }
const wipe = () => { KDB._resetVaultDbForTest(); for (const f of [REG, DB, `${DB}-wal`, `${DB}-shm`]) fs.rmSync(f, { force: true, recursive: true }); for (const f of fs.readdirSync(tmp)) if (f.startsWith('bm-storage.json.corrupt')) fs.rmSync(path.join(tmp, f)); };
const srv = (id, password, extra = {}) => ({ id, name: `srv-${id}`, host: `10.9.0.${id.charCodeAt(0) % 200}`, port: 22, username: 'root', password, groups: [], mounts: ['/'], enabled: true, agent: '', ...extra });
const writeReg = (servers, settings = {}) => fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers, settings })));
const readReg = () => JSON.parse(fs.readFileSync(REG, 'utf8'));
const pwOf = (R, id) => R.listBmServersRaw().find((s) => s.id === id)?.password;
const rows = () => { const d = new DatabaseSync(DB, { readOnly: true }); try { return d.prepare('SELECT * FROM own_cred ORDER BY target').all(); } finally { d.close(); } };
const body = (s, over = {}) => ({ id: s.id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, ...over });
const bust = (sealed) => sealed.slice(0, -6) + (sealed.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA');
const failCommit = () => { const o = KDB.openVaultDb(); const exec = o.db.conn.exec.bind(o.db.conn); o.db.conn.exec = (sql) => { if (sql === 'COMMIT') { const e = new Error('disk full'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = 13; throw e; } return exec(sql); }; return () => { o.db.conn.exec = exec; }; };
/** 새 프로세스(암호화 키를 새로 읽는다) — 등록부 R 로 코드를 돌리고 결과를 받는다. */
const child = (code, env = {}) => JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `
  const R = await import(${JSON.stringify(new URL('../src/bmstor/registry.js', import.meta.url).href)}); const SV = await import(${JSON.stringify(new URL('../src/security/secretVault.js', import.meta.url).href)}); const fs = (await import('node:fs')).default;
  const l = console.log; console.log = () => {}; console.warn = () => {}; console.error = () => {}; const out = {}; const REG = ${JSON.stringify(REG)};
  ${code}
  l('@@' + JSON.stringify(out));`], { env: { ...process.env, CONFIG_DIR: tmp, ...env }, encoding: 'utf8' }).split('@@')[1]);
const VIEW = `const raw = R.listBmServersRaw(); out.pw = Object.fromEntries(raw.map((s) => [s.id, s.password])); out.issue = Object.fromEntries(raw.map((s) => [s.id, s.vaultIssue || ''])); const st = R.bmVaultStatus(); out.otherKey = st.otherKey; out.pending = st.pending; out.refusal = R.bmVaultWriteRefusal()?.code || '';`;
const SAVE = (id, over) => `try { const s = raw.find((x) => x.id === '${id}'); out.save = R.saveBmServer({ id: s.id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, ...${JSON.stringify(over)} }).ok; } catch (e) { out.save = e.code; out.st = e.status; }`;

test('G1 키가 바뀜(두 곳 모두 못 엶) — 빈 비밀번호가 아니라 못 읽음 · 새 비밀번호를 섞지 않음(key-changed) · 이름 저장이 암호문을 지키고 · 원래 키로 돌아온다', () => {
  wipe(); fs.writeFileSync(KEY, 'A'.repeat(43)); child(`fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers: ${JSON.stringify([srv('a', 'Own#A1'), srv('b', 'Own#B1')])}, settings: {} }))); ${VIEW}`);
  const reg0 = readReg().servers.map((s) => s.password); const db0 = rows().map((r) => r.sealed); assert.equal(db0.length, 2);
  fs.writeFileSync(KEY, 'B'.repeat(43));
  const r = child(`${VIEW} ${SAVE('a', { name: '이름만' })} out.nameSave = out.save; ${SAVE('b', { password: 'New#B' })} const r2 = R.listBmServersRaw(); out.issue2 = r2.map((s) => s.vaultIssue || '');`);
  assert.deepEqual(r.issue, { a: 'vault-value-lost', b: 'vault-value-lost' }); assert.deepEqual(r.pw, { a: '', b: '' });
  assert.equal(r.otherKey, true); assert.equal(r.refusal, 'key-changed'); assert.equal(r.nameSave, true); assert.equal(r.save, 'key-changed'); assert.equal(r.st, 503);
  assert.deepEqual(r.issue2, ['vault-value-lost', 'vault-value-lost']);
  assert.deepEqual(readReg().servers.map((s) => s.password), reg0); assert.deepEqual(rows().map((x) => x.sealed), db0);
  fs.writeFileSync(KEY, 'A'.repeat(43)); const back = child(VIEW); assert.deepEqual(back.pw, { a: 'Own#A1', b: 'Own#B1' }); assert.equal(back.otherKey, false);
});
test('G1b 다른 키 + 일부는 새 키로 열림 — 열린 값으로는 접속하되 저장소에는 섞지 않는다', () => {
  wipe(); fs.writeFileSync(KEY, 'A'.repeat(43)); child(`fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers: ${JSON.stringify([srv('a', 'Own#A1'), srv('b', 'Own#B1')])}, settings: {} }))); ${VIEW}`);
  const db0 = rows().map((r) => r.sealed);
  fs.writeFileSync(KEY, 'B'.repeat(43));
  const r = child(`const j = JSON.parse(fs.readFileSync(REG, 'utf8')); j.servers[1].password = SV.sealSecret('Re#B', { mode: 'encrypted', level: 1 }); fs.writeFileSync(REG, JSON.stringify(j)); ${VIEW}`);
  assert.deepEqual(r.pw, { a: '', b: 'Re#B' }); assert.equal(r.otherKey, true); assert.deepEqual(rows().map((x) => x.sealed), db0, '원래 키의 암호문을 덮지 않는다');
});
test('G2 저장소만 다른 키의 것(등록부는 전부 열림) — 지금 키로 다시 쓰고 저장이 된다 · 키 확인 값도 바뀐다', () => {
  wipe(); fs.writeFileSync(KEY, 'A'.repeat(43)); child(`fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers: ${JSON.stringify([srv('a', 'Own#A1'), srv('b', 'Own#B1')])}, settings: {} }))); ${VIEW}`);
  fs.writeFileSync(KEY, 'B'.repeat(43));
  const r = child(`fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers: ${JSON.stringify([srv('a', 'Own#A1'), srv('b', 'Own#B1')])}, settings: {} }))); ${VIEW} ${SAVE('a', { password: 'New#A' })}`);
  assert.equal(r.otherKey, false); assert.equal(r.save, true); assert.equal(r.refusal, '');
  const j = readReg(); j.servers[1].password = bust(j.servers[1].password); fs.writeFileSync(REG, JSON.stringify(j));
  const d = openRawDb(DB); d.prepare('UPDATE own_cred SET sealed = ? WHERE target = ?').run(bust(rows()[1].sealed), 'bm:b'); d.close();
  const r2 = child(`${VIEW} ${SAVE('a', { password: 'New#A2' })}`); assert.equal(r2.issue.b, 'vault-value-lost'); assert.equal(r2.otherKey, false, '키 확인 값이 지금 키의 것'); assert.equal(r2.save, true);
});
test('G2b 키 분실을 확정하면(SECRETS_KEY_LOST=true) 새 비밀번호를 저장할 수 있다', () => {
  wipe(); fs.writeFileSync(KEY, 'A'.repeat(43)); child(`fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers: ${JSON.stringify([srv('a', 'Own#A1')])}, settings: {} }))); ${VIEW}`);
  fs.writeFileSync(KEY, 'B'.repeat(43));
  const r = child(`${VIEW} ${SAVE('a', { password: 'New#A' })}`, { SECRETS_KEY_LOST: 'true' }); assert.equal(r.otherKey, false); assert.equal(r.save, true); assert.equal(child(VIEW).pw.a, 'New#A');
});
test('G3 처음 옮길 때 키가 재시작 뒤 남지 않으면(메모리 임시 키) 저장소에 쓰지 않는다', () => {
  wipe(); fs.rmSync(KEY, { force: true }); fs.writeFileSync(REG, JSON.stringify({ servers: [srv('a', 'Own#A1')], settings: {} }));
  const r = child(`const ren = fs.renameSync; fs.renameSync = function (a, b) { if (String(b).endsWith('secrets-key')) { const e = new Error('ENOSPC'); e.code = 'ENOSPC'; throw e; } return ren.call(this, a, b); }; ${VIEW} out.src = SV.secretsKeyStatus(); R.saveBmSettings({ intervalMinutes: 25 }); out.eph = R.bmVaultStatus().pending?.code;`);
  assert.equal(r.src.durable, false); assert.equal(r.pw.a, 'Own#A1'); assert.equal(r.pending?.code, 'key-ephemeral'); assert.equal(rows().length, 0);
  // 반증(재현): 설정 저장 한 번이 파일의 평문 비밀번호를 임시 키로 봉인해, 재시작 뒤 전부 열리지 않았다
  assert.equal(r.eph, 'key-ephemeral'); assert.equal(readReg().servers[0].password, 'Own#A1'); assert.equal(readReg().settings.intervalMinutes, 25); fs.writeFileSync(KEY, 'A'.repeat(43)); const again = child(VIEW); assert.equal(again.pw.a, 'Own#A1'); assert.equal(again.pending, null); assert.equal(rows().length, 1);
  fs.writeFileSync(KEY, 'A'.repeat(43));
});
test('G3b 메모리 임시 키 · 읽지 못하는 저장소 — 이름 저장이 등록부의 평문 비밀번호를 임시 키로 봉인하지 않는다', () => {
  wipe(); fs.rmSync(KEY, { force: true }); fs.writeFileSync(REG, JSON.stringify({ servers: [srv('a', 'Own#A1')], settings: {} })); fs.writeFileSync(DB, 'garbage'.repeat(2000));
  const r = child(`const ren = fs.renameSync; fs.renameSync = function (a, b) { if (String(b).endsWith('secrets-key')) { const e = new Error('ENOSPC'); e.code = 'ENOSPC'; throw e; } return ren.call(this, a, b); }; ${VIEW} out.mode = R.bmVaultStatus().mode; ${SAVE('a', { name: '이름만' })} out.src = SV.secretsKeyStatus().durable;`);
  assert.deepEqual([r.mode, r.save, r.src], ['unreadable', true, false]); assert.equal(readReg().servers[0].name, '이름만'); assert.equal(readReg().servers[0].password, 'Own#A1'); fs.writeFileSync(KEY, 'A'.repeat(43));
});
test('G3c 지금 키가 이 설치의 키가 아닌 것으로 보이면 — 되살린 값으로 등록부 파일의 원래 암호문을 덮지 않는다(원래 키가 돌아오면 전부 열린다)', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1'), srv('c', 'Own#C1')]); await boot().then((R) => R.listBmServersRaw()); const j = readReg(); for (const s of j.servers) s.password = bust(s.password); fs.writeFileSync(REG, JSON.stringify(j)); const bytes = fs.readFileSync(REG, 'utf8');
  KDB._resetVaultDbForTest(); const d = openRawDb(DB); for (const id of ['a', 'c']) { const r = d.prepare('SELECT sealed FROM own_cred WHERE target = ?').get(`bm:${id}`); d.prepare('UPDATE own_cred SET sealed = ? WHERE target = ?').run(bust(r.sealed), `bm:${id}`); } d.prepare("UPDATE meta SET v = ? WHERE k = 'keyCheck'").run(bust(d.prepare("SELECT v FROM meta WHERE k = 'keyCheck'").get().v)); d.close();
  const R = await boot(); assert.equal(pwOf(R, 'b'), 'Own#B1', '열린 값으로는 접속한다'); assert.equal(R.bmVaultStatus().otherKey, true); assert.equal(fs.readFileSync(REG, 'utf8'), bytes);
});
test('G4 등록부에서 비워진 것만 있는 맞춤도 저장소에서 지운다 · 재시작 사이에 목록에서 사라진 것은 남긴다 · 화면에서 지운 서버는 곧바로 함께 지운다(D13)', async () => {
  wipe(); fs.writeFileSync(KEY, fs.readFileSync(KEY)); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1'), srv('c', 'Own#C1')]); await boot().then((R) => R.listBmServersRaw());
  const j = readReg(); j.servers = j.servers.filter((s) => s.id !== 'b'); j.servers[1].password = ''; fs.writeFileSync(REG, JSON.stringify(j));
  const R = await boot(); R.listBmServersRaw(); assert.deepEqual(rows().map((r) => r.target), ['bm:a', 'bm:b']); assert.equal(R.bmVaultStatus().orphans.n, 1);
  R.removeBmServer('a'); assert.deepEqual(rows().map((r) => r.target), ['bm:b']);
});
test('G5 맞추기 쓰기가 실패하면 pending 으로 말하고 · 1분 뒤 다시 · 이미 있던 줄도 새 값으로', () => {
  wipe(); let t = 1_700_000_000_000; const items = [{ id: 'x', password: 'X#1' }, { id: 'y', password: 'Y#1' }];
  OWN.createOwnVault({ prefix: 't:', what: '시험', addrOf: (x) => x.addr || 'h' }).ensure(items, { now: t });
  items[0].password = 'X#2'; const K = OWN.createOwnVault({ prefix: 't:', what: '시험', addrOf: (x) => x.addr || 'h' }); const o = KDB.openVaultDb(); const exec = o.db.conn.exec.bind(o.db.conn); let begins = 0;
  o.db.conn.exec = (sql) => { if (sql === 'BEGIN IMMEDIATE') begins += 1; if (sql === 'COMMIT') { const e = new Error('disk full'); e.code = 'ERR_SQLITE_ERROR'; throw e; } return exec(sql); };
  assert.equal(K.ensure(items, { now: t }).mode, 'on'); assert.ok(K.status(items).pending, '쓰지 못한 것을 말한다'); assert.deepEqual(K.take(items[0]), { value: 'X#2' }); assert.equal(begins, 1);
  for (let i = 1; i <= 5; i += 1) K.ensure(items, { now: t + i * 1000 }); assert.equal(begins, 1, '1분 안에는 다시 쓰지 않는다');
  t += 61_000; for (let i = 0; i < 5; i += 1) K.ensure(items, { now: t + i }); assert.equal(begins, 2, '실패한 재시도도 1분을 쉰다');
  o.db.conn.exec = exec; t += 61_000; K.ensure(items, { now: t }); assert.equal(K.status(items).pending, null);
  const v = Object.fromEntries(rows().map((r) => [r.target, SV.openSecret(r.sealed)])); assert.deepEqual(v, { 't:x': 'X#2', 't:y': 'Y#1' });
});
test('G6 저장소도 못 읽고 등록부 암호도 못 풀면 — ‘비밀번호 없음’ 이 아니라 못 읽음', async () => {
  wipe(); writeReg([srv('a', 'Own#A1', { agent: 'edgeA' })]); await boot().then((R) => R.listBmServersRaw());
  const j = readReg(); j.servers[0].password = bust(j.servers[0].password); fs.writeFileSync(REG, JSON.stringify(j));
  KDB._resetVaultDbForTest(); for (const f of [`${DB}-wal`, `${DB}-shm`]) fs.rmSync(f, { force: true }); fs.writeFileSync(DB, 'garbage'.repeat(1000));
  const R = await boot(); const a = R.listBmServersRaw()[0]; assert.equal(a.password, ''); assert.equal(a.vaultIssue, 'vault-unreadable'); assert.equal(R.listBmServers()[0].hasPassword, true);
});
test('G7 저장소를 못 읽는 동안 접속처를 바꿔 비밀번호가 비는 저장 · 삭제는 된다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); await boot().then((R) => R.listBmServersRaw());
  KDB._resetVaultDbForTest(); for (const f of [`${DB}-wal`, `${DB}-shm`]) fs.rmSync(f, { force: true }); fs.writeFileSync(DB, 'garbage'.repeat(1000));
  const R = await boot(); assert.equal(R.saveBmServer(body(srv('a'), { host: '10.9.9.9' })).ok, true); assert.equal(R.removeBmServer('a').ok, true);
});
test('G8 저장소를 만들다 실패하면(디스크 가득) 반쪽 파일을 치우고 접속은 잇는다 — 0바이트 파일이 남아 있던 경우도 같다', () => {
  const real = DatabaseSync.prototype.exec;
  for (const zero of [false, true]) {
    wipe(); if (zero) fs.writeFileSync(DB, '');
    DatabaseSync.prototype.exec = function (sql) { if (String(sql).includes('CREATE TABLE')) { const e = new Error('disk full'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = 13; throw e; } return real.call(this, sql); };
    const items = [{ id: 'x', password: 'X#1' }]; const K = OWN.createOwnVault({ prefix: 't:', what: '시험', addrOf: (x) => x.addr || 'h' });
    try { assert.equal(K.ensure(items).mode, 'on', `zero=${zero}`); } finally { DatabaseSync.prototype.exec = real; }
    assert.deepEqual(K.take(items[0]), { value: 'X#1' }); assert.equal(fs.existsSync(DB), false, '만들다 만 파일을 남기면 다음 시작이 ‘있는데 못 읽음’ 으로 접속을 멈춘다');
    KDB._resetVaultDbForTest(); assert.equal(OWN.createOwnVault({ prefix: 't:', what: '시험', addrOf: (x) => x.addr || 'h' }).ensure(items).mode, 'on');
  }
});
test('G9 등록부 파일이 없던 첫 저장이 실패하면 파일도 메모리도 남기지 않는다', async () => {
  wipe(); const R = await boot(); assert.deepEqual(R.listBmServersRaw(), []); const undo = failCommit();
  try { assert.throws(() => R.saveBmServer({ name: 'n', host: '10.9.3.3', username: 'root', password: 'N#1', mounts: ['/'] }), (e) => e.code === 'keyvault-write-failed'); } finally { undo(); }
  assert.equal(fs.existsSync(REG), false); assert.equal(R.listBmServersRaw().length, 0, '거절된 새 서버가 메모리에 남으면 다음 저장이 함께 쓴다');
});
test('G10 여러 대 저장이 실패해 되돌린 뒤에도 못 푼 암호문을 지킨다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('c', 'Own#C1')]); const j = readReg(); const bad = bust(j.servers[0].password); j.servers[0].password = bad; fs.writeFileSync(REG, JSON.stringify(j));
  const R = await boot(); assert.equal(R.listBmServersRaw()[0].vaultIssue, 'vault-value-lost');
  assert.equal(R.applyBmServerBatch([{ name: 'x', host: '' }]).ok, false);
  R.saveBmSettings({ intervalMinutes: 9 }); assert.equal(readReg().servers[0].password, bad);
  assert.equal(R.saveBmServer(body(srv('a'), { name: '이름만' })).ok, true); assert.equal(R.listBmServersRaw()[0].vaultIssue, 'vault-value-lost'); assert.equal(R.listBmServers()[0].hasPassword, true);
  R.saveBmServer({ name: 'z', host: '10.9.7.7', username: 'root', password: 'Z#1', mounts: ['/'] });
  assert.equal(R.listBmServersRaw()[0].vaultIssue, 'vault-value-lost', '다른 서버의 비밀번호를 저장해도 못 읽음 표지가 남는다');
  assert.deepEqual(R.saveBmServer(body(srv('a'), { host: '10.9.9.8' })).droppedSecrets, ['password']);
});
test('G11 평문 포탈 — 열지 못한 암호문은 빈 값으로 나가되(null 이 아니다) ‘정한 계정이 없음’ 이 아니라 ‘풀지 못함’ 이다', async () => {
  wipe(); setPolicy('encrypted'); writeReg([srv('a', 'Own#A1')]); const j = readReg(); j.servers[0].password = bust(j.servers[0].password); fs.writeFileSync(REG, JSON.stringify(j));
  setPolicy('plain'); const R = await boot(); const a = R.listBmServersRaw()[0]; setPolicy('encrypted'); assert.equal(a.password, ''); assert.equal(a.vaultIssue, 'vault-value-lost'); assert.equal(R.hasOwnCred(a), true); assert.equal(R.listBmServers()[0].hasPassword, true);
  const [x] = REFS.withResolvedAuth([{ ...a, agent: 'edge-1' }], { feature: 'bm-storage' }); assert.equal(x.authErrorCode, 'vault-value-lost', '엣지에 빈 비밀번호 잡을 보내지 않는다');
});
test('G12 되돌릴 바이트를 못 읽으면 쓰지 않는다 — 실패한 저장이 등록부 파일을 지우지 않게', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); const R = await boot(); assert.equal(pwOf(R, 'a'), 'Own#A1'); const undo = failCommit(); const rf = fs.readFileSync;
  fs.readFileSync = function (f, ...a) { if (String(f) === REG) { const e = new Error('EIO'); e.code = 'EIO'; throw e; } return rf.call(this, f, ...a); };
  try { assert.throws(() => R.saveBmServer(body(srv('a'), { password: 'Own#A2' }))); } finally { fs.readFileSync = rf; undo(); }
  assert.equal(fs.existsSync(REG), true); assert.equal(SV.openSecret(readReg().servers[0].password), 'Own#A1'); assert.equal(pwOf(R, 'a'), 'Own#A1');
});
test('G13 등록부를 잠깐 못 읽었다 읽히면 비밀번호가 돌아온다(빈 목록으로 맞춘 상태가 굳지 않는다)', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); await boot().then((R) => R.listBmServersRaw()); const rf = fs.readFileSync; const R = await boot(); const dn = Date.now;
  fs.readFileSync = function (f, ...a) { if (String(f) === REG) { const e = new Error('EIO'); e.code = 'EIO'; throw e; } return rf.call(this, f, ...a); };
  try { assert.deepEqual(R.listBmServersRaw(), []); } finally { fs.readFileSync = rf; }
  Date.now = () => dn() + 120_000; try { const s = R.listBmServersRaw()[0]; assert.equal(s?.password, 'Own#A1'); assert.equal(rows().length, 1); } finally { Date.now = dn; }
});
test('G14 파일 상태를 확인하지 못하면 ‘없음’ 이 아니다 — 붙지 않고 · 파일을 지우지 않는다', () => {
  wipe(); const items = [{ id: 'x', password: 'X#1' }]; fs.writeFileSync(DB, 'garbage'.repeat(1000)); const st = fs.statSync;
  fs.statSync = function (f, ...a) { if (String(f) === DB) { const e = new Error('EACCES'); e.code = 'EACCES'; throw e; } return st.call(this, f, ...a); };
  try { const K = OWN.createOwnVault({ prefix: 't:', what: '시험', addrOf: (x) => x.addr || 'h' }); assert.equal(K.ensure(items).mode, 'unreadable'); assert.deepEqual(K.take(items[0]), { issue: 'vault-unreadable' }); } finally { fs.statSync = st; }
  assert.equal(fs.existsSync(DB), true);
});
test('G15 키 교체 저장이 실패하면 메모리의 키 참조도 되돌린다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1', { keyRef: 'k_0123456789ab' })]); const R = await boot(); R.listBmServersRaw(); const ren = fs.renameSync;
  fs.renameSync = function (a, b) { if (String(b) === REG) { const e = new Error('EIO'); e.code = 'EIO'; throw e; } return ren.call(this, a, b); };
  try { assert.throws(() => R.replaceBmServerKeyRefs('k_0123456789ab', 'k_ffffffffffff')); } finally { fs.renameSync = ren; }
  assert.equal(R.listBmServersRaw()[0].keyRef, 'k_0123456789ab');
});
test('G16 이전 기록 — 감사에 남고(값 없음) · 첫 결과는 다음 맞춤이 덮지 않는다', async () => {
  wipe(); fs.rmSync(path.join(tmp, 'audit.ndjson'), { force: true }); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1')]); const R = await boot(); const f = R.bmVaultStatus().first; assert.equal(f.moved, 2);
  const A = await import('../src/audit.js'); const txt = () => { try { return fs.readdirSync(tmp).filter((x) => x.startsWith('audit')).map((x) => fs.readFileSync(path.join(tmp, x), 'utf8')).join(''); } catch { return ''; } }; void A;
  assert.match(txt(), /키볼트로 계정 이전/); assert.match(txt(), /옮김 2/); assert.equal(txt().includes('Own#'), false);
  writeReg([srv('a', 'Changed#A'), srv('b', 'Own#B1')]); const R2 = await boot(); assert.deepEqual(R2.bmVaultStatus().first, f);
});
test('G17 비밀이 바뀌지 않는 저장은 저장소가 잠겨 있어도 된다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); const R = await boot(); assert.equal(pwOf(R, 'a'), 'Own#A1'); const o = KDB.openVaultDb(); const exec = o.db.conn.exec.bind(o.db.conn);
  o.db.conn.exec = (sql) => { if (sql.startsWith('BEGIN')) { const e = new Error('database is locked'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = 5; throw e; } return exec(sql); };
  try { assert.equal(R.saveBmSettings({ intervalMinutes: 11 }).ok, true); } finally { o.db.conn.exec = exec; }
});
test('G18 상태 화면의 수 — 못 읽음 · 엣지 · Windows · 평문 포탈의 표시 · 등록부를 못 읽으면 0 이 아니다', async () => {
  // keyvault/index.js 는 ?g= 없는 등록부를 본다 — 그 사본을 이 시험에서만 쓴다
  const BM = await import('../src/bmstor/registry.js'); wipe(); writeReg([srv('a', 'Own#A1'), srv('b', '', { agent: 'edgeA' }), srv('c', 'Own#C1', { os: 'windows' }), srv('d', '')]);
  const j = readReg(); j.servers[0].password = bust(j.servers[0].password); fs.writeFileSync(REG, JSON.stringify(j));
  const v = KIDX.buildKeyVaultView(); const k = Object.fromEntries(v.kinds.map((x) => [x.key, x]));
  assert.deepEqual({ ...k['bm-linux'].counts }, { targets: 3, own: 0, shared: 0, waiting: 0, edge: 1, none: 1, unread: 1, osUnknown: 3 });
  assert.equal(k['bm-windows'].counts.targets, 1); assert.equal(k['bm-linux'].store, 'vault'); assert.equal(v.bm.lostTotal, 1); assert.equal(v.bm.held, 1, '못 읽은 것은 가진 것으로 세지 않는다');
  setPolicy('plain'); const p = KIDX.buildKeyVaultView(); assert.equal(p.kinds[0].store, 'legacy'); assert.equal(p.policy, 'plain'); setPolicy('encrypted'); void BM;
  const r = JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `const l = console.log; console.log = console.warn = console.error = () => {}; const fs = (await import('node:fs')).default; const V = await import(${JSON.stringify(new URL('../src/keyvault/index.js', import.meta.url).href)});
    const rf = fs.readFileSync; fs.readFileSync = function (f, ...a) { if (String(f) === ${JSON.stringify(REG)}) { const e = new Error('EIO'); e.code = 'EIO'; throw e; } return rf.call(this, f, ...a); }; const v = V.buildKeyVaultView(); l('@@' + JSON.stringify({ c: v.kinds[0].counts, u: v.kinds[0].unreadable, v: v.kinds[2].unreadable }));`], { env: { ...process.env, CONFIG_DIR: tmp }, encoding: 'utf8' }).split('@@')[1]);
  assert.deepEqual(r, { c: null, u: true, v: false });
  // 정책을 못 읽음
  const pol = ['secrets-policy.json', 'secrets-policy.trusted.json'].map((f) => [f, fs.readFileSync(path.join(tmp, f))]); fs.writeFileSync(path.join(tmp, 'secrets-policy.json'), '{"mode":"weird"}'); fs.rmSync(path.join(tmp, 'secrets-policy.trusted.json'));
  const q = JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `const l = console.log; console.log = console.warn = console.error = () => {}; const V = await import(${JSON.stringify(new URL('../src/keyvault/index.js', import.meta.url).href)}); l('@@' + JSON.stringify(V.keyVaultPolicy()));`], { env: { ...process.env, CONFIG_DIR: tmp }, encoding: 'utf8' }).split('@@')[1]);
  for (const [f, b] of pol) fs.writeFileSync(path.join(tmp, f), b); assert.equal(q, 'unavailable');
});
void config;
test('G19 암호화 키가 없으면 — 디스크 탓을 하지 않고 · OTP 를 쓰기 전에 키를 되돌리라고 답한다', () => {
  wipe(); fs.writeFileSync(KEY, 'A'.repeat(43)); child(`fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers: ${JSON.stringify([srv('a', 'Own#A1')])}, settings: {} })));`); fs.rmSync(DB, { force: true }); fs.rmSync(KEY);
  const r = child(`R.listBmServersRaw(); const w = R.bmVaultWriteRefusal(); out.code = w?.code; out.reason = w?.reason; out.pending = R.bmVaultStatus().pending?.reason || '';`);
  assert.equal(r.code, 'SECRETS_KEY_MISSING'); assert.match(r.reason, /암호화 키/); assert.doesNotMatch(r.reason + r.pending, /디스크 여유/);
  fs.writeFileSync(KEY, 'A'.repeat(43)); assert.deepEqual(child(VIEW).pw, { a: 'Own#A1' });
});
test('G20 잘못된 키로 처음 돈 기동이 그 키의 확인 값을 적지 않는다 — 바른 키로 돌아오면 새 비밀번호를 저장할 수 있다', () => {
  wipe(); fs.writeFileSync(KEY, 'A'.repeat(43)); child(`fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers: ${JSON.stringify([srv('a', 'Own#A1'), srv('b', 'Own#B1')])}, settings: {} })));`); fs.rmSync(DB, { force: true });
  const j = readReg(); j.servers[1].password = bust(j.servers[1].password); fs.writeFileSync(REG, JSON.stringify(j));   // 예전부터 못 푸는 값 하나
  fs.writeFileSync(KEY, 'B'.repeat(43)); const w = child(VIEW); assert.deepEqual(w.issue, { a: 'vault-value-lost', b: 'vault-value-lost' });
  fs.writeFileSync(KEY, 'A'.repeat(43)); const r = child(`${VIEW} ${SAVE('b', { password: 'New#B' })}`); assert.equal(r.otherKey, false); assert.equal(r.pw.a, 'Own#A1'); assert.equal(r.save, true);
  assert.deepEqual(child(VIEW).pw, { a: 'Own#A1', b: 'New#B' });
});
test('G21 연 저장소의 번호(vaultGen) — 닫혔거나 파일이 바뀌면 0 이고, 다시 열면 앞의 번호가 되풀이되지 않는다(읽기 오류에서 돌아와도 쓰는 쪽이 다시 맞춘다)', () => {
  wipe(); assert.equal(KDB.vaultGen(), 0, '여는 일은 하지 않는다'); assert.equal(KDB.openVaultDb({ create: true }).ok, true); const g1 = KDB.vaultGen(); assert.ok(g1 > 0); assert.equal(KDB.openVaultDb().ok, true); assert.equal(KDB.vaultGen(), g1, '열려 있으면 그대로');
  const copy = `${DB}.copy`; KDB.dropVaultDb(); assert.equal(KDB.vaultGen(), 0); fs.copyFileSync(DB, copy); assert.equal(KDB.openVaultDb().ok, true); const g2 = KDB.vaultGen(); assert.ok(g2 > g1); fs.renameSync(copy, DB); assert.equal(KDB.vaultGen(), 0, '같은 이름의 다른 파일이다');
  const st = fs.statSync; fs.statSync = (f, ...a) => { if (String(f) === DB) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return st(f, ...a); }; try { assert.equal(KDB.vaultGen(), g2, '확인하지 못한 것은 바뀐 것이 아니다'); } finally { fs.statSync = st; }
  KDB.dropVaultDb(); assert.equal(KDB.openVaultDb().ok, true); assert.ok(KDB.vaultGen() > g2); wipe();
});

test('‘포탈 DB’ 의 설명이 이 저장소의 표를 빠짐없이 말한다 — 백업에 들어가지 않는 표(구분 전체 계정 · 사용자 구분)를 숨기지 않는다', async () => {
  const src = fs.readFileSync(new URL('../src/keyvault/db.js', import.meta.url), 'utf8'); const tables = [...src.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]); assert.ok(tables.length >= 7, tables.join());
  const { DB_GUIDE_DATA } = await import('../src/insights/dbGuideData.js'); const g = DB_GUIDE_DATA['keyvault.db']; const stores = g.stores.join('\n'); assert.deepEqual(tables.filter((t) => !stores.includes(`(${t})`)), []); assert.match(g.ifDeleted, /구분 전체 계정과 사용자가 만든 구분은 이 파일에만/); assert.match(g.cautions.join('\n'), /백업되지 않습니다/);
});

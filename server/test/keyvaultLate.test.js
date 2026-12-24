// 키볼트 단계 1 — 여덟 번째 반증(2026-12-23)에서 재현된 저장소 쪽 결함의 회귀: 저장소 파일을 직접 열지 않는다(잠금) · 평문으로 쓰는 동안 바꾼 비밀번호 · 따로 보관하던 비밀번호의 알림.
//   가져오기 · 주기 저장의 까닭은 keyvaultRoutes ⑬. 기록 docs/design/key-vault/README.md §10.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kvlate-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE;
const at = (f) => path.join(tmp, f); const REG = at('bm-storage.json'); const DB = at('keyvault.db'); const KEY = at('secrets-key');
const POL = ['secrets-policy.json', 'secrets-policy.trusted.json'];
const setPolicyFile = (mode) => { for (const f of POL) fs.writeFileSync(at(f), JSON.stringify({ mode, level: 1 })); };
setPolicyFile('encrypted'); fs.writeFileSync(KEY, 'A'.repeat(43), { mode: 0o600 });
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const u = (p) => JSON.stringify(new URL(p, import.meta.url).href);

const wipe = () => { for (const f of fs.readdirSync(tmp)) if (/^(bm-storage\.json|keyvault|idrac|secrets-|audit)/.test(f)) fs.rmSync(at(f), { force: true, recursive: true }); setPolicyFile('encrypted'); setKey('A'); };
const setKey = (c) => { fs.rmSync(KEY, { force: true }); if (c) fs.writeFileSync(KEY, c.repeat(43), { mode: 0o600 }); };
const srv = (id, password, extra = {}) => ({ id, name: `srv-${id}`, host: `10.7.0.${id.charCodeAt(0) % 200}`, port: 22, username: 'root', password, groups: [], mounts: ['/'], enabled: true, agent: '', ...extra });
const readReg = () => JSON.parse(fs.readFileSync(REG, 'utf8'));
const addrs = () => { const d = new DatabaseSync(DB, { readOnly: true }); try { return Object.fromEntries(d.prepare('SELECT target, addr FROM own_cred ORDER BY target').all().map((r) => [r.target.slice(3), r.addr ? 'set' : ''])); } finally { d.close(); } };
/** 재시작 한 번 — 새 프로세스(암호화 키를 새로 읽는다)에서 코드를 돌리고 out 을 받는다. logs = 콘솔. */
function run(code, env = {}) {
  const r = execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `
    const print = console.log; const logs = []; for (const k of ['log', 'warn', 'error']) console[k] = (...a) => logs.push(a.map(String).join(' '));
    const fs = (await import('node:fs')).default; const REG = ${JSON.stringify(REG)}; const DB = ${JSON.stringify(DB)}; const out = {};
    if (${JSON.stringify(!!env.NOKEY)}) { const w = fs.writeFileSync; const o = fs.openSync; const bad = (f) => { if (String(f).includes('secrets-key')) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); }; fs.writeFileSync = (f, ...a) => { bad(f); return w(f, ...a); }; fs.openSync = (f, ...a) => { if (a[0] && a[0] !== 'r') bad(f); return o(f, ...a); }; (await import('node:module')).syncBuiltinESMExports(); }
    const SV = await import(${u('../src/security/secretVault.js')}); const R = await import(${u('../src/bmstor/registry.js')});
    const seal = (servers, settings = {}) => fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers, settings })));
    const eff = () => Object.fromEntries(R.listBmServersRaw().map((s) => [s.id, s.vaultIssue || s.password]));
    const save = (id, over) => { const s = R.listBmServersRaw().find((x) => x.id === id) || { id: undefined, name: id, host: '10.7.9.9', port: 22, username: 'root', mounts: ['/'] };
      try { const r = R.saveBmServer({ id: s.id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, ...over }); return r.ok ? 'ok' : (r.code || r.reason); } catch (e) { return e.code; } };
    const tryIt = (f) => { try { const r = f(); return r?.ok === false ? (r.code || r.reason) : 'ok'; } catch (e) { return e.code; } };
    ${code}
    print('@@' + JSON.stringify({ ...out, logs }));`], { env: { ...process.env, CONFIG_DIR: tmp, ...env }, encoding: 'utf8' });
  return JSON.parse(r.split('@@')[1]);
}
const seed = (servers) => run(`seal(${JSON.stringify(servers)}); out.eff = eff();`);

test('E1 저장할 수 있는지 볼 때 keyvault.db 를 직접 열지 않는다 — 열었다 닫으면 SQLite 의 잠금이 풀려, 바깥 도구가 한 번 읽은 뒤의 쓰기가 재시작 때 사라졌다', () => {
  wipe(); seed([srv('a', 'A#1'), srv('b', 'B#1')]);
  const r = run(`
    const locks = () => { try { const ino = String(fs.statSync(DB).ino); return fs.readFileSync('/proc/locks', 'utf8').split('\\n').filter((l) => l.includes(' ' + process.pid + ' ') && l.includes(':' + ino + ' ')).length; } catch { return null; } };
    eff(); out.before = locks(); const opened = []; const o = fs.openSync; fs.openSync = (f, ...a) => { opened.push(String(f)); return o(f, ...a); }; (await import('node:module')).syncBuiltinESMExports();
    out.no = R.bmVaultWriteRefusal(); out.peek = R.bmVaultWriteRefusal({ peek: true }); out.saved = save('a', { password: 'A#2' }); out.after = locks(); out.db = opened.filter((f) => /\\.db(-wal|-shm)?$/.test(f)); out.reg = opened.some((f) => f.endsWith('bm-storage.json'));`);
  assert.equal(r.no, null); assert.equal(r.peek, null); assert.equal(r.saved, 'ok'); assert.deepEqual(r.db, []); assert.equal(r.reg, true, '전제 — 등록부 파일(JSON)은 예전처럼 열어 본다');
  if (process.platform === 'linux') { assert.ok(r.before > 0, '전제 — 본체에 잠금이 있다'); assert.equal(r.after, r.before); }
});

test('E2 평문으로 쓰는 동안 바꾼 · 비운 비밀번호는 — 다시 암호화로 바꿀 때 키볼트의 옛 값으로 되살리지 않는다 · 바꾸지 않은 서버는 그대로 되살린다', () => {
  wipe(); seed([srv('a', 'A#1'), srv('b', 'B#1'), srv('c', 'C#1')]); const bak = fs.readFileSync(REG); setKey('B');
  let r = run("out.x = ['a', 'b', 'c'].map((i) => save(i, { password: i + '#2' })); out.eff = eff();", { SECRETS_KEY_LOST: 'true' }); assert.deepEqual(r.eff, { a: 'a#2', b: 'b#2', c: 'c#2' });
  const plain = "SV.saveSecretsPolicy({ mode: 'plain' }); SV.migrateSecretFiles({ mode: 'plain' });";
  r = run(`eff(); ${plain} eff(); out.x = [save('a', { password: 'a#3' }), save('c', { password: 'c#2', note: 'x' })]; out.eff = eff();`, { SECRETS_KEY_LOST: 'true' }); assert.equal(r.eff.a, 'a#3'); assert.equal(r.eff.b, 'b#2');
  assert.deepEqual(addrs(), { a: '', b: 'set', c: 'set' }, '바뀐 서버의 줄만 낡았다고 적는다');
  fs.writeFileSync(REG, bak); r = run("out.plain = eff(); SV.saveSecretsPolicy({ mode: 'encrypted' }); out.eff = eff();"); assert.deepEqual(r.eff, { a: 'vault-value-lost', b: 'b#2', c: 'c#2' }, '이미 바뀐 옛 비밀번호(a#2)는 나가지 않는다');
  assert.deepEqual(run('out.eff = eff();').eff, { a: 'vault-value-lost', b: 'b#2', c: 'c#2' }, '재시작해도 같다');
  r = run("out.set = save('a', { password: 'a#4' }); out.eff = eff();"); assert.deepEqual([r.set, r.eff.a], ['ok', 'a#4']); assert.equal(addrs().a, 'set'); assert.equal(run('out.eff = eff();').eff.a, 'a#4');
});

test('E3 평문으로 바꾼 뒤 바꾼 비밀번호를 저장소에 표시하지 못했으면(잠금) — 같은 실행에서 다시 켤 때 표시한다 · 등록부로 맞춰지는 서버는 영향이 없다 · 저장소가 없으면 만들지 않는다', () => {
  wipe(); seed([srv('a', 'A#1'), srv('b', 'B#1')]);
  const r = run(`eff(); SV.saveSecretsPolicy({ mode: 'plain' }); eff(); const { DatabaseSync } = await import('node:sqlite'); const lock = new DatabaseSync(DB); lock.exec('BEGIN IMMEDIATE'); const t = Date.now(); out.set = save('a', { password: 'A#2' }); out.ms = Date.now() - t; lock.exec('ROLLBACK'); lock.close();
    SV.saveSecretsPolicy({ mode: 'encrypted' }); out.eff = eff();`);
  assert.equal(r.set, 'ok'); assert.ok(r.ms < 2000, `잠금을 기다리지 않는다(${r.ms}ms)`); assert.deepEqual(r.eff, { a: 'A#2', b: 'B#1' }); assert.deepEqual(addrs(), { a: 'set', b: 'set' }); assert.deepEqual(run('out.eff = eff();').eff, { a: 'A#2', b: 'B#1' });
  wipe(); setPolicyFile('plain'); run(`fs.writeFileSync(REG, JSON.stringify({ servers: ${JSON.stringify([srv('a', 'A#1')])}, settings: {} })); eff(); out.x = save('a', { password: 'A#2' });`); assert.equal(fs.existsSync(DB), false, '평문 포탈에는 저장소를 만들지 않는다');
});

test('E4 따로 보관하던 비밀번호가 지금 쓰는 평문과 다르고 지금 키로 풀리면 — 바꾸지 않고 로그로 말한다(값 없음) · 같으면 말하지 않는다', () => {
  wipe(); seed([srv('a', 'Old#A'), srv('b', 'Same#B')]); const sealed = readReg().servers.map((s) => s.password); setPolicyFile('plain');
  fs.writeFileSync(REG, JSON.stringify({ servers: [srv('a', 'New#A'), srv('b', 'Same#B')], settings: {}, sealedWas: { a: sealed[0], b: sealed[1] } }));
  const r = run('out.eff = eff();'); assert.deepEqual(r.eff, { a: 'New#A', b: 'Same#B' }); const said = r.logs.filter((l) => /따로 보관하던 비밀번호가 1건/.test(l)); assert.equal(said.length, 1); assert.doesNotMatch(r.logs.join(' '), /Old#A|New#A|Same#B/);
});

/* ── 아홉 번째 반증(2026-12-23)의 저장소 쪽 4건 ── */

test('E5 평문 포탈이 따로 보관하던 암호문을 살필 때 — 키가 없으면 새 키 파일을 만들지 않고, 키가 다르면 ‘복호 실패’ 로 적지 않는다', () => {
  wipe(); seed([srv('a', 'Old#A')]); const sealed = readReg().servers[0].password; const put = () => fs.writeFileSync(REG, JSON.stringify({ servers: [srv('a', 'New#A')], settings: {}, sealedWas: { a: sealed } }));
  for (const [name, c] of [['키가 없음', null], ['다른 키', 'B']]) { setPolicyFile('plain'); setKey(c); put(); const r = run("out.eff = eff(); out.x = save('a', { name: 'n' }); R.saveBmSettings({ intervalMinutes: 20 }); out.key = fs.readdirSync(process.env.CONFIG_DIR).filter((f) => f === 'secrets-key');"); assert.deepEqual([name, r.eff, r.x, r.key], [name, { a: 'New#A' }, 'ok', c ? ['secrets-key'] : []]); assert.deepEqual(r.logs.filter((l) => /복호|decrypt|풀지 못/i.test(l)), [], name); assert.equal(readReg().sealedWas.a, sealed, '보관은 이어진다'); }
});

test('E6 잠긴 채 비밀번호를 바꿨다가 같은 값으로 되돌린 서버 — 다시 암호화로 켜면 접속처 표지가 돌아온다(빈 채 남으면 되살릴 수 없다)', () => {
  wipe(); seed([srv('a', 'A#1'), srv('b', 'B#1')]);
  const r = run(`eff(); SV.saveSecretsPolicy({ mode: 'plain' }); eff(); const { DatabaseSync } = await import('node:sqlite'); const lock = new DatabaseSync(DB); lock.exec('BEGIN IMMEDIATE'); out.set = [save('a', { password: 'A#2' }), save('a', { password: 'A#1' })]; lock.exec('ROLLBACK'); lock.close(); SV.saveSecretsPolicy({ mode: 'encrypted' }); out.eff = eff();`);
  assert.deepEqual(r.set, ['ok', 'ok']); assert.deepEqual(r.eff, { a: 'A#1', b: 'B#1' }); assert.deepEqual(addrs(), { a: 'set', b: 'set' });
});

test('E7 저장할 수 있는지는 저장소의 -wal 이 자랄 자리까지 써 본다 — 등록부만큼만 보면 ‘저장할 수 있음’ 이라 해 놓고 저장이 실패했다', () => {
  wipe(); seed([srv('a', 'A#1')]);
  const r = run(`eff(); const { syncBuiltinESMExports } = await import('node:module'); const w = fs.writeSync; let room = 1 << 30; const names = new Map(); const o = fs.openSync; fs.openSync = (f, ...a) => { const fd = o(f, ...a); names.set(fd, String(f)); return fd; };
    fs.writeSync = (fd, b, ...a) => { if ((names.get(fd) || '').includes('keyvault.db') && b.length > room) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return w(fd, b, ...a); }; syncBuiltinESMExports();
    out.full = R.bmVaultWriteRefusal()?.code || null; room = 900 * 1024; out.small = R.bmVaultWriteRefusal()?.code || null; out.peek = R.bmVaultWriteRefusal({ peek: true })?.code || null; room = 2 << 20; out.enough = R.bmVaultWriteRefusal()?.code || null;`);
  assert.deepEqual([r.full, r.small, r.enough], [null, 'keyvault-write-failed', null]);
});

test('E8 평문 포탈에 손상된 keyvault.db 가 남아 있어도 — 비밀번호 저장은 되고, 저장할 때마다 경고를 쌓지 않는다 · 파일은 그대로 둔다', () => {
  wipe(); seed([srv('a', 'A#1')]); run("SV.saveSecretsPolicy({ mode: 'plain' }); SV.migrateSecretFiles({ mode: 'plain' });"); for (const x of ['-wal', '-shm']) fs.rmSync(`${DB}${x}`, { force: true }); fs.writeFileSync(DB, 'garbage '.repeat(2000)); const was = fs.readFileSync(DB);
  const r = run("out.x = [eff().a, save('a', { password: 'A#2' }), save('a', { password: 'A#3' }), eff().a];"); assert.deepEqual(r.x, ['A#1', 'ok', 'ok', 'A#3']); assert.deepEqual(r.logs.filter((l) => /keyvault|키볼트/i.test(l)), []); assert.deepEqual(fs.readFileSync(DB), was);
});

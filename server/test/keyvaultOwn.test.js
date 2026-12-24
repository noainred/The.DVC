// 키볼트 단계 1 — 대상 전용 계정의 비밀 값 저장소(server/src/keyvault/{db,own}.js)와 베어메탈 등록부(bmstor/registry.js)의 이음새.
//   설계 docs/design/key-vault/README.md §4 · D2 · D9 · D10 · D13. 등록부를 `?n=` 로 새로 불러와 ‘재시작’ 을 흉내 낸다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kvown-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
const REG = path.join(tmp, 'bm-storage.json'); const DB = path.join(tmp, 'keyvault.db');
const setPolicy = (mode) => { for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode, level: 1 })); SV._resetSecretsPolicyCache(); };
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const { config } = await import('../src/config.js');
const SV = await import('../src/security/secretVault.js');
const KDB = await import('../src/keyvault/db.js');
const OWN = await import('../src/keyvault/own.js');
const REFS = await import('../src/bmusage/onboard/refs.js');
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

let seq = 0;
/** 재시작 — 등록부 · 키볼트 상태를 새로 읽는다(DB 손잡이도 닫는다). */
async function boot() { KDB._resetVaultDbForTest(); seq += 1; return import(`../src/bmstor/registry.js?n=${seq}`); }
const wipe = () => { KDB._resetVaultDbForTest(); for (const f of [REG, DB, `${DB}-wal`, `${DB}-shm`]) fs.rmSync(f, { force: true, recursive: true }); for (const f of fs.readdirSync(tmp)) if (f.startsWith('bm-storage.json.corrupt')) fs.rmSync(path.join(tmp, f)); };
const srv = (id, password, extra = {}) => ({ id, name: `srv-${id}`, host: `10.9.0.${id.length + id.charCodeAt(id.length - 1) % 200}`, port: 22, username: 'root', password, groups: [], mounts: ['/'], enabled: true, agent: '', ...extra });
const writeReg = (servers, settings = {}) => fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers, settings })));
const readReg = () => JSON.parse(fs.readFileSync(REG, 'utf8'));
const pwOf = (R, id) => R.listBmServersRaw().find((s) => s.id === id)?.password;
const rows = () => { const d = new DatabaseSync(DB, { readOnly: true }); try { return d.prepare('SELECT * FROM own_cred ORDER BY target').all(); } finally { d.close(); } };
const hist = () => { const d = new DatabaseSync(DB, { readOnly: true }); try { return d.prepare('SELECT target, event FROM hist ORDER BY id').all().map((r) => `${r.target}:${r.event}`); } finally { d.close(); } };
const body = (s, over = {}) => ({ id: s.id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, ...over });

test('평문 저장 방식 — 키볼트를 만들지도 읽지도 않는다(예전 그대로 · D10)', async () => {
  wipe(); setPolicy('plain'); writeReg([srv('a', 'Plain#1')]);
  const R = await boot();
  assert.equal(pwOf(R, 'a'), 'Plain#1'); assert.equal(R.bmVaultOn(), false); assert.equal(R.bmVaultStatus().mode, 'off');
  assert.equal(R.saveBmServer(body(srv('a'), { password: 'Plain#2' })).ok, true);
  assert.equal(pwOf(R, 'a'), 'Plain#2'); assert.equal(readReg().servers[0].password, 'Plain#2');
  assert.equal(fs.existsSync(DB), false); assert.equal(fs.existsSync(path.join(tmp, 'secrets-key')), false, '키 파일도 만들지 않는다(S-07 흔적)');
});

test('암호화 — 처음 읽을 때 옮기고 · 두 곳 모두 암호문 · 결과(옮김 수)를 남긴다', async () => {
  wipe(); setPolicy('encrypted'); writeReg([srv('a', 'Own#A1'), srv('b', ''), srv('c', 'Own#C1', { keyRef: 'k_0123456789ab' })]);
  const before = fs.readFileSync(REG, 'utf8');
  const R = await boot();
  assert.equal(pwOf(R, 'a'), 'Own#A1'); assert.equal(pwOf(R, 'b'), ''); assert.equal(pwOf(R, 'c'), 'Own#C1');
  assert.equal(fs.readFileSync(REG, 'utf8'), before, '옮기기는 등록부 파일을 건드리지 않는다(되돌리기 · 백업)');
  const rs = rows(); assert.deepEqual(rs.map((r) => [r.target, r.src]), [['bm:a', 'moved'], ['bm:c', 'moved']]);
  for (const r of rs) assert.ok(SV.isSealed(r.sealed));
  assert.equal(fs.readFileSync(DB).includes('Own#A1'), false); assert.equal(fs.statSync(DB).mode & 0o777, 0o600);
  const { ownPasswordUse } = await import('../src/bmusage/onboard/refs.js'); const st = R.bmVaultStatus(ownPasswordUse); assert.equal(st.mode, 'on'); assert.equal(st.first.moved, 2); assert.equal(st.held, 2); assert.equal(st.shadowed, 1, '키가 먼저라 지금 안 쓰이는 비밀번호'); assert.equal(st.pending, null);
  assert.equal(JSON.stringify(st).includes('Own#'), false); assert.equal(R.listBmServers().find((s) => s.id === 'a').hasPassword, true); assert.equal(R.listBmServers().find((s) => s.id === 'b').hasPassword, false);
  // 다시 시작해도 다시 옮기지 않는다
  const R2 = await boot(); assert.equal(pwOf(R2, 'a'), 'Own#A1'); assert.deepEqual(hist(), ['bm:a:moved', 'bm:c:moved']); assert.equal(R2.bmVaultStatus().first.moved, 2);
});

test('저장 · 바꿈 · 비움(주소 바뀜) · 삭제가 두 곳에 함께 — 삭제하면 전용 계정도 지운다(D13)', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1')]);
  const R = await boot(); assert.equal(pwOf(R, 'a'), 'Own#A1');
  assert.equal(R.saveBmServer(body(srv('a'), { password: 'Own#A2' })).ok, true);
  assert.equal(pwOf(R, 'a'), 'Own#A2'); assert.equal(SV.openSecret(readReg().servers.find((s) => s.id === 'a').password), 'Own#A2'); assert.equal(SV.openSecret(rows()[0].sealed), 'Own#A2');
  assert.ok(rows()[0].changed_at > 0, '바꾼 때를 적는다(값 나이)');
  const n0 = rows().map((r) => r.updated_at); R.saveBmSettings({ intervalMinutes: 7 }); assert.deepEqual(rows().map((r) => r.updated_at), n0, '비밀이 달라지지 않는 저장은 저장소를 건드리지 않는다');
  const moved = R.saveBmServer(body(srv('a'), { host: '10.9.9.9' })); assert.equal(moved.ok, true); assert.equal(pwOf(R, 'a'), '', '접속처가 바뀌면 승계하지 않는다');
  assert.deepEqual(rows().map((r) => r.target), ['bm:b']);
  assert.equal(R.removeBmServer('b').ok, true); assert.deepEqual(rows(), []);
  assert.deepEqual(hist().slice(2), ['bm:a:changed', 'bm:a:cleared', 'bm:b:removed']);
  const R2 = await boot(); assert.equal(pwOf(R2, 'a'), ''); assert.equal(R2.listBmServersRaw().length, 1);
});

test('등록부가 이긴다 — 백업 복원 · 이전 판에서 바꾼 값을 다음 시작 때 맞춘다 · 목록에 없는 서버의 값은 남겨 두고 센다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1'), srv('c', 'Own#C1')]);
  await boot().then((R) => R.listBmServersRaw());
  writeReg([srv('a', 'Restored#A'), srv('b', '')]);   // 파일만 바뀜(키볼트는 옛 값)
  const R = await boot();
  assert.equal(pwOf(R, 'a'), 'Restored#A'); assert.equal(pwOf(R, 'b'), ''); assert.equal(SV.openSecret(rows()[0].sealed), 'Restored#A'); assert.deepEqual(rows().map((r) => r.target), ['bm:a', 'bm:c']); assert.deepEqual(R.bmVaultStatus().orphans, { n: 1, lost: 0 });
  assert.deepEqual(hist().slice(3).sort(), ['bm:a:resynced', 'bm:b:cleared']);
  const l = R.bmVaultStatus().last; assert.deepEqual([l.resynced, l.cleared, l.moved, l.lost], [1, 1, 0, 0]);
});

test('등록부 파일이 손상돼 비었을 때는 저장소의 값을 지우지 않는다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); await boot().then((R) => R.listBmServersRaw());
  fs.writeFileSync(REG, '{broken');
  const R = await boot(); assert.deepEqual(R.listBmServersRaw(), []); assert.equal(rows().length, 1);
});

test('저장소를 못 읽으면 — 붙지 않는다 · 옛 칸으로 넘어가지 않는다 · 비밀이 바뀌는 저장만 거절한다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', '')]); await boot().then((R) => R.listBmServersRaw());
  KDB._resetVaultDbForTest(); for (const f of [`${DB}-wal`, `${DB}-shm`]) fs.rmSync(f, { force: true }); fs.writeFileSync(DB, 'not a database at all, just bytes'.repeat(200));
  const R = await boot();
  const a = R.listBmServersRaw().find((s) => s.id === 'a'); assert.equal(a.password, ''); assert.equal(a.vaultIssue, 'vault-unreadable');
  assert.equal(R.listBmServersRaw().find((s) => s.id === 'b').vaultIssue, undefined, '비밀번호가 없던 서버에는 표지를 달지 않는다');
  assert.equal(R.hasOwnCred(a), true, '못 읽음은 ‘따로 정한 계정 없음’ 이 아니다(위 단계 계정으로 가지 않게)');
  const w = REFS.withResolvedAuth([a], { feature: 'bm-usage' })[0]; assert.equal(w.authErrorCode, 'vault-unreadable'); assert.equal(w.password, '');
  assert.equal(REFS.resolveOsAuth(a, { feature: 'bm-usage' }).code, 'vault-unreadable');
  assert.equal(R.bmVaultStatus().mode, 'unreadable'); assert.equal(R.listBmServers()[0].hasPassword, true);
  assert.equal(R.saveBmServer(body(srv('a'), { name: '이름만' })).ok, true, '비밀이 바뀌지 않는 저장은 된다');
  assert.throws(() => R.saveBmServer(body(srv('a'), { password: 'New#1' })), (e) => e instanceof OWN.KeyvaultError && e.code === 'keyvault-unreadable' && e.status === 503 && !e.message.includes('New#1'));
  assert.equal(SV.openSecret(readReg().servers[0].password), 'Own#A1'); assert.equal(R.listBmServers()[0].name, '이름만', '거절된 저장은 메모리도 되돌린다');
  assert.equal(R.saveBmServer({ name: 'n', host: '10.9.3.3', username: 'root', mounts: ['/'] }).ok, true, '비밀번호 없는 새 서버는 넣을 수 있다');
  // 파일을 치우면(안내 문구대로) 등록부 값으로 다시 만든다
  fs.rmSync(DB); const R2 = await boot(); assert.equal(pwOf(R2, 'a'), 'Own#A1'); assert.equal(rows().length, 1);
});

test('저장소를 못 읽는 상태는 같은 프로세스에서 풀린다(파일이 없어지면 곧바로 · 손상은 1분마다 다시)', () => {
  wipe();
  fs.writeFileSync(DB, 'garbage'.repeat(1000)); let t = 1_700_000_000_000;
  const K = OWN.createOwnVault({ prefix: 't:', what: '시험', addrOf: (x) => x.addr || 'h' }); const items = [{ id: 'x', password: 'X#1' }];
  assert.equal(K.ensure(items, { now: t }).mode, 'unreadable'); assert.deepEqual(K.take(items[0]), { issue: 'vault-unreadable' });
  fs.rmSync(DB); assert.equal(K.ensure(items, { now: t + 1000 }).mode, 'unreadable', '1분 안에는 다시 열지 않는다');
  t += 61_000; assert.equal(K.ensure(items, { now: t }).mode, 'on'); assert.deepEqual(K.take(items[0]), { value: 'X#1' });
});

test('저장 실패 — 커밋이 실패하면 등록부 파일 · 메모리 · 저장소가 모두 예전 값이다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); const R = await boot(); assert.equal(pwOf(R, 'a'), 'Own#A1');
  const o = KDB.openVaultDb(); const exec = o.db.conn.exec.bind(o.db.conn); const regBefore = readReg();
  o.db.conn.exec = (sql) => { if (sql === 'COMMIT') { const e = new Error('disk full'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = 13; throw e; } return exec(sql); };
  assert.throws(() => R.saveBmServer(body(srv('a'), { password: 'Own#A2' })), (e) => e.code === 'keyvault-write-failed');
  o.db.conn.exec = exec;
  assert.equal(pwOf(R, 'a'), 'Own#A1'); assert.deepEqual(readReg(), regBefore); assert.equal(SV.openSecret(rows()[0].sealed), 'Own#A1');
  assert.equal(R.saveBmServer(body(srv('a'), { password: 'Own#A3' })).ok, true); assert.equal(pwOf(R, 'a'), 'Own#A3');
});

test('저장 실패 — 등록부 파일을 못 쓰면 저장소도 되돌린다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); const R = await boot(); assert.equal(pwOf(R, 'a'), 'Own#A1');
  const ren = fs.renameSync; fs.renameSync = function (a, b) { if (String(b) === REG) { const e = new Error('EIO'); e.code = 'EIO'; throw e; } return ren.call(this, a, b); };
  try { assert.throws(() => R.saveBmServer(body(srv('a'), { password: 'Own#A2' }))); assert.throws(() => R.removeBmServer('a')); } finally { fs.renameSync = ren; }
  assert.equal(pwOf(R, 'a'), 'Own#A1'); assert.equal(SV.openSecret(rows()[0].sealed), 'Own#A1'); assert.equal(SV.openSecret(readReg().servers[0].password), 'Own#A1');
});

test('처음 만들지 못하면(디스크 · 폴더) — 접속은 이어지고 · 저장은 되고 · 나중에 옮긴다(접속을 멈추지 않는다)', () => {
  wipe(); fs.mkdirSync(DB); let t = 1_700_000_000_000;   // 폴더가 그 이름을 차지 → size>0 이라 ‘있는데 못 읽음’ — 아래에서 따로 본다
  const K0 = OWN.createOwnVault({ prefix: 't:', what: '시험', addrOf: (x) => x.addr || 'h' }); assert.equal(K0.ensure([{ id: 'x', password: 'X#1' }], { now: t }).mode, 'unreadable'); fs.rmSync(DB, { recursive: true });
  KDB._resetVaultDbForTest(); const keepDb = config.dbDir; config.dbDir = path.join(tmp, 'no-such-folder');
  const K = OWN.createOwnVault({ prefix: 't:', what: '시험', addrOf: (x) => x.addr || 'h' }); const items = [{ id: 'x', password: 'X#1' }];
  try {
    assert.equal(K.ensure(items, { now: t }).mode, 'on'); assert.deepEqual(K.take(items[0]), { value: 'X#1' }); assert.ok(K.status(items).pending);
    items[0].password = 'X#2'; let wrote = 0; K.commit(items, { write: () => { wrote += 1; }, keep: () => () => {} }, { now: t }); assert.equal(wrote, 1); assert.deepEqual(K.take(items[0]), { value: 'X#2' });
    fs.mkdirSync(config.dbDir); t += 61_000; KDB._resetVaultDbForTest(); K.ensure(items, { now: t });
    assert.equal(K.status(items).pending, null); const d = new DatabaseSync(path.join(config.dbDir, 'keyvault.db'), { readOnly: true }); assert.equal(SV.openSecret(d.prepare('SELECT sealed FROM own_cred').get().sealed), 'X#2'); d.close();
  } finally { config.dbDir = keepDb; KDB._resetVaultDbForTest(); }
});

test('등록부의 암호를 못 풀면(키 분실) — 원래 암호문을 지우지 않고 · 붙지 않고 · 이름만 고친 저장도 암호문을 지킨다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1')]);
  const j = readReg(); const bad = j.servers[0].password.slice(0, -6) + (j.servers[0].password.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'); j.servers[0].password = bad; fs.writeFileSync(REG, JSON.stringify(j));
  const R = await boot(); const a = R.listBmServersRaw().find((s) => s.id === 'a');
  assert.equal(a.vaultIssue, 'vault-value-lost'); assert.equal(a.password, ''); assert.equal(pwOf(R, 'b'), 'Own#B1');
  assert.deepEqual(R.bmVaultStatus().lost.map((x) => x.name), ['srv-a']);
  assert.equal(R.saveBmServer(body(srv('a'), { name: '이름만' })).ok, true); assert.equal(readReg().servers.find((s) => s.id === 'a').password, bad);
  assert.equal(R.saveBmServer(body(srv('a'), { password: 'Again#1' })).ok, true); assert.equal(pwOf(R, 'a'), 'Again#1');
});

test('등록부 쪽만 못 풀고 저장소에는 있으면 저장소 값으로 접속하고 파일도 고쳐 쓴다 — 원래 암호문은 따로 남긴다(다른 키로 봉인된 더 새로운 값일 수 있다) · 사람이 다시 넣으면 버린다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); await boot().then((R) => R.listBmServersRaw());
  const j = readReg(); j.servers[0].password = j.servers[0].password.slice(0, -6) + 'AAAAAA'; fs.writeFileSync(REG, JSON.stringify(j));
  const R = await boot(); assert.equal(pwOf(R, 'a'), 'Own#A1'); assert.equal(R.bmVaultStatus().lost.length, 0);
  assert.equal(R.bmVaultStatus().fileSealed, 0); assert.equal(SV.openSecret(readReg().servers[0].password), 'Own#A1', '저장 없이도'); assert.deepEqual(readReg().sealedWas, { a: j.servers[0].password });
  R.saveBmSettings({ intervalMinutes: 9 }); assert.deepEqual(readReg().sealedWas, { a: j.servers[0].password }, '다른 저장도 지킨다'); assert.ok(!JSON.stringify(R.listBmServers()).includes('enc$') && !JSON.stringify(R.listBmServersRaw()).includes('enc$'), '암호문은 등록부 밖으로 나가지 않는다');
  assert.equal(R.saveBmServer(body(srv('a'), { password: 'Own#A1' })).ok, true); assert.equal(SV.openSecret(readReg().servers[0].password), 'Own#A1', '사람이 같은 값을 다시 넣으면 새로 봉인한다'); assert.equal(readReg().sealedWas, undefined);
});

test('봉인한 프로세스(salt)가 상한을 넘으면 한 번에 다시 봉인한다 — 값 · 바꾼 때는 그대로', async () => {
  wipe(); const items = Array.from({ length: OWN.SALT_CAP + 2 }, (_, i) => ({ id: `s${i}`, password: `S#${i}` }));
  const K = OWN.createOwnVault({ prefix: 't:', what: '시험', addrOf: (x) => x.addr || 'h' }); K.ensure(items);
  const salts = () => new Set(KDB.openVaultDb().db.all('SELECT sealed FROM own_cred').map((r) => r.sealed.split('$')[4]));
  assert.equal(salts().size, 1);
  const o = KDB.openVaultDb(); let i = 0;
  for (const s of items) { const V = await import(`../src/security/secretVault.js?salt=${i}`); o.db.run('UPDATE own_cred SET sealed = ? WHERE target = ?', V.sealSecret(s.password, { mode: 'encrypted', level: 2 }), `t:s${i}`); i += 1; }
  assert.ok(salts().size > OWN.SALT_CAP);
  const K2 = OWN.createOwnVault({ prefix: 't:', what: '시험', addrOf: (x) => x.addr || 'h' }); K2.ensure(items); assert.equal(salts().size, 1); for (const s of items) assert.deepEqual(K2.take(s), { value: s.password });
  assert.equal(KDB.openVaultDb().db.get('SELECT COUNT(*) AS n FROM hist').n, items.length, '다시 봉인은 이력에 적지 않는다');
});

test('저장 방식을 바꾸면 — 평문으로는 꺼지고(등록부 값) · 다시 암호화로 바꾸면 등록부 값으로 맞춘다', async () => {
  wipe(); setPolicy('encrypted'); writeReg([srv('a', 'Own#A1')]); const R = await boot(); assert.equal(pwOf(R, 'a'), 'Own#A1'); assert.equal(R.bmVaultOn(), true);
  setPolicy('plain'); assert.equal(R.bmVaultOn(), false); assert.equal(pwOf(R, 'a'), 'Own#A1');
  assert.equal(R.saveBmServer(body(srv('a'), { password: 'Own#P2' })).ok, true); assert.equal(pwOf(R, 'a'), 'Own#P2');
  setPolicy('encrypted'); assert.equal(pwOf(R, 'a'), 'Own#P2'); assert.equal(R.bmVaultOn(), true); assert.equal(SV.openSecret(rows()[0].sealed), 'Own#P2');
});

test('정책을 못 읽으면(잠금) 있던 저장소는 읽고 새로 만들지는 않는다', async () => {
  wipe(); setPolicy('encrypted'); writeReg([srv('a', 'Own#A1')]); await boot().then((R) => R.listBmServersRaw());
  const lock = () => { fs.writeFileSync(path.join(tmp, 'secrets-policy.json'), '{"mode":"weird"}'); fs.rmSync(path.join(tmp, 'secrets-policy.trusted.json'), { force: true }); };
  const { execFileSync } = await import('node:child_process');
  const run = () => JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `
    const R = await import(${JSON.stringify(new URL('../src/bmstor/registry.js', import.meta.url).href)});
    const l = console.log; console.log = () => {}; console.warn = () => {}; console.error = () => {};
    const s = R.listBmServersRaw()[0]; let threw = ''; const refusal = R.bmVaultWriteRefusal()?.code || ''; try { R.saveBmServer({ ...s, password: 'New#1' }); } catch (e) { threw = e.code; }
    l('@@' + JSON.stringify({ on: R.bmVaultOn(), pw: s.password, issue: s.vaultIssue || '', threw, refusal }));`], { env: { ...process.env, CONFIG_DIR: tmp }, encoding: 'utf8' }).split('@@')[1]);
  KDB._resetVaultDbForTest(); lock();
  assert.deepEqual(run(), { on: true, pw: 'Own#A1', issue: '', threw: 'SECRETS_POLICY_UNAVAILABLE', refusal: 'SECRETS_POLICY_UNAVAILABLE' });
  for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) fs.rmSync(f, { force: true });
  const r = run(); assert.equal(r.on, true, '저장 방식을 못 읽은 것은 평문이 아니다 — 비밀번호가 든 내보내기를 열지 않는다'); assert.equal(r.pw, 'Own#A1'); assert.equal(fs.existsSync(DB), false);
  assert.equal(r.refusal, 'SECRETS_POLICY_UNAVAILABLE', '저장소가 없어도 미리 답한다 — 라우트가 OTP 를 쓴 뒤에 500 이 되지 않게'); assert.equal(r.threw, 'SECRETS_POLICY_UNAVAILABLE');
  for (const f of fs.readdirSync(tmp)) if (f.startsWith('secrets-policy.json.corrupt')) fs.rmSync(path.join(tmp, f));
  setPolicy('encrypted');
});

test('여러 대 한 번에(온보딩) · 연속 저장 — 실패하면 전부 되돌린다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); const R = await boot(); assert.equal(pwOf(R, 'a'), 'Own#A1');
  const o = KDB.openVaultDb(); const run = o.db.run; let n = 0;
  o.db.run = (sql, ...a) => { if (sql.startsWith('INSERT INTO own_cred') && ++n === 2) { const e = new Error('x'); e.code = 'ERR_SQLITE_ERROR'; throw e; } return run(sql, ...a); };
  const add = [1, 2, 3].map((i) => ({ name: `n${i}`, host: `10.8.0.${i}`, username: 'root', password: `N#${i}`, mounts: ['/'] }));
  assert.throws(() => R.applyBmServerBatch(add), (e) => e.code === 'keyvault-write-failed'); o.db.run = run;
  assert.equal(R.listBmServersRaw().length, 1); assert.equal(readReg().servers.length, 1); assert.equal(rows().length, 1);
  assert.equal(R.applyBmServerBatch(add).ok, true); assert.equal(rows().length, 4); assert.deepEqual(R.listBmServersRaw().slice(1).map((s) => s.password), ['N#1', 'N#2', 'N#3']);
});

test('이력의 ‘누가’ — 사람이 시킨 저장 안의 것만 적는다 · 3.130 이 만든 파일에는 칸을 더하고 옛 줄은 그대로 · 앞 판의 쓰기도 된다 · 칸을 못 더했으면 없는 채로 저장한다', async () => {
  const { asActor } = await import('../src/keyvault/own.js'); const { openRawDb } = await import('./_rawDb.js'); const A = await import('../src/keyvault/accounts.js'); const who = () => { const d = new DatabaseSync(DB, { readOnly: true }); try { return d.prepare('SELECT target, event, by FROM hist ORDER BY id').all().map((r) => `${r.target}:${r.event}:${r.by}`); } finally { d.close(); } };
  wipe(); setPolicy('encrypted'); writeReg([srv('a', 'Own#A1'), srv('b', '')]); let R = await boot(); R.listBmServersRaw(); KDB._resetVaultDbForTest();
  const old = openRawDb(DB); old.exec('ALTER TABLE hist DROP COLUMN by'); old.close(); R = await boot(); assert.equal(pwOf(R, 'a'), 'Own#A1');   // 3.130 의 파일
  const save = (id, pw) => { const r = R.saveBmServer(body(srv(id), { password: pw })); assert.equal(r.ok, true, r.reason); }; asActor('kim', () => save('a', 'Own#A2')); save('b', 'Own#B1'); assert.throws(() => asActor('lee', () => { throw new Error('x'); })); save('b', 'Own#B2');
  assert.deepEqual(who(), ['bm:a:moved:', 'bm:a:changed:kim', 'bm:b:set:', 'bm:b:changed:'], '사람 없이 한 저장 · 실패한 저장 뒤의 저장에 앞사람을 적지 않는다');
  const prev = openRawDb(DB); prev.prepare('INSERT INTO hist (ts, target, event) VALUES (?, ?, ?)').run(1, 'bm:a', 'changed'); prev.close(); assert.equal(who().at(-1), 'bm:a:changed:', '앞 판은 이 칸을 모르고 쓴다');
  assert.deepEqual(A.vaultHistory({ limit: 10 }).map((x) => x.by).filter(Boolean), ['kim']); KDB.openVaultDb().db.histBy = false; asActor('kim', () => save('a', 'Own#A3')); assert.equal(pwOf(R, 'a'), 'Own#A3'); assert.equal(who().at(-1), 'bm:a:changed:'); assert.ok(A.vaultHistory({ limit: 10 }).every((x) => x.by === ''));
});

test('3.130 의 파일을 처음 여는 순간 다른 프로그램이 잠갔으면 — 기다리지 않고 열어 비밀번호를 읽고(없는 표는 빈 표), 잠금이 풀린 뒤의 첫 쓰기가 표 · ‘누가’ 칸을 먼저 맞춘다', async () => {
  const { asActor } = await import('../src/keyvault/own.js'); const { openRawDb } = await import('./_rawDb.js'); const A = await import('../src/keyvault/accounts.js'); const ago = (t0) => Number(process.hrtime.bigint() - t0) / 1e6; const now = () => process.hrtime.bigint();
  const tables = () => { const d = new DatabaseSync(DB, { readOnly: true }); try { return d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name); } finally { d.close(); } };
  const old = async () => { wipe(); setPolicy('encrypted'); writeReg([srv('a', 'Own#A1')]); const R = await boot(); R.listBmServersRaw(); KDB._resetVaultDbForTest(); const lk = openRawDb(DB); lk.exec('ALTER TABLE hist DROP COLUMN by'); for (const n of tables()) if (n.startsWith('kv_')) lk.exec(`DROP TABLE ${n}`); assert.deepEqual(tables(), ['hist', 'meta', 'own_cred'], '3.130 이 만든 표는 이 셋뿐이다'); return lk; };
  let lk = await old(); lk.exec('BEGIN IMMEDIATE'); let R = await boot(); let t0 = now(); let db;
  try {
    assert.equal(pwOf(R, 'a'), 'Own#A1'); assert.equal(R.bmVaultStatus().mode, 'on'); db = KDB.openVaultDb().db; assert.deepEqual([db.histBy, db.late, db.lacks.has('kv_acct')], [false, true, true]);
    assert.deepEqual([A.kvState().mode, A.listAccts(), A.listHolds(), A.listImports()], ['on', [], [], []], '없는 표는 빈 표다'); assert.equal(db.get('SELECT * FROM kv_acct'), undefined); assert.ok(A.vaultHistory({ limit: 5 }).every((x) => x.by === ''));
    assert.throws(() => db.tx(() => {}, { wait: false })); assert.deepEqual([db.histBy, db.late], [false, true], '잠긴 채 쓰려다 만 것'); assert.ok(ago(t0) < 1500, `잠금이 풀리기를 기다렸다(${Math.round(ago(t0))}ms · busy_timeout 3초)`);
  } finally { lk.exec('ROLLBACK'); lk.close(); }
  assert.throws(() => db.tx(() => { assert.equal(db.histBy, true); throw new Error('x'); }), /^Error: x$/); assert.deepEqual([db.histBy, db.late, tables().length], [false, true, 3], '되돌리면 방금 만든 표 · 칸도 사라졌다');
  const r = asActor('kim', () => R.saveBmServer(body(srv('a'), { password: 'Own#A2' }))); assert.equal(r.ok, true, r.reason); assert.deepEqual([db.histBy, db.late, db.lacks.size], [true, false, 0]); assert.equal(db.get('PRAGMA busy_timeout').timeout, 3000, '기다리는 시간을 되돌린다');
  const last = () => { const d = new DatabaseSync(DB, { readOnly: true }); try { return { ...d.prepare('SELECT event, by FROM hist ORDER BY id DESC LIMIT 1').get() }; } finally { d.close(); } }; assert.deepEqual(last(), { event: 'changed', by: 'kim' });
  // 맞추는 일은 잠금을 얻은 뒤 같은 쓰기 안에서 한다 — 그 쓰기의 줄에도 이름이 있다(칸을 잠금 밖에서 더했더니 그 한 줄의 이름이 영영 비었다)
  lk = await old(); lk.exec('BEGIN IMMEDIATE'); R = await boot(); assert.equal(pwOf(R, 'a'), 'Own#A1'); lk.exec('ROLLBACK'); lk.close(); db = KDB.openVaultDb().db; assert.equal(db.late, true);
  assert.equal(asActor('lee', () => R.setBmServerOwn('a', null)).ok, true); assert.deepEqual(last(), { event: 'cleared', by: 'lee' }); assert.equal(tables().length, 10);
});

test('이력의 ‘누가’ — 저장소가 잠겨 미룬 줄 · 저장하지 못한 사람 · 이미 적은 사람의 이름이 다른 줄에 붙지 않는다', async () => {
  const { asActor } = await import('../src/keyvault/own.js'); const { openRawDb } = await import('./_rawDb.js'); wipe(); setPolicy('encrypted'); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1')]); const R = await boot(); R.listBmServersRaw();
  const last = (n) => { const d = new DatabaseSync(DB, { readOnly: true }); try { return d.prepare('SELECT target, event, by FROM hist ORDER BY id DESC LIMIT ?').all(n).map((r) => `${r.target}:${r.event}:${r.by}`).sort(); } finally { d.close(); } }; const locked = (fn) => { const l = openRawDb(DB); l.exec('BEGIN IMMEDIATE'); try { return fn(); } finally { l.exec('ROLLBACK'); l.close(); } };
  const save = (who, id, over) => asActor(who, () => R.saveBmServer(body(srv(id), over))); KDB._resetVaultDbForTest(); const copy = fs.readFileSync(DB);
  assert.equal(save('kim', 'a', { password: 'Own#A2' }).ok, true); assert.deepEqual(last(1), ['bm:a:changed:kim']); KDB._resetVaultDbForTest(); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, copy); locked(() => assert.equal(pwOf(R, 'a'), 'Own#A2')); assert.ok(R.bmVaultStatus().pending, '잠겨서 맞추지 못했다');   // 사람이 저장소를 옛 사본으로 바꿔 놓았다
  assert.equal(save('park', 'b', { password: 'Own#B2' }).ok, true); assert.deepEqual(last(2), ['bm:a:changed:', 'bm:b:changed:park'], '저장소가 스스로 맞춘 줄은 앞서 고친 사람의 일도, 지금 저장한 사람의 일도 아니다');
  locked(() => assert.equal(asActor('park', () => R.setBmServerOwn('a', null)).ok, true)); assert.equal(pwOf(R, 'a'), ''); const o = KDB.openVaultDb(); const run = o.db.run; o.db.run = (sql, ...a) => { if (sql.startsWith('INSERT INTO own_cred')) throw Object.assign(new Error('x'), { code: 'ERR_SQLITE_ERROR' }); return run(sql, ...a); };
  let r; try { r = save('lee', 'a', { password: 'Own#A3' }); } catch (e) { r = { ok: false, code: e.code }; } finally { o.db.run = run; } assert.equal(r.ok, false); assert.equal(save('kim', 'b', { password: 'Own#B3' }).ok, true); assert.deepEqual(last(2), ['bm:a:cleared:park', 'bm:b:changed:kim'], '저장하지 못한 사람의 일이 아니다');
});

// 키볼트 단계 1 — 점검(2026-12-22, 다섯 갈래)에서 재현된 결함의 회귀. 저장소 keyvault/{db,own}.js · 이음새 bmstor/registry.js · 소비처(refs · 전환).
//   설계 docs/design/key-vault/README.md §10. 각 시험의 이름 끝 괄호가 점검의 지적 기호다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kvfix-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
const REG = path.join(tmp, 'bm-storage.json'); const DB = path.join(tmp, 'keyvault.db');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const SV = await import('../src/security/secretVault.js');
const KDB = await import('../src/keyvault/db.js');
const OWN = await import('../src/keyvault/own.js');
const REFS = await import('../src/bmusage/onboard/refs.js');
const KS = await import('../src/bmusage/onboard/keyStore.js');
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

let seq = 0;
async function boot() { KDB._resetVaultDbForTest(); seq += 1; return import(`../src/bmstor/registry.js?f=${seq}`); }
const wipe = () => { KDB._resetVaultDbForTest(); for (const f of fs.readdirSync(tmp)) if (/^(bm-storage\.json|keyvault|moved)/.test(f)) fs.rmSync(path.join(tmp, f), { force: true, recursive: true }); };
const srv = (id, password, extra = {}) => ({ id, name: `srv-${id}`, host: `10.8.0.${id.charCodeAt(0) % 200}`, port: 22, username: 'root', password, groups: [], mounts: ['/'], enabled: true, agent: '', ...extra });
const writeReg = (servers) => fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers, settings: {} })));
const readReg = () => JSON.parse(fs.readFileSync(REG, 'utf8'));
const regPw = (id) => SV.openSecret(readReg().servers.find((s) => s.id === id)?.password || '');
const rowsOf = (file = DB) => { const d = new DatabaseSync(file, { readOnly: true }); try { return d.prepare('SELECT * FROM own_cred ORDER BY target').all(); } finally { d.close(); } };
const stored = () => Object.fromEntries(rowsOf().map((r) => [r.target.slice(3), SV.openSecret(r.sealed)]));
const raw = (R, id) => R.listBmServersRaw().find((s) => s.id === id);
const body = (s, over = {}) => ({ id: s.id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, ...over });
const bust = (sealed) => sealed.slice(0, -6) + (sealed.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA');
const quiet = (fn) => { const w = console.warn; const e = console.error; console.warn = () => {}; console.error = () => {}; try { return fn(); } finally { console.warn = w; console.error = e; } };
/** 저장소의 문장 하나를 실패하게 한다 — kind: 잠금 5 · 손상 11 · 가득 13. 되돌리는 함수(와 시도 횟수)를 준다. */
function failExec(which, errcode) {
  const { conn } = KDB.openVaultDb().db; const exec = conn.exec.bind(conn); const n = { hits: 0 };
  conn.exec = (sql) => { if (sql.startsWith(which)) { n.hits += 1; const e = new Error('x'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = errcode; throw e; } return exec(sql); };
  return { n, restore: () => { conn.exec = exec; } };
}

test('자료 쪽만 깨진 저장소 — 열리지만 읽지 못한다 · 안내대로 파일을 옮기면 재시작 없이 1분 안에 다시 만든다(a)', () => {
  wipe(); const items = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, password: `S#${i}`, addr: `h${i}` }));
  const mk = () => OWN.createOwnVault({ prefix: 'bm:', what: '시험', addrOf: (x) => x.addr });
  mk().ensure(items); KDB._resetVaultDbForTest();
  const b = fs.readFileSync(DB); assert.ok(b.length > 8192); b.fill(0xa5, 4096); fs.writeFileSync(DB, b);   // 머리 쪽(스키마)은 멀쩡하다 — 여는 것은 된다
  let t = 1_800_000_000_000; const K = mk();
  assert.equal(quiet(() => K.ensure(items, { now: t })).mode, 'unreadable'); assert.equal(K.status(items).issue.code, 'read-failed'); assert.deepEqual(K.take(items[3]), { issue: 'vault-unreadable' });
  fs.renameSync(DB, path.join(tmp, 'moved.db'));
  t += 61_000; assert.equal(K.ensure(items, { now: t }).mode, 'on'); assert.deepEqual(K.take(items[3]), { value: 'S#3' }); assert.equal(rowsOf().length, 40); assert.equal(K.status(items).pending, null);
});

test('도는 중에 파일을 옮기면 — 옮겨진 파일에 계속 쓰지 않고 새 파일에 전부 다시 쓴다(a)', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1')]); const R = await boot(); assert.equal(raw(R, 'a').password, 'Own#A1');
  fs.renameSync(DB, path.join(tmp, 'moved.db')); for (const x of ['-wal', '-shm']) if (fs.existsSync(DB + x)) fs.renameSync(DB + x, path.join(tmp, `moved.db${x}`));
  assert.equal(R.saveBmServer(body(srv('a'), { password: 'Own#A2' })).ok, true);
  assert.deepEqual(stored(), { a: 'Own#A2', b: 'Own#B1' }, '바뀐 줄만이 아니라 전부'); assert.equal(rowsOf(path.join(tmp, 'moved.db')).some((r) => SV.openSecret(r.sealed) === 'Own#A2'), false);
  // 저장이 없어도 다음 읽기가 알아챈다
  fs.renameSync(DB, path.join(tmp, 'moved2.db')); assert.equal(raw(R, 'b').password, 'Own#B1'); assert.deepEqual(stored(), { a: 'Own#A2', b: 'Own#B1' }); assert.equal(R.bmVaultStatus().pending, null);
});

test('본체 없이 남은 -wal 은 새 저장소에 섞이지 않는다(a)', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); const R = await boot(); raw(R, 'a');
  const wal = fs.readFileSync(`${DB}-wal`); assert.ok(wal.length > 0, '전제: WAL 이 있다'); KDB._resetVaultDbForTest(); fs.rmSync(DB, { force: true }); fs.writeFileSync(`${DB}-wal`, wal);
  writeReg([srv('b', 'Own#B1')]); const R2 = await boot(); assert.equal(raw(R2, 'b').password, 'Own#B1'); assert.deepEqual(stored(), { b: 'Own#B1' });
});

test('저장소에 쓰지 못해도 삭제 · 주소 변경은 된다 · 새 비밀번호만 거절 · 화면이 안다 · 풀리면 맞춘다(j)', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1'), srv('c', 'Own#C1')]); const R = await boot(); raw(R, 'a');
  const f = failExec('BEGIN', 13);
  assert.throws(() => R.saveBmServer(body(srv('a'), { password: 'Own#A2' })), (e) => e.code === 'keyvault-write-failed' && e.status === 503 && !e.message.includes('Own#'));
  assert.equal(raw(R, 'a').password, 'Own#A1'); assert.equal(regPw('a'), 'Own#A1');
  assert.equal(R.removeBmServer('b').ok, true, '삭제는 막지 않는다'); assert.equal(R.saveBmServer(body(srv('c'), { host: '10.8.9.9' })).ok, true, '주소 변경(비밀번호 폐기)도');
  assert.equal(raw(R, 'c').password, ''); assert.equal(raw(R, 'b'), undefined); assert.equal(readReg().servers.length, 2);
  assert.match(R.bmVaultStatus().pending.reason, /쓰지 못했습니다/, '정상으로 보이지 않는다');
  assert.equal(R.saveBmServer(body(srv('a'), { name: '이름만' })).ok, true);
  f.restore(); assert.equal(R.saveBmServer(body(srv('a'), { password: 'Own#A3' })).ok, true, '잠금이 아닌 실패는 곧바로 다시 할 수 있다');
  assert.deepEqual(stored(), { a: 'Own#A3' }, '미뤄 둔 삭제 · 폐기까지 한 번에'); assert.equal(R.bmVaultStatus().pending, null);
});

test('잠금 — 한 번 기다린 뒤 30초 동안은 저장마다 다시 기다리지 않는다 · 지우기는 등록부에만 쓰고 · 1분 뒤 스스로 맞춘다(t · j)', () => {
  wipe(); let t = 1_800_000_000_000; const K = OWN.createOwnVault({ prefix: 'bm:', what: '시험', addrOf: (x) => x.addr || 'h' });
  let items = [{ id: 'a', password: 'A#1' }, { id: 'b', password: 'B#1' }]; K.ensure(items, { now: t });
  const f = failExec('BEGIN', 5); let written = 0; const file = { write: () => { written += 1; }, keep: () => () => {} };
  const next = [{ id: 'a', password: 'A#2' }, { id: 'b', password: 'B#1' }];
  assert.throws(() => K.commit(next, file, { now: t }), (e) => e.code === 'keyvault-write-failed'); assert.equal(f.n.hits, 1); assert.equal(written, 0);
  assert.equal(K.writeRefusal(t + 5_000).code, 'keyvault-write-failed', '라우트가 OTP 를 쓰기 전에 안다'); assert.throws(() => K.commit(next, file, { now: t + 5_000 })); assert.equal(f.n.hits, 1, '다시 기다리지 않는다');
  items = [items[0]]; K.commit(items, file, { now: t + 6_000 }); assert.equal(written, 1); assert.equal(f.n.hits, 1); assert.deepEqual(K.take({ id: 'b' }), { value: '' });
  assert.equal(K.writeRefusal(t + 31_000), null); f.restore();
  K.ensure(items, { now: t + 61_000 }); assert.deepEqual(stored(), { a: 'A#1' }); assert.equal(K.status(items).pending, null);
});

test('쓰다가 손상을 보면 — 파일을 옮기라고 말하고 · 옮기면 재시작 없이 풀린다(j)', () => {
  wipe(); let t = 1_800_000_000_000; const K = OWN.createOwnVault({ prefix: 'bm:', what: '시험', addrOf: () => 'h' }); const items = [{ id: 'a', password: 'A#1' }]; K.ensure(items, { now: t });
  failExec('BEGIN', 11); const file = { write: () => {}, keep: () => () => {} };
  assert.throws(() => K.commit([{ id: 'a', password: 'A#2' }], file, { now: t }), (e) => /keyvault\.db 파일을 다른 곳으로 옮기세요/.test(e.message));
  assert.equal(K.status(items).pending.code, 'db-corrupt'); assert.deepEqual(K.take(items[0]), { value: 'A#1' }, '이미 읽은 값으로는 접속이 이어진다');
  fs.renameSync(DB, path.join(tmp, 'moved.db')); t += 61_000; K.ensure(items, { now: t }); assert.equal(K.status(items).pending, null); assert.deepEqual(stored(), { a: 'A#1' });
});

test('커밋도 되돌리기도 실패하면 — 등록부에 이미 든 새 값을 저장된 것으로 받는다(‘저장하지 않았습니다’ 는 거짓이다 · u)', () => {
  wipe(); let t = 1_800_000_000_000; const K = OWN.createOwnVault({ prefix: 'bm:', what: '시험', addrOf: () => 'h' }); K.ensure([{ id: 'a', password: 'A#1' }], { now: t });
  const f = failExec('COMMIT', 13); const next = [{ id: 'a', password: 'A#2' }]; let wrote = 0;
  quiet(() => K.commit(next, { write: () => { wrote += 1; }, keep: () => () => { throw new Error('EIO'); } }, { now: t }));
  assert.equal(wrote, 1); assert.deepEqual(K.take(next[0]), { value: 'A#2' }); assert.ok(K.status(next).pending); f.restore();
  t += 61_000; K.ensure(next, { now: t }); assert.deepEqual(stored(), { a: 'A#2' });
});

test('되살리기(heal)는 접속처가 같을 때만 — 옛 주소로 되돌아간 등록부에 지금 비밀번호를 붙이지 않는다(k)', async () => {
  wipe(); writeReg([srv('a', 'New#A', { host: '10.8.5.5' })]); await boot().then((R) => raw(R, 'a'));
  const j = readReg(); j.servers[0].password = bust(j.servers[0].password);
  for (const [over, issue] of [[{ host: '10.8.6.6' }, true], [{ port: 2222 }, true], [{ username: 'other' }, true], [{ host: ' 10.8.5.5 ' }, false]]) {
    fs.writeFileSync(REG, JSON.stringify({ ...j, servers: [{ ...j.servers[0], ...over }] }));
    const R = await boot(); const s = raw(R, 'a'); assert.equal(s.vaultIssue, issue ? 'vault-value-lost' : undefined, JSON.stringify(over)); assert.equal(s.password, issue ? '' : 'New#A');
    if (issue) { const w = REFS.withResolvedAuth([s], {})[0]; assert.equal(w.authErrorCode, 'vault-value-lost'); assert.equal(rowsOf().length, 1, '저장소의 값은 지우지 않는다'); }
  }
});

test('접속처를 바꾸며 같은 비밀번호를 다시 넣으면 — 표지가 새 접속처로 따라간다(k)', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); const R = await boot(); raw(R, 'a'); const at = rowsOf()[0].addr;
  assert.equal(R.saveBmServer(body(srv('a'), { host: '10.8.7.7', password: 'Own#A1' })).ok, true); assert.equal(raw(R, 'a').password, 'Own#A1');
  assert.notEqual(rowsOf()[0].addr, at); assert.match(rowsOf()[0].addr, /^10\.8\.7\.7:22\|root$/);
});

test('같은 id 가 둘인 등록부 — 앞 서버에 뒤 서버의 비밀번호가 나가지 않는다(v)', async () => {
  wipe(); writeReg([srv('a', 'First#1', { host: '10.8.1.1' }), srv('a', 'Second#2', { host: '10.8.1.2' })]);
  for (let i = 0; i < 2; i += 1) {
    const R = await boot(); const [x, y] = R.listBmServersRaw(); assert.deepEqual([x.password, x.vaultIssue], ['First#1', undefined]); assert.deepEqual([y.password, y.vaultIssue], ['', 'vault-value-lost'], '값을 모르는 것으로 — 붙지 않는다');
    assert.equal(REFS.withResolvedAuth([y], {})[0].authErrorCode, 'vault-value-lost');
  }
  wipe(); writeReg([srv('a', '', { host: '10.8.1.1' }), srv('a', 'Second#2', { host: '10.8.1.2' })]); const R = await boot(); assert.equal(R.listBmServersRaw()[1].vaultIssue, 'vault-value-lost', '비밀번호 없음으로 보면 위 단계 계정이 간다');
});

test('키 · 공통 계정으로 붙는 서버는 쓰지 않는 비밀번호를 못 읽어도 ‘못 읽은 서버’ 가 아니다 — 정지 판정이 살아 있다(h)', async () => {
  wipe(); const acc = KS.saveAccount({ name: 'corp', kind: 'os', username: 'svc', password: 'Acc#1' }); assert.equal(acc.ok, true, JSON.stringify(acc)); const credRef = acc.account.id;
  const s = { ...srv('a', ''), credRef, vaultIssue: 'vault-value-lost' };
  const w = REFS.withResolvedAuth([s], { feature: 'bm-usage' })[0]; assert.equal(w.password, 'Acc#1', JSON.stringify(w)); assert.equal(w.vaultIssue, undefined); assert.equal(s.vaultIssue, 'vault-value-lost', '원본은 바꾸지 않는다');
  assert.equal(REFS.withResolvedAuth([{ ...s, credRef: '' }], {})[0].vaultIssue, 'vault-value-lost');
});

test('암호화로 바꿀 때 못 푼 값 하나가 그 파일 전체를 평문으로 남기지 않는다 · 평문으로 바꿀 때는 예전처럼 건드리지 않는다(i)', () => {
  wipe(); const sealed = bust(SV.sealSecret('Lost#1', { mode: 'encrypted', level: 1 }));
  const doc = { servers: [srv('a', sealed), srv('b', 'Plain#B')], settings: {} }; fs.writeFileSync(REG, JSON.stringify(doc));
  const r = quiet(() => SV.migrateSecretFiles({ mode: 'encrypted', level: 1 })); const e = r.errors.find((x) => x.file === 'bm-storage.json'); assert.match(e.error, /1건.*나머지만 암호화/);
  const now = readReg().servers; assert.equal(now[0].password, sealed, '못 푼 암호문은 바이트 그대로'); assert.ok(SV.isSealed(now[1].password)); assert.equal(SV.openSecret(now[1].password), 'Plain#B');
  const before = fs.readFileSync(REG, 'utf8'); const r2 = quiet(() => SV.migrateSecretFiles({ mode: 'plain' })); assert.ok(r2.errors.some((x) => x.file === 'bm-storage.json')); assert.equal(fs.readFileSync(REG, 'utf8'), before);
});

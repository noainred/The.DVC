// 키볼트 단계 1 — 점검(2026-12-22, 다섯 갈래)에서 재현된 결함의 회귀. 저장소 keyvault/{db,own}.js · 이음새 bmstor/registry.js · 소비처(refs · 전환).
//   설계 docs/design/key-vault/README.md §10. 각 시험의 이름 끝 괄호가 점검의 지적 기호다.
import './_isolateConfig.js';
import { openRawDb } from './_rawDb.js';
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
const rowsOf = (file = DB) => { const rd = new DatabaseSync(file, { readOnly: true }); try { return rd.prepare('SELECT * FROM own_cred ORDER BY target').all(); } finally { rd.close(); } };
const stored = () => Object.fromEntries(rowsOf().map((r) => [r.target.slice(3), SV.openSecret(r.sealed)]));
const raw = (R, id) => R.listBmServersRaw().find((s) => s.id === id);
const body = (s, over = {}) => ({ id: s.id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, ...over });
const bust = (sealed) => sealed.slice(0, -6) + (sealed.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA');
const quiet = (fn) => { const w = console.warn; const e = console.error; console.warn = () => {}; console.error = () => {}; try { return fn(); } finally { console.warn = w; console.error = e; } };
/** 저장소의 문장 하나를 실패하게 한다 — kind: 잠금 5 · 손상 11 · 가득 13. 되돌리는 함수(와 시도 횟수)를 준다. */
function failExec(which, errcode) {
  const { conn } = KDB.openVaultDb().db; const exec = conn.exec.bind(conn); const n = { hits: 0, waits: 0 }; let wait = true;   // waits — 잠금을 기다리는(busy_timeout 이 있는) 시도만
  conn.exec = (sql) => { const m = /busy_timeout=(\d+)/.exec(sql); if (m) wait = Number(m[1]) > 0; if (sql.startsWith(which)) { n.hits += 1; if (wait) n.waits += 1; const e = new Error('x'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = errcode; throw e; } return exec(sql); };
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
  assert.throws(() => K.commit(next, file, { now: t }), (e) => e.code === 'keyvault-write-failed'); assert.equal(f.n.waits, 1); assert.equal(written, 0);
  assert.equal(K.writeRefusal(t + 5_000).code, 'keyvault-write-failed', '라우트가 OTP 를 쓰기 전에 안다'); assert.throws(() => K.commit(next, file, { now: t + 5_000 })); assert.equal(f.n.waits, 1, '다시 기다리지 않는다(기다리지 않는 확인만)');
  items = [items[0]]; K.commit(items, file, { now: t + 6_000 }); assert.equal(written, 1); assert.equal(f.n.waits, 1); assert.deepEqual(K.take({ id: 'b' }), { value: '' });
  assert.equal(K.writeRefusal(t + 31_000).code, 'keyvault-write-failed', '잠긴 동안은 기다리지 않고 거절'); assert.equal(f.n.waits, 1); f.restore(); assert.equal(K.writeRefusal(t + 31_000), null, '풀리면 바로 받는다');
  K.ensure(items, { now: t + 67_000 }); assert.deepEqual(stored(), { a: 'A#1' }); assert.equal(K.status(items).pending, null);
});

test('쓰다가 손상을 보면 — 파일을 옮기라고 말하고 · 옮기면 재시작 없이 풀린다(j)', () => {
  wipe(); let t = 1_800_000_000_000; const K = OWN.createOwnVault({ prefix: 'bm:', what: '시험', addrOf: () => 'h' }); const items = [{ id: 'a', password: 'A#1' }]; K.ensure(items, { now: t });
  failExec('BEGIN', 11); const file = { write: () => {}, keep: () => () => {} };
  assert.throws(() => K.commit([{ id: 'a', password: 'A#2' }], file, { now: t }), (e) => /keyvault\.db · keyvault\.db-wal · keyvault\.db-shm 을 함께\(지우지 말고\) 다른 곳으로 옮기세요/.test(e.message));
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

test('같은 id 가 둘인 등록부 — 뒤 서버에 새 id 를 줘 둘이 섞이지 않는다(정지 기록 · 저장소의 열쇠) · 재시작해도 같은 id · 앞 서버에 뒤 서버의 비밀번호가 나가지 않는다(v)', async () => {
  wipe(); writeReg([srv('a', 'First#1', { host: '10.8.1.1' }), srv('a', 'Second#2', { host: '10.8.1.2' }), srv('a', 'Third#3', { host: '10.8.1.2' })]); const ids = [];
  for (let i = 0; i < 2; i += 1) {
    const R = await boot(); const l = quiet(() => R.listBmServersRaw()); assert.deepEqual(l.map((x) => [x.password, x.vaultIssue]), [['First#1', undefined], ['Second#2', undefined], ['Third#3', undefined]]);
    assert.equal(l[0].id, 'a'); assert.equal(new Set(l.map((x) => x.id)).size, 3); assert.match(l[1].id, /^[0-9a-f]{10}$/); ids.push(l.map((x) => x.id).join());
    if (i === 1) { assert.equal(R.saveBmServer(body(srv('a'), { id: l[1].id, host: '10.8.1.2', name: '뒤 서버' })).ok, true); assert.deepEqual(readReg().servers.map((s) => s.id), l.map((x) => x.id), '다음 저장에 남는다'); }
  }
  assert.equal(ids[0], ids[1]);
  // 저장소 쪽 방어선은 그대로 — 같은 id 를 받아도 접속처로 가른다
  wipe(); const two = [{ id: 'a', password: 'First#1', host: 'h1' }, { id: 'a', password: 'Second#2', host: 'h2' }]; const K = OWN.createOwnVault({ prefix: 'bm:', addrOf: (s) => s.host }); K.ensure(two, { now: 1 }); assert.deepEqual(two.map((s) => K.take(s)), [{ value: 'First#1' }, { issue: 'vault-value-lost' }]);
  wipe(); const none = [{ id: 'a', password: '', host: 'h1' }, { id: 'a', password: 'Second#2', host: 'h2' }]; const K2 = OWN.createOwnVault({ prefix: 'bm:', addrOf: (s) => s.host }); K2.ensure(none, { now: 1 }); assert.deepEqual(K2.take(none[1]), { issue: 'vault-value-lost' }, '비밀번호 없음으로 보면 위 단계 계정이 간다');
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
/* ── 고친 코드의 반증(2026-12-23)에서 재현된 것 ─────────────────────────── */
test('잠금이 풀렸으면 30초 창 안에서도 바로 쓴다 — 잠금 하나에 일괄 비밀번호 변경의 저장이 30초치 실패하지 않는다', () => {
  wipe(); const t = 1_800_000_000_000; const K = OWN.createOwnVault({ prefix: 'bm:', what: '시험', addrOf: () => 'h' }); const file = { write: () => {}, keep: () => () => {} };
  const list = (...pw) => pw.map((p, i) => ({ id: `s${i}`, password: p })); K.ensure(list('a', 'b', 'c'), { now: t });
  const f = failExec('BEGIN', 5); assert.throws(() => K.commit(list('a2', 'b', 'c'), file, { now: t }), (e) => e.code === 'keyvault-write-failed'); f.restore();
  assert.equal(K.writeRefusal(t + 500), null); K.commit(list('a', 'b2', 'c'), file, { now: t + 500 }); K.commit(list('a', 'b2', 'c2'), file, { now: t + 1000 });
  assert.deepEqual(stored(), { s0: 'a', s1: 'b2', s2: 'c2' }); assert.equal(K.status(list('a', 'b2', 'c2')).pending, null);
  assert.equal(KDB.openVaultDb().db.get('PRAGMA busy_timeout').timeout, 3000, '기다리는 시한을 되돌려 둔다');
});

test('등록부가 손상돼 빈 목록인 동안 — 저장소에 다시 맞춰도(쓰기 실패 뒤 · 파일이 바뀜) 모르는 서버의 비밀번호를 지우지 않는다 · 사람이 지운 것만 지운다', async () => {
  for (const how of ['write-failed', 'file-changed']) {
    wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1')]); raw(await boot(), 'a'); KDB._resetVaultDbForTest(); const copy = fs.readFileSync(DB);
    fs.writeFileSync(REG, '{ 깨진 등록부'); const R = await boot(); quiet(() => R.listBmServersRaw()); assert.equal(R.bmVaultStatus().registryUnreadable, true, '전제');
    assert.equal(R.bmVaultStatus().registryWritable, true); assert.deepEqual(stored(), { a: 'Own#A1', b: 'Own#B1' }, '전제');
    const added = R.saveBmServer({ name: 'new', host: '10.8.9.9', port: 22, username: 'root', mounts: ['/'], password: 'New#1' }).server.id;   // 이 저장으로 등록부 오류 표지가 풀려도 예전 서버를 모르는 것은 그대로다
    const all = { a: 'Own#A1', b: 'Own#B1', [added]: 'New#1' }; assert.deepEqual(stored(), all);
    if (how === 'write-failed') {
      const f = failExec('COMMIT', 13); assert.throws(() => R.saveBmServer({ name: 'x', host: '10.8.9.8', port: 22, username: 'root', mounts: ['/'], password: 'No#1' })); f.restore();
      assert.equal(R.saveBmServer({ name: 'y', host: '10.8.9.7', port: 22, username: 'root', mounts: ['/'], password: 'Yes#1' }).ok, true);
    } else { KDB._resetVaultDbForTest(); fs.writeFileSync(path.join(tmp, 'moved3.db'), copy); fs.renameSync(path.join(tmp, 'moved3.db'), DB); R.listBmServersRaw(); }
    const s = stored(); assert.equal(s.a, 'Own#A1', how); assert.equal(s.b, 'Own#B1', how); assert.equal(s[added], 'New#1', how); assert.equal(R.bmVaultStatus().pending, null);
    const f = failExec('BEGIN', 13); assert.equal(R.removeBmServer(added).ok, true); f.restore(); assert.equal(stored()[added], 'New#1', '전제 — 아직 못 지움');
    R.saveBmServer({ name: 'z', host: '10.8.9.6', port: 22, username: 'root', mounts: ['/'], password: 'Z#1' });
    assert.equal(stored()[added], undefined, `${how}: 사람이 지운 것은 지운다`); assert.equal(stored().a, 'Own#A1');
  }
});

test('못 푼 비밀번호 — 키 · 공통 계정으로 붙는 서버의 것은 ‘접속하지 않는 서버’ 에 넣지 않고 수로만 말한다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1', { keyRef: `k_${'1'.repeat(12)}` }), srv('c', 'Own#C1', { keyRef: `k_${'2'.repeat(12)}`, osAuth: 'password' })]);
  const j = readReg(); for (const s of j.servers) s.password = bust(s.password); fs.writeFileSync(REG, JSON.stringify(j));
  const R = await boot(); quiet(() => R.listBmServersRaw()); const st = R.bmVaultStatus(REFS.ownPasswordUse); assert.deepEqual(st.lost.map((s) => s.id), ['a', 'c']); assert.deepEqual([st.lostUnused, st.lostBlocked], [0, 1], '없는 키를 가리키는 서버는 ‘영향 없음’ 이 아니라 막힌 서버다');
});

/* ── 변이 검증에서 살아남은 줄(원본은 맞게 동작 — 지키는 시험이 없었다) ── */
const mkV = (over = {}) => OWN.createOwnVault({ prefix: 'bm:', what: '시험', addrOf: (x) => x.addr || 'h', ...over }); const FILE = { write: () => {}, keep: () => () => {} };
const editDb = (fn) => { KDB._resetVaultDbForTest(); const w = openRawDb(DB); try { fn(w); } finally { w.close(); } };
const metaOf = (k) => { const rd = new DatabaseSync(DB, { readOnly: true }); try { return rd.prepare('SELECT v FROM meta WHERE k = ?').get(k)?.v || ''; } finally { rd.close(); } };
const histOf = () => { const rd = new DatabaseSync(DB, { readOnly: true }); try { return rd.prepare('SELECT target, event FROM hist ORDER BY id').all().map((r) => `${r.target}:${r.event}`); } finally { rd.close(); } };
/** 저장소를 다른 암호화 키로 만든 것처럼 — 확인 값과 모든 줄이 지금 키로 열리지 않는다. */
const otherKeyDb = () => editDb((d) => { d.prepare("UPDATE meta SET v = ? WHERE k = 'keyCheck'").run(bust(d.prepare("SELECT v FROM meta WHERE k = 'keyCheck'").get().v)); for (const r of d.prepare('SELECT target, sealed FROM own_cred').all()) d.prepare('UPDATE own_cred SET sealed = ? WHERE target = ?').run(bust(r.sealed), r.target); });

test('N1 저장소가 같은 id 둘을 받아도 — 이름만 고친 저장이 앞 서버의 값을 뒤 서버 것으로 바꾸지 않는다(v)', () => {
  wipe(); const it = [{ id: 'a', password: 'First#1', host: 'h1' }, { id: 'a', password: 'Second#2', host: 'h2' }, { id: 'b', password: 'Own#B1', host: 'h3' }]; const K = OWN.createOwnVault({ prefix: 'bm:', addrOf: (s) => s.host }); K.ensure(it, { now: 1 });
  K.commit(it, FILE, { now: 2 }); assert.deepEqual(it.map((s) => K.take(s)), [{ value: 'First#1' }, { issue: 'vault-value-lost' }, { value: 'Own#B1' }]);
  assert.deepEqual(stored(), { a: 'First#1', b: 'Own#B1' });
});
test('N2 비밀번호는 같고 접속처만 달라진 등록부(파일을 고침 · 복원)를 읽으면 표지도 새 접속처로 — 뒤에 등록부 암호를 못 풀어도 되살린다(k)', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); await boot().then((R) => raw(R, 'a')); writeReg([srv('a', 'Own#A1', { host: '10.8.7.7' })]); await boot().then((R) => raw(R, 'a'));
  assert.match(rowsOf()[0].addr, /^10\.8\.7\.7:22\|root$/);
  const j = readReg(); j.servers[0].password = bust(j.servers[0].password); fs.writeFileSync(REG, JSON.stringify(j)); const R = await boot(); assert.deepEqual([raw(R, 'a').password, raw(R, 'a').vaultIssue], ['Own#A1', undefined]);
});
test('N3 다른 키의 저장소 · 못 푼 값이 있음 — 미뤄 둔 것을 다시 맞출 때도 원래 키의 암호문을 덮지 않는다', () => {
  wipe(); let t = 1_800_000_000_000; mkV().ensure(['w', 'x', 'y', 'z'].map((id) => ({ id, password: `${id.toUpperCase()}#1` })), { now: t }); otherKeyDb(); const before = Object.fromEntries(rowsOf().map((r) => [r.target, r.sealed])); const kc = metaOf('keyCheck');
  const K = mkV(); const it = [{ id: 'w', password: null }, { id: 'x', password: null }, { id: 'y', password: 'Y#9' }]; const z = { id: 'z', password: 'Z#1' }; K.ensure([...it, z], { now: t }); assert.equal(K.status(it).otherKey, true, '전제 — 열린 값(2)이 못 푼 값(2)보다 많지 않다');
  K.commit([it[0], it[1], { ...it[2], addr: 'h2' }, z], FILE, { now: t }); assert.equal(rowsOf().find((r) => r.target === 'bm:y').sealed, before['bm:y'], '접속처만 바뀐 저장도 덮지 않는다'); assert.deepEqual(K.take({ ...it[2], addr: 'h2' }), { value: 'Y#9' });
  const f = failExec('BEGIN', 13); K.commit(it, FILE, { now: t }); assert.ok(K.status(it).pending, '전제 — 지우기를 미뤘다'); f.restore();
  K.ensure(it, { now: t + 61_000 }); assert.equal(K.status(it).pending, null); assert.equal(K.status(it).otherKey, true);
  assert.deepEqual(Object.fromEntries(rowsOf().map((r) => [r.target, r.sealed])), { 'bm:w': before['bm:w'], 'bm:x': before['bm:x'], 'bm:y': before['bm:y'] }); assert.equal(metaOf('keyCheck'), kc); assert.equal(K.writeRefusal(t + 62_000).code, 'key-changed');
  // 못 푸는 서버를 모두 지우면 섞일 값이 없다 — 재시작하지 않아도 풀리고 확인 값도 지금 키로
  K.commit([it[2]], FILE, { now: t + 63_000 }); assert.equal(K.status([it[2]]).otherKey, false); assert.equal(K.writeRefusal(t + 64_000), null); assert.deepEqual(stored(), { y: 'Y#9' }); assert.notEqual(metaOf('keyCheck'), kc);
});
test('N4 저장소만 다른 키의 것 — 처음 맞춤의 쓰기가 실패했어도 다시 시도가 확인 값까지 지금 키로 바꾼다 · 키 분실을 확정하면 못 푼 값이 있어도 쓴다', () => {
  for (const lost of [false, true]) {
    wipe(); let t = 1_800_000_000_000; mkV().ensure([{ id: 'x', password: 'X#1' }, { id: 'y', password: 'Y#1' }], { now: t }); otherKeyDb(); if (lost) process.env.SECRETS_KEY_LOST = 'true';
    try {
      const it = [{ id: 'x', password: lost ? null : 'X#1' }, { id: 'y', password: 'Y#1' }]; const K = mkV(); KDB.openVaultDb(); const f = failExec('BEGIN', 13); K.ensure(it, { now: t }); assert.ok(K.status(it).pending, '전제'); f.restore();
      K.ensure(it, { now: t + 61_000 }); assert.equal(K.status(it).pending, null); assert.equal(K.status(it).otherKey, false); assert.equal(stored().y, 'Y#1'); assert.equal(SV.openSecret(metaOf('keyCheck')), 'keyvault-key-check-v1', '확인 값이 옛 키로 남으면 다음 시작이 ‘키가 다름’ 으로 저장을 막는다');
    } finally { delete process.env.SECRETS_KEY_LOST; }
  }
});
test('N5 접속처만 바뀐 저장(같은 비밀번호)을 쓰지 못했다가 다시 맞출 때 — 표지는 따라가고 ‘비밀번호를 바꿈’ 으로 적지 않는다(k)', () => {
  wipe(); let t = 1_800_000_000_000; const K = mkV(); K.ensure([{ id: 'a', password: 'A#1', addr: 'h1' }], { now: t }); const f = failExec('BEGIN', 13); const next = [{ id: 'a', password: 'A#1', addr: 'h2' }]; K.commit(next, FILE, { now: t }); f.restore();
  assert.deepEqual(K.take(next[0]), { value: 'A#1' }); K.ensure(next, { now: t + 61_000 }); assert.equal(K.status(next).pending, null); assert.equal(rowsOf()[0].addr, 'h2'); assert.deepEqual(histOf(), ['bm:a:moved']);
});
test('N6 파일이 바뀐 것을 한 번 맞춘 뒤에는 — 읽을 때마다 저장소를 다시 보지 않는다(a)', () => {
  wipe(); const t = 1_800_000_000_000; const it = [{ id: 'a', password: 'A#1' }]; const K = mkV(); K.ensure(it, { now: t }); fs.renameSync(DB, path.join(tmp, 'moved.db')); K.ensure(it, { now: t + 1 }); assert.deepEqual(stored(), { a: 'A#1' });
  const { db } = KDB.openVaultDb(); const all = db.all; let n = 0; db.all = (...a) => { n += 1; return all(...a); }; for (let i = 2; i < 6; i += 1) K.ensure(it, { now: t + i }); db.all = all; assert.equal(n, 0);
  wipe(); const two = [{ id: 'a', password: 'A#1' }, { id: 'b', password: 'B#1' }]; const K2 = mkV(); K2.ensure(two, { now: t }); fs.renameSync(DB, path.join(tmp, 'moved.db')); K2.commit([{ id: 'a', password: 'A#2' }, two[1]], FILE, { now: t }); assert.deepEqual(stored(), { a: 'A#2', b: 'B#1' }, '읽기 없이 곧바로 저장해도 전부');
});
test('N7 다시 시도가 잠금으로 실패해도 — 이어진 저장이 또 기다리지 않는다 · 실패한 저장 바로 뒤의 읽기도 기다리지 않는다(t)', () => {
  wipe(); let t = 1_800_000_000_000; const it = [{ id: 'a', password: 'A#1' }]; const K = mkV(); K.ensure([...it, { id: 'b', password: 'B#1' }], { now: t }); t += 300_000; const f = failExec('BEGIN', 5);
  K.commit(it, FILE, { now: t }); assert.equal(f.n.waits, 1, '지우기 — 한 번 기다리고 등록부에만'); K.ensure(it, { now: t + 10 }); assert.equal(f.n.waits, 1, '실패한 저장 뒤 1분은 읽기가 다시 쓰지 않는다');
  const n = f.n.hits; K.ensure(it, { now: t + 61_000 }); assert.equal(f.n.hits, n + 1, '1분 뒤 다시 시도'); assert.equal(f.n.waits, 1, '다시 맞추기(읽는 길)는 기다리지 않는다'); assert.equal(K.writeRefusal(t + 62_000)?.code, 'keyvault-write-failed'); assert.throws(() => K.commit([{ id: 'a', password: 'A#2' }], FILE, { now: t + 62_000 })); assert.equal(f.n.waits, 1); f.restore();
});
test('N8 처음에 만들지 못했다가 나중에 옮겨도 — ‘처음 옮긴 결과’ 가 남는다(다음 시작이 또 ‘이전’ 이라 하지 않는다)', () => {
  wipe(); const t = 1_800_000_000_000; const it = [{ id: 'a', password: 'A#1' }, { id: 'b', password: 'B#1' }]; const real = DatabaseSync.prototype.exec; const K = mkV();
  DatabaseSync.prototype.exec = function (sql) { if (String(sql).includes('CREATE TABLE')) { const e = new Error('disk full'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = 13; throw e; } return real.call(this, sql); };
  try { quiet(() => K.ensure(it, { now: t })); } finally { DatabaseSync.prototype.exec = real; }
  K.ensure(it, { now: t + 61_000 }); assert.equal(K.status(it).pending, null); assert.deepEqual(K.status(it).first, { at: t + 61_000, moved: 2, lost: 0 });
});
test('N9 기동 때 맞추기가 잠금으로 실패해도 — 곧바로 온 저장이 또 기다리지 않는다(t)', () => {
  wipe(); const t = 1_800_000_000_000; mkV().ensure([{ id: 'a', password: 'A#1' }], { now: t }); const it = [{ id: 'a', password: 'A#2' }]; const K = mkV(); const f = failExec('BEGIN', 5);
  K.ensure(it, { now: t }); assert.equal(f.n.waits, 1); assert.equal(K.status(it).pending.code, 'locked'); assert.equal(K.writeRefusal(t + 5_000)?.code, 'keyvault-write-failed'); assert.throws(() => K.commit([{ id: 'a', password: 'A#3' }], FILE, { now: t + 5_000 })); assert.equal(f.n.waits, 1); f.restore();
});
test('N10 저장 방식을 못 읽는 동안(잠금)에 저장소 파일이 없어지면 — 다시 시도도 지우기도 새로 만들지 않는다 · 접속은 이어진다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1')]); await boot().then((R) => raw(R, 'a')); KDB._resetVaultDbForTest();
  const { execFileSync } = await import('node:child_process'); const dir = fs.mkdtempSync(path.join(tmp, 'moved-lock-')); for (const f of ['bm-storage.json', 'keyvault.db', 'secrets-key']) fs.copyFileSync(path.join(tmp, f), path.join(dir, f)); fs.writeFileSync(path.join(dir, 'secrets-policy.json'), '{"mode":"weird"}');
  const out = JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `const l = console.log; console.log = console.warn = console.error = () => {}; const fs = (await import('node:fs')).default; const K = (await import(${JSON.stringify(new URL('../src/keyvault/own.js', import.meta.url).href)})).createOwnVault({ prefix: 'bm:', addrOf: (x) => x.addr });
    const DB = ${JSON.stringify(path.join(dir, 'keyvault.db'))}; const it = [{ id: 'a', password: 'Own#A1', addr: '10.8.0.97:22|root' }, { id: 'b', password: 'Own#B1', addr: '10.8.0.98:22|root' }]; const out = {}; const t = Date.now(); let wrote = 0; const F = { write: () => { wrote += 1; }, keep: () => () => {} };
    out.mode = K.ensure(it, { now: t }).mode; out.refusal = K.writeRefusal(t)?.code; fs.renameSync(DB, DB + '.moved'); K.ensure(it, { now: t + 1 }); out.retry = fs.existsSync(DB); K.commit([it[0]], F, { now: t + 2 }); out.del = fs.existsSync(DB); out.wrote = wrote; out.take = K.take(it[0]); l('@@' + JSON.stringify(out));`], { env: { ...process.env, CONFIG_DIR: dir }, encoding: 'utf8' }).split('@@')[1]);
  assert.deepEqual(out, { mode: 'on', refusal: 'SECRETS_POLICY_UNAVAILABLE', retry: false, del: false, wrote: 1, take: { value: 'Own#A1' } });
});
test('N11 도는 중에 저장소가 못 여는 파일로 바뀌면 — 새 비밀번호는 거절하고(등록부에도 쓰지 않음) 지우기는 되고 · 화면이 안다(j)', () => {
  wipe(); const t = 1_800_000_000_000; const it = [{ id: 'a', password: 'A#1' }, { id: 'b', password: 'B#1' }]; const K = mkV(); K.ensure(it, { now: t }); fs.renameSync(DB, path.join(tmp, 'moved.db')); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, 'garbage'.repeat(1000));
  let wrote = 0; const F = { write: () => { wrote += 1; }, keep: () => () => {} };
  assert.throws(() => quiet(() => K.commit([{ id: 'a', password: 'A#2' }, it[1]], F, { now: t })), (e) => e.code === 'keyvault-write-failed' && e.status === 503); assert.equal(wrote, 0); assert.deepEqual(K.take(it[0]), { value: 'A#1' }); assert.equal(K.status(it).pending?.code, 'open-failed', '정상으로 보이지 않는다');
  quiet(() => K.commit([it[0]], F, { now: t + 1 })); assert.equal(wrote, 1); assert.ok(K.status([it[0]]).pending); fs.rmSync(DB); KDB._resetVaultDbForTest(); K.ensure([it[0]], { now: t + 61_000 }); assert.deepEqual(stored(), { a: 'A#1' });
  fs.renameSync(DB, path.join(tmp, 'moved2.db')); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, 'garbage'.repeat(1000)); quiet(() => K.commit([], F, { now: t + 62_000 })); assert.equal(K.status([]).pending?.code, 'open-failed', '지우기만 해도 못 쓴 것을 말한다');
});
test('N12 등록부 파일을 못 쓴 것은 키볼트 탓으로 말하지 않는다 — 원래 오류 그대로 · 삭제도 거절된 채 다시 쓰지 않는다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1')]); const R = await boot(); raw(R, 'a'); const ren = fs.renameSync; let n = 0; fs.renameSync = function (a, b) { if (String(b) === REG) { n += 1; const e = new Error('EIO'); e.code = 'EIO'; throw e; } return ren.call(this, a, b); };
  try { assert.throws(() => R.saveBmServer(body(srv('a'), { password: 'Own#A2' })), (e) => e.code === 'EIO'); n = 0; assert.throws(() => R.removeBmServer('a'), (e) => e.code === 'EIO'); assert.equal(n, 1); } finally { fs.renameSync = ren; }
  assert.equal(R.bmVaultStatus().pending, null); assert.deepEqual(stored(), { a: 'Own#A1' });
});
test('N13 지우기 저장이 저장소에 닿지 못한 까닭이 SQLite 가 아니어도 화면이 안다 · 1분 뒤 맞춘다(j)', () => {
  wipe(); const t = 1_800_000_000_000; const it = [{ id: 'a', password: 'A#1' }, { id: 'b', password: 'B#1' }]; const K = mkV(); K.ensure(it, { now: t }); let wrote = 0;
  K.commit([it[0]], { write: () => { wrote += 1; }, keep: () => { throw Object.assign(new Error('x'), { code: 'EIO' }); } }, { now: t }); assert.equal(wrote, 1); assert.ok(K.status([it[0]]).pending); assert.deepEqual(stored(), { a: 'A#1', b: 'B#1' });
  K.ensure([it[0]], { now: t + 61_000 }); assert.equal(K.status([it[0]]).pending, null); assert.deepEqual(stored(), { a: 'A#1' });
});
test('N14 상태를 읽다가 손상을 보면 — 정상으로 보이지 않는다 · 확장 오류 코드도 손상이다(j)', () => {
  for (const [errcode, want] of [[11, true], [26, true], [779, true], [5, false], [13, false], [undefined, false]]) assert.equal(KDB.isCorruptError({ errcode }), want, String(errcode)); assert.equal(KDB.isCorruptError(null), false);
  wipe(); const it = [{ id: 'a', password: 'A#1' }]; const K = mkV(); K.ensure(it); const { db } = KDB.openVaultDb(); const get = db.get; db.get = (sql, ...a) => { if (sql.includes('FROM hist')) throw Object.assign(new Error('x'), { errcode: 779, code: 'ERR_SQLITE_ERROR' }); return get(sql, ...a); };
  const s = K.status(it); assert.equal(s.pending?.code, 'db-corrupt'); assert.equal(s.changes, null); assert.equal(s.first, null); assert.deepEqual(K.take(it[0]), { value: 'A#1' });
});
test('N15 도는 중에 파일 상태를 잠깐 확인하지 못해도(권한 · 입출력) — 열어 둔 저장소를 그대로 쓴다(a)', () => {
  wipe(); const t = 1_800_000_000_000; const it = [{ id: 'a', password: 'A#1' }]; const K = mkV(); K.ensure(it, { now: t }); const st = fs.statSync; const next = [{ id: 'a', password: 'A#2' }];
  fs.statSync = function (f, ...a) { if (String(f) === DB) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return st.call(this, f, ...a); };
  try { K.ensure(it, { now: t + 1 }); assert.equal(K.status(it).pending, null); K.commit(next, FILE, { now: t + 2 }); } finally { fs.statSync = st; } assert.deepEqual(stored(), { a: 'A#2' });
});
test('N16 저장소를 나눠 쓰는 다른 구분이 먼저 새 파일을 만들어도 — 이쪽도 전부 다시 쓴다(a)', () => {
  wipe(); const t = 1_800_000_000_000; const it = [{ id: 'a', password: 'A#1' }]; const K = mkV(); const K2 = mkV({ prefix: 'zz:' }); K.ensure(it, { now: t }); K2.ensure(it, { now: t }); fs.renameSync(DB, path.join(tmp, 'moved.db'));
  K2.ensure(it, { now: t + 1 }); assert.deepEqual(rowsOf().map((r) => r.target), ['zz:a'], '전제'); K.ensure(it, { now: t + 2 }); assert.deepEqual(rowsOf().map((r) => r.target), ['bm:a', 'zz:a']);
});
test('N17 키가 있어도 비밀번호로 고정한 서버 — 비밀번호를 못 읽었으면 표지를 남긴다(정지 기록이 빈 비밀번호로 풀리지 않게 · h)', () => {
  wipe(); const s = { ...srv('a', ''), keyRef: 'k_0123456789ab', osAuth: 'password', vaultIssue: 'vault-unreadable' }; const w = REFS.withResolvedAuth([s], { feature: 'bm-storage' })[0];
  assert.deepEqual([w.authErrorCode, w.vaultIssue, w.password], ['vault-unreadable', 'vault-unreadable', '']);
});
test('N18 접속 자동 준비 · 감사 설치 — 비밀번호를 못 읽은 서버는 ‘오류’ 가 아니라 ‘못 읽음’ 이다', async () => {
  wipe(); const { installCredFor } = await import('../src/focusmon/audit/installCred.js');
  for (const vaultIssue of ['vault-unreadable', 'vault-value-lost']) { const s = { ...srv('a', ''), vaultIssue }; assert.deepEqual(installCredFor({ id: 'x', name: 'x', host: s.host, port: 22 }, { servers: [s], accounts: [] }), { state: 'unreadable', code: vaultIssue, src: 'server' }); }
});
test('N19 암호화로 바꿀 때 못 푼 값이 있는 파일 — 파일별 비밀 칸(알림 웹훅 주소)도 봉인하고 0600 으로 · 봉인할 것이 없으면 파일을 건드리지 않고 그렇게 말한다(i)', () => {
  wipe(); const pol = { mode: 'encrypted', level: 1 }; const AL = path.join(tmp, 'alerts.json'); fs.writeFileSync(AL, JSON.stringify({ channels: [{ id: 'a', url: bust(SV.sealSecret('https://lost', pol)) }, { id: 'b', url: 'https://hook.example/plain' }] }), { mode: 0o644 }); fs.chmodSync(AL, 0o644);
  const only = JSON.stringify({ servers: [srv('a', bust(SV.sealSecret('Lost#1', pol)))], settings: {} }); fs.writeFileSync(REG, only);
  try {
    const r = quiet(() => SV.migrateSecretFiles(pol)); const err = (f) => r.errors.find((x) => x.file === f)?.error || ''; const j = JSON.parse(fs.readFileSync(AL, 'utf8')).channels;
    assert.match(err('alerts.json'), /나머지만 암호화했습니다/); assert.ok(SV.isSealed(j[1].url), '웹훅 주소가 평문으로 남지 않는다'); assert.equal(SV.openSecret(j[1].url), 'https://hook.example/plain'); assert.equal(fs.statSync(AL).mode & 0o777, 0o600);
    assert.match(err('bm-storage.json'), /1건.*바꾸지 않았습니다/); assert.equal(fs.readFileSync(REG, 'utf8'), only, '바이트 그대로');
  } finally { fs.rmSync(AL, { force: true }); }
});
test('N20 파일이 바뀐 뒤의 첫 저장 — 등록부 파일을 못 쓰면 저장소에도 남기지 않는다(한 트랜잭션) · 못 푼 값을 새 비밀번호로 바꾼 저장이 처음 옮긴 것이면 ‘못 푼 값’ 으로 세지 않는다', () => {
  wipe(); const t = 1_800_000_000_000; const K = mkV(); K.ensure([{ id: 'a', password: 'A#1' }], { now: t }); fs.renameSync(DB, path.join(tmp, 'moved.db'));
  assert.throws(() => K.commit([{ id: 'a', password: 'A#2' }], { write: () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); }, keep: () => () => {} }, { now: t + 1 }), (e) => e.code === 'EIO'); assert.deepEqual(stored(), {}, '저장하지 않은 비밀번호가 저장소에 없다');
  wipe(); const K2 = mkV(); const real = DatabaseSync.prototype.exec;
  DatabaseSync.prototype.exec = function (sql) { if (String(sql).includes('CREATE TABLE')) throw Object.assign(new Error('disk full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }); return real.call(this, sql); };
  try { quiet(() => K2.ensure([{ id: 'a', password: null }, { id: 'b', password: 'B#1' }], { now: t })); } finally { DatabaseSync.prototype.exec = real; } K2.commit([{ id: 'a', password: 'New#1' }, { id: 'b', password: 'B#1' }], FILE, { now: t + 61_000 }); assert.deepEqual(stored(), { a: 'New#1', b: 'B#1' }); assert.equal(K2.status([]).first?.lost, 0);
});
test('N21 쓰다가 손상을 본 저장소가 다음 시도 때는 열리지도 않으면 — ‘파일을 옮기세요’ 안내가 사라지지 않는다(j)', () => {
  wipe(); const t = 1_800_000_000_000; const it = [{ id: 'a', password: 'A#1' }]; const K = mkV(); K.ensure(it, { now: t }); KDB._resetVaultDbForTest(); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, Buffer.alloc(40960, 0xa5));
  for (const dt of [1, 61_000, 122_000]) { quiet(() => K.ensure(it, { now: t + dt })); const p = K.status(it).pending; assert.ok(p, `${dt} 전제`); assert.match(p.reason, /다른 곳으로 옮기세요/, `${dt}`); }
  assert.throws(() => quiet(() => K.commit([{ id: 'a', password: 'A#2' }], FILE, { now: t + 210_000 })), (e) => /다른 곳으로 옮기세요/.test(e.message)); assert.match(K.status(it).pending.reason, /다른 곳으로 옮기세요/);
});

/* ── 저장소를 고치는 길을 하나로 합친 뒤(세 번째 반증) ── */
const srvs = (o) => Object.entries(o).map(([id, password]) => ({ id, password }));
test('R1 등록부가 없거나 손상된 채 시작한 프로세스 — 미뤄 둔 쓰기가 있을 때 · 파일이 바뀐 뒤에 지운(비운) 서버의 값도 저장소에서 사라진다', () => {
  for (const how of ['쓰기 실패', '파일 바뀜']) for (const what of ['삭제', '비움']) {
    wipe(); let t = 1_800_000_000_000; const K = mkV(); K.ensure([], { now: t }); K.commit(srvs({ a: 'A#1', b: 'B#1' }), FILE, { now: t });
    if (how === '쓰기 실패') { const f = failExec('BEGIN', 13); assert.throws(() => K.commit(srvs({ a: 'A#1', b: 'B#1', c: 'C#1' }), FILE, { now: t })); f.restore(); assert.ok(K.status([]).pending, '전제'); }
    else { KDB._resetVaultDbForTest(); fs.copyFileSync(DB, `${DB}.x`); fs.renameSync(`${DB}.x`, DB); }
    K.commit(what === '삭제' ? srvs({ b: 'B#1' }) : srvs({ a: '', b: 'B#1' }), FILE, { now: t + 1000 }); assert.deepEqual(stored(), { b: 'B#1' }, `${how} · ${what}`); assert.equal(K.status([]).pending, null);
  }
});
test('R2 등록부에 없는 서버의 값 — 포탈이 스스로 지우지 않는다(손상 뒤 설정 저장 + 재시작 · 저장소가 잠긴 채 시작 · 목록 없는 등록부 · 시계가 틀림) · 접속에 쓰지 않는다 · 돌아오면 이어지고, 이 포탈에서 지운 서버만 함께 지운다', () => {
  wipe(); const t = 1_800_000_000_000; const year = 365 * 86_400_000; mkV().ensure(srvs({ a: 'A#1', b: 'B#1' }), { now: t }); const both = { a: 'A#1', b: 'B#1' };
  const K = mkV(); K.ensure([], { now: t + 1 }); assert.deepEqual(stored(), both); assert.deepEqual(K.status([]).orphans, { n: 2, lost: 0 }); assert.deepEqual(K.take({ id: 'a', password: '' }), { value: '' }); K.commit([], FILE, { now: t + 1 }); K.commit(srvs({ c: 'C#1' }), FILE, { now: t + 2 }); assert.deepEqual(stored(), { ...both, c: 'C#1' }, '저장한 뒤에도');
  for (const now of [t + 3, t + 9 * year, t - 9 * year, t + 10 * year]) { const K2 = mkV(); K2.ensure(srvs({ c: 'C#1' }), { now }); K2.ensure(srvs({ c: 'C#1' }), { now: now + 61_000 }); assert.deepEqual(stored(), { ...both, c: 'C#1' }, `재시작 · 시각 ${now - t}`); assert.deepEqual(K2.status([]).orphans, { n: 2, lost: 0 }); }
  const K3 = mkV(); K3.ensure(srvs({ a: 'A#1', c: 'C#1' }), { now: t + 4 }); assert.deepEqual(K3.status([]).orphans, { n: 1, lost: 0 }, '돌아온 서버'); K3.commit(srvs({ c: 'C#1' }), FILE, { now: t + 5 }); assert.deepEqual(stored(), { b: 'B#1', c: 'C#1' }, '그 뒤에 지우면 지워진다'); assert.equal(histOf().at(-1), 'bm:a:removed');
  const K5 = mkV(); const r5 = K5.ensure([{ id: 'b', password: null }], { now: t + 6 }); assert.deepEqual(r5.heal, [{ id: 'b', value: 'B#1' }], '돌아온 목록의 암호를 못 풀어도 이어진다'); assert.deepEqual(K5.take({ id: 'b', password: null }), { value: 'B#1' }); assert.deepEqual(K5.status([]).orphans, { n: 1, lost: 0 });
  // 저장소가 잠긴 채 시작 → 설정 저장 → 재시작
  const f = failExec('BEGIN', 5); const K6 = mkV(); K6.ensure([], { now: t + 7 }); K6.commit([], FILE, { now: t + 7 }); f.restore(); mkV().ensure([], { now: t + 8 }); assert.deepEqual(stored(), { b: 'B#1', c: 'C#1' });
});
test('R2-1 등록부 파일로 — 손상 · 없음 · 서버 목록이 없는 JSON 어느 것으로 시작해도 설정 저장 한 번 + 재시작 뒤 값이 남고, 목록을 되돌리면 접속이 이어진다', async () => {
  for (const [name, text] of [['손상', '{'], ['없음', null], ['{}', '{}'], ['null', 'null'], ['servers null', '{"servers":null}'], ['배열', '[]']]) {
    wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1')]); raw(await boot(), 'a'); const good = fs.readFileSync(REG); if (text === null) fs.rmSync(REG); else fs.writeFileSync(REG, text);
    const R = await boot(); quiet(() => { R.saveBmSettings({ intervalMinutes: 20 }); }); assert.equal(R.bmVaultStatus().orphans.n, 2, name); (await boot()).listBmServersRaw(); assert.deepEqual(stored(), { a: 'Own#A1', b: 'Own#B1' }, name);
    fs.writeFileSync(REG, good); const R2 = await boot(); assert.equal(raw(R2, 'a').password, 'Own#A1', name); assert.equal(R2.bmVaultStatus().orphans.n, 0); for (const x of fs.readdirSync(tmp)) if (x.startsWith('bm-storage.json.corrupt')) fs.rmSync(path.join(tmp, x));
  }
});
test('R2-2 저장 방식을 평문으로 바꾼 동안 지운 서버 — 다시 암호화로 바꾸면 그 줄도 지워진다(같은 프로세스)', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1')]); const R = await boot(); raw(R, 'a'); assert.deepEqual(stored(), { a: 'Own#A1', b: 'Own#B1' });
  SV.saveSecretsPolicy({ mode: 'plain' }); try { R.listBmServersRaw(); R.removeBmServer('a'); assert.deepEqual(stored(), { a: 'Own#A1', b: 'Own#B1' }, '전제 — 꺼진 동안에는 저장소를 만지지 않는다'); } finally { SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); }
  R.listBmServersRaw(); assert.deepEqual(stored(), { b: 'Own#B1' }); assert.equal(R.bmVaultStatus().orphans.n, 0);
});
test('R2-3 키볼트의 값으로 고친 비밀번호는 등록부 파일에도 곧바로 되돌려 적는다(등록부의 봉인이 대부분 열릴 때) — 뒤에 저장소가 깨져도 잃지 않는다 · 못 쓰면 접속은 이어지고 다음 시작이 적는다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1'), srv('c', 'Own#C1')]); raw(await boot(), 'a'); const j = readReg(); j.servers[0].password = bust(j.servers[0].password); fs.writeFileSync(REG, JSON.stringify(j)); const R = await boot(); assert.equal(raw(R, 'a').password, 'Own#A1');
  assert.equal(SV.openSecret(readReg().servers[0].password), 'Own#A1', '저장 없이도'); assert.ok(SV.isSealed(readReg().servers[0].password)); KDB._resetVaultDbForTest(); for (const x of ['', '-wal', '-shm']) fs.rmSync(DB + x, { force: true }); assert.equal(raw(await boot(), 'a').password, 'Own#A1');
  fs.writeFileSync(REG, JSON.stringify(j)); const real = fs.renameSync; fs.renameSync = (x, y) => { if (y === REG) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return real(x, y); }; let R2; try { R2 = await boot(); quiet(() => assert.equal(raw(R2, 'a').password, 'Own#A1')); } finally { fs.renameSync = real; }
  assert.equal(readReg().servers[0].password, j.servers[0].password, '전제 — 못 씀'); R2.saveBmSettings({ intervalMinutes: 30 }); assert.equal(readReg().servers[0].password, j.servers[0].password, '원래 암호문을 지킨다'); raw(await boot(), 'a'); assert.equal(SV.openSecret(readReg().servers[0].password), 'Own#A1');
});
test('R3 확인 값은 봉인해 쓸 때 함께 적는다 — 하나도 못 연 채 시작하면 새 비밀번호를 받지 않는다(키가 다른 것으로 본다) · 키 분실을 확정한 뒤 넣은 비밀번호도 다음 시작의 다른 키가 덮지 못한다', () => {
  wipe(); const t = 1_800_000_000_000; const K = mkV(); K.ensure([{ id: 'a', password: null }, { id: 'b', password: null }], { now: t }); assert.equal(metaOf('keyCheck'), '', '아무 값도 못 연 기동은 적지 않는다');
  const one = [{ id: 'a', password: 'A#1' }, { id: 'b', password: null }]; assert.equal(K.status([]).otherKey, true); assert.match(K.writeRefusal(t).reason, /하나도 풀지 못했습니다.*지우고 다시 등록/); assert.throws(() => K.commit(one, FILE, { now: t }), (e) => e.code === 'key-changed'); assert.deepEqual(stored(), {});
  process.env.SECRETS_KEY_LOST = 'true'; try { assert.equal(K.writeRefusal(t), null); K.commit(one, FILE, { now: t }); } finally { delete process.env.SECRETS_KEY_LOST; }
  assert.equal(SV.openSecret(metaOf('keyCheck')), 'keyvault-key-check-v1'); otherKeyDb();
  const K2 = mkV(); K2.ensure([{ id: 'a', password: null }, { id: 'b', password: null }], { now: t }); assert.equal(K2.status([]).otherKey, true); assert.equal(K2.writeRefusal(t).code, 'key-changed');
});
test('R4 잘못된 키로 잠깐 돌며 하나를 넣은 뒤 바른 키로 돌아오면 — 열린 값이 더 많으므로 막지 않는다 · 확인 값도 바른 키로 고쳐 적는다', () => {
  wipe(); const t = 1_800_000_000_000; mkV().ensure(srvs({ a: 'A#1', b: 'B#1', c: 'C#1' }), { now: t }); editDb((d) => { const kc = d.prepare("SELECT v FROM meta WHERE k = 'keyCheck'").get().v; d.prepare("UPDATE meta SET v = ? WHERE k = 'keyCheck'").run(bust(kc)); const r = d.prepare("SELECT sealed FROM own_cred WHERE target = 'bm:b'").get(); d.prepare("UPDATE own_cred SET sealed = ? WHERE target = 'bm:b'").run(bust(r.sealed)); });
  const K = mkV(); K.ensure([{ id: 'a', password: 'A#1' }, { id: 'b', password: null }, { id: 'c', password: 'C#1' }], { now: t }); assert.equal(K.status([]).otherKey, false); assert.equal(K.writeRefusal(t), null); assert.equal(SV.openSecret(metaOf('keyCheck')), 'keyvault-key-check-v1');
});
test('R5 하나도 못 푸는 설치의 재시작 — ‘계정 이전’ 으로 거듭 적지 않는다 · 파일을 옮기면 잠금 30초 안에도 새로 만든다 · COMMIT 에서 막히는 잠금도 두 번째부터는 기다리지 않는다', () => {
  wipe(); const t = 1_800_000_000_000; const logs = []; const real = console.log; console.log = (x) => logs.push(x); try { for (let i = 0; i < 3; i += 1) mkV().ensure([{ id: 'a', password: null }], { now: t }); } finally { console.log = real; } assert.equal(logs.filter((x) => /풀지 못함 1/.test(x)).length, 3); assert.equal(metaOf('bm:first'), '');
  const audit = fs.readFileSync(path.join(tmp, 'audit.ndjson'), 'utf8').trim().split('\n').slice(-3); assert.equal(audit.some((x) => x.includes('키볼트로 계정 이전')), false);
  wipe(); const K = mkV(); K.ensure(srvs({ a: 'A#1' }), { now: t }); const f = failExec('BEGIN', 5); assert.throws(() => K.commit(srvs({ a: 'A#2' }), FILE, { now: t })); f.restore(); KDB._resetVaultDbForTest(); fs.renameSync(DB, `${DB}.moved`); assert.equal(K.writeRefusal(t + 1000), null); K.commit(srvs({ a: 'A#2' }), FILE, { now: t + 1000 }); assert.deepEqual(stored(), { a: 'A#2' });
  // WAL 을 못 쓰는 폴더: 빈 BEGIN/COMMIT 은 되고 쓴 것이 있는 COMMIT 만 막힌다 — 실제 저널을 바꾸고 다른 연결이 읽기를 쥔다
  KDB._resetVaultDbForTest(); const o = KDB.openVaultDb(); o.db.conn.exec('PRAGMA journal_mode=DELETE'); const rd = new DatabaseSync(DB); rd.exec('BEGIN'); rd.prepare('SELECT COUNT(*) AS n FROM own_cred').get();
  const ms = []; for (let i = 0; i < 3; i += 1) { const s0 = performance.now(); assert.throws(() => K.commit(srvs({ a: `A#${i + 3}` }), FILE, { now: t + 2000 + i }), (e) => e.code === 'keyvault-write-failed'); ms.push(performance.now() - s0); }
  rd.exec('COMMIT'); rd.close(); assert.ok(ms[0] > 1000, `전제 — 첫 저장은 기다린다(${ms[0]})`); assert.ok(ms[1] < 500 && ms[2] < 500, `다음부터는 기다리지 않는다(${ms})`); K.commit(srvs({ a: 'A#9' }), FILE, { now: t + 2010 }); assert.deepEqual(stored(), { a: 'A#9' });
});
/* 세 번째 반증(2026-12-23) — 확인 값이 없는 저장소의 열쇠 판정. */
test('R6 틀린 키로 기동해 안내대로 저장소를 옮긴 뒤 — 등록부의 값이 하나도 열리지 않으면 새 비밀번호를 받지 않는다(원래 키의 암호문을 덮지 않는다) · 하나라도 열리면 받는다 · 키를 되돌리면 저절로 풀린다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1')]); await boot().then((R) => raw(R, 'a')); const good = readReg(); const j = readReg(); for (const s of j.servers) s.password = bust(s.password); fs.writeFileSync(REG, JSON.stringify(j));   // 다른 키로 봉인된 것처럼
  KDB._resetVaultDbForTest(); for (const x of ['', '-wal', '-shm']) fs.rmSync(DB + x, { force: true }); const R = await boot(); assert.deepEqual(R.listBmServersRaw().map((s) => s.vaultIssue), ['vault-value-lost', 'vault-value-lost']); assert.equal(metaOf('keyCheck'), '', '전제 — 확인 값 없음');
  assert.throws(() => R.saveBmServer(body(srv('a'), { password: 'New#A' })), (e) => e.code === 'key-changed'); assert.deepEqual(readReg().servers.map((s) => s.password), j.servers.map((s) => s.password), '암호문 그대로'); assert.equal(R.saveBmServer(body(srv('a'), { name: '이름만' })).ok, true, '이름은 된다');
  assert.equal(R.removeBmServer('a') !== false, true); assert.equal(R.bmVaultStatus().otherKey, true, '아직 하나 남음'); R.removeBmServer('b'); assert.equal(R.bmVaultStatus().otherKey, false, '못 푸는 서버를 지우면 풀린다'); assert.equal(R.saveBmServer({ name: 'n', host: '10.8.5.5', username: 'root', password: 'New#N', mounts: ['/'] }).ok, true);
  wipe(); fs.writeFileSync(REG, JSON.stringify(good)); const R2 = await boot(); assert.deepEqual(R2.listBmServersRaw().map((s) => s.password), ['Own#A1', 'Own#B1']);
  // 하나만 깨진 등록부 — 키는 맞다
  wipe(); const one = JSON.parse(JSON.stringify(good)); one.servers[0].password = bust(one.servers[0].password); fs.writeFileSync(REG, JSON.stringify(one)); const R3 = await boot(); assert.equal(R3.saveBmServer(body(srv('a'), { password: 'New#A' })).ok, true); assert.equal(raw(R3, 'a').password, 'New#A');
});
test('R7 등록부가 손상된 채 키까지 다른 시작 — 저장소에 남은 값이 열리지 않는 것도 센다(새 서버의 비밀번호를 틀린 키로 받지 않는다) · 열리면 받는다', () => {
  wipe(); const t = 1_800_000_000_000; mkV().ensure(srvs({ a: 'A#1', b: 'B#1' }), { now: t }); const fresh = srvs({ c: 'C#1' });
  const K = mkV(); K.ensure([], { now: t }); assert.equal(K.status([]).otherKey, false); assert.equal(K.writeRefusal(t), null);
  otherKeyDb(); const K2 = mkV(); K2.ensure([], { now: t }); assert.deepEqual(K2.status([]).orphans, { n: 2, lost: 2 }); assert.equal(K2.status([]).otherKey, true); assert.equal(K2.writeRefusal(t).code, 'key-changed'); assert.throws(() => K2.commit(fresh, FILE, { now: t }), (e) => e.code === 'key-changed'); assert.equal(rowsOf().length, 2);
  process.env.SECRETS_KEY_LOST = 'true'; try { K2.commit(fresh, FILE, { now: t }); } finally { delete process.env.SECRETS_KEY_LOST; } assert.equal(stored().c, 'C#1'); assert.equal(K2.status([]).otherKey, false, '확인 값이 지금 키로 바뀌었다');
});

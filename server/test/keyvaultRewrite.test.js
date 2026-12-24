// 키볼트 단계 1 — 다시 짠 저장소(own.js · db.js)의 두 번째 변이 검증에서 살아남은 줄을 지킨다. 설계 docs/design/key-vault/README.md §10 · 규칙 src/keyvault/CLAUDE.md.
import './_isolateConfig.js';
import { openRawDb } from './_rawDb.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kvrew-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
const REG = path.join(tmp, 'bm-storage.json'); const DB = path.join(tmp, 'keyvault.db');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const SV = await import('../src/security/secretVault.js');
const KDB = await import('../src/keyvault/db.js');
const OWN = await import('../src/keyvault/own.js');
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

let seq = 0;
async function boot() { KDB._resetVaultDbForTest(); seq += 1; return import(`../src/bmstor/registry.js?f=${seq}`); }
const wipe = () => { KDB._resetVaultDbForTest(); for (const f of fs.readdirSync(tmp)) if (/^(bm-storage\.json|keyvault|moved)/.test(f)) fs.rmSync(path.join(tmp, f), { force: true, recursive: true }); };
const srv = (id, password, extra = {}) => ({ id, name: `srv-${id}`, host: `10.8.0.${id.charCodeAt(0) % 200}`, port: 22, username: 'root', password, groups: [], mounts: ['/'], enabled: true, agent: '', ...extra });
const writeReg = (servers) => fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers, settings: {} })));
const readReg = () => JSON.parse(fs.readFileSync(REG, 'utf8'));
const rowsOf = (file = DB) => { const rd = new DatabaseSync(file, { readOnly: true }); try { return rd.prepare('SELECT * FROM own_cred ORDER BY target').all(); } finally { rd.close(); } };
const stored = () => Object.fromEntries(rowsOf().map((r) => [r.target.slice(3), SV.openSecret(r.sealed)]));
const raw = (R, id) => R.listBmServersRaw().find((s) => s.id === id);
const bust = (sealed) => sealed.slice(0, -6) + (sealed.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA');
const quiet = (fn) => { const w = console.warn; const e = console.error; console.warn = () => {}; console.error = () => {}; try { return fn(); } finally { console.warn = w; console.error = e; } };
/** 저장소의 문장 하나를 실패하게 한다 — kind: 잠금 5 · 손상 11 · 가득 13. 되돌리는 함수(와 시도 횟수)를 준다. */
function failExec(which, errcode) {
  const { conn } = KDB.openVaultDb().db; const exec = conn.exec.bind(conn); const n = { hits: 0, waits: 0 }; let wait = true;   // waits — 잠금을 기다리는(busy_timeout 이 있는) 시도만
  conn.exec = (sql) => { const m = /busy_timeout=(\d+)/.exec(sql); if (m) wait = Number(m[1]) > 0; if (sql.startsWith(which)) { n.hits += 1; if (wait) n.waits += 1; const e = new Error('x'); e.code = 'ERR_SQLITE_ERROR'; e.errcode = errcode; throw e; } return exec(sql); };
  return { n, restore: () => { conn.exec = exec; } };
}
const mkV = (over = {}) => OWN.createOwnVault({ prefix: 'bm:', what: '시험', addrOf: (x) => x.addr || 'h', ...over }); const FILE = { write: () => {}, keep: () => () => {} };
const editDb = (fn) => { KDB._resetVaultDbForTest(); const w = openRawDb(DB); try { fn(w); } finally { w.close(); } };
const metaOf = (k) => { const rd = new DatabaseSync(DB, { readOnly: true }); try { return rd.prepare('SELECT v FROM meta WHERE k = ?').get(k)?.v || ''; } finally { rd.close(); } };
/** 저장소를 다른 암호화 키로 만든 것처럼 — 확인 값과 모든 줄이 지금 키로 열리지 않는다. */
const otherKeyDb = () => editDb((d) => { d.prepare("UPDATE meta SET v = ? WHERE k = 'keyCheck'").run(bust(d.prepare("SELECT v FROM meta WHERE k = 'keyCheck'").get().v)); for (const r of d.prepare('SELECT target, sealed FROM own_cred').all()) d.prepare('UPDATE own_cred SET sealed = ? WHERE target = ?').run(bust(r.sealed), r.target); });
const srvs = (o) => Object.entries(o).map(([id, password]) => ({ id, password }));
/** 여는 것(있는 파일은 표 목록 읽기 · 새 파일은 표 만들기)을 실패하게 한다 — 5 잠금 · 13 디스크 가득. */
const failOpen = (errcode, fn) => { const P = DatabaseSync.prototype; const real = { exec: P.exec, prepare: P.prepare }; for (const [k, what] of [['exec', 'CREATE TABLE'], ['prepare', 'sqlite_master']]) P[k] = function (sql) { if (String(sql).includes(what)) throw Object.assign(new Error('x'), { code: 'ERR_SQLITE_ERROR', errcode }); return real[k].call(this, sql); }; try { return quiet(fn); } finally { Object.assign(P, real); } };
/** 따로 도는 프로세스 — dir 을 설정 폴더로. 코드는 K(prefix 'bm:')를 만드는 mk · 시각 t · 결과 out 을 쓴다. */
const child = async (dir, code) => { const { execFileSync } = await import('node:child_process'); return JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `const l = console.log; console.log = console.warn = console.error = () => {}; const fs = (await import('node:fs')).default; const out = {}; const t = ${1_800_000_000_000};
  const OWN = await import(${JSON.stringify(new URL('../src/keyvault/own.js', import.meta.url).href)}); const D = await import(${JSON.stringify(new URL('../src/keyvault/db.js', import.meta.url).href)}); const mk = () => OWN.createOwnVault({ prefix: 'bm:', addrOf: (x) => x.addr || 'h' });
  ${code}
  l('@@' + JSON.stringify(out));`], { env: { ...process.env, CONFIG_DIR: dir }, encoding: 'utf8' }).split('@@')[1]); };
const T = 1_800_000_000_000; const DAY = 86_400_000; const KC = 'keyvault-key-check-v1';

test('W1 다른 키의 확인 값만 남고 못 푼 값은 하나도 없는 저장소 — 섞일 값이 없으므로 새 비밀번호를 받고 확인 값도 지금 키로', () => {
  wipe(); mkV().ensure(srvs({ a: 'A#1' }), { now: T }); otherKeyDb(); const K = mkV(); K.ensure(srvs({ a: '' }), { now: T }); assert.deepEqual(rowsOf(), [], '전제'); assert.notEqual(SV.openSecret(metaOf('keyCheck')), KC, '전제');
  assert.equal(K.status([]).otherKey, false); assert.equal(K.writeRefusal(T), null); K.commit(srvs({ a: 'A#2' }), FILE, { now: T }); assert.deepEqual(stored(), { a: 'A#2' }); assert.equal(SV.openSecret(metaOf('keyCheck')), KC);
});
test('W2 ‘파일을 옮기세요’ 는 손상일 때만 — 잠겨서 못 연 것 · 만들지 못한 것(디스크 가득)에는 붙이지 않는다', () => {
  const it = srvs({ a: 'A#1' }); wipe(); const K = mkV(); K.ensure(it, { now: T }); KDB._resetVaultDbForTest();
  failOpen(5, () => { K.ensure(it, { now: T + 1 }); const p = K.status(it).pending; assert.equal(p.code, 'locked'); assert.doesNotMatch(p.reason, /옮기세요/); assert.throws(() => K.commit(srvs({ a: 'A#2' }), FILE, { now: T + 2 }), (e) => e.code === 'keyvault-write-failed' && !/옮기세요/.test(e.message)); });
  wipe(); const K2 = mkV(); failOpen(13, () => { for (const dt of [0, 61_000]) K2.ensure(it, { now: T + dt }); }); const p2 = K2.status(it).pending; assert.match(p2.reason, /만들지 못했습니다/); assert.doesNotMatch(p2.reason, /옮기세요/, '없는 파일을 옮기라고 하지 않는다');
});
test('W3 잠금 뒤 30초가 지나면 저장이 다시 잠금을 기다린다(짧은 잠금에 곧바로 거절하지 않는다)', () => {
  wipe(); const K = mkV(); K.ensure(srvs({ a: 'A#1' }), { now: T }); const f = failExec('BEGIN', 5); const save = (dt) => assert.throws(() => K.commit(srvs({ a: 'A#2' }), FILE, { now: T + dt }), (e) => e.code === 'keyvault-write-failed');
  save(0); assert.equal(f.n.waits, 1); save(29_000); assert.equal(f.n.waits, 1); save(30_001); assert.equal(f.n.waits, 2); f.restore();
});
test('W4 잠금 뒤 30초 안에 저장소가 못 여는 파일로 바뀌었으면 — OTP 를 쓰기 전에 거절한다', () => {
  wipe(); const K = mkV(); K.ensure(srvs({ a: 'A#1' }), { now: T }); const f = failExec('BEGIN', 5); assert.throws(() => K.commit(srvs({ a: 'A#2' }), FILE, { now: T })); f.restore();
  KDB._resetVaultDbForTest(); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, 'garbage'.repeat(1000)); assert.equal(quiet(() => K.writeRefusal(T + 1000))?.code, 'keyvault-write-failed');
});
test('W5 같은 id 가 둘이고 앞 서버에 비밀번호가 없으면 — 저장도 뒤 서버의 값을 그 id 로 적지 않는다(앞 서버는 ‘없음’ · 뒤 서버는 못 읽음)', () => {
  wipe(); const it = [{ id: 'a', password: '', addr: 'h1' }, { id: 'a', password: 'Second#2', addr: 'h2' }]; const K = mkV(); K.ensure([...it, { id: 'b', password: 'B#1' }], { now: T }); K.commit([...it, { id: 'b', password: 'B#2' }], FILE, { now: T });
  assert.deepEqual(stored(), { b: 'B#2' }); assert.deepEqual(K.take(it[0]), { value: '' }); assert.deepEqual(K.take(it[1]), { issue: 'vault-value-lost' });
});
test('W6 봉인한 프로세스가 상한과 같을 때는 다시 봉인하지 않는다(상한을 넘을 때만)', async () => {
  wipe(); const it = Array.from({ length: OWN.SALT_CAP }, (_, i) => ({ id: `s${i}`, password: `S#${i}` })); mkV().ensure(it, { now: T }); const { db } = KDB.openVaultDb(); let i = 0;
  for (const s of it) { const V = await import(`../src/security/secretVault.js?cap=${i}`); db.run('UPDATE own_cred SET sealed = ? WHERE target = ?', V.sealSecret(s.password, { mode: 'encrypted', level: 2 }), `bm:s${i}`); i += 1; }
  const before = rowsOf().map((r) => r.sealed); assert.equal(new Set(before.map((x) => OWN.saltOf(x))).size, OWN.SALT_CAP, '전제'); mkV().ensure(it, { now: T }); assert.deepEqual(rowsOf().map((r) => r.sealed), before);
});
test('W7 도는 중에 파일을 옮겨 새로 만든 저장소에도 키 확인 값이 있다 — 없으면 다음 시작에서 키가 바뀐 것을 모른다(a)', () => {
  wipe(); const it = srvs({ a: 'A#1' }); const K = mkV(); K.ensure(it, { now: T }); fs.renameSync(DB, path.join(tmp, 'moved.db')); K.ensure(it, { now: T + 1 }); assert.deepEqual(stored(), { a: 'A#1' }, '전제'); assert.equal(SV.openSecret(metaOf('keyCheck')), KC);
});
test('W8 이미 쓰던 저장소라도 — 키가 재시작 뒤 남지 않으면(메모리 임시 키) 등록부에서 받은 새 값을 쓰지 않는다', async () => {
  wipe(); const dir = fs.mkdtempSync(path.join(tmp, 'moved-eph-')); for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.copyFileSync(path.join(tmp, f), path.join(dir, f));
  const out = await child(dir, `const ren = fs.renameSync; fs.renameSync = function (a, b) { if (String(b).endsWith('secrets-key')) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return ren.call(this, a, b); };
    mk().ensure([], { now: t }); const it = [{ id: 'x', password: 'X#1' }]; const K = mk(); K.ensure(it, { now: t + 1 }); const st = K.status(it); out.first = !!st.first; out.pending = st.pending?.code || null; out.take = K.take(it[0]); out.rows = D.openVaultDb().db.get('SELECT COUNT(*) AS n FROM own_cred').n;`);
  assert.deepEqual(out, { first: true, pending: 'key-ephemeral', take: { value: 'X#1' }, rows: 0 });
});
test('W9 저장 방식을 못 읽는 동안(잠금)의 맞추기 — 아무것도 적지 않는다(확인 값 · 처음 옮긴 결과) · 쓸 것이 있으면 까닭을 ‘저장 방식을 못 읽음’ 으로 말한다', async () => {
  wipe(); mkV().ensure(srvs({ a: 'A#1' }), { now: T }); editDb((d) => { d.exec("DELETE FROM meta WHERE k = 'bm:first'"); d.prepare("UPDATE meta SET v = ? WHERE k = 'keyCheck'").run(bust(d.prepare("SELECT v FROM meta WHERE k = 'keyCheck'").get().v)); });
  const dir = fs.mkdtempSync(path.join(tmp, 'moved-pol-')); for (const f of ['keyvault.db', 'secrets-key']) fs.copyFileSync(path.join(tmp, f), path.join(dir, f)); fs.writeFileSync(path.join(dir, 'secrets-policy.json'), '{"mode":"weird"}');
  const out = await child(dir, `const meta = () => D.openVaultDb().db.all('SELECT k, v FROM meta ORDER BY k'); const m0 = JSON.stringify(meta()); const it = [{ id: 'a', password: 'A#1' }]; const K = mk(); out.mode = K.ensure(it, { now: t }).mode; out.pending = K.status(it).pending; out.same = JSON.stringify(meta()) === m0;
    const it2 = [{ id: 'a', password: 'A#9' }]; const K2 = mk(); K2.ensure(it2, { now: t }); const p = K2.status(it2).pending; out.code = p?.code; out.why = /저장 방식\\(secrets-policy\\.json\\)을 읽지 못해/.test(p?.reason || ''); out.take = K2.take(it2[0]);`);
  assert.deepEqual(out, { mode: 'on', pending: null, same: true, code: 'SECRETS_POLICY_UNAVAILABLE', why: true, take: { value: 'A#9' } });
});
test('W10 키가 다른 채 빈 등록부로 시작한 프로세스가 확인 값을 그 키의 것으로 바꾸지 않는다 — 바꾸면 등록부를 되돌린 뒤 키가 다른 것을 모른다', () => {
  wipe(); mkV().ensure(srvs({ a: 'A#1', b: 'B#1' }), { now: T }); otherKeyDb(); const kc = metaOf('keyCheck'); mkV().ensure([], { now: T }); assert.equal(metaOf('keyCheck'), kc);
  const K = mkV(); K.ensure(srvs({ a: null, b: null }), { now: T }); assert.equal(K.status([]).otherKey, true); assert.equal(K.writeRefusal(T)?.code, 'key-changed');
});
test('W11 저장소에 쓸 것이 없는 저장도 등록부 파일은 쓴다 — 못 푸는 서버(저장소에 줄이 없음)를 지운 것이 파일에 남지 않는다', async () => {
  wipe(); writeReg([srv('a', 'Own#A1'), srv('b', 'Own#B1')]); const j = readReg(); j.servers[0].password = bust(j.servers[0].password); fs.writeFileSync(REG, JSON.stringify(j)); const R = await boot(); assert.equal(raw(R, 'a').vaultIssue, 'vault-value-lost', '전제'); assert.deepEqual(stored(), { b: 'Own#B1' }, '전제');
  assert.equal(R.removeBmServer('a').ok, true); assert.deepEqual(readReg().servers.map((s) => s.id), ['b']); const R2 = await boot(); assert.equal(raw(R2, 'a'), undefined);
});
test('W12 저장소에 쓰지 못한 저장은 등록부 파일을 건드리지 않는다(저장소 먼저 · 등록부 나중) · 지우기의 커밋이 실패해도 등록부 파일은 한 번만 쓴다', () => {
  wipe(); const K = mkV(); K.ensure(srvs({ a: 'A#1', b: 'B#1' }), { now: T }); let wrote = 0; const F = { write: () => { wrote += 1; }, keep: () => () => {} }; const { db } = KDB.openVaultDb(); const run = db.run;
  db.run = (sql, ...a) => { if (sql.startsWith('INSERT INTO own_cred')) throw Object.assign(new Error('x'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }); return run(sql, ...a); }; try { assert.throws(() => K.commit(srvs({ a: 'A#2', b: 'B#1' }), F, { now: T })); } finally { db.run = run; } assert.equal(wrote, 0);
  const f = failExec('COMMIT', 13); K.commit(srvs({ a: 'A#1' }), F, { now: T + 1 }); f.restore(); assert.equal(wrote, 1); assert.ok(K.status([]).pending, '전제');
});
test('W13 잠금이 아닌 실패(디스크 가득) 뒤의 저장은 잠금을 기다린다 — ‘기다리지 않는 30초’ 는 잠금 뒤에만', () => {
  wipe(); const K = mkV(); K.ensure(srvs({ a: 'A#1' }), { now: T }); const f = failExec('COMMIT', 13); assert.throws(() => K.commit(srvs({ a: 'A#2' }), FILE, { now: T })); f.restore();
  const g = failExec('BEGIN', 5); assert.throws(() => K.commit(srvs({ a: 'A#2' }), FILE, { now: T + 1000 })); assert.equal(g.n.waits, 1); g.restore();
});
test('W14 쓰지 못한 저장 뒤 1분 — 읽기가 저장소에 다시 쓰려 하지 않는다(기다리지 않는 시도도)', () => {
  wipe(); const K = mkV(); K.ensure(srvs({ a: 'A#1', b: 'B#1' }), { now: T }); const t = T + 300_000; const f = failExec('BEGIN', 5); K.commit(srvs({ a: 'A#1' }), FILE, { now: t }); assert.equal(f.n.hits, 1);
  for (const dt of [10, 30_000, 59_000]) K.ensure(srvs({ a: 'A#1' }), { now: t + dt }); assert.equal(f.n.hits, 1); K.ensure(srvs({ a: 'A#1' }), { now: t + 60_001 }); assert.equal(f.n.hits, 2); f.restore();
});
test('W15 보관 중이던 서버가 등록부에 돌아온 시작에서 쓰기가 실패했어도 — 그 뒤 사람이 지우면 저장소에서도 지운다(D13)', () => {
  wipe(); mkV().ensure(srvs({ a: 'A#1', b: 'B#1' }), { now: T }); mkV().ensure([], { now: T }); const K = mkV(); const f = failExec('BEGIN', 13); K.ensure(srvs({ a: 'A#1', b: 'B#1' }), { now: T + DAY }); f.restore();
  K.commit(srvs({ a: 'A#1' }), FILE, { now: T + DAY + 1 }); assert.deepEqual(stored(), { a: 'A#1' });
});
test('W16 손상된 저장소를 같은 자리에서 바로잡아도(옮기지 않고 덮어씀) — 재시작 없이 1분 안에 읽는다', () => {
  wipe(); const it = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, password: `S#${i}` })); mkV().ensure(it, { now: T }); KDB._resetVaultDbForTest(); const good = fs.readFileSync(DB); const b = Buffer.from(good); b.fill(0xa5, 4096); fs.writeFileSync(DB, b);
  const K = mkV(); assert.equal(quiet(() => K.ensure(it, { now: T })).mode, 'unreadable', '전제'); fs.writeFileSync(DB, good); assert.equal(quiet(() => K.ensure(it, { now: T + 61_000 })).mode, 'on'); assert.deepEqual(K.take(it[3]), { value: 'S#3' });
});
test('W17 트랜잭션 안의 트랜잭션은 바깥에 합친다 — 바깥이 던지면 안쪽도 되돌린다', () => {
  wipe(); const { db } = KDB.openVaultDb({ create: true }); const put = (k) => db.run('INSERT INTO meta (k, v) VALUES (?, ?)', k, '1'); assert.throws(() => db.tx(() => { put('p1'); db.tx(() => put('p2')); throw new Error('바깥'); }), /바깥/); assert.deepEqual(db.all('SELECT k FROM meta'), []);
  db.tx(() => { put('p1'); db.tx(() => put('p2')); }); assert.equal(db.all('SELECT k FROM meta').length, 2);
});
test('W18 쓰다가 손상을 본 손잡이는 놓는다 — 파일을 같은 자리에서 바로잡았으면(옮기지 않음) 1분 뒤 새로 열어 미뤄 둔 것을 맞춘다(j)', () => {
  wipe(); const K = mkV(); K.ensure(srvs({ a: 'A#1', b: 'B#1' }), { now: T }); const f = failExec('BEGIN', 11); K.commit(srvs({ a: 'A#1' }), FILE, { now: T }); assert.equal(K.status([]).pending?.code, 'db-corrupt', '전제');
  K.ensure(srvs({ a: 'A#1' }), { now: T + 61_000 }); assert.equal(K.status([]).pending, null); assert.equal(f.n.hits, 1, '손상을 본 그 손잡이로 다시 쓰지 않는다'); assert.deepEqual(stored(), { a: 'A#1' });
});

// 키볼트 단계 1 — 다시 짠 저장소(own.js)의 변이 검증에서 살아남은 것을 잡는 시험. 설계 docs/design/key-vault/README.md §10 · 규칙 src/keyvault/CLAUDE.md.
import './_isolateConfig.js';
import { openRawDb } from './_rawDb.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kvsettle-')); process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE;
test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const SV = await import('../src/security/secretVault.js'); SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const KDB = await import('../src/keyvault/db.js'); const OWN = await import('../src/keyvault/own.js'); const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const DB = KDB.FILE(); const T0 = 1_800_000_000_000; const RESTART = () => KDB._resetVaultDbForTest();
const wipe = () => { RESTART(); for (const x of ['', '-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.rmSync(path.join(tmp, 'audit.ndjson'), { force: true }); };
const mk = () => { RESTART(); return OWN.createOwnVault({ prefix: 'bm:', what: '시험', addrOf: (x) => x.addr || 'h' }); };
const S = (o) => Object.entries(o).map(([id, password]) => ({ id, password }));
const ro = (sql, ...a) => { const rd = new DatabaseSync(DB, { readOnly: true }); try { return rd.prepare(sql).all(...a); } finally { rd.close(); } };
const stored = () => Object.fromEntries(ro('SELECT target, sealed FROM own_cred ORDER BY target').map((r) => [r.target.slice(3), SV.openSecret(r.sealed)]));
const bust = (x) => x.slice(0, -6) + (x.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'); const edit = (fn) => { RESTART(); const w = openRawDb(DB); try { fn(w); } finally { w.close(); } };
const file = () => { const f = { n: 0, write: () => { f.n += 1; }, keep: () => () => {} }; return f; }; const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
/** 저장소의 문장 하나를 실패하게 한다(잠금 5 · 가득 13). */
function fail(which, errcode) { const { conn } = KDB.openVaultDb().db; const exec = conn.exec.bind(conn); const st = { hits: 0, off: () => { conn.exec = exec; } }; conn.exec = (sql) => { if (sql.startsWith(which)) { st.hits += 1; throw Object.assign(new Error('x'), { code: 'ERR_SQLITE_ERROR', errcode }); } return exec(sql); }; return st; }
const audits = () => { try { return fs.readFileSync(path.join(tmp, 'audit.ndjson'), 'utf8').trim().split('\n').map((x) => JSON.parse(x).action); } catch { return []; } };

test('① 열쇠 판정 표 — 못 푼 값이 없으면 다른 키가 아니다 · 같은 키면 묻지 않는다 · 확인 값이 다르면 열린 값이 더 많아야 · 없으면 하나라도 열려야 이 키다 · 분실 확정이면 연다', () => {
  const k = (check, opened, lost) => OWN.isOtherKey({ check, opened, lost });
  assert.deepEqual([k('other', 0, 0), k('other', 5, 0), k('none', 0, 0)], [false, false, false]); assert.deepEqual([k('same', 0, 5), k('same', 1, 1)], [false, false]);
  assert.deepEqual([k('other', 1, 1), k('other', 2, 1), k('other', 0, 1), k('other', 1, 2)], [true, false, true, true]); assert.deepEqual([k('none', 0, 1), k('none', 1, 9)], [true, false]);
  process.env.SECRETS_KEY_LOST = 'true'; try { assert.deepEqual([k('other', 0, 5), k('none', 0, 5)], [false, false]); } finally { delete process.env.SECRETS_KEY_LOST; }
});
test('② 못 연 사유의 안내 — ‘파일을 옮기세요’ 는 있는데 열리지 않는 파일에만(잠김 · 아직 못 만듦에는 붙이지 않는다)', () => {
  const r = (state, code) => OWN.openFail({ state, code, reason: '이유.' }).reason;
  assert.equal(r('unreadable', 'open-failed'), `이유. ${OWN.REBUILD_GUIDE}`); assert.equal(r('unreadable', 'read-failed'), `이유. ${OWN.REBUILD_GUIDE}`); assert.deepEqual([r('unreadable', 'locked'), r('unreadable', 'no-sqlite'), r('absent', 'open-failed')], ['이유.', '이유.', '이유.']);
});
test('③ 값 나이 — 재시작해도 옮긴 때 · 바꾼 때 · 들어온 길이 그대로 · 등록부에서 다시 받은 값의 바꾼 때는 모름 · 못 푼 등록부 값을 되살려도 기록이 이어진다', () => {
  wipe(); const K = mk(); K.ensure(S({ a: 'A#1', b: 'B#1', c: 'C#1' }), { now: T0 }); K.commit(S({ a: 'A#2', b: 'B#1', c: 'C#1' }), file(), { now: T0 + 5 }); const want = { changedAt: T0 + 5, movedAt: T0, src: 'set' }; assert.deepEqual(K.ageOf('a'), want);
  const K2 = mk(); K2.ensure([{ id: 'a', password: 'A#2' }, { id: 'b', password: 'B#9' }, { id: 'c', password: null }], { now: T0 + 9 }); assert.deepEqual([K2.ageOf('a'), K2.ageOf('b'), K2.ageOf('c')], [want, { changedAt: null, movedAt: T0 + 9, src: 'resync' }, { changedAt: null, movedAt: T0, src: 'moved' }]);
  const K3 = mk(); K3.ensure([{ id: 'a', password: null }, { id: 'b', password: 'B#9' }, { id: 'c', password: 'C#1' }], { now: T0 + 12 }); assert.deepEqual([K3.ageOf('a'), K3.ageOf('b')], [want, { changedAt: null, movedAt: T0 + 9, src: 'resync' }]); assert.equal(K3.ageOf('없음'), null);
});
test('④ 못 푼 값인데 접속처가 바뀌었다 — 옛 값을 새 접속처의 것으로 하지 않는다(저장소의 줄은 원래 키가 돌아올 때까지 그대로)', () => {
  wipe(); mk().ensure([{ id: 'a', password: 'A#1', addr: 'h1' }], { now: T0 }); const K = mk(); K.ensure([{ id: 'a', password: 'A#1', addr: 'h1' }], { now: T0 }); K.commit([{ id: 'a', password: null, addr: 'h2' }], file(), { now: T0 + 1 });
  assert.deepEqual([K.take({ id: 'a', password: null, addr: 'h2' }), K.take({ id: 'a', password: null, addr: 'h1' })], [{ issue: 'vault-value-lost' }, { issue: 'vault-value-lost' }]); assert.deepEqual(ro('SELECT addr FROM own_cred').map((r) => r.addr), ['h1']);
});
test('⑤ 저장소에 쓸 것이 없는 삭제도 등록부 파일은 쓴다 — 저장소에 줄이 없는(못 푼) 서버를 지울 때', () => {
  wipe(); const K = mk(); K.ensure([{ id: 'a', password: null }, { id: 'b', password: 'B#1' }], { now: T0 }); assert.deepEqual(stored(), { b: 'B#1' }); const f = file(); K.commit(S({ b: 'B#1' }), f, { now: T0 + 1 }); assert.equal(f.n, 1); assert.equal(K.status(S({ b: 'B#1' })).lost.length, 0);
  // 같은 id 가 둘이면 앞의 것이 정한다 — 앞이 비었는데 뒤의 비밀번호를 그 이름으로 넣지 않는다
  const g = file(); K.commit([{ id: 'b', password: '' }, { id: 'b', password: 'OTHER#1' }], g, { now: T0 + 2 }); assert.equal(g.n, 1); assert.deepEqual(stored(), {});
});
test('⑥ 잠긴 뒤 30초 — 그 안에서 아직 잠겼거나 파일을 못 열면 거절 · 30초가 지나면 저장과 같은 만큼 기다려 보고 답한다 · 가득 찬 디스크도 실제로 써질 때까지 거절하고 ‘아직 쓰지 못함’ 이 보인다', () => {
  wipe(); const K = mk(); const it = S({ a: 'A#1' }); K.ensure(it, { now: T0 }); let f = fail('BEGIN', 5); assert.throws(() => K.commit(S({ a: 'A#2' }), file(), { now: T0 }), (e) => e.code === 'keyvault-write-failed'); assert.equal(K.writeRefusal(T0 + 29_000)?.code, 'keyvault-write-failed'); assert.equal(K.writeRefusal(T0 + 31_000)?.code, 'keyvault-write-failed', '아직 잠겨 있다 — 저장도 실패할 것을 미리 안다'); assert.equal(K.writeRefusal(T0 + 62_000, { peek: true }), null, '화면은 기다리지 않고, 잠깐의 잠금을 거절로 말하지 않는다'); f.off(); assert.equal(K.writeRefusal(T0 + 1000), null, '풀렸으면 창 안이라도 받는다');
  RESTART(); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, 'garbage'.repeat(2000)); assert.equal(quiet(() => K.writeRefusal(T0 + 2000))?.code, 'keyvault-write-failed', '창 안 · 열리지 않는 파일');
  wipe(); const K2 = mk(); K2.ensure(it, { now: T0 }); f = fail('COMMIT', 13); assert.throws(() => K2.commit(S({ a: 'A#2' }), file(), { now: T0 }), (e) => e.code === 'keyvault-write-failed'); assert.ok(K2.status(it).pending, '새 비밀번호의 실패도 화면이 안다'); assert.equal(K2.writeRefusal(T0 + 1)?.code, 'keyvault-write-failed', '다음 묶음의 장비를 바꾸기 전에 안다');
  const h = f.hits; K2.ensure(it, { now: T0 + 1000 }); assert.equal(f.hits, h, '실패 뒤 1분은 읽는 길이 다시 쓰지 않는다'); f.off(); assert.equal(K2.writeRefusal(T0 + 2000), null, '써지면 바로 받는다'); K2.ensure(it, { now: T0 + 61_000 }); assert.equal(K2.status(it).pending, null);
});
test('⑦ 감사 — ‘계정 이전’ 은 처음 옮길 때 한 번 · 등록부 값을 다시 받은 것은 ‘맞춤’', () => {
  wipe(); mk().ensure(S({ a: 'A#1' }), { now: T0 }); mk().ensure(S({ a: 'A#1' }), { now: T0 + 1 }); assert.deepEqual(audits(), ['키볼트로 계정 이전']); mk().ensure(S({ a: 'A#9', b: 'B#1' }), { now: T0 + 2 }); assert.deepEqual(audits(), ['키볼트로 계정 이전', '키볼트 · 등록부 맞춤']);
});
test('⑧ 확인 값 — 키 분실을 확정해도 하나도 못 연 기동은 고쳐 적지 않는다(원래 키가 돌아오면 이어진다) · 하나라도 열리면 고쳐 적는다', () => {
  const check = () => ro("SELECT v FROM meta WHERE k = 'keyCheck'")[0].v; const lose = (...ids) => edit((d) => { d.prepare("UPDATE meta SET v = ? WHERE k = 'keyCheck'").run(bust(d.prepare("SELECT v FROM meta WHERE k = 'keyCheck'").get().v)); for (const id of ids) d.prepare('UPDATE own_cred SET sealed = ? WHERE target = ?').run(bust(d.prepare('SELECT sealed FROM own_cred WHERE target = ?').get(`bm:${id}`).sealed), `bm:${id}`); });
  wipe(); mk().ensure(S({ a: 'A#1', b: 'B#1' }), { now: T0 }); lose('a', 'b'); const was = check(); process.env.SECRETS_KEY_LOST = 'true';
  try { mk().ensure(S({ a: null, b: null }), { now: T0 }); assert.equal(check(), was); mk().ensure([{ id: 'a', password: null }, { id: 'b', password: 'B#1' }], { now: T0 }); assert.notEqual(check(), was); } finally { delete process.env.SECRETS_KEY_LOST; }
  // 등록부에 없는 줄만 남아 있고 그것이 하나도 안 열린다 = 다른 키다 — 새로 들어온 서버의 비밀번호를 그 키로 섞어 쓰지 않는다(접속은 메모리 값으로 된다)
  wipe(); mk().ensure(S({ a: 'A#1', b: 'B#1' }), { now: T0 }); lose('a', 'b'); const K5 = OWN.createOwnVault({ prefix: 'bm:', what: '시험', addrOf: () => 'h', opened: () => false }); K5.ensure(S({ n: 'N#1' }), { now: T0 }); assert.equal(ro("SELECT count(*) c FROM own_cred WHERE target = 'bm:n'")[0].c, 0); assert.equal(K5.take({ id: 'n', password: 'N#1' }).value, 'N#1');
  // 같은 모양이라도 그 서버의 값이 등록부의 봉인에서 열렸으면(위는 평문이던 값) 이 키가 등록부의 키다 — 목록에 없는 줄 때문에 막지 않는다
  const K6 = mk(); K6.ensure(S({ n: 'N#1' }), { now: T0 }); assert.equal(K6.writeRefusal(T0), null); assert.deepEqual(K6.status([]).orphans, { n: 2, lost: 2 });
  // 등록부에 없는 줄도 열린 것 · 못 연 것을 모두 센다 — 셋 중 하나만 깨졌으면 이 키가 맞다(새 비밀번호를 받는다)
  wipe(); mk().ensure(S({ a: 'A#1', b: 'B#1', c: 'C#1' }), { now: T0 }); lose('a'); const K4 = mk(); K4.ensure([], { now: T0 }); assert.deepEqual(K4.status([]).orphans, { n: 3, lost: 1 }); assert.equal(K4.status([]).otherKey, false); assert.equal(K4.writeRefusal(T0), null);
  // 도는 중에 다른 키의 저장소로 바뀌었다 — 확인 값을 다시 읽어 본다(등록부 값이 메모리에 있어 접속은 이어지고, 지금 키로 다시 쓴다)
  wipe(); const it = S({ a: 'A#1' }); const K = mk(); K.ensure(it, { now: T0 }); lose('a'); KDB._resetVaultDbForTest(); K.ensure(it, { now: T0 + 61_000 }); assert.deepEqual(stored(), { a: 'A#1' }); assert.equal(SV.openSecret(check()), 'keyvault-key-check-v1'); assert.equal(K.status(it).otherKey, false);
});
test('⑨ 저장 방식을 껐다 켜면 처음처럼 본다 — 못 읽던 저장소의 1분 쉬기도 이어지지 않는다', () => {
  wipe(); fs.writeFileSync(DB, 'garbage'.repeat(2000)); const it = S({ a: 'A#1' }); const K = mk(); assert.equal(quiet(() => K.ensure(it, { now: T0 })).mode, 'unreadable'); assert.equal(K.ageOf('a'), null);
  SV.saveSecretsPolicy({ mode: 'plain' }); assert.equal(K.ensure(it, { now: T0 + 1 }).mode, 'off'); wipe(); SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); assert.equal(K.ensure(it, { now: T0 + 2 }).mode, 'on'); assert.deepEqual(stored(), { a: 'A#1' });
});
test('⑩ 평문인 동안 넣었다 지운 서버도 ‘이 포탈에서 지운 것’ 이다 — 저장소에 옛 줄이 남아 있던 서버(엣지 배포처럼 id 가 같다)를 다시 켠 뒤 지운다 · 처음부터 목록에 없던 줄은 남긴다', () => {
  wipe(); mk().ensure(S({ a: 'A#1', z: 'Z#1', q: 'Q#1' }), { now: T0 }); SV.saveSecretsPolicy({ mode: 'plain' }); const K = mk();
  try { K.ensure(S({ a: 'A#1' }), { now: T0 }); K.commit(S({ a: 'A#1', z: 'Z#2' }), file(), { now: T0 }); K.commit(S({}), file(), { now: T0 }); assert.equal(Object.keys(stored()).length, 3, '전제 — 꺼진 동안에는 만지지 않는다'); } finally { SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); }
  K.ensure([], { now: T0 + 1 }); assert.deepEqual(stored(), { q: 'Q#1' }); assert.deepEqual(K.status([]).orphans, { n: 1, lost: 0 });
  // 저장소가 잠겨 아직 못 지운 채로 평문을 다녀와도 — 지운 것을 잊지 않는다
  wipe(); const K2 = mk(); K2.ensure(S({ a: 'A#1', b: 'B#1' }), { now: T0 }); const f = fail('BEGIN', 5); K2.commit(S({ b: 'B#1' }), file(), { now: T0 }); f.off(); assert.deepEqual(stored(), { a: 'A#1', b: 'B#1' }, '전제 — 아직 못 지움');
  SV.saveSecretsPolicy({ mode: 'plain' }); try { K2.ensure(S({ b: 'B#1' }), { now: T0 + 1 }); } finally { SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); } K2.ensure(S({ b: 'B#1' }), { now: T0 + 2 }); assert.deepEqual(stored(), { b: 'B#1' });
  // 미뤄 둔 삭제만 있어도 ‘맞춘 결과’ 와 감사에 남는다
  wipe(); const K4 = mk(); K4.ensure(S({ a: 'A#1', b: 'B#1' }), { now: T0 }); const g = fail('BEGIN', 5); K4.commit(S({ b: 'B#1' }), file(), { now: T0 }); g.off(); K4.ensure(S({ b: 'B#1' }), { now: T0 + 61_000 }); assert.deepEqual(stored(), { b: 'B#1' }); assert.equal(K4.status(S({ b: 'B#1' })).last.removed, 1); assert.equal(audits().at(-1), '키볼트 · 등록부 맞춤');
  // 평문으로 기동해 처음 읽은 서버를 곧바로 지웠다 — 저장한 적이 없어도 ‘본 것’ 이다
  wipe(); mk().ensure(S({ a: 'A#1', b: 'B#1' }), { now: T0 }); SV.saveSecretsPolicy({ mode: 'plain' }); const K3 = mk(); try { K3.ensure(S({ a: 'A#1', b: 'B#1' }), { now: T0 }); K3.commit(S({ b: 'B#1' }), file(), { now: T0 }); } finally { SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); } K3.ensure(S({ b: 'B#1' }), { now: T0 + 1 }); assert.deepEqual(stored(), { b: 'B#1' });
});
test('⑨ 읽을 수만 있는 저장소(권한 · 읽기 전용 마운트) — 접속은 되지만 새 비밀번호는 미리 거절한다(일괄 변경이 장비부터 바꾸지 않게) · 화면도 말한다 · 고치면 재시작 없이 받는다', () => {
  wipe(); const it = S({ a: 'A#1' }); mk().ensure(it, { now: T0 }); KDB._resetVaultDbForTest(); const P = DatabaseSync.prototype; const real = P.prepare; let hits = 0;
  P.prepare = function (sql) { const st = real.call(this, sql); if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return new Proxy(st, { get: (t, k) => (k === 'run' ? () => { hits += 1; throw Object.assign(new Error('attempt to write a readonly database'), { code: 'ERR_SQLITE_ERROR', errcode: 8 }); } : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) }); return st; };
  const K = mk(); let peek; let ask; let pend; try { quiet(() => { K.ensure(it, { now: T0 }); peek = K.writeRefusal(T0 + 1, { peek: true }); ask = K.writeRefusal(T0 + 2); assert.throws(() => K.commit(S({ a: 'A#2' }), file(), { now: T0 + 3 }), (e) => e.code === 'keyvault-write-failed'); K.ensure(it, { now: T0 + 70_000 }); pend = K.status(it).pending; }); } finally { P.prepare = real; }
  assert.ok(hits >= 3, `실제로 써 본다(${hits})`); assert.deepEqual([peek?.code, ask?.code], ['keyvault-write-failed', 'keyvault-write-failed']); assert.match(ask.reason, /읽기 전용/); assert.doesNotMatch(ask.reason, /readonly|A#/); assert.deepEqual(K.take({ id: 'a', password: 'A#1', addr: 'h' }), { value: 'A#1' }, '접속은 이어진다'); assert.ok(pend, '1분 뒤의 맞춤도 ‘다 썼다’ 고 하지 않는다');
  assert.equal(K.writeRefusal(T0 + 71_000), null, '고치면 바로'); K.commit(S({ a: 'A#2' }), file(), { now: T0 + 72_000 }); assert.deepEqual(stored(), { a: 'A#2' }); assert.equal(K.status(S({ a: 'A#2' })).pending, null);
});
test('⑩ 처음부터 다른 프로그램이 잠가 둔 저장소 — 실패를 겪기 전에도 거절한다 · 물어본 흔적은 남지 않는다', () => {
  wipe(); const it = S({ a: 'A#1' }); mk().ensure(it, { now: T0 }); RESTART(); const K = mk(); K.ensure(it, { now: T0 }); assert.equal(K.writeRefusal(T0), null); assert.equal(ro("SELECT count(*) c FROM meta WHERE k = 'probe'")[0].c, 0);
  const lock = new DatabaseSync(DB); lock.exec('BEGIN IMMEDIATE'); try { assert.equal(K.writeRefusal(T0 + 1, { peek: true }), null, '화면은 잠깐의 잠금을 거절로 말하지 않는다'); assert.equal(K.writeRefusal(T0 + 2)?.code, 'keyvault-write-failed'); } finally { lock.exec('ROLLBACK'); lock.close(); }
  assert.equal(K.writeRefusal(T0 + 3), null);
});

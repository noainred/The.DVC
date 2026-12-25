// 키볼트 단계 1 — 세 번째 점검의 변이 검증에서 살아남은 줄을 지키는 시험(원본은 맞게 동작 — 지키는 시험이 없었다). 설계 docs/design/key-vault/README.md §10 · 규칙 src/keyvault/CLAUDE.md.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kvgap3-')); process.env.CONFIG_DIR = DIR; delete process.env.DATA_SOURCE; delete process.env.CENTRAL_URL; delete process.env.SECRETS_KEY_LOST;
test.after(() => { KDB._resetVaultDbForTest(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(DIR, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const SV = await import('../src/security/secretVault.js'); const KDB = await import('../src/keyvault/db.js'); const OWN = await import('../src/keyvault/own.js');
const BM = await import('../src/bmstor/registry.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const ST = await import('../src/sshaccess/state.js');
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const REG = path.join(DIR, 'bm-storage.json'); const DB = path.join(DIR, 'keyvault.db'); const KEYS = path.join(DIR, 'ssh-keys.json');
const quiet = (fn) => { const { warn, error, log } = console; console.warn = console.error = console.log = () => {}; try { return fn(); } finally { Object.assign(console, { warn, error, log }); } };
const bust = (v) => `${v.slice(0, -6)}${v.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'}`;
/** 키 저장소 파일을 고쳐 다시 읽게 한다 — 되돌리는 함수를 준다. */
const editKeys = (fn) => { const good = fs.readFileSync(KEYS, 'utf8'); const j = JSON.parse(good); const s = fn(j); fs.writeFileSync(KEYS, typeof s === 'string' ? s : JSON.stringify(j)); KS._resetKeyStoreForTest(); return () => { for (const f of fs.readdirSync(DIR)) if (f.startsWith('ssh-keys.json')) fs.rmSync(path.join(DIR, f)); fs.writeFileSync(KEYS, good); KS._resetKeyStoreForTest(); }; };
const loseKeys = () => editKeys((j) => { for (const o of [...j.accounts, ...j.keys]) for (const k of ['password', 'privateKey', 'passphrase']) if (o[k]) o[k] = bust(o[k]); });
const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
const must = (r) => { assert.equal(r.ok, true, r.reason); return r; };
const key = must(KS.addKey({ name: 'g3-key', privateKey: pem() }, { by: 'own' })).key.id;
const acc = (name, o) => must(KS.saveAccount({ name, kind: 'os', username: 'mon', ...o }, { by: 'own' })).account.id;
const pwAcc = acc('g3-pw', { password: 'Acc#1' }); const keyAcc = acc('g3-key-only', { keyRef: key });
const linKey = acc('g3-lin', { corp: 'vcA', os: 'linux', keyRef: key }); const winPw = acc('g3-win', { corp: 'vcA', os: 'windows', logon: 'local', password: 'Win#1' }); const winKey = acc('g3-win-key', { corp: 'vcA', os: 'windows', logon: 'local', keyRef: key });
const srv = (id, n, extra = {}) => ({ id, name: `srv-${id}`, host: `10.9.0.${n}`, port: 22, username: 'root', password: `Own#${id}`, groups: [], mounts: ['/'], enabled: true, agent: '', ...extra });
const inherits = (o) => { const b = { ...srv('x', 9), password: '', vcenterId: 'vcA', ...o }; return { ...b, inherit: { key: BM.inheritKeyOf(b), at: 1, by: 'own' } }; };

test('G1 CSV — 공백뿐인 비밀번호 칸도 비밀번호 행이다(한 대 저장과 같은 판정 · 조용히 버리지 않는다)', async () => {
  const { parseBmServersCsv } = await import('../src/bmstor/csv.js'); const r = parseBmServersCsv('name,host,username,password,mounts\na,10.9.1.1,root,"   ",/\nb,10.9.1.2,root,,/\nc,10.9.1.3,root,********,/\n').rows;
  assert.deepEqual(r.map((x) => x._hasPassword), [true, false, false]); assert.equal(r[0].password, '   ');
});

test('G2 못 푼 비밀번호의 셈 — 그 키 · 계정도 못 풀면(blocked) ‘접속하지 않는 서버’ 표도 ‘영향 없음’ 도 아니고 따로 센다 · ‘지금 쓰이지 않음’ 은 못 푼 값도 세고 비밀번호 없는 서버는 세지 않는다', async () => {
  const servers = [srv('a', 1), srv('b', 2, { keyRef: key }), srv('c', 3, { credRef: pwAcc }), srv('d', 4, { credRef: keyAcc, osAuth: 'password' }), srv('e', 5, { keyRef: key, password: '' })];
  const j = SV.sealSecretsDeep({ servers, settings: {} }); for (const s of j.servers) if (['a', 'b', 'c'].includes(s.id)) s.password = bust(s.password); fs.writeFileSync(REG, JSON.stringify(j));
  try {
  const R = await import('../src/bmstor/registry.js?g=1'); const st = () => { const s = quiet(() => R.bmVaultStatus(REFS.ownPasswordUse)); return { mode: s.mode, shadowed: s.shadowed, lost: s.lost.map((x) => x.id), unused: s.lostUnused, blocked: s.lostBlocked }; };
  assert.deepEqual(st(), { mode: 'on', shadowed: 2, lost: ['a'], unused: 2, blocked: 0 });
  let undo = quiet(loseKeys); try { assert.deepEqual(quiet(st), { mode: 'on', shadowed: 2, lost: ['a'], unused: 0, blocked: 2 }); } finally { undo(); }
  // 키 저장소 자체를 못 읽어도(손상) 같다
  undo = editKeys(() => '{ 깨진 키 저장소'); try { assert.equal(quiet(() => REFS.ownPasswordUse(servers[1])), 'blocked'); assert.equal(quiet(() => REFS.ownPasswordUse(servers[0])), 'used'); } finally { undo(); }
  // 저장소를 못 읽는 중이면 ‘지금 쓰이지 않음’ 은 말하지 않는다
  KDB._resetVaultDbForTest(); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, 'garbage'.repeat(1000)); const R2 = await import('../src/bmstor/registry.js?g=2');
  const s = quiet(() => R2.bmVaultStatus(REFS.ownPasswordUse)); assert.equal(s.mode, 'unreadable'); assert.equal(s.shadowed, 0);
  } finally { KDB._resetVaultDbForTest(); for (const x of ['', '-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.rmSync(REG, { force: true }); }
});

test('G3 상태 화면의 구분 표 — 키만 있는 공통 계정 + 비밀번호 고정은 ‘전용’ · 그 키 · 계정도 못 푼 서버는 ‘공통 계정 · 키’ 그대로(전용으로 옮겨 세지 않는다)', async () => {
  const { buildKeyVaultView } = await import('../src/keyvault/index.js'); for (const s of [srv('p', 21, { credRef: keyAcc, osAuth: 'password' }), srv('q', 22, { keyRef: key }), srv('r', 23)]) { const { id: _i, ...b } = s; must(BM.saveBmServer({ ...b, bindApproved: true })); }
  const c = () => { const { targets, own, shared, unread } = quiet(buildKeyVaultView).kinds[0].counts; return { targets, own, shared, unread }; }; assert.deepEqual(c(), { targets: 3, own: 2, shared: 1, unread: 0 });
  const undo = quiet(loseKeys); try { assert.deepEqual(c(), { targets: 3, own: 2, shared: 1, unread: 0 }); } finally { undo(); }
});

test('G4 공통 계정에 쓸 비밀이 없으면 — 서버 비밀번호를 그 계정 이름으로 보내지도, 빈 비밀번호로 붙지도 않는다 · 사유와 계정 이름을 준다(SSH · WinRM)', () => {
  const go = (s, o) => { const a = quiet(() => REFS.resolveOsAuth(s, o)); return a.ok ? `${a.username}/${a.password || a.authKind}` : a.code; };
  assert.equal(go(srv('x', 9, { credRef: pwAcc })), 'mon/Acc#1', '전제'); const undo = editKeys((j) => { delete j.accounts.find((a) => a.id === pwAcc).password; });
  try { assert.equal(go(srv('x', 9, { credRef: pwAcc })), 'account-no-secret', '비밀이 없는 계정(손으로 고친 파일)'); } finally { undo(); }
  must(ST.setAssign('vcA', 'linux', { account: linKey, auth: 'password' }, { by: 'own' })); assert.equal(go(inherits({ os: 'linux' })), 'account-no-secret', '물려받은 키만 있는 계정 + 비밀번호 고정');
  const win = inherits({ os: 'windows' }); const W = { winrm: true }; must(ST.setAssign('vcA', 'windows', { account: winKey, auth: '', via: 'winrm', port: 5986 }, { by: 'own' })); assert.equal(go(win, W), 'winrm-needs-password');
  must(ST.setAssign('vcA', 'windows', { account: winPw, auth: '', via: 'winrm', port: 5986 }, { by: 'own' })); assert.equal(go(win, W), 'mon/Win#1', '전제');
  const undo2 = quiet(loseKeys); try { assert.equal(go(win, W), 'account-secret-lost', '못 푼 것을 ‘비밀번호가 없습니다’ 라고 하지 않는다'); const a = quiet(() => REFS.resolveOsAuth(win, W)); assert.deepEqual([a.accountId, a.accountName, a.source, a.via], [winPw, 'g3-win', 'os', 'winrm']); } finally { undo2(); }
});

test('G5 집중 모니터링 설치 자격 — 공통 계정의 비밀번호를 못 풀었으면 ‘오류’ 가 아니라 ‘못 읽음’ 이다', async () => {
  const { installCredFor } = await import('../src/focusmon/audit/installCred.js'); const s = srv('x', 9, { credRef: pwAcc }); const undo = quiet(loseKeys);
  try { assert.deepEqual(quiet(() => installCredFor({ id: 'x', name: 'x', host: s.host, port: 22 }, { servers: [s], accounts: [] })), { state: 'unreadable', code: 'account-secret-lost', src: 'server' }); } finally { undo(); }
});

test('G6 못 연 사유 — ‘파일을 옮기세요’ 는 있는데 열리지 않는 파일에만(새로 못 만든 것 · 잠긴 것에는 말하지 않는다) · 지우기만 한 저장 뒤에도 남는다 · 잠긴 것은 잠금으로 남는다', () => {
  const t = 1_800_000_000_000; const it = [{ id: 'a', password: 'A#1' }, { id: 'b', password: 'B#1' }]; const FILE = { write: () => {}, keep: () => () => {} }; const mk = () => OWN.createOwnVault({ prefix: 'bm:', what: '시험', addrOf: () => 'h' }); const MOVE = /다른 곳으로 옮기세요/;
  const wipe = () => { KDB._resetVaultDbForTest(); for (const f of fs.readdirSync(DIR)) if (f.startsWith('keyvault')) fs.rmSync(path.join(DIR, f), { force: true }); };
  const failOpen = (errcode, fn) => { const P = DatabaseSync.prototype; const real = { exec: P.exec, prepare: P.prepare }; for (const [k, what] of [['exec', 'CREATE TABLE'], ['prepare', 'sqlite_master']]) P[k] = function (sql) { if (String(sql).includes(what)) throw Object.assign(new Error('x'), { code: 'ERR_SQLITE_ERROR', errcode }); return real[k].call(this, sql); }; try { quiet(fn); } finally { Object.assign(P, real); } };
  wipe(); let K = mk(); failOpen(13, () => { K.ensure(it, { now: t }); K.ensure(it, { now: t + 61_000 }); }); assert.equal(K.status(it).pending.code, 'open-failed'); assert.match(K.status(it).pending.reason, /만들지 못했습니다/); assert.doesNotMatch(K.status(it).pending.reason, MOVE);
  wipe(); K = mk(); K.ensure(it, { now: t }); KDB._resetVaultDbForTest();
  failOpen(5, () => assert.throws(() => K.commit([{ id: 'a', password: 'A#2' }, it[1]], FILE, { now: t + 1 }), (e) => e.code === 'keyvault-write-failed' && /잠겨/.test(e.message) && !MOVE.test(e.message))); assert.equal(K.status(it).pending.code, 'locked'); assert.doesNotMatch(K.status(it).pending.reason, MOVE);
  wipe(); K = mk(); K.ensure(it, { now: t }); wipe(); fs.writeFileSync(DB, 'garbage'.repeat(1000)); quiet(() => K.commit([it[0]], FILE, { now: t + 1 })); assert.equal(K.status([it[0]]).pending.code, 'open-failed'); assert.match(K.status([it[0]]).pending.reason, MOVE); wipe();
});

test('G7 정지 기록 — 자격이 바뀌면 횟수 · 처음 시각을 새로, 같으면 처음 시각을 지킨다 · 같은 포트의 다른 서버는 다른 접속처다 · 주소를 모르면 접속처를 적지 않는다', async () => {
  const { createAuthGuard } = await import('../src/util/authGuard.js'); const G = createAuthGuard({ file: 'g3-stops.json' }); const d = (host, password = 'P#1') => REFS.authCredOf({ id: 's1', host, port: 22, username: 'root', password }); const real = Date.now; const t = Math.floor(real() / 3_600_000) * 3_600_000; let now = t; Date.now = () => now;
  try {
    const mark = (x, at) => { now = at; const r = G.markAuthStopped('s1', x, 'x'); return [r.since - t, r.at - t, r.attempts]; };
    assert.deepEqual(mark(d('10.1.1.1'), t), [0, 0, 1]); assert.deepEqual(mark(d('10.1.1.1'), t + 60_000), [0, 60_000, 2]); assert.deepEqual(mark(d('10.1.1.1'), t + 120_000), [0, 120_000, 3]);
    assert.deepEqual(mark(d('10.1.1.1', 'P#2'), t + 180_000), [180_000, 180_000, 1], '다른 비밀번호의 거부'); assert.ok(G.peekAuthStop(d('10.1.1.1', 'P#2'))); assert.equal(G.peekAuthStop(d('10.1.1.2', 'P#2')), null, '호스트만 다르다');
  } finally { Date.now = real; }
  assert.equal(REFS.authCredOf({ id: 's1', host: '', port: 22, username: 'root', password: 'P#1' }).addr, '');
});

test('G8 정지 기록 파일을 못 읽는 동안 — 접속처를 고친 서버를 보기만 하는 조회(peek)가 주인의 판정(authStopFor)과 다르게 말하지 않는다', async () => {
  const { createAuthGuard } = await import('../src/util/authGuard.js'); const file = 'g3-unread.json'; const F = path.join(DIR, file); fs.writeFileSync(F, '{}'); const rd = fs.readFileSync; const d = (addr) => ({ id: 's1', username: 'root', password: 'P#1', addr });
  fs.readFileSync = function (f, ...a) { if (String(f) === F) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return rd.call(this, f, ...a); };
  try { const G = createAuthGuard({ file }); quiet(() => G.markAuthStopped('s1', d('10.1.1.1:22|'), 'x')); assert.equal(G.peekAuthStop(d('10.1.1.1:22|')).attempts, 1, '전제 — 거부된 접속처'); const p = G.peekAuthStop(d('10.1.1.2:22|')); assert.equal(p?.unread, true, '이 창에서 거부된 자격 — 아직 모름(정지)'); assert.equal(G.authStopFor(d('10.1.1.2:22|'))?.unread, true, '주인의 판정과 같다'); } finally { fs.readFileSync = rd; }
});

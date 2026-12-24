/**
 * 서버 접속 — ‘이 서버만의 비밀번호’(bm-storage.json splits · 일괄 비밀번호 변경이 공통 계정 서버마다 두는 줄)의 표지와 ‘공통 비밀번호로 되돌리기’, 그리고 로그인하는 **사이에** 그 서버가 나뉘었을 때 그 거부로 공통 계정을 멈추지 않는가.
 * 실제 등록부 · 키 저장소 · 상태 파일 · 실제 ssh2 가짜 sshd(주소마다 하나 — 보낸 비밀번호를 센다) · 실제 api 라우터(설정 소유자 + OTP).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sshsplit-')); Object.assign(process.env, { CONFIG_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'live', SETTINGS_OWNERS: 'own', SSRF_ALLOW_LOOPBACK: 'true', SSH_HOSTKEY_POLICY: 'observe' }); delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const { generateSecret, generateToken } = await import('../src/auth/totp.js'); const SECRET = generateSecret();
fs.writeFileSync(path.join(DIR, 'users.json'), JSON.stringify({ users: [{ username: 'own', role: 'admin', totpEnabled: true, totpSecret: SECRET }, { username: 'adm', role: 'admin' }] }));
(await import('../src/security/secretVault.js')).saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const ssh2 = (await import('ssh2')).default;
const [KS, REFS, BM, ST, SVC, POLL] = await Promise.all(['bmusage/onboard/keyStore', 'bmusage/onboard/refs', 'bmstor/registry', 'sshaccess/state', 'sshaccess/service', 'bmstor/poller'].map((n) => import(`../src/${n}.js`)));
const { holdServers } = await import('../src/pwrotate/splitShared.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { store } = await import('../src/store.js');
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }] };

const SHARED = 'Shared#Common-1'; const box = new Map(); let seen = []; let during = null; let n = 0; const sshds = [];
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const sshd = (ip) => new Promise((ok) => { const srv = new ssh2.Server({ hostKeys: [privateKey] }, (c) => { c.on('error', () => {});
  c.on('authentication', async (x) => { if (x.method !== 'password') return x.reject(['password']); seen.push(`${x.username} ${x.password === SHARED ? '공통' : '전용'}`); const h = during; during = null; if (h) await h(); return box.get(ip) === x.password ? x.accept() : x.reject(['password']); });
  c.on('ready', () => c.on('session', (o) => o().on('exec', (g, _r, info) => { const s = g(); s.write(info.command.startsWith('uname') ? 'Linux\n' : 'ok\n'); s.exit(0); s.end(); }))); }); srv.listen(0, ip, () => { sshds.push(srv); ok(srv); }); });
test.after(() => { for (const s of sshds) s.close(); });
const acct = (over = {}) => { n += 1; const r = KS.saveAccount({ name: `acc-${n}`, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: SHARED, ...over }, { by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account; };
const raw = (id) => BM.bmServerRawOf(id); const addrOf = (s) => addrKey(s.host, s.port, s.username);
const add = async (acc, over = {}) => { n += 1; const ip = `127.0.1.${n}`; const srv = await sshd(ip); box.set(ip, SHARED); const r = BM.saveBmServer({ name: `t${n}`, host: ip, port: srv.address().port, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', ...over }); assert.equal(r.ok, true, JSON.stringify(r)); if (acc) assert.equal(BM.setBmServerCredRef(r.server.id, acc.id, { expectAddr: addrOf(raw(r.server.id)) }).ok, true); return r.server.id; };
const split = (id, acc, password, onBox = true) => { const w = BM.putBmServerSplits([{ sid: id, acct: acc.id, login: 'monitor', password, expectAddr: addrOf(raw(id)) }]); assert.equal(w.ok, true, JSON.stringify(w)); if (onBox) box.set(raw(id).host, password); return w; };
const stopped = (acc) => !!ST.accountStopFor(acc.id, KS.accountSecretVersion(KS.accountById(acc.id))); const quiet = async (fn) => { const k = [console.warn, console.error, console.log]; console.warn = console.error = console.log = () => {}; try { return await fn(); } finally { [console.warn, console.error, console.log] = k; } };
const auth = (id) => { const a = REFS.resolveOsAuth(raw(id), { feature: 'bm-storage' }); return a.ok ? `${a.accountId ? '공통' : '전용'} ${a.password}` : a.code; };

test('공통 비밀번호로 되돌리기 — 공통 비밀번호로 로그인해 보고 통했을 때만 줄을 지운다 · 거부되면 줄도 계정도 그대로다(그 거부로 공통 계정을 멈추지 않는다) · 다시 시도하지 않는다', async () => {
  const acc = acct(); const a = await add(acc); const w = await add(acc); split(a, acc, 'Own#Line-1'); seen = [];
  const dry = await SVC.useSharedPassword({ serverId: a, expectAddr: addrOf(raw(a)), dryRun: true }); assert.equal(dry.ok, true); assert.deepEqual(seen, [], '판정만 할 때는 접속하지 않는다');
  let r = await SVC.useSharedPassword({ serverId: a, expectAddr: addrOf(raw(a)), by: 'own' }); assert.deepEqual([r.ok, r.code, r.test.ok, r.test.kind], [false, 'test-failed', false, 'auth-rejected']); assert.match(r.reason, /^공통 비밀번호로 확인하지 못해 이 서버만의 비밀번호를 그대로 두었습니다 — /);
  assert.deepEqual(seen, ['monitor 공통'], '한 번만'); assert.equal(auth(a), '전용 Own#Line-1'); assert.equal(stopped(acc), false); assert.equal(auth(w), `공통 ${SHARED}`); assert.ok(!JSON.stringify(r).includes('#'));
  box.set(raw(a).host, SHARED); seen = []; r = await SVC.useSharedPassword({ serverId: a, expectAddr: addrOf(raw(a)), by: 'own' }); assert.deepEqual(r, { ok: true, test: { ok: true, kind: r.test.kind } }); assert.deepEqual(seen, ['monitor 공통']); assert.equal(raw(a).split, undefined); assert.equal(auth(a), `공통 ${SHARED}`);
  assert.equal((await SVC.useSharedPassword({ serverId: a, expectAddr: addrOf(raw(a)) })).code, 'not-split');
});

test('전용 계정을 일부 기능에만 쓰는 서버(키볼트) — 줄이 물려받은 쪽에 걸려 있어도 되돌린다: 보내는 것은 그 계정의 공통 비밀번호이고, 전용 계정과 그 기능은 그대로다', async () => {
  const acc = acct(); const a = await add(null); const a1 = ST.setAssign('vcA', 'all', { account: acc.id }); assert.equal(a1.ok, true, JSON.stringify(a1)); const s0 = raw(a); const own = BM.setBmServerOwn(a, { username: 'svc', password: 'Own#Svc-1', features: ['server-cmd'] }, { expectAddr: addrOf(s0) }); assert.equal(own.ok, true, JSON.stringify(own));
  const s1 = raw(a); const ap = BM.setBmServersInherit([{ id: a, expectAddr: addrOf(s1), expectKey: BM.inheritKeyOf(s1) }], { by: 'own' }); assert.equal(ap.done?.length, 1, JSON.stringify(ap)); split(a, acc, 'Own#Line-9'); assert.equal(auth(a), '전용 Own#Line-9', '전제 — 물려받은 쪽이 이 서버만의 비밀번호로 붙는다');
  box.set(raw(a).host, SHARED); seen = []; const r = await SVC.useSharedPassword({ serverId: a, expectAddr: addrOf(raw(a)), by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(seen, ['monitor 공통']); assert.equal(auth(a), `공통 ${SHARED}`); assert.deepEqual([raw(a).username, raw(a).ownFeatures], ['svc', ['server-cmd']]);
});

test('되돌리기 거절 — 없는 서버 · 화면에서 본 접속처가 없음/다름 · 엣지 담당 · 쓰이지 않는 줄 · 바꾸는 중: 접속하지 않고 까닭을 말한다', async () => {
  const acc = acct(); const a = await add(acc); split(a, acc, 'Own#Line-2'); const at = addrOf(raw(a)); seen = []; const code = async (o) => { const r = await SVC.useSharedPassword(o); assert.equal(r.ok, false); assert.ok(r.reason && !r.reason.includes('`')); return `${r.status} ${r.code}`; };
  assert.equal(await code({ serverId: 'none', expectAddr: at }), '404 not-found'); assert.equal(await code({ serverId: a }), '400 need-addr'); assert.equal(await code({ serverId: a, expectAddr: '10.9.9.9:22|root' }), '409 moved');
  const free = await holdServers([{ key: `bm:${a}`, host: raw(a).host, port: raw(a).port, channel: 'ssh' }]); assert.equal(await code({ serverId: a, expectAddr: at, dryRun: true }), '409 busy'); free();
  const other = acct(); assert.equal(BM.setBmServerCredRef(a, other.id, { expectAddr: at }).ok, true); assert.equal(await code({ serverId: a, expectAddr: at }), '409 not-split', '다른 계정을 골랐으면 그 줄은 쓰이지 않는다'); assert.equal(raw(a).split.password, 'Own#Line-2', '원래 계정을 다시 고르면 쓴다'); assert.equal(BM.setBmServerCredRef(a, acc.id, { expectAddr: at }).ok, true); assert.equal(auth(a), '전용 Own#Line-2');
  assert.equal(BM.saveBmServer({ ...raw(a), split: undefined, password: '', agent: 'edge-a' }).ok, true); assert.equal(await code({ serverId: a, expectAddr: addrOf(raw(a)) }), '409 edge-delegated'); assert.deepEqual(seen, []);
});

test('확인하는 사이 줄이 새 값으로 바뀌었거나 묶음이 시작되면 지우지 않는다', async () => {
  const acc = acct(); const a = await add(acc); split(a, acc, 'Own#Line-3', false); during = () => { split(a, acc, 'Own#Line-4', false); }; let r = await SVC.useSharedPassword({ serverId: a, expectAddr: addrOf(raw(a)) }); assert.equal(r.ok, false); assert.equal(raw(a).split.password, 'Own#Line-4');
  let free = null; during = async () => { free = await holdServers([{ key: `bm:${a}`, host: raw(a).host, port: raw(a).port, channel: 'ssh' }]); }; r = await SVC.useSharedPassword({ serverId: a, expectAddr: addrOf(raw(a)) }); free(); assert.equal(r.code, 'busy'); assert.equal(raw(a).split.password, 'Own#Line-4');
});

test('로그인하는 사이에 나뉜 서버 — 접속 시험 · 설치된 키 읽기 · 스토리지 수집의 거부가 공통 계정을 멈추지 않는다(대조: 나뉘지 않았으면 멈춘다)', async () => {
  for (const [label, call] of [['접속 시험', (id) => SVC.testSavedServer({ serverId: id, by: 'own' })], ['설치된 키 읽기', (id) => SVC.readInstalledKeys({ serverId: id, by: 'own' })], ['수집', () => POLL.bmCollectNow('manual')]]) {
    for (const cut of [true, false]) {
      for (const s of BM.listBmServersRaw()) if (s.enabled) BM.saveBmServer({ id: s.id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, enabled: false });
      const acc = acct(); const a = await add(acc); seen = []; during = () => { if (cut) split(a, acc, 'Own#During-1'); else box.set(raw(a).host, 'Changed#Outside-1'); }; await quiet(() => call(a)); assert.deepEqual(seen, ['monitor 공통'], label); assert.equal(stopped(acc), !cut, `${label} · ${cut ? '나뉨' : '대조'}`); assert.equal(auth(a), cut ? '전용 Own#During-1' : 'account-stopped');
    }
  }
});

test('화면 — 서버마다 split(own · missing · 빈 글자)과 계정마다 splitN · 안내가 권하는 ‘계정을 다시 고르기’ 는 이 서버만의 비밀번호로 확인하고 계정을 멈추지 않는다 · 값은 싣지 않는다', async () => {
  const acc = acct({ features: ['bm-usage'] }); const a = await add(acc); const b = await add(acc); const c = await add(acc); split(a, acc, 'Own#View-1'); split(c, acc, 'Own#View-2');
  assert.equal(BM.saveBmServer({ ...raw(c), split: undefined, password: '', port: raw(c).port + 1 }).ok, true); assert.equal(BM.setBmServerCredRef(c, acc.id, { expectAddr: addrOf(raw(c)) }).ok, true);
  const v = await SVC.buildView(); const of = (id) => v.servers.find((s) => s.id === id); assert.deepEqual([of(a).split, of(b).split, of(c).split], ['own', '', 'missing']); assert.equal(v.accounts.find((x) => x.id === acc.id).splitN, 2); assert.ok(!JSON.stringify(v).includes('Own#View'));
  assert.equal(REFS.resolveOsAuth(raw(c), { feature: 'bm-usage' }).code, 'split-missing'); assert.equal(auth(c), 'account-feature', '계정의 기능 제한이 먼저다'); seen = []; const r = await SVC.chooseServerAccount({ serverId: a, accountId: acc.id, expectAddr: addrOf(raw(a)), by: 'own' }); assert.equal(r.test?.ok ?? r.ok, true, JSON.stringify(r)); assert.deepEqual(seen, ['monitor 전용']); assert.equal(stopped(acc), false);
  assert.equal((await SVC.verifyAccount({ accountId: acc.id, serverId: a })).code, 'own-password', '공통 비밀번호의 확인에는 공통 비밀번호로 붙는 서버를 고른다'); assert.deepEqual(seen, ['monitor 전용']);
});

test('라우트 — 설정 소유자 + OTP · 거절할 수 있는 것은 OTP 를 쓰기 전에 · 응답 {ok, test} / {ok:false, code, reason, test} · 감사에 값이 없다', async (t) => {
  const express = (await import('express')).default; const { api: router } = await import('../src/routes/api.js'); const app = express(); app.use(express.json()); app.use((q, _r, next) => { q.user = { username: q.headers['x-u'], role: 'admin', scope: null }; next(); }); app.use('/api', router); const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); t.after(() => srv.close());
  const post = async (u, id, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/settings/ssh-access/servers/${id}/shared-password`, { method: 'POST', headers: { 'x-u': u, 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { s: r.status, j: await r.json() }; }; const base = Math.floor(Date.now() / 30_000); let k = -2; const otp = () => { k += 1; return generateToken(SECRET, { counter: base + k }); };
  const acc = acct(); const a = await add(acc); split(a, acc, 'Own#Route-1'); const at = addrOf(raw(a)); seen = [];
  for (const x of [at, 'x']) assert.equal((await post('adm', a, { expectAddr: x })).s, 403, '소유자가 아니면 까닭도 알려 주지 않는다'); assert.equal((await post('own', a, { expectAddr: 'x' })).j.code, 'moved', 'OTP 없이도 까닭을 말한다'); let r = await post('own', a, { expectAddr: at }); assert.ok(r.s >= 400 && r.s < 500 && r.j.ok !== true, JSON.stringify(r)); assert.deepEqual(seen, [], 'OTP 가 없으면 접속하지 않는다');
  r = await post('own', a, { expectAddr: at, otp: otp() }); assert.equal(r.s, 409); assert.deepEqual(Object.keys(r.j).filter((x) => ['ok', 'code', 'reason', 'test'].includes(x)).sort(), ['code', 'ok', 'reason', 'test']); assert.equal(raw(a).split.password, 'Own#Route-1');
  box.set(raw(a).host, SHARED); r = await post('own', a, { expectAddr: at, otp: otp() }); assert.equal(r.s, 200, JSON.stringify(r)); assert.equal(r.j.ok, true); assert.equal(r.j.test.ok, true); assert.equal(raw(a).split, undefined);
  const log = fs.readdirSync(DIR).filter((f) => f.startsWith('audit')).map((f) => { try { return fs.readFileSync(path.join(DIR, f), 'latin1'); } catch { return ''; } }).join('\n'); assert.match(log, /ssh-access\.server\.shared-password/); for (const x of ['Own#Route-1', SHARED]) assert.ok(!log.includes(x));
});

// 키볼트 단계 2 — 장비 어댑터가 지키는 것(단계 2 점검에서 재현된 결함의 회귀 시험).
//   D1 확인 로그인은 비밀번호를 한 번만 보낸다(iDRAC · OME · SAN) · D2 통한 값은 정지를 푼다 · D3 못 연 암호문은 남는다 · D4 다른 키면 새 비밀번호를 적지 않는다 ·
//   D5 확인하지 못한 토큰을 ‘로그인은 됐다’ 고 하지 않는다 · D6 계정 이름의 대소문자(Windows 만 무시). 실제 장비에는 붙지 않는다(127.0.0.0/8 의 가짜 장비).
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvdev-'));
Object.assign(process.env, { CONFIG_DIR: DIR, DATA_SOURCE: 'live', SSRF_ALLOW_LOOPBACK: 'true', TLS_PEER_POLICY: 'observe', SSH_HOSTKEY_POLICY: 'observe' }); delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const REG = await import('../src/idrac/registry.js'); const POLL = await import('../src/idrac/poller.js'); const RF = await import('../src/idrac/redfish.js'); const CVP = await import('../src/cvp/registry.js'); const SAN = await import('../src/sanswitch/registry.js');
const X = await import('../src/keyvault/adapters/idrac.js'); const N = await import('../src/keyvault/adapters/network.js'); const { sameUser } = await import('../src/keyvault/ops.js'); X._setPokeForTest(() => {});
const listen = async (srv, at = '0.0.0.0') => { await new Promise((ok) => srv.listen(0, at, ok)); test.after(() => { srv.closeAllConnections?.(); srv.close(); }); return srv.address().port; };

/** 가짜 Redfish — 비밀번호가 실린 요청만 방식과 함께 센다. offer = 인증 없는 요청에 알려 주는 방식 · session = 세션 주소의 답(0 = 받아들임/거부 · 그 밖은 그 상태 코드) · status = 비밀번호를 실은 요청의 답 */
const H = { seen: [], ok: () => false, offer: 'Basic realm="r"', session: 404, status: 0, probes: 0 };
const PORT = await listen(http.createServer((q, r) => {
  const send = (s, b, hd = {}) => { r.writeHead(s, { 'content-type': 'application/json', ...hd }); r.end(JSON.stringify(b)); }; const auth = q.headers.authorization || '';
  const no = () => send(401, { error: {} }, H.offer ? { 'www-authenticate': H.offer } : {});
  if (q.method === 'POST' && q.url === '/redfish/v1/SessionService/Sessions') { let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => { if (H.session) { if (H.session !== 404) H.seen.push('세션'); return send(H.session, {}); } H.seen.push('세션'); const j = JSON.parse(b); if (H.ok(j.UserName, j.Password)) return send(201, {}, { 'x-auth-token': 'T1', location: '/redfish/v1/SessionService/Sessions/1' }); return send(401, {}); }); return undefined; }
  if (q.method === 'DELETE') return send(200, {});
  if (q.headers['x-auth-token'] !== 'T1') {
    if (!auth) { H.probes += 1; return no(); }
    H.seen.push(auth.split(' ')[0]); if (H.status) return send(H.status, {});
    if (auth.startsWith('Digest ')) { if (!H.ok(/username="([^"]*)"/.exec(auth)[1], null)) return no(); } else { const [u, ...p] = Buffer.from(auth.slice(6), 'base64').toString('utf8').split(':'); if (!H.ok(u, p.join(':'))) return no(); }
  }
  if (q.url === '/redfish/v1/Chassis') return send(200, { Members: [{ '@odata.id': '/redfish/v1/Chassis/1' }] });
  if (q.url === '/redfish/v1/Chassis/1/Power') return send(200, { PowerControl: [{ PowerConsumedWatts: 210 }] });
  return send(404, {});
}));
let n = 0; const dev = (o = {}) => { n += 1; const r = REG.addServer({ id: `d${n}`, name: `d${n}`, host: `http://127.0.4.${n}:${PORT}`, username: 'root', password: 'Old#1', ...o }); assert.equal(r.ok, true, r.reason); return `d${n}`; };
const expectOf = async (ad, ref) => (await ad.rows({ now: Date.now() })).find((r) => r.ref === ref);
const save = async (id, password, username = 'root') => X.saveOwn({ id, expectAddr: (await expectOf(X, `idrac:${id}`)).expectAddr, input: { username, password } });
const fresh = (o = {}) => { Object.assign(H, { seen: [], ok: () => false, offer: 'Basic realm="r"', session: 404, status: 0, probes: 0 }, o); };

test('D1 iDRAC — 틀린 비밀번호로 확인해도 장비가 받는 비밀번호는 한 번이다(장비가 알려 주는 방식마다)', async () => {
  const DIG = 'Digest realm="r", nonce="abc", qop="auth", algorithm=MD5';
  for (const [what, o, want] of [['Basic 을 알려 줌', {}, ['Basic']], ['Digest 만 알려 줌', { offer: DIG }, ['Digest']], ['둘 다 — 주기 수집이 먼저 쓰는 Basic', { offer: `${DIG}, Basic realm="r"` }, ['Basic']], ['아무것도 알려 주지 않음 — 세션', { offer: '', session: 0 }, ['세션']], ['세션이 400 으로 거절', { offer: '', session: 400 }, ['세션']], ['세션 주소가 없는 옛 판 — Basic', { offer: '', session: 404 }, ['Basic']], ['세션 주소가 없음(405)', { offer: '', session: 405 }, ['세션', 'Basic']]]) {
    const id = dev(); fresh(o); const r = await save(id, 'Wrong#9'); assert.deepEqual([r.code, r.verified?.kind], ['verify-failed', 'auth-rejected'], what); assert.deepEqual(H.seen, want, what); assert.equal(REG.loadRegistryShared().find((s) => s.id === id).password, 'Old#1');
  }
  // 바쁨은 거부가 아니다 — 그래도 한 번만 · 403 도 한 번만
  for (const [o, kind] of [[{ status: 503 }, 'connect'], [{ offer: '', session: 503 }, 'connect'], [{ status: 429 }, 'connect'], [{ status: 403 }, 'auth-rejected']]) { const id = dev(); fresh(o); const r = await save(id, 'Wrong#9'); assert.deepEqual([r.verified?.kind, H.seen.length], [kind, 1], JSON.stringify(o)); }
});

test('D1b iDRAC — 맞는 비밀번호는 저장되고, 뒤따르는 읽기는 통한 방식으로 · 전에 통한 방식을 알면 묻지 않고 그 방식으로 한 번', async () => {
  for (const [o, first] of [[{}, 'Basic'], [{ offer: 'Digest realm="r", nonce="abc", qop="auth", algorithm=MD5' }, 'Digest'], [{ offer: '', session: 0 }, '세션']]) {
    const id = dev(); fresh({ ...o, ok: (u, p) => u === 'root' && (p === null || p === 'New#2') }); const r = await save(id, 'New#2'); assert.deepEqual([r.ok, r.verified?.ok, REG.loadRegistryShared().find((s) => s.id === id).password], [true, true, 'New#2'], first);
    assert.equal(H.seen[0], first); if (first === '세션') assert.equal(H.seen.length, 1, '토큰으로 읽는다 — 비밀번호를 다시 보내지 않는다'); else assert.ok(H.seen.every((x) => x === first), H.seen.join());
    // 같은 장비에 다른 계정 — 방식을 이미 안다(인증 없는 확인 요청이 없다)
    Object.assign(H, { seen: [], probes: 0 }); const bad = await save(id, 'Wrong#9', 'svc'); if (first === 'Digest') { assert.equal(bad.ok, false); assert.equal(H.seen.length, 1); } else assert.deepEqual([bad.verified?.kind, H.seen, H.probes], ['auth-rejected', [first], 0], first);
  }
  // 주기 수집의 차례는 그대로다 — Basic 이 막힌 장비를 세션으로 읽는다
  fresh({ offer: '', session: 0, ok: (u, p) => p === 'Poll#1' }); const e = { host: `http://127.0.4.200:${PORT}`, username: 'root', password: 'Poll#1' }; const real = H.ok; H.ok = (u, p) => real(u, p); assert.equal((await RF.fetchPower(e)).watts, 210);
});

test('D1c OME · SAN — 거부되면 다른 방식으로 다시 보내지 않는다', async () => {
  const seen = []; let st = 401; const port = await listen(http.createServer((q, r) => { q.resume(); q.on('end', () => { if (q.method === 'POST') seen.push('세션'); else if (q.headers.authorization) seen.push('Basic'); r.writeHead(st, { 'content-type': 'application/json' }); r.end('{}'); }); }));
  const id = dev({ type: 'ome', host: `http://127.0.4.250:${port}`, username: 'admin' });
  for (const [code, kind, want] of [[401, 'auth-rejected', ['세션']], [400, 'auth-rejected', ['세션']], [503, 'connect', ['세션']], [404, null, ['세션', 'Basic']]]) { st = code; seen.length = 0; const r = await save(id, 'Wrong#9', 'admin'); assert.equal(r.code, 'verify-failed'); if (kind) assert.equal(r.verified.kind, kind, `${code}`); assert.deepEqual(seen.slice(0, 2), want, `${code}`); if (code !== 404) assert.equal(seen.length, 1); }
  // SAN — password 와 keyboard-interactive 를 함께 내미는 스위치
  const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } }).privateKey; const got = []; const both = ['password', 'keyboard-interactive'];
  const srv = new ssh2.Server({ hostKeys: [key] }, (c) => { c.on('error', () => {}); c.on('authentication', (x) => { if (x.method === 'password') { got.push('password'); return x.reject(both); } if (x.method === 'keyboard-interactive') return x.prompt([{ prompt: 'Password:', echo: false }], () => { got.push('k-i'); x.reject(both); }); return x.reject(both); }); });
  const sp = await listen(srv, '127.0.0.1'); const sid = SAN.saveDevice({ type: 'brocade', name: 'sw1', host: '127.0.0.1', sshPort: sp, username: 'monuser', password: 'Old#1', collectMethod: 'ssh' }).id;
  const r = await N.saveOwn({ id: `san.${sid}`, expectAddr: (await expectOf(N, `network:san.${sid}`)).expectAddr, input: { username: 'monuser', password: 'Wrong#9' } }); assert.deepEqual([r.code, r.verified?.kind, got.length], ['verify-failed', 'auth-rejected', 1], got.join());
});

test('D2 같은 비밀번호로 멈춰 있던 장비 — 확인이 통한 저장이 정지를 풀고, 풀지 못했으면 ‘거부’ 가 아니라 ‘멈춤’ 이다', async () => {
  const id = dev(); fresh(); await POLL.pollNow(); const row = () => expectOf(X, `idrac:${id}`); assert.equal((await row()).state, 'rejected');
  H.ok = (u, p) => p === 'Old#1'; const r = await save(id, 'Old#1'); assert.equal(r.ok, true, r.reason); assert.equal((await row()).state, 'ok', '정지가 풀렸다'); H.seen.length = 0; await POLL.pollNow(); assert.ok(H.seen.length > 0, '다음 주기가 그 장비에 붙는다');
});

test('D3 못 연 암호문은 남는다 — CVP · SAN 등록부의 다른 항목을 고쳐도 · 접속처나 계정을 바꾸면 버린다', () => {
  for (const [file, key, field, mk, list, edit] of [
    ['cvp-servers.json', 'servers', 'token', (i) => CVP.saveServer({ name: `c${i}`, host: `10.9.1.${i}`, authMode: 'token', token: `tok-${i}-secret` }).id, CVP, (o) => CVP.saveServer(o)],
    ['sanswitch-devices.json', 'devices', 'password', (i) => SAN.saveDevice({ type: 'brocade', name: `s${i}`, host: `10.9.2.${i}`, username: 'mon', password: `San#${i}` }).id, SAN, (o) => SAN.saveDevice(o)]]) {
    list._resetForTest(); fs.rmSync(path.join(DIR, file), { force: true }); const [a, b, c] = [1, 2, 3].map(mk); const f = path.join(DIR, file); const read = () => JSON.parse(fs.readFileSync(f, 'utf8'))[key];
    const j = JSON.parse(fs.readFileSync(f, 'utf8')); for (const x of j[key]) if (x.id !== c) x[field] = `${x[field].slice(0, -6)}AAAAAA`; const was = Object.fromEntries(j[key].map((x) => [x.id, x[field]])); fs.writeFileSync(f, JSON.stringify(j)); list._resetForTest();
    const at = (id) => read().find((x) => x.id === id); const full = (id) => { const { token, password, ...o } = structuredClone(at(id)); void token; void password; return o; };
    edit({ ...full(c), note: '메모만 고침' }); assert.deepEqual([at(a)[field], at(b)[field]], [was[a], was[b]], `${file}: 다른 항목의 암호문이 그대로`);
    edit({ ...full(a), host: '10.9.9.9', [field]: 'new-secret-1' }); assert.notEqual(at(a)[field], was[a], `${file}: 접속처를 바꾼 항목은 새 값`); assert.equal(at(a).host.replace(/^https?:\/\//, ''), '10.9.9.9'); assert.equal(at(b)[field], was[b]);
  }
});

test('D4 다른 키로 도는 동안에는 새 비밀번호를 적지 않는다 — 등록부의 봉인 값이 하나도 열리지 않으면 거절하고 파일은 그대로다', async () => {
  const f = path.join(DIR, 'sanswitch-devices.json'); SAN._resetForTest(); fs.rmSync(f, { force: true }); const ids = [1, 2, 3].map((i) => SAN.saveDevice({ type: 'brocade', name: `k${i}`, host: `10.9.3.${i}`, username: 'mon', password: `San#${i}` }).id);
  const j = JSON.parse(fs.readFileSync(f, 'utf8')); for (const x of j.devices) x.password = `${x.password.slice(0, -6)}BBBBBB`; fs.writeFileSync(f, JSON.stringify(j)); SAN._resetForTest(); N._resetForTest(); const text = fs.readFileSync(f, 'utf8');
  const r = await N.saveOwn({ id: `san.${ids[0]}`, expectAddr: (await expectOf(N, `network:san.${ids[0]}`)).expectAddr, input: { username: 'mon', password: 'New#9' }, verify: false }); assert.deepEqual([r.ok, r.code, r.status], [false, 'key-changed', 503]); assert.equal(fs.readFileSync(f, 'utf8'), text);
});

test('D5 CVP 토큰 — 한 번도 통하지 않았으면 ‘로그인은 됐다’ 고 하지 않는다', async () => {
  let st = 503; const port = await listen(http.createServer((q, r) => { r.writeHead(st, { 'content-type': 'application/json' }); r.end('{}'); })); CVP._resetForTest(); fs.rmSync(path.join(DIR, 'cvp-servers.json'), { force: true });
  const id = CVP.saveServer({ name: 't1', host: `http://127.0.0.1:${port}`, authMode: 'token', token: 'tok-old-1' }).id; const go = async () => N.saveOwn({ id: `cvp.${id}`, expectAddr: (await expectOf(N, `network:cvp.${id}`)).expectAddr, input: { auth: 'token', token: 'tok-new-9' } });
  let r = await go(); assert.deepEqual([r.code, r.verified?.kind], ['verify-failed', 'connect']); assert.doesNotMatch(r.reason, /로그인은 됐/); assert.match(r.reason, /확인하지 못했습니다/); st = 401; r = await go(); assert.equal(r.verified?.kind, 'auth-rejected');
});

test('D6 계정 이름의 대소문자 — Windows 만 같은 계정으로 본다(다른 이름에 옛 비밀번호를 붙이지 않는다)', async () => {
  assert.deepEqual([sameUser('Admin', 'admin', 'windows'), sameUser('Admin', 'admin', 'linux'), sameUser('Admin', 'admin'), sameUser(' root ', 'root', 'linux')], [true, false, false, true]);
  const id = dev(); fresh({ ok: () => true }); const r = await save(id, undefined, 'Root'); assert.deepEqual([r.ok, r.code], [false, 'need-secret'], '저장된 비밀번호를 ‘Root’ 의 것으로 쓰지 않는다'); assert.equal(H.seen.length, 0);
});

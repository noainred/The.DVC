/**
 * 랙 실장도 77회차 S 축 ① — 비밀번호를 **실제로 보냈는가**(R77S-5 · R77S-7 = R77W-2 · R77S-8).
 *  확인이 답 없이 끝났을 때 '닿지 못함(보낸 것 없음 — 다시 봐도 된다)' 과 '보냈는데 답이 없음(몇 번만 다시 본다)' 을 통로가 알려 준 것으로 가른다.
 *  수신기는 진짜(TLS · SSH · WinRM 루프백)이고 장비만 가짜다 — 받은 비밀번호 수를 수신기가 센다. `util/sentDispatcher.js` 가 기대는 undici 의 처리기 모양도 여기서 지킨다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import https from 'node:https';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import ssh2 from 'ssh2';

Object.assign(process.env, { SSRF_ALLOW_LOOPBACK: 'true', VC_TLS_REJECT_UNAUTHORIZED: 'false', WINRM_TLS_VERIFY: 'false', TLS_PEER_POLICY: 'observe', SSH_HOSTKEY_POLICY: 'observe', PEER_TRUST_SSH: 'observe', IDRAC_TIMEOUT_MS: '1500', DATA_SOURCE: 'live' });
const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'rvI-tls'); const TLS = { key: fs.readFileSync(path.join(FX, 'self-a.key')), cert: fs.readFileSync(path.join(FX, 'self-a.crt')) };
const open = []; const up = (srv) => new Promise((ok) => { srv.on('connection', (c) => { open.push(c); c.on('error', () => {}); }); srv.listen(0, '127.0.0.1', () => { open.push(srv); ok(srv.address().port); }); });
const dead = await new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
/** 진짜 TLS 수신기 하나 — mode 로 행동을 바꾼다. got = 받은 요청 가운데 비밀번호가 실린 수. */
let mode = 'ok'; let got = 0; let conns = 0; let ntlm3 = 0;
const answer = (q, r) => { let b = ''; q.on('data', (x) => { b += x; }); q.on('end', () => {
  { const nt = /^(?:Negotiate|NTLM) (\S+)/i.exec(String(q.headers.authorization || '')); if (nt && Buffer.from(nt[1], 'base64').readUInt32LE(8) === 3) ntlm3 += 1; }
  const pw = !!q.headers.authorization || /<(?:Login|ValidateCredentialsInGuest) /.test(b); if (pw) got += 1;
  if (mode === '503') { r.statusCode = 503; return r.end('Service Unavailable'); }
  if (mode === 'cut' && pw) return q.socket.destroy(); if (mode === 'neg-cut') return q.socket.destroy(); if (mode === 'mute' && pw) return undefined; if (mode === 'neg-mute') return undefined;
  if (b.includes('<RetrieveServiceContent')) { if (mode === 'then-gone') { r.setHeader('connection', 'close'); once.close(); } return r.end('<e:Envelope><e:Body><RetrieveServiceContentResponse><returnval><rootFolder type="Folder">ha</rootFolder><propertyCollector type="PropertyCollector">pc</propertyCollector><sessionManager type="SessionManager">sm</sessionManager></returnval></RetrieveServiceContentResponse></e:Body></e:Envelope>'); }
  r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify(q.url.endsWith('/Accounts') ? { Members: [{ '@odata.id': '/redfish/v1/AccountService/Accounts/2' }] } : { UserName: 'root', Enabled: true })); }); };
const web = https.createServer(TLS, answer); const once = https.createServer(TLS, answer);   // once = 첫 답 뒤 닫는 수신기(다시 못 붙음)
web.keepAliveTimeout = 60_000; web.on('secureConnection', () => { conns += 1; });
const P = await up(web); const Ponce = await up(once); const mute = await up(net.createServer(() => {})); const cutTls = await up(net.createServer((c) => { c.once('data', () => c.destroy()); }));
const dir = process.env.CONFIG_DIR; fs.writeFileSync(path.join(dir, 'vcenters.json'), JSON.stringify({ vcenters: [['dead', dead], ['up', P], ['cut', cutTls], ['mute', mute]].map(([id, p]) => ({ id, name: id, host: `https://127.0.0.1:${p}`, username: 'svc', password: 'vc-pw', timeoutMs: 1500 })) }));
const { Agent } = await import('undici'); const { sentDispatcher } = await import('../src/util/sentDispatcher.js'); const { bmcFetch } = await import('../src/idrac/redfish.js');
const { verifyTarget } = await import('../src/pwrotate/engine.js'); const { runBatch } = await import('../src/pwrotate/exec.js');
const { createIdracChannel } = await import('../src/pwrotate/chIdrac.js'); const { createSshChannel } = await import('../src/pwrotate/chSsh.js'); const { createGuestChannel } = await import('../src/pwrotate/chGuest.js');
const { createWinrmChannel } = await import('../src/pwrotate/chWinrm.js'); const { fakeWinrm } = await import('./_fakeWinrm.js'); const { WinrmError } = await import('../src/winrm/client.js'); const PT = await import('../src/security/peerTrust.js');
try { PT.setPeerPolicy?.('ssh', 'observe', { by: 't' }); } catch { /* env 로 정했다 */ }
after(() => { for (const x of open) { try { x.destroy ? x.destroy() : x.close(); } catch { /* 이미 닫힘 */ } } web.closeAllConnections?.(); });

const say = (r) => r.accounts.map((a) => a.login); const one = (account = 'root') => ({ verify: [{ account, value: 'NEW', direct: true }], via: { account, value: 'NEW' } });
const idrac = (port, o = {}) => verifyTarget(createIdracChannel(), { key: 'idrac:x', family: 'device', host: `https://127.0.0.1:${port}`, ...one() }, o);

test('undici — 요청이 연결에 실릴 때만 알린다: 새 연결 · 다시 쓴 연결 · 받고 끊음은 1, 연결이 맺어지지 않은 네 경우는 0', { timeout: 60_000 }, async () => {
  const go = async (port, ms = 5000) => { let sent = 0; const n = got; const c = conns; let out; try { const r = await bmcFetch(`https://127.0.0.1:${port}/redfish/v1/AccountService/Accounts`, { signal: AbortSignal.timeout(ms), headers: { Authorization: 'Basic eA==' }, onSent: () => { sent += 1; } }); await r.json(); out = 'ok'; } catch { out = 'x'; } return { sent, got: got - n, conns: conns - c, out }; };
  mode = 'ok'; assert.deepEqual(await go(P), { sent: 1, got: 1, conns: 1, out: 'ok' });
  await new Promise((r) => { setTimeout(r, 50); }); assert.deepEqual(await go(P), { sent: 1, got: 1, conns: 0, out: 'ok' }, '다시 쓴 연결에서 알리지 않는다');   // 앞 연결이 놓인 뒤
  mode = 'cut'; for (let i = 0; i < 2; i += 1) { const r = await go(P); assert.equal(r.out, 'x'); assert.ok(r.sent >= 1 && r.got >= 1, JSON.stringify(r)); }
  for (const [n, p] of [['연결 거부', dead], ['TLS 중 끊음', cutTls]]) assert.deepEqual(await go(p), { sent: 0, got: 0, conns: 0, out: 'x' }, n);
  assert.deepEqual(await go(mute, 700), { sent: 0, got: 0, conns: 0, out: 'x' }, 'TLS 무응답(시한이 먼저)');
});

test('undici — 시한이 지난 뒤 늦게 맺어진 연결은 보낸 것이 아니다', { timeout: 60_000 }, async () => {
  mode = 'ok'; const late = await up(net.createServer((c) => { setTimeout(() => { const u = net.connect(P, '127.0.0.1'); u.on('error', () => {}); c.on('close', () => u.destroy()); c.pipe(u); u.pipe(c); }, 600); }));
  let sent = 0; const n = got; const base = new Agent({ connect: { rejectUnauthorized: false } });
  await assert.rejects(fetch(`https://127.0.0.1:${late}/x`, { dispatcher: sentDispatcher(base, () => { sent += 1; }), signal: AbortSignal.timeout(250), headers: { Authorization: 'x' } }));
  await new Promise((r) => { setTimeout(r, 900); }); assert.deepEqual([sent, got - n], [0, 0]); await base.destroy();
});

test('iDRAC — 받고 끊음 · 받고 답 없음은 timeout, 닿지 못한 세 경우는 unreachable, 거부 · 맞음은 그대로', { timeout: 60_000 }, async () => {
  mode = 'cut'; let n = got; assert.deepEqual(say(await idrac(P)), ['timeout']); assert.ok(got > n);
  mode = 'mute'; n = got; assert.deepEqual(say(await idrac(P, { signal: AbortSignal.timeout(500) })), ['timeout']); assert.equal(got, n + 1);
  mode = 'ok'; n = got; for (const p of [dead, cutTls, mute]) assert.deepEqual(say(await idrac(p, { signal: AbortSignal.timeout(900) })), ['unreachable'], String(p)); assert.equal(got, n);
  assert.deepEqual(say(await idrac(P)), ['ok']);
});

test('ESXi — Login 을 받고 끊으면 timeout, 그 앞(연결 거부 · 503 · 다시 못 붙음)에서 끝나면 unreachable', { timeout: 60_000 }, async () => {
  const go = async (port, m) => { mode = m; const n = got; const r = await runBatch({ mode: 'verify', targets: [{ key: 'esxi:x', channel: 'esxi', family: 'device', host: `127.0.0.1:${port}`, vcenterId: 'up', moref: 'host-1', verify: [{ account: 'root', value: 'NEW', direct: false }], via: { account: 'root', value: 'NEW' } }] }); return [say(r[0]), got - n > 0]; };
  assert.deepEqual(await go(P, 'cut'), [['timeout'], true]); assert.deepEqual(await go(dead, 'ok'), [['unreachable'], false]);
  assert.deepEqual(await go(Ponce, 'then-gone'), [['unreachable'], false]); assert.equal((await go(P, '503'))[0][0], 'unreachable');
});

test('VM — vCenter 가 내려가 있으면(연결 거부 · 끊음 · 503 · 무응답) 게스트에 보낸 것이 없다 → unreachable', { timeout: 60_000 }, async () => {
  mode = '503'; const n = got; const v = (id) => ({ key: `vm:${id}`, channel: 'guest', family: 'linux', vcenterId: id, moref: 'vm-1', ...one() });
  const rs = await Promise.all(['dead', 'cut', 'up', 'mute'].map((id) => runBatch({ mode: 'verify', targets: [v(id)] }))); assert.deepEqual(rs.map((r) => say(r[0])), [['unreachable'], ['unreachable'], ['unreachable'], ['unreachable']]);
  assert.ok(got - n <= 1, 'vCenter 자신의 로그인 말고는 비밀번호가 나가지 않는다');
});

test('VM — vCenter 까지는 들어갔고 게스트 확인을 보낸 뒤 끊기면 값이 나간 것이라 판정 못 함(error)으로 남고, 보내기 전에 끊기면 unreachable', async () => {
  const go = async (sent) => { const calls = []; const c = { sc: { guestOperationsManager: 'gom' }, retrieveObjectProps: async () => [{ props: { processManager: 'pm', fileManager: 'fm', authManager: 'am' } }], callRaw: async (x, o) => { calls.push(/^<(\w+)/.exec(x)[1]); if (sent) o?.onSent?.(); throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }); } }; const r = await verifyTarget(createGuestChannel({ clientFor: async () => ({ c }) }), { key: 'vm:x', family: 'linux', vcenterId: 'v', moref: 'vm-1', ...one() }); return [say(r)[0], calls.join()]; };
  assert.deepEqual([await go(true), await go(false)], [['error', 'ValidateCredentialsInGuest'], ['unreachable', 'ValidateCredentialsInGuest']]);
});

test('게스트 — 값이 게스트에 닿지 못한 vCenter 의 답(VM 꺼짐 · Tools 없음)은 unreachable · 값을 보내기 전 조회가 시한에 끊겨도 unreachable · 보낸 뒤 시한은 timeout', { timeout: 60_000 }, async () => {
  const ch = (f) => createGuestChannel({ clientFor: async () => ({ c: {}, managers: {} }), _api: { validateGuestCreds: f, guestManagers: async () => ({}) }, tells: true }); const t = { key: 'vm:x', family: 'linux', vcenterId: 'v', moref: 'vm-1', ...one() };
  for (const fault of ['InvalidPowerState', 'InvalidState', 'GuestOperationsUnavailable']) assert.deepEqual(say(await verifyTarget(ch(async (_c, _m, _k, o) => { o.onSent(); throw Object.assign(new Error('x'), { fault }); }), t)), ['unreachable'], fault);
  const cut = (sent) => async (_c, _m, _k, o) => { if (sent) o.onSent(); await new Promise((r) => { setTimeout(r, 200); }); throw new Error('aborted'); };
  assert.deepEqual(say(await verifyTarget(ch(cut(false)), t, { signal: AbortSignal.timeout(60) })), ['unreachable']); assert.deepEqual(say(await verifyTarget(ch(cut(true)), t, { signal: AbortSignal.timeout(60) })), ['timeout']);
});

test('WinRM — 503(서비스 멈춤) · 협상 중 끊음 · 협상에 답 없음 · 연결 거부는 비밀번호가 나가기 전이다 → unreachable', { timeout: 60_000 }, async () => {
  /* 협상(NTLM 1단계)에는 비밀번호가 없다 — 3단계 응답이 나갔는지를 수신기가 센다 */
  ntlm3 = 0; for (const [m, p] of [['503', P], ['neg-cut', P], ['neg-mute', P], ['ok', dead]]) { mode = m; assert.deepEqual(say(await verifyTarget(createWinrmChannel(), { key: 'bm:w', family: 'windows', host: '127.0.0.1', port: p, ...one('Administrator') }, { signal: AbortSignal.timeout(1500) })), ['unreachable'], m || 'dead'); } assert.equal(ntlm3, 0);
});

test('WinRM — NTLM 응답이 나간 뒤의 실패와 로그인 뒤의 실패는 timeout · 관리자로 들어가 다른 계정을 확인하다 시한에 끊겨도 timeout', { timeout: 60_000 }, async () => {
  for (const flag of ['passwordSent', 'afterLogin']) { const ch = createWinrmChannel({ tells: true, _run: async () => { throw Object.assign(new WinrmError('timeout', 'WinRM 시한 초과(20초)'), { [flag]: true }); } }); assert.deepEqual(say(await verifyTarget(ch, { key: 'w', family: 'windows', host: 'h', ...one('Administrator') })), ['timeout'], flag); }
  const ch = createWinrmChannel({ tells: true, _run: async (o) => { if (o.stdin == null) return { stdout: 'PWR hello', stderr: '', exitCode: 0 }; return new Promise((_, no) => { o.signal.addEventListener('abort', () => no(new WinrmError('timeout', '시한 초과')), { once: true }); }); } });
  assert.deepEqual(say(await verifyTarget(ch, { key: 'w', family: 'windows', host: 'h', verify: [{ account: 'svc1', value: 'v1' }], via: { account: 'Administrator', value: 'a' } }, { signal: AbortSignal.timeout(80) })), ['timeout']);
});

test('WinRM — 경유할 로그인 없이 직접 확인하다 401 로 거부되면 비밀번호는 나간 것이다: 닿지 못함(하루 내내 다시 넣는다)이 아니라 판정 못 함이고, 다음 계정도 확인한다', { timeout: 60_000 }, async () => {
  const W = await fakeWinrm({ accounts: { administrator: 'NEW', svc1: 'other' } }); try {
    const v = (list) => verifyTarget(createWinrmChannel(), { key: 'bm:w', family: 'windows', host: '127.0.0.1', port: W.port, verify: list.map(([account, value]) => ({ account, value })), via: null }, { signal: AbortSignal.timeout(20_000) });
    const r = await v([['svc1', 'NEW'], ['Administrator', 'NEW']]); assert.deepEqual(say(r), ['error', 'ok'], JSON.stringify(r).slice(0, 300)); assert.deepEqual(say(await v([['Administrator', 'NEW']])), ['ok']);
  } finally { await W.close(); }
});

test('SSH — 비밀번호 로그인을 받지 않는 서버(열쇠만): 확인은 거부가 아니라 판정 못 함이고 비밀번호는 나가지 않았다 · 점검의 판정은 그대로 거부다', { timeout: 60_000 }, async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } }); const seen = []; let allow = 'publickey';
  const srv = new ssh2.Server({ hostKeys: [privateKey] }, (c) => { c.on('error', () => {}); c.on('authentication', (x) => { seen.push(x.method); x.reject([allow]); }); }); const port = await new Promise((ok) => { srv.listen(0, '127.0.0.1', () => ok(srv.address().port)); });
  const t = { key: 'bm:s', family: 'linux', host: '127.0.0.1', port, ...one() }; try {
    const r = await verifyTarget(createSshChannel(), t, { signal: AbortSignal.timeout(10_000) }); assert.notEqual(say(r)[0], 'reject', '보내지 않은 비밀번호를 거부됐다고 했다'); assert.equal(seen.includes('password'), false); assert.equal((await createSshChannel().open(t, 'root', 'NEW', {})).login, 'reject', '점검 · 변경은 전과 같다');
    allow = 'password'; seen.length = 0; assert.deepEqual(say(await verifyTarget(createSshChannel(), t, { signal: AbortSignal.timeout(10_000) })), ['reject']); assert.ok(seen.includes('password'));
  } finally { srv.close(); }
});

test('SSH — 비밀번호를 받고 끊음 · 받고 답 없음은 timeout, 인증 전에 끊음 · 연결 거부는 unreachable', { timeout: 60_000 }, async () => {
  let m = 'close'; let n = 0; const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } });
  const srv = new ssh2.Server({ hostKeys: [privateKey] }, (c) => { c.on('error', () => {}); if (m === 'early') { c.end(); return; } c.on('authentication', (x) => { if (x.method !== 'password') return x.reject(['password']); n += 1; if (m === 'close') { c._sock?.destroy?.(); c.end(); } return undefined; }); });
  const port = await new Promise((ok) => { srv.listen(0, '127.0.0.1', () => ok(srv.address().port)); }); const go = async (p, x) => { m = x; n = 0; const r = await verifyTarget(createSshChannel(), { key: 'bm:s', family: 'linux', host: '127.0.0.1', port: p, ...one() }, { signal: AbortSignal.timeout(2500) }); return [say(r), n]; };
  try { assert.deepEqual(await go(port, 'close'), [['timeout'], 1]); assert.deepEqual(await go(port, 'early'), [['unreachable'], 0]); assert.deepEqual(await go(port, 'hang'), [['timeout'], 1]); assert.deepEqual(await go(dead, ''), [['unreachable'], 0]); } finally { srv.close(); }
});

/* ── 엔진 — 통로는 가짜 ── */
const eng = (open_, more = {}) => ({ tellsPw: true, errorKinds: {}, open: open_, async validate(t, a, p, o) { return (await open_(t, a, p, o)).login; }, ...more });
const two = (family) => ({ key: 'x', family, host: 'h', verify: [{ account: 'a1', value: 'a', direct: true }, { account: 'a2', value: 'b', direct: true }] });

test('엔진 — 계정마다 새로 센다: 첫 계정이 통과하고 둘째가 닿지 못하면 둘째는 보낸 것이 없다 · 첫 계정이 답 없이 끝나면 차례가 오지 않은 계정도 결과에 있다', async () => {
  const s = () => ({ login: 'ok', session: { async close() {} } });
  assert.deepEqual(say(await verifyTarget(eng(async (_t, a, _p, o) => { if (a === 'a1') { o.onPw(); return s(); } return { login: 'unreachable' }; }), two('device'))), ['ok', 'unreachable']);
  assert.deepEqual(say(await verifyTarget(eng(async (_t, _a, _p, o) => { o.onPw(); return { login: 'unreachable' }; }), two('device'))), ['timeout', 'unreachable']);
  assert.deepEqual(say(await verifyTarget(eng(async () => ({ login: 'timeout' })), two('device'))), ['unreachable', 'unreachable']);
  const ac = new AbortController(); const r = await verifyTarget(eng(async (_t, _a, _p, o) => { o.onPw(); ac.abort(); return s(); }), two('device'), { signal: ac.signal }); assert.deepEqual([say(r), r.state], [['ok', 'unreachable'], 'verify-pending'], '앞 계정 통과 뒤 시한');
});

test('엔진 — 경유 로그인에서 나갔는데 답이 없으면 그 뒤 계정도 timeout · 경유가 닿지 못했으면 unreachable · 경유가 맞은 뒤 su 의 답 없음은 timeout', async () => {
  const t = { key: 'l', family: 'linux', host: 'h', verify: [{ account: 'root', value: 'r' }], via: { account: 'admin', value: 'a' } };
  assert.deepEqual(say(await verifyTarget(eng(async (_t, _a, _p, o) => { o.onPw(); return { login: 'timeout' }; }), t)), ['timeout']); assert.deepEqual(say(await verifyTarget(eng(async () => ({ login: 'timeout' })), t)), ['unreachable']);
  assert.deepEqual(say(await verifyTarget(eng(async (_t, _a, _p, o) => { o.onPw(); return { login: 'ok', session: { async close() {}, async trySu() { return 'timeout'; } } }; }), t)), ['timeout']);
  // 경유 하나를 여러 계정이 함께 쓴다 — 경유가 거부되면(통로가 나갔다고 말하지 않아도 받은 것이다) 뒤 계정도 '판정 못 함' 그대로 · 맞은 경유로 들어간 뒤 나가지 못한 값은 보낸 것이 아니다
  const both = { ...t, verify: [{ account: 'root', value: 'r' }, { account: 'svc', value: 's' }] }; assert.deepEqual(say(await verifyTarget(eng(async () => ({ login: 'reject' })), both)), ['error', 'error']);
  const win = { ...both, family: 'windows' }; const need = { validateNeedsLogin: true, async validate(_t, a, _p, o) { if (a === 'svc') o.onPw(); return a === 'svc' ? 'error' : 'unreachable'; } }; const via = async (_t, _a, _p, o) => { o.onPw(); return { login: 'ok', session: { async close() {} } }; };
  assert.deepEqual(say(await verifyTarget(eng(via, need), { ...win, verify: [win.verify[1]] })), ['error']); assert.deepEqual(say(await verifyTarget(eng(via, need), win)), ['unreachable', 'unreachable'], '경유가 나간 것은 이 계정의 값이 나간 것이 아니다');
});

test('엔진 — 분명한 답은 고치지 않는다(거부 · 잠금 · 장비 확인 · 맞음) · 보냄을 말하지 못하는 통로의 결과도 고치지 않는다', async () => {
  for (const login of ['reject', 'lockout', 'hostkey']) for (const sent of [true, false]) { const r = await verifyTarget(eng(async (_t, _a, _p, o) => { if (sent) o.onPw(); return { login }; }), two('device')); assert.equal(say(r)[0], login, `${login}/${sent}`); }
  for (const login of ['timeout', 'unreachable', 'error']) { const r = await verifyTarget({ ...eng(async () => ({ login })), tellsPw: undefined }, two('device')); assert.equal(say(r)[0], login, `모름/${login}`); }
  const e = await verifyTarget(eng(async () => ({ login: 'error' })), two('device')); assert.equal(say(e)[0], 'unreachable', '나가지 않은 판정 못 함'); const f = await verifyTarget(eng(async (_t, _a, _p, o) => { o.onPw(); return { login: 'error' }; }), two('device')); assert.equal(say(f)[0], 'error', '나간 뒤의 판정 못 함');
});

test('바꿔 끼운 통로는 스스로 말할 수 있다고 하지 않으면 아는 척하지 않는다', () => {
  assert.deepEqual([createIdracChannel().tellsPw, createSshChannel().tellsPw, createWinrmChannel().tellsPw, createGuestChannel({ clientFor: async () => ({}) }).tellsPw], [true, true, true, true]);
  assert.deepEqual([createIdracChannel({ _fetch: async () => {} }).tellsPw, createSshChannel({ _withSsh: async () => {} }).tellsPw, createWinrmChannel({ _run: async () => {} }).tellsPw, createGuestChannel({ clientFor: async () => ({}), _api: {} }).tellsPw], [false, false, false, false]);
});

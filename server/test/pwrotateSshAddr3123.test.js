/**
 * pwrotateSshAddr3123.test.js — v3.141: **이름**으로 등록한 서버가 이 포탈 자신(루프백) · 링크로컬 주소로 풀리면 SSH 로 붙지 않는다(후보 비밀번호가 포탈 서버의 sshd 로 나가지 않게).
 *   등록할 때의 검사(`views.parseExtra`)는 글자로 적은 주소만 가릴 수 있다 — 이름은 접속하는 순간 풀린다. 가짜 sshd(이 컨테이너 안)에만 붙는다.
 */
import './_isolateConfig.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

process.env.SSH_HOSTKEY_POLICY = 'observe';   // 가짜 sshd 의 키(관찰 모드 — 승인 없이 붙는다)
delete process.env.SSRF_ALLOW_LOOPBACK;
const { Server, utils } = createRequire(import.meta.url)('ssh2');
const GOOD = 'Good#Value-addr-1'; let conns = 0; const sent = [];
const sshd = new Server({ hostKeys: [utils.generateKeyPairSync('ecdsa', { bits: 256 }).private] }, (c) => {
  conns += 1;
  c.on('authentication', (x) => { if (x.method !== 'password') return x.reject(['password']); sent.push(x.password); return x.password === GOOD ? x.accept() : x.reject(['password']); })
    .on('ready', () => c.on('session', (a) => a().on('exec', (ac) => { const s = ac(); s.exit(0); s.end(); }))).on('error', () => {});
});
await new Promise((r) => sshd.listen(0, '127.0.0.1', r));
const { withSsh } = await import('../src/proxy/sshExec.js');
const { makeSsrfLookup } = await import('../src/util/ssrfLookup.js');
const { createSshChannel, sshLookup } = await import('../src/pwrotate/chSsh.js');
const { runTarget } = await import('../src/pwrotate/engine.js');
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
after(() => sshd.close());

const port = () => sshd.address().port;
/** 어떤 이름이든 `ip` 로 푸는 이름 풀이(실제 DNS 를 묻지 않는다) — 판정은 진짜 `makeSsrfLookup` 이 한다. */
const resolvesTo = (ip, asked = []) => makeSsrfLookup({ lookupImpl: (h, o, cb) => { asked.push(h); return setImmediate(() => (o?.all ? cb(null, [{ address: ip, family: ip.includes(':') ? 6 : 4 }]) : cb(null, ip, 4))); } });
const T = (o = {}) => ({ key: 'x:1', family: 'linux', host: 'web01.corp.test', port: port(), tries: [{ account: 'root', fp: 'fp-one-1', value: GOOD }, { account: 'root', fp: 'fp-two-2', value: 'other' }], want: { root: true, login: true, extra: [] }, ...o });
/** 통로가 넘기는 lookup 을 시험의 이름 풀이로 바꿔 끼운 통로(그 밖은 실제 접속 코드). */
const channel = (lookup, seen = []) => createSshChannel({ _withSsh: (creds, fn) => { seen.push(creds.lookup); return withSsh({ ...creds, lookup }, fn); } });

test('루프백 · 링크로컬로 풀린 이름에는 붙지 않는다 — 비밀번호가 나가지 않고, 시도로 세지 않고, 까닭을 말한다', async () => {
  for (const ip of ['127.0.0.1', '169.254.169.254', '0.0.0.0']) {
    conns = 0; sent.length = 0; const asked = []; const ch = channel(resolvesTo(ip, asked)); const r = await runTarget(ch, T(), 'precheck');
    assert.deepEqual([r.state, r.reason, r.attempts, conns, sent, asked], ['unreachable', 'blocked-address', [], 0, [], ['web01.corp.test']], ip);
    assert.equal(sanitizeResults('precheck', [r], ['x:1']).get('x:1').reason, 'blocked-address', '엣지의 답에서도 까닭이 남는다');
    assert.deepEqual(await ch.validate(T(), 'root', GOOD), { login: 'unreachable', sent: false, code: 'blocked-address' }, '새 값을 확인할 때도 까닭을 말한다');
  }
});

test('쓸 수 있는 주소로 풀린 이름 · 글자로 적은 주소에는 예전처럼 붙는다', async () => {
  const seen = []; const to = (ip) => (h, o, cb) => setImmediate(() => (o?.all ? cb(null, [{ address: ip, family: 4 }]) : cb(null, ip, 4)));   // 판정을 거치지 않는 이름 풀이 — 접속 길만 본다
  conns = 0; sent.length = 0; let ch = channel(to('127.0.0.1'), seen); let r = await ch.open(T(), 'root', GOOD); assert.deepEqual([r.login, r.sent, conns, sent], ['ok', true, 1, [GOOD]]); await r.session.close();
  r = await ch.open(T(), 'root', 'wrong'); assert.deepEqual([r.login, r.sent, sent], ['reject', true, [GOOD, 'wrong']]); assert.equal(seen[0], sshLookup, '통로는 자기 이름 풀이(시한 · 사내 IPv6 만 다르다)를 넘긴다');
  // 그 이름 풀이도 이 포탈 자신을 막는다(이름은 이 컨테이너의 hosts 파일에 있다 — DNS 를 묻지 않는다)
  assert.equal(await new Promise((r) => { sshLookup('localhost', { all: true }, (e) => r(e?.code)); }), 'ESSRFBLOCKED');
  // 글자로 적은 주소에는 이름 풀이를 부르지 않는다
  conns = 0; ch = channel(() => { throw new Error('부르지 않는다'); }); r = await ch.open(T({ host: '127.0.0.1' }), 'root', GOOD); assert.deepEqual([r.login, conns], ['ok', 1]); await r.session.close();
  // lookup 을 주지 않는 다른 기능의 접속은 그대로다
  assert.equal((await withSsh({ host: '127.0.0.1', port: port(), username: 'root', password: GOOD }, async () => ({ v: 'in' }))).v, 'in');
});

test('이름 풀이의 실패 — 없는 이름이든 시한을 넘긴 것이든 사유는 이름 풀이(dns)이고 시도가 아니다 · 접속의 시한은 시한 초과다', async () => {
  const fail = (code, message) => (h, o, cb) => setImmediate(() => cb(Object.assign(new Error(message), { code })));
  for (const [look, reason] of [[fail('ENOTFOUND', 'getaddrinfo ENOTFOUND web01.corp.test'), 'dns'], [makeSsrfLookup({ timeoutMs: 250, lookupImpl: () => {} }), 'dns'], [fail('ETIMEDOUT', 'connect ETIMEDOUT 10.0.0.9:22'), 'timeout']]) {
    conns = 0; const r = await runTarget(channel(look), T(), 'precheck'); assert.deepEqual([r.state, r.reason, r.attempts, conns], ['unreachable', reason, [], 0], reason);
  }
});

test('기다리는 동안 호출부가 거두면 곧바로 끝난다(이름을 푸는 중이든 붙는 중이든)', async () => {
  const ac = new AbortController(); const ch = channel(makeSsrfLookup({ timeoutMs: 5000, lookupImpl: () => {} })); setTimeout(() => ac.abort(), 30); const t0 = Date.now(); const r = await ch.open(T(), 'root', GOOD, { signal: ac.signal });
  assert.deepEqual([r.login, r.sent, Date.now() - t0 < 2000], ['timeout', false, true]);
});

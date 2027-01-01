/**
 * rmaSshOnce3123.test.js — v3.141: RMA 의 SSH 로그인 한 번 = 비밀번호 한 번. ssh2 는 password 가 거부되면 keyboard-interactive 로 **같은 값을 한 번 더** 보낸다 —
 *   두 방식을 다 받는 서버(sshd 기본 PAM 구성)에서는 거부 한 번이 틀린 로그인 두 번으로 세어진다(인증 거부 정지 `testRunner.openSshLogin` 의 '한 번' 이 두 번이 된다).
 * 컨테이너 안의 가짜 sshd 에만 붙는다.
 */
import './_isolateConfig.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

process.env.SSH_HOSTKEY_POLICY = 'observe';   // 가짜 sshd 의 키(관찰 모드 — 승인 없이 붙는다)
const { Server, utils } = createRequire(import.meta.url)('ssh2');
const [GOOD, BAD] = ['Good#Value-once-1', 'Bad#Value-once-1'];
let methods = ['password', 'keyboard-interactive']; const seen = [];
const sshd = new Server({ hostKeys: [utils.generateKeyPairSync('ecdsa', { bits: 256 }).private] }, (c) => {
  c.on('authentication', (x) => {
    if (x.method === 'password' && methods.includes('password')) { seen.push('password'); return x.password === GOOD ? x.accept() : x.reject(methods); }
    if (x.method === 'keyboard-interactive') return x.prompt([{ prompt: 'Password: ', echo: false }], (answers) => { seen.push('keyboard-interactive'); return answers?.[0] === GOOD ? x.accept() : x.reject(methods); });
    return x.reject(methods);
  }).on('ready', () => c.on('session', (a) => a().on('exec', (ac) => { const s = ac(); s.exit(0); s.end(); }))).on('error', () => {});
});
await new Promise((r) => sshd.listen(0, '127.0.0.1', r));
after(() => sshd.close());
const { sshExec } = await import('../src/rma/exec.js');
const login = async (password) => { seen.length = 0; const r = await sshExec({ host: '127.0.0.1', port: sshd.address().port, command: 'true', timeoutMs: 20_000 }, { username: 'root', password }); return { r, sent: [...seen] }; };

test('틀린 비밀번호는 한 번만 보낸다(password · keyboard-interactive 를 다 받는 서버) — keyboard-interactive 만 받는 서버에는 그대로 로그인된다', async () => {
  let x = await login(BAD);
  assert.equal(x.r.ok, false); assert.match(x.r.reason, /SSH 인증 실패/); assert.deepEqual(x.sent, ['password'], '예전에는 같은 값이 keyboard-interactive 로 한 번 더 나갔다');
  x = await login(GOOD); assert.equal(x.r.exitCode, 0, x.r.reason); assert.deepEqual(x.sent, ['password']);
  methods = ['keyboard-interactive'];
  x = await login(GOOD); assert.equal(x.r.exitCode, 0, x.r.reason); assert.deepEqual(x.sent, ['keyboard-interactive']);
  x = await login(BAD); assert.equal(x.r.ok, false); assert.deepEqual(x.sent, ['keyboard-interactive']);
});

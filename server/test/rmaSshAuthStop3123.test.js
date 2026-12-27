/**
 * v3.123 S11 — RMA 예약 SSH 점검: 인증이 거부된 계정으로 주기마다 다시 로그인하지 않는다(계정 잠금).
 *
 * 결함(재현 — 실제 SSH 서버 · 8주기): 비밀번호가 바뀐 서버에 점검이 주기마다 같은 틀린 로그인을 넣었다(8번 중 8번). 주기 하한은 30초다.
 * 규약은 util/authGuard.js 머리말의 네 가지: 조용히 멈추지 않는다 · 자격이 바뀌면 자동 재개 · 수동 실행은 막지 않는다 · 인증 거부만.
 * 열쇠는 점검 항목이 아니라 (대상 host:port, 계정)이고, 그 안에서 거부된 비밀마다 하나다.
 * 가짜 sshd · 가짜 중앙(계정 브로커)은 모두 이 프로세스 안(127.0.0.1)에 있다.
 */
import './_isolateConfig.js';   // 첫 import — 직접 돌려도 실제 server/config 에 쓰지 않는다
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';

process.env.SSH_HOSTKEY_POLICY = 'observe';   // 가짜 sshd 의 키(관찰 모드 — 승인 없이 붙는다)
process.env.SSH_EXEC_MAX_OUTPUT = '65536';    // 출력 상한 오류(문구에 명령이 실린다)를 작은 출력으로 낸다
const { Server, utils } = createRequire(import.meta.url)('ssh2');

/* ── 가짜 sshd — 앞에 끊을 수 있는 중계를 둔다(drop: 연결은 받고 바로 끊음 · mute: 연결만 받고 답이 없음 · gate: 붙은 연결을 언제 이을지 시험이 정한다). answer: 비밀번호의 답을 미룬다 · hold: 명령을 끝내지 않고 잡아 둔다 ── */
const sd = {};
const reset = () => { Object.assign(sd, { pw: new Map(), keys: new Set(), wrong: 0, badKey: 0, conns: 0, drop: false, mute: false, gate: null, bigOutput: false, delayMs: 0, answer: null, hold: null, n: { flying: 0, maxFlying: 0, execs: 0, open: 0, maxOpen: 0, ran: [] } }); };
reset();
const sshd = new Server({ hostKeys: [utils.generateKeyPairSync('ecdsa', { bits: 256 }).private] }, (c) => {
  c.on('authentication', (x) => {
    if (x.method === 'password') {
      const good = sd.pw.get(x.username) === x.password; const n = sd.n; if (!good) sd.wrong += 1; n.flying += 1; n.maxFlying = Math.max(n.maxFlying, n.flying);
      const answer = () => { n.flying -= 1; try { if (good) x.accept(); else x.reject(['password', 'publickey']); } catch { /* 클라이언트가 먼저 끊음 */ } };
      return sd.answer ? sd.answer(x.username).then(answer) : sd.delayMs ? setTimeout(answer, sd.delayMs) : answer();
    }
    if (x.method === 'publickey') { if (sd.keys.has(x.key.data.toString('base64'))) return x.accept(); sd.badKey += 1; }
    return x.reject(['password', 'publickey']);
  }).on('ready', () => c.on('session', (a) => a().on('exec', (ac, _no, { command }) => {
    const s = ac(); const n = sd.n; n.execs += 1; n.ran.push(command); n.open += 1; n.maxOpen = Math.max(n.maxOpen, n.open); if (sd.bigOutput) s.write('x'.repeat(80_000));
    const end = () => { n.open -= 1; try { s.exit(0); s.end(); } catch { /* 클라이언트가 먼저 끊음 */ } }; if (sd.hold) sd.hold().then(end); else end();
  }))).on('error', () => {});
});
await new Promise((r) => sshd.listen(0, '127.0.0.1', r));
const socks = new Set();
const front = net.createServer((s) => {
  s.on('error', () => {}); sd.conns += 1; socks.add(s); s.on('close', () => socks.delete(s));
  if (sd.drop) return s.destroy();
  if (sd.mute) return undefined;
  const go = () => { const up = net.connect(sshd.address().port, '127.0.0.1'); up.on('error', () => s.destroy()); s.on('close', () => up.destroy()); up.on('close', () => s.destroy()); s.pipe(up).pipe(s); };
  return sd.gate ? sd.gate(go, s) : go();
});
await new Promise((r) => front.listen(0, '127.0.0.1', r));
const HOST = '127.0.0.1'; const PORT = front.address().port;

/* ── 가짜 중앙 — 계정 브로커만(부른 횟수를 센다) ── */
const broker = { creds: new Map(), hits: 0, gate: null };   // gate(id): 그 계정의 답(물은 때의 값)을 미룬다
const central = http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => { b += d; }); req.on('end', async () => {
    broker.hits += 1; const id = JSON.parse(b || '{}').credentialId; const c = broker.creds.get(id); await broker.gate?.(id);
    res.writeHead(c ? 200 : 403, { 'content-type': 'application/json' }); res.end(JSON.stringify(c ? { ok: true, name: 'n', secret: c } : { ok: false, reason: '계정을 찾을 수 없습니다(삭제됨).' }));
  });
});
await new Promise((r) => central.listen(0, '127.0.0.1', r));
Object.assign(process.env, { CENTRAL_URL: `http://127.0.0.1:${central.address().port}`, CENTRAL_TOKEN: 't-s11', AGENT_NAME: 'edge-s11', RMA_INSTANCE: 'i-s11', RMA_ALLOW_SSH: 'true', RMA_SSH_TARGETS: HOST, RMA_PASSWORD: '' });

const T = await import('../src/rma/testRunner.js');
const { buildTest } = await import('../src/rma/tests.js');
const A = await import('../src/rma/agent.js');
after(() => { for (const s of socks) s.destroy(); front.close(); sshd.close(); central.close(); central.closeAllConnections?.(); });
beforeEach(() => { reset(); broker.creds.clear(); broker.hits = 0; broker.gate = null; T._resetSshLoginsForTest?.(); });

const OLD = 'Old#Value-s11-1'; const NEW = 'New#Value-s11-2';
const pwCred = (password, username = 'root') => ({ kind: 'password', username, password });
const spec = (credentialId = 'cred_a', over = {}) => { const b = buildTest('ssh', { host: HOST, port: PORT, credentialId, command: 'true', timeoutMs: 20_000, ...over }); assert.equal(b.ok, true, b.issue); return b; };
/** 예약 점검 한 번 — creds: 저장 계정 id → 지금 내려온 비밀. */
const run = (creds, credentialId = 'cred_a', over = {}) => T.runTest(spec(credentialId, over), { allowSsh: true, sshTargets: [HOST], resolveCreds: async (id) => ({ ok: true, secret: creds[id] }) });
const STOPPED = /멈춘 상태/;
/** n 개가 모두 올 때까지 잡아 두는 문 — 다 오면 함께 놓는다. */
const meet = (n) => { let left = n; let open; const all = new Promise((r) => { open = r; }); return () => { left -= 1; if (left <= 0) open(); return all; }; };
/** 조건이 될 때까지 기다린다 — 끝없이 매달리지 않게 두는 안전판이지 시간 단언이 아니다. */
const until = async (fn, what) => { for (let i = 0; i < 2_000; i += 1) { if (fn()) return; await new Promise((r) => { setTimeout(r, 10); }); } assert.fail(`기다리던 일이 없었다 — ${what}`); };
/* 로그인 문(openSshLogin)을 직접 부르는 시험이 쓰는 결과 셋과 대상 */
const REJ = { exitCode: null, reason: 'SSH 인증 실패(계정/비밀번호/키 확인)' }; const OKR = { exitCode: 0 }; const DEAD = { exitCode: null, reason: 'connect ECONNREFUSED 10.0.0.5:22' };
const at = (host, over = {}) => ({ host, port: 22, credentialId: 'cred_a', command: 'true', ...over });

test('S11 ① 비밀번호가 바뀐 서버 — 주기를 여덟 번 돌아도 틀린 로그인은 한 번 · 멈춘 주기도 bad 로 정지 사실 · 거부된 시각 · 푸는 길을 말한다', async () => {
  sd.pw.set('root', NEW);
  const out = []; for (let i = 0; i < 8; i += 1) out.push(await run({ cred_a: pwCred(OLD) }));
  assert.equal(sd.wrong, 1, '틀린 비밀번호는 한 번만 — 예전에는 주기마다(8번)'); assert.equal(sd.conns, 1, '멈춘 주기는 접속도 하지 않는다');
  assert.ok(out.every((r) => r.status === 'bad'), JSON.stringify(out.map((r) => r.status)));
  assert.match(out[0].reply, /SSH 인증 실패/); assert.match(out[0].reply, /더 로그인하지 않습니다/, '처음 거부된 주기부터 멈춘다고 말한다');
  for (const r of out.slice(1)) { assert.match(r.reply, STOPPED); assert.match(r.reply, /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/, '거부된 시각'); assert.match(r.reply, /거부 1회/); assert.match(r.reply, /연결 테스트/); assert.match(r.reply, /자동으로 다시/); assert.doesNotMatch(r.reply, /최대/, '캐시 시간을 모르면 말하지 않는다'); }
});

test('S11 ② 같은 대상 · 계정을 쓰는 점검 넷이 한꺼번에 돌아도 틀린 로그인은 한 번 — 먼저 간 하나의 판정을 기다린다 · 맞는 비밀번호면 넷 다 통한다', async () => {
  sd.pw.set('root', NEW);
  const bad = await Promise.all([1, 2, 3, 4].map((i) => run({ cred_a: pwCred(OLD) }, 'cred_a', { command: `echo ${i}` })));
  assert.equal(sd.wrong, 1); assert.equal(bad.filter((r) => STOPPED.test(r.reply)).length, 3);
  const ok = await Promise.all([1, 2, 3, 4].map((i) => run({ cred_a: pwCred(NEW) }, 'cred_a', { command: `echo ${i}` })));
  assert.deepEqual(ok.map((r) => r.status), ['ok', 'ok', 'ok', 'ok']); assert.equal(sd.wrong, 1);
  // 방금 통한 자격이어도 — 그 직후에 서버 비밀번호가 바뀌면 다음 주기의 넷이 한꺼번에 틀린다(faillock 기본값은 3번이다)
  sd.pw.set('root', 'Changed#1'); await Promise.all([1, 2, 3, 4].map((i) => run({ cred_a: pwCred(NEW) }, 'cred_a', { command: `echo ${i}` }))); assert.equal(sd.wrong, 2, '바뀐 직후의 주기에도 틀린 로그인은 한 번');
  // 앞 주기가 연결 실패로 끝났어도(판정 없음) 다음 주기의 넷은 다시 하나만 먼저 간다
  const c = { cred_a: pwCred('Third#Value-s11') }; sd.drop = true; await run(c); sd.drop = false;
  await Promise.all([1, 2, 3, 4].map((i) => run(c, 'cred_a', { command: `echo ${i}` }))); assert.equal(sd.wrong, 3);
});

test('S11 ③ 같은 계정 이름의 저장 계정이 둘(하나는 옛 값)이면 맞는 쪽이 통해도 틀린 쪽을 다시 보내지 않는다 · 값이 같은 다른 저장 계정도 보내지 않는다', async () => {
  sd.pw.set('root', NEW); const creds = { cred_a: pwCred(OLD), cred_b: pwCred(NEW), cred_c: pwCred(OLD) };
  for (let i = 0; i < 3; i += 1) { const a = await run(creds, 'cred_a'); const b = await run(creds, 'cred_b'); const c = await run(creds, 'cred_c'); assert.deepEqual([a.status, b.status, c.status], ['bad', 'ok', 'bad'], `주기 ${i + 1}`); }
  assert.equal(sd.wrong, 1, '세 주기 · 옛 값 둘 — 틀린 로그인은 한 번');
  // 계정 이름이 다르거나 포트가 다른 대상이면 다른 열쇠다(남의 정지에 걸리지 않는다)
  sd.pw.set('ops', OLD); assert.equal((await run({ cred_d: pwCred(OLD, 'ops') }, 'cred_d')).status, 'ok');
});

test('S11 ④ 저장 계정을 고치면 다음 주기에 저절로 다시 점검한다 — 고친 값도 틀리면 그 값으로 한 번 · 옛 값으로 되돌리면 그것도 한 번은 시도한다', async () => {
  sd.pw.set('root', NEW); const c = { cred_a: pwCred(OLD) };
  await run(c); await run(c); assert.equal(sd.wrong, 1);
  c.cred_a = pwCred('Other#Value-s11'); const w = await run(c); assert.equal(sd.wrong, 2); assert.match(w.reply, /SSH 인증 실패/); assert.match((await run(c)).reply, STOPPED); assert.equal(sd.wrong, 2, '고친 값이 틀리면 그 값으로 한 번만');
  c.cred_a = pwCred(NEW); assert.equal((await run(c)).status, 'ok', '누르지 않아도 풀린다');
  sd.pw.set('root', OLD); c.cred_a = pwCred(OLD); assert.equal((await run(c)).status, 'ok', '서버와 저장 계정을 함께 옛 값으로 되돌리면 — 예전에 거부된 값이라도 자격이 바뀐 것이다');
  assert.equal(sd.wrong, 2);
});

test('S11 ④-2 다른 저장 계정에서 거부된 값으로 고쳐도 바뀐 자격이다 — 한 번은 시도한다(통하면 그 값의 정지가 풀리고, 또 거부되면 다시 멈춘다) · 저장 계정 하나를 대상 둘에 써도 서로의 정지를 풀지 않는다', async () => {
  sd.pw.set('root', NEW); const c = { cred_a: pwCred(OLD), cred_b: pwCred(NEW) }; await run(c, 'cred_a'); await run(c, 'cred_b'); assert.equal(sd.wrong, 1);
  c.cred_b = pwCred(OLD); assert.equal((await run(c, 'cred_b')).status, 'bad'); assert.equal(sd.wrong, 2, '저장 계정을 고쳤으니 한 번은 보낸다'); await run(c, 'cred_b'); await run(c, 'cred_a'); assert.equal(sd.wrong, 2, '그 뒤로는 멈춘다');
  c.cred_b = pwCred(NEW); await run(c, 'cred_b'); sd.pw.set('root', OLD); c.cred_b = pwCred(OLD); assert.equal((await run(c, 'cred_b')).status, 'ok', '서버를 그 값으로 바꾸고 저장 계정도 고쳤다'); assert.equal((await run(c, 'cred_a')).status, 'ok', '값이 같은 다른 저장 계정도 함께 풀린다');
  const s = pwCred(OLD); const go = async (h) => { const x = await T.openSshLogin(at(h), s); if (x.stop) return 'stop'; return x.settle(REJ); };
  assert.deepEqual([await go('10.0.0.8'), await go('10.0.0.9'), await go('10.0.0.8'), await go('10.0.0.9'), await go('10.0.0.8')], ['rejected', 'rejected', 'stop', 'stop', 'stop']);
});

test('S11 ⑤ 인증 거부만 멈춘다 — 끊긴 연결 · 출력 상한 오류에 실린 명령 글자(authentication failure)로는 멈추지 않는다', async () => {
  sd.pw.set('root', NEW); const c = { cred_a: pwCred(NEW) };
  sd.drop = true; for (let i = 0; i < 3; i += 1) { const r = await run(c); assert.equal(r.status, 'bad'); assert.doesNotMatch(r.reply, STOPPED); }
  assert.equal(sd.conns, 3, '연결 실패는 주기마다 다시 본다'); sd.drop = false; assert.equal((await run(c)).status, 'ok');
  // 로그에서 인증 실패를 세는 점검 — 출력이 상한을 넘으면 오류 문구에 명령이 그대로 실린다
  const grep = { command: 'grep "authentication failure" /var/log/secure' }; sd.bigOutput = true;
  const big = await run(c, 'cred_a', grep); assert.equal(big.status, 'bad'); assert.match(big.reply, /출력 상한/); assert.match(big.reply, /authentication failure/, '시험 전제 — 문구에 명령이 실린다');
  sd.bigOutput = false; assert.equal((await run(c, 'cred_a', grep)).status, 'ok', '명령 속 낱말로 멈추지 않는다'); assert.equal(sd.wrong, 0);
  // 시한에 걸린 결과(timedOut)는 문구에 인증 실패 글자가 있어도 거부가 아니다
  const late = await T.openSshLogin(at('10.0.0.5'), pwCred(NEW)); assert.equal(late.settle({ ...REJ, timedOut: true }), 'other');
});

test('S11 ⑤-2 시한이 짧은 점검도 거부를 듣고 멈춘다 — sshd 는 틀린 비밀번호의 응답을 늦춘다(그 전에 끊으면 거부인지 모른 채 주기마다 또 보낸다) · 점검 시한을 넘긴 성공은 예전처럼 bad', async () => {
  sd.pw.set('root', NEW); sd.delayMs = 1_500; const short = { timeoutMs: 1_000 };
  const out = []; for (let i = 0; i < 3; i += 1) out.push(await run({ cred_a: pwCred(OLD) }, 'cred_a', short));
  assert.equal(sd.wrong, 1, '예전에는 주기마다 시한에 끊겨 한 번씩 더 들어갔다'); assert.match(out[0].reply, /SSH 인증 실패/); assert.match(out[2].reply, STOPPED);
  const slow = await run({ cred_a: pwCred(NEW) }, 'cred_a', short); assert.equal(slow.status, 'bad'); assert.match(slow.reply, /SSH 실행 타임아웃\(1초\)/, '시한의 뜻은 그대로다');
  sd.delayMs = 0; assert.equal((await run({ cred_a: pwCred(NEW) }, 'cred_a', short)).status, 'ok');
});

test('S11 ⑥ 키 계정도 같다 — 거부된 개인키로는 한 번 · 키를 바꾸면(계정 이름 · 비밀번호는 그대로) 다시 점검한다', async () => {
  const k = [1, 2].map(() => utils.generateKeyPairSync('ecdsa', { bits: 256 }));   // ssh2 가 만든 ed25519 키는 가끔(3,000번에 9번) 자기가 읽지 못한다 — sshKeyStore.js 머리말
  const cred = (i) => ({ kind: 'key', username: 'root', privateKey: k[i].private });
  sd.keys.add(utils.parseKey(k[1].public).getPublicSSH().toString('base64'));
  const c = { cred_a: cred(0) }; for (let i = 0; i < 3; i += 1) assert.equal((await run(c)).status, 'bad');
  assert.equal(sd.badKey, 1); c.cred_a = cred(1); assert.equal((await run(c)).status, 'ok', '지문은 비밀번호만이 아니라 개인키도 본다'); assert.equal(sd.badKey, 1);
});

test('S11 ⑬ 로그인이 통한 순간 다음 점검이 간다 — 명령이 오래 걸리는 점검 넷이 함께 돈다(앞 명령이 끝날 때까지 한 줄로 서지 않는다) · 로그인은 그대로 하나씩', { timeout: 60_000 }, async () => {
  sd.pw.set('root', NEW); sd.delayMs = 50; sd.hold = meet(4);   // 네 명령이 모두 와야 서버가 끝내 준다 — 한 줄로 서면 첫 명령이 시한에 걸린다
  const out = await Promise.all([1, 2, 3, 4].map((i) => run({ cred_a: pwCred(NEW) }, 'cred_a', { command: `echo ${i}`, timeoutMs: 12_000 })));
  assert.deepEqual(out.map((r) => r.status), ['ok', 'ok', 'ok', 'ok'], JSON.stringify(out.map((r) => r.reply))); assert.equal(sd.n.maxOpen, 4); assert.equal(sd.n.maxFlying, 1, '비밀번호는 한 번에 하나만 나간다');
});

test('S11 ⑬-2 긴 명령이 도는 사이에 서버 비밀번호가 바뀌면 — 뒤의 셋 가운데 틀리는 것은 하나 · 그 긴 명령이 잘 끝나도 거부로 멈춘 것은 그대로다', { timeout: 60_000 }, async () => {
  sd.pw.set('root', OLD); const c = { cred_a: pwCred(OLD) }; let free; sd.hold = () => new Promise((r) => { free = r; });
  const long = run(c, 'cred_a', { command: 'long' }); await until(() => sd.n.execs === 1, '긴 명령 시작'); sd.pw.set('root', NEW); sd.hold = null;
  const next = await Promise.all([1, 2, 3].map((i) => run(c, 'cred_a', { command: `echo ${i}` }))); assert.equal(sd.wrong, 1); assert.equal(next.filter((r) => STOPPED.test(r.reply)).length, 2);
  free(); assert.equal((await long).status, 'ok'); assert.match((await run(c)).reply, STOPPED, '그 성공은 로그인하던 때의 이야기다 — 그 뒤의 거부가 새 소식이다'); assert.equal(sd.wrong, 1);
});

test('S11 ⑬-3 꺼졌던 서버가 바뀐 비밀번호로 살아나는 순간 — 함께 접속하던 셋도 비밀번호는 하나씩 보낸다: 틀린 로그인은 한 번 · 맞는 비밀번호면 셋 다 통한다', { timeout: 60_000 }, async () => {
  for (const [pw, wrong] of [[NEW, 1], [OLD, 0]]) {
    reset(); T._resetSshLoginsForTest(); sd.pw.set('root', pw); const c = { cred_a: pwCred(OLD) }; const held = [];
    sd.gate = (go, s) => { if (sd.conns === 1) return s.destroy(); held.push(go); if (held.length === 3) { sd.gate = null; for (const x of held) x(); } return undefined; };   // 첫 접속은 끊긴다(서버가 꺼져 있다) → 기다리던 셋이 함께 접속하고, 셋이 다 붙은 순간 서버가 답하기 시작한다
    const out = await Promise.all([1, 2, 3, 4].map((i) => run(c, 'cred_a', { command: `echo ${i}` }))); assert.equal(sd.wrong, wrong, JSON.stringify(out.map((r) => r.reply))); assert.equal(sd.n.maxFlying, 1);
    if (wrong) assert.deepEqual(out.slice(1).map((r) => [r.status, STOPPED.test(r.reply)]).sort(), [['bad', false], ['bad', true], ['bad', true]]); else assert.deepEqual(out.slice(1).map((r) => r.status), ['ok', 'ok', 'ok'], JSON.stringify(out.map((r) => r.reply)));
  }
});

test('S11 ⑬-4 물러났다 돌아온 점검의 비밀은 새 자격이 아니다 — 접속하는 사이에 저장 계정을 고쳐 다른 점검이 통했어도, 이미 거부된 옛 비밀번호를 한 번 더 보내지 않는다', { timeout: 60_000 }, async () => {
  sd.pw.set('root', NEW); const held = []; sd.gate = (go, s) => (sd.conns === 1 ? s.destroy() : held.push(go));   // 첫 접속은 끊기고, 기다리던 셋은 붙은 채 시험이 놓아줄 때까지 기다린다
  const out = [1, 2, 3, 4].map((i) => run({ cred_a: pwCred(OLD) }, 'cred_a', { command: `echo ${i}` })); await until(() => held.length === 3, '셋의 접속'); sd.gate = null;
  assert.equal((await run({ cred_a: pwCred(NEW) })).status, 'ok', '고친 저장 계정의 점검'); held[0](); await until(() => sd.wrong === 1, '옛 값의 거부'); await new Promise((r) => { setTimeout(r, 100); }); held[1](); held[2]();
  const replies = (await Promise.all(out)).map((r) => r.reply); assert.equal(sd.wrong, 1, JSON.stringify(replies)); assert.equal(replies.filter((r) => STOPPED.test(r)).length, 2);
});

test('S11 ⑭ 답이 없는 서버 — 시한이 짧은 점검은 자기 시한에 끝난다(거부를 들을 시간까지 붙잡지 않는다 — 비밀번호를 보낸 뒤에만 더 듣는다) · 시한 뒤에 로그인이 통하면 명령은 보내지 않는다', { timeout: 60_000 }, async () => {
  sd.mute = true; const order = []; const go = (id, timeoutMs) => run({ [id]: pwCred(NEW, id) }, id, { timeoutMs }).then((r) => { order.push(r.reply); return r; });
  await Promise.all([go('cred_a', 3_000), go('cred_b', 1_000)]); assert.deepEqual(order, ['SSH 실행 타임아웃(1초)', 'SSH 실행 타임아웃(3초)'], '예전에는 둘 다 15초를 채워 먼저 간 것이 먼저 끝났다');
  sd.mute = false; sd.pw.set('root', NEW); sd.delayMs = 1_500; const slow = await run({ cred_a: pwCred(NEW) }, 'cred_a', { timeoutMs: 1_000 });
  assert.equal(slow.reply, 'SSH 실행 타임아웃(1초)'); assert.equal(sd.n.execs, 0, '시한이 지난 점검의 명령은 보내지 않는다');
  // 명령이 시한을 넘기면 그때 세션을 끊는다 — 시한은 로그인부터 명령까지다(나중에 시작한 1초짜리가 먼저 끝난다)
  sd.delayMs = 0; sd.hold = () => new Promise(() => {}); sd.pw.set('cred_a', NEW); sd.pw.set('cred_b', NEW); order.length = 0; await Promise.all([go('cred_a', 3_000), go('cred_b', 1_000)]); assert.deepEqual(order, ['SSH 실행 타임아웃(1초)', 'SSH 실행 타임아웃(3초)']);
});

test('S11 ⑭-2 sshExec 의 선택 인자 — 통한 순간은 명령을 보내기 전에 한 번 알린다(알림이 던져도 결과는 그대로) · 거부 · 끊김에는 부르지 않는다 · 시한이 짧아도 명령에 그 시한을 다 준다 · 통한 뒤의 오류 글자로 거부를 말하지 않는다', { timeout: 60_000 }, async () => {
  const { sshExec } = await import('../src/rma/exec.js'); const go = (over = {}, o = {}, pw = NEW) => sshExec({ host: HOST, port: PORT, command: 'true', timeoutMs: 20_000, ...over }, pwCred(pw), o); sd.pw.set('root', NEW); const at_ = []; const onLogin = () => { at_.push(sd.n.execs); throw new Error('알림 오류'); };
  assert.equal((await go({}, { onLogin })).ok, true); assert.deepEqual(at_, [0], '명령보다 먼저 · 한 번'); assert.equal((await go({}, { onLogin }, OLD)).reason, 'SSH 인증 실패(계정/비밀번호/키 확인)'); sd.drop = true; assert.equal((await go({}, { onLogin })).ok, false); sd.drop = false; assert.equal(at_.length, 1);
  sd.hold = () => new Promise((r) => { setTimeout(r, 1_500); }); assert.equal((await go({ timeoutMs: 6_000 }, { verdictMs: 15_000 })).ok, true, '예전 셈(시한 − 5초)이면 1초에 끊겼다'); sd.hold = null;
  sd.bigOutput = true; const big = await go({ command: 'echo All configured authentication methods failed' }); assert.match(big.reason, /출력 상한/); assert.doesNotMatch(big.reason, /SSH 인증 실패/);
  sd.bigOutput = false; const wrong = sd.wrong; const held = await go({}, { beforePassword: () => false }, OLD); assert.equal(held.held, true); assert.equal(sd.wrong, wrong, '보내지 않았다'); assert.equal('held' in await go({}, { beforePassword: () => undefined }, OLD), false); assert.equal(sd.wrong, wrong + 1, '막지 않으면 보낸다');
});

/* ── 에이전트(rma/agent.js) — 실제 스케줄 · 실제 잡 처리 · 계정 브로커(자격 캐시가 시험 사이에 남으므로 저장 계정 id 를 시험마다 따로 쓴다) ── */
let seq = 0;
const schedule = (tests) => A.applySchedule({ version: (seq += 1), assignKey: `k${seq}`, tests: tests.map((x) => ({ id: x.id, test: 'ssh', args: { host: HOST, port: PORT, credentialId: x.cred || 'cred_a', command: x.command || 'true', timeoutMs: 20_000 }, intervalSec: 300, enabled: true })) }, { password: '' });
/** 주기 한 번 — 그 사이 회신에 쌓인 것을 돌려준다. */
const tick = async () => { const n = A._outboxForTest().length; await A.tickSchedule(Date.now() + 3_600_000); return A._outboxForTest().slice(n); };
const job = (args, secret) => A.handleJob({ reqId: `r${(seq += 1)}`, cmd: 'ssh-exec', args: { host: HOST, port: PORT, command: 'true', ...args }, ...(secret ? { secret } : {}) }, { password: '' });

test('S11 ⑦ 에이전트 — 같은 대상 · 계정의 점검 셋을 네 주기 돌려도 틀린 로그인은 한 번 · 거부된 자격은 곧바로 버려 중앙에서 고친 값을 다음 주기에 받는다', async () => {
  sd.pw.set('root', NEW); broker.creds.set('cred_e7', pwCred(OLD)); schedule([{ id: 'a1', cred: 'cred_e7' }, { id: 'a2', cred: 'cred_e7' }, { id: 'a3', cred: 'cred_e7', command: 'id' }]);
  const first = await tick(); assert.equal(first.length, 3); assert.ok(first.every((r) => r.status === 'bad'));
  assert.equal(sd.wrong, 1); broker.creds.set('cred_e7', pwCred(NEW));   // 중앙에서 저장 계정을 고쳤다(엣지 캐시는 기본 10분)
  assert.deepEqual((await tick()).map((r) => r.status), ['ok', 'ok', 'ok'], '캐시에 남은 옛 값을 10분 동안 쥐고 있지 않는다'); assert.equal(sd.wrong, 1);
  const h = broker.hits; await tick(); await tick(); assert.equal(broker.hits, h, '통하는 동안에는 캐시를 그대로 쓴다(브로커를 주기마다 부르지 않는다)');
});

test('S11 ⑦-2 멈춘 채 여러 주기가 지난 뒤에 저장 계정을 고쳤으면 — 연결 테스트가 그 자리에서 새 값을 받아 접속하고, 다음 주기부터 다시 점검한다(캐시의 옛 값을 기다리지 않는다)', async () => {
  sd.pw.set('root', NEW); broker.creds.set('cred_e72', pwCred(OLD)); schedule([{ id: 'a1', cred: 'cred_e72' }]); for (let i = 0; i < 4; i += 1) assert.equal((await tick())[0].status, 'bad');
  broker.creds.set('cred_e72', pwCred(NEW)); assert.equal((await job({ credentialId: 'cred_e72' })).ok, true); assert.equal((await tick())[0].status, 'ok'); assert.equal(sd.wrong, 1); assert.equal(broker.hits, 3, '멈춰 있는 동안 주기마다 묻지 않는다(인출마다 중앙 감사 로그에 한 줄이 남는다)');
});

test('S11 ⑦-3 저장 계정을 고치는 순간 — 고치기 전에 물은 인출의 답이 나중에 와도 옛 값을 쓰지 않는다(캐시도 옛 값으로 돌아가지 않는다)', { timeout: 60_000 }, async () => {
  sd.pw.set('root', NEW); broker.creds.set('cred_e73', pwCred(OLD)); schedule([{ id: 'a1', cred: 'cred_e73' }]); assert.equal((await tick())[0].status, 'bad'); assert.equal(sd.wrong, 1);
  let free; const late = new Promise((r) => { free = r; }); const h = broker.hits; broker.gate = () => (broker.hits === h + 1 ? late : null); const n = A._outboxForTest().length; A.tickSchedule(Date.now() + 3_600_000); await until(() => broker.hits === h + 1, 'a1 의 인출');
  broker.creds.set('cred_e73', pwCred(NEW)); schedule([{ id: 'a1', cred: 'cred_e73' }, { id: 'a2', cred: 'cred_e73' }]); A.tickSchedule(Date.now() + 3_600_000); await until(() => A._outboxForTest().length === n + 1, 'a2 의 회신'); free(); await until(() => A._outboxForTest().length === n + 2, 'a1 의 회신');
  assert.deepEqual(A._outboxForTest().slice(n).map((r) => [r.id, r.status]), [['a2', 'ok'], ['a1', 'ok']]); assert.equal(sd.wrong, 1); const again = broker.hits; assert.deepEqual((await tick()).map((r) => r.status), ['ok', 'ok']); assert.equal(broker.hits, again, '캐시에는 고친 값이 있다');
});

test('S11 ⑧ 수동 실행은 막지 않는다 — 서버를 옛 값으로 되돌린 뒤 저장 계정으로 통하면 정지가 풀린다 · 1회 입력의 다른 비밀번호가 통한 것으로는 풀리지 않는다', async () => {
  sd.pw.set('root', NEW); broker.creds.set('cred_e8', pwCred(OLD)); schedule([{ id: 'b1', cred: 'cred_e8' }]); await tick(); assert.match((await tick())[0].reply, STOPPED);
  const m = await job({ credentialId: 'cred_e8' }); assert.equal(m.ok, false); assert.match(m.reason, /SSH 인증 실패/, '멈춰 있어도 사람이 누른 것은 나간다'); assert.equal(sd.wrong, 2);
  const once = await job({ username: 'root' }, { username: 'root', password: NEW }); assert.equal(once.ok, true, once.reason);
  assert.match((await tick())[0].reply, STOPPED, '다른 비밀번호가 통한 것은 저장 계정이 맞다는 뜻이 아니다'); assert.equal(sd.wrong, 2);
  sd.pw.set('root', OLD); const ok = await job({ credentialId: 'cred_e8' }); assert.equal(ok.ok, true, ok.reason);
  assert.equal((await tick())[0].status, 'ok', '연결 테스트가 통과했으니 예약 점검도 다시 돈다'); assert.equal(sd.wrong, 2);
});

test('S11 ⑨ 수동 실행은 저장 계정을 늘 새로 받는다(고쳤는지 확인하는 길) · 저장 계정의 수동 거부는 예약 점검이 같은 값을 또 보내지 않게 하고, 1회 입력의 거부는 예약 점검을 멈추지 않는다', async () => {
  sd.pw.set('root', NEW); broker.creds.set('cred_e9', pwCred(NEW)); schedule([{ id: 'c1', cred: 'cred_e9' }]); assert.equal((await tick())[0].status, 'ok');   // 맞는 값이 캐시에 있다
  sd.pw.set('root', OLD); const typed = await job({ username: 'root' }, { username: 'root', password: NEW }); assert.match(typed.reason, /SSH 인증 실패/); assert.equal(sd.wrong, 1);   // 서버를 아직 바꾸기 전에 새 값을 손으로 넣어 봤다
  sd.pw.set('root', NEW); assert.equal((await tick())[0].status, 'ok', '1회 입력의 거부로는 예약 점검을 멈추지 않는다 — 저장 계정과 값이 같아도'); assert.equal(sd.wrong, 1);
  broker.creds.set('cred_e9', pwCred(OLD));   // 중앙에서 잘못 고쳤다 — 연결 테스트가 캐시의 옛 값(맞는 값)으로 '통과' 라고 하면 안 된다
  const t = await job({ credentialId: 'cred_e9' }); assert.equal(t.ok, false, '방금 저장한 값으로 확인한다'); assert.equal(sd.wrong, 2);
  assert.match((await tick())[0].reply, STOPPED); assert.equal(sd.wrong, 2, '수동 실행에서 이미 거부된 값이다');
  await job({ credentialId: 'cred_e9' }); broker.creds.set('cred_e9', pwCred(NEW)); assert.equal((await tick())[0].status, 'ok', '연결 테스트가 거부된 뒤 저장 계정을 고치면 다음 주기가 고친 값을 받는다(거부된 값을 캐시에 쥐고 있지 않는다)');
});

test('S11 ⑮ 칸 — 앞 점검의 로그인을 기다리는 점검은 동시 점검 칸(기본 4)을 쥐지 않는다: 답이 늦은 서버의 점검 여섯이 기다리는 동안 다른 계정의 점검이 돈다 · 함께 도는 수는 상한 안', { timeout: 60_000 }, async () => {
  sd.pw.set('root', NEW); sd.pw.set('ops', NEW); broker.creds.set('cred_e15', pwCred(NEW)); broker.creds.set('cred_o15', pwCred(NEW, 'ops'));
  let other; const ran = new Promise((r) => { other = r; }); sd.answer = (u) => (u === 'root' ? ran : until(() => sd.n.flying === 2, 'root 의 비밀번호'));   // root 의 답은 ops 의 회신이 온 뒤에야 온다
  schedule([...[1, 2, 3, 4, 5, 6].map((i) => ({ id: `p${i}`, cred: 'cred_e15', command: `echo ${i}` })), { id: 'p7', cred: 'cred_o15' }]);
  const n = A._outboxForTest().length; const rows = () => A._outboxForTest().slice(n); A.tickSchedule(Date.now() + 3_600_000);
  await until(() => rows().length === 1, '다른 계정의 점검'); assert.deepEqual([rows()[0].id, sd.n.maxFlying], ['p7', 2], 'root 의 로그인 하나가 답을 기다리는 동안 끝났다'); other(); await until(() => rows().length === 7, '일곱 점검의 회신');
  assert.deepEqual(rows().map((r) => r.status), Array(7).fill('ok'));
  // 명령을 잡아 두고 여덟을 돌리면 — 함께 열린 것은 늘 네 개다(칸을 내놓았다 다시 받아도 상한을 넘지 않는다)
  sd.answer = null; const held = []; sd.hold = () => new Promise((r) => { held.push(r); });
  schedule([1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ id: `q${i}`, cred: 'cred_e15', command: `echo ${i}` }))); const m = A._outboxForTest().length; sd.n.maxOpen = 0; A.tickSchedule(Date.now() + 3_600_000);
  for (const what of ['앞의 넷', '뒤의 넷']) { await until(() => held.length >= 4, what); await new Promise((r) => { setTimeout(r, 200); }); assert.equal(held.length, 4, '다섯째는 칸이 날 때까지 기다린다'); for (const end of held.splice(0)) end(); }
  await until(() => A._outboxForTest().length === m + 8, '여덟 점검의 회신'); assert.ok(A._outboxForTest().slice(m).every((r) => r.status === 'ok')); assert.equal(sd.n.maxOpen, 4);
});

test('S11 ⑮-2 칸을 내놓는 순간 — 다시 받으려고 줄 선 점검이 먼저 간다 · 그 사이 스케줄에서 빠진 점검은 돌리지 않는다', { timeout: 60_000 }, async () => {
  const names = ['h1', 'h2', 'k', 'x', 'h3', 'h4', 'j']; for (const u of names) { sd.pw.set(u, NEW); broker.creds.set(`cred_${u}`, pwCred(NEW, u)); }
  const go = {}; const wait = (name) => new Promise((r) => { go[name] = r; }); const [brokerX, brokerJ, k, x, j, ends] = ['brokerX', 'brokerJ', 'k', 'x', 'j', 'ends'].map(wait); const logins = { k, x, j };
  broker.gate = (id) => (id === 'cred_x' && broker.hits <= 5 ? brokerX : id === 'cred_j' ? brokerJ : null); sd.answer = (u) => logins[u] || Promise.resolve(); sd.hold = () => ends;   // 통한 명령은 놓아줄 때까지 돈다
  const due = (...list) => { schedule(list.map(([id, cred]) => ({ id, cred: `cred_${cred}`, command: id }))); }; const n = A._outboxForTest().length; const done = () => A._outboxForTest().slice(n).map((r) => `${r.id} ${r.status}`).sort();
  // k1 의 로그인을 기다리느라 k2 가 칸을 내놓고 x1 이 그 칸을 받는다(x1 은 계정 인출에서 멈춰 있다) → k1 이 통하면 k2 는 칸이 없어 줄을 선다
  due(['k1', 'k'], ['k2', 'k'], ['h1', 'h1'], ['h2', 'h2'], ['x1', 'x'], ['late', 'h1']); A.tickSchedule(Date.now() + 3_600_000);
  await until(() => sd.n.execs === 2 && broker.hits === 5, 'h1 · h2 의 명령과 x1 의 계정 인출'); go.k(); await until(() => sd.n.ran.includes('k1'), 'k1 의 명령');
  const man = A.handleJob({ reqId: `r${(seq += 1)}`, cmd: 'ssh-exec', timeoutMs: 12_000, args: { host: HOST, port: PORT, command: 'man', credentialId: 'cred_x' } }, { password: '' }); await until(() => sd.n.flying === 1, '사람이 누른 로그인');
  go.brokerX(); await until(() => sd.n.execs === 4, 'x1 이 사람의 로그인을 기다리느라 내놓은 칸'); assert.equal(sd.n.ran[3], 'k2', '줄 선 것이 아직 시작하지 않은 점검(late)보다 먼저다');
  go.x(); go.ends(); await man; await until(() => done().length === 5, '다섯 점검의 회신'); assert.deepEqual(done(), ['h1 ok', 'h2 ok', 'k1 ok', 'k2 ok', 'x1 ok']);
  // 칸이 없어 남은 점검(gone)이 스케줄에서 빠지면 — 그 뒤에 칸이 나도 돌리지 않는다
  sd.n.ran = []; due(['j1', 'j'], ['j2', 'j'], ['h3', 'h3'], ['h4', 'h4'], ['gone', 'h1']); A.tickSchedule(Date.now() + 3_600_000); await until(() => sd.n.ran.length === 2, 'h3 · h4 의 명령');
  due(['j1', 'j'], ['j2', 'j'], ['h3', 'h3'], ['h4', 'h4']); go.brokerJ(); await until(() => sd.n.flying === 1, 'j1 의 로그인'); await new Promise((r) => { setTimeout(r, 200); }); assert.deepEqual(sd.n.ran.sort(), ['h3', 'h4']);
  go.j(); await until(() => done().length === 9, '넷의 회신'); assert.equal(sd.n.ran.includes('gone'), false);
});

test('S11 ⑯ 사람이 누른 긴 명령(ssh-exec)도 로그인이 통한 순간 예약 점검을 보낸다', { timeout: 60_000 }, async () => {
  sd.pw.set('root', NEW); broker.creds.set('cred_e16', pwCred(NEW)); schedule([{ id: 'm1', cred: 'cred_e16' }]); sd.hold = meet(2);   // 점검의 명령이 와야 사람이 누른 명령이 끝난다
  const man = A.handleJob({ reqId: `r${(seq += 1)}`, cmd: 'ssh-exec', timeoutMs: 12_000, args: { host: HOST, port: PORT, command: 'long', credentialId: 'cred_e16' } }, { password: '' });
  await until(() => sd.n.execs === 1, '사람이 누른 명령'); assert.equal((await tick())[0].status, 'ok'); const r = await man; assert.equal(r.ok, true, r.reason);
});

test('S11 ⑩ 비밀 · 계정 이름은 회신 · 콘솔 · 설정 폴더 어디에도 없다 — 정지 기록은 메모리에만 있다', async () => {
  sd.pw.set('svcacct', NEW); broker.creds.set('cred_e10', pwCred(OLD, 'svcacct'));
  const seen = []; const real = { log: console.log, warn: console.warn, error: console.error }; for (const k of Object.keys(real)) console[k] = (...a) => { seen.push(a.map(String).join(' ')); };
  let rows; try { schedule([{ id: 'd1', cred: 'cred_e10' }]); rows = [...await tick(), ...await tick()]; } finally { Object.assign(console, real); }
  const files = fs.readdirSync(process.env.CONFIG_DIR, { recursive: true }).map((f) => path.join(process.env.CONFIG_DIR, f)).filter((f) => fs.statSync(f).isFile());
  const all = [JSON.stringify(rows), seen.join('\n'), ...files.map((f) => fs.readFileSync(f, 'latin1'))].join('\n');
  assert.match(rows[1].reply, STOPPED); assert.ok(seen.some((l) => /d1/.test(l) && /거부/.test(l)), '엣지 콘솔에도 한 줄 남는다(무음 정지 금지)');
  for (const s of [OLD, 'svcacct']) assert.ok(!all.includes(s), '비밀 · 계정 이름이 어딘가에 남았다');
  assert.deepEqual(files.map((f) => path.basename(f)).filter((n) => /stop/i.test(n)), []);
});

/* ── 로그인 문(openSshLogin) — 기다림과 기억 상한 ── */
/** 약속이 지금 끝나 있는가(미세 작업 · 타이머 몇 번을 흘려 보고 본다 — 시간 단언이 아니다). */
const settledNow = async (p) => { let done = false; p.then(() => { done = true; }); for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); return done; };

test('S11 ⑪ 기다림 — 앞 점검의 판정 전에는 기다린다 · 통했으면 하나씩 가고(그 사이에 바뀌어도 틀리는 것은 하나) 연결 실패면 기다리던 것이 함께 간다 · 앞 점검의 명령이 길면 판정을 들을 시간까지만 · 사람이 누른 것은 기다리지 않는다', { timeout: 30_000 }, async () => {
  const s = pwCred(OLD); const three = () => [1, 2, 3].map(() => T.openSshLogin(at('10.0.0.5'), s)); const now = (list) => Promise.all(list.map(settledNow));
  const one = await T.openSshLogin(at('10.0.0.5'), s); const dead = three(); assert.deepEqual(await now(dead), [false, false, false], '판정 전 — 보내지 않고 기다린다');
  assert.equal(await settledNow(T.openSshLogin(at('10.0.0.6'), s)), true, '다른 대상은 기다리지 않는다'); assert.equal(await settledNow(T.openSshLogin(at('10.0.0.5'), pwCred(NEW))), true, '다른 비밀도 기다리지 않는다');
  one.settle(DEAD); const went = await Promise.all(dead); assert.ok(went.every((x) => !x.stop && x.settle), '연결 실패 — 셋 다 간다(죽은 서버에 점검 수만큼 줄 서지 않는다)'); for (const x of went) x.settle();
  // 통했으면 하나씩 — 앞 점검의 명령이 도는 사이에 비밀번호가 바뀌어도 틀리는 것은 하나다
  const two = await T.openSshLogin(at('10.0.0.5'), s); const live = three(); assert.deepEqual(await now(live), [false, false, false]); two.settle(OKR); assert.deepEqual(await now(live), [true, false, false], '다음 하나만 간다');
  (await live[0]).settle(REJ); assert.ok((await Promise.all(live.slice(1))).every((x) => x.stop), '그 하나가 거부되면 나머지는 보내지 않는다');
  // 1회 입력이 같은 값으로 거부된 뒤에도 하나씩이다(그 거부는 기록하지 않지만, 기다리던 것이 한꺼번에 틀리지 않는다)
  const typed = await T.openSshLogin(at('10.0.0.8', { credentialId: undefined }), s, { manual: true }); const q = [1, 2, 3].map(() => T.openSshLogin(at('10.0.0.8'), s)); assert.deepEqual(await now(q), [false, false, false]); assert.equal(typed.settle(REJ), 'rejected'); assert.deepEqual(await now(q), [true, false, false]);
  (await q[0]).settle(REJ); assert.ok((await Promise.all(q.slice(1))).every((x) => x.stop));
  // 사람이 누른 것은 기다리지도 막히지도 않는다 · 앞 점검이 끝나지 않아도(긴 명령) 판정을 들을 시간이 지나면 간다
  const p = await T.openSshLogin(at('10.0.0.7'), s, { waitMs: 200 }); const man = T.openSshLogin(at('10.0.0.7'), s, { manual: true }); assert.equal(await settledNow(man), true);
  const late = await T.openSshLogin(at('10.0.0.7'), s); assert.equal(typeof late.settle, 'function'); p.settle(OKR); late.settle(); (await man).settle();
  const stuck = await T.openSshLogin(at('10.0.0.11'), s, { waitMs: 100 }); const q3 = [1, 2, 3].map(() => T.openSshLogin(at('10.0.0.11'), s)); assert.deepEqual(await now(q3), [false, false, false]); await new Promise((r) => { setTimeout(r, 120); });
  assert.deepEqual(await now(q3), [true, true, true], '판정을 들을 시간이 지나면 셋이 함께 접속한다 — 답이 없는 서버 앞에 한 줄로 서지 않는다'); stuck.settle();
  // 사람이 누른 로그인이 사이에 끼어도 먼저 간 점검의 판정을 계속 기다린다(앞자리를 뺏으면 기다리던 것이 함께 틀린다)
  const c1 = await T.openSshLogin(at('10.0.0.9'), s); const m = await T.openSshLogin(at('10.0.0.9', { credentialId: undefined }), s, { manual: true }); const c2 = T.openSshLogin(at('10.0.0.9'), s);
  assert.equal(await settledNow(c2), false); m.settle(REJ); assert.equal(await settledNow(c2), false); c1.settle(REJ); assert.ok((await c2).stop);
});

test('S11 ⑪-2 로그인이 통한 순간(passed) 다음 점검이 하나씩 간다 — 그 명령이 오래 도는 사이에 비밀번호가 바뀌어도 틀리는 것은 하나 · 그 명령이 나중에 어떻게 끝나든 그 사이의 거부를 지우지 않는다', { timeout: 30_000 }, async () => {
  const s = pwCred(OLD); const host = at('10.0.0.7'); const now = (list) => Promise.all(list.map(settledNow)); const long = await T.openSshLogin(host, s); const next = [1, 2, 3].map(() => T.openSshLogin(host, s));
  assert.deepEqual(await now(next), [false, false, false]); long.passed(); assert.deepEqual(await now(next), [true, false, false], '명령이 끝나기를 기다리지 않는다');
  (await next[0]).settle(REJ); assert.ok((await Promise.all(next.slice(1))).every((x) => x.stop));
  assert.equal(long.settle(OKR), 'ok'); assert.ok((await T.openSshLogin(host, s)).stop, '그 성공은 로그인하던 때의 이야기다 — 그 뒤의 거부가 새 소식이다');
  const man = await T.openSshLogin(host, s, { manual: true }); man.passed(); assert.equal((await T.openSshLogin(host, s)).stop, undefined, '거부 뒤에 통한 로그인은 명령이 끝나기 전이라도 푼다'); assert.equal(man.settle(REJ), 'ok', '통한 뒤에는 명령의 오류 글자로 멈추지 않는다'); assert.equal((await T.openSshLogin(host, s, { manual: true })).stop, undefined);
  // 멈췄는가를 묻는 자리(중앙에 알린다) — 점검에 인자가 없어도 던지지 않는다(던지면 폴이 통째로 멈춘다)
  T._resetSshLoginsForTest(); assert.equal(T.sshLoginStopped(host), false); (await T.openSshLogin(host, s)).settle(REJ); assert.equal(T.sshLoginStopped({ ...host, host: host.host.toUpperCase(), port: String(host.port) }), true); assert.equal(T.sshLoginStopped({ ...host, credentialId: 'cred_z' }), false); for (const bad of [undefined, null, {}, 'x']) assert.equal(T.sshLoginStopped(bad), false);
});

test('S11 ⑪-3 함께 접속한 점검도 비밀번호는 하나씩 — 먼저 붙은 것이 먼저 보내고, 나머지는 보내지 않고 물러나 그 판정을 기다린다 · 사람이 누른 로그인이 도는 동안에도 보내지 않는다', { timeout: 30_000 }, async () => {
  const s = pwCred(OLD); const host = at('10.0.0.4'); const open = (o) => T.openSshLogin(host, s, o); const HELD = { exitCode: null, timedOut: true, held: true, reason: 'SSH 접속 취소(타임아웃)' };
  const one = await open(); const wait = [1, 2, 3].map(() => open()); assert.deepEqual(await Promise.all(wait.map(settledNow)), [false, false, false]); one.settle(DEAD); const [a, b, c] = await Promise.all(wait);
  assert.deepEqual([b.sending(), a.sending(), c.sending()], [true, false, false], '연 순서가 아니라 붙은 순서다'); assert.equal(a.settle(HELD), 'held'); const again = open(); assert.equal(await settledNow(again), false, '문 앞에서 다시 기다린다');
  b.settle(REJ); assert.ok((await again).stop); assert.equal(c.sending(), false, '접속하는 사이에 거부됐으면 보내지 않는다'); assert.equal(c.settle(HELD), 'held'); assert.equal((await open()).stop.attempts, 1, '물러난 것은 거부로 세지 않는다');
  T._resetSshLoginsForTest(); const x = await open(); const man = await open({ manual: true }); assert.equal(x.sending(), true, '먼저 와 있던 점검은 사람이 누른 것 때문에 물러나지 않는다'); x.settle(DEAD); man.settle();
  const man2 = await open({ manual: true }); const y = open(); assert.equal(await settledNow(y), false); man2.settle(DEAD); assert.equal((await y).sending(), true);
  T._resetSshLoginsForTest(); const old = await open({ waitMs: 1 }); await new Promise((r) => { setTimeout(r, 20); }); const man3 = await open({ manual: true }); assert.equal(old.sending(), false, '사람이 누른 로그인은 비밀번호를 보냈는지 알 수 없다 — 보낸 것으로 보고 물러난다'); man3.passed(); assert.equal(old.sending(), true);
  T._resetSshLoginsForTest(); const e1 = await open({ waitMs: 200 }); const e2 = await open(); assert.equal(e1.sending(), true); assert.equal(e2.sending(), false); await new Promise((r) => { setTimeout(r, 220); }); assert.equal(e2.sending(), true, '판정을 들을 시간이 지난 로그인은 막지 않는다');
  // 보낸 것의 판정을 들을 시간은 보낸 때부터다 — 접속이 오래 걸린 로그인의 비밀번호를 기다리던 것이 앞질러 보내지 않는다
  T._resetSshLoginsForTest(); const slow = await open({ waitMs: 200 }); const w = open(); await new Promise((r) => { setTimeout(r, 150); }); assert.equal(slow.sending(), true); await new Promise((r) => { setTimeout(r, 120); }); assert.equal(await settledNow(w), false); slow.settle(REJ); assert.ok((await w).stop);
});

test('S11 ⑫ 정지 기억은 상한이 있다 — 넘치면 가장 오래 묻지 않은 것부터 잊고, 매 주기 묻는 대상의 정지는 남는다', async () => {
  const s = pwCred(OLD); const reject = async (h) => { const x = await T.openSshLogin(at(h), s); x.settle?.(REJ); };
  await reject('h-keep'); for (let i = 0; i < T.SSH_STOP_MAX - 1; i += 1) await reject(`h${i}`);
  assert.ok((await T.openSshLogin(at('h-keep'), s)).stop, '물은 것은 최근 것이 된다'); for (let i = 0; i < 5; i += 1) await reject(`n${i}`);
  assert.ok((await T.openSshLogin(at('h-keep'), s)).stop); assert.ok((await T.openSshLogin(at('n4'), s)).stop); assert.equal((await T.openSshLogin(at('h0'), s)).stop, undefined, '가장 오래된 것은 잊는다');
});

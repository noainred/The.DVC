import './_isolateConfig.js';
/**
 * 한 번만 모드(`proxy/sshExec.js singlePasswordAttempt`)를 쓰는 pwrotate 밖의 호출부 — 서버가 **비밀번호를 받기 전에** 받아 준 로그인
 * (none 수락 · 질문 없는 keyboard-interactive — `onPasswordSent` 가 울리지 않음)을 '비밀번호가 통함' 으로 쓰지 않는다(pwrotateNoPw 와 같은 판정).
 *  · 표지 `sshaccess/loginMark.js markPwUnproven` — 계정 탐침(accountGate verdictOf · credGate credVerdict)은 'skip'(빠른 길 · 일괄 문을 열지 않음 · 거부 · 답 없음에도 넣지 않음)
 *  · 한 번 로그인(loginOnce — 연결 시험 · 거부 판정의 '다른 서버로 확인')은 kind 'pw-unasked'(성공이 아니다 — outcome 은 noteMiss)
 *  · 수집(bmstor collectServer · bmusage collectOsUsage)은 읽은 것은 그대로 돌려주고 표지만 단다 · 일괄 문의 '로그인 순간 대기자 풀기'(onLoggedIn)를 부르지 않는다
 *  · 진단 스냅샷은 정지 풀기 · 공통 계정의 통함에 넣지 않는다(ok · loggedIn 거짓)
 * 실제 ssh2 서버(127.0.0.1)와 실제 sshExec 로 본다. 서버 키는 `_sshKeyFixtures.js`.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ssh-nopw-callers-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
process.env.SSH_HOSTKEY_POLICY = 'observe';
process.env.SSRF_ALLOW_LOOPBACK = 'true';

const { Server } = (await import('ssh2')).default;
const { ed25519Key } = await import('./_sshKeyFixtures.js');
const LM = await import('../src/sshaccess/loginMark.js');
const { credVerdict } = await import('../src/sshaccess/credGate.js');
const { _gateVerdictForTest } = await import('../src/sshaccess/accountGate.js');
const { loginOnce, PW_UNASKED_REASON } = await import('../src/sshaccess/loginOnce.js');
const { collectServer, collectMany } = await import('../src/bmstor/collect.js');
const { collectOsUsage } = await import('../src/bmusage/collectors/osSsh.js');
const { runSnapshotLocal } = await import('../src/bmusage/snapshot/run.js');

/* ── 가짜 SSH 서버 — mode: 'none'(무엇이든 받아 줌) · 'ki-empty'(질문 없는 k-i) · 'pw'(password 만). 실행한 명령을 센다 ── */
const box = { mode: 'none', pw: 'Real#1', execNo: false, hang: false }; const execs = []; const conns = new Set();
const DF = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000000 400000 600000 40% /\n';
const srv = new Server({ hostKeys: [ed25519Key().pem] }, (c) => {
  conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', (x) => {
    if (box.mode === 'none') return x.accept();
    if (box.mode === 'ki-empty') return x.method === 'keyboard-interactive' ? x.prompt([], () => x.accept()) : x.reject(['keyboard-interactive']);
    if (x.method !== 'password') return x.reject(['password']);
    return x.password === box.pw ? x.accept() : x.reject(['password']);
  });
  c.on('ready', () => c.on('session', (acc) => { const s = acc(); s.on('exec', (ok, no, info) => { const cmd = String(info.command); execs.push(cmd.split(' ')[0]); if (box.execNo) return no(); if (box.hang) return void ok(); const st = ok(); st.write(/^df /.test(cmd) ? DF : cmd === 'echo ok' ? 'ok\n' : 'zzz\n'); st.exit(0); st.end(); }); }));
});
await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
after(async () => { for (const c of conns) { try { c.end(); } catch { /* */ } } await new Promise((r) => { srv.close(r); }); });
const PORT = srv.address().port;
const reset = (mode) => { box.mode = mode; box.execNo = false; box.hang = false; execs.length = 0; };

test('표지 — 비밀번호로 로그인했는데 보낸 적이 없을 때만 · 두 문의 판정은 skip(비밀번호 판정 아님) · 표지 없는 성공은 그대로 ok', () => {
  assert.equal(LM.pwUnprovenLogin({ privateKey: null, sent: false }), true);
  assert.equal(LM.pwUnprovenLogin({ privateKey: null, sent: true }), false);
  assert.equal(LM.pwUnprovenLogin({ privateKey: 'KEY', sent: false }), false, '키 로그인은 키가 근거다');
  const o = { ok: true }; assert.equal(LM.markPwUnproven(o), o, '그대로 돌려준다(모양을 바꾸지 않는다)'); assert.deepEqual(Object.keys(o), ['ok']);
  assert.equal(LM.wasPwUnproven(o), true); assert.equal(LM.wasPwUnproven({ ok: true }), false); assert.equal(LM.wasPwUnproven({ pwUnproven: true }), true);
  assert.equal(credVerdict(o), 'skip', '수정 전: ok(같은 비밀번호의 나머지 서버를 풀어 보냈다)');
  assert.equal(credVerdict(LM.markLoggedIn(LM.markPwUnproven({ ok: false }))), 'skip', '로그인 뒤 실패도');
  assert.equal(credVerdict({ ok: true }), 'ok');
  assert.equal(_gateVerdictForTest(LM.markPwUnproven({ ok: true })), 'skip', '수정 전: ok(공통 계정의 빠른 길이 열렸다)');
  assert.equal(_gateVerdictForTest(LM.markPwUnproven(LM.markLoggedIn({ ok: false }))), 'skip');
  assert.equal(_gateVerdictForTest({ ok: true }), 'ok');
  assert.equal(_gateVerdictForTest(LM.markLoggedIn({ ok: false })), 'ok');
});

test('한 번 로그인(연결 시험 · 거부 판정의 다른 서버 확인) — 묻지 않고 받아 주면 pw-unasked(성공 아님 · 명령 0) · 비밀번호로 들어가면 ok', async () => {
  const s = { id: 'nopw-1', host: '127.0.0.1', port: PORT, vcenterId: '' };
  for (const mode of ['none', 'ki-empty']) {
    reset(mode);
    const r = await loginOnce(s, { candidate: { username: 'root', password: 'Wrong#1' } });
    assert.deepEqual([r.ok, r.kind, r.reason], [false, 'pw-unasked', PW_UNASKED_REASON], `${mode}: 수정 전 ok`);
    assert.equal(r.passwordSent, undefined, '보낸 뒤 모름이 아니다'); assert.equal(r.loggedIn, undefined, '로그인 뒤 실패로 세지 않는다(그 판정은 통함이다)');
    assert.deepEqual(execs, [], `${mode}: 명령 0`);
  }
  reset('pw');
  assert.deepEqual([(await loginOnce(s, { candidate: { username: 'root', password: 'Real#1' } })).kind, execs], ['ok', ['echo']]);
  assert.equal((await loginOnce(s, { candidate: { username: 'root', password: 'Wrong#1' } })).kind, 'auth-rejected');
  assert.match(PW_UNASKED_REASON, /sshd/); assert.equal(/[`0-9]/.test(PW_UNASKED_REASON), false);
});

test('스토리지 수집(bmstor) — 묻지 않고 받아 준 로그인: 읽은 결과는 그대로 · 표지 · 일괄 문의 로그인 순간 풀기를 부르지 않는다 · 펼친 결과(collectMany)도 표지를 잇는다', async () => {
  const server = { id: 'bm-n1', host: '127.0.0.1', port: PORT, username: 'root', password: 'Wrong#1', mounts: ['/'] };
  for (const mode of ['none', 'ki-empty']) {
    reset(mode); let logged = 0; let sent = 0;
    const r = await collectServer(server, { onLoggedIn: () => { logged += 1; }, onPasswordSent: () => { sent += 1; } });
    assert.equal(r.ok, true, `${mode}: 읽은 것은 사실이다`); assert.equal(r.mounts.length, 1);
    assert.deepEqual([LM.wasPwUnproven(r), logged, sent], [true, 0, 0], `${mode}: 수정 전 표지 없음 · onLoggedIn 1`);
    const [m] = await collectMany([server]);
    assert.deepEqual([m.ok, m.id, LM.wasPwUnproven(m)], [true, 'bm-n1', true]);
  }
  // 로그인 뒤 명령이 거절됐다(예외 길) — 로그인 뒤 실패 표시와 함께 단다(수정 전: '로그인은 됐다' 만 남아 계정 탐침이 통함으로 봤다)
  reset('none'); box.execNo = true;
  const thrown = await collectServer(server);
  assert.deepEqual([thrown.ok, LM.wasLoggedIn(thrown), LM.wasPwUnproven(thrown), credVerdict(thrown)], [false, true, true, 'skip']);
  reset('pw'); let logged = 0;
  const ok = await collectServer({ ...server, password: 'Real#1' }, { onLoggedIn: () => { logged += 1; } });
  assert.deepEqual([ok.ok, LM.wasPwUnproven(ok), logged], [true, false, 1]);
});

test('사용률 수집(bmusage) — 묻지 않고 받아 준 로그인: 로그인 뒤 결과에 표지 · 로그인 순간 풀기를 부르지 않는다', async () => {
  const osHost = { host: '127.0.0.1', port: PORT, username: 'root', password: 'Wrong#1', mounts: ['/'] };
  reset('none'); let logged = 0;
  const r = await collectOsUsage(osHost, { onLoggedIn: () => { logged += 1; } });
  assert.equal(LM.wasLoggedIn(r) || r.ok === true, true, '로그인은 됐다(읽은 형식은 이 시험과 무관)');
  assert.deepEqual([LM.wasPwUnproven(r), logged], [true, 0], '수정 전: 표지 없음 · onLoggedIn 1');
  reset('none'); box.execNo = true;
  const thrown = await collectOsUsage(osHost);
  assert.deepEqual([thrown.ok, LM.wasLoggedIn(thrown), LM.wasPwUnproven(thrown)], [false, true, true], '명령 거절도 표지');
  // 로그인 뒤 명령이 답하지 않아 호출자 시한이 세션을 끊었다(예외 길)
  reset('none'); box.hang = true; const ac = new AbortController(); setTimeout(() => ac.abort(), 400);
  const cut = await collectOsUsage(osHost, { signal: ac.signal });
  assert.deepEqual([cut.ok, LM.wasLoggedIn(cut), LM.wasPwUnproven(cut)], [false, true, true], '예외 길도 표지');
  reset('pw'); logged = 0;
  const p = await collectOsUsage({ ...osHost, password: 'Real#1' }, { onLoggedIn: () => { logged += 1; } });
  assert.deepEqual([LM.wasPwUnproven(p), logged], [false, 1]);
});

test('진단 스냅샷 — 묻지 않고 받아 준 로그인은 정지 풀기 · 공통 계정의 통함에 넣지 않는다(ok · loggedIn 거짓)', async () => {
  const seen = [];
  const deps = {
    db: async () => ({ snapshotStoreAvailable: async () => true, snapshotCountSince: async () => 0, snapshotPrune: async () => {}, snapshotInsert: async () => ({ ok: true }) }),
    authOutcome: async (_tg, o) => { seen.push(o); }, authStop: async () => null, idrac: () => null,
  };
  const target = { key: 'snap-1', vcenterId: 'VCS', osHost: { host: '127.0.0.1', port: PORT, username: 'root', password: 'Wrong#1' } };
  reset('none');
  await runSnapshotLocal({ target, reason: '시험 사유', by: 'alice', settings: {} }, deps);
  assert.deepEqual([seen[0].ok, seen[0].loggedIn, seen[0].passwordSent], [false, false, false], `수정 전: loggedIn true(정지를 풀고 공통 계정의 통함) — ${JSON.stringify(seen[0])}`);
  reset('pw'); seen.length = 0;
  await runSnapshotLocal({ target: { ...target, key: 'snap-2', osHost: { ...target.osHost, password: 'Real#1' } }, reason: '시험 사유', by: 'alice', settings: {} }, deps);
  assert.equal(seen[0].loggedIn, true, '비밀번호로 들어간 로그인은 그대로');
});

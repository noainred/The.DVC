import './_isolateConfig.js';
/**
 * sshAccessPwState3141.test.js — v3.141(6차 반증 6E-1): 로그인 한 번(`sshaccess/loginOnce.js`)의 답에는 그 로그인에서 **비밀번호가 어떻게 됐는가**(pwState)가 언제나 실린다.
 *   'unsent' 보내지 않았다 · 'sent' 보낸 답 가운데 결말을 모르는 것이 있다 · 'rejected' 거부됐다 · 'accepted' 보낸 답이 **모두** 받아들여졌다(그 뒤가 실패했어도).
 * 왜: 비밀번호 로그인을 받지 않는 서버(키만 받음)의 답도 ‘거부’(auth-rejected)라, 비밀번호가 한 번도 나가지 않았는데 회차를 닫을 때 ‘서버가 새 비밀번호를 거부함’ 이라 말하고 다른 서버로 확인하지도 않았다(이제 종류가 따로다 — sshNoPwLogin3141).
 *   맞는 비밀번호를 받고 2단계 인증을 더 요구한 서버도 ‘거부함’ 이었다.
 *   6E 반증 — R1: 비밀번호를 받아들인 서버가 두 번째 단계를 ‘Password: ’ 로 물으면 같은 비밀번호로 한 번 더 답한다. 그 답은 틀린 2단계 답일 수 있는데 ‘받아들임’ 이라 하던 판은 다음 서버로 이어 가 세 대에 보냈다.
 *     R3: 거부하고 다시 묻는 서버 · 한꺼번에 비밀번호를 여럿 묻는 서버는 2단계 인증을 요구한 것이 아니다(moreAuth 가 아니라 asksAgain).
 * SSH · WinRM 서버(루프백)와 접속은 실제 코드다. 서버가 센 것(받은 비밀번호 수)과 답을 견준다. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

Object.assign(process.env, { SSRF_ALLOW_LOOPBACK: 'true', SSH_HOSTKEY_POLICY: 'observe' }); for (const k of ['CENTRAL_URL', 'WINRM_TLS_VERIFY', 'TLS_PEER_POLICY']) delete process.env[k];
const { Server } = (await import('ssh2')).default; const { ed25519Key } = await import('./_sshKeyFixtures.js'); const { fakeWinrm } = await import('./_fakeWinrm.js');
const { loginOnce } = await import('../src/sshaccess/loginOnce.js'); const SVC = await import('../src/sshaccess/service.js'); const { failedLogin } = await import('../src/keyvault/ops.js'); const ST = await import('../src/sshaccess/state.js'); const PT = await import('../src/security/peerTrust.js');
fs.copyFileSync(new URL('./fixtures/rvI-tls/ca.crt', import.meta.url), path.join(process.env.CONFIG_DIR, 'tls-ca-bundle.pem')); (await import('../src/security/tlsTrust.js')).loadCaBundle({ force: true });

const PW = 'Right#Pass-1'; const box = { how: '', seen: 0, key: false, rst: false, armed: false }; const socks = new Set(); const ask = (x, prompt, then) => x.prompt([].concat(prompt).map((p) => ({ prompt: p, echo: false })), then); const CODE = 'Verification code: ';
/** how — 그 서버가 로그인을 다루는 꼴. seen = 비밀번호를 받은 수(none 과 키는 세지 않는다). */
const srv = new Server({ hostKeys: [ed25519Key().pem] }, (c) => {
  if (box.how === 'chan') { const p = c._protocol; const no = p.channelOpenFail.bind(p); p.channelOpenFail = (to) => no(to, 1, 'Permission denied'); }   // 로그인은 받고 세션을 ‘권한 없음’ 으로 거절한다
  c.on('error', () => {}); c.on('ready', () => c.on('session', (open, refuse) => box.how === 'chan' ? refuse() : open().on('exec', (go, no) => { if (box.how === 'mute') return no(); const s = go(); s.write('ok\n'); s.exit(0); return s.end(); })));
  c.on('authentication', (x) => {
    const got = (pw) => { box.seen += 1; return pw === PW; };
    if (box.how === 'none') return x.accept();
    if (box.how === 'keyonly') return x.method === 'publickey' && box.key ? x.accept() : x.reject(['publickey']);
    if (box.how === 'none-part') return x.method === 'none' ? x.reject(['password'], true) : (got(x.password), x.reject(['password']));   // 비밀번호를 받기 전에 ‘한 단계 통과’ 라 하고, 받은 비밀번호는 거부한다
    if (box.how === 'ki-then-pw') {   // 묻고 답하기로 비밀번호를 받아들인 뒤(부분 성공) password 방식으로 한 번 더 받는다
      if (x.method === 'keyboard-interactive') return ask(x, 'Password: ', (a) => (got(a[0]) ? x.reject(['password'], true) : x.reject(['keyboard-interactive']))); if (x.method === 'password') { got(x.password); return x.reject(['password']); } return x.reject(['keyboard-interactive']);
    }
    if (/^ki/.test(box.how)) {   // 묻고 답하기(PAM)만 받는 서버
      if (x.method !== 'keyboard-interactive') return x.reject(['keyboard-interactive']);
      if (box.how === 'ki-code') return ask(x, ['Password: ', CODE], () => x.reject());                                       // 비밀번호와 코드를 한꺼번에 묻는다
      if (box.how === 'ki-many') return ask(x, ['Password: ', 'Password: ', 'Password: '], () => x.reject());                 // 한꺼번에 셋을 묻는다
      if (box.how === 'ki-later') return ask(x, 'Password: ', (a) => { got(a[0]); ask(x, CODE, () => x.reject()); });          // 맞았는지 말하지 않고 코드를 묻는다
      if (box.how === 'ki-again') return ask(x, 'Password: ', (a) => { got(a[0]); ask(x, 'Password: ', (b) => { got(b[0]); ask(x, 'Password: ', () => x.reject()); }); });
      return ask(x, 'Password: ', (a) => (got(a[0]) ? x.accept() : x.reject(['keyboard-interactive'])));
    }
    if (box.how === 'more-code' && x.method === 'keyboard-interactive') return ask(x, CODE, () => x.reject());
    if (box.how === 'more-again' && x.method === 'keyboard-interactive') return ask(x, ['Password: ', 'Password: '], () => x.reject());
    if (box.how === 'more-same' && x.method === 'keyboard-interactive') return ask(x, 'Password: ', (a) => { got(a[0]); x.reject(); });                                                   // 두 번째 단계(일회용 번호)를 ‘Password: ’ 로 묻는다
    if (box.how === 'more-three' && x.method === 'keyboard-interactive') return ask(x, 'Password: ', (a) => { got(a[0]); x.reject(['publickey'], true); });                              // 두 번째 답도 받아들이고 키를 더 요구한다
    if (box.how === 'more-same2' && x.method === 'keyboard-interactive') return ask(x, 'Password: ', (a) => { got(a[0]); box.armed = box.rst; ask(x, 'Password: ', () => x.reject()); });    // 답하면 다시 묻는다
    if (x.method !== 'password') return x.reject(['password']);
    const ok = got(x.password); if (box.how === 'drop') { for (const k of socks) k.destroy(); return undefined; }
    if (ok && box.how === 'more-key') return x.reject(['publickey'], true);                                                    // 맞다 · 키도 필요하다
    if (ok && /^more/.test(box.how)) return x.reject(['keyboard-interactive'], true);                                          // 맞다 · 한 단계 더
    return ok ? x.accept() : x.reject(['password']);
  });
});
const door = net.createServer((s) => { s.on('error', () => {}); s.unref(); if (box.how === 'down') return s.destroy(); s.prependListener('data', () => { if (box.armed) s.resetAndDestroy(); }); socks.add(s); s.on('close', () => socks.delete(s)); return srv.injectSocket(s); });
await new Promise((r) => { door.listen(0, '127.0.0.1', r); }); door.unref();
const winrms = [];
after(async () => { for (const s of socks) s.destroy(); door.close(); for (const w of winrms) await w.close(); });

const site = { id: 's1', name: 'srv', host: '127.0.0.1', port: door.address().port, username: 'root', os: 'linux', vcenterId: 'vcA' };
const go = async (how, o = {}, more = {}) => { Object.assign(box, { how, seen: 0, key: false, rst: false, armed: false, ...more }); const r = await loginOnce(site, { candidate: { username: 'monitor', password: PW }, ...o }); assert.equal(JSON.stringify(r).includes(PW), false, '답에 비밀번호가 없다'); return r; };
/** 답 → [통했는가, 종류, 비밀번호의 행방, 다른 인증도 요구했는가] — 비밀번호를 거듭 물었으면 뒤에 'again'. 둘이 함께 서지 않는다. */
const say = (r) => { assert.ok(!(r.moreAuth && r.asksAgain), '다른 인증을 요구한 것과 비밀번호를 거듭 물은 것은 함께 말하지 않는다'); return [r.ok, r.kind, r.pwState, r.moreAuth === true, ...(r.asksAgain === undefined ? [] : [r.asksAgain === true ? 'again' : r.asksAgain])]; };

test('SSH — 답마다 비밀번호의 행방이 있고, 서버가 실제로 받은 것과 맞는다', async () => {
  for (const [how, want, seen, o] of [
    ['', [true, 'ok', 'accepted', false], 1], ['ki', [true, 'ok', 'accepted', false], 1],
    ['', [false, 'auth-rejected', 'rejected', false], 1, { candidate: { username: 'monitor', password: 'Wrong#1' } }], ['ki', [false, 'auth-rejected', 'rejected', false], 1, { candidate: { username: 'monitor', password: 'Wrong#1' } }],
    ['mute', [false, 'connect', 'accepted', false], 1],                 // 로그인은 됐고 확인 명령만 거절됐다
    ['chan', [false, 'connect', 'accepted', false], 1],                 // 로그인은 됐고 세션이 ‘권한 없음’ 으로 거절됐다 — 비밀번호의 거부가 아니다
    ['drop', [false, 'connect', 'sent', false], 1],                   // 받고 답 없이 끊었다
    ['down', [false, 'connect', 'unsent', false], 0], ['none', [false, 'pw-unasked', 'unsent', false], 0],
    ['keyonly', [false, 'no-password-login', 'unsent', false], 0],      // 비밀번호 로그인을 받지 않는다 — 거부가 아니다(종류도 다르다 · 거부로 세던 판은 이 한 대로 공통 계정을 멈췄다)
    ['more-key', [false, 'auth-rejected', 'accepted', true], 1], ['more-code', [false, 'connect', 'accepted', true], 1], ['more-again', [false, 'auth-rejected', 'accepted', true], 1],   // 비밀번호는 맞다 · 다른 인증이 더 필요하다
    ['more-same', [false, 'auth-rejected', 'sent', true], 2], ['more-same2', [false, 'auth-rejected', 'sent', true], 2], ['ki-then-pw', [false, 'auth-rejected', 'sent', true], 2],   // 첫 답은 맞았지만 그 뒤에 한 번 더 답했다 — 그 답의 결말은 모른다(R1)
    ['more-three', [false, 'auth-rejected', 'accepted', true], 2],     // 두 답 모두 받아들였다고 들었다
    ['none-part', [false, 'auth-rejected', 'rejected', false], 1],     // 보내기 전에 들은 ‘한 단계 통과’ 는 비밀번호를 받아들였다는 말이 아니다 — 보낸 답은 하나이고 거부됐다
    ['ki-code', [false, 'connect', 'unsent', true], 0], ['ki-many', [false, 'connect', 'unsent', false, 'again'], 0],   // 첫 물음에 답하지 않았다 · 비밀번호만 여럿 묻는 서버는 2단계 인증을 요구한 것이 아니다(R3)
    ['ki-later', [false, 'auth-rejected', 'sent', true], 1], ['ki-again', [false, 'auth-rejected', 'sent', false, 'again'], 2], ['ki-again', [false, 'auth-rejected', 'sent', false, 'again'], 2, { candidate: { username: 'monitor', password: 'Wrong#1' } }],   // 맞았는지 답을 듣지 못했다 · 거부하고 다시 묻는 서버(비밀번호만 본다)도 같은 자리다
  ]) { const r = await go(how, o); assert.deepEqual([say(r), box.seen], [want, seen], `${how || '보통'} ${o ? '틀린 값' : ''} — ${r.reason || ''}`); assert.equal(r.pwState === 'unsent', box.seen === 0, how); }
  // 물음에 답하지 않고 우리가 끝낸 접속을 상대가 끊어(RST) 오류로 끝나도 같은 답이다
  assert.deepEqual([say(await go('more-same2', {}, { rst: true })), box.seen, box.armed], [[false, 'auth-rejected', 'sent', true], 2, true]);
  // 비밀번호 로그인을 받지 않는 서버에는 거부됐다고 하지 않는다(설정 화면의 저장 전 확인도 이 글을 쓴다)
  const chan = await go('chan'); assert.match(chan.reason, /^로그인은 됐지만 명령을 실행하지 못했습니다\(.*Permission denied\)$/); assert.equal(chan.loggedIn, true);
  const k = await go('keyonly'); assert.match(k.reason, /비밀번호 로그인을 받지 않습니다/); assert.doesNotMatch(k.reason, /거부/); assert.match((await go('', { candidate: { username: 'monitor', password: 'Wrong#1' } })).reason, /^로그인이 거부됐습니다/);
});

test('SSH — 접속하지 않은 답 · 보내기 직전에 멈춘 답 · 호스트키를 믿지 않아 끊은 답은 보내지 않은 것이다 · 키 로그인은 비밀번호를 보내지 않는다', async () => {
  ST.setCorpStop('vcA', { by: 'own', reason: '점검' }); try { assert.deepEqual([say(await go('')), box.seen], [[false, 'corp-stopped', 'unsent', false], 0]); } finally { ST.clearCorpStop('vcA', { by: 'own' }); }
  assert.deepEqual(say(await go('', { candidate: null, accountId: 'a_none' })), [false, 'account-missing', 'unsent', false]);
  const w = await go('', { maySend: () => false }); assert.deepEqual([say(w), w.notSent, box.seen], [[false, 'withheld', 'unsent', false], true, 0]);
  let n = 0; const h = await go('ki-again', { maySend: () => (n += 1) < 2 }); assert.deepEqual([say(h), h.notSent, h.passwordSent, box.seen], [[false, 'connect', 'sent', false], undefined, true, 1], '한 번 보낸 뒤에 멈춘 것은 보내지 않은 것이 아니다');
  process.env.SSH_HOSTKEY_POLICY = 'enforce'; PT.setPeerPolicy?.('ssh', 'enforce'); try { assert.deepEqual([say(await go('')), box.seen], [[false, 'hostkey', 'unsent', false], 0]); } finally { process.env.SSH_HOSTKEY_POLICY = 'observe'; PT.setPeerPolicy?.('ssh', 'observe'); }
  const candidate = { username: 'monitor', privateKey: ed25519Key().pem }; const ok = await go('keyonly', { candidate }, { key: true }); assert.deepEqual(say(ok), [true, 'ok', 'unsent', false]);
  const bad = await go('keyonly', { candidate }); assert.deepEqual(say(bad), [false, 'auth-rejected', 'unsent', false]); assert.match(bad.reason, /^로그인이 거부됐습니다/, '키가 거부된 것이다 — 비밀번호 로그인을 말하지 않는다');
});

test('WinRM — 답마다 비밀번호의 행방이 있고, 서버가 실제로 받은 것과 맞는다', async () => {
  const win = async (o, { password = PW, ...x } = {}) => { const W = await fakeWinrm({ accounts: { svc: PW }, stdout: 'ok', ...o }); winrms.push(W); if (x.gone) await W.close(); const r = await loginOnce({ ...site, os: 'windows' }, { candidate: { username: 'svc', password }, via: 'winrm', port: W.port }); assert.equal(JSON.stringify(r).includes(PW), false); return [say(r), W.st.auths.length]; };
  for (const [what, o, x, want, got] of [
    ['통함', {}, {}, [true, 'ok', 'accepted', false], 1], ['틀린 값', {}, { password: 'Wrong#1' }, [false, 'auth-rejected', 'rejected', false], 1],
    ['앞단이 답을 가로챔', { gatewayOnAuth: 502 }, {}, [false, 'connect', 'sent', false], 1], ['셸을 만들지 못함', { faultOnCreate: true }, {}, [false, 'connect', 'accepted', false], 1], ['셸을 만든 뒤 끊김', { dropAfterCreate: true }, {}, [false, 'connect', 'accepted', false], 1],
    ['보내기 전에 연결이 갈림', { closeAfterChallenge: true }, {}, [false, 'connect', 'unsent', false], 0], ['듣는 곳 없음', {}, { gone: true }, [false, 'connect', 'unsent', false], 0], ['비밀번호가 없다', {}, { password: '' }, [false, 'winrm-needs-password', 'unsent', false], 0],
    ['믿지 않는 인증서', { cert: 'self-a' }, {}, [false, 'tls', 'unsent', false], 0],
  ]) assert.deepEqual(await win(o, x), [want, got], what);
});

test('저장 전 확인이 실패한 답(verified)에 그 행방이 그대로 실린다 — 서버 접속 화면 · 키볼트의 저장이 같은 칸을 쓴다 · 로그인 한 번이 아닌 확인(iDRAC · 스위치 · VM)에는 없는 칸을 만들지 않는다', async () => {
  const BM = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); (await import('../src/security/secretVault.js')).saveSecretsPolicy({ mode: 'encrypted', level: 1 });
  const acc = KS.saveAccount({ name: '공통', kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: 'Old#1' }, { by: 'own' }).account.id; const s = BM.saveBmServer({ name: 'srv', host: site.host, port: site.port, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux' }).server; assert.equal(BM.setBmServerCredRef(s.id, acc, { expectAddr: addrKey(s.host, s.port, s.username) }).ok, true);
  for (const [how, want] of [['keyonly', { kind: 'no-password-login', pwState: 'unsent' }], ['more-key', { kind: 'auth-rejected', pwState: 'accepted', moreAuth: true }], ['drop', { kind: 'connect', passwordSent: true, pwState: 'sent' }], ['mute', { kind: 'connect', loggedIn: true, pwState: 'accepted' }], ['more-same', { kind: 'auth-rejected', pwState: 'sent', moreAuth: true }], ['ki-again', { kind: 'auth-rejected', pwState: 'sent', asksAgain: true }]]) {
    Object.assign(box, { how, seen: 0 }); const r = await SVC.saveAccountChecked({ input: { id: acc, password: PW }, verifyServerId: s.id, by: 'own' }); assert.deepEqual([r.code, r.verified], ['verify-failed', { server: 'srv', ok: false, ...want }], how);
    assert.deepEqual(failedLogin('srv', await go(how)), r.verified, '키볼트의 저장도 같은 답이다');
  }
  assert.deepEqual(failedLogin('sw', { ok: false, kind: 'connect' }), { server: 'sw', ok: false, kind: 'connect' });
});

// v3.93 — 물리 Windows 서버 WinRM 통로(pwrotate/chWinrm.js) · WinRM 클라이언트의 표준 입력(Send).
// ⚠ 실제 Windows 가 아니다 — 가짜 WinRM 서버(_fakeWinrm.js: NTLMv2 서버 쪽 검증)에 PowerShell 을 흉내 낸 처리기를 붙였다. 스크립트 문법은 이 시험이 확인하지 못한다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pwwinrm-'));
process.env.CONFIG_DIR = TMP;
delete process.env.WINRM_TLS_VERIFY;
delete process.env.TLS_PEER_POLICY;
process.env.SSRF_ALLOW_LOOPBACK = 'true';   // 가짜 서버가 127.0.0.1
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ } });
const HERE = path.dirname(fileURLToPath(import.meta.url));
fs.writeFileSync(path.join(TMP, 'tls-ca-bundle.pem'), fs.readFileSync(path.join(HERE, 'fixtures', 'rvI-tls', 'ca.crt')));
const T = await import('../src/security/tlsTrust.js');
T.loadCaBundle({ force: true });
const { fakeWinrm } = await import('./_fakeWinrm.js');
const C = await import('../src/winrm/client.js');
const WS = await import('../src/winrm/wsman.js');
const Win = await import('../src/pwrotate/windows.js');
const { createWinrmChannel } = await import('../src/pwrotate/chWinrm.js');
const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js');
const Tg = await import('../src/pwrotate/targets.js');
const St = await import('../src/pwrotate/settings.js');
const Cl = await import('../src/pwrotate/classify.js');

const OLD = 'Old-Pass#2026'; const NEW = 'New-Pass#93aZ'; const OPS_OLD = 'Ops-Old#11'; const OPS_NEW = 'Ops-New#22xY';
const unb64 = (x) => Buffer.from(x, 'base64').toString('utf8');
/** PowerShell 흉내 — -EncodedCommand 본문을 보고 점검 · 변경 · 확인을 가른다. 계정 표(accounts)를 실제로 바꾼다(다음 NTLM 인증이 새 값으로만 통과). */
function fakePs(accounts, { dropStdin = false, dc = false, admin = true } = {}) {
  return (cmd) => {
    const i = (cmd.args || []).indexOf('-EncodedCommand');
    const script = i >= 0 ? Buffer.from(cmd.args[i + 1], 'base64').toString('utf16le') : '';
    const lines = dropStdin || cmd.stdin == null ? [] : cmd.stdin.split('\r\n').filter(Boolean).map(unb64);
    if (script.includes('PWR hello')) return 'PWR hello\r\n';
    if (script.includes('PWR ptype')) {
      const want = [...script.matchAll(/'([A-Za-z0-9._-]{1,20})'/g)].map((m) => m[1]).filter((a) => !['SilentlyContinue', 'local', 'domain', '1', '0'].includes(a) && !a.includes('S-1-5'));
      const acct = [...new Set(want)].filter((a) => /^[A-Za-z]/.test(a) && !/^(LocalAccount|HKLM)/.test(a)).map((a) => `PWR acct=${a} ${accounts[a.toLowerCase()] != null ? 'local' : 'missing'}`);
      return [`PWR user=${cmd.user}`, 'PWR session=local', `PWR admin=${admin ? 1 : 0}`, `PWR ptype=${dc ? 'LanmanNT' : 'ServerNT'}`, 'PWR domain=0', 'PWR b500=Administrator', ...acct, 'PWR end', ''].join('\r\n');
    }
    const acct = /WinNT:\/\/\.\/([A-Za-z0-9._-]+),user/.exec(script)?.[1];
    if (acct) {
      const reset = script.includes('SetPassword');
      if (lines.length < (reset ? 1 : 2)) return 'PWR change=fail\r\nPWR input=missing\r\nPWR hresult=80131501\r\nPWR end\r\n';
      const [o, n] = reset ? [null, lines[0]] : lines;
      if (!reset && accounts[acct.toLowerCase()] !== o) return 'PWR change=fail\r\nPWR hresult=80070056\r\nPWR end\r\n';
      accounts[acct.toLowerCase()] = n;
      return 'PWR change=ok\r\nPWR end\r\n';
    }
    const va = /ValidateCredentials\('([A-Za-z0-9._-]+)'/.exec(script)?.[1];
    if (va) return lines.length ? `PWR valid=${accounts[va.toLowerCase()] === lines[0] ? 1 : 0}\r\nPWR end\r\n` : 'PWR valid=error\r\nPWR end\r\n';
    return '';
  };
}
const target = (W, over = {}) => ({ key: 'bm:w1', channel: 'winrm', family: 'windows', host: '127.0.0.1', port: W.port,
  tries: [{ account: 'Administrator', fp: 'fp-old', value: OLD }], probeAccounts: ['Administrator'], want: { root: false, login: true, extra: [] }, plan: { Administrator: NEW }, opts: { winMode: 'change', revert: true }, ...over });
/** 가짜 서버가 받은 요청 본문 전부(명령줄 포함)에서 값이 보이는지 — 표준 입력(Send) 본문은 base64 라 따로 본다. */
const leaked = (W, ...vals) => W.st.commands.some((c) => vals.some((v) => c.raw.includes(v) || c.raw.includes(Buffer.from(v).toString('base64')) || c.args.some((a) => { try { return Buffer.from(a, 'base64').toString('utf16le').includes(v); } catch { return false; } })));

test('WinRM 표준 입력 — 값은 Send 로만 가고(끝 표지 · 파이프 옵션), 표준 입력을 쓰지 않는 호출은 예전 요청 그대로다', async (t) => {
  const W = await fakeWinrm({ accounts: { administrator: OLD }, handler: (c) => `got:${c.stdin}` });
  t.after(() => W.close());
  const r = await C.winrmRun({ host: '127.0.0.1', port: W.port, username: 'Administrator', password: OLD, command: 'powershell.exe', args: ['-NoProfile'], stdin: 'line-1\r\nline-2\r\n' });
  assert.equal(r.stdout, 'got:line-1\r\nline-2\r\n');
  assert.deepEqual(W.st.requests.map((x) => x.action.split('/').pop()), ['', 'Create', 'Command', 'Send', 'Receive', 'Signal', 'Delete']);
  assert.equal(W.st.commands[0].pipe, true, '표준 입력을 쓸 때는 파이프 모드');
  assert.equal(W.st.commands[0].end, true, '한 번에 보내고 닫는다');
  assert.ok(!W.st.commands[0].raw.includes('line-1'), '명령 요청에는 값이 없다');
  assert.equal(W.st.sends.length, 1);
  // 표준 입력 없음 — Send 를 보내지 않고 콘솔 모드 옵션 그대로
  const W2 = await fakeWinrm({ accounts: { administrator: OLD } });
  t.after(() => W2.close());
  await C.winrmRun({ host: '127.0.0.1', port: W2.port, username: 'Administrator', password: OLD, command: 'hostname' });
  assert.deepEqual(W2.st.requests.map((x) => x.action.split('/').pop()), ['', 'Create', 'Command', 'Receive', 'Signal', 'Delete']);
  assert.equal(W2.st.commands[0].pipe, false);
  assert.ok(W2.st.commands[0].raw.includes(WS.COMMAND_OPTIONS));
  // 글자 · Buffer 가 아니거나 너무 크면 접속 전에 거절
  await assert.rejects(C.winrmRun({ host: '127.0.0.1', port: W2.port, username: 'a', password: 'b', command: 'x', stdin: { a: 1 } }), (e) => e.kind === 'bad-stdin');
  await assert.rejects(C.winrmRun({ host: '127.0.0.1', port: W2.port, username: 'a', password: 'b', command: 'x', stdin: 'x'.repeat(70_000) }), (e) => e.kind === 'bad-stdin');
  assert.equal(W2.st.conns, 1, '거절된 호출은 연결을 열지 않았다');
});

test('WinRM 통로 — 로그인 계정 자신을 바꾼다: 이전 값 · 새 값은 명령줄 어디에도 없고, 새 값으로만 다시 로그인된다', async (t) => {
  const accounts = { administrator: OLD };
  const W = await fakeWinrm({ accounts, handler: fakePs(accounts) });
  t.after(() => W.close());
  const ch = createWinrmChannel();
  const sent = [];
  const r = await runTarget(ch, target(W), 'change', { onSent: (a) => { sent.push(a); } });
  assert.equal(r.state, 'changed', JSON.stringify(r));
  assert.deepEqual(sent, ['Administrator']);
  assert.equal(accounts.administrator, NEW);
  assert.equal(leaked(W, OLD, NEW), false, '값이 명령 요청(명령줄 · 인자)에 실리지 않았다');
  const chg = W.st.commands.find((c) => c.stdin != null);
  assert.deepEqual(chg.stdin.split('\r\n').filter(Boolean).map(unb64), [OLD, NEW]);
  assert.ok(W.st.auths.every((a) => a === 'ok'), '거부된 인증이 없다(계정 잠금 횟수 0)');
  // 검증(회차 뒤): 새 값은 통과, 이전 값은 '모름'(거부를 값 틀림으로 단정하지 않는다)
  assert.equal((await ch.validate(target(W), 'Administrator', NEW)).login, 'ok');
  assert.equal((await ch.validate(target(W), 'Administrator', OLD)).login, 'unknown');
});

test('WinRM 통로 — 틀린 후보는 한 번만 보내고 거부로, 승인되지 않은 인증서는 비밀번호를 보내기 전에 멈춘다', async (t) => {
  const accounts = { administrator: OLD };
  const W = await fakeWinrm({ accounts, handler: fakePs(accounts) });
  t.after(() => W.close());
  const ch = createWinrmChannel();
  const r = await ch.open(target(W), 'Administrator', 'Wrong-1');
  assert.equal(r.login, 'reject'); assert.equal(r.session, undefined);
  assert.deepEqual(W.st.auths, ['bad-proof'], '한 번만');
  assert.equal((await ch.open(target(W), 'bad name!', OLD)).login, 'error');
  assert.equal(W.st.auths.length, 1, '형식이 틀린 계정 이름은 보내지 않는다');
  const U = await fakeWinrm({ cert: 'self-a', accounts });
  t.after(() => U.close());
  const u = await ch.open(target(U), 'Administrator', OLD);
  assert.equal(u.login, 'hostkey');
  assert.equal(U.st.authHeaders, 0, '인증서 판정 전에는 인증 머리를 보내지 않는다');
  // 사전 점검 전체 결과도 같은 사유로 멈춘다(다음 후보를 넣지 않는다)
  const pre = await runTarget(ch, target(U, { tries: [{ account: 'Administrator', fp: 'a', value: OLD }, { account: 'Administrator', fp: 'b', value: 'x-2' }] }), 'precheck', {});
  assert.equal(pre.reason, 'hostkey'); assert.equal(U.st.authHeaders, 0);
});

test('WinRM 통로 — 서버가 표준 입력을 받지 못하면 계정에 손대지 않고 실패(결과 모름이 아니다)', async (t) => {
  const accounts = { administrator: OLD };
  const W = await fakeWinrm({ accounts, handler: fakePs(accounts, { dropStdin: true }) });
  t.after(() => W.close());
  const r = await runTarget(createWinrmChannel(), target(W), 'change', {});
  assert.equal(r.state, 'failed'); assert.equal(r.accounts?.[0]?.reason ?? r.reason, 'input-missing', JSON.stringify(r));
  assert.equal(accounts.administrator, OLD);
  assert.ok(Cl.reasonText('input-missing'));
});

test('WinRM 통로 — 다른 로컬 계정은 관리자 로그인 안에서 바꾸고 그 안에서 확인한다(그 계정으로 WinRM 로그인을 시도하지 않는다)', async (t) => {
  const accounts = { administrator: OLD, opsadmin: OPS_OLD };
  const W = await fakeWinrm({ accounts, handler: fakePs(accounts) });
  t.after(() => W.close());
  const tg = target(W, { probeAccounts: ['Administrator', 'opsadmin'], want: { root: false, login: true, extra: ['opsadmin'] }, plan: { Administrator: NEW, opsadmin: OPS_NEW } });
  const r = await runTarget(createWinrmChannel(), tg, 'change', {});
  assert.equal(r.state, 'changed', JSON.stringify(r));
  assert.equal(accounts.opsadmin, OPS_NEW); assert.equal(accounts.administrator, NEW);
  assert.ok(W.st.commands.every((c) => c.user === 'Administrator'), '모든 호출이 로그인 계정으로(다른 계정으로 WinRM 로그인을 시도하지 않는다)');
  // 다른 계정이 먼저(재설정 — 이전 값을 모른다), 로그인 계정이 마지막(변경 — 이전 값 · 새 값)
  assert.deepEqual(W.st.commands.filter((c) => c.stdin != null).map((c) => c.stdin.split('\r\n').filter(Boolean).map(unb64)), [[OPS_NEW], [OPS_NEW], [OLD, NEW]]);
  assert.equal(leaked(W, OPS_NEW, OLD, NEW), false);
  assert.ok(W.st.auths.every((a) => a === 'ok'));
});

test('WinRM 통로 — 도메인 컨트롤러 · 관리자 아님은 바꾸지 않는다, 회차 뒤 검증(verifyTarget)이 새 값으로 통과한다', async (t) => {
  const accounts = { administrator: OLD };
  const D = await fakeWinrm({ accounts, handler: fakePs(accounts, { dc: true }) });
  t.after(() => D.close());
  const d = await runTarget(createWinrmChannel(), target(D), 'change', {});
  assert.equal(d.state, 'excluded'); assert.equal(d.reason, 'domain-controller'); assert.equal(accounts.administrator, OLD);
  const A = await fakeWinrm({ accounts, handler: fakePs(accounts, { admin: false }) });
  t.after(() => A.close());
  const a = await runTarget(createWinrmChannel(), target(A), 'change', {});
  assert.equal(a.state, 'excluded'); assert.equal(accounts.administrator, OLD);
  const W = await fakeWinrm({ accounts, handler: fakePs(accounts) });
  t.after(() => W.close());
  const v = await verifyTarget(createWinrmChannel(), { ...target(W), verify: [{ account: 'Administrator', value: OLD, direct: true }], via: { account: 'Administrator', value: OLD } }, {});
  assert.equal(v.state, 'changed', JSON.stringify(v));
});

test('Windows 스크립트(표준 입력 판) — 본문에 값 자리가 없고, 계정 이름은 검증된 것만, 출력 해석은 모르면 모름', () => {
  const c = Win.winChangeStdin({ account: 'Administrator', mode: 'change' });
  assert.ok(c.script.includes("ChangePassword($o, $n)") && !c.script.includes('SetPassword'));
  assert.ok(Win.winChangeStdin({ account: 'a', mode: 'reset' }).script.includes('SetPassword($n)'));
  assert.ok(c.script.includes("throw 'no-input'"), '빈 줄이면 빈 비밀번호로 바꾸지 않고 예외');
  assert.equal(c.stdin('o', 'n'), `${Buffer.from('o').toString('base64')}\r\n${Buffer.from('n').toString('base64')}\r\n`);
  assert.throws(() => Win.winChangeStdin({ account: "a';x" }));
  assert.throws(() => Win.winValidateStdin({ account: 'a b' }));
  assert.deepEqual(Win.parseWinChange('PWR change=fail\nPWR input=missing\nPWR hresult=80131501\nPWR end\n'), { ok: false, code: 'input-missing' });
  assert.equal(Win.parseWinValidate('PWR valid=1\r\nPWR end\r\n'), 'ok');
  assert.equal(Win.parseWinValidate('PWR valid=0\r\nPWR end\r\n'), 'no');
  assert.equal(Win.parseWinValidate('PWR valid=1\r\n'), 'unknown', '끝 표지가 없으면 모름');
  assert.equal(Win.parseWinValidate('PWR valid=error\r\nPWR end\r\n'), 'unknown');
  const args = Win.psEncodedArgs('"x"');
  assert.equal(Buffer.from(args[args.length - 1], 'base64').toString('utf16le'), '"x"');
});

test('대상 조립 · 설정 — 물리 Windows 는 WinRM 통로(주소가 없으면 통로 없음), 포트는 설정값(등록부의 SSH 포트를 쓰지 않는다)', () => {
  const rows = Tg.composeTargets({ kind: 'os', vcenters: [{ id: 'vc1', name: 'KR' }], winrmPort: 5999,
    bm: [{ id: 'w1', os: 'windows', name: 'WIN01', host: '10.0.0.5', port: 22, vcenterId: 'vc1' }, { id: 'w2', os: 'windows', name: 'WIN02', host: '', vcenterId: 'vc1' }, { id: 'l1', os: 'linux', name: 'LX01', host: '10.0.0.6', port: 2222, vcenterId: 'vc1' }] });
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.equal(by['bm:w1'].channel, 'winrm'); assert.equal(by['bm:w1'].port, 5999); assert.equal(by['bm:w1'].noChannel, '');
  assert.equal(by['bm:w2'].channel, 'none'); assert.equal(by['bm:w2'].noChannel, 'no-channel');
  assert.equal(by['bm:l1'].channel, 'ssh'); assert.equal(by['bm:l1'].port, 2222);
  assert.equal(St.normalizeSettings({}).winrmPort, 5986);
  assert.equal(St.normalizeSettings({ winrmPort: 15986 }).winrmPort, 15986);
  assert.equal(St.normalizeSettings({ winrmPort: 99999 }).winrmPort, 65535);
  assert.equal(St.normalizeSettings({ winrmPort: 'abc' }).winrmPort, 5986);
});

test('WinRM 통로 — 로그인 계정 값이 바뀐 뒤의 호출은 새 값으로(rekey), 겹쳐 연 로그인이 닫혀도 먼저 연 로그인이 남는다', async (t) => {
  const accounts = { administrator: OLD, opsadmin: OPS_OLD };
  const W = await fakeWinrm({ accounts, handler: fakePs(accounts) });
  t.after(() => W.close());
  const ch = createWinrmChannel();
  const tg = target(W);
  const s1 = (await ch.open(tg, 'Administrator', OLD)).session;
  assert.ok(s1);
  // 겹쳐 연 로그인(검증용)이 닫혀도 먼저 연 로그인으로 되돌아간다 — 다른 계정의 확인이 그 안에서 돈다(그 계정으로 직접 로그인하지 않는다)
  const s2 = (await ch.open(tg, 'Administrator', OLD)).session;
  await s2.close();
  assert.equal((await ch.validate(tg, 'opsadmin', OPS_OLD)).login, 'ok');
  assert.ok(W.st.commands.every((c) => c.user === 'Administrator'), JSON.stringify(W.st.commands.map((c) => c.user)));
  // 자신을 바꾼 뒤: rekey 를 해야 다음 호출이 인증된다(옛 값으로 다시 보내면 거부가 쌓인다)
  assert.deepEqual(await s1.change({ account: 'Administrator', oldValue: OLD, newValue: NEW, winMode: 'change' }), { ok: true });
  s1.rekey(NEW);
  const p = await s1.probe(['Administrator']);
  assert.ok(p, '새 값으로 점검이 돈다');
  assert.ok(W.st.auths.every((a) => a === 'ok'), JSON.stringify(W.st.auths));
  await s1.close();
  // 다 닫힌 뒤에는 남은 로그인이 없다 — 다른 계정 확인은 직접 로그인이다
  const n = W.st.commands.length;
  await ch.validate(tg, 'opsadmin', OPS_OLD);
  assert.equal(W.st.commands.slice(n).every((c) => c.user === 'opsadmin'), true);
});

test('WinRM 통로 — 변경 호출이 인증 전 · 인증 거부로 끝났으면 미변경(거부는 auth-reject), 로그인 뒤의 실패는 결과 모름', async () => {
  let mode = 'ok';
  const ch = createWinrmChannel({ _run: async (o) => {
    if (!o.stdin) return { stdout: 'PWR hello\r\n' };
    if (mode === 'reject') throw Object.assign(new Error('x'), { kind: 'auth-rejected' });
    if (mode === 'connect') throw Object.assign(new Error('x'), { kind: 'connect' });
    throw Object.assign(new Error('x'), { kind: 'session-lost', afterLogin: true });
  } });
  const open = async () => (await ch.open({ key: 'k', host: '10.0.0.9', port: 5986 }, 'Administrator', OLD)).session;
  let s = await open(); mode = 'connect';
  assert.deepEqual(await s.change({ account: 'Administrator', oldValue: OLD, newValue: NEW, winMode: 'change' }), { ok: false, code: 'change-error' });
  mode = 'reject';
  assert.deepEqual(await s.change({ account: 'Administrator', oldValue: OLD, newValue: NEW, winMode: 'change' }), { ok: false, code: 'auth-reject' });
  s = await open(); mode = 'lost';   // 거부된 값으로는 같은 로그인에서 더 보내지 않는다(반증 A-17) — 새로 연 로그인으로 본다
  assert.deepEqual(await s.change({ account: 'Administrator', oldValue: OLD, newValue: NEW, winMode: 'change' }), { ok: false, unknown: true });
});

// v3.141 — 비밀번호 일괄 변경 점검 7회차: 실제 배포판(EL7 · EL8 · EL9 · Ubuntu 24.04 · Leap 15)의 sshd · PAM · su · sudo · chpasswd 를 상대로 돌려 찾은 결함(D1~D14 · D17 · D18).
//   ① 명령 꼴 — 로그인 셸(csh · fish)이 무엇이든 같은 뜻 · 값은 표준 입력으로만 · 두 통로(SSH · 게스트)가 같은 점검을 보낸다
//   ② 읽기 — sudo 가 누구의 비밀번호를 묻는가 · sudo 가 입력을 기록하는가 · su 를 쓸 수 있는가 · 만료
//   ③ 답 판정 — sudo · su · 변경 명령(끝 코드가 아니라 표지)
//   ④ 엔진 — 쓸 수 있는 길로만 root 가 된다 · 넣은 값은 전부 시도 기록에 싣는다 · 해시 대조가 먼저 · 결과를 모르면 되돌리지 않는다
//   ⑤ 검증 — 경유 세션에서도 같은 규칙
//   ⑥ 러너 — 답을 못 받은 시도의 종류와 보존 · 후보 차례 · 인증에 넣지 않은 판정은 시도 기록에 없다 · 실행기의 기록 실패
// 여기 적은 서버 답의 글은 배포판에서 실제로 받은 것이다(2026-12-22 · 배포판 틀은 저장소에 없다 — 설계 README '규칙 기록 v3.141').
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pwBox, CANDS, HOUR } from './_pwBox.js';

const B = await pwBox('pwhunt3123g');
const { R, X, E, St, db, lin, put, reset, mk, st, pre, led, val, age, precheck, plan, wave, verify, edgeTurn } = B;
const Lx = await import('../src/pwrotate/linux.js');
const H = await import('../src/pwrotate/holds.js');
const O = await import('../src/pwrotate/ops.js');
const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js');
const { createSshChannel } = await import('../src/pwrotate/chSsh.js');
const { createGuestChannel } = await import('../src/pwrotate/chGuest.js');
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
const { refineEscalation } = await import('../src/pwrotate/outcome.js');
const { ATTEMPT_KEEP_DAYS } = await import('../src/pwrotate/prune.js');
const { REASONS } = await import('../src/pwrotate/classify.js');
const FP = (n) => String(n).padEnd(22, 'x');

/* ═══ ① 명령 꼴 ═══ */

/** 통로가 보내는 명령을 적어 두는 가짜 sh. */
const spy = (answer = { code: 0, stdout: '', stderr: '' }) => { const seen = []; return { seen, async exec(cmd, ms, o = {}) { seen.push({ cmd, ms, stdin: o.stdin ?? null }); return typeof answer === 'function' ? answer(cmd, o) : answer; } }; };
/** 로그인 셸이 보는 글을 POSIX 규칙으로 쪼갠다(작은따옴표 안은 그대로 · 역빗금-작은따옴표) — csh · fish 에서도 같은 뜻이 되는 글자만 썼는지는 아래 금지 글자로 본다. */
const words = (cmd) => { const out = []; let cur = null; for (let i = 0; i < cmd.length; i += 1) { const c = cmd[i]; if (c === "'") { const e = cmd.indexOf("'", i + 1); cur = (cur ?? '') + cmd.slice(i + 1, e); i = e; } else if (c === '\\') { cur = (cur ?? '') + cmd[i += 1]; } else if (c === ' ') { if (cur != null) out.push(cur); cur = null; } else cur = (cur ?? '') + c; } if (cur != null) out.push(cur); return out; };

test('① 보내는 명령은 전부 한 줄 · 로그인 셸이 다르게 읽는 글자(줄바꿈 · 느낌표 · 겹 역빗금)가 없고 · 값은 표준 입력에만 있다', async () => {
  const sh = spy();
  await Lx.probeLinux(sh, ['root', 'svc', 'bad;name']);
  await Lx.trySudo(sh, 'Val#Login1'); await Lx.trySu(sh, 'root', 'Val#Root1'); await Lx.trySuDropped(sh, 'svc', 'Val#Svc1');
  for (const escalation of ['root', 'sudo-nopasswd', 'sudo', 'su']) {
    await Lx.changeLinux(sh, { escalation, loginPw: 'Val#Login1', rootPw: 'Val#Root1', account: 'svc', newValue: 'Val#New1' });
    await Lx.verifyHash(sh, { escalation, loginPw: 'Val#Login1', rootPw: 'Val#Root1', account: 'svc', value: 'Val#New1' });
  }
  assert.equal(sh.seen.length, 12);
  for (const { cmd } of sh.seen) {
    assert.match(cmd, /^\/bin\/sh -c '/); assert.equal(/[\r\n!]|\\\\/.test(cmd), false, `다른 셸이 다르게 읽는 글자: ${cmd.slice(0, 120)}`);
    assert.equal(/Val#/.test(cmd), false, '값은 명령줄에 없다');
    const w = words(cmd); assert.deepEqual(w.slice(0, 2), ['/bin/sh', '-c']); assert.match(w[2], /^PATH=/); assert.equal(w[3], 'pwr', '뒤 인자는 $1 부터');
  }
  assert.equal(sh.seen[0].stdin, null); assert.equal(sh.seen[0].cmd.includes('bad;name'), false, '형식이 틀린 이름은 넣지 않는다');
  // 승격 비밀번호가 첫 줄, 명령의 입력이 그 뒤 · 승격 방식마다
  assert.deepEqual(sh.seen.slice(1).map((x) => x.stdin), ['Val#Login1\n', 'Val#Root1\n', 'Val#Svc1\n',
    ...['', '', 'Val#Login1\n', 'Val#Root1\n'].flatMap((up) => [`${up}PWR\nsvc:Val#New1\n`, `${up}PWR\nVal#New1\n`])]);   // PWR = 값 줄 앞의 확인 줄(반증 A-14 — `pwrotateHunt3123p`)
  // root 값 없이는 su 로 승격하지 않는다 — 묻지 않는 su 로 올라가던 길(첫 줄 없이 보냄)을 걷어 냈다(사용자 결정 2026-12-24). 명령을 보내기 전에 거절한다
  const s2 = spy(); for (const rootPw of [null, '', undefined]) { await assert.rejects(Lx.changeLinux(s2, { escalation: 'su', rootPw, account: 'root', newValue: 'Val#New1' }), { code: 'PW_BAD_VALUE' }); await assert.rejects(Lx.verifyHash(s2, { escalation: 'su', rootPw, account: 'root', value: 'Val#New1' }), { code: 'PW_BAD_VALUE' }); }
  assert.deepEqual(s2.seen, [], '아무것도 보내지 않았다');
  assert.throws(() => Lx.shLine('echo "$1"', 'a!b'), /쓸 수 없는/); assert.throws(() => Lx.shLine('echo "$1"', 'a\nb'), /쓸 수 없는/);
});

test('① 승격 확인은 변경과 같은 꼴로 묻는다(root 의 /bin/sh) · su 는 환경 변수를 비우고 부른다', async () => {
  const sh = spy(); await Lx.trySudo(sh, 'x'); await Lx.changeLinux(sh, { escalation: 'sudo', loginPw: 'x', account: 'svc', newValue: 'y' });
  for (const { cmd } of sh.seen) assert.ok(words(cmd)[2].includes('sudo -S -k -p "" /bin/sh -c "$1"'), '`sudo true` 로 묻지 않는다 — true 는 되는데 셸은 금지한 서버가 통과했다');
  const s2 = spy(); await Lx.trySu(s2, 'root', 'x'); await Lx.trySuDropped(s2, 'svc', 'x'); await Lx.changeLinux(s2, { escalation: 'su', rootPw: 'x', account: 'svc', newValue: 'y' });
  for (const { cmd } of s2.seen) assert.match(words(cmd)[2], /env -i "PATH=\$PATH" LC_ALL=C (runuser -u nobody -- )?su /);
});

test('① 두 통로의 점검은 같은 명령이다 — 게스트 통로도 승격 확인 · su 판정 스크립트를 함께 보낸다(빠지면 암호 없는 sudo 를 "없음" 으로 읽는다)', async () => {
  const ssh = spy(); await Lx.probeLinux(ssh, ['root', 'admin']);
  const scripts = [];
  const api = { guestManagerRefs: async () => null, validateGuestCreds: async () => {}, deleteGuestFiles: async () => {},
    startGuestScript: async (c, m, cr, script) => { scripts.push(script); return { pid: 1, outFile: 'o', errFile: 'e', uploaded: [], outDir: null, made: false }; },
    guestProcessState: async () => ({ ended: true, exitCode: 0 }), readGuestText: async () => ({ text: '' }) };
  const ch = createGuestChannel({ clientFor: async () => ({ c: {}, dlHostsOf: () => [] }), _api: api, pollMs: 1 });
  const { session } = await ch.open({ key: 'vm:1', family: 'linux', moref: 'vm-1', vcenterId: 'vc1' }, 'admin', 'x', {});
  await session.probe(['root', 'admin']);
  assert.equal(scripts.length, 1); assert.ok(scripts[0].includes(ssh.seen[0].cmd), '게스트 스크립트에 같은 명령 한 줄이 그대로 들어 있다');
  const inner = words(ssh.seen[0].cmd); assert.match(inner[5], /PWR root=\$\(id -u\)/); assert.match(inner[6], /PWR su=\$S/);
});

/* ═══ ② 읽기 ═══ */

const PROBE = (o = {}) => ['', 'PWR uid=1000', 'PWR user=admin', ...(o.lines || ['PWR ask=admin;', 'PWR esc=none', 'PWR su=ok']), 'PWR acct=root local', 'PWR acct=svc directory', 'PWR use=root svc=0 cron=u', 'PWR shell=root login', 'PWR shell=svc nologin', 'PWR end', ''].join('\n');

test('② 점검 읽기 — sudo 가 묻는 계정 · su 를 쓸 수 있는가 · 앞에 붙은 글(시작 파일)에 흔들리지 않는다 · 끝 표지가 없으면 못 읽음', async () => {
  const p = Lx.parseProbe(PROBE()); assert.deepEqual([p.uid, p.user, p.escalation, p.sudoAsk, p.sudoLog, p.su, p.accounts, p.shells], [1000, 'admin', 'none', 'admin', null, 'ok', { root: 'local', svc: 'directory' }, { root: 'login', svc: 'nologin' }]);
  assert.equal(Lx.parseProbe(PROBE({ lines: ['PWR ask=root;', 'PWR esc=none', 'PWR su=no'] })).sudoAsk, 'root', 'SUSE 의 targetpw');
  assert.equal(Lx.parseProbe(PROBE({ lines: ['PWR ask=-;', 'PWR esc=none', 'PWR su=no-root'] })).su, 'no-root');
  const none = Lx.parseProbe(PROBE({ lines: ['PWR esc=none'] })); assert.deepEqual([none.sudoAsk, none.su], [null, null], '못 읽은 것은 모름');
  assert.equal(Lx.parseProbe(`어서 오십시오 PWR uid=0${PROBE()}`).uid, 1000, '줄바꿈 없이 찍은 인사말 뒤에서도');
  assert.equal(Lx.parseProbe(PROBE().replace('PWR end', '')), null);
  // 만료 — 값을 못 읽었을 때만 본다(정상 점검의 글에 만료라는 말이 있어도 상관없다)
  const at = (r) => Lx.probeLinux({ exec: async () => r }, []);
  assert.deepEqual(await at({ code: 1, stdout: '', stderr: 'WARNING: Your password has expired.\nPassword change required but no TTY available.\n' }), { expired: true });
  assert.deepEqual(await at({ code: 1, stdout: '', stderr: 'You are required to change your password immediately (administrator enforced).' }), { expired: true });
  assert.equal(await at({ code: 0, stdout: '', stderr: 'Your password has expired.' }), null, '끝 코드 0 이면 만료로 단정하지 않는다');
  assert.equal(await at({ code: null, stdout: '', stderr: 'Your password has expired.' }), null);
  assert.equal(await at({ code: 1, stdout: '', stderr: 'bash: fork: retry' }), null);
  assert.equal((await at({ code: 0, stdout: `motd: password has expired\n${PROBE()}`, stderr: '' })).uid, 1000);
});

test('② sudo 가 입력을 기록하는가 — 서버 안에서 본 답(`PWR log=`)만 읽고, 확인하지 못한 것은 모름이다(목록을 풀어 읽지 않는다 — 반증 A-3 · 실제 판정은 `pwrotateHunt3123p`)', () => {
  const at = (...l) => Lx.parseProbe(PROBE({ lines: [...l, 'PWR esc=sudo-nopasswd', 'PWR su=ok'] })).sudoLog;
  assert.deepEqual([at('PWR log=yes'), at('PWR log=no'), at('PWR log=unknown'), at()], [true, false, null, null]);
  assert.equal(Lx.parseProbe(PROBE({ lines: ['PWR log=no', 'PWR esc=none'] })).sudoLog, null, '암호 없는 sudo 로 연 셸이 아니면 읽지 않는다');
  const cost = (...l) => Lx.parseProbe(PROBE({ lines: [...l, 'PWR esc=none'] })).askCost; assert.deepEqual([cost('PWR cost=1'), cost('PWR cost=0'), cost()], [true, false, null], '묻기만 해도 실패가 쌓이는 서버인가');
});

/* ═══ ③ 답 판정 ═══ */

/** 우리 명령이 낸 글 — 두 출력의 시작 · 끝 표지 사이(`linux.js said`). */
const SAY = (r) => ({ ...r, stdout: `\nPWR begin\n${r.stdout || ''}\nPWR fin\n`, stderr: `\nPWR begin\n${r.stderr || ''}\nPWR fin\n` });

test('③ sudo 의 답 — root 의 셸이 실제로 열렸을 때만 됨 · 기록하는 서버는 따로 · 거부와 "쓸 수 없음" 과 "모름" 을 가른다', async () => {
  const at = (r) => Lx.trySudo({ exec: async () => SAY({ code: 0, ...r }) }, 'x'); const own = 'PWR cost=0\nPWR ask=admin;\nPWR give\n';
  assert.equal(await at({ stdout: `${own}\nPWR log=no\nPWR root=0\n` }), 'ok');
  assert.equal(await at({ stdout: `${own}\nPWR log=yes\nPWR root=0\n` }), 'logged'); assert.equal(await at({ stdout: `${own}\nPWR log=unknown\nPWR root=0\n` }), 'logged', '기록하지 않는다고 확인하지 못했다'); assert.equal(await at({ stdout: `${own}\nPWR root=0\n` }), 'logged');
  assert.equal(await at({ stdout: `${own}\nPWR root=1001\n` }), 'not-allowed', '다른 계정으로 바꿔 주는 서버(runas_default)');
  assert.equal(await at({ code: 0, stdout: own }), 'error', '끝 코드 0 만으로는 됨이 아니다');
  assert.equal(await at({ code: 1, stdout: own, stderr: 'Sorry, try again.\nsudo: no password was provided\nsudo: 1 incorrect password attempt\n' }), 'reject:2', '거부되면 한 번 더 묻고, 입력이 끝나 그것도 실패로 센다');
  assert.equal(await at({ code: 1, stdout: own, stderr: 'admin is not in the sudoers file.  This incident will be reported.\n' }), 'not-allowed');
  assert.equal(await at({ code: 1, stdout: own, stderr: 'Sorry, user admin is not allowed to execute \'/bin/sh -c x\' as root on t.\n' }), 'not-allowed');
  assert.equal(await at({ code: 9, stdout: 'PWR cost=0\nPWR ask=-;\n' }), 'not-allowed'); assert.equal(await at({ code: 9, stdout: 'PWR cost=0\nPWR say=/bin/sh: 1: sudo: not found\n' }), 'unknown:0');
  assert.equal(await at({ code: 1, stdout: own, stderr: 'sudo: Account or password is expired, reset your password and try again\n' }), 'expired');
  assert.equal(await at({ code: null, stdout: own }), 'cut'); assert.equal(await at({ code: 1, stdout: own, stderr: 'sudo: unable to resolve host' }), 'error');
});

test('③ su 의 답 — 물었는지 본다 · "Permission denied" 는 거부가 아니라 가릴 수 없는 답이다 · 로그인할 수 없는 셸이면 값은 맞다', async () => {
  const at = (r, fn = Lx.trySu) => fn({ exec: async () => SAY({ code: 0, ...r }) }, 'root', 'x');
  for (const fn of [Lx.trySu, Lx.trySuDropped]) {
    assert.equal(await at({ stdout: '\nPWR su=0\n', stderr: 'Password: ' }, fn), 'ok');
    assert.equal(await at({ stdout: '\nPWR left\n\nPWR su=0\n', stderr: '' }, fn), 'pw-unasked', 'pam_wheel trust · uid 0 — 아무 값이나 통과한다(넣은 줄이 남았다)');
    assert.equal(await at({ code: 1, stderr: 'Password: su: Authentication failure\n' }, fn), 'reject');
    assert.equal(await at({ code: 1, stderr: 'Password: su: Permission denied\n' }, fn), 'error', 'pam_faillock 서버는 틀린 값에도, su 를 막은 서버는 맞는 값에도 이렇게 답한다');
    assert.equal(await at({ code: 1, stdout: 'This account is currently not available.\n', stderr: 'Password: ' }, fn), 'noshell');
    const kept = '\nPWR left\n';   // 넣은 줄이 남았다 — 묻지 않았다
    assert.equal(await at({ code: 126, stdout: kept, stderr: '/bin/sh: 1: su: Permission denied\n' }, fn), 'not-allowed', '실행하지 못했다 — 값을 넣지 않았다'); assert.equal(await at({ code: 127, stdout: kept, stderr: 'su: not found' }, fn), 'not-allowed');
    assert.equal(await at({ code: 1, stdout: kept, stderr: 'su: must be run from a terminal\n' }, fn), 'not-allowed');
    assert.equal(await at({ code: 1, stderr: 'Password: You are required to change your password immediately (administrator enforced).\nsu: Authentication token manipulation error\n' }, fn), 'expired');
    assert.equal(await at({ code: null, stderr: 'Password: ' }, fn), 'cut'); assert.equal(await at({ code: 0, stdout: '', stderr: 'Password: ' }, fn), 'error', '표지가 없으면 됨이 아니다');
  }
  const l = (w) => { const r = Lx.suLogin(w); return `${r.login}/${r.sent}`; };   // sent = 값을 인증에 넣었다(엔진의 비용 표가 이것으로 센다)
  assert.deepEqual(['ok', 'noshell', 'expired', 'reject', 'pw-unasked', 'not-allowed', 'error', 'cut'].map(l), ['ok/true', 'ok/true', 'ok/true', 'reject/true', 'pw-unasked/false', 'error/false', 'error/true', 'timeout/true']);
});

test('③ 변경 명령의 답 — 표지로만 판정한다: 끝 코드 0 만으로 바뀌었다고 하지 않고, 실패라는데 해시가 바뀌었으면 미변경이라고 하지 않는다', () => {
  // chpasswd 가 불린 뒤의 글은 `PWR go` 뒤의 것만 본다(오류 출력에도 그 표지를 찍는다 — 반증 A-13)
  const A = (r, esc) => Lx.changeAnswer(SAY({ code: 0, ...r, stderr: `${/^PWR go$/m.test(r.stdout || '') ? '\nPWR go\n' : ''}${r.stderr || ''}` }), esc); const m = (rc, hash) => `\nPWR go\nPWR rc=${rc}\nPWR hash=${hash}\n`;
  const err = (code) => ({ ok: false, code }); const unk = { ok: false, unknown: true }; const upUnk = { ...unk, up: true };   // up = 승격은 지났다(승격에 넣은 값의 실패가 아니다)
  assert.deepEqual(A({ stdout: m(0, 'changed') }), { ok: true, hashChanged: true }); assert.deepEqual(A({ stdout: m(0, 'unknown') }), { ok: true }); assert.deepEqual(A({ stdout: m(0, 'same') }), err('change-error'), '성공이라는데 그대로다');
  assert.deepEqual(A({ stdout: '' }), unk, '아무 일도 하지 않고 0 으로 끝나는 서버(시작 파일이 셸을 갈아치움)');
  assert.deepEqual(A({ code: 3, stdout: '\nPWR locked\n' }), err('account-locked')); assert.deepEqual(A({ code: null, stdout: '\nPWR locked\n' }), err('account-locked'));
  assert.deepEqual(A({ code: 1, stdout: m(1, 'changed') }), upUnk, 'chpasswd 가 실패라고 했지만 해시는 바뀌었다');
  assert.deepEqual(A({ code: 1, stdout: m(1, 'same'), stderr: 'BAD PASSWORD: The password is shorter than 8 characters' }), err('policy-reject'));
  assert.deepEqual(A({ code: 1, stdout: m(1, 'same'), stderr: 'chpasswd: (user svc) pam_chauthtok() failed, error:\nAuthentication token manipulation error' }), err('change-error'));
  for (const e of ['chpasswd: cannot lock /etc/shadow; try again later.', 'chpasswd: Read-only file system', 'No space left on device; password is not changed', 'Authentication token lock busy: password is unchanged']) assert.deepEqual(A({ code: 1, stdout: m(1, 'same'), stderr: e }), err('change-error'), `정책 거절이 아니다: ${e}`);
  assert.deepEqual(A({ code: 1, stdout: m(1, 'same'), stderr: 'Password has been already used. Choose another.' }), err('policy-reject'));
  assert.deepEqual(A({ code: 124, stdout: m(124, 'unknown') }), upUnk, '서버 쪽 시한에 끊겼고 해시를 못 읽었다'); assert.deepEqual(A({ code: 124, stdout: m(124, 'same') }), err('timeout'), '끊겼지만 그대로인 것을 봤다(반증 A-16)');
  assert.deepEqual(A({ code: null, stdout: '\nPWR go\n' }), upUnk); assert.deepEqual(A({ code: null, stdout: '' }), unk); assert.deepEqual(A({ code: null, stdout: m(1, 'same') }), err('change-error'));
  assert.deepEqual(A({ code: 1, stderr: 'su: Authentication failure' }, 'su'), err('auth-reject')); assert.deepEqual(A({ code: 1, stderr: 'Sorry, try again.' }, 'sudo'), err('auth-reject'));
  assert.deepEqual(A({ code: 1, stdout: m(1, 'same'), stderr: 'Authentication failure' }, 'su'), err('change-error'), 'chpasswd 가 시작된 뒤의 글은 승격 거부가 아니다'); assert.deepEqual(A({ code: 1, stderr: 'Authentication failure' }, 'root'), err('change-error'));
  assert.deepEqual(A({ code: 1, stderr: 'You are required to change your password immediately' }, 'su'), err('password-expired'));
  assert.deepEqual(A({ code: 0, stdout: `배너${m(0, 'changed')}` }), { ok: true, hashChanged: true }); assert.deepEqual(A({ code: 0, stdout: '배너 PWR go PWR rc=0 PWR hash=changed' }), unk, '줄 머리에서 시작한 표지만');
  for (const c of ['account-locked', 'policy-reject', 'change-error', 'auth-reject', 'password-expired', 'su-blocked', 'sudo-log-input', 'no-password-login', 'hash-changed']) assert.ok(REASONS[c], `사유 문구: ${c}`);
});

/* ═══ ④ 엔진 ═══ */

/** 가짜 세션 하나 — `calls` 에 부른 순서를 남긴다(값은 지문 대신 짧은 이름). */
function box(o = {}) {
  const calls = []; const acc = { admin: 'A1', root: 'R1', svc: 'S1', ...(o.acc || {}) };
  const session = () => ({ persistent: true, family: 'linux',
    async probe() { return { uid: 1000, user: 'admin', escalation: 'none', accounts: { root: 'local', admin: 'local', svc: 'local' }, uses: {}, shells: { root: 'login', admin: 'login', svc: 'login' }, sudoAsk: 'admin', sudoLog: null, su: 'ok', ...(o.probe || {}) }; },
    async trySudo(pw) { calls.push(`sudo ${pw}`); return o.sudo ? o.sudo(pw) : 'not-allowed'; },
    async trySu(a, pw) { calls.push(`su ${a} ${pw}`); return o.su ? o.su(a, pw) : acc[a] === pw ? 'ok' : 'reject'; },
    async trySuDropped(a, pw) { calls.push(`sud ${a} ${pw}`); return o.su ? o.su(a, pw) : acc[a] === pw ? 'ok' : 'reject'; },
    ...(o.noHash ? {} : { async verifyHash(p) { calls.push(`hash ${p.account} ${p.value} ${p.escalation}`); return o.hash ? o.hash(p) : acc[p.account] === p.value ? 'ok' : 'reject'; } }),
    async change(p) { calls.push(`change ${p.account} ${p.newValue}`); const r = o.change ? o.change(p, acc) : { ok: true, hashChanged: true }; if (r.ok || r.applied) acc[p.account] = p.newValue; return r; },
    rekey() {}, async close() {} });
  const ch = { kind: 'ssh', errorKinds: {}, async open(t, a, pw) { calls.push(`open ${a} ${pw}`); const r = o.open?.(a, pw); if (r) return r; return acc[a] === pw ? { login: 'ok', sent: true, session: session() } : { login: 'reject', sent: true }; }, async validate() { calls.push('validate'); return { login: 'unknown', sent: true }; } };
  return { ch, calls, acc };
}
const T = (o = {}) => ({ key: 'k', family: 'linux', tries: [{ account: 'admin', fp: 'fpA', value: 'A1' }], rootTries: [{ fp: 'fpW', value: 'W1' }, { fp: 'fpR', value: 'R1' }], want: { root: true, login: false, extra: [] }, opts: {}, ...o });
const att = (r) => r.attempts.map((a) => `${a.account}/${a.fp}:${a.result}`);

test('④ sudo 가 다른 계정의 비밀번호를 묻는 서버(SUSE 의 targetpw)에는 로그인 값을 넣지 않는다 — su 로 root 후보만 넣는다', async () => {
  const b = box({ probe: { sudoAsk: 'root' }, sudo: () => 'reject' }); const r = await runTarget(b.ch, T(), 'precheck');
  assert.deepEqual(b.calls, ['open admin A1', 'su root W1', 'su root R1']); assert.deepEqual([r.state, r.survey.escalation, r.survey.rootFp], ['pending', 'su', 'fpR']);
  assert.deepEqual(att(r), ['admin/fpA:ok', 'su:root/fpW:reject', 'su:root/fpR:ok']);
  // 묻는 계정이 자기 자신이면 넣는다 · 읽지 못했으면 `trySudo` 가 먼저 묻는다(누구의 것인지 확인되기 전에는 넣지 않는다 — 반증 A-4 · 실제 명령은 `pwrotateHunt3123p`)
  const c = box({ sudo: () => 'ok' }); const rc = await runTarget(c.ch, T(), 'precheck'); assert.deepEqual([c.calls, rc.survey.escalation], [['open admin A1', 'sudo A1'], 'sudo']);
  const d = box({ probe: { sudoAsk: null }, sudo: () => 'reject', su: () => 'reject' }); const rd = await runTarget(d.ch, T({ rootTries: [] }), 'precheck');
  assert.deepEqual(att(rd), ['admin/fpA:ok', ...Array(4).fill('admin/fpA:lost')], '몇 번 쌓였는지 말하지 않은 거부는 가장 많은 수로 센다(거부 셋 + 묻는 비용)'); assert.deepEqual([rd.state, rd.reason], ['unreachable', 'unknown-escalation'], '방금 로그인한 값의 거부로 "승격 불가" 라고 굳히지 않는다');
  const e = box({ sudo: () => 'reject', su: () => 'reject' }); assert.deepEqual(att(await runTarget(e.ch, T({ rootTries: [] }), 'precheck')), ['admin/fpA:ok', ...Array(4).fill('admin/fpA:lost')], '자기 비밀번호를 묻는 서버');
});

test('④ su 를 막아 둔 서버(wheel 전용 · 4750)에는 root 값을 넣지 않고, 제외 사유가 그 까닭이다', async () => {
  for (const su of ['no', 'no-root']) { const b = box({ probe: { su } }); const r = await runTarget(b.ch, T(), 'precheck'); assert.deepEqual([b.calls, r.state, r.reason, r.survey.escSure], [['open admin A1', 'sudo A1'], 'excluded', 'su-blocked', true], su); }
  // 실행해 보니 막혀 있었다(점검이 못 읽은 서버) — 다음 후보도 넣지 않는다
  const c = box({ probe: { su: null }, su: () => 'not-allowed' }); const r = await runTarget(c.ch, T(), 'precheck'); assert.deepEqual([c.calls.slice(2), r.reason, att(r)], [['su root W1'], 'su-blocked', ['admin/fpA:ok']]);
});

test('④ sudo 가 입력을 기록하는 서버에서는 sudo 로 새 값을 넘기지 않는다 — su 가 되면 su 로, 안 되면 제외하고 까닭을 적는다', async () => {
  const b = box({ probe: { escalation: 'sudo-nopasswd', sudoLog: true } }); const r = await runTarget(b.ch, T(), 'precheck'); assert.deepEqual([r.state, r.survey.escalation, b.calls.includes('sudo A1')], ['pending', 'su', false]);
  const c = box({ probe: { escalation: 'sudo-nopasswd', sudoLog: true, su: 'no' } }); const rc = await runTarget(c.ch, T(), 'precheck'); assert.deepEqual([rc.state, rc.reason], ['excluded', 'sudo-log-input']);
  const d = box({ sudo: () => 'logged', acc: { root: 'Other' } }); const rd = await runTarget(d.ch, T(), 'precheck'); assert.deepEqual([rd.state, rd.reason], ['excluded', 'sudo-log-input']);
  // 기록하지 않는다고 확인한 서버만 sudo 로 넘긴다 — 확인하지 못했으면(null) 기록하는 것으로 다룬다(반증 A-3)
  for (const [log, esc] of [[false, 'sudo-nopasswd'], [null, 'su']]) { const e = box({ probe: { escalation: 'sudo-nopasswd', sudoLog: log } }); assert.equal((await runTarget(e.ch, T(), 'precheck')).survey.escalation, esc, String(log)); }
  // 준비한 root 후보를 다 넣었는데 상한 때문에 남은 것이 있으면 제외가 아니라 상한이다(다음 창에 이어서)
  const res = { state: 'excluded', reason: 'sudo-log-input', survey: { escSure: true }, attempts: [{ account: 'su:root', result: 'reject' }] };
  assert.deepEqual([refineEscalation({ rootTries: [1], _rootBudgetHit: true }, res).state, refineEscalation({ rootTries: [1] }, res).state, refineEscalation({ rootTries: [1, 2], _rootBudgetHit: true }, res).state], ['mismatch', 'excluded', 'excluded']);
});

test('④ "Permission denied" 만 주는 서버(pam_faillock)에서도 다음 후보로 간다 — 예전에는 첫 후보에서 멈춰 맞는 값에 닿지 못했다', async () => {
  const b = box({ probe: { sudoAsk: '-' }, su: (a, pw) => (pw === 'R1' ? 'ok' : 'error') }); const r = await runTarget(b.ch, T({ rootMax: 2 }), 'precheck');
  assert.deepEqual([r.state, r.survey.escalation, att(r)], ['pending', 'su', ['admin/fpA:ok', 'su:root/fpW:unclear', 'su:root/fpR:ok']]);
  const c = box({ probe: { sudoAsk: '-' }, su: () => 'error' }); const rc = await runTarget(c.ch, T({ rootMax: 2 }), 'precheck');
  assert.deepEqual([rc.state, rc.reason, att(rc)], ['unreachable', 'unknown-escalation', ['admin/fpA:ok', 'su:root/fpW:unclear', 'su:root/fpR:unclear']], '가리지 못했다 — 제외가 아니다');
  const d = box({ probe: { sudoAsk: '-' }, su: () => 'cut' }); const rd = await runTarget(d.ch, T({ rootMax: 2 }), 'precheck'); assert.deepEqual([d.calls.length, att(rd)], [2, ['admin/fpA:ok', 'su:root/fpW:lost']], '답이 오지 않는 접속에는 더 넣지 않는다');
});

test('④ su 가 비밀번호를 묻지 않는 서버 · 만료된 root · 로그인할 수 없는 root — 값의 확인으로 적지 않거나, 맞은 것으로만 적는다(묻지 않는 su 로는 올라가지도 않는다)', async () => {
  // 사용자 결정 2026-12-24(main 18 · 19회차): 묻지 않고 받아 준 su 는 근거가 아니고 **그 세션을 쓰지 않는다** — 그 서버는 제외이고(까닭은 서버 설정) 아무것도 보내지 않는다. 앞 판은 그 su 로 올라가 바꾸고 해시로 확인했다
  for (const mode of ['precheck', 'change']) { const b = box({ su: () => 'pw-unasked' }); const r = await runTarget(b.ch, T({ plan: { root: 'N1' } }), mode);
    assert.deepEqual([r.state, r.reason, r.survey.escalation, r.survey.rootFp, r.survey.escSure, att(r), r.unasked], ['excluded', 'pw-unasked', 'none', undefined, true, ['admin/fpA:ok'], ['su:root']], '아무 값이나 통과한다 — 조합으로도 시도로도 남기지 않는다');
    assert.deepEqual(b.calls, ['open admin A1', 'sudo A1', 'su root W1'], '어느 후보든 같은 답이다 — su 는 한 번에서 그치고, 변경 명령은 나가지 않는다'); }
  const f = box({ su: () => 'pw-unasked', sudo: () => 'ok' }); const rf = await runTarget(f.ch, T({ plan: { root: 'N1' } }), 'change'); assert.deepEqual([rf.state, rf.survey.escalation, rf.unasked, f.calls.includes('hash root N1 sudo'), f.calls.some((c) => c.startsWith('su '))], ['changed', 'sudo', undefined, true, false], '묻는 sudo 가 있으면 그 길로 올라가고 새 값은 해시로 확인한다');
  const c = box({ su: () => 'expired' }); const rc = await runTarget(c.ch, T(), 'precheck'); assert.deepEqual([rc.state, rc.reason, att(rc)], ['unreachable', 'password-expired', ['admin/fpA:ok', 'su:root/fpW:ok']]);
  const d = box({ su: () => 'noshell' }); const rd = await runTarget(d.ch, T(), 'precheck'); assert.deepEqual([rd.state, rd.reason], ['excluded', 'su-blocked']);
  const e = box({ probe: null }); e.ch.open = async () => ({ login: 'ok', session: { persistent: true, async probe() { return { expired: true }; }, async close() {} } });
  const re = await runTarget(e.ch, T(), 'precheck'); assert.deepEqual([re.state, re.reason, re.survey.cls], ['unreachable', 'password-expired', 'unknown'], '로그인은 되는데 명령을 받지 않는 서버');
});

test('④ 비밀번호 로그인을 받지 않는 계정 — 값을 보내지 않았으므로 거부로 적지 않고 그 계정의 나머지 후보를 건너뛴다 · 다른 계정은 넣어 본다', async () => {
  const shut = (who) => (a) => (who.includes(a) ? { login: 'no-password', sent: false, code: 'no-password-login' } : null);
  const tries = [{ account: 'root', fp: 'f1', value: 'A1' }, { account: 'root', fp: 'f2', value: 'R1' }, { account: 'admin', fp: 'f1', value: 'A1' }];
  const b = box({ open: shut(['root']), sudo: () => 'ok' }); const r = await runTarget(b.ch, T({ tries }), 'precheck'); assert.deepEqual([r.state, b.calls.slice(0, 2), att(r)], ['pending', ['open root A1', 'open admin A1'], ['admin/f1:ok']]);
  const c = box({ open: shut(['root', 'admin']) }); const rc = await runTarget(c.ch, T({ tries }), 'precheck'); assert.deepEqual([rc.state, rc.reason, att(rc)], ['unreachable', 'no-password-login', []]);
  const d = box({ open: shut(['root']), acc: { admin: 'Other' } }); const rd = await runTarget(d.ch, T({ tries }), 'precheck'); assert.deepEqual([rd.state, rd.reason, att(rd)], ['mismatch', 'auth-reject', ['admin/f1:reject']]);
  // 답을 못 받은 로그인 — 보냈으면 보류로 남길 표지, 보내지 않았으면 아무것도
  for (const [login, sent, want] of [['timeout', true, ['root/f1:lost']], ['error', true, ['root/f1:unclear']], ['lockout', true, ['root/f1:lost']], ['error', false, []], ['unreachable', false, []], ['timeout', undefined, ['root/f1:lost']]]) {
    const x = box({ open: () => ({ login, sent }) }); assert.deepEqual([att(await runTarget(x.ch, T({ tries }), 'precheck')), x.calls.length], [want, 1], `${login}/${sent}`);
  }
});

test('④ 로그인 계정이 아닌 계정의 새 값은 해시 대조로 확인한다(su 0회) · 대조를 못 하면 su · 그것도 막혔으면 "이 명령이 해시를 바꿨다" 가 근거이고 사유로 남긴다', async () => {
  const P = { plan: { root: 'N1' }, planFps: { root: 'fpN' } }; const go = (o, t) => { const b = box({ sudo: () => 'ok', ...o }); return runTarget(b.ch, T({ ...P, ...t }), 'change').then((r) => ({ r, b })); };
  let { r, b } = await go({}); assert.deepEqual([r.state, r.reason, r.accounts[0].noAuth, b.calls.filter((c) => /^sud? /.test(c))], ['changed', '', true, []]);
  ({ r, b } = await go({ hash: () => 'unknown' })); assert.deepEqual([r.state, r.accounts[0].noAuth, b.calls.at(-1)], ['changed', undefined, 'su root N1']);
  ({ r, b } = await go({ hash: () => 'unknown', probe: { su: 'no' } })); assert.deepEqual([r.state, r.reason, r.accounts[0].noAuth, b.calls.some((c) => c.startsWith('su '))], ['changed', 'hash-changed', true, false], '막힌 su 에 맞는 값을 넣지 않는다');
  ({ r } = await go({ hash: () => 'unknown', probe: { su: 'no' }, change: () => ({ ok: true }) })); assert.deepEqual([r.state, r.reason], ['verify-pending', 'verify-unknown'], '해시가 바뀐 것도 보지 못했으면 검증 대기');
  ({ r } = await go({ hash: () => 'unknown', su: () => 'pw-unasked' })); assert.deepEqual([r.state, r.reason, r.unasked, att(r)], ['changed', 'hash-changed', ['su:root'], ['admin/fpA:ok']], '묻지 않은 통과는 확인이 아니다 — 근거는 이 명령이 해시를 바꾼 것이고, 새 값은 시도로 남지 않는다');
  ({ r } = await go({ hash: () => 'unknown', su: () => 'pw-unasked', change: () => ({ ok: true }) })); assert.deepEqual([r.state, r.reason, r.unasked, att(r)], ['verify-pending', 'pw-unasked', ['su:root'], ['admin/fpA:ok']], '해시가 바뀐 것도 보지 못했으면 검증 대기이고 까닭은 묻지 않는 su 다');
  ({ r } = await go({ hash: () => 'unknown', su: () => 'error', change: () => ({ ok: true }) })); assert.deepEqual([r.state, att(r).at(-1)], ['verify-pending', 'su:root/fpN:unclear'], '새 값을 넣었는데 답을 못 받았다 — 그 값의 시도로 적는다');
  // root 가 되는 값 자체를 바꿨다 — 옛 값으로는 더 못 올라가므로 새 값의 su 한 번이 곧 확인이다
  ({ r, b } = await go({ sudo: () => 'not-allowed' })); assert.deepEqual([r.state, b.calls.at(-1), b.calls.some((c) => c.startsWith('hash'))], ['changed', 'su root N1', false]);
  // root 로 들어간 세션에서는 권한을 내려 확인한다
  const c = box({ probe: { uid: 0, escalation: 'root' }, hash: () => 'unknown' }); r = await runTarget(c.ch, T({ tries: [{ account: 'root', fp: 'fpR', value: 'R1' }], rootTries: [], want: { root: false, login: false, extra: ['svc'] }, plan: { svc: 'N2' } }), 'change');
  assert.deepEqual([r.state, c.calls.at(-1)], ['changed', 'sud svc N2']);
});

test('④ 변경 명령의 결과를 모르는데 확인이 거부로 나오면 되돌리지 않는다 — 뒤늦게 도는 명령과 겹쳐 어느 값이 남는지 모르게 된다', async () => {
  const want = { root: false, login: false, extra: ['svc'] }; const run = async (change) => { const b = box({ sudo: () => 'ok', change, hash: () => 'reject' }); return { r: await runTarget(b.ch, T({ want, plan: { svc: 'N2' } }), 'change'), b }; };
  let { r, b } = await run(() => ({ ok: false, unknown: true })); assert.deepEqual([r.state, b.calls.filter((c) => c.startsWith('change'))], ['check', ['change svc N2']]);
  // 결과가 분명한데(성공) 거부면 예전대로 — root 는 옛 값을 알 때 되돌린다
  const c = box({ sudo: () => 'not-allowed', su: (a, pw) => (pw === 'R1' ? 'ok' : 'reject'), change: () => ({ ok: true }) }); r = await runTarget(c.ch, T({ rootTries: [{ fp: 'fpR', value: 'R1' }], plan: { root: 'N1' } }), 'change');
  assert.deepEqual([r.state, r.reason, c.calls.filter((x) => x.startsWith('change'))], ['reverted', 'verify-reject', ['change root N1', 'change root R1']]);
  // 해시가 바뀐 것을 봤으면 옛 root 값은 더는 통하지 않는다 — 그 값으로 su 를 불러 root 의 실패를 하나 더 쌓지 않는다(XA-4)
  const g = box({ sudo: () => 'not-allowed', su: (a, pw) => (pw === 'R1' ? 'ok' : 'reject') }); r = await runTarget(g.ch, T({ rootTries: [{ fp: 'fpR', value: 'R1' }], plan: { root: 'N1' } }), 'change');
  assert.deepEqual([r.state, r.reason, g.calls.filter((x) => x.startsWith('change'))], ['check', 'verify-reject', ['change root N1']]);
  const d = box({ sudo: () => 'not-allowed', su: (a, pw) => (pw === 'R1' ? 'ok' : 'reject'), change: () => ({ ok: false, unknown: true }) }); r = await runTarget(d.ch, T({ rootTries: [{ fp: 'fpR', value: 'R1' }], plan: { root: 'N1' } }), 'change');
  assert.deepEqual([r.state, d.calls.filter((x) => x.startsWith('change')).length], ['check', 1]);
});

/* ═══ ⑤ 검증 ═══ */

const V = (o = {}) => ({ key: 'k', family: 'linux', verify: [{ account: 'root', value: 'R1', fp: 'fpR' }, { account: 'svc', value: 'S1', fp: 'fpS' }], via: { account: 'admin', value: 'A1', fp: 'fpA' }, ...o });
test('⑤ 검증의 경유 세션 — 해시 대조로 확정하고 su 로 실패를 쌓지 않는다 · 누구의 비밀번호를 묻는지 모르는 sudo 에는 넣지 않는다 · 기록하는 sudo 로는 값을 넘기지 않는다', async () => {
  let b = box({ sudo: () => 'ok' }); let r = await verifyTarget(b.ch, V()); assert.deepEqual([r.state, b.calls], ['changed', ['open admin A1', 'sudo A1', 'hash root R1 sudo', 'hash svc S1 sudo']]); assert.deepEqual(r.accounts.map((a) => a.noAuth), [true, true]); assert.equal(r.attemptsAll, true);
  b = box({ sudo: () => 'ok', acc: { svc: 'Other' } }); r = await verifyTarget(b.ch, V()); assert.deepEqual([r.state, r.accounts.map((a) => a.login), b.calls.some((c) => /^su /.test(c))], ['check', ['ok', 'reject'], false]);
  for (const ask of [null, 'root', '-']) { b = box({ probe: { sudoAsk: ask }, sudo: () => 'ok' }); r = await verifyTarget(b.ch, V()); assert.deepEqual([r.state, b.calls], ['changed', ['open admin A1', 'su root R1', 'su svc S1']], String(ask)); }
  b = box({ probe: { escalation: 'sudo-nopasswd', sudoLog: true } }); r = await verifyTarget(b.ch, V()); assert.deepEqual(b.calls, ['open admin A1', 'su root R1', 'su svc S1']);
  b = box({ probe: { escalation: 'sudo-nopasswd', sudoLog: null } }); await verifyTarget(b.ch, V()); assert.deepEqual(b.calls, ['open admin A1', 'su root R1', 'su svc S1'], '기록하지 않는다고 확인하지 못했다');
  b = box({ probe: { escalation: 'sudo-nopasswd', sudoLog: false } }); await verifyTarget(b.ch, V()); assert.deepEqual(b.calls, ['open admin A1', 'hash root R1 sudo-nopasswd', 'hash svc S1 sudo-nopasswd']);
  // 로그인 계정으로 들어간 뒤 확인할 길이 없다 — 검증 대기이고 아무것도 넣지 않는다
  b = box({ probe: { su: 'no', sudoAsk: '-' } }); r = await verifyTarget(b.ch, V()); assert.deepEqual([r.state, b.calls, att(r)], ['verify-pending', ['open admin A1'], ['admin/fpA:ok']]);
  b = box({ probe: { su: 'no-root', sudoAsk: '-' } }); await verifyTarget(b.ch, V()); assert.deepEqual(b.calls, ['open admin A1', 'su svc S1'], 'root 로 가는 su 만 막힌 서버');
  b = box({}); b.ch.open = async (t, a, pw) => { b.calls.push(`open ${a} ${pw}`); return { login: 'ok', session: { persistent: true, async probe() { return { expired: true }; }, async trySu() { b.calls.push('su'); return 'ok'; }, async close() {} } }; };
  r = await verifyTarget(b.ch, V()); assert.deepEqual([r.state, b.calls], ['verify-pending', ['open admin A1']], '경유 계정의 비밀번호가 만료돼 명령을 받지 않는다');
});

test('⑤ 검증도 넣은 값마다 시도 줄을 싣는다(점검 · 변경과 같은 표) — 경유의 sudo 가 쌓은 것은 경유 값의 것이다', async () => {
  let b = box({ probe: { sudoAsk: '-' }, su: (a) => (a === 'root' ? 'error' : 'ok') }); let r = await verifyTarget(b.ch, V()); assert.deepEqual([r.state, att(r)], ['verify-pending', ['admin/fpA:ok', 'su:root/fpR:unclear', 'svc/fpS:ok']]);
  b = box({ sudo: () => 'reject' }); r = await verifyTarget(b.ch, V()); assert.deepEqual([r.state, att(r), r.attempts.filter((a) => a.by === 'sudo').length], ['changed', ['admin/fpA:ok', ...Array(4).fill('admin/fpA:lost'), 'su:root/fpR:ok', 'svc/fpS:ok'], 4], '방금 로그인한 값의 sudo 거부 — 그 계정의 실패다');
  b = box({ open: () => ({ login: 'timeout', sent: true }) }); r = await verifyTarget(b.ch, V()); assert.deepEqual([r.state, att(r)], ['verify-pending', ['admin/fpA:lost']]);
  b = box({ open: () => ({ login: 'unreachable', sent: false }) }); r = await verifyTarget(b.ch, V()); assert.deepEqual(att(r), []);
  // 정제를 지나도 남는다(같은 줄이 여러 번이어도) · 모르는 칸은 버린다
  const clean = (x) => sanitizeResults('verify', [{ key: 'k', state: 'verify-pending', accounts: [{ account: 'root', login: 'error', state: 'verify-pending', noAuth: 1 }], ...x }], ['k']).get('k');
  const L4 = Array(40).fill({ account: 'admin', fp: FP('a'), result: 'lost', by: 'sudo' }); const full = clean({ attemptsAll: true, attempts: [...L4, { account: 'a;b', fp: FP('a'), result: 'lost' }, { account: 'root', fp: FP('n'), result: 'reject', by: 'x', value: 'secret' }], sudoSelf: true, unanswered: ['root'] });
  assert.deepEqual([full.attemptsAll, full.attempts.length, full.attempts[0], full.attempts.at(-1), full.sudoSelf, 'unanswered' in full, full.accounts[0].noAuth], [true, 41, L4[0], { account: 'root', fp: FP('n'), result: 'reject' }, true, false, undefined]);
  const old = clean({ attemptsAll: 1, sudoSelf: 'yes' }); assert.deepEqual([old.attemptsAll, old.attempts, 'sudoSelf' in old], [undefined, [], false]);
  const c = sanitizeResults('change', [{ key: 'k', state: 'changed', attemptsAll: true, attempts: ['ok', 'reject', 'unclear', 'lost', 'zz'].map((x, i) => ({ account: 'root', fp: FP(`f${i}`), result: x })), accounts: [{ account: 'root', state: 'changed', noAuth: true }] }], ['k']).get('k');
  assert.deepEqual([c.attempts.map((a) => a.result), c.accounts[0].noAuth], [['ok', 'reject', 'unclear', 'lost'], true]);
});

test('⑤ SSH 통로 — 비밀번호를 실제로 보냈는지로 가른다: 공개키만 받는 계정은 거부가 아니고, 한 번 넣자마자 끊긴 것은 거부다', async () => {
  const auth = (msg) => Object.assign(new Error(msg), { level: 'client-authentication' });
  const via = (sent, err) => createSshChannel({ _withSsh: async (c) => { assert.equal(c.singlePasswordAttempt, true); if (sent) c.onPasswordSent(); throw err; } }).open({ host: '10.0.0.1' }, 'root', 'x');
  assert.deepEqual(await via(false, auth('All configured authentication methods failed')), { login: 'no-password', sent: false, code: 'no-password-login' });
  assert.deepEqual(await via(true, auth('All configured authentication methods failed')), { login: 'reject', sent: true });
  assert.deepEqual(await via(true, new Error('Received disconnect from server: Too many authentication failures')), { login: 'reject', sent: true }, '이 통로는 값을 한 번만 넣는다 — 계정 잠금이 아니다(MaxAuthTries 1)');
  assert.equal((await via(false, new Error('Too many authentication failures'))).login === 'reject', false, '보내지 않았으면 거부가 아니다');
  assert.deepEqual(await via(false, Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })), { login: 'unreachable', sent: false });
  const ok = createSshChannel({ _withSsh: async (c, fn) => { c.onPasswordSent(); return fn({ exec: async () => ({ code: 0, stdout: '', stderr: '' }) }); } });
  assert.deepEqual(await ok.validate({ host: '10.0.0.1' }, 'root', 'x'), { login: 'ok', sent: true });
  const no = createSshChannel({ _withSsh: async (c) => { c.onPasswordSent(); throw auth('All configured authentication methods failed'); } });
  assert.deepEqual(await no.validate({ host: '10.0.0.1' }, 'root', 'x'), { login: 'unknown', sent: true }, '그 계정의 SSH 로그인이 막힌 것일 수도 있다');
});

/* ═══ ⑥ 러너 ═══ */

const EDGE = { exec: 'edge:edge-a', execAgent: 'edge-a' };
const holdsOf = (t) => db.all('SELECT account, kind FROM attempt_holds WHERE key = ? ORDER BY id', t.key).map((h) => `${h.account}/${h.kind}`);
const attOf = (t) => db.all('SELECT account, result FROM attempts WHERE key = ? ORDER BY id', t.key).map((h) => `${h.account}:${h.result}`);
const SU = { accounts: { linuxLogin: ['admin'], loginSelf: false } };

test('⑥ 후보 차례 — 계정마다 한 번씩 · 답을 가리지 못한 값은 뒤로(맞았던 값은 제외) · 지난번에 들어간 계정이 먼저', () => {
  const st0 = (o = {}) => ({ rejectsByAccount: new Map(), rejectsTotal: 0, rejected: new Set(), ...o }); const values = ['f1', 'f2', 'f3'].map((fp) => ({ account: null, fp, value: fp })); const limit = { perAccount: 2, perTarget: 5 };
  const p = (o) => O.pickTries({ accounts: ['root', 'admin', 'ops'], values, st: st0(), limit, family: 'linux', ...o }); const s = (r) => r.tries.map((t) => `${t.account}:${t.fp}`);
  assert.deepEqual(s(p({})), ['root:f1', 'admin:f1', 'ops:f1', 'root:f2', 'admin:f2']); assert.equal(p({}).budgetHit, true);
  const unclearAt = new Map([['root\nf1', 100], ['root\nf2', 50], ['su:root\nf1', 10]]);
  assert.deepEqual(s(p({ accounts: ['root'], st: st0({ unclearAt }), limit: { perAccount: 3, perTarget: 5 } })), ['root:f3', 'root:f2', 'root:f1'], '넣어 보지 않은 것 → 오래된 것 → 방금 것');
  assert.deepEqual(s(p({ accounts: ['root'], st: st0({ unclearAt, okBefore: new Set(['root\nf1']) }) })), ['root:f1', 'root:f3'], '맞았던 값은 차례를 잃지 않는다');
  assert.deepEqual(p({ wantSu: true, st: st0({ unclearAt }) }).rootTries.map((t) => t.fp), ['f2', 'f3'], 'su 후보도 같다');
  assert.deepEqual([O.knownFirst('linux', ['root', 'admin'], 'admin'), O.knownFirst('linux', ['root', 'admin'], 'ops'), O.knownFirst('linux', ['root', 'Admin'], 'admin'), O.knownFirst('windows', ['Administrator', 'Ops'], 'OPS'), O.knownFirst('linux', ['root'], null)],
    [['admin', 'root'], ['root', 'admin'], ['root', 'Admin'], ['Ops', 'Administrator'], ['root']], '회차에 적은 계정일 때만 · 적지 않은 계정을 더하지 않는다');
});

test('⑥ 지난번에 들어간 계정부터 넣는다 — 새 회차를 만들 때마다 막힌 root 에 거부를 쌓지 않는다', async () => {
  await reset(); const t = lin('kf1'); put(t, { acc: { root: CANDS[1], admin: CANDS[0] }, noDirect: ['root'], sudo: 'ok' });
  const X1 = { candidates: CANDS.slice(0, 2), accounts: { linuxLogin: ['root', 'admin'] } };
  const o = await mk('kf1', [t], X1); await precheck(o.id); assert.deepEqual(pre(o.id, t), ['pending', '']); assert.equal(attOf(t).filter((x) => x === 'root:reject').length, 1);
  db.run('DELETE FROM attempts'); B.servers.get(t.ip).log.length = 0;
  const o2 = await mk('kf1-next', [t], X1); await R.closeOp(o.id).catch(() => {}); db.run("UPDATE op_targets SET state = 'pending', reason = NULL WHERE op_id = ? AND key = ?", o2.id, t.key);
  await precheck(o2.id); assert.equal(B.servers.get(t.ip).log[0], 'guest:admin/1', B.servers.get(t.ip).log.join(' ')); assert.equal(attOf(t).includes('root:reject'), false);
});

test('⑥ 가리지 못한 답은 시도 창이 지나도 남아 다음에 다른 후보를 먼저 넣는다 — 상한이 1이어도 맞는 값에 닿는다', async () => {
  await reset({ perAccountTries: 1 }); const t = lin('un1'); put(t, { acc: { admin: CANDS[0], root: CANDS[2] }, su: (a, pw) => (pw === CANDS[2] ? 'ok' : 'error') });
  const o = await mk('un1', [t], { candidates: CANDS.slice(0, 3), ...SU }); const suVals = () => B.servers.get(t.ip).log.filter((x) => x.includes(':su root')).map((x) => x.slice(-1));
  await precheck(o.id); assert.deepEqual([pre(o.id, t), suVals(), holdsOf(t)], [['unreachable', 'unknown-escalation'], ['1'], ['su:root/unclear']]);
  await precheck(o.id); assert.deepEqual(suVals(), ['1'], '창 안에서는 상한 — 더 넣지 않는다');
  age(HOUR); await precheck(o.id); assert.deepEqual(suVals(), ['1', '2'], '창이 지나면 다른 후보부터');
  age(HOUR); await precheck(o.id); assert.deepEqual([suVals(), pre(o.id, t)], [['1', '2', '3'], ['pending', '']]);
  assert.deepEqual(holdsOf(t).filter((h) => h.startsWith('su:root')), [], '맞는 값을 찾으면 그 계정의 보류를 지운다');
  assert.deepEqual(attOf(t).filter((x) => x.startsWith('su:root')), ['su:root:ok'], '가리지 못한 시도는 거부로 적지 않는다');
});

test('⑥ 보류의 종류와 기간 — 가리지 못했거나 답이 없던 후보는 시도 기록만큼, 새 값의 확인은 이틀 · 기간이 지난 줄만 지운다', async () => {
  await reset(); assert.equal(H.UNCLEAR_KEEP_MS, ATTEMPT_KEEP_DAYS * 86_400_000, '시도 기록의 보존과 같다'); assert.ok(H.HOLD_KEEP_MS > St.LIMITS.tryWindowMin[1] * 60_000);
  const now = Date.now(); const D = 86_400_000; const put1 = (kind, days, fp) => db.run('INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?,?,?,?,?,?,?)', now - days * D, 'old', 'op', 'kk', 'root', fp, kind);
  put1('login', 3, 'a'); put1('verify', 3, 'b'); put1('unclear', 3, 'c'); put1('unclear', 91, 'd'); put1('login', 91, 'e');
  db.tx(() => H.placeHoldsSync(db, 'b2', 'op', [{ key: 'k3', account: 'root', fp: 'f', kind: 'login' }]));
  assert.deepEqual(db.all("SELECT fp FROM attempt_holds WHERE batch = 'old' ORDER BY fp").map((r) => r.fp), ['a', 'c']);
  // 순서: 맞은 계정의 것 → 이 묶음의 나머지 → 남길 것(종류를 고쳐 적고, 미리 적지 않은 것도 새로)
  db.run('DELETE FROM attempt_holds'); db.tx(() => H.placeHoldsSync(db, 'b3', 'op', [{ key: 'k4', account: 'admin', fp: 'x', kind: 'login' }, { key: 'k4', account: 'su:root', fp: 'y', kind: 'login' }, { key: 'k5', account: 'admin', fp: 'x', kind: 'login' }]));
  db.run("INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?, 'b0', 'op', 'k4', 'admin', 'w', 'login')", now);
  db.tx(() => H.settleHoldsSync(db, 'b3', 'op', 'k4', [{ account: 'admin', fp: 'x', kind: 'unclear' }, { account: 'su:root', fp: 'x', kind: 'unclear' }], ['admin']));
  assert.deepEqual(db.all('SELECT key, account, fp, kind FROM attempt_holds ORDER BY key, account, fp').map((h) => `${h.key} ${h.account}/${h.fp} ${h.kind}`), ['k4 admin/x unclear', 'k4 su:root/x unclear', 'k5 admin/x login'], '로그인은 맞았고 그 뒤의 sudo 가 가리지 못했으면 그 한 번은 남는다');
});

test('⑥ 새 엔진의 결과는 짐작하지 않는다 — 넣은 값의 답이 전부 있으면 남기지 않고, 새 값의 답이 없던 계정은 그 값으로 남긴다', () => {
  const input = { tries: [{ account: 'root', fp: 'f1' }], rootTries: [{ fp: 'r1' }] }; const un = (mode, res, fps) => H.tallyOf(mode, input, res, fps).keep.map((x) => `${x.account}/${x.fp}/${x.kind}`);
  assert.deepEqual(un('precheck', { attemptsAll: true, state: 'unreachable', reason: 'timeout', survey: { login: 'timeout' }, attempts: [] }), [], '보내지 않았다(통로가 그렇게 알렸다)');
  assert.deepEqual(un('precheck', { state: 'unreachable', reason: 'timeout', survey: { login: 'timeout' }, attempts: [] }), ['root/f1/login'], '옛 판본 엣지는 짐작한다');
  assert.deepEqual(un('precheck', { attemptsAll: true, attempts: [{ account: 'root', fp: 'f1', result: 'lost' }, { account: 'su:root', fp: 'r1', result: 'unclear' }, { account: 'admin', fp: 'f1', result: 'reject' }] }), ['root/f1/login', 'su:root/r1/unclear']);
  assert.deepEqual(un('change', { attemptsAll: true, state: 'verify-pending', attempts: [{ account: 'su:root', fp: 'n1', result: 'unclear' }, { account: 'admin', fp: 'f1', result: 'lost', by: 'sudo' }] }, { root: 'n1' }), ['su:root/n1/verify', 'admin/f1/sudo'], '새 값의 확인 · sudo 가 쌓은 것은 종류로 가른다');
  const vin = { verify: [{ account: 'root', fp: 'n1' }], via: { account: 'ops', fp: 'v1' } }; const uv = (res) => H.tallyOf('verify', vin, res).keep.map((x) => `${x.account}/${x.fp}/${x.kind}`);
  assert.deepEqual(uv({ attemptsAll: true, accounts: [{ account: 'root', login: 'error' }], attempts: [] }), [], '넣지 않은 것(막힌 su)'); assert.deepEqual(uv({ attemptsAll: true, accounts: [], attempts: [{ account: 'ops', fp: 'v1', result: 'lost' }, { account: 'su:root', fp: 'n1', result: 'unclear' }] }), ['ops/v1/verify', 'su:root/n1/verify']);
  // 맞음은 그 앞의 것만 0 으로 돌린다 — su 로 맞은 root 는 root 로 직접 로그인해 쌓인 것도 함께
  const seq = H.tallyOf('precheck', input, { attemptsAll: true, attempts: [{ account: 'root', fp: 'f1', result: 'lost' }, { account: 'su:root', fp: 'r1', result: 'unclear' }, { account: 'su:root', fp: 'r2', result: 'ok' }, { account: 'su:root', fp: 'r1', result: 'lost' }] }); assert.deepEqual([seq.ok, seq.keep.map((x) => `${x.account}/${x.fp}`)], [['root'], ['su:root/r1']]);
});

test('⑥ 인증에 넣지 않은 판정(해시 대조)은 시도 기록에 남기지 않는다 — 맞는 값이 "거부된 값" 이나 "맞은 조합" 으로 굳지 않는다', async () => {
  await reset(); const t = lin('na1'); put(t, { acc: { admin: CANDS[0], root: CANDS[1] }, sudo: 'ok', hash: true, probe: { sudoAsk: 'admin' } });
  const o = await mk('na1', [t], { candidates: CANDS.slice(0, 2), ...SU }); await precheck(o.id); await plan(o.id);
  B.servers.get(t.ip).change = 'lost'; X._setChannelsForTest(() => ({ guest: { ...B.chan('guest'), async open(...a) { const r = await B.chan('guest').open(...a); if (r.session) { const h = r.session.verifyHash; r.session.verifyHash = async (p) => (B.servers.get(t.ip).cut ? 'unknown' : h(p)); r.session.trySu = async () => 'cut'; } return r; } } }));
  B.servers.get(t.ip).cut = true; await wave(o.id); assert.equal(st(o.id, t)[0], 'sent', '바뀌었는데 답도 확인도 못 받았다 — 결과 모름');
  B.servers.get(t.ip).cut = false; let before = attOf(t).length; age(HOUR); await verify(o.id); assert.deepEqual(st(o.id, t), ['changed', '']);
  assert.deepEqual(attOf(t).slice(before), ['admin:ok'], '경유 로그인만 인증이다 — root 의 맞음을 su:root · root 로그인의 맞음으로 적지 않는다'); assert.deepEqual(holdsOf(t), ['su:root/verify'], '앞의 답 없던 시도도 지우지 않는다 — 인증에 성공한 것이 아니어서 서버의 실패 횟수는 그대로다');
  before = attOf(t).length; await verify(o.id, { re: true }); assert.deepEqual([st(o.id, t), attOf(t).slice(before)], [['changed', ''], []], '재검증의 통과는 쌓지 않는다');
  const real = B.servers.get(t.ip).acc.root; B.servers.get(t.ip).acc.root = 'changed-by-someone';
  await verify(o.id, { re: true }); assert.deepEqual([st(o.id, t)[0], led(t, 'root').phase], ['check', led(t, 'root').phase]); assert.equal(attOf(t).includes('root:reject'), false, '거부 횟수를 올리지 않았다');
  // 다시 맞아지면 창을 기다리지 않고 확인된다
  B.servers.get(t.ip).acc.root = real; await verify(o.id); assert.deepEqual(st(o.id, t), ['changed', '']); assert.equal(await val(t.key, 'root'), real);
});

test('⑥ 실행기 — "보냄" 을 원장에 적지 못하면 보내지 않고, 서버의 시한 초과가 아니라 포탈의 오류로 알린다', async () => {
  await reset(); const t = lin('ex1'); const sv = put(t, { acc: { root: CANDS[0] } });
  const target = { key: t.key, channel: 'guest', family: 'linux', host: t.ip, tries: [{ account: 'root', fp: FP('a'), value: CANDS[0] }], rootTries: [], want: { root: true, login: true, extra: [] }, plan: { root: 'New#Value1' }, opts: {} };
  const [r] = await X.runBatch({ mode: 'change', targets: [target] }, { onSent: async () => { throw new Error('database is locked'); } });
  assert.deepEqual([r.state, r.reason, r.accounts.map((a) => [a.account, a.state, a.reason]), sv.changed, r.attempts.map((a) => a.result)], ['failed', 'internal', [['root', 'failed', 'internal']], undefined, ['ok']], '그 계정의 실패로 답한다(반증 B-2 — 앞 계정이 있으면 그 결과가 남는다)'); assert.equal(sv.acc.root, CANDS[0]);
  const [k] = await X.runBatch({ mode: 'change', targets: [target] }, {}); assert.equal(k.state, 'changed');
});

test('⑥ 옛 판본 엣지의 회신도 같은 규칙으로 보류를 남긴다(짐작 — 넣었을 수 있는 첫 조합 하나)', async () => {
  await reset(); const t = lin('ol1', EDGE); put(t, { acc: { root: CANDS[0] } }); const o = await mk('ol1', [t], { candidates: CANDS.slice(0, 2), accounts: { linuxLogin: ['root'] } });
  const p = await R.startPrecheck(o.id); await edgeTurn('edge-a', (job, targets) => ({ ok: true, results: targets.map((x) => ({ key: x.key, state: 'unreachable', reason: 'timeout', attempts: [], survey: { login: 'timeout' } })) })); await p.done;
  assert.deepEqual([pre(o.id, t), holdsOf(t)], [['unreachable', 'timeout'], ['root/login']]); void E;
});

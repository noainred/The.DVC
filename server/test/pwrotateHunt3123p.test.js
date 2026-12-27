// v3.141 — 비밀번호 일괄 변경 반증 A(엔진 · Linux 명령)에서 재현된 결함의 회귀 시험(A-1 ~ A-7 · A-9 · A-13 · A-14 · A-16 · 메인의 B-2).
//   포탈이 보내는 명령 글을 이 컴퓨터의 /bin/sh 로 **실제로 돌린다**(`_pwLinuxBox.js` — sudo · su · chpasswd 만 가짜). 답의 글과 실패를 세는 규칙은 배포판 다섯 가지에서 본 것이다.
//   ① 우리 명령이 낸 글만 판정에 쓴다(A-1 · A-13)      ② 묻지 않은 su 는 값의 확인이 아니다(A-2)         ③ 입력을 기록하는 sudo 로는 새 값을 넘기지 않는다(A-3 · A-6)
//   ④ 누구의 비밀번호를 묻는지 본 뒤에만 넣는다(A-4 · A-7)  ⑤ su 의 거절을 가른다(A-5)                    ⑥ 나가지 않은 명령은 '보냈다' 고 하지 않는다(A-9)
//   ⑦ 묻지 않는 sudo(A-14)                            ⑧ 서버 쪽 시한(A-16)                              ⑨ '보냄' 을 적지 못하면 보내지 않는다(B-2) · 통로와의 약속
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { linuxBox, closeBoxes } from './_pwLinuxBox.js';

const Lx = await import('../src/pwrotate/linux.js');
const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js');
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
const { REASONS } = await import('../src/pwrotate/classify.js');
after(closeBoxes);

const ADMIN = 'Admin#0001'; const ROOT = 'Root#0001'; const NEW = { root: 'New#Root01', admin: 'New#Admin1', svc: 'New#Svc001' };
const FP = (n) => String(n).padEnd(22, 'x');
/** 대상 한 대 — admin 으로 들어가 root 와 admin 을 바꾼다. */
const T = (o = {}) => ({ key: 'k1', family: 'linux', host: '10.0.0.1', tries: [{ account: 'admin', fp: FP('a'), value: ADMIN }], rootTries: [], probeAccounts: [], want: { root: true, login: true, extra: [] }, plan: { root: NEW.root, admin: NEW.admin }, opts: {}, ...o });
const RT = (v, n = 'r') => ({ fp: FP(n), value: v });
const att = (r) => r.attempts.map((a) => `${a.account}/${a.fp.replace(/x+$/, '')}:${a.result}`);
const st = (r) => [r.state, r.reason];
const box = linuxBox;

/* ═══ ① 우리 명령이 낸 글만 ═══ */

const NOTICE = 'You are required to change your password every 90 days. Your password has expired policy: BAD PASSWORD values are rejected (authentication failure is logged)';

test('① 로그인 셸의 시작 · 끝 파일이 찍은 안내 글은 판정에 들지 않는다 — 틀린 값은 거부, 맞는 값은 맞음이다(A-1)', async () => {
  const b = box({ motd: NOTICE, bye: NOTICE });
  assert.deepEqual([await Lx.trySu(b.sh, 'root', 'Wrong#1'), await Lx.trySu(b.sh, 'root', ROOT)], ['reject', 'ok'], '예전에는 틀린 값이 \'만료(값은 맞음)\' 였다');
  assert.deepEqual([await Lx.trySuDropped(b.sh, 'svc', 'Wrong#1'), await Lx.trySuDropped(b.sh, 'svc', 'Svc#0001')], ['reject', 'ok']);
  assert.deepEqual([await Lx.trySudo(b.sh, 'Wrong#1'), await Lx.trySudo(b.sh, ADMIN)], ['reject:2', 'ok']);
  const none = box({ motd: NOTICE, sudo: 'none' }); assert.equal(await Lx.trySudo(none.sh, ADMIN), 'not-allowed');
  // 두 출력을 하나로 합치는 시작 파일(명령 기록을 남기는 서버) — 물음도 까닭도 표준 출력에서 읽는다
  const m = box({ motd: NOTICE, loginRc: 'exec 2>&1' }); assert.deepEqual([await Lx.trySu(m.sh, 'root', 'Wrong#1'), await Lx.trySu(m.sh, 'root', ROOT), await Lx.trySudo(m.sh, 'Wrong#1'), await Lx.trySudo(m.sh, ADMIN)], ['reject', 'ok', 'reject:2', 'ok']);
  assert.deepEqual(await Lx.changeLinux(box({ motd: NOTICE, loginRc: 'exec 2>&1', chp: 'policy' }).sh, { escalation: 'su', rootPw: ROOT, account: 'root', newValue: NEW.root }), { ok: false, code: 'policy-reject' });
  assert.equal(await Lx.trySu(box({ su: 'trust', loginRc: 'exec 2>&1' }).sh, 'root', 'Wrong#1'), 'pw-unasked'); assert.equal(await Lx.trySu(box({ loginRc: 'exec 2>/dev/null' }).sh, 'root', ROOT), 'error', '물음을 볼 수 없다 — 맞다고 하지 않는다');
  // 표지를 내지 못한 명령(시작 파일이 셸을 끝냄)은 어떤 글이 있어도 '가리지 못함' 이다
  const cut = box({ exec: () => ({ code: 1, stdout: NOTICE, stderr: `${NOTICE}\nsu: Authentication failure` }) });
  assert.deepEqual([await Lx.trySu(cut.sh, 'root', 'x'), await Lx.trySudo(cut.sh, 'x')], ['error', 'error']);
});

test('① 서버에 없는 root 값을 \'검증됨\' 이라고 하지 않는다 — 안내 글이 있는 서버의 검증(A-1)', async () => {
  const V = (value) => ({ key: 'k1', family: 'linux', verify: [{ account: 'root', value, direct: false }], via: { account: 'admin', value: ADMIN } });
  for (const conf of [{}, { sudo: 'none' }, { sudo: 'none', noHash: true }]) {
    const b = box({ motd: NOTICE, bye: NOTICE, ...conf });
    assert.equal((await verifyTarget(b.ch, V('Never#Here1'))).state, 'check', JSON.stringify(conf)); assert.equal((await verifyTarget(b.ch, V(ROOT))).state, 'changed');
  }
});

test('① 변경이 실패한 까닭은 chpasswd 가 한 말로만 가린다 — 안내 글로 \'만료\' · \'정책 거절\' 이라고 하지 않는다(A-13)', async () => {
  const go = async (conf, p = {}) => Lx.changeLinux(box({ motd: NOTICE, bye: NOTICE, ...conf }).sh, { escalation: 'sudo', loginPw: ADMIN, account: 'root', newValue: NEW.root, ...p });
  assert.deepEqual(await go({ chp: 'fail' }), { ok: false, code: 'change-error' });
  assert.deepEqual(await go({ chp: 'policy' }), { ok: false, code: 'policy-reject' });
  assert.deepEqual(await go({ chp: 'expired' }), { ok: false, code: 'password-expired' }, 'root 의 비밀번호가 만료된 서버(SUSE)의 chpasswd 는 스스로 거절한다 — 그 말은 까닭이다');
  assert.deepEqual(await go({}, { loginPw: 'Wrong#1' }), { ok: false, code: 'auth-reject' }, '예전에는 \'비밀번호 만료\' 였다');
  assert.deepEqual(await go({ sudo: 'none' }), { ok: false, code: 'change-error', up: false }, '승격에서 끝났다 — 까닭을 가리지 못했으므로 거부였을 수 있다(엔진이 그렇게 센다)');
  // root 셸의 시작 파일이 찍은 글도 chpasswd 의 말이 아니다
  assert.deepEqual(await go({ chp: 'fail', rootRc: 'echo "BAD PASSWORD: root notice"; echo "BAD PASSWORD: root notice" >&2' }, { escalation: 'su', rootPw: ROOT }), { ok: false, code: 'change-error' });
});

test('① 점검이 만료라고 하는 것은 우리 명령이 돌지 못했을 때 sshd 자신이 한 말뿐이다(A-1)', async () => {
  const say = (r) => Lx.probeLinux({ exec: async () => r }, []);
  const warn = 'WARNING: Your password has expired.\nPassword change required but no TTY available.\n';
  assert.deepEqual(await say({ code: 1, stdout: '', stderr: warn }), { expired: true });
  assert.equal(await say({ code: 1, stdout: '\nPWR begin\n', stderr: warn }), null, '명령이 돌았다 — 그 글은 안내 글이다');
  assert.equal(await say({ code: 1, stdout: 'Notice: your password expired policy is 90 days\n', stderr: '' }), null, '비슷한 말');
  const b = box({ motd: warn }); assert.equal((await Lx.probeLinux(b.sh, ['root'])).user, 'admin');
});

/* ═══ ② 묻지 않은 su ═══ */

test('② su 가 묻지 않고 통과한 서버 — 넣은 줄이 남았는지로 안다: 만료 안내 · root 의 시작 파일이 찍은 Password 글에 속지 않는다(A-2)', async () => {
  const rc = 'echo "Password: change it every 90 days"; echo "Password: change it every 90 days" >&2';
  for (const fn of [Lx.trySu, Lx.trySuDropped]) {
    assert.equal(await fn(box({ su: 'trust' }).sh, 'root', 'Wrong#1'), 'pw-unasked');
    assert.equal(await fn(box({ su: 'trust', rootRc: rc }).sh, 'root', 'Wrong#1'), 'pw-unasked', '예전에는 \'맞음\' 이었다');
    assert.equal(await fn(box({ su: 'trust', expired: 'root' }).sh, 'root', 'Wrong#1'), 'expired:0', '만료 안내는 나왔지만 비밀번호를 묻지 않았다 — 값은 모른다');
    assert.equal(await fn(box({ rootRc: rc }).sh, 'root', ROOT), 'ok'); assert.equal(await fn(box({ expired: 'root' }).sh, 'root', ROOT), 'expired', '물은 뒤의 만료는 값이 맞다는 뜻이다');
    assert.equal(await fn(box({ expired: 'root' }).sh, 'root', 'Wrong#1'), 'reject');
  }
  // 묻지도 않고 만료라며 거절했다 — 그 앞의 경고에 password 낱말이 있어도 '물었다' 가 아니다(넣은 줄이 남아 있다)
  const early = box({ exec: () => ({ code: 1, stdout: '\nPWR begin\n\nPWR left\n\nPWR fin\n', stderr: '\nPWR begin\nWarning: your password will expire today.\nYour account or password is expired.\n\nPWR fin\n' }) });
  assert.equal(await Lx.trySu(early.sh, 'root', ROOT), 'expired:0');
  assert.deepEqual([Lx.suLogin('expired'), Lx.suLogin('expired:0'), Lx.suLogin('pw-unasked')], [{ login: 'ok', sent: true }, { login: 'error', sent: false }, { login: 'pw-unasked', sent: false }]);
});

test('② 서버에 없는 값을 \'변경됨\' 으로 적지 않는다 — su 가 묻지 않는 서버의 검증(A-2)', async () => {
  for (const [conf, login] of [[{ rootRc: 'echo "Password: x" >&2' }, 'pw-unasked'], [{ expired: 'root' }, 'error']]) {
    const b = box({ sudo: 'none', su: 'trust', ...conf });
    const v = await verifyTarget(b.ch, { key: 'k1', family: 'linux', verify: [{ account: 'root', value: 'Never#Here1', fp: FP('n'), direct: false }], via: { account: 'admin', value: ADMIN, fp: FP('a') } });
    assert.deepEqual([v.state, att(v), v.accounts.map((a) => a.login)], ['verify-pending', ['admin/a:ok'], [login]], JSON.stringify(conf)); assert.equal(b.fails('root'), 0);
  }
  // 점검도 같다 — root 가 만료된 서버: 물었으면 그 값이 맞았다고 적고, 묻지 않았으면 적지 않는다(어느 쪽이든 '만료' 가 까닭이다)
  for (const [su, value, more] of [['ask', ROOT, ['su:root/r:ok']], ['trust', 'Never#Here1', []]]) {
    const r = await runTarget(box({ sudo: 'none', su, expired: 'root' }).ch, T({ rootTries: [RT(value)] }), 'precheck'); assert.deepEqual([st(r), att(r)], [['unreachable', 'password-expired'], ['admin/a:ok', ...more]], su);
  }
});

/* ═══ ③ sudo 의 입력 기록 ═══ */

const LIST = (...l) => `Matching Defaults entries for admin on t:\n    !visiblepw, env_reset\n\nUser admin may run the following commands on t:\n${l.map((x) => `    ${x}\n`).join('')}`;
/** 기록하는 서버의 목록 꼴 — 앞의 여섯은 예전 판정이 '기록하지 않음' 으로 읽어 새 비밀번호를 흘린 것이다. */
const LOGGING = [
  LIST('(ALL) LOG_INPUT: /bin/*, /usr/bin/*'), LIST('(ALL) TIMEOUT=60 LOG_INPUT: ALL'), LIST('(ALL) CWD=/tmp LOG_INPUT: ALL'), LIST('(ALL) ROLE=r TYPE=t LOG_INPUT: ALL'),
  `Matching Defaults entries for admin on t:\n    env_reset\n\nRunas and Command-specific defaults for admin:\n    Defaults!/usr/bin/* log_input\n\nUser admin may run the following commands on t:\n    (ALL) ALL\n`,
  LIST('(ALL) LOG_INPUT: ^/(usr/)?bin/.*$'), LIST('(ALL) LOG_INPUT: ALL, NOLOG_INPUT: /usr/bin/systemctl'), LIST('(ALL) ALL').replace('env_reset', 'env_reset, log_stdin'), LIST('(ALL) ALL').replace('env_reset', 'env_reset, log_input'),
  LIST(...Array.from({ length: 130 }, (_, i) => `(ALL) /opt/app${i}/bin/run`), '(ALL) LOG_INPUT: ALL'),
];

test('③ sudo 가 입력을 기록하는 서버 — 목록이 어떤 꼴이든 새 값을 sudo 로 넘기지 않는다(A-3)', async () => {
  for (const list of LOGGING) {
    const b = box({ log: 'io', list }); assert.equal(await Lx.trySudo(b.sh, ADMIN), 'logged', list.slice(-60));
    const p = box({ sudo: 'nopasswd', log: 'io', list }); assert.equal((await Lx.probeLinux(p.sh, [])).sudoLog, true, list.slice(-60));
  }
  // 표준 입력을 갈아 끼우는 것이 이상하지 않은 옛 sudo 에서도 — 설정으로 '아니다' 를 확인하지 못하면 막는다
  for (const [name, more, log] of [['목록을 읽지 못함(!root_sudo)', { list: null }, null], ['설정 파일에만 있음', { sudoers: 'Defaults!ALL log_input\n' }, true], ['다른 회사의 기록 모듈', { sudoConf: 'Plugin sudoers_policy sudoers.so\nPlugin cmdlog_io cmdlog.so\n' }, null]]) {
    const conf = { log: 'io', sudoV: '1.8.6p3', ...more };
    assert.equal(await Lx.trySudo(box(conf).sh, ADMIN), 'logged', name); assert.equal((await Lx.probeLinux(box({ sudo: 'nopasswd', ...conf }).sh, [])).sudoLog, log, name);
  }
});

test('③ 변경까지 — 기록하는 서버는 su 로 가고, su 가 없으면 바꾸지 않는다. 기록에는 새 값도 root 값도 없다(A-3)', async () => {
  for (const sudo of ['admin', 'nopasswd']) {
    const b = box({ sudo, log: 'io', list: LOGGING[0] }); const r = await runTarget(b.ch, T({ rootTries: [RT(ROOT)] }), 'change');
    assert.deepEqual([st(r), r.survey.escalation, b.value('root'), b.value('admin'), r.survey.sudoSelf], [['changed', ''], 'su', NEW.root, NEW.admin, sudo === 'admin' ? true : undefined]);
    const c = box({ sudo, log: 'io', list: LOGGING[0] }); assert.deepEqual([st(await runTarget(c.ch, T(), 'change')), c.value('root')], [['excluded', 'sudo-log-input'], ROOT]);
    for (const x of [b, c]) for (const v of [ADMIN, ROOT, ...Object.values(NEW)]) assert.equal(x.io().includes(v), false, '값이 sudo 의 기록에 남았다');
  }
  // 묻지 않고 열리는 sudo — 넣으려던 로그인 값의 줄도 안쪽으로 흘려보내지 않는다(흘리면 그 기록에 남는다)
  const n = box({ sudo: 'noask', log: 'io', list: LOGGING[0] }); assert.equal(await Lx.trySudo(n.sh, ADMIN), 'logged'); assert.equal(n.io(), '');
  assert.match(REASONS['sudo-log-input'], /기록/);
});

test('③ 기록하지 않는 서버는 그대로 sudo 로 바꾼다 — 긴 목록 · 끈 설정 · 파이프만 갈아 끼우는 옛 sudo(A-6)', async () => {
  const long = LIST(`(ALL) NOPASSWD: ${Array.from({ length: 1500 }, (_, i) => `/opt/application-${i}/bin/start-service`).join(', ')}`, '(ALL) ALL'); assert.ok(long.length > 60_000, '큰 Cmnd_Alias — 한 줄이다');
  const old = { log: 'pipe', sudoV: '1.8.6p3' };
  for (const [name, conf] of [['긴 목록', { list: long }], ['긴 목록 · 파이프', { list: long, ...old }], ['끈 설정', { list: LIST('(ALL) ALL').replace('env_reset', 'log_input, !log_input') }], ['파이프', old], ['기본 모듈', { ...old, sudoConf: '# Plugin cmdlog_io cmdlog.so\nPlugin sudoers_policy sudoers.so\nPlugin sudoers_io sudoers.so\n' }]]) {
    const b = box(conf); const r = await runTarget(b.ch, T(), 'change'); assert.deepEqual([st(r), r.survey.escalation, b.value('root'), b.value('admin')], [['changed', ''], 'sudo', NEW.root, NEW.admin], name);
    assert.equal((await Lx.probeLinux(box({ sudo: 'nopasswd', ...conf }).sh, [])).sudoLog, false, name);
  }
  // 갈아 끼웠는데 끈다는 말이 있으면 앞뒤가 맞지 않는다 — 기록하는 것으로 다룬다
  assert.equal(await Lx.trySudo(box({ ...old, list: LIST('(ALL) ALL').replace('env_reset', 'log_input, !log_input') }).sh, ADMIN), 'logged');
});

test('③ 설정에는 없는데 표준 입력이 갈아 끼워졌다 — 그러지 않는 것을 확인한 sudo(1.8.23 부터)면 누군가 끼어든 것이다: 새 값을 넘기지 않는다(A-3)', async () => {
  const b = box({ log: 'pipe' }); const r = await runTarget(b.ch, T(), 'change'); assert.deepEqual([st(r), b.value('root')], [['excluded', 'sudo-log-input'], ROOT]);
  const p = async (sudoV) => (await Lx.probeLinux(box({ sudo: 'nopasswd', log: 'pipe', sudoV }).sh, [])).sudoLog;
  const at = async (list) => Object.fromEntries(await Promise.all(list.map(async (v) => [v, await p(v)])));
  assert.deepEqual(await at(['1.6.8p12', '1.7.4p5', '1.8.6p3', '1.8.10p3', '1.8.16', '1.8.19p1', '1.8.2', '1.8.21p2', '1.8.22']), { '1.6.8p12': false, '1.7.4p5': false, '1.8.6p3': false, '1.8.10p3': false, '1.8.16': false, '1.8.19p1': false, '1.8.2': false, '1.8.21p2': false, '1.8.22': false });
  assert.deepEqual(await at(['1.8.23', '1.8.27', '1.8.31p2', '1.9.0', '1.9.17p2', '1.10.1', '2.0', '']), { '1.8.23': null, '1.8.27': null, '1.8.31p2': null, '1.9.0': null, '1.9.17p2': null, '1.10.1': null, '2.0': null, '': null });
});

/* ═══ ④ 누구의 비밀번호를 묻는가 ═══ */

test('④ sudo 에는 이 계정의 비밀번호를 묻는 것을 본 뒤에만 넣는다 — 다른 계정의 것을 묻는 서버(targetpw)의 root 는 그대로다(A-4)', async () => {
  const b = box({ sudo: 'root' }); assert.equal(await Lx.trySudo(b.sh, ADMIN), 'other:0'); assert.deepEqual([b.given(), b.fails('root')], [[], 0], '넣지 않았고 쌓이지 않았다');
  const t = box({ sudo: 'root', tally: true }); assert.equal(await Lx.trySudo(t.sh, ADMIN), 'other:1'); assert.deepEqual([t.given(), t.fails('root')], [[], 1], '묻기만 해도 하나 쌓이는 서버(pam_tally) — 그 수를 답에 싣는다(예전에는 셋)');
  const own = box({ tally: true }); assert.equal(await Lx.trySudo(own.sh, ADMIN), 'ok'); assert.deepEqual([own.given(), own.fails('admin')], [['sudo:admin'], 0]);
  assert.equal(await Lx.trySudo(own.sh, 'Wrong#1'), 'reject:3'); assert.equal(own.fails('admin'), 3, '묻기 하나 + 거부 하나 + 입력이 끝난 물음 하나');
  const plain = box(); assert.equal(await Lx.trySudo(plain.sh, 'Wrong#1'), 'reject:2'); assert.equal(plain.fails('admin'), 2);
  // 로그인에 쓴 값을 sudo 가 거부했다(sudo 의 인증이 SSH 와 다른 서버) — 서버에 쌓인 수만큼 적고, '틀린 값' 으로 굳히지 않는다
  for (const [tally, n] of [[false, 2], [true, 3]]) {
    const d = box({ tally }); const open = d.ch.open; d.ch.open = (t0, a, v, o) => open(t0, a, d.value(a), o);
    const r = await runTarget(d.ch, T({ tries: [{ account: 'admin', fp: FP('a'), value: 'Wrong#1' }] }), 'precheck');
    assert.deepEqual([st(r), att(r), d.fails('admin')], [['unreachable', 'unknown-escalation'], ['admin/a:ok', ...Array(n).fill('admin/a:lost')], n]);
  }
  // 답이 오지 않았다 — 값이 거부됐을 수 있다: 거부 셋(쌓이는 서버면 묻는 비용 하나 더)으로 센다. 누구의 것을 묻는지 이번 점검이 읽지 못했으면 그 물음은 root 의 실패일 수도 있다(값은 이 계정의 물음에만 넣는다)
  const hung = (conf) => box({ ...conf, exec: (c, i) => (i === 2 ? { code: null, stdout: '', stderr: '' } : null) });
  assert.deepEqual([att(await runTarget(hung({}).ch, T(), 'precheck')), att(await runTarget(hung({ tally: true }).ch, T(), 'precheck'))], [['admin/a:ok', ...Array(3).fill('admin/a:lost')], ['admin/a:ok', ...Array(4).fill('admin/a:lost'), 'su:root/a:lost']]);
  assert.deepEqual(att(await runTarget(hung({ tally: true }).ch, T({ sudoSelf: true }), 'precheck')), ['admin/a:ok', ...Array(4).fill('admin/a:lost'), 'su:root/a:lost'], '전에 확인한 것은 그 사이 달라졌을 수 있다 — 셀 때는 믿지 않는다');
  // `timeout` 이 없는 서버 — 답 없이 끝난 물음이 실패로 남으므로 같은 비용으로 센다. 시한 없이도 묻고 바꾼다
  const old = box({ sudo: 'root', noTimeout: true }); assert.deepEqual([(await Lx.probeLinux(old.sh, [])).askCost, await Lx.trySudo(old.sh, ADMIN), old.given()], [true, 'other:1', []]);
  const o2 = box({ noTimeout: true }); assert.deepEqual([st(await runTarget(o2.ch, T(), 'change')), o2.value('root'), o2.value('admin')], [['changed', ''], NEW.root, NEW.admin]);
});

test('④ 점검은 묻기만 해도 실패가 쌓이는 서버에 묻지 않는다 · 답에 그 사실을 싣는다', async () => {
  const p = async (conf) => { const b = box(conf); const r = await Lx.probeLinux(b.sh, ['root']); return [r.sudoAsk, r.askCost, b.fails('root') + b.fails('admin')]; };
  assert.deepEqual(await p({ sudo: 'root', tally: true }), [null, true, 0]); assert.deepEqual(await p({ tally: true }), [null, true, 0]);
  assert.deepEqual(await p({ sudo: 'root' }), ['root', false, 0]); assert.deepEqual(await p({}), ['admin', false, 0]);
});

test('④ 점검을 되풀이해도 root 의 실패는 상한 안이다 — 물은 것은 root 의 시도로 적고, 답(sudoSelf)을 알면 다시 묻지 않는다(A-4)', async () => {
  const b = box({ sudo: 'root', tally: true, su: 'refuse' });
  const one = await runTarget(b.ch, T(), 'precheck'); assert.deepEqual([st(one), att(one), one.survey.sudoSelf, b.fails('root')], [['excluded', 'no-escalation'], ['admin/a:ok', 'su:root/a:lost'], false, 1]);
  const again = await runTarget(b.ch, T({ sudoSelf: false }), 'precheck'); assert.deepEqual([att(again), b.fails('root')], [['admin/a:ok'], 1], '확인한 서버에는 다시 묻지 않는다');
  const none = await runTarget(b.ch, T({ rootMax: 0 }), 'precheck'); assert.deepEqual([st(none), att(none), b.fails('root')], [['mismatch', 'su-budget'], ['admin/a:ok'], 1], '상한이 없으면 묻지 않는다');
  // 묻는 데 쓴 하나도 상한에 든다 — 남은 후보는 다음 창에 넣는다
  const c = box({ sudo: 'root', tally: true }); const r = await runTarget(c.ch, T({ rootMax: 2, rootTries: [RT('Wrong#1', 'w'), RT(ROOT)] }), 'precheck');
  assert.deepEqual([st(r), att(r), c.fails('root')], [['mismatch', 'su-budget'], ['admin/a:ok', 'su:root/a:lost', 'su:root/w:reject'], 2]);
  const d = box({ sudo: 'root', tally: true }); const ok = await runTarget(d.ch, T({ rootMax: 3, rootTries: [RT('Wrong#1', 'w'), RT(ROOT)] }), 'precheck');
  assert.deepEqual([st(ok), att(ok), ok.survey.escalation, d.fails('root')], [['pending', ''], ['admin/a:ok', 'su:root/a:lost', 'su:root/w:reject', 'su:root/r:ok'], 'su', 0], '맞으면 서버의 횟수도 처음부터다 — 줄은 넣은 차례대로 남고, 맞음이 그 앞의 것을 0 으로 돌린다(holds.tallyOf)');
  // 쌓이지 않는 서버(점검이 물음을 읽지 못했어도) · 자기 것을 묻는 것을 본 서버에서는 상한과 무관하게 묻는다
  const as = (x, o) => { const open = x.ch.open; x.ch.open = async (...a) => { const r = await open(...a); const p = r.session.probe; r.session.probe = async (l) => ({ ...(await p(l)), ...o }); return r; }; return x.ch; };
  for (const o of [{}, { sudoAsk: null }, { askCost: true }]) assert.deepEqual(st(await runTarget(as(box(), o), T({ rootMax: 0 }), 'precheck')), ['pending', ''], JSON.stringify(o));
  // 쌓이는 서버라도 이 계정의 값으로 열리는 것을 전에 확인했으면 root 의 상한과 상관이 없다
  assert.deepEqual(st(await runTarget(box({ tally: true }).ch, T({ rootMax: 0 }), 'precheck')), ['mismatch', 'su-budget']); assert.deepEqual(st(await runTarget(box({ tally: true }).ch, T({ rootMax: 0, sudoSelf: true }), 'precheck')), ['pending', '']);
});

test('④ targetpw 서버의 변경 — root 를 바꾼 뒤에는 새 root 값으로 올라간다(A-4 ② · 두 계정이 같은 값이어도)', async () => {
  for (const conf of [{}, { pw: { root: ADMIN } }, { tally: true }, { tally: true, pw: { root: ADMIN } }]) {
    const b = box({ sudo: 'root', ...conf }); const r = await runTarget(b.ch, T({ rootTries: [RT(b.value('root'))] }), 'change');
    assert.deepEqual([st(r), r.survey.escalation, b.value('root'), b.value('admin'), b.fails('root'), b.fails('admin')], [['changed', ''], 'su', NEW.root, NEW.admin, 0, 0], JSON.stringify(conf));
  }
});

test('④ 재검증 — 묻기만 해도 쌓이는 서버에서도 전에 확인한 sudo(sudoSelf)로 root 를 확인한다 · 모르면 묻지 않는다(A-7)', async () => {
  const conf = { tally: true, su: 'refuse' }; const b = box(conf);
  const pre = await runTarget(b.ch, T(), 'precheck'); assert.deepEqual([st(pre), pre.survey.sudoSelf], [['pending', ''], true]);
  const clean = (sudoSelf) => sanitizeResults('precheck', [{ ...pre, survey: { ...pre.survey, sudoSelf } }], ['k1']).get('k1').survey;
  assert.deepEqual([clean(true).sudoSelf, clean(false).sudoSelf, 'sudoSelf' in clean('yes'), 'sudoSelf' in clean(undefined)], [true, false, false, false], '정제를 지나도 남는다(법인 엣지) · 참 · 거짓만');
  const V = (o = {}) => ({ key: 'k1', family: 'linux', verify: [{ account: 'root', value: ROOT, direct: false }], via: { account: 'admin', value: ADMIN }, ...o });
  const at = async (o, c = conf) => { const x = box(c); const r = await verifyTarget(x.ch, V(o)); return [r.state, x.fails('root') + x.fails('admin'), x.given().length]; };
  assert.deepEqual(await at({ sudoSelf: true }), ['changed', 0, 2]);
  assert.deepEqual(await at({}), ['verify-pending', 0, 0], '누구의 것을 묻는지 모르고 묻기만 해도 쌓인다'); assert.deepEqual(await at({ sudoSelf: false }), ['verify-pending', 0, 0]);
  assert.deepEqual(await at({ sudoSelf: true, verify: [{ account: 'root', value: 'Never#Here1', direct: false }] }), ['check', 0, 2]);
  assert.deepEqual(await at({}, { su: 'refuse' }), ['changed', 0, 2], '쌓이지 않는 서버는 점검이 읽은 대로다');
  assert.deepEqual(await at({}, { sudo: 'root', su: 'refuse' }), ['verify-pending', 0, 0], '다른 계정의 것을 묻는다 — 넣지 않는다');
});

/* ═══ ⑤ su 의 거절 ═══ */

test('⑤ 묻지 않고 거절한 su 는 시도가 아니다 — 맞는 root 값을 거부로 굳히지 않는다(A-5)', async () => {
  for (const suSay of ['su: Authentication failure', 'su: Permission denied', 'su: incorrect password']) {
    const b = box({ sudo: 'none', su: 'refuse', suSay }); assert.equal(await Lx.trySu(b.sh, 'root', ROOT), 'not-allowed', suSay);
    const r = await runTarget(b.ch, T({ rootTries: [RT(ROOT)] }), 'precheck'); assert.deepEqual([st(r), att(r), b.given().filter((x) => x.startsWith('su:'))], [['excluded', 'su-blocked'], ['admin/a:ok'], []], suSay);
  }
});

test('⑤ 계정이 잠겼다고 서버가 말하면 거부로 굳히지 않고 멈춘다 — 다음 후보를 넣지 않는다(A-5)', async () => {
  const b = box({ sudo: 'none', su: 'locked' }); assert.equal(await Lx.trySu(b.sh, 'root', ROOT), 'lockout');
  const r = await runTarget(b.ch, T({ rootTries: [RT(ROOT, 'r'), RT('Other#1', 'o')] }), 'precheck');
  assert.deepEqual([st(r), att(r), b.given().filter((x) => x === 'su:root').length], [['unreachable', 'lockout'], ['admin/a:ok', 'su:root/r:lost'], 2], '한 번만 넣었다(앞의 확인까지 두 번)');
  const pre = box({ sudo: 'none', su: 'refuse', suSay: 'The account is locked due to 3 failed logins.\n(10 minutes left to unlock)\nsu: Authentication failure' });
  assert.equal(await Lx.trySu(pre.sh, 'root', ROOT), 'lockout:0'); assert.deepEqual(att(await runTarget(pre.ch, T({ rootTries: [RT(ROOT)] }), 'precheck')), ['admin/a:ok'], '묻기 전에 거절했다 — 시도가 아니다');
  // 로그인 계정이 잠긴 sudo 도 같다
  const s = box({ sudo: 'locked' }); assert.equal(await Lx.trySudo(s.sh, ADMIN), 'lockout:0'); assert.deepEqual([st(await runTarget(s.ch, T({ rootTries: [RT(ROOT)] }), 'precheck')), s.given()], [['unreachable', 'lockout'], []]);
  // 잠금 문구는 pam 이 실제로 하는 말만 — 비슷한 안내 글로 멈추지 않는다
  const say = (stderr) => Lx.trySu({ exec: async () => ({ code: 1, stdout: '\nPWR begin\n', stderr: `\nPWR begin\nPassword: ${stderr}\nsu: Authentication failure\n` }) }, 'root', 'x');
  for (const m of ['Account locked due to 6 failed logins', 'Account temporary locked (118 seconds left)', 'The account is locked due to 3 failed logins.', '(10 minutes left to unlock)']) assert.equal(await say(m), 'lockout', m);
  assert.equal(await say('Accounts will be locked after 5 failures'), 'reject');
  // 값은 들어갔고 답은 값에 대해 알려 준 것이 없다 — 검증에서는 답 없는 시도로 남기고 멈춘다. 묻기 전의 잠금은 넣지 않은 것이다
  assert.deepEqual([Lx.suLogin('lockout'), Lx.suLogin('lockout:0')], [{ login: 'lockout', sent: true }, { login: 'lockout', sent: false }]);
  const v = await verifyTarget(b.ch, { key: 'k1', family: 'linux', verify: [{ account: 'root', value: ROOT, fp: FP('r'), direct: false }, { account: 'svc', value: 'S1', fp: FP('s'), direct: false }], via: { account: 'admin', value: ADMIN, fp: FP('a') } });
  assert.deepEqual([v.state, v.accounts.map((a) => `${a.account}:${a.login}`), att(v)], ['verify-pending', ['root:lockout'], ['admin/a:ok', 'su:root/r:lost']]);
  // 점검 뒤에 잠긴 서버의 변경 — 까닭은 '잠금' 이고 서버는 그대로다
  assert.deepEqual([await Lx.changeLinux(b.sh, { escalation: 'su', rootPw: ROOT, account: 'root', newValue: NEW.root }), b.value('root'), b.chpLines()], [{ ok: false, code: 'lockout' }, ROOT, 0]);
});

test('⑤ 거부와 만료를 함께 말하면 가리지 못함이다 · Permission denied 는 다음 후보로 간다', async () => {
  const say = (stderr, stdout = '') => Lx.trySu({ exec: async () => ({ code: 1, stdout: `\nPWR begin\n${stdout}`, stderr: `\nPWR begin\nPassword: ${stderr}` }) }, 'root', 'x');
  assert.equal(await say('Your account has expired; please contact your system administrator.\nsu: Authentication failure\n'), 'error', 'Ubuntu — 계정이 만료돼도 같은 말로 끝낸다(값은 맞을 수 있다)');
  assert.equal(await say('You are required to change your password immediately (administrator enforced).\nsu: Authentication failure\n'), 'error');
  assert.equal(await say('su: Authentication failure\n'), 'reject'); assert.equal(await say('su: Permission denied\n'), 'error');
  // sudo 가 이 계정의 비밀번호가 만료됐다고 한다 — su 로 갈 수 있으면 가고, 없으면 그 까닭으로 말한다('승격 불가 · 제외' 가 아니다)
  const over = () => box({ session: { trySudo: async () => 'expired' } });
  assert.deepEqual([st(await runTarget(over().ch, T(), 'precheck')), st(await runTarget(over().ch, T({ rootTries: [RT(ROOT)] }), 'precheck'))], [['unreachable', 'password-expired'], ['pending', '']]);
  const b = box({ sudo: 'none', su: 'silent' }); const r = await runTarget(b.ch, T({ rootMax: 2, rootTries: [RT('Wrong#1', 'w'), RT(ROOT)] }), 'change');
  assert.deepEqual([st(r), att(r), b.value('root')], [['changed', ''], ['admin/a:ok', 'su:root/w:unclear', 'su:root/r:ok'], NEW.root]);
  // 상한을 알려 주지 않는 옛 중앙은 가리지 못한 답을 세지 않는다 — 누를 때마다 다시 쌓이므로 하나에서 그친다(ZA-6: 상한을 18번 넘었다). 거부라고 분명히 말하는 서버에서는 전처럼 다음 후보로 간다
  const old = box({ sudo: 'none', su: 'silent' }); const o = await runTarget(old.ch, T({ rootTries: [RT('Wrong#1', 'w'), RT(ROOT)] }), 'precheck'); assert.deepEqual([st(o), att(o)], [['unreachable', 'unknown-escalation'], ['admin/a:ok', 'su:root/w:unclear']]);
  const says = box({ sudo: 'none' }); const y = await runTarget(says.ch, T({ rootTries: [RT('Wrong#1', 'w'), RT(ROOT)] }), 'precheck'); assert.deepEqual([st(y), att(y)], [['pending', ''], ['admin/a:ok', 'su:root/w:reject', 'su:root/r:ok']]);
});

/* ═══ ⑥ 나가지 않은 명령 ═══ */

const gone = () => Object.assign(new Error('Not connected'), { notStarted: true });

test('⑥ 끊긴 접속으로 부른 명령은 \'넣었다\' 고 적지 않는다 — 요청이 나간 뒤 끊긴 것은 적는다(A-9)', async () => {
  const dead = box({ exec: () => gone() }); assert.deepEqual([await Lx.trySudo(dead.sh, ADMIN), await Lx.trySu(dead.sh, 'root', ROOT), await Lx.trySuDropped(dead.sh, 'svc', 'x')], ['unsent', 'unsent', 'unsent']);
  assert.equal(await Lx.verifyHash(dead.sh, { escalation: 'sudo', loginPw: ADMIN, account: 'root', value: 'x' }), 'unknown'); assert.deepEqual(Lx.suLogin('unsent'), { login: 'unreachable', sent: false });
  const at = async (n, err, conf = {}) => { const b = box({ ...conf, exec: (c, i) => (i === n ? err() : null) }); const r = await runTarget(b.ch, T({ rootTries: [RT(ROOT)] }), 'precheck'); return [st(r), att(r)]; };
  assert.deepEqual(await at(1, gone), [['unreachable', 'network'], ['admin/a:ok']], '점검 명령부터 나가지 못했다');
  assert.deepEqual(await at(2, gone), [['unreachable', 'network'], ['admin/a:ok']]); assert.deepEqual(await at(3, gone, { sudo: 'none' }), [['unreachable', 'network'], ['admin/a:ok']]);
  assert.deepEqual(await at(3, () => new Error('ECONNRESET'), { sudo: 'none' }), [['unreachable', 'unknown-escalation'], ['admin/a:ok', 'su:root/r:lost']]);
  // 답이 오지 않은 것(시한 · 끊김)은 넣은 것이다
  const cut = { code: null, stdout: '', stderr: '' }; assert.deepEqual([await Lx.trySu({ exec: async () => cut }, 'root', 'x'), await Lx.trySudo({ exec: async () => cut }, 'x')], ['cut', 'cut']);
});

test('⑥ 변경 명령이 나가지 못했다 — 시한이 지난 뒤면 까닭은 시한이다(미변경 · 접속 실패가 아니다)', async () => {
  for (const [late, reason] of [[false, 'network'], [true, 'timeout']]) {
    const ac = new AbortController(); const b = box({ session: { change: async () => { if (late) ac.abort(); return { ok: false, code: 'network' }; } } });
    const r = await runTarget(b.ch, T(), 'change', { signal: ac.signal }); assert.deepEqual([st(r), r.accounts.map((a) => [a.account, a.state, a.reason]), b.value('root')], [['failed', reason], [['root', 'failed', reason], ['admin', 'pending', '']], ROOT]);
  }
});

test('⑥ 해시 대조가 값이 나가기 전에 끊겼다 — 승격 값의 거부 하나로 센다(빈 입력으로 시작된 sudo) · 나가지도 않았으면 세지 않는다', async () => {
  // 값이 나간 뒤에 끊긴 것(표지 없음)은 승격이 거부됐는지 알 수 없다 — 변경 명령과 같은 자로 센다(sudo 는 셋)
  const V = { key: 'k1', family: 'linux', verify: [{ account: 'root', value: ROOT, fp: FP('r'), direct: false }], via: { account: 'admin', value: ADMIN, fp: FP('a') } };
  for (const [mark, n] of [[{ noInput: true }, 1], [{ noInput: true, notStarted: true }, 0], [{}, 3]]) {
    const cut = async () => { throw Object.assign(new Error('Not connected'), mark); };
    const r = await runTarget(box({ session: { verifyHash: cut } }).ch, T(), 'change'); assert.deepEqual([st(r), att(r)], [['changed', ''], ['admin/a:ok', ...Array(n).fill('admin/a:lost')]]);
    const v = await verifyTarget(box({ su: 'refuse', session: { verifyHash: cut } }).ch, V);
    assert.deepEqual([v.state, att(v)], ['verify-pending', ['admin/a:ok', ...Array(n).fill('admin/a:lost')]], JSON.stringify(mark));
    // sudo 를 쓰지 않는 길(암호 없는 sudo)이면 넣은 승격 값이 없다
    const w = await verifyTarget(box({ sudo: 'nopasswd', su: 'refuse', session: { verifyHash: cut } }).ch, V); assert.deepEqual(att(w), ['admin/a:ok']);
  }
});

test('⑥ 검증 — 나가지 않은 확인은 답 없는 시도가 아니다(A-9)', async () => {
  const b = box({ sudo: 'none', exec: (c, i) => (i >= 2 ? gone() : null) });
  const v = await verifyTarget(b.ch, { key: 'k1', family: 'linux', verify: [{ account: 'root', value: ROOT, fp: FP('r'), direct: false }], via: { account: 'admin', value: ADMIN, fp: FP('a') } });
  assert.deepEqual([v.state, att(v)], ['verify-pending', ['admin/a:ok']]);
});

/* ═══ ⑦ 묻지 않는 sudo ═══ */

test('⑦ sudo 가 묻지 않고 열리는 서버 — 로그인 값의 줄이 chpasswd 의 첫 줄이 되지 않는다(A-14)', async () => {
  const b = box({ sudo: 'noask' }); assert.equal(await Lx.trySudo(b.sh, ADMIN), 'ok');
  const r = await runTarget(b.ch, T(), 'change'); assert.deepEqual([st(r), b.value('root'), b.value('admin'), b.chpLines(), b.given()], [['changed', ''], NEW.root, NEW.admin, 2, []], '계정마다 한 줄 · 넣은 값은 없다');
  // 묻는 서버 · su 도 같은 명령으로 된다
  for (const [conf, o] of [[{}, {}], [{ sudo: 'none' }, { rootTries: [RT(ROOT)] }], [{ sudo: 'nopasswd' }, {}]]) {
    const x = box(conf); assert.deepEqual([st(await runTarget(x.ch, T(o), 'change')), x.value('root'), x.value('admin'), x.chpLines()], [['changed', ''], NEW.root, NEW.admin, 2], JSON.stringify(conf));
  }
  // su 가 묻지 않는 서버로는 올라가지 않는다(사용자 결정 2026-12-24 — 묻지 않은 su 는 근거가 아니고 그 세션을 쓰지 않는다): 제외이고 서버는 그대로다. 앞 판은 그 su 로 바꿨다
  const x = box({ sudo: 'none', su: 'trust' }); assert.deepEqual([st(await runTarget(x.ch, T({ rootTries: [RT('Any#1')] }), 'change')), x.value('root'), x.value('admin'), x.chpLines()], [['excluded', 'pw-unasked'], ROOT, ADMIN, 0]);
});

test('⑦ 값 줄을 받지 못한 명령은 아무것도 하지 않는다 — 확인 줄(PWR)이 없으면 바꾸지 않는다', async () => {
  const b = box({ sudo: 'nopasswd' }); const raw = b.sh.exec; const dropped = { exec: (c, ms, o = {}) => raw(c, ms, { ...o, stdin: String(o.stdin).replace('PWR\n', 'junk\nmore\n') }) };
  assert.deepEqual(await Lx.changeLinux(dropped, { escalation: 'sudo-nopasswd', account: 'root', newValue: NEW.root }), { ok: false, code: 'change-error' }); assert.deepEqual([b.value('root'), b.chpLines()], [ROOT, 0]);
  assert.equal(await Lx.verifyHash(dropped, { escalation: 'sudo-nopasswd', account: 'root', value: ROOT }), 'unknown');
  assert.deepEqual(Lx.changeAnswer({ code: null, stdout: '\nPWR begin\n\nPWR input\n', stderr: '' }, 'sudo'), { ok: false, code: 'change-error' }, '그 뒤에 끊겼어도 바꾸지 않은 것이 분명하다 — 결과 모름이 아니다');
});

/* ═══ ⑧ 서버 쪽 시한 ═══ */

test('⑧ `timeout -k` 를 모르는 서버에서도 바꾼다 · 시한에 끊긴 변경은 까닭을 \'시한 초과\' 로 적는다(A-16)', async () => {
  const b = box({ oldTimeout: true }); assert.deepEqual([st(await runTarget(b.ch, T(), 'change')), b.value('root')], [['changed', ''], NEW.root], '예전에는 전부 실패였다');
  for (const conf of [{ chp: 'slow' }, { chp: 'slow', oldTimeout: true }]) {
    const s = box(conf); const r = await runTarget(s.ch, T(), 'change'); assert.deepEqual([st(r), r.accounts.map((a) => [a.account, a.state, a.reason]), s.value('root')], [['failed', 'timeout'], [['root', 'failed', 'timeout'], ['admin', 'pending', '']], ROOT], JSON.stringify(conf));
  }
});

test('⑧ 보내는 명령의 시한 — chpasswd 는 우리가 포기하기 전에 서버가 끊고, 묻기 두 번이 명령의 시한 안에 든다', async () => {
  const seen = []; const spy = { exec: async (cmd, ms) => { seen.push({ cmd, ms }); return { code: 0, stdout: '', stderr: '' }; } };
  await Lx.changeLinux(spy, { escalation: 'root', account: 'root', newValue: 'x' }); await Lx.trySudo(spy, 'x'); await Lx.probeLinux(spy, []);
  const [chg, sudo, probe] = seen; assert.ok(chg.cmd.includes('"timeout -k 3 12" "timeout 12"')); assert.ok((12 + 3) * 1000 < chg.ms);
  const ask = Number(/timeout -s KILL (\d+)/.exec(sudo.cmd)[1]); assert.ok(ask >= 12 && ask * 2000 < sudo.ms, '이름 풀이가 막힌 서버의 sudo 는 10초 넘게 걸려 묻는다'); assert.ok(sudo.cmd.includes(`sleep ${ask + 1} `), '물음이 끝날 때까지 입력을 열어 둔다');
  assert.ok(Number(/timeout -s KILL (\d+)/.exec(probe.cmd)[1]) * 1000 < probe.ms / 2);
});

/* ═══ ⑨ 보냄 표시 · 통로와의 약속 ═══ */

test('⑨ \'보냄\' 을 적지 못하면 그 계정은 보내지 않는다 — 앞 계정의 결과와 시도 기록은 남는다(B-2)', async () => {
  const run = async (bad, code) => { const b = box(); const r = await runTarget(b.ch, T(), 'change', { onSent: async (a) => { if (a === bad) throw Object.assign(new Error('x'), { code }); } }); return [st(r), r.accounts.map((a) => `${a.account}:${a.state}:${a.reason}`), att(r), b.value('root') === NEW.root, b.value('admin') === NEW.admin, b.chpLines()]; };
  assert.deepEqual(await run('root', 'PW_PLAN_GONE'), [['failed', 'plan-missing'], ['root:failed:plan-missing', 'admin:pending:'], ['admin/a:ok'], false, false, 0]);
  assert.deepEqual(await run('admin', 'PW_PLAN_GONE'), [['failed', 'plan-missing'], ['root:changed:', 'admin:failed:plan-missing'], ['admin/a:ok'], true, false, 1]);
  assert.deepEqual((await run('root', 'SQLITE_BUSY')).slice(0, 2), [['failed', 'internal'], ['root:failed:internal', 'admin:pending:']]);
  for (const k of ['plan-missing', 'internal', 'timeout', 'lockout', 'su-budget', 'password-expired', 'network']) assert.ok(REASONS[k], k);
});

/** 통로만 가짜인 대상 — 계정마다 정해 둔 답. */
const fakeCh = (ans, session = {}) => { const opened = []; return { opened, kind: 'ssh', errorKinds: {}, async open(t, a, v, o) { opened.push(`${a}/${v}`); const x = ans[a]; const r = typeof x === 'function' ? x(v, o) : x; return r.login === 'ok' ? { sent: true, ...r, session: { persistent: true, probe: async () => ({ uid: 0, user: a, escalation: 'root', accounts: { root: 'local', [a]: 'local' }, uses: {}, shells: {}, su: 'ok' }), change: async () => ({ ok: true }), verifyHash: async () => 'ok', async close() {}, ...session } } : r; }, async validate() { return { login: 'unknown' }; } }; };
const two = (o = {}) => T({ tries: [{ account: 'admin', fp: FP('a'), value: 'A1' }, { account: 'admin', fp: FP('b'), value: 'A2' }, { account: 'root', fp: FP('r'), value: 'R1' }], ...o });

test('⑨ 들어갈 길이 없는 계정만 닫고 다른 계정의 후보로 간다 — 받아들인 값은 맞음으로 적는다(통로와의 약속)', async () => {
  // 두 단계 인증은 값이 맞아도 서버의 실패 하나로 남는다(PAM 이 끝까지 가지 않는다 — XA-3) — 맞음으로 적으면 점검마다 쌓이는 것을 포탈이 모른다. 만료는 끝까지 간다
  for (const [code, word] of [['more-auth', 'admin/a:lost'], ['password-expired', 'admin/a:ok']]) {
    const shut = { login: code === 'more-auth' ? code : 'error', sent: true, code, accepted: true };
    const c = fakeCh({ admin: shut, root: { login: 'ok' } }); const r = await runTarget(c, two(), 'precheck'); assert.deepEqual([st(r), att(r), c.opened], [['pending', ''], [word, 'root/r:ok'], ['admin/A1', 'root/R1']], '맞은 값이다 — 같은 계정의 다른 후보는 넣지 않는다');
    const d = fakeCh({ admin: shut, root: { login: 'reject', sent: true } }); const q = await runTarget(d, two(), 'precheck'); assert.deepEqual([st(q), att(q)], [['unreachable', code], [word, 'root/r:reject']], '아무도 들어가지 못하면 그 까닭이 먼저다');
  }
  const n = fakeCh({ admin: { login: 'no-password', sent: false, code: 'no-password-login' }, root: { login: 'reject', sent: true } }); assert.deepEqual(st(await runTarget(n, two(), 'precheck')), ['mismatch', 'auth-reject']);
  const dns = fakeCh({ admin: { login: 'unreachable', sent: false, code: 'dns' }, root: { login: 'ok' } }); const u = await runTarget(dns, two(), 'precheck'); assert.deepEqual([u.state, att(u), dns.opened], ['unreachable', [], ['admin/A1']], '이름을 풀지 못했다 — 서버 전체의 일이다');
});

test('⑨ 연 뒤에 값이 거부되면(게스트 — 호출마다 인증한다) 그 수만큼 적는다 · 검증의 새 값이 받아들여졌으면 맞음이다', async () => {
  let say = null; const c = fakeCh({ admin: (v, o) => { say = o.onLoginReject; return { login: 'ok' }; } }, { probe: async () => { say(); say(); return null; } });
  const r = await runTarget(c, T(), 'precheck'); assert.deepEqual([st(r), att(r)], [['unreachable', 'internal'], ['admin/a:ok', 'admin/a:unclear', 'admin/a:unclear']]);
  const over = { login: 'error', sent: true, code: 'password-expired', accepted: true };
  const v = await verifyTarget(fakeCh({ admin: over }), { key: 'k1', family: 'linux', verify: [{ account: 'admin', value: 'N1', fp: FP('n'), direct: true }], via: null }); assert.deepEqual([v.state, att(v)], ['changed', ['admin/n:ok']]);
  const N = { key: 'k1', family: 'linux', verify: [{ account: 'root', value: 'N1', fp: FP('n'), direct: false }], via: { account: 'admin', value: 'A1', fp: FP('a') } };
  const w = await verifyTarget(fakeCh({ admin: over }), N); assert.deepEqual([w.state, w.via, att(w)], ['verify-pending', { account: 'admin', login: 'ok' }, ['admin/a:ok']], '경유 계정의 값은 맞지만 들어갈 수 없다');
  const late = fakeCh({ admin: (val, o) => { say = o.onLoginReject; return { login: 'ok' }; } }, { probe: async () => { say(); return null; }, trySu: async () => 'not-allowed' });
  const x = await verifyTarget(late, N); assert.deepEqual([x.state, att(x)], ['verify-pending', ['admin/a:ok', 'admin/a:unclear']], '경유로 들어간 뒤에 그 값이 거부됐다');
  // 로그인 계정 자신의 새 값 — 서버가 받아들였으면 그 뒤에 다른 확인을 더 요구했어도 바뀐 것이다
  const g = box(); const open = g.ch.open; g.ch.open = async (t0, a, val, o) => (val === NEW.admin ? { login: 'more-auth', sent: true, code: 'more-auth', accepted: true } : open(t0, a, val, o));
  const y = await runTarget(g.ch, T({ planFps: { root: FP('m'), admin: FP('n') } }), 'change'); assert.deepEqual([st(y), y.accounts.map((a) => a.state), att(y)], [['changed', ''], ['changed', 'changed'], ['admin/a:ok', 'admin/n:lost']], '맞는 값이지만 서버에는 실패 하나로 남는다');
});

test('⑨ 변경 때 승격 값이 거부되면 서버에 쌓인 수만큼 적는다 — sudo 는 셋 · su 는 하나 · 통로의 로그인이 거부된 것은 승격의 시도가 아니다', async () => {
  /** 점검 뒤 서버의 값이 바뀐 것처럼 — 변경 명령에만 다른 승격 값을 넣는다. */
  const stale = (b, over) => { let n = 0; const open = b.ch.open; b.ch.open = async (...a) => { const r = await open(...a); if (r.session && n === 0) { n = 1; const f = r.session.change; r.session.change = (p) => (typeof over === 'function' ? over(p, a[3]) : f({ ...p, ...over })); } return r; }; return b; };
  const b = stale(box(), { loginPw: 'Wrong#1' }); const r = await runTarget(b.ch, T(), 'change');
  assert.deepEqual([st(r), att(r), b.fails('admin')], [['failed', 'auth-reject'], ['admin/a:ok', 'admin/a:lost', 'admin/a:lost', 'admin/a:lost'], 3], 'sudo 는 뒤의 두 줄까지 답으로 읽는다');
  for (const su of ['ask', 'silent']) {                 // 둘째는 거부를 Permission denied 라고 한다(pam_faillock)
    const c = stale(box({ sudo: 'none', su }), { rootPw: 'Wrong#1' }); const q = await runTarget(c.ch, T({ rootTries: [RT(ROOT)] }), 'change');
    assert.deepEqual([st(q), att(q), c.fails('root')], [['failed', 'auth-reject'], ['admin/a:ok', 'su:root/r:ok', 'su:root/r:unclear'], 1], su);
  }
  // 새 값이 거부됐다 — 해시가 바뀐 것을 봤으면 옛 root 값으로 su 를 부르지 않는다(반드시 거부된다 · XA-4). 바뀌었는지 모르면 한 번 되돌려 보고, 옛 값도 통하지 않으면 그것도 root 의 실패 하나다
  for (const [hide, more, fails] of [[false, [], 0], [true, ['su:root/r:unclear'], 1]]) {
    const z = box({ sudo: 'none' }); const open = z.ch.open; z.ch.open = async (...a) => { const s = await open(...a); if (s.session) { const su = s.session.trySu; const chg = s.session.change; s.session.trySu = async (acc, v) => (v === NEW.root ? 'reject' : su(acc, v)); if (hide) s.session.change = async (p) => { const { hashChanged: _, ...x } = await chg(p); return x; }; } return s; };
    const back = await runTarget(z.ch, T({ rootTries: [RT(ROOT)], planFps: { root: FP('n') } }), 'change'); assert.deepEqual([st(back), att(back), z.fails('root')], [['check', 'verify-reject'], ['admin/a:ok', 'su:root/r:ok', 'su:root/n:reject', ...more], fails], String(hide));
  }
  // 점검 뒤에 잠겼다 — 넣은 값에 대해 알려 준 것이 없다(거부가 아니라 답 없음으로 센다)
  const l = stale(box({ sudo: 'none' }), async () => ({ ok: false, code: 'lockout' })); const lk = await runTarget(l.ch, T({ rootTries: [RT(ROOT)] }), 'change'); assert.deepEqual([st(lk), att(lk)], [['failed', 'lockout'], ['admin/a:ok', 'su:root/r:ok', 'su:root/r:lost']]);
  // 요청은 닿았는데 값이 나가기 전에 끊겼다(`blank`) — 서버는 빈 입력으로 명령을 시작했을 수 있다: 거부 하나로 센다. 나가지도 않았으면 세지 않는다
  for (const [conf, o, more] of [[{}, {}, 'admin/a:lost'], [{ sudo: 'none' }, { rootTries: [RT(ROOT)] }, 'su:root/r:lost']]) for (const blank of [true, undefined]) {
    const e = stale(box(conf), async () => ({ ok: false, code: 'network', blank })); const x = await runTarget(e.ch, T(o), 'change'); assert.deepEqual([st(x), att(x).filter((v) => !v.endsWith(':ok'))], [['failed', 'network'], blank ? [more] : []], `${more} ${blank}`);
  }
  // 게스트 통로 — 호출마다 하는 로그인이 거부됐다(`atLogin`): 통로가 이미 알렸고(onLoginReject) 승격에는 아무것도 넣지 않았다
  for (const [conf, o] of [[{}, {}], [{ sudo: 'none' }, { rootTries: [RT(ROOT)] }]]) {
    const g = stale(box(conf), async (p, hooks) => { hooks.onLoginReject(); return { ok: false, code: 'auth-reject', atLogin: true }; });
    const x = await runTarget(g.ch, T(o), 'change'); assert.deepEqual([st(x), att(x).filter((v) => !v.endsWith(':ok'))], [['failed', 'auth-reject'], ['admin/a:unclear']], JSON.stringify(conf));
  }
});

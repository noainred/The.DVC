// v3.141 — '시도 기록' 을 다시 세운 뒤의 규칙(2차 반증 XA · XD · YC): **시도 줄 하나 = 서버가 센 실패(또는 맞음) 하나** · 점검 · 변경 · 검증이 같은 비용 표를 쓴다 · root 의 횟수는 하나(직접 로그인 + su + sudo 가 물은 것).
//   앞쪽은 재현된 결함 하나씩, 마지막은 무작위 순서의 모형이다(_pwModel.js — 서버가 센 수와 포탈이 센 수를 걸음마다 견준다).
import './_isolateConfig.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { pwModel, MIN } from './_pwModel.js';

const M = await pwModel('hunt3123u'); const { R, O, C, db } = M;
const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js');
const { changeLinux, trySudo, trySu, verifyHash } = await import('../src/pwrotate/linux.js');
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
const { holdRowsOf, tallyOf, placeHoldsSync, SU_ROOT } = await import('../src/pwrotate/holds.js');
const { REASONS } = await import('../src/pwrotate/classify.js');
after(() => M.close());

const HAND = 'By-Hand-0001!';   // 후보에 없는 값
/** 가짜 서버의 기본 — 묻기만 해도 쌓이지 않고, sudo 는 root 의 것을 묻고, su 가 된다. */
const conf = (o = {}) => ({ tally: false, sudo: 'target', su: 'ok', hash: true, two: new Set(), ...o });
const SET = { perAccountTries: 2, perTargetTries: 3, tryWindowMin: 60 };
let n = 0;
const newOp = async (t, candidates, accounts = {}) => { n += 1; return (await M.mk(`u-${n}`, [t], { candidates, accounts: { linuxLogin: ['admin'], root: true, loginSelf: true, ...accounts } })).id; };
const go = async (run, o) => { const r = await run; await (o ? M.edge(r, o) : r.done); return r; };
const LOSE = { lose: () => true };
const lines = (r) => r.attempts.map((a) => `${a.account}/${a.fp}:${a.result}${a.by ? `(${a.by})` : ''}`);
const nextWindow = () => M.wait(61 * MIN);

test('1) 넣을 새 후보가 없는 서버를 되풀이해 점검해도 root 에는 시도 창마다 하나만 쌓인다(묻기만 해도 쌓이는 서버 — XA-1ⓑ)', async () => {
  const { t, s } = await M.scene(SET, conf({ tally: true }), { root: HAND, admin: C[0] }); const op = await newOp(t, [C[0], C[1]]);
  const per = []; const says = [];
  for (let w = 0; w < 5; w += 1) {
    const before = s.count('root'); await go(R.startPrecheck(op)); const first = s.count('root') - before; says.push(M.pre(op, t).join('/')); await go(R.startPrecheck(op)); per.push([first, s.count('root') - before - first]);
    assert.ok((await M.counted(t)).root >= s.count('root', Date.now() - 60 * MIN), `창 ${w + 1}: 포탈이 센 수가 모자라다`); nextWindow();
  }
  assert.ok(per.every(([a, b]) => a <= SET.perAccountTries && b === 0), `창마다 [첫 점검, 다시 점검] = ${JSON.stringify(per)}`);
  assert.deepEqual(per.slice(2), [[1, 0], [1, 0], [1, 0]], 'root 후보를 다 넣어 본 뒤에는 sudo 에 한 창에 한 번만 다시 묻는다(그 사이 sudo 설정을 고쳤을 수 있다)');
  assert.deepEqual(says.slice(2), Array(3).fill('excluded/no-escalation'), '후보를 다 넣고 sudo 도 확인했다 — 상한 탓으로 말하지 않는다');
});

test('2) 회신이 사라져도 sudo 가 물어서 쌓인 것까지 센다 — 상한에 닿았으면 그 창에는 root 값을 더 넣지 않는다(XA-2 · XD-1)', async () => {
  for (const tally of [true, false]) {
    const { t, s } = await M.scene({ ...SET, perAccountTries: 3 }, conf({ tally }), { root: C[2], admin: C[0] }, { exec: 'edge:edge-m' }); const op = await newOp(t, [C[0], C[1]]);
    for (let i = 0; i < 4; i += 1) {
      await go(R.startPrecheck(op), LOSE); const m = await M.counted(t);
      for (const a of ['root', 'admin']) assert.ok((m[a] || 0) >= s.count(a), `${a}: 서버 ${s.count(a)} · 포탈 ${m[a] || 0}(tally ${tally})`);
      assert.ok(s.count('root') <= 3, `root 에 ${s.count('root')}`);
    }
    await go(R.startPrecheck(op), {}); assert.deepEqual(M.pre(op, t), ['unreachable', 'try-hold']);   // 답을 모르는 것이 상한을 채웠다 — '불일치' 가 아니라 '기다림' 이다
  }
  // 보내기 직전에 적는 것: 누구의 것을 묻는지 모르므로 양쪽 다, 서버에 쌓일 수 있는 가장 많은 수로(옛 엣지는 로그인 값을 sudo 에 그대로 넣는다)
  const rows = holdRowsOf('precheck', { key: 'k', family: 'linux', tries: [{ account: 'root', fp: 'r1' }, { account: 'admin', fp: 'a1' }, { account: 'admin', fp: 'a2' }], rootTries: [{ fp: 'r2' }] });
  const many = {}; for (const r of rows) { const id = `${r.account}/${r.fp}:${r.kind}`; many[id] = (many[id] || 0) + 1; }
  assert.deepEqual(many, { 'root/r1:login': 1, 'admin/a1:login': 1, 'admin/a2:login': 1, 'su:root/r2:login': 1, 'admin/a1:sudo': 4, 'su:root/a1:sudo': 4 });
});

test('3) 두 단계 인증을 요구하는 계정 — 값이 맞아도 서버의 횟수는 는다: 상한에서 멈추고 기다린다(XA-3)', async () => {
  const { t, s } = await M.scene(SET, conf({ two: new Set(['admin']) }), { root: C[1], admin: C[0] }); const op = await newOp(t, [C[0], C[1]]);
  const seen = []; for (let i = 0; i < 4; i += 1) { await go(R.startPrecheck(op)); seen.push([s.count('admin'), ...M.pre(op, t)]); }
  assert.ok(seen.every(([c]) => c <= 2), JSON.stringify(seen)); assert.deepEqual(seen.at(-1), [2, 'unreachable', 'try-hold']); assert.equal((await M.counted(t)).admin, 2);
  nextWindow(); await go(R.startPrecheck(op)); assert.deepEqual(M.pre(op, t), ['unreachable', 'more-auth'], '창이 지나면 다시 본다 — 까닭은 그대로다');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM attempts WHERE key = ? AND result = 'reject'", t.key).n, 0, '맞는 값을 거부로 적지 않는다');
});

test('4) 되돌리기 — 방금 바꾼 그 계정의 값으로 sudo 를 열 때는 지금 서버에 있는 값을 넣는다(XA-4 = XD-3)', async () => {
  const { t, s } = await M.scene(SET, conf({ sudo: 'own', denyAfter: new Set(['admin']) }), { root: C[1], admin: C[0] }); const op = await newOp(t, [C[0]], { root: false });
  await go(R.startPrecheck(op)); await M.plan(op); s.log = []; await go(R.startWave(op, { by: 'alice', ackAttention: true }));
  assert.deepEqual([M.st(op, t), s.acc.admin === C[0], s.count('admin')], [['reverted', 'verify-reject'], true, 0], s.log.join(' · '));
  // 해시가 바뀐 것을 보지 못했으면 어느 값이 있는지 모른다 — sudo 에 넣지 않고 '확인 필요' 로 둔다
  const sent = []; const session = { persistent: true, async probe() { return { uid: 1000, user: 'admin', escalation: 'none', sudoAsk: 'admin', askCost: false, su: 'ok', accounts: { admin: 'local' }, shells: {} }; }, async trySudo() { return 'ok'; }, async change(p) { sent.push(p.newValue); return { ok: true }; }, async close() {} };
  const ch = { errorKinds: {}, open: async (x, a, pw) => (pw === 'new' ? { login: 'reject' } : { login: 'ok', session }) };
  const r = await runTarget(ch, { key: 'k', family: 'linux', tries: [{ account: 'admin', fp: 'fA', value: 'old' }], want: { login: true }, plan: { admin: 'new' }, planFps: { admin: 'fN' } }, 'change');
  assert.deepEqual([r.state, sent, lines(r)], ['check', ['new'], ['admin/fA:ok', 'admin/fN:reject']]);
});

test('5) 변경의 답이 끊기면 승격에 넣은 값의 몫도 센다 — 승격을 지났다는 표지를 봤으면 아니다(XA-5)', async () => {
  const target = { key: 'k', family: 'linux', tries: [{ account: 'admin', fp: 'fA', value: 'old' }], rootTries: [{ fp: 'fR', value: 'rootpw' }], want: { root: true, login: false }, plan: { root: 'new' }, planFps: { root: 'fN' }, opts: { revert: false } };
  const run = async (how, probe, answer) => { const session = { persistent: true, async probe() { return { uid: 1000, user: 'admin', escalation: 'none', su: 'ok', accounts: { root: 'local', admin: 'local' }, shells: {}, ...probe }; }, async trySudo() { return how === 'sudo' ? 'ok' : 'not-allowed'; }, async trySu(a, pw) { return a === 'root' && pw === 'rootpw' ? 'ok' : 'cut'; }, async change() { if (answer) return answer; throw new Error('끊김'); }, async close() {} };
    return lines(await runTarget({ errorKinds: {}, open: async () => ({ login: 'ok', session }) }, target, 'change')); };
  const own = { sudoAsk: 'admin', askCost: false };
  assert.deepEqual(await run('sudo', own), ['admin/fA:ok', ...Array(3).fill('admin/fA:lost(sudo)'), 'su:root/fN:lost'], 'sudo 는 한 번에 셋까지 쌓는다');
  assert.deepEqual(await run('su', own), ['admin/fA:ok', 'su:root/fR:ok', 'su:root/fR:lost', 'su:root/fN:lost']);
  assert.deepEqual(await run('sudo', own, { ok: false, unknown: true, up: true }), ['admin/fA:ok', 'su:root/fN:lost']);
  assert.deepEqual(await run('sudo', own, { ok: false, code: 'auth-reject' }), ['admin/fA:ok', ...Array(3).fill('admin/fA:lost(sudo)')]);
});

test('6) 새 값의 확인에서도 통로가 아는 까닭을 그대로 적는다 — 이름을 풀지 못함을 네트워크 탓으로 돌리지 않는다(XA-7)', async () => {
  assert.ok(REASONS.dns); let opened = 0;
  const session = { persistent: true, async probe() { return { uid: 0, user: 'root', escalation: 'root', accounts: { root: 'local' }, shells: {} }; }, async change() { return { ok: true }; }, async close() {} };
  const ch = { errorKinds: {}, open: async () => { opened += 1; return opened === 1 ? { login: 'ok', session } : { login: 'unreachable', sent: false, code: 'dns' }; } };
  const r = await runTarget(ch, { key: 'k', family: 'linux', tries: [{ account: 'root', fp: 'fA', value: 'old' }], want: { root: true }, plan: { root: 'new' }, planFps: { root: 'fN' } }, 'change');
  assert.deepEqual([r.state, r.reason, lines(r)], ['verify-pending', 'dns', ['root/fA:ok']], '나가지 않은 값은 세지 않는다');
  // 시한에 끊긴 확인은 거부처럼 보여도 거부로 굳히지 않는다 — 서버가 세었을 수 있으므로 횟수로만 남긴다(변경 · 검증이 같다)
  const late = () => { const ac = new AbortController(); let k = 0; return { signal: ac.signal, ch: { errorKinds: {}, open: async () => { k += 1; if (k === 1) return { login: 'ok', session }; ac.abort(); return { login: 'reject' }; } } }; };
  { const { ch: c2, signal } = late(); const x = await runTarget(c2, { key: 'k', family: 'linux', tries: [{ account: 'root', fp: 'fA', value: 'old' }], want: { root: true }, plan: { root: 'new' }, planFps: { root: 'fN' } }, 'change', { signal }); assert.deepEqual([x.state, x.reason, lines(x)], ['verify-pending', 'timeout', ['root/fA:ok', 'root/fN:lost']]); }
  { const { ch: c2, signal } = late(); const x = await verifyTarget(c2, { key: 'k', family: 'linux', via: null, verify: [{ account: 'root', value: 'a', fp: 'f1', direct: true }, { account: 'ops', value: 'b', fp: 'f2', direct: true }] }, { signal }); assert.deepEqual([x.state, lines(x)], ['verify-pending', ['root/f1:ok', 'ops/f2:lost']]); }
});

test('7) 상한이 1 이고 묻기만 해도 쌓이는 서버도 유한한 시도 창 안에 통과한다 — 창마다 물어 상한을 다 쓰지 않는다(XA-9 = XD-5 = YC-7)', async () => {
  for (const cap of [1, 2]) {
    const { t, s } = await M.scene({ ...SET, perAccountTries: cap }, conf({ tally: true }), { root: C[2], admin: C[0] }); const op = await newOp(t, [C[0], C[1], C[2]]);
    let w = 0; let most = 0; for (; w < 8 && M.pre(op, t)[0] !== 'pending'; w += 1) { if (w) nextWindow(); await go(R.startPrecheck(op)); most = Math.max(most, s.count('root', Date.now() - 60 * MIN)); }
    assert.deepEqual(M.pre(op, t), ['pending', ''], `상한 ${cap}: ${w}번째 창에서도 통과하지 못했다`); assert.ok(most <= cap, `한 창에 root 실패 ${most}(상한 ${cap})`);
    await M.plan(op); await go(R.startWave(op, { by: 'alice', ackAttention: true })); assert.deepEqual([M.st(op, t)[0], s.count('root'), s.count('admin')], ['changed', 0, 0], '통과한 길로 바로 바뀐다');
  }
});

test('8) 자동 재검증은 값을 넣은 서버를 다시 보지 않는다 — 닿지 못한 서버만 다시 본다(XA-10)', async () => {
  const setup = async (o) => { const { t, s } = await M.scene({ ...SET, reverifyHours: 24 }, conf({ sudo: 'own' }), { root: C[1], admin: C[0] }, o); const op = await newOp(t, [C[0], C[1]]); await go(R.startPrecheck(op), o && {}); await M.plan(op); await go(R.startWave(op, { by: 'alice', ackAttention: true }), o && {}); assert.equal(M.st(op, t)[0], 'changed'); return { t, s, op }; };
  const auto = async (op, o) => { const at = (await O.opRow(op)).cfg.reverifyAt; if (!at) return false; M.wait(Math.max(0, at - Date.now()) + MIN); try { await go(R.startVerify(op, { re: true, auto: true }), o); return true; } catch (e) { assert.ok(e.status >= 400, e.stack); return false; } };
  const logins = (s) => s.log.filter((x) => x.startsWith('login')).length;
  { // 그 사이 두 단계 인증을 켠 서버 — 값은 맞다. 자동으로 되풀이하면 그 계정이 잠긴다
    const { s, op } = await setup(); s.conf.two = new Set(['admin']); s.log = []; for (let i = 0; i < 4; i += 1) await auto(op); assert.equal(logins(s), 1, s.log.join(' · ')); }
  { // 회신이 사라진 자동 재검증 — 서버가 무엇을 셌는지 모른다
    const { t, s, op } = await setup({ exec: 'edge:edge-m' }); s.conf.two = new Set(['admin']); s.log = []; for (let i = 0; i < 4; i += 1) await auto(op, LOSE); assert.equal(logins(s), 1, s.log.join(' · ')); assert.ok((await M.counted(t, 1e9)).admin >= s.count('admin')); }
  { // 닿지 못한 서버 — 넣은 것이 없으니 다시 본다
    const { s, op } = await setup(); s.conf.down = true; s.log = []; assert.equal(await auto(op), true); assert.equal(logins(s), 0); s.conf.down = false; assert.equal(await auto(op), true, '닿지 못했으면 자동 재검증이 다시 잡힌다'); assert.ok(logins(s) >= 1); }
});

test('9) 검증이 경유 계정의 값을 sudo 에 넣어 거부되면 서버가 센 수만큼 적는다(XA-11) · 검증의 시도 줄도 엣지를 지나 그대로 온다', async () => {
  const session = (sudo) => ({ async probe() { return { uid: 1000, user: 'admin', escalation: 'none', sudoAsk: 'admin', askCost: false, su: 'no', accounts: {}, shells: {} }; }, async trySudo() { return sudo; }, async trySu() { throw new Error('막힌 su 에 넣었다'); }, async verifyHash() { return 'ok'; }, async close() {} });
  const A = 'aaaaaaaaaaaaaaaa'; const T = { key: 'k', family: 'linux', via: { account: 'admin', value: 'v', fp: A }, verify: [{ account: 'root', value: 'new', fp: 'bbbbbbbbbbbbbbbb', direct: false }] };
  for (const [word, want] of [['reject:3', 3], ['reject:2', 2], ['reject', 3], ['cut', 3], ['not-allowed', 0], ['ok', 0]]) {
    const r = await verifyTarget({ errorKinds: {}, open: async () => ({ login: 'ok', session: session(word) }) }, T);
    assert.deepEqual([r.attemptsAll, lines(r)], [true, [`admin/${A}:ok`, ...Array(want).fill(`admin/${A}:lost(sudo)`)]], word);
    const got = sanitizeResults('verify', [JSON.parse(JSON.stringify(r))], ['k']).get('k'); assert.deepEqual([got.attemptsAll, lines(got)], [true, lines(r)], word);
    assert.deepEqual(tallyOf('verify', T, got), { ok: ['admin'], keep: Array(want).fill({ account: 'admin', fp: A, kind: 'sudo' }) }, word);
  }
});

test('10) 변경 명령의 표지는 출력 전체에서 찾는다 — 표지가 없으면 미변경이라고 하지 않는다(XD-4 · 리눅스 쪽)', async () => {
  const run = async (r) => changeLinux({ exec: async () => ({ code: 0, stdout: '', stderr: '', ...r }) }, { escalation: 'sudo', loginPw: 'v', account: 'root', newValue: 'n' });
  const noise = 'Last login: Tue\n[sudo] password for admin: \n'; const out = (inner) => `${noise}\nPWR begin\n${inner}\nPWR fin\n`; const long = 'chpasswd: 알림 한 줄\n'.repeat(3000);
  assert.deepEqual(await run({ stdout: out('PWR go\nPWR rc=0\nPWR hash=changed') }), { ok: true, hashChanged: true });
  // 두 출력을 합치는 서버(`exec 2>&1`)에서 chpasswd 의 긴 글에 표지가 밀려도: 바뀌었는데 '바뀌지 않음' 이라고 하지 않는다
  assert.deepEqual(await run({ code: 1, stdout: out(`PWR go\nPWR go\n${long}PWR rc=1\nPWR hash=changed\n${long}`) }), { ok: false, unknown: true, up: true });
  assert.deepEqual(await run({ code: 1, stdout: out('PWR go\nPWR go\nBAD PASSWORD: it is too short\nPWR rc=1\nPWR hash=same') }), { ok: false, code: 'policy-reject' }, '까닭도 표준 출력에 섞여 온다');
  assert.deepEqual(await run({ code: 3, stdout: out('PWR locked') }), { ok: false, code: 'account-locked' });
  assert.deepEqual(await run({ code: 1, stdout: out(`Sorry, try again.\n${long}sudo: 3 incorrect password attempts`) }), { ok: false, code: 'auth-reject' });
  assert.deepEqual(await run({ code: 1, stdout: noise }), { ok: false, unknown: true }, '명령이 시작됐는지도 모른다 — 결과 모름이고, 승격을 지났다고도 하지 않는다');
  assert.deepEqual(await run({ code: 1, stdout: out('PWR hash=changed') }), { ok: false, unknown: true }, '바뀐 것을 봤으면 다른 표지가 빠졌어도 미변경이 아니다');
  assert.deepEqual(await run({ code: 1, stdout: out('sudo: 까닭 모를 말') }), { ok: false, code: 'change-error', up: false }, '승격에서 끝났는데 까닭을 모른다 — 거부였을 수 있다고 알린다');
  // 게스트의 출력 자리가 막혀 스크립트가 돌지 않았다(D 의 통로가 `outputBlocked` 로 알린다) — 아무것도 넣지 않았고, 바뀌지 않았다
  const blocked = { exec: async () => ({ code: 113, outputBlocked: true, stdout: '', stderr: '' }) }; const p = { escalation: 'sudo', loginPw: 'v', account: 'root' };
  assert.deepEqual([await trySudo(blocked, 'v'), await trySu(blocked, 'root', 'v'), await verifyHash(blocked, { ...p, value: 'n' }), await changeLinux(blocked, { ...p, newValue: 'n' })], ['unsent', 'unsent', 'unknown', { ok: false, code: 'change-error' }]);
  // 해시 대조가 승격에서 끝났다 — 승격에 넣은 값이 실패를 남겼을 수 있다(sudo 셋 · su 하나). 안쪽 명령이 낸 표지가 있으면 승격은 지났다
  const hash = (escalation, inner) => verifyHash({ exec: async () => ({ code: 1, stdout: out(inner), stderr: '' }) }, { ...p, escalation, rootPw: 'r', value: 'n' });
  assert.deepEqual([await hash('sudo', 'Sorry'), await hash('su', 'su: 거부'), await hash('root', ''), await hash('sudo', 'PWR hash=unknown'), await hash('sudo', 'PWR hash=match'), await hash('su', 'PWR hash=differ')], ['unknown:3', 'unknown:1', 'unknown', 'unknown', 'ok', 'reject']);
});

test('11) su 가 비밀번호를 묻지 않는 서버 — 그 su 로는 올라가지도, 새 값을 확인하지도 않는다(사용자 결정 2026-12-24). 다시 물으면 확인된다', async () => {
  // 앞 판(XD-6)은 묻지 않는 su 로 올라가 바꾸고 그 길로 해시를 대조했다. 이제 그 서버는 제외이고(까닭은 서버의 PAM 설정) 어느 계정에도 실패가 쌓이지 않는다
  { const { t, s } = await M.scene(SET, conf({ sudo: 'none', su: 'trust' }), { root: C[1], admin: C[0] }, { exec: 'edge:edge-m' }); const op = await newOp(t, [C[0], C[1]], { loginSelf: false });
    await go(R.startPrecheck(op), {}); assert.deepEqual(M.pre(op, t), ['excluded', 'pw-unasked']); assert.equal(s.log.filter((x) => x.startsWith('su ')).length, 1, '어느 후보든 같은 답이다 — 한 번에서 그친다');
    assert.deepEqual([s.changed, s.count('root'), s.count('admin'), (await M.counted(t)).root || 0], [0, 0, 0, 0], s.log.join(' · ')); }
  // 묻던 서버를 바꾼 뒤(회신은 사라졌다) su 가 묻지 않게 됐다 — 검증이 그 통과를 근거로 삼지 않고 새 값을 시도로 세지도 않는다. 서버가 다시 물으면 확인된다
  const { t, s } = await M.scene(SET, conf({ sudo: 'none' }), { root: C[1], admin: C[0] }, { exec: 'edge:edge-m' }); const op = await newOp(t, [C[0], C[1]], { loginSelf: false });
  await go(R.startPrecheck(op), {}); assert.deepEqual(M.pre(op, t), ['pending', '']); await M.plan(op); await go(R.startWave(op, { by: 'alice', ackAttention: true }), LOSE); assert.deepEqual([M.st(op, t)[0], s.changed], ['sent', 1]);
  const before = (await M.counted(t)).root || 0; s.conf.su = 'trust'; s.log = []; await go(R.startVerify(op), {}); assert.ok(s.log.some((x) => x === 'su root/새 값'), s.log.join(' · '));
  assert.notEqual(M.st(op, t)[0], 'changed', '묻지 않은 통과는 확인이 아니다'); assert.notEqual(M.led(t, 'root').phase, 'verified'); assert.deepEqual([s.count('root'), s.count('admin'), (await M.counted(t)).root || 0], [0, 0, before]);
  s.conf.su = 'ok'; nextWindow(); await go(R.startVerify(op), {}); assert.deepEqual([M.st(op, t)[0], M.led(t, 'root').phase, s.changed], ['changed', 'verified', 1], s.log.join(' · ')); assert.deepEqual([s.count('root'), s.count('admin')], [0, 0]);
});

test('12) sudo 가 무엇을 넣어도 거부하는 서버 — 점검이 알아낸 것을 변경에 싣고, 단계 시작 한 번에 바뀐다(XD-7)', async () => {
  const { t, s } = await M.scene(SET, conf({ sudo: 'otp' }), { root: C[1], admin: C[0] }); const op = await newOp(t, [C[0], C[1]]);
  let k = 0; for (; k < 4 && M.pre(op, t)[0] !== 'pending'; k += 1) { if (k) nextWindow(); await go(R.startPrecheck(op)); } assert.equal(M.pre(op, t)[0], 'pending');
  await M.plan(op); s.log = []; await go(R.startWave(op, { by: 'alice', ackAttention: true }));
  assert.deepEqual([M.st(op, t)[0], s.log.filter((x) => x.startsWith('sudo'))], ['changed', []], s.log.join(' · '));
});

test('13) root 직접 로그인의 거부와 su 의 거부는 한 상한을 나눠 쓴다(YC-4)', async () => {
  for (const cap of [1, 2, 3]) {
    const { t, s } = await M.scene({ ...SET, perAccountTries: cap, perTargetTries: 5 }, conf({ sudo: 'none', rootDirect: false }), { root: C[3], admin: C[2] }); const op = await newOp(t, C, { linuxLogin: ['root', 'admin'] });
    let w = 0; for (; w < 10 && M.pre(op, t)[0] !== 'pending'; w += 1) { if (w) nextWindow(); for (let i = 0; i < 2 && M.pre(op, t)[0] !== 'pending'; i += 1) { await go(R.startPrecheck(op)); const c = s.count('root', Date.now() - 60 * MIN); assert.ok(c <= cap, `상한 ${cap}: 한 창에 root 실패 ${c}`); } }
    assert.deepEqual(M.pre(op, t), ['pending', ''], `상한 ${cap}`);
  }
});

test('14) 옛 판본 엣지의 결과 — sudo · 변경 · 되돌리기에서 쌓였을 수 있는 것까지 짐작해 센다(짐작은 holds.js 한 곳)', async () => {
  // targetpw 서버에서 root 와 로그인 계정의 값이 같다: 옛 엔진은 root 를 바꾼 뒤에도 옛 값을 sudo 에 넣어 root 에 셋을 쌓고, 답에는 'auth-reject' 하나만 싣는다
  const { t, s } = await M.scene(SET, conf(), { root: C[0], admin: C[0] }, { exec: 'edge:edge-m' }); const op = await newOp(t, [C[0]]); const old = { old: true };
  await go(R.startPrecheck(op), old); await M.plan(op); await go(R.startWave(op, { by: 'alice', ackAttention: true }), old);
  assert.deepEqual([M.st(op, t), s.count('root')], [['failed', 'auth-reject'], 3], s.log.join(' · ')); assert.ok((await M.counted(t)).root >= 3);
  // 시도 줄이 다 온 결과(새 엔진)는 짐작하지 않는다 — 같은 답이라도 적힌 것만 센다
  const input = { key: 'k', family: 'linux', tries: [{ account: 'admin', fp: 'fA' }], rootTries: [] }; const res = { state: 'failed', reason: 'auth-reject', attempts: [{ account: 'admin', fp: 'fA', result: 'ok' }], survey: { login: 'ok', escalation: 'sudo' }, accounts: [{ account: 'admin', state: 'failed', reason: 'auth-reject' }], sentAccounts: [] };
  const many = (l) => { const m = {}; for (const x of l) m[x.account] = (m[x.account] || 0) + 1; return m; };
  assert.deepEqual(many(tallyOf('change', input, res).keep), { admin: 3, [SU_ROOT]: 3 }); assert.deepEqual(tallyOf('change', input, { ...res, attemptsAll: true }).keep, []);
  assert.deepEqual(tallyOf('change', input, { ...res, accounts: [{ account: 'admin', state: 'failed', reason: 'policy-reject' }] }).keep, [], '서버가 값을 거절했으면 승격은 지났다');
  // 점검: 로그인된 값이 sudo 에서 쌓았을 것은 **로그인 바로 뒤**다 — 그 뒤의 su 가 맞았으면 root 의 것은 함께 사라진다(맨 뒤에 두면 통과한 서버가 그 창 동안 '시도 대기' 로 남는다)
  const admin = { account: 'admin', fp: 'fA', result: 'ok' }; const su = (result) => ({ account: SU_ROOT, fp: 'fR', result });
  const pre = (attempts, escalation) => many(tallyOf('precheck', { ...input, rootTries: [{ fp: 'fR' }] }, { state: 'pending', reason: '', attempts, survey: { login: 'ok', escalation }, accounts: [], sentAccounts: [] }).keep);
  assert.deepEqual([pre([admin, su('ok')], 'su'), pre([admin, su('reject')], 'none'), pre([admin], 'sudo')], [{ admin: 3 }, { admin: 3, [SU_ROOT]: 3 }, {}]);
});

test('15) 거부인지 가리지 못하는 서버(pam_faillock 의 su)에서도 어느 길이든 차례가 돌아온다 — 뒤로 보낸 값도, 고친 sudo 도 영영 묻히지 않는다', async () => {
  const until = async (op, t, most) => { let w = 0; for (; w < most && M.pre(op, t)[0] !== 'pending'; w += 1) { nextWindow(); await go(R.startPrecheck(op)); } return w; };
  for (const cap of [1, 2, 3]) {
    { // su 를 막아 둔 서버 — 후보가 전부 '가리지 못함' 으로 남는다. sudo 를 고치면 다시 묻는다
      const { t, s } = await M.scene({ ...SET, perAccountTries: cap }, conf({ tally: true, sudo: 'target', su: 'blocked', silent: true }), { root: C[4], admin: C[0] }); const op = await newOp(t, C);
      for (let w = 0; w < 7; w += 1) { await go(R.startPrecheck(op)); assert.ok(s.count('root', Date.now() - 60 * MIN) <= cap); nextWindow(); }
      s.conf.sudo = 'own'; const w = await until(op, t, 12); assert.deepEqual(M.pre(op, t), ['pending', ''], `상한 ${cap}: sudo 를 고친 뒤 창 ${w}개가 지나도 통과하지 못했다`); }
    { // 다른 곳의 실패로 잠겼던 계정 — 맞던 값이 두 창에서 통하지 않아 뒤로 갔다. 풀리면 다시 닿는다
      const { t, s } = await M.scene({ ...SET, perAccountTries: cap }, conf({ sudo: 'none', silent: true }), { root: C[1], admin: C[0] }); const first = await newOp(t, C, { loginSelf: false });
      await until(first, t, 6); await M.plan(first); await go(R.startWave(first, { by: 'alice', ackAttention: true })); assert.equal(M.st(first, t)[0], 'changed'); await R.closeOp(first);
      s.deny.add('root'); const op = await newOp(t, C); for (let w = 0; w < 3; w += 1) { nextWindow(); await go(R.startPrecheck(op)); } assert.notEqual(M.pre(op, t)[0], 'pending');
      s.deny.clear(); const w = await until(op, t, 12); assert.deepEqual(M.pre(op, t), ['pending', ''], `상한 ${cap}: 풀린 뒤 창 ${w}개가 지나도 맞는 값에 닿지 못했다`); }
  }
});

test('16) 비용 표 — 통로의 답 낱말마다 시도 줄이 몇 개인가(점검 · 변경 · 검증이 같은 표를 쓴다)', async () => {
  const probe = { uid: 1000, user: 'admin', escalation: 'none', su: 'ok', accounts: { root: 'local', admin: 'local' }, shells: {} };
  const TALLY = { sudoAsk: null, askCost: true }; const OWN = { sudoAsk: 'admin', askCost: false };   // 누구의 것을 묻는지 모르고 묻기만 해도 쌓인다 · 이 계정의 것을 묻는다고 읽었다
  const chOf = (session) => ({ errorKinds: {}, open: async () => ({ login: 'ok', session: { persistent: true, async probe() { return { ...probe, ...session.p }; }, async close() {}, ...session } }) });
  const base = { key: 'k', family: 'linux', tries: [{ account: 'admin', fp: 'fA', value: 'v' }], rootTries: [], want: { root: true, login: false } }; const count = (r) => { const m = {}; for (const a of r.attempts) if (a.result !== 'ok') { const id = `${a.account}:${a.result}${a.by ? `(${a.by})` : ''}`; m[id] = (m[id] || 0) + 1; } return m; };
  const me = (n) => (n ? { 'admin:lost(sudo)': n } : {}); const root = (n) => (n ? { 'su:root:lost(sudo)': n } : {});
  // sudo 에 값을 넣은 답 — [낱말, 누구의 것인지 모를 때, 이 계정의 것일 때]. 수가 없으면 그 답에서 쌓일 수 있는 가장 많은 수다
  for (const [word, unknown, own] of [['other:1', root(1), root(1)], ['other', root(1), {}], ['reject:3', me(3), me(3)], ['reject', me(4), me(3)], ['unknown:2', { ...me(2), ...root(2) }, me(2)], ['unknown', { ...me(1), ...root(1) }, {}],
    ['lockout', me(4), me(3)], ['lockout:1', { ...me(1), ...root(1) }, me(1)], ['lockout:0', {}, {}], ['error', { ...me(4), ...root(1) }, me(3)], ['cut', { ...me(4), ...root(1) }, me(3)], ['ok', {}, {}], ['logged', {}, {}], ['expired', {}, {}], ['not-allowed', {}, {}], ['unsent', {}, {}]]) {
    for (const [p, want, who] of [[TALLY, unknown, '모름'], [OWN, own, '이 계정']]) assert.deepEqual(count(await runTarget(chOf({ p, async trySudo() { return word; } }), base, 'precheck')), want, `점검 ${word} · ${who}`);
    assert.deepEqual(count(await verifyTarget(chOf({ p: { ...OWN, su: 'no' }, async trySudo() { return word; }, async verifyHash() { return 'ok'; } }), { key: 'k', family: 'linux', via: { account: 'admin', value: 'v', fp: 'fA' }, verify: [{ account: 'root', value: 'n', fp: 'fN', direct: false }] })), own, `검증 ${word}`);
  }
  // 승격을 거친 변경의 답 — [답, sudo 로 올라갈 때, su 로 올라갈 때]. 승격을 지났으면 0, 거부됐거나 모르면 sudo 셋 · su 하나
  const su = (k) => (k ? { [`su:root:${k}`]: 1 } : {});
  for (const [answer, bySudo, bySu] of [[{ ok: false, code: 'auth-reject' }, me(3), su('unclear')], [{ ok: false, code: 'lockout' }, me(3), su('lost(told)')], [{ ok: false, code: 'change-error', up: false }, me(3), su('lost')], [{ ok: false, code: 'change-error' }, {}, {}], [{ ok: false, code: 'policy-reject' }, {}, {}],
    [Object.assign(new Error('요청 뒤 끊김'), { noInput: true }), me(1), su('lost')], [Object.assign(new Error('나가지 않음'), { notStarted: true }), {}, {}]]) {
    for (const [esc, want] of [['sudo', bySudo], ['su', bySu]]) {
      const session = { p: OWN, async trySudo() { return esc === 'sudo' ? 'ok' : 'not-allowed'; }, async trySu(a, v) { return v === 'rootpw' ? 'ok' : 'unsent'; }, async change() { if (answer instanceof Error) throw answer; return answer; } };
      assert.deepEqual(count(await runTarget(chOf(session), { ...base, rootTries: [{ fp: 'fR', value: 'rootpw' }], plan: { root: 'n' }, planFps: { root: 'fN' }, opts: { revert: false } }, 'change')), want, `변경 ${JSON.stringify(answer)} · ${esc}`);
    }
  }
});

test('17) 길 찾기의 차례와 멈춤 — 앞서 안 것은 그때 로그인한 계정에만 쓰고, 맞던 값은 상한이 찼어도 넣고, 답이 끊기면 더 넣지 않는다', async () => {
  const run = async (t, { p = {}, sudo = 'not-allowed', su = () => 'reject', hash = 'ok', mode = 'precheck', change = { ok: true } } = {}) => {
    const log = []; const session = { persistent: true, async probe() { return { uid: 1000, user: 'admin', escalation: 'none', su: 'ok', sudoAsk: null, askCost: true, accounts: { root: 'local', admin: 'local', svc: 'local' }, shells: {}, ...p }; }, async trySudo() { log.push('sudo'); return sudo; }, async trySu(a, v) { log.push(`su ${a}/${v}`); return su(v); }, async verifyHash() { log.push('hash'); return hash; }, async change() { log.push('change'); return change; }, async close() {} };
    const ch = { errorKinds: {}, open: async () => ({ login: 'ok', session }) };
    const r = mode === 'verify' ? await verifyTarget(ch, { key: 'k', family: 'linux', via: { account: 'admin', value: 'v', fp: 'fA' }, ...t }) : await runTarget(ch, { key: 'k', family: 'linux', tries: [{ account: 'admin', fp: 'fA', value: 'v' }], want: { root: true, login: false }, ...t }, mode);
    return { r, log };
  };
  const two = [{ fp: 'f1', value: 'r1' }, { fp: 'f2', value: 'r2' }]; const known = [{ fp: 'f1', value: 'r1', sure: true }, { fp: 'f2', value: 'r2' }]; const is = (v) => (x) => (x === v ? 'ok' : 'reject');
  // 전에 '이 계정의 값으로 열린다' 를 확인한 서버는 sudo 부터 · 그것이 다른 계정으로 들어갔을 때의 일이면 모르는 것과 같다(맞던 root 값이 먼저다)
  assert.deepEqual((await run({ rootTries: known, sudoSelf: true, sudoWho: 'admin' }, { sudo: 'ok' })).log, ['sudo']);
  assert.deepEqual((await run({ rootTries: known, sudoSelf: true, sudoWho: 'ops' }, { sudo: 'ok', su: is('r1') })).log, ['su root/r1']);
  // 상한이 찼다 — 맞던 값만 넣고, 나머지는 '상한' 이라고 말한다
  { const { r, log } = await run({ rootTries: known, rootMax: 0 }, { su: is('r1') }); assert.deepEqual([r.state, log], ['pending', ['su root/r1']]); }
  { const { r, log } = await run({ rootTries: two, rootMax: 0 }); assert.deepEqual([r.state, r.reason, log], ['mismatch', 'su-budget', []]); }
  // 맞던 값이 상한을 넘기는 것도 한 번뿐이다 — 이미 넘었거나(−1), 이번 실행에서 sudo 에 묻느라 넘었으면(그 사이 sudo 가 root 의 것을 묻게 된 서버) 넣지 않는다
  { const { r, log } = await run({ rootTries: known, rootMax: -1 }, { su: is('r1') }); assert.deepEqual([r.state, r.reason, log], ['mismatch', 'su-budget', []]); }
  for (const [rootMax, want] of [[0, ['sudo']], [1, ['sudo', 'su root/r1']]]) assert.deepEqual((await run({ rootTries: known, rootMax, sudoSelf: true, sudoWho: 'admin' }, { sudo: 'other:1', su: is('r1') })).log, want, `상한까지 ${rootMax}`);
  // 전에 '아니오' 였던 sudo 는 정한 자리에서 한 번 · 이 창에 이미 물었으면(자리 없음) 묻지 않는다
  for (const [after, want] of [[0, ['sudo', 'su root/r1', 'su root/r2']], [1, ['su root/r1', 'sudo', 'su root/r2']], [9, ['su root/r1', 'su root/r2', 'sudo']], [null, ['su root/r1', 'su root/r2']]]) assert.deepEqual((await run({ rootTries: two, rootMax: 9, sudoSelf: false, sudoWho: 'admin', sudoAfter: after }, { sudo: 'other:1' })).log, want, `자리 ${after}`);
  // 다른 계정의 것을 묻는다고 점검이 읽었으면 묻지 않고, 그것을 남긴다 · 답이 끊기면 남은 값을 넣지 않는다
  { const { r, log } = await run({ rootTries: two, rootMax: 9 }, { p: { sudoAsk: 'root' }, su: () => 'cut' }); assert.deepEqual([r.reason, log, r.survey.sudoSelf], ['unknown-escalation', ['su root/r1'], false]); }
  // 물어도 답을 가리지 못했으면 '아니오' 로 둔다(다음에는 su 후보가 먼저다)
  assert.equal((await run({ rootTries: [] }, { sudo: 'unknown:1' })).r.survey.sudoSelf, false); assert.equal((await run({ rootTries: [], sudoSelf: true, sudoWho: 'admin' }, { sudo: 'cut' })).r.survey.sudoSelf, true, '열리던 sudo 의 답이 한 번 끊긴 것은 아니오가 아니다');
  // 변경 뒤의 해시 대조가 승격에서 끝났다 — 새 값이 아니라 승격에 넣은 값의 몫이다
  assert.deepEqual(lines((await run({ rootTries: [], plan: { root: 'n' }, planFps: { root: 'fN' }, sudoSelf: true, sudoWho: 'admin' }, { mode: 'change', sudo: 'ok', hash: 'unknown:3', su: () => 'reject', change: { ok: true, hashChanged: true } })).r), ['admin/fA:ok', ...Array(3).fill('admin/fA:lost(sudo)'), 'su:root/fN:reject']);
  // 검증: 거부된 승격을 다음 계정에 되풀이하지 않는다 · su 로 확인한 root 는 su:root 로 적는다 · 새로 알아낸 것을 돌려준다
  const both = [{ account: 'root', value: 'n', fp: 'fN', direct: false }, { account: 'svc', value: 'm', fp: 'fM', direct: false }];
  { const { r, log } = await run({ verify: both }, { mode: 'verify', p: { sudoAsk: 'admin', askCost: false }, sudo: 'ok', hash: 'unknown:3', su: () => 'ok' }); assert.deepEqual([log, lines(r), r.sudoSelf], [['sudo', 'hash', 'su root/n', 'su svc/m'], ['admin/fA:ok', ...Array(3).fill('admin/fA:lost(sudo)'), 'su:root/fN:ok', 'svc/fM:ok'], true]); }
  // 검증: 전에 '아니오' 였던 sudo 는 su 로 볼 수 없는 서버에서만, 물어도 root 에 쌓이지 않을 때 다시 묻는다
  for (const [p, want] of [[{ su: 'no', sudoAsk: 'admin', askCost: false }, ['sudo', 'hash']], [{ su: 'ok', sudoAsk: 'admin', askCost: false }, ['su root/n']], [{ su: 'no', sudoAsk: null, askCost: true }, []]]) assert.deepEqual((await run({ verify: both.slice(0, 1), sudoSelf: false, sudoWho: 'admin' }, { mode: 'verify', p, sudo: 'ok', su: () => 'ok' })).log, want, JSON.stringify(p));
});

test('18) 무엇을 어디에 세고 무엇을 먼저 넣는가 — sudo 가 쌓은 것 · 가리지 못한 것 · 짝의 것 · 맞던 값 · 다시 물을 자리', async () => {
  const { attemptState } = M.L; const { pickTries, sudoSelfFor } = O; const DAY = 1440 * MIN; let k = 0; await M.reset(SET);
  const put = (key, rows) => { for (const [account, fp, what] of rows) { k += 1; const ts = Date.now() - 50 * MIN + k * 1000; if (what === 'ok' || what === 'reject') db.run('INSERT INTO attempts (ts, key, account, fp, result) VALUES (?,?,?,?,?)', ts, key, account, fp, what); else db.run("INSERT INTO attempt_holds (ts, batch, key, account, fp, kind) VALUES (?,'b',?,?,?,?)", ts, key, account, fp, what); } };
  const at = (key, twinKeys = []) => attemptState(key, { windowMs: 60 * MIN, family: 'linux', twinKeys });
  // sudo 가 쌓은 것은 계정의 수에만 든다(서버 합에 넣으면 거부 한 번이 셋이라 서버당 상한을 혼자 채운다) · 그 값의 로그인이 그 뒤에 끝까지 가지 못했으면 '로그인되면 0' 이라는 예외를 거둔다
  put('p1', [['admin', 'a1', 'sudo'], ['admin', 'a1', 'sudo'], ['admin', 'a1', 'sudo'], [SU_ROOT, 'r1', 'unclear'], [SU_ROOT, 'r1', 'unclear'], [SU_ROOT, 'a1', 'sudo']]);
  { const st = await at('p1'); assert.deepEqual([st.holdsByAccount.get('admin'), st.holdsTotal, st.sudoHolds.get('admin\na1'), st.unclearRuns.get('su:root\nr1'), st.sudoAt.get(SU_ROOT) > st.unclearAt.get('su:root\nr1')], [3, 2, 3, 2, true]); }
  put('p1', [['admin', 'a1', 'login']]); { const st = await at('p1'); assert.deepEqual([st.holdsByAccount.get('admin'), st.holdsTotal, st.sudoHolds.get('admin\na1')], [4, 3, undefined]); }
  // 같은 서버의 다른 기록은 여럿일 수 있다(두 통로 · 등록부의 두 줄) — 모두 더한다
  put('p2', [['root', 'x', 'reject'], ['admin', 'y', 'sudo']]); put('p3', [['root', 'x', 'reject'], [SU_ROOT, 'z', 'login']]); { const st = await at('p0', ['p2', 'p3', 'p0', 'p3']); assert.deepEqual([st.rejectsByAccount.get('root'), st.rejectsTotal, st.holdsByAccount.get('admin'), st.holdsTotal, st.rejected.size, st.sudoHolds.size], [2, 2, 1, 1, 0, 0]); }
  // 다음에 넣을 차례의 근거(답 없음 · 가리지 못함 · 잠김 · sudo 에 물은 때)는 이틀이 지나도 남는다 — 새 값의 확인과 맞다고 밝힌 값은 이틀이면, 나머지는 90일이면 지운다
  const kinds = () => db.all("SELECT kind FROM attempt_holds WHERE key = 'p4' ORDER BY id").map((r) => r.kind); const all = ['login', 'unclear', 'told', 'sudo', 'verify', 'more'];
  placeHoldsSync(db, 'old', null, all.map((kind) => ({ key: 'p4', account: 'admin', fp: 'a1', kind })), Date.now() - 3 * DAY); assert.deepEqual(kinds(), all); placeHoldsSync(db, 'new', null, [], Date.now()); assert.deepEqual(kinds(), all.slice(0, 4)); placeHoldsSync(db, 'later', null, [], Date.now() + 88 * DAY); assert.deepEqual(kinds(), []);
  // 넣을 차례 — [상태, 조합, 변경인가] → root 후보(* = 상한을 보지 않고 넣는다) · 상한 · 답 기다림 · 다시 물을 자리
  const S = (o = {}) => ({ rejectsByAccount: new Map(), rejectsTotal: 0, rejected: new Set(), ...o }); const m = (o) => new Map(Object.entries(o)); const id = (fp) => `${SU_ROOT}\n${fp}`; const ok = new Set([id('r1'), 'admin\na1']);
  const values = [{ account: 'admin', fp: 'a1', value: 'A' }, { account: 'root', fp: 'r1', value: 'R1' }, { account: null, fp: 'c1', value: 'C1' }, { account: null, fp: 'c2', value: 'C2' }]; const combo = { a: 'admin', fp: 'a1', rfp: 'r1' };
  const pick = (st, o = {}) => { const r = pickTries({ accounts: ['admin'], values, st, limit: { perAccount: 2, perTarget: 3 }, comboOnly: false, wantSu: true, family: 'linux', ...o }); return [r.rootTries.map((x) => x.fp + (x.sure ? '*' : '')).join(' '), r.rootBudgetHit, r.holdHit, r.sudoAfter]; };
  assert.deepEqual(pick(S({ okBefore: ok })), ['r1* c1', true, false, 2], '원장이 아는 root 값이 먼저다'); assert.deepEqual(pick(S({ okBefore: ok, rejectsByAccount: m({ root: 2 }) })), ['r1*', true, false, 2], '맞던 값은 다른 거부가 상한을 채웠어도 넣는다');
  assert.deepEqual(pick(S({ okBefore: ok, holdsByAccount: m({ root: 1, [SU_ROOT]: 1 }) }), { combo }), ['', true, false, 3], '답을 모르는 것이 상한을 채웠으면 맞던 값도 넣지 않는다(잠겼을 수 있다)'); assert.deepEqual(pick(S({ okBefore: ok, holdsByAccount: m({ [SU_ROOT]: 2 }) }), { combo, comboOnly: true }), ['', false, true, null], '변경은 기다린다');
  for (const how of ['rejectRuns', 'unclearRuns']) { assert.deepEqual(pick(S({ okBefore: ok, [how]: m({ [id('r1')]: 1 }) }), { combo }), ['r1 c1', true, false, 3], `${how}: 한 번 어긋났으면 먼저 넣되 상한 안에서만`); assert.deepEqual(pick(S({ okBefore: ok, [how]: m({ [id('r1')]: 2 }), [how === 'rejectRuns' ? 'rejectedAt' : 'unclearAt']: m({ [id('r1')]: 5 }) }), { combo }), ['c1 c2', true, false, 2], `${how}: 두 번 어긋났으면 다른 후보 뒤다`); }
  // sudo 에 다시 물을 자리 — 지난번 물음보다 먼저 넣어 본 후보 다음 · 이 창에 물었으면 없다
  assert.deepEqual(pick(S({ sudoAt: m({ [SU_ROOT]: 7 }), unclearAt: m({ [id('r1')]: 5, [id('c1')]: 9 }) })), ['c2 r1', true, false, 2]); assert.deepEqual(pick(S({ sudoAt: m({ [SU_ROOT]: 7 }), sudoHolds: m({ [`${SU_ROOT}\na1`]: 1 }), holdsByAccount: m({ [SU_ROOT]: 1 }) })), ['r1', true, false, null]);
  // 앞서 안 것은 그때 로그인한 계정의 것이다
  const seen = { account: 'admin', accounts: JSON.stringify({ sudoSelf: false }) }; assert.deepEqual([sudoSelfFor('linux', seen, ['ops', 'admin']), sudoSelfFor('linux', seen, ['ops']), sudoSelfFor('windows', seen, ['admin'])], [{ sudoSelf: false, sudoWho: 'admin' }, {}, {}]);
  // 옛 엣지의 검증 — 경유는 열렸는데 답을 가리지 못했으면 해시 대조의 승격(sudo)에 넣었을 수 있다
  const got = tallyOf('verify', { family: 'linux', via: { account: 'admin', fp: 'a1' }, verify: [{ account: 'svc', fp: 's1', direct: false }] }, { via: { account: 'admin', login: 'ok' }, accounts: [{ account: 'svc', login: 'error', state: 'verify-pending' }] }).keep.map((x) => `${x.account}/${x.fp}:${x.kind}`);
  assert.deepEqual(got.sort(), [...Array(3).fill('admin/a1:sudo'), ...Array(3).fill('su:root/a1:verify'), 'svc/s1:verify'].sort());
});

test('19) 결과를 적는 자리 — 거부는 한 번만 · 보낸 뒤의 것만 · root 는 어느 길로 거부됐든 하나로', async () => {
  const wave = async (op, secrets, o) => { await M.plan(op, secrets); return go(R.startWave(op, { by: 'alice', ackAttention: true }), o); }; const E1 = { exec: 'edge:edge-m' }; const only = { loginSelf: false }; const X = 'Same#Everywhere-77';
  const waiting = (op) => assert.rejects(() => R.startVerify(op), (e) => e.status === 400 && e.waiting === 1);
  { // 변경 직후의 확인에서 거부된 새 값 — 시도 줄에 이미 있다(계정 칸에서 또 적으면 상한이 두 배로 찬다). 바로 다시 검증하지 않는다: root 가 su 로 거부된 것도 root 의 거부다
    const { t, s } = await M.scene(SET, conf({ sudo: 'own', hash: false, denyAfter: new Set(['root']) }), { root: C[1], admin: C[0] }); const op = await newOp(t, [C[0]], only); await go(R.startPrecheck(op)); await wave(op);
    assert.deepEqual([M.st(op, t), s.count('root'), (await M.counted(t)).root], [['check', 'old-unknown'], 1, 1]); await waiting(op); }
  { // 회신이 사라진 변경 — root 는 바뀌었고 로그인 계정은 아직이다. 점검 때의 root 거부는 '새 값의 거부' 가 아니다: 로그인 계정의 새 값이 거부된 뒤에도 곧바로 이어서 root 를 확인한다
    const { t, s } = await M.scene({ ...SET, perAccountTries: 3, perTargetTries: 5 }, conf({ sudo: 'own' }), { root: C[1], admin: C[0] }, E1); const op = await newOp(t, [C[0]], { linuxLogin: ['root', 'admin'] }); await go(R.startPrecheck(op), {}); assert.equal(s.count('root'), 1);
    s.cut = () => (s.log.at(-1)?.startsWith('change root') ? 'none' : ''); await wave(op, {}, LOSE); s.cut = () => ''; assert.equal(s.acc.admin, C[0]);
    await go(R.startVerify(op), {}); assert.equal(M.st(op, t)[0], 'check'); await go(R.startVerify(op), {}); assert.deepEqual([M.led(t, 'root').phase, s.count('admin')], ['verified', 0], s.log.join(' · ')); }
  { // 답 없는 확인은 이름이 달라도 한 계정의 것이다(회신이 사라진 변경은 'root' · 검증은 'su:root' 로 적힌다)
    const { t, s } = await M.scene(SET, conf({ sudo: 'none' }), { root: C[1], admin: C[0] }, E1); const op = await newOp(t, [C[0], C[1]], only); await go(R.startPrecheck(op), {}); await wave(op, {}, LOSE);
    let k = 0; s.cut = () => (s.log.at(-1)?.startsWith('login') && (k += 1) === 2 ? 'late' : ''); s.log = []; await go(R.startVerify(op), {}); s.cut = () => ''; assert.deepEqual(s.log, ['login admin/1', '끊김', 'su root/새 값']);
    assert.deepEqual(db.all("SELECT account, COUNT(*) AS n FROM attempt_holds WHERE key = ? AND kind = 'verify' GROUP BY account ORDER BY account", t.key).map((r) => [r.account, r.n]), [['root', 1], [SU_ROOT, 1]], '하나는 변경, 하나는 검증의 것'); await waiting(op); }
  { // 방금 su 로 거부된 root 의 새 값은, 다른 계정이 남아 다시 검증할 때 또 넣지 않는다
    const { t, s } = await M.scene({ ...SET, perAccountTries: 3 }, conf({ sudo: 'none' }), { root: C[1], admin: C[0], ops: C[2] }, E1); const op = await newOp(t, [C[0], C[1]], { extra: ['ops'], loginSelf: false }); await go(R.startPrecheck(op), {}); await wave(op, {}, LOSE); s.acc.root = HAND;
    s.cut = () => (s.log.at(-1)?.startsWith('su root') ? 'late' : ''); s.log = []; await go(R.startVerify(op), {}); s.cut = () => ''; assert.deepEqual([M.st(op, t)[0], s.count('root')], ['check', 1], s.log.join(' · '));
    s.log = []; await go(R.startVerify(op), {}); assert.deepEqual([s.count('root'), M.led(t, 'ops').phase, s.log.some((x) => x.startsWith('su ops'))], [1, 'verified', true], s.log.join(' · ')); }
  { // 자동 재검증이 로그인은 했는데 root 를 확인할 길이 없었다 — 넣은 것이 있으니 되풀이하지 않는다
    const { s, t } = await M.scene({ ...SET, reverifyHours: 24 }, conf({ sudo: 'own', sees: true }), { root: C[1], admin: C[0] }); const op = await newOp(t, [C[0]]); await go(R.startPrecheck(op)); await wave(op); assert.equal(M.st(op, t)[0], 'changed'); s.conf.sudo = 'none'; s.conf.su = 'blocked'; s.log = [];
    for (let i = 0; i < 4; i += 1) { const { cfg } = await O.opRow(op); if (cfg.reverifiedAt) break; M.wait(Math.max(0, cfg.reverifyAt - Date.now()) + MIN); await go(R.startVerify(op, { re: true, auto: true })).catch((e) => assert.ok(e.status >= 400, e.stack)); }
    assert.deepEqual([s.log.filter((x) => x.startsWith('login')).length, !!(await O.opRow(op)).cfg.reverifiedAt], [1, true], s.log.join(' · ')); }
  { // 검증이 알아낸 것도 적어 둔다 — 그 사이 sudo 가 root 의 것을 묻게 된 서버에 검증마다 다시 묻지 않는다
    const { s, t } = await M.scene(SET, conf({ tally: true, sudo: 'own' }), { root: C[1], admin: C[0] }); const op = await newOp(t, [C[0]]); await go(R.startPrecheck(op)); await wave(op); assert.equal(M.st(op, t)[0], 'changed'); s.conf.sudo = 'target';
    const asks = []; for (let i = 0; i < 2; i += 1) { s.log = []; await go(R.startVerify(op, { re: true })); asks.push(s.log.filter((x) => x.startsWith('sudo')).length); } assert.deepEqual(asks, [1, 0]); }
  { // 서버에 넣지 않고 이 자리에서 적은 결과(거쳐 들어갈 값이 없다)는 답 없는 시도가 아니다
    const { s, t } = await M.scene({ ...SET, reverifyHours: 24 }, conf({ sudo: 'own' }), { root: C[1], admin: C[0] }); const op = await newOp(t, [C[0]], only); await go(R.startPrecheck(op)); await wave(op); await R.closeOp(op); db.run("DELETE FROM ledger WHERE key = ? AND account = 'admin'", t.key); s.log = []; await go(R.startVerify(op, { re: true }));   // 원장이 값을 모르는 로그인 계정(도메인 계정)
    assert.deepEqual([s.log, db.get('SELECT COUNT(*) AS n FROM attempt_holds WHERE key = ?', t.key).n], [[], 0]);
    M.wait(1441 * MIN); await go(R.startVerify(op, { re: true, auto: true })); assert.deepEqual([s.log, !!(await O.opRow(op)).cfg.reverifiedAt], [[], false], '넣은 것이 없으니 자동 재검증도 끝난 것이 아니다'); }
  { // su 가 거부하던 새 값을 해시로 맞다고 확인했다 — 그 거부를 푼다(두면 다음 회차가 원장의 값을 su 에 넣지 않는다)
    const { s, t } = await M.scene(SET, conf({ sudo: 'own', su: 'blocked', hash: false }), { root: C[1], admin: C[0] }); const op = await newOp(t, [C[0]], only); await go(R.startPrecheck(op)); await wave(op); assert.equal(M.st(op, t)[0], 'check');
    const { attemptState } = M.L; assert.equal((await attemptState(t.key)).rejected.size, 1); s.conf.hash = true; nextWindow(); await go(R.startVerify(op)); assert.deepEqual([M.st(op, t)[0], (await attemptState(t.key)).rejected.size], ['changed', 0]); }
  { // 새 값이 예전에 다른 회차의 후보로 거부된 값이다 — 그때는 서버에 없던 값이라, 보낸 뒤의 확인을 막지 않는다
    const { t, s } = await M.scene(SET, conf({ sudo: 'own' }), { root: C[1], admin: C[0] }, E1); const first = await newOp(t, [X, C[0]], { root: false }); await go(R.startPrecheck(first), {}); await R.closeOp(first);
    n += 1; const op = (await M.mk(`u-${n}`, [t], { candidates: [C[0]], method: 'single', singleScope: 'all', accounts: { linuxLogin: ['admin'], root: false, loginSelf: true } })).id; await go(R.startPrecheck(op), {}); await wave(op, { single: { values: { '*': X } } }, LOSE);
    await go(R.startVerify(op), {}); assert.deepEqual(M.st(op, t), ['changed', '']); await R.closeOp(op);
    // 다른 계정이 이미 그 값인 서버에서 root 를 같은 값으로 바꾼다 — 새 값의 확인을 '지금 값' 으로 먼저 적으면 root 의 이전 값이 원장에서 사라진다
    const one = await newOp(t, [C[0], C[1]], only); await go(R.startPrecheck(one), {}); await wave(one, {}, {}); const before = await M.val(t, 'root'); await R.closeOp(one); assert.ok(before); s.conf.hash = false;   // 해시를 대조하는 도구가 없어 su 로 확인하는 서버
    n += 1; const two = (await M.mk(`u-${n}`, [t], { candidates: [C[2]], method: 'single', singleScope: 'all', accounts: { linuxLogin: ['admin'], root: true, loginSelf: false } })).id; await go(R.startPrecheck(two), {}); await wave(two, { single: { values: { '*': X } } }, {});
    assert.deepEqual([M.st(two, t)[0], await M.val(t, 'root'), await M.val(t, 'root', 'prev')], ['changed', X, before]); }
});

test('20) 엣지를 지나도 같은 걸음을 밟는다 — 엔진에 실어 보내는 칸이 빠지지 않는다', async () => {
  for (let i = 6001; i <= 6014; i += 1) {
    const [a, b] = [[], []]; const ways = []; for (const [how, to] of [['no', a], ['new', b]]) { const r = await M.seed(i, { edge: how, trace: (...x) => to.push(x.join(' | ')) }); assert.deepEqual(r.bad, [], `씨앗 ${i}`); ways.push(r.passed); }
    assert.deepEqual(b, a, `씨앗 ${i}`); assert.equal(ways[0], ways[1]);
  }
  // 공개 칸 하나하나 — 이 노드에서 돌 때의 입력과 같다
  const sentBy = async (run) => { const r = await run; let pub = null; await M.edgeTurn('edge-m', async (job, targets) => { [pub] = job.args.targets; return { ok: true, results: await M.X.runBatch({ mode: job.kind, targets }, { concurrency: 1 }) }; }); await r.done; return pub; };
  const { t } = await M.scene({ ...SET, perAccountTries: 3 }, conf({ sudo: 'none', tally: true }), { root: C[4], admin: C[0] }, { exec: 'edge:edge-m' }); const op = await newOp(t, C); await sentBy(R.startPrecheck(op)); nextWindow();   // 첫 창은 root 후보 셋이 거부돼 상한에서 그친다
  const want = await O.buildTargetInput(await O.opRow(op), M.row(op, t), await O.openCandidates(op), 'precheck'); const pub = await sentBy(R.startPrecheck(op, { all: true })); const only = (o) => Object.fromEntries(['rootMax', 'sudoSelf', 'sudoWho', 'sudoAfter'].map((k) => [k, o[k]]));
  assert.deepEqual(only(pub), only(want)); assert.deepEqual(only(pub), { rootMax: 3, sudoSelf: false, sudoWho: 'admin', sudoAfter: 2 }, '아직 넣지 않은 root 후보 둘 다음에 sudo 에 다시 묻는다');
  await M.plan(op); const change = await sentBy(R.startWave(op, { by: 'alice', ackAttention: true })); assert.deepEqual(Object.keys(change.planFps).sort(), ['admin', 'root']); assert.equal(M.st(op, t)[0], 'changed');
  const again = await sentBy(R.startVerify(op, { re: true })); assert.deepEqual([again.sudoSelf, again.sudoWho, 'suOpen' in again], [false, 'admin', false], '검증에도 전에 확인한 것을 싣는다 · 묻지 않는 su 로 여는 길(suOpen)은 없다');
});

test('22) 두 줄(VM · 서버 등록부)로 든 서버의 다음 분기 — 짝이 틀린 후보로 상한을 채워도 맞는 값을 아는 줄이 그 창에 통과하고, 기다리지 않고 바뀐다(ZA-2)', async () => {
  // 답을 받지 못한 시도와 답은 왔는데 가리지 못한 것은 다르다 — 앞의 것이 상한에 닿으면 맞던 값도 넣지 않고(잠겼을 수 있다 · XD-1), 뒤의 것은 거부처럼 센다
  const st = (lost, unclear) => ({ rejectsByAccount: new Map(), rejectsTotal: 0, rejected: new Set(), rejectedRecent: new Set(), okBefore: new Set(['su:root\nA']), rejectRuns: new Map(), holdsByAccount: new Map([['su:root', lost + unclear]]), holdsTotal: lost + unclear, unclearHolds: new Map([['su:root', unclear]]), unclearAt: new Map() });
  const base = { accounts: ['ops'], values: [{ account: null, fp: 'P', value: 'P' }, { account: 'root', fp: 'A', value: 'A' }], combo: { a: 'ops', fp: 'P', r: 'su', rfp: 'A' }, wantSu: true, family: 'linux', limit: { perAccount: 2, perTarget: 9 } };
  for (const [lost, unclear, holdHit, rootMax, sent] of [[0, 2, false, 0, ['A']], [1, 1, false, 0, ['A']], [2, 0, true, 0, []], [2, 1, true, 0, []], [0, 3, false, -1, ['A']]]) { const r = O.pickTries({ ...base, st: st(lost, unclear) }); assert.deepEqual([r.holdHit, r.rootMax, r.rootTries.filter((x) => x.sure).map((x) => x.fp)], [holdHit, rootMax, sent], `답 없음 ${lost} · 가리지 못함 ${unclear}`); }
  for (const silent of [true, false]) for (const early of ['vm', 'bm']) {
    const what = `${silent ? '말하지 않는' : '말하는'} 서버 · ${early} 줄의 시도가 더 오래됨`; const { s, t } = await M.scene(SET, conf({ silent, sudo: 'none' }), { root: C[0], admin: C[1] });
    const bm = { ...t, key: `bm:${t.moref}`, reg: `bm:${t.moref}`, kind: 'bm-linux', channel: 'ssh', moref: '', twin: { key: t.key, name: t.name, hostName: '' } }; t.twin = { key: bm.key, name: bm.name, hostName: '' };
    const quarter = async () => { n += 1; return (await M.mk(`u-${n}`, [t, bm], { candidates: [C[0], C[1], C[2]], accounts: { linuxLogin: ['admin'], root: true, loginSelf: false } })).id; };
    const q1 = await quarter(); for (let w = 0; w < 4 && [t, bm].some((r) => M.pre(q1, r)[0] !== 'pending'); w += 1) { await go(R.startPrecheck(q1)); nextWindow(); }
    await M.plan(q1); await go(R.startWave(q1, { by: 'alice', ackAttention: true })); assert.deepEqual([t, bm].map((r) => M.st(q1, r)[0]).sort(), ['changed', 'skipped'], what); await R.closeOp(q1, {}); M.wait(90 * 24 * 60 * MIN); const now = s.acc.root;
    const [knows, other] = M.led(t, 'root')?.phase === 'verified' ? [t, bm] : [bm, t]; assert.equal(await M.val(knows, 'root'), now); const old = early === 'vm' ? t : bm; for (const tb of ['attempts', 'attempt_holds']) db.run(`UPDATE ${tb} SET ts = ts - 86400000 WHERE key = ?`, old.key);
    const q2 = await quarter(); await go(R.startPrecheck(q2)); assert.deepEqual([M.pre(q2, knows)[0], M.pre(q2, other)[0] !== 'pending', s.count('root') <= SET.perAccountTries], ['pending', true, true], `${what}: ${M.pre(q2, knows).join('/')} · ${M.pre(q2, other).join('/')}`);
    // 가리지 못한 것은 제 기록에서도 짝의 기록에서도 따로 센다(답 없는 시도와 섞지 않는다)
    const own = await M.L.attemptState(other.key, { family: 'linux' }); const near = await M.L.attemptState(knows.key, { family: 'linux', twinKeys: [other.key] }); const each = [own, near].map((x) => [x.holdsByAccount.get(SU_ROOT) || 0, x.unclearHolds.get(SU_ROOT) || 0]); assert.deepEqual(each, silent ? [[2, 2], [2, 2]] : [[0, 0], [0, 0]], what);
    await M.plan(q2); await go(R.startWave(q2, { by: 'alice', ackAttention: true })); assert.deepEqual([M.st(q2, knows), s.acc.root !== now], [['changed', ''], true], what); await R.closeOp(q2, {});
  }
  // 차례 — 로그인은 창마다 되는데 root 를 확인하지 못한 줄이 '방금 넣어 본 줄' 이 되면, 짝이 늘 먼저 돌아 상한을 다 쓴다. 통한 로그인은 세지 않는다
  const { t } = await M.scene(SET, conf(), { root: C[0], admin: C[1] }); const late = { ...t, key: 'vm:vc1:u-late', moref: 'u-late', name: 'u-late', ip: '10.99.0.1' }; n += 1; const id = (await M.mk(`u-${n}`, [t, late], { accounts: { linuxLogin: ['admin'], root: true, loginSelf: true } })).id;
  const put = (key, ts, result) => db.run('INSERT INTO attempts (ts, key, account, fp, result) VALUES (?,?,?,?,?)', ts, key, 'admin', 'x', result); put(t.key, 1_000, 'reject'); put(t.key, 9_000, 'ok'); put(late.key, 5_000, 'reject');
  const order = []; M.X._setChannelsForTest(() => { const ch = { errorKinds: {}, open: async (x) => { order.push(x.key); return { login: 'unreachable', sent: false }; }, validate: async () => 'unreachable' }; return { ssh: ch, guest: ch, winrm: ch, idrac: ch }; });
  await M.St.saveSettings({ ...M.St.loadSettings(), concurrency: 1 }); await go(R.startPrecheck(id)); assert.deepEqual([...new Set(order)], [t.key, late.key]);
});

test('21) 모형 — 어느 순서로 돌려도 포탈이 센 수 ≥ 서버가 센 수, 맞는 값이 있으면 유한한 창 안에 통과(로컬 · 새 엣지 · 옛 엣지 · 섞임 · 같은 서버의 두 기록)', async () => {
  const total = {}; let ways = 0;
  const sweep = async (from, many, o) => { const bad = []; let root = 0; for (let i = from; i < from + many; i += 1) { const r = await M.seed(i, o); for (const b of r.bad) bad.push(`씨앗 ${i} ${b}`); root = Math.max(root, ...r.over.filter((x) => x.who === 'root').map((x) => x.by)); ways += r.way ? 1 : 0; for (const [k, c] of Object.entries(r.seen)) total[k] = (total[k] || 0) + c; } assert.deepEqual(bad.slice(0, 5), [], JSON.stringify(o)); return root; };
  assert.equal(await sweep(1, 45, { cut: 0.1 }), 0, 'root 는 상한을 넘지 않는다'); assert.equal(await sweep(1001, 40, { edge: 'new', lose: 0.25, cut: 0.05 }), 0, 'root 는 상한을 넘지 않는다');
  assert.equal(await sweep(4001, 25, { twin: true, cut: 0.05 }), 0, '두 기록이 한 상한을 나눠 쓴다');
  // 두 줄로 든 서버를 함께 점검한다 — su 의 거부를 거부라고 말하지 않는 서버에서, 짝이 창마다 상한을 다 쓰면 맞는 값을 아는 줄이 영영 통과하지 못하던 씨앗들(ZA-2). 뒤는 다시 등록 · 다시 대기로 · 추가 계정 · 상한 바꿈까지 섞은 것이다
  const two = { twin: true, conf: { silent: true, su: 'ok', sudo: 'none' }, set: { perAccountTries: 2, perTargetTries: 3 } }; for (const i of [31012, 31046, 31063, 31134]) assert.equal(await sweep(i, 1, two), 0); await sweep(31200, 20, two);
  assert.ok(await sweep(5001, 40, { twin: true, peer: 0.08, retry: 0.05, extra: 0.4, limits: 0.05, drift: 0.1, cut: 0.05 }) <= 1, 'root 는 많아야 상한 + 1 이다');
  await sweep(2001, 25, { edge: 'old', lose: 0.1 }); await sweep(3001, 30, { edge: 'mix', lose: 0.1, cut: 0.05, drift: 0.1 });
  // 모형이 정말로 그 걸음들을 밟았는가(빈 시험이 되지 않게)
  for (const [k, least] of Object.entries({ login: 300, sudo: 40, su: 60, hash: 5, change: 25, 끊김: 15 })) assert.ok((total[k] || 0) >= least, `${k} ${total[k] || 0}`); assert.ok(ways >= 60, `길이 있던 씨앗 ${ways}`);
});

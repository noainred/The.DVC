import './_isolateConfig.js';
/**
 * OS 보안 점검 디버깅 20회차 회귀(반증 R20 — 19회차 합친 판 449b91bc2 · 사용자 결정 2026-12-25).
 *  M1  보내지 않은 more-auth(첫 대화가 비밀번호와 함께 코드를 물음 — 통로 unsent)는 거부 · held 뒤 — 실제로 나간 거부가 '후보 불일치' 로 보이고 held 가 섞이면 acct-held
 *      (결정 '보내지 않은 것은 뒤로'). 보낸 뒤 부분 성공의 more-auth 는 예전처럼 앞선다.
 *  M2  장부 밖 거부(acctOutsideTold 'reject')가 굳은 끊김을 다시 걸 때 끊김 id 를 잇는다 — 붙어 있던 수동 실행은 끝날 때까지 막힌 채(새 id 면 식힘마다 다시 열렸다).
 *  M3  변경 뒤 확인 · 검증에서 root 권한으로 shadow 해시 대조(결정 '해시 대조로 확인') — 같으면 변경됨 · 다르면 확인 필요 · 모르면 su 로, su 가 묻지 않으면 검증 대기.
 *      병합(v3.123 엔진): 대조를 su 보다 **먼저** 한다 — su 를 부르지 않으므로 사유 su-unasked-hash · su-unasked-hash-differ 는 이 엔진이 내지 않는다(옛 엣지의 결과로만 온다 — 정제 · 러너는 그대로 읽는다).
 *  L5  주기 재검증(자동 — periodic)은 굳은 끊김 키로 보내지 않는다(결정 '자동은 보내지 않음') — held 갈래 acct-cut-auto · 사람이 누른 실행은 예전처럼 식힘 뒤 한 번.
 *  L1  장부 메모 글에 가운뎃점(' · ')이 없다 — 메모 조각을 그 글자로 잇고 쪼갠다.
 *  L2  NUL 이 든 값은 su · 변경 명령에 넣지 않는다(NUL 하나짜리 값이 묻지 않는 su 에서 '맞은 값' 이 됐다).
 * 가짜 통로 · 가짜 세션 · 장부 시계 주입만 쓴다(서버에 접속하지 않는다). 통로의 답은 합친 통로의 꼴이다: 보냈는가는 언제나 `sent` 로 말하고(예전 `unsent:true` = `sent:false`) · 값을 받아들인 뒤 더 물으면 `accepted:true` · validate 도 글자가 아니라 객체다.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const E = await import('../src/pwrotate/engine.js');
const ACCT = await import('../src/ossec/acctGate.js');
const H = await import('../src/pwrotate/acctHold.js');
const C = await import('../src/pwrotate/classify.js');
const LX = await import('../src/pwrotate/linux.js');

/* ── M1 ── */
const mkCh = (map) => ({
  kind: 'ssh', errorKinds: {},
  open: async (_t, account, value) => {
    const l = map[`${account}:${value}`];
    if (l === 'held') return { login: 'held', held: { why: 'acct-cool', until: Date.now() + 60_000 } };
    if (l === 'more-auth-unsent') return { login: 'more-auth', code: 'more-auth', sent: false };
    if (l === 'more-auth') return { login: 'more-auth', code: 'more-auth', sent: true, accepted: true };
    return { login: l || 'reject' };
  },
  validate: async () => 'unknown',
});
const T = (tries) => ({ key: 'k20', family: 'linux', host: 'h', tries: tries.map(([account, value]) => ({ account, value, fp: `fp${account}${value}0000` })), want: { root: true, login: true }, plan: {} });

test('M1 — 보내지 않은 more-auth 는 거부 · held 뒤(후보 불일치 · acct-held) · 보낸 more-auth(부분 성공)는 예전처럼 앞선다', async () => {
  const run = async (tries, map) => { const r = await E.runTarget(mkCh(map), T(tries), 'precheck', {}); return [r.state, r.reason, r.survey?.login, r.held?.why ?? null]; };
  assert.deepEqual(await run([['admin', 'a'], ['admin', 'b'], ['root', 'a']], { 'admin:a': 'reject', 'admin:b': 'reject', 'root:a': 'more-auth-unsent' }),
    ['mismatch', 'auth-reject', 'reject', null], '수정 전(19회차 병합 판): unreachable · more-auth — 거부 둘이 상태 · 차단기에서 빠짐');
  assert.deepEqual(await run([['root', 'a'], ['admin', 'a'], ['admin', 'b']], { 'admin:a': 'reject', 'admin:b': 'reject', 'root:a': 'more-auth-unsent' }),
    ['mismatch', 'auth-reject', 'reject', null], '순서가 바뀌어도');
  assert.deepEqual(await run([['admin', 'a'], ['root', 'a']], { 'admin:a': 'held', 'root:a': 'more-auth-unsent' }),
    ['unreachable', 'acct-held', 'unknown', 'acct-cool'], '수정 전: unreachable · more-auth — held 갈래 메모가 실리지 않음');
  assert.deepEqual((await run([['root', 'a']], { 'root:a': 'more-auth-unsent' })).slice(0, 2), ['unreachable', 'more-auth'], '그것만이면 사유 more-auth');
  assert.deepEqual((await run([['admin', 'a'], ['root', 'a']], { 'admin:a': 'pw-unasked', 'root:a': 'more-auth-unsent' })).slice(0, 2), ['unreachable', 'pw-unasked'], '묻지 않고 받아 줌이 앞선다');
  // 보낸 뒤 부분 성공(accepted) — 그 값은 맞았다: 예전처럼 거부 · held 보다 앞선다
  assert.deepEqual((await run([['admin', 'a'], ['admin', 'b'], ['root', 'a']], { 'admin:a': 'reject', 'admin:b': 'reject', 'root:a': 'more-auth' })).slice(0, 2), ['unreachable', 'more-auth']);
});

test('M1 통로 — 첫 대화가 코드를 함께 물어 보내지 않고 끝낸 로그인은 sent:false · 부분 성공 뒤는 보냄 · 받아들임 · 보낸 뒤 판정을 모르면 error', async () => {
  const { createSshChannel } = await import('../src/pwrotate/chSsh.js');
  const first = () => Object.assign(new Error('x'), { level: 'client-authentication', code: 'SSH_SECOND_FACTOR', sshSecondFactor: true });
  const partial = () => Object.assign(new Error('x'), { level: 'client-authentication', code: 'SSH_SECOND_FACTOR', sshSecondFactor: true, partialAuth: true });
  const mk = (mkErr, sends) => createSshChannel({ _withSsh: async (creds) => { if (sends) creds.onPasswordSent?.(); throw mkErr(); } });
  const srv = { key: 'bm:m1', host: '192.0.2.71', port: 22, family: 'linux' };
  assert.deepEqual(await mk(first, false).open(srv, 'root', 'X#1'), { login: 'more-auth', code: 'more-auth', sent: false });
  assert.deepEqual(await mk(partial, true).open(srv, 'root', 'X#1'), { login: 'more-auth', code: 'more-auth', sent: true, accepted: true });
  // 보낸 뒤 다른 것을 물었다 — 값이 맞았는지 모른다(‘more-auth’ 로 두면 러너가 '서버가 맞다고 함' 으로 읽는다)
  const unsure = () => Object.assign(new Error('x'), { level: 'client-authentication', code: 'SSH_SECOND_FACTOR_UNSURE', sshSecondFactor: true, pwVerdictUnknown: true });
  assert.deepEqual(await mk(unsure, true).open(srv, 'root', 'X#1'), { login: 'error', code: 'more-auth', sent: true });
});

/* ── M2 ── */
test('M2 — 장부 밖 거부가 굳은 끊김을 다시 걸어도 붙어 있던 수동 실행은 끝날 때까지 막힌 채(끊김 id 를 잇는다) · 새 수동 실행은 예전처럼', async () => {
  ACCT._resetAcctMemoryForTest();
  let NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000; const clock = () => NOW;
  const book = new Map();
  const guard = { markAuthStopped(id, dev, reason) { const r = { since: NOW, at: NOW, attempts: 1, reason }; book.set(id, r); return r; }, clearAuthStop: (id) => book.delete(id), peekAuthStop: (dev) => book.get(dev.id) || null, authStopFor: (dev) => book.get(dev.id) || null, unreadable: () => null };
  const stopDev = (vc, x) => ({ id: `acct|${vc}|${x.username}`, username: x.username, password: x.password });
  const authE = () => Object.assign(new Error('InvalidGuestLogin'), { authFailed: true, guestAuth: true });
  const cr = { username: 'svc20', password: 'bad' };
  const mk = (manual) => ACCT.createAcctRun({ concurrency: 1, guard, stopDev, manual, now: clock, validate: async () => { throw authE(); }, sessionOf: () => ({}) });
  let logons = 0;
  const tryOne = async (run, vc, vm) => {
    run.manualProbation?.(vc, cr); const g = run.gateOf(cr); const rel = await run.acquire(g, vc);
    try { if (run.blockedWhy(g, vc, cr)) return false; run.begin(g, vc, cr); try { logons += 1; await run.reject(g, vc, 'guest', vm); } finally { await run.end(g, vc); } return true; } finally { rel(); }
  };
  const R = mk(true);
  let i = 0; for (const vc of ['A', 'B', 'A', 'B', 'A', 'B']) await tryOne(R, vc, `vm${i++}`);
  assert.equal(ACCT._ledgerOfForTest(cr)?.cut?.hard, true, '시험 준비: 굳은 끊김');
  const id0 = ACCT._ledgerOfForTest(cr).cut.id;
  const base = logons;
  for (let round = 1; round <= 4; round += 1) {
    NOW += 31 * 60_000;
    const r = await ACCT.acctOutsideTry(cr, { pass: `op-20:precheck:${NOW}`, now: clock });
    assert.equal(r.go, true, `식힘 뒤 장부 밖 한 번(round ${round})`);
    ACCT.acctOutsideTold(r.ticket, 'reject', { now: NOW });
    assert.equal(ACCT._ledgerOfForTest(cr).cut.id, id0, '같은 끊김 — id 를 잇는다(수정 전: 새 id)');
    NOW += 31 * 60_000;
    await tryOne(R, 'A', `vmR${round}`);
  }
  assert.equal(logons - base, 0, '붙어 있던 실행은 더 내지 않는다(수정 전: 4)');
  R.close();
  // 새 수동 실행(그 끊김을 본 적 없음) — 식힘 뒤 한 번(예전 규칙 그대로)
  NOW += 31 * 60_000;
  const R2 = mk(true); const sent = await tryOne(R2, 'A', 'vmNew'); R2.close();
  assert.equal(sent, true, '새로 누른 실행은 식힘 뒤 한 번');
});

/* ── M3 ── */
function m3Session({ hash = 'ok' } = {}) {
  const calls = [];
  const session = {
    persistent: true, family: 'linux',
    probe: async () => ({ uid: 1000, user: 'admin', escalation: 'sudo-nopasswd', accounts: { root: 'local', admin: 'local' }, uses: {}, shells: { root: 'login', admin: 'login' } }),
    trySudo: async () => 'ok', trySu: async (a) => { calls.push(`trySu:${a}`); return 'pw-unasked'; }, trySuDropped: async () => 'pw-unasked',
    verifyHash: async (p) => { calls.push(`verifyHash:${p.account}:${p.escalation}`); return hash; },
    change: async (p) => { calls.push(`change:${p.account}`); return { ok: true }; }, rekey() {}, close: async () => {},
  };
  const ch = { kind: 'ssh', errorKinds: {}, open: async (_t, a, v) => (a === 'admin' && v === 'old' ? { login: 'ok', session } : { login: 'reject' }), validate: async () => 'unknown' };
  return { calls, session, ch };
}
const M3T = { key: 'k-m3', family: 'linux', host: 'h', tries: [{ account: 'admin', value: 'old', fp: 'fpadminold01' }], rootTries: [], want: { root: true, login: false }, plan: { root: 'NewRoot#1' } };

test('M3 변경 — 바꾼 계정(su 가 묻지 않음)은 root 권한으로 해시 대조 — 같으면 변경됨(메모 없음 · su 를 부르지 않음) · 다르면 확인 필요 · 모르면 su 로 넘어가 검증 대기 · pw-unasked', async () => {
  let s = m3Session();
  let r = await E.runTarget(s.ch, M3T, 'change', { onSent: async () => {} });
  // 병합: 대조가 su 보다 먼저라 su 를 부르지 않는다 — '이 서버의 su 는 묻지 않는다' 를 알 일이 없고, 사유는 비어 있다(다른 서버의 해시 대조와 같은 답). noAuth = 새 값을 인증에 넣지 않았다
  assert.deepEqual([r.state, r.accounts?.[0]?.state, r.accounts?.[0]?.reason, r.accounts?.[0]?.noAuth], ['changed', 'changed', '', true], `수정 전: verify-pending · pw-unasked — ${JSON.stringify(r)}`);
  assert.equal(r.unasked, undefined, '해시로 확인했으면 묻지 않음 메모를 달지 않는다');
  assert.deepEqual(s.calls, ['change:root', 'verifyHash:root:sudo-nopasswd']);
  assert.match(C.REASONS['su-unasked-hash'], /해시/);
  s = m3Session({ hash: 'reject' });
  r = await E.runTarget(s.ch, M3T, 'change', { onSent: async () => {} });
  // 병합: 해시 '다름' 은 근거다 — chpasswd 가 성공했다는데 칸이 새 값이 아니면 사람이 봐야 한다('모름' 과 같은 상태로 두지 않는다). 21회차 R21-L2 가 지키던 것(되돌리기를 부르지 않음)은 그대로: 이 서버의 root 이전 값을 모른다
  assert.deepEqual([r.state, r.accounts?.[0]?.state, r.accounts?.[0]?.reason, r.accounts?.[0]?.noAuth], ['check', 'check', 'old-unknown', true], JSON.stringify(r));
  assert.deepEqual(s.calls, ['change:root', 'verifyHash:root:sudo-nopasswd'], '변경 한 번뿐 — 되돌리기를 부르지 않는다 · su 도 부르지 않는다');
  s = m3Session({ hash: 'unknown' });
  r = await E.runTarget(s.ch, M3T, 'change', { onSent: async () => {} });
  assert.deepEqual([r.accounts?.[0]?.state, r.accounts?.[0]?.reason, r.unasked], ['verify-pending', 'pw-unasked', ['su:root']], '판정 못 하면 예전처럼');
  assert.deepEqual(s.calls, ['change:root', 'verifyHash:root:sudo-nopasswd', 'trySu:root'], '대조가 판정하지 못했을 때만 su');
});

test('M3 검증 — 사람이 다시 누른 검증도 해시 대조(인증에 넣은 값으로 적지 않는다)', async () => {
  const s = m3Session();
  const v = await E.verifyTarget({ ...s.ch, open: async () => ({ login: 'ok', session: s.session }) }, { key: 'k-m3', family: 'linux', verify: [{ account: 'root', value: 'NewRoot#1', direct: false }], via: { account: 'admin', value: 'old' } }, {});
  assert.equal(v.state, 'changed', `수정 전: verify-pending — ${JSON.stringify(v)}`);
  // 병합: `unsent` 는 '어디로도 내보내지 않음' 이다 — 대조할 값은 명령의 표준 입력으로 나갔다. PAM 에 가지 않았음은 계정의 `noAuth` 와 빈 시도 기록이 말한다
  assert.deepEqual([v.accounts?.[0]?.login, v.accounts?.[0]?.noAuth, v.attempts, v.attemptsAll], ['ok', true, [], true], 'PAM 에 값이 가지 않았다');
  assert.deepEqual(s.calls, ['verifyHash:root:sudo-nopasswd'], 'su 를 부르지 않는다');
  const s3 = m3Session({ hash: 'reject' });
  const v3 = await E.verifyTarget({ ...s3.ch, open: async () => ({ login: 'ok', session: s3.session }) }, { key: 'k-m3', family: 'linux', verify: [{ account: 'root', value: 'NewRoot#1', direct: false }], via: { account: 'admin', value: 'old' } }, {});
  assert.deepEqual([v3.state, v3.accounts?.[0]?.login, v3.accounts?.[0]?.noAuth, v3.attempts], ['check', 'reject', true, []], '병합: 검증 길도 \'다름\' 은 근거다(확인 필요) — 서버의 실패 횟수는 늘지 않았다(시도 기록 없음)');
  const s2 = m3Session({ hash: 'unknown' });
  const v2 = await E.verifyTarget({ ...s2.ch, open: async () => ({ login: 'ok', session: s2.session }) }, { key: 'k-m3', family: 'linux', verify: [{ account: 'root', value: 'NewRoot#1', direct: false }], via: { account: 'admin', value: 'old' } }, {});
  assert.deepEqual([v2.state, v2.accounts?.[0]?.login, v2.attempts, s2.calls], ['verify-pending', 'pw-unasked', [], ['verifyHash:root:sudo-nopasswd', 'trySu:root']]);
});

/* ── L5 ── */
test('L5 — 주기 재검증(periodic)은 굳은 끊김 키로 보내지 않는다(acct-cut-auto) · 사람이 누른 실행은 식힘 뒤 한 번 · 끊김이 없으면 둘 다 그대로', async () => {
  ACCT._resetAcctMemoryForTest();
  const at = Date.now() - ACCT.CRED_COOLDOWN_MS - 60_000;
  const book = new Map();
  const guard = { markAuthStopped(id, dev, reason) { const r = { since: at, at, attempts: 1, reason }; book.set(id, r); return r; }, clearAuthStop: (id) => book.delete(id), peekAuthStop: (dev) => book.get(dev.id) || null, authStopFor: (dev) => book.get(dev.id) || null, unreadable: () => null };
  const cr = { username: 'auto20', password: 'Old#1' };
  const run = ACCT.createAcctRun({ concurrency: 1, guard, stopDev: (vc, x) => ({ id: `acct|${vc}|${x.username}`, username: x.username, password: x.password }), now: () => at, sessionOf: () => ({}), validate: async () => { throw Object.assign(new Error('InvalidGuestLogin'), { guestAuth: true }); } });
  for (const [vc, vm] of [['A', 'a1'], ['A', 'a2'], ['B', 'b1'], ['B', 'b2']]) {
    const g = run.gateOf(cr); const rel = await run.acquire(g, vc);
    try { if (run.blockedWhy(g, vc, cr)) continue; run.begin(g, vc, cr); try { await run.reject(g, vc, 'x', vm); } finally { await run.end(g, vc); } } finally { rel(); }
  }
  run.close();
  assert.equal(ACCT._ledgerOfForTest(cr)?.cut?.hard, true, '시험 준비');
  assert.deepEqual(await ACCT.acctOutsideTry(cr, { pass: 'op-a:verify:1', periodic: true }), { go: false, why: 'acct-cut-auto', until: null }, '수정 전: go(식힘 뒤 한 번)');
  const g = await H.holdGate('auto20', 'Old#1', { pass: 'op-a:verify:1', periodic: true });
  assert.deepEqual(g.held, { why: 'acct-cut-auto', until: null });
  assert.match(H.heldNote(g.held), /주기 재검증은 그 값으로 보내지 않습니다/);
  const man = await ACCT.acctOutsideTry(cr, { pass: 'op-a:verify:2' });
  assert.equal(man.go, true, '사람이 누른 실행은 식힘 뒤 한 번');
  ACCT.acctOutsideTold(man.ticket, 'none');
  assert.deepEqual(await ACCT.acctOutsideTry({ username: 'clean20', password: 'x' }, { periodic: true }), { go: true, ticket: null }, '끊김이 없으면 그대로');
  // 엣지 회신 정제가 이 갈래를 버리지 않는다
  assert.deepEqual(H.cleanHeld({ why: 'acct-cut-auto', until: null }), { why: 'acct-cut-auto', until: null });
});

/* ── L1 · L2 ── */
test('L1 — 장부 메모 글에는 가운뎃점이 없다(메모 조각을 이 글자로 잇고 떼기가 쪼갠다)', () => {
  const now = Date.now();
  for (const h of [{ why: 'acct-cut', until: now + 60_000 }, { why: 'acct-cut', until: null }, { why: 'acct-cut-auto', until: null }, { why: 'acct-cool', until: now + 60_000 }, { why: 'vc-stop', until: now + 60_000 }]) {
    const n = H.heldNote(h);
    assert.ok(n.startsWith('게스트 계정 장부'), n);
    assert.equal(n.includes(' · '), false, `수정 전: 가운뎃점 2 ~ 3 — ${n}`);
  }
});

test('L2 — NUL 이 든 값은 su · 변경 명령에 넣지 않는다(PW_BAD_VALUE — 셸을 부르지 않음)', async () => {
  let execs = 0; const sh = { exec: async () => { execs += 1; return { code: 0, stdout: 'PWR begin\n\nPWR su=0\nPWR fin\n', stderr: 'PWR begin\nPassword: PWR fin\n' }; } };   // 물었고(프롬프트) 통과한 su — 우리 표지 사이의 글
  for (const v of ['\0', 'a\0b', '\0abc']) {
    await assert.rejects(() => LX.trySu(sh, 'root', v), (e) => e.code === 'PW_BAD_VALUE', JSON.stringify(v));
    await assert.rejects(() => LX.trySuDropped(sh, 'root', v), (e) => e.code === 'PW_BAD_VALUE');
  }
  assert.equal(execs, 0, '수정 전: NUL 하나짜리는 셸에 나가 묻지 않는 su 에서 ok');
  assert.equal(await LX.trySu(sh, 'root', 'Ok#1'), 'ok', '보통 값은 그대로');
});

/* ── 21회차(반증 R21) ── */
test('21회차 R21-L5(시험 공백 Y11 · Y12 · Y10) — 해시 대조에 승격 비밀번호가 맞게 들어간다 · su 길이 아닌 pw-unasked 에는 해시를 돌리지 않는다', async () => {
  // 변경 길 — 승격 sudo(비밀번호 필요): loginPw = 로그인 계정의 지금 값. 점검은 '묻지 않는 sudo 는 없음 · sudo 는 이 계정의 비밀번호를 묻는다' 로 답한다(합친 점검의 꼴 — 누구의 것을 묻는지 모르면 검증 길은 넣지 않는다)
  const seen = [];
  const s = m3Session(); s.session.probe = async () => ({ uid: 1000, user: 'admin', escalation: 'none', sudoAsk: 'admin', askCost: false, accounts: { root: 'local', admin: 'local' }, uses: {}, shells: { root: 'login', admin: 'login' } });
  s.session.trySudo = async (pw) => (pw === 'old' ? 'ok' : 'reject');
  s.session.verifyHash = async (p) => { seen.push([p.account, p.escalation, p.loginPw === 'old', p.value === 'NewRoot#1']); return 'ok'; };
  const r = await E.runTarget(s.ch, M3T, 'change', { onSent: async () => {} });
  assert.deepEqual([r.accounts?.[0]?.state, r.accounts?.[0]?.reason, r.accounts?.[0]?.noAuth], ['changed', '', true], JSON.stringify(r));
  assert.deepEqual(seen, [['root', 'sudo', true, true]], '승격 비밀번호는 로그인 값 · 대조 값은 새 값');
  // 검증 길 — 경유 값이 승격 비밀번호
  const seen2 = [];
  const s2 = m3Session(); s2.session.probe = async () => ({ uid: 1000, user: 'admin', escalation: 'none', sudoAsk: 'admin', askCost: false, accounts: { root: 'local', admin: 'local' }, uses: {}, shells: { root: 'login', admin: 'login' } });
  s2.session.trySudo = async (pw) => (pw === 'old' ? 'ok' : 'reject');
  s2.session.verifyHash = async (p) => { seen2.push([p.escalation, p.loginPw === 'old', p.value === 'NewRoot#1']); return 'ok'; };
  const v = await E.verifyTarget({ ...s2.ch, open: async () => ({ login: 'ok', session: s2.session }) }, { key: 'k-m3', family: 'linux', verify: [{ account: 'root', value: 'NewRoot#1', direct: false }], via: { account: 'admin', value: 'old' } }, {});
  assert.equal(v.state, 'changed');
  assert.deepEqual(seen2, [['sudo', true, true]]);
  // 로그인 계정 자신의 새 값이 '묻지 않고 받아 줌'(통로 pw-unasked — su 길이 아님) — 해시를 돌리지 않는다(그 길은 로그인 확인이다)
  const calls = [];
  const s3 = m3Session(); s3.session.verifyHash = async () => { calls.push('verifyHash'); return 'ok'; };
  const ch3 = { ...s3.ch, open: async (_t, a, v2) => (a === 'admin' && v2 === 'old' ? { login: 'ok', session: s3.session } : a === 'admin' ? { login: 'pw-unasked', sent: false } : { login: 'reject' }) };
  const r3 = await E.runTarget(ch3, { ...M3T, want: { root: false, login: true }, plan: { admin: 'NewAdmin#1' } }, 'change', { onSent: async () => {} });
  assert.deepEqual(calls, [], `su 길이 아니면 해시 대조를 하지 않는다 — ${JSON.stringify(r3)}`);
  assert.equal(r3.accounts?.[0]?.state, 'verify-pending');
});

test('21회차 R21-M2 — 끊김 id 만 잇고 기록 자리는 새로: 관리자 해제 뒤의 장부 밖 거부가 버려지지 않는다(주기 실행은 건너뜀)', async () => {
  ACCT._resetAcctMemoryForTest();
  let NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000; const clock = () => NOW;
  const book = new Map(); const hash = (d) => `${d?.username}\u0000${d?.password}`;
  const guard = { markAuthStopped(id, dev, reason) { const p = book.get(id); const r = { since: p?.since ?? NOW, at: NOW, attempts: (p?.attempts || 0) + 1, reason, h: hash(dev) }; book.set(id, r); return r; }, clearAuthStop: (id) => book.delete(id), peekAuthStop(dev) { const r = book.get(dev.id); return r && r.h === hash(dev) ? r : null; }, authStopFor(dev) { return this.peekAuthStop(dev); }, unreadable: () => null };
  const stopDev = (vc, x) => ({ id: `acct|${vc}|${x.username}`, username: x.username, password: x.password });
  const authE = () => Object.assign(new Error('InvalidGuestLogin'), { authFailed: true, guestAuth: true });
  const cr = { username: 'svc21', password: 'bad' };
  const mk = (manual) => ACCT.createAcctRun({ concurrency: 1, guard, stopDev, manual, now: clock, validate: async () => { throw authE(); }, sessionOf: () => ({}) });
  let logons = 0;
  const tryOne = async (run, vc, vm, periodic = false) => {
    if (periodic) { if (run.periodic(vc, cr).skip) return false; } else run.manualProbation?.(vc, cr);
    const g = run.gateOf(cr); const rel = await run.acquire(g, vc);
    try { if (run.blockedWhy(g, vc, cr)) return false; run.begin(g, vc, cr); try { logons += 1; await run.reject(g, vc, 'guest', vm); } finally { await run.end(g, vc); } return true; } finally { rel(); }
  };
  const R = mk(true); let i = 0; for (const vc of ['A', 'B', 'A', 'B', 'A', 'B']) await tryOne(R, vc, `vm${i++}`); R.close();
  const base = logons;
  NOW += 31 * 60_000; book.clear();   // 관리자 해제(정지 기록을 지움)
  NOW += 60_000;
  const r = await ACCT.acctOutsideTry(cr, { pass: `op-21:precheck:${NOW}`, now: clock });
  assert.equal(r.go, true); ACCT.acctOutsideTold(r.ticket, 'reject', { now: NOW });
  NOW += 31 * 60_000;
  const P = mk(false); let j = 0; for (const vc of ['A', 'B', 'A', 'B', 'A', 'B']) await tryOne(P, vc, `pv${j++}`, true); P.close();
  assert.equal(logons - base, 0, '해제 뒤의 새 거부는 근거다 — 주기 실행은 건너뜀(20회차 첫 판: 4 — 이어진 기록 자리가 해제로 읽혀 그 거부까지 버렸다)');
});

test('21회차 R21-L5(시험 공백 Y22 ~ Y24) — 실제 통로 셋(SSH open · 게스트 open · validate)이 주기 표지를 장부에 넘긴다', async () => {
  ACCT._resetAcctMemoryForTest();
  const at = Date.now() - ACCT.CRED_COOLDOWN_MS - 60_000;
  const book = new Map();
  const guard = { markAuthStopped(id, dev, reason) { const r = { since: at, at, attempts: 1, reason }; book.set(id, r); return r; }, clearAuthStop: (id) => book.delete(id), peekAuthStop: (dev) => book.get(dev.id) || null, authStopFor: (dev) => book.get(dev.id) || null, unreadable: () => null };
  const cr = { username: 'chan21', password: 'Old#1' };
  const run = ACCT.createAcctRun({ concurrency: 1, guard, stopDev: (vc, x) => ({ id: `acct|${vc}|${x.username}`, username: x.username, password: x.password }), now: () => at, sessionOf: () => ({}), validate: async () => { throw Object.assign(new Error('InvalidGuestLogin'), { guestAuth: true }); } });
  for (const [vc, vm] of [['A', 'a1'], ['A', 'a2'], ['B', 'b1'], ['B', 'b2']]) {
    const g = run.gateOf(cr); const rel = await run.acquire(g, vc);
    try { if (run.blockedWhy(g, vc, cr)) continue; run.begin(g, vc, cr); try { await run.reject(g, vc, 'x', vm); } finally { await run.end(g, vc); } } finally { rel(); }
  }
  run.close();
  const { createSshChannel } = await import('../src/pwrotate/chSsh.js');
  const { createGuestChannel } = await import('../src/pwrotate/chGuest.js');
  let sshCalls = 0; let guestCalls = 0;
  const ssh = createSshChannel({ _withSsh: async () => { sshCalls += 1; throw new Error('닿으면 안 된다'); } });
  const guest = createGuestChannel({ clientFor: async () => { guestCalls += 1; throw new Error('닿으면 안 된다'); }, _api: {}, pollMs: 1, runMs: 50 });
  const tS = { key: 'bm:c21', host: '192.0.2.21', port: 22, family: 'linux' };
  const tG = { key: 'vm:VC9:m21', family: 'linux', vcenterId: 'VC9', moref: 'm21' };
  const o = { pass: 'op-c:verify:1', periodic: true };
  assert.deepEqual((await ssh.open(tS, 'chan21', 'Old#1', o)).held?.why, 'acct-cut-auto', 'SSH open');
  assert.deepEqual((await guest.open(tG, 'chan21', 'Old#1', o)).held?.why, 'acct-cut-auto', '게스트 open');
  { const g = await guest.validate(tG, 'chan21', 'Old#1', o); assert.deepEqual([g.login, g.sent, g.held?.why], ['held', false, 'acct-cut-auto'], '게스트 validate'); }
  assert.deepEqual([sshCalls, guestCalls], [0, 0], '보내지 않았다');
});

test('23회차 R23-L2 · L3(W7) — 검증 길의 해시 \'다름\' 이 \'모름\' 에 묻히지 않는다(병합: 확인 필요) · 옛 엣지가 보낸 표지(hashDiffer)는 대상 사유 su-unasked-hash-differ(모름보다 앞)로 · 엣지 정제가 표지와 사유를 지킨다', async () => {
  const R = await import('../src/pwrotate/runner.js');
  const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
  const s = m3Session({ hash: 'reject' });
  const v = await E.verifyTarget({ ...s.ch, open: async () => ({ login: 'ok', session: s.session }) }, { key: 'k-m3', family: 'linux', verify: [{ account: 'root', value: 'NewRoot#1', direct: false }], via: { account: 'admin', value: 'old' } }, {});
  // 병합: 이 엔진은 '다름' 을 거부로 돌려준다(확인 필요 — 다음 검증의 'pw-unasked' 로 덮일 일이 없다). 표지(hashDiffer)는 옛 판 엣지의 결과로만 온다 — 러너 · 정제는 그대로 읽는다
  assert.deepEqual([v.state, v.accounts?.[0]?.login, v.accounts?.[0]?.noAuth], ['check', 'reject', true], `22회차 판: 표지 없음 — 다음 검증이 사유를 pw-unasked 로 덮었다 · ${JSON.stringify(v)}`);
  const old = { key: 'k-m3', state: 'verify-pending', accounts: [{ account: 'root', login: 'pw-unasked', state: 'verify-pending', hashDiffer: true }], unsent: ['root'] };   // 옛 판 엣지의 검증 결과
  assert.equal(R.waitReasonOf({}, old), 'su-unasked-hash-differ');
  assert.equal(R.waitReasonOf({}, { accounts: [{ account: 'root', login: 'pw-unasked' }] }), 'pw-unasked', '모름은 그대로');
  assert.ok(C.REASONS['su-unasked-hash-differ'], '사유 표에 있다(없으면 엣지 정제가 internal 로 바꾼다)');
  const clean = sanitizeResults('verify', [old], ['k-m3']);
  const got = clean instanceof Map ? clean.get('k-m3') : clean?.[0];
  assert.equal(got?.accounts?.[0]?.hashDiffer, true, '엣지가 돈 검증도 표지가 실린다');
  const cleanC = sanitizeResults('change', [{ key: 'k-m3', state: 'verify-pending', reason: 'su-unasked-hash-differ', attempts: [], accounts: [{ account: 'root', state: 'verify-pending', reason: 'su-unasked-hash-differ' }] }], ['k-m3']);
  const gotC = cleanC instanceof Map ? cleanC.get('k-m3') : cleanC?.[0];
  assert.equal(gotC?.reason, 'su-unasked-hash-differ', '변경 결과의 사유도 지킨다(internal 이 아니다)');
});

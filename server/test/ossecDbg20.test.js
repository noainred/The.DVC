import './_isolateConfig.js';
/**
 * OS 보안 점검 디버깅 20회차 회귀(반증 R20 — 19회차 합친 판 449b91bc2 · 사용자 결정 2026-12-25).
 *  M1  보내지 않은 more-auth(첫 대화가 비밀번호와 함께 코드를 물음 — 통로 unsent)는 거부 · held 뒤 — 실제로 나간 거부가 '후보 불일치' 로 보이고 held 가 섞이면 acct-held
 *      (결정 '보내지 않은 것은 뒤로'). 보낸 뒤 부분 성공의 more-auth 는 예전처럼 앞선다.
 *  M2  장부 밖 거부(acctOutsideTold 'reject')가 굳은 끊김을 다시 걸 때 끊김 id 를 잇는다 — 붙어 있던 수동 실행은 끝날 때까지 막힌 채(새 id 면 식힘마다 다시 열렸다).
 *  M3  변경 뒤 확인 · 검증에서 su 가 묻지 않으면 root 권한으로 shadow 해시 대조(결정 '해시 대조로 확인') — 같으면 변경됨(su-unasked-hash) · 다르면 거부 · 모르면 예전처럼 검증 대기.
 *  L5  주기 재검증(자동 — periodic)은 굳은 끊김 키로 보내지 않는다(결정 '자동은 보내지 않음') — held 갈래 acct-cut-auto · 사람이 누른 실행은 예전처럼 식힘 뒤 한 번.
 *  L1  장부 메모 글에 가운뎃점(' · ')이 없다 — 메모 조각을 그 글자로 잇고 쪼갠다.
 *  L2  NUL 이 든 값은 su · 변경 명령에 넣지 않는다(NUL 하나짜리 값이 묻지 않는 su 에서 '맞은 값' 이 됐다).
 * 가짜 통로 · 가짜 세션 · 장부 시계 주입만 쓴다(서버에 접속하지 않는다).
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
    if (l === 'more-auth-unsent') return { login: 'more-auth', unsent: true };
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
  // 보낸 뒤 부분 성공(통로가 unsent 를 달지 않음) — 그 값은 맞았다: 예전처럼 거부 · held 보다 앞선다
  assert.deepEqual((await run([['admin', 'a'], ['admin', 'b'], ['root', 'a']], { 'admin:a': 'reject', 'admin:b': 'reject', 'root:a': 'more-auth' })).slice(0, 2), ['unreachable', 'more-auth']);
});

test('M1 통로 — 첫 대화가 코드를 함께 물어 보내지 않고 끝낸 로그인은 unsent · 부분 성공 뒤는 unsent 없음', async () => {
  const { createSshChannel } = await import('../src/pwrotate/chSsh.js');
  const first = () => Object.assign(new Error('x'), { level: 'client-authentication', code: 'SSH_SECOND_FACTOR', sshSecondFactor: true });
  const partial = () => Object.assign(new Error('x'), { level: 'client-authentication', code: 'SSH_SECOND_FACTOR', sshSecondFactor: true, partialAuth: true });
  const mk = (mkErr, sends) => createSshChannel({ _withSsh: async (creds) => { if (sends) creds.onPasswordSent?.(); throw mkErr(); } });
  const srv = { key: 'bm:m1', host: '192.0.2.71', port: 22, family: 'linux' };
  assert.deepEqual(await mk(first, false).open(srv, 'root', 'X#1'), { login: 'more-auth', unsent: true });
  assert.deepEqual(await mk(partial, true).open(srv, 'root', 'X#1'), { login: 'more-auth' });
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

test('M3 변경 — 바꾼 계정의 su 가 묻지 않으면 root 권한으로 해시 대조 — 같으면 변경됨(su-unasked-hash · 메모 없음) · 다르면 거부 · 모르면 검증 대기 · pw-unasked', async () => {
  let s = m3Session();
  let r = await E.runTarget(s.ch, M3T, 'change', { onSent: async () => {} });
  assert.deepEqual([r.state, r.accounts?.[0]?.state, r.accounts?.[0]?.reason], ['changed', 'changed', 'su-unasked-hash'], `수정 전: verify-pending · pw-unasked — ${JSON.stringify(r)}`);
  assert.equal(r.unasked, undefined, '해시로 확인했으면 묻지 않음 메모를 달지 않는다(사유 글이 말한다)');
  assert.deepEqual(s.calls, ['change:root', 'trySu:root', 'verifyHash:root:sudo-nopasswd']);
  assert.match(C.REASONS['su-unasked-hash'], /해시/);
  s = m3Session({ hash: 'reject' });
  r = await E.runTarget(s.ch, M3T, 'change', { onSent: async () => {} });
  assert.equal(r.accounts?.[0]?.state, 'check', '해시가 다르면 거부(되돌리기 규칙)');
  s = m3Session({ hash: 'unknown' });
  r = await E.runTarget(s.ch, M3T, 'change', { onSent: async () => {} });
  assert.deepEqual([r.accounts?.[0]?.state, r.accounts?.[0]?.reason, r.unasked], ['verify-pending', 'pw-unasked', ['su:root']], '판정 못 하면 예전처럼');
});

test('M3 검증 — 사람이 다시 누른 검증도 su 가 묻지 않으면 해시 대조(보낸 값으로 적지 않는다)', async () => {
  const s = m3Session();
  const v = await E.verifyTarget({ ...s.ch, open: async () => ({ login: 'ok', session: s.session }) }, { key: 'k-m3', family: 'linux', verify: [{ account: 'root', value: 'NewRoot#1', direct: false }], via: { account: 'admin', value: 'old' } }, {});
  assert.equal(v.state, 'changed', `수정 전: verify-pending — ${JSON.stringify(v)}`);
  assert.deepEqual(v.unsent, ['root'], 'PAM 에 값이 가지 않았다');
  const s2 = m3Session({ hash: 'unknown' });
  const v2 = await E.verifyTarget({ ...s2.ch, open: async () => ({ login: 'ok', session: s2.session }) }, { key: 'k-m3', family: 'linux', verify: [{ account: 'root', value: 'NewRoot#1', direct: false }], via: { account: 'admin', value: 'old' } }, {});
  assert.equal(v2.state, 'verify-pending');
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
  let execs = 0; const sh = { exec: async () => { execs += 1; return { code: 0, stdout: 'PWR su=read\n', stderr: '' }; } };
  for (const v of ['\0', 'a\0b', '\0abc']) {
    await assert.rejects(() => LX.trySu(sh, 'root', v), (e) => e.code === 'PW_BAD_VALUE', JSON.stringify(v));
    await assert.rejects(() => LX.trySuDropped(sh, 'root', v), (e) => e.code === 'PW_BAD_VALUE');
  }
  assert.equal(execs, 0, '수정 전: NUL 하나짜리는 셸에 나가 묻지 않는 su 에서 ok');
  assert.equal(await LX.trySu(sh, 'root', 'Ok#1'), 'ok', '보통 값은 그대로');
});

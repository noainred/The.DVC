import './_isolateConfig.js';
/**
 * pwrotateHunt3123d.test.js — v3.123 점검(2026-12-22 '버그 수정') 메인 묶음 D: **결과의 확정**(outcome.js) · 결과를 모르는 서버의 검증 · 닫힌 회차 · 보내기 전 값 기록 · 단계 넘김.
 * 가짜 통로 · 가짜 엣지만 쓴다(서버에 접속하지 않는다 — `_pwBox.js`). 절대 시간 단언 없음.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwhunt3123d');
const { O, R, L, V, db, C, HOUR, servers, lin, win, put, reset, mk, st, led, val, age, precheck, plan, wave, verify, op, edgeTurn } = B;
const Out = await import('../src/pwrotate/outcome.js');

/** root 로 바로 들어가는 서버 하나 — 계정 root + 추가 계정(값은 후보 밖이어도 된다). */
const rooted = (extra = {}) => ({ acc: { root: C[0], ...extra } });
const ROOT_ONLY = { linuxLogin: ['root'] };
const WITH_ADMIN = { linuxLogin: ['root'], extra: ['admin'] };
/** 사전 점검 · 새 값까지 마친 회차. */
const ready = async (name, rows, extra = {}) => { const o = await mk(name, rows, { accounts: ROOT_ONLY, ...extra }); await precheck(o.id); await plan(o.id); return o; };

/* ── 순수 판정 ── */

const inp = (...a) => ({ family: 'linux', plan: Object.fromEntries(a.map((x) => [x, 'v'])), rootTries: [] });
const res = (state, accounts = [], o = {}) => ({ key: 'k', state, reason: '', attempts: [], ms: 1, survey: null, sentAccounts: [], ...o, accounts: accounts.map(([account, s]) => ({ account, state: s, reason: '', oldFp: null })) });
const got = (r) => [r.state, r.reason, r.keepSent === true];

test('확정 — 엔진이 실제로 내는 꼴은 그대로 통과한다(지금 엔진 · 옛 엣지의 엔진)', () => {
  const P = inp('root', 'admin');
  const same = (r) => { const x = Out.settleChange(P, r); assert.deepEqual([x.state, x.reason, x.accounts, x.keepSent === true], [r.state, r.reason, r.accounts, false], JSON.stringify(r)); };
  same(res('changed', [['admin', 'changed'], ['root', 'changed']]));
  same(res('changed', [['admin', 'changed'], ['root', 'changed']], { reason: 'nologin-hash' }));
  same(res('check', [['admin', 'check'], ['root', 'pending']], { reason: 'verify-reject' }));
  same(res('check', [['admin', 'changed'], ['root', 'check']], { reason: 'verify-reject' }));
  same(res('verify-pending', [['admin', 'verify-pending'], ['root', 'pending']], { reason: 'network' }));
  same(res('reverted', [['admin', 'reverted'], ['root', 'pending']], { reason: 'verify-reject' }));
  same(res('failed', [['admin', 'failed'], ['root', 'pending']], { reason: 'policy-reject' }));
  same(res('failed', [['admin', 'changed'], ['root', 'failed']], { reason: 'policy-reject' }));
  same(res('failed', [['admin', 'changed'], ['root', 'pending']], { reason: 'partial-left' }));
  same(res('failed', [], { reason: 'plan-missing' })); same(res('unreachable', [], { reason: 'network' })); same(res('mismatch', [], { reason: 'auth-reject' })); same(res('excluded', [], { reason: 'account-locked' }));
  // 결과 모름 — 밝힌 '보낸 계정' 은 그대로 · 앞 계정의 확정도 그대로
  const s = Out.settleChange(P, res('sent', [['admin', 'changed']], { reason: 'timeout', sentAccounts: ['root'] })); assert.deepEqual([...got(s), s.sentAccounts, s.accounts.length], ['sent', 'timeout', false, ['root'], 1]);
  // 밝히지 않은 '결과 모름' 은 표시를 거두지 않는다
  assert.deepEqual(got(Out.settleChange(P, res('sent', [], { reason: 'timeout' }))), ['sent', 'timeout', true]);
  // v3.93 이전 엣지: 일부만 바뀐 서버를 '확인 필요' 로 답했다 → 일부만 바뀜
  assert.deepEqual(got(Out.settleChange(P, res('check', [['admin', 'changed'], ['root', 'pending']]))), ['failed', 'partial-left', false]);
});

test('확정 — 주장을 받치지 못하는 회신은 어느 것도 ‘변경됨’ 이나 ‘미변경’ 이 되지 않는다(결과 모름 · 보냄 표시를 거두지 않는다)', () => {
  const P = inp('root', 'admin');
  const bad = [
    res('changed', []), res('changed', [['root', 'failed'], ['admin', 'pending']]), res('changed', [['root', 'changed'], ['admin', 'pending']]), res('changed', [['other', 'changed']]),
    res('changed', [['root', 'changed'], ['root', 'failed'], ['admin', 'changed']]),                                       // 한 계정에 두 답
    res('unreachable', [['root', 'changed']]), res('unreachable', [], { sentAccounts: ['root'] }), res('mismatch', [], { sentAccounts: ['root'] }), res('excluded', [['root', 'check']]),
    res('changed', [['root', 'changed'], ['admin', 'changed']], { sentAccounts: ['root'] }),
    res('failed', [['root', 'changed'], ['admin', 'changed']]), res('failed', [['root', 'check'], ['admin', 'failed']]), res('check', [['root', 'failed']]), res('check', [['root', 'changed'], ['admin', 'changed']]),
    res('reverted', [['root', 'changed']]), res('verify-pending', [['root', 'changed'], ['admin', 'changed']]), res('verify-pending', [['root', 'check'], ['admin', 'verify-pending']]), res('check', [['root', 'reverted'], ['admin', 'check']]),
    res('sent', [['root', 'failed']], { sentAccounts: ['admin'] }),
  ];
  for (const r of bad) { const x = Out.settleChange(P, r); assert.deepEqual([...got(x), x.accounts, x.sentAccounts], ['sent', 'result-conflict', true, [], []], JSON.stringify([r.state, r.accounts, r.sentAccounts])); }
});

test('확정 — 결과에 나오지 않은 예정 계정은 남은 계정이다(변경됨이 아니라 일부만 바뀜) · 확정 사유로 건너뛴 계정은 남은 계정이 아니다 · 시키지 않은 계정은 버린다', () => {
  const P = inp('root', 'admin'); const sv = (why) => ({ skippedAccounts: [{ account: 'admin', why }], accounts: ['root'] });
  assert.deepEqual(got(Out.settleChange(P, res('changed', [['root', 'changed']]))), ['failed', 'partial-left', false], '점검 뒤 로그인 계정이 달라져 admin 이 바꿀 계정에서 빠졌다');
  for (const why of ['account-locked', 'account-missing', 'directory-account']) assert.equal(Out.settleChange(P, res('changed', [['root', 'changed']], { survey: sv(why) })).state, 'changed', why);
  assert.deepEqual(got(Out.settleChange(P, res('changed', [['root', 'changed']], { survey: sv('unknown-local') }))), ['failed', 'partial-left', false], '못 읽음은 끝난 것이 아니다');
  const x = Out.settleChange(inp('root'), res('changed', [['root', 'changed'], ['admin', 'changed']])); assert.deepEqual([x.state, x.accounts.map((a) => a.account)], ['changed', ['root']]);
});

test('확정 — 검증의 상태는 물어본 계정의 로그인 결과에서 다시 계산한다', () => {
  const V1 = { verify: [{ account: 'root' }, { account: 'admin' }] }; const vr = (state, ...a) => ({ key: 'k', state, accounts: a.map(([account, login]) => ({ account, login, state: login === 'ok' ? 'changed' : 'check' })) });
  assert.equal(Out.settleVerify(V1, vr('changed', ['root', 'ok'], ['admin', 'ok'])).state, 'changed');
  assert.equal(Out.settleVerify(V1, vr('changed', ['root', 'ok'])).state, 'verify-pending', '답이 없는 계정이 있다');
  assert.equal(Out.settleVerify(V1, vr('changed', ['root', 'reject'], ['admin', 'ok'])).state, 'check', '회신의 상태 글자를 믿지 않는다');
  assert.equal(Out.settleVerify(V1, vr('changed')).state, 'verify-pending');
  assert.deepEqual(Out.settleVerify({ verify: [{ account: 'root' }] }, vr('changed', ['root', 'ok'], ['admin', 'ok'])).accounts.map((a) => a.account), ['root'], '묻지 않은 계정은 버린다');
});

/* ── 엣지가 지어낸 회신(전체 흐름) ── */

test('엣지의 앞뒤가 안 맞는 회신 — 서버를 ‘변경됨’ 으로 적지 않고, 새 값은 원장에 남으며, 검증이 확정한다', async () => {
  await reset();
  const fakes = {
    empty: () => ({ state: 'changed', accounts: [] }), failedInside: () => ({ state: 'changed', accounts: [{ account: 'root', state: 'failed' }] }),
    sentInside: () => ({ state: 'unreachable', reason: 'network', accounts: [], sentAccounts: ['root'] }), unknownWord: () => ({ state: 'CHANGED!', accounts: [] }),
  };
  for (const [name, make] of Object.entries(fakes)) {
    const t = lin(`forge-${name}`, { exec: 'edge:e1' }); const sv = put(t, rooted());
    const o = await mk(`forge-${name}`, [t], { accounts: ROOT_ONLY });
    const p = precheck(o.id); await edgeTurn('e1'); await p; await plan(o.id);
    const w = R.startWave(o.id, { by: 'alice' }); const s = await w;
    await edgeTurn('e1', (job) => ({ ok: true, results: job.args.targets.map((x) => ({ key: x.key, ms: 1, ...make() })) })); await s.done;
    assert.equal(st(o.id, t)[0], 'sent', name); assert.equal(led(t, 'root').phase, 'sent', `${name}: 보냄 표시를 거두지 않는다`); assert.ok(led(t, 'root').plan, `${name}: 새 값이 남는다`);
    // 실제로는 바뀌지 않은 서버 — 검증이 거부로 확정한다(변경됨이 되지 않는다)
    const v = R.startVerify(o.id); const vs = await v; await edgeTurn('e1'); await vs.done;
    assert.deepEqual(st(o.id, t), ['check', 'verify-reject'], name); assert.equal(sv.acc.root, C[0]);
  }
});

/* ── 결과를 모르는 서버 · 확인 필요 서버의 검증 ── */

test('확인 필요 서버도 다시 검증할 수 있다 — 시도 창 안에서는 넣지 않고(같은 값을 되풀이하지 않는다), 창이 지난 뒤 통과하면 ‘변경됨’ 이 된다', async () => {
  await reset();
  const a = lin('chk-a'); const sa = put(a, { ...rooted(), change: 'lost-same' });
  const o = await ready('chk', [a]); await wave(o.id);
  assert.equal(st(o.id, a)[0], 'check', `보내고 결과를 못 받음 → 새 값이 거부됨: ${st(o.id, a)}`);
  const n = sa.log.length;
  await assert.rejects(() => R.startVerify(o.id), (e) => e.status === 400 && /시도 창/.test(e.message)); assert.equal(sa.log.length, n, '창 안에서는 인증을 보내지 않는다');
  // 사람이 서버에서 새 값을 직접 넣어 맞췄다
  sa.acc.root = await val(a, 'root', 'plan');
  age(HOUR); const r = await verify(o.id); assert.equal(r.started, 1);
  assert.deepEqual(st(o.id, a), ['changed', '']); assert.deepEqual([led(a, 'root').phase, led(a, 'root').plan], ['verified', null]); assert.equal(await val(a, 'root'), sa.acc.root);
});

test('재검증에서 거부된 ‘확인 필요’ 서버 — 다시 검증하면 원장의 현재 값으로 실제 로그인해 본다(로그인 없이 ‘변경됨’ 으로 뒤집히지 않는다)', async () => {
  await reset();
  const a = lin('rechk-a'); const sa = put(a, rooted());
  const o = await ready('rechk', [a]); await wave(o.id); assert.equal(st(o.id, a)[0], 'changed');
  const now = sa.acc.root; sa.acc.root = 'Someone#Else-9'; await verify(o.id, { re: true });
  assert.deepEqual([st(o.id, a), await L.isStale(a.key, 'root')], [['check', 'verify-reject'], true]);
  // 창이 지나 다시 검증 — 여전히 다른 값이면 그대로 '확인 필요'
  age(HOUR); let n = sa.log.length; await verify(o.id); assert.ok(sa.log.length > n, '실제로 넣어 봤다'); assert.equal(st(o.id, a)[0], 'check');
  // 값을 되돌려 놓은 뒤에는 통과하고 거부 표지가 풀린다
  sa.acc.root = now; age(HOUR); n = sa.log.length; await verify(o.id); assert.ok(sa.log.length > n);
  assert.deepEqual([st(o.id, a), await L.isStale(a.key, 'root')], [['changed', ''], false]);
});

test('결과 모르는 서버의 검증 — 시도 창 안에 거부된 ‘확인 필요’ 만 빼고 그 수를 알린다', async () => {
  await reset();
  const a = lin('mix-a'); put(a, { ...rooted(), change: 'lost-same' }); const b = lin('mix-b'); const sb = put(b, rooted());
  const o = await ready('mix', [a, b]); await wave(o.id);
  db.run("UPDATE op_targets SET state = 'verify-pending' WHERE op_id = ? AND key = ?", o.id, b.key); void sb;
  const r = await verify(o.id); assert.deepEqual([r.started, r.waiting], [1, 1]); assert.equal(st(o.id, a)[0], 'check');
});

/* ── 닫힌 회차 ── */

test('닫은 회차의 검증 — 닫으며 거둔 계정이 있으면 ‘변경됨’ 이 아니라 일부만 바뀜이다(다음 회차가 이어받는다는 사유)', async () => {
  await reset();
  // root 를 보내고 결과를 모른다 → admin 은 보내지 않았다
  const a = lin('cls-a'); const sa = put(a, { acc: { root: C[0], admin: 'Old#Admin-1' }, change: (p) => (p.account === 'admin' ? 'ok' : 'lost') });
  const o = await ready('cls', [a], { accounts: WITH_ADMIN });
  // 로그인 계정(root)이 마지막이라 admin 이 먼저 바뀐다 — admin 을 '보내기 전' 으로 만들려면 admin 이 거절되게 한다
  sa.change = () => 'lost'; db.run("UPDATE op_targets SET state = 'sent', wave = 0 WHERE op_id = ? AND key = ?", o.id, a.key);
  await L.markSent(o.id, a.key, 'root'); sa.acc.root = await val(a, 'root', 'plan');
  assert.equal(led(a, 'admin').phase, 'planned');
  await R.closeOp(o.id); assert.equal(led(a, 'admin').plan, null, '닫으며 보내지 않은 예정 값을 거뒀다');
  await verify(o.id);
  assert.deepEqual(st(o.id, a), ['failed', 'partial-closed']); assert.equal(led(a, 'root').phase, 'verified');
});

test('사람이 ‘미변경’ 으로 정리한 계정 · 잠겨 건너뛴 계정 — 앞의 것은 남은 계정이고, 잠긴 계정은 아니다', async () => {
  await reset();
  const a = lin('drop-a'); const sa = put(a, { acc: { root: C[0], admin: 'Old#Admin-1' } });
  const o = await ready('drop', [a], { accounts: WITH_ADMIN });
  db.run("UPDATE op_targets SET state = 'sent', wave = 0 WHERE op_id = ? AND key = ?", o.id, a.key);
  await L.markSent(o.id, a.key, 'root'); await L.dropPlan(o.id, a.key, 'admin', 'manual-unchanged'); sa.acc.root = await val(a, 'root', 'plan');
  await verify(o.id); assert.deepEqual(st(o.id, a), ['failed', 'partial-left']);
  const b = lin('drop-b'); const sb = put(b, { acc: { root: C[0], admin: 'Old#Admin-1' } });
  const o2 = await ready('drop2', [b], { accounts: WITH_ADMIN });
  db.run("UPDATE op_targets SET state = 'sent', wave = 0 WHERE op_id = ? AND key = ?", o2.id, b.key);
  await L.markSent(o2.id, b.key, 'root'); await L.dropPlan(o2.id, b.key, 'admin', 'unchanged'); sb.acc.root = await val(b, 'root', 'plan');
  await verify(o2.id); assert.deepEqual(st(o2.id, b), ['changed', '']);
});

/* ── 보내기 전 값 기록 ── */

test('보내기 직전에 지금 통하는 값을 원장에 남긴다 — 결과를 못 받은 채 회차를 닫아도 서버에 있던 값이 사라지지 않는다(로컬 · 엣지)', async () => {
  await reset();
  // 로컬: 로그인은 후보 3번 · 결과를 받지 못함(실제로는 바뀌지 않음)
  const a = lin('keep-a'); put(a, { acc: { root: C[2] } });
  const o = await mk('keep', [a], { accounts: ROOT_ONLY }); await precheck(o.id); age(HOUR); await precheck(o.id); await plan(o.id);
  servers.get(a.ip).change = 'lost-same'; servers.get(a.ip).acc.root = C[2];
  await wave(o.id); assert.equal(st(o.id, a)[0], 'check'); assert.equal(await val(a, 'root'), C[2]);
  // 엣지: 회신이 없다
  const b = lin('keep-b', { exec: 'edge:e1' }); put(b, { acc: { root: C[1] } });
  const o2 = await mk('keep2', [b], { accounts: ROOT_ONLY }); const p = precheck(o2.id); await edgeTurn('e1'); await p; await plan(o2.id);
  assert.equal(led(b, 'root').cur, null, '보내기 전에는 비어 있다');
  const w = await R.startWave(o2.id, { by: 'alice' }); await edgeTurn('e1', () => ({ ok: false })); await w.done;
  assert.equal(st(o2.id, b)[0], 'sent'); assert.equal(await val(b, 'root'), C[1], '이전 값이 남았다'); assert.equal(led(b, 'root').phase, 'sent', '예정 · 단계는 그대로');
  await R.closeOp(o2.id); assert.equal(await val(b, 'root'), C[1]);
  // 나중에 검증되면 이전 값 칸으로 내려간다
  servers.get(b.ip).acc.root = await val(b, 'root', 'plan'); const v = await R.startVerify(o2.id); await edgeTurn('e1'); await v.done;
  assert.equal(st(o2.id, b)[0], 'changed'); assert.equal(await val(b, 'root', 'prev'), C[1]);
});

test('su 로 승격하는 서버 — 로그인 계정과 root 의 값을 둘 다 남긴다 · 보내지 않은 예정이 거둬지면 ‘변경됨’ 으로 세지 않는다', async () => {
  await reset();
  const a = lin('su-keep', { exec: 'edge:e1' }); put(a, { acc: { admin: C[0], root: C[1] }, noDirect: ['root'] });
  const o = await mk('su-keep', [a], { accounts: { linuxLogin: ['admin'] } }); const p = precheck(o.id); await edgeTurn('e1'); await p; await plan(o.id);
  const w = await R.startWave(o.id, { by: 'alice' }); await edgeTurn('e1', () => ({ ok: false })); await w.done;
  assert.deepEqual([await val(a, 'admin'), await val(a, 'root')], [C[0], C[1]]);
  await R.resolveUnchanged(o.id, a.key);
  for (const acc of ['admin', 'root']) { const r = led(a, acc); assert.deepEqual([r.plan, r.changed_at, r.verified_at], [null, null, null], acc); }
  const lv = (await V.surveyRows()).find((r) => r.key === a.key); assert.ok(lv);
});

/* ── 변경 단계에서 못 읽음 ── */

test('변경 단계에서 점검을 읽지 못한 서버는 ‘제외’ 가 아니라 ‘닿지 못함’ 이다 — 다시 대기로 돌릴 수 있다(로컬 · 옛 엣지의 답)', async () => {
  await reset();
  const a = lin('np-a'); const sa = put(a, rooted()); const o = await ready('np', [a]); sa.probeFail = true; await wave(o.id);
  assert.deepEqual(st(o.id, a), ['unreachable', 'internal']); assert.equal(led(a, 'root').phase, 'planned', '보내지 않았다');
  assert.deepEqual((await R.retryTargets(o.id, [a.key])).reset, 1);
  const b = lin('np-b', { exec: 'edge:e1' }); put(b, rooted()); const o2 = await mk('np2', [b], { accounts: ROOT_ONLY }); const p = precheck(o2.id); await edgeTurn('e1'); await p; await plan(o2.id);
  const w = await R.startWave(o2.id, { by: 'alice' }); await edgeTurn('e1', (job) => ({ ok: true, results: job.args.targets.map((x) => ({ key: x.key, state: 'excluded', reason: 'internal', attempts: [], ms: 1, survey: null, accounts: [] })) })); await w.done;
  assert.deepEqual(st(o2.id, b), ['unreachable', 'internal']);
  // 확정 사유의 제외는 그대로다
  const c = lin('np-c', { exec: 'edge:e1' }); put(c, rooted()); const o3 = await mk('np3', [c], { accounts: ROOT_ONLY }); const p3 = precheck(o3.id); await edgeTurn('e1'); await p3; await plan(o3.id);
  const w3 = await R.startWave(o3.id, { by: 'alice' }); await edgeTurn('e1', (job) => ({ ok: true, results: job.args.targets.map((x) => ({ key: x.key, state: 'excluded', reason: 'directory-account', attempts: [], ms: 1, survey: null, accounts: [] })) })); await w3.done;
  assert.deepEqual(st(o3.id, c), ['excluded', 'directory-account']);
});

test('사전 점검 때와 다른 계정으로 로그인되는 서버 — 앞서 새 값을 만든 로그인 계정도 함께 바꾼다(바뀐 척 남기지 않고 · 막힌 채 남기지 않는다)', async () => {
  await reset();
  const a = lin('lg-a'); const sa = put(a, { acc: { admin: C[0], root: C[0] } });
  const o = await mk('lg', [a], { accounts: { linuxLogin: ['admin', 'root'] } }); await precheck(o.id); await plan(o.id);
  assert.deepEqual(JSON.parse(B.row(o.id, a.key).accounts), ['root', 'admin']);
  sa.acc.admin = 'Changed#By-human1';                       // 점검 뒤 누가 admin 을 바꿨다 → 이번에는 root 로 들어간다
  await wave(o.id); assert.equal(st(o.id, a)[0], 'mismatch', '점검에서 통한 조합만 넣는다');
  await R.retryTargets(o.id, [a.key]); age(HOUR); await precheck(o.id); assert.equal(B.row(o.id, a.key).login_account, 'root'); await wave(o.id);
  assert.deepEqual(st(o.id, a), ['changed', '']); assert.deepEqual([led(a, 'admin').phase, led(a, 'root').phase], ['verified', 'verified']);
  assert.equal(sa.acc.admin, await val(a, 'admin')); assert.equal(sa.acc.root, await val(a, 'root'));
});

test('바꿀 계정 가리기(순수) — 로그인 후보였던 계정은 추가 계정으로, 고르지 않은 계정은 거둔다', () => {
  const w = (want, names, o = {}) => { const r = O.wantPlanned({ family: 'linux', want, _logins: ['admin', 'ops'], ...o }, names); return [r.extra, r.drop]; };
  assert.deepEqual(w({ root: true, login: true, extra: ['svc'] }, ['root', 'admin', 'svc']), [['svc', 'admin'], []]);
  assert.deepEqual(w({ root: true, login: false, extra: [] }, ['root', 'admin']), [[], ['admin']]);
  assert.deepEqual(w({ root: false, login: true, extra: [] }, ['root', 'ops', 'other']), [['ops'], ['root', 'other']]);
  assert.deepEqual(w({ login: false, extra: ['svc'] }, ['Administrator', 'SVC'], { family: 'windows', _logins: ['administrator'] }), [['svc'], ['Administrator']], 'Windows 는 대소문자를 가리지 않는다');
  assert.deepEqual(w({ extra: [] }, ['root'], { family: 'device' }), [[], []]);
});

/* ── 다음 단계 ── */

test('결과를 모르는 서버가 있어도 확인했다고 밝히면 다음 단계로 간다 — 밝히지 않으면 막고 그 수를 알린다 · 도는 중인 서버가 있으면 여전히 막는다', async () => {
  await reset({ waves: [50, 100] });
  const rows = ['a', 'b', 'c', 'd'].map((x) => lin(`nx-${x}`)); for (const t of rows) put(t, rooted());
  const o = await ready('nx', rows, { pilotCount: 1 }); const w0 = await wave(o.id); assert.equal(w0.started, 1);
  const first = db.get("SELECT key FROM op_targets WHERE op_id = ? AND wave = 0", o.id).key;
  db.run("UPDATE op_targets SET state = 'sent' WHERE op_id = ? AND key = ?", o.id, first);
  await assert.rejects(() => R.startWave(o.id, { by: 'alice' }), (e) => e.status === 409 && e.needAck === true && e.attention === 1 && /결과/.test(e.message));
  const w1 = await wave(o.id, { ackAttention: true }); assert.equal(w1.started, 1); assert.equal(st(o.id, first)[0], 'sent', '그 서버는 다시 바꾸지 않는다');
  // 앞의 앞 단계에 남은 '결과 모름' 도 센다
  await assert.rejects(() => R.startWave(o.id, { by: 'alice' }), (e) => e.needAck === true && e.attention === 1);
  db.run("UPDATE op_targets SET state = 'running' WHERE op_id = ? AND key = ?", o.id, first);
  await assert.rejects(() => R.startWave(o.id, { by: 'alice', ackAttention: true }), (e) => e.status === 409 && /끝나지 않았습니다/.test(e.message));
});

test('차단기로 멈춘 단계를 이어 할 때도 확인이 필요한 서버를 확인했다고 밝혀야 한다', async () => {
  await reset({ breaker: { consecutive: 2, sameReason: 5, minSample: 10, failPct: 30 }, batchSize: 2, concurrency: 1 });
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => lin(`br-${x}`)); for (const t of rows) put(t, { ...rooted(), change: 'policy' });
  const o = await ready('br', rows, { pilotCount: 5 }); await wave(o.id);
  assert.equal((await op(o.id)).status, 'paused'); const left = db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND wave >= 0 AND state = 'pending'", o.id).n; assert.ok(left > 0);
  await assert.rejects(() => R.startWave(o.id, { by: 'alice' }), (e) => e.status === 409 && e.needAck === true && e.attention === 2);
  for (const t of rows) servers.get(t.ip).change = 'ok';
  const r = await wave(o.id, { ackAttention: true }); assert.equal(r.started, left);
});

test('한 법인의 엣지가 죽어 아무것도 가져가지 않아도, 다른 법인을 골라 그 법인의 다음 단계로 간다 — 멈춰 있던 서버는 대기로 돌아가 그 법인을 고르면 다시 뽑힌다', async () => {
  await reset({ waves: [50, 100] });
  const A = ['a1', 'a2', 'a3', 'a4'].map((x) => lin(`de-${x}`, { corp: 'corpA', vcenterId: 'corpA' })); const Bs = ['b1', 'b2', 'b3', 'b4'].map((x) => lin(`de-${x}`, { corp: 'corpB', vcenterId: 'corpB' }));
  for (const t of [...A, ...Bs]) put(t, rooted());
  const o = await ready('de', [...A, ...Bs], { pilotCount: 2 }); await wave(o.id);
  const pilotOf = (rows) => rows.filter((t) => B.row(o.id, t.key).wave === 0);
  assert.deepEqual([pilotOf(A).length, pilotOf(Bs).length], [1, 1]);
  // 법인 A 의 시험 서버는 보낸 적이 없는 채로 멈췄다(엣지가 가져가지 않음)
  const stuck = pilotOf(A)[0]; db.run("UPDATE op_targets SET state = 'pending', sent_at = NULL, done_at = NULL WHERE op_id = ? AND key = ?", o.id, stuck.key);
  db.run("UPDATE ledger SET plan = cur, plan_op = ?, phase = 'planned', cur = prev, prev = NULL WHERE key = ?", o.id, stuck.key);
  const pvAll = await R.previewWave(o.id); assert.deepEqual([pvAll.resume, pvAll.rows.map((t) => t.key)], [true, [stuck.key]], '법인을 고르지 않으면 멈춘 서버부터 잇는다');
  const pvB = await R.previewWave(o.id, { corps: ['corpB'] });
  assert.deepEqual([pvB.resume, pvB.wave, pvB.rows.length, pvB.elsewhere], [false, 1, 1, 1], '법인 B 는 50% 단계(4대 중 2대 — 시험 1대를 빼고 1대)');
  assert.equal(B.row(o.id, stuck.key).wave, 0, '미리보기는 아무것도 바꾸지 않는다');
  const w = await wave(o.id, { corps: ['corpB'] }); assert.equal(w.started, 1);
  assert.deepEqual([B.row(o.id, stuck.key).wave, B.row(o.id, stuck.key).pilot, st(o.id, stuck)[0]], [-1, 0, 'pending']);
  assert.equal(Bs.filter((t) => st(o.id, t)[0] === 'changed').length, 2);
  // 법인 A 는 제 단계부터 다시 — 시험은 회차에 한 번(B 의 시험이 실제로 끝났다)이라 비율 단계다
  const pvA = await R.previewWave(o.id, { corps: ['corpA'] }); assert.deepEqual([pvA.wave, pvA.rows.length], [1, 2]);
});

test('시험에 넣기만 하고 한 대도 보내지 못했으면, 다른 법인도 시험부터다 — 보내지 않은 시험을 근거로 비율 단계로 건너뛰지 않는다', async () => {
  await reset({ waves: [50, 100] });
  const a = lin('np1-a', { corp: 'corpA', vcenterId: 'corpA' }); const Bs = ['b1', 'b2', 'b3'].map((x) => lin(`np1-${x}`, { corp: 'corpB', vcenterId: 'corpB' }));
  for (const t of [a, ...Bs]) put(t, rooted());
  const o = await ready('np1', [a, ...Bs], { pilotCount: 1 });
  db.run("UPDATE op_targets SET wave = 0, pilot = 1 WHERE op_id = ? AND key = ?", o.id, a.key); await O.setOp(o.id, { wave: 0, phase: 'wave', status: 'paused' });
  const pv = await R.previewWave(o.id, { corps: ['corpB'] }); assert.deepEqual([pv.wave, pv.rows.length], [0, 1]);
});

/* ── 로그인 정보 종합 ── */

test('로그인 정보 종합 — 잠깐 닿지 못한 점검이 앞서 알게 된 로그인 정보를 지우지 않는다 · 후보를 넣지 못한 서버를 ‘로그인 안 됨’ 으로 적지 않는다', async () => {
  await reset();
  const a = lin('sv-a'); const sa = put(a, rooted()); const o = await mk('sv', [a], { accounts: ROOT_ONLY }); await precheck(o.id);
  const one = async (k) => (await V.surveyRows()).find((r) => r.key === k.key);
  const before = await one(a); assert.deepEqual([before.login, before.cls], ['ok', 'root-direct']);
  sa.down = true; await precheck(o.id, { all: true }); const after = await one(a);
  assert.deepEqual([after.login, after.cls, after.ts], ['ok', 'root-direct', before.ts], '앞서 알게 된 줄이 그대로다');
  assert.deepEqual([B.pre(o.id, a)], [['unreachable', 'network']], '회차의 점검 결과는 사실대로 닿지 못함이다');
  // 처음부터 닿지 못한 서버는 '모름'
  const b = lin('sv-b'); put(b, { ...rooted(), down: true }); const o2 = await mk('sv2', [b], { accounts: ROOT_ONLY }); await precheck(o2.id);
  assert.deepEqual([(await one(b)).login, (await one(b)).cls], ['unreachable', 'unknown']);
  // 상한 때문에 하나도 넣지 못한 서버(거부는 앞 점검의 것) — 앞서 '로그인 안 됨' 이던 줄은 그대로, 새로 단정하지 않는다
  const c = lin('sv-c'); put(c, { acc: { root: 'None#of-these-1' } }); const o3 = await mk('sv3', [c], { accounts: ROOT_ONLY }); await precheck(o3.id); assert.equal((await one(c)).login, 'reject');
  db.run('DELETE FROM survey WHERE key = ?', c.key); await precheck(o3.id); const cc = await one(c); assert.notEqual(cc.cls, 'no-login', JSON.stringify([cc.login, cc.cls]));
});

void O; void win;

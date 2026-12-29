import './_isolateConfig.js';
/**
 * pwrotateHunt3123r.test.js — v3.141: 반증이 찾은 실행기(runner.js) 쪽 결함(B-1 ~ B-3 · C-1 · C-2 · C-5 · C-6 · C-8 · C-11 · C-12 · C-14 · C-17 · D-4 · D-5).
 *   ① 원장의 현재 값  ② 예정 값의 주인  ③ 담당 엣지 다시 맞춤  ④ 이전 값으로 거쳐 들어간 확인  ⑤ 거쳐 들어갈 값  ⑥ 시도의 차례 · 상한 · 시각
 *   ⑦ 같은 서버의 다른 통로  ⑧ 점검 차단기의 말  ⑨ 재검증의 예약과 고르기  ⑩ 닫기의 까닭
 * 가짜 통로 · 가짜 엣지만 쓴다(`_pwBox.js` · 데이터 소스 live).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwhunt3123r', { source: 'live' });
const { O, R, X, E, L, St, db, C, HOUR, lin, put, reset, mk, row, st, pre, led, val, age, precheck, plan, wave, verify, op, edgeTurn } = B;
const { REASONS } = await import('../src/pwrotate/classify.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const code = (want, status = 409) => (e) => { assert.deepEqual([e.status, e.code], [status, want], e.message); return true; };
const ROOT = { accounts: { linuxLogin: ['root'] } };                         // root 로 바로 들어가 root 를 바꾼다
const BOTH = { accounts: { linuxLogin: ['ops'] } };                          // ops 로 들어가 su — root 와 ops 를 바꾼다
const VIA = { accounts: { linuxLogin: ['ops'], loginSelf: false } };         // ops 로 들어가 su — root 만 바꾼다
const two = (o = {}) => ({ acc: { root: C[0], ops: C[0] }, ...o });
const ready = async (name, rows, extra = ROOT) => { const o = await mk(name, rows, extra); await precheck(o.id); await plan(o.id); return o.id; };
const hist = (key, account) => db.all('SELECT event FROM ledger_hist WHERE key = ? AND account = ? ORDER BY id', key?.key || key, account).map((r) => r.event);
const holds = (key) => db.all('SELECT account, kind, ts FROM attempt_holds WHERE key = ? ORDER BY id', key?.key || key);
const attempts = (key) => db.all('SELECT account, result FROM attempts WHERE key = ? ORDER BY id', key?.key || key).map((r) => `${r.account}:${r.result}`);
/** 지금의 담당을 정하는 함수(시험용) — where: 대상 → { exec } | { reason } | null */
const owner = (where) => R._setExecNowForTest(async () => where);
/** 엣지가 실제로 돌고 회신이 사라진 묶음 — 서버에는 `apply` 가 한 일만 남는다 */
const lost = (agent, apply = () => {}) => edgeTurn(agent, async () => { await apply(); return undefined; }, { lose: true });
const drive = async (r, agents, make = null) => { for (let i = 0; i < 60; i += 1) { if (await Promise.race([r.done.then(() => true), Promise.any(agents.map((a) => edgeTurn(a, make, { tries: 30 }))).then(() => false, () => false)])) return; } throw new Error('끝나지 않음(시험)'); };
const PLACE = '같은 서버로 보이는 다른 통로(';

/* ═══ ① 원장의 현재 값은 로그인에 성공한 값이다 ═══ */

test('① 점검 때 통하던 값이 변경 때는 거부되면 원장의 현재 값을 덮지 않는다 — 그 값은 이력에만 남고, 실제로 들어간 값만 현재 값이 된다', async () => {
  await reset(); const a = lin('r-cur'); const sv = put(a, { acc: { root: C[0] } });
  const first = await ready('현재 값 1', [a]); await wave(first); await R.closeOp(first); const V1 = await val(a, 'root'); assert.equal(sv.acc.root, V1);
  // 스냅샷으로 되돌아가 옛 값(C1)이 통하는 때에 점검하고, 변경 직전에 다시 V1 로 돌아왔다
  sv.acc.root = C[0]; const id = await ready('현재 값 2', [a]); assert.equal(await val(a, 'root'), V1, '점검은 현재 값을 건드리지 않는다'); sv.acc.root = V1; db.run('UPDATE op_targets SET pre_at = pre_at - 5000 WHERE op_id = ?', id);
  await wave(id); assert.deepEqual(st(id, a), ['mismatch', 'auth-reject']); assert.equal(await val(a, 'root'), V1, '서버의 값은 원장에 있던 그 값이다'); assert.equal(hist(a, 'root').filter((x) => x === 'known').length, 1, '점검에서 통한 값은 이력에 남긴다'); assert.equal(db.get("SELECT ts FROM ledger_hist WHERE key = ? AND event = 'known'", a.key).ts, row(id, a).pre_at, '그 값이 통한 때는 점검한 때다(보낸 때가 아니다)'); assert.equal(hist(a, 'root').includes('cur-replaced'), false);
  // 그 값으로 실제로 들어갔으면(새 값은 정책이 거절) 그 값이 지금 서버의 값이다 — 밀려난 값은 이력에
  age(HOUR); sv.acc.root = C[0]; await R.retryTargets(id, [a.key]); await precheck(id); assert.deepEqual(pre(id, a), ['pending', '']); sv.change = 'policy';
  await wave(id, { ackAttention: true }); assert.deepEqual(st(id, a), ['failed', 'policy-reject']); assert.equal(await val(a, 'root'), C[0]); assert.equal(hist(a, 'root').filter((x) => x === 'cur-replaced').length, 1);
});

test('① 점검 뒤에 거부된 값은 ‘지금 통하는 값’ 으로 남기지 않는다 — 그 뒤 실제로 통한 값만 이전 값이 된다', async () => {
  await reset(); const a = lin('r-since'); const sv = put(a, two()); const id = await ready('점검 뒤 거부', [a], BOTH); const { rfp } = JSON.parse(row(id, a).combo); assert.ok(rfp);
  await L.recordAttempts(id, [{ key: a.key, account: 'su:root', fp: rfp, result: 'reject' }]); sv.acc.root = C[1];   // 그 사이 root 값이 바뀌었고, 다른 접속이 그것을 알아냈다
  await wave(id); assert.deepEqual([st(id, a), await val(a, 'root', 'prev'), hist(a, 'root').filter((x) => x === 'known' || x === 'cur-replaced')], [['changed', ''], C[1], []]);
});

/* ═══ ② 예정 값의 주인 ═══ */

test('② 보내기 직전에 예정 값이 원장에서 사라졌으면 보내지 않는다 — 서버에 들어간 값이 포탈에 없는 일을 만들지 않는다', async () => {
  await reset(); const a = lin('r-gone'); const b = lin('r-stay'); const sa = put(a, { acc: { root: C[0] } }); const sb = put(b, { acc: { root: C[0] } }); const id = await ready('사라진 예정', [a, b]);
  Object.defineProperty(sa, 'probe', { get() { db.run("UPDATE ledger SET plan = NULL, plan_op = NULL, phase = 'none' WHERE key = ? AND account = 'root'", a.key); return {}; } });   // 로그인한 뒤, 보내기 전에
  await wave(id); assert.deepEqual([st(id, a), sa.changed, sa.acc.root], [['failed', 'plan-missing'], undefined, C[0]]); assert.equal(row(id, a).sent_at, null, '보낸 적이 없다');
  assert.deepEqual([st(id, b), sb.acc.root === await val(b, 'root')], [['changed', ''], true]);
});

test('② 변경 단계에서 놓아준 서버를 다른 회차가 가져갔으면 앞 회차는 되찾지 못한다 — 어느 회차가 잡았는지 말하고, 돌릴 수 있는 것은 돌린다 · 그 회차가 끝나면 이어 간다', async () => {
  await reset(); const [a, b] = [lin('r-mix-a'), lin('r-mix-b')]; const sa = put(a, { acc: { root: C[0] } }); const sb = put(b, { acc: { root: C[0] } }); const one = await ready('섞인 · 하나', [a, b]);
  sa.dir = ['root']; sb.down = true; await wave(one); assert.deepEqual([st(one, a)[0], st(one, b)[0], sa.changed], ['excluded', 'unreachable', undefined]); sa.dir = null; sb.down = false;
  const other = await mk('섞인 · 둘', [a], ROOT); assert.equal(st(other.id, a)[0], 'pending'); await precheck(other.id); await plan(other.id); assert.equal(led(a, 'root').plan_op, other.id);
  assert.deepEqual(await R.retryTargets(one, [a.key, b.key, 'vm:none']), { reset: 1, skipped: 1, renew: 0, held: 1 }); assert.deepEqual([st(one, a)[0], st(one, b)[0]], ['excluded', 'pending']);
  // 메모는 한 줄이다(되풀이해도 늘지 않는다)
  for (let i = 0; i < 2; i += 1) await assert.rejects(R.retryTargets(one, [a.key]), (e) => { code('in-other-op')(e); assert.match(e.message, /^고른 서버 1대는 다른 회차\(섞인 · 둘\)가 잡고 있습니다 — /); return true; });
  assert.equal(row(one, a).detail, '다시 대기로 돌리지 못함(다른 회차 섞인 둘 가 잡고 있음)');
  await wave(other.id); assert.equal(st(other.id, a)[0], 'changed'); const V = await val(a, 'root'); assert.equal(sa.acc.root, V); await assert.rejects(R.retryTargets(one, [a.key]), code('in-other-op'), '끝났어도 열린 회차다');
  await R.closeOp(other.id); assert.deepEqual(await R.retryTargets(one, [a.key]), { reset: 1, skipped: 0, renew: 0, held: 0, recheck: 1 }); assert.deepEqual([st(one, a), row(one, a).pre_state, row(one, a).detail], [['pending', ''], null, null], '앞서 적은 사정은 남지 않는다');
  // 앞 회차가 만든 예정 값은 밀려났다 — 새 값을 다시 만들고, 지금 값(V)으로 들어가 바꾼다
  await precheck(one, { keys: [a.key] }); assert.equal((await plan(one)).values, 1); await wave(one); assert.deepEqual([st(one, a)[0], st(one, b)[0], sa.acc.root === await val(a, 'root'), await val(a, 'root', 'prev')], ['changed', 'changed', true, V]);
});

test('② 두 열린 회차가 이미 같은 서버를 잡은 자료(옛 판) — 뒤 회차는 앞 회차의 예정 값을 덮지 않고 그 서버를 뺀다 · 앞 회차가 닫히면 다시 대기로 돌려 이어 간다', async () => {
  await reset(); const [a, c] = [lin('r-own-a'), lin('r-own-c')]; const sa = put(a, { acc: { root: C[0] } }); put(c, { acc: { root: C[0] } });
  const one = await ready('주인 하나', [a]); const hold = (v) => db.run('UPDATE op_targets SET state = ? WHERE op_id = ? AND key = ?', v, one, a.key); hold('excluded'); const late = await mk('주인 둘', [a, c], ROOT); await precheck(late.id); hold('pending');
  const p = await plan(late.id); assert.deepEqual([p.servers, p.excluded, st(late.id, a), row(late.id, a).detail], [1, 1, ['excluded', 'in-other-op'], O.plannedMemo('주인 하나')]); assert.equal(led(a, 'root').plan_op, one);
  await assert.rejects(R.retryTargets(late.id, [a.key]), code('in-other-op')); assert.equal(row(late.id, a).detail, `다시 대기로 돌리지 못함(다른 회차 주인 하나 가 잡고 있음) · ${O.plannedMemo('주인 하나')}`);
  await R.closeOp(one); await R.retryTargets(late.id, [a.key]); assert.deepEqual([st(late.id, a), row(late.id, a).pre_state, row(late.id, a).detail], [['pending', ''], null, null]);
  await precheck(late.id); assert.equal((await plan(late.id)).values, 1); await wave(late.id); assert.deepEqual([st(late.id, a)[0], st(late.id, c)[0], sa.acc.root === await val(a, 'root')], ['changed', 'changed', true]);
});

test('② 고른 서버를 모두 다른 회차가 잡고 있으면 그 수를 답한다 — ‘바꿀 계정이 없다’ 고 하지 않는다', async () => {
  await reset(); const rows = [lin('r-all-a'), lin('r-all-b')]; rows.forEach((t) => put(t, { acc: { root: C[0] } })); const one = await ready('전부 · 하나', rows); const hold = (v) => { for (const t of rows) db.run('UPDATE op_targets SET state = ? WHERE op_id = ? AND key = ?', v, one, t.key); };
  hold('excluded'); const late = await mk('전부 · 둘', rows, ROOT); await precheck(late.id); hold('pending'); const before = rows.map((t) => led(t, 'root').plan);
  assert.deepEqual(await plan(late.id), { ok: true, servers: 0, values: 0, lengths: { min: 0, max: 0 }, excluded: 2, sameValue: 0, skipped: 0, uncompared: 0 }); assert.deepEqual(rows.map((t) => st(late.id, t)), rows.map(() => ['excluded', 'in-other-op'])); assert.deepEqual(rows.map((t) => led(t, 'root').plan), before, '앞 회차의 예정 값은 그대로다');
  await assert.rejects(plan(late.id), (e) => e.status === 400 && /새 값을 만들 서버가 없습니다/.test(e.message)); await assert.rejects(wave(late.id), (e) => e.status === 409 && /새 값을 먼저/.test(e.message));
});

/* ═══ ③ 시작할 때 담당 엣지를 다시 맞춘다 ═══ */

test('③ 회차를 만든 뒤 담당 엣지가 바뀌었으면 점검 · 변경 · 검증이 모두 지금 담당에게 간다 — 바뀐 수를 회차 메모에 적고, 옛 엣지에는 아무것도 주지 않는다', async () => {
  await reset(); const rows = ['a', 'b', 'c'].map((x) => lin(`r-mv-${x}`, { exec: 'edge:old' })); rows.forEach((t) => put(t, { acc: { root: C[0] } })); const o = await mk('담당 바뀜', rows, ROOT); const [a, b, c] = rows;
  owner((t) => (t.key === c.key ? null : { exec: 'edge:new1' }));   // c 는 새로 안 것이 없다 — 적힌 곳 그대로
  let r = await R.startPrecheck(o.id); assert.deepEqual(rows.map((t) => row(o.id, t).exec), ['edge:new1', 'edge:new1', 'edge:old']); await Promise.all([edgeTurn('new1'), edgeTurn('old')]).then(([x, y]) => { assert.deepEqual([x.targets.map((t) => t.key), y.targets.map((t) => t.key)], [[a.key, b.key], [c.key]]); }); await r.done;
  assert.match((await op(o.id)).note, /담당이 바뀐 서버 2대는 지금 담당\(엣지 new1\)에서 실행합니다/); await plan(o.id);
  owner((t) => (t.key === a.key ? { exec: 'local' } : { exec: 'edge:new1' })); r = await R.startWave(o.id, { by: 'alice' }); assert.deepEqual([r.started, r.outside], [3, 0]); const turn = await edgeTurn('new1', async () => undefined, { lose: true }).catch((e) => e); await r.done;
  assert.deepEqual([row(o.id, a).exec, st(o.id, a)[0]], ['local', 'changed']); assert.deepEqual(turn.targets.map((t) => t.key).sort(), [b.key, c.key].sort(), 'c 도 지금 담당으로'); assert.match((await op(o.id)).note, /담당이 바뀐 서버 2대는 지금 담당\(중앙, 엣지 new1\)에서 실행합니다/);
  assert.deepEqual([st(o.id, b)[0], st(o.id, c)[0]], ['sent', 'sent']); owner(() => ({ exec: 'edge:new2' })); r = await R.startVerify(o.id); assert.deepEqual([r.started, row(o.id, b).exec], [2, 'edge:new2']); await edgeTurn('new2'); await r.done; assert.equal(E.pendingView().length, 0);
});

test('③ 어디서 실행할지 정할 수 없는 서버에는 보내지 않는다 — 점검은 닿지 못함 · 변경은 단계에서 빼 대기로 · 검증은 결과 모름 그대로, 까닭은 메모에', async () => {
  await reset({ waves: [50, 100] }); const rows = ['a', 'b', 'c', 'd'].map((x) => lin(`r-st-${x}`)); const sv = rows.map((t) => put(t, { acc: { root: C[0] } })); const [a, b] = rows; const why = REASONS['exec-unverified'].split(' — ')[0]; assert.ok(why);
  const o = await mk('담당 모름', rows, { ...ROOT, pilotCount: 2 }); owner((t) => (t.key === a.key ? { reason: 'exec-unverified' } : null));
  await precheck(o.id); assert.deepEqual([pre(o.id, a), sv[0].log, pre(o.id, b)[0]], [['unreachable', 'exec-unverified'], undefined, 'pending']); assert.ok((await op(o.id)).note.includes(`실행할 곳을 정할 수 없는 서버 1대에는 보내지 않았습니다(${why})`));
  owner(() => null); await precheck(o.id); assert.equal(pre(o.id, a)[0], 'pending', '까닭을 고치고 다시 점검하면 된다'); await plan(o.id);
  // 변경: 시험 2대 가운데 1대 — 단계에서 빠져 '시험했다' 로 세지 않는다. 아무것도 보내지 않았으므로 대기 그대로다(까닭이 풀리면 다시 고르지 않아도 든다)
  owner((t) => (t.key === b.key ? null : { reason: 'exec-unverified' })); const r = await wave(o.id); assert.deepEqual([r.started, r.stuck], [1, 1]); const ra = row(o.id, a); assert.deepEqual([st(o.id, a), ra.wave, ra.pilot, ra.approved, ra.sent_at, ra.done_at, sv[0].changed], [['pending', 'exec-unverified'], -1, 0, null, null, null, undefined]); assert.equal(st(o.id, b)[0], 'changed'); assert.ok(led(a, 'root').plan, '새 값은 그대로 둔다');
  // 이번에 들어갈 서버를 하나도 정할 수 없으면 시작하지 않는다(확인 · 승인을 묻기 전에)
  owner(() => ({ reason: 'exec-unverified' })); await assert.rejects(R.startWave(o.id, { by: 'alice' }), (e) => { code('no-exec')(e); assert.equal(e.message, `이번에 들어가는 서버를 모두 지금 보낼 수 없어 시작하지 않았습니다: ${REASONS['exec-unverified']}`); return true; });
  assert.deepEqual([(await op(o.id)).status, rows.slice(2).map((t) => [st(o.id, t)[0], row(o.id, t).wave])], ['idle', [['pending', -1], ['pending', -1]]]);
  owner(() => null); for (let i = 0; i < 2; i += 1) await wave(o.id); assert.deepEqual(rows.map((t) => st(o.id, t)), Array(4).fill(['changed', '']), '까닭이 풀리면 ‘다시 대기로’ 없이 끝까지 간다');
});

test('③ 결과를 모르는 서버의 담당을 정할 수 없으면 상태를 그대로 두고 그 까닭을 사유 칸에 적는다(다음 검증이 앞 사유를 되돌린다), 재검증이면 확인하지 못한 까닭을 메모에 적는다 · 등록부를 못 읽으면 아무것도 시작하지 않는다', async () => {
  await reset(); const [a, b] = [lin('r-vf-a'), lin('r-vf-b')]; const sa = put(a, { acc: { root: C[0] } }); const sb = put(b, { acc: { root: C[0] } }); const id = await ready('담당 모름 검증', [a, b]); sa.change = () => { sa.down = true; return 'lost'; }; await wave(id); const was = st(id, a); assert.equal(was[0], 'sent'); sa.down = false;
  owner((t) => (t.key === a.key ? { reason: 'exec-unverified' } : null)); const n = sa.log.length; for (let i = 0; i < 2; i += 1) { await verify(id); assert.deepEqual([st(id, a), row(id, a).reason_prev, sa.log.length], [['sent', 'exec-unverified'], was[1], n]); } assert.match((await op(id)).note, /실행할 곳을 정할 수 없는 서버 1대에는 보내지 않았습니다/);
  owner(() => null); sa.down = true; await verify(id); assert.deepEqual([st(id, a), row(id, a).reason_prev], [was, null], '갈 곳을 알게 된 검증이 앞 사유를 되돌린다'); sa.down = false;
  owner((t) => (t.key === b.key ? { reason: 'exec-unverified' } : null)); await verify(id); assert.equal(st(id, a)[0], 'changed'); const m = sb.log.length; await verify(id, { re: true }); assert.deepEqual([st(id, b)[0], sb.log.length], ['changed', m]); assert.match(row(id, b).detail, /^재검증하지 못함\(실행할 엣지를 정할 수 없음\) \d{4}-\d\d-\d\dT\d\d:\d\dZ$/); assert.match(row(id, a).detail, /^재검증 통과 /);
  R._setExecNowForTest(async () => { throw Object.assign(new Error('등록부를 읽지 못했습니다'), { status: 503, code: 'registry-unreadable' }); });
  for (const go of [() => R.startVerify(id, { re: true }), () => R.startPrecheck(id, { all: true })]) await assert.rejects(go(), (e) => e.status === 503 || e.status === 400); assert.equal((await op(id)).status, 'idle');
});

/* ═══ ④ 새 값은 거부되고 이전 값으로 들어가지는 로그인 계정 ═══ */

test('④ 로그인 계정에는 새 값이 들어가지 않은 채 끊긴 서버 — 이전 값으로 거쳐 들어가 root 를 확인하고, 그 계정은 ‘바뀌지 않음’ 으로 결론낸다(열린 회차는 그 계정만 다시 바꾼다 · 닫힌 회차는 예정 값을 거둔다)', async () => {
  for (const closed of [false, true]) {
    await reset(); const a = lin(`r-int-${closed}`, { exec: 'edge:e4' }); const sv = put(a, two()); const { id } = await mk(`이전 값 ${closed}`, [a], BOTH); { const r = await R.startPrecheck(id); await edgeTurn('e4'); await r.done; } await plan(id);
    { const r = await R.startWave(id, { by: 'alice' }); await lost('e4', async () => { sv.acc.root = await val(a, 'root', 'plan'); }); await r.done; } assert.deepEqual(st(id, a), ['sent', 'edge-unknown']); if (closed) await R.closeOp(id);
    const look = async () => { const n = sv.log.length; const r = await R.startVerify(id); await edgeTurn('e4'); await r.done; return sv.log.slice(n); };
    assert.deepEqual([await look(), st(id, a)], [['guest:ops/?'], ['check', 'verify-reject']], '새 값부터 — 거부됐다'); assert.equal(led(a, 'ops').phase, 'check');
    // 같은 시도 창 안에서 다시 — 거부된 새 값은 또 넣지 않고 이전 값으로 들어가 root 를 확인한다
    assert.deepEqual([await look(), st(id, a)], [['guest:ops/1', 'guest:su root/?'], ['failed', closed ? 'partial-closed' : 'partial-left']]); assert.equal(await val(a, 'root'), sv.acc.root); assert.equal(await val(a, 'ops'), C[0]);
    assert.deepEqual(JSON.parse(row(id, a).accounts), [{ account: 'root', state: 'changed', reason: '' }, { account: 'ops', state: 'pending', reason: '' }]); assert.equal(hist(a, 'ops').filter((x) => x === 'not-changed').length, 1); assert.equal(attempts(a).filter((x) => x === 'ops:reject').length, 1, '거부는 실제로 넣은 한 번뿐이다');
    if (closed) { assert.deepEqual([led(a, 'ops').plan, led(a, 'ops').plan_op, hist(a, 'ops').at(-1)], [null, null, 'closed'], '닫힌 회차에 예정 값을 남기지 않는다'); assert.equal((await L.listDropped(a.key, 'ops')).length, 1, '보낸 적이 있는 값은 이력에서 열 수 있다'); continue; }
    assert.equal(led(a, 'ops').phase, 'planned'); await R.retryTargets(id, [a.key]); { const r = await R.startWave(id, { by: 'alice', ackAttention: true }); await edgeTurn('e4'); await r.done; }
    assert.deepEqual([st(id, a), sv.changed, sv.acc.ops === await val(a, 'ops'), await val(a, 'ops', 'prev')], [['changed', ''], ['ops'], true, C[0]]);
  }
});

test('④ 이전 값도 통하지 않으면 확인 필요에 머물고, 창 안에서는 같은 값을 다시 넣지 않는다 — 새 값이 맞으면 그 길로 끝난다', async () => {
  await reset(); const [a, b] = ['a', 'b'].map((x) => lin(`r-both-${x}`, { exec: 'edge:e5' })); const [sa, sb] = [a, b].map((t) => put(t, two())); const { id } = await mk('둘 다 거부', [a, b], BOTH); { const r = await R.startPrecheck(id); await edgeTurn('e5'); await r.done; } await plan(id);
  { const r = await R.startWave(id, { by: 'alice' }); await lost('e5', async () => { sb.acc.root = await val(b, 'root', 'plan'); sb.acc.ops = await val(b, 'ops', 'plan'); sa.acc.ops = 'By-Hand-0001!'; }); await r.done; }
  const look = async () => { const n = [sa.log.length, sb.log.length]; const r = await R.startVerify(id); await edgeTurn('e5'); await r.done; return [sa.log.slice(n[0]), sb.log.slice(n[1])]; };
  const [x, y] = await look(); assert.deepEqual([x, st(id, a)[0]], [['guest:ops/?'], 'check']); assert.deepEqual([y.slice(0, 2), st(id, b)], [['guest:ops/?', 'guest:su root/?'], ['changed', '']]);
  assert.deepEqual([(await look())[0], st(id, a)[0]], [['guest:ops/1'], 'check'], '이전 값 한 번'); assert.equal(led(a, 'ops').phase, 'check', '바뀌지 않았다고 하지 않는다 — 들어가 본 적이 없다');
  await assert.rejects(R.startVerify(id), (e) => { assert.deepEqual([e.status, e.waiting, e.moving], [400, 1, 0]); assert.match(e.message, /^서버 1대는 방금 로그인이 거부됐거나 답을 받지 못했습니다/); return true; });
});

test('④ 거쳐 들어갈 값의 차례 — 창이 지난 뒤에도 거부된 새 값을 또 넣지 않고, 낡은 원장 값보다 이 서버에서 통했던 값이 먼저다 · 들어간 값이 원장의 현재 값이 된다', async () => {
  for (const wait of [false, true]) {
    await reset(); const a = lin(`r-stale-${wait}`, { exec: 'edge:e8' }); const sv = put(a, two()); const turn = async (r) => { await edgeTurn('e8'); await r.done; };
    const run = async (name) => { const { id } = await mk(name, [a], BOTH); await turn(await R.startPrecheck(id)); await plan(id); return id; };
    const one = await run(`낡은 값 1 ${wait}`); await turn(await R.startWave(one, { by: 'alice' })); await R.closeOp(one); const V = await val(a, 'ops'); assert.equal(sv.acc.ops, V);
    // 사람이 ops 를 옛 값으로 되돌렸다 → 새 회차의 점검이 원장 값(V)의 거부로 그 사실을 안다(낡음 표지). 그 거부 기록은 보존 기간이 지나 지워졌다고 본다
    sv.acc.ops = C[0]; const id = await run(`낡은 값 2 ${wait}`); assert.deepEqual([JSON.parse(row(id, a).combo).a, await L.isStale(a.key, 'ops')], ['ops', true]); db.run("DELETE FROM attempts WHERE key = ? AND result = 'reject'", a.key);
    { const r = await R.startWave(id, { by: 'alice' }); await lost('e8', async () => { sv.acc.root = await val(a, 'root', 'plan'); }); await r.done; } assert.deepEqual([st(id, a)[0], await val(a, 'ops')], ['sent', V], '결과를 받지 못했다 — 원장의 현재 값은 아직 낡은 값이다');
    const look = async () => { const n = sv.log.length; await turn(await R.startVerify(id)); return sv.log.slice(n); };
    assert.deepEqual([await look(), st(id, a)[0]], [['guest:ops/?'], 'check']); if (wait) age(HOUR);
    assert.deepEqual([await look(), st(id, a)], [['guest:ops/1', 'guest:su root/?'], ['failed', 'partial-left']]); assert.deepEqual([await val(a, 'ops'), await val(a, 'root')], [C[0], sv.acc.root], '실제로 들어간 값이 지금 서버의 값이다'); assert.equal(hist(a, 'ops').filter((x) => x === 'cur-replaced').length, 1, '밀려난 값은 이력에');
  }
});

/* ═══ ⑤ 거쳐 들어갈 값 ═══ */

test('⑤ 이 회차가 바꾸지 않는 로그인 계정 — 그 서버의 로컬 계정이면 통한 값을 원장에 남겨 닫은 뒤에도 거쳐 들어간다 · 디렉터리 계정이면 남기지 않고, 닫은 뒤에는 로그인해 보지 않는다', async () => {
  for (const dir of [false, true]) {
    await reset(); const a = lin(`r-nv-${dir}`); const sv = put(a, two(dir ? { dir: ['ops'] } : {})); const id = await ready(`거쳐 갈 값 ${dir}`, [a], VIA); sv.change = () => { sv.down = sv.suBroken = true; return 'lost'; }; await wave(id); const why = st(id, a)[1]; assert.equal(st(id, a)[0], 'sent'); sv.down = sv.suBroken = false;
    if (dir) assert.equal(led(a, 'ops'), undefined, '여러 서버가 나눠 쓰는 비밀번호를 서버마다 모으지 않는다');
    else { const l = led(a, 'ops'); assert.deepEqual([await val(a, 'ops'), l.phase, l.plan, l.name, l.ip, l.corp, l.kind], [C[0], 'none', null, a.name, a.ip, a.corp, a.kind]); }
    await R.closeOp(id); assert.equal(db.get('SELECT COUNT(*) AS n FROM op_cands WHERE op_id = ?', id).n, 0); const n = sv.log.length; await verify(id);
    if (!dir) { assert.deepEqual([sv.log.slice(n), st(id, a)], [['guest:ops/1', 'guest:su root/?'], ['changed', '']]); await verify(id, { re: true }); assert.match(row(id, a).detail, /^재검증 통과 /); continue; }
    assert.deepEqual([sv.log.length, st(id, a), row(id, a).reason_prev, attempts(a).filter((x) => x.startsWith('root')).length], [n, ['sent', 'no-via'], why, 0]); await verify(id); assert.deepEqual([st(id, a), row(id, a).reason_prev], [['sent', 'no-via'], why], '되풀이해도 원래 사유를 잃지 않는다');
    // 거쳐 갈 값을 알게 되면(다른 회차가 그 계정의 값을 원장에 남김) 사유가 풀린다
    db.run("INSERT INTO ledger (key, account, name, ip, corp, kind, cur, phase, updated_at) VALUES (?, 'ops', 'x', '', 'vc1', 'vm-linux', (SELECT cur FROM ledger WHERE account = 'ops' AND key = 'vm:vc1:r-nv-false'), 'none', 1)", a.key);
    sv.down = true; await verify(id); assert.deepEqual([st(id, a), row(id, a).reason_prev], [['sent', why], null]); sv.down = false; await verify(id); assert.deepEqual(st(id, a), ['changed', '']);
  }
});

test('⑤ 열린 회차는 디렉터리 계정이어도 후보로 거쳐 들어간다 · 닫은 회차의 재검증은 ‘몰라서 보내지 않음’ 을 적는다', async () => {
  await reset(); const a = lin('r-dir'); const sv = put(a, two({ dir: ['ops'] })); const id = await ready('디렉터리 로그인', [a], VIA); await wave(id); assert.equal(st(id, a)[0], 'changed'); let n = sv.log.length;
  await verify(id, { re: true }); assert.deepEqual(sv.log.slice(n), ['guest:ops/1', 'guest:su root/?']); assert.match(row(id, a).detail, /^재검증 통과 /);
  await R.closeOp(id); n = sv.log.length; await verify(id, { re: true }); assert.equal(sv.log.length, n); assert.match(row(id, a).detail, /^재검증 확인 안 됨\(root\) — 거쳐 들어갈 로그인 계정의 비밀번호를 몰라 보내지 않았습니다/); assert.equal(st(id, a)[0], 'changed');
});

test('⑤ 닫은 회차의 재검증은 지금 원장의 값으로만 거쳐 들어간다 — 그 값이 거부돼도 이 회차가 쓰던 옛 값을 꺼내 넣지 않는다', async () => {
  await reset(); const a = lin('r-re-old'); const sv = put(a, two()); const go = async (name, extra) => { const id = await ready(name, [a], extra); await wave(id); await R.closeOp(id); assert.equal(st(id, a)[0], 'changed'); return id; };
  await go('옛 값 1', BOTH); sv.acc.ops = C[0]; const id = await go('옛 값 2', VIA); assert.deepEqual([hist(a, 'ops').includes('known'), await val(a, 'ops')], [true, C[0]]);   // 이 회차는 옛 값(C1)으로 들어가 root 만 바꿨다
  await go('옛 값 3', BOTH); sv.acc.ops = 'By-Hand-0002!'; age(HOUR);   // 뒤의 회차가 ops 를 바꿨고, 그 뒤 사람이 또 바꿨다
  let n = sv.log.length; await verify(id, { re: true }); assert.deepEqual([sv.log.slice(n), st(id, a)[0]], [['guest:ops/?'], 'changed']); n = sv.log.length; await verify(id, { re: true }); assert.deepEqual([sv.log.length, st(id, a)[0]], [n, 'changed']); assert.match(row(id, a).detail, /^재검증 확인 안 됨\(root\) — 로그인할 계정이나 앞 계정에서 멈춰 보내지 않았습니다/);
});

test('⑤ 원장의 현재 값이 낡은 서버 — 보내기 직전에 이력에 남긴 값으로, 회차를 닫아 후보를 지운 뒤에도 거쳐 들어간다', async () => {
  await reset(); const a = lin('r-known', { exec: 'edge:e10' }); const sv = put(a, two()); const turn = async (r) => { await edgeTurn('e10'); await r.done; }; const make = async (name, extra) => { const { id } = await mk(name, [a], extra); await turn(await R.startPrecheck(id)); await plan(id); return id; };
  const one = await make('이력 값 1', BOTH); await turn(await R.startWave(one, { by: 'alice' })); await R.closeOp(one); const V = await val(a, 'ops'); sv.acc.ops = C[0];   // 사람이 ops 를 옛 값으로 되돌렸다
  const id = await make('이력 값 2', VIA); { const r = await R.startWave(id, { by: 'alice' }); await lost('e10', async () => { sv.acc.root = await val(a, 'root', 'plan'); }); await r.done; } await R.closeOp(id); assert.deepEqual([st(id, a)[0], await val(a, 'ops'), hist(a, 'ops').at(-1)], ['sent', V, 'known']);
  const n = sv.log.length; await turn(await R.startVerify(id)); assert.deepEqual([sv.log.slice(n), st(id, a)], [['guest:ops/1', 'guest:su root/?'], ['changed', '']]); assert.deepEqual([await val(a, 'ops'), await val(a, 'root')], [C[0], sv.acc.root]);
});

/* ═══ ⑥ 시도의 차례 · 상한 · 시각 ═══ */

test('⑥ 맞았던 값도 두 시도 창에서 거부되면 다른 후보 뒤로 — 새로 넣은 후보에 닿는다(한 번 거부된 뒤에는 여전히 먼저) · 뒤로 보낸 것끼리는 오래전에 넣어 본 것부터라 차례가 돌아온다', async () => {
  const S = (o, at = 9) => ({ rejectsByAccount: new Map(), rejectsTotal: 0, rejected: new Set(['ops\nV']), rejectedRecent: new Set(), okBefore: new Set(['ops\nV']), rejectRuns: new Map([['ops\nV', o]]), rejectedAt: new Map([['ops\nV', at]]), holdsByAccount: new Map(), holdsTotal: 0, unclearAt: new Map([['ops\nB', 5]]) });
  const go = (n, extra = {}) => O.pickTries({ accounts: ['ops'], values: ['V', 'B', 'D'].map((fp) => ({ account: null, fp, value: fp })), st: S(n), limit: { perAccount: 9, perTarget: 9 }, family: 'linux', ...extra }).tries.map((x) => x.fp).join('');
  assert.deepEqual([go(1), go(2), go(3)], ['VDB', 'DBV', 'DBV']); assert.equal(go(2, { st: S(2, 3) }), 'DVB', '답을 가리지 못한 후보가 상한만큼 남은 서버에서도 잠겼다 풀린 계정의 맞는 값에 다시 닿는다'); const combo = { a: 'ops', fp: 'V' };
  assert.deepEqual([go(1, { combo, comboOnly: false }), go(2, { combo, comboOnly: false }), go(2, { combo })], ['VDB', 'DBV', 'V'], '다시 하는 점검의 앞서 맞던 조합도 같다 · 변경은 맞던 조합 하나뿐이다');
  // 실제 회차 — 원장의 값이 서버에서 사라졌고, 창마다 한 번만 넣을 수 있다
  await reset({ perAccountTries: 1, perTargetTries: 1 }); const a = lin('r-worn'); const sv = put(a, { acc: { root: C[0] } }); const first = await ready('닳은 값 1', [a]); await wave(first); await R.closeOp(first); sv.acc.root = C[1]; sv.log = [];
  const o = await mk('닳은 값 2', [a], ROOT); for (let i = 0; i < 6 && row(o.id, a).pre_state !== 'pending'; i += 1) { age(HOUR); await precheck(o.id); }
  assert.equal(sv.log.map((x) => x.split('/')[1]).join(''), '??112', '원장의 값 두 번 → 그 전에 맞았던 값 두 번 → 새 후보(통함)'); assert.equal(pre(o.id, a)[0], 'pending');
});

test('⑥ 변경 단계는 점검에서 맞던 root 값을 상한이 찼어도 넣는다 — 맞던 값(sure)은 상한을 한 번은 넘겨 넣는다 · 앞서 읽은 sudo 의 물음이 엔진까지 간다(로컬 · 엣지)', async () => {
  const base = { accounts: ['ops'], values: ['A', 'B'].map((fp) => ({ account: null, fp, value: fp })), combo: { a: 'ops', fp: 'A', r: 'su', rfp: 'A' }, wantSu: true, family: 'linux', limit: { perAccount: 2, perTarget: 9 } };
  const S = (n) => ({ rejectsByAccount: new Map([['su:root', n]]), rejectsTotal: n, rejected: new Set(), rejectedRecent: new Set(), okBefore: new Set(['su:root\nA']), rejectRuns: new Map(), holdsByAccount: new Map(), holdsTotal: 0, unclearAt: new Map() });
  for (const [n, rootMax] of [[0, 2], [1, 1], [2, 0], [3, -1], [5, -1]]) {   // −1 = 이미 상한을 넘었다 — 엔진이 맞던 값도 넣지 않는다
    const r = O.pickTries({ ...base, st: S(n) }); assert.deepEqual([r.rootMax, r.rootTries.map((x) => x.sure)], [rootMax, [true]], `앞선 거부 ${n}번`); }
  const again = O.pickTries({ ...base, st: S(2), comboOnly: false, combo: null }); assert.deepEqual([again.rootMax, again.rootTries.length], [0, 0], '새로 고르는 점검은 상한에서 멈춘다');
  // 점검이 'sudo 는 다른 계정의 값을 묻는다' 를 알아냈으면 다음 점검 · 변경 · 검증은 다시 묻지 않는다(묻기만 해도 실패가 쌓이는 서버가 있다 — 맞던 root 값이 먼저고, 그것으로 열리면 끝이다) — 로컬과 엣지
  for (const exec of ['local', 'edge:e6']) {
    await reset(); const a = lin(`r-rm-${exec.slice(0, 4)}`, { exec }); let asks = 0; const sv = put(a, two()); Object.defineProperty(sv, 'sudo', { get() { asks += 1; return 'other'; } }); const o = await mk(`상한 전달 ${exec}`, [a], BOTH); const seen = [];
    const go = async (r) => { if (exec !== 'local') { const j = await edgeTurn('e6'); seen.push(j.targets[0]); } await r.done; };
    await go(await R.startPrecheck(o.id)); assert.equal(asks, 1); await go(await R.startPrecheck(o.id, { all: true })); assert.equal(asks, 1, '맞던 root 값으로 열린다 — sudo 에 물을 까닭이 없다');
    await plan(o.id); await go(await R.startWave(o.id, { by: 'alice' })); assert.deepEqual([st(o.id, a), asks], [['changed', ''], 1]); await go(await R.startVerify(o.id, { re: true })); assert.equal(asks, 1, '변경 단계가 앞서 안 것을 지우지 않는다'); assert.match(row(o.id, a).detail, /^재검증 통과 /);
    if (exec !== 'local') assert.deepEqual(seen.map((t) => [t.rootMax ?? null, t.sudoSelf ?? null]), [[2, null], [2, false], [2, false], [null, false]], '점검에서 읽은 것이 다음 점검 · 변경 · 검증 묶음에 실린다');
  }
});

test('⑥ 답이 오지 않는 시도의 시각은 기다리기를 그친 때다 — 오래 걸린 묶음 뒤에 창이 이미 지난 것처럼 다시 넣지 않는다', async () => {
  await reset(); const a = lin('r-ts', { exec: 'edge:e7' }); put(a, two()); const o = await mk('보류 시각', [a], BOTH); const from = Date.now(); const r = await R.startPrecheck(o.id); await lost('e7', async () => { await new Promise((ok) => { setTimeout(ok, 120); }); }); await r.done;
  const h = holds(a); assert.ok(h.length >= 1); for (const x of h) assert.ok(x.ts >= from + 110, `${x.account} ${x.ts - from}ms`);
});

/* ═══ ⑦ 같은 서버의 다른 통로(짝) ═══ */

/** 같은 서버의 두 통로 — vCenter 게스트(먼저 · 시험 단계)와 물리 서버 SSH. o 로 근거를 하나씩 뺀다. */
const pair = (tag, sv, { names = [`${tag}.corp.local`, tag.toUpperCase()], hostName = '' } = {}) => {
  const first = lin(`${tag}-1`, { name: names[0] }); const second = lin(`${tag}-2`, { key: `bm:${tag}`, kind: 'bm-linux', channel: 'ssh', ip: first.ip, name: names[1], ...(hostName ? { hostName } : {}) });
  first.twin = { key: second.key, name: second.name }; second.twin = { key: first.key, name: first.name }; put(first, sv); return [first, second];
};
const waves2 = async (name, rows, extra) => { const o = await mk(name, rows, { ...extra, pilotCount: 1, scope: undefined }); await precheck(o.id); await plan(o.id); await wave(o.id); return o.id; };

test('⑦ 앞 통로가 이 작전에서 바꾼 계정은 뒤 통로에서 다시 바꾸지 않는다 — 접속하지 않고 ‘건너뜀’ + 메모, 원장의 앞 통로 값은 서버의 값 그대로다', async () => {
  await reset({ waves: [100] }); const sv = two(); const [a, b] = pair('r-tw1', sv); const id = await waves2('짝 건너뜀', [a, b], VIA); assert.deepEqual([st(id, a)[0], st(id, b)[0]], ['changed', 'pending']); const V = await val(a, 'root'); assert.equal(sv.acc.root, V); const n = sv.log.length;
  await wave(id, { ackAttention: true }); assert.deepEqual([st(id, b), sv.log.length, sv.changed, sv.acc.root], [['skipped', ''], n, ['root'], V]); const r = row(id, b); assert.equal(r.detail, R.twinDoneMemo(a.name)); assert.ok(r.done_at); assert.equal(r.sent_at, null); assert.deepEqual(JSON.parse(r.accounts), [{ account: 'root', state: 'skipped', reason: '' }]);
  assert.deepEqual([led(b, 'root').plan, hist(b, 'root').at(-1)], [null, 'unchanged'], '만들어 둔 새 값은 거둔다'); assert.deepEqual([await val(a, 'root'), st(id, a)[0]], [V, 'changed']); assert.equal(PLACE && r.detail.startsWith(PLACE), true);
  // 재검증도 그 통로에는 보내지 않는다(바꾼 것이 없다) · 회차는 끝난 것으로 센다
  const m = sv.log.length; await verify(id, { re: true }); assert.deepEqual([st(id, b)[0], sv.log.slice(m).filter((x) => x.startsWith('ssh:'))], ['skipped', []]); assert.match(row(id, a).detail, /^재검증 통과 /);
});

test('⑦ 뒤 통로가 더 바꿀 계정이 있으면 그 계정만 바꾼다 — 앞 통로가 (같은 작전의 앞 회차에서) 바꾼 계정은 계정 목록에 ‘건너뜀’, 새 값은 서버에 보내지 않는다', async () => {
  await reset(); const sv = { acc: { root: C[0], ops: C[0], aux: C[0] }, sudo: 'ok' }; const [a, b] = pair('r-tw2', sv); const one = await ready('짝 일부', [a], VIA); await wave(one); await R.closeOp(one); const V = sv.acc.root; assert.equal(await val(a, 'root'), V);
  const o = await mk('짝 일부 2', [b], { campaign: '짝 일부', accounts: { linuxLogin: ['ops'], loginSelf: false, extra: ['aux'] } }); await precheck(o.id); await plan(o.id); sv.changed = []; await wave(o.id);
  assert.deepEqual([st(o.id, b)[0], sv.changed, sv.acc.root], ['changed', ['aux'], V]); assert.deepEqual(JSON.parse(row(o.id, b).accounts).map((x) => `${x.account}:${x.state}`).sort(), ['aux:changed', 'root:skipped']); assert.ok(row(o.id, b).detail.includes(R.twinDoneMemo(a.name))); assert.equal(await val(b, 'aux'), sv.acc.aux); assert.equal(led(b, 'root').plan, null);
  // 검증은 이 통로가 보낸 계정만 — 앞 통로의 값은 여기서 넣어 보지 않는다
  const n = sv.log.length; await verify(o.id, { re: true }); assert.equal(sv.log.slice(n).some((x) => /root/.test(x)), false); assert.match(row(o.id, b).detail, /^재검증 통과 /);
});

test('⑦ 엣지가 가져가지 않은 묶음 — 앞 통로가 바꾼 계정은 ‘건너뜀’ 으로 남고, 새 값을 다시 만들어 이어 가면 남은 계정만 바꾼다', async () => {
  await reset(); const sv = { acc: { root: C[0], ops: C[0], aux: C[0] }, sudo: 'ok' }; const [a, b] = pair('r-tw8', sv); b.exec = 'edge:e9'; const one = await ready('짝 엣지', [a], VIA); await wave(one); await R.closeOp(one); const V = sv.acc.root;
  const { id } = await mk('짝 엣지 2', [b], { campaign: '짝 엣지', accounts: { linuxLogin: ['ops'], loginSelf: false, extra: ['aux'] } }); const turn = async (r) => { await edgeTurn('e9'); await r.done; }; await turn(await R.startPrecheck(id)); await plan(id); sv.changed = [];
  const r = await R.startWave(id, { by: 'alice' }); await until(() => st(id, b)[0] === 'running'); await new Promise((ok) => { setTimeout(ok, 30); }); R.stopOp(id); await r.done;
  assert.deepEqual([st(id, b)[0], row(id, b).sent_at, sv.changed, led(b, 'aux').phase], ['pending', null, [], 'planned']); assert.deepEqual(JSON.parse(row(id, b).accounts).find((x) => x.account === 'root'), { account: 'root', state: 'skipped', reason: '' });
  await plan(id); await turn(await R.startWave(id, { by: 'alice', ackAttention: true })); assert.deepEqual([st(id, b)[0], sv.changed, sv.acc.root], ['changed', ['aux'], V]); assert.deepEqual(JSON.parse(row(id, b).accounts).map((x) => `${x.account}:${x.state}`).sort(), ['aux:changed', 'root:skipped']);
});

test('⑦ 근거가 하나라도 없으면 건너뛰지 않는다 — 이름이 다름 · 이름이 IP · 로그인 계정까지 바꾼 짝 · 검증되지 않은 짝', async () => {
  // 이름이 다르다 / 이름이 IP 꼴이다 — 같은 주소만으로는 같은 서버라고 하지 않는다: 뒤 통로도 제 값으로 바꾼다
  for (const [tag, names] of [['r-tw3', ['alpha', 'beta']], ['r-tw4', ['10.9.9.9', '10.9.9.9']]]) { await reset({ waves: [100] }); const sv = two({ sudo: 'ok' }); const [a, b] = pair(tag, sv, { names }); const id = await waves2(`짝 ${tag}`, [a, b], VIA); sv.changed = []; await wave(id, { ackAttention: true }); assert.deepEqual([st(id, b)[0], sv.changed, sv.acc.root === await val(b, 'root')], ['changed', ['root'], true], tag); assert.ok(!String(row(id, b).detail).includes(R.twinDoneMemo(a.name)), tag); }
  // 표시 이름이 달라도 게스트가 알려 준 이름이 같으면 같은 서버다
  { await reset({ waves: [100] }); const sv = two(); const [a, b] = pair('r-tw5', sv, { names: ['r-tw5-host.corp', '법인 A 3번'], hostName: 'R-TW5-HOST' }); const id = await waves2('짝 hostName', [a, b], VIA); await wave(id, { ackAttention: true }); assert.equal(st(id, b)[0], 'skipped'); }
  // 로그인 계정(ops)까지 바꾼 짝 — 이 통로가 아는 옛 값으로는 들어가지 못한다(확인된 근거가 아니다): 후보 불일치 + 짝 메모
  { await reset({ waves: [100] }); const sv = two(); const [a, b] = pair('r-tw6', sv); const id = await waves2('짝 로그인 계정', [a, b], BOTH); sv.changed = []; await wave(id, { ackAttention: true }); assert.deepEqual([st(id, b)[0], sv.changed], ['mismatch', []]); assert.ok(row(id, b).detail.includes(R.twinHintMemo(a.name))); }
  // 앞 통로의 결과를 모른다 — 검증된 계정이 없으므로 건너뛰지 않는다
  { await reset({ waves: [100] }); const sv = two(); const [a, b] = pair('r-tw7', sv); const o = await mk('짝 결과 모름', [a, b], { ...VIA, pilotCount: 1, scope: undefined }); await precheck(o.id); await plan(o.id); sv.change = () => { sv.suBroken = true; return 'lost'; }; await wave(o.id); assert.equal(st(o.id, a)[0], 'sent'); sv.suBroken = false; sv.change = 'ok'; await wave(o.id, { ackAttention: true, ackUnknown: true }).catch(() => {}); assert.notEqual(st(o.id, b)[0], 'skipped'); }
});

/* ═══ ⑧ 사전 점검 차단기 ═══ */

const GUESS = (n = 5) => ({ breaker: { consecutive: 3, sameReason: 5, minSample: n, failPct: 30 }, batchSize: 5, concurrency: 1 });
const corpOf = (corp, n, value) => { const rows = Array.from({ length: n }, (_, i) => lin(`${corp}-${i + 1}`, { corp, corpName: `법인 ${corp}`, vcenterId: corp })); rows.forEach((t) => put(t, { acc: { root: value } })); return rows; };
const asked = (rows) => rows.filter((t) => (B.servers.get(t.ip).log || []).length).length;

test('⑧ 앞서 통과한 서버가 있는 법인은 뒤의 거부로 멈추지 않는다 — 후보가 그 법인에서 통한다는 것을 이미 안다', async () => {
  await reset(GUESS()); const good = corpOf('r-g1', 1, C[0]); const bad = Array.from({ length: 12 }, (_, i) => lin(`r-g1-x${i + 1}`, { corp: 'r-g1', corpName: '법인 r-g1', vcenterId: 'r-g1' })); bad.forEach((t) => put(t, { acc: { root: 'By-Hand-0001!' } }));
  const o = await mk('통과한 법인', [...good, ...bad], ROOT); await precheck(o.id, { keys: [good[0].key] }); assert.equal(pre(o.id, good[0])[0], 'pending'); await precheck(o.id); assert.equal(asked(bad), 12); assert.equal((await op(o.id)).cfg.guess ?? null, null); assert.doesNotMatch((await op(o.id)).note || '', /거부/);
  // 그 서버도 함께 다시 점검하면 앞의 통과는 근거가 아니다(이번에 다시 묻는다)
  await reset(GUESS()); const g2 = corpOf('r-g2', 12, 'By-Hand-0002!'); B.servers.get(g2[0].ip).acc.root = C[0]; const o2 = await mk('통과했던 법인', g2, ROOT); await precheck(o2.id, { keys: [g2[0].key] }); assert.equal(pre(o2.id, g2[0])[0], 'pending'); B.servers.get(g2[0].ip).acc.root = 'By-Hand-0003!'; await precheck(o2.id, { all: true }); assert.ok(asked(g2) < 12, `멈춘다(${asked(g2)}대)`); assert.ok((await op(o2.id)).cfg.guess['r-g2'] >= 5);
});

test('⑧ 멈출 서버가 남지 않았으면 ‘멈췄다’ 고 하지 않는다 — 무엇을 확인할지만 말한다 · 일부 법인만 다시 점검해도 다른 법인의 멈춤 표지는 그대로다', async () => {
  await reset(GUESS()); const five = corpOf('r-g3', 5, 'By-Hand-0001!'); const o = await mk('다 넣어 본 법인', five, ROOT); await precheck(o.id); assert.equal(asked(five), 5); assert.equal((await op(o.id)).note, '법인 r-g3: 점검한 5대에서 넣은 기존 비밀번호가 거부됐습니다 — 시도 횟수를 다 쓴 서버의 남은 후보는 시도 창이 지난 뒤 다시 점검하면 넣습니다. 후보와 로그인 계정을 확인하세요');
  await reset(GUESS()); const [x, y] = [corpOf('r-g4', 12, 'By-Hand-0001!'), corpOf('r-g5', 12, 'By-Hand-0001!')]; const o2 = await mk('두 법인', [...x, ...y], ROOT); await precheck(o2.id); assert.deepEqual((await op(o2.id)).cfg.guess, { 'r-g4': 5, 'r-g5': 5 }); assert.deepEqual([asked(x), asked(y)], [5, 5]);
  const left = x.filter((t) => !(B.servers.get(t.ip).log || []).length); await precheck(o2.id, { keys: left.map((t) => t.key) }); assert.equal(asked(x), 12, '확인한 법인은 끝까지 간다'); assert.deepEqual((await op(o2.id)).cfg.guess, { 'r-g5': 5 }, '다시 점검하지 않은 법인의 표지는 남는다');
  await precheck(o2.id, { keys: y.filter((t) => !(B.servers.get(t.ip).log || []).length).map((t) => t.key) }); assert.equal(asked(y), 12); assert.equal((await op(o2.id)).cfg.guess ?? null, null);
  // 법인을 따로 점검하다 둘 다 멈췄다 — 뒤의 표지가 앞의 것을 지우지 않는다(지우면 앞 법인은 ‘다시 누르면 끝까지’ 가 듣지 않는다)
  await reset(GUESS()); const [p, q] = [corpOf('r-g6', 12, 'By-Hand-0001!'), corpOf('r-g7', 12, 'By-Hand-0001!')]; const o3 = await mk('따로 멈춘 두 법인', [...p, ...q], ROOT); for (const rows of [p, q]) await precheck(o3.id, { keys: rows.map((t) => t.key) }); assert.deepEqual((await op(o3.id)).cfg.guess, { 'r-g6': 5, 'r-g7': 5 });
});

/* ═══ ⑨ 재검증의 예약과 고르기 ═══ */

const real = Date.now; const clock = { off: 0 };
/** 시계를 옮긴다(`clock.off` 밀리초를 더한다) — fn 이 끝나면 되돌린다. */
const withClock = async (fn) => { clock.off = 0; Date.now = () => real() + clock.off; try { return await fn(); } finally { Date.now = real; } };
const until = async (fn) => { for (let i = 0; i < 600; i += 1) { if (await fn()) return; await new Promise((r) => { setTimeout(r, 5); }); } throw new Error('기다린 일이 일어나지 않았습니다(시험)'); };

test('⑨ 재검증이 끝난 뒤에 뒤늦게 확인된 서버가 생기면 예약을 다시 잡는다 — 그 서버만 다시 본다(앞서 본 서버에는 로그인하지 않는다)', async () => withClock(async () => {
  await reset({ reverifyHours: 1 }); const [a, b] = [lin('r-rv-a'), lin('r-rv-b')]; const sa = put(a, { acc: { root: C[0] } }); const sb = put(b, { acc: { root: C[0] } }); const id = await ready('늦게 확인된 서버', [a, b]); sb.change = () => { sb.down = true; return 'lost'; }; await wave(id); assert.deepEqual([st(id, a)[0], st(id, b)[0]], ['changed', 'sent']);
  const cfg = async () => (await op(id)).cfg; const tick = async () => { await R.tick(); await until(() => !R.isRunning(id)); }; const first = (await cfg()).reverifyFrom;
  clock.off += 3_700_000; await tick(); let v = await cfg(); assert.ok(v.reverifiedAt, '한 번 다 보았다'); assert.match(row(id, a).detail, /^재검증 통과 /); assert.equal(sb.log.length, 2, '결과를 모르는 서버는 재검증의 몫이 아니다(점검 1 · 변경 1)');
  sb.down = false; const from = Date.now(); await verify(id); assert.equal(st(id, b)[0], 'changed'); v = await cfg(); assert.equal(v.reverifiedAt, null, '아직 다시 보지 않은 서버가 있다'); assert.ok(v.reverifyAt >= from + 3_600_000 && v.reverifyAt <= Date.now() + 3_600_000, `${v.reverifyAt - from}`); assert.deepEqual([v.reverifyTries, v.reverifyFrom], [0, first]);
  const n = [sa.log.length, sb.log.length]; clock.off += 3_000_000; await tick(); assert.deepEqual([sa.log.length, sb.log.length, (await cfg()).reverifiedAt], [...n, null], '아직 때가 아니다');
  clock.off += 700_000; await tick(); assert.deepEqual([sa.log.length, sb.log.length], [n[0], n[1] + 1], '못 본 서버만'); assert.match(row(id, b).detail, /^재검증 통과 /); assert.ok((await cfg()).reverifiedAt);
  // 다 본 뒤의 검증은 예약을 되살리지 않는다
  sa.change = 'ok'; db.run("UPDATE op_targets SET state = 'sent' WHERE op_id = ? AND key = ?", id, a.key); db.run("UPDATE op_targets SET re_at = ? WHERE op_id = ? AND key = ?", Date.now(), id, a.key); await verify(id); assert.equal(st(id, a)[0], 'changed'); assert.ok((await cfg()).reverifiedAt);
}));

test('⑨ 검증할 것이 없을 때의 까닭 — 기다려야 하는 서버와 다른 회차가 바꾸는 중인 서버를 가른다', async () => {
  await reset(); const [a, b] = [lin('r-mvg-a'), lin('r-mvg-b')]; const sa = put(a, { acc: { root: C[0] } }); put(b, { acc: { root: C[0] } }); const one = await ready('앞 작전', [a, b]); await wave(one); await R.closeOp(one);
  // 다음 작전이 a 를 바꾸다가 결과를 모르는 채 남았다 — 앞 작전의 재검증이 그 서버에 옛 값을 넣지 않는다
  const two2 = await ready('뒤 작전', [a]); sa.change = () => { sa.down = true; return 'lost'; }; await wave(two2); assert.equal(st(two2, a)[0], 'sent'); sa.down = false; const n = sa.log.length;
  const r = await verify(one, { re: true }); assert.deepEqual([r.started, r.moving, sa.log.length], [1, 1, n]); assert.equal(row(one, a).re_at, null); assert.match(row(one, b).detail, /^재검증 통과 /);
  await assert.rejects(R.startVerify(one, { re: true, keys: [a.key] }), (e) => { assert.deepEqual([e.status, e.waiting, e.moving], [400, 0, 1]); assert.equal(e.message, '서버 1대는 다른 회차가 바꾸는 중입니다 — 그 회차가 끝난 뒤 다시 하세요'); return true; });
  sa.change = 'ok'; await verify(two2); assert.equal(st(two2, a)[0], 'changed'); await verify(one, { re: true }).catch(() => {}); assert.equal(sa.acc.root, await val(a, 'root'));
});

test('⑨ 재검증이 차례를 기다리는 사이 다른 회차가 그 서버에 새 값을 보냈으면 넣지 않는다 — 옛 값의 거부도, 거짓 ‘확인 필요’ 도 만들지 않는다', async () => {
  await reset({ batchSize: 1, concurrency: 1 }); const [a, b] = ['a', 'b'].map((x) => lin(`r-wait-${x}`, { exec: 'edge:e11' })); const [sa, sb] = [a, b].map((t) => put(t, { acc: { root: C[0] } })); const { id } = await mk('차례를 기다림', [a, b], ROOT);
  const twice = async (r) => { await edgeTurn('e11'); await edgeTurn('e11'); await r.done; }; await twice(await R.startPrecheck(id)); await plan(id); await twice(await R.startWave(id, { by: 'alice' })); assert.deepEqual([st(id, a)[0], st(id, b)[0]], ['changed', 'changed']); const n = [sa.log.length, sb.log.length];
  const run = async (job, targets) => { db.run("UPDATE ledger SET plan = cur, plan_op = 'other', phase = 'sent' WHERE key = ?", b.key); return { ok: true, results: await X.runBatch({ mode: job.kind, targets }, { concurrency: 1 }) }; };   // 앞 묶음(a)이 도는 사이의 일
  const r = await R.startVerify(id, { re: true }); await edgeTurn('e11', run); await Promise.race([r.done, edgeTurn('e11', null, { tries: 40 }).catch(() => {})]); await r.done; assert.deepEqual([sa.log.length, sb.log.length], [n[0] + 1, n[1]]); assert.match(row(id, a).detail, /^재검증 통과 /);
  assert.deepEqual([st(id, b)[0], row(id, b).re_at], ['changed', null]); assert.match(row(id, b).detail, /^재검증하지 못함\(다른 회차가 이 서버를 바꾸는 중\) \d{4}-/); assert.match((await op(id)).note, /다른 회차가 바꾸는 중인 서버는 재검증하지 않았습니다/);
});

test('⑨ 재검증을 끈 뒤에는 늦게 확인된 서버가 있어도 예약을 되살리지 않는다', async () => withClock(async () => {
  await reset({ reverifyHours: 0 }); const [a, b] = [lin('r-off-a'), lin('r-off-b')]; put(a, { acc: { root: C[0] } }); const sb = put(b, { acc: { root: C[0] } }); const id = await ready('재검증 끔', [a, b]); sb.change = () => { sb.down = true; return 'lost'; };
  const live = (h) => { const s = St.saveSettings({ ...St.loadSettings(), reverifyHours: h }); assert.equal(s.reverifyHours, h); }; live(1); await wave(id); const cfg = async () => (await op(id)).cfg; assert.ok((await cfg()).reverifyAt, '지금 설정이 켜져 있으면 예약한다');
  clock.off += 3_700_000; await R.tick(); await until(() => !R.isRunning(id)); assert.ok((await cfg()).reverifiedAt); live(0); sb.down = false; await verify(id); assert.equal(st(id, b)[0], 'changed'); assert.ok((await cfg()).reverifiedAt, '끈 뒤에는 다시 잡지 않는다');
}));

/* ═══ ⑩ 닫기 ═══ */

test('⑩ 다른 동작이 도는 회차를 닫으려 하면 ‘먼저 멈추세요’ 가 아니라 기다리라고 한다(멈출 것이 없다) · 실제로 도는 회차에는 멈추라고 한다', async () => {
  await reset(); const rows = Array.from({ length: 3 }, (_, i) => lin(`r-cl-${i}`, { exec: 'edge:e10' })); rows.forEach((t) => put(t, { acc: { root: C[0] } })); const o = await mk('닫기', rows, ROOT);
  const no = (text) => assert.rejects(R.closeOp(o.id), (e) => { assert.deepEqual([e.status, e.message], [409, text]); return true; }); const busy = '돌고 있는 회차는 닫을 수 없습니다 — 먼저 멈추세요';
  let r = await R.startPrecheck(o.id); await no(busy); await edgeTurn('e10'); await r.done; const p = R.makePlan(o.id, {}, { by: 'alice' }); await no('이 회차에서 다른 동작(새 값 만들기 등)이 진행 중입니다 — 끝난 뒤 다시 닫으세요'); assert.equal((await p).values, 3);
  r = await R.startWave(o.id, { by: 'alice' }); await no(busy); await edgeTurn('e10'); await r.done; await R.closeOp(o.id); assert.deepEqual(await R.closeOp(o.id), { ok: true, already: true, status: 'done' });
});

/* ═══ ⑪ 승인 요청의 취소 ═══ */

test('⑪ 승인 요청 취소는 화면에서 본 그 요청만 — 그 사이 다른 요청으로 바뀌었으면 거절하고 남긴다 · 표지를 모르는 옛 화면은 지금 요청을 취소한다', async () => {
  await reset({ twoPerson: true }); const rows = [lin('r-ap-a'), lin('r-ap-b')]; rows.forEach((t) => put(t, { acc: { root: C[0] } })); const id = await ready('취소', rows); const ask = async () => { const r = await R.startWave(id, { by: 'alice' }); assert.equal(r.needApproval, true); return r.digest; };
  const first = await ask(); await R.cancelApproval(id, { digest: first }); assert.equal((await op(id)).approvals, null); db.run("UPDATE op_targets SET state = 'skipped' WHERE op_id = ? AND key = ?", id, rows[0].key); const second = await ask(); assert.notEqual(second, first, '대상이 다르면 다른 요청이다');
  await assert.rejects(R.cancelApproval(id, { digest: first }), code('approval-changed')); assert.equal((await op(id)).approvals.digest, second, '새 요청은 남는다'); await assert.rejects(R.approveWave(id, { by: 'bob', digest: first }), code('approval-changed'));
  assert.deepEqual(await R.cancelApproval(id, { digest: second }), { ok: true, requestedBy: 'alice' }); await assert.rejects(R.cancelApproval(id, { digest: second }), code('no-pending')); await ask(); assert.deepEqual(await R.cancelApproval(id), { ok: true, requestedBy: 'alice' }); assert.equal((await op(id)).approvals, null);
});

test('같은 서버의 두 기록(VM 과 서버 등록부)을 한 회차에서 점검한다 — 앞의 기록이 시도 창마다 상한을 다 써도 뒤의 기록이 영영 밀리지 않는다: 값을 넣어 본 지 오래된 서버부터 본다', async () => {
  // 앞의 기록은 창마다 root 의 상한을 다 쓰고도 끝나지 않는다(su 가 까닭을 말하지 않는 서버) · 뒤의 기록은 root 로 바로 들어갈 수 있다
  await reset({ perAccountTries: 2, batchSize: 1 }); const [a, b] = [lin('r-turn-a'), lin('r-turn-b', { key: 'bm:r-turn-b', kind: 'bm-linux', channel: 'ssh' })];
  a.twin = { key: b.key, name: b.name, hostName: b.hostName }; b.twin = { key: a.key, name: a.name, hostName: a.hostName };
  const sa = put(a, { acc: { admin: C[0], root: 'not-listed' }, noDirect: ['root'], su: () => 'unclear' }); const sb = put(b, { acc: { root: C[0] } });
  const { id } = await mk('r-turn', [a, b], { accounts: { linuxLogin: ['admin', 'root'], root: true }, candidates: C.slice(0, 3) });
  let w = 0; for (; w < 12 && pre(id, b)[0] !== 'pending'; w += 1) { await precheck(id); age(HOUR); }
  assert.deepEqual(pre(id, b), ['pending', ''], `창 ${w}개가 지나도 뒤의 기록이 점검되지 않았다 — 앞: ${sa.log.length}번 · 뒤: ${sb.log.length}번`);
  // 처음 점검은 목록 차례다(넣어 본 적이 없다) · 그 뒤에는 오래된 것부터
  await reset({ batchSize: 1, concurrency: 1 }); const rows = ['r-turn-3', 'r-turn-2', 'r-turn-1'].map((n) => lin(n, { corp: 'r-turn', vcenterId: 'r-turn' })); const seen = []; const chan = B.chan('guest');
  rows.forEach((t) => put(t, { acc: { root: 'not-listed' } })); X._setChannelsForTest(() => ({ guest: { ...chan, open: (t, ...rest) => { if (seen.at(-1) !== t.host) seen.push(t.host); return chan.open(t, ...rest); } } }));
  const o = await mk('r-turn-2', rows, ROOT); const order = async (keys) => { seen.length = 0; await precheck(o.id, keys ? { keys } : {}); age(HOUR); return seen.map((h) => rows.findIndex((t) => t.ip === h) + 1); };
  assert.deepEqual(await order(), [1, 2, 3], '번호의 글자 차례가 아니다'); assert.deepEqual(await order([rows[0].key]), [1]); assert.deepEqual(await order(), [2, 3, 1], '1번은 방금 넣어 봤다');
  db.run('DELETE FROM attempts WHERE key = ?', rows[1].key); db.run("INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?, 'r-turn', ?, ?, 'root', 'gone', 'login')", Date.now() - HOUR / 2, o.id, rows[1].key);
  assert.deepEqual(await order(), [3, 2], '2번은 30분 전에 넣은 값의 답을 받지 못했다 — 그것도 넣어 본 것이다(1번은 후보를 다 썼다)');
});

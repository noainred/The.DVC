import './_isolateConfig.js';
/**
 * pwrotateCutOff3141.test.js — v3.141(5차 반증 5D): 묶음 도중에 포탈이 꺼져도 **접속하지 않은 서버**는 막히지 않고, 확인하지 못한 서버는 그렇다고 말한다(exec.runBatch 의 onOpen · onClose · runner 의 oneByOne · settleReverify).
 *   ① 보류는 접속하기 직전에 한 대씩 적고, 넣은 값이 모두 통한 서버의 것은 끝난 직후에 거둔다  ② 적지 못하면 접속하지 않는다  ③ 주기 재검증을 끝맺을 때 결과를 받지 못한 서버에 까닭을 적는다 — 검증 묶음의 보류만 근거다
 *   ④ 옛 판본 엣지의 결과는 넣은 값을 다 알려 주지 않는다 — 그 엣지가 '보내지 않음' 이라 알린 것과 서버가 묻지 않고 받아 준 것은 시도로 세지 않는다(holds.guessOf)
 *   ⑤ (6차 반증) 보류의 시각은 시한의 끝이다 — 엣지 묶음이 도는 사이 포탈이 다시 켜져도 상한을 넘기지 않는다 · (7차 반증) 확정과의 앞뒤는 **적은 때**로 견준다  ⑥ (6차 반증) 재검증의 결론은 한 번에 적힌다 — ‘끝남’ 만 남고 거부가 사라지지 않는다
 * 왜: 묶음(열 대)의 보류를 먼저 다 적던 판은, 둘째 서버에서 포탈이 다시 켜지면 접속한 적 없는 나머지까지 한 시도 창 동안 ‘앞서 보낸 로그인 시도의 답을 받지 못함’ 으로 막혔고, 주기 재검증은 그 서버들을 아무 말 없이 끝난 것으로 적었다(재현).
 * 서버는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwcut3141', { source: 'live' });
const { R, X, db, C, HOUR, chan, lin, put, reset, mk, row, st, age, precheck, plan, wave, verify, op } = B;
const { TARGET_MS } = await import('../src/pwrotate/budget.js'); const { resultMs, _resetForTest: resetJobs, startEdgeJob, takeEdgeJobs } = await import('../src/pwrotate/edgeOps.js');
const H = await import('../src/pwrotate/holds.js'); const { HELD_REASON } = await import('../src/pwrotate/acctHold.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const holds = (t) => db.all('SELECT account, kind FROM attempt_holds WHERE key = ?', t.key).length;
const sentMark = (t) => db.all('SELECT account FROM reverify_sent WHERE key = ?', t.key).length;
/** 서버마다 접속하는 순간에 나머지 서버의 보류 · 보냄 표지가 몇 줄인지 적는다. */
const watch = (rows) => { const seen = new Map(); X._setChannelsForTest(() => { const g = chan('guest'); return { guest: { ...g, open: (t, ...a) => { const k = rows.find((r) => r.ip === t.host); if (!seen.has(k.key)) seen.set(k.key, rows.map((r) => [holds(r) > 0, sentMark(r) > 0])); return g.open(t, ...a); } } }; }); return seen; };
const held = (seen, rows, i = 0) => rows.map((t) => (seen.get(t.key) || []).map((x) => x[i]));
const cfg = async (id) => (await op(id)).cfg;
/** 예약의 시각이 된 것처럼 틱을 한 번 돌리고 끝까지 기다린다. */
const tick = async (id) => { const { reverifyFrom } = await cfg(id); const at = Date.now() - 1000; db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifyFrom', ?) WHERE id = ?", at, reverifyFrom || at, id); const n = (await cfg(id)).reverifyTries || 0; await R.tick(); for (let i = 0; i < 400; i += 1) { const c = await cfg(id); if (!R.isRunning(id) && (c.reverifiedAt || (c.reverifyTries || 0) > n)) return !!c.reverifiedAt; await new Promise((r) => { setTimeout(r, 5); }); } throw new Error('재검증이 끝나지 않는다'); };
const memo = (id, t) => row(id, t).detail || '';
const LOST = /^재검증하지 못함\(결과를 받지 못함\) \d{4}-\d\d-\d\dT\d\d:\d\dZ( · |$)/;

test('① 점검 · 변경 · 검증 · 재검증 모두 보류를 접속하기 직전에 한 대씩 적는다 — 아직 접속하지 않은 서버에는 없고, 넣은 값이 모두 통한 서버의 것은 끝난 직후에 사라진다', async () => {
  await reset({ concurrency: 1 }); const rows = ['c1', 'c2', 'c3'].map((x) => lin(x)); for (const t of rows) put(t, { acc: { root: C[0] } });
  const NOW = [[true, false, false], [false, true, false], [false, false, true]];   // 줄 = 접속하는 서버 · 칸 = 그때 보류가 있는 서버
  const o = await mk('한 대씩', rows); let seen = watch(rows); await precheck(o.id); assert.deepEqual(held(seen, rows), NOW, '점검');
  await plan(o.id); seen = watch(rows); await wave(o.id); assert.deepEqual(held(seen, rows), NOW, '변경'); assert.deepEqual(rows.map((t) => st(o.id, t)[0]), ['changed', 'changed', 'changed']);
  seen = watch(rows); await verify(o.id, { re: true }); assert.deepEqual(held(seen, rows), NOW, '재검증'); assert.deepEqual(held(seen, rows, 1), NOW, '보냄 표지도 같다');
  // 첫 검증(결과를 모르는 서버)
  db.run("UPDATE op_targets SET state = 'sent' WHERE op_id = ?", o.id); db.run("UPDATE ledger SET plan = cur, plan_op = ?, phase = 'sent' WHERE plan IS NULL", o.id);
  seen = watch(rows); await verify(o.id); assert.deepEqual(held(seen, rows), NOW, '첫 검증'); assert.deepEqual(rows.map((t) => [st(o.id, t)[0], holds(t)]), [['changed', 0], ['changed', 0], ['changed', 0]]);
});

test('① 거부된 값이 있는 서버의 보류는 묶음이 끝날 때까지 둔다 — 시도 기록을 남기기 전에 거두면 도중에 꺼졌을 때 서버가 센 거부를 잃는다 · 묶음이 끝나면 시도 기록으로 바뀐다', async () => {
  await reset({ concurrency: 1 }); const rows = ['r1', 'r2', 'r3'].map((x) => lin(x)); put(rows[0], { acc: { root: C[1] } }); put(rows[1], { acc: { root: C[0] } }); put(rows[2], { acc: { root: C[0] }, down: true });
  const o = await mk('거부 하나', rows); let seen = watch(rows); await precheck(o.id);
  assert.deepEqual(held(seen, rows), [[true, false, false], [true, true, false], [true, false, true]], '첫 서버는 후보 1 이 거부된 뒤 통했다');
  const log = db.all('SELECT account, result FROM attempts WHERE key = ? ORDER BY id', rows[0].key); assert.deepEqual([rows.map(holds), log[0].result, log.at(-1).result, log.length], [[0, 0, 0], 'reject', 'ok', put(rows[0], B.servers.get(rows[0].ip)).log.length], '넣은 만큼 적힌다');
  assert.deepEqual(rows.map((t) => row(o.id, t).pre_state), ['pending', 'pending', 'unreachable']);
});

test('② 보류를 적지 못하면 그 서버에 접속하지 않는다 — 점검 · 변경은 ‘닿지 못함(내부 오류)’, 검증은 ‘검증 대기’ 이고 보낸 값이 없다 · 다른 서버는 그대로 돈다', async () => {
  await reset(); const opened = []; const g = chan('guest'); const ch = { guest: { ...g, open: (t, ...a) => { opened.push(t.key); return g.open(t, ...a); } } };
  const [a, b] = [lin('w1'), lin('w2')]; for (const t of [a, b]) put(t, { acc: { root: C[0] } }); const closed = [];
  const o = { _channels: ch, onOpen: (key) => { if (key === a.key) throw new Error('적지 못함(시험)'); }, onClose: (key, r) => { closed.push([key, r.state]); } };
  const base = (t) => ({ key: t.key, channel: 'guest', family: 'linux', host: t.ip, moref: t.moref, vcenterId: 'vc1', want: { root: true, extra: [] }, tries: [{ account: 'root', fp: 'fpaaaaaa1', value: C[0] }], rootTries: [] });
  for (const mode of ['precheck', 'change']) {
    opened.length = closed.length = 0; const rs = await X.runBatch({ mode, targets: [a, b].map((t) => ({ ...base(t), plan: { root: 'New-Value-0001!' } })) }, o);
    assert.deepEqual([rs[0].state, rs[0].reason, rs[0].attempts], ['unreachable', 'internal', []], mode); assert.equal(opened.includes(a.key), false); assert.equal(opened.includes(b.key), true); assert.notEqual(rs[1].reason, 'internal'); assert.deepEqual(closed.map((x) => x[0]), [b.key], '끝난 서버만 거둔다');
  }
  opened.length = closed.length = 0; const vs = await X.runBatch({ mode: 'verify', targets: [a, b].map((t) => ({ ...base(t), verify: [{ account: 'root', fp: 'fpbbbbbb1', value: B.servers.get(t.ip).acc.root, direct: true }] })) }, o);
  assert.deepEqual([vs[0].state, vs[0].attempts, vs[0].unsent], ['verify-pending', [], ['root']]); assert.equal(opened.includes(a.key), false); assert.equal(vs[1].state, 'changed');
});

test('③ 주기 재검증을 끝맺을 때 — 검증 묶음의 보류가 남은 서버(보냈을 수 있는데 결과를 받지 못함)는 다시 보내지 않고 그렇게 적는다 · 앞서 적은 까닭이 있으면 그것을 두고, 앞선 ‘통과’ 는 바꾼다 · 변경 묶음의 보류만 남은 서버는 끝난 것이 아니다', async () => {
  await reset({ concurrency: 1, reverifyHours: 24 }); const rows = ['s1', 's2', 's3', 's4', 's5'].map((x) => lin(x)); const srv = rows.map((t) => put(t, { acc: { root: C[0] } })); const [lost, told, passed, change, free] = rows;
  const o = await mk('끝맺기', rows); await precheck(o.id); await plan(o.id); await wave(o.id); assert.ok(rows.every((t) => st(o.id, t)[0] === 'changed'), '전제'); age(HOUR);
  const hold = (t, batch) => db.run("INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?, ?, ?, ?, 'root', 'fp', 'verify')", Date.now(), batch, o.id, t.key);
  for (const t of [lost, told, passed]) hold(t, 'v.cut'); hold(change, 'cut'); const WHY = '재검증 확인 안 됨(root) — 답을 받지 못했습니다(시험)'; db.run('UPDATE op_targets SET detail = ? WHERE key = ?', `${WHY} · 다른 메모`, told.key); db.run('UPDATE op_targets SET detail = ? WHERE key = ?', '재검증 통과 2026-01-01T00:00Z · 다른 메모', passed.key);
  for (const sv of srv) sv.log.length = 0; assert.equal(await tick(o.id), false, '한 대가 남았다');
  assert.deepEqual(rows.map((t, i) => [srv[i].log.length > 0, row(o.id, t).re_at != null]), [[false, true], [false, true], [false, true], [false, false], [true, true]], '[접속했는가, 끝난 것으로 적었는가]');
  assert.match(memo(o.id, lost), LOST); assert.equal(memo(o.id, told), `${WHY} · 다른 메모`); assert.match(memo(o.id, passed), LOST); assert.match(memo(o.id, passed), / · 다른 메모$/); assert.doesNotMatch(memo(o.id, passed), /통과/); assert.equal(memo(o.id, change), ''); assert.match(memo(o.id, free), /^재검증 통과 /);
  age(HOUR); for (const sv of srv) sv.log.length = 0; assert.equal(await tick(o.id), true); assert.deepEqual(srv.map((sv) => sv.log.length > 0), [false, false, false, true, false], '답을 기다리던 서버만 다시 본다'); assert.match(memo(o.id, change), /^재검증 통과 /);
});

test('② 보류를 거두는 쓰기가 실패해도 결과는 그대로다 — 이미 바꾼 서버를 ‘모름’ 으로 적지 않는다(보류는 묶음이 끝날 때 다시 정리한다)', async () => {
  await reset(); const [a, b] = [lin('z1'), lin('z2')]; for (const t of [a, b]) put(t, { acc: { root: C[0] } }); const g = chan('guest'); const base = (t) => ({ key: t.key, channel: 'guest', family: 'linux', host: t.ip, moref: t.moref, vcenterId: 'vc1', want: { root: true, extra: [] }, tries: [{ account: 'root', fp: 'fpaaaaaa1', value: C[0] }], rootTries: [] });
  let n = 0; const o = { _channels: { guest: g }, onOpen: () => {}, onClose: () => { n += 1; throw new Error('거두지 못함(시험)'); } };
  const rs = await X.runBatch({ mode: 'change', targets: [a, b].map((t) => ({ ...base(t), plan: { root: 'New-Value-0001!' } })) }, o); assert.deepEqual([rs.map((r) => r.state), n], [['changed', 'changed'], 2]);
  const vs = await X.runBatch({ mode: 'verify', targets: [a, b].map((t) => ({ ...base(t), verify: [{ account: 'root', fp: 'fpbbbbbb1', value: 'New-Value-0001!', direct: true }] })) }, o); assert.deepEqual([vs.map((r) => r.state), n], [['changed', 'changed'], 4]);
});

test('④ 옛 엣지의 검증 — 경유 계정을 ‘보내지 않음’ 으로 알렸으면(비밀번호보다 코드를 먼저 묻는 서버) 그 값은 시도가 아니다 · 알리지 않았으면 답을 못 받은 시도다', () => {
  const input = { family: 'linux', via: { account: 'admin', fp: 'v1' }, verify: [{ account: 'root', fp: 'n1', direct: false }] }; const keep = (res) => H.tallyOf('verify', input, res).keep.map((x) => `${x.account}/${x.fp}`); const accounts = [{ account: 'root', login: 'more-auth' }];
  for (const login of ['more-auth', 'lockout', 'timeout', 'error']) { assert.deepEqual(keep({ accounts, unsent: ['root', 'admin'], via: { account: 'admin', login } }), [], login); assert.deepEqual(keep({ accounts, unsent: ['root'], via: { account: 'admin', login } }), ['admin/v1'], login); }
  assert.deepEqual(keep({ accounts, via: { account: 'admin', login: 'more-auth' } }), ['admin/v1'], '보내지 않은 계정을 알려 주지 않는 판본');
});

test('④ 옛 엣지의 점검 · 변경 — 서버가 묻지 않고 받아 준 계정의 값은 시도가 아니고, 정작 답이 없던 다음 조합이 시도다 · 변경 뒤의 확인이 새 값을 넣지 않고 끝난 까닭이면 그 값도 시도가 아니다', () => {
  const input = { family: 'linux', tries: [{ account: 'svc', fp: 'f1' }, { account: 'svc', fp: 'f2' }, { account: 'root', fp: 'f1' }], rootTries: [{ fp: 'r1' }] }; const keep = (mode, res, fps) => H.tallyOf(mode, input, res, fps).keep.map((x) => `${x.account}/${x.fp}`);
  const cut = { state: 'unreachable', reason: 'timeout', survey: { login: 'timeout' }, attempts: [] }; assert.deepEqual(keep('precheck', { ...cut, unasked: ['svc'] }), ['root/f1']); assert.deepEqual(keep('precheck', cut), ['svc/f1'], '표지가 없으면 첫 조합이다');
  const up = { state: 'unreachable', reason: 'unknown-escalation', survey: { login: 'ok', escalation: 'root' }, attempts: [{ account: 'svc', fp: 'f1', result: 'ok' }] }; assert.deepEqual(keep('precheck', up), ['su:root/r1']); assert.deepEqual(keep('precheck', { ...up, unasked: ['su:root'] }), [], 'su 가 묻지 않았다');
  const done = (reason, o = {}) => ({ state: 'verify-pending', reason, survey: { login: 'ok', escalation: 'root' }, attempts: [{ account: 'root', fp: 'f1', result: 'ok' }], accounts: [{ account: 'root', state: 'verify-pending', reason }], ...o });
  for (const reason of ['pw-unasked', 'su-unasked-hash-differ', HELD_REASON, 'no-password-login', 'hostkey']) assert.deepEqual(keep('change', done(reason), { root: 'n1' }), [], reason); for (const reason of ['timeout', 'network', 'verify-unknown', 'more-auth', 'lockout']) assert.deepEqual(keep('change', done(reason), { root: 'n1' }), ['root/n1'], reason);
  assert.deepEqual(keep('change', done('pw-unasked', { sentAccounts: ['root'] }), { root: 'n1' }), ['root/n1'], '보냈다고 알린 계정은 센다');
});

test('⑤ 보류의 시각 — 접속하는 동안에는 그 서버의 시한 끝이고, 답을 받지 못한 채 끝나면 그때로 고친다(이 노드)', async () => {
  await reset({ concurrency: 1 }); const [a, b] = [lin('h1'), lin('h2')]; for (const t of [a, b]) put(t, { acc: { root: C[0] }, down: t === b }); const at = (t) => db.all('SELECT ts FROM attempt_holds WHERE key = ?', t.key).map((r) => r.ts); const seen = [];
  X._setChannelsForTest(() => { const g = chan('guest'); return { guest: { ...g, open: (t, ...x) => { const k = [a, b].find((r) => r.ip === t.host); const now = Date.now(); seen.push(at(k).every((ts) => ts > now + TARGET_MS.precheck - 20_000 && ts <= now + TARGET_MS.precheck)); return g.open(t, ...x); } } }; });
  const o = await mk('시각', [a, b]); await precheck(o.id); assert.ok(seen.length >= 2 && seen.every(Boolean), '접속하는 순간에는 시한의 끝'); assert.ok(at(b).every((ts) => ts <= Date.now()), '끝나면 실제 때'); assert.deepEqual(at(a), []);
});

test('⑤ 엣지 묶음이 도는 사이 포탈이 다시 켜졌다 — 엣지는 회신 시한까지 계속 넣을 수 있으므로, 그 끝부터 시도 창을 센다(묶음의 시작부터 세던 판은 한 시간 안에 상한의 두 배가 나갔다)', async () => {
  await reset({ tryWindowMin: 60, perAccountTries: 2 }); resetJobs(); const t = lin('edge-cut', { exec: 'edge:e1' }); const o = await mk('다시 켜짐', [t]); const from = Date.now();
  const run = R.startPrecheck(o.id, {}); let job; for (let i = 0; i < 400 && !job; i += 1) { [job] = takeEdgeJobs('e1', { startAck: true, tls: true, enc: true, demo: false }); if (!job) await new Promise((r) => { setTimeout(r, 5); }); }
  assert.equal(startEdgeJob(job.id, 'e1').go, true); const wait = resultMs('precheck', 1, 4); const ts = () => db.all('SELECT ts FROM attempt_holds WHERE key = ?', t.key).map((r) => r.ts);
  assert.ok(ts().length > 0 && ts().every((x) => x >= from + wait && x <= Date.now() + wait), '승인하는 순간 회신 시한의 끝으로 적는다');
  R._resetRunnerForTest(); resetJobs(); (await run.catch(() => null))?.done?.catch?.(() => {}); await R.recover(); assert.ok(ts().every((x) => x >= from + wait), '다시 켜도 그대로다');
  const L = await import('../src/pwrotate/ledger.js'); const held = async (min) => (await L.attemptState(t.key, { windowMs: 3_600_000, at: from + min * 60_000 })).holdsTotal; assert.deepEqual([await held(1) > 0, await held(61) > 0, await held(60 + wait / 60_000 + 1) > 0], [true, true, false], '시작한 때가 아니라 넣기를 그칠 때부터 한 시간');
});

for (const where of ['이 노드', '법인 엣지']) test(`⑤ 변경 도중에 포탈이 다시 켜진 서버를 1분 뒤 검증해 확정했다(${where}) — 하루 뒤의 자동 재검증이 그 값을 ‘확인되지 않은 값’ 이라며 빼지 않는다 · 확정한 뒤에 답을 잃은 값은 여전히 뺀다`, async () => {
  // 보류의 시각(시한의 끝)이 확정한 때보다 뒤라, 이미 확인된 값을 '그 뒤에 답을 잃은 값' 으로 보던 것(7차 재현)
  const edge = where === '법인 엣지'; await reset({ tryWindowMin: 60, perAccountTries: 2, reverifyHours: 24, waves: [100] }); resetJobs();
  const t = lin(edge ? 'put-edge' : 'put-here', edge ? { exec: 'edge:e1' } : {}); const sv = put(t, { acc: { app: C[0], root: C[1] }, sudo: 'ok', hash: true }); const L = await import('../src/pwrotate/ledger.js');
  const turn = async (start, make) => { const r = await start(); if (edge) await B.edgeTurn('e1', make); return r; }; const whole = async (start) => { await (await turn(start)).done; };
  /** 답이 중앙에 닿기 전에 포탈이 꺼졌다 켜진다. `ends` 의 함수는 앞 실행을 끝낸다(꺼진 프로세스의 것 — 시험이 끝날 때, 실패했을 때도 부른다: 두면 그 실행의 시한까지 시험이 끝나지 않는다). */
  const ends = [];
  const restart = async () => { R._resetRunnerForTest(); resetJobs(); X._setChannelsForTest(() => ({ guest: chan('guest') })); await R.recover(); };
  const cutOff = async (start, step) => {
    if (edge) { const r = await turn(start, async (_job, targets) => { await X.runBatch({ mode: step === 'change' ? 'change' : 'verify', targets }, { concurrency: 1 }); return undefined; }); await restart(); ends.push(() => { r.done.catch(() => {}); }); return; }
    let hit; let free; const at = new Promise((r) => { hit = r; }); const hold = new Promise((r) => { free = r; }); let n = 0; const stop = async () => { hit(); await hold; };
    X._setChannelsForTest(() => { const g = chan('guest'); return { guest: { ...g, open: async (...a) => { const r = await g.open(...a); if (step === 'verify') await stop(); if (r.session) { const { change } = r.session; r.session.change = async (x) => { const y = await change(x); n += 1; if (n === 2) await stop(); return y; }; } return r; } } }; });
    ends.push(() => { free(); }); const run = start(); await at; await restart(); ends.push(async () => { await (await run).done.catch(() => {}); });
  };
  try {
  const o = await mk(`적은 때 ${where}`, [t], { accounts: { linuxLogin: ['app'], root: true, loginSelf: true }, candidates: [C[0], C[1]] }); await whole(() => R.startPrecheck(o.id, {})); await plan(o.id);
  await cutOff(() => R.startWave(o.id, { by: 'alice', ackAttention: true }), 'change'); assert.deepEqual([st(o.id, t)[0], holds(t) > 0, sv.changed.length], ['sent', true, 2], '전제 — 두 계정이 바뀌었는데 결과를 받지 못했다');
  age(60_000); await whole(() => R.startVerify(o.id)); assert.deepEqual([st(o.id, t), B.led(t.key, 'app').phase, B.led(t.key, 'root').phase], [['changed', ''], 'verified', 'verified']);
  assert.ok(db.all('SELECT ts FROM attempt_holds WHERE key = ?', t.key).every((h) => h.ts > Date.now()), '전제 — 남은 보류의 시각은 아직 앞날이다'); assert.ok(holds(t) > 0);
  age(25 * HOUR); await whole(() => R.startVerify(o.id, { re: true, auto: true })); assert.match(memo(o.id, t), /^재검증 통과 /, memo(o.id, t));
  // 확정한 뒤에 다시 보낸 값의 답을 잃었다 — 자동으로는 다시 보내지 않는다
  age(25 * HOUR); await cutOff(() => R.startVerify(o.id, { re: true }), 'verify'); age(25 * HOUR); sv.log.length = 0; await (await R.startVerify(o.id, { re: true, auto: true })).done;   // 보낼 것이 없다 — 엣지에 묶음도 가지 않는다
  assert.match(memo(o.id, t), /^재검증 안 함\(root, app\) — 앞서 거부됐거나 확인되지 않은 값이라/); assert.equal(sv.log.some((x) => x.startsWith('guest:app/')), false, sv.log.join(' ')); assert.equal((await L.attemptState(t.key, { windowMs: 1 })).holdsTotal, 0);
  } finally { for (const f of ends) await f(); }
});

test('⑤ 보내는 사이에 다른 줄에서 그 값이 통했어도, 끝내 답을 받지 못한 시도는 그 뒤의 일이다 — 답을 기다리기를 그친 때로 견준다(결과로 정리할 때도 · 묶음째 끝날 때도)', async () => {
  const L = await import('../src/pwrotate/ledger.js'); const Hd = await import('../src/pwrotate/holds.js'); const fp = await L.fingerprint(C[2]); const T0 = Date.now() - HOUR; const at = (min) => T0 + min * 60_000; let n = 0;
  for (const how of ['settle', 'touch']) for (const [good, want] of [[5, true], [15, false]]) {   // 보냄 0분 · 다른 줄에서 통함 5분(또는 15분) · 답을 기다리기를 그침 10분
    n += 1; const key = `bm:wait${n}`; const batch = `b${n}`; db.tx(() => Hd.placeHoldsSync(db, batch, 'op-x', [{ key, account: 'app', fp, kind: 'login' }], at(0), 3 * 60_000)); db.run('INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,?,?,?,?)', at(good), key, 'app', fp, 'ok', 'op-y');
    db.tx(() => (how === 'settle' ? Hd.settleHoldsSync(db, batch, 'op-x', key, [{ account: 'app', fp, kind: 'unclear' }], [], at(10)) : Hd.touchHoldsSync(db, batch, at(10))));
    const no = await L.autoHold(key, new Set(), 'linux'); assert.equal(no('app', fp, false), want, `${how} — ${good}분에 통함`);
  }
});

test('⑥ 재검증에서 거부된 서버의 상태를 적다가 끊겼다 — 말없이 끝나지 않는다: 거부 표지가 남고, 확인하지 못했다고 메모로 말하며, 그 값을 다시 보내지 않는다', async () => {
  await reset({ reverifyHours: 24 }); const [a, b] = [lin('q1'), lin('q2')]; const srv = [a, b].map((t) => put(t, { acc: { root: C[0] } })); const o = await mk('끊김', [a, b]); await precheck(o.id); await plan(o.id); await wave(o.id); assert.deepEqual([st(o.id, a)[0], st(o.id, b)[0]], ['changed', 'changed']); age(HOUR);
  srv[0].acc.root = 'Someone-Changed-1!'; const run = db.run; let cut = 0; db.run = function patched(sql, ...x) { if (/UPDATE op_targets SET state = \S+, reason/.test(sql)) { cut += 1; throw Object.assign(new Error('디스크 가득(시험)'), { code: 'ERR_SQLITE_ERROR' }); } return run.call(this, sql, ...x); };
  try { await tick(o.id); } finally { db.run = run; } assert.equal(cut, 1, '전제 — 상태를 적다가 끊겼다');
  assert.deepEqual([st(o.id, a)[0], !!db.get('SELECT 1 AS x FROM ledger_stale WHERE key = ?', a.key)], ['changed', true], '거부는 남았다'); assert.match(memo(o.id, a), LOST); assert.match(memo(o.id, b), /^재검증 통과 /);
  srv[0].log.length = 0; age(HOUR); assert.equal(await tick(o.id).catch(() => 'done'), true); assert.deepEqual(srv[0].log, [], '같은 값을 다시 보내지 않는다');
});

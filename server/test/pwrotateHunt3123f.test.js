/**
 * v3.141 점검 — **답을 받지 못한 로그인 시도**(보류 · `pwrotate/holds.js`)와 시도 예산.
 *
 * 재현한 결함
 *  E1  엣지 회신이 사라지거나 포탈이 묶음 도중 재시작하면 실제로 나간 거부가 시도 기록에 남지 않아, 다시 점검할 때마다 같은 후보를 또 넣었다(계정당 상한 2회인데 한 시간에 8회).
 *  H6  같은 서버가 두 통로(VM 게스트 · 서버 등록부)로 들어 있으면 시도 상한이 통로마다 따로라 같은 OS 계정에 두 배가 나갔다.
 *  A10 이 서버에서 실제로 맞았던 값이 (계정이 잠깐 잠겨) 한 번 거부되면 시도 기록이 지워지는 90일 동안 다시 넣지 않았다.
 * 서버에 접속하지 않는다(가짜 통로 · 가짜 엣지 — `_pwBox.js`).
 */
import './_isolateConfig.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox, CANDS, HOUR } from './_pwBox.js';

const B = await pwBox('pwr3123f');
const { O, R, X, L, db, servers, lin, idr, put, reset, mk, row, st, pre, led, age, precheck, plan, wave, verify, edgeTurn } = B;
const H = await import('../src/pwrotate/holds.js');
const { pickTries } = O;
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const EDGE = { exec: 'edge:edge-a' };
const rooted = (pw = CANDS[0], o = {}) => ({ acc: { root: pw }, ...o });
const ROOT = { accounts: { linuxLogin: ['root'], loginSelf: false, root: true } };
const rejects = (t, acc = 'root') => (servers.get(t.ip).log || []).filter((x) => x.includes(`:${acc}/`)).length;
const holds = (t) => db.all('SELECT account, kind FROM attempt_holds WHERE key = ? ORDER BY id', t.key).map((h) => `${h.account}/${h.kind}`);
/** 엣지가 실제로 돌았는데 회신이 사라졌다(회신 시한이 지났다). */
const lostTurn = () => edgeTurn('edge-a', null, { lose: true });

/* ── 순수 판정 ── */

test('시도 상한은 거부 + 보류로 본다 — 보류 때문에 한 번도 넣지 못하면 holdHit 로 알린다(불일치라고 하지 않는다)', () => {
  const values = ['a', 'b', 'c'].map((fp) => ({ account: null, fp, value: `v-${fp}` }));
  const S = (o = {}) => ({ rejectsByAccount: new Map(), rejectsTotal: 0, rejected: new Set(), rejectedRecent: new Set(), holdsByAccount: new Map(), holdsTotal: 0, okBefore: new Set(), ...o });
  const go = (s, o = {}) => { const r = pickTries({ accounts: ['root'], values, st: S(s), limit: { perAccount: 2, perTarget: 3 }, ...o }); return [r.tries.map((t) => t.fp).join(''), r.budgetHit, r.holdHit]; };
  assert.deepEqual(go({}), ['ab', true, false]);
  assert.deepEqual(go({ holdsByAccount: new Map([['root', 1]]), holdsTotal: 1 }), ['a', true, false], '보류 하나는 거부 하나로 센다');
  assert.deepEqual(go({ holdsByAccount: new Map([['root', 2]]), holdsTotal: 2 }), ['', true, true]);
  assert.deepEqual(go({ holdsTotal: 3 }), ['', true, true], '다른 계정의 보류도 서버당 상한에 든다');
  assert.deepEqual(go({ rejectsByAccount: new Map([['root', 2]]), rejectsTotal: 2 }), ['', true, false], '거부만으로 찬 상한은 보류 탓이 아니다');
  assert.deepEqual(go({ rejectsByAccount: new Map([['root', 1]]), rejectsTotal: 1, holdsByAccount: new Map([['root', 1]]), holdsTotal: 1 }), ['', true, true]);
  // 사전 점검에서 맞은 조합도 보류가 상한만큼 쌓였으면 더 넣지 않는다
  const combo = { a: 'root', fp: 'b' };
  assert.deepEqual(go({ holdsByAccount: new Map([['root', 1]]), holdsTotal: 1 }, { combo }), ['b', false, false]);
  assert.deepEqual(go({ holdsByAccount: new Map([['root', 2]]), holdsTotal: 2 }, { combo }), ['', true, true]);
});

test('맞았던 적이 있는 값은 시도 창이 지나면 한 번 다시 넣는다 — 맞은 적 없는 거부 값은 지금처럼 다시 넣지 않는다', () => {
  const values = ['a', 'b'].map((fp) => ({ account: null, fp, value: `v-${fp}` }));
  const both = new Set(['root\na', 'root\nb']);
  const go = (o) => pickTries({ accounts: ['root'], values, limit: { perAccount: 2, perTarget: 3 }, st: { rejectsByAccount: new Map(), rejectsTotal: 0, rejected: both, ...o } }).tries.map((t) => t.fp).join('');
  assert.equal(go({ rejectedRecent: new Set(), okBefore: new Set(['root\nb']) }), 'b');
  assert.equal(go({ rejectedRecent: new Set(['root\nb']), okBefore: new Set(['root\nb']) }), '', '창 안에서는 넣지 않는다');
  assert.equal(go({ rejectedRecent: new Set(), okBefore: new Set() }), '');
  assert.equal(go({}), '', '근거 칸이 없는 옛 입력은 엄격한 쪽');
});

test('답을 못 받은 한 걸음 — 시한 · 통신 오류 · 잠금 표지면 그 하나만 남기고, 닿지 못함(연결 전) · 다 답을 받은 결과면 남기지 않는다', () => {
  const input = { tries: [{ account: 'root', fp: 'f1' }, { account: 'root', fp: 'f2' }, { account: 'admin', fp: 'f1' }], rootTries: [{ fp: 'r1' }, { fp: 'r2' }] };
  const un = (res) => H.tallyOf('precheck', input, { attempts: [], ...res }).keep.map((x) => `${x.account}/${x.fp}`);   // 옛 판본 엣지의 결과(attemptsAll 없음)
  assert.deepEqual(un({ state: 'unreachable', reason: 'timeout', survey: { login: 'timeout' } }), ['root/f1']);
  assert.deepEqual(un({ state: 'unreachable', reason: 'timeout', survey: null }), ['root/f1'], '시한에 끊겨 점검 기록이 없는 결과');
  assert.deepEqual(un({ state: 'unreachable', reason: 'lockout', survey: { login: 'lockout' }, attempts: [{ account: 'root', fp: 'f1', result: 'reject' }] }), ['root/f2'], '앞의 거부는 시도 기록에 남았다');
  assert.deepEqual(un({ state: 'unreachable', reason: 'network', survey: { login: 'error' } }), ['root/f1']);
  assert.deepEqual(un({ state: 'unreachable', reason: 'network', survey: { login: 'unreachable' } }), []);
  assert.deepEqual(un({ state: 'unreachable', reason: 'hostkey', survey: { login: 'hostkey' } }), []);
  const ok = [{ account: 'admin', fp: 'f1', result: 'ok' }];
  assert.deepEqual(un({ state: 'unreachable', reason: 'unknown-escalation', survey: { login: 'ok' }, attempts: [...ok, { account: 'su:root', fp: 'r1', result: 'reject' }] }), ['su:root/r2'], '승격을 확인하지 못했다');
  assert.deepEqual(un({ state: 'excluded', reason: 'no-escalation', survey: { login: 'ok' }, attempts: ok }), []);
  assert.deepEqual(un({ state: 'mismatch', reason: 'auth-reject', survey: { login: 'reject' }, attempts: [{ account: 'root', fp: 'f1', result: 'reject' }] }), []);
  const vin = { verify: [{ account: 'root', fp: 'n1' }, { account: 'admin', fp: 'n2' }], via: { account: 'ops', fp: 'v1' } };
  const uv = (res) => H.tallyOf('verify', vin, res).keep.map((x) => `${x.account}/${x.fp}`);
  assert.deepEqual(uv({ state: 'changed', accounts: [{ account: 'root', login: 'ok' }, { account: 'admin', login: 'ok' }], via: { account: 'ops', login: 'ok' } }), []);
  assert.deepEqual(uv({ state: 'verify-pending', accounts: [{ account: 'root', login: 'ok' }, { account: 'admin', login: 'timeout' }], via: { account: 'ops', login: 'ok' } }), ['admin/n2']);
  assert.deepEqual(uv({ state: 'verify-pending', accounts: [{ account: 'root', login: 'unreachable' }] }), []);
  assert.deepEqual(uv({ state: 'verify-pending', accounts: [{ account: 'root', login: 'error' }, { account: 'admin', login: 'error' }], via: { account: 'ops', login: 'reject' } }), [], '경유가 거부돼 두 계정의 값은 넣지 않았다');
  assert.deepEqual(uv({ state: 'verify-pending', accounts: [{ account: 'root', login: 'timeout' }], via: { account: 'ops', login: 'timeout' } }), ['ops/v1'], '경유를 여는 데서 답이 없었다 — 그 뒤의 값은 넣지 않았다');
  assert.deepEqual(uv({ state: 'verify-pending', accounts: [{ account: 'root', login: 'unreachable' }], via: { account: 'ops', login: 'unreachable' } }), [], '경유 주소에 닿지 못했다 — 아무것도 넣지 않았다');
  assert.deepEqual(uv({ state: 'verify-pending', accounts: [{ account: 'root', login: 'timeout' }] }), ['ops/v1', 'root/n1'], '경유가 어떻게 됐는지 알리지 않는 옛 엣지(v3.118 이전) — 어디서 답이 끊겼는지 모르므로 둘 다 센다');
  assert.deepEqual(uv({ state: 'verify-pending', accounts: [] }), ['root/n1', 'admin/n2', 'ops/v1'], '아무 답도 없다');
});

/* ── 엣지 회신이 사라짐 ── */

test('엣지 회신이 사라진 점검을 되풀이해도 계정당 상한을 넘지 않는다 — 그 서버는 접속하지 않고 이유를 알린다', async () => {
  await reset(); const t = lin('ho1', EDGE); put(t, rooted('Not-A-Candidate-9!'));
  const o = await mk('ho1', [t], { ...ROOT, candidates: CANDS.slice(0, 4) });
  for (let i = 0; i < 4; i += 1) {
    const p = await R.startPrecheck(o.id).catch((e) => ({ err: e }));
    assert.equal(p.err, undefined);
    if (i < 1) { await lostTurn(); }
    await p.done;
  }
  assert.equal(rejects(t), 2, '계정당 상한 2회 — 예전에는 8회');
  assert.deepEqual(pre(o.id, t), ['unreachable', 'try-hold']);
  assert.ok(B.st && O && (await import('../src/pwrotate/classify.js')).REASONS['try-hold'], '사유 문구가 있다');
  // 시도 창이 지나면 이어 간다 — 답을 못 받은 값부터(틀렸는지 모른다)
  age(HOUR);
  const p2 = await R.startPrecheck(o.id); await edgeTurn('edge-a'); await p2.done;
  assert.equal(rejects(t), 4); assert.deepEqual(pre(o.id, t), ['mismatch', 'budget']);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM attempts WHERE key = ?', t.key).n, 2, '답을 받은 거부만 시도 기록에 남는다');
});

test('회신이 사라진 점검은 "엣지가 결과를 보내지 않음" 으로 보인다 — 앞서 통과한 서버의 통과는 지우지 않는다', async () => {
  await reset(); const a = lin('ho2a', EDGE); const b = lin('ho2b', EDGE); put(a, rooted()); put(b, rooted());
  const o = await mk('ho2', [a, b], ROOT);
  let p = await R.startPrecheck(o.id, { keys: [a.key] }); await edgeTurn('edge-a'); await p.done;
  assert.deepEqual(pre(o.id, a), ['pending', '']);
  p = await R.startPrecheck(o.id, { all: true }); await lostTurn(); await p.done;
  assert.deepEqual(pre(o.id, a), ['pending', ''], '앞서 통과한 결과는 그대로');
  assert.deepEqual(pre(o.id, b), ['unreachable', 'edge-unknown']);
});

test('엣지가 시작하지 않은 묶음 · 결과가 온 묶음의 보류는 남지 않는다', async () => {
  await reset(); const t = lin('ho3', EDGE); put(t, rooted());
  const o = await mk('ho3', [t], ROOT);
  let p = await R.startPrecheck(o.id); await edgeTurn('edge-a', () => ({ ok: false, notStarted: true, error: 'x' })); await p.done;
  assert.deepEqual(holds(t), []);
  p = await R.startPrecheck(o.id); await edgeTurn('edge-a'); await p.done;
  assert.deepEqual([holds(t), pre(o.id, t)], [[], ['pending', '']]);
});

test('보내기 직전에 이미 적혀 있다 — 이 노드에서 도는 도중 포탈이 죽어도 상한 산수가 이어진다', async () => {
  await reset(); const t = lin('ho4'); let seen = null;
  put(t, rooted()); servers.get(t.ip).down = false;
  const o = await mk('ho4', [t], { ...ROOT, candidates: CANDS });
  X._setChannelsForTest(() => ({ guest: { async open() { seen = holds(t); throw new Error('연결이 끊겼습니다(시험)'); } } }));
  await precheck(o.id);
  assert.deepEqual(seen, ['root/login', 'root/login'], '넣을 수 있는 후보 2개가 먼저 적혀 있다');
});

test('변경 묶음의 보류에는 새 값의 확인도 들어간다 — 결과를 받으면 남기지 않는다', async () => {
  await reset(); const t = lin('ho5', EDGE); put(t, rooted());
  const o = await mk('ho5', [t], ROOT); let p = await R.startPrecheck(o.id); await edgeTurn('edge-a'); await p.done; await plan(o.id);
  const w = await R.startWave(o.id, { by: 'alice' }); await lostTurn(); await w.done;
  assert.deepEqual(st(o.id, t), ['sent', 'edge-unknown']); assert.deepEqual(holds(t), ['root/login', 'root/verify']);
  p = await R.startVerify(o.id); await edgeTurn('edge-a'); await p.done;
  assert.deepEqual([st(o.id, t), holds(t)], [['changed', ''], []], '새 값이 맞다고 확인된 계정의 보류는 함께 지운다');
});

test('검증도 답 없이 되풀이하지 않는다 — 상한만큼 답이 없으면 시도 창이 지날 때까지 보내지 않고 수를 알린다', async () => {
  await reset(); const t = lin('ho6', EDGE); put(t, rooted());
  const o = await mk('ho6', [t], ROOT); let p = await R.startPrecheck(o.id); await edgeTurn('edge-a'); await p.done; await plan(o.id);
  const w = await R.startWave(o.id, { by: 'alice' }); await lostTurn(); await w.done;
  assert.deepEqual(await R.verifiable(await B.op(o.id)), { ready: 1, waiting: 0, moving: 0, again: 0 });
  p = await R.startVerify(o.id); await lostTurn(); await p.done;
  assert.deepEqual(await R.verifiable(await B.op(o.id)), { ready: 0, waiting: 1, moving: 0, again: 0 });
  const e = await R.startVerify(o.id).catch((x) => x); assert.equal(e.status, 400); assert.equal(e.waiting, 1);
  db.run('UPDATE attempt_holds SET ts = ts - ?', HOUR);
  p = await R.startVerify(o.id); await edgeTurn('edge-a'); await p.done; assert.deepEqual(st(o.id, t), ['changed', '']);
});

test('주기 재검증(자동)은 답 없는 시도가 하나라도 남은 서버에 보내지 않는다', async () => {
  await reset(); const t = lin('ho7'); put(t, rooted());
  const o = await mk('ho7', [t], ROOT); await precheck(o.id); await plan(o.id); await wave(o.id);
  db.run("INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?,?,?,?,?,?,'verify')", Date.now(), 'x', o.id, t.key, 'root', 'f');
  const n = servers.get(t.ip).log.length;
  const e = await R.startVerify(o.id, { re: true, auto: true }).catch((x) => x); assert.equal(e.status, 400);
  assert.equal(servers.get(t.ip).log.length, n);
  const r = await R.startVerify(o.id, { re: true }); await r.done; assert.equal(servers.get(t.ip).log.length, n + 1, '사람이 누른 재검증은 상한까지 보낸다');
});

/* ── 짝(같은 서버의 다른 통로) ── */

test('같은 서버가 두 통로로 들어 있으면 시도 상한을 함께 쓴다 — 짝의 값 · 지문은 읽지 않는다', async () => {
  await reset(); const vm = lin('tw1'); const bm = { ...lin('tw1b'), key: 'bm:tw1', kind: 'bm-linux', channel: 'ssh', ip: vm.ip };
  vm.twin = { key: bm.key, name: 'bm' }; bm.twin = { key: vm.key, name: 'vm' };
  put(vm, rooted('Not-A-Candidate-9!'));
  const o = await mk('tw1', [vm, bm], { ...ROOT, candidates: CANDS });
  await precheck(o.id);
  assert.equal(rejects(vm), 2, '그 서버의 root 에 나간 거부 — 예전에는 4회');
  assert.deepEqual([pre(o.id, vm)[0], pre(o.id, bm)[0]].sort(), ['mismatch', 'mismatch']);
  assert.equal(db.get('SELECT COUNT(DISTINCT key) AS n FROM attempts').n >= 1, true);
});

/* ── 맞았던 값 ── */

test('원장의 현재 값이 계정이 잠깐 잠겨 거부됐어도, 시도 창이 지나면 다음 회차가 그 값을 다시 넣는다', async () => {
  await reset(); const t = lin('ok1'); put(t, rooted());
  const o = await mk('ok1', [t], ROOT); await precheck(o.id); await plan(o.id); await wave(o.id); assert.deepEqual(st(o.id, t), ['changed', '']);
  const real = servers.get(t.ip).acc.root; servers.get(t.ip).acc.root = 'locked-by-someone';   // 맞는 값인데 거부되는 동안(다른 시스템이 계정을 잠갔다)
  const re = await R.startVerify(o.id, { re: true, auto: true }); await re.done; assert.deepEqual(st(o.id, t), ['check', 'verify-reject']);
  servers.get(t.ip).acc.root = real; await R.closeOp(o.id);
  const o2 = await mk('ok1-b', [t], { ...ROOT, candidates: CANDS.slice(1, 3) });
  servers.get(t.ip).log.length = 0; await precheck(o2.id);
  assert.notDeepEqual(pre(o2.id, t), ['pending', ''], '창 안에서는 거부된 값을 다시 넣지 않는다');
  age(HOUR); servers.get(t.ip).log.length = 0; await precheck(o2.id);
  assert.deepEqual(pre(o2.id, t), ['pending', '']); assert.equal(servers.get(t.ip).log.length, 1, '원장의 값 한 번으로 들어간다');
});

test('맞은 적이 없는 후보는 창이 지나도 다시 넣지 않는다(지금까지의 규칙 그대로)', async () => {
  await reset(); const t = lin('ok2'); put(t, rooted('Not-A-Candidate-9!'));
  const o = await mk('ok2', [t], { ...ROOT, candidates: CANDS.slice(0, 2) }); await precheck(o.id); assert.equal(rejects(t), 2);
  age(HOUR); await precheck(o.id); assert.equal(rejects(t), 2); assert.deepEqual(pre(o.id, t), ['mismatch', 'no-candidate']);
});

/* ── 저장 ── */

test('보류에는 값이 없고, 오래된 줄은 새로 적을 때 정리된다', async () => {
  await reset(); const cols = db.all('PRAGMA table_info(attempt_holds)').map((c) => c.name).sort();
  assert.deepEqual(cols, ['account', 'batch', 'fp', 'id', 'key', 'kind', 'op_id', 'put_at', 'ts']);
  db.run("INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?,?,?,?,?,?,'login')", Date.now() - 91 * 86_400_000, 'old', 'op', 'k', 'root', 'f');
  db.tx(() => H.placeHoldsSync(db, 'b1', 'op', [{ key: 'k2', account: 'root', fp: 'f', kind: 'login' }]));
  assert.deepEqual(db.all("SELECT batch FROM attempt_holds WHERE batch IN ('old','b1')").map((r) => r.batch), ['b1']);
  assert.ok(H.HOLD_KEEP_MS > (await import('../src/pwrotate/settings.js')).LIMITS.tryWindowMin[1] * 60_000, '시도 창의 최대값보다 오래 둔다');
  H.dropHoldsSync(db, 'b1');
});

test('장비(iDRAC)도 같다 — 회신이 사라지면 같은 값을 상한까지만 넣는다', async () => {
  await reset(); const t = idr('ho9', 'root', EDGE); put(t, { acc: { root: 'Not-A-Candidate-9!' } });
  const o = await mk('ho9', [t], { kind: 'idrac', candidates: CANDS });
  for (let i = 0; i < 3; i += 1) { const p = await R.startPrecheck(o.id); if (i < 1) { await lostTurn(); } await p.done; }
  assert.equal(rejects(t), 2); assert.deepEqual(pre(o.id, t), ['unreachable', 'try-hold']);
  void led; void verify; void row;
});

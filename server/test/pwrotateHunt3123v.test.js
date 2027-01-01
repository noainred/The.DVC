import './_isolateConfig.js';
/**
 * pwrotateHunt3123v.test.js — v3.141: 2차 반증이 찾은 점검 차단기 · 승인 · 보호 설정 · 새 값 · 재검증 예약 · 성능의 결함.
 *   ① 시작한 대수  ② 멈춘 주기 재검증  ③ 단일 비밀번호의 범위  ④ 사라진 추가 계정  ⑤ 계정별 점검 차단기  ⑥ 허용 시간 창  ⑦ 승인 없는 상한  ⑧ '살펴봤고 넘어갑니다' 의 표지
 *   ⑨ 설정 약화 요청 합치기  ⑩ 4초마다 읽는 조회
 * 가짜 통로 · 가짜 엣지만 쓴다(`_pwBox.js` · 데이터 소스 live). 라우트는 핸들러만 부른다(게이트의 시험은 `pwrotateNext3118d`).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

process.env.AUTH_ENABLED = 'true';
const B = await pwBox('pwhunt3123v', { source: 'live' });
const { O, R, X, St, db, C, lin, win, idr, put, reset, mk, row, st, pre, led, val, precheck, plan, wave, verify, op } = B;
fs.writeFileSync(path.join(B.tmp, 'settings-owners.txt'), 'alice\nbob\n');
fs.writeFileSync(path.join(B.tmp, 'users.json'), JSON.stringify({ users: ['alice', 'bob'].map((username) => ({ username, role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' })) }));

const { approvalNeed } = await import('../src/pwrotate/approval.js');
const RT = await import('../src/routes/admin/pwrotate.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const chains = new Map();
{ const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
/** 핸들러만 부른다 — { code, body }. */
async function call(key, { id = '', body = {}, query = {}, user = 'alice' } = {}) {
  const [m, p] = key.split(' ');
  const res = { code: 200, headers: {}, body: null, status(c) { this.code = c; return this; }, set(k, v) { this.headers[k] = v; return this; }, json(b) { this.body = b; return this; } };
  await chains.get(key).at(-1)({ method: m.toUpperCase(), route: { path: p }, body, params: { id }, query, user: { username: user }, ip: '127.0.0.1' }, res); return res;
}
const OPS = '/pwrotate/ops/:id';
const audits = () => fs.readdirSync(B.tmp).filter((n) => /^audit/.test(n)).map((n) => fs.readFileSync(path.join(B.tmp, n), 'utf8')).join('\n').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
const auditsOf = (target) => audits().filter((a) => a.target === target).map((a) => a.detail);
const until = async (fn) => { for (let i = 0; i < 600; i += 1) { if (await fn()) return; await new Promise((r) => { setTimeout(r, 5); }); } throw new Error('기다린 일이 일어나지 않았습니다(시험)'); };
const idle = (id) => until(() => !R.isRunning(id));
const real = Date.now; const clock = { off: 0 };
/** 시계를 옮긴다(`clock.off` 밀리초를 더한다) — fn 이 끝나면 되돌린다. */
const stillClock = (fn) => withClock(() => { const t = real(); Date.now = () => t + clock.off; return fn(); });   // 옮길 때만 가는 시계
const withClock = async (fn) => { clock.off = 0; Date.now = () => real() + clock.off; try { return await fn(); } finally { Date.now = real; } };
const ROOT = { accounts: { linuxLogin: ['root'] } };                         // root 로 바로 들어가 root 를 바꾼다
const ready = async (name, rows, extra = ROOT) => { const o = await mk(name, rows, extra); await precheck(o.id); await plan(o.id); return o.id; };
/** 한 법인의 Linux n 대(root 가 후보 1번). */
const fleet = (corp, n, o = {}, sv = {}) => Array.from({ length: n }, (_, i) => { const t = lin(`${corp}-${i}`, { corp, corpName: `법인 ${corp}`, vcenterId: corp, ...o }); put(t, { acc: { root: C[0] }, log: [], ...sv }); return t; });
const srv = (t) => B.servers.get(t.ip);
const lose = (t) => { const sv = srv(t); sv.change = () => { sv.down = true; return 'lost'; }; return sv; };   // 변경 명령을 받은 뒤 끊긴다 — 결과 모름

/* ═══ ① 시작한 대수 ═══ */

test('① 점검 · 검증의 ‘시작한 대수’ 는 실제로 보낸 대수다 — 실행할 곳을 정하지 못해 넣지 않은 서버는 stuck 으로 따로 답하고 감사에도 적는다', async () => {
  await reset(); const rows = fleet('v-st', 3); const [a, b, c] = rows; const o = await mk('시작한 대수', rows, ROOT); const none = (list) => R._setExecNowForTest(async () => (t) => (list.includes(t.key) ? { reason: 'exec-unverified' } : null));
  none([a.key, b.key]); let r = await call(`post ${OPS}/precheck`, { id: o.id }); assert.deepEqual([r.code, r.body], [200, { ok: true, started: 1, stuck: 2 }]); await idle(o.id);
  assert.deepEqual([rows.map((t) => srv(t).log.length > 0), pre(o.id, a), pre(o.id, c)[0]], [[false, false, true], ['unreachable', 'exec-unverified'], 'pending']); assert.equal(auditsOf(o.id).at(-1), '1대(읽기 전용) · 실행할 곳을 정하지 못해 보내지 않음 2대');
  none([]); r = await call(`post ${OPS}/precheck`, { id: o.id }); assert.deepEqual(r.body, { ok: true, started: 2, stuck: 0 }); await idle(o.id); assert.equal(auditsOf(o.id).at(-1), '2대(읽기 전용)', '없으면 적지 않는다');
  await plan(o.id); rows.forEach(lose); await wave(o.id); assert.deepEqual(rows.map((t) => st(o.id, t)[0]), ['sent', 'sent', 'sent']); rows.forEach((t) => { srv(t).down = false; srv(t).log.length = 0; });
  none([a.key]); r = await call(`post ${OPS}/verify`, { id: o.id }); assert.deepEqual(r.body, { ok: true, started: 2, stuck: 1, waiting: 0, moving: 0 }); await idle(o.id); assert.deepEqual(rows.map((t) => srv(t).log.length > 0), [false, true, true]); assert.equal(auditsOf(o.id).at(-1), '2대 · 실행할 곳을 정하지 못해 보내지 않음 1대');
  none(rows.map((t) => t.key)); r = await call(`post ${OPS}/verify`, { id: o.id }); assert.deepEqual([r.code, r.body.started, r.body.stuck], [200, 0, 1], '한 대도 보내지 못했으면 0대라고 한다'); await idle(o.id);
  // 단계 시작의 감사도 같다(응답의 수는 전부터 보낸 대수다)
  none([]); const more = fleet('v-sw', 3); const id = await ready('단계의 대수', more); none([more[0].key]); r = await call(`post ${OPS}/wave`, { id }); assert.deepEqual([r.code, r.body.count], [200, 2]); await idle(id); R._setExecNowForTest(null);
  assert.equal(auditsOf(id).at(-1), '단계 0 · 2대 · 실행할 곳을 정하지 못해 보내지 않음 1대');
});

/* ═══ ② 멈춘 주기 재검증 ═══ */

test('② 사람이 멈춘 주기 재검증은 다른 서버를 검증해도 되살아나지 않는다 — 그 뒤에 ‘변경됨’ 이 된 서버만 다시 예약한다', async () => withClock(async () => {
  await reset({ reverifyHours: 24, batchSize: 1, concurrency: 1 }); const rows = fleet('v-rs', 4); const late = rows[3]; lose(late); const id = await ready('멈춘 재검증', rows); await wave(id); assert.deepEqual(rows.map((t) => st(id, t)[0]), ['changed', 'changed', 'changed', 'sent']);
  const cfg = async () => (await op(id)).cfg; const tick = async () => { await R.tick(); await idle(id); }; const logs = () => rows.map((t) => srv(t).log.length); const first = (await cfg()).reverifyFrom;
  // 첫 서버를 보는 사이 사람이 멈춘다
  const acc = srv(rows[0]).acc; let n = 0; Object.defineProperty(srv(rows[0]), 'acc', { get() { n += 1; if (n === 1) R.stopOp(id); return acc; } });
  clock.off += 25 * 3_600_000; let was = logs(); await tick(); assert.deepEqual(logs().map((x, i) => x - was[i]), [1, 0, 0, 0]); assert.ok((await cfg()).reverifiedAt, '사람이 멈췄으면 끝난 것으로 둔다');
  srv(late).down = false; await verify(id); assert.equal(st(id, late)[0], 'changed'); const v = await cfg(); assert.deepEqual([v.reverifiedAt, v.reverifyTries, v.reverifyFrom], [null, 0, first], '늦게 확인된 서버는 하루 뒤에 본다');
  was = logs(); for (let k = 0; k < 4; k += 1) { clock.off += 26 * 3_600_000; await tick(); } assert.deepEqual(logs().map((x, i) => x - was[i]), [0, 0, 0, 1], '멈춘 나머지에는 로그인하지 않는다'); assert.ok((await cfg()).reverifiedAt);
  // 사람이 누르는 재검증은 그 서버들도 본다(자동만 멈춘 것이다)
  was = logs(); await verify(id, { re: true }); assert.deepEqual(logs().map((x, i) => x - was[i]), [1, 1, 1, 1]);
}));

test('② 다섯 번 다 쓰고 끝난 재검증도 같다 · 끝난 뒤에 새로 ‘변경됨’ 이 된 서버가 없으면 예약을 되살리지 않는다', async () => withClock(async () => {
  await reset({ reverifyHours: 24 }); const rows = fleet('v-rt', 4); const late = rows[3]; lose(late); const id = await ready('다 쓴 재검증', rows); await wave(id); const cfg = async () => (await op(id)).cfg; const tick = async () => { await R.tick(); await idle(id); }; const logs = () => rows.map((t) => srv(t).log.length);
  for (const t of rows.slice(1, 3)) srv(t).down = true;
  clock.off += 25 * 3_600_000; for (let k = 0; k < 8 && !(await cfg()).reverifiedAt; k += 1) { await tick(); clock.off += 300 * 3_600_000; }
  assert.equal((await cfg()).reverifyTries, R.REVERIFY_TRIES); rows.slice(1, 3).forEach((t) => { srv(t).down = false; });
  // 늦은 서버가 아직 닿지 않는다 — 검증을 눌러도 새로 바뀐 것이 없다
  await verify(id); assert.equal(st(id, late)[0], 'sent'); assert.ok((await cfg()).reverifiedAt, '새로 확인된 서버가 없으면 그대로 끝나 있다');
  srv(late).down = false; clock.off += 2 * 3_600_000; await verify(id); assert.equal(st(id, late)[0], 'changed'); assert.equal((await cfg()).reverifiedAt, null);
  const was = logs(); for (let k = 0; k < 4; k += 1) { clock.off += 26 * 3_600_000; await tick(); } assert.deepEqual(logs().map((x, i) => x - was[i]), [0, 0, 0, 1]);
}));

test('② 예약 전에 사람이 재검증해 본 서버도, 그 뒤 멈춘 주기 재검증과 함께 끝난 것이다 — 되살아나지 않는다', async () => withClock(async () => {
  await reset({ reverifyHours: 24, batchSize: 1, concurrency: 1 }); const rows = fleet('v-ru', 3); const late = rows[2]; lose(late); const id = await ready('먼저 본 재검증', rows); await wave(id); const logs = () => rows.map((t) => srv(t).log.length);
  clock.off += 3_600_000; await verify(id, { re: true }); assert.equal((await op(id)).cfg.reverifiedAt, null, '하루 뒤의 예약은 그대로다');
  const acc = srv(rows[0]).acc; let n = 0; Object.defineProperty(srv(rows[0]), 'acc', { get() { n += 1; if (n === 1) R.stopOp(id); return acc; } });
  clock.off += 25 * 3_600_000; let was = logs(); await R.tick(); await idle(id); assert.deepEqual([logs().map((x, i) => x - was[i]), !!(await op(id)).cfg.reverifiedAt], [[1, 0, 0], true]);
  srv(late).down = false; await verify(id); assert.equal((await op(id)).cfg.reverifiedAt, null); was = logs(); for (let k = 0; k < 3; k += 1) { clock.off += 26 * 3_600_000; await R.tick(); await idle(id); } assert.deepEqual(logs().map((x, i) => x - was[i]), [0, 0, 1]);
}));

/* ═══ ③ 단일 비밀번호의 범위 ═══ */

test('③ ‘전부 같은 값’ 회차도 다른 범위에 이미 쓴 값을 쓰지 않는다 — 만드는 차례가 달라도 답이 같다', async () => {
  await reset(); const V = 'One-Value-77!aB'; let n = 0;
  const made = async (campaign, corps, singleScope, values) => { const rows = corps.flatMap((c) => fleet(`v-sg-${c}`, 2, { key: undefined })).map((t) => { n += 1; return { ...t, key: `vm:v:${n}` }; }); const o = await mk(campaign, rows, { ...ROOT, method: 'single', singleScope }); await precheck(o.id); return R.makePlan(o.id, { single: { values } }, { by: 'alice' }).then((r) => r.ok, (e) => [e.status, e.code]); };
  const no = [400, 'single-same']; const corp = (c) => ({ [`v-sg-${c}`]: V });
  assert.deepEqual([await made('차례 1', ['a'], 'corp', corp('a')), await made('차례 1', ['b', 'c'], 'all', { '*': V })], [true, no], '법인마다 → 전부');
  assert.deepEqual([await made('차례 2', ['a', 'b'], 'all', { '*': V }), await made('차례 2', ['c'], 'corp', corp('c'))], [true, no], '전부 → 법인마다');
  assert.deepEqual([await made('차례 3', ['a'], 'kind', { 'vm-linux': V }), await made('차례 3', ['b'], 'all', { '*': V })], [true, no], '종류마다 → 전부');
  // 같은 범위(전부와 전부 · 같은 법인)는 나눠 만들 수 있다 — 다른 작전의 값과는 견주지 않는다
  assert.deepEqual([await made('차례 4', ['a'], 'all', { '*': V }), await made('차례 4', ['b'], 'all', { '*': V }), await made('차례 5', ['c'], 'all', { '*': V })], [true, true, true]);
  // 종류가 다른 회차(OS · iDRAC)끼리도 견주지 않는다 — 범위는 종류마다 따로 고른다
  const d = idr('v-sg-d', 'root'); put(d, { acc: { root: C[0] } }); const o = await mk('차례 1', [d], { kind: 'idrac', method: 'single', singleScope: 'all', accounts: {} }); await precheck(o.id); assert.equal((await R.makePlan(o.id, { single: { values: { '*': V } } }, { by: 'alice' })).values, 1);
});

/* ═══ ④ 사라진 추가 계정 ═══ */

const OPSX = { accounts: { linuxLogin: ['admin'], root: true, loginSelf: true, extra: ['ops'] }, candidates: C.slice(0, 2) };
/** admin 으로 들어가 root · admin · ops 를 바꾸는 서버 — 변경 단계에서 ops 가 어떤 계정인지 읽지 못해(only) 그 계정의 새 값만 남거나, ops 의 변경이 실패해 ops · admin 의 새 값이 남는다. */
const extraLeft = async (id, name, only = false) => {
  const t = lin(id, { corp: 'v-xt', corpName: '법인 v-xt', vcenterId: 'v-xt' }); const probe = { escalation: 'sudo-nopasswd' }; const sv = put(t, { acc: { root: C[0], admin: C[1], ops: 'Ops-Old-Value-1!' }, probe, hash: true, log: [], change: (p) => (p.account === 'ops' ? 'error' : 'ok') });
  const o = await mk(name, [t], OPSX); await precheck(o.id); await plan(o.id); if (only) sv.probe = { ...probe, accounts: { root: 'local', admin: 'local', ops: 'unknown' } }; await wave(o.id); sv.probe = probe; sv.change = 'ok'; return { t, sv, id: o.id };
};
const phases = (t) => ['root', 'admin', 'ops'].map((a) => led(t, a)?.phase);

for (const [how, why] of [['missing', '없는 계정'], ['directory', '디렉터리 계정']]) test(`④ 남은 추가 계정이 ${why}이 된 서버는 다시 점검하면 그 계정의 새 값을 거두고 끝난다 — ‘시작할 수 있음’ 으로 붙잡힌 채 되풀이되지 않는다`, async () => {
  await reset(); const { t, sv, id } = await extraLeft(`v-xt-${how}`, `추가 계정 ${how}`, true); assert.deepEqual([st(id, t)[0], phases(t)], ['failed', ['verified', 'verified', 'planned']]); if (how === 'missing') delete sv.acc.ops; else sv.dir = ['ops'];
  // 결함의 모습: 새 값이 남은 채 단계에 들어가면 바꿀 것이 없다
  await R.retryTargets(id, [t.key]); await wave(id); assert.deepEqual(st(id, t), ['failed', 'plan-missing']); await R.retryTargets(id, [t.key]); assert.deepEqual([st(id, t)[0], pre(id, t)[0]], ['pending', null], '점검부터 다시 한다 — 새 값이 모자란 것이 아니라 바꿀 계정이 달라졌다');
  await precheck(id); assert.equal(pre(id, t)[0], 'pending'); assert.deepEqual([led(t, 'ops').plan, phases(t)], [null, ['verified', 'verified', 'none']], '보낸 적 없는 새 값은 거둔다');
  const p = await plan(id); assert.deepEqual([p.values, p.skipped, st(id, t)[0]], [0, 1, 'skipped'], '바꿀 계정은 모두 끝났다'); assert.deepEqual([sv.acc.root, sv.acc.admin], [await val(t, 'root'), await val(t, 'admin')]);
});

test('④ 남은 추가 계정이 사라져도 아직 바꾸지 않은 다른 계정은 그대로 바꾼다 — 끝난 뒤 그 계정의 새 값이 원장에 남지 않는다', async () => {
  await reset(); const { t, sv, id } = await extraLeft('v-xt-rest', '나머지 계정'); assert.deepEqual([st(id, t)[0], phases(t)], ['failed', ['verified', 'planned', 'planned']]); delete sv.acc.ops; const n = sv.changed.length;
  await R.retryTargets(id, [t.key]); await precheck(id, { all: true }); assert.deepEqual(phases(t), ['verified', 'planned', 'none']); await wave(id); assert.deepEqual([st(id, t)[0], sv.changed.slice(n), phases(t)], ['changed', ['admin'], ['verified', 'verified', 'none']]);
});

test('④ 보낸 적이 있는 새 값 · 닿지 못한 점검 · 잠긴 계정의 새 값은 거두지 않는다', async () => {
  await reset(); const { t, sv, id } = await extraLeft('v-xt-keep', '거두지 않는 값', true); delete sv.acc.ops; const keep = led(t, 'ops').plan; assert.ok(keep);
  // 점검이 통과하지 못했으면 계정 목록도 믿지 않는다
  await R.retryTargets(id, [t.key]); sv.down = true; await precheck(id, { all: true }); assert.deepEqual([pre(id, t)[0], led(t, 'ops').plan], ['unreachable', keep]); sv.down = false;
  const was = sv.probe; Object.assign(sv, { probe: { escalation: 'none' }, suBroken: true }); await precheck(id, { all: true }); assert.notEqual(pre(id, t)[0], 'pending'); assert.equal(led(t, 'ops').plan, keep, '권한을 올리지 못한 점검'); Object.assign(sv, { probe: was, suBroken: false });
  // 보냈는데 결과를 모르는 값 — 그 계정이 지금 보이지 않아도 값은 남긴다
  db.run("UPDATE ledger SET phase = 'sent' WHERE key = ? AND account = 'ops'", t.key); await precheck(id, { all: true }); assert.deepEqual([pre(id, t)[0], led(t, 'ops').plan, led(t, 'ops').phase], ['pending', keep, 'sent']);
  // 잠긴 계정은 풀면 바꿀 수 있다
  db.run("UPDATE ledger SET phase = 'planned' WHERE key = ? AND account = 'ops'", t.key); sv.acc.ops = 'Ops-Old-Value-1!'; sv.probe = { ...sv.probe, accounts: { root: 'local', admin: 'local', ops: 'locked' } }; await precheck(id, { all: true }); assert.deepEqual([pre(id, t)[0], led(t, 'ops').plan], ['pending', keep]);
});

test('④ 거둘 계정을 찾을 때 Windows 는 이름의 대소문자를 가리지 않고 Linux 는 가린다', async () => {
  for (const [kind, gone] of [['vm-linux', false], ['vm-windows', true]]) {
    await reset(); const { t, sv, id } = await extraLeft(`v-xt-${kind}`, `대소문자 ${kind}`, true); delete sv.acc.ops; db.run("UPDATE ledger SET account = 'OPS' WHERE key = ? AND account = 'ops'", t.key); db.run('UPDATE op_targets SET kind = ? WHERE op_id = ?', kind, id);
    await R.retryTargets(id, [t.key]); await precheck(id, { all: true }); assert.deepEqual([pre(id, t)[0], led(t, 'OPS').plan === null], ['pending', gone], kind);
  }
});

/* ═══ ⑤ 계정별 점검 차단기 ═══ */

const GUESS = (o = {}) => ({ breaker: { consecutive: 3, sameReason: 5, minSample: 10, failPct: 30 }, batchSize: 5, concurrency: 1, perTargetTries: 5, ...o });
/** 여러 서버가 나눠 쓰는 계정 svc 가 있는 Linux n 대 — 후보는 그 값이 아니다. */
const shared = (corp, n, acc = {}) => fleet(corp, n, {}, { acc: { root: 'Not-A-Candidate-1!', svc: 'Domain-Real-Value-9!', ...acc }, dir: ['svc'] }).map((t) => { srv(t).log = []; srv(t).acc = { ...srv(t).acc }; return t; });
const sentTo = (rows, a) => rows.filter((t) => srv(t).log.some((x) => x.includes(`:${a}/`))).length;   // 그 계정의 값을 받은 서버 수
const SVC = { accounts: { linuxLogin: ['root', 'svc'], root: true, loginSelf: false }, candidates: C.slice(0, 2) };

test('⑤ 한 법인에서 한 대가 통과했어도 거부만 쌓이는 계정에는 더 넣지 않는다 — 다른 계정은 끝까지 가고, 까닭이 회차 메모에 남고, 다시 누르면 끝까지 간다', async () => {
  await reset(GUESS()); const rows = shared('v-ga', 40); srv(rows[0]).acc.root = C[0]; const lucky = [rows[30], rows[35]]; lucky.forEach((t) => { srv(t).acc.root = C[1]; }); const o = await mk('나눠 쓰는 계정', rows, SVC); await precheck(o.id);
  assert.equal(sentTo(rows, 'svc'), 14, '최소 표본 10대를 채운 묶음(5대씩 · 첫 서버는 root 로 통과)까지'); assert.equal(sentTo(rows, 'root'), 40, 'root 는 서버마다 다른 계정이다 — 끝까지 넣는다'); assert.deepEqual([rows[0], ...lucky].map((t) => pre(o.id, t)[0]), ['pending', 'pending', 'pending']);
  assert.deepEqual([pre(o.id, rows[5]), pre(o.id, rows[39])], [['mismatch', 'auth-reject'], ['mismatch', 'budget']], '다 넣어 보지 않은 서버를 다 거부된 서버처럼 적지 않는다'); let v = await op(o.id);
  assert.match(v.note, /^로그인 계정 svc\(14대 거부 · 25대에 넣지 않음\): 먼저 점검한 서버에서 모두 거부돼 더 넣지 않았습니다/); assert.match(v.note, /그대로 계속하려면 점검을 다시 누르세요$/); assert.deepEqual([v.status, v.cfg.guessAcc, v.cfg.guess ?? null], ['idle', { svc: 14 }, null]); for (const c of C) assert.ok(!v.note.includes(c));
  // 확인하고 다시 누른다 — 이번에는 끝까지. 표지는 한 번만 쓴다
  const rest = rows.filter((t) => !srv(t).log.some((x) => x.includes(':svc/'))); assert.equal(rest.length, 26); srv(rows[39]).acc.svc = C[1]; srv(rows[39]).probe = { escalation: 'sudo-nopasswd' }; await precheck(o.id); assert.equal(sentTo(rows, 'svc'), 37); assert.equal(pre(o.id, rows[39])[0], 'pending'); v = await op(o.id); assert.equal(v.cfg.guessAcc ?? null, null); assert.doesNotMatch(v.note || '', /로그인 계정 svc/);
});

test('⑤ 여러 법인에 걸친 계정도 함께 센다 — 넣을 후보가 없어진 서버는 접속도 판정도 하지 않고 점검 전 그대로 둔다', async () => {
  await reset(GUESS()); const corps = Array.from({ length: 8 }, (_, i) => shared(`v-gb${i}`, 6)); const rows = corps.flat(); const o = await mk('법인마다 여섯 대', rows, { ...SVC, accounts: { ...SVC.accounts, linuxLogin: ['svc'] } }); await precheck(o.id);
  assert.equal(sentTo(rows, 'svc'), 10); assert.deepEqual([rows.filter((t) => pre(o.id, t)[0] === 'mismatch').length, rows.filter((t) => row(o.id, t).pre_at == null && st(o.id, t)[0] === 'pending' && !srv(t).log.length).length], [10, 38]); let v = await op(o.id); assert.match(v.note, /^로그인 계정 svc\(10대 거부 · 38대에 넣지 않음\)/); assert.equal(v.phase, 'prechecked');
  await precheck(o.id); assert.equal(sentTo(rows, 'svc'), 48, '다시 누르면 끝까지 간다'); v = await op(o.id); assert.doesNotMatch(v.note || '', /로그인 계정 svc/);
});

test('⑤ 한 번이라도 통한 계정은 멈추지 않는다 — 이번 점검에서도, 이 회차에서 앞서 통과한 서버가 있어도', async () => {
  await reset(GUESS()); const one = ['svc']; const only = { ...SVC, accounts: { ...SVC.accounts, linuxLogin: one } }; const a = shared('v-gc', 30); srv(a[2]).acc.svc = C[1]; srv(a[2]).acc.root = C[0]; const o = await mk('통한 계정', a, only); await precheck(o.id); assert.equal(sentTo(a, 'svc'), 30); assert.equal((await op(o.id)).cfg.guessAcc ?? null, null);
  // 앞서 통과한 서버가 있다 — 실패한 서버만 다시 점검해도 그 계정을 '한 대도 되지 않는다' 고 하지 않는다
  const b = shared('v-gd', 26); srv(b[0]).acc.svc = C[0]; srv(b[0]).acc.root = C[0]; const o2 = await mk('앞서 통한 계정', b, only); await precheck(o2.id, { keys: [b[0].key] }); assert.equal(pre(o2.id, b[0])[0], 'pending'); await precheck(o2.id); assert.equal(sentTo(b, 'svc'), 26);
  const w = Array.from({ length: 14 }, (_, i) => { const t = win(`v-gw-${i}`, { corp: 'v-gw', corpName: '법인 v-gw', vcenterId: 'v-gw' }); put(t, { acc: { Administrator: C[1], SvcAdm: i ? 'Domain-Real-Value-7!' : C[0] }, log: [] }); return t; });
  const o3 = await mk('앞서 통한 Windows 계정', w, { accounts: { winLogin: ['SvcAdm'] } }); await precheck(o3.id, { keys: [w[0].key] }); assert.equal(pre(o3.id, w[0])[0], 'pending'); await precheck(o3.id); assert.equal(sentTo(w, 'SvcAdm'), 14);
});

test('⑤ 서버마다 다른 기본 계정(root · Windows 의 Administrator)은 법인을 가로질러 세지 않는다 — 한 법인이 멈춰도 다른 법인은 끝까지 간다', async () => {
  await reset(GUESS({ breaker: { consecutive: 3, sameReason: 5, minSample: 5, failPct: 30 } })); const bad = fleet('v-ge', 12, {}, {}); bad.forEach((t) => { srv(t).acc = { root: 'Not-A-Candidate-1!' }; srv(t).log = []; }); const good = fleet('v-gf', 12, {}, {}); good.forEach((t) => { srv(t).acc = { root: C[1] }; srv(t).log = []; });
  const o = await mk('기본 계정', [...bad, ...good], ROOT); await precheck(o.id); assert.deepEqual([sentTo(bad, 'root'), good.filter((t) => pre(o.id, t)[0] === 'pending').length], [5, 12]); assert.equal((await op(o.id)).cfg.guessAcc ?? null, null); assert.doesNotMatch((await op(o.id)).note, /로그인 계정 \S+\(/);
  const ws = (corp, pw) => Array.from({ length: 12 }, (_, i) => { const t = win(`${corp}-${i}`, { corp, corpName: `법인 ${corp}`, vcenterId: corp }); put(t, { acc: { Administrator: pw }, log: [] }); return t; }); const [w1, w2] = [ws('v-gg', 'Not-A-Candidate-1!'), ws('v-gh', C[0])];
  const o2 = await mk('기본 계정 Windows', [...w1, ...w2], { accounts: { winLogin: ['Administrator'] } }); await precheck(o2.id); assert.deepEqual([sentTo(w1, 'Administrator'), w2.filter((t) => pre(o2.id, t)[0] === 'pending').length], [5, 12]);
});

test('⑤ 법인이 멈춘 점검은 다시 누르면 한 번에 끝까지 간다 — 확인한 법인에서는 계정도 다시 세지 않는다 · 계정마다 따로 말한다', async () => {
  await reset(GUESS()); const rows = shared('v-gi', 40); const o = await mk('한 법인', rows, { ...SVC, accounts: { ...SVC.accounts, linuxLogin: ['svc'] } }); await precheck(o.id); let v = await op(o.id); assert.deepEqual([sentTo(rows, 'svc'), v.cfg.guess, v.cfg.guessAcc ?? null], [10, { 'v-gi': 10 }, null]); assert.match(v.note, /^법인 v-gi: 먼저 점검한 10대에서/); assert.doesNotMatch(v.note, /로그인 계정 \S+\(/, '법인 쪽에서 멈춘 것을 두 번 말하지 않는다');
  await precheck(o.id); assert.equal(sentTo(rows, 'svc'), 40); assert.equal((await op(o.id)).cfg.guessAcc ?? null, null);
  // 두 계정이 함께 거부된다 — 이름마다 대수를 적는다
  const two = Array.from({ length: 6 }, (_, i) => shared(`v-gj${i}`, 5, { ops: 'Domain-Real-Value-8!' })).flat(); const o2 = await mk('두 계정', two, { ...SVC, accounts: { ...SVC.accounts, linuxLogin: ['svc', 'ops'] } }); await precheck(o2.id); v = await op(o2.id); assert.match(v.note, /^로그인 계정 svc\(10대 거부 · 20대에 넣지 않음\), ops\(10대 거부 · 20대에 넣지 않음\): /); assert.deepEqual(v.cfg.guessAcc, { svc: 10, ops: 10 }); assert.deepEqual([sentTo(two, 'svc'), sentTo(two, 'ops')], [10, 10]);
  const names = ['svc', 'ops', 'dba', 'web']; const four = Array.from({ length: 6 }, (_, i) => shared(`v-go${i}`, 5, Object.fromEntries(names.map((a) => [a, 'Domain-Real-Value-8!'])))).flat(); const o3 = await mk('네 계정', four, { ...SVC, accounts: { ...SVC.accounts, linuxLogin: names }, candidates: C.slice(0, 1) }); await precheck(o3.id); assert.match((await op(o3.id)).note, /^로그인 계정 svc\([^)]+\), ops\([^)]+\), dba\([^)]+\) 외 1개: /);
});

test('⑤ 다시 누른 법인과 처음 점검하는 법인이 섞여도 — 다시 누른 법인의 거부로 다른 법인을 멈추지 않고, 다른 법인에서 멈춘 계정도 다시 누른 법인에서는 끝까지 넣는다', async () => {
  for (const first of [true, false]) {
    await reset(GUESS()); const again = shared(`v-gm${+first}`, 20); const fresh = shared(`v-gn${+first}`, first ? 6 : 20); const o = await mk('섞인 점검', first ? [...again, ...fresh] : [...fresh, ...again], { ...SVC, accounts: { ...SVC.accounts, linuxLogin: ['svc'] } });
    await precheck(o.id, { keys: again.map((t) => t.key) }); assert.equal(sentTo(again, 'svc'), 10); await precheck(o.id); assert.deepEqual([sentTo(again, 'svc'), sentTo(fresh, 'svc')], [20, first ? 6 : 10]);
  }
});

test('⑤ 엣지가 도는 법인에도 다음 묶음부터 멈춘 계정의 후보를 내려보내지 않는다 — 도는 동안에도 메모로 알린다', async () => {
  await reset(GUESS()); const near = shared('v-gk', 20); srv(near[0]).acc.root = C[0]; const far = shared('v-gl', 6); far.forEach((t) => { t.exec = 'edge:edge-v'; srv(t).acc.root = C[1]; }); const o = await mk('엣지의 계정', [...near, ...far], SVC);
  const p = await R.startPrecheck(o.id); await until(async () => near.every((t) => pre(o.id, t)[0])); assert.match((await op(o.id)).note, /^로그인 계정 svc\(14대 거부 · 5대에 넣지 않음\)/, '끝나기 전에 보인다'); const seen = [];
  for (let i = 0; i < 2; i += 1) { const { targets } = await B.edgeTurn('edge-v'); seen.push(targets.map((t) => [...new Set(t.tries.map((x) => x.account))].join())); } await p.done;
  assert.deepEqual(seen, [Array(5).fill('root,svc'), ['root']], '이미 만든 묶음은 거두지 못한다'); assert.ok(far.every((t) => pre(o.id, t)[0] === 'pending')); assert.deepEqual((await op(o.id)).cfg.guessAcc, { svc: 14 });
});

/* ═══ ⑥ 허용 시간 창 ═══ */

const NY = 'America/New_York'; const KR = 'Asia/Seoul'; const hhmm = (tz, off) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(real() + off * 3_600_000));
/** 뉴욕 시각으로는 지금 열려 있고 서울 시각으로는 닫혀 있는 창(시차 13~14시간) — wide 면 하루 가운데 두 곳이 함께 열리는 때가 있다. */
const nyOnly = (tzByCorp, wide = false) => ({ enabled: true, start: hhmm(NY, -1), end: hhmm(NY, wide ? 11.5 : 1), tz: NY, tzByCorp });
/** 사람이 등록한 서버(서버 등록부 bm: · 추가 대상 x:) 하나 — 주소와 적은 법인은 준 대로. */
const bm = (id, corp, ip, o = {}) => ({ noChannel: '', port: 22, vcenterId: corp, corp, corpName: `법인 ${corp}`, exec: 'local', ad: 'unknown', twin: null, key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', name: id, hostName: id, ip, ...o });
const only = (list) => ({ ...ROOT, scope: { keys: list.map((t) => t.key) } });
const sameOf = (id, t) => (JSON.parse(row(id, t).ref).same || []).map(([c]) => c).sort();
const changedOf = (list) => list.map((t) => (srv(t).changed || []).length);
const setLive = (o) => St.saveSettings({ ...St.loadSettings(), ...o });

test('⑥ 사람이 등록한 서버는 적은 법인의 허용 시간과 주소가 같은 목록 서버의 법인의 허용 시간이 모두 열려 있을 때만 보낸다 — 다른 법인이라고 적어 창을 피하지 못한다', async () => {
  for (const wide of [false, true]) {
    const [A, Z] = [`v-wa${+wide}`, `v-wz${+wide}`]; await reset({ window: nyOnly({ [A]: KR }, wide) }); const vms = fleet(A, 2); const [z] = fleet(Z, 1); const regs = [bm(`v-w-r${+wide}`, Z, vms[0].ip), bm('', Z, vms[1].ip, { key: `x:v-w-x${+wide}`, name: '추가' })];
    const id = await ready('법인 이름', [...vms, z, ...regs], only([z, ...regs])); assert.deepEqual([z, ...regs].map((t) => sameOf(id, t)), [[], [A], [A]]);
    // 미리보기가 닫힌 쪽 법인의 이름으로 말한다 — 두 곳이 함께 열리는 때가 있는지도
    const p = await call(`get ${OPS}/wave-preview`, { id }); assert.deepEqual([p.body.count, p.body.outside], [3, { n: 2, all: false, never: !wide, ...(wide ? {} : { neverNow: true }), corps: [{ corp: A, name: `법인 ${A}(주소가 같은 서버)`, n: 2 }] }]);
    const w = await wave(id); assert.deepEqual([w.started, w.outside, changedOf([z, ...vms]), regs.map((t) => [...st(id, t), row(id, t).wave])], [1, 2, [1, 0, 0], [['pending', '', -1], ['pending', '', -1]]]);
    // 남은 것이 모두 창 밖이면 시작하지 않는다 — 열리면 바꾼다
    await assert.rejects(() => R.startWave(id, { by: 'alice' }), (e) => e.code === 'outside-window' && e.status === 409 && /함께 열리는 때가 없습니다/.test(e.message) === !wide);
    setLive({ window: nyOnly({}, wide) }); await R.closeOp(id); const id2 = await ready('법인 이름 2', [...vms, z, ...regs], only(regs)); await wave(id2); assert.deepEqual(changedOf(vms), [1, 1]);
  }
});

test('⑥ 엣지 줄에서 기다리던 묶음도 나가기 직전에 두 법인의 허용 시간을 본다 · 엣지 이름 없이 등록해 중앙이 붙는 서버도 같다', async () => {
  const [A, Z] = ['v-wc', 'v-wd']; await reset({ window: nyOnly({}) }); const vms = fleet(A, 2, { exec: 'edge:edge-z' }); const regs = [bm('v-w-e1', Z, vms[0].ip, { exec: 'edge:edge-z' }), bm('v-w-e2', Z, vms[1].ip)];
  const o = await mk('엣지 줄', [...vms, ...regs], only([regs[0]])); const p = await R.startPrecheck(o.id); await B.edgeTurn('edge-z'); await p.done; await plan(o.id); assert.deepEqual(sameOf(o.id, regs[0]), [A]);
  const w = await R.startWave(o.id, { by: 'alice' }); await until(() => B.E.pendingView().some((j) => j.agent === 'edge-z' && j.status === 'queued')); setLive({ window: nyOnly({ [A]: KR }) }); assert.deepEqual(B.E.takeEdgeJobs('edge-z', { startAck: true, tls: true, enc: true }), []); await w.done;
  assert.deepEqual([st(o.id, regs[0]), row(o.id, regs[0]).sent_at, changedOf(vms)], [['pending', ''], null, [0, 0]]); assert.match((await op(o.id)).note, /변경 허용 시간이 지났습니다|보내지 못한 서버 1대/);
  await R.closeOp(o.id); const id = await ready('중앙이 붙는다', [...vms, regs[1]], only([regs[1]])); assert.deepEqual(sameOf(id, regs[1]), [A]); await assert.rejects(() => R.startWave(id, { by: 'alice' }), (e) => e.code === 'outside-window'); assert.deepEqual(changedOf(vms), [0, 0]);
});

test('⑥ 같은 서버일 수 없는 줄 때문에 막지 않는다 — 두 엣지가 저마다 자기 망에서 보는 같은 사설 주소 · 적은 법인에 그 주소의 서버가 이미 있는 경우', async () => {
  const [A, Z] = ['v-we', 'v-wf']; await reset({ window: nyOnly({ [A]: KR }) });
  // 법인 A 의 VM 은 edge-a 가, 법인 Z 의 물리 서버는 edge-b 가 본다 — 주소 글자만 같은 다른 서버다
  const [a, b] = fleet(A, 2, { exec: 'edge:edge-a' }); const far = bm('v-w-far', Z, a.ip, { exec: 'edge:edge-b' });
  // 법인 Z 의 VM 이 그 주소에 있다 — 그 서버를 등록한 줄이다(법인 A 에 우연히 같은 주소가 있어도)
  const [zv] = fleet(Z, 1, { ip: b.ip }); const mine = bm('v-w-mine', Z, b.ip); const o = await mk('겹친 사설 주소', [a, b, zv, far, mine], only([far, mine])); assert.deepEqual([sameOf(o.id, far), sameOf(o.id, mine)], [[], [Z]]);
  const p = await R.startPrecheck(o.id); await B.edgeTurn('edge-b'); await p.done; await plan(o.id); assert.equal((await call(`get ${OPS}/wave-preview`, { id: o.id })).body.outside, null); const w = await R.startWave(o.id, { by: 'alice' }); await B.edgeTurn('edge-b'); await w.done; assert.deepEqual([far, mine].map((t) => st(o.id, t)[0]), ['changed', 'changed']);
  // 추가 대상끼리는 견주지 않는다 — 두 줄 모두 사람이 적은 법인이라 서로에게 근거가 되지 않는다
  const xs = [Z, A].map((c) => bm('', c, '10.99.9.9', { key: `x:v-w-${c}`, name: '추가' })); const o2 = await mk('추가 대상끼리', xs, ROOT); assert.deepEqual(xs.map((t) => sameOf(o2.id, t)), [[], []]);
});

test('⑥ 여러 법인의 허용 시간(순수) — 모두 열려 있어야 열린 것이고, 함께 열리는 때가 없으면 never 다 · 앞 판이 만든 회차의 줄은 적은 법인으로 본다', () => {
  const w = nyOnly({ k: KR }); const wide = nyOnly({ k: KR }, true); const open = (win, c) => St.windowOpen({ windows: [win] }, c); const never = (win, c) => St.windowNever({ windows: [win] }, c);
  assert.deepEqual([open(w, 'n'), open(w, ['n']), open(w, 'k'), open(w, ['n', 'k']), open(w, ['k', 'n']), St.windowOpen({ windows: [] }, ['n', 'k'])], [true, true, false, false, false, true]);
  assert.deepEqual([never(w, 'n'), never(w, 'k'), never(w, ['n', 'k']), never(wide, ['n', 'k']), St.windowNever({ windows: [] }, ['n', 'k'])], [false, false, true, false, false]);
  const set = { windows: [w] }; const t = (ref, o = {}) => ({ corp: 'n', kind: 'bm-linux', key: 'bm:1', ref: JSON.stringify(ref), ...o });
  assert.equal(R.outsideOf(set, [t({ corpName: '뉴욕' })]), null); assert.equal(R.outsideOf(set, [t({ corpName: '뉴욕', same: 'x' }), t({ same: [null, 'k', [1]] }), t({}, { ref: null }), t({}, { ref: '{' })]), null, '꼴이 다른 칸은 없는 것이다'); assert.equal(R.outsideOf(set, [t({ same: [['k', '서울']] }, { kind: 'vm-linux', key: 'vm:1' })]), null, '목록의 서버는 자기 법인만');
  assert.deepEqual(R.outsideOf(set, [t({ corpName: '서울' }, { corp: 'k' }), t({ corpName: '서울', same: [['n', '뉴욕']] }, { corp: 'k' }), t({ corpName: '뉴욕', same: [['k', '서울']] })]), { n: 3, all: true, never: false, corps: [{ corp: 'k', name: '서울', n: 2 }, { corp: 'k', name: '서울(주소가 같은 서버)', n: 1 }] }, '적은 법인도 닫혀 있으면 그 이름으로 말한다');
});

/* ═══ ⑦ 승인 없는 상한 ═══ */

const TWO = { twoPerson: true, waves: [5, 25, 100] };   // 법인마다 25% · 적어도 5대까지 승인 없이
const ALL = '직접 등록한 서버 전체(서버 등록부 · 추가 대상 · iDRAC)';
/** 이 회차에서 준 서버들을 지금 시작하면 — 묶음마다 [묶음, 이미 센 수, 더하는 수, 상한, 분모]. 묻지 않으면 빈 목록. */
const ask = async (id, list, patch = (o) => o) => approvalNeed(db, patch(await op(id)), { rows: list.map((t) => row(id, t)), isLast: false, resume: false }).share.map((s) => [s.corp, s.sent, s.adding, s.limit, s.total]);
/** 앞 시험이 바꾼 서버를 누계에서 뺀다(등록한 서버를 전부 합치는 묶음은 하나다) — 2인 승인 · 단계 셋의 설정으로 시작한다. */
const share0 = async () => { await reset(TWO); db.run('UPDATE op_targets SET sent_at = NULL'); db.run('DELETE FROM survey'); };
const live = (rows) => { rows.forEach((t) => put(t, { acc: { root: C[0] }, log: [] })); return rows; };
/** 준 서버만 고른 회차 — 대상 목록은 전부를 준다. */
const pick = (name, all, list, o = {}) => ready(name, all, { ...only(list), ...o });
/** 회차를 만들 때 적어 둔 다른 등록 줄의 수(법인 → 대수) — 그 가운데 점검에서 로그인된 것만 분모가 된다. */
const others = (id) => Object.fromEntries(Object.entries(JSON.parse(db.get('SELECT typed FROM ops WHERE id = ?', id).typed)).map(([c, l]) => [c, l.length]));
const phys = (tag, n, corp, net) => live(Array.from({ length: n }, (_, i) => bm(`${tag}${i}`, corp, `10.${net}.${i >> 7}.${(i & 127) + 1}`)));

test('⑦ 분모는 vCenter 에서 온 서버와 점검에서 로그인된 등록 서버만 — 없는 서버를 등록해도 늘지 않고, 법인 이름을 바꿔 적거나 추가 대상으로 옮겨 적어도 합쳐 센다', async () => {
  await share0(); const A = 'v-pa'; const vms = fleet(A, 40); const ghosts = Array.from({ length: 120 }, (_, i) => bm(`v-pa-g${i}`, A, `10.200.0.${i + 1}`)); const all = [...vms, ...ghosts];
  const id = await pick('분모', all, vms.slice(0, 11)); assert.deepEqual([(await op(id)).cfg.corpTotals, others(id)], [{ [A]: 40 }, { [A]: 120 }]); assert.deepEqual([await ask(id, vms.slice(0, 10)), await ask(id, vms.slice(0, 11))], [[], [[A, 0, 11, 10, 40]]]);
  assert.deepEqual([JSON.stringify(await O.opView(id)).includes(ghosts[0].key), 'typed' in await op(id)], [false, false], '번호 목록은 저장소 밖으로 나가지 않는다'); await R.closeOp(id);
  // 등록부의 서버 12대(법인 둘에 6대씩) — 다섯은 앞 회차가 승인 없이 바꾼다
  const p = phys('v-pa-p', 12, A, 201); p.slice(6).forEach((t) => { t.corp = 'v-pz'; t.corpName = '법인 v-pz'; }); const moved = p.slice(5, 8).map((t, i) => ({ ...t, key: `x:v-pa-${i}`, corp: `v-py${i}`, corpName: `법인 v-py${i}` })); const list = [...vms, ...ghosts, ...p, ...moved];
  const one = await pick('등록부', list, [...p.slice(0, 5), vms[39]]); assert.equal((await wave(one, { keys: p.slice(0, 5).map((t) => t.key) })).started, 5); await R.closeOp(one);
  const two = await pick('등록부 2', list, [...p.slice(5), vms[39]]); assert.deepEqual(others(two), { [A]: 125, 'v-py0': 1, 'v-py1': 1, 'v-py2': 1 }, '이 회차의 서버는 들지 않는다');
  assert.deepEqual([await ask(two, p.slice(5, 6)), await ask(two, [p[11]])], [[['t:=v-pa', 5, 1, 5, 6]], [['t:*', 5, 1, 5, 12]]], '적힌 법인의 묶음 · 다른 법인으로 적은 것은 전부 합친 묶음에서 걸린다');
  const w = await R.startWave(two, { by: 'alice', keys: [p[5].key, p[11].key] }); assert.deepEqual([w.needApproval, w.whyText], [true, '승인 없이 바꾼 서버가 정한 비율을 넘습니다 — 법인 v-pa · 직접 등록한 서버: 이미 5대에 이번 1대를 더하면 승인 없이 바꿀 수 있는 5대를 넘습니다(점검에서 로그인된 6대 기준). 같은 작전의 회차와 최근 7일의 다른 작전을 합쳐 셉니다.']); await R.closeOp(two);
  const three = await pick('추가 대상으로', list, [...moved, vms[39]]); assert.deepEqual(await ask(three, moved), [['t:*', 5, 3, 6, 15]]);
  { const n = approvalNeed(db, await op(three), { rows: moved.map((t) => row(three, t)), isLast: false, resume: false }); assert.deepEqual([n.share[0].name, n.share[0].typed], [ALL, true]); }
  // 목록에서 온 서버는 그대로 제 법인의 비율로 센다 — 등록한 서버가 쓴 몫과 섞이지 않는다
  assert.deepEqual(await ask(three, [vms[39]]), []);
});

test('⑦ 단계대로 돌린 회차 하나는 마지막 단계에서만 승인을 받는다 — 물리 서버만 · iDRAC 만 · 여러 법인 · VM 과 섞여도(시안: 5% · 25% 는 실행자 혼자)', async () => {
  const idracs = (tag, n, corp) => { const l = Array.from({ length: n }, (_, i) => idr(`${tag}${i}`, 'root', { corp, corpName: `법인 ${corp}`, vcenterId: corp })); l.forEach((t) => put(t, { acc: { root: C[0] }, log: [], family: 'device' })); return l; };
  const plans = [
    ['VM 60 + 물리 20', () => [...fleet('v-h1', 60), ...phys('v-h1-p', 20, 'v-h1', 210)], [[5, 2], [0, 0], [15, 3], [60, 15]]],
    ['VM 8 + 물리 60', () => [...fleet('v-h2', 8), ...phys('v-h2-p', 60, 'v-h2', 211)], [[5, 2], [0, 0], [12, 12], [51, 46]]],
    ['물리 여섯 법인 × 10', () => Array.from({ length: 6 }, (_, k) => phys(`v-h3-${k}-`, 10, `v-h3${k}`, 212 + k)).flat(), [[5, 5], [1, 1], [12, 12], [42, 42]]],
    ['iDRAC 40', () => idracs('v-h4-', 40, 'v-h4'), [[5, 5], [0, 0], [5, 5], [30, 30]], 'idrac'],
  ];
  for (const [name, make, want, kind = 'os'] of plans) {
    await share0(); const rows = make(); const o = await O.createOp({ campaign: name, kind, method: 'random', candidates: C, pilotCount: 5, ...ROOT }, { by: 'alice', _targets: { rows } }); await precheck(o.id); await plan(o.id);
    const got = [[0, 0], [0, 0], [0, 0], [0, 0]]; const asked = [];
    for (let i = 0; i < 6; i += 1) {
      const pv = await R.previewWave(o.id); if (!pv.rows.length) break; got[pv.wave] = [pv.rows.length, pv.rows.filter((t) => /^(bm-|idrac)/.test(t.kind)).length];
      const need = approvalNeed(db, pv.op, pv); if (need.need) { asked.push([pv.wave, need.why]); break; }
      const r = await R.startWave(o.id, { by: 'alice' }); assert.equal(r.needApproval, undefined); await r.done;
    }
    assert.deepEqual([asked, got], [[[3, 'last']], want], name); await R.closeOp(o.id);
  }
});

test('⑦ iDRAC 은 등록부에 적은 법인을 나눠 적어도 전부 합쳐 센다 — 법인마다 올림한 합까지, 그 합도 전체의 40% 를 넘지 못한다', async () => {
  await share0(); const list = (tag, n, corps) => { const l = Array.from({ length: n }, (_, i) => idr(`${tag}${i}`, 'root', { corp: `${tag}c${i % corps}`, corpName: `법인 ${tag}c${i % corps}`, vcenterId: `${tag}c${i % corps}` })); l.forEach((t) => put(t, { acc: { root: C[0] }, log: [], family: 'device' })); return l; };
  const make = async (l) => (await O.createOp({ campaign: 'iDRAC', kind: 'idrac', method: 'random', candidates: C, pilotCount: 4 }, { by: 'alice', _targets: { rows: l } })).id;
  const a = list('v-id', 20, 4); const x = await make(a); assert.deepEqual([(await op(x)).cfg.corpTotals, await ask(x, a.slice(0, 5)), await ask(x, a.slice(0, 6))], [{}, [], [['t:*', 0, 6, 5, 0]]], '점검하기 전에는 분모가 없다 — 시험 상한까지다');
  await precheck(x); assert.deepEqual([await ask(x, a.slice(0, 8)), await ask(x, a.slice(0, 9))], [[], [['t:*', 0, 9, 8, 20]]], '법인마다 5대의 25% 를 올림한 2대 × 4');
  const b = list('v-ie', 30, 30); const y = await make(b); await precheck(y); assert.deepEqual([await ask(y, b.slice(0, 12)), await ask(y, b.slice(0, 13))], [[], [['t:*', 0, 13, 12, 30]]], '법인 서른에 한 대씩 나눠 적어도 30대가 아니라 12대(40%)다');
});

test('⑦ 회차를 나눠도 앞에서 로그인된 등록 서버가 분모에 이어진다 — 목록에서 빠졌거나 점검에서 거부된 것은 세지 않는다', async () => {
  await share0(); const A = 'v-wa'; const p = phys('v-w-p', 40, A, 220); p.slice(36).forEach((t) => { srv(t).acc.root = 'Nobody-Knows-1!'; }); const one = await pick('앞 회차', p, p.slice(0, 20)); assert.equal((await wave(one)).started, 5); await R.closeOp(one);
  const two = await pick('뒤 회차', p, p.slice(20)); assert.deepEqual([others(two), await ask(two, p.slice(20, 24)), await ask(two, p.slice(20, 25))], [{ [A]: 20 }, [], [[`t:=${A}`, 5, 5, 9, 36]]], '20 + 통과한 16 = 36대의 25%');
  await R.closeOp(two); const three = await pick('목록에서 빠짐', p.slice(10), p.slice(20)); assert.deepEqual([others(three), await ask(three, p.slice(20, 25))], [{ [A]: 10 }, [[`t:=${A}`, 5, 5, 7, 26]]]);
  await R.closeOp(three); const four = await pick('거부된 것', p, p.slice(0, 5)); const more = approvalNeed(db, await op(four), { rows: Array.from({ length: 10 }, (_, i) => ({ ...row(four, p[0]), key: `bm:v-w-n${i}`, ref: '{}' })), isLast: false, resume: false }).share.map((s) => [s.corp, s.sent, s.adding, s.limit, s.total]); assert.deepEqual([others(four), more], [{ [A]: 35 }, [[`t:=${A}`, 5, 10, 9, 36]]], '조사 기록에 있어도 로그인되지 않은 넷은 세지 않는다(31 + 이 회차의 5)');
});

test('⑦ 다른 법인이라고 적은 VM 은 등록 묶음과 그 VM 의 법인 양쪽에 센다 · 제 법인으로 등록한 줄은 그 VM 으로 센다 — 두 통로로 바꿔도 한 번이다', async () => {
  await share0(); const [A, Z] = ['v-qa', 'v-qz']; const small = fleet(A, 40); const big = fleet(Z, 100);
  const other = small.slice(20, 23).map((t, i) => bm(`v-q-o${i}`, Z, t.ip)); const own = small.slice(0, 12).map((t, i) => bm(`v-q-s${i}`, A, t.ip, { twin: { key: t.key, name: t.name } })); own.forEach((b, i) => { small[i].twin = { key: b.key, name: b.name }; }); const all = [...small, ...big, ...other, ...own];
  const id = await pick('두 통로', all, [...small.slice(0, 30), ...other, ...own]); assert.deepEqual((await op(id)).cfg.corpTotals, { [A]: 40, [Z]: 100 });
  assert.deepEqual([sameOf(id, other[0]), sameOf(id, own[0])], [[A], [A]]);
  const sent = (list) => list.forEach((t) => db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND key = ?', Date.now(), id, t.key));
  // 제 법인으로 등록한 줄 — 그 법인의 비율(10대)로 센다. 같은 서버의 VM 줄과 함께 넣어도 · 이미 바꾼 서버의 다른 통로여도 한 번
  assert.deepEqual([await ask(id, own.slice(0, 10)), await ask(id, [...own.slice(0, 10), ...small.slice(0, 10)]), await ask(id, own.slice(0, 11))], [[], [], [[A, 0, 11, 10, 40]]]);
  sent(small.slice(0, 8)); assert.deepEqual([await ask(id, own.slice(0, 10)), await ask(id, own.slice(5, 11))], [[], [[A, 8, 3, 10, 40]]]);
  // 다른 법인으로 적은 줄 — 두 쪽에 함께 든다
  assert.deepEqual(await ask(id, other), [[A, 8, 3, 10, 40]]); assert.deepEqual(await ask(id, other.slice(0, 2)), []); sent(other); assert.deepEqual(await ask(id, [small[25]]), [[A, 11, 1, 10, 40]]);
  // 목록의 서버가 비율을 다 써도 등록 묶음은 등록한 줄만 센다 — 그 법인의 VM 으로 세는 줄(own 12대)은 등록한 서버의 분모에도 들지 않는다(3 + 3)
  const more = phys('v-q-p', 3, Z, 202); const id2 = await pick('남은 등록 몫', [...all, ...more], more); assert.deepEqual([others(id2), await ask(id2, more.slice(0, 2)), await ask(id2, more)], [{ [Z]: 3 }, [], [[`t:=${Z}`, 3, 3, 5, 6]]]);
  { db.run('UPDATE op_targets SET sent_at = NULL'); const n = approvalNeed(db, await op(id), { rows: Array.from({ length: 6 }, (_, i) => ({ ...row(id, other[0]), key: `bm:v-q-n${i}`, ref: '{}' })), isLast: false, resume: false }); assert.deepEqual(n.share.map((s) => [s.corp, s.total]), [[`t:=${Z}`, 3]], '이 회차의 등록 줄 15대 가운데 own 12대를 뺀 3대가 분모다'); }
});

test('⑦ 앞 판이 만든 회차(전체 수 기록 없음 · 주소가 같은 목록 서버의 기록 없음)도 등록한 서버를 vCenter 의 분모에 넣지 않는다', async () => {
  await share0(); const A = 'v-ra'; const vms = fleet(A, 6); const p = phys('v-r-p', 30, A, 203); const id = await pick('앞 판', [...vms, ...p], [...vms, ...p]); const old = (o) => { const { corpTotals: _t, ...cfg } = o.cfg; return { ...o, cfg }; };
  assert.deepEqual([await ask(id, vms, old), await ask(id, p.slice(0, 8), old), await ask(id, p.slice(0, 9), old)], [[[A, 0, 6, 5, 6]], [], [[`t:=${A}`, 0, 9, 8, 30]]]);
});

test('⑦ vCenter 를 지웠다 다시 등록해 법인 번호가 바뀌어도, vCenter 의 고유 번호나 접속 주소가 같으면 앞에서 승인 없이 바꾼 서버를 이어 센다', async () => {
  await share0(); const [A, B2, Z] = ['v-sa', 'v-sb', 'v-sz']; const before = fleet(A, 40); const after = fleet(B2, 40); const z = fleet(Z, 1); const p = phys('v-s-p', 5, A, 204); const uuid = (id, corp, v) => db.run("UPDATE op_targets SET ref = json_set(ref, '$.vcUuid', ?) WHERE op_id = ? AND corp = ?", v, id, corp);
  const one = await pick('앞 등록', [...before, ...z, ...p], [...before.slice(0, 10), ...z, ...p.slice(0, 3)]); db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND corp = ?', Date.now(), one, A); const two = await pick('뒤 등록', [...after, ...z, ...p], [...after.slice(10, 20), ...z, ...p.slice(3)]);
  assert.deepEqual(await ask(two, after.slice(10, 15)), [], '고유 번호도 주소도 모르면 이을 수 없다'); uuid(one, A, 'AAAA-1'); assert.deepEqual(await ask(two, after.slice(10, 15)), [], '한쪽만 알아도 같다');
  // 등록한 줄은 고유 번호가 적혀 있어도 그 vCenter 의 서버로 세지 않는다 — 앞에서 보낸 것도(3대), 지금 넣는 것도(그 vCenter 가 보낸 10대가 등록 묶음에 더해지지 않는다)
  uuid(two, A, 'aaaa-1'); assert.deepEqual(await ask(two, p.slice(3)), []); uuid(two, B2, 'aaaa-1'); uuid(two, Z, 'bbbb-2'); assert.deepEqual([await ask(two, after.slice(10, 15)), await ask(two, z)], [[[B2, 10, 5, 10, 40]], []]); uuid(two, B2, 'cccc-3'); assert.deepEqual(await ask(two, after.slice(10, 15)), [], '다른 vCenter 다');
  // 고유 번호를 모르는 vCenter(REST 로만 읽는 곳)는 회차에 적힌 접속 주소로 잇는다 · 같은 vCenter 를 두 번 등록했으면 두 법인에 다 센다
  const addr = (id, corp, v) => db.run("UPDATE op_targets SET ref = json_remove(json_set(ref, '$.vcAddr', ?), '$.vcUuid') WHERE op_id = ? AND corp = ?", v, id, corp); addr(one, A, 'vc-a.corp.local:443');
  addr(two, B2, 'vc-b.corp.local:443'); assert.deepEqual(await ask(two, after.slice(10, 15)), [], '주소도 다르다'); addr(two, B2, 'VC-A.corp.local:443'); assert.deepEqual(await ask(two, after.slice(10, 15)), [[B2, 10, 5, 10, 40]]);
  addr(two, Z, 'vc-a.corp.local:443'); assert.deepEqual(await ask(two, [...z, ...after.slice(10, 15)]), [[Z, 10, 1, 5, 1], [B2, 10, 5, 10, 40]]);
});

test('⑦ 단계는 법인마다의 누적 비율을 지키면서 목록에서 온 서버와 등록한 서버를 고루 뽑는다 — 한쪽에 넣을 서버가 모자라면 다른 쪽으로 채운다(순수)', () => {
  const mk1 = (corp, kind, n, from = 0) => Array.from({ length: n }, (_, i) => ({ key: `${corp}-${kind}-${from + i}`, corp, kind, wave: -1, state: 'pending', pre_state: 'pending' }));
  const go = (rows, eligible, wave) => { const t = O.stageTally(rows); const out = O.pickWave(eligible, { wave, waves: [5, 25, 100], ...t }); return Object.entries(out.reduce((m, r) => { const k = `${r.corp}/${r.kind}`; m[k] = (m[k] || 0) + 1; return m; }, {})).map(([k, n]) => `${k}=${n}`).sort(); };
  const rows = [...mk1('A', 'vm-linux', 100), ...mk1('A', 'bm-linux', 20), ...mk1('A', 'bm-windows', 20), ...mk1('B', 'idrac', 8)];
  assert.deepEqual([go(rows, rows, 1), go(rows, rows, 2)], [['A/bm-linux=2', 'A/vm-linux=5', 'B/idrac=1'], ['A/bm-linux=10', 'A/vm-linux=25', 'B/idrac=2']], '7대 = 5 + 2 · 35대 = 25 + 10(등록한 서버는 종류를 가리지 않고 번호 차례)');
  // 이미 넣은 수도 따로 센다 — 앞 단계가 VM 만 넣었으면 이번에는 등록한 서버가 제 몫까지 들어온다
  const done = rows.map((r, i) => (i < 20 ? { ...r, wave: 1, state: 'changed' } : r)); assert.deepEqual(go(done, done.filter((r) => r.wave < 0), 2), ['A/bm-linux=10', 'A/vm-linux=5', 'B/idrac=2']);
  // 등록한 서버에 아직 새 값이 없으면 VM 으로 채운다(35대) · VM 이 모자라면 등록한 서버로
  assert.deepEqual(go(rows, rows.filter((r) => r.kind === 'vm-linux'), 2), ['A/vm-linux=35']); assert.deepEqual(go(rows, rows.filter((r) => !/-(?:[3-9]|\d\d)$/.test(r.key) || r.kind !== 'vm-linux'), 2), ['A/bm-linux=20', 'A/bm-windows=12', 'A/vm-linux=3', 'B/idrac=2']);
  // 고른 차례는 회차의 번호 차례 그대로다 · 부분별 수를 주지 않아도 법인 비율은 지킨다
  const t = O.stageTally(rows); for (const list of [rows, rows.filter((r) => !/-(?:[3-9]|\d\d)$/.test(r.key) || r.kind !== 'vm-linux')]) { const out = O.pickWave(list, { wave: 2, waves: [5, 25, 100], ...t }); assert.deepEqual(out.map((r) => r.key), list.filter((r) => out.includes(r)).map((r) => r.key)); }
  assert.equal(O.pickWave(rows, { wave: 2, waves: [5, 25, 100], denomByCorp: t.denomByCorp, assignedByCorp: t.assignedByCorp }).length, 37);
});

/* ═══ ⑧ '살펴봤고 넘어갑니다' 의 표지 ═══ */

const setState = (id, t, s) => db.run('UPDATE op_targets SET state = ? WHERE op_id = ? AND key = ?', s, id, t.key);
/** 시험 단계에서 첫 서버가 '확인 필요' 로 남은 회차(여섯 대 · 시험 셋) — 다음 단계는 살펴봤는지 묻는다. */
const looked = async (tag, set = {}) => { await reset({ waves: [50, 100], ...set }); const rows = fleet(tag, 6); srv(rows[0]).change = 'policy'; const id = await ready(tag, rows, { ...ROOT, pilotCount: 3 }); const p = await call(`get ${OPS}/wave-preview`, { id }); assert.equal(p.body.ackDigest, '', '확인할 것이 없으면 빈 글자'); await wave(id); setState(id, rows[0], 'check'); return { id, rows, preview: async () => (await call(`get ${OPS}/wave-preview`, { id })).body, go: (body) => call(`post ${OPS}/wave`, { id, body }) }; };
const ackOf = (r) => [r.code, r.body.needAck, r.body.code ?? null, r.body.attention];

test('⑧ 살펴봤다는 표시는 그때 본 서버에만 쓰인다 — 그 사이 확인할 서버 · 그 상태 · 차단기 멈춤이 달라졌으면 다시 묻고, 표지가 없는 표시도 받지 않는다', async () => {
  const { id, rows, preview, go } = await looked('v-ack'); const one = (await preview()).ackDigest; assert.match(one, /^[0-9a-f]{32}$/);
  let r = await go({}); assert.deepEqual([...ackOf(r), r.body.ackDigest], [409, true, null, 1, one]); assert.match(r.body.reason, /^앞 단계에 확인이 필요한 서버가 1대 있습니다/);
  for (const ackDigest of [undefined, '', 'x', one.toUpperCase()]) { r = await go({ ackAttention: true, ackDigest }); assert.deepEqual([...ackOf(r), r.body.ackDigest], [409, true, 'ack-changed', 1, one]); assert.match(r.body.reason, /^화면에서 살펴본 것과 지금 확인할 것이 다릅니다/); }
  assert.equal((await go({ ackAttention: true, ackDigest: 7 })).code, 400); assert.equal((await go({ ackDigest: one })).body.needAck, true, '표시 없이 표지만으로는 넘어가지 않는다');
  // 수는 같은데 다른 서버다 — 한 대는 해결되고 다른 한 대가 확인 필요가 됐다
  setState(id, rows[0], 'changed'); setState(id, rows[1], 'check'); r = await go({ ackAttention: true, ackDigest: one }); assert.deepEqual(ackOf(r), [409, true, 'ack-changed', 1]); const two = r.body.ackDigest; assert.notEqual(two, one); assert.equal((await preview()).ackDigest, two);
  // 같은 서버의 상태가 달라졌다(이제 바뀌었는지 모른다)
  setState(id, rows[1], 'sent'); assert.deepEqual(ackOf(await go({ ackAttention: true, ackDigest: two })), [409, true, 'ack-changed', 1]);
  // 차단기가 다시 멈췄다 — 같은 까닭이어도 다른 때의 일이다
  setState(id, rows[1], 'check'); const trip = (at) => db.run("UPDATE ops SET cfg = json_set(cfg, '$.trip', json(?)) WHERE id = ?", JSON.stringify({ why: 'rate', at }), id); trip(1); r = await go({ ackAttention: true, ackDigest: two }); assert.deepEqual([...ackOf(r), r.body.trip], [409, true, 'ack-changed', 1, 'rate']); const three = r.body.ackDigest; trip(2); assert.equal((await go({ ackAttention: true, ackDigest: three })).body.code, 'ack-changed');
  trip(1); r = await go({ ackAttention: true, ackDigest: three }); assert.deepEqual([r.code, r.body.count], [200, 3]); await idle(id);
});

test('⑧ 승인을 기다리는 사이 확인할 서버가 다른 서버로 바뀌면(수는 같다) 그 승인은 무효다 — 줄기만 했으면 그대로 된다 · 표지가 없던 앞 판의 요청은 수로 견준다', async () => {
  const { id, rows, preview, go } = await looked('v-ackap', { twoPerson: true, waves: [100] }); setState(id, rows[1], 'check'); const digest = async () => (await preview()).ackDigest;
  const asked = async () => { const r = await go({ ackAttention: true, ackDigest: await digest() }); assert.deepEqual([r.code, r.body.needApproval], [200, true]); return (await O.opView(id)).approval; }; const approve = async (a) => call(`post ${OPS}/approve`, { id, body: { digest: a.digest }, user: 'bob' });
  let a = await asked(); assert.deepEqual([a.attention, 'acked' in a], [2, false], '서버 목록은 화면으로 보내지 않는다'); setState(id, rows[0], 'changed'); setState(id, rows[2], 'check'); let r = await approve(a); assert.deepEqual([r.code, r.body.code], [409, 'approval-changed']); assert.equal((await op(id)).approvals, null); assert.equal(rows.slice(3).some((t) => srv(t).changed), false);
  // 앞 판이 적은 요청 — 서버 목록이 없다: 수가 늘지 않았으면 된 것으로 본다(시한 30분)
  a = await asked(); const ap = (await op(id)).approvals; assert.ok(ap.acked.length === 2); delete ap.acked; await O.setOp(id, { approvals: ap }); setState(id, rows[0], 'check'); r = await approve(a); assert.deepEqual([r.code, r.body.code], [409, 'approval-changed'], '늘었다');
  setState(id, rows[0], 'changed'); a = await asked(); setState(id, rows[2], 'changed'); r = await approve(a); assert.deepEqual([r.code, r.body.count], [200, 3], '줄었다'); await idle(id); assert.equal(rows.slice(3).every((t) => srv(t).changed?.length === 1), true);
});

/* ═══ ⑨ 설정 약화 요청 합치기 ═══ */

const PUT = 'put /pwrotate/settings'; const pend = () => St.pendingSettings(); const cells = () => pend().changes.map((c) => `${c.key}: ${c.before} → ${c.after}`);
/** 설정을 정한 값에서 시작한다 — 대기 중인 요청 없음. */
const from = async (o = {}) => { await reset(o); St._resetSettingsPendingForTest(); return St.loadSettings(); };
const saveAs = (settings, user = 'alice') => call(PUT, { body: { settings }, user });

test('⑨ 같은 사람이 이어서 낸 약화 요청은 앞의 것과 합쳐 한 요청이 된다 — 앞 요청의 칸이 말없이 사라지지 않고, 어느 칸이 앞에서 왔는지 답과 감사에 남는다', async () => {
  await from({ perAccountTries: 1, breaker: { consecutive: 3, sameReason: 5, minSample: 10, failPct: 30 } }); let r = await saveAs({ perAccountTries: 2, batchSize: 4 }); assert.deepEqual([r.code, r.body.applied, 'merged' in r.body], [200, false, false]); const first = r.body.pending; assert.equal((await saveAs({ perAccountTries: 2, batchSize: 4 })).body.merged, undefined, '같은 요청을 다시 낸 것이다');
  r = await saveAs({ breaker: { failPct: 50 } }); assert.deepEqual([r.body.applied, r.body.merged], [false, ['batchSize', 'perAccountTries']]); assert.deepEqual(cells(), ['batchSize: 10 → 4', 'breaker.failPct: 30 → 50', 'perAccountTries: 1 → 2']); assert.deepEqual(r.body.pending.weak.map((w) => w.code), ['tries-up', 'breaker-looser']);
  assert.match(auditsOf('pwrotate').at(-1), /^아무것도 적용하지 않음 · 앞 요청과 합침\(batchSize, perAccountTries\) · 바뀐 칸 3개: /); assert.ok(auditsOf('pwrotate').at(-1).length <= 300);
  // 앞의 것을 본 승인은 통하지 않는다 — 다시 읽어야 한다. 승인하면 합친 것이 모두 적용된다
  assert.notEqual(r.body.pending.digest, first.digest); assert.ok(r.body.pending.requestedAt >= first.requestedAt); const approve = (digest) => call('post /pwrotate/settings/approve', { body: { digest }, user: 'bob' }); assert.equal((await approve(first.digest)).code, 409); const a = await approve(r.body.pending.digest); assert.deepEqual([a.code, a.body.settings.perAccountTries, a.body.settings.breaker.failPct, a.body.settings.batchSize, pend()], [200, 2, 50, 4, null]);
});

test('⑨ 같은 칸을 다시 고치면 나중 것이다 · 화면이 보낸 지금 값과 같은 칸은 바꾼 것이 아니다 — 앞 요청의 값을 남긴다', async () => {
  const now = await from({ perAccountTries: 1, perTargetTries: 3, tryWindowMin: 60 }); await saveAs({ perAccountTries: 3, perTargetTries: 4 }); let r = await saveAs({ perAccountTries: 2 }); assert.deepEqual([r.body.merged, cells()], [['perTargetTries'], ['perAccountTries: 1 → 2', 'perTargetTries: 3 → 4']]);
  // 설정 전부를 보내는 화면 · API — 지금 값 그대로인 칸이 앞 요청을 되돌리지 않는다
  r = await saveAs({ ...now, tryWindowMin: 30 }); assert.deepEqual([r.body.merged, cells()], [['perAccountTries', 'perTargetTries'], ['perAccountTries: 1 → 2', 'perTargetTries: 3 → 4', 'tryWindowMin: 60 → 30']]);
  // 표지는 합친 내용의 것이다 — 이번에 보낸 글이 앞서와 같아도, 합친 내용이 달라졌으면 앞의 것을 본 승인이 통하지 않는다
  await from({ perAccountTries: 1, perTargetTries: 3 }); await saveAs({ perAccountTries: 2 }); const d = (await saveAs({ perTargetTries: 4 })).body.pending.digest; await saveAs({ perAccountTries: 3 }); assert.notEqual((await saveAs({ perTargetTries: 4 })).body.pending.digest, d);
  // 목록(단계 · 로그인 계정)은 통째로 한 칸이다
  await saveAs({ waves: [50, 100] }); assert.ok(cells().includes('waves: 100 → 50, 100')); r = await saveAs({ waves: [20, 60, 100] }); assert.ok(cells().includes('waves: 100 → 20, 60, 100')); assert.equal(r.body.merged.includes('waves'), false);
});

test('⑨ 법인별 시간대는 법인마다 합친다 — 앞 요청의 다른 법인 줄이 남고, 이번에 뺀 법인은 지운다', async () => {
  const W = { enabled: true, start: '22:00', end: '06:00', tz: 'Asia/Seoul' }; const zones = () => pend().settings.window.tzByCorp; const send = (tzByCorp, o = {}) => St.proposeSettings({ window: { tzByCorp }, ...o }, { by: 'alice', approvers: 1 });
  await from({ window: { ...W, tzByCorp: { 'v-old': 'Asia/Tokyo', 'v-out': 'Asia/Tokyo' } } });
  // 화면은 지도 전부(지금 적용된 지도 + 내 줄)를 보낸다
  const NOW = { 'v-old': 'Asia/Tokyo', 'v-out': 'Asia/Tokyo' }; send({ ...NOW, 'v-kr': 'Asia/Seoul' }); let r = send({ ...NOW, 'v-uk': 'Europe/London' }); assert.deepEqual([zones(), r.merged], [{ ...NOW, 'v-kr': 'Asia/Seoul', 'v-uk': 'Europe/London' }, ['window.tzByCorp.v-kr']]);
  r = send({ 'v-old': 'Asia/Tokyo' }); assert.deepEqual([zones(), r.merged], [{ 'v-old': 'Asia/Tokyo', 'v-kr': 'Asia/Seoul', 'v-uk': 'Europe/London' }, ['window.tzByCorp.v-kr', 'window.tzByCorp.v-uk']], '뺀 법인은 지운다');
  r = send({ ...NOW, 'v-old': 'Asia/Dubai', 'v-kr': 'Asia/Dubai' }); assert.deepEqual([zones(), r.merged], [{ 'v-old': 'Asia/Dubai', 'v-kr': 'Asia/Dubai', 'v-uk': 'Europe/London' }, ['window.tzByCorp.v-out', 'window.tzByCorp.v-uk']], '앞에서 지운 법인은 지운 채다');
  // 지도를 보내지 않은 요청은 지도를 건드리지 않는다
  r = St.proposeSettings({ perTargetTries: 5 }, { by: 'alice', approvers: 1 }); assert.equal(Object.keys(zones()).length, 3); assert.deepEqual(r.merged, ['window.tzByCorp.v-kr', 'window.tzByCorp.v-old', 'window.tzByCorp.v-out', 'window.tzByCorp.v-uk']);
});

test('⑨ 합치지 않는 때 — 다른 사람의 요청 · 시한이 지난 요청 · 그 뒤에 설정이 바뀐 요청 · 약하게 하지 않는 저장', async () => {
  const T = 1_900_000_000_000; const ask1 = (s, o = {}) => St.proposeSettings(s, { by: 'alice', approvers: 1, at: T, ...o }); await from({ perAccountTries: 1, perTargetTries: 3 });
  ask1({ perAccountTries: 2 }); assert.throws(() => ask1({ perTargetTries: 4 }, { by: 'bob' }), (e) => e.code === 'approval-pending'); assert.deepEqual(St.pendingSettings(T).changes.map((c) => c.key), ['perAccountTries']);
  let r = ask1({ perTargetTries: 4 }, { at: T + St.SETTINGS_APPROVAL_TTL_MS }); assert.deepEqual([r.merged, r.pending.changes.map((c) => c.key)], [undefined, ['perTargetTries']], '시한이 지난 요청은 사라진 것이다');
  // 설정 파일이 바뀌었으면(복원 · 손으로 고침) 앞 요청의 기준이 아니다 — 이미 승인할 수 없는 요청이다
  await from({ perAccountTries: 1, perTargetTries: 3 }); ask1({ perAccountTries: 2 }); fs.writeFileSync(path.join(B.tmp, 'pwrotate-settings.json'), JSON.stringify({ ...St.loadSettings(), batchSize: 7 })); r = ask1({ perTargetTries: 4 }); assert.deepEqual([r.merged, r.pending.changes.map((c) => c.key), r.pending.settings.batchSize], [undefined, ['perTargetTries'], 7]);
  // 약하게 하지 않는 저장은 합치지 않고 바로 적용한다 — 앞 요청은 무효가 되고 그 사실을 답한다
  await from({ perAccountTries: 1, perTargetTries: 3 }); ask1({ perAccountTries: 2 }); r = ask1({ perTargetTries: 2 }); assert.deepEqual([r.applied, r.settings.perTargetTries, r.settings.perAccountTries, r.droppedPending.requestedBy, St.pendingSettings(T)], [true, 2, 1, 'alice', null]);
});

test('⑨ 합친 결과가 쓸 수 없는 설정이면 거절하고 앞 요청은 그대로 둔다 — 시작 = 끝인 허용 시간 · 상한을 넘은 법인별 시간대', async () => {
  await from({ window: { enabled: true, start: '22:00', end: '06:00', tz: 'Asia/Seoul', tzByCorp: {} } }); let r = await saveAs({ window: { start: '05:00' }, perTargetTries: 4 }); assert.equal(r.body.applied, false); const was = pend().digest;
  r = await saveAs({ window: { end: '05:00' }, perTargetTries: 5 }); assert.deepEqual([r.code, r.body.code], [400, 'window-empty']); assert.match(r.body.reason, /^기다리는 앞 요청과 합치면 쓸 수 없는 설정이 됩니다 — /); assert.equal(pend().digest, was);
  const many = (a, b) => Object.fromEntries(Array.from({ length: b - a }, (_, i) => [`v-tz${a + i}`, 'Asia/Tokyo'])); await from({ window: { enabled: true, start: '22:00', end: '06:00', tz: 'Asia/Seoul', tzByCorp: {} } }); const send = (m) => St.proposeSettings({ window: { tzByCorp: m } }, { by: 'alice', approvers: 1 }); send(many(0, 60)); assert.throws(() => send(many(60, 101)), (e) => e.status === 400 && /100곳까지/.test(e.message)); assert.equal(Object.keys(pend().settings.window.tzByCorp).length, 60); send(many(60, 100)); assert.equal(Object.keys(pend().settings.window.tzByCorp).length, 100);
});

/* ═══ ⑩ 4초마다 읽는 조회 · 2만 대의 시작 ═══ */

/** fn 이 도는 동안 회차 대상 · 원장에서 읽은 줄 수 — rows 전부 · whole 모든 칸을 읽은 것 · most 그 가운데 한 번에 가장 많이 읽은 것 · picks 넣을 서버를 고른 횟수. */
const reading = async (fn) => {
  const all0 = db.all; const n = { rows: 0, whole: 0, most: 0, picks: 0, out: null };
  db.all = (sql, ...a) => { const r = all0(sql, ...a); if (/ AS planned FROM op_targets .* wave >= 0/s.test(sql)) n.picks += 1; if (/\b(?:op_targets|ledger)\b/.test(sql)) { n.rows += r.length; if (/^SELECT \*.* FROM op_targets/s.test(sql)) { n.whole += r.length; n.most = Math.max(n.most, r.length); } } return r; };
  try { n.out = await fn(); return n; } finally { db.all = all0; }
};
const view = (id) => reading(async () => (await call(`get ${OPS}`, { id })).body.op);

test('⑩ 회차 상세는 저장소에 쓴 것이 없으면 대상을 다시 훑지 않는다 — 한 줄이라도 쓰면 다시 센다 · 설정은 바로 반영된다 · 앞서 준 답을 고쳐도 다음 답은 그대로다', async () => {
  await reset({ perTargetTries: 3 }); const rows = [...fleet('v-pa', 6), ...fleet('v-pb', 4)]; const id = await ready('되풀이 조회', rows); let v = await view(id); assert.ok(v.rows >= 10); const first = structuredClone(v.out); assert.deepEqual([first.summary.by.pending, first.waiting, first.prechecked, first.plannedValues, first.corps.map((c) => [c.corpName, c.summary.total])], [10, { precheck: 0, plan: 0, ready: 10 }, 10, 10, [['법인 v-pa', 6], ['법인 v-pb', 4]]]); const stage = (n) => ({ started: -1, next: 0, assigned: 0, denom: n, left: n }); assert.deepEqual(first.corps.map((c) => c.stage), [stage(6), stage(4)]);
  for (let k = 0; k < 2; k += 1) { v.out.corps[0].summary.by.pending = 99; v.out.waiting.ready = 99; v.out.stages.min = 99; v = await view(id); assert.equal(v.rows, 0, '쓴 것이 없다'); assert.deepEqual(v.out, first); }
  await St.saveSettings({ perTargetTries: 2 }); v = await view(id); assert.deepEqual([v.rows, v.out.settings.perTargetTries], [0, 2], '설정은 세어 둔 것에 들지 않는다'); await reset();
  // 대상 · 원장 · 회차 어느 것이 바뀌어도 다시 센다
  db.run("UPDATE op_targets SET state = 'failed', wave = 0 WHERE op_id = ? AND key = ?", id, rows[0].key); v = await view(id); assert.deepEqual([v.out.summary.by.failed, v.out.waiting.ready, v.out.corps[0].stage.assigned, v.out.corps[0].stage.left, v.out.stages.piloted], [1, 9, 1, 5, 1]);
  db.run('UPDATE ledger SET plan = NULL, plan_op = NULL WHERE key = ?', rows[1].key); v = await view(id); assert.deepEqual([v.out.waiting, v.out.plannedValues], [{ precheck: 0, plan: 1, ready: 8 }, 9]);
  db.run("UPDATE op_targets SET pre_state = NULL, pre_at = NULL WHERE op_id = ? AND key = ?", id, rows[2].key); v = await view(id); assert.deepEqual([v.out.waiting, v.out.prechecked], [{ precheck: 1, plan: 1, ready: 7 }, 9]);
  // 다른 회차를 보고 와도 섞이지 않는다
  const other = await ready('되풀이 조회 2', fleet('v-pc', 3)); assert.deepEqual([(await view(other)).out.waiting.ready, (await view(id)).out.waiting.ready, (await view(other)).out.waiting.ready], [3, 7, 3]);
});

test('⑩ 도는 회차의 수는 1초까지 묵힌다 — 1초가 지나거나 실행이 끝나면 다시 센다 · 도는 동안에는 할 일을 세지 않는다', async () => stillClock(async () => {
  await reset({ batchSize: 1, concurrency: 1 }); const rows = fleet('v-pr', 3); const o = await mk('도는 조회', rows, ROOT); const gate = Promise.withResolvers(); let opened = 0;
  const guest = B.chan('guest'); X._setChannelsForTest(() => ({ guest: { ...guest, open: async (...a) => { opened += 1; if (opened === 3) await gate.promise; return guest.open(...a); } } }));   // 세 번째 서버에서 기다린다
  try {
    await view(o.id); clock.off += 1; const started = await call(`post ${OPS}/precheck`, { id: o.id }); assert.equal(started.code, 200); let v = await view(o.id); assert.deepEqual([v.out.running, v.out.waiting, v.rows > 0], [true, null, true], '시작하기 전에 센 것을 주지 않는다'); await until(() => opened === 3);
    const seen = v.out.prechecked; v = await view(o.id); assert.deepEqual([v.rows, v.out.prechecked], [0, seen], '그 사이 두 대가 끝났어도 1초 안이면 앞서 센 것'); clock.off += 1000; v = await view(o.id); assert.deepEqual([v.rows > 0, v.out.prechecked], [true, 2]);
    gate.resolve(); await idle(o.id); v = await view(o.id); assert.deepEqual([v.out.running, v.out.prechecked, v.out.waiting], [false, 3, { precheck: 0, plan: 3, ready: 0 }], '끝나면 바로');
  } finally { gate.resolve(); }
}));

test('⑩ 검증할 수 있는 수는 쓴 것이 없어도 시각에 따라 달라진다 — 시도 창이 지나면 다시 센다 · 창을 늘린 설정도 바로 반영된다', async () => withClock(async () => {
  await reset({ tryWindowMin: 60, perAccountTries: 2, reverifyHours: 0 }); const rows = fleet('v-pv', 2); const t = rows[0]; lose(t); const id = await ready('검증 수', rows); await wave(id); const sv = srv(t); sv.down = false; sv.acc.root = 'Other-Value-99!'; await verify(id); assert.equal(st(id, t)[0], 'check');
  const now = async () => (await view(id)).out.verify; assert.deepEqual(await now(), { ready: 0, waiting: 1, moving: 0, again: 1 }); clock.off += 61 * 60_000; assert.deepEqual(await now(), { ready: 1, waiting: 0, moving: 0, again: 1 });
  await St.saveSettings({ tryWindowMin: 120 }); assert.deepEqual(await now(), { ready: 0, waiting: 1, moving: 0, again: 1 });
  // 답을 받지 못한 확인 한 번 — 계정당 상한 2번이면 더 해 볼 수 있고, 1번으로 줄이면 바로 기다린다
  await St.saveSettings({ tryWindowMin: 60 }); db.run("INSERT INTO attempt_holds(ts, batch, op_id, key, account, fp, kind) VALUES (?, 'v-b', ?, ?, 'root', 'x', 'verify')", Date.now(), id, t.key); assert.deepEqual(await now(), { ready: 1, waiting: 0, moving: 0, again: 1 }); await St.saveSettings({ perAccountTries: 1 }); assert.deepEqual(await now(), { ready: 0, waiting: 1, moving: 0, again: 1 }); await reset();
}));

test('⑩ 센 것의 기억(순수) — 쓴 것이 없으면 그대로 · 회차의 상태나 바뀐 시각이 다르면 앞서 센 것이 아니다 · 도는 회차만 1초까지 묵힌다 · 백 개까지만 기억한다', async () => stillClock(async () => {
  const { id } = await mk('기억', fleet('v-rem', 1), ROOT); const write = () => db.run('UPDATE ops SET note = note WHERE id = ?', id); let n = 0;
  const get = (name, o = {}, until) => O.remembered(db, { id: 'v-op', status: 'idle', updated_at: 1, ...o }, name, () => { n += 1; return n; }, until);
  assert.deepEqual([get('가'), get('가'), get('나'), get('가', { id: 'v-op2' }), get('가')], [1, 1, 2, 3, 1], '회차 · 이름마다 따로다');
  // 회차를 읽고 세는 사이에 실행이 끝났다 — 도는 회차로 센 것을 끝난 회차의 것으로 주지 않는다(쓴 것이 더 없어도)
  const run = { status: 'running', updated_at: 2 }; const end = { status: 'idle', updated_at: 2 }; assert.deepEqual([get('가', run), get('가', end), get('가', end), get('가', { ...end, updated_at: 3 })], [4, 5, 5, 6]);
  assert.equal(get('가', run), 7); write(); assert.equal(get('가', run), 7); clock.off += 999; assert.equal(get('가', run), 7, '1초 안이면 묵힌다'); clock.off += 1; assert.equal(get('가', run), 8); write(); clock.off -= 60_000; assert.equal(get('가', run), 9, '시계가 뒤로 갔다');
  assert.equal(get('가', end), 10); write(); assert.equal(get('가', end), 11, '멈춘 회차는 묵히지 않는다');
  assert.equal(get('가', end, 10_000), 11); clock.off += 10_000; assert.equal(get('가', end, 10_000), 12, '쓴 것이 없어도 시한이 지났다');
  // 센 지 오래된 것부터 잊는다 — 다시 센 것은 새것이다
  write(); get('나', end); const last = get('가', end); for (let k = 0; k < 99; k += 1) get(`채움 ${k}`); n = 1000; assert.deepEqual([get('가', end), get('나', end)], [last, 1001]);
}));

test('⑩ 새 값이 빠진 계정을 찾는 판정 — 이웃한 서버의 답이 섞이지 않는다 · Windows 만 대소문자를 가리지 않는다 · 예정 값을 함께 읽지 않은 줄은 따로 묻는다', async () => {
  const gap = O.planGaps(db, { id: 'v-없는-회차', campaign: 'v-없는-작전' }); const g = (kind, accounts, planned) => { const r = gap({ key: 'v-gap', kind, accounts: JSON.stringify(accounts), planned }); return [r.state, r.missing.join()]; };
  assert.deepEqual([g('vm-linux', ['a', 'b'], 'a\nb'), g('vm-linux', ['a', 'b'], 'a'), g('vm-linux', ['a'], 'a'), g('vm-linux', ['a', 'b'], null), g('vm-linux', [], null)], [['ready', ''], ['plan', 'b'], ['ready', ''], ['plan', 'a,b'], ['plan', '']]);
  assert.deepEqual([g('vm-linux', ['Admin'], 'admin'), g('vm-windows', ['Admin'], 'admin'), g('vm-linux', ['Admin'], 'admin')], [['plan', 'Admin'], ['ready', ''], ['plan', 'Admin']]);
  await reset(); const [t, u] = fleet('v-gap', 2); const id = await ready('빠진 계정', [t, u]); const o = await op(id); const one = (x) => O.planGaps(db, o)({ key: x.key, kind: x.kind, accounts: '["root"]' }).state; assert.equal(one(t), 'ready');
  // 보낸 값이 확인돼 예정 값이 비었으면 — 이 작전에서 검증된 계정이다. 예정 값도 검증도 없으면 새 값을 만들어야 한다
  await wave(id, { keys: [t.key] }); assert.deepEqual([st(id, t)[0], one(t), one(u)], ['changed', 'done', 'ready']); const mark = (x) => db.run('UPDATE ledger SET plan_op = ? WHERE key = ?', x, u.key);
  mark('v-다른-회차'); assert.deepEqual([one(u), (await view(id)).out.waiting], ['plan', { precheck: 0, plan: 1, ready: 0 }], '다른 회차의 새 값은 이 회차의 것이 아니다'); mark(id); assert.equal((await view(id)).out.waiting.ready, 1); db.run('UPDATE ledger SET plan = NULL WHERE key = ?', u.key); assert.equal(one(u), 'plan', '회차 표지만 남은 줄'); assert.deepEqual((await view(id)).out.waiting, { precheck: 0, plan: 1, ready: 0 });
});

test('⑩ 고른 차례 그대로 보낸다 — 줄을 나눠 읽어도 목록의 차례가 바뀌지 않는다', async () => {
  await reset({ batchSize: 1, concurrency: 1 }); const rows = fleet('v-ord', 6).reverse(); const order = []; const guest = B.chan('guest'); X._setChannelsForTest(() => ({ guest: { ...guest, open: async (t, ...a) => { order.push(t.host); return guest.open(t, ...a); } } }));
  const id = await ready('차례', rows, { ...ROOT, pilotCount: 6 }); assert.deepEqual([...new Set(order)], rows.map((t) => t.ip)); const p = await call(`get ${OPS}/wave-preview`, { id }); assert.deepEqual(p.body.keys, rows.map((t) => t.key)); order.length = 0; await wave(id); assert.deepEqual([...new Set(order)], rows.map((t) => t.ip));
});

test('⑩ 시작은 고른 서버의 줄만 읽는다 — 모든 칸은 보낼 서버만 · 1,000줄씩 나눠서', async () => {
  await reset({ waves: [5, 100], twoPerson: false, reverifyHours: 0 }); const rows = Array.from({ length: 1200 }, (_, i) => lin(`v-big-${i}`, { corp: 'v-big', vcenterId: 'v-big' })); const id = (await mk('큰 회차', rows, { ...ROOT, pilotCount: 1 })).id;
  const halt = async (go) => reading(async () => { const r = await go(); const run = r.done; R.stopOp(id); await run; return r; });   // 시작만 본다 — 곧바로 멈춘다
  let n = await halt(() => R.startPrecheck(id)); assert.deepEqual([n.out.started, n.whole, n.most], [1200, 1200, 1000]);
  db.run("UPDATE op_targets SET pre_state = 'pending', pre_reason = '', pre_at = 1, login_account = 'root', escalation = 'direct', accounts = '[\"root\"]' WHERE op_id = ?", id); await plan(id); const back = () => { db.run("UPDATE op_targets SET state = 'pending' WHERE op_id = ? AND wave < 0", id); db.run("UPDATE op_targets SET state = 'changed', done_at = 1 WHERE op_id = ? AND wave >= 0", id); };
  n = await halt(() => R.startWave(id, { by: 'alice' })); assert.deepEqual([n.out.wave, n.out.started, n.whole], [0, 1, 1]); back();
  n = await halt(() => R.startWave(id, { by: 'alice', ackAttention: true })); assert.deepEqual([n.out.wave, n.out.started, n.whole], [1, 59, 59]); back();
  n = await halt(() => R.startWave(id, { by: 'alice', ackAttention: true })); assert.deepEqual([n.out.wave, n.out.started, n.whole, n.most], [2, 1140, 1140, 1000]);
  assert.deepEqual(db.all('SELECT wave, approved, pilot, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY wave, approved, pilot ORDER BY wave', id).map((r) => [r.wave, r.approved, r.pilot, r.n]), [[0, 0, 1, 1], [1, 0, 0, 59], [2, 0, 0, 1140]]); back();
  n = await halt(() => R.startVerify(id, { re: true })); assert.deepEqual([n.out.started, n.whole, n.most], [1200, 1200, 1000]);
  // 승인은 한 번 고른 것으로 시작한다 — 승인할 때 견준 그 대상이다
  await reset({ waves: [100], twoPerson: true, reverifyHours: 0 }); const two = await ready('승인한 시작', fleet('v-appr', 12), { ...ROOT, pilotCount: 1 }); await wave(two); const ask1 = await reading(() => R.startWave(two, { by: 'alice' })); assert.deepEqual([ask1.out.needApproval, ask1.picks], [true, 1]);
  const yes = await reading(() => R.approveWave(two, { by: 'bob', digest: ask1.out.digest })); assert.deepEqual([yes.out.started, yes.picks], [11, 1]); await yes.out.done;
});

test('⑩ 재검증에서 거부된 서버를 맞춰 놓고 다시 검증하면 원장의 값으로 확인한다 — 고르며 붙인 표지가 줄을 다시 읽어도 남는다', async () => {
  await reset({ perAccountTries: 2, perTargetTries: 5 }); const [t] = fleet('v-re', 1); const id = await ready('다시 검증', [t]); await wave(id); const now = srv(t).acc.root; assert.notEqual(now, C[0]); srv(t).acc.root = 'Other-Value-99!'; await verify(id, { re: true }); assert.equal(st(id, t)[0], 'check'); assert.equal(led(t, 'root').plan, null);
  srv(t).acc.root = now; db.run('UPDATE attempts SET ts = ts - ?', 2 * 3_600_000); assert.deepEqual((await view(id)).out.verify, { ready: 1, waiting: 0, moving: 0, again: 0 }); const n = srv(t).log.length; await verify(id); assert.deepEqual([st(id, t), srv(t).log.length - n], [['changed', ''], 1], '접속해 확인했다');
});

test('⑩ 두 회차를 함께 시작해도 승인 없는 상한을 함께 넘지 못한다 — 승인 판정과 배정 사이에 다른 회차가 끼어들지 않는다', async () => {
  await reset({ twoPerson: true, waves: [25, 100] }); const rows = fleet('v-two', 16); const ids = [];
  for (const part of [rows.slice(0, 8), rows.slice(8)]) ids.push(await ready('함께 시작', part, { ...ROOT, pilotCount: 4 }));   // 시험 단계 4대씩 — 승인 없이는 이 법인에서 5대까지
  const got = await Promise.all(ids.map((id) => R.startWave(id, { by: 'alice' }))); assert.deepEqual(got.map((r) => (r.needApproval ? 'approval' : r.started)).sort(), [4, 'approval']); for (const r of got) await r.done;
  assert.equal(rows.filter((t) => srv(t).changed).length, 4);
});

test('⑩ 접속하지 않고 끝나는 묶음이 이어져도 이벤트 루프를 붙잡지 않는다 — 묶음 사이에 양보한다', async () => {
  await reset({ batchSize: 1, concurrency: 1 }); const rows = fleet('v-dry', 8, {}, { acc: { root: 'Other-Value-99!' } }); const o = await mk('넣을 것이 없는 점검', rows, ROOT); await precheck(o.id); const was = rows.map((t) => srv(t).log.length);   // 후보가 모두 거부됐다 — 다시 점검하면 넣을 것이 없다
  let turn = 0; let on = true; const beat = () => { turn += 1; if (on) setImmediate(beat); }; const at = []; const run0 = db.run; const now0 = performance.now; let skew = 0;
  db.run = (sql, ...a) => { if (/^UPDATE op_targets SET pre_state = /.test(sql)) at.push(turn); return run0(sql, ...a); }; performance.now = () => now0.call(performance) + (skew += 20);   // 볼 때마다 20ms 가 흐른 것처럼
  beat(); try { await precheck(o.id, { all: true }); } finally { on = false; db.run = run0; delete performance.now; }
  assert.deepEqual([at.length, new Set(at).size], [8, 8], '서버마다 다른 바퀴에서 끝난다'); assert.deepEqual(rows.map((t) => srv(t).log.length), was, '접속하지 않았다');
});

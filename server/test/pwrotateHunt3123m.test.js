// v3.141 — 비밀번호 일괄 변경 점검 7회차: 회차 만들기 · 새 값 만들기 · 사전 점검의 멈춤 · 승격 판정.
//   ① 만들기의 형식과 범위  ② 같은 요청을 다시 보냄  ③ 장비의 바꿀 계정  ④ 범위끼리 · 묶음끼리 같은 새 값  ⑤ 넣은 값이 모두 거부되는 법인의 점검은 멈춘다  ⑥ 점검 뒤 바뀐 root · 만료된 비밀번호
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwhunt3123m');
const { O, R, X, E, L, db, C, HOUR, lin, win, idr, put, reset, mk, row, st, pre, led, val, age, precheck, plan, wave, op, servers } = B;
const { runTarget } = await import('../src/pwrotate/engine.js');
const { refineEscalation } = await import('../src/pwrotate/outcome.js');
const { reasonText } = await import('../src/pwrotate/classify.js');
const { LIMITS } = await import('../src/pwrotate/settings.js');
const { planPasswords, sameValueServers } = await import('../src/pwrotate/policy.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const OK = { campaign: '점검', kind: 'os', method: 'random', candidates: C };
const opsCount = () => db.get('SELECT COUNT(*) AS n FROM ops').n;
const err = (p) => p.then(() => null, (e) => [e.status, e.code || '']);
const isErr = (fn) => { try { fn(); return null; } catch (e) { return [e.status, e.code || '']; } };
/** 법인 하나의 Linux 서버 n대 — 값은 root 의 후보 번호(1부터 · 0 이면 후보에 없는 값). */
const fleet = (corp, n, cand = 1, o = {}) => { const rows = Array.from({ length: n }, (_, i) => lin(`${corp}-${i + 1}`, { corp, corpName: `법인 ${corp}`, vcenterId: corp, ...o })); rows.forEach((t) => put(t, { acc: { root: cand ? C[cand - 1] : 'not-a-candidate' } })); return rows; };
const states = (id, rows) => rows.map((t) => pre(id, t)[0]);
const logs = (t) => servers.get(t.ip).log || [];
const ROOT = { accounts: { linuxLogin: ['root'] } };
const single = (scope, values) => [{ method: 'single', singleScope: scope }, { single: { values } }];

/* ═══ ① 만들기의 형식과 범위 ═══ */

test('① 만들기 — 상한을 넘거나 꼴이 틀린 칸은 자르거나 기본값으로 바꾸지 않고 거절한다 · 대상 목록을 읽기 전이다', async () => {
  const bad = { 'campaign 81자': { campaign: '가'.repeat(81) }, 'title 121자': { title: '가'.repeat(121) }, 'title 숫자': { title: 7 },
    ...Object.fromEntries([0, -1, 1.5, '5', true, NaN, LIMITS.pilotMax + 1].map((v) => [`시험 대수 ${JSON.stringify(v)}`, { pilotCount: v }])),
    '모르는 단일 범위': { method: 'single', singleScope: 'vcenter' }, '계정이 목록': { accounts: ['root'] }, '계정이 글자': { accounts: 'root' }, "root 가 'false'": { accounts: { root: 'false' } }, 'loginSelf 가 1': { accounts: { loginSelf: 1 } },
    ...Object.fromEntries(['short', 'x'.repeat(65), 'abcdefghijklmnop!', 7, ['abcdefghijklmnop']].map((v) => [`요청 표지 ${JSON.stringify(v).slice(0, 20)}`, { requestId: v }])),
    '범위가 목록': { scope: [] }, '범위의 모르는 칸': { scope: { vcenterIds: ['vc1'], vcenters: ['vc2'] } }, '범위의 법인이 글자': { scope: { vcenterIds: 'vc1' } }, '빈 서버 목록': { scope: { keys: [] } }, '모르는 AD 여부': { scope: { ad: 'yes' } }, '폴더에 법인이 없음': { scope: { folder: { path: 'a/b' } } } };
  const n = opsCount();
  for (const [name, o] of Object.entries(bad)) {
    assert.equal(isErr(() => O.createOpFormat({ ...OK, ...o }))?.[0], 400, name);
    let read = false; assert.equal((await err(O.createOp({ ...OK, ...o }, { by: 'alice', get _targets() { read = true; return { rows: [] }; } })))?.[0], 400, name); void read;
  }
  assert.equal(opsCount(), n);
  // 끝값은 그대로 받는다
  const f = O.createOpFormat({ ...OK, campaign: '가'.repeat(80), title: '나'.repeat(120), pilotCount: LIMITS.pilotMax, requestId: 'a-b_'.repeat(4) }); assert.deepEqual([f.campaign.length, f.title.length, f.pilotCount, f.requestId], [80, 120, LIMITS.pilotMax, 'a-b_a-b_a-b_a-b_']);
  const d = O.createOpFormat(OK); assert.deepEqual([d.pilotCount, d.requestId, d.singleScope, d.title, d.scope], [5, '', null, '', { vcenterIds: [], kinds: [], keys: [], ad: 'any', folder: null }]);
  assert.equal(O.createOpFormat({ ...OK, method: 'single' }).singleScope, 'corp'); assert.equal(O.createOpFormat({ ...OK, pilotCount: null }).pilotCount, 5);
});

test('① 없는 법인이 섞인 범위는 거절한다(하나를 말없이 빼지 않는다) · 대상이 0대인 등록된 법인은 없는 법인이 아니다', async () => {
  await reset(); const rows = fleet('m-a', 2); const T = { rows, vcenters: [{ id: 'm-a' }, { id: 'm-empty' }] }; const make = (scope) => O.createOp({ ...OK, scope }, { by: 'alice', _targets: T }); const n = opsCount();
  for (const scope of [{ vcenterIds: ['m-a', 'm-gone'] }, { vcenterIds: ['m-gone'] }, { folder: { vcenterId: 'm-gone', path: 'x' } }]) assert.deepEqual(await err(make(scope)), [400, 'bad-scope'], JSON.stringify(scope));
  assert.deepEqual(await err(make({ vcenterIds: ['m-empty'] })), [400, '']); assert.equal(opsCount(), n);   // 등록은 돼 있으나 고른 범위에 대상이 없다
  const o = await make({ vcenterIds: ['m-a', 'm-empty'] }); assert.equal(o.targets, 2);
});

test('① 만들기의 답 — 바꿀 수 있는 수 · 제외한 까닭별 수 · 같은 작전에서 끝난 수 · 고른 서버 가운데 목록에 없는 수를 따로 말한다', async () => {
  await reset(); const rows = fleet('m-ans', 5); const [a, b, c, d, e] = rows; c.laps = true; d.channel = 'none'; d.noChannel = 'no-ip'; e.adDc = true;
  const first = await mk('m-ans', [a], ROOT); await precheck(first.id); await plan(first.id); await wave(first.id); assert.deepEqual(st(first.id, a), ['changed', '']); await R.closeOp(first.id, { by: 'alice' });
  const r = await O.createOp({ ...OK, campaign: 'm-ans', ...ROOT, scope: { keys: [...rows.map((t) => t.key), 'vm:vc1:gone-1', 'vm:vc1:gone-2'] } }, { by: 'alice', _targets: { rows } });
  assert.deepEqual({ ...r, id: '' }, { id: '', targets: 5, usable: 1, excluded: { laps: 1, 'no-ip': 1, 'domain-controller': 1 }, skipped: 1, missingKeys: 2, folderUnknown: 0, candidates: 5, splits: false });
  assert.deepEqual([a, b, c, d, e].map((t) => st(r.id, t)[0]), ['skipped', 'pending', 'excluded', 'excluded', 'excluded']);
  // 화면이 읽는 회차 보기에는 서버 목록을 통째로 싣지 않는다(최대 2만 개) — 수만
  const v = await O.opView(r.id); assert.deepEqual([v.cfg.scope.keys, v.cfg.scope.keyCount, v.cfg.made], [undefined, 7, undefined]); assert.equal((await O.opView(first.id)).cfg.scope.keyCount, 0);
});

/* ═══ ② 같은 요청을 다시 보냄 ═══ */

test('② 응답을 받지 못해 같은 요청을 다시 보내면 앞서 만든 회차를 돌려준다 — 대상을 다시 읽지 않고, 나란히 와도 하나만 생긴다', async () => {
  await reset(); const rows = fleet('m-req', 3); const id1 = 'req-0000000000000001'; const make = (o = {}, by = 'alice', t = { rows }) => O.createOp({ ...OK, campaign: 'm-req', ...ROOT, requestId: id1, ...o }, { by, _targets: t });
  const a = await make(); assert.equal(a.reused, undefined); const n = opsCount();
  const again = await make({}, 'alice', { get rows() { throw new Error('대상을 다시 읽지 않는다'); } }); assert.deepEqual(again, { ...a, reused: true }); assert.equal(opsCount(), n);
  // 다른 사람 · 다른 표지 · 표지 없음은 새 회차다(앞 회차가 잡은 서버는 제외로 들어간다)
  const other = await make({}, 'bob'); assert.deepEqual([other.reused, other.id === a.id, other.usable], [undefined, false, 0]); assert.equal((await make({ requestId: 'req-0000000000000002' })).reused, undefined); assert.equal((await make({ requestId: '' })).reused, undefined); assert.equal((await make({ requestId: undefined })).reused, undefined);
  assert.equal(opsCount(), n + 4);
  // 나란히 온 같은 요청
  const two = await Promise.all([1, 2, 3].map(() => make({ campaign: 'm-req2', requestId: 'req-0000000000000003' }, 'alice', { rows: fleet('m-req2', 2) }))); assert.equal(new Set(two.map((x) => x.id)).size, 1); assert.deepEqual(two.map((x) => x.reused === true).sort(), [false, true, true]);
  assert.equal(opsCount(), n + 5); assert.equal(db.get('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ?', two[0].id).n, 2);
});

/* ═══ ③ 장비의 바꿀 계정 ═══ */

test('③ iDRAC 의 바꿀 계정 — 적은 이름이 먼저다 · 비우면 장비마다 등록부의 계정 · 등록부에도 없으면 root', async () => {
  await reset(); const pw = { acc: { root: C[0], ops: C[0], admin: C[0] } }; const A = idr('m-d1', 'ops'); const D = idr('m-d2', ''); const mkI = (name, rows, device) => mk(name, rows, { kind: 'idrac', accounts: { device } }); const asked = (t) => [...new Set(logs(t).map((x) => x.split(':')[1].split('/')[0]))];
  for (const [i, [device, want]] of [['admin', ['admin', 'admin']], ['', ['ops', 'root']], [undefined, ['ops', 'root']]].entries()) {
    const rows = [idr(`m-d1${i}`, 'ops'), idr(`m-d2${i}`, '')]; rows.forEach((t) => put(t, structuredClone(pw))); const o = await mkI(`m-dev${i}`, rows, device); await precheck(o.id); assert.deepEqual(rows.map((t) => pre(o.id, t)[0]), ['pending', 'pending']);
    assert.deepEqual(rows.map(asked), want.map((x) => [x]), `적은 이름 ${JSON.stringify(device)}`); await plan(o.id); await wave(o.id); assert.deepEqual(rows.map((t) => servers.get(t.ip).changed), want.map((x) => [x])); assert.deepEqual(rows.map((t, k) => !!led(t, want[k])?.cur), [true, true]);
  }
  // 앞 판본에서 만든 회차(적은 이름인지 기본값인지 적혀 있지 않다)는 예전 규칙 — 등록부의 계정이 먼저다
  for (const t of [A, D]) put(t, structuredClone(pw)); const old = await mkI('m-devold', [A, D], 'admin'); const cfg = JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', old.id).cfg); delete cfg.accounts.deviceExact; db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify(cfg), old.id);
  await precheck(old.id); assert.deepEqual([asked(A), asked(D)], [['ops'], ['admin']]);
  // ESXi 는 등록부의 계정(vCenter 로그인 이름)이 그 호스트의 계정이 아니다
  assert.deepEqual([O.deviceAccount({ kind: 'esxi', cfg: { accounts: { device: 'svc' } } }, { account: 'administrator@vsphere.local' }), O.deviceAccount({ kind: 'esxi', cfg: { accounts: { device: '' } } }, { account: 'administrator@vsphere.local' }), O.deviceAccount({ kind: 'idrac', cfg: {} }), O.deviceAccount({ kind: 'idrac', cfg: { accounts: { device: 'x', deviceExact: false } } }, { account: 'reg' })], ['svc', 'root', 'root', 'reg']);
});

test('③ iDRAC — 조합 규칙의 주소 조각은 https:// 를 뗀 주소에서 읽고, 원장에는 등록된 주소를 그대로 적는다', async () => {
  await reset(); const rows = [idr('m-ip1', 'root'), idr('m-ip2', 'root'), idr('m-ip3', 'root', { ip: 'https://10.94.7.8:8443/' })]; rows.forEach((t) => put(t, { acc: { root: C[0] } }));
  const o = await mk('m-ip', rows, { kind: 'idrac', method: 'compose', rule: { tokens: [{ type: 'ip', n: 6 }, { type: 'fixed', text: '#Zk' }, { type: 'secret' }] } }); await precheck(o.id); const r = await plan(o.id, { secret: 'Qv7rTw2m' }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  for (const t of rows) { const tail = /^https:\/\/\d+\.\d+\.(\d+)\.(\d+)/.exec(t.ip).slice(1).map((x) => x.padStart(3, '0')).join(''); assert.equal(await val(t, 'root', 'plan'), `${tail}#ZkQv7rTw2m`); assert.equal(led(t, 'root').ip, t.ip.slice(0, 64)); }
});

/* ═══ ④ 범위끼리 · 묶음끼리 같은 새 값 ═══ */

const PW = (n) => `Zeta-${n}-Kappa#77`;
/** 법인 둘(각 n대)의 단일 비밀번호 회차 — 먼저 앞 법인만 점검한다. */
const twoCorps = async (tag, n = 1, extra = {}) => { const a = fleet(`${tag}a`, n); const b = fleet(`${tag}b`, n); const o = await mk(tag, [...a, ...b], { method: 'single', singleScope: 'corp', ...ROOT, ...extra }); await precheck(o.id, { keys: a.map((t) => t.key) }); return { id: o.id, a, b, ka: `${tag}a`, kb: `${tag}b` }; };
const values = (v) => ({ single: { values: v } });

test('④ 단일 비밀번호 — 법인마다 다른 값이어야 한다는 규칙은 나눠 만들어도 지켜진다 · 회차에 없는 법인의 값은 받지 않는다', async () => {
  await reset(); const { id, a, b, ka, kb } = await twoCorps('m-sg'); assert.equal((await plan(id, values({ [ka]: PW(1) }))).ok, true); await precheck(id, { keys: b.map((t) => t.key) });
  assert.deepEqual(await err(plan(id, values({ [kb]: PW(1) }))), [400, 'single-same']); assert.equal(led(b[0], 'root')?.plan ?? null, null); assert.equal(await val(a[0], 'root', 'plan'), PW(1));   // 아무것도 쓰지 않았고 앞의 값은 그대로다
  assert.deepEqual(await err(plan(id, values({ [kb]: PW(2), 'm-nowhere': PW(3) }))), [400, 'bad-input']); assert.equal(led(b[0], 'root')?.plan ?? null, null);
  assert.equal((await plan(id, values({ [kb]: PW(2) }))).ok, true); assert.equal(await val(b[0], 'root', 'plan'), PW(2));
});

test('④ 같은 작전의 다른 회차까지 본다 — 같은 법인에는 같은 값을 쓸 수 있고, 다른 작전 · 버려진 값은 견주지 않는다 · 범위의 단위가 달라도 견준다', async () => {
  await reset(); const x = await twoCorps('m-sx'); assert.equal((await plan(x.id, values({ [x.ka]: PW(4) }))).ok, true);   // 만들기만 하고 아직 바꾸지 않았다(예정 값이 살아 있다)
  const later = async (corp, extra = {}) => { const rows = [lin(`${corp}-l${opsCount()}`, { corp, vcenterId: corp })]; rows.forEach((t) => put(t, { acc: { root: C[0] } })); const o = await mk('m-sx', rows, { method: 'single', singleScope: 'corp', ...ROOT, ...extra }); await precheck(o.id); return { id: o.id, t: rows[0] }; };
  let n = await later(x.kb); assert.deepEqual(await err(plan(n.id, values({ [x.kb]: PW(4) }))), [400, 'single-same']); assert.equal((await plan(n.id, values({ [x.kb]: PW(5) }))).ok, true);
  n = await later(x.ka); assert.equal((await plan(n.id, values({ [x.ka]: PW(4) }))).ok, true, '같은 법인에는 회차가 달라도 같은 값이 자연스럽다');
  n = await later('m-sxc', { campaign: 'm-다른 작전' }); assert.equal((await plan(n.id, values({ 'm-sxc': PW(4) }))).ok, true);
  n = await later('m-sxd', { singleScope: 'kind' }); assert.deepEqual(await err(plan(n.id, values({ 'vm-linux': PW(4) }))), [400, 'single-same'], '법인별로 나눈 값을 종류별 회차에 다시 쓰면 여러 법인이 같은 값이 된다(반증 C15)'); assert.equal((await plan(n.id, values({ 'vm-linux': PW(8) }))).ok, true);
  // 검증까지 끝난 회차의 값도 살아 있는 값이다 — 회차를 닫아도 견준다. 바꾸지 않고 닫은 회차의 값은 버려졌다
  await wave(x.id); assert.deepEqual(st(x.id, x.a[0]), ['changed', '']); await R.closeOp(x.id, { by: 'alice' }); n = await later('m-sxe'); assert.deepEqual(await err(plan(n.id, values({ 'm-sxe': PW(4) }))), [400, 'single-same']);
  const drop = await later('m-sxf'); assert.equal((await plan(drop.id, values({ 'm-sxf': PW(6) }))).ok, true); await R.closeOp(drop.id, { by: 'alice', cancel: true }); n = await later('m-sxg'); assert.equal((await plan(n.id, values({ 'm-sxg': PW(6) }))).ok, true);
  // 그 값을 만든 회차가 이미 바꾸고 닫힌 하나뿐이어도 견준다(남은 예정 값이 없다 — 검증 이력으로 안다)
  const past = await later('m-sxh'); assert.equal((await plan(past.id, values({ 'm-sxh': PW(7) }))).ok, true); await wave(past.id); assert.deepEqual(st(past.id, past.t), ['changed', '']); await R.closeOp(past.id, { by: 'alice' });
  n = await later('m-sxi'); assert.deepEqual(await err(plan(n.id, values({ 'm-sxi': PW(7) }))), [400, 'single-same']);
  // 대상의 종류가 다른 회차(iDRAC)와는 견주지 않는다
  const dev = idr('m-sxj', 'root', { corp: 'm-sxj', vcenterId: 'm-sxj' }); put(dev, { acc: { root: C[0] } }); const dop = await mk('m-sx', [dev], { kind: 'idrac', method: 'single', singleScope: 'corp' }); await precheck(dop.id); assert.deepEqual(pre(dop.id, dev), ['pending', '']);
  assert.equal((await plan(dop.id, values({ 'm-sxj': PW(7) }))).ok, true);
});

test('④ 조합 방식의 ‘다른 서버와 같은 값’ 대수는 이 회차에서 먼저 만든 값까지 합쳐 센다', async () => {
  await reset(); const rows = ['m-x1-077', 'm-x2-077', 'm-x3-077', 'm-x4-088'].map((id) => lin(id)); rows.forEach((t) => put(t, { acc: { root: C[0] } })); const [a, b, c, d] = rows; const rule = { tokens: [{ type: 'host', from: 'tail', n: 3, case: 'keep' }, { type: 'fixed', text: '#Gm-' }, { type: 'secret' }] };
  const o = await mk('m-same', rows, { method: 'compose', rule, ...ROOT }); const step = async (...t) => { await precheck(o.id, { keys: t.map((x) => x.key) }); const r = await plan(o.id, { secret: 'Lpqr47Vw' }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 200)); return [r.servers, r.sameValue]; };
  assert.deepEqual(await step(a), [1, 0]); assert.deepEqual(await step(b, d), [2, 2], 'a 와 b 가 같은 값이다'); await wave(o.id, { keys: [a.key] }); assert.deepEqual(st(o.id, a), ['changed', '']);
  assert.deepEqual(await step(c), [1, 3], '검증까지 끝난 a 도 센다');
  // 세는 것은 서버다 — 한 서버의 두 계정이 같은 값인 것은 '다른 서버와 같은 값' 이 아니다
  assert.equal(sameValueServers(new Map([['s1\nroot', 'A'], ['s1\nadmin', 'A'], ['s2\nroot', 'B']])), 0); assert.equal(sameValueServers(new Map([['s1\nroot', 'A'], ['s1\nadmin', 'A'], ['s2\nroot', 'A']])), 2);
});

test('④ 많은 서버의 새 값은 나눠 만들되 결과는 한 번에 만든 것과 같다 — 어느 묶음에서든 만들지 못한 서버가 있으면 하나도 기록하지 않는다', async () => {
  await reset(); const N = 950; const rows = Array.from({ length: N }, (_, i) => lin(`m-big-${String(i).padStart(4, '0')}`, { corp: 'm-big', vcenterId: 'm-big' }));
  const made = async (name, extra) => { const o = await mk(name, rows, { ...ROOT, ...extra }); db.run("UPDATE op_targets SET pre_state = 'pending', pre_at = 1, accounts = ?, login_account = 'root' WHERE op_id = ?", JSON.stringify([{ account: 'root', state: 'pending' }]), o.id); return o.id; };
  const id = await made('m-big', { method: 'derive' }); const seed = 'seed-Material-0123456789'; const r = await plan(id, { seed }); assert.deepEqual([r.ok, r.servers, r.values, r.excluded], [true, N, N, 0], JSON.stringify(r).slice(0, 200));
  const o = await op(id); const once = planPasswords({ method: 'derive', targets: rows.map((t) => ({ key: `${t.key}\nroot`, tkey: t.key, account: 'root', name: t.hostName, ip: t.ip })), secrets: { seed }, complexity: o.cfg.settings.complexity, candidates: C, opName: `${o.campaign}\n${id}` });
  for (const i of [0, 399, 400, 401, 799, 800, 949]) assert.equal(await val(rows[i], 'root', 'plan'), once.values.get(`${rows[i].key}\nroot`), `${i}번째`);
  await R.closeOp(id, { by: 'alice', cancel: true });
  // 이름이 짧아 조각을 만들 수 없는 서버가 첫 묶음과 셋째 묶음에 하나씩
  for (const i of [3, 900]) rows[i].hostName = rows[i].name = 'ab'; const bad = await made('m-big2', { method: 'compose', rule: { tokens: [{ type: 'host', from: 'tail', n: 5, case: 'keep' }, { type: 'secret' }] } }); const f = await plan(bad, { secret: 'Lpqr47Vw#x' });
  assert.deepEqual([f.ok, f.failureCount, f.failures.map((x) => x.key)], [false, 2, [rows[3].key, rows[900].key]]); assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ?', bad).n, 0); assert.equal((await op(bad)).cfg.secretFp ?? null, null);
  // 넣은 문구 자체가 틀리면 서버마다의 실패가 아니라 그 까닭 하나로 답하고, 역시 아무것도 기록하지 않는다
  const none = await plan(bad, { secret: '' }); assert.deepEqual([none.ok, none.errors.length, none.failures, none.failureCount], [false, 1, [], 0]); assert.match(none.errors[0], /문구/); assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ?', bad).n, 0);
  await R.closeOp(bad, { by: 'alice', cancel: true });
  // 전부 실패해도 화면에는 200대까지만 싣고, 몇 대인지는 그대로 말한다
  for (const t of rows) t.hostName = t.name = 'ab'; const all = await made('m-big3', { method: 'compose', rule: { tokens: [{ type: 'host', from: 'tail', n: 5, case: 'keep' }, { type: 'secret' }] } }); const g = await plan(all, { secret: 'Lpqr47Vw#x' }); assert.deepEqual([g.ok, g.failures.length, g.failureCount], [false, 200, N]);
});

/* ═══ ⑤ 넣은 값이 모두 거부되는 법인의 점검은 멈춘다 ═══ */

const guess = (n = 10) => ({ breaker: { consecutive: 3, sameReason: 5, minSample: n, failPct: 30 }, batchSize: 5, concurrency: 1 });

test('⑤ 한 대도 로그인되지 않고 거부만 쌓이는 법인은 점검을 멈춘다 — 다른 법인은 끝까지 가고, 까닭이 회차 메모에 남고, 다시 누르면 끝까지 간다', async () => {
  await reset(guess()); const bad = fleet('m-gb', 30, 0); const good = fleet('m-gg', 12); const o = await mk('m-guess', [...bad, ...good], ROOT); await precheck(o.id);
  const asked = bad.filter((t) => logs(t).length).length; assert.equal(asked, 10, '최소 표본만큼만 넣고 멈춘다(묶음 5대 · 동시 1)'); assert.deepEqual(states(o.id, good), good.map(() => 'pending'));
  assert.deepEqual([states(o.id, bad).filter((x) => x === 'mismatch').length, bad.filter((t) => row(o.id, t).pre_at == null && row(o.id, t).state === 'pending').length], [10, 20], '넣지 않은 서버는 점검 전 그대로다');
  let v = await op(o.id); assert.match(v.note, /^법인 m-gb: 먼저 점검한 10대에서 넣은 기존 비밀번호가 거부돼 점검을 멈췄습니다\(남은 20대에는 넣지 않았습니다\) — 시도 횟수를 다 쓴 서버의 남은 후보는 시도 창이 지난 뒤 다시 점검하면 넣습니다\. /); assert.deepEqual([v.status, v.cfg.guess], ['idle', { 'm-gb': 10 }]);
  // 확인하고 다시 누른다 — 이번에는 끝까지. 표지는 한 번만 쓴다
  servers.get(bad[25].ip).acc.root = C[1]; await precheck(o.id); assert.equal(bad.filter((t) => logs(t).length).length, 30); assert.deepEqual(pre(o.id, bad[25]), ['pending', '']); v = await op(o.id); assert.equal(v.cfg.guess ?? null, null); assert.doesNotMatch(v.note || '', /점검을 멈췄습니다/);
  // 통과한 법인은 회차를 계속할 수 있다
  assert.equal((await plan(o.id)).servers, 13);
});

test('⑤ 한 대라도 로그인되면 멈추지 않는다 · 닿지 못한 서버와 su 의 거부는 세지 않는다 · 최소 표본은 설정을 따른다', async () => {
  await reset(guess(8)); const one = fleet('m-g1', 25, 0); servers.get(one[7].ip).acc.root = C[0]; const down = fleet('m-g2', 25, 0); down.forEach((t) => { servers.get(t.ip).down = true; }); const su = fleet('m-g3', 25, 0); su.forEach((t) => { servers.get(t.ip).acc.admin = C[0]; });
  const o = await mk('m-guess2', [...one, ...down], ROOT); await precheck(o.id); assert.equal(one.filter((t) => logs(t).length).length, 25); assert.equal(down.filter((t) => row(o.id, t).pre_at != null).length, 25); assert.equal((await op(o.id)).cfg.guess ?? null, null);
  const o2 = await mk('m-guess3', su, { accounts: { linuxLogin: ['admin'] } }); await precheck(o2.id); assert.equal(su.filter((t) => row(o2.id, t).pre_at != null).length, 25, '로그인은 됐다 — root 후보의 거부만으로 멈추지 않는다'); assert.equal((await op(o2.id)).cfg.guess ?? null, null);
  // 로그인 전부 거부인 법인 — 표본 8
  const all = fleet('m-g4', 25, 0); const o3 = await mk('m-guess4', all, ROOT); await precheck(o3.id); assert.equal(all.filter((t) => logs(t).length).length, 10, '표본 8 을 채운 묶음(5대씩)까지'); assert.deepEqual((await op(o3.id)).cfg.guess, { 'm-g4': 10 });
});

test('⑤ 멈춘 법인이 여럿이면 이름과 대수를 모아 말한다 · 고른 서버만 다시 점검해도 그 법인의 확인으로 친다', async () => {
  await reset(guess(5)); const four = ['m-h1', 'm-h2', 'm-h3', 'm-h4'].map((c) => fleet(c, 12, 0)); const o = await mk('m-guess5', four.flat(), ROOT); await precheck(o.id); const v = await op(o.id);
  assert.match(v.note, /^법인 m-h1, 법인 m-h2, 법인 m-h3 외 1곳: 먼저 점검한 20대에서 .*\(남은 28대에는 넣지 않았습니다\)/); assert.deepEqual(v.cfg.guess, { 'm-h1': 5, 'm-h2': 5, 'm-h3': 5, 'm-h4': 5 });
  const left = four[0].filter((t) => !logs(t).length); assert.equal(left.length, 7); await precheck(o.id, { keys: left.map((t) => t.key) }); assert.equal(four[0].every((t) => logs(t).length > 0), true);
});

test('⑤ 엣지로 도는 법인도 같은 규칙으로 멈춘다', async () => {
  await reset(guess(10)); const rows = fleet('m-ge', 25, 0, { exec: 'edge:edge-g' }); const o = await mk('m-guess6', rows, ROOT); const p = R.startPrecheck(o.id); const r = await p; let turns = 0;
  for (;;) { const done = await Promise.race([r.done.then(() => true), B.edgeTurn('edge-g', null, { tries: 60 }).then(() => false, () => null)]); if (done) break; turns += 1; if (turns > 10) throw new Error('끝나지 않음(시험)'); }
  assert.equal(rows.filter((t) => logs(t).length).length, 10); assert.deepEqual((await op(o.id)).cfg.guess, { 'm-ge': 10 }); assert.equal(E.pendingView().length, 0);
});

/* ═══ ⑥ 점검 뒤 바뀐 root · 만료된 비밀번호 ═══ */

const SU = { accounts: { linuxLogin: ['admin', 'root'] } };

test('⑥ 점검 때 맞던 root 비밀번호가 그 뒤 바뀐 서버 — ‘승격 불가’ 로 제외하지 않고, 다시 점검하면 남은 후보까지 넣어 찾는다', async () => {
  await reset(); const t = lin('m-su1'); put(t, { acc: { admin: C[0], root: C[1] }, noDirect: ['root'] }); const o = await mk('m-su', [t], { ...SU, candidates: C.slice(0, 4) }); await precheck(o.id); assert.deepEqual(pre(o.id, t), ['pending', '']); await plan(o.id);
  servers.get(t.ip).acc.root = C[2]; servers.get(t.ip).log = []; await wave(o.id); assert.deepEqual(st(o.id, t), ['mismatch', 'su-changed']); assert.deepEqual(logs(t), ['guest:admin/1', 'guest:su root/2'], '변경 단계는 맞던 값만 넣는다'); assert.equal(servers.get(t.ip).changed ?? null, null); assert.match(reasonText('su-changed'), /점검 때 맞던 root 비밀번호가 거부됨/);
  age(HOUR); assert.equal((await R.retryTargets(o.id, [t.key], { by: 'alice' })).reset, 1); servers.get(t.ip).log = []; await precheck(o.id, { keys: [t.key], all: true });
  assert.deepEqual([pre(o.id, t), logs(t)], [['pending', ''], ['guest:admin/1', 'guest:su root/2', 'guest:su root/3']], '한 번 맞았던 값(잠깐 잠겼을 수 있다)부터 · 앞 점검에서 거부된 1번은 빼고 · 남은 후보로'); await wave(o.id); assert.deepEqual(st(o.id, t), ['changed', '']); assert.deepEqual(servers.get(t.ip).changed, ['root', 'admin']);
});

test('⑥ 바꾸기 전에 다시 점검해도 같다 — 맞던 값을 먼저 넣고, 거부되면 상한 안에서 남은 후보를 넣는다', async () => {
  await reset(); const t = lin('m-su2'); put(t, { acc: { admin: C[0], root: C[1] }, noDirect: ['root'] }); const o = await mk('m-su2', [t], { ...SU, candidates: C.slice(0, 5) }); await precheck(o.id); servers.get(t.ip).acc.root = C[4]; age(HOUR); servers.get(t.ip).log = [];
  await precheck(o.id, { keys: [t.key], all: true }); assert.deepEqual([pre(o.id, t), logs(t)], [['mismatch', 'su-budget'], ['guest:admin/1', 'guest:su root/2', 'guest:su root/3']], '두 번까지 넣고, 남았다고 말한다(승격 불가가 아니다)');
  const seen = []; for (let i = 0; i < 4 && pre(o.id, t)[0] !== 'pending'; i += 1) { age(HOUR); servers.get(t.ip).log = []; await precheck(o.id); seen.push(logs(t).at(-1)); }
  assert.deepEqual([pre(o.id, t), seen], [['pending', ''], ['guest:su root/4', 'guest:su root/5']], '시도 창마다 이어서 넣어 끝내 찾는다');
});

test('⑥ 후보 고르기(순수) — 승격 후보가 남은 까닭을 ‘상한’ 과 ‘변경이라 맞던 값만’ 으로 가른다', () => {
  const vals = ['a', 'b', 'c', 'd'].map((x) => ({ account: null, fp: `fp-${x}`, value: x })); const stt = (o = {}) => ({ rejectsByAccount: new Map(), rejectsTotal: 0, rejected: new Set(), okBefore: new Set(), ...o });
  const pick = (o = {}) => { const r = O.pickTries({ accounts: ['admin'], values: vals, st: stt(o.st), limit: { perAccount: 2, perTarget: 3 }, combo: o.combo === undefined ? { a: 'admin', fp: 'fp-a', rfp: 'fp-c' } : o.combo, comboOnly: o.only !== false, wantSu: true }); return [r.rootTries.map((x) => x.value).join(''), r.rootBudgetHit, r.rootLeft]; };
  assert.deepEqual(pick(), ['c', false, true]); assert.deepEqual(pick({ only: false }), ['ca', true, false]); assert.deepEqual(pick({ only: false, combo: { a: 'admin', fp: 'fp-a' } }), ['ab', true, false]); assert.deepEqual(pick({ combo: { a: 'admin', fp: 'fp-a' } }), ['ab', true, false]);
  assert.deepEqual(pick({ st: { rejected: new Set(['a', 'b', 'd'].map((x) => `su:root\nfp-${x}`)) } }), ['c', false, false], '남은 후보가 없다'); assert.deepEqual(pick({ only: false, st: { rejected: new Set(['a', 'b'].map((x) => `su:root\nfp-${x}`)) } }), ['cd', false, false]);
  assert.deepEqual(pick({ only: false, st: { rejectsByAccount: new Map([['su:root', 1]]) } }), ['c', true, false], '맞던 값 하나가 상한을 채웠다');
  const no = { state: 'excluded', reason: 'no-escalation', attempts: [{ account: 'su:root', fp: 'fp-c', result: 'reject' }], survey: { escSure: true, escalation: 'none', cls: 'no-escalation' } }; const of = (i, r = no) => { const x = refineEscalation({ rootTries: [1], ...i }, r); return [x.state, x.reason, x.survey?.escalation ?? null, x.survey?.cls]; };
  assert.deepEqual(of({ _rootLeft: true }), ['mismatch', 'su-changed', null, 'unknown']); assert.deepEqual(of({ _rootBudgetHit: true, _rootLeft: true }), ['mismatch', 'su-budget', null, 'unknown']); assert.deepEqual(of({}), ['excluded', 'no-escalation', 'none', 'no-escalation']);
  assert.deepEqual(of({ _rootLeft: true }, { ...no, attempts: [], survey: { escalation: 'none' } }).slice(0, 2), ['unreachable', 'unknown-escalation']); assert.deepEqual(of({ _rootLeft: true }, { ...no, reason: 'sudo-log-input' }).slice(0, 2), ['mismatch', 'su-changed']); assert.deepEqual(of({ _rootLeft: true }, { ...no, reason: 'sudo-log-input', attempts: [] }).slice(0, 2), ['excluded', 'sudo-log-input']);
});

test('⑥ sudo 가 ‘비밀번호가 만료됨’ 이라고 답하면 그 까닭을 말한다 — su 로 갈 수 있으면 그 길로 간다', async () => {
  const eng = async (sudo, su, rootTries = [{ fp: 'fp-r1', value: 'r1' }]) => { const asked = []; const ch = { kind: 'ssh', errorKinds: {}, open: async () => ({ login: 'ok', session: { probe: async () => ({ uid: 1000, escalation: 'none', accounts: { root: 'local', admin: 'local' }, uses: {} }), trySudo: async () => sudo, trySu: async (a, v) => { asked.push(v); return su; }, close: async () => {} } }) };
    const r = await runTarget(ch, { key: 'k', family: 'linux', tries: [{ account: 'admin', fp: 'fp-a1', value: 'a1' }], rootTries, want: { root: true, login: true, extra: [] } }, 'precheck'); return [r.state, r.reason, r.survey?.escalation ?? null, asked.length, r.attempts.filter((x) => x.result !== 'ok').map((x) => `${x.account}:${x.result}`).join()]; };
  assert.deepEqual(await eng('expired', 'reject'), ['unreachable', 'password-expired', null, 1, 'su:root:reject']); assert.deepEqual(await eng('expired', 'not-allowed'), ['unreachable', 'password-expired', null, 1, '']); assert.deepEqual(await eng('expired', 'ok', []), ['unreachable', 'password-expired', null, 0, '']);
  assert.deepEqual(await eng('expired', 'ok'), ['pending', '', 'su', 1, '']); assert.deepEqual(await eng('expired', 'error'), ['unreachable', 'password-expired', null, 1, 'su:root:unclear']);
  assert.deepEqual(await eng('not-allowed', 'reject'), ['excluded', 'no-escalation', 'none', 1, 'su:root:reject']); assert.deepEqual((await eng('error', 'reject')).slice(0, 2), ['unreachable', 'unknown-escalation']);
});

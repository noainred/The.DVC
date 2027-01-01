import './_isolateConfig.js';
/**
 * pwrotateTryOrder3141.test.js — v3.141 6차 반증 6B-8: 점검이 넣는 후보의 차례와, 점검이 멈춘 까닭의 말.
 *   ① 이 포탈이 **로그인에만 쓴** 계정(바꾼 적 없다)의 원장 값은 사람이 전에 적은 후보다 — 이번 후보에 없으면 사람이 뺀 것이라 이번 후보를 먼저 넣는다. 후보에도 있으면 지난번에 통한 값이라 맨 앞이고, 이 포탈이 바꾼 값은 언제나 맨 앞이다.
 *     (재현: root 만 바꾸는 서버의 로그인 계정을 사람이 바꾼 뒤 — 옛 값이 창마다 시도 한 번을 먼저 써, 맞는 후보를 둘째로 적은 회차의 점검이 멈췄다)
 *     ‘바꾼 적 없다’ 는 이 줄만 보고 말하지 않는다: 같은 서버일 수 있는 다른 기록에 이 포탈이 바꾼 값으로 적혀 있으면 사람의 옛 후보가 아니다(재현 F-2 — 단일 비밀번호를 후보로 적어 이어 간 서버의 맞는 값이 뒤로 밀려 점검이 멈췄다).
 *   ② 넣지 않은 후보가 남았으면 ‘모두 거부됐다’ 고 하지 않는다 — 시도 창이 지난 뒤 다시 점검하면 이어서 넣는다.
 * 서버는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pworder3141', { source: 'live' }); const { C, X, R, lin, win, put, mk, precheck, plan, wave, pre, op, age, HOUR } = B;
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });
beforeEach(() => B.reset());

let n = 0; const ROOT_ONLY = { accounts: { linuxLogin: ['app'], root: true, loginSelf: false } }; const BOTH = { accounts: { linuxLogin: ['app'], root: true, loginSelf: true } }; const VIA_ROOT = { accounts: { linuxLogin: ['root'], root: false, loginSelf: false, extra: ['svc'] } };   // root 로 들어가기만 한다
const close = (id) => R.closeOp(id, {}, { user: { username: 'alice', role: 'super_admin' } });
const server = (o = {}, x = {}) => { n += 1; const t = (x.family === 'windows' ? win : lin)(`to${n}`, x); const sv = put(t, { acc: { app: C[0], root: C[4] }, sudo: 'ok', log: [], ...o }); return { t, sv }; };
const log = (sv) => sv.log.splice(0).map((x) => x.replace(/^[a-z]+:/, ''));   // 보낸 차례 — ‘계정/후보 번호’(‘?’ = 이 포탈이 만든 값)
/** 앞 분기 — 바꾸고 닫는다. cands = 그때 사람이 적은 후보. */
const quarter = async ({ t, sv }, cands, cfg, state = 'changed') => { n += 1; const o = await mk(`앞 분기 ${n}`, [t], { ...cfg, candidates: cands }); await precheck(o.id); assert.equal((await plan(o.id)).ok, true); await wave(o.id); assert.equal(B.st(o.id, t)[0], state); await close(o.id); log(sv); age(HOUR); };
/** 다음 분기의 점검 — 누를 때마다 [점검의 답, 보낸 차례]. 사이에 시도 창이 지난다. */
const next = async ({ t, sv }, cands, cfg, { times = 1, turn = null } = {}) => { n += 1; const o = await mk(`다음 분기 ${n}`, [t], { ...cfg, candidates: cands }); const out = []; for (let i = 0; i < times; i += 1) { const r = await R.startPrecheck(o.id); if (turn) await turn(); await r.done; out.push([pre(o.id, t).join('/'), log(sv)]); age(HOUR); } await close(o.id); return out; };

test('① 로그인에만 쓴 계정을 사람이 바꿨다 — 이번 후보에 없는 옛 값은 이번 후보 뒤다: 맞는 후보를 둘째로 적어도 첫 점검에 통과한다(sudo · su)', async () => {
  for (const sudo of ['ok', 'not-allowed']) {
    const s = server({ sudo }); await quarter(s, [C[0], C[4]], ROOT_ONLY); s.sv.acc.app = C[2];
    assert.deepEqual(await next(s, [C[1], C[2]], ROOT_ONLY), [['pending/', ['app/2', 'app/3', ...(sudo === 'ok' ? [] : ['su root/?'])]]]);
  }
});

test('① 사람이 적은 후보에도 있으면 지난번에 통한 값이다 — 몇째로 적었든 그것부터 넣는다', async () => {
  const s = server(); await quarter(s, [C[0], C[4]], ROOT_ONLY); assert.deepEqual(await next(s, [C[1], C[2], C[0]], ROOT_ONLY), [['pending/', ['app/1']]]);
});

test('① 옛 값이 아직 맞는데 후보에 적지 않았다 — 버리지 않는다: 이번 후보 다음에 넣고, 시도 횟수가 모자라면 시도 창이 지난 뒤에 이어서 넣는다', async () => {
  const s = server(); await quarter(s, [C[0], C[4]], ROOT_ONLY);
  assert.deepEqual(await next(s, [C[1]], ROOT_ONLY), [['pending/', ['app/2', 'app/1']]]);
  assert.deepEqual(await next(s, [C[2], C[3]], ROOT_ONLY, { times: 2 }), [['mismatch/budget', ['app/3', 'app/4']], ['pending/', ['app/1']]]);
});

test('① 이 포탈이 바꾼 값은 언제나 맨 앞이다 — 바꾸려다 만 계정(서버가 거절했다)의 값은 사람이 적었던 후보라 이번 후보 뒤다: 버리지는 않는다(배포판은 이 값을 원장에 남기지 않아 넣지 못했다)', async () => {
  const s = server(); await quarter(s, [C[0], C[4]], BOTH); assert.deepEqual(await next(s, [C[1], C[2]], BOTH), [['pending/', ['app/?']]]);
  const p = server({ change: (x) => (x.account === 'app' ? 'policy' : 'ok') }); await quarter(p, [C[0], C[4]], ROOT_ONLY); await quarter(p, [C[0]], BOTH, 'failed'); assert.deepEqual(await next(p, [C[1], C[2]], BOTH, { times: 2 }), [['mismatch/budget', ['app/2', 'app/3']], ['pending/', ['app/1']]]);
});

test('① su 로 올라갈 root 도 같다 — root 로 들어가기만 한(바꾸지 않은) 옛 값은 ‘맞던 값’ 으로 앞세우지 않는다 · 후보에도 있으면 그것부터', async () => {
  const from = () => server({ acc: { app: C[3], root: C[0], svc: C[4] }, sudo: 'not-allowed' });
  const s = from(); await quarter(s, [C[0]], VIA_ROOT); s.sv.acc.root = C[2]; assert.deepEqual(await next(s, [C[3], C[2]], ROOT_ONLY), [['pending/', ['app/4', 'su root/4', 'su root/3']]]);
  const u = from(); await quarter(u, [C[0]], VIA_ROOT); assert.deepEqual(await next(u, [C[3], C[1], C[0]], ROOT_ONLY), [['pending/', ['app/4', 'su root/1']]]);
});

test('① Windows — 회차에 이름의 대소문자를 다르게 적어도 같다', async () => {
  const s = server({ acc: { Administrator: C[0], svc: C[4] } }, { family: 'windows' }); await quarter(s, [C[0]], { accounts: { winLogin: ['Administrator'], loginSelf: false, extra: ['svc'] } }); s.sv.acc.Administrator = C[2];
  assert.deepEqual(await next(s, [C[1], C[2]], { accounts: { winLogin: ['administrator'], loginSelf: false, extra: ['svc'] } }), [['pending/', ['Administrator/2', 'Administrator/3']]]);
});

/* 같은 서버일 수 있는 다른 기록 — 앞의 기록(a)에서 바꾸고 지금의 기록(b)으로 이어 간다 */
/** how: again 지우고 다시 등록 · twin VM 과 등록 줄 · twinx 그 둘의 이름이 다르다 · vc vCenter 를 다시 등록 · addr 등록의 주소를 고침 · port 새 포트로 다시 등록. */
const lines = (how, { windows = false, acc = null } = {}) => {
  n += 1; const id = `to${n}`; const ip = `10.92.7.${n}`; const ip2 = how === 'addr' ? `10.92.8.${n}` : ip; const sv = { acc: acc || { app: C[0], root: C[4] }, sudo: 'ok', log: [] }; const seat = (host, x) => ({ host, vcUuid: '', vcAddr: '', vmUuid: '', ...x }); const os = windows ? win : lin;
  const vm = (vc) => ({ ...os(id, { ip }), key: `vm:${vc}:${id}`, reg: `vm:${vc}:${id}`, vcenterId: vc, corp: vc, seat: seat(ip, { vcUuid: `U-${vc}`, vcAddr: `${vc}.test`, vmUuid: `I-${n}`, spot: `v\ni-${n}` }) });
  const bm = (key, host, port, name = id, reg = key) => { const at = windows ? 0 : port; const r = { ...os(id, { ip: host }), key, reg, name, hostName: name, kind: windows ? 'bm-windows' : 'bm-linux', channel: windows ? 'winrm' : 'ssh', port: at, seat: seat(host, { spot: `p\n${host}\n${at}` }) }; delete r.moref; return r; };
  const [a, b] = { again: () => [bm(`bm:${id}`, ip, 22), bm(`bm:${id}b`, ip, 22)], twin: () => [vm('vc1'), bm(`bm:${id}`, ip, 22)], twinx: () => [vm('vc1'), bm(`bm:${id}`, ip, 22, `db-${n}`)], vc: () => [vm('vc1'), vm('vc2')], addr: () => [bm(`bm:${id}`, ip, 22), bm(`bm:${id}~2`, ip2, 22, id, `bm:${id}`)], port: () => [bm(`bm:${id}`, ip, 22), bm(`bm:${id}b`, ip, 2222)] }[how]();
  if (how.startsWith('twin')) { const twin = (r) => ({ key: r.key, name: r.name, hostName: r.hostName }); a.twin = twin(b); b.twin = twin(a); }
  B.servers.set(ip, sv); B.servers.set(ip2, sv); return { a: { t: a, sv }, b: { t: b, sv } };
};
const WAYS = ['again', 'twin', 'twinx', 'vc', 'addr', 'port'];

test('① 이 포탈이 바꾼 값은 같은 서버일 수 있는 다른 기록에 적혀 있어도 맨 앞이다 — 그 값을 후보로 적어 이어 간 줄에는 ‘로그인에만 썼다’ 고 적혀 있다(다시 등록 · VM 과 등록 줄 · vCenter 다시 등록 · 주소 고침 · 새 포트)', async () => {
  for (const how of WAYS) {
    const { a, b } = lines(how); await quarter(a, [C[0], C[4]], BOTH); const made = a.sv.acc.app; await quarter(b, [made], ROOT_ONLY); const l = B.led(b.t, 'app'); assert.deepEqual([l.how, l.changed_at, a.sv.acc.app === made, made === C[0]], ['login', null, true, false], `전제 — ${how}`);
    assert.deepEqual(await next(b, [C[1], C[2]], ROOT_ONLY), [['pending/', ['app/?']]], how);
  }
  const w = lines('twin', { windows: true, acc: { Administrator: C[0] } }); const as = (name, o) => ({ accounts: { winLogin: [name], ...o } }); await quarter(w.a, [C[0]], as('Administrator', { root: true, loginSelf: true })); const made = w.a.sv.acc.Administrator; assert.notEqual(made, C[0]); w.a.sv.acc = { Administrator: made, administrator: made, svc: C[4] };
  const svc = as('administrator', { loginSelf: false, extra: ['svc'] }); await quarter(w.b, [made], svc); assert.equal(B.led(w.b.t, 'administrator').how, 'login', '전제'); assert.deepEqual(await next(w.b, [C[1], C[2]], svc), [['pending/', ['administrator/?']]], 'Windows — 두 기록에 이름의 대소문자가 다르게 적혀 있다');
});

test('① 그 값을 사람이 다시 바꿨으면 — 같은 줄에서 바꾼 값과 같은 답이다: 시도 창마다 한 번 먼저 넣어 보고, 남은 후보는 다음 창에 이어서 넣는다', async () => {
  const want = [['mismatch/budget', ['app/?', 'app/2']], ['pending/', ['app/?', 'app/3']]]; const s = server(); await quarter(s, [C[0], C[4]], BOTH); s.sv.acc.app = C[2]; assert.deepEqual(await next(s, [C[1], C[2]], BOTH, { times: 2 }), want, '같은 줄에서 바꾼 값');
  for (const how of WAYS) { const { a, b } = lines(how); await quarter(a, [C[0], C[4]], BOTH); await quarter(b, [a.sv.acc.app], ROOT_ONLY); a.sv.acc.app = C[2]; assert.deepEqual(await next(b, [C[1], C[2]], ROOT_ONLY, { times: 2 }), want, how); }
});

test('① 다른 기록의 값이 근거가 되지 않는 것 — 사람이 바꾼 값 · 다른 값 · 다른 계정의 같은 값 · 거부된 값 · 열지 못하는 값이면 그대로 이번 후보 뒤다', async () => {
  const H = 'By-Hand-0009!'; const behind = [['pending/', ['app/2', 'app/3']]]; const human = (s, v) => { s.sv.acc.app = v; };
  const scenes = {
    '사람이 바꾼 값': async (a, b) => { await quarter(a, [C[0], C[4]], BOTH); human(a, H); await quarter(a, [H], ROOT_ONLY); assert.equal(B.led(a.t, 'app').changed_at, null, '전제 — 이 포탈이 바꾼 값이 아니다'); await quarter(b, [H], ROOT_ONLY); },
    '다른 값': async (a, b) => { await quarter(a, [C[0], C[4]], BOTH); human(a, H); await quarter(b, [H], ROOT_ONLY); assert.ok(B.led(a.t, 'app').changed_at, '전제'); },
    '다른 계정의 같은 값': async (a, b) => { await quarter(a, [C[0], C[4]], ROOT_ONLY); human(a, a.sv.acc.root); await quarter(b, [a.sv.acc.root], ROOT_ONLY); assert.ok(B.led(a.t, 'root').changed_at, '전제'); assert.equal(await B.val(a.t, 'root'), await B.val(b.t, 'app'), '전제 — 값은 같다'); },
    '거부된 값': async (a, b) => { await quarter(a, [C[0], C[4]], BOTH); await quarter(b, [a.sv.acc.app], ROOT_ONLY); human(a, C[2]); await next(a, [C[3]], ROOT_ONLY); assert.equal(B.db.get("SELECT COALESCE(why, '') AS why FROM ledger_stale WHERE key = ? AND account = 'app'", a.t.key)?.why, '', '전제 — 앞의 기록에서 거부됐다'); },
    '열지 못하는 값': async (a, b) => { await quarter(a, [C[0], C[4]], BOTH); await quarter(b, [a.sv.acc.app], ROOT_ONLY); B.db.run("UPDATE ledger SET cur = 'enc:v1:broken' WHERE key = ? AND account = 'app'", a.t.key); },
  };
  for (const [what, make] of Object.entries(scenes)) for (const how of ['port', 'addr']) { const { a, b } = lines(how); await make(a, b); assert.equal(B.led(b.t, 'app').how, 'login', `전제 — ${what}`); human(b, C[2]); assert.deepEqual(await next(b, [C[1], C[2]], ROOT_ONLY), behind, `${what} · ${how}`); }
});

test('① 엣지로 보내는 묶음도 같은 차례다 — 중앙이 정한 차례를 그대로 싣는다(옛 엣지는 받은 차례대로 넣는다)', async () => {
  const s = server({}, { exec: 'edge:e1' }); const turns = []; const turn = () => B.edgeTurn('e1').then((r) => { turns.push(r.targets[0].tries.map((x) => C.indexOf(x.value) + 1)); });
  { const o = await mk('앞 분기 엣지', [s.t], { ...ROOT_ONLY, candidates: [C[0], C[4]] }); let r = await R.startPrecheck(o.id); await turn(); await r.done; await plan(o.id); r = await R.startWave(o.id, { by: 'alice' }); await turn(); await r.done; assert.equal(B.st(o.id, s.t)[0], 'changed'); await close(o.id); log(s.sv); age(HOUR); turns.length = 0; }
  s.sv.acc.app = C[2]; assert.deepEqual(await next(s, [C[1], C[2]], ROOT_ONLY, { turn }), [['pending/', ['app/2', 'app/3']]]); assert.deepEqual(turns, [[2, 3]]);
});

test('① 시도 기록이 정리된 뒤에도 — 직접 들어간 적이 있는 계정의 원장 값은 맞던 값이다: 잠겨서 거부돼도 다음 시도 창에 다시 넣는다 · su 로만 쓴 root 의 값은 직접 로그인에 다시 넣지 않는다', async () => {
  const cfg = { accounts: { linuxLogin: ['app', 'root'], root: true, loginSelf: true } }; const s = server({ sudo: 'not-allowed', noDirect: ['root'] }); await quarter(s, [C[0], C[4]], cfg); B.db.run('DELETE FROM attempts');
  const now = s.sv.acc.app; n += 1; const o = await mk(`다음 분기 ${n}`, [s.t], { ...cfg, candidates: [C[1]] }); const out = [];
  for (const locked of [true, true, false]) { s.sv.acc.app = locked ? 'Locked-Out-0001!' : now; await precheck(o.id); out.push([pre(o.id, s.t).join('/'), log(s.sv)]); age(HOUR); }   // 다른 곳의 실패로 잠긴 동안은 맞는 값도 거부된다
  assert.deepEqual(out, [['mismatch/budget', ['app/?', 'root/?', 'app/2']], ['mismatch/auth-reject', ['app/?', 'root/2']], ['pending/', ['app/?', 'su root/?']]]);
});

/* ── ② 점검이 멈춘 까닭 ───────────────────────────────────────────────────── */

const GUESS = { breaker: { consecutive: 3, sameReason: 5, minSample: 5, failPct: 30 }, batchSize: 5, concurrency: 1 }; const APP = { accounts: { linuxLogin: ['app'] } }; const ROOT = { accounts: { linuxLogin: ['root'] } };
const fleet = (corp, k, acc = {}) => Array.from({ length: k }, () => server({ acc: { app: 'By-Hand-0001!', root: 'By-Hand-0002!', svc: C[4], ...acc } }, { corp, corpName: `법인 ${corp}`, vcenterId: corp }));
const check = async (name, list, cands, cfg = APP) => { const o = await mk(name, list.map((s) => s.t), { ...cfg, candidates: cands }); await precheck(o.id); return { id: o.id, note: (await op(o.id)).note || '' }; };
const REST = '시도 횟수를 다 쓴 서버의 남은 후보는 시도 창이 지난 뒤 다시 점검하면 넣습니다.'; const LOOK = '후보와 로그인 계정을 확인하세요'; const AGAIN = '그대로 계속하려면 점검을 다시 누르세요';

test('② 넣지 않은 후보가 남았으면 ‘모두 거부’ 라고 하지 않는다 — 다 넣어 본 법인에만 그렇게 말한다', async () => {
  await B.reset(GUESS);
  assert.equal((await check('다 넣음', fleet('o-a', 12), [C[0], C[1]])).note, `법인 o-a: 먼저 점검한 5대에서 넣은 기존 비밀번호가 모두 거부돼 점검을 멈췄습니다(남은 7대에는 넣지 않았습니다) — ${LOOK}. ${AGAIN}`);
  assert.equal((await check('다 넣음 · 남은 서버 없음', fleet('o-b', 5), [C[0], C[1]])).note, `법인 o-b: 점검한 5대에서 넣은 기존 비밀번호가 모두 거부됐습니다 — ${LOOK}`);
  assert.equal((await check('후보가 남음', fleet('o-c', 12), [C[0], C[1], C[2]])).note, `법인 o-c: 먼저 점검한 5대에서 넣은 기존 비밀번호가 거부돼 점검을 멈췄습니다(남은 7대에는 넣지 않았습니다) — ${REST} ${LOOK}. ${AGAIN}`);
  assert.equal((await check('후보가 남음 · 남은 서버 없음', fleet('o-d', 5), [C[0], C[1], C[2]])).note, `법인 o-d: 점검한 5대에서 넣은 기존 비밀번호가 거부됐습니다 — ${REST} ${LOOK}`);
});

test('② 그 말대로 된다 — 시도 창이 지난 뒤 다시 점검하면 남은 후보를 넣어 통과한다 · 한 법인이라도 후보가 남았으면 함께 적은 줄에서 ‘모두’ 라고 하지 않는다', async () => {
  await B.reset(GUESS); const list = fleet('o-e', 6, { app: C[2] }); const o = await check('셋째가 맞음', list, [C[0], C[1], C[2]]); assert.ok(o.note.includes(REST), o.note); for (const s of list) log(s.sv);
  age(HOUR); await precheck(o.id); assert.deepEqual(list.map((s) => pre(o.id, s.t).join('/')), [...Array(5).fill('pending/'), 'mismatch/budget'], '멈춘 뒤에 남은 서버는 처음부터다'); assert.deepEqual([log(list[0].sv), log(list[5].sv)], [['app/3'], ['app/1', 'app/2']]);
  age(HOUR); await precheck(o.id); assert.deepEqual([pre(o.id, list[5].t).join('/'), log(list[5].sv)], ['pending/', ['app/3']]);
  const all = fleet('o-f', 5); const more = fleet('o-g', 5, { root: C[3] }); for (const s of more) { await quarter(s, [C[3]], VIA_ROOT); s.sv.acc.root = 'By-Hand-0003!'; }   // 뒤의 법인에는 원장의 옛 값이 하나 더 있다
  assert.equal((await check('두 법인', [...all, ...more], [C[0], C[1]], ROOT)).note, `법인 o-f, 법인 o-g: 점검한 10대에서 넣은 기존 비밀번호가 거부됐습니다 — ${REST} ${LOOK}`);
});

test('② 먼저 거부된 계정이라 뺀 후보는 ‘시도 횟수를 다 써 남은 것’ 이 아니다 — 기다릴 것 없이 다시 누르면 넣는다 · 횟수 때문에 남은 후보가 따로 있으면 그대로 말한다', async () => {
  await B.reset(GUESS); const both = (...linuxLogin) => ({ accounts: { linuxLogin } }); const held = (k) => `로그인 계정 svc(5대 거부 · ${k}대에 넣지 않음): 먼저 점검한 서버에서 모두 거부돼 더 넣지 않았습니다 — 여러 서버가 함께 쓰는 계정이면 잠길 수 있습니다. ${LOOK}. ${AGAIN}`; const wrong = { svc: 'By-Hand-0004!' };
  const b = fleet('o-i', 6, wrong); const o = await check('계정 둘 · 후보 하나', [...fleet('o-h', 6, wrong), ...b], [C[0]], both('root', 'svc'));
  assert.equal(o.note, `법인 o-h, 법인 o-i: 먼저 점검한 10대에서 넣은 기존 비밀번호가 모두 거부돼 점검을 멈췄습니다(남은 2대에는 넣지 않았습니다) — ${LOOK}. ${AGAIN} · ${held(5)}`);
  assert.deepEqual(b.map((s) => log(s.sv)), [...Array(5).fill(['root/1']), []], '전제 — 뒤의 법인에는 svc 를 넣지 않았다'); await precheck(o.id); assert.deepEqual(b.map((s) => log(s.sv)), [...Array(5).fill(['svc/1']), ['root/1', 'svc/1']], '시도 창을 기다리지 않고 넣는다');
  const c = fleet('o-k', 5, { ...wrong, root: C[1] }); const p = await check('계정 둘 · 후보 둘', [...fleet('o-j', 5, { ...wrong, root: C[0] }), ...c], [C[0], C[1]], both('svc', 'root')); assert.equal(p.note, `법인 o-k: 점검한 5대에서 넣은 기존 비밀번호가 거부됐습니다 — ${REST} ${LOOK} · ${held(5)}`);
  for (const s of c) log(s.sv); age(HOUR); await precheck(p.id); assert.deepEqual(c.map((s) => [pre(p.id, s.t).join('/'), log(s.sv).includes('root/2')]), Array(5).fill(['pending/', true]), '넣지 않은 후보가 맞는 값이었다');
});

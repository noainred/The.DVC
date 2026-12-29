import './_isolateConfig.js';
/**
 * pwrotateWords3141.test.js — v3.141(5차 반증 5H · 5I): 화면 · 감사가 **실제로 한 일과 같은 말**을 하는가. 라우트의 핸들러를 실제로 부르고, 서버가 준 답을 화면의 문구 함수(pwText.js)에 그대로 넣어 본다.
 *   1절 승인 — 잠시 읽지 못하는 것은 ‘다시 요청하라’ 는 까닭이 아니다
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';
import { stripComments } from './_stripComments.js';

process.env.AUTH_ENABLED = 'true'; delete process.env.CENTRAL_URL;
const B = await pwBox('pwwords3141', { source: 'live' });
const { O, R, X, St, db } = B;
// 승인은 요청한 사람이 지금도 자격(계정 · 관리자 · 설정 소유자 · 본인 OTP)이 있을 때만 듣는다 — 두 사람을 실제 계정으로 둔다
fs.writeFileSync(path.join(B.tmp, 'users.json'), JSON.stringify({ users: ['alice', 'bob'].map((username) => ({ username, role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' })) }));
fs.writeFileSync(path.join(B.tmp, 'settings-owners.txt'), 'alice\nbob\n');
const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), source: 'live', vcenters: [{ id: 'vcA', name: '서울 1센터' }, { id: 'vcB', name: '폴란드 2센터' }] };
const BM = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
const RT = await import('../src/routes/admin/pwrotate.js');
const U = await import('../src/pwrotate/unsaved.js');
const ST = await import('../src/sshaccess/state.js');
const CS = await import('../src/pwrotate/credsync.js'); const DM = await import('../src/pwrotate/demoMode.js');
const TX = await import('../../web/src/views/tools/pwrotate/pwText.js');   // 화면이 실제로 쓰는 함수(순수)
const RUN = await import('../src/bmusage/onboard/onboardRun.js'); const IA = await import('../src/bmusage/onboard/importAnalyze.js'); const KVI = await import('../src/keyvault/adapters/idrac.js'); const KVT = await import('../src/keyvault/targets.js'); const IDR = await import('../src/idrac/registry.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const chains = new Map();
{ const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
/** 핸들러만 부른다(던진 거절은 핸들러 안에서 응답이 된다). */
async function call(key, { id = '', body = {}, query = {}, user = 'alice' } = {}) {
  const [m, p] = key.split(' ');
  const res = { code: 200, body: null, set() { return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = JSON.parse(JSON.stringify(b)); return this; }, send(b) { this.body = b; return this; } };
  await chains.get(key).at(-1)({ method: m.toUpperCase(), route: { path: p }, body, params: { id }, query, user: { username: user }, ip: '127.0.0.1', headers: {}, get() { return ''; } }, res); return res;
}
const OPS = '/pwrotate/ops/:id';
const audits = (id) => fs.readFileSync(path.join(B.tmp, 'audit.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.target === id).map((l) => `${l.action} | ${l.detail}`);
const quiet = async (fn) => { const c = [console.warn, console.error, console.log]; console.warn = console.error = console.log = () => {}; try { return await fn(); } finally { [console.warn, console.error, console.log] = c; } };

/* ── 등록부의 서버 — acc 가 있으면 공통 계정으로, 없으면 자기 비밀번호로 붙는다 ── */
const SHARED = 'Shared#Common-1'; let host = 0; let accSeq = 0;
const reset = (o = {}) => B.reset({ credSync: true, batchSize: 5, concurrency: 1, ...o });
const acct = (name = '', over = {}) => { accSeq += 1; const r = KS.saveAccount({ name: name || `acc-${accSeq}`, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: SHARED, features: ['bm-usage', 'bm-storage'], ...over }, { by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account; };
const raw = (id) => BM.bmServerRawOf(id);
function share(id, acc) { const s = raw(id); assert.equal(BM.setBmServerCredRef(id, acc.id, { expectAddr: addrKey(s.host, s.port, s.username) }).ok, true); }
function server(acc = null, { vc = 'vcA' } = {}) {
  host += 1; const ip = `10.71.${Math.floor(host / 200)}.${(host % 200) + 1}`; const r = BM.saveBmServer({ name: `s${host}`, host: ip, port: 22, username: 'monitor', password: acc ? '' : SHARED, mounts: ['/'], enabled: true, vcenterId: vc }); assert.equal(r.ok, true, JSON.stringify(r));
  B.servers.set(ip, { acc: { monitor: SHARED, root: SHARED }, log: [], sudo: 'ok' }); if (acc) share(r.server.id, acc); return r.server.id;
}
const row = (id) => { const s = raw(id); return { key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: s.name, hostName: s.name, ip: s.host, port: 22, vcenterId: s.vcenterId, corp: s.vcenterId, corpName: s.vcenterId === 'vcA' ? '서울 1센터' : '폴란드 2센터', exec: 'local', ad: 'unknown' }; };
/** 사전 점검 · 새 값까지 마친 회차 */
async function ready(name, ids, { plan = {}, ...over } = {}) {
  const op = await O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [SHARED], accounts: { linuxLogin: ['monitor'], winLogin: ['monitor'], root: false }, pilotCount: 5, ...over }, { by: 'alice', _targets: { rows: ids.map(row) } });
  await B.precheck(op.id); const p = await B.plan(op.id, plan); assert.equal(p.ok, true, JSON.stringify(p)); return op.id;
}
const preview = async (id, corps) => (await call(`get ${OPS}/wave-preview`, { id, query: corps ? { corps: JSON.stringify(corps) } : {} })).body;
/** 공통 계정 저장소를 못 읽는 동안(권한 오류) — 어느 계정으로 붙는 서버인지 모른다. */
async function unreadable(fn) {
  const rd = fs.readFileSync; const op = fs.openSync; const bad = (f) => typeof f === 'string' && path.basename(f) === 'ssh-keys.json'; const boom = () => { throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); };
  fs.readFileSync = (f, ...a) => (bad(f) ? boom() : rd(f, ...a)); fs.openSync = (f, ...a) => (bad(f) ? boom() : op(f, ...a)); KS._resetKeyStoreForTest();
  try { return await quiet(async () => { assert.ok(KS.keyStoreLoadError(), '저장소를 못 읽는 상태를 만들었다'); return fn(); }); } finally { fs.readFileSync = rd; fs.openSync = op; KS._resetKeyStoreForTest(); assert.equal(KS.keyStoreLoadError() || null, null); }
}

/* ── 1절 — 승인 상자(H-2) ── */
const LATE = '요청 뒤 공통 계정으로 접속하는 서버가 생겼습니다';
/** 그 회차를 보고 있는 승인자의 화면이 하는 말 — 맨 위 안내 · 요청의 붉은 줄 · 공통 계정 상자. */
async function approver(id) { const [v, pv] = [await O.opView(id), await preview(id)]; return { gap: pv.approvalGap, top: TX.nextHint(v, { gap: pv.approvalGap, outside: pv.outside, ahead: pv.behind, shared: pv.shared }), red: TX.approvalView(v, pv.approvalGap)?.gap, box: TX.approvalNotice(pv.shared), shared: pv.shared }; }
const approve = async (id) => { const r = await quiet(() => call(`post ${OPS}/approve`, { id, user: 'bob', body: { digest: 'x' } }).then(async (first) => (first.body.code !== 'approval-changed' ? first : call(`post ${OPS}/approve`, { id, user: 'bob', body: { digest: (await O.opRow(id)).approvals.digest } })))); for (let i = 0; i < 400 && R.isRunning(id); i += 1) await new Promise((ok) => { setTimeout(ok, 5); }); return r; };
const states = (id) => db.all('SELECT key, state FROM op_targets WHERE op_id = ? ORDER BY seq', id).map((r) => r.state);

test('H-2 승인을 기다리는 사이 공통 계정 저장소를 잠시 못 읽으면 ‘지금은 승인해도 시작하지 않습니다’ 하나만 말한다 — 취소하고 다시 요청하라고 하지 않고, 돌아오면 그 요청 그대로 승인된다', async () => {
  await reset({ twoPerson: true });
  for (const splitShared of [true, false]) {   // 나누는 요청 · 나누지 않는 요청(이번에 바꾸지 않는 계정으로 붙는 서버뿐이라 나눌 것이 없었다 — 못 읽는 동안에는 그것도 모른다)
    const op = await ready(`못 읽음 ${splitShared}`, [server(acct('', splitShared ? {} : { username: 'svc-other' })), server()], { splitShared });
    assert.equal((await call(`post ${OPS}/wave`, { id: op, body: {} })).body.needApproval, true, '전제'); let v = await approver(op); assert.deepEqual([v.gap, v.red, v.box?.block ?? false, v.shared.n], ['', '', false, splitShared ? 1 : 0], '전제 — 읽히는 동안에는 승인할 수 있다');
    await unreadable(async () => { v = await approver(op); });
    assert.deepEqual([v.shared.heldN, v.gap, v.red], [1, '', '']); assert.match(v.top, /승인을 기다립니다/); assert.doesNotMatch(v.top, /취소|다시 시작|승인할 수 없습니다/);
    assert.equal(v.box.block, true, '승인 단추는 잠긴다(‘다시 확인’ 이 보인다)'); assert.match(v.box.text, /지금은 승인해도 시작하지 않습니다/); assert.doesNotMatch(v.box.text, /취소|다시 요청/);
    const r = await approve(op); assert.equal(r.code, 200, JSON.stringify(r.body)); assert.deepEqual(states(op), ['changed', 'changed']);
  }
});
test('H-2 정말 다시 요청해야 하는 때는 지금처럼 말한다 — 나누지 않는 요청 뒤에 공통 계정 서버가 생겼다 · 못 읽는 동안의 승인은 시작하지 않는다(409)', async () => {
  await reset({ twoPerson: true }); const acc = acct(); const [a, b] = [server(), server()]; const op = await ready('늦게 생김', [a, b], { splitShared: false }); await call(`post ${OPS}/wave`, { id: op, body: {} }); share(b, acc);
  let v = await approver(op); assert.equal(v.gap, LATE); assert.equal(v.red, `${LATE} — 이 요청으로는 시작할 수 없습니다. 요청을 취소하고 다시 요청하세요.`); assert.match(v.top, /이제 승인할 수 없습니다/); assert.match(v.box.text, /요청 취소/);
  // 그 위에 저장소까지 못 읽으면 먼저 할 일은 읽히게 하는 것이다 — 돌아오면 다시 요청하라고 한다
  await unreadable(async () => { v = await approver(op); }); assert.deepEqual([v.gap, v.box.block], ['', true]); assert.equal((await approver(op)).gap, LATE);
  // 일부만 못 읽은 답(공통 계정 서버가 하나 있고, 하나는 모른다)도 같다
  const pv = await R.previewWave(op); const sh = (o) => ({ mode: 'ask', n: 0, heldN: 0, names: [], accounts: 0, held: {}, heldText: '', ...o }); const gap = (o) => R.approvalGapOf(pv, { shared: sh(o) }); const one = { 'store-unreadable': 1 };
  assert.deepEqual(await Promise.all([gap({}), gap({ n: 1 }), gap({ heldN: 1, held: one }), gap({ n: 1, heldN: 1, held: one }), gap({ mode: 'split', n: 1 }), gap({ mode: 'split', n: 1, heldN: 1, held: one }), gap({ mode: 'single', n: 1, heldN: 1, held: one }), gap({ mode: 'nosync', n: 1 })]), ['', LATE, '', '', '', '', '', '']);
  // 화면이 막는 것과 따로, 서버도 시작하지 않는다 — 나누지 않는 요청도, 나누는 요청도
  const [c, d] = [server(acct()), server()]; const split = await ready('나누는 요청', [c, d], { splitShared: true }); await call(`post ${OPS}/wave`, { id: split, body: {} });
  for (const id of [op, split]) { let r; await unreadable(async () => { r = await approve(id); }); assert.deepEqual([r.code, r.body.code], [409, 'PW_SHARED']); assert.deepEqual(states(id), ['pending', 'pending']); }
  assert.deepEqual([a, b, c, d].map((id) => B.servers.get(raw(id).host).acc.monitor), [SHARED, SHARED, SHARED, SHARED]);
});

/* ── 2절 — 맨 위 안내가 바로 아래 상자와 같은 말을 하는가(H-3 · H-6): 서버의 실제 응답을 화면의 문구 함수에 넣는다 ── */
const wait = async (id) => { for (let i = 0; i < 400 && R.isRunning(id); i += 1) await new Promise((ok) => { setTimeout(ok, 5); }); };
const go = async (id, body = {}) => { const r = await quiet(() => call(`post ${OPS}/wave`, { id, body })); await wait(id); return r; };
/** 회차 화면의 맨 위 한 줄 — PwRun.jsx 와 같은 재료(회차 응답 · 다음 단계 미리보기). 저장 못 한 서버의 셈은 5초 남겨 두므로 버리고 새로 읽는다. */
async function screen(id) { U.forgetView(id); const op = (await call(`get ${OPS}`, { id })).body.op; const pv = ['done', 'cancelled'].includes(op.status) ? null : await preview(id); return { op, pv, top: TX.nextHint(op, { outside: pv?.outside, ahead: pv?.behind, gap: pv?.approvalGap, shared: pv?.shared }), again: TX.recheckLeft(op) }; }
/** 등록부의 비밀번호를 고친다(사람이 넣은 값 · 백업 되돌리기). */
const setPw = (id, password) => { const { mounts, name, host: h, port, username, vcenterId } = raw(id); const r = BM.saveBmServer({ id, name, host: h, port, username, password, mounts, enabled: true, vcenterId }); assert.equal(r.ok, true, JSON.stringify(r)); };

test('H-3 바꾼 비밀번호가 포탈에 없는 서버가 남은 회차 — 맨 위도 재검증을 누르라고 하고 그 단추는 열려 있다 · 재검증으로 다시 저장되면 그때 닫으라고 한다', async () => {
  await reset(); const [a, b] = [server(), server()]; const op = await ready('저장 못 함', [a, b]); assert.equal((await go(op)).code, 200); let v = await screen(op); assert.deepEqual(states(op), ['changed', 'changed']); assert.equal(v.top, '모든 서버를 처리했습니다 — 회차를 닫으세요.', '전제 — 둘 다 저장됐다');
  setPw(a, SHARED);   // 백업을 되돌렸다 — 포탈에 바꾸기 전의 값이 있다
  v = await screen(op); assert.equal(v.op.unsaved.toSave, 1); assert.match(v.op.unsaved.text, /‘재검증’ 을 누르면/); assert.equal(v.top, '바꾼 비밀번호가 포탈에 저장돼 있지 않은 서버가 1대 있습니다 — 까닭을 고친 뒤 ⑥ 의 ‘변경된 서버 재검증’ 을 누르세요.'); assert.ok(v.again > 0, '재검증 단추가 열려 있다');
  const r = await quiet(() => call(`post ${OPS}/verify`, { id: op, body: { re: true } })); assert.equal(r.code, 200, JSON.stringify(r.body)); await wait(op); v = await screen(op); assert.equal(v.op.unsaved.text, ''); assert.equal(v.top, '모든 서버를 처리했습니다 — 회차를 닫으세요.');
});
test('H-6 공통 계정 저장소를 못 읽어 시작이 잠긴 미리보기 — 맨 위도 지금은 시작할 수 없다고 하고 준비된 대수를 말하지 않는다 · 읽히면 시작하라고 한다', async () => {
  await reset(); for (const splitShared of [true, false]) {
    const op = await ready(`못 읽음 시작 ${splitShared}`, [server(acct()), server(), server()], { splitShared }); let v; await unreadable(async () => { v = await screen(op); });
    assert.equal(v.op.waiting.ready, 3, '전제 — 준비된 서버는 있다'); assert.deepEqual([TX.sharedNotice(v.pv.shared).block, TX.sharedNotice(v.pv.shared).split], [true, false]); assert.equal(v.top, '④ 시험 변경은 지금 시작할 수 없습니다 — 공통 계정을 쓰는 서버의 비밀번호를 나눌 수 없습니다(그 상자의 안내를 보세요).');
    let r; await unreadable(async () => { r = await go(op); }); assert.deepEqual([r.code, r.body.code], [409, 'PW_SHARED'], '서버도 시작하지 않는다'); assert.match((await screen(op)).top, /^④ 시험 변경을 시작하세요\(준비된 3대\)/);
  }
});

/* ── 3절 — ‘자기 비밀번호로 나눔 N대’ 는 이번에 실제로 보내는 서버만(H-4) ── */
/** 지금은 vcA 만 열려 있는 허용 시간 — UTC 로 한 시간 전부터 한 시간 뒤까지 · vcB 는 다섯 시간 어긋난 시간대(늘 밖). 자정을 넘어도 같다. */
const onlyA = () => { const at = (h) => new Date(Date.now() + h * 3_600_000).toISOString().slice(11, 16); return { window: { enabled: true, start: at(-1), end: at(1), tz: 'UTC', tzByCorp: { vcB: 'Asia/Karachi' } } }; };
const last = (id, action) => { const l = audits(id).filter((x) => x.startsWith(`${action} | `)).at(-1); return l && l.slice(action.length + 3); };
const START = '비밀번호 변경 단계 시작'; const ASK = '비밀번호 변경 단계 승인 요청'; const OK = '비밀번호 변경 단계 승인 · 시작';
const ownPw = (id) => raw(id).split?.password;

test('H-4 허용 시간 밖인 서버는 나눈 수에 넣지 않는다 — 시작 상자 · 감사가 같은 수를 말하고 실제로 나뉜 서버와 같다 · 창이 열린 뒤의 시작은 나머지를 센다', async () => {
  await reset(onlyA()); const [accA, accB] = [acct('서울-공통'), acct('폴란드-공통', { corp: 'vcB' })]; const [a, own, b, c] = [server(accA), server(), server(accB, { vc: 'vcB' }), server(accB, { vc: 'vcB' })];
  const op = await ready('일부 밖', [a, own, b, c], { splitShared: true }); const v = await screen(op); assert.deepEqual([v.pv.count, v.pv.outside?.n], [4, 2], '전제 — 폴란드 두 대는 지금 허용 시간 밖이다');
  assert.match(TX.sharedNotice(v.pv.shared).text, /^공통 계정\(‘서울-공통’\)으로 접속하는 서버 1대는 바꾸기 직전에/, '시작 상자 — 이번에 보내는 서버의 수와 그 계정만'); assert.equal((await go(op)).code, 200);
  assert.equal(last(op, START), '단계 0 · 2대 · 허용 시간 밖이라 보내지 않음 2대 · 공통 계정 서버 1대는 바꾸기 직전에 자기 비밀번호로 나눔'); assert.deepEqual([a, b, c].map((id) => !!ownPw(id)), [true, false, false], '실제로 나뉜 서버'); assert.deepEqual(states(op), ['changed', 'changed', 'pending', 'pending']);
  St.saveSettings({ ...St.loadSettings(), window: { enabled: false } }); db.run("UPDATE ops SET cfg = json_set(cfg, '$.settings.window.enabled', json('false')) WHERE id = ?", op);   // 창이 열렸다
  assert.match(TX.sharedNotice((await screen(op)).pv.shared).text, /^공통 계정\(‘폴란드-공통’\)으로 접속하는 서버 2대는/); assert.equal((await go(op)).code, 200); assert.equal(last(op, START), '단계 1 · 2대 · 공통 계정 서버 2대는 바꾸기 직전에 자기 비밀번호로 나눔'); assert.deepEqual([b, c].map((id) => !!ownPw(id)), [true, true]);
});
test('H-4 창 밖 서버만 공통 계정이면 — 나누는 회차는 나눈 서버가 없다고 하고(상자도 말하지 않는다), 나누지 않는 회차는 지금처럼 ‘나누고’ 를 묻는다(창이 열린 뒤의 승인이 그때 막히지 않게)', async () => {
  await reset(onlyA()); const acc = acct('폴란드-둘째', { corp: 'vcB' }); const mk = () => [server(), server(acc, { vc: 'vcB' })];
  const on = await ready('밖에만 · 나눔', mk(), { splitShared: true }); assert.equal(TX.sharedNotice((await screen(on)).pv.shared), null); assert.equal((await go(on)).code, 200); assert.equal(last(on, START), '단계 0 · 1대 · 허용 시간 밖이라 보내지 않음 1대');
  const [x, y] = mk(); const off = await ready('밖에만 · 묻기', [x, y], { splitShared: false }); const n = TX.sharedNotice((await screen(off)).pv.shared); assert.deepEqual([n.block, n.split], [true, true]); assert.match(n.text, /^공통 계정\(‘폴란드-둘째’\)으로 접속하는 서버 1대가 이번 단계에 있습니다/);
  const no = await go(off); assert.deepEqual([no.code, no.body.code], [409, 'PW_SHARED']); const yes = await go(off, { splitShared: true }); assert.equal(yes.code, 200); assert.equal(last(off, START), '단계 0 · 1대 · 허용 시간 밖이라 보내지 않음 1대 · 공통 계정 나누기 켬'); assert.deepEqual([!!ownPw(y), states(off)], [false, ['changed', 'pending']]);
});
test('H-4 ‘이번에 보내는 서버’ 는 실행이 보는 것과 같은 허용 시간으로 가린다 — 적힌 법인은 열려 있어도 주소가 같은 목록 서버의 법인이 닫혀 있으면 세지 않는다 · 정지돼 있다는 수도 이번에 보내는 서버만', async () => {
  await reset(onlyA()); const [accA, accB] = [acct(), acct('', { corp: 'vcB' })]; const [a, twin, b] = [server(accA), server(accA), server(accB, { vc: 'vcB' })]; const op = await ready('주소가 같은 법인', [a, twin, b], { splitShared: true });
  db.run("UPDATE op_targets SET ref = json_set(ref, '$.same', json('[[\"vcB\",\"폴란드 2센터\"]]')) WHERE op_id = ? AND key = ?", op, `bm:${twin}`); for (const x of [accB]) assert.equal(ST.setAccountStop(x.id, { server: 'x', version: KS.accountSecretVersion(KS.accountById(x.id)) }).ok, true);
  const v = await screen(op); assert.equal(v.pv.outside?.n, 2); assert.match(TX.sharedNotice(v.pv.shared).text, /으로 접속하는 서버 1대는 바꾸기 직전에/); assert.doesNotMatch(TX.sharedNotice(v.pv.shared).text, /정지돼/); assert.deepEqual(['held', 'total'].filter((k) => k in v.pv.shared), [], '안쪽 칸은 응답에 싣지 않는다');
  assert.equal((await go(op)).code, 200); assert.equal(last(op, START), '단계 0 · 1대 · 허용 시간 밖이라 보내지 않음 2대 · 공통 계정 서버 1대는 바꾸기 직전에 자기 비밀번호로 나눔'); assert.deepEqual([a, twin, b].map((id) => !!ownPw(id)), [true, false, false]);
});
test('H-4 승인 — 요청의 줄은 요청한 대수 가운데 나눌 서버 전부, 승인해 시작한 줄은 그때 실제로 보낸 서버만 센다', async () => {
  await reset({ twoPerson: true, ...onlyA() }); const [accA, accB] = [acct(), acct('', { corp: 'vcB' })]; const ids = [server(accA), server(accB, { vc: 'vcB' }), server(accB, { vc: 'vcB' })]; const op = await ready('승인', ids, { splitShared: true });
  assert.equal((await go(op)).body.needApproval, true); assert.equal(last(op, ASK), '단계 0 · 3대 · 전체 단계 · 공통 계정 서버 3대는 바꾸기 직전에 자기 비밀번호로 나눔'); const pv = await preview(op); assert.equal(pv.approvalGap, ''); assert.match(TX.approvalNotice(pv.shared).text, /^승인하면 공통 계정\(.*\)으로 접속하는 서버 1대는/);
  assert.equal((await approve(op)).code, 200); assert.match(last(op, OK), /^단계 0 · 1대 · 허용 시간 밖이라 보내지 않음 2대 · 공통 계정 서버 1대는 바꾸기 직전에 자기 비밀번호로 나눔 · 요청 alice/); assert.deepEqual(ids.map((id) => !!ownPw(id)), [true, false, false]);
});

/* ── 4절 — 회차를 닫을 때 · 닫은 뒤에 저장 계정에 하는 일을 사실대로 말한다(H-5 · H-10) ── */
const NEW = 'Zx9#Single-Value-2026a'; const JSX = fs.readFileSync(new URL('../../web/src/views/tools/pwrotate/PwRun.jsx', import.meta.url), 'utf8');
/** 공통 값을 저장하는 곳 — 저장하기 전의 로그인 확인만 대신한다(서버에 접속하지 않는다). iDRAC 은 장비 d1 하나를 등록한 스캔 대역 하나. */
const stores = () => { const saved = []; const range = { id: 'r1', datacenterId: 'dc1', username: 'root', password: 'Old#Range-1', ranges: ['10.94.0.0/24'] };
  return { saved, saveAccountChecked: async ({ input }) => { saved.push(input.id); return { ok: true }; },
    scanRanges: { scanRangesLoadError: () => null, listScanRanges: () => [{ id: 'r1' }], getScanRangeRaw: () => ({ ...range }), saveScanRanges: (p) => { saved.push(p.id); return { ok: true }; } }, idrac: { registryLoadError: () => null, loadRegistry: () => [{ id: 'd1', username: 'root', type: 'idrac' }], makeScanReplaceScope: () => () => true, isHpeEntry: () => false } }; };
/** 바꾸고 검증까지 끝난 회차(서버마다의 저장은 하지 않는다 — 원장까지만). target = 서버 번호 | 'idrac' | 'esxi' */
async function done(campaign, target, { method = 'single', status = 'done' } = {}) {
  const t = target === 'idrac' ? B.idr('d1', 'root') : target === 'esxi' ? { ...B.idr('h1', 'root'), key: 'esxi:vcA:h1', kind: 'esxi', channel: 'esxi' } : row(target); const kind = ['idrac', 'esxi'].includes(target) ? target : 'os'; const account = kind === 'os' ? 'monitor' : 'root';
  const op = await O.createOp({ campaign, kind, method, ...(method === 'single' ? { singleScope: 'all' } : {}), ...(kind === 'esxi' ? {} : { candidates: [SHARED] }), accounts: kind === 'os' ? { linuxLogin: ['monitor'], winLogin: ['monitor'], root: false } : kind === 'idrac' ? { device: 'root' } : {}, pilotCount: 5 }, { by: 'alice', _targets: { rows: [t] } });
  if (kind !== 'esxi') { await B.L.planValues(op.id, campaign, [{ key: t.key, account, value: method === 'single' ? NEW : `Rnd#${op.id}-Aa1`, name: 'x', ip: t.ip, corp: t.corp, kind: t.kind }], { by: 'alice' }); await B.L.markSent(op.id, t.key, account); assert.equal((await B.L.commitVerified(op.id, campaign, t.key, account, {})).ok, true); }
  db.run('UPDATE ops SET status = ? WHERE id = ?', status, op.id); return op.id;
}
const closeView = async (id) => (await call(`get ${OPS}/close-preview`, { id })).body;

test('H-5 닫기 확인 창 — 닫을 때 공통 계정을 갱신할 수 있는 회차(단일 비밀번호)에서만 그 조건을 말하고, 서버마다 저장된 값은 닫기 전에 이미 갱신돼 있다 · 방식 · 갱신 끔 · 종류 · 데모에 따라 실제로 하는 일과 같다', async () => {
  await reset(); const secret = { single: { values: { '*': NEW } } }; const said = {};
  // ① 실제로 바꾼 회차 — 닫기 전에 저장돼 있는가 · 닫을 때 공통 계정을 쓰는가
  for (const [name, over, use, own, shared] of [['단일', { method: 'single', singleScope: 'all', plan: secret }, 'single', true, 1], ['무작위 · 나눔', { splitShared: true }, 'each', true, 0], ['단일 · 갱신 끔', { method: 'single', singleScope: 'all', plan: secret, off: true }, 'off', false, 0], ['무작위 · 갱신 끔', { off: true }, 'off', false, 0]]) {
    const { off, ...o } = over; await reset({ credSync: !off }); const acc = acct(); const [mine, com] = [server(), server(acc)]; const id = await ready(name, [mine, com], o); assert.equal((await go(id)).code, 200); assert.deepEqual(states(id), ['changed', 'changed'], name);
    const now = (x) => B.servers.get(raw(x).host).acc.monitor; assert.equal(raw(mine).password === now(mine), own, `${name} — 닫기 전에 서버의 저장 값이 새 값인가`); said[use] = await closeView(id); assert.equal(said[use].store, use, name);
    const d = stores(); const r = await CS.syncSharedForOp(id, { _deps: { saveAccountChecked: d.saveAccountChecked } }); assert.deepEqual([r.accounts.updated, d.saved], [shared, shared ? [acc.id] : []], `${name} — 닫을 때 공통 계정`); assert.equal(r.why, off ? 'disabled' : undefined);
  }
  // ② iDRAC · ESXi — 스캔 대역 계정은 단일일 때만, ESXi 는 저장하는 곳이 없다
  await reset(); for (const [target, method, use, n] of [['idrac', 'single', 'single', 1], ['idrac', 'random', 'each', 0], ['esxi', 'random', '', 0]]) { const id = await done(`장비 ${target} ${method}`, target, { method, status: 'idle' }); assert.equal((await closeView(id)).store, use, `${target} ${method}`); const d = stores(); assert.equal((await CS.syncSharedForOp(id, { _deps: d })).scanRanges.updated, n); assert.equal(d.saved.length, n); }
  // ③ 데모 — 저장 계정을 고치지 않는다
  X._setChannelsForTest(null); try { await DM.inMode(true, async () => { const op = await O.createOp({ campaign: '데모', kind: 'os', method: 'single', singleScope: 'all' }, { by: 'alice', _targets: { rows: [B.lin('demo-1')] } }); assert.equal((await O.closePreview(op.id)).store, ''); assert.equal((await CS.syncSharedForOp(op.id)).why, 'demo'); }); } finally { await reset(); }
  // 화면 — 서버가 준 칸으로만 고른다
  const box = JSX.slice(JSX.indexOf('function CloseConfirm('), JSX.indexOf('function ResolveConfirm(')); assert.match(box, /\{cancel \? null : <NoteBox>저장 계정 갱신은 <b[^>]*>같은 작전의 회차 전체<\/b>에서 그 계정이 모두 검증됐을 때만 합니다\.\{CLOSE_STORE\[pv\?\.store\] \? ` \$\{CLOSE_STORE\[pv\.store\]\}` : ''\}<\/NoteBox>\}/, '컨펌한 시안의 문장 그대로 + 보태는 글');
  assert.match(TX.CLOSE_STORE.each, /여러 서버가 함께 쓰는 저장 계정은 갱신하지 않습니다/); assert.match(TX.CLOSE_STORE.off, /^이 회차는 저장 계정을 갱신하지 않습니다/); assert.deepEqual(Object.keys(TX.CLOSE_STORE).sort(), ['each', 'off', 'single']);
});

test('H-10 ‘공통 계정 다시 판정…’ 은 눌러서 갱신될 수 있는 작전에서만 연다 — 서버마다 다른 값을 쓴 회차가 있거나 갱신을 끈 회차뿐이면 까닭을 말한다 · 실제 다시 판정의 결과와 같다', async () => {
  const OFF = { credSync: false }; const seen = async (id) => { const v = (await call(`get ${OPS}`, { id })).body.op; return [v.sharedStore, v.sharedRejudge, v.rejudgeNo]; };
  /** 작전 하나 — [서버를 바꾼 방식, 설정, 상태, 자기 비밀번호 서버인가] 마다 회차 하나. 답 = 회차마다 화면이 받는 세 칸 · 다시 판정이 실제로 갱신한 수. */
  const campaign = async (what, list) => { const name = `판정 ${what}`; const acc = acct(); const ids = []; for (const [method, o = {}, status = 'done', own = false] of list) { await St.saveSettings({ ...St.loadSettings(), credSync: true, ...o }); ids.push(await done(name, server(own ? null : acc), { method, status })); } await St.saveSettings({ ...St.loadSettings(), credSync: true });
    const d = stores(); const r = await CS.rejudgeShared(name, { _deps: { saveAccountChecked: d.saveAccountChecked } }); return { views: await Promise.all(ids.map(seen)), updated: r.updated, code: r.code }; };
  const yes = [true, true, '']; const no = (why) => [true, false, why]; await reset();
  assert.deepEqual(await campaign('무작위', [['random']]), { views: [no('each')], updated: 0, code: undefined });
  assert.deepEqual(await campaign('단일', [['single'], ['single']]), { views: [yes, yes], updated: 1, code: undefined });
  assert.deepEqual(await campaign('섞임', [['single'], ['random']]), { views: [no('each'), no('each')], updated: 0, code: undefined }, '하나라도 다른 방식이면 단일 회차에서 눌러도 세기만 한다');
  // 변경을 시작하기 전에 취소한 회차는 아무 서버도 바꾸지 않았다 — 작전의 답은 나머지 회차로 정하고, 취소한 회차의 상자도 같은 답을 말한다
  assert.deepEqual(await campaign('시작 전에 취소 가', [['single'], ['random', {}, 'cancelled', true]]), { views: [yes, yes], updated: 1, code: undefined });
  assert.deepEqual(await campaign('시작 전에 취소 나', [['random'], ['single', {}, 'cancelled', true]]), { views: [no('each'), no('each')], updated: 0, code: undefined });
  assert.deepEqual(await campaign('시작 전에 취소 다', [['single', OFF], ['random', {}, 'cancelled', true]]), { views: [no('off'), no('off')], updated: 0, code: 'disabled' });
  assert.deepEqual(await campaign('취소한 회차뿐', [['single', {}, 'cancelled'], ['random', {}, 'cancelled', true]]), { views: [yes, no('each')], updated: 0, code: undefined }, '근거가 될 회차가 없으면 그 회차의 방식대로 — 갱신을 끈 회차뿐이라고(disabled) 하지 않는다');
  // 변경을 시작한 뒤 취소한 회차(v3.122 까지는 그럴 수 있었다)는 서버를 바꿨을 수 있다
  { const single = await done('시작한 뒤 취소', server(acct())); const other = await done('시작한 뒤 취소', server(), { method: 'random', status: 'cancelled' }); db.run('UPDATE ops SET wave = 0 WHERE id = ?', other); assert.deepEqual(await Promise.all([single, other].map(seen)), [no('each'), no('each')]); assert.equal((await CS.rejudgeShared('시작한 뒤 취소', { _deps: { saveAccountChecked: stores().saveAccountChecked } })).updated, 0); }
  assert.deepEqual(await campaign('끔', [['single', OFF], ['random', OFF]]), { views: [no('off'), no('off')], updated: 0, code: 'disabled' });
  assert.deepEqual(await campaign('끈 회차는 세지 않는다', [['single'], ['random', OFF, 'done', true]]), { views: [yes, yes], updated: 1, code: undefined });
  // 이 설정이 없던 판의 회차는 켠 것이다(그 판정과 같다)
  const old = await done('옛 회차', server(acct())); db.run("UPDATE ops SET cfg = json_remove(cfg, '$.settings.credSync') WHERE id = ?", old); assert.deepEqual(await seen(old), yes);
  // 새 회차가 같은 작전에 더해지면 앞 답을 버린다 · 다른 작전 · 다른 종류의 회차는 보지 않는다
  const first = await done('나중에 섞임', server(acct())); assert.deepEqual(await seen(first), yes); await done('다른 작전', server(acct()), { method: 'random' }); await done('나중에 섞임', 'idrac', { method: 'random' }); assert.deepEqual(await seen(first), yes); await done('나중에 섞임', server(), { method: 'random' }); assert.deepEqual(await seen(first), no('each'));
  // 열려 있는 회차 — 아직 시작하지 않았으면 아무 서버도 바꾸지 않았다: 단추를 숨기면 메모가 없는 단추를 누르라고 한다(누르면 그 회차부터 닫거나 취소하라고 답한다) · 시작했으면 그 방식대로다
  { const shut = await done('열린 회차', server(acct())); const open = await done('열린 회차', server(), { method: 'random', status: 'idle' }); const set = (wave) => db.run('UPDATE ops SET wave = ? WHERE id = ?', wave, open); set(-1); assert.deepEqual(await seen(shut), yes); assert.equal((await CS.rejudgeShared('열린 회차', { _deps: { saveAccountChecked: stores().saveAccountChecked } })).code, 'op-open'); set(0); assert.deepEqual(await seen(shut), no('each')); }
  // iDRAC 은 어느 방식이든 다시 판정으로 갱신되지 않는다 — 단일이면 ‘닫을 때만’(기본 글), 아니면 방식 때문이다 · ESXi 는 저장하는 곳이 없다
  assert.deepEqual(await Promise.all([await done('장비 1', 'idrac'), await done('장비 2', 'idrac', { method: 'random' }), await done('호스트', 'esxi', { method: 'random' })].map(seen)), [no(''), no('each'), [false, false, '']]);
  // 설정을 못 읽는 회차가 섞여도 화면이 깨지지 않는다(판정도 그 회차를 근거로 삼지 않는다)
  const good = await done('깨진 회차', server(acct())); const bad = await done('깨진 회차', server(acct()), { method: 'random' }); db.run("UPDATE ops SET cfg = '{깨짐' WHERE id = ?", bad); assert.deepEqual(await seen(good), yes);
});

/* ── 5절 — 정책 준수: 빠진 것은 그 법인이 아니라 그 법인의 VM(ESXi 탭이면 호스트)이다(H-7) ── */
test('H-7 vCenter 목록을 받지 못한 법인에 등록된 물리 서버가 있으면 — 표에는 세어져 있고, 안내 · CSV 는 그 법인의 VM 만 빠졌다고 말한다 · ESXi 탭은 호스트', async () => {
  const P = await import('../src/pwrotate/policyView.js'); const vcenters = [{ id: 'vcA', name: '서울 1센터' }, { id: 'vcB', name: '폴란드 2센터' }];
  const one = (key, corp, o = {}) => ({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: key.split(':')[1], ip: `10.72.0.${key.length}`, port: 22, corp, corpName: corp === 'vcA' ? '서울 1센터' : '폴란드 2센터', exec: 'local', twin: null, ...o });
  const see = async (kind, rows, st = {}) => { const v = await P.policyRows(kind, { _loaded: { rows, vcenters, vcState: new Map(vcenters.map((x) => [x.id, { status: 'connected', ...(st[x.id] || {}) }])) } }); return { v, notes: TX.policyNotes({ ok: true, kind, ...v }), csv: (await P.policyCsv(v)).split('\r\n').filter((l) => /세지 않음|지금 목록이 아님/.test(l)) }; };
  const vm = one('vm:a1', 'vcA', { kind: 'vm-linux', channel: 'guest' }); const bm = [one('bm:p1', 'vcB'), one('bm:p22', 'vcB')];
  let r = await see('os', [vm, ...bm]); assert.deepEqual(r.v.corps.map((c) => [c.corpName, c.total]), [['서울 1센터', 1], ['폴란드 2센터', 2]], '전제 — 물리 서버는 세어져 있다'); assert.deepEqual(r.notes, ['위 숫자에 VM 이 들어 있지 않은 법인: 폴란드 2센터(받은 목록에 VM 이 없습니다)']); assert.deepEqual(r.csv, ['폴란드 2센터,(VM 전체),,,세지 않음,,,,,,,받은 목록에 VM 이 없습니다']);
  assert.equal(TX.policyCorpRows(r.v).find((c) => c.corpName === '폴란드 2센터').partial, true, '그 법인에 100% 를 적지 않는 판정은 그대로다');
  r = await see('os', [vm, ...bm], { vcB: { status: 'unreachable' } }); assert.deepEqual(r.notes, ['위 숫자에 VM 이 들어 있지 않은 법인: 폴란드 2센터(vCenter 에 연결되지 않습니다)']);
  r = await see('os', [vm, one('vm:b1', 'vcB', { kind: 'vm-linux', channel: 'guest' }), ...bm], { vcB: { status: 'unreachable', stale: true } }); assert.deepEqual(r.notes, ['마지막으로 받은 목록으로 센 법인: 폴란드 2센터 — 지금 목록과 다를 수 있습니다.']); assert.match(r.csv[0], /^폴란드 2센터,\(VM 전체\),,,지금 목록이 아님,/);
  r = await see('esxi', [one('esxi:h1', 'vcA', { kind: 'esxi', family: 'device', channel: 'esxi' })]); assert.deepEqual(r.notes, ['위 숫자에 ESXi 호스트가 들어 있지 않은 법인: 폴란드 2센터(받은 목록에 ESXi 호스트가 없습니다)']); assert.deepEqual(r.csv, ['폴란드 2센터,(ESXi 호스트 전체),,,세지 않음,,,,,,,받은 목록에 ESXi 호스트가 없습니다']);
  assert.deepEqual((await see('idrac', [])).notes, [], 'iDRAC 은 vCenter 목록에서 오지 않는다 — 빠진 것은 엣지에만 등록된 장비로 말한다');
});
test('H-7 옆자리 — 대상 · 새 회차 탭의 ‘이 목록에 없는 것’ 도 그 법인의 VM(ESXi 면 호스트)이라고 말한다: 그 법인에 등록된 물리 서버는 바로 그 목록에 있다', async () => {
  const TT = await import('../../web/src/views/tools/pwrotate/pwTabsText.js'); await reset(); const id = server(null, { vc: 'vcB' }); const keep = store.snapshot; const file = path.join(B.tmp, 'vcenters.json');
  fs.writeFileSync(file, JSON.stringify({ vcenters: [['vcA', '서울 1센터', 'https://10.1.0.1'], ['vcB', '폴란드 2센터', 'https://10.1.0.2']].map(([v, name, h]) => ({ id: v, name, host: h, collectMode: 'direct' })) }));
  store.snapshot = { ...store.get(), source: 'live', generatedAt: Date.now(), vcenters: [{ id: 'vcA', name: '서울 1센터', status: 'connected' }, { id: 'vcB', name: '폴란드 2센터', status: 'unreachable' }], vms: [], hosts: [] };
  try {
    const list = async (kind) => (await quiet(() => call('get /pwrotate/targets', { query: { kind } }))).body; const os = await list('os'); assert.ok(os.rows.some((r) => r.key === `bm:${id}` && r.corp === 'vcB'), '전제 — 그 법인의 물리 서버는 목록에 있다');
    assert.match(TT.gapsNote(os.gaps, 'os').text, /^이 목록에 없는 것 — VM 자료가 없는 법인 1곳\(폴란드 2센터: 닿지 못함\)/); assert.match(TT.gapsNote((await list('esxi')).gaps, 'esxi').text, /^이 목록에 없는 것 — ESXi 호스트 자료가 없는 법인 1곳\(폴란드 2센터: 닿지 못함\)/);
  } finally { store.snapshot = keep; try { fs.rmSync(file); } catch { /* 임시 폴더 — 남아도 된다 */ } }
});

/* ── 6절 — 설정: 쓸 수 없는 값을 말없이 맞춘 채 ‘저장했습니다’ 라 하지 않는다(H-9) ── */
test('H-9 ‘오래됨으로 보는 날수’ 의 범위 밖 · 빈 칸은 저장하지 않고 범위를 말한다 — 0(나이를 보지 않음)과 끝 값은 그대로 · 승인을 기다리지 않는다 · 숫자 칸은 하나도 빠지지 않는다', async () => {
  const S = B.St; await reset(); const before = S.loadSettings(); const put = (v) => quiet(() => call('put /pwrotate/settings', { body: { settings: { policyMaxAgeDays: v } } }));
  for (const [v, seen] of [[-1, '-1'], ['', '빈 값'], [99_999, '99999'], [1.5, '1.5'], ['90일', '90일'], [null, '형식이 다름']]) {
    const r = await put(v); assert.equal(r.code, 400, `${seen} — ${JSON.stringify(r.body)}`); assert.ok(JSON.stringify(r.body).includes(`난수 비밀번호를 오래됨으로 보는 날수 값을 쓸 수 없습니다(${seen}) — 0~3650 의 정수로 넣으세요. 저장하지 않았습니다`), JSON.stringify(r.body));
  }
  assert.deepEqual(S.loadSettings(), before, '거절한 저장은 아무것도 바꾸지 않는다'); assert.deepEqual(S.LIMITS.policyMaxAgeDays, [0, 3650]);
  for (const v of [0, '3650', 3650, 90]) { const r = await put(v); assert.deepEqual([r.code, r.body.applied, r.body.settings?.policyMaxAgeDays, S.loadSettings().policyMaxAgeDays], [200, true, Number(v), Number(v)], String(v)); }
  // 범위를 둔 숫자 칸 전부 — 새 칸을 더하면서 검사에 넣는 것을 잊지 않게
  for (const [k, range] of Object.entries(S.LIMITS)) if (Array.isArray(range) && typeof S.DEFAULTS[k] === 'number') for (const v of [range[1] + 1, '']) assert.match(S.settingsFormatIssue({ [k]: v })?.message || '', /값을 쓸 수 없습니다/, k);
});

/* ── 7절 — 감사: 사람이 읽는 이름으로 적는다(H-11) ── */
test('H-11 회차 만들기의 감사는 방식을 화면 · CSV 와 같은 이름으로 적는다(영문 코드가 아니다) · 정책 준수 내보내기의 감사도 종류를 이름으로', async () => {
  await reset(); const said = [];
  for (const method of ['compose', 'single', 'derive', 'random']) {
    const id = server(); const r = await quiet(() => call('post /pwrotate/ops', { body: { campaign: `방식 ${method}`, kind: 'os', method, ...(method === 'single' ? { singleScope: 'all' } : method === 'compose' ? { rule: TX.DEFAULT_RULE } : {}), candidates: [SHARED], accounts: { linuxLogin: ['monitor'], winLogin: ['Administrator'], root: false }, scope: { keys: [`bm:${id}`] } } }));
    assert.equal(r.code, 200, JSON.stringify(r.body)); const line = audits(r.body.id).find((l) => l.startsWith('비밀번호 일괄 변경 회차 만들기 | ')); const name = /방식 ([^·]+) · 작전/.exec(line)?.[1]; said.push(name); assert.ok(TX.METHOD_LABEL[method].startsWith(name), `${method} — ${line}`);
  }
  assert.deepEqual(said, ['규칙 조합', '단일 비밀번호', '씨앗 파생', '무작위']);
  for (const [kind, name] of [['os', '서버 OS'], ['esxi', 'ESXi 호스트'], ['idrac', 'iDRAC']]) { await quiet(() => call('get /pwrotate/policy/export', { query: { kind } })); assert.match(audits('pwrotate').at(-1), new RegExp(`^비밀번호 정책 준수 현황 내보내기\\(CSV · 비밀 없음\\) \\| ${name} [0-9]+대$`)); }
});

/* ── 8절 — 열어 둔 화면이 서버별 표를 다시 읽는가(5I-D) ── */
test('5I-D 닫힌 회차의 재검증이 표의 글을 바꾸면 화면이 그 표를 다시 읽는 표지도 달라진다 — 조회 사이에 끝난 재검증 · 끊긴 뒤 틱이 정리만 한 것 · 회차의 상태 · 메모 · 닫은 시각은 그대로다', async () => {
  const sig = new Function('op', `return JSON.stringify(${/const doneSig = running \? '' : JSON\.stringify\((\[.*?\])\);/.exec(JSX)[1]});`);   // 화면의 식 그대로
  const see = async (id) => { const op = (await call(`get ${OPS}`, { id })).body.op; const rows = (await call(`get ${OPS}/targets`, { id })).body.rows; return { sig: sig(op), text: JSON.stringify(rows.map((r) => [r.key, r.state, r.detail])), head: [op.status, op.note, op.finishedAt, op.running], order: (await O.listOps()).map((o) => o.id) }; };
  const due = (id) => { const at = Date.now() - 1000; db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifyFrom', ?, '$.reverifiedAt', json('null')) WHERE id = ?", at, at, id); }; const nap = () => new Promise((r) => { setTimeout(r, 5); });
  await reset({ reverifyHours: 24 }); const id = await ready('닫고 재검증', [server(), server()]); assert.equal((await go(id)).code, 200); assert.equal((await quiet(() => call(`post ${OPS}/close`, { id }))).code, 200); await ready('뒤에 만든 회차', [server()]); await nap();
  const steps = {
    '사람이 누른 재검증': async () => { assert.equal((await quiet(() => call(`post ${OPS}/verify`, { id, body: { re: true } }))).code, 200); },
    '주기 재검증': async () => { db.run("UPDATE op_targets SET detail = NULL, re_at = NULL WHERE op_id = ?", id); due(id); await quiet(() => R.tick()); },
    '끊긴 뒤 정리만': async () => { db.run("UPDATE op_targets SET detail = NULL, re_at = NULL WHERE op_id = ?", id); due(id); for (const t of db.all('SELECT key FROM op_targets WHERE op_id = ?', id)) db.run("INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?, 'v.cut', ?, ?, 'monitor', 'fp', 'verify')", Date.now(), id, t.key); await quiet(() => R.tick()); },
  };
  for (const [what, run] of Object.entries(steps)) {
    const a = await see(id); await nap(); await run(); await wait(id); const b = await see(id); assert.notEqual(b.text, a.text, `${what} — 전제: 표의 글이 달라졌다`); assert.notEqual(b.sig, a.sig, `${what} — 화면이 다시 읽는다`); assert.deepEqual([b.head, b.order], [a.head, a.order], what);
    await nap(); await quiet(() => R.tick()); await wait(id); assert.equal((await see(id)).sig, b.sig, `${what} — 바뀐 것이 없으면 다시 읽지 않는다`);
  }
});

/* ── 9절 — 등록 파일의 안내가 가리키는 자리가 실제로 있는가(5I-E) ── */
test('5I-E 일괄 변경으로 바꾼 iDRAC 의 비밀번호를 넣으라는 안내 — 화면에 있는 자리의 이름 그대로 말하고, 그 자리에 넣으면 저장된다 · 엣지가 등록한 장비는 그 엣지 포탈의 자리다', async () => {
  const view = (f) => fs.readFileSync(new URL(`../../web/src/views/${f}`, import.meta.url), 'utf8'); const menu = view('Settings.jsx');
  assert.match(menu, /k: 'key-vault', label: '키볼트', C: KeyVaultSettings, group: 'security'/); assert.match(menu, /security: \{ label: '보안'/); assert.match(view('keyvault/TargetPanel.jsx'), />전용 계정 넣기<\/button>/);
  assert.match(menu, /k: 'idrac-admin', label: 'iDRAC 서버 등록', C: IdracAdmin, group: 'infra'/); assert.match(menu, /infra: \{ label: '인프라 등록'/);
  const PLACE = '설정 › 보안 › 키볼트에서 이 장비의 ‘전용 계정 넣기’ 로'; const EDGE = `그 엣지 포탈의 ${PLACE}`; const all = { ...IA.ROW_CODE, ...IA.WARN };
  assert.deepEqual(Object.entries(all).filter(([, v]) => /iDRAC 화면/.test(v)).map(([k]) => k), [], '없는 화면을 가리키는 글이 남지 않았다');
  assert.deepEqual(Object.entries(all).filter(([, v]) => v.includes(PLACE)).map(([k, v]) => [k, v.includes(EDGE)]), [['idrac-cred-dropped', false], ['idrac-rotated-kept', false], ['idrac-rotated-edge', true], ['idrac-rotated-moved', false], ['idrac-rotated-moved-edge', true], ['idrac-edge-rotated-moved', true]]);
  assert.match(IA.ROW_CODE['idrac-cred-required'], /설정 › 인프라 등록 › iDRAC 서버 등록/, '아직 등록되지 않은 장비는 키볼트에 없다');
  // 실제로 그 자리에 넣어 본다 — 분석(글) → 적용 → 키볼트의 저장(화면의 단추가 부르는 함수)
  fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcA', name: '서울 1센터', host: '127.0.0.9', username: 'u', password: 'x' }] }));
  try {
    assert.equal(KS.saveAccount({ name: 'dc-idrac', kind: 'idrac', corp: '', username: 'root', password: 'Common#Idrac-1' }, { by: 'own' }).ok, true); const D = await RUN.defaultOnboardDeps(); const ROT = 'Rotated#Idrac-1'; const NEXT = 'Next#Idrac-1'; const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note';
    const reg = (id) => IDR.loadRegistry().find((x) => x.id === id); let seq = 0;
    for (const [code, host, cred, after] of [['idrac-rotated-kept', 0, 'dc-idrac', ROT], ['idrac-rotated-moved', 100, 'dc-idrac', 'Common#Idrac-1'], ['idrac-cred-dropped', 100, '', '']]) {
      const id = `w${++seq}`; assert.equal(IDR.addServer({ id, name: id, host: `10.88.1.${seq}`, username: 'root', password: 'Old#Idrac-1', vcenterId: 'vcA' }).ok, true); assert.equal(IDR.updateServer(id, { password: ROT }, { pwBy: IDR.PW_BY_ROTATE }).ok, true);
      const { ctx } = RUN.buildOnboardCtx({ D, corps: [{ id: 'vcA', name: '서울 1센터' }], canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true });
      const a = await RUN.analyzeUpload(Buffer.from([HDR, `${id},서울 1센터,10.88.1.${seq + host},${cred},,,,,,central,/,,`].join('\r\n')), { ctx }); const w = a.rows[0].warnings.find((x) => x.code === code); assert.ok(w, JSON.stringify(a.rows[0])); assert.ok(w.text.includes(PLACE) && !w.text.includes(EDGE) && !/[`*]/.test(w.text), w.text); assert.equal(w.text.split(PLACE).length, 2, '같은 자리를 두 번 말하지 않는다');
      assert.equal((await quiet(() => RUN.applyOnboard(a.rows, { D, by: 'alice' }))).ok, true); assert.equal(reg(id).password || '', after, `${code} — 말한 대로 됐다`);
      const row = (await KVI.rows()).find((x) => x.name === id); const r = await quiet(() => KVT.saveTargetAccount({ ref: row.ref, expectAddr: row.expectAddr, input: { username: 'root', password: NEXT }, verify: false, by: 'alice' })); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(reg(id).password, NEXT, `${code} — 안내한 자리에 넣으면 저장된다`);
    }
  } finally { fs.rmSync(path.join(B.tmp, 'vcenters.json'), { force: true }); IDR.removeServersBatch(IDR.loadRegistry().map((x) => x.id)); }
});

test('6E-2 저장된 OS 비밀번호를 지우는 행의 안내 — 그 비밀번호를 다시 넣을 자리의 이름이 화면에 있고, 그 자리에 넣으면 저장된다 · 엣지에만 있는 서버는 그 엣지 포탈의 자리다', async () => {
  const PLACE = '설정 › 보안 › 키볼트에서 이 서버의 ‘전용 계정 넣기’ 로'; const EDGE = `그 엣지 포탈의 ${PLACE}`;
  assert.deepEqual(Object.entries({ ...IA.ROW_CODE, ...IA.WARN }).filter(([, v]) => v.includes(PLACE)).map(([k, v]) => [k, v.includes(EDGE)]), [['os-rotated-dropped', false], ['os-cred-dropped', false], ['os-ref-dropped', false], ['os-edge-rotated-moved', true]]);
  const acc = KS.saveAccount({ name: 'words-linux', kind: 'os', os: 'linux', corp: '', username: 'root', password: 'Common#Os-1' }, { by: 'own' }); assert.equal(acc.ok, true, JSON.stringify(acc)); const D = await RUN.defaultOnboardDeps(); const NEXT = 'Next#Os-1'; const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note';
  const raw = (id) => BM.listBmServersRaw().find((x) => x.id === id); const put = (o) => { const r = BM.saveBmServer({ name: o.name, host: o.host, port: 22, username: 'root', password: '', vcenterId: 'vcA', mounts: ['/'], enabled: false, ...o }); assert.equal(r.ok, true, JSON.stringify(r)); return r.server.id; };
  try {
    for (const [code, own] of [['os-cred-dropped', true], ['os-ref-dropped', false]]) {
      const id = put({ name: `wos-${code}`, host: own ? '10.88.2.1' : '10.88.2.2', password: own ? 'Old#Os-1' : '' }); if (!own) assert.equal(BM.setBmServerCredRef(id, acc.account.id, { expectAddr: addrKey(raw(id).host, 22, 'root') }).ok, true);
      const { ctx } = RUN.buildOnboardCtx({ D, corps: [{ id: 'vcA', name: '서울 1센터' }], canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true });
      const a = await RUN.analyzeUpload(Buffer.from([HDR, `${raw(id).name},서울 1센터,,,,${raw(id).host},2222,,,central,/,,`].join('\r\n')), { ctx }); const w = a.rows[0].warnings.find((x) => x.code === code); assert.ok(w, JSON.stringify(a.rows[0])); assert.ok(w.text.includes(PLACE) && !w.text.includes(EDGE) && !/[`*]/.test(w.text), w.text); assert.equal(w.text.split(PLACE).length, 2);
      assert.equal((await quiet(() => RUN.applyOnboard(a.rows, { D, by: 'alice' }))).ok, true); assert.deepEqual([raw(id).port, raw(id).password || '', raw(id).credRef || ''], [2222, '', ''], `${code} — 말한 대로 됐다`);
      const r = await quiet(() => KVT.saveTargetAccount({ ref: `bm:${id}`, expectAddr: addrKey(raw(id).host, 2222, 'root'), input: { auth: 'password', username: 'root', password: NEXT }, verify: false, by: 'alice' })); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(raw(id).password, NEXT, `${code} — 안내한 자리에 넣으면 저장된다`);
    }
  } finally { for (const s of BM.listBmServersRaw().filter((x) => String(x.name).startsWith('wos-'))) BM.removeBmServer(s.id); }
});

test('P-추가 이 기능의 글이 가리키는 설정 메뉴는 모두 실제로 있는 이름이다 — 암호화 키를 쓸 수 없을 때의 안내가 없는 메뉴(‘비밀 저장 상태’)를 말하고 있었다', () => {
  const root = new URL('../../', import.meta.url); const menu = fs.readFileSync(new URL('web/src/views/Settings.jsx', root), 'utf8');
  const names = [...menu.matchAll(/^ {2}\{ k: '[a-z0-9-]+', label: '([^']+)'/gm), ...menu.matchAll(/^ {2}[a-z]+: \{ label: '([^']+)', desc: /gm)].map((m) => m[1]); assert.ok(names.includes('자격증명 저장 방식') && names.includes('보안') && names.length > 50, String(names.length));
  const files = ['server/src/pwrotate', 'web/src/views/tools/pwrotate'].flatMap((d) => fs.readdirSync(new URL(`${d}/`, root)).filter((f) => /\.jsx?$/.test(f) && !/\.test\./.test(f)).map((f) => `${d}/${f}`)).concat('server/src/routes/admin/pwrotate.js', 'web/src/views/tools/PwRotateTool.jsx', 'server/src/bmusage/onboard/importAnalyze.js');
  let seen = 0; const bad = []; for (const f of files) for (const m of stripComments(fs.readFileSync(new URL(f, root), 'utf8')).matchAll(/설정 › ([^\n]{1,60})/g)) { seen += 1; if (!names.some((n) => m[1].startsWith(n))) bad.push(`${f}: 설정 › ${m[1].slice(0, 24)}`); }
  assert.ok(seen >= 10, String(seen)); assert.deepEqual(bad, []);
  const res = { status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; RT.fail(res, Object.assign(new Error('키 파일 조각'), { name: 'VaultError' })); assert.deepEqual([res.code, res.body.code], [503, 'vault-unreadable']); assert.match(res.body.reason, /설정 › 보안 › 자격증명 저장 방식/); assert.ok(!res.body.reason.includes('키 파일 조각'));
});

/* ── 10절 — 설정 파일을 읽지 못하는 동안 화면이 잠그는 단추(P-추가) ── */
test('P-추가 설정 파일을 읽지 못하는 동안 서버가 시작하지 않는 것은 사전 점검 · 단계 시작 · 승인이다(화면이 잠그는 셋) — 새 값 만들기 · 검증은 받고, 기다리던 승인 요청은 남는다', async () => {
  await reset({ twoPerson: true }); const a = await ready('설정 못 읽음', [server(), server()]); const c = await ready('승인 대기', [server()]); assert.equal((await call(`post ${OPS}/wave`, { id: c })).body.needApproval, true);
  const b = (await O.createOp({ campaign: '점검까지', kind: 'os', method: 'random', candidates: [SHARED], accounts: { linuxLogin: ['monitor'], winLogin: ['monitor'], root: false }, pilotCount: 5 }, { by: 'alice', _targets: { rows: [row(server())] } })).id; await B.precheck(b);
  const file = path.join(B.tmp, 'pwrotate-settings.json'); fs.writeFileSync(file, '{');
  try {
    assert.equal((await quiet(() => call('get /pwrotate/status'))).body.settingsError?.kind, 'corrupt', '전제');
    const code = async (what, id, body = {}, user) => { const r = await quiet(() => call(`post ${OPS}/${what}`, { id, body, user })); await wait(id); return [r.code, r.body.code || '']; }; const NO = [503, 'settings-unreadable'];
    assert.deepEqual([await code('precheck', b), await code('wave', a), await code('approve', c, { digest: (await O.opRow(c)).approvals.digest }, 'bob')], [NO, NO, NO]); assert.equal((await O.opView(c)).approval?.requestedBy, 'alice', '요청은 남는다');
    assert.equal((await code('plan', b))[0], 200); assert.notEqual((await code('verify', a))[0], 503); assert.notEqual((await code('verify', a, { re: true }))[0], 503); assert.deepEqual([...states(a), ...states(b), ...states(c)], ['pending', 'pending', 'pending', 'pending'], '아무것도 바뀌지 않았다');
  } finally { for (const f of fs.readdirSync(B.tmp).filter((x) => x.startsWith('pwrotate-settings.json'))) fs.rmSync(path.join(B.tmp, f), { force: true }); await reset({}); }
});

// 공통 비밀번호를 거부해 그 서버만 멈춘 서버 ↔ 일괄 변경 — 시작 전 안내는 그 서버를 말하고, 변경이 그 서버에서 **지금의 공통 비밀번호가 통하는 것** 을 확인하면 앞선 거부 기록을 지운다.
//   예전에는 되맞춘 서버의 수집이 ‘이 서버가 계정을 거부함’ 으로 계속 막혔다(재현 — 줄이 없는 서버 · 줄의 값이 공통 값과 같은 서버).
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from './_pwSplitKit.js';
import * as G from '../src/sshaccess/accountGate.js';
import * as T from '../src/sshaccess/accountTrust.js';
import { sharedNotice, approvalNotice } from '../../web/src/views/tools/pwrotate/pwText.js';
const { box, KS, ST, raw, SHARED } = K;
/** 확인 로그인은 흉내로만 — 진짜로 붙지 않는다. */
const fresh = () => G._resetAccountGateForTest({ maint: async () => () => false, ask: async (sid, id) => (box.get(K.at(raw(sid))) === KS.accountById(id).password ? { ok: true } : { ok: false, kind: 'auth-rejected' }) });
const ver = (a) => String(KS.accountSecretVersion(KS.accountById(a.id)));
const refused = (a) => (ST.listAccountRefused(a.id, ver(a)) || []).map((x) => x.sid).sort();
const same = (name, over = {}) => ({ method: 'single', singleScope: 'all', splitShared: false, single: { single: { values: { '*': SHARED } } }, ...over });
/** 서버 셋을 공통 계정으로 붙이고, 첫 서버의 비밀번호만 어긋나게 해 그 서버만 멈춘 상태를 만든다. */
async function stage(base, drift = `Drift#${base}`) {
  fresh(); const a = K.acct(); const ids = [base, base + 1, base + 2].map((n) => K.byRef(n, a)); await K.poll(...ids); box.set(`10.8.0.${base}`, drift);
  assert.deepEqual(await K.poll(...ids), ['공통 거부', '공통 통과', '공통 통과']); assert.deepEqual(refused(a), [ids[0]]); assert.equal(K.stopped(a), false); assert.deepEqual(await K.poll(...ids), ['account-refused-here', '공통 통과', '공통 통과']);
  return { a, ids, drift };
}
const close = (op) => K.quiet(() => K.R.closeOp(op.id));

test('시작 전 안내 — 공통 비밀번호를 거부해 그 서버만 멈춘 서버를 따로 센다(계정이 멈춘 서버와 겹쳐 세지 않는다)', async () => {
  const { a, ids, drift } = await stage(101); const names = ['s101', 's102', 's103'];
  const op = await K.ready('rj-1', K.rowsOf(names), { candidates: [drift, SHARED] }); let sh = await K.shared(op);
  assert.deepEqual([sh.mode, sh.n, sh.stopped, sh.refusedN], ['split', 3, 0, 1]);
  for (const v of [sharedNotice(sh), approvalNotice(sh)]) { assert.match(v.text, /그 가운데 1대는 지금의 공통 비밀번호를 거부해 그 서버만 멈춰 있습니다/); assert.doesNotMatch(v.text, /공통 계정이 정지돼/); }
  ST.setAccountStop(a.id, { server: 'x', feature: 'bm-storage', version: ver(a), accountName: a.name }); sh = await K.shared(op);
  assert.deepEqual([sh.stopped, sh.refusedN], [3, 0]); assert.match(sharedNotice(sh).text, /3대는 공통 계정이 정지돼/); assert.doesNotMatch(sharedNotice(sh).text, /그 서버만 멈춰/);
  // 수집을 꺼 둔 서버 — ‘다시 접속합니다’ 라고 말하는 수에는 들지 않는다(나눌 대상 수에는 든다)
  const off = (id, enabled) => { const s = raw(id); assert.equal(K.BM.saveBmServer({ id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, vcenterId: s.vcenterId, enabled }).ok, true); };
  off(ids[0], false); sh = await K.shared(op); assert.deepEqual([sh.n, sh.stopped, sh.refusedN], [3, 2, 0]); ST.clearAccountStop(a.id, {}); sh = await K.shared(op); assert.deepEqual([sh.n, sh.stopped, sh.refusedN], [3, 0, 0]); off(ids[0], true); sh = await K.shared(op); assert.deepEqual([sh.stopped, sh.refusedN], [0, 1]);
  assert.equal(ST.setCorpStop('vcA', { by: 'own', reason: '점검' }).ok, true); try { sh = await K.shared(op); assert.deepEqual([sh.n, sh.stopped, sh.refusedN], [3, 0, 0], '법인 사용 중지로 막힌 서버도 새 비밀번호가 확인된다고 다시 접속하지 않는다'); } finally { ST.clearCorpStop('vcA', { by: 'own' }); } sh = await K.shared(op); assert.deepEqual([sh.stopped, sh.refusedN], [0, 1]);
  const { refusedN, ...old } = { ...sh, stopped: 0, refusedN: 0 }; assert.equal(refusedN, 0); assert.doesNotMatch(sharedNotice(old).text, /멈춰 있습니다|undefined|NaN/);   // 이 칸이 없는 옛 응답
  assert.match(sharedNotice({ ...sh, stopped: 2, refusedN: 1 }).text, /그 가운데 2대는 공통 계정이 정지돼.* 또 1대는 지금의 공통 비밀번호를 거부해/);
  await close(op);
});

test('되맞춤 — 그 서버만 지금의 공통 비밀번호로 바꾸면 거부 기록이 지워지고 다음 수집이 통한다(정지도 통한 근거도 만들지 않는다)', async () => {
  const { a, ids, drift } = await stage(71); const hist = ST.listAccountRefused(a.id, ver(a)); assert.equal(hist.length, 1);
  const op = await K.ready('rj-2', K.rowsOf(['s71']), { ...same(), candidates: [drift] }); await K.go(op);
  assert.equal(K.stateOf(op, `bm:${ids[0]}`), 'changed'); assert.equal(box.get('10.8.0.71'), SHARED); assert.deepEqual(refused(a), []); assert.equal(raw(ids[0]).split, undefined);
  assert.deepEqual(await K.poll(...ids), ['공통 통과', '공통 통과', '공통 통과']); await close(op);
});

test('되맞춤 — 이 서버만의 비밀번호가 있고 그 값이 공통 값과 같아진 서버도 풀린다', async () => {
  const { a, ids, drift } = await stage(91); const op = await K.ready('rj-3a', K.rowsOf(['s91']), { candidates: [drift] }); await K.go(op); await close(op);
  assert.deepEqual(await K.poll(...ids), ['전용 통과', '공통 통과', '공통 통과']); assert.deepEqual(refused(a), [ids[0]], '난수로 바꾼 것은 공통 비밀번호가 통한 것이 아니다 — 기록은 그대로다');
  const back = await K.ready('rj-3b', K.rowsOf(['s91']), { ...same(), candidates: [box.get('10.8.0.91')] }); await K.go(back);
  assert.equal(raw(ids[0]).split.password, SHARED); assert.deepEqual(refused(a), []); assert.ok(!(await K.poll(...ids)).includes('account-refused-here')); await close(back);
});

test('저장 계정을 갱신하지 않는 회차도 — 비밀번호가 맞춰진 것은 저장과 상관없다', async () => {
  const { a, ids, drift } = await stage(111); K.settings({ credSync: false });
  try { const op = await K.ready('rj-4', K.rowsOf(['s111']), { ...same(), candidates: [drift] }); await K.go(op); assert.equal(K.stateOf(op, `bm:${ids[0]}`), 'changed'); assert.deepEqual(refused(a), []); await close(op); } finally { K.settings({ credSync: true }); }
});

test('재검증 — 비밀번호를 바꾼 것이 아니다: 통해도 거부 기록을 지우지 않는다(다른 길로만 통하는 서버를 되풀이해 풀고 다시 거부당하지 않게)', async () => {
  const { a, ids, drift } = await stage(121); const op = await K.ready('rj-5', K.rowsOf(['s121']), { ...same(), candidates: [drift] }); await K.go(op); assert.deepEqual(refused(a), []);
  box.set('10.8.0.121', 'Other#1'); assert.equal((await K.poll(...ids))[0], '공통 거부'); assert.deepEqual(refused(a), [ids[0]]); box.set('10.8.0.121', SHARED);
  for (const channel of ['ssh', 'winrm', 'guest']) { K.db.run('UPDATE op_targets SET channel = ? WHERE op_id = ?', channel, op.id); await K.again(op); assert.deepEqual([K.stateOf(op, `bm:${ids[0]}`), refused(a)], ['changed', [ids[0]]], channel); }
  await close(op);
});

test('껐거나 멈춘 서버를 맞췄다 — 다시 켰을 때 옛 거부로 막히지 않는다(지우는 것만으로는 아무것도 나가지 않는다)', async () => {
  const off = await stage(201); const s = raw(off.ids[0]); assert.equal(K.BM.saveBmServer({ id: s.id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, vcenterId: s.vcenterId, enabled: false }).ok, true); assert.deepEqual([raw(s.id).enabled, refused(off.a)], [false, [s.id]]);
  assert.equal(T.noteValueOk(raw(s.id), 'monitor', SHARED, T.loginStart()), true); assert.deepEqual(refused(off.a), []);
  const halt = await stage(204); assert.equal(ST.setCorpStop('vcA', { by: 'own', reason: '점검' }).ok, true); try { assert.equal(T.noteValueOk(raw(halt.ids[0]), 'monitor', SHARED, T.loginStart()), true); } finally { ST.clearCorpStop('vcA', { by: 'own' }); } assert.deepEqual(refused(halt.a), []);
});

test('거부를 다른 서버로 확인하는 사이에 맞췄다 — 지난 거부가 뒤늦게 적히지 않는다', async () => {
  fresh(); const a = K.acct(); const ids = [211, 212, 213].map((n) => K.byRef(n, a)); await K.poll(...ids); box.set('10.8.0.211', 'Drift#211'); let open; const gate = new Promise((ok) => { open = ok; }); let asked = 0;
  G._resetAccountGateForTest({ maint: async () => () => false, ask: async () => { asked += 1; await gate; return { ok: true }; } }); for (const x of ids.slice(1)) T.noteOk(raw(x), a.id, ver(a), T.loginStart());
  const p = T.judgeRefusal(raw(ids[0]), a.id, ver(a), { started: T.loginStart(), feature: 'bm-storage' }); for (let i = 0; i < 50 && !asked; i += 1) await new Promise((ok) => setTimeout(ok, 5)); assert.equal(asked, 1); assert.deepEqual(refused(a), [], '아직 적히지 않았다');
  const op = await K.ready('rj-11', K.rowsOf(['s211']), { ...same(), candidates: ['Drift#211'] }); await K.go(op); assert.equal(K.stateOf(op, `bm:${ids[0]}`), 'changed'); open();
  assert.deepEqual([(await p).verdict, refused(a), K.stopped(a)], ['old', [], false]); await close(op);
});

test('뒤늦은 검증 — 바꾼 직후 확인하지 못한 서버도 검증이 통하면 지운다', async () => {
  const { a, ids, drift } = await stage(127); let down = false; K.ctl.after = async () => { down = true; }; K.ctl.how = () => (down ? 'down' : 'ok');
  const op = await K.ready('rj-6', K.rowsOf(['s127']), { ...same(), candidates: [drift] });
  try { await K.go(op); assert.notEqual(K.stateOf(op, `bm:${ids[0]}`), 'changed'); assert.deepEqual(refused(a), [ids[0]]); } finally { K.ctl.after = null; K.ctl.how = () => 'ok'; }
  await K.quiet(async () => { const v = await K.R.startVerify(op.id, { by: 'alice' }); await v.done; }); assert.deepEqual([K.stateOf(op, `bm:${ids[0]}`), refused(a)], ['changed', []]); await close(op);
});

test('확인을 보낸 뒤 원장에 적기 전에 또 거부당했다 — 기록을 남긴다 · 다른 서버의 거부 기록은 건드리지 않는다', async () => {
  const { a, ids, drift } = await stage(181); assert.equal(ST.setAccountRefused(a.id, [raw(ids[1])], { version: ver(a), feature: 'bm-storage', accountName: a.name, by: '' }).ok, true); let n = 0; const both = [ids[0], ids[1]].sort();
  const op = await K.ready('rj-9', K.rowsOf(['s181']), { ...same(), candidates: [drift] }); let bad = true;
  K.ctl.how = () => { if (bad && box.get('10.8.0.181') === SHARED && !n) { n = 1; T.judgeRefusal(raw(ids[0]), a.id, ver(a), { started: T.loginStart(), feature: 'conn-test' }); } return 'ok'; };
  try { await K.go(op); } finally { K.ctl.how = () => 'ok'; } assert.equal(n, 1); assert.deepEqual([K.stateOf(op, `bm:${ids[0]}`), refused(a)], ['changed', both], '이미 기록이 있던 서버의 두 번째 거부는 시각을 새로 적지 않는다 — 번호로 가른다'); await close(op);
  box.set('10.8.0.181', drift); const op2 = await K.ready('rj-9b', K.rowsOf(['s181']), { ...same(), candidates: [drift] }); await K.go(op2); assert.deepEqual(refused(a), [ids[1]], '다시 맞추면 그 서버의 것만 지운다'); await close(op2);
});

test('확인이 늦게 끝났다 — 그 로그인을 보낸 뒤에 생긴 거부는 남긴다 · 다른 계정 이름 · 다른 값도 남긴다', async () => {
  const { a, ids } = await stage(131); const s = () => raw(ids[0]); const early = T.loginStart(); await T.judgeRefusal(s(), a.id, ver(a), { started: T.loginStart() }); const late = T.loginStart();
  assert.equal(T.noteValueOk(s(), 'monitor', SHARED, early), false, '그 뒤에 또 거부했다'); assert.equal(T.noteValueOk(s(), 'monitor', SHARED, 0), false);
  assert.equal(T.noteValueOk(s(), 'root', SHARED, late), false, '다른 계정이 같은 값을 쓸 뿐이다'); assert.equal(T.noteValueOk(s(), 'monitor', 'Other#1', late), false); assert.equal(T.noteValueOk(null, 'monitor', SHARED, late), false);
  assert.deepEqual(refused(a), [ids[0]]); assert.equal(T.noteValueOk(s(), 'Monitor ', SHARED, late), true); assert.deepEqual(refused(a), []); assert.equal(T.noteValueOk(s(), 'monitor', SHARED, T.loginStart()), false, '지울 것이 없다');
  // 포탈을 다시 켠 뒤 — 번호는 처음부터 다시 세고, 파일의 기록은 언제나 그 앞이다
  const c = await stage(137); fresh(); assert.equal(T.noteValueOk(raw(c.ids[0]), 'monitor', SHARED, 0), false, '번호가 없는 확인은 근거가 아니다'); assert.deepEqual(refused(c.a), [c.ids[0]]); assert.equal(T.noteValueOk(raw(c.ids[0]), 'monitor', SHARED, T.loginStart()), true); assert.deepEqual(refused(c.a), []);
  // 줄의 로그인 이름이 공통 계정과 다르고 줄의 값이 공통 값이면 그 이름의 확인이어야 한다
  const b = await stage(134); const line = (login, password) => assert.equal(K.BM.putBmServerSplits([{ sid: b.ids[0], acct: b.a.id, login, password, expectAddr: K.addrOf(raw(b.ids[0])) }], { by: 'rotate' }).ok, true);
  line('svc', SHARED); assert.equal(T.noteValueOk(raw(b.ids[0]), 'monitor', SHARED, T.loginStart()), false); assert.equal(T.noteValueOk(raw(b.ids[0]), 'svc', SHARED, T.loginStart()), true); assert.deepEqual(refused(b.a), []);
});

test('엣지가 보낸 번호는 받지 않는다 — 그 엣지 안에서만 뜻이 있다', async () => {
  const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
  for (const mode of ['change', 'verify']) { const of = (o, no = 5) => sanitizeResults(mode, [{ key: 'k', state: 'changed', accounts: [{ account: 'monitor', login: 'ok', state: 'changed', reason: 'verified', oldFp: null, loginNo: no }] }], ['k'], o).get('k').accounts[0].loginNo; assert.deepEqual([of({ local: true }), of({ local: false }), of(undefined), of({ local: true }, 'x')], [5, undefined, undefined, undefined], mode); }
});

test('맞추기 전에 나간 로그인의 거부가 뒤늦게 돌아왔다 — 기록하지 않는다 · 맞춘 뒤에 나간 로그인의 거부는 기록한다', async () => {
  fresh(); const a = K.acct(); const ids = [241, 242].map((n) => K.byRef(n, a)); await K.poll(...ids); for (const x of ids) T.noteOk(raw(x), a.id, ver(a), T.loginStart()); const started = T.loginStart(); box.set('10.8.0.241', 'Drift#241');
  const op = await K.ready('rj-12', K.rowsOf(['s241']), { ...same(), candidates: ['Drift#241'] }); await K.go(op); assert.equal(K.stateOf(op, `bm:${ids[0]}`), 'changed'); await close(op);
  const old = await T.judgeRefusal(raw(ids[0]), a.id, ver(a), { started, feature: 'bm-storage' }); assert.deepEqual([old.verdict, refused(a), K.stopped(a)], ['old', [], false]);
  G._resetAccountGateForTest({ maint: async () => () => false, ask: async () => ({ ok: true }) }); T.noteOk(raw(ids[1]), a.id, ver(a), T.loginStart()); T.noteValueOk(raw(ids[0]), 'monitor', SHARED, T.loginStart()); assert.equal((await T.judgeRefusal(raw(ids[0]), a.id, ver(a), { started: 0 })).verdict, 'here', '번호를 모르는 거부는 지난 일이라고 할 수 없다'); ST.clearAccountRefused(a.id, {});
  G._resetAccountGateForTest({ maint: async () => () => false, ask: async () => ({ ok: true }) }); T.noteOk(raw(ids[1]), a.id, ver(a), T.loginStart()); T.noteValueOk(raw(ids[0]), 'monitor', SHARED, T.loginStart());
  const late = await T.judgeRefusal(raw(ids[0]), a.id, ver(a), { started: T.loginStart(), feature: 'bm-storage' }); assert.deepEqual([late.verdict, refused(a)], ['here', [ids[0]]]);
});

test('맞추기 전에 나간 로그인의 거부가 확인과 기록 사이에 돌아왔다(묶음은 열 대가 끝나야 적는다) — 거부를 본 때가 아니라 보낸 때로 가려 푼다', async () => {
  fresh(); const a = K.acct(); const ids = [251, 252].map((n) => K.byRef(n, a)); await K.poll(...ids); for (const x of ids) T.noteOk(raw(x), a.id, ver(a), T.loginStart()); const one = () => raw(ids[0]); const value = (no) => T.noteValueOk(one(), 'monitor', SHARED, no);
  const gate = () => { G._resetAccountGateForTest({ maint: async () => () => false, ask: async () => ({ ok: true }) }); T.noteOk(raw(ids[1]), a.id, ver(a), T.loginStart()); };
  // 실제 회차 — 확인이 통한 뒤 결과를 적기 전에 옛 로그인의 거부가 온다
  gate(); const sent = T.loginStart(); box.set('10.8.0.251', 'Drift#251'); let n = 0; const op = await K.ready('rj-13', K.rowsOf(['s251']), { ...same(), candidates: ['Drift#251'] });
  K.ctl.how = () => { if (box.get('10.8.0.251') === SHARED && !n) { n = 1; T.judgeRefusal(one(), a.id, ver(a), { started: sent, feature: 'bm-storage' }); } return 'ok'; }; try { await K.go(op); } finally { K.ctl.how = () => 'ok'; } assert.equal(n, 1); assert.equal(K.stateOf(op, `bm:${ids[0]}`), 'changed'); assert.deepEqual([refused(a), K.stopped(a)], [[], false]); await close(op);
  // 순서를 하나씩 — 보낸 번호가 확인보다 앞이면 푼다 · 뒤이면 남긴다 · 둘이 겹치면 늦게 보낸 것으로 본다 · 번호를 모르면 거부를 본 때로 본다
  gate(); const s1 = T.loginStart(); let ok = T.loginStart(); assert.equal((await T.judgeRefusal(one(), a.id, ver(a), { started: s1 })).verdict, 'here'); assert.equal(value(ok), true); assert.deepEqual(refused(a), []);
  gate(); ok = T.loginStart(); const s2 = T.loginStart(); await T.judgeRefusal(one(), a.id, ver(a), { started: s2 }); assert.equal(value(ok), false); assert.deepEqual(refused(a), [ids[0]]); ST.clearAccountRefused(a.id, {});
  gate(); const s3 = T.loginStart(); ok = T.loginStart(); const s4 = T.loginStart(); for (const x of [s4, s3]) await T.judgeRefusal(one(), a.id, ver(a), { started: x }); assert.equal(value(ok), false); assert.deepEqual(refused(a), [ids[0]]); assert.equal(value(T.loginStart()), true); assert.deepEqual(refused(a), []);
  gate(); ok = T.loginStart(); await T.judgeRefusal(one(), a.id, ver(a), {}); assert.equal(value(ok), false); assert.equal(value(T.loginStart()), true); assert.deepEqual(refused(a), []);
  // 통해서 거둔 거부의 번호가 남아 다음 것을 가리지 않는다
  gate(); await T.judgeRefusal(one(), a.id, ver(a), { started: T.loginStart() }); const s5 = T.loginStart(); assert.equal(T.noteOk(one(), a.id, ver(a), T.loginStart()).counted, true); assert.equal(value(s5), false, '지울 것이 없다'); const p = T.loginStart(); assert.equal((await T.judgeRefusal(one(), a.id, ver(a), { started: p })).verdict, 'here'); assert.equal(value(T.loginStart()), true);
});

test('확인하는 사이 거부한 서버를 일괄 변경이 맞췄다 — 확인할 서버에 닿지 못해도 계정을 멈추지 않는다 · 확인하러 간 서버를 맞췄으면 그 거부를 답으로 치지 않는다(더 보내지도 않는다)', async () => {
  fresh(); const a = K.acct(); const ids = [11, 12, 13].map((n) => K.byRef(n, a)); await K.poll(...ids); let asked = []; let reply = null;
  const gate = () => { asked = []; G._resetAccountGateForTest({ maint: async () => () => false, ask: async (sid) => { asked.push(sid); return reply(sid); } }); for (const x of ids) T.noteOk(raw(x), a.id, ver(a), T.loginStart()); };
  const go = () => T.judgeRefusal(raw(ids[0]), a.id, ver(a), { started: T.loginStart(), feature: 'bm-storage' }); const fix = (x) => T.noteValueOk(raw(x), 'monitor', SHARED, T.loginStart());
  reply = () => { fix(ids[0]); return { ok: false, kind: 'connect' }; }; gate(); assert.deepEqual([(await go()).verdict, K.stopped(a), refused(a), asked.length], ['old', false, [], 1], '거둔 뒤에는 남은 서버에 더 묻지도 않는다');
  reply = (sid) => { fix(sid); return { ok: false, kind: 'auth-rejected' }; }; gate(); const r = await go(); assert.deepEqual([r.verdict, r.by, asked.length, K.stopped(a), refused(a)], ['here', raw(asked[0]).name, 1, false, [ids[0]]]); ST.clearAccountRefused(a.id, {});
  // 거부당한 그 로그인을 통한 근거로 세지는 않는다 — 앞서 답을 받지 못한 로그인의 셈이 그대로 남는다(지우면 틀린 비밀번호가 한 번 더 나갈 수 있다)
  gate(); T.noteSent(raw(ids[0]), a.id, ver(a), T.loginStart()); assert.equal(T.sentSoFar(a.id, ver(a)), 1); assert.equal((await go()).verdict, 'here'); assert.equal(T.sentSoFar(a.id, ver(a)), 1); ST.clearAccountRefused(a.id, {});
  // 맞춘 것이 묻기 전이었으면 그 거부는 지금의 답이다
  reply = () => ({ ok: false, kind: 'auth-rejected' }); gate(); for (const x of ids.slice(1)) fix(x); assert.equal((await go()).verdict, 'stop'); assert.equal(K.stopped(a), true); ST.clearAccountStop(a.id, {});
  // 아무도 맞추지 않았고 닿지 못했으면 멈춘다(그대로)
  reply = () => ({ ok: false, kind: 'connect' }); gate(); assert.deepEqual([(await go()).verdict, K.stopped(a)], ['stop', true]); ST.clearAccountStop(a.id, {});
});

test('엔진 — 번호는 그 계정의 로그인을 보내기 직전에 받는다(경유로 이미 연 로그인이면 그때) · 로그인으로 확인하지 못한 계정에는 없다', async () => {
  const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js'); let n = 10; const loginNo = () => { n += 1; return n; }; let at = 0;
  const ch = { async open() { at = n; n += 5; return { login: 'ok', session: { async trySu() { n += 5; return 'ok'; }, async close() {} } }; }, async validate() { return 'ok'; } };
  const t = { key: 'k', family: 'linux', verify: [{ account: 'root', value: 'r1', direct: false }, { account: 'monitor', value: 'v1', direct: true }], via: { account: 'monitor', value: 'v1' } };
  const r = await verifyTarget(ch, t, { loginNo }); const of = (x, y) => x.accounts.find((a) => a.account === y); assert.deepEqual(r.accounts.map((a) => a.login), ['ok', 'ok']); assert.equal(of(r, 'monitor').loginNo, at, '경유로 이미 연 로그인의 번호'); assert.ok(of(r, 'root').loginNo > 0 && of(r, 'root').loginNo <= at);
  const s = await verifyTarget({ ...ch, async open() { at = n; n += 5; return { login: 'ok', session: { async trySu() { return 'unreachable'; }, async close() {} } }; } }, t, { loginNo }); assert.deepEqual([of(s, 'monitor').login, of(s, 'monitor').loginNo], ['ok', at], '앞 계정에서 멈춰도 경유의 답에는 그 번호가 붙는다');
  const no = await verifyTarget({ ...ch, async open() { return { login: 'reject' }; } }, { ...t, verify: [t.verify[1]] }, { loginNo }); assert.equal('loginNo' in no.accounts[0], false);
  // nologin 계정 — 해시가 바뀐 것만 보고 ‘변경됨’ 이라 한 계정은 이 비밀번호로 로그인되는 것을 본 적이 없다
  const run = async (hash) => (await runTarget({ async open() { return { login: 'ok', session: { persistent: true, family: 'linux', async probe(x) { return { uid: 0, escalation: 'root', accounts: Object.fromEntries(x.map((y) => [y, 'local'])), uses: {}, shells: { app: 'nologin' } }; }, async change() { return { ok: true, hashChanged: true }; }, async verifyHash() { return hash; }, async close() {} } }; } },
    { key: 'k', family: 'linux', want: { login: false, extra: ['app'] }, tries: [{ account: 'root', value: 'x', fp: 'f' }], rootTries: [], plan: { app: 'N1' }, opts: {} }, 'change', { loginNo })).accounts?.[0];
  const h = await run('ok'); const c = await run('unknown'); assert.deepEqual([h?.state, h?.reason, h?.loginNo > 0], ['changed', 'nologin-hash', true]); assert.deepEqual([c?.state, c?.reason, 'loginNo' in (c || {})], ['changed', 'nologin-changed', false]);
});

test('법인 엣지 — 엣지가 바꾸고 확인한 값이 엣지의 공통 비밀번호와 같으면 엣지가 스스로 지운다(저장을 켠 묶음 · 끈 묶음 · 뒤늦은 검증) · 재검증은 지우지 않는다', async () => {
  for (const [n, kind, extra, want] of [[151, 'change', { credSync: true, split: true }, true], [154, 'change', { credSync: false }, true], [157, 'verify', { credSync: true, first: true }, true], [161, 'verify', { credSync: true }, false], [164, 'verify', { credSync: false, first: true }, true]]) {
    const { a, ids, drift } = await stage(n); const key = `x:10.8.0.${n}`; if (kind === 'verify') box.set(`10.8.0.${n}`, SHARED);
    const p = K.E.enqueueEdgeJob('edge-a', kind, { ...extra, targets: [{ key, channel: 'ssh', family: 'linux', host: `10.8.0.${n}`, port: 22, vcenterId: 'vcA', want: ['monitor'], opts: {} }] }, { targets: { [key]: kind === 'change' ? { tries: [{ account: 'monitor', value: drift, fp: 'f1' }], rootTries: [], plan: { monitor: SHARED }, verify: [], via: null } : { tries: [], rootTries: [], plan: {}, verify: [{ account: 'monitor', value: SHARED, direct: true }], via: null } } });
    await K.asEdge(() => K.W.runPwRotateWorkerOnce()); const r = await p; assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.result.results[0].state, 'changed', kind); assert.deepEqual(refused(a), want ? [] : [ids[0]], `${kind} ${JSON.stringify(extra)}`); assert.doesNotMatch(JSON.stringify(r.result.credsync || {}), /loginNo/);
  }
  // 바뀌었다고 판정하지 않은 계정은 근거가 아니다
  const { a, ids } = await stage(168); const go = (state) => K.C.rejoinEdge({ mode: 'change', targets: [{ key: 'x:168', channel: 'ssh', family: 'linux', host: '10.8.0.168', port: 22, vcenterId: 'vcA' }], results: [{ key: 'x:168', accounts: [{ account: 'monitor', state, loginNo: T.loginStart() }] }], secrets: { 'x:168': { plan: { monitor: SHARED } } } });
  await go('check'); assert.deepEqual(refused(a), [ids[0]]); await go('changed'); assert.deepEqual(refused(a), []);
});

test('중앙은 변경의 뒤늦은 검증에만 그 표시를 싣는다(재검증에는 없다)', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/pwrotate/runner.js', import.meta.url), 'utf8'); assert.match(src, /mode === 'verify' && !opts\?\.re \? \{ first: true \} : \{\}/); assert.match(src, /\{ local: exec === 'local' \}/);
});

test('같은 서버인지 확실하지 않은 등록 항목의 기록은 남긴다 · 맞는 등록 항목이 없으면 비밀번호를 읽지 않는다', async () => {
  const { a, ids } = await stage(171); const row = { key: 'vm:vcA:vm-171', vcenterId: 'vcA', family: 'linux', host: '10.8.0.171', channel: 'guest', sameIp: '' };
  let read = 0; const value = async () => { read += 1; return SHARED; }; const rej = (r, loginNo = T.loginStart()) => K.C.rejoinShared(r, 'monitor', value, { loginNo });
  assert.equal(await rej({ ...row, key: 'vm:vcB:vm-171', vcenterId: 'vcB' }), 0, '다른 vCenter 의 같은 주소'); assert.equal(await rej({ ...row, sameIp: 'vc' }), 0, '같은 vCenter 에 주소가 겹친 VM 이 또 있다'); assert.deepEqual(refused(a), [ids[0]]);
  const n = read; assert.equal(await rej({ ...row, key: 'idrac:x' }), 0); assert.equal(await rej(row, 0), 0); assert.equal(read, n, '서버 등록부의 일이 아니거나 번호를 모르면 읽지 않는다');
  assert.equal(await rej({ key: `bm:${ids[0]}`, host: '10.8.0.199', vcenterId: 'vcA', channel: 'ssh', port: 22 }), 0, '그 사이 등록 주소가 바뀐 서버'); assert.deepEqual(refused(a), [ids[0]]);
  assert.equal(await rej(row), 1, '겹치지 않는 VM — 같은 서버다'); assert.deepEqual(refused(a), []);
  read = 0; assert.equal(await rej({ ...row, key: 'vm:vcA:vm-9', host: '10.8.0.9' }), 0); assert.equal(read, 0, '등록부에 없는 VM');
});

test('서버 표 — 이 서버만의 비밀번호가 아직 공통 비밀번호와 같으면, 공통 계정이 멈췄을 때 함께 멈춘 서버로 싣는다(값이 다르면 아니다 · 값은 싣지 않는다)', async () => {
  const SVC = await import('../src/sshaccess/service.js'); const { a, ids } = await stage(221); const line = (sid, password) => assert.equal(K.BM.putBmServerSplits([{ sid, acct: a.id, login: 'monitor', password, expectAddr: K.addrOf(raw(sid)) }], { by: 'rotate' }).ok, true); line(ids[1], SHARED); line(ids[2], 'Own#Other-9');
  const held = async () => { const v = await SVC.buildView(); assert.doesNotMatch(JSON.stringify(v), /Own#Other-9/); return ids.map((id) => v.servers.find((s) => s.id === id).heldByAccount === true); };
  assert.deepEqual(await held(), [false, false, false]); ST.setAccountStop(a.id, { server: 'x', feature: 'bm-storage', version: ver(a), accountName: a.name }); assert.deepEqual(await held(), [false, true, false]);
  const of = (id) => K.REFS.resolveOsAuth(raw(id), { feature: 'bm-storage', peek: true }); assert.deepEqual([of(ids[1]).code, of(ids[2]).ok], ['account-stopped', true], '실제로도 그렇게 붙는다'); ST.clearAccountStop(a.id, {});
});

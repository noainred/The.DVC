// 나누지 못하는 자리를 시작 전에 말한다(법인 엣지 · 중앙과 엣지가 같은 주소를 저마다 수집) · 나누지 않는 회차가 도는 사이 생긴 공통 계정 서버 · 승인 뒤 켠 나누기의 기록
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from './_pwSplitKit.js';

const { acct, add, byRef, setRef, vm, rowsOf, ready, go, raw, box, poll, stopped, stateOf, detailOf, noteOf, shared, settings, quiet, BM, O, R, C, SHARED, ctl } = K;
const { sharedNotice, approvalNotice } = await import('../../web/src/views/tools/pwrotate/pwText.js');   // 화면이 실제로 쓰는 함수(순수)
const EDGE = { where: { where: 'edge', agent: 'edge-a' } }; const far = (id, host) => ({ id, corp: 'vcA', kind: 'bm-linux', name: id, host, port: 22, agent: 'edge-a' });
const said = (sh) => { const v = sharedNotice(sh); return v ? [v.text, ...(v.notes || [])].join('\n') : ''; }; const saidOk = (sh) => { const v = approvalNotice(sh); return v ? [v.text, ...(v.notes || [])].join('\n') : ''; };
const close = (op) => R.closeOp(op.id, { cancel: true });   // 같은 서버를 여러 회차로 묻는다 — 앞 회차를 닫아야 다음 회차가 그 서버를 받는다
const BLIND = /법인 엣지의 공통 계정 서버는 미리 셀 수 없습니다 — 나누지 않고 바꾸면 그 엣지에서 같은 공통 계정을 쓰는 서버의 수집이 멈출 수 있습니다/;

test('나누지 않는 회차에 법인 엣지의 대상이 있으면 — 막지 않고, 엣지의 공통 계정 서버는 셀 수 없다고 말한다 · 나누는 회차 · 엣지가 없는 회차는 말하지 않는다', async () => {
  for (const h of ['10.8.1.1', '10.8.1.2']) box.set(h, SHARED); const rows = rowsOf(['e1', 'e2'], [], { extra: [far('e1', '10.8.1.1'), far('e2', '10.8.1.2')] }); assert.deepEqual(rows.map((r) => r.exec), ['edge:edge-a', 'edge:edge-a']); let sh;
  const make = (name, over) => K.withEdge(() => ready(name, rows, over)); const off = await make('엣지 · 나누기 끔', { splitShared: false }); sh = await shared(off); assert.deepEqual([sh.mode, sh.n, sh.edgeN], ['ask', 0, 2]); assert.match(said(sh), BLIND); assert.deepEqual([sharedNotice(sh).block, sharedNotice(sh).split], [false, false]); assert.match(saidOk(sh), BLIND); assert.equal(approvalNotice(sh).block, false); await close(off);
  const on = await make('엣지 · 나누기 켬', { splitShared: true }); sh = await shared(on); await close(on); assert.deepEqual([sh.mode, sh.edgeN], ['split', 2]); assert.equal(sharedNotice(sh), null); assert.equal(approvalNotice(sh), null);
  const single = await make('엣지 · 단일', { method: 'single', singleScope: 'all', splitShared: false, single: { single: { values: { '*': 'Zx9#Single-Value-2026a' } } } }); sh = await shared(single); await close(single); assert.equal(sh.mode, 'single'); assert.match(said(sh), BLIND); assert.doesNotMatch(said(sh), /켜면/, '단일 비밀번호 회차는 나눌 수 없다 — 켜라고 하지 않는다');
  // 중앙의 공통 계정 서버 때문에 막힌 회차 — 막은 까닭에 더해 말한다
  const acc = acct(); byRef(1, acc); sh = await shared(await K.withEdge(() => ready('섞임', [...rows, ...rowsOf(['s1'])], { splitShared: false }))); const v = sharedNotice(sh); assert.deepEqual([v.block, v.split, v.notes.length], [true, true, 1]); assert.match(v.notes[0], BLIND); assert.doesNotMatch(v.text, BLIND); assert.equal(approvalNotice(sh).block, true); assert.match(saidOk(sh), BLIND);
  add(2, { username: 'monitor', password: SHARED }); sh = await shared(await ready('중앙뿐', rowsOf(['s2']), { splitShared: false })); assert.deepEqual([sh.edgeN, sh.edgeSame, sh.hubSame], [0, 0, 0]); assert.equal(sharedNotice(sh), null);
});

test('중앙이 바꾸는 서버와 같은 주소를 담당 엣지가 수집하면 대수로 말한다 — 나누는 회차도 · 다른 법인 · 다른 포트 · 수집을 끈 항목 · 다른 OS 는 세지 않는다', async () => {
  const acc = acct(); const ag = (n, over = {}) => add(n, { host: '10.8.0.10', agent: 'edge-a', username: 'monitor', ...over }); ag(10); ag(11, { port: 2222 }); ag(12, { vcenterId: 'vcB' }); ag(13, { enabled: false }); ag(14, { os: 'windows' });
  const op = await ready('엣지가 수집하는 VM', rowsOf(['vm10'], [vm(10)])); let sh = await shared(op); assert.deepEqual([sh.mode, sh.n, sh.edgeSame, sh.hubSame, sh.edgeN], ['split', 0, 2, 0, 0], 'VM 은 포트를 모른다 — 둘 다 같은 주소다'); assert.match(said(sh), /중앙이 바꾸는 서버와 같은 주소를 법인 엣지가 수집하는 등록 서버가 2대 있습니다/); assert.equal(sharedNotice(sh).block, false); assert.doesNotMatch(saidOk(sh), /승인하면 중앙이/);
  await go(op); assert.equal(stateOf(op, 'vm:vcA:vm-10'), 'changed', '막지 않는다');
  // SSH 대상은 포트까지 · 등록 항목 자신은 세지 않는다
  byRef(15, acc); add(16, { host: '10.8.0.15', agent: 'edge-a', port: 2222 }); add(18, { host: '10.8.0.15', agent: 'edge-a', vcenterId: 'vcB' }); const p1 = await ready('SSH', rowsOf(['s15'])); sh = await shared(p1); await close(p1); assert.deepEqual([sh.n, sh.edgeSame], [1, 0]); add(17, { host: '10.8.0.15', agent: 'edge-a' }); sh = await shared(await ready('SSH 2', rowsOf(['s15']))); assert.deepEqual([sh.n, sh.edgeSame], [1, 1]); const v = sharedNotice(sh); assert.match(v.text, /서버 1대는 바꾸기 직전에/); assert.equal(v.notes.length, 1); assert.match(saidOk(sh), /^승인하면 /);
  // 주소 칸이 없는 옛 대상도 번호로 찾는다(묶음마다 거르는 목록이 번호를 빼먹지 않는다)
  assert.equal((await K.S.sharedUse([{ key: rowsOf(['s15'])[0].key, channel: 'ssh', exec: 'local' }], () => ['monitor'])).n, 1);
});

test('엣지가 바꾸는 VM 과 같은 주소 · 같은 법인의 항목을 중앙이 직접 수집하면 대수로 말한다 — 이번에 바꾸는 비밀번호로 붙는 것만(키 · 다른 계정 · 법인이 빈 항목은 아니다)', async () => {
  const acc = acct(); const at = (n, over = {}) => add(n, { host: '10.8.0.20', ...over }); const a = at(20); setRef(a, acc); at(21, { username: 'monitor', password: SHARED }); at(22, { username: 'root', password: 'Root#Else-1' }); at(23, { username: 'monitor', password: SHARED, vcenterId: '' }); at(24, { username: 'monitor', password: SHARED, vcenterId: 'vcB' }); at(25, { username: 'monitor', agent: 'edge-a' });
  const { ed25519Key } = await import('./_sshKeyFixtures.js'); const key = K.KS.addKey({ name: 'hub-key', privateKey: ed25519Key().pem }, { by: 'own' }); assert.equal(key.ok, true, JSON.stringify(key)); const byKey = K.KS.saveAccount({ name: 'by-key', kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', keyRef: key.key.id, features: ['bm-usage', 'bm-storage'] }, { by: 'own' }); assert.equal(byKey.ok, true, JSON.stringify(byKey)); setRef(at(26), byKey.account);
  const op = await K.withEdge(() => ready('엣지가 바꾸는 VM', rowsOf(['vm20'], [vm(20)], EDGE))); const sh = await shared(op); assert.deepEqual([sh.mode, sh.n, sh.edgeN, sh.edgeSame, sh.hubSame], ['split', 0, 1, 0, 2]); assert.match(said(sh), /법인 엣지가 바꾸는 서버와 같은 주소를 중앙이 직접 수집하는 등록 서버가 2대 있습니다/); assert.doesNotMatch(said(sh), BLIND, '나누는 회차다'); assert.ok(!/#/.test(said(sh)));
});

test('나누지 않는 회차가 도는 사이 뒤 차례 서버를 공통 계정으로 옮기면 — 그 묶음을 보내지 않고 멈춘다(대기로 남아 이어 하기에서 나눈다) · 단일 비밀번호 · 저장하지 않는 회차는 멈추지 않는다', async () => {
  settings({ batchSize: 1 }); try {
    const run = async (name, n, over = {}, go2 = {}) => { const acc = acct(); const a = add(n, { username: 'monitor', password: SHARED }); const b = add(n + 1, { username: 'monitor', password: SHARED }); const c = byRef(n + 2, acc); const op = await ready(name, rowsOf([`s${n}`, `s${n + 1}`]), { splitShared: false, ...over }); assert.equal((await shared(op)).n, 0); let later = null; ctl.on = (t) => { if (later) return; later = raw(a).host === t.host ? b : a; setRef(later, acc); }; try { await go(op, go2); } finally { ctl.on = null; } return { acc, op, later, first: later === a ? b : a, c }; };
    const x = await run('도는 사이', 30); assert.equal(stateOf(x.op, `bm:${x.first}`), 'changed'); assert.equal(stateOf(x.op, `bm:${x.later}`), 'pending'); assert.equal(box.get(raw(x.later).host), SHARED, '보내지 않았다'); assert.equal((await O.opRow(x.op.id)).status, 'paused'); assert.match(await noteOf(x.op), /요청 뒤 공통 계정으로 접속하는 서버가 생겼습니다/); assert.deepEqual(await poll(x.first, x.later, x.c), ['전용 통과', '공통 통과', '공통 통과']); assert.equal(stopped(x.acc), false);
    const sh = await shared(x.op); assert.deepEqual([sh.mode, sh.n, sharedNotice(sh).split], ['ask', 1, true], '이어 하기가 다시 묻는다'); await assert.rejects(R.startWave(x.op.id, { by: 'alice' }), (e) => e.code === 'PW_SHARED' && e.canSplit === true); await go(x.op, { splitShared: true }); assert.equal(stateOf(x.op, `bm:${x.later}`), 'changed'); assert.deepEqual(await poll(x.first, x.later, x.c), ['전용 통과', '전용 통과', '공통 통과']); assert.equal((await O.opView(x.op.id)).approval, null, '승인이 없던 회차에는 기록할 것이 없다');
    const s = await run('도는 사이 · 단일', 34, { method: 'single', singleScope: 'all', single: { single: { values: { '*': 'Zx9#Single-Value-2026a' } } } }); assert.equal(stateOf(s.op, `bm:${s.later}`), 'changed'); assert.equal(await noteOf(s.op), '');
    settings({ credSync: false }); try { const n = await run('도는 사이 · 저장 끔', 38); assert.equal(stateOf(n.op, `bm:${n.later}`), 'changed'); } finally { settings({ credSync: true }); }
    // 도는 사이 공통 계정 저장소를 읽지 못하게 됐다 — 어느 서버가 공통 계정으로 붙는지 모르므로 더 바꾸지 않는다(시작할 때와 같은 판정)
    const acc = acct(); const [a, b] = [44, 45].map((n) => add(n, { username: 'monitor', password: SHARED })); byRef(43, acc); const f = add(46, { username: 'root', password: '' }); assert.equal(K.ST.setAssign('vcA', 'all', { account: acc.id, auth: '' }, { by: 'own' }).ok, true); assert.equal(BM.setBmServerInherit(f, { on: true, expectAddr: K.addrOf(raw(f)), by: 'own' }).ok, true);
    const op = await ready('도는 사이 · 못 읽음', rowsOf(['s44', 's45']), { splitShared: false }); let later = null; let back = () => {}; ctl.on = (t) => { if (later) return; later = raw(a).host === t.host ? b : a; setRef(later, acc); back = K.breakKeyStore(); }; try { await go(op); } finally { ctl.on = null; back(); }
    assert.equal(stateOf(op, `bm:${later}`), 'pending'); assert.match(await noteOf(op), /^공통 계정을 쓰는 서버인지 확인하지 못해 멈췄습니다: .*바꾸지 않은 서버는 대기로 남습니다\.$/); assert.equal(box.get(raw(later).host), SHARED); assert.equal(K.ST.setAssign('vcA', 'all', null, { by: 'own' })?.ok ?? true, true);
  } finally { settings({ batchSize: 5 }); }
});

test('저장을 건너뛴 까닭 — 공통 계정으로 붙는 서버에 적힌 이름(대개 root)은 쓰이지 않는 이름이다: 바꾼 계정이 그 공통 계정이면 ‘공통 계정’ 이라고 말하고, 다른 이름의 공통 계정이면 예전 그대로 이름이 다르다고 한다', async () => {
  const acc = acct(); const other = acct({ username: 'svc-other' }); byRef(40, acc); byRef(41, other); const inh = add(42, { os: 'linux' }); assert.equal(K.ST.setAssign('vcA', 'all', { account: acc.id, auth: '' }, { by: 'own' }).ok, true); assert.equal(BM.setBmServerInherit(inh, { on: true, expectAddr: K.addrOf(raw(inh)), by: 'own' }).ok, true);
  const why = async (n) => { const p = await K.edgeJob(`10.8.0.${n}`, { split: false }); assert.equal(p.ok, true, JSON.stringify(p)); return p.result.credsync.reasons; };
  assert.deepEqual(await why(40), { 'shared-cred': 1 }); assert.deepEqual(await why(41), { 'other-account': 1 }); assert.deepEqual(await why(42), { inherit: 1 });
  const op = await ready('중앙 · 단일', rowsOf(['s40']), { method: 'single', singleScope: 'all', splitShared: false, candidates: [box.get('10.8.0.40')], single: { single: { values: { '*': 'Zx9#Single-Value-2026b' } } } }); await go(op); assert.match(detailOf(op, `bm:${rowsOf(['s40'])[0].key.slice(3)}`), /공통 계정으로 접속하는 서버/);
  // 판정 함수 — 이름을 읽지 못하면 공통 계정이라고 먼저 말한다(이름이 다르다고 단정하지 않는다)
  const o = (login) => ({ defaultUser: 'root', sharedLogin: () => login }); assert.equal(C.ownEntryCode({ credRef: 'a:1' }, 'monitor', o(null)), 'shared-cred'); assert.equal(C.ownEntryCode({ credRef: 'a:1' }, 'monitor', { ...o('Monitor'), win: true }), 'shared-cred'); assert.equal(C.ownEntryCode({ credRef: 'a:1' }, 'monitor', o('Monitor')), 'other-account', 'Linux 에서는 다른 계정이다'); assert.equal(C.ownEntryCode({ credRef: 'a:1' }, 'monitor', o('ops')), 'other-account'); assert.equal(C.ownEntryCode({ credRef: 'a:1' }, 'root', o('ops')), 'shared-cred', '예전 그대로'); assert.equal(C.ownEntryCode({ username: 'monitor', password: 'x' }, 'monitor', o('')), ''); assert.equal(C.ownEntryCode({ username: 'ops', password: 'x' }, 'monitor', o(null)), 'other-account', '걸린 계정이 없으면 이름이 말한다');
  assert.equal(K.ST.setAssign('vcA', 'all', null, { by: 'own' })?.ok ?? true, true);
});

test('승인된 단계를 이어 하면서 나누기를 켜면 — 다시 승인을 묻지 않되, 누가 · 언제 켰는지 승인 기록에 남아 회차 화면에 실린다 · 켜지 않은 이어 하기와 새 승인 요청에는 남지 않는다', async () => {
  settings({ twoPerson: true, batchSize: 1 }); try {
    const acc = acct(); const [a, b] = [50, 51].map((n) => add(n, { username: 'monitor', password: SHARED })); const op = await ready('승인 뒤 나누기', rowsOf(['s50', 's51']), { splitShared: false }); const w = await R.startWave(op.id, { by: 'alice' }); assert.equal(w.needApproval, true); let later = null; const stopAt = (fn) => { later = null; ctl.on = (t) => { if (later) return; later = raw(a).host === t.host ? b : a; fn(later); }; };
    stopAt((id) => setRef(id, acc)); try { await quiet(async () => { const x = await R.approveWave(op.id, { by: 'bob', digest: (await O.opRow(op.id)).approvals.digest }); await x.done; }); } finally { ctl.on = null; }
    let ap = (await O.opView(op.id)).approval; assert.deepEqual([ap.approvedBy, ap.splitOnBy, ap.splitOnAt], ['bob', '', null]); assert.equal(stateOf(op, `bm:${later}`), 'pending');
    const t0 = Date.now(); const r = await go(op, { splitShared: true }); assert.equal(r.needApproval, undefined, '승인을 다시 묻지 않는다'); assert.equal(stateOf(op, `bm:${later}`), 'changed'); ap = (await O.opView(op.id)).approval; assert.deepEqual([ap.requestedBy, ap.approvedBy, ap.splitOnBy], ['alice', 'bob', 'alice']); assert.ok(ap.splitOnAt >= t0 && ap.splitOnAt <= Date.now()); assert.ok(!('digest' in ap));
    // 켜지 않고 이어 한 회차
    add(52, { username: 'monitor', password: SHARED }); add(53, { username: 'monitor', password: SHARED }); const op2 = await ready('승인 뒤 그냥 이어 하기', rowsOf(['s52', 's53']), { splitShared: false }); await R.startWave(op2.id, { by: 'alice' }); let once = 0; ctl.on = () => { if (!once) { once = 1; R.stopOp(op2.id); } }; try { await quiet(async () => { const x = await R.approveWave(op2.id, { by: 'bob', digest: (await O.opRow(op2.id)).approvals.digest }); await x.done; }); } finally { ctl.on = null; } await go(op2); ap = (await O.opView(op2.id)).approval; assert.deepEqual([ap.approvedBy, ap.splitOnBy, ap.splitOnAt], ['bob', '', null]);
  } finally { settings({ twoPerson: false, batchSize: 5 }); }
});

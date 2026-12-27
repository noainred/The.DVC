// 랙 실장도 — 2026-12-22 74회차 S 축(비밀번호 변경): 비밀번호는 **지금도 그 서버인 곳**에만 보낸다 — 판정은 보내는 자리 하나(nowAt.js · runner.runChunk).
//   R74M-1(main v3.92 부터 — 72 · 73회차는 다음 회차와 재검증만 막았다): 회차를 만든 뒤 장비를 바꾸거나 주소를 고치거나 등록을 지워도 사전 점검 · 단계 실행이 옛 접속처로 비밀번호를 보냈다.
//   R74S-1(73회차가 덜 덮은 것): 장비 번호 없이 적힌 기록(v3.121 까지 · 태그 없이 등록한 서버)은 번호를 영영 몰라, 장비를 바꿔도 앞 장비의 비밀번호가 새 장비로 갔다.
//   R74S-2 · R74L-5(73회차): 등록부가 손상된 동안 회차를 닫거나 저장하면 '저장하지 못한 서버' 가 말없이 사라졌다.
//   R74S-3(73회차가 덜 덮은 것): iDRAC 이 어느 장비인지를 등록부의 태그로만 봤다 — 주소만으로 등록했거나 비밀번호만 고친 서버는 장비를 바꿔도 몰랐다. 포탈의 인벤토리는 알고 있었다.
//   R74S-4(main 부터): OS 계정 등록부를 못 읽는 동안 물리 서버가 빠진 대상 목록으로 회차를 만들었다.
//   R74L-3(73회차): 저장하지 못한 서버를 사람이 고친 뒤 재검증을 눌러도, 볼 서버가 없으면 옛 대수가 남았다.   R74L-4(73회차): 그 대수를 셀 때 서버마다 등록부 전체를 복사했다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr74s', { edge: 'Edge-A' });
const { S, E, L, R, O, C, T = await import('../src/pwrotate/targets.js'), DB, BM, IDR, HOLD, store, fleet, sent, targets, note, mk, wait, run, close, reverify, addI, addB, scan, osOf, idracOf, hold, tmp } = G;
const N = await import(`${S}/pwrotate/nowAt.js`); const INV = await import(`${S}/idrac/invCache.js`); const INVC = await import(`${S}/central/inventory.js`); const { idracTagNow } = await import(`${S}/idrac/deviceTag.js`); const Q = await import(`${S}/pwrotate/edgeOps.js`);
after(G.done);
const COUNT = /새 비밀번호를 포탈에 저장하지 못한 서버 (\d+)대/; const count = async (op) => Number(COUNT.exec(await note(op))?.[1] || 0);
const one = async (op, key) => (await targets(op)).get(key); const db = async () => DB.pwDb();
const got = (host) => sent.filter(([h]) => h === host).map((x) => x[2]); const cur = async (key, a = 'root') => (await L.currentValue(key, a)).value;
const inv = (id, tag) => INV.setInventory(id, { system: tag ? { serviceTag: tag } : {}, collectedAt: Date.now() });
const epOf = async (key) => JSON.parse((await db()).get('SELECT cur_ep FROM ledger WHERE key = ?', key).cur_ep);
const move = (id, host, password = 'OLD-1') => assert.equal(IDR.updateServer(id, { host: `https://${host}`, password }).ok, true);
const pre = async (op, o) => wait(R.startPrecheck(op, o)); const wave = (op) => wait(R.startWave(op, { by: 'alice', ackAttention: true }));

test('R74M-1 회차를 만든 뒤 주소 · 장비가 바뀌거나 등록이 지워진 서버에는 사전 점검이 아무것도 보내지 않는다 — 까닭을 적고, 되돌리면 다시 점검한다', async () => {
  const a = addI('A1', '10.61.0.1'); fleet.set('10.61.0.2', { root: 'OLD-1' }); const b = scan('10.61.0.2', 'TAGB1', 'vcC'); const c = addI('A3', '10.61.0.3'); const d = addI('A4', '10.61.0.4'); const o = addB('a5', '10.61.0.5');
  for (const k of [a, b, c, d]) await close(await run('open-1', [k])); await close(await run('open-1', [o])); sent.length = 0;   // 원장에 지금 비밀번호가 있다
  const op = (await mk('open-2', [a, b, c, d])).id; const op2 = (await mk('open-2', [o])).id; fleet.set('10.61.0.2', { root: 'NEWBOX' });
  move('A1', '10.61.0.91'); scan('10.61.0.2', 'TAGB2', 'vcC', 'NEWBOX'); IDR.removeServer('A3'); BM.saveBmServer({ ...osOf(o), host: '10.61.0.95', password: 'x', bindApproved: true });
  await pre(op); await pre(op2); const t = await targets(op);
  assert.deepEqual([a, b, c, d].map((k) => [t.get(k).state, t.get(k).reason]), [['excluded', 'endpoint-moved'], ['excluded', 'endpoint-moved'], ['excluded', 'target-gone'], ['pending', '']]);
  for (const h of ['10.61.0.1', '10.61.0.2', '10.61.0.3', '10.61.0.5', '10.61.0.91']) assert.deepEqual(got(h), [], h); assert.equal(got('10.61.0.4').length, 1, '그대로인 서버는 예전처럼');
  assert.match(t.get(a).detail, /^점검 안 함 — 회차를 만든 뒤 서버의 접속 주소가 바뀌었습니다/); assert.match(t.get(b).detail, /^점검 안 함 — 회차를 만들 때와 장비 번호\(서비스 태그나 VM 고유 번호\)가 다릅니다/); assert.match(t.get(c).detail, /^점검 안 함 — 지금 대상 목록에 없는 서버입니다/);
  assert.equal((await one(op2, o)).reason, 'endpoint-moved');
  move('A1', '10.61.0.1', await cur(a)); await pre(op, { all: true }); const again = await one(op, a); assert.deepEqual([again.state, again.detail || ''], ['pending', ''], '되돌리면 까닭도 사라진다'); for (const x of [op, op2]) await R.closeOp(x, { cancel: true });
});

test('R74M-1 점검한 뒤 바뀐 서버에는 실행이 보내지 않는다 — 원장의 예정은 풀 수 있게 남고(닫으면 지운다) · 다른 서버는 바꾼다', async () => {
  const a = addI('W1', '10.61.1.1'); fleet.set('10.61.1.2', { root: 'OLD-1' }); const b = scan('10.61.1.2', 'TAGW2', 'vcC'); const c = addI('W3', '10.61.1.3'); const d = addI('W4', '10.61.1.4'); let n = 0;
  const op = await run('wave', [a, b, c, d], { between: () => { move('W1', '10.61.1.91'); scan('10.61.1.2', 'TAGW9', 'vcC', 'NEWBOX'); IDR.removeServer('W3'); n = sent.length; } }); const t = await targets(op);
  assert.deepEqual([a, b, c, d].map((k) => [t.get(k).state, t.get(k).reason]), [['excluded', 'endpoint-moved'], ['excluded', 'endpoint-moved'], ['excluded', 'target-gone'], ['changed', '']]); assert.deepEqual([...new Set(sent.slice(n).map((x) => x[0]))], ['10.61.1.4']);
  assert.match(t.get(b).detail, /^변경 안 함 — 회차를 만들 때와 장비 번호/); assert.equal(await count(op), 0, '바꾸지 않았으니 저장하지 못한 것도 없다');
  const left = async () => (await db()).all("SELECT key FROM ledger WHERE plan IS NOT NULL AND key IN ('idrac:W1','idrac:10.61.1.2','idrac:W3')").length; assert.equal(await left(), 3); await close(op); assert.equal(await left(), 0);
});

test('R74M-1 계정 하나를 이미 바꾼 서버의 남은 계정 — 그 사이 주소가 바뀌었으면 보내지 않고, 손대지 않은 서버로 적지 않는다', async () => {
  const h = '10.61.2.1'; const a = addB('p1', h, { username: 'admin' }); fleet.get(h).admin = 'OLD-1'; G.hook.change = (_h, who) => who !== 'root';
  const op = await run('part', [a], { accounts: { linuxLogin: ['root'], extra: ['admin'] } }); G.hook.change = null; assert.equal((await one(op, a)).state, 'failed'); await R.retryTargets(op, [a]);
  assert.equal(BM.saveBmServer({ ...osOf(a), host: '10.61.2.9', password: 'x', bindApproved: true }).ok, true); sent.length = 0; await wave(op); const t = await one(op, a);
  assert.deepEqual([t.state, t.reason, got(h)], ['failed', 'endpoint-moved', []]); assert.ok(t.accounts.some((x) => x.account === 'admin' && x.state === 'changed')); await close(op);
});

test('R74M-1 결과를 모르는 서버의 검증 · 엣지로 옮기는 중인 서버 · 등록부를 못 읽은 때', async () => {
  // 검증도 옛 주소로 보내지 않는다 — 상태는 그대로 두고 까닭만 적는다(되돌리면 확인한다)
  const a = addI('V1', '10.61.3.1'); const op = await run('ver', [a]); (await db()).run("UPDATE op_targets SET state = 'sent' WHERE op_id = ?", op); move('V1', '10.61.3.9'); sent.length = 0;
  await wait(R.startVerify(op)); let t = await one(op, a); assert.deepEqual([t.state, got('10.61.3.1')], ['sent', []]); assert.match(t.detail, /^검증 안 함 — /);
  move('V1', '10.61.3.1', await cur(a)); await wait(R.startVerify(op)); t = await one(op, a); assert.equal(t.state, 'changed'); assert.doesNotMatch(t.detail || '', /검증 안 함/); await close(op);
  // 보관한 항목은 아직 포탈의 서버다 — 주소가 그대로면 바꾼다 · 장비는 보관할 때 답한 태그로 본다
  const b = addI('V2', '10.61.3.2', { serviceTag: 'REGTAG2' }); inv('V2', 'REALTAG2'); const op2 = await run('ver', [b], { between: () => hold('V2', { idrac: b }) }); assert.equal((await one(op2, b)).state, 'changed'); assert.equal((await epOf(b)).u, 'realtag2');
  assert.equal(INV.getInventory('V2'), null, '등록에서 빼면 인벤토리는 지워진다'); const he = HOLD.heldEntries('idrac').find((x) => x.id === 'V2'); assert.deepEqual([HOLD.heldClaim(he).tag, he.serviceTag, 'tag' in he], ['realtag2', 'REGTAG2', false], '되살릴 항목은 그대로 둔다'); sent.length = 0;
  assert.equal((await reverify(op2)).started, 1); assert.equal(got('10.61.3.2').length, 1); await close(op2);
  // 못 읽은 것은 없는 것이 아니다 — 보내지 않고 멈춘다(제외로 적지 않는다)
  const c = addI('V3', '10.61.3.3'); const op3 = (await mk('ver', [c])).id; const F = path.join(tmp, 'idrac.json'); const keep = fs.readFileSync(F); fs.writeFileSync(F, keep.subarray(0, keep.length >> 1)); sent.length = 0;
  await pre(op3); t = await one(op3, c); assert.deepEqual([t.state, t.reason, sent.length], ['pending', '', 0]); assert.match(await note(op3), /iDRAC 등록부\(idrac\.json\)를 읽지 못해 비밀번호를 보내지 않았습니다/);
  for (const f of fs.readdirSync(tmp)) if (f.startsWith('idrac.json.')) fs.rmSync(path.join(tmp, f)); fs.writeFileSync(F, keep); await pre(op3); assert.equal((await one(op3, c)).reason, ''); assert.equal(got('10.61.3.3').length > 0, true); await R.closeOp(op3, { cancel: true });
});

test('R74M-1 줄을 선 뒤 바뀐 서버 — 엣지로는 인출 직전에, 이 포탈에서는 접속 직전에 다시 본다', async () => {
  const a = addI('Q1', '10.61.4.1', { vcenterId: 'vcE' }); const op = (await mk('que', [a])).id; assert.equal((await one(op, a)).exec, 'edge:Edge-A'); Q._resetForTest();
  const go = await R.startPrecheck(op); for (let i = 0; i < 200 && !Q._peekForTest().length; i += 1) await new Promise((r) => { setTimeout(r, 5); }); assert.equal(Q._peekForTest().length, 1);
  move('Q1', '10.61.4.9'); assert.deepEqual(Q.takeEdgeJobs('Edge-A', { startAck: true }).jobs ?? Q.takeEdgeJobs('Edge-A', { startAck: true }), []); await go.done; assert.match(await note(op), /주소 · 장비 · 맡은 곳이 바뀌었거나 등록에서 빠진 서버가 있습니다/); assert.equal((await one(op, a)).state, 'pending'); await R.closeOp(op, { cancel: true });
  // 이 포탈: 앞 서버에 접속하는 동안 뒤 서버가 바뀌었다(동시 1대)
  const b = addI('Q2', '10.61.4.2'); const c = addI('Q3', '10.61.4.3'); const St = G.St; const old = St.loadSettings().concurrency; St.saveSettings({ ...St.loadSettings(), concurrency: 1 }); const op2 = (await mk('que', [b, c])).id; St.saveSettings({ ...St.loadSettings(), concurrency: old }); sent.length = 0;
  G.hook.login = (h) => { G.hook.login = null; move(h === '10.61.4.2' ? 'Q3' : 'Q2', '10.61.4.99'); return null; }; await pre(op2); assert.equal(new Set(sent.map((x) => x[0])).size, 1); assert.deepEqual([(await one(op2, b)).reason, (await one(op2, c)).reason].sort(), ['', 'endpoint-moved']); await R.closeOp(op2, { cancel: true });
});

test('R74M-1 회차를 만든 뒤 다른 엣지가 맡게 된 서버는 지금 맡은 곳에서 한다', async () => {
  const a = addI('X1', '10.61.5.1'); const op = (await mk('exe', [a])).id; assert.equal((await one(op, a)).exec, 'local'); assert.equal(IDR.updateServer('X1', { vcenterId: 'vcE' }).ok, true); Q._resetForTest(); sent.length = 0;
  const go = await R.startPrecheck(op); for (let i = 0; i < 200 && !Q._peekForTest().length; i += 1) await new Promise((r) => { setTimeout(r, 5); }); assert.deepEqual(Q._peekForTest().map((j) => j.agent.toLowerCase()), ['edge-a']); assert.equal(sent.length, 0); Q.cancelQueuedEdgeJobs(op); await go.done; await R.closeOp(op, { cancel: true });
});

test('R74M-1 접속 직전에 한 번 더 — 아니면 접속하지 않고 결과를 지어내지 않는다(까닭은 묻는 쪽이 적는다)', async () => {
  const X = await import(`${S}/pwrotate/exec.js`); const opened = []; const ch = { idrac: { open: async (t) => { opened.push(t.key); return { login: 'unreachable' }; }, validate: async (t) => { opened.push(t.key); return 'unreachable'; } } };
  const go = (mode, still) => X.runBatch({ mode, targets: [{ key: 'idrac:q1', channel: 'idrac', host: 'h', want: ['root'], tries: [{ account: 'root', value: 'p', fp: 'f' }], rootTries: [], verify: [{ account: 'root', value: 'p' }], plan: {} }] }, { still, _channels: ch });
  for (const mode of ['precheck', 'change', 'verify']) assert.deepEqual(await go(mode, () => false), [null], mode);
  assert.deepEqual(opened, []); await go('precheck', () => true); assert.deepEqual(opened, ['idrac:q1']);
});

test('R74M-1 묶음이 도는 사이 바뀐 서버 — 묶음을 만들 때 안 것과 같은 까닭을 적는다(지움 · 주소 · 일부만 바꾼 서버) · 점검 · 검증도', async () => {
  const st = G.St.loadSettings(); G.St.saveSettings({ ...st, concurrency: 1 });
  try {
    const a = addI('T1', '10.61.18.1'); const b = addI('T2', '10.61.18.2'); const c = addI('T3', '10.61.18.3'); const e = addI('T4', '10.61.18.4'); let n = 0;
    const op = await run('mid', [a, b, c, e], { during: () => { n = sent.length; IDR.removeServer('T2'); move('T3', '10.61.18.93'); } }); const t = await targets(op);
    assert.deepEqual([a, b, c, e].map((k) => [t.get(k).state, t.get(k).reason]), [['changed', ''], ['excluded', 'target-gone'], ['excluded', 'endpoint-moved'], ['changed', '']]);
    assert.match(t.get(b).detail, /^변경 안 함 — 지금 대상 목록에 없는 서버입니다/); assert.match(t.get(c).detail, /^변경 안 함 — 회차를 만든 뒤 서버의 접속 주소가 바뀌었습니다/); assert.deepEqual(sent.slice(n).map((x) => x[0]).filter((x) => /\.[23]$/.test(x)), []); await close(op);
    // 계정 하나를 이미 바꾼 서버는 접속 직전에 알아도 '손대지 않은 서버' 가 아니다
    const x = addB('q0', '10.61.18.10'); const y = addB('q1', '10.61.18.11', { username: 'admin' }); for (const h of ['10.61.18.10', '10.61.18.11']) fleet.get(h).admin = 'OLD-1'; G.hook.change = (_h, who) => who !== 'root';
    const op2 = await run('mid2', [x, y], { accounts: { linuxLogin: ['root'], extra: ['admin'] } }); assert.deepEqual([(await one(op2, x)).state, (await one(op2, y)).state], ['failed', 'failed']); G.hook.change = null; await R.retryTargets(op2, [x, y]);
    let once = true; G.hook.login = (h) => { if (once && h === '10.61.18.10') { once = false; BM.saveBmServer({ ...osOf(y), host: '10.61.18.99', password: 'x', bindApproved: true }); sent.length = 0; } }; await wave(op2); G.hook.login = null; G.hook.change = null; assert.equal(once, false);
    const z = await one(op2, y); assert.deepEqual([z.state, z.reason, got('10.61.18.11')], ['failed', 'endpoint-moved', []]); await close(op2);
    // 사전 점검 · 검증
    const p = [addI('T5', '10.61.18.5'), addI('T6', '10.61.18.6')]; const op3 = (await mk('mid3', p)).id; once = true; G.hook.login = () => { if (once) { once = false; IDR.removeServer('T6'); } }; await pre(op3); G.hook.login = null;
    assert.deepEqual([(await one(op3, p[1])).reason, got('10.61.18.6')], ['target-gone', []]); assert.match((await one(op3, p[1])).detail, /^점검 안 함 — 지금 대상 목록에 없는/); await R.closeOp(op3, { cancel: true });
    const v = [addI('T7', '10.61.18.7'), addI('T8', '10.61.18.8')]; G.hook.login = (h, _a, p2) => (p2 === 'OLD-1' ? null : 'unreachable'); const op4 = await run('mid4', v); assert.deepEqual([...(await targets(op4)).values()].map((q) => q.state), ['verify-pending', 'verify-pending']); sent.length = 0; once = true; G.hook.login = () => { if (once) { once = false; move('T8', '10.61.18.98'); } }; await wait(R.startVerify(op4)); G.hook.login = null;
    assert.deepEqual([(await one(op4, v[0])).state, (await one(op4, v[1])).state, got('10.61.18.7').length, got('10.61.18.8')], ['changed', 'verify-pending', 1, []]); assert.match((await one(op4, v[1])).detail, /^검증 안 함 — 회차를 만든 뒤 서버의 접속 주소가/); await close(op4);
  } finally { G.hook.login = null; G.hook.change = null; G.St.saveSettings(st); }
});

test('R74M-1 묶음이 도는 사이 등록부를 못 읽으면 — 바뀐 서버라고 하지 않는다: 대기로 두고 까닭을 말하며 멈춘다 · 고치면 이어서 한다', async () => {
  const st = G.St.loadSettings(); G.St.saveSettings({ ...st, concurrency: 1 }); const F = path.join(tmp, 'idrac.json');
  try {
    const k = [addI('Y1', '10.61.7.1'), addI('Y2', '10.61.7.2'), addI('Y3', '10.61.7.3')]; let keep; let n = 0;
    const op = await run('blind', k, { during: () => { n = sent.length; keep = fs.readFileSync(F); fs.writeFileSync(F, keep.subarray(0, keep.length >> 1)); } }); const t = await targets(op);
    assert.deepEqual(k.map((x) => [t.get(x).state, t.get(x).reason || '']), [['changed', ''], ['pending', ''], ['pending', '']]); assert.deepEqual(sent.slice(n).map((x) => x[0]).filter((x) => /\.7\.[23]$/.test(x)), []);
    assert.match(await note(op), /iDRAC 등록부\(idrac\.json\)를 읽지 못해 비밀번호를 보내지 않았습니다/);
    for (const f of fs.readdirSync(tmp)) if (f.startsWith('idrac.json.')) fs.rmSync(path.join(tmp, f)); fs.writeFileSync(F, keep); await wave(op); assert.deepEqual([...(await targets(op)).values()].map((x) => x.state), ['changed', 'changed', 'changed']); await close(op);
  } finally { G.St.saveSettings(st); }
});

test('R74M-1 지금 맡은 자리 — 정할 수 없으면(담당 엣지를 모름 · 등록과 다른 엣지가 올림) 그렇다고 답한다(75회차 — 예전에는 빈 답이라 회차를 만들 때의 자리로 그대로 보냈다) · 추가 대상은 적힌 엣지', async () => {
  const F = path.join(tmp, 'vcenters.json'); const keep = fs.readFileSync(F, 'utf8'); const j = JSON.parse(keep); const k = addI('X2', '10.61.5.2', { vcenterId: 'vcE' }); const d = await db(); const at = async (key) => (await N.nowIndex(d)).exec({ key });
  assert.equal(await at(k), 'edge:Edge-A'); INVC.setInventory('vcE', { hosts: [], vms: [] }, 'Edge-Z', Date.now()); try { assert.equal(await at(k), 'conflict'); } finally { INVC.dropInventory('vcE'); }
  try { fs.writeFileSync(F, JSON.stringify({ vcenters: j.vcenters.map((v) => (v.id === 'vcE' ? { ...v, remoteAgent: '' } : v)) })); assert.equal(await at(k), 'none'); } finally { fs.writeFileSync(F, keep); }
  for (const [id, agent] of [['e1', 'edge-a'], ['e2', '']]) d.run('INSERT INTO extra_targets (id, corp, kind, name, host, port, agent, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, 'vcC', 'linux', id, '10.61.5.9', 22, agent, '', 1);
  assert.deepEqual([await at('x:e1'), await at('x:e2'), await at('x:none')], ['edge:edge-a', 'local', '']); d.run('DELETE FROM extra_targets');
});

test('R74S-1 장비 번호 없이 적힌 기록 — 알게 되는 대로 채운다(같은 주소일 때 · 비었을 때만) · 그 뒤 바꾼 장비에는 앞 비밀번호가 가지 않는다', async () => {
  const ip = '10.61.6.1'; fleet.set(ip, { root: 'OLD-1' }); const a = scan(ip, '', 'vcC'); const op = await run('late', [a]); await close(op); assert.equal((await epOf(a)).u, ''); const A = await cur(a);
  await R.tick(); assert.equal((await epOf(a)).u, '', '아직 모른다'); inv(ip, 'LATETAG1'); await R.tick(); assert.equal((await epOf(a)).u, 'latetag1');
  fleet.set(ip, { root: 'NEWBOX' }); scan(ip, 'LATETAG2', 'vcC', 'NEWBOX'); await R.tick(); assert.equal((await epOf(a)).u, 'latetag1', '적힌 번호는 고치지 않는다'); sent.length = 0; await reverify(op); assert.deepEqual(got(ip), []); const op2 = await run('late', [a], { candidates: ['NEWBOX'] }); assert.equal((await one(op2, a)).state, 'changed'); assert.equal(got(ip).includes(A), false); await close(op2);
  // 다른 주소에서 확인한 기록에는 채우지 않는다
  const b = scan('10.61.6.2', '', 'vcC'); fleet.set('10.61.6.2', { root: 'OLD-1' }); await close(await run('late', [b])); move('10.61.6.2', '10.61.6.92'); inv('10.61.6.2', 'LATETAG3'); await R.tick(); assert.equal((await epOf(b)).u, '');
  // 돌고 있는 회차의 대상 기록은 건드리지 않는다(그 회차가 스스로 채운다)
  const e = scan('10.61.6.4', '', 'vcC'); const op9 = (await mk('busy', [e])).id; const d9 = await db(); const u9 = () => JSON.parse(d9.get('SELECT ref FROM op_targets WHERE op_id = ?', op9).ref).uuid || ''; inv('10.61.6.4', 'LATETAG9'); await N.learnDevices(d9, await N.nowIndex(d9), { busy: (id) => id === op9 }); assert.equal(u9(), ''); await N.learnDevices(d9, await N.nowIndex(d9)); assert.equal(u9(), 'latetag9'); // 주소가 다르면 채우지 않는다 · 수천 대여도 끝까지(500대씩)
  d9.run("UPDATE op_targets SET ref = json_set(ref, '$.uuid', '') WHERE op_id = ?", op9); const at0 = (await N.nowIndex(d9)).at(d9.get('SELECT * FROM op_targets WHERE op_id = ?', op9)).ep; await N.learnDevices(d9, { at: () => ({ ep: { ...at0, h: 'https://10.61.6.94' } }) }); assert.equal(u9(), '');
  const cols = d9.all('PRAGMA table_info(op_targets)').map((c) => c.name).filter((c) => c !== 'key'); for (let i = 0; i < 600; i += 1) d9.run(`INSERT INTO op_targets (key, ${cols.join(', ')}) SELECT ?, ${cols.join(', ')} FROM op_targets WHERE op_id = ? AND key = ?`, `idrac:zz${String(i).padStart(3, '0')}`, op9, e);
  await N.learnDevices(d9, { at: () => ({ ep: at0 }) }); assert.equal(d9.get(`SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND json_extract(ref, '$.uuid') = ''`, op9).n, 0); await R.closeOp(op9, { cancel: true });
  // 열린 회차의 대상 기록에도 — 점검하기 전에 번호를 알았으면 그 뒤의 교체를 알아본다
  const f = scan('10.61.6.5', '', 'vcC'); const g = scan('10.61.6.6', '', 'vcC'); for (const h of ['10.61.6.5', '10.61.6.6']) fleet.set(h, { root: 'OLD-1' }); const op8 = (await mk('mid', [f, g])).id; const ids = () => d9.all('SELECT ref FROM op_targets WHERE op_id = ?', op8).map((r) => JSON.parse(r.ref).uuid || '');
  let seen = null; G.hook.login = async () => { G.hook.login = null; inv('10.61.6.5', 'MIDTAG5'); inv('10.61.6.6', 'MIDTAG6'); await R.tick(); seen = ids(); return 'ok'; }; await pre(op8); G.hook.login = null; assert.deepEqual(seen, ['', ''], '돌고 있는 회차의 기록은 그 회차가 적는다'); await R.tick(); assert.deepEqual(ids().sort(), ['midtag5', 'midtag6']); await R.closeOp(op8, { cancel: true });
  const c = scan('10.61.6.3', '', 'vcC'); fleet.set('10.61.6.3', { root: 'OLD-1' }); const op3 = (await mk('late', [c])).id; inv('10.61.6.3', 'LATETAG4'); await R.tick(); const ref = async () => JSON.parse((await db()).get('SELECT ref FROM op_targets WHERE op_id = ?', op3).ref).uuid; assert.equal(await ref(), 'latetag4');
  scan('10.61.6.3', 'LATETAG5', 'vcC', 'NEWBOX'); sent.length = 0; await R.tick(); assert.equal(await ref(), 'latetag4'); await pre(op3); assert.deepEqual([(await one(op3, c)).reason, got('10.61.6.3')], ['endpoint-moved', []]); await R.closeOp(op3, { cancel: true });
});

test('R74S-1 업그레이드한 원장의 ESXi 호스트 — 재검증이 번호를 배우고, 같은 주소의 새 호스트에는 보내지 않는다 · 관리 주소를 못 읽은 것은 바뀐 것이 아니다', async () => {
  const k = 'esxi:vcC:host-7'; const h = '10.61.7.1'; const base = store.snapshot; const host = (o) => { store.snapshot = { ...base, hosts: [{ id: 'vcC:host-7', name: 'esx7.kr', vcenterId: 'vcC', mgmtIp: h, serviceTag: 'ESX7A', ...o }] }; };
  host({}); fleet.set(h, { root: 'OLD-1' }); const op = await run('esx', [k], { kind: 'esxi' }); await close(op); const d = await db(); d.run("UPDATE ledger SET cur_ep = json_set(cur_ep, '$.u', '') WHERE key = ?", k); d.run("UPDATE op_targets SET ref = json_remove(ref, '$.uuid') WHERE op_id = ?", op);
  await reverify(op); assert.equal((await epOf(k)).u, 'esx7a'); assert.equal('uuid' in JSON.parse(d.get('SELECT ref FROM op_targets WHERE op_id = ?', op).ref), false, '닫힌 회차의 기록은 고치지 않는다'); sent.length = 0;
  host({ mgmtIp: '' }); const idx = await N.nowIndex(d); const t = d.get('SELECT * FROM op_targets WHERE op_id = ?', op); assert.equal(N.whyNot(idx, t), ''); assert.equal((await reverify(op)).started, 1); sent.length = 0;
  host({ serviceTag: 'ESX7B' }); await reverify(op); assert.deepEqual(got(h), []); store.snapshot = base;
});

test('R74M-1 목록에 없는 ESXi 호스트 — 등록에서 뺀 vCenter 의 것은 없는 서버이고, vCenter 등록을 읽지 못했거나 그 vCenter 가 낡았거나 끊긴 동안은 모르는 것이다', async () => {
  const F = path.join(tmp, 'vcenters.json'); const base = store.snapshot; const at = async (vc) => (await N.nowIndex(await db())).at({ key: `esxi:${vc}:host-9`, channel: 'esxi', ref: JSON.stringify({ host: '10.61.7.9', vcenterId: vc }) });
  const vcs = (o) => { store.snapshot = { ...base, hosts: [], vcenters: base.vcenters.map((v) => (v.id === 'vcC' ? { ...v, ...o } : v)) }; }; vcs({});
  assert.deepEqual([await at('vcC'), await at('vcGone')], [{ why: 'gone' }, { why: 'gone' }]);
  for (const o of [{ stale: true }, { status: 'error' }]) { vcs(o); assert.deepEqual(await at('vcC'), { why: 'unread' }, JSON.stringify(o)); }
  vcs({}); fs.renameSync(F, `${F}.keep`); fs.mkdirSync(F); try { assert.deepEqual(await at('vcGone'), { why: 'unread' }, 'vCenter 등록 파일을 못 읽음'); } finally { fs.rmdirSync(F); fs.renameSync(`${F}.keep`, F); store.snapshot = base; }
});

test('R74M-1 vCenter 를 읽지 못한 ESXi — 사전 점검도 보내지 않고 대기로 둔다(제외가 아니다 · 76회차부터) · 재검증은 도는 중에 읽지 못하게 되어도 보내지 않는다', async () => {
  const base = store.snapshot; const H = [1, 2].map((i) => ({ id: `vcC:host-8${i}`, name: `esx8${i}.kr`, vcenterId: 'vcC', mgmtIp: `10.61.7.8${i}`, serviceTag: `ESX8${i}` })); const ks = H.map((h) => `esxi:${h.id}`); for (const h of H) fleet.set(h.mgmtIp, { root: 'OLD-1' });
  const lost = () => { store.snapshot = { ...base, hosts: [], vcenters: base.vcenters.map((v) => (v.id === 'vcC' ? { ...v, status: 'error' } : v)) }; }; store.snapshot = { ...base, hosts: H };
  const op0 = (await mk('esx-pre', ks, { kind: 'esxi' })).id; lost(); sent.length = 0; await pre(op0); for (const k of ks) assert.equal((await one(op0, k)).state, 'pending'); assert.equal(sent.length, 0); await R.closeOp(op0, { cancel: true });
  store.snapshot = { ...base, hosts: H }; const keep = G.St.loadSettings(); G.St.saveSettings({ ...keep, concurrency: 1 }); try {
    const op = await run('esx-re', ks, { kind: 'esxi' }); await close(op); sent.length = 0; G.hook.login = () => { lost(); return null; }; await reverify(op); G.hook.login = null; assert.equal(new Set(sent.map((x) => x[0])).size, 1, JSON.stringify(sent.map((x) => x[0])));
  } finally { G.hook.login = null; G.St.saveSettings(keep); store.snapshot = base; }
});

test('R74S-3 iDRAC 이 어느 장비인가 — 장비가 답한 태그가 먼저 · 한 번 못 읽으면 앞에 읽은 태그 · 그다음이 등록할 때의 태그', () => {
  const e = { id: 'T1', serviceTag: 'REG1' }; const at = (x) => idracTagNow(e, () => x);
  assert.deepEqual([at(null), at({ system: { serviceTag: 'BOX1' } }), at({ system: {}, lastTag: 'BOX0' }), at({ system: { serviceTag: 'To Be Filled By O.E.M.' } }), idracTagNow(null, () => null)], ['reg1', 'box1', 'box0', 'reg1', '']);
  inv('T1', 'BOX1'); inv('T1', ''); assert.equal(idracTagNow(e), 'box1'); inv('T1', ''); assert.equal(idracTagNow(e), 'box1', '두 번 못 읽어도'); inv('T1', 'BOX2'); assert.equal(idracTagNow(e), 'box2');
});

test('R74S-3 등록이 바뀌면 앞 장비의 인벤토리를 버린다 — 주소 · 다른 태그 · 스캔 · 새 비밀번호 / 포탈이 바꾼 비밀번호 · 그대로인 저장은 그대로', () => {
  const id = 'I1'; const h = '10.61.8.1'; addI(id, h, { serviceTag: 'REGA' }); const st = () => [INV.getInventory(id)?.system?.serviceTag || '', INV.inventoryStale(id, 1e12)]; const reset = () => { inv(id, 'BOXA'); };
  const cases = [['주소', () => move(id, '10.61.8.2'), ['', true]], ['비밀번호', () => IDR.updateServer(id, { password: 'NEW-1' }), ['BOXA', true]], ['포탈이 바꾼 비밀번호', () => IDR.updateServer(id, { password: 'NEW-2' }, { sameDevice: true }), ['BOXA', false]],
    ['이름만', () => IDR.updateServer(id, { name: 'n9' }), ['BOXA', false]], ['다른 태그로', () => IDR.updateServer(id, { serviceTag: 'REGB' }), ['', true]], ['인벤토리와 같은 태그로', () => IDR.updateServer(id, { serviceTag: 'BOXA' }), ['BOXA', false]]];
  for (const [name, act, want] of cases) { reset(); act(); assert.deepEqual(st(), want, name); }
  for (const act of [() => move(id, '10.61.8.4'), () => IDR.updateServer(id, { serviceTag: 'REGC' })]) { reset(); const mark = INV.staleMarkOf(id); act(); INV.setInventory(id, { system: { serviceTag: 'BOXA' }, collectedAt: Date.now() }, { mark }); assert.equal(INV.inventoryStale(id, 1e12), true, '앞 접속처를 읽던 수집이 늦게 끝나 앞 장비의 것을 도로 넣어도 다음 주기에 다시 읽는다'); INV.removeInventory(id); }
  const ip = '10.61.8.3'; scan(ip, 'SC1', 'vcC'); inv(ip, 'SC9'); scan(ip, 'SC1', 'vcC'); assert.equal(INV.getInventory(ip), null, '스캔은 방금 장비에게 물은 것이다'); inv(ip, 'SC1'); scan(ip, 'SC1', 'vcC'); assert.equal(INV.getInventory(ip).system.serviceTag, 'SC1');
});

test('R74S-3 도는 사이 엣지로 옮기는 중이 된 iDRAC — 보관할 때 장비가 답해 둔 태그로 같은 장비임을 알아 보관한 등록에 저장한다', async () => {
  const h = '10.61.8.9'; const k = addI('HOLDT', h, { serviceTag: 'REGOLD' }); inv('HOLDT', 'BOXREAL'); const op = await run('hold-t', [k], { during: () => hold('HOLDT', { idrac: k }) });
  assert.equal((await one(op, k)).state, 'changed'); assert.equal(HOLD.heldEntries('idrac').find((e) => e.id === 'HOLDT').password, fleet.get(h).root); assert.equal(await count(op), 0); await close(op); assert.equal(G.giveBack('HOLDT').ok, true); assert.equal(idracOf(k).password, fleet.get(h).root);
});

test('R74S-3 주소만으로 등록한 iDRAC 의 장비 교체 — 대상 목록 · 재검증 · 저장 계정 갱신이 함께 알아본다', async () => {
  const ip = '10.61.9.1'; const bulk = (pw) => assert.equal(IDR.bulkAddByIps({ ips: ip, username: 'root', password: pw, vcenterId: 'vcC' }).ok, true); bulk('OLD-1'); fleet.set(ip, { root: 'OLD-1' }); inv(ip, 'BULKA'); const k = `idrac:${ip}`;
  const op = await run('bulk', [k]); await close(op); assert.equal((await epOf(k)).u, 'bulka'); fleet.set(ip, { root: 'NEWBOX' }); bulk('NEWBOX'); inv(ip, 'BULKB');
  const rows = (await T.loadTargets('idrac')).rows; assert.equal(rows.find((r) => r.key === k).uuid, 'bulkb'); sent.length = 0; assert.match((await reverify(op)).err, /재검증할 서버가 없습니다/); assert.deepEqual(got(ip), []); assert.match((await one(op, k)).detail, /장비 번호\(서비스 태그나 VM 고유 번호\)가 다릅니다/);
  // 회차가 도는 사이 바뀐 장비 — 앞 장비의 새 비밀번호를 새 장비의 항목에 저장하지 않는다
  const op2 = await run('bulk2', [k], { candidates: ['NEWBOX'], during: () => { inv(ip, 'BULKC'); } }); assert.equal((await one(op2, k)).state, 'changed'); assert.equal(idracOf(k).password, 'NEWBOX'); assert.equal(await count(op2), 1); await close(op2);
});

test('R74L-4 저장하지 못한 서버를 다시 셀 때 화면을 막지 않는다 — 많아도 사이사이 양보한다', async () => {
  const d = await db(); const op = 'yield-op'; const N = 60; const cell = JSON.stringify([['root', [['idrac', '']]]]);
  d.tx(() => { for (let i = 0; i < N; i += 1) d.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, state, unsaved) VALUES (?, ?, ?, 'vcC', 'center', 'idrac', 'idrac', 'changed', ?)", op, `idrac:none${i}`, i, cell); });
  let turns = 0; let on = true; const spin = () => { turns += 1; if (on) setImmediate(spin); }; setImmediate(spin);
  // 시계를 부를 때마다 20ms 씩 넘긴다 — 한 대에 20ms 가 걸리는 셈이다(실제 시간으로 판정하면 CPU 에 따라 깨진다). 서버마다 양보를 물으면 그때마다 다른 일이 한 바퀴 돈다
  let clock = performance.now(); performance.now = () => { clock += 20; return clock; };
  try { await G.U.recheckUnsaved(d, op); } finally { on = false; delete performance.now; }
  assert.equal(d.get('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND unsaved IS NOT NULL', op).n, 0, '등록부에 없는 서버는 풀린 것이다'); assert.ok(turns >= N / 2, `${N}대를 보는 동안 이벤트 루프가 ${turns}번 돌았다`); if (process.env.SHOW) console.log('# 양보', turns); d.run('DELETE FROM op_targets WHERE op_id = ?', op);
});

test('R74S-2 등록부가 손상된 동안 — 저장은 실패로 남고 · 닫아도 저장하지 못한 서버가 사라지지 않는다(iDRAC · OS)', async () => {
  const { registryLoadError } = BM; assert.equal(typeof registryLoadError, 'function');
  const a = addI('C1', '10.61.10.1'); const F = path.join(tmp, 'idrac.json'); let keep; const op = await run('cor', [a], { during: () => move('C1', '10.61.10.9') }); assert.equal(await count(op), 1);
  keep = fs.readFileSync(F); fs.writeFileSync(F, keep.subarray(0, keep.length >> 1)); await R.closeOp(op, {}); assert.equal(await count(op), 1, '못 읽었으면 그대로 둔다'); const row = { key: a, channel: 'idrac', host: 'https://10.61.10.9', port: 0 };
  const r = await C.syncStored(row, 'root', 'N-1'); assert.deepEqual([r.updated, r.failed.map((x) => x.where)], [[], ['idrac']]); for (const f of fs.readdirSync(tmp)) if (f.startsWith('idrac.json.')) fs.rmSync(path.join(tmp, f)); fs.writeFileSync(F, keep); assert.equal(idracOf(a).host, 'https://10.61.10.9');
  // OS 등록부는 처음 한 번만 읽는다(이 프로세스의 캐시) — 손상된 채 시작한 포탈을 새 프로세스로 본다
  const cfg = path.join(tmp, 'cor-os'); fs.mkdirSync(cfg); fs.writeFileSync(path.join(cfg, 'bm-storage.json'), '{"servers":[{"id":"x1"'); const code = `const C = await import(${JSON.stringify(new URL(`${S}/pwrotate/credsync.js`, import.meta.url).href)}); const r = await C.syncStored({ key: 'bm:x1', channel: 'ssh', host: '10.61.10.2', port: 22 }, 'root', 'N-1'); console.log('OUT' + JSON.stringify([r.updated, r.failed.map((x) => [x.where, x.code])])); process.exit(0);`;
  const p = spawnSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', code], { env: { ...process.env, CONFIG_DIR: cfg }, encoding: 'utf8', timeout: 60_000 }); assert.deepEqual(JSON.parse(/OUT(.*)/.exec(p.stdout)?.[1] || 'null'), [[], [['bmstor', 'registry-unreadable']]], p.stderr.slice(0, 600));
  const src = fs.readFileSync(new URL(`${S}/pwrotate/credsync.js`, import.meta.url), 'utf8') + fs.readFileSync(new URL(`${S}/pwrotate/unsaved.js`, import.meta.url), 'utf8'); assert.doesNotMatch(src, /registryWriteRefusal/, '쓰기 거절은 손상을 말하지 않는다 — 읽기 오류로 본다');
});

test('R74L-3 · R74L-4 고친 뒤 재검증을 누르면 볼 서버가 없어도 대수를 다시 센다 · 저장하지 못한 서버가 많아도 등록부는 한 번만 읽는다', async () => {
  const a = addI('S1', '10.61.11.1'); const op = await run('stay', [a], { during: () => move('S1', '10.61.11.9') }); await close(op); assert.equal(await count(op), 1); IDR.updateServer('S1', { password: await cur(a) });
  assert.match((await reverify(op)).err, /재검증할 서버가 없습니다/); assert.equal(await count(op), 0); assert.doesNotMatch((await one(op, a)).detail, /갱신 안 함/);
  const keys = Array.from({ length: 30 }, (_, i) => addB(`m${i}`, `10.61.12.${i + 1}`)); const op2 = await run('many', keys, { pilotCount: 30, during: () => keys.forEach((k, i) => BM.saveBmServer({ ...osOf(k), host: `10.61.13.${i + 1}`, password: 'x', bindApproved: true })) });
  const n0 = await count(op2); assert.ok(n0 >= 4, String(n0)); const real = globalThis.structuredClone; let clones = 0; globalThis.structuredClone = (...x) => { clones += 1; return real(...x); }; try { await G.U.recheckUnsaved(await db(), op2); } finally { globalThis.structuredClone = real; } assert.ok(clones <= 2, `등록부 복사 ${clones}번(서버 ${n0}대)`); await close(op2);
});

test('R74S-4 OS 계정 등록부를 못 읽으면 물리 서버가 빠진 목록을 내지 않는다 — 회차도 만들지 않는다', async () => {
  const F = path.join(tmp, 'bm-storage.json'); const { spawnSync } = await import('node:child_process'); const dir = fs.mkdtempSync(path.join(tmp, 'os4-')); for (const f of ['vcenters.json', 'secrets-key', 'bm-storage.json']) if (fs.existsSync(path.join(tmp, f))) fs.copyFileSync(path.join(tmp, f), path.join(dir, f));
  const code = `const T = await import(${JSON.stringify(new URL(`${S}/pwrotate/targets.js`, import.meta.url).href)}); console.log(JSON.stringify(await T.loadTargets('os').then((r) => ({ n: r.rows.filter((x) => x.key.startsWith('bm:')).length }), (e) => ({ status: e.status, msg: e.message }))));`;
  const ask = () => JSON.parse(spawnSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', code], { env: { ...process.env, CONFIG_DIR: dir, DATA_SOURCE: 'live' }, encoding: 'utf8' }).stdout.trim().split('\n').at(-1));
  assert.ok(fs.existsSync(F)); assert.ok(ask().n > 0); fs.writeFileSync(path.join(dir, 'bm-storage.json'), '{"servers": [{'); const r = ask(); assert.equal(r.status, 503); assert.match(r.msg, /OS 계정 등록부를 읽지 못했습니다/);
});

test('데모 — 등록부에 없는 꾸민 대상을 막지 않는다', async () => {
  const d = await db(); const { setDataSource: set } = await import(`${S}/runtime-settings.js`); set('mock');
  try { const idx = await N.nowIndex(d); assert.equal(idx.at({ key: 'idrac:mock-1', channel: 'idrac', ref: '{}' }), null); } finally { set('live'); } const live = await N.nowIndex(d); assert.deepEqual(live.at({ key: 'idrac:mock-1', channel: 'idrac', ref: '{}' }), { why: 'gone' });
});

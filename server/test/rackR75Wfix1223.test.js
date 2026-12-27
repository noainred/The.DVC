// 랙 실장도 — 2026-12-23 75회차 W 축: 재검증의 끝맺음 · 회차 메모의 물려받기.
//   R75W-3(v3.92 부터): 엣지가 묶음을 가져가지 않으면 한 대도 보지 않은 자동 재검증이 '재검증했다' 로 적혔고 다음 틱도 다시 하지 않았다 — 못 본 서버를 본 것으로 적지 않고 그 서버만 다시 본다(하루까지).
//   R75W-4(v3.116 부터): 점검 · 검증이 남긴 엣지 메모가 다시 눌러 모두 통과한 뒤에도 단계를 시작할 때까지 남았다. 그 김에: 차단기 · 사람이 멈춘 회차에서 점검이 오류로 끝나면 다음 점검이 그 멈춤까지 풀었다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr75w', { edge: 'Edge-A' }); const { S, O, R, St, DB, store, fleet, sent, hook, targets, note, mk, wait, run, close, reverify, addI } = G;
const Q = await import(`${S}/pwrotate/edgeOps.js`); const W = await import(`${S}/agent/pwrotateWorker.js`);
/* 법인 엣지 — off 면 일감을 가져가지 않는다(꺼짐). 2분을 기다리는 대신 큐의 시한이 지난 것과 같은 답을 곧바로 준다. */
let off = false; let busy = false; let GONE = '법인 엣지(‘Edge-A’)가 요청을 가져가지 않았습니다';
const pump = setInterval(async () => {
  if (off) { for (const o of waiting) Q.cancelQueuedEdgeJobs(o, GONE); return; }
  if (busy) return; busy = true; try { for (const j of Q.takeEdgeJobs('Edge-A', { startAck: true })) if (Q.startEdgeJob(j.id, 'Edge-A').go) Q.completeEdgeJob(j.id, 'Edge-A', await W.runPwRotateJob(j, { receivedAt: Date.now(), _syncEdge: async () => null })); } finally { busy = false; }
}, 5);
const waiting = new Set(); after(() => { clearInterval(pump); G.done(); });
const DAY = 24 * 3_600_000; const row = async (op, k) => (await targets(op)).get(k); const got = (h) => sent.filter(([x]) => x === h).length; const op1 = async (id) => (await DB.pwDb()).get('SELECT * FROM ops WHERE id = ?', id);
const doneAt = async (id) => JSON.parse((await op1(id)).cfg).reverifiedAt; const due = async (id, ago = 1000) => { const db = await DB.pwDb(); db.run('UPDATE op_targets SET rev_at = NULL WHERE op_id = ?', id); db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifiedAt', NULL) WHERE id = ?", Date.now() - ago, id); };
const idle = async (id) => { for (let i = 0; i < 400 && R.isRunning(id); i += 1) await new Promise((r) => { setTimeout(r, 5); }); assert.equal(R.isRunning(id), false); };
/** 주기 한 번 — later = 앞에서 본 지 한 시간이 지났다. 콘솔에 남은 줄을 돌려준다. */
const tick = async (id, { later = false } = {}) => { if (later) R._resetRunnerForTest(); const said = []; const w = console.warn; console.warn = (...a) => said.push(a.join(' ')); waiting.add(id); sent.length = 0; try { await R.tick(); await idle(id); } finally { console.warn = w; waiting.delete(id); } return said.filter((x) => x.includes('재검증')); };

test('R75W-3 엣지가 재검증을 가져가지 않으면 끝난 것으로 적지 않는다 — 까닭을 남기고, 나중에 못 본 서버만 다시 본다', { timeout: 60_000 }, async () => {
  const [c, e1, e2] = [addI('RC1', '10.81.1.1'), addI('RE1', '10.81.1.2', { vcenterId: 'vcE' }), addI('RE2', '10.81.1.3', { vcenterId: 'vcE' })];
  const op = await run('rev-1', [c, e1, e2]); assert.deepEqual(await Promise.all([c, e1, e2].map(async (k) => (await row(op, k)).state)), ['changed', 'changed', 'changed']); await close(op); await due(op); off = true;
  const said = await tick(op); assert.equal(await doneAt(op), null, '한 대도 못 봤는데 끝난 것으로 적었다'); assert.deepEqual(['10.81.1.1', '10.81.1.2', '10.81.1.3'].map(got), [1, 0, 0]);
  assert.match((await row(op, c)).detail, /^재검증 통과/); for (const k of [e1, e2]) assert.match((await row(op, k)).detail, /^재검증 못 함 — 법인 엣지\(‘Edge-A’\)가 요청을 가져가지 않았습니다 — 서버에는 아무것도 보내지 않았습니다\.\(자동으로 다시 봅니다\)( · 저장 계정 갱신.*)?$/);
  assert.equal(said.length, 1); assert.match(said[0], /재검증하지 못한 서버 2대 — 자동으로 다시 봅니다/); assert.equal((await op1(op)).status, 'done');
  assert.deepEqual(await tick(op), []); assert.equal(sent.length, 0, '조금 전에 본 회차는 곧바로 다시 하지 않는다(묶음 하나를 2분 기다린다)');
  await tick(op, { later: true }); assert.equal(await doneAt(op), null); assert.equal((await row(op, e1)).detail.split('재검증').length, 2, '메모가 쌓이지 않는다'); assert.equal(got('10.81.1.1'), 0, '이미 본 서버는 다시 보지 않는다');
  off = false; await tick(op, { later: true }); assert.ok(await doneAt(op)); assert.deepEqual(['10.81.1.1', '10.81.1.2', '10.81.1.3'].map(got), [0, 1, 1]); for (const k of [c, e1, e2]) assert.match((await row(op, k)).detail, /^재검증 통과/);
  await tick(op, { later: true }); assert.equal(sent.length, 0);
});

test('R75W-3 기다림의 끝 — 하루가 지났거나 사람이 멈췄으면 까닭을 남기고 끝낸다 · 못 본 서버가 남은 회차가 다른 회차를 막지 않는다', { timeout: 60_000 }, async () => {
  const e = addI('RE3', '10.81.2.1', { vcenterId: 'vcE' }); const op = await run('rev-2', [e]); await close(op); const c = addI('RC3', '10.81.2.2'); const next = await run('rev-3', [c]); await close(next); await due(op); await due(next); off = true;
  await tick(op, { later: true }); assert.equal(await doneAt(next), null); await tick(next); assert.ok(await doneAt(next), '앞 회차가 엣지를 기다리는 동안에도 다음 회차를 본다'); assert.equal(await doneAt(op), null);
  await due(op, DAY + 60_000); const said = await tick(op, { later: true }); assert.ok(await doneAt(op)); assert.match((await row(op, e)).detail, /^재검증 못 함 — .*아무것도 보내지 않았습니다\.( · |$)/); assert.doesNotMatch((await row(op, e)).detail, /자동으로/); assert.doesNotMatch(said.join(), /자동으로/); assert.equal(said.length, 1);
  await due(op); R._resetRunnerForTest(); await R.tick(); R.stopOp(op); await idle(op); assert.ok(await doneAt(op), '사람이 멈춘 재검증을 저절로 다시 하지 않는다'); assert.match((await row(op, e)).detail, /^재검증 못 함 — 사람이 멈췄습니다( · |$)/); off = false;
});

test('R75W-3 사람이 누른 재검증 — 못 본 서버가 있으면 자동 재검증은 그대로 남는다 · 다 봤으면 남지 않는다', { timeout: 60_000 }, async () => {
  const e = addI('RE4', '10.81.3.1', { vcenterId: 'vcE' }); const c = addI('RC4', '10.81.3.2'); const op = await run('rev-4', [c, e]); await close(op); assert.equal(await doneAt(op), null); off = true; waiting.add(op); await reverify(op); waiting.delete(op); assert.equal(await doneAt(op), null);
  assert.doesNotMatch((await row(op, e)).detail, /자동으로/); off = false; const some = await R.startVerify(op, { re: true, keys: [c] }); await some.done; assert.equal(await doneAt(op), null, '몇 대만 고른 재검증은 회차의 재검증이 아니다'); await reverify(op); assert.ok(await doneAt(op));
  // 누른 사람이 멈췄다 — 멈춘 것을 저절로 다시 시작하지 않는다(까닭은 남는다)
  await due(op); off = true; const m = await R.startVerify(op, { re: true }); R.stopOp(op); await m.done; off = false; assert.ok(await doneAt(op)); assert.match((await row(op, e)).detail, /^재검증 못 함 — 사람이 멈췄습니다/);
});

test('R75W-3 닿지 못한 서버는 다시 보고, 닿았는데 판정하지 못한 서버는 되풀이하지 않는다 — 어느 쪽이든 통과로 적지 않는다', { timeout: 60_000 }, async () => {
  const a = addI('RC5', '10.81.4.1'); const b = addI('RC6', '10.81.4.2'); const op = await run('rev-5', [a, b]); await close(op); await due(op); const all = async () => [(await row(op, a)).detail.split(' · ')[0], (await row(op, b)).detail.split(' · ')[0], !!(await doneAt(op))];
  hook.login = (h) => (h === '10.81.4.1' ? 'unreachable' : h === '10.81.4.2' ? 'lockout' : null); await tick(op, { later: true }); assert.deepEqual(await all(), ['재검증 못 함 — 서버에 닿지 못했거나 비밀번호를 보내기 전에 멈췄습니다(닿는데도 그러면 로그인 방식/vCenter 계정/인증서 승인을 확인하세요)', '재검증 못 함 — 서버가 로그인을 막고 있습니다(계정 잠금이나 시도 제한 — 풀린 뒤 다시 누르세요)', false]); assert.deepEqual([(await row(op, a)).state, (await row(op, b)).state], ['changed', 'changed']);
  hook.login = null; await tick(op, { later: true }); assert.deepEqual([got('10.81.4.1'), got('10.81.4.2')], [1, 0]); const r = await all(); assert.match(r[0], /^재검증 통과/); assert.equal(r[2], true);
});

test('R75W-3 시한이 지난 서버 · 경유 값이 막혀 넣지 않은 계정도 못 본 것이다 — 다시 본다', { timeout: 60_000 }, async () => {
  const c = addI('RC7', '10.81.6.1'); const o = G.addB('rv8', '10.81.6.2', { username: 'admin' }); fleet.set('10.81.6.2', { root: 'OLD-1', admin: 'OLD-1' }); const op = await run('rev-7', [c]); const op2 = await run('rev-8', [o], { accounts: { linuxLogin: ['admin'], root: true } }); for (const x of [op, op2]) await close(x);
  await due(op); await due(op2);
  assert.equal((await row(op2, o)).state, 'changed', JSON.stringify(await row(op2, o))); (await DB.pwDb()).run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,?,?,'reject','seed')", Date.now(), o, 'admin', await G.L.fingerprint(fleet.get('10.81.6.2').admin));
  hook.login = (h) => (h === '10.81.6.1' ? 'timeout' : null); await tick(op, { later: true }); await tick(op2); hook.login = null; assert.deepEqual([await doneAt(op), await doneAt(op2)], [null, null]); assert.match((await row(op, c)).detail, /^재검증 못 함 — 서버가 답하지 않았습니다 — 값이 전달됐을 수 있습니다( · |$)/); assert.match((await row(op2, o)).detail, /^재검증 못 함 — 원장의 값이 맞는지/);
  await tick(op, { later: true }); await tick(op2); assert.deepEqual([!!(await doneAt(op)), !!(await doneAt(op2))], [true, true]); assert.match((await row(op2, o)).detail, /^재검증 통과/);
});

test('R75W-3 되풀이해 기다리는 동안 콘솔에는 한 번만 말한다 · 까닭의 글이 메모의 칸을 가르지 않는다 · 도는 중 오류로 끝난 재검증은 끝난 것이 아니다', { timeout: 60_000 }, async () => {
  const e = addI('RE9', '10.81.9.1', { vcenterId: 'vcE' }); const op = await run('rev-9', [e]); await close(op); await due(op); off = true; const real = Date.now; const saved = GONE; GONE = '앞 까닭 · 뒤 까닭'; const said = [];
  try { for (const h of [0, 2, 4]) { Date.now = () => real() + h * 3_600_000; said.push((await tick(op)).length); } } finally { Date.now = real; GONE = saved; off = false; } assert.deepEqual(said, [1, 0, 0], '세 번 봤고 한 번만 말한다');
  assert.match((await row(op, e)).detail, /^재검증 못 함 — 앞 까닭\/뒤 까닭 — 서버에는 아무것도 보내지 않았습니다\.\(자동으로 다시 봅니다\)( · 저장 계정 갱신.*)?$/);
  const T = await import(`${S}/pwrotate/targets.js`); for (const at of [3, 4]) {   // 3 = 자리를 다시 놓을 때 · 4 = 묶음을 보내기 직전(실행이 멈춤 표지까지 세운다)
    let n = 0; R._setTargetsForTest(async () => { n += 1; if (n >= at) throw new Error('시험'); return T.loadTargets('idrac'); }); try { await tick(op, { later: true }); } finally { R._setTargetsForTest(null); }
    assert.equal(n, at, '도는 중에 던졌다'); assert.equal(await doneAt(op), null, String(at)); assert.equal(got('10.81.9.1'), 0);
  }
  await tick(op, { later: true }); assert.ok(await doneAt(op)); assert.match((await row(op, e)).detail, /^재검증 통과/);
});

test('R75W-3 재검증이 도는 사이 바뀐 서버 — 주소가 바뀌었으면 그 까닭으로 끝나고, 맡은 곳을 정할 수 없으면 나중에 다시 본다', { timeout: 60_000 }, async () => {
  const INVC = await import(`${S}/central/inventory.js`); const set = St.loadSettings(); St.saveSettings({ ...set, batchSize: 1, concurrency: 1 });
  try {
    for (const [n, mid, why, end] of [[7, () => G.IDR.updateServer('RV7b', { host: 'https://10.81.7.99', password: 'OLD-1' }), /^재검증 안 함 — 회차를 만든 뒤 서버의 접속 주소가 바뀌었습니다/, true], [8, () => { G.IDR.updateServer('RV8b', { vcenterId: 'vcE' }); INVC.setInventory('vcE', { hosts: [], vms: [] }, 'Edge-Z', Date.now()); }, /^재검증 안 함 — 이 서버를 맡은 곳/, false]]) {
      const ks = ['a', 'b'].map((x, i) => addI(`RV${n}${x}`, `10.81.${n}.${i + 1}`)); const op = await run(`rev-m${n}`, ks); await close(op); await due(op); let once = true; hook.login = () => { if (once) { once = false; mid(); } return null; };
      await tick(op, { later: true }); hook.login = null; assert.deepEqual([got(`10.81.${n}.1`), got(`10.81.${n}.2`)], [1, 0]); assert.match((await row(op, ks[1])).detail, why); assert.equal(!!(await doneAt(op)), end, String(n)); INVC.dropInventory('vcE'); await tick(op, { later: true }); assert.equal(!!(await doneAt(op)), true);
    }
  } finally { St.saveSettings(set); INVC.dropInventory('vcE'); }
});

test('R75W-3 vCenter 하나를 못 읽어도 나머지 호스트는 지금 재검증한다', { timeout: 60_000 }, async () => {
  const base = store.snapshot; const [H7, H8] = [['vcC', 7], ['vcD', 8]].map(([vc, n]) => ({ id: `${vc}:host-${n}`, name: `e-${vc}`, vcenterId: vc, mgmtIp: `10.81.5.${n}`, serviceTag: `TAG${vc}` })); const ks = [H7, H8].map((h) => `esxi:${h.id}`);
  St.saveSettings({ ...St.loadSettings(), concurrency: 1 }); store.snapshot = { ...base, hosts: [H7, H8] }; for (const h of [H7, H8]) fleet.set(h.mgmtIp, { root: 'OLD-1' });   // 가짜 vCenter 는 한 번에 한 호스트만 기억한다
  const op = await run('rev-6', ks, { kind: 'esxi' }); assert.deepEqual(await Promise.all(ks.map(async (k) => (await row(op, k)).state)), ['changed', 'changed']); await close(op); await due(op);
  store.snapshot = { ...base, hosts: [H7], vcenters: base.vcenters.map((v) => (v.id === 'vcD' ? { ...v, status: 'pending' } : v)) }; await tick(op, { later: true });
  assert.deepEqual([got('10.81.5.7'), got('10.81.5.8'), await doneAt(op)], [1, 0, null]); assert.match((await row(op, ks[1])).detail, /재검증 안 함 — 이 호스트의 vCenter 를 지금 읽지 못해/);
  store.snapshot = { ...base, hosts: [H7, H8] }; await tick(op, { later: true }); assert.deepEqual([got('10.81.5.7'), got('10.81.5.8'), !!(await doneAt(op))], [0, 1, true]); store.snapshot = base;
});

test('R75W-4 앞 점검이 남긴 글은 다음 점검이 거둔다 — 변경 실행이 남긴 글과 멈춤은 그대로다', { timeout: 60_000 }, async () => {
  const e = addI('NE1', '10.82.1.1', { vcenterId: 'vcE' }); const c = addI('NC1', '10.82.1.2'); const op = (await mk('note-1', [c, e])).id; const pre = async () => { waiting.add(op); await wait(R.startPrecheck(op, { all: true })); waiting.delete(op); return note(op); };
  off = true; assert.match(await pre(), /요청을 가져가지 않았습니다/); assert.equal((await pre()).split('가져가지').length, 2); off = false; assert.equal(await pre(), '', '다 통과했는데 앞 점검의 글이 남았다'); assert.equal((await op1(op)).status, 'idle');
  assert.equal('readNote' in JSON.parse(JSON.stringify((await O.opView(op)).cfg)), false);
  // 사람이 단계를 멈췄다 → 그 위의 점검이 오류로 끝나도, 다음 점검이 그 멈춤과 글을 풀지 않는다
  assert.equal((await R.makePlan(op, {}, { by: 'alice' })).ok, true); hook.change = async () => { hook.change = null; R.stopOp(op); return true; }; await wait(R.startWave(op, { by: 'alice', ackAttention: true })); const said = await note(op); assert.match(said, /^사람이 멈췄습니다/); assert.equal((await op1(op)).status, 'paused');
  const sentAgain = async () => (await DB.pwDb()).run("UPDATE op_targets SET state = 'sent' WHERE op_id = ? AND key = ?", op, c); const w = console.warn; console.warn = () => {};
  const broken = async () => { await sentAgain(); R._setTargetsForTest(async () => { throw new Error('시험'); }); try { await wait(R.startVerify(op)); } finally { R._setTargetsForTest(null); } }; const now = async () => [(await op1(op)).status, await note(op)];
  try { await broken(); } finally { console.warn = w; } assert.deepEqual(await now(), ['paused', `${said} · 실행 중 오류로 멈췄습니다 — 내부 오류`]); await sentAgain(); await wait(R.startVerify(op)); assert.deepEqual(await now(), ['paused', said]);
  // 점검이 스스로 멈춘 회차는 다시 통과하면 풀린다 · 포탈을 다시 켜 왜 멈췄는지 모르면 멈춤도 글도 둔다(까닭 없는 멈춤이 되지 않게)
  const solo = (await mk('note-3', [addI('NC3', '10.82.1.4')])).id; const check = async (bad) => { console.warn = () => {}; if (bad) R._setTargetsForTest(async () => { throw new Error('시험'); }); try { await wait(R.startPrecheck(solo, { all: true })); } finally { R._setTargetsForTest(null); console.warn = w; } return [(await op1(solo)).status, await note(solo)]; };
  const bad = ['paused', '실행 중 오류로 멈췄습니다 — 내부 오류']; assert.deepEqual(await check(true), bad); assert.deepEqual(await check(false), ['idle', '']); assert.deepEqual(await check(true), bad); R._resetRunnerForTest(); assert.deepEqual(await check(false), bad);
});

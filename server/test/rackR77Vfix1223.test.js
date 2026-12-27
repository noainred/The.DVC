/**
 * 랙 실장도 77회차 W 축 ② — **닫은 회차를 검증하고 정리하기**(R77W-1 을 고친 것을 커밋 전에 반증한 결과). 닫은 회차도 결과를 모르는 서버를 잡고 있으므로, 거기서 검증이 실제로 되고 · 안 되면 까닭이 남고 · 되면 다시 막지 않아야 한다.
 *  장비 교체는 앞 장비의 새 비밀번호를 새 장비로 보내지 않는 것, 잡고 있는 회차의 이름은 사람이 찾을 수 있는 것까지 본다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77v', { edge: 'Edge-A' }); const { S, O, R, L, DB, IDR, HOLD, fleet, sent, hook, targets, note, mk, wait, run, close, reverify, addI, addB } = G;
const V = await import(`${S}/idrac/invCache.js`); const N = await import(`${S}/pwrotate/nowAt.js`); const Q = await import(`${S}/pwrotate/edgeOps.js`); const W = await import(`${S}/agent/pwrotateWorker.js`); const db = await DB.pwDb();
let on = true; let busy = false; const pump = setInterval(async () => { if (busy || !on) return; busy = true; try { for (const j of Q.takeEdgeJobs('Edge-A', { startAck: true })) { if (!Q.startEdgeJob(j.id, 'Edge-A').go) continue; Q.completeEdgeJob(j.id, 'Edge-A', await W.runPwRotateJob(j, { receivedAt: Date.now(), _syncEdge: async () => null })); } } finally { busy = false; } }, 5);
const realTimeout = globalThis.setTimeout; const real = Date.now; const quiet = console.warn; const said = [];
after(() => { globalThis.setTimeout = realTimeout; Date.now = real; console.warn = quiet; clearInterval(pump); G.done(); });
const row = async (op, k) => (await targets(op)).get(k); const cands = (op) => db.all('SELECT idx FROM op_cands WHERE op_id = ?', op).length; const go = (f) => wait(f().catch((e) => ({ err: `${e.status} ${e.message}` })));
const inv = (id, tag) => V.setInventory(id, { system: { serviceTag: tag }, collectedAt: Date.now() }, { mark: V.staleMarkOf(id), at: [IDR.loadRegistry().find((x) => x.id === id)?.host || ''] });
/** 새 비밀번호를 보냈는데 답이 없는 회차(장비는 바뀌었다). kind = 답하지 않는 까닭. */
const lost = async (name, ks, o = {}, only = null) => { const news = new Set(); hook.change = async (_h, a, v) => { if (!only || a === only) news.add(v); const was = hook.login; void was; return true; }; hook.login = (_h, _a, p) => (news.has(p) ? 'unreachable' : null); const id = await run(name, ks, o); hook.change = null; hook.login = null; return id; };

test('R77W-1 장비 번호를 모른 채 끝난 새 등록 — 원장이 아는 번호가 있으면 그 사이 바뀐 장비로 새 비밀번호를 보내지 않는다(주기 정리가 새 장비의 번호로 채우지도 않는다)', { timeout: 60_000 }, async () => {
  for (const [i, tick] of [[1, false], [2, true]]) {
    const ip = `10.95.1.${i}`; const id = `NT${i}`; const k = addI(id, ip); inv(id, `TAGNT${i}A`); const op1 = await run(`앞-${i}`, [k]); await close(op1); const p1 = fleet.get(ip).root;
    assert.ok(IDR.removeServer(id).ok); assert.ok(IDR.addServer({ id, name: id, host: `https://${ip}`, username: 'root', password: p1, vcenterId: 'vcC' }).ok); const op2 = await lost(`뒤-${i}`, [k], { candidates: [p1] }); await close(op2); const p2 = fleet.get(ip).root; await R.tick();
    fleet.set(ip, { root: 'FACTORY' }); assert.ok(IDR.updateServer(id, { password: 'FACTORY' }).ok); inv(id, `TAGNT${i}B`); if (tick) await R.tick();
    sent.length = 0; await go(() => R.startVerify(op2, {})); assert.deepEqual(sent.filter(([h]) => h === ip), [], `${tick ? '주기 뒤' : '바로'} — 앞 장비의 비밀번호를 보냈다(${p2.length})`); const t = await row(op2, k); assert.equal(t.state, 'verify-pending'); assert.match(t.detail, /^검증 안 함 — 회차를 만들 때와 장비 번호.*‘미변경으로…’ 로 정리한 뒤 새 회차에서 하세요/);
  }
});

test('닫은 회차의 검증 — root 로 바로 들어갈 수 없는 서버도 점검 때 맞은 로그인 값으로 들어가 확인한다 · 그 값은 정리될 때까지만 남는다', { timeout: 60_000 }, async () => {
  const direct = () => (/validate/.test(new Error().stack) ? 'reject' : null); let n = 0;
  for (const [login, dom] of [['admin', false], ['corpadm', true]]) for (const how of ['검증', '미변경']) {
    n += 1; const ip = `10.95.2.${n}`; const k = addB(`VIA${n}`, ip); fleet.set(ip, { [login]: 'OLD-1', root: 'OLD-1' }); hook.domain = dom ? login : ''; const news = new Set(); let mute = false;
    hook.login = (_h, a, p) => (mute && news.has(p) ? 'unreachable' : a === 'root' ? direct() : null); hook.change = async (_h, _a, v) => { news.add(v); mute = true; return true; };
    const op = await run(`경유-${n}`, [k], { candidates: ['WRONG-1', 'OLD-1'], accounts: { linuxLogin: [login], root: true, loginSelf: dom } }); hook.change = null; mute = false; assert.equal((await row(op, k)).state, 'verify-pending'); assert.equal(cands(op), 2);
    const pre = (await O.opView(op)); void pre; const p = await O.closePreview(op); assert.deepEqual([p.candidates, p.keptCandidates], [1, 1], '지울 후보와 남길 후보'); await R.closeOp(op, {}); assert.equal(cands(op), 1, '로그인에 쓴 값까지 지웠다'); assert.equal((await O.opView(op)).holds, 1);
    if (how === '검증') { sent.length = 0; const r = await go(() => R.startVerify(op, {})); assert.equal(r.started, 1, r.err); assert.equal((await row(op, k)).state, 'changed', (await row(op, k)).detail); } else assert.equal((await R.resolveUnchanged(op, k)).ok, true);
    assert.equal(cands(op), 0, `${how} 뒤에도 로그인 값이 남았다`); assert.equal((await O.opView(op)).holds, 0); hook.login = null; hook.domain = '';
  }
});

test('닫은 회차의 검증 — 사람이 로그인 계정을 따로 바꿔 남겨 둔 값이 거부됐으면, 그 자리에서 그 계정을 거치지 않고 확인한다(열린 회차는 넣지 않고 기다린다)', { timeout: 60_000 }, async () => {
  for (const [n, closed] of [[1, true], [2, false]]) {
    const ip = `10.95.8.${n}`; const k = addB(`HV${n}`, ip); fleet.set(ip, { admin: 'OLD-1', root: 'OLD-1' }); const op = await lost(`손-${n}`, [k], { accounts: { linuxLogin: ['admin'], root: true, loginSelf: false } }, 'root'); if (closed) await R.closeOp(op, {}); fleet.get(ip).admin = 'HAND-3';
    sent.length = 0; await go(() => R.startVerify(op, {})); const t = await row(op, k); if (closed) { assert.deepEqual([t.state, sent.map(([, a]) => a)], ['changed', ['admin', 'root']], t.detail); continue; } assert.deepEqual([t.state, sent.map(([, a]) => a)], ['verify-pending', ['admin']]); assert.match(t.detail, /로그인 계정\(admin\)의 비밀번호가 거부되어 나머지 계정을 보지 못했습니다\(서버에서 그 계정을 사전 점검에서 들어간 비밀번호로 맞추고 60분 뒤 다시 검증하세요\. 바뀌지 않은 서버면 ‘미변경으로…’ 로 정리하세요\)$/);
    sent.length = 0; await go(() => R.startVerify(op, {})); const u = await row(op, k); { assert.deepEqual([u.state, u.reason, sent.length], ['verify-pending', 'via-rejected', 0]); await R.closeOp(op, {}); }
  }
});

test('다른 회차가 잡은 서버를 찾는 비용 — 뺀 서버를 고른 ‘다시 대기로’ 만 열린 회차의 대상을 훑고, 원장은 색인으로 찾는다', { timeout: 60_000 }, async () => {
  const k = addB('CST1', '10.95.9.1'); const op = (await mk('비용-1', [k])).id; db.run("UPDATE op_targets SET state = 'unreachable', reason = 'unreachable' WHERE op_id = ?", op);
  const all = db.all; const asked = []; db.all = (q, ...a) => { asked.push(q); return all.call(db, q, ...a); };
  try { assert.equal((await R.retryTargets(op, [k])).reset, 1); assert.equal(asked.filter((q) => /JOIN ops/.test(q)).length, 0, '훑었다'); asked.length = 0; L.heldElsewhere(db, op); L.holdsOf(db, op); } finally { db.all = all; }
  assert.equal(asked.length, 2); for (const q of asked) assert.match(db.all(`EXPLAIN QUERY PLAN ${q}`, op).map((r) => r.detail).join(' '), /idx_ledger_held/, q.slice(0, 60)); await R.closeOp(op, {});
});

test('닫은 회차의 검증 — 아직 보내지 않은 계정이 있으면 ‘변경 · 검증됨’ 이 아니라 일부 남음이다(열린 회차와 같다) · 같은 작전의 새 회차가 나머지를 이어 한다', { timeout: 60_000 }, async () => {
  let n = 0; for (const closed of [false, true]) {
    n += 1; const ip = `10.95.3.${n}`; const k = addB(`PT${n}`, ip); fleet.set(ip, { admin: 'OLD-1', root: 'OLD-1' }); const o = { accounts: { linuxLogin: ['admin'], root: true, loginSelf: true } }; const op = await lost(`부분-${n}`, [k], o, 'root'); assert.equal(fleet.get(ip).admin, 'OLD-1');
    if (closed) await R.closeOp(op, {}); await go(() => R.startVerify(op, {})); const t = await row(op, k); assert.deepEqual([t.state, t.reason], ['failed', 'partial-left'], '로그인 계정은 바꾸지 않았는데 끝났다고 했다'); if (!closed) await R.closeOp(op, {});
    const b = (await mk(`부분-${n}`, [k], o)).id; assert.equal((await row(b, k)).state, 'pending', '남은 계정을 이어 바꿀 수 없다'); await R.closeOp(b, {});
  }
});

test('닫은 회차의 검증 — 보내지 못한 까닭은 회차 메모가 아니라 그 서버의 메모에 남는다: 엣지 꺼짐 · 등록부 못 읽음 · 봉인된 새 값 · 사람이 멈춤', { timeout: 60_000 }, async () => {
  console.warn = (...x) => said.push(x.join(' ')); const k = addI('EC1', '10.95.4.1', { vcenterId: 'vcE', serviceTag: 'TAGEC01' }); const op = await lost('엣지', [k]); await R.closeOp(op, {}); db.run("UPDATE ops SET note = '' WHERE id = ?", op); const why = async () => { const t = await row(op, k); assert.equal(t.state, 'verify-pending'); assert.equal(await note(op), '', '닫은 회차의 메모를 고쳤다'); return t.detail; };
  on = false; globalThis.setTimeout = (f, ms, ...a) => realTimeout(f, ms >= 100_000 ? 200 : ms, ...a); try { sent.length = 0; assert.equal((await go(() => R.startVerify(op, {}))).started, 1); } finally { globalThis.setTimeout = realTimeout; on = true; } assert.match(await why(), /^검증 안 함 — 법인 엣지\(‘Edge-A’\)가 120초 안에 요청을 가져가지 않았습니다/); assert.equal(sent.length, 0);
  const F = path.join(G.tmp, 'idrac.json'); const was = fs.readFileSync(F); fs.writeFileSync(F, '{깨짐'); try { await go(() => R.startVerify(op, {})); } finally { fs.writeFileSync(F, was); IDR.loadRegistry(); } assert.match(await why(), /^검증 안 함 — iDRAC 등록부\(idrac\.json\)를 읽지 못해/);
  const plan = db.get('SELECT plan FROM ledger WHERE key = ?', k).plan; db.run("UPDATE ledger SET plan = 'enc:v1:broken' WHERE key = ?", k); try { sent.length = 0; await go(() => R.startVerify(op, {})); } finally { db.run('UPDATE ledger SET plan = ? WHERE key = ?', plan, k); } assert.match(await why(), /^검증 안 함 — .*(열지 못|암호화)/); assert.equal(sent.length, 0);
  const two = [addI('EC2', '10.95.4.2'), addI('EC3', '10.95.4.3')]; const op2 = await lost('멈춤', two); await R.closeOp(op2, {}); db.run("UPDATE ops SET cfg = json_set(cfg, '$.settings.batchSize', 1) WHERE id = ?", op2);   // 묶음마다 한 대 — 첫 서버를 보는 사이 멈춘다
  hook.login = async () => { R.stopOp(op2); return 'unreachable'; }; await go(() => R.startVerify(op2, {})); hook.login = null; const left = await Promise.all(two.map((x) => row(op2, x))); assert.equal(left.filter((t) => /^검증 안 함 — 사람이 멈췄습니다/.test(t.detail || '')).length, 1, JSON.stringify(left.map((t) => t.detail))); console.warn = quiet;
  // 닿으면 이어서 확인되고 까닭은 지워진다
  await go(() => R.startVerify(op, {})); assert.equal((await row(op, k)).state, 'changed', (await row(op, k)).detail); assert.doesNotMatch((await row(op, k)).detail || '', /검증 안 함/);
});

test('잡고 있는 회차의 이름 — 글자 그대로($ 가 들어도) · 작전 이름이 같으면 만든 때로 가른다 · 같은 이름은 한 번', { timeout: 60_000 }, async () => {
  let n = 0; for (const name of ['US$ 전환', "환율$'점검", '비용 $$ 점검', '환율$&표', '$<a>b']) { n += 1; const k = addI(`NM${n}`, `10.95.5.${n}`); await close(await lost(name, [k])); const b = (await mk('이름-새', [k])).id; await wait(R.startPrecheck(b)); const d = (await row(b, k)).detail; assert.ok(d.includes(`다른 회차(‘${name}’)`), d); }
  const ks = [1, 2].map((i) => addI(`TW${i}`, `10.95.5.2${i}`)); const ops = []; for (const k of ks) { ops.push(await lost('같은 작전', [k])); await close(ops.at(-1)); } const b = (await mk('같은 작전', ks)).id; await wait(R.startPrecheck(b)); assert.match((await row(b, ks[0])).detail, /다른 회차\(‘같은 작전 \(\d\d-\d\d \d\d:\d\d\)’\)/, '자기 회차와 이름이 같은 닫은 회차를 가를 수 없다');
  const e = await R.makePlan(b, {}, { by: 'a' }).then(() => '', (x) => x.message); assert.match(e, /2대는 다른 회차/); const v = (await O.opView(b)).held; assert.equal(v.servers, 2); assert.equal(v.ops, 2); assert.equal(new Set(v.by).size, v.by.length, '같은 이름을 두 번 말한다');
  assert.equal(L.opNames(db, [ops[0], ops[0]]).length, 1);
});

test('닫은 회차가 잡고 있는 대수 — 되돌린 서버 · 재검증에서 거부된 서버는 다른 회차가 바꿀 수 있으므로 세지 않는다', { timeout: 60_000 }, async () => {
  const a = addI('HD1', '10.95.6.1'); const op = await run('잡음-1', [a]); await close(op); fleet.set('10.95.6.1', { root: 'HAND-1' }); await reverify(op); assert.equal((await row(op, a)).state, 'check'); assert.equal((await O.opView(op)).holds, 0); assert.equal((await O.opView(op)).summary.by.check, 1);
  const c = addI('HD2', '10.95.6.2'); const op2 = await lost('잡음-2', [c]); assert.equal((await O.opView(op2)).holds, 0, '열린 회차는 세지 않는다'); await close(op2); assert.equal((await O.opView(op2)).holds, 1);
});

test('닫은 회차에서 결과를 아는 서버의 기록은 고치지 않는다 — 장비 번호를 새로 알게 돼도 결과를 모르는 서버만 채운다', { timeout: 60_000 }, async () => {
  const [a, b] = [addI('CK1', '10.95.7.1'), addI('CK2', '10.95.7.2')]; const op = await lost('채움', [a, b]); await close(op); await go(() => R.startVerify(op, { keys: [a] })); assert.deepEqual([(await row(op, a)).state, (await row(op, b)).state], ['changed', 'verify-pending']);
  const ref = (k) => JSON.parse(db.get('SELECT ref FROM op_targets WHERE op_id = ? AND key = ?', op, k).ref).uuid || ''; assert.deepEqual([ref(a), ref(b)], ['', '']); inv('CK1', 'TAGCK01'); inv('CK2', 'TAGCK02'); await N.learnDevices(db, await N.nowIndex(db)); assert.deepEqual([ref(a), ref(b)], ['', 'tagck02']);
});

test('보관한 iDRAC 의 말 — 보관할 때 읽은 태그와 그때를 그대로 안다 · 그 칸이 없는 옛 보관은 등록부와 다르면 읽은 것으로 본다', { timeout: 60_000 }, async () => {
  const k = addI('OH1', '10.95.8.1', { serviceTag: 'TAGOH1A' }); inv('OH1', 'TAGOH1B'); const at = V.getInventory('OH1').collectedAt; G.hold('oh-1', { idrac: k }); const e = () => HOLD.heldEntries('idrac').find((x) => x.id === 'OH1'); assert.deepEqual(HOLD.heldClaim(e()), { tag: 'tagoh1b', read: true, at });
  const F = path.join(G.tmp, 'bm-onboard-hold.json'); const file = fs.existsSync(F) ? F : path.join(G.tmp, fs.readdirSync(G.tmp).find((f) => /hold/.test(f))); const was = fs.readFileSync(file, 'utf8'); const j = JSON.parse(was); for (const x of j.items) { delete x.tagRead; delete x.tagAt; } fs.writeFileSync(file, JSON.stringify(j)); HOLD._resetMoveHoldForTest();
  const c = HOLD.heldClaim(e()); assert.equal(c.tag, 'tagoh1b'); assert.equal(c.read, true); assert.ok(!c.at, '읽은 때를 모르는데 안다고 했다'); fs.writeFileSync(file, was); HOLD._resetMoveHoldForTest(); assert.equal(G.giveBack('oh-1').idrac, 1);
});

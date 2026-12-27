/**
 * 랙 실장도 77회차 — 커밋 전 점검(다섯 번째)에서 확정된 것(장비를 바꿔 끼운 서버).
 *  · 원장이 아는 번호를 빌려 견주는 규칙(`ledger.lentNumber`)이 재검증에서 빠져, 바꿔 끼운 장비로 앞 장비의 비밀번호가 갔다(24시간 뒤 자동 재검증 포함) · 다른 계정의 줄에서 번호를 빌려 새 값을 끝없이 확인하지 못했다
 *  · 그 견줌을 묶음을 만들 때만 했다 — 차례를 기다리거나 엣지 줄에 선 사이 등록을 고쳐도 새 비밀번호가 새 장비로 갔다(지금은 접속 직전 · 엣지가 가져갈 때 다시 본다)
 *  · 포탈의 시계가 앞서 있던 때 들은 말이, 시계를 바로잡은 뒤의 새 말과 고친 등록을 그만큼 막았다
 *  · 포탈을 다시 켠 직후의 첫 점검이 통째로 거절됐다 · 말하다가 멈춘 자리의 표지는 그 서버 것만, 그 서버에 들어갔을 때만 거둔다
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77a', { edge: 'Edge-A' }); const { S, R, DB, IDR, fleet, sent, hook, targets, mk, wait, run, close, addI } = G; const db = await DB.pwDb();
const V = await import(`${S}/idrac/invCache.js`); const Q = await import(`${S}/pwrotate/edgeOps.js`); const W = await import(`${S}/agent/pwrotateWorker.js`); const FL = await import(`${S}/central/fleet.js`); const DN = await import(`${S}/pwrotate/deviceNow.js`); const T = await import(`${S}/idrac/deviceTag.js`);
const real = Date.now; let off = 0; Date.now = () => real() + off; const M = 60_000; const HR = 60 * M; const { warn } = console; console.warn = () => {};
let on = true; let mute = false; let before = null; let busy = false;   // mute = 바꾸는 작업의 결과가 돌아오지 않는다 · before = 줄에 선 것을 엣지가 가져가기 직전에 할 일
const pump = setInterval(async () => {
  if (busy || !on) return; busy = true;
  try {
    if (before) { if (!Q.pendingView().some((x) => x.status === 'queued')) return; const f = before; before = null; await f(); }
    for (const j of Q.takeEdgeJobs('Edge-A', { startAck: true, asks: true })) { if (!Q.startEdgeJob(j.id, 'Edge-A').go) continue; const r = await W.runPwRotateJob(j, { receivedAt: Date.now(), _syncEdge: async () => null, _deviceGuard: async () => () => ({ why: '', tag: '' }) }); Q.completeEdgeJob(j.id, 'Edge-A', mute && j.kind === 'change' ? { ok: false, reason: 'x' } : r); }
  } finally { busy = false; }
}, 5);
after(() => { Date.now = real; console.warn = warn; clearInterval(pump); G.done(); });
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }); const idle = async () => { for (let w = 0; w < 500 && db.get("SELECT 1 AS x FROM ops WHERE status = 'running'"); w += 1) await sleep(2); await sleep(5); };
const row = async (op, k) => (await targets(op)).get(k); const col = (op, k, c) => JSON.parse(db.get(`SELECT ${c} AS v FROM op_targets WHERE op_id = ? AND key = ?`, op, k).v || '{}'); const led = (k, a = 'root') => JSON.parse(db.get('SELECT cur_ep FROM ledger WHERE key = ? AND account = ?', k, a)?.cur_ep || '{}').u || '';
const to = (ip) => sent.filter(([h]) => h === ip).length; const read = (id, tag) => V.setInventory(id, { system: { serviceTag: tag }, collectedAt: Date.now() }); const verify = (op, o = {}) => wait(R.startVerify(op, o).catch((e) => ({ err: `${e.status} ${e.message}` })));
const list = (rows) => FL.setEdgeFleet('Edge-A', rows, new Date(Date.now()).toISOString(), { verified: true }); const seenAtEdge = (id, ip, tag) => list([{ fleetId: id, name: id, serviceTag: tag, model: 'x', vcenterId: 'vcE', source: 'idrac', mgmtHost: ip, ...(tag ? { dev: { tag, read: true, age: 5 } } : {}) }]);
const readd = (id, ip, o = {}) => { IDR.removeServer(id); const r = IDR.addServer({ id, name: id, host: `https://${ip}`, username: 'root', password: 'NEW-BOX', vcenterId: 'vcC', serviceTag: '', ...o }); assert.ok(r.ok, r.reason); };
/** 바꾼 새 값은 장비에 들어갔는데 결과를 모르게 만든다. */
async function lostChange(op) { const mine = new Set(); hook.change = async (h, a, v) => { fleet.get(h)[a] = v; mine.add(v); return true; }; hook.login = async (h, a, p) => (mine.has(p) ? 'unreachable' : null); await wait(R.startWave(op, { by: 'a', ackAttention: true })); hook.change = null; hook.login = null; }

/* ── 재검증 ── */
test('재검증은 원장이 아는 장비 번호와 견준다 — 회차의 기록에 번호가 없던 서버를 바꿔 끼우고 등록을 고쳤으면, 새 장비가 말하든 말하지 않든 · 회차가 어느 값으로 들어갔든 앞 비밀번호를 보내지 않는다', { timeout: 60_000 }, async () => {
  let i = 0; for (const [cand, told, edge] of [[true, true, false], [true, false, false], [false, false, false], [true, false, true], [false, false, true]]) {
    i += 1; const id = `REV${i}`; const ip = `10.88.0.${i}`; const vc = edge ? 'vcE' : 'vcC'; const k = addI(id, ip, { vcenterId: vc });
    if (cand) { await close(await run(`${id}-0`, [k])); fleet.get(ip).root = 'FACTORY'; IDR.updateServer(id, { password: 'FACTORY' }); off += 2 * HR; }   // 사람이 장비의 비밀번호를 바꿨고, 회차는 후보로 들어갔다(원장의 값이 아니다)
    const op = await run(`${id}-1`, [k], cand ? { candidates: ['FACTORY'] } : {}); await close(op); assert.deepEqual([(await row(op, k)).state, col(op, k, 'combo').own, col(op, k, 'ref').uuid || ''], ['changed', cand ? false : undefined, ''], id);
    if (edge) seenAtEdge(id, ip, `${id}B`); else read(id, `${id}B`); off += 10 * M; await R.tick(); await idle(); assert.equal(led(k), `${id}B`.toLowerCase(), id);   // 수집이 장비를 읽어 원장이 번호를 알게 됐다
    fleet.set(ip, { root: 'NEW-BOX', tag: told ? `${id}C` : '' }); off += HR; IDR.updateServer(id, { serviceTag: `${id}C`, password: 'NEW-BOX' }); if (edge) list([]); off += M; sent.length = 0;
    for (const auto of [true, false]) { await verify(op, { re: true, auto }); await idle(); } const t = await row(op, k); assert.deepEqual([to(ip), t.state], [0, 'changed'], `${id} ${t.detail}`); assert.match(t.detail, /재검증 안 함 — .*장비 번호/, id);
  }
});

/* ── 원장의 번호는 로그인 계정의 줄에서만 ── */
test('계정마다 다른 때의 원장 — 이 회차가 들어간 계정의 번호만 견준다(예전에는 다른 계정의 옛 번호 때문에 새 값을 끝없이 확인하지 못했다)', { timeout: 60_000 }, async () => {
  const id = 'LRW1'; const ip = '10.88.1.1'; const k = addI(id, ip); fleet.get(ip).tag = `${id}A`; await close(await run('줄-0', [k])); off += 26 * HR;   // root@A
  fleet.set(ip, { svc: 'FACTORY', tag: '' }); readd(id, ip, { username: 'svc', password: 'FACTORY' }); off += M; await close(await run('줄-1', [k], { candidates: ['FACTORY'] })); off += HR; read(id, `${id}B`); off += 10 * M; await R.tick(); await idle(); off += 30 * 24 * HR;   // svc@B
  assert.deepEqual([led(k, 'root'), led(k, 'svc')], ['lrw1a', 'lrw1b']);
  readd(id, ip, { username: 'svc', password: fleet.get(ip).svc }); off += M; const op = (await mk('줄-2', [k], { candidates: ['NOPE'] })).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' }); await lostChange(op); assert.deepEqual([(await row(op, k)).state === 'changed', col(op, k, 'combo').a, col(op, k, 'combo').own], [false, 'svc', true]);
  off += 5 * M; IDR.updateServer(id, { password: fleet.get(ip).svc }); read(id, `${id}B`); off += 11 * M; await R.tick(); await idle(); await verify(op); const t = await row(op, k); assert.equal(t.state, 'changed', t.detail);
});

/* ── 묶음을 만든 뒤 ── */
/** 원장은 번호(B)를 알지만 새 회차의 기록에는 번호가 없는 서버들 — 등록을 지우고 같은 이름으로 다시 등록했다. */
async function prepare(name, ids, vc) {
  const ks = ids.map(([id, ip]) => addI(id, ip, { vcenterId: vc })); await close(await run(`${name}-0`, ks)); if (vc === 'vcC') for (const [id] of ids) read(id, `${id}B`); else seenAtEdge(ids[0][0], ids[0][1], `${ids[0][0]}B`);
  off += 10 * M; await R.tick(); await idle(); for (const [id, ip] of ids) readd(id, ip, { password: fleet.get(ip).root, vcenterId: vc }); if (vc !== 'vcC') list([]); off += HR;
  const op = (await mk(name, ks)).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' }); await lostChange(op); off += M; return { ks, op };
}

test('결과를 모르는 서버의 검증 — 앞 서버들이 느린 사이(이 포탈) · 엣지 줄에 선 사이 등록의 태그를 새 장비의 것으로 고치면 새 비밀번호를 그 장비에 보내지 않는다', { timeout: 60_000 }, async () => {
  const ids = [1, 2, 3, 4, 5].map((n) => [`LOC${n}`, `10.88.2.${n}`]); const { ks, op } = await prepare('늦-1', ids, 'vcC'); const ip = '10.88.2.5'; fleet.set(ip, { root: 'NEW-BOX', tag: '' }); assert.deepEqual([(await row(op, ks[4])).state === 'changed', col(op, ks[4], 'ref').uuid || '', led(ks[4])], [false, '', 'loc5b']);
  let open; const gate = new Promise((r) => { open = r; }); let waiting = 0; hook.login = async (h) => { if (h !== ip) { waiting += 1; await gate; } return null; }; sent.length = 0; const v = await R.startVerify(op, {}); for (let w = 0; w < 400 && waiting < 4; w += 1) await sleep(5); assert.equal(waiting, 4, '넷이 도는 동안 다섯째는 차례를 기다린다');
  IDR.updateServer('LOC5', { serviceTag: 'LOC5C', password: 'NEW-BOX' }); off += 1000; open(); await v.done; hook.login = null; const t = await row(op, ks[4]); assert.equal(to(ip), 0, t.detail); assert.match(t.detail, /검증 안 함 — .*장비 번호/); assert.equal((await row(op, ks[0])).state, 'changed');
  const e = await prepare('늦-2', [['EDG1', '10.88.3.1']], 'vcE'); fleet.set('10.88.3.1', { root: 'NEW-BOX', tag: '' }); sent.length = 0; before = async () => { IDR.updateServer('EDG1', { serviceTag: 'EDG1C' }); off += 5 * M; };
  await verify(e.op); const x = await row(e.op, e.ks[0]); assert.equal(to('10.88.3.1'), 0, x.detail); assert.notEqual(x.state, 'changed'); await verify(e.op); assert.equal(to('10.88.3.1'), 0); assert.match((await row(e.op, e.ks[0])).detail, /검증 안 함 — .*장비 번호/);
});

/* ── 시계 ── */
test('포탈의 시계가 앞서 있던 때 들은 말은 시계를 바로잡은 뒤의 말과 고친 등록을 막지 않는다', { timeout: 60_000 }, async () => {
  const now = off; for (const [id, ip, told] of [['CLK1', '10.88.4.1', true], ['CLK2', '10.88.4.2', false]]) {
    off = now + 5 * 24 * HR; const k = addI(id, ip); fleet.get(ip).tag = `${id}A`; await close(await run(`${id}-0`, [k])); off = now; assert.ok(db.get('SELECT at FROM said WHERE spot = ?', `https://${ip}`).at > Date.now() + 24 * HR);
    fleet.set(ip, { root: 'FACTORY', tag: told ? `${id}B` : '' }); IDR.updateServer(id, { password: 'FACTORY', ...(told ? {} : { serviceTag: `${id}B` }) }); off += M; sent.length = 0; const got = [];
    // 첫 회차는 바뀐 장비를 알아보고 멈춘다(시계가 맞을 때와 같다) — 안내대로 다시 누르거나 새 회차를 만들면 들어간다. 예전에는 시계 차이(닷새)가 지나야 풀렸다
    for (let n = 1; n <= 2 && got.at(-1) !== 'pending'; n += 1) { const op = (await mk(`${id}-${n}`, [k], { candidates: ['FACTORY'] })).id; for (let i = 0; i < 2 && got.at(-1) !== 'pending'; i += 1) { off += 2 * M; await wait(R.startPrecheck(op).catch(() => null)); got.push((await row(op, k)).preState || ''); } await R.closeOp(op, { cancel: true }); }
    assert.equal(got.at(-1), 'pending', `${id} ${got.join()}`); assert.deepEqual([...new Set(sent.map(([, , p]) => p))], ['FACTORY'], '앞 장비의 비밀번호를 새 장비에 보내지 않는다');
  }
});

test('앞날의 시각이 적힌 것은 앞뒤를 정하지 못한다(순수) — 앞날에 적힌 글은 방금 들은 말을 이기지 못한다 · 앞날에 들은 말은 갈림이다 · 말하지 않게 된 표지도 그런 글로 풀리지 않는다', () => {
  const now = Date.now(); const say = (claim, told) => { const d = DN.deviceReader({ list: () => [], held: () => [{ id: 'h', host: 'https://10.88.9.1' }], heldClaim: () => claim, place: () => 'local', said: () => told })({ id: 'x', host: 'https://10.88.9.1' }); return [d.tag, d.split, d.spoke, d.quiet]; };
  const typed = (at) => ({ tag: 'a', read: false, at }); const read = (at) => ({ tag: 'a', read: true, at }); const told = (tag, at) => ({ tag, read: true, at }); const next = now + 24 * HR;
  assert.deepEqual([say(typed(next), told('b', now - M)), say(read(now - M), told('b', next)), say(read(now - M), told('b', now - HR)), say(typed(now - M), told('b', now - HR))], [['b', false, true, false], ['', true, false, false], ['a', false, false, false], ['a', false, false, false]]);
  assert.deepEqual([say(typed(next), told('', now - M))[3], say(typed(now), told('', now - M))[3], say(typed(now), told('', next))[3]], [true, false, true]);
});

/* ── 엣지가 묻는다는 것을 아직 모를 때 ── */
test('포탈을 다시 켠 직후 — 엣지가 아직 한 번도 일을 가져가지 않은 때 만들고 누른 첫 점검도 한 번에 끝난다(말하던 장비라도 · 번호가 기록에 없어도)', { timeout: 60_000 }, async () => {
  const id = 'RST1'; const ip = '10.88.5.1'; const k = addI(id, ip, { vcenterId: 'vcE' }); fleet.get(ip).tag = `${id}A`; await close(await run('켬-0', [k])); off += 26 * HR;
  on = false; for (let w = 0; busy && w < 200; w += 1) await sleep(2); R._resetRunnerForTest(); T.forgetTagNotes(id); DN.noteAsks('Edge-A', false); await R.recover(); const op = (await mk('켬-1', [k])).id; assert.equal(col(op, k, 'ref').uuid || '', '', '엣지가 묻는 줄 아직 몰라 장비가 한 말을 쓰지 않는다'); const p = R.startPrecheck(op); await sleep(30); on = true; sent.length = 0; await wait(p); const t = await row(op, k); assert.deepEqual([t.preState, to(ip)], ['pending', 1], `${t.detail} ${await G.note(op)}`); await R.closeOp(op, { cancel: true });
});

/* ── 말하다가 멈춘 자리 ── */
test('말하다가 멈춘 자리의 표지 — 사람이 다시 눌러 들어간 그 서버 것만 거둔다(다른 서버의 자동 재검증은 계속 멈춘다) · 새 회차의 사전 점검으로 들어가도 거둔다', { timeout: 60_000 }, async () => {
  const [a, b, c] = [1, 2, 3].map((n) => addI(`MUT${n}`, `10.88.6.${n}`)); for (const n of [1, 2, 3]) fleet.get(`10.88.6.${n}`).tag = `MUT${n}A`; const op = await run('멈춤', [a, b, c]); await close(op); off += HR; for (const n of [1, 2, 3]) fleet.get(`10.88.6.${n}`).tag = '';
  const quiet = () => db.all("SELECT spot FROM said WHERE tag = '' AND spot LIKE '%10.88.6.%' ORDER BY spot").map((r) => r.spot.slice(-1)).join(''); await verify(op, { re: true }); assert.equal(quiet(), '123'); off += HR; await verify(op, { re: true, keys: [a] }); assert.equal(quiet(), '23');
  fleet.set('10.88.6.2', { root: 'FACT-9', tag: '' }); sent.length = 0; off += HR; await verify(op, { re: true, auto: true }); await idle(); assert.equal(to('10.88.6.2'), 0, '사람이 다시 누르지 않은 서버(그 사이 바뀐 장비)에는 보내지 않는다');
  const two = (await mk('멈춤-2', [c])).id; await wait(R.startPrecheck(two)); assert.equal((await row(two, c)).preState, 'pending'); assert.equal(quiet(), '2'); await R.closeOp(two, { cancel: true }); sent.length = 0; off += HR; await verify(op, { re: true, auto: true, keys: [c] }); await idle(); assert.equal(to('10.88.6.3'), 1, '자동 재검증이 다시 본다');
});

/* ── 주기 정리 ── */
test('엣지의 회신이 끊긴 서버(원장의 값이 아닌 후보로 들어갔다) — 주기 정리가 지금 장비의 번호를 채워, 한 번 더 바꿔 끼운 장비에 새 비밀번호를 보내지 않는다', { timeout: 60_000 }, async () => {
  const id = 'TICK1'; const ip = '10.88.7.1'; const k = addI(id, ip, { vcenterId: 'vcE' }); seenAtEdge(id, ip, `${id}A`); await close(await run('주기-0', [k])); off += HR; assert.equal(led(k), 'tick1a');
  list([]); fleet.set(ip, { root: 'FACT-9', tag: '' }); mute = true; const op = await run('주기-1', [k], { candidates: ['FACT-9'] }); mute = false; const pw = fleet.get(ip).root; assert.deepEqual([(await row(op, k)).state, col(op, k, 'combo').own, col(op, k, 'ref').uuid || ''], ['sent', false, '']);
  off += HR; seenAtEdge(id, ip, `${id}B`); await R.tick(); await idle(); assert.equal(col(op, k, 'ref').uuid, 'tick1b'); off += HR; list([]); fleet.set(ip, { root: 'FACT-8', tag: '' }); IDR.updateServer(id, { serviceTag: `${id}C` }); sent.length = 0; await verify(op); assert.equal(sent.filter(([h, , p]) => h === ip && p === pw).length, 0, (await row(op, k)).detail);
});

/**
 * 랙 실장도 77회차 — 커밋 전 점검(세 번째)이 '장비가 답한 말'(표 said)의 수명에서 찾은 것. 장비가 전에 말한 태그는 등록 · 수집보다 앞서지만, **말하지 않는 새 장비**로 바뀐 뒤에는 그 말이 거꾸로 앞 장비를 가리킨다:
 *   등록을 고쳐도 새 회차가 막히거나 옛 번호로 만들어졌고, 포탈을 다시 켜 고친 때를 잊으면 앞 장비의 비밀번호가 새 장비로 갔다. 전에 말하던 자리가 말하지 않으면 한 번 멈추고(‘silent’) 그 말을 지운다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77n', { edge: 'Edge-A' }); const { S, R, DB, IDR, fleet, sent, asked, targets, run, close, mk, wait, addI } = G; const db = await DB.pwDb();
const V = await import(`${S}/idrac/invCache.js`); const T = await import(`${S}/idrac/deviceTag.js`); const DN = await import(`${S}/pwrotate/deviceNow.js`); const EN = await import(`${S}/pwrotate/engine.js`); const Q = await import(`${S}/pwrotate/edgeOps.js`); const W = await import(`${S}/agent/pwrotateWorker.js`); const FL = await import(`${S}/central/fleet.js`);
const real = Date.now; let off = 0; Date.now = () => real() + off; const M = 60_000; const HR = 60 * M; const { warn } = console; console.warn = () => {};
let asks = true; let mute = false; let before = null; let busy = false; const jobs = [];   // before = 줄에 선 묶음이 나가기 직전에 한 번 할 일 · mute = 엣지의 회신이 오류
const pump = setInterval(async () => {
  if (busy) return; busy = true;
  try {
    if (before) { if (!Q.pendingView().some((x) => x.status === 'queued')) return; const f = before; before = null; await f(); }
    for (const j of Q.takeEdgeJobs('Edge-A', { startAck: true, asks })) {
      if (!Q.startEdgeJob(j.id, 'Edge-A').go) continue; jobs.push(j);
      const job = asks ? j : { ...j, args: { ...j.args, targets: j.args.targets.map((x) => { const t = { ...x }; delete t.dev; delete t.hold; delete t.recDev; return t; }) } };   // 옛 엣지는 그 칸들을 모른다
      const r = await W.runPwRotateJob(job, { receivedAt: Date.now(), _syncEdge: async () => null, _deviceGuard: async () => () => ({ why: '', tag: '' }) }); Q.completeEdgeJob(j.id, 'Edge-A', mute ? { ok: false } : r);
    }
  } finally { busy = false; }
}, 5);
after(() => { Date.now = real; console.warn = warn; clearInterval(pump); G.done(); });
const row = async (op, k) => (await targets(op)).get(k); const ref = (op, k) => JSON.parse(db.get('SELECT ref FROM op_targets WHERE op_id = ? AND key = ?', op, k).ref).uuid || ''; const epU = (k) => JSON.parse(db.get('SELECT cur_ep FROM ledger WHERE key = ?', k).cur_ep).u || '';
const said = (ip, exec = 'local') => DN.saidOf(db)(exec, `https://${ip}`)?.tag || ''; const read = (id, tag, at = Date.now()) => V.setInventory(id, { system: { serviceTag: tag }, collectedAt: at }); const to = (ip, pw) => sent.filter(([h, , p]) => h === ip && (pw === undefined || p === pw)).length;
const SILENT = /전에는 서비스 태그를 알려 주었는데/; const SPLIT = /서비스 태그가 엇갈립니다/; const DEVICE = /장비 번호\(서비스 태그나 VM 고유 번호\)가 다릅니다/; const MOVED = /기다리는 사이 주소/; const KEPT = /^원장의 비밀번호\(root\)는 보내지 않음 — 서비스 태그가 다른 장비에서 확인한 값입니다/;
/** 태그를 말하는 장비 A 를 한 번 바꾼 뒤, 말하지 않는 장비 B(비밀번호 FACT-9)로 갈아 끼운 자리. */
async function swapped(id, ip, { gap = HR, vc = 'vcC' } = {}) {
  const k = addI(id, ip, { serviceTag: `${id}A`, vcenterId: vc }); if (vc === 'vcC') read(id, `${id}A`); fleet.get(ip).tag = `${id}A`; const op = await run(`${id} 첫 회차`, [k]); assert.equal((await row(op, k)).state, 'changed'); await close(op);
  const pw = fleet.get(ip).root; off += gap; fleet.set(ip, { root: 'FACT-9', tag: '' }); sent.length = 0; asked.length = 0; return { k, op, pw };
}
const restart = async (id) => { off += M; T.forgetTagNotes(id); R._resetRunnerForTest(); await R.recover(); };   // 고친 때는 메모리에만 있다

test('엔진 — 말하지 않는 장비에는 지금 기록이 말하는 번호(recDev)와 다른 장비에서 확인한 값을 넣지 않는다 · 장비가 말하면 그 답이 먼저다', async () => {
  const go = async (tag, t, mode = 'precheck') => { const seen = []; const r = await EN.runTarget({ async ask() { return { tag }; }, async open(_t, _a, v) { seen.push(v); return { login: 'reject' }; } }, { key: 'k', family: 'device', dev: '', plan: {}, ...t }, mode); return [r.skip || r.state, seen]; };
  const a = { account: 'root', fp: 'a', value: 'A', u: 'taga' }; const c = { account: 'root', fp: 'c', value: 'C' };
  assert.deepEqual(await go('', { tries: [a, c], recDev: 'tagb' }), ['mismatch', ['C']]); assert.deepEqual(await go('', { tries: [a], recDev: 'tagb' }), ['mismatch', []]); assert.deepEqual(await go('', { tries: [a], recDev: 'tagb' }, 'change'), ['device', []]); assert.deepEqual(await go('', { tries: [a, c], recDev: 'taga' }), ['mismatch', ['A', 'C']]);
  assert.deepEqual(await go('', { tries: [a, c], recDev: '' }), ['mismatch', ['A', 'C']]); assert.deepEqual(await go('', { tries: [a, c] }), ['mismatch', ['A', 'C']]); assert.deepEqual(await go('taga', { tries: [a, c], recDev: 'tagb' }), ['mismatch', ['A', 'C']]); assert.deepEqual(await go('', { tries: [a, c], recDev: 'tagb', hold: 'split' }), ['split', []]);
});

test('말하던 장비를 말하지 않는 장비로 바꾸고 등록의 태그를 고쳤다 — 새 회차는 새 번호로 만들어져 바로 되고, 앞 장비의 비밀번호는 가지 않는다(이 포탈 · 엣지)', { timeout: 60_000 }, async () => {
  const a = await swapped('NFIX1', '10.77.1.1'); assert.equal(said('10.77.1.1'), 'nfix1a'); assert.equal(IDR.updateServer('NFIX1', { serviceTag: 'NFIX1B', password: 'FACT-9' }).ok, true); off += M;
  const op = await run('n1', [a.k], { candidates: ['FACT-9'] }); assert.deepEqual([(await row(op, a.k)).state, ref(op, a.k), epU(a.k), to('10.77.1.1', a.pw), said('10.77.1.1')], ['changed', 'nfix1b', 'nfix1b', 0, '']);
  const list = (tag, isRead) => FL.setEdgeFleet('Edge-A', [{ fleetId: 'NFIX2', name: 'NFIX2', serviceTag: tag, model: 'x', vcenterId: 'vcE', source: 'idrac', mgmtHost: '10.77.1.2', dev: { tag, read: isRead, age: 5 } }], new Date(Date.now()).toISOString(), { verified: true });
  list('NFIX2A', true); const b = await swapped('NFIX2', '10.77.1.2', { vc: 'vcE', gap: 24 * HR }); assert.equal(said('10.77.1.2', 'edge:Edge-A'), 'nfix2a'); IDR.updateServer('NFIX2', { serviceTag: 'NFIX2B' }); off += M; list('NFIX2B', false); off += 10 * M;
  const op2 = await run('n2', [b.k], { candidates: ['FACT-9'] }); assert.deepEqual([(await row(op2, b.k)).state, ref(op2, b.k), to('10.77.1.2', b.pw)], ['changed', 'nfix2b', 0]);
});

test('등록의 태그를 비워 다시 등록해도 앞의 말은 따라오지 않는다 — 새 회차가 그 번호로 만들어지지 않는다', { timeout: 60_000 }, async () => {
  const a = await swapped('NBLANK', '10.77.1.3'); IDR.removeServer('NBLANK'); const k = addI('NBLANK2', '10.77.1.3'); fleet.set('10.77.1.3', { root: 'FACT-9', tag: '' }); off += M;
  const op = await run('n3', [k], { candidates: ['FACT-9'] }); assert.deepEqual([(await row(op, k)).state, ref(op, k), epU(k), to('10.77.1.3', a.pw)], ['changed', '', '', 0]);
});

test('고친 뒤 포탈을 다시 켰다(고친 때를 잊었다) — 전에 말하던 자리가 말하지 않으면 한 번 멈추고 그 말을 지운다 · 다음 회차는 등록의 번호로 한다', { timeout: 60_000 }, async () => {
  const ip = '10.77.2.1'; const a = await swapped('NRST1', ip, { gap: 10 * M }); IDR.updateServer('NRST1', { serviceTag: 'NRST1B', password: 'FACT-9' }); await restart('NRST1');
  await wait(R.startVerify(a.op, { re: true })); const t = await row(a.op, a.k); assert.match(t.detail, SILENT); assert.deepEqual([t.state, asked.length, to(ip), said(ip)], ['changed', 1, 0, '']);
  const op = await run('n4', [a.k], { candidates: ['FACT-9'] }); assert.deepEqual([(await row(op, a.k)).state, ref(op, a.k), to(ip, a.pw)], ['changed', 'nrst1b', 0]);
});

test('같은 장비가 태그를 말하지 않게 됐다(설정을 껐다) — 한 번 멈춘 뒤 다시 누르면 기록으로 판정해 한다', { timeout: 60_000 }, async () => {
  const ip = '10.77.2.2'; const k = addI('NSAME', ip, { serviceTag: 'NSAMEA' }); read('NSAME', 'NSAMEA'); fleet.get(ip).tag = 'NSAMEA'; const op = await run('n5', [k]); await close(op); fleet.get(ip).tag = ''; off += HR; read('NSAME', 'NSAMEA', Date.now() - 50 * M); sent.length = 0;
  await wait(R.startVerify(op, { re: true })); assert.match((await row(op, k)).detail, SILENT); assert.equal(to(ip), 0); await wait(R.startVerify(op, { re: true })); assert.match((await row(op, k)).detail, /재검증 통과/); assert.equal(to(ip), 1);
});

test('장비가 말한 그 태그를 나중에 등록에 적어도 ‘전에는 말하던 자리’ 다 — 말하지 않는 장비로 바뀌면 한 번 멈춘다', { timeout: 60_000 }, async () => {
  const ip = '10.77.2.4'; const k = addI('NTOLD', ip); fleet.get(ip).tag = 'NTOLDA'; const op = await run('n9', [k]); assert.deepEqual([(await row(op, k)).state, said(ip)], ['changed', 'ntolda']); await close(op); off += HR; assert.equal(IDR.updateServer('NTOLD', { serviceTag: 'NTOLDA' }).ok, true);
  off += M; fleet.set(ip, { root: 'FACT-9', tag: '' }); sent.length = 0; await wait(R.startVerify(op, { re: true })); assert.match((await row(op, k)).detail, SILENT); assert.equal(to(ip), 0);
});

test('앞 장비가 말했던 자리라도, 그 뒤에 수집이 새 장비를 읽었으면 멈추지 않는다 — 지금 답은 그 장비가 스스로 한 말이 아니다', { timeout: 60_000 }, async () => {
  const ip = '10.77.2.5'; const a = await swapped('NREAD', ip); read('NREAD', 'NREADB'); off += M;
  const op = await run('n10', [a.k], { candidates: ['FACT-9'] }); const t = await row(op, a.k); assert.deepEqual([t.state, ref(op, a.k), to(ip, a.pw)], ['changed', 'nreadb', 0]); assert.doesNotMatch(t.detail || '', SILENT);
});

/** 한 번 바꿔 원장이 번호(tag)와 값을 아는 서버 — 장비는 이제 말하지 않고, 등록에는 태그가 없고, 들은 말도 없다. 그 뒤에 만든 회차에는 번호가 없다. */
async function numbered(id, ip) { const k = addI(id, ip); fleet.get(ip).tag = `${id}A`; const op = await run(`${id} 앞`, [k]); assert.equal(epU(k), `${id}A`.toLowerCase()); await close(op); off += HR; fleet.get(ip).tag = ''; db.run('DELETE FROM said WHERE spot = ?', `https://${ip}`); return k; }
const wave = (op) => R.startWave(op, { by: 'a', ackAttention: true });
/** 새 비밀번호를 보낸 직후 포탈이 꺼졌다 켜졌다 — 장비는 바뀌었고 결과는 모른다. */
async function lost(op) {
  const { setTimeout: later } = globalThis; globalThis.setTimeout = (f, ms, ...x) => { const t = later(f, ms, ...x); if (ms >= 60_000) t.unref?.(); return t; }; let hit; const at = new Promise((r) => { hit = r; });
  G.hook.change = async (h, a, v) => { fleet.get(h)[a] = v; hit(); await new Promise(() => {}); }; wave(op).then((x) => x.done).catch(() => null); await at; await new Promise((r) => { later(r, 30); }); G.hook.change = null; globalThis.setTimeout = later; R._resetRunnerForTest(); await R.recover();
}

test('회차에는 번호가 없어도 원장이 그 접속처의 장비를 안다 — 보낸 결과를 모르는 사이 다른 장비로 바뀌면 새 비밀번호를 넣어 보지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.77.8.1'; const k = await numbered('NKNOW', ip); const op = (await mk('n-know', [k])).id; assert.equal(ref(op, k), ''); await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' });
  await lost(op);
  assert.deepEqual([(await row(op, k)).state, ref(op, k)], ['sent', '']); fleet.set(ip, { root: 'FACT-9', tag: 'NKNOWB' }); off += M; sent.length = 0; await wait(R.startVerify(op, {})); assert.equal(to(ip), 0); const t = await row(op, k); assert.equal(t.state, 'sent'); assert.match(t.detail, DEVICE);
});

test('점검에서 맞은 원장 값도 확인한 장비를 기억한다 — 새 값을 보내기 전에 말하지 않는 장비로 바뀌고 등록이 고쳐졌으면 넣지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.77.8.2'; const k = await numbered('NCOMBO', ip); const pw = fleet.get(ip).root; const op = (await mk('n-combo', [k])).id; await wait(R.startPrecheck(op)); assert.deepEqual([(await row(op, k)).preState, ref(op, k)], ['pending', '']); await R.makePlan(op, {}, { by: 'a' });
  fleet.set(ip, { root: 'FACT-9', tag: '' }); IDR.updateServer('NCOMBO', { serviceTag: 'NCOMBOB' }); off += M; sent.length = 0; await wait(wave(op)); assert.equal(to(ip, pw), 0); assert.match((await row(op, k)).detail || '', DEVICE);
});

test('주소를 옮긴 서버 — 결과를 모르다가 검증한 새 값에 앞 주소에서 확인한 장비의 번호를 잇지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.77.8.3'; const k = await numbered('NMOVE', ip); const ip2 = '10.77.8.4'; fleet.set(ip2, { root: 'FACT-9', tag: '' }); assert.equal(IDR.updateServer('NMOVE', { host: `https://${ip2}` }).ok, true); off += M;
  const op = (await mk('n-move', [k], { candidates: ['FACT-9'] })).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' }); await lost(op); assert.deepEqual([(await row(op, k)).state, epU(k)], ['sent', 'nmovea']);
  await wait(R.startVerify(op, {})); assert.deepEqual([(await row(op, k)).state, epU(k)], ['changed', '']);
});

test('원장의 값이 아닌 후보로 들어간 서버 — 결과를 모르다가 검증해도 앞 장비의 번호를 잇지 않는다 · 원장의 값으로 들어갔으면 잇는다', { timeout: 60_000 }, async () => {
  for (const [id, ip, same] of [['NOTHVAL', '10.77.8.5', false], ['NOWNVAL', '10.77.8.6', true]]) {
    const k = await numbered(id, ip); if (!same) fleet.set(ip, { root: 'FACT-9', tag: '' }); off += M;
    const op = (await mk(`n-${id}`, [k], { candidates: ['FACT-9'] })).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' }); await lost(op); await wait(R.startVerify(op, {})); assert.deepEqual([(await row(op, k)).state, epU(k)], ['changed', same ? `${id}A`.toLowerCase() : ''], id);
  }
});

test('묶음 — 보낸 표시를 적지 못해 멈춘 대상도 장비가 답한 태그(또는 말하지 않았다는 것)는 결과에 남는다', async () => {
  const X = await import(`${S}/pwrotate/exec.js`); const t = { key: 'idrac:x', channel: 'idrac', family: 'device', dev: '', tries: [{ account: 'root', fp: 'a', value: 'A' }], plan: { root: 'N' }, want: { extra: [] }, opts: {} };
  const session = { async probe(as) { return { uid: 0, escalation: 'root', accounts: Object.fromEntries(as.map((a) => [a, 'local'])), uses: {} }; }, async change() { return { ok: true }; }, async close() {} };
  for (const tag of ['taga', '']) { const [r] = await X.runBatch({ mode: 'change', targets: [t] }, { _channels: { idrac: { async ask() { return { tag }; }, async open() { return { login: 'ok', session }; } } }, onSent: async () => { throw new Error('database is locked'); } }); assert.deepEqual([r.state, r.sentAccounts, r.dev, r.mute], ['sent', ['root'], tag || undefined, tag ? undefined : true]); }
});

test('자동 재검증은 앞의 말을 지우지 않는다 — 멈춘 까닭을 본 사람이 다시 눌러야 한다', { timeout: 60_000 }, async () => {
  const ip = '10.77.2.3'; const k = addI('NAUTO', ip, { serviceTag: 'NAUTOA' }); read('NAUTO', 'NAUTOA'); fleet.get(ip).tag = 'NAUTOA'; const op = await run('n6', [k]); await close(op); fleet.get(ip).tag = ''; off += HR; read('NAUTO', 'NAUTOA', Date.now() - 50 * M); sent.length = 0;
  await wait(R.startVerify(op, { re: true, auto: true })); assert.match((await row(op, k)).detail, SILENT); assert.deepEqual([to(ip), said(ip)], [0, 'nautoa']);
});

test('늦게 온 앞의 말은 지운 자리를 되살리지 못한다 · 그 뒤의 새 말은 적힌다', () => {
  const h = 'https://10.77.2.9'; const t0 = Date.now(); const get = () => DN.saidOf(db)('local', h)?.tag || ''; DN.noteSaid(db, 'local', h, '', t0); assert.equal(db.get('SELECT 1 x FROM said WHERE spot = ?', h), undefined, '들은 적 없는 자리에는 줄을 만들지 않는다');
  DN.noteSaid(db, 'local', h, 'late1', t0); assert.equal(get(), 'late1'); DN.noteSaid(db, 'local', h, '', t0 + 20); assert.equal(get(), ''); DN.noteSaid(db, 'local', h, 'late1', t0 + 10); assert.equal(get(), ''); DN.noteSaid(db, 'local', h, 'late2', t0 + 30); assert.equal(get(), 'late2'); DN.noteSaid(db, 'local', h, '', t0 + 25); assert.equal(get(), 'late2', '먼저 물은 침묵이 늦게 왔다');
});

test('말이 갈릴 때 만든 회차에는 번호가 없다 — 갈림이 풀려 등록이 새 장비를 가리키면, 말하지 않는 그 장비에 앞 장비의 원장 값을 넣지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.77.3.1'; const a = await swapped('NSPL1', ip, { gap: 5 * HR }); IDR.updateServer('NSPL1', { serviceTag: 'NSPL1B', password: 'FACT-9' }); await restart('NSPL1');
  const op = (await mk('n7', [a.k], { candidates: ['FACT-9'] })).id; assert.equal(ref(op, a.k), ''); await wait(R.startPrecheck(op)); assert.match((await row(op, a.k)).detail, SPLIT); assert.equal(to(ip), 0);
  off += M; await wait(R.startPrecheck(op)); assert.deepEqual([(await row(op, a.k)).preState, to(ip, a.pw), to(ip, 'FACT-9')], ['pending', 0, 1]);
  // 후보가 앞 장비의 값뿐이면 아무것도 넣지 않고, 원장의 값을 왜 보내지 않았는지 말한다
  const ip2 = '10.77.3.2'; const b = await swapped('NSPL2', ip2, { gap: 5 * HR }); IDR.updateServer('NSPL2', { serviceTag: 'NSPL2B' }); await restart('NSPL2'); const op2 = (await mk('n8', [b.k], { candidates: [] })).id; await wait(R.startPrecheck(op2)); off += M; await wait(R.startPrecheck(op2)); { const d = (await row(op2, b.k)).detail; assert.match(d, KEPT); assert.doesNotMatch(d, /방금 알았습니다|거부된 적이 있습니다/); } assert.equal(to(ip2), 0);
});

test('묶음을 만든 뒤 접속 직전에 기록이 말하는 번호가 바뀌면 그 번호로 가린다 — 차례를 기다리던 서버에 앞 장비의 원장 값을 넣지 않는다', { timeout: 60_000 }, async () => {
  const keep = G.St.loadSettings(); G.St.saveSettings({ ...keep, concurrency: 1 }); const ip = '10.77.3.8';
  try {
    const first = addI('NLATE0', '10.77.3.7'); const a = await swapped('NLATE1', ip, { gap: 5 * HR }); IDR.removeServer('NLATE1'); T.forgetTagNotes('NLATE1'); db.run('DELETE FROM said WHERE spot = ?', `https://${ip}`); const k = addI('NLATE1', ip); fleet.set(ip, { root: 'FACT-9', tag: '' }); off += M;
    const op = (await mk('nlate', [first, k], { candidates: ['FACT-9', 'OLD-1'] })).id; assert.equal(ref(op, k), ''); let once = true; sent.length = 0;
    G.hook.login = (h) => { if (h === '10.77.3.7' && once) { once = false; assert.equal(IDR.updateServer('NLATE1', { serviceTag: 'NLATE1B' }).ok, true); } return null; };
    await wait(R.startPrecheck(op)); assert.equal(once, false); assert.deepEqual([(await row(op, k)).preState, to(ip, a.pw), to(ip, 'FACT-9')], ['pending', 0, 1]);
    await R.makePlan(op, {}, { by: 'a' }); await wait(R.startWave(op, { by: 'a', ackAttention: true })); assert.deepEqual([(await row(op, k)).state, epU(k)], ['changed', ''], '앞 장비의 값으로 들어간 것이 아니므로 앞 장비의 번호를 잇지 않는다');
  } finally { G.hook.login = null; G.St.saveSettings(keep); }
});

for (const [n, when] of [[1, '점검'], [2, '단계'], [3, '재검증']]) test(`엣지의 줄 — 묶음을 만든 뒤 나가기 전에 의심이 생기면 내주지 않고 대기로 돌린다(${when})`, { timeout: 60_000 }, async () => {
  const ip = `10.77.4.${n}`; const id = `NQ${n}`; const k = addI(id, ip, { vcenterId: 'vcE', serviceTag: `${id}A` }); const first = await run(`q${n}`, [k]); assert.equal((await row(first, k)).state, 'changed'); await close(first); off += HR;
  let op = first; if (when !== '재검증') { op = (await mk(`q${n}-2`, [k])).id; if (when === '단계') { await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' }); } }
  sent.length = 0; before = async () => { fleet.set(ip, { root: 'FACT-9', tag: '' }); assert.equal(IDR.updateServer(id, { serviceTag: `${id}B` }).ok, true); off += 1000; };
  await wait(when === '점검' ? R.startPrecheck(op) : when === '단계' ? R.startWave(op, { by: 'a', ackAttention: true }) : R.startVerify(op, { re: true })); assert.equal(before, null);
  const t = await row(op, k); assert.deepEqual([t.state, to(ip)], [when === '재검증' ? 'changed' : 'pending', 0]); assert.match(when === '재검증' ? t.detail : await G.note(op), MOVED);
});

test('엣지의 줄 — 번호를 모르는 회차가 줄 서 있는 사이 기록이 말하는 번호가 바뀌면, 가져갈 때의 번호를 실어 준다 · 묻지 않는 엣지나 이미 가져간 묶음에는 실을 수 없어 내주지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.77.4.9'; const id = 'NQR'; const k = addI(id, ip, { vcenterId: 'vcE' }); const op = (await mk('qr', [k])).id; IDR.updateServer(id, { serviceTag: 'NQRA' }); jobs.length = 0; sent.length = 0;
  const nums = () => jobs.flatMap((j) => j.args.targets.map((t) => [t.dev, t.recDev])); const turn = (tag) => async () => { IDR.updateServer(id, { serviceTag: tag }); off += 1000; };
  asks = false; before = turn('NQRB'); await wait(R.startPrecheck(op)); asks = true; assert.deepEqual([(await row(op, k)).state, to(ip), jobs.length], ['pending', 0, 0]); assert.match(await G.note(op), MOVED);
  before = turn('NQRC'); await wait(R.startPrecheck(op)); assert.deepEqual(nums(), [['', 'nqrc']]); assert.equal(to(ip), 1);
  // 가져간 뒤, 시작을 묻기 전에 바뀌었다
  busy = true; jobs.length = 0; sent.length = 0; const p = R.startPrecheck(op, { all: true }); while (!Q.pendingView().some((x) => x.status === 'queued')) await new Promise((r) => { setTimeout(r, 3); }); const [j] = Q.takeEdgeJobs('Edge-A', { startAck: true, asks: true }); assert.equal(j.args.targets[0].recDev, 'nqrc'); await turn('NQRD')(); assert.equal(Q.startEdgeJob(j.id, 'Edge-A').go, false); busy = false; await wait(p); assert.equal(to(ip), 0); assert.match(await G.note(op), MOVED);
});

test('의심을 실은 묶음은, 가져가기 전에 옛 판으로 되돌아간 엣지에 주지 않는다 · 묻지 않는 엣지의 자리에서 전에 들은 말은 듣지 않는다', { timeout: 60_000 }, async () => {
  const list = (id, ip, tag) => FL.setEdgeFleet('Edge-A', tag ? [{ fleetId: id, name: id, serviceTag: tag, model: 'x', vcenterId: 'vcE', source: 'idrac', mgmtHost: ip, dev: { tag, read: true, age: 5 } }] : [], new Date(Date.now()).toISOString(), { verified: true });
  for (const [n, back] of [[1, false], [2, true]]) {
    asks = true; const ip = `10.77.5.${n}`; const id = `NB${n}`; const k = addI(id, ip, { vcenterId: 'vcE' }); list(id, ip, `${id}A`); const one = await run(`b${n}`, [k]); await close(one); off += HR; list(id, ip, '');
    const two = await run(`b${n}-2`, [k], { between: async () => { mute = true; } }); mute = false; assert.equal((await row(two, k)).state, 'sent'); assert.equal(ref(two, k), ''); const pw = fleet.get(ip).root; off += HR; fleet.set(ip, { root: 'FACT-9', tag: '' }); list(id, ip, `${id}B`); sent.length = 0;
    before = async () => { asks = !back; }; await wait(R.startVerify(two, {})); const t = await row(two, k); assert.deepEqual([t.state, to(ip), to(ip, pw)], ['sent', 0, 0]); assert.match(back ? await G.note(two) : t.detail, back ? MOVED : DEVICE);
  }
  DN.noteSaid(db, 'edge:Edge-A', 'https://10.77.5.8', 'gone1', Date.now()); assert.equal(said('10.77.5.8', 'edge:Edge-A'), ''); asks = true; DN.noteAsks('Edge-A', true); assert.equal(said('10.77.5.8', 'edge:Edge-A'), 'gone1');
});

test('묻지 않는 옛 엣지 — 번호를 모르는 회차라도 지금 기록이 말하는 번호와 다른 장비에서 확인한 값은 싣지 않는다 · 싣지 않았다고 말한다(그 값뿐일 때도 · 다른 후보가 안 맞을 때도)', { timeout: 60_000 }, async () => {
  const list = (id, ip, tag, read = true) => FL.setEdgeFleet('Edge-A', tag ? [{ fleetId: id, name: id, serviceTag: tag, model: 'x', vcenterId: 'vcE', source: 'idrac', mgmtHost: ip, dev: { tag, read, age: 5 } }] : [], new Date(Date.now()).toISOString(), { verified: true });
  asks = false; for (const [n, candidates, want] of [[1, ['FACT-9'], ['pending', 0, 1]], [2, [], ['mismatch', 0, 0]], [3, ['NOPE-3'], ['mismatch', 0, 0]]]) {
    const ip = `10.77.7.${n}`; const id = `NOLD${n}`; const k = addI(id, ip, { vcenterId: 'vcE' }); list(id, ip, `${id}A`); const one = await run(`o${n}`, [k]); assert.deepEqual([(await row(one, k)).state, epU(k)], ['changed', `${id}A`.toLowerCase()]); await close(one); const pw = fleet.get(ip).root;
    off += HR; list(id, ip, ''); const two = (await mk(`o${n}-2`, [k], { candidates })).id; assert.equal(ref(two, k), ''); fleet.set(ip, { root: 'FACT-9', tag: '' }); list(id, ip, `${id}B`, false); sent.length = 0; jobs.length = 0;
    await wait(R.startPrecheck(two)); const t = await row(two, k); assert.deepEqual([t.preState, to(ip, pw), to(ip, 'FACT-9')], want); assert.equal(jobs.length, n === 2 ? 0 : 1); if (n === 1) assert.equal(t.detail || '', ''); else assert.match(t.detail, KEPT);
  }
  asks = true; DN.noteAsks('Edge-A', true);
});

test('넣을 후보가 없는 서버에도 묻는다 — 앞 장비가 거부한 후보라서 막혔던 새 장비를 알아보고 다음 점검에서 한다 · 까닭은 후보 없음으로 두고 번호를 새로 알았다고 말한다', { timeout: 60_000 }, async () => {
  const ip = '10.77.6.1'; const k = addI('NNONE', ip, { serviceTag: 'NNONEA' }); fleet.set(ip, { root: 'FACTORY', tag: 'NNONEA' }); const one = await run('no1', [k], { candidates: ['OLD-1'] }); assert.equal((await row(one, k)).state, 'mismatch'); await close(one); off += 5 * M;
  fleet.set(ip, { root: 'OLD-1', tag: 'NNONEB' }); IDR.updateServer('NNONE', { serviceTag: '' }); sent.length = 0; asked.length = 0; const op = (await mk('no2', [k], { candidates: ['OLD-1'] })).id;
  await wait(R.startPrecheck(op)); const t = await row(op, k); assert.deepEqual([asked.length, to(ip), said(ip)], [1, 0, 'nnoneb']); assert.equal(ref(op, k), 'nnoneb'); assert.match(t.detail || '', /다시 점검/);
  await wait(R.startPrecheck(op)); assert.deepEqual([(await row(op, k)).preState, to(ip, 'OLD-1')], ['pending', 1]);
});

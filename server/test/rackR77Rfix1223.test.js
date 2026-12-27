/**
 * 랙 실장도 77회차 — 커밋 전 점검(네 번째)에서 확정된 것.
 *  · 놓은 서버(주소가 바뀌어 뺀 서버)를 다시 점검하는 도중 새 회차를 만들면 두 회차가 한 서버를 잡았다 — 뒤 회차가 앞 회차의 새 값을 원장에서 덮어, 장비에 든 비밀번호가 어디에도 남지 않았다
 *  · 원장의 번호를 빌려주는 규칙은 하나다(`ledger.lentNumber`) — 원장의 값으로 들어간 서버만. 아니면 바꿔 끼운 장비에 넣은 새 값을 끝없이 확인하지 못했다
 *  · 엣지가 스스로 아는 번호로도 후보를 가린다 · 말하다가 멈춘 자리는 사람이 다시 눌러 들어갈 때까지 자동 재검증이 멈춘다 · 엣지가 묻는다는 것을 방금 알았다고 묶음을 통째로 버리지 않는다
 *  · 닫은 회차의 검증은 경유 계정이 들어가지 못하면 같은 자리에서 직접 확인한다 · 할 수 없는 일을 시키는 안내와, 끝난 서버에 남던 ‘검증하세요’ 를 거둔다
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77r', { edge: 'Edge-A' }); const { S, O, R, L, DB, IDR, BM, fleet, sent, asked, hook, targets, note, mk, wait, run, close, reverify, addI, addB } = G; const db = await DB.pwDb();
const V = await import(`${S}/idrac/invCache.js`); const N = await import(`${S}/pwrotate/nowAt.js`); const DN = await import(`${S}/pwrotate/deviceNow.js`); const EN = await import(`${S}/pwrotate/engine.js`); const Q = await import(`${S}/pwrotate/edgeOps.js`); const W = await import(`${S}/agent/pwrotateWorker.js`); const RI = await import(`${S}/collector/remoteInventory.js`);
const real = Date.now; let off = 0; Date.now = () => real() + off; const M = 60_000; const HR = 60 * M; const { warn } = console; console.warn = () => {};
let asks = true; let on = true; let between = null; let reply = null; let guard = async () => () => ({ why: '', tag: '' }); let busy = false; const jobs = [];   // between = 가져간 뒤 시작 승인 전에 할 일 · reply = 엣지의 결과를 바꿔 넣는다(회신 유실 · 옛 엣지)
const pump = setInterval(async () => {
  if (busy || !on) return; busy = true;
  try {
    for (const j of Q.takeEdgeJobs('Edge-A', { startAck: true, asks })) {
      if (between) { const f = between; between = null; await f(j); }
      if (!Q.startEdgeJob(j.id, 'Edge-A').go) continue; jobs.push(j);
      const r = await W.runPwRotateJob(j, { receivedAt: Date.now(), _syncEdge: async () => null, _deviceGuard: guard }); const x = reply ? await reply(j, r) : r; if (x) Q.completeEdgeJob(j.id, 'Edge-A', x);
    }
  } finally { busy = false; }
}, 5);
after(() => { Date.now = real; console.warn = warn; clearInterval(pump); G.done(); });
const row = async (op, k) => (await targets(op)).get(k); const at = async (op, k) => { const t = await row(op, k); return [t.rawState, t.preState || '', t.reason || '']; }; const go = (f) => wait(f().catch((e) => ({ err: `${e.status} ${e.message}` }))); const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const to = (ip, pw) => sent.filter(([h, , p]) => h === ip && (pw === undefined || p === pw)).length; const who = () => sent.map(([, a]) => a); const epU = (k) => JSON.parse(db.get('SELECT cur_ep FROM ledger WHERE key = ?', k).cur_ep).u || ''; const own = (op, k) => JSON.parse(db.get('SELECT combo FROM op_targets WHERE op_id = ? AND key = ?', op, k).combo).own;
const read = (id, tag, t = Date.now()) => V.setInventory(id, { system: { serviceTag: tag }, collectedAt: t }); const PULL = (id, ip, tag) => RI.setCollectorServers('Edge-A', 'KR-EDGE', tag ? [{ id, name: id, host: `https://${ip}`, vcenterId: 'vcE', serviceTag: tag, type: 'idrac', dev: { tag, read: true, age: 0 } }] : []);
const move = (k, host) => { const e = BM.listBmServersRaw().find((x) => `bm:${x.id}` === k); assert.ok(BM.saveBmServer({ ...e, host, password: 'OLD-1' }).ok); };
/** 첫 로그인에서 멈춰 세운다. */
const gate = () => { let open; let hit; const shut = new Promise((r) => { open = r; }); const reached = new Promise((r) => { hit = r; }); hook.login = async () => { hit(); await shut; return null; }; return { reached, open: () => { hook.login = null; open(); } }; };
const SILENT = /전에는 서비스 태그를 알려 주었는데/; const DEVICE = /장비 번호\(서비스 태그나 VM 고유 번호\)가 다릅니다/;

/* ── 두 회차 · 한 서버 ── */
test('놓은 서버를 다시 점검하기 시작하면 그 순간부터 그 회차가 잡는다 — 그 사이 만든 새 회차도, 함께 놓았던 다른 회차도 그 서버를 바꾸지 못한다(장비의 비밀번호는 원장에 있다)', { timeout: 60_000 }, async () => {
  const ip = '10.97.1.1'; const k = addB('LG1', ip); const op1 = (await mk('놓-1', [k])).id; move(k, '10.97.1.99'); await wait(R.startPrecheck(op1)); assert.deepEqual(await at(op1, k), ['pending', 'excluded', 'endpoint-moved']); move(k, ip);
  const g = gate(); const r1 = await R.startPrecheck(op1); await g.reached; assert.deepEqual(await at(op1, k), ['pending', '', ''], '다시 점검하는 도중에 멈추면 까닭 없이 빠진 서버로 남는다'); const op2 = (await mk('놓-2', [k])).id; assert.deepEqual(await at(op2, k), ['excluded', '', 'in-other-op'], '점검 중인 서버를 새 회차도 잡았다'); g.open(); await r1.done;
  await R.makePlan(op1, {}, { by: 'a' }); await wait(R.startWave(op1, { by: 'a', ackAttention: true })); assert.equal((await row(op1, k)).state, 'changed'); assert.equal((await L.currentValue(k, 'root')).value, fleet.get(ip).root); await R.closeOp(op1, {}); await R.closeOp(op2, {});
  // 두 회차가 모두 놓은 서버 — 먼저 다시 점검한 회차가 잡고, 겹쳐 누른 쪽은 거절된다
  const ip2 = '10.97.1.2'; const m = addB('LG2', ip2); const a = (await mk('놓-3', [m])).id; move(m, '10.97.1.98'); await wait(R.startPrecheck(a)); move(m, ip2); const b = (await mk('놓-4', [m])).id; move(m, '10.97.1.98'); await wait(R.startPrecheck(b)); move(m, ip2); for (const x of [a, b]) assert.equal((await at(x, m))[1], 'excluded');
  const h = gate(); const p = await R.startPrecheck(a); await h.reached; assert.match((await go(() => R.startPrecheck(b))).err, /^400 점검할 서버가 없습니다 — 1대는 다른 회차가 잡고 있습니다/); h.open(); await p.done; assert.deepEqual([(await at(a, m))[1], (await at(b, m))[1]], ['pending', 'excluded']); await R.closeOp(a, {}); await R.closeOp(b, {});
});

/* ── 끝난 서버의 메모 ── */
test('‘미변경으로…’ 나 ‘다시 대기로’ 로 정리한 서버에는 앞 검증 · 앞 걸음의 까닭이 남지 않는다 — 저장 계정 갱신의 결과는 남긴다', { timeout: 60_000 }, async () => {
  const [a, b] = [addB('MM1', '10.97.2.1'), addB('MM2', '10.97.2.2')]; const op = (await mk('메모', [a, b])).id; const put = (k, st, d) => db.run('UPDATE op_targets SET state = ?, detail = ? WHERE op_id = ? AND key = ?', st, d, op, k); const FACT = '저장 계정 갱신(OS 계정(서버 등록))';
  put(a, 'sent', `검증 못 함 — 서버에 닿지 못했습니다 · ${FACT}`); assert.deepEqual(await R.resolveUnchanged(op, a), { ok: true }); assert.deepEqual([(await row(op, a)).state, (await row(op, a)).detail], ['failed', FACT]);
  put(b, 'verify-pending', `검증 못 함 — 답하지 않았습니다 · ${R.AFTER_GO_MEMO}`); await R.resolveUnchanged(op, b); assert.equal((await row(op, b)).detail || null, null);
  put(a, 'unreachable', `변경 안 함 — 다른 회차가 이 서버를 잡고 있습니다 · ${FACT}`); put(b, 'unreachable', '내가 적은 말'); assert.equal((await R.retryTargets(op, [a, b])).reset, 2); assert.deepEqual([(await row(op, a)).detail, (await row(op, b)).detail], [FACT, '내가 적은 말']); await R.closeOp(op, { cancel: true });
});

test('메모에 그대로 실리는 글에는 칸을 가르는 글자(가운뎃점)가 없다 — 있으면 한 문장이 두 칸으로 갈려 앞이 잘리거나 겹친다', async () => {
  for (const t of Object.values(L.OLD_ISSUE_TEXT)) assert.doesNotMatch(t, / · /);
});

/* ── 장비 번호를 빌려주는 규칙 ── */
test('원장의 값이 아닌 후보로 들어간 서버 — 결과를 모르는 사이 새 장비의 번호가 알려져도 그 새 값을 확인한다 · 원장의 값으로 들어간 서버는 앞 장비로 알고 막는다', { timeout: 60_000 }, async () => {
  const lost = async (j, r) => (j.kind === 'change' ? { ok: false, reason: 'x' } : r); let n = 0;
  for (const mine of [false, true]) {
    n += 1; const ip = `10.97.3.${n}`; const id = `LN${n}`; const k = addI(id, ip, { vcenterId: 'vcE', serviceTag: `TAGL${n}A` }); PULL(id, ip, `TAGL${n}A`); const op0 = await run(`번-${n}`, [k]); await close(op0); assert.equal(epU(k), `tagl${n}a`); const p0 = fleet.get(ip).root;
    off += 30 * HR; IDR.removeServer(id); PULL(); const pw = mine ? p0 : 'FACT-9'; addI(id, ip, { vcenterId: 'vcE', password: pw }); fleet.set(ip, { root: pw }); const op = (await mk(`번-${n}-둘`, [k], { candidates: ['FACT-9'] })).id;
    await wait(R.startPrecheck(op)); assert.equal(own(op, k), mine); await R.makePlan(op, {}, { by: 'a' }); reply = lost; await wait(R.startWave(op, { by: 'a', ackAttention: true })); reply = null; assert.equal((await row(op, k)).state, 'sent');
    off += M; PULL(id, ip, `TAGL${n}B`); sent.length = 0; await go(() => R.startVerify(op, {})); const t = await row(op, k);
    if (mine) { assert.deepEqual([t.state, to(ip)], ['sent', 0]); assert.match(t.detail, DEVICE); await R.resolveUnchanged(op, k); } else { assert.deepEqual([t.state, epU(k)], ['changed', `tagl${n}b`], t.detail); assert.equal((await L.currentValue(k, 'root')).value, fleet.get(ip).root); }
    await R.closeOp(op, {}); PULL();
  }
});

test('번호를 빌려주는 조건(순수) — 회차가 번호를 모르고, 점검이 원장의 값으로 들어갔고(옛 회차처럼 모르면 그렇다고 본다), 같은 주소에서 확인한 것일 때만 · 볼 계정의 줄만', async () => {
  const k = 'idrac:lend'; const ep = (h, u) => JSON.stringify({ k: 'idrac', c: 'idrac', h, p: 0, ...(u ? { u } : {}) }); const put = (a, cur, e) => db.run("INSERT INTO ledger (key, account, phase, cur, cur_ep, updated_at) VALUES (?, ?, 'verified', ?, ?, 1)", k, a, cur, e);
  put('root', 'x', ep('https://10.97.9.1', 'taglend1')); put('old', null, ep('https://10.97.9.2', 'taglend2')); const t = (host, combo, uuid) => ({ key: k, channel: 'idrac', login_account: 'root', ref: JSON.stringify({ host: `https://${host}`, ...(uuid ? { uuid } : {}) }), combo: combo && JSON.stringify(combo) });
  assert.deepEqual([L.lentNumber(db, t('10.97.9.1', null)), L.lentNumber(db, t('10.97.9.1', { a: 'root', fp: 'f' })), L.lentNumber(db, t('10.97.9.1', { a: 'root', fp: 'f', own: true }))], ['taglend1', 'taglend1', 'taglend1']);
  assert.deepEqual([L.lentNumber(db, t('10.97.9.1', { a: 'root', fp: 'f', own: false })), L.lentNumber(db, t('10.97.9.1', null, 'taglend1')), L.lentNumber(db, t('10.97.9.3', null)), L.lentNumber(db, t('10.97.9.2', null))], ['', '', '', ''], '다른 값으로 들어감 · 회차가 안다 · 다른 주소 · 다른 계정의 줄');
  const as = (login, host, combo = null) => ({ ...t(host, combo), login_account: login }); assert.equal(L.lentNumber(db, as('old', '10.97.9.2')), '', '지금 값이 없는 줄');
  put('svc', 'y', ep('https://10.97.9.1', 'taglend3')); const own = { a: 'root', fp: 'f', own: false };   // 재검증은 볼 계정의 것 — 로그인 계정이 아니어도 · 점검이 무엇으로 들어갔든
  assert.deepEqual([L.lentNumber(db, as('root', '10.97.9.1')), L.lentNumber(db, as('root', '10.97.9.1', own), ['svc']), L.lentNumber(db, as('root', '10.97.9.1', own), ['없음']), L.lentNumber(db, as(null, '10.97.9.1'))], ['taglend1', 'taglend3', '', '']); db.run('DELETE FROM ledger WHERE key = ?', k);
});

test('원장의 값을 열지 못하거나 다른 주소에서 확인한 서버는 원장의 값으로 들어간 것이 아니다 · 원장에 값이 없던 서버는 표시하지 않는다', { timeout: 60_000 }, async () => {
  const [a, b] = [addI('OW1', '10.97.4.1'), addI('OW2', '10.97.4.2')]; const op0 = await run('열-0', [a]); await close(op0); const p = fleet.get('10.97.4.1').root; db.run("UPDATE ledger SET cur = 'enc:v1:broken' WHERE key = ?", a);
  const op = (await mk('열-1', [a, b], { candidates: [p, 'OLD-1'] })).id; await wait(R.startPrecheck(op)); assert.deepEqual([(await row(op, a)).preState, own(op, a)], ['pending', false]); assert.deepEqual([(await row(op, b)).preState, own(op, b)], ['pending', undefined]); await R.closeOp(op, { cancel: true });
  const c = addI('OW3', '10.97.4.3'); const op2 = await run('열-2', [c]); await close(op2); IDR.removeServer('OW3'); addI('OW3', '10.97.4.4'); const op3 = (await mk('열-3', [c])).id; await wait(R.startPrecheck(op3)); assert.deepEqual([(await row(op3, c)).preState, own(op3, c)], ['pending', false]); await R.closeOp(op3, { cancel: true });
});

/* ── 엣지가 스스로 아는 장비 ── */
test('회차도 중앙도 번호를 모르는데 맡은 엣지는 새 장비를 이미 읽었다 — 앞 장비에서 확인한 비밀번호를 넣지 않는다 · 엣지도 모르면 넣는다', { timeout: 60_000 }, async () => {
  let n = 0; guard = N.edgeDeviceGuard;
  try {
    for (const knows of [true, false]) {
      n += 1; const ip = `10.97.5.${n}`; const id = `EB${n}`; const k = addI(id, ip, { vcenterId: 'vcE', serviceTag: `TAGE${n}A` }); PULL(id, ip, `TAGE${n}A`); const op0 = await run(`엣-${n}`, [k]); await close(op0); const p0 = fleet.get(ip).root; assert.equal(epU(k), `tage${n}a`);
      off += 30 * HR; IDR.removeServer(id); PULL(); addI(id, ip, { vcenterId: 'vcE', password: 'FACT-9' }); fleet.set(ip, { root: 'FACT-9' }); if (knows) read(id, `TAGE${n}B`); const f = await N.edgeDeviceGuard(); assert.deepEqual(f(`https://${ip}`, ''), { why: '', tag: knows ? `tage${n}b` : '' }); assert.equal(f(`https://${ip}`, 'TAGZZ9').why, knows ? 'split' : '');
      const op = (await mk(`엣-${n}-둘`, [k], { candidates: ['FACT-9'] })).id; sent.length = 0; await wait(R.startPrecheck(op)); assert.deepEqual([(await row(op, k)).preState, to(ip, p0)], ['pending', knows ? 0 : 1], knows ? '앞 장비의 비밀번호가 새 장비로 갔다' : ''); await R.closeOp(op, { cancel: true }); V.removeInventory(id);
    }
  } finally { guard = async () => () => ({ why: '', tag: '' }); }
});

test('엣지의 확인 — 회차가 모르면 중앙이 아는 번호로 견준다 · 중앙이 아는 번호를 엣지의 것으로 덮지 않는다', async () => {
  const went = []; const ask = async (t) => { const got = []; await W.runPwRotateJob({ kind: 'verify', ttlMs: 60_000, args: { targets: [{ key: 'idrac:x', host: 'https://10.97.6.1', ...t }] } }, { _deviceGuard: async () => (h, d) => { went.push(d); return { why: d && d !== 'tagme' ? 'split' : '', tag: 'tagme' }; }, _runBatch: async ({ targets: ts }, { still }) => { for (const x of ts) { await still(x.key); got.push([x.hold || '', x.recDev || '', x.dev]); } return []; } }); return got[0]; };
  assert.deepEqual(await ask({ dev: '' }), ['', 'tagme', '']); assert.deepEqual(await ask({ dev: '', recDev: 'tagme' }), ['', 'tagme', '']); assert.deepEqual(await ask({ dev: '', recDev: 'tagold' }), ['split', 'tagold', '']); assert.deepEqual(await ask({ dev: 'tagme' }), ['', '', 'tagme']); assert.deepEqual(await ask({ dev: 'tagold', recDev: 'tagme' }), ['split', 'tagme', 'tagold']); assert.deepEqual(went, ['', 'tagme', 'tagold', 'tagme', 'tagold']);
});

/* ── 말하다가 멈춘 자리 ── */
test('말하던 장비가 말하지 않아 한 번 멈춘 자리 — 사람이 다시 눌러 들어가기 전에는 다른 회차의 자동 재검증도 멈춘다 · 들어가면 푼다 · 그 뒤에 태그를 적거나 읽어도 푼다(중앙 · 엣지)', { timeout: 90_000 }, async () => {
  let n = 0; const auto = async (op) => { db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifiedAt', 1) WHERE id != ? AND json_extract(cfg, '$.reverifiedAt') IS NULL", op); db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifyTry', NULL, '$.reverifiedAt', NULL) WHERE id = ?", Date.now() - 1000, op); sent.length = 0; await R.tick(); for (let i = 0; i < 400 && R.isRunning(op); i += 1) await pause(5); return sent.length; };
  for (const vc of ['vcC', 'vcE']) {
    n += 1; const ip = `10.97.7.${n}`; const id = `QT${n}`; const exec = vc === 'vcE' ? 'edge:Edge-A' : 'local'; const k = addI(id, ip, { vcenterId: vc, serviceTag: 'TAGQA' }); fleet.get(ip).tag = 'TAGQA'; const rd = (t) => (vc === 'vcE' ? PULL(id, ip, t) : read(id, t)); rd('TAGQA'); const op1 = await run(`조-${n}`, [k]); await close(op1); const p = fleet.get(ip).root; rd('TAGQA');
    off += HR; fleet.set(ip, { root: 'FACT-9' }); const op2 = (await mk(`조-${n}-둘`, [k], { candidates: ['FACT-9'] })).id; sent.length = 0; await wait(R.startPrecheck(op2)); assert.match((await row(op2, k)).detail, SILENT); assert.equal(to(ip), 0); await R.closeOp(op2, { cancel: true });
    off += HR; assert.equal(await auto(op1), 0, `${vc}: 사람이 다시 누르지 않았는데 앞 장비의 비밀번호가 나갔다`); assert.match((await row(op1, k)).detail, SILENT); off += HR; assert.equal(await auto(op1), 0, '둘째 주기');
    const said = () => DN.saidOf(db)(exec, `https://${ip}`); assert.equal(said()?.tag, '');
    // 엣지가 묻는다는 것을 잊은 채 만든 묶음(포탈을 다시 켬)도 엣지가 가져갈 때 멈출 근거를 싣는다
    if (vc === 'vcE') { off += HR; on = false; await pause(15); DN.noteAsks('Edge-A', false); const w = auto(op1); await pause(30); on = true; assert.equal(await w, 0, '묻고도 말하지 않은 장비에 넣었다'); }
    IDR.updateServer(id, { serviceTag: '' }); off += HR; assert.equal(await auto(op1), 0, '태그 칸을 비운 것은 그 장비가 무엇인지 말해 주지 않는다'); off += HR; hook.login = async () => 'unreachable'; await reverify(op1); hook.login = null; assert.equal(said()?.tag, '', '들어가지 못했는데 표지를 걷었다'); fleet.set(ip, { root: p }); off += HR; sent.length = 0; await reverify(op1); assert.equal(to(ip, p), 1, '사람이 다시 누르면 기록으로 판정한다'); assert.equal(said(), null, '들어갔는데 표지가 남았다'); off += HR; assert.equal(await auto(op1), 1, '같은 장비인데 자동 재검증이 멈춰 있다');
    // 멈춘 뒤에 태그를 적거나 읽었다 — 기록이 새 것이라 멈추지 않는다
    fleet.get(ip).tag = 'TAGQA'; sent.length = 0; await reverify(op1); delete fleet.get(ip).tag; off += HR; await reverify(op1); assert.equal(said()?.tag, ''); off += HR; assert.equal(await auto(op1), 0); off += HR; rd('TAGQA'); assert.equal(await auto(op1), 1, '그 뒤에 읽은 태그가 있는데 멈춰 있다'); PULL();
  }
});

test('말하지 않았다는 표지만 거둔다 — 그 사이 다른 회차가 들은 태그는 지우지 않는다', async () => {
  const h = 'https://10.97.7.9'; DN.noteSaid(db, 'local', h, 'tagqz', 200); DN.noteSaid(db, 'local', h, '', 100); DN.forgetQuiet(db, 'local', h); assert.equal(DN.saidOf(db)('local', h)?.tag, 'tagqz'); DN.noteSaid(db, 'local', h, '', 300); DN.forgetQuiet(db, 'local', h); assert.equal(DN.saidOf(db)('local', h), null);
});

/* ── 번호를 방금 안 서버의 안내 ── */
const REFUSED = /^점검 안 함 — 넣어 볼 값이 모두 이 서버에서 거부된 적이 있습니다\(거부된 값은 다시 넣지 않습니다 — 지금 비밀번호를 후보로 넣어 새 회차를 만드세요\. 그 값도 거부된 적이 있으면 서버에서 다른 값으로 바꾼 뒤에 하세요\)$/;
test('넣을 후보가 없던 서버의 번호를 방금 알았다 — 그 번호로 고를 후보가 있을 때만 ‘다시 점검하면’ 이라고 한다', { timeout: 60_000 }, async () => {
  let n = 0;
  for (const known of [true, false]) {   // known = 앞 장비의 번호가 적힌 거부(새 장비에는 다시 넣을 수 있다) · 아니면 이 주소에서 거부된 것
    n += 1; const ip = `10.97.8.${n}`; const id = `LT${n}`; const k = addI(id, ip, known ? { serviceTag: 'TAGOLDA' } : {}); fleet.set(ip, { root: 'NOPE-1' }); if (known) fleet.get(ip).tag = 'TAGOLDA'; const op1 = (await mk(`안-${n}`, [k])).id; await wait(R.startPrecheck(op1)); assert.equal((await row(op1, k)).preState, 'mismatch'); await R.closeOp(op1, { cancel: true });
    off += M; IDR.removeServer(id); db.run('DELETE FROM said'); addI(id, ip); fleet.set(ip, { root: 'OLD-1', tag: 'TAGNEWB' }); const op = (await mk(`안-${n}-둘`, [k])).id; sent.length = 0; await wait(R.startPrecheck(op)); const t = await row(op, k); assert.deepEqual([t.preState, t.reason, to(ip)], ['mismatch', 'no-candidate', 0]);
    if (known) assert.match(t.detail, /^점검 안 함 — 이 장비의 번호를 방금 알았습니다\(다시 점검하면 이 장비에 맞는 후보를 고릅니다\)$/); else assert.match(t.detail, REFUSED);
    await wait(R.startPrecheck(op)); const u = await row(op, k); assert.equal(u.preState, known ? 'pending' : 'mismatch', '안내대로 한 결과'); if (known) assert.equal(u.detail || '', ''); else assert.match(u.detail, REFUSED, '다시 점검하자 까닭이 사라졌다'); await R.closeOp(op, { cancel: true });
  }
  const e = addI('LT9', '10.97.8.9'); fleet.set('10.97.8.9', { root: 'HAND', tag: '' }); const none = (await mk('안-없음', [e], { candidates: [] })).id; await wait(R.startPrecheck(none)); const x = await row(none, e); assert.deepEqual([x.preState, x.reason, x.detail || ''], ['mismatch', 'no-candidate', ''], '넣어 볼 값이 없던 서버 — 거부된 적이 있다고 하지 않는다'); await R.closeOp(none, { cancel: true });
  // 고를 후보는 있지만 이 장비의 한 시간 시도가 다 찼다 — 다시 점검하면(시간이 지나면) 넣는다
  const ip = '10.97.8.3'; const again = async (name, tag, box, cands) => { IDR.removeServer('LT3'); db.run('DELETE FROM said'); const k = addI('LT3', ip, tag ? { serviceTag: tag } : {}); fleet.set(ip, { root: 'HAND', tag: box }); const op = (await mk(name, [k], { candidates: cands })).id; await wait(R.startPrecheck(op)); const t = await row(op, k); await R.closeOp(op, { cancel: true }); return t; };
  await again('안-찬1', 'TAGOLDA', 'TAGOLDA', ['C-1']); off += 2 * HR; await again('안-찬2', 'TAGNEWB', 'TAGNEWB', ['C-2', 'C-3']); sent.length = 0; const t = await again('안-찬3', '', 'TAGNEWB', ['C-1', 'C-2', 'C-3']); assert.deepEqual([t.reason, to(ip)], ['no-candidate', 0], t.detail); assert.match(t.detail, /다시 점검하면 이 장비에 맞는 후보를 고릅니다/);
});

/* ── 엣지의 줄 ── */
test('포탈을 다시 켜 엣지가 묻는다는 것을 잊은 뒤의 첫 묶음 — 엣지가 가져갈 때 알게 되면 그 의심을 실어 준다 · 이미 가져간 뒤면 내주지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.97.10.1'; const k = addI('RS1', ip, { vcenterId: 'vcE', serviceTag: 'TAGRS1' }); fleet.get(ip).tag = 'TAGRS1'; PULL('RS1', ip, 'TAGRS1'); const op0 = await run('재-0', [k]); await close(op0); off += HR; PULL('RS1', ip, 'TAGRS1'); const op = (await mk('재-1', [k])).id;
  on = false; await pause(15); DN.noteAsks('Edge-A', false); const p = R.startPrecheck(op); await pause(20); on = true; jobs.length = 0; await wait(p); assert.deepEqual([(await at(op, k))[1], jobs.length], ['pending', 1], (await row(op, k)).detail); assert.equal(jobs[0].args.targets[0].hold, 'silent', '묻고도 말하지 않으면 멈출 근거를 싣지 않았다');
  // 말하지 않게 됐으면 그 묶음에서 멈춘다
  delete fleet.get(ip).tag; on = false; await pause(15); DN.noteAsks('Edge-A', false); const q = R.startPrecheck(op, { all: true }); await pause(20); on = true; sent.length = 0; await wait(q); assert.equal(to(ip), 0); assert.match((await row(op, k)).detail, SILENT);
  // 묻지 않는 엣지가 가져간 뒤에 묻는다는 것을 알았다 — 이미 나간 묶음에는 실을 수 없다
  fleet.get(ip).tag = 'TAGRS1'; db.run('DELETE FROM said'); DN.noteSaid(db, 'edge:Edge-A', `https://${ip}`, 'tagrs1', Date.now()); on = false; await pause(15); asks = false; DN.noteAsks('Edge-A', false); between = async () => { DN.noteAsks('Edge-A', true); }; const s = R.startPrecheck(op, { all: true }); await pause(20); on = true; jobs.length = 0; sent.length = 0;
  try { await wait(s); } finally { asks = true; } assert.deepEqual([jobs.length, to(ip)], [0, 0], '의심을 싣지 못한 묶음을 시작했다'); assert.match(await note(op), /기다리는 사이/); await wait(R.startPrecheck(op, { all: true })); assert.equal((await at(op, k))[1], 'pending'); await R.closeOp(op, { cancel: true }); PULL();
});

/* ── 닫은 회차의 검증 ── */
test('엔진 — 경유 계정이 들어가지 못하면(거부 · 비밀번호 로그인을 받지 않음 · 끊음) 닫은 회차만 같은 자리에서 직접 확인한다 · 서버 단위의 까닭은 넣지 않는다(리눅스 · 윈도)', async () => {
  for (const [family, linux] of [['linux', true], ['windows', false]]) for (const [why, falls] of [['reject', true], ['nopw', true], ['error', true], ['hostkey', false], ['unreachable', false], ['timeout', false], ['lockout', false]]) for (const then of [true, false]) {
    const did = []; const ch = { kind: linux ? 'ssh' : 'winrm', tellsPw: true, validateNeedsLogin: !linux, async open(_t, a, _p, o) { did.push(`open:${a}`); if (why === 'reject') o?.onPw?.(); return { login: why }; }, async validate(_t, a, _p, o) { did.push(`direct:${a}`); o?.onPw?.(); return 'ok'; } };
    const r = await EN.verifyTarget(ch, { key: 'k', family, verify: [{ account: 'svc', value: 'NEW', direct: false }], via: { account: 'adm', value: 'OLD' }, ...(then ? { thenDirect: true } : {}) }); const label = `${family} ${why} ${then}`;
    assert.deepEqual(did, then && falls ? ['open:adm', 'direct:svc'] : ['open:adm'], label); assert.equal(r.accounts[0].state, then && falls ? 'changed' : 'verify-pending', label);
  }
  const did = []; const ac = new AbortController(); const ch = { kind: 'ssh', tellsPw: true, async open() { ac.abort(); return { login: 'reject' }; }, async validate() { did.push('direct'); return 'ok'; } }; await EN.verifyTarget(ch, { key: 'k', family: 'linux', verify: [{ account: 'svc', value: 'NEW', direct: false }], via: { account: 'adm', value: 'OLD' }, thenDirect: true }, { signal: ac.signal }); assert.deepEqual(did, [], '시한이 지났는데 비밀번호를 하나 더 넣었다');
});

/** root 의 새 값만 결과를 모르는 회차 — 로그인 계정은 사람이 따로 바꿨다. noRoot = root 의 직접 로그인을 막아 둔 서버. */
async function handed(name, ip, { closed = true, noRoot = false, vc = 'vcC', kept = true } = {}) {
  const k = addB(name, ip, { vcenterId: vc, ...(vc === 'vcE' ? { agent: 'Edge-A' } : {}) }); fleet.set(ip, { admin: 'OLD-1', root: 'OLD-1' }); const news = new Set(); hook.change = async (_h, _a, v) => { news.add(v); return true; }; hook.login = (_h, _a, p) => (news.has(p) ? 'unreachable' : null);
  const op = await run(`손-${name}`, [k], { accounts: { linuxLogin: ['admin'], root: true, loginSelf: false } }); hook.change = null; if (!kept) db.run('DELETE FROM op_cands WHERE op_id = ?', op); if (closed) await R.closeOp(op, {}); fleet.get(ip).admin = 'HAND-3'; let inside = false; hook.login = noRoot ? (_h, a, p) => { if (a === 'admin') { inside = p === fleet.get(ip).admin; return null; } return inside ? null : 'reject'; } : null; sent.length = 0; return [op, k];
}
test('닫은 회차의 검증 — 로그인 계정의 비밀번호를 사람이 따로 바꿨으면 한 번에 직접 확인한다 · 열린 회차는 전처럼 기다린다 · 판정하지 못하면 해 본 것을 말한다', { timeout: 60_000 }, async () => {
  const [a, ka] = await handed('HD1', '10.97.11.1'); await go(() => R.startVerify(a, {})); assert.deepEqual([who(), (await row(a, ka)).state], [['admin', 'root'], 'changed']);
  const [b, kb] = await handed('HD2', '10.97.11.2', { closed: false }); await go(() => R.startVerify(b, {})); let t = await row(b, kb); assert.deepEqual([who(), t.state], [['admin'], 'verify-pending']); assert.match(t.detail, /로그인 계정\(admin\)의 비밀번호가 거부되어 나머지 계정을 보지 못했습니다\(서버에서 그 계정을 사전 점검에서 들어간 비밀번호로 맞추고 60분 뒤 다시 검증하세요\. 바뀌지 않은 서버면 ‘미변경으로…’ 로 정리하세요\)$/); await R.closeOp(b, {});
  const [c, kc] = await handed('HD3', '10.97.11.3', { noRoot: true }); const TRIED = /^검증 못 함 — 로그인 계정\(admin\)의 비밀번호가 거부되어 그 계정을 거치지 않고 확인해 보았지만 판정하지 못했습니다\(서버에서 그 계정을 사전 점검에서 들어간 비밀번호로 맞추고 60분 뒤 다시 검증하세요/;
  for (const want of [['admin', 'root'], ['root']]) { sent.length = 0; await go(() => R.startVerify(c, {})); t = await row(c, kc); assert.deepEqual([who(), t.state], [want, 'verify-pending']); assert.match(t.detail, TRIED); } hook.login = null;
  const [f, kf] = await handed('HD7', '10.97.11.7', { vc: 'vcE', noRoot: true }); asks = false; await pause(15); try { await go(() => R.startVerify(f, {})); sent.length = 0; await go(() => R.startVerify(f, {})); t = await row(f, kf); assert.deepEqual([who(), t.state], [['root'], 'verify-pending']); assert.match(t.detail, TRIED, '옛 엣지여도 막힌 경유를 빼고 보냈으면 확인해 본 것이다'); } finally { asks = true; hook.login = null; }
  const [e, ke] = await handed('HD5', '10.97.11.5', { vc: 'vcE' }); await go(() => R.startVerify(e, {})); assert.deepEqual([who(), (await row(e, ke)).state], [['admin', 'root'], 'changed'], '엣지가 맡은 서버');
  // 재검증은 다르다 — 로그인 계정이 거부되면 다른 계정에 직접 넣어 보지 않는다
  const h = addB('HD6', '10.97.11.6'); fleet.set('10.97.11.6', { admin: 'OLD-1', root: 'OLD-1' }); const op6 = await run('손-HD6', [h], { accounts: { linuxLogin: ['admin'], root: true, loginSelf: true } }); await R.closeOp(op6, {}); assert.equal((await row(op6, h)).state, 'changed'); fleet.get('10.97.11.6').admin = 'HAND-3'; off += HR; sent.length = 0; await reverify(op6); assert.deepEqual([...new Set(who())], ['admin']);
  // 옛 엣지는 같은 자리에서 직접 확인하지 않는다 — 한 번 더 누르면 막힌 경유를 빼고 보낸다
  const [d, kd] = await handed('HD4', '10.97.11.4', { vc: 'vcE' }); assert.equal((await row(d, kd)).state, 'verify-pending', (await row(d, kd)).detail); asks = false; reply = async (j, r) => ({ ...r, results: j.args.targets.map((x) => ({ key: x.key, state: 'verify-pending', accounts: [{ account: 'root', login: 'error', state: 'verify-pending' }], via: { account: 'admin', login: 'reject' } })) }); await pause(15);
  try { await go(() => R.startVerify(d, {})); t = await row(d, kd); assert.match(t.detail, /나머지 계정을 보지 못했습니다\(곧 다시 누르면 그 계정을 거치지 않고 확인해 봅니다\)/); reply = null; await go(() => R.startVerify(d, {})); assert.equal((await row(d, kd)).state, 'changed'); assert.equal(jobs.at(-1).args.targets[0].via ?? null, null); } finally { asks = true; reply = null; }
});

/** root 는 바뀌었고, 로그인 계정에 새 값을 보내는 도중 포탈이 다시 켜졌다(그 계정은 바뀌지 않았다). */
async function stopAtAdmin(op) {
  let hit; const reached = new Promise((r) => { hit = r; }); hook.change = async (h, a, v) => { if (a === 'root') { fleet.get(h).root = v; return true; } hit(); return new Promise(() => {}); };
  const st = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...x) => { const t = st(f, ms, ...x); if (ms >= M) t.unref(); return t; };   // 버려진 실행의 시한이 시험을 붙잡지 않게
  R.startWave(op, { by: 'a', ackAttention: true }).then((x) => x.done).catch(() => null); await reached; globalThis.setTimeout = st; await pause(30); R._resetRunnerForTest(); await R.recover(); hook.change = null;
}
test('로그인 계정의 새 비밀번호가 거부됐다 — 넣어 볼 앞 비밀번호가 남아 있을 때만 ‘다시 누르면’ 이라고 하고, 이 포탈에 앞 비밀번호가 없으면 거부했다고 하지 않는다', { timeout: 60_000 }, async () => {
  let n = 0; for (const has of [true, false]) {
    n += 1; const ip = `10.97.12.${n}`; const k = addB(`SO${n}`, ip); fleet.set(ip, { admin: 'OLD-1', root: 'OLD-1' }); const op = (await mk(`닫-${n}`, [k], { accounts: { linuxLogin: ['admin'], root: true, loginSelf: true } })).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' });
    await stopAtAdmin(op); await R.closeOp(op, {}); fleet.get(ip).admin = 'HAND-3'; if (!has) db.run('DELETE FROM op_cands WHERE op_id = ?', op);   // 앞 판이 닫은 회차 — 후보가 모두 지워졌다
    let inside = false; hook.login = (_h, a, p) => { if (a === 'admin') { inside = p === fleet.get(ip).admin; return null; } return inside ? null : 'reject'; }; await go(() => R.startVerify(op, {})); const t = await row(op, k);
    if (has) { assert.equal(t.state, 'sent'); assert.match(t.detail, /admin 의 새 비밀번호는 거부됐습니다\(다시 누르면 앞 비밀번호로 들어가 나머지 계정을 확인합니다\)/); sent.length = 0; await go(() => R.startVerify(op, {})); const u = await row(op, k); assert.equal(u.state, 'check'); assert.match(u.detail, /로그인 계정\(admin\)이 새 비밀번호도 앞 비밀번호도 거부했습니다\(서버에서/); sent.length = 0; await go(() => R.startVerify(op, {})); assert.deepEqual(who(), ['root'], '막힌 로그인 값을 다시 넣었다'); const w = await row(op, k); assert.equal(w.state, 'check'); assert.match(w.detail, /새 비밀번호도 앞 비밀번호도 거부했습니다\(서버에서/, '보냈는데 이번에는 보내지 않았다고 했다'); } else { assert.equal(t.state, 'check'); assert.match(t.detail, /로그인 계정\(admin\)이 새 비밀번호를 거부했고 이 포탈에는 그 앞 비밀번호가 없습니다\(서버에서 그 계정을 새 비밀번호로/); assert.doesNotMatch(t.detail, /다시 누르면/); }
    hook.login = null;
  }
  // 넣어 볼 앞 비밀번호가 원장에 하나 있지만 점검 때 이미 거부된 것이다(원장의 값이 틀려 다른 후보로 들어간 서버 · 앞 판이 닫아 후보가 지워짐) — ‘다시 누르면’ 이라고 하지 않는다
  const ip = '10.97.12.3'; const k = addB('SO3', ip); fleet.set(ip, { admin: 'OLD-1', root: 'OLD-1' }); const cfg = { accounts: { linuxLogin: ['admin'], root: true, loginSelf: true } }; const op0 = await run('닫-3', [k], cfg); await close(op0); fleet.set(ip, { admin: 'HAND-2', root: 'HAND-2' });
  const op = (await mk('닫-4', [k], { ...cfg, candidates: ['HAND-2'] })).id; await wait(R.startPrecheck(op)); assert.equal((await row(op, k)).preState, 'pending', (await row(op, k)).detail); await R.makePlan(op, {}, { by: 'a' }); await stopAtAdmin(op); await R.closeOp(op, {}); db.run('DELETE FROM op_cands WHERE op_id = ?', op); fleet.get(ip).admin = 'HAND-3';
  let inside = false; hook.login = (_h, a, p) => { if (a === 'admin') { inside = p === fleet.get(ip).admin; return null; } return inside ? null : 'reject'; }; await go(() => R.startVerify(op, {})); hook.login = null; const t = await row(op, k); assert.equal(t.state, 'check', t.detail); assert.match(t.detail, /로그인 계정\(admin\)이 새 비밀번호도 앞 비밀번호도 거부했습니다\(서버에서/); assert.doesNotMatch(t.detail, /다시 누르면/);
  // 앞 비밀번호로 이미 들어가 봤으면(root 를 판정하지 못함) 다시 누르라고 되풀이하지 않는다
  const kb = addB('SO4', '10.97.12.4'); fleet.set('10.97.12.4', { admin: 'OLD-1', root: 'OLD-1' }); const opb = (await mk('닫-5', [kb], cfg)).id; await wait(R.startPrecheck(opb)); await R.makePlan(opb, {}, { by: 'a' }); await stopAtAdmin(opb); hook.login = (_h, a) => (a === 'root' ? 'unknown' : null); const texts = []; for (let i = 0; i < 3; i += 1) { if (i === 2) off += 2 * HR; sent.length = 0; await go(() => R.startVerify(opb, {})); const memo = (await row(opb, kb)).detail; texts.push([who()[0], sent[0][2] === 'OLD-1', /다시 누르면 앞 비밀번호로/.test(memo), /root 의 새 비밀번호가 맞는지 판정하지 못했습니다/.test(memo)]); } hook.login = null; assert.deepEqual(texts, [['admin', false, true, false], ['admin', true, false, true], ['admin', true, false, true]], '시도 창이 지나도 들어가 본 앞 비밀번호가 먼저다');
});

/* ── 물음의 때 · 빈 답 · 기록 ── */
test('장비가 답한 때는 묻기 시작한 때다 — 도중에 수집이 새 장비를 읽었으면 그쪽이 앞선다 · 재검증은 대상 기록을 고치지 않는다 · 넣을 후보가 없으면 답을 못 받아도 까닭은 그대로다', { timeout: 60_000 }, async () => {
  const ip = '10.97.13.1'; const k = addI('AT1', ip, { serviceTag: 'TAGAT1' }); fleet.get(ip).tag = 'TAGAT1'; read('AT1', 'TAGAT1', Date.now() - M); const op = await run('물은때', [k], { during: async () => { await pause(15); read('AT1', 'TAGAT9'); await pause(15); } }); assert.equal((await row(op, k)).state, 'changed');
  const t = db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', op, k); const idx = await N.nowIndex(db); assert.deepEqual([idx.at(t)?.ep?.u, N.whyNot(idx, t)], ['tagat9', 'device']); fleet.set(ip, { root: 'NEW-BOX' }); sent.length = 0; for (let i = 0; i < 3; i += 1) await reverify(op); assert.equal(to(ip), 0, '앞 장비의 비밀번호가 새 장비로 갔다');
  const ip2 = '10.97.13.2'; const m = addI('AT2', ip2); const op2 = await run('기록', [m]); await close(op2); const ref = () => db.get('SELECT ref FROM op_targets WHERE op_id = ?', op2).ref; const was = ref(); fleet.get(ip2).tag = 'TAGAT2'; sent.length = 0; await reverify(op2); assert.equal(to(ip2), 1); assert.equal(ref(), was);
  const ip3 = '10.97.13.3'; const q = addI('AT3', ip3); fleet.set(ip3, { root: 'NOPE-1' }); const op3 = (await mk('빈-1', [q])).id; await wait(R.startPrecheck(op3)); await R.closeOp(op3, { cancel: true }); fleet.get(ip3).miss = 'unreachable'; const op4 = (await mk('빈-2', [q])).id; asked.length = 0; await wait(R.startPrecheck(op4)); assert.deepEqual([asked.length, (await at(op4, q))[1], (await row(op4, q)).reason], [1, 'mismatch', 'no-candidate']); await R.closeOp(op4, { cancel: true });
});

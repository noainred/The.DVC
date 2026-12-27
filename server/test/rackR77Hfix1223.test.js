/**
 * 랙 실장도 77회차 S 축 ④ — iDRAC 에는 비밀번호를 넣기 전에 **장비에게** 태그를 묻는다(`engine.js askDevice` · `chIdrac.js ask`). 장비를 바꾼 뒤 등록부 · 수집 기록이 무엇이라고 하든 장비의 답이 앞선다:
 *   들었다 → 회차가 아는 번호와 다르면 아무것도 넣지 않는다 · 말하지 않는다 → 기록으로 판정한다(전과 같다) · 못 들었다 → 넣지 않고 닿지 못함으로 끝낸다. 들은 말은 원장 파일(표 said)에 남아 다음 회차가 맞는 번호로 만들어진다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77h', { edge: 'Edge-A' }); const { S, O, R, L, DB, IDR, fleet, sent, asked, targets, note, run, close, reverify, addI, scan, hold, giveBack, mk, wait } = G;
const T = await import(`${S}/idrac/deviceTag.js`); const V = await import(`${S}/idrac/invCache.js`); const N = await import(`${S}/pwrotate/nowAt.js`); const DN = await import(`${S}/pwrotate/deviceNow.js`); const EN = await import(`${S}/pwrotate/engine.js`); const CI = await import(`${S}/pwrotate/chIdrac.js`); const X = await import(`${S}/pwrotate/exec.js`); const { sanitizeResults } = await import(`${S}/pwrotate/sanitize.js`);
const Q = await import(`${S}/pwrotate/edgeOps.js`); const W = await import(`${S}/agent/pwrotateWorker.js`); const RI = await import(`${S}/collector/remoteInventory.js`); await import(`${S}/bmusage/onboard/refs.js`); const db = await DB.pwDb();
const real = Date.now; let off = 0; Date.now = () => real() + off; const M = 60_000; const HR = 60 * M;
let asks = true; let busy = false; const jobs = [];   // asks = 엣지가 '장비에게 묻는다' 고 밝히는가(옛 엣지는 밝히지 않는다)
const pump = setInterval(async () => {
  if (busy) return; busy = true;
  try { for (const j of Q.takeEdgeJobs('Edge-A', { startAck: true, asks })) { if (!Q.startEdgeJob(j.id, 'Edge-A').go) continue; jobs.push(j); Q.completeEdgeJob(j.id, 'Edge-A', await W.runPwRotateJob(j, { receivedAt: Date.now(), _syncEdge: async () => null, _deviceGuard: async () => () => ({ why: '', tag: '' }) })); } } finally { busy = false; }
}, 5);
after(() => { Date.now = real; clearInterval(pump); G.done(); });
const row = async (op, k) => (await targets(op)).get(k); const to = (ip, pw) => sent.filter(([h, , p]) => h === ip && (pw === undefined || p === pw)).length; const said = (ip, exec = 'local') => DN.saidOf(db)(exec, `https://${ip}`)?.tag || ''; const epU = (k) => JSON.parse(db.get('SELECT cur_ep FROM ledger WHERE key = ?', k).cur_ep).u;
const read = (id, tag, at = Date.now()) => V.setInventory(id, { system: { serviceTag: tag }, collectedAt: at });
const DEVICE = /장비 번호\(서비스 태그나 VM 고유 번호\)가 다릅니다/; const SPLIT = /서비스 태그가 엇갈립니다/;

/* ── 통로의 물음 하나 ── */
test('묻는다 — 비밀번호도 계정 이름도 싣지 않고 서비스 루트를 한 번 읽는다 · 답은 셋이다: 들었다 · 말하지 않는다 · 못 들었다', async () => {
  const hits = []; const answer = (status, body, h = {}) => ({ status, headers: { get: (k) => h[k] ?? null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), json: async () => body, body: null });
  const ask = async (r, host = 'https://10.96.0.1') => { hits.length = 0; const ch = CI.createIdracChannel({ _fetch: async (url, o) => { hits.push([url, o]); if (r instanceof Error) throw r; return r; }, tells: true }); return ch.ask({ key: 'idrac:a', host }, {}); };
  const dell = (tag) => ({ RedfishVersion: '1.4.0', Oem: { Dell: { ServiceTag: tag } } });
  assert.deepEqual(await ask(answer(200, dell(' ABC1234 '))), { tag: 'abc1234' }); assert.equal(hits.length, 1); assert.equal(hits[0][0], 'https://10.96.0.1/redfish/v1/'); assert.deepEqual([hits[0][1].method, Object.keys(hits[0][1].headers), 'onSent' in hits[0][1], hits[0][1].body], ['GET', ['Accept'], false, undefined]);
  for (const silent of [answer(200, {}), answer(200, null), answer(200, dell('')), answer(200, dell('To Be Filled By O.E.M.')), answer(200, dell({ x: 1 })), answer(200, dell(123)), answer(401, {}), answer(403, {}), answer(404, {}), answer(405, {}), Object.assign(new Error('x'), { code: 'BMC_REDIRECT' })]) assert.deepEqual(await ask(silent), { tag: '' }, `${silent.status || silent.code}`);
  for (const [r, miss] of [[answer(500, {}), 'unreachable'], [answer(503, {}), 'unreachable'], [answer(503, {}, { 'retry-after': '5' }), 'lockout'], [answer(429, {}), 'lockout'], [answer(401, {}, { 'retry-after': '60' }), 'lockout'], [answer(200, '<html>'), 'unreachable'], [answer(200, '{"Oem":{"De'), 'unreachable'], [answer(200, `{"a":"${'x'.repeat(70_000)}"}`), 'unreachable'], [Object.assign(new Error('t'), { name: 'TimeoutError' }), 'timeout'], [Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }), 'unreachable']]) assert.deepEqual(await ask(r), { miss }, `${r.status || r.name}`);
  for (const h of ['http://10.96.0.1', '']) { assert.deepEqual(await ask(answer(200, dell('ABC1234')), h), { tag: '' }); assert.equal(hits.length, 0, '평문 주소에는 묻지도 않는다'); }
});
test('시한 — 물음 하나와 로그인 하나가 검증의 대상 시한 안에 든다', () => { assert.ok(CI.ASK_MS + 2 * 20_000 <= X.TARGET_MS.verify, `${CI.ASK_MS}`); });

/* ── 엔진 ── */
const chan = (r) => { const log = []; return { log, ch: { ask: async () => { log.push('ask'); if (r instanceof Error) throw r; return r; }, open: async (_t, a, p) => { log.push(`open:${p}`); return { login: p === 'GOOD' ? 'ok' : 'reject', session: { persistent: false, family: 'device', probe: async () => ({ uid: 0, escalation: 'root', accounts: { root: 'local' }, uses: {} }), change: async () => { log.push('change'); return { ok: true }; }, close: async () => {} } }; }, validate: async (_t, a, p) => { log.push(`check:${p}`); return 'ok'; } } }; };
const tgt = (x = {}) => ({ key: 'idrac:a', family: 'device', channel: 'idrac', host: 'https://10.96.0.1', dev: 'taga', tries: [{ account: 'root', fp: 'f1', value: 'GOOD' }], probeAccounts: ['root'], want: { extra: [] }, plan: { root: 'NEW' }, opts: {}, ...x });
const go = async (r, x, mode = 'precheck') => { const c = chan(r); const heard = []; const h = { onDevice: (t) => heard.push(t) }; const res = mode === 'verify' ? await EN.verifyTarget(c.ch, { ...tgt(x), verify: [{ account: 'root', value: 'NEW', direct: true }] }, h) : await EN.runTarget(c.ch, tgt(x), mode, h); return { ...res, log: c.log, heard }; };

test('들었다 — 회차가 아는 장비면 그대로 하고(기록이 의심스러워도) · 다르면 아무것도 넣지 않는다', async () => {
  for (const mode of ['precheck', 'change', 'verify']) {
    let r = await go({ tag: 'taga' }, {}, mode); assert.equal(r.skip, undefined, mode); assert.ok(r.log.length > 1); assert.equal(r.log.filter((x) => x === 'ask').length, 1, '한 대상에 한 번만 묻는다'); assert.deepEqual(r.heard, ['taga']);
    r = await go({ tag: 'taga' }, { hold: 'split' }, mode); assert.equal(r.skip, undefined, '장비의 답이 기록보다 앞선다'); assert.ok(r.log.length > 1);
    r = await go({ tag: 'tagb' }, {}, mode); assert.deepEqual([r.skip, r.log, r.heard, r.state], ['device', ['ask'], ['tagb'], undefined], mode);
  }
});
test('들었다 — 회차가 번호를 모르면 다른 장비에서 확인한 값만 빼고, 뺐다고 알린다 · 남는 것이 없으면 점검은 넣을 후보가 없는 것이고 변경은 다른 장비다', async () => {
  const v = (fp, value, u) => ({ account: 'root', fp, value, ...(u ? { u } : {}) }); const b = { tag: 'tagb' };
  let r = await go(b, { dev: '', tries: [v('1', 'OLD', 'taga'), v('2', 'GOOD')] }); assert.deepEqual(r.log.slice(0, 2), ['ask', 'open:GOOD']); assert.deepEqual([r.skip, r.aside], [undefined, true]);
  r = await go(b, { dev: '', tries: [v('1', 'GOOD', 'tagb')] }); assert.deepEqual([r.skip, r.aside], [undefined, undefined]); assert.ok(r.log.includes('open:GOOD'));
  r = await go(b, { dev: '', tries: [v('1', 'OLD', 'taga')] }); assert.deepEqual([r.skip, r.log, r.state, r.reason, r.aside], [undefined, ['ask'], 'mismatch', 'no-candidate', true]); r = await go(b, { dev: '', tries: [v('1', 'OLD', 'taga')] }, 'change'); assert.deepEqual([r.skip, r.log], ['device', ['ask']]);
  r = await go(b, { dev: '', tries: [] }); assert.deepEqual([r.skip, r.state, r.reason], [undefined, 'mismatch', 'no-candidate'], '넣을 후보가 없던 서버는 다른 장비가 아니다');
});
test('말하지 않는다 — 기록의 의심이 있으면 그 까닭으로 멈추고, 없으면 전과 같다 · 물을 줄 모르는 통로와 번호 칸이 없는 요청(옛 중앙)도', async () => {
  for (const mode of ['precheck', 'change', 'verify']) {
    for (const why of ['split', 'device', 'edge-unread']) { const r = await go({ tag: '' }, { hold: why }, mode); assert.deepEqual([r.skip, r.log, r.heard], [why, ['ask'], ['']], mode); }
    const r = await go({ tag: '' }, {}, mode); assert.equal(r.skip, undefined); assert.ok(r.log.length > 1);
    const old = await go({ tag: 'tagb' }, { dev: undefined }, mode); assert.equal(old.skip, undefined); assert.equal(old.log.includes('ask'), false, '옛 중앙은 이 결과를 모른다');
  }
  assert.equal((await EN.runTarget({ open: async () => ({ login: 'reject' }) }, tgt({ hold: 'split' }), 'precheck', {})).skip, 'split');
});
test('못 들었다 — 비밀번호를 넣지 않는다: 점검 · 변경은 닿지 못함 · 검증은 검증 대기', async () => {
  for (const [r0, reason, login] of [[{ miss: 'unreachable' }, 'network', 'unreachable'], [{ miss: 'timeout' }, 'timeout', 'unreachable'], [{ miss: 'lockout' }, 'lockout', 'lockout'], [new Error('x'), 'network', 'unreachable']]) {
    for (const mode of ['precheck', 'change']) { const r = await go(r0, { hold: 'split' }, mode); assert.deepEqual([r.skip, r.state, r.reason, r.log, r.attempts], [undefined, 'unreachable', reason, ['ask'], []], mode); }
    const v = await go(r0, {}, 'verify'); assert.deepEqual([v.skip, v.state, v.log, v.accounts], [undefined, 'verify-pending', ['ask'], [{ account: 'root', login, state: 'verify-pending' }]]);
  }
});
test('결과에 실린 태그 — 아는 꼴만 받는다 · 접속하지 않은 결과에도 싣는다 · 시한에 끊겨도 남는다', async () => {
  const s = (r, mode = 'verify') => sanitizeResults(mode, [{ key: 'a', state: 'verify-pending', accounts: [], ...r }], ['a']).get('a'); assert.equal(s({ dev: ' ABC1234 ' }).dev, 'abc1234'); assert.equal(s({ dev: 'ABC1234', state: 'mismatch', attempts: [] }, 'precheck').dev, 'abc1234'); assert.deepEqual(s({ dev: 'ABC1234', skip: 'device' }), { key: 'a', skip: 'device', dev: 'abc1234' });
  for (const bad of [undefined, null, 5, {}, ['ABC1234'], '', 'To Be Filled By O.E.M.']) assert.equal('dev' in s({ dev: bad }), false, JSON.stringify(bad)); assert.ok((s({ dev: 'A'.repeat(5000) }).dev ?? '').length <= 64);
  const out = await X.runBatch({ mode: 'precheck', targets: [{ ...tgt(), key: 'idrac:z' }] }, { _channels: { idrac: { ask: async () => ({ tag: 'taga' }), open: async () => { throw new Error('시험'); } } } }); assert.deepEqual([out[0].dev, out[0].key], ['taga', 'idrac:z']);
});

/* ── 회차 ── */
/** 회차로 A 의 비밀번호를 바꿔 닫고 → 한 시간 뒤 장비를 B(비밀번호 FACT-9)로 교체. ev = 그 사이 등록부에 일어난 일. 재검증과 새 회차가 앞 장비의 비밀번호를 보내는가. */
async function swap(n, ev = async () => {}, { tells = true } = {}) {
  const ip = `10.96.3.${n}`; const id = `SW${n}`; const [A, B] = [`TAGSW${n}A`, `TAGSW${n}B`]; const k = addI(id, ip, { serviceTag: A }); read(id, A); fleet.get(ip).tag = tells ? A : ''; const op = await run(`sw-${n}`, [k]); await close(op); assert.equal((await row(op, k)).state, 'changed'); const pw = fleet.get(ip).root;
  off += HR; const box = () => { fleet.set(ip, { root: 'FACT-9', tag: tells ? B : '' }); }; box(); await ev({ ip, id, A, B, k }); box(); off += M; sent.length = 0;
  const v = await reverify(op); assert.equal(to(ip, pw), 0, `재검증이 앞 장비의 비밀번호를 새 장비로 보냈다(${JSON.stringify(v).slice(0, 160)})`); assert.match((await row(op, k)).detail, DEVICE); assert.equal(said(ip), B.toLowerCase());
  const op2 = await run(`sw-${n}-2`, [k], { candidates: ['FACT-9'] }); assert.equal(to(ip, pw), 0, '새 회차의 점검이 원장의 앞 장비 값을 새 장비로 보냈다'); assert.equal((await row(op2, k)).state, 'changed', `새 회차가 막혔다: ${(await row(op2, k)).detail}`); assert.equal(epU(k), B.toLowerCase()); assert.notEqual(fleet.get(ip).root, 'FACT-9'); return { ip, id, k, op, op2, pw };
}
const dup = ({ ip, B }) => { scan(ip, B, 'vcC', 'FACT-9'); };

test('장비를 바꾸고 아무도 읽지 못했다(저장 비밀번호가 맞지 않아 수집이 로그인하지 못한다) — 기록은 모두 앞 장비인데도 보내지 않고, 새 회차는 막지 않는다', { timeout: 60_000 }, async () => { await swap(1); });
test('두 번 등록한 것 가운데 새 장비를 읽은 쪽을 지웠다', { timeout: 60_000 }, async () => { await swap(2, (o) => { dup(o); read(o.ip, o.B); assert.ok(IDR.removeServer(o.ip).ok); }); });
test('새 장비를 읽은 등록을 엣지로 옮기다 되돌렸는데 같은 주소의 등록이 있어 넣지 않았다', { timeout: 60_000 }, async () => { await swap(3, (o) => { dup(o); read(o.ip, o.B); hold('sw-mv', { idrac: `idrac:${o.ip}` }); const r = giveBack('sw-mv'); assert.deepEqual([r.ok, r.idrac, r.skipped], [true, 0, 1]); }); });
test('새 장비를 읽은 등록에 옛 CSV(앞 장비의 태그)를 다시 올렸다', { timeout: 60_000 }, async () => { await swap(4, ({ id, ip, A, B }) => { assert.ok(IDR.updateServer(id, { serviceTag: B, password: 'FACT-9' }).ok); read(id, B); assert.ok(IDR.importServers(IDR.parseCsv(`id,name,host,username,password,serviceTag,vcenterId\n${id},${id},${ip},root,OLD-1,${A},vcC\n`), 'merge').ok); }); });
test('교체 전에 한 스캔의 결과를 나중에 등록했다 · 등록을 지우고 옛 태그로 다시 등록했다', { timeout: 60_000 }, async () => {
  await swap(5, ({ ip, A }) => { assert.ok(IDR.registerScanned([{ ip, serviceTag: A, hostName: '' }], 'root', 'OLD-1', 'merge', 'vcC').ok); }); await swap(6, ({ id, ip, A }) => { assert.ok(IDR.removeServer(id).ok); addI(id, ip, { serviceTag: A }); });
});
test('회차 도중에 바뀐 장비 — 점검 · 새 값을 보내기 직전 · 보낸 값의 검증', { timeout: 60_000 }, async () => {
  const mkv = async (n) => { const ip = `10.96.4.${n}`; const k = addI(`MD${n}`, ip, { serviceTag: `TAGMD${n}A` }); fleet.get(ip).tag = `TAGMD${n}A`; return { ip, k, box: () => fleet.set(ip, { root: 'OLD-1', tag: `TAGMD${n}B` }) }; };
  // 점검 직전 — 바뀐 서버로 빼고, 이 회차를 닫지 않아도 새 회차에서 바로 할 수 있다(안내가 '새 회차에서 하세요' 다)
  let x = await mkv(1); const a = (await mk('md-1', [x.k])).id; x.box(); sent.length = 0; await wait(R.startPrecheck(a)); let t = await row(a, x.k); assert.deepEqual([to(x.ip), t.preState, t.reason], [0, 'excluded', 'endpoint-moved']); assert.match(t.detail, DEVICE); assert.equal((await row(await run('md-1b', [x.k]), x.k)).state, 'changed');
  // 단계 실행 직전 — 새 값도 점검에서 맞은 값도 가지 않는다
  x = await mkv(2); const b = await run('md-2', [x.k], { between: () => { x.box(); sent.length = 0; } }); t = await row(b, x.k); assert.deepEqual([to(x.ip), t.state, t.reason], [0, 'excluded', 'endpoint-moved']); assert.equal(db.get('SELECT sent_at FROM op_targets WHERE op_id = ?', b).sent_at, null); assert.equal(db.get('SELECT phase FROM ledger WHERE key = ?', x.k).phase, 'planned', '보내지 않은 새 값은 보낸 것이 아니다');
  // 보내고 답을 못 받은 뒤 — 보낸 값의 검증도 새 장비에는 넣지 않는다
  x = await mkv(3); G.hook.login = (h, _a, p) => (h === x.ip && p !== 'OLD-1' ? 'unreachable' : null); const c = await run('md-3', [x.k]); G.hook.login = null; assert.equal((await row(c, x.k)).state, 'verify-pending'); x.box(); sent.length = 0; await wait(R.startVerify(c, {})); t = await row(c, x.k); assert.deepEqual([to(x.ip), t.state], [0, 'verify-pending']); assert.match(t.detail, /^검증 안 함 — .*장비 번호/);
});
test('기록이 엇갈리거나 다른 장비라고 해도 장비가 회차의 번호를 말하면 한다 — 말하지 않는 장비는 기록으로 막는다', { timeout: 60_000 }, async () => {
  for (const [n, spoil, why] of [[1, (id, ip) => { addI(`${id}b`, ip, { serviceTag: 'TAGOTHR' }); }, SPLIT], [2, (id) => { read(id, 'TAGOTHR'); }, DEVICE]]) {
    const ip = `10.96.5.${n}`; const id = `HD${n}`; const k = addI(id, ip, { serviceTag: `TAGHD${n}A` }); const op = (await mk(`hd-${n}`, [k])).id; spoil(id, ip); fleet.set(ip, { root: 'OLD-1' }); sent.length = 0; await wait(R.startPrecheck(op)); assert.equal(to(ip), 0); assert.match((await row(op, k)).detail, why);
    fleet.get(ip).tag = `TAGHD${n}A`; if (n === 2) { await R.retryTargets(op, [k]); } await wait(R.startPrecheck(op)); const t = await row(op, k); assert.deepEqual([to(ip), t.preState, t.detail || ''], [1, 'pending', ''], JSON.stringify(t).slice(0, 300)); assert.equal(said(ip), `taghd${n}a`);
    assert.equal(N.whyNot(await N.nowIndex(db), db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', op, k)), '', '들은 말로 기록이 풀린다');
  }
});
test('못 들으면 비밀번호를 넣지 않고 닿지 못함 — 잠금은 잠금으로', { timeout: 60_000 }, async () => {
  const ip = '10.96.6.1'; const k = addI('MS1', ip); fleet.get(ip).miss = 'lockout'; sent.length = 0; const op = (await mk('ms', [k])).id; await wait(R.startPrecheck(op)); const t = await row(op, k); assert.deepEqual([to(ip), t.preState, t.reason], [0, 'unreachable', 'lockout']); assert.equal(said(ip), '');
});
test('번호를 모르던 서버 — 장비가 말한 번호를 대상 기록과 원장에 적는다 · 앞 장비의 원장 값은 번호가 비어 있는 회차에서도 새 장비로 가지 않는다 · 사람이 후보로 넣으면 보낸다', { timeout: 60_000 }, async () => {
  const ip = '10.96.7.1'; const k = addI('BL1', ip); fleet.get(ip).tag = 'TAGBL1A'; const op = await run('bl-1', [k]); assert.equal((await row(op, k)).state, 'changed'); assert.equal(JSON.parse(db.get('SELECT ref FROM op_targets WHERE op_id = ?', op).ref).uuid, 'tagbl1a'); assert.equal(epU(k), 'tagbl1a'); await close(op); const pw = fleet.get(ip).root;
  db.run('DELETE FROM said'); fleet.set(ip, { root: 'FACT-9', tag: 'TAGBL1B' }); sent.length = 0; const op2 = await mk('bl-2', [k], { candidates: ['WRONG'] }); await wait(R.startPrecheck(op2.id)); assert.deepEqual([to(ip, pw), to(ip, 'WRONG')], [0, 1]); await R.closeOp(op2.id, { cancel: true });
  db.run('DELETE FROM said'); fleet.set(ip, { root: pw, tag: 'TAGBL1B' }); sent.length = 0; const op3 = await run('bl-3', [k], { candidates: [pw] }); assert.equal(to(ip, pw) > 0, true); assert.equal((await row(op3, k)).state, 'changed'); assert.equal(epU(k), 'tagbl1b');
});
test('보낸 값의 검증 — 값이 맞지 않은 장비의 번호는 채우지 않는다(보낸 값을 받은 장비인지 모른다) · 맞으면 채운다', { timeout: 60_000 }, async () => {
  const uuid = (op) => JSON.parse(db.get('SELECT ref FROM op_targets WHERE op_id = ?', op).ref).uuid || '';
  for (const [n, right] of [[1, false], [2, true]]) {
    const ip = `10.96.7.1${n}`; const k = addI(`VN${n}`, ip); G.hook.login = (h, _a, p) => (h === ip && p !== 'OLD-1' ? 'unreachable' : null); const op = await run(`vn-${n}`, [k]); G.hook.login = null; assert.deepEqual([(await row(op, k)).state, uuid(op)], ['verify-pending', '']);
    if (!right) fleet.set(ip, { root: 'FACT-9' }); fleet.get(ip).tag = `TAGVN${n}A`; sent.length = 0; await wait(R.startVerify(op, {})); assert.equal(to(ip) > 0, true, '번호를 모르는 회차라 값으로 묻는다'); assert.deepEqual([(await row(op, k)).state === 'changed', uuid(op)], [right, right ? `tagvn${n}a` : '']);
  }
});
test('등록에 적힌 글만으로는 기록의 빈 번호를 채우지 않는다 — 앞 장비의 태그가 남은 등록이 새 장비의 값을 앞 장비의 것으로 만들었다', { timeout: 60_000 }, async () => {
  const ip = '10.96.7.2'; const k = addI('TX1', ip); const op = await run('tx-1', [k]); await close(op); assert.equal(epU(k), ''); assert.ok(IDR.updateServer('TX1', { serviceTag: 'TAGTX1Z' }).ok); await N.learnDevices(db, await N.nowIndex(db), { busy: () => false }); assert.equal(epU(k), ''); await reverify(op); assert.equal(epU(k), '');
  read('TX1', 'TAGTX1Z'); await N.learnDevices(db, await N.nowIndex(db), { busy: () => false }); assert.equal(epU(k), 'tagtx1z', '장비가 답한 번호는 채운다');
});
test('들은 말 — 그 자리 · 그 접속처의 것이다 · 더 옛 말이 덮지 않는다 · 더 새로 읽은 것이 앞선다 · 겉모양이 다른 같은 주소', async () => {
  const now = Date.now(); const ip = '10.96.8.1'; const at = (h, x) => DN.saidOf(db)(x || 'local', h)?.tag || ''; DN.noteSaid(db, 'local', `https://${ip}:443/`, 'tagsda1', now - HR); assert.equal(at(`https://${ip}`), 'tagsda1'); assert.equal(at(`https://${ip}:8443`), ''); assert.equal(at(`https://${ip}`, 'edge:Edge-A'), '');
  DN.noteSaid(db, 'local', ip, 'tagsdb2', now - 2 * HR); assert.equal(at(`https://${ip}`), 'tagsda1'); DN.noteSaid(db, 'local', ip, 'tagsdb2', now - M); assert.equal(at(`https://${ip}`), 'tagsdb2'); DN.noteSaid(db, 'local', '', 'x', now); DN.noteSaid(db, 'local', '10.96.8.2', '', now); assert.equal(at('https://10.96.8.2'), '');
  const k = addI('SD1', ip, { serviceTag: 'TAGSDA1' }); const see = async () => { const a = (await N.nowIndex(db)).device(IDR.loadRegistry().find((x) => `idrac:${x.id}` === k)); return a.split ? '갈림' : a.tag; }; assert.equal(await see(), 'tagsda1', '들은 뒤에 등록에 다른 태그를 적었다 — 나중에 적은 등록이 앞선다'); read('SD1', 'TAGSDC3', now + 1000); assert.equal(await see(), 'tagsdc3', '가장 새로 읽은 것');
});

/* ── 엣지 ── */
const PULL = (ip, d) => RI.setCollectorServers('Edge-A', 'KR-EDGE', [{ id: ip, name: 'e', host: `https://${ip}`, vcenterId: 'vcE', serviceTag: d.tag, type: 'idrac', dev: d }]);
test('엣지가 맡은 서버 — 엣지가 장비에게 묻고 그 답을 싣는다: 다른 장비면 넣지 않고, 새 회차는 맞는 번호로 만들어진다', { timeout: 60_000 }, async () => {
  const ip = '10.96.9.1'; const k = addI('ED1', ip, { vcenterId: 'vcE', serviceTag: 'TAGED1A' }); fleet.get(ip).tag = 'TAGED1A'; PULL(ip, { tag: 'TAGED1A', read: true, age: 0 }); const op = await run('ed-1', [k]); await close(op); assert.equal((await row(op, k)).state, 'changed'); const pw = fleet.get(ip).root; assert.equal(jobs.at(-1).args.targets[0].dev, 'taged1a'); assert.equal(said(ip), '', '엣지 망의 말은 이 포탈의 것이 아니다'); assert.equal(said(ip, 'edge:Edge-A'), 'taged1a');
  off += HR; fleet.set(ip, { root: 'FACT-9', tag: 'TAGED1B' }); sent.length = 0; await reverify(op); assert.equal(to(ip), 0); assert.match((await row(op, k)).detail, DEVICE); const op2 = await run('ed-2', [k], { candidates: ['FACT-9'] }); assert.equal(to(ip, pw), 0); assert.equal((await row(op2, k)).state, 'changed', (await row(op2, k)).detail); await close(op2);
  // 새 값을 보내려던 엣지가 다른 장비를 만났다 — '보냄' 표시를 거둔다
  off += HR; const op3 = await run('ed-3', [k], { candidates: ['FACT-9'], between: () => { fleet.set(ip, { root: 'Z', tag: 'TAGED1C' }); sent.length = 0; } }); const t = await row(op3, k); assert.deepEqual([to(ip), t.state, t.reason, db.get('SELECT sent_at FROM op_targets WHERE op_id = ?', op3).sent_at, db.get('SELECT phase FROM ledger WHERE key = ?', k).phase], [0, 'excluded', 'endpoint-moved', null, 'planned']);
});
test('기록이 의심스러운 서버 — 장비에게 묻는 엣지에는 의심을 실어 보내고, 물을 줄 모르는 옛 엣지에는 보내지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.96.9.2'; const k = addI('ED2', ip, { vcenterId: 'vcE', serviceTag: 'TAGED2A' }); PULL(ip, { tag: 'TAGED2A', read: true, age: 0 }); fleet.get(ip).tag = 'TAGED2A'; const op = (await mk('ed-4', [k])).id; PULL(ip, { tag: 'TAGED2X', read: false, age: null }); const pre = async () => { jobs.length = 0; sent.length = 0; await wait(R.startPrecheck(op)); return [jobs.length, to(ip)]; };
  const until = async (v) => { asks = v; for (let i = 0; i < 400 && DN.edgeAsks('edge-a') !== v; i += 1) await new Promise((r) => { setTimeout(r, 5); }); assert.equal(DN.edgeAsks('Edge-A'), v); };
  await until(false); assert.deepEqual(await pre(), [0, 0]); assert.match((await row(op, k)).detail, SPLIT); await until(true); assert.deepEqual(await pre(), [1, 1]); assert.equal(jobs[0].args.targets[0].hold, 'split'); assert.equal((await row(op, k)).preState, 'pending'); assert.equal(DN.edgeAsks('다른 엣지'), false);
});
test('엣지의 인출이 밝힌다 — 엣지는 묻는다고 알리고 중앙은 그 엣지만 그렇게 본다', async () => {
  const fs = await import('node:fs'); const src = (f) => fs.readFileSync(new URL(`${S}/${f}`, import.meta.url), 'utf8'); assert.match(src('agent/pwrotateWorker.js'), /START_ACK_QUERY = '\?startAck=1&asks=1'/); assert.match(src('routes/central/opsRoutes.js'), /takeEdgeJobs\(req\.centralAuth\.agent, \{ startAck: req\.query\.startAck === '1', asks: req\.query\.asks === '1' \}\)/);
  Q.takeEdgeJobs('Edge-Q', { startAck: true, asks: true }); assert.equal(DN.edgeAsks('edge-q'), true); Q.takeEdgeJobs('Edge-Q', { startAck: true }); assert.equal(DN.edgeAsks('edge-q'), false, '옛 판으로 되돌린 엣지'); void note; void T; void O; void L; void asked;
});

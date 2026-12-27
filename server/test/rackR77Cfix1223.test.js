/**
 * 랙 실장도 77회차 — 다른 회차가 잡은 서버 · 닫은 회차에 남은 서버(R77S-4 · R77L-3 · R77W-1 · 5) 와 시험이 비어 있던 규칙(R77W-6 · R77S-8 · 9 · R77L-5).
 *  새 비밀번호를 보냈는데 결과를 모르는 서버의 지금 값은 옛 값인지 새 값인지 모른다 — 그 회차를 닫았어도 그렇다. 점검 · 재검증 · 새 값 만들기가 `ledger.heldElsewhere` 하나를 본다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77c'); const { S, O, R, L, DB, St, IDR, fleet, sent, hook, targets, mk, wait, run, close, reverify, addI, addB, idracOf } = G;
const db = await DB.pwDb(); const RT = await import(`${S}/routes/admin/pwrotate.js`); const V = await import(`${S}/idrac/invCache.js`); const X = await import(`${S}/pwrotate/exec.js`); const { sanitizeResults } = await import(`${S}/pwrotate/sanitize.js`);
const real = Date.now; const { warn } = console; const told = []; after(() => { Date.now = real; console.warn = warn; G.done(); });
const row = async (op, k) => (await targets(op)).get(k); const first = async (op, k) => ((await row(op, k)).detail || '').split(' · ')[0]; const to = (h) => sent.filter(([x]) => x === h); const vals = (h) => to(h).map(([, , p]) => p); const led = (k) => db.get('SELECT phase, plan, cur_ep FROM ledger WHERE key = ?', k);
const cfg = (id) => JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg); const only = (id) => db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifiedAt', 1) WHERE id != ? AND json_extract(cfg, '$.reverifiedAt') IS NULL", id);   // 한 주기에 한 회차만 보므로 앞 시험의 회차는 끝난 것으로 둔다
const due = (id) => { only(id); db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifiedAt', NULL) WHERE id = ?", real() - 1000, id); };
/** h 시간 뒤에 f — 그동안 나간 로그인 수. */
const at = async (id, h, f = () => R.tick()) => { Date.now = () => real() + h * 3_600_000; console.warn = (...x) => { told.push(x.join(' ')); }; const n = sent.length; try { await f(); for (let i = 0; i < 400 && R.isRunning(id); i += 1) await new Promise((r) => { setTimeout(r, 5); }); } finally { Date.now = real; console.warn = warn; } return sent.length - n; };
/** 새 값을 보냈는데 결과를 모르는 회차(장비는 took 이면 바뀌었다). */
const lost = async (name, ks, took = true, o = {}) => { hook.change = async (_h, _a, v) => { hook.login = (_x, _y, p) => (p === v ? 'unreachable' : null); return true; }; const before = new Map([...fleet].map(([h, d]) => [h, { ...d }])); const id = await run(name, ks, o); hook.change = null; hook.login = null; if (!took) for (const [h, d] of before) fleet.set(h, d); return id; };
const fail = async (p) => { try { await p; return ''; } catch (e) { return [e.status, e.code || '', e.message].join('|'); } };

test('R77S-4 재검증이 앞 서버를 보는 사이 다른 회차가 뒤 서버를 바꿔 끝내면 — 옛 비밀번호를 넣지 않고 까닭을 적는다(iDRAC · 물리 서버 · 끝난 것도 결과를 모르는 것도)', { timeout: 60_000 }, async () => {
  const was = St.loadSettings(); let n = 0;
  try {
    for (const [add, end, size] of [[addI, 'ok', 1], [addI, 'pend', 1], [addB, 'ok', 1], [addI, 'ok', 10], [addI, 'pend', 10]]) {   // 묶음이 다르면 앞 묶음을 보는 사이 끝난다 · 한 묶음이면 그 묶음이 서버를 잡고 있어 기다린다
      St.saveSettings({ ...was, concurrency: 1, batchSize: size }); n += 1; const [A, B] = [`10.95.1.${n}`, `10.95.2.${n}`]; const [a, b] = [add(`CA${n}`, A), add(`CB${n}`, B)]; const op1 = await run(`c${n}`, [a, b]); await close(op1); const old = fleet.get(B).root;
      const op2 = (await mk(`c${n}-둘`, [b], { candidates: [old] })).id; await wait(R.startPrecheck(op2)); await R.makePlan(op2, {}, { by: 'a' }); let once = true; let other = null;
      hook.login = async (h, _x, p) => { if (once && h === A) { once = false; other = wait(R.startWave(op2, { by: 'a', ackAttention: true })); if (size === 1) await other; else await Promise.race([other, new Promise((r) => { setTimeout(r, 400); })]); } return end === 'pend' && h === B && p !== old && p === fleet.get(B).root ? 'unreachable' : null; };
      sent.length = 0; const r = await reverify(op1); await other; hook.login = null; assert.equal(r.started, 2); assert.equal(once, false); const now = fleet.get(B).root; assert.notEqual(now, old); const got = vals(B); assert.equal(got.slice(got.indexOf(now)).includes(old), false, `${end}/${size}: 바꾼 뒤에 옛 비밀번호를 넣었다`);
      assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger_stale WHERE key = ?', b).n, 0, '새 비밀번호에 거부 표지가 붙었다'); assert.equal((await row(op1, b)).state, 'changed'); assert.equal((await row(op2, b)).state, end === 'ok' ? 'changed' : 'verify-pending');
    }
  } finally { hook.login = null; St.saveSettings(was); }
});

test('R77L-3 · S-4 결과를 모르는 새 비밀번호를 보낸 회차는 닫았어도 그 서버를 잡는다 — 앞 회차의 재검증 · 새 회차의 점검 · 새 값 만들기가 그 회차의 이름을 말하고 보내지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.95.3.1'; const k = addI('HE1', ip); const op1 = await run('잡-첫째', [k]); await close(op1); const p1 = fleet.get(ip).root; const op2 = await (async () => { hook.change = async (_h, _a, v) => { hook.login = (_x, _y, p) => (p === v ? 'unreachable' : null); return true; }; const id = await run('잡-둘째 · 갈래', [k], { candidates: [p1] }); hook.change = null; hook.login = null; return id; })(); assert.equal((await row(op2, k)).state, 'verify-pending'); await close(op2); assert.equal(led(k).phase, 'check');
  sent.length = 0; assert.match((await reverify(op1)).err, /지금 재검증할 수 없는 1대/); assert.match(await first(op1, k), /^재검증 안 함 — 다른 회차\(‘잡-둘째\/갈래’\)가 이 서버의 비밀번호를 바꾸는 중이거나/); due(op1); assert.equal(await at(op1, 0), 0); assert.equal(cfg(op1).reverifiedAt, null);
  const op3 = (await mk('잡-셋째', [k], { candidates: [p1] })).id; await wait(R.startPrecheck(op3)); let t = await row(op3, k); assert.deepEqual([t.state, t.preState || '', sent.length], ['pending', '', 0]); assert.match(t.detail, /^점검 안 함 — 다른 회차\(‘잡-둘째\/갈래’\)/);
  let v = await O.opView(op3); assert.deepEqual([v.ready, v.held], [0, { servers: 1, by: ['‘잡-둘째 /갈래’'.replace(' /', '/')], ops: 1 }]); assert.match(await fail(R.makePlan(op3, {}, { by: 'a' })), /^400\|held-elsewhere\|새 값을 만들 서버가 없습니다 — 1대는 다른 회차\(‘잡-둘째\/갈래’\).*이 회차에서 다시 점검하고 다시 만드세요$/);
  // 닫은 회차에서 검증하면 끝난다 — 등록부의 저장 비밀번호도 장비의 것 · 회차의 상태는 그대로 · 그 뒤 앞 회차와 새 회차가 이어서 한다
  await wait(R.startVerify(op2, {})); assert.deepEqual([(await row(op2, k)).state, idracOf(k).password === fleet.get(ip).root, db.get('SELECT status FROM ops WHERE id = ?', op2).status], ['changed', true, 'done']); v = await O.opView(op3); assert.equal(v.held.servers, 0);
  sent.length = 0; await reverify(op1); assert.equal(vals(ip).includes(p1), false, '앞 회차가 이미 바뀐 옛 비밀번호를 넣었다'); await wait(R.startPrecheck(op3)); t = await row(op3, k); assert.equal(t.preState, 'pending', JSON.stringify(t)); v = await O.opView(op3); assert.equal(v.ready, 1); await R.makePlan(op3, {}, { by: 'a' }); await wait(R.startWave(op3, { by: 'a' })); assert.equal((await row(op3, k)).state, 'changed');
});

test('R77W-1 점검을 마친 뒤 잡힌 서버 — 새 값을 만들 때 빼지 않고 대기로 둔다 · 미변경으로 정리하면 새 회차를 다시 만들지 않고 이어 한다(닫은 회차도)', { timeout: 60_000 }, async () => {
  const ip = '10.95.4.1'; const ip2 = '10.95.4.2'; const [k, m] = [addI('HF1', ip), addI('HF2', ip2)]; const op2 = (await mk('이-새', [k, m])).id; await wait(R.startPrecheck(op2)); assert.equal((await O.opView(op2)).ready, 2);
  db.run("UPDATE op_targets SET state = 'excluded', reason = 'endpoint-moved' WHERE op_id = ? AND key = ?", op2, k); const op1 = await lost('이-앞', [k], false); await close(op1); db.run("UPDATE op_targets SET state = 'pending', reason = '' WHERE op_id = ? AND key = ?", op2, k);
  const v = await O.opView(op2); assert.deepEqual([v.ready, v.held.servers], [1, 1]); const p = await R.makePlan(op2, {}, { by: 'a' }); assert.deepEqual([p.servers, p.excluded], [1, 1]); const t = await row(op2, k); assert.deepEqual([t.state, t.reason], ['pending', '']); assert.match(t.detail, /^변경 안 함 — 다른 회차\(‘이-앞’\)/);
  assert.match(await fail(R.makePlan(op2, {}, { by: 'a' })), /^400\|held-elsewhere\|.*정리한 뒤 다시 만드세요$/, '점검은 마쳤으니 다시 점검하라고 하지 않는다'); assert.deepEqual(await R.resolveUnchanged(op1, k), { ok: true }); assert.equal((await O.opView(op2)).held.servers, 0); assert.equal((await R.makePlan(op2, {}, { by: 'a' })).servers, 1);
  sent.length = 0; await wait(R.startWave(op2, { by: 'a', ackAttention: true })); assert.deepEqual([(await row(op2, k)).state, (await row(op2, m)).state], ['changed', 'changed']); assert.deepEqual((await O.opView(op1)).held, { servers: 0, by: [], ops: 0 }, '닫은 회차는 기다리는 서버가 없다');
});

test('R77W-1 장비 번호를 모른 채 닫은 회차 — 알게 되면 채우고, 그 뒤 장비를 바꾸면 닫은 회차의 검증도 새 회차의 점검도 앞 장비의 값을 보내지 않는다 · 이미 아는 번호를 빈 것으로 덮지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.95.5.1'; const k = addI('NU1', ip); const op = await lost('번호 없음', [k]); await close(op); const p = fleet.get(ip).root; const uuid = () => JSON.parse(db.get('SELECT ref FROM op_targets WHERE op_id = ?', op).ref).uuid || ''; assert.equal(uuid(), '');
  V.setInventory('NU1', { system: { serviceTag: 'TAGUAA1' }, collectedAt: real() }); await R.tick(); assert.equal(uuid(), 'taguaa1'); V.setInventory('NU1', { system: { serviceTag: 'TAGUBB2' }, collectedAt: real() }); fleet.set(ip, { root: 'FACT-9' }); sent.length = 0;
  await wait(R.startVerify(op, {})); assert.deepEqual(vals(ip), []); assert.equal((await row(op, k)).state, 'verify-pending'); const op2 = await run('번호 새', [k], { candidates: ['FACT-9'] }); assert.equal(vals(ip).some((x) => x === p || x === 'OLD-1'), false); void op2;
  // 원장은 번호를 아는데 회차의 기록에는 없다 — 그 회차를 확정해도 원장의 번호가 남는다
  const ip3 = '10.95.5.3'; const j = addI('NU3', ip3); const op3 = await lost('번호 지킴', [j]); db.run("UPDATE ledger SET cur_ep = json_set(cur_ep, '$.u', 'tagwaa1') WHERE key = ?", j); await wait(R.startVerify(op3, {})); assert.equal((await row(op3, j)).state, 'changed'); assert.equal(JSON.parse(led(j).cur_ep).u, 'tagwaa1');
  // 원장이 아는 번호와 지금 장비가 다르다 — 회차 기록에 번호가 없어도 그 새 값을 받은 장비가 아니다
  const ip4 = '10.95.5.4'; const q = addI('NU4', ip4); const op4 = await lost('번호 다름', [q]); db.run("UPDATE ledger SET cur_ep = json_set(cur_ep, '$.u', 'tagyaa1') WHERE key = ?", q); V.setInventory('NU4', { system: { serviceTag: 'TAGYBB2' }, collectedAt: real() }); sent.length = 0; await wait(R.startVerify(op4, {})); assert.deepEqual(vals(ip4), []);
  // 주소를 옮긴 서버 — 같은 비밀번호를 후보로 넣어 들어갔어도 앞 주소의 장비 번호를 이어받지 않는다(그 비밀번호를 쓰는 다른 장비일 수 있다)
  const m = addI('NU5', '10.95.5.5'); const op5 = await run('옮기기 전', [m]); const p5 = fleet.get('10.95.5.5').root; db.run("UPDATE ledger SET cur_ep = json_set(cur_ep, '$.u', 'tagzaa1') WHERE key = ?", m); await R.closeOp(op5, {}); assert.ok(IDR.updateServer('NU5', { host: 'https://10.95.5.15', password: p5 }).ok); fleet.set('10.95.5.15', { root: p5 });
  const op6 = await run('옮긴 뒤', [m], { candidates: [p5] }); assert.equal((await row(op6, m)).state, 'changed'); assert.deepEqual([JSON.parse(led(m).cur_ep).h.includes('10.95.5.15'), JSON.parse(led(m).cur_ep).u || ''], [true, '']);
});

test('R77W-1 다시 대기로 — 다른 회차가 잡고 있어 뺀 서버도 그 회차가 끝나면 받는다 · 아직 잡고 있으면 그대로 두고 몇 대인지 답한다', { timeout: 60_000 }, async () => {
  const [a, b] = [addI('RT1', '10.95.6.1'), addI('RT2', '10.95.6.2')]; const op1 = (await mk('다-앞', [a])).id; const op2 = (await mk('다-뒤', [a, b])).id; assert.deepEqual([(await row(op2, a)).state, (await row(op2, a)).reason], ['excluded', 'in-other-op']);
  assert.deepEqual(await R.retryTargets(op2, [a, b]), { reset: 0, held: 1 }); await R.closeOp(op1, { cancel: true }); assert.deepEqual(await R.retryTargets(op2, [a, b]), { reset: 1, held: 0 }); await wait(R.startPrecheck(op2)); assert.equal((await O.opView(op2)).ready, 2);
});

test('R76L-3 · 77회차 저장해 둔 값을 하나도 열지 못하는 회차 — 자동 재검증의 첫 주기부터 까닭이 사유 칸에 있다', { timeout: 60_000 }, async () => {
  const [a, b] = [addI('SE1', '10.95.7.1'), addI('SE2', '10.95.7.2')]; const op = await run('열쇠', [a, b]); await close(op); db.run("UPDATE ledger SET cur = 'enc:v1:broken' WHERE key IN (?, ?)", a, b); due(op); assert.equal(await at(op, 0), 0); for (const k of [a, b]) assert.match(await first(op, k), /^재검증 안 함 — 저장해 둔 비밀번호를 열지 못했습니다/); assert.equal(cfg(op).reverifiedAt, null);
});

test('R77S-5 받고 끊는 서버와 닿지 못하는 서버 — 결과 코드대로 하루 동안의 횟수가 갈린다 · 일부 계정만 답이 없어도 센다', { timeout: 60_000 }, async () => {
  for (const [code, want] of [['timeout', [1, 1, 1, 0, 0]], ['unreachable', [1, 1, 1, 1, 1]]]) { const ip = `10.95.8.${code.length}`; const k = addI(`RC-${code}`, ip); const op = await run(`rc-${code}`, [k]); await close(op); due(op); hook.login = (h) => (h === ip ? code : null); const n = []; try { for (const h of [0, 1.1, 2.2, 3.3, 4.4]) n.push(await at(op, h)); } finally { hook.login = null; } assert.deepEqual(n, want, code); assert.equal(!!cfg(op).reverifiedAt, code === 'timeout'); }
});

test('R77S-8 엣지의 묶음 시한이 지난 뒤 차례가 온 서버 — 접속하지 않았고, 결과에 모든 계정이 닿지 못함으로 있다', { timeout: 60_000 }, async () => {
  const k = addI('GA3', '10.95.9.1'); sent.length = 0; const t = { key: k, channel: 'idrac', family: 'device', host: 'https://10.95.9.1', verify: [{ account: 'root', value: 'x', direct: true }, { account: 'svc', value: 'y', direct: true }], via: { account: 'root', value: 'x' } }; const out = await X.runBatch({ mode: 'verify', targets: [t] }, { signal: AbortSignal.abort() }); assert.equal(sent.length, 0);
  assert.deepEqual(sanitizeResults('verify', out, [k]).get(k).accounts.map((a) => [a.account, a.login]), [['root', 'unreachable'], ['svc', 'unreachable']]);
});

test('R77S-9 비밀번호를 보낸 뒤 결과를 적지 못한 서버도 횟수에 센다', { timeout: 60_000 }, async () => {
  const k = addI('G9', '10.95.10.1'); const op = await run('g9', [k]); await close(op); due(op); db.run("CREATE TEMP TRIGGER g9 BEFORE UPDATE OF detail ON op_targets WHEN NEW.detail LIKE '재검증 통과%' BEGIN SELECT RAISE(ABORT, 'x'); END");
  try { const n = []; for (const h of [0, 1.1, 2.2, 3.3, 4.4]) n.push(await at(op, h)); assert.deepEqual(n, [1, 1, 1, 0, 0]); assert.ok(cfg(op).reverifiedAt); } finally { db.run('DROP TRIGGER g9'); } assert.ok(told.some((x) => x.includes('결과 반영 실패(verify)')));
});

test('R77W-6 ① 시험 단계의 재검증이 끝난 뒤 시작한 다음 단계도 제 차례에 자동으로 재검증한다', { timeout: 60_000 }, async () => {
  const ks = [1, 2, 3].map((i) => addI(`G1${i}`, `10.95.11.${i}`)); const op = (await mk('단계 둘', ks, { pilotCount: 1 })).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' }); await wait(R.startWave(op, { by: 'a' })); only(op); assert.equal(await at(op, 24.1), 1); assert.ok(cfg(op).reverifiedAt);
  await at(op, 24.2, () => wait(R.startWave(op, { by: 'a', ackAttention: true }))); assert.equal(cfg(op).reverifiedAt, null); assert.equal(await at(op, 48.4), 3, '다음 단계의 재검증이 영영 돌지 않는다');
});

test('R77W-6 ② 라우트 — 재검증은 뺀 대수를, 다시 대기로는 그대로 둔 대수를 응답에 싣는다', { timeout: 60_000 }, async () => {
  const [a, b] = [addI('G2a', '10.95.12.1'), addI('G2b', '10.95.12.2')]; const op = await run('g2', [a, b]); await close(op); IDR.removeServersBatch(['G2b']); const hs = new Map(); const take = (m) => (p, ...f) => { hs.set(`${m} ${p}`, f.at(-1)); }; RT.registerPwRotate({ get: take('get'), post: take('post'), put: take('put'), delete: take('delete') });
  const call = async (path, id, body) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(x) { this.body = x; return this; }, set() { return this; }, setHeader() {} }; await hs.get(path)({ params: { id }, body, user: { username: 'a', role: 'admin' }, headers: {}, ip: '127.0.0.1', get: () => '' }, res); return [res.code, res.body]; };
  assert.deepEqual(await call('post /pwrotate/ops/:id/verify', op, { re: true }), [200, { ok: true, started: 1, moved: 1 }]); for (let i = 0; i < 400 && R.isRunning(op); i += 1) await new Promise((r) => { setTimeout(r, 5); });
  const c = addI('G2c', '10.95.12.3'); await mk('g2-앞', [c]); const op3 = (await mk('g2-뒤', [c])).id; const path = [...hs.keys()].find((x) => /retry/.test(x)); const [code, body] = await call(path, op3, { keys: [c] }); assert.deepEqual([code, body.reset, body.held], [200, 0, 1]); const { listAudit } = await import(`${S}/audit.js`); assert.match(listAudit({ limit: 20 }).items.find((x) => x.action === '비밀번호 변경 미변경 서버 다시 대기로').detail, /^0대 · 다른 회차가 잡고 있어 그대로 둔 서버 1대$/);
});

test('R77W-6 ③ 다른 회차가 새 값을 만들기만 했으면(보내지 않았으면) 앞 회차의 재검증을 막지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.95.13.1'; const k = addI('G3', ip); const a = await run('g3-먼저', [k]); await close(a); const b = (await mk('g3-다음', [k], { candidates: [fleet.get(ip).root] })).id; await wait(R.startPrecheck(b)); await R.makePlan(b, {}, { by: 'a' }); sent.length = 0; const r = await reverify(a); assert.deepEqual([r.err, r.started, r.moved], [undefined, 1, 0]); assert.equal(to(ip).length, 1); assert.match(await first(a, k), /^재검증 통과/); void L;
});

test('77회차 두 회차가 계정을 하나씩 잡은 서버(옛 기록) · 다른 계정의 원장이 앞 장비의 것인 서버 — 보낸 값의 검증은 막지 않는다(막으면 둘 다 영영 풀리지 않는다) · 자기 회차는 자기를 잡지 않는다', { timeout: 60_000 }, async () => {
  const add = (k, acc, o) => { const cols = db.all('PRAGMA table_info(ledger)').map((c) => c.name); const r = { ...db.get('SELECT * FROM ledger WHERE key = ?', k), account: acc, ...o }; db.run(`INSERT INTO ledger (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((c) => r[c] ?? null)); };
  const k = addI('TW1', '10.95.14.1'); const op = await lost('나눔', [k]); const other = (await mk('나눔-다른', [addI('TW9', '10.95.14.9')])).id; add(k, 'svc', { plan_op: other, phase: 'check' }); assert.deepEqual([L.heldElsewhere(db, op).get(k), L.heldElsewhere(db, other).get(k)], [other, op]);
  await wait(R.startVerify(op, {})); assert.equal((await row(op, k)).state, 'changed', '서로 잡고 있어 아무도 못 끝낸다'); db.run("DELETE FROM ledger WHERE key = ? AND account = 'svc'", k); assert.equal(L.heldElsewhere(db, op).has(k), false);
  const ip = '10.95.14.2'; const j = addI('TW2', ip, { serviceTag: 'TAGTWB2' }); const op2 = await lost('앞 장비의 계정', [j]); assert.deepEqual([L.heldElsewhere(db, op2).has(j), L.heldElsewhere(db, op).get(j), L.heldElsewhere(db, op, [k]).size], [false, op2, 0]); add(j, 'svc', { plan: null, plan_op: null, phase: 'verified', cur: db.get('SELECT plan FROM ledger WHERE key = ?', j).plan, cur_ep: JSON.stringify({ ...JSON.parse(led(j).cur_ep), u: 'tagtwa1' }) });
  await wait(R.startVerify(op2, {})); assert.equal((await row(op2, j)).state, 'changed', '회차가 아는 장비와 지금 장비가 같다 — 다른 계정의 옛 기록이 막지 않는다');
});

test('77회차 원장의 접속처 — 원장의 값으로 들어간 서버는 아는 장비 번호를 지킨다 · 다른 값으로 들어간 서버는 지키지 않는다(어느 장비인지 모른다) · 주소가 달라졌으면 앞 주소의 번호를 이어받지 않는다', { timeout: 60_000 }, async () => {
  const ep = (k) => JSON.parse(led(k).cur_ep); const know = (k, u) => db.run("UPDATE ledger SET cur_ep = json_set(cur_ep, '$.u', ?) WHERE key = ?", u, k);
  const ip = '10.95.15.1'; const k = addI('EP1', ip); await close(await run('번호-앞', [k])); know(k, 'tagepa1'); const same = await run('번호-같은 값', [k], { candidates: [] }); assert.equal((await row(same, k)).state, 'changed'); assert.equal(ep(k).u, 'tagepa1'); await close(same); fleet.set(ip, { root: 'X-1' });
  const op2 = await lost('번호-뒤', [k], true, { candidates: ['X-1'] }); assert.equal((await row(op2, k)).state, 'verify-pending', JSON.stringify(await row(op2, k))); assert.equal((await L.currentValue(k, 'root')).value, 'X-1'); assert.equal(ep(k).u, '');
  const ip2 = '10.95.15.2'; const j = addI('EP2', ip2); await close(await run('주소-앞', [j])); know(j, 'tagepb2'); IDR.updateServer('EP2', { host: 'https://10.95.15.92' }); fleet.set('10.95.15.92', { root: 'X-2' }); await run('주소-뒤', [j], { candidates: ['X-2'] }); assert.deepEqual([ep(j).h.includes('10.95.15.92'), ep(j).u], [true, '']);
});

test('77회차 잡힌 서버의 회차 이름은 셋까지 — 나머지는 회차 수로 안다', { timeout: 60_000 }, async () => {
  const ks = []; for (const i of [1, 2, 3, 4]) { const k = addI(`NM${i}`, `10.95.16.${i}`); ks.push(k); await close(await lost(`이름-${i}`, [k])); } const op = (await mk('이름-새', ks)).id; const v = await O.opView(op); assert.deepEqual([v.held.servers, v.held.ops, v.held.by.length, v.held.by.every((x) => /^‘이름-\d’$/.test(x))], [4, 4, 3, true]); await R.closeOp(op, { cancel: true }); assert.deepEqual((await O.opView(op)).held, { servers: 0, by: [], ops: 0 }, '닫은 회차에는 기다리는 서버가 없다');
});

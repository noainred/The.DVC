/**
 * 랙 실장도 77회차 — 커밋 전 점검(세 번째)이 회차의 상태 · 메모에서 찾은 것과, 되돌려도 아무 시험도 떨어지지 않던 자리.
 *   앞 시도의 ‘거부’ 표시가 다음 시도의 검증을 막음 · 로그인 계정이 새 값도 앞 값도 거부하면 끝없는 ‘결과 모름’ · 놓은 서버를 그새 다른 회차가 잡았는데 점검을 시킴 · 닫힌 회차의 취소를 취소로 감사 · 메모가 글자 수로 잘려 저장하지 못한 등록의 이름이 사라짐.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77q', {}); const { S, O, R, L, C, DB, IDR, BM, fleet, sent, hook, targets, note, mk, wait, run, close, reverify, addI, addB, tmp } = G; const db = await DB.pwDb();
const V = await import(`${S}/idrac/invCache.js`); const EN = await import(`${S}/pwrotate/engine.js`); const { joinNote, NOTE_MAX } = await import(`${S}/pwrotate/note.js`); const RT = await import(`${S}/routes/admin/pwrotate.js`); const T = await import('../../web/src/views/tools/pwrotate/pwText.js');
const real = Date.now; let off = 0; Date.now = () => real() + off; const HR = 3_600_000; const rt = globalThis.setTimeout; const { warn } = console; console.warn = () => {};
globalThis.setTimeout = (f, ms, ...a) => { const t = rt(f, ms, ...a); if (ms >= 60_000) t.unref?.(); return t; };   // 버려둔 단계의 시한이 시험을 붙잡지 않게
after(() => { Date.now = real; globalThis.setTimeout = rt; console.warn = warn; G.done(); });
const row = async (op, k) => (await targets(op)).get(k); const led = (k) => Object.fromEntries(db.all('SELECT account, phase FROM ledger WHERE key = ?', k).map((r) => [r.account, r.phase])); const go = (p) => wait(p); const ack = { by: 'a', ackAttention: true }; const cands = (op) => db.all('SELECT idx FROM op_cands WHERE op_id = ?', op).length;
const TWO = { accounts: { linuxLogin: ['admin'], root: true, loginSelf: true } }; const two = (id, ip) => { const k = addB(id, ip); fleet.set(ip, { admin: 'OLD-1', root: 'OLD-1' }); return k; };
const plan = async (op) => { await go(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' }); };
/** 그 계정을 바꾸는 중에 포탈이 꺼졌다 켜졌다 — apply = 장비에는 들어갔는가. @returns 끊긴 주소 */
async function cut(op, account, apply = true) {
  let hit; const at = new Promise((r) => { hit = r; }); let ip = ''; hook.change = async (h, a, v) => { if (a !== account) return true; if (apply) fleet.get(h)[a] = v; ip = h; hit(); await new Promise(() => {}); return true; };
  R.startWave(op, ack).then((x) => x.done).catch(() => null); await at; await new Promise((r) => { rt(r, 30); }); hook.change = null; R._resetRunnerForTest(); await R.recover(); return ip;
}

/* ── 메모 ── */
test('메모 — 넘치면 조각을 통째로 뺀다: 방금 일어난 일과, 그 메모에만 있는 것(저장하지 못한 다른 등록)이 먼저 남는다 · 같은 조각은 한 번', () => {
  assert.equal(joinNote(['가', null, '', false, '나 · 다', '가']), '가 · 나 · 다'); assert.equal(joinNote([]), '');
  const long = (c, n) => c.repeat(n); const mine = `저장 계정 갱신 안 함(iDRAC 계정 — ${long('라', 300)})`; const out = joinNote([long('가', 400), long('나', 290), mine, '끝']); assert.ok(out.length <= NOTE_MAX); assert.deepEqual(out.split(' · ').map((x) => x[0]), ['가', '저', '끝']); assert.ok(out.includes(mine));
  const full = [long('가', 497), long('나', 500)]; assert.equal(joinNote(full), full.join(' · ')); assert.equal(joinNote([...full, '다']), full.join(' · ')); assert.equal(joinNote([long('가', 498), long('나', 500)]), long('가', 498));
  assert.equal(joinNote([long('가', 400), mine.padEnd(650, '라')]), long('가', 400), '방금 일어난 일이 가장 먼저다'); assert.deepEqual(joinNote([long('가', 100), long('나', 100), mine, long('다', 600)]).split(' · ').map((x) => x[0]), ['가', '나', '저'], '남은 조각은 적은 순서대로');
  const one = joinNote([long('가', NOTE_MAX + 5)]); assert.equal(one.length, NOTE_MAX); assert.ok(one.endsWith('…'));
});

test('같은 주소의 다른 등록이 여럿이면 한 조각에 이름을 모은다 — 재검증이 긴 까닭을 앞에 적었다 지워도 그 이름은 남는다', { timeout: 60_000 }, async () => {
  assert.match(C.sameBoxText('same-box-split', ['a', 'b', 'c', 'd', 'e']), /\(‘a’, ‘b’, ‘c’ 외 2개\)은 서비스 태그가 엇갈려/); assert.match(C.sameBoxText('same-box-write-failed', ['a']), /같은 장비의 다른 등록\(‘a’\)에는 저장하지 못했습니다/); assert.doesNotMatch(C.sameBoxText('same-box-split', ['a', 'b']), / · /);
  const box = (code, name) => ({ where: 'idrac', code, name, reason: '-' }); const three = R.syncNotes({ skipped: [box('same-box-split', 'a'), box('same-box-write-failed', 'b'), box('same-box-split', 'c')] }); assert.equal(three.length, 2, '까닭이 다르면 따로 말한다'); assert.match(three[0], /다른 등록\(‘a’, ‘c’\)은 서비스 태그가 엇갈려/); assert.match(three[1], /다른 등록\(‘b’\)에는 저장하지 못했습니다/);
  const ip = '10.78.1.1'; const names = ['eu-pl-db-master-0002-idrac', 'us-east-db-master-0003-idrac']; const k = addI('kr-seoul-esx-0001-idrac', ip, { serviceTag: 'TAGAAA1' }); names.forEach((x, i) => addI(x, ip, { serviceTag: ['TAGBBB2', 'TAGEEE5'][i], vcenterId: 'vcD' })); addI('eu-other-login-idrac', ip, { serviceTag: 'TAGFFF6', vcenterId: 'vcD', username: 'svc' }); fleet.set(ip, { root: 'OLD-1' });
  off += 5000; const read = () => V.setInventory('kr-seoul-esx-0001-idrac', { system: { serviceTag: 'TAGAAA1' }, collectedAt: Date.now() }); read(); const op = await run('q-memo', [k]); await close(op);
  const check = async (why) => { const d = (await row(op, k)).detail; const p = d.split(' · ').filter((x) => x.startsWith('저장 계정 갱신 안 함(')); assert.equal(p.length, 1, why); for (const n of names) assert.ok(p[0].includes(`‘${n}’`), why); assert.doesNotMatch(d, /eu-other-login/, '다른 계정으로 로그인하는 등록은 이 값과 상관없다'); return d; };
  await check('닫은 뒤'); off += HR; hook.login = (h) => (h === ip ? 'unreachable' : null); await reverify(op); hook.login = null; assert.match(await check('닿지 못함'), /^재검증 못 함/); await reverify(op); assert.match(await check('통과'), /^재검증 통과/);
  off += HR; IDR.updateServer(names[0], { serviceTag: 'TAGCCC3' }); await reverify(op); assert.match(await check('엇갈림'), /^재검증 안 함/); off += 60_000; read(); await reverify(op); assert.match(await check('다시 통과'), /^재검증 통과/);
});

/* ── 앞 시도의 표시 ── */
test('새 값을 다시 만들면 앞 시도의 ‘거부’ 표시를 거둔다 — 결과를 모르는 서버 검증이 새로 보낸 값을 확인한다', { timeout: 60_000 }, async () => {
  const ip = '10.78.2.1'; const k = addI('QSTALE', ip); const op = (await mk('q-stale', [k])).id; await plan(op); const dev = fleet.get(ip); fleet.set(ip, new Proxy(dev, { set: () => true })); await go(R.startWave(op, ack)); fleet.set(ip, dev); assert.equal((await row(op, k)).state, 'check');
  await R.resolveUnchanged(op, k); await R.retryTargets(op, [k]); await R.makePlan(op, {}, { by: 'a' }); assert.deepEqual((await row(op, k)).accounts, ['root']); await cut(op, 'root'); assert.equal((await row(op, k)).state, 'sent');
  sent.length = 0; await go(R.startVerify(op, {})); assert.deepEqual([(await row(op, k)).state, led(k).root, sent.length], ['changed', 'verified', 1]); assert.equal(sent[0][2], fleet.get(ip).root);
});

test('로그인 계정에 남은 앞 시도의 거부 표시 — 이미 새 값이 된 서버에 앞 비밀번호를 넣지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.78.2.2'; const k = two('QLOGIN', ip); const op = (await mk('q-login', [k], TWO)).id; await plan(op); await cut(op, 'admin', false); for (let i = 0; i < 2; i += 1) await go(R.startVerify(op, {})); assert.equal((await row(op, k)).state, 'check'); assert.deepEqual(led(k), { admin: 'check', root: 'verified' });
  await R.resolveUnchanged(op, k); await R.retryTargets(op, [k]); await R.makePlan(op, {}, { by: 'a' }); await cut(op, 'admin'); sent.length = 0; await go(R.startVerify(op, {})); assert.deepEqual([(await row(op, k)).state, sent.map(([, a, p]) => [a, p === fleet.get(ip)[a]])], ['changed', [['admin', true]]]); assert.deepEqual(led(k), { admin: 'verified', root: 'verified' });
});

test('로그인 계정이 새 값도 앞 값도 거부한다 — 두 번째 검증에서 ‘확인 필요’ 가 되어 다음 단계를 막지 않고 · 시도 창이 지나 그 계정을 맞추면 다시 검증할 수 있다(닫은 회차도)', { timeout: 60_000 }, async () => {
  const ips = [1, 2, 3].map((n) => `10.78.3.${n}`); const ks = ips.map((ip, n) => two(`QSTUCK${n}`, ip)); const op = (await mk('q-stuck', ks, { pilotCount: 1, ...TWO })).id; await plan(op); const ip = await cut(op, 'admin'); const k = ks[ips.indexOf(ip)]; const news = { ...fleet.get(ip) }; fleet.get(ip).admin = 'THIRD';
  await go(R.startVerify(op, {})); const one = await row(op, k); assert.equal(one.state, 'sent'); assert.match(one.detail, /admin 의 새 비밀번호는 거부됐습니다\(다시 누르면 앞 비밀번호로 들어가/); assert.doesNotMatch(one.detail, /로그인 계정\(admin\)의 비밀번호가 거부되어/, '같은 일을 두 번 말하지 않는다'); await assert.rejects(async () => go(R.startWave(op, ack)), /결과를 모르는 서버가 1대/);
  await go(R.startVerify(op, {})); const t = await row(op, k); assert.deepEqual([t.state, t.reason], ['check', 'verify-reject']); assert.match(t.detail, /root 의 새 비밀번호는 아직 확인하지 못했습니다\. 로그인 계정\(admin\)이 새 비밀번호도 앞 비밀번호도 거부했습니다/); assert.equal((await O.opView(op)).recheck, 1); assert.match(T.nextHint(await O.opView(op), false), /^다음 단계를 시작할 수 있습니다 — 확인 필요 서버가 있으면 먼저 살펴보세요/);
  assert.equal(led(k).root, 'sent'); await go(R.startWave(op, ack)); assert.equal([...(await targets(op)).values()].filter((x) => x.state === 'changed').length, 2); await R.closeOp(op, {}); assert.equal(led(k).root, 'sent', '모르는 값은 닫아도 버리지 않는다'); assert.equal(cands(op), 1, '다시 검증할 수 있는 서버에 들어갈 때 쓴 후보는 남는다');
  fleet.get(ip).admin = news.admin; off += 2 * HR; assert.equal((await O.opView(op)).recheck, 1); await go(R.startVerify(op, {})); assert.deepEqual([(await row(op, k)).state, led(k)], ['changed', { admin: 'verified', root: 'verified' }]); assert.equal((await O.opView(op)).recheck, 0); assert.equal(cands(op), 0, '정리됐으면 지운다');
});

test('모든 계정이 거부된 ‘확인 필요’ 는 다시 검증할 것이 없다 — 단추의 수에 들지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.78.3.9'; const k = addI('QALL', ip); const op = (await mk('q-all', [k])).id; await plan(op); await cut(op, 'root', false); await go(R.startVerify(op, {})); assert.deepEqual([(await row(op, k)).state, (await O.opView(op)).recheck], ['check', 0]); await assert.rejects(async () => go(R.startVerify(op, {})), /검증할 서버가 없습니다/);
  assert.equal(cands(op), 1); assert.equal((await O.closePreview(op)).keptCandidates, 0); await R.closeOp(op, {}); assert.equal(cands(op), 0, '다시 검증할 것이 없는 서버의 후보는 남기지 않는다');
  db.run("UPDATE ops SET status = 'cancelled' WHERE id = ?", op); R._resetRunnerForTest(); await R.recover(); assert.equal((await O.opView(op)).status, 'done', '보낸 뒤 취소로 적힌 옛 회차는 닫은 회차로 — 확인 필요만 남았어도');
});

/* ── 놓은 서버를 다른 회차가 잡음 ── */
test('놓은 서버를 그새 다른 회차가 잡았으면 점검을 시키지 않는다 — 수 · 행 · 거절의 말이 같고, 그 회차가 끝나면 이어진다', { timeout: 60_000 }, async () => {
  const k = addB('QTAKE', '10.78.4.1'); const id = k.slice(3); const at = (host) => BM.saveBmServer({ ...BM.listBmServersRaw().find((x) => x.id === id), host, password: 'OLD-1', bindApproved: true }); const op = (await mk('q-take', [k])).id; at('10.78.4.9'); fleet.set('10.78.4.9', { root: 'OLD-1' }); await go(R.startPrecheck(op));
  assert.equal((await row(op, k)).reason, 'endpoint-moved'); const two2 = (await mk('q-take2', [k])).id; await go(R.startPrecheck(two2)); at('10.78.4.1'); const v = await O.opView(op); assert.deepEqual([v.waiting, v.taken], [1, 1]); assert.equal((await O.listOpTargets(op))[0].taken, true); assert.match(T.nextHint(v, true), /다른 회차가 잡고 있습니다/);
  await assert.rejects(async () => go(R.startPrecheck(op)), /점검할 서버가 없습니다 — 1대는 다른 회차가 잡고 있습니다/); await R.closeOp(two2, { cancel: true }); assert.equal((await O.opView(op)).taken, 0); assert.equal('taken' in (await O.listOpTargets(op))[0], false); await go(R.startPrecheck(op)); assert.equal((await row(op, k)).preState, 'pending');
});

/* ── 닫힌 회차에 온 닫기 · 취소 ── */
test('이미 끝난 회차에 온 취소 · 닫기 — 바꾼 것이 없다고 답하고 감사에도 그렇게 적는다 · 상태는 그대로다', { timeout: 60_000 }, async () => {
  const chains = new Map(); const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') });
  const call = async (op, body) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, set() { return this; }, json(b) { this.body = b; return this; } }; await chains.get('post /pwrotate/ops/:id/close').at(-1)({ method: 'POST', route: { path: '/pwrotate/ops/:id/close' }, body, params: { id: op }, query: {}, user: { username: 'q' }, ip: '127.0.0.1' }, res); return res; };
  const k = addB('QDONE', '10.78.5.1'); const op = (await mk('q-done', [k])).id; await plan(op); await go(R.startWave(op, ack)); const a = await call(op, {}); assert.equal('already' in a.body, false); const b = await call(op, { cancel: true }); assert.deepEqual([b.code, b.body.already, b.body.cancelled, (await O.opView(op)).status], [200, true, false, 'done']);
  const k2 = addB('QCANC', '10.78.5.2'); const op2 = (await mk('q-canc', [k2])).id; assert.equal((await R.closeOp(op2, { cancel: true })).cancelled, true); const c = await call(op2, {}); assert.deepEqual([c.body.already, c.body.cancelled, (await O.opView(op2)).status], [true, true, 'cancelled']);
  let lines = []; for (let i = 0; i < 60 && lines.length < 3; i += 1) { await new Promise((r) => { rt(r, 25); }); try { lines = fs.readFileSync(path.join(tmp, 'audit.ndjson'), 'utf8').trim().split('\n').map((x) => JSON.parse(x).action).filter((x) => /회차 (닫기|취소)/.test(x)); } catch { /* 아직 없다 */ } }
  assert.equal(lines.length, 3); assert.doesNotMatch(lines[0], /이미 끝난/); for (const x of lines.slice(1)) assert.match(x, /이미 끝난 회차 — 바꾼 것 없음/);
});

/* ── 되돌려도 떨어지는 시험이 없던 자리 ── */
test('두 계정의 재검증 — 첫 계정이 받고 답이 없으면 둘째는 차례가 오지 않는다: 그래도 보낸 횟수로 세어 하루 세 번에서 멈춘다', { timeout: 60_000 }, async () => {
  const ip = '10.78.6.1'; const k = two('QDAY', ip); const op = await run('q-day', [k], TWO); await close(op); db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifiedAt', NULL) WHERE id = ?", Date.now() - 1000, op); hook.login = (h) => (h === ip ? 'timeout' : null); const n = []; const base = off;
  for (const h of [0, 1.1, 2.2, 3.3, 4.4]) { off = base + h * HR; const was = sent.length; await R.tick(); for (let i = 0; i < 400 && R.isRunning(op); i += 1) await new Promise((r) => { rt(r, 5); }); n.push(sent.length - was); } hook.login = null; assert.deepEqual(n, [1, 1, 1, 0, 0]); assert.match((await row(op, k)).detail, /자동으로는 더 넣지 않습니다/);
});

test('엔진 — 비밀번호 로그인을 받지 않는 계정이 앞에 있어도 뒤 계정은 확인한다 · 보내지 않은 계정은 닿지 못함이다', async () => {
  const ch = { tellsPw: true, async open(_t, a, _v, { onPw }) { if (a === 'svc') { onPw(false); return { login: 'error' }; } onPw(true); return { login: 'ok', session: { async close() {} } }; } };
  const r = await EN.verifyTarget(ch, { key: 'k', family: 'linux', verify: [{ account: 'svc', value: 'a', direct: true }, { account: 'root', value: 'b', direct: true }] }, {}); assert.deepEqual(r.accounts.map((a) => [a.account, a.login]), [['svc', 'unreachable'], ['root', 'ok']]);
});

test('등록을 지웠다 다시 등록한 서버 — 지운 동안의 회차가 놓았으므로 새 회차가 바로 잡는다', { timeout: 60_000 }, async () => {
  const ip = '10.78.6.2'; const k = addI('QGONE', ip, { serviceTag: 'TAGGONE' }); const one = (await mk('q-gone', [k])).id; IDR.removeServersBatch(['QGONE']); await go(R.startPrecheck(one)); assert.equal((await row(one, k)).reason, 'target-gone'); addI('QGONE', ip, { serviceTag: 'TAGGONE' });
  const t = await row((await mk('q-gone2', [k])).id, k); assert.deepEqual([t.state, t.reason || ''], ['pending', '']);
});

test('새 값 하나만 열지 못하는 서버의 검증 — 확인한 것과 열지 못한 것을 함께 말한다', { timeout: 60_000 }, async () => {
  const ip = '10.78.6.3'; const k = two('QSEAL', ip); const op = (await mk('q-seal', [k], TWO)).id; await plan(op); await cut(op, 'admin'); db.run("UPDATE ledger SET phase = 'sent' WHERE key = ?", k); db.run("UPDATE ledger SET plan = 'enc:v1:broken' WHERE key = ? AND account = 'root'", k); fleet.get(ip).admin = 'OLD-1';
  await go(R.startVerify(op, {})); const d = (await row(op, k)).detail; assert.match(d, /admin 의 새 비밀번호는 거부됐습니다/); assert.match(d, /root 의 새 비밀번호를 열지 못했습니다\(이 포탈의 암호화 키를 확인하세요\)/);
});

test('접속 직전에 생긴 갈림 — 앞 서버를 보는 사이 뒤 서버의 등록이 갈리면, 태그를 말하지 않는 그 장비에는 보내지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.78.7.2'; const first = '10.78.7.1'; const k0 = addI('QLATE0', first, { serviceTag: 'QLATE0A' }); const k = addI('QLATE', ip, { serviceTag: 'QLATEA' }); const set = G.St.loadSettings(); G.St.saveSettings({ ...set, concurrency: 1, batchSize: 10 }); const op = (await mk('q-late', [k0, k])).id; G.St.saveSettings(set);
  hook.login = (h) => { if (h === first) { hook.login = null; addI('QLATE2', ip, { serviceTag: 'QLATEB', vcenterId: 'vcD' }); fleet.set(ip, { root: 'OLD-1' }); } return null; }; sent.length = 0; await go(R.startPrecheck(op)); assert.equal(sent.filter(([h]) => h === first).length, 1); assert.equal(sent.filter(([h]) => h === ip).length, 0); assert.match((await row(op, k)).detail, /서비스 태그가 엇갈립니다/);
});

test('원장의 번호는 그 접속처의 것만 — 옮기기 전 주소에서 확인한 다른 계정의 번호로 새 주소의 장비를 다른 장비라고 하지 않는다', { timeout: 60_000 }, async () => {
  const k = addI('QNUM', '10.78.8.1', { username: 'svc' }); fleet.set('10.78.8.1', { root: 'OLD-1', svc: 'OLD-1', tag: 'QNUMA1' }); const a = await run('q-num', [k], { accounts: { device: 'svc' } }); assert.equal((await row(a, k)).state, 'changed'); await close(a);
  IDR.updateServer('QNUM', { host: 'https://10.78.8.2', username: 'root', password: 'OLD-1' }); fleet.set('10.78.8.2', { root: 'OLD-1' }); const b = (await mk('q-num2', [k])).id; await plan(b); await cut(b, 'root'); assert.equal((await row(b, k)).state, 'sent'); fleet.get('10.78.8.2').tag = 'QNUMB2'; await go(R.startVerify(b, {})); assert.equal((await row(b, k)).state, 'changed');
});

test('닫으며 거둔 예정 — 이 회차가 이미 검증한 계정의 것은 ‘바꾸지 않은 계정’ 으로 세지 않는다', () => {
  const put = (event, account) => db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event) VALUES (?, 'bm:QHIST', ?, 'q-hist', ?)", Date.now(), account, event); assert.equal(L.droppedAtClose(db, 'q-hist', 'bm:QHIST'), false);
  put('verified', 'root'); put('closed', 'root'); assert.equal(L.droppedAtClose(db, 'q-hist', 'bm:QHIST'), false); put('closed', 'admin'); assert.equal(L.droppedAtClose(db, 'q-hist', 'bm:QHIST'), true); assert.equal(L.droppedAtClose(db, 'q-hist', 'bm:QHIST2'), false);
});

test('다시 대기로 돌릴 수 있는 수 — 같은 주소라 뺀 서버처럼 돌릴 수 없는 것은 세지 않는다', { timeout: 60_000 }, async () => {
  const ks = [addB('QDUP1', '10.78.9.5'), addB('QDUP2', '10.78.9.5')]; const op = (await mk('q-dup', ks)).id; const rows = [...(await targets(op)).values()]; assert.deepEqual(rows.map((r) => r.state).sort(), ['excluded', 'pending']); assert.equal(rows.find((r) => r.state === 'excluded').reason, 'duplicate-address'); assert.equal((await O.opView(op)).backable, 0);
});

test('회차의 이름 — 제목을 붙이고, 메모의 칸을 가르는 글자는 넣지 않는다', async () => {
  const id = (await mk('작전 · 하나', [addB('QNAME', '10.78.9.1')])).id; db.run("UPDATE ops SET title = '둘 · 셋' WHERE id = ?", id); assert.equal(L.opName(db, id), '‘작전/하나 / 둘/셋’'); assert.equal(L.opName(db, 'none'), ''); assert.equal(await note(id), '');
});

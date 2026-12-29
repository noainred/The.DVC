import './_isolateConfig.js';
/**
 * pwrotateAnswers3124.test.js — v3.141(3차 반증 ZE): 거절 · 무효 · 낡은 값에 **까닭과 할 일을 말하는가**. 라우트의 핸들러를 실제로 부른다(가짜 통로만 — 서버에 접속하지 않는다).
 *   1절 씨앗 재계산 — 맞는 씨앗의 회차를 서버가 찾는다(예정 값의 회차 하나하고만 견줘 맞는 씨앗을 ‘다르다’ 고 하던 것)
 *   2절 열람 — 현재 값이 지금 서버의 값이 아닐 수 있으면 그 사정을 함께 준다
 *   3절 승인 요청 — 이제 승인할 수 없으면 승인하기 전에 말하고, 없어지면 회차 메모에 까닭을 남긴다
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

process.env.AUTH_ENABLED = 'true';
const B = await pwBox('pwans3124', { source: 'live' });
const { O, R, X, L, db, C, lin, put, reset, mk, st, precheck, plan, wave } = B;
const owners = (...n) => fs.writeFileSync(path.join(B.tmp, 'settings-owners.txt'), `${n.join('\n')}\n`);
fs.writeFileSync(path.join(B.tmp, 'users.json'), JSON.stringify({ users: ['alice', 'bob'].map((username) => ({ username, role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' })) }));
owners('alice', 'bob');
const RT = await import('../src/routes/admin/pwrotate.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const chains = new Map();
{ const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
/** 핸들러만 부른다(던진 거절은 핸들러 안에서 응답이 된다). */
async function call(key, { id = '', body = {}, query = {}, user = 'alice' } = {}) {
  const [m, p] = key.split(' ');
  const res = { code: 200, headers: {}, body: null, status(c) { this.code = c; return this; }, set(k, v) { this.headers[k] = v; return this; }, json(b) { this.body = b; return this; } };
  await chains.get(key).at(-1)({ method: m.toUpperCase(), route: { path: p }, body, params: { id }, query, user: { username: user }, ip: '127.0.0.1', headers: {}, get() { return ''; } }, res); return res;
}
const audits = () => fs.readdirSync(B.tmp).filter((n) => /^audit/.test(n)).map((n) => fs.readFileSync(path.join(B.tmp, n), 'utf8')).join('\n');
const until = async (fn) => { for (let i = 0; i < 400; i += 1) { if (await fn()) return; await new Promise((r) => { setTimeout(r, 5); }); } throw new Error('기다린 일이 일어나지 않았습니다(시험)'); };

/* ── 1절 ── */
const SEED = (c) => `seed-${c.repeat(20)}0123`;
const ACC = { linuxLogin: ['root'], winLogin: [], root: true, loginSelf: true, extra: [] };
/** 서버 한 대의 회차 하나 — seed 가 있으면 씨앗 파생. go 면 변경까지, 아니면 새 값까지만. */
async function round(name, t, { seed = '', cand = C[0], go = true } = {}) {
  const o = await mk(name, [t], { method: seed ? 'derive' : 'random', candidates: [cand], accounts: ACC, pilotCount: 1 }); await precheck(o.id); await plan(o.id, seed ? { seed } : {}); if (go) await wave(o.id); return o.id;
}
const server = (tag) => { const t = lin(`ans-${tag}`); const sv = { acc: { root: C[0] }, log: [] }; put(t, sv); return { t, sv, re: async (body) => { const r = await call('post /pwrotate/ledger/rederive', { body: { key: t.key, account: 'root', ...body } }); assert.equal(r.headers['Cache-Control'], 'no-store'); return { code: r.code, ...r.body }; } }; };
const facts = (r) => [r.code, r.op?.id, r.which, r.seedChecked];

test('ZE-1 뒤 회차의 예정 값이 남아 있어도 지금 값을 만든 회차의 씨앗이면 그 회차로 계산한다 — 뒤 회차의 씨앗이면 뒤 회차로', async () => {
  await reset(); const { t, sv, re } = server('two'); const a = await round('회차 하나', t, { seed: SEED('A') }); await R.closeOp(a); const live = sv.acc.root; assert.notEqual(live, C[0]);
  const b = await round('회차 둘', t, { seed: SEED('B'), cand: live, go: false }); const next = (await L.plannedValue(b, t.key, 'root')).value; assert.equal(sv.acc.root, live);
  let r = await re({ seed: SEED('A') }); assert.deepEqual(facts(r), [200, a, 'cur', true]); assert.equal(r.value, live, '서버에 걸려 있는 값이다'); assert.deepEqual([r.phase, r.stale], ['planned', false]);
  r = await re({ seed: SEED('B') }); assert.deepEqual(facts(r), [200, b, 'plan', true]); assert.equal(r.value, next); assert.equal('stale' in r || 'phase' in r, false, '예정 값에는 현재 값의 사정을 붙이지 않는다');
  // 맞는 회차가 없다 — 값 없이, 어느 회차들과 견줬는지
  r = await re({ seed: SEED('Z') }); assert.equal(r.code, 400); assert.equal('value' in r, false); assert.match(r.reason, /회차\(‘회차 하나[^’]*’ · ‘회차 둘[^’]*’\)에 넣었던 씨앗과 다릅니다 — 값을 계산하지 않았습니다/); assert.match(audits(), /씨앗 불일치 · 견준 회차 2개/); assert.equal(audits().includes(SEED('Z')), false);
  // 회차를 지정하면(API) 그 회차만 본다
  assert.equal((await re({ seed: SEED('A'), opId: b })).code, 400); assert.deepEqual(facts(await re({ seed: SEED('A'), opId: a })), [200, a, 'cur', true]);
  await R.closeOp(b, { cancel: true });
});
test('ZE-1 뒤 회차가 무작위면 그것과는 견주지 않는다 — 씨앗 회차가 하나도 없을 때만 방식이 다르다고 하고, 그 회차의 이름을 말한다', async () => {
  await reset(); const { t, sv, re } = server('mix'); const a = await round('씨앗으로', t, { seed: SEED('C') }); await R.closeOp(a); const live = sv.acc.root; const b = await round('무작위로', t, { cand: live, go: false });
  assert.deepEqual(facts(await re({ seed: SEED('C') })), [200, a, 'cur', true]); const no = await re({ seed: SEED('Z') }); assert.match(no.reason, /‘씨앗으로/); assert.doesNotMatch(no.reason, /무작위로/); await R.closeOp(b, { cancel: true });
  const other = server('rand'); const only = await round('무작위뿐', other.t, { go: false }); const r = await other.re({ seed: SEED('C') }); assert.equal(r.code, 409); assert.match(r.reason, /씨앗 파생 방식으로 만든 회차가 아닙니다 — ‘무작위뿐/); await R.closeOp(only, { cancel: true });
  assert.equal((await call('post /pwrotate/ledger/rederive', { body: { key: 'vm:vc1:none', account: 'root', seed: SEED('C') } })).code, 404);
});
test('ZE-1 두 회차에 같은 씨앗을 넣었으면 지금 값의 회차가 먼저다 — ‘변경 예정 값’ 을 보고 있었으면 그 회차', async () => {
  await reset(); const { t, sv, re } = server('same'); const a = await round('같은 씨앗 하나', t, { seed: SEED('S') }); await R.closeOp(a); const live = sv.acc.root; const b = await round('같은 씨앗 둘', t, { seed: SEED('S'), cand: live, go: false });
  for (const which of [undefined, 'cur', 'prev', 'dropped']) { const r = await re({ seed: SEED('S'), which }); assert.deepEqual(facts(r), [200, a, 'cur', true], String(which)); assert.equal(r.value, live); }
  const r = await re({ seed: SEED('S'), which: 'plan' }); assert.deepEqual(facts(r), [200, b, 'plan', true]); assert.notEqual(r.value, live);
  const bad = await re({ seed: SEED('S'), which: '현재' }); assert.equal(bad.code, 400); assert.equal('value' in bad, false); await R.closeOp(b, { cancel: true });
});
test('ZE-1 지문 열쇠를 못 열면 지금 값을 만든 회차로 계산하고 어느 회차인지 말한다 — 보낸 새 값의 결과를 모르면 그 사정도 함께', async () => {
  await reset(); const { t, sv, re } = server('lost'); const a = await round('열쇠 하나', t, { seed: SEED('D') }); await R.closeOp(a); const live = sv.acc.root; sv.change = 'lost-same'; const b = await round('열쇠 둘', t, { seed: SEED('E'), cand: live }); assert.equal(st(b, t)[0], 'check'); assert.equal(sv.acc.root, live);
  let r = await re({ seed: SEED('D') }); assert.deepEqual([...facts(r), r.phase, r.stale], [200, a, 'cur', true, 'check', false]);
  const good = db.get("SELECT v FROM meta WHERE k = 'fpKey'").v; db.run("UPDATE meta SET v = ? WHERE k = 'fpKey'", good.slice(0, -6) + (good.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA')); L._resetLedgerForTest();
  try {
    r = await re({ seed: SEED('D') }); assert.deepEqual(facts(r), [200, a, 'cur', false]); assert.equal(r.value, live, '맞는 씨앗이면 서버의 값이다');
    r = await re({ seed: SEED('E'), which: 'plan' }); assert.deepEqual(facts(r), [200, b, 'plan', false]); assert.notEqual(r.value, live);
  } finally { db.run("UPDATE meta SET v = ? WHERE k = 'fpKey'", good); L._resetLedgerForTest(); }
  assert.equal(r.value, (await L.plannedValue(b, t.key, 'root')).value, '예정 값을 고르면 그 회차의 값이다'); await R.resolveUnchanged(b, t.key); await R.closeOp(b);
});
test('ZE-1 앞의 앞 회차의 씨앗도 찾는다 — 지금 값이 아니라는 것(old)을 말한다', async () => {
  await reset(); const { t, sv, re } = server('old'); const ids = []; let cand = C[0]; for (const c of ['F', 'G', 'H', 'I', 'J']) { ids.push(await round(`차례 ${c}`, t, { seed: SEED(c), cand })); await R.closeOp(ids.at(-1)); cand = sv.acc.root; }
  assert.deepEqual(facts(await re({ seed: SEED('J') })), [200, ids[4], 'cur', true]); for (const [i, c] of ['F', 'G', 'H', 'I'].entries()) assert.deepEqual(facts(await re({ seed: SEED(c) })), [200, ids[i], 'old', true], c);
  const no = await re({ seed: SEED('Z') }); assert.match(no.reason, /회차\(‘차례 J[^’]*’ · ‘차례 I[^’]*’ · ‘차례 H[^’]*’ 외 2개\)/, no.reason);
});
test('4E-2 그 회차에서 서버에 들어간 것이 확인된 적이 없는 값은 ‘그 뒤 바뀌었다’ 고 하지 않는다 — 취소했거나 ‘미변경’ 으로 정리한 회차는 never, 확인된 뒤 다른 회차가 바꿨으면 old', async () => {
  await reset(); const { t, sv, re } = server('never'); const a = await round('취소한 것', t, { seed: SEED('K'), go: false }); await R.closeOp(a, { cancel: true });
  assert.equal(db.get('SELECT cur FROM ledger WHERE key = ?', t.key)?.cur ?? null, null, '전제 — 현재 값이 없다'); assert.deepEqual(facts(await re({ seed: SEED('K') })), [200, a, 'never', true]);
  const b = await round('바꾼 것', t, { seed: SEED('L') }); await R.closeOp(b); assert.deepEqual([facts(await re({ seed: SEED('L') })), facts(await re({ seed: SEED('K') }))], [[200, b, 'cur', true], [200, a, 'never', true]]);
  const live = sv.acc.root; sv.change = 'lost-same'; const c = await round('정리한 것', t, { seed: SEED('M'), cand: live }); assert.equal(st(c, t)[0], 'check', '전제'); await R.resolveUnchanged(c, t.key); await R.closeOp(c); assert.deepEqual([facts(await re({ seed: SEED('M') })), facts(await re({ seed: SEED('L') }))], [[200, c, 'never', true], [200, b, 'cur', true]], '정리한 회차의 값은 들어간 적이 없고, 지금 값은 앞 회차의 것 그대로다');
  sv.change = 'ok'; const d = await round('뒤에 바꾼 것', t, { seed: SEED('N'), cand: live }); await R.closeOp(d); for (const [x, id, which] of [['K', a, 'never'], ['L', b, 'old'], ['M', c, 'never'], ['N', d, 'cur']]) assert.deepEqual(facts(await re({ seed: SEED(x) })), [200, id, which, true], x);
  // 다른 계정 · 다른 서버의 이력으로 가리지 않는다
  const e = server('never2'); const f = await round('다른 서버', e.t, { seed: SEED('O'), go: false }); db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event) VALUES (?, ?, 'root', ?, 'verified'), (?, ?, 'other', ?, 'verified')", Date.now(), t.key, f, Date.now(), e.t.key, f); await R.closeOp(f, { cancel: true }); assert.deepEqual(facts(await e.re({ seed: SEED('O') })), [200, f, 'never', true]);
});

/* ── 2절 ── */
test('ZE-4 현재 값을 열면 그 값의 사정(단계 · 낡음 표지와 까닭)을 목록과 같은 이름으로 함께 준다 — 다른 칸에는 붙이지 않는다', async () => {
  await reset(); const { t } = server('open'); const a = await round('열람', t); const open = async (which) => { const r = await call('post /pwrotate/ledger/reveal', { body: { key: t.key, account: 'root', which } }); assert.equal(r.code, 200); assert.equal(typeof r.body.value, 'string'); return r.body; };
  const mark = (why) => { db.run('DELETE FROM ledger_stale WHERE key = ?', t.key); if (why !== null) db.run('INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?,?,?,?,?)', t.key, 'root', 1, a, why || null); };
  const listed = async () => { const x = (await L.listLedger()).rows.find((r) => r.key === t.key && r.account === 'root'); return [x.phase, x.stale, x.staleWhy]; };
  for (const [why, want] of [[null, ['verified', false, undefined]], ['', ['verified', true, undefined]], ['elsewhere', ['verified', true, 'elsewhere']], ['other-server', ['verified', true, 'other-server']], ['모르는 까닭', ['verified', true, undefined]]]) { mark(why); const r = await open('cur'); assert.deepEqual([r.phase, r.stale, r.staleWhy], want, String(why)); assert.deepEqual(await listed(), want); }
  const prev = await open('prev'); assert.equal(['phase', 'stale', 'staleWhy'].some((k) => k in prev), false); mark(null); await R.closeOp(a);
});

/* ── 3절 ── */
const OPS = '/pwrotate/ops/:id';
let turn = 0;
/** 시험 변경 1대까지 끝난 회차 — 다음 시작은 남은 서버 전부라 승인이 필요하다. */
async function staged(n = 5, o = {}) {
  turn += 1; const rows = Array.from({ length: n }, (_, i) => lin(`ap-${turn}-${i + 1}`, { corp: `c-ap${turn}${o.split ? (i % 2 ? 'b' : 'a') : ''}`, corpName: `법인 ${turn}`, vcenterId: `c-ap${turn}` })); rows.forEach((t) => put(t, { acc: { root: C[0] } }));
  const x = await mk(`승인 ${turn}`, rows, { accounts: { linuxLogin: ['root'] }, pilotCount: o.pilot ?? 1 }); await precheck(x.id); await plan(x.id); if (!o.fresh) await wave(x.id); return { id: x.id, rows };
}
const set = (id, t, state) => db.run('UPDATE op_targets SET state = ? WHERE op_id = ? AND key = ?', state, id, t.key);
const ask = async (id, o = {}) => { const r = await R.startWave(id, { by: 'alice', ackAttention: true, ...o }); assert.equal(r.needApproval, true); return r.digest; };
const look = async (id, corps) => { const r = await call(`get ${OPS}/wave-preview`, { id, query: corps ? { corps: JSON.stringify(corps) } : {} }); assert.equal(r.code, 200); return r.body.approvalGap; };
const approve = async (id, digest) => { const r = await call(`post ${OPS}/approve`, { id, body: { digest }, user: 'bob' }); await until(() => !R.isRunning(id)); return [r.code, r.body.code, r.body.reason]; };
const noteOf = async (id) => (await O.opRow(id)).note || ''; const gone = async (id) => (await O.opRow(id)).approvals === null;
const VOID = (why, who = 'alice') => `승인 요청이 없어졌습니다(요청한 사람 ${who} — ${why})`;
const TARGETS = '요청 뒤 대상이 달라졌습니다'; const MORE = '요청 뒤 확인이 필요한 서버가 늘었거나 달라졌습니다'; const OLD = '포탈을 올리기 전에 낸 요청이라, 요청한 사람이 무엇을 살펴봤는지 알 수 없습니다';

test('ZE-3 요청 뒤 달라진 것이 없으면 미리보기는 아무 말도 하지 않는다 — 다른 법인을 본 미리보기 · 고른 서버로 낸 요청이어도 요청의 범위로 가린다', async () => {
  await reset({ twoPerson: true, waves: [100] }); const { id, rows } = await staged(6, { split: true }); assert.equal(await look(id), '', '기다리는 요청이 없다'); const d = await ask(id); const [ca, cb] = [rows[0].corp, rows[1].corp];
  for (const corps of [undefined, [ca, cb], [cb, ca], [ca], [cb], ['없는 법인']]) assert.equal(await look(id, corps), '', JSON.stringify(corps)); assert.deepEqual((await approve(id, d)).slice(0, 2), [200, undefined]); assert.equal(await look(id), '', '승인된 요청'); await R.closeOp(id);
  // 한 법인만 요청했다 — 화면의 미리보기(전 법인)와 범위가 다르다
  const part = await staged(6, { split: true }); const one = await ask(part.id, { corps: [part.rows[1].corp] }); assert.equal(await look(part.id), ''); assert.equal(await look(part.id, [part.rows[0].corp]), ''); set(part.id, part.rows[2], 'excluded'); assert.equal(await look(part.id), '', '요청에 없는 법인의 서버가 빠졌다'); set(part.id, part.rows[3], 'excluded'); assert.equal(await look(part.id), TARGETS); set(part.id, part.rows[3], 'pending'); assert.deepEqual((await approve(part.id, one)).slice(0, 2), [200, undefined]); await R.closeOp(part.id);
  const pick = await staged(12, { fresh: true, pilot: 2 }); const keys = [pick.rows[7].key, pick.rows[9].key]; for (const t of pick.rows.slice(0, 4)) db.run('UPDATE op_targets SET sent_at = ?, approved = 2 WHERE op_id = ? AND key = ?', Date.now(), pick.id, t.key);   // 승인 없이 이미 네 대를 보냈다
  const p = await ask(pick.id, { keys }); assert.deepEqual((await O.opRow(pick.id)).approvals.keys, keys); assert.equal(await look(pick.id), '', '고른 두 대의 요청 — 화면의 미리보기는 앞의 두 대다'); assert.deepEqual((await approve(pick.id, p)).slice(0, 2), [200, undefined]); await R.closeOp(pick.id);
});
test('ZE-3 이제 승인할 수 없는 요청 — 승인하기 전에 미리보기가 승인과 같은 까닭을 말하고, 승인을 누르면 요청이 없어지며 회차 메모에 남는다', async () => {
  await reset({ twoPerson: true, waves: [100] });
  { const { id, rows } = await staged(); const d = await ask(id); set(id, rows[4], 'excluded'); assert.equal(await look(id), TARGETS); assert.deepEqual(await approve(id, d), [409, 'approval-changed', `${TARGETS} — 다시 요청하세요`]); assert.equal(await gone(id), true); assert.equal(await noteOf(id), VOID(TARGETS)); assert.equal(await look(id), '');
    // 새 요청을 내면 지난 요청의 메모는 거둔다 · 승인돼 시작하면 남지 않는다
    const e = await ask(id); assert.equal(await noteOf(id), ''); assert.deepEqual((await approve(id, e)).slice(0, 2), [200, undefined]); assert.equal(await noteOf(id), ''); await R.closeOp(id); }
  { const { id, rows } = await staged(); const d = await ask(id); set(id, rows[0], 'check'); assert.equal(await look(id), MORE); assert.deepEqual(await approve(id, d), [409, 'approval-changed', `${MORE} — 요청한 사람이 살펴보고 다시 요청해야 합니다`]); assert.equal(await noteOf(id), VOID(MORE));
    // 살펴보고 다시 낸 요청은 그대로면 되고, 줄기만 해도 된다
    const e = await ask(id); assert.equal(await look(id), ''); set(id, rows[0], 'changed'); assert.equal(await look(id), ''); assert.deepEqual((await approve(id, e)).slice(0, 2), [200, undefined]); await R.closeOp(id); }
  { const { id } = await staged(); const d = await ask(id); owners('bob'); try { assert.equal(await look(id), '요청한 사람이 지금은 전체 범위의 설정 소유자가 아닙니다'); const r = await approve(id, d); assert.deepEqual(r.slice(0, 2), [409, 'requester-lost']); assert.equal(await noteOf(id), VOID('요청한 사람이 지금은 전체 범위의 설정 소유자가 아닙니다')); } finally { owners('alice', 'bob'); } await R.closeOp(id); }
  { const { id } = await staged(); const d = await ask(id); const ap = (await O.opRow(id)).approvals; await O.setOp(id, { approvals: { ...ap, requestedAt: ap.requestedAt - 31 * 60_000 } }); assert.equal(await look(id), '', '시한이 지난 요청은 상자가 따로 말한다'); assert.deepEqual(await approve(id, d), [409, 'approval-expired', '승인할 수 있는 시한이 지났습니다 — 다시 요청하세요']); assert.equal(await noteOf(id), VOID('승인할 수 있는 시한이 지났습니다')); await R.closeOp(id); }
});
test('ZE-2 앞 판이 적은 요청(살펴본 것이 적혀 있지 않다) — 살펴볼 것이 없으면 그대로 승인되고, 있으면 달라졌다고 하지 않고 알 수 없다고 말한다', async () => {
  await reset({ twoPerson: true, waves: [100] }); const old = async (id) => { const { wave: w, requestedBy, requestedAt, digest, corps, count, ackAttention } = (await O.opRow(id)).approvals; await O.setOp(id, { approvals: { wave: w, requestedBy, requestedAt, digest, corps, count, ackAttention } }); };
  { const { id } = await staged(); const d = await ask(id); await old(id); assert.equal(await look(id), ''); assert.deepEqual((await approve(id, d)).slice(0, 2), [200, undefined]); await R.closeOp(id); }
  for (const state of ['check', 'sent']) { const { id, rows } = await staged(); set(id, rows[0], state); const d = await ask(id); assert.equal(await look(id), '', '새 판이 적은 요청이면 된다'); await old(id); assert.equal(await look(id), OLD, state); assert.deepEqual(await approve(id, d), [409, 'approval-changed', `${OLD} — 요청한 사람이 살펴보고 다시 요청해야 합니다`]); assert.equal(await noteOf(id), VOID(OLD)); set(id, rows[0], 'changed'); await R.closeOp(id); }
});
test('ZE-3 다른 사람이 취소하면 누가 취소했는지 남는다 — 요청한 사람이 스스로 취소한 것은 남기지 않는다 · 이름의 괄호와 구분 글자가 메모를 깨지 않는다', async () => {
  await reset({ twoPerson: true, waves: [100] }); const { id } = await staged(); const cancel = (digest, user) => call(`post ${OPS}/approval-cancel`, { id, body: { digest }, user });
  let r = await cancel(await ask(id), 'bob'); assert.equal(r.code, 200); assert.equal(await noteOf(id), VOID('bob 님이 취소했습니다')); r = await cancel(await ask(id), 'ALICE'); assert.equal(r.code, 200); assert.equal(await noteOf(id), '', '같은 사람(대소문자 무시)');
  await ask(id, { by: 'a(b) · c/d' }); await R.cancelApproval(id, { by: 'e (f)' }); assert.equal(await noteOf(id), VOID('e  f  님이 취소했습니다', 'a b    c d')); await ask(id); assert.equal(await noteOf(id), '', '그런 이름이어도 거둔다'); await R.cancelApproval(id); assert.equal(await noteOf(id), '', '누가 했는지 모르면(옛 부름) 남기지 않는다'); await R.closeOp(id);
});
test('ZE-3 없어진 요청의 메모는 회차의 다른 메모를 지우지 않고, 다음 점검 · 검증이 앞 점검의 메모까지 물려받게 하지도 않는다 — 검증이 도는 동안 취소돼도 남는다', async () => {
  await reset({ twoPerson: true, waves: [100] }); const { id, rows } = await staged(); const run = (keys) => precheck(id, { keys }); const WAVE_NOTE = '단계가 남긴 메모'; assert.equal(await noteOf(id), '');
  // 단계가 남긴 메모(물려받는다) + 점검이 남긴 메모(그 점검의 것 — 다음 점검은 물려받지 않는다)
  db.run('UPDATE ops SET note = ? WHERE id = ?', WAVE_NOTE, id); const ex = rows[4]; set(id, ex, 'pending'); db.run('UPDATE op_targets SET pre_state = NULL WHERE op_id = ? AND key = ?', id, ex.key); R._setExecNowForTest(async () => (t) => (t.key === ex.key ? { exec: 'none', reason: 'unknown-corp' } : null)); await run([ex.key]); const withPre = await noteOf(id); assert.match(withPre, /^단계가 남긴 메모 · /); const pre = withPre.slice(WAVE_NOTE.length + 3);
  const d = await ask(id); set(id, rows[0], 'check'); assert.deepEqual((await approve(id, d)).slice(0, 2), [409, 'approval-changed']); assert.equal(await noteOf(id), `${withPre} · ${VOID(MORE)}`); set(id, rows[0], 'changed'); R._setExecNowForTest(async () => () => null); await run([ex.key]); const after2 = await noteOf(id); assert.equal(after2.includes(pre), false, '앞 점검의 메모'); assert.match(after2, /^단계가 남긴 메모/); assert.ok(after2.includes(VOID(MORE)), '없어진 요청은 아직 말한다');
  // 회차 메모가 상한까지 차 있어도 까닭은 온전히 남고, 새 요청이 거둔다(잘려 닫는 괄호가 없는 것도)
  await ask(id); const long = `${WAVE_NOTE} ${'가'.repeat(1200 - WAVE_NOTE.length - 1)}`; await O.setOp(id, { note: long }); await R.cancelApproval(id, { by: 'bob' }); const full = await noteOf(id); assert.equal(full.length, 1200); assert.ok(full.endsWith(` · ${VOID('bob 님이 취소했습니다')}`)); assert.ok(full.startsWith(`${WAVE_NOTE} 가가`));
  await O.setOp(id, { note: `${WAVE_NOTE} · ${VOID('bob 님이 취소했습니다').slice(0, -4)}` }); await ask(id); assert.equal(await noteOf(id), WAVE_NOTE); await R.cancelApproval(id);
  // 검증이 도는 동안의 취소 — 실행의 끝이 덮지 않는다
  await ask(id); assert.equal(await noteOf(id), WAVE_NOTE); set(id, rows[0], 'sent'); let open; const gate = new Promise((ok) => { open = ok; });
  X._setChannelsForTest(() => { const g = B.chan('guest'); return { guest: { ...g, async validate(...a) { await gate; return g.validate(...a); }, async open(...a) { await gate; return g.open(...a); } }, ssh: B.chan('ssh') }; });
  const v = await R.startVerify(id); assert.equal(R.isRunning(id), true); assert.equal((await R.cancelApproval(id, { by: 'bob' })).ok, true); assert.equal(await noteOf(id), `${WAVE_NOTE} · ${VOID('bob 님이 취소했습니다')}`, '도는 동안에도 보인다'); open(); await v.done;
  assert.equal(st(id, rows[0])[0], 'changed'); assert.match(await noteOf(id), /bob 님이 취소했습니다/); await ask(id); assert.doesNotMatch(await noteOf(id), /없어졌습니다/, '새 요청을 내면 거둔다(실행의 메모에 섞여 있어도)'); await R.cancelApproval(id); await R.closeOp(id);
});
test('4C-6 점검 · 검증이 도는 사이에 취소된 요청의 까닭 — 문제 메모가 셋을 넘어도 묻히지 않고, 그 실행이 끝난 뒤에도 다음 검증 뒤에도 남는다(쉬는 중의 취소와 같다)', async () => {
  await reset({ twoPerson: true, waves: [100] }); const { id, rows } = await staged(6, { pilot: 4 }); await ask(id); const said = VOID('bob 님이 취소했습니다'); const four = rows.filter((t) => st(id, t)[0] === 'changed'); const agents = four.map((_, i) => `gone-${i + 1}`); assert.equal(four.length, 4, '전제');
  four.forEach((t, i) => db.run('UPDATE op_targets SET exec = ? WHERE op_id = ? AND key = ?', `edge:${agents[i]}`, id, t.key)); R._setExecNowForTest(async () => () => null);
  const v = await R.startVerify(id, { re: true }); assert.equal(R.isRunning(id), true); await R.cancelApproval(id, { by: 'bob' }); assert.equal(await noteOf(id), said, '도는 동안에도 바로 보인다'); const mute = console.warn; console.warn = () => {}; try { await B.edgeTurn(agents[0], null, { lose: true }); await B.edgeTurn(agents[1], () => ({ ok: false, code: 'internal' })); await B.edgeTurn(agents[2], () => ({ ok: false, notStarted: true })); assert.deepEqual(B.E.takeEdgeJobs(agents[3], { startAck: true, tls: true, enc: true, demo: true }), []); await v.done; } finally { console.warn = mute; }
  const end = await noteOf(id); assert.ok(end.startsWith(`${said} · `), end); assert.match(end, / \/ 그 밖 1건/, '전제 — 까닭이 서로 다른 문제 메모가 셋을 넘는다(같은 까닭은 한 줄로 합쳐진다)'); assert.equal(await gone(id), true);
  // 다음 검증은 앞 검증의 문제는 물려받지 않지만 없어진 요청은 아직 말한다 · 새 요청을 내면 거둔다
  for (const t of four) db.run("UPDATE op_targets SET exec = 'local' WHERE op_id = ? AND key = ?", id, t.key); db.run('DELETE FROM attempt_holds'); await B.verify(id, { re: true }); assert.equal(await noteOf(id), said); await ask(id); assert.equal(await noteOf(id), ''); await R.cancelApproval(id); await R.closeOp(id);
});
test('4E 화면을 새로 고치지 않은 사람이 받는 거절에는 할 일이 있다 — 요청 표지를 보내지 않는 앞 판의 승인 단추 · 무엇을 살펴봤는지 보내지 않는 ‘살펴봤고’ 표시(몇 번을 눌러도 같은 거절이었다)', async () => {
  await reset({ twoPerson: true, waves: [100] }); const { id, rows } = await staged(); const d = await ask(id); for (const body of [{}, { digest: '' }]) { const r = await call(`post ${OPS}/approve`, { id, body, user: 'bob' }); assert.equal(r.code, 400); assert.match(r.body.reason, /^요청 표지\(digest\) 칸이 없거나 형식이 아닙니다 — 실행하지 않았습니다\. 화면에서 눌렀으면 화면을 새로 고친 뒤 다시 누르세요$/); }
  assert.equal((await call('post /pwrotate/settings/approve', { body: {}, user: 'bob' })).body.reason.includes('화면을 새로 고친 뒤'), true); assert.equal((await O.opRow(id)).approvals.digest, d, '요청은 그대로다'); await R.cancelApproval(id); set(id, rows[0], 'check');
  const press = async (body) => (await call(`post ${OPS}/wave`, { id, body })).body.reason; const HINT = '(이 화면은 무엇을 살펴봤는지 보내지 않습니다 — 화면을 새로 고치세요)'; const DIFF = '화면에서 살펴본 것과 지금 확인할 것이 다릅니다';
  assert.ok((await press({ ackAttention: true })).startsWith(`${DIFF}${HINT}. `)); assert.ok((await press({ ackAttention: true, ackDigest: 'a'.repeat(32) })).startsWith(`${DIFF}. `), '새 화면에는 새로 고치라고 하지 않는다'); assert.equal((await press({})).includes('새로 고치'), false); await R.closeOp(id);
});

import './_isolateConfig.js';
/**
 * pwrotateHunt3123s.test.js — v3.141 점검(2026-12-22 '버그 수정') S 묶음: 버린 예정 값(열람 · 정리 · 사본) · 사본 파일 형식 · 새 값 기록의 내구성 ·
 *   저장 계정 묶음 갱신 · 설정 저장의 형식과 승인 대기 · 저장소 설명.
 * 가짜 통로만 쓴다(서버에 접속하지 않는다). 절대 시간 단언 없음.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123s-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'live';   // 실제 모드의 일을 시험한다 — 데모는 등록부에 쓰지도 엣지에 맡기지도 않는다(v3.141)
delete process.env.SSRF_ALLOW_LOOPBACK;
const policy = (mode) => { for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode, level: 1 })); };
policy('encrypted');

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const Lg = await import('../src/pwrotate/ledger.js');
const Pr = await import('../src/pwrotate/prune.js');
const F = await import('../src/pwrotate/offsite.js');
const St = await import('../src/pwrotate/settings.js');
const Vault = await import('../src/pwrotate/vault.js');
const C = await import('../src/pwrotate/credsync.js');
const B = await import('../src/bmstor/registry.js');
const I = await import('../src/idrac/registry.js');
const G = await import('../src/gpu/settings.js');
const AG = await import('../src/central/agentGpuGuestConfig.js');
const { _resetSecretsPolicyCache } = await import('../src/security/secretVault.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const { _turnStats } = await import('../src/util/timeSlice.js');
const db = await pwDb();
const DAY = 86_400_000;

/* ── 가짜 서버 · 통로 ── */
const INIT = { root: 'Old#Root1', opsadm: 'Old#Ops11' };
/**
 * key → { root, opsadm, 고장 }. 고장: _down 닿지 못함 · _dieAfter 바꾼 직후 끊김(결과 모름 · 실제로는 바뀜) · _dropBefore 바꾸기 전에 끊김(결과 모름 · 안 바뀜) ·
 *   _policy 정책이 거절 · _ignore 바꿨다고 답하지만 옛 값 그대로(검증 거부 → 되돌림) · _dead 끊긴 상태(고장이 켠다).
 */
const servers = new Map();
const chan = () => ({
  async open(t, account, password) {
    const sv = servers.get(t.key);
    if (!sv || sv._down || sv._dead) return { login: 'unreachable' };
    if (sv[account] !== password) return { login: 'reject' };
    const su = async (a, pw) => (sv._dead ? 'error' : sv[a] === pw ? 'ok' : 'reject');
    return { login: 'ok', session: { persistent: true, family: 'linux',
      async probe(accts) { return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : 'none', accounts: Object.fromEntries(accts.map((a) => [a, sv[a] != null ? 'local' : 'missing'])), uses: {} }; },
      async trySudo() { return 'not-allowed'; }, trySu: su, trySuDropped: su,
      async change(p) {
        if (sv._policy) return { ok: false, code: 'policy-reject' };
        if (sv._dropBefore) { sv._dead = true; return { ok: false, unknown: true }; }
        if (sv._ignore) return { ok: true };
        sv[p.account] = p.newValue;
        if (sv._dieAfter) { sv._dead = true; return { ok: false, unknown: true }; }
        return { ok: true };
      },
      rekey() {}, async close() {} } };
  },
  async validate(t, a, pw) { const sv = servers.get(t.key); return sv && !sv._down && !sv._dead && sv[a] === pw ? 'ok' : 'unknown'; },
});
const FAULTS = ['_down', '_dead', '_dieAfter', '_dropBefore', '_policy', '_ignore'];
const heal = (key, fault = '') => { const sv = servers.get(key); for (const f of FAULTS) delete sv[f]; if (fault) sv[fault] = true; };
let ipSeq = 0;
const bm = (id) => { ipSeq += 1; return { key: `x:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: id, hostName: id, ip: `10.95.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`, port: 22, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', twin: null }; };
const put = (id, o = {}) => { const r = bm(id); servers.set(r.key, { ...INIT, ...o }); return r; };
const TABLES = ['ops', 'op_cands', 'op_targets', 'ledger', 'ledger_stale', 'ledger_hist', 'attempts', 'survey'];
const wipe = () => { for (const t of TABLES) db.run(`DELETE FROM ${t}`); };
const reset = async (o = {}) => { servers.clear(); X._setChannelsForTest(() => ({ ssh: chan(), guest: chan(), winrm: chan() })); E._resetForTest(); R._resetRunnerForTest(); wipe(); await St.saveSettings({ ...St.DEFAULTS, twoPerson: false, waves: [100], reverifyHours: 0, credSync: false, ...o }); };
const mk = (name, rows, { extra = ['opsadm'], candidates = Object.values(INIT) } = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates, accounts: { linuxLogin: ['root'], extra }, pilotCount: 5 }, { by: 'alice', _targets: { rows } });
const precheck = async (op) => { const r = await R.startPrecheck(op.id); await r.done; };
const plan = (op) => R.makePlan(op.id, {}, { by: 'alice' });
const wave = async (op) => { const w = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await w.done; };
const stateOf = (op, key) => db.get('SELECT state FROM op_targets WHERE op_id = ? AND key = ?', op.id, key)?.state;
const canon = async (key, a) => { const out = {}; for (const w of ['cur', 'prev', 'plan']) { const o = Vault.openStrict(db.get('SELECT cur, prev, plan FROM ledger WHERE key = ? AND account = ?', key, a)?.[w]); if (o.ok) out[w] = o.value; } return out; };

/* ══ S1 — 버린 예정 값: 서버에 걸려 있을 수 있는 값을 되찾는다 ══ */

test('S1 사람이 미변경으로 정리한 값이 실제로는 서버에 들어가 있을 때 — 같은 회차에서 값을 다시 만들어 보내지 않고 닫아도, 버린 값 열람은 서버로 보냈던 값을 연다', async () => {
  await reset();
  const a = put('live', { _dieAfter: true });
  const op = await mk('살아 있는 값', [a], { extra: [] }); await precheck(op); await plan(op); await wave(op);
  const live = servers.get(a.key).root;
  assert.notEqual(live, INIT.root, '실제로는 바뀌었다(응답만 잃었다)');
  await R.resolveUnchanged(op.id, a.key);
  heal(a.key);
  await R.retryTargets(op.id, [a.key]); assert.equal((await plan(op)).ok, true, '같은 회차에서 새 값을 다시 만든다');
  await wave(op); assert.equal(stateOf(op, a.key), 'mismatch', '후보에 걸린 값이 없어 들어가지 못한다 — 두 번째 값은 서버로 나가지 않았다');
  await R.closeOp(op.id);
  const list = await Lg.listDropped(a.key, 'root');
  assert.deepEqual(list.map((d) => [d.event, d.sent]), [['closed', false], ['manual-unchanged', true]], '최신이 앞 · 보낸 적이 있는지가 함께 있다');
  assert.equal(list.some((d) => 'value' in d), false, '목록에는 값이 없다');
  const r = await Lg.revealDropped(a.key, 'root', { by: 'alice' });
  assert.equal(r.value, live, '예전에는 보내지도 않고 버린 가장 최근 값이 열려, 서버에 걸린 값을 화면에서 볼 길이 없었다');
  assert.deepEqual([r.ok, r.event, r.sent, r.others, r.othersSent, r.histId], [true, 'manual-unchanged', true, 1, 0, list[1].id]);
  // 고르면 그 한 건 — 나머지 규칙은 그대로다(한 번에 하나 · 다른 서버의 번호로는 열리지 않는다)
  const other = await Lg.revealDropped(a.key, 'root', { by: 'alice', histId: list[0].id });
  assert.deepEqual([other.ok, other.sent, other.others, other.othersSent, other.histId], [true, false, 1, 1, list[0].id]); assert.notEqual(other.value, live);
  assert.deepEqual(await Lg.revealDropped(a.key, 'opsadm', { histId: list[0].id }), { ok: false, reason: 'not-found' });
});

test('S1 다음 회차를 만들었다가 취소해도(보내지 않은 새 값이 뒤에 버려져도) 보냈던 값이 먼저 열린다 — 계정마다 따로 판정한다', async () => {
  await reset();
  const a = put('two', { _dieAfter: true });
  const op = await mk('2분기', [a]); await precheck(op); await plan(op); await wave(op);
  const live = servers.get(a.key).opsadm;
  assert.notEqual(live, INIT.opsadm); assert.equal(servers.get(a.key).root, INIT.root, 'root 에는 보내지 못했다(앞 계정에서 끊겼다)');
  await R.resolveUnchanged(op.id, a.key); await R.closeOp(op.id); heal(a.key);
  assert.deepEqual((await Lg.listDropped(a.key, 'root')).map((d) => [d.event, d.sent]), [['manual-unchanged', false]], '한 번에 정리했어도 보내지 않은 계정의 값은 보낸 적 없음이다');
  const op2 = await mk('3분기', [a]); await precheck(op2); await plan(op2); await R.closeOp(op2.id, { cancel: true });
  const r = await Lg.revealDropped(a.key, 'opsadm');
  assert.deepEqual([r.value, r.sent, r.others, r.othersSent], [live, true, 1, 0]);
});

test('S1 판정(순수) — 보냄 표시가 거둬졌으면(시작하지 않음 · 거절) 보낸 적 없음, 되돌린 값은 보낸 적 있음, 근거가 정리돼 없으면 모름(null)', () => {
  let id = 0; const h = (event, opId = 'A', hasValue = Lg.DROPPED_EVENTS.includes(event) || event === 'verified') => { id += 1; return { id, ts: id, op_id: opId, event, has_value: hasValue ? 1 : 0 }; };
  const of = (...ev) => Lg.classifyDropped(ev.map((e) => (typeof e === 'string' ? h(e) : h(...e)))).map((d) => d.sent);
  assert.deepEqual(of('planned', 'sent', 'manual-unchanged'), [true]);
  assert.deepEqual(of('planned', 'closed'), [false]);
  assert.deepEqual(of('planned', 'sent', 'not-sent', 'closed'), [false], '엣지가 시작하지 않았거나 서버가 거절했다');
  assert.deepEqual(of('planned', 'sent', 'not-sent', 'sent', 'manual-unchanged'), [true], '다시 보냈다');
  assert.deepEqual(of('planned', 'sent', 'check', 'manual-unchanged'), [true]);
  assert.deepEqual(of('planned', 'sent', 'verify-pending', 'not-sent', 'closed'), [true], '확인 단계까지 간 값은 나간 값이다');
  assert.deepEqual(of('planned', 'sent', 'not-sent', 'reverted'), [true], '되돌림은 보냄 표시를 먼저 거두고 버린다 — 그래도 서버에 들어갔던 값이다');
  assert.deepEqual(of('planned', 'sent', 'manual-unchanged', 'planned', 'closed'), [true, false], '같은 회차에서 값을 다시 만들면 앞 값의 보냄이 뒤 값의 근거가 되지 않는다');
  assert.deepEqual(of('planned', 'sent', ['planned', 'B'], ['closed', 'B'], 'manual-unchanged'), [false, true], '회차마다 따로 본다');
  assert.deepEqual(of('closed'), [null], '예정 기록이 없다 — 보낸 적 없다고 하지 않는다');
  assert.deepEqual(of('sent', 'manual-unchanged'), [true], '예정 기록만 정리됐어도 보냄 기록이 남아 있으면 보낸 값이다');
  assert.deepEqual(of('not-sent', 'closed'), [null]);
  assert.deepEqual(of('planned', 'sent', ['manual-unchanged', 'A', false]), [], '값이 없는 행은 열 것이 없다');
  // 앞 값의 근거가 뒤 값으로 넘어가지 않는다 — 버린 행 없이 다시 만들었거나, 뒤 값의 예정 기록이 정리됐거나, 앞 값이 검증으로 끝났을 때
  assert.deepEqual(of('planned', 'sent', 'planned', 'closed'), [false]);
  assert.deepEqual(of('planned', 'sent', 'manual-unchanged', 'closed'), [true, null]);
  assert.deepEqual(of('planned', 'sent', 'verified', 'closed'), [null]);
  // 그 뒤 검증된 새 값이 있는가 — 서버에 다른 값이 들어간 것이 확인됐다
  const later = Lg.classifyDropped([h('planned'), h('sent'), h('manual-unchanged'), h('planned', 'B'), h('sent', 'B'), h('verified', 'B'), h('planned', 'C'), h('closed', 'C')]);
  assert.deepEqual(later.map((d) => [d.sent, d.laterVerified]), [[true, true], [false, false]]);
});

test('S1 기본으로 여는 값의 순서 — 되돌린 값(새 값이 거부된 것을 확인하고 되돌렸다)보다 결과를 모르고 정리한 값이 먼저다 · 보낸 값이 없으면 가장 최근', async () => {
  await reset();
  const a = put('rev', { _dieAfter: true });
  const op = await mk('되돌림 1', [a], { extra: [] }); await precheck(op); await plan(op); await wave(op);
  const live = servers.get(a.key).root; await R.resolveUnchanged(op.id, a.key); await R.closeOp(op.id);
  // 사람이 걸린 값을 후보로 넣어 다음 회차를 돌렸다 — 이번에는 바꿨다고 답하지만 새 값이 거부돼 되돌린다(서버는 여전히 앞의 값이다)
  heal(a.key, '_ignore');
  const op2 = await mk('되돌림 2', [a], { extra: [], candidates: [INIT.root, live] }); await precheck(op2); await plan(op2); await wave(op2);
  assert.equal(stateOf(op2, a.key), 'reverted'); assert.equal(servers.get(a.key).root, live);
  // v3.141: 새 값을 보내기 직전에 통한 값(앞 회차가 걸어 둔 값)도 남는다 — 로그인하기 전에 이력에(known), 되돌린 뒤 원장의 현재 값이 되면서 밀려난 옛 현재 값도(cur-replaced)
  assert.deepEqual((await Lg.listDropped(a.key, 'root')).map((d) => [d.event, d.sent]), [['reverted', true], ['cur-replaced', true], ['known', true], ['manual-unchanged', true]]);
  assert.equal((await Lg.revealDropped(a.key, 'root')).value, live);
  // 그 뒤 검증된 새 값이 있는 옛 값은 되돌린 값보다 앞서지 않는다(서버에 다른 값이 들어간 것이 확인됐다)
  const ev = (key, event, op, value, ts = Date.now()) => db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', ts, key, 'root', op, event, value ? Vault.sealAlways(value) : null, '');
  const led = (key) => db.run("INSERT INTO ledger (key, account, phase, updated_at) VALUES (?, 'root', 'none', 1)", key);
  led('r:later'); for (const [e, op, v] of [['planned', 'q1'], ['sent', 'q1'], ['manual-unchanged', 'q1', 'Outdated-1!'], ['planned', 'q2'], ['sent', 'q2'], ['verified', 'q2', 'Verified-2!'], ['planned', 'q3'], ['sent', 'q3'], ['reverted', 'q3', 'Reverted-3!']]) ev('r:later', e, op, v);
  const l = await Lg.revealDropped('r:later', 'root'); assert.deepEqual([l.value, l.laterVerified, l.others, l.othersSent], ['Reverted-3!', false, 1, 1]);
  // 앞뒤는 적힌 순서(번호)로 본다 — 포탈 시계를 뒤로 고치면 시각은 거꾸로 갈 수 있다
  led('r:clock'); ev('r:clock', 'planned', 'q1', '', 3000); ev('r:clock', 'sent', 'q1', '', 2000); ev('r:clock', 'manual-unchanged', 'q1', 'Clock-Back-1!', 1000);
  assert.deepEqual((await Lg.listDropped('r:clock', 'root')).map((d) => d.sent), [true]);
  // 보낸 적이 있는 값이 하나도 없으면 가장 최근에 버린 값(예전 그대로)
  const b = put('none'); const op3 = await mk('보내지 않음', [b], { extra: [] }); await precheck(op3); await plan(op3); await R.closeOp(op3.id, { cancel: true });
  const op4 = await mk('보내지 않음 2', [b], { extra: [] }); await precheck(op4); await plan(op4); const last = (await canon(b.key, 'root')).plan; await R.closeOp(op4.id, { cancel: true });
  const r = await Lg.revealDropped(b.key, 'root'); assert.deepEqual([r.value, r.sent, r.others, r.othersSent], [last, false, 1, 0]);
});

test('S1 이미 보냈거나 확인이 필요한 예정 값은 같은 회차라도 새 값으로 덮어쓰지 않는다 — 덮으면 서버에 걸린 값이 원장에도 이력에도 남지 않는다 · 나가지 않은 것이 확실한 값만 바꾼다', async () => {
  await reset();
  const key = 'p:same'; const it = (value, account = 'root') => ({ key, account, value });
  const again = (...items) => Lg.planValues('q1', '분기', items).then(() => 'ok', (e) => e.code);
  assert.equal(await again(it('First-0!')), 'ok'); assert.equal(await again(it('Sent-1!')), 'ok', '아직 보내지 않은 값은 바꿀 수 있다');
  await Lg.markSent('q1', key, 'root');
  assert.equal(await again(it('Next-1!')), 'PW_PLAN_BLOCKED'); assert.equal(await again(it('Fresh-1!', 'opsadm'), it('Next-2!')), 'PW_PLAN_BLOCKED');
  assert.equal((await canon(key, 'root')).plan, 'Sent-1!'); assert.deepEqual(await canon(key, 'opsadm'), {}, '하나라도 걸리면 아무것도 쓰지 않는다');
  await Lg.markCheck('q1', key, 'root'); assert.equal(await again(it('Next-3!')), 'PW_PLAN_BLOCKED', '확인 필요도 같다');
  // 사람이 정리하면 이력에 값이 남고 새 값을 쓸 수 있다
  await Lg.dropPlan('q1', key, 'root', 'manual-unchanged'); assert.equal(await again(it('Next-4!')), 'ok');
  assert.deepEqual(await Lg.revealDropped(key, 'root').then((r) => [r.value, r.sent, r.others, r.othersSent]), ['Sent-1!', true, 1, 0], '보낸 값이 먼저다 — 보내기 전에 밀려난 첫 값(First-0!)도 이력에는 있다');
  // 보냈다가 거둔 값(시작하지 않음 · 서버가 거절)은 나가지 않은 값이다 — 새 값으로 바꿀 수 있다
  await Lg.markSent('q1', key, 'root'); await Lg.unmarkSent('q1', key, 'root'); assert.equal(await again(it('Next-5!')), 'ok'); assert.equal((await canon(key, 'root')).plan, 'Next-5!');
});

/* ══ S2 — 보존 정리: 서버에 걸려 있을 수 있는 값은 뒤에 '보내지도 않고 버린 값' 이 있다고 지우지 않는다 ══ */

test('S2 값이 실린 이력은 그 뒤에 검증된 새 값이 있을 때만 지운다 — 뒤의 것이 보내지도 않고 버린 값이면 몇 년이 지나도 남는다 · 보냄의 근거도 함께 남는다', async () => {
  await reset();
  const at = Math.floor(Date.now() / 3_600_000) * 3_600_000; const ago = (d) => at - d * DAY;   // 정시 경계로 고정
  const ins = (ts, key, op, event, value = null) => Number(db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', ts, key, 'root', op, event, value ? Vault.sealAlways(value) : null, '').lastInsertRowid);
  const led = (key) => db.run("INSERT INTO ledger (key, account, phase, updated_at) VALUES (?, 'root', 'none', ?)", key, ago(1));
  const has = (id) => !!db.get('SELECT 1 AS x FROM ledger_hist WHERE id = ?', id);
  // ㉮ 보냈던 값 A(결과를 모르고 정리) → 다음 회차에서 보내지 않고 버린 B
  led('p:a');
  const a = { plan: ins(ago(2000), 'p:a', 'op1', 'planned'), sent: ins(ago(2000), 'p:a', 'op1', 'sent'), A: ins(ago(1999), 'p:a', 'op1', 'manual-unchanged', 'Alive-Value-A1!'), view: ins(ago(1990), 'p:a', null, 'viewed-dropped'), planB: ins(ago(1900), 'p:a', 'op2', 'planned'), B: ins(ago(1899), 'p:a', 'op2', 'closed', 'Never-Sent-B1!') };
  // ㉯ 그 뒤 새 값 C 가 검증됐다 — 서버에 다른 값이 들어간 것이 확인됐으므로 앞의 값은 지워도 된다(가장 최근 값은 남는다)
  led('p:b');
  const b = { sent: ins(ago(2000), 'p:b', 'op1', 'sent'), A: ins(ago(1999), 'p:b', 'op1', 'manual-unchanged', 'Alive-Value-A2!'), V: ins(ago(1950), 'p:b', 'op2', 'verified', 'Verified-V1!'), C: ins(ago(1900), 'p:b', 'op3', 'verified', 'Verified-V2!') };
  // ㉰ 값 보존 기간 안의 버린 값 — 이력 보존(730일)이 지나도 보냄의 근거가 남아야 '보낸 적 있음' 을 말할 수 있다. 버린 값이 없는 회차의 이력은 예전처럼 지운다
  led('p:c');
  const c = { plan: ins(ago(900), 'p:c', 'op1', 'planned'), sent: ins(ago(900), 'p:c', 'op1', 'sent'), A: ins(ago(899), 'p:c', 'op1', 'manual-unchanged', 'Alive-Value-A3!'), otherSent: ins(ago(890), 'p:c', 'op9', 'sent') };
  // ㉱ 같은 서버의 **다른 계정**이 뒤에 검증된 것은 이 계정의 값과 무관하다
  led('p:d'); const d = { A: ins(ago(1999), 'p:d', 'op1', 'manual-unchanged', 'Alive-Value-A4!') };
  db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?, 'p:d', 'opsadm', 'op2', 'verified', ?, '')", ago(1900), Vault.sealAlways('Other-Account-1!'));
  const r = await Pr.pruneOnce({ at });
  assert.equal(has(d.A), true, '다른 계정의 검증이 이 계정의 값을 지우지 않는다');
  assert.deepEqual([has(a.A), has(a.B)], [true, true], '예전에는 뒤에 버린 값(B)이 더 새 값으로 보여 서버에 걸린 값(A)이 5년 뒤 지워졌다');
  assert.deepEqual([has(b.A), has(b.V), has(b.C)], [false, false, true]);
  assert.deepEqual([has(a.plan), has(a.sent), has(a.view), has(c.plan), has(c.sent), has(c.A), has(c.otherSent)], [true, true, false, true, true, true, false]);
  assert.equal(r.histValues, 2);
  assert.deepEqual((await Lg.listDropped('p:a', 'root')).map((d) => [d.event, d.sent]), [['closed', false], ['manual-unchanged', true]], '정리한 뒤에도 판정이 그대로다');
  assert.equal((await Lg.revealDropped('p:a', 'root')).value, 'Alive-Value-A1!');
  assert.deepEqual((await Lg.listDropped('p:c', 'root')).map((d) => d.sent), [true]);
  // 값이 지워진 회차의 근거는 다음 정리에서 지운다(끝없이 쌓이지 않는다)
  await Pr.pruneOnce({ at }); assert.equal(has(b.sent), false);
});

test('S2 남겨야 하는 이력이 많아도 정리는 정해진 행 수마다 양보한다 — 지울 것을 찾느라 한 문장이 전부를 훑지 않는다 · 지우는 행 수의 상한도 지킨다', async () => {
  await reset();
  const at = Math.floor(Date.now() / 3_600_000) * 3_600_000; const old = at - 2000 * DAY; const sealed = Vault.sealAlways('Kept-Value-1!');
  const ins = (key, op, event, value = null) => db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', old, key, 'root', op, event, value, '');
  for (let i = 0; i < 40; i += 1) { ins(`k:${i}`, 'opK', 'planned'); ins(`k:${i}`, 'opK', 'closed', sealed); }   // 지울 것이 없는 이력 80행(시각이 전부 같다)
  const wakes = () => _turnStats().wakes;
  const w0 = wakes(); const r = await Pr.pruneOnce({ at, chunk: 10 });
  assert.deepEqual([r.hist, r.histValues, r.done], [0, 0, true]);
  assert.ok(wakes() - w0 >= 14, `80행을 10행씩 두 번 훑는다 — 사이마다 양보한다(양보 ${wakes() - w0}번)`);
  for (let i = 0; i < 25; i += 1) ins(`d:${i}`, 'opD', 'sent');   // 지울 이력 25행 — 앞의 80행 뒤에 있다
  const r1 = await Pr.pruneOnce({ at, chunk: 10, maxRows: 16 }); assert.deepEqual([r1.hist, r1.done], [16, false], '남겨야 하는 행을 지나 지울 행까지 간다 · 상한에서 멈춘다(쪽 중간이어도)');
  const r2 = await Pr.pruneOnce({ at, chunk: 10, maxRows: 16 }); assert.deepEqual([r2.hist, r2.done], [9, true]);
  // 상한이 한 행 남은 채로 남겨야 하는 이력을 지날 때도 한 쪽씩 걷는다(예전 초안은 쪽을 남은 상한만큼 줄여 한 행씩 걸었다)
  for (let i = 0; i < 25; i += 1) ins(`d:${i}`, 'opD', 'sent');
  for (let i = 40; i < 80; i += 1) { ins(`k:${i}`, 'opK', 'planned'); ins(`k:${i}`, 'opK', 'closed', sealed); }
  const w1 = wakes(); const r3 = await Pr.pruneOnce({ at, chunk: 10, maxRows: 26 }); assert.deepEqual([r3.hist, r3.done], [25, true]);
  assert.ok(wakes() - w1 <= 45, `185행을 10행씩 두 번 걷는다(양보 ${wakes() - w1}번)`);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE key LIKE 'k:%'").n, 160);
});

/**
 * 속성 시험(hunt7 p17 을 옮긴 것): 무작위 사건열(회차 · 응답 유실 · 정책 거절 · 닿지 못함 · 미변경 정리 · 다시 대기 · 닫기 · 취소 · 몇 년 뒤 정리)에서
 *   서버에 지금 걸린 값(포탈이 넣은 것)은 언제나 원장(현재 · 이전 · 예정)에 있거나, 버린 값 목록에 '보낸 적 있음' 으로 있다.
 * 실제 러너 · 원장 · 정리, 통로만 가짜, 시계는 Date.now 를 앞으로 민다. 난수는 씨앗 고정(사건열은 비밀번호 난수와 무관하다 — 실행마다 같다).
 */
test('S2 속성 — 어떤 사건열 뒤에도 서버에 걸린 값을 원장에서 되찾을 수 있고, 버린 값이면 보낸 적 있음으로 나온다', async () => {
  await reset();
  const realNow = Date.now; let shift = 0;
  let seed = 7; const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const ACC = Object.keys(INIT); const bad = []; let checks = 0; let viaDropped = 0; let defaultHit = 0; let pruned = 0;
  const ATT = "('sent','check','verify-pending','reverted')";
  Date.now = () => realNow() + shift;
  try {
    for (let tr = 0; tr < 60; tr += 1) {
      const rows = [put(`t${tr}-0`), put(`t${tr}-1`)]; const keys = rows.map((r) => r.key); let op = null; const trace = [];
      for (let st = 0; st < 22; st += 1) {
        const act = pick(op ? ['wave', 'wave', 'wave', 'unchanged', 'unchanged', 'unchanged', 'retry', 'verify', 'close', 'close', 'cancel', 'fault', 'fault', 'time'] : ['op', 'op', 'op', 'op', 'time', 'fault']); trace.push(act);
        try {
          if (act === 'fault') heal(pick(keys), pick(['', '', '', '_dieAfter', '_dieAfter', '_dieAfter', '_dropBefore', '_policy', '_ignore', '_down']));
          else if (act === 'time') { shift += pick([1, 740, 1900, 2300]) * DAY; const r = await Pr.pruneOnce({ at: Date.now() }); pruned += r.histValues; }
          else if (act === 'op') {
            const candidates = Object.values(INIT); if (rnd() < 0.5) for (const k of keys) for (const a of ACC) { const v = servers.get(k)[a]; if (!candidates.includes(v) && candidates.length < 5) candidates.push(v); }   // 사람이 걸린 값을 알고 후보로 넣은 경우
            op = await mk(`c${pick([1, 2])}-${tr}`, rows, { candidates }); await precheck(op); await plan(op);
          } else if (act === 'wave') await wave(op);
          else if (act === 'verify') { const v = await R.startVerify(op.id, {}); await v.done; }
          else if (act === 'retry') await R.retryTargets(op.id, keys);
          else if (act === 'unchanged') { const left = db.all(`SELECT key FROM op_targets WHERE op_id = ? AND state IN ${ATT}`, op.id).map((x) => x.key); if (left.length) await R.resolveUnchanged(op.id, pick(left)); }
          else { await R.closeOp(op.id, { cancel: act === 'cancel' }); op = null; }
        } catch (e) { if (!e.status) throw e; trace[trace.length - 1] += '!'; }   // 거절(이 상태에서는 할 수 없음)은 사건열의 일부다
        for (const k of keys) for (const a of ACC) {
          const v = servers.get(k)[a]; if (v === INIT[a]) continue;
          checks += 1;
          if (Object.values(await canon(k, a)).includes(v)) continue;
          const sent = (await Lg.listDropped(k, a, { limit: 1000 })).filter((d) => d.sent === true);
          let hit = false; for (const d of sent) if (Vault.openStrict(db.get('SELECT value FROM ledger_hist WHERE id = ?', d.id).value).value === v) hit = true;
          if (!hit) { if (bad.length < 3) bad.push(`${k}/${a}: ${trace.join(' > ')}`); continue; }
          viaDropped += 1; if ((await Lg.revealDropped(k, a)).value === v) defaultHit += 1;
        }
      }
      if (op) await R.closeOp(op.id).catch(() => {});
    }
  } finally { Date.now = realNow; }
  assert.deepEqual(bad, [], '서버에 걸린 값을 되찾을 수 없는 사건열');
  assert.ok(checks > 500 && pruned > 0 && viaDropped > 30, `사건열이 이 경로를 실제로 지난다(확인 ${checks} · 정리된 값 ${pruned} · 버린 값에서 되찾음 ${viaDropped})`);
  assert.ok(defaultHit > viaDropped * 0.9, `번호를 고르지 않아도 대부분 걸린 값이 열린다(${defaultHit} / ${viaDropped})`);
  wipe();
});

/* ══ S3 — 포탈 밖 사본에도 서버에 걸려 있을 수 있는 버린 값이 실린다 ══ */

const PASS = 'Correct-Horse-42-Battery';
const bundleRow = async (key, account = 'root') => { const x = await F.exportLedger(PASS, { by: 'alice' }); const o = await F.openBundle(x.text, PASS); assert.equal(o.ok, true); return { ex: x, payload: o.payload, row: o.payload.rows.find((r) => r.key === key && r.account === account) }; };

test('S3 사본에는 변경을 보냈지만 미변경으로 정리된 값이 함께 실린다 — 보낸 적 없는 값 · 그 뒤 새 값이 검증된 값은 싣지 않는다 · 못 연 값은 지어내지 않고 센다', async () => {
  await reset();
  const a = put('off', { _dieAfter: true });
  const op = await mk('사본', [a]); await precheck(op); await plan(op); await wave(op); const live = servers.get(a.key).opsadm;
  await R.resolveUnchanged(op.id, a.key); await R.closeOp(op.id); heal(a.key);
  let b = await bundleRow(a.key, 'opsadm');
  assert.deepEqual([b.row.current, b.row.previous, b.row.planned], [null, null, null], '원장의 세 칸에는 걸린 값이 없다(예전 사본은 여기까지였다)');
  assert.deepEqual(b.row.dropped.map((d) => [d.value, d.reason, d.sent]), [[live, 'manual-unchanged', true]]); assert.ok(b.row.dropped[0].at > 0);
  assert.equal('dropped' in b.payload.rows.find((r) => r.key === a.key && r.account === 'root'), false, '보내지 않은 계정의 버린 값은 싣지 않는다');
  assert.deepEqual([b.ex.dropped, b.ex.unreadable, b.payload.v], [1, 0, undefined]);
  assert.equal(b.ex.text.includes(live), false, '봉인 바깥에 값이 없다');
  assert.equal((await F.inspectBundle(b.ex.text, PASS)).withDropped, 1);
  // 못 여는 버린 값(다른 키로 봉인됨 등) — 값은 null 로 두고 unreadable 로 센다
  const good = db.get("SELECT id, value FROM ledger_hist WHERE key = ? AND account = 'opsadm' AND event = 'manual-unchanged'", a.key);
  db.run('UPDATE ledger_hist SET value = ? WHERE id = ?', `${good.value.slice(0, -6)}AAAAAA`, good.id);
  b = await bundleRow(a.key, 'opsadm'); assert.deepEqual([b.row.dropped.map((d) => [d.value, d.reason]), b.ex.unreadable, b.ex.dropped], [[[null, 'manual-unchanged']], 1, 1]);
  db.run('UPDATE ledger_hist SET value = ? WHERE id = ?', good.value, good.id);
  // 그 뒤 새 값이 검증되면 버린 값은 서버에 없다 — 사본에서 빠진다
  const op2 = await mk('사본 2', [a], { candidates: [INIT.root, live] }); await precheck(op2); await plan(op2); await wave(op2); assert.equal(stateOf(op2, a.key), 'changed'); await R.closeOp(op2.id);
  b = await bundleRow(a.key, 'opsadm'); assert.equal('dropped' in b.row, false); assert.equal(b.row.current, servers.get(a.key).opsadm); assert.equal(b.ex.dropped, 0);
});

test('S3 버린 값은 대상 수만큼 조회하지 않는다 — 번호를 묶어 읽고, 근거가 없는(모르는) 값은 싣되 모른다고 적는다', async () => {
  await reset();
  const N = 900; const sealed = Vault.sealAlways('Bulk-Dropped-1!'); const count = { n: 0 };
  db.tx(() => { for (let i = 0; i < N; i += 1) {
    db.run("INSERT INTO ledger (key, account, name, corp, phase, updated_at) VALUES (?, 'root', ?, 'zz', 'none', 1)", `b:${i}`, `n${i}`);
    for (const [ev, v] of [['planned', null], ['sent', null], ['manual-unchanged', sealed]]) db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,'root','opB',?,?,'')", 5, `b:${i}`, ev, v);
  } });
  db.run("INSERT INTO ledger (key, account, name, corp, phase, updated_at) VALUES ('b:x', 'root', 'x', 'zz', 'none', 1)");
  db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (6, 'b:x', 'root', 'opOld', 'closed', ?, '')", sealed);   // 예정 · 보냄 기록이 없는 버린 값
  const all0 = db.all; const get0 = db.get; db.all = (...a) => { count.n += 1; return all0(...a); }; db.get = (...a) => { count.n += 1; return get0(...a); };
  let ex; try { ex = await F.exportLedger(PASS, { by: 'alice' }); } finally { db.all = all0; db.get = get0; }
  assert.equal(ex.dropped, N + 1); assert.ok(count.n <= 30, `조회 수는 대상 수와 무관하다(${count.n}번 · 대상 ${N + 1}대)`);
  const o = await F.openBundle(ex.text, PASS); assert.equal(o.payload.rows.filter((r) => r.dropped?.length === 1 && r.dropped[0].value === 'Bulk-Dropped-1!').length, N + 1);
  assert.deepEqual(o.payload.rows.find((r) => r.key === 'b:x').dropped, [{ value: 'Bulk-Dropped-1!', at: 6, reason: 'closed', sent: null }]);
  wipe();
});

/* ══ S4 — 사본 복원 시험: 사본이 아닌 큰 입력은 해석하지 않고 거절한다 ══ */

test('S4 사본 꼴이 아닌 입력은 JSON 으로 해석하기 전에 거절한다(겹친 괄호 · 칸 수만 개 · 긴 숫자 · 이스케이프) — 정상 사본은 줄을 맞춰 저장한 것도 열린다', async () => {
  const text = await F.sealBundle({ rows: [{ key: 'x:l1', account: 'root', current: 'Top-Secret-Value-1!' }], exportedAt: 1 }, PASS);
  const head = `{"kind":"${F.BUNDLE_KIND}"`; const N = 50_000;
  const junk = {
    '여는 대괄호만': '['.repeat(N), '여는 중괄호만': '{'.repeat(N), '겹친 객체': '{"a":'.repeat(N), '빈 글자': '', '공백만': ' '.repeat(N), '배열로 감싼 사본': `[${text}]`,
    '머리만 맞고 안이 겹침': `${head},"a":${'['.repeat(N)}`, '머리만 맞고 안에 객체': `${head},"a":{"b":1}}`, '칸이 수만 개': `${head}${',"a":1'.repeat(N)}}`,
    '끝없는 숫자': `${head},"v":${'1'.repeat(N)}}`, '값 사이의 긴 공백': `${head},"v":${' '.repeat(N)}1}`, '이스케이프': `${head},"data":"${'\\u0041'.repeat(N)}"}`, '붙은 빈 글자': `${head}${'""'.repeat(N)}}`,
    '머리가 뒤에 있음': `{"data":"${'A'.repeat(N)}","kind":"${F.BUNDLE_KIND}"}`, '문자열이 아님': { toString: () => '['.repeat(N) }, '없음': undefined, '수': 7, '배열': [text],
  };
  const parse0 = JSON.parse; let parsed = 0; JSON.parse = (s, ...a) => { if (String(s).length > 1000) parsed += 1; return parse0(s, ...a); };
  const out = {};
  try { for (const [k, v] of Object.entries(junk)) { const r = await F.openBundle(v, PASS); out[k] = [r.ok, r.reason]; } } finally { JSON.parse = parse0; }
  assert.equal(parsed, 0, '사본이 아닌 큰 입력을 JSON 으로 해석하지 않는다(예전에는 여는 괄호 1,500만 개가 969ms 막았다)');
  for (const k of Object.keys(junk)) assert.deepEqual(out[k], [false, '사본 파일 형식이 아닙니다'], k);
  // 정상 사본 — 그대로 · 줄을 맞춰 저장 · 끝의 줄바꿈
  for (const s of [text, JSON.stringify(JSON.parse(text), null, 2), `${text}\r\n`]) { const r = await F.inspectBundle(s, PASS); assert.deepEqual([r.ok, r.count, r.withCurrent], [true, 1, 1]); }
  // 꼴은 맞지만 이 판이 모르는 것 · 문구가 틀린 것 · 잘린 것은 예전처럼 갈라 말한다
  assert.match((await F.openBundle(text.replace('"v":1', '"v":2'), PASS)).reason, /이 판이 읽을 수 없는/);
  assert.match((await F.openBundle(text, 'Wrong-Horse-42-Battery!')).reason, /암호 문구가 틀렸거나/);
  assert.equal((await F.openBundle(text.slice(0, -40), PASS)).reason, '사본 파일 형식이 아닙니다');
});

/* ══ S5 — 새 값 기록은 전원이 나가도 남는다(디스크까지 내린 뒤에 돌아온다) ══ */

const syncMode = () => db.conn.prepare('PRAGMA synchronous').get().synchronous;   // 1 = NORMAL · 2 = FULL
/** fn 을 도는 동안 커밋할 때마다의 동기 방식을 적는다. */
const commitModes = async (fn) => { const seen = []; const exec0 = db.conn.exec; db.conn.exec = function exec(s) { if (s === 'COMMIT') seen.push(syncMode()); return exec0.call(this, s); }; try { await fn(); } finally { delete db.conn.exec; } return seen; };

test('S5 새 값을 원장에 적는 커밋만 디스크까지 내린다(동기 방식 FULL) — 다른 커밋은 예전 방식이고, 끝나면(던져도) 방식이 되돌아온다', async () => {
  await reset(); const base = syncMode(); assert.equal(base, 1, '평소 방식은 NORMAL 이다(커밋마다 디스크를 기다리지 않는다)');
  const item = { key: 'x:dur', account: 'root', value: 'Durable-Value-1!', name: 'd', kind: 'bm-linux' };
  assert.deepEqual(await commitModes(() => Lg.planValues('opDur', 'c', [item])), [2], '예전에는 1 — 서버만 바뀌고 원장 기록은 전원 장애로 사라질 수 있었다(무작위 값은 되찾을 길이 없다)');
  assert.equal(syncMode(), base);
  await Lg.markSent('opDur', 'x:dur', 'root');
  assert.deepEqual(await commitModes(() => Lg.commitVerified('opDur', 'c', 'x:dur', 'root', {})), [1]); assert.equal(syncMode(), base);
  // 거절된 기록(다른 회차가 바꾸는 중) — 되돌려지고 방식도 되돌아온다
  await Lg.planValues('opDur2', 'c', [item]); await Lg.markSent('opDur2', 'x:dur', 'root');
  await assert.rejects(() => Lg.planValues('opDur3', 'c', [item, { ...item, key: 'x:dur-new' }]), { code: 'PW_PLAN_BLOCKED' });
  assert.equal(syncMode(), base); assert.equal(db.get("SELECT 1 AS x FROM ledger WHERE key = 'x:dur-new'"), undefined, '하나라도 막히면 아무것도 쓰지 않는다');
  wipe();
});

test('S5 txDurable — 이미 열린 트랜잭션 안에서는 바깥에 합친다(방식을 바꾸지 않는다) · 안에서 던지면 되돌리고 방식을 되돌린다 · 이미 FULL 이면 그대로 둔다', async () => {
  await reset();
  const n = () => db.get("SELECT COUNT(*) AS n FROM marks").n; const add = (k) => db.run('INSERT INTO marks (key, kind) VALUES (?, ?)', k, 't');
  assert.equal(db.txDurable(() => { add('m1'); assert.equal(syncMode(), 2); return 'ret'; }), 'ret'); assert.deepEqual([n(), syncMode()], [1, 1]);
  assert.throws(() => db.txDurable(() => { add('m2'); throw new Error('안에서 던짐'); }), /안에서 던짐/); assert.deepEqual([n(), syncMode()], [1, 1]);
  assert.deepEqual(await commitModes(async () => db.tx(() => { add('m3'); db.txDurable(() => add('m4')); add('m5'); })), [1], '커밋은 바깥의 한 번뿐이다'); assert.equal(n(), 4);
  assert.throws(() => db.tx(() => { db.txDurable(() => add('m6')); throw new Error('바깥이 던짐'); })); assert.equal(n(), 4, '바깥이 되돌리면 안에서 쓴 것도 되돌려진다');
  db.conn.exec('PRAGMA synchronous=2'); try { db.txDurable(() => add('m7')); assert.equal(syncMode(), 2); } finally { db.conn.exec('PRAGMA synchronous=1'); }
  db.run('DELETE FROM marks');
});

/* ══ S6 · S7 · S13 — 검증된 새 값을 포탈 저장 계정에 반영하기 ══ */

const BMF = path.join(tmp, 'bm-storage.json'); const IDF = path.join(tmp, 'idrac.json'); const GSF = path.join(tmp, 'gpu-guest.json');
/** fn 을 도는 동안 파일마다 바꿔 쓴 횟수를 센다(원자적 쓰기 = rename · 저장 정책의 사본은 뺀다). fail 에 든 파일은 디스크 가득처럼 쓰기가 실패한다. */
async function countWrites(fn, fail = []) {
  const n = {}; const r0 = fs.renameSync;
  fs.renameSync = function rename(a, b) { const f = path.basename(String(b)); if (fail.includes(f)) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' }); if (!f.startsWith('secrets-')) n[f] = (n[f] || 0) + 1; return r0.call(this, a, b); };
  try { return { out: await fn(), n }; } finally { fs.renameSync = r0; }
}
const pwOf = { bm: (id) => B.listBmServersRaw().find((x) => x.id === id)?.password, idrac: (id) => I.loadRegistry().find((x) => x.id === id)?.password };
const bmIds = {};
/** 저장소를 처음 상태로 — 서버 등록부 6대(그중 b3 은 키로 접속 · b4 는 다른 계정) · iDRAC 4대. */
function stores() {
  B.applyBmServerBatch([], { removeIds: B.listBmServersRaw().map((x) => x.id) });
  const r = B.applyBmServerBatch([0, 1, 2, 3, 4, 5].map((i) => ({ name: `b${i}`, host: `10.96.0.${i + 1}`, port: i === 5 ? 2222 : 22, username: i === 4 ? 'svc' : 'root', password: i === 3 ? '' : `Old#Bm-${i}`, mounts: ['/'], ...(i === 3 ? { keyRef: 'k_0123456789ab', bindApproved: true } : {}) })));
  assert.equal(r.ok, true); r.results.forEach((x, i) => { bmIds[`b${i}`] = x.server.id; });
  assert.equal(I.importServers([0, 1, 2, 3].map((i) => ({ id: `i${i}`, name: `idrac-${i}`, host: `10.97.0.${i + 1}`, username: i === 3 ? 'monitor' : 'root', password: `Old#Id-${i}` })), 'replace').ok, true);
}
const none = { updated: [], failed: [], skipped: [] };
/** 갱신할 것 하나 — 대상의 주소는 등록부의 줄과 같다(실행기는 회차에 적힌 주소를 늘 함께 넘긴다 · 주소가 다르면 갱신하지 않는다: pwrotateHunt3123y). */
const item = (key, account, value, row = {}) => { const { host, port } = [...B.listBmServersRaw().map((x) => [`bm:${x.id}`, x]), ...I.loadRegistry().map((x) => [`idrac:${x.id}`, x])].find(([k]) => k === key)?.[1] || {}; return { row: { key, host, port, ...row }, account, value }; };

test('S6 여러 건을 한 번에 갱신하면 등록부마다 파일을 한 번만 쓴다 — 결과는 넣은 순서 그대로이고, 하나씩 부른 것과 결과 · 저장된 내용이 같다', async () => {
  stores();
  const items = () => [
    item(`bm:${bmIds.b0}`, 'root', 'New#Bm-0'), item('idrac:i0', 'root', 'New#Id-0'), item(`bm:${bmIds.b1}`, 'root', 'New#Bm-1'), item(`bm:${bmIds.b1}`, 'opsadm', 'New#Other-1'),
    item(`bm:${bmIds.b3}`, 'root', 'New#Bm-3'), item(`bm:${bmIds.b4}`, 'root', 'New#Bm-4'), item('bm:gone', 'root', 'New#Bm-9'), item('esxi:h1', 'root', 'New#Esx-1'),
    item('idrac:i1', 'root', 'New#Id-1'), item('idrac:i3', 'root', 'New#Id-3'), item('idrac:gone', 'root', 'New#Id-9'), item(`bm:${bmIds.b5}`, 'root', 'New#Bm-5'),
  ];
  const many = await countWrites(() => C.syncStoredMany(items(), { opId: 'op-s6' }));
  assert.deepEqual(many.n, { 'bm-storage.json': 1, 'idrac.json': 1 }, '예전에는 대상마다 등록부 전체를 다시 봉인해 썼다(서버 3번 · iDRAC 2번)');
  const bmUp = { ...none, updated: ['bmstor'] }; const idUp = { ...none, updated: ['idrac'] };
  assert.deepEqual(many.out.map((r) => ({ ...r, skipped: r.skipped.map((k) => k.code) })), [bmUp, idUp, bmUp, none, { ...none, skipped: ['ssh-key'] }, none, none, none, idUp, none, none, bmUp]);
  const got = { bm: B.listBmServersRaw(), idrac: I.loadRegistry() };
  assert.deepEqual(got.bm.map((x) => x.password), ['New#Bm-0', 'New#Bm-1', 'Old#Bm-2', '', 'Old#Bm-4', 'New#Bm-5']); assert.deepEqual(got.idrac.map((x) => x.password), ['New#Id-0', 'New#Id-1', 'Old#Id-2', 'Old#Id-3']);
  // 하나씩 — 같은 결과 · 같은 저장 내용(그 번호만 새로 만들어진다)
  stores(); const one = []; for (const it of items()) one.push(await C.syncStored(it.row, it.account, it.value, { opId: 'op-s6' }));
  assert.deepEqual(one, many.out);
  const strip = (l) => l.map(({ id, ...x }) => x); assert.deepEqual(strip(B.listBmServersRaw()), strip(got.bm)); assert.deepEqual(I.loadRegistry(), got.idrac);
  assert.deepEqual(await C.syncStoredMany([]), []); assert.deepEqual((await countWrites(() => C.syncStoredMany([item('bm:gone', 'root', 'x')]))).n, {}, '쓸 것이 없으면 쓰지 않는다');
});

test('S6 쓰기에 실패하면 그 등록부에 쓰려던 것 전부가 실패다 — 메모리도 옛 값 그대로이고(파일과 갈리지 않는다) 다른 등록부는 갱신된다', async () => {
  stores();
  const items = (id) => [item(`bm:${bmIds.b0}`, 'root', 'New#Bm-0'), item('idrac:i0', 'root', `${id}-0`), item(`bm:${bmIds.b3}`, 'root', 'New#Bm-3'), item(`bm:${bmIds.b1}`, 'root', 'New#Bm-1'), item('idrac:i1', 'root', `${id}-1`)];
  let r = await countWrites(() => C.syncStoredMany(items('New#Id')), ['bm-storage.json']);
  assert.deepEqual(r.out.map((x) => [x.updated, x.failed.map((f) => `${f.where}:${f.code}`), x.skipped.map((k) => k.code)]), [[[], ['bmstor:write-failed'], []], [['idrac'], [], []], [[], [], ['ssh-key']], [[], ['bmstor:write-failed'], []], [['idrac'], [], []]]);
  assert.deepEqual([pwOf.bm(bmIds.b0), pwOf.bm(bmIds.b1), pwOf.idrac('i0')], ['Old#Bm-0', 'Old#Bm-1', 'New#Id-0'], '예전에는 메모리만 새 값이라 재시작하면 옛 값으로 돌아갔다');
  r = await countWrites(() => C.syncStoredMany(items('Next#Id')), ['idrac.json']);
  assert.deepEqual(r.out.map((x) => [x.updated, x.failed.map((f) => `${f.where}:${f.code}`)]), [[['bmstor'], []], [[], ['idrac:write-failed']], [[], []], [['bmstor'], []], [[], ['idrac:write-failed']]]);
  assert.deepEqual([pwOf.bm(bmIds.b0), pwOf.bm(bmIds.b1), pwOf.idrac('i1')], ['New#Bm-0', 'New#Bm-1', 'New#Id-1'], '앞에서 쓴 iDRAC 값은 그대로다(디스크의 내용)');
  assert.equal(/New#|Next#/.test(JSON.stringify(r.out)), false, '결과에 값이 없다');
});

test('S6 엣지의 묶음도 등록부마다 한 번만 쓴다 — 주소로 찾은 여러 대 · 같은 주소의 줄이 여럿이면 모두 적고, 줄이 없는 대상은 건너뜀 사유로 센다', async () => {
  stores(); C._resetGuestCopyQueueForTest();
  assert.equal(B.applyBmServerBatch([{ name: 'dup', host: '10.96.0.3', port: 22, username: 'root', password: 'Old#Dup', mounts: ['/'] }]).ok, true);   // b2 와 같은 주소 · 같은 포트
  const t = (key, host, channel, o = {}) => ({ key, host, channel, port: channel === 'ssh' ? 22 : undefined, ...o });
  const targets = [t('bm:c0', '10.96.0.1', 'ssh'), t('x:c1', '10.96.0.2', 'ssh'), t('bm:c2', '10.96.0.3', 'ssh'), t('bm:c3', '10.96.0.4', 'ssh'), t('bm:c9', '10.96.9.9', 'ssh'), t('idrac:c0', '10.97.0.1', 'idrac'), t('idrac:c1', 'https://10.97.0.2/', 'idrac'), t('idrac:c3', '10.97.0.4', 'idrac')];
  const plan = Object.fromEntries(targets.map((x, i) => [x.key, { plan: { root: `New#Edge-${i}` } }]));
  const { out, n } = await countWrites(() => C.syncEdgeStored({ mode: 'change', enabled: true, targets, secrets: plan, results: targets.map((x) => ({ key: x.key, state: 'changed', accounts: [{ account: 'root', state: 'changed' }] })) }));
  assert.deepEqual(n, { 'bm-storage.json': 1, 'idrac.json': 1 }, '예전에는 갱신한 서버 수만큼 등록부 전체를 다시 썼다(4번)');
  assert.deepEqual(out, { updated: 6, skipped: 3, failed: 0, reasons: { 'ssh-key': 1, 'not-found': 1, 'other-account': 1 }, unsaved: [], was: [] });
  assert.deepEqual([pwOf.bm(bmIds.b0), pwOf.bm(bmIds.b1), pwOf.bm(bmIds.b2), pwOf.idrac('i0'), pwOf.idrac('i1'), pwOf.idrac('i3')], ['New#Edge-0', 'New#Edge-1', 'New#Edge-2', 'New#Edge-5', 'New#Edge-6', 'Old#Id-3']); assert.equal(B.listBmServersRaw().find((s) => s.name === 'dup').password, 'New#Edge-2', '같은 주소 · 같은 포트의 둘째 줄도');
});

test('S6 iDRAC 등록부의 묶음 수정 — 받을 수 없는 항목은 그 항목만 거절하고 나머지를 한 번에 쓴다 · 주소가 바뀌면 저장 비밀번호를 승계하지 않는다', async () => {
  stores();
  const { out: r, n } = await countWrites(() => I.updateServers([{ id: 'i0', body: { password: 'New#0' } }, { id: 'none', body: { password: 'x' } }, { id: 'i2', body: { host: '10.97.9.9', id: 'i0' } }, { id: 'i0', body: { name: '두 번째' } }, { id: 'i1', body: { host: 'https://127.0.0.1' } }]));
  assert.deepEqual(n, { 'idrac.json': 1 }); assert.equal(r.ok, true);
  assert.deepEqual(r.results.map((x) => x.ok), [true, false, true, true, false]); assert.match(r.results[1].reason, /없는 서버: none/); assert.match(r.results[4].reason, /host 거부/);
  assert.deepEqual([r.results[0].droppedSecrets, r.results[2].droppedSecrets], [[], ['password']]); assert.equal(JSON.stringify(r).includes('New#0'), false, '결과는 가린 사본이다');
  const by = new Map(I.loadRegistry().map((x) => [x.id, x]));
  assert.deepEqual([by.get('i0').password, by.get('i0').name, by.get('i1').host, by.get('i2').password || '', by.get('i2').host], ['New#0', '두 번째', 'https://10.97.0.2', '', 'https://10.97.9.9']);
  assert.deepEqual((await countWrites(() => I.updateServers([{ id: 'none', body: {} }]))).n, {}); assert.deepEqual(I.updateServers([]), { ok: true, results: [] });
  await assert.rejects(() => countWrites(() => I.updateServers([{ id: 'i0', body: { password: 'Lost#1' } }]), ['idrac.json'])); assert.equal(pwOf.idrac('i0'), 'New#0', '쓰지 못했으면 메모리도 그대로다');
});

/** 저장소 파일의 상태를 정해 두고 새 프로세스에서 code 를 돌린다(등록부는 한 번 읽으면 메모리에 남아 이 프로세스에서는 '못 읽는 상태' 를 만들 수 없다). code 는 out 에 결과를 넣는다. */
function fresh(files, code, { mode = 'encrypted' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123s-c-'));
  if (mode) for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(dir, f), JSON.stringify({ mode, level: 1 }));
  for (const [f, v] of Object.entries(files)) { if (v === null) { fs.mkdirSync(path.join(dir, f)); fs.writeFileSync(path.join(dir, f, 'x'), ''); } else fs.writeFileSync(path.join(dir, f), typeof v === 'string' ? v : JSON.stringify(v)); }
  const src = new URL('../src/', import.meta.url).href;
  try { return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `const src = ${JSON.stringify(src)}; const C = await import(src + 'pwrotate/credsync.js'); const fs = await import('node:fs'); let out; ${code}; fs.writeSync(1, '\\n@@' + JSON.stringify(out)); process.exit(0);`], { env: { ...process.env, CONFIG_DIR: dir }, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' }).split('@@').pop()); }
  finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
}
const FOUR = `const rows = [['bm:b1', {}], ['idrac:i1', {}], ['vm:vc1:vm-1', { vcenterId: 'vc1', family: 'linux' }], ['idrac:i2', {}]]; const code = (r) => [r.updated, r.failed.map((f) => f.where + ':' + f.code), r.skipped.length];
  out = [(await C.syncStoredMany(rows.map(([key, o]) => ({ row: { key, ...o }, account: 'root', value: 'New#1' })))).map(code)]; for (const [key, o] of rows) out.push(code(await C.syncStored({ key, ...o }, 'root', 'New#1')));`;

test('S6 저장할 수 없는 옛 항목(마운트가 없는 서버)이 섞여 있으면 그 서버만 실패다 — 같은 묶음의 나머지는 갱신된다', () => {
  const sv = (id, mounts) => ({ id, name: id, host: `10.96.2.${id.slice(1)}`, port: 22, username: 'root', password: `Old#${id}`, mounts, groups: [], enabled: true });
  const [r, pw] = fresh({ 'bm-storage.json': { servers: [sv('b1', []), sv('b2', ['/']), sv('b3', ['/'])] } }, `const B = await import(src + 'bmstor/registry.js');
    const r = await C.syncStoredMany(['b1', 'b2', 'b3'].map((id) => ({ row: { key: 'bm:' + id, host: '10.96.2.' + id.slice(1) }, account: 'root', value: 'New#' + id }))); out = [r, B.listBmServersRaw().map((x) => x.password)];`);
  assert.deepEqual(r.map((x) => [x.updated, x.failed.map((f) => f.code)]), [[[], ['write-failed']], [['bmstor'], []], [['bmstor'], []]]);
  assert.match(r[0].failed[0].reason, /마운트/); assert.deepEqual(pw, ['Old#b1', 'New#b2', 'New#b3']);
});

test('S7 등록부를 읽지 못하는 동안의 갱신은 빈 결과가 아니라 실패다 — 서버 등록부 · iDRAC 등록부 · 게스트 설정 · 엣지 배포 사본이 같다(읽기 오류 · 손상 · 파일이 정말 없음은 갈린다)', () => {
  const FILES = ['bm-storage.json', 'idrac.json', 'gpu-guest.json', 'central-agent-gpu-guest.json']; const U = 'registry-unreadable';
  const bad = [[[], [`bmstor:${U}`], 0], [[], [`idrac:${U}`], 0], [[], [`gpu-guest:${U}`, `gpu-guest-edge:${U}`], 0], [[], [`idrac:${U}`], 0]];
  for (const v of [null, '{"servers":[{"id":"b1"']) {
    const [many, ...one] = fresh(Object.fromEntries(FILES.map((f) => [f, v])), FOUR);
    assert.deepEqual(many, bad, `${v === null ? '읽기 오류' : '손상'} — 예전에는 iDRAC · 게스트 설정이 빈 결과였다(갱신도 실패도 건너뜀도 아닌 무음)`); assert.deepEqual(one, bad);
  }
  assert.deepEqual(fresh({}, FOUR)[0], [[[], [], 0], [[], [], 0], [[], [], 0], [[], [], 0]], '저장한 곳이 없는 것은 실패가 아니다(예전과 같다)');
});

test('S13 평문으로 저장하는 엣지에는 새 비밀번호를 적지 않는다 — 건너뜀 사유로 알리고 세 저장 파일은 그대로다. 암호화로 바꾼 뒤의 재검증이 같은 값을 갱신하고 파일에 평문이 없다', async () => {
  const NEW = { 'bm:central-7': 'New#Edge-Bm-1', 'idrac:central-8': 'New#Edge-Id-1', 'vm:vcE:vm-1': 'New#Edge-Vm-1' };
  const targets = [{ key: 'bm:central-7', host: '10.96.0.1', channel: 'ssh', port: 22, family: 'linux' }, { key: 'idrac:central-8', host: '10.97.0.1', channel: 'idrac' }, { key: 'vm:vcE:vm-1', vcenterId: 'vcE', family: 'linux', channel: 'guest' }];
  const results = targets.map((t) => ({ key: t.key, state: 'changed', accounts: [{ account: 'root', state: 'changed' }, { account: 'pending', state: 'verify-pending' }] })); results[0].accounts.push({ account: 'lost', state: 'changed' });
  const job = (mode) => ({ mode, enabled: true, targets, results, secrets: Object.fromEntries(targets.map(({ key }) => [key, mode === 'change' ? { plan: { root: NEW[key], pending: 'x' } } : { verify: [{ account: 'root', value: NEW[key] }] }])) });
  const files = [BMF, IDF, GSF]; const bytes = () => files.map((f) => fs.readFileSync(f, 'utf8'));
  try {
    policy('plain'); _resetSecretsPolicyCache(); C._resetGuestCopyQueueForTest();
    stores(); G.saveGpuGuestSettings({ vcenters: { vcE: { enabled: true, username: 'root', password: 'Old#Guest-1' } } });
    const before = bytes(); assert.ok(before[0].includes('Old#Bm-0') && before[1].includes('Old#Id-0') && before[2].includes('Old#Guest-1'), '전제: 이 엣지의 등록부는 평문이다');
    const p = await countWrites(() => C.syncEdgeStored(job('change')));
    assert.deepEqual(p.out, { updated: 0, skipped: 4, failed: 0, reasons: { 'no-value': 1, 'edge-plain': 3 }, unsaved: targets.map(({ key }) => ({ key, account: 'root', code: 'edge-plain' })), was: [] }, '적지 못한 서버로도 알린다 — 재검증이 다시 저장한다'); assert.deepEqual(p.n, {});
    C.flushGuestCopies(); assert.deepEqual(bytes(), before, '예전에는 새 비밀번호가 세 파일에 평문으로 남았다');
    policy('encrypted'); _resetSecretsPolicyCache();
    const e = await countWrites(() => C.syncEdgeStored(job('verify')));
    assert.deepEqual(e.out, { updated: 3, skipped: 1, failed: 0, reasons: { 'no-value': 1 }, unsaved: [], was: [] }); assert.deepEqual(e.n, { 'bm-storage.json': 1, 'idrac.json': 1, 'gpu-guest.json': 1 });
    assert.deepEqual([pwOf.bm(bmIds.b0), pwOf.idrac('i0'), G.loadGpuGuestSettings().vcenters.vcE.vms['vcE:vm-1'].password], Object.values(NEW));
    const text = bytes().join('\n'); for (const v of [...Object.values(NEW), 'Old#Bm-1']) assert.equal(text.includes(v), false, '저장된 파일에 평문이 없다');
  } finally { policy('encrypted'); _resetSecretsPolicyCache(); C._resetGuestCopyQueueForTest(); }
});

test('S13 저장 방식을 읽지 못한(잠긴) 엣지도 적지 않는다 — 이때는 건너뜀이 아니라 실패다', () => {
  const sv = { id: 'e1', name: 'e1', host: '10.96.1.1', port: 22, username: 'root', password: 'Old#Lock-1', mounts: ['/'], groups: [], enabled: true };
  const code = `const f = process.env.CONFIG_DIR + '/bm-storage.json'; const b = fs.readFileSync(f, 'utf8');
    const r = await C.syncEdgeStored({ mode: 'verify', enabled: true, targets: [{ key: 'bm:c1', host: '10.96.1.1', channel: 'ssh', port: 22 }], results: [{ key: 'bm:c1', state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }], secrets: { 'bm:c1': { verify: [{ account: 'root', value: 'New#Lock-1' }] } } });
    out = [r, fs.readFileSync(f, 'utf8') === b];`;
  assert.deepEqual(fresh({ 'bm-storage.json': { servers: [sv] }, 'secrets-policy.json.corrupt.1': 'x' }, code, { mode: null }), [{ updated: 0, skipped: 0, failed: 1, reasons: { 'write-failed': 1 }, unsaved: [{ key: 'bm:c1', account: 'root', code: 'write-failed' }], was: [] }, true]);
  assert.deepEqual(fresh({ 'bm-storage.json': { servers: [sv] } }, code), [{ updated: 1, skipped: 0, failed: 0, reasons: {}, unsaved: [], was: [] }, false], '견줄 것: 암호화 엣지는 갱신한다');
});

test('S13 평문으로 저장한다고 알려 온 엣지의 배포 사본에는 새 값을 적지 않는다(엣지가 사본을 받아 자기 저장 방식대로 적는다) — 암호화 엣지 · 저장 방식을 모르는 엣지의 사본은 갱신하고, 암호화로 바꾼 뒤에는 같은 호출이 갱신한다', async () => {
  C._resetGuestCopyQueueForTest(); E._resetForTest();
  const EDGES = ['edge-a', 'edge-b', 'edge-c', 'edge-d'];
  for (const a of EDGES) AG.setAssignedGpuGuest(a, { vcenters: { vcP: { enabled: true, username: 'root', password: 'Old#Copy-1' } } });
  const claim = (agent, enc) => E.takeEdgeJobs(agent, { tls: true, enc });   // 엣지는 묶음을 가져갈 때 자기 저장 방식을 함께 알린다
  for (const a of ['Edge-A', 'edge-d']) claim(a, false); claim('edge-b', true); claim('edge-c', null);      // edge-c 는 저장 방식을 싣지 않았다(옛 판) — 모름이지 평문이 아니다
  const it = item('vm:vcP:vm-3', 'root', 'New#Copy-1', { vcenterId: 'vcP', family: 'linux' });
  const sync = async () => { const [r] = await C.syncStoredMany([it], { opId: 'op-p' }); C.flushGuestCopies(); return [r.updated, r.skipped.map((k) => `${k.where}:${k.code}`), r.failed, EDGES.map((a) => JSON.stringify(AG.getAssignedGpuGuest(a)).includes('New#Copy-1'))]; };
  assert.deepEqual(await sync(), [['gpu-guest-edge', 'gpu-guest-edge'], ['gpu-guest-edge:edge-plain', 'gpu-guest-edge:edge-plain'], [], [false, true, true, false]], '예전에는 중앙이 사본에 적은 값이 그 엣지의 gpu-guest.json 에 평문으로 남았다');
  for (const enc of [true, false]) { for (const a of ['edge-a', 'edge-d']) claim(a, enc); assert.deepEqual(await sync(), [enc ? ['gpu-guest-edge', 'gpu-guest-edge'] : [], [], [], [true, true, true, true]], '사본이 이미 새 값이면 막을 것도 갱신했다고 할 것도 없다'); }
  C._resetGuestCopyQueueForTest(); E._resetForTest();
});

test('S13 회차를 닫을 때 갱신하는 공통 값도 같다 — 평문 엣지로 내려가는 게스트 공용 계정 · 그 엣지가 스캔하는 iDRAC 대역 계정은 옛 값으로 두고 사유를 남긴다', async () => {
  await reset({ credSync: true });
  E.takeEdgeJobs('edge-p', { tls: true, enc: false }); E.takeEdgeJobs('edge-q', { tls: true, enc: true });   // edge-r 은 모름
  const NEW = 'New#Shared-1'; let saved = [];
  /** 단일 비밀번호 회차 하나 — 대상이 전부 NEW 로 검증돼 있다. */
  const done = async (kind, campaign, rows) => {
    const op = await O.createOp({ campaign, kind, method: 'single', singleScope: 'all', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5 }, { by: 'alice', _targets: { rows } });
    for (const { key } of rows) { await Lg.planValues(op.id, campaign, [{ key, account: 'root', value: NEW, name: key, ip: '', corp: 'vc1', kind: 'x' }], { by: 'alice' }); await Lg.markSent(op.id, key, 'root'); assert.equal((await Lg.commitVerified(op.id, campaign, key, 'root', {})).ok, true); }
    return op;
  };
  const VC = { vcP: 'Edge-P', vcQ: 'edge-q', vcR: 'edge-r' };
  const copies = Object.fromEntries(Object.entries(VC).map(([vc, agent]) => [agent, { vcenters: { [vc]: { username: 'root', password: 'Old#Shared-1', vms: { [`${vc}:vm-1`]: { username: 'root', password: 'Old#Own-1' } } } } }]));
  const os = {
    bmstor: { registryLoadError: () => null, listBmServersRaw: () => [] }, keyStore: { keyStoreLoadError: () => null }, refs: {}, guestScans: { guestScanCredJobs: () => [] },
    gpu: { loadGpuGuestSettings: () => ({ vcenters: {} }) }, store: { get: () => ({ vms: Object.keys(VC).map((vc) => ({ id: `${vc}:vm-1`, vcenterId: vc, name: 'v1', guestOS: 'Rocky Linux 9 (64-bit)' })) }) },
    agentGpu: { listAssignedGpuGuestAgents: () => Object.keys(copies).map((agent) => ({ agent })), getAssignedGpuGuest: (a) => copies[a], setAssignedGpuGuest: (a, p) => { saved.push([a, p.vcenters]); } },
  };
  const op = await done('os', '공용 평문', Object.keys(VC).map((vc) => ({ ...bm(vc), key: `vm:${vc}:vm-1`, kind: 'vm-linux', vcenterId: vc, corp: vc })));
  const wrote = (vc) => [VC[vc], { [vc]: { password: NEW, vms: { [`${vc}:vm-1`]: null } } }];
  let r = await C.syncSharedForOp(op.id, { _deps: os });
  assert.deepEqual([r.guestShared, r.errors, saved], [{ updated: 2, stale: 1, failed: 0 }, ['edge-plain'], [wrote('vcQ'), wrote('vcR')]]);
  assert.match(C.sharedSyncNote(r), /게스트 공용 계정 — 갱신 2 · 건너뜀 1 · 평문으로 저장하는 엣지/); assert.equal(JSON.stringify(r).includes('Shared-1'), false);
  // 사람이 그 엣지에 새 값을 이미 넣어 두었으면 더 남길 것이 없다 — 공용 값을 가리는 VM 전용 항목(옛 값)을 정리하는 예전 동작 그대로다
  copies['Edge-P'].vcenters.vcP.password = NEW; saved = []; r = await C.syncSharedForOp(op.id, { _deps: os });
  assert.deepEqual([r.guestShared, r.errors, saved[0]], [{ updated: 3, stale: 0, failed: 0 }, [], wrote('vcP')]);
  // iDRAC 스캔 대역 — 그 대역을 평문 엣지가 스캔하면 찾은 장비를 대역 계정으로 그 엣지의 등록부에 적는다
  const AGENT = { rp: 'EDGE-P', rq: 'edge-q', rr: 'edge-r', rl: '', rs: 'edge-p' }; const ids = Object.keys(AGENT);   // rs = 평문 엣지지만 사람이 새 값을 이미 넣어 둔 대역
  //   엣지가 스캔하는 대역은 그 엣지에만 등록된 장비가 없는 것을 알 때만 고친다(v3.141 5C-6) — 두 엣지의 장비 목록을 받아 두었다
  const RI = await import('../src/collector/remoteInventory.js'); fs.writeFileSync(path.join(tmp, 'collectors.json'), JSON.stringify({ collectors: ['edge-q', 'edge-r'].map((x) => ({ id: x, name: x, url: `https://${x}.example:4000`, token: 't', enabled: true })) })); for (const x of ['edge-q', 'edge-r']) RI.setCollectorServers(x, 'dc1', []);
  const range = (id) => ({ id, datacenterId: 'dc1', ranges: [], username: 'root', password: id === 'rs' ? NEW : 'Old#Range-1', agent: AGENT[id] });
  const id = await done('idrac', '대역 평문', ids.map((x) => ({ ...bm(x), key: `idrac:${x}`, kind: 'idrac', family: 'device', channel: 'idrac', account: 'root' })));
  saved = []; r = await C.syncSharedForOp(id.id, { _deps: { keyStore: { listAccountsRaw: () => [] }, idrac: { loadRegistry: () => ids.map((x) => ({ id: x, username: 'root', scanRangeId: x })), isHpeEntry: () => false, makeScanReplaceScope: ({ scanRangeId }) => (s) => s.scanRangeId === scanRangeId }, scanRanges: { listScanRanges: () => ids.map(range), getScanRangeRaw: range, saveScanRanges: (b) => { saved.push(b.id); return { ok: true }; } } } });
  assert.deepEqual([r.scanRanges, r.errors, saved], [{ updated: 4, stale: 1, failed: 0 }, ['edge-plain'], ['rq', 'rr', 'rl', 'rs']]);
  E._resetForTest();
});

test('S6 저장된 값이 이미 새 값이면 파일을 다시 쓰지 않는다(재검증 · 사람이 먼저 고친 경우) — 공용 계정이 이미 새 값인 VM 에는 전용 항목을 만들지 않고, 아직 쓰지 않은 앞의 값이 있으면 마지막 값이 이긴다', async () => {
  stores(); C._resetGuestCopyQueueForTest(); E._resetForTest();
  const shared = { vcenters: { vcS: { enabled: true, username: 'root', password: 'Same#Guest' } } }; G.saveGpuGuestSettings(shared); AG.setAssignedGpuGuest('edge-s', shared);
  const vm = (value) => item('vm:vcS:vm-1', 'root', value, { vcenterId: 'vcS', family: 'linux' });
  const own = () => [G.loadGpuGuestSettings(), AG.getAssignedGpuGuest('edge-s')].map((s) => (s.vcenters.vcS.vms || {})['vcS:vm-1']?.password ?? null);
  const run = (items, o = { opId: 'op-same' }) => countWrites(async () => { const r = await C.syncStoredMany(items, o); C.flushGuestCopies(); return r.map((x) => x.updated); });
  const same = [item(`bm:${bmIds.b0}`, 'root', 'Old#Bm-0'), item('idrac:i0', 'root', 'Old#Id-0'), vm('Same#Guest')];
  assert.deepEqual([I.loadRegistry()[0].pwBy, await run(same), I.loadRegistry()[0].pwBy], [undefined, { out: [[], [], []], n: { 'idrac.json': 1 } }, I.PW_BY_ROTATE], '이미 새 값인 iDRAC 줄에는 일괄 변경의 값이라는 표지만 한 번 채운다(없으면 다음 대역 스캔이 옛 계정으로 되돌린다)');
  assert.deepEqual(await run(same), { out: [[], [], []], n: {} }, '예전에는 바뀐 것이 없어도 등록부 전체를 다시 봉인해 썼다 — 갱신했다고 말하지도 않는다');
  assert.deepEqual(own(), [null, null], '예전에는 공용 값과 같은 전용 항목을 만들어, 뒤에 공용 값을 고쳐도 그 VM 에 닿지 않았다');
  assert.deepEqual(await run([same[0], item(`bm:${bmIds.b1}`, 'root', 'New#Bm-1'), same[1]]), { out: [[], ['bmstor'], []], n: { 'bm-storage.json': 1 } }); assert.deepEqual([pwOf.bm(bmIds.b0), pwOf.bm(bmIds.b1)], ['Old#Bm-0', 'New#Bm-1']);
  await C.syncStoredMany([vm('Other#Guest')]); assert.deepEqual([(await run([vm('Same#Guest')])).n, own()], [{}, [null, null]], '모아 둔 앞의 값이 파일에 남지 않는다');
  // 배포 사본을 세 번 못 써서 버린 뒤 — 파일에 못 쓴 값은 메모리에도 남지 않는다(agentGpuGuestConfig 가 되돌린다). 다음 재검증이 '이미 그 값' 으로 읽고 건너뛰지 않고 다시 쓴다
  const late = [vm('Late#Guest')]; const ow = console.warn; console.warn = () => {};
  try { await countWrites(async () => { await C.syncStoredMany(late, { opId: 'op-late' }); for (let i = 0; i < 3; i += 1) C.flushGuestCopies(); }, ['central-agent-gpu-guest.json']); } finally { console.warn = ow; }
  assert.deepEqual([own(), (await run(late)).n, (await run(late)).n], [['Late#Guest', null], { 'central-agent-gpu-guest.json': 1 }, {}]); assert.deepEqual(own(), ['Late#Guest', 'Late#Guest']);
  const t = { key: 'bm:c0', host: '10.96.0.1', channel: 'ssh', port: 22 };
  const e = await countWrites(() => C.syncEdgeStored({ mode: 'verify', enabled: true, targets: [t], results: [{ key: t.key, accounts: [{ account: 'root', state: 'changed' }] }], secrets: { [t.key]: { verify: [{ account: 'root', value: 'Old#Bm-0' }] } } }));
  assert.deepEqual(e, { out: { updated: 0, skipped: 0, failed: 0, reasons: {}, unsaved: [], was: [] }, n: {} }, '엣지의 재검증도 같다'); C._resetGuestCopyQueueForTest();
});

/* ══ S8 · S9 — 설정 저장: 받지 못한 값을 '저장했습니다' 라고 하지 않는다 · 대기 중인 승인 요청을 말없이 지우지 않는다 ══ */

const refused = (fn) => { try { fn(); return null; } catch (e) { return e; } };

test('S8 틀린 형 · 범위 밖의 값은 400 이다 — 지금 값을 그대로 둔 채 저장했다고 하지 않는다(숫자 · 켬끔 · 방식 · 단계 · 차단기 · 새 값 기준) · 숫자 글자와 안 준 칸은 받는다', async () => {
  await reset(); St._resetSettingsPendingForTest();
  const now = JSON.stringify(St.loadSettings());
  const nums = [['batchSize'], ['concurrency'], ['perAccountTries'], ['perTargetTries'], ['tryWindowMin'], ['reverifyHours'], ['revealSeconds'], ['winrmPort'], ['breaker', 'consecutive'], ['breaker', 'sameReason'], ['breaker', 'minSample'], ['breaker', 'failPct'], ['complexity', 'minLen']];
  const at = (p, v) => (p.length === 1 ? { [p[0]]: v } : { [p[0]]: { [p[1]]: v } }); const range = (p) => p.reduce((o, k) => o[k], { ...St.LIMITS, complexity: { minLen: St.LIMITS.minLen } });
  const bad = [];
  for (const p of nums) { const [lo, hi] = range(p); for (const v of ['', null, 'abc', '1e1', ' 5', 5.5, true, {}, [5], lo - 1, hi + 1, String(hi + 1)]) bad.push([at(p, v), [lo, hi]]); }
  for (const p of [['twoPerson'], ['revert'], ['credSync'], ['window', 'enabled'], ['complexity', 'upper'], ['complexity', 'lower'], ['complexity', 'digit'], ['complexity', 'special']]) for (const v of ['false', 0, null, '']) bad.push([at(p, v)]);
  for (const v of ['RESET', '', null, 1]) bad.push([{ winMode: v }]);
  for (const v of ['5, 25', null, {}, [], [0, 100], [5, 101], ['a', 100], [null, 100], [5.5, 100]]) bad.push([{ waves: v }]);
  for (const k of ['breaker', 'complexity']) for (const v of ['x', null, [3], 5]) bad.push([{ [k]: v }]);
  for (const k of ['linuxLogin', 'winLogin']) for (const v of [[], ['', '  '], [null]]) bad.push([{ [k]: v }]);   // 비운 계정 칸 — 예전에는 지금 값을 둔 채 저장했다고 답했다
  for (const [patch, lim] of bad) {
    const label = JSON.stringify(patch); const e = St.settingsFormatIssue(patch);
    assert.deepEqual([e?.status, e?.code, e?.expose], [400, 'bad-input', true], `${label} — 라우트가 OTP 를 쓰기 전에 거절한다`); assert.match(e.message, /저장하지 않았습니다$/); if (lim) assert.ok(e.message.includes(`${lim[0]}~${lim[1]}`), `${label} — 받는 범위를 말한다: ${e.message}`);
    for (const f of [() => St.saveSettings(patch), () => St.proposeSettings(patch, { by: 'a', approvers: 0 }), () => St.proposeSettings(patch, { by: 'a', approvers: 1 })]) assert.equal(refused(f)?.status, 400, label);
  }
  assert.equal(JSON.stringify(St.loadSettings()), now); assert.equal(St.pendingSettings(), null, '승인 요청으로도 남지 않는다');
  // 받는 것 — 화면이 보내는 전체 설정 그대로 · 숫자 글자(양 끝) · 안 준 칸은 지금 값
  assert.equal(St.settingsFormatIssue(St.loadSettings()), null); assert.equal(St.settingsFormatIssue(JSON.parse(JSON.stringify(St.DEFAULTS))), null); assert.equal(St.settingsFormatIssue({}), null);
  for (const p of nums) for (const v of range(p)) for (const x of [v, String(v)]) { const s = St.saveSettings(at(p, x)); assert.equal(p.reduce((o, k) => o[k], s), v, `${p.join('.')} = ${JSON.stringify(x)}`); }
  await reset();
});

test('S8 단계는 마지막 100 을 포함해 여섯까지다 — 넘으면 400 이고, 저장되거나 읽힌 단계가 상한을 넘지 않는다', async () => {
  await reset(); const max = St.LIMITS.waves; assert.equal(max, 6);
  for (const w of [[1, 2, 3, 4, 5, 6, 100], [1, 2, 3, 4, 5, 6], [10, 20, 30, 40, 50, 60, 70, 100]]) { const e = refused(() => St.saveSettings({ waves: w })); assert.equal(e?.status, 400, JSON.stringify(w)); assert.match(e.message, /마지막 100 을 포함해 6개까지/); }
  assert.deepEqual(St.loadSettings().waves, [100], '예전에는 7단계가 저장되거나(1~6 + 100) 70 이 말없이 빠졌다');
  assert.deepEqual(St.saveSettings({ waves: ['1', 2, 3, 4, 5, 100] }).waves, [1, 2, 3, 4, 5, 100]); for (const w of [[25, 5, 25], [5, 5, 5, 25, 25, 25, 5, 100, 100]]) assert.deepEqual(St.saveSettings({ waves: w }).waves, [5, 25, 100], '차례 · 겹침 · 마지막 100 은 맞춰 준다(뜻이 같다 — 겹친 값은 단계로 세지 않는다)');
  // 예전 판이 저장해 둔 7단계 파일 — 읽을 때 상한 안으로(마지막 100 은 남는다)
  assert.deepEqual(St.normalizeSettings({ waves: [1, 2, 3, 4, 5, 6, 100] }).waves, [1, 2, 3, 4, 5, 100]);
  await reset();
});

test('S8 허용 창을 켠 채 시작과 끝이 같으면 400 이다(하루 0분 — 아무 변경도 나가지 못한다) — 일부 칸만 보낸 저장도 합친 값으로 보고, 창이 꺼져 있거나 창을 건드리지 않은 저장은 막지 않는다', async () => {
  await reset(); St._resetSettingsPendingForTest(); const w = (win, o = {}) => ({ window: win, ...o });
  const e = St.settingsFormatIssue(w({ enabled: true, start: '09:00', end: '09:00' })); assert.deepEqual([e?.status, e?.code], [400, 'window-empty']); assert.match(e.message, /시작과 끝이 같습니다\(09:00\).*끄/); assert.match(e.message, /저장하지 않았습니다$/);
  assert.equal(St.settingsFormatIssue(w({ enabled: true })), null, '안 준 칸끼리 같다고 하지 않는다'); assert.equal(St.settingsFormatIssue(w({ enabled: false, start: '09:00', end: '09:00' })), null);
  // 일부만 보낸 저장 — 지금 값과 합치면 0분이 된다
  St.saveSettings(w({ enabled: true, start: '22:00', end: '06:00' }));
  for (const f of [() => St.saveSettings(w({ start: '06:00' })), () => St.proposeSettings(w({ end: '22:00' }), { by: 'a', approvers: 0 }), () => St.proposeSettings(w({ end: '22:00' }, { perTargetTries: 4 }), { by: 'a', approvers: 1 })]) assert.equal(refused(f)?.code, 'window-empty', '승인이 필요한 변경에 섞여 있어도 요청으로 남기지 않는다');
  assert.deepEqual([St.loadSettings().window.start, St.loadSettings().window.end], ['22:00', '06:00']); assert.equal(St.pendingSettings(), null);
  // 꺼 둔 채로는 저장되지만 그대로 켤 수는 없다 · 끄는 저장은 언제나 된다
  assert.equal(St.saveSettings(w({ enabled: false, start: '07:00', end: '07:00' })).window.end, '07:00'); assert.equal(refused(() => St.saveSettings(w({ enabled: true })))?.code, 'window-empty');
  // 예전 판이 저장해 둔 0분 창 — 창과 무관한 저장은 막지 않고, 끌 수 있다
  const f = path.join(tmp, 'pwrotate-settings.json'); fs.writeFileSync(f, JSON.stringify({ ...St.loadSettings(), window: { ...St.loadSettings().window, enabled: true } }));
  assert.equal(St.saveSettings({ batchSize: 7 }).batchSize, 7); assert.equal(St.saveSettings(w({ enabled: false })).window.enabled, false);
  await reset();
});

test('S9 아무것도 바꾸지 않은 저장은 다른 소유자의 승인 대기 요청을 지우지 않는다 — 설정이 실제로 달라졌을 때만 무효이고, 누가 낸 요청이 무효가 됐는지 돌려준다', async () => {
  await reset(); St._resetSettingsPendingForTest(); const T = Math.floor(Date.now() / 3_600_000) * 3_600_000;   // 정시 경계로 고정
  St.saveSettings({ twoPerson: true, window: { enabled: false, tzByCorp: { vcA: 'Asia/Seoul', vcB: 'UTC' } } });
  const p = St.proposeSettings({ perTargetTries: 4 }, { by: 'alice', approvers: 1, at: T }); assert.equal(p.needApproval, true);
  // bob 이 화면의 값을 그대로 저장(전체 · 일부 · 법인 지도의 차례만 다름)
  const same = { ...St.loadSettings() }; same.window = { ...same.window, tzByCorp: { vcB: 'UTC', vcA: 'Asia/Seoul' } };
  for (const s of [St.loadSettings(), {}, { batchSize: String(St.loadSettings().batchSize) }, same]) { const r = St.proposeSettings(s, { by: 'bob', approvers: 1, at: T + 1 }); assert.deepEqual([r.applied, 'droppedPending' in r], [true, false]); assert.equal(St.pendingSettings(T + 1)?.digest, p.pending.digest, '예전에는 요청이 말없이 사라졌다'); }
  assert.equal(St.approveSettings({ by: 'bob', digest: p.pending.digest, at: T + 2 }).settings.perTargetTries, 4, '남은 요청은 그대로 승인된다');
  // 실제로 바뀌면 무효 — 결과가 말한다(자기 요청이어도 같다)
  St.saveSettings({ perTargetTries: 3 });
  for (const by of ['bob', 'alice']) {
    St.proposeSettings({ perTargetTries: 5 }, { by: 'alice', approvers: 1, at: T });
    const r = St.proposeSettings({ batchSize: St.loadSettings().batchSize === 6 ? 5 : 6 }, { by, approvers: 1, at: T + 1 });
    assert.deepEqual([r.applied, r.droppedPending], [true, { requestedBy: 'alice', requestedAt: T }]); assert.equal(St.pendingSettings(T + 1), null);
  }
  // 시한이 지난 요청 · 요청이 없는 저장 — 무효로 했다고 하지 않는다
  St.proposeSettings({ perTargetTries: 5 }, { by: 'alice', approvers: 1, at: T });
  for (const at of [T + St.SETTINGS_APPROVAL_TTL_MS, T + St.SETTINGS_APPROVAL_TTL_MS + 1]) assert.equal('droppedPending' in St.proposeSettings({ batchSize: St.loadSettings().batchSize === 6 ? 5 : 6 }, { by: 'bob', approvers: 1, at }), false);
  St._resetSettingsPendingForTest(); await reset();
});

/* ══ S10 — ‘포탈 DB’ 화면의 설명이 실제 보존 정리와 같다 ══ */

test('S10 포탈 DB 화면의 두 설명(표 · 자세히)이 실제 정리 규칙을 말한다 — 시도 기록 · 이력 · 값이 실린 이력의 기간 · 원장은 지우지 않음', async () => {
  const { detailFor } = await import('../src/insights/portalDb.js'); const { guideFor } = await import('../src/insights/dbGuide.js');
  const days = [Pr.ATTEMPT_KEEP_DAYS, Pr.HIST_KEEP_DAYS, Pr.HIST_VALUE_KEEP_DAYS].map((n) => `${n.toLocaleString('en-US')}일`); const g = guideFor('pwrotate.db');
  for (const [where, text] of [['표', detailFor('pwrotate.db').retention], ['자세히', g.retention]]) {
    for (const d of days) assert.ok(text.includes(d), `${where} — ${d}: ${text}`);
    assert.match(text, /검증된 새 값이 있을 때만/, where); assert.match(text, /원장/, where); assert.match(text, /후보/, where);
    assert.doesNotMatch(text, /시간 기반 prune 없음\.|시간 기준 정리가 없습니다/, `${where} — 예전 문구: 정리가 없다고 했다`);
  }
  assert.ok(g.sources.includes('server/src/pwrotate/prune.js')); assert.equal(Pr.PRUNE_EVERY_TICKS * 10, 360, '문구의 약 6시간 = 10분 틱 36번');
});

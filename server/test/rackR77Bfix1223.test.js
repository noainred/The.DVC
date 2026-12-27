/**
 * 랙 실장도 77회차 — 커밋 전 점검(다섯 번째)에서 확정된 것(닫은 회차 · 검증).
 *  · su 로 확인할 수 없는 서버(su 를 wheel 로 제한 · 터미널을 요구하는 su)는 몇 번을 눌러도 ‘검증 대기’ 였다 — root 가 될 수 있는 세션이면 shadow 해시와 대조한다(예전에는 로그인할 수 없는 계정만 · 첫 계정만)
 *  · 단계 도중 멈춘 서버를 다시 점검해 놓으면, 그 사이 다른 회차가 잡은 서버를 ‘이어 하기’ 가 다시 바꿨다 — 두 회차가 한 서버를 바꿔 장비에 든 비밀번호가 포탈 어디에도 남지 않았다
 *  · 로그인 계정의 값이 한 번 거부되면 원장의 지금 값으로 되돌려도 앞 값만 번갈아 넣어 끝나지 않았다 · 방금 확인된 로그인 계정을 ‘거부되어’ 라고 말했다 · 이어서 바꾸면 ‘저장 계정 갱신 안 함’ 이 메모에서 사라졌다
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77b'); const { S, R, L, BM, fleet, sent, hook, targets, mk, wait, addB, up, acct } = G; const { db } = G;
const EN = await import(`${S}/pwrotate/engine.js`); const { warn } = console; console.warn = () => {}; const rt = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => { const t = rt(f, ms, ...a); if (ms >= 60_000) t.unref?.(); return t; };   // 응답 없는 걸음을 버리는 시험이 있다 — 그 시한이 시험을 붙잡지 않게
after(() => { console.warn = warn; globalThis.setTimeout = rt; G.done(); });
const row = async (op, k) => (await targets(op)).get(k); const verify = (op) => wait(R.startVerify(op, {}).catch((e) => ({ err: `${e.status} ${e.message}` }))); const viaSu = () => /trySu/.test(new Error().stack);
const said = (ip, old = 'OLD-1') => sent.filter(([h]) => h === ip).map(([, a, v]) => `${a}/${v === old ? '앞' : v === fleet.get(ip)[a] ? '새' : v}`).join(' ');
const hashOf = (seen) => (h, q, d) => { seen.push(`${q.escalation}:${q.account}`); return d[q.account] === q.value ? 'ok' : 'reject'; };

/** admin 으로 들어가 바꾸는 서버 하나를 바꾸고(su 는 판정하지 못한다 · root 직접 로그인은 direct) 회차를 돌려준다. */
async function changed(name, ip, { direct = false, extra = [], self = false, close = false } = {}) {
  const k = addB(name, ip); fleet.set(ip, Object.fromEntries(['admin', 'root', ...extra].map((a) => [a, 'OLD-1']))); hook.login = (h, a) => (h !== ip || a === 'admin' ? null : viaSu() ? 'error' : direct ? null : 'reject');
  const op = (await mk(`회차-${name}`, [k], { accounts: { linuxLogin: ['admin'], root: true, loginSelf: self, extra } })).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' }); await wait(R.startWave(op, { by: 'a', ackAttention: true }));
  if (close) await R.closeOp(op, {}); return { k, op };
}

test('su 로 확인할 수 없는 서버 — root 가 될 수 있으면 해시와 대조해 한 번에 판정한다(열린 회차 · 닫은 회차) · root 로 직접 로그인해 보지 않는다 · 사람이 바꾼 값이면 거부로 안다', { timeout: 60_000 }, async () => {
  for (const [name, ip, close] of [['HA1', '10.95.1.1', false], ['HA2', '10.95.1.2', true]]) {
    const { k, op } = await changed(name, ip, { close }); assert.equal((await row(op, k)).rawState, 'verify-pending', name); const seen = []; hook.hash = hashOf(seen); sent.length = 0; await verify(op); hook.hash = null;
    const t = await row(op, k); assert.deepEqual([t.state, seen, said(ip)], ['changed', ['sudo-nopasswd:root'], 'admin/앞 root/새'], `${name} ${t.detail}`); assert.equal((await L.currentValue(k, 'root')).value, fleet.get(ip).root);
  }
  const { k, op } = await changed('HA3', '10.95.1.3'); fleet.get('10.95.1.3').root = 'BY-HAND'; const seen = []; hook.hash = hashOf(seen); await verify(op); hook.hash = null; assert.deepEqual([(await row(op, k)).state, (await row(op, k)).reason, seen.length], ['check', 'verify-reject', 1]);
});

test('해시로도 모르면(권한 · 알 수 없는 방식) — 열린 회차는 ‘검증 대기’ 그대로, 닫은 회차는 그 계정으로 직접 들어가 본다', { timeout: 60_000 }, async () => {
  for (const [name, ip, close, want, tries] of [['HB1', '10.95.2.1', false, 'verify-pending', 'admin/앞 root/새'], ['HB2', '10.95.2.2', true, 'changed', 'admin/앞 root/새 root/새']]) {
    const { k, op } = await changed(name, ip, { direct: true, close }); hook.hash = () => 'unknown'; sent.length = 0; await verify(op); hook.hash = null; assert.deepEqual([(await row(op, k)).rawState, said(ip)], [want, tries], name);
  }
});

test('로그인 계정이 비밀번호 로그인을 받지 않게 된 서버(열쇠만) — 닫은 회차는 직접 확인해 보고, 그래도 모르면 어느 계정을 모르는지 말한다', { timeout: 60_000 }, async () => {
  const ip = '10.95.9.1'; const { k, op } = await changed('NP1', ip, { close: true }); hook.login = (h, a) => (h !== ip ? null : a === 'admin' ? 'nopw' : 'reject'); await verify(op); const t = await row(op, k);
  assert.deepEqual([t.rawState, t.detail], ['verify-pending', '검증 못 함 — root 의 새 비밀번호가 맞는지 판정하지 못했습니다(서버에서 직접 확인하세요)']);
});

test('su 가 답한 것(맞음 · 거부)은 해시로 다시 묻지 않는다', { timeout: 60_000 }, async () => {
  for (const [name, ip, pw, want] of [['HD1', '10.95.4.1', '', 'changed'], ['HD2', '10.95.4.2', 'BY-HAND', 'check']]) {
    const { k, op } = await changed(name, ip); if (pw) fleet.get(ip).root = pw; hook.login = (h, a) => (h !== ip || a === 'admin' || viaSu() ? null : 'reject'); const seen = []; hook.hash = hashOf(seen); await verify(op); hook.hash = null; assert.deepEqual([(await row(op, k)).state, seen], [want, []], name);
  }
});

/* ── 두 회차 · 한 서버 ── */
test('단계 도중 멈춘 서버를 다시 점검해 놓으면 그 단계에서도 빠진다 — 그 뒤 새 회차가 잡은 서버를 앞 회차의 ‘이어 하기’ 가 바꾸지 않는다 · 앞 판이 남긴 줄은 켤 때 치운다', { timeout: 60_000 }, async () => {
  const [ipA, ipB] = ['10.95.5.1', '10.95.5.2']; const [a, b] = [addB('RS1', ipA), addB('RS2', ipB)]; const set = G.St.loadSettings(); G.St.saveSettings({ ...set, batchSize: 1, concurrency: 1 }); const op1 = (await mk('이어-1', [a, b])).id; G.St.saveSettings(set);
  await wait(R.startPrecheck(op1)); await R.makePlan(op1, {}, { by: 'a' }); hook.login = null; hook.change = async () => { R.stopOp(op1); return true; }; await wait(R.startWave(op1, { by: 'a', ackAttention: true })); hook.change = null;
  const wave = (k) => db.get('SELECT wave FROM op_targets WHERE op_id = ? AND key = ?', op1, k).wave; const x = (await row(op1, a)).rawState === 'pending' ? a : b; const ip = x === a ? ipA : ipB; assert.equal(wave(x), 0, '단계에 든 채 멈췄다');
  const move = (host) => { const e = BM.listBmServersRaw().find((s) => `bm:${s.id}` === x); assert.ok(BM.saveBmServer({ ...e, host, password: 'OLD-1' }).ok); }; move('10.95.5.99'); await wait(R.startPrecheck(op1, { all: true })); move(ip); assert.deepEqual([(await row(op1, x)).preState, wave(x)], ['excluded', -1]);
  const op2 = (await mk('이어-2', [x])).id; await wait(R.startPrecheck(op2)); assert.equal((await row(op2, x)).preState, 'pending'); const go = () => R.startWave(op1, { by: 'a', ackAttention: true }).then(wait).catch((e) => e.message); assert.match(await go(), /이 단계에 넣을 서버가 없습니다/);
  // 앞 판이 남긴 줄(단계에 든 채 빠진 서버)
  db.run('UPDATE op_targets SET wave = 0 WHERE op_id = ? AND key = ?', op1, x); R._resetRunnerForTest(); await R.recover(); assert.equal(wave(x), -1); assert.match(await go(), /이 단계에 넣을 서버가 없습니다/); assert.equal(fleet.get(ip).root, 'OLD-1'); await R.closeOp(op1, {}); await R.closeOp(op2, {});
});

test('넣기 직전에 예정 값이 이 회차의 것이 아니게 됐으면 넣지 않는다 — 원장에 남지 않을 비밀번호를 장비에 넣지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.95.5.9'; const k = addB('PM1', ip); let taken = false; hook.login = (h) => { if (h === ip && taken) db.run("UPDATE ledger SET plan_op = '다른-회차' WHERE key = ?", k); return null; };
  const op = (await mk('예정-1', [k])).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' }); taken = true; await wait(R.startWave(op, { by: 'a', ackAttention: true })); hook.login = null; const t = await row(op, k);
  assert.deepEqual([t.state, t.reason, fleet.get(ip).root, db.get("SELECT COUNT(*) AS n FROM ledger WHERE key = ? AND phase = 'sent'", k).n], ['failed', 'plan-missing', 'OLD-1', 0]); await R.closeOp(op, {});
});

/* ── 로그인 값 ── */
/** 두 계정을 모두 바꾼 뒤 결과를 받기 전에 꺼진다 — 두 계정(root 와 admin, extra 를 주면 root 와 그 계정)의 결과를 모르는 서버. */
async function lost(name, ip, { close = false, extra = '', value = '' } = {}) {
  const k = addB(name, ip); fleet.set(ip, { admin: 'OLD-1', root: 'OLD-1', ...(extra ? { [extra]: 'OLD-1' } : {}) }); hook.login = null; const accounts = { linuxLogin: ['admin'], root: true, loginSelf: !extra, extra: extra ? [extra] : [] };
  if (value) { const seen = (await mk(`앞서-${name}`, [k], { candidates: [value], accounts })).id; await wait(R.startPrecheck(seen)); await R.closeOp(seen, {}); }   // 이미 그 값인가 보려고 넣어 봤다 — 거부 한 번이 남는다
  const op = (await mk(`끊김-${name}`, [k], { accounts, ...(value ? { method: 'single', singleScope: 'all' } : {}) })).id; await wait(R.startPrecheck(op)); await R.makePlan(op, value ? { single: { values: { '*': value } } } : {}, { by: 'a' });
  let n = 0; let hit; const at = new Promise((r) => { hit = r; }); hook.change = async (h, a, v) => { fleet.get(ip)[a] = v; n += 1; if (n === 2) { hit(); await new Promise(() => {}); } return true; };
  R.startWave(op, { by: 'a', ackAttention: true }).then((x) => x.done).catch(() => null); await at; await new Promise((r) => { rt(r, 8); }); hook.change = null; R._resetRunnerForTest(); await R.recover(); if (close) await R.closeOp(op, {}); return { k, op };
}
const later = () => db.run('UPDATE attempts SET ts = ts - 7200000');   // 시도 창이 지났다

test('su 로 모르는 계정이 여럿이면 모두 대조한다(예전에는 첫 계정만 어떤 계정인지 물었다) · 디렉터리 계정은 shadow 에 없어 대조하지 않는다', { timeout: 60_000 }, async () => {
  for (const [name, ip, dom, want, asked] of [['HC1', '10.95.3.1', '', 'changed', ['root', 'svc']], ['HC2', '10.95.3.2', 'svc', 'sent', ['root']]]) {
    const { k, op } = await lost(name, ip, { extra: 'svc' }); hook.login = (h, a) => (h !== ip || a === 'admin' ? null : viaSu() ? 'error' : 'reject'); hook.domain = dom; const seen = []; hook.hash = hashOf(seen); await verify(op); hook.hash = null; hook.domain = '';
    assert.deepEqual([(await row(op, k)).state, seen.map((x) => x.split(':')[1]).sort()], [want, asked], `${name} ${(await row(op, k)).detail}`);
  }
});

test('로그인 계정의 값이 한 번 거부된 뒤 원장의 지금 값으로 되돌리면 — 안내대로 다시 누르는 두 번 안에 끝난다(예전에는 앞 값만 되풀이했다)', { timeout: 60_000 }, async () => {
  for (const [name, ip, close] of [['LP1', '10.95.6.1', false], ['LP2', '10.95.6.2', true]]) {
    const { k, op } = await lost(name, ip, { close }); const na = fleet.get(ip).admin; let su = 'error'; hook.login = (h, a) => (h !== ip || a !== 'root' ? null : viaSu() ? su : 'reject'); await verify(op);   // admin 의 새 값만 확인됐다
    su = null; fleet.get(ip).admin = 'HAND'; await verify(op); assert.match((await row(op, k)).detail, /다시 누르면 사전 점검에서 들어간 비밀번호로 들어가 봅니다/, name); fleet.get(ip).admin = na;
    later(); await verify(op); assert.match((await row(op, k)).detail, /다시 누르면 원장의 지금 비밀번호로 들어가 봅니다/, name); later(); await verify(op); assert.equal((await row(op, k)).state, 'changed', `${name} ${(await row(op, k)).detail}`);
  }
});

test('방금 새 값이 확인된 로그인 계정을 ‘거부되어’ 라고 하지 않는다 — 다시 누르면 그 값으로 들어가 나머지 계정을 확인한다(새 값을 앞서 후보로 넣어 거부된 적이 있어 처음에는 앞 값으로 들어가 본다)', { timeout: 60_000 }, async () => {
  const NEW = 'Zx9-Same-Value-1234'; for (const [name, ip, close] of [['SG1', '10.95.7.1', false], ['SG2', '10.95.7.2', true]]) {
    const { k, op } = await lost(name, ip, { close, value: NEW }); hook.login = (h, a) => (h !== ip || a !== 'root' || viaSu() ? null : 'reject'); await verify(op); let t = await row(op, k); assert.notEqual(t.state, 'changed', name);
    assert.match(t.detail, /^검증 못 함 — 로그인 계정\(admin\)의 새 비밀번호를 확인했습니다\(다시 누르면 그 비밀번호로 들어가 나머지 계정을 확인합니다\)$/, name); assert.notEqual(t.reason, 'via-rejected', name); await verify(op); t = await row(op, k); assert.equal(t.state, 'changed', `${name} ${t.detail}`);
  }
});

test('일부만 바뀐 서버를 ‘다시 대기로’ 로 이어서 바꿔도 한 번에 바꾼 것과 같은 메모다 — ‘저장 계정 갱신 안 함(…)’ 이 사라지지 않는다', { timeout: 60_000 }, async () => {
  acct('co', 'os', 'ops1', 'OLD-1'); const memo = []; hook.login = null;
  for (const [n, split] of [[1, false], [2, true]]) {
    const ip = `10.95.8.${n}`; await up([`w${n},vcC,,,,${ip},,co,central`]); const k = `bm:${BM.listBmServersRaw().find((x) => x.host === ip).id}`; fleet.set(ip, { root: 'OLD-1', ops1: 'OLD-1' });
    const op = (await mk(`공통-${n}`, [k], { accounts: { linuxLogin: ['root'], root: true, loginSelf: true, extra: ['ops1'] } })).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {}, { by: 'a' });
    if (split) { hook.change = async (h, a) => a !== 'root'; await wait(R.startWave(op, { by: 'a', ackAttention: true })); hook.change = null; assert.equal((await R.retryTargets(op, [k])).reset, 1); }
    await wait(R.startWave(op, { by: 'a', ackAttention: true })); const t = await row(op, k); assert.equal(t.state, 'changed'); memo.push(t.detail); await R.closeOp(op, {});
  }
  assert.match(memo[0], /저장 계정 갱신 안 함\(/); assert.equal(memo[1], memo[0]);
});

test('검증(순수) — su 로 모르는 계정: sudo 비밀번호로 root 가 되면 해시와 대조하고, 될 수 없으면 묻지 않는다 · 닫은 회차는 직접 확인의 맞음만 받는다(거부는 그 계정의 직접 로그인을 막아 둔 것일 수 있다) · 확인이 도중에 깨져도 직접 본다', async () => {
  const run = async ({ sudo = 'not-allowed', hash = 'ok', su = async () => 'error', direct = 'unknown', tell = null, done = false }) => {
    const seen = []; const session = { trySu: su, async probe() { return { accounts: { root: 'local' }, escalation: null }; }, async trySudo(p) { seen.push(`sudo:${p}`); return sudo; }, async verifyHash(o) { seen.push(`해시:${o.escalation}:${o.loginPw}:${o.account}:${o.value}`); return hash; }, async close() {} };
    const ch = { tellsPw: true, async open(_t, _a, _p, { onPw }) { onPw(); return { login: 'ok', session }; }, async validate(_t, a, p, o) { seen.push(`직접:${a}:${p}:${o.direct}`); if (tell !== null) o.onPw(tell); return direct; } };
    const r = await EN.verifyTarget(ch, { key: 'x', family: 'linux', verify: [{ account: 'root', value: 'v', direct: false }], via: { account: 'svc', value: 'w' }, ...(done ? { thenDirect: true } : {}) }); return [r.accounts[0].login, ...seen];
  };
  const H = '해시:sudo:w:root:v'; const D = '직접:root:v:true'; const boom = async () => { throw new Error('끊김'); };
  assert.deepEqual(await run({ sudo: 'ok' }), ['ok', 'sudo:w', H]); assert.deepEqual(await run({ sudo: 'ok', hash: 'reject' }), ['reject', 'sudo:w', H]); assert.deepEqual(await run({ sudo: 'reject' }), ['error', 'sudo:w'], '권한이 없는데 대조를 시키지 않는다'); assert.equal((await run({ sudo: 'ok', hash: 'unknown' }))[0], 'error', '해시로도 모르면 su 의 답 그대로');
  assert.deepEqual(await run({ done: true, direct: 'reject' }), ['error', 'sudo:w', D]); assert.deepEqual(await run({ done: true, direct: 'ok' }), ['ok', 'sudo:w', D]); assert.deepEqual(await run({ done: true, direct: 'lockout' }), ['lockout', 'sudo:w', D]);
  assert.deepEqual(await run({ done: true, su: boom, direct: 'ok' }), ['ok', D]); assert.equal((await run({ su: boom, direct: 'ok' })).includes(D), false, '열린 회차는 직접 보지 않는다');
  assert.equal((await run({ done: true, direct: 'unreachable', tell: false }))[0], 'error', '값은 이미 su 로 넣었다 — 직접 확인이 보내기 전에 끊겨도 ‘보낸 것 없음’ 이 아니다');
});

test('윈도 통로 — 직접 확인은 열어 둔 관리자 로그인을 거치지 않고 그 계정으로 로그인한다', async () => {
  const who = []; const ch = (await import(`${S}/pwrotate/chWinrm.js`)).createWinrmChannel({ _run: async (o) => { who.push(`${o.username}/${o.password}${o.stdin ? ' 안에서' : ''}`); return { stdout: '' }; } }); const t = { key: 'w1', host: '10.95.8.1' };
  assert.equal((await ch.open(t, 'admin', 'A', {})).login, 'ok'); assert.equal(await ch.validate(t, 'svc', 'B', {}), 'unknown'); assert.equal(await ch.validate(t, 'svc', 'B', { direct: true }), 'ok'); assert.deepEqual(who, ['admin/A', 'admin/A 안에서', 'svc/B']);
});

test('다른 회차가 만들어 두고 쓰지 않은 예정 값을 덮으면 그 값을 이력에 남긴다(누가 만든 것인지와 함께) · 제 회차의 것을 다시 만들 때는 아니다', async () => {
  const it = (value) => [{ key: 'bm:hist1', account: 'root', value, name: 'h', ip: '10.95.7.1', corp: '', kind: 'bm' }]; const hist = () => db.all("SELECT op_id, event FROM ledger_hist WHERE key = 'bm:hist1' ORDER BY rowid").map((r) => `${r.op_id}:${r.event}`);
  await L.planValues('회차-가', '작전', it('GA-1')); await L.planValues('회차-가', '작전', it('GA-2')); assert.deepEqual(hist(), ['회차-가:planned', '회차-가:planned']); await L.planValues('회차-나', '작전', it('NA-1')); assert.deepEqual(hist().slice(2), ['회차-가:plan-replaced', '회차-나:planned']);
  const r = await L.revealDropped('bm:hist1', 'root'); assert.deepEqual([r.value, r.event, r.opId], ['GA-2', 'plan-replaced', '회차-가']);
});

test('검증 — 경유 계정이 거부된 뒤 직접 확인이 보내기 전에 끊기면 ‘보낸 것 없음’ 이다(시도로 세지 않는다)', async () => {
  const ch = (tell) => ({ tellsPw: true, async open(_t, _a, _p, { onPw }) { onPw(true); return { login: 'reject' }; }, async validate(_t, _a, _p, { onPw }) { if (tell !== undefined) onPw(tell); return 'timeout'; } });
  const t = { key: 'x', family: 'linux', verify: [{ account: 'root', value: 'v', direct: false }], via: { account: 'svc', value: 'w' }, thenDirect: true }; const of = async (tell) => (await EN.verifyTarget(ch(tell), t)).accounts[0].login; assert.deepEqual([await of(undefined), await of(false), await of(true)], ['unreachable', 'unreachable', 'timeout']);
});

import './_isolateConfig.js';
/**
 * OS 보안 점검 — 디버깅 19회차 메인 연결 회귀(묶음 C 약속 — `pass` · `afterSend` 를 러너 → 실행기 → 엔진 → 통로로 잇는다).
 * 근거: 묶음 C 보고 3절 · 9절('잇기 전에는 실행 경계 없이 시간 경계만') · 18회차 반증 R18-M1.
 *
 *  ① 러너 회차의 실행 한 번마다 표지 하나(`op-<hex>:<mode>:<시작 시각>`) — 사전 점검 · 변경 · 첫 검증 · 재검증 각각 다른 표지 · 한 실행 안에서는 같은 표지 ·
 *     통로의 열기 · 확인 모두에 실린다(비밀번호에서 만든 값이 아니다 — 표지에 값이 없다).
 *  ② `afterSend: true` 는 **이 회차가 그 대상 · 계정에 방금 보낸 예정 값**에만 — 변경 5단계(보낸 뒤 확인) · 첫 검증의 보낸 계정 · 경유 값이 예정 값일 때.
 *     기존 값 찾기 · 재검증에는 없다.
 *  ③ 표지가 장부까지 간다 — 굳은 끊김 키를 가진 대상 둘이 한 실행에 들면 로그온 1 · 나머지 held, 그 실행의 표지는 한 번을 썼다(식힘이 지나도 다시 열리지 않음 · 다른 표지는 열림).
 *  ④ 엣지 일꾼은 중앙 회차의 표지(args.pass)를 실행기에 넘긴다(꼴이 아닌 값은 통로가 없음으로 본다 — 길이만 자른다).
 * 가짜 통로만 쓴다(서버에 접속하지 않는다). 절대 시각 단언 없음.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrotatepass19-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'live';   // 데모는 엣지에 일을 맡기지 않는다(pwrotate/demoMode.js) — ⑤ 는 실제 모드라야 돈다. 접속은 전부 가짜 통로다
delete process.env.SSRF_ALLOW_LOOPBACK;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const ACCT = await import('../src/ossec/acctGate.js');
const H = await import('../src/pwrotate/acctHold.js');
const X = await import('../src/pwrotate/exec.js');
const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const E = await import('../src/pwrotate/edgeOps.js');
const St = await import('../src/pwrotate/settings.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const W = await import('../src/agent/pwrotateWorker.js');

const OLD = 'Old#Pass1-admin'; const OLD_ROOT = 'Old#Root1-root';
const DEF = St.loadSettings();
const BASE_SET = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, perAccountTries: DEF.perAccountTries, perTargetTries: DEF.perTargetTries };
await St.saveSettings({ ...St.loadSettings(), ...BASE_SET });
const db = await pwDb();
const row = (opId, key) => db.get('SELECT state, reason, detail, pre_state, pre_reason FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const bmRow = (id, ip, o = {}) => ({ key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${id}-bm`, hostName: `${id}-bm`, ip, port: 22, vcenterId: 'VC1', corp: 'VC1', corpName: 'VC1', exec: 'local', ad: 'unknown', twin: null, ...o });
const mkOp = (name, rows) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD, OLD_ROOT], accounts: { linuxLogin: ['admin'] }, pilotCount: 5 }, { by: 'alice', _targets: { rows } });
async function startW(id) { let w = await R.startWave(id, { by: 'alice', ackAttention: true }); if (w.needApproval) w = await R.approveWave(id, { by: 'bob' }); await w.done; return w; }
const resetRun = () => { E._resetForTest(); R._resetRunnerForTest(); ACCT._resetAcctMemoryForTest(); };
const PASS_RE = /^op-[0-9a-f]{16}:(precheck|change|verify):\d+$/;

/**
 * 기록하는 가짜 SSH 통로 — 열기 · 확인에 넘어온 옵션(pass · afterSend)만 적는다(값은 적지 않는다).
 * `gate` 가 참이면 실제 장부 손잡이(acctHold.holdGate)를 통로처럼 부른다(③).
 */
/** breakChange: true(첫 변경) · 계정 이름(그 계정의 변경) — 값은 바뀌었는데 결과를 못 받는다 · 그 뒤 su 확인은 판정 못 함. */
function recCh(servers, rec, { gate = false, breakChange = false, noSu = false } = {}) {
  let broke = false;
  const note = (kind, t, account, o, password) => { const x = { kind, key: t.key, account, pass: o?.pass ?? null, afterSend: o?.afterSend === true, periodic: o?.periodic === true, isOld: password === OLD }; rec.push(x); return x; };   // 값은 적지 않는다 — OLD 인지만
  const ch = {
    kind: 'ssh', errorKinds: {}, ...(noSu ? { validateNeedsLogin: true } : {}),   // noSu — 다른 계정의 확인을 통로 validate 로(열린 로그인을 쓰는 통로처럼)
    async open(t, account, password, o = {}) {
      const n = note('open', t, account, o, password);
      if (broke && breakChange === account) return { login: 'unreachable' };   // 로그인 계정의 변경 결과를 못 받은 뒤 — 바로 뒤의 확인도 닿지 못함
      const g = gate ? await H.holdGate(account, password, { pass: o.pass, afterSend: o.afterSend, periodic: o.periodic, signal: o.signal }) : null;
      if (g?.held) { n.held = g.held.why; return { login: 'held', held: g.held }; }
      const sv = servers.get(t.key);
      o.onSecret?.();
      if (sv[account] !== password) { g?.told('reject'); return { login: 'reject' }; }
      g?.told('ok');
      return { login: 'ok', session: { persistent: true, family: 'linux',
        async probe(accts) { const out = {}; for (const a of accts) out[a] = sv[a] != null ? 'local' : 'missing'; return { uid: noSu ? 0 : 1000, escalation: 'sudo-nopasswd', accounts: out, uses: {} }; },
        async trySudo() { return 'not-allowed'; },
        ...(noSu ? {} : {   // noSu — 세션에 su 가 없다(다른 계정의 확인이 통로의 validate 로 간다)
          async trySu(a, pw) { if (breakChange && broke) return 'error'; return sv[a] === pw ? 'ok' : 'reject'; },
          async trySuDropped(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        }),
        async change(p) { sv[p.account] = p.newValue; if (breakChange && !broke && (breakChange === true || breakChange === p.account)) { broke = true; throw new Error('x'); } return { ok: true }; },
        rekey() {}, async close() {} } };
    },
    async validate(t, account, password, o = {}) { note('validate', t, account, o, password); if (broke && breakChange === account) return 'unknown'; o.onSecret?.(); const sv = servers.get(t.key); return sv[account] === password ? 'ok' : 'unknown'; },
  };
  return { ssh: ch, guest: ch };
}

test('① ② 러너 회차 — 실행마다 표지 하나가 모든 열기 · 확인에 실리고, afterSend 는 이 회차가 보낸 예정 값의 확인에만', async () => {
  resetRun();
  const seg = async (rec, fn) => { const from = rec.length; await fn(); return rec.slice(from); };
  // 회차 하나 — 다 바뀜 → 재검증
  const b = bmRow('pass19a', '10.45.19.1'); const servers = new Map([[b.key, { root: OLD_ROOT, admin: OLD }]]);
  const op = await mkOp('pass19-연결', [b]);
  const rec = [];
  X._setChannelsForTest(() => recCh(servers, rec, { noSu: true }));   // su 없는 세션 — 다른 계정(root)의 변경 뒤 확인도 통로 validate 로 간다
  let pre; let chg; let rev; let revAuto;
  try {
    pre = await seg(rec, async () => { const p = await R.startPrecheck(op.id); await p.done; });
    assert.equal((await R.makePlan(op.id, {}, { by: 'alice' })).ok, true);
    chg = await seg(rec, () => startW(op.id));
    assert.equal(row(op.id, b.key).state, 'changed', JSON.stringify(row(op.id, b.key)));
    rev = await seg(rec, async () => { const v = await R.startVerify(op.id, { re: true }); await v.done; });
    revAuto = await seg(rec, async () => { const v = await R.startVerify(op.id, { re: true, auto: true }); await v.done; });
    await R.closeOp(op.id);
  } finally { X._setChannelsForTest(null); }
  // 회차 둘 — 바꾼 결과를 못 받음 → 검증 대기 → 첫 검증
  resetRun();
  const b2 = bmRow('pass19d', '10.45.19.4'); servers.set(b2.key, { root: OLD_ROOT, admin: OLD });
  const op2 = await mkOp('pass19-첫검증', [b2]);
  const rec2 = [];
  X._setChannelsForTest(() => recCh(servers, rec2, { breakChange: true }));
  let chg2; let ver;
  try {
    { const p = await R.startPrecheck(op2.id); await p.done; }
    assert.equal((await R.makePlan(op2.id, {}, { by: 'alice' })).ok, true);
    chg2 = await seg(rec2, () => startW(op2.id));
    assert.equal(row(op2.id, b2.key).state, 'sent', JSON.stringify(row(op2.id, b2.key)));   // 결과를 못 받았고 확인(su)도 하지 못했다 — '변경함' 이 아니라 '변경 보냄 · 결과 모름'(병합 v3.123 규칙)
    X._setChannelsForTest(() => recCh(servers, rec2));
    ver = await seg(rec2, async () => { const v = await R.startVerify(op2.id); await v.done; });
    await R.closeOp(op2.id);
  } finally { X._setChannelsForTest(null); }
  // 회차 셋 — 로그인 계정(admin)의 변경 결과를 못 받음 → 첫 검증의 경유가 이 회차가 보낸 예정 값
  resetRun();
  const b3 = bmRow('pass19e', '10.45.19.5'); servers.set(b3.key, { root: OLD_ROOT, admin: OLD });
  const op3 = await mkOp('pass19-경유', [b3]);
  const rec3 = [];
  X._setChannelsForTest(() => recCh(servers, rec3, { breakChange: 'admin' }));
  let ver3;
  try {
    { const p = await R.startPrecheck(op3.id); await p.done; }
    assert.equal((await R.makePlan(op3.id, {}, { by: 'alice' })).ok, true);
    await startW(op3.id);
    assert.equal(row(op3.id, b3.key).state, 'sent', JSON.stringify(row(op3.id, b3.key)));
    X._setChannelsForTest(() => recCh(servers, rec3));
    ver3 = await seg(rec3, async () => { const v = await R.startVerify(op3.id); await v.done; });
    await R.closeOp(op3.id);
  } finally { X._setChannelsForTest(null); }
  // 회차 넷 — su 가 없는 세션(다른 계정의 확인이 통로 validate) · root 의 변경 결과를 못 받음 → 첫 검증의 root 확인이 보낸 예정 값
  resetRun();
  const b4 = bmRow('pass19g', '10.45.19.7'); servers.set(b4.key, { root: OLD_ROOT, admin: OLD });
  const op4 = await mkOp('pass19-확인', [b4]);
  const rec4 = [];
  X._setChannelsForTest(() => recCh(servers, rec4, { breakChange: 'root', noSu: true }));
  let ver4;
  try {
    { const p = await R.startPrecheck(op4.id); await p.done; }
    assert.equal((await R.makePlan(op4.id, {}, { by: 'alice' })).ok, true);
    await startW(op4.id);
    assert.equal(row(op4.id, b4.key).state, 'sent', JSON.stringify(row(op4.id, b4.key)));
    X._setChannelsForTest(() => recCh(servers, rec4, { noSu: true }));
    ver4 = await seg(rec4, async () => { const v = await R.startVerify(op4.id); await v.done; });
    await R.closeOp(op4.id);
  } finally { X._setChannelsForTest(null); }
  const v4 = ver4.filter((x) => x.account === 'root');
  assert.ok(v4.length > 0 && v4.every((x) => x.afterSend), `첫 검증의 보낸 계정(root) 확인은 afterSend — ${JSON.stringify(ver4)}(수정 전: false)`);
  assert.ok(ver4.filter((x) => x.account === 'admin').every((x) => !x.afterSend), '보내지 않은 경유(admin — 원장 현재 값)에는 없다');
  const sent3 = new Set(db.all("SELECT DISTINCT account FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'sent'", b3.key, op3.id).map((r) => r.account));
  assert.equal(sent3.has('admin'), true, `시험 준비: admin 을 보냈다 — ${JSON.stringify([...sent3])}`);
  assert.ok(ver3.length > 0 && ver3.every((x) => x.account !== 'admin' || x.afterSend), `경유 admin 은 보낸 예정 값 — afterSend(수정 전: false) · ${JSON.stringify(ver3)}`);
  assert.ok(ver3.some((x) => x.account === 'admin' && x.afterSend && x.pass?.startsWith(`${op3.id}:verify:`)));
  const sentAccts = new Set(db.all("SELECT DISTINCT account FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'sent'", b2.key, op2.id).map((r) => r.account));
  for (const [name, s, mode, id] of [['사전 점검', pre, 'precheck', op.id], ['변경', chg, 'change', op.id], ['재검증', rev, 'verify', op.id], ['변경(못 받음)', chg2, 'change', op2.id], ['첫 검증', ver, 'verify', op2.id]]) {
    assert.ok(s.length > 0, `${name}: 통로를 불렀다`);
    const passes = [...new Set(s.map((x) => x.pass))];
    assert.equal(passes.length, 1, `${name}: 실행 한 번에 표지 하나 — ${JSON.stringify(passes)}(수정 전: [null])`);
    assert.match(String(passes[0]), PASS_RE, name); assert.equal(passes[0].split(':')[1], mode, name);
    assert.equal(passes[0].startsWith(`${id}:`), true, `${name}: 회차 id 로 시작`);
    assert.equal(/Old#|Pass1|Root1/.test(passes[0]), false, `${name}: 표지에 값이 없다`);
  }
  assert.equal(new Set([pre, chg, rev, chg2, ver].map((s) => s[0].pass)).size, 5, '실행마다 다른 표지');
  // ② afterSend — 사전 점검 · 재검증 · 기존 값 찾기(변경 실행의 처음 열기)에는 없다
  assert.deepEqual(pre.filter((x) => x.afterSend), [], '사전 점검(기존 값 찾기)에는 없다');
  assert.deepEqual(rev.filter((x) => x.afterSend), [], '재검증(원장 현재 값)에는 없다');
  // 20회차 R20-L5(사용자 결정 '자동은 보내지 않음'): 주기 재검증(auto)만 periodic — 장부가 굳은 끊김 키로 보내지 않는다
  assert.ok(revAuto.length > 0 && revAuto.every((x) => x.periodic && !x.afterSend), `주기 재검증은 periodic — ${JSON.stringify(revAuto)}(수정 전: false)`);
  assert.equal([...pre, ...chg, ...rev].some((x) => x.periodic), false, '사람이 누른 실행에는 없다');
  assert.equal(chg[0].afterSend, false, `변경의 첫 열기는 기존 값 찾기 — ${JSON.stringify(chg[0])}`);
  assert.equal(chg2[0].afterSend, false);
  // 변경 뒤 확인(5단계 — 로그인 계정 자신의 열기)에만
  assert.deepEqual(chg.slice(1).map((x) => [x.account, x.afterSend]), chg.slice(1).map((x) => [x.account, true]), `변경 뒤 확인은 afterSend — ${JSON.stringify(chg)}(수정 전: false)`);
  assert.ok(chg.slice(1).some((x) => x.account === 'admin'), `로그인 계정 admin 의 변경 뒤 확인이 통로를 지났다 — ${JSON.stringify(chg)}`);
  assert.ok(chg.slice(1).some((x) => x.kind === 'validate' && x.account === 'root'), `다른 계정 root 의 변경 뒤 확인(통로 validate)이 지났다 — ${JSON.stringify(chg)}`);
  assert.ok(rev.some((x) => x.kind === 'validate' && x.account === 'root' && !x.afterSend), '재검증의 root 확인에는 없다');
  // 첫 검증: 이 회차가 보낸 계정의 예정 값(경유 포함)만 afterSend
  assert.ok(ver.length > 0);
  for (const x of ver) assert.equal(x.afterSend, sentAccts.has(x.account), `첫 검증 ${x.account}: 보낸 계정이면 afterSend — ${JSON.stringify(ver)} · 보낸 계정 ${JSON.stringify([...sentAccts])}`);
});

test('③ 표지가 장부까지 — 굳은 끊김 키(식힘 지남)를 가진 대상 둘이 한 사전 점검에 들면 로그온 1 · 나머지 held · 그 실행의 표지는 한 번을 썼다', async () => {
  resetRun();
  const a = bmRow('pass19b', '10.45.19.2'); const c = bmRow('pass19c', '10.45.19.3');
  const servers = new Map([[a.key, { root: OLD_ROOT, admin: 'Other#1' }], [c.key, { root: OLD_ROOT, admin: 'Other#2' }]]);   // OLD 는 둘 다 틀린 값
  // 굳은 끊김을 식힘보다 앞서 만든다(장부 시계 주입 — 시험이 기다리지 않는다)
  const cr = { username: 'admin', password: OLD };
  const at = Date.now() - ACCT.CRED_COOLDOWN_MS - 60_000;
  const guard = (() => { const book = new Map(); return { markAuthStopped(id, dev, reason) { book.set(id, { since: at, at, attempts: 1, reason }); return book.get(id); }, clearAuthStop: (id) => book.delete(id), peekAuthStop: (dev) => book.get(dev.id) || null, authStopFor: (dev) => book.get(dev.id) || null, unreadable: () => null }; })();
  const run = ACCT.createAcctRun({ concurrency: 1, guard, stopDev: (vc, x) => ({ id: `acct|${vc}|${x.username}`, username: x.username, password: x.password }), now: () => at, sessionOf: () => ({}), validate: async () => { throw Object.assign(new Error('InvalidGuestLogin'), { guestAuth: true }); } });
  for (const [vc, vm] of [['A', 'a1'], ['A', 'a2'], ['B', 'b1'], ['B', 'b2']]) {
    const g = run.gateOf(cr); const rel = await run.acquire(g, vc);
    try { if (run.blockedWhy(g, vc, cr)) continue; run.begin(g, vc, cr); try { await run.reject(g, vc, 'x', vm); } finally { await run.end(g, vc); } } finally { rel(); }
  }
  run.close();
  assert.equal(ACCT._ledgerOfForTest(cr)?.cut?.hard, true, '시험 준비: 굳은 끊김');
  const op = await mkOp('pass19-장부', [a, c]);
  const rec = [];
  X._setChannelsForTest(() => recCh(servers, rec, { gate: true }));
  try {
    const p = await R.startPrecheck(op.id); await p.done;
    const pass = rec[0]?.pass;
    assert.match(String(pass), PASS_RE);
    // 대상 둘이 같은 키(admin · OLD)를 넣으려 했다 — 장부가 그 실행에 한 번만 내줬다(거부 → 다시 끊김 · 다른 대상은 held · 다음 후보로)
    const oldTries = rec.filter((x) => x.account === 'admin' && x.isOld);
    assert.equal(oldTries.length, 2, JSON.stringify(rec));
    assert.deepEqual(oldTries.map((x) => x.held || 'sent').sort(), ['acct-cut', 'sent'], `끊긴 키는 실행에 한 번 — ${JSON.stringify(oldTries)}`);
    assert.equal(rec.every((x) => x.pass === pass), true, '한 실행 · 한 표지');
    const pre = [row(op.id, a.key), row(op.id, c.key)];
    assert.equal(pre.some((r) => r.pre_reason === 'acct-held' || /게스트 계정 장부/.test(r.detail || '')), true, `held 가 대상 판정 · 메모에 남는다 — ${JSON.stringify(pre)}`);
    // 20회차 R20-L1: 장부가 풀린 뒤 다시 점검하면 앞 판정의 장부 메모가 조각 없이 떨어진다(수정 전: 메모 안의 가운뎃점에서 쪼개져 조각이 남고 쌓였다)
    const memoBefore = [row(op.id, a.key).detail || '', row(op.id, c.key).detail || ''];
    assert.ok(memoBefore.some((d) => d.includes('게스트 계정 장부')), JSON.stringify(memoBefore));
    // 그 실행의 표지는 한 번을 썼다 — 식힘이 다시 지나도 같은 표지로는 열리지 않고, 다른 표지(다음 실행)는 식힘 뒤 열린다
    const later = Date.now() + 2 * ACCT.CRED_COOLDOWN_MS;
    const same = await ACCT.acctOutsideTry(cr, { pass, now: () => later });
    assert.equal(same.go, false, `같은 실행 표지는 한 번을 썼다 — ${JSON.stringify(same)}(수정 전: 표지 없음 → 식힘마다 다시 열림)`);
    const other = await ACCT.acctOutsideTry(cr, { pass: `${op.id}:precheck:1`, now: () => later });
    assert.equal(other.go, true, `다른 실행은 식힘 뒤 한 번 — ${JSON.stringify(other)}`);
    if (other.ticket) ACCT.acctOutsideTold(other.ticket, 'none', { now: later });
    // 장부가 풀린 뒤(재시작 · 통함) 다시 점검 — 앞 판정의 장부 메모가 조각 없이 떨어진다(수정 전: '(이름 · 값)' · '(통하면 풀림 · 거부면 …)' 조각이 남아 쌓였다)
    ACCT._resetAcctMemoryForTest();
    { const p2 = await R.startPrecheck(op.id); await p2.done; }
    for (const k of [a.key, c.key]) {
      const d = row(op.id, k).detail || '';
      assert.equal(/게스트 계정 장부|이름과 값|통하면 풀림|결과 모름|식힘이 지난 뒤/.test(d), false, `장부 메모 조각이 남지 않는다 — ${JSON.stringify(d)}`);
    }
    await R.closeOp(op.id, { cancel: true });
  } finally { X._setChannelsForTest(null); }
});

test('④ 엣지 일꾼 — 중앙 회차의 표지(args.pass)를 실행기에 넘긴다 · 글자가 아니면 없음 · 길이만 자른다', async () => {
  const seen = [];
  const _runBatch = async (batch, o) => { seen.push(o.pass); return batch.targets.map((t) => ({ key: t.key, state: 'pending', reason: '', attempts: [] })); };
  const job = (args) => ({ id: 'j1', kind: 'precheck', ttlMs: 60_000, args: { targets: [{ key: 'bm:e1', channel: 'ssh', family: 'linux', host: '10.45.19.9', port: 22 }], ...args }, secretArgs: { targets: { 'bm:e1': { tries: [], rootTries: [] } } } });
  await W.runPwRotateJob(job({ pass: 'op-0123456789abcdef:precheck:1700000000000' }), { _runBatch });
  await W.runPwRotateJob(job({ pass: 42 }), { _runBatch });
  await W.runPwRotateJob(job({}), { _runBatch });
  await W.runPwRotateJob(job({ pass: 'x'.repeat(400) }), { _runBatch });
  assert.deepEqual(seen.slice(0, 3), ['op-0123456789abcdef:precheck:1700000000000', null, null], '수정 전: [undefined, undefined, undefined]');
  assert.equal(seen[3].length, 160);
});

test('⑤ 엣지 회차 — 중앙이 묶음 args 에 표지를 싣고(비밀 아님) · 엣지 일꾼 → 실행기 → 통로까지 같은 표지 · 첫 검증의 afterSend 는 secret 의 verify · via 에 실려 간다', async () => {
  resetRun();
  const rows = [bmRow('pass19f', '10.45.19.6', { exec: 'edge:e19', corp: 'vcE', vcenterId: 'vcE', corpName: '법인E' })];
  const servers = new Map([[rows[0].key, { root: OLD_ROOT, admin: OLD }]]);
  const rec = []; const argsSeen = []; let breakNext = 'admin';
  let stop = false;
  const pump = (async () => {
    while (!stop) {
      for (const job of E.takeEdgeJobs('e19')) {
        argsSeen.push({ kind: job.kind, pass: job.args?.pass ?? null, periodic: job.args?.periodic === true, secretHasPass: JSON.stringify(job.secretArgs || {}).includes(String(job.args?.pass || '\u0000')) });
        const ch = recCh(servers, rec, { breakChange: job.kind === 'change' ? breakNext : false });
        const body = await W.runPwRotateJob(job, { _runBatch: (b, o) => X.runBatch(b, { ...o, _channels: ch }) });
        E.completeEdgeJob(job.id, 'e19', body);
      }
      await new Promise((r) => setTimeout(r, 5));
    }
  })();
  try {
    const op = await mkOp('pass19-엣지', rows);
    { const p = await R.startPrecheck(op.id); await p.done; }
    assert.equal((await R.makePlan(op.id, {}, { by: 'alice' })).ok, true);
    await startW(op.id);
    assert.equal(row(op.id, rows[0].key).state, 'sent', JSON.stringify(row(op.id, rows[0].key)));
    breakNext = false;
    const from = rec.length;
    { const v = await R.startVerify(op.id); await v.done; }
    const ver = rec.slice(from);
    assert.ok(argsSeen.length >= 3, JSON.stringify(argsSeen));
    for (const a of argsSeen) {
      assert.match(String(a.pass), PASS_RE, `엣지 묶음 args 에 표지 — ${JSON.stringify(a)}(수정 전: null)`);
      assert.equal(a.pass.split(':')[1], a.kind, '묶음의 단계와 같은 표지');
      assert.equal(a.secretHasPass, false, '표지는 비밀 칸이 아니라 args 에');
    }
    const passes = new Set(rec.map((x) => x.pass));
    assert.deepEqual([...passes].sort(), [...new Set(argsSeen.map((a) => a.pass))].sort(), '통로가 본 표지 = 중앙이 실은 표지');
    assert.ok(ver.some((x) => x.account === 'admin' && x.afterSend), `엣지 첫 검증의 경유(보낸 예정 값) afterSend — ${JSON.stringify(ver)}(수정 전: false)`);
    assert.equal(argsSeen.some((a) => a.periodic), false, '사람이 누른 묶음에는 주기 표시가 없다');
    // 21회차 R21-L5(시험 공백 Y20 · Y21): 엣지가 도는 주기 재검증 — 중앙이 묶음 args 에 periodic 을 싣고 엣지 일꾼 → 실행기 → 엔진 → 통로까지 간다
    assert.equal(row(op.id, rows[0].key).state, 'changed', JSON.stringify(row(op.id, rows[0].key)));
    const n0 = argsSeen.length; const r0 = rec.length;
    { const v = await R.startVerify(op.id, { re: true, auto: true }); await v.done; }
    const autoArgs = argsSeen.slice(n0); const autoRec = rec.slice(r0);
    assert.ok(autoArgs.length >= 1 && autoArgs.every((a) => a.periodic), `엣지 묶음 args 의 periodic — ${JSON.stringify(autoArgs)}(수정 전: false)`);
    assert.ok(autoRec.length >= 1 && autoRec.every((x) => x.periodic), `엣지 통로가 본 periodic — ${JSON.stringify(autoRec)}`);
    await R.closeOp(op.id);
  } finally { stop = true; await pump; }
});

// v3.118 점검 결과 수정(그룹 X — 서버 실행 쪽). 점검의 재현 스크립트(출력만 찍던 것)를 단정문으로 고정한다.
//   X1 same-as-current 오판 · X4 승인 뒤의 '시작 안 함' 회신 → 결과 모름 · X5 '보냄' 표시는 승인(옛 엣지는 인출) 순간에 · X6 공통 계정의 작전 단위 다시 판정.
//   (X2 · X3 · X7 은 짝 값을 서버에 넣던 기능의 시험이었다 — 2026-12-22 그 기능을 없애며 지웠다. 남은 메모 동작은 pwrotateTwinMemo3118.test.js)
//   가짜 통로 · 가짜 등록부만 쓴다(서버 접속 없음). 절대 시간 단언 없음.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwfix118x-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
delete process.env.SSRF_ALLOW_LOOPBACK;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const Lg = await import('../src/pwrotate/ledger.js');
const St = await import('../src/pwrotate/settings.js');
const C = await import('../src/pwrotate/classify.js');
const CS = await import('../src/pwrotate/credsync.js');
const IF = await import('../src/pwrotate/inflight.js');
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
const { runTarget } = await import('../src/pwrotate/engine.js');
const { pwDb } = await import('../src/pwrotate/db.js');
(await import('./_pwTargets.js')).stillRegistered(R, pwDb);   // 재검증은 지금 등록된 서버에만 접속한다(73회차)

/* ── 가짜 서버 · 통로(대상 key → 서버 객체. 두 key 가 같은 객체면 같은 서버의 두 통로다) ── */
const OLD = 'Old#Pass1-admin'; const OLD_ROOT = 'Old#Root1-root';
const servers = new Map();
const chan = () => ({
  async open(t, account, password) {
    const sv = servers.get(t.key);
    if (!sv || sv._down) return { login: 'unreachable' };
    (sv._logins ||= []).push(`${t.key}|${account}|${sv[account] === password ? 'ok' : 'reject'}`);
    if (sv[account] !== password) return { login: 'reject' };
    return { login: 'ok', session: { persistent: true, family: 'linux',
      async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : (sv._sudo ? 'sudo-nopasswd' : 'none'), accounts: o, uses: {} }; },
      async trySudo() { return 'not-allowed'; },
      async trySu(a, pw) { (sv._su ||= []).push(`${t.key}|${a}|${sv[a] === pw ? 'ok' : 'reject'}`); return sv[a] === pw ? 'ok' : 'reject'; },
      async trySuDropped(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
      // 실제 SSH · Linux 게스트 통로와 같이: 거부를 분명히 말하는 확인(비밀번호를 명시한 su) — 짝 값의 변경 전 확인은 이 칸이 있을 때만 나간다(v3.118 2차)
      async change(p) { (sv._changeLog ||= []).push(`${t.key}|${p.account}`); sv[p.account] = p.newValue; return { ok: true }; },
      rekey() {}, async close() {} } };
  },
  // 실제 SSH 통로처럼: 그 계정으로 직접 로그인해 본다 — root 의 직접 로그인이 막힌 서버(_noRootLogin)는 값이 맞아도 '모름'
  async validate(t, a, pw) { const sv = servers.get(t.key); (sv._validate ||= []).push(`${t.key}|${a}`); if (a === 'root' && sv._noRootLogin) return 'unknown'; return sv && sv[a] === pw ? 'ok' : 'unknown'; },
});
const fakeCh = () => ({ ssh: chan(), guest: chan() });
const mkServer = (o = {}) => ({ root: OLD_ROOT, admin: OLD, _sudo: true, ...o });
const bmRow = (id, ip, o = {}) => ({ key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${id}-bm`, hostName: `${id}-bm`, ip, port: 22, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', ...o });
const mk = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD, OLD_ROOT], accounts: { linuxLogin: ['admin'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
async function ready(op, secrets = {}) { const r = await R.startPrecheck(op.id); await r.done; const p = await R.makePlan(op.id, secrets, { by: 'alice' }); assert.equal(p.ok, true, JSON.stringify(p.failures || p.errors || '')); return p; }
async function startW(id, o = {}) { let w = await R.startWave(id, { by: 'alice', ackAttention: true, ...o }); if (w.needApproval) w = await R.approveWave(id, { by: 'bob' }); await w.done; return w; }
const setSettings = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const reset = () => { X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); };
const db = await pwDb();
const row = (opId, key) => db.get('SELECT state, reason, detail, accounts, pre_state, pre_reason, ref, combo, sent_at FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const led = (key, account) => db.get('SELECT cur, prev, plan, plan_op, phase, campaign FROM ledger WHERE key = ? AND account = ?', key, account);
const phases = (key) => Object.fromEntries(db.all('SELECT account, phase FROM ledger WHERE key = ? ORDER BY account', key).map((r) => [r.account, r.phase]));
const curOf = async (key, account) => { const c = await Lg.currentValue(key, account); return c.ok ? c.value : null; };
const staleOf = (key) => db.all('SELECT account FROM ledger_stale WHERE key = ? ORDER BY account', key).map((r) => r.account);
const DEF = St.loadSettings();
const BASE = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, perAccountTries: DEF.perAccountTries, perTargetTries: DEF.perTargetTries };
async function until(fn, what = '조건') { for (let i = 0; i < 2000; i += 1) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 2)); } assert.fail(`${what} 을 기다리다 끝났습니다`); }

const S1 = 'Zx9#Single-Value-2026a';
const single = (v) => ({ single: { values: { '*': v } } });
const mkSingle = (name, rows) => mk(name, rows, { method: 'single', singleScope: 'all', accounts: { linuxLogin: ['root'] }, candidates: [OLD_ROOT] });

/* ══ X1 — same-as-current 오판 ═══════════════════════════════════════════ */

test('X1 종단 — 재검증에서 거부된 원장 값(서버는 옛 값으로 되돌아감)과 같은 새 값을 다시 넣어도 거절하지 않는다(견주지 못한 수로 센다)', async () => {
  reset(); setSettings(BASE);
  const r = bmRow('fa1', '10.7.1.1'); servers.set(r.key, mkServer());
  const op1 = await mkSingle('X1 첫 작전', [r]); await ready(op1, single(S1)); await startW(op1.id);
  assert.equal(servers.get(r.key).root, S1);
  servers.get(r.key).root = OLD_ROOT;   // 스냅샷 되돌리기 등으로 서버 값이 옛 값으로 돌아갔다
  const v = await R.startVerify(op1.id, { re: true }); await v.done;
  assert.equal(row(op1.id, r.key).state, 'check'); assert.deepEqual(staleOf(r.key), ['root']);
  await R.closeOp(op1.id);
  const op2 = await mkSingle('X1 둘째 작전', [r]);
  const pre = await R.startPrecheck(op2.id); await pre.done;
  assert.equal(row(op2.id, r.key).pre_state, 'pending', '옛 값으로 사전 점검 통과');
  // 수정 전: { ok:false, failures:[{ issues:['…현재 값과 같습니다…'] }] } — 서버는 OLD_ROOT 인데 원장의 S1 과 같다며 거절했다(그 서버를 S1 로 되돌릴 길이 없었다)
  const p = await R.makePlan(op2.id, single(S1), { by: 'alice' });
  assert.equal(p.ok, true, JSON.stringify(p.failures || ''));
  assert.equal(p.uncompared, 1, '같다고도 다르다고도 하지 않는다 — 견주지 못한 수');
  await startW(op2.id);
  assert.equal(row(op2.id, r.key).state, 'changed'); assert.equal(servers.get(r.key).root, S1); assert.deepEqual(staleOf(r.key), [], '새 값이 검증되면 표지가 지워진다');
  await R.closeOp(op2.id);
});

test('X1 단위 — 거부 표지(a) · 사전 점검이 다른 값으로 로그인(b: 로그인 계정 · su 로 확인한 root)은 견주지 않고, 그 밖은 예전대로 같은 값으로 잡는다', async () => {
  reset(); setSettings(BASE);
  const V = 'Same#Value-2026-xx1'; const OTHER = 'Other#Value-2026-yy2';
  const ids = ['plain', 'stale', 'loginDiff', 'loginSame', 'rootDiff', 'rootNoInfo', 'badCombo', 'moved', 'unknown'];
  const rows = ids.map((id, i) => bmRow(`x1u-${id}`, `10.7.11.${i + 1}`));
  const op = await mk('X1 단위', rows, { accounts: { linuxLogin: ['root'] } });
  // 앞 회차 — 원장의 현재 값은 그 값을 확인한 접속처와 함께 적힌다(접속처를 모르면 견주지 않는다). 대상 기록만 베껴 둔다.
  for (const r of rows) { const t = { ...db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', op.id, r.key), op_id: 'x1-seed' }; db.run(`INSERT INTO op_targets (${Object.keys(t).join(',')}) VALUES (${Object.keys(t).map(() => '?').join(',')})`, ...Object.values(t)); }
  await Lg.planValues('x1-seed', 'x1-seed-camp', rows.map((r) => ({ key: r.key, account: 'root', value: V })), { by: 't' });
  for (const r of rows) assert.equal((await Lg.commitVerified('x1-seed', 'x1-seed-camp', r.key, 'root', {})).ok, true);
  const k = (id) => `bm:x1u-${id}`;
  const fpV = await Lg.fingerprint(V); const fpO = await Lg.fingerprint(OTHER);
  const combo = (id, c) => db.run('UPDATE op_targets SET combo = ? WHERE op_id = ? AND key = ?', typeof c === 'string' ? c : JSON.stringify(c), op.id, k(id));
  assert.equal(await Lg.markStale('x1-seed', k('stale'), 'root'), true);
  combo('loginDiff', { a: 'root', fp: fpO });                 // 사전 점검이 root 로 **다른 값**으로 들어갔다
  combo('loginSame', { a: 'root', fp: fpV });                 // 원장 값 그대로 들어갔다 — 같은 값이 맞다
  combo('rootDiff', { a: 'admin', fp: fpO, rfp: fpO });       // admin 으로 들어가 su 로 확인한 root 값이 원장과 다르다
  combo('rootNoInfo', { a: 'admin', fp: fpO });               // root 값은 확인한 적이 없다(sudo 승격) — 모르는 것을 근거로 삼지 않는다
  combo('badCombo', '{깨진 JSON');
  db.run('UPDATE ledger SET cur_ep = ? WHERE key = ?', JSON.stringify({ k: 'bm', c: 'ssh', h: '10.7.99.1', p: 22, u: '' }), k('moved'));   // (c) 그 뒤 주소가 바뀐 항목 — 앞 장비의 값이다
  db.run("UPDATE ledger SET cur_ep = '' WHERE key = ?", k('unknown'));   // (c) 어디서 확인했는지 모르는 값
  const cmp = await Lg.sameAsCurrent(op.id, rows.map((r) => ({ key: r.key, account: 'root', value: V })));
  assert.deepEqual(cmp.same.map((x) => x.key).sort(), [k('plain'), k('loginSame'), k('rootNoInfo'), k('badCombo')].sort());
  assert.equal(cmp.uncompared, 5, '거부 표지 1 + 다른 값으로 로그인 2 + 접속처가 다르거나 모르는 값 2');
  assert.equal(JSON.stringify(cmp).includes(V), false, '값 · 지문을 돌려주지 않는다'); assert.equal(JSON.stringify(cmp).includes(fpV), false);
  // 값이 다르면 어느 쪽에도 잡히지 않는다(표지 · 조합으로 뺀 것만 견주지 못한 수)
  const cmp2 = await Lg.sameAsCurrent(op.id, rows.map((r) => ({ key: r.key, account: 'root', value: 'Totally#Different-9' })));
  assert.deepEqual(cmp2, { same: [], uncompared: 5, noCurrentServers: 0 });
  await R.closeOp(op.id, { cancel: true });
});

/* ══ X5 — '보냄' 표시는 실행이 시작되는 순간에 · X4 — 승인 뒤의 '시작 안 함' ══ */

const AG = 'ag-fix';
/** 엣지 흉내(자동) — 인출 → (시작 확인) → 실행 → 회신. 점검 · 계획 단계를 지나가게 한다. */
function autoPump(agent, { startAck = true } = {}) {
  let busy = false;
  const iv = setInterval(async () => {
    if (busy) return; busy = true;
    try {
      for (const job of E.takeEdgeJobs(agent, { startAck })) {
        if (job.needStart && !E.startEdgeJob(job.id, agent).go) continue;
        const sec = job.secretArgs?.targets || {};
        const results = await X.runBatch({ mode: job.kind, targets: job.args.targets.map((t) => ({ ...t, ...sec[t.key] })) }, { concurrency: job.concurrency });
        E.completeEdgeJob(job.id, agent, { ok: true, results });
      }
    } finally { busy = false; }
  }, 3);
  return () => clearInterval(iv);
}
/** 엣지 대상 한 대의 회차를 계획까지 — 변경 묶음은 시험이 손으로 다룬다. */
async function edgeOpReady(name, id, ip) {
  const r = bmRow(id, ip, { exec: `edge:${AG}` }); servers.set(r.key, mkServer());
  const op = await mk(name, [r]);
  const stop = autoPump(AG);
  try { await ready(op); } finally { stop(); }
  return { op, r, sv: servers.get(r.key) };
}
const queuedChange = () => until(() => E._peekForTest().find((j) => j.agent === AG && j.kind === 'change' && j.status === 'queued'), '줄 선 변경 묶음');
const runJob = async (job) => { const sec = job.secretArgs?.targets || {}; return X.runBatch({ mode: job.kind, targets: job.args.targets.map((t) => ({ ...t, ...sec[t.key] })) }, { concurrency: job.concurrency }); };

test('X5 큐 — beforeStart 는 실행이 시작되는 그 순간에 한 번(시작 확인 묶음 = 승인 직전 · 옛 엣지 = 인출 직전) · 던지면 승인도 비밀도 나가지 않는다', async () => {
  E._resetForTest();
  const enq = (o, kind = 'change') => E.enqueueEdgeJob('edge-u', kind, { targets: [{ key: 'u:1' }] }, { targets: { 'u:1': { plan: { root: 'SECRET-VALUE' } } } }, o);
  // 시작 확인 묶음: 인출 때는 부르지 않고, 승인 직전에 부른다(그때 상태는 아직 taken)
  let calls = []; let p = enq({ beforeStart: () => { calls.push(E._peekForTest()[0].status); } });
  let g = E.takeEdgeJobs('edge-u', { startAck: true });
  assert.deepEqual(calls, [], '인출만으로는 표시하지 않는다'); assert.ok(g[0].secretArgs);
  assert.equal(E.startEdgeJob(g[0].id, 'edge-u').go, true);
  assert.deepEqual(calls, ['taken'], '표시가 먼저 · 승인(dispatched)이 나중');
  assert.equal(E.startEdgeJob(g[0].id, 'edge-u').go, false); assert.deepEqual(calls, ['taken'], '한 번만');
  E.completeEdgeJob(g[0].id, 'edge-u', { ok: true, results: [] }); assert.equal((await p).ok, true);
  // 표시가 던지면 승인하지 않는다 → 보내지 않은 것으로 닫는다
  for (const bad of [() => { throw new Error('db'); }, () => false, async () => {}]) {
    p = enq({ beforeStart: bad });
    g = E.takeEdgeJobs('edge-u', { startAck: true });
    const s = E.startEdgeJob(g[0].id, 'edge-u');
    assert.equal(s.go, false); assert.equal(s.status, 409);
    const r = await p;
    assert.equal(r.ok, false); assert.equal(r.notSent, true); assert.equal(r.afterGo, undefined); assert.match(r.reason, /보냄 표시를 기록하지 못해 시작하지 않았습니다/);
    assert.equal(E._peekForTest().length, 0);
    assert.equal(E.completeEdgeJob(g[0].id, 'edge-u', { ok: true, results: [] }).stale, true, '닫힌 묶음의 결과는 받지 않는다');
  }
  // 옛 엣지(표지 없는 인출): 인출 직전에 부른다(그때 상태는 queued) — 던지면 비밀을 내주지 않는다
  calls = []; p = enq({ beforeStart: () => { calls.push(E._peekForTest()[0].status); } });
  g = E.takeEdgeJobs('edge-u');
  assert.deepEqual(calls, ['queued']); assert.equal(g.length, 1); assert.equal(E._peekForTest()[0].status, 'dispatched');
  E.completeEdgeJob(g[0].id, 'edge-u', { ok: true, results: [] }); await p;
  p = enq({ beforeStart: () => { throw new Error('db'); } });
  assert.deepEqual(E.takeEdgeJobs('edge-u'), [], '표시하지 못했다 — 비밀이 나가지 않는다');
  assert.equal((await p).notSent, true); assert.equal(E._peekForTest().length, 0);
  // guard 가 막으면 표시하지 않는다(순서: guard → 표시 → 승인)
  calls = []; let stop = false; p = enq({ guard: () => (stop ? '멈춤' : null), beforeStart: () => { calls.push('mark'); } });
  g = E.takeEdgeJobs('edge-u', { startAck: true }); stop = true;
  assert.equal(E.startEdgeJob(g[0].id, 'edge-u').go, false); assert.deepEqual(calls, []); assert.equal((await p).notSent, true);
});

test('X5 종단 — 줄 선(queued) · 가져간(taken) 동안은 원장이 예정 그대로, 승인하는 그 틱에 보냄으로 바뀐다(이력 · sent_at 포함)', async () => {
  reset(); setSettings(BASE);
  const { op, r, sv } = await edgeOpReady('X5 순서', 'fe1', '10.7.5.1');
  const w = await R.startWave(op.id, { by: 'alice', ackAttention: true });
  await queuedChange();
  assert.deepEqual(phases(r.key), { admin: 'planned', root: 'planned' }, '수정 전: 큐에 넣을 때 이미 sent 였다');
  assert.equal(row(op.id, r.key).state, 'running'); assert.equal(row(op.id, r.key).sent_at, null);
  const [job] = E.takeEdgeJobs(AG, { startAck: true });
  assert.equal(job.needStart, true);
  assert.deepEqual(phases(r.key), { admin: 'planned', root: 'planned' }, '가져가기만 했다 — 아직 실행이 아니다');
  const s = E.startEdgeJob(job.id, AG);
  // 승인 응답을 돌려받은 **같은 틱** — await 없이 본다(표시가 승인보다 먼저 끝나 있어야 한다)
  assert.equal(s.go, true);
  assert.deepEqual(phases(r.key), { admin: 'sent', root: 'sent' });
  assert.notEqual(row(op.id, r.key).sent_at, null);
  assert.deepEqual(db.all("SELECT account FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'sent' ORDER BY account", r.key, op.id).map((x) => x.account), ['admin', 'root']);
  E.completeEdgeJob(job.id, AG, { ok: true, results: await runJob(job) });
  await w.done;
  assert.equal(row(op.id, r.key).state, 'changed'); assert.notEqual(sv.root, OLD_ROOT);
  await R.closeOp(op.id);
});

test('X5 종단 — 줄 서 있거나 가져가기만 한 동안 중앙이 재시작해도 그 서버는 결과 모름이 아니라 대기로 돌아온다 · 승인한 뒤의 재시작은 결과 모름', async () => {
  for (const step of ['queued', 'taken', 'dispatched']) {
    reset(); setSettings(BASE);
    const { op, r, sv } = await edgeOpReady(`X5 재시작 ${step}`, `fe2${step}`, `10.7.5.${step.length + 10}`);
    await R.startWave(op.id, { by: 'alice', ackAttention: true });
    await queuedChange();
    if (step !== 'queued') { const [job] = E.takeEdgeJobs(AG, { startAck: true }); if (step === 'dispatched') assert.equal(E.startEdgeJob(job.id, AG).go, true); }
    // 재시작 흉내: 큐(메모리) · 실행 표가 사라지고 복구가 돈다
    E._resetForTest(); R._resetRunnerForTest();
    await R.recover();
    const t = row(op.id, r.key);
    if (step === 'dispatched') { assert.equal(t.state, 'sent', '승인이 나갔다 — 다시 보내지 않고 검증부터'); assert.deepEqual(phases(r.key), { admin: 'sent', root: 'sent' }); }
    else { assert.equal(t.state, 'pending', `수정 전: sent(결과 모름) — 한 번도 나가지 않은 서버였다(${step})`); assert.deepEqual(phases(r.key), { admin: 'planned', root: 'planned' }); }
    assert.equal((await O.opRow(op.id)).status, 'paused');
    assert.deepEqual(sv._changeLog || [], []);
    await R.closeOp(op.id, { cancel: true });
  }
});

test('X5 종단 — 보냄 표시를 남기지 못하면 승인이 나가지 않는다(한 계정이라도 · 통째로 되돌림) → 대상은 대기 · 옛 엣지 인출도 같다', async () => {
  for (const startAck of [true, false]) {
    reset(); setSettings(BASE);
    const { op, r, sv } = await edgeOpReady(`X5 표시 실패 ${startAck}`, `fe3${startAck ? 'a' : 'o'}`, `10.7.5.${startAck ? 31 : 32}`);
    const w = await R.startWave(op.id, { by: 'alice', ackAttention: true });
    await queuedChange();
    // 한 계정의 예정 값이 이 회차의 것이 아니게 됐다(있어서는 안 되는 상태) — 표시가 실패해야 한다
    db.run("UPDATE ledger SET plan_op = 'someone-else' WHERE key = ? AND account = 'root'", r.key);
    if (startAck) {
      const [job] = E.takeEdgeJobs(AG, { startAck: true });
      const s = E.startEdgeJob(job.id, AG);
      assert.equal(s.go, false, '표시 실패면 승인하지 않는다'); assert.equal(s.status, 409);
    } else assert.deepEqual(E.takeEdgeJobs(AG), [], '옛 엣지: 비밀을 내주지 않는다');
    assert.deepEqual(phases(r.key), { admin: 'planned', root: 'planned' }, '먼저 표시한 계정(admin)도 되돌려졌다 — 반만 표시된 채로 남지 않는다');
    await w.done;
    db.run('UPDATE ledger SET plan_op = ? WHERE key = ? AND account = ?', op.id, r.key, 'root');
    assert.equal(row(op.id, r.key).state, 'pending'); assert.equal(row(op.id, r.key).sent_at, null);
    assert.deepEqual(sv._changeLog || [], []); assert.equal(E._peekForTest().length, 0);
    assert.match((await O.opRow(op.id)).note, /보냄 표시를 기록하지 못해 시작하지 않았습니다/);
    await R.closeOp(op.id, { cancel: true });
  }
});

test('X5 종단 — 옛 엣지(표지 없는 인출)는 인출하는 그 틱에 보냄으로 바뀐다', async () => {
  reset(); setSettings(BASE);
  const { op, r } = await edgeOpReady('X5 옛 엣지', 'fe4', '10.7.5.41');
  const w = await R.startWave(op.id, { by: 'alice', ackAttention: true });
  await queuedChange();
  assert.deepEqual(phases(r.key), { admin: 'planned', root: 'planned' });
  const [job] = E.takeEdgeJobs(AG);
  assert.equal(job.needStart, undefined); assert.deepEqual(phases(r.key), { admin: 'sent', root: 'sent' });
  E.completeEdgeJob(job.id, AG, { ok: true, results: await runJob(job) });
  await w.done;
  assert.equal(row(op.id, r.key).state, 'changed');
  await R.closeOp(op.id);
});

test('X4 큐 — 승인 뒤의 시작 안 함 회신: 변경 묶음만 afterGo · 점검 · 검증 묶음과 승인 전(taken)은 예전 그대로', async () => {
  E._resetForTest();
  for (const [kind, started, want] of [['change', true, true], ['change', false, undefined], ['precheck', true, undefined], ['verify', true, undefined], ['ad', true, undefined]]) {
    const p = E.enqueueEdgeJob('edge-u', kind, { targets: [{ key: 'u:1' }] }, { x: 1 });
    const g = E.takeEdgeJobs('edge-u', { startAck: true });
    if (started) assert.equal(E.startEdgeJob(g[0].id, 'edge-u').go, true);
    assert.deepEqual(E.completeEdgeJob(g[0].id, 'edge-u', { ok: false, notStarted: true, reason: 'EDGE-TEXT' }), { ok: true });
    const r = await p;
    assert.equal(r.ok, false); assert.equal(r.notSent, true); assert.equal(r.afterGo, want, `${kind} · 승인 ${started}`);
    assert.equal(JSON.stringify(r).includes('EDGE-TEXT'), false);
    assert.equal(E._peekForTest().length, 0);
  }
});

test('X4 종단 — 승인 뒤에 엣지가 시작 안 함을 알리면 대기로 되돌리지 않는다: 결과 모름(edge-after-go) + 메모 · 원장은 보냄 그대로 · 다시 보내지지 않는다', async () => {
  reset(); setSettings(BASE);
  const { op, r, sv } = await edgeOpReady('X4 승인 뒤', 'fd1', '10.7.4.1');
  const w = await R.startWave(op.id, { by: 'alice', ackAttention: true });
  await queuedChange();
  const [job] = E.takeEdgeJobs(AG, { startAck: true });
  assert.equal(E.startEdgeJob(job.id, AG).go, true);
  E.completeEdgeJob(job.id, AG, { ok: false, notStarted: true, reason: 'EDGE-SAYS' });
  await w.done;
  const t = row(op.id, r.key);
  assert.equal(t.state, 'sent', '수정 전: pending — 승인이 나갔는데 보내지 않았다고 믿었다'); assert.equal(t.reason, 'edge-after-go');
  assert.ok(t.detail.includes(R.AFTER_GO_MEMO)); assert.equal(R.AFTER_GO_MEMO, '엣지가 시작 승인 뒤 시작 안 함을 알림 — 다음 변경 전에 검증');
  assert.ok(Object.hasOwn(C.REASONS, 'edge-after-go'));
  assert.deepEqual(phases(r.key), { admin: 'sent', root: 'sent' }, '예정 값 · 보냄 표시를 거두지 않는다');
  assert.notEqual(led(r.key, 'root').plan, null);
  const o = await O.opRow(op.id);
  assert.match(o.note, /시작 승인 뒤 시작하지 않았다고 알렸습니다/); assert.equal(JSON.stringify([o.note, t.detail]).includes('EDGE-SAYS'), false, '엣지가 보낸 문구는 싣지 않는다');
  // 다음 변경 전에 검증이 강제된다 — 이 서버는 대기가 아니라서 단계 시작이 고르지 않는다(다시 보내지 않는다)
  await assert.rejects(R.startWave(op.id, { by: 'alice', ackAttention: true }), /넣을 서버가 없습니다/);
  assert.deepEqual(sv._changeLog || [], []);
  // 검증이 확정한다: 엣지 말대로 정말 시작하지 않았으면 새 값이 거부되어 '확인 필요' — 사람이 미변경으로 정리한다
  const stop = autoPump(AG);
  try { for (const want of ['sent', 'check']) { const v = await R.startVerify(op.id); await v.done; assert.equal(row(op.id, r.key).state, want, '랙 77회차: 로그인 계정이 거부된 뒤 한 번 더 — 앞 비밀번호로 들어가 root 까지 본다'); } } finally { stop(); }
  await R.resolveUnchanged(op.id, r.key);
  assert.equal(row(op.id, r.key).state, 'failed'); assert.equal(led(r.key, 'root').plan, null);
  await R.closeOp(op.id);
});

test('X4 종단 — 엣지가 실제로는 실행했는데 시작 안 함이라고 알린 경우(틀린 회신)도 검증이 변경됨으로 확정한다(수정 전이면 대기로 돌아가 다시 보냈다)', async () => {
  reset(); setSettings(BASE);
  const { op, r, sv } = await edgeOpReady('X4 틀린 회신', 'fd2', '10.7.4.2');
  const w = await R.startWave(op.id, { by: 'alice', ackAttention: true });
  await queuedChange();
  const [job] = E.takeEdgeJobs(AG, { startAck: true });
  assert.equal(E.startEdgeJob(job.id, AG).go, true);
  await runJob(job);   // 서버는 바뀌었다
  E.completeEdgeJob(job.id, AG, { ok: false, notStarted: true });
  await w.done;
  assert.equal(row(op.id, r.key).state, 'sent');
  const stop = autoPump(AG);
  try { const v = await R.startVerify(op.id); await v.done; } finally { stop(); }
  assert.equal(row(op.id, r.key).state, 'changed'); assert.equal(await curOf(r.key, 'root'), sv.root); assert.equal(await curOf(r.key, 'admin'), sv.admin);
  await R.closeOp(op.id);
});

test('X4 종단 — 승인 뒤 시작 안 함을 받은 법인은 거기서 멈춘다(다음 묶음을 잇지 않는다 · 남은 서버는 대기)', async () => {
  reset(); setSettings({ ...BASE, batchSize: 1 });
  const rows = ['fd4a', 'fd4b'].map((id, i) => bmRow(id, `10.7.4.${40 + i}`, { exec: `edge:${AG}` }));
  for (const r of rows) servers.set(r.key, mkServer());
  const op = await mk('X4 법인 멈춤', rows);
  const stop = autoPump(AG);
  try { await ready(op); } finally { stop(); }
  const w = await R.startWave(op.id, { by: 'alice', ackAttention: true });
  await queuedChange();
  const [job] = E.takeEdgeJobs(AG, { startAck: true });
  assert.equal(job.args.targets.length, 1);
  assert.equal(E.startEdgeJob(job.id, AG).go, true);
  E.completeEdgeJob(job.id, AG, { ok: false, notStarted: true });
  await w.done;
  assert.equal(E._peekForTest().length, 0, '수정 전 방식(대기로 되돌림)과 달리 — 그리고 둘째 묶음을 줄 세우지도 않는다');
  const first = rows.find((r) => r.key === job.args.targets[0].key); const second = rows.find((r) => r !== first);
  assert.equal(row(op.id, first.key).state, 'sent'); assert.equal(row(op.id, second.key).state, 'pending');
  assert.deepEqual(phases(second.key), { admin: 'planned', root: 'planned' });
  await R.closeOp(op.id, { cancel: true });
  setSettings(BASE);
});

test('X4 종단 — 승인 전(taken)의 시작 안 함 회신은 예전 그대로 대기로 돌아온다(보냄 표시도 없다)', async () => {
  reset(); setSettings(BASE);
  const { op, r } = await edgeOpReady('X4 승인 전', 'fd3', '10.7.4.3');
  const w = await R.startWave(op.id, { by: 'alice', ackAttention: true });
  await queuedChange();
  const [job] = E.takeEdgeJobs(AG, { startAck: true });
  E.completeEdgeJob(job.id, AG, { ok: false, notStarted: true });
  await w.done;
  assert.equal(row(op.id, r.key).state, 'pending'); assert.deepEqual(phases(r.key), { admin: 'planned', root: 'planned' });
  assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'sent'", r.key, op.id).n, 0);
  await R.closeOp(op.id, { cancel: true });
});

/* ══ X6 — 공통 계정의 작전 단위 다시 판정 ═════════════════════════════════ */

const NEW = 'New#Shared-Value1';
/** 서버의 주소 — 회차가 접속한 곳과 등록부의 지금 주소가 같아야 공통 값을 갱신한다(랙 72회차). 번호마다 하나로 굳힌다. */
const ADDR = new Map();
const hostOf = (key, host = '') => { if (!ADDR.has(key)) ADDR.set(key, host || `10.9.200.${ADDR.size + 1}`); return ADDR.get(key); };
function rowsOf(keys, { corp = 'vcA' } = {}) {
  return keys.map((key, i) => ({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `srv-${key}`, hostName: `srv-${key}`, ip: hostOf(key, `10.9.${corp.length}.${i + 1}`), port: 22, corp, corpName: corp, vcenterId: corp, datacenterId: '', exec: 'local', ad: 'unknown', adDc: null, laps: null, source: 'test', account: '' }));
}
const mkShared = async (name, rows, extra = {}) => ({ ...(await O.createOp({ campaign: name, kind: 'os', method: 'single', singleScope: 'all', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } })), campaign: name });
async function verifyLedger(op, key, value) {
  await Lg.planValues(op.id, op.campaign, [{ key, account: 'root', value, name: key, ip: '', corp: 'vcA', kind: 'bm-linux' }], { by: 'alice' });
  await Lg.markSent(op.id, key, 'root');
  assert.equal((await Lg.commitVerified(op.id, op.campaign, key, 'root', {})).ok, true);
}
function osDeps(serverIds, { saved = [] } = {}) {
  const acc = { id: 'acc-1', kind: 'os', username: 'root', password: 'stored-old', logon: '' };
  return {
    bmstor: { registryLoadError: () => null, listBmServersRaw: () => serverIds.map((id) => ({ id, host: hostOf(`bm:${id}`), os: 'linux', agent: '' })) },
    keyStore: { keyStoreLoadError: () => null, accountById: (id) => (id === acc.id ? { ...acc } : null), accountFamily: () => 'linux' },
    refs: { effectiveAccountOf: () => ({ accountId: acc.id, source: 'corp' }) },
    saveAccountChecked: async (p) => { saved.push(p); return { ok: true }; },
    guestScans: { guestScansReadError: () => null, guestScansUndecryptable: () => 0, guestScanCredJobs: () => [], setGuestScanPassword: () => ({ ok: true }) },
    store: { get: () => ({ vms: [] }) },
    gpu: { gpuGuestSettingsLoadError: () => null, loadGpuGuestSettings: () => ({ vcenters: {} }), saveGpuGuestSettings: () => {} },
    agentGpu: { gpuGuestConfigLoadError: () => null, listAssignedGpuGuestAgents: () => [], getAssignedGpuGuest: () => null, setAssignedGpuGuest: () => {} },
  };
}
const SHAPE = ['accounts', 'errors', 'failed', 'guestScans', 'guestShared', 'idracAccounts', 'note', 'ok', 'ran', 'reasons', 'scanRanges', 'skipped', 'updated'];

test('X6 — 닫는 회차가 직접 검증한 서버가 없어 못 보던 공통 값을 작전 단위로 다시 판정해 갱신한다 · 열린 회차가 있으면 거절(아무것도 쓰지 않는다)', async () => {
  const CAMP = 'X6 작전';
  const saved = [];
  const deps = osDeps(['j1', 'j2'], { saved });
  const opA = await mkShared(CAMP, rowsOf(['bm:j1', 'bm:j2'], { corp: 'vcA' }));
  const opB = await mkShared(CAMP, rowsOf(['bm:j2'], { corp: 'vcB' }));
  await verifyLedger(opA, 'bm:j1', NEW);
  // 회차 A 를 닫는다 — j2 가 아직이라 낡음
  await R.closeOp(opA.id, {});
  assert.deepEqual((await CS.syncSharedForOp(opA.id, { by: 'alice', _deps: deps })).accounts, { updated: 0, stale: 1, failed: 0 });
  // 회차 B 는 한 대도 직접 검증하지 못한 채 닫혔다. 그 뒤 j2 가 (회차 A 쪽 이력으로) 뒤늦게 같은 값으로 검증됐다고 하자 — 닫힌 회차의 뒤늦은 검증 · 짝 값 반영이 이런 꼴이다
  let r = await CS.rejudgeShared(CAMP, { by: 'bob', _deps: deps });
  assert.equal(r.ok, false); assert.equal(r.code, 'op-open', '열린 회차(B)가 있다'); assert.equal(r.ran, false); assert.equal(saved.length, 0);
  assert.equal(r.note, CS.REJUDGE_CODES['op-open']);
  await R.closeOp(opB.id, {});
  await verifyLedger({ id: opA.id, campaign: CAMP }, 'bm:j2', NEW);
  // 회차를 닫을 때의 판정은 회차 B 로는 영영 보지 않는다(직접 검증한 서버가 없다)
  assert.deepEqual((await CS.syncSharedForOp(opB.id, { by: 'alice', _deps: deps })).accounts, { updated: 0, stale: 0, failed: 0 }); assert.equal(saved.length, 0);
  r = await CS.rejudgeShared(CAMP, { by: 'bob', _deps: deps });
  assert.equal(r.ok, true); assert.equal(r.code, undefined);
  assert.deepEqual([r.updated, r.skipped, r.failed, r.reasons], [1, 0, 0, {}]);
  assert.deepEqual(r.accounts, { updated: 1, stale: 0, failed: 0 }); assert.equal(r.ran, true);
  assert.equal(r.note, '공통 계정 — 갱신 1 · 건너뜀 0');
  assert.deepEqual(Object.keys(r).sort(), SHAPE, 'syncSharedForOp 의 요약 + ok · 합계 · note');
  assert.equal(saved.length, 1); assert.deepEqual([saved[0].input.id, saved[0].input.password === NEW, saved[0].by], ['acc-1', true, 'bob']);
  const text = JSON.stringify(r);
  for (const v of [NEW, 'stored-old', 'bm:j1', 'acc-1', await Lg.fingerprint(NEW)]) assert.equal(text.includes(v), false, '값 · 지문 · 서버 · 계정 id 가 없다');
  assert.equal(IF.runningPwrotateWork().filter((w) => w.key.includes(':shared:')).length, 0, '끝나면 업그레이드 대기 목록에서 지운다');
});

test('X6 — 거절 코드: 없는 작전 · 이름 없음 · 도는 회차(닫힌 회차의 검증 · 닫기 뒤 갱신) · 겹친 실행 · 갱신을 꺼 둔 작전 / 값이 갈리면 낡음으로만 센다', async () => {
  const saved = [];
  const deps = osDeps(['q1', 'q2'], { saved });
  for (const bad of ['', null, undefined, 5, ['X6 작전']]) assert.equal((await CS.rejudgeShared(bad, { _deps: deps })).code, 'bad-campaign');
  let r = await CS.rejudgeShared('없는 작전 이름', { _deps: deps });
  assert.deepEqual([r.ok, r.code, r.ran, r.updated], [false, 'not-found', false, 0]); assert.deepEqual(Object.keys(r).sort(), [...SHAPE, 'code'].sort());
  // 도는 회차
  const CAMP = 'X6 거절';
  const op1 = await mkShared(CAMP, rowsOf(['bm:q1']));
  const op2 = await mkShared(CAMP, rowsOf(['bm:q2'], { corp: 'vcB' }));
  await verifyLedger(op1, 'bm:q1', NEW); await verifyLedger(op2, 'bm:q2', 'Other#Shared-Value2');
  await R.closeOp(op1.id, {}); await R.closeOp(op2.id, {});
  for (const id of [op1.id, `shared:${op2.id}`]) {
    IF.noteRunStart(id, 'verify');
    try { r = await CS.rejudgeShared(CAMP, { _deps: deps }); } finally { IF.noteRunEnd(id); }
    assert.deepEqual([r.ok, r.code, r.ran], [false, 'running', false]);
  }
  // 겹친 실행 — 하나만 돈다
  const both = await Promise.all([CS.rejudgeShared(CAMP, { _deps: deps }), CS.rejudgeShared(CAMP, { _deps: deps })]);
  assert.deepEqual(both.map((x) => x.code).sort((x, y) => String(x).localeCompare(String(y))), ['busy', undefined].sort((x, y) => String(x).localeCompare(String(y))));
  // 값이 갈린다 — 쓰지 않고 낡음
  const okRun = both.find((x) => x.ok);
  assert.deepEqual([okRun.updated, okRun.skipped, okRun.failed], [0, 1, 0]); assert.equal(saved.length, 0);
  assert.equal((await CS.rejudgeShared(CAMP, { _deps: deps })).ok, true, '끝난 뒤에는 다시 돌릴 수 있다(겹침 표지가 남지 않는다)');
  // 갱신을 꺼 둔 회차뿐인 작전
  const off = await mkShared('X6 꺼둠', rowsOf(['bm:q9']));
  const cur = await O.opRow(off.id);
  await O.setOp(off.id, { cfg: { ...cur.cfg, settings: { ...cur.cfg.settings, credSync: false } } });
  await R.closeOp(off.id, {});
  r = await CS.rejudgeShared('X6 꺼둠', { _deps: deps });
  assert.deepEqual([r.ok, r.code, r.ran], [false, 'disabled', false]);
  // 단일 비밀번호 방식이 아닌 회차가 섞이면 값이 같아도 쓰지 않는다(낡음)
  const mixA = await mkShared('X6 방식 섞임', rowsOf(['bm:q1']));
  const mixB = await mkShared('X6 방식 섞임', rowsOf(['bm:q2'], { corp: 'vcB' }), { method: 'random' });
  await verifyLedger(mixA, 'bm:q1', NEW); await verifyLedger(mixB, 'bm:q2', NEW);
  await R.closeOp(mixA.id, {}); await R.closeOp(mixB.id, {});
  r = await CS.rejudgeShared('X6 방식 섞임', { _deps: deps });
  assert.deepEqual([r.ok, r.updated, r.skipped], [true, 0, 1]); assert.equal(saved.length, 0);
});

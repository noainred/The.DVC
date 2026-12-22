import './_isolateConfig.js';
/**
 * pwrotateFix3118r3.test.js — v3.118 3차 점검 수정(서버 실행 쪽) 회귀.
 *
 * 사용자 승인 원칙: **짝 값은 사전 점검에서 맞은 후보 '뒤에', 시도 예산이 남을 때만 붙인다. 맞는(사전 점검이 확인한) 후보는 절대 덜지 않는다.
 * 불변식 — 짝이 있을 때의 결과와 거부 수는 짝이 없을 때보다 나쁘지 않다.**
 *  ① 불변식 표(예산 · 창 안 기존 거부 · sudo/su · 실행 위치) ② T1~T7 · F4 회귀 ③ 올바른 짝은 예산이 남으면 여전히 '이미 변경됨'.
 * 가짜 통로만 쓴다(서버에 접속하지 않는다). 절대 시간 단언 없음.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwfix3118r3-'));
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
      // 실제 SSH · Linux 게스트 통로와 같이: 거부를 분명히 말하는 확인(비밀번호를 명시한 su). 서버에 _noStrict 를 두면 그 칸이 없는 통로(Windows 꼴)를 흉내 낸다
      ...(sv._noStrict ? {} : { async confirmStrict(a, pw, o) { (sv._strict ||= []).push(`${t.key}|${a}|${sv[a] === pw ? 'ok' : 'reject'}`); return o?.root ? this.trySuDropped(a, pw) : this.trySu(a, pw); } }),
      async change(p) { (sv._changeLog ||= []).push(`${t.key}|${p.account}`); sv[p.account] = p.newValue; return { ok: true }; },
      rekey() {}, async close() {} } };
  },
  // 실제 SSH 통로처럼: 그 계정으로 직접 로그인해 본다 — root 의 직접 로그인이 막힌 서버(_noRootLogin)는 값이 맞아도 '모름'
  async validate(t, a, pw) { const sv = servers.get(t.key); (sv._validate ||= []).push(`${t.key}|${a}`); if (a === 'root' && sv._noRootLogin) return 'unknown'; return sv && sv[a] === pw ? 'ok' : 'unknown'; },
});
const fakeCh = () => ({ ssh: chan(), guest: chan() });
const mkServer = (o = {}) => ({ root: OLD_ROOT, admin: OLD, _sudo: true, ...o });
const vmRow = (id, ip, o = {}) => ({ key: `vm:vc1:${id}`, kind: 'vm-linux', family: 'linux', channel: 'guest', noChannel: '', name: `${id}-vm`, hostName: `${id}-vm`, ip, port: 0, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', moref: 'vm-1', ...o });
const bmRow = (id, ip, o = {}) => ({ key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${id}-bm`, hostName: `${id}-bm`, ip, port: 22, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', ...o });
/** 같은 서버의 두 통로(VM + 등록부) — 두 key 가 같은 서버 객체를 가리킨다. */
function pair(id, ip, { sv = {} } = {}) {
  const a = vmRow(id, ip); const b = bmRow(id, ip);
  const s1 = mkServer(sv); servers.set(a.key, s1); servers.set(b.key, s1);
  return { a, b, sv: s1 };
}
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
const rejectsOf = (key) => db.all("SELECT account FROM attempts WHERE key = ? AND result = 'reject' ORDER BY ts, rowid", key).map((r) => r.account);
/** 회차를 만들 때 굳히는 `ref.twin` 을 흉내 낸다(짝이 다른 회차에 있을 때 — 이미 실려 있으면 덮어쓴다). */
function linkRef(opId, key, twin) { const ref = JSON.parse(row(opId, key).ref); db.run('UPDATE op_targets SET ref = ? WHERE op_id = ? AND key = ?', JSON.stringify({ ...ref, twin }), opId, key); }
/** 한 회차 안의 두 통로를 짝으로 굳힌다(회차를 만들 때 `ref.twin` 을 싣는 배선은 ops.createOp — 이 시험은 그 배선과 무관하게 러너의 동작만 본다). */
function linkPair(opId, a, b) { linkRef(opId, a.key, { key: b.key, name: b.name }); linkRef(opId, b.key, { key: a.key, name: a.name }); }
const DEF = St.loadSettings();
const BASE = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, perAccountTries: DEF.perAccountTries, perTargetTries: DEF.perTargetTries };
async function until(fn, what = '조건') { for (let i = 0; i < 2000; i += 1) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 2)); } assert.fail(`${what} 을 기다리다 끝났습니다`); }

const S1 = 'Zx9#Single-Value-2026a';
const single = (v) => ({ single: { values: { '*': v } } });
const mkSingle = (name, rows) => mk(name, rows, { method: 'single', singleScope: 'all', accounts: { linuxLogin: ['root'] }, candidates: [OLD_ROOT] });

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

function brokenRootChange(key) {
  const base = chan(); let broke = false;
  return { ...base, async open(t, acct, pw, o) {
    const r = await base.open(t, acct, pw, o);
    if (r.session && t.key === key && t.plan && Object.keys(t.plan).length && !broke) {
      const realChange = r.session.change; const realSu = r.session.trySu;
      r.session.change = async (p) => { await realChange(p); broke = true; throw new Error('응답을 받지 못함'); };
      r.session.trySu = async (x, y) => (broke ? 'error' : realSu(x, y));
    }
    return r;
  } };
}

const { verifyTarget } = await import('../src/pwrotate/engine.js');
const { stripComments } = await import('./_stripComments.js');
const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const acctsOf = (opId, key) => JSON.parse(row(opId, key).accounts).map((x) => (typeof x === 'string' ? `${x}:-:-:-` : `${x.account}:${x.state}:${x.reason || '-'}:${x.twin || '-'}`)).sort();
const attemptsOf = (key) => db.all('SELECT account, result FROM attempts WHERE key = ? ORDER BY ts, id', key).map((r) => `${r.account}:${r.result}`);
const changesBy = (sv, key) => (sv._changeLog || []).filter((x) => x.startsWith(`${key}|`));

/* ══ P1 — 짝 값은 '후보 맨 앞' 과 '거부를 분명히 말하는 확인' 두 곳에서만 ════════ */


/* ── 인증 시도를 전부 세는 통로(hunt4) ── */
const auth = (sv, t, kind, a, ok) => { (sv._auth ||= []).push(`${t.key}|${kind}|${a}|${ok ? 'ok' : 'reject'}`); };
const chan4 = () => ({
  async open(t, account, password) {
    const sv = servers.get(t.key);
    if (!sv || sv._down) return { login: 'unreachable' };
    auth(sv, t, 'login', account, sv[account] === password);
    if (sv[account] !== password) return { login: 'reject' };
    const su = (kind) => async (a, pw) => { if (sv._suErr || (kind === 'strict' && sv._strictErr)) { auth(sv, t, kind + '!err', a, sv[a] === pw); return 'error'; } auth(sv, t, kind, a, sv[a] === pw); return sv[a] === pw ? 'ok' : 'reject'; };
    return { login: 'ok', session: { persistent: true, family: 'linux',
      async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : (sv._sudo ? 'sudo-nopasswd' : 'none'), accounts: o, uses: {} }; },
      async trySudo() { return 'not-allowed'; },
      trySu: su('su'), trySuDropped: su('sud'),
      ...(sv._noStrict ? {} : { confirmStrict: (a, pw) => su('strict')(a, pw) }),
      async change(p) { (sv._changeLog ||= []).push(`${t.key}|${p.account}`); sv[p.account] = p.newValue; return { ok: true }; },
      rekey() {}, async close() {} } };
  },
  async validate(t, a, pw) { const sv = servers.get(t.key); auth(sv, t, 'validate', a, sv[a] === pw); return sv && sv[a] === pw ? 'ok' : 'unknown'; },
});
const fakeCh4 = () => ({ ssh: chan4(), guest: chan4() });
const reset4 = () => { X._setChannelsForTest(fakeCh4); E._resetForTest(); R._resetRunnerForTest(); };
const authOf = (sv, key) => (sv._auth || []).filter((x) => x.startsWith(key + '|')).map((x) => x.slice(key.length + 1));
const attAll = (key) => db.all('SELECT account, result, fp FROM attempts WHERE key = ? ORDER BY ts, id', key).map((r) => `${r.account}:${r.result}`);
const summary = (label, sv, key) => { const a = authOf(sv, key); const rec = attAll(key); console.log(`## ${label}: auth=${a.length} rejects=${a.filter((x) => x.endsWith('reject')).length} | recorded=${rec.length} recRej=${rec.filter((x) => x.endsWith(':reject')).length} recUnsure=${rec.filter((x) => x.endsWith(':unsure')).length}\n   auth: ${JSON.stringify(a)}\n   rec:  ${JSON.stringify(rec)}`); };

/* ── 이 파일의 도우미 ── */
const WRONG = 'Wrong#Cand0-zz';
const mk2 = async (name, a, b, extra) => { const op = await mk(name, [a, b], extra); linkPair(op.id, a, b); return op; };
const recRejects = (key) => db.all("SELECT account FROM attempts WHERE key = ? AND result = 'reject' AND COALESCE(op_id, '') != 'seed' ORDER BY ts, id", key).map((r) => r.account);
const authRejects = (sv, key) => authOf(sv, key).filter((x) => x.endsWith('|reject') && !x.includes('!err')).length;
/** 창 안 기존 거부(어느 후보와도 겹치지 않는 지문 — 로그인 계정 · su:root 번갈아). 사전 점검 뒤에 넣는다: 변경 실행의 남은 자리만 줄인다. */
function seedRejects(key, n) { for (let i = 0; i < n; i += 1) db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,?,?,'reject','seed')", Date.now(), key, i % 2 ? 'su:root' : 'admin', `seedFp${i}aaaaaaaaaaaaaaa`); }
/** 엣지 흉내 — `old` 면 짝 값을 모르는 옛 판본 엔진(묶음 비밀의 twin 을 읽지 않는다). 받은 후보(tries · rootTries) 수를 적어 둔다. */
function pump(old, seen = []) {
  let busy = false;
  const iv = setInterval(async () => {
    if (busy) return; busy = true;
    try {
      for (const job of E.takeEdgeJobs(AG, { startAck: !old })) {
        if (job.needStart && !E.startEdgeJob(job.id, AG).go) continue;
        const sec = job.secretArgs?.targets || {};
        for (const k of Object.keys(sec)) { seen.push({ kind: job.kind, key: k, tries: (sec[k].tries || []).length, rootTries: (sec[k].rootTries || []).length, twin: !!sec[k].twin }); if (old) delete sec[k].twin; }
        const results = await X.runBatch({ mode: job.kind, targets: job.args.targets.map((t) => ({ ...t, ...sec[t.key] })) }, { concurrency: job.concurrency });
        E.completeEdgeJob(job.id, AG, { ok: true, results });
      }
    } finally { busy = false; }
  }, 2);
  return () => clearInterval(iv);
}

/* ══ ① 불변식 — 짝이 있을 때의 결과와 거부 수는 짝이 없을 때보다 나쁘지 않다 ═══════ */

let seq = 0;
/**
 * 한 시나리오: 뒤 통로(b)가 먼저 사전 점검을 통과하고(옛 값) → 앞 통로(a)가 자기 회차에서 바꾼 뒤 → 뒤 통로가 변경을 돈다.
 * kind: none(짝 없음 · 다른 서버) · wrong(잘못 이어진 짝 — 주소만 같은 다른 서버) · none-same(짝 없음 · 같은 서버) · right(올바른 짝).
 */
async function scenario({ kind, sudo, perAccount, perTarget, pre, engine, mutate = null }) {
  // su · 계정당 상한 1: 후보 둘([로그인 값, root 값])이면 su 의 첫 추측이 거부되어 대조군부터 승격하지 못한다 — 그 칸은 두 계정이 같은 값인 서버(후보 하나)로 돌린다
  const same = !sudo && perAccount === 1; const candidates = same ? [OLD] : [OLD, OLD_ROOT]; const svOpt = { _sudo: sudo, ...(same ? { root: OLD } : {}) };
  reset4(); await setSettings({ ...BASE, perAccountTries: perAccount, perTargetTries: perTarget });
  seq += 1; const id = `i${seq}`; const ip = `10.44.${seq >> 8}.${seq & 255}`; const camp = `r3-inv-${id}`;
  const edge = engine !== 'local';
  const a = vmRow(id, ip); const b = bmRow(id, ip, edge ? { exec: `edge:${AG}` } : {});
  const svA = mkServer(svOpt); const svB = kind === 'right' || kind === 'none-same' ? svA : mkServer(svOpt);
  servers.set(a.key, svA); servers.set(b.key, svB);
  const seen = []; const stop = edge ? pump(engine === 'edge-old', seen) : () => {};
  try {
    const op2 = await mk(camp, [b], { candidates });
    if (kind === 'wrong' || kind === 'right') linkRef(op2.id, b.key, { key: a.key, name: a.name });
    { const r = await R.startPrecheck(op2.id); await r.done; }
    const op1 = await mk(camp, [a], { candidates }); await ready(op1); await startW(op1.id); await R.closeOp(op1.id);
    assert.equal(row(op1.id, a.key).state, 'changed');
    seedRejects(b.key, pre);
    if (mutate) await mutate({ svA, svB, a, b });
    const before = recRejects(b.key).length; const authBefore = authRejects(svB, b.key);
    await R.makePlan(op2.id, {}, { by: 'alice' }).catch(() => null);
    await startW(op2.id).catch(() => null);
    const t = row(op2.id, b.key);
    const win = await Lg.attemptState(b.key, { windowMs: 3_600_000 });
    return { state: t.state, reason: t.reason, pre: `${t.pre_state}/${t.pre_reason}`, rejects: recRejects(b.key).length - before, auth: authRejects(svB, b.key) - authBefore,
      changes: changesBy(svB, b.key).length, windowTotal: win.rejectsTotal, byAccount: Object.fromEntries(win.rejectsByAccount), seen, op2, a, b, svA, svB };
  } finally { stop(); }
}

const BUDGETS = []; for (const perAccount of [1, 2, 3]) for (const perTarget of [2, 3, 5]) for (const pre of [0, 1, 2]) BUDGETS.push({ perAccount, perTarget, pre });
for (const engine of ['local', 'edge-new', 'edge-old']) for (const sudo of [true, false]) {
  test(`① 불변식 표 — ${engine} · ${sudo ? 'sudo' : 'su'}: 잘못 이어진 짝의 결과 = 짝 없음 · 거부 수 ≤ 짝 없음 / 올바른 짝의 거부 수 ≤ 짝 없음(계정당 1·2·3 × 서버당 2·3·5 × 창 안 기존 거부 0·1·2)`, async () => {
    for (const bud of BUDGETS) {
      const label = JSON.stringify({ engine, sudo, ...bud });
      const none = await scenario({ kind: 'none', sudo, engine, ...bud });
      const wrong = await scenario({ kind: 'wrong', sudo, engine, ...bud });
      assert.deepEqual([wrong.state, wrong.reason, wrong.changes], [none.state, none.reason, none.changes], `잘못 이어진 짝의 결과 상태 = 짝 없음 ${label}`);
      assert.ok(wrong.rejects <= none.rejects, `기록된 거부 ${wrong.rejects} ≤ ${none.rejects} ${label}`);
      assert.ok(wrong.auth <= none.auth, `통로가 본 인증 거부 ${wrong.auth} ≤ ${none.auth} ${label}`);
      assert.equal(none.state, 'changed', `대조군은 예전대로 바뀐다 ${label}`);
      // 옛 판본 엣지 · 새 엣지가 받는 묶음의 후보 수도 짝이 없을 때와 같다(덜지 않는다)
      const cnt = (r) => r.seen.filter((x) => x.kind === 'change' && x.key === r.b.key).map((x) => [x.tries, x.rootTries]);
      assert.deepEqual(cnt(wrong), cnt(none), `엣지 묶음의 후보 수 ${label}`);
      // 올바른 짝(같은 서버): 짝이 없으면 옛 값이 거부되어 '불일치' 다 — 짝이 있어도 거부가 그보다 많지 않다
      const base = await scenario({ kind: 'none-same', sudo, engine, ...bud });
      const right = await scenario({ kind: 'right', sudo, engine, ...bud });
      assert.equal(base.state, 'mismatch', label);
      assert.ok(right.rejects <= base.rejects && right.auth <= base.auth, `올바른 짝의 거부 ${right.rejects}/${right.auth} ≤ 짝 없음 ${base.rejects}/${base.auth} ${label}`);
      assert.ok(['changed', 'mismatch', 'excluded'].includes(right.state), `${right.state}/${right.reason} ${label}`);
      if (engine === 'edge-old') assert.deepEqual([right.state, right.reason, right.rejects], [base.state, base.reason, base.rejects], `옛 엔진은 짝이 없던 때와 똑같이 돈다 ${label}`);
      // 서버당 · 계정당 상한: 짝 값 때문에 창 안 거부가 상한(또는 짝이 없을 때의 수)을 넘지 않는다
      for (const r of [wrong, right]) {
        const ref = r === wrong ? none : base;
        assert.ok(r.windowTotal <= Math.max(bud.perTarget, ref.windowTotal), `서버당 ${r.windowTotal} ${label}`);
        for (const [n, v] of Object.entries(r.byAccount)) assert.ok(v <= Math.max(bud.perAccount, ref.byAccount[n] || 0), `계정당 ${n}=${v} ${label}`);
      }
    }
  });
}

/* ══ ③ 올바른 짝은 예산이 남으면 여전히 '이미 변경됨' ═════════════════════════ */

for (const engine of ['local', 'edge-new']) for (const sudo of [true, false]) test(`③ 올바른 짝 · 예산이 남음 — ${engine} · ${sudo ? 'sudo' : 'su'}: 뒤 통로는 다시 바꾸지 않는다(twin-changed) · 거부는 사전 점검에서 맞았던 옛 후보 1회뿐`, async () => {
  const r = await scenario({ kind: 'right', sudo, engine, perAccount: 2, perTarget: 3, pre: 0 });
  assert.deepEqual([r.state, r.reason, r.changes], ['changed', 'twin-changed', 0]);
  assert.equal(r.rejects, 1); assert.equal(r.auth, 1);
  assert.deepEqual(acctsOf(r.op2.id, r.b.key), ['admin:changed:twin-changed:-', 'root:changed:twin-changed:-']);
  assert.equal(await curOf(r.b.key, 'root'), r.svB.root); assert.equal(await curOf(r.b.key, 'admin'), r.svB.admin);
  assert.deepEqual(staleOf(r.a.key), [], '앞 통로의 원장은 서버 값 그대로다');
});

test('③ 올바른 짝 · 자리가 없음(계정당 1) — 짝 값을 넣지 않는다: 짝이 없던 때와 같은 결과(불일치) · 거부도 같다', async () => {
  const base = await scenario({ kind: 'none-same', sudo: true, engine: 'local', perAccount: 1, perTarget: 3, pre: 0 });
  const r = await scenario({ kind: 'right', sudo: true, engine: 'local', perAccount: 1, perTarget: 3, pre: 0 });
  assert.deepEqual([r.state, r.rejects, r.auth, r.changes], [base.state, base.rejects, base.auth, 0]); assert.equal(r.state, 'mismatch');
});

/* ══ ② T1 · T2 — 짝 값 자리를 만들려고 후보를 덜지 않는다 ═══════════════════════ */

test('T1 — 잘못 이어진 짝 + 사전 점검에서 로그인 거부 1회(틀린 후보가 앞): 맞는 조합이 밀려나지 않는다(수정 전: 불일치 · 시도 상한 + 거부 1회 더)', async () => {
  const out = {};
  for (const withTwin of [false, true]) {
    reset4(); await setSettings(BASE);
    const a = vmRow(`t1${withTwin}`, '10.45.1.1'); const b = bmRow(`t1${withTwin}`, '10.45.1.1');
    const svA = mkServer(); const svB = mkServer(); servers.set(a.key, svA); servers.set(b.key, svB);
    const op = await mk(`r3-t1-${withTwin}`, [a, b], { candidates: [WRONG, OLD, OLD_ROOT] });
    if (withTwin) linkPair(op.id, a, b);
    await ready(op); await startW(op.id);
    out[withTwin] = { st: `${row(op.id, b.key).state}/${row(op.id, b.key).reason}`, rej: recRejects(b.key), auth: authRejects(svB, b.key), changes: changesBy(svB, b.key) };
    await R.closeOp(op.id);
  }
  assert.equal(out.true.st, 'changed/'); assert.equal(out.true.st, out.false.st);
  assert.deepEqual(out.true.rej, ['admin'], '거부는 사전 점검의 틀린 후보 1회뿐'); assert.deepEqual(out.true.rej, out.false.rej);
  assert.equal(out.true.auth, out.false.auth); assert.equal(out.true.changes.length, 2);
});

test('T1 · T2 — attachTwin 은 tries · rootTries 를 덜지 않는다(계정당 상한이 꽉 찬 서버 · su): 러너가 엔진에 넘기는 입력 대조', async () => {
  // 계정당 상한 2 · 창 안 기존 거부 1(admin) + 1(su:root): 조합 하나가 남은 자리를 다 쓴다 — 수정 전에는 짝 값 자리를 내려고 그 조합을 덜었다
  const got = {};
  for (const kind of ['none', 'wrong']) {
    const seenInputs = [];
    const r = await scenario({ kind, sudo: false, engine: 'edge-new', perAccount: 2, perTarget: 3, pre: 2 });
    for (const x of r.seen.filter((s) => s.kind === 'change' && s.key === r.b.key)) seenInputs.push([x.tries, x.rootTries]);
    got[kind] = { inputs: seenInputs, st: `${r.state}/${r.reason}`, rejects: r.rejects };
  }
  assert.deepEqual(got.none.inputs, [[1, 1]]); assert.deepEqual(got.wrong.inputs, got.none.inputs, '로그인 후보 · su root 후보 모두 그대로');
  assert.equal(got.wrong.st, 'changed/'); assert.equal(got.wrong.rejects, 0);
  const src = stripComments(read('pwrotate/runner.js'));
  const fn = src.slice(src.indexOf('async function attachTwin'), src.indexOf('export const TWIN_STALE_MARK'));
  assert.equal(/\.pop\(\)|\.splice\(/.test(fn), false, 'attachTwin 안에 후보를 덜어 내는 코드가 없다');
  assert.equal(/budgetHit/.test(fn), false, '짝 값 때문에 시도 상한 표지를 세우지 않는다');
});

test('T1 · T2 엔진 — 순서: 옛 후보 먼저 · 짝 값은 뒤(로그인 · su root 모두) · 옛 후보로 들어가면 로그인 계정의 짝 값은 넣지 않고 다른 계정의 확인도 보내지 않는다', async () => {
  const mkCh = (vals, { sudo = false } = {}) => { const log = []; return { log, ch: {
    async open(t, a, pw) { log.push(`login:${a}:${vals[a] === pw ? 'ok' : 'reject'}`); if (vals[a] !== pw) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true,
        async probe(accts) { return { uid: 1000, escalation: sudo ? 'sudo-nopasswd' : 'none', accounts: Object.fromEntries(accts.map((x) => [x, vals[x] != null ? 'local' : 'missing'])), uses: {}, shells: {} }; },
        async trySudo() { return 'not-allowed'; },
        async trySu(a2, pw2) { log.push(`su:${a2}:${vals[a2] === pw2 ? 'ok' : 'reject'}`); return vals[a2] === pw2 ? 'ok' : 'reject'; },
        async confirmStrict(a2, pw2) { log.push(`strict:${a2}:${vals[a2] === pw2 ? 'ok' : 'reject'}`); return vals[a2] === pw2 ? 'ok' : 'reject'; },
        async change(p) { log.push(`change:${p.account}`); vals[p.account] = p.newValue; return { ok: true }; }, rekey() {}, async close() {} } }; },
    async validate() { return 'unknown'; } } }; };
  const T0 = (o = {}) => ({ key: 'e:1', family: 'linux', tries: [{ account: 'admin', fp: 'fpOldAdmin00', value: 'A0' }], rootTries: [{ fp: 'fpOldRoot000', value: 'R0' }], want: { root: true, login: true, extra: [] }, plan: { root: 'NR', admin: 'NA' }, opts: {}, ...o });
  const twin = (o = {}) => ({ values: { admin: 'TA', root: 'TR' }, fps: { admin: 'fpTwinAdmin0', root: 'fpTwinRoot00' }, login: ['admin'], check: ['root', 'admin'], left: { target: 3, accounts: { admin: 2, 'su:root': 2 } }, ...o });
  // (가) 잘못 이어진 짝: 서버는 옛 값 그대로 — 짝 값은 한 번도 나가지 않는다
  let u = mkCh({ admin: 'A0', root: 'R0' });
  let r = await runTarget(u.ch, T0({ twin: twin() }), 'change');
  assert.equal(r.state, 'changed'); assert.equal(r.twinMiss, undefined);
  assert.deepEqual(u.log.filter((x) => /reject|strict/.test(x)), [], '거부도 확인도 없다');
  assert.deepEqual(u.log.slice(0, 2), ['login:admin:ok', 'su:root:ok']);
  // (나) 올바른 짝(su): 옛 로그인 후보 거부 1회 → 짝 값으로 로그인 → 증명된 짝이라 root 는 짝 값을 먼저(거부 없음)
  u = mkCh({ admin: 'TA', root: 'TR' });
  r = await runTarget(u.ch, T0({ twin: twin() }), 'change');
  assert.deepEqual([r.state, r.reason], ['changed', 'twin-changed']);
  assert.deepEqual(u.log, ['login:admin:reject', 'login:admin:ok', 'su:root:ok']);
  assert.deepEqual(r.attempts.map((x) => `${x.account}:${x.fp}:${x.result}`), ['admin:fpOldAdmin00:reject', 'admin:fpTwinAdmin0:ok', 'su:root:fpTwinRoot00:ok']);
  // (다) 로그인 계정의 값이 짝에 없다(짝이 root 만 바꿨다) · su: 옛 root 후보가 먼저 — 맞으면 root 의 짝 값은 넣지 않는다(T2: 수정 전에는 짝 값이 먼저 나가 거부 1회)
  u = mkCh({ admin: 'A0', root: 'R0' });
  r = await runTarget(u.ch, T0({ twin: twin({ values: { root: 'TR' }, fps: { root: 'fpTwinRoot00' }, login: [], check: ['root'] }) }), 'change');
  assert.equal(r.state, 'changed'); assert.deepEqual(u.log.filter((x) => /reject|strict/.test(x)), []);
  // (라) 같은 입력 · 서버의 root 가 짝 값: 옛 root 후보 거부 1회 뒤 짝 값(뒤)으로 su
  u = mkCh({ admin: 'A0', root: 'TR' });
  r = await runTarget(u.ch, T0({ twin: twin({ values: { root: 'TR' }, fps: { root: 'fpTwinRoot00' }, login: [], check: ['root'] }) }), 'change');
  assert.deepEqual(u.log.filter((x) => x.startsWith('su:')).slice(0, 2), ['su:root:reject', 'su:root:ok']);
  assert.deepEqual(r.accounts.map((x) => `${x.account}:${x.reason}`), ['root:twin-changed', 'admin:']);
  // (마) 남은 자리가 없으면(left 없음 · 0) 짝 값으로는 인증을 한 번도 보내지 않는다
  for (const left of [undefined, { target: 0, accounts: { admin: 2, 'su:root': 2 } }, { target: 3, accounts: {} }]) {
    u = mkCh({ admin: 'TA', root: 'TR' });
    r = await runTarget(u.ch, T0({ twin: twin({ left }) }), 'change');
    assert.deepEqual(u.log, ['login:admin:reject'], JSON.stringify(left)); assert.equal(r.state, 'mismatch');
  }
  // (바) 이 실행이 만든 거부가 남은 자리를 줄인다: 서버당 남은 자리 1 — 옛 후보가 거부되면 짝 값은 넣지 않는다
  u = mkCh({ admin: 'TA', root: 'TR' });
  r = await runTarget(u.ch, T0({ twin: twin({ left: { target: 1, accounts: { admin: 2, 'su:root': 2 } } }) }), 'change');
  assert.deepEqual(u.log, ['login:admin:reject']);
});

/* ══ T4 — 변경 전 확인도 서버당 상한 안에서만 ═══════════════════════════════ */

test('T4 — 확인(추가 계정)은 서버당 남은 자리 안에서만 나간다 · 자리가 없는 계정은 확인 없이 예전대로 바꾼다(수정 전: 상한 2 인 서버에 거부 4회)', async () => {
  reset4(); await setSettings({ ...BASE, perTargetTries: 2 });
  const extra = { ops1: 'O1#old-000001', ops2: 'O2#old-000002', ops3: 'O3#old-000003' };
  const a = vmRow('t4', '10.45.4.1'); const b = bmRow('t4', '10.45.4.1');
  const svA = mkServer(extra); const svB = mkServer(extra); servers.set(a.key, svA); servers.set(b.key, svB);   // 서로 다른 서버(잘못 이어진 짝)
  const CAMP = 'r3-t4';
  // 앞 통로는 로그인 계정을 바꾸지 않는다 — 짝이 로그인 계정의 값을 갖지 않아, 뒤 통로가 옛 후보로 들어가도 짝 값을 반증할 수 없다(확인이 나가는 경우)
  const op1 = await mk(CAMP, [a], { accounts: { linuxLogin: ['admin'], loginSelf: false, extra: ['ops1', 'ops2', 'ops3'] } });
  const op2 = await mk(CAMP, [b], { accounts: { linuxLogin: ['admin'], loginSelf: false, extra: ['ops1', 'ops2', 'ops3'] } });
  linkRef(op2.id, b.key, { key: a.key, name: a.name });
  await ready(op1); await ready(op2); await startW(op1.id);
  assert.deepEqual((await Lg.twinValues(CAMP, a.key)).map((x) => x.account).sort(), ['ops1', 'ops2', 'ops3', 'root']);
  await startW(op2.id);
  assert.equal(row(op2.id, b.key).state, 'changed'); assert.equal(changesBy(svB, b.key).length, 4, '네 계정 모두 예전대로 바뀌었다');
  const win = await Lg.attemptState(b.key, { windowMs: 3_600_000 });
  assert.equal(win.rejectsTotal, 2, '창 안 거부 = 서버당 상한(2)까지만');
  assert.equal(authOf(svB, b.key).filter((x) => x.startsWith('strict|')).length, 2, '확인은 두 번만 나갔다');
  assert.equal(authRejects(svB, b.key), 2);
  assert.deepEqual(staleOf(a.key).sort(), ['ops1', 'ops2', 'ops3', 'root'], '확인 없이 바꾼 계정도 짝 원장에 낡음 표지(자기 원장으로 판단)');
  assert.match(row(op2.id, b.key).detail, /값이 맞지 않아 이 통로에서 바꿈|값을 확인하지 않고 이 통로에서 바꿈/);
  await R.closeOp(op1.id); await R.closeOp(op2.id);
});

/* ══ T5 — 짝 값 확인 판정 불가(failed · twin-unknown)는 차단기의 실패도 성공도 아니다 ══ */

test('T5 — 차단기: twin-unknown 은 연속 실패를 늘리지도 끊지도 않는다(순수 판정 두 벌 · 집계 SQL) · 종단: 확인이 오류인 환경의 5대가 회차를 세우지 않는다', async () => {
  const N = { state: 'failed', reason: 'twin-unknown' }; const F = { state: 'failed', reason: 'change-error' }; const OK = { state: 'changed', reason: '' };
  const agg = (rows) => { const g = new Map(); for (const r of rows) { const k = `${r.state}\n${r.reason}`; g.set(k, (g.get(k) || 0) + 1); } return { groups: [...g].map(([k, n]) => ({ state: k.split('\n')[0], reason: k.split('\n')[1], n })), tail: rows.filter((r) => !['unreachable', 'excluded', 'skipped'].includes(r.state)).reverse() }; };
  const both = (rows, opt) => { const v1 = C.breakerVerdict(rows, opt); const v2 = R.breakerVerdictAgg(agg(rows), opt); assert.equal(v1.trip, v2.trip, JSON.stringify(rows)); assert.equal(v1.why, v2.why); return v1; };
  assert.equal(both([N, N, N, N, N, N]).trip, false, '수정 전: 연속 실패로 섰다');
  assert.deepEqual(both([F, F, N, F]), { trip: true, why: 'consecutive', n: 3 }, '끊지 않는다(사이에 끼어도 연속 3)');
  assert.equal(both([F, F, N, OK, F]).trip, false);
  assert.equal(both([N, N, N, N, N, F, OK, OK, OK, OK, OK, OK]).trip, false, '실패율 · 같은 원인에도 세지 않는다');
  assert.equal(both([...Array(11).fill(N)], { sameReason: 5, minSample: 10, failPct: 30 }).trip, false);
  assert.equal(C.breakerNeutral(N), true); assert.equal(C.breakerNeutral({ state: 'failed', reason: 'partial-left' }), false); assert.equal(C.breakerNeutral({ state: 'check', reason: 'twin-unknown' }), false);
  // 집계 SQL(breakerInput)의 끝줄에서도 빠진다
  reset4(); await setSettings(BASE);
  const rows = []; const svs = [];
  for (let i = 0; i < 5; i += 1) { const { a, b, sv } = pair(`t5x${i}`, `10.45.5.${20 + i}`); rows.push(a, b); svs.push(sv); }
  const op = await mk('r3-t5', rows, { pilotCount: 10 });
  for (let i = 0; i < 5; i += 1) linkPair(op.id, rows[2 * i], rows[2 * i + 1]);
  await ready(op); for (const sv of svs) sv._strictErr = true;
  await startW(op.id);
  const o = await O.opRow(op.id);
  const states = rows.map((r) => `${row(op.id, r.key).state}/${row(op.id, r.key).reason}`);
  assert.equal(states.filter((x) => x === 'failed/twin-unknown').length, 5, states.join(' '));
  assert.equal(states.filter((x) => x === 'changed/').length, 5);
  assert.notEqual(o.status, 'paused', `차단기가 서지 않았다: ${o.note}`); assert.doesNotMatch(o.note || '', /차단기/);
  const bi = R.breakerInput(db, op.id, o.wave, 0, { consecutive: 3 });
  assert.equal(bi.tail.some((r) => r.reason === 'twin-unknown'), false); assert.equal(bi.groups.find((g) => g.reason === 'twin-unknown').n, 5, '따로 센 수는 집계에 그대로 있다');
  await R.closeOp(op.id);
});

/* ══ T6 — 확인 결과를 먼저 기록한 뒤 시한을 본다 ═════════════════════════════ */

test('T6 — 변경 전 확인이 거부를 돌려준 순간 시한이 지나도 그 거부는 시도 기록에 남는다(수정 전: 빠졌다) · 판정 불가도 남는다 · 그 계정부터는 보내지 않는다', async () => {
  for (const answer of ['reject', 'error']) {
    const ac = new AbortController(); const log = [];
    const ch = { async open(t, a, pw) { log.push(`login:${a}`); return { login: pw === 'L' ? 'ok' : 'reject', session: {
      async probe() { return { uid: 1000, escalation: 'sudo-nopasswd', accounts: { root: 'local', admin: 'local' }, uses: {}, shells: {} }; },
      async trySudo() { return 'ok'; }, async trySu() { return 'reject'; },
      async confirmStrict(a2) { log.push(`strict:${a2}`); ac.abort(); return answer; },
      async change(p) { log.push(`change:${p.account}`); return { ok: true }; }, rekey() {}, async close() {} } }; }, async validate() { return 'unknown'; } };
    const t = { key: 'k6', family: 'linux', tries: [{ account: 'admin', fp: 'fpAdminOld0', value: 'L' }], want: { root: true, login: true, extra: [] }, plan: { root: 'N1', admin: 'N2' }, opts: {},
      twin: { values: { root: 'TW' }, fps: { root: 'fpTwinRoot00' }, login: [], check: ['root'], left: { target: 3, accounts: { 'su:root': 2 } } } };
    const attempts = []; const sent = [];
    const r = await runTarget(ch, t, 'change', { signal: ac.signal, attempts, onSent: (a) => { sent.push(a); } });
    assert.deepEqual([r.state, r.reason], ['unreachable', 'timeout'], '시한에 끊긴 서버 — 미변경');
    assert.deepEqual(log, ['login:admin', 'strict:root']); assert.deepEqual(sent, []);
    assert.deepEqual(attempts.filter((x) => x.account === 'su:root'), [{ account: 'su:root', fp: 'fpTwinRoot00', result: answer === 'reject' ? 'reject' : 'unsure' }]);
    assert.equal(r.twinUnsure, undefined, '멈춘 까닭은 시한이다');
  }
});

/* ══ T7 — 재검증의 인증 거부도 시도 기록에 ════════════════════════════════ */

test('T7 — 재검증의 거부는 지문과 함께 시도 기록에 남는다(창 안 거부 수 · 거부된 조합 — 검증의 거부 기록과 같은 효과) · 재검증의 통과는 쌓지 않는다 · 낡음 표지의 이력은 재검증 거부', async () => {
  reset4(); await setSettings(BASE);
  const { a, b, sv } = pair('t7', '10.45.7.1', { sv: { _noStrict: true } });   // 확인 수단이 없는 통로 — 뒤 통로가 root 를 스스로 다시 바꾼다
  const op = await mk2('r3-t7', a, b);
  await ready(op); await startW(op.id);
  assert.deepEqual(staleOf(a.key), ['root'], '앞 통로의 root 원장은 낡았다(안내: 재검증으로 확인하세요)');
  const rootFp = await Lg.fingerprint(await curOf(a.key, 'root'));
  const n0 = attAll(a.key).length; const nb0 = attAll(b.key).length;
  const v = await R.startVerify(op.id, { re: true }); await v.done;
  assert.equal(row(op.id, a.key).state, 'check'); assert.equal(row(op.id, a.key).reason, 'verify-reject');
  const added = db.all('SELECT account, fp, result, op_id FROM attempts WHERE key = ? ORDER BY ts, id', a.key).slice(n0);
  assert.deepEqual(added.map((x) => `${x.account}:${x.result}`), ['root:reject'], '수정 전: 0행 — 재검증의 거부가 잠금 산수 밖이었다');
  assert.equal(added[0].fp, rootFp); assert.equal(added[0].op_id, op.id);
  const st = await Lg.attemptState(a.key, { windowMs: 3_600_000 });
  assert.equal(st.rejectsByAccount.get('root'), 1); assert.equal(st.rejected.has(`root\n${rootFp}`), true);
  assert.equal(attAll(b.key).length, nb0, '통과한 서버(뒤 통로)의 재검증은 시도 기록을 늘리지 않는다');
  assert.equal(row(op.id, b.key).state, 'changed'); assert.match(row(op.id, b.key).detail, /재검증 통과/);
  // 표지는 그대로 재검증 거부의 것(먼저 있던 짝 표지를 덮지 않는다 — 표지 행은 하나)
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger_stale WHERE key = ? AND account = ?', a.key, 'root').n, 1);
  // 표지가 없던 계정이 재검증에서 거부되면 이력 사건은 '재검증 거부' 다(시도 기록이 먼저 '현재 값 거부' 로 표지를 만들지 않는다)
  sv.admin = 'Someone#Else-0009';
  const op2row = row(op.id, b.key); assert.equal(op2row.state, 'changed');
  const v2 = await R.startVerify(op.id, { re: true, keys: [b.key] }); await v2.done;
  assert.equal(row(op.id, b.key).state, 'check');
  assert.deepEqual(db.all("SELECT event FROM ledger_hist WHERE key = ? AND account = 'admin' AND event IN ('reverify-reject','cur-reject')", b.key).map((r) => r.event), ['reverify-reject']);
  assert.deepEqual(recRejects(b.key).slice(-1), ['admin']);
  await R.closeOp(op.id);
});

/* ══ T3 — 검증의 경유(로그인) 값 ═══════════════════════════════════════ */

/** root 변경이 서버에는 닿지만 결과를 못 받고 · 바로 뒤의 확인도 판정이 안 나는 통로(한 번). */
const brokenOnce = () => { const base = chan4(); let broke = false; const wrap = { ...base, async open(t, acct, pw, o) { const r = await base.open(t, acct, pw, o);
  if (r.session && t.plan && Object.keys(t.plan).length && !broke) { const rc = r.session.change; const rs = r.session.trySu; r.session.change = async (p) => { await rc(p); broke = true; throw new Error('x'); }; r.session.trySu = async (x, y) => (broke ? 'error' : rs(x, y)); }
  return r; } }; return { ssh: wrap, guest: wrap }; };

test('T3(a) — 로그인 계정의 원장 현재 값이 이 서버에서 거부됐으면(낡음 표지) 이 서버에서 실제로 통한 값(사전 점검)으로 경유한다(수정 전: 인증 없이 영영 검증 대기)', async () => {
  for (const pruned of [false, true]) {
  reset4(); await setSettings(BASE);
  const b = bmRow(`t3a${pruned}`, '10.45.3.1'); const sv = mkServer(); servers.set(b.key, sv);
  const op0 = await mk(`r3-t3a-앞-${pruned}`, [b]); await ready(op0); await startW(op0.id); await R.closeOp(op0.id);   // 앞 작전: 원장 현재 값 = V1
  sv.admin = OLD; sv.root = OLD_ROOT;                                                                     // 그 뒤 누군가 알려진 값으로 되돌렸다
  const op = await mk(`r3-t3a-${pruned}`, [b]); await ready(op);
  assert.deepEqual(staleOf(b.key).includes('admin'), true, '사전 점검이 원장 값의 거부를 표지로 남겼다');
  X._setChannelsForTest(brokenOnce);
  await startW(op.id);
  assert.equal(row(op.id, b.key).state, 'verify-pending'); assert.deepEqual(phases(b.key), { admin: 'planned', root: 'check' });
  // 시도 기록은 정리(prune)로 지워질 수 있다 — 거부 행이 없어도 낡음 표지만으로 그 원장 값을 뒤로 미룬다
  if (pruned) db.run("DELETE FROM attempts WHERE key = ? AND result = 'reject'", b.key);
  X._setChannelsForTest(fakeCh4); sv._auth = [];
  const v = await R.startVerify(op.id); await v.done;
  assert.deepEqual(authOf(sv, b.key), ['login|admin|ok', 'su|root|ok'], '사전 점검에서 맞은 값으로 한 번 들어가 root 를 확인했다');
  assert.deepEqual([row(op.id, b.key).state, row(op.id, b.key).reason], ['failed', 'partial-left'], 'root 는 확인됐고 보내지 않은 admin 만 남았다');
  assert.equal(await curOf(b.key, 'root'), sv.root);
  await R.closeOp(op.id);
  }
});

test('T3(b)(c) — 경유 값이 거부된 서버: 인증 없이 기다리는 까닭을 사유 코드 · 고정 문구로 남긴다 · 시도 창 안에서는 다시 넣지 않고 · 창이 지난 뒤 사람이 누르면 한 번 다시 넣는다(자동은 넣지 않는다)', async () => {
  reset4(); await setSettings(BASE);
  const b = bmRow('t3b', '10.45.3.2'); const sv = mkServer(); servers.set(b.key, sv);
  const op = await mk('r3-t3b', [b]); await ready(op);
  X._setChannelsForTest(brokenOnce);
  await startW(op.id);
  assert.equal(row(op.id, b.key).state, 'verify-pending');
  X._setChannelsForTest(fakeCh4);
  sv.admin = 'Someone#Else-0001';   // 경유(로그인) 계정의 값이 그 사이 달라졌다
  const verify = async (o = {}) => { sv._auth = []; const v = await R.startVerify(op.id, o); await v.done; return authOf(sv, b.key); };
  assert.deepEqual(await verify(), ['login|admin|reject'], '첫 검증: 경유 로그인 거부 1회(기록된다)');
  // 창 안: 인증을 보내지 않는다 + 사유 · 메모
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await verify(), [], '같은 거부를 되풀이하지 않는다');
  let t = row(op.id, b.key);
  assert.deepEqual([t.state, t.reason], ['verify-pending', 'via-rejected']);
  assert.equal(R.VIA_REJECTED_REASON, 'via-rejected'); assert.equal(R.VIA_REJECTED_MEMO, C.REASONS['via-rejected']);
  assert.ok(String(t.detail).includes(C.REASONS['via-rejected']), '대상 메모에 고정 문구');
  assert.equal(t.detail.split(C.REASONS['via-rejected']).length, 2, '메모는 한 번만(검증을 거듭해도 쌓이지 않는다)');
  assert.match(C.REASONS['via-rejected'], /시도 창이 지난 뒤/); assert.equal(/[0-9`*]/.test(C.REASONS['via-rejected']), false, '주기 · 상한 숫자 · 백틱 · 강조 표시 없음');
  assert.equal(C.reasonText('via-rejected'), C.REASONS['via-rejected']);
  // 사람이 로그인 계정 값을 되돌려 놓았다 — 창 안에서는 여전히 기다린다(메모가 그렇게 말한다)
  sv.admin = OLD;
  assert.deepEqual(await verify(), []);
  // 시도 창이 지났다(거부 기록의 시각을 창 밖으로) — 사람이 누른 검증은 한 번 다시 넣는다
  const windowMs = St.loadSettings().tryWindowMin * 60_000;
  db.run('UPDATE attempts SET ts = ts - ? WHERE key = ?', windowMs + 60_000, b.key);   // 그 서버의 시도 기록 전부를 같은 만큼(순서 유지)
  assert.deepEqual(await verify(), ['login|admin|ok', 'su|root|ok']);
  t = row(op.id, b.key);
  assert.deepEqual([t.state, t.reason], ['failed', 'partial-left']);
  assert.equal(String(t.detail || '').includes('검증을 보내지 않고 기다림'), false, '풀린 뒤에는 메모를 거둔다');
  await R.closeOp(op.id);
});

test('T3(c) — 창이 지난 뒤에도 값이 여전히 틀리면: 한 번 더 거부가 기록되고 다시 다음 창까지 막힌다 · 러너의 자동 실행(auto)은 한 번이라도 거부된 경유 값을 넣지 않는다', async () => {
  reset4(); await setSettings(BASE);
  const b = bmRow('t3c', '10.45.3.3'); const sv = mkServer(); servers.set(b.key, sv);
  const op = await mk('r3-t3c', [b]); await ready(op);
  X._setChannelsForTest(brokenOnce); await startW(op.id); X._setChannelsForTest(fakeCh4);
  sv.admin = 'Someone#Else-0002';
  const verify = async (o = {}) => { sv._auth = []; const v = await R.startVerify(op.id, o); await v.done; return authOf(sv, b.key); };
  assert.deepEqual(await verify(), ['login|admin|reject']);
  const windowMs = St.loadSettings().tryWindowMin * 60_000;
  db.run('UPDATE attempts SET ts = ts - ? WHERE key = ?', windowMs + 60_000, b.key);   // 그 서버의 시도 기록 전부를 같은 만큼(순서 유지)
  assert.deepEqual(await verify({ auto: true }), [], '자동 실행은 창이 지나도 다시 넣지 않는다');
  assert.equal(row(op.id, b.key).reason, 'via-rejected');
  assert.deepEqual(await verify(), ['login|admin|reject'], '사람이 누르면 한 번');
  assert.deepEqual(await verify(), [], '다시 막힌다');
  assert.equal(recRejects(b.key).filter((x) => x === 'admin').length, 2);
  const src = stripComments(read('pwrotate/runner.js'));
  assert.match(src, /startVerify\(o\.id, \{ re: true, auto: true \}\)/, '주기 틱은 자동 표지를 달고 부른다');
  assert.match(stripComments(read('routes/admin/pwrotate.js')), /R\.startVerify\(idOf\(req\), \{ re: f\.re, keys: f\.keys \}\)/, '사람이 누르는 라우트는 자동 표지를 넘기지 않는다');
  await R.closeOp(op.id);
});

/* ══ F4 — 닫기의 '낡음 표지 남은 서버' 는 이 회차가 바꾼 계정의 표지만 ═════════════ */

test('F4 — staleLeft: 이 회차가 바꾼 계정(이 회차의 검증됨 이력)의 표지만 센다 · 닫기와 미리 보기가 같은 문장 · 집계 함수 하나', async () => {
  reset4(); await setSettings(BASE);
  const b = bmRow('f4', '10.45.6.1'); const c = bmRow('f4c', '10.45.6.2'); servers.set(b.key, mkServer()); servers.set(c.key, mkServer());
  // 이 회차는 root 만 바꾼다(로그인 계정 admin 은 손대지 않는다)
  const op = await mk('r3-f4', [b, c], { accounts: { linuxLogin: ['admin'], loginSelf: false } }); await ready(op); await startW(op.id);
  assert.deepEqual([row(op.id, b.key).state, row(op.id, c.key).state], ['changed', 'changed']);
  assert.equal((await O.closePreview(op.id)).staleLeft, 0);
  // 이 회차가 바꾸지 않은 계정(admin — 다른 작전의 값)의 표지: 세지 않는다(수정 전: 서버 단위라 1)
  db.run('INSERT OR REPLACE INTO ledger_stale (key, account, ts, op_id) VALUES (?,?,?,?)', b.key, 'admin', Date.now(), null);
  assert.equal((await O.closePreview(op.id)).staleLeft, 0, '손대지 않은 계정의 표지');
  // 이 회차가 바꾼 계정(root)의 표지: 센다 — 서버 수(계정 수가 아니다)
  db.run('INSERT OR REPLACE INTO ledger_stale (key, account, ts, op_id) VALUES (?,?,?,?)', c.key, 'root', Date.now(), null);
  assert.equal((await O.closePreview(op.id)).staleLeft, 1);
  db.run('INSERT OR REPLACE INTO ledger_stale (key, account, ts, op_id) VALUES (?,?,?,?)', b.key, 'root', Date.now(), null);
  const pv = await O.closePreview(op.id); assert.equal(pv.staleLeft, 2);
  const src = read('pwrotate/runner.js');
  assert.ok(src.includes(`db.get(${JSON.stringify(O.CLOSE_STALE_SQL)}, op.id)`) || src.includes(O.CLOSE_STALE_SQL), '러너의 닫기와 글자 그대로 같은 문장');
  assert.equal((O.CLOSE_STALE_SQL.match(/\b(COUNT|SUM|MIN|MAX|AVG|TOTAL|GROUP_CONCAT)\s*\(/gi) || []).length, 1);
  assert.match(O.CLOSE_STALE_SQL, /st\.account = h\.account|h\.account = st\.account/);
  const closed = await R.closeOp(op.id);
  assert.equal(closed.staleLeft, pv.staleLeft, '닫기 결과 = 미리 보기');
});

/* ══ 알고 남긴 것(상한 안의 1회) — 숨기지 않고 고정한다 ══════════════════════ */

test('알고 남긴 것 — 사전 점검에서 맞았던 후보가 그 사이 거부되는 서버(누군가 값을 바꿈)에서는 잘못 이어진 짝의 값이 남은 자리 안에서 1회 더 나간다(올바른 짝과 가릴 수 없다 · 상한은 넘지 않는다)', async () => {
  const mutate = ({ svB }) => { svB.admin = 'Changed#By-Someone1'; };
  const none = await scenario({ kind: 'none', sudo: true, engine: 'local', perAccount: 2, perTarget: 3, pre: 0, mutate });
  const wrong = await scenario({ kind: 'wrong', sudo: true, engine: 'local', perAccount: 2, perTarget: 3, pre: 0, mutate });
  assert.deepEqual([none.state, none.rejects], ['mismatch', 1]);
  assert.deepEqual([wrong.state, wrong.rejects], ['mismatch', 2], '결과는 같고(불일치) 거부는 1회 많다 — 계정당 상한(2) 안');
  const tight = await scenario({ kind: 'wrong', sudo: true, engine: 'local', perAccount: 1, perTarget: 3, pre: 0, mutate });
  assert.deepEqual([tight.state, tight.rejects], ['mismatch', 1], '자리가 없으면 넣지 않는다');
});

test('남은 자리는 창 안의 기존 거부를 뺀 수다 — 서버당(상한 3 · 기존 2) · 계정당(상한 2 · 기존 1): 옛 후보가 거부되어 상한에 닿으면 짝 값을 넣지 않는다', async () => {
  const mutate = ({ svB }) => { svB.admin = 'Changed#By-Someone2'; };
  const perTarget = await scenario({ kind: 'wrong', sudo: true, engine: 'local', perAccount: 3, perTarget: 3, pre: 2, mutate });
  assert.deepEqual([perTarget.state, perTarget.rejects, perTarget.windowTotal], ['mismatch', 1, 3], '서버당 상한(3)을 넘지 않는다');
  const perAccount = await scenario({ kind: 'wrong', sudo: true, engine: 'local', perAccount: 2, perTarget: 5, pre: 1, mutate });
  assert.deepEqual([perAccount.state, perAccount.rejects, perAccount.byAccount.admin], ['mismatch', 1, 2], '계정당 상한(2)을 넘지 않는다');
});

test('한 번 거부된 짝 값(로그인 계정)은 다시 돌려도 넣지 않는다 — 다시 대기로 돌린 서버', async () => {
  const r = await scenario({ kind: 'wrong', sudo: true, engine: 'local', perAccount: 3, perTarget: 5, pre: 0, mutate: ({ svB }) => { svB.admin = 'Changed#By-Someone3'; } });
  assert.deepEqual([r.state, r.rejects], ['mismatch', 2], '옛 후보 1회 + 짝 값 1회(남은 자리 안)');
  const n = recRejects(r.b.key).length;
  // 시도 창이 지나 예산은 다시 찼다 — 그래도 한 번 거부된 (계정, 지문)은 넣지 않는다(창과 무관)
  db.run('UPDATE attempts SET ts = ts - ? WHERE key = ?', St.loadSettings().tryWindowMin * 60_000 + 60_000, r.b.key);
  await R.retryTargets(r.op2.id, [r.b.key]).catch(() => null);
  { const pre = await R.startPrecheck(r.op2.id).catch(() => null); if (pre) await pre.done; }
  await startW(r.op2.id).catch(() => null);
  // 다시 점검하면 사전 점검이 자기 추측 후보(아직 넣지 않은 것)를 하나 더 넣을 수 있다 — 그것은 짝 값이 아니다. 같은 (계정, 지문)이 두 번 거부되지 않았는지를 본다
  const per = db.all("SELECT account, fp, COUNT(*) AS n FROM attempts WHERE key = ? AND result = 'reject' GROUP BY account, fp", r.b.key);
  assert.ok(per.length >= n && per.every((x) => x.n === 1), '거부된 짝 값(과 거부된 후보)을 다시 넣지 않았다');
});

test('사전 점검(다른 회차의 짝) — 잘못 이어진 짝이어도 후보(틀린 것 · 맞는 것)를 그대로 다 넣는다: 짝이 없을 때와 같이 통과 · 거부 1회', async () => {
  const out = {};
  for (const withTwin of [false, true]) {
    reset4(); await setSettings(BASE);
    const a = vmRow(`pc${withTwin}`, '10.45.8.1'); const b = bmRow(`pc${withTwin}`, '10.45.8.1');
    servers.set(a.key, mkServer()); const svB = mkServer(); servers.set(b.key, svB);
    const camp = `r3-pc-${withTwin}`;
    const op1 = await mk(camp, [a]); await ready(op1); await startW(op1.id); await R.closeOp(op1.id);
    const op2 = await mk(camp, [b], { candidates: [WRONG, OLD, OLD_ROOT] });
    if (withTwin) linkRef(op2.id, b.key, { key: a.key, name: a.name });
    const pre = await R.startPrecheck(op2.id); await pre.done;
    out[withTwin] = [row(op2.id, b.key).pre_state, recRejects(b.key).join(), authRejects(svB, b.key)];
    await R.closeOp(op2.id, { cancel: true });
  }
  assert.deepEqual(out.true, ['pending', 'admin', 1]); assert.deepEqual(out.true, out.false);
});

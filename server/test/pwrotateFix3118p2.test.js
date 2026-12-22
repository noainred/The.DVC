// v3.118 2차 점검 수정(그룹 P — 서버 실행 쪽). 2차 점검의 재현 스크립트(hunt3/ax1 — repro1 R-A · R-D · R-E · winTwin, 출력만 찍던 것)를 단정문으로 고정한다.
//   P1 짝 값 재설계: 짝 값은 후보 맨 앞 + '거부를 분명히 말하는 확인 수단' 에서만 · 판정 불가는 한 번뿐(영구 정지 없음) · 검증 경유는 이 서버에서 실제로 통한 값 ·
//      경유 로그인의 거부도 시도 기록에 · 이 통로가 스스로 바꾼 계정의 짝 원장에는 낡음 표지(재검증하면 지워진다)
//   P2 옛 방식 엣지의 변경 '시작 안 함' 회신 · P3 다시 판정의 쓰기 근거 좁히기 · P4 주석
//   가짜 통로 · 가짜 등록부만 쓴다(서버 접속 없음). 절대 시간 단언 없음.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwfix118p2-'));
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

test('P1 구조 — 엔진의 변경 전 짝 확인은 통로가 명시한 confirmStrict 로만 나간다 · 그 칸은 SSH 와 Linux 게스트에만 있다', () => {
  const eng = stripComments(read('pwrotate/engine.js'));
  assert.match(eng, /session\.confirmStrict\(a, tv, \{ root: probe\.uid === 0 \}\)/);
  assert.equal(/confirmValue\(a, tv/.test(eng), false, '수정 전: 변경 뒤 검증과 같은 길(validate 포함)로 짝 값을 확인했다');
  // v3.118 3차(의도 변경): 짝 값은 후보 '뒤' 로 가고, '옛 후보로 들어감 = 짝 값 반증' · '같은 값의 옛 후보는 한 번만' 판정이 생겨 꺼내는 곳이 늘었다 — 인증을 내보내는 곳은 그대로 셋(로그인 후보 · su 후보 · 변경 전 확인)
  assert.equal((eng.match(/twinOf\(/g) || []).length, 13, '짝 값을 꺼내는 곳 — 늘리려면 이 시험과 러너 머리말을 함께');
  assert.equal((eng.match(/twinRoom\(/g) || []).length, 3, '짝 값으로 인증을 내보내는 곳은 전부 남은 자리(twinRoom)를 본다: 로그인 후보 1 · su 후보 1(짝 값 · 증명된 짝 뒤의 옛 후보) · 변경 전 확인 1');
  assert.match(stripComments(read('pwrotate/chSsh.js')), /confirmStrict: \(a, pw, \{ root = false \} = \{\}\) => \(root \? trySuDropped\(sh, a, pw\) : trySu\(sh, a, pw\)\)/);
  assert.match(stripComments(read('pwrotate/chGuest.js')), /isWindows \? \{\} : \{[^}]*confirmStrict:/);
  for (const f of ['chWinrm.js', 'chIdrac.js', 'chEsxi.js']) assert.equal(/confirmStrict/.test(stripComments(read(`pwrotate/${f}`))), false, `${f} — 거부를 '모름' 으로 돌려주는 통로에는 두지 않는다`);
});

/* 실제 Windows 통로(chWinrm · chGuest)의 validate 와 같은 규칙: 맞으면 'ok', 그 밖(값이 틀림 포함)은 전부 'unknown'. confirmStrict 가 없다 */
function winCh(vals) {
  const log = [];
  return { log, ch: {
    validateNeedsLogin: true,
    async open(t, a, pw) {
      log.push(`open:${a}:${vals[a] === pw ? 'ok' : 'reject'}`);
      if (vals[a] !== pw) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true, family: 'windows',
        async probe(accts) { return { isAdmin: true, isDc: false, builtinAdmin: 'Administrator', domain: false, accounts: Object.fromEntries(accts.map((x) => [x, vals[x] != null ? 'local' : 'missing'])) }; },
        async change(p) { log.push(`change:${p.account}`); vals[p.account] = p.newValue; return { ok: true }; },
        rekey() {}, async close() {} } };
    },
    async validate(t, a, pw) { log.push(`validate:${a}`); return vals[a] === pw ? 'ok' : 'unknown'; },
  } };
}
const winTarget = (twinValue) => ({ key: 'w:1', family: 'windows', tries: [{ account: 'opsadmin', fp: 'fpOpsOld000001', value: 'A0' }], want: { extra: ['localadm'] }, probeAccounts: ['localadm'], plan: { opsadmin: 'NA', localadm: 'NL' }, opts: {},
  twin: { values: { localadm: twinValue }, fps: { localadm: 'fpTwinLocal0001' }, login: [], check: ['localadm'], left: { target: 3, accounts: { admin: 2, 'su:root': 2, svc: 2, ops: 2, localadm: 2 } } } });

test('P1 winTwin(2차 점검 재현) — 거부를 말 못 하는 통로(Windows)에서는 짝 값 확인을 보내지 않고 예전대로 바꾼다(영구 정지 없음 · 기록 밖 인증 없음)', async () => {
  const vals = { opsadmin: 'A0', localadm: 'L0' };
  const { ch, log } = winCh(vals);
  const sent = [];
  const r = await runTarget(ch, winTarget('TWIN-WRONG'), 'change', { onSent: (a) => { sent.push(a); } });
  assert.equal(r.state, 'changed', '수정 전: failed/twin-unknown — 몇 번을 다시 돌려도 바꾸지 못했다');
  assert.equal(r.twinUnsure, undefined); assert.equal(r.twinMiss, undefined, '거부를 본 적이 없다 — 맞지 않음이라고 말하지 않는다');
  assert.deepEqual(r.accounts.map((a) => `${a.account}:${a.state}:${a.reason || '-'}`), ['localadm:changed:-', 'opsadmin:changed:-']);
  assert.deepEqual(log, ['open:opsadmin:ok', 'change:localadm', 'validate:localadm', 'change:opsadmin', 'open:opsadmin:ok'], '변경 전에 validate 를 부르지 않는다(변경 뒤의 검증 한 번뿐)');
  assert.deepEqual(sent, ['localadm', 'opsadmin']);
  assert.deepEqual(r.attempts.filter((a) => a.result !== 'ok'), []);
  assert.deepEqual(vals, { opsadmin: 'NA', localadm: 'NL' });
  // 짝 값이 실제로 맞아도 이 통로는 확인하지 않는다(알고 남긴 한계 — 한 번 더 바꾸고 짝 원장에는 러너가 낡음 표지를 남긴다)
  const v2 = { opsadmin: 'A0', localadm: 'TW' }; const w2 = winCh(v2);
  const r2 = await runTarget(w2.ch, winTarget('TW'), 'change', {});
  assert.equal(w2.log[1], 'change:localadm'); assert.equal(r2.accounts[0].reason, '');
});

/** 엔진 단위용 Linux 통로 — 계정 값 표 하나 · 확인(su) 판정을 주입한다. */
function unitCh(vals, su, { strict = true } = {}) {
  const log = [];
  return { log, ch: {
    async open(t, a, pw) {
      if (vals[a] !== pw) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true,
        async probe(accts) { return { uid: 1000, escalation: 'sudo-nopasswd', accounts: Object.fromEntries(accts.map((x) => [x, vals[x] != null ? 'local' : 'missing'])), uses: {}, shells: vals._shells || {} }; },
        async trySudo() { return 'ok'; },
        async trySu(a2, pw2) { log.push(`su:${a2}`); return su(a2, pw2); },
        ...(strict ? { async confirmStrict(a2, pw2) { log.push(`strict:${a2}`); return su(a2, pw2); } } : {}),
        async verifyHash() { log.push('hash'); return 'ok'; },
        async change(p) { log.push(`change:${p.account}`); vals[p.account] = p.newValue; return { ok: true }; },
        rekey() {}, async close() {} } };
    },
    async validate(t, a) { log.push(`validate:${a}`); return 'unknown'; },
  } };
}
const unitTarget = (o = {}) => ({ key: 'u:1', family: 'linux', tries: [{ account: 'admin', fp: 'fpAdminOld0001', value: 'A0' }], want: { root: true, login: true, extra: [] }, plan: { root: 'NR', admin: 'NA' }, opts: {}, ...o });
const rootTwin = { values: { root: 'TW' }, fps: { root: 'fpTwinRoot0001' }, login: [], check: ['root'], left: { target: 3, accounts: { admin: 2, 'su:root': 2, svc: 2, ops: 2, localadm: 2 } } };

test('P1 엔진 — 확인 수단의 세 답: 맞음(다시 바꾸지 않음 · ok 기록) · 거부(reject 기록 + 예전대로 바꿈) · 판정 불가(unsure 기록 + 그 계정부터 멈춤)', async () => {
  // 맞음
  let vals = { admin: 'A0', root: 'TW' };
  let u = unitCh(vals, async (a, pw) => (vals[a] === pw ? 'ok' : 'reject'));
  let r = await runTarget(u.ch, unitTarget({ twin: rootTwin }), 'change');
  assert.equal(r.accounts[0].reason, 'twin-changed'); assert.deepEqual(u.log.filter((x) => x.startsWith('change:')), ['change:admin']);
  assert.deepEqual(r.attempts.filter((a) => a.account === 'su:root'), [{ account: 'su:root', fp: 'fpTwinRoot0001', result: 'ok' }]);
  // 거부
  vals = { admin: 'A0', root: 'R0' };
  u = unitCh(vals, async (a, pw) => (vals[a] === pw ? 'ok' : 'reject'));
  r = await runTarget(u.ch, unitTarget({ twin: rootTwin }), 'change');
  assert.equal(r.state, 'changed'); assert.deepEqual(r.twinMiss, ['root']);
  assert.deepEqual(r.attempts.filter((a) => a.result === 'reject'), [{ account: 'su:root', fp: 'fpTwinRoot0001', result: 'reject' }]);
  assert.deepEqual(u.log.filter((x) => x === 'strict:root').length, 1, '확인은 한 번');
  // 판정 불가(오류 값 · 던짐 · 모르는 답)
  for (const su of [async () => 'error', async () => { throw new Error('ECONNRESET'); }, async () => 'unknown']) {
    vals = { admin: 'A0', root: 'R0' };
    u = unitCh(vals, su);
    const sent = [];
    r = await runTarget(u.ch, unitTarget({ twin: rootTwin }), 'change', { onSent: (a) => { sent.push(a); } });
    assert.equal(r.state, 'failed'); assert.equal(r.reason, 'twin-unknown'); assert.deepEqual(r.twinUnsure, ['root']);
    assert.deepEqual(r.attempts.filter((a) => a.result !== 'ok'), [{ account: 'su:root', fp: 'fpTwinRoot0001', result: 'unsure' }], '수정 전: 아무 기록도 없어 다음 실행이 같은 확인을 되풀이했다');
    assert.deepEqual(sent, []); assert.deepEqual(vals, { admin: 'A0', root: 'R0' });
  }
  assert.match(C.REASONS['twin-unknown'], /다시 대기로 돌리면 그 확인을 건너뛰고 이 통로에서 바꿉니다/);
});

test('P1 엔진 — 확인 수단이 없거나(칸 없음) 통하지 않는 계정(nologin 셸)에는 인증을 보내지 않고 예전대로 바꾼다', async () => {
  let vals = { admin: 'A0', root: 'R0' };
  let u = unitCh(vals, async (a, pw) => (vals[a] === pw ? 'ok' : 'reject'), { strict: false });
  let r = await runTarget(u.ch, unitTarget({ twin: rootTwin }), 'change');
  assert.equal(r.state, 'changed'); assert.equal(r.twinMiss, undefined); assert.equal(r.twinUnsure, undefined);
  assert.equal(u.log[0], 'change:root', '변경 전에 아무 확인도 보내지 않았다(수정 전: su · validate 로 짝 값을 먼저 넣었다)');
  assert.deepEqual(u.log.filter((x) => x.startsWith('strict:') || x.startsWith('validate:')), []);
  assert.equal(r.attempts.some((a) => a.result === 'reject'), false);
  // nologin 셸 계정: su 는 맞는 값이어도 실패한다 — 확인 수단으로 쓰지 않는다
  vals = { admin: 'A0', root: 'R0', svc: 'S0', _shells: { svc: 'nologin' } };
  u = unitCh(vals, async (a, pw) => (vals[a] === pw ? 'ok' : 'reject'));
  r = await runTarget(u.ch, unitTarget({ want: { root: false, login: false, extra: ['svc'] }, plan: { svc: 'NS' }, twin: { values: { svc: 'TWS' }, fps: { svc: 'fpTwinSvc00001' }, login: [], check: ['svc'], left: { target: 3, accounts: { admin: 2, 'su:root': 2, svc: 2, ops: 2, localadm: 2 } } } }), 'change');
  assert.deepEqual(u.log.filter((x) => x.startsWith('strict:')), []); assert.equal(vals.svc, 'NS'); assert.equal(r.attempts.some((a) => a.result === 'reject'), false);
});

test('P1 시도 기록 — unsure 는 거부 수 · 거부 집합에 들지 않고 따로 모인다 · 뒤에 판정이 나면 빠진다 · 정제는 unsure 를 통과시킨다 · lastOk', async () => {
  const key = 'x:att1';
  await Lg.recordAttempts('op-a', [{ key, account: 'su:root', fp: 'fpAAAAAAAA01', result: 'reject', ts: 1000 }, { key, account: 'admin', fp: 'fpBBBBBBBB01', result: 'ok', ts: 1001 }]);
  await Lg.recordAttempts('op-a', [{ key, account: 'su:root', fp: 'fpAAAAAAAA01', result: 'unsure', ts: 1002 }, { key, account: 'su:root', fp: 'fpCCCCCCCC01', result: 'unsure', ts: 1003 }]);
  let st = await Lg.attemptState(key, { windowMs: 10_000, at: 2000 });
  assert.deepEqual([...st.unsure].sort(), ['su:root\nfpAAAAAAAA01', 'su:root\nfpCCCCCCCC01']);
  assert.equal(st.rejected.has('su:root\nfpAAAAAAAA01'), true, 'unsure 가 앞의 거부를 지우지 않는다(수정 없이 넣으면 거부가 아닌 결과는 거부 집합에서 뺐다)');
  assert.equal(st.rejectsTotal, 1); assert.equal(st.rejectsByAccount.get('su:root'), 1, 'unsure 는 거부 수에 들지 않는다');
  assert.deepEqual(db.all("SELECT result FROM attempts WHERE key = ? ORDER BY ts", key).map((r) => r.result), ['reject', 'ok', 'unsure', 'unsure'], '저장도 unsure 그대로(수정 전: ok 가 아니면 전부 reject 로 적었다)');
  await Lg.recordAttempts('op-a', [{ key, account: 'su:root', fp: 'fpCCCCCCCC01', result: 'ok', ts: 1004 }]);
  st = await Lg.attemptState(key, { windowMs: 10_000, at: 2000 });
  assert.deepEqual([...st.unsure], ['su:root\nfpAAAAAAAA01'], '판정이 난 조합은 빠진다');
  assert.deepEqual([st.lastOk.get('admin'), st.lastOk.get('su:root')], ['fpBBBBBBBB01', 'fpCCCCCCCC01']);
  // 원장의 현재 값과 같은 지문이 '판정 불가' 로 왔다 — 거부가 아니므로 그 값에 낡음(거부) 표지를 달지 않는다. 같은 지문이 거부로 오면 단다(대조)
  const k2 = 'x:att2'; const VAL = 'Cur#Value-Att2';
  await Lg.planValues('op-a', 'P1 시도 기록', [{ key: k2, account: 'root', value: VAL, name: k2, ip: '', corp: 'vcA', kind: 'bm-linux' }], { by: 'alice' });
  await Lg.markSent('op-a', k2, 'root'); assert.equal((await Lg.commitVerified('op-a', 'P1 시도 기록', k2, 'root', {})).ok, true);
  const fpCur = await Lg.fingerprint(VAL);
  await Lg.recordAttempts('op-a', [{ key: k2, account: 'su:root', fp: fpCur, result: 'unsure' }]);
  assert.deepEqual(staleOf(k2), [], 'unsure 는 거부 표지를 만들지 않는다');
  await Lg.recordAttempts('op-a', [{ key: k2, account: 'su:root', fp: fpCur, result: 'reject' }]);
  assert.deepEqual(staleOf(k2), ['root']);
  const clean = sanitizeResults('change', [{ key: 'k', state: 'failed', reason: 'twin-unknown', attempts: [{ account: 'su:root', fp: 'fpAAAAAAAA01', result: 'unsure' }, { account: 'root', fp: 'fpAAAAAAAA01', result: 'weird' }] }], ['k']);
  assert.deepEqual(clean.get('k').attempts, [{ account: 'su:root', fp: 'fpAAAAAAAA01', result: 'unsure' }]);
});

test('P1 종단 — 확인 수단이 계속 판정 불가여도 영구 정지는 없다: 첫 실행은 멈추고(twin-unknown) 다시 대기로 돌리면 확인 없이 바꾼다', async () => {
  reset(); setSettings(BASE);
  const { a, b, sv } = pair('pa1', '10.8.1.1');
  const base = chan();
  // 뒤 통로(b)의 root 확인은 **언제나** 판정 불가(su 가 오류로 끝난다 — 직전 판에서는 이 서버가 영원히 twin-unknown 이었다)
  const wrapped = { ...base, async open(t, acct, pw, o) { const r = await base.open(t, acct, pw, o); if (r.session && t.key === b.key) { r.session.confirmStrict = async (x) => { (sv._strict ||= []).push(`${t.key}|${x}|error`); return 'error'; }; } return r; } };
  X._setChannelsForTest(() => ({ ssh: wrapped, guest: chan() }));
  const op = await mk('P1 영구정지 작전', [a, b]); linkPair(op.id, a, b); await ready(op);
  await startW(op.id);
  assert.equal(row(op.id, b.key).state, 'failed'); assert.equal(row(op.id, b.key).reason, 'twin-unknown');
  assert.deepEqual(changesBy(sv, b.key), []); assert.deepEqual(attemptsOf(b.key).filter((x) => x.endsWith(':unsure')), ['su:root:unsure']);
  assert.deepEqual(staleOf(a.key), []);
  sv._strict = [];
  assert.equal((await R.retryTargets(op.id, [b.key])).reset, 1);
  await startW(op.id);
  assert.equal(row(op.id, b.key).state, 'changed', '수정 전: 다시 twin-unknown(몇 번을 돌려도 같다)');
  assert.deepEqual(sv._strict, [], '한 번 판정 불가였던 (계정, 지문)은 다시 확인하지 않는다');
  assert.deepEqual(changesBy(sv, b.key), [`${b.key}|root`]);
  assert.deepEqual(acctsOf(op.id, b.key), ['admin:changed:twin-changed:-', 'root:changed:-:miss']);
  assert.match(row(op.id, b.key).detail, /값을 확인하지 않고 이 통로에서 바꿈\(root\)/);
  assert.equal(await curOf(b.key, 'root'), sv.root); assert.deepEqual(staleOf(a.key), ['root']);
  assert.deepEqual(rejectsOf(b.key), ['admin'], '거부는 사전 점검에서 맞았던 옛 후보 1회뿐(3차 — 옛 후보를 먼저 넣고 짝 값은 그 뒤) · 판정 불가는 거부로 세지 않는다');
  await R.closeOp(op.id);
});

test('P1 최악(잘못 이어진 짝 — 주소만 같은 다른 서버) — 3차: 거부 0회(옛 후보로 들어가면 짝 값을 넣지 않는다) + 예전처럼 바꿈 · 짝 대상에는 낡음 표지 · 메모(상태는 변경됨) · 재검증하면 지워진다(재검증 주기 0 이어도)', async () => {
  reset(); setSettings(BASE);
  assert.equal(BASE.reverifyHours, 0);
  const CAMP = 'P1 최악 작전';
  const a = vmRow('pw1', '10.8.2.1'); const b = bmRow('pw1', '10.8.2.1');
  const svA = mkServer(); const svB = mkServer(); servers.set(a.key, svA); servers.set(b.key, svB);   // 서로 다른 서버
  const op1 = await mk(CAMP, [a]); const op2 = await mk(CAMP, [b]);
  linkRef(op2.id, b.key, { key: a.key, name: a.name }); linkRef(op1.id, a.key, { key: b.key, name: b.name });
  await ready(op1); await ready(op2);
  await startW(op1.id);
  assert.equal(row(op1.id, a.key).state, 'changed');
  svB._logins = []; svB._strict = []; svB._validate = [];
  await startW(op2.id);
  const tb = row(op2.id, b.key);
  assert.equal(tb.state, 'changed', '예전처럼 자기 예정 값으로 바꿨다');
  assert.deepEqual(changesBy(svB, b.key), [`${b.key}|root`, `${b.key}|admin`]);
  // v3.118 3차(의도 변경 — 불변식 '짝이 있을 때의 거부 수 ≤ 없을 때'): 옛 후보로 들어갔으므로 로그인 계정의 짝 값은 넣지 않고, 그 짝 값이 반증됐으므로 root 의 확인도 보내지 않는다
  assert.deepEqual(svB._logins.filter((x) => x.endsWith('reject')), []);
  assert.deepEqual(svB._strict || [], []);
  assert.deepEqual(svB._validate || [], [], '거부를 말 못 하는 수단으로는 짝 값을 넣지 않는다');
  assert.deepEqual(rejectsOf(b.key), [], '거부가 없다(직전 판: 계정마다 1회)');
  assert.deepEqual(acctsOf(op2.id, b.key), ['admin:changed:-:miss', 'root:changed:-:miss']);
  assert.match(tb.detail, /값을 확인하지 않고 이 통로에서 바꿈\(root, admin\)/);
  assert.equal(await curOf(b.key, 'root'), svB.root); assert.equal(await curOf(b.key, 'admin'), svB.admin);
  // 짝 대상(a — 실제로는 다른 서버라 원장 값이 그대로 맞다)에는 거짓 낡음 표지가 남는다: 상태는 '변경됨' 그대로 · 메모 · 계정 표지
  assert.deepEqual(staleOf(a.key), ['admin', 'root']);
  const ta = row(op1.id, a.key);
  assert.equal(ta.state, 'changed', "확인 필요로 내리지 않는다 — 내리면 재검증 대상('변경됨' 만)에서 빠져 거짓 표지를 지울 길이 없다");
  assert.match(ta.detail, /다른 통로\(pw1-bm\)가 이 서버를 다시 바꿈\((root, admin|admin, root)\) — 이 통로의 원장 값이 서버 값이 아닐 수 있습니다 · 재검증으로 확인하세요/);
  assert.deepEqual(acctsOf(op1.id, a.key), ['admin:changed:-:stale', 'root:changed:-:stale']);
  assert.equal(R.TWIN_STALE_MARK, 'stale');
  const c1 = await R.closeOp(op1.id);
  assert.deepEqual([c1.attentionLeft, c1.staleLeft], [0, 1], '닫을 때 낡음 표지가 남은 변경됨 서버 수를 알린다');
  assert.equal((await R.closeOp(op2.id)).staleLeft, 0);
  // 사람이 그 서버를 재검증한다(닫힌 회차 · 재검증 주기 0) — 원장 값으로 로그인이 되므로 표지 · 계정 표지가 지워진다
  svA._logins = [];
  const v = await R.startVerify(op1.id, { re: true, keys: [a.key] }); await v.done;
  assert.deepEqual(staleOf(a.key), [], '거짓 표지는 재검증으로 지워진다');
  assert.deepEqual(acctsOf(op1.id, a.key), ['admin:changed:-:-', 'root:changed:-:-']);
  assert.match(row(op1.id, a.key).detail, /^재검증 통과/);
  assert.deepEqual(svA._logins.filter((x) => x.endsWith('reject')), []);
  // 같은 짝 값은 다시 실리지 않는다(자기 원장이 더 새 사실 · 이미 거부된 조합) — 같은 작전의 다음 회차는 b 를 끝난 서버로 건너뛴다
  assert.deepEqual(await Lg.campaignVerifiedAccounts(CAMP, b.key), ['admin', 'root']);
});

test('P1 확인 수단 없는 통로의 진짜 짝 — 값이 다르면(무작위) 다시 바꾸고 짝 원장에 낡음 표지 · 값이 같으면(단일 비밀번호) 표지를 남기지 않는다', async () => {
  reset(); setSettings(BASE);
  // ① 무작위 방식: 두 통로의 예정 값이 다르다
  let { a, b, sv } = pair('pn1', '10.8.3.1', { sv: { _noStrict: true } });
  let op = await mk('P1 수단 없음', [a, b]); linkPair(op.id, a, b); await ready(op);
  await startW(op.id);
  assert.equal(row(op.id, b.key).state, 'changed');
  assert.deepEqual(changesBy(sv, b.key), [`${b.key}|root`], 'root 는 확인할 수단이 없어 한 번 더 바꿨다(admin 은 짝 값으로 로그인 — 이미 변경됨)');
  assert.deepEqual(sv._validate || [], [], '변경 전에 validate 로 짝 값을 넣지 않는다');
  assert.deepEqual(acctsOf(op.id, b.key), ['admin:changed:twin-changed:-', 'root:changed:-:miss']);
  assert.match(row(op.id, b.key).detail, /값을 확인하지 않고 이 통로에서 바꿈\(root\)/); assert.doesNotMatch(row(op.id, b.key).detail, /값이 맞지 않아/);
  assert.deepEqual(staleOf(a.key), ['root']); assert.equal(await curOf(b.key, 'root'), sv.root); assert.notEqual(await curOf(a.key, 'root'), sv.root);
  assert.deepEqual(acctsOf(op.id, a.key), ['admin:changed:-:-', 'root:changed:-:stale']);
  assert.deepEqual(rejectsOf(b.key), ['admin'], '옛 후보 1회 거부 뒤 짝 값으로 들어갔다(3차)');
  await R.closeOp(op.id);
  // ② 단일 비밀번호 방식: 두 통로가 같은 값을 넣는다 — 짝 원장 값은 여전히 서버 값이다
  ({ a, b, sv } = pair('pn2', '10.8.3.2', { sv: { _noStrict: true } }));
  op = await mk('P1 수단 없음 단일', [a, b], { method: 'single', singleScope: 'all' }); linkPair(op.id, a, b);
  await ready(op, single(S1));
  await startW(op.id);
  assert.equal(row(op.id, b.key).state, 'changed'); assert.equal(sv.root, S1);
  assert.deepEqual(staleOf(a.key), [], '수정 없이 일반화하면 같은 값인데도 짝 원장에 낡음 표지가 남는다');
  assert.equal(await curOf(a.key, 'root'), sv.root);
  assert.deepEqual(acctsOf(op.id, b.key), ['admin:changed:twin-changed:-', 'root:changed:-:-']);
  await R.closeOp(op.id);
});

/* ══ P1-3 — 검증 경유 ════════════════════════════════════════════════════ */

test('P1 R-A(2차 점검 재현) — 잘못 이어진 짝이 B 의 변경 뒤에 admin 을 바꿔도 검증 경유는 이 서버에서 통한 값(사전 점검 후보)이다: 거부 0 · root 확인됨', async () => {
  reset(); setSettings(BASE);
  const CAMP = 'P1 RA 작전';
  const a = vmRow('ra1', '10.9.9.1'); const b = bmRow('ra1', '10.9.9.1');
  servers.set(a.key, mkServer()); const svB = mkServer({ _noRootLogin: true }); servers.set(b.key, svB);   // 서로 다른 서버
  const op1 = await mk(CAMP, [a], { accounts: { linuxLogin: ['admin'], root: false } });
  const op2 = await mk(CAMP, [b]);
  linkRef(op2.id, b.key, { key: a.key, name: a.name });
  await ready(op1); await ready(op2);
  X._setChannelsForTest(() => ({ ssh: brokenRootChange(b.key), guest: chan() }));
  await startW(op2.id);   // B 먼저: root 변경은 닿았지만 결과 모름
  assert.equal(row(op2.id, b.key).state, 'verify-pending'); assert.deepEqual(phases(b.key), { admin: 'planned', root: 'check' });
  X._setChannelsForTest(fakeCh);
  await startW(op1.id);   // 그 뒤 A(다른 서버)가 admin 을 바꾼다 — 짝 값이 생긴다
  assert.equal(row(op1.id, a.key).state, 'changed');
  assert.equal((await Lg.twinValues(CAMP, a.key)).some((x) => x.account === 'admin'), true);
  svB._logins = []; svB._su = []; svB._validate = [];
  const v = await R.startVerify(op2.id); await v.done;
  assert.deepEqual(svB._logins, [`${b.key}|admin|ok`], '수정 전: 짝 값(이 서버 값이 아니다)으로 들어가려다 거부 — 검증할 때마다 되풀이');
  assert.deepEqual(svB._su, [`${b.key}|root|ok`]); assert.deepEqual(svB._validate, []);
  assert.deepEqual(rejectsOf(b.key), []);
  assert.equal(await curOf(b.key, 'root'), svB.root, 'root 는 확인돼 원장에 올랐다(수정 전: 영영 검증 대기)');
  assert.equal(row(op2.id, b.key).reason, 'partial-left');
  await R.closeOp(op1.id); await R.closeOp(op2.id);
});

test('P1 S4 — 경유 로그인의 거부는 시도 기록에 남고, 거부된 경유 값은 다음 검증에서 다시 나가지 않는다(경유가 필요한 계정은 인증 없이 검증 대기)', async () => {
  reset(); setSettings(BASE);
  const r0 = bmRow('pv1', '10.8.4.1'); const sv = mkServer({ _noRootLogin: true }); servers.set(r0.key, sv);
  const op = await mk('P1 경유 거부', [r0]); await ready(op);
  X._setChannelsForTest(() => ({ ssh: brokenRootChange(r0.key), guest: chan() }));
  await startW(op.id);
  assert.equal(row(op.id, r0.key).state, 'verify-pending');
  X._setChannelsForTest(fakeCh);
  sv.admin = 'Ext#Admin-Changed-Outside1';   // 누군가 밖에서 로그인 계정을 바꿨다 — 사전 점검의 후보는 이제 틀린 값이다
  sv._logins = []; sv._su = []; sv._validate = [];
  let v = await R.startVerify(op.id); await v.done;
  assert.deepEqual(sv._logins, [`${r0.key}|admin|reject`]);
  assert.deepEqual(rejectsOf(r0.key), ['admin'], '수정 전: 경유의 거부가 어디에도 남지 않았다');
  assert.equal(row(op.id, r0.key).state, 'verify-pending', '경유 계정이 안 맞는 것은 root 의 거부가 아니다');
  sv._logins = []; sv._su = []; sv._validate = [];
  v = await R.startVerify(op.id); await v.done;
  assert.deepEqual([sv._logins, sv._su, sv._validate], [[], [], []], '수정 전: 같은 거부가 검증할 때마다 다시 나갔다 · 경유 없이 root 로 직접 로그인해 보지도 않는다');
  assert.deepEqual(rejectsOf(r0.key), ['admin']); assert.equal(row(op.id, r0.key).state, 'verify-pending');
  await R.closeOp(op.id);
});

test('P1 S4 엔진 — 경유 계정이 곧 검증 대상이면 열기 한 번이 그 계정의 판정이다(인증 2회 → 1회) · 결과에 경유 판정 · viaRejected 면 인증 없음 · 정제', async () => {
  const mkCh = (vals) => { const log = []; return { log, ch: {
    async open(t, a, pw) { log.push(`open:${a}:${vals[a] === pw ? 'ok' : 'reject'}`); if (vals[a] !== pw) return { login: 'reject' };
      return { login: 'ok', session: { async trySu(x, y) { log.push(`su:${x}`); return vals[x] === y ? 'ok' : 'reject'; }, async close() { log.push('close'); } } }; },
    async validate(t, a) { log.push(`validate:${a}`); return 'unknown'; },
  } }; };
  const t = { key: 'v:1', family: 'linux', verify: [{ account: 'root', value: 'NR', direct: false }, { account: 'admin', value: 'NA', direct: true }], via: { account: 'admin', value: 'NA' } };
  // 새 값이 들어가지 않은 서버(승인 뒤 '시작 안 함' 이 사실이었던 경우 — R-E): 거부는 한 번
  let c = mkCh({ admin: 'A0', root: 'R0' });
  let r = await verifyTarget(c.ch, t);
  assert.deepEqual(c.log, ['open:admin:reject'], '수정 전: 경유로 한 번 + 그 계정의 직접 확인으로 한 번 — 같은 값의 거부가 두 번');
  assert.deepEqual(r.accounts.map((x) => `${x.account}:${x.login}:${x.state}`), ['root:error:verify-pending', 'admin:reject:check']);
  assert.deepEqual(r.via, { account: 'admin', login: 'reject' });
  // 새 값이 들어간 서버: 열기 한 번 · 그 접속으로 root 확인 · 끝에서 닫는다
  c = mkCh({ admin: 'NA', root: 'NR' });
  r = await verifyTarget(c.ch, t);
  assert.deepEqual(c.log, ['open:admin:ok', 'su:root', 'close']); assert.equal(r.state, 'changed'); assert.deepEqual(r.via, { account: 'admin', login: 'ok' });
  // 경유 값이 이미 거부된 서버(러너 판정): 경유가 필요한 계정에는 아무것도 보내지 않는다
  c = mkCh({ admin: 'A0', root: 'R0' });
  r = await verifyTarget(c.ch, { key: 'v:1', family: 'linux', verify: [{ account: 'root', value: 'NR', direct: false }], via: null, viaRejected: true });
  assert.deepEqual(c.log, [], '수정 전(경유 없음): root 로 직접 로그인해 보았다'); assert.equal(r.state, 'verify-pending'); assert.equal('via' in r, false);
  // 정제: 경유 판정은 계정 이름 형식 · 맞음/거부만
  const clean = sanitizeResults('verify', [
    { key: 'k1', state: 'check', accounts: [], via: { account: 'admin', login: 'reject', value: 'SECRET', fp: 'x' } },
    { key: 'k2', state: 'check', accounts: [], via: { account: 'bad name!', login: 'reject' } },
    { key: 'k3', state: 'check', accounts: [], via: { account: 'admin', login: 'unreachable' } }, { key: 'k4', state: 'check', accounts: [], via: ['admin'] }], ['k1', 'k2', 'k3', 'k4']);
  assert.deepEqual(clean.get('k1').via, { account: 'admin', login: 'reject' });
  for (const k of ['k2', 'k3', 'k4']) assert.equal('via' in clean.get(k), false);
});

test('P1 뒤늦은 검증 — 검증 단계에서 확정된 계정도 이 통로가 스스로 바꾼 것이다: 짝 원장에 낡음 표지 · 경유는 변경 실행이 실제로 들어간 값(짝 값)', async () => {
  reset(); setSettings(BASE);
  const CAMP = 'P1 뒤늦은 검증';
  const { a, b, sv } = pair('pl1', '10.8.5.1', { sv: { _noRootLogin: true, _noStrict: true } });
  const op1 = await mk(CAMP, [a]); const op2 = await mk(CAMP, [b]);
  linkRef(op2.id, b.key, { key: a.key, name: a.name }); linkRef(op1.id, a.key, { key: b.key, name: b.name });
  await ready(op1); await ready(op2);   // 둘 다 옛 값으로 사전 점검
  await startW(op1.id);                 // 앞 통로가 root · admin 을 바꿨다
  X._setChannelsForTest(() => ({ ssh: brokenRootChange(b.key), guest: chan() }));
  await startW(op2.id);                 // 뒤 통로: 짝 값으로 로그인 → root 는 확인 수단이 없어 변경을 보냈고 결과 모름
  assert.equal(row(op2.id, b.key).state, 'verify-pending'); assert.deepEqual(staleOf(a.key), [], '아직 확정되지 않았다');
  X._setChannelsForTest(fakeCh); sv._logins = []; sv._su = [];
  const v = await R.startVerify(op2.id); await v.done;
  assert.deepEqual(sv._logins, [`${b.key}|admin|ok`], '사전 점검의 조합(옛 값)이 아니라 변경 실행이 실제로 들어간 값으로 경유한다 — 거부 없음');
  assert.deepEqual(rejectsOf(b.key), ['admin'], '변경 실행의 옛 후보 1회뿐 — 검증의 경유는 거부가 없다');
  assert.equal(await curOf(b.key, 'root'), sv.root);
  assert.deepEqual(staleOf(a.key), ['root'], '뒤늦게 확정된 계정의 짝 원장에도 낡음 표지');
  assert.match(row(op2.id, b.key).detail, /값을 확인하지 않고 이 통로에서 바꿈\(root\)/);
  assert.equal(JSON.parse(row(op2.id, b.key).accounts).find((x) => x.account === 'root').twin, 'miss');
  assert.match(row(op1.id, a.key).detail, /다른 통로\(pl1-bm\)가 이 서버를 다시 바꿈\(root\)/);
  await R.closeOp(op1.id); await R.closeOp(op2.id);
});

/* ══ P2 — 옛 방식 엣지의 변경 '시작 안 함' · R-E ══════════════════════════ */

test("P2 R-D(2차 점검 재현) — 옛 방식 엣지(인출 = 시작 · 인출 때 보냄 표시)의 변경 '시작 안 함' 회신은 대기로 되돌리지 않는다(edge-after-go)", async () => {
  reset(); setSettings(BASE);
  const { op, r } = await edgeOpReady('P2 RD 작전', 'rd1', '10.9.7.1');
  const w = await R.startWave(op.id, { by: 'alice', ackAttention: true });
  await queuedChange();
  const [job] = E.takeEdgeJobs(AG, { startAck: false });
  assert.deepEqual(phases(r.key), { admin: 'sent', root: 'sent' }, '옛 방식은 인출 때 보냄이 표시된다');
  E.completeEdgeJob(job.id, AG, { ok: false, notStarted: true, reason: 'EDGE-TEXT' });
  await w.done;
  const t = row(op.id, r.key);
  assert.deepEqual([t.state, t.reason], ['sent', 'edge-after-go'], '수정 전: pending — 표시를 거두고 다시 보낼 수 있었다');
  assert.deepEqual(phases(r.key), { admin: 'sent', root: 'sent' }); assert.notEqual(t.sent_at, null);
  assert.deepEqual(db.all("SELECT event FROM ledger_hist WHERE key = ? AND event = 'not-sent'", r.key), []);
  assert.equal(t.detail.includes(R.AFTER_GO_MEMO), true); assert.equal(JSON.stringify(t).includes('EDGE-TEXT'), false);
  assert.equal((await O.opRow(op.id)).note.includes('EDGE-TEXT'), false);
  await R.closeOp(op.id);
});

test("P2 R-E(2차 점검 재현) — 승인 뒤 '시작 안 함' 이 사실이었던 서버의 검증: 인증은 한 번(거부 1회 기록) · 그 뒤 사람이 정리하고 다시 돌리면 바뀐다", async () => {
  reset(); setSettings(BASE);
  const { op, r, sv } = await edgeOpReady('P2 RE 작전', 're1', '10.9.8.1');
  const w = await R.startWave(op.id, { by: 'alice', ackAttention: true });
  await queuedChange();
  const [job] = E.takeEdgeJobs(AG, { startAck: true });
  assert.equal(E.startEdgeJob(job.id, AG).go, true);
  E.completeEdgeJob(job.id, AG, { ok: false, notStarted: true });
  await w.done;
  assert.deepEqual([row(op.id, r.key).state, row(op.id, r.key).reason], ['sent', 'edge-after-go']);
  const stop = autoPump(AG);
  try {
    sv._logins = [];
    const v = await R.startVerify(op.id); await v.done;
    assert.deepEqual(sv._logins, [`${r.key}|admin|reject`], '수정 전: 같은 값으로 두 번(경유 + 직접)');
    assert.deepEqual(rejectsOf(r.key), ['admin'], '기록도 한 줄');
    assert.deepEqual([row(op.id, r.key).state, row(op.id, r.key).reason], ['check', 'verify-reject']);
    await R.resolveUnchanged(op.id, r.key);
    await R.retryTargets(op.id, [r.key]);
    assert.equal((await R.makePlan(op.id, {}, { by: 'alice' })).ok, true);
    const w2 = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await w2.done;
    assert.equal(row(op.id, r.key).state, 'changed'); assert.notEqual(sv.admin, OLD);
  } finally { stop(); }
  await R.closeOp(op.id);
});

/* ══ P3 — 공통 계정 다시 판정: 쓰기 근거 좁히기 ═══════════════════════════ */

const NEW = 'New#Shared-Value1';
function rowsOf(keys, { corp = 'vcA' } = {}) {
  return keys.map((key, i) => ({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `srv-${key}`, hostName: `srv-${key}`, ip: `10.9.${corp.length}.${i + 1}`, port: 22, corp, corpName: corp, vcenterId: corp, datacenterId: '', exec: 'local', ad: 'unknown', adDc: null, laps: null, source: 'test', account: '' }));
}
const mkShared = async (name, rows, extra = {}) => ({ ...(await O.createOp({ campaign: name, kind: 'os', method: 'single', singleScope: 'all', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } })), campaign: name });
async function verifyLedger(op, key, value) {
  await Lg.planValues(op.id, op.campaign, [{ key, account: 'root', value, name: key, ip: '', corp: 'vcA', kind: 'bm-linux' }], { by: 'alice' });
  await Lg.markSent(op.id, key, 'root');
  assert.equal((await Lg.commitVerified(op.id, op.campaign, key, 'root', {})).ok, true);
}
function osDeps(serverIds, { saved = [], saveOk = true, onList = null } = {}) {
  const acc = { id: 'acc-1', kind: 'os', username: 'root', password: 'stored-old', logon: '' };
  return {
    bmstor: { registryLoadError: () => null, listBmServersRaw: () => { onList?.(); return serverIds.map((id) => ({ id, os: 'linux', agent: '' })); } },
    keyStore: { keyStoreLoadError: () => null, accountById: (id) => (id === acc.id ? { ...acc } : null), accountFamily: () => 'linux', listAccountsRaw: () => [] },
    refs: { effectiveAccountOf: () => ({ accountId: acc.id, source: 'corp' }) },
    saveAccountChecked: async (p) => { saved.push(p); return { ok: saveOk }; },
    guestScans: { guestScansReadError: () => null, guestScansUndecryptable: () => 0, guestScanCredJobs: () => [], setGuestScanPassword: () => ({ ok: true }) },
    store: { get: () => ({ vms: [] }) },
    gpu: { gpuGuestSettingsLoadError: () => null, loadGpuGuestSettings: () => ({ vcenters: {} }), saveGpuGuestSettings: () => {} },
    agentGpu: { gpuGuestConfigLoadError: () => null, listAssignedGpuGuestAgents: () => [], getAssignedGpuGuest: () => null, setAssignedGpuGuest: () => {} },
  };
}

test('P3 — 다시 판정은 로그인 확인 없이 쓰는 저장처(iDRAC 스캔 대역 · iDRAC 공통 계정)에 쓰지 않는다(건너뜀 + unchecked-store) · 회차를 닫을 때의 갱신은 그대로', async () => {
  const CAMP = 'P3 iDRAC 작전';
  const devs = [{ id: 'd1', host: '10.2.0.1', username: 'root', scanRangeId: 'r1' }, { id: 'd2', host: '10.2.0.2', username: 'root', scanRangeId: 'r1' }];
  const ranges = { r1: { id: 'r1', datacenterId: 'dc1', ranges: ['10.2.0.0/24'], username: 'root', password: 'old' } };
  const accs = [{ id: 'ia1', kind: 'idrac', username: 'root', password: 'old', copies: ['d1', 'd2'] }];
  const savedRange = []; const savedAcc = [];
  const deps = {
    scanRanges: { scanRangesLoadError: () => null, listScanRanges: () => Object.values(ranges).map(({ password: _p, ...x }) => x), getScanRangeRaw: (id) => (ranges[id] ? { ...ranges[id] } : null), saveScanRanges: (b) => { savedRange.push(b); return { ok: true }; } },
    idrac: { registryLoadError: () => null, loadRegistry: () => structuredClone(devs), isHpeEntry: () => false, makeScanReplaceScope: ({ scanRangeId }) => (s) => s.scanRangeId === scanRangeId },
    keyStore: { keyStoreLoadError: () => null, listAccountsRaw: () => structuredClone(accs), saveAccount: (p) => { savedAcc.push(p); return { ok: true }; } },
  };
  const op = await mkShared(CAMP, rowsOf(['bm:unused-p3']));
  db.run("UPDATE ops SET kind = 'idrac' WHERE id = ?", op.id);
  await verifyLedger(op, 'idrac:d1', NEW); await verifyLedger(op, 'idrac:d2', NEW);
  await R.closeOp(op.id, {});
  // 다시 판정: 갱신 조건(전부 같은 값으로 검증 · 단일 방식)은 맞지만 쓰지 않는다
  const r = await CS.rejudgeShared(CAMP, { by: 'bob', _deps: deps });
  assert.equal(r.ok, true); assert.deepEqual([savedRange.length, savedAcc.length], [0, 0], '수정 전: 확인 없이 스캔 대역 · 공통 계정의 저장 값을 바꿨다');
  assert.deepEqual([r.updated, r.skipped, r.failed], [0, 2, 0]); assert.deepEqual(r.reasons, { 'unchecked-store': 2 });
  assert.match(r.note, /iDRAC 스캔 대역 계정 — 갱신 0 · 건너뜀 1/); assert.match(r.note, /iDRAC 공통 계정 — 갱신 0 · 건너뜀 1/);
  assert.match(r.note, /로그인 확인 없이 쓰는 저장처.*다시 판정에서 갱신하지 않음/); assert.equal(/낡음/.test(r.note), false, "낱말은 화면과 같이 '건너뜀'");
  assert.equal(JSON.stringify(r).includes(NEW), false);
  // 대조: 회차를 닫을 때의 갱신(방금 끝난 검증이 근거)은 예전 그대로 쓴다
  const c = await CS.syncSharedForOp(op.id, { by: 'alice', _deps: deps });
  assert.deepEqual([c.scanRanges, c.idracAccounts], [{ updated: 1, stale: 0, failed: 0 }, { updated: 1, stale: 0, failed: 0 }]);
  assert.deepEqual([savedRange.length, savedAcc.length], [1, 1]); assert.equal(c.errors.includes('unchecked-store'), false);
});

test('P3 — 저장처가 없는 종류뿐인 작전은 no-store(꺼 둠이 아니다) · 합계의 건너뜀은 실패를 빼고 센다 · 쓰기 직전에 도는 회차가 생겼으면 쓰지 않는다(running)', async () => {
  // ESXi 뿐인 작전
  const e = await mkShared('P3 ESXi 작전', rowsOf(['bm:unused-p3e']));
  db.run("UPDATE ops SET kind = 'esxi' WHERE id = ?", e.id);
  await R.closeOp(e.id, {});
  let r = await CS.rejudgeShared('P3 ESXi 작전', { _deps: osDeps([]) });
  assert.deepEqual([r.ok, r.code, r.ran], [false, 'no-store', false], "수정 전: 'disabled'(전부 꺼 두었습니다) — 사실이 아니다");
  assert.equal(r.note, CS.REJUDGE_CODES['no-store']); assert.match(r.note, /저장하는 공통 계정이 없습니다/);
  // 저장처가 있는 종류인데 전부 꺼 둔 작전은 그대로 disabled
  const off = await mkShared('P3 꺼둠', rowsOf(['bm:p3off']));
  const cur = await O.opRow(off.id);
  await O.setOp(off.id, { cfg: { ...cur.cfg, settings: { ...cur.cfg.settings, credSync: false } } });
  await R.closeOp(off.id, {});
  assert.equal((await CS.rejudgeShared('P3 꺼둠', { _deps: osDeps(['p3off']) })).code, 'disabled');
  // 쓰기 실패: 실패 1 · 건너뜀 0(수정 전: 같은 건이 건너뜀에도 1)
  const CAMP = 'P3 실패 작전';
  const op = await mkShared(CAMP, rowsOf(['bm:pf1']));
  await verifyLedger(op, 'bm:pf1', NEW); await R.closeOp(op.id, {});
  let saved = [];
  r = await CS.rejudgeShared(CAMP, { _deps: osDeps(['pf1'], { saved, saveOk: false }) });
  assert.equal(saved.length, 1); assert.deepEqual(r.accounts, { updated: 0, stale: 1, failed: 1 }, '저장처별 칸은 예전 그대로(낡은 채로 남은 수에 실패가 든다)');
  assert.deepEqual([r.updated, r.skipped, r.failed], [0, 0, 1]); assert.equal(r.note, '공통 계정 — 갱신 0 · 건너뜀 0 · 실패 1');
  assert.equal(CS.sharedSyncNote({ ran: true, errors: [], accounts: { updated: 1, stale: 3, failed: 1 }, scanRanges: { updated: 0, stale: 0, failed: 0 } }), '공통 계정 — 갱신 1 · 건너뜀 2 · 실패 1');
  // 판정이 도는 사이 그 작전의 회차가 돌기 시작했다(닫힌 회차의 검증) — 쓰지 않는다
  saved = [];
  try {
    r = await CS.rejudgeShared(CAMP, { _deps: osDeps(['pf1'], { saved, onList: () => IF.noteRunStart(op.id, 'verify') }) });
  } finally { IF.noteRunEnd(op.id); }
  assert.equal(saved.length, 0, '수정 전: 처음 한 번만 보고 썼다');
  assert.deepEqual([r.ok, r.updated, r.skipped, r.failed], [true, 0, 1, 0]); assert.deepEqual(r.reasons, { running: 1 });
  assert.match(r.note, /다시 열리거나 돌기 시작해 일부를 쓰지 않음/);
  // 새 회차가 열린 경우도 같다
  saved = []; let opened = null;
  const deps = osDeps(['pf1'], { saved });
  const list = deps.bmstor.listBmServersRaw;
  deps.bmstor.listBmServersRaw = () => { if (!opened) opened = db.run("UPDATE ops SET status = 'idle' WHERE id = ?", op.id); return list(); };
  r = await CS.rejudgeShared(CAMP, { _deps: deps });
  db.run("UPDATE ops SET status = 'done' WHERE id = ?", op.id);
  assert.equal(saved.length, 0); assert.deepEqual(r.reasons, { running: 1 });
  // 아무 일도 없으면 쓴다(대조)
  saved = [];
  r = await CS.rejudgeShared(CAMP, { _deps: osDeps(['pf1'], { saved }) });
  assert.equal(saved.length, 1); assert.deepEqual([r.updated, r.skipped, r.failed], [1, 0, 0]);
});

/* ══ P4 — 주석의 '내구' 한정 ═════════════════════════════════════════════ */

test("P4 — '보냄' 표시가 남는 범위를 프로세스 재시작 기준으로 한정해 적는다(전원 장애 제외)", () => {
  const led0 = read('pwrotate/ledger.js');
  const i = led0.indexOf('export function markSentSync');
  assert.match(led0.slice(Math.max(0, i - 900), i), /프로세스 재시작 기준.*전원 장애.*synchronous=NORMAL/s);
  assert.equal(/내구 표시/.test(read('pwrotate/edgeOps.js')), false);
});

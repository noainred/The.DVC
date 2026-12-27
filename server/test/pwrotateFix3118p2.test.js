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
const phases = (key) => Object.fromEntries(db.all('SELECT account, phase FROM ledger WHERE key = ? ORDER BY account', key).map((r) => [r.account, r.phase]));
const rejectsOf = (key) => db.all("SELECT account FROM attempts WHERE key = ? AND result = 'reject' ORDER BY ts, rowid", key).map((r) => r.account);
const DEF = St.loadSettings();
const BASE = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, perAccountTries: DEF.perAccountTries, perTargetTries: DEF.perTargetTries };
async function until(fn, what = '조건') { for (let i = 0; i < 2000; i += 1) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 2)); } assert.fail(`${what} 을 기다리다 끝났습니다`); }

const single = (v) => ({ single: { values: { '*': v } } });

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

/* ══ P1 — 짝 값은 '후보 맨 앞' 과 '거부를 분명히 말하는 확인' 두 곳에서만 ════════ */

/* ══ P1-3 — 검증 경유 ════════════════════════════════════════════════════ */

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
    // 랙 77회차: root 의 결과는 아직 모른다 — '확인 필요' 로 끝내지 않고, 다시 누르면 거부된 값은 넣지 않고 앞 비밀번호로 들어가 root 를 확인한다
    assert.deepEqual([row(op.id, r.key).state, row(op.id, r.key).reason], ['sent', 'edge-after-go']); assert.match(row(op.id, r.key).detail, /검증 못 함 — admin 의 새 비밀번호는 거부됐습니다/);
    sv._logins = []; const v2 = await R.startVerify(op.id); await v2.done; assert.equal(sv._logins[0], `${r.key}|admin|ok`, '앞 비밀번호로 들어간다'); assert.equal(sv._logins.includes(`${r.key}|admin|reject`), false, '거부된 값을 다시 넣지 않는다');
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
function osDeps(serverIds, { saved = [], saveOk = true, onList = null } = {}) {
  const acc = { id: 'acc-1', kind: 'os', username: 'root', password: 'stored-old', logon: '' };
  return {
    bmstor: { registryLoadError: () => null, listBmServersRaw: () => { onList?.(); return serverIds.map((id) => ({ id, host: hostOf(`bm:${id}`), os: 'linux', agent: '' })); } },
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
  for (const d of devs) hostOf(`idrac:${d.id}`, d.host);
  const op = await mkShared(CAMP, rowsOf(['bm:unused-p3', 'idrac:d1', 'idrac:d2']));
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

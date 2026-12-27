// v3.94 — 비밀번호 일괄 변경의 '알고 남긴 것' 가운데 상태 · 원장 쪽(ops · runner · targets · db · ledger · prune) 회귀 시험.
// 가짜 통로로 회차를 실제로 돌린다(서버 접속 없음 — pwrotateHunt3930 과 같은 방식).
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwleft-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
delete process.env.SSRF_ALLOW_LOOPBACK;
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const Lg = await import('../src/pwrotate/ledger.js');
const St = await import('../src/pwrotate/settings.js');
const T = await import('../src/pwrotate/targets.js');
const C = await import('../src/pwrotate/classify.js');
const Pr = await import('../src/pwrotate/prune.js');
const { pwDb } = await import('../src/pwrotate/db.js');

/* ── 가짜 서버 · 통로 ── */
const servers = new Map();   // key → { <account>: 값, _policyOnce, _changes, _onChange }
const fakeCh = () => ({
  ssh: {
    kind: 'ssh',
    async open(t, account, password) {
      const sv = servers.get(t.key);
      if (!sv || sv._down) return { login: 'unreachable' };
      if (sv[account] !== password) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true, family: 'linux',
        async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : 'none', accounts: o, uses: {} }; },
        async trySudo() { return 'not-allowed'; },
        async trySu(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        async trySuDropped(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        async change(p) {
          sv._changes = (sv._changes || 0) + 1; (sv._changed ||= []).push(p.account);
          if (sv._policyOnce === p.account) { sv._policyOnce = null; return { ok: false, code: 'policy-reject' }; }
          sv[p.account] = p.newValue;
          if (sv._onChange) await sv._onChange(p);
          return { ok: true };
        },
        rekey() {}, async close() {} } };
    },
    async validate(t, a, pw) { const sv = servers.get(t.key); return sv && sv[a] === pw ? 'ok' : 'unknown'; },
  },
});
function fleet(n, prefix, { corps = 1, exec = 'local', extra = null } = {}) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const key = `x:${prefix}${i}`; const c = `${prefix}-vc${i % corps}`;
    servers.set(key, { root: 'Old#Pass1', ...(extra ? { [extra]: 'Old#Pass1' } : {}) });
    rows.push({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${prefix}-${String(i).padStart(4, '0')}`, hostName: `${prefix}-${String(i).padStart(4, '0')}`, ip: `10.0.${i % 3}.${i + 10}`, port: 22, vcenterId: c, corp: c, corpName: c, exec, ad: 'unknown' });
  }
  return rows;
}
const mk = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
async function ready(op) { const r = await R.startPrecheck(op.id); await r.done; const p = await R.makePlan(op.id, {}, { by: 'alice' }); assert.equal(p.ok, true); return p; }
async function startW(id, o = {}) { let w = await R.startWave(id, { by: 'alice', ackAttention: true, ...o }); if (w.needApproval) w = await R.approveWave(id, { by: 'bob', digest: w.digest }); await w.done; return w; }
const setSettings = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const reset = () => { X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); Pr._resetPruneForTest(); };
const stateOf = async (id) => Object.fromEntries((await O.listOpTargets(id)).map((t) => [t.key, t]));
const src = (f) => stripComments(fs.readFileSync(path.join(SRC, 'pwrotate', f), 'utf8'));
const childRun = (dir, body, env = {}) => {
  const out = execFileSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', body], { cwd: path.join(SRC, '..'), env: { ...process.env, CONFIG_DIR: dir, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(out.trim().split('\n').pop());
};

/* ── 1. 같은 작전의 다음 회차 ─────────────────────────────────────────── */

test('1 같은 작전의 다음 회차 — 일부 계정만 바뀐 서버는 건너뛰지 않고 남은 계정만 바꾼다(전부 검증된 서버만 건너뜀)', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100] });
  const rows = fleet(3, 'pa', { extra: 'svc' });
  servers.get('x:pa0')._policyOnce = 'root';   // pa0: svc 는 바뀌고 root(로그인 계정 — 마지막 차례)는 서버가 한 번 거절한다
  const acc = { linuxLogin: ['root'], extra: ['svc'] };
  const op1 = await mk('부분 작전', rows, { accounts: acc }); await ready(op1);
  await startW(op1.id);
  let st = await stateOf(op1.id);
  assert.equal(st['x:pa1'].state, 'changed'); assert.equal(st['x:pa2'].state, 'changed');
  assert.notEqual(st['x:pa0'].state, 'changed', 'pa0 은 일부만 바뀌었다');
  const led = async () => Object.fromEntries((await Lg.listLedger()).rows.filter((r) => r.key.startsWith('x:pa')).map((r) => [`${r.key}/${r.account}`, r]));
  let l = await led();
  assert.equal(l['x:pa0/svc'].phase, 'verified'); assert.equal(l['x:pa0/svc'].campaign, '부분 작전');
  // 남은 서버(변경 보냄 · 확인 필요로 남았을 수 있다)는 사람이 '미변경' 으로 정리하고 회차를 닫는다
  if (['sent', 'check', 'verify-pending', 'reverted'].includes(st['x:pa0'].rawState)) await R.resolveUnchanged(op1.id, 'x:pa0');
  await R.closeOp(op1.id);
  l = await led();
  assert.equal(l['x:pa0/root'].hasPlan, false); assert.notEqual(l['x:pa0/root'].campaign, '부분 작전', 'root 는 이 작전에서 검증되지 않았다');
  assert.equal(servers.get('x:pa0').root, 'Old#Pass1', 'root 는 옛 값 그대로다');
  const svcAfter1 = servers.get('x:pa0').svc; const before = servers.get('x:pa0')._changed.length;

  // 다음 회차(같은 작전) — 예전에는 pa0 도 통째로 건너뛰었다(svc 가 검증됐다는 이유로 — root 가 옛 값으로 남았다)
  const op2 = await mk('부분 작전', rows, { accounts: acc });
  st = await stateOf(op2.id);
  assert.equal(st['x:pa0'].state, 'pending', '바꿀 계정(root)이 남은 서버는 다시 들어간다');
  assert.equal(st['x:pa1'].state, 'skipped'); assert.equal(st['x:pa2'].state, 'skipped');
  const p = await ready(op2);
  assert.equal(p.values, 1, '새 값은 남은 계정(root) 하나에만 만든다');
  l = await led();
  assert.equal(l['x:pa0/svc'].hasPlan, false, '이미 검증된 svc 에는 새 값을 만들지 않는다'); assert.equal(l['x:pa0/root'].hasPlan, true);
  await startW(op2.id);
  st = await stateOf(op2.id);
  assert.equal(st['x:pa0'].state, 'changed');
  assert.deepEqual(servers.get('x:pa0')._changed.slice(before), ['root'], '서버에는 root 변경만 나갔다');
  assert.equal(servers.get('x:pa0').svc, svcAfter1, 'svc 값은 앞 회차가 바꾼 그대로');
  assert.notEqual(servers.get('x:pa0').root, 'Old#Pass1');
  l = await led();
  assert.equal(l['x:pa0/root'].phase, 'verified'); assert.equal(l['x:pa0/root'].campaign, '부분 작전');
  await R.closeOp(op2.id);

  // 셋째 회차 — 이제 전부 검증됐다
  const op3 = await mk('부분 작전', rows, { accounts: acc });
  assert.equal((await O.listOpTargets(op3.id)).every((t) => t.state === 'skipped'), true);
  await R.closeOp(op3.id, { cancel: true });
  // 반증 v3.94-7: 재검증에서 원장 값이 **거부**된 서버(변경 뒤 누가 값을 다시 바꿨다)는 끝난 서버가 아니다 — 다음 회차가 건너뛰지 않는다.
  //   실제 재검증 진입 함수(startVerify re)를 돌린다: pa1 의 root 를 포탈 밖에서 바꿔 놓으면 거부된다.
  servers.get('x:pa1').root = 'Changed#Outside9';
  const rv = await R.startVerify(op1.id, { re: true });   // pa1 은 첫 회차(op1)가 바꿨다
  await rv.done;
  l = await led();
  assert.equal(l['x:pa1/root'].stale, true, '거부된 계정에 표지'); assert.equal(l['x:pa1/root'].phase, 'verified', '원장 값 · 단계는 그대로(사람이 가린다)');
  assert.equal(l['x:pa2/root'].stale, false);
  const op5 = await mk('부분 작전', rows, { accounts: acc });
  st = await stateOf(op5.id);
  assert.equal(st['x:pa1'].state, 'pending', '재검증에서 거부된 서버는 다시 들어간다'); assert.equal(st['x:pa2'].state, 'skipped');
  await R.closeOp(op5.id, { cancel: true });
  // clearStale 단위 확인 — 실제 경로에서 표지를 지우는 것은 새 값 검증이다(pwrotateHunt3930 RV7). 옛 주석: (값을 원장 값으로 되돌려 놓으면 통과)
  assert.equal(await Lg.clearStale('x:pa1', 'root'), true); assert.equal(await Lg.clearStale('x:pa1', 'root'), false);
  const op6 = await mk('부분 작전', rows, { accounts: acc });
  assert.equal((await O.listOpTargets(op6.id)).every((t) => t.state === 'skipped'), true);
  await R.closeOp(op6.id, { cancel: true });
  // 다른 작전이면 건너뛰지 않는다
  const op4 = await mk('다른 작전', rows, { accounts: acc });
  assert.equal((await O.listOpTargets(op4.id)).every((t) => t.state === 'pending'), true);
  await R.closeOp(op4.id, { cancel: true });
});

test('1 판정(순수) — campaignDone: 남은 계정 · 모르는 로그인 계정은 끝난 것이 아니고, 점검이 바꿀 수 없다고 확정한 계정은 남은 것이 아니다', () => {
  const acc = { root: true, loginSelf: true, extra: ['svc'], linuxLogin: ['admin', 'root'], winLogin: ['Administrator'] };
  const V = (...a) => new Set(a);
  const sv = (account, skipped = []) => ({ account, skipped });
  assert.equal(O.campaignDone({ family: 'linux', accounts: acc, verified: V(), survey: sv('root') }), false, '검증된 계정이 없다');
  assert.equal(O.campaignDone({ family: 'linux', accounts: acc, verified: V('root'), survey: sv('root') }), false, 'svc 가 남았다');
  assert.equal(O.campaignDone({ family: 'linux', accounts: acc, verified: V('root', 'svc'), survey: sv('root') }), true);
  assert.equal(O.campaignDone({ family: 'linux', accounts: acc, verified: V('root', 'svc'), survey: sv('admin') }), false, '로그인 계정(admin)이 남았다');
  assert.equal(O.campaignDone({ family: 'linux', accounts: acc, verified: V('root', 'svc'), survey: null }), false, '로그인 계정을 모른다 — 끝났다고 하지 않는다');
  assert.equal(O.campaignDone({ family: 'linux', accounts: { ...acc, loginSelf: false }, verified: V('root', 'svc'), survey: null }), true, '로그인 계정을 바꾸지 않는 회차');
  assert.equal(O.campaignDone({ family: 'linux', accounts: acc, verified: V('root'), survey: sv('root', [{ account: 'svc', why: 'account-missing' }]) }), true, '서버에 없는 계정은 남은 것이 아니다');
  assert.equal(O.campaignDone({ family: 'linux', accounts: acc, verified: V('root'), survey: sv('root', [{ account: 'svc', why: 'unknown-local' }]) }), false, '못 읽은 계정은 끝난 것이 아니다');
  assert.equal(O.campaignDone({ family: 'linux', accounts: acc, verified: V('admin', 'svc'), survey: sv('admin', [{ account: 'root', why: 'account-locked' }]) }), true, '잠긴 계정은 바꾸지 않는다');
  assert.equal(O.campaignDone({ family: 'linux', accounts: { ...acc, extra: [] }, verified: V('root'), others: ['admin'], survey: sv('root') }), false, '원장에 남은 로그인 후보 계정');
  assert.equal(O.campaignDone({ family: 'linux', accounts: { ...acc, extra: [] }, verified: V('root'), others: ['olduser'], survey: sv('root') }), true, '이 회차가 바꾸지 않는 계정은 보지 않는다');
  assert.equal(O.campaignDone({ family: 'windows', accounts: acc, verified: V('Administrator'), survey: sv('Administrator') }), false, 'Windows 도 추가 계정이 남으면');
  assert.equal(O.campaignDone({ family: 'windows', accounts: { ...acc, extra: [] }, verified: V('Administrator'), survey: sv('Administrator') }), true);
  assert.equal(O.campaignDone({ family: 'device', accounts: acc, verified: V('root'), survey: sv('root') }), true);
  assert.equal(O.campaignDone({ family: 'device', accounts: acc, verified: V('root'), others: ['admin2'], survey: sv('root') }), false);
});

/* ── 2. 보존 정리 ─────────────────────────────────────────────────────── */

test('2 보존 정리 — 오래된 시도 기록 · 이력만 지우고, 열린 회차의 이력 · 가장 최근 값 행 · 원장은 남긴다', async () => {
  reset();
  const db = await pwDb();
  const DAY = 86_400_000;
  const at = Math.floor(Date.now() / 3_600_000) * 3_600_000;   // 정시 경계로 고정
  const ago = (d) => at - d * DAY;
  const sealed = (await import('../src/pwrotate/vault.js')).sealAlways;
  const opIns = (id, status, created) => db.run('INSERT INTO ops (id, campaign, kind, scope, status, phase, cfg, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', id, 'prune', 'os', 'fleet', status, 'wave', '{}', created, created);
  const tgt = (op, key, state) => db.run('INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, state) VALUES (?,?,?,?,?,?,?,?)', op, key, 0, 'c', 'local', 'bm-linux', 'ssh', state);
  const hist = (ts, key, account, op, event, value = null) => db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', ts, key, account, op, event, value, '').lastInsertRowid;
  const att = (ts, key, op) => db.run('INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,?,?,?,?)', ts, key, 'root', 'fp-x', 'reject', op).lastInsertRowid;
  opIns('op-old-done', 'done', ago(900)); tgt('op-old-done', 'p:a', 'changed');
  opIns('op-old-open', 'paused', ago(900)); tgt('op-old-open', 'p:b', 'pending');
  opIns('op-old-left', 'done', ago(900)); tgt('op-old-left', 'p:c', 'sent');   // 닫혔지만 '변경 보냄' 이 남았다
  db.run('INSERT INTO ledger (key, account, cur, prev, phase, campaign, updated_at) VALUES (?,?,?,?,?,?,?)', 'p:a', 'root', sealed('Cur-Value-1!'), sealed('Prev-Value-1!'), 'verified', 'prune', ago(800));
  const h = {
    oldPlain: hist(ago(800), 'p:a', 'root', 'op-old-done', 'sent'),
    oldView: hist(ago(800), 'p:a', 'root', null, 'viewed-cur'),
    newPlain: hist(ago(100), 'p:a', 'root', 'op-old-done', 'sent'),
    openPlain: hist(ago(800), 'p:b', 'root', 'op-old-open', 'sent'),
    leftPlain: hist(ago(800), 'p:c', 'root', 'op-old-left', 'sent'),
    val1: hist(ago(2000), 'p:a', 'root', 'op-old-done', 'verified', sealed('Gen-1-Value!')),      // 값 보존 기간도 지났고 뒤에 더 새 값이 있다 → 지운다
    val2: hist(ago(1900), 'p:a', 'root', 'op-old-done', 'verified', sealed('Gen-2-Value!')),      // 값 보존 기간이 지났지만 이 계정의 가장 최근 값 행 → 남긴다
    valMid: hist(ago(1000), 'p:d', 'root', 'op-old-done', 'manual-unchanged', sealed('Dropped-1!')),   // 이력 보존은 지났지만 값 보존 기간 안 → 남긴다
    valIn1: hist(ago(1000), 'p:f', 'root', 'op-old-done', 'verified', sealed('Gen-A-Value!')),         // 뒤에 더 새 값이 있지만 값 보존 기간 안 → 남긴다
    valIn2: hist(ago(950), 'p:f', 'root', 'op-old-done', 'verified', sealed('Gen-B-Value!')),
    valLast: hist(ago(2500), 'p:e', 'root', 'op-old-done', 'manual-unchanged', sealed('Dropped-2!')),  // 아주 오래됐지만 가장 최근 값 행 → 남긴다
  };
  const a = { old: att(ago(100), 'p:a', 'op-old-done'), fresh: att(ago(10), 'p:a', 'op-old-done'), open: att(ago(100), 'p:b', 'op-old-open'), noOp: att(ago(100), 'p:z', null) };
  const r = await Pr.pruneOnce({ at });
  const hasH = (id) => !!db.get('SELECT 1 AS x FROM ledger_hist WHERE id = ?', id);
  const hasA = (id) => !!db.get('SELECT 1 AS x FROM attempts WHERE id = ?', id);
  assert.deepEqual({ attempts: r.attempts, hist: r.hist, histValues: r.histValues, done: r.done }, { attempts: 2, hist: 2, histValues: 1, done: true });
  assert.equal(hasH(h.oldPlain), false); assert.equal(hasH(h.oldView), false);
  assert.equal(hasH(h.newPlain), true, '보존 기간 안');
  assert.equal(hasH(h.openPlain), true, '진행 중인 회차의 이력(settleRunning · input.done 이 읽는다)');
  assert.equal(hasH(h.leftPlain), true, "닫혔어도 '변경 보냄' 이 남은 회차의 이력");
  assert.equal(hasH(h.val1), false); assert.equal(hasH(h.val2), true); assert.equal(hasH(h.valMid), true); assert.equal(hasH(h.valLast), true);
  assert.equal(hasH(h.valIn1), true, '값이 실린 행은 값 보존 기간까지 남는다(이력 보존 기간이 지났어도)'); assert.equal(hasH(h.valIn2), true);
  assert.equal(hasA(a.old), false); assert.equal(hasA(a.noOp), false); assert.equal(hasA(a.fresh), true); assert.equal(hasA(a.open), true, '진행 중인 회차의 시도 기록');
  const led = db.get('SELECT cur, prev FROM ledger WHERE key = ? AND account = ?', 'p:a', 'root');
  assert.ok(led.cur && led.prev, '원장의 현재 · 이전 값은 건드리지 않는다');
  assert.equal((await Lg.revealDropped('p:e', 'root')).reason, 'not-found', '원장에 없는 서버는 열지 않는다');
  // 보존 일수의 바닥: 시도 기록은 시도 예산 창의 상한보다 짧아질 수 없다
  assert.ok(Pr.keepDays({ attemptDays: 0.5 }).attemptDays > St.LIMITS.tryWindowMin[1] / 1440);
  assert.ok(Pr.keepDays({ attemptDays: 1 }).attemptDays * 1440 > St.LIMITS.tryWindowMin[1]);
  assert.ok(Pr.keepDays({ histDays: 3000 }).histValueDays >= 3000, '값 행은 값 없는 행보다 먼저 지워지지 않는다');
  assert.ok(Pr.ATTEMPT_KEEP_DAYS >= 90 && Pr.HIST_KEEP_DAYS >= 730);
  // 청크 상한 — 한 번에 다 지우지 않고 남은 것은 다음 차례
  for (let i = 0; i < 25; i++) att(ago(200), 'p:bulk', null);
  const r2 = await Pr.pruneOnce({ at, chunk: 10, maxRows: 20 });
  assert.equal(r2.attempts, 20); assert.equal(r2.done, false);
  assert.equal((await Pr.pruneOnce({ at, chunk: 10, maxRows: 20 })).attempts, 5);
  for (const id of ['op-old-done', 'op-old-open', 'op-old-left']) { db.run('DELETE FROM op_targets WHERE op_id = ?', id); db.run('DELETE FROM ops WHERE id = ?', id); }
  db.run("DELETE FROM ledger WHERE key LIKE 'p:%'"); db.run("DELETE FROM ledger_hist WHERE key LIKE 'p:%'"); db.run("DELETE FROM attempts WHERE key LIKE 'p:%'");
});

test('2 스로틀 — 기동 첫 틱에는 돌지 않고 N 번째 틱에 돈다 · 회차가 돌고 있으면 미뤘다가 돈다 · 러너 틱이 부른다', async () => {
  reset();
  assert.equal(await Pr.pruneTick(), null, '첫 틱에는 돌지 않는다');
  for (let i = 2; i < Pr.PRUNE_EVERY_TICKS; i++) assert.equal(await Pr.pruneTick(), null);
  assert.equal(await Pr.pruneTick({ busy: true }), null, 'N 번째지만 회차가 돌고 있다 — 미룬다');
  const r = await Pr.pruneTick();
  assert.ok(r && r.done === true, '다음 틱에 돈다(차례를 잃지 않는다)');
  assert.equal(await Pr.pruneTick(), null);
  // 자주 다시 시작하는 포탈: 마지막 정리에서 하루 넘게 지났으면 기동 뒤 셋째 틱에 한 번 돈다(첫 틱은 아니다) · 하루 안이면 틱 수를 기다린다
  const db = await pwDb(); const now = Date.now();
  assert.equal(Number(db.get("SELECT v FROM meta WHERE k = 'pruneAt'").v) > 0, true, '마지막 정리 시각을 남긴다');
  Pr._resetPruneForTest();
  for (let i = 1; i <= Pr.CATCHUP_TICK + 2; i++) assert.equal(await Pr.pruneTick({ at: now + 3_600_000 }), null, '하루 안 — 밀리지 않았다');
  Pr._resetPruneForTest();
  assert.equal(await Pr.pruneTick({ at: now + 2 * 86_400_000 }), null, '첫 틱에는 돌지 않는다');
  assert.equal(await Pr.pruneTick({ at: now + 2 * 86_400_000 }), null);
  assert.ok(await Pr.pruneTick({ at: now + 2 * 86_400_000 }), '셋째 틱에 밀린 정리');
  assert.equal(await Pr.pruneTick({ at: now + 2 * 86_400_000 }), null);
  db.run("DELETE FROM meta WHERE k = 'pruneAt'"); Pr._resetPruneForTest();
  for (let i = 1; i <= Pr.CATCHUP_TICK + 2; i++) assert.equal(await Pr.pruneTick({ at: now + 9 * 86_400_000 }), null, '정리한 적이 없으면 이번에는 돌지 않는다');
  assert.equal(Number(db.get("SELECT v FROM meta WHERE k = 'pruneAt'").v), now + 9 * 86_400_000, '대신 그 시각부터 센다(자주 다시 시작해도 하루 뒤에는 돈다)');
  const rn = src('runner.js'); const pr = src('prune.js');
  assert.match(rn, /export async function tick\(\) \{[\s\S]{0,200}await pruneTick\(\{ busy: _runs\.size > 0 \}\)/, '러너 틱이 정리를 부른다');
  assert.match(pr, /\(\+\+_tick % PRUNE_EVERY_TICKS\) === 0/, '스로틀은 (++tick % N) === 0');
  assert.match(pr, /chunkedDelete/); assert.equal(/DELETE FROM ledger\b(?!_hist)/.test(pr), false, '원장 표는 지우지 않는다');
  assert.equal(/\.push\(\.\.\./.test(pr + rn), false);
  const dbs = src('db.js');
  assert.match(dbs, /idx_att_ts ON attempts \(ts\)/); assert.match(dbs, /idx_hist_ts ON ledger_hist \(ts\)/);
});

/* ── 3. 같은 서버의 이중 등록 ─────────────────────────────────────────── */

test('3 같은 통로 · 같은 실행 위치 · 같은 주소 · 같은 포트로 두 번 등록된 서버는 뒤의 것을 제외한다(VM · 다른 포트 · 다른 엣지는 제외하지 않는다)', async () => {
  reset();
  const vms = [{ id: 'vc1:vm-10', vcenterId: 'vc1', name: 'vm-a', guestOS: 'Ubuntu Linux (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', ipAddress: '10.1.1.5' }];
  const execMap = new Map([['vc1', { where: 'local' }]]);
  const bm = [
    { id: 'b1', name: 'db-01', host: '10.1.1.5', port: 22, os: 'linux', vcenterId: 'vc1' },
    { id: 'b2', name: 'db-02', host: 'App.Example.Local.', port: 22, os: 'linux', vcenterId: 'vc1' },
    { id: 'b3', name: 'win-01', host: '10.1.1.9', os: 'windows', vcenterId: 'vc1' },
  ];
  const extra = [
    { id: 'e1', corp: 'vc1', kind: 'bm-linux', name: 'db-01-again', host: '10.1.1.5', port: 22 },          // b1 과 같은 서버
    { id: 'e2', corp: 'vc1', kind: 'bm-linux', name: 'db-01-alt-port', host: '10.1.1.5', port: 2222 },     // 포트가 다르다 — 다른 서비스일 수 있다
    { id: 'e3', corp: 'vc1', kind: 'bm-linux', name: 'app', host: 'app.example.local', port: 22 },         // b2 와 같은 이름(대소문자 · 끝의 점)
    { id: 'e4', corp: 'vc2', kind: 'bm-linux', name: 'other-corp', host: '10.1.1.5', port: 22, agent: 'edge-b' },   // 다른 엣지가 보는 같은 사설 IP — 다른 서버
    { id: 'e5', corp: 'vc1', kind: 'bm-windows', name: 'win-again', host: '10.1.1.9' },                    // b3 과 같은 서버(WinRM)
    { id: 'e6', corp: 'vc1', kind: 'bm-linux', name: 'ssh-on-win-ip', host: '10.1.1.9', port: 22 },        // 같은 주소지만 통로가 다르다(SSH ↔ WinRM)
    { id: 'e8', corp: 'vc1', kind: 'bm-linux', name: 'ssh-on-winrm-port', host: '10.1.1.9', port: 5986 },  // 주소 · 포트까지 같아도 통로가 다르면 제외하지 않는다
    { id: 'e7', corp: 'vc1', kind: 'bm-linux', name: 'zero-pad', host: '10.001.1.005', port: 22 },         // 0 을 채운 표기 — 다른 주소로 읽힐 수 있다
  ];
  const rows = T.composeTargets({ kind: 'os', vms, vcenters: [{ id: 'vc1', name: 'A' }, { id: 'vc2', name: 'B' }], execMap, bm, extra, winrmPort: 5986 });
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.equal(by['vm:vc1:vm-10'].channel, 'guest', 'VM 은 통로가 달라 제외 대상이 아니다');
  assert.equal(by['bm:b1'].channel, 'ssh'); assert.equal(by['bm:b2'].channel, 'ssh'); assert.equal(by['bm:b3'].channel, 'winrm');
  for (const [k, of] of [['x:e1', 'bm:b1'], ['x:e3', 'bm:b2'], ['x:e5', 'bm:b3']]) {
    assert.equal(by[k].channel, 'none', k); assert.equal(by[k].noChannel, 'duplicate-address', k); assert.equal(by[k].dupOf, of, k);
  }
  assert.deepEqual([by['x:e7'].channel, by['x:e7'].noChannel, by['x:e7'].dupOf], ['none', 'bad-address', undefined], 'v3.141 반증 E-2: 0 을 채운 주소는 어느 서버인지 단정하지 않는다 — 중복이라고도 하지 않고 대상에서 뺀다');
  for (const k of ['x:e2', 'x:e4', 'x:e6', 'x:e8']) { assert.equal(by[k].channel, 'ssh', k); assert.equal(by[k].dupOf, undefined, k); }
  assert.ok(C.REASONS['duplicate-address'], '사유 문구가 있다');
  assert.equal(T.normHost(' [FE80::1] '), 'fe80::1'); assert.equal(T.normHost('Host.'), 'host'); assert.equal(T.normHost(''), '');
  // iDRAC 등록부의 같은 주소
  const ir = T.composeTargets({ kind: 'idrac', idrac: [{ id: 'i1', host: '10.9.9.1', username: 'root' }, { id: 'i2', host: '10.9.9.1', username: 'root' }, { id: 'i3', host: '10.9.9.2', username: 'root' }] });
  assert.deepEqual(ir.map((r) => [r.channel, r.noChannel]), [['idrac', ''], ['none', 'duplicate-address'], ['idrac', '']]);
  // 회차에서는 '제외' 로 들어가고 사유 · 먼저 등록된 서버가 남는다 — 변경은 한 번만 나간다
  setSettings({ twoPerson: false, waves: [100] });
  for (const r of rows) servers.set(r.key, { root: 'Old#Pass1' });
  const op = await mk('이중 등록', rows.filter((r) => ['bm:b1', 'x:e1', 'x:e2'].includes(r.key)));
  const st = await stateOf(op.id);
  assert.equal(st['x:e1'].state, 'excluded'); assert.equal(st['x:e1'].reason, 'duplicate-address'); assert.match(st['x:e1'].detail, /db-01/);
  assert.equal(st['bm:b1'].state, 'pending'); assert.equal(st['x:e2'].state, 'pending');
  await R.closeOp(op.id, { cancel: true });
});

/* ── 4. 차단기 ────────────────────────────────────────────────────────── */

test('4 차단기 — 집계 입력의 판정이 classify.breakerVerdict 와 같고, 묶음마다 그 단계 행을 전부 읽지 않는다', async () => {
  reset();
  // (가) 같은 입력에서 같은 판정(무작위 — 씨앗 고정)
  let seed = 20261216; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const STATES = ['changed', 'changed', 'changed', 'changed', 'failed', 'check', 'reverted', 'mismatch', 'unreachable', 'excluded', 'skipped', 'sent', 'verify-pending'];
  const REASONS = ['', 'policy-reject', 'verify-reject', 'internal', 'timeout'];
  const cfgs = [undefined, { consecutive: 3, sameReason: 5, minSample: 10, failPct: 30 }, { consecutive: 5, sameReason: 3, minSample: 4, failPct: 50 }, { consecutive: 2, sameReason: 50, minSample: 20, failPct: 10 }, { consecutive: 4, sameReason: 6, minSample: 8, failPct: 40, pendingOk: true }];
  const toAgg = (recent, cfg) => {
    const g = new Map();
    for (const r of recent) { const k = `${r.state}\n${r.reason}`; g.set(k, (g.get(k) || 0) + 1); }
    const counted = recent.filter((r) => !['unreachable', 'excluded', 'skipped', 'sent', 'verify-pending'].includes(r.state));   // v3.141: 결과 모름 · 검증 대기도 성공으로 세지 않는다
    return { groups: [...g].map(([k, n]) => ({ state: k.split('\n')[0], reason: k.split('\n')[1], n })), tail: counted.slice(-((cfg?.consecutive || 3) + R.BREAKER_TAIL_EXTRA)).reverse() };
  };
  let trips = 0; let mixedDark = 0; const whys = new Set();
  for (let i = 0; i < 4000; i++) {
    const cfg = cfgs[i % cfgs.length]; const n = Math.floor(rnd() * 40);
    const bias = rnd();
    const flood = i % 7 === 0 ? 'unreachable' : i % 7 === 1 ? 'sent' : i % 7 === 2 ? 'verify-pending' : i % 7 === 3 ? ['unreachable', 'sent', 'verify-pending'][i % 3] : '';   // 확인하지 못한 서버가 대부분인 실행도 섞는다
    const recent = Array.from({ length: n }, () => ({ state: flood && rnd() < 0.7 ? flood : rnd() < bias * 0.6 ? 'changed' : STATES[Math.floor(rnd() * STATES.length)], reason: REASONS[Math.floor(rnd() * REASONS.length)] }));
    const want = C.breakerVerdict(recent, cfg); const got = R.breakerVerdictAgg(toAgg(recent, cfg), cfg);
    assert.equal(got.trip, want.trip, JSON.stringify({ recent, cfg })); assert.equal(got.why, want.why, JSON.stringify({ recent, cfg }));
    if (want.why === 'unreachable') { assert.deepEqual(got, want); if (want.waiting || want.unknown) mixedDark += 1; }
    if (want.trip) { trips += 1; whys.add(want.why); assert.equal(got.of, want.of); if (want.why !== 'same-reason') assert.equal(got.n, want.n); else assert.ok(got.n >= (cfg?.sameReason || 5)); }
  }
  // tail 에 세지 않는 상태(닿지 못함 등)가 섞여 들어와도 연속 실패를 끊지 않는다(classify 와 같다)
  const mixed = [{ state: 'changed' }, { state: 'failed' }, { state: 'unreachable' }, { state: 'check' }, { state: 'skipped' }, { state: 'failed' }];
  assert.deepEqual(R.breakerVerdictAgg({ groups: [], tail: [...mixed].reverse() }, { consecutive: 3 }), C.breakerVerdict(mixed, { consecutive: 3, sameReason: 99 }));
  assert.ok(mixedDark > 50, `결과 모름 · 검증 대기로 선 차단기 ${mixedDark}`);
  assert.ok(trips > 200); assert.deepEqual([...whys].sort(), ['consecutive', 'rate', 'same-reason', 'unreachable'], '네 가지 사유가 모두 대조됐다');

  // (나) 실제 표에서: 2,000대가 끝난 단계 — 읽는 행은 상태 · 사유 묶음 수와 끝의 몇 건뿐
  const db = await pwDb();
  const since = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  db.run('INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', 'op-brk', 'brk', 'os', 'fleet', 'running', 'wave', 2, '{}', since, since);
  db.tx(() => {
    for (let i = 0; i < 2000; i++) {
      const state = i % 50 === 7 ? 'failed' : i % 97 === 3 ? 'unreachable' : 'changed';
      db.run('INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, wave, state, reason, done_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', 'op-brk', `b:${i}`, i, 'c', 'local', 'bm-linux', 'ssh', i < 1900 ? 2 : 1, state, state === 'failed' ? 'policy-reject' : '', i < 100 ? since - 1000 : since + i);
    }
  });
  const calls = [];
  const spy = { all: (sql, ...a) => { const rows = db.all(sql, ...a); calls.push({ sql, n: rows.length }); return rows; } };
  const inp = R.breakerInput(spy, 'op-brk', 2, since, { consecutive: 3 });
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.n <= 3 + R.BREAKER_TAIL_EXTRA), `읽은 행 수: ${calls.map((c) => c.n)}`);
  assert.ok(calls.every((c) => (c.sql.match(/\b(COUNT|MIN|MAX|SUM|AVG)\(/g) || []).length <= 1), '집계 함수는 한 문장에 하나');
  // 같은 범위(이 단계 · 이번 실행에서 끝난 것 · 끝난 순서)를 행으로 읽어 낸 판정과 같다
  const all = db.all('SELECT state, reason FROM op_targets WHERE op_id = ? AND wave = ? AND done_at IS NOT NULL AND done_at >= ? ORDER BY done_at', 'op-brk', 2, since);
  assert.equal(all.length, 1800, '앞 실행에서 끝난 100대 · 다른 단계 100대는 세지 않는다');
  assert.equal(inp.groups.reduce((n, g) => n + g.n, 0), 1800);
  assert.deepEqual(R.breakerVerdictAgg(inp, {}), C.breakerVerdict(all, {}));
  assert.equal(R.breakerVerdictAgg(inp, {}).why, 'same-reason');
  // 끝에 연속 실패 3대
  db.tx(() => { for (let i = 0; i < 3; i++) db.run("UPDATE op_targets SET state = 'check', reason = 'verify-reject', done_at = ? WHERE op_id = 'op-brk' AND key = ?", since + 5000 + i, `b:${200 + i}`); });
  const v = R.breakerVerdictAgg(R.breakerInput(db, 'op-brk', 2, since, { consecutive: 3, sameReason: 9999 }), { consecutive: 3, sameReason: 9999 });
  assert.deepEqual(v, { trip: true, why: 'consecutive', n: 3 });
  db.run("DELETE FROM op_targets WHERE op_id = 'op-brk'"); db.run("DELETE FROM ops WHERE id = 'op-brk'");
  const rn = src('runner.js');
  assert.match(rn, /const v = breakerVerdictAgg\(breakerInput\(db, op\.id, op\.wave, run\.startedAt, set\.breaker\), \{ \.\.\.set\.breaker, pendingOk: run\.pendingOk === true \}\);/, '실행 묶음마다의 차단기는 집계 입력을 쓴다');
  assert.deepEqual(/const NOT_COUNTED = "\(([^)]+)\)"/.exec(rn)[1].split(',').map((x) => x.replace(/'/g, '')).sort(), [...C.BREAKER_SKIP].sort(), '집계 질의가 빼는 상태 = 판정이 세지 않는 상태');
  assert.equal(/ORDER BY done_at'/.test(rn), false, '끝난 행을 전부 읽는 조회가 남아 있지 않다');
});

test('4 차단기(실행) — 연속 실패가 쌓이면 회차가 멈추고 남은 서버는 보내지 않는다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], batchSize: 2, concurrency: 1 });
  const rows = fleet(12, 'bk');
  const op = await mk('차단기', rows, { pilotCount: 1 }); await ready(op);
  await startW(op.id, { keys: ['x:bk0'] });   // 시험 한 대
  for (let i = 1; i < 12; i++) servers.get(`x:bk${i}`)._policyOnce = 'root';   // 그 뒤 전부 거절
  await startW(op.id);
  const v = await O.opView(op.id);
  assert.equal(v.status, 'paused'); assert.match(v.note, /차단기/);
  const touched = rows.filter((r) => (servers.get(r.key)._changes || 0) > 0).length;
  assert.ok(touched < 12, `차단기가 선 뒤에는 보내지 않는다(보낸 서버 ${touched}대)`);
  await R.closeOp(op.id);
});

/* ── 5. 법인별 단계 요약 ──────────────────────────────────────────────── */

test('5 법인을 골라 시작해 wave(마지막으로 시작한 단계)가 작아져도 opView 의 법인별 단계 요약이 실제 단계를 보인다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [5, 25, 100] });
  const rows = fleet(120, 'sv', { corps: 3 });
  const op = await mk('단계 요약', rows); await ready(op);
  let v = await O.opView(op.id);
  assert.deepEqual(v.stages, { min: -1, max: -1, nextMin: 0, nextMax: 0, mixed: false, piloted: 0 });
  await startW(op.id, { corps: ['sv-vc0'] });   // 시험(0)
  await startW(op.id, { corps: ['sv-vc0'] });   // vc0 5%… 시험 5대가 5%(2대)를 이미 채워 25% 단계(2)
  v = await O.opView(op.id);
  assert.equal(v.wave, 2);
  await startW(op.id, { corps: ['sv-vc1'] });   // vc1 은 5%(1) 부터 — 회차 전역 번호가 2 → 1 로 작아진다
  v = await O.opView(op.id);
  assert.equal(v.wave, 1, 'wave 는 마지막으로 시작한 단계일 뿐이다');
  assert.equal(v.stages.max, 2, '가장 앞선 법인의 단계'); assert.equal(v.stages.min, -1, '아직 넣지 않은 법인이 있다'); assert.equal(v.stages.mixed, true); assert.equal(v.stages.piloted, 5);
  assert.equal(v.stages.nextMin, 1); assert.equal(v.stages.nextMax, 3);
  const by = Object.fromEntries(v.corps.map((c) => [c.corp, c.stage]));
  assert.deepEqual(by['sv-vc0'], { started: 2, next: 3, assigned: 10, denom: 40, left: 30 });
  assert.deepEqual(by['sv-vc1'], { started: 1, next: 2, assigned: 2, denom: 40, left: 38 });
  assert.deepEqual(by['sv-vc2'], { started: -1, next: 1, assigned: 0, denom: 40, left: 40 });
  // 화면 요약의 '다음 단계' 는 실제 시작(previewWave)이 고르는 단계와 같다
  for (const c of ['sv-vc0', 'sv-vc1', 'sv-vc2']) assert.equal((await R.previewWave(op.id, { corps: [c] })).wave, by[c].next, c);
  assert.equal((await R.previewWave(op.id, {})).wave, v.stages.nextMin);
  assert.equal(JSON.stringify(v.stages).includes('fp'), false);
  await R.closeOp(op.id);
  // 더 넣을 서버가 없는 법인은 next 가 null
  const one = O.stageView([{ corp: 'a', wave: 1, state: 'changed', pre_state: 'pending' }, { corp: 'b', wave: -1, state: 'excluded', pre_state: 'pending' }], [100]);
  assert.deepEqual(one.byCorp.get('a'), { started: 1, next: null, assigned: 1, denom: 1, left: 0 }); assert.equal(one.byCorp.has('b'), false);
  assert.deepEqual(one.stages, { min: 1, max: 1, nextMin: null, nextMax: null, mixed: false, piloted: 0 });
});

/* ── 6. 이전 값 봉인 실패의 흔적 ──────────────────────────────────────── */

test('6 이전 값을 봉인하지 못했거나 다른 키로 봉인했으면 결과 · 이력에 흔적이 남는다(값 · 지문 없이) — 본 반영은 막지 않는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwleft-seal-'));
  const pol = (mode) => { for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(dir, f), JSON.stringify({ mode, level: 1 })); };
  const KA = Buffer.alloc(32, 5).toString('base64'); const KB = Buffer.alloc(32, 6).toString('base64');
  pol('encrypted');
  const plan = `
    const L = await import('./src/pwrotate/ledger.js');
    const it = (k) => ({ key: k, account: 'root', value: 'New-Value-123!x', name: k, ip: '10.0.0.1', corp: 'c', kind: 'bm-linux' });
    await L.planValues('op-s', '작전', ['x:s1', 'x:s2', 'x:s3', 'x:s4'].map(it), { by: 'a' });
    for (const k of ['x:s1', 'x:s2', 'x:s3', 'x:s4']) await L.markSent('op-s', k, 'root');
    const ok = await L.commitVerified('op-s', '작전', 'x:s4', 'root', { oldValue: 'Old-Value-0!' });
    console.log(JSON.stringify({ ok }));
  `;
  assert.deepEqual(childRun(dir, plan, { SECRETS_KEY: KA }).ok, { ok: true, prevIssue: '', hasPrevious: true }, '정상 — 흔적 없음');
  const commit = (keys) => `
    const L = await import('./src/pwrotate/ledger.js');
    const out = {};
    out.c = await L.commitVerified('op-s', '작전', '${keys[0]}', 'root', { oldValue: 'Old-Value-1!' });
    out.m = await L.markCheck('op-s', '${keys[1]}', 'root', { oldValue: 'Old-Value-2!' });
    out.h = (await L.ledgerHistory('${keys[0]}', 'root')).map((r) => r.event).reverse();
    out.hm = (await L.ledgerHistory('${keys[1]}', 'root')).map((r) => r.event).reverse();
    out.rows = (await L.listLedger()).rows.filter((r) => r.key === '${keys[0]}' || r.key === '${keys[1]}').map((r) => [r.key, r.phase, r.hasCurrent, r.hasPrevious]);
    out.text = Object.values(L.OLD_ISSUE_TEXT).join(' ');
    console.log(JSON.stringify(out));
  `;
  // (가) 도는 중에 키가 바뀜 — 값은 남기되 다른 키로 봉인됐다는 흔적
  const r1 = childRun(dir, commit(['x:s1', 'x:s2']), { SECRETS_KEY: KB });
  assert.deepEqual(r1.c, { ok: true, prevIssue: 'other-key', hasPrevious: true });
  assert.deepEqual(r1.m, { ok: true, prevIssue: 'other-key', hasCurrent: true, replacedCurrent: false });
  assert.deepEqual(r1.h.slice(-2), ['prev-other-key', 'verified'], '흔적은 본 사건보다 먼저 — 계정의 마지막 이력은 verified 그대로');
  assert.deepEqual(r1.hm.slice(-2), ['prev-other-key', 'check']);
  assert.deepEqual(r1.rows, [['x:s1', 'verified', true, true], ['x:s2', 'check', true, false]]);
  // (나) 저장 방식이 평문으로 바뀜 — 봉인하지 못했다(이전 값 없음)
  pol('plain');
  const r2 = childRun(dir, commit(['x:s3', 'x:s2']), { SECRETS_KEY: KA });
  assert.deepEqual(r2.c, { ok: true, prevIssue: 'seal-failed', hasPrevious: false });
  assert.deepEqual(r2.h.slice(-2), ['prev-seal-failed', 'verified']);
  assert.equal(r2.m.prevIssue, 'seal-failed');
  for (const v of ['Old-Value', 'New-Value']) assert.equal((JSON.stringify(r1) + JSON.stringify(r2)).includes(v), false, '결과 · 문구에 값이 없다');
});

test('6 러너 — 변경 도중 키 확인 값이 맞지 않게 되면 그 서버의 메모에 이전 값 기록 문제가 남는다(상태는 변경됨 그대로)', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], batchSize: 1, concurrency: 1 });
  const rows = fleet(2, 'kc');
  const op = await mk('키 흔적', rows); await ready(op);
  const db = await pwDb();
  const good = db.get("SELECT v FROM meta WHERE k = 'keyCheck'").v;
  // 변경 명령이 나간 직후 키 확인 값이 열리지 않게 만든다(= 원장을 만들 때의 키가 아니다)
  servers.get('x:kc0')._onChange = async () => { db.run("UPDATE meta SET v = ? WHERE k = 'keyCheck'", `${good.slice(0, -6)}AAAAAA`); };
  try {
    await startW(op.id);
    const st = await stateOf(op.id);
    assert.equal(st['x:kc0'].state, 'changed', '서버는 이미 바뀌었다 — 본 반영은 막지 않는다');
    assert.match(st['x:kc0'].detail, /root: 이전 값이 원장을 만들 때와 다른 암호화 키로 기록됐습니다/);
    assert.equal(st['x:kc0'].detail.includes('Old#Pass1'), false);
    assert.deepEqual((await Lg.ledgerHistory('x:kc0', 'root')).map((r) => r.event).reverse().slice(-2), ['prev-other-key', 'verified']);
    assert.equal(st['x:kc1'].state, 'pending', '다음 묶음은 보내지 않는다(변경 묶음마다 키 확인)');
    assert.equal(servers.get('x:kc1')._changes || 0, 0);
  } finally { db.run("UPDATE meta SET v = ? WHERE k = 'keyCheck'", good); }
  await R.closeOp(op.id);
});

/* ── 7. 버린 예정 값 ──────────────────────────────────────────────────── */

test("7 사람이 '미변경' 으로 정리해 버린 예정 값은 이력에 봉인돼 남고, 한 대 · 한 계정 · 한 건으로만 열 수 있다(열람 사실이 남는다)", async () => {
  reset(); setSettings({ twoPerson: false, waves: [100] });
  const rows = fleet(2, 'dp');
  const op = await mk('버린 값', rows); await ready(op);
  const db = await pwDb();
  const planned = (await Lg.plannedValue(op.id, 'x:dp0', 'root')).value;
  assert.ok(planned);
  assert.deepEqual(await Lg.listDropped('x:dp0', 'root'), []);
  assert.deepEqual(await Lg.revealDropped('x:dp0', 'root'), { ok: false, reason: 'empty' });
  // 결과를 모르는 서버로 만든 뒤(변경 보냄) 사람이 '미변경' 으로 정리한다
  await Lg.markSent(op.id, 'x:dp0', 'root');
  db.run("UPDATE op_targets SET state = 'sent', reason = 'internal', wave = 0 WHERE op_id = ? AND key = 'x:dp0'", op.id);
  await R.resolveUnchanged(op.id, 'x:dp0');
  assert.equal((await Lg.listLedger()).rows.find((r) => r.key === 'x:dp0').hasPlan, false, '예정 값은 원장에서 거둬졌다');
  assert.equal((await Lg.revealValue('x:dp0', 'root', 'plan')).ok, false, '기존 열람(예정 값 칸)으로는 볼 수 없다');
  const list = await Lg.listDropped('x:dp0', 'root');
  assert.equal(list.length, 1); assert.equal(list[0].event, 'manual-unchanged'); assert.equal(list[0].opId, op.id); assert.equal('value' in list[0], false, '목록에는 값이 없다');
  const raw = db.get('SELECT value FROM ledger_hist WHERE id = ?', list[0].id).value;
  assert.notEqual(raw, planned); assert.equal((await import('../src/pwrotate/vault.js')).isSealed(raw), true, '이력의 값은 암호문이다');
  const r = await Lg.revealDropped('x:dp0', 'root', { by: 'alice' });
  assert.equal(r.ok, true); assert.equal(r.value, planned, '버린 예정 값 그대로'); assert.equal(r.event, 'manual-unchanged'); assert.equal(r.histId, list[0].id);
  assert.equal((await Lg.revealDropped('x:dp0', 'root', { by: 'alice', histId: list[0].id })).value, planned);
  // 다른 서버 · 계정의 이력 번호로는 열 수 없다 · 버린 값이 아닌 이력(verified 등)도 열 수 없다
  assert.deepEqual(await Lg.revealDropped('x:dp1', 'root', { histId: list[0].id }), { ok: false, reason: 'empty' });
  assert.deepEqual(await Lg.revealDropped('x:dp0', 'root', { histId: 'abc' }), { ok: false, reason: 'empty' });
  assert.deepEqual(await Lg.revealDropped('x:nope', 'root'), { ok: false, reason: 'not-found' });
  await startW(op.id);
  const ver = db.get("SELECT id FROM ledger_hist WHERE key = 'x:dp1' AND event = 'verified' AND value IS NOT NULL");
  assert.ok(ver); assert.deepEqual(await Lg.revealDropped('x:dp1', 'root', { histId: ver.id }), { ok: false, reason: 'empty' });
  // 열람 사실은 이력에 값 없이 남는다
  const hist = await Lg.ledgerHistory('x:dp0', 'root');
  const viewed = hist.filter((h) => h.event === 'viewed-dropped');
  assert.equal(viewed.length, 2); assert.equal(viewed[0].by, 'alice'); assert.equal(viewed[0].hasValue, false);
  assert.deepEqual([...Lg.DROPPED_EVENTS].sort(), ['closed', 'manual-unchanged', 'reverted', 'unchanged']);
  assert.equal(/export async function reveal(All|Many|Batch)/.test(src('ledger.js')), false, '여러 건을 한 번에 여는 함수는 없다');
  await R.closeOp(op.id);
});

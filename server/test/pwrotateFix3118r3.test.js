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
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
const { runTarget } = await import('../src/pwrotate/engine.js');
const { pwDb } = await import('../src/pwrotate/db.js');

/* ── 가짜 서버 · 통로(대상 key → 서버 객체. 두 key 가 같은 객체면 같은 서버의 두 통로다) ── */
const OLD = 'Old#Pass1-admin'; const OLD_ROOT = 'Old#Root1-root';
const servers = new Map();
const mkServer = (o = {}) => ({ root: OLD_ROOT, admin: OLD, _sudo: true, ...o });
const bmRow = (id, ip, o = {}) => ({ key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${id}-bm`, hostName: `${id}-bm`, ip, port: 22, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', ...o });
const mk = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD, OLD_ROOT], accounts: { linuxLogin: ['admin'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
async function ready(op, secrets = {}) { const r = await R.startPrecheck(op.id); await r.done; const p = await R.makePlan(op.id, secrets, { by: 'alice' }); assert.equal(p.ok, true, JSON.stringify(p.failures || p.errors || '')); return p; }
async function startW(id, o = {}) { let w = await R.startWave(id, { by: 'alice', ackAttention: true, ...o }); if (w.needApproval) w = await R.approveWave(id, { by: 'bob' }); await w.done; return w; }
const setSettings = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const db = await pwDb();
const row = (opId, key) => db.get('SELECT state, reason, detail, accounts, pre_state, pre_reason, ref, combo, sent_at FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const phases = (key) => Object.fromEntries(db.all('SELECT account, phase FROM ledger WHERE key = ? ORDER BY account', key).map((r) => [r.account, r.phase]));
const curOf = async (key, account) => { const c = await Lg.currentValue(key, account); return c.ok ? c.value : null; };
const staleOf = (key) => db.all('SELECT account FROM ledger_stale WHERE key = ? ORDER BY account', key).map((r) => r.account);
const DEF = St.loadSettings();
const BASE = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, perAccountTries: DEF.perAccountTries, perTargetTries: DEF.perTargetTries };

const single = (v) => ({ single: { values: { '*': v } } });

const { verifyTarget } = await import('../src/pwrotate/engine.js');
const { stripComments } = await import('./_stripComments.js');
const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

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
      async change(p) { (sv._changeLog ||= []).push(`${t.key}|${p.account}`); sv[p.account] = p.newValue; return { ok: true }; },
      rekey() {}, async close() {} } };
  },
  async validate(t, a, pw) { const sv = servers.get(t.key); auth(sv, t, 'validate', a, sv[a] === pw); return sv && sv[a] === pw ? 'ok' : 'unknown'; },
});
const fakeCh4 = () => ({ ssh: chan4(), guest: chan4() });
const reset4 = () => { X._setChannelsForTest(fakeCh4); E._resetForTest(); R._resetRunnerForTest(); };
const authOf = (sv, key) => (sv._auth || []).filter((x) => x.startsWith(key + '|')).map((x) => x.slice(key.length + 1));
const attAll = (key) => db.all('SELECT account, result, fp FROM attempts WHERE key = ? ORDER BY ts, id', key).map((r) => `${r.account}:${r.result}`);

/* ── 이 파일의 도우미 ── */
const recRejects = (key) => db.all("SELECT account FROM attempts WHERE key = ? AND result = 'reject' AND COALESCE(op_id, '') != 'seed' ORDER BY ts, id", key).map((r) => r.account);

/* ══ ③ 올바른 짝은 예산이 남으면 여전히 '이미 변경됨' ═════════════════════════ */

/* ══ ② T1 · T2 — 짝 값 자리를 만들려고 후보를 덜지 않는다 ═══════════════════════ */

/* ══ T4 — 변경 전 확인도 서버당 상한 안에서만 ═══════════════════════════════ */

/* ══ T5 — 짝 값 확인 판정 불가(failed · twin-unknown)는 차단기의 실패도 성공도 아니다 ══ */

/* ══ T6 — 확인 결과를 먼저 기록한 뒤 시한을 본다 ═════════════════════════════ */

/* ══ T7 — 재검증의 인증 거부도 시도 기록에 ════════════════════════════════ */

test('T7 — 재검증의 거부는 지문과 함께 시도 기록에 남는다(창 안 거부 수 · 거부된 조합 — 검증의 거부 기록과 같은 효과) · 재검증의 통과는 쌓지 않는다 · 낡음 표지의 이력은 재검증 거부', async () => {
  reset4(); await setSettings(BASE);
  const a = bmRow('t7a', '10.45.7.1'); const b = bmRow('t7b', '10.45.7.2');
  const svA = mkServer(); const svB = mkServer(); servers.set(a.key, svA); servers.set(b.key, svB);
  const op = await mk('r3-t7', [a, b]);
  await ready(op); await startW(op.id);
  assert.equal(row(op.id, a.key).state, 'changed'); assert.equal(row(op.id, b.key).state, 'changed');
  const rootFp = await Lg.fingerprint(await curOf(a.key, 'root'));
  svA.root = 'Someone#Else-0007';   // 누군가 a 의 root 를 다른 값으로 바꿨다 — 원장 값은 이제 거부된다
  const n0 = attAll(a.key).length; const nb0 = attAll(b.key).length;
  const v = await R.startVerify(op.id, { re: true }); await v.done;
  assert.equal(row(op.id, a.key).state, 'check'); assert.equal(row(op.id, a.key).reason, 'verify-reject');
  const added = db.all('SELECT account, fp, result, op_id FROM attempts WHERE key = ? ORDER BY ts, id', a.key).slice(n0);
  assert.deepEqual(added.map((x) => `${x.account}:${x.result}`), ['root:reject'], '수정 전: 0행 — 재검증의 거부가 잠금 산수 밖이었다');
  assert.equal(added[0].fp, rootFp); assert.equal(added[0].op_id, op.id);
  const st = await Lg.attemptState(a.key, { windowMs: 3_600_000 });
  assert.equal(st.rejectsByAccount.get('root'), 1); assert.equal(st.rejected.has(`root\n${rootFp}`), true);
  assert.equal(attAll(b.key).length, nb0, '통과한 서버의 재검증은 시도 기록을 늘리지 않는다');
  assert.equal(row(op.id, b.key).state, 'changed'); assert.match(row(op.id, b.key).detail, /재검증 통과/);
  assert.deepEqual(staleOf(a.key), ['root']);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger_stale WHERE key = ? AND account = ?', a.key, 'root').n, 1);
  // 표지가 없던 계정이 재검증에서 거부되면 이력 사건은 '재검증 거부' 다(시도 기록이 먼저 '현재 값 거부' 로 표지를 만들지 않는다)
  svB.admin = 'Someone#Else-0009';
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
  assert.equal(R.VIA_REJECTED_REASON, 'via-rejected'); assert.equal(Object.hasOwn(R, 'VIA_REJECTED_MEMO'), false);
  // 4차 L3: 문구는 사유의 라벨 하나다 — 대상 메모에 같은 글을 또 싣지 않는다(화면에 두 번 보였다) · 덮기 전 사유는 따로 두었다가 풀리면 되돌린다
  assert.equal(String(t.detail || '').includes(C.REASONS['via-rejected']), false, '메모에는 같은 문구가 없다');
  const kept = db.get('SELECT reason_prev FROM op_targets WHERE op_id = ? AND key = ?', op.id, b.key).reason_prev;
  assert.equal(typeof kept, 'string', '덮기 전 사유를 둔다(되돌림 회귀는 pwrotateTwinMemo3118 L3)'); assert.notEqual(kept, 'via-rejected');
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
  assert.equal(db.get('SELECT reason_prev FROM op_targets WHERE op_id = ? AND key = ?', op.id, b.key).reason_prev, null, '풀린 뒤에는 보관한 사유를 비운다');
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

/* ══ 알고 남긴 것(상한 안의 1회) — 숨기지 않고 고정한다 ══════════════════════ */

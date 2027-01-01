// v3.116 — 비밀번호 일괄 변경 점검 수정분의 **반증에서 재현된 결함**(F1~F4)과 이음매(회차 id 연결)의 회귀 시험.
//   가짜 통로로 회차를 실제로 돌린다(서버 접속 없음).
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt116e-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
delete process.env.SSRF_ALLOW_LOOPBACK;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const St = await import('../src/pwrotate/settings.js');
const T = await import('../src/pwrotate/targets.js');
const { pwDb } = await import('../src/pwrotate/db.js');

const OLD = 'Old#Pass1';
const servers = new Map();
const fakeCh = () => ({
  ssh: {
    kind: 'ssh',
    async open(t, account, password) {
      const sv = servers.get(t.key);
      if (!sv) return { login: 'unreachable' };
      if (sv[account] !== password) return { login: 'reject' };
      const su = async (a, pw) => { if (sv._locked === a) { (sv._lockedTries ||= []).push(a); return 'reject'; } return sv[a] === pw ? 'ok' : 'reject'; };   // 잠긴 계정은 맞는 값이어도 거부
      return { login: 'ok', session: { persistent: true, family: 'linux',
        async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: 0, escalation: 'root', accounts: o, uses: {} }; },
        async trySudo() { return 'not-allowed'; }, trySu: su, trySuDropped: su,
        async change(p) { if (sv._locked === p.account) return { ok: false, code: 'account-locked' }; if (sv._policy) return { ok: false, code: 'policy-reject' }; sv[p.account] = p.newValue; return { ok: true }; },
        rekey() {}, async close() {} } };
    },
    async validate(t, a, pw) { const sv = servers.get(t.key); return sv && sv[a] === pw ? 'ok' : 'unknown'; },
  },
});
function fleet(n, prefix, sv = () => ({ root: OLD })) {
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    const key = `x:${prefix}${i}`; const c = `${prefix}-vc`;
    servers.set(key, sv(i));
    rows.push({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${prefix}-${String(i).padStart(5, '0')}`, hostName: `${prefix}-${String(i).padStart(5, '0')}`, ip: `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`, port: 22, vcenterId: c, corp: c, corpName: c, exec: 'local', ad: 'unknown' });
  }
  return rows;
}
const mk = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD], accounts: { linuxLogin: ['root'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
async function ready(op) { const r = await R.startPrecheck(op.id); await r.done; const p = await R.makePlan(op.id, {}, { by: 'alice' }); assert.equal(p.ok, true); return p; }
async function startW(id) { const w = await R.startWave(id, { by: 'alice', ackAttention: true }); await w.done; return w; }
const setSettings = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const reset = () => { X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); };
const opOf = async (id) => { const db = await pwDb(); const o = db.get('SELECT status, phase, note, cfg FROM ops WHERE id = ?', id); return { ...o, cfg: JSON.parse(o.cfg) }; };

test('F1 — reverifyAccounts: 재검증은 "변경됨" 으로 확인한 계정만 본다(건너뜀 · 보냄 · 이름만 있는 항목은 아니다) · 상태가 없는 옛 목록은 전부', () => {
  assert.deepEqual(R.reverifyAccounts(JSON.stringify([{ account: 'root', state: 'changed' }, { account: 'svc', state: 'skipped', reason: 'account-locked' }, { account: 'x', state: 'sent' }, 'bare'])), ['root']);
  assert.deepEqual(R.reverifyAccounts(JSON.stringify(['root', 'svc'])), ['root', 'svc']);
  assert.deepEqual(R.reverifyAccounts('not json'), []);
  // 잠겨 건너뛴 계정은 이름만 남지 않고 건너뜀으로 적힌다(결과에 있는 계정은 결과가 이긴다)
  assert.deepEqual(R.mergeAccounts(JSON.stringify(['root', 'svc']), { accounts: [{ account: 'root', state: 'changed', reason: '' }], sentAccounts: [] }, ['svc', 'root']),
    [{ account: 'root', state: 'changed', reason: '' }, { account: 'svc', state: 'skipped', reason: 'account-locked' }]);
});

test('F1 — 잠겨서 건너뛴 계정에는 주기 재검증이 로그인을 넣지 않고, 서버를 "확인 필요" 로 뒤집지 않는다', async () => {
  reset(); setSettings({ twoPerson: false, reverifyHours: 1 });
  const rows = fleet(1, 'lk', () => ({ root: OLD, svc: OLD }));
  const acc = { linuxLogin: ['root'], extra: ['svc'] };
  const op1 = await mk('F1-1', rows, { accounts: acc }); await ready(op1); await startW(op1.id); await R.closeOp(op1.id);
  const sv = servers.get('x:lk0'); sv._locked = 'svc';
  const op2 = await mk('F1-2', rows, { accounts: acc, candidates: [OLD] }); await ready(op2); await startW(op2.id);
  const db = await pwDb();
  const t2 = db.get('SELECT state, accounts FROM op_targets WHERE op_id = ?', op2.id);
  assert.equal(t2.state, 'changed');
  assert.deepEqual(JSON.parse(t2.accounts).find((a) => (a.account || a) === 'svc'), { account: 'svc', state: 'skipped', reason: 'account-locked' });
  sv._lockedTries = [];
  const v = await R.startVerify(op2.id, { re: true }); await v.done;
  const t3 = db.get('SELECT state, reason FROM op_targets WHERE op_id = ?', op2.id);
  assert.equal(t3.state, 'changed', `재검증 뒤에도 변경됨(${t3.reason})`);
  assert.deepEqual(sv._lockedTries, [], '잠긴 계정에 인증 시도가 나가지 않는다');
  assert.equal(db.all("SELECT account FROM ledger_stale WHERE key = 'x:lk0'").length, 0);
});

test('F2 — 사전 점검이 자기 오류로 멈춘 회차는 원인을 고치고 다시 점검해 통과하면 풀린다(멈춤 · 옛 오류 메모가 남지 않는다)', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], reverifyHours: 0 });
  const op = await mk('F2a', fleet(3, 'pf'), { pilotCount: 3 });
  X._setChannelsForTest(() => { throw new Error('boom'); });
  let p = await R.startPrecheck(op.id); await p.done;
  let o = await opOf(op.id);
  assert.equal(o.status, 'paused'); assert.match(o.note, /실행 중 오류로 멈췄습니다/);
  X._setChannelsForTest(fakeCh);
  p = await R.startPrecheck(op.id, { all: true }); await p.done;
  o = await opOf(op.id);
  assert.equal(o.status, 'idle'); assert.equal(o.note || '', '');
});

test('F2 — 차단기로 멈춘 회차: 사전 점검 뒤에도 멈춤 · 메모가 남고(A5), 재검증 시각이 되면 틱이 재검증한다(멈춘 회차가 재검증에서 빠지지 않는다)', async () => {
  reset(); setSettings({ twoPerson: false, reverifyHours: 1, waves: [100], batchSize: 2, breaker: { consecutive: 2, sameReason: 50, minSample: 200, failPct: 90 } });
  const rows = fleet(6, 'pz', (i) => ({ root: OLD, ...(i === 2 || i === 3 ? { _policy: true } : {}) }));
  const op = await mk('F2b', rows, { pilotCount: 6 }); await ready(op); await startW(op.id);
  let o = await opOf(op.id);
  assert.equal(o.status, 'paused'); const note = o.note; assert.ok(note);
  const p = await R.startPrecheck(op.id, { all: true }); await p.done;
  o = await opOf(op.id);
  assert.equal(o.status, 'paused'); assert.ok(o.note.includes(note.split(' · ')[0]));
  const db = await pwDb();
  db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify({ ...o.cfg, reverifyAt: Date.now() - 1000, reverifiedAt: null }), op.id);
  await R.tick();
  for (let i = 0; i < 200 && !(await opOf(op.id)).cfg.reverifiedAt; i += 1) await new Promise((r) => setTimeout(r, 25));
  o = await opOf(op.id);
  assert.ok(o.cfg.reverifiedAt, '멈춘 회차도 재검증됐다');
  for (let i = 0; i < 200 && R.isRunning(op.id); i += 1) await new Promise((r) => setTimeout(r, 25));
  assert.equal((await opOf(op.id)).status, 'paused', '재검증 뒤에도 멈춤은 그대로');
});

test('F3 — 15자 앞머리가 같은 AD 행의 dNSHostName 이 다른 서버를 가리키면 가입으로 단정하지 않는다(모름) · 같은 서버면 가입', () => {
  const rec = { name: 'appserver-prod-', dns: 'appserver-prod-web01.corp.example.com', dc: 1, laps: 0 };
  const ad = { complete: true, names: new Map([[rec.name, rec]]), dns: new Map([[rec.dns, rec], ['appserver-prod-web01', rec]]) };
  assert.equal(T.adStateOf('appserver-prod-web01', ad).ad, 'joined');
  assert.deepEqual(T.adStateOf('appserver-prod-web02.corp.example.com', ad), { ad: 'unknown', dc: null, laps: null });
  // dNSHostName 을 모르는 행(속성 없음)은 예전처럼 15자 앞머리로 가입(안전 방향)
  const bare = { name: 'appserver-prod-', dns: '', dc: 0, laps: 0 };
  assert.equal(T.adStateOf('appserver-prod-web02', { complete: true, names: new Map([[bare.name, bare]]), dns: new Map() }).ad, 'joined');
});

test('F4 — 새 값 만들기가 묶음 도중 막히면 오류가 "앞 묶음은 남았다" 고 사실대로 말하고(partial), 다시 만들면 남은 서버만 만든다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], reverifyHours: 0 });
  const N = R.PLAN_CHUNK * 2 + 50;
  const op = await mk('F4', fleet(N, 'pp'), { pilotCount: 5 });
  const pre = await R.startPrecheck(op.id); await pre.done;
  const db = await pwDb();
  const lastKey = `x:pp${N - 1}`;
  let injected = false; let on = true;
  const spin = () => { if (!on) return; if (!injected && db.get('SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ?', op.id).n > 0) { injected = true; db.run('INSERT INTO ledger (key, account, plan, plan_op, phase, updated_at) VALUES (?,?,?,?,?,?)', lastKey, 'root', 'x', 'other-op', 'sent', 1); } setImmediate(spin); };
  setImmediate(spin);
  const err = await R.makePlan(op.id, {}, { by: 'alice' }).then(() => null, (e) => e); on = false;
  assert.ok(injected && err, '묶음 사이에 끼어든 다른 회차 때문에 막혔다');
  assert.equal(err.code, 'PW_PLAN_BLOCKED');
  const left = db.get("SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ? AND phase = 'planned'", op.id).n;
  assert.ok(left > 0 && left < N); assert.equal(err.partial, left);
  assert.match(err.message, new RegExp(`${left}개는 남았습니다`)); assert.doesNotMatch(err.message, /기록하지 않았습니다/);
  assert.ok((await opOf(op.id)).cfg.plannedAt, '도중 실패에도 지문 · 단계를 저장한다(남은 서버를 다른 규칙으로 만들지 못하게)');
  db.run("DELETE FROM ledger WHERE key = ? AND plan_op = 'other-op'", lastKey);
  const again = await R.makePlan(op.id, {}, { by: 'alice' });
  assert.equal(again.ok, true); assert.equal(again.values, N - left);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ? AND phase = 'planned'", op.id).n, N);
});

test('이음매 — 러너의 저장 계정 갱신 호출은 전부 회차 id 를 넘긴다(모아 쓰기 실패가 회차별로 세어진다) · 틱은 선점된 회차를 건너뛴다', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/pwrotate/runner.js', import.meta.url), 'utf8'));
  // 부르는 곳은 묶음 끝 하나다(`syncBatch` — 등록부마다 한 번만 쓴다: v3.141). 재검증은 로그인이 통한 것만 다시 저장한다(unsaved.js saveAgain)
  const calls = src.match(/\bsyncStored\w*\([^\n]*/g) || [];
  assert.equal(calls.length, 1); assert.equal((src.match(/await commitAndStore\(op, /g) || []).length, 2);
  assert.match(stripComments(fs.readFileSync(new URL('../src/pwrotate/unsaved.js', import.meta.url), 'utf8')), /await syncStoredMany\([^;]*opId: op\.id, split \}[^;]*\)/); assert.equal((src.match(/U\.saveAgain\(op, /g) || []).length, 1, '이것도 묶음에 한 번이다');
  assert.match(src, /syncStoredMany\(due\.map\(\(\{ row, account, value, was \}\) => \(\{ row, account, value, was \}\)\), /, '바꾸기 전에 통한 값도 함께');
  for (const c of calls) assert.match(c, /\{ opId: op\.id, split: splitOn\(op\) \}/, c);
  assert.match(src, /_runs\.has\(o\.id\) \|\| _claims\.has\(o\.id\)/);
});

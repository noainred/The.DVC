// v3.116 — 비밀번호 일괄 변경 점검(실행 흐름 · 상태 기계 · 동시성) 확정분의 회귀 시험(그룹 A — runner · engine · ops).
//   가짜 통로로 회차를 실제로 돌린다(서버 접속 없음). 항목 번호는 점검 보고의 번호다(A1~A6 · B8 · C1 · D1 · D12 · S1).
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt116a-'));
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
const { verifyTarget } = await import('../src/pwrotate/engine.js');
const { createEsxiChannel } = await import('../src/pwrotate/chEsxi.js');
const { pwDb } = await import('../src/pwrotate/db.js');
(await import('./_pwTargets.js')).stillRegistered(R, pwDb);   // 재검증은 지금 등록된 서버에만 접속한다(73회차)

/* ── 가짜 서버 · 통로 ── */
const OLD = 'Old#Pass1'; const OLD_ROOT = 'Old#Root1';
const servers = new Map();   // key → { <account>: 값, _sudo, _policy, _slowUnknownOn, _probeFail, _openDownOnce, _logins, _changeLog }
const fakeCh = () => ({
  ssh: {
    kind: 'ssh',
    async open(t, account, password) {
      const sv = servers.get(t.key);
      if (!sv || sv._down) return { login: 'unreachable' };
      if (sv._openDownAfterChange && sv._changeLog?.length && sv._openDownAfterChange-- > 0) return { login: 'unreachable' };
      (sv._logins ||= []).push(account);
      if (sv[account] !== password) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true, family: 'linux',
        async probe(accts) { if (sv._probeFail) throw new Error('probe parse'); const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : (sv._sudo ? 'sudo-nopasswd' : 'none'), accounts: o, uses: {} }; },
        async trySudo() { return 'not-allowed'; },
        async trySu(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        async trySuDropped(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        async change(p) {
          (sv._changeLog ||= []).push(p.account);
          if (sv._slowUnknownOn === p.account) { await new Promise((r) => setTimeout(r, 700)); return { ok: false, unknown: true }; }   // 값은 바뀌지 않았다
          if (sv._policy === true || sv._policy === p.account) return { ok: false, code: 'policy-reject' };
          if (sv._delay) await new Promise((r) => setTimeout(r, sv._delay));
          sv[p.account] = p.newValue;
          return { ok: true };
        },
        rekey() {}, async close() {} } };
    },
    async validate(t, a, pw) { const sv = servers.get(t.key); return sv && sv[a] === pw ? 'ok' : 'unknown'; },
  },
});
function fleet(n, prefix, { corps = 1, sv = () => ({ root: OLD }), key = (i) => `x:${prefix}${i}` } = {}) {
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    const k = key(i); const c = `${prefix}-vc${i % corps}`;
    servers.set(k, sv(i));
    rows.push({ key: k, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${prefix}-${String(i).padStart(5, '0')}`, hostName: `${prefix}-${String(i).padStart(5, '0')}`, ip: `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`, port: 22, vcenterId: c, corp: c, corpName: c, exec: 'local', ad: 'unknown' });
  }
  return rows;
}
const mk = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD], accounts: { linuxLogin: ['root'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
async function ready(op) { const r = await R.startPrecheck(op.id); await r.done; const p = await R.makePlan(op.id, {}, { by: 'alice' }); assert.equal(p.ok, true); return p; }
async function startW(id, o = {}) { let w = await R.startWave(id, { by: 'alice', ackAttention: true, ...o }); if (w.needApproval) w = await R.approveWave(id, { by: 'bob' }); await w.done; return w; }
const setSettings = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const reset = () => { X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); };
const db = await pwDb();
const row = (opId, key) => db.get('SELECT state, reason, detail, accounts, pre_state, pre_reason FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const names = (text) => JSON.parse(text || '[]').map((a) => (typeof a === 'string' ? a : a.account));
const rejects = async (p, status, re) => { await assert.rejects(p, (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; }); };

/* ── A1 ── */
test('A1 — mergeAccounts: 결과에 없는 계정을 목록에서 지우지 않는다(보낸 계정은 sent · 그 밖은 그대로)', () => {
  assert.deepEqual(R.mergeAccounts('["root","admin"]', { accounts: [{ account: 'root', state: 'changed', reason: '' }], sentAccounts: ['admin'] }),
    [{ account: 'root', state: 'changed', reason: '' }, { account: 'admin', state: 'sent', reason: '' }]);
  // 다시 돌린 부분 변경 서버: 결과에는 남은 계정만 온다 — 이미 끝난 계정은 그대로 남는다
  assert.deepEqual(names(JSON.stringify(R.mergeAccounts('[{"account":"root","state":"changed"},{"account":"admin","state":"failed","reason":"policy-reject"}]', { accounts: [{ account: 'admin', state: 'changed', reason: '' }], sentAccounts: [] }))), ['root', 'admin']);
  assert.deepEqual(R.mergeAccounts('["root","admin"]', { accounts: [], sentAccounts: [] }), ['root', 'admin'], '결과가 비면 그대로');
  assert.deepEqual(R.mergeAccounts(null, { accounts: [{ account: 'root', state: 'check', reason: 'verify-reject' }] }), [{ account: 'root', state: 'check', reason: 'verify-reject' }]);
  assert.deepEqual(R.mergeAccounts('not json', { accounts: [{ account: ['x'], state: 'changed' }], sentAccounts: [7] }), [], '글자가 아닌 계정 이름은 싣지 않는다');
  // 결과에도 있고 보냄 목록에도 있으면 결과의 상태가 이긴다
  assert.deepEqual(R.mergeAccounts('["root"]', { accounts: [{ account: 'root', state: 'changed', reason: '' }], sentAccounts: ['root'] }), [{ account: 'root', state: 'changed', reason: '' }]);
});

test('A1 — 시한으로 "결과 모름" 이 된 계정이 목록에 남는다: 정리 · 다시 대기 뒤 새 값 만들기가 그 서버를 건너뜀으로 닫지 않는다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], reverifyHours: 0 });
  // 변경 대상 시한(TARGET_MS.change)만 짧게 — 이 시험 동안만 setTimeout 을 바꿔 끼운다(다른 길이의 타이머는 그대로)
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, ms === X.TARGET_MS.change ? 250 : ms, ...a);
  let op;
  try {
    // admin 으로 들어가(sudo) root · admin 을 바꾼다. admin 변경은 시한 뒤에 '결과 모름' 으로 돌아온다(실제로는 바뀌지 않았다)
    const rows = fleet(1, 'aa', { sv: () => ({ root: OLD_ROOT, admin: OLD, _sudo: true, _slowUnknownOn: 'admin' }) });
    op = await mk('A1 계정 목록', rows, { accounts: { linuxLogin: ['admin'] }, pilotCount: 1 }); await ready(op);
    assert.deepEqual(names(row(op.id, 'x:aa0').accounts), ['root', 'admin']);
    await startW(op.id);
  } finally { globalThis.setTimeout = realSetTimeout; }
  let t = row(op.id, 'x:aa0');
  assert.equal(t.state, 'sent');
  assert.deepEqual(names(t.accounts), ['root', 'admin'], '예전에는 확정된 root 만 남았다');
  assert.equal(JSON.parse(t.accounts).find((a) => a.account === 'admin').state, 'sent');
  const v = await R.startVerify(op.id); await v.done;
  t = row(op.id, 'x:aa0'); assert.equal(t.state, 'check'); assert.deepEqual(names(t.accounts), ['root', 'admin']);
  assert.deepEqual(JSON.parse(t.accounts).find((a) => a.account === 'admin'), { account: 'admin', state: 'check', reason: 'verify-reject' }, '검증 결과도 계정 목록에 합친다');
  await R.resolveUnchanged(op.id, 'x:aa0');
  assert.deepEqual(await R.retryTargets(op.id, ['x:aa0']), { reset: 1, held: 0 });
  const p = await R.makePlan(op.id, {}, { by: 'alice' });
  assert.equal(p.skipped, 0, '예전에는 줄어든 목록([root])만 보고 "전부 검증됨" 으로 건너뜀이 됐다'); assert.equal(p.values, 1); assert.equal(p.servers, 1);
  t = row(op.id, 'x:aa0'); assert.equal(t.state, 'pending');
  assert.equal((await Lg.plannedAccounts(op.id, 'x:aa0')).map((r) => r.account).join(), 'admin', '남은 계정에만 새 값');
  assert.equal(servers.get('x:aa0').admin, OLD);
  await R.closeOp(op.id, { cancel: true });
});

test('A1 — 부분 변경 서버를 다시 돌린 뒤에도 끝난 계정이 목록에 남아, 재검증이 그 계정을 본다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], reverifyHours: 24 });
  const rows = fleet(1, 'ab', { sv: () => ({ root: OLD_ROOT, admin: OLD, _sudo: true, _policy: 'admin' }) });
  const op = await mk('A1 다시 돌리기', rows, { accounts: { linuxLogin: ['admin'] }, pilotCount: 1 }); await ready(op);
  const sv = servers.get('x:ab0');
  await startW(op.id);
  assert.equal(row(op.id, 'x:ab0').state, 'failed');
  sv._policy = false;
  await R.retryTargets(op.id, ['x:ab0']); await startW(op.id);
  let t = row(op.id, 'x:ab0');
  assert.equal(t.state, 'changed'); assert.deepEqual(names(t.accounts), ['root', 'admin'], '예전에는 이번에 바꾼 admin 만 남았다');
  assert.ok(JSON.parse(t.accounts).every((a) => a.state === 'changed'));
  sv.root = 'Someone#Changed9';   // 변경 뒤 누군가 root 값을 덮어썼다
  const v = await R.startVerify(op.id, { re: true }); await v.done;
  t = row(op.id, 'x:ab0');
  assert.equal(t.state, 'check', '재검증이 root 를 봐야 잡는다'); assert.equal(t.reason, 'verify-reject');
  await R.closeOp(op.id);
});

/* ── C1 ── */
function esxiSetup() {
  const st = { direct: 0, updates: 0, update: 'ok', login: 'ok', value: null };
  const c = { retrieveObjectProps: async () => [{ props: { 'configManager.accountManager': 'ha-localacctmgr', 'runtime.connectionState': 'connected' } }],
    callRaw: async (xml) => { st.updates += 1; if (st.update === 'boom') throw new Error('unexpected fault'); st.value = /<password>([^<]*)<\/password>/.exec(xml)?.[1] ?? null; } };
  const directLogin = async (_t, _a, pw) => {
    st.direct += 1;
    if (st.login === 'down') throw new Error('connect ECONNREFUSED');
    if (st.login === 'reject' || pw !== st.value) throw Object.assign(new Error('InvalidLogin'), { authFailed: true });
  };
  X._setChannelsForTest(() => ({ esxi: createEsxiChannel({ clientFor: async () => ({ c }), directLogin }) }));
  return st;
}
const esxiRows = (n) => [{ key: `esxi:vc1:host-${n}`, kind: 'esxi', family: 'device', channel: 'esxi', noChannel: '', name: `esx${n}`, hostName: `esx${n}`, ip: `10.1.1.${n}`, port: 0, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', moref: `host-${n}`, ad: 'unknown' }];
const mkEsxi = (name, rows) => O.createOp({ campaign: name, kind: 'esxi', method: 'random', accounts: {}, pilotCount: 5 }, { by: 'alice', _targets: { rows } });

test('C1 — ESXi 검증 단계는 호스트에 직접 로그인해 본 뒤에만 "변경됨" 이다(vCenter 의 "호스트 연결됨" 은 인증이 아니다)', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], reverifyHours: 0 });
  const st = esxiSetup(); st.update = 'boom'; st.login = 'down';   // 호스트는 새 값을 한 번도 받아들이지 않았다 · 직접 로그인은 닿지 않는다
  const rows = esxiRows(10); const key = rows[0].key;
  const op = await mkEsxi('C1 ESXi', rows); await ready(op); await startW(op.id);
  assert.equal(row(op.id, key).state, 'verify-pending');
  st.direct = 0;
  let v = await R.startVerify(op.id); await v.done;
  assert.equal(row(op.id, key).state, 'verify-pending', '예전에는 로그인 한 번 없이 "변경됨" 이 됐다');
  assert.ok(st.direct >= 1, '검증은 호스트 직접 로그인을 시도한다');
  assert.deepEqual(db.all('SELECT phase, plan IS NOT NULL AS p, cur IS NOT NULL AS c FROM ledger WHERE key = ?', key).map((r) => [r.phase, r.p, r.c]), [['check', 1, 0]], '원장을 승격하지 않는다');
  // 표지가 없는 통로로 바꿔 끼워도(통로 쪽 방어가 빠져도) 러너가 ESXi 를 직접 로그인 확인 대상으로 넘기지 않는다 — 열기 성공이 "변경됨" 이 되지 않는다
  let opened = 0; let asked = 0;
  X._setChannelsForTest(() => ({ esxi: { kind: 'esxi', errorKinds: {}, async open() { opened += 1; return { login: 'ok', session: { persistent: true, family: 'device', viaManager: true, async close() {} } }; }, async validate() { asked += 1; return 'unknown'; } } }));
  v = await R.startVerify(op.id); await v.done;
  assert.equal(row(op.id, key).state, 'verify-pending'); assert.equal(opened, 0); assert.ok(asked >= 1);
  const st2 = esxiSetup(); st2.update = 'boom';
  // 직접 로그인이 새 값을 거부하면 확인 필요
  st2.login = 'reject'; v = await R.startVerify(op.id); await v.done;
  assert.equal(row(op.id, key).state, 'check');
  await R.closeOp(op.id, { cancel: true });
});

test('C1 — ESXi: 직접 로그인이 되면 검증됨 · 주기 재검증도 직접 로그인으로 본다(값이 바뀌었으면 확인 필요)', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], reverifyHours: 24 });
  const st = esxiSetup();
  const rows = esxiRows(11); const key = rows[0].key;
  const op = await mkEsxi('C1 ESXi 재검증', rows); await ready(op); await startW(op.id);
  assert.equal(row(op.id, key).state, 'changed'); assert.equal(st.updates, 1);
  st.direct = 0; st.login = 'down';
  let v = await R.startVerify(op.id, { re: true }); await v.done;
  assert.ok(st.direct >= 1, '재검증이 직접 로그인을 시도한다(예전에는 0회 — 연결 상태만 보고 통과)');
  assert.equal(row(op.id, key).state, 'changed'); assert.doesNotMatch(row(op.id, key).detail || '', /재검증 통과/, '닿지 못했으면 통과라고 적지 않는다');
  st.login = 'ok'; st.value = 'Someone#Changed9';   // 호스트의 값이 원장과 달라졌다
  v = await R.startVerify(op.id, { re: true }); await v.done;
  assert.equal(row(op.id, key).state, 'check');
  await R.closeOp(op.id);
});

test('C1 — verifyTarget: 열기가 인증이 아닌 통로(openIsAuth:false)는 direct 로 와도 열기 성공을 로그인 확인으로 쓰지 않는다', async () => {
  let opened = 0; let validated = 0;
  const ch = (flag) => ({ ...(flag === undefined ? {} : { openIsAuth: flag }), async open() { opened += 1; return { login: 'ok', session: { async close() {} } }; }, async validate() { validated += 1; return 'unknown'; } });
  const t = { key: 'k', family: 'device', verify: [{ account: 'root', value: 'v', direct: true }], via: null };
  let r = await verifyTarget(ch(false), t);
  assert.equal(r.state, 'verify-pending'); assert.equal(opened, 0); assert.equal(validated, 1);
  r = await verifyTarget(ch(undefined), t);   // 보통 통로(SSH · iDRAC)는 예전대로 — 열기가 곧 로그인
  assert.equal(r.state, 'changed'); assert.equal(opened, 1);
  assert.equal(createEsxiChannel({ clientFor: async () => ({}), directLogin: async () => {} }).openIsAuth, false);
});

/* ── A2 ── */
test('A2 — 재검증 시각이 된 회차는 뒤에 만든 회차가 50건이어도 재검증된다 · 재검증할 서버가 없는 회차가 뒤 회차를 한 틱 미루지 않는다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], reverifyHours: 24 });
  const due = (id) => { const cfg = JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg); cfg.reverifyAt = Date.now() - 60_000; cfg.reverifiedAt = null; db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify(cfg), id); };
  const cfgOf = (id) => JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg);
  const settle = async () => { for (let i = 0; i < 40 && R.isRunning(target.id); i += 1) await new Promise((r) => setTimeout(r, 25)); };
  // 시각이 됐지만 재검증할 서버가 없는 회차(앞) · 실제로 재검증할 회차 · 그 뒤에 만든 회차 50건
  const empty1 = await mk('A2 빈 회차 1', fleet(1, 'tc')); await R.closeOp(empty1.id); due(empty1.id);
  const target = await mk('A2 오래된 회차', fleet(3, 'ta'), { pilotCount: 3 }); await ready(target); await startW(target.id); await R.closeOp(target.id); due(target.id);
  for (let i = 0; i < 50; i += 1) { const o2 = await mk(`A2 새 회차 ${i}`, fleet(1, `tb${i}x`)); await R.closeOp(o2.id); }
  const empty2 = await mk('A2 빈 회차 2', fleet(1, 'td')); await R.closeOp(empty2.id); due(empty2.id);
  // 형식이 깨진 cfg 행이 있어도 틱이 던지지 않는다
  const broken = await mk('A2 깨진 회차', fleet(1, 'te')); await R.closeOp(broken.id); db.run("UPDATE ops SET cfg = '{not json' WHERE id = ?", broken.id);
  for (const k of ['x:ta0', 'x:ta1', 'x:ta2']) servers.get(k)._logins = [];
  await R.tick(); await settle();
  assert.ok(cfgOf(target.id).reverifiedAt, '틱 한 번에 재검증됐다(예전: 최근 50건 밖이라 영영 안 됨)');
  assert.equal(['x:ta0', 'x:ta1', 'x:ta2'].reduce((n, k) => n + servers.get(k)._logins.length, 0), 3);
  assert.ok(cfgOf(empty1.id).reverifiedAt, '재검증할 서버가 없는 앞 회차는 끝난 것으로 적고 같은 틱에 다음 후보로 넘어간다');
  assert.equal(cfgOf(empty2.id).reverifiedAt ?? null, null, '틱 하나에 실제 시작은 한 회차 — 시작했으면 뒤 후보는 다음 틱에 본다');
  await R.tick(); await settle();
  assert.ok(cfgOf(empty2.id).reverifiedAt);
  assert.equal(db.get('SELECT status FROM ops WHERE id = ?', target.id).status, 'done', '닫힌 회차는 닫힌 채로');
  db.run("UPDATE ops SET cfg = ? WHERE id = ?", JSON.stringify(cfgOf(empty1.id)), broken.id);
});

/* ── A3 · S1 ── */
test('A3 · S1 — 새 값 만들기 · 닫기는 도중에 이벤트 루프를 내주고, 그 사이 같은 회차의 시작 · 닫기는 409 다(값은 서버 단위로 전부 기록)', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], reverifyHours: 0 });
  const N = 1500;
  const rows = fleet(N, 'sc', { corps: 3, sv: () => ({ root: OLD_ROOT, admin: OLD, _sudo: true }) });
  const op = await mk('A3 규모', rows, { accounts: { linuxLogin: ['admin'] }, pilotCount: 5 });
  const pre = await R.startPrecheck(op.id); await pre.done;
  const turns = async (fn) => { let n = 0; let on = true; const spin = () => { if (on) { n += 1; setImmediate(spin); } }; setImmediate(spin); try { return [await fn(), n]; } finally { on = false; } };
  // 새 값 만들기 — 도는 동안 다른 요청이 끼어들 수 있어야 하고(양보), 끼어든 시작 · 닫기 · 또 한 번의 만들기는 거절돼야 한다
  const seen = []; let probing = true;
  const probe = (async () => { await new Promise((r) => setImmediate(r)); while (probing) { for (const f of [() => R.startWave(op.id, { by: 'carol' }), () => R.closeOp(op.id), () => R.makePlan(op.id, {}, { by: 'carol' })]) { try { await f(); seen.push('ok'); } catch (e) { seen.push(e.status); } } await new Promise((r) => setImmediate(r)); } })();
  const [p, planTurns] = await turns(() => R.makePlan(op.id, {}, { by: 'alice' }));
  probing = false; await probe;
  assert.equal(p.ok, true); assert.equal(p.servers, N); assert.equal(p.values, N * 2);
  assert.ok(planTurns >= 2, `새 값 만들기 도중 이벤트 루프가 돌았다(${planTurns}바퀴 — 예전에는 0)`);
  assert.ok(seen.length >= 3 && seen.every((s) => s === 409), `도는 동안 끼어든 요청은 전부 409: ${[...new Set(seen)].join()}`);
  assert.ok(R.PLAN_CHUNK < N * 2, '이 시험은 묶음이 여럿이어야 뜻이 있다');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ? AND phase = 'planned'", op.id).n, N * 2);
  assert.equal(db.all('SELECT key FROM ledger WHERE plan_op = ? GROUP BY key HAVING COUNT(*) != 2', op.id).length, 0, '계정이 반만 기록된 서버가 없다');
  assert.equal((await O.opView(op.id)).phase, 'planned');
  // 닫기 — 예정 값을 거두는 동안 양보하고, 그 사이 시작은 409
  const seen2 = []; probing = true;
  const probe2 = (async () => { await new Promise((r) => setImmediate(r)); while (probing) { try { await R.startWave(op.id, { by: 'carol' }); seen2.push('ok'); } catch (e) { seen2.push(e.status); } await new Promise((r) => setImmediate(r)); } })();
  const [c, closeTurns] = await turns(() => R.closeOp(op.id, { cancel: true }));
  probing = false; await probe2;
  assert.equal(c.ok, true);
  assert.ok(closeTurns >= 2, `닫기 도중 이벤트 루프가 돌았다(${closeTurns}바퀴 — 예전에는 0)`);
  assert.ok(seen2.length >= 1 && seen2.every((s) => s === 409), `닫는 동안의 시작은 409: ${[...new Set(seen2)].join()}`);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ?', op.id).n, 0);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE op_id = ? AND event = 'closed'", op.id).n, N * 2);
  assert.equal((await O.opView(op.id)).status, 'cancelled');
});

test('S1 — 같은 틱에 단계 시작 · 승인 · 검증을 두 번 불러도 한 번만 돈다(둘째는 409 · 서버에는 변경 명령이 한 번)', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], reverifyHours: 0 });
  const rows = fleet(5, 'dd', { sv: () => ({ root: OLD, _delay: 20 }) });
  const op = await mk('S1 동시 시작', rows, { pilotCount: 5 }); await ready(op);
  const rs = await Promise.allSettled([R.startWave(op.id, { by: 'alice' }), R.startWave(op.id, { by: 'carol' })]);
  assert.deepEqual(rs.map((r) => (r.status === 'fulfilled' ? 'started' : r.reason.status)).sort(), [409, 'started']);
  await Promise.all(rs.filter((r) => r.status === 'fulfilled').map((r) => r.value.done));
  for (const r of rows) assert.equal(servers.get(r.key)._changeLog.length, 1, '변경 명령은 서버마다 한 번');
  assert.equal(R.isRunning(op.id), false);
  // 끝난 뒤에는 자리가 풀려 있다(선점이 남지 않는다) — 검증할 서버가 없으니 400 이지 409 가 아니다
  await rejects(R.startVerify(op.id), 400);
  await rejects(R.startWave('op-없는-회차', { by: 'alice' }), 404);
  await rejects(R.startWave('op-없는-회차', { by: 'alice' }), 404, undefined);   // 던진 뒤에도 자리가 풀린다
  // 검증 두 번 · 시작과 같은 틱의 '다시 대기' · '미변경 정리' 도 한쪽만 된다
  db.run("UPDATE op_targets SET state = 'verify-pending' WHERE op_id = ? AND key IN ('x:dd0','x:dd1')", op.id);
  db.run("UPDATE op_targets SET state = 'failed', reason = 'policy-reject' WHERE op_id = ? AND key = 'x:dd2'", op.id);
  db.run("UPDATE op_targets SET state = 'check', reason = 'verify-reject' WHERE op_id = ? AND key = 'x:dd3'", op.id);
  const pair = async (a, b2) => { const r = await Promise.allSettled([a(), b2()]); for (const x of r) if (x.status === 'fulfilled' && x.value?.done) await x.value.done; return r.map((x) => (x.status === 'fulfilled' ? 'ok' : x.reason.status)); };
  assert.deepEqual(await pair(() => R.startVerify(op.id), () => R.retryTargets(op.id, ['x:dd2'])), ['ok', 409], '검증이 먼저 잡았으면 다시 대기는 409');
  assert.equal(row(op.id, 'x:dd2').state, 'failed');
  db.run("UPDATE op_targets SET state = 'verify-pending' WHERE op_id = ? AND key = 'x:dd0'", op.id);
  assert.deepEqual(await pair(() => R.startVerify(op.id), () => R.resolveUnchanged(op.id, 'x:dd3')), ['ok', 409]);
  assert.equal(row(op.id, 'x:dd3').state, 'check');
  db.run("UPDATE op_targets SET state = 'verify-pending' WHERE op_id = ? AND key = 'x:dd0'", op.id);
  assert.deepEqual(await pair(() => R.retryTargets(op.id, ['x:dd2']), () => R.startVerify(op.id)), ['ok', 409], '다시 대기가 먼저 잡았으면 검증은 409');
  assert.deepEqual(await pair(() => R.resolveUnchanged(op.id, 'x:dd3'), () => R.startVerify(op.id)), ['ok', 409]);
  assert.deepEqual((await pair(() => R.startVerify(op.id), () => R.startVerify(op.id))).sort(), [409, 'ok']);
  assert.equal(R.isRunning(op.id), false);
  // 사전 점검 두 번 · 2인 승인 두 번
  setSettings({ twoPerson: true, waves: [100] });
  const rows2 = fleet(60, 'de', { sv: () => ({ root: OLD, _delay: 5 }) });
  const op2 = await mk('S1 승인', rows2, { pilotCount: 5 });
  const ps = await Promise.allSettled([R.startPrecheck(op2.id), R.startPrecheck(op2.id)]);
  assert.deepEqual(ps.map((r) => (r.status === 'fulfilled' ? 'started' : r.reason.status)).sort(), [409, 'started']);
  await ps.find((r) => r.status === 'fulfilled').value.done;
  assert.equal((await R.makePlan(op2.id, {}, { by: 'alice' })).ok, true);
  await startW(op2.id);   // 시험
  const w = await R.startWave(op2.id, { by: 'alice', ackAttention: true }); assert.equal(w.needApproval, true);
  const as = await Promise.allSettled([R.approveWave(op2.id, { by: 'bob' }), R.approveWave(op2.id, { by: 'dave' })]);
  assert.deepEqual(as.map((r) => (r.status === 'fulfilled' ? 'started' : r.reason.status)).sort(), [409, 'started']);
  await as.find((r) => r.status === 'fulfilled').value.done;
  for (const r of rows2) assert.equal(servers.get(r.key)._changeLog.length, 1);
  assert.ok((await O.opView(op2.id)).approval?.approvedBy, '진 쪽의 409 가 이긴 쪽의 승인 표지를 되돌리지 않는다');
  await R.closeOp(op2.id);
  setSettings({ twoPerson: false });
});

/* ── A4 ── */
test('A4 — 사전 점검에서 점검 결과를 못 읽은 서버는 통과가 아니다(닿지 못함 · 내부 오류) · 새 값 응답의 servers 는 값을 만든 서버 수', async () => {
  reset(); setSettings({ twoPerson: false, waves: [5, 25, 100], reverifyHours: 0 });
  const rows = fleet(20, 'pn', { sv: (i) => ({ root: OLD, _probeFail: i >= 10 }) });
  const op = await mk('A4 점검 못 읽음', rows, { pilotCount: 2 });
  const r = await R.startPrecheck(op.id); await r.done;
  assert.deepEqual(db.all('SELECT pre_state, pre_reason, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY pre_state, pre_reason ORDER BY pre_state', op.id).map((x) => [x.pre_state, x.pre_reason, x.n]),
    [['pending', '', 10], ['unreachable', 'internal', 10]], '예전에는 20대 모두 통과(pending)였다');
  db.run("UPDATE op_targets SET accounts = '[]' WHERE op_id = ? AND key = 'x:pn0'", op.id);   // 통과했지만 바꿀 계정이 없는 서버 — 값을 만들지 않으니 서버 수에 세지 않는다
  const p = await R.makePlan(op.id, {}, { by: 'alice' });
  assert.equal(p.values, 9); assert.equal(p.servers, 9, '값을 만든 서버 수(예전에는 훑은 서버 수)');
  const v = await O.opView(op.id);
  assert.equal(v.summary.by.unreachable, 10); assert.equal(v.corps[0].stage.denom, 10, '단계 분모에 들어가지 않는다');
  // 점검이 되살아나면 다시 점검해 통과할 수 있다(기본 사전 점검은 통과하지 못한 서버만 다시 본다)
  for (let i = 10; i < 20; i += 1) servers.get(`x:pn${i}`)._probeFail = false;
  const r2 = await R.startPrecheck(op.id); assert.equal(r2.started, 10); await r2.done;
  assert.equal(db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND pre_state = 'pending'", op.id).n, 20);
  await R.closeOp(op.id, { cancel: true });
});

/* ── A5 · A6 ── */
test('A5 — 차단기로 멈춘 회차에서 사전 점검 · 검증을 돌려도 "멈춤" 과 차단기 메모가 남는다(다음 변경 실행이 시작될 때만 지운다)', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], batchSize: 5, concurrency: 1, reverifyHours: 0 });
  const rows = fleet(30, 'ga'); const op = await mk('A5 차단기 메모', rows, { pilotCount: 5 }); await ready(op);
  await startW(op.id);
  for (let i = 5; i < 10; i += 1) servers.get(`x:ga${i}`)._policy = true;
  servers.get('x:ga4')._openDownAfterChange = 0;
  await startW(op.id);
  let v = await O.opView(op.id); assert.equal(v.status, 'paused'); assert.match(v.note, /차단기/);
  const note = v.note;
  const r = await R.startPrecheck(op.id, { all: true }); await r.done;
  v = await O.opView(op.id); assert.equal(v.status, 'paused', '예전에는 idle 로 풀렸다'); assert.equal(v.note, note, '메모도 그대로(같은 문구를 거듭 붙이지 않는다)');
  await rejects(R.startVerify(op.id), 400);   // 검증할 서버가 없다 — 상태는 그대로
  // 검증이 실제로 도는 경우: '검증 대기' 서버를 하나 만들어 둔다
  db.run("UPDATE op_targets SET state = 'verify-pending' WHERE op_id = ? AND key = 'x:ga0'", op.id);
  const vr = await R.startVerify(op.id); await vr.done;
  v = await O.opView(op.id); assert.equal(v.status, 'paused'); assert.equal(v.note, note);
  // 다음 변경 실행(이어 하기)이 시작되면 지운다
  for (let i = 5; i < 10; i += 1) servers.get(`x:ga${i}`)._policy = false;
  await startW(op.id);
  v = await O.opView(op.id); assert.equal(v.status, 'idle'); assert.equal(v.note, '');
  // 멈춘 적 없는 회차의 메모(허용 시간 밖 안내 같은 것)도 점검 한 번에 지워지지 않는다
  db.run("UPDATE ops SET note = '허용 시간 밖 3대는 넣지 않았습니다' WHERE id = ?", op.id);
  db.run("UPDATE op_targets SET state = 'pending', wave = -1 WHERE op_id = ? AND key = 'x:ga1'", op.id);
  const r3 = await R.startPrecheck(op.id, { all: true }); await r3.done;
  v = await O.opView(op.id); assert.equal(v.status, 'idle'); assert.equal(v.note, '허용 시간 밖 3대는 넣지 않았습니다');
  await R.closeOp(op.id, { cancel: true });
});

test('A6 — 시험 단계가 아닌데 서버를 골라 보내면(keys) 말없이 다른 서버를 넣지 않고 400 이다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [5, 25, 100], batchSize: 10, reverifyHours: 0 });
  const rows = fleet(60, 'gb', { corps: 2 }); const op = await mk('A6 키', rows, { pilotCount: 5 }); await ready(op);
  // 시험 단계에서는 예전대로 고른 서버만
  const pv0 = await R.previewWave(op.id, { keys: ['x:gb7', 'x:gb8'] });
  assert.equal(pv0.wave, 0); assert.deepEqual(pv0.rows.map((r) => r.key), ['x:gb7', 'x:gb8']);
  await startW(op.id, { keys: ['x:gb7', 'x:gb8'] });
  const before = db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND wave >= 0", op.id).n;
  await rejects(R.previewWave(op.id, { keys: ['x:gb40'] }), 400, /시험 단계에서만/);          // 아직 대기인 서버
  await rejects(R.previewWave(op.id, { keys: ['x:gb7'] }), 400, /시험 단계에서만/);           // 이미 바뀐 서버(예전: 다른 서버들이 들어갔다)
  await rejects(R.startWave(op.id, { by: 'alice', keys: ['x:gb40'] }), 400, /시험 단계에서만/);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND wave >= 0", op.id).n, before, '아무것도 단계에 넣지 않았다');
  assert.equal(R.isRunning(op.id), false);
  const pv = await R.previewWave(op.id, {}); assert.ok(pv.wave >= 1 && pv.rows.length > 0, '고르지 않으면 예전대로 다음 단계');
  // 이어 하기(단계에 넣었지만 아직 대기인 서버가 있다)에서도 같다 — 고른 서버를 무시하고 남은 서버를 돌리지 않는다
  db.run("UPDATE op_targets SET wave = 1 WHERE op_id = ? AND key IN ('x:gb20','x:gb21')", op.id);
  assert.equal((await R.previewWave(op.id, {})).resume, true);
  await rejects(R.previewWave(op.id, { keys: ['x:gb20'] }), 400, /시험 단계에서만/);
  await rejects(R.startWave(op.id, { by: 'alice', keys: ['x:gb20'] }), 400, /시험 단계에서만/);
  await R.closeOp(op.id, { cancel: true });
});

/* ── B8 ── */
test('B8 — 뒤늦은 검증(검증 단계)에서도 저장 계정 갱신 결과를 대상 메모에 남긴다', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], reverifyHours: 0, credSync: true });
  const B = await import('../src/bmstor/registry.js');
  assert.equal(B.saveBmServer({ host: '10.9.7.1', username: 'root', password: OLD, mounts: ['/'] }).ok, true);
  assert.equal(B.saveBmServer({ host: '10.9.7.2', username: 'root', addrOnly: true, mounts: ['/'] }).ok, true);
  // 71회차 R71S-1: 회차가 접속한 주소 · 포트 · 통로를 그대로 견준다 — 포트가 22 가 아닌 서버 · WinRM(대상의 포트는 등록부 값이 아니다)도 예전처럼 갱신된다
  assert.equal(B.saveBmServer({ host: '10.9.7.3', port: 2222, username: 'root', password: OLD, mounts: ['/'] }).ok, true); assert.equal(B.saveBmServer({ host: '10.9.7.4', username: 'root', password: OLD, mounts: ['/'] }).ok, true);
  X._setChannelsForTest(() => { const c = fakeCh(); return { ...c, winrm: c.ssh }; });
  const idOf = (h) => B.listBmServersRaw().find((x) => x.host === h).id;
  const keys = [1, 2, 3, 4].map((i) => `bm:${idOf(`10.9.7.${i}`)}`); const port = [22, 22, 2222, 5986]; const channel = ['ssh', 'ssh', 'ssh', 'winrm'];
  // 변경 직후의 새 값 확인(로그인)이 한 번 닿지 않는다 → '변경함 · 검증 대기'
  const rows = fleet(4, 'bm', { key: (i) => keys[i], sv: () => ({ root: OLD, _openDownAfterChange: 1 }) }).map((r, i) => ({ ...r, ip: `10.9.7.${i + 1}`, port: port[i], channel: channel[i] }));
  const op = await mk('B8 뒤늦은 검증', rows, { pilotCount: 4 }); await ready(op); await startW(op.id);
  for (const k of keys) { assert.equal(row(op.id, k).state, 'verify-pending'); assert.doesNotMatch(row(op.id, k).detail || '', /저장 계정 갱신/); }
  const v = await R.startVerify(op.id); await v.done;
  assert.equal(row(op.id, keys[0]).state, 'changed'); assert.equal(row(op.id, keys[1]).state, 'changed');
  assert.match(row(op.id, keys[0]).detail || '', /저장 계정 갱신\(OS 계정\(서버 등록\)\)/, '예전에는 반환값을 버려 메모가 비었다');
  assert.match(row(op.id, keys[1]).detail || '', /저장 계정 갱신 안 함\(/, '건너뛴 사유도 남는다');
  for (const k of keys.slice(2)) assert.match(row(op.id, k).detail || '', /저장 계정 갱신\(OS 계정\(서버 등록\)\)/);
  await R.closeOp(op.id);
});

/* ── D1 · D12 ── */
test('D1 — 범위 칸이 왔는데 형이 틀리거나 일부가 떨어지면 전 대상 회차를 만들지 않고 400 이다(지정 안 함만 전체)', async () => {
  reset();
  const rows = fleet(6, 'sp', { corps: 2 });
  const make = (scope, extra = {}) => O.createOp({ campaign: 'D1 범위', kind: 'os', method: 'random', candidates: [OLD], accounts: { linuxLogin: ['root'] }, ...(scope === undefined ? {} : { scope }), ...extra }, { by: 'alice', _targets: { rows } });
  const before = db.get('SELECT COUNT(*) AS n FROM ops').n;
  const bad = [
    'x:sp0', ['x:sp0'], 7, true,                                   // scope 자체
    { keys: 'x:sp0' }, { keys: { 0: 'x:sp0' } }, { keys: [] }, { keys: ['x:sp0', 7] }, { keys: ['x:sp0', 'no colon'] }, { keys: ['x:sp0', ''] }, { keys: [['x:sp0']] }, { keys: ['x:sp0', `x:${'k'.repeat(300)}`] },
    { vcenterIds: 'sp-vc0' }, { vcenterIds: ['sp-vc0', 3] }, { vcenterIds: ['sp-vc0', ' '] }, { vcenterIds: Array.from({ length: 201 }, (_, i) => `v${i}`) },
    { kinds: 'bm-linux' }, { kinds: ['bm-linux', 'mainframe'] }, { kinds: [null] },
    { ad: 'yes' }, { ad: ['joined'] },
    { folder: '/a' }, { folder: { path: '/a' } }, { folder: { vcenterId: 'sp-vc0', path: 5 } }, { folder: { vcenterId: ['sp-vc0'], path: '/a' } }, { folder: [] }, { folder: { vcenterId: 'sp-vc0', path: 'p'.repeat(1025) } },
  ];
  for (const sc of bad) await rejects(make(sc), 400, undefined);
  await rejects(O.createOp({ campaign: 'D1 범위', kind: 'esxi', method: 'random', scope: { kinds: ['bm-linux'] } }, { by: 'alice', _targets: { rows } }), 400);   // kinds 는 OS 회차에서만
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ops').n, before, '거절된 요청은 회차를 만들지 않는다');
  // 지정 안 함(없음 · null · 화면이 보내는 빈 목록)은 전체, 올바른 지정은 그대로
  for (const sc of [undefined, null, {}, { vcenterIds: [], kinds: [], ad: 'any' }, { keys: null, folder: null, vcenterIds: undefined }]) {
    const op = await make(sc); assert.equal(op.targets, 6); await R.closeOp(op.id, { cancel: true });
  }
  let op = await make({ keys: ['x:sp0', 'x:sp3', 'x:sp0'] }); assert.equal(op.targets, 2); await R.closeOp(op.id, { cancel: true });
  op = await make({ vcenterIds: ['sp-vc1'], kinds: ['bm-linux'], ad: 'any' }); assert.equal(op.targets, 3); await R.closeOp(op.id, { cancel: true });
});

test('D12 — 후보를 말없이 빼지 않는다(256자 초과 · 줄바꿈 · 글자 아님은 400 — 문구에 값 없음) · 글자 칸에 배열 · 객체가 오면 400', async () => {
  reset();
  const rows = fleet(2, 'cd');
  const base = { campaign: 'D12 후보', kind: 'os', method: 'random', candidates: [OLD], accounts: { linuxLogin: ['root'] } };
  const make = (patch) => O.createOp({ ...base, ...patch }, { by: 'alice', _targets: { rows } });
  const long = `Zq#${'L'.repeat(260)}`;
  for (const c of [[OLD, long], [`Zq#line\nbreak`], [OLD, 7], [{ v: OLD }], 'Old#Pass1', { 0: OLD }]) {
    await assert.rejects(make({ candidates: c }), (e) => { assert.equal(e.status, 400); assert.equal(e.message.includes('Zq#'), false, '문구에 후보 값을 싣지 않는다'); assert.equal(e.message.includes(OLD), false); return true; });
  }
  for (const patch of [{ campaign: ['D12 후보'] }, { campaign: { a: 1 } }, { title: ['t'] }, { kind: ['os'] }, { method: ['random'] }, { method: 'single', singleScope: ['corp'] }]) await rejects(make(patch), 400);
  // 빈 칸은 예전대로 건너뛴다 · 정상 요청은 그대로
  const op = await make({ candidates: ['', OLD, null], title: 'ok' });
  assert.equal(op.candidates, 1); assert.equal(op.targets, 2);
  await R.closeOp(op.id, { cancel: true });
});

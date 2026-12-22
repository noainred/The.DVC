// v3.118 — 사용자 결정 구현(그룹 A — 실행): 항목 1 '같은 서버의 두 통로(VM 게스트 통로 + 서버 등록부)' · 항목 3 '새 값이 원장의 현재 값과 같으면 거절'.
//   가짜 통로로 회차를 실제로 돌린다(서버 접속 없음). 한 서버를 두 대상 key 가 함께 가리키게 해(같은 객체) 두 통로를 흉내 낸다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwnext118a-'));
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
const T = await import('../src/pwrotate/targets.js');
const C = await import('../src/pwrotate/classify.js');
const P = await import('../src/pwrotate/policy.js');
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
const { runTarget } = await import('../src/pwrotate/engine.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const { stripComments } = await import('./_stripComments.js');

/* ── 가짜 서버 · 통로(대상 key → 서버 객체. 두 key 가 같은 객체면 같은 서버의 두 통로다) ── */
const OLD = 'Old#Pass1-admin'; const OLD_ROOT = 'Old#Root1-root';
const servers = new Map();
const chan = () => ({
  async open(t, account, password) {
    const sv = servers.get(t.key);
    if (!sv || sv._down) return { login: 'unreachable' };
    (sv._twinSeen ||= []).push(`${t.key}|${t.twin ? Object.keys(t.twin.values).sort().join(',') : '-'}`);
    (sv._logins ||= []).push(`${t.key}|${account}|${sv[account] === password ? 'ok' : 'reject'}`);
    if (sv[account] !== password) return { login: 'reject' };
    // 같은 서버에 **서로 다른 대상(통로)** 이 동시에 들어와 있는 수(한 대상이 자기 새 값을 확인하려고 한 번 더 여는 것은 세지 않는다)
    const live = (sv._liveKeys ||= new Map()); live.set(t.key, (live.get(t.key) || 0) + 1); sv._maxLive = Math.max(sv._maxLive || 0, live.size);
    let open = true;
    return { login: 'ok', session: { persistent: true, family: 'linux',
      async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : (sv._sudo ? 'sudo-nopasswd' : 'none'), accounts: o, uses: {} }; },
      async trySudo() { return 'not-allowed'; },
      async trySu(a, pw) { (sv._su ||= []).push(`${t.key}|${a}|${sv[a] === pw ? 'ok' : 'reject'}`); return sv[a] === pw ? 'ok' : 'reject'; },
      async trySuDropped(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
      // 실제 SSH · Linux 게스트 통로와 같이: 거부를 분명히 말하는 확인(비밀번호를 명시한 su) — 짝 값의 변경 전 확인은 이 칸이 있을 때만 나간다(v3.118 2차)
      async confirmStrict(a, pw, o) { return o?.root ? this.trySuDropped(a, pw) : this.trySu(a, pw); },
      async change(p) {
        (sv._changeLog ||= []).push(`${t.key}|${p.account}`);
        if (sv._policy) return { ok: false, code: 'policy-reject' };
        if (sv._delay) await new Promise((r) => setTimeout(r, sv._delay));
        sv[p.account] = p.newValue;
        return { ok: true };
      },
      rekey() {}, async close() { if (open) { open = false; const n = live.get(t.key) - 1; if (n > 0) live.set(t.key, n); else live.delete(t.key); } } } };
  },
  async validate(t, a, pw) { const sv = servers.get(t.key); return sv && sv[a] === pw ? 'ok' : 'unknown'; },
});
const fakeCh = () => ({ ssh: chan(), guest: chan() });
const mkServer = (o = {}) => ({ root: OLD_ROOT, admin: OLD, _sudo: true, ...o });
const vmRow = (id, ip, o = {}) => ({ key: `vm:vc1:${id}`, kind: 'vm-linux', family: 'linux', channel: 'guest', noChannel: '', name: `${id}-vm`, hostName: `${id}-vm`, ip, port: 0, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', moref: 'vm-1', ...o });
const bmRow = (id, ip, o = {}) => ({ key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${id}-bm`, hostName: `${id}-bm`, ip, port: 22, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', ...o });
/** 같은 서버의 두 통로(VM + 등록부) — 두 key 가 같은 서버 객체를 가리킨다. `split` 이면 주소만 같은 **다른 서버**(잘못 이어진 짝). */
function pair(id, ip, { split = false, sv = {}, o = {} } = {}) {
  const a = vmRow(id, ip, o); const b = bmRow(id, ip, o);
  const s1 = mkServer(sv); servers.set(a.key, s1); servers.set(b.key, split ? mkServer(sv) : s1);
  return { a, b, sv: s1, svB: servers.get(b.key) };
}
/** 대상 행에는 대상 목록(`composeTargets`)처럼 `twin` 을 싣는다 — `ops.createOp` 가 그 칸을 회차의 ref 에 굳힌다(v3.118 수정 Y10: 칸은 항상 있다 · 짝이 없으면 null). */
const withTwin = (rows) => { const tw = T.twinIndex(rows); return rows.map((r) => (Object.hasOwn(r, 'twin') ? r : { ...r, twin: tw.get(r.key) || null })); };
const mk = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD, OLD_ROOT], accounts: { linuxLogin: ['admin'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows: withTwin(rows) } });
async function ready(op, secrets = {}) { const r = await R.startPrecheck(op.id); await r.done; const p = await R.makePlan(op.id, secrets, { by: 'alice' }); assert.equal(p.ok, true, JSON.stringify(p.failures || p.errors || '')); return p; }
async function startW(id, o = {}) { let w = await R.startWave(id, { by: 'alice', ackAttention: true, ...o }); if (w.needApproval) w = await R.approveWave(id, { by: 'bob' }); await w.done; return w; }
const setSettings = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const reset = () => { X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); };
const db = await pwDb();
const row = (opId, key) => db.get('SELECT state, reason, detail, accounts, pre_state, pre_reason, ref FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const led = (key, account) => db.get('SELECT cur, prev, plan, plan_op, phase, campaign FROM ledger WHERE key = ? AND account = ?', key, account);
const curOf = async (key, account) => { const c = await Lg.currentValue(key, account); return c.ok ? c.value : null; };
const rejectsOf = (key) => db.all("SELECT account FROM attempts WHERE key = ? AND result = 'reject' ORDER BY ts, rowid", key).map((r) => r.account);
const histOf = (key, account, opId) => db.all('SELECT event, value IS NOT NULL AS hv FROM ledger_hist WHERE key = ? AND account = ? AND op_id = ? ORDER BY ts, id', key, account, opId).map((r) => `${r.event}${r.hv ? '+' : ''}`);
/** 다른 회차에 있는 짝 — 전체 대상 목록에서 판정된 `twin` 이 이 회차의 ref 에 굳은 모습을 만든다(이 시험의 대상 행은 그 회차의 것뿐이라 짝이 목록에 없다). null = 짝 없음. */
function linkRef(opId, key, twin) {
  const ref = JSON.parse(row(opId, key).ref);
  db.run('UPDATE op_targets SET ref = ? WHERE op_id = ? AND key = ?', JSON.stringify({ ...ref, twin }), opId, key);
}
const DEF = St.loadSettings();
const BASE = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, perAccountTries: DEF.perAccountTries, perTargetTries: DEF.perTargetTries };

/* ── 짝 판정(순수) ── */
test('짝 판정 — 실행 위치 · 종류 · 주소가 같은 VM 하나 + 등록부 하나만 짝이다(이름만 같음 · 셋 이상 · 법인 어긋남 · 다른 실행 위치는 아니다)', () => {
  const vm = { key: 'vm:1', channel: 'guest', exec: 'local', family: 'linux', ip: '10.0.0.5', corp: 'vc1', name: 'db01' };
  const bm = { key: 'bm:1', channel: 'ssh', exec: 'local', family: 'linux', ip: '10.0.0.5', corp: 'vc1', name: 'db01-phys' };
  const tw = T.twinIndex([vm, bm]);
  assert.deepEqual(tw.get('vm:1'), { key: 'bm:1', name: 'db01-phys' }); assert.deepEqual(tw.get('bm:1'), { key: 'vm:1', name: 'db01' });
  assert.equal(T.sameServerKey(vm), T.sameServerKey({ ...bm, ip: '010.000.0.5' }), '주소는 정규화해 견준다');
  const none = (rows, why) => assert.equal(T.twinIndex(rows).size, 0, why);
  none([vm, { ...bm, ip: '10.0.0.6', name: 'db01' }], '이름만 같은 것은 짝이 아니다');
  none([vm, { ...bm, ip: 'db01' }, { ...vm, key: 'vm:2', ip: '' }], '주소가 이름 꼴 · 빈 주소');
  none([vm, { ...bm, exec: 'edge:ag1' }], '실행 위치가 다르면 같은 주소여도 다른 서버(사설 대역 겹침)');
  none([vm, { ...bm, family: 'windows', channel: 'winrm' }], '종류가 다르다');
  none([vm, { ...bm, corp: 'vc2' }], '법인이 양쪽에 다 있고 다르다');
  none([vm, bm, { ...bm, key: 'x:9' }], '셋 이상 — 어느 것이 그 서버인지 모른다');
  none([vm, { ...vm, key: 'vm:2' }], 'VM 끼리');
  none([bm, { ...bm, key: 'x:9' }], '등록부끼리');
  none([vm, { ...bm, channel: 'none' }], '통로 없는 대상');
  assert.equal(T.twinIndex([vm, { ...bm, corp: '' }]).size, 2, '한쪽 법인이 비어 있으면 주소로 잇는다');
  // 셋 이상이어도 같은 서버 열쇠는 같다(실행기가 동시에 돌리지 않는 데 쓴다)
  assert.equal(T.sameServerKey(bm), T.sameServerKey({ ...bm, key: 'x:9', port: 2222 }));
  assert.equal(T.sameServerKey({ ...vm, channel: 'idrac' }), ''); assert.equal(T.sameServerKey({ ...vm, family: 'device' }), '');
});

test('대상 목록 — 행마다 twin: { key, name } | null 을 싣는다(중복 등록으로 통로가 없는 행은 짝이 아니다)', () => {
  const rows = T.composeTargets({ kind: 'os',
    vms: [{ id: 'vc1:vm-101', vcenterId: 'vc1', name: 'web01', guestOS: 'Rocky Linux 9', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', ipAddress: '10.1.1.10' },
      { id: 'vc1:vm-102', vcenterId: 'vc1', name: 'web02', guestOS: 'Rocky Linux 9', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', ipAddress: '10.1.1.11' }],
    vcenters: [{ id: 'vc1', name: 'VC1' }], execMap: new Map([['vc1', { where: 'local' }]]),
    bm: [{ id: 'b1', name: 'web01-ssh', host: '10.1.1.10', port: 22, vcenterId: 'vc1' }], extra: [{ id: 'e1', kind: 'bm-linux', name: 'web01-again', host: '10.1.1.10', port: 22, corp: 'vc1' }] });
  const by = new Map(rows.map((r) => [r.key, r]));
  assert.deepEqual(by.get('vm:vc1:vm-101').twin, { key: 'bm:b1', name: 'web01-ssh' });
  assert.deepEqual(by.get('bm:b1').twin, { key: 'vm:vc1:vm-101', name: 'web01' });
  assert.equal(by.get('vm:vc1:vm-102').twin, null);
  assert.equal(by.get('x:e1').noChannel, 'duplicate-address'); assert.equal(by.get('x:e1').twin, null);
  for (const r of rows) assert.ok('twin' in r, '필드는 항상 있다(없으면 null)');
});

test('문구 — 새 사유 twin-changed(REASONS) · same-as-current(ISSUE_TEXT)가 서버에 있고 백틱 · ** 가 없다', () => {
  assert.match(C.REASONS['twin-changed'], /다른 통로에서 이미 변경됨/);
  assert.equal(P.ISSUE_TEXT['same-as-current'], '원장의 현재 값과 같습니다 — 바뀌지 않습니다. 패턴 방식이면 비밀 문구를, 단일 값이면 값을 바꾸세요');
  for (const s of [C.REASONS['twin-changed'], P.ISSUE_TEXT['same-as-current']]) assert.equal(/`|\*\*/.test(s), false);
});

/* ── 항목 1: 같은 회차의 짝 ── */
test('같은 회차의 짝 — 둘 다 돌되 동시에 돌지 않고, 뒤쪽은 짝 값으로 확인해 다시 바꾸지 않는다(메모 · 원장 · 이력)', async () => {
  reset(); setSettings(BASE);
  const { a, b, sv } = pair('s1', '10.9.1.1', { sv: { _delay: 40 } });
  const lone = bmRow('s1-lone', '10.9.1.99'); servers.set(lone.key, mkServer());
  const op = await mk('N1 같은 회차', [a, b, lone]); await ready(op);
  const planB = { root: (await Lg.plannedValue(op.id, b.key, 'root')).value, admin: (await Lg.plannedValue(op.id, b.key, 'admin')).value };
  await startW(op.id);
  assert.equal(sv._maxLive, 1, '같은 서버에 두 통로가 동시에 들어가지 않았다');
  assert.deepEqual(sv._changeLog, [`${a.key}|root`, `${a.key}|admin`], '변경 명령은 앞쪽 통로에서만 — 뒤쪽은 다시 바꾸지 않았다');
  const ta = row(op.id, a.key); const tb = row(op.id, b.key);
  assert.equal(ta.state, 'changed'); assert.equal(ta.reason, '');
  assert.equal(tb.state, 'changed'); assert.equal(tb.reason, 'twin-changed');
  assert.match(tb.detail, /다른 통로\(s1-vm\)에서 이미 변경됨\(root, admin\)/);
  assert.deepEqual(JSON.parse(tb.accounts), [{ account: 'root', state: 'changed', reason: 'twin-changed' }, { account: 'admin', state: 'changed', reason: 'twin-changed' }]);
  assert.deepEqual(rejectsOf(b.key), ['admin'], 'v3.118 3차(의도 변경): 사전 점검에서 맞은 옛 후보를 먼저 넣는다 — 거부 1회 뒤 짝 값으로 들어갔다(root 확인은 거부 없음)');
  for (const acct of ['root', 'admin']) {
    const va = await curOf(a.key, acct);
    assert.equal(sv[acct], va, '서버의 값 = 앞쪽이 바꾼 값');
    assert.equal(await curOf(b.key, acct), va, '뒤쪽 원장의 현재 값도 그 값');
    assert.notEqual(va, planB[acct]);
    const l = led(b.key, acct);
    assert.equal(l.phase, 'verified'); assert.equal(l.plan, null); assert.equal(l.plan_op, null); assert.equal(l.campaign, 'N1 같은 회차');
    // 자기 예정 값은 버리되 이력에 값으로 남고(이 서버에 넣지 않은 값), 마지막 이력은 이 회차의 값 있는 verified 다
    assert.deepEqual(histOf(b.key, acct, op.id), ['planned', 'unchanged+', 'verified+']);
    const d = await Lg.revealDropped(b.key, acct, { by: 'alice' });
    assert.equal(d.ok, true); assert.equal(d.value, planB[acct], '버린 예정 값은 이력에서 열 수 있다');
  }
  // 이음매(공통 값 갱신 · 같은 작전 건너뛰기): 짝으로 닫힌 대상도 '이 작전에서 검증됨' 질의에 잡힌다
  const done = db.all("SELECT key, account FROM ledger WHERE campaign = ? AND phase = 'verified' AND plan IS NULL", 'N1 같은 회차').map((r) => `${r.key}|${r.account}`);
  for (const k of [`${b.key}|root`, `${b.key}|admin`, `${a.key}|root`, `${a.key}|admin`]) assert.ok(done.includes(k), k);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'verified' AND value IS NOT NULL", b.key, op.id).n, 2);
  assert.equal(row(op.id, lone.key).state, 'changed'); assert.equal(row(op.id, lone.key).reason, '', '짝이 없는 서버는 예전 그대로');
  // 재검증: 뒤쪽도 원장의 현재 값(짝 값)으로 통과한다
  const v = await R.startVerify(op.id, { re: true }); await v.done;
  assert.equal(row(op.id, b.key).state, 'changed'); assert.match(row(op.id, b.key).detail, /재검증 통과/);
  await R.closeOp(op.id);
  // 같은 작전의 다음 회차: 두 통로 모두 끝난 서버로 건너뛴다
  const op2 = await mk('N1 같은 회차', [a, b]);
  assert.equal(row(op2.id, a.key).state, 'skipped'); assert.equal(row(op2.id, b.key).state, 'skipped');
  await R.closeOp(op2.id, { cancel: true });
});

test('짝 값이 맞지 않으면(주소만 같은 다른 서버) 예전대로 자기 예정 값으로 바꾼다 — 3차: 옛 후보로 들어가면 짝 값을 넣지 않는다(거부 0회 · 메모는 확인하지 않고 바꿈)', async () => {
  reset(); setSettings(BASE);
  const { a, b, sv, svB } = pair('s2', '10.9.2.1', { split: true });
  const op = await mk('N2 어긋난 짝', [a, b]); await ready(op);
  const planB = { root: (await Lg.plannedValue(op.id, b.key, 'root')).value, admin: (await Lg.plannedValue(op.id, b.key, 'admin')).value };
  svB._logins = [];
  await startW(op.id);
  const tb = row(op.id, b.key);
  assert.equal(tb.state, 'changed'); assert.equal(tb.reason, '');
  assert.match(tb.detail, /다른 통로\(s2-vm\)의 값을 확인하지 않고 이 통로에서 바꿈\(root, admin\)/);
  assert.equal(/이미 변경됨/.test(tb.detail), false);
  assert.deepEqual(rejectsOf(b.key), [], 'v3.118 3차(의도 변경): 잘못 이어진 짝의 값은 한 번도 넣지 않는다 — 옛 후보로 들어갔으므로 짝 값이 이 서버의 값이 아님을 안다');
  assert.equal(svB._logins[0], `${b.key}|admin|ok`, '사전 점검에서 맞은 후보를 먼저 넣었다');
  assert.equal(svB.root, planB.root); assert.equal(svB.admin, planB.admin);
  assert.equal(await curOf(b.key, 'admin'), planB.admin, '자기 예정 값이 현재 값으로 올랐다');
  assert.deepEqual(histOf(b.key, 'admin', op.id), ['planned', 'sent', 'verified+']);
  assert.equal(await curOf(a.key, 'admin'), sv.admin, '앞쪽 서버 · 원장은 그대로');
  await R.closeOp(op.id);
});

test('시도 예산 — 3차(의도 변경): 짝 값 자리를 만들려고 옛 후보를 덜지 않는다(계정당 상한 1 · 잘못 이어진 짝 — 짝이 없을 때와 같이 바뀐다)', async () => {
  reset(); setSettings({ ...BASE, perAccountTries: 1 });
  const { a, b, svB } = pair('s3', '10.9.3.1', { split: true });
  const op = await mk('N3 예산', [a, b]); await ready(op);
  svB._logins = [];
  await startW(op.id);
  assert.equal(row(op.id, a.key).state, 'changed');
  assert.deepEqual(svB._logins.filter((x) => x.endsWith('|reject')), [], '수정 전: 짝 값이 맞는 조합을 밀어내 거부 1회 + 불일치(시도 상한)로 끝났다');
  assert.equal(row(op.id, b.key).state, 'changed'); assert.equal(row(op.id, b.key).reason, '');
  assert.notEqual(svB.admin, OLD, '예전대로 바뀌었다'); assert.deepEqual(rejectsOf(b.key), []);
  await R.closeOp(op.id);
});

test('한 번 거부된 짝 값은 다시 넣지 않는다(다시 대기로 돌린 서버) — 3차: 짝이 로그인 계정의 값을 갖지 않아 반증할 수 없는 경우의 확인 거부 1회', async () => {
  reset(); setSettings(BASE);
  const { a, b, svB } = pair('s3b', '10.9.3.2', { split: true });
  // 앞 회차(같은 작전): 앞 통로는 root 만 바꾼다 — 짝이 가진 값은 root 뿐이라, 뒤 통로가 옛 후보로 들어가도 '짝 값이 이 서버의 것이 아니다' 를 알 수 없다(확인이 나간다)
  const op1 = await mk('N3b 거부 기억', [a], { accounts: { linuxLogin: ['admin'], loginSelf: false } }); await ready(op1); await startW(op1.id); await R.closeOp(op1.id);
  const op = await mk('N3b 거부 기억', [b]); linkRef(op.id, b.key, { key: a.key, name: a.name }); await ready(op);
  svB._policy = true;   // 뒤쪽 서버는 새 값을 거절한다(바뀌지 않음이 분명 — 다시 대기로 돌릴 수 있다)
  await startW(op.id);
  assert.equal(row(op.id, b.key).state, 'failed'); assert.equal(row(op.id, b.key).reason, 'policy-reject');
  assert.deepEqual(rejectsOf(b.key), ['su:root'], 'root 의 짝 값 확인 거부 1회(서버당 · 계정당 남은 자리 안)');
  svB._policy = false; svB._logins = []; svB._su = [];
  await R.retryTargets(op.id, [b.key]); await startW(op.id);
  assert.equal(row(op.id, b.key).state, 'changed');
  assert.equal(svB._logins[0], `${b.key}|admin|ok`);
  assert.equal(svB._su.some((x) => x.endsWith('|reject')), false, '거부된 root 짝 값은 다시 넣지 않았다');
  assert.deepEqual(rejectsOf(b.key), ['su:root'], '거부가 늘지 않았다');
  await R.closeOp(op.id);
});

test('일부만 겹칠 때 — 짝이 검증한 계정만 다시 바꾸지 않고 남은 계정은 이 통로에서 바꾼다(root 는 su 로 확인)', async () => {
  reset(); setSettings(BASE);
  const { a, b, sv } = pair('s4', '10.9.4.1');
  // 앞 회차(같은 작전): VM 통로로 root 만 바꾼다
  const op1 = await mk('N4 일부', [a], { accounts: { linuxLogin: ['admin'], loginSelf: false } }); await ready(op1); await startW(op1.id);
  assert.equal(row(op1.id, a.key).state, 'changed'); assert.equal(sv.admin, OLD);
  const rootA = await curOf(a.key, 'root'); assert.equal(sv.root, rootA);
  await R.closeOp(op1.id);
  // 다음 회차: 등록부 통로로 root · admin — root 는 이미 바뀌었다
  const op2 = await mk('N4 일부', [b]); linkRef(op2.id, b.key, { key: a.key, name: a.name }); await ready(op2);
  sv._changeLog = []; sv._su = [];
  await startW(op2.id);
  const tb = row(op2.id, b.key);
  assert.equal(tb.state, 'changed');
  assert.deepEqual(sv._changeLog, [`${b.key}|admin`], 'root 는 다시 바꾸지 않았다');
  assert.deepEqual(sv._su.filter((x) => x.includes('|root|')), [`${b.key}|root|ok`], '변경 전에 짝의 root 값을 su 로 확인');
  assert.equal(sv.root, rootA); assert.equal(await curOf(b.key, 'root'), rootA);
  assert.equal(await curOf(b.key, 'admin'), sv.admin); assert.notEqual(sv.admin, OLD);
  assert.deepEqual(JSON.parse(tb.accounts).map((x) => `${x.account}:${x.reason}`), ['root:twin-changed', 'admin:']);
  assert.match(tb.detail, /다른 통로\(s4-vm\)에서 이미 변경됨\(root\)/);
  assert.deepEqual(rejectsOf(b.key), []);
  await R.closeOp(op2.id);
});

test('이 대상의 원장에 이미 이 작전의 검증 값이 있는 계정에는 짝 값을 붙이지 않는다(자기 원장이 더 새 사실 — 값을 필요 이상 싣지 않는다)', async () => {
  reset(); setSettings(BASE);
  const { a, b, svB } = pair('s4b', '10.9.4.2', { split: true });
  const op1 = await mk('N4b 자기 원장', [a]); await ready(op1); await startW(op1.id); await R.closeOp(op1.id);
  // 등록부 쪽은 짝을 모르는 채로 root 만 자기 값으로 바꿨다(같은 작전)
  const op2 = await mk('N4b 자기 원장', [b], { accounts: { linuxLogin: ['admin'], loginSelf: false } }); linkRef(op2.id, b.key, null); await ready(op2); await startW(op2.id); await R.closeOp(op2.id);
  assert.equal(row(op2.id, b.key).state, 'changed'); assert.equal(await curOf(b.key, 'root'), svB.root);
  // 다음 회차(짝을 안다): root 는 자기 원장에 이 작전의 값이 있다 — 짝 값은 admin 만 붙는다
  const op3 = await mk('N4b 자기 원장', [b]); linkRef(op3.id, b.key, { key: a.key, name: a.name });
  svB._twinSeen = [];
  const pre = await R.startPrecheck(op3.id); await pre.done;
  assert.deepEqual([...new Set(svB._twinSeen)], [`${b.key}|admin`]);
  await R.closeOp(op3.id, { cancel: true });
});

/* ── 다른 회차끼리 ── */
test('다른 회차의 짝(ref.twin) — 사전 점검: 옛 후보 뒤에 남은 자리가 있으면 짝 값으로 들어가고(3차), 변경은 그 값 하나로 들어가 다시 바꾸지 않는다 · 그 다음 회차는 건너뛴다', async () => {
  reset(); setSettings(BASE);
  const { a, b, sv } = pair('s5', '10.9.5.1');
  const op1 = await mk('N5 다른 회차', [a]); await ready(op1); await startW(op1.id); await R.closeOp(op1.id);
  const va = await curOf(a.key, 'admin');
  // v3.118 3차(의도 변경): 짝 값은 옛 후보 **뒤**에, 계정당 · 서버당 남은 자리가 있을 때만 붙는다 — 후보가 하나면(계정당 상한 2) 거부 1회 뒤에 짝 값이 들어간다.
  //   후보가 계정당 상한을 다 채우는 회차에서는 붙지 않는다(짝이 없던 때와 같이 '불일치' — 아래 대조).
  const op2 = await mk('N5 다른 회차', [b], { candidates: [OLD] }); linkRef(op2.id, b.key, { key: a.key, name: a.name });
  const pre = await R.startPrecheck(op2.id); await pre.done;
  assert.equal(row(op2.id, b.key).pre_state, 'pending', '옛 후보로는 들어갈 수 없는 서버다 — 짝 값으로 통과');
  assert.deepEqual(rejectsOf(b.key), ['admin'], '옛 후보 1회 거부 뒤 짝 값');
  const p = await R.makePlan(op2.id, {}, { by: 'alice' }); assert.equal(p.ok, true); assert.equal(p.values, 2);
  sv._changeLog = [];
  await startW(op2.id);
  assert.equal(row(op2.id, b.key).state, 'changed'); assert.equal(row(op2.id, b.key).reason, 'twin-changed');
  assert.deepEqual(sv._changeLog, []); assert.equal(sv.admin, va); assert.equal(await curOf(b.key, 'admin'), va);
  assert.deepEqual(rejectsOf(b.key), ['admin'], '변경 실행은 거부를 더하지 않는다 — 사전 점검이 들어간 값(짝 값) 하나만 후보다');
  await R.closeOp(op2.id);
  const op3 = await mk('N5 다른 회차', [b]);
  assert.equal(row(op3.id, b.key).state, 'skipped');
  await R.closeOp(op3.id, { cancel: true });
  // 다른 작전의 값은 '방금 바꾼 값' 이 아니다 — 짝 값으로 쓰지 않는다
  assert.deepEqual(await Lg.twinValues('N5 딴 작전', a.key), []);
  assert.deepEqual((await Lg.twinValues('N5 다른 회차', a.key)).map((x) => x.account).sort(), ['admin', 'root']);
});

test('다른 회차가 같은 서버를 동시에 돌려도 한 번에 하나만 들어간다(서버 잠금은 회차를 가리지 않는다 · 셋 이상이어도)', async () => {
  reset(); setSettings(BASE);
  // 주소가 같은 대상 셋(VM + 포트만 다른 등록 둘) — 짝은 아니지만 같은 서버로 보고 순서를 지킨다
  const a = vmRow('s6', '10.9.6.1'); const b = bmRow('s6', '10.9.6.1'); const c = bmRow('s6-p2', '10.9.6.1', { port: 2222 });
  const sv = mkServer({ _delay: 60 }); for (const r of [a, b, c]) servers.set(r.key, sv);
  assert.equal(T.twinIndex([a, b, c]).size, 0);
  const op1 = await mk('N6 회차 하나', [a], { accounts: { linuxLogin: ['admin'], root: false } }); await ready(op1);
  const op2 = await mk('N6 회차 둘', [b, c], { accounts: { linuxLogin: ['admin'], root: false } }); await ready(op2);
  const w1 = await R.startWave(op1.id, { by: 'alice' }); const w2 = await R.startWave(op2.id, { by: 'alice' });
  await Promise.all([w1.done, w2.done]);
  assert.equal(sv._maxLive, 1, '세 대상이 한 번에 하나씩 들어갔다');
  assert.ok(sv._logins.length >= 3);
  // 값은 넘겨 쓰지 않는다(짝이 아니다 — 작전도 다르다): 먼저 들어간 하나만 바꾸고 나머지는 옛 후보가 맞지 않는다
  const states = [row(op1.id, a.key).state, row(op2.id, b.key).state, row(op2.id, c.key).state].sort();
  assert.deepEqual(states, ['changed', 'mismatch', 'mismatch']);
  await R.closeOp(op1.id); await R.closeOp(op2.id);
});

/* ── 엔진 · 정제 · 엣지 ── */
test('엔진 — 짝 값은 tries 와 따로 온다(옛 엣지는 받지 못해 예전 그대로) · 짝 값 확인은 보냄 표시(onSent)를 부르지 않는다', async () => {
  const key = 'x:eng1'; const sv = mkServer({ root: 'Twin#Root-1', admin: 'Twin#Admin-1' }); servers.set(key, sv);
  const t = { key, channel: 'ssh', family: 'linux', tries: [{ account: 'admin', fp: 'fpOldAdmin0', value: OLD }], rootTries: [], want: { root: true, login: true, extra: [] }, plan: { root: 'New#Root-9', admin: 'New#Admin-9' }, opts: {} };
  // 짝 값 없이(옛 엣지가 받는 입력과 같다): 옛 후보가 거부된다 — 짝 값으로 들어가 다시 바꾸는 일이 없다
  const sent0 = []; const r0 = await runTarget(chan(), t, 'change', { onSent: (x) => { sent0.push(x); } });
  assert.equal(r0.state, 'mismatch'); assert.deepEqual(sent0, []); assert.equal(sv.root, 'Twin#Root-1');
  const twin = { values: { root: 'Twin#Root-1', admin: 'Twin#Admin-1' }, fps: { root: 'fpTwinRoot00', admin: 'fpTwinAdmin0' }, login: ['admin'], check: ['root', 'admin'], left: { target: 3, accounts: { admin: 2, 'su:root': 2, svc: 2, ops: 2, localadm: 2 } } };
  const sent = []; const r = await runTarget(chan(), { ...t, twin }, 'change', { onSent: (x) => { sent.push(x); } });
  assert.equal(r.state, 'changed'); assert.equal(r.reason, 'twin-changed'); assert.deepEqual(sent, [], '보낸 것이 없다');
  assert.deepEqual(r.accounts, [{ account: 'root', state: 'changed', reason: 'twin-changed', oldFp: null }, { account: 'admin', state: 'changed', reason: 'twin-changed', oldFp: null }]);
  // v3.118 2차: 변경 전 확인(su)의 맞음도 로그인 후보와 똑같이 지문과 함께 시도 기록에 남는다
  //   3차: 옛 후보를 먼저 넣는다(거부 1회) — 짝 값은 그 뒤
  assert.deepEqual(r.attempts, [{ account: 'admin', fp: 'fpOldAdmin0', result: 'reject' }, { account: 'admin', fp: 'fpTwinAdmin0', result: 'ok' }, { account: 'su:root', fp: 'fpTwinRoot00', result: 'ok' }]);
  assert.equal('twinMiss' in r, false);
  assert.equal(JSON.stringify(r).includes('Twin#'), false, '결과에 값이 없다');
  // check 목록에 없는 계정은 확인하지 않고(예산) 예전대로 바꾼다 · root 짝 값이 틀리면 거부 1회를 남기고 바꾼다
  sv.root = 'Other#Root-2';
  const r2 = await runTarget(chan(), { ...t, twin }, 'change', {});
  assert.equal(r2.state, 'changed'); assert.deepEqual(r2.twinMiss, ['root']);
  assert.deepEqual(r2.accounts.map((x) => `${x.account}:${x.reason}`), ['root:', 'admin:twin-changed']);
  assert.deepEqual(r2.attempts.filter((x) => x.result === 'reject'), [{ account: 'admin', fp: 'fpOldAdmin0', result: 'reject' }, { account: 'su:root', fp: 'fpTwinRoot00', result: 'reject' }]);
  assert.equal(sv.root, 'New#Root-9');
  // 로그인에서 거부된 짝 값은 같은 실행의 변경 전 확인에서 다시 넣지 않는다(같은 값 · 같은 계정에 거부 두 번 금지)
  const k2 = 'x:eng2'; const sv2 = mkServer({ ops: 'Ops#Old-0001' }); servers.set(k2, sv2);
  //   3차: 짝 값의 로그인은 옛 후보 뒤다 — 옛 후보가 없는 입력에서 짝 값 둘(ops 거부 → admin 맞음)을 차례로 넣는다
  const r4 = await runTarget(chan(), { key: k2, channel: 'ssh', family: 'linux', tries: [], rootTries: [], want: { root: false, login: false, extra: ['ops'] }, plan: { ops: 'New#Ops-0009' }, opts: {},
    twin: { values: { ops: 'Twin#Ops-1', admin: OLD }, fps: { ops: 'fpTwinOps000', admin: 'fpTwinAdmin1' }, login: ['ops', 'admin'], check: ['ops'], left: { target: 3, accounts: { admin: 2, 'su:root': 2, svc: 2, ops: 2, localadm: 2 } } } }, 'change', {});
  assert.equal(r4.state, 'changed'); assert.deepEqual(r4.twinMiss, ['ops']);
  assert.deepEqual(r4.attempts.filter((x) => x.account === 'ops'), [{ account: 'ops', fp: 'fpTwinOps000', result: 'reject' }], '거부는 한 번');
  assert.equal((sv2._su || []).some((x) => x.includes('|ops|reject')), false);
  // 사전 점검: 짝 값으로 들어가고 아무것도 바꾸지 않는다
  const before = JSON.stringify([sv.root, sv.admin]);
  const r3 = await runTarget(chan(), { ...t, tries: [], twin: { ...twin, values: { admin: 'Twin#Admin-1' }, check: [] } }, 'precheck', {});
  assert.equal(r3.state, 'pending'); assert.equal(r3.survey.fp, 'fpTwinAdmin0'); assert.equal(JSON.stringify([sv.root, sv.admin]), before);
});

test('정제 — twin-changed 사유와 twinMiss(계정 이름만)는 지나가고, 모르는 필드 · 형식이 아닌 이름은 버린다', () => {
  const clean = sanitizeResults('change', [{ key: 'k1', state: 'changed', reason: 'twin-changed', accounts: [{ account: 'root', state: 'changed', reason: 'twin-changed', value: 'secret' }], twinMiss: ['admin', ['x'], 'bad name', 7], twin: { values: { root: 'secret' } }, attempts: [] }], ['k1']).get('k1');
  assert.equal(clean.reason, 'twin-changed'); assert.deepEqual(clean.accounts, [{ account: 'root', state: 'changed', reason: 'twin-changed', oldFp: null }]);
  assert.deepEqual(clean.twinMiss, ['admin']); assert.equal('twin' in clean, false); assert.equal(JSON.stringify(clean).includes('secret'), false);
  assert.deepEqual(sanitizeResults('change', [{ key: 'k1', state: 'changed' }], ['k1']).get('k1').twinMiss, []);
});

test('엣지 위임 — 짝 값은 묶음 비밀에만 실리고(공개 인자 · tries 에는 없다), 엣지 회신의 twin-changed 는 짝 값을 준 계정일 때만 믿는다', async () => {
  reset(); setSettings(BASE);
  const o = { exec: 'edge:ag-tw' };
  const { a, b, sv } = pair('s7', '10.9.7.1', { o });
  const lie = bmRow('s7-lie', '10.9.7.77', o); servers.set(lie.key, mkServer());
  const seen = [];
  // 엣지 흉내: 묶음을 가져가 같은 엔진으로 돌리고 회신한다(agent/pwrotateWorker.js 가 twin 을 넘기는 배선을 여기서 흉내 낸다). 거짓 엣지: 짝이 없는 대상을 twin-changed 로 닫아 회신
  const pump = setInterval(async () => {
    for (const job of E.takeEdgeJobs('ag-tw')) {
      const sec = job.secretArgs?.targets || {};
      seen.push({ kind: job.kind, args: JSON.stringify(job.args), sec });
      const targets = job.args.targets.map((t) => ({ ...t, ...sec[t.key] }));
      let results = await X.runBatch({ mode: job.kind, targets }, { concurrency: job.concurrency });
      if (job.kind === 'change') results = results.map((r) => (r.key === lie.key ? { key: r.key, state: 'changed', reason: 'twin-changed', accounts: [{ account: 'root', state: 'changed', reason: 'twin-changed' }], attempts: [] } : r));
      E.completeEdgeJob(job.id, 'ag-tw', { ok: true, results });
    }
  }, 15);
  let op;
  try {
    op = await mk('N7 엣지', [a, b, lie]); await ready(op);
    await startW(op.id);
  } finally { clearInterval(pump); }
  assert.equal(row(op.id, a.key).state, 'changed');
  const tb = row(op.id, b.key);
  assert.equal(tb.state, 'changed'); assert.equal(tb.reason, 'twin-changed'); assert.match(tb.detail, /다른 통로\(s7-vm\)에서 이미 변경됨/);
  assert.equal(sv._maxLive, 1);
  const va = await curOf(a.key, 'admin'); assert.equal(await curOf(b.key, 'admin'), va); assert.equal(sv.admin, va);
  assert.equal(led(b.key, 'admin').plan, null); assert.equal(led(b.key, 'admin').phase, 'verified');
  // 짝 값이 실린 묶음: 비밀에만 · 공개 인자와 tries 에는 없다
  const withTwin = seen.filter((s) => s.kind === 'change' && s.sec[b.key]?.twin);
  assert.equal(withTwin.length, 1);
  const tw = withTwin[0].sec[b.key].twin;
  assert.deepEqual(Object.keys(tw).sort(), ['check', 'fps', 'left', 'login', 'values']);   // left = 남은 자리(수만 — 값 없음 · 3차)
  assert.deepEqual(Object.keys(tw.left).sort(), ['accounts', 'target']); assert.ok(Object.values(tw.left.accounts).every((n) => Number.isInteger(n)) && Number.isInteger(tw.left.target)); assert.equal(tw.values.admin, va);
  assert.equal(withTwin[0].args.includes(va), false, '공개 인자에 값이 없다');
  assert.equal(withTwin[0].sec[b.key].tries.some((x) => x.value === va), false, '짝 값은 tries 에 섞이지 않는다(옛 엣지가 그 값으로 들어가 다시 바꾸지 않게)');
  // 거짓 회신: 짝 값을 준 적 없는 대상의 twin-changed 는 믿지 않는다 — 확인 필요 · 예정 값은 그대로
  const tl = row(op.id, lie.key);
  assert.equal(tl.state, 'check'); assert.match(tl.detail, /보내지 않은 짝 값으로 닫힌 회신/);
  assert.equal(led(lie.key, 'root').phase, 'check'); assert.ok(led(lie.key, 'root').plan, '예정 값을 올리지도 버리지도 않는다');
  assert.equal(led(lie.key, 'root').cur, null);
  await R.closeOp(op.id);
});

test('원장 — 짝의 값이 그 사이 달라졌으면(지문 · 작전 · 거부 표지) 이 대상의 현재 값으로 적지 않는다', async () => {
  const A = 'vm:vc1:adopt-a'; const B = 'bm:adopt-b';
  await Lg.planValues('op-ad1', 'N8 채택', [{ key: A, account: 'root', value: 'Value#A-0001' }, { key: B, account: 'root', value: 'Value#B-0001' }]);
  await Lg.commitVerified('op-ad1', 'N8 채택', A, 'root', {});
  const fp = await Lg.fingerprint('Value#A-0001');
  assert.deepEqual(await Lg.adoptTwin('op-ad1', 'N8 채택', B, 'root', { twinKey: A, fp: await Lg.fingerprint('Value#X') }), { ok: false, reason: 'twin-moved' });
  assert.deepEqual(await Lg.adoptTwin('op-ad1', 'N8 다른 작전', B, 'root', { twinKey: A, fp }), { ok: false, reason: 'twin-missing' });
  assert.deepEqual(await Lg.adoptTwin('op-other', 'N8 채택', B, 'root', { twinKey: A, fp }), { ok: false, reason: 'plan-missing' });
  assert.deepEqual(await Lg.adoptTwin('op-ad1', 'N8 채택', B, 'root', { twinKey: A, fp: '' }), { ok: false, reason: 'twin-moved' });
  await Lg.markStale('op-ad1', A, 'root');
  assert.deepEqual(await Lg.adoptTwin('op-ad1', 'N8 채택', B, 'root', { twinKey: A, fp }), { ok: false, reason: 'twin-missing' });
  assert.deepEqual(await Lg.twinValues('N8 채택', A), [], '거부 표지가 있는 값은 짝 값으로 쓰지 않는다');
  assert.equal((await Lg.plannedValue('op-ad1', B, 'root')).value, 'Value#B-0001', '실패하면 예정 값은 그대로');
  await Lg.clearStale(A, 'root');
  assert.deepEqual(await Lg.adoptTwin('op-ad1', 'N8 채택', B, 'root', { twinKey: A, fp }), { ok: true, hasPrevious: false });
  assert.equal(await curOf(B, 'root'), 'Value#A-0001');
});

/* ── 항목 3 ── */
const S1 = 'Zx9#Single-Value-2026a'; const S2 = 'Qw7#Single-Value-2026b';
const single = (v) => ({ single: { values: { '*': v } } });
const mkSingle = (name, rows) => mk(name, rows, { method: 'single', singleScope: 'all', accounts: { linuxLogin: ['root'] }, candidates: [OLD_ROOT] });

test('새 값이 원장의 현재 값과 같으면 거절한다 — 아무 값도 기록하지 않고(same-as-old 와 같은 응답 모양), 값을 바꾸면 통과한다', async () => {
  reset(); setSettings(BASE);
  const rows = [bmRow('p1', '10.9.8.1'), bmRow('p2', '10.9.8.2'), bmRow('p3', '10.9.8.3')];
  for (const r of rows) servers.set(r.key, mkServer());
  const op1 = await mkSingle('N9 첫 작전', rows.slice(0, 2)); const p1 = await ready(op1, single(S1));
  assert.equal(p1.uncompared, 0); assert.equal(p1.values, 2);
  await startW(op1.id); await R.closeOp(op1.id);
  assert.equal(await curOf(rows[0].key, 'root'), S1);
  // 다른 작전 · 같은 단일 값: 앞의 두 대는 현재 값과 같다(세 번째는 원장에 값이 없다)
  const op2 = await mkSingle('N9 둘째 작전', rows); const pre = await R.startPrecheck(op2.id); await pre.done;
  const bad = await R.makePlan(op2.id, single(S1), { by: 'alice' });
  assert.equal(bad.ok, false); assert.deepEqual(bad.errors, []); assert.equal(bad.failureCount, 2); assert.equal(bad.uncompared, 0);
  assert.deepEqual(bad.failures.map((f) => f.key).sort(), [rows[0].key, rows[1].key]);
  assert.deepEqual(bad.failures[0].issues, [P.ISSUE_TEXT['same-as-current']]);
  assert.deepEqual(Object.keys(bad.failures[0]).sort(), ['account', 'corp', 'issues', 'key', 'name']);
  assert.equal(JSON.stringify(bad).includes(S1), false, '응답에 값이 없다');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ?', op2.id).n, 0, '세 번째 서버의 값도 기록하지 않았다');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE op_id = ? AND event = 'planned'", op2.id).n, 0);
  assert.equal((await O.opRow(op2.id)).phase, 'prechecked');
  const good = await R.makePlan(op2.id, single(S2), { by: 'alice' });
  assert.equal(good.ok, true); assert.equal(good.values, 3); assert.equal(good.uncompared, 0);
  await R.closeOp(op2.id, { cancel: true });
});

test('현재 값을 못 여는 칸은 견주지 못한 수(uncompared)로 알리고 통과한다 · 짝 값을 현재 값으로 적은 대상도 같은 규칙이다 · 조회는 한 문장', async () => {
  reset(); setSettings(BASE);
  const { a, b } = pair('p5', '10.9.8.5');
  const lone = bmRow('p6', '10.9.8.6'); servers.set(lone.key, mkServer());
  const op1 = await mkSingle('N10 첫 작전', [a, b, lone]); await ready(op1, single(S1)); await startW(op1.id); await R.closeOp(op1.id);
  assert.equal(row(op1.id, b.key).reason, 'twin-changed'); assert.equal(await curOf(b.key, 'root'), S1);
  db.run("UPDATE ledger SET cur = 'not-a-sealed-value' WHERE key = ? AND account = 'root'", lone.key);   // 다른 키로 봉인된 칸 흉내
  servers.get(lone.key).root = OLD_ROOT;
  const calls = []; const realAll = db.all.bind(db);
  let bad; let ok;
  const op3 = await mkSingle('N10 셋째 작전', [a, b, lone]);
  // 사전 점검은 원장의 현재 값(S1)으로 들어간다 — 못 여는 칸의 서버는 옛 후보로
  const pre3 = await R.startPrecheck(op3.id); await pre3.done;
  db.all = (sql, ...args) => { calls.push(sql); return realAll(sql, ...args); };
  try { bad = await R.makePlan(op3.id, single(S1), { by: 'alice' }); ok = await R.makePlan(op3.id, single(S2), { by: 'alice' }); } finally { db.all = realAll; }
  assert.equal(bad.ok, false); assert.equal(bad.failureCount, 2); assert.equal(bad.uncompared, 1);
  assert.deepEqual(bad.failures.map((f) => f.key).sort(), [b.key, a.key].sort(), '짝 값을 적은 대상도 그 값이 현재 값이다');
  assert.equal(ok.ok, true); assert.equal(ok.uncompared, 1, '못 여는 칸은 같다고도 다르다고도 하지 않는다');
  assert.equal(calls.filter((s) => /FROM ledger l JOIN op_targets ot/.test(s)).length, 2, '현재 값 조회는 새 값 만들기 한 번에 한 문장(대상 수만큼이 아니다)');
  await R.closeOp(op3.id, { cancel: true });
});

/* ── 소스 모양 ── */
test('소스 — 짝 판정은 targets.js 하나 · 러너의 서버 잠금은 잡은 채로 기다리지 않는다 · 엔진은 짝 값을 tries 에 섞지 않는다', () => {
  const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src', 'pwrotate');
  const rd = (f) => stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
  const runner = rd('runner.js'); const engine = rd('engine.js'); const ledger = rd('ledger.js');
  assert.match(runner, /import \{ sameServerKey, twinIndex \} from '\.\/targets\.js'/);
  assert.match(runner, /finally \{ lock\.release\(\); \}/);
  assert.match(runner, /if \(!lock\.take\.length\) \{ await waitServers\(lock\.later\); continue; \}/);
  assert.match(runner, /secret = \{ targets: Object\.fromEntries\([^\n]*twin: input\.twin/);
  assert.equal(/pub = send\.map\([^\n]*twin/.test(runner), false, '공개 인자에 짝 값을 싣지 않는다');
  assert.match(engine, /const tries = \[\.\.\.baseTries, \.\.\.twinTries\]/, 'v3.118 3차: 짝 값은 사전 점검에서 맞은 후보 뒤');
  const adopt = ledger.slice(ledger.indexOf('export async function adoptTwin'), ledger.indexOf('export async function sameAsCurrent'));
  assert.match(adopt, /phase = 'verified', campaign = \?/); assert.match(adopt, /'verified', tw\.cur/); assert.match(adopt, /DELETE FROM ledger_stale/);
});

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
/** 대상 행에는 대상 목록(`composeTargets`)처럼 `twin` 을 싣는다 — `ops.createOp` 가 그 칸을 회차의 ref 에 굳힌다(v3.118 수정 Y10: 칸은 항상 있다 · 짝이 없으면 null). */
const withTwin = (rows) => { const tw = T.twinIndex(rows); return rows.map((r) => (Object.hasOwn(r, 'twin') ? r : { ...r, twin: tw.get(r.key) || null })); };
const mk = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD, OLD_ROOT], accounts: { linuxLogin: ['admin'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows: withTwin(rows) } });
async function ready(op, secrets = {}) { const r = await R.startPrecheck(op.id); await r.done; const p = await R.makePlan(op.id, secrets, { by: 'alice' }); assert.equal(p.ok, true, JSON.stringify(p.failures || p.errors || '')); return p; }
async function startW(id, o = {}) { let w = await R.startWave(id, { by: 'alice', ackAttention: true, ...o }); if (w.needApproval) w = await R.approveWave(id, { by: 'bob', digest: w.digest }); await w.done; return w; }
const setSettings = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const reset = () => { X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); };
const db = await pwDb();
const row = (opId, key) => db.get('SELECT state, reason, detail, accounts, pre_state, pre_reason, ref FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const curOf = async (key, account) => { const c = await Lg.currentValue(key, account); return c.ok ? c.value : null; };
const DEF = St.loadSettings();
const BASE = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, perAccountTries: DEF.perAccountTries, perTargetTries: DEF.perTargetTries };

/* ── 짝 판정(순수) ── */
test('짝 판정 — 종류 · 주소가 같고 법인(모르면 실행 위치)이 같은 VM 하나 + 등록부 하나만 짝이다(이름만 같음 · 셋 이상 · 법인 어긋남은 아니다)', () => {
  const vm = { key: 'vm:1', channel: 'guest', exec: 'local', family: 'linux', ip: '10.0.0.5', corp: 'vc1', name: 'db01' };
  const bm = { key: 'bm:1', channel: 'ssh', exec: 'local', family: 'linux', ip: '10.0.0.5', corp: 'vc1', name: 'db01-phys' };
  const tw = T.twinIndex([vm, bm]);
  assert.deepEqual(tw.get('vm:1'), { key: 'bm:1', name: 'db01-phys', hostName: '' }); assert.deepEqual(tw.get('bm:1'), { key: 'vm:1', name: 'db01', hostName: '' });
  const meets = (a, b) => { const k = new Set(T.serverLockKeys(a)); return T.serverLockKeys(b).some((x) => k.has(x)); };   // 실행기가 함께 잠그는가(v3.141 — 예전 `sameServerKey` 는 실행 위치를 글자 그대로 봤다)
  assert.equal(meets({ ...bm, ip: 'DB01.corp.example.' }, { ...bm, ip: 'db01.corp.example' }), true, '주소는 정규화해 견준다'); assert.equal(meets(vm, { ...bm, ip: ' 10.0.0.5. ' }), true, '앞뒤 빈칸 · 끝 점도 같은 주소다');
  assert.equal(meets(vm, { ...bm, ip: '010.000.0.5' }), false, '0 을 채운 칸은 걷지 않는다 — 접속하는 쪽은 8진수로 읽어 다른 서버로 간다(v3.141 반증 E-2 · 그런 줄은 대상이 되지 않는다)');
  const none = (rows, why) => assert.equal(T.twinIndex(rows).size, 0, why);
  none([vm, { ...bm, ip: '10.0.0.6', name: 'db01' }], '이름만 같은 것은 짝이 아니다');
  none([vm, { ...bm, ip: 'db01' }, { ...vm, key: 'vm:2', ip: '' }], '주소가 이름 꼴 · 빈 주소');
  assert.equal(T.twinIndex([vm, { ...bm, exec: 'edge:ag1' }]).size, 2, '같은 법인이면 실행 위치가 갈려도 짝이다(v3.141 반증 D-1 — 법인 엣지의 VM 줄과 중앙이 SSH 로 붙는 등록부 줄이 한 서버를 두 번 바꿨다)');
  none([vm, { ...bm, exec: 'edge:ag1', corp: '' }], '법인을 모르고 실행 위치도 다르면 같은 주소여도 다른 서버일 수 있다(사설 대역 겹침)');
  none([vm, { ...bm, family: 'windows', channel: 'winrm' }], '종류가 다르다');
  none([vm, { ...bm, corp: 'vc2' }], '법인이 양쪽에 다 있고 다르다');
  none([vm, bm, { ...bm, key: 'x:9' }], '셋 이상 — 어느 것이 그 서버인지 모른다');
  none([vm, { ...vm, key: 'vm:2' }], 'VM 끼리');
  none([bm, { ...bm, key: 'x:9' }], '등록부끼리');
  none([vm, { ...bm, channel: 'none' }], '통로 없는 대상');
  assert.equal(T.twinIndex([vm, { ...bm, corp: '' }]).size, 2, '한쪽 법인이 비어 있으면 주소로 잇는다');
  // 셋 이상이어도 같은 서버 열쇠는 같다(실행기가 동시에 돌리지 않는 데 쓴다)
  assert.equal(meets(bm, { ...bm, key: 'x:9', port: 2222 }), true);
  assert.equal(meets({ ...vm, channel: 'idrac', family: 'device' }, vm), false, '같은 주소라도 iDRAC 은 서버가 아니다'); assert.deepEqual(T.serverLockKeys({ ...vm, channel: 'esxi', family: 'device' }), []);
});

test('대상 목록 — 행마다 twin: { key, name, hostName } | null 을 싣는다(중복 등록으로 통로가 없는 행은 짝이 아니다)', () => {
  const rows = T.composeTargets({ kind: 'os',
    vms: [{ id: 'vc1:vm-101', vcenterId: 'vc1', name: 'web01', guestHostName: 'web01.corp', guestOS: 'Rocky Linux 9', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', ipAddress: '10.1.1.10' },
      { id: 'vc1:vm-102', vcenterId: 'vc1', name: 'web02', guestOS: 'Rocky Linux 9', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', ipAddress: '10.1.1.11' }],
    vcenters: [{ id: 'vc1', name: 'VC1' }], execMap: new Map([['vc1', { where: 'local' }]]),
    bm: [{ id: 'b1', name: 'web01-ssh', host: '10.1.1.10', port: 22, vcenterId: 'vc1' }], extra: [{ id: 'e1', kind: 'bm-linux', name: 'web01-again', host: '10.1.1.10', port: 22, corp: 'vc1' }] });
  const by = new Map(rows.map((r) => [r.key, r]));
  assert.deepEqual(by.get('vm:vc1:vm-101').twin, { key: 'bm:b1', name: 'web01-ssh', hostName: 'web01-ssh' });
  assert.deepEqual(by.get('bm:b1').twin, { key: 'vm:vc1:vm-101', name: 'web01', hostName: 'web01.corp' }, '표시 이름과 게스트가 답한 이름을 다 싣는다(v3.141 — 이름을 견주는 데 쓴다)');
  assert.equal(by.get('vm:vc1:vm-102').twin, null);
  assert.equal(by.get('x:e1').noChannel, 'duplicate-address'); assert.equal(by.get('x:e1').twin, null);
  for (const r of rows) assert.ok('twin' in r, '필드는 항상 있다(없으면 null)');
});

test('문구 — 짝 값 사유(twin-changed · twin-unknown)는 없다(2026-12-22 결정: 메모만) · same-as-current(ISSUE_TEXT)가 서버에 있고 백틱 · ** 가 없다', () => {
  assert.equal(Object.hasOwn(C.REASONS, 'twin-changed'), false); assert.equal(Object.hasOwn(C.REASONS, 'twin-unknown'), false);
  assert.equal(P.ISSUE_TEXT['same-as-current'], '원장의 현재 값과 같습니다 — 바뀌지 않습니다. 패턴 방식이면 비밀 문구를, 단일 값이면 값을 바꾸세요');
  for (const s of [R.twinHintMemo('이름'), P.ISSUE_TEXT['same-as-current']]) assert.equal(/`|\*\*/.test(s), false);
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

test('현재 값을 못 여는 칸은 견주지 못한 수(uncompared)로 알리고 통과한다 · 조회는 한 문장', async () => {
  reset(); setSettings(BASE);
  const a = bmRow('p5', '10.9.8.5'); servers.set(a.key, mkServer());
  const lone = bmRow('p6', '10.9.8.6'); servers.set(lone.key, mkServer());
  const op1 = await mkSingle('N10 첫 작전', [a, lone]); await ready(op1, single(S1)); await startW(op1.id); await R.closeOp(op1.id);
  assert.equal(await curOf(a.key, 'root'), S1);
  db.run("UPDATE ledger SET cur = 'not-a-sealed-value' WHERE key = ? AND account = 'root'", lone.key);   // 다른 키로 봉인된 칸 흉내
  servers.get(lone.key).root = OLD_ROOT;
  const calls = []; const realAll = db.all.bind(db);
  let bad; let ok;
  const op3 = await mkSingle('N10 셋째 작전', [a, lone]);
  // 사전 점검은 원장의 현재 값(S1)으로 들어간다 — 못 여는 칸의 서버는 옛 후보로
  const pre3 = await R.startPrecheck(op3.id); await pre3.done;
  db.all = (sql, ...args) => { calls.push(sql); return realAll(sql, ...args); };
  try { bad = await R.makePlan(op3.id, single(S1), { by: 'alice' }); ok = await R.makePlan(op3.id, single(S2), { by: 'alice' }); } finally { db.all = realAll; }
  assert.equal(bad.ok, false); assert.equal(bad.failureCount, 1); assert.equal(bad.uncompared, 1);
  assert.deepEqual(bad.failures.map((f) => f.key), [a.key]);
  assert.equal(bad.noCurrentServers, 0, '못 여는 칸도 현재 값이 있는 서버다(없는 서버로 세지 않는다)');
  assert.equal(ok.ok, true); assert.equal(ok.uncompared, 1, '못 여는 칸은 같다고도 다르다고도 하지 않는다');
  assert.equal(calls.filter((s) => /FROM ledger l JOIN op_targets ot/.test(s)).length, 2, '현재 값 조회는 새 값 만들기 한 번에 한 문장(대상 수만큼이 아니다)');
  await R.closeOp(op3.id, { cancel: true });
});

/* ── 소스 모양 ── */
test('소스 — 짝 판정은 targets.js 하나 · 러너의 서버 잠금은 잡은 채로 기다리지 않는다 · 묶음 비밀 · 엔진에 짝 값이 없다', () => {
  const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src', 'pwrotate');
  const rd = (f) => stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
  const runner = rd('runner.js'); const engine = rd('engine.js'); const ledger = rd('ledger.js');
  assert.match(runner, /import \{ serverLockKeys\b[^}]*\} from '\.\/targets\.js'/);
  assert.match(runner, /finally \{ free\?\.\(\); lock\.release\(\); \}/);
  assert.match(runner, /if \(!lock\.take\.length\) \{ await waitServers\(lock\.later, near\); continue; \}/);
  // 2026-12-22 결정: 짝 값을 서버에 넣지 않는다 — 묶음 비밀은 예전 다섯 칸 그대로 · 엔진 · 원장에 짝 값 코드가 없다
  assert.match(runner, /secret = \{ targets: Object\.fromEntries\(send\.map\(wireOf\)\.map\(\(input\) => \[input\.key, \{ tries: input\.tries, rootTries: input\.rootTries, plan: input\.plan, verify: input\.verify, via: input\.via \}\]\)\) \};/);
  assert.equal(/twin/i.test(engine), false, '엔진에는 짝이라는 낱말이 없다');
  assert.equal(/adoptTwin|twinValues/.test(ledger), false);
});

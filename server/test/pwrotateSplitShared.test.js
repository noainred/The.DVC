// 난수 비밀번호 정책 대응 — 공통 계정(여러 서버가 함께 쓰는 저장 값)으로 붙는 물리 서버에 바꾸기 **전에** 이 서버만의 비밀번호를 둔다(pwrotate/splitShared.js). 서버의 계정 지정(credRef · 물려받기)은 떼지 않는다.
//   가짜 통로만 쓴다(서버 접속 없음) · 실제 원장 · 등록부 · 공통 계정 저장소 · 정지 기록 · 엣지 워커.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwsplit-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE; delete process.env.CENTRAL_URL;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const { config } = await import('../src/config.js');
const O = await import('../src/pwrotate/ops.js'); const R = await import('../src/pwrotate/runner.js'); const X = await import('../src/pwrotate/exec.js'); const E = await import('../src/pwrotate/edgeOps.js'); const St = await import('../src/pwrotate/settings.js');
const S = await import('../src/pwrotate/splitShared.js'); const C = await import('../src/pwrotate/credsync.js'); const SAN = await import('../src/pwrotate/sanitize.js'); const W = await import('../src/agent/pwrotateWorker.js');
const { pwDb } = await import('../src/pwrotate/db.js'); const BM = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const ST = await import('../src/sshaccess/state.js');
const A = await import('../src/keyvault/accounts.js'); const DC = await import('../src/datacenter/store.js');
const { store } = await import('../src/store.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }, { id: 'vcC', name: 'US-EAST' }] };
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

/* 가짜 중앙(엣지 워커 시험) — 시험보다 먼저 연다(파일 맨 위에서 기다리는 동안 앞 시험들이 끝나면 정리 갈고리가 먼저 돈다) */
let started = 'go'; const posted = []; let query = '';
const srv = http.createServer((q, r) => { const chunks = []; q.on('data', (d) => chunks.push(d)); q.on('end', () => {
  const u = new URL(q.url, 'http://x'); const body = Buffer.concat(chunks); const json = body.length ? JSON.parse(q.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body) : null; r.setHeader('content-type', 'application/json');
  if (u.pathname.endsWith('/pwrotate-ops')) { query = u.search; r.end(JSON.stringify({ ok: true, ops: E.takeEdgeJobs('edge-a', { startAck: u.searchParams.get('startAck') === '1', split: u.searchParams.get('split') === '1' }) })); return; }
  if (u.pathname.endsWith('/pwrotate-start')) { if (started !== 'go') { r.statusCode = 500; r.end('{}'); return; } r.end(JSON.stringify(E.startEdgeJob(json.id, 'edge-a'))); return; }
  posted.push(json); r.end(JSON.stringify(E.completeEdgeJob(json.id, 'edge-a', json.result))); }); });
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok)); after(() => srv.close());
const SHARED = 'Shared#Common-1'; const box = new Map(); let onChange = null; let how = () => 'ok';   // host → 지금 비밀번호 · how(key) = 이번 변경의 결과
const chan = () => ({
  async open(t, a, pw) { if (how(t) === 'down' || (how(t) === 'mute' && box.get(t.host) !== SHARED)) return { login: 'unreachable' }; if (box.get(t.host) !== pw) return { login: 'reject' };
    return { login: 'ok', session: { persistent: true, family: t.family,
      async probe(accts) { return { uid: 0, escalation: 'root', accounts: Object.fromEntries(accts.map((x) => [x, 'local'])), uses: {} }; }, async trySudo() { return 'not-allowed'; }, async trySu() { return 'reject'; }, async trySuDropped() { return 'reject'; },
      async change(p) { onChange?.(t); const h = how(t); if (h === 'fail') return { ok: false, reason: 'policy' }; box.set(t.host, h === 'liar' ? 'Garbage#Other-1' : p.newValue); return { ok: true }; }, rekey() {}, async close() {} } }; },
  async validate(t, a, pw) { return how(t) === 'mute' ? 'unknown' : box.get(t.host) === pw ? 'ok' : 'reject'; } });
X._setChannelsForTest(() => ({ ssh: chan(), guest: chan(), winrm: chan() })); E._resetForTest();
St.saveSettings({ ...St.loadSettings(), twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 5, concurrency: 1, breaker: { ...St.loadSettings().breaker, consecutive: 20, sameReason: 50, minSample: 50 } });
const db = await pwDb(); const quiet = async (fn) => { const w = console.warn; const e = console.error; const l = console.log; console.warn = () => {}; console.error = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.error = e; console.log = l; } };
let seq = 0; const acct = (over = {}) => { seq += 1; const r = KS.saveAccount({ name: `acc-${seq}`, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: SHARED, features: ['bm-usage', 'bm-storage'], ...over }, { by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account; };
const raw = (id) => BM.listBmServersRaw().find((s) => s.id === id); const addrOf = (s) => addrKey(s.host, s.port, s.username);
function add(n, over = {}) { const host = `10.8.0.${n}`; const r = BM.saveBmServer({ name: `s${n}`, host, port: 22, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', ...over }); assert.equal(r.ok, true, JSON.stringify(r)); box.set(host, SHARED); return r.server.id; }
const byRef = (n, acc, over) => { const id = add(n, over); const r = BM.setBmServerCredRef(id, acc.id, { expectAddr: addrOf(raw(id)) }); assert.equal(r.ok, true, JSON.stringify(r)); return id; };
const byInherit = (n, over = {}) => { const id = add(n, { os: 'linux', ...over }); const r = BM.setBmServerInherit(id, { on: true, expectAddr: addrOf(raw(id)), by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); return id; };
const row = (id, over = {}) => { const s = raw(id); return { key: `bm:${id}`, kind: s.os === 'windows' ? 'bm-windows' : 'bm-linux', family: s.os === 'windows' ? 'windows' : 'linux', channel: s.os === 'windows' ? 'winrm' : 'ssh', noChannel: '', name: s.name, hostName: s.name, ip: s.host, port: s.os === 'windows' ? 5986 : 22, vcenterId: 'vcA', corp: 'vcA', corpName: 'KR', exec: 'local', ad: 'unknown', ...over }; };
async function ready(name, rows, { single = null, ...over } = {}) {   // single = 새 값 만들기의 인자(회차 본문에는 없는 칸이다)
  const op = await O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [SHARED], accounts: { linuxLogin: ['monitor'], winLogin: ['monitor'], root: false }, pilotCount: 5, splitShared: true, ...over }, { by: 'alice', _targets: { rows } });
  const p = await R.startPrecheck(op.id); await p.done; const plan = await R.makePlan(op.id, single || {}, { by: 'alice' }); assert.equal(plan.ok, true, JSON.stringify(plan)); return op;
}
const go = (op, over = {}) => quiet(async () => { const w = await R.startWave(op.id, { by: 'alice', ackAttention: true, ...over }); await w.done; return { ...w, op: await O.opRow(op.id) }; });
const target = async (op, id) => (await O.listOpTargets(op.id)).find((t) => t.key === `bm:${id}`); const stateOf = (op, id) => db.get('SELECT state FROM op_targets WHERE op_id = ? AND key = ?', op.id, `bm:${id}`).state;
const auth = (id, feature = 'bm-usage') => REFS.resolveOsAuth(raw(id), { feature, peek: true });
const same = (a, b, why) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), why);
/** 서버 항목의 접속 칸(나눠도 그대로여야 하는 것) */
const own = (id) => { const s = raw(id); return JSON.parse(JSON.stringify([s.credRef || '', s.inherit || null, s.username, s.password || '', s.keyRef || '', s.osAuth || null])); };

test('공통 계정(따로 정함 · 물려받음)으로 붙는 서버 — 바꾸는 순간 이미 이 서버만의 비밀번호가 있고, 바꾼 서버만 새 값으로 붙는다 · 서버의 계정 지정 · 자기 비밀번호 칸 · 기능 제한 · 공통 계정은 그대로', async () => {
  const acc = acct(); assert.equal(ST.setAssign('vcA', 'all', { account: acc.id, auth: '' }, { by: 'own' }).ok, true);
  const a = byRef(1, acc, { password: 'Root#Own-1' }); const b = byInherit(2); const other = byRef(3, acc); const ver = KS.accountSecretVersion(KS.accountById(acc.id)); const was = [own(a), own(b)]; assert.equal(was[0][3], 'Root#Own-1', '전제 — 다른 계정(root)의 자기 비밀번호가 있다');
  assert.equal(auth(b).password, SHARED); const op = await ready('나누기', [row(a), row(b)]);
  const during = []; onChange = (t) => { const s = BM.listBmServersRaw().find((x) => x.host === t.host); during.push([s.split?.password, s.split?.acct, s.split?.login, auth(s.id).password, auth(s.id).accountId ?? '']); same(own(s.id), was[s.id === a ? 0 : 1]); };
  let r; try { r = await go(op); } finally { onChange = null; }
  assert.deepEqual(during, [[SHARED, acc.id, 'monitor', SHARED, ''], [SHARED, acc.id, 'monitor', SHARED, '']], '바꾸기 전에 그 서버만의 값으로 적혀 있다(값은 그대로 — 접속도 그대로)');
  assert.equal(r.split, 2);
  for (const id of [a, b]) { const s = raw(id); assert.equal(stateOf(op, id), 'changed'); assert.notEqual(s.split.password, SHARED); assert.equal(s.split.password, box.get(s.host)); same(own(id), was[id === a ? 0 : 1], '서버 항목은 한 칸도 바뀌지 않는다(다른 계정의 자기 비밀번호까지)');
    const x = auth(id); assert.deepEqual([x.password, x.username, x.accountId ?? '', x.secretVersion ?? '', x.splitOf, x.accountName], [s.split.password, 'monitor', '', '', acc.id, acc.name]);
    assert.equal(auth(id, 'server-cmd').ok, false, '공통 계정에서 켜지 않은 기능은 여기서도 막힌다'); assert.equal(auth(id, 'server-cmd').code, 'account-feature'); assert.match((await target(op, id)).detail, /저장 계정 갱신\(bmstor\) · 공통 계정의 비밀번호는 그대로 두고 이 서버만의 비밀번호로 접속/); }
  assert.notEqual(raw(a).split.password, raw(b).split.password, '서버마다 다른 값'); for (const id of [a, b]) assert.match(db.get('SELECT how FROM ledger WHERE key = ?', `bm:${id}`).how || '', /^\d+\|random$/, '확정할 때 방식을 함께 적는다(정책 준수 현황이 이력을 찾지 않게)');
  assert.equal(auth(other).accountId, acc.id); assert.equal(auth(other).password, SHARED); assert.equal(raw(other).split, undefined); assert.equal(KS.accountSecretVersion(KS.accountById(acc.id)), ver, '공통 계정의 값은 건드리지 않는다');
  // 다시 나눌 것이 없다(이미 줄이 있다) · 다음 회차도 그 줄의 값을 바꾼다
  await quiet(() => R.closeOp(op.id)); const v1 = raw(a).split.password; const op2 = await ready('한 번 더', [row(a)], { candidates: [v1] }); const pv = await R.previewWave(op2.id); assert.equal((await R.waveShared(pv.op, pv.rows)).n, 0); const r2 = await go(op2); assert.equal(r2.split, 0); assert.equal(stateOf(op2, a), 'changed'); assert.notEqual(raw(a).split.password, v1); assert.equal(raw(a).split.password, box.get('10.8.0.1')); same(own(a), was[0]);
  // 저장소에서 다시 읽어도 같다(재시작)
  const disk = fs.readFileSync(path.join(tmp, 'bm-storage.json'), 'utf8'); assert.ok(!disk.includes(SHARED) && !disk.includes(raw(a).split.password), '등록부 파일에 비밀번호가 없다');
  // 목록 응답에는 값이 없다
  const shown = JSON.stringify(BM.listBmServers()); assert.ok(!shown.includes(SHARED) && !shown.includes(raw(a).split.password)); assert.deepEqual(Object.keys(BM.listBmServers().find((x) => x.id === a).split).sort(), ['acct', 'at', 'login', 'state']);
});

test('비밀번호가 바뀌지 않은 것이 분명한 서버 — 이 서버만의 비밀번호를 지운다(공통 비밀번호로 붙는다) · 결과를 모르거나 되돌렸다고 답한 서버는 둔 채 두고 검증이 새 값을 적는다', async () => {
  const acc = acct(); assert.equal(ST.setAssign('vcA', 'all', { account: acc.id, auth: '' }, { by: 'own' }).ok, true);
  const f = byRef(11, acc); const d = byInherit(12); const m = byRef(13, acc); const v = byRef(14, acc); const was = [structuredClone(raw(f)), structuredClone(raw(d))];
  const op = await ready('되돌리기', [row(f), row(d), row(m), row(v)]); how = (t) => ({ '10.8.0.11': 'fail', '10.8.0.12': 'down', '10.8.0.13': 'mute', '10.8.0.14': 'liar' }[t.host] || 'ok');
  try { await go(op); } finally { how = () => 'ok'; }
  assert.equal(stateOf(op, f), 'failed'); assert.equal(stateOf(op, d), 'unreachable'); same(raw(f), was[0], '바꾸지 못한 서버는 한 칸도 남지 않는다'); same(raw(d), was[1], '승인 기록까지 그대로');
  assert.doesNotMatch((await target(op, f)).detail || '', /이 서버만의/); assert.equal(stateOf(op, v), 'reverted'); assert.equal(raw(v).split.password, SHARED, '되돌렸다고 답했을 뿐 로그인해 보지 않았다 — 공통 비밀번호로 돌아가지 않는다');
  assert.ok(['sent', 'verify-pending', 'check'].includes(stateOf(op, m)), stateOf(op, m)); assert.equal(raw(m).credRef, acc.id); assert.equal(raw(m).split.password, SHARED, '바뀌었는지 모른다 — 틀려도 이 서버만 멈춘다'); assert.equal(auth(m).accountId ?? '', ''); assert.match((await target(op, m)).detail, /이 서버만의 비밀번호로 접속/);
  await quiet(async () => { const v = await R.startVerify(op.id); await v.done; }); assert.equal(stateOf(op, m), 'changed'); assert.equal(raw(m).split.password, box.get('10.8.0.13')); assert.equal(raw(m).credRef, acc.id);
});

test('나누기를 켜지 않은 회차 — 공통 계정 서버가 있으면 시작하지 않는다(수 · 계정 이름을 말한다) · 시작할 때 켜면 그 회차에 남는다 · 공통 계정이 없으면 묻지 않는다', async () => {
  const acc = acct({ name: '공용-모니터' }); const a = byRef(21, acc); const own1 = add(22, { username: 'monitor', password: SHARED });
  const op = await ready('꺼짐', [row(a), row(own1)], { splitShared: undefined }); assert.equal(op.targets, 2); assert.equal((await O.opRow(op.id)).cfg.splitShared, false);
  const pv = await R.previewWave(op.id); const sh = await R.waveShared(pv.op, pv.rows); assert.deepEqual({ n: sh.n, accounts: sh.accounts, names: sh.names, mode: sh.mode, held: sh.heldN }, { n: 1, accounts: 1, names: ['공용-모니터'], mode: 'ask', held: 0 });
  await assert.rejects(R.startWave(op.id, { by: 'alice' }), (e) => e.status === 409 && e.code === 'PW_SHARED' && e.canSplit === true && /1대가 공통 계정 ‘공용-모니터’의 비밀번호로 붙습니다/.test(e.message) && !e.message.includes(SHARED));
  assert.equal(box.get('10.8.0.21'), SHARED); assert.equal(stateOf(op, a), 'pending'); assert.equal(raw(a).credRef, acc.id);
  const r = await go(op, { splitShared: true }); assert.equal(r.split, 1); assert.equal((await O.opRow(op.id)).cfg.splitShared, true); assert.equal(raw(a).split.password, box.get('10.8.0.21')); assert.equal(raw(own1).split, undefined, '원래 자기 비밀번호로 붙던 서버에는 줄을 만들지 않는다'); assert.equal(raw(own1).password, box.get('10.8.0.22'));
  const c = add(23, { username: 'monitor', password: SHARED }); const op2 = await ready('전용뿐', [row(c)], { splitShared: false }); await go(op2); assert.equal(stateOf(op2, c), 'changed');
});

test('단일 비밀번호 · 저장 계정 갱신을 끈 회차 — 나누지도 막지도 않는다 · 단일에 나누기를 켜 달라는 요청은 거절한다', async () => {
  const acc = acct(); const a = byRef(31, acc); const single = { single: { values: { '*': 'Zx9#Single-Value-2026a' } } };
  await assert.rejects(O.createOp({ campaign: '단일 거절', kind: 'os', method: 'single', splitShared: true }, { _targets: { rows: [row(a)] } }), (e) => e.status === 400 && e.message === O.SPLIT_SINGLE_TEXT);
  await assert.rejects(O.createOp({ campaign: '꼴', kind: 'os', method: 'random', splitShared: 'yes' }, { _targets: { rows: [row(a)] } }), (e) => e.status === 400);
  const op = await ready('단일', [row(a)], { method: 'single', singleScope: 'all', splitShared: false, single: single }); await assert.rejects(R.startWave(op.id, { by: 'alice', splitShared: true }), (e) => e.status === 400);
  const r = await go(op); assert.equal(r.split, 0); assert.equal(stateOf(op, a), 'changed'); assert.equal(raw(a).credRef, acc.id, '단일은 닫을 때 공통 계정을 갱신한다');
  St.saveSettings({ ...St.loadSettings(), credSync: false }); try { const b = byRef(32, acc); const op2 = await ready('갱신 끔', [row(b)]); const pv = await R.previewWave(op2.id); assert.equal((await R.waveShared(pv.op, pv.rows)).mode, 'nosync'); await go(op2); assert.equal(stateOf(op2, b), 'changed'); assert.equal(raw(b).credRef, acc.id); } finally { St.saveSettings({ ...St.loadSettings(), credSync: true }); }
});

test('정지된 공통 계정의 서버 — 미리 나누되, 멈춘 비밀번호와 같은 동안은 접속하지 않는다(나눴다고 다시 나가지 않는다) · 바뀐 뒤에는 새 비밀번호로 붙는다 · 바꾸지 못하면 도로 지운다', async () => {
  const acc = acct(); const a = byRef(41, acc); const b = byRef(42, acc); assert.equal(ST.setAccountStop(acc.id, { server: 's41', version: KS.accountSecretVersion(KS.accountById(acc.id)) }).ok, true);
  const op = await ready('정지 중', [row(a), row(b)]); const pv = await R.previewWave(op.id); const sh = await R.waveShared(pv.op, pv.rows); assert.equal(sh.n, 2); assert.equal(sh.stopped, 2); assert.equal(sh.heldN, 0);
  const mid = []; onChange = (t) => { const id = t.host === '10.8.0.41' ? a : b; mid.push([raw(id).split?.password, auth(id).code]); }; how = (t) => (t.host === '10.8.0.42' ? 'fail' : 'ok'); try { await go(op); } finally { onChange = null; how = () => 'ok'; }
  assert.deepEqual(mid, [[SHARED, 'account-stopped'], [SHARED, 'account-stopped']], '줄은 있지만 수집은 여전히 멈춰 있다'); assert.equal(raw(a).credRef, acc.id); assert.equal(raw(a).split.password, box.get('10.8.0.41')); assert.equal(auth(a).ok, true, '멈춰 있던 서버가 새 비밀번호로 다시 붙는다'); assert.equal(auth(a, 'server-cmd').code, 'account-feature');
  assert.equal(raw(b).split, undefined); assert.equal(auth(b).code, 'account-stopped');
});

test('법인 접속이 사용 중지된 서버 — 막지 않는다(사용 중지는 이 서버만의 비밀번호에도 그대로 걸린다) · 공통 계정 저장소 · 정지 기록을 못 읽으면 시작하지 않는다', async () => {
  const acc = acct({ corp: 'vcB' }); const a = byRef(51, acc, { vcenterId: 'vcB' }); const op = await ready('사용 중지', [row(a)]);
  assert.equal(ST.setCorpStop('vcB', { by: 'own', reason: '점검' }).ok, true);
  try { const r = await go(op); assert.equal(r.split, 1); assert.equal(stateOf(op, a), 'changed'); assert.equal(raw(a).split.password, box.get('10.8.0.51')); assert.equal(auth(a).ok, false); assert.equal(auth(a).code, 'account-corp-stopped', '법인 사용 중지는 그대로 살아 있다'); } finally { assert.equal(ST.clearCorpStop('vcB', { by: 'own' }).ok, true); }
  assert.equal(auth(a).password, box.get('10.8.0.51'));
  // 정지 기록을 읽지 못하면 어느 계정으로 붙는지 · 멈췄는지 모른다 — 시작하지 않고, 서버에도 등록부에도 손대지 않는다
  const b = byRef(52, acc, { vcenterId: 'vcB' }); const inh = byInherit(53, { vcenterId: 'vcB' }); const op2 = await ready('못 읽음', [row(b)]); const f = path.join(tmp, 'ssh-access-state.json'); const keep = fs.readFileSync(f); fs.writeFileSync(f, '{깨짐'); ST._resetSshAccessStateForTest();
  try { await assert.rejects(R.startWave(op2.id, { by: 'alice' }), (e) => e.status === 409 && e.code === 'PW_SHARED' && e.canSplit === false && /읽지 못해/.test(e.message)); const no = await S.splitBefore([{ ...row(b), host: raw(b).host }], () => ['monitor']); assert.equal(no.ok, false); assert.equal(no.code, 'store-unreadable'); assert.equal(box.get('10.8.0.52'), SHARED); assert.equal(raw(b).split, undefined);
    const h = await S.sharedUse([{ ...row(inh), host: raw(inh).host }], () => ['monitor']); assert.deepEqual([h.n, h.heldN], [0, 1], '물려받는 서버는 어느 계정인지조차 모른다'); assert.equal((await S.splitBefore([{ ...row(inh), host: raw(inh).host }], () => ['monitor'])).ok, false); }
  finally { fs.writeFileSync(f, keep); ST._resetSshAccessStateForTest(); }
});

test('나누기를 쓰지 못하면(디스크 가득) — 그 묶음을 바꾸지 않고 멈춘다 · 등록부는 그대로', async () => {
  const acc = acct(); const a = byRef(61, acc); const op = await ready('쓰기 실패', [row(a)]); const REG = path.join(tmp, 'bm-storage.json'); const mv = fs.renameSync; const was = structuredClone(raw(a));
  fs.renameSync = (x, y) => { if (y === REG) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return mv(x, y); }; let r; try { r = await go(op); } finally { fs.renameSync = mv; }
  assert.equal(box.get('10.8.0.61'), SHARED); assert.equal(stateOf(op, a), 'pending'); assert.match(r.op.note, /이 서버만의 비밀번호를 두지 못했습니다/); assert.equal(raw(a).split, undefined); assert.equal(r.op.status, 'paused'); same(raw(a), was);
});

test('판정 — 다른 계정 · 자기 비밀번호 · 키로 붙는 서버 · 도메인 계정 · 이미 줄이 있는 서버는 나눌 서버가 아니다 · WinRM 은 비밀번호, SSH 는 키로 붙던 Windows 서버는 WinRM 만 이 서버의 값으로 바뀐다', async () => {
  const D = await S.splitDeps(); const acc = acct({ features: undefined }); const a = byRef(71, acc); const mine = add(72, { username: 'monitor', password: SHARED });
  assert.equal(S.splitOf(raw(a), ['root'], D), null); assert.equal(S.splitOf(raw(mine), ['monitor'], D), null); assert.equal(S.splitOf({ ...raw(a), agent: 'edge-a' }, ['monitor'], D), null); assert.equal(S.splitOf(null, ['monitor'], D), null);
  assert.equal(S.splitOf(raw(a), ['Monitor'], D), null, 'Linux 에서 Monitor 와 monitor 는 다른 계정이다'); const x = S.splitOf(raw(a), ['monitor'], D); assert.deepEqual([x.state, x.account, x.acct, x.login, x.password, x.stopped], ['split', 'monitor', acc.id, 'monitor', SHARED, false]);
  assert.equal(BM.putBmServerSplits([{ sid: a, acct: x.acct, login: x.login, password: x.password, expectAddr: addrOf(raw(a)) }]).ok, true); assert.equal(S.splitOf(raw(a), ['monitor'], D), null, '이미 줄이 있다');
  const { ed25519Key } = await import('./_sshKeyFixtures.js'); const key = KS.addKey({ name: 'split-key', privateKey: ed25519Key().pem }, { by: 'own' }); assert.equal(key.ok, true, JSON.stringify(key));
  const win = acct({ corp: 'vcC', os: 'windows', logon: 'local', username: 'svcwin', keyRef: key.key.id }); const ad = acct({ corp: 'vcC', os: 'windows', logon: 'ad', domain: 'corp.example', username: 'svcad' });
  const w = byInherit(73, { os: 'windows', vcenterId: 'vcC' }); assert.equal(ST.setAssign('vcC', 'windows', { account: win.id, auth: '', via: 'winrm', port: 5986 }, { by: 'own' }).ok, true); const y = S.splitOf(raw(w), ['svcwin'], D); assert.equal(y.state, 'split', JSON.stringify(y)); const Y = S.splitOf(raw(w), ['SvcWin'], D); assert.deepEqual([Y?.state, Y?.account, Y?.login], ['split', 'SvcWin', 'svcwin'], 'Windows 는 대소문자를 가리지 않는다');
  const set = BM.putBmServerSplits([{ sid: w, acct: win.id, login: 'svcwin', password: 'Win#Only-Here-1', expectAddr: addrOf(raw(w)) }]); assert.equal(set.ok, true); const wa = REFS.resolveOsAuth(raw(w), { feature: 'conn-test', winrm: true, peek: true }); assert.deepEqual([wa.ok, wa.password, wa.accountId ?? '', wa.splitOf], [true, 'Win#Only-Here-1', '', win.id]); assert.equal(REFS.effectiveAccountOf(raw(w)).via, 'winrm');
  const sa = REFS.resolveOsAuth(raw(w), { feature: 'conn-test', peek: true }); assert.deepEqual([sa.ok, sa.authKind, sa.accountId], [true, 'key', win.id], 'SSH 는 예전 그대로 키로 붙는다');
  // 키로 붙는 공통 계정 — 비밀번호가 함께 들어 있어도 접속은 키로 한다. 비밀번호를 바꿔도 접속이 끊기지 않으니 나누지 않는다
  const kacc = acct({ keyRef: key.key.id }); const kb = byRef(74, kacc); const ka = REFS.resolveOsAuth(raw(kb), { feature: 'bm-usage', peek: true }); assert.deepEqual([ka.ok, ka.authKind], [true, 'key'], JSON.stringify(ka)); assert.equal(S.splitOf(raw(kb), ['monitor'], D), null);
  assert.equal(ST.setAssign('vcC', 'windows', { account: ad.id, auth: '', via: 'winrm', port: 5986 }, { by: 'own' }).ok, true); assert.equal(S.splitOf(raw(w), ['svcad', 'CORP\\svcad', 'svcad@corp.example'], D), null, '도메인 계정은 일괄 변경의 대상이 아니다');
});

test('되돌리기 — 이번에 만든 줄이고 값이 그대로이고 공통 계정의 지금 비밀번호와 같을 때만 지운다 · 그 사이 사람이 고친 것은 덮지 않고 남은 수로 말한다', async () => {
  const acc = acct(); const [a, b, c1, d] = [81, 82, 83, 84].map((n) => byRef(n, acc)); const rowsOf = (...ids) => ids.map((id) => ({ ...row(id), host: raw(id).host })); const c = await S.splitBefore(rowsOf(a, b), () => ['monitor']); assert.equal(c.ok, true); assert.deepEqual([...c.split.values()], ['monitor', 'monitor']); assert.deepEqual([...c.ids.keys()].sort(), [a, b].sort());
  assert.equal(BM.saveBmServer({ ...raw(a), password: 'Human#Typed-9' }, { toSplit: true }).ok, true); assert.equal(raw(a).split.password, 'Human#Typed-9', '편집 창에서 넣은 비밀번호는 이 서버만의 비밀번호가 된다(서버 칸이 아니다)'); assert.equal(raw(a).credRef, acc.id); assert.equal(raw(a).password || '', '');
  const u = c.undo([a, b, 'no-such']); assert.deepEqual([u.done, u.left], [1, 1]); assert.equal(raw(a).split.password, 'Human#Typed-9'); assert.equal(raw(b).split, undefined); assert.equal(auth(b).accountId, acc.id);
  assert.deepEqual([c.undo([b]).done, c.undo([]).done], [0, 0], '두 번 되돌려도 다른 것을 지우지 않는다');
  // 도는 사이 공통 계정의 비밀번호가 바뀌었다 — 되돌리면 이 서버에 맞지 않는 새 공통 비밀번호가 나간다. 나눈 채 둔다
  const c2 = await S.splitBefore(rowsOf(c1), () => ['monitor']); const saved = KS.saveAccount({ id: acc.id, name: acc.name, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: 'Shared#Common-2', features: acc.features }, { by: 'own' }); assert.equal(saved.ok, true, JSON.stringify(saved));
  const u2 = c2.undo([c1]); assert.deepEqual([u2.done, u2.left], [0, 1]); assert.equal(raw(c1).split.password, SHARED); assert.equal(auth(c1).password, SHARED, '이 서버의 비밀번호는 그대로다'); assert.equal(auth(d).password, 'Shared#Common-2');
  // 앞 묶음에서 이미 있던 줄은 이 묶음의 것이 아니다
  const c3 = await S.splitBefore(rowsOf(c1), () => ['monitor']); assert.equal(c3.split.size, 0); assert.equal(c3.undo([c1]).done, 0); assert.ok(raw(c1).split);
  // 다른 계정의 잠든 줄을 바꿨던 것이면 그 줄을 도로 놓는다
  const acc2 = acct({ username: 'monitor', password: SHARED }); const e = byRef(85, acc2); assert.equal(BM.putBmServerSplits([{ sid: e, acct: acc2.id, login: 'monitor', password: 'Asleep#Line-1', expectAddr: addrOf(raw(e)) }]).ok, true); assert.equal(BM.setBmServerCredRef(e, acc.id, { expectAddr: addrOf(raw(e)) }).ok, true); const slept = structuredClone(raw(e).split);
  const c4 = await S.splitBefore(rowsOf(e), () => ['monitor']); assert.equal(raw(e).split.acct, acc.id); assert.equal(c4.undo([e]).done, 1); same(raw(e).split, slept);
  // 공통 계정의 이름을 나눈 뒤에 고쳤다 — 이 서버만의 비밀번호는 나눌 때의 이름의 것이다(수집 · 이번 한 번만 쓰는 비밀번호 모두)
  const acc3 = acct(); const f = byRef(86, acc3); assert.equal((await S.splitBefore(rowsOf(f), () => ['monitor'])).ok, true); assert.equal(KS.saveAccount({ ...KS.accountById(acc3.id), username: 'renamed', password: SHARED }, { by: 'own' }).ok, true); assert.equal(KS.accountById(acc3.id).username, 'renamed'); assert.deepEqual([auth(f).username, REFS.onceLoginOf(raw(f)).username], ['monitor', 'monitor']);
  assert.equal((await S.splitBefore([{ ...rowsOf(d)[0], host: '10.9.9.9' }], () => ['monitor'])).split.size, 0, '로그인한 곳과 주소가 다른 항목은 건드리지 않는다');
});

test('나뉜 서버의 거부 — 나누기 전에 읽어 둔 공통 비밀번호로는 보내지 않고, 이미 나간 접속의 거부는 공통 계정에 세지 않는다 · 나뉘지 않은 서버의 거부는 센다(그 서버를 멈추고, 확인할 서버가 없으면 계정을 멈춘다)', async () => {
  const G = await import('../src/sshaccess/accountGate.js'); const { noteCredOutcome } = await import('../src/sshaccess/outcome.js'); const fresh = () => G._resetAccountGateForTest({ ask: async () => ({ ok: true }) }); fresh(); const acc = acct(); const [a, b, c] = [101, 102, 103].map((n) => byRef(n, acc)); const ver = () => KS.accountSecretVersion(KS.accountById(acc.id));
  const held = new Map(REFS.withResolvedAuth([a, b, c].map(raw), { feature: 'bm-storage' }).map((s) => [s.id, s])); assert.equal(held.get(a).password, SHARED); assert.equal(REFS.leftAccount(held.get(a)), false);
  const opts = { feature: 'bm-storage', rejected: (r) => r.authFailed === true, stopped: (code) => ({ ok: false, authErrorCode: code }) }; const cut = (id) => S.splitBefore([{ ...row(id), host: raw(id).host }], () => ['monitor']); let sent = 0;
  // 접속하는 사이에 나뉘고 비밀번호가 바뀌었다 — 거부가 돌아온다
  const r = await quiet(() => G.gateAccountLogin(held.get(a), async () => { sent += 1; assert.equal((await cut(a)).ok, true); return { ok: false, authFailed: true }; }, opts)); assert.equal(r.authFailed, true); await noteCredOutcome(held.get(a), { ok: false, rejected: true, feature: 'bm-storage', moved: REFS.leftAccount(held.get(a)) });
  assert.equal(REFS.leftAccount(held.get(a)), true); assert.equal(ST.accountStopFor(acc.id, ver()), null, '공통 계정은 멈추지 않는다'); assert.equal(auth(c).ok, true);
  // 나뉜 뒤에는 읽어 둔 공통 비밀번호를 보내지 않는다
  const r2 = await quiet(() => G.gateAccountLogin(held.get(a), async () => { sent += 1; return { ok: false, authFailed: true }; }, opts)); assert.equal(r2.authErrorCode, 'account-moved'); assert.equal(sent, 1);
  // 방금 그 비밀번호로 로그인이 확인돼 기다리지 않고 보내는 길(빠른 길)에서도 같다
  const okRun = await quiet(() => G.gateAccountLogin(held.get(c), async () => ({ ok: true }), opts)); assert.equal(okRun.ok, true); const r3 = await quiet(() => G.gateAccountLogin(held.get(a), async () => { sent += 1; return { ok: true }; }, opts)); assert.equal(r3.authErrorCode, 'account-moved'); assert.equal(sent, 1);
  assert.equal(REFS.leftAccount({ id: 'no-such', credAccountId: acc.id }), false); assert.equal(REFS.leftAccount({ id: a }), false);
  // 대조: 나뉘지 않은 서버의 거부는 센다 — 방금 통한 서버(c)가 있으면 그 서버만 · c 도 나뉘어 확인할 서버가 없으면 계정을 멈춘다(2026-12-23 사용자 결정 — accountConfirm.test.js)
  const no = async () => ({ ok: false, authFailed: true }); await quiet(() => G.gateAccountLogin(held.get(b), no, opts)); assert.equal(ST.accountStopFor(acc.id, ver()), null); assert.equal(auth(b).code, 'account-refused-here'); assert.equal(ST.clearAccountRefused(acc.id, { by: 'own' }).cleared, 1);
  fresh(); await quiet(() => G.gateAccountLogin(held.get(c), async () => ({ ok: true }), opts)); assert.equal((await cut(c)).ok, true); await quiet(() => G.gateAccountLogin(held.get(b), no, opts)); assert.ok(ST.accountStopFor(acc.id, ver())); G._resetAccountGateForTest();
});

/* ── 법인 엣지 — 실제 워커 ─────────────────────────────────────────── */
const asEdge = async (fn) => { const was = { ...config.agent }; Object.assign(config.agent, { centralUrl: `http://127.0.0.1:${srv.address().port}`, name: 'edge-a', centralToken: 'x' }); try { return await quiet(fn); } finally { Object.assign(config.agent, was); } };
const edgeJob = (hosts, over = {}) => E.enqueueEdgeJob('edge-a', 'change', { credSync: true, split: true, targets: hosts.map((h) => ({ key: `x:${h}`, channel: 'ssh', family: 'linux', host: h, port: 22, want: ['monitor'], opts: {} })), ...over }, { targets: Object.fromEntries(hosts.map((h) => [`x:${h}`, { tries: [{ account: 'monitor', value: SHARED }], rootTries: [], plan: { monitor: `New#${h}-abcDEF9` }, verify: [], via: null }])) });

test('엣지 — 시작 승인을 받기 전에 자기 등록부에서 나누고, 바뀐 서버만 새 값으로 남긴다 · 바뀌지 않은 서버는 줄을 지운다 · 나눈 수를 알린다', async () => {
  const acc = acct(); const a = byRef(91, acc); const b = byRef(92, acc); const was = structuredClone(raw(b)); how = (t) => (t.host === '10.8.0.92' ? 'fail' : 'ok'); const p = edgeJob(['10.8.0.91', '10.8.0.92']);
  try { await asEdge(() => W.runPwRotateWorkerOnce()); } finally { how = () => 'ok'; } const r = await p; assert.equal(r.ok, true); assert.match(query, /split=1/);
  assert.equal(raw(a).split.password, 'New#10.8.0.91-abcDEF9'); assert.equal(raw(a).credRef, acc.id); same(raw(b), was); assert.equal(r.result.credsync.split, 1); assert.equal(r.result.credsync.updated, 1); assert.equal(r.result.credsync.failed, 0);
  assert.match(SAN.credSyncNote(r.result.credsync, 'edge-a'), /이 서버만의 비밀번호를 둠 1/); assert.ok(!JSON.stringify(posted.at(-1)).includes(SHARED) && !JSON.stringify(posted.at(-1)).includes('abcDEF9'), '회신에 값이 없다');
});

test('엣지 — 시작 승인을 못 받으면 나눈 것을 되돌린다 · 나눌 수 없으면 시작 요청을 보내지 않고 까닭을 알린다(중앙의 고정 문구) · 나누기를 모르는 옛 엣지에는 내주지 않는다', async () => {
  const acc = acct(); const a = byRef(93, acc); const was = structuredClone(raw(a)); started = 'no'; let p = edgeJob(['10.8.0.93']);
  try { await asEdge(() => W.runPwRotateWorkerOnce()); } finally { started = 'go'; } let r = await p; assert.equal(r.notSent, true); same(raw(a), was); assert.equal(box.get('10.8.0.93'), SHARED);
  const REG = path.join(tmp, 'bm-storage.json'); const mv = fs.renameSync; fs.renameSync = (x, y) => { if (y === REG) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(x, y); };
  try { p = edgeJob(['10.8.0.93']); const last = await asEdge(() => W.runPwRotateWorkerOnce()); assert.equal(last.notStarted, true); r = await p; assert.equal(r.notSent, true); assert.match(r.reason, /그 엣지의 공통 계정 서버에 이 서버만의 비밀번호를 두지 못했습니다/); assert.equal(box.get('10.8.0.93'), SHARED); same(raw(a), was); } finally { fs.renameSync = mv; }
  const sf = path.join(tmp, 'ssh-access-state.json'); const keep = fs.readFileSync(sf); fs.writeFileSync(sf, '{깨짐'); ST._resetSshAccessStateForTest();
  try { p = edgeJob(['10.8.0.93']); await asEdge(() => W.runPwRotateWorkerOnce()); r = await p; assert.equal(r.notSent, true); assert.match(r.reason, /이 서버만의 비밀번호를 둘 수 없습니다\(그 엣지의 [^)]*읽지 못했습니다/); assert.equal(box.get('10.8.0.93'), SHARED); } finally { fs.writeFileSync(sf, keep); ST._resetSshAccessStateForTest(); }
  p = edgeJob(['10.8.0.93']); assert.deepEqual(E.takeEdgeJobs('edge-a', { startAck: true }), []); r = await p; assert.equal(r.notSent, true); assert.match(r.reason, /판이 낮아.*최신판으로 올린 뒤/);
  p = edgeJob(['10.8.0.93'], { split: undefined }); assert.equal(E.takeEdgeJobs('edge-a', { startAck: true }).length, 1, '나누기를 켜지 않은 회차는 예전 그대로'); E._resetForTest();
});

test('정제 · 판정 — 엣지의 나눈 수는 칸이 있을 때만(옛 엣지와 0 을 가른다) · 바뀌지 않은 것이 분명한 결과만 되돌린다', () => {
  assert.equal('split' in SAN.sanitizeEdgeCredSync({ updated: 1 }), false); assert.equal(SAN.sanitizeEdgeCredSync({ split: 0 }).split, 0); assert.equal('split' in SAN.sanitizeEdgeCredSync({ split: 'x' }), false); assert.equal(SAN.sanitizeEdgeCredSync({ split: 1e9 }).split, 100_000);
  const un = (res) => S.surelyUnchanged(res, 'm'); for (const [res, want] of [[null, false], [{ state: 'unreachable' }, true], [{ state: 'failed', accounts: [] }, true], [{ state: 'failed', accounts: [{ account: 'm', state: 'reverted' }] }, false], [{ state: 'failed', accounts: [{ account: 'm', state: 'failed' }] }, true], [{ state: 'changed', accounts: [{ account: 'm', state: 'changed' }] }, false], [{ state: 'check', accounts: [{ account: 'm', state: 'check' }] }, false], [{ state: 'sent', sentAccounts: [] }, false], [{ state: 'sent', sentAccounts: ['m'] }, false], [{ state: 'sent', sentAccounts: ['root'] }, true], [{ state: 'failed', accounts: [{ account: 'root', state: 'changed' }], sentAccounts: [] }, true]]) assert.equal(un(res), want, JSON.stringify(res));
  void C;
});

test('소스 — 이 서버만의 비밀번호를 두는 쓰기는 두 곳뿐이다(미리 두기 · 검증된 값의 저장) · 나누기는 접속하지 않는다 · 서버의 계정 지정을 떼던 판의 흔적이 없다', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : [])); const files = walk(SRC).map((f) => [path.relative(SRC, f), fs.readFileSync(f, 'utf8')]);
  assert.deepEqual(files.filter(([, x]) => /\bputBmServerSplits\(/.test(x)).map(([f]) => f).sort(), ['bmstor/registry.js', 'pwrotate/credsync.js', 'pwrotate/splitShared.js']);
  const src = fs.readFileSync(path.join(SRC, 'pwrotate/splitShared.js'), 'utf8'); assert.doesNotMatch(src, /runBatch|connect\(|console\./);
  assert.deepEqual(files.filter(([, x]) => /\b(?:ownVia|setBmServersOwn|applyOwn|ownNameOk|ownWinrmOf|ownFeatureBlocked|splitAfter)\b|two-accounts/.test(x)).map(([f]) => f), []);
  // 서버당 줄은 하나 — 전용 계정을 일부 기능에만 쓰는 서버의 두 자리(전용 비밀번호 · 물려받은 계정 이름의 줄)를 펼치는 곳은 credsync 의 sidesOf 하나다
  assert.deepEqual(files.filter(([f, x]) => f.startsWith('pwrotate/') && /\bsidesOf\b/.test(x)).map(([f]) => f), ['pwrotate/credsync.js']);
});

/* ── 키볼트 단계 2 와 만나는 자리 — 구분 전체 계정 · 사용자 구분 · 한 대상에 계정 둘 ─────────────────────────────── */
assert.equal(DC.addDatacenter({ id: 'dcq', name: '한국' }).ok, true); assert.equal(DC.setVcenterDatacenter('vcC', 'dcq').ok, true);
const kvAcct = (o = {}) => { const r = A.putAcct({ corp: 'dcq', kind: 'bm-linux', auth: 'password', username: 'monitor', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: SHARED, ...o }, { by: 'own', pwChanged: true }); assert.equal(r.ok, true, r.reason); return r.account; };
const approve = (id) => { const s = raw(id); assert.equal(BM.setBmServersInherit([{ id, expectAddr: addrOf(s), expectKey: BM.inheritKeyOf(s), dc: 'dcq' }], { by: 'own' }).done.length, 1); };
const rowQ = (id) => row(id, { vcenterId: 'vcC', corp: 'vcC' });

test('구분 전체 계정(키볼트)으로 붙는 서버도 나뉜다 — 사용자 구분에서 막아 둔 기능은 나눈 뒤에도 막혀 있다 · 바뀌지 않은 서버는 승인(법인 확인 포함)까지 되돌아와 다시 물려받는다', async () => {
  const k = A.kindInput({ key: 'dbq', name: 'DB 서버', base: 'bm-linux' }, { create: true, features: ['bm-usage', 'bm-storage', 'server-cmd', 'server-info'] }); assert.equal(k.ok, true, k.reason); assert.equal(A.putKind({ ...k.next, features: ['bm-usage', 'server-cmd'] }).ok, true); const acc = kvAcct({ kind: 'dbq', features: ['bm-usage', 'bm-storage'] });
  const [a, b] = [140, 141].map((n) => { const id = add(n, { os: 'linux', vcenterId: 'vcC' }); assert.equal(BM.setBmServersKind([{ id }], 'dbq').done.length, 1); approve(id); return id; }); const before = structuredClone(raw(b)); assert.deepEqual([auth(a).accountId, auth(a, 'bm-storage').code, auth(a, 'server-cmd').code], [acc.id, 'kind-feature', 'account-feature'], '전제');
  how = (t) => (t.host.endsWith('.141') ? 'fail' : 'ok'); let r; try { r = await go(await ready('구분 전체', [rowQ(a), rowQ(b)])); } finally { how = () => 'ok'; } assert.equal(r.split, 2);
  assert.equal(raw(a).split.password, box.get(raw(a).host)); assert.notEqual(raw(a).split.password, SHARED); assert.deepEqual([raw(a).split.acct, raw(a).password || '', raw(a).kind, BM.inheritActive(raw(a)), raw(a).inherit.dc], [acc.id, '', 'dbq', true, 'dcq'], '승인 · 구분 · 자기 비밀번호 칸은 그대로'); { const x = auth(a); assert.deepEqual([x.ok, x.password, x.splitOf, x.accountId ?? '', x.source], [true, raw(a).split.password, acc.id, '', 'kind']); }
  assert.deepEqual([auth(a, 'bm-storage').code, auth(a, 'server-cmd').code], ['kind-feature', 'account-feature'], '나눈 뒤에 켜지면 안 된다');
  same(raw(b), before, '바뀌지 않은 서버'); assert.equal(auth(b).accountId, acc.id); assert.equal(auth(b).password, SHARED); A.dropAcct(acc.id);
});

test('한 대상에 계정 둘(전용 계정은 일부 기능에만) — 물려받은 계정을 바꾸면 그 계정 이름의 줄에, 전용 계정을 바꾸면 전용 비밀번호에 적는다 · 이름이 같으면 두 자리 모두 · 공통 계정의 값과 쓸 수 있는 기능 목록 · 승인은 그대로', async () => {
  const acc = kvAcct(); const two = (n, o = {}) => { const id = add(n, { os: 'linux', vcenterId: 'vcC' }); assert.equal(BM.setBmServerOwn(id, { username: 'svc', password: SHARED, features: ['server-cmd'], ...o }).ok, true); approve(id); return id; }; const ver = () => A.acctById(acc.id).password; const was = ver();
  const id = two(142); assert.deepEqual([auth(id).username, auth(id, 'server-cmd').username], ['monitor', 'svc'], '전제'); const kept = (x) => [raw(x).ownFeatures, raw(x).inherit, BM.inheritActive(raw(x)), raw(x).username, raw(x).credRef || '']; const k0 = structuredClone(kept(id));
  const use = async (x, names) => { const u = await S.sharedUse([rowQ(x)], () => names); return [u.n, u.heldN]; }; assert.deepEqual([await use(id, ['monitor']), await use(id, ['svc']), await use(id, ['root'])], [[1, 0], [0, 0], [0, 0]], '전용 계정만 바꾸면 나눌 것이 없다');
  // ① 물려받은 계정(monitor)을 바꾼다 — 바꾸는 순간 줄이 있고 전용 비밀번호는 그대로다
  const mid = []; onChange = () => mid.push([raw(id).split?.password, raw(id).split?.acct, raw(id).password]); let r; try { r = await go(await ready('물려받은 쪽', [rowQ(id)])); } finally { onChange = null; } assert.equal(r.split, 1); assert.deepEqual(mid, [[SHARED, acc.id, SHARED]]);
  const nv = box.get(raw(id).host); assert.notEqual(nv, SHARED); assert.deepEqual([raw(id).split.password, raw(id).password, ver() === was], [nv, SHARED, true]); same(kept(id), k0); assert.equal(stateOf(r.op, id), 'changed');
  assert.deepEqual([auth(id).password, auth(id).splitOf, auth(id, 'server-cmd').password, auth(id, 'server-cmd').splitOf ?? ''], [nv, acc.id, SHARED, '']);
  // ② 전용 계정(svc)을 바꾼다 — 줄은 그대로다
  await quiet(() => R.closeOp(r.op.id)); box.set(raw(id).host, SHARED); const r2 = await go(await ready('전용 쪽', [rowQ(id)], { accounts: { linuxLogin: ['svc'], winLogin: [], root: false } })); assert.equal(r2.split, 0); assert.equal(stateOf(r2.op, id), 'changed'); const nv2 = box.get(raw(id).host);
  assert.deepEqual([raw(id).password, raw(id).split.password], [nv2, nv]); same(kept(id), k0); await quiet(() => R.closeOp(r2.op.id));
  // ③ 두 계정의 이름이 같다 — 서버의 계정은 하나이므로 두 자리 모두 새 값이다(한쪽만 고치면 나머지 기능이 옛 비밀번호로 거부된다)
  const same2 = two(143, { username: 'monitor' }); const r3 = await go(await ready('이름 같음', [rowQ(same2)])); assert.equal(r3.split, 1); const nv3 = box.get(raw(same2).host); assert.notEqual(nv3, SHARED); assert.deepEqual([raw(same2).password, raw(same2).split.password, raw(same2).ownFeatures], [nv3, nv3, ['server-cmd']]); await quiet(() => R.closeOp(r3.op.id));
  // ④ 바뀌지 않은 서버의 줄은 지운다
  const id4 = two(144); how = (t) => (t.host.endsWith('.144') ? 'fail' : 'ok'); try { const r4 = await go(await ready('바뀌지 않음', [rowQ(id4)])); assert.equal(r4.split, 1); await quiet(() => R.closeOp(r4.op.id)); } finally { how = () => 'ok'; } assert.equal(raw(id4).split, undefined); assert.equal(auth(id4).accountId, acc.id);
  A.dropAcct(acc.id); assert.deepEqual(await use(id4, ['monitor']), [0, 0], '물려받을 계정이 없으면 나눌 것이 없다');
});

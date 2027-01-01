// 난수 비밀번호 정책 대응 재설계 — 1차 구현에서 재현된 결함의 회귀(이름 앞 기호 = 반증 번호: S = split · C = consumers). 공통 틀: 공통 계정을 여러 서버가 쓰는데 **한 대라도 옛 공통 비밀번호를 보내 거부되면** 그 계정을 쓰는 서버 전부가 멈춘다.
//   대상 행은 제품의 목록 함수(composeTargets)로 만들고, 수집은 실제 해석(withResolvedAuth) · 실제 계정 문(gateAccountLogin) · 실제 기록(noteCredOutcome)으로 흉내 낸다(접속만 가짜).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwsplit-addr-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE; delete process.env.CENTRAL_URL;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const { config } = await import('../src/config.js');
const [O, R, X, E, St, S, C, W, T, U] = await Promise.all(['ops', 'runner', 'exec', 'edgeOps', 'settings', 'splitShared', 'credsync', '../agent/pwrotateWorker', 'targets', 'unsaved'].map((n) => import(`../src/pwrotate/${n}.js`)));
const { pwDb } = await import('../src/pwrotate/db.js'); const BM = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const ST = await import('../src/sshaccess/state.js'); const G = await import('../src/sshaccess/accountGate.js'); const OC = await import('../src/sshaccess/outcome.js');
const { store } = await import('../src/store.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }] };
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const wire = [];   // 엣지로 나간 묶음(칸 이름을 보는 데만 쓴다)
const srv = http.createServer((q, r) => { const chunks = []; q.on('data', (d) => chunks.push(d)); q.on('end', () => {
  const u = new URL(q.url, 'http://x'); const body = Buffer.concat(chunks); const json = body.length ? JSON.parse(q.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body) : null; r.setHeader('content-type', 'application/json');
  if (u.pathname.endsWith('/pwrotate-ops')) { const ops = E.takeEdgeJobs('edge-a', { startAck: true, split: true }); for (const o of ops) wire.push(JSON.parse(JSON.stringify(o))); r.end(JSON.stringify({ ok: true, ops })); return; }
  if (u.pathname.endsWith('/pwrotate-start')) { r.end(JSON.stringify(E.startEdgeJob(json.id, 'edge-a'))); return; }
  r.end(JSON.stringify(E.completeEdgeJob(json.id, 'edge-a', json.result))); }); });
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok)); after(() => srv.close());

const SHARED = 'Shared#Common-1'; const box = new Map(); const ctl = { on: null, after: null, how: () => 'ok' };
const chan = () => ({
  async open(t, a, pw) { if (ctl.how(t) === 'down' || (ctl.how(t) === 'mute' && box.get(t.host) !== SHARED)) return { login: 'unreachable' }; if (box.get(t.host) !== pw) return { login: 'reject' };
    return { login: 'ok', session: { persistent: true, family: t.family,
      async probe(accts) { return { uid: 0, escalation: 'root', accounts: Object.fromEntries(accts.map((x) => [x, 'local'])), uses: {} }; }, async trySudo() { return 'not-allowed'; }, async trySu() { return 'reject'; }, async trySuDropped() { return 'reject'; },
      async change(p) { await ctl.on?.(t); if (ctl.how(t) === 'fail') return { ok: false, reason: 'policy' }; box.set(t.host, p.newValue); await ctl.after?.(t, p); return { ok: true }; }, rekey() {}, async close() {} } }; },
  async validate(t, a, pw) { return ctl.how(t) === 'mute' ? 'unknown' : box.get(t.host) === pw ? 'ok' : 'reject'; } });
X._setChannelsForTest(() => ({ ssh: chan(), guest: chan(), winrm: chan() })); E._resetForTest();
R._setExecNowForTest(async () => () => null);   // 실행 위치는 시험이 대상 줄에 정해 둔 그대로(제품은 시작 · 묶음마다 등록부의 담당으로 다시 정한다)
St.saveSettings({ ...St.loadSettings(), twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 5, concurrency: 1, breaker: { ...St.loadSettings().breaker, consecutive: 20, sameReason: 50, minSample: 50 } });
const db = await pwDb(); const quiet = async (fn) => { const k = [console.warn, console.error, console.log]; console.warn = console.error = console.log = () => {}; try { return await fn(); } finally { [console.warn, console.error, console.log] = k; } };
let seq = 0; const acct = (over = {}) => { seq += 1; const r = KS.saveAccount({ name: `acc-${seq}`, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: SHARED, features: ['bm-usage', 'bm-storage'], ...over }, { by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account; };
const raw = (id) => BM.bmServerRawOf(id); const addrOf = (s) => addrKey(s.host, s.port, s.username);
const add = (n, over = {}) => { const host = over.host || `10.8.0.${n}`; const r = BM.saveBmServer({ name: `s${n}`, host, port: 22, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', ...over }); assert.equal(r.ok, true, JSON.stringify(r)); if (!box.has(host)) box.set(host, SHARED); return r.server.id; };
const byRef = (n, acc, over) => { const id = add(n, over); assert.equal(BM.setBmServerCredRef(id, acc.id, { expectAddr: addrOf(raw(id)) }).ok, true); return id; };
const vm = (n, ip = `10.8.0.${n}`, vc = 'vcA') => { if (!box.has(ip)) box.set(ip, SHARED); return { id: `${vc}:vm-${n}`, vcenterId: vc, name: `vm${n}`, guestHostName: `vm${n}`, guestOS: 'Rocky Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', ipAddress: ip, host: 'esx1' }; };
const compose = (vms = []) => T.composeTargets({ kind: 'os', vms, vcenters: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }], execMap: new Map([['vcA', { where: 'local' }], ['vcB', { where: 'local' }]]), bm: BM.listBmServersRaw() });
const rowsOf = (names, vms = []) => compose(vms).filter((r) => names.includes(r.name));
async function ready(name, rows, { single = null, ...over } = {}) {   // single = 새 값 만들기의 인자(회차 본문에는 없는 칸이다)
  const op = await O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [SHARED], accounts: { linuxLogin: ['monitor'], winLogin: ['monitor'], root: false }, pilotCount: 5, splitShared: true, ...over }, { by: 'alice', _targets: { rows } });
  const p = await R.startPrecheck(op.id); await p.done; const plan = await R.makePlan(op.id, single || {}, { by: 'alice' }); assert.equal(plan.ok, true, JSON.stringify(plan)); return op;
}
const go = (op, over = {}) => quiet(async () => { const w = await R.startWave(op.id, { by: 'alice', ackAttention: true, ...over }); await w.done; return { ...w, op: await O.opRow(op.id) }; });
const stateOf = (op, key) => db.get('SELECT state FROM op_targets WHERE op_id = ? AND key = ?', op.id, key)?.state; const shared = async (op) => { const pv = await R.previewWave(op.id); return R.waveShared(pv.op, pv.rows); };
const stopped = (acc) => !!ST.accountStopFor(acc.id, KS.accountSecretVersion(KS.accountById(acc.id)));
/** 수집 한 번 — 서버마다 '전용'|'공통' + '통과'|'거부' 또는 막은 코드. 거부는 실제로 기록돼 계정을 멈춘다. */
async function poll(...ids) {
  const out = []; for (const s of REFS.withResolvedAuth(ids.map(raw), { feature: 'bm-storage' })) {
    if (s.authErrorCode) { out.push(s.authErrorCode); continue; } let ok = null;
    const r = await quiet(() => G.gateAccountLogin(s, async () => { ok = box.get(s.host) === s.password; return ok ? { ok: true } : { ok: false, authFailed: true }; }, { feature: 'bm-storage', rejected: (x) => x.authFailed === true, stopped: (code) => ({ ok: false, authErrorCode: code }) }));
    if (s.credAccountId && !r.authErrorCode) await quiet(() => OC.noteCredOutcome(s, { ok: !!r.ok, rejected: r.authFailed === true, feature: 'bm-storage', moved: REFS.leftAccount(s) }));
    out.push(ok === null ? r.authErrorCode : `${s.credAccountId ? '공통' : '전용'} ${ok ? '통과' : '거부'}`);
  } return out;
}
const asEdge = async (fn) => { const was = { ...config.agent }; Object.assign(config.agent, { centralUrl: `http://127.0.0.1:${srv.address().port}`, name: 'edge-a', centralToken: 'x' }); try { return await quiet(fn); } finally { Object.assign(config.agent, was); } };
const edgeRun = async (hosts, over = {}) => { const p = E.enqueueEdgeJob('edge-a', 'change', { credSync: true, split: true, targets: hosts.map((h) => ({ key: `x:${h}`, channel: 'ssh', family: 'linux', host: h, port: 22, want: ['monitor'], opts: {}, ...over })) }, { targets: Object.fromEntries(hosts.map((h) => [`x:${h}`, { tries: [{ account: 'monitor', value: SHARED }], rootTries: [], plan: { monitor: `New#${h}-abcDEF9` }, verify: [], via: null }])) }); await asEdge(() => W.runPwRotateWorkerOnce()); return p; };

test('S1 · S2 · S7 같은 서버의 등록이 여럿 — 함께 고른 VM · VM 만 고른 회차 · 같은 주소로 두 번 등록: 그 주소의 등록 항목 전부에 새 비밀번호가 적힌다', async () => {
  // VM 과 등록 항목이 같은 회차(VM 이 먼저 돈다)
  let acc = acct(); const a = byRef(1, acc); const b = byRef(2, acc); let op = await ready('둘 다', rowsOf(['vm1', 's1', 's2'], [vm(1)])); assert.equal((await shared(op)).n, 2); await go(op);
  assert.equal(stateOf(op, 'vm:vcA:vm-1'), 'changed'); assert.equal(stateOf(op, `bm:${a}`), 'mismatch', '전제 — 같은 서버라 옛 비밀번호가 더는 통하지 않는다'); assert.equal(raw(a).split.password, box.get('10.8.0.1')); assert.deepEqual(await poll(a, b), ['전용 통과', '전용 통과']); assert.equal(stopped(acc), false);
  // VM 만
  acc = acct(); const c = byRef(11, acc); const d = byRef(12, acc); op = await ready('VM 만', rowsOf(['vm11'], [vm(11)])); assert.equal((await shared(op)).n, 1); await go(op); assert.equal(raw(c).split.password, box.get('10.8.0.11')); assert.deepEqual(await poll(c, d), ['전용 통과', '공통 통과']); assert.equal(stopped(acc), false);
  // 같은 주소 두 번 — 뒤의 것은 대상에서 빠진다
  acc = acct(); const e = byRef(21, acc); const f = byRef(22, acc, { host: '10.8.0.21', mounts: ['/data'] }); const g = byRef(23, acc); op = await ready('중복', rowsOf(['s21', 's22'])); assert.equal((await shared(op)).n, 2); await go(op); assert.equal(stateOf(op, `bm:${f}`), 'excluded');
  for (const id of [e, f]) assert.equal(raw(id).split.password, box.get('10.8.0.21')); assert.deepEqual(await poll(e, f, g), ['전용 통과', '전용 통과', '공통 통과']); assert.equal(stopped(acc), false);
});

test('S-사이 VM 이 바뀐 뒤 등록 항목의 차례가 오기 전의 수집 — 이미 이 서버만의 비밀번호다', async () => {
  const acc = acct(); const a = byRef(31, acc); const b = byRef(32, acc); const op = await ready('사이', rowsOf(['vm31', ...Array.from({ length: 8 }, (_, i) => `vm${40 + i}`), 's31'], [vm(31), ...Array.from({ length: 8 }, (_, i) => vm(40 + i))])); let mid = null;
  ctl.on = async (t) => { if (!mid && t.key === 'vm:vcA:vm-47') { assert.notEqual(box.get('10.8.0.31'), SHARED, '전제 — 앞 묶음에서 이미 바뀌었다'); mid = await poll(a, b); } }; try { await go(op); if (!mid) await go(op); } finally { ctl.on = null; } assert.deepEqual(mid, ['전용 통과', '공통 통과']); assert.equal(stopped(acc), false);
});

test('주소만 같은 다른 서버를 덮지 않는다 — 법인이 다른 등록 항목은 건드리지 않는다 · 법인이 비어 있으면 바꾸기 전의 값과 같을 때만(같은 서버일 때만) 새 값을 적는다 · 엣지 담당 항목은 엣지의 일이다', async () => {
  const acc = acct(); const other = add(51, { host: '10.8.0.50', vcenterId: 'vcB', username: 'monitor', password: 'Other#Corp-1' }); const loose = add(52, { host: '10.8.0.50', vcenterId: '', username: 'monitor', password: 'Loose#Else-1' }); const same = add(53, { host: '10.8.0.50', vcenterId: '', username: 'monitor', password: SHARED }); const edge = add(54, { host: '10.8.0.50', agent: 'edge-a', username: 'monitor', password: SHARED });
  const op = await ready('이웃', rowsOf(['vm50'], [vm(50)])); await go(op); const now = box.get('10.8.0.50'); assert.notEqual(now, SHARED); assert.equal(raw(other).password, 'Other#Corp-1'); assert.equal(raw(loose).password, 'Loose#Else-1', '다른 서버의 비밀번호를 덮으면 되찾을 수 없다'); assert.equal(raw(same).password, now); assert.equal(raw(edge).password, SHARED);
  const t = db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, 'vm:vcA:vm-50').detail; assert.match(t, /같은 서버인지 확인하지 못함/); assert.ok(!t.includes('#')); void acc;
  // 새 값을 저장하지 못한 채 끝났을 때(디스크 가득) — ‘저장된 비밀번호를 직접 확인하라’ 고 다른 서버의 등록 항목을 가리키지 않는다
  const mine = add(48, { username: 'monitor', password: SHARED }); add(49, { host: '10.8.0.48', vcenterId: '', username: 'monitor', password: 'Loose#Else-2' }); const op2 = await ready('이웃 · 저장 실패', rowsOf(['vm48'], [vm(48)])); const REG = path.join(tmp, 'bm-storage.json'); const mv = fs.renameSync; let full = false;
  ctl.after = () => { full = true; }; fs.renameSync = (x, y) => { if (full && y === REG) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(x, y); }; try { await go(op2); } finally { fs.renameSync = mv; ctl.after = null; }
  assert.equal(raw(mine).password, SHARED, '전제'); const s = U.unsavedSummary(await U.unsavedOf(await O.opRow(op2.id))); assert.deepEqual([s.left, s.hand], [1, 0]);
});

test('같은 주소 · 다른 SSH 포트의 등록은 다른 서버다(포트로 갈라 쓰는 주소) — 한쪽을 바꿔도 다른 쪽의 비밀번호를 덮지 않는다', async () => {
  const acc = acct(); const a = add(55, { username: 'monitor', password: SHARED }); const b = byRef(56, acc, { host: '10.8.0.55', port: 2222 }); const c = add(57, { host: '10.8.0.55', port: 2223, username: 'monitor', password: SHARED });
  const op = await ready('포트', rowsOf(['s55'])); assert.equal((await shared(op)).n, 0); await go(op); assert.equal(stateOf(op, `bm:${a}`), 'changed'); assert.equal(raw(a).password, box.get('10.8.0.55')); assert.equal(raw(b).split, undefined); assert.equal(raw(c).password, SHARED);
});

test('잠든 줄(서버가 다른 계정 · 자기 비밀번호를 골라 지금 쓰이지 않는 것)도 이 서버 · 이 이름의 비밀번호다 — 바꾸면 함께 고쳐, 원래 계정을 다시 골랐을 때 새 비밀번호로 붙는다', async () => {
  const acc = acct(); const other = acct({ username: 'svc-other', password: 'Shared#Else-1' }); const asleep = (id) => assert.equal(BM.putBmServerSplits([{ sid: id, acct: acc.id, login: 'monitor', password: SHARED, expectAddr: addrOf(raw(id)) }]).ok, true); const pick = (id, a) => assert.equal(BM.setBmServerCredRef(id, a.id, { expectAddr: addrOf(raw(id)) }).ok, true);
  const a = byRef(58, acc); asleep(a); pick(a, other); const b = byRef(59, acc); asleep(b); assert.equal(BM.saveBmServer({ ...raw(b), split: undefined, credRef: '', keyRef: '', username: 'monitor', password: SHARED }).ok, true); for (const id of [a, b]) assert.equal(REFS.splitUse(raw(id)), 'idle', '전제');
  const op = await ready('잠든 줄', rowsOf(['s58', 's59'])); assert.equal((await shared(op)).n, 0); await go(op); assert.equal(raw(b).password, box.get('10.8.0.59')); assert.deepEqual([raw(a).split.password, raw(b).split.password], [box.get('10.8.0.58'), box.get('10.8.0.59')]); assert.equal(raw(a).credRef, other.id);
  for (const id of [a, b]) pick(id, acc); assert.deepEqual(await poll(a, b), ['전용 통과', '전용 통과']); assert.equal(stopped(acc), false);
});

test('한 주소를 두 대상이 바꾼다 — 뒤의 대상이 바뀌었는지 모르면, 앞의 대상이 분명히 못 바꿨어도 줄을 두고 간다', async () => {
  const acc = acct(); const a = byRef(60, acc); const rows = rowsOf(['s60', 'vm60'], [vm(60)]).sort((x) => (x.key.startsWith('bm:') ? -1 : 1)); const op = await ready('둘 가운데 하나', rows);
  ctl.how = (t) => (t.key.startsWith('bm:') ? 'fail' : 'mute'); try { await go(op); } finally { ctl.how = () => 'ok'; }
  assert.equal(stateOf(op, `bm:${a}`), 'failed', '전제'); assert.ok(['sent', 'verify-pending', 'check'].includes(stateOf(op, 'vm:vcA:vm-60')), stateOf(op, 'vm:vcA:vm-60')); assert.equal(raw(a).split?.password, SHARED); assert.deepEqual(await poll(a), ['전용 거부']); assert.equal(stopped(acc), false);
});

test('S4 도는 사이 다른 회차가 공통 계정의 비밀번호를 바꿨다 — 바꾸지 못한 서버를 공통 비밀번호로 되돌리지 않는다(새 공통 비밀번호는 이 서버의 것이 아니다)', async () => {
  const acc = acct(); const a = byRef(61, acc); const b = byRef(62, acc); const op = await ready('겹침', rowsOf(['s62'])); ctl.how = () => 'fail'; ctl.on = () => { box.set('10.8.0.61', 'Shared#New-2'); assert.equal(KS.saveAccount({ ...KS.accountById(acc.id), password: 'Shared#New-2' }, { by: 'own' }).ok, true); };
  try { await go(op); } finally { ctl.how = () => 'ok'; ctl.on = null; } assert.equal(stateOf(op, `bm:${b}`), 'failed'); assert.equal(raw(b).split.password, SHARED); assert.deepEqual(await poll(b, a), ['전용 통과', '공통 통과']); assert.equal(stopped(acc), false); assert.match((await O.opRow(op.id)).note || '', /이 서버만의 비밀번호가 남은 서버 1대/);
});

test('S4 단일 비밀번호 회차를 닫을 때의 공통 계정 갱신 — 이 서버만의 비밀번호를 쓰는 서버는 그 계정의 사용자로 세지 않는다', async () => {
  const acc = acct(); const a = byRef(63, acc); const own = byRef(64, acc); assert.equal(BM.putBmServerSplits([{ sid: own, acct: acc.id, login: 'monitor', password: 'Own#Only-1', expectAddr: addrOf(raw(own)) }]).ok, true); box.set('10.8.0.64', 'Own#Only-1'); const V = 'Zx9#Single-Value-2026a';
  const op = await ready('단일', rowsOf(['s63']), { method: 'single', singleScope: 'all', splitShared: false, single: { single: { values: { '*': V } } } }); await go(op); const seen = [];
  const r = await quiet(() => C.syncSharedForOp(op.id, { by: 'own', _deps: { saveAccountChecked: async ({ input, verifyServerId }) => { seen.push(verifyServerId); return KS.saveAccount({ ...KS.accountById(acc.id), password: input.password }, { by: 'own' }); } } }));
  assert.equal(r.accounts.updated, 1, JSON.stringify(r)); assert.deepEqual(seen, [a]); assert.deepEqual(await poll(a, own), ['공통 통과', '전용 통과']); assert.equal(raw(own).split.password, 'Own#Only-1');
});

test('S5 정지된 공통 계정 — 바꾼 뒤의 저장이 실패해도(디스크 가득) 공통 비밀번호로 돌아가지 않는다 · 재검증이 새 값을 적는다 · 재개해도 멈추지 않는다', async () => {
  const acc = acct(); const a = byRef(71, acc); const o = byRef(72, acc); assert.equal(ST.setAccountStop(acc.id, { server: 's71', version: KS.accountSecretVersion(KS.accountById(acc.id)) }).ok, true); const op = await ready('정지 · 저장 실패', rowsOf(['s71'])); const REG = path.join(tmp, 'bm-storage.json'); const mv = fs.renameSync; let full = false;
  ctl.after = () => { full = true; }; fs.renameSync = (x, y) => { if (full && y === REG) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(x, y); }; try { await go(op); } finally { fs.renameSync = mv; ctl.after = null; }
  assert.equal(raw(a).split.password, SHARED, '전제 — 새 값을 적지 못했다'); assert.equal(U.unsavedSummary(await U.unsavedOf(await O.opRow(op.id))).left, 1); assert.equal(ST.clearAccountStop(acc.id, { by: 'own' }).ok, true); assert.deepEqual(await poll(o, a, o), ['공통 통과', '전용 거부', '공통 통과'], '틀려도 이 서버만의 일이다'); assert.equal(stopped(acc), false);
  await quiet(async () => { const v = await R.startVerify(op.id, { re: true, by: 'alice' }); await v.done; }); assert.equal(raw(a).split.password, box.get('10.8.0.71')); assert.equal(U.unsavedSummary(await U.unsavedOf(await O.opRow(op.id))).left, 0);
});

test('복원 · 이전 판으로 줄이 사라진 뒤 — 재검증이 이 서버만의 비밀번호를 다시 둔다(원장의 값으로 로그인을 확인하고)', async () => {
  const acc = acct(); const a = byRef(75, acc); const op = await ready('줄이 사라짐', rowsOf(['s75'])); await go(op); const now = box.get('10.8.0.75'); assert.equal(BM.dropBmServerSplit(a, { expect: { acct: acc.id, at: raw(a).split.at } }).ok, true); assert.equal(raw(a).split, undefined);
  assert.equal(U.unsavedSummary(await U.unsavedOf(await O.opRow(op.id))).back, 1, '바꾸기 전의 값으로 돌아간 서버로 센다 — 재검증이 다시 저장할 수 있다고 안내한다'); await quiet(async () => { const v = await R.startVerify(op.id, { re: true, by: 'alice' }); await v.done; }); assert.equal(raw(a).split.password, now); assert.equal(raw(a).credRef, acc.id); assert.deepEqual(await poll(a), ['전용 통과']);
});

test('줄이 사라진 뒤의 재검증 — 법인 엣지도 같다: 바꾸기 전의 공통 비밀번호로 붙는 서버에만 다시 둔다(그 사이 공통 비밀번호가 바뀌었거나 지문 열쇠가 없으면 두지 않는다) · 중앙은 사람이 새 공통 비밀번호를 넣은 서버를 세지 않는다', async () => {
  const L = await import('../src/pwrotate/ledger.js'); const acc = acct(); const a = byRef(76, acc); const KEY = 'k'.repeat(43); const V = 'New#edge-76-abcD'; box.set('10.8.0.76', V); const t = { key: 'x:76', channel: 'ssh', family: 'linux', host: '10.8.0.76', port: 22 };
  const again = (over, more = {}) => C.syncEdgeStored({ mode: 'verify', enabled: true, split: true, markKey: KEY, targets: [t], results: [{ key: t.key, state: 'changed', accounts: [{ account: 'monitor', state: 'changed' }] }], secrets: { [t.key]: { verify: [{ account: 'monitor', value: V }], over: { monitor: over } } }, ...more });
  let r = await quiet(() => again([L.edgeMark(KEY, 'Other#Old-1')])); assert.deepEqual([r.updated, r.unsaved.length], [0, 0]); assert.equal(raw(a).split, undefined, '지나온 값이 아니다 — 사람이 새로 넣은 공통 비밀번호일 수 있다');
  r = await quiet(() => again([L.edgeMark(KEY, SHARED)], { markKey: '' })); assert.equal(raw(a).split, undefined); r = await quiet(() => again([L.edgeMark(KEY, SHARED)], { split: false })); assert.equal(raw(a).split, undefined, '나누지 않는 회차는 줄을 만들지 않는다');
  r = await quiet(() => again([L.edgeMark(KEY, SHARED)])); assert.deepEqual([r.updated, r.failed, r.unsaved.length], [1, 0, 0]); assert.equal(raw(a).split.password, V); assert.deepEqual(await poll(a), ['전용 통과']);
  // 회차에서 끝까지 — 재검증 묶음에도 나누는 회차임을 싣고, 덮어도 되는 값의 지문은 원장이 준다
  const b = byRef(77, acc); const op = await ready('엣지 재검증', rowsOf(['s77'])); await go(op); assert.equal(BM.dropBmServerSplit(b, { expect: { acct: acc.id, at: raw(b).split.at } }).ok, true); db.run("UPDATE op_targets SET exec = 'edge:edge-a' WHERE op_id = ?", op.id);
  await quiet(async () => { wire.length = 0; const v = await R.startVerify(op.id, { re: true, by: 'alice' }); let end = false; v.done.finally(() => { end = true; }); for (let i = 0; i < 50 && !end; i += 1) { await asEdge(() => W.runPwRotateWorkerOnce()); await new Promise((ok) => setTimeout(ok, 20)); } await v.done; }); assert.equal(raw(b).split?.password, box.get('10.8.0.77')); assert.equal(stateOf(op, `bm:${b}`), 'changed'); assert.deepEqual(wire.map((o) => [o.kind || o.mode, (o.args || o).split]), [['verify', true]], '엣지는 이 표지가 있어야 사라진 줄을 다시 둔다');
  // 중앙 — 공통 비밀번호를 사람이 새로 넣었으면(이 서버가 지나온 값이 아니다) 되돌아간 것이 아니다
  const acc2 = acct(); const c = byRef(78, acc2); const op2 = await ready('새 공통 값', rowsOf(['s78'])); await go(op2); assert.equal(BM.dropBmServerSplit(c, { expect: { acct: acc2.id, at: raw(c).split.at } }).ok, true); assert.equal(KS.saveAccount({ ...KS.accountById(acc2.id), password: 'Human#Newer-3' }, { by: 'own' }).ok, true);
  assert.deepEqual(U.unsavedSummary(await U.unsavedOf(await O.opRow(op2.id))).lines, []); await quiet(async () => { const v = await R.startVerify(op2.id, { re: true, by: 'alice' }); await v.done; }); assert.equal(raw(c).split, undefined);
});

test('S6 법인 엣지 — 같은 주소가 두 번 등록돼 있으면 둘 다 새 비밀번호를 적는다(예전에는 ‘여럿’ 이라며 건너뛰어 옛 공통 비밀번호가 나갔다) · 엣지 등록부에 없는 이름이면 회신에 남는다(한계 — 이름과 IP 를 견주지 못한다)', async () => {
  const acc = acct(); const a = byRef(81, acc); const b = byRef(82, acc, { host: '10.8.0.81', mounts: ['/data'] }); const c = byRef(83, acc); let r = await edgeRun(['10.8.0.81']); assert.equal(r.ok, true); assert.deepEqual([r.result.credsync.updated, r.result.credsync.split, r.result.credsync.skipped], [2, 2, 0]);
  for (const id of [a, b]) assert.equal(raw(id).split.password, 'New#10.8.0.81-abcDEF9'); assert.deepEqual(await poll(a, b, c), ['전용 통과', '전용 통과', '공통 통과']); assert.equal(stopped(acc), false);
  box.set('srv-1.corp', SHARED); r = await edgeRun(['srv-1.corp']); assert.deepEqual([r.result.credsync.updated, r.result.credsync.reasons], [0, { 'not-found': 1 }]);
});

test('S9 도는 사이 그 공통 계정을 지우지 못한다(계정 지정이 그대로라 쓰는 서버로 세어진다) · C8 나눈 서버에 엣지 담당을 정하면 이 포탈은 접속하지 않는다', async () => {
  const acc = acct(); const a = byRef(91, acc); const op = await ready('계정 지움', rowsOf(['s91'])); let del = null; ctl.how = () => 'fail'; ctl.on = () => { del = REFS.deleteAccountIfUnused(acc.id); }; try { await go(op); } finally { ctl.how = () => 'ok'; ctl.on = null; }
  assert.equal(del.code, 'in-use'); assert.equal(raw(a).split, undefined); assert.deepEqual(await poll(a), ['공통 통과']);
  const b = byRef(92, acc); await go(await ready('엣지로', rowsOf(['s92']))); assert.ok(raw(b).split); assert.equal(BM.saveBmServer({ ...raw(b), password: '', agent: 'edge-a' }).ok, true); const [s] = REFS.withResolvedAuth([raw(b)], { feature: 'bm-storage' }); assert.equal(!!s.password && !s.authErrorCode && !s.agent, false, '빈 비밀번호 작업도, 이 포탈의 접속도 만들지 않는다');
});

test('C2 · C6 처음 등록에 쓴 CSV 를 한 줄 더해 다시 올리기 · 나누기 전에 연 편집 창의 저장 — 바꾼 비밀번호가 그대로다(서버의 계정 이름 · 지정이 바뀌지 않았으므로 달라진 것이 없다)', async () => {
  const RUN = await import('../src/bmusage/onboard/onboardRun.js'); const acc = acct({ name: 'ops-common' }); const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note'; const line = (n) => `c${n},KR-SEL,,,,10.8.1.${n},,ops-common,,central,/,,`; const D = await RUN.defaultOnboardDeps();
  const ctx = () => RUN.buildOnboardCtx({ D, corps: [{ id: 'vcA', name: 'KR-SEL' }], isEdge: false, myCorps: [], edgeOf: () => null, rttOf: () => null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }).ctx; for (const n of [1, 2, 3]) box.set(`10.8.1.${n}`, SHARED);
  const up = async (ls) => { const x = await RUN.analyzeUpload(Buffer.from(`${[HDR, ...ls].join('\r\n')}\r\n`), { ctx: ctx() }); const y = await quiet(() => RUN.applyOnboard(x.rows, { D, by: 'own' })); assert.equal(y.ok, true, JSON.stringify(y)); return x.rows.map((r) => r.action); }; assert.deepEqual(await up([line(1), line(2)]), ['new', 'new']);
  const id = (n) => BM.listBmServers().find((s) => s.name === `c${n}`).id; const form = BM.listBmServers().find((s) => s.id === id(1)); await go(await ready('CSV', rowsOf(['c1']))); const now = box.get('10.8.1.1'); assert.equal(raw(id(1)).split.password, now);
  assert.deepEqual(await up([line(1), line(2), line(3)]), ['unchanged', 'unchanged', 'new']); assert.equal(BM.listBmServers().filter((s) => s.host === '10.8.1.1').length, 1); assert.deepEqual(await poll(id(1), id(2), id(3)), ['전용 통과', '공통 통과', '공통 통과']);
  assert.equal(BM.saveBmServer({ ...form, name: '새 이름', password: '' }).ok, true); assert.equal(raw(form.id).name, '새 이름'); assert.deepEqual(await poll(form.id), ['전용 통과']); assert.equal(stopped(acc), false);
});

test('C1 엣지 등록 배포를 다시 적용 — 엣지가 바꾼 서버의 비밀번호가 그대로다', async () => {
  const EA = await import('../src/bmusage/onboard/edgeApply.js'); const acc = acct({ name: 'edge-ops' }); const rowOf = (n) => ({ name: `e${n}`, agent: 'edge-a', corp: 'vcA', serviceTag: `TAGE${n}`, idracHost: '', idracCred: '', osHost: `10.8.2.${n}`, osPort: 22, osCred: 'edge-ops', osUser: '', osKey: '', mounts: ['/'], enabled: true, note: '', cls: '', apps: [], role: '', bindOk: true }); for (const n of [1, 2, 3]) box.set(`10.8.2.${n}`, SHARED);
  const apply = (rows, sig) => asEdge(() => EA.applyEdgeDeployment(rows, { sig, corps: [{ id: 'vcA', name: 'KR-SEL' }], myCorps: ['vcA'], currentTargets: async () => ({ targets: [], skipped: [] }) })); assert.equal((await apply([rowOf(1), rowOf(2)], 'sig-1')).ok, true); const id = (n) => BM.listBmServers().find((s) => s.name === `e${n}`).id;
  assert.equal((await edgeRun(['10.8.2.1'])).result.credsync.updated, 1); assert.equal((await apply([rowOf(1), rowOf(2), rowOf(3)], 'sig-2')).ok, true); assert.equal(raw(id(1)).split.password, box.get('10.8.2.1')); assert.deepEqual(await poll(id(1), id(2), id(3)), ['전용 통과', '공통 통과', '공통 통과']); assert.equal(stopped(acc), false);
});

test('도는 동안의 표시 — 바꾸는 중인 서버는 ‘공통 비밀번호로 되돌리기’ 를 받지 않는다(묶음이 끝나면 풀린다 · 나누지 않는 단일 회차도)', async () => {
  const acc = acct(); const a = byRef(95, acc); const b = byRef(96, acc); const seen = []; ctl.on = (t) => seen.push([t.host, S.splitBusy(a), S.splitBusy(b)]);
  try { await go(await ready('표시', rowsOf(['s95']))); const one = await ready('표시 단일', rowsOf(['s96']), { method: 'single', singleScope: 'all', splitShared: false, single: { single: { values: { '*': 'Zx9#Single-Value-2026b' } } } }); await go(one); } finally { ctl.on = null; }
  assert.deepEqual(seen, [['10.8.0.95', true, false], ['10.8.0.96', false, true]]); assert.deepEqual([S.splitBusy(a), S.splitBusy(b)], [false, false]);
  const free = await S.holdServers([{ key: `bm:${a}`, host: '10.8.0.95', channel: 'ssh', port: 22 }]); const free2 = await S.holdServers([{ key: `bm:${a}`, host: '10.8.0.95', channel: 'ssh', port: 22 }]); free(); free(); assert.equal(S.splitBusy(a), true, '두 묶음이 겹치면 나중 것이 끝날 때까지'); free2(); assert.equal(S.splitBusy(a), false);
  await edgeRun(['10.8.0.95']).catch(() => null); assert.equal(S.splitBusy(a), false, '엣지 워커도 푼다');
});

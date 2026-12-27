/**
 * v3.123 S11(2차) — 같은 법인의 RMA 인스턴스가 둘(주 · 예비)일 때, 예비가 인증 거부로 멈춘 예약 SSH 점검을 사람이 푸는 길.
 *
 * 결함(재현): 정지 기억은 인스턴스마다 메모리에 있는데 통합 계정 관리의 연결 테스트는 늘 주 인스턴스가 돌렸다 — 몇 번을 통과해도 예비의 점검은 멈춘 채였고(비밀을 바꾸거나
 *   RMA 를 다시 시작해야 풀렸다), 회신은 '연결 테스트가 통과할 때 풀립니다' 라고 했다.
 * 인스턴스마다 스레드 하나에서 실제 agent.js 를 돌리고(정지 기억은 모듈마다 하나라 한 스레드에 둘을 둘 수 없다), 중앙은 실제 라우터(폴 · 계정 브로커 · 결과 회신 · 연결 테스트)다.
 * 가짜는 SSH 서버뿐이고 모두 이 프로세스 안(127.0.0.1)에 있다.
 */
import './_isolateConfig.js';   // 첫 import — 직접 돌려도 실제 server/config 에 쓰지 않는다
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import express from 'express';

process.env.SSH_HOSTKEY_POLICY = 'observe';   // 가짜 sshd 의 키(관찰 모드 — 승인 없이 붙는다)
process.env.CENTRAL_TOKEN = 'shared-token-for-two-inst-0000000000000000';
const { Server, utils } = createRequire(import.meta.url)('ssh2');

/* ── 가짜 sshd ── */
const sd = { pw: '', wrong: 0 };
const sshd = new Server({ hostKeys: [utils.generateKeyPairSync('ecdsa', { bits: 256 }).private] }, (c) => {
  c.on('authentication', (x) => { if (x.method !== 'password') return x.reject(['password']); if (x.password === sd.pw) return x.accept(); sd.wrong += 1; return x.reject(['password']); })
    .on('ready', () => c.on('session', (a) => a().on('exec', (ac) => { const s = ac(); s.write('RMA-CRED-OK\n'); s.exit(0); s.end(); }))).on('error', () => {});
});
await new Promise((r) => sshd.listen(0, '127.0.0.1', r));
const HOST = '127.0.0.1'; const PORT = sshd.address().port;

/* ── 중앙 — 실제 라우터 ── */
const J = await import('../src/rma/jobs.js');
const S = await import('../src/rma/schedules.js');
const C = await import('../src/security/credentialStore.js');
const { setAgentMode } = await import('../src/rma/settings.js');
const { setRmaPassword } = await import('../src/rma/agentSecrets.js');
const { latestResults, _resetTestResults } = await import('../src/rma/testResults.js');
const { buildCommand } = await import('../src/rma/commands.js');
const { issueAgentToken } = await import('../src/central/agentTokens.js');
const { centralRouter } = await import('../src/routes/central.js');
const { registerCredentials } = await import('../src/routes/api/credentials.js');
const app = express(); app.use(express.json({ limit: '5mb' })); app.use('/api/central', centralRouter);
const api = express.Router(); registerCredentials(api); app.use('/api', (req, _res, next) => { req.user = { username: 'adm', role: 'admin' }; next(); }, api);
const web = app.listen(0, HOST); await new Promise((r) => web.once('listening', r)); const BASE = `http://${HOST}:${web.address().port}`;
const AGENT = 'edge-two'; const { token } = issueAgentToken(AGENT);

/* ── RMA 인스턴스 — 스레드 하나에 실제 agent.js 하나 ── */
const CODE = `const { parentPort, workerData } = require('node:worker_threads'); console.log = () => {};
Promise.all(workerData.map((u) => import(u))).then(([A, T]) => {
  const run = { poll: () => A.pollOnce(), reset: () => { T._resetSshLoginsForTest(); }, tick: async () => { const n = A._outboxForTest().length; await A.tickSchedule(Date.now() + 3_600_000); return A._outboxForTest().slice(n); } };
  parentPort.on('message', async ({ id, what }) => { let m; try { m = { id, v: await run[what]() }; } catch (e) { m = { id, err: String(e && e.message) }; } parentPort.postMessage(m); });
  parentPort.postMessage({ id: 0 });
});`;
const made = [];
const instance = (name, env = {}) => new Promise((ready, fail) => {
  const w = new Worker(CODE, { eval: true, workerData: ['agent', 'testRunner'].map((f) => new URL(`../src/rma/${f}.js`, import.meta.url).href),
    env: { ...process.env, CENTRAL_URL: BASE, CENTRAL_TOKEN: token, AGENT_NAME: AGENT, RMA_INSTANCE: name, RMA_ALLOW_SSH: 'true', RMA_SSH_TARGETS: HOST, RMA_PASSWORD: '', ...env } });
  made.push(w); let seq = 0; const waiting = new Map(); const call = (what) => new Promise((ok, no) => { seq += 1; waiting.set(seq, { ok, no }); w.postMessage({ id: seq, what }); });
  w.on('error', fail); w.on('message', ({ id, v, err }) => { if (!id) return ready({ name, call, tick: async () => (await call('tick'))[0] }); const p = waiting.get(id); waiting.delete(id); return err ? p.no(new Error(err)) : p.ok(v); });
});
const [a, b] = await Promise.all([instance('rma-a'), instance('rma-b')]);
after(async () => { await Promise.all(made.map((w) => w.terminate())); web.close(); web.closeAllConnections?.(); sshd.close(); });
beforeEach(async () => {
  Object.assign(sd, { pw: '', wrong: 0 }); J._resetRma(); S._resetSchedules(); for (const x of S.scheduleFor(AGENT).tests) S.removeScheduleItem(AGENT, x.id); _resetTestResults(); setRmaPassword(AGENT, ''); setAgentMode(AGENT, { mode: 'active-backup', primary: 'rma-a' });
  await Promise.all([a.call('reset'), b.call('reset')]);
});

/** 폴 한 번씩 — 받을 잡이 없으면 롱폴을 곧바로 놓아준다. */
const poll = async (...list) => { let done = false; const all = Promise.all(list.map((i) => i.call('poll'))).finally(() => { done = true; }); while (!done) { J.releaseAllWaiters(); await new Promise((r) => { setTimeout(r, 10); }); } await all; };
const V1 = 'Val#One-two-inst'; const V2 = 'Val#Two-two-inst'; const STOPPED = /멈춘 상태/;
const cred = (over = {}) => C.saveCredential({ name: `계정 ${Math.random().toString(36).slice(2, 8)}`, kind: 'password', username: 'root', password: V1, hosts: '*', agents: '*', ...over }, { actor: 'adm' });
const check = (on, c, over = {}) => S.upsertScheduleItem(AGENT, { name: `점검 ${on.name}`, test: 'ssh', args: { host: HOST, port: PORT, credentialId: c.id, command: 'true' }, intervalSec: 60, instance: on.name, ...over });
/** 멈춘 상태를 만든다 — 서버의 비밀번호가 저장 계정과 다른 동안 on 의 인스턴스마다 점검 하나가 거부로 멈추고, 그 회신을 중앙이 받았다. 돌려주는 것: 저장 계정. */
async function stopOn(on, both = [a, b]) {
  const c = cred(); for (const i of on) check(i, c); sd.pw = V2; await poll(...both);
  for (const i of on) {
    const [first, again] = [(await i.tick()).reply, (await i.tick()).reply]; assert.match(first, /SSH 인증 실패/); assert.match(again, STOPPED);
    const way = (r) => r.split('니다. ').slice(1).join('니다. '); assert.match(way(first), /자동으로 다시 점검/); assert.equal(way(first), way(again), '푸는 길은 처음 거부된 때나 그 뒤나 같은 말이다'); assert.ok(first.length < 500 && again.length < 500, '중앙은 500자에서 자른다');
  }
  assert.equal(sd.wrong, on.length, '인스턴스마다 틀린 로그인 한 번'); await poll(...both); return c;
}
/** 통합 계정 관리의 연결 테스트 단추. */
const press = async (c, body = {}) => { const r = await fetch(`${BASE}/api/tools/credentials/${c.id}/test`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: AGENT, host: HOST, port: PORT, ...body }) }); assert.equal(r.status, 200); return r.json(); };
const history = () => J.listHistory({ agent: AGENT }).map((h) => ({ instance: h.instance, ok: h.ok, label: h.label, user: h.user }));

test('S11-2 ① 예비 인스턴스가 멈춘 점검 — 서버를 고치고 연결 테스트를 한 번 누르면 그 인스턴스가 접속하고 다음 주기에 다시 통한다 · 풀린 뒤에는 예전처럼 주 인스턴스가 받는다', { timeout: 60_000 }, async () => {
  const c = await stopOn([b]); assert.match(latestResults({ agent: AGENT })[0].reply, /연결 테스트\(.*자동으로 다시 점검합니다\(옛 값이 최대 10분 남습니다\)/, '화면이 안내하는 길');
  sd.pw = V1; const t = await press(c); assert.equal(t.target, 'rma-b', '멈춘 점검이 있는 인스턴스로 간다'); await poll(a, b);
  const j = J.getJob(t.reqId); assert.deepEqual([j.state, j.instance, j.result?.ok], ['done', 'rma-b', true], j.result?.reason); assert.equal((await b.tick()).status, 'ok'); assert.equal(sd.wrong, 1); assert.equal(history().length, 1, '이을 곳이 없다');
  await poll(a, b); assert.equal((await press(c)).target, 'rma-a');
});

test('S11-2 ② 둘 다 멈췄으면 — 한 번 누름으로 둘 다 풀린다: 하나가 통과하면 나머지에서도 한 번 이어 확인한다(누른 사람 이름 · 이어 확인했다는 이름표) · 그 뒤로는 잇지 않는다', { timeout: 60_000 }, async () => {
  const c = await stopOn([a, b]); sd.pw = V1; const t = await press(c); await poll(a, b); await poll(a, b);
  const h = history(); assert.deepEqual(h.map((x) => [x.instance, x.ok, x.user]).sort(), [['rma-a', true, 'adm'], ['rma-b', true, 'adm']]); assert.deepEqual(h.map((x) => /멈춘 점검 확인/.test(x.label)), [true, false], '나중 것(앞에 온다)이 이어 간 확인이다'); assert.equal(J.getJob(t.reqId).label.includes('멈춘 점검 확인'), false);
  assert.deepEqual([(await a.tick()).status, (await b.tick()).status], ['ok', 'ok']); assert.equal(sd.wrong, 2); await poll(a, b); await poll(a, b); assert.equal(history().length, 2);
});

test('S11-2 ②-2 서버가 아니라 저장 계정을 고쳤을 때도 한 번 누름으로 둘 다 풀린다 — 인스턴스마다 캐시에 남은 옛 값(기본 10분)을 기다리지 않는다', { timeout: 60_000 }, async () => {
  const c = await stopOn([a, b]); assert.match((await a.tick()).reply, STOPPED); C.saveCredential({ ...c, password: V2 }, { actor: 'adm' });
  await press(c); await poll(a, b); await poll(a, b); assert.deepEqual(history().map((x) => x.ok), [true, true]); assert.deepEqual([(await a.tick()).status, (await b.tick()).status], ['ok', 'ok']); assert.equal(sd.wrong, 2);
});

test('S11-2 ③ 서버를 아직 고치지 않았으면 — 틀린 로그인은 누름마다 한 번이고 잇지 않는다 · 다음 누름은 다른 인스턴스로 간다(한 곳만 늘 거부되는 구성에서도 다른 쪽이 풀린다)', { timeout: 60_000 }, async () => {
  const c = await stopOn([a, b]); const t1 = await press(c); await poll(a, b); await poll(a, b); assert.equal(sd.wrong, 3); assert.equal(history().length, 1);
  const r1 = J.getJob(t1.reqId).result; assert.equal(r1.ok, false); assert.ok(r1.reason.startsWith('SSH 인증 실패') && r1.reason.includes(`RMA 인스턴스 ${t1.target} 에서 접속`), `어디서 접속했는지 말한다: ${r1.reason}`);
  sd.pw = V1; const t2 = await press(c); assert.notEqual(t2.target, t1.target); assert.deepEqual([t1.target, t2.target].sort(), ['rma-a', 'rma-b']);
});

test('S11-2 ④ 인스턴스를 지정한 실행 · 그 밖의 원격 명령은 배정도 그대로고 이어 가지도 않는다 · 다른 대상 · 다른 계정의 연결 테스트도 그대로다', { timeout: 60_000 }, async () => {
  const c = await stopOn([b]); sd.pw = V1; assert.equal((await press(c, { instance: 'rma-a' })).target, 'rma-a'); assert.equal((await press(c, { host: '10.0.0.9' })).target, 'rma-a'); assert.equal((await press(c, { port: 2222 })).target, 'rma-a'); assert.equal((await press(cred())).target, 'rma-a');
  J._resetRma(); await poll(a, b); const cmd = buildCommand('ssh-exec', { host: HOST, port: PORT, credentialId: c.id, command: 'uptime' }, {}); const r = J.enqueueJob(AGENT, { cmd: 'ssh-exec', args: cmd.args, timeoutMs: cmd.timeoutMs }, { user: 'adm' }); assert.equal(r.target, 'rma-a');
  await poll(a, b); await poll(a, b); assert.deepEqual(history().map((x) => [x.instance, x.ok]), [['rma-a', true]]); assert.match((await b.tick()).reply, STOPPED);
  await poll(a, b); await press(c, { instance: 'rma-a' }); await poll(a, b); await poll(a, b); assert.equal(history().length, 2, '인스턴스를 지정한 시험은 그 인스턴스만 돈다'); assert.match((await b.tick()).reply, STOPPED);
});

test('S11-2 ⑤ 서명하는 법인(RMA 비밀번호)에서도 이어 가는 확인이 엣지의 서명 검사를 통과한다', { timeout: 60_000 }, async () => {
  setRmaPassword(AGENT, 'pw-two-inst'); const [sa, sb] = await Promise.all([instance('rma-a', { RMA_PASSWORD: 'pw-two-inst' }), instance('rma-b', { RMA_PASSWORD: 'pw-two-inst' })]);
  const c = await stopOn([sa, sb], [sa, sb]); sd.pw = V1; await press(c); await poll(sa, sb); await poll(sa, sb);
  assert.deepEqual(history().map((x) => [x.instance, x.ok]).sort(), [['rma-a', true], ['rma-b', true]]); assert.deepEqual([(await sa.tick()).status, (await sb.tick()).status], ['ok', 'ok']);
});

test('S11-2 ⑥ 원격 SSH 실행을 막아 둔 엣지 — 연결 테스트로는 풀 수 없으므로 그 길을 안내하지 않고(다시 시작) 중앙도 그리로 보내지 않는다 · 저장 계정을 고치면 캐시가 끝난 뒤 저절로 다시 점검한다(안내한 그대로)', { timeout: 60_000 }, async () => {
  const [, sb] = await Promise.all([a.call('reset'), instance('rma-b', { RMA_DISABLED_COMMANDS: 'ssh-exec', RMA_CRED_CACHE_MS: '1' })]); const c = await stopOn([sb], [a, sb]); const { reply } = latestResults({ agent: AGENT })[0];
  assert.doesNotMatch(reply, /연결 테스트\(/); assert.match(reply, /다시 시작/); assert.match(reply, /고치면 자동으로 다시 점검합니다\(옛 값이 최대 1분 남습니다\)/, '시간은 이 엣지의 캐시 시간에서'); assert.equal((await press(c)).target, 'rma-a');
  assert.match((await sb.tick()).reply, STOPPED); C.saveCredential({ ...c, password: V2 }, { actor: 'adm' }); assert.equal((await sb.tick()).status, 'ok'); assert.equal(sd.wrong, 1);
});

test('S11-2 ⑦ 엣지가 보낸 정지 목록은 정제한다 — 배열이 아니거나 모양이 틀려도 폴이 살아 있고 상한이 있다 · 조회 응답에 새지 않는다 · 오프라인이 된 인스턴스로는 보내지 않는다 · 보내지 않는 옛 엣지는 예전 그대로', () => {
  const c = cred(); const spec = { cmd: 'ssh-exec', args: { host: 'Srv-1.corp', port: 22, credentialId: c.id, command: 'echo RMA-CRED-OK; id -un; uname -n' } }; const stop = { credentialId: c.id, host: 'srv-1.CORP', port: 22 }; const now = Date.now();
  const target = (sshStops, at = now) => { J._resetRma(); J.noteHeartbeat(AGENT, 'rma-a', {}); assert.equal(J.noteHeartbeat(AGENT, 'rma-b', { sshStops }).ok, true); return J.enqueueJob(AGENT, spec, { now: at }).target; };
  assert.equal(target([stop]), 'rma-b', '이름의 대소문자는 가리지 않는다'); for (const bad of [undefined, null, 'x', 7, {}, { length: 3 }, [null, 1, 'x', [], {}, { credentialId: {}, host: [], port: {} }]]) assert.equal(target(bad), 'rma-a', JSON.stringify(bad));
  assert.equal(target([null, 'x', stop]), 'rma-b'); assert.equal(target([...Array.from({ length: 500 }, (_, i) => ({ ...stop, host: `h${i}` })), stop]), 'rma-a', '상한 500'); assert.equal(target([{ ...stop, host: `${'x'.repeat(100_000)}` }]), 'rma-a');
  J._resetRma(); J.noteHeartbeat(AGENT, 'rma-a', {}); J.noteHeartbeat(AGENT, 'rma-b', { sshStops: [{ ...stop, credentialId: '' }] }); assert.equal(J.enqueueJob(AGENT, { cmd: 'ssh-exec', args: { ...spec.args, credentialId: '' } }).target, 'rma-a', '1회 입력 계정에는 멈춘 점검이 없다');
  assert.equal(target([stop]), 'rma-b'); assert.doesNotMatch(JSON.stringify(J.listRmaAgents()), /srv-1|sshStops/i); assert.notEqual(target([stop], now + J.HEARTBEAT_STALE_MS + 60_000), 'rma-b');
});

test('S11-2 ⑦-2 끈 점검은 연결 테스트를 끌어가지 않는다 — 그 인스턴스에서는 늘 거부되는 구성이면 점검을 꺼서 예전처럼 주 인스턴스로 보낸다 · 다시 켜면 돌아온다', { timeout: 60_000 }, async () => {
  const c = await stopOn([b]); const [row] = S.scheduleFor(AGENT).tests; const turn = async (enabled) => { S.upsertScheduleItem(AGENT, { ...row, enabled }); await poll(a, b); await poll(a, b); return (await press(c)).target; };
  assert.equal(await turn(false), 'rma-a'); assert.equal(await turn(true), 'rma-b');
});

test('S11-2 ⑧ 늦게 온 결과 · 실패한 결과 · 이어 간 확인의 결과로는 잇지 않는다 · 대기가 꽉 차도 결과는 반영된다', () => {
  const c = cred(); const args = { host: HOST, port: PORT, credentialId: c.id, command: 'echo RMA-CRED-OK; id -un; uname -n' }; const spec = { cmd: 'ssh-exec', args, timeoutMs: 30_000, label: '계정 연결 테스트(x)' }; const stop = [{ credentialId: c.id, host: HOST, port: PORT }];
  const beat = () => { J._resetRma(); for (const i of ['rma-a', 'rma-b', 'rma-c']) J.noteHeartbeat(AGENT, i, { sshStops: stop }); }; const left = () => ['rma-a', 'rma-b', 'rma-c'].map((i) => J.takeJobs(AGENT, i).map((j) => j.reqId)).flat(); const OK = { ok: true, exitCode: 0, stdout: 'RMA-CRED-OK\n' };
  const one = () => { beat(); const { reqId, target } = J.enqueueJob(AGENT, spec, { user: 'adm' }); assert.equal(J.takeJobs(AGENT, target)[0].reqId, reqId); return reqId; };
  let id = one(); assert.equal(J.setJobResult(id, OK), true); const next = left(); assert.equal(next.length, 2, '나머지 둘에 한 번씩'); assert.equal(J.setJobResult(id, OK), false); for (const x of next) J.setJobResult(x, OK); assert.deepEqual(left(), [], '이어 간 확인은 또 잇지 않는다');
  id = one(); J.setJobResult(id, { ok: false, exitCode: null, reason: 'SSH 인증 실패(계정/비밀번호/키 확인)' }); assert.deepEqual(left(), []); id = one(); J.setJobResult(id, { ok: false, exitCode: 1 }); assert.equal(left().length, 2, '명령이 실패해도 로그인은 통했다');
  id = one(); J.reapClaims(Date.now() + 3_600_000); assert.equal(J.setJobResult(id, OK), true, '늦게 온 실제 결과'); assert.deepEqual(left(), []);
  // 서명 없이 승인된 시험은 그 뒤에 비밀번호가 등록돼도 서명해 주지 않는다 · 배정받은 인스턴스가 끊겨 다른 쪽이 돌린 결과에 '멈춘 인스턴스에서 접속' 이라고 말하지 않는다
  id = one(); setRmaPassword(AGENT, 'pw-late'); J.setJobResult(id, OK); assert.deepEqual(['rma-a', 'rma-b', 'rma-c'].flatMap((i) => J.takeJobs(AGENT, i)).map((x) => [x.args.credentialId, x.sig]), [[c.id, undefined], [c.id, undefined]]);
  beat(); const f = J.enqueueJob(AGENT, spec, { user: 'adm' }); const other = ['rma-a', 'rma-b'].find((i) => i !== f.target); assert.equal(J.takeJobs(AGENT, other, Date.now() + J.HEARTBEAT_STALE_MS + 60_000)[0].reqId, f.reqId); J.setJobResult(f.reqId, { ok: false, exitCode: null, reason: 'SSH 인증 실패' }); assert.equal(J.getJob(f.reqId).result.reason, 'SSH 인증 실패');
  id = one(); const warn = console.warn; const said = []; console.warn = (...x) => { said.push(x.join(' ')); }; try { for (let i = 0; i < 20; i += 1) J.enqueueJob(AGENT, { cmd: 'uptime', args: {} }, { instance: 'rma-c' }); assert.equal(J.setJobResult(id, OK), true); } finally { console.warn = warn; } assert.equal(J.getJob(id).result.ok, true); assert.match(said.join('\n'), /연결 테스트/);
});

test('S11-2 ⑨ 통합 계정 관리의 법인 목록이 SSH 허용 여부를 엣지가 보고한 대로 말한다(예전에는 하트비트 정제가 그 칸을 버려 늘 미허용으로 보였다)', async () => {
  const seen = async () => (await (await fetch(`${BASE}/api/tools/credentials`)).json()).rmaAgents.find((x) => x.agent === AGENT).allowSsh; J.noteHeartbeat(AGENT, 'rma-a', { policy: { allowSsh: false } }); assert.equal(await seen(), false);
  J.noteHeartbeat(AGENT, 'rma-b', { policy: { allowSsh: true } }); assert.equal(await seen(), true); J._resetRma(); J.noteHeartbeat(AGENT, 'rma-a', { policy: {} }); assert.equal(await seen(), false, '보고하지 않는 옛 엣지');
});

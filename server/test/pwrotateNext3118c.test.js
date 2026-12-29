// v3.118 그룹 C(항목 4) — 엣지 묶음의 '시작 확인' 단계. 실제 중앙 라우터 · 실제 엣지 워커 · 실제 러너를 가짜 통로로 돌린다(서버 접속 없음).
//   고정하는 것: ① 시한 산수 ② 큐 상태 기계(승인은 한 번 · 거절 · 대상 엣지만 · guard · 거두기) ③ 유실 위치별 결과표(인출 응답 · 시작 요청 · 승인 응답 · 결과 회신)
//   ④ 판본 혼재(옛 엣지 + 새 중앙 · 새 엣지 + 옛 중앙) ⑤ 러너까지 이은 결과(대기로 복귀 · 변경됨) ⑥ 소스 모양(재시도 없음 · 라우트 · 데이터 흐름 등재).
import './_isolateConfig.js';
import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwnext118c-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'live';   // 실제 모드의 일을 시험한다 — 데모는 등록부에 쓰지도 엣지에 맡기지도 않는다(v3.141)
delete process.env.SSRF_ALLOW_LOOPBACK;
process.env.CENTRAL_TOKEN = 'shared-token-pwnext-3118c-abcdefghijklmnop';
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const { config } = await import('../src/config.js');
const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const St = await import('../src/pwrotate/settings.js');
const W = await import('../src/agent/pwrotateWorker.js');
const DF = await import('../src/dataflow/build.js');
const tokens = await import('../src/central/agentTokens.js');
W._setSleepForTest(async () => {});   // v3.141: 시작 요청 · 회신을 다시 보내기 전에 쉰다 — 간격은 pwrotateHunt3123e 가 고정한다(여기서는 가짜 시계 아래에서도 도므로 기다리지 않는다)

/* ── 가짜 서버 · 통로(서버에 접속하지 않는다) ── */
const OLD = 'Old#Pass1';
const servers = new Map();
const fakeCh = () => ({
  ssh: {
    kind: 'ssh',
    async open(t, account, password) {
      const sv = servers.get(t.key);
      if (!sv) return { login: 'unreachable' };
      sv._logins = (sv._logins || 0) + 1;
      if (sv[account] !== password) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true, family: 'linux',
        async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: 0, escalation: 'root', accounts: o, uses: {} }; },
        async trySudo() { return 'not-allowed'; },
        async trySu(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        async trySuDropped(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        async change(p) { sv._changes = (sv._changes || 0) + 1; sv[p.account] = p.newValue; return { ok: true }; },
        rekey() {}, async close() {} } };
    },
    async validate(t, a, pw) { const sv = servers.get(t.key); return sv && sv[a] === pw ? 'ok' : 'unknown'; },
  },
});
function fleet(n, prefix, exec) {
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    const key = `x:${prefix}${i}`; const c = `${prefix}-vc`;
    servers.set(key, { root: OLD });
    rows.push({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${prefix}-${i}`, hostName: `${prefix}-${i}`, ip: `10.7.${prefix.charCodeAt(0) % 200}.${i + 10}`, port: 22, vcenterId: c, corp: c, corpName: c, exec, ad: 'unknown' });
  }
  return rows;
}
const mk = (name, rows) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD], accounts: { linuxLogin: ['root'] }, pilotCount: 200 }, { by: 'alice', _targets: { rows } });
const setSettings = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const reset = () => { X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); W._resetPwRotateWorkerForTest(); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = (p) => { const s = { v: null }; p.then((v) => { s.v = v; }); return s; };
const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
const until = async (fn, what) => { for (let i = 0; i < 600; i += 1) { if (fn()) return; await sleep(10); } assert.fail(`기다리다 끝남 — ${what}`); };
const SECRET = 'Sec#Edge-Value-9';
const oneJob = (agent, kind = 'change') => E.enqueueEdgeJob(agent, kind, { targets: [{ key: 'x:q0' }] }, { targets: { 'x:q0': { tries: [{ account: 'root', value: SECRET }], plan: { root: SECRET } } } });

/* ── 실제 중앙 라우터 + 유실 주입 ── */
// drop[<경로 끝>] = 'request'(요청이 중앙에 닿지 않는다) | 'response'(중앙은 처리했지만 응답이 엣지에 닿지 않는다). 한 번 쓰면 지운다 · 목록이면 그 수만큼(차례로).
const drop = {};
let beforeHook = null;   // 요청이 라우터에 닿기 직전에 부른다(경합 재현용)
const seenPaths = [];
const express = (await import('express')).default;
const { centralRouter } = await import('../src/routes/central.js');
const app = express();
app.use((req, res, next) => {
  const name = req.path.split('/').pop();
  seenPaths.push(`${req.method} ${name}${req.url.includes('startAck=1') ? '?startAck=1' : ''}`);
  if (beforeHook) beforeHook(name);
  const left = drop[name];
  if (!left) return next();
  const how = Array.isArray(left) ? left.shift() : left;
  if (!Array.isArray(left) || !left.length) delete drop[name];
  if (how === 'request') { req.socket.destroy(); return undefined; }
  res.end = () => { req.socket.destroy(); return res; };   // 처리는 끝까지 하고 응답만 버린다
  return next();
});
app.use(express.json({ limit: '8mb' }));
app.use('/api/central', centralRouter);
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const central = `http://127.0.0.1:${srv.address().port}`;
const tokA = tokens.issueAgentToken('edge-a').token;
const tokB = tokens.issueAgentToken('edge-b').token;
after(async () => { E._resetForTest(); try { srv.closeAllConnections?.(); } catch { /* */ } await new Promise((r) => srv.close(() => r())); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
/** 같은 프로세스가 잠시 엣지가 된다 — 실제 워커 진입 함수를 부른다. */
async function asEdge(name, token, fn, url = central) {
  const keep = { ...config.agent };
  Object.assign(config.agent, { centralUrl: url, centralToken: token, name });
  try { return await fn(); } finally { Object.assign(config.agent, keep); }
}
const post = (p, token, body) => fetch(`${central}/api/central/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': token }, body: JSON.stringify(body) });

test('산수 — 엣지 인출 시한 + 시작 요청 시한 < 시작 확인 시한 ≤ 인출 대기 · 비밀 보류 시한 · 시작 확인 + 가장 긴 묶음 + 인출 대기 ≤ 절대 상한', () => {
  assert.ok(W.FETCH_TIMEOUT_MS > 0 && W.START_TIMEOUT_MS > 0);
  assert.ok(W.FETCH_TIMEOUT_MS + W.START_TIMEOUT_MS < E.START_MS, '인출 응답을 제때 받고 시작 요청을 제때 보낸 엣지는 시작 시한에 걸리지 않는다');
  assert.ok(E.START_MS <= Math.min(E.PICKUP_MS, E.SECRET_TTL_MS), '시작 확인 보류는 인출 대기 · 비밀 보류보다 길지 않다(보류에는 시한)');
  assert.ok(E.START_MS < E.MARGIN_MS, '시작 확인 시한 < 회신 여유');
  assert.ok(E.START_MS + E.resultMs('change', X.BATCH_MAX, 4) + E.PICKUP_MS <= E.HOLD_MAX_MS, '시작 확인 + 가장 긴 묶음 회신 시한 + 인출 대기 ≤ 절대 상한(뒤에 줄 선 묶음이 살아남는다)');
  const src = stripComments(fs.readFileSync(path.join(SRC, 'agent/pwrotateWorker.js'), 'utf8'));
  assert.match(src, /pwrotate-ops`[^\n]{0,200}timeoutMs: FETCH_TIMEOUT_MS, retries: 0/, '인출 시한은 상수 · 재시도 없음');
  assert.match(src, /pwrotate-start`[^\n]{0,200}timeoutMs: START_TIMEOUT_MS, retries: 0/, '시작 요청 시한은 상수 · 재시도 없음');
  assert.equal((src.match(/pwrotate-start`/g) || []).length, 1, '시작 요청을 보내는 곳은 하나(되풀이하는 곳이 없다)');
});

test('큐 — 표지 있는 인출은 "가져감" 일 뿐 실행이 아니다 · 승인은 대상 엣지에게 한 번만 · 회신 시한은 승인한 때부터', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    E._resetForTest();
    const a = state(oneJob('edge-a'));
    const g = E.takeEdgeJobs('edge-a', { startAck: true });
    assert.equal(g.length, 1); assert.equal(g[0].needStart, true); assert.equal(g[0].startMs, E.START_MS); assert.ok(g[0].secretArgs, '비밀은 인출 응답에');
    assert.deepEqual(E._peekForTest().map((j) => [j.status, j.hasSecret]), [['taken', false]], '비밀은 인출 한 번으로 큐에서 지운다');
    assert.deepEqual(E.takeEdgeJobs('edge-a', { startAck: true }), [], '가져간 묶음이 있으면 다음 것을 주지 않는다(같은 묶음을 다시 주지도 않는다)');
    // 시작 전에는 결과를 받지 않는다 · 남의 엣지의 시작 요청은 403
    assert.equal(E.completeEdgeJob(g[0].id, 'edge-a', { ok: true, results: [] }).status, 409);
    assert.equal(E.startEdgeJob(g[0].id, 'edge-b').status, 403); assert.equal(E.startEdgeJob(g[0].id, 'edge-b').go, false);
    assert.equal(E._peekForTest()[0].status, 'taken');
    // 시작 시한 직전에 승인 — 그때부터 회신 시한
    mock.timers.tick(E.START_MS - 1_000); await flush();
    const ms = E.resultMs('change', 1, 4);
    const ok = E.startEdgeJob(g[0].id, 'edge-a');
    assert.deepEqual(ok, { ok: true, go: true, ttlMs: ms - E.MARGIN_MS });
    assert.equal(E._peekForTest()[0].status, 'dispatched');
    const again = E.startEdgeJob(g[0].id, 'edge-a');
    assert.equal(again.go, false); assert.equal(again.status, 409, '승인은 묶음마다 한 번');
    mock.timers.tick(ms - 1_000); await flush();
    assert.equal(a.v, null, '인출한 때가 아니라 승인한 때부터 센다');
    mock.timers.tick(2_000); await flush();
    assert.equal(a.v.unknown, true, '회신이 없으면 결과 모름 — 다시 보내지 않는다'); assert.equal(a.v.notSent, undefined);
    // 옛 방식(표지 없는 인출)은 인출한 때부터 회신 시한 — 예전 그대로
    const o = state(oneJob('edge-o'));
    assert.equal(E.takeEdgeJobs('edge-o')[0].needStart, undefined);
    mock.timers.tick(ms - 1_000); await flush(); assert.equal(o.v, null);
    mock.timers.tick(2_000); await flush(); assert.equal(o.v.unknown, true);
    // 줄 서지 않은 묶음 · 모르는 id 의 시작 요청은 거절
    const b = state(oneJob('edge-a'));
    const id = E._peekForTest()[0].id;
    assert.equal(E.startEdgeJob(id, 'edge-a').status, 409, '인출 전 묶음');
    assert.equal(E._peekForTest()[0].status, 'queued');
    assert.equal(E.startEdgeJob('nope', 'edge-a').go, false);
    assert.equal(b.v, null);
  } finally { mock.timers.reset(); E._resetForTest(); }
});

test('큐 — 시작 확인 중에는 뒤 묶음의 인출 대기 시한이 멈추고, 닫히면 처음부터 다시 센다 · 승인 직전에 guard 를 다시 본다 · 멈추면 가져간 묶음도 거둔다', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    E._resetForTest();
    const a = state(oneJob('edge-a'));
    const b = state(oneJob('edge-a', 'verify'));
    const g = E.takeEdgeJobs('edge-a', { startAck: true });
    mock.timers.tick(E.START_MS + 10); await flush();
    assert.equal(a.v.notSent, true); assert.equal(b.v, null);
    mock.timers.tick(Math.min(E.PICKUP_MS, E.SECRET_TTL_MS) - 1_000); await flush();
    assert.equal(b.v, null, '앞 묶음이 닫힌 때부터 인출 대기를 센다');
    assert.equal(E.startEdgeJob(g[0].id, 'edge-a').go, false, '닫힌 묶음의 늦은 시작 요청은 거절');
    mock.timers.tick(2_000); await flush();
    assert.equal(b.v.notSent, true);
    // guard — 인출 때는 통과했지만 승인 직전에 조건이 깨졌다(멈춤 · 허용 시간)
    let stop = false;
    const c = state(E.enqueueEdgeJob('edge-a', 'change', { targets: [{ key: 'x:q0' }] }, { targets: {} }, { guard: () => (stop ? '회차를 멈췄습니다' : null) }));
    const gc = E.takeEdgeJobs('edge-a', { startAck: true }); assert.equal(gc.length, 1);
    stop = true;
    const no = E.startEdgeJob(gc[0].id, 'edge-a');
    assert.equal(no.go, false); assert.equal(no.status, 409); await flush();
    assert.equal(c.v.notSent, true); assert.match(c.v.reason, /회차를 멈췄습니다 — 서버에는 아무것도 보내지 않았습니다/);
    // guard 가 던져도 승인하지 않는다
    const d = state(E.enqueueEdgeJob('edge-a', 'change', { targets: [{ key: 'x:q0' }] }, { targets: {} }, { guard: (() => { let n = 0; return () => { n += 1; if (n > 1) throw new Error('boom'); return null; }; })() }));
    const gd = E.takeEdgeJobs('edge-a', { startAck: true });
    assert.equal(E.startEdgeJob(gd[0].id, 'edge-a').go, false); await flush(); assert.equal(d.v.notSent, true);
    // 거두기 — 가져갔지만 시작 전(taken)은 거두고, 승인한 묶음은 끝까지 받는다
    const e1 = state(E.enqueueEdgeJob('edge-a', 'change', { targets: [{ key: 'x:q0' }] }, { targets: {} }, { tag: 'op-1' }));
    const ge = E.takeEdgeJobs('edge-a', { startAck: true });
    assert.equal(E.cancelQueuedEdgeJobs('op-1'), 1); await flush();
    assert.equal(e1.v.notSent, true); assert.equal(E.startEdgeJob(ge[0].id, 'edge-a').go, false, '거둔 뒤의 시작 요청은 거절 — 엣지는 실행하지 않는다');
    const e2 = state(E.enqueueEdgeJob('edge-a', 'change', { targets: [{ key: 'x:q0' }] }, { targets: {} }, { tag: 'op-1' }));
    const g2 = E.takeEdgeJobs('edge-a', { startAck: true }); assert.equal(E.startEdgeJob(g2[0].id, 'edge-a').go, true);
    assert.equal(E.cancelQueuedEdgeJobs('op-1'), 0); await flush(); assert.equal(e2.v, null);
  } finally { mock.timers.reset(); E._resetForTest(); }
});

// v3.118 점검(한계11) 뒤: 승인 **뒤**의 변경 묶음은 닫기는 하되 `afterGo` 를 싣는다(부른 쪽이 '결과 모름' 으로 남긴다 — pwrotateFix3118x). 점검 · 검증 묶음과 승인 전은 예전 그대로다.
test('큐 — "시작하지 않았다" 회신(시작 확인 묶음)은 가져간 뒤든 승인 뒤든 닫는다(승인 뒤의 변경 묶음은 afterGo 표지) · 문구는 중앙의 고정 문구 · 옛 방식 묶음도 변경이면 afterGo(v3.118 2차 S3)', async () => {
  E._resetForTest();
  for (const started of [false, true]) {
    const p = oneJob('edge-a');
    const g = E.takeEdgeJobs('edge-a', { startAck: true });
    if (started) assert.equal(E.startEdgeJob(g[0].id, 'edge-a').go, true);
    assert.equal(E.completeEdgeJob(g[0].id, 'edge-b', { ok: false, notStarted: true }).status, 403);
    assert.deepEqual(E.completeEdgeJob(g[0].id, 'edge-a', { ok: false, notStarted: true, reason: `EDGE-TEXT ${SECRET}` }), { ok: true });
    const r = await p;
    assert.equal(r.ok, false); assert.equal(r.notSent, true); assert.equal(r.unknown, undefined);
    if (started) { assert.equal(r.afterGo, true, '승인이 나간 뒤 — 보내지 않았다고 단정하지 않는다'); assert.match(r.reason, /시작 승인 뒤에 시작하지 않았다고 알렸습니다/); assert.doesNotMatch(r.reason, /서버에는 아무것도 보내지 않았습니다/); }
    else { assert.equal(r.afterGo, undefined); assert.match(r.reason, /서버에는 아무것도 보내지 않았습니다/); }
    assert.equal(JSON.stringify(r).includes('EDGE-TEXT'), false, '엣지가 보낸 문구는 싣지 않는다');
    assert.equal(E._peekForTest().length, 0);
  }
  // 옛 방식(표지 없는 인출)의 **변경** 묶음 — 인출 때 '보냄' 이 기록됐다. v3.118 2차 S3(의도 변경): 예전에는 회신을 그대로 넘겨 러너가 대기로 되돌렸다.
  //   이제 승인 뒤와 같이 afterGo 로 닫는다(보내지 않았다고 단정하지 않는다 · 엣지 문구는 싣지 않는다).
  const p = oneJob('edge-a');
  const g = E.takeEdgeJobs('edge-a');
  E.completeEdgeJob(g[0].id, 'edge-a', { ok: false, notStarted: true, reason: `EDGE-TEXT ${SECRET}` });
  const lr = await p;
  assert.equal(lr.ok, false); assert.equal(lr.notSent, true); assert.equal(lr.afterGo, true);
  assert.match(lr.reason, /요청을 가져간 뒤에 시작하지 않았다고 알렸습니다/); assert.doesNotMatch(lr.reason, /서버에는 아무것도 보내지 않았습니다/);
  assert.equal(JSON.stringify(lr).includes('EDGE-TEXT'), false);
  // 옛 방식의 점검 · 검증 묶음은 예전 그대로 회신이 부른 쪽에 간다(바꾸는 묶음이 아니다)
  const pv = E.enqueueEdgeJob('edge-a', 'verify', { targets: [{ key: 'k1' }] }, { targets: {} });
  const gv = E.takeEdgeJobs('edge-a');
  E.completeEdgeJob(gv[0].id, 'edge-a', { ok: false, notStarted: true });
  assert.deepEqual(await pv, { ok: true, result: { ok: false, notStarted: true } });
});

test('판본 혼재 ① 옛 엣지(표지 없는 인출) + 새 중앙 — 예전 그대로: 인출이 곧 시작 · 시작 요청 없이 회신을 받는다', async () => {
  E._resetForTest();
  const p = oneJob('edge-a');
  let r = await fetch(`${central}/api/central/pwrotate-ops`, { headers: { 'X-Central-Token': tokA } });
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const [op] = (await r.json()).ops;
  assert.equal(op.needStart, undefined); assert.equal(op.startMs, undefined); assert.ok(op.secretArgs); assert.equal(op.ttlMs, E.resultMs('change', 1, 4) - E.MARGIN_MS);
  assert.equal(E._peekForTest()[0].status, 'dispatched');
  r = await post('pwrotate-start', tokA, { id: op.id });
  assert.equal(r.status, 409, '옛 방식으로 나간 묶음에는 승인 단계가 없다'); assert.equal((await r.json()).go, false);
  r = await post('pwrotate-result', tokA, { id: op.id, result: { ok: true, results: [] } });
  assert.equal(r.status, 200);
  assert.deepEqual(await p, { ok: true, result: { ok: true, results: [] } });
  // startAck 는 정확히 '1' 일 때만(그 밖의 값은 옛 방식)
  const p2 = oneJob('edge-a');
  r = await fetch(`${central}/api/central/pwrotate-ops?startAck=true`, { headers: { 'X-Central-Token': tokA } });
  assert.equal((await r.json()).ops[0].needStart, undefined);
  void p2; E._resetForTest();   // (_resetForTest 는 약속을 풀지 않는다 — 기다리지 않는다)
});

test('라우트 — 시작 확인은 개별 토큰 전용 · 대상 엣지만 · id 필수 · 응답에 값이 없다', async () => {
  E._resetForTest();
  const p = oneJob('edge-a');
  let r = await fetch(`${central}/api/central/pwrotate-ops?startAck=1`, { headers: { 'X-Central-Token': tokB } });
  assert.deepEqual((await r.json()).ops, [], '남의 몫은 주지 않는다');
  r = await fetch(`${central}/api/central/pwrotate-ops?startAck=1`, { headers: { 'X-Central-Token': tokA } });
  const [op] = (await r.json()).ops;
  assert.equal(op.needStart, true); assert.equal(op.startMs, E.START_MS);
  r = await post('pwrotate-start', process.env.CENTRAL_TOKEN, { id: op.id });
  assert.equal(r.status, 403); assert.equal((await r.json()).agentTokenRequired, true);
  r = await post('pwrotate-start', tokB, { id: op.id });
  assert.equal(r.status, 403); assert.equal((await r.json()).go, false);
  r = await post('pwrotate-start', tokA, { id: 123 });
  assert.equal(r.status, 400);
  r = await post('pwrotate-result', tokA, { id: op.id, result: { ok: true, results: [] } });
  assert.equal(r.status, 409, '시작 승인 전에는 결과를 받지 않는다');
  assert.equal(E._peekForTest()[0].status, 'taken');
  r = await post('pwrotate-start', tokA, { id: op.id });
  assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store');
  const body = await r.json();
  assert.deepEqual(body, { ok: true, go: true, ttlMs: E.resultMs('change', 1, 4) - E.MARGIN_MS });
  r = await post('pwrotate-start', tokA, { id: op.id });
  assert.equal(r.status, 409, '두 번째 시작 요청은 거절'); assert.equal(JSON.stringify(await r.json()).includes(SECRET), false);
  void p; E._resetForTest();
  // 데이터 흐름 표(운영 작업 칸)에 새 라우트가 올라 있다
  assert.equal(DF.CATS.find((c) => c.test.test('central:/pwrotate-start'))?.id, 'ops');
});

/* ── 실제 워커 — 유실 위치별 결과표 ── */
const precheckJob = (agent, key) => E.enqueueEdgeJob(agent, 'change', { targets: [{ key, channel: 'ssh', family: 'linux', host: '10.7.9.9', port: 22, want: ['root'], opts: {} }] }, { targets: { [key]: { tries: [{ account: 'root', value: OLD }], rootTries: [], plan: { root: 'New#Value-After1' }, verify: [], via: null } } });
const touched = (key) => (servers.get(key)._logins || 0) + (servers.get(key)._changes || 0);

test('유실 없음 — 인출 → 시작 요청 → 승인 → 실행 → 회신(시작 요청은 한 번)', async () => {
  reset(); servers.set('x:w0', { root: OLD }); seenPaths.length = 0;
  const p = precheckJob('edge-a', 'x:w0');
  const last = await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce());
  assert.equal(last.ok, true); assert.equal(last.ops, 1);
  const r = await p;
  assert.equal(r.ok, true); assert.equal(r.result.ok, true); assert.equal(r.result.results.length, 1);
  assert.equal(servers.get('x:w0')._changes, 1, '승인 뒤에 실행했다');
  assert.deepEqual(seenPaths, ['GET pwrotate-ops?startAck=1', 'POST pwrotate-start', 'POST pwrotate-result']);
});

test('저장할 수 없는 엣지 — 바꾼 비밀번호를 자기 등록부에 적을 수 없으면 시작 요청을 보내기 전에 그만둔다(서버 그대로 · 중앙은 대기로 · 문구는 중앙의 고정 문구) · 저장할 수 있으면 실행하고 갱신한다', async () => {
  const BM = await import('../src/bmstor/registry.js'); const KDB = await import('../src/keyvault/db.js'); const DB = path.join(tmp, 'keyvault.db');
  assert.equal(BM.saveBmServer({ name: 'edge-own', host: '10.7.9.9', port: 22, username: 'root', password: OLD, mounts: ['/'] }).ok, true); const good = fs.readFileSync(DB);
  const job = (over = {}) => E.enqueueEdgeJob('edge-a', over.kind || 'change', { credSync: true, targets: [{ key: 'x:sg', channel: 'ssh', family: 'linux', kind: 'bm-linux', host: '10.7.9.9', port: 22, want: ['root'], opts: {} }], ...over.args }, { targets: { 'x:sg': { tries: [{ account: 'root', value: OLD }], rootTries: [], plan: { [over.account || 'root']: 'New#Value-Sg1' }, verify: [] } } });
  const brk = () => { KDB.dropVaultDb(); for (const x of ['-wal', '-shm', '']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, 'garbage'.repeat(3000)); };
  const warn = console.warn; console.warn = () => {};
  try {
    reset(); servers.set('x:sg', { root: OLD }); BM.listBmServersRaw(); brk(); seenPaths.length = 0; let p = job();
    const last = await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce()); assert.equal(last.ok, false); assert.equal(last.notStarted, true); assert.match(last.error, /저장할 수 없습니다: 키볼트 저장소/);
    let r = await p; assert.equal(r.ok, false); assert.equal(r.notSent, true); assert.equal(r.afterGo, undefined, '승인 전이라 결과 모름이 아니다'); assert.match(r.reason, /자기 포탈에 저장할 수 없어 실행하지 않았다/); assert.match(r.reason, /그 엣지의 서버 등록부\(설정 › 보안 › 키볼트\)를 쓰지 못했습니다\(그 엣지의 키볼트 화면이 까닭을 말합니다/, '엣지가 보낸 저장처와 까닭 코드로 어디를 고칠지 말한다');
    assert.deepEqual(seenPaths, ['GET pwrotate-ops?startAck=1', 'POST pwrotate-result'], '시작 승인을 받지 않는다'); assert.equal(touched('x:sg'), 0);
    // 저장할 것이 없는 묶음(저장된 계정이 다름 · 갱신을 끈 회차 · 점검)은 막지 않는다
    for (const o of [{ account: 'ops' }, { args: { credSync: false } }, { kind: 'precheck' }]) assert.equal(await W.storeBlocksJob({ kind: o.kind || 'change', args: { credSync: true, targets: [{ key: 'x:sg', kind: 'bm-linux', host: '10.7.9.9', port: 22 }], ...o.args }, secretArgs: { targets: { 'x:sg': { plan: { [o.account || 'root']: 'n' } } } } }), null, JSON.stringify(o));
    KDB._resetVaultDbForTest(); fs.writeFileSync(DB, good); p = job(); await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce()); r = await p; assert.equal(r.ok, true); assert.deepEqual(r.result.credsync, { updated: 1, skipped: 0, failed: 0, reasons: {}, unsaved: [] }); assert.equal(BM.listBmServersRaw()[0].password, 'New#Value-Sg1');
  } finally { console.warn = warn; KDB._resetVaultDbForTest(); for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id); }
});

test('엣지가 바꾼 비밀번호를 자기 등록부에 저장하지 못했다고 회신하면(확인은 통과했는데 그 사이 디스크가 참) — 그 법인의 다음 묶음은 내보내지 않는다 · 메모에 까닭과 할 일', async () => {
  const BM = await import('../src/bmstor/registry.js'); const REG = path.join(tmp, 'bm-storage.json');
  reset(); setSettings({ batchSize: 1, concurrency: 1, waves: [100], twoPerson: false }); const rows = fleet(2, 'u', 'edge:edge-a'); const op = await mk('엣지 저장 실패', rows);
  for (const r of rows) assert.equal(BM.saveBmServer({ name: r.name, host: r.ip, port: 22, username: 'root', password: OLD, mounts: ['/'] }).ok, true);
  const drive = async (h) => { let done = false; h.done.then(() => { done = true; }, () => { done = true; }); while (!done) { await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce()); await sleep(5); } await h.done; };
  await drive(await R.startPrecheck(op.id)); const plan = await R.makePlan(op.id, {}, { by: 'alice' }); assert.equal(plan.ok, true, JSON.stringify(plan));
  const mv = fs.renameSync; const err = console.error; console.error = () => {}; fs.renameSync = (a, b) => { if (b === REG) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(a, b); };
  try { await drive(await R.startWave(op.id, { by: 'alice', ackAttention: true })); } finally { fs.renameSync = mv; console.error = err; for (const x of BM.listBmServersRaw()) BM.removeBmServer(x.id); }
  assert.deepEqual(rows.map((r) => servers.get(r.key)._changes || 0).sort(), [0, 1], '한 대만 바뀌었다'); const { note } = await O.opRow(op.id); assert.match((await O.opView(op.id)).unsaved.text, /^바뀐 비밀번호를 포탈에 저장하지 못한 서버 1대 — .*재검증/); assert.match(note, /‘edge-a’ 가 바꾼 비밀번호를 자기 등록부에 저장하지 못해 이 법인의 다음 서버는 바꾸지 않았습니다/);
});

test('유실표 — 인출 응답 유실: 엣지는 묶음을 모른다 · 중앙은 시작 시한 뒤 "가져가지 않음"(결과 모름이 아니다) · 서버에 아무것도 가지 않는다', async () => {
  reset(); servers.set('x:w1', { root: OLD }); seenPaths.length = 0;
  mock.timers.enable({ apis: ['setTimeout'] });   // 중앙의 시작 시한만 손으로 넘긴다(가짜 시계는 큐의 setTimeout 에만 쓰인다 — 소켓은 진짜)
  let s;
  try {
    s = state(precheckJob('edge-a', 'x:w1'));
    drop['pwrotate-ops'] = 'response';
    const last = await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce());
    assert.equal(last, null, '인출 실패'); assert.match(W.pwrotateWorkerStatus().lastError.error, /인출 실패/);
    assert.deepEqual(E._peekForTest().map((j) => [j.status, j.hasSecret]), [['taken', false]]);
    assert.equal(s.v, null);
    mock.timers.tick(E.START_MS + 10); await flush();
  } finally { mock.timers.reset(); }
  assert.equal(s.v.ok, false); assert.equal(s.v.notSent, true); assert.equal(s.v.unknown, undefined);
  assert.match(s.v.reason, /시작을 알리지 않았습니다.*서버에는 아무것도 보내지 않았습니다/);
  assert.equal(touched('x:w1'), 0);
  assert.deepEqual(seenPaths, ['GET pwrotate-ops?startAck=1'], '인출은 다시 보내지 않는다');
});

/* v3.141(E10)부터 엣지는 답을 듣지 못한 시작 요청을 **같은 표로 두 번까지** 더 보낸다(실행은 여전히 한 번 — 표 · 간격 · 옛 중앙은 pwrotateHunt3123e 가 고정한다). 아래는 유실 위치별 결과다. */
test('유실표 — 시작 요청 유실: 한 번이면 같은 표로 다시 물어 승인받아 실행한다(한 번) · 세 번 다 닿지 않으면 실행하지 않고 "시작하지 않았다" 회신으로 중앙이 곧바로 "가져가지 않음"', async () => {
  // ⓐ 한 번 유실 — 다시 물어 실행한다
  reset(); servers.set('x:w2a', { root: OLD }); seenPaths.length = 0;
  let p = precheckJob('edge-a', 'x:w2a');
  drop['pwrotate-start'] = 'request';
  let last = await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce());
  assert.equal(last.ok, true);
  let r = await p;
  assert.equal(r.ok, true); assert.equal(servers.get('x:w2a')._changes, 1, '한 번만 바꿨다');
  assert.deepEqual(seenPaths, ['GET pwrotate-ops?startAck=1', 'POST pwrotate-start', 'POST pwrotate-start', 'POST pwrotate-result']);
  // ⓑ 세 번 다 유실 — 실행하지 않는다
  reset(); servers.set('x:w2', { root: OLD }); seenPaths.length = 0;
  p = precheckJob('edge-a', 'x:w2');
  drop['pwrotate-start'] = ['request', 'request', 'request'];
  last = await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce());
  assert.equal(last.ok, false); assert.equal(last.notStarted, true); assert.equal(last.ops, 1);
  assert.match(W.pwrotateWorkerStatus().lastError.error, /실행하지 않았습니다 — 시작 요청 실패/, '무음 실패 금지 — 상태에 남는다');
  r = await p;
  assert.equal(r.notSent, true); assert.equal(r.unknown, undefined); assert.equal(r.afterGo, undefined, '승인이 나간 적이 없다');
  assert.equal(touched('x:w2'), 0, '서버에 아무것도 보내지 않았다');
  assert.deepEqual(seenPaths, ['GET pwrotate-ops?startAck=1', 'POST pwrotate-start', 'POST pwrotate-start', 'POST pwrotate-start', 'POST pwrotate-result'], '시작 요청은 세 번까지');
});

test('유실표 — 시작 요청도 "시작하지 않았다" 회신도 유실: 중앙은 시작 시한 뒤 "가져가지 않음"', async () => {
  reset(); servers.set('x:w3', { root: OLD }); seenPaths.length = 0;
  mock.timers.enable({ apis: ['setTimeout'] });
  let s;
  try {
    s = state(precheckJob('edge-a', 'x:w3'));
    drop['pwrotate-start'] = ['request', 'request', 'request'];
    const run = asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce());
    // "시작하지 않았다" 회신은 짧게 두 번까지다 — 모두 버린다
    for (let i = 0; i < 2; i += 1) { drop['pwrotate-result'] = 'request'; const want = i + 1; for (let k = 0; k < 2_000 && seenPaths.filter((x) => x === 'POST pwrotate-result').length < want; k += 1) await new Promise((r) => setImmediate(r)); }
    const last = await run;
    assert.equal(last.notStarted, true);
    assert.equal(s.v, null); assert.equal(E._peekForTest()[0].status, 'taken');
    mock.timers.tick(E.START_MS + 10); await flush();
  } finally { mock.timers.reset(); delete drop['pwrotate-result']; }
  assert.equal(s.v.notSent, true); assert.equal(touched('x:w3'), 0);
  assert.equal(seenPaths.filter((x) => x === 'POST pwrotate-start').length, 3); assert.equal(seenPaths.filter((x) => x === 'POST pwrotate-result').length, 2);
});

test('유실표 — 승인 응답 유실: 한 번이면 같은 표로 같은 승인을 다시 받아 실행한다(한 번) · 세 번 다 유실되면 엣지는 실행하지 않는다 → "시작하지 않았다" 회신이 닿으면 승인 뒤의 미시작(afterGo), 그것도 유실되면 회신 시한 뒤 결과 모름', async () => {
  // ⓐ 한 번 유실 — 같은 승인을 다시 받는다
  reset(); servers.set('x:w4a', { root: OLD }); seenPaths.length = 0;
  let p = precheckJob('edge-a', 'x:w4a');
  drop['pwrotate-start'] = 'response';
  let last = await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce());
  assert.equal(last.ok, true);
  let r = await p;
  assert.equal(r.ok, true); assert.equal(servers.get('x:w4a')._changes, 1, '한 번만 바꿨다');
  assert.deepEqual(seenPaths, ['GET pwrotate-ops?startAck=1', 'POST pwrotate-start', 'POST pwrotate-start', 'POST pwrotate-result']);
  // ⓑ 세 번 다 유실 · 회신은 닿는다
  reset(); servers.set('x:w4', { root: OLD }); seenPaths.length = 0;
  p = precheckJob('edge-a', 'x:w4');
  drop['pwrotate-start'] = ['response', 'response', 'response'];
  last = await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce());
  assert.equal(last.notStarted, true);
  r = await p;
  assert.equal(r.notSent, true); assert.equal(r.afterGo, true, '승인이 나간 뒤라 부른 쪽은 결과 모름으로 남긴다'); assert.equal(touched('x:w4'), 0, '승인 응답을 받지 못한 엣지는 실행하지 않는다');
  assert.deepEqual(seenPaths, ['GET pwrotate-ops?startAck=1', 'POST pwrotate-start', 'POST pwrotate-start', 'POST pwrotate-start', 'POST pwrotate-result']);
  // ⓒ 회신도 유실 — 중앙은 승인했으므로 회신 시한을 기다린 뒤 '결과 모름'(묶음을 다시 보내지 않는다 · 실제로는 아무것도 가지 않았다)
  reset(); servers.set('x:w5', { root: OLD }); seenPaths.length = 0;
  mock.timers.enable({ apis: ['setTimeout'] });
  let s;
  try {
    s = state(precheckJob('edge-a', 'x:w5'));
    drop['pwrotate-start'] = ['response', 'response', 'response'];
    const run = asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce());
    for (let i = 0; i < 2; i += 1) { drop['pwrotate-result'] = 'request'; const want = i + 1; for (let k = 0; k < 2_000 && seenPaths.filter((x) => x === 'POST pwrotate-result').length < want; k += 1) await new Promise((res) => setImmediate(res)); }
    last = await run;
    assert.equal(last.notStarted, true);
    assert.equal(E._peekForTest()[0].status, 'dispatched', '중앙은 시작한 것으로 안다');
    mock.timers.tick(E.START_MS + 10); await flush();
    assert.equal(s.v, null, '시작 시한은 이미 끝난 일이다 — 회신 시한을 기다린다');
    mock.timers.tick(E.resultMs('change', 1, 4)); await flush();
  } finally { mock.timers.reset(); delete drop['pwrotate-result']; }
  assert.equal(s.v.unknown, true); assert.equal(s.v.notSent, undefined);
  assert.equal(touched('x:w5'), 0);
  assert.equal(seenPaths.filter((x) => x === 'POST pwrotate-start').length, 3, '시작 요청은 세 번까지');
});

test('유실표 — 결과 회신 유실: 실행은 한 번 · 두 번 유실돼도 세 번째 회신이 닿으면 결과로 받는다(v3.141 — 예전에는 두 번 유실이면 결과 모름 · 끝내 못 닿는 경우는 pwrotateHunt3123e)', async () => {
  reset(); servers.set('x:w6', { root: OLD }); seenPaths.length = 0;
  mock.timers.enable({ apis: ['setTimeout'] });
  let s;
  try {
    s = state(precheckJob('edge-a', 'x:w6'));
    const run = asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce());
    for (let i = 0; i < 2; i += 1) { drop['pwrotate-result'] = 'request'; const want = i + 1; for (let k = 0; k < 4_000 && seenPaths.filter((x) => x === 'POST pwrotate-result').length < want; k += 1) await new Promise((res) => setImmediate(res)); }
    const last = await run;
    assert.equal(last.ok, true); assert.equal(last.replyTries, 3);
    await flush();
  } finally { mock.timers.reset(); delete drop['pwrotate-result']; }
  assert.equal(s.v.ok, true); assert.equal(s.v.unknown, undefined); assert.equal(s.v.result.results.length, 1);
  assert.equal(servers.get('x:w6')._changes, 1, '실행은 한 번');
  assert.deepEqual(seenPaths.filter((x) => x.startsWith('GET')), ['GET pwrotate-ops?startAck=1'], '묶음을 다시 인출하지 않는다');
});

test('늦은 시작 요청 — 중앙이 이미 닫은 묶음(사람이 멈춤 · 시작 시한 지남)은 거절 → 엣지는 실행하지 않는다 · 다시 묻지 않고 "시작하지 않았다" 만 한 번 알린다(닫힌 묶음이면 중앙이 버린다)', async () => {
  reset(); servers.set('x:w7', { root: OLD }); seenPaths.length = 0;
  const key = 'x:w7';
  const p = E.enqueueEdgeJob('edge-a', 'change', { targets: [{ key, channel: 'ssh', family: 'linux', host: '10.7.9.9', port: 22, want: ['root'], opts: {} }] }, { targets: { [key]: { tries: [{ account: 'root', value: OLD }], rootTries: [], plan: { root: 'New#Value-After1' }, verify: [], via: null } } }, { tag: 'op-late' });
  // 시작 요청이 중앙에 닿기 직전에 사람이 회차를 멈춘다(가져갔지만 시작 전인 묶음을 거둔다)
  beforeHook = (name) => { if (name === 'pwrotate-start') assert.equal(E.cancelQueuedEdgeJobs('op-late'), 1); };
  let last;
  try { last = await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce()); } finally { beforeHook = null; }
  assert.equal(last.ok, false); assert.equal(last.notStarted, true); assert.match(last.error, /거절/);
  const r = await p;
  assert.equal(r.notSent, true);
  assert.equal(touched(key), 0);
  assert.equal(r.afterGo, undefined, '승인이 나간 적이 없다'); assert.equal(E._peekForTest().length, 0, '늦은 회신이 묶음을 되살리지 않는다');
  // v3.141: 409 에도 회신한다 — 표를 모르는 옛 중앙은 승인 응답이 유실된 묶음을 '시작함' 으로 알고 회신 시한까지 기다린다. 이미 닫힌 묶음이면 중앙이 버린다(stale)
  assert.deepEqual(seenPaths, ['GET pwrotate-ops?startAck=1', 'POST pwrotate-start', 'POST pwrotate-result'], '거절(409)은 분명한 답 — 다시 묻지 않는다');
});

test('판본 혼재 ② 새 엣지 + 옛 중앙(needStart 를 싣지 않는다 · 시작 라우트 없음) — 시작 요청을 보내지 않고 예전 방식으로 실행한다', async () => {
  reset(); servers.set('x:w8', { root: OLD });
  const seen = []; let posted = null;
  const job = { id: 'old-central-1', kind: 'change', ttlMs: 60_000, concurrency: 1, args: { targets: [{ key: 'x:w8', channel: 'ssh', family: 'linux', host: '10.7.9.8', port: 22, want: ['root'], opts: {} }] }, secretArgs: { targets: { 'x:w8': { tries: [{ account: 'root', value: OLD }], rootTries: [], plan: { root: 'New#Value-After2' }, verify: [], via: null } } } };
  let jobs = [job];
  const old = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    if (req.method === 'GET') { const ops = jobs; jobs = []; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ok: true, ops })); return; }
    if (req.url.includes('pwrotate-start')) { res.statusCode = 404; res.end('{}'); return; }
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => { let buf = Buffer.concat(chunks); if (req.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf); posted = JSON.parse(buf.toString('utf8')); res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true}'); });
  });
  await new Promise((r) => old.listen(0, '127.0.0.1', r));
  try {
    const last = await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce(), `http://127.0.0.1:${old.address().port}`);
    assert.equal(last.ok, true);
    assert.equal(seen.some((x) => x.includes('pwrotate-start')), false, '옛 중앙에는 시작 요청을 보내지 않는다');
    assert.match(seen[0], /pwrotate-ops\?startAck=1/, '표지는 질의에 — 옛 중앙은 무시한다');
    assert.equal(posted.id, 'old-central-1'); assert.equal(posted.result.ok, true);
    assert.equal(servers.get('x:w8')._changes, 1, '예전처럼 실행했다');
  } finally { old.closeAllConnections?.(); await new Promise((r) => old.close(() => r())); }
});

test('워커 — needStart 묶음의 승인 응답이 go:true 가 아니면(200 이어도 · 형식이 달라도) 실행하지 않는다 · 승인의 ttlMs 로 시한을 잡는다', async () => {
  reset();
  const mkJob = (key) => ({ id: `stub-${key}`, kind: 'change', needStart: true, ttlMs: 60_000, concurrency: 1, args: { targets: [{ key, channel: 'ssh', family: 'linux', host: '10.7.9.7', port: 22, want: ['root'], opts: {} }] }, secretArgs: { targets: { [key]: { tries: [{ account: 'root', value: OLD }], rootTries: [], plan: { root: 'New#Value-After3' }, verify: [], via: null } } } });
  let jobs = []; let startReply = null; const posted = []; let starts = 0;
  const stub = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') { const ops = jobs; jobs = []; res.end(JSON.stringify({ ok: true, ops })); return; }
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      if (req.url.includes('pwrotate-start')) { starts += 1; res.statusCode = startReply.status; res.end(startReply.body); return; }
      let buf = Buffer.concat(chunks); if (req.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf); posted.push(JSON.parse(buf.toString('utf8'))); res.end('{"ok":true}');
    });
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${stub.address().port}`;
  try {
    // [이름, 중앙의 답, 회신하는가, 묻는 횟수] — v3.141: 중앙의 분명한 답(404 · 409 · 403)은 한 번에 끝 · 읽지 못한 답 · 5xx 는 같은 표로 두 번 더 · 403(내 묶음이 아니다)만 회신하지 않는다
    const cases = [
      ['w10', { status: 200, body: '{"ok":true}' }, true, 3],
      ['w11', { status: 200, body: '{"ok":true,"go":"true"}' }, true, 3],
      ['w12', { status: 200, body: 'not json' }, true, 3],
      ['w13', { status: 404, body: '{}' }, true, 1],
      ['w14', { status: 500, body: '{"go":true}' }, true, 3],
      ['w15', { status: 409, body: '{"ok":false,"go":false}' }, true, 1],
      ['w16', { status: 403, body: '{"ok":false,"go":false}' }, false, 1],
    ];
    for (const [k, reply, expectPost, asks] of cases) {
      const key = `x:${k}`; servers.set(key, { root: OLD }); jobs = [mkJob(key)]; startReply = reply; posted.length = 0; starts = 0;
      const j = jobs[0];
      const last = await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce(), url);
      assert.equal(last.notStarted, true, k); assert.equal(touched(key), 0, `${k} — 실행하지 않는다`);
      assert.equal(starts, asks, `${k} — 시작 요청 횟수`);
      assert.equal(j.secretArgs.targets[key].plan.root, 'New#Value-After3');   // (대역의 원본 — 워커가 받은 사본과는 다른 객체)
      assert.equal(posted.length, expectPost ? 1 : 0, `${k} — 내 묶음이면 "시작하지 않았다" 를 한 번 회신`);
      if (expectPost) { assert.equal(posted[0].result.ok, false); assert.equal(posted[0].result.notStarted, true); assert.equal(JSON.stringify(posted[0]).includes('New#Value-After3'), false, '회신에 값이 없다'); }
    }
    // 승인의 ttlMs 로 시한을 잡는다 — 인출 때 받은 시한이 0(그것만 보면 시작하지 않는다)이어도 승인이 준 시한으로 실행한다
    servers.set('x:w17', { root: OLD }); jobs = [{ ...mkJob('x:w17'), ttlMs: 0 }]; startReply = { status: 200, body: '{"ok":true,"go":true,"ttlMs":60000}' }; posted.length = 0;
    await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce(), url);
    assert.equal(posted.length, 1); assert.equal(posted[0].result.ok, true); assert.equal(servers.get('x:w17')._changes, 1);
    // 승인에 ttlMs 가 없고 인출 시한도 0 이면 시작하지 않는다(시한 없는 실행은 없다)
    servers.set('x:w19', { root: OLD }); jobs = [{ ...mkJob('x:w19'), ttlMs: 0 }]; startReply = { status: 200, body: '{"ok":true,"go":true,"ttlMs":"x"}' }; posted.length = 0;
    await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce(), url);
    assert.equal(posted[0].result.notStarted, true); assert.equal(touched('x:w19'), 0);
    // 승인 — ttlMs 가 없으면 인출 때 받은 시한으로(실행한다)
    servers.set('x:w18', { root: OLD }); jobs = [mkJob('x:w18')]; startReply = { status: 200, body: '{"ok":true,"go":true}' }; posted.length = 0;
    const last = await asEdge('edge-a', tokA, () => W.runPwRotateWorkerOnce(), url);
    assert.equal(last.ok, true); assert.equal(servers.get('x:w18')._changes, 1); assert.equal(posted[0].result.ok, true);
  } finally { stub.closeAllConnections?.(); await new Promise((r) => stub.close(() => r())); }
});

/* ── 러너까지 ── */
test('러너 — 시작 확인을 거친 엣지 묶음으로 회차가 끝까지 돈다(변경됨) · "시작하지 않았다" 는 대기로 되돌린다(보냄 표시도 거둔다 · 서버는 그대로)', async () => {
  reset(); setSettings({ twoPerson: false, waves: [100], batchSize: 10, concurrency: 4 });
  const rows = fleet(3, 'ra', 'edge:e1');
  let mode = 'run'; let stop = false; const kinds = [];
  const pump = (async () => {
    while (!stop) {
      for (const job of E.takeEdgeJobs('e1', { startAck: true })) {
        kinds.push(job.kind);
        if (mode === 'nostart' && job.kind === 'change') { E.completeEdgeJob(job.id, 'e1', { ok: false, notStarted: true }); continue; }
        const st = E.startEdgeJob(job.id, 'e1'); assert.equal(st.go, true);
        E.completeEdgeJob(job.id, 'e1', await W.runPwRotateJob({ ...job, ttlMs: st.ttlMs }, { _runBatch: (b, o) => X.runBatch(b, { ...o, _channels: fakeCh() }) }));
      }
      await sleep(5);
    }
  })();
  try {
    const op = await mk('시작 확인', rows);
    const pre = await R.startPrecheck(op.id); await pre.done;
    const plan = await R.makePlan(op.id, {}, { by: 'alice' }); assert.equal(plan.ok, true);
    // ① 엣지가 변경 묶음을 시작하지 않았다
    mode = 'nostart';
    let w = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await w.done;
    let ts = await O.listOpTargets(op.id);
    assert.deepEqual(ts.map((t) => t.state), ['pending', 'pending', 'pending'], '가져가지 않음 — 대기로');
    for (const r of rows) { assert.equal(servers.get(r.key).root, OLD); assert.equal(servers.get(r.key)._changes || 0, 0); }
    const v = await O.opView(op.id);
    assert.match(String(v.note || ''), /서버에는 아무것도 보내지 않았습니다/);
    // ② 다시 시작 — 이번에는 승인을 거쳐 실행한다
    mode = 'run';
    w = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await w.done;
    await until(() => !R.isRunning(op.id), '회차 끝');
    ts = await O.listOpTargets(op.id);
    assert.deepEqual(ts.map((t) => t.state), ['changed', 'changed', 'changed']);
    for (const r of rows) { assert.notEqual(servers.get(r.key).root, OLD); assert.equal(servers.get(r.key)._changes, 1, '한 번만 바꿨다'); }
    assert.ok(kinds.includes('precheck') && kinds.includes('change'));
    await R.closeOp(op.id);
  } finally { stop = true; await pump; E._resetForTest(); }
});

test('AD 조회 묶음도 같은 큐 — 시작 확인이 같게 걸린다(승인 전에는 조회하지 않는다)', async () => {
  E._resetForTest();
  const p = E.enqueueEdgeJob('edge-a', 'ad', { cfg: { url: 'ldaps://dc.example', baseDn: 'dc=x', bindDn: 'cn=r' } }, { password: SECRET });
  const g = E.takeEdgeJobs('edge-a', { startAck: true });
  assert.equal(g[0].kind, 'ad'); assert.equal(g[0].needStart, true); assert.equal(g[0].secretArgs.password, SECRET);
  assert.equal(E.completeEdgeJob(g[0].id, 'edge-a', { ok: true, complete: true, computers: [] }).status, 409);
  assert.deepEqual(E.startEdgeJob(g[0].id, 'edge-a'), { ok: true, go: true, ttlMs: E.resultMs('ad', 1, 4) - E.MARGIN_MS });
  E.completeEdgeJob(g[0].id, 'edge-a', { ok: true, complete: true, computers: [] });
  assert.deepEqual(await p, { ok: true, result: { ok: true, complete: true, computers: [] } });
});

test('소스 — 값 · 문구 규칙: 큐 · 워커 · 라우트에 금지 꼴이 없고, 시작 확인 응답 경로가 값을 다루지 않는다', () => {
  const q = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate/edgeOps.js'), 'utf8'));
  const w = stripComments(fs.readFileSync(path.join(SRC, 'agent/pwrotateWorker.js'), 'utf8'));
  const r = stripComments(fs.readFileSync(path.join(SRC, 'routes/central/opsRoutes.js'), 'utf8'));
  for (const s of [q, w]) { assert.equal(/existsSync|\.push\(\.\.\./.test(s), false); assert.equal(/console\.(log|warn|error)\([^)]*\b(secret|password|plan|value)\b/.test(s), false); }
  const fn = q.slice(q.indexOf('export function startEdgeJob'), q.indexOf('export function completeEdgeJob'));
  assert.ok(fn.length > 100); assert.equal(/secret/i.test(fn), false, '시작 승인은 비밀을 다루지 않는다(비밀은 인출 응답 한 번)');
  const seg = r.slice(r.indexOf("'/pwrotate-start'"), r.indexOf("'/pwrotate-result'"));
  assert.match(seg, /centralAuth\?\.mode !== 'agent'/); assert.match(seg, /startEdgeJob\(id, req\.centralAuth\.agent, \{ nonce: req\.body\?\.nonce \}\)/); assert.match(seg, /no-store/);
  assert.match(r, /takeEdgeJobs\(req\.centralAuth\.agent, \{ startAck: req\.query\.startAck === '1', [^\n]*\bsplit: req\.query\.split === '1' \}\)/);
  // 워커: 승인(go)을 읽지 못하면 실행 함수에 닿지 않는다 — 실행은 needStart 분기 뒤에 한 곳
  assert.equal((w.match(/await runPwRotateJob\(/g) || []).length, 1);
  assert.match(w, /if \(body\?\.go !== true\) return \{ go: false/);
});

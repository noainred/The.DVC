/**
 * test/focusMonLogin31221.test.js — v3.122.1 서버 집중 모니터링 ‘로그인이 안 돼’(사용자 보고 2026-12-23) 결함 4건의 회귀.
 * 네 건 모두 실제 sshd(OpenSSH 9.6 · 이 컨테이너)로 재현한 뒤 고쳤다 — 기록은 docs/rules/focusmon.md ‘v3.122.1’.
 *
 *  ① 설치 명령(계정 이름 = 그룹 이름 가정) — 웹 `web/src/views/tools/focusMonText.test.js` 가 명령을 **실제로 실행**한다(여기는 서버 쪽만).
 *  ② 비밀번호 만료 안내 — pwExpiredIn(순수) · 연결 시험(testTarget) · 수집(createCollector) 이 서버가 말한 까닭을 전한다 · 종류는 그대로 bad-output
 *  ③ 엣지 ‘다시 연결’ — 러너 too-soon 의 남은 시간 · 중앙 라우트 60초 문(429 — 중앙 대상과 같은 답) ·
 *     엣지 워커가 60초 문에 걸린 요청을 **버리지 않고 미룬다**(거부로 멈춤 결과는 올리지 않고 묶는다 → 정지를 푼 뒤 시험 → 그 결과) · 시한 · 접속처 변경 · 상한
 *  ④ 복사한 키의 주석(공백 · 따옴표) — pubKeyForLine(주석만 바꾼다) · prepOnce · unprepOnce 가 no-key 로 끝나지 않는다 · 준비 파일에 따옴표가 들어가지 않는다
 */
import './_isolateConfig.js';
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATA_SOURCE = 'mock';
process.env.CENTRAL_TOKEN = 'ctok-login-31221';
process.env.FOCUSMON_SSH_KEY = '';
process.env.AUTH_SECRET = 'test-secret-login-31221-xxxxxxxxxxxxxxxxxxxxxxxxx';

const express = (await import('express')).default;
const { api } = await import('../src/routes/api.js');
const { centralRouter } = await import('../src/routes/central.js');
const { issueAgentToken } = await import('../src/central/agentTokens.js');
const svc = await import('../src/focusmon/service.js');
const registry = await import('../src/focusmon/registry.js');
const store = await import('../src/focusmon/store.js');
const CO = await import('../src/focusmon/collector.js');
const RU = await import('../src/focusmon/runner.js');
const PR = await import('../src/focusmon/audit/prep.js');
const UP = await import('../src/focusmon/audit/unprep.js');
const C = await import('../src/focusmon/audit/installCred.js');
const I = await import('../src/focusmon/audit/install.js');
const worker = await import('../src/agent/focusMonWorker.js');
const { config } = await import('../src/config.js');
const { focusAuthGuard, authDevOf } = CO;

const app = express();
app.use(express.json({ limit: '16mb' }));
app.use('/api/central', centralRouter);
app.use((req, _res, next) => { req.user = { username: 'a', role: 'admin', scope: null }; next(); });
app.use('/api', api);
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const base = `http://127.0.0.1:${srv.address().port}`;
after(() => { mock.timers.reset(); worker.stopFocusMonWorker(); svc.stopFocusMon(); srv.close(); });

async function call(method, p, body) {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { json = null; }
  return { status: r.status, body: json, text };
}
/** 기준 시각 — 실제 시각에서 정시 경계로(고정 epoch · Date.now() 직접 둘 다 쓰지 않는다 · docs/rules/common.md). 토큰 · 감사 시각이 미래가 되지 않게 지난 정시. */
const HOUR = 3_600_000;
const T0 = Math.floor(Date.now() / HOUR) * HOUR;
const SEC = 1000;

/* ── ② 비밀번호 만료 ─────────────────────────────────────────────────────── */
const EXPIRED_STDERR = 'WARNING: Your password has expired.\nPassword change required but no TTY available.\n'; // 실제 sshd(9.6) 가 보낸 글 그대로
const KEYS = { keyInfo: () => ({ usable: true, fingerprint: 'SHA256:loginfp', publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMAk2Lxi5YNyB4sH7jV4nJGJiWlU4HAy6+YojtTxQLC3 dvc-focusmon@n' }), privateKeyForConnect: () => 'PEM' };
const HELLO_OUT = ['##HELLO 1', 'uname Linux 3.10.0-1127.el7.x86_64 x86_64', 'rel Red Hat Enterprise Linux Server release 7.8 (Maipo)', 'tck 100', 'page 4096', 'ncpu 4', 'hidepid 0', 'host kr-db-01', '##END'].join('\n');

test('② pwExpiredIn — 서버가 보낸 두 글 가운데 하나라도 있으면 · 길이를 먼저 자른다 · 글이 아니면 아님', () => {
  assert.equal(CO.pwExpiredIn(EXPIRED_STDERR), true);
  assert.equal(CO.pwExpiredIn('WARNING: Your password has expired.\n'), true);
  assert.equal(CO.pwExpiredIn('Password change required but no TTY available.'), true);
  for (const no of ['', null, undefined, 0, 'This account is currently not available.', 'bash: no job control in this shell', 'password', 'Your password will expire in 3 days.']) assert.equal(CO.pwExpiredIn(no), false, String(no));
  // 길이 상한 뒤에 있는 글은 보지 않는다(원격 출력 — 상한 없이 훑지 않는다)
  assert.equal(CO.pwExpiredIn('x'.repeat(CO.PW_TEXT_MAX) + EXPIRED_STDERR), false);
  assert.equal(CO.pwExpiredIn('x'.repeat(CO.PW_TEXT_MAX - 60) + 'Your password has expired'), true);
  // 화면 글: 엣지 → 중앙 정제 상한(240자) 안 · 수집 상태는 뒤에 '… N초 뒤 다시 시도합니다.' 가 붙는다 · 백틱 없음(BoldText)
  assert.ok(CO.PW_EXPIRED_TEXT.length + ' 120초 뒤 다시 시도합니다.'.length <= 240, String(CO.PW_EXPIRED_TEXT.length));
  assert.ok(!CO.PW_EXPIRED_TEXT.includes('`'));
  assert.match(CO.PW_EXPIRED_TEXT, /만료/); assert.match(CO.PW_EXPIRED_TEXT, /chage -M 99999/);
});

test('② 연결 시험 — 만료면 그 까닭을 · 종류는 그대로 bad-output · 만료가 아니면 예전 글 · 정상은 그대로', async () => {
  const t = { id: 'fm-login00001', host: '10.1.0.1', port: 22, username: 'dvcmon' };
  const conn = (out) => async (_o, fn) => ({ ok: true, ...(await fn({ exec: async () => out })) });
  let r = await CO.testTarget(t, { keys: KEYS, connect: conn({ stdout: '', stderr: EXPIRED_STDERR, code: 1 }) });
  assert.equal(r.ok, false); assert.equal(r.kind, 'bad-output', '종류를 늘리지 않는다(엣지 → 중앙 계약 · LOGIN_KINDS)'); assert.equal(r.error, CO.PW_EXPIRED_TEXT);
  assert.equal(focusAuthGuard.peekAuthStop(authDevOf(t, 'SHA256:loginfp')), null, '키는 받아들여졌다 — 인증 정지를 남기지 않는다');
  // 만료가 아닌 빈 출력(nologin 셸 등) — 예전 글 그대로
  r = await CO.testTarget(t, { keys: KEYS, connect: conn({ stdout: '', stderr: 'This account is currently not available.\n', code: 1 }) });
  assert.equal(r.kind, 'bad-output'); assert.match(r.error, /셸이 sh 계열인지/);
  r = await CO.testTarget(t, { keys: KEYS, connect: conn({ stdout: '' }) }); // stderr 칸이 없는 응답
  assert.equal(r.kind, 'bad-output'); assert.match(r.error, /셸이 sh 계열인지/);
  // 서버 정보를 읽었으면 stderr 에 무엇이 있든 정상(만료 임박 경고 등)
  r = await CO.testTarget(t, { keys: KEYS, connect: conn({ stdout: HELLO_OUT, stderr: EXPIRED_STDERR, code: 0 }) });
  assert.equal(r.ok, true); assert.equal(r.kind, 'ok');
});

test('② 수집 — 세션이 표본 없이 끝났을 때 서버가 만료라고 했으면 그 글 · 아니면 예전 글(셸 · command=)', async () => {
  const run = async (stderr) => {
    const seen = [];
    const col = CO.createCollector({ id: 'fm-login00002', host: '10.1.0.2', port: 22, username: 'dvcmon' }, {
      interval: 1, procEvery: 5, keys: KEYS, onSample: () => {}, onStatus: (st) => seen.push(st),
      connect: async (_o, fn) => ({ ok: true, ...(await fn({ execStream: async () => ({ command: 'x', code: 1, stderr, lines: 0, cutLines: 0 }) })) }),
    });
    col.start();
    for (let i = 0; i < 200 && !seen.some((s) => s.state === 'error'); i += 1) await new Promise((r) => setTimeout(r, 5));
    col.stop();
    return seen.find((s) => s.state === 'error');
  };
  const a = await run(EXPIRED_STDERR);
  assert.ok(a, '오류 상태'); assert.ok(a.error.startsWith(CO.PW_EXPIRED_TEXT), a.error); assert.match(a.error, /\d+초 뒤 다시 시도합니다\.$/);
  assert.ok(a.error.length <= 240, `엣지 상태 글 상한 안(${a.error.length})`);
  const b = await run('');
  assert.ok(b); assert.match(b.error, /로그인은 됐지만 세션이 곧바로 끝났습니다/); assert.ok(!b.error.includes('만료'));
  const c = await run(undefined);
  assert.ok(c); assert.match(c.error, /로그인은 됐지만 세션이 곧바로 끝났습니다/);
});

/* ── ③ 다시 연결 ─────────────────────────────────────────────────────────── */
test('③ 러너 — 60초 안 두 번째는 too-soon + 남은 시간(waitMs) · 문이 열리면 다시 된다', () => {
  mock.timers.enable({ apis: ['Date'], now: T0 });
  try {
    const r = RU.createRunner({ keys: KEYS, sink: { sample() {}, procs() {}, status() {} } });
    const t = { id: 'fm-login00003', host: '10.1.0.3', port: 22, username: 'dvcmon' };
    assert.deepEqual(r.retry(t.id, t), { ok: true, running: false });
    mock.timers.setTime(T0 + 20 * SEC);
    const again = r.retry(t.id, t);
    assert.equal(again.ok, false); assert.equal(again.code, 'too-soon'); assert.equal(again.waitMs, 40 * SEC);
    assert.match(again.reason, /60초에 한 번만 다시 연결합니다\(약 40초 뒤에 다시 누르세요\)/);
    mock.timers.setTime(T0 + 60 * SEC);
    assert.equal(r.retry(t.id, t).ok, true, '문이 열렸다');
    // 순수 함수 — 범위 밖 값도 [0, 60초]
    assert.equal(RU.retryTooSoon(-5).waitMs, 0); assert.equal(RU.retryTooSoon(9e9).waitMs, RU.RETRY_MIN_MS); assert.equal(RU.retryTooSoon('x').waitMs, 0);
    assert.match(RU.retryTooSoon(1).reason, /약 1초 뒤/);
  } finally { mock.timers.reset(); }
});

const reset = () => { registry._resetForTest(); worker._resetForTest(); };
const edgeTarget = (name, host, agent) => { issueAgentToken(agent); return registry.addTarget({ name, host, port: 22, username: 'sbpadmin', agent }, { agents: [agent] }).target; };

test('③ 중앙 라우트 — 엣지 대상도 60초 안 두 번째는 429(남은 시간) · 엣지 대기열에 더 넣지 않는다 · 문이 열리면 다시 보낸다', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  try {
    const t = edgeTarget('LOGIN-EDGE-1', '10.52.0.11', 'edge-l1');
    let r = await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {});
    assert.equal(r.status, 200, r.text); assert.equal(r.body.via, 'edge'); assert.equal(r.body.test, true);
    assert.deepEqual(store.takeEdgeRetries('edge-l1'), [t.id]);
    mock.timers.setTime(T0 + 25 * SEC);
    r = await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {});
    assert.equal(r.status, 429, '예전: 200 — 엣지까지 가서 소리 없이 버려졌다'); assert.equal(r.body.code, 'too-soon'); assert.equal(r.body.waitMs, 35 * SEC);
    assert.match(r.body.reason, /약 35초 뒤에 다시 누르세요/);
    assert.deepEqual(store.takeEdgeRetries('edge-l1'), [], '거절한 요청은 엣지에 보내지 않는다');
    // 다른 대상은 따로 센다
    const t2 = edgeTarget('LOGIN-EDGE-2', '10.52.0.12', 'edge-l1');
    assert.equal((await call('POST', `/api/tools/focus-mon/targets/${t2.id}/retry`, {})).status, 200);
    mock.timers.setTime(T0 + 60 * SEC);
    r = await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {});
    assert.equal(r.status, 200, r.text); assert.equal(r.body.via, 'edge');
    assert.ok(store.takeEdgeRetries('edge-l1').includes(t.id));
  } finally { mock.timers.reset(); }
});

/**
 * 엣지 워커 — 같은 프로세스의 중앙(위 app)과 실제로 동기화한다(syncOnce 실호출). 러너의 60초 문은 진짜이고(Date 만 흉내),
 * 연결 시험만 가짜다(실제 SSH 접속을 하지 않게) — 진짜 시험과 같은 규칙: 정지가 있으면 시도하지 않고 ‘거부로 멈춤’, 없으면 한 번 시도.
 */
function edgeHarness(agent) {
  const tok = issueAgentToken(agent).token;
  const saved = { url: config.agent.centralUrl, tok: config.agent.centralToken, name: config.agent.name, test: worker._runnerForTest.test };
  config.agent.centralUrl = base; config.agent.centralToken = tok; config.agent.name = agent;
  svc.focusKeys.ensureKey();
  const fp = svc.focusKeys.keyInfo({ fresh: true }).fingerprint;
  const attempts = [];
  const state = { keyInstalled: false };
  worker._runnerForTest.test = async (t) => {
    const dev = authDevOf(t, fp);
    const stop = focusAuthGuard.peekAuthStop(dev);
    if (stop) return { ok: false, kind: 'auth-stopped', error: '키 로그인 거부로 멈춰 있습니다', ms: 0 };
    attempts.push(Date.now());
    if (!state.keyInstalled) { focusAuthGuard.markAuthStopped(dev.id, dev, '키 로그인 거부(연결 시험)'); return { ok: false, kind: 'auth', error: '키 로그인이 거부됐습니다 — 공개키를 확인하세요.', ms: 3 }; }
    return { ok: true, kind: 'ok', hello: { isLinux: true }, ms: 3 };
  };
  const settle = () => new Promise((r) => setTimeout(r, 20)); // 시험 결과(.then)가 보낼 묶음에 들어갈 틈
  const sync = async () => { const r = await worker.syncOnce(); assert.equal(r?.ok, true, JSON.stringify(r)); await settle(); return r; };
  const restore = () => { worker.stopFocusMonWorker(); worker._resetForTest(); worker._runnerForTest.test = saved.test; config.agent.centralUrl = saved.url; config.agent.centralToken = saved.tok; config.agent.name = saved.name; };
  return { fp, attempts, state, sync, restore, stopped: (t) => !!focusAuthGuard.peekAuthStop(authDevOf(t, fp)) };
}

test('③ 엣지 워커 — 60초 문에 걸린 다시 연결을 버리지 않는다: 미뤘다가 정지를 풀고 시험해 그 결과를 올린다(예전: 거부로 멈춤이 그대로)', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-EDGE-3', '10.52.0.13', 'edge-l3');
  const h = edgeHarness('edge-l3');
  try {
    // 1) 키를 넣기 전에 다시 연결 — 정지를 풀고 한 번 시험 → 거부(정지가 다시 걸린다)
    assert.equal((await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {})).status, 200);
    await h.sync(); await h.sync();
    assert.equal(h.attempts.length, 1); assert.equal(store.testOf(t.id).result.kind, 'auth'); assert.equal(h.stopped(t), true);
    // 2) 운영자가 키를 제대로 넣는다 · 20초 뒤 다시 연결 — 중앙의 문이 비었다고 치고(중앙 재시작 · 늦게 받는 엣지) 요청이 엣지까지 간다
    h.state.keyInstalled = true;
    mock.timers.setTime(T0 + 20 * SEC);
    store.requestEdgeRetry(t.id, 'edge-l3'); store.requestEdgeTest(t.id, 'edge-l3');
    await h.sync();
    const w = worker._retryWaitForTest();
    assert.equal(w.length, 1, '버리지 않고 미뤘다'); assert.equal(w[0].id, t.id);
    assert.ok(w[0].dueAt > T0 + 55 * SEC && w[0].dueAt <= T0 + 61 * SEC, `러너의 문이 열리는 때(${w[0].dueAt - T0})`);
    assert.deepEqual(w[0].target, { id: t.id, host: '10.52.0.13', port: 22, username: 'sbpadmin' });
    assert.ok(w[0].test, '거부로 멈춤 결과는 올리지 않고 묶어 둔다');
    assert.equal(h.attempts.length, 1, '문 안에서는 로그인을 더 시도하지 않는다'); assert.equal(h.stopped(t), true);
    await h.sync();
    assert.notEqual(store.testOf(t.id).result?.kind, 'auth-stopped', '예전: 키가 맞는데도 ‘거부로 멈춤 — 다시 연결을 누르세요’ 가 올라왔다');
    assert.equal(worker.focusMonWorkerStatus().idleMs > 0, true);
    // 3) 문이 열리기 전에는 그대로
    mock.timers.setTime(T0 + 50 * SEC);
    await h.sync();
    assert.equal(worker._retryWaitForTest().length, 1); assert.equal(h.attempts.length, 1);
    // 4) 문이 열렸다 — 정지를 풀고 · 묶어 둔 시험을 한 번 · 그 결과를 올린다
    mock.timers.setTime(T0 + 61 * SEC);
    await h.sync();
    assert.equal(worker._retryWaitForTest().length, 0); assert.equal(h.stopped(t), false, '정지가 풀렸다');
    assert.equal(h.attempts.length, 2, '요청 하나 = 시도 하나');
    await h.sync();
    const res = store.testOf(t.id).result;
    assert.equal(res.ok, true, JSON.stringify(res)); assert.equal(res.kind, 'ok'); assert.equal(res.via, 'edge');
  } finally { h.restore(); mock.timers.reset(); }
});

test('③ 엣지 워커 — 미룸의 시한 · 접속처가 바뀌면 버린다 · 상한 · 기다리는 동안 2초 주기', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-EDGE-4', '10.52.0.14', 'edge-l4');
  const h = edgeHarness('edge-l4');
  const warns = []; const origWarn = console.warn; console.warn = (...a) => { warns.push(a.join(' ')); };
  try {
    // 준비: 한 번 실행해 러너의 문을 닫는다
    store.requestEdgeRetry(t.id, 'edge-l4'); await h.sync();
    assert.equal(worker._retryWaitForTest().length, 0);
    // 시한 — 문에 걸려 미룬 뒤 동기화가 시한 넘게 끊겼다 돌아오면 하지 않고 버린다(소리 없이 버리지 않는다 — 콘솔)
    mock.timers.setTime(T0 + 10 * SEC);
    focusAuthGuard.markAuthStopped(`fm|${t.id}`, authDevOf(t, h.fp), '키 로그인 거부');
    store.requestEdgeRetry(t.id, 'edge-l4'); await h.sync();
    assert.equal(worker._retryWaitForTest().length, 1);
    assert.equal(worker.RETRY_DEFER_TTL_MS > RU.RETRY_MIN_MS, true, '시한은 러너의 문보다 길어야 한다(아니면 늘 버린다)');
    mock.timers.setTime(T0 + 10 * SEC + worker.RETRY_DEFER_TTL_MS + SEC);
    await h.sync();
    assert.equal(worker._retryWaitForTest().length, 0); assert.equal(h.stopped(t), true, '시한이 지난 요청은 하지 않는다(정지 그대로)');
    assert.ok(warns.some((x) => /미뤄 둔 ‘다시 연결’ 1건을 시한/.test(x)), warns.join('|'));
    assert.equal(worker.focusMonWorkerStatus().retryDropped, 1, '버린 수를 상태에 싣는다(엣지 로그 push.focusMon)'); assert.equal(worker.focusMonWorkerStatus().retryWait, 0);
    // 접속처가 바뀌었다 — 예전 접속처에 대한 요청은 버린다(runDueRetries 의 byId)
    const at = T0 + 10 * SEC + worker.RETRY_DEFER_TTL_MS + 2 * SEC;
    store.requestEdgeRetry(t.id, 'edge-l4'); await h.sync();           // 문이 열려 있어 바로 한다(정지 풀림)
    assert.equal(h.stopped(t), false);
    mock.timers.setTime(at + 5 * SEC);
    focusAuthGuard.markAuthStopped(`fm|${t.id}`, authDevOf(t, h.fp), '키 로그인 거부');
    store.requestEdgeRetry(t.id, 'edge-l4'); await h.sync();           // 문에 걸려 미룸
    assert.equal(worker._retryWaitForTest().length, 1);
    const moved = new Map([[t.id, { id: t.id, host: '10.52.0.99', port: 22, username: 'sbpadmin' }]]);
    mock.timers.setTime(at + 70 * SEC); // 러너의 문은 열렸다 — 접속처 검사가 없으면 여기서 예전 접속처의 정지가 풀린다
    worker._retryForTest.runDueRetries(at + 70 * SEC, moved);
    assert.equal(worker._retryWaitForTest().length, 0); assert.equal(h.stopped(t), true, '예전 접속처의 정지를 풀지 않는다');
    // 같은 접속처면(수집 대상으로 와 있어도) 그대로 한다
    store.requestEdgeRetry(t.id, 'edge-l4'); await h.sync();           // 문이 열려 바로 → 정지 풀림
    assert.equal(h.stopped(t), false);
    mock.timers.setTime(at + 80 * SEC);
    focusAuthGuard.markAuthStopped(`fm|${t.id}`, authDevOf(t, h.fp), '키 로그인 거부');
    store.requestEdgeRetry(t.id, 'edge-l4'); await h.sync();           // 문에 걸려 미룸
    assert.equal(worker._retryWaitForTest().length, 1);
    mock.timers.setTime(at + 135 * SEC);
    worker._retryForTest.runDueRetries(at + 135 * SEC, new Map([[t.id, { id: t.id, host: '10.52.0.14', port: 22, username: 'sbpadmin' }]]));
    assert.equal(worker._retryWaitForTest().length, 0); assert.equal(h.stopped(t), false, '같은 접속처 — 문이 열리면 한다');
    // 상한 — 넘는 요청은 받지 않고 콘솔에 남긴다
    worker._resetForTest();
    const tooSoon = worker._runnerForTest.retry; const fake = () => RU.retryTooSoon(30 * SEC);
    worker._runnerForTest.retry = fake;
    try {
      for (let i = 0; i < worker.RETRY_DEFER_MAX + 5; i += 1) worker._retryForTest.applyRetry(`fm-cap${i}`, { id: `fm-cap${i}`, host: '10.9.9.9', port: 22, username: 'u' }, at);
      assert.equal(worker._retryWaitForTest().length, worker.RETRY_DEFER_MAX);
      assert.ok(warns.some((x) => /더 받지 못했습니다/.test(x)));
      assert.equal(worker.focusMonWorkerStatus().retryWait, worker.RETRY_DEFER_MAX); assert.equal(worker.focusMonWorkerStatus().retryDropped, 5);
      // 이미 기다리는 대상의 요청은 상한과 무관하게 갱신(새 항목이 아니다)
      worker._retryForTest.applyRetry('fm-cap0', null, at + SEC);
      assert.equal(worker._retryWaitForTest().find((x) => x.id === 'fm-cap0').target.host, '10.9.9.9', '접속 정보 없이 다시 와도 알던 접속처를 지우지 않는다');
    } finally { worker._runnerForTest.retry = tooSoon; }
    // 기다리는 것이 있으면 쉬지 않는다(2초 주기) — 순수 함수는 그대로, 워커가 active 로 넘긴다
    assert.equal(worker.nextDelayMs({ active: true }), 2000);
  } finally { console.warn = origWarn; h.restore(); mock.timers.reset(); }
});

/* ── ④ 복사한 키의 주석 ───────────────────────────────────────────────────── */
const BLOB = 'AAAAC3NzaC1lZDI1NTE5AAAAIMAk2Lxi5YNyB4sH7jV4nJGJiWlU4HAy6+YojtTxQLC3';
const CONN = { caddr: '10.48.0.5', laddr: '10.1.0.1', lport: 22 };

test('④ pubKeyForLine — 주석만 바꾼다(종류 · 블롭 그대로) · 규칙 밖 글자는 ‘-’ · 100자 · 글자가 안 남으면 뺀다', () => {
  assert.equal(PR.pubKeyForLine(`ssh-ed25519 ${BLOB} dvc-focusmon@node1`), `ssh-ed25519 ${BLOB} dvc-focusmon@node1`, '규칙 안의 주석은 그대로');
  assert.equal(PR.pubKeyForLine(`  ssh-rsa ${BLOB} portal key for focus mon \n`), `ssh-rsa ${BLOB} portal-key-for-focus-mon`);
  assert.equal(PR.pubKeyForLine(`ssh-ed25519 ${BLOB}`), `ssh-ed25519 ${BLOB}`, '주석 없음');
  assert.equal(PR.pubKeyForLine(`ssh-ed25519 ${BLOB} ' " $ \``), `ssh-ed25519 ${BLOB}`, '영문 · 숫자가 하나도 없으면 주석을 뺀다');
  assert.equal(PR.pubKeyForLine(`ssh-ed25519 ${BLOB} ${'a b'.repeat(200)}`).split(' ')[2].length, 100);
  for (const v of ['', null, undefined, 'x', 'ssh-ed25519']) assert.equal(typeof PR.pubKeyForLine(v), 'string');
  // 예전: 공백이 있는 주석은 규칙에 걸려 null → 준비가 ‘이 노드의 집중 모니터링 키가 없음’
  assert.equal(PR.keyLineFor(`ssh-rsa ${BLOB} portal key for focus mon`), null, 'keyLineFor 자체는 엄격한 그대로(규칙을 넓히지 않았다)');
  assert.equal(PR.keyLineFor(PR.pubKeyForLine(`ssh-rsa ${BLOB} portal key for focus mon`)).line, `restrict ssh-rsa ${BLOB} portal-key-for-focus-mon`);
  assert.equal(PR.keyLineFor(PR.pubKeyForLine(`ssh-ed25519 ${BLOB} ' "`)).line, `restrict ssh-ed25519 ${BLOB} dvc-focusmon`, '주석이 빠지면 기본 표지');
  // 셸에 위험한 주석 — 바꾼 줄에는 따옴표 · 공백(구조 밖) · $ · 백슬래시 · 줄바꿈이 없다 → root 로 도는 준비 파일의 KEYLINE='…' 을 벗어나지 못한다
  for (const evil of ["x'; id; echo '", 'a$(id)b', 'a`id`b', 'a\\b', 'a\nb', 'a"b', "'", 'co\'mment', 'x y\tz']) {
    const kl = PR.keyLineFor(PR.pubKeyForLine(`ssh-ed25519 ${BLOB} ${evil}`));
    assert.ok(kl, `받는다: ${JSON.stringify(evil)}`);
    assert.match(kl.line, /^restrict ssh-ed25519 [A-Za-z0-9+/=]+ [A-Za-z0-9@._:+-]{1,100}$/, kl.line);
    const text = PR.prepScript(kl, { conn: CONN });
    assert.ok(text.includes(`KEYLINE='${kl.line}'`), '준비 파일에 그 줄이 따옴표 안에 그대로');
    assert.equal(kl.blob, BLOB);
  }
  // 종류 · 블롭은 손대지 않는다 — 규칙 밖이면 여전히 거부
  for (const bad of [`ssh-dss ${BLOB} x`, `ssh-ed25519 AAAA$(id)AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA x y`, `ssh-ed25519 ${BLOB.slice(0, 20)}' x`]) assert.equal(PR.keyLineFor(PR.pubKeyForLine(bad)), null, bad);
});

test('④ 준비 · 되돌리기 — 주석에 공백이 있는 키도 no-key 로 끝나지 않는다(예전: 키는 멀쩡한데 ‘이 노드의 집중 모니터링 키가 없음’)', async () => {
  I._resetInstallForTest();
  const SPACED = { keyInfo: () => ({ usable: true, publicKey: `ssh-ed25519 ${BLOB} portal key for 'focus' mon`, fingerprint: 'SHA256:spacedfp' }), privateKeyForConnect: () => 'FOCUS-PEM' };
  const T = { id: 'fm-login00009', name: 'kr-db-09', host: '10.1.0.1', port: 22, username: 'dvcmon' };
  const cred = (t, o) => ({ state: 'ok', src: 'server', acct: 'root', key: 'kr-root', keyId: 'K1', ...(o?.withAuth ? { auth: { username: 'root', privateKey: 'ROOT-PEM', passphrase: '', fingerprint: 'SHA256:rootfp' } } : {}) });
  assert.equal(typeof C.PREP_FEATURE, 'string');
  const writes = [];
  const connect = async (_o, fn) => fn({
    exec: async (cmd) => {
      if (cmd === PR.PREP_PRIV_COMMAND) return { stdout: '##DI priv root\n##DP conn 10.48.0.5 51515 10.1.0.1 22\n', code: 0 };
      if (cmd.includes('.dvc-fm-prep.')) return { stdout: '##DP step sshd\n##DP step acct\n##DP created\n##DP step key\n##DP added\n##DP ok\n##DP rc 0', code: 0 };
      if (cmd.includes('.dvc-fm-unprep.')) return { stdout: '##DQ step key\n##DQ removed 1\n##DQ keys 0\n##DQ ok\n##DQ rc 0', code: 0 };
      return { stdout: '', code: 0 };
    },
    writeFile: async (p, c) => { writes.push({ p, c }); },
  });
  const r = await PR.prepOnce(T, { keys: SPACED, connect, credOf: cred, test: async () => ({ ok: true, kind: 'ok', hello: { isLinux: true }, ms: 5 }) });
  assert.notEqual(r.prep.code, 'no-key'); assert.equal(r.prep.code, 'ok', JSON.stringify(r.prep));
  const up = writes.find((w) => w.p.includes('.dvc-fm-prep.'));
  assert.ok(up, '준비 파일을 올렸다');
  assert.match(up.c, /KEYLINE='restrict[^'\n]* ssh-ed25519 [A-Za-z0-9+/=]+ portal-key-for--focus--mon'\n/, '주석의 공백 · 따옴표는 ‘-’ 로');
  assert.ok(up.c.includes(`BLOB='${BLOB}'`) || up.c.includes(BLOB), '블롭은 그대로');
  // 되돌리기도 같은 정리(블롭만 쓴다)
  const u = await UP.unprepOnce(T, { keys: SPACED, connect, credOf: () => cred(T, { withAuth: true }), expect: { removeAccount: false } });
  assert.notEqual(u.unprep.code, 'no-key'); assert.equal(u.unprep.code, 'ok', JSON.stringify(u.unprep));
  // 쓸 수 없는 키 · 블롭이 규칙 밖인 키는 여전히 no-key
  assert.equal((await PR.prepOnce(T, { keys: { keyInfo: () => ({ usable: false, publicKey: `ssh-ed25519 ${BLOB} x` }) }, connect, credOf: cred })).prep.code, 'no-key');
  assert.equal((await PR.prepOnce(T, { keys: { keyInfo: () => ({ usable: true, publicKey: 'ssh-ed25519 short x y' }) }, connect, credOf: cred })).prep.code, 'no-key');
});

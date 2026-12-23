/**
 * test/focusMonLogin31221.test.js — v3.122.1 서버 집중 모니터링 ‘로그인이 안 돼’(사용자 보고 2026-12-23) 결함 4건의 회귀.
 * 네 건 모두 실제 sshd(OpenSSH 9.6 · 이 컨테이너)로 재현한 뒤 고쳤다 — 기록은 docs/rules/focusmon.md ‘v3.122.1’.
 *
 *  ① 설치 명령(계정 이름 = 그룹 이름 가정) — 웹 `web/src/views/tools/focusMonText.test.js` 가 명령을 **실제로 실행**한다(여기는 서버 쪽만).
 *  ② 비밀번호 만료 안내 — pwExpiredIn(순수) · 연결 시험(testTarget) · 수집(createCollector) 이 서버가 말한 까닭을 전한다 · 종류는 그대로 bad-output
 *  ③ 엣지 ‘다시 연결’ — 러너 too-soon 의 남은 시간 · 중앙 라우트 60초 문(429 — 중앙 대상과 같은 답) ·
 *     엣지 워커가 60초 문에 걸린 요청을 **버리지 않고 미룬다**(거부로 멈춤 결과는 올리지 않고 묶는다 → 정지를 푼 뒤 시험 → 그 결과) · 시한 · 상한
 *     반증 반영: 미룸은 **중앙이 그 응답에서 접속처를 확인해 준 것만** 실행(고침 · 삭제 · 노드 옮김 · 옛 중앙이면 버림 — 실제 PUT · DELETE · 옮김 뒤 syncOnce) ·
 *     실패한 동기화에서는 하지 않는다 · 정상 수집 중이면 하지 않는다 · 중앙 문의 열쇠는 대상 + 접속처 · 거절한 클릭의 작업 기록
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
const EDGE = await import('../src/central/focusMonEdge.js');
const { listAudit } = await import('../src/audit.js');
const { endpointKey } = await import('../src/focusmon/audit/service.js');

const app = express();
app.use(express.json({ limit: '16mb' }));
/** 옛 중앙 흉내(반증 F1 시험) — 켜면 동기화 응답에서 retryHold 칸을 뺀다(실었는지는 적어 둔다). */
const oldCentral = { on: false, sawHold: [] };
/** 엣지가 올린 연결 시험 결과(동기화 본문 tests) — [id, 종류, 접속처 표지]. 결과가 생기면 워커가 곧바로 동기화해 버퍼로는 볼 수 없다. */
const sentTests = [];
/** 이 엔드포인트를 모르는 중앙 흉내 — 켜면 404 를 까닭 글 없이 답한다(워커는 ‘엔드포인트 없음’ 으로 읽고 1시간 쉰다). */
const noEndpoint = { on: false };
/** 응답 유실 흉내(반증 3회차) — n 번의 동기화에서 중앙은 끝까지 처리하지만 그 답은 엣지에 닿지 않는다(소켓을 끊는다 — 고RTT 회선의 시간 초과 · 끊김). */
const dropReply = { n: 0 };
/** 받았다는 알림(retryAck)을 놓치는 중앙 흉내 — 켜면 본문의 알림을 비운다(칸은 남는다 — 알릴 줄 아는 엣지로는 다룬다). 그런 중앙은 같은 요청을 계속 다시 보낸다. */
const deafToAck = { on: false };
/** 엣지가 올린 retryAck — 동기화마다 하나(칸이 없으면 null). */
const sentAcks = [];
/** 표지 꼴이 틀린 중앙 흉내 — 값이 있으면 응답의 retryTargets[].rq 를 그 값으로 바꾼다. */
const badRq = { value: undefined };
/** HTTP 실패 흉내(반증 5회차) — n 번의 동기화를 처리하지 않고 503 으로 답한다(엣지는 답을 받는다 — 연결 실패와 다른 갈래). */
const failHttp = { n: 0 };
app.use('/api/central/focus-mon/sync', (req, res, next) => {
  if (noEndpoint.on) return res.status(404).type('html').send('<h1>Not Found</h1>');
  if (failHttp.n > 0) { failHttp.n -= 1; return res.status(503).json({ ok: false, reason: '시험용 실패' }); }
  for (const x of Array.isArray(req.body?.tests) ? req.body.tests : []) sentTests.push([x?.id, x?.result?.kind, x?.ep]);
  const ack = req.body?.retryAck;
  sentAcks.push(ack && typeof ack === 'object' && !Array.isArray(ack) ? { ...ack } : null);
  if (deafToAck.on && req.body && ack) req.body.retryAck = {};
  if (dropReply.n > 0) { dropReply.n -= 1; res.json = () => { res.socket?.destroy(); return res; }; return next(); }
  if (badRq.value !== undefined) {
    const json0 = res.json.bind(res);
    res.json = (b) => json0(b && Array.isArray(b.retryTargets) ? { ...b, retryTargets: b.retryTargets.map((x) => ({ ...x, rq: badRq.value })) } : b);
    return next();
  }
  if (!oldCentral.on) return next();
  if (req.body) delete req.body.retryAck; // 옛 중앙은 이 칸을 모른다 — 꺼내면 지운다(표지도 싣지 않는다)
  const json = res.json.bind(res);
  res.json = (b) => { if (!b || typeof b !== 'object') return json(b); oldCentral.sawHold.push(Array.isArray(b.retryHold)); const { retryHold: _drop, ...rest } = b; return json(rest); };
  next();
});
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
  const longest = CO.pwExpiredText('u'.repeat(32));
  assert.ok(longest.length + ' 120초 뒤 다시 시도합니다.'.length <= 240, String(longest.length));
  assert.ok(!longest.includes('`'));
  // 반증 F2(실제 sshd): -M 만으로는 변경이 강제된 계정(마지막 변경일 0)이 풀리지 않는다 — 마지막 변경일을 오늘로 함께 고치는 예시
  assert.match(CO.PW_EXPIRED_TEXT, /만료됐거나 변경이 강제돼/); assert.match(CO.PW_EXPIRED_TEXT, /chage -d "\$\(date \+%F\)" -M 99999 계정 이름\)/);
  // 계정 이름은 등록부 규칙에 맞을 때만(그대로 붙여 넣는 명령 모양) — 그 밖은 ‘계정 이름’
  assert.equal(CO.PW_USER_RE.source, registry.USER_RE.source, '등록부의 계정 규칙과 같게');
  assert.ok(CO.pwExpiredText('sbpadmin').endsWith('-M 99999 sbpadmin).'));
  assert.match(CO.PW_EXPIRED_TEXT, /로컬 계정의 예: chage /, '디렉터리(SSSD · LDAP) 계정에는 맞지 않는 예시임을 밝힌다');
  for (const bad of ['', null, undefined, 7, '-rf', 'a b', 'x;reboot', 'u'.repeat(33), '$(id)', 'a`b', "a'b"]) assert.equal(CO.pwExpiredText(bad), CO.PW_EXPIRED_TEXT, String(bad));
});

test('② 연결 시험 — 만료면 그 까닭을 · 종류는 그대로 bad-output · 만료가 아니면 예전 글 · 정상은 그대로', async () => {
  const t = { id: 'fm-login00001', host: '10.1.0.1', port: 22, username: 'dvcmon' };
  const conn = (out) => async (_o, fn) => ({ ok: true, ...(await fn({ exec: async () => out })) });
  let r = await CO.testTarget(t, { keys: KEYS, connect: conn({ stdout: '', stderr: EXPIRED_STDERR, code: 1 }) });
  assert.equal(r.ok, false); assert.equal(r.kind, 'bad-output', '종류를 늘리지 않는다(엣지 → 중앙 계약 · LOGIN_KINDS)'); assert.equal(r.error, CO.pwExpiredText('dvcmon'));
  assert.match(r.error, /-M 99999 dvcmon\)\.$/, '그 계정 이름으로');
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
  assert.ok(a, '오류 상태'); assert.ok(a.error.startsWith(CO.pwExpiredText('dvcmon')), a.error); assert.match(a.error, /\d+초 뒤 다시 시도합니다\.$/);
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
    // 벽시계가 뒤로 가면(NTP 보정 등) 문을 연다 — 한쪽 비교(last + 60초 > now)는 역행한 만큼 거절했다(화면에는 ‘약 60초 뒤’ 라고만 보인다)
    mock.timers.setTime(T0 + 60 * SEC - 9 * 3600 * SEC);
    assert.equal(r.retry(t.id, t).ok, true, '시계가 9시간 뒤로 — 기다리게 하지 않는다');
    mock.timers.setTime(T0 + 60 * SEC - 9 * 3600 * SEC + 30 * SEC);
    assert.equal(r.retry(t.id, t).code, 'too-soon', '그 뒤로는 새 시각 기준으로 다시 60초');
    // 순수 함수 — 범위 밖 값도 [0, 60초]
    assert.equal(RU.retryTooSoon(-5).waitMs, 0); assert.equal(RU.retryTooSoon(9e9).waitMs, RU.RETRY_MIN_MS); assert.equal(RU.retryTooSoon('x').waitMs, 0);
    assert.match(RU.retryTooSoon(1).reason, /약 1초 뒤/);
  } finally { mock.timers.reset(); }
});

const reset = () => { registry._resetForTest(); worker._resetForTest(); };
/** 중앙의 ‘다시 연결’ 대기열에서 그 엣지 것(다른 시험이 남긴 것과 섞지 않는다). */
const queueOf = (agent) => store._edgeRetriesForTest().filter((x) => x.agent === agent);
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
    // 벽시계가 뒤로 가면 문을 연다(러너의 문과 같은 양쪽 판정) — 한쪽 비교면 역행한 만큼 429 였다
    mock.timers.setTime(T0 - 60 * SEC);
    r = await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {});
    assert.equal(r.status, 200, r.text);
    assert.ok(store.takeEdgeRetries('edge-l1').includes(t.id));
    mock.timers.setTime(T0 - 30 * SEC);
    assert.equal((await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {})).status, 429, '그 뒤로는 새 시각 기준으로 다시 60초');
  } finally { mock.timers.reset(); }
});

/**
 * 엣지 워커 — 같은 프로세스의 중앙(위 app)과 실제로 동기화한다(syncOnce 실호출). 러너의 60초 문은 진짜이고(Date 만 흉내),
 * 연결 시험만 가짜다(실제 SSH 접속을 하지 않게) — 진짜 시험과 같은 규칙: 정지가 있으면 시도하지 않고 ‘거부로 멈춤’, 없으면 한 번 시도.
 */
function edgeHarness(agent, w = worker) {
  const tok = issueAgentToken(agent).token;
  const saved = { url: config.agent.centralUrl, tok: config.agent.centralToken, name: config.agent.name, test: w._runnerForTest.test };
  config.agent.centralUrl = base; config.agent.centralToken = tok; config.agent.name = agent;
  svc.focusKeys.ensureKey();
  const fp = svc.focusKeys.keyInfo({ fresh: true }).fingerprint;
  const attempts = []; const eps = []; // eps — 로그인을 시도한 접속처(계정@주소) · 순서대로
  const state = { keyInstalled: false };
  w._runnerForTest.test = async (t) => {
    const dev = authDevOf(t, fp);
    const stop = focusAuthGuard.peekAuthStop(dev);
    if (stop) return { ok: false, kind: 'auth-stopped', error: '키 로그인 거부로 멈춰 있습니다', ms: 0 };
    attempts.push(Date.now()); eps.push(`${t.username}@${t.host}`);
    if (!state.keyInstalled) { focusAuthGuard.markAuthStopped(dev.id, dev, '키 로그인 거부(연결 시험)'); return { ok: false, kind: 'auth', error: '키 로그인이 거부됐습니다 — 공개키를 확인하세요.', ms: 3 }; }
    return { ok: true, kind: 'ok', hello: { isLinux: true }, ms: 3 };
  };
  /**
   * 워커가 조용해질 때까지 기다린다 — 진행 중인 동기화 · 연결 시험이 없고 (results 면) 올릴 시험 결과도 남지 않을 때까지.
   * 시험 결과가 생기면 워커는 스스로 곧바로 동기화한다(schedule(0)). 예전 판의 고정 대기(20ms)는 느린 기계에서 그 동기화가 끝나기 전에
   * 다음 syncOnce 를 불러 null(진행 중)을 받았다 — 부하가 높을 때 이 파일의 시험이 흔들렸다(변이 검증 중 실측). 조건으로 기다린다.
   * 결과가 진행 중인 동기화와 겹쳐 다음 주기로 밀렸으면(워커는 그때 다시 걸지 않는다) 직접 한 번 돌려 올린다.
   */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const settle = async ({ results = true } = {}) => {
    let stuck = 0;
    for (let i = 0; i < 6000; i += 1) {
      await sleep(i === 0 ? 0 : 5); // 방금 끝난 시험의 .then · schedule(0) 이 먼저 돌 틈
      if (w._syncingForTest() || w.diagBody().testsBusy > 0) { stuck = 0; continue; }
      if (!results || w._bufForTest().tests.length === 0) return;
      stuck += 1;
      if (stuck >= 6) { stuck = 0; await w.syncOnce(); }
    }
    assert.fail('워커가 조용해지지 않았다(30초)');
  };
  const sync = async () => { await settle({ results: false }); const r = await w.syncOnce(); assert.equal(r?.ok, true, JSON.stringify(r)); await settle(); return r; };
  const restore = () => { w.stopFocusMonWorker(); w._resetForTest(); w._runnerForTest.test = saved.test; config.agent.centralUrl = saved.url; config.agent.centralToken = saved.tok; config.agent.name = saved.name; };
  /** 중앙이 닿지 않는 동기화 한 번(닫힌 포트) — 실패해야 한다. */
  const syncDown = async () => { await settle({ results: false }); const u = config.agent.centralUrl; config.agent.centralUrl = 'http://127.0.0.1:9'; try { const r = await w.syncOnce(); assert.equal(r?.ok, false, JSON.stringify(r)); await settle({ results: false }); return r; } finally { config.agent.centralUrl = u; } };
  /** 중앙은 처리했지만 그 답이 엣지에 닿지 못한 동기화 한 번(반증 3회차). */
  const syncLost = async () => {
    await settle({ results: false });
    dropReply.n = 1;
    try { const r = await w.syncOnce(); assert.equal(r?.ok, false, JSON.stringify(r)); assert.equal(dropReply.n, 0, '중앙은 그 동기화를 처리했다'); await settle({ results: false }); return r; } finally { dropReply.n = 0; }
  };
  /** runner.retry 를 센다(되돌리기는 restore 가). */
  const realRetry = w._runnerForTest.retry; const retryCalls = [];
  w._runnerForTest.retry = (...args) => { retryCalls.push(String(args[0])); return realRetry.apply(w._runnerForTest, args); };
  const restore0 = restore;
  return { fp, attempts, eps, retryCalls, state, sync, syncDown, syncLost, settle, restore: () => { w._runnerForTest.retry = realRetry; restore0(); }, stopped: (t) => !!focusAuthGuard.peekAuthStop(authDevOf(t, fp)) };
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
    // 묶는 것은 ‘시험 필요’ 표지(중앙이 준 접속처 표지)뿐이다 — 접속처 사본을 들지 않는다(다시 시험할 곳은 그때 중앙이 확인해 준 접속처)
    assert.deepEqual(w[0].test, { tep: endpointKey(registry.getTarget(t.id)) }, '거부로 멈춤 결과는 올리지 않고 표지만 묶어 둔다');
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
    assert.equal(h.attempts.length, 2, '수집 중이 아닌 대상 — 요청 하나에 시험 한 번');
    assert.equal(worker.focusMonWorkerStatus().retryDropped, 0, '미뤘다가 한 것은 버린 수가 아니다(반증 3회차 M16 — 오집계해도 시험이 몰랐다)');
    assert.equal(h.eps[1], 'sbpadmin@10.52.0.13', '중앙이 확인해 준 접속처로');
    // 올릴 결과에는 중앙이 준 표지가 그대로 실린다(표지가 빠지면 중앙이 ‘접속처를 고친 뒤의 예전 결과’ 를 가려내지 못한다)
    await h.sync();
    assert.deepEqual(sentTests.filter((x) => x[0] === t.id).at(-1), [t.id, 'ok', endpointKey(registry.getTarget(t.id))]);
    const res = store.testOf(t.id).result;
    assert.equal(res.ok, true, JSON.stringify(res)); assert.equal(res.kind, 'ok'); assert.equal(res.via, 'edge');
  } finally { h.restore(); mock.timers.reset(); }
});

test('③ 엣지 워커 — 미룸의 시한 · 상한 · 접속 정보 없이 온 요청은 미루지 않는다', async () => {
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
    assert.ok(warns.some((x) => /미뤄 둔 ‘다시 연결’ 1건을 버렸습니다 — 시한\(120초\)이 지났거나 이 노드의 시계가 뒤로 갔습니다/.test(x)), warns.join('|'));
    assert.equal(worker.focusMonWorkerStatus().retryDropped, 1, '버린 수를 상태에 싣는다(엣지 로그 push.focusMon)'); assert.equal(worker.focusMonWorkerStatus().retryWait, 0);
    const at = T0 + 10 * SEC + worker.RETRY_DEFER_TTL_MS + 2 * SEC;
    // 상한 — 넘는 요청은 받지 않고 콘솔에 남긴다
    worker._resetForTest();
    const tooSoon = worker._runnerForTest.retry; const fake = () => RU.retryTooSoon(30 * SEC);
    worker._runnerForTest.retry = fake;
    try {
      for (let i = 0; i < worker.RETRY_DEFER_MAX + 5; i += 1) worker._retryForTest.applyRetry(`fm-cap${i}`, { id: `fm-cap${i}`, host: '10.9.9.9', port: 22, username: 'u' }, at);
      assert.equal(worker._retryWaitForTest().length, worker.RETRY_DEFER_MAX);
      assert.ok(warns.some((x) => /더 받지 못했습니다/.test(x)));
      assert.equal(worker.focusMonWorkerStatus().retryWait, worker.RETRY_DEFER_MAX); assert.equal(worker.focusMonWorkerStatus().retryDropped, 5);
      // 이미 기다리는 대상의 같은 접속처 요청은 상한과 무관하게 갱신(새 항목이 아니다 · 묶어 둔 시험은 그대로)
      worker._retryForTest.applyRetry('fm-cap1', { id: 'fm-cap1', host: '10.9.9.9', port: 22, username: 'u' }, at + SEC);
      assert.equal(worker._retryWaitForTest().length, worker.RETRY_DEFER_MAX); assert.equal(worker.focusMonWorkerStatus().retryDropped, 5);
      assert.equal(worker._retryWaitForTest().find((x) => x.id === 'fm-cap1').until, at + SEC + worker.RETRY_DEFER_TTL_MS);
      // 접속 정보 없이 온 요청(retryTargets 를 모르는 옛 중앙)은 미루지 않는다 — 확인받을 접속처가 없다(기다리던 것도 버린다)
      worker._retryForTest.applyRetry('fm-cap0', null, at + SEC);
      assert.equal(worker._retryWaitForTest().some((x) => x.id === 'fm-cap0'), false);
      worker._retryForTest.applyRetry('fm-new', null, at + SEC);
      assert.equal(worker._retryWaitForTest().some((x) => x.id === 'fm-new'), false);
    } finally { worker._runnerForTest.retry = tooSoon; }
  } finally { console.warn = origWarn; h.restore(); mock.timers.reset(); }
});

test('③ 엣지 워커 — 기다리는 미룸과 접속처가 다른 시험의 ‘거부로 멈춤’ 은 묶지 않는다(그 접속처의 결과로 그대로 올린다)', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-EDGE-4B', '10.52.0.24', 'edge-l4b');
  const h = edgeHarness('edge-l4b');
  const realRetry = worker._runnerForTest.retry;
  try {
    // 기다리는 것은 고치기 전 계정(oldacct)의 다시 연결이다 — 등록부의 지금 접속처는 sbpadmin
    worker._runnerForTest.retry = () => RU.retryTooSoon(30 * SEC);
    worker._retryForTest.applyRetry(t.id, { id: t.id, host: t.host, port: 22, username: 'oldacct' }, T0);
    assert.equal(worker._retryWaitForTest().length, 1); assert.equal(worker._retryWaitForTest()[0].test, null);
    // 지금 접속처(sbpadmin)의 시험이 ‘거부로 멈춤’ 을 돌려준다 — 묶으면 화면에 그 결과가 오지 않고, 문이 열릴 때 예전 표지로 한 번 더 접속한다
    focusAuthGuard.markAuthStopped(`fm|${t.id}`, authDevOf(t, h.fp), '키 로그인 거부');
    worker._retryForTest.startTest(t.id, { host: t.host, port: 22, username: 'sbpadmin', tep: endpointKey(registry.getTarget(t.id)) });
    await h.settle();
    // 묶지 않았으므로 결과가 곧바로 올라간다(워커가 스스로 동기화) — 그 동기화에서 중앙이 지금 접속처(sbpadmin)를 답해 예전 계정의 미룸은 버려진다
    assert.equal(store.testOf(t.id)?.result?.kind, 'auth-stopped', '그 접속처의 결과로 그대로 올라온다(묶으면 오지 않는다)');
    assert.deepEqual(worker._retryWaitForTest(), [], '예전 계정의 미룸은 중앙의 확인으로 버려진다');
    assert.equal(h.attempts.length, 0);
  } finally { worker._runnerForTest.retry = realRetry; h.restore(); mock.timers.reset(); }
});

test('③ 엣지 워커 — 문이 열린 동기화의 순서: 미룸이 이번 시험보다 먼저 · 새 다시 연결이 오면 묶어 둔 시험을 바로 · 문 전에는 러너를 다시 부르지 않는다 · 기다리는 동안 2초 주기', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const a = edgeTarget('LOGIN-EDGE-5', '10.52.0.15', 'edge-l5');
  const b = edgeTarget('LOGIN-EDGE-6', '10.52.0.16', 'edge-l5');
  const h = edgeHarness('edge-l5');
  try {
    h.state.keyInstalled = true;
    // 준비: 두 대상 모두 다시 연결 한 번(러너의 문이 닫힌다) → 그 뒤 거부로 멈춘 상태
    for (const t of [a, b]) store.requestEdgeRetry(t.id, 'edge-l5');
    await h.sync();
    for (const t of [a, b]) focusAuthGuard.markAuthStopped(`fm|${t.id}`, authDevOf(t, h.fp), '키 로그인 거부');
    // 20초 뒤 둘 다 다시 연결 → 미룸. a 는 시험이 같이 와 ‘거부로 멈춤’ 이 묶인다 · b 는 시험 없이
    mock.timers.setTime(T0 + 20 * SEC);
    for (const t of [a, b]) store.requestEdgeRetry(t.id, 'edge-l5');
    store.requestEdgeTest(a.id, 'edge-l5');
    await h.sync();
    const waitOf = (t) => worker._retryWaitForTest().find((x) => x.id === t.id);
    assert.equal(worker._retryWaitForTest().length, 2); assert.ok(waitOf(a).test); assert.equal(waitOf(b).test, null);
    assert.equal(worker.focusMonWorkerStatus().nextMs, 2000, '기다리는 미룸이 있으면 쉬지 않는다(2초 주기 — 쉬는 주기면 문이 열려도 최대 60초 늦는다)');
    // 문이 열리기 전의 동기화 — 러너를 다시 부르지 않는다(문 판정은 러너가 알려 준 시각 하나)
    const callsBefore = h.retryCalls.length;
    mock.timers.setTime(T0 + 40 * SEC); await h.sync();
    assert.equal(h.retryCalls.length, callsBefore, '문이 열리기 전에는 러너를 부르지 않는다'); assert.equal(h.attempts.length, 0);
    // 문이 열린 동기화: b 에는 **새 시험**이 같이 온다 — 미룸이 먼저 정지를 풀어야 그 시험이 접속한다(시험이 먼저면 ‘거부로 멈춤’ 이 올라간다)
    //                  a 에는 **새 다시 연결**이 같이 온다 — 지금 실행되므로 묶어 둔 시험을 바로 한다(안 하면 중앙이 60초 뒤 다시 보낼 때까지 결과가 없다)
    mock.timers.setTime(T0 + 61 * SEC);
    store.requestEdgeTest(b.id, 'edge-l5');
    store.requestEdgeRetry(a.id, 'edge-l5');
    await h.sync(); await h.sync();
    // 올린 결과 둘 다 중앙이 준 접속처 표지를 싣는다 — a 는 묶어 뒀다가 지금 한 시험(applyRetry 길) · b 는 이번에 온 시험
    for (const t of [a, b]) assert.deepEqual(sentTests.filter((x) => x[0] === t.id).at(-1), [t.id, 'ok', endpointKey(registry.getTarget(t.id))]);
    assert.equal(worker._retryWaitForTest().length, 0); assert.equal(h.stopped(a), false); assert.equal(h.stopped(b), false);
    assert.equal(h.attempts.length, 2, '대상마다 한 번씩');
    assert.equal(store.testOf(b.id)?.result?.kind, 'ok', JSON.stringify(store.testOf(b.id)));
    assert.equal(store.testOf(a.id)?.result?.kind, 'ok', JSON.stringify(store.testOf(a.id)));
    assert.ok(worker.focusMonWorkerStatus().nextMs > 2000, `기다리는 것이 없으면 쉬는 주기로(${worker.focusMonWorkerStatus().nextMs})`);
  } finally { h.restore(); mock.timers.reset(); }
});

/* ── ③ 반증 반영(F1 · F3 · F4 · F5) ─────────────────────────────────────────── */
/** 대상 하나를 ‘러너의 문이 닫혔고 · 거부로 멈춘’ 상태로 만든 뒤 20초 뒤의 다시 연결 + 시험을 미뤄 둔다(묶어 둔 시험 포함). */
async function deferWithHeldTest(h, agent, targets) {
  for (const t of targets) store.requestEdgeRetry(t.id, agent);
  await h.sync();                                                     // T0 — 러너의 문이 닫힌다
  for (const t of targets) focusAuthGuard.markAuthStopped(`fm|${t.id}`, authDevOf(t, h.fp), '키 로그인 거부');
  mock.timers.setTime(T0 + 20 * SEC);
  for (const t of targets) { store.requestEdgeRetry(t.id, agent); store.requestEdgeTest(t.id, agent); }
  await h.sync();
  const w = worker._retryWaitForTest();
  assert.equal(w.length, targets.length, '문에 걸려 미뤘다'); assert.ok(w.every((x) => x.test), '거부로 멈춤 결과를 묶어 뒀다');
}

test('③ 반증 F1 — 미룬 뒤 접속처를 고침 · 대상을 지움 · 담당 노드를 옮김: 예전 접속처로 정지를 풀지도 로그인하지도 않는다(실제 PUT · DELETE · 옮김 뒤 syncOnce)', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const a = edgeTarget('LOGIN-F1-EDIT', '10.52.1.11', 'edge-f1');
  const b = edgeTarget('LOGIN-F1-DEL', '10.52.1.12', 'edge-f1');
  const c = edgeTarget('LOGIN-F1-MOVE', '10.52.1.13', 'edge-f1');
  const d = edgeTarget('LOGIN-F1-SAME', '10.52.1.14', 'edge-f1');
  const h = edgeHarness('edge-f1');
  const warns = []; const origWarn = console.warn; console.warn = (...x) => { warns.push(x.join(' ')); };
  try {
    h.state.keyInstalled = true;
    await deferWithHeldTest(h, 'edge-f1', [a, b, c, d]);
    // 운영자가 그사이: a 의 계정을 고치고 · b 를 지우고 · c 를 중앙으로 옮긴다(d 는 그대로) — 모두 수집 중이 아닌 ‘시험만 한 서버’
    mock.timers.setTime(T0 + 30 * SEC);
    let r = await call('PUT', `/api/tools/focus-mon/targets/${a.id}`, { username: 'dvcmon' });
    assert.equal(r.status, 200, r.text); assert.equal(r.body.moved, true);
    assert.equal((await call('DELETE', `/api/tools/focus-mon/targets/${b.id}`)).status, 200);
    r = await call('POST', '/api/tools/focus-mon/targets/move', { from: 'edge-f1', to: '', ids: [c.id] });
    assert.equal(r.status, 200, r.text); assert.deepEqual(r.body.moved, [c.id]);
    const callsBefore = h.retryCalls.length;
    // 다음 동기화(문이 열리기 전) — 중앙이 확인해 주지 않은 셋은 여기서 버려진다
    await h.sync();
    assert.deepEqual(worker._retryWaitForTest().map((x) => x.id), [d.id], '고침 · 삭제 · 옮김은 버리고 그대로인 것만 남긴다');
    assert.equal(worker.focusMonWorkerStatus().retryDropped, 3);
    assert.ok(warns.some((x) => /미뤄 둔 ‘다시 연결’ 3건을 버렸습니다 — 중앙이 그 접속처를 확인해 주지 않았습니다/.test(x)), warns.join('|'));
    // 문이 열린 뒤 — 예전 접속처로는 러너도 시험도 가지 않는다 · 그대로인 d 만 한다
    mock.timers.setTime(T0 + 61 * SEC);
    await h.sync(); await h.sync();
    assert.deepEqual(h.retryCalls.slice(callsBefore), [d.id], '러너의 다시 연결은 그대로인 대상 하나뿐');
    assert.deepEqual(h.eps, ['sbpadmin@10.52.1.14'], `로그인 시도는 그대로인 대상 하나뿐(${h.eps.join(' · ')})`);
    for (const t of [a, b, c]) assert.equal(h.stopped(t), true, `예전 접속처의 정지를 풀지 않는다(${t.name})`);
    assert.equal(h.stopped(d), false); assert.equal(store.testOf(d.id)?.result?.kind, 'ok');
    assert.equal(worker._retryWaitForTest().length, 0);
  } finally { console.warn = origWarn; h.restore(); mock.timers.reset(); }
});

test('③ 반증 F1(R1b) — 미룬 뒤 계정을 고치고 다시 누르면 묶어 둔 예전 접속처의 시험을 돌리지 않는다 · 새 접속처로 한 번만', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-F1B', '10.52.1.21', 'edge-f1b');
  const h = edgeHarness('edge-f1b');
  try {
    h.state.keyInstalled = true;
    await deferWithHeldTest(h, 'edge-f1b', [t]);
    // 동기화가 끊겼다 돌아오기 전에(미룸은 남아 있다) 계정을 고치고 화면에서 다시 연결 — 중앙 문은 접속처가 달라 열려 있다
    mock.timers.setTime(T0 + 70 * SEC);
    let r = await call('PUT', `/api/tools/focus-mon/targets/${t.id}`, { username: 'dvcmon' });
    assert.equal(r.status, 200, r.text);
    r = await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {});
    assert.equal(r.status, 200, r.text); assert.equal(r.body.test, true);
    await h.sync(); await h.sync();
    assert.deepEqual(h.eps, ['dvcmon@10.52.1.21'], `고치기 전 계정으로 로그인하지 않는다(${h.eps.join(' · ')})`);
    assert.equal(worker._retryWaitForTest().length, 0);
    assert.equal(store.testOf(t.id)?.result?.kind, 'ok');
  } finally { h.restore(); mock.timers.reset(); }
});

test('③ 반증 F1 — retryHold 를 모르는 옛 중앙이면 미룸을 실행하지 않고 버린다 · 중앙의 답은 그 엣지가 맡은 대상만(retryHoldFor)', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-F1-OLD', '10.52.1.31', 'edge-f1o');
  const other = edgeTarget('LOGIN-F1-OTHER', '10.52.1.32', 'edge-f1x');
  const h = edgeHarness('edge-f1o');
  const warns = []; const origWarn = console.warn; console.warn = (...x) => { warns.push(x.join(' ')); };
  try {
    // 중앙의 답 — 맡은 대상만 · 글자 id 만 · 중복 한 번 · 상한
    const mine = new Map([[t.id, t]]);
    assert.deepEqual(EDGE.retryHoldFor([t.id, other.id, t.id, 7, null, 'x'.repeat(65), { id: t.id }], mine), [{ id: t.id, host: '10.52.1.31', port: 22, username: 'sbpadmin' }]);
    assert.deepEqual(EDGE.retryHoldFor('nope', mine), []); assert.deepEqual(EDGE.retryHoldFor(null, mine), []);
    assert.equal(EDGE.retryHoldFor(Array.from({ length: 500 }, () => t.id), mine).length, 1);
    assert.equal(EDGE.RETRY_HOLD_MAX, worker.RETRY_DEFER_MAX, '엣지가 싣는 상한과 중앙이 읽는 상한이 같다');
    const many = new Map(Array.from({ length: EDGE.RETRY_HOLD_MAX + 20 }, (_, i) => [`fm-many${i}`, { id: `fm-many${i}`, host: '10.9.0.1', port: 22, username: 'u' }]));
    assert.equal(EDGE.retryHoldFor([...many.keys()], many).length, EDGE.RETRY_HOLD_MAX, '한 번에 답하는 수의 상한(반증 2회차 — 상한을 빼도 시험이 몰랐다)');
    // 실제 동기화 응답: 칸을 실은 엣지에게만 답한다 · 남의 대상은 답하지 않는다
    let res = EDGE.handleEdgeSync('edge-f1o', { v: 1, retryWait: [t.id, other.id] });
    assert.deepEqual(res.retryHold, [{ id: t.id, host: '10.52.1.31', port: 22, username: 'sbpadmin' }]);
    res = EDGE.handleEdgeSync('edge-f1o', { v: 1 });
    assert.equal('retryHold' in res, false);
    // 옛 중앙 흉내 — 응답에서 retryHold 를 뺀다(워커의 fetch 를 감싼다)
    h.state.keyInstalled = true;
    await deferWithHeldTest(h, 'edge-f1o', [t]);
    await h.sync();                                 // 받았다는 알림까지 보낸 뒤에 옛 중앙으로 바꾼다(대기열에 남은 요청을 옛 방식이 한 번 더 꺼내 주지 않게 — 실제로는 한 프로세스가 두 방식을 오가지 않는다)
    assert.deepEqual(queueOf('edge-f1o'), []);
    oldCentral.on = true; oldCentral.sawHold.length = 0;
    try {
      const callsBefore = h.retryCalls.length;
      mock.timers.setTime(T0 + 61 * SEC);            // 문은 열렸다 — 확인이 없으면 그래도 하지 않는다
      await h.sync(); await h.sync();
      assert.equal(oldCentral.sawHold[0], true, '새 중앙은 답을 실었다(시험이 지웠다)');
      assert.equal(worker._retryWaitForTest().length, 0); assert.equal(h.retryCalls.length, callsBefore, '러너를 부르지 않았다');
      assert.equal(h.attempts.length, 0); assert.equal(h.stopped(t), true, '정지 그대로 — 예전 판과 같다(요청이 사라진다)');
      assert.equal(worker.focusMonWorkerStatus().retryDropped, 1);
      assert.ok(warns.some((x) => /중앙이 그 접속처를 확인해 주지 않았습니다/.test(x)), warns.join('|'));
      // 옛 중앙의 ‘다시 연결’(표지 없음)은 예전처럼 받는 대로 한다 — 기억하지도 알리지도 않는다(반증 3회차)
      mock.timers.setTime(T0 + 130 * SEC);
      store.requestEdgeRetry(t.id, 'edge-f1o');
      await h.sync();
      assert.equal(h.retryCalls.length, callsBefore + 1, '표지가 없어도 한다'); assert.equal(h.stopped(t), false);
      assert.deepEqual(worker._retrySeenForTest(), [], '표지가 없으면 기억할 것이 없다');
      assert.deepEqual(queueOf('edge-f1o'), [], '옛 중앙은 꺼내면 지운다');
      await h.sync();
      assert.equal(h.retryCalls.length, callsBefore + 1, '다시 오지 않는다'); assert.deepEqual(sentAcks.at(-1), {}, '알릴 것이 없어도 칸은 싣는다');
    } finally { oldCentral.on = false; }
  } finally { console.warn = origWarn; h.restore(); mock.timers.reset(); }
});

test('③ 반증 F5 — 중앙이 닿지 않는 동기화에서는 미룸을 실행하지 않는다 · 그래도 시한은 본다 · 문이 다시 닫혀 있으면 버리지 않고 다시 미룬다', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-F5', '10.52.1.41', 'edge-f5');
  const h = edgeHarness('edge-f5');
  try {
    h.state.keyInstalled = true;
    await deferWithHeldTest(h, 'edge-f5', [t]);
    await h.sync();                                                    // 접속처 확인을 한 번 받는다(다음부터 실행 후보)
    const callsBefore = h.retryCalls.length;
    // 문이 열렸지만 중앙이 닿지 않는다 — 혼자 로그인하지 않는다(미룸은 그대로)
    mock.timers.setTime(T0 + 61 * SEC);
    await h.syncDown();
    assert.equal(h.retryCalls.length, callsBefore, '실패한 동기화에서는 러너를 부르지 않는다'); assert.equal(h.attempts.length, 0);
    assert.equal(worker._retryWaitForTest().length, 1); assert.equal(h.stopped(t), true);
    assert.equal(worker.focusMonWorkerStatus().nextMs, 2000, '기다리는 미룸이 있으면 실패 뒤에도 2초 주기(물러남 첫 단계)');
    // 문이 다시 닫혀 있으면(러너가 too-soon) 버리지 않고 알려 준 만큼 다시 미룬다
    const real = worker._runnerForTest.retry; let once = true;
    worker._runnerForTest.retry = (...args) => (once ? ((once = false), RU.retryTooSoon(7 * SEC)) : real(...args));
    try {
      await h.sync();
      const w = worker._retryWaitForTest();
      assert.equal(w.length, 1, '버리지 않는다'); assert.equal(w[0].dueAt, T0 + 68 * SEC); assert.ok(w[0].test, '묶어 둔 시험도 그대로');
      assert.equal(w[0].until, T0 + 20 * SEC + worker.RETRY_DEFER_TTL_MS, '다시 미뤄도 시한은 처음 그대로(반증 3회차 N15 — 늘리면 끝없이 미룬다)');
      assert.equal(h.attempts.length, 0);
      mock.timers.setTime(T0 + 69 * SEC);
      await h.sync(); await h.sync();
      assert.equal(worker._retryWaitForTest().length, 0); assert.equal(h.stopped(t), false); assert.equal(h.attempts.length, 1);
      assert.equal(store.testOf(t.id)?.result?.kind, 'ok');
    } finally { worker._runnerForTest.retry = real; }
    // 시한 — 중앙이 계속 닿지 않아도 지나면 버린다(finally 의 expireRetryWait)
    mock.timers.setTime(T0 + 200 * SEC);
    focusAuthGuard.markAuthStopped(`fm|${t.id}`, authDevOf(t, h.fp), '키 로그인 거부');
    store.requestEdgeRetry(t.id, 'edge-f5'); await h.sync();           // 문이 열려 바로 한다
    mock.timers.setTime(T0 + 210 * SEC);
    focusAuthGuard.markAuthStopped(`fm|${t.id}`, authDevOf(t, h.fp), '키 로그인 거부');
    store.requestEdgeRetry(t.id, 'edge-f5'); await h.sync();           // 문에 걸려 미룸
    assert.equal(worker._retryWaitForTest().length, 1);
    const dropped = worker.focusMonWorkerStatus().retryDropped;
    mock.timers.setTime(T0 + 210 * SEC + worker.RETRY_DEFER_TTL_MS + SEC);
    await h.syncDown();
    assert.equal(worker._retryWaitForTest().length, 0, '동기화가 실패해도 시한이 지난 미룸은 버린다');
    assert.equal(worker.focusMonWorkerStatus().retryDropped, dropped + 1); assert.equal(h.stopped(t), true);
  } finally { h.restore(); mock.timers.reset(); }
});

test('③ 벽시계가 뒤로 가면 엣지의 미룸을 버린다 — 역행한 만큼 묵혔다가 몇 시간 전의 클릭을 실행하지 않는다', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-CLK', '10.52.1.51', 'edge-clk');
  const h = edgeHarness('edge-clk');
  const warns = []; const realWarn = console.warn; console.warn = (...a) => { warns.push(a.join(' ')); };
  try {
    h.state.keyInstalled = true;
    await deferWithHeldTest(h, 'edge-clk', [t]);                       // T0+20초에 미뤘다(문은 T0+60초 · 시한은 그 뒤)
    assert.equal(worker._retryWaitForTest()[0].at, T0 + 20 * SEC, '만든 시각을 적어 둔다');
    const callsBefore = h.retryCalls.length; const dropped = worker.focusMonWorkerStatus().retryDropped;
    mock.timers.setTime(T0 - 9 * 3600 * SEC);                          // 9시간 뒤로 — 한쪽 비교(now >= until)면 9시간 넘게 남아 있다가 실행된다
    await h.syncDown();                                                // 시한은 동기화가 실패해도 본다(finally)
    assert.equal(worker._retryWaitForTest().length, 0, '버렸다');
    assert.equal(worker.focusMonWorkerStatus().retryDropped, dropped + 1);
    assert.equal(h.retryCalls.length, callsBefore, '러너를 부르지 않았다'); assert.equal(h.attempts.length, 0); assert.equal(h.stopped(t), true);
    assert.ok(warns.some((x) => /미뤄 둔 ‘다시 연결’ 1건을 버렸습니다 — 시한\(120초\)이 지났거나 이 노드의 시계가 뒤로 갔습니다/.test(x)), warns.join('|'));
  } finally { console.warn = realWarn; h.restore(); mock.timers.reset(); }
});

test('③ 반증 F3 — 문이 열렸을 때 할 일이 남아 있지 않으면 하지 않는다: 풀 정지가 없는 대상 · 정상 수집 중인 수집기(runner.retryNeeded)', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-F3', '10.52.1.51', 'edge-f3');
  const h = edgeHarness('edge-f3');
  try {
    h.state.keyInstalled = true;
    await deferWithHeldTest(h, 'edge-f3', [t]);
    await h.sync();
    // 그사이 정지가 풀렸다(다른 경로로 접속이 됐다) — 문이 열려도 러너를 부르지 않는다(멀쩡한 세션을 끊고 다시 로그인하지 않는다). 묶어 둔 시험만 한 번
    focusAuthGuard.clearAuthStop(`fm|${t.id}`);
    const callsBefore = h.retryCalls.length;
    mock.timers.setTime(T0 + 61 * SEC);
    await h.sync(); await h.sync();
    assert.equal(h.retryCalls.length, callsBefore, '할 일이 없으면 러너의 다시 연결을 부르지 않는다');
    assert.equal(worker._retryWaitForTest().length, 0); assert.equal(h.attempts.length, 1, '묶어 둔 시험은 한 번');
    assert.equal(store.testOf(t.id)?.result?.kind, 'ok');
  } finally { h.restore(); mock.timers.reset(); }
  // 러너의 판정(순수에 가깝게) — 수집 중이 아닌 대상: 풀 정지가 있을 때만 · 접속 정보가 없으면 아니다
  const r = RU.createRunner({ keys: KEYS, sink: { sample() {}, procs() {}, status() {} }, connect: () => new Promise(() => {}) });
  const x = { id: 'fm-login00f3', host: '10.1.0.33', port: 22, username: 'dvcmon' };
  try {
    assert.equal(r.retryNeeded(x.id, x), false); assert.equal(r.retryNeeded(x.id, null), false);
    focusAuthGuard.markAuthStopped(`fm|${x.id}`, authDevOf(x, 'SHA256:loginfp'), '키 로그인 거부');
    assert.equal(r.retryNeeded(x.id, x), true);
    assert.equal(r.retryNeeded(x.id, { ...x, username: 'other' }), false, '다른 계정의 정지는 이 접속처의 할 일이 아니다');
    // 수집기가 있으면 그 상태로 — 정지로 멈춘 수집기는 할 일이 있다 · 접속 중(정상 포함)이면 없다
    r.reconcile([{ ...x, interval: 2, procEvery: 5 }]);
    // **같은 틱**(반증 2회차 C1) — 방금 만든 수집기는 첫 접속 전이라 ‘접속 중’ 이다. 풀 정지가 남아 있으면 할 일이 있다
    //   (예전: 상태만 보고 false → 엣지 워커가 한 동기화 안에서 조정 다음에 물어 미뤄 둔 요청을 기록 없이 버렸다 · 20ms 뒤에 묻던 이 시험은 그것을 보지 못했다)
    assert.equal(r.statuses()[x.id].state, 'connecting'); assert.equal(r.retryNeeded(x.id, x), true, '접속 중이어도 풀 정지가 있으면 한다');
    assert.equal(r.retryNeeded(x.id, null), false, '접속 정보가 없으면 정지를 알 수 없다 — 접속 중인 수집기를 건드리지 않는다');
    assert.equal(r.retryNeeded(x.id, { ...x, username: 'other' }), false, '다른 계정의 정지는 아니다');
    await new Promise((res) => setTimeout(res, 20));
    assert.equal(r.statuses()[x.id].state, 'auth'); assert.equal(r.retryNeeded(x.id, x), true); assert.equal(r.retryNeeded(x.id, null), true, '멈춘 수집기는 접속 정보가 없어도 할 일이 있다');
    focusAuthGuard.clearAuthStop(`fm|${x.id}`);
    r.stopAll(); r.reconcile([{ ...x, interval: 2, procEvery: 5 }]);
    assert.equal(r.statuses()[x.id].state, 'connecting'); assert.equal(r.retryNeeded(x.id, x), false, '같은 틱 — 풀 정지가 없으면 접속 중인 수집기를 건드리지 않는다');
    await new Promise((res) => setTimeout(res, 20));
    assert.equal(r.statuses()[x.id].state, 'connecting'); assert.equal(r.retryNeeded(x.id, x), false, '접속 중이고 정지가 없으면 건드리지 않는다');
    // 문을 보지도 쓰지도 않는다
    assert.equal(r.retry(x.id, x).ok, true);
    // 정상(ok)인 수집기 — 데모 대상은 SSH 없이 곧 ‘정상’ 이 된다. 정지가 없으면 건드리지 않고, 정지가 있으면(세션이 이어지는 동안 시험이 거부됨) 할 일이 있다
    const d = { id: 'fm-d0000000', host: '10.48.9.9', port: 22, username: 'dvcmon' };
    r.reconcile([{ ...d, interval: 2, procEvery: 5 }]);
    for (let i = 0; i < 200 && r.statuses()[d.id].state !== 'ok'; i += 1) await new Promise((res) => setTimeout(res, 10));
    assert.equal(r.statuses()[d.id].state, 'ok'); assert.equal(r.retryNeeded(d.id, d), false, '정상이고 정지가 없으면 건드리지 않는다'); assert.equal(r.retryNeeded(d.id, null), false);
    focusAuthGuard.markAuthStopped(`fm|${d.id}`, authDevOf(d, 'SHA256:loginfp'), '키 로그인 거부(연결 시험)');
    try { assert.equal(r.retryNeeded(d.id, d), true, '정상이어도 풀 정지가 있으면 한다(문에 걸리지 않은 클릭과 같게)'); } finally { focusAuthGuard.clearAuthStop(`fm|${d.id}`); }
  } finally { r.stopAll(); focusAuthGuard.clearAuthStop(`fm|${x.id}`); }
  // 정지를 읽지 못하면(키 정보가 던짐) 한다 — 사람이 누른 요청을 조용히 버리지 않는다(반증 2회차 R7)
  const rBad = RU.createRunner({ keys: { keyInfo() { throw new Error('boom'); }, privateKeyForConnect: () => 'PEM' }, sink: { sample() {}, procs() {}, status() {} }, connect: () => new Promise(() => {}) });
  assert.equal(rBad.retryNeeded('fm-login00r7', x), true);
});

/* ── ③ 반증 2회차(C1 · 살아남은 변이 8건) ─────────────────────────────────────── */
test('③ 반증 2회차 — 할 일 판정이 던지면 한다(버리지 않는다) · 다시 미룰 때 묶어 둔 시험을 잃지 않는다', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-R2-A', '10.52.2.11', 'edge-r2a');
  const h = edgeHarness('edge-r2a');
  const realNeeded = worker._runnerForTest.retryNeeded;
  try {
    h.state.keyInstalled = true;
    await deferWithHeldTest(h, 'edge-r2a', [t]);
    // 문이 닫힌 동안 같은 접속처의 요청이 또 왔다(중앙이 재시작해 중앙의 문이 비었을 때) — 다시 미루되 묶어 둔 시험(표지)을 잃지 않는다 · 시한은 새로
    const held = worker._retryWaitForTest()[0].test;
    mock.timers.setTime(T0 + 30 * SEC);
    store.requestEdgeRetry(t.id, 'edge-r2a');
    await h.sync();
    const w = worker._retryWaitForTest();
    assert.equal(w.length, 1); assert.deepEqual(w[0].test, held, '묶어 둔 시험을 이어 간다'); assert.ok(held && held.tep);
    assert.equal(w[0].until, T0 + 30 * SEC + worker.RETRY_DEFER_TTL_MS); assert.equal(w[0].dueAt, T0 + 60 * SEC);
    assert.equal(h.attempts.length, 0, '아직 로그인하지 않았다');
    // 할 일 판정이 던진다 — 판정을 못 했으면 한다
    worker._runnerForTest.retryNeeded = () => { throw new Error('boom'); };
    const callsBefore = h.retryCalls.length;
    mock.timers.setTime(T0 + 61 * SEC);
    await h.sync(); await h.sync();
    assert.equal(h.retryCalls.length, callsBefore + 1, '러너의 다시 연결을 한 번 불렀다');
    assert.equal(worker._retryWaitForTest().length, 0); assert.equal(h.stopped(t), false, '정지가 풀렸다');
    assert.equal(h.attempts.length, 1, '묶어 둔 시험 한 번'); assert.equal(store.testOf(t.id)?.result?.kind, 'ok');
  } finally { worker._runnerForTest.retryNeeded = realNeeded; h.restore(); mock.timers.reset(); }
});

test('③ 반증 2회차 — 러너가 다시 연결을 하지 못했으면(거절 · 던짐 · 답 없음) 묶어 둔 시험을 돌리지 않는다', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-R2-B', '10.52.2.12', 'edge-r2b');
  const h = edgeHarness('edge-r2b');
  const fakeTest = worker._runnerForTest.test; let tests = 0;
  worker._runnerForTest.test = (...a) => { tests += 1; return fakeTest(...a); };
  const countedRetry = worker._runnerForTest.retry;
  try {
    h.state.keyInstalled = true;
    const ep = { id: t.id, host: t.host, port: 22, username: t.username };
    const fails = [() => ({ ok: false, code: 'not-running', reason: 'x' }), () => { throw new Error('boom'); }, () => null];
    for (let i = 0; i < fails.length; i += 1) {
      // 묶어 둔 시험이 있는 미룸 하나를 손으로 만든다(문에 걸림 → 그 대상의 시험이 ‘거부로 멈춤’)
      const at = T0 + i * 200 * SEC; mock.timers.setTime(at);
      focusAuthGuard.markAuthStopped(`fm|${t.id}`, authDevOf(t, h.fp), '키 로그인 거부');
      worker._runnerForTest.retry = () => RU.retryTooSoon(40 * SEC);
      assert.equal(worker._retryForTest.applyRetry(t.id, ep, at), false);
      worker._retryForTest.startTest(t.id, { host: t.host, port: 22, username: t.username, tep: 'ep-mark' });
      await h.settle({ results: false });
      assert.deepEqual(worker._retryWaitForTest().map((x) => x.test), [{ tep: 'ep-mark' }], '거부로 멈춤을 묶어 뒀다');
      const before = tests;
      worker._runnerForTest.retry = fails[i];
      worker._retryForTest.applyRetry(t.id, ep, at + 10 * SEC);
      await h.settle({ results: false });
      assert.equal(tests, before, `${i}: 다시 연결을 하지 못했으면 시험도 하지 않는다`);
      assert.equal(worker._retryWaitForTest().length, 0);
    }
    // 대조 — 러너가 했으면 묶어 둔 시험을 바로 한다
    const at = T0 + 900 * SEC; mock.timers.setTime(at);
    focusAuthGuard.markAuthStopped(`fm|${t.id}`, authDevOf(t, h.fp), '키 로그인 거부');
    worker._runnerForTest.retry = () => RU.retryTooSoon(40 * SEC);
    worker._retryForTest.applyRetry(t.id, ep, at);
    worker._retryForTest.startTest(t.id, { host: t.host, port: 22, username: t.username, tep: 'ep-mark' });
    await h.settle({ results: false });
    const before = tests;
    worker._runnerForTest.retry = (id, target) => { focusAuthGuard.clearAuthStop(`fm|${id}`, { verified: false }); return { ok: true, running: false, target }; };
    assert.equal(worker._retryForTest.applyRetry(t.id, ep, at + 10 * SEC), true);
    await h.settle({ results: false });
    assert.equal(tests, before + 1, '했으면 묶어 둔 시험 한 번');
  } finally { worker._runnerForTest.retry = countedRetry; h.restore(); mock.timers.reset(); }
});

test('③ 반증 2회차 — 중앙의 retryHold 는 아는 칸 · 글자만 받는다(holdMapOf) · 칸이 없으면 null(옛 중앙) · 지난 미룸은 중앙이 이 기능을 모르는 동안에도 버린다', async () => {
  const f = worker._retryForTest.holdMapOf;
  assert.equal(f(undefined), null); assert.equal(f({}), null); assert.equal(f('x'), null); assert.equal(f(null), null);
  const m = f([{ id: 'a', host: '10.0.0.1', port: '2222', username: 'u', extra: 1 }, null, 'x', 7, { id: 5, host: 'h', username: 'u' }, { id: 'b', host: 5, username: 'u' }, { id: 'c', host: 'h', username: ['u'] }, { id: 'd', host: 'h', port: 'zz', username: 'u' }]);
  assert.deepEqual([...m.keys()], ['a', 'd'], '글자가 아닌 id · 주소 · 계정은 받지 않는다');
  assert.deepEqual(m.get('a'), { id: 'a', host: '10.0.0.1', port: 2222, username: 'u' }, '아는 칸만'); assert.equal(m.get('d').port, 22);
  assert.equal(f(Array.from({ length: worker.RETRY_DEFER_MAX + 30 }, (_, i) => ({ id: `i${i}`, host: 'h', username: 'u' }))).size, worker.RETRY_DEFER_MAX);
  // 중앙이 이 엔드포인트를 모른다(404 · 까닭 글 없음) — 워커는 1시간 동안 동기화를 쉬고 이른 return 을 탄다. 그동안에도 지난 미룸은 버린다
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-R2-C', '10.52.2.13', 'edge-r2c');
  const h = edgeHarness('edge-r2c');
  const realRetry = worker._runnerForTest.retry;
  try {
    worker._runnerForTest.retry = () => RU.retryTooSoon(30 * SEC);
    worker._retryForTest.applyRetry(t.id, { id: t.id, host: t.host, port: 22, username: t.username }, T0);
    assert.equal(worker.focusMonWorkerStatus().retryWait, 1);
    noEndpoint.on = true;
    let r = await worker.syncOnce();
    assert.equal(r?.status, 404); assert.equal(r?.kind, 'no-endpoint');
    mock.timers.setTime(T0 + 60 * SEC);
    assert.equal(await worker.syncOnce(), null, '쉬는 동안은 보내지 않는다'); assert.equal(worker.focusMonWorkerStatus().retryWait, 1, '시한 전');
    mock.timers.setTime(T0 + worker.RETRY_DEFER_TTL_MS + SEC);
    assert.equal(await worker.syncOnce(), null);
    assert.equal(worker.focusMonWorkerStatus().retryWait, 0, '시한이 지난 미룸은 이른 return 에서도 버린다'); assert.equal(worker.focusMonWorkerStatus().retryDropped, 1);
    assert.equal(h.stopped(t), false);
  } finally { noEndpoint.on = false; worker._runnerForTest.retry = realRetry; h.restore(); mock.timers.reset(); }
});

test('③ 반증 2회차 — 중앙이 직접 맡은 대상의 429 도 작업 기록에 거부로 · 문 정리(열쇠 1,000개 초과)는 아직 닫힌 문을 열지 않는다', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const realTest = svc.localRunner.test; let localTests = 0;
  svc.localRunner.test = async () => { localTests += 1; return { ok: false, kind: 'unreachable', error: '시험용', ms: 1 }; };
  try {
    const post = (id) => call('POST', `/api/tools/focus-mon/targets/${id}/retry`, {});
    const c = registry.addTarget({ name: 'LOGIN-R2-CENTRAL', host: '10.52.2.21', port: 22, username: 'sbpadmin' }, { agents: [] }).target;
    let r = await post(c.id);
    assert.equal(r.status, 200, r.text); assert.equal(r.body.via, 'central'); assert.equal(localTests, 1);
    mock.timers.setTime(T0 + 20 * SEC);
    r = await post(c.id);
    assert.equal(r.status, 429); assert.equal(r.body.code, 'too-soon'); assert.equal(r.body.waitMs, 40 * SEC); assert.equal(localTests, 1);
    const lines = listAudit({ limit: 50, q: 'focus-mon.target.retry' }).items.filter((e) => e.action === 'focus-mon.target.retry' && e.target === 'LOGIN-R2-CENTRAL');
    assert.equal(lines.length, 2, JSON.stringify(lines));
    const denied = lines.filter((e) => e.result === 'denied');
    assert.equal(denied.length, 1, '중앙 직접 대상의 거절도 거부로 남는다'); assert.equal(String(denied[0].status), '429'); assert.match(denied[0].detail, /60초 문 — 하지 않음/);
    // 문 정리 — 열쇠가 1,000개를 넘으면 지난 것만 지운다. 접속처를 1,001번 바꿔 가며 눌러 열쇠를 채운다(모두 같은 시각 = 모두 아직 닫힌 문)
    const e = edgeTarget('LOGIN-R2-GATE', '10.52.2.22', 'edge-r2g');
    mock.timers.setTime(T0 + 300 * SEC);
    for (let i = 0; i <= 1000; i += 1) {
      const u = registry.updateTarget(e.id, { port: 2000 + i }, { agents: ['edge-r2g'] });
      assert.equal(u.ok, true, JSON.stringify(u));
      const rr = await post(e.id);
      assert.equal(rr.status, 200, `${i}: ${rr.text}`);
    }
    mock.timers.setTime(T0 + 310 * SEC);
    assert.equal((await post(e.id)).status, 429, '마지막 접속처의 문');
    for (const port of [2000, 2500, 2999]) {
      assert.equal(registry.updateTarget(e.id, { port }, { agents: ['edge-r2g'] }).ok, true);
      r = await post(e.id);
      assert.equal(r.status, 429, `정리가 아직 닫힌 문(포트 ${port})을 열지 않는다`); assert.equal(r.body.waitMs, 50 * SEC);
    }
    // 60초가 지난 문은 정리돼도(또는 남아 있어도) 열린다
    mock.timers.setTime(T0 + 361 * SEC);
    assert.equal((await post(e.id)).status, 200);
  } finally { svc.localRunner.test = realTest; mock.timers.reset(); }
});

test('③ 반증 F4 — 중앙 문의 열쇠는 대상 + 접속처: 계정을 고친 직후의 클릭을 막지 않는다 · 담당 노드만 옮긴 것은 막는다 · 거절한 클릭은 작업 기록에 거부로', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  try {
    const t = edgeTarget('LOGIN-F4', '10.52.1.61', 'edge-f4a'); issueAgentToken('edge-f4b');
    const post = () => call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {});
    assert.equal((await post()).status, 200);
    mock.timers.setTime(T0 + 10 * SEC);
    // 담당 노드만 옮겼다 — 같은 계정이다. 60초 안에는 다시 보내지 않는다
    let r = await call('POST', '/api/tools/focus-mon/targets/move', { from: 'edge-f4a', to: 'edge-f4b', ids: [t.id] });
    assert.equal(r.status, 200, r.text); assert.deepEqual(r.body.moved, [t.id]);
    r = await post();
    assert.equal(r.status, 429, '같은 계정 — 노드를 옮겨도 60초 문은 그대로'); assert.equal(r.body.waitMs, 50 * SEC);
    assert.deepEqual(store.takeEdgeRetries('edge-f4b'), []);
    // 계정을 고쳤다 — 다른 계정이다. 예전 접속처의 문으로 막지 않는다(예전: 429 — 50초 동안 다시 연결할 길이 없었다)
    r = await call('PUT', `/api/tools/focus-mon/targets/${t.id}`, { username: 'dvcmon' });
    assert.equal(r.status, 200, r.text);
    r = await post();
    assert.equal(r.status, 200, r.text); assert.equal(r.body.via, 'edge');
    assert.deepEqual(store.takeEdgeRetries('edge-f4b'), [t.id]);
    assert.equal((await post()).status, 429, '새 접속처도 60초에 한 번');
    // 작업 기록 — 한 것과 거절한 것이 갈린다(거절은 결과 칸 'denied' · 429)
    const lines = listAudit({ limit: 50, q: 'focus-mon.target.retry' }).items.filter((e) => e.action === 'focus-mon.target.retry' && e.target === 'LOGIN-F4');
    assert.equal(lines.length, 4, JSON.stringify(lines));
    assert.deepEqual(lines.map((e) => e.result || 'ok').sort(), ['denied', 'denied', 'ok', 'ok']);
    for (const e of lines.filter((x) => x.result === 'denied')) { assert.equal(String(e.status), '429'); assert.match(e.detail, /60초 문 — 하지 않음/); }
  } finally { mock.timers.reset(); }
});

/* ── ④ 복사한 키의 주석 ───────────────────────────────────────────────────── */
/* ── ③ 반증 3회차(확정 1 — 중앙의 답이 엣지에 닿지 못하면 ‘다시 연결’ 이 사라졌다 · 살아남은 변이 M1 · M16 · M17 · N15) ───────────── */
/** 엣지 프로세스 표지(본문 retryBoot — 반증 5회차 확정 A) — 중앙을 직접 부르는 시험이 쓰는 값. 워커를 거치는 시험은 워커가 만든 값을 싣는다. */
const BOOT = 'b00b00b00b00';
const BOOT2 = 'b00b00b00b02';
test('③ 반증 3회차 — 중앙 대기열: 엣지가 받았다고 알릴 때까지 지우지 않는다 · 같은 엣지 · 같은 표지만 지운다 · 5분 시한 · 옛 엣지는 꺼내면 지운다', () => {
  const A = 'edge-q1';
  store.requestEdgeRetry('q-t1', 'Edge-Q1', T0);
  let p = store.pendingEdgeRetries(A, T0 + SEC);
  assert.equal(p.length, 1); assert.equal(p[0].id, 'q-t1'); assert.match(p[0].rq, store.EDGE_RETRY_RQ_RE); assert.equal(p[0].again, false); assert.equal(p[0].withTest, false);
  const rq1 = p[0].rq;
  assert.deepEqual(store.pendingEdgeRetries(A, T0 + 2 * SEC), [{ id: 'q-t1', rq: rq1, again: true, withTest: false }], '꺼내도 남는다 — 두 번째부터 again(예전: 꺼내면 지웠다)');
  // 그 응답에 연결 시험을 같이 실었는가 — 적어 둔 다음 한 번만 · 다른 엣지의 응답은 상관없다
  store.noteEdgeRetryTests(A, ['q-t1', 'q-other']);
  assert.equal(store.pendingEdgeRetries(A, T0 + 3 * SEC)[0].withTest, true);
  assert.equal(store.pendingEdgeRetries(A, T0 + 3 * SEC)[0].withTest, false, '적어 두지 않은 응답은 아니다');
  store.noteEdgeRetryTests('edge-q9', ['q-t1']);
  assert.equal(store.pendingEdgeRetries(A, T0 + 3 * SEC)[0].withTest, false, '다른 엣지의 응답에 실린 시험은 상관없다');
  store.noteEdgeRetryTests(A, ['q-t1']); store.noteEdgeRetryTests('edge-q9', []);
  assert.equal(store.pendingEdgeRetries(A, T0 + 3 * SEC)[0].withTest, true, '다른 엣지의 응답이 이 엣지의 표시를 지우지 않는다');
  store.noteEdgeRetryTests(A, ['q-other']);
  assert.equal(store.pendingEdgeRetries(A, T0 + 3 * SEC)[0].withTest, false, '그 응답에 이 대상의 시험이 없었다');
  store.noteEdgeRetryTests(A, ['q-t1']); store.noteEdgeRetryTests(A, null);
  assert.equal(store.pendingEdgeRetries(A, T0 + 3 * SEC)[0].withTest, false, '목록이 아니면 없는 것');
  // 다른 엣지에게는 안 보이고 · 다른 엣지 · 다른 표지의 알림은 지우지 못한다
  assert.deepEqual(store.pendingEdgeRetries('edge-q9', T0 + 3 * SEC), []);
  assert.equal(store.ackEdgeRetries('edge-q9', new Map([['q-t1', rq1]])), 0);
  assert.equal(store.ackEdgeRetries(A, new Map([['q-t1', 'aaaaaaaaaaaa']])), 0);
  assert.equal(queueOf(A).length, 1);
  // 그사이 다시 누르면 새 표지 — 예전 요청의 알림이 새 요청을 지우지 않는다
  store.requestEdgeRetry('q-t1', A, T0 + 70 * SEC);
  assert.equal(store.ackEdgeRetries(A, new Map([['q-t1', rq1]])), 0, '예전 요청의 알림');
  p = store.pendingEdgeRetries(A, T0 + 71 * SEC);
  assert.equal(p.length, 1); assert.notEqual(p[0].rq, rq1); assert.equal(p[0].again, false, '새 요청은 처음 싣는 것');
  assert.equal(store.ackEdgeRetries(A, new Map([['q-t1', p[0].rq]])), 1);
  assert.deepEqual(store.pendingEdgeRetries(A, T0 + 72 * SEC), []); assert.deepEqual(queueOf(A), []);
  // 시한 — 5분 안에 닿지 못하면 버린다(사람의 클릭을 한참 뒤에 실행하지 않는다)
  store.requestEdgeRetry('q-t2', A, T0);
  assert.equal(store.pendingEdgeRetries(A, T0 + store.EDGE_RETRY_TTL_MS - 1).length, 1);
  assert.deepEqual(store.pendingEdgeRetries(A, T0 + store.EDGE_RETRY_TTL_MS), []);
  assert.deepEqual(queueOf(A), [], '시한이 지난 것은 지운다');
  assert.equal(store.EDGE_RETRY_TTL_MS, 5 * 60_000);
  // 벽시계가 뒤로 가면 그 시각부터 다시 5분 — 역행한 만큼 더 묵지 않고 · 버리지도 않는다
  store.requestEdgeRetry('q-t3', A, T0);
  assert.equal(store.pendingEdgeRetries(A, T0 - HOUR).length, 1);
  assert.equal(store.pendingEdgeRetries(A, T0 - HOUR + store.EDGE_RETRY_TTL_MS - 1).length, 1);
  assert.deepEqual(store.pendingEdgeRetries(A, T0 - HOUR + store.EDGE_RETRY_TTL_MS), [], '역행한 1시간 동안 묵지 않는다');
  // 그 엣지가 더는 맡지 않는 대상은 지운다
  store.requestEdgeRetry('q-t4', A, T0);
  assert.deepEqual(store.pendingEdgeRetries(A, T0 + SEC, () => false), []); assert.deepEqual(queueOf(A), []);
  // 옛 엣지 — 꺼내면 지운다 · 시한이 지난 것은 싣지 않는다(반증 3회차 M17 — 시한을 안 봐도 시험이 몰랐다)
  store.requestEdgeRetry('q-t5', A, T0); store.requestEdgeRetry('q-t6', A, T0 + 200 * SEC);
  assert.deepEqual(store.takeEdgeRetries(A, T0 + store.EDGE_RETRY_TTL_MS), ['q-t6'], '5분이 지난 q-t5 는 싣지 않는다');
  assert.deepEqual(queueOf(A), [], '실은 것도 · 지난 것도 지운다');
  // 옛 엣지 갈래도 같은 판정(edgeRetryExpired) — 벽시계가 뒤로 가도 요청을 버리지 않고 싣는다 · 경계는 알림 갈래와 같다(5분 − 1 은 싣고 · 5분은 버린다)
  store.requestEdgeRetry('q-t7', A, T0);
  assert.deepEqual(store.takeEdgeRetries(A, T0 - HOUR), ['q-t7'], '역행 — 싣는다');
  assert.deepEqual(queueOf(A), []);
  store.requestEdgeRetry('q-t8', A, T0);
  assert.deepEqual(store.takeEdgeRetries(A, T0 + store.EDGE_RETRY_TTL_MS - 1), ['q-t8'], '시한 바로 앞');
  store.requestEdgeRetry('q-t9', A, T0);
  assert.deepEqual(store.takeEdgeRetries(A, T0 + store.EDGE_RETRY_TTL_MS), [], '시한 — 싣지 않고 지운다');
  assert.deepEqual(queueOf(A), []);
});

test('③ 반증 3회차 — 엣지가 알린 ‘받은 다시 연결’ 정제(cleanRetryAck): 객체만 · 그 엣지가 지금 맡은 대상만 · 중앙이 만든 꼴의 표지만 · 상한', () => {
  const mine = new Map([['a', {}], ['b', {}], ['__proto__', {}]]);
  const rq = 'abcdef012345';
  assert.deepEqual([...EDGE.cleanRetryAck({ a: rq, b: rq.toUpperCase(), c: rq, d: 5 }, mine)], [['a', rq]]);
  for (const bad of [null, undefined, 'x', 5, true, [], [['a', rq]], [rq]]) assert.equal(EDGE.cleanRetryAck(bad, mine).size, 0, JSON.stringify(bad));
  for (const badRq of ['', 'abc', `${rq}0`, `${rq}\n`, ` ${rq}`, 12, null, {}, [rq], 'ABCDEF012345', 'ghijkl012345']) assert.equal(EDGE.cleanRetryAck({ a: badRq }, mine).size, 0, JSON.stringify(badRq));
  // JSON 으로 온 __proto__ 키(자기 속성)는 그냥 대상 id 로 본다 — 원형을 건드리지 않는다
  const viaJson = JSON.parse(`{"__proto__":"${rq}","a":"${rq}"}`);
  assert.deepEqual([...EDGE.cleanRetryAck(viaJson, mine).keys()].sort(), ['__proto__', 'a']);
  assert.equal({}.a, undefined);
  // 상속한 칸은 보지 않는다
  assert.equal(EDGE.cleanRetryAck(Object.create({ a: rq }), mine).size, 0);
  // 배열 · 글자는 번호가 대상 id 와 겹쳐도 받지 않는다
  assert.equal(EDGE.cleanRetryAck([rq], new Map([['0', {}]])).size, 0); assert.equal(EDGE.cleanRetryAck(rq, new Map([['0', {}]])).size, 0);
  // 상한 — 앞에서부터 RETRY_ACK_MAX 개만 본다(엣지가 한 번에 싣는 수보다 넉넉하다)
  assert.ok(EDGE.RETRY_ACK_MAX >= worker.RETRY_PER_SYNC, '엣지가 한 번에 받아 기억하는 수 ≤ 중앙이 읽는 상한');
  const big = {}; const mineBig = new Map();
  for (let i = 0; i < EDGE.RETRY_ACK_MAX + 50; i += 1) { big[`t${i}`] = rq; mineBig.set(`t${i}`, {}); }
  assert.equal(EDGE.cleanRetryAck(big, mineBig).size, EDGE.RETRY_ACK_MAX);
});

test('③ 반증 3회차 — 동기화 처리: 옛 엣지(알림 칸 없음)에게는 다시 보내지 않는다 · 알릴 줄 아는 엣지에게는 표지를 싣고 알릴 때까지 다시 싣는다 · 남의 것은 지우지 못한다', () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  try {
    const t = edgeTarget('LOGIN-ACK-OLD', '10.52.3.21', 'edge-k2');
    const other = edgeTarget('LOGIN-ACK-OTHER', '10.52.3.22', 'edge-k3');
    const ep = { id: t.id, host: '10.52.3.21', port: 22, username: 'sbpadmin' };
    // 옛 엣지 — 예전 그대로: 한 번 싣고 지운다 · 표지를 싣지 않는다
    store.requestEdgeRetry(t.id, 'edge-k2', T0);
    let out = EDGE.handleEdgeSync('edge-k2', { v: 1 }, T0 + SEC);
    assert.deepEqual(out.retries, [t.id]); assert.deepEqual(out.retryTargets, [ep], '옛 엣지에게는 표지(rq)를 싣지 않는다');
    out = EDGE.handleEdgeSync('edge-k2', { v: 1 }, T0 + 2 * SEC);
    assert.deepEqual(out.retries, [], '다시 보내지 않는다 — 옛 엣지는 받을 때마다 다시 로그인한다'); assert.deepEqual(out.retryTargets, []);
    // 칸이 객체가 아니면(배열 · 글자 · 수 · null) 옛 엣지로 다룬다(프로세스 표지가 있어도)
    for (const bad of [[], 'x', 1, null]) {
      store.requestEdgeRetry(t.id, 'edge-k2', T0);
      assert.deepEqual(EDGE.handleEdgeSync('edge-k2', { v: 1, retryBoot: BOOT, retryAck: bad }, T0 + SEC).retries, [t.id]);
      assert.deepEqual(queueOf('edge-k2'), [], JSON.stringify(bad));
    }
    // 알릴 줄 아는 엣지 — 칸이 비어 있어도. 알릴 때까지 다시 싣는다(같은 표지)
    store.requestEdgeRetry(t.id, 'edge-k2', T0);
    out = EDGE.handleEdgeSync('edge-k2', { v: 1, retryBoot: BOOT, retryAck: {} }, T0 + SEC);
    assert.deepEqual(out.retries, [t.id]);
    const rq = out.retryTargets[0].rq;
    assert.match(rq, /^[a-f0-9]{12}$/); assert.deepEqual(out.retryTargets, [{ ...ep, rq }]);
    out = EDGE.handleEdgeSync('edge-k2', { v: 1, retryBoot: BOOT, retryAck: {} }, T0 + 2 * SEC);
    assert.deepEqual(out.retries, [t.id], '알리지 않았으면 다시 싣는다(예전: 첫 응답이 유실되면 요청이 사라졌다)'); assert.equal(out.retryTargets[0].rq, rq);
    // 다른 엣지가 맡은 대상의 요청은 알림으로 지우지 못한다(그 엣지의 대기열에도 넣지 않는다)
    store.requestEdgeRetry(other.id, 'edge-k3', T0);
    const rqOther = queueOf('edge-k3')[0].rq;
    out = EDGE.handleEdgeSync('edge-k2', { v: 1, retryBoot: BOOT, retryAck: { [other.id]: rqOther } }, T0 + 3 * SEC);
    assert.equal(queueOf('edge-k3').length, 1, '다른 엣지의 요청은 그대로'); assert.deepEqual(out.retries, [t.id], '남의 요청은 받지 않는다');
    // 틀린 표지로는 지우지 못하고 · 맞는 표지면 지운다
    out = EDGE.handleEdgeSync('edge-k2', { v: 1, retryBoot: BOOT, retryAck: { [t.id]: 'aaaaaaaaaaaa' } }, T0 + 4 * SEC);
    assert.deepEqual(out.retries, [t.id]);
    out = EDGE.handleEdgeSync('edge-k2', { v: 1, retryBoot: BOOT, retryAck: { [t.id]: rq } }, T0 + 5 * SEC);
    assert.deepEqual(out.retries, [], '받았다고 알렸다'); assert.deepEqual(queueOf('edge-k2'), []);
    // 이 엣지가 맡지 않은 대상 앞으로 들어온 요청은 싣지 않고 지운다(담당 노드를 옮긴 뒤)
    store.requestEdgeRetry(other.id, 'edge-k2', T0);
    out = EDGE.handleEdgeSync('edge-k2', { v: 1, retryBoot: BOOT, retryAck: {} }, T0 + 6 * SEC);
    assert.deepEqual(out.retries, []); assert.deepEqual(queueOf('edge-k2'), []);
    // 5분 시한 — 그 안에 닿지 못한 요청은 버린다
    store.requestEdgeRetry(t.id, 'edge-k2', T0);
    assert.deepEqual(EDGE.handleEdgeSync('edge-k2', { v: 1, retryBoot: BOOT, retryAck: {} }, T0 + store.EDGE_RETRY_TTL_MS - SEC).retries, [t.id]);
    assert.deepEqual(EDGE.handleEdgeSync('edge-k2', { v: 1, retryBoot: BOOT, retryAck: {} }, T0 + store.EDGE_RETRY_TTL_MS).retries, []);
    assert.deepEqual(queueOf('edge-k2'), []);
  } finally { mock.timers.reset(); }
});

test('③ 반증 3회차 — 다시 싣는 요청은 그 응답에 같이 실었던 연결 시험만 다시 배달한다(다른 응답으로 먼저 간 시험은 엣지에서 돌고 있을 수 있다 — 그대로 둔다)', () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  try {
    const a = edgeTarget('LOGIN-ACK-T1', '10.52.3.31', 'edge-k4');
    const b = edgeTarget('LOGIN-ACK-T2', '10.52.3.32', 'edge-k4');
    const ids = (x) => x.map((y) => y.id).sort();
    // a: 시험이 먼저(다른 응답으로) 갔다 · 그 뒤에 다시 연결만 눌렀다
    store.requestEdgeTest(a.id, 'edge-k4', T0);
    let out = EDGE.handleEdgeSync('edge-k4', { v: 1, retryBoot: BOOT, retryAck: {} }, T0);
    assert.deepEqual(ids(out.tests), [a.id]);
    store.requestEdgeRetry(a.id, 'edge-k4', T0 + SEC);
    // b: 다시 연결과 시험이 같은 응답으로 간다
    store.requestEdgeRetry(b.id, 'edge-k4', T0 + SEC); store.requestEdgeTest(b.id, 'edge-k4', T0 + SEC);
    out = EDGE.handleEdgeSync('edge-k4', { v: 1, retryBoot: BOOT, retryAck: {} }, T0 + 2 * SEC);   // 이 응답이 엣지에 닿지 못했다
    assert.deepEqual([...out.retries].sort(), [a.id, b.id].sort()); assert.deepEqual(ids(out.tests), [b.id]);
    out = EDGE.handleEdgeSync('edge-k4', { v: 1, retryBoot: BOOT, retryAck: {} }, T0 + 4 * SEC);   // 알림 없이 온 다음 동기화
    assert.deepEqual([...out.retries].sort(), [a.id, b.id].sort(), '둘 다 다시 싣는다');
    assert.deepEqual(ids(out.tests), [b.id], 'b 의 시험만 60초를 기다리지 않고 다시 · a 의 시험은 그대로(다시 주면 클릭 한 번에 로그인이 두 번 될 수 있다)');
    // 또 유실 — 다시 실을 때마다 같이 실은 시험을 따라 보낸다
    out = EDGE.handleEdgeSync('edge-k4', { v: 1, retryBoot: BOOT, retryAck: {} }, T0 + 6 * SEC);
    assert.deepEqual(ids(out.tests), [b.id]);
    // 알림이 오면 더는 싣지 않고 시험도 다시 주지 않는다
    const acks = Object.fromEntries(out.retryTargets.map((x) => [x.id, x.rq]));
    out = EDGE.handleEdgeSync('edge-k4', { v: 1, retryBoot: BOOT, retryAck: acks }, T0 + 8 * SEC);
    assert.deepEqual(out.retries, []); assert.deepEqual(out.tests, []);
    // 옛 엣지에게는 시험을 따라 보내지 않는다(다시 싣는 것 자체가 없다)
    store.requestEdgeRetry(b.id, 'edge-k4', T0 + 30 * SEC); store.requestEdgeTest(b.id, 'edge-k4', T0 + 30 * SEC);
    out = EDGE.handleEdgeSync('edge-k4', { v: 1 }, T0 + 31 * SEC);
    assert.deepEqual(out.retries, [b.id]); assert.deepEqual(ids(out.tests), [b.id]);
    out = EDGE.handleEdgeSync('edge-k4', { v: 1 }, T0 + 33 * SEC);
    assert.deepEqual(out.retries, []); assert.deepEqual(out.tests, [], '시험은 예전처럼 60초 뒤에');
    // 60초가 지나면 결과가 없는 시험은 예전 규칙대로 다시 간다(a 는 T0 에 · b 는 T0+31초에 배달)
    assert.deepEqual(ids(EDGE.handleEdgeSync('edge-k4', { v: 1, retryBoot: BOOT, retryAck: {} }, T0 + 61 * SEC).tests), [a.id]);
    assert.deepEqual(ids(EDGE.handleEdgeSync('edge-k4', { v: 1, retryBoot: BOOT, retryAck: {} }, T0 + 91 * SEC).tests), [b.id]);
  } finally { mock.timers.reset(); }
});

test('③ 반증 3회차(확정 1) — 중앙의 답이 엣지에 닿지 못해도 다시 연결을 잃지 않는다: 받았다고 알릴 때까지 다시 보내고 · 같이 실었던 시험도 · 엣지는 같은 요청을 한 번만 한다', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-ACK-1', '10.52.3.11', 'edge-k1');
  const h = edgeHarness('edge-k1');
  const realReconcile = worker._runnerForTest.reconcile; const countedRetry = worker._runnerForTest.retry; const order = [];
  try {
    // 1) 키가 없을 때 한 번 — 거부로 정지. 엣지가 받았다고 알린 요청은 중앙이 지우고, 엣지도 잊는다
    assert.equal((await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {})).status, 200);
    await h.sync(); await h.sync();
    assert.equal(h.attempts.length, 1); assert.equal(h.stopped(t), true);
    assert.deepEqual(queueOf('edge-k1'), []); assert.deepEqual(worker._retrySeenForTest(), []);
    // 2) 키를 넣고 문이 열린 뒤 다시 연결 — 이번에는 중앙의 답이 엣지에 닿지 못한다
    h.state.keyInstalled = true;
    mock.timers.setTime(T0 + 61 * SEC);
    const r = await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {});
    assert.equal(r.status, 200, r.text); assert.equal(r.body.test, true);
    await h.syncLost();
    assert.equal(h.attempts.length, 1, '엣지는 받지 못했다'); assert.equal(h.stopped(t), true);
    const q = queueOf('edge-k1');
    assert.equal(q.length, 1, '예전: 응답에 싣는 순간 지워, 요청이 어디에도 남지 않았다(화면은 ‘정지를 풀고 한 번 시험합니다’)');
    assert.equal(q[0].id, t.id); assert.equal(q[0].sent, 1); assert.equal(q[0].withTest, true);
    // 3) 그사이 다시 누르면 중앙의 60초 문에 걸리지만(429) 처음 요청이 살아 있다 — 다시 누르지 않아도 된다
    mock.timers.setTime(T0 + 66 * SEC);
    assert.equal((await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {})).status, 429);
    assert.equal(queueOf('edge-k1')[0].rq, q[0].rq, '거절한 클릭이 요청을 바꾸지 않는다');
    // 4) 다음 동기화 — 다시 싣고 · 같이 실었던 시험도 60초를 기다리지 않고 다시 배달한다. 엣지는 조정(reconcile) 다음에 다시 연결을 한다(반증 3회차 M1)
    worker._runnerForTest.reconcile = (...a) => { order.push('reconcile'); return realReconcile.apply(worker._runnerForTest, a); };
    worker._runnerForTest.retry = (...a) => { order.push('retry'); return countedRetry.apply(worker._runnerForTest, a); };
    const ackFrom = sentAcks.length;
    await h.sync();
    assert.deepEqual(order.slice(0, 2), ['reconcile', 'retry'], '조정이 먼저 — 새 요청이 조정 전의(예전 접속처) 수집기를 건드리지 않는다');
    assert.equal(h.stopped(t), false, '정지가 풀렸다'); assert.equal(h.attempts.length, 2, '시험 한 번');
    assert.equal(store.testOf(t.id).result?.kind, 'ok', JSON.stringify(store.testOf(t.id)));
    assert.ok(sentAcks.slice(ackFrom).some((a) => a && a[t.id] === q[0].rq), '엣지가 받은 표지를 다음 본문에 실어 알렸다');
    assert.deepEqual(queueOf('edge-k1'), [], '알림을 받고 지웠다');
    await h.sync();
    assert.deepEqual(worker._retrySeenForTest(), [], '중앙이 지운 것은 엣지도 잊는다'); assert.deepEqual(sentAcks.at(-1), {}, '알릴 것이 없어도 칸은 싣는다(알릴 줄 아는 엣지라는 표시)');
    assert.equal(h.attempts.length, 2); assert.equal(h.retryCalls.length, 2, '요청 둘 = 러너의 다시 연결 둘(유실된 응답의 것은 한 번도 하지 않았다)');
    // 5) 받았다는 알림을 중앙이 놓쳐 같은 요청을 계속 다시 보내 와도 엣지는 두 번 하지 않는다(동기화마다 로그인하면 계정이 잠긴다)
    mock.timers.setTime(T0 + 130 * SEC);
    h.state.keyInstalled = false;
    focusAuthGuard.markAuthStopped(`fm|${t.id}`, authDevOf(t, h.fp), '키 로그인 거부');
    assert.equal((await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {})).status, 200);
    deafToAck.on = true;
    await h.sync(); await h.sync(); await h.sync();
    assert.equal(h.attempts.length, 3, '시험 한 번(거부)'); assert.equal(h.retryCalls.length, 3, '다시 온 같은 표지는 러너에 넘기지 않는다');
    assert.equal(worker._retryWaitForTest().length, 0, '미루지도 않는다');
    assert.ok(queueOf('edge-k1')[0].sent >= 3, '중앙은 계속 다시 실었다'); assert.equal(h.stopped(t), true);
    assert.equal(worker._retrySeenForTest().length, 1, '알림이 닿을 때까지 기억한다');
    deafToAck.on = false;
    await h.sync(); await h.sync();
    assert.deepEqual(queueOf('edge-k1'), []); assert.deepEqual(worker._retrySeenForTest(), []);
    assert.equal(h.attempts.length, 3); assert.equal(h.retryCalls.length, 3);
    // 6) 답이 연달아 유실돼도 살아 있다 — 엣지가 받은 뒤의 알림 동기화가 유실돼도 두 번 하지 않는다
    mock.timers.setTime(T0 + 200 * SEC);
    h.state.keyInstalled = true;
    assert.equal((await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {})).status, 200);
    await h.syncLost(); await h.syncLost();
    assert.equal(queueOf('edge-k1')[0].sent, 2); assert.equal(h.retryCalls.length, 3);
    await h.sync(); await h.sync();
    assert.equal(h.retryCalls.length, 4); assert.equal(h.attempts.length, 4); assert.equal(h.stopped(t), false);
    assert.equal(store.testOf(t.id).result?.kind, 'ok'); assert.deepEqual(queueOf('edge-k1'), []);
  } finally { deafToAck.on = false; dropReply.n = 0; worker._runnerForTest.reconcile = realReconcile; worker._runnerForTest.retry = countedRetry; h.restore(); mock.timers.reset(); }
});

test('③ 반증 3회차 — 엣지의 기억: 알림을 싣고 간 동기화의 응답에 같은 대상의 새 요청이 오면 새 표지를 잊지 않는다 · 꼴이 틀린 표지는 기억하지도 알리지도 않는다', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-ACK-2', '10.52.3.41', 'edge-k5');
  const h = edgeHarness('edge-k5');
  try {
    // 요청 1 을 받았다(알림은 다음 동기화에)
    store.requestEdgeRetry(t.id, 'edge-k5');
    await h.sync();
    assert.equal(h.retryCalls.length, 1);
    const rq1 = queueOf('edge-k5')[0].rq;
    assert.deepEqual(worker._retrySeenForTest(), [{ id: t.id, rq: rq1 }]);
    // 알림을 보내기 전에 같은 대상을 다시 눌렀다(쉬는 주기가 긴 엣지 — 61초 뒤) → 알림(표지 1)을 실은 동기화의 응답에 새 요청(표지 2)이 온다
    mock.timers.setTime(T0 + 61 * SEC);
    store.requestEdgeRetry(t.id, 'edge-k5');
    const rq2 = queueOf('edge-k5')[0].rq;
    assert.notEqual(rq2, rq1);
    await h.sync();
    assert.deepEqual(sentAcks.at(-1), { [t.id]: rq1 }, '이 동기화는 표지 1 을 알렸다');
    assert.equal(h.retryCalls.length, 2, '새 요청은 한다');
    assert.deepEqual(worker._retrySeenForTest(), [{ id: t.id, rq: rq2 }], '새 표지를 잊지 않는다(잊으면 중앙이 다시 보내고 엣지가 한 번 더 한다)');
    assert.equal(queueOf('edge-k5').length, 1, '예전 표지의 알림은 새 요청을 지우지 못한다');
    await h.sync();
    assert.deepEqual(sentAcks.at(-1), { [t.id]: rq2 });
    assert.equal(h.retryCalls.length, 2, '같은 요청을 두 번 하지 않는다'); assert.equal(worker._retryWaitForTest().length, 0);
    assert.deepEqual(queueOf('edge-k5'), []); assert.deepEqual(worker._retrySeenForTest(), []);
    // 꼴이 틀린 표지(중앙이 만든 hex 12자가 아니다) — 표지 없는 요청처럼 받는 대로 하고 · 기억하지도 알리지도 않는다
    for (const [i, bad] of ['x'.repeat(5000), 'ABCDEF012345', 12, null, { a: 1 }].entries()) {
      mock.timers.setTime(T0 + (130 + 61 * i) * SEC);
      store.requestEdgeRetry(t.id, 'edge-k5');
      badRq.value = bad;
      try { await h.sync(); } finally { badRq.value = undefined; }
      assert.equal(h.retryCalls.length, 3 + i, `한다(${JSON.stringify(bad).slice(0, 20)})`);
      assert.deepEqual(worker._retrySeenForTest(), [], '기억하지 않는다');
      store.takeEdgeRetries('edge-k5');   // 대기열을 비운다(알리지 못한 요청이 다음 차례에 섞이지 않게)
      await h.sync();
      assert.deepEqual(sentAcks.at(-1), {}, '알리지 않는다');
    }
  } finally { badRq.value = undefined; h.restore(); mock.timers.reset(); }
});

/* ── ③ 반증 5회차(확정 A — 받아 실행한 뒤 알리기 전에 엣지가 다시 시작하면 같은 요청을 한 번 더 했다 · 살아남은 변이 D7a · D7b · B7) ───────────── */
test('③ 반증 6회차(W5) — 엣지 프로세스 표지는 **불러올 때마다** 새로 만든다: 갓 불러온 두 워커(= 두 프로세스)의 처음 표지가 다르다', async () => {
  // 고정 값이면 다시 시작한 엣지를 가리지 못해 5판의 결함(받아 실행한 요청을 재시작 뒤 한 번 더)이 되돌아온다 — 그런데도 다른 시험은 모두 통과했다:
  // 그 시험들의 ‘앞 프로세스’ 는 _resetForTest 를 거쳐 표지가 이미 새 값이었다(반증 6회차의 살아남은 변이 W5). 여기서는 **_resetForTest 를 거치지 않은 처음 값끼리** 견준다.
  const a = await import('../src/agent/focusMonWorker.js?restart=boot-w5a');
  const b = await import('../src/agent/focusMonWorker.js?restart=boot-w5b');
  for (const w of [a, b]) assert.match(w._retryBootForTest(), store.EDGE_RETRY_BOOT_RE);
  assert.notEqual(a._retryBootForTest(), b._retryBootForTest());
});
test('③ 반증 5회차(확정 A) — 중앙 대기열: 다시 싣는 것은 처음 실어 보낸 프로세스에게만 · 다른 표지가 물으면 지우고 알린다 · 아직 싣지 않은 것은 누구에게나 · 옛 엣지 갈래도 이미 실은 것은 넘기지 않는다', () => {
  const A = 'edge-qb'; const all = () => true;
  const lost = []; const onLost = (id) => lost.push(id);
  assert.match(BOOT, store.EDGE_RETRY_BOOT_RE); assert.match(worker._retryBootForTest(), store.EDGE_RETRY_BOOT_RE, '워커가 만드는 표지의 꼴 = 중앙이 받는 꼴');
  // 시험의 ‘다시 시작’ 흉내(_resetForTest)는 프로세스 표지도 새로 만든다 — 안 바꾸면 그 흉내로 짠 시험은 재시작을 보지 못한다(변이 검증에서 살아남아 고정)
  { const b0 = worker._retryBootForTest(); worker._resetForTest(); assert.notEqual(worker._retryBootForTest(), b0); assert.match(worker._retryBootForTest(), store.EDGE_RETRY_BOOT_RE); }
  store.requestEdgeRetry('qb-1', A, T0);
  assert.equal(queueOf(A)[0].boot, '', '아직 싣지 않았다');
  // 처음 싣는다 — 받아 간 프로세스의 표지를 적는다
  let p = store.pendingEdgeRetries(A, T0 + SEC, all, BOOT, onLost);
  assert.equal(p.length, 1); assert.equal(p[0].again, false); assert.equal(queueOf(A)[0].boot, BOOT);
  // 같은 프로세스가 다시 물으면(응답 유실) 다시 싣는다 — 몇 번이든
  for (let i = 2; i <= 4; i += 1) { p = store.pendingEdgeRetries(A, T0 + i * SEC, all, BOOT, onLost); assert.equal(p.length, 1); assert.equal(p[0].again, true); }
  assert.deepEqual(lost, []);
  // 다른 프로세스(다시 시작한 엣지)가 물으면 싣지 않고 지운다 — 알린다(예전: 다시 실어 새 프로세스가 한 번 더 했다 · 로그인 2 → 4회)
  assert.deepEqual(store.pendingEdgeRetries(A, T0 + 5 * SEC, all, BOOT2, onLost), []);
  assert.deepEqual(lost, ['qb-1']); assert.deepEqual(queueOf(A), []);
  assert.deepEqual(store.pendingEdgeRetries(A, T0 + 6 * SEC, all, BOOT, onLost), [], '앞 프로세스가 돌아와도(같은 이름의 엣지가 둘) 남은 것이 없다');
  // 아직 싣지 않은 요청은 어느 프로세스에게나 처음 싣는다 — 그 뒤로는 그 프로세스에게만
  store.requestEdgeRetry('qb-2', A, T0 + 7 * SEC);
  p = store.pendingEdgeRetries(A, T0 + 8 * SEC, all, BOOT2, onLost);
  assert.equal(p.length, 1); assert.equal(p[0].again, false); assert.deepEqual(lost, ['qb-1']);
  assert.deepEqual(store.pendingEdgeRetries(A, T0 + 9 * SEC, all, BOOT, onLost), []); assert.deepEqual(lost, ['qb-1', 'qb-2']);
  // 한 엣지의 요청 여럿 — 이미 실은 것만 지우고 새 것은 싣는다
  store.requestEdgeRetry('qb-3', A, T0 + 10 * SEC);
  assert.deepEqual(store.pendingEdgeRetries(A, T0 + 11 * SEC, all, BOOT, onLost).map((x) => x.id), ['qb-3']);
  store.requestEdgeRetry('qb-4', A, T0 + 12 * SEC);
  assert.deepEqual(store.pendingEdgeRetries(A, T0 + 13 * SEC, all, BOOT2, onLost).map((x) => x.id), ['qb-4'], '새 요청은 새 프로세스가 받는다');
  assert.deepEqual(lost, ['qb-1', 'qb-2', 'qb-3']); assert.deepEqual(queueOf(A).map((x) => [x.id, x.boot]), [['qb-4', BOOT2]]);
  // 받았다는 알림은 그 엣지 · 그 표지(rq)면 지운다 — 프로세스 표지와는 상관없다
  assert.equal(store.ackEdgeRetries(A, new Map([['qb-4', queueOf(A)[0].rq]])), 1);
  // 다른 엣지의 프로세스 표지는 이 엣지의 요청과 상관없다(엣지마다 따로)
  store.requestEdgeRetry('qb-5', A, T0 + 14 * SEC);
  store.pendingEdgeRetries(A, T0 + 15 * SEC, all, BOOT, onLost);
  assert.deepEqual(store.pendingEdgeRetries('edge-qz', T0 + 16 * SEC, all, BOOT2, onLost), []); assert.equal(queueOf(A).length, 1);
  // 시한이 지난 것 · 더는 맡지 않는 것은 예전처럼 조용히 지운다(‘알 수 없어 지웠다’ 로 세지 않는다)
  const before = lost.length;
  assert.deepEqual(store.pendingEdgeRetries(A, T0 + 14 * SEC + store.EDGE_RETRY_TTL_MS, all, BOOT2, onLost), []); assert.equal(lost.length, before); assert.deepEqual(queueOf(A), []);
  store.requestEdgeRetry('qb-6', A, T0); store.pendingEdgeRetries(A, T0 + SEC, all, BOOT, onLost);
  assert.deepEqual(store.pendingEdgeRetries(A, T0 + 2 * SEC, () => false, BOOT2, onLost), []); assert.equal(lost.length, before); assert.deepEqual(queueOf(A), []);
  // 옛 엣지 갈래 — 알림 방식으로 이미 실은 것은 넘기지 않고 지운다(알린다) · 싣지 않은 것은 예전 그대로 넘긴다 · 시한이 지난 것은 조용히
  store.requestEdgeRetry('qb-7', A, T0); store.pendingEdgeRetries(A, T0 + SEC, all, BOOT, onLost);
  store.requestEdgeRetry('qb-8', A, T0 + 2 * SEC);
  assert.deepEqual(store.takeEdgeRetries(A, T0 + 3 * SEC, onLost), ['qb-8']);
  assert.deepEqual(lost.slice(before), ['qb-7']); assert.deepEqual(queueOf(A), []);
  store.requestEdgeRetry('qb-9', A, T0); store.pendingEdgeRetries(A, T0 + SEC, all, BOOT, onLost);
  assert.deepEqual(store.takeEdgeRetries(A, T0 + store.EDGE_RETRY_TTL_MS, onLost), []); assert.deepEqual(lost.slice(before), ['qb-7'], '시한이 지난 것은 세지 않는다');
  // 알림 함수를 주지 않아도 된다(기본값)
  store.requestEdgeRetry('qb-10', A, T0); store.pendingEdgeRetries(A, T0 + SEC, all, BOOT);
  assert.deepEqual(store.pendingEdgeRetries(A, T0 + 2 * SEC, all, BOOT2), []);
  store.requestEdgeRetry('qb-11', A, T0); store.pendingEdgeRetries(A, T0 + SEC, all, BOOT);
  assert.deepEqual(store.takeEdgeRetries(A, T0 + 2 * SEC), []); assert.deepEqual(queueOf(A), []);
});

test('③ 반증 5회차(확정 A) — 동기화 처리: 프로세스 표지(retryBoot)가 있어야 알릴 줄 아는 엣지 · 다시 시작한 엣지에는 이미 보낸 것을 다시 보내지 않고 콘솔에 남긴다 · 같이 보낸 시험은 예전 규칙대로', () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const warn = mock.method(console, 'warn', () => {});
  const lostWarns = () => warn.mock.calls.map((c) => String(c.arguments[0])).filter((m) => m.includes('다시 보내지 않고 지웠습니다'));
  try {
    const t = edgeTarget('LOGIN-BOOT-S', '10.52.4.21', 'edge-b2');
    const ids = (x) => x.map((y) => y.id);
    // 표지가 없거나 꼴이 틀리면(중앙이 만드는 표지와 같은 꼴 — hex 12자) 옛 엣지로 다룬다: 한 번 싣고 지운다 · rq 를 싣지 않는다
    for (const bad of [undefined, '', 'abc', 'B00B00B00B00', 'g00g00g00g00', `${BOOT}0`, BOOT.slice(1), BOOT.slice(0, 11), `${BOOT}\n`, ` ${BOOT}`, 12, null, true, {}, [BOOT]]) {
      store.requestEdgeRetry(t.id, 'edge-b2', T0);
      const out = EDGE.handleEdgeSync('edge-b2', { v: 1, retryAck: {}, ...(bad === undefined ? {} : { retryBoot: bad }) }, T0 + SEC);
      assert.deepEqual(out.retries, [t.id], JSON.stringify(bad)); assert.equal('rq' in out.retryTargets[0], false, `표지 없는 엣지에는 rq 를 싣지 않는다(${JSON.stringify(bad)})`);
      assert.deepEqual(queueOf('edge-b2'), [], `다시 보내지 않는다(${JSON.stringify(bad)})`);
    }
    assert.deepEqual(lostWarns(), []);
    // 받아 간 프로세스와 같은 표지면 다시 싣는다(응답 유실) · 다른 표지(다시 시작한 엣지)면 싣지 않고 지운다
    store.requestEdgeRetry(t.id, 'edge-b2', T0); store.requestEdgeTest(t.id, 'edge-b2', T0);
    let out = EDGE.handleEdgeSync('edge-b2', { v: 1, retryAck: {}, retryBoot: BOOT }, T0 + SEC);
    assert.deepEqual(out.retries, [t.id]); assert.match(out.retryTargets[0].rq, store.EDGE_RETRY_RQ_RE); assert.deepEqual(ids(out.tests), [t.id]);
    out = EDGE.handleEdgeSync('edge-b2', { v: 1, retryAck: {}, retryBoot: BOOT }, T0 + 2 * SEC);
    assert.deepEqual(out.retries, [t.id], '같은 프로세스 — 다시 싣는다'); assert.deepEqual(ids(out.tests), [t.id], '같이 실었던 시험도');
    assert.deepEqual(lostWarns(), []);
    out = EDGE.handleEdgeSync('edge-b2', { v: 1, retryAck: {}, retryBoot: BOOT2, name: 'edge-forged', agent: 'edge-forged', key: 'edge-forged', id: 'edge-forged' }, T0 + 3 * SEC);   // 본문이 말한 이름은 경고 줄에 실리지 않는다(반증 6회차 E11)
    assert.deepEqual(out.retries, [], '다시 시작한 엣지 — 앞 프로세스가 실행했는지 알 수 없다'); assert.deepEqual(out.retryTargets, []); assert.deepEqual(queueOf('edge-b2'), []);
    assert.deepEqual(out.tests, [], '같이 보낸 시험을 따라 보내지 않는다(새 로그인을 만들지 않는다)');
    assert.equal(lostWarns().length, 1);
    assert.match(lostWarns()[0], /^\[focusmon\] 엣지 edge-b2 에 이미 보낸 ‘다시 연결’ 1건을 다시 보내지 않고 지웠습니다/);
    assert.equal(lostWarns()[0].includes('forged'), false, '경고 줄의 이름은 인증된 엣지 이름뿐이다');
    assert.match(lostWarns()[0], /다시 시작했거나\(또는 같은 이름의 엣지가 둘\) 옛 판으로 바뀌어/, '까닭을 하나로 단정하지 않는다');
    // 시험은 예전 규칙대로 60초 뒤에 다시 간다(결과가 없을 때) — 지금 상태(거부로 멈춤)를 화면에 보여 준다
    assert.deepEqual(EDGE.handleEdgeSync('edge-b2', { v: 1, retryAck: {}, retryBoot: BOOT2 }, T0 + 61 * SEC).tests, []);
    assert.deepEqual(ids(EDGE.handleEdgeSync('edge-b2', { v: 1, retryAck: {}, retryBoot: BOOT2 }, T0 + 62 * SEC).tests), [t.id]);
    assert.equal(lostWarns().length, 1, '지울 것이 없으면 남기지 않는다');
    // 옛 판으로 바뀌어 돌아온 엣지(표지 없음)에도 이미 보낸 것은 넘기지 않는다
    store.requestEdgeRetry(t.id, 'edge-b2', T0 + 70 * SEC);
    assert.deepEqual(EDGE.handleEdgeSync('edge-b2', { v: 1, retryAck: {}, retryBoot: BOOT2 }, T0 + 71 * SEC).retries, [t.id]);
    out = EDGE.handleEdgeSync('edge-b2', { v: 1 }, T0 + 72 * SEC);
    assert.deepEqual(out.retries, []); assert.deepEqual(queueOf('edge-b2'), []); assert.equal(lostWarns().length, 2);
    // 두 건이면 한 줄에 수로
    const t2 = edgeTarget('LOGIN-BOOT-S2', '10.52.4.22', 'edge-b2');
    store.requestEdgeRetry(t.id, 'edge-b2', T0 + 80 * SEC); store.requestEdgeRetry(t2.id, 'edge-b2', T0 + 80 * SEC);
    assert.equal(EDGE.handleEdgeSync('edge-b2', { v: 1, retryAck: {}, retryBoot: BOOT }, T0 + 81 * SEC).retries.length, 2);
    assert.deepEqual(EDGE.handleEdgeSync('edge-b2', { v: 1, retryAck: {}, retryBoot: BOOT2 }, T0 + 82 * SEC).retries, []);
    assert.equal(lostWarns().length, 3); assert.match(lostWarns()[2], /‘다시 연결’ 2건을/);
    // 반증 5회차 B7: 옛 엣지 갈래 — 그 엣지가 더는 맡지 않는 대상(삭제 · 다른 노드로 옮김)의 요청이 남아 있어도 처리에 실패하지 않는다(싣지 않고 지운다)
    store.requestEdgeRetry('fm-gone-0000001', 'edge-b2', T0 + 90 * SEC);
    out = EDGE.handleEdgeSync('edge-b2', { v: 1 }, T0 + 91 * SEC);
    assert.equal(out.ok, true); assert.deepEqual(out.retries, []); assert.deepEqual(out.retryTargets, []); assert.deepEqual(queueOf('edge-b2'), []);
  } finally { warn.mock.restore(); mock.timers.reset(); }
});

test('③ 반증 5회차(확정 A) — 받아 실행한 뒤 알리기 전에 엣지가 다시 시작해도 같은 요청을 한 번 더 하지 않는다(예전: 새 프로세스가 다시 받아 로그인 2 → 4회) · 그 뒤 사람이 다시 누르면 된다', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const warn = mock.method(console, 'warn', () => {});
  const t = edgeTarget('LOGIN-BOOT-1', '10.52.4.11', 'edge-b1');
  const h = edgeHarness('edge-b1');
  let h2 = null;
  try {
    // 1) 엣지가 요청을 받아 실행했다(키 없음 — 거부 · 정지). 받았다는 알림은 중앙에 닿지 못한다(그사이 중앙은 같은 요청을 계속 다시 싣고, 엣지는 건너뛴다)
    deafToAck.on = true;
    const r = await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {});
    assert.equal(r.status, 200, r.text);
    await h.sync(); await h.sync();
    assert.equal(h.retryCalls.length, 1); assert.equal(h.attempts.length, 1, '시험 한 번(거부)'); assert.equal(h.stopped(t), true);
    const q = queueOf('edge-b1');
    assert.equal(q.length, 1, '알림을 받지 못한 중앙은 아직 들고 있다'); assert.ok(q[0].sent >= 2); assert.equal(q[0].boot, worker._retryBootForTest());
    assert.deepEqual(worker._retrySeenForTest(), [{ id: t.id, rq: q[0].rq }]);
    // 2) 엣지가 끝났다 다시 뜬다 — 새 프로세스: 받은 표지의 기억 · 러너의 60초 문이 없다(둘 다 메모리) · 프로세스 표지가 다르다. 인증 정지는 파일이라 남는다
    worker.stopFocusMonWorker();
    const worker2 = await import('../src/agent/focusMonWorker.js?restart=boot-1');
    assert.notEqual(worker2._retryBootForTest(), worker._retryBootForTest()); assert.deepEqual(worker2._retrySeenForTest(), []);
    h2 = edgeHarness('edge-b1', worker2);
    deafToAck.on = false;
    await h2.sync(); await h2.sync();
    assert.equal(h2.retryCalls.length, 0, '새 프로세스는 그 요청을 받지 않는다 — 앞 프로세스가 이미 했다');
    assert.equal(h2.attempts.length, 0, '새 로그인 없음'); assert.equal(h.attempts.length, 1); assert.equal(h2.stopped(t), true);
    assert.deepEqual(queueOf('edge-b1'), [], '중앙은 지웠다'); assert.equal(worker2._retryWaitForTest().length, 0);
    assert.equal(warn.mock.calls.map((c) => String(c.arguments[0])).filter((m) => m.includes('edge-b1 에 이미 보낸 ‘다시 연결’ 1건을 다시 보내지 않고 지웠습니다')).length, 1, '중앙 콘솔에 남긴다');
    // 3) 사람이 다시 누르면(문이 열린 뒤 — 키를 넣었다) 새 프로세스가 한 번 한다
    h2.state.keyInstalled = true;
    mock.timers.setTime(T0 + 61 * SEC);
    assert.equal((await call('POST', `/api/tools/focus-mon/targets/${t.id}/retry`, {})).status, 200);
    await h2.sync(); await h2.sync();
    assert.equal(h2.retryCalls.length, 1); assert.equal(h2.attempts.length, 1); assert.equal(h2.stopped(t), false);
    assert.equal(store.testOf(t.id).result?.kind, 'ok', JSON.stringify(store.testOf(t.id)));
    assert.deepEqual(queueOf('edge-b1'), []); assert.deepEqual(worker2._retrySeenForTest(), []);
  } finally { deafToAck.on = false; if (h2) h2.restore(); h.restore(); warn.mock.restore(); mock.timers.reset(); }
});

test('③ 반증 5회차(D7a · D7b) — 엣지의 ‘받은 표지’ 기억은 실패한 동기화(연결 실패 · HTTP 실패)에서 지워지지 않는다 — 잊으면 중앙이 다시 보낸 같은 요청을 한 번 더 한다', async () => {
  reset();
  mock.timers.enable({ apis: ['Date'], now: T0 });
  const t = edgeTarget('LOGIN-ACK-3', '10.52.3.51', 'edge-k6');
  const h = edgeHarness('edge-k6');
  try {
    deafToAck.on = true;   // 받았다는 알림이 중앙에 닿지 못한다 → 중앙은 같은 요청을 계속 다시 싣는다
    store.requestEdgeRetry(t.id, 'edge-k6');
    await h.sync();
    assert.equal(h.retryCalls.length, 1);
    const seen = worker._retrySeenForTest();
    assert.deepEqual(seen, [{ id: t.id, rq: queueOf('edge-k6')[0].rq }]);
    // 연결 실패(예외 갈래)
    await h.syncDown();
    assert.deepEqual(worker._retrySeenForTest(), seen, '연결 실패 — 기억은 그대로');
    // HTTP 실패(503 — 답은 받았다 · 다른 갈래)
    await h.settle({ results: false });
    failHttp.n = 1;
    const bad = await worker.syncOnce();
    assert.equal(bad?.ok, false); assert.equal(bad.status, 503); assert.equal(failHttp.n, 0, '그 동기화가 503 을 받았다');
    await h.settle({ results: false });
    assert.deepEqual(worker._retrySeenForTest(), seen, 'HTTP 실패 — 기억은 그대로');
    // 그 뒤 중앙이 같은 요청을 다시 보내와도 두 번 하지 않는다 · 미루지도 않는다
    await h.sync(); await h.sync();
    assert.equal(h.retryCalls.length, 1, '같은 표지는 러너에 넘기지 않는다'); assert.equal(worker._retryWaitForTest().length, 0);
    assert.ok(queueOf('edge-k6')[0].sent >= 3);
    // 알림이 닿으면 양쪽 다 지운다
    deafToAck.on = false;
    await h.sync(); await h.sync();
    assert.deepEqual(queueOf('edge-k6'), []); assert.deepEqual(worker._retrySeenForTest(), []); assert.equal(h.retryCalls.length, 1);
  } finally { deafToAck.on = false; failHttp.n = 0; h.restore(); mock.timers.reset(); }
});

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
  // 길면 거절한다 — 잘라 넣지 않는다(반증 1-8: 잘린 블롭이 규칙을 지나면 다른 키가 들어간다). 첫 줄만 본다
  const fit = `ssh-ed25519 ${'A'.repeat(PR.PUBKEY_MAX - 'ssh-ed25519 '.length)}`;
  assert.equal(fit.length, PR.PUBKEY_MAX); assert.equal(PR.pubKeyForLine(fit), fit, '상한까지는 그대로');
  assert.equal(PR.pubKeyForLine(`${fit}A`), '', '한 글자라도 넘으면 빈 글'); assert.equal(PR.keyLineFor(PR.pubKeyForLine(`${fit}A`)), null);
  assert.equal(PR.pubKeyForLine(`ssh-ed25519 ${BLOB} c1\nssh-ed25519 ${'B'.repeat(60)} c2`), `ssh-ed25519 ${BLOB} c1`, '첫 줄만');
  assert.equal(PR.pubKeyForLine(`ssh-ed25519 ${BLOB} c1\r\n`), `ssh-ed25519 ${BLOB} c1`);
});

test('①④ 손으로 넣는 명령의 키 줄(웹 installKeyLine) = 접속 자동 준비의 키 줄(서버 pubKeyForLine + keyLineFor) — 같은 입력 · 같은 글자', async () => {
  // 둘이 한 글자라도 다르면 손으로 넣은 뒤의 자동 준비가 ‘같은 키가 다른 옵션으로 있음’ 이라고 알린다(반증 1-7 — 주석의 공백을 한쪽만 ‘-’ 로 바꿨다)
  const WEB = await import('../../web/src/views/tools/focusMonText.js');
  assert.equal(WEB.INSTALL_KEY_RE.source, PR.PUBKEY_RE.source, '같은 규칙(넓히지 않는다)'); assert.equal(WEB.INSTALL_KEY_RE.flags, PR.PUBKEY_RE.flags);
  assert.equal(WEB.INSTALL_KEY_MAX, PR.PUBKEY_MAX);
  const R60 = 'r'.repeat(60);
  const inputs = [
    `ssh-ed25519 ${BLOB} dvc-focusmon@node1`, `ssh-ed25519 ${BLOB}`, `  ssh-rsa ${BLOB} portal key for focus mon \n`, `ecdsa-sha2-nistp256 ${BLOB}= a@b`, `ecdsa-sha2-nistp384 ${BLOB}== x`, `ecdsa-sha2-nistp521 ${BLOB}=== x`,
    `ssh-ed25519 ${BLOB} ' " $ \``, `ssh-ed25519 ${BLOB} it's "my key" $(id) \`id\` !x`, `ssh-ed25519 ${BLOB} ${'a b'.repeat(200)}`, `ssh-ed25519 ${BLOB} 한글 주석 key`, `ssh-ed25519 ${BLOB}  two-spaces`,
    `ssh-ed25519 ${BLOB} c1\nssh-ed25519 ${R60} c2`, `ssh-ed25519 ${BLOB} c1\r\nEOF\r\n`, `\n\nssh-ed25519 ${BLOB} late`, `ssh-ed25519\t${BLOB} tab`,
    `ssh-ed25519 ${'A'.repeat(PR.PUBKEY_MAX - 'ssh-ed25519 '.length)}`, `ssh-ed25519 ${'A'.repeat(PR.PUBKEY_MAX)}`,
    `ssh-dss ${BLOB} x`, `sk-ssh-ed25519@openssh.com ${BLOB} x`, `ssh-ed25519 ${BLOB.slice(0, 39)} x`, `ssh-ed25519 ${BLOB}! x`, `ssh-ed25519 ${BLOB}==== x`, 'ssh-ed25519', 'x', '', '   ',
  ];
  let lines = 0;
  for (const pub of inputs) {
    const server = PR.keyLineFor(PR.pubKeyForLine(pub))?.line ?? null;
    assert.equal(WEB.installKeyLine(pub), server, JSON.stringify(pub.slice(0, 80)));
    if (server) { lines += 1; assert.ok(WEB.installCommand(pub, 'dvcmon').split('\n').includes(server), '명령에 그 줄이 그대로 들어간다'); } else assert.equal(WEB.installCommand(pub, 'dvcmon'), '', '키 줄을 못 만들면 명령도 만들지 않는다');
  }
  assert.ok(lines >= 10 && lines < inputs.length, `받는 것 · 거절하는 것이 다 있다(${lines}/${inputs.length})`);
  for (const v of [null, undefined]) { assert.equal(WEB.installKeyLine(v), null); assert.equal(PR.keyLineFor(PR.pubKeyForLine(v)), null); }
});

test('① 설치 명령의 계정 이름 규칙(웹) = 등록부 USER_RE(서버) — 등록할 수 있는 이름만 명령의 U= 줄에 실리고 그 밖은 예시 계정(dvcmon)이다(반증 6-4: 웹 규칙에 $ 를 더한 변이가 살아남았다 — 둘을 견주는 시험이 없었다)', async () => {
  // U= 줄은 root 가 붙여 넣는 글에 **따옴표 없이** 실린다 — 등록부가 받는 글자(영문 · 숫자 · _ . -)보다 한 글자라도 넓으면 셸에 뜻이 있는 글이 나간다
  const WEB = await import('../../web/src/views/tools/focusMonText.js');
  const pub = `ssh-ed25519 ${BLOB} dvc-focusmon@node1`;
  const uLine = (name) => WEB.installCommand(pub, name).split('\n')[3];
  assert.equal(uLine('dvcmon'), 'U=dvcmon');
  const names = ['dvcmon', 'sbpadmin', '_svc', 'a', 'A1', 'a.b-c_d', 'svc-mon', 'a'.repeat(32), 'a'.repeat(33), '', ' ', 'a b', 'a$b', '$(id)', 'a`id`', "a'b", 'a"b', 'a;b', 'a|b', 'a&b', 'a>b', 'a*', 'a?', '~a', 'a#b', 'a!b',
    'a=b', 'a/b', 'a:b', 'a@b', 'a+b', '-a', '.a', '1a', '가나', 'dvcmon\n', '\ndvcmon', 'a\tb', 'a\\b', 'root', 'null'];
  let ok = 0;
  for (const n of names) {
    if (registry.USER_RE.test(n)) { ok += 1; assert.equal(uLine(n), `U=${n}`, JSON.stringify(n)); } else assert.equal(uLine(n), 'U=dvcmon', JSON.stringify(n));
  }
  assert.ok(ok >= 8 && ok < names.length - 20, `받는 것 · 거절하는 것이 다 있다(${ok}/${names.length})`);
  // 한 글자씩 전수(0x00 ~ 0xff) — 가운데 · 맨 앞 · 맨 끝 자리 모두 서버 규칙과 같다
  let accepted = '';
  for (let ch = 0; ch < 256; ch += 1) {
    const c1 = String.fromCharCode(ch);
    for (const n of [`a${c1}b`, `${c1}ab`, `ab${c1}`]) assert.equal(uLine(n), registry.USER_RE.test(n) ? `U=${n}` : 'U=dvcmon', JSON.stringify(n));
    if (uLine(`a${c1}b`) !== 'U=dvcmon') accepted += c1;
  }
  assert.equal(accepted, '-.0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz');
  // 글이 아닌 값은 글로 바꿔 견주지 않는다(정규식의 test 는 null 을 ‘null’ 로 바꾼다 — ‘null’ 이라는 계정이 나갔다)
  for (const v of [null, 7, {}, ['a'], ['dvcmon'], true]) assert.equal(uLine(v), 'U=dvcmon', JSON.stringify(v));
  assert.equal(uLine(undefined), 'U=dvcmon');
  // 길이: 32자까지(등록부와 같다)
  assert.equal(registry.USER_RE.test('a'.repeat(32)), true); assert.equal(registry.USER_RE.test('a'.repeat(33)), false);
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

/**
 * 수집 작업자 틀(설계 docs/design/multi-process §4 — 2026-12-16) 회귀: 통로의 말 모양 · 작업자 프로세스 · 감독.
 * 실제로 작업자 프로세스를 띄워 본다(가짜 fork 가 아니다) — 시험 전용 일(testTasks.js)로 죽음 · 걸림 · 중단을 만든다.
 *
 * 고정하는 것:
 *  - 일의 결과가 그대로 돌아온다(Map · Date 포함 — 구조화 복제) · 동시에 맡긴 일이 섞이지 않는다.
 *  - 일의 오류는 **아는 칸만** 돌아온다(name · message · code · status · cause 사슬 5겹까지) — 모르는 칸(비밀일 수 있다)은 통로를 타지 않는다.
 *  - 작업자가 죽으면: 맡긴 일은 WorkerGoneError, 작업자는 다시 뜨고 다음 일은 된다(포탈 프로세스는 영향 없음).
 *  - 작업자가 걸리면(메인 스레드 붙잡힘): 감시가 끝내고 다시 띄운다 · 답하는 작업자는 감시가 죽이지 않는다(한 번 늦은 답은 무응답 한 번일 뿐).
 *    감시 주기는 시험이 손으로 돌린다(manualPing — 실제 간격으로 돌리면 바쁜 러너에서 멀쩡한 작업자가 죽는다 · _collectWorkerPing.js).
 *  - 계속 죽으면 멈춘다(halted) — 일은 WorkerUnavailableError(부른 쪽이 포탈 안 수집으로 되돌아가는 신호) · resume 으로만 풀린다.
 *  - 중단(signal) · 시한은 작업자에게 전달되고(일이 abort 를 본다) 늦게 온 답은 버린다 · 일을 시작하기 전에 온 중단이면 작업자는 그 일을 시작하지 않는다.
 *  - 통로가 끊기면 작업자가 스스로 끝난다(고아 작업자 없음) · stop 은 끝난 것을 확인한 뒤 풀린다 · shutdown 뒤에는 다시 띄우지 않는다.
 *  - 작업자 환경에 비밀 꼴 이름이 없다(실제 작업자 프로세스에서 확인) · 진단 포트 인자를 물려주지 않는다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createSupervisor, childEnv, childExecArgv, nextBackoff, CHILD_PATH, HALT_AFTER } from '../src/collectWorker/supervisor.js';
import { serializeError, reviveError, isChildMessage, isParentMessage, isWorkerInfraError, PROTOCOL_V, ERROR_FIELDS, CAUSE_DEPTH } from '../src/collectWorker/protocol.js';
import { CALM_PING, CALM_BOOT, manualPing } from './_collectWorkerPing.js';

// 감독의 타이머(다시 띄우기 · 감시)는 포탈을 붙잡지 않게 unref 돼 있다 — 운영에서는 HTTP 서버가 루프를 살리지만 시험에는 그런 것이 없어,
//   작업자가 끝난 직후 '할 일이 없다' 로 읽힌다. 시험이 도는 동안만 루프를 살려 둔다.
const keepAlive = setInterval(() => {}, 1_000);
after(() => clearInterval(keepAlive));
const quiet = { warn() {}, error() {}, log() {} };
// 감시는 넉넉히(CALM_PING — 까닭은 _collectWorkerPing.js): 150ms × 3 에서 CI 가 바쁠 때 감시가 멀쩡한 작업자를 SIGKILL 해 '작업자가 죽으면' 이 SIGABRT 대신 SIGKILL 을 봤다.
//   감시를 보는 시험은 mkSup({ ...manualPing().deps }) 로 주기를 손으로 돌린다.
const mkSup = (over = {}) => createSupervisor({ testTasks: true, log: quiet, backoffMinMs: 50, ...CALM_PING, ...CALM_BOOT, stopKillMs: 800, ...over });
// 기다림의 상한은 실패를 가르는 데만 쓴다(정상이면 곧 풀린다) — 작업자 기동이 들어간 기다림이 많고, 바쁜 러너에서는 기동만 5초를 넘는다(2026-12-19 굶김 실측).
const until = async (fn, ms = 60_000, step = 25) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('시간 안에 조건이 되지 않았습니다'); await new Promise((r) => setTimeout(r, step)); } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 감독의 경고 · 오류를 모은다 — 단언이 깨지면 메시지에 싣는다(흔들림이 다시 나면 감시 · 준비 시한 중 무엇이 끝냈는지 CI 로그로 가를 수 있게).
const capture = () => { const lines = []; const push = (...a) => lines.push(a.map(String).join(' ')); return { lines, log: { warn: push, error: push, log() {} }, say: () => (lines.length ? ` — 감독 로그: ${lines.join(' | ').slice(0, 1_500)}` : ' — 감독 로그 없음') }; };
// 감시 한 주기를 돌리고 그 답을 기다린다(멀쩡한 작업자). 답은 받은 시각(ms)이 바뀌는 것으로 알아보므로 **돌리기 전에** 잠깐 쉰다 —
//   앞 답과 같은 ms 에 다음 답이 오면 바뀐 것을 못 본다(반증 2차 · 사소) · CPU 도 두 답의 시각이 달라야 낸다(supervisor 'pong').
const tickAnswered = async (sup, mp, name) => {
  await sleep(3);
  const before = sup.get(name).lastPongAt;
  assert.equal(mp.tick(), 1, '걸린 감시가 하나여야 한다');
  await until(() => sup.get(name).lastPongAt !== before, 30_000);
};

test('말 모양 — 오류는 아는 칸만 · cause 사슬은 5겹까지 · 모르는 말은 버린다', () => {
  const e = Object.assign(new Error('거부'), { code: 'EAUTH', status: 401, password: 'p@ss', request: { headers: { authorization: 'x' } }, cause: Object.assign(new Error('안쪽'), { code: 'ECONNRESET', cause: new Error('더 안쪽') }) });
  const s = serializeError(e);
  assert.deepEqual(Object.keys(s).sort(), ['cause', 'code', 'message', 'name', 'status']);
  assert.deepEqual(Object.keys(s.cause).sort(), ['cause', 'code', 'message', 'name'], 'cause 사슬을 따라간다(받는 쪽 판정이 사슬 안의 코드를 읽는다 — fetch failed → … → TlsPeerError)');
  assert.deepEqual(Object.keys(s.cause.cause).sort(), ['message', 'name']);
  // 깊이 상한(CAUSE_DEPTH 5) — 끝없는 사슬 · 순환 사슬도 여기서 끊긴다
  const loop = new Error('돈다'); loop.cause = loop;
  let depth = 0; for (let x = serializeError(loop); x; x = x.cause) depth += 1;
  assert.equal(depth, CAUSE_DEPTH + 1);
  const deep = Object.assign(new Error('fetch failed'), { cause: Object.assign(new TypeError('안'), { cause: Object.assign(new Error('신원 거부'), { code: 'ERR_TLS_PEER_UNTRUSTED', tlsPeer: { fingerprint: 'x' } }) }) });
  const rd = reviveError(serializeError(deep));
  assert.equal(rd.cause.cause.code, 'ERR_TLS_PEER_UNTRUSTED', '세 겹 안의 코드가 통로를 건넌다');
  assert.ok(!('tlsPeer' in rd.cause.cause), '모르는 칸은 깊은 곳에서도 싣지 않는다');
  assert.ok(!JSON.stringify(s).includes('p@ss') && !JSON.stringify(s).includes('authorization'));
  const r = reviveError(s);
  assert.ok(r instanceof Error);
  assert.deepEqual({ name: r.name, message: r.message, code: r.code, status: r.status, cc: r.cause.code }, { name: 'Error', message: '거부', code: 'EAUTH', status: 401, cc: 'ECONNRESET' });
  assert.equal(serializeError('문자열').message, '문자열');
  assert.equal(serializeError(Object.assign(new Error('x'.repeat(5000)), {})).message.length, 2000);
  const named = reviveError(serializeError(Object.assign(new Error('중단'), { name: 'AbortError' })));
  assert.equal(named.name, 'AbortError');
  assert.ok(ERROR_FIELDS.includes('code') && !ERROR_FIELDS.includes('stack'), '스택(경로)은 통로를 타지 않는다');
  assert.equal(isChildMessage({ t: 'ready', v: PROTOCOL_V, pid: 1 }), true);
  assert.equal(isChildMessage({ t: 'ready', v: PROTOCOL_V + 1, pid: 1 }), false, '다른 판의 작업자는 받지 않는다');
  assert.equal(isChildMessage({ t: 'result', id: 0, ok: true }), false);
  assert.equal(isChildMessage('x'), false);
  assert.equal(isParentMessage({ t: 'run', id: 1, task: 'a' }), true);
  assert.equal(isParentMessage({ t: 'run', id: 1, task: '' }), false);
  assert.equal(isParentMessage({ t: 'eval', code: '1' }), false);
  // 물음 · 알림 · 답
  assert.equal(isChildMessage({ t: 'ask', id: 1, kind: 'tls-judge', payload: {} }), true);
  assert.equal(isChildMessage({ t: 'ask', id: 1, kind: '' }), false);
  assert.equal(isChildMessage({ t: 'ask', kind: 'x' }), false, '물음에는 번호가 있어야 한다(답을 돌려준다)');
  assert.equal(isChildMessage({ t: 'note', kind: 'audit' }), true);
  assert.equal(isChildMessage({ t: 'note', kind: 'x'.repeat(33) }), false);
  assert.equal(isChildMessage({ t: 'answer', id: 1, ok: true }), false, '답은 포탈만 보낸다');
  assert.equal(isParentMessage({ t: 'answer', id: 1, ok: false }), true);
  assert.equal(isParentMessage({ t: 'ask', id: 1, kind: 'x' }), false, '포탈은 작업자에게 묻지 않는다');
});

test('환경 · 인자 — 비밀 꼴 이름을 빼고 수집 설정은 남긴다 · 진단 포트는 물려주지 않는다', () => {
  const env = childEnv({ PATH: '/bin', CONFIG_DIR: '/etc/x', AUTH_SECRET: 's', CENTRAL_TOKEN: 't', EDGE_TOKEN: 't', AGENT_CENTRAL_TOKEN: 't', SECRETS_KEY: 'k', SMTP_PASSWORD: 'p', DB_PASS: 'p', API_KEY: 'k', SSH_PASSPHRASE: 'p',
    TLS_KEY_FILE: '/etc/tls.key', WAN_TLS_CA_FILE: '/ca.pem', VC_REQUEST_TIMEOUT_MS: '30000', COLLECT_CONCURRENCY: '8', NODE_OPTIONS: '--inspect', TOKENIZER: 'x', PASSWORDLESS: '1', COLLECT_WORKER_TEST_TASKS: '1', N: 5 }, { name: 'vc-1' });
  for (const k of ['AUTH_SECRET', 'CENTRAL_TOKEN', 'EDGE_TOKEN', 'AGENT_CENTRAL_TOKEN', 'SECRETS_KEY', 'SMTP_PASSWORD', 'DB_PASS', 'API_KEY', 'SSH_PASSPHRASE', 'NODE_OPTIONS', 'N', 'COLLECT_WORKER_TEST_TASKS']) assert.ok(!(k in env), `${k} 는 넘기지 않는다`);
  for (const k of ['PATH', 'CONFIG_DIR', 'TLS_KEY_FILE', 'WAN_TLS_CA_FILE', 'VC_REQUEST_TIMEOUT_MS', 'COLLECT_CONCURRENCY', 'TOKENIZER', 'PASSWORDLESS']) assert.ok(k in env, `${k} 는 남는다`);
  assert.deepEqual({ w: env.COLLECT_WORKER, n: env.COLLECT_WORKER_NAME }, { w: '1', n: 'vc-1' });
  assert.equal(childEnv({}, { testTasks: true }).COLLECT_WORKER_TEST_TASKS, '1');
  assert.deepEqual(childExecArgv(['--inspect=0.0.0.0:9229', '--inspect-brk', '--experimental-sqlite', '--no-warnings', '--max-old-space-size=99', '--import', './x.js'], 512, new Set()), ['--experimental-sqlite', '--no-warnings', '--max-old-space-size=512']);   // 권한 모델 인자는 collectWorkerReadonly 시험이 본다
  // 코드를 싣는 표지 · 값을 받는 실험 표지는 물려주지 않는다(포탈에 붙인 로더 · 계측이 작업자 안에서 돌지 않게)
  assert.deepEqual(childExecArgv(['--experimental-loader=./l.mjs', '--experimental-loader', './l.mjs', '--import=./i.mjs', '--require', './r.js', '--experimental-require-module', '--experimental-sqlite', '--disable-warning=ExperimentalWarning', '--experimental-default-type=module'], 256, new Set()),
    ['--experimental-sqlite', '--disable-warning=ExperimentalWarning', '--max-old-space-size=256']);
  assert.deepEqual([nextBackoff(0), nextBackoff(2000), nextBackoff(40_000)], [2000, 4000, 60_000]);
});

test('일 맡기기 — 결과가 그대로 돌아오고(JSON 으로 나를 수 있는 값) 동시에 맡긴 일이 섞이지 않는다 · 모르는 일은 오류', async () => {
  const sup = mkSup();
  try {
    sup.ensure('w');
    // 통로는 JSON 이다(protocol.js 머리말 ⚠ — 구조화 복제는 받는 쪽이 v8 역직렬화를 불러 오염된 작업자가 포탈을 죽일 수 있었다): 평범한 객체 · 배열 · 원시값이 그대로 온다.
    const v = await sup.run('w', 'test.echo', { n: 1, list: [1, 'a', null, { x: true }], nested: { d: '1970-01-01T00:00:00.005Z' }, s: 'é한', f: 1.5, neg: -0.5 });
    assert.deepEqual(v, { n: 1, list: [1, 'a', null, { x: true }], nested: { d: '1970-01-01T00:00:00.005Z' }, s: 'é한', f: 1.5, neg: -0.5 });
    // 인자에 JSON 으로 옮길 수 없는 값이 있으면 보내기 전에 오류다(조용히 빠지거나 바뀌지 않는다)
    for (const bad of [{ m: new Map([['a', 1]]) }, { d: new Date(5) }, { f() {} }, { b: 1n }, { u: new Uint8Array(2) }]) await assert.rejects(sup.run('w', 'test.echo', bad), (e) => e.code === 'WORKER_BAD_ARGS', JSON.stringify(Object.keys(bad)));
    const many = await Promise.all(Array.from({ length: 20 }, (_, i) => sup.run('w', 'test.sleep', { ms: 30 - i, tag: i })));
    assert.deepEqual(many.map((x) => x.tag), Array.from({ length: 20 }, (_, i) => i));
    await assert.rejects(sup.run('w', 'nope.task', {}), (e) => e.code === 'WORKER_UNKNOWN_TASK');
    await assert.rejects(sup.run('none', 'test.echo', {}), (e) => e.code === 'WORKER_UNAVAILABLE' && isWorkerInfraError(e));
    const st = sup.get('w');
    assert.deepEqual({ state: st.state, restarts: st.restarts, inflight: st.inflight }, { state: 'ready', restarts: 0, inflight: 0 });
    assert.ok(st.tasks.includes('test.echo'));
  } finally { await sup.shutdown(); }
});

test('일의 오류 — 같은 name · code · status 로 돌아오고 모르는 칸은 오지 않는다 · 작업자는 그대로 산다', async () => {
  const sup = mkSup();
  try {
    sup.ensure('w');
    const pid = (await until(() => sup.get('w').state === 'ready' && sup.get('w'))).pid;
    const err = await sup.run('w', 'test.fail', { message: '로그인 거부', code: 'InvalidLogin', status: 401, cause: true }).then(() => null, (e) => e);
    assert.deepEqual({ m: err.message, c: err.code, s: err.status, cc: err.cause?.code, secret: err.secret }, { m: '로그인 거부', c: 'InvalidLogin', s: 401, cc: 'ECONNRESET', secret: undefined });
    assert.equal(isWorkerInfraError(err), false, '일의 오류는 작업자 고장이 아니다');
    assert.equal(sup.get('w').pid, pid);
    // 넘길 수 없는 결과(함수 · Map …)는 조용히 사라지거나 바뀌지 않고 오류로 온다(작업자가 보내기 전에 찾는다).
    await assert.rejects(sup.run('w', 'test.badResult', {}), (e) => e.code === 'WORKER_BAD_RESULT' && /결과\.fn: function/.test(e.message));
    assert.equal((await sup.run('w', 'test.echo', 1)), 1);
  } finally { await sup.shutdown(); }
});

test('작업자가 죽으면 — 맡긴 일은 WorkerGoneError · 다시 뜨고 다음 일은 된다(포탈은 산다)', async () => {
  const cap = capture();
  const sup = mkSup({ log: cap.log });
  try {
    sup.ensure('w');
    const pid1 = (await sup.run('w', 'test.stats', {})).pid;
    const [crash, sleeping] = await Promise.allSettled([sup.run('w', 'test.crash', { code: 9 }), sup.run('w', 'test.sleep', { ms: 60_000 })]);
    assert.equal(crash.reason?.code, 'WORKER_GONE');
    assert.equal(sleeping.reason?.code, 'WORKER_GONE', '같이 맡겨져 있던 다른 일도 실패로 끝난다(값은 오래됨으로 남는다)');
    assert.match(crash.reason.message, /종료 코드 9/);
    const pid2 = (await sup.run('w', 'test.stats', {})).pid;                       // 다시 뜰 때까지 기다렸다가 맡긴다
    assert.notEqual(pid2, pid1);
    const st = sup.get('w');
    assert.deepEqual({ state: st.state, restarts: st.restarts, code: st.lastExit.code }, { state: 'ready', restarts: 1, code: 9 });
    // abort(네이티브 죽음 — SIGABRT)도 같다.
    await assert.rejects(sup.run('w', 'test.crash', { how: 'abort' }), (e) => e.code === 'WORKER_GONE');
    assert.equal((await sup.run('w', 'test.echo', 'ok')), 'ok');
    assert.equal(sup.get('w').lastExit.signal, 'SIGABRT', `abort 로 죽은 작업자의 끝 신호${cap.say()}`);
  } finally { await sup.shutdown(); }
});

test('작업자가 걸리면 — 감시가 끝내고 다시 띄운다', async () => {
  // 감시 주기는 손으로 돌린다(manualPing): 실제 간격(100 · 500ms)으로 돌리면 바쁜 러너에서 다시 띄운 멀쩡한 작업자까지 죽였다.
  //   걸린 작업자는 답하지 못하니 주기를 돌리는 만큼 무응답이 쌓여 2번째에 끝난다. 다시 뜬 작업자에게는 주기를 돌리지 않는다.
  const mp = manualPing();
  const cap = capture();
  const sup = mkSup({ ...mp.deps, pingMisses: 2, log: cap.log });
  try {
    sup.ensure('w');
    const pid1 = (await sup.run('w', 'test.stats', {})).pid;
    const hung = sup.run('w', 'test.hang', {});
    hung.catch(() => {});
    // 일이 걸리기 전에 온 물음 하나는 답할 수 있다 — 그래서 끝날 때까지 돌린다(끝나면 그 작업자의 감시는 풀려 tick 이 아무것도 하지 않는다)
    await until(() => { if (sup.get('w').pid === pid1) mp.tick(); return sup.get('w').pid !== pid1; }, 60_000, 50);
    await assert.rejects(hung, (e) => e.code === 'WORKER_GONE');
    assert.equal(sup.get('w').lastExit.signal, 'SIGKILL', `걸린 작업자의 끝 신호${cap.say()}`);
    assert.ok(cap.lines.some((l) => l.includes(`pid ${pid1}`) && l.includes('2번 연속 응답하지 않아')), `감시가 끝냈다${cap.say()}`);
    assert.equal(alive(pid1), false);
    assert.notEqual((await sup.run('w', 'test.stats', {})).pid, pid1);
    assert.equal(sup.get('w').restarts, 1);
  } finally { await sup.shutdown(); }
});

test('답하는 작업자는 감시가 죽이지 않는다 — 한 번 늦은 답은 무응답 한 번일 뿐이고 다음 답에 되돌아간다', async () => {
  // 반증(2026-12-19): 감시를 넉넉히 둔 뒤로 '멀쩡한 작업자 생존' 을 보는 시험이 없었다 — pong 이 무응답 수를 되돌리지 않는 변이가 통과했다(운영이면 모든 작업자가 30~40초마다 죽는다).
  const mp = manualPing();
  const cap = capture();
  const sup = mkSup({ ...mp.deps, pingMisses: 2, log: cap.log });
  try {
    sup.ensure('w');
    const pid = (await sup.run('w', 'test.stats', {})).pid;
    for (let i = 0; i < 6; i++) await tickAnswered(sup, mp, 'w');   // 상한(2)의 세 배를 넘겨 돌려도
    assert.deepEqual((({ pid: p, restarts, misses, state }) => ({ pid: p, restarts, misses, state }))(sup.get('w')), { pid, restarts: 0, misses: 0, state: 'ready' }, `답하는 작업자${cap.say()}`);
    // 한 주기 동안 멈춘(답이 다음 물음 뒤에 오는) 작업자: 첫 물음의 답은 번호가 달라 버려지고 무응답 1 — 상한(2) 전에 다음 답이 오면 0 으로 돌아간다
    process.kill(pid, 'SIGSTOP');
    try {
      assert.equal(mp.tick(), 1);
      assert.equal(mp.tick(), 1);
      assert.equal(sup.get('w').misses, 1);
    } finally { process.kill(pid, 'SIGCONT'); }
    await until(() => sup.get('w').misses === 0, 30_000);
    await tickAnswered(sup, mp, 'w');
    assert.deepEqual((({ pid: p, restarts, misses }) => ({ pid: p, restarts, misses }))(sup.get('w')), { pid, restarts: 0, misses: 0 }, `늦은 답 한 번은 끝내지 않는다${cap.say()}`);
    assert.equal(cap.lines.filter((l) => l.includes('연속 응답하지 않아')).length, 0, cap.say());
  } finally { await sup.shutdown(); }
});

test('계속 죽으면 멈춘다 — 일은 WorkerUnavailableError · resume 으로만 풀린다', async () => {
  // 창은 운영 기본(10분) — 60초 창은 굶김에서 세 번 다시 뜨기가 창을 넘을 수 있었다(기동 한 번에 수 초 ~ 20초 실측 · 2026-12-19 반증 3차)
  const sup = mkSup({ backoffMinMs: 20, haltAfter: 3 });
  try {
    sup.ensure('w');
    for (let i = 0; i < 3; i += 1) await sup.run('w', 'test.crash', { code: 5 }).catch(() => {});
    await until(() => sup.get('w').state === 'halted');
    const st = sup.get('w');
    assert.match(st.haltReason, /3번 끝났습니다/);
    assert.equal(st.pid, null);
    await assert.rejects(sup.run('w', 'test.echo', 1), (e) => e.code === 'WORKER_UNAVAILABLE' && /멈춰 있습니다/.test(e.message));
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(sup.get('w').state, 'halted', '스스로 다시 뜨지 않는다');
    sup.ensure('w');
    assert.equal(sup.get('w').state, 'halted', 'ensure 로는 풀리지 않는다(사람의 다시 시도만)');
    assert.equal(sup.resume('w'), true);
    assert.equal(await sup.run('w', 'test.echo', 2), 2);
    assert.equal(sup.get('w').haltReason, null);
  } finally { await sup.shutdown(); }
  assert.equal(HALT_AFTER, 5);
});

test('중단 · 시한 — 작업자에게 전달되고 늦게 온 답은 버린다', async () => {
  const sup = mkSup();
  try {
    sup.ensure('w');
    await sup.run('w', 'test.echo', 0);
    const ac = new AbortController();
    // 잠은 길게(60초) — 중단 · 끄기 · 죽임보다 잠이 먼저 끝나면 거짓 실패다(포탈이 몇 초 멈추는 굶김에서 5초 잠은 모자랄 수 있다 · 2026-12-19 반증 3차)
    const p = sup.run('w', 'test.sleep', { ms: 60_000 }, { signal: ac.signal });
    setTimeout(() => ac.abort(new Error('데드라인')), 30);
    await assert.rejects(p, /데드라인/);
    // 작업자의 일이 중단을 봤다(요청을 실제로 끊는다): 시작한 잠은 모두 끊겼고 끝까지 잔 것은 없다.
    //   작업자가 바빠 '일' 과 '중단' 을 한 번에 읽으면 일을 시작하지 않는다(시작 0 · 끊김 0 — child.js 가드). 예전 단언 '끊김 1' 은 그때 깨졌다(굶김 재현).
    const cut = (st) => ({ started: st.started, cancelled: st.cancelled, finished: st.finished });
    const s1 = await sup.run('w', 'test.stats', {});
    assert.ok(s1.started <= 1 && s1.started === s1.cancelled && s1.finished === 0, JSON.stringify(cut(s1)));
    await assert.rejects(sup.run('w', 'test.sleep', { ms: 60_000 }, { timeoutMs: 40 }), (e) => e.code === 'WORKER_TASK_TIMEOUT' && e.name === 'TimeoutError');
    const s2 = await sup.run('w', 'test.stats', {});
    assert.ok(s2.started <= 2 && s2.started === s2.cancelled && s2.finished === 0, JSON.stringify(cut(s2)));
    const pre = new AbortController(); pre.abort();
    await assert.rejects(sup.run('w', 'test.echo', 1, { signal: pre.signal }), (e) => e.name === 'AbortError');
    assert.equal(sup.get('w').inflight, 0);
    assert.equal(sup.get('w').restarts, 0, '중단 · 시한은 작업자를 죽이지 않는다');
  } finally { await sup.shutdown(); }
});

test('중단 — 일을 시작하기 전에 온 중단이면 작업자는 그 일을 시작하지 않는다', async () => {
  // 작업자를 멈춰(SIGSTOP) '일' 과 '중단' 이 통로에 함께 쌓이게 한다 — 깨어나면 한 번에 읽혀, 중단이 일 이름 풀기(await) 사이에 먼저 처리된다(반증 재현 · 2026-12-19).
  //   가드가 없으면 이미 끊긴 신호를 받은 일이 시작된다(시험용 잠은 끊긴 신호를 보고 곧바로 끝나지만, 신호를 listener 로만 보는 일은 끝까지 돈다).
  const sup = mkSup();
  try {
    sup.ensure('w');
    await sup.run('w', 'test.sleep', { ms: 0 });   // 일 이름을 한 번 풀어 둔다(캐시돼도 await 한 번은 남는다)
    const pid = sup.get('w').pid;
    const base = await sup.run('w', 'test.stats', {});
    process.kill(pid, 'SIGSTOP');
    try {
      await assert.rejects(sup.run('w', 'test.sleep', { ms: 60_000 }, { timeoutMs: 30 }), (e) => e.code === 'WORKER_TASK_TIMEOUT');
      await sleep(100);   // 중단을 통로에 보낸 뒤 깨운다
    } finally { process.kill(pid, 'SIGCONT'); }
    const st = await sup.run('w', 'test.stats', {});
    assert.equal(st.pid, pid);
    assert.deepEqual({ started: st.started, finished: st.finished }, { started: base.started, finished: base.finished }, '중단된 일은 시작하지 않았다');
    assert.equal(sup.get('w').restarts, 0);
  } finally { await sup.shutdown(); }
});

test('상태 — 감시 응답으로 CPU · 메모리가 채워진다', async () => {
  // 감시 응답의 수치만 본다 — 주기를 손으로 두 번 돌리고 답을 기다린다(CPU 는 두 답 사이의 차이로 낸다 · 끝내기는 '걸리면' 시험의 몫).
  const mp = manualPing();
  const sup = mkSup({ ...mp.deps });
  try {
    sup.ensure('w');
    await sup.run('w', 'test.burn', { ms: 120 });
    await tickAnswered(sup, mp, 'w');
    await tickAnswered(sup, mp, 'w');
    const st = sup.get('w');
    assert.ok(st.rss > 10_000_000 && st.heapUsed > 0, JSON.stringify(st));
    assert.ok(typeof st.cpuPct === 'number' && st.cpuPct >= 0, JSON.stringify(st));
    assert.ok(st.pongAgeMs != null && st.pongAgeMs >= 0, JSON.stringify(st));
  } finally { await sup.shutdown(); }
});

test('작업자 프로세스의 실제 환경에 비밀이 없다 · 작업자 표지가 있다', async () => {
  const sup = mkSup({ env: { ...process.env, AUTH_SECRET: 'never', CENTRAL_TOKEN: 'never', SECRETS_KEY: 'never', MY_TUNABLE: 'kept' } });
  try {
    sup.ensure('vc-9');
    const e = await sup.run('vc-9', 'test.env', { keys: ['AUTH_SECRET', 'CENTRAL_TOKEN', 'SECRETS_KEY', 'MY_TUNABLE', 'COLLECT_WORKER', 'COLLECT_WORKER_NAME'] });
    assert.deepEqual(e, { AUTH_SECRET: null, CENTRAL_TOKEN: null, SECRETS_KEY: null, MY_TUNABLE: 'kept', COLLECT_WORKER: '1', COLLECT_WORKER_NAME: 'vc-9' });
  } finally { await sup.shutdown(); }
});

test('끄기 · 끝내기 — stop 은 끝난 것을 확인한 뒤 풀리고, shutdown 뒤에는 다시 띄우지 않는다', async () => {
  const sup = mkSup();
  sup.ensure('a'); sup.ensure('b');
  const pa = (await sup.run('a', 'test.stats', {})).pid; const pb = (await sup.run('b', 'test.stats', {})).pid;
  const pending = sup.run('a', 'test.sleep', { ms: 60_000 });
  pending.catch(() => {});
  assert.equal(await sup.stop('a'), true);
  assert.equal(alive(pa), false, 'stop 이 풀렸을 때는 이미 끝나 있다');
  await assert.rejects(pending, (e) => e.code === 'WORKER_GONE');
  assert.equal(sup.get('a').state, 'stopped');
  await assert.rejects(sup.run('a', 'test.echo', 1), (e) => e.code === 'WORKER_UNAVAILABLE');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(sup.get('a').pid, null, '끈 작업자는 다시 뜨지 않는다');
  // true 로 답했으면 그때 이미 끝나 있다. 상한으로 false 일 수는 있다 — 포탈이 SIGKILL 과 종료 상한 사이 내내 막히면 둘이 같은 바퀴에 돌아 끝남을 볼 틈이 없다(반증 4차) · 그래도 결국 끝난다
  const sdOk = await sup.shutdown(); const deadAtReturn = !alive(pb);
  assert.ok(!sdOk || deadAtReturn, 'shutdown 이 true 면 이미 끝나 있다');
  await until(() => !alive(pb));
  sup.ensure('c');
  assert.equal(sup.get('c'), null, 'shutdown 뒤에는 새로 띄우지 않는다');
});

test('통로가 끊기면 작업자가 스스로 끝난다(부모가 사라져도 고아로 남지 않는다) · 직접 실행은 거절', async () => {
  const child = fork(CHILD_PATH, [], { env: childEnv(process.env, { testTasks: true }), serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  await new Promise((resolve, reject) => { child.once('message', (m) => (m?.t === 'ready' ? resolve() : reject(new Error('ready 가 아니다')))); child.once('error', reject); });
  const exited = new Promise((r) => child.once('exit', (code) => r(code)));
  child.disconnect();
  // 시한은 실패를 가르는 데만 쓴다(정상이면 곧바로 끝난다) — 바쁜 러너에서는 node 기동 · 모듈 싣기만 몇 초 걸린다(굶김 재현: 5초 시한에 status null).
  assert.equal(await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 30_000))]), 0);
  const { spawnSync } = await import('node:child_process');
  const direct = spawnSync(process.execPath, [CHILD_PATH], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(direct.status, 2, `직접 실행의 끝 — ${direct.signal || ''} ${String(direct.error?.code || '')}`);
  assert.match(direct.stderr, /포탈이 띄우는 프로세스/);
});

test('포탈 종료 처리에 감독의 shutdown 이 연결돼 있다 — 작업자가 끝난 것을 확인하고 나간다(옛 코드의 작업자가 새 포탈과 겹치지 않게)', async () => {
  const fs = await import('node:fs');
  const { stripComments } = await import('./_stripComments.js');
  const src = stripComments(fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'));
  assert.match(src, /import \{ supervisor as collectSupervisor \} from '\.\/collectWorker\/supervisor\.js';/);
  // 종료 경로의 '함께 기다리는 것' 묶음 안에 있다(CSV 로그 비우기 · 보안 서비스 정지와 같은 자리 — 그 뒤에 exit).
  assert.match(src, /Promise\.all\(\[closeCsvLogAsync\(2000\)\.catch\(\(\) => \{\}\), stopOssecService\(\{ waitMs: 1500 \}\)\.catch\(\(\) => \{\}\), collectSupervisor\.shutdown\(\)\.catch\(\(\) => \{\}\)\]\)\.finally\(/);
});

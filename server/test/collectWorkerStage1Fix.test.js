/**
 * 수집 작업자 1단계 점검(보안 · 동등성 · 동시성 4축 — 2026-12-16)에서 확정한 것의 회귀. 화면 축은 collectWorkerRoute · web 의 collectWorkerText 시험.
 * 실제 작업자 프로세스(시험 전용 일)와 가짜 작업자(시계 · 끝남을 손으로 만든다) 둘 다 쓴다.
 *
 * 고정하는 것(점검 번호):
 *  동시성 · 수명
 *   - C1 죽은 작업자에 보내도 포탈의 uncaughtException 이 되지 않는다(통로 보내기에 콜백 · 'error' 를 계속 듣는다).
 *   - C2 복제할 수 없는 결과는 오류로 돌아온다(작업자가 조용히 끝나지 않는다) · S-L1 결과는 바이트로 오고 풀기 전에 크기를 본다(넘긴 작업자는 끝낸다).
 *   - C3 일이 끝나면(성공 · 실패) 그 일의 신호가 끊긴다(열어 둔 요청이 남지 않는다) · C4 끝나는 중에는 결과를 보내지 않는다(일의 오류가 아니라 '작업자가 끝남').
 *   - C7 준비를 기다리는 동안 온 중단을 놓치지 않는다 · C8 멈춤은 껐다 켜도 남는다 · 끄는 중은 '꺼짐' 이 아니다 · 요청한 끝남은 죽음으로 세지 않는다.
 *   - S-I4 종료는 붙잡히지 않는다(close 가 오지 않아도 상한 안에 풀린다).
 *  동등성
 *   - P-M1 한 vCenter 의 상태 조회가 작업자 줄을 본다 · P-M2 작업자의 콘솔 줄이 포탈의 로그로 온다 · P-M3 GPU 강제 표지는 참조 수 ·
 *     P-M4 점검중 · 비활성 vCenter 의 캐시를 지킨다 · P-M5 읽지 못한 종류가 포탈의 정상 값을 지우지 않는다 · P-D1 작업자 장애는 유예 안에서 vCenter 실패가 아니다 ·
 *     P-D2 넘긴 뒤 포탈의 증분 세션을 닫는다 · P-D3 파생 알람의 발생 시각을 포탈이 이어 간다 · P-D5 작업자의 SOAP 해석 스레드 수.
 *  보안
 *   - S-M2 감사 알림의 user 고정 · 표지는 앞 · 줄 예산 · S-M3 상한을 연달아 넘기는 작업자는 끝낸다(담당 범위 묶기는 collectWorkerTls) ·
 *     S-L2 결과 정제 · S-L3 값 안에 비밀이 든 환경 변수 · S-I2 권한 모델이 빠지면 밝힌다 · S-I6 목 데이터 모드에서 작업자를 내린다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';

process.env.COLLECT_WORKERS_PREVIEW = '1';
const { createSupervisor, childEnv, WORKER_SOAP_PARSE_WORKERS, TALK_KILL_WINDOWS } = await import('../src/collectWorker/supervisor.js');
const { PROTOCOL_V, packResult, unpackResult, RESULT_MAX_BYTES } = await import('../src/collectWorker/protocol.js');
const disp = await import('../src/collectWorker/vcenterDispatch.js');
const notes = await import('../src/collectWorker/notes.js');
const side = await import('../src/collectWorker/sideRows.js');
const wm = await import('../src/util/workerMode.js');
const { stripComments } = await import('./_stripComments.js');

const keepAlive = setInterval(() => {}, 1_000);
const sups = [];
after(async () => { clearInterval(keepAlive); for (const s of sups) { try { await s.shutdown(); } catch { /* */ } } disp._setVcenterDispatchDepsForTest(null); notes._setWorkerNotesDepsForTest(null); });
const quiet = { warn() {}, error() {}, log() {} };
const logs = () => { const a = []; return { list: a, warn: (m) => a.push(['warn', String(m)]), error: (m) => a.push(['error', String(m)]), log() {} }; };
const mkSup = (over = {}) => { const s = createSupervisor({ testTasks: true, log: quiet, backoffMinMs: 50, pingMs: 150, pingMisses: 3, readyTimeoutMs: 8_000, stopKillMs: 800, onLog: () => {}, echo: () => {}, ...over }); sups.push(s); return s; };
const until = async (fn, ms = 8_000, step = 20) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('시간 안에 조건이 되지 않았습니다'); await new Promise((r) => setTimeout(r, step)); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const src = (rel) => stripComments(fs.readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8'));

/** 가짜 작업자 — 끝남 · 준비 · 말을 손으로 만든다. send 는 콜백을 부른다(실패를 흉내 낼 수 있다). */
function fakeFork() {
  const made = [];
  const fork = () => {
    const c = new EventEmitter();
    Object.assign(c, { pid: 40_000 + made.length, connected: true, sent: [], killed: [], sendError: null, stdout: new EventEmitter(), stderr: new EventEmitter(),
      send(m, cb) { c.sent.push(m); queueMicrotask(() => cb?.(c.sendError)); return true; },
      kill(sig) { c.killed.push(sig); return true; },
      ready() { c.emit('message', { t: 'ready', v: PROTOCOL_V, pid: c.pid, name: 'x', tasks: [] }); },
      end(code = 0, signal = null) { c.connected = false; c.emit('exit', code, signal); c.emit('close', code, signal); },
    });
    made.push(c);
    return c;
  };
  return { fork, made, last: () => made[made.length - 1] };
}

test('C1 · C7 — 죽은 작업자에 보내도 포탈이 죽지 않는다(통로 오류는 그 일의 실패) · 준비를 기다리는 동안 온 중단을 놓치지 않는다', async () => {
  const uncaught = [];
  const onU = (e) => uncaught.push(e);
  process.on('uncaughtException', onU);
  try {
    // 실제 작업자: 죽인 직후(끝남을 아직 못 본 순간)에 일 · 감시 · 취소를 보낸다
    const sup = mkSup();
    sup.ensure('k');
    assert.deepEqual(await sup.run('k', 'test.echo', { a: 1 }), { a: 1 });
    const pid = sup.get('k').pid;
    for (let round = 0; round < 3; round++) {   // 창 안에 5번 죽으면 멈춘다(HALT_AFTER) — 그보다 적게
      const p = sup.run('k', 'test.sleep', { ms: 5_000 }).catch((e) => e);
      process.kill(sup.get('k').pid, 'SIGKILL');
      const p2 = sup.run('k', 'test.echo', { late: round }).catch((e) => e);   // 통로가 닫히는 중일 수 있다
      const [e1, e2] = await Promise.all([p, p2]);
      assert.ok(e1 instanceof Error && e1.code === 'WORKER_GONE', `맡긴 일은 '작업자가 끝남': ${e1?.code}`);
      assert.ok(!(e2 instanceof Error) || ['WORKER_GONE', 'WORKER_UNAVAILABLE'].includes(e2.code), `죽는 중에 보낸 일: ${e2?.code}`);
      await until(() => sup.get('k').state === 'ready' && sup.get('k').pid !== pid);
    }
    await sleep(100);
    assert.deepEqual(uncaught, [], '통로 오류가 포탈의 잡지 못한 오류가 되지 않았다');
    // 가짜 작업자: 보내기가 콜백으로 실패한다(통로 닫힘) → 그 일은 WorkerGoneError · 'error' 이벤트가 와도 듣는 곳이 있다
    const f = fakeFork();
    const s2 = mkSup({ fork: f.fork });
    s2.ensure('z'); f.last().ready();
    f.last().sendError = Object.assign(new Error('Channel closed'), { code: 'ERR_IPC_CHANNEL_CLOSED' });
    const e3 = await s2.run('z', 'test.echo', {}).catch((e) => e);
    assert.equal(e3.code, 'WORKER_GONE');
    f.last().emit('error', new Error('Channel closed'));   // 듣는 곳이 없으면 여기서 던진다
    assert.ok(f.last().listenerCount('error') >= 1);
    assert.match(src('collectWorker/supervisor.js'), /child\.on\('error',/, "'error' 는 once 가 아니라 계속 듣는다");
    assert.ok(!/child\.send\(\{/.test(src('collectWorker/supervisor.js')), '통로 보내기는 sendTo(콜백) 하나로 — 콜백 없는 child.send 를 다시 쓰지 말 것');
    // C7: 준비 대기 중의 중단
    const f3 = fakeFork();
    const s3 = mkSup({ fork: f3.fork });
    s3.ensure('w');
    const ac = new AbortController();
    const pr = s3.run('w', 'test.echo', {}, { signal: ac.signal }).catch((e) => e);
    await sleep(20);
    ac.abort(Object.assign(new Error('시한'), { name: 'TimeoutError' }));
    f3.last().ready();
    const e4 = await pr;
    assert.equal(e4.name, 'TimeoutError');
    assert.equal(f3.last().sent.filter((m) => m.t === 'run').length, 0, '이미 중단된 일을 작업자에 보내지 않는다');
  } finally { process.off('uncaughtException', onU); }
});

test('C2 · S-L1 — 복제할 수 없는 결과는 오류로 돌아오고 작업자는 산다 · 결과는 바이트로 오며 상한을 넘긴 작업자는 끝낸다', async () => {
  const sup = mkSup();
  sup.ensure('b');
  const e = await sup.run('b', 'test.badResult', {}).catch((x) => x);
  assert.ok(e instanceof Error, '오류로 돌아온다(조용히 사라지지 않는다)');
  assert.match(String(e.name + e.message), /DataClone|could not be cloned|복제/i);
  const pid = sup.get('b').pid;
  assert.deepEqual(await sup.run('b', 'test.echo', { ok: 1 }), { ok: 1 }, '작업자는 그대로 산다');
  assert.equal(sup.get('b').pid, pid); assert.equal(sup.get('b').restarts, 0);
  // Map · Date · typed array 가 바이트를 거쳐도 그대로
  const v = await sup.run('b', 'test.echo', { m: new Map([['k', new Date(5)]]), u: new Uint8Array([1, 2, 3]), big: 2n ** 70n });
  assert.ok(v.m instanceof Map && v.m.get('k') instanceof Date && v.m.get('k').getTime() === 5 && v.u instanceof Uint8Array && v.u[2] === 3 && v.big === 2n ** 70n);
  // 순수: 싸기 · 풀기 · 상한
  assert.throws(() => packResult({ a: 'x'.repeat(100) }, { max: 50 }), (x) => x.code === 'WORKER_RESULT_TOO_LARGE');
  const bin = packResult({ a: 1 });
  assert.deepEqual(unpackResult(bin), { a: 1 });
  assert.throws(() => unpackResult(bin, { max: 2 }), (x) => x.code === 'WORKER_RESULT_TOO_LARGE');
  assert.throws(() => unpackResult({ a: 1 }), (x) => x.code === 'WORKER_BAD_RESULT', '바이트가 아닌 결과(옛 모양 · 위조)');
  assert.throws(() => unpackResult(Buffer.from('garbage')), (x) => x.code === 'WORKER_BAD_RESULT');
  assert.ok(RESULT_MAX_BYTES >= 64 * 1048576 && RESULT_MAX_BYTES <= 512 * 1048576);
  // 포탈 쪽 상한: 작업자가 상한을 넘겨 보냈다(고장) → 그 일은 오류 · 작업자는 끝내고 다시 띄운다
  const warn = logs();
  const s2 = mkSup({ resultMaxBytes: 2_000, log: warn });
  s2.ensure('big');
  await s2.run('big', 'test.echo', { small: true });
  const pid2 = s2.get('big').pid;
  const e2 = await s2.run('big', 'test.echo', { blob: 'y'.repeat(10_000) }).catch((x) => x);
  assert.equal(e2.code, 'WORKER_RESULT_TOO_LARGE');
  await until(() => s2.get('big').state === 'ready' && s2.get('big').pid !== pid2);
  assert.equal(s2.get('big').restarts, 1);
  assert.ok(warn.list.some(([, m]) => m.includes('결과를 받지 못해')));
});

test('C3 · C4 — 일이 끝나면 그 일의 신호가 끊긴다 · 끝나는 중에는 결과를 보내지 않는다(일의 오류가 아니라 작업자가 끝남)', async () => {
  const sup = mkSup();
  sup.ensure('a');
  for (const mode of ['fail', 'ok']) {
    const r = await sup.run('a', 'test.abortSeen', { mode }).catch((e) => e);
    if (mode === 'fail') assert.equal(r.code, 'ETEST'); else assert.deepEqual(r, { armed: true });
    assert.deepEqual(await sup.run('a', 'test.abortSeen', { mode: 'read' }), { seen: true }, `일이 끝난 뒤(${mode}) 그 일의 신호가 끊겼다 — 열어 둔 요청이 남지 않는다`);
  }
  // C4: 일이 도는 중에 끈다 — 일은 '중단됨'(일의 오류)으로가 아니라 '작업자가 끝남' 으로 실패한다
  const p = sup.run('a', 'test.sleep', { ms: 10_000 }).catch((e) => e);
  await sleep(80);
  await sup.stop('a');
  const e = await p;
  assert.equal(e.code, 'WORKER_GONE', `끝나는 중의 결과는 오지 않는다: ${e?.name} ${e?.code} ${e?.message}`);
  assert.equal(sup.get('a').state, 'stopped');
});

test('C8 · S-I4 — 멈춤은 껐다 켜도 남는다 · 끄는 중은 꺼짐이 아니다 · 요청한 끝남은 죽음으로 세지 않는다 · 종료는 붙잡히지 않는다', async () => {
  // 멈춤(계속 죽음) → stop → ensure: 다시 뜨지 않는다(사람의 '다시 시도' 만 푼다)
  let t = 1_000_000;
  const f = fakeFork();
  const sup = mkSup({ fork: f.fork, now: () => t, haltAfter: 2, backoffMinMs: 1, setTimeout: (fn) => { queueMicrotask(fn); return 1; }, clearTimeout() {} });
  sup.ensure('h'); f.last().ready(); f.last().end(1);
  await sleep(5); f.last().ready(); f.last().end(1);
  await sleep(5);
  assert.equal(sup.get('h').state, 'halted');
  const made = f.made.length;
  await sup.stop('h');
  sup.ensure('h');
  await sleep(5);
  assert.equal(sup.get('h').state, 'halted', 'stop + ensure 로는 풀리지 않는다');
  assert.equal(f.made.length, made, '띄우지 않았다');
  const e = await sup.run('h', 'x', {}).catch((x) => x);
  assert.deepEqual({ code: e.code, state: e.state }, { code: 'WORKER_UNAVAILABLE', state: 'halted' });
  assert.equal(sup.resume('h'), true);
  assert.equal(f.made.length, made + 1, 'resume 은 띄운다');
  // 끄는 중: 끝난 것을 아직 못 봤다 → '꺼짐' 이 아니라 not-ready(부른 쪽이 직접 수집을 시작하지 않는다)
  const f2 = fakeFork();
  const s2 = mkSup({ fork: f2.fork });
  s2.ensure('s'); f2.last().ready();
  const stopping = s2.stop('s');
  const e2 = await s2.run('s', 'x', {}).catch((x) => x);
  assert.deepEqual({ code: e2.code, state: e2.state }, { code: 'WORKER_UNAVAILABLE', state: 'not-ready' }, '끄는 중에 맡긴 일');
  // 끄는 중에 다시 켠다(대상 수가 줄었다 늘어남): 그 끝남은 요청한 것 — 죽음으로 세지 않고 곧바로 다시 띄운다
  s2.ensure('s');
  assert.equal(f2.made.length, 1, '끝난 것을 보기 전에는 둘째를 띄우지 않는다');
  f2.made[0].end(0, 'SIGTERM');
  await stopping;
  assert.equal(f2.made.length, 2, '끝난 것을 본 뒤 곧바로 띄운다');
  assert.deepEqual({ restarts: s2.get('s').restarts, state: s2.get('s').state }, { restarts: 0, state: 'starting' });
  f2.last().ready();
  assert.equal(s2.get('s').state, 'ready');
  // 끈 뒤(끝난 것을 봤다)에는 '꺼짐'
  const st2 = s2.stop('s'); f2.last().end(0, 'SIGTERM'); await st2;
  const e3 = await s2.run('s', 'x', {}).catch((x) => x);
  assert.equal(e3.state, 'stopped');
  // S-I4: close 가 오지 않는 작업자 — shutdown 은 상한 안에 풀린다(false = 끝난 것을 확인하지 못했다)
  const f3 = fakeFork();
  const s3 = createSupervisor({ log: quiet, fork: f3.fork, stopKillMs: 60, onLog: () => {}, echo: () => {} });
  s3.ensure('z'); f3.last().ready();
  const t0 = Date.now();
  assert.equal(await s3.shutdown(), false);
  const CAP_MS = 2_400;   // stopKillMs + 감독의 종료 상한(1.5초) + 여유 — 끝없이 기다리는 회귀(수십 초 이상)와 확실히 갈린다
  assert.ok(Date.now() - t0 < CAP_MS, `붙잡히지 않는다(${Date.now() - t0}ms)`);
  assert.deepEqual(f3.last().killed, ['SIGTERM', 'SIGKILL']);
});

test('P-M2 — 작업자의 콘솔 줄이 포탈의 로그로 온다(줄은 그대로 · 수준 · 상한) · 포탈의 표준 출력에도 그대로 흐른다', async () => {
  const got = []; const echoed = [];
  const sup = mkSup({ onLog: (level, line, worker) => got.push([level, line, worker]), echo: (which, text) => echoed.push([which, text]), logMaxLines: 12 });
  sup.ensure('lg');
  await sup.run('lg', 'test.log', { out: '[collect] 정상 줄', warn: '[collect] 주의 줄', err: '[collect] vc-9 (x) 연결 실패: 시한' });
  await until(() => got.length >= 3);
  const by = Object.fromEntries(got.map(([lv, line]) => [line, lv]));
  assert.equal(by['[collect] 정상 줄'], 'info');
  assert.equal(by['[collect] 주의 줄'], 'warn');
  assert.equal(by['[collect] vc-9 (x) 연결 실패: 시한'], 'error', '줄은 고치지 않는다(로그 분석의 무늬가 같은 줄을 본다)');
  assert.ok(got.every(([, , w]) => w === 'lg'));
  assert.equal(got.some(([, line]) => /SecurityWarning|trace-warnings/.test(line)), false, '띄울 때의 Node 표지 경고는 로그에 없다');
  assert.ok(echoed.some(([which, text]) => which === 'stdout' && text.includes('[collect] 정상 줄')) && echoed.some(([which, text]) => which === 'stderr' && text.includes('연결 실패')), '포탈의 표준 출력 · 오류 출력에 그대로');
  // 긴 줄은 자르고, 창마다 줄 수 상한을 넘으면 버리고 센다
  got.length = 0;
  await sup.run('lg', 'test.log', { long: 30_000 });
  await until(() => got.some(([, line]) => line.startsWith('LLLL')));
  assert.ok(got.find(([, line]) => line.startsWith('LLLL'))[1].length <= 8_193);
  assert.equal(sup.get('lg').logDropped, 0);
  for (let i = 0; i < 4; i++) await sup.run('lg', 'test.log', {});
  await until(() => sup.get('lg').logDropped > 0);
  // Node 가 작업자를 띄울 때마다 찍는 '--allow-worker' 경고 두 줄은 포탈 로그에 싣지 않는다(표준 출력에는 흐른다)
  assert.equal(got.some(([, line]) => /SecurityWarning|trace-warnings/.test(line)), false);
  // 기본 연결: 감독은 포탈의 로그 버퍼(logbuffer.pushLog)에 넣는다
  assert.match(src('collectWorker/supervisor.js'), /onLog: \(level, line\) => \{ logModule\(\)\.then\(\(m\) => m\.pushLog\(level, line\)/);
  assert.match(src('collectWorker/supervisor.js'), /stdio: \['ignore', 'pipe', 'pipe', 'ipc'\]/);
});

test('S-M3 · S-I2 · S-L3 · P-D5 — 상한을 연달아 넘기는 작업자는 끝낸다 · 권한 모델이 빠지면 밝힌다 · 값 안의 비밀 · 해석 스레드 수', async () => {
  let t = 5_000_000;
  const f = fakeFork();
  const warn = logs();
  const sup = mkSup({ fork: f.fork, now: () => t, talkMax: 3, talkWindowMs: 1_000, talkKillWindows: 2, onNote: async () => {}, log: warn });
  sup.ensure('n'); const c = f.last(); c.ready();
  const burst = (n) => { for (let i = 0; i < n; i++) c.emit('message', { t: 'note', kind: 'tls-count', payload: {} }); };
  burst(5);                       // 창 1: 넘김(경고)
  assert.deepEqual(c.killed, []);
  t += 1_100; burst(5);           // 창 2: 연달아 넘김 → 끝낸다
  assert.deepEqual(c.killed, ['SIGKILL']);
  assert.ok(warn.list.some(([, m]) => m.includes('연달아 상한')));
  // 한 창을 쉬면 처음부터 센다
  const f2 = fakeFork();
  const s2 = mkSup({ fork: f2.fork, now: () => t, talkMax: 3, talkWindowMs: 1_000, talkKillWindows: 2, onNote: async () => {} });
  s2.ensure('m'); const c2 = f2.last(); c2.ready();
  const burst2 = (n) => { for (let i = 0; i < n; i++) c2.emit('message', { t: 'note', kind: 'tls-count', payload: {} }); };
  burst2(5); t += 1_100; burst2(2); t += 1_100; burst2(5);
  assert.deepEqual(c2.killed, [], '넘긴 창이 이어지지 않았다');
  assert.ok(TALK_KILL_WINDOWS >= 2);
  // S-I2: 권한 모델 표지가 없는 Node — 상태에 false · 경고 한 번. 있으면 true.
  const w3 = logs();
  const f3 = fakeFork();
  const s3 = mkSup({ fork: f3.fork, allowedFlags: new Set(), log: w3 });
  s3.ensure('p1'); s3.ensure('p2');
  assert.equal(s3.get('p1').permission, false);
  assert.equal(w3.list.filter(([, m]) => m.includes('권한 모델 표지가 없어')).length, 1, '한 번만 알린다');
  const f4 = fakeFork();
  const s4 = mkSup({ fork: f4.fork, allowedFlags: new Set(['--permission', '--allow-fs-read', '--allow-worker']) });
  assert.equal(s4.get('q') ?? null, null); s4.ensure('q');
  assert.equal(s4.get('q').permission, true);
  // 화면 재료: 다시 띄우기를 기다리는 동안의 다음 시도 시각 · 권한 모델 빠짐 · 버린 로그 줄 수(statusView 가 그대로 싣는다)
  let tn = 9_000_000;
  const f5 = fakeFork();
  const s5 = mkSup({ fork: f5.fork, now: () => tn, backoffMinMs: 4_000, allowedFlags: new Set() });
  s5.ensure('r'); f5.last().ready(); f5.last().end(1);
  assert.deepEqual({ state: s5.get('r').state, next: s5.get('r').nextStartAt }, { state: 'backoff', next: tn + 4_000 });
  const { buildVcenterWorkerView } = await import('../src/collectWorker/statusView.js');
  const view = buildVcenterWorkerView({ status: { enabled: true, workers: s5.status(), assign: [], cores: 16, configured: { enabled: true, count: 1, pins: {} } }, registry: [], env: { now: tn } });
  assert.deepEqual({ next: view.workers[0].nextStartAt, perm: view.workers[0].permission, noPerm: view.summary.workersNoPermission, logDropped: view.workers[0].logDropped }, { next: tn + 4_000, perm: false, noPerm: 1, logDropped: 0 });
  // 화면에 그대로 실리는 서버 문구(되받은 사유 · 마지막 오류)에 조사 병기가 없다
  for (const rel of ['collectWorker/supervisor.js', 'collectWorker/vcenterDispatch.js', 'collectWorker/notes.js', 'collectWorker/settings.js']) assert.ok(!/이\(가\)|을\(를\)|은\(는\)/.test(src(rel)), `${rel} 의 문구에 조사 병기`);
  // S-L3 · P-D5: 환경
  const env = childEnv({ PATH: '/bin', UPGRADE_EDGES: '[{"url":"https://e","token":"t0ken"}]', upgrade_edges: 'x', VC_TIMEOUT_MS: '9', SOAP_PARSE_MIN_CHARS: '1' });
  assert.ok(!('UPGRADE_EDGES' in env) && !('upgrade_edges' in env), '값 안에 엣지 관리자 토큰이 든 변수는 넘기지 않는다');
  assert.equal(env.VC_TIMEOUT_MS, '9');
  assert.equal(env.SOAP_PARSE_WORKERS, WORKER_SOAP_PARSE_WORKERS, '작업자마다 포탈 기본(최대 4)을 그대로 쓰지 않는다');
  assert.equal(childEnv({ SOAP_PARSE_WORKERS: '0' }).SOAP_PARSE_WORKERS, '0', '운영자가 정한 값은 그대로');
});

test('S-M2 — 작업자의 감사 알림: user 는 늘 system · 표지는 세부의 앞 · 작업자마다 줄 예산', () => {
  const wrote = []; let t = 100;
  notes._setWorkerNotesDepsForTest({ audit: (rows) => wrote.push(...rows), now: () => t });
  try {
    notes.handleWorkerNote('audit', [{ user: 'noainred', action: 'peer.pin', target: 'x', detail: 'd'.repeat(2_000) }], { worker: 'vc-1' });
    assert.equal(wrote[0].user, 'system', '작업자가 사람 이름을 정하지 못한다');
    assert.ok(wrote[0].detail.startsWith('[수집 작업자 vc-1] '), '표지는 앞 — 길이 상한에서 잘리지 않는다');
    assert.ok(wrote[0].detail.length <= 1_000);
    // 예산: 한 창에 AUDIT_MAX_LINES 줄까지 — 넘는 줄은 버리고 센다. 다른 작업자의 예산은 따로. 창이 지나면 다시.
    wrote.length = 0;
    const many = Array.from({ length: 200 }, (_, i) => ({ action: `a${i}` }));
    notes.handleWorkerNote('audit', many, { worker: 'vc-1' });
    assert.equal(wrote.length, notes.AUDIT_MAX_LINES - 1);
    notes.handleWorkerNote('audit', many, { worker: 'vc-1' });
    assert.equal(wrote.length, notes.AUDIT_MAX_LINES - 1, '예산을 다 썼다');
    assert.ok(notes.workerNoteKinds().auditDropped >= 200);
    notes.handleWorkerNote('audit', [{ action: 'other' }], { worker: 'vc-2' });
    assert.equal(wrote.at(-1).detail.startsWith('[수집 작업자 vc-2] '), true);
    t += notes.AUDIT_WINDOW_MS + 1;
    notes.handleWorkerNote('audit', [{ action: 'again' }], { worker: 'vc-1' });
    assert.equal(wrote.at(-1).action, 'again');
    assert.ok(notes.AUDIT_MAX_LINES <= 200 && notes.AUDIT_WINDOW_MS >= 10_000);
  } finally { notes._setWorkerNotesDepsForTest(null); }
});

/* ── 배분(vcenterDispatch) — 가짜 감독 ─────────────────────────────────────────── */
const DATA = (id, extra = {}) => ({ vcenter: { id, name: id, status: 'ok' }, hosts: [{ id: `${id}:h1`, vcenterId: id, name: 'h1' }], vms: [{ id: `${id}:v1`, vcenterId: id, name: 'v1' }], datastores: [], networks: [], alarms: [], ...extra });
function fakeSup(run) {
  const calls = []; const stopped = [];
  return { calls, stopped, ensure() {}, stop: async (n) => { stopped.push(n); return true; }, resume: () => true, status: () => [],
    run: async (name, task, args, o) => { calls.push({ name, task, args }); return run(name, args, o); } };
}
const VC = (id, extra = {}) => ({ id, name: id, host: `${id}.example:443`, username: 'u', password: 'p', ...extra });
const setupDisp = (sup, over = {}) => disp._setVcenterDispatchDepsForTest({ sup, settings: () => ({ vcenter: { enabled: true, count: 2, pins: {} } }), cores: () => 16, gpuForced: () => false, direct: async (vc) => DATA(vc.id, { via: 'direct' }), ...over });

test('P-M4 · S-M3 — 점검중 · 비활성으로 빠진 vCenter 의 캐시를 지킨다(마지막 작업자의 목록에 남는다) · 삭제 · 위임은 빠진다 · 담당 접속처', async () => {
  const sup = fakeSup(async (n, a) => ({ data: DATA(a.vc.id), side: {} }));
  setupDisp(sup);
  const reg = [VC('a'), VC('b'), VC('c'), VC('d')];
  await disp.syncVcenterWorkers(reg);
  await disp.collectVcenter(reg[0]);
  const wA = sup.calls[0].name;
  const knownOf = async (vc) => { sup.calls.length = 0; await disp.collectVcenter(vc); return sup.calls[0].args.known.map((k) => k.id).sort(); };
  const before = await knownOf(reg[0]);
  assert.ok(before.includes('a'));
  // b 를 점검중으로, c 를 비활성으로 — 수집 대상에서는 빠지지만 마지막으로 맡았던 작업자의 목록에는 남는다
  const reg2 = [VC('a'), VC('b', { maintenance: true }), VC('c', { enabled: false }), VC('d')];
  await disp.syncVcenterWorkers(reg2);
  const all = new Set();
  for (const vc of [reg2[0], reg2[3]]) for (const id of await knownOf(vc)) all.add(id);
  assert.deepEqual([...all].sort(), ['a', 'b', 'c', 'd'], '점검중 · 비활성 vCenter 가 어느 작업자의 목록에 남아 있다(캐시를 버리지 않는다)');
  assert.equal(disp.vcenterWorkerStatus().assign.some((x) => x.id === 'b' || x.id === 'c'), false, '수집 배정에는 없다');
  // 점검을 풀면 같은 작업자로 돌아온다(캐시가 있는 곳)
  await disp.syncVcenterWorkers(reg);
  // 삭제 · 위임(site)은 목록에서 빠진다 — 작업자가 그 캐시를 버린다
  const reg3 = [VC('a'), VC('b', { collectMode: 'site', maintenance: true }), VC('d')];
  await disp.syncVcenterWorkers(reg3);
  const all3 = new Set();
  for (const vc of [reg3[0], reg3[2]]) for (const id of await knownOf(vc)) all3.add(id);
  assert.deepEqual([...all3].sort(), ['a', 'd']);
  // 담당 접속처(인증서 물음의 범위): 포트가 붙은 주소 · IPv6 · 포트 없는 주소
  setupDisp(sup);
  await disp.syncVcenterWorkers([VC('p', { host: 'VC1.Example.com:8443' }), VC('q', { host: '[fd00::1]' }), VC('r', { host: '10.1.2.3' }), VC('s', { host: 'bad host\n' })]);
  const scope = disp.vcenterWorkerStatus().workers.length ? null : ['vc-1', 'vc-2'].flatMap((n) => disp.workerTlsScope(n));
  const flat = (scope || ['vc-1', 'vc-2'].flatMap((n) => disp.workerTlsScope(n))).map((x) => `${x.host}:${x.port}`).sort();
  assert.deepEqual(flat, ['10.1.2.3:443', 'fd00::1:443', 'vc1.example.com:8443']);
  assert.deepEqual(disp.workerTlsScope('vc-9'), []);
  void wA;
});

test('S-L2 · P-D3 · P-D2 — 작업자 결과를 정제한다 · 파생 알람의 발생 시각은 포탈이 이어 간다 · 넘긴 뒤 포탈의 증분 세션을 닫는다', async () => {
  const soap = await import('../src/vcenter/soapClient.js');
  // S-L2: 객체가 아닌 원소 · 다른 vCenter 의 원소는 버리고 vcenter.id 는 맡긴 id
  const dirty = { vcenter: { id: 'evil', name: 'x', status: 'ok' }, hosts: [null, 'x', [1], { id: 'h1', vcenterId: 'a' }, { id: 'h2', vcenterId: 'other' }, { id: 'h3' }], vms: [{ id: 'v1', vcenterId: 'a' }, undefined], datastores: [], networks: [], alarms: [] };
  const clean = disp.sanitizeWorkerData(dirty, 'a');
  assert.equal(clean.vcenter.id, 'a');
  assert.deepEqual(clean.hosts.map((h) => h.id), ['h1', 'h3']);
  assert.deepEqual(clean.vms.map((v) => v.id), ['v1']);
  assert.equal(dirty.vcenter.id, 'evil', '받은 것을 고치지 않는다');
  // 배분을 거쳐도 같다 + P-D3 + P-D2
  let now = 10_000_000;
  const closed = [];
  const mk = (time) => [{ id: 'a:host-1:disconnected', vcenterId: 'a', timeBasis: 'first-seen', time: new Date(time).toISOString() }, { id: 'a:alarm-7', vcenterId: 'a', time: new Date(time).toISOString() }];
  // 포탈이 직접 수집하던 때의 발생 시각(사흘 전)
  const T0 = now - 3 * 86_400_000;
  soap.stampAlarmFirstSeen('a', [{ id: 'a:host-1:disconnected' }], T0);
  let alarmsNext = mk(now);
  const sup = fakeSup(async (n, a) => ({ data: { ...dirty, vcenter: { id: 'evil' }, alarms: alarmsNext }, side: {} }));
  setupDisp(sup, { now: () => now, waitUpdates: () => true, closeSession: async (id) => { closed.push(id); return true; } });
  await disp.syncVcenterWorkers([VC('a')]);
  const d1 = await disp.collectVcenter(VC('a'));
  assert.equal(d1.vcenter.id, 'a'); assert.deepEqual(d1.hosts.map((h) => h.id), ['h1', 'h3']);
  assert.equal(d1.alarms[0].time, new Date(T0).toISOString(), '작업자로 넘겨도 파생 알람의 발생 시각은 포탈이 본 그 시각');
  assert.equal(d1.alarms[1].time, new Date(now).toISOString(), 'vCenter 가 준 알람의 시각은 건드리지 않는다');
  // 작업자가 다시 떠서 '방금 발생' 으로 보내도 같다
  now += 60_000; alarmsNext = mk(now);
  const d2 = await disp.collectVcenter(VC('a'));
  assert.equal(d2.alarms[0].time, new Date(T0).toISOString());
  // 새 파생 알람은 작업자가 본 시각(미래로는 가지 않는다)
  now += 60_000; alarmsNext = [{ id: 'a:ds-9:high-usage', vcenterId: 'a', timeBasis: 'first-seen', time: new Date(now + 999_999).toISOString() }];
  const d3 = await disp.collectVcenter(VC('a'));
  assert.equal(d3.alarms[0].time, new Date(now).toISOString());
  // 해소됐다 다시 생기면 새 발생
  now += 60_000; alarmsNext = mk(now);
  const d4 = await disp.collectVcenter(VC('a'));
  assert.equal(d4.alarms[0].time, new Date(now).toISOString());
  await sleep(10);
  assert.deepEqual(closed, ['a'], '처음 넘긴 순간 한 번만 닫는다');
  // 증분 수집을 쓰지 않으면 닫을 것이 없다
  closed.length = 0;
  setupDisp(sup, { waitUpdates: () => false, closeSession: async (id) => { closed.push(id); } });
  await disp.syncVcenterWorkers([VC('a')]); await disp.collectVcenter(VC('a')); await sleep(10);
  assert.deepEqual(closed, []);
});

test('P-D1 · S-I6 — 작업자 장애는 유예 안에서 vCenter 실패가 아니다(넘기면 실패) · 목 데이터 모드에서 작업자를 내린다', async () => {
  let now = 50_000_000;
  let mode = 'ok';
  const gone = () => Object.assign(new Error('수집 작업자 vc-1: 일을 끝내기 전에 끝났습니다'), { name: 'WorkerGoneError', code: 'WORKER_GONE' });
  const sup = fakeSup(async (n, a) => {
    if (mode === 'gone') throw gone();
    if (mode === 'notready') throw Object.assign(new Error('준비되지 않았습니다'), { code: 'WORKER_UNAVAILABLE', state: 'not-ready' });
    if (mode === 'vcfail') throw Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' });
    return { data: DATA(a.vc.id), side: {} };
  });
  let directs = 0;
  setupDisp(sup, { now: () => now, faultGraceMs: 300_000, direct: async (vc) => { directs += 1; return DATA(vc.id); } });
  await disp.syncVcenterWorkers([VC('a')]);
  await disp.collectVcenter(VC('a'));   // 확인됨
  mode = 'gone';
  const e1 = await disp.collectVcenter(VC('a')).catch((e) => e);
  assert.equal(disp.isWorkerFaultWithinGrace(e1), true, '작업자 장애 — 유예 안');
  now += 200_000; mode = 'notready';
  const e2 = await disp.collectVcenter(VC('a')).catch((e) => e);
  assert.equal(disp.isWorkerFaultWithinGrace(e2), true, '다른 꼴의 작업자 장애가 이어져도 처음 난 때부터 센다');
  now += 150_000; mode = 'gone';
  const e3 = await disp.collectVcenter(VC('a')).catch((e) => e);
  assert.equal(disp.isWorkerFaultWithinGrace(e3), false, '유예를 넘기면 실패로 올린다(값이 낡았다는 것을 끝없이 숨기지 않는다)');
  assert.equal(directs, 0, '작업자 장애에 포탈이 대신 수집하지 않는다(끝난 것이 확정이 아니다)');
  // 한 번 성공하면 처음부터
  mode = 'ok'; await disp.collectVcenter(VC('a'));
  mode = 'gone';
  assert.equal(disp.isWorkerFaultWithinGrace(await disp.collectVcenter(VC('a')).catch((e) => e)), true);
  // vCenter 의 오류는 작업자 장애가 아니다
  mode = 'vcfail';
  const e5 = await disp.collectVcenter(VC('a')).catch((e) => e);
  assert.equal(disp.isWorkerFaultWithinGrace(e5), false);
  assert.equal(disp.isWorkerFaultWithinGrace(gone()), false, '배분을 거치지 않은 오류(표지 없음)는 유예가 아니다');
  assert.ok(disp.WORKER_FAULT_GRACE_MS >= 2 * 60_000 && disp.WORKER_FAULT_GRACE_MS <= 15 * 60_000);
  // store: 유예 안의 작업자 장애는 캐시를 건드리지 않는다(연결 실패로 적지 않는다) — 분기 순서를 소스로 고정
  const st = src('store.js');
  assert.match(st, /\} else if \(isWorkerFaultWithinGrace\(r\.reason\)\) \{\s*console\.warn\(/, '실패 분기보다 먼저 본다');
  const iGrace = st.indexOf('isWorkerFaultWithinGrace(r.reason)'); const iFail = st.indexOf('this.vcCache.set(vc.id, { ok: false');
  assert.ok(iGrace > 0 && iFail > iGrace && !st.slice(iGrace, st.indexOf('} else {', iGrace)).includes('vcCache.set'), '유예 분기는 캐시를 쓰지 않는다');
  // S-I6: 목 데이터 모드 — 작업자를 내린다(끝난 것을 확인) · 떠 있는 것이 없으면 하는 일이 없다
  assert.equal(await disp.stopVcenterWorkers('목 데이터 모드'), true);
  assert.ok(sup.stopped.length >= 1);
  assert.equal(disp.vcenterWorkerStatus().enabled, false);
  assert.equal(await disp.stopVcenterWorkers('x'), false);
  assert.match(st, /if \(dataSource === 'mock'\) \{\s*await stopVcenterWorkers\(/);
});

test('P-M1 · P-M3 · P-M5 — 한 vCenter 의 상태 조회가 작업자 줄을 본다 · GPU 강제 표지는 참조 수 · 읽지 못한 종류가 포탈의 정상 값을 지우지 않는다', async () => {
  const vmcfg = await import('../src/vmcfg/cache.js');
  side._resetWorkerRows();
  assert.equal(vmcfg.statusViewOf('vc-w'), null);
  side.putWorkerRows('vc-w', { vmcfg: { vcenterId: 'vc-w', vms: 10, os: 7, at: 123, error: null } }, 'vc-1');
  assert.deepEqual({ os: vmcfg.statusViewOf('vc-w').os, at: vmcfg.statusViewOf('vc-w').at, worker: vmcfg.statusViewOf('vc-w').worker }, { os: 7, at: 123, worker: 'vc-1' }, '작업자가 수집한 vCenter 의 줄');
  assert.equal(vmcfg.statusOf('vc-w'), null, '수집 로직이 읽는 statusOf 는 자기 상태만');
  vmcfg.setStatus('vc-w', { at: 999 });
  assert.equal(vmcfg.statusViewOf('vc-w').at, 999, '포탈이 직접 수집하면 자기 줄이 이긴다');
  vmcfg.dropVmCfg?.('vc-w'); side._resetWorkerRows();
  assert.match(src('routes/admin/opsSettings.js'), /import \{ statusViewOf as vmCfgStatusOf \} from '\.\.\/\.\.\/vmcfg\/cache\.js'/);
  // P-M3
  const soap = await import('../src/vcenter/soapClient.js');
  while (soap.gpuUtilForced()) soap.clearGpuUtilForce();
  soap.forceGpuUtilCollect(); soap.forceGpuUtilCollect();
  soap.clearGpuUtilForce();
  assert.equal(soap.gpuUtilForced(), true, '빨리 끝난 수집의 끄기가 아직 도는 수집의 강제를 끄지 않는다');
  soap.clearGpuUtilForce();
  assert.equal(soap.gpuUtilForced(), false);
  soap.clearGpuUtilForce();
  assert.equal(soap.gpuUtilForced(), false, '켠 것보다 더 꺼도 음수가 되지 않는다');
  soap.forceGpuUtilCollect(); assert.equal(soap.gpuUtilForced(), true); soap.clearGpuUtilForce();
  // P-M5
  const vi = await import('../src/vcinfo/collect.js');
  vi._resetVcInfo();
  assert.equal(vi.putLocalFromWorker('vc-i', { perms: { at: 1_000, items: [{ p: 1 }, { p: 2 }], error: null }, alarms: { at: 1_000, items: [{ a: 1 }], error: null } }), true);
  // 작업자가 다시 뜬 뒤 첫 조회가 실패했다 — 한 번도 읽지 못한 종류(at 없음)
  vi.putLocalFromWorker('vc-i', { perms: { at: null, items: [], error: 'timeout', retryAt: 5_000 }, alarms: { at: 2_000, items: [], error: null } });
  const cur = vi.getVcInfo('vc-i');
  assert.deepEqual({ at: cur.perms.at, n: cur.perms.items.length, error: cur.perms.error, retryAt: cur.perms.retryAt }, { at: 1_000, n: 2, error: 'timeout', retryAt: 5_000 }, '직전 값을 지키고 오류만 합친다(값이 오래됐다는 것은 at 이 말한다)');
  assert.deepEqual({ at: cur.alarms.at, n: cur.alarms.items.length }, { at: 2_000, n: 0 }, '읽은 종류는 받은 것으로 바꾼다(0건도 값이다)');
  // 포탈에도 값이 없던 종류는 받은 그대로
  vi.putLocalFromWorker('vc-i', { tasks: { at: null, items: [], error: 'x' } });
  assert.deepEqual({ at: vi.getVcInfo('vc-i').tasks.at, error: vi.getVcInfo('vc-i').tasks.error }, { at: null, error: 'x' });
  vi._resetVcInfo();
});

test('P-D2 · C5 — 끝날 때의 정리는 시한 안에서만 · 판정을 기다리는 동안 닫힌 소켓은 넘기지 않는다(소스)', async () => {
  let ran = 0;
  wm.onWorkerLeave(() => { ran += 1; });
  wm.onWorkerLeave(() => { throw new Error('정리 실패'); });
  wm.onWorkerLeave(() => new Promise((r) => setTimeout(r, 50)));
  assert.equal(await wm.runWorkerLeaveHooks(500), 3);
  assert.equal(ran, 1);
  assert.equal(await wm.runWorkerLeaveHooks(500), 0, '한 번만 부른다');
  wm.onWorkerLeave(() => new Promise(() => {}));   // 끝나지 않는 정리
  const t0 = Date.now();
  await wm.runWorkerLeaveHooks(80);
  assert.ok(Date.now() - t0 < 600, '끝내기를 붙잡지 않는다');
  assert.match(src('collectWorker/tasks/vcenterCollect.js'), /onWorkerLeave\(\(\) => closeAllUpdateSessions\(\)\)/);
  assert.match(src('collectWorker/child.js'), /Promise\.all\(\[min, runWorkerLeaveHooks\(\d+\)\]\)\.then\(exit, exit\);\s*setTimeout\(exit, 1_200\)\.unref\(\);/);
  // 증분 세션 하나 닫기: 쓰는 중이면 두고, 없으면 false
  const us = await import('../src/vcenter/updateSession.js');
  assert.equal(await us.closeUpdateSession('none'), false);
  assert.match(src('vcenter/updateSession.js'), /export async function closeUpdateSession\(vcId\) \{\s*const st = sessions\.get\(vcId\);\s*if \(!st \|\| st\.busy\) return false;/);
  // C5
  assert.match(src('security/tlsTrust.js'), /if \(socket\.destroyed\) \{\s*sessions\.delete\(key\);\s*return callback\(Object\.assign\(new Error\([^)]*\), \{ code: 'ECONNRESET' \}\)\);\s*\}\s*verdict = v;/);
});

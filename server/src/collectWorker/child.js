/**
 * collectWorker/child.js — 수집 작업자 프로세스의 시작점(포탈이 fork 로 띄운다 — 사람이 직접 실행하지 않는다).
 *
 * 하는 일: 통로로 받은 일을 실행하고 결과를 돌려준다. 그뿐이다 — 포트를 열지 않고, 디스크에 쓰지 않고, 화면 · 라우트 · DB 를 싣지 않는다.
 * 끝나는 때: 통로가 끊기면(부모가 사라짐 — 고아 작업자가 수집을 계속하지 않게) · shutdown 을 받으면 · 잡지 못한 오류가 나면(포탈이 다시 띄운다).
 */
import { performance } from 'node:perf_hooks';
import { enterCollectWorker, deliverWorkerAnswer, failWorkerAsks, runWorkerLeaveHooks } from '../util/workerMode.js';
import util from 'node:util';
import { PROTOCOL_V, serializeError, isParentMessage, checkResult, RESULT_MAX_CHARS } from './protocol.js';
import { envPositive } from '../util/envNumber.js';
import { resolveTask, taskNames } from './tasks.js';

// 수집 작업자 표지를 가장 먼저 켠다 — 일(수집 모듈)은 그 뒤에야 실린다(tasks.js 가 처음 맡을 때 import). 이 표지가 쓰기 진입점의 거절과
//   인증서 판정의 '포탈에 묻기' 를 켠다(util/workerMode.js).
enterCollectWorker();

const NAME = String(process.env.COLLECT_WORKER_NAME || 'worker').slice(0, 32);
// 결과 하나의 상한(MB — 기본 128). 넘으면 그 일은 오류다(포탈이 받기 전에 여기서 본다).
const RESULT_MAX = Math.min(RESULT_MAX_CHARS, Math.max(1, envPositive(process.env.COLLECT_WORKER_RESULT_MAX_MB, RESULT_MAX_CHARS / 1048576, { max: 1024 })) * 1048576);

/*
 * 콘솔 줄에 수준 · 경계를 붙인다(포탈의 감독이 읽어 로그 버퍼에 **같은 수준 · 한 항목으로** 넣는다 — supervisor.js pipeLog).
 * 붙이지 않으면: console.warn 과 console.error 가 같은 stderr 로 가서 포탈이 수준을 가르지 못하고(재점검 동등성 N1 — 경고 57줄이 전부 '오류' 가 됐다),
 * 여러 줄짜리 한 번의 출력(스택 · 장비가 준 글)이 줄마다 별개 항목이 된다. 틀: \x1e + 수준(i · w · e) + \x1f + 본문 + \x1d + 줄바꿈.
 * 본문에서는 세 표지 글자를 뺀다(장비가 준 글에 들어 있어도 틀이 깨지지 않게). 가로채지 않은 출력(Node 자체의 치명 오류 등)은 표지 없이 간다 — 감독이 줄 단위로 받는다.
 */
const FRAME = /[\x1d\x1e\x1f]/g;
for (const [method, lvl, out] of [['log', 'i', process.stdout], ['info', 'i', process.stdout], ['debug', 'i', process.stdout], ['warn', 'w', process.stderr], ['error', 'e', process.stderr]]) {
  console[method] = (...args) => { try { out.write(`\x1e${lvl}\x1f${util.format(...args).replace(FRAME, ' ')}\x1d\n`); } catch { /* 닫힌 출력 */ } };
}
const running = new Map();   // id → AbortController
let leaving = false;

/** 통로로 보낸다. 통로가 없으면 false(끝낸다) · 보낼 수 없는 값이면 던진다(부른 쪽이 정한다 — 조용히 삼키지 않는다: 점검 C2). */
function send(msg) {
  if (!process.connected) return false;
  process.send(msg, (e) => { if (e && !leaving) leave(0); });   // 보내는 도중 통로가 닫혔다 — 부모가 사라진 것
  return true;
}
function leave(code) {
  if (leaving) return;
  leaving = true;
  failWorkerAsks('작업자 종료');
  for (const ac of running.values()) { try { ac.abort(new Error('작업자 종료')); } catch { /* */ } }
  // 진행 중인 요청이 abort 를 처리할 틈을 주고, 등록된 정리(vCenter 증분 세션 로그아웃 — P-D2)를 **시한 안에서** 한 뒤 끝낸다(붙잡지 않는다 — 포탈은 1.5초 뒤 SIGKILL 한다).
  const exit = () => process.exit(code);
  const min = new Promise((r) => { setTimeout(r, 50).unref(); });
  Promise.all([min, runWorkerLeaveHooks(800)]).then(exit, exit);
  setTimeout(exit, 1_200).unref();   // 정리가 걸려도 끝난다
}

async function run(m) {
  const ac = new AbortController();
  running.set(m.id, ac);
  let msg;
  try {
    const fn = await resolveTask(m.task);
    if (!fn) throw Object.assign(new Error(`작업자가 모르는 일입니다: ${m.task}`), { code: 'WORKER_UNKNOWN_TASK' });
    // 일 이름을 푸는 동안(위 await) 중단이 먼저 왔으면 일을 시작하지 않는다(2026-12-19). 작업자가 바빠 '일' 과 '중단' 이 한 번에 읽히면
    //   중단이 이 await 사이에 처리된다. 'abort' 이벤트는 한 번만 나므로, 끊긴 신호를 받은 일이 listener 만 달면 영영 듣지 못하고 끝까지 돈다 —
    //   포탈은 그 일을 이미 버렸고(시한 · 중단) 직접 수집으로 갔을 수 있어 같은 대상을 둘이 수집한다. 지금의 vCenter 수집은 신호를 fetch 에 넘겨
    //   곧바로 실패하지만, 일마다 그것을 기억하게 두지 않는다(SSH 처럼 신호를 받지 않는 접속을 옮길 때의 함정). 회귀 collectWorkerSupervisor '시작하기 전에'.
    //   이 가드는 **시작 전** 틈만 닫는다 — 시작한 뒤에 온 중단은 일이 들어야 한다(신호를 받지 않는 접속은 abort 에 세션을 닫고, listener 를 달기 전에 signal.aborted 부터 볼 것).
    if (ac.signal.aborted) throw ac.signal.reason instanceof Error ? ac.signal.reason : Object.assign(new Error('중단됨'), { name: 'AbortError' });
    const value = await fn(m.args, { signal: ac.signal, worker: NAME });
    // 통로는 JSON 이다 — 옮기면 조용히 달라지는 값(Map · Date · typed array …)과 너무 큰 결과는 여기서 던진다 → 아래 오류 결과(조용히 사라지거나 바뀌지 않는다).
    checkResult(value, { max: RESULT_MAX });
    msg = { t: 'result', id: m.id, ok: true, value };
  } catch (e) {
    msg = { t: 'result', id: m.id, ok: false, error: serializeError(e) };
  } finally {
    running.delete(m.id);
    // 일이 끝났다(성공 · 실패) — 그 일이 열어 둔 요청이 남아 있으면 끊는다(점검 C3: 여러 요청을 한꺼번에 기다리다 하나가 실패하면 나머지는 열린 채 남았고,
    //   포탈이 그 vCenter 를 직접 수집하는 동안 작업자의 요청이 같이 돌았다). 결과를 보내기 **전에** 끊는다.
    try { ac.abort(Object.assign(new Error('일이 끝났습니다'), { name: 'AbortError' })); } catch { /* */ }
  }
  // 끝나는 중에는 결과를 보내지 않는다(점검 C4): 끝내느라 끊은 일의 '작업자 종료' 오류가 일의 결과로 가면 포탈이 그 vCenter 를 곧바로 직접 수집해 겹친다.
  //   보내지 않으면 포탈은 이 프로세스가 **끝난 것을 본 뒤에** 그 일을 '작업자가 끝남' 으로 처리한다.
  if (leaving) return;
  try { if (!send(msg)) leave(0); } catch (e) {
    try { if (!send({ t: 'result', id: m.id, ok: false, error: serializeError(Object.assign(new Error(`결과를 통로로 보내지 못했습니다: ${String(e?.message || e).slice(0, 200)}`), { code: 'WORKER_BAD_RESULT' })) })) leave(0); } catch { leave(1); }
  }
}

if (typeof process.send !== 'function') {
  console.error('[collect-worker] 통로(IPC)가 없습니다 — 포탈이 띄우는 프로세스입니다(직접 실행하지 않습니다)');
  process.exit(2);
} else {
  process.on('disconnect', () => leave(0));
  process.on('uncaughtException', (e) => { console.error(`[collect-worker ${NAME}] 잡지 못한 오류로 끝냅니다: ${String(e?.stack || e).slice(0, 2_000)}`); process.exit(1); });
  process.on('unhandledRejection', (e) => { console.error(`[collect-worker ${NAME}] 처리하지 않은 거부로 끝냅니다: ${String(e?.stack || e).slice(0, 2_000)}`); process.exit(1); });
  // SIGTERM 은 포탈이 보낸다(끝내기). SIGINT 는 터미널의 Ctrl-C 가 프로세스 묶음 전체에 가는 것 — 포탈이 정리하므로 여기서는 조용히 끝낸다.
  process.on('SIGTERM', () => leave(0));
  process.on('SIGINT', () => leave(0));
  process.on('message', (m) => {
    if (leaving || !isParentMessage(m)) return;
    if (m.t === 'run') { run(m); return; }
    if (m.t === 'answer') { deliverWorkerAnswer(m); return; }
    if (m.t === 'cancel') { const ac = running.get(m.id); if (ac) { try { ac.abort(Object.assign(new Error('중단됨'), { name: 'AbortError' })); } catch { /* */ } } return; }
    if (m.t === 'ping') {
      const mem = process.memoryUsage();
      send({ t: 'pong', id: m.id, rss: mem.rss, heapUsed: mem.heapUsed, cpu: process.cpuUsage(), elu: performance.eventLoopUtilization().utilization, running: running.size, uptimeS: Math.round(process.uptime()) });
      return;
    }
    if (m.t === 'shutdown') leave(0);
  });
  send({ t: 'ready', v: PROTOCOL_V, pid: process.pid, name: NAME, tasks: taskNames() });
}

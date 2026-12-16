/**
 * collectWorker/child.js — 수집 작업자 프로세스의 시작점(포탈이 fork 로 띄운다 — 사람이 직접 실행하지 않는다).
 *
 * 하는 일: 통로로 받은 일을 실행하고 결과를 돌려준다. 그뿐이다 — 포트를 열지 않고, 디스크에 쓰지 않고, 화면 · 라우트 · DB 를 싣지 않는다.
 * 끝나는 때: 통로가 끊기면(부모가 사라짐 — 고아 작업자가 수집을 계속하지 않게) · shutdown 을 받으면 · 잡지 못한 오류가 나면(포탈이 다시 띄운다).
 */
import { performance } from 'node:perf_hooks';
import { enterCollectWorker, deliverWorkerAnswer, failWorkerAsks } from '../util/workerMode.js';
import { PROTOCOL_V, serializeError, isParentMessage } from './protocol.js';
import { resolveTask, taskNames } from './tasks.js';

// 수집 작업자 표지를 가장 먼저 켠다 — 일(수집 모듈)은 그 뒤에야 실린다(tasks.js 가 처음 맡을 때 import). 이 표지가 쓰기 진입점의 거절과
//   인증서 판정의 '포탈에 묻기' 를 켠다(util/workerMode.js).
enterCollectWorker();

const NAME = String(process.env.COLLECT_WORKER_NAME || 'worker').slice(0, 32);
const running = new Map();   // id → AbortController
let leaving = false;

function send(msg) {
  if (!process.connected) return false;
  try { process.send(msg); return true; } catch { return false; }
}
function leave(code) {
  if (leaving) return;
  leaving = true;
  failWorkerAsks('작업자 종료');
  for (const ac of running.values()) { try { ac.abort(new Error('작업자 종료')); } catch { /* */ } }
  // 진행 중인 요청이 abort 를 처리할 틈을 한 번 준 뒤 끝낸다(붙잡고 기다리지 않는다 — 포탈이 이미 결과를 버렸다).
  setTimeout(() => process.exit(code), 50).unref();
}

async function run(m) {
  const ac = new AbortController();
  running.set(m.id, ac);
  try {
    const fn = await resolveTask(m.task);
    if (!fn) throw Object.assign(new Error(`작업자가 모르는 일입니다: ${m.task}`), { code: 'WORKER_UNKNOWN_TASK' });
    const value = await fn(m.args, { signal: ac.signal, worker: NAME });
    if (!send({ t: 'result', id: m.id, ok: true, value })) leave(0);
  } catch (e) {
    // 결과를 직렬화하지 못한 경우(함수 등)도 여기로 온다 — 그 사실을 오류로 돌려준다(조용히 사라지지 않게).
    if (!send({ t: 'result', id: m.id, ok: false, error: serializeError(e) })) leave(0);
  } finally {
    running.delete(m.id);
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

/**
 * collectWorker/supervisor.js — 수집 작업자 프로세스의 감독(포탈 안 — 설계 docs/design/multi-process §4-2 · 2026-12-16 사용자 결정 '포탈이 직접 띄우고 감시').
 *
 * 포탈이 `fork` 로 작업자를 띄우고 통로(IPC)로 일을 맡긴다. 이 모듈이 지키는 것(되돌리지 말 것):
 *  - **작업자가 죽어도 포탈은 산다.** 맡긴 일은 `WorkerGoneError` 로 실패하고(그 대상의 값은 '오래됨' 으로 남는다) 작업자는 다시 뜬다
 *    (2초부터 두 배 · 최대 60초 · 5분 넘게 돌았으면 처음부터 — ossec/supervisor.js 와 같은 관례).
 *  - **계속 죽으면 멈춘다(안전 복귀).** HALT_WINDOW_MS 안에 HALT_AFTER 번 끝나면 다시 띄우지 않고 'halted' — 일을 맡기려는 쪽은
 *    `WorkerUnavailableError` 를 받고 포탈 안 수집으로 되돌아간다. 사람이 `resume()`(화면의 '다시 시도')으로만 푼다.
 *  - **걸린 작업자를 끝낸다.** 살아 있는데 응답하지 않으면(메인 스레드가 붙잡힘) PING_MS 마다 묻고 PING_MISSES 번 연속 무응답에 SIGKILL.
 *    끝날 때만 다시 띄우면 걸린 작업자는 영원히 남는다.
 *  - **포탈이 pid 를 쥔다.** '끝났다' 는 exit/close 로 확정한다(추정하지 않는다) — 같은 대상을 둘이 수집하지 않게 하는 근거.
 *  - **작업자에 비밀을 물려주지 않는다.** 환경에서 비밀 꼴(토큰 · 비밀번호 · 세션 서명 키 · 봉인 키)을 뺀다 — 수집에 필요한 자격증명은 일의 인자로만 간다.
 *  - 포탈이 끝나면 작업자도 끝난다(shutdown — SIGTERM → 기다림 → SIGKILL). 통로가 끊기면 작업자가 스스로 끝난다(child.js).
 *
 * 이 파일은 '틀' 이다 — 무엇을 작업자에 맡길지(vCenter 수집 등)는 부르는 쪽이 정한다. 설정 · 배정 · 화면은 다음 조각.
 */
import { fork as nodeFork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PROTOCOL_V, isChildMessage, reviveError, serializeError, WorkerUnavailableError, WorkerGoneError } from './protocol.js';
import { envPositive } from '../util/envNumber.js';

export const CHILD_PATH = fileURLToPath(new URL('./child.js', import.meta.url));
const BACKOFF_MIN_MS = 2_000;
const BACKOFF_MAX_MS = 60_000;
const STABLE_MS = 5 * 60_000;
export const HALT_AFTER = 5;                 // 이만큼 연달아(창 안에) 끝나면 멈춘다
export const HALT_WINDOW_MS = 10 * 60_000;
const READY_TIMEOUT_MS = 15_000;             // 띄운 뒤 'ready' 를 이만큼 기다린다(넘으면 끝내고 다시)
const PING_MS = 10_000;
const PING_MISSES = 3;
const STOP_KILL_MS = 1_500;                  // 끝낼 때 SIGTERM 뒤 SIGKILL 까지
// 작업자 하나가 보내는 물음 · 알림의 상한(창마다). 정상 양은 TLS 연결 수 정도다(주기당 수십) — 넘는 것은 결함이므로 버리고(물음은 거절 = 닫힘) 센다.
export const TALK_WINDOW_MS = 10_000;
export const TALK_MAX = 5_000;
// 작업자 한 개의 힙 상한(MB). 넘으면 그 작업자만 끝나고 다시 뜬다(포탈은 영향 없음).
export const WORKER_HEAP_MB = Math.min(8_192, Math.max(256, envPositive(process.env.COLLECT_WORKER_HEAP_MB, 1_024, { max: 8_192 })));

/** 환경에서 빼는 이름(비밀 꼴). 값이 아니라 이름으로 가린다 — 목록에 없는 새 비밀도 꼴이 같으면 빠진다. */
const SECRET_NAME = /(^|_)(SECRET|SECRETS|TOKEN|TOKENS|PASSWORD|PASSWD|PASS|PASSPHRASE|CREDENTIAL|CREDENTIALS)(_|$)|(^|_)KEY$|^SECRETS_KEY$/i;
/**
 * 작업자에 넘길 환경. 수집 설정(시한 · 동시 수 · TLS 신뢰 · 프록시 등)은 포탈과 같아야 결과가 같으므로 물려주되, **비밀 꼴 이름은 뺀다**
 * (AUTH_SECRET · *_TOKEN · *_PASSWORD · SECRETS_KEY · *_KEY — 파일 경로를 가리키는 *_KEY_FILE 은 남는다). 진단 포트를 여는 NODE_OPTIONS 도 넘기지 않는다.
 */
export function childEnv(env = process.env, { name = 'worker', testTasks = false } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== 'string' || SECRET_NAME.test(k) || k === 'NODE_OPTIONS' || k === 'NODE_CHANNEL_FD' || k === 'NODE_CHANNEL_SERIALIZATION_MODE') continue;
    out[k] = v;
  }
  out.COLLECT_WORKER = '1';                  // 이 프로세스가 수집 작업자라는 표지(쓰기 금지 판정 · 로그)
  out.COLLECT_WORKER_NAME = String(name).slice(0, 32);
  if (testTasks) out.COLLECT_WORKER_TEST_TASKS = '1'; else delete out.COLLECT_WORKER_TEST_TASKS;
  return out;
}
/** 작업자의 node 인자 — 부모의 실험 기능 표지만 물려주고(--experimental-sqlite 등) 진단 포트(--inspect*)는 물려주지 않는다. 힙 상한을 건다. */
export function childExecArgv(parentArgv = process.execArgv, heapMb = WORKER_HEAP_MB, allowed = process.allowedNodeEnvironmentFlags) {
  const keep = parentArgv.filter((a) => /^--(experimental-|no-warnings|disable-warning)/.test(a) && !/^--experimental-permission\b/.test(a));
  return [...keep, ...permissionArgv(allowed), `--max-old-space-size=${heapMb}`];
}
/**
 * 작업자의 **프로세스 수준 쓰기 금지**(Node 권한 모델). 읽기는 전부 허용(코드 · 설정 · CA 묶음), 쓰기 허용은 주지 않는다 — 작업자 안의 어떤 코드가
 * fs 로 쓰려 해도(직접 `fs.writeFileSync` · append · mkdir · rename · unlink) `ERR_ACCESS_DENIED` 다. 자식 프로세스 실행도 막힌다(허용하지 않음).
 * 스레드는 허용한다(`--allow-worker` — SOAP 해석 풀 util/soapParsePool.js 가 쓴다 · 스레드도 같은 금지를 물려받는다).
 * 실측(Node 22.23.5): 네트워크는 그대로 · `node:sqlite` 는 **막지 않는다** — 그래서 안쪽 방어선(util/workerMode.js refuseWorkerWrite · util/sqliteOpen.js)이 따로 있다.
 * 표지가 없는 Node(22.13 미만은 `--experimental-permission`, 그것도 없으면 없음)에서는 있는 것만 쓴다 — 모르는 표지를 주면 작업자가 뜨지 못한다.
 */
export function permissionArgv(allowed = process.allowedNodeEnvironmentFlags) {
  const has = (f) => { try { return allowed.has(f); } catch { return false; } };
  const flag = has('--permission') ? '--permission' : has('--experimental-permission') ? '--experimental-permission' : null;
  if (!flag || !has('--allow-fs-read') || !has('--allow-worker')) return [];
  return [flag, '--allow-fs-read=*', '--allow-worker'];
}
export function nextBackoff(prev) { return Math.min(BACKOFF_MAX_MS, Math.max(BACKOFF_MIN_MS, prev ? prev * 2 : BACKOFF_MIN_MS)); }

const REAL_DEPS = () => ({
  fork: nodeFork, now: () => Date.now(), setTimeout, clearTimeout, setInterval, clearInterval, log: console, env: process.env, execArgv: process.execArgv,
  childPath: CHILD_PATH, readyTimeoutMs: READY_TIMEOUT_MS, pingMs: PING_MS, pingMisses: PING_MISSES, stopKillMs: STOP_KILL_MS,
  backoffMinMs: BACKOFF_MIN_MS, haltAfter: HALT_AFTER, haltWindowMs: HALT_WINDOW_MS, stableMs: STABLE_MS, testTasks: false,
  // 작업자의 물음 · 알림을 처리하는 곳(포탈 쪽 등록부). 처음 올 때 싣는다 — 이 '틀' 이 판정 모듈(장비 신뢰 · 감사 로그)을 미리 끌어오지 않게.
  onAsk: async (kind, payload, ctx) => (await notesModule()).answerWorkerAsk(kind, payload, ctx),
  onNote: async (kind, payload, ctx) => (await notesModule()).handleWorkerNote(kind, payload, ctx),
  talkWindowMs: TALK_WINDOW_MS, talkMax: TALK_MAX,
});
let _notesModule = null;
const notesModule = () => (_notesModule ||= import('./notes.js'));

/**
 * 감독 하나를 만든다(포탈에는 하나 — 아래 `supervisor`). 시험은 deps 로 시계 · 간격 · fork 를 바꾼다.
 * 작업자 상태: starting(띄우는 중) → ready(일 받음) → backoff(끝남 — 다시 띄우기 대기) → halted(계속 죽어 멈춤) · stopped(내가 끔).
 */
export function createSupervisor(over = {}) {
  const deps = { ...REAL_DEPS(), ...over };
  const workers = new Map();   // name → w
  let seq = 0;
  let shuttingDown = false;

  const mk = (name) => ({
    name, state: 'stopped', want: false, child: null, pid: null, starts: 0, restarts: 0, exits: [], lastExit: null, lastStartAt: null, readyAt: null,
    backoff: 0, timer: null, readyTimer: null, pingTimer: null, pingId: 0, misses: 0, lastPongAt: null, stats: null, prevCpu: null, cpuPct: null,
    inflight: new Map(), waiters: [], haltedAt: null, haltReason: '', tasks: [],
    asks: 0, notes: 0, talkDropped: 0, talkAt: 0, talkN: 0, talkWarned: false, noteTail: Promise.resolve(),
  });
  const clearT = (w, k) => { if (w[k]) { (k === 'pingTimer' ? deps.clearInterval : deps.clearTimeout)(w[k]); w[k] = null; } };
  const unref = (t) => { t?.unref?.(); return t; };

  function failInflight(w, mkErr) {
    for (const [, p] of w.inflight) { p.cleanup(); p.reject(mkErr()); }
    w.inflight.clear();
  }
  function flushWaiters(w, err) {
    const list = w.waiters; w.waiters = [];
    for (const x of list) { deps.clearTimeout(x.timer); if (err) x.reject(err); else x.resolve(); }
  }

  function spawn(w) {
    if (shuttingDown || !w.want || w.child) return;
    clearT(w, 'timer');
    let child;
    try {
      child = deps.fork(deps.childPath, [], {
        env: childEnv(deps.env, { name: w.name, testTasks: deps.testTasks }), execArgv: childExecArgv(deps.execArgv),
        serialization: 'advanced', stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true,
      });
    } catch (e) {
      onEnd(w, null, null, null, String(e?.message || e).slice(0, 200));
      return;
    }
    w.child = child; w.pid = child.pid ?? null; w.state = 'starting'; w.starts += 1; w.lastStartAt = deps.now(); w.readyAt = null;
    w.misses = 0; w.stats = null; w.prevCpu = null; w.cpuPct = null; w.lastPongAt = null;
    // 끝남은 한 번만 처리한다 — 실행 자체가 실패하면(ENOENT · EAGAIN) 'exit' 없이 'error' · 'close' 만 온다.
    let ended = false;
    const end = (code, signal, error) => { if (ended) return; ended = true; onEnd(w, child, code, signal, error); };
    child.once('error', (e) => { if (child.pid == null) end(null, null, String(e?.message || e).slice(0, 200)); });
    child.once('exit', (code, signal) => end(code, signal));
    child.once('close', (code, signal) => end(code, signal));
    child.on('message', (m) => onMessage(w, child, m));
    w.readyTimer = unref(deps.setTimeout(() => {
      if (w.child !== child || w.state !== 'starting') return;
      deps.log.warn?.(`[collect-worker] ${w.name} 이(가) ${Math.round(deps.readyTimeoutMs / 1000)}초 안에 준비되지 않아 끝내고 다시 띄웁니다`);
      kill(child, 'SIGKILL');
    }, deps.readyTimeoutMs));
  }

  function kill(child, sig) { try { child.kill(sig); } catch { /* 이미 끝남 */ } }

  function onMessage(w, child, m) {
    if (w.child !== child || !isChildMessage(m)) return;
    if (m.t === 'ready') {
      clearT(w, 'readyTimer');
      w.state = 'ready'; w.readyAt = deps.now(); w.tasks = Array.isArray(m.tasks) ? m.tasks.filter((x) => typeof x === 'string').slice(0, 64) : [];
      armPing(w, child);
      flushWaiters(w, null);
      return;
    }
    if (m.t === 'pong') {
      if (m.id !== w.pingId) return;
      w.misses = 0; w.pingAnswered = true; w.lastPongAt = deps.now();
      const cpuUs = (Number(m.cpu?.user) || 0) + (Number(m.cpu?.system) || 0);
      if (w.prevCpu && w.lastPongAt > w.prevCpu.at) w.cpuPct = Math.max(0, Math.round(((cpuUs - w.prevCpu.us) / 1000) / (w.lastPongAt - w.prevCpu.at) * 1000) / 10);
      w.prevCpu = { us: cpuUs, at: w.lastPongAt };
      w.stats = { rss: Number(m.rss) || null, heapUsed: Number(m.heapUsed) || null, elu: typeof m.elu === 'number' ? m.elu : null, running: Number(m.running) || 0, uptimeS: Number(m.uptimeS) || 0 };
      return;
    }
    if (m.t === 'ask' || m.t === 'note') { onTalk(w, child, m); return; }
    // result
    const p = w.inflight.get(m.id);
    if (!p) return;   // 늦게 온 답(이미 시한 · 중단으로 버린 일) — 버린다
    w.inflight.delete(m.id);
    p.cleanup();
    if (m.ok) p.resolve(m.value); else p.reject(reviveError(m.error));
  }

  /**
   * 작업자의 물음(ask — 답을 돌려준다) · 알림(note — 답 없음). 판정 · 기록은 포탈 쪽 등록부(deps.onAsk · onNote)가 한다.
   * 물음에 답하지 못하면(모르는 kind · 처리 오류 · 상한 초과) **거절**로 답한다 — 작업자는 그것을 '닫힘' 으로 다룬다(답 없이 두면 시한까지 붙잡는다).
   * 알림은 온 순서대로 처리한다(같은 대상의 사실이 뒤바뀌지 않게).
   */
  function onTalk(w, child, m) {
    const now = deps.now();
    if (now - w.talkAt >= deps.talkWindowMs || now < w.talkAt) { w.talkAt = now; w.talkN = 0; w.talkWarned = false; }
    w.talkN += 1;
    const over = w.talkN > deps.talkMax;
    if (over) {
      w.talkDropped += 1;
      if (!w.talkWarned) { w.talkWarned = true; deps.log.warn?.(`[collect-worker] ${w.name} 의 물음 · 알림이 ${Math.round(deps.talkWindowMs / 1000)}초에 ${deps.talkMax}건을 넘어 버립니다(물음은 거절로 답합니다)`); }
    }
    const answer = (msg) => { if (w.child !== child) return; try { child.send({ t: 'answer', id: m.id, ...msg }); } catch { /* 끝나는 중 */ } };
    const ctx = { worker: w.name };
    if (m.t === 'ask') {
      w.asks += 1;
      if (over) { answer({ ok: false, error: { name: 'Error', message: '물음이 너무 많아 거절했습니다' } }); return; }
      Promise.resolve().then(() => deps.onAsk(m.kind, m.payload, ctx)).then(
        (value) => answer({ ok: true, value }),
        (e) => answer({ ok: false, error: serializeError(e) }),
      );
      return;
    }
    w.notes += 1;
    if (over) return;
    w.noteTail = w.noteTail.then(() => deps.onNote(m.kind, m.payload, ctx)).catch((e) => {
      deps.log.warn?.(`[collect-worker] ${w.name} 의 알림(${String(m.kind).slice(0, 32)})을 처리하지 못했습니다: ${String(e?.message || e).slice(0, 200)}`);
    });
  }

  function armPing(w, child) {
    clearT(w, 'pingTimer');
    w.pingAnswered = true;
    w.pingTimer = unref(deps.setInterval(() => {
      if (w.child !== child) return;
      if (!w.pingAnswered) {
        w.misses += 1;
        if (w.misses >= deps.pingMisses) {
          deps.log.warn?.(`[collect-worker] ${w.name} (pid ${w.pid}) 이(가) ${w.misses}번 연속 응답하지 않아 끝내고 다시 띄웁니다`);
          clearT(w, 'pingTimer');
          kill(child, 'SIGKILL');
          return;
        }
      }
      w.pingAnswered = false; w.pingId = ++seq;
      try { child.send({ t: 'ping', id: w.pingId }); } catch { /* 끝나는 중 — exit 가 처리한다 */ }
    }, deps.pingMs));
  }

  function onEnd(w, child, code, signal, error) {
    if (child && w.child !== child) return;
    clearT(w, 'readyTimer'); clearT(w, 'pingTimer');
    const now = deps.now();
    const ranMs = w.lastStartAt ? now - w.lastStartAt : 0;
    w.child = null; w.pid = null;
    w.lastExit = { at: now, code: code ?? null, signal: signal ?? null, ...(error ? { error } : {}), ranMs };
    failInflight(w, () => new WorkerGoneError(`수집 작업자 ${w.name} 이(가) 일을 끝내기 전에 끝났습니다${signal ? `(${signal})` : code != null ? `(종료 코드 ${code})` : ''}`, w.name));
    if (shuttingDown || !w.want) { w.state = 'stopped'; flushWaiters(w, new WorkerUnavailableError(`수집 작업자 ${w.name} 이(가) 꺼져 있습니다`, w.name, 'stopped')); return; }
    w.restarts += 1;
    // 오래 돌다 끝난 것은 '계속 죽음' 으로 세지 않는다(처음부터).
    if (ranMs >= deps.stableMs) { w.exits = []; w.backoff = 0; }
    w.exits = [...w.exits.filter((t) => now - t <= deps.haltWindowMs), now];
    if (w.exits.length >= deps.haltAfter) {
      w.state = 'halted'; w.haltedAt = now;
      w.haltReason = `${Math.round(deps.haltWindowMs / 60_000)}분 안에 ${w.exits.length}번 끝났습니다(마지막: ${signal || (code != null ? `종료 코드 ${code}` : error || '알 수 없음')})`;
      deps.log.error?.(`[collect-worker] ${w.name} 을(를) 멈춥니다 — ${w.haltReason}. 이 작업자의 대상은 포탈이 직접 수집합니다(화면에서 다시 시도할 수 있습니다)`);
      flushWaiters(w, new WorkerUnavailableError(`수집 작업자 ${w.name} 이(가) 멈춰 있습니다 — ${w.haltReason}`, w.name, 'halted'));
      return;
    }
    w.backoff = Math.max(deps.backoffMinMs, w.backoff ? Math.min(BACKOFF_MAX_MS, w.backoff * 2) : deps.backoffMinMs);
    w.state = 'backoff';
    deps.log.warn?.(`[collect-worker] ${w.name} 이(가) 끝났습니다(${signal || (code != null ? `종료 코드 ${code}` : error || '알 수 없음')}) — ${Math.round(w.backoff / 100) / 10}초 뒤 다시 띄웁니다`);
    w.timer = unref(deps.setTimeout(() => { w.timer = null; spawn(w); }, w.backoff));
  }

  /** 작업자가 일을 받을 때까지 기다린다(띄우는 중 · 다시 띄우기 대기일 때만 — 멈춤 · 꺼짐은 바로 거절). */
  function whenReady(w, waitMs) {
    if (w.state === 'ready') return Promise.resolve();
    if (w.state === 'halted') return Promise.reject(new WorkerUnavailableError(`수집 작업자 ${w.name} 이(가) 멈춰 있습니다 — ${w.haltReason}`, w.name, 'halted'));
    if (w.state === 'stopped' || !w.want) return Promise.reject(new WorkerUnavailableError(`수집 작업자 ${w.name} 이(가) 꺼져 있습니다`, w.name, 'stopped'));
    return new Promise((resolve, reject) => {
      const x = { resolve, reject, timer: null };
      x.timer = unref(deps.setTimeout(() => {
        w.waiters = w.waiters.filter((y) => y !== x);
        reject(new WorkerUnavailableError(`수집 작업자 ${w.name} 이(가) ${Math.round(waitMs / 1000)}초 안에 준비되지 않았습니다`, w.name));
      }, waitMs));
      w.waiters.push(x);
    });
  }

  return {
    /** 이 이름의 작업자를 켠다(이미 있으면 그대로). */
    ensure(name) {
      if (shuttingDown) return;
      let w = workers.get(name);
      if (!w) { w = mk(name); workers.set(name, w); }
      if (w.want && (w.child || w.timer || w.state === 'halted')) return;
      w.want = true;
      if (w.state === 'halted') return;
      spawn(w);
    },
    /** 멈춘(halted) 작업자를 사람이 다시 시도한다 — 죽은 기록을 비우고 띄운다. */
    resume(name) {
      const w = workers.get(name);
      if (!w || shuttingDown) return false;
      w.want = true; w.exits = []; w.backoff = 0; w.haltedAt = null; w.haltReason = '';
      if (!w.child && !w.timer) spawn(w);
      return true;
    },
    /** 이 작업자를 끈다 — 끝난 것을 확인한 뒤에 풀린다(같은 대상을 둘이 수집하지 않게: 부른 쪽은 이 약속을 기다린 뒤 직접 수집을 시작한다). */
    stop(name) {
      const w = workers.get(name);
      if (!w) return Promise.resolve(true);
      w.want = false; clearT(w, 'timer');
      const child = w.child;
      if (!child) { w.state = 'stopped'; flushWaiters(w, new WorkerUnavailableError(`수집 작업자 ${w.name} 이(가) 꺼져 있습니다`, w.name, 'stopped')); return Promise.resolve(true); }
      return new Promise((resolve) => {
        const t = unref(deps.setTimeout(() => kill(child, 'SIGKILL'), deps.stopKillMs));
        child.once('close', () => { deps.clearTimeout(t); resolve(true); });
        try { child.send({ t: 'shutdown' }); } catch { /* 통로가 이미 닫힘 */ }
        kill(child, 'SIGTERM');
      });
    },
    /**
     * 작업자에게 일을 맡긴다. 결과로 풀리거나, 일의 오류(같은 name · code · status) · WorkerGoneError(끝남) · WorkerUnavailableError(멈춤 · 꺼짐) · AbortError(signal)로 거절된다.
     * @param {{signal?:AbortSignal, timeoutMs?:number, readyWaitMs?:number}} [opts]
     */
    async run(name, task, args, { signal = null, timeoutMs = 0, readyWaitMs = 10_000 } = {}) {
      const w = workers.get(name);
      if (!w) throw new WorkerUnavailableError(`수집 작업자 ${name} 이(가) 없습니다`, name, 'missing');
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : Object.assign(new Error('중단됨'), { name: 'AbortError' });
      await whenReady(w, readyWaitMs);
      const child = w.child;
      if (!child || w.state !== 'ready') throw new WorkerUnavailableError(`수집 작업자 ${name} 이(가) 준비되지 않았습니다`, name);
      const id = ++seq;
      return new Promise((resolve, reject) => {
        let timer = null; let onAbort = null;
        const cleanup = () => { if (timer) deps.clearTimeout(timer); if (onAbort) signal.removeEventListener('abort', onAbort); };
        const drop = (err) => {
          if (!w.inflight.has(id)) return;
          w.inflight.delete(id); cleanup();
          try { child.send({ t: 'cancel', id }); } catch { /* 끝나는 중 */ }
          reject(err);
        };
        w.inflight.set(id, { resolve, reject, cleanup, task, at: deps.now() });
        if (signal) { onAbort = () => drop(signal.reason instanceof Error ? signal.reason : Object.assign(new Error('중단됨'), { name: 'AbortError' })); signal.addEventListener('abort', onAbort, { once: true }); }
        if (timeoutMs > 0) timer = unref(deps.setTimeout(() => drop(Object.assign(new Error(`수집 작업자 ${name} 의 일(${task})이 ${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다`), { name: 'TimeoutError', code: 'WORKER_TASK_TIMEOUT' })), timeoutMs));
        try { child.send({ t: 'run', id, task, args }); } catch (e) {
          // 통로가 닫혔거나(끝나는 중) 인자를 직렬화하지 못했다 — 앞은 exit 가 곧 온다, 뒤는 부른 쪽 결함이다. 어느 쪽이든 이 일은 실패.
          w.inflight.delete(id); cleanup();
          reject(e?.code === 'ERR_IPC_CHANNEL_CLOSED' ? new WorkerGoneError(`수집 작업자 ${name} 의 통로가 닫혔습니다`, name) : e);
        }
      });
    },
    /** 화면 · 상태용(비밀 없음). */
    status() {
      const now = deps.now();
      return [...workers.values()].map((w) => ({
        name: w.name, state: w.state, pid: w.pid, starts: w.starts, restarts: w.restarts, lastStartAt: w.lastStartAt, readyAt: w.readyAt,
        lastExit: w.lastExit ? { ...w.lastExit } : null, haltedAt: w.haltedAt, haltReason: w.haltReason || null, inflight: w.inflight.size,
        cpuPct: w.cpuPct, rss: w.stats?.rss ?? null, heapUsed: w.stats?.heapUsed ?? null, elu: w.stats?.elu ?? null,
        lastPongAt: w.lastPongAt, pongAgeMs: w.lastPongAt ? now - w.lastPongAt : null, tasks: [...w.tasks],
        asks: w.asks, notes: w.notes, talkDropped: w.talkDropped,
      }));
    },
    get(name) { return this.status().find((x) => x.name === name) || null; },
    /** 포탈이 끝날 때 — 다시 띄우지 않고 모두 끝낸다. */
    async shutdown() {
      shuttingDown = true;
      await Promise.all([...workers.keys()].map((n) => this.stop(n)));
      return true;
    },
    _protocol: PROTOCOL_V,
  };
}

/** 포탈의 감독(하나). */
export const supervisor = createSupervisor();

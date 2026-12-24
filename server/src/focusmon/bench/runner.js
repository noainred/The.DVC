/**
 * focusmon/bench/runner.js — 디스크 속도 측정을 **한 노드(중앙 또는 엣지)** 에서 실행한다. 중앙과 엣지가 같은 파일을 쓴다.
 *
 *  · 줄 둘: 측정 · 지우기(동시 `BENCH_CONCURRENCY` 1 — 운영 디스크에 부하) / 준비 확인 · 설치(동시 `LIGHT_CONCURRENCY`).
 *  · 한 세션: ① 준비 확인(일반 계정 · 상수) ② 준비됐을 때만 sudo 로 상수 명령 하나. 판정은 parse.readyState 하나 · 중앙은 원문을 다시 해석한다.
 *  · 중단 · 시한: 채널을 닫는다 → 실행 파일의 1초 심장박동이 SIGPIPE 를 받아 fio 를 끝내고 임시 파일을 지운다(실측: 끊은 뒤 약 2초).
 *    말로 끝내지 않고 **다시 접속해 준비 확인으로 본다**(after — 아직 도는가 · 남은 임시 파일 크기).
 *  · 인증 거부는 집중 모니터링과 같은 정지 기록에 남기고 다시 시도하지 않는다.
 */
import { withSsh, isSshAuthError, isSshHostKeyError } from '../../proxy/sshExec.js';
import { focusAuthGuard, authDevOf, READY_TIMEOUT_MS } from '../collector.js';
import { isUnreadStop } from '../../util/authGuard.js';
import { isDemoTarget } from '../mock.js';
import { trackAuditRunner } from '../audit/inflight.js';
import { installOnce } from '../audit/install.js';
import { readyCommand, RUN_COMMANDS, shas, installScript, programSha, BENCH_DEADLINE_MS, READY_EXEC_MS, CHECK_DEADLINE_MS } from './bundle.js';
import { parseReady, readyState, createRunParser } from './parse.js';
import { demoReady, demoRun } from './mock.js';

export const BENCH_CONCURRENCY = 1;
export const LIGHT_CONCURRENCY = 4;
export const QUEUE_MAX = 200;
export const MAX_LINE = 64 * 1024;
export const OUT_MAX_BYTES = 6 * 1024 * 1024;
export const OUT_MAX_LINES = 12_000;
export const MODES = Object.freeze(['check', 'quick', 'read', 'write', 'clean', 'install']);
/** 끊은 뒤 정리를 기다리는 시간(심장박동 1초 + 자식 종료 · 삭제) — 그 뒤 한 번 확인한다. */
export const AFTER_WAIT_MS = 4000;

const short = (e) => String(e?.message || e || '').replace(/\s+/g, ' ').slice(0, 240);
const isRun = (m) => m === 'quick' || m === 'read' || m === 'write' || m === 'clean';
const hex = (v) => (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) ? v : null);
/** 기대 판본 — 작업을 준 중앙이 아는 값, 없으면 이 노드의 값. */
export function expectedShas(expect) { const own = shas(); return { wrapper: hex(expect?.wrapper) || own.wrapper, program: hex(expect?.program) || own.program }; }
const wait = (ms, signal) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });

/**
 * 한 대상 실행.
 * @param {{id,host,port,username,demo?}} t
 * @param {{mode:string, keys:object, connect?:Function, onPhase?:Function, onProgress?:Function, expect?:object, stop?:AbortSignal}} o
 */
export async function benchOnce(t, { mode = 'check', keys, connect = withSsh, onPhase = () => {}, onProgress = () => {}, expect = null, stop = null, deadlineMs = null, afterWaitMs = AFTER_WAIT_MS } = {}) {
  const t0 = Date.now();
  const base = { mode, kind: 'unreachable', error: '', ran: false, ready: [], out: [], after: null, cut: false, code: null, stderr: '', ms: 0, runMs: null, runEnd: null };
  let runT0 = null; let runEnd = null;   // 디스크에 부하를 건 시간(이 노드의 시계) — 밖으로는 wireTimes 가 '얼마 전' 으로 바꿔 보낸다
  const end = (o) => ({ ...base, ...o, ms: Date.now() - t0, ...(runT0 ? { runEnd: runEnd || Date.now(), runMs: (runEnd || Date.now()) - runT0 } : {}) });
  const say = (p) => { try { onPhase(p); } catch { /* */ } };
  const out = []; let bytes = 0; let cut = false;
  const P = createRunParser();
  const onLine = (l) => {
    P.push(l);
    if (/^##DB [0-9a-f]{16} \.$/.test(l)) return; // 심장박동은 남기지 않는다
    bytes += Buffer.byteLength(l) + 1;
    if (out.length >= OUT_MAX_LINES || bytes > OUT_MAX_BYTES) { cut = true; return; }
    out.push(l);
    if (/^##DB [0-9a-f]{16} (PLAN|STEP|RC|BUSY) /.test(l)) { try { onProgress(P.progress()); } catch { /* */ } }
  };
  if (t.demo || isDemoTarget(t.id)) {
    say('준비 확인');
    const ready = demoReady(t.id);
    if (!isRun(mode)) return end({ kind: 'done', ready });
    if (readyState(parseReady(ready), expectedShas(expect)).state !== 'ready') return end({ kind: 'not-ready', ready });
    say('측정'); runT0 = Date.now();
    for (const l of demoRun(t.id, mode)) { if (stop?.aborted) return end({ kind: 'stopped', ran: true, ready, out, after: ready }); onLine(l); if (/ RC /.test(l)) await wait(500, stop); }
    return end({ kind: 'done', ran: true, ready, out });
  }
  const info = keys.keyInfo(); const pem = keys.privateKeyForConnect();
  if (!pem) return end({ kind: 'no-key', error: info?.error || '이 노드에 SSH 키가 없습니다.' });
  const dev = authDevOf(t, info.fingerprint);
  const rec = focusAuthGuard.peekAuthStop(dev);
  if (rec && !isUnreadStop(rec)) return end({ kind: 'auth-stopped', error: `키 로그인 거부로 멈춰 있습니다(${rec.reason}) — 공개키를 넣은 뒤 ‘다시 연결’ 을 누르세요.` });
  const limit = deadlineMs || (isRun(mode) ? BENCH_DEADLINE_MS : CHECK_DEADLINE_MS);
  const ctl = new AbortController(); let stopped = false;
  const timer = setTimeout(() => ctl.abort(), limit); timer.unref?.();
  const onStop = () => { stopped = true; ctl.abort(); };
  if (stop?.aborted) onStop(); else stop?.addEventListener('abort', onStop, { once: true });
  const dest = { host: t.host, port: t.port, username: t.username, privateKey: pem, readyTimeout: READY_TIMEOUT_MS };
  const readReady = async (api) => String((await api.exec(readyCommand(), READY_EXEC_MS)).stdout || '').split('\n').slice(0, 1200);
  let ready = []; let ran = false; let code = null; let stderr = ''; let res;
  try {
    say('준비 확인');
    await connect({ ...dest, signal: ctl.signal }, async (api) => {
      ready = await readReady(api);
      if (!isRun(mode) || readyState(parseReady(ready), expectedShas(expect)).state !== 'ready') return {};
      ran = true; runT0 = Date.now(); say(mode === 'clean' ? '임시 파일 지우기' : '측정');
      const s = await api.execStream(RUN_COMMANDS[mode], { maxLine: MAX_LINE, cutLong: true, signal: ctl.signal, onLine });
      code = s.code ?? null; stderr = String(s.stderr || '').slice(0, 4096);
      if (s.aborted) throw new Error('aborted');
      return {};
    }, { signal: ctl.signal });
    focusAuthGuard.clearAuthStop(dev.id, { dev });
    res = { kind: isRun(mode) && !ran ? 'not-ready' : 'done' };
  } catch (e) {
    if (isSshHostKeyError(e)) res = { kind: 'hostkey', error: short(e) };
    else if (isSshAuthError(e)) { focusAuthGuard.markAuthStopped(dev.id, dev, '키 로그인 거부(디스크 속도 측정)'); res = { kind: 'auth', error: '키 로그인이 거부됐습니다 — 공개키를 확인하세요.' }; } else if (stopped) res = { kind: 'stopped' };
    else if (ctl.signal.aborted) res = { kind: 'timeout', error: `${Math.round(limit / 60_000)}분 안에 끝나지 않아 끊었습니다.` };
    else res = { kind: 'unreachable', error: short(e) };
  } finally { clearTimeout(timer); stop?.removeEventListener('abort', onStop); }
  if (ran) runEnd = Date.now();
  // 끝까지 못 간 실행 — 프로그램이 끝나고 임시 파일이 지워졌는지 다시 접속해 본다(못 보면 after = null — '확인하지 못함')
  let after = null;
  if (ran && (res.kind !== 'done' || !P.result().ended) && res.kind !== 'auth') {
    say('정리 확인'); await wait(afterWaitMs);
    const c2 = new AbortController(); const t2 = setTimeout(() => c2.abort(), CHECK_DEADLINE_MS); t2.unref?.();
    try { await connect({ ...dest, signal: c2.signal }, async (api) => { after = await readReady(api); return {}; }, { signal: c2.signal }); } catch { after = null; } finally { clearTimeout(t2); }
  }
  return end({ ...res, ran, ready, out, after, cut, code, stderr });
}

/** 시계가 다른 노드 사이에서는 시각 대신 '얼마 전' 을 보낸다 — runAgo(부하가 끝난 지) · runMs(걸린 시간). */
export const wireTimes = (r, now = Date.now()) => { const { runEnd, ...o } = r || {}; return { ...o, runAgo: Number.isFinite(runEnd) ? Math.max(0, now - runEnd) : null }; };

/** 자동 설치 묶음(audit/install.js installOnce 의 kit) — 파일 · 판본 · 설치 뒤 확인만 다르고 계정 · 권한 · 시한 · 인증 정지는 디스크 점검 설치와 같은 코드다. */
export const BENCH_KIT = Object.freeze({
  text: () => installScript(),
  versionOk: (expect) => !hex(expect?.program) || (expect.program === programSha() && (!hex(expect?.wrapper) || expect.wrapper === shas().wrapper)),
  check: (t, { keys, connect, expect }) => benchOnce(t, { mode: 'check', keys, connect, expect }),
  demoReady: (t) => demoReady(t.id, true),
});

/**
 * 노드 실행기. 도는 측정도 멈출 수 있다(stop) — 디스크 점검 실행기는 도는 작업을 멈추지 않으므로 따로 둔다.
 * @param {{keys, connect?, onResult:(job,result)=>void, onChange?:(job)=>void, exec?, install?, installOpts?}} o
 */
export function createBenchRunner({ keys, connect, onResult, onChange = () => {}, exec = benchOnce, install = installOnce, installOpts = {} } = {}) {
  const queue = []; const running = new Map();
  const laneOf = (m) => (isRun(m) ? 'bench' : 'light');
  const LIM = { bench: BENCH_CONCURRENCY, light: LIGHT_CONCURRENCY };
  const inLane = (l) => [...running.values()].filter((j) => laneOf(j.mode) === l).length;
  const start = (job) => {
    const j = { ...job, startedAt: Date.now(), phase: '준비 확인', prog: null, runAt: null, ctl: new AbortController() };
    running.set(j.runId, j);
    const touch = () => { try { onChange(j); } catch { /* */ } };
    touch();
    const o = { mode: j.mode, keys, connect, expect: j.expect, stop: j.ctl.signal,
      onPhase: (p) => { j.phase = p; if (p === '측정') j.runAt = Date.now(); touch(); }, onProgress: (p) => { j.prog = p; touch(); } };
    const p = j.mode === 'install' ? install(j.target, { ...o, kit: BENCH_KIT, expect: { ...(j.expect || {}), ...installOpts } }) : exec(j.target, o);
    Promise.resolve(p).catch((e) => ({ mode: j.mode, kind: 'unreachable', error: short(e), ran: false, ready: [], out: [], after: null }))
      .then((r) => { running.delete(j.runId); try { onResult(j, r); } catch (e) { console.warn('[focusmon-bench] 결과 처리 실패:', short(e)); } pump(); });
  };
  const pump = () => { for (let i = 0; i < queue.length;) { const l = laneOf(queue[i].mode); if (inLane(l) < LIM[l]) start(queue.splice(i, 1)[0]); else i += 1; } };
  return trackAuditRunner({
    submit(job) {
      const id = String(job?.target?.id || '');
      if (!id || !job.runId || !MODES.includes(job.mode)) return { ok: false, code: 'bad' };
      if (queue.some((x) => x.target.id === id) || [...running.values()].some((x) => x.target.id === id)) return { ok: false, code: 'busy' };
      if (queue.length >= QUEUE_MAX) return { ok: false, code: 'queue-full' };
      queue.push({ runId: String(job.runId), mode: job.mode, target: { ...job.target }, expect: job.expect || null, queuedAt: Date.now() });
      pump(); return { ok: true };
    },
    has: (runId) => running.has(String(runId)) || queue.some((x) => x.runId === String(runId)),
    /** 멈춤 — 기다리면 줄에서 빼고('queued'), 측정이 돌고 있으면 끊는다('running' — 결과는 'stopped' 로 온다). 설치는 도중에 끊지 않는다. */
    stop(runId) {
      const i = queue.findIndex((x) => x.runId === String(runId)); if (i >= 0) { queue.splice(i, 1); return 'queued'; }
      const j = running.get(String(runId)); if (!j || j.mode === 'install') return null;
      j.ctl.abort(); return 'running';
    },
    list: () => [...[...running.values()].map((j) => ({ runId: j.runId, id: j.target.id, mode: j.mode, kind: j.mode === 'install' ? 'install' : 'bench', state: 'running', phase: j.phase, prog: j.prog, startedAt: j.startedAt, runAt: j.runAt })),
      ...queue.map((j, i) => ({ runId: j.runId, id: j.target.id, mode: j.mode, kind: 'bench', state: 'queued', phase: null, prog: null, position: i + 1 }))],
    size: () => queue.length + running.size,
  });
}

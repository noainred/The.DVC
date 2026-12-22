/**
 * agent/focusMonBench.js — 엣지의 디스크 속도 측정 몫(집중 모니터링 동기화 본문 · 응답의 `bench` 칸). 실행기는 중앙과 같은 bench/runner.js.
 *  · 본문: active(도는 것 · 줄 · 보낼 결과) · results(원문 — 한 번에 하나, 크다) · caps. 응답: jobs · ack · cancel · stop.
 *  · 중앙이 모르는 작업(cancel)은 **도는 중이라도 끊는다** — 지운 서버 · 시한이 지난 작업이 디스크에 부하를 계속 걸지 않게.
 */
import crypto from 'node:crypto';
import { createBenchRunner, MODES, wireTimes } from '../focusmon/bench/runner.js';

export const HOLD_MS = 60 * 60_000;
export const RESULTS_MAX = 40;
const CAPS = Object.freeze(['bench', 'install']);

export function createEdgeBench({ keys, installOpts = {}, targetKnown = () => false, wake = () => {}, connect } = {}) {
  let results = []; // { runId, result, at, big }
  const push = (runId, result) => { results.push({ runId, result, at: Date.now(), hits: 0 }); while (results.length > RESULTS_MAX) { results.shift(); console.warn('[focusmon-edge] 보낼 측정 결과가 상한을 넘어 오래된 것을 버렸습니다.'); } wake(); };
  const none = (mode, kind, error = '') => ({ mode, kind, error, ran: false, ready: [], out: [], after: null, ...(mode === 'install' ? { install: { code: 'unreachable', step: 0 } } : {}) });
  const runner = createBenchRunner({ keys, installOpts, connect, onResult: (j, r) => push(j.runId, r) });
  let sent = [];
  const boot = crypto.randomBytes(6).toString('hex');   // 이 프로세스의 표지 — 재시작한 엣지에 부하 작업을 다시 보내지 않게
  return {
    size: () => runner.size() + results.length,
    body(now = Date.now()) {
      results = results.filter((r) => now - r.at <= HOLD_MS);
      sent = results.slice(0, 1);
      return { caps: [...CAPS], boot, results: sent.map((r) => ({ runId: r.runId, result: wireTimes(r.result, now) })),
        active: [...runner.list().map((j) => ({ runId: j.runId, state: j.state, phase: j.phase, prog: j.prog, run: !!j.runAt, runAgo: j.runAt ? now - j.runAt : null })), ...results.map((r) => ({ runId: r.runId, state: 'running', phase: '결과 보내는 중', held: true, run: r.result.ran === true, runAgo: r.result.runEnd ? now - r.result.runEnd + r.result.runMs : null }))] };
    },
    /** 동기화 실패 — 413 이 두 번이면 원문을 빼고 보낸다(같은 본문으로 영원히 막히지 않게). */
    failed(status) { if (status === 413) for (const r of sent) { r.hits += 1; if (r.hits >= 2) r.result = { ...none(r.result.mode, 'too-big', '결과가 너무 커서 중앙이 받지 못했습니다.'), ready: (r.result.ready || []).slice(0, 200), ran: r.result.ran === true, runMs: r.result.runMs ?? null, runEnd: r.result.runEnd ?? null }; } },
    apply(b) {
      if (!b || typeof b !== 'object') return;
      const ids = (v) => (Array.isArray(v) ? v.slice(0, 300).filter((x) => typeof x === 'string') : []);
      const ack = new Set(ids(b.ack)); if (ack.size) results = results.filter((r) => !ack.has(r.runId));
      const cancel = ids(b.cancel); for (const id of cancel) runner.stop(id);
      if (cancel.length) results = results.filter((r) => !cancel.includes(r.runId));
      for (const id of ids(b.stop)) { const j = runner.list().find((x) => x.runId === id); if (j && runner.stop(id) === 'queued') push(id, none(j.mode, 'stopped')); }
      for (const j of (Array.isArray(b.jobs) ? b.jobs : []).slice(0, 50)) {
        if (!j || typeof j.runId !== 'string' || !MODES.includes(j.mode) || runner.has(j.runId) || results.some((r) => r.runId === j.runId)) continue;
        const target = { id: String(j.id || ''), name: String(j.name || ''), host: String(j.host || ''), port: Number(j.port) || 22, username: String(j.username || '') };
        if (j.mode === 'install' && !targetKnown(target)) { push(j.runId, none('install', 'unreachable', '이 엣지가 맡은 서버 목록에 없는 대상입니다.')); continue; }
        const s = runner.submit({ runId: j.runId, mode: j.mode, target, expect: j.expect && typeof j.expect === 'object' ? j.expect : null });
        if (!s.ok) push(j.runId, none(j.mode, s.code === 'queue-full' ? 'queue-full' : 'dup-job', '엣지의 측정 줄에 넣지 못했습니다.'));
      }
    },
    _runner: runner, _results: () => results,
  };
}

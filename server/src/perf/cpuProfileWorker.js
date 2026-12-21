/**
 * perf/cpuProfileWorker.js — 메인 스레드 CPU 프로파일 채취 워커(설계 `docs/design/cpu-stability` R1). **상주 워커 하나**다.
 *
 * `inspector.Session.connectToMainThread()` 로 **같은 프로세스의 메인 스레드**에 붙는다 — 네트워크 포트를 열지 않는다
 * (`perf/stallWatch.js` 와 같은 방식). 채취가 끝나면 **이 워커 안에서** 요약하고(`summarizeProfile`) 요약만 부모에게 보낸다 —
 * 수 MB 원본 프로파일을 메인이 받아 해석하지 않게. 원본은 보관하지 않는다.
 *
 * ⚠⚠ 왜 상주인가(2026-12-16 실측 — 되돌리지 말 것): 처음에는 채취마다 워커를 만들고 끝냈다. 부하가 있을 때(동시 실행 10개 중 4개)
 *   **프로세스 전체가 SIGABRT 로 죽었다.** gdb 스택: 메인 스레드가 끝난 워커 세션을 지우는 중(`DeleteRequest` →
 *   `~SameThreadInspectorSession` → `MainThreadInterface::Post` → abort)에 워커 쪽은 환경을 해제하고 있었다(`~MainThreadInterface`).
 *   Node 22 코어의 경합이다 — **세션을 가진 워커가 프로세스 도중에 끝나면** 생긴다. 그래서 워커와 세션은 프로세스 수명 동안
 *   **하나만** 만들고 끊지 않는다(세션 연결 자체는 아무 도메인도 켜지 않아 비용이 없다). 부모도 이 워커를 terminate 하지 않는다.
 *
 * 정직한 한계: `Profiler.stop` 의 프로파일 직렬화는 V8 이 **메인 스레드에서** 한다(채취 길이 · 표본 간격에 비례 — 30초 · 1ms 면
 * 수십 ms 로 추정). 그래서 길이 상한(60초)과 표본 간격 하한(500µs)을 둔다.
 *
 * 메시지: 부모 → { type:'capture', id, seconds, intervalUs } · 워커 → { id, ok, summary? , error? }. 한 번에 하나만(부모가 보장).
 */
import { parentPort } from 'node:worker_threads';
import inspector from 'node:inspector';
import { summarizeProfile } from './cpuProfileSummary.js';

let session = null;
const post = (method, params = {}) => new Promise((resolve, reject) => {
  session.post(method, params, (err, res) => (err ? reject(err) : resolve(res)));
});

async function capture({ id, seconds: s, intervalUs: iv }) {
  const seconds = Math.max(1, Math.min(60, Number(s) || 20));
  const intervalUs = Math.max(500, Math.min(10_000, Number(iv) || 1000));
  try {
    if (!session) { session = new inspector.Session(); session.connectToMainThread(); }
    await post('Profiler.enable');
    await post('Profiler.setSamplingInterval', { interval: intervalUs });
    const t0 = Date.now();
    await post('Profiler.start');
    await new Promise((r) => setTimeout(r, seconds * 1000));
    const res = await post('Profiler.stop');
    try { await post('Profiler.disable'); } catch { /* */ }
    const summary = summarizeProfile(res?.profile);
    parentPort.postMessage({ id, ok: true, summary: { ...summary, seconds, intervalUs, startedAt: t0 } });
  } catch (e) {
    try { await post('Profiler.disable'); } catch { /* */ }
    parentPort.postMessage({ id, ok: false, error: String(e?.message || e).slice(0, 300) });
  }
}

parentPort.on('message', (m) => {
  if (m && m.type === 'capture') capture(m);
  // 정리(테스트 · 도구 — 운영은 process.exit 로 끝나 이 경로를 쓰지 않는다): 세션을 **먼저** 끊고 알린다. 부모는 잠시 뒤에 terminate 한다 —
  //   세션 삭제가 메인에서 처리된 뒤에 워커 환경이 해제되게(머리말의 경합을 피하는 순서 · 2026-12-16 동시 64회 실측 0회).
  else if (m && m.type === 'close') { try { session?.disconnect(); } catch { /* */ } session = null; parentPort.postMessage({ type: 'closed' }); }
});

/** collectWorker/testTasks.js — 시험 전용 일(COLLECT_WORKER_TEST_TASKS=1 일 때만 tasks.js 가 싣는다). 운영 경로에서 불리지 않는다. */
let cancelled = 0;
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); cancelled += 1; reject(Object.assign(new Error('중단됨'), { name: 'AbortError' })); }, { once: true });
});
export const TEST_TASKS = {
  'test.echo': async (args) => args,
  'test.sleep': async (args, { signal }) => { await sleep(Number(args?.ms) || 0, signal); return { slept: Number(args?.ms) || 0, tag: args?.tag ?? null }; },
  'test.fail': async (args) => { throw Object.assign(new Error(args?.message || '실패'), { code: args?.code, status: args?.status, secret: 'never-sent', cause: args?.cause ? Object.assign(new Error('원인'), { code: 'ECONNRESET' }) : undefined }); },
  'test.crash': async (args) => { if (args?.how === 'abort') process.abort(); process.exit(Number(args?.code) || 7); },
  'test.hang': async () => { for (;;) { /* 메인 스레드를 붙잡는다 — 감시가 끝내야 한다 */ } },   // eslint-disable-line no-constant-condition
  'test.stats': async () => ({ cancelled, pid: process.pid }),
  'test.env': async (args) => Object.fromEntries((args?.keys || []).map((k) => [k, process.env[k] ?? null])),
  'test.burn': async (args) => { const until = Date.now() + (Number(args?.ms) || 50); let n = 0; while (Date.now() < until) n += 1; return { n }; },
};

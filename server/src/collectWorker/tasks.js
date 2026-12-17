/**
 * collectWorker/tasks.js — 작업자가 할 수 있는 일의 등록부(이름 → 지연 import).
 *
 * 작업자는 **여기 적힌 일만** 한다. 일의 모듈은 처음 불릴 때 싣는다 — 작업자가 포탈 전체(라우트 · DB · 메일)를 싣지 않게.
 * 일의 꼴: `async (args, { signal, worker }) => 결과` — 결과는 구조화 복제로 넘길 수 있어야 한다(함수 · 소켓 · 클래스 인스턴스 금지).
 * 일은 **디스크에 쓰지 않는다**(설계 원칙 3 — 상태마다 쓰는 프로세스는 포탈 하나). 적재는 결과를 받은 포탈이 한다.
 */
const LOADERS = {
  'vcenter.collect': async () => (await import('./tasks/vcenterCollect.js')).default,
};
// 시험 전용 일(에코 · 잠 · 죽음 · 걸림 · 쓰기 시도 · TLS 요청) — 환경 표지가 있을 때만 싣는다(운영 작업자에는 없다).
if (process.env.COLLECT_WORKER_TEST_TASKS === '1') {
  for (const n of ['test.echo', 'test.sleep', 'test.fail', 'test.crash', 'test.hang', 'test.stats', 'test.env', 'test.burn', 'test.write', 'test.audit', 'test.tlsFetch', 'test.ask', 'test.badResult', 'test.jsonOdd', 'test.abortSeen', 'test.log', 'test.spam']) {
    LOADERS[n] = async () => (await import('./testTasks.js')).TEST_TASKS[n];
  }
}
const cache = new Map();

export const taskNames = () => Object.keys(LOADERS).sort();
/** 이름으로 일을 찾는다. 모르는 이름이면 null. */
export async function resolveTask(name) {
  if (!Object.hasOwn(LOADERS, name)) return null;
  if (!cache.has(name)) cache.set(name, await LOADERS[name]());
  return cache.get(name);
}

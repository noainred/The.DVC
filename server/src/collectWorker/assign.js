/**
 * collectWorker/assign.js — 수집 대상을 작업자에 나누는 계산(순수 — 설계 docs/design/multi-process §4-3).
 *
 * 규칙: ① 사람이 고정한 것(pins)이 먼저 ② 이미 맡고 있던 작업자는 그대로(작업자가 쌓아 둔 구성 캐시가 버려지지 않게 — 옮기면 그 vCenter 는
 *   몇 주기 동안 구성 값을 다시 읽는다) ③ 새 대상은 무게(VM 수)가 큰 것부터 가장 가벼운 작업자에. '다시 배정' 은 ②를 건너뛴다(처음부터).
 */
/** 코어 수에서 정하는 vCenter 작업자 수(자동). 4코어 미만은 0 — 켜지 않는다(포탈과 코어를 다툰다). 16코어 4개 · 대상 수를 넘지 않는다. */
export function autoVcWorkerCount(cores, targetCount) {
  const c = Number.isFinite(cores) ? Math.floor(cores) : 0;
  const byCores = c >= 16 ? 4 : c >= 12 ? 3 : c >= 8 ? 2 : c >= 4 ? 1 : 0;
  return Math.max(0, Math.min(byCores, Math.max(0, Math.floor(targetCount) || 0)));
}
export const workerNames = (prefix, n) => Array.from({ length: Math.max(0, n) }, (_, i) => `${prefix}-${i + 1}`);

/**
 * @param {{ids:string[], weightOf?:(id:string)=>number, workers:string[], pins?:Record<string,string>, prev?:Map<string,string>, fresh?:boolean}} a
 * @returns {Map<string,string>} 대상 id → 작업자 이름(작업자가 없으면 빈 Map)
 */
export function planAssignment({ ids, weightOf = () => 1, workers, pins = {}, prev = new Map(), fresh = false }) {
  const out = new Map();
  if (!Array.isArray(workers) || !workers.length) return out;
  const ok = new Set(workers);
  const w = (id) => { const n = Number(weightOf(id)); return Number.isFinite(n) && n > 0 ? n : 1; };
  const load = new Map(workers.map((n) => [n, { sum: 0, count: 0 }]));
  const put = (id, name) => { out.set(id, name); const l = load.get(name); l.sum += w(id); l.count += 1; };
  const pending = [];
  for (const id of ids) {
    const pin = pins && typeof pins[id] === 'string' ? pins[id] : null;
    if (pin && ok.has(pin)) { put(id, pin); continue; }
    const was = fresh ? null : prev.get(id);
    if (was && ok.has(was)) { put(id, was); continue; }
    pending.push(id);
  }
  pending.sort((a, b) => w(b) - w(a) || String(a).localeCompare(String(b)));
  for (const id of pending) {
    let best = workers[0];
    for (const n of workers) {
      const a = load.get(n); const b = load.get(best);
      if (a.sum < b.sum || (a.sum === b.sum && a.count < b.count)) best = n;
    }
    put(id, best);
  }
  return out;
}

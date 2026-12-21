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
/** 자동 계산이 작업자를 1개 이상 내는 가장 작은 코어 수 — 위 계산에서 구한다(숫자를 두 곳에 적지 않는다 · 문구의 '코어 N개부터' 가 이것을 읽는다). */
export const MIN_CORES = (() => { for (let c = 1; c <= 256; c += 1) if (autoVcWorkerCount(c, 1) >= 1) return c; return null; })();
/**
 * 사람이 손으로 정할 수 있는 작업자 수의 상한(코어에서) — 코어의 절반(재점검 반증 E-4: 4코어에서 16개까지 떴다 — 작업자가 포탈 · 서로와 코어를 다툰다).
 * 자동 계산(코어 ÷ 4)의 두 배까지다. 코어가 MIN_CORES 미만이면 0(켜지 않는다).
 */
export function maxVcWorkerCount(cores) {
  const c = Number.isFinite(cores) ? Math.floor(cores) : 0;
  return MIN_CORES != null && c >= MIN_CORES ? Math.max(1, Math.floor(c / 2)) : 0;
}
export const workerNames = (prefix, n) => Array.from({ length: Math.max(0, n) }, (_, i) => `${prefix}-${i + 1}`);

/**
 * @param {{ids:string[], weightOf?:(id:string)=>number, workers:string[], pins?:Record<string,string>, prev?:Map<string,string>, fresh?:boolean, avoid?:Iterable<string>}} a
 *   avoid — 새로 붙이는 대상(새 vCenter · '다시 배정')을 **주지 않을** 작업자(멈춘 작업자 — 주면 그 vCenter 는 포탈 직접 수집이 된다). 고정 · 이미 맡은 것은 그대로. 전부 avoid 면 무시한다.
 *   ⚠ 작업자가 **늘어도 이미 맡은 vCenter 는 옮기지 않는다**(규칙 ②) — 고르게 다시 나누는 것은 사람의 '다시 배정' 이다. 자동으로 옮기는 판(level)을 재점검 중에 넣었다가 뺐다:
 *   옮길 때마다 그 vCenter 의 구성 값 · 태그가 비고, 미뤄 둔 옮기기가 엉뚱한 때 돌고, 기존 작업자끼리 자리를 바꾸는 등 회차마다 새 결함이 났다(재확인 반증 L-1 ~ L-3).
 */
export function planAssignment({ ids, weightOf = () => 1, workers, pins = {}, prev = new Map(), fresh = false, avoid = null }) {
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
  const skip = new Set(avoid || []);
  const pool = workers.filter((n) => !skip.has(n));
  const cand = pool.length ? pool : workers;   // 전부 멈춰 있으면 가릴 것이 없다(어디에 붙이든 포탈이 직접 수집한다)
  for (const id of pending) {
    let best = cand[0];
    for (const n of cand) {
      const a = load.get(n); const b = load.get(best);
      if (a.sum < b.sum || (a.sum === b.sum && a.count < b.count)) best = n;
    }
    put(id, best);
  }
  return out;
}

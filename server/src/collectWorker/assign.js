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
 * @param {{ids:string[], weightOf?:(id:string)=>number, workers:string[], pins?:Record<string,string>, prev?:Map<string,string>, fresh?:boolean, level?:boolean}} a
 *   level — 작업자가 **늘었을 때**: 직전 배정을 두되 빈(가벼운) 작업자가 채워질 만큼만 옮긴다(재점검 화면 4: 수를 늘려도 새 작업자가 0곳으로 남았다 — '다시 배정' 처럼
 *   전부 다시 나누면 옮기지 않아도 될 vCenter 의 구성 캐시까지 버린다). 고정한 것은 옮기지 않는다.
 * @returns {Map<string,string>} 대상 id → 작업자 이름(작업자가 없으면 빈 Map)
 */
export function planAssignment({ ids, weightOf = () => 1, workers, pins = {}, prev = new Map(), fresh = false, level = false }) {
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
  if (level && !fresh && workers.length > 1) {
    // 가장 무거운 작업자에서 가장 가벼운 작업자로, **둘의 차이를 줄이는 것만** 하나씩 옮긴다(옮길 것이 없으면 멈춘다 · 횟수 상한 = 대상 수).
    const pinned = new Set(ids.filter((id) => pins && typeof pins[id] === 'string' && ok.has(pins[id])));
    for (let n = 0; n < ids.length; n += 1) {
      let hi = workers[0]; let lo = workers[0];
      for (const x of workers) {
        const a = load.get(x);
        if (a.sum > load.get(hi).sum || (a.sum === load.get(hi).sum && a.count > load.get(hi).count)) hi = x;
        if (a.sum < load.get(lo).sum || (a.sum === load.get(lo).sum && a.count < load.get(lo).count)) lo = x;
      }
      const diff = load.get(hi).sum - load.get(lo).sum;
      if (hi === lo || diff <= 0) break;
      // 옮기면 차이가 줄어드는 것(무게 < 차이) 가운데 차이의 절반에 가장 가까운 것. 하나뿐인 vCenter 는 옮기지 않는다(빈 작업자를 만들 뿐이다).
      let pick = null; let score = Infinity;
      if (load.get(hi).count > 1) {
        for (const [id, name] of out) {
          if (name !== hi || pinned.has(id)) continue;
          const wt = w(id);
          if (wt >= diff) continue;
          const s = Math.abs(diff / 2 - wt);
          if (s < score || (s === score && String(id).localeCompare(String(pick)) < 0)) { pick = id; score = s; }
        }
      }
      if (pick == null) break;
      const wt = w(pick);
      out.set(pick, lo);
      load.get(hi).sum -= wt; load.get(hi).count -= 1; load.get(lo).sum += wt; load.get(lo).count += 1;
    }
  }
  return out;
}

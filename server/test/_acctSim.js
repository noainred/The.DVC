/**
 * test/_acctSim.js — 게스트 계정 문(ossec/acctGate.js)을 가상 시각으로 돌리는 시험 틀: 대상이 걸리는 시간을 가상으로 두고 차례대로 깨운다(실제 타이머 없음 — 수천 장면을 몇 초에).
 * 도구 하나(tool) = createAcctRun 하나 — 제품의 호출 차례 그대로(acquire → periodic → blockedWhy → begin → succeed | reject → end). 못 끝나면 '교착' 으로 던진다.
 *   startDelay — 늦게 시작(ms) · dur — 대상마다 걸리는 시간 · cfg.checkMs — 확인 호출이 걸리는 시간(기본 1ms).
 * log — [무엇, 도구, VM · 사유 …]. st — 표기@vCenter 마다 거부 · 통함 · 건너뜀 · VM 멈춤으로 건너뜀, 첫 거부 순간 안에 있던 수(firstIn).
 */
export const T = 60_000;
const lcg = (seed) => () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const hash = (x) => { let v = 2166136261; for (const c of x) v = Math.imul(v ^ c.charCodeAt(0), 16777619) >>> 0; return v; };
export function makeSim(ACCT, seed, cfg) {
  const rnd = lcg(seed * 7919 + 13); const log = []; let now = 1_700_000_000_000; const q = []; let seq = 0;
  const sleep = (ms) => new Promise((r) => { q.push({ at: now + ms, n: seq++, r }); });
  const drain = async () => { for (let i = 0; i < 60; i++) await null; };
  const guards = new Map(); const h = (d) => `${d?.username}\u0000${d?.password}`;
  const mkGuard = (name) => ({
    markAuthStopped(id, dev, reason) { const b = guards.get(name); const p = b.get(id); const same = p?.h === h(dev); const r = { since: same ? p.since : now, at: now, attempts: (same ? p.attempts : 0) + 1, reason, h: h(dev) }; b.set(id, r); log.push(['mark', id, ACCT.acctStopKind(r), ACCT.isRetrySpent(r)]); return r; },
    clearAuthStop(id) { const had = guards.get(name).delete(id); if (had) log.push(['clear', id]); return had; },
    peekAuthStop(dev) { const r = guards.get(name).get(dev.id); return r && r.h === h(dev) ? r : null; }, authStopFor(dev) { return this.peekAuthStop(dev); }, unreadable: () => null,
  });
  for (const n of ['g0', 'g1']) guards.set(n, new Map());
  const vmStop = new Set(); const st = { vmSkip: {}, rej: {}, ok: {}, skip: {}, checks: 0, checkRej: 0, inVc: {}, firstIn: {}, rejAll: 0, calls: 0 };
  const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
  async function tool({ spelling, vcs, perVc, conc, manual, gname, name, startDelay = 0, dur = (x) => 1 + x % 4 }) {
    if (startDelay) await sleep(startDelay);
    const cr = { username: spelling, password: 'pw' };
    const targets = vcs.flatMap((vc) => Array.from({ length: perVc }, (_, i) => ({ vcenterId: vc, vm: `${vc}-m${i}` })));
    const run = ACCT.createAcctRun({ concurrency: conc, guard: mkGuard(gname), stopDev: (vc, c) => ({ id: `acct|${vc}|${c.username}`, username: c.username, password: c.password }), now: () => now, regIds: vcs, manual,
      validate: async (sc, moref, creds) => { const x = { vcId: sc.vcId, moref, creds }; st.checks += 1; log.push(['check', name, moref, creds.username]); await sleep(cfg.checkMs ? cfg.checkMs() : 1); try { return await cfg.check(x, now); } catch (e) { st.checkRej += 1; throw e; } },
      sessionOf: (vcId) => ({ vcId }), planned: ACCT.planAccounts(targets, () => cr) });
    const pool = async (items, n, fn) => { let i = 0; await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => { while (i < items.length) await fn(items[i++]); })); };
    const one = async (vc, vm) => {
      if (!manual) run.periodic(vc, cr); else run.manualProbation(vc, cr);
      const g = run.gateOf(cr); const rel = await run.acquire(g, vc);
      const key = `${spelling}@${vc}`;
      try {
        if (!manual && run.periodic(vc, cr).skip) { inc(st.skip, key); log.push(['skip', name, vm]); return; }
        const bw = run.blockedWhy(g, vc, cr); if (bw) { inc(st.skip, key); log.push(['blocked', name, vm, bw.why]); return; }
        if (cfg.vmStops && !manual && vmStop.has(`${spelling}|${vm}`)) { inc(st.vmSkip, key); return; }
        const gen0 = run.begin(g, vc, cr); st.calls += 1; inc(st.inVc, key); log.push(['in', name, vm]);
        try {
          await sleep(dur(hash(`${seed}|${name}|${vm}`)));
          if (!cfg.ok(spelling, vc, vm, now)) { inc(st.rej, key); st.rejAll += 1; vmStop.add(`${spelling}|${vm}`); if (st.firstIn[key] == null) st.firstIn[key] = st.inVc[key]; log.push(['rej', name, vm]); await run.reject(g, vc, '거부', vm); }
          else { inc(st.ok, key); vmStop.delete(`${spelling}|${vm}`); log.push(['ok', name, vm]); run.succeed(g, vc, gen0, cr, { vcId: vc, moref: vm, creds: cr, vmId: vm }); }
        } finally { st.inVc[key] -= 1; await run.end(g, vc); }
      } finally { rel(); }
    };
    try { await pool(vcs, 3, (vc) => pool(targets.filter((t) => t.vcenterId === vc), conc, (t) => one(vc, t.vm))); } finally { run.close(); log.push(['close', name]); }
  }
  /** 도구들을 함께 돌린다 — 가상 시각을 넘기며 끝까지. 못 끝나면 교착. */
  async function runAll(ps) {
    let done = false; let err = null; Promise.all(ps.map((f) => f())).then(() => { done = true; }, (e) => { done = true; err = e; });
    for (;;) { await drain(); if (done) break; if (!q.length) { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); if (done || q.length) continue; throw new Error(`교착 seed ${seed}`); } q.sort((a, b) => a.at - b.at || a.n - b.n); const x = q.shift(); now = Math.max(now, x.at); x.r(); }
    if (err) throw err;
  }
  return { rnd, log, st, tool, runAll, guards, pass: (ms) => { now += ms; }, now: () => now, snap: () => JSON.parse(JSON.stringify(st)) };
}

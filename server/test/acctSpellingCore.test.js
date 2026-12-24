/**
 * 같은 게스트 계정의 다른 표기 — 계정 문(ossec/acctGate.js)만 가상 시각으로 본다(실제 게스트 조사는 acctSpelling.test.js · 까닭과 재현은 그 머리말).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSim, T } from './_acctSim.js';

const ACCT = await import('../src/ossec/acctGate.js');
const A = 'corp\\svc'; const B = 'svc@wrong.example';

/* ══════════════════ 계정 문(코어) — 가상 시각 ══════════════════ */
const authE = () => Object.assign(new Error('게스트 계정 거부'), { guestAuth: true, authFailed: true });
const SP = [A, B, 'svc@other.example'];
/** 무작위 장면 하나 — ok(표기, vCenter, vm, 시각). parM — 도구들을 함께 · 아니면 차례로. */
async function scene(seed, { ok, nsp = 2, nvc = null, rounds = 10, aFirst = false }) {
  ACCT._resetAcctMemoryForTest();
  const s = makeSim(ACCT, seed, { vmStops: true, ok, check: async (x) => { if (!ok(x.creds.username, x.vcId, x.moref, s.now())) throw authE(); return true; } });
  const r = s.rnd; const vcs = ['X', 'Y', 'Z'].slice(0, nvc ?? 1 + Math.floor(r() * 3)); const per = 1 + Math.floor(r() * 12); const conc = 1 + Math.floor(r() * 6); const par = r() < 0.5;
  const mk = (i, k) => () => s.tool({ spelling: SP[i], vcs, perVc: per, conc, manual: false, gname: 'g0', name: `t${k}.${i}` });
  if (aFirst) await s.runAll([mk(0, 'a')]);
  for (let k = 0; k < rounds; k++) {
    const fs2 = Array.from({ length: nsp }, (_, i) => i).filter(() => r() < 0.9).sort(() => r() - 0.5).map((i) => mk(i, k));
    if (par) await s.runAll(fs2); else for (const f of fs2) { await s.runAll([f]); s.pass(T); }
    s.pass((5 + Math.floor(r() * 12)) * T);
  }
  return { st: s.st, conc, vcs, per, log: s.log };
}
test('코어 상한 — 어디서도 통하지 않는 계정을 두세 표기로 적어도 30분에 거부 넷까지(예전 최악 6) · 표기마다 넷까지 · vCenter 가 둘 이상이면 합 다섯까지 · 무작위 160장면', { timeout: 60_000 }, async () => {
  let max = 0;
  for (let seed = 1; seed <= 160; seed++) {
    const nsp = 2 + (seed % 2); const at0 = []; const x = await scene(seed, { ok: (sp, vc, vm, t) => { at0.push(t); return false; }, nsp, rounds: 24 });
    const per = {}; for (const [k, n] of Object.entries(x.st.rej)) { const sp = k.split('@').slice(0, -1).join('@'); per[sp] = (per[sp] || 0) + n; }
    max = Math.max(max, x.st.rejAll); assert.ok(Math.max(...Object.values(per)) <= 4, `seed ${seed}: 표기마다 ${JSON.stringify(per)}`); assert.equal(at0.length, x.st.rejAll);
    if (x.vcs.length > 1) assert.ok(x.st.rejAll <= ACCT.AUTO_MAX, `seed ${seed}: vCenter ${x.vcs.length} · 거부 ${x.st.rejAll}`);
    for (let k = 0; k + 4 < at0.length; k++) assert.ok(at0[k + 4] - at0[k] >= 30 * T, `seed ${seed}: 30분에 다섯 — ${at0.map((t) => Math.round((t - at0[0]) / T))}`);
  }
  assert.ok(max >= 6, `전제 — 다시 시도까지 간 장면이 있다(${max})`);
});
test('코어 — 맞는 표기가 한 번 통했으면 틀린 표기가 무엇을 하든 한 번도 건너뛰지 않는다 · 틀린 쪽은 vCenter 마다 (3 과 첫 거부 순간 안에 있던 수 가운데 큰 것) + 다시 본 1 · 무작위 160장면', { timeout: 60_000 }, async () => {
  for (let seed = 1; seed <= 160; seed++) {
    const x = await scene(seed, { ok: (sp) => sp === A, aFirst: true, nsp: 2 + (seed % 2) });
    for (const vc of x.vcs) { assert.equal(x.st.skip[`${A}@${vc}`] || 0, 0, `seed ${seed} ${vc}: 맞는 표기가 건너뜀`); assert.equal(x.st.rej[`${A}@${vc}`] || 0, 0); }
    for (const [k, n] of Object.entries(x.st.rej)) assert.ok(n <= Math.max(3, x.st.firstIn[k] || 0) + 1, `seed ${seed} ${k}: 거부 ${n}(첫 거부 때 안 ${x.st.firstIn[k]} · 동시 ${x.conc})`);
  }
});
test('코어 — 틀린 표기가 먼저 돌아 계정이 쉬어도 맞는 표기는 수동 없이 돌기 시작한다(예전: 끝까지 못 도는 장면이 있었다) · 한 번 통한 뒤에는 건너뛰지 않는다 · 무작위 160장면', { timeout: 60_000 }, async () => {
  let rested = 0;
  for (let seed = 1; seed <= 160; seed++) {
    const seen = { ok: null, skipAfter: 0 }; const x = await scene(seed, { ok: (sp, vc, vm, t) => { if (sp === A && seen.ok == null) seen.ok = t; return sp === A; }, nvc: 1, nsp: 2 + (seed % 2), rounds: 14 });
    assert.ok(seen.ok != null, `seed ${seed}: 맞는 표기가 끝까지 못 돌았다`); if (x.st.skip[`${A}@X`]) rested += 1;
    const i = x.log.findIndex(([w, name]) => w === 'ok' && name.endsWith('.0')); const later = x.log.slice(i).filter(([w, name]) => (w === 'skip' || w === 'blocked') && name.endsWith('.0') && name !== x.log[i][1]);
    assert.equal(later.length, 0, `seed ${seed}: 통한 뒤 건너뜀 ${later.length}`);
  }
  assert.ok(rested > 5, `전제 — 쉰 장면이 있다(${rested})`);
});
test('코어 — 표기 하나를 멈춘 뒤 다른 표기의 줄이 서지 않는다(교착 — 셈이 줄어 자리가 난 뒤 다음 대상을 부르지 않았다)', { timeout: 60_000 }, async () => {
  for (const conc of [4, 8]) {
    ACCT._resetAcctMemoryForTest(); let now = 1; const book = new Map(); const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
    const guard = { markAuthStopped(id, d, reason) { const r = { since: now, at: now, attempts: 1, reason }; book.set(id, r); return r; }, clearAuthStop: (id) => book.delete(id), peekAuthStop: (d) => book.get(d.id) || null, authStopFor: (d) => book.get(d.id) || null, unreadable: () => null };
    const run = (u) => ACCT.createAcctRun({ concurrency: conc, guard, stopDev: (vc, c) => ({ id: `${vc}|${c.username}`, username: c.username, password: c.password }), validate: async () => true, now: () => now, sessionOf: () => ({}) });
    const ra = run(A); const rb = run(B); const ca = { username: A, password: 'pw' }; const cb = { username: B, password: 'pw' }; const st = { a: 0, b: 0 };
    const one = async (r, c, vm, good, ms) => { const g = r.gateOf(c); const rel = await r.acquire(g, 'X'); try { if (r.blockedWhy(g, 'X', c)) return; const s0 = r.begin(g, 'X', c); try { await sleep(ms); if (good) { st.a += 1; r.succeed(g, 'X', s0, c, { vcId: 'X', moref: vm, creds: c, vmId: vm }); } else { st.b += 1; await r.reject(g, 'X', '거부', vm, c); } } finally { await r.end(g, 'X'); } } finally { rel(); } };
    await one(ra, ca, 'm0', true, 1);
    const bs = Array.from({ length: 12 }, (_, i) => one(rb, cb, `m${i}`, false, 5 + i * 3)); await sleep(8);
    const as = Array.from({ length: 12 }, (_, i) => one(ra, ca, `m${i}`, true, 2));
    let timer; const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`교착 — 동시 ${conc} · A ${st.a} · B ${st.b}`)), 10_000); });
    try { await Promise.race([Promise.all([...as, ...bs]), late]); } finally { clearTimeout(timer); }
    ra.close(); rb.close(); assert.equal(st.a, 13, 'A 는 전부'); assert.ok(st.b <= Math.max(3, conc), `B 거부 ${st.b} ≤ ${Math.max(3, conc)}`);
  }
});

/** 메모리 정지 기록(가드) — 같은 book 이면 같은 가드(같은 도구의 여러 실행). */
const guards = new WeakMap();
function guardOf(book, clock) {
  let g = guards.get(book); if (g) return g;
  g = { markAuthStopped(id, d, reason) { const r = { since: clock.now, at: clock.now, attempts: 1, reason }; book.set(id, r); return r; }, clearAuthStop: (id) => book.delete(id), peekAuthStop: (d) => book.get(d.id) || null, authStopFor: (d) => book.get(d.id) || null, unreadable: () => null };
  guards.set(book, g); return g;
}
/** 코어 시험의 실행 하나 — 기록 id 는 표기마다 따로(shared 면 vCenter 마다 하나 — 게스트 조사의 작업 무리처럼). checks 에 확인 호출의 표기가 쌓인다 · noSession — 세션이 없는 vCenter. */
function coreRun(book, clock, { conc = 4, checks = [], bad = () => false, shared = false, noSession = [], extra = {} } = {}) {
  const run = ACCT.createAcctRun({ concurrency: conc, guard: guardOf(book, clock), stopDev: (vc, c) => ({ id: `${vc}|${shared ? '무리' : c.username}`, username: c.username, password: c.password }), now: () => clock.now, sessionOf: (vc) => (noSession.includes(vc) ? null : { vc }),
    validate: async (sc, vm, c) => { checks.push(`${c.username}|${vm}`); if (bad(c.username, vm)) throw authE(); return true; }, ...extra });
  const cr = (u) => ({ username: u, password: 'pw' });
  const enter = async (u, vm, vc = 'X') => {
    const c = cr(u); const g = run.gateOf(c); const rel = await run.acquire(g, vc); const why = run.blockedWhy(g, vc, c); if (why) { rel(); return { why: why.why }; }
    const s0 = run.begin(g, vc, c); const fin = async () => { await run.end(g, vc); rel(); };
    const okOnly = () => run.succeed(g, vc, s0, c, { vcId: vc, moref: vm, creds: c, vmId: vm }); const noOnly = () => run.reject(g, vc, '거부', vm);
    return { ok: async () => { okOnly(); await fin(); }, no: async () => { await noOnly(); await fin(); }, end: fin, noOnly };
  };
  /** 들어갈 수 있나 — 들어갔으면 다른 오류로 끝난 것처럼 바로 나온다. */
  const why = async (u, vm, vc) => { const e = await enter(u, vm, vc); if (!e.why) await e.end(); return e.why; };
  return { run, enter, cr, why, ok: async (u, vm, vc) => (await enter(u, vm, vc)).ok(), no: async (u, vm, vc) => (await enter(u, vm, vc)).no() };
}
test('코어 — 멈춘 표기로 기다리던 대상은 판정이 나면 나온다 · 멈춘 뒤의 늦은 거부는 확인 호출을 더 부르지 않는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const checks = []; const x = coreRun(new Map(), { now: 1 }, { conc: 8, checks });
  await x.ok(A, 'm0'); await x.ok(B, 'y0', 'Y');   // B 도 다른 vCenter 에서 통한 적이 있다(통한 적 없는 표기는 처음부터 한 대씩이라 여럿이 안에 있지 못한다)
  const bs = []; for (let i = 0; i < 5; i++) bs.push(await x.enter(B, `b${i}`)); const a = await x.enter(A, 'm1');
  await bs[0].no();   // 줄이 닫힌다
  let out = null; const waiting = x.enter(B, 'b9').then((r) => { out = r; });
  await bs[1].no(); await bs[2].no(); await settle(); assert.equal(out, null, '아직 판정 전(안에 대상이 있다)');
  await bs[3].no(); await bs[4].no(); await a.ok(); await waiting; assert.ok(out.why, '멈춘 뒤 나온다');
  const n = checks.length; assert.ok(n <= 2, `확인 ${checks}`); assert.ok((await x.enter(B, 'b10')).why); assert.equal(checks.length, n); await x.ok(A, 'm2');
  x.run.close();
});
test('코어 — 어느 표기로도 통한 적 없는 표기는 다른 표기가 통하고 있어도 한 대씩 들어간다(예전: 동시 수만큼 한꺼번에 거부)', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const x = coreRun(new Map(), { now: 1 }, { conc: 6 }); await x.ok(A, 'm0');
  const q = await crowd(x, B, ['b1', 'b2', 'b3', 'b4', 'b5', 'b6']); assert.equal(q.inside, 1); const all = await q.done('no'); assert.equal(all.filter((e) => !e.why).length, 3, '거부 셋에서 멈춘다');
  const w = await crowd(x, A, ['m1', 'm2', 'm3', 'm4']); assert.ok(w.inside >= 1); assert.equal((await w.done('ok')).filter((e) => e.why).length, 0, '맞는 표기는 모두'); x.run.close();
});
test('코어 — 틀린 표기의 거부는 맞는 표기로 통했던 VM 으로 확인한다: 그것이 통하면 그 표기만 멈추고, 그것도 거부하면 계정 전체를 끊는다(표기가 하나일 때와 같다)', { timeout: 30_000 }, async () => {
  for (const dead of [false, true]) {
    ACCT._resetAcctMemoryForTest(); const book = new Map(); const checks = []; const x = coreRun(book, { now: 1 }, { conc: 1, checks, bad: () => dead });
    await x.ok(A, 'm0'); for (const vm of ['m0', 'm1', 'm2']) await x.no(B, vm);
    assert.deepEqual(checks, [`${A}|m0`]); assert.deepEqual([...book].map(([id, r]) => `${id} ${ACCT.acctStopKind(r)}${ACCT.isOwnStop(r) ? ' 제것' : ''}`).sort(), dead ? [`X|${A} account`, `X|${B} account`] : [`X|${B} vc-only 제것`]); x.run.close();
  }
});
test('코어 — 한 실행이 두 표기를 쓸 때 다시 시도를 쓴 표지는 다시 시도한 표기의 기록에만 붙는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 40 * T }; const book = new Map(); book.set(`X|${B}`, { since: 1, at: 1, attempts: 1, reason: ACCT.acctReason('vc-only', '앞선 정지') });
  const x = coreRun(book, clock, { conc: 1 }); const C = 'svc@third.example';
  assert.equal(x.run.periodic('X', x.cr(B)).retry, true); await x.ok(A, 'm0'); await x.no(B, 'm1'); for (const vm of ['m2', 'm3', 'm4']) {
    const r = await x.enter(C, vm); assert.equal(typeof r.no, 'function', `${vm} — C 는 아직 들어간다`);
    if (vm === 'm4') book.set(`X|${C}`, { since: clock.now, at: clock.now, attempts: 1, reason: ACCT.acctReason('vc-only', '방금 다른 도구가 남긴 정지') });   // 그사이 다른 도구가 같은 정지를 남겼다
    await r.no();
  }
  assert.equal(ACCT.acctStopKind(book.get(`X|${C}`)), 'vc-only'); assert.equal(ACCT.isRetrySpent(book.get(`X|${C}`)), false, 'C 는 아직 한 번 다시 볼 수 있다'); x.run.close();
});
test('코어 — 다른 도구(다른 정지 기록)에서도 멈춘 표기만 30분 식힌다 · 맞는 표기는 그대로 돈다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 40 * T }; const x = coreRun(new Map(), clock, { conc: 1 });
  await x.ok(A, 'm0'); for (const vm of ['m1', 'm2', 'm3']) await x.no(B, vm); x.run.close(); clock.now += 5 * T;
  const y = coreRun(new Map(), clock, { conc: 1 }); assert.equal((await y.enter(B, 'm4')).why, 'vc-cool'); await y.ok(A, 'm4');
  clock.now += 30 * T; const r = await y.enter(B, 'm4'); assert.equal(typeof r.no, 'function', '식힘 뒤에는 시도한다'); await r.no(); y.run.close();
});
/* ══════════════════ 반증이 찾은 것(2026-12-24 — 1 ~ 3판이 깨진 장면) ══════════════════ */
const C1 = 'svc@corp.example'; const settle = () => new Promise((r) => { setTimeout(r, 15); });
/** 함께 들어가려는 대상 여럿 — 지금 안에 든 것만 돌려준다(나머지는 줄 · 문에서 기다리는 채). done 으로 끝낸다. */
async function crowd(x, u, vms, vc = 'X') {
  const got = []; for (const vm of vms) x.enter(u, vm, vc).then((e) => { got.push(e); }); await settle();
  return { inside: got.filter((e) => !e.why).length, async done(how) { for (let i = 0; i < vms.length; i++) { while (got.length <= i) await settle(); if (!got[i].why) await got[i][how](); } return got; } };
}
test('통하다가 거부로 바뀐 표기는 그 표기만 멈춘다 — 같은 vCenter 의 맞는 표기는 계속 돈다 · 다른 vCenter 의 그 표기 후보가 거부해도 계정 전체를 끊지 않는다', { timeout: 30_000 }, async () => {
  for (const two of [false, true]) {
    ACCT._resetAcctMemoryForTest(); const clock = { now: 40 * T }; const book = new Map(); let bad = false; const checks = []; const x = coreRun(book, clock, { conc: 4, checks, bad: (u) => bad && u === C1 });
    await x.ok(C1, 'm0'); await x.ok(A, 'm1'); if (two) await x.ok(C1, 'y2', 'Y');   // 가장 최근 후보가 다른 vCenter 의 C
    bad = true; for (let i = 0; i < 3; i++) { await x.no(C1, `c${i}`); if (!two && i < 2) await x.ok(A, `a${i}`); }
    assert.ok((await x.enter(C1, 'c9')).why, '그 표기는 멈춘다'); for (let i = 5; i < 9; i++) await x.ok(A, `a${i}`);
    for (const [id, r] of book) assert.ok(id.endsWith(C1) && ACCT.isOwnStop(r), `기록 ${id} ${r.reason} — 확인 ${checks}`); assert.ok(book.size >= 1); x.run.close(); clock.now += 11 * T;
    const y = coreRun(book, clock, { conc: 4 }); assert.equal(y.run.periodic('X', y.cr(A)).skip, false); await y.ok(A, 'a1'); assert.equal(y.run.periodic('X', y.cr(C1)).skip, true); y.run.close();
  }
});
test('한 표기의 거부는 다른 표기의 대상을 하나씩 돌게 하지 않는다 — VM 마다 표기가 다른 로컬 계정(`서버\\administrator`)도 동시 수 그대로', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const x = coreRun(new Map(), { now: 1 }, { conc: 4 }); const H = (i) => `host${i}\\administrator`;
  await x.ok(H(0), 'm0'); await x.no(H(5), 'm5'); await x.ok(H(6), 'm6');
  const got = []; const ps = [7, 8, 9, 10].map((i) => x.enter(H(i), `m${i}`).then((e) => { got.push(e); })); await settle(); assert.equal(got.length, 4, '넷이 함께'); await Promise.all(ps); for (const e of got) await e.ok(); x.run.close();
  // 같은 표기 안에서는 거부가 나면 하나씩 · 그 표기가 통하면 다시 넓어진다
  ACCT._resetAcctMemoryForTest(); const z = coreRun(new Map(), { now: 1 }, { conc: 4 }); await z.ok(A, 'm0', 'Y'); await z.no(A, 'm1'); await z.ok(B, 'b1', 'Z');
  const q = await crowd(z, A, ['n1', 'n2', 'n3'], 'Y'); assert.equal(q.inside, 1, '거부한 표기는 하나씩(다른 표기의 통함으로 넓어지지 않는다)'); await q.done('ok');
  const w = await crowd(z, A, ['n4', 'n5', 'n6'], 'Y'); assert.equal(w.inside, 3, '그 표기가 통한 뒤'); await w.done('ok'); z.run.close();
});
test('표기가 하나면 예전과 같다 — 오래 도는 실행이 붙은 채 30분이 지난 다시 시도는 첫 거부에 멈추지 않는다(셈을 새로 센다)', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 40 * T }; const book = new Map(); const r0 = coreRun(book, clock); await r0.ok(A, 'y1', 'Y');
  for (let i = 0; i < 3; i++) await r0.no(A, `b${i}`); assert.equal((await r0.enter(A, 'b3')).why, 'vc-stopped'); clock.now += 31 * T;
  const r1 = coreRun(book, clock); assert.equal(r1.run.periodic('X', r1.cr(A)).retry, true); await r1.no(A, 'b9'); for (let i = 1; i < 4; i++) await r1.ok(A, `m${i}`);
  r1.run.close(); r0.run.close(); assert.equal(book.size, 0, '통하면 기록이 풀린다');
});
test('다시 시도는 한 번에 하나 — 여러 실행이 함께 와도 거부 하나에서 멈추고 표지를 남긴다 · 그동안 맞는 표기는 돈다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 40 * T }; const book = new Map(); const x = coreRun(book, clock); await x.ok(A, 'a0'); for (let i = 1; i < 4; i++) await x.no(B, `c${i}`); x.run.close(); clock.now += 37 * T;
  const a = coreRun(book, clock); await a.ok(A, 'a1'); const cs = Array.from({ length: 3 }, () => coreRun(book, clock, { conc: 6 }));
  for (const c of cs) assert.equal(c.run.periodic('X', c.cr(B)).retry, true);
  const gs = await Promise.all(cs.map((c, k) => crowd(c, B, [0, 1, 2, 3, 4, 5].map((i) => `d${k}-${i}`)))); assert.equal(gs.reduce((n, g) => n + g.inside, 0), 1, '안에 든 수'); await a.ok(A, 'a2');
  const all = (await Promise.all(gs.map((g) => g.done('no')))).flat(); assert.equal(all.filter((e) => !e.why).length, 1, '다시 시도의 거부 합'); assert.equal(ACCT.isRetrySpent(book.get(`X|${B}`)), true);
  await a.ok(A, 'a3'); a.run.close(); for (const c of cs) c.run.close();
});
test('첫 거부 뒤 같은 틀린 표기로 차례로 시작한 실행 넷 — 맞는 표기가 사이사이 통해도 거부 합 3(예전 17)', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const book = new Map(); const clock = { now: 1 }; const a = coreRun(book, clock); await a.ok(A, 'a0'); const rs = Array.from({ length: 4 }, () => coreRun(book, clock));
  await rs[0].no(B, 'b0'); await a.ok(A, 'a1'); const gs = await Promise.all(rs.map((r, k) => crowd(r, B, [0, 1, 2, 3].map((i) => `b${k}-${i}`))));
  const all = (await Promise.all(gs.map((g) => g.done('no')))).flat(); assert.equal(1 + all.filter((e) => !e.why).length, 3); await a.ok(A, 'a2'); for (const r of [a, ...rs]) r.run.close();
});
test('어디서도 통한 적 없는 계정 · vCenter 하나 — 표기 둘의 거부를 합해 셋이면 그 vCenter 를 30분 쉰다(시도하지 않은 표기도) · 기록은 거부한 표기에만 · 쉰 뒤 맞는 표기가 통하면 그대로 돈다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 40 * T }; const book = new Map(); const x = coreRun(book, clock); await x.no(B, 'm0'); await x.no(B, 'm1'); await x.no(C1, 'm2');
  for (const u of [A, B, C1]) assert.ok((await x.enter(u, 'm3')).why, u); assert.equal(await x.why(A, 'y1', 'Y'), undefined, '다른 vCenter 는 돈다'); assert.deepEqual([...book.keys()].sort(), [`X|${B}`, `X|${C1}`].sort()); x.run.close();
  clock.now += 31 * T; const y = coreRun(book, clock); assert.equal(y.run.periodic('X', y.cr(A)).skip, false); await y.ok(A, 'm3'); await y.ok(A, 'm4'); for (const u of [B, C1]) assert.equal(y.run.periodic('X', y.cr(u)).retry, true, `${u} — 한 번 다시는 그 표기에 남아 있다`); y.run.close();
});
test('어디서도 통한 적 없는 계정 · vCenter 하나 — 같은 VM 을 두 표기가 거부하면 VM 은 하나로 세지만, 거부가 넷이면 계정을 30분 쉰다(다른 vCenter 가 다섯째가 되지 않게) · 쉰 뒤 맞는 표기는 돈다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 40 * T }; const book = new Map(); const x = coreRun(book, clock);
  await x.no(B, 'm0'); await x.no(B, 'm1'); await x.no(C1, 'm0'); await x.no(C1, 'm1'); for (const vc of ['X', 'Y']) for (const u of [A, B, C1]) assert.ok((await x.enter(u, 'm2', vc)).why, `${u} ${vc}`);
  x.run.close(); clock.now += 31 * T; const y = coreRun(book, clock); await y.ok(A, 'm2'); await y.ok(A, 'y1', 'Y'); await y.ok(A, 'm3'); y.run.close();
});
test('계정 확인 — 거부한 후보가 거부가 난 vCenter 의 것뿐이면 그 vCenter 의 일일 수 있다(다른 vCenter 의 후보를 보지 못했으면 판정 못 함) · 다른 vCenter 의 후보가 거부하면 계정 전체', { timeout: 30_000 }, async () => {
  for (const yLive of [false, true]) {
    ACCT._resetAcctMemoryForTest(); const book = new Map(); let bad = false; const checks = []; const x = coreRun(book, { now: 40 * T }, { conc: 1, checks, bad: () => bad, noSession: yLive ? [] : ['Y'] });
    await x.ok(A, 'y1', 'Y'); await x.ok(A, 'm1'); await x.ok(C1, 'm2'); bad = true; await x.no(A, 'b1'); await x.no(C1, 'b2'); await x.no(C1, 'b3');
    const kinds = [...new Set([...book.values()].map((r) => ACCT.acctStopKind(r)))]; assert.ok((await x.enter(A, 'y5', 'Y')).why); assert.equal(checks.length, 1, `확인 ${checks}`);
    // 판정 못 함 — 6시간 안에 통한 vCenter 에는 기록을 남기지 않는다(그 실행만 멈추고 30분 식힌다)
    assert.deepEqual(kinds, yLive ? ['account'] : [], `확인 ${checks}`); x.run.close();
  }
});
test('계정 확인 — 확인 호출은 두 번까지 · 첫 후보가 거부가 난 vCenter 의 것이면 다른 vCenter 의 후보로 가른다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const book = new Map(); let bad = false; const checks = []; const x = coreRun(book, { now: 40 * T }, { conc: 1, checks, bad: () => bad });
  for (const [u, vm, vc] of [[A, 'y0', 'Y'], [A, 'z0', 'Z'], [C1, 'x1', 'X']]) await x.ok(u, vm, vc);
  bad = true; await x.no(A, 'b1'); await x.no(C1, 'b2', 'Y'); await x.no(A, 'b3');
  assert.deepEqual(checks, [`${C1}|x1`, `${A}|z0`]); assert.ok([...book.values()].every((r) => ACCT.acctStopKind(r) === 'account') && book.size >= 3); x.run.close();
});
test('계정 확인 — 가르는 데 도움이 안 되는 후보에는 확인 호출을 보내지 않는다(도움이 될 후보의 세션이 없으면 판정 못 함)', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const book = new Map(); let bad = false; const checks = []; const x = coreRun(book, { now: 40 * T }, { conc: 1, checks, bad: () => bad, noSession: ['Y'] });
  await x.ok(A, 'y0', 'Y'); await x.ok(A, 'm1'); await x.ok(A, 'm2'); bad = true; for (const vm of ['b1', 'b2', 'b3']) await x.no(A, vm);
  assert.equal(checks.length, 1, `확인 ${checks}`); assert.equal((await x.enter(A, 'y5', 'Y')).why, 'tripped'); assert.ok(![...book.values()].some((r) => ACCT.acctStopKind(r) === 'account')); x.run.close();
});
test('실행 문 — 동시 수는 표기를 합쳐 하나로 세고, 기다리던 대상은 거부가 난 뒤에도 모두 들어간다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const x = coreRun(new Map(), { now: 40 * T }, { conc: 4 }); const tick = () => new Promise((r) => { setTimeout(r, 5); });
  await x.ok(A, 'm0'); await x.ok(B, 'y0', 'Y'); await x.ok(B, 'z0', 'Z'); let inside = 0; let max = 0; const log = [];
  const go = (u, vm, vc, how) => x.enter(u, vm, vc).then(async (h) => { assert.ok(!h.why, `${vm} ${h.why}`); inside += 1; max = Math.max(max, inside); log.push(vm); await tick(); inside -= 1; await h[how](); });
  await Promise.all([go(A, 'x1', 'X', 'ok'), go(A, 'x2', 'X', 'ok'), go(B, 'y1', 'Y', 'no'), go(B, 'z1', 'Z', 'ok'), go(B, 'z2', 'Z', 'end'), go(A, 'x3', 'X', 'ok'), go(B, 'z3', 'Z', 'ok'), go(A, 'x4', 'X', 'ok')]);
  assert.equal(max, 4, '표기가 둘이어도 동시 4'); assert.equal(log.length, 8); x.run.close();
});
test('실행 문 — 하나씩 도는 표기의 대상은 통하지 않아도(다른 오류로 끝나도) 한 대씩 이어서 들어간다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const x = coreRun(new Map(), { now: 40 * T }, { conc: 3 }); const tick = () => new Promise((r) => { setTimeout(r, 5); });
  for (const vc of ['X', 'Y', 'Z']) await x.ok(B, `${vc}0`, vc); await x.no(B, 'X1');
  const log = []; const hand = new Map(); const all = ['Y1', 'Z1', 'Y2', 'Z2'].map((vm) => x.enter(B, vm, vm[0]).then((h) => { log.push(vm); hand.set(vm, h); }));
  for (let i = 1; i <= 4; i++) { await tick(); assert.equal(log.length, i, `한 대씩 — ${log}`); await hand.get(log[i - 1]).end(); }
  await Promise.all(all); assert.deepEqual(log, ['Y1', 'Z1', 'Y2', 'Z2']); x.run.close();
});

test('기록 · 알림에는 진짜 vCenter 이름과 계정 키만 나간다(표기 장부의 열쇠가 새지 않는다) · 끊김은 예정에 있던 vCenter 마다 남고, 거부하지 않은 표기에는 30분 쉬는 기록만 남는다', { timeout: 30_000 }, async () => {
  const bare = (id) => !String(id).includes('\u0000');
  ACCT._resetAcctMemoryForTest(); const seen = []; const hooks = { onVcStop: (id, k) => { seen.push(id, k); }, onCut: (kind, id, k) => { seen.push(id, k); } }; const x = coreRun(new Map(), { now: 40 * T }, { conc: 1, bad: (u) => u === B, noSession: ['X', 'Y'], extra: { hooks, relogin: async (id) => { seen.push(id); return { session: { vc: id, logout: async () => {} } }; } } });
  await x.ok(A, 'y0', 'Y'); await x.ok(B, 'm0'); for (const vm of ['b1', 'b2', 'b3']) await x.no(B, vm); assert.ok(seen.length >= 2 && seen.every(bare), JSON.stringify(seen)); x.run.close();
  ACCT._resetAcctMemoryForTest(); const book = new Map(); const cr = (u) => ({ username: u, password: 'pw' }); const targets = ['X', 'Y', 'Z'].map((vc) => ({ vcenterId: vc, creds: cr(A) }));
  const planned = ACCT.planAccounts(targets, (t) => t.creds); const y = coreRun(book, { now: 40 * T }, { conc: 1, extra: { planned } });
  for (const [vm, vc] of [['x1', 'X'], ['x2', 'X'], ['y1', 'Y'], ['y2', 'Y']]) await y.no(A, vm, vc);
  assert.deepEqual([...book.keys()].sort(), [`X|${A}`, `Y|${A}`, `Z|${A}`]); assert.ok([...book.values()].every((r) => ACCT.acctStopKind(r) === 'account'));
  assert.ok((await y.enter(C1, 'z1', 'Z')).why, '새 표기도 30분은 쉰다'); const r = book.get(`Z|${C1}`); assert.ok(ACCT.isOtherStop(r) && ACCT.acctStopKind(r) === 'unconfirmed' && !ACCT.isRetrySpent(r), r.reason); y.run.close();
});
test('관리자 해제 — 끊긴 표기의 기록을 지우면 그 표기부터 다시 시작한다 · 다른 표기의 기록은 그대로 · 거부한 적 없는 표기는 30분 뒤 한 번 볼 수 있다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 40 * T }; const book = new Map(); const x = coreRun(book, clock, { conc: 1 }); await x.no(B, 'm0'); await x.no(C1, 'm1'); await x.no(B, 'y0', 'Y'); await x.no(C1, 'y1', 'Y'); assert.ok((await x.enter(A, 'm2')).why); x.run.close();
  assert.deepEqual([B, C1].map((u) => ACCT.acctStopKind(book.get(`X|${u}`))), ['account', 'account']); clock.now += 45 * T;
  const y = coreRun(book, clock, { conc: 1 }); assert.equal(y.run.periodic('X', y.cr(A)).skip, false, '거부한 적 없는 표기');
  book.delete(`X|${B}`); assert.equal(y.run.periodic('X', y.cr(C1)).skip, true, '다른 표기의 기록은 그대로'); assert.equal(y.run.periodic('X', y.cr(B)).skip, false, '지운 표기는 다시'); y.run.close();
});
test('끊김 기록을 여러 표기가 나눠 쓰는 자리(작업 무리)에는 한 번만 쓴다 — 다른 표기의 작업이 뒤늦게 볼 때마다 시각이 새로워지면 식힘이 늘어난다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 40 * T }; const book = new Map(); const x = coreRun(book, clock, { conc: 1, shared: true }); for (const [u, vm, vc] of [[B, 'm0', 'X'], [B, 'm1', 'X'], [B, 'y0', 'Y'], [B, 'y1', 'Y']]) await x.no(u, vm, vc);
  const at0 = book.get('X|무리').at; clock.now += 20 * T; assert.ok((await x.enter(A, 'm5')).why); x.run.close(); assert.equal(book.get('X|무리').at, at0);
});
test('VM 마다 표기가 달라 표기 장부가 상한을 넘어도 거부가 있는 장부는 덜어내지 않는다 — 그 표기의 거부가 기록 없이 사라지지 않는다 · 줄이 길어지지 않는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const book = new Map(); const x = coreRun(book, { now: 1 }, { conc: 4 }); await x.ok(A, 'm0'); await x.no(B, 'b0'); await x.no(B, 'b1');
  for (let i = 0; i < ACCT.OWN_MAX + 50; i++) await x.ok(`h${i}\\svc`, `v${i}`, `V${i % 5}`); await x.no(B, 'b2'); const r = book.get(`X|${B}`); assert.equal(ACCT.acctStopKind(r), 'vc-only'); assert.equal(ACCT.isOwnStop(r), true); await x.ok(A, 'm1'); x.run.close();
});
test('표기가 하나면 표기 장부가 없다 · 둘째 표기가 나타나면 첫 표기의 장부는 그때까지의 일을 그대로 이어받는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const book = new Map(); const x = coreRun(book, { now: 40 * T }, { conc: 1 }); const own = (u) => ACCT._ownLedgerForTest({ username: u, password: 'pw' });
  await x.ok(A, 'y0', 'Y'); await x.no(A, 'm0'); await x.no(A, 'm1'); assert.equal(own(A), null); assert.equal(ACCT.spellingUnseen(x.cr(A)), false); assert.equal(ACCT.spellingUnseen(x.cr(B)), true);
  await x.ok(C1, 'c0'); assert.equal(own(A).consec, 2, '첫 표기의 거부 둘을 이어받는다'); assert.equal(own(C1).consec, 0); assert.equal(own(C1).anyOk, true);
  await x.no(A, 'm2'); assert.ok(own(A).consec >= 3 || book.has(`X|${A}`), '셋째에서 판정한다'); await x.ok(C1, 'c1'); x.run.close();
});
test('표기 하나로 이미 다시 시도까지 다 쓴 계정(합 다섯 · 통한 적 없음) — 새 표기로 적어 넣어도 주기 실행이 여섯째를 두드리지 않는다 · 수동은 된다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const book = new Map(); const clock = { now: 40 * T }; let x = coreRun(book, clock, { conc: 1 });
  for (let i = 0; i < 3; i++) await x.no(A, `m${i}`); x.run.close(); clock.now += 31 * T;
  x = coreRun(book, clock, { conc: 1 }); assert.equal(x.run.periodic('X', x.cr(A)).retry, true); await x.no(A, 'm3'); x.run.close(); clock.now += 31 * T;
  x = coreRun(book, clock, { conc: 1 }); await x.no(A, 'n0', 'Y'); x.run.close(); clock.now += 31 * T;
  x = coreRun(book, clock, { conc: 1 }); assert.equal((await x.enter(C1, 'k0', 'Z')).why, 'acct-stopped'); x.run.close();
  const m0 = coreRun(book, clock, { conc: 1, extra: { manual: true } }); assert.match(String((await m0.enter(C1, 'k0', 'Z')).why), /cool/, '방금 남긴 기록의 식힘 30분(예전과 같다)'); m0.run.close(); clock.now += 31 * T;
  const m = coreRun(book, clock, { conc: 1, extra: { manual: true } }); await m.ok(C1, 'k0', 'Z'); m.run.close();
});
test('수동 실행의 거부는 주기의 합 상한에 들지 않는다 — 사람이 틀린 표기로 다섯 번 눌렀어도 새로 적은 표기의 주기는 한 번 볼 수 있다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const book = new Map(); const clock = { now: 40 * T }; const run = (manual) => coreRun(book, clock, { conc: 1, extra: { manual } });
  let x = run(true); for (let i = 0; i < 3; i++) await x.no(A, `m${i}`); x.run.close(); clock.now += 31 * T;
  x = run(true); await x.no(A, 'm3'); x.run.close(); clock.now += 31 * T; x = run(true); await x.no(A, 'n0', 'Y'); x.run.close(); clock.now += 31 * T;
  x = run(false); assert.equal((await x.enter(A, 'z0', 'Z')).why, 'acct-stopped'); await x.ok(C1, 'k0', 'W'); x.run.close();
});
test('다른 표기의 작업에 적는 사유 — 원래 사유의 끝(장비가 한 말)만 옮기고 머리 · 표지의 조각을 남기지 않는다', () => {
  for (const [kind, spent, want] of [['vc-only', true, 'vc-only'], ['unconfirmed', true, 'unconfirmed'], ['unconfirmed', false, 'unconfirmed'], ['confirmed', false, 'unconfirmed'], ['nobasis', false, 'unconfirmed']]) {
    const r = ACCT.otherSpellingReason(ACCT.acctReason(kind, '업로드 실패 — 계정 확인', spent)); assert.ok(r.endsWith(`${ACCT.OTHER_MARK} — 업로드 실패 — 계정 확인`), r); assert.equal(ACCT.acctStopKind({ reason: r }), want); assert.equal(ACCT.isRetrySpent({ reason: r }), false); assert.equal(r.split('(').length, r.split(')').length, r);
  }
  assert.equal(ACCT.otherSpellingReason(ACCT.acctReason('vc-only', 'x', false, ACCT.OWN_MARK)), null); assert.equal(ACCT.otherSpellingReason(ACCT.acctReason('vc-only', 'x', false, ACCT.OTHER_MARK)), null);
});
test('계정 확인 — 이미 거부가 이어지던 다른 표기의 후보는 근거가 못 된다: 그 후보가 거부해도 맞는 표기의 계정을 끊지 않는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const book = new Map(); const clock = { now: 40 * T }; const checks = []; let cBad = false; const x = coreRun(book, clock, { conc: 1, checks, bad: (u) => u === C1 && cBad });
  for (const vc of ['X', 'Y']) for (let i = 0; i < 4; i++) { await x.ok(A, `${vc}m${i}`, vc); await x.ok(C1, `${vc}m${i}`, vc); }
  cBad = true; for (const v of ['c1', 'c2', 'c3']) await x.no(C1, v); assert.ok((await x.enter(C1, 'c4')).why, 'C 는 멈춘다'); const n = checks.length;
  for (const v of ['b1', 'b2', 'b3']) await x.no(A, v); assert.ok(checks.slice(n).every((c) => c.startsWith(A)), `A 의 거부는 A 의 후보로 확인한다 — ${checks}`);
  for (const [id, r] of book) assert.ok(id.endsWith(C1), `${id} ${r.reason}`); assert.equal(await x.why(A, 'Xm9'), undefined); assert.equal(await x.why(A, 'Ym9', 'Y'), undefined); x.run.close();
});
test('계정 확인 — 거부가 이어지는 표기의 후보보다 거부 없는 표기의 후보가 먼저 · 거부 없는 표기가 둘이면 늦게 통한 쪽', { timeout: 30_000 }, async () => {
  for (const [name, seedOk, want] of [['거부 없는 표기 먼저', [[C1, 'c1'], [B, 'b7'], [B, 'b8']], `${C1}|c1`], ['늦게 통한 쪽', [[A, 'a1'], [C1, 'c1']], `${C1}|c1`], ['늦게 통한 쪽(반대 차례)', [[C1, 'c1'], [A, 'a1']], `${A}|a1`]]) {
    ACCT._resetAcctMemoryForTest(); const clock = { now: 40 * T }; const checks = []; const x = coreRun(new Map(), clock, { conc: 1, checks }); for (const [u, vm] of seedOk) { await x.ok(u, vm); clock.now += 1; }
    for (const vm of ['r1', 'r2', 'r3']) await x.no(B, vm); assert.equal(checks[0], want, `${name} — ${checks}`); x.run.close();
  }
});
test('계정 확인 — 비밀번호가 정말 바뀌면 표기 · vCenter 가 여럿이어도 두 후보로 가려 끊는다(거부 셋 + 확인 둘 · 그 뒤 네 회차 거부 0)', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const book = new Map(); const clock = { now: 40 * T }; const checks = []; let dead = false; let n = 0; const opt = { conc: 1, checks, bad: () => dead }; const s = coreRun(book, clock, opt);
  await s.ok(C1, 'xm0', 'X'); for (const vc of ['Y', 'Z', 'X', 'W']) for (const i of [1, 2]) await s.ok(A, `${vc}m${i}`, vc);
  s.run.close(); dead = true; clock.now += 40 * T;
  for (let r = 0; r < 4; r++) { const t = coreRun(book, clock, opt); for (const [u, vc] of [[A, 'Y'], [A, 'Z'], [C1, 'X'], [A, 'W'], [A, 'Z']]) { if (t.run.periodic(vc, t.cr(u)).skip) continue; const e = await t.enter(u, `n${r}${n}`, vc); if (e.why) continue; n += 1; await e.no(); } t.run.close(); clock.now += 35 * T; }
  assert.equal(n + checks.length, 5, `거부 ${n} · 확인 ${checks}`); assert.ok([...book.values()].every((r) => ACCT.acctStopKind(r) === 'account'));
});
test('계정 확인 — 전부터 따로 거부가 있던 표기의 후보는 맨 뒤이고 그 거부는 근거가 아니다: 정말 바뀐 계정은 남은 표기의 후보로 가려 끊고, 그 후보밖에 없으면 판정 못 함(30분 쉼)이다', { timeout: 30_000 }, async () => {
  for (const [onlyC, who] of [[false, A], [true, A], [true, B]]) {   // B — 거부를 부른 표기에 통했던 VM 이 하나도 없을 때도 C 의 거부로 정하지 않는다
    ACCT._resetAcctMemoryForTest(); const book = new Map(); const checks = []; let bad = false; const x = coreRun(book, { now: 40 * T }, { conc: 1, checks, bad: () => bad, noSession: onlyC ? ['Y'] : [] });
    for (const vc of ['V', 'W']) await x.ok(C1, `${vc}1`, vc); await x.no(C1, 'V2', 'V'); await x.ok(A, 'y1', 'Y'); bad = true;   // C 의 거부 하나는 이번 의심 전의 것(그 뒤 계정이 깨끗하게 통했다)
    for (const vm of ['b1', 'b2', 'b3']) await x.no(who, vm);
    if (onlyC) assert.ok(checks.length > 0 && checks.every((c) => c.startsWith(C1)), `전제 ${checks}`); else assert.deepEqual(checks, [`${A}|y1`]);
    assert.deepEqual([...new Set([...book.values()].map((r) => ACCT.acctStopKind(r)))].includes('account'), !onlyC, `${onlyC} ${who} ${JSON.stringify([...book])}`); x.run.close();
  }
});
test('계정 확인 — 표기의 판정은 계정의 판정을 기다린다: 다른 표기의 대상이 안에 있는 동안 확인을 먼저 보내지 않고, 정말 바뀐 계정이면 확인은 하나로 끝난다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const book = new Map(); const checks = []; let bad = false; const x = coreRun(book, { now: 40 * T }, { conc: 4, checks, bad: () => bad });
  await x.ok(A, 'y1', 'Y'); await x.ok(C1, 'z1', 'Z'); await x.ok(A, 'x1'); bad = true;
  const a = await x.enter(A, 'x2'); const cs = []; for (const vm of ['c1', 'c2', 'c3']) cs.push(await x.enter(C1, vm)); for (const c of cs) await c.no();
  assert.equal(checks.length, 0, `안에 다른 표기의 대상이 있다 — ${checks}`); await a.no(); assert.equal(checks.length, 1, `확인 ${checks}`);
  assert.ok([...book.values()].some((r) => ACCT.acctStopKind(r) === 'account')); x.run.close();
});
test('판정 못 함의 기록 — 거부하지 않은 표기의 오래된 기록에는 ‘다시 시도해도 거부’ 를 달지 않는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 40 * T }; const book = new Map([[`X|${A}`, { since: 0, at: 0, attempts: 1, reason: ACCT.acctReason('unconfirmed', '거부') }]]); const x = coreRun(book, clock, { conc: 1, noSession: ['W', 'X'] });
  assert.equal(x.run.periodic('X', x.cr(A)).retry, true); await x.why(A, 'xa'); await x.ok(C1, 'w0', 'W'); for (const vm of ['c1', 'c2', 'c3']) await x.no(C1, vm);
  assert.deepEqual(Object.fromEntries([...book].map(([id, r]) => [id, `${ACCT.acctStopKind(r)}${ACCT.isRetrySpent(r) ? '·표지' : ''}`])), { [`X|${A}`]: 'unconfirmed', [`X|${C1}`]: 'unconfirmed' }); x.run.close();
});
test('바뀐 표기는 제 후보로 확인해 멈추고(수동 회복까지 거부 0), 아직 통한 적 없던 vCenter 의 맞는 표기는 30분 뒤 돈다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const book = new Map(); const clock = { now: 40 * T }; let cBad = false; const opt = { conc: 1, bad: (u) => u === C1 && cBad, noSession: ['Z'] }; const x = coreRun(book, clock, opt);
  for (let i = 0; i < 3; i++) { await x.ok(A, `z${i}`, 'Z'); await x.ok(C1, `x${i}`); await x.ok(C1, `y${i}`, 'Y'); } await x.why(A, 'xa'); await x.why(A, 'ya', 'Y'); cBad = true;   // A 는 X · Y 에서 아직 통한 적 없다(다른 오류로 끝남)
  let n = 0; const tryC = async (r, vm, vc) => { const e = r.run.periodic(vc, r.cr(C1)).skip ? { why: '기록' } : await r.enter(C1, vm, vc); if (e.why) return; n += 1; await e.no(); };
  for (let i = 0; i < 5; i++) await tryC(x, `n${i}`, 'X'); x.run.close(); assert.ok(n <= 3, `처음 ${n}`); const first = n;
  for (let k = 0; k < 4; k++) { clock.now += 31 * T; const z = coreRun(book, clock, opt); await tryC(z, `q${k}`, 'X'); await tryC(z, `r${k}`, 'Y'); for (const vc of ['X', 'Y', 'Z']) { assert.equal(z.run.periodic(vc, z.cr(A)).skip, false, `맞는 표기 ${vc} ${k}`); await z.ok(A, `z${k}`, vc); } z.run.close(); }
  assert.ok(n <= first + 1, `다시 시도까지 ${n}`);
});
/* ══════════════════ 반증 4차 — 기다리는 대상이 영영 멈추던 길(실행이 끝나지 않음) · 다른 표기의 조용한 변경 ══════════════════ */
test('두 표기가 겹쳐 돌아도 도구의 실행은 반드시 끝난다 — 확인이 긴 세계에서 둘째 표기가 아무 때나 나타나는 무작위 장면(고치기 전: 1,000장면에 열)', { timeout: 60_000 }, async () => {
  const C2 = 'svc@corp.example';
  for (let seed = 1; seed <= 600; seed++) {
    ACCT._resetAcctMemoryForTest(); let v = seed * 313 + 7; const pr = () => { v = (v * 48271) % 2147483647; return v / 2147483647; }; for (let i = 0; i < 8; i++) pr();
    const p = 0.1 + pr() * 0.35; const vcs = ['X', 'Y', 'Z'].slice(0, 2 + Math.floor(pr() * 2)); const perVc = 20; const ex = new Set();   // 두 표기가 다 맞는데 일부 VM 만 이 계정을 받지 않는다
    for (const vc of vcs) for (let i = 0; i < perVc; i++) if (pr() < p) ex.add(`${vc}-m${i}`);
    const s = makeSim(ACCT, seed, { vmStops: false, checkMs: () => 1 + Math.floor(pr() * 3000), ok: (sp, vc, vm) => !ex.has(vm), check: async (x) => { if (ex.has(x.moref)) throw authE(); return true; } });
    const tool = (spelling, name, startDelay) => () => s.tool({ spelling, vcs, perVc, conc: 1 + Math.floor(pr() * 4), gname: 'g0', name, startDelay, dur: (x) => 200 + x % 1500 });
    await s.runAll([tool(A, 'a1', 0), tool(A, 'a2', Math.floor(pr() * 3000)), tool(C2, 'c', Math.floor(pr() * 25000))]);   // 못 끝나면 '교착' 으로 던진다
  }
});
/** 확인 호출 하나를 붙잡아 두었다가 놓는 실행 — hold(n) 뒤 n 번째 확인만 기다린다. */
function heldRun({ bad = () => false } = {}) {
  let gate = null; const checks = []; const book = new Map(); const clock = { now: 1e12 };
  const x = coreRun(book, clock, { conc: 9, extra: { regIds: ['X', 'Y', 'Z'], validate: async (sc, vm, c) => { checks.push(`${c.username}|${vm}`); if (gate && --gate.n === 0) await gate.p; if (bad(c.username, vm)) throw authE(); return true; } } });
  return { x, checks, book, clock, hold: (n) => { let open; gate = { n, p: new Promise((r) => { open = r; }) }; return open; } };
}
const soon = (p, what) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(`영영 기다림 — ${what}`)), 1500); })]).finally(() => clearTimeout(t)); };
test('표기 장부가 확인 중일 때 같은 표기의 다른 vCenter 가 문턱에 닿으면 — 확인이 끝난 뒤 그것도 정한다(고치기 전: 그 vCenter 에서 기다리던 대상이 영영 멈춤)', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const { x, checks, hold } = heldRun(); const C2 = 'svc@corp.example';
  for (const [u, vm, vc] of [[A, 'x0', 'X'], [A, 'y0', 'Y'], [C2, 'x9', 'X'], [A, 'x8', 'X']]) await x.ok(u, vm, vc);
  const c = x.cr(A); const seat = async (vm, vc) => { const g = x.run.gateOf(c); const rel = await x.run.acquire(g, vc); return async () => { x.run.begin(g, vc, c); await x.run.reject(g, vc, '거부', vm); await x.run.end(g, vc); rel(); }; };
  const xs = []; for (const v of ['x1', 'x2', 'x3']) xs.push(await seat(v, 'X')); const ys = []; for (const v of ['y1', 'y2', 'y3']) ys.push(await seat(v, 'Y'));   // 여섯이 이미 자리를 얻었다
  const open = hold(3); await xs[0](); await xs[1](); const last = xs[2](); await settle(); assert.equal(ACCT._ownLedgerForTest(c).state, 'confirming', `전제 — 표기 장부가 확인 중(${checks})`);
  for (const f of ys) await f();
  const w = Promise.all(['y4', 'y5'].map((v) => x.ok(A, v, 'Y'))); open(); await last; await soon(w, 'Y 의 대상'); x.run.close();
});
for (const [fails, late] of [[false, false], [true, false], [false, true], [true, true]]) {   // late — 셋째 거부 때 다른 대상이 안에 있어, 확인은 그 대상이 끝날 때 돈다
  test(`계정 장부가 vCenter 를 확인하는 동안 둘째 표기가 나타나면 — 첫 표기의 장부도 그 vCenter 를 정한다(확인이 ${fails ? '거부' : '통함'}${late ? ' · 끝난 대상이 부른 확인' : ''})`, { timeout: 30_000 }, async () => {
    ACCT._resetAcctMemoryForTest(); const { x, checks, hold } = heldRun({ bad: (u, vm) => fails && vm === 'x0' }); const C2 = 'svc@corp.example';
    await x.ok(A, 'x0', 'X'); await x.ok(A, 'y0', 'Y'); await x.no(A, 'x1', 'X'); await x.ok(A, 'y1', 'Y'); await x.no(A, 'x2', 'X'); await x.ok(A, 'y2', 'Y');   // Y 가 통해 계정 셈은 지워지고 X 의 셈만 찬다
    const wide = late ? await x.enter(A, 'y3', 'Y') : null; const open = hold(1);
    const third = late ? x.no(A, 'x3', 'X').then(() => wide.end()) : x.no(A, 'x3', 'X'); await settle(); assert.equal(checks.length, 1, '전제 — X 를 확인하는 중'); const other = late ? x.run.gateOf(x.cr(C2)) : x.ok(C2, 'y9', 'Y'); await settle(); open(); await third; await other;   // late — 둘째 표기는 나타나기만 한다(식힘 등으로 들어가지 않은 작업)
    const e = await soon(x.enter(A, 'x5', 'X'), 'X 의 대상'); if (fails) assert.ok(e.why, 'X 만 멈춘다'); else { assert.equal(typeof e.ok, 'function', '통했으면 다시 들어간다'); await e.ok(); }
    await soon(x.ok(A, 'y5', 'Y'), 'Y 의 대상'); assert.deepEqual([...ACCT._ownLedgerForTest(x.cr(A)).due.vcs], []); x.run.close();
  });
}
test('맞는 표기가 한 vCenter 에서만 거부될 때 다른 표기가 조용히 바뀌어 있으면 — 그 표기의 후보가 거부해도 맞는 표기로 한 번 더 확인하고 다른 vCenter 는 계속 돈다(고치기 전: 수동 회복까지 전부 멈춤)', { timeout: 30_000 }, async () => {
  const C2 = 'svc@corp.example';
  for (const dead of [false, true]) {   // dead — 계정이 정말 바뀜: 맞던 표기의 후보도 거부하면 예전처럼 계정 전체를 끊는다
    ACCT._resetAcctMemoryForTest(); const clock = { now: 40 * T }; const book = new Map(); const checks = []; let flip = false; const bad = (u) => flip && (u === C2 || dead); const x = coreRun(book, clock, { conc: 1, checks, bad });
    for (const [u, k] of [[A, 'a'], [C2, 'c']]) for (const vc of ['V', 'W']) await x.ok(u, `${vc}${k}`, vc); clock.now += 5 * T; await x.ok(A, 'Va2', 'V'); await x.ok(A, 'Wa2', 'W'); flip = true;
    for (const vm of ['m1', 'm2', 'm3']) await x.no(A, vm, 'X');
    const why = [await x.why(A, 'Va3', 'V'), await x.why(A, 'Wa3', 'W')]; assert.ok(checks.some((y) => y.startsWith(C2)) && checks.some((y) => y.startsWith(A)), `${checks}`);
    if (dead) assert.deepEqual(why, ['tripped', 'tripped']); else { assert.deepEqual(why, [undefined, undefined], '다른 vCenter 는 그대로 돈다'); assert.ok(![...book.keys()].some((id) => /^[VW]/.test(id)), [...book.keys()].join(' ')); }
    assert.equal(await x.why(A, 'm4', 'X'), dead ? 'tripped' : 'vc-stopped'); x.run.close();
  }
});
test('위의 확인이 통하면 다른 표기만 거부한 vCenter 는 멈추지 않는다 — 맞는 표기의 후보가 같은 vCenter 에만 있어도 묻는다', { timeout: 30_000 }, async () => {
  const C2 = 'svc@corp.example';
  for (const [where, aAt] of [['X', 'X'], ['V', 'V'], ['V', 'W']]) {   // where — 다른 표기가 통했던 곳(그 뒤 조용히 바뀜) · aAt — 맞는 표기가 통했던 곳 · 거부는 모두 X 에서
    ACCT._resetAcctMemoryForTest(); const checks = []; let flip = false; const book = new Map(); const x = coreRun(book, { now: 40 * T }, { conc: 1, checks, bad: (u) => flip && u === C2 });
    await x.ok(C2, 'c1', where); await x.ok(A, 'a1', aAt); flip = true; for (const vm of ['m1', 'm2', 'm3']) await x.no(A, vm, 'X');
    const name = `다른 표기 ${where} · 맞는 표기 ${aAt} · 확인 ${checks} · 기록 ${[...book.keys()]}`; assert.equal(checks[0], `${C2}|c1`, name); assert.ok(checks.includes(`${A}|a1`), name);
    for (const vc of new Set([where, aAt])) assert.equal(await x.why(A, 'n1', vc), undefined, `${vc} — ${name}`); if (aAt !== 'X') assert.equal(await x.why(A, 'n2', 'X'), 'vc-stopped', name); x.run.close();
  }
});
test('기록 — 다른 표기 때문에 쉬게 하는 무른 기록은 그 표기가 이미 가진 정지 기록을 덮지 않는다(덮으면 틀린 표기가 다시 시도를 돌려받는다)', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 100 * T }; const book = new Map(); let dead = false; const x = coreRun(book, clock, { conc: 1, bad: () => dead });
  const mine = { since: 1, at: 1, attempts: 1, reason: ACCT.acctReason('vc-only', '앞선 정지', true, ACCT.OWN_MARK) }; book.set(`X|${B}`, { ...mine });
  await x.ok(A, 'm0'); dead = true; for (const vm of ['m1', 'm2', 'm3']) await x.no(A, vm);   // 계정이 정말 바뀌었다 — 확인까지 거부
  assert.equal(ACCT.acctStopKind(book.get(`X|${A}`)), 'account'); assert.ok(await x.why(B, 'b1'), 'B 도 쉰다'); assert.deepEqual(book.get(`X|${B}`), mine, 'B 의 기록은 그대로');
  assert.ok(await x.why(B, 'b2', 'Y')); assert.ok(ACCT.isOtherStop(book.get(`Y|${B}`)), '기록이 없던 자리에는 무른 기록'); x.run.close();
});
test('재시작 뒤 — 한 실행이 두 표기를 쓸 때 틀린 표기만의 끊김 기록은 맞는 표기를 쉬게 하지 않는다 · 계정의 기록은 둘 다 쉬게 한다', { timeout: 30_000 }, async () => {
  for (const own of [true, false]) {
    ACCT._resetAcctMemoryForTest(); const clock = { now: 100 * T }; const book = new Map(); const x = coreRun(book, clock, { conc: 1, extra: { regIds: ['X', 'Y'] } });
    book.set(`Y|${B}`, { since: clock.now - 5 * T, at: clock.now - 5 * T, attempts: 1, reason: ACCT.acctReason('unconfirmed', '앞선 끊김', false, own ? ACCT.OWN_MARK : '') });
    assert.equal(await x.why(B, 'b1'), 'acct-cool'); assert.equal(await x.why(A, 'm1'), own ? undefined : 'acct-cool', own ? '그 표기만의 것' : '계정의 것'); x.run.close();
  }
});
/* ══════════════════ 변이가 드러낸 빈 자리 ══════════════════ */
test('주기 판단은 그 표기만의 굳은 끊김도 본다 — 기록이 없는 vCenter 에서도 그 표기의 작업을 미리 건너뛰고, 맞는 표기는 그대로', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 100 * T }; const book = new Map(); let flip = false; const x = coreRun(book, clock, { conc: 1, bad: (u) => flip && u === B });
  for (const vc of ['X', 'Y']) { await x.ok(A, `${vc}a`, vc); await x.ok(B, `${vc}b`, vc); } flip = true; for (const vm of ['m1', 'm2', 'm3']) { await x.no(B, vm); await x.ok(A, `${vm}a`); }
  assert.equal(ACCT._ownLedgerForTest(x.cr(B)).cut?.hard, true, '전제 — B 만 굳게 끊겼다'); x.run.close(); clock.now += 40 * T;
  const y = coreRun(book, clock, { conc: 1 }); const v = y.run.periodic('W', y.cr(B)); assert.equal(v.skip, true); assert.equal(v.kind, 'account'); assert.equal(y.run.periodic('W', y.cr(A)).skip, false); y.run.close();
});
test('둘째 표기가 나타나기 전부터 기다리던 대상도 제 표기의 장부 자리를 쥐고 들어간다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const x = coreRun(new Map(), { now: 100 * T }, { conc: 1 }); await x.ok(A, 'm0'); const first = await x.enter(A, 'm1'); let second = null; const w = x.enter(A, 'm2').then((e) => { second = e; });
  await settle(); assert.equal(second, null, '전제 — 자리를 기다린다'); x.run.gateOf(x.cr(B)); await first.ok(); await w; assert.equal(ACCT._ownLedgerForTest(x.cr(A)).active, 1); await second.ok(); assert.equal(ACCT._ownLedgerForTest(x.cr(A)).active, 0); x.run.close();
});
test('장부가 많아 덜어낼 때 — 계정 장부는 깨끗해도 한 표기의 거부가 이어지는 계정은 남긴다', { timeout: 60_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 100 * T }; const x = coreRun(new Map(), clock, { conc: 1 }); await x.ok(A, 'm0'); for (const vm of ['m1', 'm2', 'm3']) await x.no(B, vm); await x.ok(A, 'm0'); x.run.close();
  assert.equal(ACCT._ownLedgerForTest(x.cr(B)).D.size, 1, '전제'); const y = coreRun(new Map(), clock, { conc: 1 }); for (let i = 0; i < ACCT.LEDGERS_MAX + 5; i++) await y.ok(`user${i}`, 'm0');
  assert.equal(ACCT._ownLedgerForTest(x.cr(B))?.D.size, 1); y.run.close();
});
test('거부 전에 들어간 대상의 늦은 통함은 그 표기의 셈을 지우지 않는다 — 표기 장부의 세대는 계정 장부의 것', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const x = coreRun(new Map(), { now: 100 * T }, { conc: 4 }); await x.ok(A, 'm0'); await x.ok(B, 'y0', 'Y'); await x.ok(B, 'z0', 'Z'); for (const vm of ['m1', 'm2']) { await x.no(A, vm); await x.ok(A, 'm0'); }
  const b2 = await x.enter(B, 'z2', 'Z'); const b1 = await x.enter(B, 'y1', 'Y'); await b1.no(); await b2.ok(); assert.equal(ACCT._ownLedgerForTest(x.cr(B)).consec, 1); await x.ok(B, 'z3', 'Z'); assert.equal(ACCT._ownLedgerForTest(x.cr(B)).consec, 0); x.run.close();
});
test('같은 거부로 두 장부가 함께 끊기거나 멈춰도 알림은 한 번', { timeout: 30_000 }, async () => {
  for (const dead of [true, false]) {
    ACCT._resetAcctMemoryForTest(); const said = []; let flip = false; const hooks = { onCut: (kind, vc) => said.push(`끊김 ${kind} ${vc}`), onVcStop: (vc) => said.push(`멈춤 ${vc}`) };
    const x = coreRun(new Map(), { now: 100 * T }, { conc: 1, bad: () => flip && dead, extra: { hooks } }); await x.ok(A, 'y0', 'Y'); await x.ok(B, 'y1', 'Y'); if (dead) await x.ok(A, 'm0'); flip = true; for (const vm of ['m1', 'm2', 'm3']) await x.no(A, vm);
    assert.equal(said.length, 1, said.join(' · ')); assert.match(said[0], dead ? /^끊김 confirmed/ : /^멈춤 X/); const o = ACCT._ownLedgerForTest(x.cr(A)); assert.ok(dead ? o.cut : o.vcs.get('X').stopped, '전제 — 표기 장부도'); x.run.close();
  }
});
test('확인이 답을 듣지 못하면(판정 못 함 · 세션 없음) 다른 표기의 거부만으로 계정이 바뀌었다고 하지 않는다 — 맞는 표기는 다른 vCenter 에서 계속 돈다(재현: 확인 한 번의 시간 초과로 수동 회복까지 0대)', { timeout: 30_000 }, async () => {
  const cases = { '맞는 표기의 확인이 모두 모름': (u) => u === A, '맞는 표기의 첫 확인만 모름': (u, n) => u === A && n[A] === 1, '다른 표기의 첫 확인만 모름': (u, n) => u === B && n[B] === 1 };
  for (const [name, unknown] of Object.entries(cases)) for (const at of [['V', 'W'], ['V', 'W', 'X']]) {
    ACCT._resetAcctMemoryForTest(); const clock = { now: 100 * T }; const book = new Map(); let moved = false; const n = { [A]: 0, [B]: 0 }; let rej = 0;   // A 는 X 에서만 거부 · B 는 조용히 바뀐다
    const validate = async (sc, vm, c) => { n[c.username] += 1; if (unknown(c.username, n)) throw new Error('시간 초과'); if (c.username === B && moved) { rej += 1; throw authE(); } return true; };
    const x = coreRun(book, clock, { conc: 1, extra: { regIds: ['V', 'W', 'X'], validate } });
    for (const vc of ['V', 'W']) for (const i of [0, 1, 2]) await x.ok(A, `${vc}a${i}`, vc); for (const vc of at) for (const i of [0, 1]) await x.ok(B, `${vc}b${i}`, vc);
    clock.now += T; moved = true; for (const vm of ['m1', 'm2', 'm3']) await x.no(A, vm); if (name !== '맞는 표기의 확인이 모두 모름') assert.equal(await x.why(A, 'Va0', 'V'), undefined, `${name} — 한 번 더 물어 답을 들었으면 쉬지 않는다`); x.run.close();
    assert.ok(rej <= ACCT.CONFIRM_TRIES, `${name} — 확인의 거부 ${rej}`); assert.notEqual(ACCT._ownLedgerForTest(x.cr(A)).main.cut?.hard, true, name);
    clock.now += 40 * T; const y = coreRun(book, clock, { conc: 1 }); for (const vc of ['V', 'W']) { y.run.periodic(vc, y.cr(A)); for (const i of [0, 1, 2]) assert.equal(await y.why(A, `${vc}a${i}`, vc), undefined, `${name} — ${vc}`); await y.ok(A, `${vc}a0`, vc); } y.run.close();
  }
});
test('이어진 굳은 끊김은 앞서 거부한 표기도 계속 쥔다 — 한 표기가 다시 거부했다고 다른 표기가 새로 두드리지 않는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 100 * T }; const book = new Map(); let dead = false; const x = coreRun(book, clock, { conc: 1, bad: () => dead });
  for (const u of [A, B]) for (const i of [0, 1]) await x.ok(u, `y${i}${u.length}`, 'Y'); dead = true; for (const vm of ['m1', 'm2', 'm3']) await x.no(A, vm); x.run.close();
  const main = () => ACCT._ownLedgerForTest(x.cr(A)).main; assert.deepEqual([...main().cut.by].sort(), [A, B].map((u) => ACCT.spellOf(x.cr(u))).sort(), '전제 — 확인에서 거부한 표기까지');
  clock.now += 40 * T; const y = coreRun(book, clock, { conc: 1, extra: { manual: true } }); await y.no(A, 'm4'); y.run.close(); assert.equal(main().cut.by.size, 2); clock.now += 40 * T;
  const z = coreRun(book, clock, { conc: 1 }); assert.equal(z.run.periodic('W', z.cr(B)).skip, true); z.run.close();
});
test('확인 호출이 거부한 VM 은 두 장부의 후보에서 모두 빠진다 — 같은 VM 을 다시 두드리지 않는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); let flip = false; const x = coreRun(new Map(), { now: 100 * T }, { conc: 1, bad: (u) => flip && u === B }); const vms = (g) => [...g.good.values()].flatMap((l) => [...l]).filter((c) => c.creds.username === B).map((c) => c.moref);
  await x.ok(A, 'm0'); for (const vm of ['y1', 'y2']) await x.ok(B, vm, 'Y'); flip = true; for (const vm of ['m1', 'm2', 'm3']) { await x.no(B, vm); await x.ok(A, `${vm}a`); }
  const own = ACCT._ownLedgerForTest(x.cr(B)); assert.equal(own.cut?.hard, true, '전제 — B 의 확인이 거부됐다'); assert.equal(vms(own).length, 1); assert.deepEqual(vms(own.main), vms(own)); x.run.close();
});
test('거부가 난 뒤의 늦은 통함은 다른 표기의 작업 기록을 지우지 않는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const others = []; const clock = { now: 100 * T }; const book = new Map(); const g = guardOf(book, clock); guards.set(book, { ...g, clearOthers: (id, by) => others.push(by.username) });
  const x = coreRun(book, clock, { conc: 4 }); await x.ok(A, 'm0'); await x.ok(B, 'y0', 'Y'); await x.ok(A, 'z0', 'Z'); others.length = 0;
  const late = await x.enter(A, 'z1', 'Z'); const b = await x.enter(B, 'y1', 'Y'); await b.no(); await late.ok(); assert.deepEqual(others, []); await x.ok(A, 'z2', 'Z'); assert.deepEqual(others, [A]); x.run.close();
});
test('확인 — 다른 표기의 후보가 거부가 난 vCenter 에서 거부하면 다음은 거부를 부른 표기의 다른 vCenter 후보에게 묻는다 · 그런 후보가 없어도 확인의 거부는 둘까지', { timeout: 30_000 }, async () => {
  for (const elsewhere of [true, false]) {
    ACCT._resetAcctMemoryForTest(); const clock = { now: 100 * T }; let flip = false; const checks = []; const x = coreRun(new Map(), clock, { conc: 1, checks, bad: (u, vm) => flip && (u === B || vm === 'm0') });
    await x.ok(B, 'v0', 'V'); clock.now += 7 * 60 * T; await x.ok(B, 'x0'); await x.ok(A, 'm0'); if (elsewhere) await x.ok(A, 'v1', 'V');   // B 가 V 에서 통한 것은 6시간보다 오래됐다
    flip = true; for (const vm of ['m1', 'm2', 'm3']) await x.no(A, vm);
    assert.deepEqual(checks.slice(0, 2), [`${B}|x0`, elsewhere ? `${A}|v1` : `${B}|v0`]); assert.equal(await x.why(A, 'v1', 'V'), elsewhere ? undefined : 'tripped'); if (!elsewhere) assert.equal(checks.length, 2); x.run.close();
  }
});
test('계정이 끊겨 함께 식힌 표기는 계정이 다시 통하면 한 번 다시를 돌려받는다 · 제 판정으로 멈춘 표기는 돌려받지 않는다', { timeout: 30_000 }, async () => {
  for (const own of [false, true]) {
    ACCT._resetAcctMemoryForTest(); const clock = { now: 100 * T }; const book = new Map(); let dead = false; const opts = (o) => ({ conc: 1, extra: { validate: async (sc, vm, c) => { if (own && dead && c.username === B) throw authE(); if (dead) throw new Error('시간 초과'); return true; }, ...o } });
    const x = coreRun(book, clock, opts()); for (const u of [A, B]) await x.ok(u, `y${u.length}`, 'Y'); dead = true; for (const vm of ['m1', 'm2', 'm3']) { await x.no(B, vm); if (own) await x.ok(A, `${vm}a`); } x.run.close();
    clock.now += 40 * T; const y = coreRun(book, clock, opts({ manual: true })); await y.no(B, 'm4'); y.run.close(); const held = () => ACCT.spellingHeld(x.cr(B), clock.now); clock.now += 40 * T; assert.equal(held(), true, '전제 — 다시 시도까지 거부됐다');
    dead = false; const z = coreRun(book, clock, opts({ manual: true })); await z.ok(A, 'm5'); assert.equal(held(), own); z.run.close();
  }
  // 제 판정이지만 확인이 답을 못 들은 무른 끊김(안에 있던 대상이 많아 거부 다섯) — 이것도 다른 표기가 통한다고 돌려받지 않는다
  ACCT._resetAcctMemoryForTest(); const clock = { now: 100 * T }; let dead = false; const w = coreRun(new Map(), clock, { conc: 8, extra: { validate: async (sc, vm, c) => { if (dead && c.username === B) throw new Error('시간 초과'); return true; } } });
  for (const u of [A, B]) for (const vc of ['X', 'Y']) await w.ok(u, `${vc}${u.length}`, vc); const bs = []; for (let i = 0; i < 5; i++) bs.push(await w.enter(B, `b${i}`)); const a = await w.enter(A, 'm1'); dead = true; for (const b of bs) await b.no(); await a.ok();
  const cut = ACCT._ownLedgerForTest(w.cr(B)).cut; assert.deepEqual([cut?.hard, !!cut?.quiet], [false, false], '전제 — 제 판정의 무른 끊김'); dead = false; await w.ok(A, 'm2'); clock.now += 40 * T; assert.equal(ACCT.spellingHeld(w.cr(B), clock.now), true); w.run.close();
});
test('계정 확인에서 후보가 거부한 vCenter 는 다른 vCenter 의 후보가 통해도 그 vCenter 만 멈춘다(표기 하나)', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); let flip = false; const checks = []; const x = coreRun(new Map(), { now: 100 * T }, { conc: 1, checks, bad: (u, vm) => flip && vm === 'y0' });
  for (const vc of ['Z', 'Y', 'X']) await x.ok(A, `${vc.toLowerCase()}0`, vc); flip = true; await x.no(A, 'y1', 'Y'); await x.no(A, 'x1', 'X'); await x.no(A, 'z1', 'Z');
  assert.deepEqual(checks, [`${A}|y0`, `${A}|x0`], '전제 — Y 의 후보가 거부하고 X 의 후보가 통했다'); assert.equal(await x.why(A, 'y2', 'Y'), 'vc-stopped'); for (const vc of ['X', 'Z']) assert.equal(await x.why(A, `${vc}2`, vc), undefined, vc); x.run.close();
});
test('굳게 끊긴 표기의 장부는 — 둘째 표기가 그때 나타나고 · 뒤에 계정이 함께 끊겨도 — 무른 끊김으로 바뀌지 않는다(그 표기는 수동 회복까지 새 vCenter 도 두드리지 않는다)', { timeout: 30_000 }, async () => {
  for (const both of [false, true]) {
    ACCT._resetAcctMemoryForTest(); const clock = { now: 100 * T }; const book = new Map(); const dead = new Set(); const checks = []; const o = { conc: 4, checks, bad: (u) => dead.has(u) }; const r1 = coreRun(book, clock, o);
    for (const vc of ['V', 'W', 'X']) for (let i = 0; i < 3; i++) await r1.ok(A, `${vc}g${i}`, vc); dead.add(A); for (const vm of ['x1', 'x2', 'x3']) await r1.no(A, vm);
    const own = () => ACCT._ownLedgerForTest(r1.cr(A)); assert.ok((await r1.enter(B, 'b9', 'V')).why); assert.equal(own().cut?.hard, true, '전제 — A 는 굳게 끊긴 뒤 갈라졌다'); assert.equal(own().due.vcs.size, 0);
    clock.now += 31 * T; const r3 = coreRun(book, clock, o); for (const vc of ['V', 'W']) await r3.ok(B, `${vc}b`, vc); const m = coreRun(book, clock, { ...o, extra: { manual: true } }); const e = await m.enter(A, 'v7', 'V'); assert.equal(e.why, undefined, '전제 — 수동은 들어간다'); const n = checks.length;
    if (both) { dead.add(B); const xs = []; for (const vm of ['y1', 'y2', 'y3']) xs.push(await r3.enter(B, vm, 'Y')); for (const x of xs) if (!x.why) await x.no(); }
    await e.end(); assert.equal(own().cut?.hard, true, `both ${both}`); assert.equal(checks.slice(n).filter((c) => c.startsWith(A)).length, 0, `A 로 또 묻지 않는다 ${checks}`); for (const r of [r1, r3, m]) r.run.close();
    clock.now += 45 * T; const day = coreRun(book, clock, o); assert.ok(await day.why(A, 'n1', 'N'), '새 vCenter 의 주기 실행도 쉰다'); day.run.close();
  }
});
test('확인에서 다른 표기가 거부한 vCenter 는 — 거부를 부른 표기가 다른 곳에서 통하면 — 그 거부로 멈추지 않는다(그 표기만 조용히 바뀐 것일 수 있다)', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); let on = false; const checks = []; const x = coreRun(new Map(), { now: 100 * T }, { conc: 1, checks, bad: (u) => on && u === B });
  await x.ok(A, 'v0', 'V'); await x.ok(A, 'x0'); await x.ok(B, 'xb'); on = true; await x.no(A, 'y1', 'Y'); await x.no(A, 'x1'); await x.no(A, 'y2', 'Y');
  assert.deepEqual(checks.slice(0, 2), [`${B}|xb`, `${A}|v0`], '전제'); assert.equal(await x.why(A, 'x2'), undefined); assert.equal(await x.why(A, 'y3', 'Y'), undefined); x.run.close();
});
test('확인의 거부는 장부마다 센다 — 다른 표기 · 다른 vCenter 의 거부가 몫을 다 써 맞는 표기에게 묻지 못하는 일이 없다', { timeout: 30_000 }, async () => {
  // (가) 다른 표기 둘이 계정 확인에서 거부해도, 거부를 부른 표기는 제 후보에게 물어 계속 돈다
  ACCT._resetAcctMemoryForTest(); let on = false; let checks = []; let x = coreRun(new Map(), { now: 100 * T }, { conc: 1, checks, bad: (u) => on && u !== A });
  await x.ok(A, 'v0', 'V'); await x.ok(A, 'w0', 'W'); await x.ok(B, 'vb', 'V'); await x.ok(C1, 'xc'); on = true; for (const vm of ['x1', 'x2', 'x3']) await x.no(A, vm);
  assert.equal(checks.filter((c) => !c.startsWith(A)).length, 2, `전제 — 다른 표기의 거부 둘 ${checks}`); assert.equal(ACCT._ownLedgerForTest(x.cr(A)).cut, null); for (const vc of ['V', 'W', 'N']) assert.equal(await x.why(A, `${vc}9`, vc), undefined, vc); x.run.close();
  // (나) vCenter 둘만 바뀌어 vCenter 확인에서 거부가 둘 나도, 다른 vCenter 에서 맞는 표기는 계속 돈다(예전 — 합쳐 세면 '어디서도 안 통함' 으로 수동 회복까지 멈췄다)
  ACCT._resetAcctMemoryForTest(); on = false; checks = []; x = coreRun(new Map(), { now: 100 * T }, { conc: 8, checks, bad: (u, vm) => on && /^[xy]/.test(vm) });
  for (const vc of ['V', 'X', 'Y', 'W']) await x.ok(A, `${vc.toLowerCase()}0`, vc); await x.ok(B, 'wb', 'W'); on = true;
  const es = []; for (const vc of ['X', 'Y']) for (let i = 1; i <= 3; i++) es.push(await x.enter(A, `${vc.toLowerCase()}${i}`, vc)); assert.equal(es.filter((e) => e.why).length, 0, '전제'); for (const e of es) await e.no();
  assert.deepEqual(checks.filter((c) => /\|[xy]0$/.test(c)).length, 2, `전제 — vCenter 확인의 거부 둘 ${checks}`); assert.equal(ACCT._ownLedgerForTest(x.cr(A)).cut, null, `${checks}`); for (const vc of ['V', 'W']) assert.equal(await x.why(A, `${vc}9`, vc), undefined, vc); for (const vc of ['X', 'Y']) assert.ok(await x.why(A, `${vc}9`, vc)); x.run.close();
});
test('표기 장부의 확인은 최근에 통한 vCenter 부터 묻는다 — 통함이 거부 셈을 지워 바뀐 vCenter 가 거부 없던 곳으로 보여도 맞는 표기를 끊지 않는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); let on = false; const checks = []; const x = coreRun(new Map(), { now: 100 * T }, { conc: 1, checks, bad: (u, vm) => on && /^[xy]/.test(vm) });
  for (const vc of ['X', 'Y', 'V']) await x.ok(A, `${vc.toLowerCase()}0`, vc); await x.ok(B, 'vb', 'V'); on = true; await x.no(A, 'x1'); await x.ok(A, 'v0', 'V'); for (const vm of ['y1', 'y2', 'y3']) await x.no(A, vm, 'Y');
  assert.equal(ACCT._ownLedgerForTest(x.cr(A)).cut, null, `${checks}`); assert.equal(await x.why(A, 'v1', 'V'), undefined); assert.ok(await x.why(A, 'y4', 'Y')); x.run.close();
  // 계정 장부의 차례는 예전 그대로(먼저 통한 vCenter 부터) — 표기가 하나인 계정이 달라지지 않게
  ACCT._resetAcctMemoryForTest(); checks.length = 0; on = false; const y = coreRun(new Map(), { now: 100 * T }, { conc: 1, checks }); for (const vc of ['V', 'W', 'Y']) await y.ok(A, `${vc.toLowerCase()}0`, vc); for (const vm of ['y1', 'y2', 'y3']) await y.no(A, vm, 'Y'); assert.equal(checks[0], `${A}|v0`, `${checks}`); y.run.close();
});
test('굳은 끊김을 다시 연 장부에서 둘째 표기가 나타나도 — 셈이 찬 vCenter 가 남아 있다고 무르게 바뀌지 않는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); const clock = { now: 100 * T }; const book = new Map(); const dead = new Set(); const o = { conc: 4, bad: (u) => dead.has(u) }; const r1 = coreRun(book, clock, o);
  for (const vc of ['V', 'X']) for (let i = 0; i < 3; i++) await r1.ok(A, `${vc}g${i}`, vc); dead.add(A); for (const vm of ['x1', 'x2', 'x3']) await r1.no(A, vm); clock.now += 31 * T;
  const m = coreRun(book, clock, { ...o, extra: { manual: true } }); const e = await m.enter(A, 'v7', 'V'); assert.equal(e.why, undefined, '전제 — 수동이 다시 연다'); await e.end();
  const own = () => ACCT._ownLedgerForTest(r1.cr(A)); assert.equal(own(), null, '전제 — 아직 표기가 하나다'); const b = await m.enter(B, 'yb', 'Y'); assert.equal(b.why, undefined); assert.equal(own().cut?.hard, true); assert.equal(own().state, 'open'); assert.equal(own().due.vcs.size, 0);
  await b.no(); assert.equal(own().cut?.hard, true, '계정이 함께 끊겨도 그대로다'); for (const r of [r1, m]) r.run.close();
});
test('계정을 판정할 근거가 없을 때(같은 VM 만 되풀이) 확인을 판정하지 못하면 — 다른 표기가 거부한 vCenter 라고 멈추지 않는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); let on = false; const said = []; const x = coreRun(new Map(), { now: 100 * T }, { conc: 1, extra: { manual: true, validate: async (sc, vm, c) => { said.push(`${c.username}|${vm}`); if (on && c.username === C1) throw authE(); if (on) throw new Error('시간 초과'); return true; } } });
  await x.ok(A, 'v0', 'V'); await x.ok(C1, 'xc'); on = true; for (let i = 0; i < 3; i++) await x.no(A, 'same');
  assert.deepEqual(said.slice(0, 2), [`${C1}|xc`, `${A}|v0`], '전제 — 다른 표기는 거부 · 제 후보는 시간 초과'); assert.equal(await x.why(A, 'x5'), undefined, `${said}`); x.run.close();
});
test('vCenter 셋이 한꺼번에 판정될 때 앞의 둘이 거부해도 셋째는 제 후보에게 묻는다(표기 하나)', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); let on = false; const checks = []; const x = coreRun(new Map(), { now: 100 * T }, { conc: 12, checks, bad: (u, vm) => on && /^[xy]/.test(vm) });
  await x.ok(A, 'v0', 'V'); for (const vc of ['X', 'Y', 'Z']) await x.ok(A, `${vc.toLowerCase()}0`, vc); on = true;
  const es = []; for (const vc of ['X', 'Y', 'Z']) for (let i = 1; i <= 3; i++) es.push(await x.enter(A, `${vc.toLowerCase()}${i}`, vc)); assert.equal(es.filter((e) => e.why).length, 0, '전제 — 아홉이 함께 안에 있다'); for (const e of es) await e.no();
  assert.ok(checks.includes(`${A}|z0`), `${checks}`); assert.equal(await x.why(A, 'z9', 'Z'), undefined, '셋째 vCenter 는 후보가 통해 계속 돈다'); assert.ok(await x.why(A, 'x9')); assert.ok(await x.why(A, 'y9', 'Y')); x.run.close();
});
test('앞 판정의 확인은 다음 판정에 쓰지 않는다 — 실행이 겹쳐 안이 한 번도 비지 않아도(낡은 통함 · 낡은 거부)', { timeout: 30_000 }, async () => {
  /** A 의 거부 셋으로 판정을 부른다 — 마지막 거부의 판정이 난 뒤, 그 대상이 나가기 전에 다른 표기의 느린 대상이 들어온다(안이 비지 않는다). */
  const rounds = async (x, slowAs, n, each = () => {}) => {
    let slow = await x.enter(slowAs, 's0', 'S'); let vi = 0; const rej = [];
    for (let k = 0; k < n; k++) {
      each(k); const es = []; for (let i = 0; i < 3; i++) es.push(await x.enter(A, `bad${k}${i}`, `N${vi++}`)); const live = es.filter((e) => !e.why); rej.push(live.length);
      for (const [i, e] of live.entries()) { const last = i === live.length - 1; if (last && !slow.why) await slow.ok(); await e.noOnly(); if (last) slow = await x.enter(slowAs, `s${k}`, 'S'); await e.end(); }
      if (slow.why) slow = await x.enter(slowAs, `t${k}`, 'S');
    }
    if (!slow.why) await slow.ok(); return rej;
  };
  // (가) 낡은 통함 — 첫 판정에서 통한 A 의 후보가 그 뒤 바뀌었다: 둘째 판정이 A 에게 다시 물어 끊는다(예전 — 묻지 않고 통함으로 써서 판정마다 셋씩 이어졌다)
  ACCT._resetAcctMemoryForTest(); let dead = false; let checks = []; let x = coreRun(new Map(), { now: 100 * T }, { conc: 8, checks, bad: (u) => dead && u === A });
  await x.ok(A, 'v0', 'V'); await x.ok(B, 'vb', 'V'); await x.ok(B, 's', 'S'); await x.ok(A, 'v0', 'V'); let rej = await rounds(x, B, 5, (k) => { if (k === 1) dead = true; });
  assert.deepEqual(rej, [3, 3, 0, 0, 0], `${checks}`); x.run.close();
  // (나) 낡은 거부 — B 가 조용히 바뀌어 판정마다 B 의 후보가 하나씩 거부해도, 판정마다 A 에게 물어 맞는 A 는 계속 돈다(예전 — 둘째 판정에서 A 에게 묻지 못하고 계정이 30분 쉬었다)
  ACCT._resetAcctMemoryForTest(); dead = false; checks = []; x = coreRun(new Map(), { now: 100 * T }, { conc: 8, checks, bad: (u) => dead && u === B });
  await x.ok(A, 'v0', 'V'); for (const vc of ['P', 'Q', 'V']) await x.ok(B, `b${vc}`, vc); await x.ok(C1, 's', 'S'); await x.ok(A, 'v0', 'V'); await x.ok(C1, 's', 'S'); dead = true; rej = await rounds(x, C1, 3);
  assert.deepEqual(rej, [3, 3, 3], `${checks}`); assert.equal(await x.why(A, 'v1', 'V'), undefined, `${checks}`); x.run.close();
});
test('확인을 기다리는 사이 늦게 들어온 거부가 있어도, 끊긴 표기 장부에는 미룬 결정이 남지 않는다', { timeout: 30_000 }, async () => {
  ACCT._resetAcctMemoryForTest(); let on = false; let open = null; const x = coreRun(new Map(), { now: 100 * T }, { conc: 4, extra: { validate: async (sc, vm, c) => { if (on && c.username === A) { await new Promise((r) => { open = r; }); throw new Error('시간 초과'); } return true; } } });
  await x.ok(A, 'v0', 'V'); await x.ok(B, 'vb', 'V'); on = true;
  const c = x.cr(A); const g = x.run.gateOf(c); const [x1, y1, last] = [await x.enter(A, 'x1'), await x.enter(A, 'y1', 'Y'), await x.enter(A, 'y2', 'Y')]; const rel = await x.run.acquire(g, 'Y'); assert.equal(x.run.blockedWhy(g, 'Y', c), null, '전제 — 자리를 얻었다(아직 시작 전)');
  await x1.no(); await y1.no(); const done = last.no(); while (!open) await settle(); x.run.begin(g, 'Y', c); await x.run.reject(g, 'Y', '거부', 'y3'); const own = () => ACCT._ownLedgerForTest(c); assert.deepEqual([...own().due.vcs], ['Y'], '전제 — 확인 중에 온 거부로 미룬 결정이 생겼다');
  open(); await done; await x.run.end(g, 'Y'); rel(); assert.equal(own().cut?.hard, true); assert.equal(own().due.vcs.size, 0); assert.equal(own().due.confirm, false); x.run.close();
});

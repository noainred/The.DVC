import './_isolateConfig.js';
/**
 * 병합 회귀 — OS 보안 16 · 17 · 19 · 20회차 장부 장치 × main v3.131.3 표기 장부(같은 계정을 다르게 적은 대상들).
 * 표기 장부는 계정 장부 위에 '같은 상태 기계' 를 하나 더 겹친다 — 회차 장치도 같은 뜻으로 두 장부에 걸려야 한다(acctGate.js 머리말 '병합').
 *  ① 확인 후보의 낡음(credsOf)은 계정 키로 견준다 — 표기 장부의 k 는 '계정 키 + 표기' 라 그대로 견주면 모든 후보가 낡은 것으로 빠졌다(합친 직후의 판 · 이 시험이 잡는다).
 *  ② forgetVm · forgetShared 는 표기 장부의 후보도 뺀다(표기 장부의 확인도 그 후보를 쓴다).
 *  ③ 장부 밖 도구(acctOutsideTry · acctOutsideTold · acctBlockOf)는 그 표기의 장부를 본다 — 그 표기만 굳게 끊겼으면 계정 장부가 열려 있어도 굳은 끊김 규칙(실행마다 한 번 · 주기 0) ·
 *     거부는 그 표기를 by 에 넣고 끊김 id 를 잇는다 · 다른 표기는 막지 않는다.
 * 가짜 가드 · 가짜 게스트 확인만 쓴다(접속 없음). 장부 시계는 가상 시각(now).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const ACCT = await import('../src/ossec/acctGate.js');

const MIN = 60_000;
const COOL = ACCT.CRED_COOLDOWN_MS;
const PW = 'Same-Pw!';
const A = { username: 'corp\\svc', password: PW };          // 맞는 표기
const C = { username: 'svc@corp.example', password: PW };   // 같은 계정의 다른 맞는 표기
const B = { username: 'svc@wrong.example', password: PW };  // 같은 계정 키 · 틀린 표기(acctKeyUser 는 이름 부분만)
function memGuard() {
  const book = new Map(); const hash = (d) => `${d?.username}\u0000${d?.password}`;
  return {
    book,
    markAuthStopped(id, dev, reason) { const p = book.get(id); const same = p?.h === hash(dev); book.set(id, { since: same ? p.since : Date.now(), at: Date.now(), attempts: (same ? p.attempts : 0) + 1, reason, h: hash(dev) }); },
    clearAuthStop(id) { return book.delete(id); },
    peekAuthStop(dev) { const r = book.get(dev.id); return r && r.h === hash(dev) ? r : null; },
    authStopFor(dev) { return this.peekAuthStop(dev); },
    unreadable: () => null,
  };
}
const stopDevOf = (vcId, cr) => ({ id: `acct|${vcId}|${cr.username}`, username: cr.username, password: cr.password });
const authE = () => Object.assign(new Error('InvalidGuestLogin'), { guestAuth: true });
/** 실행 하나 — 대상 하나씩 차례대로(제품의 호출 차례 그대로). steps: [creds, vcId, vmId, 'ok'|'rej'] */
async function drive(run, steps) {
  for (const [cr, vc, vm, what] of steps) {
    const g = run.gateOf(cr); const rel = await run.acquire(g, vc);
    try {
      if (run.blockedWhy(g, vc, cr)) continue;
      const gen0 = run.begin(g, vc, cr);
      try {
        if (what === 'ok') run.succeed(g, vc, gen0, cr, { vcId: vc, moref: vm, creds: { ...cr, source: 'vc' }, vmId: vm });
        else await run.reject(g, vc, 'InvalidGuestLogin', vm);
      } finally { await run.end(g, vc); }
    } finally { rel(); }
  }
}
const goodVms = (L) => (L ? [...L.good.values()].flat().map((x) => `${x.vcId}/${x.vmId}`).sort() : []);

test('① 표기 장부의 확인 고리도 저장 계정을 계정 키로 견준다 — 같은 키의 후보를 낡았다고 빼지 않는다(그 표기의 확인이 통해 끊기지 않는다)', async () => {
  ACCT._resetAcctMemoryForTest();
  let t = 1_800_000_000_000;
  const calls = [];
  const run = ACCT.createAcctRun({
    concurrency: 1, guard: memGuard(), stopDev: stopDevOf, now: () => t, sessionOf: () => ({}),
    validate: async (sc, moref, cr) => { calls.push(`${moref}|${cr.username}`); },
    credsOf: () => ({ username: A.username, password: PW }),   // 그 VM 의 지금 저장 계정 — 장부와 같은 계정 키(표기만 다르다)
  });
  try {
    await drive(run, [[A, 'vcX', 'vm1', 'ok'], [C, 'vcY', 'vm9', 'ok']]);   // 둘째 표기가 나타남 — A 의 표기 장부는 그때까지의 계정 장부를 베낀다
    assert.ok(ACCT._ownLedgerForTest(A), '시험 준비: 표기 장부');
    t += MIN;
    await drive(run, [[A, 'vcX', 'vm2', 'rej'], [A, 'vcX', 'vm3', 'rej'], [A, 'vcX', 'vm4', 'rej']]);
  } finally { run.close(); }
  const O = ACCT._ownLedgerForTest(A);
  assert.ok(calls.some((x) => x === `vm1|${A.username}`), `A 의 표기 장부가 A 로 통했던 VM 으로 확인했다 — ${calls}`);
  assert.equal(O.cut, null, `표기 장부가 끊기지 않았다(합친 직후의 판: 후보가 모두 낡은 것으로 빠져 '판정 못 함' — ${O.cut?.kind})`);
  assert.ok(goodVms(O).includes('vcX/vm1'), '후보가 남아 있다');
});

test('② forgetVm · forgetShared 는 계정 장부와 표기 장부 모두에서 그 후보를 뺀다(돌려주는 수는 계정 장부의 것)', async () => {
  ACCT._resetAcctMemoryForTest();
  const t = 1_800_000_000_000;
  const run = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, now: () => t, validate: async () => {} });
  try { await drive(run, [[A, 'vcX', 'vm1', 'ok'], [A, 'vcX', 'vm5', 'ok'], [C, 'vcY', 'vm9', 'ok'], [A, 'vcX', 'vm1', 'ok']]); } finally { run.close(); }
  const L = () => ACCT._ledgerOfForTest(A); const O = () => ACCT._ownLedgerForTest(A);
  assert.ok(goodVms(L()).includes('vcX/vm1') && goodVms(O()).includes('vcX/vm1'), '시험 준비: 두 장부의 후보');
  assert.equal(ACCT.forgetVm(A, 'vcX', 'vm1'), true);
  assert.ok(!goodVms(L()).includes('vcX/vm1') && !goodVms(O()).includes('vcX/vm1'), `두 장부 모두에서 뺐다 — ${goodVms(O())}`);
  assert.equal(ACCT.forgetShared(A, 'vcX', 'vc'), 1, '계정 장부의 수(vm5)');
  assert.ok(!goodVms(O()).includes('vcX/vm5'), '표기 장부의 후보도 뺐다');
  assert.ok(goodVms(L()).includes('vcY/vm9'), '다른 vCenter 의 후보는 그대로');
});

test('③ 장부 밖 도구 — 그 표기만 굳게 끊겼으면(계정 장부는 열림) 굳은 끊김 규칙 · 거부는 그 표기를 by 에 넣고 끊김 id 를 잇는다 · 다른 표기는 막지 않는다', async () => {
  ACCT._resetAcctMemoryForTest();
  let t = 1_800_000_000_000;
  const run = ACCT.createAcctRun({
    concurrency: 1, guard: memGuard(), stopDev: stopDevOf, now: () => t, sessionOf: () => ({}),
    validate: async (sc, moref, cr) => { if (cr.username === B.username) throw authE(); },
  });
  try {
    await drive(run, [[A, 'vcX', 'vm1', 'ok'], [A, 'vcY', 'vm8', 'ok'],
      [B, 'vcX', 'b1', 'rej'], [B, 'vcX', 'b2', 'rej'], [B, 'vcY', 'b3', 'rej'], [B, 'vcY', 'b4', 'rej']]);
  } finally { run.close(); }
  const L = ACCT._ledgerOfForTest(B); const O = ACCT._ownLedgerForTest(B);
  assert.ok(O?.cut?.hard, `시험 준비: B 의 표기 장부만 굳게 끊김 — ${O?.cut?.kind}`);
  assert.ok(!L.cut?.hard, '계정 장부는 굳은 끊김이 아니다(A 로 확인이 통함)');
  const sp = ACCT.spellOf(B); const t0 = O.cut.at; const id0 = O.cut.id;
  assert.deepEqual(ACCT.acctBlockOf(B, { now: t0 + MIN }), { why: 'acct-cut', until: null }, '읽기 전용 판정도 그 표기의 장부를 본다');
  assert.equal(ACCT.acctBlockOf(A, { now: t0 + 31 * MIN }), null, '다른 표기는 막지 않는다');
  assert.deepEqual(await ACCT.acctOutsideTry(B, { pass: 'p1', now: () => t0 + MIN }), { go: false, why: 'acct-cut', until: t0 + COOL }, '식힘 안');
  assert.deepEqual(await ACCT.acctOutsideTry(B, { pass: 'p1', periodic: true, now: () => t0 + 31 * MIN }), { go: false, why: 'acct-cut-auto', until: null }, '주기 재검증은 0');
  const A1 = await ACCT.acctOutsideTry(A, { pass: 'p1', now: () => t0 + 31 * MIN });
  assert.deepEqual(A1, { go: true, ticket: null }, '다른 표기는 예전 규칙(알리지 않음)');
  const r1 = await ACCT.acctOutsideTry(B, { pass: 'p1', now: () => t0 + 31 * MIN });
  assert.equal(r1.go, true); assert.equal(r1.ticket.kind, 'try'); assert.equal(r1.ticket.sp, sp);
  const c0 = O.consec; const lc0 = L.consec;
  ACCT.acctOutsideTold(r1.ticket, 'reject', { now: t0 + 31 * MIN });
  assert.equal(O.consec, c0 + 1, '표기 장부가 센다'); assert.equal(L.consec, lc0 + 1, '계정 장부도 센다');
  assert.equal(O.cut.id, id0, '같은 끊김(id)'); assert.ok(O.cut.by.has(sp), '그 표기를 수동 회복까지 막는다(by)'); assert.equal(O.cut.at, t0 + 31 * MIN, '시각만 새로');
  assert.deepEqual(await ACCT.acctOutsideTry(B, { pass: 'p1', now: () => t0 + 90 * MIN }), { go: false, why: 'acct-cut', until: null }, '그 실행은 한 번을 썼다');
  const r2 = await ACCT.acctOutsideTry(B, { pass: 'p2', now: () => t0 + 62 * MIN });
  assert.equal(r2.go, true, '다른 실행은 다시 식힘 뒤 한 번');
  ACCT.acctOutsideTold(r2.ticket, 'ok', { now: t0 + 62 * MIN });
  assert.equal(O.cut, null, '통하면 그 표기의 끊김이 풀린다');
  assert.equal(ACCT.acctBlockOf(B, { now: t0 + 62 * MIN }), null);
});

test('④ 장부 밖 도구의 거부는 계정 장부의 굳은 끊김에도 그 표기를 더한다(by) — 그 뒤 장부의 주기 실행은 그 표기도 수동 회복까지 막는다', async () => {
  ACCT._resetAcctMemoryForTest();
  const t = 1_800_000_000_000;
  const run = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, now: () => t, sessionOf: () => ({}), validate: async () => { throw authE(); } });
  try {
    // A 하나뿐일 때 어디서도 통하지 않음(vCenter 둘 · 서로 다른 VM 넷) — 계정 장부의 굳은 끊김(by 는 A)
    await drive(run, [[A, 'vcX', 'a1', 'rej'], [A, 'vcX', 'a2', 'rej'], [A, 'vcY', 'a3', 'rej'], [A, 'vcY', 'a4', 'rej']]);
    run.gateOf(C);   // 둘째 표기가 나타남(표기 장부가 생긴다)
  } finally { run.close(); }
  const L = ACCT._ledgerOfForTest(C);
  const spC = ACCT.spellOf(C);
  assert.ok(L.cut?.hard && !L.cut.all, `시험 준비: 계정 장부의 굳은 끊김 — ${L.cut?.kind}`);
  assert.equal(L.cut.by.has(spC), false, '시험 준비: C 는 아직 거부한 적 없다');
  const r = await ACCT.acctOutsideTry(C, { pass: 'q1', now: () => L.cut.at + 31 * MIN });
  assert.equal(r.go, true); assert.equal(r.ticket.kind, 'try');
  const id0 = L.cut.id;
  ACCT.acctOutsideTold(r.ticket, 'reject', { now: L.cut.at + 31 * MIN });
  assert.equal(L.cut.id, id0, '같은 끊김');
  assert.equal(L.cut.by.has(spC), true, '거부한 표기를 더한다 — 장부의 주기 실행은 그 표기도 막는다(holds)');
  const O = ACCT._ownLedgerForTest(C);
  assert.equal(O.consec, 1, '그 표기의 장부도 센다');
  assert.equal(O.rejGen, L.rejGen, '표기 장부의 세대는 계정 장부의 것');
});

test('⑤ 다른 통로의 판정 대기 확인(checkPending)은 두 장부가 모두 자리를 줄 때만 — 그 표기의 장부가 문턱이면 계정 장부가 열려 있어도 보내지 않는다', async () => {
  ACCT._resetAcctMemoryForTest();
  const t = 1_800_000_000_000;
  const run = ACCT.createAcctRun({
    concurrency: 1, guard: memGuard(), stopDev: stopDevOf, now: () => t, sessionOf: () => ({}),
    validate: async (sc, moref, cr) => { if (cr.username === B.username) throw authE(); },
  });
  let sent = 0; let out = null;
  try {
    // A 가 통함(계정은 맞다) · B(통한 적 없는 표기)가 vCenter 둘에서 거부 셋 — 계정 장부는 A 로 확인해 지워지고, B 의 표기 장부는 셈 3(멈춤 · 끊김 없음)
    await drive(run, [[A, 'vcX', 'vm1', 'ok'], [B, 'vcX', 'b1', 'rej'], [B, 'vcX', 'b2', 'rej'], [B, 'vcY', 'b3', 'rej']]);
    const L = ACCT._ledgerOfForTest(B); const O = ACCT._ownLedgerForTest(B);
    assert.ok(L.consec < ACCT.ACCT_THRESHOLD && !L.cut, `시험 준비: 계정 장부는 열림 — ${L.consec}`);
    assert.ok(O.consec >= ACCT.ACCT_THRESHOLD && !O.cut && !O.vcs.get('vcY')?.stopped, `시험 준비: 표기 장부는 셈 3 — ${O.consec}`);
    const g = run.gateOf(B); const rel = await run.acquire(g, 'vcY');
    try {
      assert.equal(run.blockedWhy(g, 'vcY', B), null, '시험 준비: 시도 자체는 막히지 않는다');
      const gen = run.begin(g, 'vcY', B);
      try { out = await run.checkPending(g, 'vcY', B, { check: async () => { sent += 1; }, gen }); } finally { await run.end(g, 'vcY'); }
    } finally { rel(); }
  } finally { run.close(); }
  assert.deepEqual(out, { verdict: 'skipped', why: 'room' });
  assert.equal(sent, 0, '확인을 보내지 않았다(보냈다면 그 표기의 넷째 실패 로그온)');
});

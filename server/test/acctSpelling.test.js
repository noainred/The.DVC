/**
 * 같은 게스트 계정을 다르게 적은 작업(`도메인\계정` · `계정@도메인` · 틀린 도메인) — 계정 장부 위에 표기마다 제 장부를 하나 더 둔다(2026-12-24 · acctGate.js 머리말 '표기').
 * 고치기 전(재현): 같은 vCenter 에 맞는 표기 A · 틀린 표기 B 의 게스트 조사가 있으면 B 의 거부가 44분마다 되풀이됐고(VM 12대: 12 0 0 12 …), 그때마다 A 도 두 주기 멈췄다.
 * B 가 먼저 돌면 A 는 한 번도 조사하지 못했고, VM 2대 작업은 주기마다 거부 2 가 끝없이 이어졌다.
 * 계정 문(코어)의 시험은 acctSpellingCore.test.js. 표기가 하나뿐인 계정은 표기 장부가 없어 예전과 같다 — 그 규칙은 ossecDbg12R · 13R · 14R 이 본다.
 */
import './_isolateConfig.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openKit, closeKit, world, vmRow, mkJob, at, sv, GS, ACCT } from './_guestScanKit.js';

before(openKit); after(closeKit);
const A = 'corp\\svc'; const B = 'svc@wrong.example';
const rows = (vc, n) => Array.from({ length: n }, (_, i) => vmRow(vc, 100 + i));
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const recOf = (j) => GS.guestScanAuthGuard.peekAuthStop({ id: `gscan|${j.id}`, username: j.guestUser, password: 'pw' });

/* ══════════════════ 실제 게스트 조사 ══════════════════ */
for (const order of ['AB', 'BA']) {
  test(`틀린 표기의 작업은 거부 3 에서 멈추고 30분 뒤 한 대로만 다시 본다 · 맞는 표기의 작업은 조사한다 — ${order === 'AB' ? '맞는' : '틀린'} 쪽이 먼저`, { timeout: 60_000 }, async () => {
    world(['s1'], rows('s1', 8)); sv.badUsers.add(B);
    const a = mkJob('A', 's1', A); const b = mkJob('B', 's1', B, 'net-issues');
    const got = { ok: [], rej: [] };
    for (const m of [0, 11, 33, 44, 66, 99, 24 * 60]) for (const j of order === 'AB' ? [a, b] : [b, a]) { const r = await at(m, j); if (j === a) { got.ok.push(r.ok); assert.equal(sum(r.rej), 0); } else got.rej.push(sum(r.rej)); }
    assert.deepEqual(got.rej, [3, 0, 1, 0, 0, 0, 0], '틀린 표기의 거부 — 한 번 다시 본 뒤에는 하루가 지나도 0');
    // 틀린 쪽이 먼저 돌면 아직 어느 표기도 통한 적이 없다 — 죽은 계정과 구별할 수 없어 맞는 쪽도 마지막 거부 뒤 30분은 쉰다(예전: 끝까지 한 번도 조사하지 못했다)
    assert.deepEqual(got.ok, order === 'AB' ? Array(7).fill(8) : [0, 0, 0, 0, 8, 8, 8], '맞는 표기의 조사');
    assert.equal(recOf({ ...a, guestUser: A }), null, '맞는 표기의 작업에는 정지 기록이 없다');
    const rec = recOf({ ...b, guestUser: B }); assert.equal(ACCT.acctStopKind(rec), 'vc-only'); assert.equal(ACCT.isRetrySpent(rec), true, '다시 본 뒤의 표지'); if (order === 'AB') assert.equal(ACCT.isOwnStop(rec), true, `그 표기만의 일이라고 적는다 — ${rec.reason}`);
    // 회복: 계정 쪽을 고치면 수동 실행 한 번으로 돈다
    sv.badUsers.clear(); const r = await at(25 * 60, b, 'manual'); assert.equal(r.ok, 8, '고친 뒤 수동 실행'); assert.equal((await at(25 * 60 + 1, b)).ok, 8, '그다음 주기');
  });
}
test('VM 이 문턱보다 적은 작업 — 틀린 표기의 거부가 주기마다 되풀이되지 않는다(예전: 맞는 표기가 통할 때마다 VM 정지까지 풀려 2 2 2 …)', { timeout: 60_000 }, async () => {
  world(['s2'], rows('s2', 2)); sv.badUsers.add(B);
  const a = mkJob('A', 's2', A); const b = mkJob('B', 's2', B, 'net-issues'); const got = [];
  for (let c = 0; c < 9; c++) { assert.equal((await at(c * 11, a)).ok, 2); got.push(sum((await at(c * 11, b)).rej)); }
  assert.deepEqual(got, [2, 0, 0, 0, 0, 0, 0, 0, 0]);
  // 같은 표기의 다른 작업이 통하면 VM 정지는 예전처럼 풀린다
  sv.badUsers.clear(); const b2 = mkJob('B2', 's2', B); assert.equal((await at(110, b2, 'manual')).ok, 2); assert.equal((await at(111, b)).ok, 2, '같은 표기의 통함');
});
test('정지 기록 파일을 못 읽는 동안 — 틀린 표기는 한 대로 확인하고 멈춘다 · 맞는 표기가 통할 때마다 풀려도 합 다섯까지다(예전: 11분마다 VM 수만큼 · 끝없이 · 한때는 33분마다 하나씩)', { timeout: 60_000 }, async () => {
  const F = GS.guestScanAuthGuard._fileForTest();
  for (const n of [2, 6]) {
    world(['s3'], rows('s3', n)); fs.rmSync(F, { force: true }); fs.mkdirSync(F); GS.guestScanAuthGuard._resetForTest();
    try {
      sv.badUsers.add(B); const a = mkJob('A', 's3', A); const b = mkJob('B', 's3', B, 'net-issues'); const got = { a: [], b: [] };
      for (let c = 0; c < 12; c++) { got.a.push((await at(c * 11, a)).ok); got.b.push(sum((await at(c * 11 + 1, b)).rej)); }
      assert.deepEqual(got.a.slice(1), Array(11).fill(n)); assert.ok(sum(got.b) >= 1 && sum(got.b) <= 5 && Math.max(...got.b) <= 2, `VM ${n}대 — ${got.b}`); assert.deepEqual(got.b.slice(-5), [0, 0, 0, 0, 0], `VM ${n}대 — ${got.b}`);
    } finally { fs.rmdirSync(F); GS.guestScanAuthGuard._resetForTest(); }
  }
});
test('두 작업이 함께 돈다 — 틀린 표기의 거부는 이미 들어가 있던 수 안에서 멈추고 맞는 표기는 전부 조사한다', { timeout: 60_000 }, async () => {
  world(['s4'], rows('s4', 12)); sv.badUsers.add(B);
  const a = mkJob('A', 's4', A); const b = mkJob('B', 's4', B, 'net-issues'); await at(0, a); const got = [];
  for (let c = 1; c < 5; c++) { const r = await at(c * 11, [a, b]); assert.equal(r.ok, 12, `${c}째 주기의 조사`); got.push(r.rej[B] || 0); }
  assert.ok(got[0] >= 3 && got[0] <= 6, `첫 거부 ${got}`); assert.equal(got[1], 0); assert.ok(got[2] + got[3] <= 3, `그 뒤 ${got}`);
});
test('멈춘 지 30분이 안 된 틀린 표기는 수동 실행도 시도하지 않는다(그 표기만의 식힘) · 맞는 표기의 수동은 돈다', { timeout: 60_000 }, async () => {
  world(['s8'], rows('s8', 6)); sv.badUsers.add(B);
  const a = mkJob('A', 's8', A); const b = mkJob('B', 's8', B, 'net-issues');
  await at(0, a); assert.equal(sum((await at(1, b)).rej), 3);
  assert.equal(sum((await at(6, b, 'manual')).rej), 0, '식힘 안의 수동'); assert.equal((await at(7, a, 'manual')).ok, 6);
  assert.ok(sum((await at(40, b, 'manual')).rej) >= 1, '식힘 뒤의 수동은 시도한다');
});
test('통하던 표기가 거부되기 시작하면 그 표기로 통했던 VM 으로 확인한다 — 다른 표기로 확인하면 늘 맞다고 나온다 · 몇 대만 거부하면 계속 조사한다', { timeout: 60_000 }, async () => {
  world(['s9'], rows('s9', 8)); const C = 'svc@corp.example'; const a = mkJob('A', 's9', A); const c = mkJob('C', 's9', C, 'net-issues');
  GS._setTargetRandomForTest(() => 0.999999);   // 차례를 섞지 않는다
  try {
    assert.equal((await at(0, c)).ok, 8); assert.equal((await at(1, a)).ok, 8);
    // ① C 는 앞 세 대에서만 거부 — C 로 통했던 VM 으로 확인해 맞으니 나머지를 계속(A 의 통함이 C 의 후보를 밀어냈다면 확인할 수 없어 멈춘다)
    for (const n of [100, 101, 102]) sv.badPairs.add(`${C}|vm-${n}`);
    let r = await at(11, c); assert.equal(r.rej[C], 3); assert.equal(r.ok, 5, `나머지 다섯 대 — ${JSON.stringify(r)}`); assert.ok(r.val[C] >= 1, `C 로 확인한다 — ${JSON.stringify(r.val)}`);
    // ② C 가 통째로 거부 — C 의 후보가 거부해 C 만 멈춘다 · A 는 그대로
    sv.badUsers.add(C); const rej = []; for (const m of [22, 33, 44, 77, 110, 143]) { rej.push(sum((await at(m, c)).rej)); assert.equal((await at(m + 1, a)).ok, 8, `A — ${m}분`); }
    assert.ok(rej[0] >= 1 && rej[0] <= 3, `처음 ${rej}`); assert.ok(sum(rej.slice(1)) <= 1, `C 로 통했던 VM 으로 확인해도 거부 — 수동 회복까지 ${rej}`); assert.deepEqual(rej.slice(-2), [0, 0]);
  } finally { GS._setTargetRandomForTest(null); }
});
test('두 표기가 모두 맞으면 서로를 멈추지 않는다 · 도메인 계정은 대소문자가 달라도 한 표기다', { timeout: 60_000 }, async () => {
  world(['s5'], rows('s5', 5)); sv.bad.add('vm-100');
  const js = [mkJob('A', 's5', A), mkJob('C', 's5', 'svc@corp.example', 'net-issues'), mkJob('D', 's5', 'CORP\\Svc', 'login-fails')]; const ok = [];
  for (let c = 0; c < 3; c++) for (const j of js) ok.push((await at(c * 11, j)).ok);
  assert.deepEqual(ok, Array(9).fill(4)); for (const j of js) assert.equal(recOf({ ...j, guestUser: j.guestUser ?? A }), null);
  assert.equal(ACCT.sameSpelling({ username: 'CORP\\Svc' }, { username: 'corp\\svc' }), true);
  assert.equal(ACCT.sameSpelling({ username: 'Oracle' }, { username: 'oracle' }), false, '도메인 없는 이름은 적힌 그대로(리눅스 로컬 계정)');
  assert.equal(ACCT.sameSpelling({ username: 'corp\\svc' }, { username: 'svc@corp.example' }), false);
  assert.equal(ACCT.spellOf(null), ''); assert.equal(ACCT.spellOf({ username: 'corp\\svc ' }), 'corp\\svc ');
});
test('계정 전체의 정지(확인해도 거부)는 표기와 무관하게 무리 전부의 것 — 어느 표기든 수동이 통하면 풀린다', { timeout: 60_000 }, async () => {
  world(['s6', 's7'], [...rows('s6', 6), ...rows('s7', 6)]);
  const a = mkJob('A', 's6', A); const c = mkJob('C', 's6', 'svc@corp.example', 'net-issues');
  assert.equal((await at(0, a)).ok, 6); assert.equal((await at(0, c)).ok, 6);
  for (const u of [A, 'svc@corp.example']) sv.badUsers.add(u);   // 비밀번호가 바뀌었다
  let rej = 0; for (let m = 1; m < 200; m += 11) for (const j of [a, c]) rej += sum((await at(m, j)).rej);
  assert.ok(rej <= 4, `거부 ${rej}`); assert.ok(ACCT.isConfirmedStop(recOf({ ...a, guestUser: A })), '거부한 표기 — 계정 전체의 끊김'); assert.ok(recOf({ ...c, guestUser: 'svc@corp.example' }));
  sv.badUsers.clear(); assert.equal((await at(240, c, 'manual')).ok, 6); const back = (await at(241, a)).ok; assert.ok(back >= 2, `다른 표기의 통함이 계정 전체의 정지를 푼다 — ${back}`);
  // A 가 직접 거부당한 VM 의 기록은 A 의 것 — 혼자 있었을 때와 같이 A 의 수동 실행이 푼다(다른 표기의 통함으로 풀면 틀린 표기가 주기마다 되살아난다)
  assert.equal((await at(242, a, 'manual')).ok, 6); assert.equal((await at(243, a)).ok, 6);
});
test('계정 전체의 정지가 풀린 뒤에도 정말 틀린 표기는 거부 하나로 제 기록을 남기고 멈춘다(되풀이 없음)', { timeout: 60_000 }, async () => {
  world(['s6'], rows('s6', 6)); const C = 'svc@corp.example'; const a = mkJob('A', 's6', A); const c = mkJob('C', 's6', C, 'net-issues');
  await at(0, a); await at(0, c); for (const u of [A, C]) sv.badUsers.add(u); for (let m = 1; m < 100; m += 11) for (const j of [a, c]) await at(m, j);
  sv.badUsers.delete(C); let rej = 0; for (let k = 0; k < 8; k++) { assert.equal((await at(240 + k * 40, c, k ? 'schedule' : 'manual')).ok, 6, `맞는 표기 ${k}`); rej += sum((await at(241 + k * 40, a)).rej); }
  assert.ok(rej <= 1, `틀린 표기의 거부 ${rej}`); assert.equal(ACCT.isOwnStop(recOf({ ...a, guestUser: A })), true);
});
/** 포탈 재시작 — 프로세스의 기억(장부 · 식힘 · 가드의 기억)만 지운다(정지 기록 파일 · 작업은 그대로). */
const restart = () => { const F = GS.guestScanAuthGuard._fileForTest(); GS.guestScanAuthGuard.flush(); const kept = fs.existsSync(F) ? fs.readFileSync(F) : null; GS.guestScanAuthGuard._resetForTest(); if (kept) fs.writeFileSync(F, kept); ACCT._resetAcctMemoryForTest(); GS._resetGuestScanLedgersForTest(); };
test('재시작이 잦아도 틀린 표기의 거부는 되풀이되지 않는다 — 장부가 비어도 디스크의 기록을 다른 표기의 통함이 지우지 않는다(재현: 30분마다 재시작 · 12시간에 거부 48)', { timeout: 60_000 }, async () => {
  for (const order of ['AB', 'BA']) {
    world(['s11'], rows('s11', 6)); sv.badUsers.add(B); const J = { A: mkJob('A', 's11', A), B: mkJob('B', 's11', B, 'net-issues') }; let rej = 0; const ok = [];
    for (let m = 0; m < 6 * 60; m += 30) { for (const k of order) { const r = await at(m, J[k]); if (k === 'B') rej += sum(r.rej); else ok.push(r.ok); } restart(); }
    assert.ok(rej <= 6, `${order} — 거부 ${rej}`); assert.ok(ok.slice(3).every((n) => n === 6), `${order} — 맞는 표기 ${ok}`);
  }
});
test('작업의 정지 기록 — 맞는 표기의 통함은 다른 표기 때문에 쉬던 기록 · 계정 전체의 끊김만 지우고, 그 표기만의 기록은 남긴다 · 재시작 뒤에는 표지 없는 기록도 남긴다', { timeout: 60_000 }, async () => {
  const C = 'svc@corp.example'; const rec0 = (j, u) => recOf({ ...j, guestUser: u });
  for (const [name, reason, kept] of [
    ['그 표기만의 기록', ACCT.acctReason('vc-only', '시험', false, ACCT.OWN_MARK), true], ['다시 시도를 쓴 그 표기만의 기록', ACCT.acctReason('vc-only', '시험', true, ACCT.OWN_MARK), true],
    ['다른 표기 때문에 쉬던 기록', ACCT.acctReason('unconfirmed', '시험', false, ACCT.OTHER_MARK), false], ['계정 전체의 끊김', ACCT.acctReason('confirmed', '시험'), false],
    ['그 표기만의 끊김', ACCT.acctReason('confirmed', '시험', false, ACCT.OWN_MARK), true], ['표지 없는 기록(예전 판 · 이 프로세스가 그 표기를 본 적 없음)', ACCT.acctReason('vc-only', '시험'), true],
  ]) {
    world(['s10'], rows('s10', 4)); const a = mkJob('A', 's10', A); const c = mkJob('C', 's10', C, 'net-issues');
    GS.guestScanAuthGuard.markAuthStopped(`gscan|${c.id}`, { id: `gscan|${c.id}`, username: C, password: 'pw' }, reason);
    assert.equal((await at(40, a, 'manual')).ok, 4); assert.equal(!!rec0(c, C), kept, name);
    assert.equal((await at(41, c, 'manual')).ok, 4); assert.equal(rec0(c, C), null, `${name} — 제 표기의 통함은 지운다`);
  }
});
test('틀린 표기가 먼저 돌아 쉬는 동안만 멈춘다 — 같은 vCenter 의 맞는 작업도 다른 vCenter 의 맞는 작업도 수동 없이 돌기 시작하고 하루 뒤에도 돈다', { timeout: 60_000 }, async () => {
  world(['r1', 'r2'], [...rows('r1', 8), ...rows('r2', 8)]); sv.badUsers.add(B); const b = mkJob('B', 'r1', B, 'net-issues'); const a = mkJob('A', 'r1', A); const y = mkJob('Y', 'r2', A);
  assert.equal(sum((await at(0, b)).rej), 3); await at(1, a); assert.equal((await at(2, y)).ok, 8, '다른 vCenter 의 작업은 쉬지 않는다');
  let rejB = 0; for (const m of [11, 33, 44]) rejB += sum((await at(m, b)).rej);
  assert.ok(rejB <= 1, `B 의 다시 시도 ${rejB}`); for (const m of [77, 300, 1440]) { assert.equal((await at(m, a)).ok, 8, `맞는 작업 ${m}분`); assert.equal((await at(m + 1, y)).ok, 8, `다른 vCenter ${m}분`); assert.equal(sum((await at(m + 2, b)).rej), 0); }
});
test('틀린 표기로 멈춘 작업의 계정 칸을 맞는 표기로 고치면 — 마지막 거부 뒤 30분 안에 수동 없이 돌기 시작한다', { timeout: 60_000 }, async () => {
  for (const [k, before] of [[5, [0]], [40, [0, 11, 33]]]) {
    world(['q1'], rows('q1', 8)); sv.badUsers.add(B); const j = mkJob('J', 'q1', B); for (const m of before) await at(m, j);
    GS.saveGuestScan({ id: j.id, name: j.name, type: j.type, vcenterId: j.vcenterId, os: j.os, intervalMin: 1, maxVms: 500, guestUser: A, guestPass: 'pw' });
    assert.equal(sum((await at(k, j)).rej), 0); assert.equal((await at(before.at(-1) + 31, j)).ok, 8, `고친 때 ${k}분`);
  }
});
test('확인이 판정 못 함일 때 — 틀린 표기의 다시 시도가 맞는 표기의 작업 기록에 ‘다시 시도해도 거부’ 를 남기지 않는다 · 맞는 표기는 다시 돈다', { timeout: 60_000 }, async () => {
  world(['n1'], rows('n1', 8)); sv.badUsers.add(B); sv.valUnknown = true;
  try {
    const a = mkJob('A', 'n1', A); const b = mkJob('B', 'n1', B, 'net-issues'); await at(0, [a, b]);
    for (const m of [14, 60, 1440]) { const r = await at(m, a); if (m >= 60) assert.equal(r.ok, 8, `맞는 표기 ${m}분`); await at(m + 1, b); assert.ok(!ACCT.isRetrySpent(recOf({ ...a, guestUser: A })), `맞는 표기의 기록 ${m}분`); }
    assert.equal(sum((await at(2000, b)).rej), 0);
  } finally { sv.valUnknown = false; }
});
const C = 'svc@corp.example';   // A 와 같은 계정을 다르게 적은 맞는 표기
test('두 표기가 다 맞는데 몇 대만 잠깐 거부됐다 돌아오면 — 다른 표기가 통할 때 그 VM 을 한 번 다시 본다(수동 없이 전부) · 다시 통한 뒤 또 거부되면 또 한 번 · 계속 거부하는 VM 은 그 한 번뿐', { timeout: 60_000 }, async () => {
  for (const stay of [false, true]) {
    world(['p1'], rows('p1', 8)); const a = mkJob('A', 'p1', A); const c = mkJob('C', 'p1', C, 'net-issues'); const got = [];
    const step = async (m) => { const r = await at(m, a); got.push(`${r.ok}/${sum(r.rej)}`); assert.equal((await at(m + 1, c)).ok, 8, `C ${m}분`); };
    await step(0); for (const again of stay ? [60] : [60, 240]) {
      for (const vm of ['vm-106', 'vm-107']) sv.badPairs.add(`${A}|${vm}`);
      const r = await at(again, a); got.push(`${r.ok}/${sum(r.rej)}`); if (!stay) sv.badPairs.clear(); assert.equal((await at(again + 1, c)).ok, 8); await step(again + 60); await step(again + 120);
    }
    if (stay) { await step(1440); await step(2880); }
    assert.deepEqual(got, stay ? ['8/0', '6/2', '6/2', '6/0', '6/0', '6/0'] : ['8/0', '6/2', '8/0', '8/0', '6/2', '8/0', '8/0'], stay ? '계속 거부' : '잠깐');
  }
});
test('두 표기가 다 맞는데 계정 전체가 잠깐 거부됐다 돌아오면(확인은 판정 못 함) — 한쪽의 수동 실행이 통하면 다른 쪽도 수동 없이 전부 돈다', { timeout: 60_000 }, async () => {
  for (const n of [2, 5]) {
    world(['p2'], rows('p2', n)); const a = mkJob('A', 'p2', A); const c = mkJob('C', 'p2', C, 'net-issues'); await at(0, a); await at(1, c); let rej = 0;
    sv.badUsers.add(A); sv.badUsers.add(C); sv.valUnknown = true;
    try { for (const m of [60, 120, 180, 240]) { rej += sum((await at(m, c)).rej); rej += sum((await at(m + 1, a)).rej); } } finally { sv.valUnknown = false; }
    assert.ok(rej <= 5, `거부 합 ${rej}`); sv.badUsers.clear(); assert.equal((await at(300, c)).ok + (await at(301, a)).ok, 0, '전제 — 둘 다 멈춰 있다');
    assert.equal((await at(400, a, 'manual')).ok, n); await at(420, c); await at(421, a); assert.equal((await at(480, c)).ok, n, `VM ${n}대 · 다른 쪽`); assert.equal((await at(481, a)).ok, n);
  }
});
test('같은 때 정말 틀린 표기는 — 맞는 표기의 수동이 통해도 한 번만 더 보고 제 기록으로 멈춘다(이틀 동안 되풀이 없음)', { timeout: 60_000 }, async () => {
  world(['p3'], rows('p3', 8)); const a = mkJob('A', 'p3', A); const b = mkJob('B', 'p3', B, 'net-issues'); sv.badUsers.add(B); sv.badUsers.add(A); sv.valUnknown = true; let before = 0; const got = [];
  try {
    for (const m of [0, 60, 120]) { before += sum((await at(m, b)).rej); before += sum((await at(m + 1, a)).rej); } assert.ok(before <= 5, `멈추기까지 ${before}`); sv.badUsers.delete(A);
    assert.equal((await at(200, a, 'manual')).ok, 8); for (let m = 240; m < 48 * 60; m += 120) { got.push(sum((await at(m, b)).rej)); assert.equal((await at(m + 1, a)).ok, 8, `맞는 표기 ${m}분`); }
  } finally { sv.valUnknown = false; }
  assert.ok(sum(got) <= 1, `그 뒤 틀린 표기의 거부 ${got}`); if (sum(got)) assert.ok(ACCT.isOwnStop(recOf({ ...b, guestUser: B })));
});
test('다른 이름의 거부 때문에 쉬는 작업은 화면에 제 계정이 틀렸다고 적지 않는다', { timeout: 60_000 }, async () => {
  world(['p4'], rows('p4', 8)); sv.badUsers.add(B); const b = mkJob('B', 'p4', B, 'net-issues'); const a = mkJob('A', 'p4', A); await at(0, b); await at(11, a);
  const errOf = (j) => String(GS.listGuestScans().find((x) => x.id === j.id).lastErr); await at(12, b); assert.ok(errOf(b).includes('인증 실패로 주기 실행 정지'), errOf(b));
  const t = errOf(a); assert.ok(t.includes('다른 이름으로') && !t.includes('인증 실패'), t);
  const st = (j) => GS.listGuestScans().find((x) => x.id === j.id).lastAuth.jobStopped; assert.equal(st(a).other, true); assert.equal(st(a).coolMin, ACCT.COOL_MIN); assert.equal(st(b).other, undefined);
});
test('통하던 표기의 거부가 이어져 멈춘 동안에는 — 다른 표기가 그 VM 에서 통해도 그 표기의 VM 정지를 풀지 않는다', { timeout: 60_000 }, async () => {
  world(['q1'], rows('q1', 8)); const a = mkJob('A', 'q1', A); const b = mkJob('B', 'q1', B, 'net-issues'); assert.equal((await at(0, b)).ok, 8); assert.equal((await at(1, a)).ok, 8);
  sv.badUsers.add(B); const n = sum((await at(11, b)).rej); assert.ok(n >= 3 && n <= 4, `거부 ${n}`); const held = () => rows('q1', 8).filter((r) => GS.guestScanAuthGuard.peekAuthStop({ id: `gscan|${b.id}|${r.id}`, username: B, password: 'pw' })).length;
  const h0 = held(); assert.ok(h0 >= 3, `전제 — VM 정지 ${h0}`); assert.equal((await at(12, a)).ok, 8); assert.equal(held(), h0);
});
test('한 vCenter 에서만 틀린 표기 — 그 표기가 다른 vCenter 에서 통하고 맞는 표기가 그 vCenter 에서 통해도 거부가 되풀이되지 않는다(예전: 30분마다 다시 · 끝없이)', { timeout: 60_000 }, async () => {
  world(['k1', 'k2'], [...rows('k1', 14), ...[0, 1, 2].map((i) => vmRow('k2', 200 + i))]); for (const r of rows('k1', 14)) sv.badPairs.add(`${B}|${r.id.split(':')[1]}`);
  const a = mkJob('A', 'k1', A); const b1 = mkJob('B1', 'k1', B, 'net-issues'); const b2 = mkJob('B2', 'k2', B); const got = [];
  for (let c = 0; c < 14; c++) { assert.equal((await at(c * 11, b2)).ok, 3); assert.equal((await at(c * 11 + 1, a)).ok, 14); got.push(sum((await at(c * 11 + 2, b1)).rej)); }
  assert.deepEqual(got, [3, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], '표기가 하나일 때와 같다 — 30분 뒤 한 번 다시까지만');
});
test('거부가 이어지는 표기의 작업이 다른 vCenter 에서 함께 쉬던 기록은 맞는 표기가 통해도 남는다 — 풀면 그 vCenter 에서 새로 두드린다', { timeout: 60_000 }, async () => {
  world(['u1', 'u2'], [...rows('u1', 6), ...[0, 1, 2].map((i) => vmRow('u2', 200 + i))]); sv.badUsers.add(B); const a1 = mkJob('A1', 'u1', A); const a2 = mkJob('A2', 'u2', A); const b1 = mkJob('B1', 'u1', B, 'net-issues'); const b2 = mkJob('B2', 'u2', B, 'net-issues');
  assert.equal((await at(0, a1)).ok, 6); assert.equal(sum((await at(1, b1)).rej), 3); assert.equal(ACCT.spellingHeld({ username: B, password: 'pw' }), true, '전제');
  const { guard, dev } = GS._jobGuardForTest('u2', { username: A, password: 'pw' }); guard.markAuthStopped(dev.id, dev, ACCT.acctReason('unconfirmed', '거부')); guard.clearAuthStop(dev.id, { by: { username: A, password: 'pw' } }); const rec = () => recOf({ ...b2, guestUser: B });
  assert.equal(ACCT.isOtherStop(rec()), true, '전제'); assert.equal((await at(2, a2, 'manual')).ok, 3); assert.equal(ACCT.isOtherStop(rec()), true); assert.equal(sum((await at(3, b2)).rej), 0);
});
test('작업 무리의 가드 — 거부 기록은 거부한 표기의 작업에 · 다른 표기의 작업에는 계정 장부의 결정일 때만 표지 없는 무른 기록 · 이미 있는 기록은 건드리지 않는다', { timeout: 30_000 }, async () => {
  const get = (u) => GS._jobGuardForTest('g1', { username: u, password: 'pw' }); const put = (u, ...r) => { const { guard, dev } = get(u); guard.markAuthStopped(dev.id, dev, ACCT.acctReason(...r)); };
  const mk = () => { world(['g1'], rows('g1', 4)); return [mkJob('A', 'g1', A), mkJob('B', 'g1', B, 'net-issues')]; }; const rec = (j, u) => recOf({ ...j, guestUser: u });
  let [a, b] = mk(); put(B, 'vc-only', '거부', true, ACCT.OWN_MARK); assert.equal(rec(a, A), null, '그 표기만의 기록은 다른 작업에 남기지 않는다'); assert.equal(ACCT.isRetrySpent(rec(b, B)), true);
  [a, b] = mk(); put(B, 'unconfirmed', '거부', true); assert.equal(ACCT.isRetrySpent(rec(b, B)), true); assert.ok(ACCT.isOtherStop(rec(a, A)) && !ACCT.isRetrySpent(rec(a, A)), rec(a, A).reason);
  put(A, 'unconfirmed', '제 거부', true); put(B, 'unconfirmed', '거부', true); assert.ok(!ACCT.isOtherStop(rec(a, A)) && ACCT.isRetrySpent(rec(a, A)), '이미 있는 기록');
  assert.ok(get(A).guard.peekAuthStop(get(A).dev).reason.includes('제 거부'), '보기는 같은 표기의 작업만');
});

import './_isolateConfig.js';
/**
 * OS 보안 점검 — 디버깅 19회차 C 묶음 회귀 ① R18-M1(18회차 반증 R: 장부의 굳은 끊김은 pwrotate 쪽에서 풀리지 않는다).
 * 메인 판단: pwrotate 는 사람이 시작하는 실행이므로 장부의 수동 실행 규칙('식힘 뒤 누를 때마다 한 번')을 따른다.
 *
 *  §B18-1 ~ 5  반증 재현을 고친 값으로 고정 — 굳은 끊김도 식힘 뒤 실행(pass)마다 그 키로 한 번(통하면 풀림 · 거부면 장부가 세고 다시 끊김 · 그 실행의 나머지는 held) ·
 *              변경을 보낸 뒤 그 새 값의 확인(afterSend)은 막지 않는다 · 메모가 갈래마다 푸는 길을 말한다.
 *  한 번 상한  같은 실행의 대상 여럿이 동시에 같은 키를 넣어도 실패 로그온 1 · 다른 실행은 식힘 뒤 · 실행 표지가 없으면(옛 엔진) 식힘마다 1 · 날아가는 시도의 시한.
 *  모양       holdGate 는 통로의 로그인 함수보다 먼저 · 결과를 알리는 길은 acctOutsideTold 하나 · 비밀번호가 표지 · 메모 · 결과에 없다.
 * 가짜 SSH · 가짜 게스트 API 만 쓴다(서버 · vCenter 에 접속하지 않는다). 장부 시계는 실제 시각 — 끊김을 '31분 전' 에 만든다(시험이 기다리지 않는다).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ACCT = await import('../src/ossec/acctGate.js');
const H = await import('../src/pwrotate/acctHold.js');
const { createSshChannel } = await import('../src/pwrotate/chSsh.js');
const { createGuestChannel } = await import('../src/pwrotate/chGuest.js');
const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js');

const MIN = 60_000;
const COOL = ACCT.CRED_COOLDOWN_MS;
function memGuard() {
  const book = new Map(); const hash = (d) => `${d?.username}\u0000${d?.password}`;
  return {
    book,
    markAuthStopped(id, dev, reason) { const p = book.get(id); const same = p?.h === hash(dev); const r = { since: same ? p.since : Date.now(), at: Date.now(), attempts: (same ? p.attempts : 0) + 1, reason, h: hash(dev) }; book.set(id, r); return r; },
    clearAuthStop(id) { return book.delete(id); },
    peekAuthStop(dev) { const r = book.get(dev.id); return r && r.h === hash(dev) ? r : null; },
    authStopFor(dev) { return this.peekAuthStop(dev); },
    unreadable: () => null,
  };
}
const stopDevOf = (vcId, cr) => ({ id: `acct|${vcId}|${cr.username}`, username: cr.username, password: cr.password });
const authE = () => Object.assign(new Error('InvalidGuestLogin'), { guestAuth: true });
/** 굳은 끊김(어디서도 통하지 않음 — vCenter 둘 · 서로 다른 VM 넷)을 ago 전에 만든다. */
async function cutHard(cr, ago = 0) {
  const at = Date.now() - ago;
  // 세션이 있어 확인(통했던 VM)이 거부로 판정된다 — 통한 적 있는 키는 확인 거부(confirmed) · 없는 키는 어디서도 안 통함(nobasis) · 둘 다 굳은 끊김
  const run = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, now: () => at, sessionOf: () => ({}), validate: async () => { throw authE(); } });
  for (const [vc, vm] of [['A', 'a1'], ['A', 'a2'], ['B', 'b1'], ['B', 'b2']]) {
    const g = run.gateOf(cr); const rel = await run.acquire(g, vc);
    try { if (run.blockedWhy(g, vc, cr)) continue; run.begin(g, vc, cr); try { await run.reject(g, vc, 'x', vm); } finally { await run.end(g, vc); } } finally { rel(); }
  }
  run.close();
  const L = ACCT._ledgerOfForTest(cr);
  assert.equal(L?.cut?.hard, true, '시험 준비: 굳은 끊김');
  return L;
}
/** 가짜 SSH — 부른 것을 센다 · 비밀번호를 보냈다고 알린 뒤 accept(creds) 면 들인다. */
const PROBE = 'PWR uid=0\nPWR user=root\nPWR esc=root\nPWR acct=root local\nPWR end\n';
function mkSsh(accept, { slow = 0 } = {}) {
  const calls = [];
  const ch = createSshChannel({
    _withSsh: async (creds, fn) => {
      calls.push(`${creds.host}|${creds.username}`);
      if (slow) await new Promise((r) => setTimeout(r, slow));
      creds.onPasswordSent?.();
      if (!accept(creds)) throw Object.assign(new Error('All configured authentication methods failed'), { level: 'client-authentication' });
      return fn({ exec: async () => ({ code: 0, stdout: PROBE, stderr: '' }) });
    },
  });
  return { ch, calls };
}
const srv = (n = 50) => ({ key: `bm:s${n}`, host: `192.0.2.${n}`, port: 22, vcenterId: 'VC1', family: 'linux' });

/* ══════════════════ §B18 — 반증 재현(고친 값) ══════════════════ */

test('§B18-1 · 2 장부 — 굳은 끊김: 식힘 안은 막고 그 시각을 알린다 · 식힘 뒤 실행마다 한 번(통하면 풀림 · 거부면 장부가 세고 다시 끊김) · 저장 계정을 고친 뒤에도 옛 키가 영영 막히지 않는다', async () => {
  ACCT._resetAcctMemoryForTest();
  const old = { username: 'root', password: 'OldPw!' };
  const L = await cutHard(old, 0);
  const t0 = L.cut.at;
  const consec0 = L.consec;
  // 식힘 안 — 막음(한 번을 넣을 수 있는 시각) · acctBlockOf 는 '지금 굳은 끊김' 을 그대로(진단)
  let r = await ACCT.acctOutsideTry(old, { pass: 'op1|p', now: () => t0 + MIN });
  assert.deepEqual(r, { go: false, why: 'acct-cut', until: t0 + COOL });
  assert.deepEqual(ACCT.acctBlockOf(old, { now: t0 + 30 * 86_400_000 }), { why: 'acct-cut', until: null });
  // 31분 뒤 — 이 실행의 한 번
  r = await ACCT.acctOutsideTry(old, { pass: 'op1|p', now: () => t0 + 31 * MIN });
  console.log(`§B18-1 식힘 뒤 실행 op1 — ${JSON.stringify({ go: r.go, kind: r.ticket?.kind })}(수정 전: acctBlockOf 'acct-cut' until null · 30일 뒤도 같음)`);
  assert.equal(r.go, true); assert.equal(r.ticket.kind, 'try');
  // 그 한 번이 거부 — 장부가 센다(계정 셈 +1 · 그 시각부터 다시 식힘) · 그 실행의 나머지는 held(시각 없음) · 다른 실행도 식힘 동안 막음
  ACCT.acctOutsideTold(r.ticket, 'reject', { now: t0 + 31 * MIN });
  assert.equal(L.consec, consec0 + 1, '장부가 센다');
  assert.equal(L.cut.at, t0 + 31 * MIN, '다시 끊김(식힘 다시)');
  assert.deepEqual(await ACCT.acctOutsideTry(old, { pass: 'op1|p', now: () => t0 + 200 * MIN }), { go: false, why: 'acct-cut', until: null }, '그 실행은 한 번을 썼다');
  assert.deepEqual(await ACCT.acctOutsideTry(old, { pass: 'op2|p', now: () => t0 + 40 * MIN }), { go: false, why: 'acct-cut', until: t0 + 61 * MIN });
  // 다음 실행 — 식힘 뒤 한 번 · 통함 → 끊김이 풀린다(근거 없음 · 계정 셈은 VM 의 일이라 잇는다)
  r = await ACCT.acctOutsideTry(old, { pass: 'op2|p', now: () => t0 + 62 * MIN });
  assert.equal(r.go, true);
  ACCT.acctOutsideTold(r.ticket, 'ok', { now: t0 + 62 * MIN });
  console.log(`§B18-2 다음 실행의 한 번이 통함 — 장부 cut ${L.cut?.kind ?? null} · consec ${L.consec} · acctBlockOf ${JSON.stringify(ACCT.acctBlockOf(old))}(수정 전: 저장 계정을 고친 뒤에도 30일 뒤 acct-cut)`);
  assert.equal(L.cut, null); assert.equal(ACCT.acctBlockOf(old), null);
  assert.equal(L.consec, consec0 + 1, '계정 셈은 잇는다 — 다음 도구 거부는 예전 셈으로 판정(어디서도 통하지 않음 → 거부 1 에서 다시 끊김)');
  assert.deepEqual(await ACCT.acctOutsideTry(old, { pass: 'op1|p', now: () => t0 + 63 * MIN }), { go: true, ticket: null }, '끊김이 없으면 예전 그대로(알리지 않음)');
  // 다음 도구 거부 — 바로 다시 끊긴다(통함 뒤 셈을 처음부터 세지 않는다 — 상한 표 그대로)
  const run = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, validate: async () => { throw authE(); } });
  const g = run.gateOf(old); const rel = await run.acquire(g, 'A');
  try { assert.equal(run.blockedWhy(g, 'A', old), null); run.begin(g, 'A', old); try { await run.reject(g, 'A', 'x', 'a9'); } finally { await run.end(g, 'A'); } } finally { rel(); }
  run.close();
  assert.equal(L.cut?.kind, 'nobasis', '거부 1 에서 다시 끊김');
});

test('§B18-3 물리 서버 SSH — 옛 값이 남은 서버는 식힘 뒤 시도된다(통하면 풀림) · 거부면 그 실행의 다른 서버는 접속 0 · 다른 실행은 식힘 뒤', async () => {
  ACCT._resetAcctMemoryForTest();
  const old = { username: 'root', password: 'OldPw!' };
  await cutHard(old, 31 * MIN);
  // 저장 계정을 고쳤다(도구들은 새 키 — 옛 키를 다시 보는 도구가 없다) — 옛 값이 남은 물리 서버를 그 값으로 연다
  const a = mkSsh((c) => c.password === 'OldPw!');
  const o = await a.ch.open(srv(50), 'root', 'OldPw!', { pass: 'op1|precheck' });
  console.log(`§B18-3 물리 서버 SSH(옛 값 — 그 서버에서는 맞음) login ${o.login} · 접속 ${a.calls.length} · 장부 cut ${ACCT._ledgerOfForTest(old)?.cut?.kind ?? null}(수정 전: login held · 접속 0)`);
  assert.equal(o.login, 'ok'); assert.equal(a.calls.length, 1);
  await o.session.close();
  assert.equal(ACCT._ledgerOfForTest(old).cut, null, '통함이 끊김을 푼다');
  const o2 = await a.ch.open(srv(51), 'root', 'OldPw!', { pass: 'op1|precheck' });
  assert.equal(o2.login, 'ok', '풀린 뒤 같은 실행의 다른 서버도'); await o2.session.close();
  // 거부하는 서버가 먼저 걸린 경우 — 그 한 번만 · 같은 실행의 다른 서버(맞는 값이어도)는 접속 0 · held(시각 없음)
  ACCT._resetAcctMemoryForTest();
  await cutHard(old, 31 * MIN);
  const b = mkSsh((c) => c.host !== '192.0.2.60' && c.password === 'OldPw!');
  const x = await b.ch.open(srv(60), 'root', 'OldPw!', { pass: 'op2|precheck' });
  const y = await b.ch.open(srv(61), 'root', 'OldPw!', { pass: 'op2|precheck' });
  const z = await b.ch.open(srv(61), 'root', 'OldPw!', { pass: 'op3|precheck' });
  assert.equal(x.login, 'reject');
  assert.deepEqual(y, { login: 'held', held: { why: 'acct-cut', until: null }, sent: false });
  assert.equal(z.login, 'held'); assert.ok(z.held.until > Date.now() + COOL - MIN, '다른 실행 — 방금 다시 끊겨 식힘 동안');
  assert.deepEqual(b.calls, ['192.0.2.60|root'], '실패 로그온 1 · 다른 서버 접속 0');
  assert.equal(ACCT._ledgerOfForTest(old).cut.hard, true);
  assert.ok(Date.now() - ACCT._ledgerOfForTest(old).cut.at < MIN, '그 거부를 장부가 셌다 — 다시 끊김(식힘 다시 · 결과 모름과 다르다)');
  // 다른 값(다른 키)은 막지 않는다 · 받아들인 결과는 장부에 알리지 않는다(끊김 없는 키 — 예전 그대로)
  const w = await b.ch.open(srv(61), 'root', 'Other!', { pass: 'op2|precheck' });
  assert.equal(w.login, 'reject'); assert.equal(ACCT._ledgerOfForTest({ username: 'root', password: 'Other!' }), null, '장부를 만들지 않는다');
});

test('§B18-4 엔진 사전 점검(실행 표지 없음 — 옛 엔진) — 식힘 뒤 그 값으로 들어가 점검한다 · 막힌 동안의 메모는 푸는 길을 말한다', async () => {
  ACCT._resetAcctMemoryForTest();
  const old = { username: 'root', password: 'OldPw!' };
  await cutHard(old, 31 * MIN);
  const a = mkSsh((c) => c.password === 'OldPw!');
  const r = await runTarget(a.ch, { key: 'bm:s70', host: '192.0.2.70', port: 22, family: 'linux', tries: [{ account: 'root', value: 'OldPw!', fp: 'fp_old_1234' }], want: { root: true, login: true, extra: [] } }, 'precheck', {});
  console.log(`§B18-4 엔진 사전 점검 state ${r.state} reason ${r.reason || '-'} held ${JSON.stringify(r.held || null)}(수정 전: unreachable · acct-held · 메모 '기다려도 풀리지 않습니다')`);
  assert.equal(r.state, 'pending', JSON.stringify(r)); assert.equal(r.held, undefined); assert.equal(a.calls.length, 1);
  // 식힘 안(방금 끊김) — 막고 메모가 '언제 · 어떻게' 를 말한다
  ACCT._resetAcctMemoryForTest();
  await cutHard(old, 0);
  const r2 = await runTarget(a.ch, { key: 'bm:s71', host: '192.0.2.71', port: 22, family: 'linux', tries: [{ account: 'root', value: 'OldPw!', fp: 'fp_old_1234' }] }, 'precheck', {});
  assert.deepEqual([r2.state, r2.reason, r2.held?.why], ['unreachable', 'acct-held', 'acct-cut']);
  const memo = H.heldNote(r2.held);
  console.log(`§B18-4 메모 ${JSON.stringify(memo)}`);
  assert.match(memo, /Z 뒤부터 실행마다 그 값으로 한 번 시도합니다\(통하면 풀림/);
  assert.equal(/기다려도 풀리지 않/.test(memo), false);
  assert.equal(memo.includes('OldPw!') || memo.includes('root'), false, '값 · 계정 이름 없음');
});

test('§B18-5 변경을 보낸 뒤 그 새 값의 확인(afterSend) — 장부가 막지 않는다 · 결과는 알린다(통함 → 끊김이 풀림) · 표지 없는 확인은 예전처럼 막히되 식힘 뒤 한 번', async () => {
  ACCT._resetAcctMemoryForTest();
  const neu = { username: 'root', password: 'NewPw!' };
  await cutHard(neu, 0);   // 저장 계정을 먼저 새 값으로 바꿔 둔 차례 — 도구들이 아직 안 바뀐 VM 에서 새 값을 거부당해 그 키가 끊겼다
  const a = mkSsh((c) => c.password === 'NewPw!');
  // 엔진이 afterSend 를 넘기지 않는 길(옛 엔진) — 식힘 안이면 막힌다(검증 대기 · acct-held)
  const v0 = await verifyTarget(a.ch, { key: 'bm:s80', host: '192.0.2.80', port: 22, family: 'linux', verify: [{ account: 'root', value: 'NewPw!', direct: true }] }, {});
  assert.deepEqual([v0.state, v0.accounts[0].login, a.calls.length], ['verify-pending', 'held', 0]);
  // 보낸 뒤의 확인(afterSend) — 막지 않는다
  const v1 = (await a.ch.validate(srv(80), 'root', 'NewPw!', { afterSend: true })).login;   // validate 는 글자가 아니라 {login, sent, …} 다(병합)
  console.log(`§B18-5 보낸 뒤 확인(afterSend) ${v1} · 접속 ${a.calls.length} · 장부 cut ${ACCT._ledgerOfForTest(neu)?.cut?.kind ?? null}(수정 전: 지금 · 7일 뒤 모두 verify-pending / held · 접속 0)`);
  assert.equal(v1, 'ok'); assert.equal(a.calls.length, 1);
  assert.equal(ACCT._ledgerOfForTest(neu).cut, null, '그 값이 통했다 — 끊김을 푼다');
  const v2 = await verifyTarget(a.ch, { key: 'bm:s80', host: '192.0.2.80', port: 22, family: 'linux', verify: [{ account: 'root', value: 'NewPw!', direct: true }] }, {});
  assert.equal(v2.state, 'changed', '풀린 뒤에는 표지 없는 확인도');
  // 보낸 뒤 확인의 거부 — 장부가 센다 · 굳은 끊김이면 다시 끊김(식힘 다시) — 그래도 보낸 뒤 확인은 막지 않는다
  ACCT._resetAcctMemoryForTest();
  const L = await cutHard(neu, 31 * MIN);
  const c0 = L.consec; const at0 = L.cut.at;
  const b = mkSsh(() => false);
  assert.equal((await b.ch.validate(srv(81), 'root', 'NewPw!', { afterSend: true })).login, 'unknown', '거부는 검증 대기(모름 — H5 그대로)');
  assert.equal(L.consec, c0 + 1); assert.ok(L.cut.at > at0, '다시 끊김');
  assert.equal((await b.ch.validate(srv(82), 'root', 'NewPw!', { afterSend: true })).login, 'unknown', '다음 서버의 보낸 뒤 확인도 막지 않는다');
  assert.equal(b.calls.length, 2);
  assert.equal((await b.ch.open(srv(83), 'root', 'NewPw!', { pass: 'op9|verify' })).login, 'held', '표지 없는 로그인(보낸 값이 아님)은 식힘 동안 막힌다');
  assert.equal(b.calls.length, 2);
  // 7일 뒤(표지 없는 확인 · 실행 표지 없음) — 식힘 뒤 한 번은 나간다(예전: 영영 검증 대기)
  ACCT._resetAcctMemoryForTest();
  await cutHard(neu, 7 * 86_400_000);
  const c = mkSsh((x) => x.password === 'NewPw!');
  const v7 = await verifyTarget(c.ch, { key: 'bm:s84', host: '192.0.2.84', port: 22, family: 'linux', verify: [{ account: 'root', value: 'NewPw!', direct: true }] }, {});
  assert.deepEqual([v7.state, c.calls.length], ['changed', 1]);
});

/* ══════════════════ 한 번 상한 · 동시 · 시한 ══════════════════ */

test('한 번 상한 — 같은 실행의 대상 여섯이 동시에 같은 키(거부): 실패 로그온 1 · 다섯은 held · 통하면 기다리던 대상이 모두 들어간다', async () => {
  for (const accept of [false, true]) {
    ACCT._resetAcctMemoryForTest();
    const old = { username: 'root', password: 'OldPw!' };
    await cutHard(old, 31 * MIN);
    const a = mkSsh(() => accept, { slow: 20 });
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => a.ch.open(srv(100 + i), 'root', 'OldPw!', { pass: 'opX|change' })));
    for (const r of rs) await r.session?.close();
    const logins = rs.map((r) => r.login).sort();
    console.log(`한 번 상한 accept=${accept} — 접속 ${a.calls.length} · 결과 ${JSON.stringify(logins)}`);
    if (accept) { assert.equal(a.calls.length, 6, '첫 대상이 통해 끊김이 풀리면 기다리던 대상이 들어간다'); assert.deepEqual(logins, Array(6).fill('ok')); }
    else { assert.equal(a.calls.length, 1, '실패 로그온 1'); assert.deepEqual(logins, ['held', 'held', 'held', 'held', 'held', 'reject']); }
  }
});

test('한 번 상한 — 실행 표지가 없으면(옛 엔진) 그 키에 식힘마다 1 · 보내지 않은 시도(닿지 못함 · 호스트 키)는 한 번으로 세지 않는다 · 결과 모름은 쓴 것', async () => {
  ACCT._resetAcctMemoryForTest();
  const old = { username: 'root', password: 'OldPw!' };
  const L = await cutHard(old, 31 * MIN);
  // 닿지 못함(비밀번호를 보내기 전) — 그 실행의 한 번을 쓰지 않는다
  const down = createSshChannel({ _withSsh: async () => { throw Object.assign(new Error('connect ECONNREFUSED 192.0.2.90:22'), { code: 'ECONNREFUSED' }); } });
  assert.equal((await down.open(srv(90), 'root', 'OldPw!', { pass: 'opY|precheck' })).login, 'unreachable');
  assert.equal(L.out?.spent.size ?? 0, 0, '보내지 않았다 — 쓰지 않음');
  // 보낸 뒤 끊김(결과 모름) — 세지 않되 그 실행은 한 번을 씀 · 다른 실행은 그 시각부터 식힘
  const cutAfter = createSshChannel({ _withSsh: async (creds) => { creds.onPasswordSent?.(); throw Object.assign(new Error('Connection closed by remote host'), {}); } });
  const c0 = L.consec;
  assert.equal((await cutAfter.open(srv(91), 'root', 'OldPw!', { pass: 'opY|precheck' })).login, 'unreachable');
  assert.equal(L.consec, c0, '결과 모름은 세지 않는다');
  assert.deepEqual(await H.holdGate('root', 'OldPw!', { pass: 'opY|precheck' }).then((x) => x.held), { why: 'acct-cut', until: null });
  const other = (await H.holdGate('root', 'OldPw!', { pass: 'opZ|precheck' })).held;
  assert.equal(other?.why, 'acct-cut'); assert.ok(other.until > Date.now() + COOL - MIN);
  // 표지 없음 — 한 번에 하나 · 거부 뒤 식힘(실행 경계 대신 시간 경계)
  ACCT._resetAcctMemoryForTest();
  await cutHard(old, 31 * MIN);
  const a = mkSsh(() => false);
  const r1 = await a.ch.open(srv(92), 'root', 'OldPw!');
  const r2 = await a.ch.open(srv(93), 'root', 'OldPw!');
  assert.deepEqual([r1.login, r2.login, a.calls.length], ['reject', 'held', 1]);
  assert.ok(r2.held.until > Date.now() + COOL - MIN);
});

test('한 번 상한 — 알리지 않은 시도는 시한(OUT_FLY_MS) 뒤 결과 모름으로 접힌다(기다리던 대상이 영영 묶이지 않음) · 신호가 오면 기다리지 않고 막음', async () => {
  ACCT._resetAcctMemoryForTest();
  const old = { username: 'svc', password: 'Fly#1' };
  const L = await cutHard(old, 31 * MIN);
  const t0 = Date.now();
  const r = await ACCT.acctOutsideTry(old, { pass: 'opF|p', now: () => t0 });
  assert.equal(r.ticket.kind, 'try');
  // 다른 대상 — 신호(대상 시한)가 이미 왔으면 기다리지 않는다
  const ac = new AbortController(); ac.abort();
  assert.deepEqual(await ACCT.acctOutsideTry(old, { pass: 'opF|p', signal: ac.signal, now: () => t0 + 1 }), { go: false, why: 'acct-cut', until: null });
  // 시한 뒤 — 결과 모름(그 실행은 쓴 것 · 다른 실행은 그 시각부터 식힘)
  assert.deepEqual(await ACCT.acctOutsideTry(old, { pass: 'opF|p', now: () => t0 + ACCT.OUT_FLY_MS }), { go: false, why: 'acct-cut', until: null });
  assert.deepEqual(await ACCT.acctOutsideTry(old, { pass: 'opG|p', now: () => t0 + ACCT.OUT_FLY_MS }), { go: false, why: 'acct-cut', until: t0 + COOL });
  assert.equal(L.out.fly, null);
  // 늦게 온 결과(거부)는 여전히 장부가 센다
  const c0 = L.consec;
  ACCT.acctOutsideTold(r.ticket, 'reject', { now: t0 + ACCT.OUT_FLY_MS + 1 });
  assert.equal(L.consec, c0 + 1);
  // 실행 표지는 회차 id 꼴만(다른 꼴은 표지 없음) · 기억하는 실행 수에 상한
  assert.equal((await ACCT.acctOutsideTry(old, { pass: 'op F p', now: () => t0 + 10 * COOL })).ticket?.pass, null);
  const o = L.out;
  for (let i = 0; i < ACCT.OUT_PASSES_MAX + 10; i += 1) o.spent.set(`x${i}`, i);
  ACCT.acctOutsideTold({ k: ACCT.acctKeyOf(old), kind: 'try', id: -1, pass: 'last' }, 'sent', { now: t0 + 11 * COOL });
  assert.ok(o.spent.size <= ACCT.OUT_PASSES_MAX + 10 && o.spent.has('last'));
});

test('보내지 않음 · 값이 맞음 · 비밀번호 없이 받아 줌 — 한 번으로 세지 않는다(다음 대상이 다시 본다) · 비밀번호를 묻지 않고 받아 준 로그인은 끊김을 풀지 않는다', async () => {
  ACCT._resetAcctMemoryForTest();
  const old = { username: 'root', password: 'OldPw!' };
  const L = await cutHard(old, 31 * MIN);
  const c0 = L.consec; const at0 = L.cut.at;
  // 비밀번호 방식을 받지 않음(보내지 않음) · 값은 맞고 다른 인증을 더 요구(more-auth) — 실패 로그온이 아니다
  const noPw = createSshChannel({ _withSsh: async () => { throw Object.assign(new Error('All configured authentication methods failed'), { level: 'client-authentication' }); } });
  assert.equal((await noPw.open(srv(110), 'root', 'OldPw!', { pass: 'opN|p' })).login, 'no-password');
  const more = createSshChannel({ _withSsh: async (creds) => { creds.onPasswordSent?.(); throw Object.assign(new Error('All configured authentication methods failed'), { level: 'client-authentication', partialAuth: true }); } });
  assert.equal((await more.open(srv(111), 'root', 'OldPw!', { pass: 'opN|p' })).login, 'more-auth');
  // 비밀번호를 받기 전에 받아 줌(pw-unasked) — 값의 근거가 아니다: 끊김을 풀지 않는다(pwrotateNoPw 와 같은 까닭)
  const unasked = createSshChannel({ _withSsh: async (creds, fn) => fn({ exec: async () => ({ code: 0, stdout: PROBE, stderr: '' }) }) });
  assert.equal((await unasked.open(srv(112), 'root', 'OldPw!', { pass: 'opN|p' })).login, 'pw-unasked');
  assert.deepEqual([L.consec, L.cut?.at, L.cut?.hard, L.out?.spent.size ?? 0, L.out?.fly ?? null], [c0, at0, true, 0, null], '세지 않고 · 쓰지 않고 · 풀지 않는다');
  // 그래서 같은 실행의 다음 대상이 그 한 번을 쓴다
  const a = mkSsh(() => true);
  const o = await a.ch.open(srv(113), 'root', 'OldPw!', { pass: 'opN|p' });
  assert.equal(o.login, 'ok'); await o.session.close();
  assert.equal(L.cut, null);
});

test('도구의 깨끗한 통함이 끊김을 지우면 장부 밖 기억(한 번을 쓴 실행)도 지운다 — 그 뒤 새로 끊기면 같은 실행도 식힘 뒤 한 번 · 굳은 끊김이어도 그 vCenter 만 멈춤(식힘 안)은 그대로 막는다', async () => {
  ACCT._resetAcctMemoryForTest();
  const cr = { username: 'svc', password: 'Again#1' };
  const L = await cutHard(cr, 62 * MIN);
  const back = () => Date.now() - 31 * MIN;
  const r = await ACCT.acctOutsideTry(cr, { pass: 'opR|p', now: back });
  ACCT.acctOutsideTold(r.ticket, 'reject', { now: back() });
  assert.ok(L.out.spent.has('opR|p'));
  // 도구의 수동 실행(식힘 뒤 한 번)이 그 키로 통함 — 깨끗한 통함이 끊김 · 근거 없음 · 계정 셈을 지운다
  const run = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, manual: true, validate: async () => { throw authE(); } });
  { const g = run.gateOf(cr); const rel = await run.acquire(g, 'Z'); try { assert.equal(run.blockedWhy(g, 'Z', cr), null, '수동 — 식힘 뒤 다시 연다'); const gen = run.begin(g, 'Z', cr); run.succeed(g, 'Z', gen, cr, { vcId: 'Z', moref: 'z1', creds: cr, vmId: 'z1' }); await run.end(g, 'Z'); } finally { rel(); } }
  run.close();
  assert.equal(L.cut, null);
  assert.equal(L.out, null, '장부 밖 기억도 지웠다');
  // 새 끊김(31분 전) — 같은 실행 표지도 다시 한 번
  await cutHard(cr, 31 * MIN);
  const r2 = await ACCT.acctOutsideTry(cr, { pass: 'opR|p' });
  assert.equal(r2.ticket?.kind, 'try'); ACCT.acctOutsideTold(r2.ticket, 'none');
  // 굳은 끊김(식힘 지남) + 그 vCenter 만 멈춤(식힘 안) — 게스트 통로는 그 vCenter 멈춤으로 막는다
  const vs = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, validate: async () => { throw authE(); } });
  L.vcs.set('VS', { okAt: -Infinity, rej: { vms: new Set(), n: 0 }, stopped: true, stopId: 1, stopAt: Date.now(), creds: cr, wrs: new Map(), msg: '', inflight: 0 });
  vs.close();
  const h = await ACCT.acctOutsideTry(cr, { pass: 'opR|q', vcId: 'VS' });
  assert.equal(h.why, 'vc-stop'); assert.ok(h.until > Date.now());
  assert.equal(L.out?.fly ?? null, null, '막았으면 날리지 않는다');
});

test('장부 결정이 걸려 있으면(확인 중) 장부 밖 통함은 그 결정에 맡긴다 — 무른 끊김을 다시 연 수동 실행의 확인이 판정 못 함이면 수동 회복(굳은 끊김 · 표지)', async () => {
  ACCT._resetAcctMemoryForTest();
  const cr = { username: 'svcs', password: 'Soft#1' };
  const past = Date.now() - 31 * MIN;
  const unk = () => Object.assign(new Error('시한'), {});
  // 무른 끊김(통한 적 있음 · 확인을 판정 못 함) — 31분 전
  const r1 = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, now: () => past, sessionOf: () => ({}), validate: async () => { throw unk(); } });
  const one = async (run, vc, vm, ok) => { const g = run.gateOf(cr); const rel = await run.acquire(g, vc); try { if (run.blockedWhy(g, vc, cr)) return 'skip'; const gen = run.begin(g, vc, cr); try { if (ok) { run.succeed(g, vc, gen, cr, { vcId: vc, moref: vm, creds: cr, vmId: vm }); return 'ok'; } await run.reject(g, vc, 'x', vm); return 'rej'; } finally { await run.end(g, vc); } } finally { rel(); } };
  await one(r1, 'E', 'e0', true);
  for (const vm of ['f1', 'f2', 'f3']) await one(r1, 'F', vm, false);
  r1.close();
  const L = ACCT._ledgerOfForTest(cr);
  assert.deepEqual([L.cut?.kind, L.cut?.hard], ['unconfirmed', false], '시험 준비: 무른 끊김');
  // 수동 실행이 식힘 뒤 다시 연다 — 거부 하나가 확인을 부르고, 확인 호출이 끝나기 전에 장부 밖(보낸 뒤 확인)이 통함을 알린다
  let release; const gate = new Promise((r) => { release = r; });
  const r2 = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, manual: true, sessionOf: () => ({}), validate: async () => { await gate; throw unk(); } });
  const pending = one(r2, 'F', 'f4', false);
  for (let i = 0; i < 50 && L.state !== 'confirming'; i += 1) await new Promise((r) => setImmediate(r));
  assert.equal(L.state, 'confirming', '확인 중');
  const t = await ACCT.acctOutsideTry(cr, { afterSend: true });
  ACCT.acctOutsideTold(t.ticket, 'ok');
  assert.equal(L.cut?.kind, 'unconfirmed', '결정이 걸려 있어 끊김을 풀지 않는다');
  release();
  assert.equal(await pending, 'rej');
  r2.close();
  assert.deepEqual([L.cut?.kind, L.cut?.hard, L.cut?.spent], ['unconfirmed', true, true], '다시 판정 못 함 → 수동 회복(그 결정 그대로)');
});

test('2단계 오류 둘(묶음 A 의 sshExec — 꼴은 sshSecondFactorError 그대로) — 첫 대화에서 코드를 물음은 more-auth(보내지 않음 · 한 번으로 세지 않음) · 둘째 대화부터는 보낸 뒤 판정 모름(error · 장부는 결과 모름 · 세지 않음) · 기존 값 찾기는 둘 다 다음 후보를 넣지 않는다', async () => {
  const first = () => Object.assign(new Error('SSH 로그인에서 서버가 비밀번호와 함께 일회용 코드 · 토큰을 물어 답하지 않았습니다(비밀번호를 보내지 않았습니다 — 2단계 인증은 지원하지 않습니다)'), { level: 'client-authentication', code: 'SSH_SECOND_FACTOR', sshSecondFactor: true });
  const later = () => Object.assign(new Error('SSH 로그인 중 서버가 비밀번호 다음에 일회용 코드 · 토큰을 물어 답하지 않고 끝냈습니다(비밀번호는 보냈습니다 — 맞았는지는 모릅니다 · 2단계 인증은 지원하지 않습니다)'), { code: 'SSH_SECOND_FACTOR_UNSURE', sshSecondFactor: true, pwVerdictUnknown: true });
  const partial = () => Object.assign(new Error('SSH 2단계 인증을 마치지 못함(비밀번호 뒤 서버가 일회용 코드 · 토큰을 요구 — 보내지 않았습니다)'), { level: 'client-authentication', code: 'SSH_SECOND_FACTOR', sshSecondFactor: true, partialAuth: true });
  const mk = (mkErr, sends) => { const calls = []; return { calls, ch: createSshChannel({ _withSsh: async (creds) => { calls.push(creds.password); if (sends) creds.onPasswordSent?.(); throw mkErr(); } }) }; };
  // 통로의 판정 — 수정 전: first 는 'no-password'(서버가 비밀번호 로그인을 받지 않음 — 틀린 사유)
  assert.equal((await mk(first, false).ch.open(srv(120), 'root', 'X#1')).login, 'more-auth');
  assert.equal((await mk(partial, true).ch.open(srv(120), 'root', 'X#1')).login, 'more-auth', '부분 성공은 예전 그대로');
  assert.equal((await mk(later, true).ch.open(srv(120), 'root', 'X#1')).login, 'error', '보낸 뒤 판정 모름 — more-auth 가 아니다(러너가 보낸 more-auth 를 맞은 값으로 읽는다)');
  assert.deepEqual(await mk(first, false).ch.validate(srv(120), 'root', 'X#1'), { login: 'more-auth', sent: false, code: 'more-auth' });
  assert.deepEqual(await mk(later, true).ch.validate(srv(120), 'root', 'X#1'), { login: 'error', sent: true, code: 'more-auth' });
  // 판정은 표지(pwVerdictUnknown)로 — 글에 기대지 않는다(끊김 낱말이 든 글이어도 '닿지 못함' 이 아니다 · 보낸 뒤다)
  const laterClosed = () => Object.assign(later(), { message: 'SSH 로그인 중 코드를 물은 뒤 연결이 끊겼습니다' });
  assert.equal((await mk(laterClosed, true).ch.open(srv(120), 'root', 'X#1')).login, 'error');
  // 장부(굳은 끊김 · 식힘 지남): first 는 보내지 않음 — 한 번을 쓰지 않는다 · later 는 결과 모름 — 그 실행은 한 번을 쓰고 식힘 · 둘 다 계정 셈은 그대로
  for (const [name, mkErr, sends, spent] of [['first', first, false, false], ['later', later, true, true]]) {
    ACCT._resetAcctMemoryForTest();
    const cr = { username: 'root', password: 'X#1' };
    const L = await cutHard(cr, 31 * MIN);
    const c0 = L.consec; const at0 = L.cut.at;
    const a = mk(mkErr, sends);
    await a.ch.open(srv(121), 'root', 'X#1', { pass: `op2f|${name}` });
    assert.deepEqual([L.consec, L.cut.at, L.out?.spent.has(`op2f|${name}`) ?? false, L.out?.fly ?? null], [c0, at0, spent, null], name);
    const again = await a.ch.open(srv(122), 'root', 'X#1', { pass: `op2f|${name}` });
    assert.equal(again.login === 'held', spent, `${name} — 같은 실행의 다음 서버`);
  }
  // 엔진의 기존 값 찾기 — 둘 다 그 계정의 다음 후보를 넣지 않는다(비밀번호를 더 보내지 않음)
  ACCT._resetAcctMemoryForTest();
  // 병합: later 의 사유는 'network' 가 아니라 'more-auth' 다(사람이 할 일은 망이 아니라 그 서버의 2단계 인증이다) · 보낸 값은 답을 가리지 못한 시도('unclear') 한 줄로 적는다 —
  //   비밀번호가 서버로 나갔으므로 틀린 값이었으면 PAM 이 실패로 셌다: 적지 않으면 다시 점검할 때마다 시도 상한 없이 같은 값이 나간다. 거부(reject)로는 적지 않는다(값이 틀렸다는 뜻이 아니다)
  for (const [mkErr, sends, want, rows] of [[first, false, ['unreachable', 'more-auth'], []], [later, true, ['unreachable', 'more-auth'], [{ account: 'root', fp: 'fpa1111111', result: 'unclear' }]]]) {
    const a = mk(mkErr, sends);
    const r = await runTarget(a.ch, { key: 'bm:s130', host: '192.0.2.130', port: 22, family: 'linux', tries: [{ account: 'root', value: 'A#1', fp: 'fpa1111111' }, { account: 'root', value: 'B#2', fp: 'fpb2222222' }] }, 'precheck', {});
    assert.deepEqual([r.state, r.reason], want, JSON.stringify(r));
    assert.equal(a.calls.length, 1, '다음 후보를 보내지 않았다');
    assert.deepEqual(r.attempts, rows, '거부로 적지 않는다(보내지 않았으면 시도 기록 없음 · 보냈으면 가리지 못한 시도 한 줄)');
  }
});

/* ══════════════════ 게스트 통로 ══════════════════ */

test('게스트 통로 — 같은 규칙(식힘 뒤 실행마다 한 번 · 보낸 뒤 확인은 막지 않음) · 그 vCenter 만 멈춤은 그대로 막되 보낸 뒤 확인은 막지 않는다 · 결과에 값이 없다', async () => {
  ACCT._resetAcctMemoryForTest();
  const log = []; const vms = { 'vm-1': { svcp: 'Right#P1' }, 'vm-2': { svcp: 'Other#9' } };
  const api = {
    async validateGuestCreds(c, moref, cr, o = {}) { o.onAsk?.(); const ok = vms[moref]?.[cr.username] === cr.password; log.push(`validate|${moref}|${ok ? 'ok' : 'reject'}`); if (!ok) throw authE(); return true; },
    async guestManagerRefs() { return null; },
  };
  const g = createGuestChannel({ clientFor: async () => ({ c: {}, dlHostsOf: () => [] }), _api: api, pollMs: 1, runMs: 50 });
  const gT = (moref, vc = 'VC9') => ({ key: `vm:${vc}:${moref}`, family: 'linux', vcenterId: vc, moref });
  const cr = { username: 'svcp', password: 'Right#P1' };
  await cutHard(cr, 31 * MIN);
  // 거부하는 VM 이 먼저 — 실패 로그온 1 · 같은 실행의 맞는 VM 도 held
  const L = ACCT._ledgerOfForTest(cr); const c0 = L.consec;
  assert.equal((await g.open(gT('vm-2'), 'svcp', 'Right#P1', { pass: 'opG|precheck' })).login, 'reject');
  assert.deepEqual([L.consec, L.out?.fly ?? null], [c0 + 1, null], '거부를 장부가 셌다 · 날아가는 표지를 거뒀다(기다리던 대상이 묶이지 않는다)');
  const h = await g.open(gT('vm-1'), 'svcp', 'Right#P1', { pass: 'opG|precheck' });
  assert.deepEqual(h, { login: 'held', held: { why: 'acct-cut', until: null }, sent: false });
  assert.deepEqual(log, ['validate|vm-2|reject']);
  // 보낸 뒤 확인 — 막지 않는다 · 통하면 끊김을 푼다
  assert.equal((await g.validate(gT('vm-1'), 'svcp', 'Right#P1', { afterSend: true })).login, 'ok');
  assert.equal(ACCT._ledgerOfForTest(cr).cut, null);
  assert.equal(JSON.stringify(h).includes('Right#P1'), false);
  // 열기(로그인 계정 자신) 한 번이 통함 — 끊김을 푼다
  ACCT._resetAcctMemoryForTest(); log.length = 0;
  await cutHard(cr, 31 * MIN);
  const ok = await g.open(gT('vm-1'), 'svcp', 'Right#P1', { pass: 'opG2|precheck' });
  assert.equal(ok.login, 'ok'); await ok.session.close();
  assert.equal(ACCT._ledgerOfForTest(cr).cut, null);
  // 그 vCenter 만 멈춤(식힘 안)은 표지 없는 열기를 막고 · 보낸 뒤 확인은 막지 않는다
  ACCT._resetAcctMemoryForTest(); log.length = 0;
  const cv = { username: 'svcp', password: 'Right#P1' };
  const run = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, validate: async () => { throw authE(); } });
  for (const vm of ['s1', 's2', 's3']) { const gg = run.gateOf(cv); const rel = await run.acquire(gg, 'VC1'); try { if (run.blockedWhy(gg, 'VC1', cv)) continue; run.begin(gg, 'VC1', cv); try { await run.reject(gg, 'VC1', 'x', vm); } finally { await run.end(gg, 'VC1'); } } finally { rel(); } }
  run.close();
  assert.equal((await g.open(gT('vm-1', 'VC1'), 'svcp', 'Right#P1', { pass: 'opH|p' })).held?.why, 'vc-stop');
  assert.equal(log.length, 0);
  assert.equal((await g.validate(gT('vm-1', 'VC1'), 'svcp', 'Right#P1', { afterSend: true })).login, 'ok');
  assert.deepEqual(log, ['validate|vm-1|ok']);
});

/* ══════════════════ 모양 · 문구 ══════════════════ */

test('모양 — 통로는 로그인 함수보다 먼저 holdGate · 결과를 알리는 길은 acctOutsideTold 하나 · 표지 · 메모 · 결과에 비밀번호 없음 · 갈래별 메모', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src', 'pwrotate');
  const s = stripComments(fs.readFileSync(path.join(SRC, 'chSsh.js'), 'utf8'));
  assert.ok(s.indexOf('holdGate(') > 0 && s.indexOf('holdGate(') < s.indexOf('holdSsh({'));
  const g = stripComments(fs.readFileSync(path.join(SRC, 'chGuest.js'), 'utf8'));
  // 병합: 열기 · 확인의 로그온이 한 곳(logon)으로 모였다 — 그 안에서 vCenter 접속(reach) · 로그온(askLogon)보다 먼저 묻고, 열기도 확인도 그 길로만 묻는다
  const lg = g.indexOf('const logon = async'); const op = g.indexOf('const open = async'); const va = g.indexOf('async validate('); const gate = g.indexOf('holdGate(', lg);
  assert.ok(lg > 0 && op > lg && va > op && gate > lg && gate < g.indexOf('reach(', lg) && gate < g.indexOf('askLogon(', lg) && g.indexOf('askLogon(', lg) < op, `${[lg, gate, op, va]}`);
  assert.deepEqual([(g.match(/holdGate\(/g) || []).length, (g.match(/\bapi\.validateGuestCreds\(/g) || []).length, (g.match(/\baskLogon\(/g) || []).length, (g.match(/\breach\(/g) || []).length], [1, 1, 1, 1], '로그온 · 접속을 부르는 곳은 logon 하나');
  for (const at of [op, va]) { const end = at === op ? va : g.length; const body = g.slice(at, end); const first = body.indexOf('logon('); assert.ok(first > 0 && !/validateGuestCreds|vcOf\(|clientFor\(/.test(body.slice(0, first)), '로그온은 logon 으로 · 그 앞에 접속이 없다'); }
  const hold = stripComments(fs.readFileSync(path.join(SRC, 'acctHold.js'), 'utf8'));
  assert.equal((hold.match(/acctOutsideTold\(/g) || []).length, 1, '결과를 알리는 곳은 하나');
  for (const src of [s, g]) assert.equal(/acctOutsideTold|acctOutsideTry/.test(src), false, '통로는 장부를 직접 부르지 않는다(acctHold 하나)');
  // 표지에 비밀번호가 없다
  ACCT._resetAcctMemoryForTest();
  const cr = { username: 'root', password: 'Sekret#77' };
  await cutHard(cr, 31 * MIN);
  const r = await ACCT.acctOutsideTry(cr, { pass: 'opS|p' });
  assert.equal(JSON.stringify(r).includes('Sekret#77'), false); assert.equal(JSON.stringify(ACCT._ledgerOfForTest(cr).out, (k, v) => (v instanceof Map ? [...v] : v)).includes('Sekret#77'), false);
  ACCT.acctOutsideTold(r.ticket, 'none');
  // 메모 — 갈래마다 푸는 길(숫자는 시각뿐 · 백틱 없음)
  const now = Date.now();
  const notes = [H.heldNote({ why: 'acct-cut', until: now + MIN }), H.heldNote({ why: 'acct-cut', until: null }), H.heldNote({ why: 'acct-cool', until: now + MIN }), H.heldNote({ why: 'vc-stop', until: now + MIN })];
  assert.match(notes[0], /실행마다 그 값으로 한 번 시도합니다/); assert.match(notes[1], /다음 실행이 한 번 더 시도합니다/);
  assert.match(notes[2], /뒤 풀림 — 그 뒤 다시 대기로 돌리거나 검증을 다시 돌리세요/); assert.match(notes[3], /다른 vCenter 는 막지 않음/);
  for (const n of notes) { assert.equal(n.includes('`'), false); assert.ok(n.length <= 160, `메모 길이 ${n.length}`); }
  // 엣지 회신 정제 — 굳은 끊김도 시각을 싣는다(하루 넘게 앞선 시각은 버림)
  assert.deepEqual(H.cleanHeld({ why: 'acct-cut', until: now + MIN }, now), { why: 'acct-cut', until: Math.round(now + MIN) });
  assert.deepEqual(H.cleanHeld({ why: 'acct-cut', until: now + 2 * 86_400_000 }, now), { why: 'acct-cut', until: null });
});

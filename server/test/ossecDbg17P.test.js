import './_isolateConfig.js';
/**
 * v3.12x OS 보안 점검 — 디버깅 17회차 P 묶음 회귀(관리자 비밀번호 일괄 변경 pwrotate ↔ OS 보안 게스트 계정 장부 ossec/acctGate.js).
 * 근거: 16회차 반증 R(R16-M2 · 남긴 것 P-1) · 사용자 결정 3(P-1 '끊김만 봄' — 12-22) · 메인 결정 R16-M2 ①.
 *
 *  P-1   게스트 작업(chGuest) · SSH(chSsh) 로그온 **전에** 그 계정 키(이름 · 값)의 장부 끊김 · 식힘(acctBlockOf)을 보고, 막혔으면 보내지 않는다 —
 *        통로 login 'held' · 기존 값 찾기는 다음 후보로 · 하나라도 막혔으면 '닿지 못함' 사유 acct-held(시도 기록 · 거부 셈 밖 · '후보 불일치' 가 아니다 · 다시 대기로) ·
 *        검증은 '검증 대기' 사유 acct-held(덮기 전 사유를 두었다가 풀리면 되돌림) · 재검증은 상태 그대로 · 메모만 · 엣지 회신 정제(held 칸 · 사유 · login) ·
 *        게스트는 그 vCenter 만 멈춤도 · SSH(물리 서버)는 계정 단위만 · 장부에는 아무것도 넘기지 않는다(읽기 전용).
 *  M2 ①  비밀번호가 바뀐(검증된) VM 은 옛 키의 확인 후보에서 뺀다(forgetVm) — credsync.syncStored(VM 전용 칸으로 옮길 때 · 쓰기를 기다리지 않음) ·
 *        exec.runBatch(저장 계정 갱신이 꺼진 회차 · 법인 엣지에서도 — 그 VM 의 저장 계정 키 + 이 묶음의 옛 후보 값). 결과 모름 · 검증 대기 · 확인 필요는 빼지 않는다.
 * 가짜 통로 · 가짜 게스트 API 만 쓴다(서버 · vCenter 에 접속하지 않는다). 절대 시간 단언 없음(장부 시계는 실제 시각 — 식힘은 '지금부터 30분 안').
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ossecdbg17p-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'live';   // 실제 모드의 일을 시험한다 — 데모는 등록부에 쓰지도 엣지에 맡기지도 않는다(v3.123)
delete process.env.SSRF_ALLOW_LOOPBACK;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const ACCT = await import('../src/ossec/acctGate.js');
const H = await import('../src/pwrotate/acctHold.js');
const C = await import('../src/pwrotate/classify.js');
const { createGuestChannel } = await import('../src/pwrotate/chGuest.js');
const { createSshChannel } = await import('../src/pwrotate/chSsh.js');
const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js');
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
const X = await import('../src/pwrotate/exec.js');
const CS = await import('../src/pwrotate/credsync.js');
const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const E = await import('../src/pwrotate/edgeOps.js');
const Lg = await import('../src/pwrotate/ledger.js');
const St = await import('../src/pwrotate/settings.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const W = await import('../src/agent/pwrotateWorker.js');
const GSET = await import('../src/gpu/settings.js');

/* ── 장부 하네스(가짜 가드 — ossecDbg17Ra 와 같은 꼴) ── */
function memGuard(clock = () => Date.now()) {
  const book = new Map();
  const hash = (d) => `${d?.username}\u0000${d?.password}`;
  return {
    book,
    markAuthStopped(id, dev, reason) { const p = book.get(id); const same = p?.h === hash(dev); const r = { since: same ? p.since : clock(), at: clock(), attempts: (same ? p.attempts : 0) + 1, reason, h: hash(dev) }; book.set(id, r); return r; },
    clearAuthStop(id) { return book.delete(id); },
    peekAuthStop(dev) { const r = book.get(dev.id); return r && r.h === hash(dev) ? r : null; },
    authStopFor(dev) { return this.peekAuthStop(dev); },
    unreadable: () => null,
  };
}
const stopDevOf = (vcId, cr) => ({ id: `acct|${vcId}|${cr.username}`, username: cr.username, password: cr.password });
const authE = () => Object.assign(new Error('게스트 로그인 실패'), { guestAuth: true });
async function target(run, vc, vm, cr, ok) {
  run.periodic(vc, cr);
  const g = run.gateOf(cr);
  const rel = await run.acquire(g, vc);
  try {
    if (run.periodic(vc, cr).skip) return 'skip';
    if (run.blockedWhy(g, vc, cr)) return 'skip';
    const gen0 = run.begin(g, vc, cr);
    try {
      if (ok) { run.succeed(g, vc, gen0, cr, { vcId: vc, moref: vm, creds: cr, vmId: vm }); return 'ok'; }
      await run.reject(g, vc, '게스트 로그인 실패', vm); return 'rej';
    } finally { await run.end(g, vc); }
  } finally { rel(); }
}
/** 굳은 끊김(어디서도 통하지 않음 — vCenter 둘 · 서로 다른 VM 넷) — acctBlockOf 'acct-cut'. */
async function cutHard(cr) {
  const run = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, validate: async () => { throw authE(); } });
  for (const [vc, vm] of [['cA', 'a1'], ['cA', 'a2'], ['cB', 'b1'], ['cB', 'b2']]) await target(run, vc, vm, cr, false);
  run.close();
  assert.equal(ACCT.acctBlockOf(cr)?.why, 'acct-cut', '시험 준비: 굳은 끊김');
}
/** 그 vCenter 만 멈춤(서로 다른 VM 셋) — acctBlockOf(…, { vcId }) 'vc-stop'. */
async function stopVc(cr, vc) {
  const run = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, validate: async () => { throw authE(); } });
  for (const vm of ['s1', 's2', 's3']) await target(run, vc, `${vc}-${vm}`, cr, false);
  run.close();
  assert.equal(ACCT.acctBlockOf(cr, { vcId: vc })?.why, 'vc-stop', '시험 준비: 그 vCenter 만 멈춤');
}
/** 무른 끊김(통한 적 있음 · 확인을 판정 못 함) — acctBlockOf 'acct-cool'(풀리는 시각 있음). */
async function coolSoft(cr) {
  const run = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, sessionOf: () => ({}), validate: async () => { throw new Error('시한'); } });
  await target(run, 'cE', 'e0', cr, true);
  for (const vm of ['e1', 'e2', 'e3']) await target(run, 'cF', vm, cr, false);
  run.close();
  assert.equal(ACCT.acctBlockOf(cr)?.why, 'acct-cool', '시험 준비: 식힘');
}
const candOf = (cr, vc) => (ACCT._ledgerOfForTest(cr)?.good?.get(vc) || []).map((x) => x.vmId);

/* ── 가짜 게스트 API(실제 chGuest 가 부른다) · 가짜 SSH(실제 chSsh 가 부른다) — 부른 것을 모두 센다 ── */
// 병합: 합친 점검은 묻지 않는 sudo 가 입력을 기록하는지도 답한다(`PWR log=no`) — 그 줄이 없으면 '기록하지 않는다고 확인하지 못함' 이라 sudo 로 새 값을 넘기지 않는다(제외)
const PROBE = 'PWR uid=1000\nPWR user=admin\nPWR root=0\nPWR log=no\nPWR esc=sudo-nopasswd\nPWR acct=root local\nPWR acct=admin local\nPWR end\n';
function gapi(vms, log) {
  const auth = (moref, cr) => { if (vms[moref]?.[cr.username] !== cr.password) throw Object.assign(new Error('InvalidGuestLogin'), { guestAuth: true }); };
  return {
    async validateGuestCreds(c, moref, cr) { log.push(`validate|${moref}|${cr.username}|${vms[moref]?.[cr.username] === cr.password ? 'ok' : 'reject'}`); auth(moref, cr); return true; },
    async guestManagerRefs() { return null; },
    async startGuestScript(c, moref, cr, text, { files = [] } = {}) { log.push(`start|${moref}|${cr.username}`); auth(moref, cr); return { pid: '7', outFile: '/o', errFile: '/e', uploaded: files.map((f) => f.path) }; },
    async guestProcessState() { return { ended: true, exitCode: 0 }; },
    async readGuestText(c, m, cr, file) { return { text: file === '/o' ? PROBE : '' }; },
    async deleteGuestFiles() {},
  };
}
const mkGuest = (vms, log) => createGuestChannel({ clientFor: async () => { log.push('vc-login'); return { c: {}, dlHostsOf: () => [] }; }, _api: gapi(vms, log), pollMs: 1, runMs: 500 });
// 병합(main v3.130 chSsh 'no-password'): 비밀번호를 보냈다고 알린 뒤 거부한다(보내지 않은 거부는 이제 'no-password' 다 — 이 가짜는 '보냈는데 거부' 를 흉내 낸다)
const mkSsh = (log) => createSshChannel({ _withSsh: (creds) => { log.push(`ssh|${creds.host}|${creds.username}`); creds.onPasswordSent?.(); return Promise.reject(Object.assign(new Error('All configured authentication methods failed'), { level: 'client-authentication' })); } });
const gT = (o = {}) => ({ key: 'vm:VC9:vm-1', family: 'linux', vcenterId: 'VC9', moref: 'vm-1', ...o });

/* ══════════════════ P-1 — 통로(실제 chGuest · chSsh) ══════════════════ */

test('P-1 게스트 통로 — 장부가 막은 계정 키에는 로그인(ValidateCredentialsInGuest)도 vCenter 접속도 보내지 않는다(acct-cut · acct-cool · vc-stop) · 다른 값 · 다른 vCenter 는 보낸다 · 표기 무관 · 결과에 값이 없다', async () => {
  ACCT._resetAcctMemoryForTest();
  const log = []; const vms = { 'vm-1': { svcp: 'Right#P1' } }; const g = mkGuest(vms, log);
  // 장부는 도메인 표기(CORP\svcp)로 끊겼다 — pwrotate 의 계정은 이름만(ACCOUNT_RE) · 장부 키는 표기와 무관
  await cutHard({ username: 'CORP\\svcp', password: 'Right#P1' });
  const r1 = await g.open(gT(), 'svcp', 'Right#P1');
  // 19회차(반증 R18-M1): 굳은 끊김도 식힘 안이면 막고 '한 번을 넣을 수 있는 시각'(until)을 싣는다(예전 null — 기다려도 풀리지 않음). 식힘 뒤 한 번은 ossecDbg19M1
  assert.deepEqual([r1.login, r1.held?.why], ['held', 'acct-cut']); assert.ok(r1.held.until > Date.now() && r1.held.until <= Date.now() + ACCT.CRED_COOLDOWN_MS, JSON.stringify(r1));
  { const v = await g.validate(gT(), 'svcp', 'Right#P1'); assert.deepEqual([v.login, v.sent, v.held?.why], ['held', false, 'acct-cut'], '병합: validate 는 글자가 아니라 {login, sent, …} 다'); }
  assert.deepEqual(log, [], '로그인 · vCenter 접속 0(수정 전: validate|vm-1|svcp|ok — 끊긴 계정으로 그대로 로그온)');
  assert.equal(JSON.stringify(r1).includes('Right#P1'), false, '결과에 값이 없다');
  // 다른 값(다른 키)은 막지 않는다
  const r2 = await g.open(gT(), 'svcp', 'Other#P2');
  assert.equal(r2.login, 'reject'); assert.deepEqual(log, ['vc-login', 'validate|vm-1|svcp|reject']);
  // 그 vCenter 만 멈춤 — 게스트 통로는 그 VM 의 vCenter 를 본다
  log.length = 0;
  await stopVc({ username: 'svcv', password: 'V#1' }, 'VC1');
  const r3 = await g.open(gT({ vcenterId: 'VC1' }), 'svcv', 'V#1');
  assert.equal(r3.login, 'held'); assert.equal(r3.held.why, 'vc-stop'); assert.ok(r3.held.until > Date.now());
  { const v = await g.validate(gT({ vcenterId: 'VC1' }), 'svcv', 'V#1'); assert.deepEqual([v.login, v.sent, v.held?.why], ['held', false, 'vc-stop']); }
  assert.equal(log.length, 0);
  const r4 = await g.open(gT({ vcenterId: 'VC2' }), 'svcv', 'V#1');
  assert.equal(r4.login, 'reject', '다른 vCenter 의 VM 에는 보낸다'); assert.equal(log.filter((x) => x.startsWith('validate')).length, 1);
  // 식힘(무른 끊김)
  log.length = 0;
  await coolSoft({ username: 'svcc', password: 'C#1' });
  const r5 = await g.open(gT(), 'svcc', 'C#1');
  assert.equal(r5.held.why, 'acct-cool'); assert.ok(r5.held.until > Date.now()); assert.equal(log.length, 0);
  // 읽기 전용 — 막힌 열기가 장부를 바꾸지 않는다(끊김 그대로 · 새 장부 없음)
  const before = ACCT._acctMemSizesForTest();
  await g.open(gT(), 'svcp', 'Right#P1'); await g.validate(gT(), 'nobody', 'x');
  assert.deepEqual(ACCT._acctMemSizesForTest(), before);
  assert.equal(ACCT._ledgerOfForTest({ username: 'svcp', password: 'Right#P1' }).cut.kind, 'nobasis');
});

test('P-1 SSH 통로 — 접속 전에 계정 단위 끊김 · 식힘을 본다(접속 0) · 물리 서버는 vCenter 만 멈춤을 대지 않는다 · 검증(validate)도 같은 열기', async () => {
  ACCT._resetAcctMemoryForTest();
  const log = []; const s = mkSsh(log);
  const t = { key: 'bm:s1', host: '10.9.9.9', port: 22, vcenterId: 'VC1', family: 'linux' };
  await cutHard({ username: 'root', password: 'Root#Old' });
  { const o = await s.open(t, 'root', 'Root#Old'); assert.deepEqual([o.login, o.held?.why], ['held', 'acct-cut']); assert.ok(o.held.until > Date.now(), '19회차: 식힘 안 — 한 번을 넣을 수 있는 시각'); }
  { const v = await s.validate(t, 'root', 'Root#Old'); assert.deepEqual([v.login, v.sent], ['held', false]); }
  assert.deepEqual(log, [], '접속 0(수정 전: ssh|10.9.9.9|root 두 번)');
  await coolSoft({ username: 'oper', password: 'Op#1' });
  assert.equal((await s.open(t, 'oper', 'Op#1')).held?.why, 'acct-cool');
  // 그 vCenter 의 VM 들이 거부해 그 vCenter 만 멈춘 계정 — 물리 서버의 vcenterId 는 법인 표시라 보지 않는다
  await stopVc({ username: 'svcv', password: 'V#1' }, 'VC1');
  const r = await s.open(t, 'svcv', 'V#1');
  assert.equal(r.login, 'reject'); assert.deepEqual(log, ['ssh|10.9.9.9|svcv']);
});

/* ══════════════════ P-1 — 엔진(실제 chGuest) ══════════════════ */

test('P-1 엔진 · 기존 값 찾기 — 막힌 후보는 보내지 않고 다음 후보로 · 하나라도 막혔으면 닿지 못함 · 사유 acct-held(거부가 함께 있어도 후보 불일치가 아니다) · 시도 기록은 보낸 것만 · 갈래를 싣는다', async () => {
  const vms = { 'vm-1': { admin: 'Good#1', root: 'Root#1' } };
  const tries = [{ account: 'admin', fp: 'fpaaaaaaa1', value: 'Good#1' }, { account: 'admin', fp: 'fpbbbbbbb2', value: 'Bad#2' }];
  const tt = gT({ tries, probeAccounts: ['admin'], want: { root: true, login: true, extra: [] }, plan: { root: 'New#R', admin: 'New#A' }, opts: {} });
  // 대조: 장부가 막지 않으면 맞는 값으로 들어가 점검한다(수정 전과 같다)
  ACCT._resetAcctMemoryForTest();
  let log = [];
  const ok = await runTarget(mkGuest(vms, log), tt, 'precheck');
  assert.equal(ok.state, 'pending', JSON.stringify(ok)); assert.equal(ok.held, undefined);
  assert.ok(log.includes('validate|vm-1|admin|ok'));
  // 맞는 값의 키가 장부에서 끊겼다 — 그 값은 보내지 않고 다음 후보(틀린 값)만 보낸다 → 닿지 못함 · acct-held
  await cutHard({ username: 'admin', password: 'Good#1' });
  for (const mode of ['precheck', 'change']) {
    log = []; const sent = [];
    const r = await runTarget(mkGuest(vms, log), tt, mode, { onSent: (a) => { sent.push(a); } });
    assert.deepEqual([r.state, r.reason], ['unreachable', 'acct-held'], JSON.stringify(r));
    assert.deepEqual(r.attempts, [{ account: 'admin', fp: 'fpbbbbbbb2', result: 'reject' }], '시도 기록은 보낸 후보만(막힌 후보는 시도가 아니다)');
    assert.equal(r.held?.why, 'acct-cut'); assert.ok(r.held.until > Date.now(), '19회차: 식힘 안의 굳은 끊김 — 한 번을 넣을 수 있는 시각');
    assert.equal(r.survey.login, 'unknown', "'로그인 안 됨' 으로 단정하지 않는다(보내지 않은 후보가 남았다)");
    assert.deepEqual(log.filter((x) => x.startsWith('validate')), ['validate|vm-1|admin|reject']);
    assert.deepEqual(sent, [], '변경을 보내지 않았다');
  }
  // 후보가 모두 막혔다 — 로그온 0 · 시도 기록 0
  await cutHard({ username: 'admin', password: 'Bad#2' });
  log = [];
  const all = await runTarget(mkGuest(vms, log), tt, 'precheck');
  assert.deepEqual([all.state, all.reason, all.attempts.length, log.length], ['unreachable', 'acct-held', 0, 0]);
  // 분류 코어: held 가 있으면 닿지 못함 · 없으면 예전 그대로
  assert.equal(C.discoveryState({ rejects: 1, last: 'reject', held: 1 }), 'unreachable');
  assert.equal(C.discoveryState({ rejects: 1, last: 'reject' }), 'mismatch');
  assert.equal(C.verifyState('held'), 'verify-pending');
  assert.ok(C.LOGIN.includes('held'));
  // 다른 후보로 들어가 바꾼 결과에는 갈래를 싣지 않는다(그 막힘이 결과를 정하지 않았다)
  ACCT._resetAcctMemoryForTest();
  await cutHard({ username: 'admin', password: 'Bad#2' });
  log = [];
  const t2 = { ...tt, tries: [tries[1], tries[0]] };
  const r2 = await runTarget(mkGuest(vms, log), t2, 'precheck');
  assert.equal(r2.state, 'pending'); assert.equal(r2.held, undefined); assert.equal(r2.reason, '');
});

test('P-1 엔진 · 검증 — 경유(로그인) 계정이 막혔으면 보내지 않고 검증 대기(login held · 다음 계정도 같은 경유 — 다시 열지 않음) · 직접 계정도 · 변경 뒤 확인의 사유 acct-held', async () => {
  ACCT._resetAcctMemoryForTest();
  const vms = { 'vm-1': { admin: 'Good#1', root: 'New#R' } };
  await cutHard({ username: 'admin', password: 'Good#1' });
  let log = [];
  const v = await verifyTarget(mkGuest(vms, log), gT({ verify: [{ account: 'root', value: 'New#R', direct: false }, { account: 'oper', value: 'New#O', direct: false }], via: { account: 'admin', value: 'Good#1' } }));
  assert.equal(v.state, 'verify-pending');
  assert.deepEqual(v.accounts.map((a) => [a.account, a.login, a.state]), [['root', 'held', 'verify-pending'], ['oper', 'held', 'verify-pending']]);
  assert.equal(v.held?.why, 'acct-cut'); assert.ok(v.held.until > Date.now(), '19회차: 식힘 안'); assert.equal(v.via, undefined, '경유의 맞음 · 거부가 아니다(시도 기록에 남기지 않는다)');
  assert.deepEqual(log, []);
  // 직접 확인하는 계정(새 값)의 키가 막혔다
  await cutHard({ username: 'admin', password: 'New#A' });
  log = [];
  const d = await verifyTarget(mkGuest(vms, log), gT({ verify: [{ account: 'admin', value: 'New#A', direct: true }] }));
  assert.deepEqual(d.accounts.map((a) => a.login), ['held']); assert.equal(d.state, 'verify-pending'); assert.equal(log.length, 0);
  // 변경 뒤 확인(엔진 5단계) — 로그인 계정 자신의 새 값 열기가 막히면 '검증 대기' · 사유 acct-held(망 실패 'network' 로 적지 않는다)
  const srv = { admin: 'Good#1' };
  const mimic = {   // 실제 통로처럼 열기 전에 장부를 본다(heldOf) — 엔진의 5단계만 본다
    kind: 'guest', errorKinds: {},
    async open(t, a, pw) {
      const h = H.heldOf(a, pw, { vcId: t.vcenterId }); if (h) return { login: 'held', held: h };
      if (srv[a] !== pw) return { login: 'reject' };
      return { login: 'ok', session: { persistent: false, family: 'linux', async probe() { return { uid: 1000, escalation: 'sudo-nopasswd', accounts: { admin: 'local' }, uses: {} }; }, async trySudo() { return 'not-allowed'; }, async change(p) { srv[p.account] = p.newValue; return { ok: true }; }, rekey() {}, async close() {} } };
    },
    async validate() { return 'unknown'; },
  };
  ACCT._resetAcctMemoryForTest();
  await cutHard({ username: 'admin', password: 'New#A2' });
  const c = await runTarget(mimic, gT({ tries: [{ account: 'admin', fp: 'fpaaaaaaa1', value: 'Good#1' }], probeAccounts: ['admin'], want: { root: false, login: true, extra: [] }, plan: { admin: 'New#A2' }, opts: {} }), 'change', {});
  assert.deepEqual([c.state, c.reason], ['verify-pending', 'acct-held'], JSON.stringify(c));
  assert.deepEqual(c.accounts.map((a) => [a.account, a.state, a.reason]), [['admin', 'verify-pending', 'acct-held']]);
  assert.deepEqual(c.held, { why: 'acct-cut', until: null });
});

/* ══════════════════ P-1 — 정제 · 메모 ══════════════════ */

test('P-1 정제 — 엣지 회신의 held 칸은 아는 갈래 · 시각만(모르는 갈래 · 하루 넘게 앞선 시각 · 덧붙은 칸은 버림) · 사유 acct-held 와 검증 계정의 login held 는 그대로 · 메모는 고정 문구(값 · 이름 없음 · 사유 문구에 숫자 없음)', () => {
  const now = Date.now();
  const m = sanitizeResults('precheck', [
    { key: 'a', state: 'unreachable', reason: 'acct-held', held: { why: 'acct-cut', until: 5, pw: 'Secret#9' }, attempts: [] },
    { key: 'b', state: 'unreachable', reason: 'acct-held', held: { why: 'vc-stop', until: now + 60_000 } },
    { key: 'c', state: 'unreachable', reason: 'acct-held', held: { why: 'acct-cool', until: now + 3 * 86_400_000 } },
    { key: 'd', state: 'unreachable', reason: 'acct-held', held: { why: 'bogus' } },
  ], ['a', 'b', 'c', 'd']);
  assert.deepEqual(m.get('a').held, { why: 'acct-cut', until: 5 }, '19회차: 굳은 끊김도 시각을 싣는다(하루 넘게 앞선 시각만 버림 — 다른 갈래와 같은 규칙)'); assert.equal(m.get('a').reason, 'acct-held');
  assert.equal(JSON.stringify([...m.values()]).includes('Secret#9'), false);
  assert.equal(m.get('b').held.until, Math.round(now + 60_000));
  assert.deepEqual(m.get('c').held, { why: 'acct-cool', until: null });
  assert.equal(m.get('d').held, undefined); assert.equal(m.get('d').reason, 'acct-held');
  const v = sanitizeResults('verify', [{ key: 'v', state: 'verify-pending', accounts: [{ account: 'root', login: 'held', state: 'verify-pending' }], held: { why: 'acct-cut' } }], ['v']).get('v');
  assert.deepEqual(v.accounts, [{ account: 'root', login: 'held', state: 'verify-pending' }]); assert.deepEqual(v.held, { why: 'acct-cut', until: null });
  const ch = sanitizeResults('change', [{ key: 'x', state: 'verify-pending', reason: 'acct-held', accounts: [{ account: 'root', state: 'verify-pending', reason: 'acct-held' }], held: { why: 'acct-cut' } }], ['x']).get('x');
  assert.deepEqual([ch.state, ch.reason, ch.accounts[0].reason], ['verify-pending', 'acct-held', 'acct-held']);
  // 문구
  assert.ok(Object.hasOwn(C.REASONS, 'acct-held')); assert.equal(/[0-9`*]/.test(C.REASONS['acct-held']), false, '주기 · 상한 숫자 · 백틱 · 강조 표시 없음');
  // 19회차(반증 R18-M1): '기다려도 풀리지 않습니다' 는 사실이 아니게 됐고 푸는 길이 없었다 — 갈래마다 푸는 길
  assert.match(H.heldNote({ why: 'acct-cut', until: null }), /이 실행은 그 값으로 한 번만 시도합니다.*다음 실행이 한 번 더/);
  assert.match(H.heldNote({ why: 'acct-cut', until: now + 60_000 }), /Z 뒤부터 실행마다 그 값으로 한 번 시도합니다\(통하면 풀림/);
  assert.equal(/기다려도 풀리지 않/.test(H.heldNote({ why: 'acct-cut', until: null })), false);
  assert.match(H.heldNote({ why: 'acct-cool', until: now + 60_000 }), /식힘 중 — .*Z 뒤 풀림/);
  assert.match(H.heldNote({ why: 'vc-stop', until: now + 60_000 }), /이 vCenter 에서/);
  assert.equal(H.heldNote(null), ''); assert.equal(H.heldNote({ why: 'x' }), '');
});

/* ══════════════════ P-1 — 엣지 묶음 ══════════════════ */

test('P-1 엣지 묶음 — 엣지 워커(runPwRotateJob)가 도는 묶음은 그 프로세스의 장부를 본다(실제 게스트 통로 · 로그온 0) · 회신이 중앙 정제를 지나 사유 · 갈래가 남는다', async () => {
  ACCT._resetAcctMemoryForTest();
  const log = []; const vms = { 'vm-21': { admin: 'Good#1' } };
  X._setChannelsForTest(() => ({ guest: mkGuest(vms, log) }));
  try {
    await cutHard({ username: 'admin', password: 'Good#1' });
    const key = 'vm:VC9:vm-21';
    const out = await W.runPwRotateJob({ kind: 'precheck', ttlMs: 60_000, args: { targets: [{ key, channel: 'guest', family: 'linux', vcenterId: 'VC9', moref: 'vm-21', want: { root: true, login: true, extra: [] }, opts: {} }] }, secretArgs: { targets: { [key]: { tries: [{ account: 'admin', fp: 'fpaaaaaaa1', value: 'Good#1' }] } } } });
    assert.equal(out.ok, true);
    assert.deepEqual([out.results[0].state, out.results[0].reason], ['unreachable', 'acct-held']);
    assert.deepEqual(log, [], '엣지에서도 로그온 0');
    const c = sanitizeResults('precheck', out.results, [key]).get(key);
    assert.deepEqual([c.state, c.reason, c.held?.why, c.attempts.length], ['unreachable', 'acct-held', 'acct-cut', 0]);
  } finally { X._setChannelsForTest(null); }
});

/* ══════════════════ P-1 — 러너(대상 행 · 원장 · 다시 대기로) ══════════════════ */

const OLD = 'Old#Pass1-admin'; const OLD_ROOT = 'Old#Root1-root';
const DEF = St.loadSettings();
const BASE_SET = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, perAccountTries: DEF.perAccountTries, perTargetTries: DEF.perTargetTries };
const setSettings = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const db = await pwDb();
const row = (opId, key) => db.get('SELECT state, reason, reason_prev, detail, pre_state, pre_reason FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const phases = (key) => Object.fromEntries(db.all('SELECT account, phase FROM ledger WHERE key = ? ORDER BY account', key).map((r) => [r.account, r.phase]));
const attN = (key) => db.get('SELECT COUNT(*) AS n FROM attempts WHERE key = ?', key).n;
const vmRow = (id, o = {}) => ({ key: `vm:VC9:${id}`, kind: 'vm-linux', family: 'linux', channel: 'guest', noChannel: '', name: `${id}-vm`, hostName: `${id}-vm`, ip: '10.77.0.1', port: 0, vcenterId: 'VC9', corp: 'VC9', corpName: 'VC9', exec: 'local', ad: 'unknown', moref: id, twin: null, ...o });
const bmRow = (id, ip, o = {}) => ({ key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${id}-bm`, hostName: `${id}-bm`, ip, port: 22, vcenterId: 'VC1', corp: 'VC1', corpName: 'VC1', exec: 'local', ad: 'unknown', twin: null, ...o });
const mkOp = (name, rows) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD, OLD_ROOT], accounts: { linuxLogin: ['admin'] }, pilotCount: 5 }, { by: 'alice', _targets: { rows } });
async function startW(id) { let w = await R.startWave(id, { by: 'alice', ackAttention: true }); if (w.needApproval) w = await R.approveWave(id, { by: 'bob' }); await w.done; return w; }
const resetRun = () => { E._resetForTest(); R._resetRunnerForTest(); };

test('P-1 러너 · 사전 점검 · 변경 — 장부가 막은 서버는 닿지 못함 · 사유 acct-held(실제 게스트 통로 · 막힌 값의 로그온 0 · 시도 기록은 보낸 것만) · 변경 메모에 갈래 · 원장 예정 값은 보냄이 아님 · 다시 대기로 돌릴 수 있다', async () => {
  resetRun(); await setSettings(BASE_SET); ACCT._resetAcctMemoryForTest();
  const log = []; const vms = { 'vm-11': { admin: OLD, root: OLD_ROOT } };
  X._setChannelsForTest(() => ({ guest: mkGuest(vms, log) }));
  try {
    const t = vmRow('vm-11');
    const op = await mkOp('dbg17p-러너', [t]);
    await cutHard({ username: 'admin', password: OLD });
    const p1 = await R.startPrecheck(op.id); await p1.done;
    let r = row(op.id, t.key);
    assert.deepEqual([r.pre_state, r.pre_reason], ['unreachable', 'acct-held'], JSON.stringify(r));
    assert.equal(log.some((x) => x.startsWith(`validate|vm-11|admin|ok`)), false, '끊긴 키(맞는 값)로는 로그온하지 않았다');
    assert.equal(attN(t.key), log.filter((x) => x.startsWith('validate')).length, '시도 기록 = 실제로 보낸 로그온 수');
    // 장부가 풀렸다(재시작 · 통함) — 다시 점검하면 통과
    ACCT._resetAcctMemoryForTest(); log.length = 0;
    const p2 = await R.startPrecheck(op.id); await p2.done;
    assert.equal(row(op.id, t.key).pre_state, 'pending');
    const plan = await R.makePlan(op.id, {}, { by: 'alice' }); assert.equal(plan.ok, true, JSON.stringify(plan.failures || plan.errors || ''));
    // 바꾸기 직전에 다시 끊겼다 — 변경 묶음도 로그인 전에 막는다(보내지 않음)
    await cutHard({ username: 'admin', password: OLD });
    log.length = 0; const n0 = attN(t.key);
    await startW(op.id);
    r = row(op.id, t.key);
    assert.deepEqual([r.state, r.reason], ['unreachable', 'acct-held'], JSON.stringify(r));
    assert.match(r.detail, /게스트 계정 장부: 그 계정\(이름과 값\)이 끊겨 있음/);
    assert.equal(log.some((x) => x.includes('|admin|') && x.endsWith('|ok')), false);
    assert.equal(attN(t.key) - n0, log.filter((x) => x.startsWith('validate')).length);
    assert.equal(Object.values(phases(t.key)).includes('sent'), false, '보냄 표시가 남지 않는다(보내지 않았다)');
    const back = await R.retryTargets(op.id, [t.key]); assert.equal(back.reset, 1, "'닿지 못함' 이라 다시 대기로 돌릴 수 있다");
    assert.equal(row(op.id, t.key).state, 'pending');
    await R.closeOp(op.id);   // 변경을 시작한 회차는 취소할 수 없다 — 닫기로 끝낸다
  } finally { X._setChannelsForTest(null); }
});

/** 실제 통로처럼 열기 · 확인 전에 장부를 보는 가짜 통로(SSH · 게스트 공용) — 검증 · 재검증 흐름만 본다(통로 자체는 위 시험이 실제 코드로 본다). */
const servers = new Map();
const auths = [];
const mimicCh = (brokenOnce = false) => {
  let broke = false;
  const ch = {
    kind: 'ssh', errorKinds: {},
    async open(t, account, password) {
      const h = H.heldOf(account, password, t.channel === 'guest' ? { vcId: t.vcenterId } : {}); if (h) return { login: 'held', held: h };
      const sv = servers.get(t.key);
      auths.push(`${t.key}|login|${account}|${sv[account] === password ? 'ok' : 'reject'}`);
      if (sv[account] !== password) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true, family: 'linux',
        async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: 1000, escalation: 'sudo-nopasswd', accounts: o, uses: {} }; },
        async trySudo() { return 'not-allowed'; },
        async trySu(a, pw) { if (brokenOnce && broke) return 'error'; auths.push(`${t.key}|su|${a}|${sv[a] === pw ? 'ok' : 'reject'}`); return sv[a] === pw ? 'ok' : 'reject'; },
        async trySuDropped(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        async change(p) { sv[p.account] = p.newValue; if (brokenOnce) broke = true; return { ok: true }; },
        rekey() {}, async close() {} } };
    },
    async validate(t, a, pw) { if (H.heldOf(a, pw)) return 'held'; const sv = servers.get(t.key); return sv[a] === pw ? 'ok' : 'unknown'; },
  };
  return { ssh: ch, guest: ch };
};

test('P-1 러너 · 검증 — 장부가 경유를 막은 서버는 검증 대기 · 사유 acct-held(덮기 전 사유를 두었다가 풀리면 되돌림 · 확정되면 그 사유) · 시도 기록 없음 · 재검증은 상태 그대로 · 메모만', async () => {
  resetRun(); await setSettings(BASE_SET); ACCT._resetAcctMemoryForTest();
  const b = bmRow('p17v', '10.45.17.1'); servers.set(b.key, { root: OLD_ROOT, admin: OLD });
  const op = await mkOp('dbg17p-검증', [b]);
  X._setChannelsForTest(() => mimicCh());
  try {
    const p = await R.startPrecheck(op.id); await p.done;
    assert.equal((await R.makePlan(op.id, {}, { by: 'alice' })).ok, true);
    X._setChannelsForTest(() => mimicCh(true));   // root 는 바뀌었는데 바로 뒤의 확인이 판정하지 못한다. 병합: 변경의 **결과를 못 받고** 확인도 못 한 서버는 이제 '변경 보냄 · 결과 모름'(sent)이라, '검증 대기' 를 만드는 가짜는 결과를 돌려준다
    await startW(op.id);
    let r = row(op.id, b.key);
    assert.equal(r.state, 'verify-pending', JSON.stringify(r));
    const prev = r.reason;
    X._setChannelsForTest(() => mimicCh());
    // 경유(로그인) 계정 admin 의 지금 값이 장부에서 끊겼다 — 검증을 보내지 않는다
    await cutHard({ username: 'admin', password: OLD });
    auths.length = 0; const n0 = attN(b.key);
    { const v = await R.startVerify(op.id); await v.done; }
    r = row(op.id, b.key);
    assert.deepEqual([r.state, r.reason, r.reason_prev], ['verify-pending', 'acct-held', prev]);
    assert.deepEqual(auths, [], '로그온 0'); assert.equal(attN(b.key), n0, '시도 기록 없음');
    { const v = await R.startVerify(op.id); await v.done; }
    assert.deepEqual([row(op.id, b.key).reason, row(op.id, b.key).reason_prev], ['acct-held', prev], '되풀이해도 처음 사유를 지킨다');
    // 두 기다림 사유 사이를 오가도(앞선 검증이 경유 거부로 기다렸다) 보관한 처음 사유를 지킨다
    db.run("UPDATE op_targets SET reason = 'via-rejected' WHERE op_id = ? AND key = ?", op.id, b.key);
    { const v = await R.startVerify(op.id); await v.done; }
    assert.deepEqual([row(op.id, b.key).reason, row(op.id, b.key).reason_prev], ['acct-held', prev]);
    // 풀렸는데 이번에는 판정이 나지 않았다(닿지 못함) — 기다림 사유를 거두고 처음 사유로 되돌린다
    ACCT._resetAcctMemoryForTest();
    X._setChannelsForTest(() => { const m = mimicCh(); const down = { ...m.ssh, async open() { return { login: 'unreachable' }; } }; return { ssh: down, guest: down }; });
    { const v = await R.startVerify(op.id); await v.done; }
    assert.deepEqual([row(op.id, b.key).state, row(op.id, b.key).reason, row(op.id, b.key).reason_prev], ['verify-pending', prev, null]);
    X._setChannelsForTest(() => mimicCh());
    // 풀렸다 — 보내고 확정한다(그 사유가 이긴다 · 보관한 사유를 비운다)
    ACCT._resetAcctMemoryForTest(); auths.length = 0;
    { const v = await R.startVerify(op.id); await v.done; }
    r = row(op.id, b.key);
    assert.deepEqual(auths, [`${b.key}|login|admin|ok`, `${b.key}|su|root|ok`]);
    assert.deepEqual([r.state, r.reason, r.reason_prev], ['failed', 'partial-left', null]);
    await R.closeOp(op.id);
  } finally { X._setChannelsForTest(null); }
  // 재검증 — 다 바뀐 서버의 원장 값(경유 admin 의 새 값)이 장부에서 끊겼다: 상태는 그대로 · 메모만 · 시도 기록 없음
  resetRun(); ACCT._resetAcctMemoryForTest();
  const c = bmRow('p17r', '10.45.17.2'); servers.set(c.key, { root: OLD_ROOT, admin: OLD });
  const op2 = await mkOp('dbg17p-재검증', [c]);
  X._setChannelsForTest(() => mimicCh());
  try {
    const p = await R.startPrecheck(op2.id); await p.done;
    assert.equal((await R.makePlan(op2.id, {}, { by: 'alice' })).ok, true);
    await startW(op2.id);
    assert.equal(row(op2.id, c.key).state, 'changed');
    const cur = await Lg.currentValue(c.key, 'admin'); assert.equal(cur.ok, true);
    await cutHard({ username: 'admin', password: cur.value });
    auths.length = 0; const n0 = attN(c.key);
    { const v = await R.startVerify(op2.id, { re: true }); await v.done; }
    const r = row(op2.id, c.key);
    assert.equal(r.state, 'changed'); assert.match(r.detail, /^재검증 보류 .*Z — 게스트 계정 장부: 그 계정\(이름과 값\)이 끊겨 있/);
    assert.equal(r.detail.includes(cur.value), false);
    assert.deepEqual(auths, []); assert.equal(attN(c.key), n0);
    await R.closeOp(op2.id);
  } finally { X._setChannelsForTest(null); }
});

test('P-1 모양 — acctHold.js 는 장부(acctGate)만 부른다(I/O · SSH 없음 · 장부에 거부 · 통함을 넘기는 손잡이를 부르지 않음) · 통로는 로그인 함수보다 먼저 본다', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src', 'pwrotate');
  const hold = stripComments(fs.readFileSync(path.join(SRC, 'acctHold.js'), 'utf8'));
  assert.deepEqual([...hold.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]), ['../ossec/acctGate.js']);
  assert.equal(/withSsh|createAcctRun|\.reject\(|\.succeed\(|channelRejected|markAuthStopped/.test(hold), false, '장부를 읽고 후보만 뺀다(forgetVm) — 19회차: 결과는 장부 밖 손잡이(acctOutsideTold)로만');
  const g = stripComments(fs.readFileSync(path.join(SRC, 'chGuest.js'), 'utf8'));
  // 병합: 열기 · 확인의 로그온이 한 곳(logon)으로 모였다 — 그 안에서 vCenter 접속(reach) · 로그온(askLogon)보다 먼저 묻고, open 은 접속 전에 그 길로 들어간다
  const lg = g.indexOf('const logon = async'); const openAt = g.indexOf('const open = async'); const gate = g.indexOf('holdGate(', lg);
  assert.ok(lg > 0 && openAt > lg && gate > lg && gate < openAt && gate < g.indexOf('reach(', lg) && gate < g.indexOf('askLogon(', lg), '게스트 logon: vCenter 접속 · 로그인보다 먼저(19회차 holdGate)');
  assert.equal((g.match(/\bapi\.validateGuestCreds\(/g) || []).length, 1, '게스트 로그온을 묻는 곳은 하나');
  assert.ok(g.indexOf('logon(', openAt) > openAt && !/validateGuestCreds|vcOf\(|clientFor\(/.test(g.slice(openAt, g.indexOf('logon(', openAt))), '게스트 open: 로그온(logon)보다 앞선 접속이 없다');
  const s = stripComments(fs.readFileSync(path.join(SRC, 'chSsh.js'), 'utf8'));
  assert.ok(s.indexOf('holdGate(') > 0 && s.indexOf('holdGate(') < s.indexOf('holdSsh({'), 'SSH open: 접속보다 먼저(19회차 holdGate)');
});

/* ══════════════════ R16-M2 ① — 바뀐 VM 은 옛 키의 확인 후보에서 뺀다 ══════════════════ */

const writeGuest = (vcenters) => { fs.writeFileSync(path.join(tmp, 'gpu-guest.json'), JSON.stringify({ vcenters })); };
/** 공용 root 의 장부 — Y 의 VM 셋 · X 의 VM 여섯이 통함(확인 후보: vCenter 마다 셋). */
async function ledgerXY(cr) {
  const run = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, sessionOf: () => ({}), regIds: ['zX', 'zY'], validate: async () => true });
  for (const i of [1, 2, 3]) await target(run, 'zY', `zY:vm-${i}`, cr, true);
  for (const i of [1, 2, 3, 4, 5, 6]) await target(run, 'zX', `zX:vm-${i}`, cr, true);
  run.close();
}
/** X 의 VM 셋이 공용 값을 거부 — 확인이 어디로 가는가(Y 의 VM 은 옛 값을 거부 — pwrotate 가 바꿨다). */
async function xRejects(cr) {
  const vals = [];
  const run = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, sessionOf: () => ({}), regIds: ['zX', 'zY'], validate: async (s, moref) => { vals.push(moref); if (String(moref).startsWith('zY:')) throw authE(); return true; } });
  for (const i of [1, 2, 3]) await target(run, 'zX', `zX:vm-${i}`, cr, false);
  run.close();
  return { vals, cut: ACCT._ledgerOfForTest(cr).cut?.kind ?? null };
}

test('R16-M2 ① credsync.syncStored — 공용 계정으로 쓰던 VM 을 VM 전용 칸(같은 이름 · 새 값)으로 옮기면 그 VM 을 옛 키의 확인 후보에서 뺀다(쓰기를 기다리지 않음) · 뒤 확인이 낡은 후보로 가지 않는다(대조: 빼지 않으면 confirmed)', async () => {
  const cr = { username: 'root', password: 'Shared#Old', source: 'vc' };
  // 대조 — 빼지 않으면(수정 전) Y 의 낡은 후보로 확인 → 계정 전체 굳은 끊김
  ACCT._resetAcctMemoryForTest(); await ledgerXY(cr);
  const before = await xRejects(cr);
  assert.equal(before.cut, 'confirmed'); assert.ok(before.vals.some((m) => m.startsWith('zY:')));
  // 실제 credsync 경로
  ACCT._resetAcctMemoryForTest(); await ledgerXY(cr);
  writeGuest({ zY: { enabled: true, username: 'root', password: 'Shared#Old' }, zX: { enabled: true, username: 'root', password: 'Shared#Old' } });
  for (const i of [1, 2, 3]) {
    const s = await CS.syncStored({ key: `vm:zY:vm-${i}`, vcenterId: 'zY', family: 'linux' }, 'root', `Rot#New-${i}`, { opId: 'opM2' });
    assert.ok(s.updated.includes('gpu-guest'));
    assert.equal(candOf(cr, 'zY').includes(`zY:vm-${i}`), false, '쓰기(모아 쓰기)를 기다리지 않고 곧바로 뺀다');
  }
  assert.deepEqual(candOf(cr, 'zY'), []); assert.equal(candOf(cr, 'zX').length, 3, 'X 의 후보는 그대로');
  CS.flushGuestCopies();
  assert.equal(GSET.resolveVmCreds(GSET.loadGpuGuestSettings(), 'zY', 'zY:vm-1', false).source, 'vm', '저장 계정은 VM 전용 칸');
  const after = await xRejects(cr);
  assert.equal(after.cut, null, JSON.stringify(after)); assert.equal(after.vals.some((m) => m.startsWith('zY:')), false);
});

test('R16-M2 ① credsync.syncStored — 엣지 위임 vCenter(중앙 자기 설정에는 없고 엣지 배포 사본에만 있음)도 그 사본의 키를 이 프로세스 장부의 후보에서 뺀다', async () => {
  const AG = await import('../src/central/agentGpuGuestConfig.js');
  const cr = { username: 'root', password: 'Edge#Old', source: 'vc' };
  ACCT._resetAcctMemoryForTest();
  const run = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, validate: async () => true });
  for (const i of [1, 2]) await target(run, 'zE', `zE:vm-${i}`, cr, true);
  run.close();
  writeGuest({});
  AG.setAssignedGpuGuest('edge-p17', { vcenters: { zE: { enabled: true, username: 'root', password: 'Edge#Old' } } });
  const s = await CS.syncStored({ key: 'vm:zE:vm-1', vcenterId: 'zE', family: 'linux' }, 'root', 'Edge#New', { opId: 'opM2e' });
  assert.deepEqual(s.updated, ['gpu-guest-edge']);
  assert.deepEqual(candOf(cr, 'zE'), ['zE:vm-2'], '사본으로 풀리는 VM 만 뺐다');
  CS.flushGuestCopies();
});

test('R16-M2 ① credsync.syncStored — 빼지 않는 경우: 저장 값이 이미 새 값(두 번째 검증) · 저장 계정 이름이 다름 · Windows VM 이 Linux 공용으로 풀림(도구가 쓰지 않는 조합) · 저장 항목 없음', async () => {
  const cr = { username: 'root', password: 'Shared#Old', source: 'vc' };
  ACCT._resetAcctMemoryForTest(); await ledgerXY(cr);
  writeGuest({ zY: { enabled: true, username: 'root', password: 'Shared#Old' } });
  await CS.syncStored({ key: 'vm:zY:vm-1', vcenterId: 'zY', family: 'linux' }, 'root', 'Shared#Old', { opId: 'opM2b' });   // 새 값 = 저장 값
  assert.ok(candOf(cr, 'zY').includes('zY:vm-1'));
  await CS.syncStored({ key: 'vm:zY:vm-2', vcenterId: 'zY', family: 'linux' }, 'admin', 'Adm#New', { opId: 'opM2b' });       // 다른 계정
  assert.ok(candOf(cr, 'zY').includes('zY:vm-2'));
  await CS.syncStored({ key: 'vm:zY:vm-3', vcenterId: 'zY', family: 'windows' }, 'root', 'Win#New', { opId: 'opM2b' });      // Windows · Linux 공용
  assert.ok(candOf(cr, 'zY').includes('zY:vm-3'));
  writeGuest({});
  await CS.syncStored({ key: 'vm:zY:vm-1', vcenterId: 'zY', family: 'linux' }, 'root', 'Rot#New', { opId: 'opM2b' });       // 저장 항목 없음
  assert.equal(candOf(cr, 'zY').length, 3);
  CS.flushGuestCopies();
});

test('R16-M2 ① exec.runBatch — 저장 계정 갱신이 꺼진 회차(저장 계정은 옛 공용 값 그대로)도 검증된 VM 계정은 옛 키의 후보에서 뺀다 · 이 묶음의 옛 후보 값(tries)도 · 확인 필요 · 검증 대기 · 사전 점검은 빼지 않는다', async () => {
  const cr = { username: 'root', password: 'Shared#Old', source: 'vc' };
  ACCT._resetAcctMemoryForTest(); await ledgerXY(cr);
  writeGuest({ zY: { enabled: true, username: 'root', password: 'Shared#Old' } });
  const vT = (i, value) => ({ key: `vm:zY:vm-${i}`, channel: 'guest', vcenterId: 'zY', family: 'linux', moref: `vm-${i}`, verify: [{ account: 'root', value, direct: true }] });
  const ch = (login) => ({ guest: { kind: 'guest', errorKinds: {}, async open() { return login === 'ok' ? { login, session: { async close() {} } } : { login }; }, async validate() { return login; } } });
  await X.runBatch({ mode: 'verify', targets: [vT(1, 'Rot#1')] }, { _channels: ch('ok') });
  assert.equal(candOf(cr, 'zY').includes('zY:vm-1'), false, '검증됨 — 뺐다(저장 계정 갱신과 무관)');
  await X.runBatch({ mode: 'verify', targets: [vT(2, 'Rot#2')] }, { _channels: ch('reject') });
  await X.runBatch({ mode: 'verify', targets: [vT(3, 'Rot#3')] }, { _channels: ch('timeout') });
  assert.deepEqual(candOf(cr, 'zY').sort(), ['zY:vm-2', 'zY:vm-3'], '확인 필요 · 검증 대기는 값이 바뀌었는지 모른다 — 빼지 않는다');
  await X.runBatch({ mode: 'precheck', targets: [{ ...vT(2, 'x'), tries: [{ account: 'root', fp: 'fpaaaaaaa1', value: 'Shared#Old' }] }] }, { _channels: ch('ok') });
  assert.ok(candOf(cr, 'zY').includes('zY:vm-2'), '사전 점검은 보지 않는다');
  // 변경 묶음 — 저장 계정이 없는 계정(admin — 손으로 넣은 계정의 장부)도 이 묶음의 옛 후보 값으로 뺀다
  const adm = { username: 'admin', password: 'Adm#Old', source: 'input' };
  const r0 = ACCT.createAcctRun({ concurrency: 1, guard: memGuard(), stopDev: stopDevOf, validate: async () => true });
  await target(r0, 'zY', 'zY:vm-4', adm, true); r0.close();
  assert.deepEqual(candOf(adm, 'zY'), ['zY:vm-4']);
  const sv = { admin: 'Adm#Old' };
  const chg = { guest: { kind: 'guest', errorKinds: {},
    async open(t, a, pw) { if (sv[a] !== pw) return { login: 'reject' }; return { login: 'ok', session: { persistent: true, family: 'linux', async probe() { return { uid: 1000, escalation: 'sudo-nopasswd', accounts: { admin: 'local' }, uses: {} }; }, async trySudo() { return 'not-allowed'; }, async change(p) { sv[p.account] = p.newValue; return { ok: true }; }, rekey() {}, async close() {} } }; },
    async validate() { return 'unknown'; } } };
  const res = await X.runBatch({ mode: 'change', targets: [{ key: 'vm:zY:vm-4', channel: 'guest', vcenterId: 'zY', family: 'linux', moref: 'vm-4', tries: [{ account: 'admin', fp: 'fpaaaaaaa1', value: 'Adm#Old' }], probeAccounts: [], want: { root: false, login: true, extra: [] }, plan: { admin: 'Adm#New' }, opts: {} }] }, { _channels: chg });
  assert.equal(res[0].state, 'changed', JSON.stringify(res[0]));
  assert.deepEqual(candOf(adm, 'zY'), [], '옛 후보 값의 키에서도 뺐다');
  // Windows VM 이 Linux 공용 계정으로 풀리는 조합은 도구가 쓰지 않는다 — 그 키를 빼지 않는다(저장 계정 판정은 credsync 와 같은 규칙)
  await X.runBatch({ mode: 'verify', targets: [{ ...vT(2, 'Win#2'), family: 'windows' }] }, { _channels: ch('ok') });
  assert.ok(candOf(cr, 'zY').includes('zY:vm-2'));
});

import './_isolateConfig.js';
/**
 * 점검 3회차 보안 R3S-2 회귀 — **서버 단독 비밀번호도 주기마다 일괄 문 하나**(sshaccess/credGate.js).
 *   재현(2026-11-20): 같은 AD 계정명 · 비밀번호를 서버마다 넣은 서버 N대 — 비밀번호가 바뀌면 bm-storage 주기 한 번이 N번 · bm-usage 주기 한 번이 N번(합 2N) 틀린 비밀번호를 보냈다
 *   (서버 명령 일괄은 makeCredGate 로 1번이었다). 서버별 인증 정지(util/authGuard)는 첫 거부 뒤에야 그 서버만 멈춘다.
 *   ① 문 자체(판정 = loginMark · 접속 단계 표지 · 연결 실패 3연속이면 보류 · 탐침 순서) ② bm-storage 실제 주기(가짜 sshd 6대) ③ bm-usage 실제 주기(같은 6대 · 실제 OS 수집기)
 *   ④ · ④-b 연결 실패 3연속 보류 뒤 다음 주기는 보내지 않은 서버부터(죽은 서버가 늘 앞에 서지 않는다 — 두 폴러) ⑤ 결측 사유 · 문구 · 판정 코어 하나.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';

const SRC = new URL('../src', import.meta.url).pathname;
const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'r3s2-'));
process.env.CONFIG_DIR = DIR;
process.env.DATA_DIR = DIR;
process.env.AUTH_ENABLED = 'true';
process.env.DATA_SOURCE = 'live';
process.env.SSRF_ALLOW_LOOPBACK = 'true';
process.env.SSH_HOSTKEY_POLICY = 'observe';
process.env.BMSTOR_IO_SAMPLE_SEC = '0';   // df 만(I/O 표본 exec 없음 — 시도 수와 무관)
delete process.env.CENTRAL_URL;
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const VAULT = await import(`${SRC}/security/secretVault.js`);
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const BM = await import(`${SRC}/bmstor/registry.js`);
const BP = await import(`${SRC}/bmstor/poller.js`);
const CG = await import(`${SRC}/sshaccess/credGate.js`);
const RS = await import(`${SRC}/sshaccess/readServer.js`);
const LM = await import(`${SRC}/sshaccess/loginMark.js`);
const AG = await import(`${SRC}/sshaccess/accountGate.js`);
const { AUTH_ERROR } = await import(`${SRC}/bmusage/onboard/refs.js`);
const { osMissOf } = await import(`${SRC}/bmusage/missReason.js`);
const { isAuthFailureText } = await import(`${SRC}/util/authGuard.js`);
const { isSshAuthError } = await import(`${SRC}/proxy/sshExec.js`);
const { store } = await import(`${SRC}/store.js`);
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcX', name: 'X' }] };
const ssh2 = (await import('ssh2')).default;

/* ── 가짜 sshd 여럿 — 상태(비밀번호 · 본 시도)를 함께 쓴다(같은 AD 계정을 쓰는 서버 여러 대) ── */
const ST = { passwords: { svc: 'PW-OLD' }, seen: [] };
const { privateKey: HOSTKEY } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
async function fakeSshd() {
  const srv = new ssh2.Server({ hostKeys: [HOSTKEY] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method !== 'password') return ctx.reject(['password']);
      ST.seen.push({ username: ctx.username, password: ctx.password });
      return ST.passwords[ctx.username] === ctx.password ? ctx.accept() : ctx.reject(['password']);
    });
    client.on('ready', () => client.on('session', (accept) => {
      const s = accept();
      s.on('exec', (acc, _rej, info) => {
        const stream = acc();
        if (info.command.startsWith('df')) stream.write('Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000 500 500 50% /\n');
        else stream.write('ok\n');
        stream.exit(0); stream.end();
      });
    }));
    client.on('error', () => {});
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { port: srv.address().port, close: () => srv.close() };
}
/** 닫힌 포트(연결 거부 — 비밀번호를 보내지 않는 연결 실패). */
async function closedPort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
const N = 6;
const SSHDS = await Promise.all(Array.from({ length: N + 3 }, () => fakeSshd()));
test.after(() => SSHDS.forEach((x) => x.close()));
const tries = (pw) => ST.seen.filter((x) => x.password === pw).length;
const byName = (n) => BM.listBmServersRaw().find((x) => x.name === n);
const save = (body) => { const r = BM.saveBmServer({ host: '127.0.0.1', vcenterId: 'vcX', os: 'linux', mounts: ['/'], ...body }); assert.equal(r.ok, true, r.reason); return byName(body.name); };

// 같은 계정명 · 비밀번호를 서버마다 넣은 6대(예전 CSV 꼴 — 공통 계정 · 키 아님)
const OWN = Array.from({ length: N }, (_, i) => save({ name: `own-${i + 1}`, port: SSHDS[i].port, username: 'svc', password: 'PW-OLD' }));

// ⚠ 시험은 모듈 맨 위의 await 가 다 끝난 뒤에 등록한다(반증 F17 — 먼저 끝난 시험이 test.after 를 먼저 돌리지 않게).
test('① 문 자체 — 판정은 loginMark · 접속 단계 표지 · 거부면 나머지 안 보냄 · 연결 실패 missMax 연달으면 보류 · 접속 0회 결과는 세지 않음 · 탐침 순서', async () => {
  // 서버 단독 비밀번호만 문을 지난다(공통 계정 · 키 · 자격 해석이 막은 서버 · 비밀번호 없음은 밖)
  assert.equal(CG.usesOwnPassword({ username: 'a', password: 'p' }), true);
  for (const x of [{ password: 'p', credAccountId: 'acc1' }, { password: 'p', credAccountId: 'acc1', credVersion: 3 }, { password: 'p', privateKey: 'K' }, { password: 'p', keyFingerprint: 'SHA256:x' },
    { password: 'p', keyRef: 'k1' }, { password: 'p', authError: 'x', authErrorCode: 'corp-stopped' }, { password: '' }, {}, null]) assert.equal(CG.usesOwnPassword(x), false, JSON.stringify(x));
  // 열쇠: 계정명 소문자 · 비밀번호 해시(원문 없음) · 코어와 같은 함수
  assert.equal(CG.credKey({ username: 'SVC', password: 'x' }), CG.credKey({ username: 'svc ', password: 'x' }));
  assert.notEqual(CG.credKey({ username: 'svc', password: 'x' }), CG.credKey({ username: 'svc', password: 'y' }));
  assert.equal(CG.credKey({ username: 'svc', password: 'S3cret!' }).includes('S3cret'), false);
  assert.equal(RS.credKey, CG.credKey); assert.equal(RS.makeCredGate, CG.makeCredGate);
  // 판정 — 로그인 뒤 실패는 성공 · 보낸 뒤 판정 모름은 거부처럼 · 접속 0회는 skip · 거부는 호출부 표지로만(문구 아님)
  const rej = (r) => r?.authFailed === true;
  assert.equal(CG.credVerdict(LM.markLoggedIn({ ok: false, error: 'df: Permission denied' }), rej), 'ok');
  assert.equal(CG.credVerdict({ ok: false, loggedIn: true }, rej), 'ok');
  assert.equal(CG.credVerdict(LM.markPasswordSent({ ok: false, error: 'timeout' }), rej), 'rejected');
  assert.equal(CG.credVerdict({ ok: false, error: 'All configured authentication methods failed' }, rej), 'other', '문구로는 거부를 판정하지 않는다');
  assert.equal(CG.credVerdict({ ok: false, authFailed: true }, rej), 'rejected');
  for (const x of [{ ok: false, authErrorCode: 'not-configured' }, { ok: false, busy: true }, { ok: false, notConnected: true }]) assert.equal(CG.credVerdict(x, rej), 'skip');
  // 거부면 한 번만 · 나머지는 held(호출부 모양)
  const held = (code) => ({ ok: false, held: code });
  let n = 0;
  const g1 = CG.makeCredGate({ rejected: rej, missMax: 3, held });
  const r1 = await Promise.all(Array.from({ length: 6 }, () => g1('k', async () => { n += 1; await new Promise((r) => setTimeout(r, 5)); return { ok: false, authFailed: true }; })));
  assert.equal(n, 1); assert.equal(r1.filter((x) => x.held === 'same-cred-rejected').length, 5);
  // 연결 실패 3연속이면 나머지는 보내지 않는다(같은 열쇠만 — 다른 열쇠는 따로)
  n = 0;
  const g2 = CG.makeCredGate({ rejected: rej, missMax: 3, held });
  const r2 = await Promise.all(Array.from({ length: 6 }, () => g2('k', async () => { n += 1; return { ok: false, error: 'connect ECONNREFUSED' }; })));
  assert.equal(n, 3, '탐침 셋까지만'); assert.equal(r2.filter((x) => x.held === 'same-cred-unreached').length, 3);
  assert.equal((await g2('other-key', async () => ({ ok: true }))).ok, true);
  // 접속 0회(자격 해석이 막음)는 연속에 세지 않는다 — 다음 하나가 탐침
  n = 0;
  const g3 = CG.makeCredGate({ rejected: rej, missMax: 1, held });
  const r3 = await Promise.all([{ ok: false, authErrorCode: 'not-configured' }, { ok: true }, { ok: true }].map((out) => g3('k', async () => { n += 1; return out; })));
  assert.equal(n, 3); assert.equal(r3.filter((x) => x.ok).length, 2);
  // 기본(사람이 누른 일괄 — missMax 없음)은 연결 실패가 이어져도 하나씩 끝까지(예전 그대로)
  n = 0;
  const g4 = CG.makeCredGate();
  await Promise.all(Array.from({ length: 5 }, () => g4('k', async () => { n += 1; return { ok: false, error: 'connect' }; })));
  assert.equal(n, 5);
  // 탐침 순서 — 닿음 0 · 기록 없음(보내지 않음 포함) 1 · 닿지 않음 2 · 같은 순위는 원래 순서
  const po = CG.makeProbeOrder();
  po.note('a', { ok: false, error: 'connect' }, rej); po.note('b', { ok: true }, rej); po.note('c', { ok: false, authErrorCode: 'same-cred-unreached' }, rej); po.note('e', { ok: false, authFailed: true }, rej);
  assert.deepEqual(po.order([{ id: 'a' }, { id: 'c' }, { id: 'd' }, { id: 'b' }, { id: 'e' }]).map((x) => x.id), ['b', 'e', 'c', 'd', 'a']);
});

test('② bm-storage 실제 주기 — 비밀번호가 바뀐 뒤 틀린 비밀번호는 주기 한 번에 1번(예전 6번) · 보내지 않은 5대는 서버별 인증 정지 없음', async () => {
  const c0 = await BP.bmCollectNow('auto');
  assert.equal(c0.okCount, N, JSON.stringify(c0));
  assert.equal(tries('PW-OLD'), N, '맞는 비밀번호일 때는 6대 모두 로그인(탐침 하나 뒤 함께)');
  // AD 에서 비밀번호가 바뀌었다(포탈의 서버 칸은 예전 값 그대로)
  ST.passwords.svc = 'PW-NEW';
  const before = tries('PW-OLD');
  const c1 = await BP.bmCollectNow('auto');
  assert.equal(c1.ok, true);
  assert.equal(tries('PW-OLD') - before, 1, `틀린 비밀번호는 주기 한 번에 1번(예전 ${N}번)`);
  const L = BP.getBmLatest();
  const rows = OWN.map((s) => ({ s, row: L.get(s.id) }));
  const probe = rows.filter((x) => x.row?.authFailed === true);
  const held = rows.filter((x) => x.row?.authErrorCode === 'same-cred-rejected');
  assert.equal(probe.length, 1, JSON.stringify(rows.map((x) => [x.s.name, x.row?.error?.slice(0, 40), x.row?.authErrorCode])));
  assert.equal(held.length, N - 1);
  // 탐침 서버만 서버별 인증 정지 — 보낸 적 없는 5대에는 걸지 않는다(그 서버들은 거부를 본 적이 없다)
  assert.ok(BP.bmstorAuthStopFor(probe[0].s), '탐침 서버는 서버별 인증 정지');
  for (const h of held) {
    assert.equal(BP.bmstorAuthStopFor(h.s), null, `${h.s.name} 에는 서버별 인증 정지 없음`);
    assert.equal(h.row.error, AUTH_ERROR['same-cred-rejected']);
    assert.equal(h.row.authStopped, undefined);
  }
  // 다음 주기 — 탐침 서버는 서버별 정지로 빠지고, 남은 5대 중 하나가 새 탐침(주기마다 1번 — 한꺼번에 5번이 아니다)
  const b2 = tries('PW-OLD');
  const c2 = await BP.bmCollectNow('auto');
  assert.equal(c2.authStopped, 1);
  assert.equal(tries('PW-OLD') - b2, 1, '다음 주기도 1번');
  // 사람이 누른 ‘지금 수집’ 은 서버별 정지를 넘지만(막지 않는다 — authGuard 규칙 3) 같은 문을 지난다
  const b3 = tries('PW-OLD');
  const c3 = await BP.bmCollectNow('manual');
  assert.equal(c3.ok, true);
  assert.equal(tries('PW-OLD') - b3, 1, '수동 실행도 한 주기 안에서는 1번');
});

test('③ bm-usage 실제 주기(실제 OS 수집기 → 가짜 sshd) — 틀린 비밀번호는 주기 한 번에 1번(예전 6번) · 보내지 않은 서버는 서버별 인증 정지 없음 · 결측 사유 gate-held', async (t) => {
  let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
  if (!sqlite) return t.skip('node:sqlite 없음');
  fs.writeFileSync(path.join(DIR, 'bmusage-settings.json'), JSON.stringify({ enabled: true, corps: { vcX: true }, osSsh: true, idracTelemetry: false }));
  const P = await import(`${SRC}/bmusage/poller.js`);
  (await import(`${SRC}/bmusage/settings.js`))._resetForTest();
  P._resetForTest();
  P._setFleetForTest(async () => ({ bareMetal: OWN.map((s, i) => ({ serverId: `bm-${i + 1}`, name: s.name, serviceTag: `R3S2T${i + 1}`, vcenterId: 'vcX' })), virtualizationHosts: [] }));
  t.after(() => { P._setFleetForTest(null); P._resetForTest(); });
  ST.passwords.svc = 'PW-NEW';   // 포탈 칸은 PW-OLD — 틀렸다
  const { targets } = await P.currentTargets();
  const mine = targets.filter((x) => OWN.some((s) => s.name === x.name));
  assert.equal(mine.length, N, JSON.stringify(targets.map((x) => [x.name, x.paths, x.osIssue])));
  assert.ok(mine.every((x) => x.paths.includes('os') && CG.usesOwnPassword(x.osHost)), '6대 모두 서버 단독 비밀번호 OS 경로');
  const before = tries('PW-OLD');
  const r = await P.pollBmUsageOnce({ trigger: 'auto' });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  assert.equal(tries('PW-OLD') - before, 1, `틀린 비밀번호는 주기 한 번에 1번(예전 ${N}번)`);
  const stopped = mine.filter((x) => P.osAuthStopFor(x));
  assert.equal(stopped.length, 1, '탐침 서버만 서버별 인증 정지');
  // 수집 건강(주기 실패 사유) — 탐침 하나는 auth · 보내지 않은 5대는 gate-held(접속 0회 — 키 · 계정 설정 문제로 읽히지 않게)
  const reasons = Object.fromEntries((P.collectHealthNow()?.node?.reasons || []).map((x) => [`${x.path}:${x.code}`, x.n]));
  assert.equal(reasons['os:gate-held'], N - 1, JSON.stringify(reasons));
  assert.equal(reasons['os:auth'], 1, JSON.stringify(reasons));
  assert.equal(reasons['os:cred-config'], undefined);
  // 다음 주기 — 탐침 서버는 정지로 빠지고 남은 5대 중 하나만 보낸다
  const b2 = tries('PW-OLD');
  await P.pollBmUsageOnce({ trigger: 'auto' });
  assert.equal(tries('PW-OLD') - b2, 1, '다음 주기도 1번');
  assert.equal(mine.filter((x) => P.osAuthStopFor(x)).length, 2);
  // 비밀번호를 다시 맞추면(서버 쪽을 되돌림) 정지 안 된 서버는 함께 수집된다(문은 성공 뒤 동시에)
  ST.passwords.svc = 'PW-OLD';
  const b3 = tries('PW-OLD');
  await P.pollBmUsageOnce({ trigger: 'auto' });
  assert.equal(tries('PW-OLD') - b3, N - 2, '정지되지 않은 4대 모두 로그인');
});

test('④ 연결 실패 3연속이면 이번 주기는 나머지를 보내지 않고(비밀번호 0회) · 다음 주기는 보내지 않은 서버부터 탐침해 수집된다(죽은 서버가 늘 앞에 서지 않는다)', async () => {
  ST.passwords.liv = 'LIV-1';
  // 등록 순서상 죽은 서버(연결 거부) 셋이 앞 — 같은 계정명 · 비밀번호
  const dead = [];
  for (let i = 1; i <= 3; i += 1) dead.push(save({ name: `liv-dead-${i}`, port: await closedPort(), username: 'liv', password: 'LIV-1' }));
  const live = [0, 1, 2].map((i) => save({ name: `liv-live-${i + 1}`, port: SSHDS[N + i].port, username: 'liv', password: 'LIV-1' }));
  const c1 = await BP.bmCollectNow('auto');
  assert.equal(c1.ok, true);
  const L1 = BP.getBmLatest();
  assert.equal(tries('LIV-1'), 0, '죽은 셋이 탐침으로 연달아 실패 — 살아 있는 셋에는 이번 주기에 보내지 않았다');
  assert.deepEqual(live.map((s) => L1.get(s.id)?.authErrorCode), ['same-cred-unreached', 'same-cred-unreached', 'same-cred-unreached']);
  assert.ok(dead.every((s) => L1.get(s.id)?.ok === false && !L1.get(s.id)?.authErrorCode));
  assert.ok(live.every((s) => BP.bmstorAuthStopFor(s) === null), '보내지 않은 서버에 서버별 정지 없음');
  // 다음 주기 — 보내지 않았던 서버(순위 1)가 연결 실패 서버(순위 2)보다 먼저 탐침이 된다
  const c2 = await BP.bmCollectNow('auto');
  assert.equal(c2.ok, true);
  const L2 = BP.getBmLatest();
  assert.deepEqual(live.map((s) => L2.get(s.id)?.ok), [true, true, true], JSON.stringify(live.map((s) => L2.get(s.id)?.error)));
  assert.equal(tries('LIV-1'), 3);
});

test('④-b bm-usage 도 같다 — 연결 실패 3연속이면 이번엔 보류(비밀번호 0회 · gate-held) · 다음 주기는 보내지 않은 서버부터 탐침해 수집된다', async (t) => {
  let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
  if (!sqlite) return t.skip('node:sqlite 없음');
  const P = await import(`${SRC}/bmusage/poller.js`);
  P._resetForTest();
  const liv = BM.listBmServersRaw().filter((s) => s.name.startsWith('liv-')).sort((a, b) => a.name.localeCompare(b.name));   // dead-1..3 → live-1..3(죽은 서버가 앞)
  assert.equal(liv.length, 6);
  P._setFleetForTest(async () => ({ bareMetal: liv.map((s, i) => ({ serverId: `lv-${i + 1}`, name: s.name, serviceTag: `R3S2L${i + 1}`, vcenterId: 'vcX' })), virtualizationHosts: [] }));
  t.after(() => { P._setFleetForTest(null); P._resetForTest(); });
  const before = tries('LIV-1');
  await P.pollBmUsageOnce({ trigger: 'auto' });
  assert.equal(tries('LIV-1') - before, 0, '죽은 셋이 탐침으로 연달아 실패 — 살아 있는 셋에는 이번 주기에 보내지 않았다');
  const reasons = Object.fromEntries((P.collectHealthNow()?.node?.reasons || []).map((x) => [`${x.path}:${x.code}`, x.n]));
  assert.equal(reasons['os:gate-held'], 3, JSON.stringify(reasons));
  await P.pollBmUsageOnce({ trigger: 'auto' });
  assert.equal(tries('LIV-1') - before, 3, '다음 주기 — 보내지 않았던 서버부터 탐침(성공) · 셋 모두 로그인');
  const r2 = Object.fromEntries((P.collectHealthNow()?.node?.reasons || []).map((x) => [`${x.path}:${x.code}`, x.n]));
  assert.equal(r2['os:gate-held'], undefined, JSON.stringify(r2));
});

test('⑤ 결측 사유 · 문구 · 판정 코어 하나 — 보내지 않음은 gate-held · 문구는 인증 실패로 읽히지 않는다 · 문 구현은 credGate.js 하나', () => {
  for (const code of CG.SAME_CRED_CODES) {
    assert.equal(osMissOf({ ok: false, error: AUTH_ERROR[code], authErrorCode: code }), 'gate-held', code);
    assert.ok(AUTH_ERROR[code], code);
    // 폴러의 서버별 정지 판정(문구)이 이 문구를 인증 실패로 읽지 않는다(이중 방어 — 정지 판정은 authErrorCode 로도 막는다)
    assert.equal(isAuthFailureText(AUTH_ERROR[code]), false, code);
    assert.equal(isSshAuthError({ message: AUTH_ERROR[code] }), false, code);
  }
  assert.equal(AG.PROBE_MISS_MAX, 3);
  // 문 구현은 하나 — 코어 · 일괄 · 두 폴러가 같은 모듈(두 벌 금지)
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
  const defs = walk(SRC).filter((f) => /function makeCredGate\b/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(defs.map((f) => path.relative(SRC, f)), [path.join('sshaccess', 'credGate.js')]);
  const src = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');
  for (const f of ['bmstor/poller.js', 'bmusage/poller.js']) {
    assert.match(src(f), /from '\.\.\/sshaccess\/credGate\.js'/, f);
    assert.match(src(f), /makeCredGate\(\{ rejected: [A-Za-z]+, missMax: PROBE_MISS_MAX, held: [A-Za-z]+ \}\)/, `${f} — 주기마다 문 하나 · 연결 실패 보류`);
  }
  // credGate.js 는 무의존 leaf(node:crypto · loginMark 만 — 폴러 · 코어가 순환 없이 함께 쓴다)
  const imports = [...src('sshaccess/credGate.js').matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).sort();
  assert.deepEqual(imports, ['./loginMark.js', 'node:crypto']);
  // 이중 방어 고정(변이 M12 · M13 — 문구 판정만으로는 동작에 드러나지 않아 살아남았다): 문이 보내지 않은 결과(authErrorCode)는 서버별 인증 정지를 걸지 않는다
  const noteAuthBody = src('bmstor/poller.js').match(/function noteAuth\([^)]*\) \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.ok(noteAuthBody.indexOf('if (r?.authErrorCode) return r;') >= 0
    && noteAuthBody.indexOf('if (r?.authErrorCode) return r;') < noteAuthBody.indexOf('markAuthStopped'), 'bm-storage noteAuth — 정지 판정 앞에서 보내지 않은 결과를 거른다');
  assert.match(src('bmusage/poller.js'), /os\.ok === false && !os\.authStopped && !os\.authErrorCode && isAuthFailureText\(os\.error\)/, 'bm-usage — 보내지 않은 결과는 서버별 정지 밖');
});

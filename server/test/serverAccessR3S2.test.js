import './_isolateConfig.js';
/**
 * 점검 3회차 보안 R3S-2 회귀 — **서버 단독 비밀번호도 주기마다 일괄 문 하나**(sshaccess/credGate.js).
 *   재현(2026-11-20): 같은 AD 계정명 · 비밀번호를 서버마다 넣은 서버 N대 — 비밀번호가 바뀌면 bm-storage 주기 한 번이 N번 · bm-usage 주기 한 번이 N번(합 2N) 틀린 비밀번호를 보냈다
 *   (서버 명령 일괄은 makeCredGate 로 1번이었다). 서버별 인증 정지(util/authGuard)는 첫 거부 뒤에야 그 서버만 멈춘다.
 *   ① 문 자체(판정 = loginMark · 접속 단계 표지 · 연결 실패 3연속이면 보류 · 탐침 순서) ② bm-storage 실제 주기(가짜 sshd 6대) ③ bm-usage 실제 주기(같은 6대 · 실제 OS 수집기)
 *   ④ · ④-b 연결 실패 3연속 보류 뒤 다음 주기는 보내지 않은 서버부터(죽은 서버가 늘 앞에 서지 않는다 — 두 폴러) ⑤ 결측 사유 · 문구 · 판정 코어 하나.
 *   반증 1인(2026-12-02) 확정분: ⑥ 비밀번호를 받고 답하지 않는 서버(F1) · 그 서버만 비밀번호가 다른 로컬 계정(F2)이 매 주기 · 수동 탐침으로 고착해 정상 서버를 막지 않는다
 *   ⑦ 엣지 위임 잡 · 중앙 PUSH 경로(collectMany 기본 — F8)도 주기당 1번 · 밀린 잡 여럿은 문 하나(재반증 R4) · 탐침은 로그인 순간 대기자를 푼다(F5)
 *   ⑧ 재반증 R1 — bm-usage 가 오류 문구를 자를 때 호스트키 표지를 남긴다(일괄 문 skip · 결측 사유 host-key).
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
// 비밀번호를 받고 답하지 않는 서버(⑥)를 기다리는 로그인 시한 — 운영 기본 15초를 시험에서 줄인다(osSsh 는 모듈 로드 때 읽는다 — import 전에)
process.env.BMSTOR_SSH_TIMEOUT_MS = '3000';
process.env.BMUSAGE_SSH_TIMEOUT_MS = '3000';
delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const VAULT = await import(`${SRC}/security/secretVault.js`);
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const BM = await import(`${SRC}/bmstor/registry.js`);
const BP = await import(`${SRC}/bmstor/poller.js`);
const BC = await import(`${SRC}/bmstor/collect.js`);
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
/** opts.hang — 비밀번호를 받고 답하지 않는다(PAM · sssd 멈춤) · opts.pw — 그 서버만의 실제 비밀번호(로컬 계정) · opts.execDelayMs — 명령이 늦다 · opts.port · opts.hostKey — 같은 주소에 새 키(재설치) */
const newHostKey = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
async function fakeSshd(opts = {}) {
  const srv = new ssh2.Server({ hostKeys: [opts.hostKey || HOSTKEY] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method !== 'password') return ctx.reject(['password']);
      ST.seen.push({ username: ctx.username, password: ctx.password, at: Date.now() });
      if (opts.hang) return undefined;   // 답하지 않음
      const want = opts.pw ? opts.pw[ctx.username] : ST.passwords[ctx.username];
      return want === ctx.password ? ctx.accept() : ctx.reject(['password']);
    });
    client.on('ready', () => client.on('session', (accept) => {
      const s = accept();
      s.on('exec', (acc, _rej, info) => {
        const stream = acc();
        const out = () => {
          if (info.command.startsWith('df')) stream.write('Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000 500 500 50% /\n');
          else stream.write('ok\n');
          stream.exit(0); stream.end();
        };
        if (opts.execDelayMs) setTimeout(out, opts.execDelayMs); else out();
      });
    }));
    client.on('error', () => {});
  });
  await new Promise((r) => srv.listen(opts.port || 0, '127.0.0.1', r));
  return { port: srv.address().port, close: () => new Promise((r) => srv.close(() => r())) };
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
// ⑥ 멈추는 서버 하나 + 정상 셋(계정 hng) · 그 서버만 실제 비밀번호가 다른 로컬 계정 하나 + 정상 셋(계정 loc) ⑦ 엣지 경로 여섯(edg) · 명령이 늦은 넷(slw)
const HNG = await Promise.all([fakeSshd({ hang: true }), fakeSshd(), fakeSshd(), fakeSshd()]);
const LOC = await Promise.all([fakeSshd({ pw: { loc: 'LOC-ODD' } }), fakeSshd(), fakeSshd(), fakeSshd()]);
const EDG = await Promise.all(Array.from({ length: 6 }, () => fakeSshd()));
const SLW = await Promise.all(Array.from({ length: 4 }, () => fakeSshd({ execDelayMs: 1500 })));
// ⑧ 호스트키가 바뀔 셋(재설치) + 정상 둘(계정 hkx)
const HKX = await Promise.all(Array.from({ length: 5 }, () => fakeSshd()));
test.after(() => [...SSHDS, ...HNG, ...LOC, ...EDG, ...SLW, ...HKX].forEach((x) => x.close()));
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
  assert.equal(CG.credVerdict(LM.markPasswordSent({ ok: false, error: 'timeout' }), rej), 'sent', '보낸 뒤 판정 모름 — 문은 거부처럼 막되 탐침 순서는 거부와 같이 맨 뒤');
  assert.equal(CG.credVerdict({ ok: false, error: 'All configured authentication methods failed' }, rej), 'other', '문구로는 거부를 판정하지 않는다');
  assert.equal(CG.credVerdict({ ok: false, authFailed: true }, rej), 'rejected');
  for (const x of [{ ok: false, authErrorCode: 'not-configured' }, { ok: false, busy: true }, { ok: false, notConnected: true }]) assert.equal(CG.credVerdict(x, rej), 'skip');
  assert.equal(CG.credVerdict({ ok: false, authStopped: { attempts: 1 } }, rej), 'skip', '정지로 시도하지 않음 — 접속 0회');
  // 호스트키 · 인증서 불신(비밀번호 전에 끊김)은 호출부 skip 으로 — 연결 실패 연속(망 끊김 추정)으로 세지 않는다
  const peer = (r) => String(r?.error || '').includes('[SSH_HOSTKEY_UNTRUSTED]');
  assert.equal(CG.credVerdict({ ok: false, error: '[SSH_HOSTKEY_UNTRUSTED] x' }, rej, peer), 'skip');
  assert.equal(CG.credVerdict({ ok: false, error: '[SSH_HOSTKEY_UNTRUSTED] x' }, rej), 'other');
  // 거부면 한 번만 · 나머지는 held(호출부 모양)
  const held = (code) => ({ ok: false, held: code });
  let n = 0;
  const g1 = CG.makeCredGate({ rejected: rej, missMax: 3, held });
  const r1 = await Promise.all(Array.from({ length: 6 }, () => g1('k', async () => { n += 1; await new Promise((r) => setTimeout(r, 5)); return { ok: false, authFailed: true }; })));
  assert.equal(n, 1); assert.equal(r1.filter((x) => x.held === 'same-cred-rejected').length, 5);
  // 보낸 뒤 판정 모름도 이번에는 나머지를 보내지 않는다(서버 쪽에서는 거부로 셌을 수 있다)
  n = 0;
  const g1s = CG.makeCredGate({ rejected: rej, missMax: 3, held });
  const r1s = await Promise.all(Array.from({ length: 4 }, () => g1s('k', async () => { n += 1; await new Promise((r) => setTimeout(r, 5)); return LM.markPasswordSent({ ok: false, error: 'Timed out while waiting for handshake' }); })));
  assert.equal(n, 1); assert.equal(r1s.filter((x) => x.held === 'same-cred-rejected').length, 3);
  // 반증 F5: 탐침이 로그인 순간 hooks.loggedIn() 을 부르면 대기자는 탐침의 수집이 끝나기 전에 간다
  {
    const order = [];
    let finishProbe;
    const g = CG.makeCredGate({ rejected: rej, missMax: 3, held });
    const probe = g('k', async (hooks) => { order.push('probe-login'); hooks.loggedIn(); await new Promise((r) => { finishProbe = r; }); order.push('probe-done'); return { ok: true }; });
    const waiters = [1, 2].map(() => g('k', async () => { order.push('waiter'); return { ok: true }; }));
    // 해제가 없으면 대기자가 탐침 끝을 기다리고 탐침은 시험이 끝내 주기를 기다린다 — 멈추지 않고 실패하도록 시한을 둔다(변이 N2)
    let timer;
    const released = await Promise.race([Promise.all(waiters).then(() => true), new Promise((r) => { timer = setTimeout(() => r(false), 2000); })]);
    clearTimeout(timer);
    const atRelease = [...order];   // 탐침을 끝내기 전의 순서
    finishProbe(); await probe; await Promise.all(waiters);
    assert.equal(released, true, '대기자가 탐침 수집이 끝나기를 기다렸다(로그인 순간 해제 없음)');
    assert.deepEqual(atRelease, ['probe-login', 'waiter', 'waiter'], '대기자는 탐침이 끝나기 전에 갔다');
    // 부르지 않으면 예전처럼 run 이 끝날 때 판정(코어 · 일괄은 그대로)
    const order2 = [];
    let fin2;
    const g2b = CG.makeCredGate({ rejected: rej });
    const p2 = g2b('k', async () => { await new Promise((r) => { fin2 = r; }); order2.push('probe-done'); return { ok: true }; });
    const w2 = g2b('k', async () => { order2.push('waiter'); return { ok: true }; });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(order2, []);
    fin2(); await Promise.all([p2, w2]);
    assert.deepEqual(order2, ['probe-done', 'waiter']);
  }
  // 반증 F3: recheck — 탐침이 로그인된 뒤에도 확실한 거부(접속 단계 표지)가 나오면 아직 안 간 서버는 보내지 않는다 · 보낸 뒤 모름으로는 뒤집지 않는다 · 기본(사람 일괄)은 끝까지
  for (const recheck of [true, false]) {
    let m = 0;
    const g = CG.makeCredGate({ rejected: rej, held, recheck });
    const run = (out) => async () => { m += 1; return out; };
    assert.equal((await g('k', run({ ok: true }))).ok, true);
    assert.equal(LM.wasPasswordSent(await g('k', run(LM.markPasswordSent({ ok: false, error: 'timeout' })))), true);
    assert.equal((await g('k', run({ ok: false, authFailed: true }))).authFailed, true);
    const last = await g('k', run({ ok: true }));
    assert.equal(last.held, recheck ? 'same-cred-rejected' : undefined, `recheck ${recheck}`);
    assert.equal(m, recheck ? 3 : 4);
  }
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
  // 탐침 순서 — 닿음 0 · 기록 없음(보내지 않음 · 호스트키 포함) 1 · 닿지 않음 2 · 거부 · 보낸 뒤 모름 3(반증 F1 · F2 — 맨 앞이면 그 서버가 매 주기 탐침이 되어 정상 서버를 막았다)
  const po = CG.makeProbeOrder();
  po.note('a', { ok: false, error: 'connect' }, rej); po.note('b', { ok: true }, rej); po.note('c', { ok: false, authErrorCode: 'same-cred-unreached' }, rej); po.note('e', { ok: false, authFailed: true }, rej);
  po.note('f', LM.markPasswordSent({ ok: false, error: 'Timed out while waiting for handshake' }), rej); po.note('g', { ok: false, error: '[SSH_HOSTKEY_UNTRUSTED] x' }, rej, peer);
  assert.deepEqual(po.order([{ id: 'e' }, { id: 'f' }, { id: 'a' }, { id: 'c' }, { id: 'g' }, { id: 'd' }, { id: 'b' }]).map((x) => x.id), ['b', 'c', 'g', 'd', 'a', 'e', 'f']);
  // 다시 닿으면 앞으로(거부였던 서버도 비밀번호를 고치면 성공 → 0)
  po.note('e', { ok: true }, rej);
  assert.equal(po.rankOf('e'), 0);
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
  // 문을 만드는 곳: bm-storage 는 collectMany(중앙 주기 · 엣지 위임 잡 · 중앙 PUSH 세 경로 — 반증 F8) · bm-usage 는 주기마다
  for (const f of ['bmstor/collect.js', 'bmusage/poller.js']) {
    assert.match(src(f), /from '\.\.\/sshaccess\/credGate\.js'/, f);
    assert.match(src(f), /makeCredGate\(\{ rejected: [A-Za-z]+, skip: [A-Za-z]+, missMax: PROBE_MISS_MAX, held, recheck: true \}\)|makeCredGate\(\{ rejected: [A-Za-z]+, skip: [A-Za-z]+, missMax: PROBE_MISS_MAX, held: [A-Za-z]+, recheck: true \}\)/, `${f} — 문 하나 · 호스트키 건너뜀 · 연결 실패 보류 · 재확인`);
  }
  // 엣지 두 경로는 collectMany 기본 수집(문 포함)을 그대로 쓴다 — collect 를 바꿔 끼우면 문을 지나지 않는다
  assert.match(src('agent/bmstorWorker.js'), /const credGate = makeBmstorCredGate\(\);\n\s+for \(const job of jobs\) \{[\s\S]{0,80}await collectMany\(Array\.isArray\(job\.servers\) \? job\.servers : \[\], \{ credGate \}\)/, '한 번에 받은 잡 여럿은 문 하나(재반증 R4)');
  assert.match(src('routes/collector.js'), /await bmstorCollectMany\(servers\)/);
  // 정의는 하나: 연결 실패 상한(계정 탐침이 다시 내보낸다) · 문구(refs.AUTH_ERROR 가 가져다 쓴다)
  assert.equal(AG.PROBE_MISS_MAX, CG.PROBE_MISS_MAX);
  for (const code of CG.SAME_CRED_CODES) assert.equal(AUTH_ERROR[code], CG.SAME_CRED_TEXT[code]);
  // bm-usage: 탐침의 로그인 순간을 문에 알린다(F5) · OS 소요는 접속을 시작한 때부터(F7 — 대기 제외)
  assert.match(src('bmusage/poller.js'), /onLoggedIn: \(\) => \{ logged = true; (?:noteLogin\(target\.osHost\); )?gateHooks\?\.loggedIn\?\.\(\); \}/);
  assert.match(src('bmusage/poller.js'), /osMs = \(r\?\.authErrorCode \|\| r\?\.notConnected \|\| osRunAt == null\) \? null : Date\.now\(\) - osRunAt;/);
  // 서버 한 대 소요(피크 창 예산 실측)는 대기를 넣는다 — 대기자도 풀 자리를 쥔다(재반증 정정 — 주기 예측 평균 × 대상 ÷ 동시성)
  assert.match(src('bmusage/poller.js'), /return \{ ok, target, built, idrac, os, ent, ms: Date\.now\(\) - t0, osMs,/);
  assert.match(src('bmstor/poller.js'), /onLoggedIn: \(\) => \{ logged = true; (?:noteLogin\(s\); )?gateLoggedIn\?\.\(\); \}/);
  // credGate.js 는 무의존 leaf(node:crypto · loginMark 만 — 폴러 · 코어가 순환 없이 함께 쓴다)
  const imports = [...src('sshaccess/credGate.js').matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).sort();
  assert.deepEqual(imports, ['./loginMark.js', 'node:crypto']);
  // 이중 방어 고정(변이 M12 · M13 — 문구 판정만으로는 동작에 드러나지 않아 살아남았다): 문이 보내지 않은 결과(authErrorCode)는 서버별 인증 정지를 걸지 않는다
  const noteAuthBody = src('bmstor/poller.js').match(/function noteAuth\([^)]*\) \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.ok(noteAuthBody.indexOf('if (r?.authErrorCode) return r;') >= 0
    && noteAuthBody.indexOf('if (r?.authErrorCode) return r;') < noteAuthBody.indexOf('markAuthStopped'), 'bm-storage noteAuth — 정지 판정 앞에서 보내지 않은 결과를 거른다');
  assert.match(src('bmusage/poller.js'), /os\.ok === false && !os\.authStopped && !os\.authErrorCode && isAuthFailureText\(os\.error\)/, 'bm-usage — 보내지 않은 결과는 서버별 정지 밖');
});

test('⑥ 반증 F1 · F2 — 비밀번호를 받고 답하지 않는 서버 · 그 서버만 비밀번호가 다른 로컬 계정은 다음 주기부터 탐침 맨 뒤(정상 서버를 매 주기 · 수동으로 막지 않는다)', async () => {
  // F1: 등록 순서상 멈추는 서버가 앞(같은 계정명 · 비밀번호) — 첫 주기는 그 서버가 탐침이 되어 나머지를 보류(보낸 뒤 판정 모름 = 잠금 방지)
  ST.passwords.hng = 'HNG-1';
  const sick = save({ name: 'hng-0-sick', port: HNG[0].port, username: 'hng', password: 'HNG-1' });
  const good = [1, 2, 3].map((i) => save({ name: `hng-${i}-good`, port: HNG[i].port, username: 'hng', password: 'HNG-1' }));
  await BP.bmCollectNow('auto');
  const L1 = BP.getBmLatest();
  assert.equal(L1.get(sick.id)?.ok, false);
  assert.deepEqual(good.map((x) => L1.get(x.id)?.authErrorCode), ['same-cred-rejected', 'same-cred-rejected', 'same-cred-rejected'], '첫 주기는 보류(멈춘 서버의 판정을 모른다)');
  assert.equal(BP.bmstorAuthStopFor(sick), null, '시한은 인증 거부가 아니다 — 서버별 정지 없음');
  // 다음 주기 · 수동 — 멈춘 서버는 탐침 맨 뒤라 정상 서버가 먼저 탐침(성공) — 예전에는 매 주기 0대(반증 재현 s1)
  for (const trig of ['auto', 'auto', 'manual']) {
    await BP.bmCollectNow(trig);
    const L = BP.getBmLatest();
    assert.deepEqual(good.map((x) => L.get(x.id)?.ok), [true, true, true], `${trig}: ${JSON.stringify(good.map((x) => L.get(x.id)?.error))}`);
  }
  // F2: 로컬 계정(서버마다 따로) — 한 대만 실제 비밀번호가 다르다(포탈 칸은 넷 다 같은 값)
  ST.passwords.loc = 'LOC-1';
  const odd = save({ name: 'loc-0-odd', port: LOC[0].port, username: 'loc', password: 'LOC-1' });
  const lg = [1, 2, 3].map((i) => save({ name: `loc-${i}-good`, port: LOC[i].port, username: 'loc', password: 'LOC-1' }));
  await BP.bmCollectNow('auto');
  assert.ok(BP.bmstorAuthStopFor(odd), '거부된 서버는 서버별 정지');
  for (const trig of ['auto', 'manual', 'manual']) {
    const b = tries('LOC-1');
    await BP.bmCollectNow(trig);
    const L = BP.getBmLatest();
    assert.deepEqual(lg.map((x) => L.get(x.id)?.ok), [true, true, true], `${trig}: ${JSON.stringify(lg.map((x) => L.get(x.id)?.error))}`);
    // 수동은 서버별 정지를 넘어 그 서버에도 간다(사람이 누른 확인 — authGuard 규칙 3) · 탐침 맨 뒤라 정상 서버를 막지 않는다
    assert.equal(tries('LOC-1') - b, trig === 'manual' ? 4 : 3, trig);
  }
});

test('⑦ 반증 F8 · F5 — 엣지 위임 잡 · 중앙 PUSH 경로(collectMany 기본)도 주기당 1번 · 결과는 입력 자리 · 탐침은 로그인 순간 대기자를 푼다', async () => {
  // 엣지 두 경로(agent/bmstorWorker · /api/collector/bmstor-collect)가 부르는 그대로 — collect 를 넘기지 않는다(키 · 공통 계정 서버는 엣지 잡에 실리지 않는다)
  ST.passwords.edg = 'EDG-1';
  const list = EDG.map((x, i) => ({ id: `edg-${i + 1}`, host: '127.0.0.1', port: x.port, username: 'edg', password: 'EDG-1', mounts: ['/'] }));
  const r0 = await BC.collectMany(list);
  assert.deepEqual(r0.map((x) => x.ok), list.map(() => true));
  assert.equal(tries('EDG-1'), 6);
  ST.passwords.edg = 'EDG-2';
  const r1 = await BC.collectMany(list);
  assert.equal(tries('EDG-1'), 7, '비밀번호가 바뀐 뒤 위임 잡 한 번에 1번(예전 6번)');
  assert.deepEqual(r1.map((x) => x.id), list.map((x) => x.id), '결과는 입력 자리 그대로(실행 순서만 탐침 순서)');
  assert.equal(r1.filter((x) => x.authFailed === true).length, 1);
  const held = r1.filter((x) => x.authErrorCode === 'same-cred-rejected');
  assert.equal(held.length, 5);
  // 엣지 회신은 용량 필드만(authErrorCode 없이 문구) — 중앙 서버별 정지는 문구를 보므로 이 문구가 인증 실패로 읽히면 안 된다
  for (const h of held) { assert.equal(h.error, CG.SAME_CRED_TEXT['same-cred-rejected']); assert.equal(isAuthFailureText(h.error), false); }
  // 다음 잡 — 거부된 서버는 맨 뒤 · 나머지 중 하나가 탐침(1번 더)
  await BC.collectMany(list);
  assert.equal(tries('EDG-1'), 8);
  // 재반증 R4: 엣지 워커가 밀린 잡 둘을 한 번에 받으면 문 하나를 나눠 쓴다 — 둘째 잡은 보내지 않는다(잡마다 문이면 1번씩 더 갔다)
  const shared = BC.makeBmstorCredGate();
  const b4 = tries('EDG-1');
  await BC.collectMany(list, { credGate: shared });
  const r4 = await BC.collectMany(list, { credGate: shared });
  assert.equal(tries('EDG-1') - b4, 1, '밀린 잡 둘 — 합쳐 1번');
  assert.ok(r4.every((x) => x.authErrorCode === 'same-cred-rejected'), JSON.stringify(r4.map((x) => x.authErrorCode)));
  // F5: 탐침의 명령이 1.5초 걸려도 대기자는 로그인 순간 출발한다(예전: 탐침 수집이 끝날 때까지 풀 자리를 쥐고 기다렸다 — 반증 재현 s7)
  ST.passwords.slw = 'SLW-1';
  const slow = SLW.map((x, i) => ({ id: `slw-${i + 1}`, host: '127.0.0.1', port: x.port, username: 'slw', password: 'SLW-1', mounts: ['/'] }));
  const rs = await BC.collectMany(slow, { concurrency: 4 });
  assert.deepEqual(rs.map((x) => x.ok), [true, true, true, true]);
  const at = ST.seen.filter((x) => x.password === 'SLW-1').map((x) => x.at);
  assert.equal(at.length, 4);
  assert.ok(Math.max(...at) - Math.min(...at) < 1000, `대기자 로그인이 탐침 명령(1.5초)이 끝나기 전 — 간격 ${Math.max(...at) - Math.min(...at)}ms`);
});

test('⑧ 재반증 R1 — bm-usage 가 오류 문구를 300자로 자를 때 호스트키 표지를 남긴다: 바뀐 키(재설치) 서버가 앞이어도 정상 서버를 ‘망 끊김 추정’ 으로 보류하지 않고 결측 사유는 host-key', async (t) => {
  const { clipSshError } = await import(`${SRC}/proxy/sshExec.js`);
  const { isPeerRejectText } = await import(`${SRC}/util/authGuard.js`);
  const long = `${'가'.repeat(400)} [SSH_HOSTKEY_UNTRUSTED]`;
  assert.equal(clipSshError(long, 300).length, 300);
  assert.equal(isPeerRejectText(clipSshError(long, 300)), true, '표지를 남긴다');
  assert.equal(isPeerRejectText(long.slice(0, 300)), false, '그냥 자르면 표지가 사라진다(예전)');
  assert.equal(clipSshError('x'.repeat(400), 300), 'x'.repeat(300));
  assert.equal(clipSshError('짧음', 300), '짧음');
  let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
  if (!sqlite) return t.skip('node:sqlite 없음');
  ST.passwords.hkx = 'HKX-1';
  const hx = HKX.map((x, i) => save({ name: `hkx-${i + 1}`, port: x.port, username: 'hkx', password: 'HKX-1' }));   // 1~3 이 앞(키가 바뀔 서버)
  const P = await import(`${SRC}/bmusage/poller.js`);
  P._resetForTest();
  P._setFleetForTest(async () => ({ bareMetal: hx.map((s, i) => ({ serverId: `hx-${i + 1}`, name: s.name, serviceTag: `R3S2H${i + 1}`, vcenterId: 'vcX' })), virtualizationHosts: [] }));
  t.after(() => { P._setFleetForTest(null); P._resetForTest(); });
  await P.pollBmUsageOnce({ trigger: 'auto' });   // 키 관찰(observe)
  assert.equal(tries('HKX-1'), 5);
  // 같은 주소에 새 호스트키(재설치) — 앞의 셋
  for (let i = 0; i < 3; i += 1) { await HKX[i].close(); HKX[i] = await fakeSshd({ port: hx[i].port, hostKey: newHostKey() }); }
  await P.pollBmUsageOnce({ trigger: 'auto' });
  const reasons = Object.fromEntries((P.collectHealthNow()?.node?.reasons || []).map((x) => [`${x.path}:${x.code}`, x.n]));
  assert.equal(reasons['os:host-key'], 3, JSON.stringify(reasons));
  assert.equal(reasons['os:gate-held'], undefined, `호스트키 거부는 연결 실패 연속이 아니다 — 정상 서버를 보류하지 않는다 ${JSON.stringify(reasons)}`);
  assert.equal(tries('HKX-1'), 7, '정상 둘은 이번 주기에도 로그인(호스트키 거부 서버에는 비밀번호를 보내지 않았다)');
});

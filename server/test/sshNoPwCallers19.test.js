import './_isolateConfig.js';
/**
 * 19회차 반증(R19) — 한 번만 모드 SSH 의 '비밀번호(키) 확인 없는 로그인' 을 쓰는 pwrotate 밖의 호출부 보강.
 *  · PN-L2: 묻지 않고 받아 준 서버끼리는 문(일괄 문 credGate · 계정 탐침 accountGate)의 탐침 자리를 **바로** 놓는다(8대 401ms → 1,605ms 였다 · 동시 1).
 *           비밀번호가 나가는 탐침은 여전히 하나씩이다(계정 잠금 방지).
 *  · PN-L4: 집중 모니터링 세션(bmusage/focus/run.js)이 묻지 않고 받아 준 로그인으로 서버별 인증 정지를 풀지 않는다(주기 폴러와 같은 가드).
 *  · PN-L8: 키 로그인도 ssh2 는 'none' 을 먼저 보낸다 — 서버가 none 을 받아 주면 키를 내지 않은 채 로그인된다. `sshExec onKeySent` 로 가르고 같은 판정 코어
 *           (`loginMark.pwUnprovenLogin keySent`)로 키 확인(키볼트 · 연결 시험의 loginOnce) · 키 사용 기록이 그 로그인을 근거로 쓰지 않는다.
 *  · 시험 공백 C21: 진단 스냅샷의 ok 가드를 **리눅스 스냅샷 출력**으로 본다(예전 시험은 가짜 출력이 늘 not-linux 라 가드가 실제로 시험되지 않았다).
 *  · 시험 공백 C18 · C19: 베어메탈 사용률 폴러의 사용 기록 ok 가드 · 서버별 정지 풀기 가드(실제 pollBmUsageOnce · 수집기만 바꿈).
 * 실제 ssh2 서버(127.0.0.1) · 실제 sshExec · 실제 두 문 · 실제 폴러로 본다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ssh-nopw19-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'live';
process.env.SSH_HOSTKEY_POLICY = 'observe';
process.env.SSRF_ALLOW_LOOPBACK = 'true';
delete process.env.CENTRAL_URL;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
// 사용률 폴러 시험(C18 · C19)의 등록부 — 앞 시험이 등록부를 먼저 읽어 비어 있는 채로 남지 않게 맨 앞에 쓴다
fs.writeFileSync(path.join(tmp, 'idrac.json'), JSON.stringify({ servers: [{ id: 'r-u1', name: 'idrac-u1', host: '10.9.9.1', username: 'root', password: 'p', serviceTag: 'UTAG1', vcenterId: 'vcU' }] }));
fs.writeFileSync(path.join(tmp, 'bm-storage.json'), JSON.stringify({ servers: [{ id: 'o-u1', name: 'bm-u1', host: '127.0.0.1', port: 9, username: 'mon', password: 'Own#Pw-u1', mounts: [] }] }));
fs.writeFileSync(path.join(tmp, 'bmusage-settings.json'), JSON.stringify({ enabled: true, corps: { vcU: true }, osSsh: true, idracTelemetry: false }));
let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }

const ssh2 = (await import('ssh2')).default;
const { ed25519Key } = await import('./_sshKeyFixtures.js');
const SX = await import('../src/proxy/sshExec.js');
const LM = await import('../src/sshaccess/loginMark.js');
const { makeCredGate } = await import('../src/sshaccess/credGate.js');
const G = await import('../src/sshaccess/accountGate.js');
const { loginOnce, KEY_UNASKED_REASON, PW_UNASKED_REASON } = await import('../src/sshaccess/loginOnce.js');
const { collectMany } = await import('../src/bmstor/collect.js');
const { runSnapshotLocal } = await import('../src/bmusage/snapshot/run.js');
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/* ── 가짜 SSH 서버 — mode: 'none'(무엇이든 받아 줌 · 키도 내기 전에) · 'pw'(password 만) · 'key'(공개키만 — 키를 실제로 확인). 동시 세션 수를 잰다 ── */
const CLIENT_KEY = ed25519Key();
const box = { mode: 'none', pw: 'Real#1', execMs: 0, out: null, live: 0, peak: 0, methods: [], kiAnswers: [] }; const conns = new Set();
const DF = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000000 400000 600000 40% /\n';
const SNAP = "##PSCPU\n  4242 postgres  58.0  1024 postgres\n##PIDS\n120\n##SS\nTCP:   12 (estab 8, closed 1, orphaned 0, timewait 1)\n##END\n";
const handler = (c) => {
  conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', (x) => {
    box.methods.push(x.method);
    if (box.mode === 'none') return x.accept();
    if (box.mode === 'ki2') {   // 첫 대화 비밀번호 · 둘째 대화 일회용 코드(같은 k-i 방식 안 — PAM 의 OTP 모듈)
      if (x.method !== 'keyboard-interactive') return x.reject(['keyboard-interactive']);
      return x.prompt([{ prompt: 'Password: ', echo: false }], (a1) => { box.kiAnswers.push(a1?.[0] === box.pw ? '<비밀번호>' : '<다른 값>'); x.prompt([{ prompt: 'Verification code: ', echo: true }], (a2) => { box.kiAnswers.push(a2?.[0] === box.pw ? '<비밀번호>' : '<다른 값>'); x.reject(['keyboard-interactive']); }); });
    }
    if (box.mode === 'kiboth') {   // 21회차: 첫 대화가 비밀번호와 코드를 함께 묻는다
      if (x.method !== 'keyboard-interactive') return x.reject(['keyboard-interactive']);
      return x.prompt([{ prompt: 'Password: ', echo: false }, { prompt: 'Verification code: ', echo: true }], (a) => { box.kiAnswers.push(...(a || []).map((v) => (v === box.pw ? '<비밀번호>' : '<다른 값>'))); x.reject(['keyboard-interactive']); });
    }
    if (box.mode === 'partial') {   // 21회차: AuthenticationMethods password,keyboard-interactive — 비밀번호가 맞으면 부분 성공 · 다음은 코드
      if (x.method === 'password') return x.password === box.pw ? x.reject(['keyboard-interactive'], true) : x.reject(['password']);
      if (x.method === 'keyboard-interactive') return x.prompt([{ prompt: 'Verification code: ', echo: true }], (a) => { box.kiAnswers.push(...(a || []).map((v) => (v === box.pw ? '<비밀번호>' : '<다른 값>'))); x.reject(['keyboard-interactive']); });
      return x.reject(['password']);
    }
    if (box.mode === 'key') {
      if (x.method !== 'publickey') return x.reject(['publickey']);
      if (Buffer.compare(Buffer.from(x.key.data), CLIENT_KEY.pubBlob) !== 0) return x.reject(['publickey']);
      return x.accept();   // 서명 확인은 생략(시험 — 키가 실제로 나왔는지만 본다)
    }
    if (x.method !== 'password') return x.reject(['password']);
    return x.password === box.pw ? x.accept() : x.reject(['password']);
  });
  c.on('ready', () => c.on('session', (acc) => { const s = acc(); s.on('exec', (ok, _no, info) => {
    const cmd = String(info.command); const st = ok(); box.live += 1; box.peak = Math.max(box.peak, box.live);
    const out = box.out ? box.out(cmd) : /^df /.test(cmd) ? DF : cmd === 'echo ok' ? 'ok\n' : 'zzz\n';
    setTimeout(() => { box.live -= 1; st.write(out); st.exit(0); st.end(); }, box.execMs);
  }); }));
};
const srv = new ssh2.Server({ hostKeys: [ed25519Key().pem] }, handler);
await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
// GPU 물리 서버 등록부는 루프백을 받지 않는다 — 이 기계의 루프백 아닌 주소에 같은 서버를 하나 더 띄운다(없으면 그 시험만 건너뛴다)
const LAN_IP = Object.values(os.networkInterfaces()).flat().find((x) => x && x.family === 'IPv4' && !x.internal)?.address || '';
const srvLan = LAN_IP ? new ssh2.Server({ hostKeys: [ed25519Key().pem] }, handler) : null;
if (srvLan) await new Promise((r) => { srvLan.listen(0, LAN_IP, r); });
after(async () => { for (const c of conns) { try { c.end(); } catch { /* */ } } await Promise.all([srv, srvLan].filter(Boolean).map((x) => new Promise((r) => { x.close(r); }))); });
const PORT = srv.address().port; const LAN_PORT = srvLan ? srvLan.address().port : 0;
const reset = (mode, o = {}) => { Object.assign(box, { mode, pw: 'Real#1', execMs: 0, out: null, live: 0, peak: 0, methods: [], kiAnswers: [] }, o); };

/* ══════════════════ PN-L2 — 문의 탐침 자리 ══════════════════ */

test('PN-L2 일괄 문(credGate) — 묻지 않고 받아 준 탐침은 로그인 순간 자리를 놓는다(판정은 세우지 않는다) · 비밀번호가 나가는 탐침은 여전히 하나씩', async () => {
  const N = 8; const MS = 150;
  const run = (kind) => async (hooks) => { live += 1; peak = Math.max(peak, live); if (kind === 'unproven') hooks.unproven(); await sleep(MS); live -= 1; const o = { ok: true }; return kind === 'unproven' ? LM.markPwUnproven(o) : o; };
  let live = 0; let peak = 0;
  const g1 = makeCredGate({}); const t0 = Date.now();
  await Promise.all(Array.from({ length: N }, () => g1('k', run('unproven'))));
  const ms = Date.now() - t0;
  assert.ok(peak >= N - 1, `묻지 않는 서버 ${N}대가 함께 간다 — 동시 최대 ${peak}(수정 전 1)`);
  assert.ok(ms < N * MS, `${ms}ms(하나씩이면 아무리 빨라도 ${N * MS}ms)`);   // 기준은 '하나씩' 의 최솟값 — 더 좁히면 바쁜 CI 에서 흔들린다(2026-12-28: 450ms 기준에 618ms)
  // 묻지 않는 서버 하나 뒤에 비밀번호를 보내는 서버(판정 모름)가 탐침이 되면 나머지는 기다렸다가 보내지 않는다 — 자리를 일찍 놓아도 비밀번호 탐침은 하나다
  live = 0; peak = 0; const g2 = makeCredGate({}); let sentN = 0;
  const pwRun = async () => { live += 1; peak = Math.max(peak, live); sentN += 1; await sleep(MS); live -= 1; return LM.markPasswordSent({ ok: false }); };
  const out = await Promise.all([g2('k', run('unproven')), ...Array.from({ length: 4 }, () => g2('k', pwRun))]);
  assert.equal(sentN, 1, `비밀번호가 나간 접속은 하나(보낸 뒤 판정 모름 → 나머지는 보내지 않는다) — ${sentN}`);
  assert.equal(out.filter((r) => r.sameCredRejected).length, 3);
});

test('PN-L2 계정 탐침(accountGate) — 묻지 않고 받아 준 탐침도 자리를 바로 놓는다 · 자리를 놓은 뒤 끝나도 다음 탐침의 자리를 지우지 않는다', async () => {
  G._resetAccountGateForTest();
  const srv0 = { credAccountId: 'acc-pnl2', credVersion: 'v1', id: 'x', name: 'x' };
  const opts = { feature: 'bm-storage', rejected: (r) => r?.authFailed === true, stopped: (code) => ({ ok: false, gated: code }) };
  const N = 6; const MS = 150; let live = 0; let peak = 0;
  const t0 = Date.now();
  await Promise.all(Array.from({ length: N }, (_, i) => G.gateAccountLogin({ ...srv0, id: `s${i}`, name: `s${i}` }, async (hooks) => { live += 1; peak = Math.max(peak, live); hooks?.unproven?.(); await sleep(MS); live -= 1; return LM.markPwUnproven({ ok: true }); }, opts)));
  const ms = Date.now() - t0;
  assert.ok(peak >= N - 1, `동시 최대 ${peak}(수정 전 1)`); assert.ok(ms < N * MS, `${ms}ms(하나씩이면 아무리 빨라도 ${N * MS}ms)`);
  // 묻지 않는 탐침(먼저 자리를 놓음 · 200ms 뒤 끝남) 다음 비밀번호 탐침(400ms 걸려 거부)이 도는 사이 — 묻지 않는 탐침이 끝나며 **남의 자리**를 지우면
  //   그 뒤에 온 접속이 둘째 비밀번호 탐침으로 나간다(계정 잠금 쪽). 자리는 제 것만 지운다.
  G._resetAccountGateForTest(); let sent = 0;
  const pw = (i) => G.gateAccountLogin({ ...srv0, id: `p${i}`, name: `p${i}` }, async () => { sent += 1; await sleep(400); return { ok: false, authFailed: true }; }, opts);
  const slow = G.gateAccountLogin({ ...srv0, id: 'u0', name: 'u0' }, async (hooks) => { hooks?.unproven?.(); await sleep(200); return LM.markPwUnproven({ ok: true }); }, opts);
  await sleep(10); const first = pw(0);
  await sleep(250); const later = [1, 2, 3].map(pw);   // 묻지 않는 탐침은 끝났고 비밀번호 탐침은 아직 돈다
  await Promise.all([slow, first, ...later]);
  assert.equal(sent, 1, `거부된 비밀번호는 한 번만 나갔다 — ${sent}`);
});

test('PN-L2 실제 수집기(bmstor collectMany · 실제 SSH) — 같은 계정명 · 비밀번호의 묻지 않는 서버들이 하나씩 줄 서지 않는다', async () => {
  reset('none', { execMs: 200 });
  const list = Array.from({ length: 4 }, (_, i) => ({ id: `bm-l2-${i}`, host: '127.0.0.1', port: PORT, username: 'root', password: 'Same#Pw1', mounts: ['/'] }));
  const t0 = Date.now(); const out = await collectMany(list, { concurrency: 4 }); const ms = Date.now() - t0;
  assert.deepEqual(out.map((r) => [r.ok, LM.wasPwUnproven(r)]), list.map(() => [true, true]));
  assert.ok(box.peak >= 3, `동시 세션 ${box.peak}(수정 전 1 — 하나씩) · ${ms}ms`);
});

/* ══════════════════ PN-L8 — 키 로그인의 none 수락 ══════════════════ */

test('PN-L8 sshExec onKeySent — none 이 받아 들여진 키 로그인은 울리지 않는다 · 공개키를 확인하는 서버에서는 한 번 · 주지 않으면 예전 그대로', async () => {
  const login = async (o = {}) => { let told = 0; let ok = false; let err = null; box.methods.length = 0;
    try { await SX.withSsh({ host: '127.0.0.1', port: PORT, username: 'root', privateKey: CLIENT_KEY.pem, readyTimeout: 8000, ...o, ...(o.onKeySent === null ? { onKeySent: undefined } : { onKeySent: () => { told += 1; } }) }, async () => { ok = true; return {}; }); } catch (e) { err = e; }
    return { told, ok, err, methods: [...box.methods] }; };
  reset('none');
  let r = await login();
  assert.deepEqual([r.ok, r.told, r.methods], [true, 0, ['none']], '키를 내지 않은 채 로그인됐다(키 확인이 아니다)');
  reset('key');
  r = await login();
  assert.equal(r.ok, true, String(r.err?.message || '')); assert.equal(r.told, 1); assert.deepEqual(r.methods.filter((m) => m !== 'none').length > 0 && r.methods[0], 'none', '순서는 ssh2 기본과 같다(none → publickey)');
  r = await login({ onKeySent: null });
  assert.equal(r.ok, true, '주지 않은 호출부는 ssh2 기본 처리기 그대로');
  assert.equal(LM.pwUnprovenLogin({ privateKey: 'K', keySent: false }), true);
  assert.equal(LM.pwUnprovenLogin({ privateKey: 'K', keySent: true }), false);
  assert.equal(LM.pwUnprovenLogin({ privateKey: 'K' }), false, 'keySent 를 넘기지 않으면 예전처럼 키는 판정이다');
  assert.equal(LM.keyUnprovenLogin({ privateKey: 'K', keySent: false }), true);
});

test('PN-L8 loginOnce(키볼트 키 확인 · 연결 시험의 확인 길) — 키를 내지 않은 채 받아 준 로그인은 성공이 아니다(명령 0 · 키 문구) · 키를 확인한 서버는 예전대로', async () => {
  const s = { id: 'key-1', host: '127.0.0.1', port: PORT, vcenterId: '' };
  reset('none'); let execs = 0; box.out = () => { execs += 1; return 'ok\n'; };
  const r = await loginOnce(s, { candidate: { username: 'root', privateKey: CLIENT_KEY.pem } });
  assert.deepEqual([r.ok, r.kind, r.reason], [false, 'pw-unasked', KEY_UNASKED_REASON], `수정 전: ok — ${JSON.stringify(r).slice(0, 200)}`);
  assert.equal(execs, 0, '명령 0');
  assert.match(KEY_UNASKED_REASON, /키/); assert.equal(/[`0-9]/.test(KEY_UNASKED_REASON), false);
  reset('key'); box.out = () => 'ok\n';
  const k = await loginOnce(s, { candidate: { username: 'root', privateKey: CLIENT_KEY.pem } });
  assert.equal(k.ok, true, JSON.stringify(k).slice(0, 200));
  // 비밀번호 쪽은 그대로(문구도)
  reset('none');
  assert.equal((await loginOnce(s, { candidate: { username: 'root', password: 'Wrong#1' } })).reason, PW_UNASKED_REASON);
});

/* ══════════════════ C21 — 진단 스냅샷 ok 가드(리눅스 스냅샷 출력으로) ══════════════════ */

test('C21 진단 스냅샷 — 리눅스 스냅샷이 읽혀도(code ok) 묻지 않고 받아 준 로그인이면 정지 풀기 ok 가 아니다 · 비밀번호로 들어가면 ok', async () => {
  const seen = [];
  const deps = {
    db: async () => ({ snapshotStoreAvailable: async () => true, snapshotCountSince: async () => 0, snapshotPrune: async () => {}, snapshotInsert: async () => ({ ok: true }) }),
    authOutcome: async (_tg, o) => { seen.push(o); }, authStop: async () => null, idrac: () => null,
  };
  const target = { key: 'snap19-1', vcenterId: 'VCS', osHost: { host: '127.0.0.1', port: PORT, username: 'root', password: 'Wrong#1' } };
  reset('none', { out: () => SNAP });
  const a = await runSnapshotLocal({ target, reason: '시험 사유', by: 'alice', settings: {} }, deps);
  assert.equal(a?.error ?? a?.result?.error ?? '', '', '리눅스 스냅샷으로 읽혔다(가드가 실제로 걸리는 조건)');
  assert.deepEqual([seen[0]?.ok, seen[0]?.loggedIn], [false, false], `수정 전 판(가드 없음)이면 ok true — ${JSON.stringify(seen[0])}`);
  reset('pw', { out: () => SNAP }); seen.length = 0;
  await runSnapshotLocal({ target: { ...target, key: 'snap19-2', osHost: { ...target.osHost, password: 'Real#1' } }, reason: '시험 사유', by: 'alice', settings: {} }, deps);
  assert.deepEqual([seen[0]?.ok, seen[0]?.loggedIn], [true, true], '대조 — 비밀번호로 들어가 읽으면 ok');
});

/* ══════════════════ PN-L4 — 집중 모니터링 세션 ══════════════════ */

test('PN-L4 집중 모니터링 — 묻지 않고 받아 준 로그인으로 서버별 인증 정지를 풀지 않는다(recordOsAuth ok 거짓) · 비밀번호로 들어가면 ok', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const F = await import('../src/bmusage/focus/run.js');
  const HOUR = 3_600_000; let clock = Math.floor(Date.now() / HOUR) * HOUR - 30 * 60_000;
  const timers = []; const osAuth = []; let osSeq = [];
  const deps = {
    now: () => clock, loadRules: async () => ({ focus: { intervalS: 60, durationMin: 2, corpMax: 2 } }), loadSettings: async () => ({ perf: {}, store: { peakWindowS: 10, deviceMax: 32 } }),
    collectOs: async () => osSeq.shift() || { ok: true }, idracJob: async () => ({ ok: true, cpuPct: 40 }), prevFor: async () => null,
    osAuthStop: async () => null, idracAuthStop: async () => null, refreshOsHost: async (o) => o,
    recordOsAuth: async (_t, o) => { osAuth.push(o); }, recordIdracAuth: async () => {},
    buildUsage: async () => ({ row: { cpu_pct: 70 }, next: { at: clock } }), buildEntry: async () => ({ verdict: 'unknown', perResource: {} }),
    hwReader: async () => () => ({}), rawBefore: async () => ({ rows: [] }),
    setTimer: (fn, ms) => { const h = { fn, at: clock + Math.max(0, ms) }; timers.push(h); timers.sort((a, b) => a.at - b.at); return h; },
    clearTimer: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); },
  };
  F._resetFocusForTest(); F._setFocusDepsForTest(deps);
  t.after(() => { F._setFocusDepsForTest(null); F._resetFocusForTest(); });
  osSeq = [LM.markPwUnproven({ ok: true }), { ok: true }];
  const r = await F.startFocusLocal({ target: { key: 'FO19', name: 'fo19', vcenterId: 'vcA', paths: ['os'], osHost: { host: '127.0.0.1', port: 9, username: 'mon', password: 'pw' } }, reason: '묻지 않는 서버 확인', by: 'op' });
  assert.equal(r.code, 'ok', JSON.stringify(r));
  const step = async () => { const x = timers.shift(); clock = Math.max(clock, x.at); await x.fn(); await new Promise((q) => setImmediate(q)); };
  await step(); await step();
  assert.deepEqual(osAuth.slice(0, 2).map((o) => o.ok), [false, true], `첫 분(묻지 않음)은 ok 거짓 — 수정 전 true(서버별 정지를 풀었다) · ${JSON.stringify(osAuth)}`);
});

/* ══════════════════ C18 · C19 — 베어메탈 사용률 폴러(실제 pollBmUsageOnce · 수집기만 바꿈) ══════════════════ */

test('C18 · C19 · PN-L5 베어메탈 사용률 폴러 — 묻지 않고 받아 준 수집은 서버별 정지를 풀지 않고(정지 목록에 그 까닭 표지) · 사용 기록도 통함이 아니다 · 비밀번호로 들어가면 예전대로', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const poller = await import('../src/bmusage/poller.js'); const OSm = await import('../src/bmusage/collectors/osSsh.js'); const U = await import('../src/sshaccess/usage.js');
  (await import('../src/bmusage/settings.js'))._resetForTest();
  poller._setFleetForTest(async () => ({ bareMetal: [{ serverId: 'r-u1', name: 'bm-u1', serviceTag: 'UTAG1', vcenterId: 'vcU' }], virtualizationHosts: [] }));
  const stdout = ['##STAT', 'cpu  10 0 10 1000 0 0 0 0 0 0', '##MEM', 'MemTotal: 1000000 kB', 'MemAvailable: 500000 kB', '##END'].join('\n');
  const good = () => ({ ...OSm.shapeLinux(stdout, []), ok: true, peak: { windowS: 0 }, stderr: '' });
  let next = () => ({ ok: false, error: 'All configured authentication methods failed' }); let calls = 0;
  poller._setOsCollectorForTest(async () => { calls += 1; return next(); });
  t.after(() => { poller._setOsCollectorForTest(null); poller._setFleetForTest(null); poller._resetForTest(); });
  const stops = async () => poller.authStopsFor((await poller.currentTargets()).targets || []).filter((x) => x.path === 'os');
  const use = () => U.keyUsageView({ fingerprint: U.ownUseFingerprint('o-u1') }).rows[0] || null;
  const r1 = await poller.pollBmUsageOnce({ trigger: 'manual' }); assert.equal(r1.ok, true, JSON.stringify(r1).slice(0, 300));
  assert.equal((await stops()).length, 1, `시험 준비: 거부로 서버별 정지 — ${calls}`);
  next = () => LM.markPwUnproven(good());
  await poller.pollBmUsageOnce({ trigger: 'manual' });
  const s2 = await stops();
  assert.equal(s2.length, 1, 'C19: 정지가 그대로다(가드를 빼면 묻지 않고 받아 준 로그인이 풀었다)');
  assert.equal(s2[0].pwUnproven, true, 'PN-L5: 정지 목록이 그 까닭을 싣는다');
  assert.deepEqual([use()?.lastOk, use()?.lastCode], [false, 'pw-unasked'], `C18: 사용 기록 — 가드를 빼면 ok · ${JSON.stringify(use())}`);
  const n0 = calls; await poller.pollBmUsageOnce({ trigger: 'auto' }); assert.equal(calls, n0, '주기 수집은 정지라 붙지 않는다');
  next = good;
  await poller.pollBmUsageOnce({ trigger: 'manual' });
  assert.equal((await stops()).length, 0, '대조 — 비밀번호로 들어가면 예전대로 풀린다');
  assert.deepEqual([use()?.lastOk, use()?.lastCode], [true, 'ok']);
});

/* ══════════════════ GPU 물리 서버(phys|) — 병합 1312 남긴 것 1(같은 부류) ══════════════════ */

test('GPU 물리 서버 폴러 — 묻지 않고 받아 준 로그인으로 서버별 인증 정지를 풀지 않는다(값은 싣는다) · 비밀번호로 들어가면 예전대로', { skip: !LAN_IP }, async () => {
  const GR = await import('../src/gpu/physicalRegistry.js'); const GP = await import('../src/gpu/physicalPoller.js'); const { getPhysicalGpu } = await import('../src/gpu/physicalStore.js'); const { gpuAuthGuard } = await import('../src/gpu/sshCollect.js');
  const sv = { id: 'g-nopw19', name: 'g-nopw19', host: LAN_IP, port: LAN_PORT, username: 'root', password: 'Real#1', enabled: true };
  const add = GR.addPhysical(sv); assert.ok(add?.ok !== false, JSON.stringify(add));
  const dev = { id: `phys|${sv.id}`, username: sv.username, password: sv.password, host: sv.host, port: sv.port };
  gpuAuthGuard.markAuthStopped(dev.id, dev, 'All configured authentication methods failed');
  assert.ok(gpuAuthGuard.peekAuthStop(dev), '시험 준비: 정지');
  reset('none', { out: (cmd) => (/nvidia-smi|query-gpu/.test(cmd) ? '35, 10, 1024, 16384, Disabled, 40\n' : '') });
  await GP.pollPhysicalOnce({ manual: true });
  assert.equal(getPhysicalGpu(sv.id)?.count ?? getPhysicalGpu(sv.id)?.gpus?.length, 1, `값은 싣는다 — ${JSON.stringify(getPhysicalGpu(sv.id))}`);
  assert.ok(gpuAuthGuard.peekAuthStop(dev), '정지 그대로(수정 전: 묻지 않고 받아 준 로그인으로 풀었다)');
  reset('pw', { out: (cmd) => (/nvidia-smi|query-gpu/.test(cmd) ? '35, 10, 1024, 16384, Disabled, 40\n' : '') });
  await GP.pollPhysicalOnce({ manual: true });
  assert.equal(gpuAuthGuard.peekAuthStop(dev), null, '대조 — 비밀번호로 들어가면 푼다');
  GR.removePhysical?.(sv.id);
});

/* ══════════════════ 배선 · 수집기의 묻지 않음 알림 · 키 로그인 표지 ══════════════════ */

test('PN-L2 배선 — 탐침을 지나는 네 호출부가 묻지 않고 받아 준 로그인을 문에 알린다(일괄 문 · 계정 탐침 둘 다) · 사용률 수집기는 그 순간 부른다', async () => {
  const src = (f) => fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src', f), 'utf8');
  assert.match(src('bmstor/poller.js'), /onUnproven: \(\) => \{ gateUnproven\?\.\(\); ah\?\.unproven\?\.\(\); \}/);
  assert.match(src('bmusage/poller.js'), /onUnproven: \(\) => \{ gateHooks\?\.unproven\?\.\(\); ah\?\.unproven\?\.\(\); \}/);
  assert.match(src('bmusage/focus/run.js'), /onUnproven: \(\) => \{ ah\?\.unproven\?\.\(\); \}/);
  assert.match(src('sshaccess/readServer.js'), /if \(unproven\) try \{ hooks\?\.unproven\?\.\(\); \}/);
  const { collectOsUsage } = await import('../src/bmusage/collectors/osSsh.js');
  const osHost = { host: '127.0.0.1', port: PORT, username: 'root', password: 'Real#1', mounts: ['/'] };
  for (const [mode, want] of [['none', [1, 0]], ['pw', [0, 1]]]) {
    reset(mode); let un = 0; let lg = 0;
    await collectOsUsage(osHost, { onUnproven: () => { un += 1; }, onLoggedIn: () => { lg += 1; } });
    assert.deepEqual([un, lg], want, mode);
  }
});

test('PN-L8 수집기 — 키를 내지 않은 채 받아 준 키 로그인에도 표지(키 사용 기록 · 문의 통함 근거가 아니다) · 키를 확인한 서버는 표지 없음', async () => {
  const { collectServer } = await import('../src/bmstor/collect.js'); const { collectOsUsage } = await import('../src/bmusage/collectors/osSsh.js');
  const server = { id: 'bm-k1', host: '127.0.0.1', port: PORT, username: 'root', privateKey: CLIENT_KEY.pem, mounts: ['/'] };
  reset('none');
  assert.deepEqual([(await collectServer(server)).ok, LM.wasPwUnproven(await collectServer(server))], [true, true]);
  assert.equal(LM.wasPwUnproven(await collectOsUsage({ ...server })), true);
  reset('key');
  const k = await collectServer(server); assert.deepEqual([k.ok, LM.wasPwUnproven(k)], [true, false], JSON.stringify(k).slice(0, 200));
  assert.equal(LM.wasPwUnproven(await collectOsUsage({ ...server })), false);
});

test('결정 ③ GPU 게스트 SSH 수집 — 비밀번호 뒤 코드를 물어 끝낸 로그인은 다른 IP 로 넘어가지 않고 계정 거부로 끝낸다(20회차 R20-H1 — 예전 꼴: 폴러가 멈춘다) · 비밀번호는 한 번', { skip: !LAN_IP }, async () => {
  const { collectVmGpuSsh } = await import('../src/gpu/sshCollect.js');
  reset('ki2');
  let err = null;
  try { await collectVmGpuSsh({ name: 'vm-ki2', ipAddresses: [LAN_IP], ipAddress: LAN_IP }, { username: 'root', password: 'Real#1' }, { timeoutMs: 8000, port: LAN_PORT }); } catch (e) { err = e; }
  assert.equal(err?.sshSecondFactor, true, `수정 전 판은 IP 를 다 돈 뒤의 일반 실패 — ${err?.message}`);
  assert.equal(err?.authFailed, true, '계정 거부(예전 꼴 — 폴러가 그 VM 의 SSH 를 멈춘다 · 19회차 판은 undefined 라 폴마다 다시 보냈다)');
  assert.match(String(err?.message), /2단계 인증은 지원하지 않습니다/, '21회차 R21-L6: 고정 글(계정/비번)로 지우지 않는다');
  assert.deepEqual(box.kiAnswers, ['<비밀번호>'], '코드 자리에 비밀번호를 보내지 않았다');
});

test('PN-L8 진단 스냅샷(키) — 키를 내지 않은 채 받아 준 로그인은 정지 풀기 ok 가 아니다 · 키를 확인한 서버는 ok', async () => {
  const seen = [];
  const deps = { db: async () => ({ snapshotStoreAvailable: async () => true, snapshotCountSince: async () => 0, snapshotPrune: async () => {}, snapshotInsert: async () => ({ ok: true }) }), authOutcome: async (_tg, o) => { seen.push(o); }, authStop: async () => null, idrac: () => null };
  const target = { key: 'snap19-k1', vcenterId: 'VCS', osHost: { host: '127.0.0.1', port: PORT, username: 'root', privateKey: CLIENT_KEY.pem } };
  reset('none', { out: () => SNAP });
  await runSnapshotLocal({ target, reason: '시험 사유', by: 'alice', settings: {} }, deps);
  assert.deepEqual([seen[0]?.ok, seen[0]?.loggedIn], [false, false], JSON.stringify(seen[0]));
  reset('key', { out: () => SNAP }); seen.length = 0;
  await runSnapshotLocal({ target: { ...target, key: 'snap19-k2' }, reason: '시험 사유', by: 'alice', settings: {} }, deps);
  assert.deepEqual([seen[0]?.ok, seen[0]?.loggedIn], [true, true], JSON.stringify(seen[0]));
});

test('20회차 R20-H1(사용자 결정 \'이번엔 예전 꼴\') — 비밀번호 뒤 코드를 묻는 서버: 한 번 로그인 · 스토리지 · 사용률 수집이 계정 거부(인증 실패 꼴)로 본다 — 주기 수집이 멈추고 다시 보내지 않는다 · 코드 자리에는 보내지 않는다', async () => {
  const { collectServer } = await import('../src/bmstor/collect.js'); const { collectOsUsage } = await import('../src/bmusage/collectors/osSsh.js');
  const { isSshAuthError } = await import('../src/proxy/sshExec.js');
  const s = { id: 'h1-srv', host: '127.0.0.1', port: PORT };
  reset('ki2');
  const r = await loginOnce(s, { candidate: { username: 'root', password: 'Real#1' } });
  assert.equal(r.kind, 'auth-rejected', `수정 전(19회차 판): connect · passwordSent — ${JSON.stringify(r).slice(0, 200)}`);
  assert.deepEqual(box.kiAnswers, ['<비밀번호>'], '코드 자리에 비밀번호를 보내지 않았다(결정 ③ 그대로)');
  reset('ki2');
  const b = await collectServer({ id: 'bm-h1', host: '127.0.0.1', port: PORT, username: 'root', password: 'Real#1', mounts: ['/'] });
  assert.deepEqual([b.ok, b.authFailed], [false, true], `스토리지 수집 — 폴러가 서버별 정지를 건다(19회차 판: authFailed 없음 · 주기마다 1) — ${JSON.stringify(b).slice(0, 200)}`);
  reset('ki2');
  const u = await collectOsUsage({ host: '127.0.0.1', port: PORT, username: 'root', password: 'Real#1', mounts: ['/'] });
  assert.equal(u.ok, false);
  assert.equal(isSshAuthError({ message: String(u.error || '') }), true, `사용률 폴러는 글로 가른다(osLoginRejected) — ${u.error}`);
});

test('21회차 R21-M1 — 결정의 범위는 둘째 대화다: 첫 대화 코드(비밀번호를 보내지 않음) · 부분 성공(비밀번호는 맞음)은 한 번 로그인이 거부로 세지 않는다(19회차 그대로) · 둘째 대화만 거부', async () => {
  const s = { id: 'm1-srv', host: '127.0.0.1', port: PORT };
  reset('kiboth');
  let r = await loginOnce(s, { candidate: { username: 'root', password: 'Real#1' } });
  assert.notEqual(r.kind, 'auth-rejected', `20회차 첫 판: auth-rejected — 보내지 않은 서버 하나가 공통 계정 전체를 멈췄다 · ${JSON.stringify(r).slice(0, 200)}`);
  assert.equal(r.passwordSent, undefined, '비밀번호를 보내지 않았다');
  assert.deepEqual(box.kiAnswers, [], '두 자리 모두 답하지 않았다');
  reset('partial');
  r = await loginOnce(s, { candidate: { username: 'root', password: 'Real#1' } });
  assert.notEqual(r.kind, 'auth-rejected', `20회차 첫 판: auth-rejected(수정 전은 connect · passwordSent) · ${JSON.stringify(r).slice(0, 200)}`);
  assert.equal(r.passwordSent, true);
  assert.deepEqual(box.kiAnswers, [], '코드 자리에 비밀번호를 보내지 않았다');
  reset('ki2');
  r = await loginOnce(s, { candidate: { username: 'root', password: 'Real#1' } });
  assert.equal(r.kind, 'auth-rejected');
  assert.match(r.reason, /2단계 인증은 지원하지 않습니다/, '21회차 R21-L6: 거부 글에 까닭이 실린다');
});

test('22회차 R22-L4(시험 공백 Z08 · Z15) — 연결 시험의 거부 글에 2단계 까닭이 실린다 · acct-held 사유 글에는 가운뎃점이 없다', async () => {
  const { testSavedOs } = await import('../src/bmusage/onboard/connTest.js');
  reset('ki2');
  const r = await testSavedOs({ id: 'o-z08', name: 'bm-z08', host: '127.0.0.1', port: PORT, username: 'root', password: 'Real#1', mounts: [] }, { by: 'own' });
  assert.equal(r.ok, false);
  assert.match(String(r.reason), /2단계 인증은 지원하지 않습니다/, `21회차 R21-L6 — 고정 글만 말하면 맞는 계정을 고치러 간다 · ${JSON.stringify(r).slice(0, 300)}`);
  const C = await import('../src/pwrotate/classify.js');
  assert.equal(C.REASONS['acct-held'].includes(' · '), false, '재검증 메모가 이 글로 떨어질 때 조각이 남지 않게(21회차 R21-L1)');
});

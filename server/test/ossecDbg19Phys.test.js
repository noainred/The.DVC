import './_isolateConfig.js';
/**
 * OS 보안 점검 — 디버깅 19회차 C 묶음 덧붙임: GPU 물리 서버의 인증 정지(phys|)가 비밀번호 확인 없이 풀리던 두 길.
 *   ① 주기 · 지금 수집(`gpu/physicalPoller.js pollPhysicalOnce`) — 수집이 통하면 비밀번호를 실제로 보냈는지 보지 않고 정지를 풀었다.
 *   ② 접속 시험(`POST /admin/gpu-physical/test`) — 저장 계정으로 읽기가 되면 정지를 풀고 '수집 OK' 로 답했다.
 * 서버가 비밀번호를 묻지 않고 받아 준 로그인(none 수락 · 질문 없는 keyboard-interactive — 한 번만 모드의 onPasswordSent 가 울리지 않음)은 그 비밀번호가 맞다는 근거가 아니다
 * (pwrotate · sshaccess · GPU 게스트 수집과 같은 판정 — 코어 `sshaccess/loginMark.js pwUnprovenLogin` · 글 `sshaccess/loginOnce.js PW_UNASKED_REASON`).
 *   · 수집은 읽은 값을 그대로 싣되 정지는 풀지 않는다 · 접속 시험은 '연결 성공' 이 아니라 '서버가 비밀번호를 묻지 않고 받아 줌 — 비밀번호를 확인하지 못함'(정지도 풀지 않음).
 *   · 대조: 비밀번호를 보내 받아들여진 로그인은 예전 그대로 정지를 푼다.
 * 실제 ssh2 서버(이 기계의 루프백이 아닌 IPv4 — 수집 경로는 루프백을 받지 않는다 · 없으면 건너뜀)와 실제 sshExec 로 본다. 서버 키는 `_sshKeyFixtures.js`.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

delete process.env.DATA_SOURCE;
process.env.SSH_HOSTKEY_POLICY = 'observe';
process.env.AUTH_ENABLED = 'false';   // 접속 시험 라우트(adminOnly · fleetOnly 통과 — rebut105b 와 같다)

const { Server } = (await import('ssh2')).default;
const { ed25519Key } = await import('./_sshKeyFixtures.js');
const SC = await import('../src/gpu/sshCollect.js');
const PREG = await import('../src/gpu/physicalRegistry.js');
const PSTORE = await import('../src/gpu/physicalStore.js');
const PP = await import('../src/gpu/physicalPoller.js');
const GSET = await import('../src/gpu/settings.js');
const { PW_UNASKED_REASON } = await import('../src/sshaccess/loginOnce.js');

const LOCAL_IP = (() => { for (const v of Object.values(os.networkInterfaces())) for (const a of v || []) if (a && a.family === 'IPv4' && !a.internal && SC.usableIp(a.address)) return a.address; return null; })();
const NO_IP = LOCAL_IP ? false : '이 기계에 루프백이 아닌 IPv4 가 없어 건너뜀(물리 서버 수집은 루프백을 받지 않는다)';

/* ── 가짜 sshd — mode 'none'(무엇이든 받아 줌) · 'ki-empty'(질문 없는 k-i) · 'pw'(password 만 · 값 대조). 받은 비밀번호 수를 센다 ── */
const box = { mode: 'pw', pw: 'Real#1', pwHits: 0 }; const conns = new Set();
const NV = '37, 10, 1000, 81920, Disabled, 45\n';
const srv = new Server({ hostKeys: [ed25519Key().pem] }, (c) => {
  conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', (x) => {
    if (box.mode === 'none') return x.accept();
    if (box.mode === 'ki-empty') return x.method === 'keyboard-interactive' ? x.prompt([], () => x.accept()) : x.reject(['keyboard-interactive']);
    if (x.method !== 'password') return x.reject(['password']);
    box.pwHits += 1;
    return x.password === box.pw ? x.accept() : x.reject(['password']);
  });
  c.on('ready', () => c.on('session', (acc) => { const s = acc(); s.on('exec', (ok) => { const st = ok(); st.write(NV); st.exit(0); st.end(); }); }));
});
if (LOCAL_IP) await new Promise((r) => { srv.listen(0, LOCAL_IP, r); });
after(async () => { for (const c of conns) { try { c.end(); } catch { /* */ } } if (LOCAL_IP) await new Promise((r) => { srv.close(r); }); });
const PORT = LOCAL_IP ? srv.address().port : 0;

GSET.saveGpuGuestSettings({ timeoutMs: 3_000 });
const SV = { id: 'pg19', name: 'gpu-bm-19', host: LOCAL_IP || '192.0.2.250', port: PORT, username: 'gpuops', password: 'Real#1', gpuModels: ['NVIDIA A100'], enabled: true };
const authDev = () => ({ id: `phys|${SV.id}`, username: SV.username, password: SV.password, host: SV.host, port: SV.port });
const stopNow = () => { const g = SC.gpuAuthGuard; g.markAuthStopped(authDev().id, authDev(), 'SSH 인증 실패(계정/비번 또는 비밀번호 로그인 비활성)'); assert.ok(g.authStopFor(authDev()), '시험 준비: 정지'); };
const stopped = () => !!SC.gpuAuthGuard.authStopFor(authDev());
const row = () => PSTORE.getPhysicalGpu(SV.id);
if (LOCAL_IP) assert.equal(PREG.addPhysical(SV).ok, true);

test('① 지금 수집 — 서버가 비밀번호를 묻지 않고 받아 준 로그인(none · 질문 없는 k-i)은 읽은 값을 싣되 인증 정지를 풀지 않는다 · 비밀번호로 통하면 푼다(대조)', { skip: NO_IP }, async () => {
  for (const mode of ['none', 'ki-empty']) {
    stopNow(); box.mode = mode; box.pwHits = 0;
    await PP.pollPhysicalOnce({ manual: true });
    console.log(`§19P-1 ${mode} — 수집 ${row()?.utilPct ?? null}% · 비밀번호 ${box.pwHits} · 정지 ${stopped()}(수정 전: 정지가 풀림)`);
    assert.equal(row()?.utilPct, 37, '읽은 값은 싣는다(사실)');
    assert.equal(box.pwHits, 0, '비밀번호는 가지 않았다');
    assert.equal(stopped(), true, '정지를 풀지 않는다 — 그 비밀번호가 맞다는 근거가 없다');
  }
  // 대조: 비밀번호를 보내 받아들여짐 → 푼다
  box.mode = 'pw'; box.pwHits = 0;
  await PP.pollPhysicalOnce({ manual: true });
  assert.equal(box.pwHits, 1); assert.equal(row()?.utilPct, 37); assert.equal(stopped(), false, '비밀번호로 통함 — 정지를 푼다(예전 그대로)');
});

test('② 접속 시험 — 묻지 않고 받아 준 로그인은 연결 성공이 아니다(글은 PW_UNASKED_REASON · 정지를 풀지 않음 · 저장 비밀번호 · 입력 비밀번호 둘 다) · 비밀번호로 통하면 수집 OK · 정지 풂', { skip: NO_IP }, async () => {
  const express = (await import('express')).default;
  const { registerGpuGuest } = await import('../src/routes/admin/gpuGuest.js');
  const app = express(); app.use(express.json());
  const rt = express.Router(); registerGpuGuest(rt); app.use('/api/admin', rt);
  const web = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const post = async (body) => (await fetch(`http://127.0.0.1:${web.address().port}/api/admin/gpu-physical/test`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  try {
    for (const mode of ['none', 'ki-empty']) {
      stopNow(); box.mode = mode; box.pwHits = 0;
      const saved = await post({ id: SV.id });
      console.log(`§19P-2 ${mode} 저장 계정 — ${JSON.stringify({ ok: saved.ok, code: saved.code, login: saved.login, read: saved.read, cleared: !!saved.authStopCleared })} · 정지 ${stopped()}(수정 전: read true · authStopCleared true)`);
      assert.deepEqual([saved.ok, saved.code, saved.login, saved.read, saved.authStopCleared, saved.error], [false, 'pw-unasked', false, false, undefined, PW_UNASKED_REASON]);
      assert.equal(stopped(), true);
      assert.equal(saved.sample, undefined, '읽은 표본을 \'수집 OK\' 로 싣지 않는다');
      assert.ok(Array.isArray(saved.trace) && saved.trace.some((x) => /비밀번호를 받기 전에 로그인을 받아 줌/.test(String(x?.msg ?? x))), '시험 기록(trace)은 사실을 그대로 보인다');
      assert.equal(JSON.stringify(saved).includes(SV.password), false, '응답에 비밀번호 없음');
      const typed = await post({ host: SV.host, port: SV.port, username: SV.username, password: 'Typed#2' });
      assert.deepEqual([typed.ok, typed.code, typed.read], [false, 'pw-unasked', false], '입력한 비밀번호도 확인하지 못했다');
      assert.equal(box.pwHits, 0);
    }
    // 대조: 비밀번호로 통함 — 수집 OK · 저장 계정이면 정지를 푼다
    stopNow(); box.mode = 'pw'; box.pwHits = 0;
    const ok = await post({ id: SV.id });
    assert.deepEqual([ok.ok, ok.read, ok.authStopCleared, ok.code], [true, true, true, undefined]);
    assert.equal(stopped(), false);
    const bad = await post({ host: SV.host, port: SV.port, username: SV.username, password: 'Wrong#3' });
    assert.deepEqual([bad.ok, bad.read, bad.code], [true, false, undefined], '비밀번호 거부는 예전 그대로(시험 결과 · 로그인 실패)');
    // 닿지 못함(비밀번호를 보내지 않았지만 로그인도 안 됨)은 '묻지 않고 받아 줌' 이 아니다 — 예전 그대로
    const net = await import('node:net');
    const closed = await new Promise((r) => { const x = net.createServer(); x.listen(0, LOCAL_IP, () => { const p = x.address().port; x.close(() => r(p)); }); });
    const down = await post({ host: SV.host, port: closed, username: SV.username, password: 'Any#4' });
    assert.deepEqual([down.ok, down.login, down.read, down.code], [true, false, false, undefined], JSON.stringify(down).slice(0, 200));
  } finally { web.close(); }
});

test('모양 — 두 길 모두 판정 코어(pwUnprovenLogin)를 거쳐서만 phys| 정지를 풀고 · 접속 시험의 글은 PW_UNASKED_REASON 을 가져다 쓴다(복제하지 않음)', () => {
  const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src');
  const pp = stripComments(fs.readFileSync(path.join(SRC, 'gpu/physicalPoller.js'), 'utf8'));
  assert.match(pp, /import \{ pwUnprovenLogin \} from '\.\.\/sshaccess\/loginMark\.js';/);
  const at = pp.indexOf('gpuAuthGuard.clearAuthStop(authDev.id');
  assert.ok(at > 0 && /pwUnprovenLogin\(\{[^}]*sent: r\?\.sshPwSent === true/.test(pp.slice(Math.max(0, at - 220), at)), '수집의 정지 풀기 앞에 판정');
  const rt = stripComments(fs.readFileSync(path.join(SRC, 'routes/admin/gpuGuest.js'), 'utf8'));
  assert.match(rt, /import \{ PW_UNASKED_REASON \} from '\.\.\/\.\.\/sshaccess\/loginOnce\.js';/);
  assert.match(rt, /import \{ pwUnprovenLogin \} from '\.\.\/\.\.\/sshaccess\/loginMark\.js';/);
  const t0 = rt.indexOf("adminRouter.post('/gpu-physical/test'"); const t1 = rt.indexOf('\n});', t0);
  const body = rt.slice(t0, t1);
  assert.ok(body.indexOf('pwUnprovenLogin(') > 0 && body.indexOf('pwUnprovenLogin(') < body.indexOf("clearAuthStop(`phys|"), '접속 시험의 정지 풀기 앞에 판정');
  assert.equal(/서버가 비밀번호를 묻지 않고 로그인을 받아 줬습니다/.test(rt), false, '글을 복제하지 않는다');
});

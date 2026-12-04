/**
 * v3.78 OS 보안 점검 — 보안 서비스 프로세스 감독(ossec/supervisor.js).
 *
 * 고정하는 것:
 *  ① 자식 환경은 고른 이름만 — portal.env 의 비밀(AUTH_SECRET · 토큰 · 계정)이 자식에 실리지 않는다.
 *  ② 길(mode.js 하나 — 2026-12-04 '격리 단위 하나') — systemd(+절대 OSSEC_DIR)면 띄우지 않는다 · 데모(mock)만 자식 ·
 *     그 밖(자동 업그레이드만 받은 서버 · Windows · 반쪽 단위)은 설치 필요 — 띄우지도 연결하지도 않는다.
 *  ②-2 데이터 원천이 실행 중 mock → live 로 바뀌면 자식을 끝내고 다시 띄우지 않는다 · 클라이언트는 그 호출부터 연결하지 않는다.
 *  ③ 자식이 끝나면 다시 띄운다(2초부터 두 배 · 상한 · 오래 돌았으면 처음부터) · 끝 코드 3 이면 남의 것을 쓰고 살아 있는지만 본다.
 *  ④ 포탈이 끝날 때 — SIGTERM · 다시 띄우지 않음 · 시한을 넘기면 SIGKILL.
 *  ⑤ 실제 자식 프로세스 — 띄우면 그 pid 가 답하고, 끝내면 끝난다.
 *  ⑥ 포탈 기동 · 종료 경로가 부른다(소스).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUP = await import('../src/ossec/supervisor.js');
const CLI = await import('../src/ossec/client.js');
const { config } = await import('../src/config.js');

const MODE = await import('../src/ossec/mode.js');
function harness({ env = {}, health = async () => ({ ok: true }), watchdog = 0, mock = true, reconcile = 0 } = {}) {
  const box = { mock };
  let clock = 1_000_000;
  const timers = [];
  const spawned = [];
  const logs = [];
  const mk = () => { const c = new EventEmitter(); c.pid = 4000 + spawned.length; c.killed = []; c.kill = (sig) => { c.killed.push(sig); return true; }; return c; };
  SUP._setSupervisorDepsForTest({
    env, health,
    now: () => clock,
    spawn: (exe, args, opts) => { const c = mk(); spawned.push({ exe, args, opts, c }); return c; },
    setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false, unref() {} }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.cleared = true; },
    log: { log: (m) => logs.push(m), warn: (m) => logs.push(m) },
    execPath: '/x/node',
    watchdogMs: watchdog,
    reconcileMs: reconcile,
    mode: () => MODE.ossecMode({ env, mock: box.mock, platform: 'linux' }),
  });
  const pending = () => timers.filter((t) => !t.cleared && !t.fired);
  const fire = async () => { const t = pending().at(-1); t.fired = true; await t.fn(); };
  return { spawned, timers, logs, pending, fire, box, advance: (ms) => { clock += ms; } };
}

test('① 자식 환경 — 고른 이름만, 비밀 없음', () => {
  const env = { PATH: '/usr/bin', TZ: 'Asia/Seoul', AUTH_SECRET: 's3cret', CENTRAL_TOKEN: 'tok', VCENTER_PASSWORD: 'pw', SMTP_PASS: 'x', NODE_OPTIONS: '--require /evil.js', SystemRoot: 'C:\\Windows' };
  const e = SUP.childEnv(env, '/etc/vmware-portal', 4242);
  assert.deepEqual(Object.keys(e).sort(), ['CONFIG_DIR', 'NODE_ENV', 'OSSEC_PARENT_PID', 'PATH', 'SystemRoot', 'TZ']);
  assert.equal(e.OSSEC_PARENT_PID, '4242', '자식이 부모가 살아 있는지 본다(반증 7)');
  assert.equal(e.CONFIG_DIR, '/etc/vmware-portal');
  for (const v of Object.values(e)) assert.ok(!/s3cret|tok|pw|evil/.test(v), v);
});

test('② 길 — systemd 면 띄우지 않고, 데모(mock)만 자식, 그 밖은 설치 필요(띄우지 않음)', () => {
  const M = (env, mock = false, platform = 'linux') => MODE.ossecMode({ env, mock, platform });
  assert.deepEqual(M({ OSSEC_SERVICE: 'systemd', OSSEC_DIR: '/var/lib/vmware-portal-sec' }), { mode: 'systemd', reason: '' });
  assert.deepEqual(M({ OSSEC_SERVICE: 'systemd' }), { mode: 'not-installed', reason: 'unit-env' }, '반쪽 단위(폴더 없음)는 설치 필요');
  assert.deepEqual(M({ OSSEC_SERVICE: 'systemd', OSSEC_DIR: 'rel/dir' }), { mode: 'not-installed', reason: 'unit-env' }, '상대 경로는 받지 않는다');
  assert.deepEqual(M({ OSSEC_SERVICE: 'systemd', OSSEC_DIR: 'C:\\x' }, false, 'win32'), { mode: 'not-installed', reason: 'windows' }, 'Windows 는 단위 줄이 있어도 Windows 사유(반증 3-10)');
  assert.deepEqual(M({ OSSEC_SERVICE: 'OFF' }, true), { mode: 'off', reason: 'off' });
  assert.deepEqual(M({}), { mode: 'not-installed', reason: 'no-unit' }, '자동 업그레이드만 받은 Linux 서버 — 자식으로 띄우지 않는다');
  assert.deepEqual(M({}, false, 'win32'), { mode: 'not-installed', reason: 'windows' });
  assert.deepEqual(M({ OSSEC_SERVICE: 'child' }), { mode: 'not-installed', reason: 'no-unit' }, '환경변수로 운영에 자식 길을 열 수 없다');
  assert.deepEqual(M({}, true), { mode: 'child', reason: 'demo' }, '데모(mock)만 자식');
  assert.deepEqual(M({ OSSEC_SERVICE: 'systemd', OSSEC_DIR: '/var/lib/vmware-portal-sec' }, true), { mode: 'child', reason: 'demo' }, '데모면 단위가 있어도 데모 자식 — 운영 보안 DB 에 데모 결과를 쓰지 않는다(반증 3-1 · 5축 D1)');
  assert.deepEqual(M({}, true, 'win32'), { mode: 'child', reason: 'demo' }, '데모는 Windows 에서도 자식');
  assert.deepEqual(M({ OSSEC_SERVICE: 'off' }, true), { mode: 'off', reason: 'off' }, '꺼짐은 데모보다 먼저');
  assert.equal(MODE.ossecDirFor({ mode: 'systemd' }, '/etc/vmware-portal', { OSSEC_DIR: '/var/lib/vmware-portal-sec' }), '/var/lib/vmware-portal-sec');
  assert.equal(MODE.ossecDirFor({ mode: 'child' }, '/etc/vmware-portal', { OSSEC_DIR: '/var/lib/vmware-portal-sec' }), path.join('/etc/vmware-portal', 'ossec'), '자식은 OSSEC_DIR 을 받지 않는다 — 포탈도 같은 폴더');
  assert.equal(MODE.ossecDirFor({ mode: 'not-installed' }, '/etc/vmware-portal', {}), null);
  let h = harness({ env: { OSSEC_SERVICE: 'systemd', OSSEC_DIR: '/var/lib/vmware-portal-sec' }, mock: false });
  assert.equal(SUP.startOssecService().mode, 'systemd'); assert.equal(h.spawned.length, 0);
  assert.ok(h.logs.some((m) => /\/var\/lib\/vmware-portal-sec/.test(m)), '단위의 폴더(StateDirectory)를 부른다 — 포탈이 만들지 않는다');
  h = harness({ env: { OSSEC_SERVICE: 'systemd' }, mock: false });
  assert.equal(SUP.startOssecService().reason, 'unit-env'); assert.equal(h.spawned.length, 0, '반쪽 단위는 자식으로 메우지 않는다');
  assert.ok(h.logs.some((m) => /OSSEC_DIR 이 없거나 절대 경로가 아님/.test(m)), '반쪽 단위를 알린다');
  h = harness({ env: { OSSEC_SERVICE: 'off' } });
  SUP.startOssecService(); assert.equal(h.spawned.length, 0);
  h = harness({ env: { PATH: '/bin', AUTH_SECRET: 'zz' }, mock: false });
  const s0 = SUP.startOssecService();
  assert.equal(h.spawned.length, 0, '운영(live)에 단위가 없으면 자식으로 띄우지 않는다');
  assert.equal(s0.mode, 'not-installed'); assert.equal(s0.reason, 'no-unit');
  assert.ok(h.logs.some((m) => /install\.sh 를 root 로/.test(m)), '설치 방법을 알린다');
  assert.equal('install' in s0, false, '상태 칸(엣지 로그 · 화면 공용)에는 설치 안내(경로 · 계정)를 싣지 않는다 — 라우트가 관리자 판본에만');
  assert.ok(SUP.supervisorInstallHint() && 'command' in SUP.supervisorInstallHint(), '설치 안내는 따로');
  h = harness({ env: { PATH: '/bin', AUTH_SECRET: 'zz' } });
  SUP.startOssecService();
  assert.equal(h.spawned.length, 1);
  assert.equal(h.spawned[0].exe, '/x/node');
  assert.deepEqual(h.spawned[0].args, ['--experimental-sqlite', '--max-old-space-size=512', SUP.MAIN_PATH]);
  assert.equal(h.spawned[0].opts.env.AUTH_SECRET, undefined, 'process.env 를 넘기지 않는다');
  assert.equal(SUP.startOssecService().starts, 1, '두 번 불러도 하나');
  SUP._setSupervisorDepsForTest(null);
});

test('②-2 데이터 원천이 mock → live — 자식을 끝내고 다시 띄우지 않는다 · 다시 mock 이면 띄운다', async () => {
  const h = harness({ reconcile: 60_000 });
  SUP.startOssecService();
  const c = h.spawned[0].c;
  const rc = () => h.pending().find((t) => t.ms === 60_000);
  h.box.mock = false;
  assert.equal(SUP.supervisorStatus().mode, 'not-installed', '상태는 지금 판정(바로 보인다)');
  { const t = rc(); t.fired = true; await t.fn(); }
  assert.deepEqual(c.killed, ['SIGTERM'], '길이 바뀌면 끝낸다');
  const kill = h.pending().find((t) => t.ms === SUP._forTest.LEAVE_KILL_MS);
  assert.ok(kill, 'SIGTERM 뒤 SIGKILL 시한');
  c.emit('exit', 0, null);
  assert.equal(h.spawned.length, 1, '다시 띄우지 않는다');
  assert.equal(h.pending().filter((t) => t.ms === 2_000).length, 0, '다시 띄우는 타이머도 없다');
  assert.ok(h.logs.some((m) => /운영은 격리 단위만/.test(m)));
  { const t = rc(); t.fired = true; await t.fn(); }
  assert.equal(h.spawned.length, 1, 'live 동안은 1분마다 봐도 띄우지 않는다');
  h.box.mock = true;
  { const t = rc(); t.fired = true; await t.fn(); }
  assert.equal(h.spawned.length, 2, '다시 데모면 띄운다');
  // 다시 띄우는 대기(backoff) 중에 live 로 — 그 타이머가 불려도 띄우지 않는다
  h.spawned[1].c.emit('exit', 1, null);
  const re = h.pending().find((t) => t.ms === 2_000);
  h.box.mock = false;
  re.fired = true; await re.fn();
  assert.equal(h.spawned.length, 2, '대기 타이머가 불려도 지금 판정이 데모가 아니면 띄우지 않는다');
  const p = SUP.stopOssecService({ waitMs: 10 });
  assert.equal(await p, false);
  assert.equal(h.pending().filter((t) => t.ms === 60_000).length, 0, '끝낼 때 길 확인 타이머를 치운다');
  SUP._setSupervisorDepsForTest(null);
});

test('②-3 클라이언트 — 설치 필요면 아무 데도 연결하지 않고 not-installed(503 ossec-not-installed)', async () => {
  const net = await import('node:net');
  const orig = net.default.createConnection;
  let dialed = 0;
  net.default.createConnection = (...a) => { dialed += 1; return orig(...a); };
  try {
    for (const reason of ['no-unit', 'windows', 'unit-env']) {
      MODE._setOssecModeForTest(() => ({ mode: 'not-installed', reason }));
      await assert.rejects(CLI.ossecCall('health', {}, { configDir: config.configDir }), (e) => e.code === CLI.NOT_INSTALLED && e.reason === reason);
      const hh = CLI.httpOf(Object.assign(new Error('x'), { code: CLI.NOT_INSTALLED, reason }));
      assert.equal(hh.status, 503); assert.equal(hh.body.error, 'ossec-not-installed'); assert.equal(hh.body.reason, reason);
      assert.equal(hh.body.message, CLI.notInstalledText(reason));
    }
    MODE._setOssecModeForTest(() => ({ mode: 'off', reason: 'off' }));
    await assert.rejects(CLI.ossecCall('health', {}, { configDir: config.configDir }), (e) => e.code === CLI.NOT_INSTALLED);
    // 끝 기록의 pin 도 지금이 설치 필요면 연결하지 않는다(반증 3c-2)
    MODE._setOssecModeForTest(() => ({ mode: 'not-installed', reason: 'no-unit' }));
    await assert.rejects(CLI.ossecCall('run', { phase: 'end', id: 'x' }, { configDir: config.configDir, pinMode: { mode: 'child', reason: 'demo' } }), (e) => e.code === CLI.NOT_INSTALLED);
    assert.equal(dialed, 0, '연결을 시도하지 않는다(남이 만든 소켓 · 자식에 말을 걸지 않는다 · pin 포함)');
    assert.equal(CLI.serviceStatus().failAt, null, "설치 필요는 '응답 없음' 실패로 세지 않는다");
  } finally { net.default.createConnection = orig; MODE._setOssecModeForTest(null); }
});

test('②-4 설치 안내 — 이 서버의 배치로만 명령을 만든다(포트 · 계정 규칙 · 인용 · 지어내지 않음)', () => {
  const H = (o = {}) => MODE.installHint({ configDir: '/etc/vmware-portal', here: '/opt/vmware-portal/app/server/src/ossec/mode.js', user: 'vmportal', version: '3.78.0', port: 4000, ...o });
  assert.equal(H().command, 'sudo ./install.sh', '기본 배치는 옵션 없이');
  assert.equal(H().package, 'vmware-portal-offline-3.78.0-el9-x64.tar.gz'); assert.equal(H().manifest, 'vmware-portal-3.78.0.manifest.json');
  assert.equal(H({ port: 8443 }).command, 'sudo ./install.sh --port 8443', '포트가 4000 이 아니면 --port(빠지면 firewalld 에 4000/tcp 를 새로 열었다 — 반증 3-7)');
  assert.equal(H({ port: '8443' }).command, 'sudo ./install.sh --port 8443');
  assert.equal(H({ here: '/data/vmware-portal/app/server/src/ossec/mode.js', user: 'ops' }).command, 'sudo ./install.sh --prefix /data/vmware-portal --user ops');
  // 점검 R15: 공백 · 따옴표가 든 설치 경로는 install.sh vp_check_prefix 가 거부한다 — 인용해 보이던 명령을 만들지 않는다(규칙 대조는 ossecDbg1R R15)
  for (const here of ['/data/vmware portal/app/server/src/ossec/mode.js', "/srv/it's/app/server/src/ossec/mode.js", '/usr/local/app/server/src/ossec/mode.js']) {
    const x = H({ here });
    assert.equal(x.command, null, here); assert.equal(x.why, 'prefix');
  }
  for (const [o, why] of [[{ user: 'svc portal' }, 'user'], [{ user: 'Admin' }, 'user'], [{ user: null }, 'user'], [{ port: 'abc' }, 'port'], [{ port: 70000 }, 'port'],
    [{ configDir: '/srv/cfg' }, 'config-dir'], [{ configDir: null }, 'config-dir'], [{ here: '/home/u/The.DVC/server/src/ossec/mode.js' }, 'layout']]) {
    const x = H(o);
    assert.equal(x.command, null, `${JSON.stringify(o)} — install.sh 가 받지 않을 명령을 만들지 않는다`); assert.equal(x.why, why); assert.equal(x.standard, false);
  }
  assert.equal(MODE.shellArg('/opt/x'), '/opt/x'); assert.equal(MODE.shellArg('a b'), "'a b'"); assert.equal(MODE.shellArg("a'b"), "'a'\\''b'");
});

test('②-5 실행 실패(exit 없이 error · close) — 다시 띄운다 · 끝남은 한 번만', async () => {
  const h = harness();
  SUP.startOssecService();
  const c = h.spawned[0].c;
  c.pid = undefined;   // 실행 자체가 비동기로 실패한 자식(ENOENT) — Node 는 'error' 와 'close' 만 낸다
  c.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }));
  c.emit('close', -2, null);
  assert.equal(h.pending().filter((t) => t.ms === 2_000).length, 1, '다시 띄우는 타이머가 하나(끝남을 한 번만 처리)');
  assert.equal(SUP.supervisorStatus().pid, null);
  await h.fire(); assert.equal(h.spawned.length, 2, '다시 띄운다(반증 3-6 — 예전에는 죽은 자식을 붙든 채 멈췄다)');
  // 정상 자식은 exit 뒤 close 가 와도 한 번만
  const c2 = h.spawned[1].c;
  c2.emit('exit', 1, null); c2.emit('close', 1, null);
  assert.equal(h.pending().filter((t) => t.ms === 4_000).length, 1, 'exit · close 둘 다 와도 다시 띄우기는 하나');
  await SUP.stopOssecService({ waitMs: 10 });
  SUP._setSupervisorDepsForTest(null);
});

test('②-6 남의 서비스를 보는 중 길이 바뀌면 그만 본다 · 데이터 원천을 바꾸면 바로 맞춘다(ossecReconcileNow)', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const h = harness({ health: async () => { await gate; return {}; } });
  SUP.startOssecService();
  h.spawned[0].c.emit('exit', SUP.EXIT_ALREADY_RUNNING, null);
  assert.equal(SUP.supervisorStatus().external, true);
  const t = h.pending().at(-1); t.fired = true; t.fn();   // 감시 한 번 — health 를 기다리는 중
  h.box.mock = false; release();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));   // health 응답 뒤 처리까지
  assert.equal(SUP.supervisorStatus().external, false, '기다리는 사이 데모가 끝났으면 남의 것을 계속 보지 않는다(5축 D12)');
  assert.equal(h.pending().filter((x) => x.ms === 60_000).length, 0);
  // 바로 맞추기 — 데모로 돌아오면 1분을 기다리지 않고 띄운다
  h.box.mock = true;
  SUP.ossecReconcileNow();
  assert.equal(h.spawned.length, 2, '바로 띄운다');
  h.box.mock = false;
  SUP.ossecReconcileNow();
  assert.deepEqual(h.spawned[1].c.killed, ['SIGTERM'], '바로 끝낸다');
  const k = h.pending().find((x) => x.ms === SUP._forTest.LEAVE_KILL_MS); k.fired = true; k.fn();
  assert.deepEqual(h.spawned[1].c.killed, ['SIGTERM', 'SIGKILL'], 'SIGTERM 뒤 시한에 SIGKILL');
  h.spawned[1].c.emit('exit', null, 'SIGKILL');
  assert.equal(h.spawned.length, 2, '끝나도 다시 띄우지 않는다(데모가 아님)');
  assert.equal(await SUP.stopOssecService({ waitMs: 10 }), false);
  SUP._setSupervisorDepsForTest(null);
});

test('③ 다시 띄우기 — 두 배 · 상한 · 오래 돌았으면 처음부터 · 끝 코드 3 이면 남의 것을 쓴다', async () => {
  let up = true;
  const h = harness({ env: {}, health: async () => { if (!up) throw new Error('down'); return {}; } });
  SUP.startOssecService();
  h.spawned[0].c.emit('exit', 1, null);
  assert.equal(h.pending().at(-1).ms, 2_000);
  await h.fire(); assert.equal(h.spawned.length, 2);
  h.spawned[1].c.emit('exit', 1, null);
  assert.equal(h.pending().at(-1).ms, 4_000, '두 배');
  for (let i = 0; i < 8; i++) { await h.fire(); h.spawned.at(-1).c.emit('exit', 1, null); }
  assert.equal(h.pending().at(-1).ms, 60_000, '상한 60초');
  await h.fire(); h.advance(6 * 60_000); h.spawned.at(-1).c.emit('exit', null, 'SIGKILL');
  assert.equal(h.pending().at(-1).ms, 2_000, '5분 넘게 돌았으면 처음부터');
  await h.fire();
  const n = h.spawned.length;
  h.spawned.at(-1).c.emit('exit', SUP.EXIT_ALREADY_RUNNING, null);
  assert.equal(SUP.supervisorStatus().external, true);
  assert.equal(h.pending().at(-1).ms, 60_000, '1분마다 살아 있는지');
  await h.fire(); assert.equal(h.spawned.length, n, '남의 것이 살아 있으면 띄우지 않는다');
  up = false;
  await h.fire(); assert.equal(h.spawned.length, n + 1, '남의 것이 죽으면 다시 띄운다');
  assert.equal(SUP.supervisorStatus().external, false);
  SUP._setSupervisorDepsForTest(null);
});

test('④ 포탈이 끝날 때 — SIGTERM · 다시 띄우지 않음 · 시한을 넘기면 SIGKILL', async () => {
  let h = harness();
  SUP.startOssecService();
  const c = h.spawned[0].c;
  const p = SUP.stopOssecService({ waitMs: 1500 });
  assert.deepEqual(c.killed, ['SIGTERM']);
  c.emit('exit', 0, null);
  assert.equal(await p, true);
  assert.equal(h.pending().length, 0, '다시 띄우는 타이머가 없다(끝낼 때의 시한 타이머도 치웠다)');
  h = harness();
  SUP.startOssecService();
  const c2 = h.spawned[0].c;
  const p2 = SUP.stopOssecService({ waitMs: 1500 });
  await h.fire();
  assert.deepEqual(c2.killed, ['SIGTERM', 'SIGKILL']);
  assert.equal(await p2, false);
  c2.emit('exit', null, 'SIGKILL');
  assert.equal(h.spawned.length, 1, '끝낸 뒤에는 다시 띄우지 않는다');
  SUP._setSupervisorDepsForTest(null);
  h = harness({ env: { OSSEC_SERVICE: 'systemd', OSSEC_DIR: '/var/lib/vmware-portal-sec' }, mock: false });
  SUP.startOssecService();
  assert.equal(await SUP.stopOssecService(), false, 'systemd 길은 할 일 없음');
  SUP._setSupervisorDepsForTest(null);
});

test('④-2 걸린 자식 — 살아 있는데 3번 연속 응답이 없으면 SIGKILL 후 다시 띄운다 · 응답하면 셈을 비운다', async () => {
  let ok = false;
  const h = harness({ health: async () => { if (!ok) throw new Error('timeout'); return {}; }, watchdog: 60_000 });
  SUP.startOssecService();
  const c = h.spawned[0].c;
  const wd = () => h.pending().find((t) => t.ms === 60_000);
  const fireWd = async () => { const t = wd(); t.fired = true; await t.fn(); };
  await fireWd(); await fireWd();
  ok = true; await fireWd();
  ok = false; await fireWd(); await fireWd();
  assert.deepEqual(c.killed, [], '연속이 아니면(중간에 응답) 끝내지 않는다');
  await fireWd();
  assert.deepEqual(c.killed, ['SIGKILL'], '3번 연속이면 끝낸다');
  assert.equal(SUP.supervisorStatus().hungKills, 1);
  c.emit('exit', null, 'SIGKILL');
  const re = h.pending().find((t) => t.ms === 2_000); re.fired = true; await re.fn();
  assert.equal(h.spawned.length, 2, '다시 띄운다');
  assert.ok(wd(), '새 자식에 감시를 다시 건다');
  const p = SUP.stopOssecService({ waitMs: 1000 });
  assert.equal(h.pending().filter((t) => t.ms === 60_000).length, 0, '끝낼 때 감시를 치운다');
  h.spawned[1].c.emit('exit', 0, null); await p;
  SUP._setSupervisorDepsForTest(null);
});

test('⑤ 실제 자식 프로세스 — 그 pid 가 답하고, 끝내면 끝난다', { skip: process.platform === 'win32' }, async () => {
  SUP._setSupervisorDepsForTest({ env: { PATH: process.env.PATH }, log: { log() {}, warn() {} }, mode: () => ({ mode: 'child', reason: 'demo' }), reconcileMs: 0 });
  MODE._setOssecModeForTest(() => ({ mode: 'child', reason: 'demo' }));
  SUP.startOssecService();
  const pid = SUP.supervisorStatus().pid;
  assert.ok(Number.isSafeInteger(pid));
  let h = null;
  for (let i = 0; i < 100 && !h; i++) { try { h = await CLI.ossecCall('health', {}, { configDir: config.configDir }); } catch { await new Promise((r) => setTimeout(r, 100)); } }
  assert.ok(h, '자식이 답해야 한다');
  assert.equal(h.pid, pid, '포탈이 띄운 자식이 답한다');
  assert.equal(await SUP.stopOssecService({ waitMs: 5000 }), true, 'SIGTERM 으로 끝난다');
  await assert.rejects(CLI.ossecCall('health', {}, { configDir: config.configDir }), (e) => CLI.UNAVAILABLE_CODES.includes(e.code));
  SUP._setSupervisorDepsForTest(null);
  MODE._setOssecModeForTest(null);
});

test('⑥ 포탈 기동 · 종료 경로가 부른다', () => {
  const src = fs.readFileSync(path.join(HERE, '..', 'src', 'index.js'), 'utf8');
  assert.match(src, /try \{ startOssecService\(\); \}/);
  assert.match(src, /stopOssecService\(\{ waitMs: 1500 \}\)/);
  const sup = fs.readFileSync(path.join(HERE, '..', 'src', 'ossec', 'supervisor.js'), 'utf8');
  assert.match(sup, /env: childEnv\(deps\.env, config\.configDir\)/, '자식 환경은 childEnv 로만');
  assert.doesNotMatch(sup, /\.\.\.process\.env|\.\.\.deps\.env/, '자식에 환경을 통째로 펼치지 않는다');
  assert.doesNotMatch(sup, /from '\.\/service\//, '포탈 쪽은 보안 서비스 코드(DB)를 불러오지 않는다');
  // 데이터 원천을 바꾸는 관리자 라우트가 setDataSource 뒤에 길을 바로 다시 본다(5축 D13 · N4)
  const vc = fs.readFileSync(path.join(HERE, '..', 'src', 'routes', 'admin', 'vcenters.js'), 'utf8');
  const put0 = vc.indexOf("adminRouter.put('/data-source'");
  const put = vc.slice(put0, vc.indexOf('adminRouter.', put0 + 10));
  assert.ok(put.indexOf('setDataSource(') >= 0 && put.indexOf('ossecReconcileNow()') > put.indexOf('setDataSource('), 'PUT /data-source 가 setDataSource 뒤에 ossecReconcileNow 를 부른다');
  // 화면의 설치 명령 계정 규칙 = install.sh vp_check_user 규칙(한쪽만 바뀌면 install.sh 가 거부할 명령을 보인다 — 5축 N4)
  const inst = fs.readFileSync(path.join(HERE, '..', '..', 'packaging', 'offline', 'install.sh'), 'utf8');
  const shRe = /\[\[ "\$1" =~ (\^[^ ]+\$) \]\]/.exec(inst.slice(inst.indexOf('vp_check_user()')))?.[1];
  const modeSrc = fs.readFileSync(path.join(HERE, '..', 'src', 'ossec', 'mode.js'), 'utf8');
  const jsRe = /const INSTALL_USER_RE = \/(.+)\/;/.exec(modeSrc)?.[1];
  assert.ok(shRe && jsRe, `규칙을 찾지 못함 sh=${shRe} js=${jsRe}`);
  assert.equal(jsRe, shRe, 'mode.js INSTALL_USER_RE 와 install.sh vp_check_user 의 규칙이 같다');
});

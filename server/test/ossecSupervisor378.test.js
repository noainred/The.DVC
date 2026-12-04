/**
 * v3.78 OS 보안 점검 — 보안 서비스 프로세스 감독(ossec/supervisor.js).
 *
 * 고정하는 것:
 *  ① 자식 환경은 고른 이름만 — portal.env 의 비밀(AUTH_SECRET · 토큰 · 계정)이 자식에 실리지 않는다.
 *  ② 길 — OSSEC_SERVICE=systemd 면 띄우지 않는다(단위가 띄운다) · off 면 아무것도 · 그 밖은 자식.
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

function harness({ env = {}, health = async () => ({ ok: true }), watchdog = 0 } = {}) {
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
  });
  const pending = () => timers.filter((t) => !t.cleared && !t.fired);
  const fire = async () => { const t = pending().at(-1); t.fired = true; await t.fn(); };
  return { spawned, timers, logs, pending, fire, advance: (ms) => { clock += ms; } };
}

test('① 자식 환경 — 고른 이름만, 비밀 없음', () => {
  const env = { PATH: '/usr/bin', TZ: 'Asia/Seoul', AUTH_SECRET: 's3cret', CENTRAL_TOKEN: 'tok', VCENTER_PASSWORD: 'pw', SMTP_PASS: 'x', NODE_OPTIONS: '--require /evil.js', SystemRoot: 'C:\\Windows' };
  const e = SUP.childEnv(env, '/etc/vmware-portal', 4242);
  assert.deepEqual(Object.keys(e).sort(), ['CONFIG_DIR', 'NODE_ENV', 'OSSEC_PARENT_PID', 'PATH', 'SystemRoot', 'TZ']);
  assert.equal(e.OSSEC_PARENT_PID, '4242', '자식이 부모가 살아 있는지 본다(반증 7)');
  assert.equal(e.CONFIG_DIR, '/etc/vmware-portal');
  for (const v of Object.values(e)) assert.ok(!/s3cret|tok|pw|evil/.test(v), v);
});

test('② 길 — systemd 면 띄우지 않고, off 면 아무것도, 그 밖은 자식', () => {
  assert.equal(SUP.modeOf({ OSSEC_SERVICE: 'systemd' }), 'systemd');
  assert.equal(SUP.modeOf({ OSSEC_SERVICE: 'OFF' }), 'off');
  assert.equal(SUP.modeOf({}), 'child');
  assert.equal(SUP.modeOf({ OSSEC_SERVICE: 'weird' }), 'child');
  let h = harness({ env: { OSSEC_SERVICE: 'systemd', OSSEC_DIR: '/var/lib/vmware-portal-sec' } });
  assert.equal(SUP.startOssecService().mode, 'systemd'); assert.equal(h.spawned.length, 0);
  assert.ok(h.logs.some((m) => /\/var\/lib\/vmware-portal-sec/.test(m)), '단위의 폴더(StateDirectory)를 부른다 — 포탈이 만들지 않는다');
  h = harness({ env: { OSSEC_SERVICE: 'systemd' } });
  SUP.startOssecService();
  assert.ok(h.logs.some((m) => /OSSEC_DIR 이 없습니다/.test(m)), '폴더가 빠진 옛 포탈 단위를 알린다');
  h = harness({ env: { OSSEC_SERVICE: 'off' } });
  SUP.startOssecService(); assert.equal(h.spawned.length, 0);
  h = harness({ env: { PATH: '/bin', AUTH_SECRET: 'zz' } });
  SUP.startOssecService();
  assert.equal(h.spawned.length, 1);
  assert.equal(h.spawned[0].exe, '/x/node');
  assert.deepEqual(h.spawned[0].args, ['--experimental-sqlite', '--max-old-space-size=512', SUP.MAIN_PATH]);
  assert.equal(h.spawned[0].opts.env.AUTH_SECRET, undefined, 'process.env 를 넘기지 않는다');
  assert.equal(SUP.startOssecService().starts, 1, '두 번 불러도 하나');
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
  h = harness({ env: { OSSEC_SERVICE: 'systemd' } });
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
  SUP._setSupervisorDepsForTest({ env: { PATH: process.env.PATH }, log: { log() {}, warn() {} } });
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
});

test('⑥ 포탈 기동 · 종료 경로가 부른다', () => {
  const src = fs.readFileSync(path.join(HERE, '..', 'src', 'index.js'), 'utf8');
  assert.match(src, /try \{ startOssecService\(\); \}/);
  assert.match(src, /stopOssecService\(\{ waitMs: 1500 \}\)/);
  const sup = fs.readFileSync(path.join(HERE, '..', 'src', 'ossec', 'supervisor.js'), 'utf8');
  assert.match(sup, /env: childEnv\(deps\.env, config\.configDir\)/, '자식 환경은 childEnv 로만');
  assert.doesNotMatch(sup, /\.\.\.process\.env|\.\.\.deps\.env/, '자식에 환경을 통째로 펼치지 않는다');
  assert.doesNotMatch(sup, /from '\.\/service\//, '포탈 쪽은 보안 서비스 코드(DB)를 불러오지 않는다');
});

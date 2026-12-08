/**
 * OS 보안 점검 — '지금 점검' 409 busy 의 runId 계약(화면 반증 6회차 W6-4: 서버 변이 SV6 '늘 null' · SV7 '본문에서 뺌' 을 서버 시험 350개가 못 잡았다).
 *
 * 화면(osSecurityWatch.js)은 409 busy 의 runId 로 지켜볼 회차를 정한다 — 도는 회차면 그 id(W4-2 · /service 를 못 읽어도 그 회차의 끝을 기다림),
 * 세우는 중이면 null('*' — 세우는 중 띠 · 같은 말의 알림 W6-3). 그래서 ① 실행기가 도는 동안의 busy 는 그 회차 id ② 라우트 409 본문이 그 값을 그대로 싣고
 * ③ 그동안 /service 의 runner 는 그 회차 · starting 거짓 ④ 세우는 중의 busy 는 null(ossecStartingW6) 을 본문이 지우지 않는다.
 * 회차는 가짜 게스트 로그인을 붙들어(문) 도는 채로 둔다 — 시간에 기대지 않는다.
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

process.env.AUTH_ENABLED = 'true';
const { config } = await import('../src/config.js');
const SVC = await import('../src/ossec/service/main.js');
const RUN = await import('../src/ossec/runner.js');
const OSSEC_MODE = await import('../src/ossec/mode.js');
OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'child', reason: 'demo' }));
const { resolveVmCreds } = await import('../src/gpu/settings.js');

const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });
const IU = (n) => `4200${String(n).padStart(4, '0')}-0000-0000-0000-00000000000${n}`;
const SNAP = { hosts: [{ name: 'esx1', vcenterId: 'vcA', mgmtIp: '192.0.2.10' }],
  vms: [{ id: 'vcA:vm-1', vcenterId: 'vcA', name: 'kr-vm-1', guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, host: 'esx1', instanceUuid: IU(1) }] };
let gate = Promise.resolve();
const deps = () => ({
  loadVcenterConfig: () => ({ vcenters: [{ id: 'vcA', host: 'a.example', enabled: true }] }),
  getSnapshot: () => SNAP, loadGpuGuestSettings: () => ({ vcenters: { vcA: { username: 'root', password: 'pw-linux' } } }), resolveVmCreds,
  isMockMode: () => false, gpuGuestSettingsLoadError: () => null,
  VimSoapClient: class { async login() { await gate; } async logout() {} },
  async runGuestScript() { return { ok: true, ended: true, exitCode: 0, stdout: '', stderr: '' }; },
});

const express = (await import('express')).default;
const { api: router } = await import('../src/routes/api.js');
const app = express(); app.use(express.json());
app.use((req, _r, next) => { req.user = req.headers['x-u'] === 'own' ? { username: 'own', role: 'admin', scope: null } : null; next(); });
app.use('/api', router);
const hs = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
test.after(async () => { hs.close(); RUN._setRunnerDepsForTest(null); OSSEC_MODE._setOssecModeForTest(null); await svc.close().catch(() => {}); });
const call = async (method, p, body) => {
  const r = await fetch(`http://127.0.0.1:${hs.address().port}/api${p}`, { method, headers: { 'x-u': 'own', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, j: await r.json().catch(() => null) };
};
const quietly = async (fn) => { const w = console.warn; const l = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.log = l; } };

test('W6-4 ①②③ 도는 회차가 있으면 busy 는 그 회차 id — 실행기 · 라우트 409 본문 · /service 의 runner', async () => {
  RUN._resetRunnerForTest(); RUN._setRunnerDepsForTest(deps());
  let open; gate = new Promise((r) => { open = r; });
  await quietly(async () => {
    const r = await RUN.startRun({ actor: 't', trigger: 'manual' });
    assert.equal(r.ok, true); assert.match(r.runId, /^r[0-9a-z]+$/);
    const st = RUN.runnerStatus();
    assert.equal(st.running?.id, r.runId, '로그인을 붙든 동안 회차는 돈다'); assert.equal(st.starting, false, '도는 중에는 세우는 중이 아니다');
    const busy = await RUN.startRun({ actor: 't2', trigger: 'manual' });
    assert.deepEqual([busy.ok, busy.reason, busy.runId], [false, 'busy', r.runId], '도는 동안의 busy 는 그 회차 id(SV6 — 늘 null 이면 화면이 /service 를 못 읽을 때 도는 회차를 몰랐다)');
    const http = await call('POST', '/tools/os-security/run', {});
    assert.equal(http.s, 409); assert.equal(http.j.error, 'busy');
    assert.equal(http.j.runId, r.runId, '라우트 409 busy 본문이 회차 id 를 싣는다(SV7)');
    const sv = await call('GET', '/tools/os-security/service');
    assert.equal(sv.s, 200); assert.equal(sv.j.runner.running.id, r.runId); assert.equal(sv.j.runner.starting, false);
    const base = await call('GET', '/tools/os-security');
    assert.equal(base.j.runner.running.id, r.runId, '전체 현황의 runner 도 같은 회차(화면이 /service 를 못 읽을 때 쓴다)');
    open();
    await r.done;
  });
  assert.equal(RUN.runnerStatus().running, null);
  const after = await quietly(() => call('POST', '/tools/os-security/run', { targetIds: ['vm|vcA|nope'] }));
  assert.equal(after.s, 409); assert.equal(after.j.error, 'no-targets', '끝난 뒤에는 busy 가 아니다');
});

test('W6-4 ④ 세우는 중의 busy 는 runId null — 라우트 본문이 그 칸을 지우지 않는다(화면은 칸이 있고 null 일 때만 세우는 중 글)', async () => {
  // 실행기: 세우는 동안(첫 await 전) 두 번째 요청은 busy · null(ossecStartingW6 와 같은 길 — 여기서는 라우트 본문으로 이어지는 값만 다시 본다)
  RUN._resetRunnerForTest(); RUN._setRunnerDepsForTest(deps());
  let open; gate = new Promise((r) => { open = r; });
  await quietly(async () => {
    const p = RUN.startRun({ actor: 't', trigger: 'manual' });
    const b = await RUN.startRun({ actor: 't2', trigger: 'manual' });
    assert.deepEqual([b.reason, b.runId], ['busy', null]);
    assert.ok(Object.prototype.hasOwnProperty.call(b, 'runId'), 'null 이어도 칸은 있다');
    const r = await p; open(); if (r.done) await r.done;
  });
  // 라우트: 409 busy 본문은 실행기의 runId 를 그대로(null 이면 null) — 시간으로 '세우는 중' 순간을 맞추지 않고 소스로 고정한다
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/osSecurity.js', import.meta.url), 'utf8'));
  assert.match(src, /if \(!r\.ok\) return res\.status\(409\)\.json\(\{ ok: false, error: 'busy', message: '[^']+', runId: r\.runId \}\);/);
  // 동시에 두 번 — 하나는 202, 다른 하나는 409 busy 이고 그 runId 는 null(세우는 중에 닿음) 또는 202 의 id(도는 중에 닿음)다. 어느 쪽이든 칸은 있다.
  RUN._resetRunnerForTest(); RUN._setRunnerDepsForTest(deps());
  gate = new Promise((r) => { open = r; });
  await quietly(async () => {
    const [a, b] = await Promise.all([call('POST', '/tools/os-security/run', {}), call('POST', '/tools/os-security/run', {})]);
    assert.deepEqual([a.s, b.s].sort(), [202, 409]);
    const ok = a.s === 202 ? a : b; const busy = a.s === 202 ? b : a;
    assert.equal(busy.j.error, 'busy');
    assert.ok(Object.prototype.hasOwnProperty.call(busy.j, 'runId'), '409 busy 본문에 runId 칸이 있다');
    assert.ok(busy.j.runId === null || busy.j.runId === ok.j.runId, `runId 는 null 또는 도는 회차(${ok.j.runId}) — 받은 값 ${busy.j.runId}`);
    open();
    for (let i = 0; i < 400 && RUN.runnerStatus().running; i += 1) await new Promise((r) => setTimeout(r, 25));
  });
  assert.equal(RUN.runnerStatus().running, null);
});

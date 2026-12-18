/**
 * OS 보안 점검 — 실행기의 '시작 중' 표지(runnerStatus().starting · 화면 반증 5회차 W5-1).
 *
 * 회차를 세우는 동안(설정 읽기 · 시작 기록 — running 이 아직 없음) '지금 점검' 은 409 busy 에 runId null 을 받는다. 화면은 그때 곧바로 /service 를 읽는데
 * running 이 null 이라 '끝' 으로 판정해 그 뒤 도는 회차를 몰랐다. 이제 /service · 전체 현황의 runner 에 starting 이 실리고, 시작이 대상 0 · 막힘으로
 * 끝나도 내려간다(finally). 라우트의 가림(forViewer)이 이 칸을 떨어뜨리지 않는지는 소스로 고정한다(라우트 시험은 ossecRoutes378).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const { config } = await import('../src/config.js');
const SVC = await import('../src/ossec/service/main.js');
const RUN = await import('../src/ossec/runner.js');
const OSSEC_MODE = await import('../src/ossec/mode.js');
OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'child', reason: 'demo' }));
const { resolveVmCreds } = await import('../src/gpu/settings.js');

const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });
test.after(async () => { RUN._setRunnerDepsForTest(null); OSSEC_MODE._setOssecModeForTest(null); await svc.close().catch(() => {}); });

const IU = (n) => `4200${String(n).padStart(4, '0')}-0000-0000-0000-00000000000${n}`;
const SNAP = { hosts: [], vms: [{ id: 'vcA:vm-1', vcenterId: 'vcA', name: 'kr-vm-1', guestOS: 'Rocky Linux', powerState: 'POWERED_OFF', toolsStatus: 'NOT_RUNNING', template: false, host: 'h', instanceUuid: IU(1) }] };
const deps = () => ({
  loadVcenterConfig: () => ({ vcenters: [{ id: 'vcA', host: 'a.example', enabled: true }] }),
  getSnapshot: () => SNAP, loadGpuGuestSettings: () => ({ vcenters: {} }), resolveVmCreds, isMockMode: () => false,
  gpuGuestSettingsLoadError: () => null,
  VimSoapClient: class { async login() {} async logout() {} },
  async runGuestScript() { return { ok: true, ended: true, exitCode: 0, stdout: '', stderr: '' }; },
});
const quietly = async (fn) => { const w = console.warn; const l = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.log = l; } };

test('W5-1 시작 중 — 회차를 세우는 동안 starting 참 · running 없음 · 그때의 busy 는 runId null · 대상 0 으로 끝나도 내려감', async () => {
  RUN._resetRunnerForTest(); RUN._setRunnerDepsForTest(deps());
  assert.equal(RUN.runnerStatus().starting, false, '한가할 때는 거짓');
  await quietly(async () => {
    const p = RUN.startRun({ actor: 't', trigger: 'manual' });   // 첫 await(설정 읽기) 앞까지 같은 차례에 돈다
    const st = RUN.runnerStatus();
    assert.equal(st.running, null);
    assert.equal(st.starting, true, '세우는 동안 starting');
    const busy = await RUN.startRun({ actor: 't2', trigger: 'manual' });
    assert.deepEqual([busy.ok, busy.reason, busy.runId], [false, 'busy', null], '그때의 busy 는 runId null(화면이 starting 으로 기다린다)');
    const r = await p;
    assert.equal(r.ok, false); assert.equal(r.reason, 'no-targets', '꺼진 VM 하나뿐 — 대상 0');
  });
  assert.equal(RUN.runnerStatus().starting, false, '대상 0 으로 끝나도 내려감(finally)');
  assert.equal(RUN.runnerStatus().running, null);
});

test('W5-1 시작 중 — 등록부를 못 읽어 막히면 starting 을 세우지 않는다(막힘 검사는 세우기 전)', async () => {
  RUN._resetRunnerForTest(); RUN._setRunnerDepsForTest({ ...deps(), loadVcenterConfig: () => ({ vcenters: [], readError: 'x' }) });
  const r = await quietly(() => RUN.startRun({ actor: 't', trigger: 'manual' }));
  assert.equal(r.reason, 'registry-unreadable');
  assert.equal(RUN.runnerStatus().starting, false);
});

test('W5-1 라우트 가림이 starting 을 싣는다(관리자 판본은 runner 그대로 · 그 밖은 running · last 와 함께)', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/osSecurity.js', import.meta.url), 'utf8'));
  assert.match(src, /runner: runner && \{ running: run\(runner\.running\), last: run\(runner\.last\), starting: !!runner\.starting, recentRefs: recentRefsOf\(runner\.recentRefs\) \}/);
  assert.match(src, /if \(detail && !scoped\) return \{ runner, health,/, '관리자 판본은 runnerStatus() 를 그대로(starting 포함)');
});

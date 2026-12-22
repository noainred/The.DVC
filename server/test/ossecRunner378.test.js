/**
 * v3.78 OS 보안 점검 1차 — 포탈 쪽 VM 점검 실행기(runner.js). 설계 §4 · §5-10 · 결정 4 · 11 · 35 · 36.
 *
 * 가짜 게스트 작업(VimSoapClient · runGuestScript)으로 **실제 실행 경로**를 본다 — 계정 해석 · 인증 정지 · 회로 차단기는 진짜 모듈.
 *  ① 후보: 엣지 위임(site) vCenter 는 로그인하지 않고 센다 · 끈 vCenter 제외 · 템플릿 제외 · 꺼진 VM 은 건너뜀 · 대상 id 는 instanceUuid.
 *  ② Windows VM 에 Linux 공용 계정을 쓰지 않는다(게스트 계정 없음으로) · Tools 가 안 도는 VM 은 접속 없이 못 읽음.
 *  ③ 게스트 인증 거부 → VM 정지 기록 · 수동은 정지를 무시하고 다시 시도 · 주기는 정지된 VM 에 로그온하지 않는다.
 *  ④ 회로 차단기 — 같은 계정 거부 3회면 남은 대상은 시도하지 않는다.
 *  ⑤ 실제 Linux 스크립트 출력(이 기계의 sh)이 보안 서비스에서 판정된다 · Windows 는 파워셸 파일을 함께 올린다.
 *  ⑥ 주기: 꺼져 있으면 돌지 않음 · 슬롯이 오면 한 번 · 같은 슬롯에 두 번 돌지 않음 · 회차는 하나씩.
 *  ⑦ 데모: 게스트에 접속하지 않고 같은 길로 결과를 채운다.
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const { config } = await import('../src/config.js');
const SVC = await import('../src/ossec/service/main.js');
const RUN = await import('../src/ossec/runner.js');
const CLI = await import('../src/ossec/client.js');
// 길을 데모 자식으로 고정한다 — 데이터 원천 기본값(mock)에 숨어 기대지 않게(5축 D3: DATA_SOURCE=live 로 돌리면 실패했다)
const OSSEC_MODE = await import('../src/ossec/mode.js');
const PIN_CHILD = () => ({ mode: 'child', reason: 'demo' });
OSSEC_MODE._setOssecModeForTest(PIN_CHILD);
const { gpuAuthGuard } = await import('../src/gpu/sshCollect.js');
const { resolveVmCreds } = await import('../src/gpu/settings.js');

const svc = await SVC.startService({ configDir: config.configDir, dbFile: path.join(config.configDir, 'ossec.db'), log: { log() {}, warn() {} } });
test.after(async () => { RUN._setRunnerDepsForTest(null); await svc.close(); });

const IU = (n) => `4200${String(n).padStart(4, '0')}-0000-0000-0000-00000000000${n}`;
const VCS = [{ id: 'vcA', host: 'a.example', enabled: true }, { id: 'vcS', host: 's.example', collectMode: 'site' }, { id: 'vcOff', host: 'o.example', enabled: false }];
const vm = (n, o) => ({ id: `vcA:vm-${n}`, vcenterId: 'vcA', name: `kr-vm-${n}`, guestOS: 'Rocky Linux', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, host: 'esx1', instanceUuid: IU(n), ...o });
const SNAP = {
  hosts: [{ name: 'esx1', vcenterId: 'vcA', mgmtIp: '192.0.2.10' }],
  vms: [
    vm(1), vm(2, { guestOS: 'Microsoft Windows Server 2019' }), vm(3, { guestOS: 'Microsoft Windows Server 2022' }), vm(4, { toolsStatus: 'NOT_RUNNING' }),
    vm(5, { powerState: 'POWERED_OFF' }), vm(6, { template: true }), vm(7, { instanceUuid: '' }),
    { ...vm(8), id: 'vcS:vm-8', vcenterId: 'vcS' }, { ...vm(9), id: 'vcOff:vm-9', vcenterId: 'vcOff' },
  ],
};
const GSET = { vcenters: { vcA: { username: 'root', password: 'pw-linux', vms: { 'vcA:vm-3': { username: 'Administrator', password: 'pw-win' } } } } };

/** root 로 돌 때 시험 파일끼리 대상용 잠금 표지(/run)를 함께 쓰지 않게 — 시험 폴더로 바꾼 사본을 돌린다(병렬 시험이 서로 '겹침' 으로 본 간헐 실패). */
const lockForTest = (script, dir) => (process.getuid?.() === 0 ? script.replace('L=/run/portal-ossec.lock', `L=${dir}/root-ossec.lock`) : script);
function realLinux(script) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-runner-'));
  const f = path.join(d, 's.sh'); fs.writeFileSync(f, lockForTest(script, d));
  const r = spawnSync('sh', [f], { encoding: 'utf8', env: { ...process.env, HOME: d }, timeout: 60_000 });
  try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  return r.stdout;
}
const calls = [];
let authFailFor = new Set();
function fakeDeps(extra = {}) {
  return {
    loadVcenterConfig: () => ({ vcenters: VCS }),
    getSnapshot: () => SNAP,
    loadGpuGuestSettings: () => GSET,
    resolveVmCreds,
    isMockMode: () => false,
    VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() { calls.push({ kind: 'login', vc: this.vc.id }); } async logout() {} },
    async runGuestScript(c, moref, creds, text, o) {
      calls.push({ kind: 'run', vc: c.vc.id, moref, user: creds.username, isWindows: o.isWindows, files: (o.files || []).map((f) => f.path), outMax: o.outMax, timeoutMs: o.timeoutMs });
      if (authFailFor.has(moref)) { const e = new Error('게스트 로그인 실패: InvalidGuestLogin'); e.guestAuth = true; e.authFailed = true; throw e; }
      if (o.isWindows) {
        const nonce = /\$N = '([0-9a-f]{16})'/.exec(o.files[0].content)[1];
        return { ok: true, ended: true, exitCode: 0, stdout: [`OSSEC1 H nonce=${nonce} pid=7 os=windows admin=1 v=1`, 'OSSEC1 V W-AC-01 disabled 1', 'OSSEC1 V W-SV-01 smb1 1', 'OSSEC1 V W-SV-01 source cmdlet', 'OSSEC1 END'].join('\n'), stderr: '' };
      }
      return { ok: true, ended: true, exitCode: 0, stdout: realLinux(text), stderr: '' };
    },
    ...extra,
  };
}
const q = (view, params, detail = true) => CLI.ossecCall('query', { view, scope: { vcenters: null }, detail, params });
const rowOf = async (n) => (await q('targets', { limit: 500 })).rows.find((r) => r.name === `kr-vm-${n}`);

test('① 후보 — 위임 · 끈 vCenter · 템플릿 · 대상 id', () => {
  RUN._setRunnerDepsForTest(fakeDeps());
  const b = RUN.buildCandidates();
  assert.deepEqual(b.candidates.map((c) => c.name), ['kr-vm-1', 'kr-vm-2', 'kr-vm-3', 'kr-vm-4', 'kr-vm-5', 'kr-vm-7']);
  assert.equal(b.delegated, 1); assert.equal(b.notDirect, 1);
  assert.equal(b.candidates[0].id, `vm|vcA|${IU(1)}`); assert.equal(b.candidates[0].idStable, true);
  assert.equal(b.candidates.find((c) => c.name === 'kr-vm-7').id, 'vmid|vcA:vm-7', 'instanceUuid 가 없으면 VM id(바뀔 수 있음 표시)');
  assert.equal(b.candidates.find((c) => c.name === 'kr-vm-7').idStable, false);
  assert.equal(b.candidates.find((c) => c.name === 'kr-vm-5').collectable, false);
  assert.equal(RUN.targetIdOf({ vcenterId: 'v', instanceUuid: "x'; rm", id: 'v:vm-1' }).id, 'vmid|v:vm-1', '형식이 틀린 uuid 는 쓰지 않는다');
});

test('①-2 등록부가 받는 vCenter id(/ · 공백 · 한글) — 대상 id 가 형식에 맞고 보안 서비스가 받는다(반증 2 — 예전에는 400 을 삼켜 조용히 빠졌다)', async () => {
  const { TARGET_ID_RE, VC_ID_RE } = await import('../src/ossec/config.js');
  let k = 0;
  for (const vcId of ['corp/kr dc1', '서울 센터', 'a|b', 'x'.repeat(128)]) {
    const rid = `rvc${++k}`;
    assert.ok(VC_ID_RE.test(vcId), vcId);
    const t = RUN.targetIdOf({ vcenterId: vcId, instanceUuid: IU(1), id: `${vcId}:vm-1` });
    assert.ok(TARGET_ID_RE.test(t.id), t.id);
    assert.equal(t.id.split('|').length, 3, '구분자 | 와 섞이지 않는다');
    const r = await CLI.ossecCall('run', { phase: 'begin', id: rid, trigger: 'manual', actor: 't', planned: 1 }).then(() => CLI.ossecCall('ingest', { runId: rid, target: { id: t.id, vcenterId: vcId, name: 'x', os: 'linux', kind: 'vm' }, failure: { code: 'tools' } }));
    assert.equal(r.state, 'unread', '받았다');
    assert.ok(TARGET_ID_RE.test(RUN.targetIdOf({ vcenterId: vcId, instanceUuid: '', id: `${vcId}:vm-1` }).id));
  }
  assert.equal(VC_ID_RE.test('a\nb'), false, '제어 문자는 등록부도 받지 않는다');
});

test('⑥ 주기(주기 회차가 아직 없을 때 — 다른 시험보다 먼저) — 꺼짐이면 안 돎 · 슬롯이 오면 한 번 · 같은 슬롯 두 번 없음', async () => {
  authFailFor = new Set(); calls.length = 0;
  RUN._setRunnerDepsForTest(fakeDeps());
  assert.equal(await RUN.ossecTick(Date.now()), null, '기본 꺼짐');
  const cfg = await CLI.ossecCall('config', { op: 'get' });
  const now = new Date();
  const kst = new Date(now.getTime() + 9 * 3_600_000);
  await CLI.ossecCall('config', { op: 'set', actor: 'admin', req: { op: 'schedule', rev: cfg.rev, enabled: true, schedule: { weekday: kst.getUTCDay(), hour: Math.max(0, kst.getUTCHours() - 1) }, concurrency: 2, targetTimeoutSec: 60 } });
  // 5축 1-2(재현): 예전에는 켜자마자 '지난 슬롯을 놓쳤다' 로 보고 바로 돌았다 — 켠 시각 앞의 슬롯은 돌지 않는다
  assert.equal(await RUN.ossecTick(Date.now()), null, '켜자마자(켠 시각 앞의 슬롯) 돌지 않는다');
  const nextWeek = Date.now() + 7 * 86_400_000;   // 다음 주 같은 슬롯에서 1시간 안
  const id = await RUN.ossecTick(nextWeek);
  assert.ok(id, '켠 뒤의 슬롯 — 이번 슬롯에 돈 적 없음');
  while (RUN.runnerStatus().running) await new Promise((r) => setTimeout(r, 50));
  // '같은 슬롯에 두 번 돌지 않는다' 는 scheduleDue 단위 시험(ossecService378 ②)이 고정한다 — 회차 시작 시각은 보안 서비스의 실제 시계라 여기서 미래 시각으로 흉내 낼 수 없다
  assert.equal(calls.filter((c) => c.kind === 'run').length > 0, true);
});

test('②③⑤ 수동 회차 — 계정 · Tools · 인증 거부 · 실제 출력 판정 · 위임 vCenter 미접속', async () => {
  calls.length = 0; authFailFor = new Set(['vm-3']);
  RUN._setRunnerDepsForTest(fakeDeps());
  const r = await RUN.startRun({ trigger: 'manual', actor: 'admin' });
  assert.equal(r.ok, true);
  assert.equal(r.planned, 5, '꺼진 VM 은 대상이 아니다');
  assert.equal(r.skipped.delegated, 1); assert.equal(r.skipped.notCollectable, 1);
  const again = await RUN.startRun({ trigger: 'manual' });
  assert.equal(again.ok, false); assert.equal(again.reason, 'busy', '회차는 하나씩');
  await r.done;
  assert.equal(RUN.runnerStatus().running, null);
  assert.ok(!calls.some((c) => c.vc === 'vcS' || c.vc === 'vcOff'), '위임 · 끈 vCenter 에는 로그인하지 않는다');
  const runs = calls.filter((c) => c.kind === 'run');
  assert.ok(!runs.some((c) => c.moref === 'vm-2'), 'Windows VM 에 Linux 공용 계정으로 로그온하지 않는다');
  assert.ok(!runs.some((c) => c.moref === 'vm-4'), 'Tools 가 안 도는 VM 에 시도하지 않는다');
  const w = runs.find((c) => c.moref === 'vm-3');
  assert.equal(w.user, 'Administrator'); assert.equal(w.isWindows, true);
  assert.match(w.files[0], /^C:\\Windows\\Temp\\portal-ossec-[0-9a-f]{16}\.ps1$/, 'Windows 는 파워셸 파일을 함께 올린다');
  assert.equal(runs.find((c) => c.moref === 'vm-1').outMax, RUN.OUT_MAX);
  assert.equal((await rowOf(1)).state, 'ok', '실제 Linux 스크립트 출력이 판정됐다');
  assert.equal((await rowOf(2)).reason, '게스트 계정 없음');
  assert.equal((await rowOf(3)).reason, '게스트 계정 인증 실패');
  assert.equal((await rowOf(4)).reason, 'VMware Tools 응답 없음');
  assert.equal((await rowOf(7)).idStable, false);
  assert.ok(gpuAuthGuard.peekAuthStop({ id: 'vm|vcA|vcA:vm-3', username: 'Administrator', password: 'pw-win' }), '거부는 GPU 폴러와 같은 VM 정지 기록에');
  const last = (await CLI.ossecCall('query', { view: 'runs', scope: null })).runs[0];
  assert.equal(last.done, 5); assert.equal(last.skipped.delegated, 1);
  assert.equal(last.cut, false, '끝까지 돈 회차는 끊긴 회차가 아니다(끝 기록에 halted 없음 — 10회차 C2)');

  // 수동은 정지를 무시하고 한 번 다시 시도 — 이번엔 통과
  authFailFor = new Set(); calls.length = 0;
  const r2 = await RUN.startRun({ trigger: 'manual', targetIds: [`vm|vcA|${IU(3)}`] });
  await r2.done;
  assert.equal(calls.filter((c) => c.kind === 'run').length, 1);
  assert.equal((await rowOf(3)).state, 'ok');
  const t3 = await q('target', { id: `vm|vcA|${IU(3)}` });
  assert.equal(t3.items.find((i) => i.id === 'W-SV-01').result, 'fail');
  assert.equal(gpuAuthGuard.peekAuthStop({ id: 'vm|vcA|vcA:vm-3', username: 'Administrator', password: 'pw-win' }), null, '통하면 정지를 푼다');
});

test('③-2 주기 회차는 인증 정지된 VM 에 로그온하지 않는다', async () => {
  authFailFor = new Set(['vm-3']); calls.length = 0;
  RUN._setRunnerDepsForTest(fakeDeps());
  await (await RUN.startRun({ trigger: 'manual', targetIds: [`vm|vcA|${IU(3)}`] })).done;   // 정지 기록을 만든다
  calls.length = 0;
  await (await RUN.startRun({ trigger: 'schedule', targetIds: [`vm|vcA|${IU(3)}`] })).done;
  assert.equal(calls.filter((c) => c.kind === 'run').length, 0, '정지된 VM 은 주기에 시도하지 않는다');
  assert.match((await rowOf(3)).reason, /재시도 멈춤/);
});

test('④ 회로 차단기 — 같은 계정 거부 3회 뒤 남은 대상은 시도하지 않음', async () => {
  const many = { hosts: [], vms: Array.from({ length: 8 }, (_, i) => ({ ...vm(20 + i), name: `kr-bulk-${i}` })) };
  authFailFor = new Set(many.vms.map((v) => v.id.split(':')[1])); calls.length = 0;
  RUN._setRunnerDepsForTest(fakeDeps({ getSnapshot: () => many }));
  await (await RUN.startRun({ trigger: 'manual' })).done;
  assert.equal(calls.filter((c) => c.kind === 'run').length, 3, '워밍업 중 하나씩 — 3회에서 끊는다');
  const rows = (await q('targets', { q: 'kr-bulk', limit: 500 })).rows;
  // 5회차 R4-L8: vCenter 하나 · 어디서도 안 통함 → 그 vCenter 의 '근거 없음' 정지 — 남은 대상의 사유는 사실대로(계정이 틀렸다고 단정하지 않음)
  assert.equal(rows.filter((r) => /통한 VM 이 없어/.test(r.reason)).length, 5);
});

test('⑧ vCenter 끼리 병렬 — 느린 vCenter 하나가 다른 vCenter 를 기다리게 하지 않는다(루트 \'병렬 + per-vCenter\' · 5축 3-1)', async () => {
  const ids = ['vcP1', 'vcP2', 'vcP3', 'vcP4', 'vcP5'];
  const vcs = ids.map((id) => ({ id, host: `${id}.example`, enabled: true }));
  const vms = ids.flatMap((id, k) => [0, 1].map((j) => ({ ...vm(60 + k * 2 + j), id: `${id}:vm-${60 + k * 2 + j}`, vcenterId: id, name: `par-${id}-${j}`, host: 'esx9' })));
  let active = 0; let peak = 0; const order = [];
  RUN._setRunnerDepsForTest(fakeDeps({
    loadVcenterConfig: () => ({ vcenters: vcs }),
    getSnapshot: () => ({ hosts: [], vms }),
    loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(ids.map((id) => [id, { username: 'root', password: 'pw' }])) }),
    VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() { active += 1; peak = Math.max(peak, active); order.push(this.vc.id); } async logout() { active -= 1; } },
    async runGuestScript(c) { await new Promise((r) => setTimeout(r, c.vc.id === 'vcP1' ? 400 : 50)); throw new Error('Tools 응답 없음 GuestOperations'); },
  }));
  const r = await RUN.startRun({ trigger: 'manual', targetIds: vms.map((v) => `vm|${v.vcenterId}|${v.instanceUuid.toLowerCase()}`) });
  assert.equal(r.ok, true, JSON.stringify(r));
  await r.done;
  assert.equal(RUN.VC_PARALLEL, 4);
  assert.ok(peak >= 2 && peak <= RUN.VC_PARALLEL, `동시 vCenter ${peak}`);
  assert.equal(order.length, ids.length, '모든 vCenter 에 한 번씩 로그인');
  assert.equal(RUN.runnerStatus().last.done, vms.length, '모든 대상의 결과가 들어갔다');
});

test('⑨ 점검 범위 알림 — 온전한 vCenter 만 · 등록부를 못 읽었거나 목록이 비면 보내지 않는다(전부 범위 밖으로 만들지 않게)', async () => {
  const snapOf = (status, extra = {}) => ({ ...SNAP, vcenters: [{ id: 'vcA', status, ...extra }, { id: 'vcS', status: 'ok' }, { id: 'vcOff', status: 'disabled' }] });
  const goneN = async () => (await q('targets', { state: 'gone', limit: 500 })).total;
  // 이 시험만 돌려도 판정할 행이 있게 — vcA 대상 하나를 넣는다(못 읽음이어도 행이다)
  await CLI.ossecCall('run', { phase: 'begin', id: 'rp-seed', trigger: 'manual', actor: 't', planned: 1 });
  await CLI.ossecCall('ingest', { runId: 'rp-seed', target: { id: 'vm|vcA|seed-1', vcenterId: 'vcA', name: 'seed-1', os: 'linux', kind: 'vm' }, failure: { code: 'tools' } });
  const g0 = await goneN();
  // 등록부 읽기 오류 — 마지막으로 읽은 목록이 있어도(로더가 readError 와 함께 준다) 모른다
  RUN._setRunnerDepsForTest(fakeDeps({ loadVcenterConfig: () => ({ vcenters: [{ id: 'vcZ', host: 'z.example' }], readError: 'EACCES' }) }));
  assert.equal(await RUN.reportPresence('rp0'), 0, '등록부 읽기 오류 — 모른다');
  assert.equal(await goneN(), g0, '읽기 오류 중에 범위 밖으로 표시하지 않는다');
  RUN._setRunnerDepsForTest(fakeDeps({ loadVcenterConfig: () => ({ vcenters: [] }) }));
  assert.equal(await RUN.reportPresence('rp0'), 0, '등록된 vCenter 가 없으면 known 도 보내지 않는다');
  assert.equal(await goneN(), g0, '빈 목록으로 전부를 범위 밖으로 만들지 않는다');
  RUN._setRunnerDepsForTest(fakeDeps({ getSnapshot: () => snapOf('unreachable', { stale: true }) }));
  assert.equal(await RUN.reportPresence('rp1'), 2, '수집 실패 vCenter(vcA)는 건너뛰고 위임(vcS) · 끈(vcOff)만');
  RUN._setRunnerDepsForTest(fakeDeps({ getSnapshot: () => snapOf('connected') }));
  assert.equal(await RUN.reportPresence('rp2'), 3);
  const t = (await q('targets', { state: 'gone', limit: 500 })).rows;
  assert.ok(t.every((r) => r.vcenterId !== 'vcA' || !SNAP.vms.some((v) => `vm|vcA|${String(v.instanceUuid).toLowerCase()}` === r.targetId)), '인벤토리에 있는 vcA 대상은 범위 밖이 아니다');
});

test('④-2 같은 게스트 계정이 vCenter 여러 곳에 있어도 회차 하나의 거부는 4번까지(반증 3 — 예전에는 vCenter 마다 3번 · 6곳이면 18번 · 4회차 R3-B: 어디서도 통하지 않으면 서로 다른 vCenter 에서 합 3 + 1)', async () => {
  const ids = ['vcL1', 'vcL2', 'vcL3', 'vcL4', 'vcL5', 'vcL6'];
  const vcs = ids.map((id) => ({ id, host: `${id}.example`, enabled: true }));
  const vms = ids.flatMap((id, k) => [0, 1, 2].map((j) => ({ ...vm(80 + k * 3 + j), id: `${id}:vm-${80 + k * 3 + j}`, vcenterId: id, name: `lock-${id}-${j}`, host: 'esx9' })));
  authFailFor = new Set(vms.map((v) => v.id.split(':')[1])); calls.length = 0;
  RUN._setRunnerDepsForTest(fakeDeps({
    loadVcenterConfig: () => ({ vcenters: vcs }), getSnapshot: () => ({ hosts: [], vms }),
    loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(ids.map((id) => [id, { username: 'svc-guest', password: 'same-pw' }])) }),
  }));
  const r = await RUN.startRun({ trigger: 'manual', targetIds: vms.map((v) => `vm|${v.vcenterId}|${v.instanceUuid.toLowerCase()}`) });
  await r.done;
  assert.equal(calls.filter((c) => c.kind === 'run').length, 4, '계정 하나에 회차 하나의 로그온 거부는 4번(3 + 다른 vCenter 1 — acctGate)');
  const rows = (await q('targets', { q: 'lock-', limit: 500 })).rows;
  assert.equal(rows.length, vms.length, '시도하지 않은 대상도 사유와 함께 남는다');
  assert.equal(rows.filter((x) => /이어져/.test(x.reason)).length, vms.length - 4);
  // 다음 회차(수동이어도)는 30분 동안 그 계정으로 시도하지 않는다 — 회차를 잇달아 눌러도 30분 안 거부는 3번(반증 2차 — 예전에는 회차마다 3번)
  calls.length = 0;
  await (await RUN.startRun({ trigger: 'manual', targetIds: vms.map((v) => `vm|${v.vcenterId}|${v.instanceUuid.toLowerCase()}`) })).done;
  assert.equal(calls.filter((c) => c.kind === 'run').length, 0, '식힘 중');
  calls.length = 0;
  await (await RUN.startRun({ trigger: 'manual', now: () => Date.now() + 31 * 60_000, targetIds: vms.map((v) => `vm|${v.vcenterId}|${v.instanceUuid.toLowerCase()}`) })).done;
  // 12회차(포탈 전체 장부): 예전 기대 '30분 뒤에는 다시 4번까지' → 1. 어디서도 안 통한 끊김(굳은 끊김)이 통함 없이 이어져, 식힘 뒤 수동은 한 번 시도하고 거부면 바로 다시 끊는다
  assert.equal(calls.filter((c) => c.kind === 'run').length, 1, '30분 뒤 수동은 한 번 시도 — 거부면 다시 끊김(굳은 끊김이 이어짐)');
  authFailFor = new Set();
});

test('⑩ 운영 길 회차 도중 길이 바뀌면 — 게스트 스크립트를 새로 넣지 않고, 돌던 일꾼이 다 끝난 뒤 회차가 끝난다(5축 N1 · 반증 3b-1)', async () => {
  const ids = ['vcQ1', 'vcQ2', 'vcQ3', 'vcQ4', 'vcQ5'];
  const vcs = ids.map((id) => ({ id, host: `${id}.example`, enabled: true }));
  const vms = ids.flatMap((id, k) => [0, 1, 2].map((j) => ({ ...vm(80 + k * 3 + j), id: `${id}:vm-${80 + k * 3 + j}`, vcenterId: id, name: `q-${id}-${j}`, host: 'esx9' })));
  let inflight = 0; let switched = false; let startedAfter = 0; let total = 0; let loggedOutWhileBusy = 0;
  const busy = new Map();
  RUN._setRunnerDepsForTest(fakeDeps({
    loadVcenterConfig: () => ({ vcenters: vcs }),
    getSnapshot: () => ({ hosts: [], vms }),
    // vCenter 마다 다른 계정 — 같은 계정은 첫 성공 전까지 vCenter 를 통틀어 한 번에 하나라(계정 문) 병렬 일꾼이 생기지 않는다
    loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(ids.map((id) => [id, { username: 'root', password: `pw-${id}` }])) }),
    // vcQ2 는 로그인이 느리다(고RTT) — 로그인 중에 길이 바뀌면 그 vCenter 의 첫 대상은 결과 저장 전이라 '게스트 실행 바로 앞' 확인만이 막는다
    VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() { if (this.vc.id === 'vcQ2') await new Promise((r) => setTimeout(r, 40)); } async logout() { if (busy.get(this.vc.id)) loggedOutWhileBusy += 1; } },
    async runGuestScript(c) {
      total += 1; if (switched) startedAfter += 1;
      inflight += 1; busy.set(c.vc.id, (busy.get(c.vc.id) || 0) + 1);
      try {
        const first = total === 1;
        if (first) {
          // 다른 vCenter 의 일꾼들이 게스트 실행에 들어간 뒤(20ms) 데이터 원천이 바뀌고, 100ms 에 되돌아온다 — 멈춘 회차는 그래도 결과를 넣지 않아야 한다
          setTimeout(() => { OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'systemd', reason: '' })); switched = true; }, 20);
          setTimeout(() => { OSSEC_MODE._setOssecModeForTest(PIN_CHILD); }, 100);
        }
        await new Promise((r) => setTimeout(r, first ? 60 : 150));
        throw new Error('Tools 응답 없음 GuestOperations');
      } finally { inflight -= 1; busy.set(c.vc.id, busy.get(c.vc.id) - 1); }
    },
  }));
  let r; const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
  try {
    r = await RUN.startRun({ trigger: 'manual', targetIds: vms.map((v) => `vm|${v.vcenterId}|${v.instanceUuid.toLowerCase()}`) });
    assert.equal(r.ok, true, JSON.stringify(r));
    await r.done;
    assert.equal(inflight, 0, '회차가 끝났다고 할 때 돌던 게스트 실행이 남아 있지 않다');
  } finally { console.warn = ow; OSSEC_MODE._setOssecModeForTest(PIN_CHILD); }
  assert.equal(startedAfter, 0, `길이 바뀐 뒤 게스트 스크립트를 새로 넣지 않는다(바뀐 뒤 ${startedAfter}번)`);
  assert.ok(total >= 2, `시험이 뜻대로 — 바뀌기 전에 돌던 일꾼이 여럿(${total})`);
  assert.ok(total < vms.length, `남은 대상을 돌지 않았다(${total}/${vms.length})`);
  assert.equal(loggedOutWhileBusy, 0, '게스트 실행 중인 vCenter 세션을 로그아웃하지 않는다');
  assert.equal(RUN.runnerStatus().running, null);
  assert.equal(RUN.runnerStatus().last.done, 0, '멈춘 뒤의 결과는 넣지 않았다(길이 되돌아와도)');
  assert.ok(warns.some((m) => /데이터 원천이 바뀌어 멈췄습니다/.test(m)), warns.join('\n'));
  assert.equal(warns.filter((m) => /뜻밖의 오류/.test(m)).length, 0, '멈춘 뒤 끝난 게스트 오류를 뜻밖의 오류로 세지 않는다');
  const runs = (await CLI.ossecCall('query', { view: 'runs', scope: { vcenters: null } })).runs;
  const mine = runs.find((x) => x.id === r.runId);
  assert.ok(mine?.finished && /데이터 원천이 바뀌어/.test(mine.note), '끝 기록은 시작한 서비스에');
  assert.equal(mine.cut, true, '멈춘 회차는 끝 기록에 halted — 서비스가 끊긴 회차로 적는다(10회차 C2 · 주기면 그 슬롯을 한 번 더)');
  assert.doesNotMatch(mine.note, /뜻밖의 오류/);
});

test('⑦ 데모 — 게스트에 접속하지 않고 같은 길로 채운다', async () => {
  calls.length = 0;
  RUN._setRunnerDepsForTest(fakeDeps({ isMockMode: () => true }));
  await (await RUN.startRun({ trigger: 'manual' })).done;
  assert.equal(calls.length, 0, '로그인 · 실행 없음');
  const ov = await CLI.ossecCall('query', { view: 'overview', scope: null });
  assert.ok(ov.totals.targets >= 5, JSON.stringify(ov.totals));
});

test('⑦ 주기 슬롯은 포탈 시각(PORTAL_TZ_OFFSET_MIN) — 540 을 박지 않는다', async () => {
  const src = fs.readFileSync(new URL('../src/ossec/runner.js', import.meta.url), 'utf8');
  // 10회차 C2: 주기 판정 인자를 한 객체(sched — recentScheduled 를 함께)로 scheduleDue · nextScheduledAt 에 넘긴다(시험이 계약 꼴의 가짜로 바꾸게 deps 경유) — 시각은 그대로 DAY_OFFSET_MIN
  assert.match(src, /const sched = \{[^}]*tzOffsetMin: DAY_OFFSET_MIN[^}]*\};\n\s*if \(!deps\.scheduleDue\(cfg, sched\)\)/);
  assert.match(src, /deps\.nextScheduledAt\(cfg, sched\)/);
  const CFGM = await import('../src/ossec/config.js');
  const cfg = CFGM.normalizeConfig({ enabled: true, schedule: { weekday: 2, hour: 2 } });
  const tueUtc2 = Date.UTC(2026, 11, 8, 2, 5);   // 화요일 02:05 UTC
  assert.equal(CFGM.scheduleDue(cfg, { now: tueUtc2, lastScheduledAt: null, tzOffsetMin: 0 }), true);
  assert.equal(CFGM.scheduleDue(cfg, { now: tueUtc2, lastScheduledAt: Date.UTC(2026, 11, 8, 2, 0), tzOffsetMin: 0 }), false, 'UTC 현장은 UTC 02시 슬롯');
  assert.equal(CFGM.scheduleDue(cfg, { now: Date.UTC(2026, 11, 7, 17, 5), lastScheduledAt: Date.UTC(2026, 11, 1, 17, 0), tzOffsetMin: 540 }), true, '한국 화요일 02:05 = UTC 월요일 17:05');
});

// 끝에 둔다 — 회차 끝의 점검 범위 알림이 다른 시험의 대상을 범위 밖으로 바꾼다(전체 현황 수를 보는 ⑦ 데모 시험보다 뒤)
test('⑪ 멈춘 회차에서도 게스트 계정 거부는 기록한다 · 뜻밖의 오류는 그 대상만 실패로 두고 계속 · 로그에 남긴다(반증 3c-1 · 3c-3 · 3c-4)', async () => {
  // ⓐ 멈춘 뒤 도착한 계정 거부 — VM 정지 기록이 남아야 다음 주기 회차가 그 계정으로 다시 시도하지 않는다(계정 잠금 규칙)
  const ids = ['vcR1', 'vcR2'];
  const vcs = ids.map((id) => ({ id, host: `${id}.example`, enabled: true }));
  const vms = [{ ...vm(120), id: 'vcR1:vm-120', vcenterId: 'vcR1', name: 'r-1', host: 'esx9' }, { ...vm(121), id: 'vcR2:vm-121', vcenterId: 'vcR2', name: 'r-2', host: 'esx9' }];
  RUN._setRunnerDepsForTest(fakeDeps({
    loadVcenterConfig: () => ({ vcenters: vcs }),
    getSnapshot: () => ({ hosts: [], vms }),
    loadGpuGuestSettings: () => ({ vcenters: { vcR1: { username: 'root', password: 'pw-r1' }, vcR2: { username: 'root', password: 'pw-r2' } } }),
    VimSoapClient: class { constructor(vc) { this.vc = vc; } async login() { if (this.vc.id === 'vcR2') await new Promise((r) => setTimeout(r, 40)); } async logout() {} },
    async runGuestScript() {
      setTimeout(() => { OSSEC_MODE._setOssecModeForTest(() => ({ mode: 'systemd', reason: '' })); }, 20);   // vcR2 의 늦은 로그인 뒤 확인이 멈춤 표지를 세운다
      await new Promise((r) => setTimeout(r, 100));
      const e = new Error('게스트 로그인 실패: InvalidGuestLogin'); e.guestAuth = true; e.authFailed = true; throw e;
    },
  }));
  const stopDev = { id: 'vm|vcR1|vcR1:vm-120', username: 'root', password: 'pw-r1' };
  gpuAuthGuard.clearAuthStop(stopDev.id);
  try {
    const r = await RUN.startRun({ trigger: 'manual', targetIds: vms.map((v) => `vm|${v.vcenterId}|${v.instanceUuid.toLowerCase()}`) });
    await r.done;
  } finally { OSSEC_MODE._setOssecModeForTest(PIN_CHILD); }
  assert.ok(gpuAuthGuard.peekAuthStop(stopDev), '멈춘 회차에서도 거부된 VM 의 정지 기록이 남는다');
  gpuAuthGuard.clearAuthStop(stopDev.id);

  // ⓑ 대상 하나의 뜻밖의 오류(TypeError) — 회차를 멈추지 않고 그 대상만 'error', 나머지는 결과가 들어간다 · 로그에 스택
  const ids2 = ['vcU1', 'vcU2'];
  const vms2 = ids2.flatMap((id, k) => [0, 1].map((j) => ({ ...vm(130 + k * 2 + j), id: `${id}:vm-${130 + k * 2 + j}`, vcenterId: id, name: `u-${id}-${j}`, host: 'esx9' })));
  const bad = vms2[0].id;
  RUN._setRunnerDepsForTest(fakeDeps({
    loadVcenterConfig: () => ({ vcenters: ids2.map((id) => ({ id, host: `${id}.example`, enabled: true })) }),
    getSnapshot: () => ({ hosts: [], vms: vms2 }),
    loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(ids2.map((id) => [id, { username: 'root', password: `pw-${id}` }])) }),
    resolveVmCreds: (g, vcId, vmId, isWin) => { if (vmId === bad) throw new TypeError('뜻밖의 오류(시험)'); return resolveVmCreds(g, vcId, vmId, isWin); },
    async runGuestScript() { throw new Error('Tools 응답 없음 GuestOperations'); },
  }));
  const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
  let r2;
  try {
    r2 = await RUN.startRun({ trigger: 'manual', targetIds: vms2.map((v) => `vm|${v.vcenterId}|${v.instanceUuid.toLowerCase()}`) });
    await r2.done;
  } finally { console.warn = ow; }
  assert.equal(RUN.runnerStatus().last.done, vms2.length, '모든 대상의 결과가 들어갔다(뜻밖의 오류 대상은 error)');
  assert.ok(warns.some((m) => /뜻밖의 오류\(1번째/.test(m) && /TypeError/.test(m)), warns.join('\n'));
  const runs = (await CLI.ossecCall('query', { view: 'runs', scope: { vcenters: null } })).runs;
  assert.match(runs.find((x) => x.id === r2.runId).note, /뜻밖의 오류 1건/);

  // ⓒ vCenter 단위의 뜻밖의 오류 — 그 vCenter 만 멈추고 다른 vCenter 는 계속 · 노트는 '6시간 상한' 이 아니라 뜻밖의 오류로(반증 3d-1)
  RUN._setRunnerDepsForTest(fakeDeps({
    loadVcenterConfig: () => ({ vcenters: ids2.map((id) => ({ id, host: `${id}.example`, enabled: true })) }),
    getSnapshot: () => ({ hosts: [], vms: vms2 }),
    loadGpuGuestSettings: () => ({ vcenters: Object.fromEntries(ids2.map((id) => [id, { username: 'root', password: `pw-${id}` }])) }),
    VimSoapClient: class { constructor(vc) { if (vc.id === 'vcU2') throw new TypeError('클라이언트 생성 실패(시험)'); this.vc = vc; } async login() {} async logout() {} },
    async runGuestScript() { throw new Error('Tools 응답 없음 GuestOperations'); },
  }));
  const w3 = []; console.warn = (m) => w3.push(String(m));
  let r3;
  try {
    r3 = await RUN.startRun({ trigger: 'manual', targetIds: vms2.map((v) => `vm|${v.vcenterId}|${v.instanceUuid.toLowerCase()}`) });
    await r3.done;
  } finally { console.warn = ow; }
  assert.equal(RUN.runnerStatus().last.done, 2, 'vcU1 의 대상은 결과가 들어갔다(다른 vCenter 는 계속)');
  const n3 = (await CLI.ossecCall('query', { view: 'runs', scope: { vcenters: null } })).runs.find((x) => x.id === r3.runId).note;
  assert.match(n3, /뜻밖의 오류로 vCenter 1곳의 남은 대상을 돌지 못했습니다/);
  assert.doesNotMatch(n3, /6시간/, '상한이라고 적지 않는다');
});

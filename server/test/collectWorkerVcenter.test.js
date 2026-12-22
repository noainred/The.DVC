/**
 * 수집 작업자 1단계(설계 docs/design/multi-process) — vCenter 수집을 작업자에게 맡기는 경로의 끝-끝 회귀.
 * **실제 수집 함수**(collectFromVCenter)가 **실제 작업자 프로세스** 안에서 가짜 vCenter(test/_fakeVcenter.js)에 붙는다.
 *
 * 고정하는 것:
 *  - 작업자가 수집한 결과가 포탈 안에서 수집한 것과 같다 · vCenter 마다 맡은 작업자가 정해지고 그대로 유지된다.
 *  - 적재는 포탈이: vCenter 정보는 '직접 읽은 것'(source local)으로, 구성 캐시 상태 줄은 작업자 이름과 함께 각 상태 함수에 보인다.
 *  - 인증 실패 판정(isVcAuthError)이 통로를 건너도 산다(주기 수집 정지의 근거 — 계정 잠금 방지).
 *  - 시한(collectWithDeadline)이 작업자의 요청을 실제로 끊고, 작업자는 죽지 않는다.
 *  - 수집 도중 작업자가 죽으면 그 주기는 실패(WORKER_GONE — 포탈이 대신 수집하지 않는다) · 다시 뜬 뒤 다음 주기는 된다.
 *  - 작업자가 멈추면(계속 죽음) 포탈이 직접 수집으로 되돌아간다 — 그때 vCenter 에 가는 수집은 한 번이다(겹치지 않는다).
 *  - 끄면 작업자가 끝난 뒤에 풀리고 그 뒤 수집은 포탈이 한다 · 코어가 모자라면 켜지 않는다 · 설정을 못 읽으면 꺼진 것으로 본다.
 *  - 작업자는 설정 폴더에 아무것도 쓰지 않는다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cwv-'));
process.env.CONFIG_DIR = DIR;
process.env.DATA_SOURCE = 'live';
process.env.SSRF_ALLOW_LOOPBACK = 'true';
process.env.AUTH_ENABLED = 'false';

const { startFakeVcenter, vcOf, fault } = await import('./_fakeVcenter.js');
const { collectFromVCenter, isVcAuthError } = await import('../src/vcenter/restClient.js');
const { collectWithDeadline } = await import('../src/store.js');
const { createSupervisor } = await import('../src/collectWorker/supervisor.js');
const { CALM_PING, CALM_BOOT } = await import('./_collectWorkerPing.js');
const disp = await import('../src/collectWorker/vcenterDispatch.js');
const { getVcInfo } = await import('../src/vcinfo/collect.js');
const { hostCfgStatus } = await import('../src/hostcfg/cache.js');
const { vmCfgStatus } = await import('../src/vmcfg/cache.js');
const { autoVcWorkerCount, planAssignment } = await import('../src/collectWorker/assign.js');
const settings = await import('../src/collectWorker/settings.js');

const keepAlive = setInterval(() => {}, 1_000);
const quiet = { warn() {}, error() {}, log() {} };
const fakes = [];
const fake = async (o) => { const f = await startFakeVcenter(o); fakes.push(f); return f; };
let sup = null;
const allSups = [];
after(async () => {
  clearInterval(keepAlive);
  for (const s of new Set([sup, ...allSups])) { try { await s?.shutdown(); } catch { /* */ } }
  disp._setVcenterDispatchDepsForTest(null);
  for (const f of fakes) await f.close();
  try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});
// 기다림의 상한은 실패를 가르는 데만 쓴다(정상이면 곧 풀린다) — 바쁜 러너에서는 작업자 기동 · 수집 모듈 싣기만 수십 초 걸린다(2026-12-19 굶김 재현: 8초에 실패).
const until = async (fn, ms = 60_000) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('시간 안에 조건이 되지 않았습니다'); await new Promise((r) => setTimeout(r, 25)); } };
const names = (d) => ({ vc: d.vcenter.id, status: d.vcenter.status, version: d.vcenter.version, hosts: d.hosts.map((h) => h.name), vms: d.vms.map((v) => v.name) });
/** 시험용 구성: 실제 감독(빠른 간격) · 설정은 인자 · 코어 16. */
const setup = (cfg, over = {}) => {
  // 감시 간격은 넉넉히(재점검 동시성 4: pingMs 200 × 3번 = 600ms — 부하 때 첫 일의 수집 모듈 싣기(65개)가 그보다 길면 감시가 멀쩡한 작업자를 SIGKILL 해 시험이 흔들렸다.
  //   2026-12-19 에 2초 × 3 도 CALM_PING 으로 — 까닭은 _collectWorkerPing.js · 걸림 감시 자체는 collectWorkerSupervisor 가 손으로 돌려 본다).
  //   만든 감독은 모두 after 에서 끝낸다(실패한 시험이 작업자를 남겨 파일이 시한까지 붙잡히지 않게).
  //   기동 · 준비 대기도 넉넉히(CALM_BOOT — 굶긴 상태에서 기동이 배분의 5초를 넘어 '준비되지 않았습니다' 로 실패했다 · 2026-12-19).
  sup = createSupervisor({ log: quiet, backoffMinMs: 40, ...CALM_PING, ...CALM_BOOT, ...over }); allSups.push(sup);
  disp._setVcenterDispatchDepsForTest({ sup, settings: () => ({ vcenter: cfg }), cores: () => 16, gpuForced: () => false, ...CALM_BOOT });
  return sup;
};

test('계산 — 코어 수에서 작업자 수 · 배정은 그대로 두고 새 대상만 가벼운 쪽에 · 고정이 먼저', () => {
  assert.deepEqual([2, 4, 8, 12, 16, 64].map((c) => autoVcWorkerCount(c, 30)), [0, 1, 2, 3, 4, 4]);
  assert.equal(autoVcWorkerCount(16, 2), 2, '대상 수를 넘지 않는다');
  assert.equal(autoVcWorkerCount(NaN, 5), 0);
  const w = { a: 100, b: 90, c: 10, d: 5 };
  const first = planAssignment({ ids: ['a', 'b', 'c', 'd'], weightOf: (id) => w[id], workers: ['vc-1', 'vc-2'] });
  assert.deepEqual([...first], [['a', 'vc-1'], ['b', 'vc-2'], ['c', 'vc-2'], ['d', 'vc-1']]);
  const next = planAssignment({ ids: ['a', 'b', 'c', 'd', 'e'], weightOf: (id) => (id === 'e' ? 500 : w[id]), workers: ['vc-1', 'vc-2'], prev: first });
  for (const id of ['a', 'b', 'c', 'd']) assert.equal(next.get(id), first.get(id), '이미 맡은 작업자는 그대로');
  const pinned = planAssignment({ ids: ['a', 'b'], workers: ['vc-1', 'vc-2'], pins: { a: 'vc-2', b: 'vc-9' }, prev: first });
  assert.equal(pinned.get('a'), 'vc-2');
  assert.ok(['vc-1', 'vc-2'].includes(pinned.get('b')), '없는 작업자로 고정한 것은 무시');
  assert.equal(planAssignment({ ids: ['a'], workers: [] }).size, 0);
  const fresh = planAssignment({ ids: ['a', 'b', 'c', 'd'], weightOf: (id) => w[id], workers: ['vc-1', 'vc-2'], prev: new Map([['a', 'vc-2'], ['b', 'vc-2'], ['c', 'vc-2'], ['d', 'vc-2']]), fresh: true });
  assert.deepEqual([...fresh], [...first], '다시 배정은 처음부터');
});

test('작업자가 수집한 결과는 포탈 안에서 수집한 것과 같다 · vCenter 마다 작업자가 정해지고 유지된다', async () => {
  const fa = await fake({ tag: 'a', hosts: 2, vms: 5 }); const fb = await fake({ tag: 'b', hosts: 1, vms: 3 }); const fc = await fake({ tag: 'c', hosts: 1, vms: 1 });
  const vcs = [vcOf(fa, 'vc-a'), vcOf(fb, 'vc-b'), vcOf(fc, 'vc-c'), { id: 'vc-site', host: 'x', collectMode: 'site' }, { id: 'vc-off', host: 'x', enabled: false }, { id: 'vc-maint', host: 'x', maintenance: true }];
  const direct = names(await collectFromVCenter(vcs[0]));
  setup({ enabled: true, count: 2, pins: {} });
  assert.deepEqual(await disp.syncVcenterWorkers(vcs, { weightOf: (id) => ({ 'vc-a': 5, 'vc-b': 3, 'vc-c': 1 }[id]) }), { enabled: true, reason: '' });
  const st0 = disp.vcenterWorkerStatus();
  assert.deepEqual(st0.assign.map((a) => [a.id, a.worker]), [['vc-a', 'vc-1'], ['vc-b', 'vc-2'], ['vc-c', 'vc-2']], '위임 · 꺼짐 · 점검중은 배정하지 않는다');
  const before = fa.st.inventory;
  const viaWorker = names(await disp.collectVcenter(vcs[0]));
  assert.deepEqual(viaWorker, direct);
  assert.equal(fa.st.inventory, before + 1, 'vCenter 에 간 수집은 한 번');
  assert.deepEqual(names(await disp.collectVcenter(vcs[1])).vms, ['vm-b-1', 'vm-b-2', 'vm-b-3'], '다른 vCenter 의 값이 섞이지 않는다');
  await disp.syncVcenterWorkers(vcs);
  assert.deepEqual(disp.vcenterWorkerStatus().assign.map((a) => [a.id, a.worker]), st0.assign.map((a) => [a.id, a.worker]), '다음 주기에도 같은 작업자');
  const st = disp.vcenterWorkerStatus();
  assert.deepEqual(st.workers.map((w) => [w.name, w.state, w.assigned]), [['vc-1', 'ready', 1], ['vc-2', 'ready', 2]]);
  const a = st.assign.find((x) => x.id === 'vc-a');
  assert.deepEqual({ via: a.via, err: a.lastError }, { via: 'worker', err: null });
  assert.ok(a.lastOkAt > 0 && a.lastMs >= 0);
  assert.ok(!JSON.stringify(st).includes('pw-vc-'), '상태에 자격증명이 없다');
  // 적재는 포탈이 — vCenter 정보는 직접 읽은 것으로, 상태 줄은 작업자 이름과 함께.
  assert.equal(getVcInfo('vc-a')?.source, 'local');
  const row = hostCfgStatus().vcenters.find((v) => v.vcenterId === 'vc-a');
  assert.equal(row?.worker, 'vc-1');
  assert.equal(vmCfgStatus().vcenters.find((v) => v.vcenterId === 'vc-b')?.worker, 'vc-2');
  assert.deepEqual(fs.readdirSync(DIR), [], '작업자도 포탈도 이 경로에서 설정 폴더에 쓰지 않는다');
  await sup.shutdown();
});

test('인증 실패 — 판정이 통로를 건너도 산다(주기 수집 정지의 근거) · REST 로 다시 로그인하지 않는다', async () => {
  const f = await fake({ tag: 'z', login: () => [500, fault('Cannot complete login due to an incorrect user name or password.', 'InvalidLogin')] });
  const vc = vcOf(f, 'vc-z');
  const inProc = await collectFromVCenter(vc).then(() => null, (e) => e);
  assert.equal(isVcAuthError(inProc), true, '전제: 포탈 안 수집에서 인증 실패로 판정');
  setup({ enabled: true, count: 1, pins: {} });
  await disp.syncVcenterWorkers([vc]);
  const rest0 = f.st.rest;
  const err = await disp.collectVcenter(vc).then(() => null, (e) => e);
  assert.ok(err instanceof Error);
  assert.equal(isVcAuthError(err), true);
  assert.equal(err.message, inProc.message);
  assert.equal(f.st.rest, rest0, '인증 실패는 REST 로 폴백하지 않는다(로그인 2회 → 계정 잠금)');
  assert.match(disp.vcenterWorkerStatus().assign[0].lastError, /incorrect user name/);
  assert.equal(sup.get('vc-1').restarts, 0, '일의 오류는 작업자를 죽이지 않는다');
  await sup.shutdown();
});

test('시한 — collectWithDeadline 이 작업자의 요청을 실제로 끊고, 작업자는 그대로 산다', async () => {
  const f = await fake({ tag: 'h', hang: true });
  // 요청별 시한(vc.timeoutMs)은 길게 — 짧으면(5초) 작업자가 끊지 않아도 그 시한이 요청을 끊어 아래 '끊김' 이 거짓으로 맞는다(변이 확인 2026-12-19).
  const vc = { ...vcOf(f, 'vc-h'), timeoutMs: 120_000 };
  setup({ enabled: true, count: 1, pins: {} });
  await disp.syncVcenterWorkers([vc]);
  try {
    // 작업자가 준비된 뒤에 잰다(점검 C10: 부하가 걸린 기계에서는 시한 안에 작업자가 뜨지 못해 요청이 나가기도 전에 시한이 지났다 — 그러면 '끊긴 요청' 을 영영 기다렸다).
    await until(() => sup.get('vc-1')?.state === 'ready');
    // '요청을 끊는다' 는 시한 안에 요청이 나가야 볼 수 있다 — 바쁜 기계에서는 시한(1.5초) 안에 요청이 못 나가기도 한다(2026-12-19 굶김 재현:
    //   요청이 나가지 않아 끊김을 영영 기다렸다). 그런 회차는 더 긴 시한으로 다시 한다. 나간 요청은 반드시 끊겨야 한다(약하게 하지 않는다).
    //   회차마다 같은 작업자에 수집 하나를 더 맡겨 울타리로 쓴다 — 통로는 차례를 지키므로 그 답이 오면 앞 일의 중단은 처리됐다.
    let sentAndCut = false;
    for (const ms of [1_500, 6_000, 20_000]) {
      const inv0 = f.st.inventory; const ab0 = f.st.aborted;
      f.opts.hang = true;
      await assert.rejects(collectWithDeadline(vc, ms, disp.collectVcenter), /데드라인 초과/);
      f.opts.hang = false;
      assert.equal((await disp.collectVcenter(vc)).vms.length, 2, '울타리 수집');
      if (f.st.inventory - inv0 >= 2) {                                // 시한 걸린 요청이 나갔다(+ 울타리 1)
        await until(() => f.st.aborted > ab0, 30_000);                 // 가짜 vCenter 가 답하기 전에 연결이 끊겼다 = 작업자가 요청을 끊었다(요청별 시한 120초보다 훨씬 전)
        sentAndCut = true; break;
      }
    }
    assert.ok(sentAndCut, '20초 시한에도 요청이 나가지 않았다');
    assert.deepEqual({ state: sup.get('vc-1').state, restarts: sup.get('vc-1').restarts, inflight: sup.get('vc-1').inflight }, { state: 'ready', restarts: 0, inflight: 0 });
    f.opts.hang = false;
    assert.equal((await disp.collectVcenter(vc)).vms.length, 2, '같은 작업자가 다음 수집을 한다');
  } finally { f.opts.hang = false; await sup.shutdown(); }
});

test('수집 도중 작업자가 죽으면 — 그 주기는 실패(포탈이 대신 수집하지 않는다) · 다시 뜬 뒤 다음 주기는 된다', async () => {
  // 인벤토리에 답하지 않는다(hang) — 1.5초 늦추기(slowMs)는 바쁜 기계에서 죽이기 전에 답이 와 수집이 끝나 버렸다(죽일 창이 시간에 달려 있었다).
  const f = await fake({ tag: 'k', hang: true });
  const vc = vcOf(f, 'vc-k');
  setup({ enabled: true, count: 1, pins: {} });
  await disp.syncVcenterWorkers([vc]);
  const p = disp.collectVcenter(vc);
  await until(() => f.st.inventory >= 1);
  process.kill(sup.get('vc-1').pid, 'SIGKILL');
  const err = await p.then(() => null, (e) => e);
  assert.equal(err?.code, 'WORKER_GONE');
  assert.equal(f.st.inventory, 1, '포탈이 같은 주기에 대신 수집하지 않는다(다시 뜨는 중에는 겹칠 수 있다)');
  f.opts.hang = false;
  // 다시 띄우기를 기다리는 동안의 수집은 기다리지 않고 '작업자 장애' 로 돌아온다(수집 주기 전체를 붙잡지 않는다 — 재점검 N6) · vCenter 에 가지 않는다 · 유예 안이다
  if (sup.get('vc-1').state === 'backoff') {
    const e2 = await disp.collectVcenter(vc).then(() => null, (e) => e);
    assert.deepEqual({ code: e2?.code, grace: disp.isWorkerFaultWithinGrace(e2) }, { code: 'WORKER_UNAVAILABLE', grace: true });
    assert.equal(f.st.inventory, 1);
  }
  await until(() => sup.get('vc-1').state === 'ready');
  assert.equal((await disp.collectVcenter(vc)).vms.length, 2);
  assert.equal(sup.get('vc-1').restarts, 1);
  await sup.shutdown();
});

test('작업자가 멈추면(계속 죽음) 포탈이 직접 수집한다 — vCenter 에 가는 수집은 한 번', async () => {
  const f = await fake({ tag: 's', slowMs: 300 });
  const vc = vcOf(f, 'vc-s');
  setup({ enabled: true, count: 1, pins: {} }, { haltAfter: 2, backoffMinMs: 20 });
  await disp.syncVcenterWorkers([vc]);
  for (let i = 0; i < 2; i += 1) {
    await until(() => sup.get('vc-1').state === 'ready');   // 다시 띄우기 대기 중의 수집은 곧바로 돌아온다 — 준비된 뒤에 맡긴다
    const p = disp.collectVcenter(vc).catch((e) => e);
    await until(() => sup.get('vc-1').state === 'ready' && sup.get('vc-1').inflight === 1);
    process.kill(sup.get('vc-1').pid, 'SIGKILL');
    await p;
  }
  await until(() => sup.get('vc-1').state === 'halted');
  f.opts.slowMs = 0;
  const before = f.st.inventory;
  const data = await disp.collectVcenter(vc);
  assert.deepEqual(names(data).vms, ['vm-s-1', 'vm-s-2']);
  assert.equal(f.st.inventory, before + 1, '한 번만(작업자는 끝난 것이 확정이다)');
  const a = disp.vcenterWorkerStatus().assign[0];
  assert.equal(a.via, 'portal');
  assert.ok(a.fallbackAt > 0 && /멈춰 있습니다/.test(a.fallbackReason));
  await disp.syncVcenterWorkers([vc]);
  assert.equal(sup.get('vc-1').state, 'halted', '주기마다의 맞추기가 멈춘 작업자를 다시 띄우지 않는다');
  assert.equal(sup.resume('vc-1'), true);
  await until(() => sup.get('vc-1').state === 'ready');
  await disp.collectVcenter(vc);
  assert.equal(disp.vcenterWorkerStatus().assign[0].via, 'worker', '다시 시도하면 작업자가 다시 맡는다');
  await sup.shutdown();
});

test('끄기 · 코어 부족 · 설정 못 읽음 — 작업자가 끝난 뒤에 풀리고 그 뒤는 포탈이 수집한다', async () => {
  const f = await fake({ tag: 'd' });
  const vc = vcOf(f, 'vc-d');
  const cfg = { enabled: true, count: 0, pins: {} };
  let cores = 16; let readError = false;
  sup = createSupervisor({ log: quiet, backoffMinMs: 40, ...CALM_PING, ...CALM_BOOT }); allSups.push(sup);
  disp._setVcenterDispatchDepsForTest({ sup, settings: () => ({ vcenter: cfg, ...(readError ? { readError: true } : {}) }), cores: () => cores, gpuForced: () => false, ...CALM_BOOT });
  await disp.syncVcenterWorkers([vc]);
  await disp.collectVcenter(vc);
  const pid = sup.get('vc-1').pid;
  assert.ok(pid > 0);
  cfg.enabled = false;
  assert.deepEqual(await disp.syncVcenterWorkers([vc]), { enabled: false, reason: '꺼짐' });
  assert.throws(() => process.kill(pid, 0), /ESRCH/, '맞추기가 풀렸을 때 작업자는 이미 끝나 있다');
  assert.equal((await disp.collectVcenter(vc)).vms.length, 2);
  assert.equal(disp.vcenterWorkerStatus().workers.length, 0);
  cfg.enabled = true; cores = 2;
  const low = await disp.syncVcenterWorkers([vc]);
  assert.equal(low.enabled, false);
  assert.match(low.reason, /코어\(2개\)/);
  cores = 16; cfg.enabled = false; readError = true;
  assert.match((await disp.syncVcenterWorkers([vc])).reason, /읽지 못해 꺼진 것으로/);
  cfg.enabled = true; readError = false;
  assert.equal((await disp.syncVcenterWorkers([])).reason, '수집할 vCenter 가 없습니다');
  await sup.shutdown();
});

test('설정 파일 — 기본은 꺼짐 · 아는 칸 · 범위만 · 손상은 보존하고 꺼진 상태로', () => {
  settings._resetCollectWorkerSettingsCache();
  assert.deepEqual(settings.loadCollectWorkerSettings().vcenter, { enabled: false, count: 0, pins: {}, rev: 0 });
  const saved = settings.saveCollectWorkerSettings({ vcenter: { enabled: true, count: 3, pins: { 'vc-a': 'vc-2', 'vc-b': 'bmc-1', '': 'vc-1', 'vc-c': 'vc-17' }, extra: 1 }, other: 1 });
  assert.deepEqual(saved, { vcenter: { enabled: true, count: 3, pins: { 'vc-a': 'vc-2' }, rev: settings.ENABLE_REV } });
  assert.equal((fs.statSync(path.join(DIR, 'collect-workers.json')).mode & 0o777), 0o600);
  for (const bad of [-1, 17, 2.5, 'x']) assert.equal(settings.saveCollectWorkerSettings({ vcenter: { count: bad } }).vcenter.count, 3, `count ${bad} 는 버린다`);
  assert.equal(settings.saveCollectWorkerSettings({ vcenter: { count: '' } }).vcenter.count, 3, '빈 값은 미지정');
  assert.equal(settings.saveCollectWorkerSettings({ vcenter: { enabled: false } }).vcenter.count, 3, '주지 않은 칸은 그대로');
  fs.writeFileSync(path.join(DIR, 'collect-workers.json'), '{ 손상');
  settings._resetCollectWorkerSettingsCache();
  const orig = console.warn; console.warn = () => {};
  try { assert.equal(settings.loadCollectWorkerSettings().vcenter.enabled, false); } finally { console.warn = orig; }
  assert.ok(fs.readdirSync(DIR).some((n) => n.startsWith('collect-workers.json.corrupt.')), '손상본을 보존한다');
  for (const n of fs.readdirSync(DIR)) fs.rmSync(path.join(DIR, n), { force: true });
  settings._resetCollectWorkerSettingsCache();
});

/**
 * 수집 작업자 관리 API(routes/admin/collectWorkers.js) · 조회 본문(collectWorker/statusView.js) · 넘기기 확인(vcenterDispatch.js '넘기기는 확인한 뒤에 굳힌다').
 *
 * 고정하는 것:
 *  - 권한: 조회 = 관리자 ∧ 전체 범위 · 쓰기(켜고 끄기 · 작업자 수 · 고정 · 다시 배정 · 다시 시도) = 설정 소유자 등급. 쓰기는 감사에 남는다.
 *  - 응답에 vCenter 주소 · 계정 · 비밀번호 · 설정 폴더 경로가 없다.
 *  - 입력: enabled 는 불리언만 · 작업자 수는 정수만(글자 · 빈 값 · 범위 밖 400 — `Number('') === 0` 이 '자동' 으로 저장되지 않는다) · 보낸 칸만 바뀐다(고정 목록은 /pin 만).
 *  - 켤 수 없으면(코어 4개 미만 · 대상 없음 · 메모리) 저장하지 않고 409 — 끄기는 언제나 된다.
 *  - 설정 파일을 못 읽으면 조회가 표지를 싣고 쓰기는 409(원본을 덮지 않는다).
 *  - 조회 본문: 못 읽은 수량은 null(0 이 아니다) · 단계(넘김 · 확인 중 · 포탈에 둠 · 되가져옴 · 엣지 위임) · 꺼져 있을 때의 미리 보기는 실제 배정과 같은 함수.
 *  - 넘기기 확인: 작업자의 첫 수집이 실패하면 그 주기는 포탈이 수집한다(값이 끊기지 않는다) · 시한 안에 성공하지 못하면 포탈에 둔다 · '다시 배정' 이 다시 시도한다 ·
 *    인증 실패 · 장비 신원 거부 · 중단은 되받지 않는다(같은 자격증명으로 두 번 시도하지 않는다) · 확인된 뒤의 실패는 그 주기의 실패다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cwroute-'));
process.env.CONFIG_DIR = DIR;
process.env.COLLECT_WORKERS_PREVIEW = '1';   // 이 판에서 수집 작업자는 잠겨 있다(collectWorker/settings.js) — 시험은 잠금을 풀고 본다(잠금 자체는 collectWorkerRoute 가 본다)
process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'true';
process.env.AUTH_SECRET = 'test-secret-for-collect-worker-route-0123456789';
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [
  { id: 'vc-a', name: 'A 법인 vCenter', host: 'https://addr-a.corp.invalid', username: 'svc-account-a', password: 'pw-secret-a', location: { city: 'Seoul', country: 'KR' } },
  { id: 'vc-b', name: 'B 법인 vCenter', host: 'https://addr-b.corp.invalid', username: 'svc-account-b', password: 'pw-secret-b' },
  { id: 'vc-site', name: '엣지 위임', host: 'https://addr-s.corp.invalid', username: 'svc-account-s', password: 'pw-secret-s', collectMode: 'site' },
] }));

const express = (await import('express')).default;
const disp = await import('../src/collectWorker/vcenterDispatch.js');
const settings = await import('../src/collectWorker/settings.js');
const { registerCollectWorkers } = await import('../src/routes/admin/collectWorkers.js');
const { buildVcenterWorkerView, phaseOf } = await import('../src/collectWorker/statusView.js');
const { parseMemAvailable } = await import('../src/util/memAvailable.js');
const { planAssignment } = await import('../src/collectWorker/assign.js');

// 가짜 감독 — 작업자를 띄우지 않는다(이 파일은 라우트 · 본문 · 넘기기 규칙을 본다. 실제 작업자는 collectWorkerVcenter · Tls 시험).
const mkSup = () => {
  const state = new Map(); const calls = [];
  return { calls, state,
    ensure(n) { if (!state.has(n)) state.set(n, 'ready'); }, stop: async (n) => { state.delete(n); return true; },
    resume(n) { calls.push(['resume', n]); state.set(n, 'ready'); return true; },
    status() { return [...state].map(([name, st]) => ({ name, state: st, pid: 4242, starts: 1, restarts: 0, cpuPct: 12.5, rss: 300 * 1048576, heapUsed: 1, inflight: 0, haltReason: st === 'halted' ? '10분 안에 5번 끝났습니다' : '', asks: 3, notes: 0, talkDropped: 0 })); },
    run: async () => { throw new Error('이 시험에서는 맡기지 않는다'); },
  };
};
let sup = mkSup();
let cores = 16;
const useDeps = (over = {}) => disp._setVcenterDispatchDepsForTest({ sup, settings: settings.loadCollectWorkerSettings, cores: () => cores, gpuForced: () => false, ...over });
useDeps();

const USERS = {
  owner: { username: 'noainred', role: 'admin' },                       // 설정 소유자(고정 계정)
  admin: { username: 'adm', role: 'admin' },                            // 관리자지만 소유자 아님
  scoped: { username: 'noainred', role: 'admin', scope: { vcenters: ['vc-a'] } },   // 소유자 이름이어도 범위 계정
  viewer: { username: 'v', role: 'viewer' },
};
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
const router = express.Router();
registerCollectWorkers(router);
app.use('/api/admin', router);
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const base = `http://127.0.0.1:${srv.address().port}/api/admin`;
after(async () => {
  disp._setVcenterDispatchDepsForTest(null);
  await new Promise((r) => srv.close(() => r()));
  fs.rmSync(DIR, { recursive: true, force: true });
});
const call = async (method, p, u, body) => {
  const r = await fetch(base + p, { method, headers: { 'x-u': u, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch { /* */ }
  return { status: r.status, j, text };
};
const FILE = path.join(DIR, 'collect-workers.json');
const saved = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const auditLines = () => { try { return fs.readFileSync(path.join(DIR, 'audit.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

test('조회 — 관리자 ∧ 전체 범위만 · 주소 · 계정 · 경로가 없다 · 못 읽은 수량은 null', async () => {
  assert.equal((await call('GET', '/collect-workers', 'viewer')).status, 403);
  assert.equal((await call('GET', '/collect-workers', 'scoped')).status, 403, '범위 계정은 전 법인 목록을 보지 못한다');
  const r = await call('GET', '/collect-workers', 'admin');
  assert.equal(r.status, 200);
  for (const leak of ['addr-a.corp', 'svc-account', 'pw-secret', DIR, 'vcenters.json', 'collect-workers.json']) assert.ok(!r.text.includes(leak), `응답에 ${leak} 이(가) 없다`);
  const v = r.j.vcenter;
  assert.deepEqual({ enabled: v.enabled, cfg: v.configured, cores: v.cores, auto: v.autoCount, cannot: v.cannot }, { enabled: false, cfg: { enabled: false, count: 0, pins: 0 }, cores: 16, auto: 2, cannot: null });
  assert.deepEqual(v.targets.map((t) => [t.id, t.phase, t.vms, t.place]), [['vc-a', 'portal', null, 'Seoul · KR'], ['vc-b', 'portal', null, null], ['vc-site', 'site', null, null]], '수집된 적 없는 vCenter 의 VM 수는 모름(null)');
  assert.deepEqual(v.summary.vms, null);
  assert.deepEqual(v.plan.map((p) => [p.worker, p.vcenters, p.vms]), [['vc-1', 1, null], ['vc-2', 1, null]], '켜면 이렇게 나눕니다 — 엣지 위임은 빼고');
  assert.ok(v.intervalMs > 0 && v.probationMs > 0 && v.countMax === 16 && v.minCores === 4, '주기 · 상한 숫자는 응답에 실린다(화면에 박지 않는다)');
  assert.equal(r.j.loadError, undefined);
});

test('쓰기 — 설정 소유자 등급만 · 입력 검증 · 보낸 칸만 바뀐다 · 감사에 남는다', async () => {
  for (const u of ['viewer', 'admin', 'scoped']) {
    assert.equal((await call('PUT', '/collect-workers/vcenter', u, { enabled: true })).status, 403, `${u} 는 바꾸지 못한다`);
    assert.equal((await call('POST', '/collect-workers/vcenter/pin', u, { id: 'vc-a', worker: 'vc-1' })).status, 403);
    assert.equal((await call('POST', '/collect-workers/vcenter/rebalance', u, {})).status, 403);
    assert.equal((await call('POST', '/collect-workers/vcenter/resume', u, { worker: 'vc-1' })).status, 403);
  }
  assert.equal(fs.existsSync(FILE), false, '거절된 요청은 파일을 만들지 않는다');
  for (const bad of [{}, { enabled: 'true' }, { enabled: 1 }, { count: '' }, { count: '3' }, { count: null }, { count: 1.5 }, { count: -1 }, { count: 17 }, { pins: { 'vc-a': 'vc-1' } }]) {
    assert.equal((await call('PUT', '/collect-workers/vcenter', 'owner', bad)).status, 400, `거절: ${JSON.stringify(bad)}`);
  }
  assert.equal(fs.existsSync(FILE), false);
  // 고정 → 그 뒤 켜기(고정 목록은 켜는 요청으로 지워지지 않는다)
  assert.equal((await call('POST', '/collect-workers/vcenter/pin', 'owner', { id: 'nope', worker: 'vc-1' })).status, 404);
  assert.equal((await call('POST', '/collect-workers/vcenter/pin', 'owner', { id: 'vc-a', worker: 'vc-99' })).status, 400);
  assert.equal((await call('POST', '/collect-workers/vcenter/pin', 'owner', { id: 'vc-a', worker: '../x' })).status, 400);
  assert.equal((await call('POST', '/collect-workers/vcenter/pin', 'owner', { id: 'vc-a', worker: 'vc-2' })).status, 200);
  assert.deepEqual(saved().vcenter, { enabled: false, count: 0, pins: { 'vc-a': 'vc-2' } });
  assert.equal((await call('POST', '/collect-workers/vcenter/rebalance', 'owner', {})).status, 409, '꺼져 있으면 다시 배정할 것이 없다');
  const on = await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: true });
  assert.equal(on.status, 200);
  assert.deepEqual(saved().vcenter, { enabled: true, count: 0, pins: { 'vc-a': 'vc-2' } });
  assert.equal(on.j.vcenter.configured.enabled, true);
  assert.equal((await call('PUT', '/collect-workers/vcenter', 'owner', { count: 3 })).status, 200);
  assert.deepEqual(saved().vcenter, { enabled: true, count: 3, pins: { 'vc-a': 'vc-2' } }, '작업자 수만 바뀐다');
  assert.equal((await call('POST', '/collect-workers/vcenter/pin', 'owner', { id: 'vc-a', worker: null })).status, 200);
  assert.deepEqual(saved().vcenter.pins, {});
  assert.equal((await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: false, count: 0 })).status, 200);
  assert.deepEqual(saved().vcenter, { enabled: false, count: 0, pins: {} });
  const acts = auditLines().filter((l) => l.target === '수집 작업자(vCenter)').map((l) => l.action);
  assert.deepEqual(acts, ['수집 작업자 고정', '수집 작업자 켜기', '수집 작업자 설정 변경', '수집 작업자 고정 풀기', '수집 작업자 끄기']);
  assert.ok(auditLines().every((l) => l.user === 'noainred' || l.target !== '수집 작업자(vCenter)'));
});

test('켤 수 없으면 저장하지 않는다(코어 4개 미만) — 끄기는 언제나 된다 · 다시 시도는 멈춘 작업자만', async () => {
  cores = 2; useDeps();
  const g = await call('GET', '/collect-workers', 'admin');
  assert.equal(g.j.vcenter.cannot.code, 'cores');
  assert.ok(g.j.vcenter.cannot.reason.includes('코어가 2개') && g.j.vcenter.plan === null);
  const r = await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: true });
  assert.deepEqual({ s: r.status, code: r.j.code }, { s: 409, code: 'cannot-cores' });
  assert.equal(saved().vcenter.enabled, false, '거절된 켜기는 저장하지 않는다');
  assert.ok(auditLines().some((l) => l.action === '수집 작업자 켜기 거절'));
  assert.equal((await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: false })).status, 200, '끄기는 된다');
  // 손으로 파일을 켜 놓아도 코어가 모자라면 띄우지 않는다(개수를 정했어도) — 화면과 같은 판정
  fs.writeFileSync(FILE, JSON.stringify({ vcenter: { enabled: true, count: 3, pins: {} } })); settings._resetCollectWorkerSettingsCache();
  const s = await disp.syncVcenterWorkers([{ id: 'vc-a', host: 'h' }]);
  assert.equal(s.enabled, false); assert.ok(s.reason.includes('코어(2개)'));
  cores = 16; useDeps();
  // 다시 시도
  await disp.syncVcenterWorkers([{ id: 'vc-a', host: 'h' }, { id: 'vc-b', host: 'h' }]);
  assert.equal((await call('POST', '/collect-workers/vcenter/resume', 'owner', { worker: 'vc-9' })).status, 404);
  assert.equal((await call('POST', '/collect-workers/vcenter/resume', 'owner', { worker: 'vc-1' })).status, 409, '멈추지 않은 작업자는 다시 시도하지 않는다');
  sup.state.set('vc-1', 'halted');
  const rr = await call('POST', '/collect-workers/vcenter/resume', 'owner', { worker: 'vc-1' });
  assert.equal(rr.status, 200);
  assert.deepEqual(sup.calls, [['resume', 'vc-1']]);
  assert.equal((await call('POST', '/collect-workers/vcenter/rebalance', 'owner', {})).status, 200);
  fs.writeFileSync(FILE, JSON.stringify({ vcenter: { enabled: false, count: 0, pins: {} } })); settings._resetCollectWorkerSettingsCache();
  await disp.syncVcenterWorkers([{ id: 'vc-a', host: 'h' }]);
});

test('설정 파일을 못 읽으면 조회가 표지를 싣고 쓰기는 409 — 원본을 덮지 않는다', async () => {
  fs.rmSync(FILE, { force: true }); fs.mkdirSync(FILE);   // 읽기 오류(EISDIR)
  settings._resetCollectWorkerSettingsCache();
  try {
    const g = await call('GET', '/collect-workers', 'admin');
    assert.equal(g.j.loadError?.readError, true);
    assert.ok(!JSON.stringify(g.j.loadError).includes(DIR), '표지에 경로가 없다');
    for (const [m, p, b] of [['PUT', '/collect-workers/vcenter', { enabled: false }], ['POST', '/collect-workers/vcenter/pin', { id: 'vc-a', worker: 'vc-1' }]]) {
      const r = await call(m, p, 'owner', b);
      assert.deepEqual({ s: r.status, code: r.j.code, re: r.j.readError }, { s: 409, code: 'settings-unreadable', re: true });
    }
    assert.ok(fs.statSync(FILE).isDirectory(), '못 읽은 것을 덮지 않았다');
  } finally { fs.rmSync(FILE, { recursive: true, force: true }); settings._resetCollectWorkerSettingsCache(); }
});

test('조회 본문(순수) — 단계 · 수량 · 작업자 줄 · 요약 · 미리 보기', () => {
  assert.equal(parseMemAvailable('MemTotal:       16000000 kB\nMemFree:  100 kB\nMemAvailable:    2097152 kB\n'), 2147483648);
  assert.equal(parseMemAvailable('MemTotal: 1 kB\n'), null, '없으면 모름(0 이 아니다)');
  assert.equal(parseMemAvailable(''), null);
  const now = 1_000_000_000;
  const registry = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' }, { id: 's', name: 'S', collectMode: 'site' }, { id: 'm', name: 'M', maintenance: true }, { id: 'x', name: 'X', enabled: false }, { id: 'n', name: 'N' }];
  const snapshot = {
    vcenters: [{ id: 'a', status: 'connected' }, { id: 'b', status: 'unreachable', stale: true }, { id: 'c', status: 'connected' }, { id: 'd', status: 'connected' }, { id: 's', status: 'connected' }, { id: 'n', status: 'pending' }],
    vms: [...Array(5).fill({ vcenterId: 'a' }), ...Array(3).fill({ vcenterId: 'b' }), { vcenterId: 'c' }, { vcenterId: 's' }], hosts: [{ vcenterId: 'a' }, { vcenterId: 'a' }, { vcenterId: 'b' }],
  };
  const status = {
    configured: { enabled: true, count: 0, pins: { a: 'vc-1' } }, enabled: true, reason: '', cores: 8, changedAt: now - 5000,
    workers: [{ name: 'vc-1', state: 'ready', pid: 11, cpuPct: 40, rss: 100, restarts: 0 }, { name: 'vc-2', state: 'halted', pid: null, cpuPct: null, rss: null, restarts: 5, haltReason: '계속 죽음' }],
    assign: [
      { id: 'a', worker: 'vc-1', pinned: true, confirmedAt: now - 9000, lastOkAt: now - 10_000, lastMs: 900, via: 'worker' },
      { id: 'b', worker: 'vc-1', confirmedAt: now - 9000, lastOkAt: now - 200_000, lastMs: 4000, lastError: 'ECONNRESET', via: 'worker' },
      { id: 'c', worker: 'vc-2', confirmedAt: now - 9000, lastOkAt: now - 1000, via: 'portal', fallbackAt: now - 3000, fallbackReason: '멈춤' },
      { id: 'd', worker: 'vc-1', kept: true, keptReason: '첫 수집 실패', via: 'portal', lastOkAt: now - 500 },
      { id: 'n', worker: 'vc-2', firstTryAt: now - 1000, tries: 1 },
    ],
  };
  const v = buildVcenterWorkerView({ status, registry, snapshot, env: { now, intervalMs: 30_000, probationMs: 180_000, memAvailable: 8e9, memTotal: 16e9, portalRss: 5e8 } });
  assert.deepEqual(v.targets.map((t) => [t.id, t.phase, t.vms]), [['a', 'worker', 5], ['b', 'worker', 3], ['c', 'fallback', 1], ['d', 'kept', 0], ['s', 'site', 1], ['m', 'maintenance', null], ['x', 'disabled', null], ['n', 'probation', null]]);
  assert.equal(v.targets[1].stale, true, '오래됨 표지는 스냅샷의 것을 그대로');
  assert.deepEqual({ a: v.summary.assigned, h: v.summary.handed, p: v.summary.probation, k: v.summary.kept, f: v.summary.fallback, site: v.summary.site, e: v.summary.eligible }, { a: 5, h: 2, p: 1, k: 1, f: 1, site: 1, e: 5 });
  assert.deepEqual({ vms: v.summary.vms, partial: v.summary.vmsPartial, hosts: v.summary.hosts }, { vms: 9, partial: true, hosts: 3 }, '모르는 것이 섞인 합은 부분 합이라고 밝힌다');
  assert.deepEqual({ old: v.summary.oldestOkAt, late: v.summary.late, never: v.summary.neverOk }, { old: now - 200_000, late: 1, never: 0 });
  assert.deepEqual({ cpu: v.summary.workerCpuPct, rss: v.summary.workerRss, r: v.summary.workersReady, h: v.summary.workersHalted }, { cpu: 40, rss: 100, r: 1, h: 1 }, '못 읽은 작업자의 CPU · 메모리는 합에 0 으로 들어가지 않는다');
  const w1 = v.workers.find((w) => w.name === 'vc-1'); const w2 = v.workers.find((w) => w.name === 'vc-2');
  assert.deepEqual({ n: w1.vcenters, c: w1.confirmed, k: w1.kept, vms: w1.vms, last: w1.lastOkAt, max: w1.maxMs }, { n: 3, c: 2, k: 1, vms: 8, last: now - 10_000, max: 4000 });
  assert.deepEqual({ n: w2.vcenters, vms: w2.vms, partial: w2.vmsPartial, cpu: w2.cpuPct, halt: w2.haltReason }, { n: 2, vms: 1, partial: true, cpu: null, halt: '계속 죽음' });
  assert.equal(v.plan, null, '켜져 있으면 미리 보기는 없다');
  // 꺼짐 — 미리 보기는 실제 배정 함수와 같다
  const off = buildVcenterWorkerView({ status: { ...status, enabled: false, workers: [], assign: [] }, registry, snapshot, env: { now, memAvailable: 8e9 } });
  const elig = off.targets.filter((t) => t.phase === 'portal');
  const real = planAssignment({ ids: elig.map((t) => t.id), weightOf: (id) => elig.find((t) => t.id === id).vms ?? 1, workers: ['vc-1', 'vc-2'], pins: { a: 'vc-1' } });
  assert.deepEqual(off.plan.map((p) => [p.worker, p.vcenters]), ['vc-1', 'vc-2'].map((n) => [n, [...real.values()].filter((x) => x === n).length]));
  assert.equal(off.plan.find((p) => p.worker === 'vc-1').biggest, 'A');
  // 켤 수 없음: 메모리 · 대상 없음
  assert.equal(buildVcenterWorkerView({ status: { ...status, enabled: false }, registry, snapshot, env: { memAvailable: 500 * 1048576 } }).cannot.code, 'memory');
  assert.equal(buildVcenterWorkerView({ status: { ...status, enabled: false }, registry, snapshot, env: { memAvailable: null } }).cannot, null, '메모리를 못 읽으면 그것으로 막지 않는다(모름 ≠ 부족)');
  assert.equal(buildVcenterWorkerView({ status: { ...status, enabled: false }, registry: [{ id: 's', collectMode: 'site' }], snapshot, env: {} }).cannot.code, 'no-targets');
  assert.equal(phaseOf({ id: 'q' }, null), 'portal');
});

test('넘기기는 확인한 뒤에 굳힌다 — 첫 수집 실패는 포탈이 되받고 · 시한을 넘기면 포탈에 둔다 · 인증 실패 · 신원 거부 · 중단은 되받지 않는다', async () => {
  let t = 5_000_000;
  const runs = []; const directs = [];
  let workerResult = () => { throw Object.assign(new Error('SOAP 500: 작업자에서만 실패'), { code: 'ESOAP' }); };
  const okData = (id) => ({ vcenter: { id, status: 'connected' }, hosts: [], vms: [], datastores: [], networks: [], alarms: [] });
  const fsup = { ensure() {}, stop: async () => true, status: () => [], run: async (name, task, args) => { runs.push(args.vc.id); const v = workerResult(args.vc); return v; } };
  disp._setVcenterDispatchDepsForTest({ sup: fsup, settings: () => ({ vcenter: { enabled: true, count: 1, pins: {} } }), cores: () => 16, gpuForced: () => false, now: () => t, probationMs: 60_000,
    direct: async (vc) => { directs.push(vc.id); return okData(vc.id); } });
  const vc = { id: 'p1', host: 'h', name: 'P1' };
  const sync = () => disp.syncVcenterWorkers([vc]);
  const rec = () => disp.vcenterWorkerStatus().assign.find((a) => a.id === 'p1');
  try {
    await sync();
    // ① 확인 중 — 작업자 실패 → 포탈이 이 주기를 수집(값이 끊기지 않는다)
    const d1 = await disp.collectVcenter(vc, {});
    assert.equal(d1.vcenter.id, 'p1');
    assert.deepEqual({ runs: runs.length, directs: directs.length }, { runs: 1, directs: 1 });
    assert.deepEqual({ via: rec().via, kept: !!rec().kept, tries: rec().tries, confirmed: !!rec().confirmedAt, err: rec().probeError }, { via: 'portal', kept: false, tries: 1, confirmed: false, err: 'SOAP 500: 작업자에서만 실패' });
    // ② 시한 안 — 다음 주기에도 작업자를 다시 시도한다
    t += 30_000; await sync(); await disp.collectVcenter(vc, {});
    assert.deepEqual({ runs: runs.length, directs: directs.length, kept: !!rec().kept }, { runs: 2, directs: 2, kept: false });
    // ③ 시한을 넘김 — 포탈에 둔다(사유) · 그 뒤로는 작업자에 맡기지 않는다
    t += 40_000; await sync(); await disp.collectVcenter(vc, {});
    assert.equal(rec().kept, true);
    assert.ok(rec().keptReason.includes('1분 안에 성공하지 못해') && rec().keptReason.includes('작업자에서만 실패'), rec().keptReason);
    t += 30_000; await sync(); await disp.collectVcenter(vc, {});
    assert.deepEqual({ runs: runs.length, directs: directs.length }, { runs: 3, directs: 4 }, '포탈에 둔 뒤에는 작업자를 부르지 않는다');
    // ④ 다시 배정 — 다시 시도하고, 성공하면 넘김으로 굳는다
    workerResult = (v) => ({ data: okData(v.id), side: {} });
    disp.requestVcenterRebalance(); t += 30_000; await sync(); await disp.collectVcenter(vc, {});
    assert.deepEqual({ runs: runs.length, directs: directs.length, via: rec().via, confirmed: !!rec().confirmedAt, kept: !!rec().kept }, { runs: 4, directs: 4, via: 'worker', confirmed: true, kept: false });
    // ⑤ 확인된 뒤의 실패는 그 주기의 실패다(포탈이 대신 수집하지 않는다 — 같은 vCenter 를 한 주기에 두 번 치지 않는다)
    workerResult = () => { throw Object.assign(new Error('vCenter 응답 없음'), { code: 'ETIMEDOUT' }); };
    t += 30_000; await sync();
    await assert.rejects(disp.collectVcenter(vc, {}), { code: 'ETIMEDOUT' });
    assert.equal(directs.length, 4);
    // ⑥ 확인 중이라도 되받지 않는 것: 인증 실패 · 장비 신원 거부 · 중단 · 작업자 죽음(끝난 것이 확정이 아니다)
    for (const [why, mk, opt] of [
      ['인증 실패', () => Object.assign(new Error('로그인 거부'), { authFailed: true }), {}],
      ['장비 신원 거부', () => Object.assign(new Error('fetch failed'), { cause: Object.assign(new Error('신원 거부'), { code: 'ERR_TLS_PEER_UNTRUSTED' }) }), {}],
      ['중단', () => Object.assign(new Error('중단됨'), { name: 'AbortError' }), {}],
      ['작업자 죽음', () => Object.assign(new Error('끝남'), { code: 'WORKER_GONE' }), {}],
      ['다시 뜨는 중', () => Object.assign(new Error('준비 안 됨'), { code: 'WORKER_UNAVAILABLE', state: 'not-ready' }), {}],
    ]) {
      const v2 = { id: `q-${why}`, host: 'h' };
      await disp.syncVcenterWorkers([vc, v2]);
      workerResult = () => { throw mk(); };
      const before = directs.length;
      await assert.rejects(disp.collectVcenter(v2, opt), undefined, why);
      assert.equal(directs.length, before, `${why} 은(는) 포탈이 되받지 않는다`);
    }
    // 끄면 확인 기록도 지운다(다시 켜면 처음부터 확인)
    disp._setVcenterDispatchDepsForTest({ sup: fsup, settings: () => ({ vcenter: { enabled: false, count: 0, pins: {} } }), cores: () => 16, now: () => t, direct: async (v) => okData(v.id) });
  } finally { useDeps(); }
});

test('이 판에서는 잠겨 있다 — 설정 파일을 켜 두어도 띄우지 않고 · 켜기는 거절 · 메뉴는 숨김 · 데모 계정은 조회도 못 한다', async () => {
  const { demoGuestDenial } = await import('../src/auth/demoGuest.js');
  for (const p of ['/api/admin/collect-workers', '/api/admin/collect-workers/vcenter', '/api/admin/local-collector']) assert.ok(demoGuestDenial('GET', p), `데모 계정 조회 거절: ${p}`);
  const before = process.env.COLLECT_WORKERS_PREVIEW;
  delete process.env.COLLECT_WORKERS_PREVIEW;
  cores = 16; useDeps({ unlocked: settings.collectWorkersUnlocked });
  try {
    assert.equal(settings.collectWorkersUnlocked(), false);
    const g = await call('GET', '/collect-workers', 'admin');
    assert.deepEqual({ locked: g.j.vcenter.locked, code: g.j.vcenter.cannot?.code, plan: g.j.vcenter.plan }, { locked: true, code: 'locked', plan: null });
    assert.equal(g.j.vcenter.cannot.reason, settings.COLLECT_WORKERS_LOCKED_REASON);
    const r = await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: true });
    assert.deepEqual({ s: r.status, code: r.j.code }, { s: 409, code: 'cannot-locked' });
    assert.notEqual(fs.existsSync(FILE) && saved().vcenter.enabled, true, '거절된 켜기는 저장하지 않는다');
    // 파일을 손으로 켜 두어도 작업자를 띄우지 않는다
    fs.writeFileSync(FILE, JSON.stringify({ vcenter: { enabled: true, count: 2, pins: {} } })); settings._resetCollectWorkerSettingsCache();
    sup = mkSup(); useDeps({ unlocked: settings.collectWorkersUnlocked });
    const s = await disp.syncVcenterWorkers([{ id: 'vc-a', host: 'h' }, { id: 'vc-b', host: 'h' }]);
    assert.deepEqual({ enabled: s.enabled, reason: s.reason }, { enabled: false, reason: settings.COLLECT_WORKERS_LOCKED_REASON });
    assert.equal(sup.state.size, 0, '작업자를 띄우지 않았다');
    let direct = 0;
    disp._setVcenterDispatchDepsForTest({ sup, settings: settings.loadCollectWorkerSettings, cores: () => 16, unlocked: settings.collectWorkersUnlocked, direct: async (vc) => { direct += 1; return { vcenter: { id: vc.id } }; } });
    await disp.syncVcenterWorkers([{ id: 'vc-a', host: 'h' }]);
    await disp.collectVcenter({ id: 'vc-a', host: 'h' }, {});
    assert.equal(direct, 1, '포탈이 직접 수집한다');
    // 풀면(개발 · 시험) 같은 파일로 켜진다
    process.env.COLLECT_WORKERS_PREVIEW = '1';
    sup = mkSup(); useDeps({ unlocked: settings.collectWorkersUnlocked });
    assert.equal((await disp.syncVcenterWorkers([{ id: 'vc-a', host: 'h' }, { id: 'vc-b', host: 'h' }])).enabled, true);
    for (const v of ['true', 'yes', '0', '']) { process.env.COLLECT_WORKERS_PREVIEW = v; assert.equal(settings.collectWorkersUnlocked(), false, `'${v}' 로는 풀리지 않는다('1' 만)`); }
  } finally {
    if (before === undefined) delete process.env.COLLECT_WORKERS_PREVIEW; else process.env.COLLECT_WORKERS_PREVIEW = before;
    fs.rmSync(FILE, { force: true }); settings._resetCollectWorkerSettingsCache(); sup = mkSup(); useDeps();
  }
  // 메뉴는 숨긴다(주소로 직접 들어오면 화면이 사유를 말한다)
  const { stripComments } = await import('./_stripComments.js');
  const web = stripComments(fs.readFileSync(new URL('../../web/src/views/Settings.jsx', import.meta.url), 'utf8'));
  assert.match(web, /\{ k: 'collect-workers',[^\n]*\n\s*hidden: true, show: \(\) => false \},/, '설정 메뉴에서 숨김');
  assert.match(web, /function settingsMeta\(\) \{ return SUB\.filter\(\(s\) => !s\.hidden\)\.map\(/, '기능 사용 현황의 메뉴 목록에도 내지 않는다');
});

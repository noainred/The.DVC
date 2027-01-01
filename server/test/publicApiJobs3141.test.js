/**
 * v3.141.0 — 공개 API 잡 목록(GET /jobs/backup · /jobs/vm-clone)과 '연동 요청 승인' 도구의 문.
 * 실제 라우터를 띄워 본다(publicApiWrite.test.js 와 같은 까닭). 데이터는 mock.
 */
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';
const express = (await import('express')).default;
const { config } = await import('../src/config.js');
const { store } = await import('../src/store.js');
const v1 = (await import('../src/routes/publicApi.js')).default;
const K = await import('../src/publicapi/keys.js');
const { ENDPOINTS, GROUP_KEYS, ACTION_KEYS } = await import('../src/publicapi/allowlist.js');
const Rows = await import('../src/routes/publicApiRows.js');
const breg = await import('../src/bareos/registry.js');
const { createBackupTarget } = await import('../src/bareos/service.js');
const { saveJob, recordRun, getJob, applyDelegatedJobs } = await import('../src/vmclone/store.js');
const { pollOnce } = await import('../src/bareos/poller.js');
const { tryLockJob, unlockJob } = await import('../src/bareos/jobLocks.js');
const disp = await import('../src/vmclone/dispatch.js');
const { cloneRunning, startCloneNow } = await import('../src/vmclone/runNow.js');
const { targetsNow } = await import('../src/vmclone/opDispatch.js');
const { queryNormalizer } = await import('../src/util/queryNormalize.js');
const { mergeJobView } = await import('../src/vmclone/jobState.js');

let srv; let base; let vc; const jobs = {}; let all;
before(async () => {
  await store.refresh({ force: true });
  const snap = store.get();
  vc = snap.vcenters.map((v) => v.id);
  for (const id of vc.slice(0, 2)) {
    const vms = snap.vms.filter((v) => v.vcenterId === id && !v.template).slice(0, 2);
    jobs[id] = { b: [], c: [], vm: vms.map((v) => v.name) };
    for (const vm of vms) {
      jobs[id].b.push((await createBackupTarget({ vcenterId: id, vmId: vm.id, by: 'creator-kim', demo: true })).id);
      jobs[id].c.push(saveJob({ vcenterId: id, vmId: vm.id, vmName: vm.name, dest: { type: 'nfs', mountId: 'secret-mount' }, schedule: { mode: 'manual' }, keep: 3, enabled: true }).id);
    }
  }
  const app = express();
  app.use(queryNormalizer());
  app.use(express.json());
  app.use('/api/v1', v1);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}`;
  all = issue({ groups: ['jobs'] });
});
after(() => srv?.close());
const issue = (o = {}) => { const r = K.issueApiKey({ name: 'k', groups: ['jobs'], vcenters: [], ...o }, 't'); assert.ok(r.key, r.issues.join(' / ')); return r; };
const get = async (k, p) => { const r = await fetch(`${base}/api/v1${p}`, { headers: { 'X-Api-Key': k.plaintext } }); return { status: r.status, body: await r.json() }; };
const PATHS = [['/jobs/backup', 'b'], ['/jobs/vm-clone', 'c']];

test('이미 발급된 키(다른 분류 전부)로는 403 — 새 분류를 켜야 VM 이름 · 잡 번호가 열린다', async () => {
  const old = issue({ groups: GROUP_KEYS.filter((g) => g !== 'jobs') });
  for (const [p] of PATHS) { const r = await get(old, p); assert.deepEqual([r.status, r.body.code], [403, 'group-denied'], p); }
  assert.deepEqual(ENDPOINTS.filter((e) => e.group === 'jobs').map((e) => e.path), PATHS.map(([p]) => p));
});

test('범위 — 키의 vCenter 것만 · 범위 밖과 없는 id 는 같은 404 · 전체 키는 전부', async () => {
  const sc = issue({ vcenters: [vc[0]] });
  for (const [p, kind] of PATHS) {
    const r = await get(sc, p);
    assert.equal(r.status, 200, p);
    assert.deepEqual(r.body.data.map((x) => x.id), [...jobs[vc[0]][kind]].sort(), p);
    assert.equal(r.body.meta.total, 2, '전체 수도 범위 안만 센다');
    const text = JSON.stringify(r.body);
    for (const id of jobs[vc[1]][kind]) assert.ok(!text.includes(id));
    const out = await get(sc, `${p}?vcenterId=${vc[1]}`); const none = await get(sc, `${p}?vcenterId=nope`);
    assert.deepEqual([out.status, out.body.reason], [404, none.body.reason]);
    const full = await get(all, p);
    assert.deepEqual(full.body.data.map((x) => x.id), [...jobs[vc[0]][kind], ...jobs[vc[1]][kind]].sort());
    assert.deepEqual((await get(all, `${p}?vcenterId=${vc[1]}`)).body.data.map((x) => x.id), [...jobs[vc[1]][kind]].sort());
  }
});

test('쪽 나눔 — 이어 받으면 빠짐 · 겹침이 없고, 틀린 인자는 400', async () => {
  for (const [p] of PATHS) {
    const want = (await get(all, p)).body.data.map((x) => x.id); const got = []; let off = 0;
    while (off != null) { const r = (await get(all, `${p}?limit=3&offset=${off}`)).body; got.push(...r.data.map((x) => x.id)); off = r.meta.nextOffset; }
    assert.deepEqual(got, want, p);
    for (const q of ['limit=0', 'limit=5001', 'offset=-1', 'limit=3&limit=4']) assert.equal((await get(all, `${p}?${q}`)).status, 400, `${p}?${q}`);
  }
});

test('선언한 칸만 — 저장 위치 · 만든 사람 · Director · 오류 원문이 없다', async () => {
  breg.patchJob(jobs[vc[0]].b[0], { lastError: { at: Date.now() - 3_600_000, message: 'connect 10.9.8.7:9101 refused' } });
  for (const [p] of PATHS) {
    const r = await get(all, p); const text = JSON.stringify(r.body);
    for (const x of r.body.data) assert.deepEqual(Object.keys(x), ENDPOINTS.find((e) => e.path === p).fields, p);
    for (const bad of ['secret-mount', 'creator-kim', '10.9.8.7', 'bareosJob', 'directorId', 'lastError']) assert.ok(!text.includes(bad), `${p}: ${bad}`);
  }
});

test('목록의 id 가 실행 요청 주소의 {id} 다 — 그대로 넣으면 접수 판정을 통과한다', async () => {
  const k = issue({ writeActions: ACTION_KEYS, writeVcenters: [vc[0]], sourceIps: ['127.0.0.1'], expiresAt: Date.now() + 30 * 86_400_000 });
  let n = 0;
  for (const [list, act] of [['/jobs/backup', 'backup-jobs'], ['/jobs/vm-clone', 'vm-clone-jobs']]) {
    const id = (await get(k, `${list}?vcenterId=${vc[0]}`)).body.data[0].id;
    const r = await fetch(`${base}/api/v1/actions/${act}/${encodeURIComponent(id)}/run?dryRun=1`, { method: 'POST', headers: { 'X-Api-Key': k.plaintext, 'Idempotency-Key': `jobs-test-${++n}` } });
    assert.equal(r.status, 200, `${act}: ${await r.text()}`);
  }
});

test('백업 줄 — 마지막 결과는 끝난 실행 가운데 가장 늦게 끝난 것이다(번호가 큰 것이 아니라)', () => {
  const now = 1_800_000_000_000; const at = (n) => now - n * 60_000;
  const d = { id: 'b', vcenterId: 'v', vmId: 'm', vmName: 'n', enabled: true, level: 'Full', lastRun: null, pending: null, lastOkAt: null, recentRuns: [] };
  const row = (o, run = false) => Rows.backupJobRow({ ...d, ...o }, run);
  assert.deepEqual([row({}).running, row({}).lastResult, row({}).lastRunAt], [false, null, null]);
  assert.deepEqual([true, null].map((x) => row({}, x).running), [true, null]);
  assert.deepEqual(['T', 'W', 'f', 'E', 'A'].map((s) => row({ lastRun: { jobid: 1, status: s, endedAt: now } }).lastResult), ['ok', 'warning', 'failed', 'failed', 'canceled']);
  assert.equal(row({ lastOkAt: at(9) }).lastSuccessAt, at(9));
  assert.equal(row({ enabled: false }).enabled, false);
  assert.equal(row({ lastRun: { jobid: 1, status: 'T', startedAt: at(30), endedAt: at(10) } }).lastRunAt, at(10), '끝난 시각이 먼저');
  const recentRuns = [{ jobid: 4, status: 'T', endedAt: at(200) }, { jobid: 5, status: 'E', endedAt: at(80) }];
  for (const st of ['R', 'C', 'F', '?']) {
    const r = row({ recentRuns, lastRun: { jobid: 6, status: st, startedAt: at(5), endedAt: null, checkedAt: at(3) } }, true);
    assert.deepEqual([r.lastResult, r.lastRunAt], ['failed', at(80)], st);
  }
  assert.equal(row({ recentRuns: [{ jobid: 7, status: 'T', endedAt: at(1) }], lastRun: { jobid: 8, status: 'A', endedAt: at(20) } }).lastResult, 'ok', '줄 섰다 취소된 뒤 번호보다 늦게 끝난 앞 번호');
});

test('복제 줄 — 앞선 엣지 시계는 수신 시각으로 자르고, 모의 실행은 실제 백업으로 세지 않는다', () => {
  const at = 1_700_000_000_000; const H = 3_600_000;
  const j = { id: 'c', vcenterId: 'v', vmName: 'n', dest: { type: 'nfs' }, keep: 2 };
  const edge = { at, jobs: new Map([['c', { lastRun: { at: at + 6 * H, ok: true }, history: [{ at: at + 5 * H, ok: true }] }]]) };
  const r = Rows.cloneJobRow(mergeJobView(j, { where: 'edge', agent: 'e' }, edge), false);
  assert.deepEqual([r.lastRunAt, r.lastSuccessAt], [at, at]);
  const sim = { ...j, demo: true, lastRun: { at, ok: true, demo: true }, history: [{ at: at - H, ok: true }, { at, ok: true, demo: true }] };
  const live = Rows.cloneJobRow(mergeJobView(sim, { where: 'local' }, null), false);
  assert.deepEqual([live.demo, live.lastRunAt, live.lastSuccessAt], [true, at - H, at - H], '모의 실행 앞의 진짜 실행');
  const only = Rows.cloneJobRow(mergeJobView({ ...sim, history: [sim.lastRun] }, { where: 'local' }, null), false);
  assert.deepEqual([only.lastRunAt, only.lastResult, only.lastSuccessAt], [null, null, null]);
  assert.equal(Rows.cloneJobRow(mergeJobView(sim, { where: 'local' }, null), false, { mock: true }).lastRunAt, at, '데모 모드에서는 그대로 보인다');
});

test('복제 줄 — 엣지 보고가 없으면 ‘돈 적 없음’ 이 아니라 모름, 건너뜀 · 중단은 실패와 다르다', () => {
  const j = { id: 'c', vcenterId: 'v', vmName: 'n', dest: { type: 'nfs' }, keep: 2, history: [] };
  const none = Rows.cloneJobRow(mergeJobView(j, { where: 'edge', agent: 'e1' }, null), null);
  assert.deepEqual([none.resultKnown, none.lastRunAt, none.lastResult, none.running], [false, null, null, null]);
  const local = Rows.cloneJobRow(mergeJobView(j, { where: 'local' }, null), false);
  assert.deepEqual([local.resultKnown, local.lastResult, local.running], [true, null, false]);
  const at = 1_700_000_000_000;
  const edge = { at, jobs: new Map([['c', { lastRun: { at, ok: true }, history: [] }]]) };
  const told = Rows.cloneJobRow(mergeJobView({ ...j, lastRun: { at: 1, ok: false } }, { where: 'edge', agent: 'e1' }, edge), false);
  assert.deepEqual([told.lastResult, told.lastSuccessAt, told.reportedAt], ['ok', at, at], '중앙 정의의 옛 값이 아니라 엣지 보고');
  const res = (r) => Rows.cloneJobRow(mergeJobView({ ...j, lastRun: { at, ...r } }, { where: 'local' }, null), false).lastResult;
  assert.deepEqual([res({ ok: false }), res({ ok: false, skipped: 'auth-stop' }), res({ ok: false, skipped: 'restart-interrupted' })], ['failed', 'skipped', 'interrupted']);
  assert.equal(Rows.cloneJobRow(mergeJobView({ ...j, enabled: false }, { where: 'local' }, null), false).enabled, false);
});

test('복제가 도는가 — 엣지의 새 보고가 있어야 false 라고 말한다', () => {
  const now = Date.now(); const j = { id: 'cx', vcenterId: 'v' };
  const at = (t) => new Map([['v', t]]);
  assert.equal(cloneRunning(j, at({ where: 'local' }), now), false);
  assert.equal(cloneRunning(j, at({ where: 'none' }), now), null);
  assert.equal(cloneRunning(j, new Map(), now), null);
  assert.equal(cloneRunning(j, at({ where: 'edge', agent: 'never-reported' }), now), null);
  disp.ingestReport('edge-jobs', disp.sanitizeReport({ runner: { running: { jobId: 'cx', kind: 'backup' }, queued: [] }, jobs: [] }), new Map());
  const st = disp.edgeStateOf('edge-jobs');
  assert.ok(st, '전제: 엣지 보고를 받았다');
  assert.equal(cloneRunning(j, at({ where: 'edge', agent: 'edge-jobs' }), st.at + 1000), true);
  assert.equal(cloneRunning({ ...j, id: 'other' }, at({ where: 'edge', agent: 'edge-jobs' }), st.at + 1000), false);
  assert.equal(cloneRunning(j, at({ where: 'edge', agent: 'edge-jobs' }), st.at + 4 * 60_000), null, '묵은 보고로는 도는지도 안 도는지도 말하지 않는다');
});

test('실제 실행 기록이 목록에 보인다 — 이 포탈이 돌리는 잡 · 실행 내용 원문은 싣지 않는다', async () => {
  const local = vc.slice(0, 2).find((id) => targetsNow().targets.get(id)?.where === 'local');
  assert.ok(local, '전제: 목 데이터에 이 포탈이 직접 돌리는 vCenter 가 있다');
  const id = jobs[local].c[1];
  recordRun(id, { ok: true, detail: 'NFS 10.1.1.1:/x 로 복제', ms: 1 });
  const row = (await get(all, '/jobs/vm-clone')).body.data.find((x) => x.id === id);
  assert.deepEqual([row.resultKnown, row.lastResult, row.lastSuccessAt === row.lastRunAt, row.lastRunAt > 0], [true, 'ok', true, true]);
  assert.ok(!JSON.stringify(row).includes('10.1.1.1'));
  recordRun(id, { ok: false, detail: 'x', ms: 1, demo: true });
  assert.equal((await get(all, '/jobs/vm-clone')).body.data.find((x) => x.id === id).lastResult, 'failed', '데모 모드에서는 모의 실행도 보인다');
});

test('목록 경로로 끝까지 — 결과 모름 · 지금 실행 · 위임받은 잡 · 등록이 풀린 vCenter', async () => {
  const local = vc.slice(0, 2).find((id) => targetsNow().targets.get(id)?.where === 'local');
  const clones = async (k = all) => (await get(k, '/jobs/vm-clone')).body;
  // 백업 — 대조한 적이 없으면 모름, 대조한 뒤에는 안 돈다고 말한다(실제 Director 를 오가는 시험은 bareosWatch3141.test.js)
  const bk = async (x) => (await get(all, '/jobs/backup')).body.data.find((r) => r.id === x).running;
  const [b0, b1] = jobs[local].b;
  assert.equal(await bk(b0), null);
  await pollOnce({ trigger: 'timer' });
  assert.deepEqual([await bk(b0), await bk(b1)], [false, false]);
  tryLockJob(b0); assert.equal(await bk(b0), null, '다른 요청이 대상을 잡고 있다'); unlockJob(b0);
  breg.markRunUnknown([b1], '응답 없음');
  assert.equal(await bk(b1), null, '보낸 실행의 결과를 모른다');
  // 이 포탈의 실행기에서 도는 중
  const id = jobs[local].c[0];
  assert.equal((await clones()).data.find((x) => x.id === id).running, false);
  startCloneNow(getJob(id), { by: 't' });
  assert.equal(cloneRunning(getJob(id)), true);
  // 이 노드가 엣지로서 위임받은 잡 — 중앙의 실행 위치 표에 없는 vCenter 여도 실행 기록은 여기 있다
  const r = applyDelegatedJobs([{ ...getJob(id), id: 'vc-deleg-1', vcenterId: 'edge-only-vc' }], ['edge-only-vc']);
  assert.equal(r.added, 1, JSON.stringify(r));
  const { rows } = Rows.cloneJobsPage((v) => v === 'edge-only-vc', null, { offset: 0, limit: 10 });
  assert.deepEqual(rows.map((x) => [x.id, x.resultKnown, x.running]), [['vc-deleg-1', true, false]]);
  applyDelegatedJobs([], ['edge-only-vc']);
  // 등록이 풀린 vCenter 의 잡
  const gone = saveJob({ vcenterId: 'gone-vc', vmId: 'm', vmName: 'gone-vm', dest: { type: 'nfs', mountId: 'x' }, schedule: { mode: 'manual' }, keep: 1, enabled: true }).id;
  const full = await clones();
  assert.ok(!full.data.some((x) => x.id === gone));
  assert.equal(full.meta.unregisteredVcenterJobs, 1);
  assert.equal((await clones(issue({ vcenters: [vc[0]] }))).meta.unregisteredVcenterJobs, 0, '범위 키에는 범위 밖 잡의 수를 말하지 않는다');
});

test('등록이 풀린 vCenter 의 잡은 빼고 수를 밝힌다 · 존재를 모르면 거르지 않는다', () => {
  const list = [{ id: 'b', vcenterId: 'x' }, { id: 'a', vcenterId: 'y' }, { id: 'c', vcenterId: 'z' }, { vcenterId: 'x' }];
  const inPick = (id) => id !== 'z';
  assert.deepEqual(Rows.pickJobs(list, inPick, new Set(['x'])), { rows: [list[0]], unregistered: 1 }, '범위 밖(z)은 세지도 않는다');
  assert.deepEqual(Rows.pickJobs(list, inPick, null).rows.map((j) => j.id), ['a', 'b']);
});

test('원장을 못 읽으면 503 — 빈 목록이 ‘잡 없음’ 으로 읽히지 않는다', () => {
  // 원장 모듈은 읽은 값을 메모리에 둔다 — 새 프로세스에서 본다
  const run = (file) => {
    const dir = fs.mkdtempSync(path.join(config.configDir, 'bad-'));
    fs.writeFileSync(path.join(dir, file), '{ broken');
    return dir;
  };
  for (const [file, p] of [['bareos-jobs.json', '/jobs/backup'], ['vm-clone.json', '/jobs/vm-clone']]) {
    const r = childGet(run(file), p);
    assert.deepEqual([r.status, r.code], [503, 'registry-unreadable'], `${p}: ${JSON.stringify(r)}`);
    assert.deepEqual([r.act.status, r.act.code], [503, 'unavailable'], '실행 요청도 404(잡이 지워짐)로 답하지 않는다');
  }
});

function childGet(dir, p) {
  const src = (f) => JSON.stringify(new URL(`../src/${f}`, import.meta.url).href);
  const code = `
    const express = (await import(${JSON.stringify(import.meta.resolve('express'))})).default;
    const { store } = await import(${src('store.js')}); const v1 = (await import(${src('routes/publicApi.js')})).default; const K = await import(${src('publicapi/keys.js')});
    await store.refresh({ force: true });
    const k = K.issueApiKey({ name: 'k', groups: ['jobs'], writeActions: ['backup-run', 'clone-run'], writeVcenters: [store.get().vcenters[0].id], sourceIps: ['127.0.0.1'], expiresAt: Date.now() + 86400000 }, 't').plaintext;
    const app = express(); app.use(express.json()); app.use('/api/v1', v1);
    const s = app.listen(0, '127.0.0.1', async () => { const r = await fetch('http://127.0.0.1:' + s.address().port + '/api/v1${p}', { headers: { 'X-Api-Key': k } }); const b = await r.json(); const a = await fetch('http://127.0.0.1:' + s.address().port + '/api/v1/actions/${p === '/jobs/backup' ? 'backup-jobs' : 'vm-clone-jobs'}/some-id/run?dryRun=1', { method: 'POST', headers: { 'X-Api-Key': k, 'Idempotency-Key': 'child-key-1' } }); const ab = await a.json(); process.stdout.write('@@' + JSON.stringify({ status: r.status, code: b.code, act: { status: a.status, code: ab.code } }) + '\\n', () => process.exit(0)); });`;
  const r = spawnSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', code], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, CONFIG_DIR: dir, DATA_SOURCE: 'mock', AUTH_ENABLED: 'false' } });
  const m = /@@(.*)/.exec(r.stdout || '');
  assert.ok(m, `자식이 답하지 않음: ${(r.stderr || '').slice(-600)}`);
  return JSON.parse(m[1]);
}

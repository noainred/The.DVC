/**
 * v3.141.0 — '이 백업이 지금 도는가'(poller.backupRunning)와 겹친 실행의 결과가 원장에 남는가. 가짜 Director 를 실제 폴러로 조회한다.
 */
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_SOURCE = 'live';
process.env.SSRF_ALLOW_LOOPBACK = 'true';
const { config } = await import('../src/config.js');
const P = await import('../src/bareos/poller.js');
const St = await import('../src/bareos/settings.js');
const reg = await import('../src/bareos/registry.js');
const { precheckJob } = await import('../src/publicapi/actionRun.js');
const N = await import('../src/bareos/notify.js');
const { startFakeDirector } = await import('./_fakeBareosDirector.js');

const MIN = 60_000; const real = Date.now; let off = 0;
const p2 = (n) => String(n).padStart(2, '0');
const fmt = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
let rows = []; let fd; let fd2; let did; let n = 0; let onRecent = null; let onRow = null;
const R = (name, jobid, st, s, e) => ({ jobid, name, job: `${name}.x`, type: 'B', level: 'I', jobstatus: st, starttime: s ? fmt(s) : '', endtime: e ? fmt(e) : '', jobbytes: 1, jobfiles: 1, joberrors: 0 });
const names = () => reg.jobDigests().map((j) => ({ name: j.bareosJob, enabled: true }));
const add = () => { n += 1; return reg.addJob({ vcenterId: 'vc-1', vmId: `m${n}`, vmName: `vm${n}`, bareosJob: `job-${n}`, client: 'c', storage: 's', pool: 'p', schedule: '', level: 'Incremental', enabled: true, createdBy: 'x', directorId: did }); };
const dig = (j) => reg.jobDigests().find((x) => x.id === j.id);
const run = (j) => P.backupRunning(dig(j));
const reconcile = () => P.pollOnce({ trigger: 'manual' });
const tickClock = async () => { off += 5; };
const fins = (j) => dig(j).recentRuns.map((r) => `${r.jobid}${r.status}`);

before(async () => {
  Date.now = () => real() + off;
  const handle = (c) => {
    if (c === '.jobs') return { jobs: names() };
    if (c.startsWith('list jobs days')) { onRecent?.(); return { jobs: rows }; }
    onRow?.();
    const m = /jobid=(\d+)/.exec(c); return { jobs: rows.filter((x) => m && x.jobid === Number(m[1])) };
  };
  fd = await startFakeDirector({ name: 'portal', password: 'pw', handle });
  fd2 = await startFakeDirector({ name: 'portal2', password: 'pw', handle });
  did = St.addDirector({ name: 'D', host: '127.0.0.1', port: fd.port, consoleName: 'portal', password: 'pw', timeoutMs: 5000 }).director.id;
  St.saveSettings({ sites: [{ vcenterId: 'vc-1', directorId: did }] });
});
after(async () => { Date.now = real; await fd?.close(); await fd2?.close(); });

test('대조 전에는 모름 → 대조하면 돈다 · 안 돈다 → 끝나면 안 돈다', async () => {
  const a = add(); const b = add(); const now = Date.now();
  assert.deepEqual([run(a), run(b)], [null, null]);
  rows = [R(a.bareosJob, 11, 'R', now - MIN), R(b.bareosJob, 12, 'T', now - 9 * MIN, now - 5 * MIN)];
  await reconcile();
  assert.deepEqual([run(a), run(b)], [true, false]);
  rows[0] = R(a.bareosJob, 11, 'T', now - MIN, now);
  await reconcile();
  assert.equal(run(a), false);
  rows[0] = R(a.bareosJob, 13, 'C'); await reconcile();
  assert.equal(run(a), true, '줄 서 있는 것도 포함');
  rows.shift(); await reconcile();
  assert.equal(run(a), null, '끝을 못 본 채 목록에서 사라졌다');
});

test('도는 실행 뒤에 줄 선 실행 — 앞 실행의 결과가 원장에 남고, 뒤가 취소돼도 앞은 도는 중이다', async () => {
  const j = add(); const now = Date.now(); const N = j.bareosJob;
  rows = [R(N, 21, 'T', now - 90 * MIN, now - 80 * MIN)]; await reconcile();
  rows.push(R(N, 22, 'R', now - 5 * MIN)); await reconcile();
  rows = [rows[0], rows[1], R(N, 23, 'A', null, now)];
  await reconcile();
  assert.deepEqual([run(j), dig(j).lastRun.jobid], [true, 23], '번호가 큰 실행은 끝났지만 22 는 돌고 있다');
  rows[1] = R(N, 22, 'T', now - 5 * MIN, now + 2 * MIN);
  await reconcile();
  assert.deepEqual([run(j), fins(j)], [false, ['21T', '22T', '23A']]);
  assert.ok(dig(j).lastOkAt > now, '마지막 성공 시각도 22 의 것');
  const saved = JSON.parse(fs.readFileSync(path.join(config.configDir, 'bareos-jobs.json'), 'utf8')).jobs.find((x) => x.id === j.id);
  assert.deepEqual(saved.finishedRuns.map((r) => r.jobid), [21, 22, 23], '파일에도 남는다');
});

test('처음 끝난 실행이 겹쳤어도 — 지난 대조 때 돌던 것이면 넣는다 · 그보다 옛 실행은 넣지 않는다', async () => {
  const j = add(); const now = Date.now(); const N = j.bareosJob;
  rows = [R(N, 30, 'E', now - 99 * MIN, now - 98 * MIN), R(N, 31, 'R', now - 5 * MIN)];
  await reconcile();
  assert.deepEqual(fins(j), [], '등록하기 전의 실패를 끌어오지 않는다(실패 메일이 쏟아진다)');
  rows = [rows[0], R(N, 31, 'E', now - 5 * MIN, now), R(N, 32, 'R', now)];
  await reconcile();
  assert.deepEqual([fins(j), run(j)], [['31E'], true]);
});

test('포탈이 재시작해 지난 대조를 잊어도 겹친 실행의 결과를 넣는다 · 포탈이 끝을 본 실행은 다음 대조 전이라도 안 돈다', async () => {
  const j = add(); const now = Date.now(); const N = j.bareosJob;
  rows = [R(N, 51, 'T', now - 90 * MIN, now - 80 * MIN)]; await reconcile();
  P._resetPollerForTest();
  rows.push(R(N, 52, 'E', now - 9 * MIN, now - 2 * MIN), R(N, 53, 'R', now - 2 * MIN)); await reconcile();
  assert.deepEqual([fins(j), run(j)], [['51T', '52E'], true]);
  reg.applyRunRow(j.id, { jobid: 53, status: 'T', startedAt: now - 2 * MIN, endedAt: now });
  assert.equal(run(j), false);
});

test('승인 화면의 사전 점검 — 예약 실행이 도는 중 · 확인 못 함 · 돌지 않음을 가려 말하고 막지는 않는다', async () => {
  const text = (j) => precheckJob('backup-run', j.id, { id: 'k', writeActions: [] }).items.map((x) => x.text).filter((t) => t.startsWith('같은 잡이'));
  const a = add();
  assert.deepEqual(text(a), ['같은 잡이 돌고 있지 않음'], '앞 시험의 대조가 있다');
  rows = [R(a.bareosJob, 61, 'R', Date.now())]; await reconcile();
  assert.deepEqual(text(a), ['같은 잡이 지금 돌고 있음(예약 실행) — 뒤이어 실행']);
  P._resetPollerForTest();
  assert.deepEqual(text(a), ['같은 잡이 도는지 확인 못 함']);
  await reconcile();
});

test('실패 메일 — 뒤 번호가 먼저 끝나 커서가 지나간 뒤에 앞 번호가 실패해도 한 번 알린다(재시작해도 두 번은 아니다)', async () => {
  const sent = []; const offFail = N.onBareosFailures((rs) => sent.push(...rs.map((r) => r.jobid)));
  try {
    const j = add(); const now = Date.now(); const nm = j.bareosJob;
    rows = [R(nm, 70, 'T', now - 90 * MIN, now - 80 * MIN)]; await reconcile(); await N.tick();
    rows.push(R(nm, 71, 'R', now - 5 * MIN)); await reconcile(); await N.tick();
    rows.push(R(nm, 72, 'A', null, now)); await reconcile(); await N.tick();
    sent.length = 0; N._resetForTest();   // 포탈 재시작 — 판정한 시각을 상태 파일에서 읽는다
    rows[1] = R(nm, 71, 'E', now - 5 * MIN, now + MIN); await tickClock(); await reconcile(); await N.tick();
    assert.deepEqual(sent, [71]);
    await N.tick(); N._resetForTest(); await reconcile(); await N.tick();
    assert.deepEqual(sent, [71], '판정한 시각은 상태 파일에 남는다');
    // 판정 시각을 모르는 옛 상태 파일(업그레이드 직후) — 커서 앞의 실패는 쏟지 않는다
    const rec = reg.getJob(j.id);
    assert.deepEqual(N.collectBareosFailures([rec], { since: 1, runs: { [j.id]: 72 } }).rows, []);
    const last = { ...rec.finishedRuns.find((r) => r.jobid === 71), checkedAt: 900 };
    assert.deepEqual(N.collectBareosFailures([{ ...rec, finishedRuns: [], lastRun: last }], { since: 1, runs: { [j.id]: 71 }, judged: { [j.id]: 800 } }).rows, [], '커서 자신은 확인 시각이 새로워져도 다시 알리지 않는다');
    assert.deepEqual(N.collectBareosFailures([{ ...rec, runsEpoch: 5 }], { since: Date.now() + 9e9, runs: { [j.id]: 72 }, judged: { [j.id]: 1 } }).marks.judged[j.id] > 1, true, '세대가 바뀌면 새로 센다');
  } finally { offFail(); }
});

test('등록하기 전에 끝난 실패는 앞 번호가 나중에 끝나도 넣지 않는다', async () => {
  const j = add(); const now = Date.now(); const nm = j.bareosJob;
  rows = [R(nm, 60, 'R', now - 99 * MIN), R(nm, 61, 'E', now - 90 * MIN, now - 80 * MIN), R(nm, 62, 'E', now - 70 * MIN, now - 60 * MIN), R(nm, 64, 'T', now - 50 * MIN, now - 40 * MIN)];
  await reconcile();
  rows[0] = R(nm, 60, 'T', now - 99 * MIN, now); await reconcile(); await reconcile();
  assert.deepEqual(fins(j), ['60T', '64T']);
});

test('조회하는 사이에 다시 묶인 대상 — 포탈이 보낸 실행의 옛 결과도 넣지 않는다', async () => {
  const j = add(); const now = Date.now(); const nm = j.bareosJob;
  reg.markPending(j.id, { jobid: 90, by: 'x' });
  rows = [R(nm, 90, 'E', now - 9 * MIN, now - 8 * MIN)];
  onRow = () => { onRow = null; assert.equal(reg.rebindJobs([{ id: j.id, bareosJob: nm, client: 'c', storage: 's', pool: 'p' }])[0].ok, true); };
  await P.pollOnce({ trigger: 'manual', reconcile: false });
  assert.equal(onRow, null, '조회 도중에 다시 묶었다');
  assert.deepEqual([fins(j), dig(j).lastRun], [[], null]);
  reg.markPending(j.id, { jobid: 1, by: 'x' });
  rows = [R(nm, 1, 'T', now, now)];
  await P.pollOnce({ trigger: 'manual', reconcile: false });
  assert.deepEqual([fins(j), dig(j).pending], [['1T'], null], '다시 묶은 뒤에 보낸 실행은 넣는다');
});

test('첫 결과가 들어오는 대조에서 함께 끝난 다음 실행도 넣는다', async () => {
  const j = add(); const now = Date.now(); const nm = j.bareosJob;
  rows = [R(nm, 65, 'R', now)]; await reconcile();
  rows = [R(nm, 65, 'E', now, now + 1000), R(nm, 66, 'E', now + 2000, now + 3000), R(nm, 67, 'R', now + 4000)]; await reconcile();
  assert.deepEqual([fins(j), run(j)], [['65E', '66E'], true]);
});

test('조회하는 사이에 대상이 다시 묶이면(재설치) 옛 카탈로그의 행을 넣지 않는다', async () => {
  const j = add(); const now = Date.now(); const nm = j.bareosJob;
  rows = [R(nm, 80, 'T', now - 90 * MIN, now - 80 * MIN)]; await reconcile();
  rows.push(R(nm, 81, 'E', now - 9 * MIN, now - 8 * MIN), R(nm, 82, 'E', now - 7 * MIN, now - 6 * MIN));
  onRecent = () => { onRecent = null; assert.equal(reg.rebindJobs([{ id: j.id, bareosJob: nm, client: 'c', storage: 's', pool: 'p' }])[0].ok, true); };
  await reconcile();
  assert.equal(onRecent, null, '조회 도중에 다시 묶었다');
  assert.deepEqual([fins(j), dig(j).lastRun], [[], null]);
  rows = [R(nm, 1, 'E', now, now)]; await reconcile();
  assert.deepEqual(fins(j), ['1E'], '새 카탈로그의 행은 넣는다');
});

test('대상이 없어 최근 실행을 묻지 않은 대조는 본 것이 아니다 — 그 뒤 등록한 대상은 모름', async () => {
  const d2 = St.addDirector({ name: 'D2', host: '127.0.0.1', port: fd2.port, consoleName: 'portal2', password: 'pw', timeoutMs: 5000 }).director.id;
  const j = reg.addJob({ vcenterId: 'vc-2', vmId: 'z', vmName: 'z', bareosJob: 'job-z', client: 'c', storage: 's', pool: 'p', schedule: '', level: 'Full', enabled: true, createdBy: 'x', directorId: d2 });
  rows = []; await reconcile(); assert.equal(run(j), false);
  reg.deleteJob(j.id, { directorId: d2 });
  await reconcile();
  rows = [R('job-z', 7, 'R', Date.now())];
  const k = reg.addJob({ vcenterId: 'vc-2', vmId: 'z', vmName: 'z', bareosJob: 'job-z', client: 'c', storage: 's', pool: 'p', schedule: '', level: 'Full', enabled: true, createdBy: 'x', directorId: d2 });
  assert.equal(run(k), null);
  await reconcile(); assert.equal(run(k), true);
});

test('Director 가 끊기면 — 안 돈다가 아니라 모름, 포탈이 보낸 실행은 끝을 볼 때까지 true', async () => {
  const a = add(); const b = add(); const now = Date.now();
  rows = [R(a.bareosJob, 41, 'T', now - 9 * MIN, now - 5 * MIN)];
  await reconcile();
  assert.equal(run(a), false);
  const file = path.join(config.configDir, St.FILE_NAME); const good = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, '{ broken'); St._resetForTest();
  assert.equal(run(a), null, '설정을 못 읽으면 어느 Director 인지 모른다');
  fs.writeFileSync(file, good); St._resetForTest();
  reg.markPending(b.id, { jobid: 42, by: 'x' });
  await fd.close();
  off += 29 * MIN;
  assert.equal(run(a), false, '대조를 한 번 거르는 정도로는 바뀌지 않는다');
  off += 2 * MIN; await P.pollOnce({ trigger: 'manual' });
  assert.deepEqual([run(a), run(b)], [null, true]);
});

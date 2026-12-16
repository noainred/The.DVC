/**
 * CPU 안정성 R1(설계 docs/design/cpu-stability — 사용자 신고 'node 한 프로세스 CPU 가 높다', 2026-12-16) 회귀.
 *  - 프로세스 · 스레드별 CPU 표본(perf/cpuUsage.js) — /proc stat 파싱 · 분류 · 창 계산 · 못 읽은 값은 null
 *  - 프로파일 요약(perf/cpuProfileSummary.js) — 자기 시간 · 모듈 · 시작한 기능(owner) · GC · 유휴 제외
 *  - 직접 · 자동 채취(perf/cpuProfile.js) — 동시 1건 · 연속 창 · 간격 하한 · 하루 상한 · 기록 상한
 *  - 실제 워커가 메인 스레드를 프로파일링한다(inspector connectToMainThread — 포트를 열지 않는다)
 *  - 루프 창 다운샘플은 CPU null 을 0 으로 읽지 않는다
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpu2915-'));
process.env.CONFIG_DIR = dir;

const { parseTaskStat, classifyThread, threadPct, createCpuSampler, readThreadTicks } = await import('../src/perf/cpuUsage.js');
const { summarizeProfile, moduleOf, ownerOf } = await import('../src/perf/cpuProfileSummary.js');
const cp = await import('../src/perf/cpuProfile.js');
const { savePerfSettings, loadPerfSettings, _resetPerfSettingsCache, DEFAULTS } = await import('../src/perf/settings.js');
const { downsampleMax } = await import('../src/perf/stats.js');

test('parseTaskStat — comm 에 공백 · 괄호가 있어도 마지막 ) 뒤에서 14 · 15번째 필드를 읽는다', () => {
  const line = '1234 (node (x) y) S 1 1234 1234 0 -1 4194560 100 0 0 0 517 33 0 0 20 0 15 0 100 0 0';
  assert.deepEqual(parseTaskStat(line), { utime: 517, stime: 33 });
  assert.equal(parseTaskStat('garbage'), null);
  assert.equal(parseTaskStat('1 (a) S 1 2'), null);   // 필드 부족 — 0 으로 만들지 않는다
});

test('classifyThread — 메인은 tid, libuv 는 이름, 나머지는 그 밖', () => {
  assert.equal(classifyThread('100', 'node', 100), 'main');
  assert.equal(classifyThread('101', 'libuv-worker', 100), 'libuv');
  assert.equal(classifyThread('102', 'node', 100), 'other');
});

test('threadPct — 한 코어 = 100%, 새로 생긴 스레드는 0 에서 시작, 틱 100Hz', () => {
  const prev = new Map([['1', { cls: 'main', ticks: 100 }], ['2', { cls: 'libuv', ticks: 10 }]]);
  const cur = new Map([['1', { cls: 'main', ticks: 2100 }], ['2', { cls: 'libuv', ticks: 310 }], ['3', { cls: 'other', ticks: 50 }]]);
  // 30초 창: 메인 2000틱 = 20초 → 66.7% · libuv 300틱 = 3초 → 10% · 새 스레드 50틱 = 0.5초 → 1.7%
  assert.deepEqual(threadPct(prev, cur, 30_000, 100), { mainPct: 66.7, libuvPct: 10, otherPct: 1.7, threads: 3 });
  assert.equal(threadPct(prev, null, 30_000), null);
});

test('createCpuSampler — 첫 호출은 기준점(null), 이후 창 사용률 · 스레드 못 읽으면 스레드 필드만 null', () => {
  let t = 0; let u = { user: 0, system: 0 };
  const s = createCpuSampler({ now: () => t, cpuUsage: () => u, readThreads: () => null });
  assert.equal(s.sample(), null);
  t = 10_000; u = { user: 4_000_000, system: 1_000_000 };   // 10초 동안 사용자 4초 · 시스템 1초
  assert.deepEqual(s.sample(), { cpuPct: 50, cpuUserPct: 40, cpuSysPct: 10, mainPct: null, libuvPct: null, otherPct: null, threads: null });
});

test('readThreadTicks — 리눅스면 이 프로세스의 메인 스레드를 찾는다', { skip: process.platform !== 'linux' }, () => {
  const m = readThreadTicks();
  assert.ok(m && m.size >= 1);
  assert.ok([...m.values()].some((x) => x.cls === 'main'));
});

function fakeProfile() {
  // root → poller(server/src/storage/poller.js) → insert(server/src/storage/db.js) · root → (idle) · root → (garbage collector)
  const nodes = [
    { id: 1, callFrame: { functionName: '(root)', url: '' }, children: [2, 4, 5] },
    { id: 2, callFrame: { functionName: 'tick', url: 'file:///opt/vp/app/server/src/storage/poller.js', lineNumber: 9 }, children: [3] },
    { id: 3, callFrame: { functionName: 'insert', url: 'file:///opt/vp/app/server/src/storage/db.js', lineNumber: 99 }, children: [6] },
    { id: 4, callFrame: { functionName: '(idle)', url: '' } },
    { id: 5, callFrame: { functionName: '(garbage collector)', url: '' } },
    { id: 6, callFrame: { functionName: 'parse', url: 'file:///opt/vp/app/server/node_modules/fast-xml-parser/src/x.js', lineNumber: 1 } },
  ];
  // 표본: insert 6ms · parse 2ms · idle 10ms · gc 2ms (1ms 간격)
  const samples = []; const timeDeltas = [];
  const add = (id, n) => { for (let i = 0; i < n; i++) { samples.push(id); timeDeltas.push(1000); } };
  add(3, 6); add(6, 2); add(4, 10); add(5, 2);
  return { nodes, samples, timeDeltas, startTime: 0, endTime: 20_000 };
}

test('summarizeProfile — 유휴는 바쁨에서 빼고, 자기 시간 · 모듈 · 시작한 기능(owner) · GC 를 바쁨 대비로', () => {
  const s = summarizeProfile(fakeProfile());
  assert.equal(s.wallMs, 20); assert.equal(s.busyMs, 10); assert.equal(s.busyPct, 50);
  assert.equal(s.gcPct, 20);
  assert.equal(s.functions[0].name, 'insert · server/src/storage/db.js:100');
  assert.equal(s.functions[0].pct, 60);
  assert.equal(s.modules.find((m) => m.name === 'npm:fast-xml-parser').pct, 20);
  // owner = 가장 바깥 server/src 프레임(storage/poller.js) → 폴더 단위 · leaf = 가장 안쪽 server/src 프레임
  const o = s.owners.find((x) => x.name === 'server/src/storage/poller.js');
  assert.ok(o, JSON.stringify(s.owners));
  assert.equal(o.pct, 80);
  assert.equal(o.leaf, 'server/src/storage/db.js');
  // 절대 설치 경로는 싣지 않는다
  assert.ok(!JSON.stringify(s).includes('/opt/vp'));
});

test('moduleOf · ownerOf — 경로 분류', () => {
  assert.equal(moduleOf('file:///x/server/src/metrics/db.js'), 'server/src/metrics/db.js');
  assert.equal(moduleOf('file:///x/node_modules/@scope/pkg/a.js'), 'npm:@scope/pkg');
  assert.equal(moduleOf('node:internal/streams/readable'), 'node:internal/streams');
  assert.equal(moduleOf('', '(garbage collector)'), '(GC)');
  assert.equal(ownerOf('server/src/metrics/db.js'), 'server/src/metrics/db.js');
  assert.equal(ownerOf('server/src/index.js'), 'server/src/index.js');
  assert.equal(ownerOf('npm:x'), null);
});

test('perf 설정 — CPU 자동 채취 기본값 · 범위 · 빈 값은 미지정', () => {
  _resetPerfSettingsCache();
  assert.equal(loadPerfSettings().cpuAutoProfile, true);
  assert.equal(loadPerfSettings().cpuAutoPct, DEFAULTS.cpuAutoPct);
  const n = savePerfSettings({ cpuAutoPct: 10, cpuAutoWindows: '', cpuProfileSeconds: 999, cpuAutoProfile: false });
  assert.equal(n.cpuAutoPct, 50);                 // 하한
  assert.equal(n.cpuAutoWindows, DEFAULTS.cpuAutoWindows);   // 빈 값은 하한으로 승격하지 않는다
  assert.equal(n.cpuProfileSeconds, 60);          // 상한
  assert.equal(n.cpuAutoProfile, false);
  _resetPerfSettingsCache();
  assert.equal(loadPerfSettings().cpuAutoPct, 50);   // 파일에서 다시 읽어도 같다
  savePerfSettings({ cpuAutoPct: 85, cpuAutoProfile: true, cpuProfileSeconds: 20 });
});

/**
 * 가짜 상주 워커 — 채취 요청(postMessage)을 log.workers 에 쌓고, 테스트가 emit 으로 답한다(답에는 그 요청의 id 를 싣는다).
 * terminate 를 부르면 기록한다 — 상주 워커는 terminate 하면 안 된다(SIGABRT 경합 — cpuProfileWorker.js 머리말).
 */
function fakeFactory(log) {
  return () => {
    const h = {};
    log.created = (log.created || 0) + 1;
    const w = {
      on: (ev, fn) => { h[ev] = fn; }, unref() {},
      terminate: () => { log.terminated = (log.terminated || 0) + 1; },
      postMessage: (m) => { log.workers.push({ data: m, emit: (ev, v) => h[ev]?.(ev === 'message' && v && typeof v === 'object' ? { id: m.id, ...v } : v) }); },
    };
    return w;
  };
}

test('startCpuProfile — 동시 1건 · 요약을 기록에 남기고 상한을 지킨다', () => {
  const log = { workers: [] };
  cp._resetCpuProfileForTest({ factory: fakeFactory(log) });
  const a = cp.startCpuProfile({ seconds: 3, by: 'admin' });
  assert.equal(a.ok, true); assert.equal(a.seconds, 5);   // 하한 5초
  assert.equal(cp.startCpuProfile({}).busy, true);
  log.workers[0].emit('message', { ok: true, summary: { ...summarizeProfile(fakeProfile()), seconds: 5 } });
  assert.equal(cp.cpuProfileStatus().running, null);
  const items = cp.listCpuProfiles();
  assert.equal(items.length, 1); assert.equal(items[0].by, 'admin'); assert.equal(items[0].topOwner.name, 'server/src/storage/poller.js');
  assert.ok(cp.getCpuProfile(items[0].id).functions.length > 0);
  // 실패도 진행 중 상태를 푼다
  cp.startCpuProfile({ seconds: 5 });
  log.workers[1].emit('message', { ok: false, error: 'boom' });
  assert.equal(cp.cpuProfileStatus().running, null);
  assert.match(cp.cpuProfileStatus().lastError.error, /boom/);
  // 상한
  for (let i = 0; i < cp.KEEP + 5; i++) { cp.startCpuProfile({ seconds: 5 }); log.workers.at(-1).emit('message', { ok: true, summary: { seconds: 5 } }); }
  assert.equal(cp.listCpuProfiles().length, cp.KEEP);
  // 상주 워커 하나 — 채취가 수십 번이어도 한 번만 만들고 terminate 하지 않는다
  assert.equal(log.created, 1);
  assert.equal(log.terminated || 0, 0);
  // 늦게 온 이전 채취의 답은 버린다(id 가 다르다)
  cp.startCpuProfile({ seconds: 5 });
  const stale = log.workers.at(-2);
  stale.emit('message', { ok: true, summary: { seconds: 99 } });
  assert.ok(cp.cpuProfileStatus().running, '다른 id 의 답으로 진행 중 채취를 끝내지 않는다');
  log.workers.at(-1).emit('message', { ok: true, summary: { seconds: 5 } });
  // 워커가 죽으면 진행 중 채취를 실패로 끝내고 다음 채취 때 새로 만든다
  cp.startCpuProfile({ seconds: 5 });
  log.workers.at(-1).emit('exit', 1);
  assert.equal(cp.cpuProfileStatus().running, null);
  assert.match(cp.cpuProfileStatus().lastError.error, /끝났습니다/);
  cp.startCpuProfile({ seconds: 5 });
  assert.equal(log.created, 2);
  log.workers.at(-1).emit('message', { ok: true, summary: { seconds: 5 } });
  // 재시작해도 남는다(파일)
  assert.ok(fs.existsSync(path.join(dir, 'perf-cpu-profiles.json')));
});

test('onCpuWindow — 임계 이상 창이 N개 이어져야 · 간격 하한 · 하루 상한 · 못 읽은 창은 연속을 끊지 않는다', () => {
  const log = { workers: [] };
  cp._resetCpuProfileForTest({ factory: fakeFactory(log) });
  _resetPerfSettingsCache();
  savePerfSettings({ cpuAutoProfile: true, cpuAutoPct: 85, cpuAutoWindows: 3, cpuAutoCooldownMin: 30, cpuAutoPerDay: 2, cpuProfileSeconds: 10 });
  const T = Date.UTC(2026, 11, 16, 3, 0, 0);
  const hi = { mainPct: 95, eluPct: 10 };
  assert.equal(cp.onCpuWindow(hi, { now: T }), null);
  assert.equal(cp.onCpuWindow({ mainPct: null, eluPct: null }, { now: T }), null);   // 못 읽음 — 연속 유지
  assert.equal(cp.onCpuWindow(hi, { now: T }), null);
  const r = cp.onCpuWindow(hi, { now: T });
  assert.equal(r?.ok, true); assert.equal(log.workers.length, 1);
  assert.equal(log.workers[0].data.seconds, 10);
  log.workers[0].emit('message', { ok: true, summary: { seconds: 10 } });
  assert.equal(cp.listCpuProfiles()[0].reason, 'auto');
  assert.equal(cp.listCpuProfiles()[0].trigger.metric, 'main');
  // 낮은 창이 끼면 연속이 끊긴다
  cp.onCpuWindow(hi, { now: T }); cp.onCpuWindow({ mainPct: 20 }, { now: T });
  assert.equal(cp.cpuProfileStatus().auto.streak, 0);
  // 간격 하한(30분) 안에서는 다시 하지 않는다
  for (let i = 0; i < 3; i++) cp.onCpuWindow(hi, { now: T + 10 * 60_000 });
  assert.equal(log.workers.length, 1);
  assert.ok(cp.cpuProfileStatus().auto.skipped.cooldown >= 1);
  // 간격이 지나면 두 번째(하루 상한 2)
  for (let i = 0; i < 3; i++) cp.onCpuWindow(hi, { now: T + 31 * 60_000 });
  assert.equal(log.workers.length, 2);
  log.workers[1].emit('message', { ok: true, summary: { seconds: 10 } });
  // 하루 상한에 닿으면 더 하지 않는다
  for (let i = 0; i < 3; i++) cp.onCpuWindow(hi, { now: T + 62 * 60_000 });
  assert.equal(log.workers.length, 2);
  assert.ok(cp.cpuProfileStatus().auto.skipped.daily >= 1);
  // 메인 스레드 값이 없으면 ELU 로 판정한다
  cp._resetCpuProfileForTest({ factory: fakeFactory(log) });
  for (let i = 0; i < 3; i++) cp.onCpuWindow({ mainPct: null, eluPct: 99 }, { now: T });
  assert.equal(log.workers.length, 3);
  assert.equal(cp.cpuProfileStatus().running.reason, 'auto');
  // 끄면 하지 않는다
  log.workers[2].emit('message', { ok: true, summary: {} });
  savePerfSettings({ cpuAutoProfile: false });
  cp._resetCpuProfileForTest({ factory: fakeFactory(log) });
  for (let i = 0; i < 6; i++) cp.onCpuWindow(hi, { now: T });
  assert.equal(log.workers.length, 3);
  savePerfSettings({ cpuAutoProfile: true, cpuAutoWindows: 4, cpuAutoPerDay: 6, cpuProfileSeconds: 20 });
});

test('downsampleMax — 키를 고를 수 있고 null 은 0 으로 읽지 않는다', () => {
  const w = [{ maxMs: 5, cpuPct: null }, { maxMs: 1, cpuPct: 0 }, { maxMs: 2, cpuPct: 40 }, { maxMs: 9, cpuPct: null }];
  assert.deepEqual(downsampleMax(w, 2, 'cpuPct').map((x) => x.cpuPct), [0, 40]);
  assert.deepEqual(downsampleMax(w, 2).map((x) => x.maxMs), [5, 9]);   // 기본 키는 그대로
});

test('실제 워커가 메인 스레드를 프로파일링한다(포트 없이) — 바쁜 함수가 요약 상위에 나온다', async () => {
  // 실제 상주 워커 — 테스트를 짧게 하려고 채취 길이만 2초로 바꿔 전달한다
  cp._resetCpuProfileForTest({ factory: () => {
    const w = new (require_worker())(new URL('../src/perf/cpuProfileWorker.js', import.meta.url));
    const post = w.postMessage.bind(w);
    w.postMessage = (m) => post({ ...m, seconds: 2 });
    return w;
  } });
  const r = cp.startCpuProfile({ seconds: 5, by: 't' });
  assert.equal(r.ok, true);
  // 2초 동안 메인을 바쁘게(동기 루프) — 단, 워커 메시지를 받으려면 중간에 양보해야 한다
  const until = Date.now() + 2500;
  function busySpin2915() { let x = 0; const end = Date.now() + 50; while (Date.now() < end) x += Math.sqrt(x + 1); return x; }
  while (Date.now() < until) { busySpin2915(); await new Promise((res) => setImmediate(res)); }
  for (let i = 0; i < 100 && cp.cpuProfileStatus().running; i++) await new Promise((res) => setTimeout(res, 100));
  const st = cp.cpuProfileStatus();
  assert.equal(st.running, null, JSON.stringify(st));
  assert.equal(st.lastError, null, JSON.stringify(st.lastError));
  const item = cp.getCpuProfile(cp.listCpuProfiles()[0].id);
  assert.ok(item.samples > 100, `표본 ${item.samples}`);
  // 바쁜 함수는 최적화로 인라인될 수 있어 이름 대신 파일로 본다 — 이 테스트 파일의 프레임이 바쁜 시간의 대부분이어야 한다.
  assert.ok(item.busyPct > 50, `바쁨 ${item.busyPct}%`);
  assert.match(item.functions[0].name, /cpuStability2915\.test\.js/, JSON.stringify(item.functions.slice(0, 5)));
  // 같은 상주 워커로 한 번 더(채취마다 워커를 만들고 끝내면 부하 시 SIGABRT — 2026-12-16 실측)
  const r2 = cp.startCpuProfile({ seconds: 5 });
  assert.equal(r2.ok, true);
  for (let i = 0; i < 100 && cp.cpuProfileStatus().running; i++) await new Promise((res) => setTimeout(res, 100));
  assert.equal(cp.cpuProfileStatus().lastError, null);
  assert.equal(cp.listCpuProfiles().length, 2);
  assert.equal(await cp.closeCpuProfiler(), true);   // 세션을 먼저 끊고 terminate — 테스트 프로세스가 끝나게
});

test('상주 워커 소스 고정 — 채취마다 만들고 끝내지 않는다(terminate 는 정리 함수에만)', () => {
  const src = fs.readFileSync(new URL('../src/perf/cpuProfile.js', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  assert.equal((src.match(/\.terminate\(/g) || []).length, 1);
  assert.match(src, /export async function closeCpuProfiler[\s\S]*?\.terminate\(/);
  const ws = fs.readFileSync(new URL('../src/perf/cpuProfileWorker.js', import.meta.url), 'utf8');
  assert.match(ws, /parentPort\.on\('message'/);
  assert.ok(!/process\.exit\(/.test(ws));
});

import { Worker } from 'node:worker_threads';
function require_worker() { return Worker; }

// 2026-12-16 운영 프로파일(‘시작한 기능’ 1위가 focusmon/db.js 78% · security/sealedInput.js 28.7%)에서 찾은 요약의 두 결함:
//   ① 모든 /api 요청 맨 앞의 미들웨어가 그 뒤 요청 처리 전체의 '시작한 기능' 으로 잡혔다(next() 는 다음 처리를 자기 스택 안에서 부른다)
//   ② SQL · 압축처럼 Node 내부에서 끝나는 시간은 함수 표에 'all' 로만 보여 어느 포탈 함수가 불렀는지 알 수 없었다
test('summarizeProfile — 요청의 시작한 기능은 라우터 뒤의 첫 포탈 프레임(앞선 미들웨어가 아니다) · 포탈 함수(가장 안쪽) 표가 Node 내부 시간을 부른 함수로 돌린다', async () => {
  const { isRouterFrame } = await import('../src/perf/cpuProfileSummary.js');
  const P = 'file:///opt/vp/app/server';
  const nodes = [
    { id: 1, callFrame: { functionName: '(root)', url: '' }, children: [2, 20, 30] },
    // 요청: 미들웨어(sealedInput) → next → 라우터 → 라우트 핸들러 → db 함수 → node:sqlite all
    { id: 2, callFrame: { functionName: 'sealedInputGuard', url: `${P}/src/security/sealedInput.js`, lineNumber: 80 }, children: [3, 9] },
    { id: 3, callFrame: { functionName: 'next', url: `${P}/node_modules/express/lib/router/index.js`, lineNumber: 280 }, children: [4, 8] },
    { id: 4, callFrame: { functionName: 'handle', url: `${P}/node_modules/express/lib/router/layer.js`, lineNumber: 95 }, children: [5] },
    { id: 5, callFrame: { functionName: 'getData', url: `${P}/src/routes/api/focusMon.js`, lineNumber: 400 }, children: [6, 10] },
    { id: 6, callFrame: { functionName: 'readMetric', url: `${P}/src/focusmon/db.js`, lineNumber: 192 }, children: [7] },
    { id: 7, callFrame: { functionName: 'all', url: '' } },
    { id: 8, callFrame: { functionName: 'match', url: `${P}/node_modules/express/lib/router/layer.js`, lineNumber: 110 } },   // 틀 자체의 시간(라우터 안쪽에 포탈 프레임 없음)
    { id: 9, callFrame: { functionName: 'sealedInputPath', url: `${P}/src/security/secretVault.js`, lineNumber: 900 } },          // 미들웨어가 스스로 쓴 시간
    { id: 10, callFrame: { functionName: 'json', url: `${P}/node_modules/express/lib/response.js`, lineNumber: 250 }, children: [11] },
    { id: 11, callFrame: { functionName: 'stringify', url: '' } },   // 응답 직렬화 — 라우터 프레임이 아니므로 라우트의 것
    // 타이머에서 시작한 폴러(요청 아님): 예전과 같다
    { id: 20, callFrame: { functionName: 'backfillSlice', url: `${P}/src/focusmon/rollup.js`, lineNumber: 131 }, children: [21] },
    { id: 21, callFrame: { functionName: 'minutesWithoutSum', url: `${P}/src/focusmon/db.js`, lineNumber: 320 }, children: [22] },
    { id: 22, callFrame: { functionName: 'all', url: '' } },
    { id: 30, callFrame: { functionName: '(idle)', url: '' } },
  ];
  const samples = []; const timeDeltas = [];
  const add = (id, n) => { for (let i = 0; i < n; i++) { samples.push(id); timeDeltas.push(1000); } };
  add(7, 40); add(8, 5); add(9, 3); add(11, 10); add(22, 30); add(5, 2); add(30, 10);   // 바쁨 90ms
  const s = summarizeProfile({ nodes, samples, timeDeltas, startTime: 0, endTime: 100_000 });
  const own = Object.fromEntries(s.owners.map((o) => [o.name, o.ms]));
  assert.deepEqual(own, {
    'server/src/routes/api/focusMon.js': 52,     // 핸들러 2 + SQL 40 + 응답 직렬화 10 — 미들웨어가 아니라 그 라우트 **파일**(폴더로 뭉치지 않는다)
    'server/src/focusmon/rollup.js': 30,         // 타이머에서 시작한 일은 가장 바깥 포탈 프레임 그대로
    '(요청 처리 틀 · express)': 5,                // 라우터 안쪽에 포탈 프레임이 없는 시간
    'server/src/security/sealedInput.js': 3,     // 미들웨어가 스스로 쓴 시간만
  });
  assert.equal(s.owners[0].leaf, 'server/src/focusmon/db.js', '가장 안쪽 포탈 모듈은 예전처럼 함께 적는다');
  const call = Object.fromEntries(s.callers.map((o) => [o.name, o.ms]));
  assert.deepEqual(call, {
    'readMetric · server/src/focusmon/db.js:193': 40,          // 함수 표에는 'all · (native)' 70ms 한 줄뿐 — 여기서 둘로 갈린다
    'minutesWithoutSum · server/src/focusmon/db.js:321': 30,
    'getData · server/src/routes/api/focusMon.js:401': 12,      // 자기 시간 2 + 응답 직렬화 10
    'sealedInputPath · server/src/security/secretVault.js:901': 3,
  });
  assert.equal(s.functions[0].name, 'all · (native)');
  assert.equal(s.functions[0].ms, 70);
  assert.equal(s.callers[0].pct, 44.4);
  // 라우터 프레임 판정 — 다음 처리로 넘기는 것만(응답 도우미 · 다른 패키지는 아니다)
  assert.equal(isRouterFrame('file:///x/node_modules/express/lib/router/route.js'), true);
  assert.equal(isRouterFrame('file:///x/node_modules/router/lib/layer.js'), true);
  assert.equal(isRouterFrame('file:///x/node_modules/express/lib/response.js'), false);
  assert.equal(isRouterFrame('file:///x/server/src/routes/api/router/x.js'), false);
  assert.equal(isRouterFrame(''), false);
  assert.equal(ownerOf('server/src/routes/api/focusMon.js'), 'server/src/routes/api/focusMon.js');
  assert.equal(ownerOf('server/src/routes/admin.js'), 'server/src/routes/admin.js');
  assert.equal(ownerOf('server/src/focusmon/db.js'), 'server/src/focusmon/db.js');
  assert.equal(ownerOf('server/src/storage/collectors/isilon.js'), 'server/src/storage/collectors', '라우트가 아닌 것은 예전처럼 두 단계');
  // 예전 가짜 프로파일(요청 아님)의 결과는 그대로 + callers
  const old = summarizeProfile(fakeProfile());
  assert.deepEqual(old.callers.map((c) => [c.name, c.ms]), [['insert · server/src/storage/db.js:100', 8]]);
});

// v3.92.1 Chromium 실측에서 찾은 것: 라우터 단위 포장(util/asyncRoute.js) · 조각 실행(util/timeSlice.js)이 '시작한 기능' 을 가져가 실제 라우트 · 폴러가 가려졌다.
test('summarizeProfile — 대신 불러 주기만 하는 모듈(asyncRoute · timeSlice)은 건너뛰고 그 안쪽 포탈 프레임이 시작한 기능 · 안쪽이 없으면 그 모듈 그대로', async () => {
  const { PASS_THROUGH_MODULES } = await import('../src/perf/cpuProfileSummary.js');
  const P = 'file:///opt/vp/app/server';
  const nodes = [
    { id: 1, callFrame: { functionName: '(root)', url: '' }, children: [2, 10, 20, 30] },
    // 요청: 라우터 → asyncRoute 포장 → 핸들러 → SQL
    { id: 2, callFrame: { functionName: 'handle', url: `${P}/node_modules/express/lib/router/layer.js`, lineNumber: 95 }, children: [3] },
    { id: 3, callFrame: { functionName: 'wrapped', url: `${P}/src/util/asyncRoute.js`, lineNumber: 60 }, children: [4, 6] },
    { id: 4, callFrame: { functionName: 'getEvents', url: `${P}/src/routes/api/focusMon.js`, lineNumber: 779 }, children: [5] },
    { id: 5, callFrame: { functionName: 'all', url: '' } },
    { id: 6, callFrame: { functionName: 'then', url: '' } },   // 포장 자신의 시간(안쪽 포탈 프레임 없음)
    // 조각 실행: timeSlice 의 runSlicedTxn → 부른 쪽 콜백(metrics/db.js)
    { id: 10, callFrame: { functionName: 'runSlicedTxn', url: `${P}/src/util/timeSlice.js`, lineNumber: 127 }, children: [11, 13] },
    { id: 11, callFrame: { functionName: 'sliceMs', url: `${P}/src/metrics/db.js`, lineNumber: 242 }, children: [12] },
    { id: 12, callFrame: { functionName: 'run', url: '' } },
    { id: 13, callFrame: { functionName: 'now', url: '' } },   // 조각 틀 자신의 시간
    // 포장 둘이 겹쳐도 안쪽의 진짜 기능
    { id: 20, callFrame: { functionName: 'wrapped', url: `${P}/src/util/asyncRoute.js`, lineNumber: 60 }, children: [21] },
    { id: 21, callFrame: { functionName: 'runSlicedTxn', url: `${P}/src/util/timeSlice.js`, lineNumber: 127 }, children: [22] },
    { id: 22, callFrame: { functionName: 'exportAll', url: `${P}/src/routes/api/export.js`, lineNumber: 10 } },
    { id: 30, callFrame: { functionName: '(idle)', url: '' } },
  ];
  const samples = []; const timeDeltas = [];
  const add = (id, n) => { for (let i = 0; i < n; i++) { samples.push(id); timeDeltas.push(1000); } };
  add(5, 20); add(6, 2); add(12, 30); add(13, 4); add(22, 7); add(30, 10);
  const s = summarizeProfile({ nodes, samples, timeDeltas, startTime: 0, endTime: 73_000 });
  assert.deepEqual(Object.fromEntries(s.owners.map((o) => [o.name, o.ms])), {
    'server/src/metrics/db.js': 30,              // 조각 틀이 아니라 그 일을 맡긴 모듈
    'server/src/routes/api/focusMon.js': 20,     // 포장이 아니라 그 라우트 파일
    'server/src/routes/api/export.js': 7,
    'server/src/util/timeSlice.js': 4,           // 안쪽에 포탈 프레임이 없는 시간은 지어내지 않고 그 모듈 이름 그대로
    'server/src/util/asyncRoute.js': 2,
  });
  assert.deepEqual([...PASS_THROUGH_MODULES].sort(), ['server/src/util/asyncRoute.js', 'server/src/util/timeSlice.js']);
  // 목록의 파일이 실제로 있다(이름이 바뀌면 조용히 무력해진다)
  const fsm = await import('node:fs');
  for (const m of PASS_THROUGH_MODULES) assert.ok(fsm.statSync(new URL(`../../${m}`, import.meta.url)).isFile(), m);
});

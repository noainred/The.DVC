/**
 * test/focusMonUnlimited3118.test.js — v3.118.0 서버 집중 모니터링 동시 수집 상한 없음(2026-12-22 사용자 '동시 수행 갯수 무제한').
 *  예전 상한: 수집 3건 · 수집당 20대 · 전체 40대 · 계속 수집 20대 · 노드당 40대. 숫자만 풀면 뒤쪽 경로가 40 · 200 대에서 조용히 잘렸다 — 그 경로까지 고정한다.
 *  ① 수집 건수 · 대수 · 재시작 복원  ② 라우트(시작 · 보기 · 한도 칸)  ③ 엣지 동기화 상태 · 부하 · 내려가는 대상  ④ 노드 수집기(기본 무제한 · env 로만 상한 · 나눠 열기)
 *  ⑤ 기록(실행 기록의 대상 · 한 틱에 여러 묶음)
 */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'focusmonunl3118-'));
const rm = () => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } };
after(() => { rm(); process.once('exit', rm); });
process.env.CONFIG_DIR = DIR;
process.env.DATA_SOURCE = 'live';
process.env.FOCUSMON_SSH_KEY = '';
process.env.AUTH_SECRET = 'test-secret-unl-3118-xxxxxxxxxxxxxxxxxxxxxxxxxxxx';
delete process.env.FOCUSMON_MAX_STREAMS;

const express = (await import('express')).default;
const { api } = await import('../src/routes/api.js');
const svc = await import('../src/focusmon/service.js');
const store = await import('../src/focusmon/store.js');
const registry = await import('../src/focusmon/registry.js');
const RUN = await import('../src/focusmon/runner.js');
const REC = await import('../src/focusmon/recorder.js');
const db = await import('../src/focusmon/db.js');
const edge = await import('../src/central/focusMonEdge.js');
const worker = await import('../src/agent/focusMonWorker.js');

const N = 250; // 예전 상한(3 · 20 · 40)과 뒤쪽의 조용한 자르기(40 · 200)를 모두 넘는 수
const reg = registry.importCsv(Array.from({ length: N }, (_, i) => `u-${i},10.50.${i >> 7}.${(i & 127) + 1},22,dvcmon,edge-u`).join('\n'), { agents: ['edge-u'], mode: 'all', by: 't' });
assert.equal(reg.ok, true, JSON.stringify(reg).slice(0, 300));
const IDS = registry.listTargets().map((t) => t.id);
assert.equal(IDS.length, N);

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = { username: 'a', role: 'admin', scope: null }; next(); });
app.use('/api', api);
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
after(() => { svc.stopFocusMon(); srv.close(); });
const call = async (method, p, body) => {
  const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};
beforeEach(() => { for (const s of store.listSessions()) store.stopSession(s.id); });

test('① 계속 수집 하나에 250대 · 수집 건수도 제한 없음 · 재시작해도 잘리지 않는다', () => {
  assert.equal(store.startSession({ targets: IDS.slice(0, 240), mode: 'record', interval: 10 }).session.targets.length, 240);
  for (const id of IDS.slice(240)) assert.equal(store.startSession({ targets: [id], mode: 'record', interval: 10 }).ok, true);
  assert.equal(store.listSessions().length, 11);
  store._resetForTest();
  assert.equal(store.listSessions().length, 11);
  assert.equal(store.activeTargetIds().size, N, '재시작 뒤 이어 받는 대상 수');
});

test('② 라우트 — 250대 시작 · 250대 보기(40대에서 자르지 않는다) · 한도 칸 없음', async () => {
  const s = await call('POST', '/api/tools/focus-mon/sessions', { targets: IDS, interval: 2, mode: 'record' });
  assert.equal(s.status, 200, JSON.stringify(s.body).slice(0, 200)); assert.equal(s.body.session.targets.length, N);
  const v = await call('GET', `/api/tools/focus-mon/data?view=overview&win=5&targets=${IDS.join(',')}`);
  assert.equal(v.status, 200); assert.equal(v.body.targets.length, N, '수정 전: 40대만');
  const m = await call('GET', '/api/tools/focus-mon');
  for (const k of ['maxPerSession', 'maxSessions', 'maxTotal', 'maxRecord']) assert.equal(k in m.body.limits, false, k);
});

test('③ 엣지 동기화 — 200대를 넘는 상태 · 부하도 받고 대상을 모두 내려보낸다 · 엣지도 그만큼 받는다', () => {
  store.startSession({ targets: IDS, interval: 2, mode: 'record' });
  const now = Date.now();
  const r = edge.handleEdgeSync('edge-u', {
    sentAt: now,
    status: Object.fromEntries(IDS.map((id) => [id, { state: 'ok', lastSampleAt: now, interval: 2 }])),
    load: Object.fromEntries(IDS.map((id) => [id, { windowS: 30, cpuPct: 0.5 }])),
  }, now);
  assert.equal(r.ok, true); assert.equal(r.targets.length, N);
  assert.equal(IDS.filter((id) => store.statusOf(id)?.state === 'ok').length, N, '수정 전: 200');
  assert.equal(IDS.filter((id) => store.loadOf(id)).length, N, '수정 전: 200');
  assert.ok(worker.KNOWN_MAX >= registry.MAX_TARGETS);
  const src = fs.readFileSync(new URL('../src/agent/focusMonWorker.js', import.meta.url), 'utf8');
  assert.match(src, /data\.targets\.slice\(0, KNOWN_MAX\)/);
});

test('④ 노드 수집기 — 기본은 무제한 · 값을 넣은 노드만 상한 · 한 번에 START_BURST 대씩 연다', () => {
  assert.equal(RUN.MAX_STREAMS, Infinity);
  for (const x of [undefined, '', '0', '-1', 'abc']) assert.equal(RUN.maxStreamsOf(x), Infinity, String(x));
  assert.equal(RUN.maxStreamsOf('300'), 300);
  const got = [];
  const runner = RUN.createRunner({ keys: null, sink: { sample() {}, procs() {}, load() {}, status: (id, st) => got.push([id, st.state]) } });
  const want = Array.from({ length: 100 }, (_, i) => ({ id: `fm-d${String(i).padStart(7, '0')}`, host: '192.0.2.1', port: 22, username: 'x', interval: 10, demo: true }));
  try {
    assert.equal(runner.reconcile(want).running, RUN.START_BURST);
    assert.equal(Object.keys(runner.statuses()).length, 100, '기다리는 대상도 상태가 있다');
    assert.equal(got.filter(([, s]) => s === 'connecting').length, 60, '조용히 빼지 않는다');
    assert.equal(runner.reconcile(want).running, 80);
    assert.equal(got.filter(([, s]) => s === 'connecting').length, 60, '기다리는 동안 다시 알리지 않는다');
    assert.equal(runner.reconcile(want.slice(0, 90)).running, 90);
    assert.deepEqual(got.filter(([, s]) => s === 'stopped').length, 10, '기다리다 빠진 대상은 멈춤으로');
    assert.equal(got.some(([, s]) => s === 'limit'), false);
  } finally { runner.stopAll(); }
});

test('⑤ 기록 — 실행 기록에 대상 전부 · 한 틱에 400줄을 넘게 쓴다', async () => {
  if (!(await db.available())) return;
  const now = Date.now();
  await db.writeRun({ id: 'fs-aaaaaaaaaa', started: now, ended: null, by: 't', mode: 'record', interval: 2, targets: IDS });
  assert.equal((await db.listRuns(now - 1000)).find((x) => x.id === 'fs-aaaaaaaaaa').targets.length, N, '수정 전: 40');
  REC._setFreeSpaceForTest(() => ({ free: 1e12, total: 2e12 }));
  try {
    for (let i = 0; i < 1500; i++) store.queueEvent(IDS[i % N], 'tune', `시험 ${i}`, now + i, { scope: 'server' });
    const before = store.pendingWrites(); assert.ok(before >= 1500, String(before));
    await REC.recordTick(now);
    assert.equal(store.pendingWrites(), 0, '수정 전: 400줄만 쓰고 나머지는 다음 틱');
  } finally { REC._setFreeSpaceForTest(null); }
});

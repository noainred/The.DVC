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
process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'true';
process.env.AUTH_SECRET = 'test-secret-for-collect-worker-route-0123456789';
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [
  { id: 'vc-a', name: 'A 법인 vCenter', host: 'https://addr-a.corp.invalid', username: 'svc-account-a', password: 'pw-secret-a', location: { city: 'Seoul', country: 'KR' } },
  { id: 'vc-b', name: 'B 법인 vCenter', host: 'https://addr-b.corp.invalid', username: 'svc-account-b', password: 'pw-secret-b', pollIntervalSec: 300 },
  { id: 'vc-site', name: '엣지 위임', host: 'https://addr-s.corp.invalid', username: 'svc-account-s', password: 'pw-secret-s', collectMode: 'site' },
] }));

const express = (await import('express')).default;
const disp = await import('../src/collectWorker/vcenterDispatch.js');
const settings = await import('../src/collectWorker/settings.js');
const { registerCollectWorkers, _setCollectWorkersKickForTest } = await import('../src/routes/admin/collectWorkers.js');
// 라우트가 뒤에서 걸어 두는 갱신(실제 store.refresh)은 시험의 배분 상태와 겹쳐 돈다 — 세기만 한다(점검 C10 — 흔들림의 원인이었다).
let kicks = 0;
_setCollectWorkersKickForTest(() => { kicks += 1; });
const { buildVcenterWorkerView, phaseOf, LATE_FACTOR, MIN_CORES } = await import('../src/collectWorker/statusView.js');
const { autoVcWorkerCount, maxVcWorkerCount } = await import('../src/collectWorker/assign.js');
const { parseMemAvailable } = await import('../src/util/memAvailable.js');
const { planAssignment } = await import('../src/collectWorker/assign.js');

// 가짜 감독 — 작업자를 띄우지 않는다(이 파일은 라우트 · 본문 · 넘기기 규칙을 본다. 실제 작업자는 collectWorkerVcenter · Tls 시험).
const mkSup = () => {
  const state = new Map(); const calls = [];
  return { calls, state,
    ensure(n) { if (!state.has(n)) state.set(n, 'ready'); }, stop: async (n) => { state.delete(n); return true; },
    resume(n) { calls.push(['resume', n]); state.set(n, 'ready'); return true; },
    haltKind: 'deaths',
    status() { return [...state].map(([name, st]) => ({ name, state: st, pid: 4242, starts: 1, restarts: 0, cpuPct: 12.5, rss: 300 * 1048576, heapUsed: 1, inflight: 0, haltReason: st === 'halted' ? (this.haltKind === 'version' ? '포탈 코드가 디스크에서 바뀌었습니다(v1 → v2) — 포탈이 재시작하면 작업자가 다시 뜹니다' : '10분 안에 5번 끝났습니다') : '', haltKind: st === 'halted' ? this.haltKind : null, asks: 3, notes: 0, talkDropped: 0 })); },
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
  _setCollectWorkersKickForTest(null);
  await new Promise((r) => srv.close(() => r()));
  // 라우트가 뒤에서 걸어 둔 갱신(kick)이 설정 폴더에 쓰는 중일 수 있다 — 한 박자 기다리고 지우기를 다시 시도한다(점검 C10: 50번에 한 번 ENOTEMPTY).
  await new Promise((r) => setTimeout(r, 100));
  try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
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
  assert.ok(v.intervalMs > 0 && v.probationMs > 0 && v.countMax === Math.min(settings.COUNT_MAX, maxVcWorkerCount(16)) && v.minCores === MIN_CORES && v.heapMb > 0, '주기 · 상한 숫자는 응답에 실린다(화면에 박지 않는다)');
  // vCenter 별 수집 주기(등록부 pollIntervalSec)가 줄에 실린다 — '오래됨' 판정의 기준(전역 주기가 아니다). 정하지 않은 vCenter 는 전역 주기.
  assert.deepEqual(v.targets.map((t) => t.intervalMs), [v.intervalMs, 300_000, v.intervalMs]);
  assert.ok('cpuWindowMs' in v.portal, '포탈 CPU 의 측정 창도 응답에 실린다(화면에 30초를 박지 않는다)');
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
  assert.deepEqual(saved().vcenter, { enabled: false, count: 0, pins: { 'vc-a': 'vc-2' }, rev: 0 });
  assert.equal((await call('POST', '/collect-workers/vcenter/rebalance', 'owner', {})).status, 409, '꺼져 있으면 다시 배정할 것이 없다');
  const on = await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: true });
  assert.equal(on.status, 200);
  assert.deepEqual(saved().vcenter, { enabled: true, count: 0, pins: { 'vc-a': 'vc-2' }, rev: settings.ENABLE_REV }, '화면에서 켜면 판이 함께 적힌다');
  assert.equal(on.j.vcenter.configured.enabled, true);
  assert.equal((await call('PUT', '/collect-workers/vcenter', 'owner', { count: 3 })).status, 200);
  assert.deepEqual(saved().vcenter, { enabled: true, count: 3, pins: { 'vc-a': 'vc-2' }, rev: settings.ENABLE_REV }, '작업자 수만 바뀐다');
  assert.equal((await call('POST', '/collect-workers/vcenter/pin', 'owner', { id: 'vc-a', worker: null })).status, 200);
  assert.deepEqual(saved().vcenter.pins, {});
  assert.equal((await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: false, count: 0 })).status, 200);
  assert.deepEqual(saved().vcenter, { enabled: false, count: 0, pins: {}, rev: settings.ENABLE_REV }, '끄면 판은 그대로 둔다(다시 켤 때 다시 적는다)');
  const acts = auditLines().filter((l) => l.target === '수집 작업자(vCenter)').map((l) => l.action);
  assert.deepEqual(acts, ['수집 작업자 고정', '수집 작업자 켜기', '수집 작업자 설정 변경', '수집 작업자 고정 풀기', '수집 작업자 끄기']);
  // 작업자 수의 상한은 코어의 절반(16코어 → 8개 — 재점검 반증 E-4: 코어와 무관하게 16개까지 받았다). 응답의 countMax 와 같은 값이다(화면의 선택지).
  const over = await call('PUT', '/collect-workers/vcenter', 'owner', { count: 9 });
  assert.deepEqual({ s: over.status, code: over.j.code, reason: over.j.reason }, { s: 400, code: 'count-over-cores', reason: '이 서버의 코어(16개)에서는 작업자를 8개까지 둘 수 있습니다(코어의 절반).' });
  assert.equal((await call('PUT', '/collect-workers/vcenter', 'owner', { count: 8 })).status, 200);
  assert.equal((await call('GET', '/collect-workers', 'admin')).j.vcenter.countMax, 8);
  assert.equal((await call('PUT', '/collect-workers/vcenter', 'owner', { count: 0 })).status, 200);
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
  fs.writeFileSync(FILE, JSON.stringify({ vcenter: { enabled: true, count: 3, pins: {}, rev: settings.ENABLE_REV } })); settings._resetCollectWorkerSettingsCache();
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
  // 판이 달라 멈춘 작업자(포탈 재시작 대기)는 다시 시도해도 곧바로 다시 멈춘다 — '요청했습니다'(200)로 답하지 않는다(재확인 운영: 200 ok 만 돌려주고 다시 멈췄다)
  sup.haltKind = 'version'; sup.state.set('vc-1', 'halted');
  const keepResume = sup.resume; sup.resume = (n) => { sup.calls.push(['resume', n]); return true; };   // 다시 띄워도 판이 달라 멈춘 채다
  const rv = await call('POST', '/collect-workers/vcenter/resume', 'owner', { worker: 'vc-1' });
  assert.deepEqual({ s: rv.status, code: rv.j.code }, { s: 409, code: 'needs-restart' });
  assert.ok(rv.j.reason.startsWith('다시 띄우지 못했습니다 — 포탈 코드가 디스크에서 바뀌었습니다') && rv.j.reason.includes('재시작'));
  assert.equal((await call('GET', '/collect-workers', 'admin')).j.vcenter.workers.find((w) => w.name === 'vc-1').haltKind, 'version');
  sup.resume = keepResume; sup.haltKind = 'deaths'; sup.state.set('vc-1', 'ready'); sup.calls.length = 0; sup.calls.push(['resume', 'vc-1']);
  assert.ok(kicks >= 1, '바꾼 뒤에는 다음 주기를 기다리지 않고 한 번 맞춘다(뒤 갱신을 건다)');
  assert.equal((await call('POST', '/collect-workers/vcenter/rebalance', 'owner', {})).status, 200);
  fs.writeFileSync(FILE, JSON.stringify({ vcenter: { enabled: false, count: 0, pins: {} } })); settings._resetCollectWorkerSettingsCache();
  await disp.syncVcenterWorkers([{ id: 'vc-a', host: 'h' }]);
});

test('설정 폴더에 쓸 수 없어도 끌 수 있다 — 메모리에서 끄고, 저장하지 못했다는 것을 응답 · 조회 · 감사가 말한다(재시작하면 다시 켜진다)', async () => {
  // 재점검 운영 3(실측): 켠 채로 설정 폴더가 읽기 전용 · 디스크 가득이면 끄기가 HTTP 500 이었고, '서버 로그 확인' 이라는데 로그는 0줄이었다
  cores = 16; useDeps();
  assert.equal((await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: true })).status, 200);
  const keep = fs.readFileSync(FILE, 'utf8');
  fs.rmSync(FILE); fs.mkdirSync(FILE); fs.writeFileSync(path.join(FILE, 'x'), '1');   // 원자 쓰기의 이름 바꾸기가 실패한다(루트에서도)
  const errs = []; const orig = console.error; console.error = (...a) => errs.push(a.join(' '));
  try {
    const bad = await call('PUT', '/collect-workers/vcenter', 'owner', { count: 2 });
    assert.deepEqual({ s: bad.status, code: bad.j.code }, { s: 500, code: 'save-failed' });
    assert.ok(bad.j.reason.includes('설정 폴더의 권한 · 디스크') && !bad.text.includes(DIR), '경로 · 오류 원문을 싣지 않는다');
    const off = await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: false });
    assert.deepEqual({ s: off.status, ok: off.j.ok, unsaved: off.j.unsaved, cfg: off.j.vcenter.configured.enabled, flag: off.j.vcenter.unsaved }, { s: 200, ok: true, unsaved: true, cfg: false, flag: true });
    assert.match(off.j.warning, /^껐습니다 — 다만 설정 파일에 저장하지 못했습니다\(설정 폴더의 권한 · 디스크 확인\)\. 포탈이 재시작하면 다시 켜집니다\. /);
    assert.ok(off.j.warning.includes('COLLECT_WORKERS_DISABLE=1'));
    assert.equal((await call('GET', '/collect-workers', 'admin')).j.vcenter.unsaved, true, '조회도 계속 말한다(새로 고쳐도 사라지지 않는다)');
    assert.equal((await disp.syncVcenterWorkers([{ id: 'vc-a', host: 'h' }])).enabled, false, '실제로 꺼진다(다음 맞추기가 작업자를 내린다)');
    assert.equal(errs.filter((l) => l.startsWith('[collect-worker] 설정을 저장하지 못했습니다(')).length, 2, '실패마다 로그 한 줄');
    assert.ok(auditLines().some((l) => l.action === '수집 작업자 끄기' && String(l.detail).includes('파일에 저장하지 못함(재시작하면 다시 켜짐)')));
  } finally { console.error = orig; fs.rmSync(FILE, { recursive: true, force: true }); fs.writeFileSync(FILE, keep); }
  // 저장이 다시 되면 표지가 사라진다
  const again = await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: false });
  assert.deepEqual({ s: again.status, unsaved: again.j.unsaved, flag: again.j.vcenter.unsaved }, { s: 200, unsaved: undefined, flag: false });
  assert.equal(saved().vcenter.enabled, false);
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
  const v = buildVcenterWorkerView({ status, registry, snapshot, env: { now, intervalMs: 30_000, probationMs: 180_000, heapMb: 1024, memAvailable: 8e9, memTotal: 16e9, portalRss: 5e8 } });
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
  assert.equal(buildVcenterWorkerView({ status: { ...status, enabled: false }, registry, snapshot, env: { memAvailable: 500 * 1048576, heapMb: 1024 } }).cannot.code, 'memory');
  assert.equal(buildVcenterWorkerView({ status: { ...status, enabled: false }, registry, snapshot, env: { memAvailable: null, heapMb: 1024 } }).cannot, null, '메모리를 못 읽으면 그것으로 막지 않는다(모름 ≠ 부족)');
  assert.equal(buildVcenterWorkerView({ status: { ...status, enabled: false }, registry, snapshot, env: { memAvailable: 500 * 1048576 } }).cannot, null, '힙 상한을 넘겨받지 못했으면 그것으로 막지 않는다(기본값을 지어내지 않는다)');
  assert.equal(buildVcenterWorkerView({ status: { ...status, enabled: false }, registry: [{ id: 's', collectMode: 'site' }], snapshot, env: {} }).cannot.code, 'no-targets');
  assert.equal(phaseOf({ id: 'q' }, null), 'portal');
});

test('조회 본문(순수) — 화면 점검에서 고친 것: vCenter 별 주기 · 연결한 적 없는 vCenter · 작업자 상태 셋 · 상한 숫자 한 벌 · 단정하지 않는 사유', () => {
  const now = 2_000_000_000;
  const mk = (over = {}) => ({ configured: { enabled: true, count: 0, pins: {} }, enabled: true, reason: '', cores: 8, workers: [], assign: [], ...over });
  // W-M1 — '오래됨' 은 그 vCenter 의 수집 주기 기준(전역 주기 30초 · 고지연 vCenter 는 300초)
  const registry = [{ id: 'fast', name: 'F' }, { id: 'slow', name: 'S', pollIntervalSec: 300 }, { id: 'slow2', name: 'S2', pollIntervalSec: 300 }, { id: 'zero', name: 'Z', pollIntervalSec: 0 }];
  const snapshot = { vcenters: registry.map((r) => ({ id: r.id, status: 'connected' })), vms: [], hosts: [] };
  const assign = [
    { id: 'fast', worker: 'vc-1', confirmedAt: 1, lastOkAt: now - 100_000, via: 'worker' },      // 30초 × 3 을 넘김 — 늦음
    { id: 'slow', worker: 'vc-1', confirmedAt: 1, lastOkAt: now - 400_000, via: 'worker' },      // 300초 × 3 안 — 늦지 않음(전역 주기로 보면 늦음이었다)
    { id: 'slow2', worker: 'vc-1', confirmedAt: 1, lastOkAt: now - 900_001, via: 'worker' },     // 300초 × 3 을 넘김
    { id: 'zero', worker: 'vc-1', confirmedAt: 1, lastOkAt: now - 90_000, via: 'worker' },       // 0 = 전역 주기 · 딱 3배는 늦음이 아니다(넘어야 한다)
  ];
  const v = buildVcenterWorkerView({ status: mk({ assign }), registry, snapshot, env: { now, intervalMs: 30_000 } });
  assert.equal(LATE_FACTOR, 3);
  assert.deepEqual(v.targets.map((t) => [t.id, t.intervalMs, t.late]), [['fast', 30_000, true], ['slow', 300_000, false], ['slow2', 300_000, true], ['zero', 30_000, false]]);
  assert.equal(v.summary.late, 2);
  // 주기를 모르면 판정하지 않는다(null — 늦음 0 이 아니다) · 작업자가 맡지 않은 줄 · 한 번도 못 받은 줄도 판정하지 않는다
  const unk = buildVcenterWorkerView({ status: mk({ assign: [assign[0], { id: 'zero', worker: 'vc-1', confirmedAt: 1, via: 'worker' }] }), registry: [registry[0], registry[3]], snapshot, env: { now } });
  assert.deepEqual(unk.targets.map((t) => t.late), [null, null]); assert.equal(unk.summary.late, null);
  assert.equal(buildVcenterWorkerView({ status: mk({ enabled: false }), registry, snapshot, env: { now, intervalMs: 30_000 } }).summary.late, null, '꺼져 있으면 늦음을 세지 않는다');
  // 작업자가 맡지 않은 줄(포탈에 둠 · 되가져옴 · 넘기는 중)은 작업자의 마지막 수집 시각으로 늦음을 판정하지 않는다 — 그 줄의 '오래됨' 은 스냅샷(stale)이 말한다
  const notMine = buildVcenterWorkerView({ status: mk({ assign: [
    { id: 'fast', worker: 'vc-1', kept: true, keptReason: 'x', via: 'portal', lastOkAt: now - 900_000 },
    { id: 'slow', worker: 'vc-1', confirmedAt: 1, via: 'portal', fallbackAt: now - 5000, lastOkAt: now - 9_000_000 },
    { id: 'zero', worker: 'vc-1', firstTryAt: now - 1000, lastOkAt: now - 900_000 },
  ] }), registry: [registry[0], registry[1], registry[3]], snapshot, env: { now, intervalMs: 30_000 } });
  assert.deepEqual(notMine.targets.map((t) => [t.phase, t.late]), [['kept', null], ['fallback', null], ['probation', null]]);
  assert.equal(notMine.summary.late, null);

  // W-M2 — 한 번도 연결하지 못한 vCenter 의 수량은 모름(0 이 아니다) · 까닭(스냅샷의 error · hint)을 싣는다. 마지막 정상값을 이월 중이면 그 수량.
  const reg2 = [{ id: 'never', name: 'N' }, { id: 'held', name: 'H' }, { id: 'ok0', name: 'O' }, { id: 'mnt', name: 'M', maintenance: true }];
  const snap2 = { vcenters: [{ id: 'never', status: 'unreachable', error: 'connect ECONNREFUSED', hint: '방화벽 · 주소를 확인하세요' }, { id: 'held', status: 'unreachable', stale: true, error: 'ETIMEDOUT' }, { id: 'ok0', status: 'connected' }, { id: 'mnt', status: 'maintenance', maintenance: true }],
    vms: [{ vcenterId: 'held' }, { vcenterId: 'held' }], hosts: [{ vcenterId: 'held' }] };
  const v2 = buildVcenterWorkerView({ status: mk({ enabled: false }), registry: reg2, snapshot: snap2, env: { now } });
  assert.deepEqual(v2.targets.map((t) => [t.id, t.vms, t.hosts]), [['never', null, null], ['held', 2, 1], ['ok0', 0, 0], ['mnt', null, null]], '연결됨의 0 은 0 · 연결한 적 없음 · 값 없이 점검 중은 모름');
  assert.deepEqual([v2.targets[0].error, v2.targets[0].hint, v2.targets[0].stale], ['connect ECONNREFUSED', '방화벽 · 주소를 확인하세요', false]);
  assert.equal(v2.targets[2].error, undefined, '연결된 줄에는 오류 칸이 없다');
  assert.deepEqual({ vms: v2.summary.vms, partial: v2.summary.vmsPartial }, { vms: 2, partial: true });

  // W-M4 — 처음 띄우는 중 · 다시 띄우는 중 · 꺼짐을 가른다(꺼진 것을 '다시 띄우는 중' 에 넣지 않는다)
  const ws = [{ name: 'vc-1', state: 'starting', restarts: 0 }, { name: 'vc-2', state: 'starting', restarts: 2 }, { name: 'vc-3', state: 'backoff', restarts: 1, nextStartAt: now + 4000 }, { name: 'vc-4', state: 'stopped', restarts: 0 }, { name: 'vc-5', state: 'ready' }, { name: 'vc-6', state: 'halted' }];
  const v3 = buildVcenterWorkerView({ status: mk({ workers: ws }), registry, snapshot, env: { now } });
  assert.deepEqual({ r: v3.summary.workersReady, h: v3.summary.workersHalted, d: v3.summary.workersDown, s: v3.summary.workersStarting, x: v3.summary.workersStopped }, { r: 1, h: 1, d: 2, s: 1, x: 1 });
  assert.deepEqual(v3.workers.map((w) => w.nextStartAt), [null, null, now + 4000, null, null, null], '다음 시도 시각은 감독이 알려 줄 때만');

  // W-L4 — 상한 숫자는 한 벌: 코어 문턱은 배정 계산에서 · 작업자 수 상한과 힙은 넘겨받은 것(기본값을 지어내지 않는다)
  assert.equal(autoVcWorkerCount(MIN_CORES, 1), 1); assert.equal(autoVcWorkerCount(MIN_CORES - 1, 1), 0);
  assert.deepEqual({ min: v.minCores, max: v.countMax, heap: v.heapMb, win: v.portal.cpuWindowMs }, { min: MIN_CORES, max: null, heap: null, win: null });
  const full = buildVcenterWorkerView({ status: mk(), registry, snapshot, env: { now, countMax: 12, heapMb: 2048, portalCpuWindowMs: 20_000 } });
  // 작업자 수 상한 = 설정의 상한과 코어에서 정한 상한(코어의 절반 — 재점검 반증 E-4) 가운데 작은 쪽. 코어를 모르면 설정의 상한 그대로(지어내지 않는다).
  assert.deepEqual({ max: full.countMax, heap: full.heapMb, win: full.portal.cpuWindowMs }, { max: 4, heap: 2048, win: 20_000 });
  assert.equal(buildVcenterWorkerView({ status: mk({ cores: 64 }), registry, snapshot, env: { now, countMax: 12 } }).countMax, 12);
  assert.equal(buildVcenterWorkerView({ status: mk({ cores: null }), registry, snapshot, env: { now, countMax: 12 } }).countMax, 12);
  const few = buildVcenterWorkerView({ status: mk({ enabled: false, cores: MIN_CORES - 1 }), registry, snapshot, env: { now } });
  assert.equal(few.cannot.code, 'cores'); assert.ok(few.cannot.reason.includes(`코어 ${MIN_CORES}개부터`));
  // W-L11 — 코어 수를 모르면 자동 개수도 모른다(0 이 아니다)
  assert.equal(buildVcenterWorkerView({ status: mk({ enabled: false, cores: null }), registry, snapshot, env: { now } }).autoCount, null);
  assert.equal(v.autoCount, 2);

  // W-L5 — 대상이 없는 까닭을 단정하지 않는다: 등록이 없는 것과 직접 수집하지 않는 것을 가르고, 까닭은 센 수로
  const none = buildVcenterWorkerView({ status: mk({ enabled: false }), registry: [], snapshot: null, env: { now } });
  assert.deepEqual(none.cannot, { code: 'no-targets', reason: '등록된 vCenter 가 없습니다.' });
  const noDirect = buildVcenterWorkerView({ status: mk({ enabled: false }), registry: [{ id: 's1', collectMode: 'site' }, { id: 's2', collectMode: 'site' }, { id: 'm', maintenance: true }], snapshot: null, env: { now } });
  assert.equal(noDirect.cannot.reason, '이 포탈이 직접 수집하는 vCenter 가 없습니다(등록 3곳 — 법인 엣지 위임 2 · 점검 중 1).');
  assert.ok(!/이\(가\)|을\(를\)|`/.test(JSON.stringify([none, noDirect, few].map((x) => x.cannot))), '사유 문구에 조사 병기 · 백틱이 없다');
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

test('비상용 끄기 · 켜짐의 판 — 환경 변수로 끄면 띄우지 않고 켜기를 거절한다 · 화면에서 켠 기록이 없는 켜짐은 꺼진 것으로 읽는다 · 메뉴가 보인다 · 데모 계정은 조회도 못 한다', async () => {
  const { demoGuestDenial } = await import('../src/auth/demoGuest.js');
  for (const p of ['/api/admin/collect-workers', '/api/admin/collect-workers/vcenter', '/api/admin/local-collector']) assert.ok(demoGuestDenial('GET', p), `데모 계정 조회 거절: ${p}`);
  const before = process.env.COLLECT_WORKERS_DISABLE;
  cores = 16;
  try {
    // ① 기본은 열려 있다 · '1' 일 때만 끈다
    delete process.env.COLLECT_WORKERS_DISABLE;
    assert.equal(settings.collectWorkersUnlocked(), true);
    // 비상용 스위치라 넉넉히 듣는다(재점검: 'true' · 'yes' 로 적으면 듣지 않아 끈 줄 알았는데 작업자가 떴다) — 켬으로 읽는 값 · 아닌 값
    for (const v of ['1', 'true', 'TRUE', ' yes ', 'On']) { process.env.COLLECT_WORKERS_DISABLE = v; assert.equal(settings.collectWorkersUnlocked(), false, `'${v}' 는 끈다`); }
    for (const v of ['0', 'false', 'no', 'off', '', '2', 'x']) { process.env.COLLECT_WORKERS_DISABLE = v; assert.equal(settings.collectWorkersUnlocked(), true, `'${v}' 로는 꺼지지 않는다`); }
    process.env.COLLECT_WORKERS_DISABLE = '1';
    useDeps({ unlocked: settings.collectWorkersUnlocked });
    assert.equal(settings.collectWorkersUnlocked(), false);
    const g = await call('GET', '/collect-workers', 'admin');
    assert.deepEqual({ locked: g.j.vcenter.locked, code: g.j.vcenter.cannot?.code, plan: g.j.vcenter.plan }, { locked: true, code: 'locked', plan: null });
    assert.equal(g.j.vcenter.cannot.reason, settings.COLLECT_WORKERS_LOCKED_REASON);
    assert.ok(g.j.vcenter.cannot.reason.includes('환경 변수 COLLECT_WORKERS_DISABLE 로') && g.j.vcenter.cannot.reason.includes('그 변수를 지우고 포탈을 다시 시작'), '무엇으로 꺼 두었는지 · 어떻게 푸는지 말한다');
    assert.ok(!g.j.vcenter.cannot.reason.includes('=1'), "값을 단정하지 않는다('yes' · 'true' 로도 걸린다)");
    const r = await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: true });
    assert.deepEqual({ s: r.status, code: r.j.code }, { s: 409, code: 'cannot-locked' });
    assert.notEqual(fs.existsSync(FILE) && saved().vcenter.enabled, true, '거절된 켜기는 저장하지 않는다');
    // 화면에서 켜 둔 설정이어도(판이 맞아도) 띄우지 않는다
    fs.writeFileSync(FILE, JSON.stringify({ vcenter: { enabled: true, count: 2, pins: {}, rev: settings.ENABLE_REV } })); settings._resetCollectWorkerSettingsCache();
    sup = mkSup(); useDeps({ unlocked: settings.collectWorkersUnlocked });
    const s = await disp.syncVcenterWorkers([{ id: 'vc-a', host: 'h' }, { id: 'vc-b', host: 'h' }]);
    assert.deepEqual({ enabled: s.enabled, reason: s.reason }, { enabled: false, reason: settings.COLLECT_WORKERS_LOCKED_REASON });
    assert.equal(sup.state.size, 0, '작업자를 띄우지 않았다');
    let direct = 0;
    disp._setVcenterDispatchDepsForTest({ sup, settings: settings.loadCollectWorkerSettings, cores: () => 16, unlocked: settings.collectWorkersUnlocked, direct: async (vc) => { direct += 1; return { vcenter: { id: vc.id } }; } });
    await disp.syncVcenterWorkers([{ id: 'vc-a', host: 'h' }]);
    await disp.collectVcenter({ id: 'vc-a', host: 'h' }, {});
    assert.equal(direct, 1, '포탈이 직접 수집한다');
    // 변수를 지우면 같은 파일로 켜진다
    delete process.env.COLLECT_WORKERS_DISABLE;
    sup = mkSup(); useDeps({ unlocked: settings.collectWorkersUnlocked });
    assert.equal((await disp.syncVcenterWorkers([{ id: 'vc-a', host: 'h' }, { id: 'vc-b', host: 'h' }])).enabled, true);
    // ② 켜짐의 판: 잠겨 있던 판에서 손으로 적어 둔 켜짐(rev 없음 · 낮음)은 꺼진 것으로 읽는다 — 판을 올리는 순간 누구도 누르지 않았는데 작업자가 뜨지 않는다
    for (const stale of [{ enabled: true, count: 2, pins: {} }, { enabled: true, rev: 1 }, { enabled: true, rev: '2' }, { enabled: true, rev: -1 }]) {
      fs.writeFileSync(FILE, JSON.stringify({ vcenter: stale })); settings._resetCollectWorkerSettingsCache();
      assert.equal(settings.loadCollectWorkerSettings().vcenter.enabled, false, JSON.stringify(stale));
      sup = mkSup(); useDeps({ unlocked: settings.collectWorkersUnlocked });
      const s2 = await disp.syncVcenterWorkers([{ id: 'vc-a', host: 'h' }]);
      assert.equal(s2.enabled, false);
      assert.equal(sup.state.size, 0, '띄우지 않았다');
    }
    assert.equal(JSON.parse(fs.readFileSync(FILE, 'utf8')).vcenter.enabled, true, '읽기만으로 파일을 고치지 않는다');
    // 화면(라우트)에서 켜면 판이 함께 적히고, 그 파일은 다음 기동에도 켜짐이다. 본문이 rev 를 보내도 받지 않는다.
    fs.rmSync(FILE, { force: true }); settings._resetCollectWorkerSettingsCache(); sup = mkSup(); useDeps();
    const on = await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: true, rev: 99 });
    assert.equal(on.status, 200, JSON.stringify(on.j).slice(0, 200));
    assert.deepEqual({ enabled: saved().vcenter.enabled, rev: saved().vcenter.rev }, { enabled: true, rev: settings.ENABLE_REV });
    settings._resetCollectWorkerSettingsCache();
    assert.equal(settings.loadCollectWorkerSettings().vcenter.enabled, true, '다시 읽어도 켜짐');
    const off = await call('PUT', '/collect-workers/vcenter', 'owner', { enabled: false });
    assert.equal(off.status, 200);
    assert.equal(saved().vcenter.enabled, false);
  } finally {
    if (before === undefined) delete process.env.COLLECT_WORKERS_DISABLE; else process.env.COLLECT_WORKERS_DISABLE = before;
    fs.rmSync(FILE, { force: true }); settings._resetCollectWorkerSettingsCache(); sup = mkSup(); useDeps();
  }
  // 메뉴가 보인다(v3.98.0 — 잠금을 풀었다). 검색 목록에도 나온다.
  const ui = fs.readFileSync(new URL('../../web/src/views/Settings.jsx', import.meta.url), 'utf8');
  const row = ui.slice(ui.indexOf("{ k: 'collect-workers'"), ui.indexOf("{ k: 'metrics'"));
  assert.ok(row.includes("group: 'collect'") && !/hidden: true|show: \(\) => false/.test(row), '수집 작업자 메뉴를 숨기지 않는다');
});

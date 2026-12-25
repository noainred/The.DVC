/**
 * 경로 주기 선언(dataflow/cadence.js) · 낡음 한도 · ‘판정 안 함’ · 관제판 묶음 — 이 표가 만들 수 있는 거짓을 막는다:
 *   ① 선언이 라우터와 어긋나기(새 경로를 빠뜨림 · 지운 경로가 남음)
 *   ② 요청할 때만 가는 연결이 시간이 지나 ‘낡음’ 이 되기 · 그 실패가 숨기
 *   ③ 중앙이 주기를 늘렸는데 기본 주기로 판정해 거짓 ‘낡음’ 이 나기 · 설정을 못 읽은 것을 ‘꺼짐’ 으로 읽어 판정이 사라지기
 *   ④ 묶음 · 엣지 칸의 수가 합계와 어긋나기 · 주장만 한 연결이 칸에 섞이기
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { CADENCE, cadenceOf, cadenceKind, periodFor } = await import('../src/dataflow/cadence.js');
const { buildDataFlow, CATS, BOARD_GROUPS, LINK_STATES, groupOfCat, kindOf, worstOf, STALE_MIN_MS, STALE_FACTOR } = await import('../src/dataflow/build.js');
const { declaredRoutes, gatherFlowInputs } = await import('../src/routes/api/dataFlow.js');
const { makeSettingPeriods, CADENCE_SETTINGS, pushCadenceErrors, _resetFlowCadenceForTest, _cadenceFilesForTest } = await import('../src/routes/api/flowCadence.js');
const { config } = await import('../src/config.js');

const M = 60_000, H = 60 * M;
const NOW = Math.floor(Date.now() / H) * H + 7 * M;
const idOf = (r) => `${r.side}:${r.method} ${r.path}`;
const DECL = declaredRoutes();

test('① 선언표가 실제 라우터 선언과 1:1 이다', () => {
  assert.ok(DECL.length >= 124, `전제: 라우터를 읽었다(${DECL.length})`);
  const ids = DECL.map(idOf);
  assert.deepEqual(ids.filter((id) => !cadenceOf(id)), [], '새 경로를 만들면 dataflow/cadence.js 에 주기(또는 주기가 없는 까닭)를 적는다');
  assert.deepEqual(Object.keys(CADENCE).filter((id) => !ids.includes(id)), [], '지운 경로의 선언이 남았다');
  assert.deepEqual(buildDataFlow({ now: NOW, routes: DECL }).uncadenced, []);
});

test('①-2 선언 한 줄마다 근거가 있다 — 정기면 주기와 그 자리, 아니면 까닭', () => {
  for (const [id, c] of Object.entries(CADENCE)) {
    if (cadenceKind(id) === 'periodic') {
      assert.ok(c.everyMs >= 1000 && c.everyMs <= 24 * H, `${id} 주기 ${c.everyMs}`);
      assert.ok(typeof c.src === 'string' && c.src.length > 5, `${id} 근거`);
      const file = c.src.split(' ')[0];
      assert.ok(fs.existsSync(new URL(`../src/${file}`, import.meta.url)), `${id}: 근거 파일 ${file} 이 있다`);
      // 환경 변수로 바뀐다고 적었으면 그 이름이 근거 파일에 실제로 있다(손으로 적은 이름이 틀리면 안내가 거짓이 된다)
      if (c.env) {
        const text = fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
        assert.ok(text.includes(c.env) || fs.readFileSync(new URL('../src/config.js', import.meta.url), 'utf8').includes(c.env), `${id}: ${c.env}`);
      }
    } else assert.ok(typeof c.why === 'string' && c.why.length > 5, `${id}: 주기가 없는 까닭`);
  }
});

test('①-3 선언한 기본 주기가 코드의 값과 같다(정적으로 읽을 수 있는 것 — 워커가 바뀌면 여기서 갈린다)', async () => {
  const same = async (id, mod, get) => assert.equal(cadenceOf(id).everyMs, get(await import(`../src/${mod}`)), `${id} ↔ ${mod}`);
  await same('central:POST /cvp-data', 'cvp/push.js', (m) => m.pushMs());
  await same('central:POST /sanswitch-data', 'sanswitch/push.js', (m) => m.pushMs());
  await same('central:POST /isidu-data', 'isidu/push.js', (m) => m.pushMs());
  await same('central:POST /gpu-guest-data', 'agent/gpuGuestPush.js', (m) => m.gpuGuestPushIntervalMs());
  await same('central:POST /veeam-data', 'veeam/poller.js', (m) => m.pollMs());
  await same('central:POST /sanswitch-perf', 'sanswitch/perfPush.js', (m) => m.perfPushMs());
  await same('central:POST /vmseries', 'vmseries/settings.js', (m) => m.loadVmSeriesSettings().intervalMin * M);
  await same('central:POST /cvp-l3', 'cvp/l3/store.js', (m) => m.BEAT_MS);
  await same('central:GET /bareos-config', 'agent/bareosConfigPull.js', (m) => m.configPullMs());
  await same('central:GET /cvp-config', 'agent/cvpConfigPull.js', (m) => m.configPullMs());
  await same('central:GET /isidu-config', 'agent/isiduConfigPull.js', (m) => m.configPullMs());
  await same('central:GET /sanswitch-config', 'agent/sanSwitchConfigPull.js', (m) => m.configPullMs());
  await same('central:GET /veeam-config', 'agent/veeamConfigPull.js', (m) => m.configPullMs());
  await same('central:GET /ip-scan-assignment', 'agent/ipScanWorker.js', (m) => m.IPSCAN_ASSIGN_RECHECK_MS);
  const spec = async (mod, key) => (await import(`../src/${mod}`)).INTERVAL_SPEC.find((x) => x.key === key).def;
  for (const [id, mod, key] of [['central:POST /pdu-data', 'pdu/intervals.js', 'pushMs'], ['central:GET /pdu-config', 'pdu/intervals.js', 'configPullMs'],
    ['central:POST /storage-data', 'storage/intervals.js', 'pushMs'], ['central:GET /storage-config', 'storage/intervals.js', 'configPullMs']]) assert.equal(cadenceOf(id).everyMs, await spec(mod, key), id);
  for (const p of ['POST /inventory', 'POST /fleet', 'GET /gpu-guest-config', 'GET /users-config']) assert.equal(cadenceOf(`central:${p}`).everyMs, config.agent.inventoryIntervalMs, p);
  for (const f of ['gpuGuestConfigPull.js', 'usersConfigPull.js', 'fleetPush.js']) assert.ok(fs.readFileSync(new URL(`../src/agent/${f}`, import.meta.url), 'utf8').includes('config.agent.inventoryIntervalMs'), `${f} 가 그 주기로 돈다`);
  assert.equal(cadenceOf('central:POST /guest-disk').everyMs, config.agent.guestDiskIntervalMs);
  assert.equal(cadenceOf('central:POST /inv-live').everyMs, config.agent.invLiveIntervalMs);
  assert.equal(cadenceOf('central:GET /assignment').everyMs, config.agent.scanIntervalMs);
  assert.equal(cadenceOf('central:POST /capacity-report').everyMs, config.capacity.pushIntervalMs);
  assert.equal(cadenceOf('collector:GET /export').everyMs, config.collector.pullIntervalMs);
  // 내보내지 않는 상수는 소스의 그 줄을 읽는다 — `const NAME = clampIntervalMs(… || <기본값>, …)` 의 기본값
  const val = (e) => e.replace(/_/g, '').split('*').reduce((a, x) => a * Number(x.trim()), 1);
  for (const [id, file, re] of [
    ['central:GET /capture-jobs', 'agent/captureWorker.js', /POLL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/], ['central:GET /ping-jobs', 'agent/pingWorker.js', /POLL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/],
    ['central:GET /log-queries', 'agent/logQueryWorker.js', /POLL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/], ['central:GET /idrac-scan-jobs', 'agent/idracScanWorker.js', /POLL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/],
    ['central:GET /veeam-run-ops', 'agent/veeamRunWorker.js', /POLL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/], ['central:GET /bareos-ops', 'agent/bareosOpWorker.js', /POLL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/],
    ['central:GET /onefs-ops', 'agent/onefsOpWorker.js', /POLL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/], ['central:GET /bmstor-jobs', 'agent/bmstorWorker.js', /POLL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/],
    ['central:GET /pwrotate-ops', 'agent/pwrotateWorker.js', /POLL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/], ['central:GET /edge-log-jobs', 'agent/edgeLogWorker.js', /DEFAULT_POLL_MS = ([\d_ *]+);/],
    ['central:GET /os-scan-config', 'agent/osScanConfigPull.js', /PULL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/], ['central:GET /vmseries-config', 'agent/vmSeriesConfigPull.js', /PULL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/],
    ['central:GET /bm-folders', 'agent/bmFoldersPull.js', /PULL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/], ['central:GET /bm-maint', 'agent/bmMaintPull.js', /PULL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/],
    ['central:GET /bm-onboard', 'agent/bmOnboardPull.js', /PULL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/], ['central:GET /bmusage-config', 'agent/bmUsageConfigPull.js', /PULL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/],
    ['central:GET /partfault-config', 'agent/partFaultConfigPull.js', /PULL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/], ['central:GET /curuser-config', 'agent/curUserConfigPull.js', /PULL_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/],
    ['central:POST /agent-config', 'agent/configPush.js', /PUSH_MS = clampIntervalMs\([^|]*\|\| ([\d_ *]+),/], ['central:POST /part-faults', 'partfault/push.js', /intervalMs = \(\) => clampIntervalMs\([^|]*\|\| ([\d_ *]+),/],
    ['central:POST /register-collector', 'agent/selfRegister.js', /REANNOUNCE_MS = ([\d_ *]+);/], ['central:POST /focus-mon/sync', 'agent/focusMonWorker.js', /IDLE_MS = ([\d_ *]+);/],
    ['central:POST /audit-report', 'agent/auditPush.js', /INTERVAL_MS = envPositive\([^,]*, ([\d_ *]+)\);/], ['central:POST /idrac-range-report', 'agent/idracRangePush.js', /INTERVAL_MS = envPositive\([^,]*, ([\d_ *]+)\);/],
    ['central:POST /vc-registry-report', 'agent/vcRegistryPush.js', /INTERVAL_MS = envPositive\([^,]*, ([\d_ *]+)\);/], ['central:POST /os-scan', 'agent/osScanPush.js', /FULL_MS = Math\.max\([^,]*, envPositive\([^,]*, ([\d_ *]+)\)\);/],
    ['central:POST /svcmon-report', 'agent/svcmonPush.js', /INTERVAL_MS = clampIntervalMs\(envNum\([^,]*, ([\d_ *]+)\)/], ['central:GET /svcmon-config', 'agent/svcmonConfigPull.js', /INTERVAL_MS = clampIntervalMs\(envNum\([^,]*, ([\d_ *]+)\)/],
    ['central:GET /vm-clone-sync', 'agent/vmCloneWorker.js', /INTERVAL_MS = clampIntervalMs\(envNum\([^,]*, ([\d_ *]+)\)/], ['central:POST /vm-clone-report', 'agent/vmCloneWorker.js', /INTERVAL_MS = clampIntervalMs\(envNum\([^,]*, ([\d_ *]+)\)/],
    ['central:POST /rma-poll', 'rma/agent.js', /longpollMs: [^|]*\|\| ([\d_ *]+)\)/], ['central:POST /cvp-cfg', 'cvp/cfgbak/worker.js', /_lastPush\.at > ([\d_ *]+);/], ['central:POST /cvp-flow', 'cvp/flow/worker.js', /STATUS_EVERY_MS : ([\d_ *]+)\)/],
  ]) {
    const m = fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8').match(re);
    assert.ok(m, `${id}: ${file} 에서 기본값을 찾지 못했다(코드 모양이 바뀌었으면 선언과 함께 고친다)`);
    assert.equal(cadenceOf(id).everyMs, val(m[1]), `${id} ↔ ${file}`);
  }
});

test('①-4 사람 · 작업이 있을 때만 가는 경로를 정기라 적지 않았다 — 회신은 전부 · 중앙 → 엣지는 export 만 정기', () => {
  for (const r of DECL) {
    const id = idOf(r); const kind = kindOf(r.side, r.method, r.path);
    if (kind === 'reply') assert.equal(cadenceKind(id), 'ondemand', `${id}: 회신은 할당 · 위임이 있을 때만이라 경로만으로 와야 할 때를 모른다`);
    if (r.side === 'collector') assert.equal(cadenceKind(id), r.path === '/export' ? 'periodic' : 'ondemand', id);
  }
});

const COL = [{ id: 'gm1', url: 'https://10.0.0.1:3000' }, { id: 'gm2', url: 'https://10.0.0.2:3000' }];
const pull = (agent, endpoint, okAgo, extra = {}) => ({ agent, verified: true, byEndpoint: [{ endpoint, count: 1, lastOkAt: NOW - okAgo, lastFailAt: 0, ...extra }] });
const out = (tag, p, okAgo, failAgo = 0, method = 'GET') => ({ tag, path: `/api/collector${p}`, method, base: '', origin: '', count: 1, failCount: failAgo ? 1 : 0, lastOkAt: okAgo ? NOW - okAgo : 0, lastFailAt: failAgo ? NOW - failAgo : 0, lastError: failAgo ? 'HTTP 502' : '' });

test('② 한 번만 온 정기 연결은 한도로 판정하고, 요청할 때만 가는 연결은 얼마가 지나도 낡음이 되지 않는다', () => {
  const f = (okAgo) => buildDataFlow({ now: NOW, routes: DECL, collectors: COL, pulls: { rows: [pull('gm1', '/storage-config', okAgo)] }, outbound: { rows: [out('gm1', '/token-check', okAgo)] } });
  const st = (fl, p) => fl.links.find((l) => l.route.endsWith(p));
  assert.equal(st(f(14 * M), '/storage-config').state, 'ok', '5분 주기 → 한도 15분');
  assert.equal(st(f(16 * M), '/storage-config').state, 'stale', '한 번만 온 연결도 한도를 넘기면 낡음');
  assert.equal(st(f(16 * M), '/storage-config').boundMs, 15 * M); assert.equal(st(f(16 * M), '/storage-config').periodMs, 5 * M);
  const old = st(f(9 * 24 * H), '/token-check');
  assert.equal(old.state, 'skip', '사람이 누를 때만 가는 경로 — 예전에는 10분 뒤 낡음이었다');
  assert.equal(old.boundMs, null); assert.equal(old.periodMs, null);
});

test('②-2 요청할 때만 가는 연결의 실패는 실패다 · 전부 판정 안 함이면 경로도 skip(정상이 아니다)', () => {
  const f = buildDataFlow({ now: NOW, routes: DECL, collectors: COL, outbound: { rows: [out('gm1', '/token-check', 9 * H, 3 * H), out('gm2', '/edge-log', 3 * H)] } });
  const r = (p) => f.routes.find((x) => x.path === p);
  assert.equal(f.links.find((l) => l.route.endsWith('/token-check')).state, 'fail');
  assert.equal(r('/token-check').state, 'fail'); assert.equal(r('/edge-log').state, 'skip'); assert.equal(r('/edge-log').skip, 1);
  assert.equal(r('/edge-log').ok, 0, '판정하지 않은 연결을 정상으로 세지 않는다');
  assert.equal(f.totals.skip, 1); assert.equal(f.totals.fail, 1); assert.equal(f.totals.ok, 0); assert.equal(f.totals.links, 2);
  const e2 = f.edges.find((e) => e.id === 'gm2');
  assert.equal(e2.skip, 1); assert.equal(e2.used, 1, '기록은 있다');
  assert.equal(f.cats.find((c) => c.id === 'ops').skip, 1);
});

test('②-3 경로 하나에 판정 안 함과 정상이 섞이지 않는다 해도 상태 순서는 실패 → 낡음 → 정상 → 판정 안 함 → 없음', () => {
  assert.deepEqual([...LINK_STATES], ['fail', 'stale', 'ok', 'skip']);
  assert.equal(worstOf({ ok: 3, stale: 0, fail: 0, skip: 9 }), 'ok'); assert.equal(worstOf({ ok: 3, stale: 1, fail: 0, skip: 9 }), 'stale');
  assert.equal(worstOf({ ok: 3, stale: 1, fail: 1 }), 'fail'); assert.equal(worstOf({ skip: 1 }), 'skip'); assert.equal(worstOf({}), 'none');
});

test('②-4 선언표에 없는 경로(구버전 엣지가 부르는 옛 경로)는 판정하지 않는다 — 실패는 그대로', () => {
  const f = buildDataFlow({ now: NOW, routes: [], collectors: COL, pulls: { rows: [pull('gm1', '/old-thing', 5 * H), pull('gm2', '/old-thing', 5 * H, { lastFailAt: NOW - H, lastStatus: 404 })] } });
  assert.deepEqual(f.links.map((l) => l.state).sort(), ['fail', 'skip']);
  assert.deepEqual(f.uncadenced, [], '라우터에 없는 경로는 undeclared 가 밝힌다');
  assert.deepEqual(f.undeclared, ['central:GET /old-thing']);
  assert.deepEqual(buildDataFlow({ now: NOW, routes: [{ side: 'central', method: 'GET', path: '/brand-new' }] }).uncadenced, ['central:GET /brand-new'], '라우터에 있는데 선언이 없으면 밝힌다');
});

test('②-5 중앙이 더는 당기지 않는 엣지의 /export 는 낡음이 아니다 — 꺼 둔 엣지 · 등록을 지운 주소(실패는 그대로 · 엣지가 보내는 것은 그대로 판정)', () => {
  const cols = [{ ...COL[0], enabled: false }, COL[1]];
  const gone = { tag: '', path: '/api/collector/export', method: 'GET', base: 'https://10.9.9.9:3000', origin: 'https://10.9.9.9:3000', count: 1, failCount: 0, lastOkAt: NOW - 2 * H, lastFailAt: 0 };
  const run = (extra = {}, failAgo = 0) => buildDataFlow({ now: NOW, routes: DECL, collectors: cols, ...extra,
    pulls: { rows: [pull('gm1', '/storage-config', 2 * H)] }, outbound: { rows: [out('gm1', '/export', 2 * H, failAgo), out('gm2', '/export', 2 * H), gone] } });
  const st = (f, edge, p) => f.links.find((l) => l.edge === edge && l.route.endsWith(p));
  const f = run();
  assert.equal(st(f, 'gm1', '/export').state, 'skip', '꺼 둔 엣지는 당기지 않는다'); assert.equal(st(f, 'gm1', '/export').boundMs, null);
  assert.equal(st(f, 'gm2', '/export').state, 'stale', '켜 둔 엣지는 판정한다');
  assert.equal(st(f, 'gm1', '/storage-config').state, 'stale', '엣지가 스스로 묻는 경로는 등록부의 끔과 무관하다');
  const ghost = f.edges.find((e) => !e.registered); assert.ok(ghost, '전제: 등록부에 없는 주소의 기록');
  assert.equal(st(f, ghost.id, '/export').state, 'skip', '등록을 지운 주소에는 다시 가지 않는다');
  assert.equal(st(run({}, H), 'gm1', '/export').state, 'fail', '마지막이 실패면 실패다');
  assert.equal(st(run({ registryUnreadable: true }), ghost.id, '/export').state, 'stale', '등록부를 못 읽었으면 ‘등록 안 됨’ 을 알 수 없다 — 선언대로 판정한다');
});

test('③ periodFor 의 약속 — 수는 그 주기 · null 은 판정 안 함 · 모름은 기본 주기', () => {
  const id = 'central:GET /storage-config';
  const e = { id: 'gm1', name: 'gm1', registered: true };
  assert.equal(periodFor(id), 5 * M);
  assert.equal(periodFor(id, e, () => 30 * M), 30 * M);
  assert.equal(periodFor(id, e, () => null), null);
  for (const v of [undefined, NaN, 0, -5, '60000']) assert.equal(periodFor(id, e, () => v), 5 * M, `못 읽은 값(${v})은 꺼짐이 아니다`);
  let asked = 0;
  assert.equal(periodFor('central:POST /inventory', e, () => { asked += 1; return 1; }), M);
  assert.equal(asked, 0, '중앙이 정하지 않는 주기는 묻지 않는다');
  assert.equal(periodFor('central:POST /ping-result', e, () => 5), null);
  assert.equal(periodFor('central:GET /constructor', e, () => 5), null, '없는 경로');
  assert.equal(cadenceOf('constructor'), null, '프로토타입 키가 선언으로 읽히지 않는다');
  assert.equal(cadenceOf('__proto__'), null);
});

test('③-2 중앙이 주기를 늘리면 한도도 늘고, 기능을 끄면 판정하지 않는다(엣지마다 다른 값 포함)', () => {
  const settingPeriod = (s, edge) => ({ 'storage.configPull': edge.id === 'gm1' ? H : undefined, curuser: null }[s]);
  const f = buildDataFlow({ now: NOW, routes: DECL, collectors: COL, settingPeriod,
    pulls: { rows: [pull('gm1', '/storage-config', 2 * H), pull('gm2', '/storage-config', 2 * H)] },
    ingest: { rows: [{ agent: 'gm1', verified: true, byEndpoint: [{ endpoint: '/curuser', count: 3, lastAt: NOW - 5 * H }] }] } });
  const l = (edge, p) => f.links.find((x) => x.edge === edge && x.route.endsWith(p));
  assert.equal(l('gm1', '/storage-config').state, 'ok', '1시간으로 늘린 엣지는 2시간 뒤에도 한도(3시간) 안');
  assert.equal(l('gm2', '/storage-config').state, 'stale', '늘리지 않은 엣지는 기본 한도');
  assert.equal(l('gm1', '/curuser').state, 'skip', '중앙에서 끈 수집은 오지 않는 것이 정상이다');
  assert.equal(f.routes.find((r) => r.path === '/curuser').cadence, 'periodic', '경로의 성격은 그대로다(꺼진 것은 설정)');
});

test('③-3 실제 설정에서 읽는 값 — 선언표가 쓰는 열쇠를 전부 알고, 저장하면 따라온다', async () => {
  const used = new Set(Object.values(CADENCE).map((c) => c.setting).filter(Boolean));
  assert.deepEqual([...used].sort(), [...CADENCE_SETTINGS].sort(), '선언표의 setting 과 flowCadence.js 의 목록이 같다');
  const E = { id: 'gm1', name: 'GM1', registered: true };
  let p = makeSettingPeriods();
  assert.equal(p('linkCheck', E), 5 * M); assert.equal(p('svcStatus', E), M); assert.equal(p('collector.pull', E), config.collector.pullIntervalMs);
  assert.equal(p('storage.push', E), undefined, '지정이 없으면 기본 주기');
  assert.equal(p('curuser', E), null, '기본 꺼짐'); assert.equal(p('vmseries', E), null); assert.equal(p('partFault', E), null); assert.equal(p('cvp.flow', E), undefined, '꺼져 있어도 1시간마다 상태를 보낸다');
  assert.equal(p('모르는 열쇠', E), undefined);
  const { saveIntervalConfig } = await import('../src/storage/intervals.js');
  saveIntervalConfig({ global: { pushMs: 20 * M }, agents: { gm1: { pushMs: 40 * M, configPullMs: 30 * M } } });
  const { saveIntervals } = await import('../src/pdu/intervals.js');
  saveIntervals({ pushMs: 15 * M });
  const { save } = await import('../src/curuser/settings.js'); save({ enabled: true, intervalMs: 20 * M });
  const { savePartFaultSettings } = await import('../src/partfault/settings.js'); savePartFaultSettings({ enabled: false, edges: { gm1: { enabled: true } } });
  p = makeSettingPeriods();
  assert.equal(p('storage.push', E), 40 * M); assert.equal(p('storage.push', { id: 'gm2', name: 'gm2', registered: true }), 20 * M);
  assert.equal(p('storage.push', { id: '?gm1', name: 'gm1', registered: false }), 40 * M, '기록에만 있는 이름은 내부 표지를 뗀 이름으로 찾는다');
  assert.equal(p('storage.configPull', E), 30 * M); assert.equal(p('pdu.push', E), 15 * M); assert.equal(p('pdu.configPull', E), undefined);
  assert.equal(p('curuser', E), 20 * M);
  assert.equal(p('partFault', E), undefined, '이 엣지만 켬 → 기본 주기'); assert.equal(p('partFault', { id: 'gm2', name: 'gm2', registered: true }), null);
  // 라우트 입력에 실제로 실린다(배선)
  const inp = gatherFlowInputs([]);
  assert.equal(inp.settingPeriod('storage.push', E), 40 * M);
});

test('③-3b 엣지별 설정은 기록에 온 엣지 이름으로 찾는다 — 수집 서버 id 와 엣지 이름이 달라도 중앙이 내려준 값으로 판정한다', async () => {
  const { saveIntervalConfig } = await import('../src/storage/intervals.js');
  const { savePartFaultSettings } = await import('../src/partfault/settings.js');
  saveIntervalConfig({ global: {}, agents: { 'Edge-A': { pushMs: 30 * M } } });
  savePartFaultSettings({ enabled: true, edges: { 'edge-a': { enabled: false } } });
  const push = (agent, endpoint, ago) => ({ agent, verified: true, byEndpoint: [{ endpoint, count: 3, lastAt: NOW - ago, lastVerifiedAt: NOW - ago }] });
  const run = (rows) => buildDataFlow({ now: NOW, routes: DECL, collectors: [{ id: 'c1', name: 'Edge-A', url: 'https://10.0.0.1:3000' }], settingPeriod: makeSettingPeriods(), ingest: { rows } });
  const f = run([{ ...push('Edge-A', '/storage-data', 80 * M), byEndpoint: [...push('Edge-A', '/storage-data', 80 * M).byEndpoint, ...push('Edge-A', '/part-faults', 9 * H).byEndpoint] }]);
  const l = (p) => f.links.find((x) => x.edge === 'c1' && x.route.endsWith(p));
  assert.equal(l('/storage-data').boundMs, 90 * M, '30분으로 늘린 엣지'); assert.equal(l('/storage-data').state, 'ok');
  assert.equal(l('/part-faults').state, 'skip', '이 엣지만 끈 수집은 오지 않는 것이 정상이다');
  // 이름을 주장만 한 요청(공유 토큰)이 검증된 이름을 밀어내지 않는다
  const claim = { ...push('c1', '/storage-data', 80 * M), verified: false, byEndpoint: [{ endpoint: '/storage-data', count: 1, lastAt: NOW - 80 * M, lastVerifiedAt: 0 }] };
  for (const rows of [[push('Edge-A', '/storage-data', 80 * M), claim], [claim, push('Edge-A', '/storage-data', 80 * M)]]) assert.equal(run(rows).links.find((x) => x.edge === 'c1' && x.route.endsWith('/storage-data')).boundMs, 90 * M);
  // 가져가는(GET) 기록만 있는 경로도 같다
  saveIntervalConfig({ global: {}, agents: { 'Edge-A': { configPullMs: 40 * M } } });
  const pulled = (agent, v = true) => ({ agent, verified: v, byEndpoint: [{ endpoint: '/storage-config', count: 3, failCount: 0, lastAt: NOW - 100 * M, lastOkAt: NOW - 100 * M, lastFailAt: 0, lastVerifiedAt: v ? NOW - 100 * M : 0, lastVerifiedOkAt: v ? NOW - 100 * M : 0, lastVerifiedFailAt: 0 }] });
  for (const rows of [[pulled('Edge-A')], [pulled('c1', false), pulled('Edge-A')]]) {
    const h = buildDataFlow({ now: NOW, routes: DECL, collectors: [{ id: 'c1', name: 'Edge-A', url: 'https://10.0.0.1:3000' }], settingPeriod: makeSettingPeriods(), pulls: { rows } });
    assert.equal(h.links.find((x) => x.route.endsWith('/storage-config')).boundMs, 120 * M);
  }
  saveIntervalConfig({ global: {}, agents: {} }); savePartFaultSettings({ enabled: false, edges: {} });
});

test('③-3c 대상 범위 밖으로 뺀 엣지는 판정하지 않는다 — 맡은 vCenter 가 하나라도 대상이면 주기대로 · 맡은 vCenter 를 모르면 주기대로', async () => {
  const vs = await import('../src/vmseries/settings.js'), cu = await import('../src/curuser/settings.js');
  const file = path.join(process.env.CONFIG_DIR, 'vcenters.json'), had = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const site = (id, remoteAgent) => ({ id, name: id, host: `${id}.example`, username: 'u', password: 'p', collectMode: 'site', remoteAgent });
  fs.writeFileSync(file, JSON.stringify({ vcenters: [site('vc-1', 'Edge-A'), site('vc-2', 'edge-a'), site('vc-3', 'edge-b')] }));
  const at = (name, key) => makeSettingPeriods()(key, { id: name, name, registered: true }, name);
  try {
    vs.saveVmSeriesSettings({ enabled: true, intervalMin: 50, scope: 'selected', targets: { 'vc-2': { folders: ['/a'] } } });
    cu.save({ enabled: true, intervalMs: 20 * M, vcenters: { 'vc-2': { enabled: true, folders: ['/a'] }, 'vc-3': { enabled: true, folders: [] } } });
    assert.ok(vs.loadVmSeriesSettings().targets['vc-2'], '전제: 대상이 저장됐다');
    assert.equal(at('Edge-A', 'vmseries'), 50 * M, '맡은 두 vCenter 가운데 하나가 대상이다'); assert.equal(at('Edge-A', 'curuser'), 20 * M);
    assert.equal(at('edge-b', 'vmseries'), null, '맡은 vCenter 가 전부 대상 밖'); assert.equal(at('edge-b', 'curuser'), null, '켜져 있어도 폴더가 없으면 대상이 없다');
    assert.equal(at('edge-new', 'vmseries'), 50 * M, '맡은 vCenter 를 모르면 범위를 알 수 없다 — 숨기지 않는다'); assert.equal(at('edge-new', 'curuser'), 20 * M);
    cu.save({ enabled: true, vcenters: { 'vc-3': { enabled: false, folders: ['/b'] } } }); assert.deepEqual(cu.load().vcenters['vc-3'].folders, ['/b'], '전제: 꺼도 고른 폴더는 남는다'); assert.equal(at('edge-b', 'curuser'), null, '폴더를 골랐어도 그 vCenter 가 꺼져 있으면 대상이 없다');
    vs.saveVmSeriesSettings({ scope: 'all' }); assert.equal(at('edge-b', 'vmseries'), 50 * M, '전체 범위면 모두 대상');
  } finally { if (had) fs.writeFileSync(file, had); else fs.rmSync(file, { force: true }); vs.saveVmSeriesSettings({ enabled: false, targets: {} }); cu.save({ enabled: false, vcenters: {} }); }
});

test('③-4 설정 파일을 못 읽으면 꺼짐이 아니라 모름이다 — 판정이 조용히 사라지지 않는다', async () => {
  const file = path.join(process.env.CONFIG_DIR, 'curuser-settings.json');
  const { load, save, curUserSettingsLoadError, _resetForTest } = await import('../src/curuser/settings.js');
  save({ enabled: true, intervalMs: 20 * M }); // 앞 시험이 남긴 파일에 기대지 않는다
  const names = fs.readdirSync(process.env.CONFIG_DIR).filter((n) => /curuser/i.test(n) && n.endsWith('.json'));
  assert.ok(names.length, `전제: 현재 사용자 설정이 저장됐다(${names.join(',') || file})`);
  const target = path.join(process.env.CONFIG_DIR, names[0]);
  const keep = fs.readFileSync(target);
  fs.writeFileSync(target, '{ 깨진 파일');
  _resetForTest?.(); load(); _resetFlowCadenceForTest();
  if (!curUserSettingsLoadError()) return assert.fail('전제: 손상 파일이 로드 오류로 잡힌다');
  assert.equal(makeSettingPeriods()('curuser', { id: 'gm1', name: 'gm1' }), undefined, '못 읽은 설정을 ‘꺼짐’(null)으로 읽으면 끊긴 수집이 화면에서 사라진다');
  fs.writeFileSync(target, keep);
});

test('③-4b 실시간 스파이크 · 파트 장애 설정도 손상이면 모름이다 · 흐름 수집을 켜면 5분 주기', async () => {
  const E = { id: 'gm1', name: 'gm1', registered: true }, dir = process.env.CONFIG_DIR;
  const vs = await import('../src/vmseries/settings.js'), pf = await import('../src/partfault/settings.js'), fl = await import('../src/cvp/flow/settings.js');
  const { STATUS_EVERY_MS } = await import('../src/cvp/flow/worker.js');
  for (const [key, name, reset, broken] of [['vmseries', 'vmseries.json', vs._resetVmSeriesSettingsForTest, vs.vmSeriesSettingsLoadError], ['partFault', 'partfault-settings.json', pf._resetForTest, pf.partFaultSettingsLoadError]]) {
    const f = path.join(dir, name), keep = fs.existsSync(f) ? fs.readFileSync(f) : null;
    fs.rmSync(f, { force: true }); reset();
    assert.equal(makeSettingPeriods()(key, E), null, `전제: ${key} 는 파일이 없으면 꺼짐이다`);
    fs.writeFileSync(f, '{ 깨진 파일'); reset(); _resetFlowCadenceForTest();
    assert.ok(broken(), `전제: ${key} 손상이 로드 오류로 잡힌다`);
    assert.equal(makeSettingPeriods()(key, E), undefined, `${key}: 못 읽은 설정은 ‘꺼짐’ 이 아니다`);
    fs.rmSync(f, { force: true }); if (keep) fs.writeFileSync(f, keep); reset();
  }
  assert.equal(makeSettingPeriods()('cvp.flow', E), undefined);
  fl.saveFlowSettings({ enabled: true });
  assert.equal(makeSettingPeriods()('cvp.flow', E), STATUS_EVERY_MS); assert.ok(STATUS_EVERY_MS < cadenceOf('central:POST /cvp-flow').everyMs, '켜지면 기본 선언(1시간)보다 촘촘하다');
  fl.saveFlowSettings({ enabled: false });
});

test('③-4d 주기를 늘려 둔 설정을 못 읽는 동안 — 마지막으로 읽은 값으로 판정하고, 읽은 적이 없으면 기본 주기로 두되 밝힌다', async () => {
  const E = { id: 'gm1', name: 'gm1', registered: true }, dir = process.env.CONFIG_DIR, H2 = 2 * 60 * M;
  const lc = await import('../src/linkcheck/settings.js'), sv = await import('../src/svcstatus/settings.js'), pdu = await import('../src/pdu/intervals.js'), st = await import('../src/storage/intervals.js'), pf = await import('../src/sanswitch/perfSettings.js'), fl = await import('../src/cvp/flow/settings.js');
  const { STATUS_EVERY_MS } = await import('../src/cvp/flow/worker.js');
  const none = () => {}, CASES = [ // 열쇠 · 파일 · 저장 · 저장한 주기 · 읽기 오류 · 이름 · 메모리에 든 값 버리기
    ['linkCheck', 'linkcheck-settings.json', () => lc.saveLinkCheckSettings({ intervalMs: H2 }), H2, lc.linkCheckSettingsLoadError, '통신 점검', none],
    ['svcStatus', 'svc-status-settings.json', () => sv.saveSvcStatusSettings({ intervalMs: 30 * M }), 30 * M, sv.svcStatusSettingsLoadError, '포탈 서비스 상태', sv._dropSvcStatusSettingsCacheForTest],
    ['pdu.push', 'pdu-intervals.json', () => pdu.saveIntervals({ pushMs: H2 }), H2, pdu.pduIntervalsLoadError, 'PDU 수집 주기', none],
    ['storage.push', 'storage-intervals.json', () => st.saveIntervalConfig({ global: { pushMs: H2 } }), H2, st.storageIntervalsLoadError, '스토리지 수집 주기', st._resetForTest],
    ['cvp.flow', 'cvp-flow.json', () => fl.saveFlowSettings({ enabled: true }), STATUS_EVERY_MS, fl.flowSettingsLoadError, '네트워크 흐름 수집', fl._resetFlowSettingsForTest],
    ['sanswitch.perf', 'sanswitch-perf-settings.json', () => pf.savePerfSettings({ intervalMs: 30 * M }), 30 * M, pf.perfSettingsLoadError, 'SAN 스위치 사용량', pf._resetForTest],
  ];
  const clock = Date.now;
  for (const [key, file, save, want, err, label, drop] of CASES) {
    save(); const target = path.join(dir, file); assert.ok(fs.existsSync(target), `전제: ${file} 에 저장된다`); _resetFlowCadenceForTest();
    const ok = makeSettingPeriods(); assert.equal(ok(key, E, 'gm1'), want, `전제: ${key} 저장값`); assert.deepEqual(ok.unread(), []);
    // 읽기 오류를 흉내 낸다 — 파일을 폴더로 바꾸면 EISDIR 이다(root 에서는 권한으로 막을 수 없다)
    fs.rmSync(target); fs.mkdirSync(target);
    try {
      drop(); assert.ok(err(), `전제: ${key} 읽기 오류가 잡힌다`);
      const held = makeSettingPeriods(); assert.equal(held(key, E, 'gm1'), want, `${key}: 마지막으로 읽은 값 — 기본 주기로 돌아가면 멀쩡한 전 엣지가 낡음이 된다`); assert.deepEqual(held.unread(), []);
      _resetFlowCadenceForTest(); const cold = makeSettingPeriods(); assert.equal(cold(key, E, 'gm1'), undefined); assert.deepEqual(cold.unread(), [label]);
      const errors = []; pushCadenceErrors(cold, errors); assert.equal(errors.length, 1); assert.match(errors[0].error, new RegExp(`^${label} 설정을 읽지 못해 기본 주기로`));
    } finally { // 다시 읽는 간격(30초)이 지난 것으로 친다 — 뒤 시험이 읽기 오류를 물려받지 않게
      fs.rmdirSync(target); Date.now = () => clock() + M; try { drop(); assert.equal(err(), null, `${key}: 되돌리면 풀린다`); } finally { Date.now = clock; }
    }
  }
  const out = []; pushCadenceErrors(null, out); pushCadenceErrors(makeSettingPeriods(), out); assert.deepEqual(out, [], '데모(주기 함수 없음) · 전부 읽음이면 싣지 않는다');
});

test('③-4e 파일에서 읽는 설정 열쇠는 모두 못 읽음 표에 있다 · 오류를 묻다 던져도 못 읽음이다 · 엣지마다 마지막 값을 따로 기억한다', async () => {
  assert.deepEqual(CADENCE_SETTINGS.filter((k) => !_cadenceFilesForTest.some((f) => f.keys.includes(k))), ['collector.pull'], '환경 변수로 정하는 것만 표에 없다');
  const st = await import('../src/storage/intervals.js'), f = _cadenceFilesForTest.find((x) => x.keys.includes('storage.push')), was = f.err, ids = ['gm1', 'gm2', 'gm3'], E = (id) => ({ id, name: id, registered: true });
  st.saveIntervalConfig({ global: { pushMs: 2 * 60 * M } }); _resetFlowCadenceForTest(); const ok = makeSettingPeriods(); for (const id of ids) assert.equal(ok('storage.push', E(id), id), 2 * 60 * M);
  try {
    f.err = () => { throw new Error('x'); }; const held = makeSettingPeriods(); for (const id of ids) assert.equal(held('storage.push', E(id), id), 2 * 60 * M); assert.deepEqual(held.unread(), []);
    assert.equal(held('storage.push', E('gm9'), 'gm9'), undefined, '읽은 적 없는 엣지'); assert.deepEqual(held.unread(), ['스토리지 수집 주기']);
  } finally { f.err = was; st.saveIntervalConfig({ global: {} }); }
});
test('③-4c 데모(mock) 엣지 자료의 전송 간격은 실제 주기보다 뜸하지 않다 — 뜸하면 데모 포탈이 거짓 낡음을 보인다', async () => {
  const { PUSH_EPS, PULL_EPS, CPULL_EPS } = await import('../src/mock/demo/edgeSeed.js');
  const all = [...PUSH_EPS.map((p) => [`central:POST ${p.ep}`, p.every]), ...PULL_EPS.map((p) => [`central:GET ${p.ep}`, p.every]),
    ...CPULL_EPS.map((p) => [`collector:GET ${p.path.replace('/api/collector', '')}`, p.every])];
  assert.ok(all.length > 20, `전제: 표를 읽었다(${all.length}개)`);
  for (const [id, every] of all) {
    assert.ok(cadenceKind(id), `${id}: 선언표에 있는 경로다`);
    const per = periodFor(id); if (per == null) continue; // 요청할 때만 가는 경로는 낡음이 되지 않는다
    assert.ok(every * M <= Math.max(per, M), `${id}: 데모 ${every}분 > 선언 ${per / M}분`);
  }
});

test('③-5 한 번 조립하는 동안 같은 설정을 다시 읽지 않는다 · 던지는 설정이 있어도 지도는 그려진다', () => {
  const real = config.collector.pullIntervalMs;
  try {
    config.collector.pullIntervalMs = 0;
    const p = makeSettingPeriods();
    assert.equal(p('collector.pull', null), null, '0 = 주기 당김 끔');
    config.collector.pullIntervalMs = 5 * M;
    assert.equal(p('collector.pull', null), null, '같은 조립 안에서는 기억한 값');
    assert.equal(makeSettingPeriods()('collector.pull', null), 5 * M);
  } finally { config.collector.pullIntervalMs = real; }
  // 설정 하나가 던져도 조립은 끝난다 — 그 설정만 모름이 된다
  const cfg = config.collector;
  try { config.collector = null; assert.equal(makeSettingPeriods()('collector.pull', null), undefined); } finally { config.collector = cfg; }
});

test('④ 묶음 여섯이 종류 11종 + 분류 안 됨을 빠짐없이 한 번씩 담는다', () => {
  assert.equal(BOARD_GROUPS.length, 6);
  const inGroups = BOARD_GROUPS.flatMap((g) => g.cats);
  assert.deepEqual([...inGroups].sort(), [...CATS.map((c) => c.id), 'other'].sort(), '새 종류를 만들면 묶음에도 넣는다');
  assert.equal(new Set(inGroups).size, inGroups.length);
  assert.equal(groupOfCat('없는 종류'), 'watch');
  const f = buildDataFlow({ now: NOW, routes: DECL });
  assert.deepEqual(f.groups.map((g) => g.id), BOARD_GROUPS.map((g) => g.id), '순서가 화면 순서다');
  assert.equal(f.groups.reduce((a, g) => a + g.routes, 0), f.totals.routes);
  for (const g of f.groups) {
    assert.equal(g.routes, g.edgeSide + g.centralSide, g.id);
    assert.equal(g.cats.reduce((a, c) => a + c.routes, 0), g.routes, `${g.id}: 종류별 수의 합`);
    assert.equal(g.none, g.routes, '기록이 없으면 전부 기록 없음'); assert.equal(g.ok + g.stale + g.fail + g.skip, 0);
  }
});

test('④-2 엣지 × 묶음 칸 — 합이 엣지 합계와 같고 가장 나쁜 상태를 갖는다 · 주장만 한 연결은 뺀다', () => {
  const f = buildDataFlow({ now: NOW, routes: DECL, collectors: COL,
    pulls: { rows: [
      { agent: 'gm1', verified: true, byEndpoint: [
        { endpoint: '/storage-config', count: 3, lastOkAt: NOW - H, lastFailAt: 0, lastVerifiedOkAt: NOW - H, lastVerifiedFailAt: 0 },
        { endpoint: '/bmstor-jobs', count: 3, lastOkAt: NOW - 5000, lastFailAt: 0, lastVerifiedOkAt: NOW - 5000, lastVerifiedFailAt: 0 },
        { endpoint: '/users-config', count: 1, lastOkAt: 0, lastFailAt: NOW - 1000, lastStatus: 500, lastVerifiedOkAt: 0, lastVerifiedFailAt: 0 }, // 공유 토큰이 주장한 이름
      ] },
      { agent: 'nobody', verified: false, byEndpoint: [{ endpoint: '/pdu-config', count: 1, lastOkAt: NOW - 1000, lastFailAt: 0 }] },
    ] },
    outbound: { rows: [out('gm1', '/export', 1000), out('gm1', '/storage-run', 9 * H, 0, 'POST')] } });
  const g1 = f.edges.find((e) => e.id === 'gm1');
  assert.equal(g1.groups.storage.state, 'stale'); assert.equal(g1.groups.storage.ok, 1); assert.equal(g1.groups.storage.stale, 1); assert.equal(g1.groups.storage.skip, 1);
  assert.equal(g1.groups.vc.state, 'ok'); assert.equal(g1.groups.switch.state, 'none');
  assert.equal(f.links.find((l) => l.route.endsWith('/users-config')).claimed, true, '전제: 확인된 엣지에 붙은 미검증 연결');
  assert.equal(g1.groups.watch.state, 'none', '주장만 한 실패가 칸을 빨갛게 만들지 않는다'); assert.equal(g1.claimedFail, 1);
  for (const e of f.edges) for (const k of LINK_STATES) assert.equal(Object.values(e.groups).reduce((a, g) => a + g[k], 0), e[k], `${e.id} ${k}`);
  const ghost = f.edges.find((e) => e.name === 'nobody');
  assert.equal(ghost.registered, false); assert.equal(ghost.groups.server.state, 'ok', '등록부 밖 이름도 칸을 갖는다');
  assert.deepEqual(Object.keys(g1.groups), BOARD_GROUPS.map((g) => g.id));
});

test('④-3 분류되지 않은 경로는 마지막 묶음에 들어가고 그 수가 종류 목록에 드러난다', () => {
  const f = buildDataFlow({ now: NOW, routes: [...DECL, { side: 'central', method: 'POST', path: '/zzz-new' }] });
  const last = f.groups.at(-1);
  assert.deepEqual(last.cats.at(-1), { id: 'other', label: '분류 안 됨', routes: 1 });
  assert.equal(f.groups.reduce((a, g) => a + g.routes, 0), f.totals.routes, '버리지 않는다');
});

test('④-4 한도 상수는 응답의 rules 와 같다(화면이 숫자를 박지 않게)', () => {
  const f = buildDataFlow({ now: NOW, routes: DECL });
  assert.deepEqual(f.rules, { staleFactor: STALE_FACTOR, staleMinMs: STALE_MIN_MS });
});

test('③-5 조립 한 번에 설정 파일을 읽는 횟수는 엣지 수와 무관하다 — 엣지마다 다시 읽지 않는다', async () => {
  const vs = await import('../src/vmseries/settings.js'), cu = await import('../src/curuser/settings.js');
  vs.saveVmSeriesSettings({ enabled: true, intervalMin: 50, scope: 'all' }); cu.save({ enabled: true, intervalMs: 20 * M, vcenters: {} });
  const real = fs.readFileSync; const reads = (n) => {
    let c = 0; fs.readFileSync = (...a) => { c += 1; return real(...a); };
    try { const f = makeSettingPeriods(); for (let i = 0; i < n; i++) for (const k of CADENCE_SETTINGS) f(k, { id: `e${i}`, name: `e${i}`, registered: true }, `e${i}`); } finally { fs.readFileSync = real; }
    return c;
  };
  try {
    reads(1); const few = reads(2), many = reads(200);
    assert.ok(few > 0, '전제: 이 시험이 읽기를 센다'); assert.equal(many, few, `엣지 2곳 ${few}번 · 200곳 ${many}번`);
  } finally { vs.saveVmSeriesSettings({ enabled: false }); cu.save({ enabled: false, vcenters: {} }); }
});

test('③-6 엣지가 맡은 vCenter — 올린 인벤토리와 위임 등록을 합치고, 중앙이 직접 거두는 vCenter 의 남은 소유는 뺀다', async () => {
  const { edgeVcenterSets, _ownershipForTest } = await import('../src/routes/central.js'), inv = await import('../src/central/inventory.js');
  const file = path.join(process.env.CONFIG_DIR, 'vcenters.json'), had = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const vc = (id, o) => ({ id, name: id, host: `${id}.example`, username: 'u', password: 'p', ...o });
  fs.writeFileSync(file, JSON.stringify({ vcenters: [vc('own-1', { collectMode: 'site', remoteAgent: ' Edge-Own ' }), vc('own-2', { collectMode: 'direct', remoteAgent: 'edge-own' }), vc('own-3', { collectMode: 'direct' })] }));
  try {
    (await import('../src/config.js')).loadVcenterConfig(); // 파일을 바꾼 것을 알린다(수집 방식은 5초 동안 외워 둔다)
    for (const id of ['own-3', 'own-4']) inv.setInventory(id, { vcenter: { status: 'ok' }, hosts: [], vms: [] }, 'EDGE-OWN', NOW);
    // own-2 직접 수집인데 옛 담당 표지만 남음 · own-3 직접 수집인데 옛 인벤토리만 남음 · own-4 등록부에 없는 인벤토리(판정하지 않고 둔다)
    assert.deepEqual([...edgeVcenterSets().get('edge-own')].sort(), ['own-1', 'own-4']);
    assert.deepEqual([..._ownershipForTest().edgeVcenterSet('edge-own')].sort(), ['own-1', 'own-4']); assert.equal(_ownershipForTest().edgeVcenterSet('none').size, 0);
  } finally { if (had) fs.writeFileSync(file, had); else fs.rmSync(file, { force: true }); inv.setInventoryOwner('own-3', ''); inv.setInventoryOwner('own-4', ''); }
});

test('③-7 vCenter 등록부를 못 읽었고 읽어 둔 것도 없으면 맡은 vCenter 를 모르는 것이다 — 캐시에 남은 일부만 보고 판정을 빼지 않는다', async () => {
  const cfg = await import('../src/config.js'), vs = await import('../src/vmseries/settings.js'), inv = await import('../src/central/inventory.js');
  const file = path.join(process.env.CONFIG_DIR, 'vcenters.json'), had = fs.existsSync(file) ? fs.readFileSync(file) : null, E = { id: 'edge-r', name: 'edge-r', registered: true };
  const vc = (id) => ({ id, name: id, host: `${id}.example`, username: 'u', password: 'p', collectMode: 'site', remoteAgent: 'edge-r' });
  vs.saveVmSeriesSettings({ enabled: true, intervalMin: 50, scope: 'selected', targets: { 'r-in': { folders: ['/a'] } } });
  const at = () => makeSettingPeriods()('vmseries', E, 'edge-r');
  try {
    inv.setInventory('r-out', { vcenter: { status: 'ok' }, hosts: [], vms: [] }, 'edge-r', NOW);
    fs.writeFileSync(file, JSON.stringify({ vcenters: [vc('r-out')] })); cfg.loadVcenterConfig(); assert.equal(at(), null, '전제: 맡은 vCenter 가 전부 대상 밖이면 판정하지 않는다');
    fs.rmSync(file); cfg.loadVcenterConfig(); fs.mkdirSync(file); assert.ok(cfg.loadVcenterConfig().readError && !cfg.loadVcenterConfig().file, '전제: 등록부를 못 읽었고 읽어 둔 것도 없다');
    assert.equal(at(), 50 * M, '대상 vCenter 를 맡고 있는지 모른다 — 주기대로 판정한다');
  } finally { fs.rmSync(file, { recursive: true, force: true }); if (had) fs.writeFileSync(file, had); cfg.loadVcenterConfig(); inv.setInventoryOwner('r-out', ''); vs.saveVmSeriesSettings({ enabled: false, targets: {} }); }
});

test('③-8 두 지도의 응답이 못 읽은 주기 설정을 밝힌다 — 파일 내용은 싣지 않는다', async () => {
  const { execFileSync } = await import('node:child_process'), os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowcad-'));
  fs.writeFileSync(path.join(dir, 'collectors.json'), JSON.stringify({ collectors: [{ id: 'gm1', name: 'GM1', url: 'https://127.0.0.1:1', token: 'T'.repeat(20), enabled: true }] }));
  fs.writeFileSync(path.join(dir, 'svc-status-settings.json'), '{ "SECRET-PIECE": 깨진 파일');
  const script = `
    process.env.CONFIG_DIR = ${JSON.stringify(dir)}; process.env.DATA_SOURCE = 'mock'; process.env.AUTH_ENABLED = 'false'; process.env.COLLECTOR_PULL_INTERVAL_MS = '0';
    const express = (await import('express')).default; const { store } = await import('../src/store.js'); try { await store.refresh(); } catch {}
    const { recordIngest } = await import('../src/central/ingestStats.js'); recordIngest('gm1', '/svc-status', { wireBytes: 100, verified: true });
    const { api } = await import('../src/routes/api.js');
    const app = express(); app.use((req, _res, next) => { req.user = { username: 'ad', role: 'admin', scope: null }; next(); }); app.use('/api', api);
    const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); const out = {};
    for (const k of ['data-flow', 'device-flow']) { const t = await (await fetch('http://127.0.0.1:' + srv.address().port + '/api/tools/' + k)).text(); out[k] = { errors: JSON.parse(t).sourceErrors, leak: t.includes('SECRET-PIECE') }; }
    console.log(JSON.stringify(out)); srv.close(); process.exit(0);`;
  try {
    const o = JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', script], { cwd: new URL('.', import.meta.url).pathname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 }).trim().split('\n').filter((l) => l.startsWith('{')).pop());
    for (const k of ['data-flow', 'device-flow']) { const e = o[k].errors.filter((x) => x.source === '주기 설정'); assert.equal(e.length, 1, k); assert.match(e[0].error, /^포탈 서비스 상태 설정을 읽지 못해/); assert.equal(o[k].leak, false); }
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

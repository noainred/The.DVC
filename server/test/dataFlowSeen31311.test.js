/**
 * 데이터 흐름 지도 — 요청 수 집계(v3.131.1 점검). 이 화면이 만들던 거짓 둘을 막는다:
 *   ① 인증 실패 묶음의 건수 — GET 은 2배로(계측기의 count 가 이미 실패를 포함하는데 failCount 를 또 더했다),
 *      POST 는 최근 원문 보관 수(KEEP)에서 멈췄다(60건이 50건)
 *   ② 한 엣지가 거부를 쏟아내면 다른 엣지의 거부 원문이 밀려나 그 엣지의 실패가 선에서 사라졌다
 * 입력은 손으로 만든 모양이 아니라 **실제 기록기**(recordPull · recordReject · recordIngest · recordOutbound)가 만든다 —
 * 기록기의 count 뜻(POST 는 성공만 · GET 과 중앙 → 엣지는 실패 포함)이 바뀌면 이 시험이 먼저 깨진다.
 * 기록기가 실제 시각을 쓰므로 now 는 실제 시각 + 여유다(판정이 '실패가 성공보다 뒤인가' 뿐이라 시간 경계에 걸리지 않는다).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const { buildDataFlow, UNAUTH_EDGE_ID } = await import('../src/dataflow/build.js');
const { channelsOf } = await import('../src/devflow/build.js');
const { recordPull, pullStats, resetPullStats, PULL_UNAUTH_KEY } = await import('../src/central/pullStats.js');
const { recordReject, rejectStats, resetRejects, REJECT_MAX_ENDPOINTS } = await import('../src/central/ingestReject.js');
const { recordIngest, getIngestStats, resetIngestStats } = await import('../src/central/ingestStats.js');
const { recordOutbound, outboundStats, resetOutboundStats } = await import('../src/util/outboundStats.js');

const ROUTES = [
  { side: 'central', method: 'GET', path: '/storage-config' },
  { side: 'central', method: 'POST', path: '/inventory' },
  { side: 'central', method: 'POST', path: '/storage-data' },
  { side: 'collector', method: 'GET', path: '/export' },
];
const COLLECTORS = [{ id: 'gm1', url: 'https://10.0.0.1:3000' }, { id: 'gm2', url: 'https://10.0.0.2:3000' }];
const reset = () => { resetPullStats(); resetRejects(); resetIngestStats(); resetOutboundStats(); };
const flowNow = () => buildDataFlow({ now: Date.now() + 5_000, routes: ROUTES, collectors: COLLECTORS,
  ingest: getIngestStats(), pulls: pullStats(), rejects: rejectStats(), outbound: outboundStats() });
const linkOf = (f, edge, method, path) => f.links.find((l) => l.edge === edge && l.route === f.routes.find((r) => r.method === method && r.path === path)?.id);

test('① 인증 실패 묶음 — 실제 요청 수와 같다(GET 을 두 번 세지 않고 POST 가 보관 수에서 멈추지 않는다)', () => {
  reset();
  const keep = rejectStats().keep;
  const posts = keep + 10; // 최근 원문 보관 수를 넘긴다
  for (let i = 0; i < 5; i++) recordPull(PULL_UNAUTH_KEY, '/storage-config', { status: 403 });
  for (let i = 0; i < posts; i++) recordReject(PULL_UNAUTH_KEY, '/inventory', { status: 401, kind: 'auth', reason: '토큰 불일치' });
  const f = flowNow();
  assert.equal(rejectStats().recent.length, keep, '전제: 최근 원문은 보관 수까지만 남는다');
  assert.ok(f.unauth);
  const by = Object.fromEntries(f.unauth.routes.map((r) => [`${r.method} ${r.path}`, r.count]));
  assert.equal(by['GET /storage-config'], 5, 'GET 인증 실패 5건을 10건으로 세면 안 된다');
  assert.equal(by['POST /inventory'], posts, 'POST 거부는 누적 수다(보관 수에서 멈추면 안 된다)');
  assert.equal(f.unauth.count, 5 + posts);
  assert.equal(f.rejectsWithoutTime, 0, '경로별 마지막 거부 시각을 아는 건은 선에 올린 것으로 센다');
  assert.ok(!f.edges.some((e) => e.id === UNAUTH_EDGE_ID || e.name === PULL_UNAUTH_KEY), '인증 실패 칸은 엣지로 그리지 않는다');
  assert.equal(f.totals.fail, 0);
});

test('② 다른 엣지의 거부가 쏟아져도 이 엣지의 거부는 선에 남는다(최근 원문에서 밀려난 뒤에도)', () => {
  reset();
  const keep = rejectStats().keep;
  for (let i = 0; i < 3; i++) recordReject('gm1', '/inventory', { status: 400, kind: 'bad-request', reason: 'vcenterId 없음' });
  for (let i = 0; i < keep + 5; i++) recordReject('gm2', '/storage-data', { status: 404, kind: 'disabled', reason: '수신 꺼짐' });
  assert.ok(!rejectStats().recent.some((r) => r.agent === 'gm1'), '전제: gm1 의 원문은 최근 목록에서 밀려났다');
  const f = flowNow();
  const l1 = linkOf(f, 'gm1', 'POST', '/inventory');
  assert.ok(l1, 'gm1 의 거부가 선에서 사라지면 안 된다');
  assert.equal(l1.state, 'fail');
  assert.equal(l1.failCount, 3);
  assert.equal(l1.seen, 3);
  assert.equal(l1.reason, 'vcenterId 없음', '사유는 그 경로의 마지막 거부 사유다');
  assert.equal(l1.unverified, true, '공유 토큰으로 온 거부뿐이다 — 이름을 검증하지 못했다');
  const l2 = linkOf(f, 'gm2', 'POST', '/storage-data');
  assert.equal(l2.failCount, keep + 5);
  assert.equal(f.rejectsWithoutTime, 0);
  assert.equal(f.totals.fail, 2);
});

test('③ 연결의 seen 은 관측한 요청 수(성공 + 실패)다 — 방향마다 count 의 뜻이 달라도', () => {
  reset();
  // GET(엣지 요청): count 가 실패를 포함한다
  for (let i = 0; i < 3; i++) recordPull('gm1', '/storage-config', { status: 200, verified: true });
  for (let i = 0; i < 2; i++) recordPull('gm1', '/storage-config', { status: 500, verified: true });
  // POST(엣지 push): 성공은 ingest, 거부는 reject 로 따로 온다
  for (let i = 0; i < 4; i++) recordIngest('gm1', '/inventory', { wireBytes: 100, verified: true });
  for (let i = 0; i < 2; i++) recordReject('gm1', '/inventory', { status: 400, kind: 'bad-request', reason: '형식 오류' });
  // 중앙 → 엣지: count 가 실패를 포함한다
  for (let i = 0; i < 6; i++) recordOutbound('https://10.0.0.1:3000/api/collector/export', { status: 200, bytes: 10 });
  recordOutbound('https://10.0.0.1:3000/api/collector/export', { status: 0, error: 'timeout' });
  const f = flowNow();
  const g = linkOf(f, 'gm1', 'GET', '/storage-config');
  assert.deepEqual([g.count, g.failCount, g.seen], [5, 2, 5]);
  const p = linkOf(f, 'gm1', 'POST', '/inventory');
  assert.deepEqual([p.count, p.failCount, p.seen], [4, 2, 6]);
  const o = linkOf(f, 'gm1', 'GET', '/export');
  assert.deepEqual([o.count, o.failCount, o.seen], [7, 1, 7]);
  // 3단 지도의 채널도 같은 수를 쓴다 — push(up) 4 성공 + 2 거부 = 6 · 요청(down) 5 · 중앙 호출(cpull) 7
  const ch = channelsOf('gm1', f);
  assert.deepEqual([ch.up.seen, ch.down.seen, ch.cpull.seen], [6, 5, 7]);
  assert.equal(ch.up.count, 4, 'count 의 뜻(성공 push)은 그대로 둔다');
  // seen 이 없는 연결(손으로 만든 입력)은 count 로 내려간다
  assert.equal(channelsOf('e', { routes: [{ id: 'r', kind: 'push' }], links: [{ edge: 'e', route: 'r', state: 'ok', count: 3 }] }).up.seen, 3);
});

test('④ 시각을 모르는 거부는 선에 올리지 않고 개수만 밝힌다(경로 종류 상한을 넘어 합쳐진 건 · 누적만 있는 입력)', () => {
  reset();
  // 에이전트당 경로 종류 상한을 넘기면 나머지는 '(기타)' 로 합쳐진다 — 어느 경로인지 모른다
  const N = REJECT_MAX_ENDPOINTS + 8;
  for (let i = 0; i < N; i++) recordReject('gm1', `/x-${i}`, { status: 404, kind: 'unknown-route', reason: '없는 경로' });
  const rj = rejectStats();
  const other = rj.rows.find((r) => r.agent === 'gm1').byEndpoint['(기타)'];
  assert.equal(other, 8, '전제: 상한을 넘긴 경로가 (기타) 로 합쳐졌다');
  const f = buildDataFlow({ now: Date.now() + 5_000, routes: ROUTES, collectors: COLLECTORS, rejects: rj });
  assert.equal(f.rejectsWithoutTime, other, '(기타) 로 빠진 건이 사라지지 않고 개수로 남는다');
  assert.equal(f.links.reduce((a, l) => a + l.failCount, 0), N - other);

  // 누적만 있고 시각이 없는 입력(옛 모양) — 엣지 노드도 선도 만들지 않는다
  const f2 = buildDataFlow({ now: Date.now(), routes: ROUTES, collectors: COLLECTORS,
    rejects: { rows: [{ agent: 'ghost', total: 9, byEndpoint: { '/inventory': 9 } }], recent: [] } });
  assert.ok(!f2.edges.some((e) => e.name === 'ghost'), '시각을 모르는 거부만으로 엣지를 그리지 않는다');
  assert.equal(f2.links.length, 0);
  assert.equal(f2.rejectsWithoutTime, 9);
});

test('⑤ 누적을 싣지 않는 입력은 최근 원문에서 센다(하한) · 둘 다 있으면 큰 쪽 — 두 번 세지 않는다', () => {
  const NOW = Date.now();
  const recent = [
    { at: NOW - 400, agent: 'gm1', endpoint: '/inventory', kind: 'auth', reason: '토큰 불일치' },
    { at: NOW - 300, agent: 'gm1', endpoint: '/inventory', kind: 'auth', reason: '토큰 불일치' },
  ];
  const onlyRecent = buildDataFlow({ now: NOW, routes: ROUTES, collectors: COLLECTORS, rejects: { rows: [{ agent: 'gm1', total: 2 }], recent } });
  assert.equal(linkOf(onlyRecent, 'gm1', 'POST', '/inventory').failCount, 2);
  assert.equal(onlyRecent.rejectsWithoutTime, 0);
  const both = buildDataFlow({ now: NOW, routes: ROUTES, collectors: COLLECTORS,
    rejects: { rows: [{ agent: 'gm1', total: 7, byEndpoint: { '/inventory': 7 }, lastByEndpoint: { '/inventory': { at: NOW - 300, status: 401, reason: '토큰 불일치' } } }], recent } });
  const l = linkOf(both, 'gm1', 'POST', '/inventory');
  assert.equal(l.failCount, 7, '누적 7건 + 최근 2건 = 9건으로 세면 안 된다');
  assert.equal(l.lastAt, NOW - 300);
  assert.equal(both.rejectsWithoutTime, 0);
});

// ── v3.131.1 점검 2차(독립 검토 6건에서 재현한 것) ─────────────────────────────────────────────────────────

test('⑥ 검증된 근거가 있으면 그것만으로 판정한다 — 거부 한 번이 연결을 끝까지 ‘이름 미검증’ 으로 두지 않는다', () => {
  reset();
  // 개별 토큰 엣지: 핸들러 거부 1건 뒤 정상 push 가 이어진다
  recordReject('gm1', '/inventory', { status: 400, kind: 'bad-request', reason: 'vcenterId 없음', verified: true });
  for (let i = 0; i < 5; i++) recordIngest('gm1', '/inventory', { wireBytes: 100, verified: true });
  const l = linkOf(flowNow(), 'gm1', 'POST', '/inventory');
  assert.equal(l.unverified, false, '검증된 엣지의 연결이 거부 한 번으로 미검증이 되면 안 된다');
  assert.deepEqual([l.count, l.failCount, l.seen], [5, 1, 6]);
  // 기록기 시각은 실제 시각이라 같은 ms 에 찍힐 수 있다 — 판정(같은 ms 면 실패 우선)이 아니라 '검증된 근거를 썼는가' 만 본다
  assert.ok(l.okAt > 0 && l.failAt > 0);
});

test('⑥ 공유 토큰으로만 온 push 는 ‘이름 미검증’ 이다(예전에는 pull 만 표시했다)', () => {
  reset();
  for (let i = 0; i < 3; i++) recordIngest('gm2', '/storage-data', { wireBytes: 10, verified: false });
  const l = linkOf(flowNow(), 'gm2', 'POST', '/storage-data');
  assert.equal(l.state, 'ok');
  assert.equal(l.unverified, true);
  for (let i = 0; i < 3; i++) recordPull('gm2', '/storage-config', { status: 200, verified: false });
  assert.equal(linkOf(flowNow(), 'gm2', 'GET', '/storage-config').unverified, true);
});

test('⑥ 같은 이름을 쓴 공유 토큰 요청이 검증된 연결의 판정을 바꾸지 못한다(성공도 · 실패도)', () => {
  reset();
  // 시각을 벌려 둔다(반증 T1) — 같은 ms 에 찍으면 ‘더 최근 근거가 이긴다’ 로 고친 판본도 이 시험을 통과한다(검증된 것이 먼저 · 공유 토큰이 나중).
  const T = Date.now();
  // GET: 개별 토큰 엣지의 마지막 요청은 실패 — 그 뒤 공유 토큰이 같은 이름으로 성공한다
  recordPull('gm1', '/storage-config', { status: 500, verified: true, now: T - 60_000 });
  recordPull('gm1', '/storage-config', { status: 200, verified: false, now: T - 10_000 });
  let f = flowNow();
  let g = linkOf(f, 'gm1', 'GET', '/storage-config');
  assert.equal(g.state, 'fail', '공유 토큰의 성공이 검증된 엣지의 실패를 덮으면 죽은 엣지가 정상으로 보인다');
  assert.equal(g.unverified, false);
  assert.equal(g.okAt, 0, '검증된 성공은 없었다');
  assert.equal(g.reason, 'HTTP 500', '사유는 판정에 쓴(검증된) 실패의 것이다');
  // POST: 개별 토큰 엣지는 정상 — 공유 토큰이 같은 이름으로 거부를 만든다
  recordIngest('gm1', '/inventory', { wireBytes: 10, verified: true, now: T - 60_000 });
  recordReject('gm1', '/inventory', { status: 400, kind: 'bad-request', reason: '남이 만든 거부', verified: false, now: T - 10_000 });
  f = flowNow();
  const p = linkOf(f, 'gm1', 'POST', '/inventory');
  assert.equal(p.state, 'ok', '공유 토큰의 거부가 검증된 엣지의 연결을 실패로 만들면 안 된다');
  assert.equal(p.reason, '', '정상 연결에 남의 거부 사유를 싣지 않는다');
  assert.equal(p.failCount, 1, '횟수는 그대로 센다(계측기가 합쳐 센다)');
  // 반대: 개별 토큰 push 가 거부되고 공유 토큰이 같은 이름으로 성공한다
  reset();
  recordReject('gm1', '/inventory', { status: 413, kind: 'too-large', reason: '본문 한도 초과', verified: true, now: T - 60_000 });
  recordIngest('gm1', '/inventory', { wireBytes: 10, verified: false, now: T - 10_000 });
  const q = linkOf(flowNow(), 'gm1', 'POST', '/inventory');
  assert.equal(q.state, 'fail');
  assert.equal(q.reason, '본문 한도 초과');
  assert.equal(q.unverified, false);
});

test('⑥ 사유는 지금 실패일 때만 싣는다 — 회복된 연결에 옛 거부 사유가 남지 않는다', async () => {
  reset();
  recordReject('gm2', '/storage-data', { status: 404, kind: 'disabled', reason: '수신 꺼짐' });
  assert.equal(linkOf(flowNow(), 'gm2', 'POST', '/storage-data').reason, '수신 꺼짐');
  await new Promise((r) => setTimeout(r, 5)); // 성공이 거부보다 뒤 ms 에 찍히게
  recordIngest('gm2', '/storage-data', { wireBytes: 10 });
  const l = linkOf(flowNow(), 'gm2', 'POST', '/storage-data');
  assert.equal(l.state, 'ok');
  assert.equal(l.reason, '');
});

test('⑦ 인증 실패 묶음의 건수 — 경로 종류 상한을 넘어 합쳐진 건도 센다(선이 아니라 건수라 경로가 필요 없다)', () => {
  reset();
  const N = REJECT_MAX_ENDPOINTS + 9;
  for (let i = 0; i < N; i++) recordReject(PULL_UNAUTH_KEY, `/p-${i}`, { status: 403, kind: 'auth', reason: '토큰 불일치', pinned: true });
  for (let i = 0; i < 4; i++) recordPull(PULL_UNAUTH_KEY, '/storage-config', { status: 403 });
  const f = flowNow();
  assert.equal(f.unauth.count, N + 4, '실제 요청 수와 같아야 한다');
  assert.equal(f.unauth.otherCount, 9);
  assert.equal(f.unauth.routes.reduce((a, r) => a + r.count, 0), N + 4 - 9, '경로별 행의 합 + otherCount = count');
  assert.equal(f.rejectsWithoutTime, 0, '묶음에 센 건을 ‘경로 · 시각 모름’ 으로 또 세지 않는다');
  // 묶음이 (기타) 만으로 이뤄져도 사라지지 않는다
  const only = buildDataFlow({ now: Date.now(), routes: ROUTES, collectors: COLLECTORS,
    rejects: { rows: [{ agent: PULL_UNAUTH_KEY, total: 6, byEndpoint: { '(기타)': 6 } }], recent: [] } });
  assert.equal(only.unauth.count, 6);
  assert.equal(only.unauth.lastAt, null, '시각은 모른다 — 지어내지 않는다');
});

test('⑧ 중앙 → 엣지 호출은 메서드별로 따로 적힌다 — 같은 경로의 GET 과 POST 가 한 칸에 합쳐지지 않는다', () => {
  reset();
  const R2 = [...ROUTES, { side: 'collector', method: 'POST', path: '/export' }];
  recordOutbound('https://10.0.0.1:3000/api/collector/export', { status: 200, bytes: 10, method: 'GET' });
  recordOutbound('https://10.0.0.1:3000/api/collector/export', { status: 500, error: 'HTTP 500', method: 'post' });
  const rows = outboundStats().rows.filter((r) => String(r.path || '').endsWith('/export'));
  assert.deepEqual(rows.map((r) => r.method).sort(), ['GET', 'POST']);
  const f = buildDataFlow({ now: Date.now() + 5_000, routes: R2, collectors: COLLECTORS, outbound: outboundStats() });
  assert.equal(linkOf(f, 'gm1', 'GET', '/export').state, 'ok');
  assert.equal(linkOf(f, 'gm1', 'POST', '/export').state, 'fail', 'POST 가 GET 칸에 합쳐지면 이 선은 영원히 ‘기록 없음’ 이다');
});

test('⑨ 작업을 가져가는 경로는 단수 이름도 ‘작업’ 으로 분류한다(/disk-bad-job)', async () => {
  const { kindOf } = await import('../src/dataflow/build.js');
  const { declaredRoutes } = await import('../src/routes/api/dataFlow.js');
  assert.equal(kindOf('central', 'GET', '/disk-bad-job'), 'job');
  // 실제 선언 경로에서: 이름이 -job 으로 끝나는 엣지 GET 은 전부 작업이다(새 경로가 생기면 여기서 갈린다)
  const jobish = declaredRoutes().filter((r) => r.side === 'central' && r.method === 'GET' && /-jobs?$/.test(r.path));
  assert.ok(jobish.some((r) => r.path === '/disk-bad-job'), '전제: 그 경로가 실제로 선언돼 있다');
  for (const r of jobish) assert.equal(kindOf(r.side, r.method, r.path), 'job', r.path);
});

test('⑩ 거부 기록의 밀어내기 — 인증 실패 칸과 검증된 엣지의 행은 이름 폭주에 밀려나지 않는다', () => {
  reset();
  recordReject(PULL_UNAUTH_KEY, '/inventory', { status: 403, kind: 'auth', reason: '토큰 불일치', pinned: true });
  recordReject('gm1', '/inventory', { status: 400, kind: 'bad-request', reason: 'x', verified: true });
  for (let i = 0; i < 700; i++) recordReject(`ghost-${i}`, '/inventory', { status: 400, kind: 'bad-request', reason: 'y' });
  const rows = rejectStats().rows;
  assert.ok(rows.length <= 500, `행 수 상한 ${rows.length}`);
  assert.ok(rows.some((r) => r.agent === PULL_UNAUTH_KEY), '인증 실패 칸이 밀려나면 막힌 push 가 있었다는 사실이 사라진다');
  assert.ok(rows.some((r) => r.agent === 'gm1' && r.verified === true), '검증된 엣지의 거부가 공유 토큰 이름 폭주에 밀려나면 그 엣지의 실패가 선에서 사라진다');
});

// ── 반증(2026-12-24)에서 재현한 것 ────────────────────────────────────────────────────────────────────────
const H = 3_600_000, M = 60_000;
// 기준 시각 — 실제 시각에서 정시 + 7분(경계에서 떨어뜨린다). 기록기에 시각을 넘겨 간격을 만든다.
const BASE = Math.floor(Date.now() / H) * H + 7 * M;
const flowAt = (now) => buildDataFlow({ now, routes: ROUTES, collectors: COLLECTORS,
  ingest: getIngestStats(), pulls: pullStats(), rejects: rejectStats(), outbound: outboundStats() });

test('⑪ 낡음 경계는 선언 주기에서만 온다 — 요청 수 · 관측 간격으로 움직이지 않고, 화면의 간격은 판정에 쓴 근거와 같은 쪽이다', () => {
  // v3.131.1(반증 D1)은 '검증된 연결은 검증된 요청끼리의 간격으로만' 이었다. 이제 경계가 선언 주기라 **어떤 요청으로도** 움직이지 않는다 —
  //   공유 토큰 보유자가 요청 수로 낡음을 만들거나 지우는 길이 없다는 것은 그대로 지켜야 한다(①②). 관측 간격은 표시용으로 남았고, 갈라 재는 규칙도 그대로다(②-2 · ③).
  for (const kind of ['GET', 'POST']) {
    const path = kind === 'GET' ? '/storage-config' : '/inventory';
    const bound = kind === 'GET' ? 15 * M : 10 * M; // 5분 주기 × 3 · 1분 주기는 하한
    const rec = (verified, now) => (kind === 'GET' ? recordPull('gm1', path, { status: 200, verified, now }) : recordIngest('gm1', path, { wireBytes: 10, verified, now }));
    // ① 1시간 간격으로만 온 연결 — 관측 간격이 길어도 경계는 늘지 않는다(간격이 벌어진 것 자체가 끊김일 수 있다)
    reset();
    let t = BASE - 4 * H;
    for (let i = 0; i < 4; i++) { rec(true, t); if (i < 3) t += H; }
    let l = linkOf(flowAt(t + bound), 'gm1', kind, path);
    assert.equal(l.boundMs, bound); assert.equal(l.state, 'ok', `${kind}: 한도까지는 정상`);
    assert.equal(l.intervalMs, H, `${kind}: 화면의 간격은 관측값이다`);
    assert.equal(linkOf(flowAt(t + bound + 1), 'gm1', kind, path).state, 'stale', `${kind}: 관측 간격(1시간)이 한도를 늘리지 않는다`);
    // ② 그 뒤 공유 토큰이 같은 이름으로 40건 — 경계도 상태도 그대로다
    t += bound + 1;
    for (let i = 0; i < 40; i++) { rec(false, t); t += 1000; }
    l = linkOf(flowAt(t), 'gm1', kind, path);
    assert.equal(l.state, 'stale', `${kind}: 공유 토큰 요청이 죽은 엣지의 선을 ‘정상’ 으로 되돌리면 안 된다`);
    assert.equal(l.unverified, false); assert.equal(l.boundMs, bound);
    assert.equal(l.intervalMs, H, `${kind}: 화면의 간격도 판정에 쓴(검증된) 쪽이다`);
    // ②-2 검증된 요청 사이에 공유 토큰 요청이 끼어도 검증된 간격은 검증된 요청끼리 잰다(직전 요청과의 간격이 아니다)
    reset();
    t = BASE - 3 * H;
    rec(true, t); rec(false, t + H - M); rec(true, t + H); rec(false, t + 2 * H - M); rec(true, t + 2 * H);
    assert.equal(linkOf(flowAt(t + 2 * H + M), 'gm1', kind, path).intervalMs, H, `${kind}: 끼어든 공유 토큰 요청이 검증된 간격을 1분으로 만들면 안 된다`);
    // ③ 검증된 기록이 없는 연결은 합친 간격을 보인다(공유 토큰만 쓰는 설치)
    reset();
    t = BASE - H;
    for (let i = 0; i < 5; i++) { rec(false, t); if (i < 4) t += 30 * M / 5; }
    l = linkOf(flowAt(t + M), 'gm1', kind, path);
    assert.equal(l.unverified, true);
    assert.equal(l.intervalMs, 6 * M, `${kind}: 미검증 연결의 간격`);
  }
});

test('⑪-2 검증된 요청이 한 건뿐인 연결 — 간격은 ‘모름’ 이다(공유 토큰 요청끼리의 간격을 빌려 오지 않는다)', () => {
  // 반증 2차(살아남은 변이 N04 · N05): 검증된 요청 1건 뒤 엣지가 죽고, 공유 토큰이 같은 이름으로 1시간 간격 2건을 보냈다.
  //   검증된 간격은 표본이 없어 null 이다 — 합친 간격(약 1시간)을 빌려 화면에 적지 않는다. 낡음 경계는 선언 주기라 이 값과 무관하다(⑪).
  for (const kind of ['GET', 'POST']) {
    const path = kind === 'GET' ? '/storage-config' : '/inventory';
    const rec = (verified, now) => (kind === 'GET' ? recordPull('gm1', path, { status: 200, verified, now }) : recordIngest('gm1', path, { wireBytes: 10, verified, now }));
    reset();
    const t0 = BASE - 3 * H;
    rec(true, t0); rec(false, t0 + H); rec(false, t0 + 2 * H);
    const l = linkOf(flowAt(t0 + 2 * H + 30 * M), 'gm1', kind, path);
    assert.equal(l.unverified, false, `${kind}: 검증된 근거로 판정한다`);
    assert.equal(l.okAt, t0);
    assert.equal(l.intervalMs, null, `${kind}: 검증된 요청이 한 건이면 간격을 모른다`);
    assert.equal(l.state, 'stale', `${kind}: 150분 전 한 건뿐인 검증된 연결은 낡음(한 번만 온 연결도 선언 한도로 판정한다)`);
    // 전제: 기록기의 합친 간격은 실제로 약 1시간이다
    const ep = (kind === 'GET' ? pullStats().rows[0].byEndpoint[0].intervalMs : Math.round(getIngestStats().rows[0].byEndpoint[0].intervalMsEwma));
    assert.equal(ep, H);
  }
});

test('⑪-3 검증된 간격의 표본 — 같은 시각 · 거꾸로 간 시계의 요청은 간격 표본이 아니다(0 · 음수 간격이 생기지 않는다)', () => {
  // 반증 2차(살아남은 변이 N07): `now > 마지막 검증 시각` 일 때만 표본으로 쓴다. 조건이 빠지면 같은 밀리초의 두 요청이 간격 0 을,
  //   시계가 뒤로 간 요청이 음수 간격을 만든다(화면의 ‘주기’ 가 0초 · 음수가 되고 경계가 바닥으로 떨어진다).
  reset();
  const t0 = BASE - H;
  recordIngest('gm1', '/inventory', { wireBytes: 1, verified: true, now: t0 });
  recordIngest('gm1', '/inventory', { wireBytes: 1, verified: true, now: t0 });          // 같은 시각
  recordIngest('gm1', '/inventory', { wireBytes: 1, verified: true, now: t0 - 5 * M });  // 시계가 뒤로
  recordPull('gm1', '/storage-config', { status: 200, verified: true, now: t0 });
  recordPull('gm1', '/storage-config', { status: 200, verified: true, now: t0 });
  recordPull('gm1', '/storage-config', { status: 200, verified: true, now: t0 - 5 * M });
  const ing = getIngestStats().rows[0];
  assert.equal(ing.byEndpoint[0].intervalMsEwmaVerified, null, 'push: 경로별 검증 간격');
  assert.equal(ing.intervalSecVerified, null, 'push: 이름 단위 검증 간격(통신 지도)');
  assert.equal(pullStats().rows[0].byEndpoint[0].intervalMsVerified, null, 'pull: 경로별 검증 간격');
  // 그 뒤의 정상 표본은 그대로 잰다 — 기준은 마지막으로 **적힌** 검증 시각이다
  recordIngest('gm1', '/inventory', { wireBytes: 1, verified: true, now: t0 + 10 * M });
  recordPull('gm1', '/storage-config', { status: 200, verified: true, now: t0 + 10 * M });
  assert.equal(getIngestStats().rows[0].byEndpoint[0].intervalMsEwmaVerified, 15 * M);
  assert.equal(getIngestStats().rows[0].intervalSecVerified, 15 * 60);
  assert.equal(pullStats().rows[0].byEndpoint[0].intervalMsVerified, 15 * M);
});

test('⑫ 주장만 한 연결 — 개별 토큰으로 확인된 엣지의 카드에는 그 엣지의 것이 아닐 수 있는 미검증 연결을 넣지 않는다', () => {
  reset();
  const T = Date.now();
  // gm1: 개별 토큰으로 확인된 엣지. 정상 pull 하나.
  recordPull('gm1', '/storage-config', { status: 200, verified: true, now: T - 30_000 });
  // 공유 토큰이 gm1 이름으로: gm1 이 쓰지 않는 경로에 실패 하나 · 성공 하나
  recordReject('gm1', '/storage-data', { status: 400, kind: 'bad-request', reason: '남이 만든 거부', verified: false, now: T - 5_000 });
  recordIngest('gm1', '/inventory', { wireBytes: 10, verified: false, now: T - 1_000 });
  // gm2: 공유 토큰만 쓰는 엣지 — 중앙이 건 호출(검증됨)과 공유 토큰 push 실패. 이 실패는 gm2 의 것으로 센다.
  recordOutbound('https://10.0.0.2:3000/api/collector/export', { ok: true, status: 200, bytes: 10, ms: 5 });
  recordReject('gm2', '/storage-data', { status: 400, kind: 'bad-request', reason: 'gm2 의 거부', verified: false, now: T - 5_000 });
  const f = flowNow();
  const e1 = f.edges.find((e) => e.id === 'gm1'), e2 = f.edges.find((e) => e.id === 'gm2');
  assert.deepEqual([e1.ok, e1.stale, e1.fail, e1.used, e1.claimed, e1.claimedFail], [1, 0, 0, 1, 2, 1], 'gm1: 검증된 연결만 센다 · 주장만 한 연결은 따로');
  assert.equal(e1.lastAt, linkOf(f, 'gm1', 'GET', '/storage-config').lastAt, '마지막 시각도 검증된 연결의 것(공유 토큰의 방금 성공이 아니다)');
  assert.equal(linkOf(f, 'gm1', 'POST', '/storage-data').claimed, true);
  assert.equal(linkOf(f, 'gm1', 'POST', '/inventory').claimed, true);
  assert.equal(linkOf(f, 'gm1', 'GET', '/storage-config').claimed, undefined);
  assert.equal(e2.fail, 1, 'gm2: 공유 토큰만 쓰는 엣지의 미검증 실패는 그 엣지의 실패다(중앙이 건 호출이 검증됨이라는 이유로 빼면 실제 실패가 사라진다)');
  assert.equal(e2.claimed, 0);
  assert.equal(linkOf(f, 'gm2', 'POST', '/storage-data').claimed, undefined);
  assert.equal(f.totals.fail, 2, '전체 합계 · 경로 상태는 전 연결을 센다(연결마다 이름 미검증을 밝힌다)');
  // 3단 지도의 채널도 같은 규칙
  const ch = channelsOf('gm1', f);
  assert.deepEqual([ch.up.state, ch.up.routes, ch.up.claimed, ch.up.lastOkAt], ['none', 0, 2, null], '3단 지도: 주장만 한 연결은 채널 상태 · 시각에 넣지 않는다');
  assert.equal(ch.down.state, 'ok');
  assert.equal(channelsOf('gm2', f).up.state, 'fail');
});

test('⑬ 요청 기록의 밀어내기 — 인증 실패 칸은 이름 폭주에 밀려나지 않는다', () => {
  reset();
  const T = Date.now();
  recordPull(PULL_UNAUTH_KEY, '/storage-config', { status: 403, verified: false, now: T - 10_000 });
  recordPull('gm1', '/storage-config', { status: 200, verified: true, now: T - 9_000 });
  for (let i = 0; i < 700; i++) recordPull(`ghost-${i}`, '/storage-config', { status: 200, verified: false, now: T - 8_000 + i });
  const rows = pullStats().rows;
  assert.ok(rows.length <= 500, `행 수 상한 ${rows.length}`);
  assert.ok(rows.some((r) => r.agent === PULL_UNAUTH_KEY), '인증 실패 칸이 밀려나면 막힌 pull 이 있었다는 사실이 사라진다');
  assert.ok(rows.some((r) => r.agent === 'gm1'));
});

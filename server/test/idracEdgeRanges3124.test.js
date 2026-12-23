import './_isolateConfig.js';
// v3.124.0(iDRAC 법인 전환 5-1 — 시안 docs/design/corp-federation-idrac · 사용자 컨펌 2026-12-23):
//   엣지 요약(agent/idracRangePush.js) · 중앙 보관 · 대조(central/edgeIdracRanges.js) · 수신(/api/central/idrac-range-report) · 관리자 조회(/api/admin/idrac-edge-ranges)를 실제로 부른다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { expandIpList, scanCoverage, intervalOverlap } from '../src/idrac/iprange.js';

const TOKEN = 'shared-central-token-3124';
process.env.CENTRAL_TOKEN = TOKEN;
let R; let P; let S; let config; let srv; let base; let AGENT_TOKEN;
const FILE = () => path.join(config.configDir, 'edge-idrac-ranges.json');
const iv = (t) => scanCoverage(t).iv;
const reset = () => { R._resetEdgeIdracRangesForTest(); fs.rmSync(FILE(), { recursive: true, force: true }); };

before(async () => {
  ({ config } = await import('../src/config.js'));
  R = await import('../src/central/edgeIdracRanges.js');
  P = await import('../src/agent/idracRangePush.js');
  S = await import('../src/idrac/scanRanges.js');
  const auth = await import('../src/auth/auth.js');
  const express = (await import('express')).default;
  const { centralRouter } = await import('../src/routes/central.js');
  const { adminRouter } = await import('../src/routes/admin.js');
  auth.createUser({ username: 'sadm3124', role: 'admin', name: 'S', scope: { vcenters: ['vc-a'] } }, { trusted: true });
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/central', centralRouter);
  app.use((req, _r, n) => {
    const name = req.headers['x-u'];
    if (name === 'full') req.user = { username: 'full', role: 'admin', scope: null };
    else if (name === 'demo') req.user = { username: 'demo', role: 'admin', scope: null, demoGuest: true };
    else if (name) { const u = auth.listUsers().find((x) => x.username === name); req.user = u ? { username: u.username, role: u.role, scope: u.scope } : null; }
    n();
  });
  app.use('/api/admin', adminRouter);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}`;
  const { issueAgentToken } = await import('../src/central/agentTokens.js');
  AGENT_TOKEN = issueAgentToken('edge-pl').token;
});
after(() => { srv?.close(); });
const post = (body, token, name = 'edge-pl') => fetch(`${base}/api/central/idrac-range-report?agent=${encodeURIComponent(name)}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': token }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const admin = (p, u, method = 'GET') => fetch(`${base}/api/admin${p}`, { method, headers: { 'x-u': u } }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

test('구간 비교 — 펼친 주소 집합과 같다(스캔하지 않는 조각은 비교에도 없다) · 겹침 수', () => {
  for (const t of ['10.0.0.0/24', '10.0.0.0/31', '10.0.0.7/32', '10.0.0.1-20', '10.0.0.1-10.0.0.9, 10.0.0.5-30', '010.0.0.1', '10.0.0.0/8', '10.0.0.9-3', 'x\n10.0.0.1 # 주석', '10.0.0.0/20', '255.255.255.0/24', '1.2.3.4/33']) {
    const e = expandIpList(t); const c = scanCoverage(t);
    assert.deepEqual([c.n, c.bad], [new Set(e.ips).size, e.errors.length], t);
  }
  assert.deepEqual(iv('10.0.0.0/24'), iv('10.0.0.128-254\n10.0.0.1-127'), '적은 모양이 달라도 같은 IP 집합');
  assert.equal(intervalOverlap(iv('10.0.0.1-10\n10.0.0.20-30'), iv('10.0.0.8-22')), 6);
  assert.equal(intervalOverlap(iv('10.0.0.1'), iv('10.0.1.1')), 0);
});

test('엣지 요약 — 계정 · 비밀번호 · 계정 있음 · 법인을 싣지 않는다 · 주석은 떼고 못 쓰는 조각은 수만 · 다른 주체 대역은 빼고 센다', () => {
  P._resetIdracRangePushForTest();
  const list = [
    { id: 'r1', datacenterId: 'dc-secret', service: 'ERP', ranges: ['10.1.0.0/24 # root/calvin', '10.1.1.1-20, bad'], username: 'root', hasPassword: true, iloUsername: 'Administrator', iloHasPassword: true, enabled: true, mode: 'merge', agent: '',
      lastRun: { at: 900, scanned: 254, found: 12, authFailed: 1, message: 'pw' } },
    { id: 'r2', ranges: ['10.2.0.1'], agent: 'other-edge' },
    { id: 'r3', ranges: ['10.3.0.1'], agent: '__local__', enabled: false, lastRun: { at: 800, error: 'root@10.3 실패' } },
  ];
  const b = P.buildIdracRangeReport(1_000, { loadError: () => null, list: () => list, status: () => ({ intervalMs: 0 }) });
  assert.deepEqual(b.items, [
    { id: 'r1', service: 'ERP', ranges: ['10.1.0.0/24', '10.1.1.1-20'], badTokens: 1, enabled: true, mode: 'merge', last: { at: 900, state: 'ok', found: 12, authFailed: 1 } },
    { id: 'r3', service: '', ranges: ['10.3.0.1'], enabled: false, mode: 'merge', last: { at: 800, state: 'fail', found: null, authFailed: null } },
  ]);
  assert.equal(b.notLocal, 1); assert.equal(b.intervalMs, 0);
  const text = JSON.stringify(b);
  for (const bad of ['root', 'calvin', 'Administrator', 'assword', 'dc-secret', 'sername']) assert.ok(!text.includes(bad), bad);
  const u = P.buildIdracRangeReport(900, { loadError: () => ({ readError: true, code: 'EACCES' }), list: () => list });
  assert.deepEqual([u.unreadable, u.items], [{ code: 'EACCES' }, undefined]); assert.ok(u.gen > b.gen);
});

test('엣지 요약 — 조각 상한은 중앙과 같고 가득 찬 본문이 1MB 아래다', () => {
  assert.deepEqual(P._LIMITS_FOR_TEST, { items: R.EDGE_RANGE_MAX_ITEMS, tokens: R.EDGE_RANGE_MAX_TOKENS });
  const many = Array.from({ length: R.EDGE_RANGE_MAX_TOKENS + 5 }, (_, i) => `100.100.${100 + (i >> 8)}.${i & 255}-100.100.${100 + (i >> 8)}.255`);
  const list = [{ id: 'big', ranges: many }, ...Array.from({ length: 1999 }, (_, i) => ({ id: `x${i}`.padEnd(64, 'z'), service: '가'.repeat(128), ranges: ['10.0.0.1'], lastRun: { at: 1, scanned: 1, found: 1, authFailed: 0 } }))];
  const b = P.buildIdracRangeReport(5_000, { loadError: () => null, list: () => list, status: () => ({}) });
  assert.equal(b.items[0].ranges.length, R.EDGE_RANGE_MAX_TOKENS); assert.equal(b.items[0].rangesTruncated, true); assert.equal(b.items[1].rangesTruncated, true, '조각이 남지 않은 항목도 잘렸다고 말한다');
  assert.deepEqual([b.items.length, b.omitted], [500, 1500], '항목 상한을 넘으면 수만 — 본문이 413 으로 통째로 버려지지 않게');
  assert.equal(b.intervalMs, undefined, '주기를 모르면 싣지 않는다');
  assert.ok(Buffer.byteLength(JSON.stringify(b)) < 1_000_000);
});

test('중앙 정제 — 아는 칸만 · 엣지 시각은 수신 시각으로 자름 · 수가 아니면 null · 조각 상한은 묶음 전체', () => {
  reset();
  const s = R.sanitizeEdgeRangeItem({ id: 'a', service: 'S', ranges: ['10.0.0.0/24', 'x', 5, '10.0.0.1\n'], username: 'root', password: 'p', hasPassword: true, datacenterId: 'dc', last: { at: 9e15, state: 'evil', found: '12', authFailed: -1, reason: 'secret' } }, { now: 1000 });
  assert.deepEqual(s, { id: 'a', service: 'S', ranges: ['10.0.0.0/24', '10.0.0.1'], badTokens: 2, rangesTruncated: false, enabled: true, mode: 'merge', last: { at: 1000, stamp: null, state: 'fail', found: 12, authFailed: null } });
  assert.equal(R.sanitizeEdgeRangeItem({ id: 'a\u0000b' }), null);
  const r = R.ingestEdgeIdracRanges('e', { gen: 1, intervalMs: 'x', notLocal: 3, items: [{ id: 'a', ranges: Array(R.EDGE_RANGE_MAX_TOKENS).fill('10.0.0.1') }, { id: 'b', ranges: ['10.0.0.2'] }] }, 5_000);
  assert.equal(r.ok, true);
  const rec = R.listEdgeIdracRanges()[0];
  assert.deepEqual([rec.items[1].ranges.length, rec.items[1].rangesTruncated, rec.intervalMs, rec.notLocal], [0, true, null, 3]);
  R._resetEdgeIdracRangesForTest();
  const again = R.listEdgeIdracRanges()[0];
  assert.deepEqual([again.items[1].rangesTruncated, again.intervalMs, again.notLocal, again.items[0].ranges.length], [true, null, 3, R.EDGE_RANGE_MAX_TOKENS], '다시 읽어도 같다');
});

test('주기 · 제외 수만 바뀌어도 바뀐 것으로 저장한다', () => {
  reset();
  const it = [{ id: 'a', ranges: ['10.0.0.1'] }];
  R.ingestEdgeIdracRanges('e', { gen: 1, intervalMs: 1000, items: it }, 1_000);
  assert.equal(R.ingestEdgeIdracRanges('e', { gen: 2, intervalMs: 1000, items: it }, 2_000).changed, false);
  assert.equal(R.ingestEdgeIdracRanges('e', { gen: 3, intervalMs: 0, items: it }, 3_000).changed, true);
  assert.equal(JSON.parse(fs.readFileSync(FILE(), 'utf8')).agents.e.intervalMs, 0);
});

const E = (agent, items, o = {}) => ({ agent, recvAt: 1_000_000, unreadable: null, listed: true, truncated: 0, dropped: 0, intervalMs: null, notLocal: 0, ...o,
  items: items.map(([id, ...ranges]) => ({ id, service: '', ranges, badTokens: 0, rangesTruncated: false, enabled: true, mode: 'merge', last: null })) });
const C = (id, ranges, o = {}) => ({ id, datacenterId: 'dc-pl', service: '', ranges, agent: '', dispatch: 'poll', enabled: true, hasPassword: true, iloHasPassword: false, username: 'root', ...o });
const by = (r, key) => r.rows.find((x) => x.key === key);

test('대조 — 전환 대상 · 양쪽 등록 · 대역 다름 · 중앙 관리 · 승인 대기 · 개별 토큰 필요', () => {
  const r = R.compareIdracRanges({ now: 1_000_000,
    central: [C('t', ['10.1.0.0/24'], { agent: 'edge-pl', iloHasPassword: true }), C('b', ['10.2.0.0/24'], { agent: 'col-7' }), C('d', ['10.3.0.1-20'], { agent: 'edge-pl' }), C('c', ['10.9.0.0/24']), C('db', ['10.4.0.1-4'], { hasPassword: false })],
    edges: [E('edge-pl', [['e2', '10.2.0.1-127', '10.2.0.128-254'], ['e3', '10.3.0.11-30'], ['only', '10.8.0.1'], ['e4', '10.4.0.1-4']])],
    shared: [E('edge-x', [['s', '10.1.0.0/24']])], aliasesOf: (a) => (a === 'col-7' ? ['col-7', 'Edge-PL'] : []), edgeCorp: new Map([['edge-pl', new Set(['dc-pl'])]]) });
  assert.deepEqual(['c:t', 'c:b', 'c:d', 'c:c', 'c:db', 'e:edge-pl:only', 's:edge-x:s'].map((k) => by(r, k)?.state), ['target', 'both', 'diff', 'central', 'both', 'edge-only', 'need-token']);
  assert.equal(by(r, 'c:d').edge[0].overlap, 10);
  assert.deepEqual(by(r, 'c:t').flags, []);
  assert.deepEqual(r.summary, { overlaps: 0, counts: { 'corp-deleted': 0, corp: 0, switching: 0, both: 2, diff: 1, target: 1, central: 1, 'edge-only': 1, 'need-token': 1 }, delegated: 3, direct: 2, corp: 0, passwords: 5, total: 7 });
  assert.ok(!JSON.stringify(r).includes('root'), '중앙 계정 이름을 싣지 않는다');
  // 상태 라벨은 시안 문구
  assert.deepEqual([r.labels.target, r.labels.both, r.labels.diff, r.labels['edge-only'], r.labels.central], ['전환 대상', '양쪽 등록 — 전환 준비', '대역 다름', '승인 대기', '중앙 관리']);
});

test('대조 — 위임 대역은 그 엣지만 · 직접 대역은 다른 법인 엣지를 빼고 · 법인 모르는 엣지는 표지', () => {
  const edges = [E('edge-us', [['u', '10.1.0.0/24']])]; const edgeCorp = new Map([['edge-us', new Set(['dc-us'])]]);
  const a = R.compareIdracRanges({ now: 1_000_000, central: [C('t', ['10.1.0.0/24'], { agent: 'edge-pl' })], edges, edgeCorp });
  assert.deepEqual([by(a, 'c:t').state, by(a, 'c:t').flags, by(a, 'e:edge-us:u').state], ['target', ['no-summary'], 'edge-only'], '다른 엣지의 같은 사설 IP 는 대조하지 않는다 · 요약을 못 받은 엣지는 모름');
  const b = R.compareIdracRanges({ now: 1_000_000, central: [C('t', ['10.1.0.0/24'])], edges, edgeCorp });
  assert.equal(by(b, 'c:t').state, 'central');
  const c = R.compareIdracRanges({ now: 1_000_000, central: [C('t', ['10.1.0.0/24'])], edges });
  assert.deepEqual([by(c, 'c:t').state, by(c, 'c:t').flags], ['both', ['corp-unknown']]);
});

test('대조 — 낡음 · 못 읽음 · 잘린 대역은 같다고 하지 않는다 · 목록을 못 받은 엣지 수는 null', () => {
  const e = E('edge-pl', [['x', '10.1.0.0/24']], { recvAt: 1_000_000 - R.EDGE_RANGE_STALE_MS - 1, unreadable: { code: 'EIO', since: 1 } });
  const r = R.compareIdracRanges({ now: 1_000_000, central: [C('t', ['10.1.0.0/24'], { agent: 'edge-pl' }), C('n', ['10.7.0.1'], { agent: 'edge-pl' }), C('z', ['bad'], { agent: 'edge-pl' })], edges: [e] });
  assert.deepEqual(by(r, 'c:t').flags.sort(), ['stale', 'unreadable']);
  assert.deepEqual(by(r, 'c:n').flags.sort(), ['stale', 'unreadable']); assert.equal(by(r, 'c:n').lastRecvAt, e.recvAt);
  assert.ok(by(r, 'c:z').flags.includes('no-ips'));
  const cut = E('edge-pl', [['x', '10.1.0.0/24']]); cut.items[0].rangesTruncated = true;
  const k = R.compareIdracRanges({ now: 1_000_000, central: [C('t', ['10.1.0.0/24'], { agent: 'edge-pl' })], edges: [cut] });
  assert.deepEqual([by(k, 'c:t').state, by(k, 'c:t').flags], ['diff', ['ranges-cut']]);
  const none = R.compareIdracRanges({ now: 1_000_000, central: [], edges: [E('q', [], { listed: false, unreadable: { code: 'EIO' } })] });
  assert.equal(none.edges[0].count, null);
});

test('마지막 스캔 결과 — 보류 · 결과 대기는 스캔이 아니다 · 중지 · 로그인만 실패는 성공이 아니다', () => {
  const L = (r) => P.lastScanOf({ at: 10, ...r });
  assert.deepEqual([L({ held: true }), L({ pending: true, delegated: true }), P.lastScanOf(null), L({ at: 0, scanned: 1 })], [null, null, null, null]);
  assert.deepEqual([L({ scanned: 5, found: 2 }), L({ scanned: 5, found: 0, authFailed: 3 }), L({ scanned: 5, found: 0, authSkipped: 3 }), L({ scanned: 2, found: 1, stopped: true }), L({ error: 'x' }), L({ scanned: 5, found: 0 })].map((x) => x.state),
    ['ok', 'auth', 'auth', 'stopped', 'fail', 'ok']);
});

const cmp = (o) => R.compareIdracRanges({ now: 1_000_000, ...o });
test('반증 1 — 중앙이 다른 엣지에 맡긴 대역과 겹치는 엣지 등록은 표지로 말한다 · 같은 대역 말고 일부 겹치는 등록도 함께 보인다 · 다른 법인은 빼고', () => {
  const edges = [E('a', [['a1', '10.0.0.0/24']]), E('b', [['b1', '10.0.0.0/25']])];
  const d = cmp({ central: [C('t', ['10.0.0.0/24'], { agent: 'a' })], edges });
  assert.deepEqual([by(d, 'c:t').state, by(d, 'e:b:b1').state, by(d, 'e:b:b1').flags], ['both', 'edge-only', []]);
  const c = cmp({ central: [C('t', ['10.0.0.0/24'])], edges, edgeCorp: new Map([['a', new Set(['dc-pl'])], ['b', new Set(['dc-pl'])]]) });
  assert.deepEqual([by(c, 'c:t').state, by(c, 'c:t').flags, by(c, 'c:t').edge.map((x) => [x.agent, x.overlap]), c.rows.length], ['both', ['also-partial'], [['a', 254], ['b', 126]], 1]);
  const o = cmp({ central: [C('t', ['10.0.0.0/24'], { agent: 'a' })], edges: [edges[1]], edgeCorp: new Map([['b', new Set(['dc-us'])]]) });
  assert.deepEqual(by(o, 'e:b:b1').flags, []);
});
test('반증 2 — 엣지 목록을 다 알지 못하면 partial(없음이 아니라 모름) · 중앙 직접 대역은 같은 법인 엣지만 본다', () => {
  const central = [C('t', ['10.0.0.0/24'], { agent: 'a' }), C('d', ['10.5.0.0/24'])]; const edgeCorp = new Map([['a', new Set(['dc-pl'])]]);
  const cutE = E('a', [['x', '10.7.0.1']]); cutE.items[0].rangesTruncated = true;
  for (const e of [E('a', [], { listed: false, unreadable: { code: 'EIO' } }), E('a', [], { truncated: 200 }), E('a', [], { dropped: 3 }), E('a', [], { omitted: 1 }), cutE]) {
    const r = cmp({ central, edges: [e], edgeCorp });
    assert.deepEqual([by(r, 'c:t').state, by(r, 'c:t').flags.includes('partial'), by(r, 'c:d').flags.includes('partial')], ['target', true, true]);
  }
  const r = cmp({ central, edges: [E('a', [], { truncated: 5 })], edgeCorp: new Map([['a', new Set(['dc-us'])]]) });
  assert.deepEqual(by(r, 'c:d').flags, [], '다른 법인 엣지의 모름은 이 대역과 무관하다');
  assert.equal(cmp({ central: [], edges: [E('a', [], { omitted: 2, truncated: 3 })] }).edges[0].truncated, 5);
});
test('반증 3 — 합계 4,096 초과는 실제로 스캔하는 앞부분만 견준다', () => {
  const r = cmp({ central: [C('t', ['10.0.0.0/20', '10.1.0.0/20'], { agent: 'a' })], edges: [E('a', [['x', '10.1.0.0/20', '10.0.0.0/20']])] });
  const row = by(r, 'c:t');
  assert.deepEqual([row.state, row.central.ips, row.edge[0].overlap, row.flags], ['diff', 4096, 4, ['over-cap']]);
  for (const t of ['10.0.0.0/20\n10.1.0.0/20\n10.0.0.5', '10.0.0.0/21\n10.0.0.0/20\n10.3.0.0/21']) assert.equal(scanCoverage(t).n, new Set(expandIpList(t).ips).size);
});
test('반증 4 · 6 · 8 — 로컬 수집 프로세스는 법인 엣지가 아니다 · 못 읽으면 말한다 · 공유 토큰뿐 · 중앙의 불량 조각', async () => {
  const edges = [E('local', [['x', '10.0.0.0/24']])]; const central = [C('t', ['10.0.0.0/24', '10.9.0.0/8'])];
  const r = cmp({ central, edges, localAgent: 'LOCAL' });
  assert.deepEqual([by(r, 'c:t').state, by(r, 'c:t').flags, by(r, 'e:local:x').state, by(r, 'e:local:x').flags], ['central', ['bad-ranges'], 'central', ['local-collector']]);
  const { LOCAL_UNKNOWN } = await import('../src/central/vcPrep.js');
  assert.ok(by(cmp({ central, edges, localAgent: LOCAL_UNKNOWN }), 'c:t').flags.includes('local-unknown'));
  const s = cmp({ central: [C('t', ['10.0.0.0/24'], { agent: 'sh' })], edges: [], shared: [E('sh', [['x', '10.0.0.0/24']])] });
  assert.deepEqual(by(s, 'c:t').flags, ['shared-only']);
});
test('반증 5 — 색인 대조는 하나씩 견준 결과와 같다 · 행 · 대역 조각은 상한까지만 싣고 수를 말한다', () => {
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const rg = () => { const a = rnd(3000); return `10.0.${a >> 8}.${a & 255}-10.0.${(a + rnd(300)) >> 8}.${255}`; };
  for (let k = 0; k < 40; k++) {
    const central = Array.from({ length: 6 }, (_, i) => C(`c${i}`, [rg(), rg()])); const edges = [E('a', Array.from({ length: 6 }, (_, i) => [`x${i}`, rg()])), E('b', [['y', rg(), rg()]])];
    const r = cmp({ central, edges });
    for (const c of central) {
      const want = edges.flatMap((e) => e.items.map((it) => [`${e.agent}:${it.id}`, intervalOverlap(iv(c.ranges), iv(it.ranges))])).filter((x) => x[1]).sort();
      assert.deepEqual(by(r, `c:${c.id}`).edge.map((x) => [`${x.agent}:${x.id}`, x.overlap]).sort(), want);
    }
  }
  const big = cmp({ central: [C('t', Array.from({ length: 40 }, (_, i) => `10.200.0.${i}`))], edges: [E('a', Array.from({ length: R.COMPARE_MAX_ROWS + 9 }, (_, i) => [`x${i}`, `10.${i >> 8}.${i & 255}.1`]))] });
  assert.deepEqual([big.rows.length, big.rowsOmitted, big.summary.total, big.rows[0].central.ranges.length, big.rows[0].central.rangeCount], [R.COMPARE_MAX_ROWS, 10, R.COMPARE_MAX_ROWS + 10, 30, 40]);
});

test('수신 라우트 — 개별 토큰은 저장 · 공유 토큰은 따로(승인 대기) · 토큰 없으면 거절 · 중앙 스캔 대역은 그대로', async () => {
  reset();
  assert.equal(S.saveScanRanges({ datacenterId: 'dc-1', ranges: ['10.1.0.0/24'], username: 'root', password: 'S3cret-3124', agent: 'edge-pl' }).ok, true);
  const before0 = fs.readFileSync(path.join(config.configDir, 'idrac-scan-ranges.json'), 'utf8');
  assert.ok([401, 403].includes((await post({ gen: 1, items: [] }, 'nope')).status));
  const r = await post({ gen: 5, items: [{ id: 'e1', ranges: ['10.1.0.1-254'], password: 'LEAK' }] }, AGENT_TOKEN);
  assert.deepEqual([r.status, r.body.accepted, r.body.gen, r.body.needAgentToken], [200, 1, 5, undefined]);
  const s = await post({ gen: 5, items: [{ id: 'z', ranges: ['10.1.0.1'] }] }, TOKEN, 'edge-shared');
  assert.deepEqual([s.status, s.body.needAgentToken], [200, true]);
  assert.equal((await post({ items: [] }, AGENT_TOKEN)).status, 400);
  assert.equal(fs.readFileSync(path.join(config.configDir, 'idrac-scan-ranges.json'), 'utf8'), before0, '5-1 은 중앙 대역을 바꾸지 않는다');
  const g = await admin('/idrac-edge-ranges', 'full');
  assert.equal(g.status, 200);
  assert.deepEqual(g.body.rows.map((x) => x.state).sort(), ['both', 'need-token']);
  assert.deepEqual([g.body.summary.passwords, g.body.legacy.count, g.body.isEdge], [1, 0, false]);
  const text = JSON.stringify(g.body); for (const bad of ['S3cret-3124', 'LEAK', 'root']) assert.ok(!text.includes(bad), bad);
});

test('조회 · 지우기 — 데모 · 범위 관리자 403 · 못 읽으면 503 · 지우면 없음 404 · 엣지에서는 보내기 상태만', async () => {
  assert.equal((await admin('/idrac-edge-ranges', 'demo')).status, 403);
  assert.equal((await admin('/idrac-edge-ranges', 'sadm3124')).status, 403);
  assert.equal((await admin('/idrac-edge-ranges/edge-pl', 'demo', 'DELETE')).status, 403);
  assert.equal((await admin('/idrac-edge-ranges/edge-pl', 'sadm3124', 'DELETE')).status, 403);
  const { listAudit } = await import('../src/audit.js');
  assert.equal((await admin('/idrac-edge-ranges/edge-pl', 'full', 'DELETE')).status, 200);
  assert.ok(listAudit({ limit: 20 }).some?.((a) => a.action === '엣지 iDRAC 대역 요약 기록 지움') ?? JSON.stringify(listAudit({ limit: 20 })).includes('대역 요약 기록 지움'));
  assert.equal((await admin('/idrac-edge-ranges/edge-pl', 'full', 'DELETE')).status, 404);
  reset(); fs.mkdirSync(FILE());
  try {
    assert.deepEqual([(await admin('/idrac-edge-ranges', 'full')).status, (await post({ gen: 9, items: [] }, AGENT_TOKEN)).status], [503, 503]);
  } finally { reset(); }
  const keep = config.agent.centralUrl; config.agent.centralUrl = 'http://central.invalid';
  try { const e = await admin('/idrac-edge-ranges', 'full'); assert.deepEqual([e.body.isEdge, e.body.rows, typeof e.body.edgePush], [true, undefined, 'object']); } finally { config.agent.centralUrl = keep; }
});

test('보내기 — 실제 중앙 라우터로 올리고 받은 판을 남긴다 · 옛 중앙(404)이면 쉬고 · 공유 토큰은 알린다', async () => {
  reset(); P._resetIdracRangePushForTest();
  const keep = { ...config.agent };
  try {
    Object.assign(config.agent, { centralUrl: base, centralToken: AGENT_TOKEN, name: 'edge-pl' });
    const r = await P.pushIdracRangesNow();
    assert.equal(r.ok, true, r.reason); assert.ok(r.gen > 0); assert.equal(r.needAgentToken, false);
    assert.equal(R.listEdgeIdracRanges()[0].agent, 'edge-pl');
    assert.equal(R.listEdgeIdracRanges()[0].notLocal, 1, '스캔 주체가 다른 이름인 대역은 수만 올린다');
    config.agent.centralToken = TOKEN;
    assert.equal((await P.pushIdracRangesNow()).needAgentToken, true);
    const express = (await import('express')).default; const old = express(); old.use('/api/central', (_q, s) => s.status(404).json({ ok: false, reason: 'no route' }));
    const os = await new Promise((x) => { const s = old.listen(0, '127.0.0.1', () => x(s)); });
    try {
      config.agent.centralUrl = `http://127.0.0.1:${os.address().port}`;
      const f = await P.pushIdracRangesNow(); assert.deepEqual([f.ok, f.status], [false, 404]);
    } finally { os.close(); }
  } finally { Object.assign(config.agent, keep); P._resetIdracRangePushForTest(); }
});

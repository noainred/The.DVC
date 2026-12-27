import './_isolateConfig.js';
// 물리서버 상세 드로어 — OS 줄 커널(2026-12-25 시안 대조 ⑰ · 사용자 결정 ‘OS SSH 수집 값’).
//   출처는 베어메탈 사용률의 OS(SSH) 수집이 읽은 `uname -r`(parse/linuxHealth.js kern= → usage.js hfacts.kernel → health.cells.uptime.kernel).
//   · 이 노드 서버: 최신 행 한 줄(기본 키 조회 — 전량 읽기 아님) · 엣지 서버: 중앙이 받아 둔 보관분의 성능 항목에서만(엣지에 따로 묻지 않는다).
//   · 꼴이 아니면 버린다 · 엣지 64자(정제 상한)는 잘렸을 수 있어 싣지 않는다 · 실패가 하드웨어 응답을 막지 않는다 · 대상 해석은 추이와 같은 함수.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { stripComments } from './_stripComments.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
after(() => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } } });

const tmp = tmpDir('bmkernel-');
process.env.CONFIG_DIR = tmp;

const registry = await import('../src/idrac/registry.js');
const { store } = await import('../src/store.js');
const bs = await import('../src/bmfolders/store.js');
const F = await import('../src/routes/api/bmFolders.js');
const bmDb = await import('../src/bmusage/db.js');

const routes = new Map();
const reg = { get: (p, ...h) => routes.set(`GET ${p}`, h.at(-1)), post: (p, ...h) => routes.set(`POST ${p}`, h.at(-1)) };
F.registerBmFolders(reg);
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
const VIEWER = { username: 'v', role: 'viewer', scope: { vcenters: [], regions: [], writeVcenters: [] } };
const SCOPED_B = { username: 'op-b', role: 'operator', scope: { vcenters: ['vc-b'], regions: [], writeVcenters: [] } };
async function call(key, { user = ADMIN, query = {} } = {}) {
  const res = { statusCode: 200, headers: {}, body: undefined, headersSent: false,
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.headersSent = true; return this; },
    setHeader(k, v) { this.headers[k] = v; }, set(k, v) { this.headers[k] = v; return this; }, end() { this.headersSent = true; return this; } };
  await routes.get(key)({ user, query, body: {}, ip: '127.0.0.1', headers: {}, originalUrl: `${key.replace(/^\w+ /, '/api')}?${new URLSearchParams(query)}&u=${user.username}` }, res);
  return res;
}
let gen = 0;
const withSnap = async (fn) => {
  const prev = store.snapshot;
  try {
    store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + 1000 + (gen += 7), vcenters: [{ id: 'vc-a', name: 'vcenter-a', status: 'ok' }, { id: 'vc-b', name: 'vcenter-b', status: 'ok' }], hosts: [], vms: [] };
    return await fn();
  } finally { store.snapshot = prev; }
};
const SRV = (id, name, tag, vc) => ({ id, name, host: `https://192.0.2.${10 + Number(id.replace(/\D/g, ''))}`, username: 'root', password: 'x', serviceTag: tag, vcenterId: vc });
function reset() {
  bs._resetForTest();
  registry.importServers([SRV('s1', 'kr-db-01', 'TAG1', 'vc-a'), SRV('s3', 'pl-db-01', 'TAG3', 'vc-b')], 'replace');
}
const K = '3.10.0-1127.el7.x86_64';
const detailWith = (kernel, where = 'health') => (where === 'health' ? { health: { cells: { uptime: { code: 'ok', kernel } } } } : { hfacts: { kernel } });
/** 추이와 같은 의존 묶음(시험용) — 대상 해석 · 최신 행 한 줄. calls 에 부른 순서를 남긴다. */
function depsOf({ via = 'local', row = null, perf = [], fail = null, resolveTo, throwLatest = false } = {}, calls = []) {
  return {
    resolvePerfTarget: async (req, tg, o) => {
      calls.push(['resolve', o.key, o.vcenterId, o.isAdmin]);
      if (resolveTo !== undefined) return resolveTo;
      return via === 'local' ? { via, agent: 'node-a', realKey: o.key, target: { vcenterId: o.vcenterId } } : { via, agent: 'pl-edge', realKey: o.key, target: { vcenterId: o.vcenterId }, rec: { snap: { perf } } };
    },
    perfTargetFail: (f) => (fail ? fail(f) : (f?.ambiguous ? { status: 400 } : null)),
    targets: {},
    latestDetail: async (o) => { calls.push(['latest', o.agent, o.key]); if (throwLatest) throw new Error('db gone'); return row; },
  };
}

test('kernelFromDetail — 점검 칸 먼저 · 이번 주기 사실 다음 · 꼴이 아니면 버린다(지어내지 · 자르지 않는다)', () => {
  assert.equal(F.kernelFromDetail(detailWith(K)), K);
  assert.equal(F.kernelFromDetail(detailWith(K, 'hfacts')), K);
  assert.equal(F.kernelFromDetail({ health: { cells: { uptime: { kernel: '5.14.0-1' } } }, hfacts: { kernel: K } }), '5.14.0-1', '점검 칸이 먼저');
  assert.equal(F.kernelFromDetail({ health: { cells: { uptime: { kernel: 'bad kernel' } } }, hfacts: { kernel: K } }), K, '점검 칸이 꼴이 아니면 다음 출처');
  for (const bad of ['', 'a b', '3.10;rm', '<b>', 'a'.repeat(81), 42, null, ['3.10']]) assert.equal(F.kernelFromDetail(detailWith(bad)), '', JSON.stringify(bad));
  assert.equal(F.kernelFromDetail(detailWith('a'.repeat(80))), 'a'.repeat(80), '80자까지(파서 상한과 같다)');
  for (const d of [null, undefined, 'x', 7, [], {}]) assert.equal(F.kernelFromDetail(d), '');
});

test('kernelFor — 이 노드: 최신 행 한 줄(agent · 실제 키) · 읽은 시각 = OS 수집 시각 · JSON 이 깨졌거나 커널이 없으면 null', async () => {
  const m = { kind: 'bm', usageKey: 'TAG1', corp: 'vc-a' };
  try {
    const calls = [];
    F._setTrendDepsForTest(depsOf({ row: { os_at: 1_700_000_000_000, detail_json: JSON.stringify(detailWith(K)) } }, calls));
    assert.deepEqual(await F.kernelFor({}, m, { allowed: null, admin: true }), { kernel: K, at: 1_700_000_000_000 });
    assert.deepEqual(calls, [['resolve', 'TAG1', 'vc-a', true], ['latest', 'node-a', 'TAG1']], '해석은 (법인, 키) 쌍 · 행은 해석된 노드 · 키로');
    F._setTrendDepsForTest(depsOf({ row: { os_at: null, detail_json: JSON.stringify(detailWith(K)) } }));
    assert.deepEqual(await F.kernelFor({}, m, { allowed: null, admin: true }), { kernel: K, at: null }, '읽은 시각을 모르면 null(0 이 아니다)');
    for (const row of [null, { os_at: 1, detail_json: '{' }, { os_at: 1, detail_json: null }, { os_at: 1, detail_json: '[1]' }, { os_at: 1, detail_json: JSON.stringify({ hfacts: { kernel: null } }) }]) {
      F._setTrendDepsForTest(depsOf({ row }));
      assert.equal(await F.kernelFor({}, m, { allowed: null, admin: true }), null, JSON.stringify(row));
    }
  } finally { F._setTrendDepsForTest(null); }
});

test('kernelFor — 엣지: 보관분 성능 항목(같은 키)에서만 · 64자(정제 상한)는 잘렸을 수 있어 버린다 · 항목이 없으면 null(엣지에 묻지 않는다)', async () => {
  const m = { kind: 'bm', usageKey: 'TAG3', corp: 'vc-b' };
  try {
    const calls = [];
    F._setTrendDepsForTest(depsOf({ via: 'edge', perf: [{ key: 'OTHER', detail: detailWith('9.9.9') }, { key: 'TAG3', osAt: 1_700_000_100_000, detail: detailWith(K) }] }, calls));
    assert.deepEqual(await F.kernelFor({}, m, { allowed: null, admin: false }), { kernel: K, at: 1_700_000_100_000 });
    assert.equal(calls.some((c) => c[0] === 'latest'), false, '엣지 서버는 이 노드 DB 를 읽지 않는다');
    F._setTrendDepsForTest(depsOf({ via: 'edge', perf: [{ key: 'TAG3', detail: detailWith('a'.repeat(64)) }] }));
    assert.equal(await F.kernelFor({}, m, { allowed: null, admin: true }), null, '64자 꼭 찬 값은 잘린 값일 수 있다');
    F._setTrendDepsForTest(depsOf({ via: 'edge', perf: [{ key: 'TAG3', detail: detailWith('a'.repeat(63)) }] }));
    assert.equal((await F.kernelFor({}, m, { allowed: null, admin: true }))?.kernel, 'a'.repeat(63));
    for (const perf of [[], [{ key: 'OTHER', detail: detailWith(K) }], [{ key: 'TAG3' }], [{ key: 'TAG3', detail: { health: { cells: { uptime: { code: 'ok' } } } } }], 'x', null]) {
      F._setTrendDepsForTest(depsOf({ via: 'edge', perf }));
      assert.equal(await F.kernelFor({}, m, { allowed: null, admin: true }), null, JSON.stringify(perf));
    }
  } finally { F._setTrendDepsForTest(null); }
});

test('kernelFor — 대상이 아니면(해석 실패 · 모호 · 거절) null · ESXi · 사용률 키 없음은 해석도 하지 않는다', async () => {
  try {
    const m = { kind: 'bm', usageKey: 'TAG1', corp: 'vc-a' };
    for (const resolveTo of [null, { ambiguous: true, candidates: [] }]) {
      F._setTrendDepsForTest(depsOf({ resolveTo }));
      assert.equal(await F.kernelFor({}, m, { allowed: null, admin: true }), null, JSON.stringify(resolveTo));
    }
    F._setTrendDepsForTest(depsOf({ row: { os_at: 1, detail_json: JSON.stringify(detailWith(K)) }, fail: () => ({ status: 404 }) }));
    assert.equal(await F.kernelFor({}, m, { allowed: null, admin: true }), null, 'perfTargetFail 이 거절하면 싣지 않는다');
    const calls = [];
    F._setTrendDepsForTest(depsOf({}, calls));
    for (const x of [{ kind: 'esxi', usageKey: 'TAG1', corp: 'vc-a' }, { kind: 'bm', usageKey: '', corp: 'vc-a' }, null,
      { kind: 'bm', usageKey: 'TAG1', corp: '' }, { kind: 'bm', usageKey: 'TAG1' }]) assert.equal(await F.kernelFor({}, x, { allowed: null, admin: true }), null, JSON.stringify(x));
    assert.deepEqual(calls, [], '해석을 부르지 않는다(법인 미지정 포함 — 반증 6: 법인 조건이 \'\' 이면 다른 법인의 같은 키 서버와 맞는다)');
  } finally { F._setTrendDepsForTest(null); }
});

test('/hw 라우트 — 커널 · 읽은 시각을 싣고(관리자 · 조회 계정 같음 — 주소 · 계정 단서가 아니다) · 못 구하면 칸이 없다 · 실패가 응답을 막지 않는다 · 범위 밖은 여전히 404', async () => {
  reset();
  try {
    await withSnap(async () => {
      const calls = [];
      F._setTrendDepsForTest(depsOf({ row: { os_at: 1_700_000_000_000, detail_json: JSON.stringify(detailWith(K)) } }, calls));
      const a = await call('GET /tools/bm-folders/hw', { query: { key: 'st:tag1' } });
      assert.equal(a.statusCode, 200, JSON.stringify(a.body));
      assert.deepEqual([a.body.kind, a.body.kernel, a.body.kernelAt], ['bm', K, 1_700_000_000_000]);
      assert.ok(calls.some((c) => c[0] === 'resolve' && c[1] === 'TAG1' && c[2] === 'vc-a'), JSON.stringify(calls));
      const vkey = (await call('GET /tools/bm-folders', { user: VIEWER })).body.servers.find((x) => x.name === 'kr-db-01').key;
      const v = await call('GET /tools/bm-folders/hw', { user: VIEWER, query: { key: vkey } });
      assert.equal(v.body.kernel, K, '조회 계정도 같은 값');
      assert.equal(calls.filter((c) => c[0] === 'resolve').at(-1)[3], false, '비관리자 해석은 isAdmin false');
      // 읽은 시각을 모르면 kernelAt 칸을 싣지 않는다(0 으로 채우지 않는다)
      F._setTrendDepsForTest(depsOf({ row: { os_at: null, detail_json: JSON.stringify(detailWith(K)) } }));
      const noAt = (await call('GET /tools/bm-folders/hw', { query: { key: 'st:tag1' } })).body;
      assert.deepEqual([noAt.kernel, 'kernelAt' in noAt], [K, false]);
      F._setTrendDepsForTest(depsOf({ row: null }));
      const none = (await call('GET /tools/bm-folders/hw', { query: { key: 'st:tag1' } })).body;
      assert.deepEqual([none.ok, 'kernel' in none, 'kernelAt' in none], [true, false, false]);
      F._setTrendDepsForTest(depsOf({ throwLatest: true }));
      const thrown = await call('GET /tools/bm-folders/hw', { query: { key: 'st:tag1' } });
      assert.deepEqual([thrown.statusCode, thrown.body.ok, 'kernel' in thrown.body], [200, true, false], 'DB 실패는 커널만 비운다');
      F._setTrendDepsForTest(depsOf({ row: { os_at: 1, detail_json: JSON.stringify(detailWith(K)) } }));
      const skey = (await call('GET /tools/bm-folders', { user: SCOPED_B })).body.servers[0].key;
      assert.equal((await call('GET /tools/bm-folders/hw', { user: SCOPED_B, query: { key: 'st:tag1' } })).statusCode, 404, '범위 밖은 404(커널이 존재를 흘리지 않는다)');
      assert.equal((await call('GET /tools/bm-folders/hw', { user: SCOPED_B, query: { key: skey } })).body.kernel, K);
    });
  } finally { F._setTrendDepsForTest(null); }
});

test('latestDetailOf — 기본 키(agent, key) 한 행의 OS 수집 시각 · 상세 JSON 두 칸만 · 다른 노드 · 없는 키 · 빈 키는 null', async () => {
  const ts = Date.now() - 60_000;
  const r = await bmDb.insertUsage([{ key: 'TAGK', ts, name: 'k', vcenterId: 'vc-a', src: 'os', cpu_pct: 10, os_at: ts, detail_json: JSON.stringify(detailWith(K)) }], 'node-a');   // 폴러가 넘기는 꼴(글자 — usage.js)
  assert.equal(r.ok !== false, true, JSON.stringify(r));
  const row = await bmDb.latestDetailOf({ agent: 'node-a', key: 'TAGK' });
  assert.deepEqual(Object.keys(row).sort(), ['detail_json', 'os_at']);
  assert.equal(row.os_at, ts);
  assert.equal(F.kernelFromDetail(JSON.parse(row.detail_json)), K);
  assert.equal(await bmDb.latestDetailOf({ agent: 'node-b', key: 'TAGK' }), null, '노드가 다르면 다른 행');
  assert.equal(await bmDb.latestDetailOf({ agent: 'node-a', key: 'NOPE' }), null);
  assert.equal(await bmDb.latestDetailOf({ agent: 'node-a', key: '' }), null);
  assert.equal(await bmDb.latestDetailOf(), null);
  // 전량 조회가 아니다 — 소스가 기본 키 조건으로 한 행만 읽는다(드로어를 열 때마다 부른다)
  const src = fs.readFileSync(new URL('../src/bmusage/db.js', import.meta.url), 'utf8');
  assert.match(src, /SELECT os_at, detail_json FROM usage_latest WHERE agent = \? AND key = \?'\)\.get\(/);
});

test('소스 스윕 — /hw 의 베어메탈 응답 세 갈래(상세 · 요약만 · 요약 없음) 모두 커널 칸을 싣는다 · 해석은 추이와 같은 함수(쌍 · 거절 판정)', () => {
  const src = fs.readFileSync(new URL('../src/routes/api/bmFolders.js', import.meta.url), 'utf8');
  const a = src.indexOf("api.get('/tools/bm-folders/hw'");
  const b = src.indexOf('api.get(', a + 10);
  const body = src.slice(a, b > a ? b : undefined);
  const bmJsons = body.match(/res\.json\(\{ ok: true, kind: 'bm'[^\n]*/g) || [];
  assert.equal(bmJsons.length, 3, bmJsons.join('\n'));
  for (const j of bmJsons) assert.match(j, /addr, \.\.\.kern,/, j);
  assert.match(body, /const kx = await kernelFor\(req, m, \{ allowed, admin \}\)\.catch\(\(\) => null\);/);
  const kf = src.slice(src.indexOf('export async function kernelFor'), src.indexOf('/** 추이 의존'));
  assert.match(kf, /D\.resolvePerfTarget\(req, D\.readTargets \|\| D\.targets, \{ allowed, isAdmin: admin, key: m\.usageKey, vcenterId: m\.corp \}\)/);
  assert.match(kf, /if \(!found \|\| D\.perfTargetFail\(found\)\) return null;/);
});

test('kernelFor — 대상 목록은 짧게 기억한 readTargets 로(있으면) · 없으면 targets(반증 7)', async () => {
  try {
    const seen = [];
    const D = depsOf({ row: { os_at: 5, detail_json: JSON.stringify(detailWith(K)) } });
    const inner = D.resolvePerfTarget;
    D.resolvePerfTarget = async (req, tg, o) => { seen.push(tg); return inner(req, tg, o); };
    D.readTargets = { tag: 'read' };
    F._setTrendDepsForTest(D);
    assert.equal((await F.kernelFor({}, { kind: 'bm', usageKey: 'TAG1', corp: 'vc-a' }, { allowed: null, admin: true }))?.kernel, K);
    assert.equal(seen[0], D.readTargets);
    delete D.readTargets;
    await F.kernelFor({}, { kind: 'bm', usageKey: 'TAG1', corp: 'vc-a' }, { allowed: null, admin: true });
    assert.equal(seen[1], D.targets);
  } finally { F._setTrendDepsForTest(null); }
});

test('ttlShared — 진행 중인 호출 공유 · 시한 안 같은 결과 · 시한 뒤 새로 · 실패는 기억하지 않는다', async () => {
  let n = 0; let clock = 1000; let fail = false;
  const get = F.ttlShared(async () => { n += 1; if (fail) throw new Error('x'); return { n }; }, 15_000, () => clock);
  const [a, b] = await Promise.all([get(), get()]);
  assert.equal(n, 1); assert.equal(a, b, '동시 호출은 한 계산');
  clock += 14_999; assert.equal(await get(), a); assert.equal(n, 1);
  clock += 1; const c = await get(); assert.equal(n, 2); assert.notEqual(c, a, '시한이 지나면 새로');
  clock += 20_000; fail = true;
  await assert.rejects(get());
  fail = false; const d = await get(); assert.equal(n, 4, '실패는 기억하지 않는다'); assert.equal(d.n, 4);
  get.reset(); await get(); assert.equal(n, 5);
});

test('소스 — 실제 의존 묶음의 readTargets 는 15초 기억(currentTargets) · 쓰기 · 전원 경로의 targets 는 그대로', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/bmFolders.js', import.meta.url), 'utf8'));
  assert.match(src, /const KERNEL_TARGETS_TTL_MS = 15_000;/);
  assert.match(src, /readTargets: \{\s*currentTargets: _kernelTargets,/);
  assert.match(src, /targets: \{\s*currentTargets: async \(\) => \(await import\('\.\.\/\.\.\/bmusage\/poller\.js'\)\)\.currentTargets\(\),/);
  assert.match(src, /D\.resolvePerfTarget\(req, D\.readTargets \|\| D\.targets, \{ allowed, isAdmin: admin, key: m\.usageKey, vcenterId: m\.corp \}\)/);
  assert.match(src, /if \(!m \|\| m\.kind !== 'bm' \|\| !m\.usageKey \|\| !m\.corp\) return null;/);
});

// 서비스 인벤토리 8차 보강 C단계(사용자 '8차 보강: 5축 점검' → '전부 · 3단계 릴리스') — 4축(성능) 확정분의 구조 회귀.
//   C1 판정 core(색인 · resolveMember)는 판본 밖에서 한 번 · C4 판본 memo 는 최근 사용 순 8개 + 세대 축출 + 진행 중 공유 · C5 판정 · 집계는 생성기 하나(동기 판 = 양보 판)
//   C2 전역별 서비스 묶음 한 번 · C3 빈 집계 공유(얼림) · C6 드리프트 · 불일치 '전체 수 + 앞 500' · 유령 정렬은 판본마다 한 번 · C7 응답 캐시는 저장소 rev 를 세대로
//   C8 고정 개수를 한 번만 센다 · C10 빈 집계는 null + emptyStat 한 벌
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
const rmTmpDirs = () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 늦게 flush 되는 기록기와의 경합 — exit 에서 한 번 더 */ } } };
after(() => { rmTmpDirs(); process.once('exit', () => { try { rmTmpDirs(); } catch { /* 종료 중 */ } }); });

const tmp = tmpDir('svcinv-r8d-');
process.env.CONFIG_DIR = tmp;

const build = await import('../src/servicemap/build.js');
const sm = await import('../src/servicemap/store.js');
const { store } = await import('../src/store.js');
const route = await import('../src/routes/api/svcInventory.js');
const { _snapCacheStats } = await import('../src/util/snapCache.js');
const { createYielder } = await import('../src/util/timeSlice.js');

const S = (id, name, extra = {}) => ({ id, name, path: '', tier: 2, owner: '', note: '', globalId: '', ...extra });
const corpOf = (c = {}) => ({ folders: [], services: [], folderRules: [], aliases: [], nameRules: [], bmFolderRules: [], tagEnabled: false, ...c });
const routes = new Map();
route.registerSvcInventory({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
const OPER = { username: 'oper8d', role: 'operator', scope: { vcenters: [], regions: [], writeVcenters: [] } };
const scoped = (vcs, name = 'sc8d') => ({ username: name, role: 'operator', scope: { vcenters: vcs, regions: [], writeVcenters: [] } });
let seq = 0;
async function call(key, { user = ADMIN, query = {}, body = {} } = {}) {
  const res = { statusCode: 200, headers: {}, body: undefined, headersSent: false,
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.headersSent = true; return this; },
    setHeader(k, v) { this.headers[k] = v; }, set(k, v) { this.headers[k] = v; return this; }, end() { this.headersSent = true; return this; }, send(x) { this.body = x; this.headersSent = true; return this; } };
  const req = { user, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `${key.replace(/^\w+ /, '/api')}?n=${(seq += 1)}` };
  for (const h of routes.get(key)) { let next = false; await h(req, res, (e) => { if (e) throw e; next = true; }); if (!next) break; }
  return res;
}
let genN = 0;
const vmOf = (vc, i, folder = '/ERP') => ({ id: `${vc}:vm-${i}`, vcenterId: vc, name: `erp-${vc}-${i}`, instanceUuid: `u-${vc}-${i}`, folderPath: folder, powerState: 'POWERED_ON', cpuCount: 2, memMB: 4096 });
const snapOf = (vms, vcs = ['vc-a', 'vc-b']) => ({ ...store.snapshot, initial: false, generatedAt: Date.now() + 5000 + (genN += 13), vcenters: vcs.map((id) => ({ id, name: `vcenter-${id}`, status: 'connected' })), hosts: [], vms });
function setup({ corps, pins = {}, globals = [] } = {}) {
  sm._resetForTest();
  fs.writeFileSync(path.join(tmp, 'service-map.json'), JSON.stringify({ rev: 0, globals, settings: { tagCategory: '' }, corps }));
  fs.writeFileSync(path.join(tmp, 'service-map-pins.json'), JSON.stringify({ rev: 0, pins }));
}
const twoCorps = () => ({ 'vc-a': corpOf({ services: [S('s1', 'ERP', { globalId: 'g1' }), S('s9', 'EMPTY')], folderRules: [{ prefix: '/ERP', serviceId: 's1' }] }),
  'vc-b': corpOf({ services: [S('b1', 'ERP', { globalId: 'g1' })], folderRules: [{ prefix: '/ERP', serviceId: 'b1' }] }) });

// ───────── C5 · C1 · C2 · C3: 생성기 하나 — 동기 판 = 양보 판 · core 를 주면 판정을 다시 하지 않는다 ─────────
test('C5 · C1: 양보 판(buildInventoryAsync)과 동기 판의 결과가 같고, 미리 만든 core 를 주면 같은 결과 · 실제로 양보한다', async () => {
  const members = [];
  for (let i = 0; i < 3000; i++) members.push({ key: `iu:${i}`, keyKind: 'instanceUuid', kind: 'vm', corp: i % 2 ? 'A' : 'B', name: `v${i}`, folderPath: i % 3 ? '/ERP' : '/X', powered: true, cores: 2, memGB: 4, storageGB: 10, usage: { state: 'ok', cpuPct: 10, memPct: 20 } });
  const map = { globals: [{ id: 'g1', name: 'ERP' }], settings: {}, corps: {
    A: corpOf({ services: [S('a1', 'ERP', { globalId: 'g1' }), S('a2', 'EMPTY')], folderRules: [{ prefix: '/ERP', serviceId: 'a1' }] }),
    B: corpOf({ services: [S('b1', 'ERP', { globalId: 'g1' })], folderRules: [{ prefix: '/ERP', serviceId: 'b1' }] }) } };
  const pins = { 'iu:1': { serviceId: 'a2', corp: 'A' }, 'iu:gone': { serviceId: 'a1', corp: 'A' } };
  const sync = build.buildInventory({ members, map, pins });
  let yields = 0; const y = createYielder(0.0001); const counting = async () => { const r = await y(); if (r) yields += 1; return r; };
  const asy = await build.buildInventoryAsync({ members, map, pins }, counting);
  const strip = (inv) => JSON.parse(JSON.stringify({ ...inv, resolved: [...inv.resolved] }));
  assert.deepEqual(strip(asy), strip(sync), '양보 판과 동기 판이 같은 결과');
  assert.ok(yields > 0, `양보 지점이 실제로 돈다(${yields})`);
  const core = build.buildCore({ members, map, pins });
  assert.deepEqual(strip(build.buildInventory({ members, map, pins, core })), strip(sync), 'core 를 주면 같은 결과(판정을 다시 하지 않는다)');
  // 주어진 core 를 실제로 쓴다(다시 판정하지 않는다) — 판정을 바꾼 core 를 주면 집계가 그 판정을 따른다
  const fake = new Map([...core.resolved].map(([k, r]) => [k, { ...r, serviceId: 'b1', src: 'pin' }]));
  const viaFake = build.buildInventory({ members, map, pins, core: { idx: core.idx, resolved: fake } });
  assert.equal(viaFake.services.find((s) => s.id === 'b1').stat.n.total, members.filter((m) => m.corp === 'A' || m.corp === 'B').length);
  // C3: 구성원이 없는 서비스 · 전역의 집계는 같은 얼린 객체(emptyStat)
  const e = sync.emptyStat;
  assert.equal(sync.services.find((s) => s.id === 'a2').stat === e, false, 'a2 는 고정 1대가 있다');
  assert.ok(Object.isFrozen(e) && Object.isFrozen(e.n));
  const map2 = { ...map, corps: { ...map.corps, A: { ...map.corps.A, services: [...map.corps.A.services, S('a3', 'NONE')] } } };
  const inv2 = build.buildInventory({ members, map: map2, pins });
  assert.equal(inv2.services.find((s) => s.id === 'a3').stat, inv2.emptyStat);
  // C2: 전역별 서비스 묶음 — 연결 순서 · 법인 그대로
  assert.deepEqual(sync.global.globals[0].services.map((s) => s.id), ['a1', 'b1']);
});

// ───────── C1 · C4: 판본 공통 core · 최근 사용 순 · 세대 축출 · 진행 중 공유 ─────────
test('C1 · C4: 같은 세대의 관리자 · 운영자 · 범위 판본은 판정 core 를 한 번만 만든다 · 쓰기 뒤 옛 세대 판정을 버린다 · 동시 요청은 계산 한 번', async () => {
  const prev = store.snapshot;
  try {
    setup({ corps: twoCorps(), globals: [{ id: 'g1', name: 'ERP', tier: 2, owner: '' }] });
    store.snapshot = snapOf([vmOf('vc-a', 1), vmOf('vc-a', 2), vmOf('vc-b', 1)]);
    const s0 = route._invMemoStats();
    await call('GET /tools/svc-inventory/members', { user: ADMIN, query: { corp: 'vc-a' } });
    await call('GET /tools/svc-inventory/members', { user: OPER, query: { corp: 'vc-a' } });
    await call('GET /tools/svc-inventory/members', { user: scoped(['vc-a']), query: { corp: 'vc-a' } });
    const s1 = route._invMemoStats();
    assert.equal(s1.misses - s0.misses, 3, '판본 셋은 각자 집계');
    assert.equal(s1.coreMisses - s0.coreMisses, 1, '판정 core 는 한 번(판본과 무관)');
    // 진행 중 공유 — 같은 키의 동시 요청은 계산 한 번
    sm.mutatePins((d) => { d.pins['iu:u-vc-a-1'] = { serviceId: 's1', corp: 'vc-a', by: 't', at: 1 }; return {}; });
    const s2 = route._invMemoStats();
    await Promise.all([1, 2, 3].map(() => call('GET /tools/svc-inventory/members', { user: ADMIN, query: { corp: 'vc-a' } })));
    const s3 = route._invMemoStats();
    assert.equal(s3.misses - s2.misses, 1, '동시 요청 셋 — 판본 계산 한 번');
    assert.equal(s3.coreMisses - s2.coreMisses, 1);
    // 세대 축출 — 쓰기 뒤 옛 rev 판정(판본 셋 · core)은 남지 않는다
    assert.equal(s3.size, 1, `쓰기 뒤에는 새 세대 판본만(${s3.size})`);
    assert.equal(s3.coreSize, 1);
  } finally { store.snapshot = prev; }
});

// ───────── C10 · C7: 메인 응답 ─────────
test('C10 · C7: 빈 서비스 · 전역 집계는 null + emptyStat 한 벌 · 응답 캐시는 쓰기마다 옛 rev 를 버린다', async () => {
  const prev = store.snapshot;
  try {
    setup({ corps: twoCorps(), globals: [{ id: 'g1', name: 'ERP', tier: 2, owner: '' }, { id: 'g2', name: 'NONE', tier: 2, owner: '' }] });
    store.snapshot = snapOf([vmOf('vc-a', 1), vmOf('vc-b', 1)]);
    const r = (await call('GET /tools/svc-inventory', { query: { compact: '1' } })).body;
    assert.ok(r.emptyStat && r.emptyStat.n.total === 0);
    assert.equal(r.services.find((s) => s.id === 's9').stat, null, '구성원 없는 서비스는 null');
    assert.equal(r.services.find((s) => s.id === 's1').stat.n.total, 1);
    assert.equal(r.global.globals.find((g) => g.id === 'g2').stat, null);
    assert.equal(r.global.globals.find((g) => g.id === 'g1').stat.n.total, 2);
    // 반증 4: compact 를 청하지 않는 화면(업그레이드 전에 열어 둔 옛 번들)은 예전처럼 꽉 찬 집계
    const old = (await call('GET /tools/svc-inventory')).body;
    assert.equal(old.emptyStat, undefined);
    assert.equal(old.services.find((s) => s.id === 's9').stat.n.total, 0);
    assert.equal(old.global.globals.find((g) => g.id === 'g2').stat.n.total, 0);
    // C7: 같은 스냅샷 세대 안에서 쓰기 5번 + 조회 — 옛 rev 응답이 쌓이지 않는다
    for (let i = 0; i < 5; i++) {
      sm.mutatePins((d) => { d.pins[`iu:x${i}`] = { serviceId: 's1', corp: 'vc-a', by: 't', at: i + 1 }; return {}; });
      await call('GET /tools/svc-inventory');
    }
    assert.equal(_snapCacheStats('svc-inventory').entries, 1, JSON.stringify(_snapCacheStats('svc-inventory')));
  } finally { store.snapshot = prev; }
});

// ───────── C6: 큐 ─────────
test('C6: 드리프트 · 불일치는 전체 수 + 앞 500건 · 유령 순서는 같은 판본에서 요청마다 같다', async () => {
  const prev = store.snapshot;
  try {
    const n = 520;
    const pins = {};
    for (let i = 0; i < n; i++) pins[`iu:vc-a:u-vc-a-${i}`] = { serviceId: 's9', corp: 'vc-a', by: 't', at: 1 };   // 폴더 규칙은 s1 → 드리프트
    for (let i = 0; i < 30; i++) pins[`iu:ghost-${i}`] = { serviceId: 's1', corp: 'vc-a', by: 't', at: 1 };
    setup({ corps: twoCorps(), pins });
    store.snapshot = snapOf(Array.from({ length: n }, (_, i) => vmOf('vc-a', i)));
    const q = (await call('GET /tools/svc-inventory/queues', { user: OPER, query: { corp: 'vc-a' } })).body;
    assert.equal(q.driftN, n); assert.equal(q.drift.length, 500);
    assert.equal(q.mismatchN, 0); assert.deepEqual(q.mismatch, []);
    const sorts0 = route._queueOrderStatsForTest().sorts;
    const q2 = (await call('GET /tools/svc-inventory/queues', { user: OPER, query: { corp: 'vc-a' } })).body;
    await call('GET /tools/svc-inventory/queues', { user: OPER, query: {} });
    assert.equal(route._queueOrderStatsForTest().sorts, sorts0, '같은 판본은 정렬을 다시 하지 않는다(법인 거르기만)');
    assert.deepEqual(q2.ghosts.map((x) => x.key), q.ghosts.map((x) => x.key), '같은 판본 — 같은 순서');
    assert.equal(q.ghostsN, 30);
  } finally { store.snapshot = prev; }
});

// ───────── C8: 고정 개수 ─────────
test('C8: 고정 상한은 쓰기 뒤 개수로(지운 · 잘못된 항목을 빼고) — 한 번 센 목록으로', () => {
  setup({ corps: twoCorps() });
  const max = sm.LIMITS.pins;
  const r1 = sm.mutatePins((d) => { for (let i = 0; i <= max; i++) d.pins[`iu:p${i}`] = { serviceId: 's1', corp: 'vc-a', by: 't', at: 1 }; return {}; });
  assert.equal(r1.ok, false); assert.equal(r1.status, 400);
  // 상한 + 1 건이지만 하나는 형식이 틀려 정리에서 빠진다 → 상한 안
  const r2 = sm.mutatePins((d) => { for (let i = 0; i < max; i++) d.pins[`iu:p${i}`] = { serviceId: 's1', corp: 'vc-a', by: 't', at: 1 }; d.pins['iu:bad'] = { serviceId: 's1', corp: 5 }; return {}; });
  assert.equal(r2.ok, true, JSON.stringify(r2).slice(0, 200));
  assert.equal(Object.keys(sm.getPins().pins).length, max);
});

test('C7(반증 1): 계산하는 동안 새 세대가 들어오면 끝난 옛 세대 값은 응답 캐시에 남지 않는다 — 기다리던 요청은 값을 받는다', async () => {
  const { snapMemo } = await import('../src/util/snapCache.js');
  let release; const slow = new Promise((r) => { release = r; });
  const pa = snapMemo('c7race', 'G1|x', 60_000, async () => { await slow; return 'old'; }, { dropSuperseded: true });
  const vb = await snapMemo('c7race', 'G2|x', 60_000, async () => 'new', { dropSuperseded: true });
  release();
  assert.equal(await pa, 'old', '기다리던 요청은 옛 값을 받는다');
  assert.equal(vb, 'new');
  const st = _snapCacheStats('c7race');
  assert.deepEqual([st.entries, st.generations], [1, 1], JSON.stringify(st));
});

test('C7(재확인 1): dropSuperseded 를 켜지 않은 호출부는 예전 그대로 — 세대가 뒤집혀 시작해도(옛 세대가 뒤에) 새 세대 값을 버리지 않는다', async () => {
  const { snapMemo } = await import('../src/util/snapCache.js');
  let release; const slow = new Promise((r) => { release = r; });
  const p2 = snapMemo('c7inv', 'S2|x', 60_000, async () => { await slow; return 'new'; });
  const p1 = snapMemo('c7inv', 'S1|x', 60_000, async () => 'old');
  await p1; release(); assert.equal(await p2, 'new');
  let recomputed = 0;
  assert.equal(await snapMemo('c7inv', 'S2|x', 60_000, async () => { recomputed += 1; return 'again'; }), 'new', '새 세대 값이 캐시에 있다');
  assert.equal(recomputed, 0);
});

test('C7: 서비스 인벤토리 메인 조회만 세대 축출 완료 처리를 켠다(키를 요청 시작에 동기로 만든다) — 공용 memoJson 기본값은 끔', () => {
  const src = fs.readFileSync(new URL('../src/routes/api/svcInventory.js', import.meta.url), 'utf8');
  assert.match(src, /\{ ttlMs: 12_000, extraKey, genKey, dropSuperseded: true \}/);
  const shared = fs.readFileSync(new URL('../src/routes/api/shared.js', import.meta.url), 'utf8');
  assert.match(shared, /genKey = '', dropSuperseded = false \} = \{\}\) \{/);
});

import './_isolateConfig.js';
/**
 * v3.79 — 파트 장애 부품 추출 · 전이 판정의 양보판(2026-12-04 이벤트 루프 멈춤 프로파일: 데모 첫 점검 271ms · 전이 216ms).
 *   판정 코어를 생성기 하나(`scanSteps` · `transitionSteps`)로 두고 동기 판(scanFrom · transition — 시험 · 작은 입력)과
 *   양보판(scanFromAsync · transitionAsync — 운영 경로)이 같은 코어를 돈다. 고정하는 것:
 *   ① scanFromAsync 결과 = scanFrom 결과(장비 실패 · 컬렉션 실패 · 스토리지 · SAN 섞어서)
 *   ② transitionAsync 결과 = transition 결과(열기 · 바꾸기 · 닫기 · 보류 · 이관 · 교체 섞어서)
 *   ③ 큰 입력에서 양보판의 최대 연속 블록 ≪ 동기 판(이벤트 루프 간격 실측 — 비율로)
 *   ④ 운영 배선 — runScan 은 scanFromAsync, 폴러는 transitionAsync(동기 판으로 되돌리면 멈춤이 돌아온다)
 *   ⑤ drainGeneratorSliced 는 yield 지점에서만 양보한다(양보 함수 주입으로 센다)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripComments } from './_stripComments.js';

const { scanFrom, scanFromAsync } = await import('../src/partfault/scan.js');
const { transition, transitionAsync } = await import('../src/partfault/transition.js');
const { drainGenerator, drainGeneratorSliced } = await import('../src/util/timeSlice.js');

const inv = (i, over = {}) => ({
  system: { model: 'R750', serviceTag: `TAG${i}`, uuid: `u-${i}` },
  collections: { psus: 'ok', disks: 'ok', storageControllers: 'ok', memoryDimms: 'ok', cpus: 'ok', gpus: 'ok', pcie: 'ok', fans: 'ok' },
  reachable: true,
  psus: [{ name: 'PSU1', serial: `P${i}a`, health: 'OK', state: 'Enabled' }, { name: 'PSU2', serial: `P${i}b`, health: i % 7 === 0 ? 'Critical' : 'OK', state: 'Enabled' }],
  disks: Array.from({ length: 8 }, (_, d) => ({ name: `Disk ${d}`, serial: `D${i}-${d}`, health: (i + d) % 23 === 0 ? 'Warning' : 'OK', state: 'Enabled' })),
  memoryDimms: Array.from({ length: 8 }, (_, d) => ({ locator: `A${d}`, health: 'OK', state: d === 7 ? 'Absent' : 'Enabled' })),
  fans: [{ name: 'Fan1', health: 'OK', state: 'Enabled' }],
  cpus: [{ name: 'CPU1', health: 'OK', state: 'Enabled' }],
  gpus: [], storageControllers: [], pcie: [],
  ...over,
});
function fleet(n) {
  const servers = Array.from({ length: n }, (_, i) => ({ id: `10.0.${i >> 8}.${i & 255}`, name: `srv${i}`, agent: i % 3 ? 'edge-a' : '' }));
  const invs = new Map(servers.map((s, i) => [s.id,
    i % 50 === 1 ? null                                                              // 인벤토리 없음
      : i % 50 === 2 ? inv(i, { reachable: false, system: {} })                     // 불통
        : i % 50 === 3 ? inv(i, { collections: { ...inv(i).collections, psus: 'failed' }, psus: [] })   // 컬렉션 실패
          : inv(i)]));
  return {
    idracServers: servers,
    invOf: (id) => invs.get(id) || null,
    invFresh: (id) => !id.endsWith('.4'),
    storageDevices: [{ id: 'st1', name: 'unity1' }, { id: 'st2' }],
    storageSnapOf: (id) => (id === 'st1' ? { ok: true, name: 'unity1', disks: [] } : null),
    sanDevices: [{ id: 'sw1' }],
    sanSnapOf: () => ({ ok: true, name: 'sw1' }),
    extractSan: () => ({ parts: [], notCollected: ['sfp'], notJudged: { ports: 2 } }),
    agent: '',
  };
}
const noAt = (r) => ({ ...r, scanned: { ...r.scanned, at: 0 } });

test('① scanFromAsync 결과 = scanFrom 결과', async () => {
  const deps = fleet(400);
  const a = scanFrom(deps);
  const b = await scanFromAsync(deps, { sliceMs: 1e-6 });   // 아주 작은 값 — yield 지점마다 양보(⚠ 0 은 createYielder 가 기본 15ms 로 읽는다)
  assert.ok(a.parts.length > 5_000, `부품 ${a.parts.length}개`);
  assert.deepEqual(noAt(b), noAt(a));
  assert.ok(a.devices.some((d) => !d.ok) && a.open.length > 0, '실패 · 열린 장애가 섞여 있다');
});

test('② transitionAsync 결과 = transition 결과', async () => {
  const deps = fleet(400);
  const sc = scanFrom(deps);
  // 열린 장애: 이번에 관측된 나쁜 것 일부 + 관측되지 않은 것(missing) + 장비 실패 장비의 것 + 이관 후보(같은 자리 · 다른 키)
  const open = [];
  for (const p of sc.open.slice(0, 40)) open.push({ ...p, state: 'warn', firstSeenAt: 1 });
  for (let i = 0; i < 60; i++) open.push({ agent: '', partKey: `idrac:GONE${i}:disk:X${i}`, deviceId: `10.0.0.${i}`, scope: 'idrac', kind: 'disk', partId: `X${i}`, label: `Disk ${i % 8}`, keyKind: 'serial', state: 'fault', firstSeenAt: 1 });
  const okParts = sc.parts.filter((p) => p.state === 'ok').slice(0, 30);
  for (const p of okParts) open.push({ ...p, state: 'fault', firstSeenAt: 1 });   // 닫힐 것
  const scan = { deviceOk: sc.deviceOk, kindFailed: sc.kindFailed, agentsReported: new Set(['', 'edge-a']), deviceReason: {}, scopeUnreadable: {}, maintHold: new Set(['edge-a|10.0.0.5']) };
  const a = transition({ open, observed: sc.parts, scan, now: 1234 });
  const b = await transitionAsync({ open, observed: sc.parts, scan, now: 1234 }, { sliceMs: 1e-6 });
  assert.deepEqual(b, a);
  assert.ok(a.opened.length && a.closed.length && a.held.length && a.updated.length, JSON.stringify(a.stats));
});

test('③ 큰 입력에서 양보판의 최대 연속 블록 ≪ 동기 판', async () => {
  const deps = fleet(3_000);
  const gapOf = async (fn) => {
    let last = performance.now(); let max = 0;
    const iv = setInterval(() => { const n = performance.now(); max = Math.max(max, n - last); last = n; }, 1);
    await new Promise((r) => setTimeout(r, 20));
    last = performance.now(); max = 0;
    const out = await fn();
    await new Promise((r) => setTimeout(r, 5));
    clearInterval(iv);
    return { max, out };
  };
  const s1 = await gapOf(async () => scanFrom(deps));
  const s2 = await gapOf(() => scanFromAsync(deps));
  const sc = s1.out;
  const open = sc.open.slice(0, 200).map((p) => ({ ...p, firstSeenAt: 1 }));
  const scan = { deviceOk: sc.deviceOk, kindFailed: sc.kindFailed, agentsReported: new Set(['', 'edge-a']) };
  const t1 = await gapOf(async () => transition({ open, observed: sc.parts, scan, now: 5 }));
  const t2 = await gapOf(() => transitionAsync({ open, observed: sc.parts, scan, now: 5 }));
  console.log(`  부품 ${sc.parts.length}개 — 추출 최대 블록 동기 ${s1.max.toFixed(1)}ms · 양보판 ${s2.max.toFixed(1)}ms / 전이 동기 ${t1.max.toFixed(1)}ms · 양보판 ${t2.max.toFixed(1)}ms`);
  assert.ok(s1.max >= 60, `시험 크기가 충분하다(추출 동기 ${s1.max.toFixed(1)}ms)`);
  assert.ok(s2.max <= Math.max(s1.max / 3, 40), `추출 양보판 ${s2.max.toFixed(1)}ms ≤ 동기 ${s1.max.toFixed(1)}ms 의 1/3`);
  if (t1.max >= 60) assert.ok(t2.max <= Math.max(t1.max / 3, 40), `전이 양보판 ${t2.max.toFixed(1)}ms ≤ 동기 ${t1.max.toFixed(1)}ms 의 1/3`);
  assert.deepEqual(t2.out, t1.out);
});

test('④ 운영 배선 — runScan 은 scanFromAsync · 폴러는 transitionAsync', () => {
  const src = (f) => stripComments(fs.readFileSync(new URL(`../src/partfault/${f}`, import.meta.url), 'utf8'));
  const scan = src('scan.js');
  const run = scan.slice(scan.indexOf('export async function runScan'));
  assert.match(run, /return scanFromAsync\(/, 'runScan 은 양보판');
  assert.doesNotMatch(run, /return scanFrom\(/);
  assert.match(run, /preloadSnapshots/, 'SAN 스냅샷 파일은 비동기로 먼저 읽는다(폴러는 시차 기동이라 이 점검보다 늦다)');
  const poller = src('poller.js');
  assert.doesNotMatch(poller, /[^.\w]transition\(/, '폴러는 동기 판을 부르지 않는다');
  assert.match(poller, /await transitionAsync\(\{ open: prev, observed, scan \}\)/);
});

test('⑤ drainGeneratorSliced 는 yield 지점에서만 양보한다', async () => {
  function* g(n) { let s = 0; for (let i = 0; i < n; i++) { s += i; yield; } return s; }
  let yields = 0;
  const v = await drainGeneratorSliced(g(10), 15, { yieldFn: async () => { yields++; return true; } });
  assert.equal(v, 45);
  assert.equal(yields, 10, 'yield 지점마다 한 번씩 양보 기회를 본다');
  assert.equal(drainGenerator(g(10)), 45);
});

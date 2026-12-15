import './_isolateConfig.js';
/**
 * v3.76.0 반증 F6 — IP 스캔 데모 틱이 **바뀌는 목 스냅샷**(생성기가 부를 때마다 전원 · 호스트 상태가 조금씩 다르다)으로 돌아도 가짜 변화를 내지 않는다.
 *
 * 수정 전(재현 — 240틱): 대역 /24 고르기가 그때 켜진 VM 수로 흔들려 호스트명 바뀜(rename) 8건 · DNS 불일치(dns-mismatch) 90건이 틱마다 새로 나왔다.
 *   고친 것: ① 저장된 대역(X.Y.Z.0/24)을 먼저 고른다(`fixed`) ② 주 IP 만 본다 ③ 불일치 시연 VM 은 엣지마다 한 번 고르면 유지한다(`_mmPick`).
 * 기존 demoFill3750 ⑨ 는 같은 스냅샷으로만 틱을 돌려 이 흔들림을 잡지 못했다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATA_SOURCE = 'mock';
await import('../src/config.js');
const gen = await import('../src/mock/generator.js');
const st = await import('../src/ipam/scanStore.js');
const demo = await import('../src/mock/demo/ipscan.js');
const HOUR = 3_600_000;
const NOW = Math.floor(Date.now() / HOUR) * HOUR;   // 정시 경계(docs/rules/common.md — 기준 시각)

test('F6 — 바뀌는 스냅샷으로 하루치 이상 틱을 돌려도 이름 바뀜 · DNS 불일치 · MAC 바뀜이 새로 나오지 않는다', async () => {
  const r = await demo.ensureIpScanDemo(gen.generateSnapshot(), { now: NOW });
  assert.ok(r.seeded?.merged > 1000, JSON.stringify(r));
  await new Promise((res) => setTimeout(res, 20));
  const emitted = [];
  const unsub = st.onScanChanges((b) => emitted.push(b));
  let reports = 0;
  const TICKS = 120;
  for (let k = 1; k <= TICKS; k++) reports += await demo.tickIpScanDemo(gen.generateSnapshot(), { now: NOW + k * HOUR });
  await new Promise((res) => setTimeout(res, 50));
  unsub();
  assert.ok(reports >= 40, `데모 엣지가 주기마다 보고했다(${reports})`);
  const bad = emitted.flatMap((b) => b.changes.filter((c) => ['rename', 'dns-mismatch', 'mac-change'].includes(c.type)).map((c) => `${b.agent} ${c.type} ${c.ip} ${c.from ?? ''}→${c.to ?? ''}`));
  assert.deepEqual(bad, [], `틱이 낸 가짜 변화 ${bad.length}건: ${bad.slice(0, 5).join(' | ')}`);
});

/** 켜진 VM 수가 가장 가까운 데모 엣지에서 1위 /24 의 켜진 VM 을 (차이 + 1)대 꺼 2위가 1위가 되게 한 스냅샷. */
function flipRank(snap) {
  const on = (v) => v.powerState === 'POWERED_ON' || v.powerState === 'poweredOn';
  const pfx = (ip) => String(ip || '').split('.').slice(0, 3).join('.');
  const base = demo.planIpScanDemo(snap, {});
  let pick = null;
  for (const p of base) {
    const first = p.ranges[0].replace(/\.0\/24$/, '');
    const vc = snap.vms.find((v) => on(v) && pfx(v.ipAddress) === first)?.vcenterId;
    const cnt = new Map();
    for (const v of snap.vms) if (v.vcenterId === vc && on(v) && v.ipAddress && !v.template) cnt.set(pfx(v.ipAddress), (cnt.get(pfx(v.ipAddress)) || 0) + 1);
    const ranked = [...cnt.entries()].sort((a, b) => b[1] - a[1]);
    if (ranked.length < 2 || ranked[0][0] !== first) continue;
    const gap = ranked[0][1] - ranked[1][1];
    if (!pick || gap < pick.gap) pick = { agent: p.agent, vc, first, second: ranked[1][0], gap };
  }
  assert.ok(pick, '두 /24 를 가진 데모 vCenter 가 있다');
  let off = pick.gap + 1;
  const flipped = { ...snap, vms: snap.vms.map((v) => (off > 0 && v.vcenterId === pick.vc && on(v) && pfx(v.ipAddress) === pick.first ? (off--, { ...v, powerState: 'POWERED_OFF' }) : v)) };
  return { base, pick, flipped, pfx };
}

test('F6 — 켜진 VM 수로 /24 순위가 뒤집혀도 저장된 대역을 먼저 고른다(호스트 하나가 끊긴 틱에 엣지 대역이 옮겨 가지 않게)', () => {
  // 서울 데모 엣지의 vCenter 는 /24 두 개의 켜진 VM 수가 가깝다(실측 226 · 221) — 호스트 하나가 끊긴 틱이면 순위가 뒤집힌다.
  //   120틱 시험은 그 틱을 만나지 않을 수 있어(변이 검증에서 놓침) 순위를 직접 뒤집는다.
  const { base, pick, flipped, pfx } = flipRank(gen.generateSnapshot());
  const without = demo.planIpScanDemo(flipped, {}).find((p) => p.agent === pick.agent);
  assert.equal(without.ranges[0], `${pick.second}.0/24`, `대조 — 저장 대역이 없으면 켜진 VM 이 많은 쪽으로 옮겨 간다(${JSON.stringify(pick)})`);
  const fixed = new Set(base.flatMap((p) => p.ranges.map((r) => r.replace(/\.0\/24$/, ''))));
  const withFixed = demo.planIpScanDemo(flipped, { fixed }).find((p) => p.agent === pick.agent);
  assert.equal(withFixed.ranges[0], `${pick.first}.0/24`, '저장된 대역을 먼저 — 대역이 그대로다');
  assert.ok(withFixed.vms.every((x) => pfx(x.ip) !== pick.second), '옮겨 간 대역의 VM 을 보고하지 않는다');
});

test('F6 — 틱은 저장된 대역을 계획에 넘긴다(순위가 뒤집힌 틱에도 그 엣지의 보고가 비지 않는다)', async () => {
  const { pick, flipped } = flipRank(gen.generateSnapshot());
  const runsOf = () => st.getScanRuns(100000).filter((x) => x.agent === pick.agent).sort((a, b) => (b.at ?? b.ts ?? 0) - (a.at ?? a.ts ?? 0));
  const before = runsOf()[0];
  assert.ok(before?.alive > 50, `앞선 틱의 보고(${JSON.stringify(before)})`);
  const n = await demo.tickIpScanDemo(flipped, { now: NOW + 500 * HOUR });
  assert.ok(n >= 1, '주기가 지나 보고했다');
  const after = runsOf()[0];
  assert.notEqual(after, before);
  assert.ok(after.alive >= before.alive - pick.gap - 10, `대역이 옮겨 가 저장 대역 밖으로 걸러지면 VM 보고가 사라진다 — 앞 ${before.alive} · 뒤 ${after.alive}`);
});

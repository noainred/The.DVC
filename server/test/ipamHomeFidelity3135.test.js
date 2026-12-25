// v3.135(시안 충실도 점검 — docs/design/AUDIT-design-fidelity-2026-12-19.md §3 #1 '현황' · 시안 docs/design/ipam-redesign ① Main.dc.html):
//   ① 대역 목록 kinds(사용 중 — VM · 물리 · 스캔만 · 수동)의 합 = used - rel(점유의 대장 몫 — 웹 occOf/utilSummary 와 같은 수) · 첫 행 규칙은 시트(mapCellKind)와 같다
//   ② vcIds · kinds 는 기억(_subnetMemo)을 고쳐도 다음 응답에 새지 않는다
//   ③ 현황 '지금 확인할 것' 의 충돌 · 중복 · 예약(주소 수 — 웹 addrCounts)과 조치 필요 목록(웹 actionItems) 길이가 같다 · 중복은 충돌 주소를 빼고 센다
//   ④ GET /tools/ipam/corps — 범위 계정은 자기 vCenter 가 든 법인만(그 안의 vCenter 도 범위 안만) · 에이전트 귀속은 관리자 · 전체 범위만 · 법인 목록을 못 읽으면 503
//  ⚠ CONFIG_DIR 은 import 전에 고정한다(config.js 가 import 시점에 굳는다).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipam-home-3135-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';
process.env.IPAM_WRITE_DEBOUNCE_MS = '60000';
const DC_FILE = path.join(tmp, 'datacenters.json');
fs.writeFileSync(DC_FILE, JSON.stringify({ datacenters: [{ id: 'kr', name: '한국' }, { id: 'jp', name: '일본' }, { id: 'empty', name: '빈 법인' }], assign: { vc1: 'kr', vc2: 'kr', vc3: 'jp' }, order: [] }));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 늦은 flush 와의 경합 — 결과와 무관 */ } });

let led, ss, ov, web, corp, st;
before(async () => {
  led = await import('../src/ipam/ledger.js');
  ss = await import('../src/ipam/scanStore.js');
  ov = await import('../src/ipam/overrides.js');
  st = await import('../src/store.js');
  web = await import('../../web/src/views/tools/ipamHomeText.js');
  corp = await import('../../web/src/views/tools/ipamHomeCorp.js');
});

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
let gen = 0;
/** 좁은 주소 공간에 VM · 호스트를 몰아 같은 주소를 여러 자원 · vCenter 가 주장하게 만든다. */
function crowdedSnap(seed) {
  const r = rng(seed);
  const vms = []; const hosts = [];
  const n = 60 + Math.floor(r() * 60);
  for (let i = 0; i < n; i++) {
    const vc = ['vc1', 'vc2', 'vc3'][Math.floor(r() * 3)];
    const ip = `10.33.${Math.floor(r() * 3)}.${1 + Math.floor(r() * 30)}`;
    vms.push({ id: `vm-${i}`, name: `vm${i}`, vcenterId: vc, ipAddresses: [ip], ipAddress: ip, powerState: 'POWERED_ON', guestOS: 'Ubuntu', host: 'esx1', cluster: 'C1' });
  }
  for (let i = 0; i < 6; i++) hosts.push({ id: `h-${i}`, name: `10.33.${i % 3}.${200 + i}`, vcenterId: ['vc1', 'vc2', 'vc3'][i % 3], version: '8.0', powerState: 'POWERED_ON', connectionState: 'CONNECTED' });
  return { generatedAt: `g-3135-${seed}-${++gen}`, vcenters: [{ id: 'vc1', name: 'SEOUL' }, { id: 'vc2', name: 'BUSAN' }, { id: 'vc3', name: 'TOKYO' }], vms, hosts, datastores: [], networks: [], alarms: [] };
}

test('① kinds 합 = used - rel · 첫 행의 소유 종류(시트 맵 칸과 같은 수) — 무작위 20 × 범위 3', () => {
  ss.mergeScanResults([{ ip: '10.33.0.2', openPorts: [22] }, { ip: '10.33.1.250', openPorts: [80] }, { ip: '10.33.2.251', openPorts: [443] }], Date.now(), 'edge-a');
  assert.equal(ov.setOverride('10.33.2.240', { owner: '수동', status: 'active' }, { username: 't' }).ok, true);
  // 해제(이력) 행 — 스캔이 본 뒤 완료 보고가 있는 스캔에서 응답하지 않은 주소(VM 이 쓰지 않는 .60 · .61) — kinds 에 넣지 않는다
  const old = Date.now() - 3_600_000;
  ss.mergeScanResults([{ ip: '10.33.1.60', openPorts: [22] }, { ip: '10.33.1.61', openPorts: [22] }], old, 'edge-r');
  ss.recordAgentReport('edge-r', { scanned: 2, alive: 0 });
  ss.sweepReleases(60_000, { now: Date.now(), agent: 'edge-r' });
  assert.equal(ss.ipHistoryEntry('10.33.1.60')?.status, 'down', '해제 표본이 만들어졌다');
  let sawRel = 0;
  const scopes = [null, new Set(['vc1']), new Set(['vc2', 'vc3'])];
  let sawScan = 0; let sawMan = 0; let sawBm = 0;
  for (let s = 1; s <= 20; s++) {
    const snap = crowdedSnap(s);
    for (const allowed of scopes) {
      const list = led.listSubnets(snap, '', allowed);
      const rows = led.buildIpamRows(snap, '', allowed).rows;
      for (const x of list) {
        const k = x.kinds;
        assert.ok(k, `${x.base} kinds 가 없다`);
        assert.equal(k.vm + k.bm + k.scan + k.man, x.used - x.rel, `${x.base} kinds 합 ≠ used - rel`);
        // 첫 행 규칙 대조 — 같은 원장 행으로 주소별 첫 행의 ownerType 을 센다
        const first = new Map();
        for (const r of rows) if (r.ip.startsWith(`${x.base}.`) && !first.has(r.ip)) first.set(r.ip, r);
        const want = { vm: 0, bm: 0, scan: 0, man: 0 };
        for (const r of first.values()) { if (r.released) continue; const o = r.ownerType; want[o === 'host' ? 'bm' : o === 'vm' ? 'vm' : o === 'manual' ? 'man' : 'scan'] += 1; }
        assert.deepEqual(k, want, `${x.base} kinds`);
        sawScan += k.scan; sawMan += k.man; sawBm += k.bm; sawRel += x.rel;
        // vcIds 는 그 대역의 행이 가진 vCenter 전부(범위 안)
        const ids = [...new Set(rows.filter((r) => r.ip.startsWith(`${x.base}.`) && r.vcenterId).map((r) => r.vcenterId))].sort();
        assert.deepEqual(x.vcIds, ids, `${x.base} vcIds`);
        if (allowed) for (const id of x.vcIds) assert.ok(allowed.has(id), '범위 밖 vCenter id 가 실렸다');
      }
      // 웹 utilSummary 의 사용 중 = kinds 합(현황 '사용 중' 숫자와 나눔이 같은 수)
      const u = web.utilSummary(list); const uk = corp.usageKinds(list);
      if (list.length) assert.equal(uk.vm + uk.bm + uk.scan + uk.man, u.used);
    }
  }
  assert.ok(sawScan > 0 && sawMan > 0 && sawBm > 0 && sawRel > 0, `시험 전제: 스캔 ${sawScan} · 수동 ${sawMan} · 물리 ${sawBm} · 해제 ${sawRel} 이 모두 나와야 한다`);
});

test('② 기억(_subnetMemo)한 목록의 vcIds · kinds 를 고쳐도 다음 응답이 바뀌지 않는다(미스 · 적중 둘 다)', () => {
  const snap = crowdedSnap(901);
  const a = led.listSubnets(snap, '', null, { inputSig: 'sig-3135' });
  a[0].vcIds.push('evil'); a[0].kinds.vm = 99999;
  const b = led.listSubnets(snap, '', null, { inputSig: 'sig-3135' });
  assert.ok(!b[0].vcIds.includes('evil'), '미스 경로가 기억과 같은 배열을 내줬다');
  assert.notEqual(b[0].kinds.vm, 99999);
  b[0].vcIds.push('evil2'); b[0].kinds.scan = -5;
  const c = led.listSubnets(snap, '', null, { inputSig: 'sig-3135' });
  assert.ok(!c[0].vcIds.includes('evil2'), '적중 경로가 기억과 같은 배열을 내줬다');
  assert.notEqual(c[0].kinds.scan, -5);
});

test('③ 확인할 것(주소 수)과 조치 필요 목록이 같은 판정 — 충돌 주소는 중복으로 세지 않는다', () => {
  const now = Date.now();
  const soon = new Date(now + 3 * 86_400_000).toISOString().slice(0, 10);
  const past = new Date(now - 5 * 86_400_000).toISOString().slice(0, 10);
  assert.equal(ov.setOverride('10.33.0.7', { status: 'reserved', reservedUntil: past, purpose: '이중화', requester: 'infra' }, { username: 't' }).ok, true);
  assert.equal(ov.setOverride('10.33.1.8', { status: 'reserved', reservedUntil: soon }, { username: 't' }).ok, true);
  let sawConf = 0; let sawDup = 0; let sawRsv = 0;
  for (let s = 1; s <= 20; s++) {
    const rows = led.buildIpamRows(crowdedSnap(s), '', null).rows;
    const c = corp.addrCounts(rows);
    const items = corp.actionItems(rows, now);
    assert.equal(items.length, c.conflictIps + c.dupSame + c.reservedIps, '목록 길이 = 칸 숫자 합');
    assert.equal(items.filter((x) => x.kind === 'conflict').length, c.conflictIps);
    assert.equal(items.filter((x) => x.kind === 'dup').length, c.dupSame);
    assert.equal(items.filter((x) => x.kind === 'expired').length, c.reservedExpired);
    assert.equal(items.filter((x) => x.kind === 'soon').length, c.reservedSoon);
    const conf = new Set(rows.filter((r) => r.reconcile === 'conflict').map((r) => r.ip));
    for (const x of items.filter((i) => i.kind === 'dup')) assert.ok(!conf.has(x.ip), `${x.ip} 충돌 주소가 중복으로도 셌다`);
    // 한 vCenter 안 중복 + 충돌 주소 = 서버 duplicateIps(가시 행 기준 — 충돌 주소도 행이 둘 이상이다)
    const dupIps = new Set(rows.filter((r) => r.duplicate).map((r) => r.ip));
    assert.equal(c.dupSame, [...dupIps].filter((ip) => !conf.has(ip)).length);
    // 심각한 것부터: 충돌 → 중복 → 만료 → 임박
    const order = items.map((x) => ['conflict', 'dup', 'expired', 'soon'].indexOf(x.kind));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), '종류 순서');
    sawConf += c.conflictIps; sawDup += c.dupSame; sawRsv += c.reservedIps;
  }
  assert.ok(sawConf > 0 && sawDup > 0 && sawRsv > 0, `시험 전제: 충돌 ${sawConf} · 중복 ${sawDup} · 예약 ${sawRsv}`);
  const rows = led.buildIpamRows(crowdedSnap(3), '', null).rows;
  const ex = corp.actionItems(rows, now).find((x) => x.ip === '10.33.0.7');
  // 날 수는 행의 reservedUntil(관리상태가 저장한 만료 시각 — 그날 끝) 기준: 지남 = 만료 뒤 지난 날(올림 — 오늘 만료 직후면 1일), 남음 = 만료까지 남은 날(올림)
  const dueOf = (ip) => Date.parse(rows.find((r) => r.ip === ip).reservedUntil);
  assert.equal(ex.kind, 'expired'); assert.equal(ex.when, `${-Math.ceil((dueOf('10.33.0.7') - now) / 86_400_000)}일 지남`);
  assert.match(ex.when, /^[45]일 지남$/); assert.match(ex.text, /이중화/); assert.match(ex.text, /요청자 infra/);
  assert.match(corp.actionItems(rows, now).find((x) => x.ip === '10.33.1.8').when, /^[34]일 남음$/);
});

async function withApp(user, fn) {
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const app = express();
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api', api);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try { return await fn(`http://127.0.0.1:${srv.address().port}/api`); } finally { await new Promise((r) => srv.close(r)); }
}

test('④ /tools/ipam/corps — 범위 · 에이전트 게이트 · 못 읽으면 503', async () => {
  st.store.snapshot = crowdedSnap(5);
  const get = async (user) => withApp(user, async (base) => { const r = await fetch(`${base}/tools/ipam/corps`); return { s: r.status, j: await r.json() }; });
  const full = await get({ username: 'admin', role: 'admin', scope: null });
  assert.equal(full.s, 200, JSON.stringify(full.j));
  assert.deepEqual(full.j.corps.map((c) => [c.id, c.vcenterIds]), [['kr', ['vc1', 'vc2']], ['jp', ['vc3']], ['empty', []]]);
  assert.deepEqual(full.j.unassigned, []);
  assert.ok(Array.isArray(full.j.agents), '관리자 · 전체 범위는 에이전트 귀속을 받는다');

  const scoped = await get({ username: 'kr-op', role: 'admin', scope: { vcenters: ['vc2'] } });
  assert.equal(scoped.s, 200);
  assert.deepEqual(scoped.j.corps.map((c) => [c.id, c.vcenterIds]), [['kr', ['vc2']]], '범위 계정은 자기 vCenter 가 든 법인 · 그 vCenter 만');
  assert.equal(scoped.j.agents, undefined, '범위 계정에 에이전트 귀속(전 법인 데이터)을 싣지 않는다');

  const op = await get({ username: 'op', role: 'operator', scope: null });
  assert.equal(op.s, 200);
  assert.equal(op.j.agents, undefined, '관리자 아님 — 스캔 일정과 같은 게이트');

  // 반증 D1: 손으로 고친 대문자 법인 id 와 옛 소문자 할당이 섞여도 같은 법인(store sameCorp 기준)
  fs.writeFileSync(DC_FILE, JSON.stringify({ datacenters: [{ id: 'KR', name: '한국' }, { id: 'jp', name: '일본' }], assign: { vc1: 'kr', vc2: 'KR', vc3: 'JP' }, order: [] }));
  await new Promise((r) => setTimeout(r, 20));
  const mixed = await get({ username: 'admin', role: 'admin', scope: null });
  assert.equal(mixed.s, 200, JSON.stringify(mixed.j));
  assert.deepEqual(mixed.j.corps.map((c) => [c.id, c.vcenterIds]), [['KR', ['vc1', 'vc2']], ['jp', ['vc3']]]);
  assert.deepEqual(mixed.j.unassigned, []);

  fs.writeFileSync(DC_FILE, '{ 깨진');
  const bad = await get({ username: 'admin', role: 'admin', scope: null });
  assert.equal(bad.s, 503, '법인 목록을 못 읽었으면 빈 표 대신 503');
  assert.equal(bad.j.settingsUnreadable, true);
  assert.equal(bad.j.code, 'datacentersUnreadable', '지속 503 표지(rackR14fix1201 규칙)');
});

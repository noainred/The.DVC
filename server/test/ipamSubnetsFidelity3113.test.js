// v3.113(시안 충실도 점검 — docs/design/AUDIT-design-fidelity-2026-12-19.md §3 #1 · 시안 docs/design/ipam-redesign ② Subnets.dc.html):
//   대역 목록 줄의 '법인 · 정책 N · 문제 N' 과 목록 칩('정책 있음')을 그리려고 /tools/ipam/subnets 응답에 vcNames · vcCount · bad · policies 를 더했다.
//   ⚠ 이 값은 시트(/tools/ipam/sheet — 고른 대역의 머리 · 맵 · 표)와 같은 판정이어야 한다 — 목록이 '문제 2' 인데 시트를 열면 중복이 1이면 거짓 신호다.
//   그래서 무작위 원장(같은 IP 를 여러 VM · vCenter 가 주장 · 스캔 행이 먼저 오는 주소 · 귀속/전역/숨김 정책 · 범위 계정)으로 시트와 1:1 대조한다.
//  ⚠ CONFIG_DIR 은 import 전에 고정한다(config.js 가 import 시점에 굳는다) — 모듈은 before() 에서 동적으로 읽는다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipam-subnets-3108-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';
process.env.IPAM_WRITE_DEBOUNCE_MS = '60000';
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 늦은 flush 와의 경합 — 결과와 무관 */ } });

let led, ss, rp, ov, web;
before(async () => {
  led = await import('../src/ipam/ledger.js');
  ss = await import('../src/ipam/scanStore.js');
  rp = await import('../src/ipam/rangePolicies.js');
  ov = await import('../src/ipam/overrides.js');
  // 판정 코어 대조(루트 CLAUDE.md '웹 · 서버 두 벌이면 같은 입력으로 대조'): 대역 목록의 점유(웹 occOf)와 대역 머리 · 맵(웹 mapCounts — 시트 행)이 같은 수여야 한다.
  web = await import('../../web/src/views/tools/ipamHomeText.js');
});

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
let gen = 0;
/** 좁은 주소 공간(/24 넷 · 끝 조각 1~40)에 VM 을 몰아 같은 주소를 여러 VM · vCenter 가 주장하게 만든다. */
function crowdedSnap(seed) {
  const r = rng(seed);
  const vms = [];
  const n = 80 + Math.floor(r() * 80);
  for (let i = 0; i < n; i++) {
    const vc = ['vc1', 'vc2', 'vc3'][Math.floor(r() * 3)];
    const ip = `10.30.${Math.floor(r() * 4)}.${1 + Math.floor(r() * 40)}`;
    vms.push({ id: `vm-${i}`, name: `vm${i}`, vcenterId: vc, ipAddresses: [ip], ipAddress: ip, powerState: 'POWERED_ON', guestOS: 'Ubuntu', host: 'esx1', cluster: 'C1' });
  }
  return { generatedAt: `g-3108-${++gen}`, vcenters: [{ id: 'vc1', name: 'SEOUL' }, { id: 'vc2', name: 'TOKYO' }, { id: 'vc3', name: 'PARIS' }], vms, hosts: [], datastores: [], networks: [], alarms: [] };
}

test('대역 목록의 bad · policies 는 시트의 중복 행 수 · 적용 정책 수와 같다(무작위 30 × vCenter 4 × 범위 3)', () => {
  // 스캔이 먼저 잡은 주소(시트가 'scanned' 로 정하는 경우)를 섞는다 — 같은 주소에 VM 이 있어도 첫 행 규칙에 따라 중복이 아닐 수 있다.
  ss.mergeScanResults([{ ip: '10.30.0.3', openPorts: [22] }, { ip: '10.30.1.7', openPorts: [80] }, { ip: '10.30.2.50', openPorts: [443] }], Date.now(), 'edge-a');
  const pols = [
    rp.setPolicy({ spec: '10.30.0.0/28', status: 'reserved', label: '전역' }, { username: 't' }),
    rp.setPolicy({ spec: '10.30.1.200-10.30.1.254', status: 'dhcp', claimedVcenterId: 'vc1' }, { username: 't' }),
    rp.setPolicy({ spec: '10.30.2.0/23', status: 'ignored', claimedVcenterId: 'vc2' }, { username: 't' }),
    rp.setPolicy({ spec: '10.30.3.10', status: 'reserved', claimedVcenterId: 'vc3' }, { username: 't' }),
  ];
  for (const p of pols) assert.equal(p.ok, true, JSON.stringify(p));
  const scopes = [null, new Set(['vc1']), new Set(['vc2', 'vc3'])];
  let compared = 0; let sawBad = 0; let sawPol = 0; let sawZeroPol = 0;
  for (let s = 1; s <= 30; s++) {
    const snap = crowdedSnap(s);
    for (const vc of ['', 'vc1', 'vc2', 'vc3']) {
      for (const allowed of scopes) {
        const list = led.listSubnets(snap, vc, allowed);
        const sheets = led.buildSubnetSheets(snap, { vcenterId: vc, allowed });
        assert.deepEqual(list.map((x) => x.base), sheets.map((x) => x.base), '대역 순서 · 목록이 시트와 같다');
        for (const sh of sheets) {
          const it = list.find((x) => x.base === sh.base);
          const dup = sh.rows.filter((r) => r.status === 'duplicate').length;
          assert.equal(it.bad, dup, `seed ${s} vc=${vc} scope=${allowed ? [...allowed] : 'all'} ${sh.base} 문제 수`);
          assert.equal(it.policies, sh.policies.length, `seed ${s} vc=${vc} ${sh.base} 정책 수`);
          if (dup) sawBad++;
          if (sh.policies.length) sawPol++; else sawZeroPol++;
          compared++;
        }
      }
    }
  }
  assert.ok(compared > 300, `대조 수 ${compared}`);
  assert.ok(sawBad > 50, `중복이 있는 대역이 너무 적다(${sawBad}) — 대조가 공허하다`);
  assert.ok(sawPol > 50 && sawZeroPol > 50, `정책 있는/없는 대역 표본(${sawPol}/${sawZeroPol})`);
});

test('vcNames · vcCount — 그 대역에 주소를 둔 vCenter 이름(범위 밖 vCenter 이름은 싣지 않는다 · 셋까지)', () => {
  const snap = crowdedSnap(99);
  const all = led.listSubnets(snap, '', null);
  assert.ok(all.some((x) => x.vcCount === 3 && x.vcNames.length === 3), '세 vCenter 가 함께 쓰는 대역');
  for (const x of all) assert.deepEqual(x.vcNames, [...x.vcNames].sort((a, b) => a.localeCompare(b)), '이름 순');
  const only1 = led.listSubnets(snap, '', new Set(['vc1']));
  for (const x of only1) {
    assert.ok(x.vcNames.every((n) => n === 'SEOUL'), `범위 계정에 다른 vCenter 이름이 샌다: ${x.vcNames}`);
    assert.ok(x.vcCount <= 1);
  }
  // 기억한 목록을 고쳐도 다음 응답이 바뀌지 않는다(배열 칸까지 새로 복사) — 처음 만든 응답(기억에 넣은 그 판)과 기억에서 꺼낸 응답 둘 다
  for (const fresh of [true, false]) {
    const sn = fresh ? crowdedSnap(1000 + gen) : snap;
    const a = led.listSubnets(sn, '', null);
    a[0].vcNames.push('오염'); a[0].bad = -1;
    const b = led.listSubnets(sn, '', null);
    assert.ok(!b[0].vcNames.includes('오염') && b[0].bad !== -1, `기억이 호출부 수정에 오염됐다(fresh=${fresh})`);
  }
});

test('vCenter 귀속이 없는 행(스캔으로만 확인한 주소)은 vCenter 이름에 끼지 않는다', () => {
  ss.mergeScanResults([{ ip: '10.31.0.9', openPorts: [22] }, { ip: '10.31.0.10', openPorts: [80] }], Date.now(), 'edge-b');
  const snap = crowdedSnap(7);
  snap.vms.push({ id: 'vm-x', name: 'vmx', vcenterId: 'vc2', ipAddresses: ['10.31.0.20'], ipAddress: '10.31.0.20', powerState: 'POWERED_ON' });
  const it = led.listSubnets(snap, '', null).find((x) => x.base === '10.31.0');
  assert.ok(it, '스캔 대역이 목록에 있다');
  assert.deepEqual(it.vcNames, ['TOKYO']);
  assert.equal(it.vcCount, 1);
  // 스캔 행만 있는 대역 — 이름 없음(빈 이름 · 'undefined' 를 싣지 않는다)
  ss.mergeScanResults([{ ip: '10.32.0.9', openPorts: [22] }], Date.now(), 'edge-b');
  const only = led.listSubnets(crowdedSnap(8), '', null).find((x) => x.base === '10.32.0');
  assert.ok(only);
  assert.deepEqual(only.vcNames, []);
  assert.equal(only.vcCount, 0);
});

// 정직 기록(변이 검증): '중복' 판정의 첫 행 조건(해제 · 스캔이면 중복 아님)을 지워도 이 시험은 통과한다 — 원장에서 스캔 행은 다른 행과 같은 주소를 갖지 않는다
//   (스캔 주소에 VM 이 있으면 VM 행 하나로 합쳐 discovery 'both', 수동 등록도 스캔 행 옆에 따로 생기지 않는다 — 2026-12-20 실험). 시트와 같은 모양을 지키려고 조건은 남긴다(동등 변이).


test('반증 2 — 목록의 점유(occOf)와 대역 머리 · 맵의 점유(사용 중 + 예약 + DHCP)는 같은 수(수동 예약 · 정책 · .255 · 중복 · 범위)', () => {
  // 수동 예약(override 만 있는 주소 → manual 행)과 .255 를 섞는다 — 예전에는 머리가 .255 를 빈 주소로, 수동 예약을 '수동 등록' 으로 셌다.
  assert.equal(ov.setOverride('10.30.0.200', { status: 'reserved', owner: '예약' }, { username: 't' }).ok, true);
  assert.equal(ov.setOverride('10.30.1.201', { status: 'dhcp', claimedVcenterId: 'vc1' }, { username: 't' }).ok, true);
  assert.equal(ov.setOverride('10.30.2.255', { status: 'reserved', claimedVcenterId: 'vc2' }, { username: 't' }).ok, true);
  // 겹치는 정책 — 더 좁은 숨김(시트는 숨김을 빼고 다음 정책으로 칠한다) · 더 좁은 DHCP(좁은 것이 이긴다)
  const extra = [
    rp.setPolicy({ spec: '10.30.0.0/30', status: 'ignored' }, { username: 't' }),
    rp.setPolicy({ spec: '10.30.0.8/29', status: 'dhcp' }, { username: 't' }),
  ];
  for (const p of extra) assert.equal(p.ok, true, JSON.stringify(p));
  // 해제(이력) 행 — 스캔이 본 뒤 완료 보고가 있는 스캔에서 응답하지 않은 주소(VM 이 쓰지 않는 .60 · .61)
  const old = Date.now() - 3_600_000;
  ss.mergeScanResults([{ ip: '10.30.1.60', openPorts: [22] }, { ip: '10.30.1.61', openPorts: [22] }], old, 'edge-r');
  ss.recordAgentReport('edge-r', { scanned: 2, alive: 0 });
  ss.sweepReleases(60_000, { now: Date.now(), agent: 'edge-r' });
  assert.equal(ss.ipHistoryEntry('10.30.1.60')?.status, 'down', '해제 표본이 만들어졌다');
  let compared = 0; let sawRel = 0; let sawIgnoredOverlap = 0;
  for (let s = 40; s < 55; s++) {
    const snap = crowdedSnap(s);
    for (const vc of ['', 'vc1', 'vc2']) {
      for (const allowed of [null, new Set(['vc1']), new Set(['vc2', 'vc3'])]) {
        const list = led.listSubnets(snap, vc, allowed);
        for (const sh of led.buildSubnetSheets(snap, { vcenterId: vc, allowed })) {
          const it = list.find((x) => x.base === sh.base);
          const c = web.mapCounts(sh.rows);
          assert.equal(web.occOf(it), Math.min(254, c.used + c.rsv + c.dhcp), `seed ${s} vc=${vc} ${sh.base} 목록 ${web.occOf(it)} ≠ 머리 ${c.used}+${c.rsv}+${c.dhcp} item=${JSON.stringify(it)} counts=${JSON.stringify(c)}`);
          assert.equal(web.freeLasts(sh.rows).includes(255), false, '.255 는 빈 주소가 아니다');
          assert.equal(it.rel, sh.rows.filter((r) => r.status === 'released').length, '해제(이력) 수');
          // 칸별 — 정책이 칠한 빈 칸(.1~.254)의 예약 · DHCP 가 목록의 rsv · dhcp 와 각각 같다(합만 같고 서로 바뀐 것을 잡는다)
          const pol = sh.rows.filter((r) => r.status === 'empty' && r.appliedBy === 'range-policy' && r.last >= 1 && r.last <= 254);
          assert.equal(it.dhcp, pol.filter((r) => r.mgmtStatus === 'dhcp').length, `seed ${s} ${sh.base} DHCP 칸 수`);
          assert.equal(it.rsv, pol.filter((r) => r.mgmtStatus === 'reserved' || r.mgmtStatus === 'deprecated').length, `seed ${s} ${sh.base} 예약 칸 수`);
          if (it.rel > 0) sawRel++;
          if (sh.base === '10.30.0' && c.dhcp > 0) sawIgnoredOverlap++;
          compared++;
        }
      }
    }
  }
  assert.ok(compared > 100, `대조 ${compared}`);
  assert.ok(sawRel > 10, `해제 이력이 든 대역 표본(${sawRel})`);
  assert.ok(sawIgnoredOverlap > 10, `겹치는 정책이 든 대역 표본(${sawIgnoredOverlap})`);
  for (const ip of ['10.30.0.200', '10.30.1.201', '10.30.2.255']) ov.clearOverride(ip);
  for (const p of extra) rp.deletePolicy(p.policy.id);
});

test('같은 이름의 vCenter 둘은 이름 한 번', () => {
  const snap = crowdedSnap(77);
  snap.vcenters = [{ id: 'vc1', name: 'SAME' }, { id: 'vc2', name: 'SAME' }, { id: 'vc3', name: 'PARIS' }];
  for (const x of led.listSubnets(snap, '', null)) {
    assert.equal(new Set(x.vcNames).size, x.vcNames.length, `이름 중복 ${x.vcNames}`);
    assert.equal(x.vcCount, new Set(x.vcNames).size);
  }
});

// v3.71 — 실제 설치 OS 4단계: Summary 실제 OS 합계 집계(inventory/osActual.js) · 분류 집계의 자원 합(osProbe.buildClassify alloc) · API(/summary/os-actual) 범위.
import './_isolateConfig.js';   // 첫 import — 라우트 모듈이 설정을 읽는다
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeGos } from '../src/inventory/guestDetail.js';
import { buildOsActual } from '../src/inventory/osActual.js';
import { buildClassify } from '../src/inventory/osProbe.js';
import { identifyOs } from '../src/inventory/osIdentity.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src');
const H = 3_600_000;
const T0 = Math.floor(Date.now() / H) * H - 48 * H;
const L = (distroName, distroVersion, prettyName) => ({ familyName: 'Linux', distroName, distroVersion, prettyName, architecture: 'X86', bitness: '64' });
const R94 = L('Rocky Linux', '9.4', 'Rocky Linux 9.4 (Blue Onyx)');
const R95 = L('Rocky Linux', '9.5', 'Rocky Linux 9.5 (Blue Onyx)');
const gos = (at, d, more = {}) => normalizeGos({ at, asked: true, parse: 'ok', detailed: d, ...more });
let seq = 0;
const vm = (vc, over = {}) => ({ id: `${vc}:vm-${++seq}`, vcenterId: vc, name: `v${seq}`, instanceUuid: `u${seq}`, powerState: 'POWERED_ON', template: false,
  guestOS: 'Rocky Linux (64-bit)', cpuCount: 2, memMB: 4096, storageGB: 50, toolsVersion: 12352, toolsRunningStatus: 'guestToolsRunning', ...over });
const VCS = [{ id: 'vc-a' }, { id: 'vc-b' }];

test('A1 원문 선택 — 확실한 살아 있는 보고 · 저장소 기준점 · 확실하지 않은 살아 있는 보고 · 저장소 원문 · 없음(사유) 순 · 출처를 센다', () => {
  const rows = new Map();
  const a = vm('vc-a', { gos: gos(T0, R95) });                                       // 확실 — 살아 있는 보고
  const b = vm('vc-a', { gos: gos(T0, { familyName: 'Linux' }) });                   // 확실하지 않음 — 저장소 기준점(9.4)이 있으면 그것
  rows.set(b.id, { conf_detail: JSON.stringify(R94), conf_at: T0 - H, observed_at: T0 });
  const c = vm('vc-a', { gos: gos(T0, { familyName: 'Linux' }) });                   // 확실하지 않음 · 기준점 없음 — 살아 있는 보고 그대로(uncertain)
  const d = vm('vc-a', {});                                                          // 보고 없음(미수집) · 저장소 원문만
  rows.set(d.id, { conf_detail: null, distro_name: 'Rocky Linux', distro_ver: '9.4', pretty: 'Rocky Linux 9.4 (Blue Onyx)', family_name: 'Linux', observed_at: T0 - 2 * H });
  const e = vm('vc-a', {});                                                          // 아무것도 없음 — 확인 안 됨(사유)
  const r = buildOsActual([a, b, c, d, e], VCS, { now: T0 + H, latestOf: (v) => rows.get(v.id) || null });
  assert.equal(r.vms, 5);
  assert.equal(r.source.live, 2, JSON.stringify(r.source));   // a · c
  assert.equal(r.source.stored, 2);                            // b · d
  assert.equal(r.source.uncertain, 2);                         // c · d
  assert.equal(r.unconfirmed.vms, 1);
  assert.equal(Object.values(r.source.reasons).reduce((x, y) => x + y, 0), 1);
  const rocky = r.classify.kinds.find((k) => k.kind === 'rocky');
  assert.deepEqual(rocky.versions.map((v) => [v.version, v.count]).sort(), [['9.4', 2], ['9.5', 1]], '기준점(9.4)을 쓰지 않고 확실하지 않은 원문을 판정했거나 저장소 원문을 놓쳤다');
});

test('A2 필터 — 전원 · VM/템플릿 · 성격(어플라이언스 = 제품 정보 · 시스템 = managedBy) · 모르는 값은 기본', () => {
  const vms = [
    vm('vc-a', { gos: gos(T0, R94) }),
    vm('vc-a', { gos: gos(T0, R94), powerState: 'POWERED_OFF' }),
    vm('vc-a', { gos: gos(T0, R94), template: true, powerState: 'POWERED_OFF' }),
    vm('vc-a', { gos: gos(T0, R94, { vapp: { name: 'Appliance X', vendor: 'V' } }) }),
    vm('vc-a', { gos: gos(T0, R94), cfg: { managedBy: { extensionKey: 'com.vmware.vcls', type: 'vCLS' } } }),
  ];
  const n = (o) => buildOsActual(vms, VCS, { now: T0, ...o }).vms;
  assert.equal(n({}), 5);
  assert.equal(n({ power: 'on' }), 3);
  assert.equal(n({ power: 'off' }), 2);
  assert.equal(n({ kind: 'vm' }), 4);
  assert.equal(n({ kind: 'template' }), 1);
  assert.equal(n({ nature: 'general' }), 3);
  assert.equal(n({ nature: 'special' }), 2);
  assert.deepEqual(buildOsActual(vms, VCS, { power: 'x', kind: 'y', nature: 'z' }).filters, { power: 'all', kind: 'all', nature: 'all' });
});

test('A3 데모로 채운 vCenter 는 빼고 수를 밝힌다 · REST 로 받은 vCenter 는 보고를 읽지 않아 사유 restFallback(저장소 기준점이 있으면 그것)', () => {
  const m = vm('vc-m', { gos: gos(T0, R94) });
  const r1 = vm('vc-r', { gos: gos(T0, R94) });
  const r2 = vm('vc-r', {});
  const rows = new Map([[r2.id, { conf_detail: JSON.stringify(R95), conf_at: T0 }]]);
  const r = buildOsActual([m, r1, r2], [{ id: 'vc-m', mock: true }, { id: 'vc-r', collectSource: 'rest' }], { now: T0, latestOf: (v) => rows.get(v.id) || null });
  assert.equal(r.mockSkipped, 1);
  assert.equal(r.vms, 2);
  assert.equal(r.source.reasons.restFallback, 1, 'REST vCenter 의 살아 있는 보고 칸을 믿었다');
  assert.equal(r.source.stored, 1);
});

test('A4 자원 합 — 못 읽은 값은 0 으로 더하지 않고 따로 센다 · 종류 · 버전 · 확인 안 됨 · 전체의 합이 맞는다', () => {
  const vms = [
    vm('vc-a', { gos: gos(T0, R94), cpuCount: 4, memMB: 8192, storageGB: 100 }),
    vm('vc-a', { gos: gos(T0, R94), cpuCount: null, memMB: 2048, storageGB: null }),
    vm('vc-a', { gos: gos(T0, R95), cpuCount: 2, memMB: null, storageGB: 40 }),
    vm('vc-b', { cpuCount: 8, memMB: 16384, storageGB: 200 }),   // 확인 안 됨
  ];
  const r = buildOsActual(vms, VCS, { now: T0 });
  assert.deepEqual([r.alloc.vcpu, r.alloc.vcpuUnknown, r.alloc.ramUnknown, r.alloc.diskGB, r.alloc.diskUnknown], [14, 1, 1, 340, 1]);
  const rocky = r.classify.kinds.find((k) => k.kind === 'rocky');
  assert.deepEqual([rocky.alloc.vcpu, rocky.alloc.vcpuUnknown, rocky.alloc.ramGB], [6, 1, 10]);
  const v94 = rocky.versions.find((v) => v.version === '9.4');
  assert.deepEqual([v94.alloc.vcpu, v94.alloc.diskGB, v94.alloc.diskUnknown], [4, 100, 1]);
  assert.deepEqual([r.unconfirmed.alloc.vcpu, r.unconfirmed.alloc.ramGB], [8, 16]);
  // 그 칸을 하나도 못 읽었으면 null(0 이 아니다)
  const only = buildOsActual([vm('vc-a', { gos: gos(T0, R94), cpuCount: null })], VCS, { now: T0 });
  assert.equal(only.alloc.vcpu, null);
  // 합의 일관성 — 전체 = 분류된 종류 + 분류 못 한 이름 + 확인 안 됨
  const kindsN = r.classify.kinds.reduce((a, k) => a + k.count, 0) + r.classify.unclassified.reduce((a, u) => a + u.count, 0);
  assert.equal(kindsN + r.unconfirmed.vms, r.vms);
});

test('A5 분류 집계 — 자원이 없는 입력(점검 카드)은 출력 모양이 그대로 · 있으면 합이 입력과 같다', () => {
  const id = identifyOs(R94);
  const plain = buildClassify([{ id, on: true }], T0);
  assert.equal(plain.kinds[0].alloc, undefined, '점검 카드 JSON 모양이 바뀌었다');
  assert.equal(plain.summary.alloc, undefined);
  const withA = buildClassify([{ id, on: true, alloc: { vcpu: 2, memMB: 1024, diskGB: 10 } }, { id, on: true, alloc: { vcpu: 3, memMB: null, diskGB: 5 } }], T0);
  assert.deepEqual([withA.summary.alloc.vcpu, withA.summary.alloc.ramGB, withA.summary.alloc.ramUnknown, withA.summary.alloc.diskGB], [5, 1, 1, 15]);
});

test('A6 지원 상태 요약 — 일반 VM 기준 수 · 어플라이언스는 따로 · 상위 목록은 종류 + 버전', () => {
  const vms = [vm('vc-a', { gos: gos(T0, L('CentOS Linux', '7', 'CentOS Linux 7 (Core)')) }), vm('vc-a', { gos: gos(T0, L('CentOS Linux', '7', 'CentOS Linux 7 (Core)'), { vapp: { name: 'X', vendor: 'Y' } }) })];
  const r = buildOsActual(vms, VCS, { now: T0 });
  assert.equal(r.support.ended, 1, '어플라이언스를 지원 종료 수에 넣었다');
  assert.equal(r.support.appliance, 1);
  assert.deepEqual(r.support.top.ended, [{ name: 'CentOS 7', count: 1 }]);
});

test('A7 성능 — 데모 스냅샷 6천 VM 을 수십 ms 안에(판정 기억)', async () => {
  const { generateSnapshot } = await import('../src/mock/generator.js');
  const snap = generateSnapshot();
  const t0 = performance.now();
  const r = buildOsActual(snap.vms, snap.vcenters, { now: Date.now() });
  const ms = performance.now() - t0;
  assert.equal(r.vms, snap.vms.length);
  assert.ok(ms < 1000, `${Math.round(ms)}ms`);
});

test('A8 API — /summary/os-actual 은 사용자 범위를 요청 필터보다 먼저(applyFilters) · 응답 캐시에 범위 서명(extraKey scopeKey) · 저장소 조회는 osRowKeyOf 규칙(osLatestOf)', () => {
  const src = fs.readFileSync(path.join(SRC, 'routes/api/inventory.js'), 'utf8');
  const i = src.indexOf("api.get('/summary/os-actual'");
  assert.ok(i > 0);
  const body = src.slice(i, src.indexOf('}));', i) + 4);
  assert.match(body, /applyFilters\([\s\S]*?, req\.user\);/, '범위를 거르지 않는다');
  assert.match(body, /extraKey: scopeKey\(req\.user, store\.get\(\)\)/, '응답 캐시가 범위 계정끼리 섞인다');
  assert.match(body, /const latestOf = osLatestBatch\(\);[\s\S]*latestOf,/, '저장소 조회가 osRowKeyOf 규칙의 일괄 읽기(osLatestBatch)가 아니다');
  assert.match(body, /return latestOf && !out\.storeReadErrors \? out : \{ \.\.\.out, storeUnavailable: true, __noStore: true \}/, '저장소를 못 여는 동안을 응답에 밝히지 않는다(반증 3회차)');
  assert.match(body, /memo: pickMemoFor\(snap\)/, '같은 스냅샷의 원문 고르기를 요청마다 다시 한다(5축 M6)');
  assert.match(body, /fleetVms, fleetVcenters/, '함대 최신 마이너를 범위 전체로 보지 않는다(반증 B)');
});

/* ─────────────────────────── VM 목록(시안 ② VmList) ─────────────────────────── */
import { buildOsActualVms } from '../src/inventory/osActual.js';

test('B1 VM 목록 — 칩 수가 합계 카드와 같다(같은 판정 · 같은 함대 최신 마이너) · 칩 · 종류 · 성격 · vCenter · 이름 거르기 · 칩 수는 칩 · 종류 거르기 전', async () => {
  const { generateSnapshot } = await import('../src/mock/generator.js');
  const snap = generateSnapshot();
  const now = Date.now();
  const sum = buildOsActual(snap.vms, snap.vcenters, { now });
  const list = buildOsActualVms(snap.vms, snap.vcenters, { now });
  assert.deepEqual([list.counts.ended, list.counts.standardEnded, list.counts.notLatestMinor, list.counts.unconfirmed],
    [sum.support.ended, sum.support.standardEnded, sum.support.notLatestMinor, sum.unconfirmed.vms], '목록 칩 수가 Summary 카드 수와 다르다(판정이 두 벌)');
  // v3.73: 분류 못 한 이름 · 상한 생략분의 '설정값과 다름' 도 합에(목록 칩은 VM 마다 센다)
  const diffSum = sum.classify.kinds.reduce((a, k) => a + (k.configDiff || 0), 0) + sum.classify.unclassified.reduce((a, u) => a + (u.configDiff || 0), 0) + (sum.classify.omitted?.configDiff || 0);
  assert.equal(list.counts.configDiff, diffSum);
  const ended = buildOsActualVms(snap.vms, snap.vcenters, { now, chip: 'ended' });
  assert.equal(ended.total, list.counts.ended);
  assert.ok(ended.items.every((r) => r.status === 'ended'));
  assert.deepEqual(ended.counts, list.counts, '칩을 눌렀더니 다른 칩 수가 바뀌었다');
  const un = buildOsActualVms(snap.vms, snap.vcenters, { now, chip: 'unconfirmed' });
  assert.ok(un.items.every((r) => r.os == null && r.status == null && typeof r.reason === 'string'));
  const k = list.kinds[0];
  const byKind = buildOsActualVms(snap.vms, snap.vcenters, { now, kind: k.kind });
  assert.equal(byKind.total, k.count);
  const vc = snap.vcenters[0].id;
  const byVc = buildOsActualVms(snap.vms, snap.vcenters, { now, vcenterId: vc });
  assert.ok(byVc.items.every((r) => r.vcenterId === vc));
  assert.equal(byVc.counts.all, snap.vms.filter((v) => v.vcenterId === vc).length);
  const nm = snap.vms[5].name;
  assert.ok(buildOsActualVms(snap.vms, snap.vcenters, { now, q: nm.toUpperCase() }).items.some((r) => r.name === nm), '이름 거르기가 대소문자를 가린다');
  const lim = buildOsActualVms(snap.vms, snap.vcenters, { now, limit: 10 });
  assert.equal(lim.items.length, 10); assert.equal(lim.omitted, lim.total - 10);
});

test('B2 VM 목록 행 — 어플라이언스는 제조사 관리 · 확인 안 됨은 판정 안 함 + 사유 · 설정값과 다름 · 저장된 마지막 확인값은 출처 stored', () => {
  const rows = new Map();
  const a = vm('vc-a', { gos: gos(T0, R94, { vapp: { name: 'Prod', vendor: 'Ven', version: '1.0' } }) });
  const b = vm('vc-a', {});
  const c = vm('vc-a', { gos: gos(T0, R94), guestOS: 'CentOS 7 (64-bit)' });
  const d = vm('vc-a', {});
  rows.set(d.id, { conf_detail: JSON.stringify(R95), conf_at: T0 - H });
  const r = buildOsActualVms([a, b, c, d], VCS, { now: T0, latestOf: (v) => rows.get(v.id) || null, vcNames: new Map([['vc-a', '법인 A']]) });
  const by = Object.fromEntries(r.items.map((x) => [x.id, x]));
  assert.equal(by[a.id].status, 'vendor'); assert.equal(by[a.id].nature, 'appliance'); assert.equal(by[a.id].product.vendor, 'Ven');
  assert.equal(by[b.id].status, null); assert.equal(by[b.id].os, null); assert.ok(by[b.id].reason);
  assert.equal(by[c.id].configDiffers, true);
  assert.equal(by[d.id].source, 'stored'); assert.equal(by[d.id].observedAt, T0 - H); assert.equal(by[d.id].version, '9.5');
  assert.equal(by[c.id].vcenterName, '법인 A');
});

test('B3 API — /tools/guest-os/actual-vms 는 tools 권한 · 범위 교집합을 요청 필터보다 먼저 · 범위 밖 vcenterId 는 빈 목록 · 응답 캐시에 범위 서명', () => {
  const src = fs.readFileSync(path.join(SRC, 'routes/api/toolsInfo.js'), 'utf8');
  const i = src.indexOf("api.get('/tools/guest-os/actual-vms'");
  assert.ok(i > 0);
  const body = src.slice(i, src.indexOf('}));', i) + 4);
  assert.match(body, /requirePerm\('tools'\)/);
  const scopeAt = body.indexOf('scopedVcenterIds(req.user, snap)');
  const buildAt = body.indexOf('buildOsActualVms(');
  assert.ok(scopeAt > 0 && scopeAt < buildAt, '범위를 먼저 거르지 않는다');
  // 첫 수집 전에는 범위가 아직 비어 있을 수 있어(지역 범위 계정) 이 갈래로 보내지 않는다 — 그때는 어느 id 를 골라도 같은 '첫 수집 전' 답이다(동작은 vmNatureDbg4 U3)
  assert.match(body, /if \(vcenterId && allowed && !allowed\.has\(vcenterId\) && !initial\) return \{/, '범위 밖 vCenter 를 요청하면 빈 목록이어야 한다(존재 은닉)');
  assert.match(body, /extraKey: `\$\{scopeKey\(req\.user, store\.get\(\)\)\}\|/, 'v3.80: 범위 서명이 열쇠 맨 앞(관리자 판본 · 쓰기 범위가 뒤에)');
});

test('C1 설정값 종류 이름 하나 — osFamily 는 판정 코어(configFamilyName)를 쓴다 · Rocky · Alma · Photon 은 Other 가 아니다 · CentOS Stream 은 CentOS 와 다르다 · 못 읽음은 미상', async () => {
  const { configFamilyName } = await import('../src/inventory/osIdentity.js');
  const { osFamily } = await import('../src/routes/api/shared.js');
  const cases = [
    ['Rocky Linux (64-bit)', 'Rocky Linux'], ['AlmaLinux (64-bit)', 'AlmaLinux'], ['VMware Photon OS (64-bit)', 'VMware Photon OS'],
    ['CentOS Stream 9 (64-bit)', 'CentOS Stream'], ['CentOS 7 (64-bit)', 'CentOS'], ['Microsoft Windows Server 2022 (64-bit)', 'Windows Server'],
    ['Other 4.x or later Linux (64-bit)', '기타 Linux'], ['unknown', '미상'], ['', '미상'],
  ];
  for (const [g, want] of cases) {
    assert.equal(configFamilyName(g), want, g);
    assert.equal(osFamily(g), want, `osFamily 가 판정 코어와 다르다: ${g}`);
  }
  const src = fs.readFileSync(path.join(SRC, 'routes/api/shared.js'), 'utf8');
  assert.doesNotMatch(src, /s\.includes\('rhel'\)|return 'Other';/, '옛 문자열 포함 분류기가 남았다(두 벌)');
});

/* ─────────────────────────── v3.71 반증 · 5축 반영(4단계) ─────────────────────────── */
import { tableLatestMinor } from '../src/inventory/osLifecycle.js';
import { buildClassify as buildClassify2 } from '../src/inventory/osProbe.js';
import { pickVmOs, pickMemoFor } from '../src/inventory/osActual.js';
import { restCollected } from '../src/inventory/vcSource.js';
import { configKindName, configKindOf } from '../src/inventory/osIdentity.js';

test('R1 함대 최신 마이너는 범위 전체로 — 고른 법인 · 성격 · 전원 필터가 판정을 바꾸지 않고 Summary 카드 = VM 목록 칩(반증 B · 5축 M2)', () => {
  const TL = tableLatestMinor('rocky', 9, undefined, T0).latest;
  const RL = (m) => L('Rocky Linux', `9.${m}`, `Rocky Linux 9.${m} (Blue Onyx)`);
  const ahead = [1, 2, 3].map(() => vm('vc-a', { gos: gos(T0, RL(TL + 1)) }));
  const behind = [1, 2, 3, 4].map((i) => vm('vc-b', { gos: gos(T0, RL(TL)), ...(i === 4 ? { powerState: 'POWERED_OFF' } : {}) }));
  const all = [...ahead, ...behind];
  const now = T0 + H;
  // S2 — vc-b 만 고른 Summary(요청 필터) · 함대는 범위 전체
  const sumB = buildOsActual(behind, [VCS[1]], { now, fleetVms: all, fleetVcenters: VCS });
  const listB = buildOsActualVms(all, VCS, { now, vcenterId: 'vc-b' });
  assert.equal(sumB.support.notLatestMinor, 4, '법인을 고르자 함대 최신 마이너가 사라졌다');
  assert.equal(listB.counts.notLatestMinor, sumB.support.notLatestMinor, 'Summary 카드와 목록 칩이 다르다');
  // S4 — 전원 '꺼짐' 만 · 같은 VM 의 판정이 바뀌지 않는다
  const off = buildOsActual(all, VCS, { now, power: 'off', fleetVms: all, fleetVcenters: VCS });
  assert.equal(off.support.notLatestMinor, 1);
  // 주지 않으면(예전 호출) 전원 · 종류 · 성격 필터 전의 vms 전체가 함대
  assert.equal(buildOsActual(all, VCS, { now, power: 'off' }).support.notLatestMinor, 1);
  // S3 — 시스템 VM(managedBy) 이 앞선 마이너여도 성격 '일반' 필터가 판정을 바꾸지 않는다(시스템 VM 은 함대에 들어간다 — 어플라이언스 · 템플릿만 뺀다)
  const sys = [1, 2].map(() => vm('vc-a', { gos: gos(T0, RL(TL + 1)), cfg: { managedBy: { extensionKey: 'com.vmware.x' } } }));
  const all2 = [...sys, ...behind];
  const gen = buildOsActual(all2, VCS, { now, nature: 'general', fleetVms: all2, fleetVcenters: VCS });
  const genList = buildOsActualVms(all2, VCS, { now, nature: 'general' });
  assert.equal(gen.support.notLatestMinor, genList.counts.notLatestMinor);
  assert.equal(gen.support.notLatestMinor, 4);
});

test('R2 상한으로 잘린 종류 · 이름의 합(omitted) — 표의 행 합 = 합계 · 상태 · 설정값과 다름 합(반증 A)', () => {
  const entries = [];
  for (let i = 0; i < 60; i += 1) entries.push({ id: identifyOs(L(`Zeta${i} Linux`, '1', `Zeta${i} Linux 1`)), on: true, alloc: { vcpu: 2, memMB: 1024, diskGB: 10 } });
  for (let i = 0; i < 5; i += 1) entries.push({ id: identifyOs(R94), on: true, diff: true, alloc: { vcpu: 4, memMB: 2048, diskGB: 20 } });
  const c = buildClassify2(entries, T0);
  const shownUn = c.unclassified.reduce((a, u) => a + u.count, 0);
  const shownKinds = c.kinds.reduce((a, k) => a + k.count, 0);
  assert.equal(c.unclassifiedOmitted, 10);
  assert.ok(c.omitted, '상한 생략분 합이 없다');
  assert.equal(shownUn + shownKinds + c.omitted.count, entries.length, '행 합이 합계와 다르다');
  assert.equal(c.omitted.names, 10);
  assert.equal(c.omitted.alloc.vcpu, 20);
  assert.equal(buildClassify2(entries.slice(55), T0).omitted, undefined, '상한 안이면 싣지 않는다');
  assert.equal(c.unclassifiedNames, 60, '분류 못 한 이름의 가짓수(버전과 무관)');
});

test('R3 미래 시각 보고는 나이를 모른다(점검 카드 29회차 규칙과 같다 · 반증 B S6) · 최근 보고 형식 불완전 표지(살아 있는 보고 · 저장소 원문 — 반증 C · 5축 M3)', () => {
  const fut = vm('vc-a', { gos: gos(T0 + 5 * H, R95) });
  const r = buildOsActual([fut], VCS, { now: T0 });
  assert.equal(r.classify.summary.ageUnknown, 1);
  assert.equal(r.classify.summary.old, 0);
  // 살아 있는 보고가 있지만 확실하지 않음 + 기준점 → stored · liveUnsure · newerUnsure · 출처 수 storedLiveUnsure
  const a = vm('vc-a', { gos: gos(T0, { familyName: 'Linux' }) });
  const conf = { conf_detail: JSON.stringify(R94), conf_at: T0 - 2 * H, observed_at: T0 };
  const pa = pickVmOs(a, {}, { latestOf: () => conf });
  assert.deepEqual([pa.src, pa.liveUnsure, pa.newerUnsure, pa.uncertain], ['stored', true, true, false]);
  assert.equal(buildOsActual([a], VCS, { now: T0, latestOf: () => conf }).source.storedLiveUnsure, 1);
  // 살아 있는 보고 없음 · 저장소의 더 새로운 원문이 확실하지 않음 → newerUnsure(지금 보고 없음은 그대로)
  const b = vm('vc-a', {});
  const rowB = { conf_detail: JSON.stringify(R94), conf_at: T0 - 5 * H, family_name: 'Linux', distro_name: null, distro_ver: null, pretty: null, observed_at: T0 - H };
  const pb = pickVmOs(b, {}, { latestOf: () => rowB });
  assert.deepEqual([pb.src, pb.liveUnsure, pb.newerUnsure], ['stored', false, true]);
  // 저장소 원문이 기준점과 같은 확실한 관측이면 표지 없음
  const rowC = { ...rowB, distro_name: 'Rocky Linux', distro_ver: '9.4', pretty: 'Rocky Linux 9.4 (Blue Onyx)' };
  assert.equal(pickVmOs(b, {}, { latestOf: () => rowC }).newerUnsure, false);
  const item = buildOsActualVms([a], VCS, { now: T0, latestOf: () => conf }).items[0];
  assert.equal(item.newerUnsure, true);
  assert.equal(item.liveUnsure, true);
  assert.equal(item.reported, undefined, '쓰지 않는 칸을 실었다(5축 M5)');
});

test('R4 확인 안 됨의 설정값 이름은 서버 한 벌(configKindName) · REST 판정 한 벌 · 스냅샷별 원문 고르기 기억 · 계열 이름 기억(반증 F · 5축 L1 · L13 · M6)', async () => {
  const w = vm('vc-a', { guestOS: 'Microsoft Windows 2000 Server' });
  const r = buildOsActual([w], VCS, { now: T0 });
  const cfg = r.unconfirmed.config[0];
  assert.equal(cfg.name, configKindName(configKindOf('Microsoft Windows 2000 Server')));
  assert.notEqual(cfg.name, null);
  assert.equal(configKindName(null), '미상');
  assert.equal(restCollected({ collectSource: 'rest' }), true);
  assert.equal(restCollected({ collectMethod: 'rest' }), true);
  assert.equal(restCollected({ collectSource: 'site' }), false);
  assert.equal(restCollected(null), false);
  // 같은 스냅샷이면 한 번만 고른다(합계 → 목록)
  const snap = { vms: [vm('vc-a', {})], vcenters: VCS };
  const memo = pickMemoFor(snap);
  let calls = 0;
  const latestOf = () => { calls += 1; return null; };
  buildOsActual(snap.vms, VCS, { now: T0, latestOf, memo });
  buildOsActualVms(snap.vms, VCS, { now: T0, latestOf, memo });
  assert.equal(calls, 1, '같은 스냅샷에서 원문을 두 번 골랐다');
  // 저장소를 못 읽는 중(latestOf 없음)의 결과는 기억에 넣지 않는다(5축 2회차 N5)
  const snap2 = { vms: [vm('vc-a', {})], vcenters: VCS };
  const memo2 = pickMemoFor(snap2);
  buildOsActual(snap2.vms, VCS, { now: T0, latestOf: null, memo: memo2 });
  buildOsActualVms(snap2.vms, VCS, { now: T0, latestOf: null, memo: memo2 });
  assert.equal(memo2.size, 0, '저장소 없이 고른 결과를 스냅샷 기억에 넣었다');
  assert.equal(pickMemoFor(snap), memo);
  assert.notEqual(pickMemoFor({ ...snap }), memo, '다른 스냅샷인데 기억을 나눴다');
  const { osFamily } = await import('../src/routes/api/shared.js');
  assert.equal(osFamily('Rocky Linux (64-bit)'), 'Rocky Linux');
  assert.equal(osFamily('Rocky Linux (64-bit)'), 'Rocky Linux');
  assert.equal(osFamily(null), '미상');
});


test('R5 osLatestBatch — 점 조회(osLatestOf)와 같은 행 · 큰 vCenter 는 한 번에 읽는다(5축 M6)', async () => {
  const { runOsRecordOnce, osLatestOf, osLatestBatch, _resetOsRecorder } = await import('../src/inventory/osRecorder.js');
  const { osDb, _resetOsDb } = await import('../src/inventory/osDb.js');
  _resetOsDb(); _resetOsRecorder();
  const x = osDb();
  x.db.exec('DELETE FROM vm_os_latest; DELETE FROM vm_os_change;');
  _resetOsRecorder();
  const vms = Array.from({ length: 30 }, (_, i) => ({ id: `vc-z:vm-${i}`, vcenterId: 'vc-z', name: `z${i}`, instanceUuid: `uz${i}`, gos: gos(T0, i % 2 ? R94 : R95) }));
  vms.push({ id: 'vc-y:vm-1', vcenterId: 'vc-y', name: 'y1', instanceUuid: 'uy1', gos: gos(T0, R94) });
  // 별칭 — uuid 를 잠시 못 읽는 VM('vm:' 열쇠)은 그 vmId 의 uuid 행(osRowKeyOf 규칙 · 5축 2회차 시험 빈틈)
  const aliasVm = { id: 'vc-z:vm-3', vcenterId: 'vc-z', name: 'z3', instanceUuid: '' };
  await runOsRecordOnce({ now: T0 + H, snap: { vcenters: [{ id: 'vc-z', status: 'connected' }, { id: 'vc-y', status: 'connected' }], vms }, unread: new Map(), registryIds: ['vc-z', 'vc-y'] });
  assert.ok(osLatestOf(vms[0]), '기록이 없다(시험 준비 실패)');
  let reads = 0;
  const orig = x.st.latestOfVc;
  x.st.latestOfVc = { all: (vc) => { reads += 1; return orig.all(vc); } };
  try {
    const batch = osLatestBatch();
    for (const v of [...vms, aliasVm, { id: 'vc-z:none', vcenterId: 'vc-z', instanceUuid: 'nope' }]) assert.deepEqual(batch(v), osLatestOf(v), v.id);
    assert.ok(batch(aliasVm), '별칭 VM 에 uuid 행이 붙지 않았다(시험 준비 확인)');
    assert.equal(reads, 1, '큰 vCenter(30대)를 한 번에 읽지 않았거나 작은 vCenter 까지 통째로 읽었다');
  } finally { x.st.latestOfVc = orig; }
});

test('R6 저장소 경로 시간 — VM 이 4배면 시간도 대략 4배(제곱이 아니다 · 5축 2회차 시험 빈틈 — 비율로 본다)', async () => {
  const { runOsRecordOnce, osLatestBatch, _resetOsRecorder } = await import('../src/inventory/osRecorder.js');
  const { osDb, _resetOsDb } = await import('../src/inventory/osDb.js');
  _resetOsDb(); _resetOsRecorder();
  osDb().db.exec('DELETE FROM vm_os_latest; DELETE FROM vm_os_change;');
  _resetOsRecorder();
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: `vc-${i % 30}:p${n}-${i}`, vcenterId: `vc-${i % 30}`, name: `p${n}-${i}`, instanceUuid: `p${n}-u${i}`, gos: gos(T0, i % 2 ? R94 : R95) }));
  const small = mk(600); const big = mk(2400);
  const vcs = Array.from({ length: 30 }, (_, i) => ({ id: `vc-${i}`, status: 'connected' }));
  await runOsRecordOnce({ now: T0 + H, snap: { vcenters: vcs, vms: [...small, ...big] }, unread: new Map(), registryIds: vcs.map((v) => v.id) });
  // 꺼진 VM(살아 있는 보고 없음) — 모두 저장소 기준점을 읽는다
  const off = (list) => list.map((v) => ({ ...v, gos: undefined, powerState: 'POWERED_OFF' }));
  const run = (list) => { let best = Infinity; for (let k = 0; k < 3; k += 1) { const t0 = performance.now(); buildOsActual(list, vcs, { now: T0 + 2 * H, latestOf: osLatestBatch() }); best = Math.min(best, performance.now() - t0); } return best; };
  run(off(small));   // 데우기
  const a = run(off(small)); const b = run(off(big));
  const r1 = buildOsActual(off(big), vcs, { now: T0 + 2 * H, latestOf: osLatestBatch() });
  assert.equal(r1.source.stored, big.length, '꺼진 VM 이 저장소 기준점을 읽지 못했다(시험 준비 확인)');
  assert.ok(b / Math.max(a, 1) < 12, `4배 VM 에 ${(b / Math.max(a, 1)).toFixed(1)}배(제곱이면 약 16배) — ${a.toFixed(1)} → ${b.toFixed(1)}ms`);
});

test('R7 반증 2회차 — id 없는 VM 은 기억에서 섞이지 않는다 · 저장소 읽기 실패는 기억하지 않는다 · 함대에 모르는 vCenter(데모 표지를 모름)의 VM 을 넣지 않는다', () => {
  const a = { ...vm('vc-a', { gos: gos(T0, R94) }), id: undefined };
  const b = { ...vm('vc-a', { gos: gos(T0, L('Ubuntu', '22.04', 'Ubuntu 22.04.4 LTS')), guestOS: 'Ubuntu Linux (64-bit)' }), id: undefined };
  const r = buildOsActual([a, b], VCS, { now: T0 + H, memo: new Map(), latestOf: () => null });
  assert.deepEqual(r.classify.kinds.map((k) => k.kind).sort(), ['rocky', 'ubuntu'], 'id 없는 두 VM 의 판정이 섞였다');
  // 저장소 읽기가 던지면 그 결과는 기억하지 않는다 — 다음 요청이 다시 읽는다
  const c = vm('vc-a', {});
  const snap = { vms: [c], vcenters: VCS };
  const memo = pickMemoFor(snap);
  let fail = true;
  const latestOf = () => { if (fail) throw new Error('SQLITE_BUSY'); return { conf_detail: JSON.stringify(R94), conf_at: T0 }; };
  assert.equal(buildOsActual(snap.vms, VCS, { now: T0 + H, latestOf, memo }).unconfirmed.vms, 1);
  assert.equal(memo.size, 0, '실패한 고르기를 기억했다');
  fail = false;
  assert.equal(buildOsActual(snap.vms, VCS, { now: T0 + H, latestOf, memo }).unconfirmed.vms, 0, '저장소가 회복돼도 같은 스냅샷에서 확인 안 됨으로 남았다');
  // 함대: fleetVcenters 를 주지 않은 호출 — 모르는 vCenter 의 VM 은 넣지 않는다
  const TL = tableLatestMinor('rocky', 9, undefined, T0).latest;
  const RL = (m) => L('Rocky Linux', `9.${m}`, `Rocky Linux 9.${m} (Blue Onyx)`);
  const mockVms = [1, 2, 3].map(() => vm('vc-mock', { gos: gos(T0, RL(TL + 1)) }));
  const mine = [1, 2].map(() => vm('vc-a', { gos: gos(T0, RL(TL)) }));
  const s = buildOsActual(mine, [VCS[0]], { now: T0 + H, fleetVms: [...mine, ...mockVms] });
  assert.equal(s.support.notLatestMinor, 0, '데모 표지를 모르는 vCenter 의 VM 이 함대 최신 마이너를 움직였다');
});

test('R8 반증 3회차 — 출처 수는 한 VM 을 두 번 세지 않는다(storedSure) · 넘겨받은 vCenter 목록에 없는 VM 은 합계 · 목록 둘 다 세지 않는다 · 목록 라우트도 저장소 표지', () => {
  const sure = vm('vc-a', {});
  const raw = vm('vc-a', {});
  const rows = new Map([
    [sure.id, { conf_detail: JSON.stringify(R94), conf_at: T0 - H, observed_at: T0 - H }],
    [raw.id, { conf_detail: null, family_name: 'Linux', distro_name: null, distro_ver: null, pretty: null, observed_at: T0 - H }],
  ]);
  const r = buildOsActual([sure, raw], VCS, { now: T0, latestOf: (v) => rows.get(v.id) || null });
  assert.deepEqual([r.source.stored, r.source.storedSure, r.source.uncertain], [2, 1, 1], JSON.stringify(r.source));
  // 목록에 없는 vCenter 의 VM
  const ghost = vm('vc-zz', { gos: gos(T0, R94) });
  const sum = buildOsActual([sure, ghost], VCS, { now: T0 });
  const list = buildOsActualVms([sure, ghost], VCS, { now: T0 });
  assert.equal(sum.vms, 1);
  assert.equal(list.counts.all, sum.vms, '두 화면이 다르게 셌다');
  const src = fs.readFileSync(path.join(SRC, 'routes/api/toolsInfo.js'), 'utf8');
  assert.match(src, /return latestOf && !out\.storeReadErrors \? out : \{ \.\.\.out, storeUnavailable: true, __noStore: true \}/);
});


// v3.73 — 실제 설치 OS 5단계: 게스트 조회를 'Tools 보고로 확인되지 않은 VM 만' 으로 좁힘(osScanner.pickTargets · toolsCoversVm) ·
//   게스트 조회 결과를 판정 코어로(osIdentity.detailOfGuest · identifyGuest — 옛 osDetect.classifyOs · osStore.computeMismatch 의 글자 비교를 합침) ·
//   Summary 합계 · VM 목록의 보완 출처(osActual.pickVmOs guestOf · osStore.guestOsOf) · 범위 계정 즉시 실행 응답의 요약(기존 결함 — audit2599c 가 고정).
import './_isolateConfig.js';   // 첫 import — 이 시험은 설정 폴더에 DB · JSON 을 쓴다
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGos } from '../src/inventory/guestDetail.js';
import { identifyGuest, detailOfGuest, guestKindName, confidentId } from '../src/inventory/osIdentity.js';
import { pickVmOs, buildOsActual, buildOsActualVms } from '../src/inventory/osActual.js';

const osStore = await import('../src/inventory/osStore.js');
const { _resetOsDb, osDb } = await import('../src/inventory/osDb.js');
const scanner = await import('../src/inventory/osScanner.js');
const { store } = await import('../src/store.js');
const rt = await import('../src/runtime-settings.js');

const H = 3_600_000;
const T0 = Math.floor(Date.now() / H) * H - 48 * H;
const L = (distroName, distroVersion, prettyName) => ({ familyName: 'Linux', distroName, distroVersion, prettyName, architecture: 'X86', bitness: '64' });
const R95 = L('Rocky Linux', '9.5', 'Rocky Linux 9.5 (Blue Onyx)');
const gos = (at, d, more = {}) => normalizeGos({ at, asked: true, parse: 'ok', detailed: d, ...more });
let seq = 0;
const vm = (vc, over = {}) => ({ id: `${vc}:vm-${++seq}`, vcenterId: vc, name: `v${seq}`, instanceUuid: `u${seq}`, powerState: 'POWERED_ON', template: false,
  guestOS: 'Rocky Linux (64-bit)', cpuCount: 2, memMB: 4096, storageGB: 50, toolsStatus: 'RUNNING', toolsVersion: 12352, toolsRunningStatus: 'guestToolsRunning', ...over });
const VCS = [{ id: 'vc-a' }, { id: 'vc-b' }];
const G_RHEL94 = { os: 'Red Hat Enterprise Linux 9.4 (Plow)', osId: 'rhel', osVersion: '9.4', family: 'RHEL', kernel: 'Linux 5.14.0-427.13.1.el9_4.x86_64', okAt: T0 - 5 * H, at: T0 - 5 * H };
const G_WINVER = { os: 'Windows (build 10.0.17763.1879)', osId: 'windows', osVersion: '10.0.17763.1879', family: 'Windows', kernel: '', okAt: T0 - 3 * H, at: T0 - 3 * H };

test('D1 게스트 조회 결과 → 판정 입력 — PRETTY_NAME · 버전 · 커널(uname 의 Linux 머리 뗌) · Windows 빌드(BuildNumber → 버전 세 번째 마디) · 못 읽음은 null', () => {
  const t = (rec) => { const id = identifyGuest(rec); return id ? [id.kind, id.version, confidentId(id)] : null; };
  assert.deepEqual(t({ os: 'Rocky Linux 9.4 (Blue Onyx)', osVersion: '9.4' }), ['rocky', '9.4', true]);
  assert.deepEqual(t({ os: 'Red Hat Enterprise Linux Server release 7.9 (Maipo)', osVersion: '7.9' }), ['rhel', '7.9', true], 'redhat-release 만 있는 옛 RHEL');
  assert.deepEqual(t({ os: 'Ubuntu 22.04.4 LTS', osVersion: '22.04' }), ['ubuntu', '22.04 LTS', true]);
  assert.deepEqual(t({ os: 'SUSE Linux Enterprise Server 15 SP5', osVersion: '15.5' }), ['sles', '15 SP5', true]);
  assert.deepEqual(t({ os: 'Microsoft Windows Server 2019 Standard', osId: 'windows', osVersion: '10.0.17763', kernel: '17763' }), ['windows-server', '2019', true]);
  assert.deepEqual(t({ os: 'Microsoft Windows Server 2022 Datacenter', osId: 'windows', osVersion: '10.0.20348' }), ['windows-server', '2022', true], 'BuildNumber 가 없으면 버전의 세 번째 마디');
  assert.deepEqual(t(G_WINVER), [null, '17763', false], 'ver 폴백 — 서버 · 클라이언트를 가를 이름이 없다(확실하지 않음)');
  assert.equal(detailOfGuest(G_RHEL94).kernelVersion, '5.14.0-427.13.1.el9_4.x86_64');
  assert.equal(identifyGuest({ os: 'Rocky Linux 9.2', osVersion: '9.2', kernel: 'Linux 5.14.0-284.el9_2.tuxcare.7.els15.x86_64' }).elsKernel, true, '연장 지원 커널 표식이 커널 칸으로 들어가야 한다');
  assert.equal(identifyGuest({ os: '' }), null);
  assert.equal(identifyGuest(null), null);
  assert.equal(guestKindName({ os: 'Oracle Linux Server 8.9', osVersion: '8.9', osId: 'ol' }), 'Oracle Linux');
});

test('D2 설정값과 불일치(computeMismatch) — 판정 코어 한 벌: 옛 글자 비교의 거짓 불일치(\'(64-bit)\' 의 64 를 주 버전으로) · 지킨 기대', () => {
  const mm = osStore.computeMismatch;
  // 옛 판정: majorOf('Ubuntu Linux (64-bit)') = '64' ≠ '22' → 모든 Ubuntu · Rocky · Alma VM 이 '불일치' 였다
  assert.equal(mm('Ubuntu Linux (64-bit)', { os: 'Ubuntu 22.04.4 LTS', osVersion: '22.04' }), false);
  assert.equal(mm('Rocky Linux (64-bit)', { os: 'Rocky Linux 9.4 (Blue Onyx)', osVersion: '9.4' }), false);
  assert.equal(mm('AlmaLinux (64-bit)', { os: 'AlmaLinux 9.4 (Seafoam Ocelot)', osVersion: '9.4' }), false);
  // 지킨 기대(옛 시험 · v2.708)
  assert.equal(mm('CentOS 7 (64-bit)', { os: 'Rocky Linux 9.4', osVersion: '9.4' }), true);
  assert.equal(mm('CentOS 7 (64-bit)', { os: 'CentOS Linux 8', osVersion: '8' }), true);
  assert.equal(mm('CentOS 7 (64-bit)', { os: 'CentOS Linux 7 (Core)', osVersion: '7' }), false);
  assert.equal(mm('Microsoft Windows Server 2022 (64-bit)', { os: 'Microsoft Windows Server 2019 Standard', osVersion: '10.0.17763', osId: 'windows' }), true);
  assert.equal(mm('Microsoft Windows Server 2016 or later (64-bit)', { os: 'Microsoft Windows Server 2022 Datacenter', osVersion: '10.0.20348', osId: 'windows' }), false);
  assert.equal(mm('Microsoft Windows Server 2016 or later (64-bit)', { os: 'Microsoft Windows Server 2012 R2 Standard', osVersion: '6.3.9600', osId: 'windows' }), true);
  // 단정하지 않는다: 실제 종류를 모름 · 설정값을 못 읽음 · 결과 없음
  assert.equal(mm('Microsoft Windows 10 (64-bit)', { os: 'Windows (build 19045)', osVersion: '10.0.19045', osId: 'windows' }), false);
  assert.equal(mm('', { os: 'Rocky Linux 9.4', osVersion: '9.4' }), false);
  assert.equal(mm('CentOS 7 (64-bit)', null), false);
  // 일반 리눅스 유형은 어느 배포판과도 같은 종류가 아니다(Summary '설정값과 다름' 과 같은 판정)
  assert.equal(mm('Other 4.x or later Linux (64-bit)', { os: 'Rocky Linux 9.4', osVersion: '9.4' }), true);
  // 반증 D 2회차 B2: 판정 코어가 모르는 배포판은 단정하지 않는다(1회차에 넣었던 '모르는 배포판 + 특정 설정값 = 다름' 은 거짓 '다름' 을 만들어 되돌렸다)
  assert.equal(mm('Red Hat Enterprise Linux 9 (64-bit)', { os: 'Red Hat Enterprise Linux CoreOS 415.92 (Plow)', osVersion: '415.92' }), false, 'RHCOS 를 RHEL 설정과 다르다고 했다');
  assert.equal(mm('SUSE Linux Enterprise 15 (64-bit)', { os: 'SUSE Linux Enterprise Desktop 15 SP5', osVersion: '15.5' }), false);
  assert.equal(mm('CentOS 7 (64-bit)', { os: 'Linux', osVersion: '' }), false, '이름이 Linux 뿐인 보고를 다르다고 했다');
  assert.equal(mm('CentOS 7 (64-bit)', { os: 'Kylin Linux Advanced Server V10 (Sword)', osVersion: 'V10' }), false, '모르는 배포판은 단정하지 않는다(비교 못 함으로 센다)');
  // 판 표기('v3.19')는 종류 이름에 섞이지 않는다
  assert.equal(guestKindName({ os: 'Alpine Linux v3.19', osVersion: '3.19.1' }), guestKindName({ os: 'Alpine Linux v3.20', osVersion: '3.20.0' }));
});

function fresh() {
  osStore._resetOsStore();
  _resetOsDb();
  const x = osDb();
  if (x) x.db.exec('DELETE FROM vm_os_guest; DELETE FROM os_meta;');
  osStore._resetOsStore();
}

test('D3 저장된 옛 판정(계열 \'Rocky\' · 거짓 불일치)은 읽을 때 판정 코어로 맞춘다 — Tools 로 확인돼 다시 조회하지 않는 VM 에 옛 값이 영영 남지 않게', () => {
  fresh();
  const x = osDb();
  const ins = x.db.prepare(`INSERT INTO vm_os_guest (vm_id, vc, vkey, vm_name, host, cluster, esxi_guest_os, os, os_id, os_version, family, kernel, mismatch, error, at, ok_at, error_at)
    VALUES (?, 'vc-a', ?, ?, '', '', ?, ?, ?, ?, ?, '', ?, '', ?, ?, NULL)`);
  ins.run('vc-a:o1', 'uo1', 'o1', 'Ubuntu Linux (64-bit)', 'Ubuntu 22.04.4 LTS', 'ubuntu', '22.04', 'Ubuntu', 1, T0, T0);
  ins.run('vc-a:o2', 'uo2', 'o2', 'Rocky Linux (64-bit)', 'Rocky Linux 9.4 (Blue Onyx)', 'rocky', '9.4', 'Rocky', 1, T0, T0);
  osStore._resetOsStore();
  const rows = osStore.getOsResults();
  const o1 = rows.find((r) => r.vmId === 'vc-a:o1'); const o2 = rows.find((r) => r.vmId === 'vc-a:o2');
  assert.equal(o1.mismatch, false, '저장된 거짓 불일치를 그대로 보였다');
  assert.equal(o2.family, 'Rocky Linux');
  assert.equal(osStore.osSummary().mismatches, 0);
  assert.deepEqual(osStore.osSummary().byFamily.map((f) => f.family).sort(), ['Rocky Linux', 'Ubuntu']);
});

test('D4 원문 선택 — Tools 확실(살아 있는 · 기준점) > 게스트 확실 > Tools 불확실(살아 있는 · 저장 원문) > 게스트 불확실 · 게스트 조회 실패는 무시', () => {
  const g = (rec) => () => rec;
  const unsure = gos(T0, { familyName: 'Linux' });
  // Tools 살아 있는 보고가 확실하면 게스트 조회를 부르지도 않는다
  let called = 0;
  const p1 = pickVmOs(vm('vc-a', { gos: gos(T0, R95) }), {}, { guestOf: () => { called += 1; return G_RHEL94; } });
  assert.equal(p1.src, 'live'); assert.equal(p1.id.kind, 'rocky'); assert.equal(called, 0);
  // 저장소 기준점이 게스트보다 앞
  const p2 = pickVmOs(vm('vc-a', { gos: unsure }), {}, { latestOf: () => ({ conf_detail: JSON.stringify(R95), conf_at: T0 - H }), guestOf: g(G_RHEL94) });
  assert.equal(p2.src, 'stored'); assert.equal(p2.id.kind, 'rocky');
  // 확실한 게스트 결과가 확실하지 않은 Tools 보고보다 앞 — 출처 · 시각은 게스트(마지막 성공)
  const p3 = pickVmOs(vm('vc-a', { gos: unsure }), {}, { guestOf: g(G_RHEL94) });
  assert.deepEqual([p3.src, p3.id.kind, p3.id.version, p3.at, p3.uncertain], ['guest', 'rhel', '9.4', T0 - 5 * H, false]);
  // 확실하지 않은 게스트 결과는 Tools 원문이 있으면 밀린다
  const p4 = pickVmOs(vm('vc-a', { gos: unsure }), {}, { guestOf: g(G_WINVER) });
  assert.equal(p4.src, 'live'); assert.equal(p4.uncertain, true);
  const p5 = pickVmOs(vm('vc-a', {}), {}, { latestOf: () => ({ conf_detail: null, distro_name: 'Rocky Linux', distro_ver: '9.4', pretty: 'Rocky Linux 9.4', family_name: 'Linux', observed_at: T0 }), guestOf: g(G_WINVER) });
  assert.equal(p5.src, 'stored'); assert.equal(p5.uncertain, true);
  // Tools 가 아무것도 없으면 확실하지 않은 게스트 결과라도
  const p6 = pickVmOs(vm('vc-a', {}), {}, { guestOf: g(G_WINVER) });
  assert.deepEqual([p6.src, p6.uncertain, p6.id.family], ['guest', true, 'windows']);
  // 게스트 조회 함수가 던지면 없는 것으로(합계 전체가 실패하지 않게) · OS 를 못 읽은 결과는 없는 것
  assert.equal(pickVmOs(vm('vc-a', {}), {}, { guestOf: () => { throw new Error('x'); } }).id, null);
  assert.equal(pickVmOs(vm('vc-a', {}), {}, { guestOf: g({ os: '', error: '로그인 실패', okAt: null }) }).id, null);
  // REST 로 받은 vCenter — Tools 보고를 받지 못해도 게스트 결과로 확인된다
  const p7 = pickVmOs(vm('vc-a', { gos: gos(T0, R95) }), { rest: true }, { guestOf: g(G_RHEL94) });
  assert.equal(p7.src, 'guest'); assert.equal(p7.id.kind, 'rhel');
});

test('D5 합계 · VM 목록 — 게스트 조회 출처를 따로 세고(source.guest) 칩 수가 합계와 같다 · 목록 행의 출처와 시각', () => {
  const a = vm('vc-a', { gos: gos(T0, R95) });
  const b = vm('vc-a', {});               // Tools 없음 — 게스트 결과(RHEL 9.4)
  const c = vm('vc-b', {});               // 아무것도 없음
  const gmap = new Map([[b.id, G_RHEL94]]);
  const guestOf = (v) => gmap.get(v.id) || null;
  const s = buildOsActual([a, b, c], VCS, { now: T0 + H, guestOf });
  assert.deepEqual([s.source.live, s.source.stored, s.source.guest, s.unconfirmed.vms], [1, 0, 1, 1], JSON.stringify(s.source));
  assert.ok(s.classify.kinds.some((k) => k.kind === 'rhel'), '게스트 결과가 종류로 세이지 않았다');
  const l = buildOsActualVms([a, b, c], VCS, { now: T0 + H, guestOf });
  assert.equal(l.counts.unconfirmed, s.unconfirmed.vms, '칩 수가 합계와 다르다');
  const rb = l.items.find((r) => r.id === b.id);
  assert.deepEqual([rb.source, rb.observedAt, rb.os, rb.kernel], ['guest', T0 - 5 * H, 'Red Hat Enterprise Linux', '5.14.0-427.13.1.el9_4.x86_64']);
  // 게스트 결과를 넘기지 않으면(예전 동작) 확인 안 됨
  assert.equal(buildOsActual([a, b, c], VCS, { now: T0 + H }).unconfirmed.vms, 2);
});

test('D6 guestOsOf — OS 를 읽은 결과만 · 다른 vCenter · 다른 instanceUuid(moref 재사용 · 재구축)는 붙이지 않는다 · uuid 를 모르면 막지 않는다', () => {
  fresh();
  const v = { id: 'vc-a:vm-g1', vcenterId: 'vc-a', name: 'g1', instanceUuid: 'uuid-1', guestOS: 'Rocky Linux (64-bit)' };
  osStore.upsertOs(v, { os: 'Rocky Linux 9.4 (Blue Onyx)', osId: 'rocky', osVersion: '9.4', family: '', kernel: '' });
  assert.equal(osStore.guestOsOf(v).os, 'Rocky Linux 9.4 (Blue Onyx)');
  assert.equal(osStore.guestOsOf(v).family, 'Rocky Linux', '저장 레코드의 계열이 판정 코어 이름이 아니다');
  assert.equal(osStore.guestOsOf({ ...v, instanceUuid: 'uuid-2' }), null, '다른 VM(uuid 다름)에 옛 VM 의 결과를 붙였다');
  assert.equal(osStore.guestOsOf({ ...v, vcenterId: 'vc-b' }), null);
  assert.equal(osStore.guestOsOf({ ...v, instanceUuid: '' })?.os, 'Rocky Linux 9.4 (Blue Onyx)', 'uuid 를 잠시 못 읽는 VM 을 막았다');
  const w = { id: 'vc-a:vm-g2', vcenterId: 'vc-a', name: 'g2', instanceUuid: 'uuid-3' };
  osStore.upsertOs(w, null, '게스트 계정 없음');
  assert.equal(osStore.guestOsOf(w), null, 'OS 를 읽지 못한 결과를 붙였다');
  assert.equal(osStore.guestOsOf(null), null);
});

test('D7 toolsCoversVm — 확실한 Tools 보고(살아 있는 · 저장소 기준점)만 덮는다 · 확실하지 않은 보고 · 게스트 결과만 · REST vCenter 는 조회 대상', () => {
  const snap = { vcenters: [{ id: 'vc-a' }, { id: 'vc-r', collectSource: 'rest' }] };
  const none = () => null;
  assert.equal(scanner.toolsCoversVm(vm('vc-a', { gos: gos(T0, R95) }), snap, none), true);
  assert.equal(scanner.toolsCoversVm(vm('vc-a', { gos: gos(T0, { familyName: 'Linux' }) }), snap, none), false, '확실하지 않은 보고로 조회를 뺐다');
  assert.equal(scanner.toolsCoversVm(vm('vc-a', {}), snap, () => ({ conf_detail: JSON.stringify(R95), conf_at: T0 })), true, '저장소 기준점(꺼졌다 켜진 VM)');
  assert.equal(scanner.toolsCoversVm(vm('vc-a', {}), snap, () => ({ conf_detail: null, pretty: 'Rocky Linux 9', distro_ver: '9', family_name: 'Linux', observed_at: T0 })), false, '확실하지 않은 저장 원문으로 조회를 뺐다');
  assert.equal(scanner.toolsCoversVm(vm('vc-r', { gos: gos(T0, R95) }), snap, none), false, 'REST vCenter 의 보고는 판정에 쓰지 않는다(합계와 같은 규칙)');
  // 반증 D B1: 지금 보고가 확실하지 않은데 옛 기준점이 있으면 덮인 것이 아니다(제자리 업그레이드 뒤 Tools 가 불완전하게 보고 — 게스트 조회가 지금 OS 를 확인한다)
  const stale = () => ({ conf_detail: JSON.stringify(L('CentOS Linux', '7', 'CentOS Linux 7 (Core)')), conf_at: T0 - 400 * 86_400_000, observed_at: T0 });
  assert.equal(scanner.toolsCoversVm(vm('vc-a', { gos: gos(T0, { familyName: 'Linux', prettyName: 'Linux' }) }), snap, stale), false, '옛 기준점이 게스트 조회를 막았다');
  // 지금 보고 없음 + 그 뒤 저장 보고가 불완전한 경우도
  const staleRaw = () => ({ conf_detail: JSON.stringify(R95), conf_at: T0 - 5 * H, family_name: 'Linux', distro_name: null, distro_ver: null, pretty: null, observed_at: T0 - H });
  assert.equal(scanner.toolsCoversVm(vm('vc-a', {}), snap, staleRaw), false);
  // 반증 D 2회차 B1: 그렇게 조회한 게스트 결과가 옛 기준점보다 새롭고 확실하면 Summary · 목록도 그것을 쓴다(조회는 하고 화면은 옛 기준점이던 어긋남)
  const up = vm('vc-a', { gos: gos(T0, { familyName: 'Linux', prettyName: 'Linux' }) });
  const p = pickVmOs(up, {}, { latestOf: stale, guestOf: () => ({ os: 'Rocky Linux 9.4 (Blue Onyx)', osVersion: '9.4', okAt: T0 - H, at: T0 - H }) });
  assert.deepEqual([p.src, p.id.kind, p.id.version, p.newerUnsure], ['guest', 'rocky', '9.4', false]);
  // 게스트 결과가 기준점보다 오래됐으면 기준점 그대로(표지 유지)
  const p2 = pickVmOs(up, {}, { latestOf: stale, guestOf: () => ({ os: 'Rocky Linux 9.4 (Blue Onyx)', osVersion: '9.4', okAt: T0 - 500 * 86_400_000, at: T0 - 500 * 86_400_000 }) });
  assert.deepEqual([p2.src, p2.id.kind, p2.newerUnsure], ['stored', 'centos', true]);
});

test('D8 데모 스캔(같은 pickTargets) — Tools 로 확인된 VM 에는 게스트 조회를 하지 않고 그 수를 상태에 남긴다', async () => {
  fresh();
  const setMode = (m) => (rt.setDataSource ? rt.setDataSource(m) : rt.saveRuntimeSettings?.({ dataSource: m }));
  const prev = store.snapshot;
  const a = vm('vc-d', { gos: gos(T0, R95) });                           // 확실한 Tools 보고 — 조회 안 함
  const b = vm('vc-d', { gos: gos(T0, { familyName: 'Linux' }), guestOS: 'Red Hat Enterprise Linux 9 (64-bit)' });   // 확실하지 않음 — 조회
  const c = vm('vc-d', { guestOS: 'Microsoft Windows Server 2019 (64-bit)' });   // 보고 없음 — 조회
  const d = vm('vc-d', { gos: gos(T0, R95), powerState: 'POWERED_OFF' });   // 꺼짐 — 원래 대상 아님(수에 넣지 않는다)
  try {
    setMode('mock');
    store.snapshot = { source: 'mock', vcenters: [{ id: 'vc-d', status: 'connected' }], vms: [a, b, c, d], hosts: [] };
    const r = await scanner.runOsScanNow('vc-d');
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.toolsCovered, 1, JSON.stringify(r));
    assert.equal(osStore.getScanInfo(a.id), null, 'Tools 로 확인된 VM 에 게스트 조회를 했다');
    assert.ok(osStore.getScanInfo(b.id) && osStore.getScanInfo(c.id), '확인되지 않은 VM 을 조회하지 않았다');
    assert.equal(osStore.getScanInfo(d.id), null);
    assert.equal(scanner.osScanStatus().lastToolsCovered, 1, '상태에 Tools 로 확인돼 건너뛴 수를 남기지 않았다');
  } finally { store.snapshot = prev; setMode('live'); }
});

// 변이 G8(D 최종 재검): 분류 못 한 이름의 '설정값과 비교 못 함' 을 세는 줄을 지워도 통과했다 — 합계 표 '기타' 의 비교 못 함 수가 조용히 줄어든다.
test('D9 분류 못 한 이름도 설정값 비교 못 함을 센다(목록 행 · 상한 생략분 합)', async () => {
  const { buildClassify } = await import('../src/inventory/osProbe.js');
  const al = { vcpu: 2, memMB: 4096, diskGB: 40 };
  const un = (i, diff) => ({ id: { kind: null, kindName: `Kylin Linux ${i}`, version: '10', family: 'linux', reported: `Kylin Linux ${i} 10` },
    on: true, appliance: false, managed: false, diff, old: false, ageUnknown: false, alloc: al });
  const c = buildClassify([un(0, null), un(0, null), un(1, true)], T0);
  const u0 = c.unclassified.find((u) => u.name === 'Kylin Linux 0');
  assert.equal(u0.configUnread, 2);
  assert.equal(u0.configDiff, 0);
  assert.equal(c.unclassified.find((u) => u.name === 'Kylin Linux 1').configDiff, 1);
  // 이름 상한(50) 밖으로 밀린 이름의 비교 못 함도 생략분 합에 — 앞 50개는 2대씩, 뒤 2개는 1대씩이라 뒤 2개가 밀린다
  const many = Array.from({ length: 52 }, (_, i) => (i < 50 ? [un(i, null), un(i, null)] : [un(i, null)])).flat();
  const m = buildClassify(many, T0);
  assert.equal(m.omitted.names, 2);
  assert.equal(m.omitted.configUnread, 2);
});

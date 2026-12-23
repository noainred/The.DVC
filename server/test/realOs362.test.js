// v3.62 — 실제 설치 OS 2단계: 판정 코어(osIdentity) · 지원 상태(osLifecycle) · 점검 집계(원인 미상 분해 · 분류 결과) · 화면 문구.
// 고정 입력은 2026-12-01 운영 실측(docs/design/real-os/measured-2026-12-01.md — 화면 캡처에서 옮긴 42가지)이다.
import './_isolateConfig.js';   // 첫 import — 라우트 모듈(opsSettings)이 설정을 읽는다
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { identifyOs, identityInputKey, configKindOf, configDiffers, numParts, numText, baseName, OS_KINDS } from '../src/inventory/osIdentity.js';
import { lifecycleOf, lifecycleFacts, lifeInputKey, tableLatestMinor, LIFECYCLE, LIFE_STATUS, LIFECYCLE_AS_OF } from '../src/inventory/osLifecycle.js';
import { buildOsProbe, buildClassify, PROBE_SCHEMA } from '../src/inventory/osProbe.js';
import { scopedOsProbe } from '../src/routes/admin/opsSettings.js';
import { lifeBadges, lifeDateText, lifeDateParts, lifeSortKey, sumOrNull, configDiffText, dimValueText, missRateText, gradeText, LIFE_TEXT, LIFE_ORDER, LIFE_TONE, DIM_TEXT } from '../../web/src/views/tools/realOsProbeText.js';

const W = (pretty, kernel, build) => ({ familyName: 'Windows', distroName: 'Windows', distroVersion: '10.0', prettyName: pretty, kernelVersion: kernel, buildNumber: build, architecture: 'X86', bitness: '64' });
const L = (distroName, distroVersion, prettyName, kernelVersion = null) => ({ familyName: 'Linux', distroName, distroVersion, prettyName, kernelVersion, architecture: 'X86', bitness: '64' });

// 실측 42가지 중 형식이 다른 것 전부(같은 형식의 패치 판만 다른 줄은 대표 하나) — [보고, 기대 종류, 기대 버전 행, 기대 포인트, 설정값, 기대 '설정값과 다름'].
const MEASURED = [
  [L('Rocky Linux', '9.4', 'Rocky Linux 9.4 (Blue Onyx)', '5.14.0-427.42.1.el9_4.x86_64'), 'rocky', '9.4', '9.4', 'Red Hat Enterprise Linux 9 (64-bit)', true],
  [L('Rocky Linux', '9.4', 'Rocky Linux 9.4 (Blue Onyx)'), 'rocky', '9.4', '9.4', 'Rocky Linux (64-bit)', false],
  [W('Windows Server 2019, 64-bit (Build 17763.1879)', '17763.1879', '17763'), 'windows-server', '2019', '17763.1879', 'Microsoft Windows Server 2019 (64-bit)', false],
  [L('CentOS Linux', '7', 'CentOS Linux 7 (Core)', '3.10.0-1160.el7.x86_64'), 'centos', '7', '7', 'CentOS 7 (64-bit)', false],
  [L('CentOS Linux', '7', 'CentOS Linux 7 (Core)'), 'centos', '7', '7', 'CentOS 4/5/6/7 (64-bit)', false],
  [L('CentOS Linux', '7', 'CentOS Linux 7 (Core)'), 'centos', '7', '7', 'Other (32-bit)', true],
  [L('Ubuntu', '20.04', 'Ubuntu 20.04.5 LTS', '5.15.92-nn2-server'), 'ubuntu', '20.04 LTS', '20.04.5', 'Ubuntu Linux (64-bit)', false],
  [W('Windows Server 2022, 64-bit (Build 20348.3328)', '20348.3328', '20348'), 'windows-server', '2022', '20348.3328', 'Microsoft Windows Server 2022 (64-bit)', false],
  [L('CentOS', '7.9.2009', 'CentOS Linux release 7.9.2009 (Core)', '3.10.0-1160.102.1.el7.x86_64'), 'centos', '7', '7.9.2009', 'CentOS 7 (64-bit)', false],
  [L('VMware Photon OS', '4.0', 'VMware Photon OS/Linux', '5.10.252-4.ph4'), 'photon', '4.0', '4.0', 'Other 3.x or later Linux (64-bit)', true],
  [L('VMware Photon OS', '4.0', 'VMware Photon OS/Linux'), 'photon', '4.0', '4.0', 'VMware Photon OS (64-bit)', false],
  [W('Windows Server 2019, 64-bit (Build 17763.2931)', '17763.2931', '17763'), 'windows-server', '2019', '17763.2931', 'Microsoft Windows Server 2016 or later (64-bit)', false],
  [W('Windows Server 2019, 64-bit (Build 17763.2931)', '17763.2931', '17763'), 'windows-server', '2019', '17763.2931', 'Microsoft Windows Server 2012 (64-bit)', true],
  [L('Ubuntu', '22.04', 'Ubuntu 22.04.4 LTS', '5.15.202-nn2-server'), 'ubuntu', '22.04 LTS', '22.04.4', 'Ubuntu Linux (64-bit)', false],
  [L('Ubuntu', '20.04', 'Ubuntu 20.04.3 LTS', '5.15.0-139-generic'), 'ubuntu', '20.04 LTS', '20.04.3', 'Ubuntu Linux (64-bit)', false],
  [L('Ubuntu 22.04.4 LTS', '22.04', 'Ubuntu 22.04.4 LTS', '5.15.160-nn3-server'), 'ubuntu', '22.04 LTS', '22.04.4', 'Ubuntu Linux (64-bit)', false],
  [L('Ubuntu', '20.04', 'Ubuntu 20.04.6 LTS', '5.4.0-177-generic'), 'ubuntu', '20.04 LTS', '20.04.6', 'Ubuntu Linux (64-bit)', false],
  [L('VMware Photon OS', '5.0', 'VMware Photon OS/Linux', '6.1.124-1.ph5'), 'photon', '5.0', '5.0', 'Other 3.x or later Linux (64-bit)', true],
  [L('Rocky Linux', '8.5', 'Rocky Linux 8.5 (Green Obsidian)', '4.18.0-348.el8.0.2.x86_64'), 'rocky', '8.5', '8.5', 'Other 4.x or later Linux (64-bit)', true],
  [L('Rocky Linux', '8.5', 'Rocky Linux 8.5 (Green Obsidian)'), 'rocky', '8.5', '8.5', 'Other 4.x Linux (64-bit)', true],
  [L('Rocky Linux', '9.6', 'Rocky Linux 9.6 (Blue Onyx)', '5.14.0-570.37.1.el9_6.x86_64'), 'rocky', '9.6', '9.6', 'Red Hat Enterprise Linux 9 (64-bit)', true],
  [W('Windows 10 Enterprise, 64-bit (Build 18363.657)', '18363.657', '18363'), 'windows-10', '1909', '18363.657', 'Microsoft Windows 10 (64-bit)', false],
  [L('VMware Photon OS', '3.0', 'VMware Photon OS/Linux', '4.19.269-3.ph3'), 'photon', '3.0', '3.0', 'Other 3.x Linux (64-bit)', true],
  [L('Red Hat Enterprise Linux', '9.4', 'Red Hat Enterprise Linux 9.4 (Plow)', '5.14.0-427.13.1.el9_4.x86_64'), 'rhel', '9.4', '9.4', 'Red Hat Enterprise Linux 9 (64-bit)', false],
  [L('AlmaLinux', '9.2', 'AlmaLinux 9.2 (Turquoise Kodkod)', '5.14.0-284.1101.el9_2.tuxcare.7.els15.x86_64'), 'alma', '9.2', '9.2', 'Other 3.x Linux (64-bit)', true],
  [L('Ubuntu 22.04.3 LTS', '22.04', 'Ubuntu 22.04.3 LTS', '5.15.0-112-generic'), 'ubuntu', '22.04 LTS', '22.04.3', 'CentOS 8 (64-bit)', true],
  [W('Windows Server 2019, 64-bit (Build 17763.107)', '17763.107', '17763'), 'windows-server', '2019', '17763.107', 'Microsoft Windows Server 2019 (64-bit)', false],
  [L('CentOS Linux', '8', 'CentOS Linux 8', '4.18.0-240.el8.x86_64'), 'centos', '8', '8', 'CentOS 8 (64-bit)', false],
  [L('CentOS Linux', '8', 'CentOS Linux 8'), 'centos', '8', '8', 'Red Hat Enterprise Linux 7 (64-bit)', true],
  [L('SLES', '15.4', 'SUSE Linux Enterprise Server 15 SP4', '5.14.21-150400.24.97-default'), 'sles', '15 SP4', '15.4', 'SUSE Linux Enterprise 15 (64-bit)', false],
  [W('Windows Server 2019, 64-bit (Build 17763.2145)', '17763.2145', '17763'), 'windows-server', '2019', '17763.2145', 'Microsoft Windows Server 2016 or later (64-bit)', false],
  [L('SLES', '15.6', 'SUSE Linux Enterprise Server 15 SP6', '6.4.0-150600.23.130-default'), 'sles', '15 SP6', '15.6', 'Other (32-bit)', true],
  [L('Red Hat Enterprise Linux', '8.4', 'Red Hat Enterprise Linux 8.4 (Ootpa)', '4.18.0-305.el8.x86_64'), 'rhel', '8.4', '8.4', 'Red Hat Enterprise Linux 8 (64-bit)', false],
  [L('Rocky Linux', '9.7', 'Rocky Linux 9.7 (Blue Onyx)', '5.14.0-611.36.1.el9_7.x86_64'), 'rocky', '9.7', '9.7', 'Red Hat Enterprise Linux 9 (64-bit)', true],
  [L('Ubuntu', '22.04', 'Ubuntu 22.04.5 LTS', '5.15.0-138-generic'), 'ubuntu', '22.04 LTS', '22.04.5', 'CentOS 8 (64-bit)', true],
  [L('Rocky Linux', '8.7', 'Rocky Linux 8.7 (Green Obsidian)', '4.18.0-425.19.2.el8_7.x86_64'), 'rocky', '8.7', '8.7', 'CentOS 8 (64-bit)', true],
  [L('Rocky Linux', '9.8', 'Rocky Linux 9.8 (Blue Onyx)', '5.14.0-687.29.1.el9_8.x86_64'), 'rocky', '9.8', '9.8', 'Red Hat Enterprise Linux 9 (64-bit)', true],
  [W('Windows Server 2022, 64-bit (Build 20348.2582)', '20348.2582', '20348'), 'windows-server', '2022', '20348.2582', 'Microsoft Windows Server 2022 (64-bit)', false],
  [L('Rocky Linux', '9.5', 'Rocky Linux 9.5 (Blue Onyx)', '5.14.0-503.40.1.el9_5.x86_64'), 'rocky', '9.5', '9.5', 'Rocky Linux (64-bit)', false],
  [L('AlmaLinux', '9.4', 'AlmaLinux 9.4 (Seafoam Ocelot)', '5.14.0-427.42.1.el9_4.x86_64'), 'alma', '9.4', '9.4', 'Other (32-bit)', true],
];

test('A 실측 표본 — 종류 · 버전 행 · 포인트 · 설정값과 다름', () => {
  for (const [d, kind, version, point, cfg, diff] of MEASURED) {
    const id = identifyOs(d);
    const label = `${d.prettyName} / ${cfg}`;
    assert.equal(id.kind, kind, label);
    assert.equal(id.kindName, OS_KINDS[kind].name, label);
    assert.equal(id.version, version, label);
    assert.equal(id.point, point, label);
    assert.equal(configDiffers(id, configKindOf(cfg)), diff, label);
  }
  // 아키텍처 칸이 빈 보고(실측 '64bit' 줄)도 같은 행이다 — 묶음 키가 아니다.
  const a = identifyOs({ ...W('Windows Server 2019, 64-bit (Build 17763.2931)', '17763.2931', '17763'), architecture: undefined });
  assert.equal(a.version, '2019');
  // TuxCare 연장 커널 표식 · 보통 커널은 아니다
  assert.equal(identifyOs(MEASURED.find((r) => r[1] === 'alma' && r[2] === '9.2')[0]).elsKernel, true);
  assert.equal(identifyOs(MEASURED[0][0]).elsKernel, false);
  // Windows 10 에디션
  assert.equal(identifyOs(W('Windows 10 Enterprise, 64-bit (Build 18363.657)', '18363.657', '18363')).edition, 'Enterprise');
});

test('B Windows — 빌드가 이름을 이긴다 · LTSC · Windows 11 · 빌드 없으면 이름의 연도 · 모르는 빌드', () => {
  // 빌드 20348 인데 이름이 2019 → 2022(게스트가 고친 이름보다 빌드)
  assert.equal(identifyOs(W('Windows Server 2019 Standard', '20348.100', null)).version, '2022');
  // 빌드가 없으면 이름의 연도 · R2
  assert.equal(identifyOs(W('Microsoft Windows Server 2012 R2 Standard', null, null)).version, '2012 R2');
  assert.equal(identifyOs(W('Microsoft Windows Server 2012 R2 Standard', '9600.21620', null)).version, '2012 R2');
  // buildNumber 칸만 있고 커널이 다른 빌드면 buildNumber 를 믿는다(패치는 버린다)
  const b = identifyOs(W('Windows Server 2016', '17763.10', '14393'));
  assert.equal(b.version, '2016'); assert.equal(b.point, '14393');
  // LTSC 는 채널 이름
  const l = identifyOs(W('Windows 10 Enterprise LTSC 2019, 64-bit (Build 17763.5458)', '17763.5458', '17763'));
  assert.equal(l.kind, 'windows-10'); assert.equal(l.version, 'LTSC 2019'); assert.equal(l.ltsc, true);
  // 빌드 22000 이상은 이름이 'Windows 10' 이어도 Windows 11
  const w11 = identifyOs(W('Windows 10 Pro, 64-bit (Build 22631.4317)', '22631.4317', '22631'));
  assert.equal(w11.kind, 'windows-11'); assert.equal(w11.version, '23H2');
  // 표에 없는 빌드 — 종류는 알고 버전은 null(지어내지 않는다)
  const u = identifyOs(W('Windows Server Datacenter, 64-bit (Build 99999.1)', '99999.1', '99999'));
  assert.equal(u.kind, 'windows-server'); assert.equal(u.version, null);
  // 이름에 연도가 없는 서버는 반기 · 연간 채널(같은 빌드의 LTSC 와 기한이 다르다 — 5축 점검 A-7)
  assert.equal(identifyOs(W('Windows Server Datacenter, 64-bit (Build 25398.1)', '25398.1', '25398')).version, 'AC 23H2');
  // SAC · 연간 채널 전용 빌드는 이름의 연도보다 빌드(반증 2회차 N1)
  assert.equal(identifyOs(W('Windows Server 2022 Datacenter, 64-bit (Build 25398.1)', '25398.1', '25398')).version, 'AC 23H2');
  // LTSC 2019 와 같이 쓰는 17763 — 'version 1809' 표식이 있을 때만 SAC, 연도도 표식도 없으면 판을 짐작하지 않는다(A2-N1)
  const sac = identifyOs(W('Windows Server, version 1809 Datacenter, 64-bit (Build 17763.100)', '17763.100', '17763'));
  assert.equal(sac.version, 'SAC 1809'); assert.equal(sac.major, null);
  assert.equal(identifyOs(W('Windows Server Datacenter, 64-bit (Build 17763.100)', '17763.100', '17763')).version, null);
  assert.equal(identifyOs(W('Windows Server 2019 Datacenter, 64-bit (Build 17763.100)', '17763.100', '17763')).version, '2019');
  // 상표 기호(A2-N6) · 'server' 가 없는 서버 계열(A2-N5) · XP x64(빌드 3790 · 반증 2회차 N8)
  assert.equal(identifyOs(W('Windows Server® 2008 Standard', '6002.1', '6002')).edition, 'Standard');
  assert.equal(identifyOs(W('Windows Vista (TM) Business', null, null)).edition, 'Business');
  const hci = identifyOs(W('Azure Stack HCI, 64-bit (Build 20348.2849)', '20348.2849', '20348'));
  assert.equal(hci.kind, null); assert.equal(hci.kindName, 'Azure Stack HCI');
  assert.equal(identifyOs(W('Windows XP Professional x64 Edition (Build 3790.1)', '3790.1', '3790')).version, 'XP');
  // Windows 11 경계 · LTSB(변이 E-2 5 · 6)
  assert.equal(identifyOs(W('Windows 11 Enterprise, 64-bit (Build 22000.1)', '22000.1', '22000')).version, '21H2');
  assert.equal(identifyOs(W('Windows 10 Enterprise, 64-bit (Build 21999.1)', '21999.1', '21999')).kind, 'windows-10');
  assert.equal(identifyOs(W('Windows 10 Enterprise 2016 LTSB, 64-bit (Build 14393.1)', '14393.1', '14393')).version, 'LTSB 2016');
  // 빌드로 정한 릴리스와 이름의 연도가 달라도 에디션은 남는다(A-6)
  const be = identifyOs(W('Windows Server 2019 Standard, 64-bit (Build 20348.100)', '20348.100', '20348'));
  assert.equal(be.version, '2022'); assert.equal(be.edition, 'Standard');
  assert.equal(identifyOs(W('Microsoft Windows Server 2012 R2 Datacenter', '9600.1', '9600')).edition, 'Datacenter');
  // 빌드로 11 이 된 'Windows 10 Enterprise' 의 에디션을 버리지 않는다(A-1 · B-2 · 반증 D1)
  const e11 = identifyOs(W('Windows 10 Enterprise, 64-bit (Build 26100.2314)', '26100.2314', '26100'));
  assert.equal(e11.kind, 'windows-11'); assert.equal(e11.version, '24H2'); assert.equal(e11.edition, 'Enterprise');
  assert.equal(identifyOs(W('Windows 10 IoT Enterprise LTSC, 64-bit (Build 26100.2314)', '26100.2314', '26100')).version, 'LTSC 2024');
  // 옛 클라이언트(XP ~ 8.1) — 종류로 인식(한 줄로 뭉치지 않는다 · A-4 · 반증 D3)
  const leg = (p, k, b) => { const x = identifyOs(W(p, k, b)); return [x.kind, x.version, x.edition]; };
  assert.deepEqual(leg('Windows 7 Enterprise, 64-bit (Build 7601.24544)', '7601.24544', '7601'), ['windows-legacy', '7', 'Enterprise']);
  assert.deepEqual(leg('Windows 8.1 Enterprise, 64-bit (Build 9600.21620)', '9600.21620', '9600'), ['windows-legacy', '8.1', 'Enterprise']);
  assert.deepEqual(leg('Windows 8 Pro, 64-bit (Build 9200.1)', '9200.1', '9200'), ['windows-legacy', '8', 'Pro']);
  assert.deepEqual(leg('Windows XP Professional, 32-bit', null, null), ['windows-legacy', 'XP', 'Professional']);
  assert.deepEqual(leg('Windows Vista Business, 64-bit', null, null), ['windows-legacy', 'Vista', 'Business']);
  // 모르는 Windows — 쉼표 앞 이름 + 빌드(이름 · 빌드로 갈린다)
  const unk = identifyOs(W('Windows Thin PC, 32-bit (Build 7700.1)', '7700.1', '7700'));
  assert.equal(unk.kind, null); assert.equal(unk.kindName, 'Windows Thin PC'); assert.equal(unk.version, '7700');
  // 보고된 이름이 없으면 서버 · 클라이언트를 가를 수 없다(17763 은 Server 2019 와 Windows 10 1809 가 같이 쓴다) — 종류 모름
  const np = identifyOs({ familyName: 'Windows', distroName: 'Windows', distroVersion: '10.0', kernelVersion: '17763.1879', buildNumber: '17763' });
  assert.equal(np.kind, null); assert.equal(np.family, 'windows'); assert.equal(np.point, '17763.1879');
  // 'İ' 같은 글자가 소문자로 두 글자가 되어도 위치가 밀리지 않는다(반증 D10)
  const dot = identifyOs(W('Windows 10 Enterprİse, 64-bit (Build 19045.1)', '19045.1', '19045'));
  assert.equal(dot.edition, 'Enterprİse'); assert.equal(dot.build, 19045);
});

test('C 리눅스 — SLES 서비스 팩 · Ubuntu LTS · 이름에서 버전 · CPE · 모르는 배포판', () => {
  assert.equal(identifyOs(L('SLES', '15', 'SUSE Linux Enterprise Server 15')).version, '15');
  assert.equal(identifyOs(L('SLES', '15.5', 'SUSE Linux Enterprise Server 15 SP5')).version, '15 SP5');
  // 버전 칸과 이름이 다르면 이름의 SP 가 이긴다
  assert.equal(identifyOs(L('SLES', '15.4', 'SUSE Linux Enterprise Server 15 SP6')).version, '15 SP6');
  assert.equal(identifyOs(L('Ubuntu', '23.10', 'Ubuntu 23.10')).version, '23.10');
  assert.equal(identifyOs(L('Ubuntu', '21.04', 'Ubuntu 21.04')).version, '21.04');   // 홀수 해 04 는 LTS 가 아니다(변이 E-2 10)
  // 연장 지원 커널 표식 — tuxcare · .els 각각(변이 E-2 9)
  assert.equal(identifyOs({ ...L('CentOS Linux', '7', 'x'), kernelVersion: '3.10.0-1160.tuxcare.x86_64' }).elsKernel, true);
  assert.equal(identifyOs({ ...L('CentOS Linux', '7', 'x'), kernelVersion: '3.10.0-1160.119.1.el7.els5.x86_64' }).elsKernel, true);
  assert.equal(identifyOs(L('Ubuntu', '24.04', 'Ubuntu 24.04.1 LTS')).version, '24.04 LTS');
  // 버전 칸이 비면 이름에서
  const r = identifyOs(L('Rocky Linux', null, 'Rocky Linux 9.6 (Blue Onyx)'));
  assert.equal(r.version, '9.6');
  // 이름 칸이 다 비면 CPE
  const c = identifyOs({ familyName: 'Linux', cpeString: 'cpe:/o:rocky:rocky:9::baseos', distroVersion: '9.6' });
  assert.equal(c.kind, 'rocky'); assert.equal(c.version, '9.6');
  assert.equal(identifyOs({ familyName: 'Linux', cpeString: 'cpe:2.3:o:redhat:enterprise_linux:8.10:*:*:*:*:*:*:*', distroVersion: '8.10' }).kind, 'rhel');
  // 마이너 정책 종류인데 주 버전만 — 행은 주 버전, minor null
  const m = identifyOs(L('Rocky Linux', '9', 'Rocky Linux 9'));
  assert.equal(m.version, '9'); assert.equal(m.minor, null);
  // 버전 칸은 주 버전뿐이고 이름이 마이너를 말하면 이름(B-12)
  assert.equal(identifyOs(L('Rocky Linux', '9', 'Rocky Linux 9.4 (Blue Onyx)')).version, '9.4');
  // SLES 16 은 소수 판 · '15-SP4' 표기(반증 D9 · A-7)
  assert.equal(identifyOs(L('SLES', '16.1', 'SUSE Linux Enterprise Server 16.1')).version, '16.1');
  assert.equal(identifyOs(L('SLES', '15-SP4', null)).version, '15 SP4');
  // 다른 제품인데 앞머리가 같은 이름은 그 종류가 아니다(A-3 · A2-N4)
  for (const [dn, pn] of [['Red Hat Enterprise Linux CoreOS', 'Red Hat Enterprise Linux CoreOS 414.92.202402051952-0 (Plow)'], ['Fedora CoreOS', 'Fedora CoreOS 39'], ['AlmaLinux Kitten', 'AlmaLinux Kitten 10'], ['openSUSE Leap Micro', 'openSUSE Leap Micro 5.5'], ['Ubuntu Core', 'Ubuntu Core 22']]) {
    const x = identifyOs(L(dn, '4.14', pn));
    assert.equal(x.kind, null, dn); assert.equal(x.kindName, dn);
  }
  // 옛 Tools(LSB) — 배포판 칸 'CentOS' · 이름 'CentOS Stream' 이면 Stream(A-5)
  assert.equal(identifyOs(L('CentOS', '9', 'CentOS Stream release 9')).kind, 'centos-stream');
  // 모르는 배포판 버전은 글자 그대로(D-5)
  assert.equal(identifyOs(L('openEuler', '22.03', 'openEuler 22.03 (LTS-SP3)')).version, '22.03');
  // 시험판 표식
  assert.equal(identifyOs(L('Red Hat Enterprise Linux', '9.10', 'Red Hat Enterprise Linux 9.10 Beta')).prerelease, true);
  assert.equal(identifyOs(L('Red Hat Enterprise Linux', '9.4', 'Red Hat Enterprise Linux 9.4 (Plow)')).prerelease, false);
  // 모르는 배포판 — 'Other' 로 뭉치지 않는다(보고된 이름 그대로)
  const k = identifyOs(L('Kylin Linux Advanced Server', 'V10', 'Kylin Linux Advanced Server V10 (Lance)'));
  assert.equal(k.kind, null); assert.equal(k.kindName, 'Kylin Linux Advanced Server'); assert.equal(k.version, '10');
  // CentOS Stream 은 CentOS 가 아니다
  assert.equal(identifyOs(L('CentOS Stream', '9', 'CentOS Stream 9')).kind, 'centos-stream');
  // 이름이 하나도 없는 보고
  assert.equal(identifyOs({ familyName: 'Linux' }).kindName, '(이름 없는 보고)');
  assert.equal(identifyOs(null), null);
  assert.equal(identifyOs('x'), null);
  // 글자가 아닌 칸은 무시(엣지가 보낸 값 — 정제 뒤라도 방어)
  assert.equal(identifyOs({ familyName: 'Linux', distroName: { a: 1 }, distroVersion: 9, prettyName: 'Rocky Linux 9.4' }).version, '9.4');
});

test('D 숫자 스캐너 · 이름 정리', () => {
  assert.deepEqual(numParts('Rocky Linux 9.4 (Blue Onyx)'), [9, 4]);
  assert.deepEqual(numParts('7.9.2009'), [7, 9, 2009]);
  assert.deepEqual(numParts('v1.2.3.4.5'), [1, 2, 3, 4]);
  assert.deepEqual(numParts('9.'), [9]);
  assert.deepEqual(numParts('no digits'), []);
  assert.equal(numText('Ubuntu 22.04.4 LTS'), '22.04.4');
  assert.equal(numText(''), null);
  assert.equal(baseName('Ubuntu 22.04.4 LTS'), 'Ubuntu');
  assert.equal(baseName('Kylin Linux Advanced Server V10 (Lance)'), 'Kylin Linux Advanced Server V10');
  assert.equal(baseName('Foo SP2'), 'Foo');
});

test('E vCenter 설정값 — 종류 · 주 버전 목록 · or later · (64-bit) 는 버전이 아니다 · 못 읽음', () => {
  assert.deepEqual(configKindOf('CentOS 4/5/6/7 (64-bit)'), { kind: 'centos', majors: [4, 5, 6, 7] });
  assert.deepEqual(configKindOf('Red Hat Enterprise Linux 9 (64-bit)'), { kind: 'rhel', majors: [9] });
  assert.deepEqual(configKindOf('Ubuntu Linux (64-bit)'), { kind: 'ubuntu' });
  assert.deepEqual(configKindOf('SUSE Linux Enterprise 15 (64-bit)'), { kind: 'sles', majors: [15] });
  assert.deepEqual(configKindOf('Microsoft Windows Server 2016 or later (64-bit)'), { kind: 'windows-server', minRelease: 2016 });
  assert.deepEqual(configKindOf('Microsoft Windows Server 2008 R2 (64-bit)'), { kind: 'windows-server', releases: ['2008 R2'] });
  assert.deepEqual(configKindOf('Microsoft Windows Server 2012 (64-bit)'), { kind: 'windows-server', releases: ['2012', '2012 R2'] });
  assert.deepEqual(configKindOf('Microsoft Windows 10 (64-bit)'), { kind: 'windows-10' });
  assert.deepEqual(configKindOf('Microsoft Windows 7 (64-bit)'), { kind: 'windows-legacy', releases: ['7'] });
  assert.deepEqual(configKindOf('Microsoft Windows 8.x (64-bit)'), { kind: 'windows-legacy', releases: ['8', '8.1'] });
  assert.deepEqual(configKindOf('SUSE openSUSE (64-bit)'), { kind: 'opensuse-leap' });
  assert.deepEqual(configKindOf('Red Hat Fedora (64-bit)'), { kind: 'fedora' });
  assert.deepEqual(configKindOf('Other 4.x or later Linux (64-bit)'), { kind: 'other-linux' });
  assert.deepEqual(configKindOf('Other (32-bit)'), { kind: 'other' });
  assert.deepEqual(configKindOf('Debian GNU/Linux 12 (64-bit)'), { kind: 'debian', majors: [12] });
  // 'Microsoft ' 접두가 없는 값(사람이 적은 값 · 데모)도 같은 종류
  assert.deepEqual(configKindOf('Windows Server 2019'), { kind: 'windows-server', releases: ['2019'] });
  assert.deepEqual(configKindOf('Windows 10 (64-bit)'), { kind: 'windows-10' });
  assert.equal(configDiffers(identifyOs(MEASURED[2][0]), configKindOf('Windows Server 2019')), false);
  assert.equal(configKindOf('unknown'), null);
  assert.equal(configKindOf(''), null);
  assert.equal(configKindOf(null), null);
  // 비교 못 함 — 설정값 못 읽음 · 실제 OS 종류 모름
  assert.equal(configDiffers(identifyOs(MEASURED[0][0]), null), null);
  assert.equal(configDiffers(identifyOs(L('Kylin Linux', '10', 'Kylin Linux 10')), configKindOf('Other Linux (64-bit)')), null);
  // vSphere 가 함께 쓰는 유형 — 2012 유형 = 2012 R2 · CentOS N = Stream N · 8.x = 8.1 · openSUSE · Fedora(A-2 · 반증 D4)
  const same = (d, c) => configDiffers(identifyOs(d), configKindOf(c));
  assert.equal(same(W('Windows Server 2012 R2 Standard, 64-bit (Build 9600.1)', '9600.1', '9600'), 'Microsoft Windows Server 2012 (64-bit)'), false);
  assert.equal(same(L('CentOS Stream', '9', 'CentOS Stream 9'), 'CentOS 9 (64-bit)'), false);
  assert.equal(same(L('CentOS Stream', '9', 'CentOS Stream 9'), 'CentOS 8 (64-bit)'), true);
  assert.equal(same(W('Windows 8.1 Pro, 64-bit (Build 9600.1)', '9600.1', '9600'), 'Microsoft Windows 8.x (64-bit)'), false);
  assert.equal(same(L('openSUSE Leap', '15.5', 'openSUSE Leap 15.5'), 'SUSE openSUSE (64-bit)'), false);
  assert.equal(same(L('Fedora Linux', '40', 'Fedora Linux 40'), 'Red Hat Fedora (64-bit)'), false);
  // 실제 버전을 모르면 '비교 못 함'(같음이 아니다 · 반증 D5)
  assert.equal(same(W('Windows Server Datacenter, 64-bit (Build 99999.1)', '99999.1', '99999'), 'Microsoft Windows Server 2022 (64-bit)'), null);
  // SAC · 연간 채널은 같은 세대 LTSC 연도로 비교(A2-N3) — 23H2 는 2022 세대, 1809 는 2019 세대
  assert.equal(same(W('Windows Server Datacenter, 64-bit (Build 25398.1)', '25398.1', '25398'), 'Microsoft Windows Server 2016 or later (64-bit)'), false);
  assert.equal(same(W('Windows Server, version 1809 Datacenter (Build 17763.1)', '17763.1', '17763'), 'Microsoft Windows Server 2019 (64-bit)'), false);
  assert.equal(same(W('Windows Server, version 1809 Datacenter (Build 17763.1)', '17763.1', '17763'), 'Microsoft Windows Server 2016 or later (64-bit)'), false);
  // 연도 · 표식 없는 17763 은 버전 모름 → 비교 못 함
  assert.equal(same(W('Windows Server, 64-bit (Build 17763.1879)', '17763.1879', '17763'), 'Microsoft Windows Server 2019 (64-bit)'), null);
  // 2008 R2 는 전용 유형이 있다 — 'Server 2008' 설정은 2008 R2 와 다르다(A2-N2 · 반증 2회차 N3)
  assert.equal(same(W('Windows Server 2008 R2 Enterprise (Build 7601.24544)', '7601.24544', '7601'), 'Microsoft Windows Server 2008 (64-bit)'), true);
  // 같은 종류 · 다른 주 버전(변이 E-2 1) · 2016 or later 에 실제 2016(변이 E-2 7)
  assert.equal(same(L('Red Hat Enterprise Linux', '8.4', 'Red Hat Enterprise Linux 8.4 (Ootpa)'), 'Red Hat Enterprise Linux 9 (64-bit)'), true);
  assert.equal(same(W('Windows Server 2016, 64-bit (Build 14393.7426)', '14393.7426', '14393'), 'Microsoft Windows Server 2016 or later (64-bit)'), false);
  assert.equal(same(L('Red Hat Enterprise Linux', null, 'Red Hat Enterprise Linux'), 'Red Hat Enterprise Linux 7 (64-bit)'), null);
  // 2016 or later 인데 실제가 2012 R2 면 다르다
  assert.equal(configDiffers(identifyOs(W('Windows Server 2012 R2', '9600.1', '9600')), configKindOf('Microsoft Windows Server 2016 or later (64-bit)')), true);
});

// 시험용 기준 표 — 실제 표(LIFECYCLE)와 별개로 판정 규칙만 고정한다.
const T = {
  rocky: { policy: 'latestMinor', majors: { 9: { end: '2032-05-31', latestMinor: 6 }, 8: { end: '2029-05-31', latestMinor: 10 } } },
  rhel: { policy: 'latestMinor', majors: { 9: { end: '2032-05-31', latestMinor: 6, eus: { 4: '2026-04-30', 2: '2025-05-31' } }, 7: { end: '2024-06-30', ext: [{ name: 'ELS', end: '2028-06-30' }] }, 8: { end: '2020-01-01', ext: [{ name: 'ELS', end: null }] } } },
  centos: { policy: 'major', majors: { 7: { end: '2024-06-30' } } },
  debian: { policy: 'major', majors: { 12: { end: '2028-06-30', softEnd: '2026-07-11', softNote: 'LTS' } } },
  ubuntu: { policy: 'version', versions: { '20.04 LTS': { end: '2025-05-31', ext: [{ name: 'ESM', end: '2030-04-30' }, { name: 'Legacy', end: '2035-04-30' }] } } },
  photon: { policy: 'version', versions: { '3.0': { state: 'ended', grade: 'official' }, '5.0': { state: 'active' } } },
  'windows-10': { policy: 'version', versions: { 1909: { end: '2022-05-10', endOther: '2021-05-11' }, '22H2': { end: '2025-10-14', ext: [{ name: 'ESU', end: '2028-10-10' }] }, 'LTSC 2021': { end: '2027-01-12', endIot: '2032-01-13' } } },
};
const at = (d) => Date.parse(`${d}T12:00:00Z`);

test('F 지원 상태 판정 — 경계일 · 유료 연장 · 최신 마이너 · 함대 최신 · 마이너 모름 · 연장 커널 · EUS · 에디션 · 기준 없음', () => {
  const id = (x) => identifyOs(x);
  const R = (v) => id(L('Rocky Linux', v, `Rocky Linux ${v}`));
  // 경계: 그날(UTC 하루 끝)까지는 지원 중 — 마지막 1초의 끝(999ms)까지(B-11)
  assert.equal(lifecycleOf(id(L('CentOS Linux', '7', 'CentOS Linux 7')), { now: Date.parse('2024-06-30T23:59:59.999Z'), table: T }).status, 'supported');
  assert.equal(lifecycleOf(id(L('CentOS Linux', '7', 'CentOS Linux 7')), { now: Date.parse('2024-07-01T00:00:00Z'), table: T }).status, 'ended');
  // 최신 마이너
  assert.equal(lifecycleOf(R('9.6'), { now: at('2026-12-01'), table: T }).status, 'supported');
  const old = lifecycleOf(R('9.4'), { now: at('2026-12-01'), table: T });
  assert.equal(old.status, 'notLatestMinor'); assert.equal(old.latest, '9.6'); assert.equal(old.end, '2032-05-31');
  // 함대가 표보다 높은 마이너를 보고했으면 그것이 최신(표가 낡아도 9.6 을 '지원 중' 으로 말하지 않는다)
  assert.equal(lifecycleOf(R('9.6'), { now: at('2026-12-01'), table: T, fleetMaxMinor: 8 }).status, 'notLatestMinor');
  assert.equal(lifecycleOf(R('9.6'), { now: at('2026-12-01'), table: T, fleetMaxMinor: 8 }).latest, '9.8');
  // 함대 최대가 표보다 낮아도 표가 이긴다
  assert.equal(lifecycleOf(R('9.5'), { now: at('2026-12-01'), table: T, fleetMaxMinor: 5 }).status, 'notLatestMinor');
  // 마이너 모름
  assert.equal(lifecycleOf(R('9'), { now: at('2026-12-01'), table: T }).status, 'minorUnknown');
  // 주 버전 기준 없음
  assert.equal(lifecycleOf(R('10.0'), { now: at('2026-12-01'), table: T }).status, 'unknown');
  // 연장 지원 커널 — 최신 마이너가 아니어도 · 끝났어도
  const els = { ...L('Rocky Linux', '9.2', 'Rocky Linux 9.2'), kernelVersion: '5.14.0-284.1101.el9_2.tuxcare.7.els15.x86_64' };
  assert.equal(lifecycleOf(id(els), { now: at('2026-12-01'), table: T }).status, 'extendedKernel');
  const c7els = { ...L('CentOS Linux', '7', 'CentOS Linux 7'), kernelVersion: '3.10.0-1160.119.1.el7.tuxcare.els2.x86_64' };
  assert.equal(lifecycleOf(id(c7els), { now: at('2026-12-01'), table: T }).status, 'extendedKernel');
  // RHEL EUS — 기한 안이면 note · 지났으면 note 없음
  const r94 = id(L('Red Hat Enterprise Linux', '9.4', 'Red Hat Enterprise Linux 9.4 (Plow)'));
  assert.equal(lifecycleOf(r94, { now: at('2026-03-01'), table: T }).note, 'EUS(유료) 가입 시 2026-04-30 까지');
  // 끝난 EUS 를 '지원될 수 있다' 로 쓰지 않는다(B-1)
  assert.equal(lifecycleOf(r94, { now: at('2026-12-01'), table: T }).note, '최신 마이너로 올려야 업데이트를 받습니다 — 이 마이너의 EUS 도 2026-04-30 에 끝났습니다');
  // EUS 끝이 표에 없는 마이너는 종류의 일반 설명(실제 표)
  assert.equal(lifecycleOf(id(L('Red Hat Enterprise Linux', '9.5', 'x')), { now: at('2026-12-01') }).note, LIFECYCLE.rhel.minorNote);
  assert.match(lifecycleOf(r94, { now: at('2026-12-01') }).note, /EUS 도 2026-04-30 에 끝났습니다/);
  // RHEL 7 — 표준 끝 · 유료 연장 남음
  const r7 = lifecycleOf(id(L('Red Hat Enterprise Linux Server', '7.9', 'Red Hat Enterprise Linux Server 7.9 (Maipo)')), { now: at('2026-12-01'), table: T });
  assert.equal(r7.status, 'standardEnded'); assert.equal(r7.note, 'ELS 가입 시 2028-06-30 까지'); assert.equal(r7.extEnd, '2028-06-30');
  assert.equal(lifecycleOf(id(L('Red Hat Enterprise Linux Server', '7.9', 'x')), { now: at('2029-01-01'), table: T }).status, 'ended');
  // 끝나는 날을 모르는 유료 연장은 끝나지 않은 것으로(있다는 것만) — 'ended' 로 단정하지 않는다
  const r8 = lifecycleOf(id(L('Red Hat Enterprise Linux', '8.10', 'x')), { now: at('2026-12-01'), table: T });
  assert.equal(r8.status, 'standardEnded'); assert.equal(r8.note, 'ELS — 끝나는 날은 기준 표에 없습니다'); assert.equal(r8.extEnd, null);
  // Ubuntu — 연장 단계가 둘: ESM 이 끝나면 다음 단계(Legacy)
  const u = (d) => lifecycleOf(id(L('Ubuntu', '20.04', 'Ubuntu 20.04.6 LTS')), { now: at(d), table: T });
  assert.equal(u('2026-12-01').status, 'standardEnded'); assert.equal(u('2026-12-01').note, 'ESM 가입 시 2030-04-30 까지'); assert.equal(u('2026-12-01').extEnd, '2035-04-30');
  assert.equal(u('2031-01-01').note, 'Legacy 가입 시 2035-04-30 까지');
  assert.equal(u('2036-01-01').status, 'ended');
  assert.equal(u('2025-01-01').status, 'supported');
  // Debian — 정규 보안 지원이 끝나면 LTS 기간 note(지원 중)
  const deb = (d) => lifecycleOf(id(L('Debian GNU/Linux', '12', 'Debian GNU/Linux 12 (bookworm)')), { now: at(d), table: T });
  assert.equal(deb('2026-01-01').note, null); assert.equal(deb('2026-12-01').note, 'LTS'); assert.equal(deb('2026-12-01').status, 'supported');
  // Photon — 날짜 없이 공식 상태만(끝나는 날을 지어내지 않는다)
  const ph = (v) => lifecycleOf(id(L('VMware Photon OS', v, 'VMware Photon OS/Linux')), { now: at('2026-12-01'), table: T });
  assert.equal(ph('3.0').status, 'ended'); assert.equal(ph('3.0').end, null); assert.equal(ph('3.0').grade, 'official');
  assert.equal(ph('5.0').status, 'supported'); assert.equal(ph('4.0').status, 'unknown');
  // IoT LTSC 는 끝이 다르다
  const iot = id(W('Windows 10 IoT Enterprise LTSC 2021, 64-bit (Build 19044.5000)', '19044.5000', '19044'));
  assert.equal(iot.version, 'LTSC 2021');
  assert.equal(lifecycleOf(iot, { now: at('2028-01-01'), table: T }).status, 'supported');
  assert.equal(lifecycleOf(id(W('Windows 10 Enterprise LTSC 2021, 64-bit (Build 19044.5000)', '19044.5000', '19044')), { now: at('2028-01-01'), table: T }).status, 'ended');
  // Windows 10 — Enterprise 와 그 밖 에디션의 끝이 다르다
  const ent = id(W('Windows 10 Enterprise, 64-bit (Build 18363.657)', '18363.657', '18363'));
  const pro = id(W('Windows 10 Pro, 64-bit (Build 18363.657)', '18363.657', '18363'));
  assert.equal(lifecycleOf(ent, { now: at('2021-12-01'), table: T }).status, 'supported');
  assert.equal(lifecycleOf(pro, { now: at('2021-12-01'), table: T }).status, 'ended');
  assert.equal(lifecycleOf(pro, { now: at('2021-12-01'), table: T }).end, '2021-05-11');
  // 종류 모름 · 표 없음
  assert.equal(lifecycleOf(id(L('Kylin', '10', 'Kylin 10')), { table: T }).status, 'unknown');
  assert.equal(lifecycleOf(null, { table: T }).status, 'unknown');
  assert.equal(lifecycleOf(id(L('Debian GNU/Linux', '11', 'Debian 11')), { table: T }).status, 'unknown');
  // 모든 결과 상태는 LIFE_STATUS 안
  for (const v of ['9.6', '9.4', '9', '10.0']) assert.ok(LIFE_STATUS.includes(lifecycleOf(R(v), { table: T }).status));
});

test('G 실제 기준 표 — 형식 · 종류 키 · 날짜 · 출처 문서', () => {
  assert.match(LIFECYCLE_AS_OF, /^\d{4}-\d{2}-\d{2}$/);
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const src = fs.readFileSync(new URL('../../docs/design/real-os/lifecycle-sources.md', import.meta.url), 'utf8');
  for (const [kind, t] of Object.entries(LIFECYCLE)) {
    assert.ok(Object.hasOwn(OS_KINDS, kind), `모르는 종류 키 ${kind}`);
    assert.ok(['latestMinor', 'major', 'version'].includes(t.policy), kind);
    const recs = t.policy === 'version' ? Object.entries(t.versions || {}) : Object.entries(t.majors || {});
    assert.ok(recs.length > 0, kind);
    for (const [k, r] of recs) {
      assert.ok(['official', 'indirect'].includes(r.grade), `${kind} ${k} 확인 등급 없음`);
      if (r.state) { assert.ok(['ended', 'active'].includes(r.state), `${kind} ${k}`); assert.equal(r.end, undefined, `${kind} ${k} 상태 행에 날짜`); continue; }
      for (const f of ['end', 'endOther', 'endIot', 'softEnd']) if (r[f] != null) { assert.match(r[f], DATE, `${kind} ${k} ${f}`); assert.ok(Number.isFinite(Date.parse(r[f])), `${kind} ${k} ${f}`); }
      assert.ok(r.end, `${kind} ${k} end 없음`);
      let prev = r.end;
      for (const st of r.ext || []) {
        assert.ok(typeof st.name === 'string' && st.name, `${kind} ${k} 연장 이름`);
        if (st.end == null) continue;
        assert.match(st.end, DATE); assert.ok(st.end > prev, `${kind} ${k} 연장 단계가 앞 단계보다 앞`); prev = st.end;
      }
      if (r.softEnd) assert.ok(r.softEnd < r.end, `${kind} ${k} softEnd`);
      for (const e of Object.values(r.eus || {})) assert.match(e, DATE);
      if (t.policy === 'latestMinor') assert.ok(r.latestMinor == null || Number.isSafeInteger(r.latestMinor), `${kind} ${k}`);
    }
    // 출처 문서에 그 종류의 절이 있어야 한다(날짜만 있고 근거가 없는 표가 되지 않게)
    assert.ok(src.includes(`\`${kind}\``), `lifecycle-sources.md 에 ${kind} 절 없음`);
    // 표의 모든 날짜 · 최신 마이너가 출처 문서의 **그 종류 절** 안에 글자로 있어야 한다(5축 점검 B-3 · B2-N8 — 값 단위 누락 · 다른 절의 같은 날짜로 통과하지 않게)
    const head = src.indexOf(`\`${kind}\``);
    const sec = src.slice(src.lastIndexOf('\n## ', head), (() => { const e = src.indexOf('\n## ', head); return e < 0 ? src.length : e; })());
    for (const [k, r] of recs) {
      const dates = [r.end, r.endOther, r.endIot, r.softEnd, r.activeEnd, ...(r.ext || []).map((x) => x.end), ...Object.values(r.eus || {})].filter(Boolean);
      for (const d of dates) assert.ok(sec.includes(d), `${kind} ${k} 의 ${d} 가 출처 문서의 ${kind} 절에 없음`);
      if (Number.isSafeInteger(r.latestMinor)) assert.ok(sec.includes(`${k}.${r.latestMinor}`), `${kind} ${k} 최신 마이너 ${k}.${r.latestMinor} 가 절에 없음`);
    }
  }
  // 버전 행 글자는 판정 코어가 만드는 모양과 같아야 한다(키가 안 맞으면 영원히 '기준 없음')
  const winSrv = LIFECYCLE['windows-server'];
  if (winSrv) for (const k of Object.keys(winSrv.versions)) assert.match(k, /^(20\d\d( R2)?|SAC (\d{4}|\d\dH\d)|AC \d\dH\d)$/, k);
  const ubu = LIFECYCLE.ubuntu;
  if (ubu) for (const k of Object.keys(ubu.versions)) assert.match(k, /^\d{2}\.\d{2}( LTS)?$/, k);
  const sles = LIFECYCLE.sles;
  if (sles) for (const k of Object.keys(sles.versions)) assert.match(k, /^\d{2}( SP\d+)?$/, k);
});

test('H 실제 기준 표로 실측 표본 판정(2026-12-01 기준) — 기준 없음이면 그 사실을 드러낸다', () => {
  const now = at('2026-12-01');
  const got = {};
  for (const [d] of MEASURED) { const id = identifyOs(d); got[`${id.kind} ${id.version}`] = lifecycleOf(id, { now }).status; }
  // 기준 표가 채워졌다면 실측에서 가장 많은 종류는 '기준 없음' 이면 안 된다
  for (const k of ['rocky 9.4', 'centos 7', 'windows-server 2019', 'ubuntu 20.04 LTS']) assert.notEqual(got[k], 'unknown', `${k} 기준 없음`);
  assert.equal(got['centos 7'], 'ended');
  assert.equal(got['centos 8'], 'ended');
  assert.equal(got['windows-server 2019'], 'supported');
  assert.equal(got['rocky 9.4'], 'notLatestMinor');
  assert.equal(got['alma 9.2'], 'extendedKernel');
});

const vmOf = (id, vc, d, extra = {}) => ({
  id, vcenterId: vc, powerState: 'POWERED_ON', template: false, toolsStatus: 'RUNNING', toolsVersion: '12352', host: 'esx1', hwVersion: 'vmx-19',
  guestOS: 'Red Hat Enterprise Linux 9 (64-bit)', cfg: {},
  gos: { at: 1, asked: true, parse: d ? 'ok' : null, detailed: d, extra: null, raw: null, vapp: null },
  ...extra,
});

test('I 분류 결과 — 어플라이언스는 상태 경고에서 따로 · 설정값 비교 못 함 · 분류하지 못한 이름 · 버전 내림차순 · 함대 최신', () => {
  const R = (v) => L('Rocky Linux', v, `Rocky Linux ${v}`);
  const vms = [
    vmOf('a', 'vc1', R('9.4')), vmOf('b', 'vc1', R('9.4'), { guestOS: 'unknown' }), vmOf('c', 'vc1', R('9.6'), { guestOS: 'Rocky Linux (64-bit)' }),
    vmOf('d', 'vc1', R('9.4'), { gos: { at: 1, asked: true, parse: 'ok', detailed: R('9.4'), vapp: { name: 'X Appliance', vendor: 'X' } } }),
    vmOf('e', 'vc1', R('8.5'), { powerState: 'POWERED_OFF' }),
    vmOf('f', 'vc1', L('Kylin Linux Advanced Server', 'V10', 'Kylin Linux Advanced Server V10 (Lance)')),
  ];
  const p = buildOsProbe(vms, [{ id: 'vc1' }], [], { now: at('2026-12-01') });
  assert.equal(p.schema, PROBE_SCHEMA); assert.equal(PROBE_SCHEMA, 20);   // v3.80 natureManual · 19: natureRev(시안 ③) · 20: osNoConfig · storeUnavailable
  const c = p.classify;
  assert.equal(c.asOf, LIFECYCLE_AS_OF);
  assert.equal(c.summary.vms, 6);
  assert.equal(c.summary.appliance, 1);
  assert.equal(c.summary.unclassified, 1);
  const rocky = c.kinds.find((k) => k.kind === 'rocky');
  assert.equal(rocky.count, 5); assert.equal(rocky.appliance, 1); assert.equal(rocky.poweredOn, 4);
  assert.deepEqual(rocky.versions.map((v) => v.version), ['9.6', '9.4', '8.5']);
  const v94 = rocky.versions.find((v) => v.version === '9.4');
  assert.equal(v94.count, 3); assert.equal(v94.appliance, 1);
  // 설정값: a=RHEL 9 → 다름, b=unknown → 비교 못 함, d=RHEL 9 → 다름(어플라이언스도 설정값 비교는 센다)
  assert.equal(v94.configDiff, 2); assert.equal(v94.configUnread, 1);
  const v96 = rocky.versions.find((v) => v.version === '9.6');   // 설정값과 같음(false)은 비교 못 함에 들어가지 않는다(변이 E-2 3)
  assert.equal(v96.configDiff, 0); assert.equal(v96.configUnread, 0);
  // 상태 수는 어플라이언스를 뺀다(9.4 일반 VM 2대)
  const st94 = Object.values(v94.status).reduce((a, b) => a + b, 0);
  assert.equal(st94, 2);
  // 요약 상태 합 + 어플라이언스 + 분류 못 함 = 보고 있는 VM
  const sum = LIFE_STATUS.reduce((a, k) => a + c.summary[k], 0);
  assert.equal(sum + c.summary.appliance + c.summary.unclassified, c.summary.vms);
  assert.deepEqual(c.unclassified.map((u) => [u.name, u.version, u.count]), [['Kylin Linux Advanced Server', '10', 1]]);
  // 함대 최신: 9.6 이 보였으므로 9.4 의 latest 는 적어도 9.6
  if (v94.latest) assert.ok(Number(v94.latest.split('.')[1]) >= 6);
});

test('I2 행의 기한 · 설명은 VM 순서와 무관 — 대표 판정 · 에디션별 끝 · 에디션 모름 보류(B-6 · B-2)', () => {
  const now = at('2026-12-01');
  const E = (x) => ({ id: identifyOs(x), on: true, template: false, appliance: false, managed: false, diff: false, old: false });
  const els = { ...L('AlmaLinux', '9.2', 'AlmaLinux 9.2'), kernelVersion: '5.14.0-284.1101.el9_2.tuxcare.7.els15.x86_64' };
  for (const order of [[els, L('AlmaLinux', '9.2', 'AlmaLinux 9.2')], [L('AlmaLinux', '9.2', 'AlmaLinux 9.2'), els]]) {
    const v = buildClassify(order.map(E), now).kinds[0].versions[0];
    assert.equal(v.els, 1); assert.equal(v.status.extendedKernel, 1); assert.equal(v.status.notLatestMinor, 1);
    // 설명은 VM 마다 판정한 설명을 (상태, 설명)별로 — 연장 커널 1대 · 최신 마이너 아님 1대가 각자의 설명으로
    assert.deepEqual(v.notes.map((x) => [x.status, x.count]).sort(), [['extendedKernel', 1], ['notLatestMinor', 1]]);
    assert.equal(v.notes.find((x) => x.status === 'notLatestMinor').note, LIFECYCLE.alma.minorNote);
  }
  const ent = W('Windows 10 IoT Enterprise LTSC 2021, 64-bit (Build 19044.5000)', '19044.5000', '19044');
  const ltsc = W('Windows 10 Enterprise LTSC 2021, 64-bit (Build 19044.5000)', '19044.5000', '19044');
  const a = buildClassify([E(ent), E(ltsc)], now).kinds[0].versions[0];
  const b = buildClassify([E(ltsc), E(ent)], now).kinds[0].versions[0];
  assert.deepEqual({ end: a.end, notes: a.notes, ee: a.editionEnds }, { end: b.end, notes: b.notes, ee: b.editionEnds });
  assert.deepEqual(a.editionEnds, { ent: '2027-01-12', other: null, iot: '2032-01-13' });
  // 에디션을 못 읽은 Windows 11 — 두 갈래 판정이 다르면 보류(짧은 기한으로 '지원 종료' 를 단정하지 않는다)
  const noEd = lifecycleOf(identifyOs(W('Windows 11, 64-bit (Build 26100.1)', '26100.1', '26100')), { now });
  assert.equal(noEd.status, 'editionUnknown');
  assert.equal(lifecycleOf(identifyOs(W('Windows 11 Enterprise, 64-bit (Build 26100.1)', '26100.1', '26100')), { now }).status, 'supported');
  assert.equal(lifecycleOf(identifyOs(W('Windows 11 Pro, 64-bit (Build 26100.1)', '26100.1', '26100')), { now }).status, 'ended');
  // 'Pro Education' 은 Enterprise 기한이 아니다(B-5)
  assert.equal(lifecycleOf(identifyOs(W('Windows 11 Pro Education, 64-bit (Build 26100.1)', '26100.1', '26100')), { now }).status, 'ended');
  // 두 갈래가 같은 판정이면 보류하지 않는다(둘 다 끝남)
  assert.equal(lifecycleOf(identifyOs(W('Windows 10, 64-bit (Build 18363.1)', '18363.1', '18363')), { now }).status, 'ended');
});

test('I3 함대 최신 마이너 — 정식판 일반 VM 2대 이상 · 표보다 1 이하로 앞선 값 · 활성 지원 끝난 주 버전은 받지 않는다(C-3 · B-4 · C2-4 · B2-N5 · 반증 D2 · 2회차 N2)', () => {
  const now = at('2026-12-01');
  const E = (x, extra = {}) => ({ id: identifyOs(x), on: true, template: false, appliance: false, managed: false, diff: false, old: false, ...extra });
  const R = (v, p = `Rocky Linux ${v}`) => L('Rocky Linux', v, p);
  const base = Array.from({ length: 5 }, () => E(R('9.9')));
  const st = (c, ver = '9.9') => c.kinds[0].versions.find((v) => v.version === ver).status;
  assert.equal(st(buildClassify(base, now)).supported, 5);
  const two = (f) => [f(), f()];
  for (const [label, extra] of [
    ['표보다 2 앞섬', two(() => E(R('9.11')))],
    ['시험판', two(() => E(R('9.10', 'Rocky Linux 9.10 Beta')))],
    ['템플릿', two(() => E(R('9.10'), { template: true }))],
    ['어플라이언스', two(() => E(R('9.10'), { appliance: true }))],
    ['한 대뿐', [E(R('9.10'))]],
  ]) assert.equal(st(buildClassify([...base, ...extra], now)).supported, 5, label);
  // 정식판 일반 VM 2대가 표보다 1 앞선 마이너를 보고하면 그것이 최신(표가 낡았을 때)
  const c = buildClassify([...base, E(R('9.10')), E(R('9.10'))], now);
  const v99 = c.kinds[0].versions.find((v) => v.version === '9.9');
  assert.equal(v99.status.notLatestMinor, 5); assert.equal(v99.latest, '9.10'); assert.equal(v99.latestFrom, 'fleet');
  // 활성 지원이 끝난 주 버전(Rocky 8 — 2024-05-31)은 표의 8.10 이 마지막 — '8.11' 이 여럿이어도 받지 않는다
  const r8 = buildClassify([E(R('8.10')), E(R('8.10')), E(R('8.11')), E(R('8.11'))], now);
  assert.equal(st(r8, '8.10').supported, 2);
});

test('I3b 반증 3회차 — 시험판 첫 VM · LTSC 후보 · 표 작성일 기준 closed · 판정 기억 열쇠(R1 · R2 · R3 · R4)', () => {
  const now = at('2026-12-01');
  const E = (x, extra = {}) => ({ id: identifyOs(x), on: true, template: false, appliance: false, managed: false, diff: false, old: false, ...extra });
  const ga = () => E(L('Red Hat Enterprise Linux', '9.4', 'Red Hat Enterprise Linux 9.4 (Plow)'));
  const beta = E(L('Red Hat Enterprise Linux', '9.4', 'Red Hat Enterprise Linux 9.4 Beta'));
  // R1: 첫 VM 이 시험판이어도 행의 기한 · 설명은 정식판 기준(순서와 무관)
  const a = buildClassify([beta, ga(), ga()], now).kinds[0].versions[0];
  const b = buildClassify([ga(), ga(), beta], now).kinds[0].versions[0];
  assert.deepEqual({ end: a.end, notes: a.notes, latest: a.latest }, { end: b.end, notes: b.notes, latest: b.latest });
  // 시험판 VM 의 설명은 그 VM 수로 남는다(행이 시험판뿐이어도 '판정하지 않음' 이 보인다 · 반증 7회차 U2)
  assert.deepEqual(a.notes.find((x) => x.status === 'prerelease')?.count, 1);
  const onlyBeta = buildClassify([beta, beta], now).kinds[0].versions[0];
  assert.equal(onlyBeta.status.prerelease, 2); assert.match(onlyBeta.notes[0].note, /시험판/); assert.equal(onlyBeta.notes[0].count, 2);
  // 어플라이언스만 있는 행 — 상태 수가 없으니 설명도 없다(표의 기한 사실만)
  const onlyApp = buildClassify([E(W('Windows 10 Enterprise, 64-bit (Build 17763.1)', '17763.1', '17763'), { appliance: true }), E(W('Windows 10 Enterprise, 64-bit (Build 17763.1)', '17763.1', '17763'), { appliance: true })], now).kinds[0].versions[0];
  assert.deepEqual(onlyApp.notes, []); assert.equal(onlyApp.end, '2021-05-11');
  assert.equal(a.end, '2032-05-31'); assert.equal(a.status.prerelease, 1); assert.equal(a.status.notLatestMinor, 2);
  // R2: 이름에 'LTSC' 가 없는 LTSC 빌드 — Enterprise · 에디션 모름은 보류, Pro 는 일반 채널(Pro 는 LTSC 가 없다)
  const w = (p, b2) => lifecycleOf(identifyOs(W(p, `${b2}.1`, String(b2))), { now });
  assert.equal(w('Windows 10 Enterprise, 64-bit (Build 17763.1)', 17763).status, 'editionUnknown');
  assert.match(w('Windows 10 Enterprise, 64-bit (Build 17763.1)', 17763).note, /LTSC 2019 2029-01-09/);
  assert.equal(w('Windows 10, 64-bit (Build 19044.1)', 19044).status, 'editionUnknown');
  assert.equal(w('Windows 10 Pro, 64-bit (Build 17763.1)', 17763).status, 'ended');
  // 반증 4회차 Q1: Education 은 LTSC 판이 없다 — 보류하지 않고 일반 채널로
  assert.equal(w('Windows 10 Education, 64-bit (Build 17763.1)', 17763).status, 'ended');
  assert.equal(w('Windows 10 Education, 64-bit (Build 19044.1)', 19044).status, 'ended');
  // Q3: 보류 설명에 LTSC 쪽 유료 연장 · IoT 끝까지
  assert.match(w('Windows 10 Enterprise, 64-bit (Build 14393.1)', 14393).note, /LTSB 2016 2026-10-13 · ESU\(유료\) 2029-10-13/);
  assert.match(w('Windows 10, 64-bit (Build 19044.1)', 19044).note, /LTSC 2021 2027-01-12 · ESU\(유료\) 2030-01-12 · IoT 2032-01-13/);
  // Q2: Pro 가 다수인 행에도 보류된 VM 이 있으면 설명이 붙는다
  const mix = buildClassify([...Array.from({ length: 3 }, () => E(W('Windows 10 Pro, 64-bit (Build 17763.1)', '17763.1', '17763'))), E(W('Windows 10 Enterprise, 64-bit (Build 17763.1)', '17763.1', '17763')), E(W('Windows 10 Enterprise, 64-bit (Build 17763.1)', '17763.1', '17763'))], now).kinds[0].versions[0];
  assert.equal(mix.status.ended, 3); assert.equal(mix.status.editionUnknown, 2);
  assert.deepEqual(mix.notes.map((x) => [x.status, x.count]), [['editionUnknown', 2]]);
  assert.match(mix.notes[0].note, /LTSC 여부/);
  // 반증 7회차 U1 — Pro 2 · Home 2 · Enterprise 3: 다수(지원 종료 4)와 보류 3 이 각자의 수로(대표 하나로 행을 설명하지 않는다)
  const u1 = buildClassify([...['Pro', 'Pro', 'Home', 'Home', 'Enterprise', 'Enterprise', 'Enterprise'].map((ed) => E(W(`Windows 10 ${ed}, 64-bit (Build 17763.1)`, '17763.1', '17763')))], now).kinds[0].versions[0];
  assert.equal(u1.status.ended, 4); assert.equal(u1.status.editionUnknown, 3);
  assert.deepEqual(u1.notes.map((x) => [x.status, x.count]), [['editionUnknown', 3]]);
  assert.equal(u1.end, '2021-05-11'); assert.deepEqual(u1.editionEnds, { ent: '2021-05-11', other: '2020-11-10', iot: null });
  assert.equal(w('Windows 10 Enterprise LTSC 2019, 64-bit (Build 17763.1)', 17763).status, 'supported');
  assert.equal(w('Windows 10 Enterprise, 64-bit (Build 18363.1)', 18363).status, 'ended');   // LTSC 와 겹치지 않는 빌드는 그대로
  assert.equal(identifyOs(W('Windows 10 Enterprise, 64-bit (Build 18363.1)', '18363.1', '18363')).ltscCandidate, undefined);
  // R3: closed 는 표를 만든 날 기준 — 지금 Rocky 8 은 닫힘, Rocky 9 는 activeEnd(2027-05-31)가 지나도 표가 그 뒤의 마지막 마이너를 모르므로 열림
  assert.deepEqual(tableLatestMinor('rocky', 8), { latest: 10, closed: true });
  assert.deepEqual(tableLatestMinor('rocky', 9, undefined, Date.parse('2027-06-02T00:00:00Z')), { latest: 9, closed: false });
  const r9 = (d) => buildClassify([...Array.from({ length: 3 }, () => E(L('Rocky Linux', '9.9', 'Rocky Linux 9.9'))), E(L('Rocky Linux', '9.10', 'Rocky Linux 9.10')), E(L('Rocky Linux', '9.10', 'Rocky Linux 9.10'))], at(d))
    .kinds[0].versions.find((v) => v.version === '9.9').status.notLatestMinor;
  assert.equal(r9('2026-12-01'), 3); assert.equal(r9('2027-06-02'), 3);   // 날짜만 지나 판정이 바뀌지 않는다
  // R4: 구분 글자(U+0001)를 품은 두 보고가 같은 판정 기억을 쓰지 않는다
  const x1 = { familyName: 'Linux', distroName: 'Rocky Linux\u0001', distroVersion: '9.4', prettyName: 'x' };
  const x2 = { familyName: 'Linux', distroName: 'Rocky Linux', distroVersion: '\u00019.4', prettyName: 'x' };
  const p1 = buildOsProbe([vmOf('a', 'vc1', x1), vmOf('b', 'vc1', x2)], [{ id: 'vc1' }], [], { now: 2 }).classify;
  const p2 = buildOsProbe([vmOf('b', 'vc1', x2), vmOf('a', 'vc1', x1)], [{ id: 'vc1' }], [], { now: 2 }).classify;
  assert.deepEqual(p1.summary, p2.summary);
});

test('I8 판정 기억 — 열쇠는 판정이 읽는 칸 전부 · 기억 있는 집계 = VM 마다 직접 판정(순서를 섞어도 · 반증 5회차 S1)', () => {
  // ① 이 파일이 읽는 id.<칸> 을 전수로 뽑아 열쇠 함수가 모두 담는지 본다(판정 입력을 늘리고 열쇠를 잊으면 실패).
  const src = fs.readFileSync(new URL('../src/inventory/osLifecycle.js', import.meta.url), 'utf8');
  const fields = new Set([...src.matchAll(/\bid\.([a-zA-Z]+)/g)].map((m) => m[1]));
  const keySrc = lifeInputKey.toString();
  for (const f of fields) if (f !== 'ltsc') assert.ok(keySrc.includes(`id.${f}`), `lifeInputKey 가 id.${f} 를 담지 않음`);
  // ② 같은 빌드에 에디션 · 연장 커널 · 시험판이 섞인 보고 풀 — 결정적 섞기 20번마다 집계와 직접 판정이 같아야 한다.
  const now = at('2026-12-01');
  const pool = [
    ...['Enterprise', 'Education', 'Pro', 'Professional', 'Cloud', 'IoT Enterprise', 'Pro Education', 'Home', ''].flatMap((ed) => [17763, 19044, 26100, 14393, 18363].map((b) => W(`Windows 10${ed ? ` ${ed}` : ''}, 64-bit (Build ${b}.1)`, `${b}.1`, String(b)))),
    L('Rocky Linux', '9.4', 'Rocky Linux 9.4'), L('Rocky Linux', '9.4', 'Rocky Linux 9.4 Beta'), { ...L('Rocky Linux', '9.4', 'Rocky Linux 9.4'), kernelVersion: 'x.tuxcare.els' },
    L('Red Hat Enterprise Linux', '9.4', 'Red Hat Enterprise Linux 9.4'), L('CentOS Linux', '7', 'CentOS Linux 7'),
  ];
  const direct = {};
  for (const d of pool) { const id = identifyOs(d); if (!id.kind) continue; const k = `${id.kind} ${id.version}`; const st = lifecycleOf(id, { now }).status; direct[k] ??= {}; direct[k][st] = (direct[k][st] || 0) + 1; }
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let r = 0; r < 20; r += 1) {
    const order = [...pool].sort(() => rnd() - 0.5);
    const c = buildClassify(order.map((d) => ({ id: identifyOs(d), on: true, template: false, appliance: false, managed: false, diff: false, old: false })), now);
    const got = {};
    for (const k of c.kinds) for (const v of k.versions) { const st = Object.fromEntries(Object.entries(v.status).filter(([, n]) => n > 0)); got[`${k.kind} ${v.version}`] = st; }
    assert.deepEqual(got, direct, `섞기 ${r}`);
    // 행 설명(대표 판정)은 그 행의 다수 VM 상태와 같은 판정에서 나온다 — 대표 상태가 그 행의 상태 수에 실제로 있어야 한다(반증 6회차 T1)
    for (const k of c.kinds) for (const v of k.versions) {
      const top = Object.entries(v.status).filter(([, n2]) => n2 > 0).sort((a, b) => b[1] - a[1])[0];
      if (!top) continue;
      // 설명마다 그 상태의 VM 이 실제로 그만큼 있다(설명이 배지와 어긋나지 않는다 · 반증 6 · 7회차 T1 · U1 · U2)
      for (const x of v.notes) assert.ok((v.status[x.status] || 0) >= x.count, `${k.kind} ${v.version} 설명 ${x.status} ${x.count} > 상태 수`);
    }
  }
  // T1 재현 — Education 다수 1809 행: 상태는 지원 종료뿐, 설명은 보류가 아니다
  const edu = buildClassify(Array.from({ length: 5 }, () => ({ id: identifyOs(W('Windows 10 Education, 64-bit (Build 17763.1)', '17763.1', '17763')), on: true, template: false, appliance: false, managed: false, diff: false, old: false })), now).kinds[0].versions[0];
  assert.equal(edu.status.ended, 5); assert.ok(!edu.notes.some((x) => /보류/.test(x.note)), JSON.stringify(edu.notes));
});

test('I9 보고 판정 기억 · 시험 축 2회차 생존 변이 — 열쇠 칸 · CPE · 에디션 · 시험판 낱말 · 상한 섞기 · 상태 행 + 연장 커널 · 분해 모집단 · 표 사실 · 설명 상한', () => {
  const now = at('2026-12-01');
  // ① identifyOs 가 읽는 detail.<칸> · d.<칸> 을 전수로 뽑아 열쇠가 모두 담는지(열쇠에서 kernelVersion 을 빼도 시험이 통과했다)
  const src = fs.readFileSync(new URL('../src/inventory/osIdentity.js', import.meta.url), 'utf8');
  const fields = new Set([...src.matchAll(/\b(?:detail|d)\.([a-zA-Z]+)/g)].map((m) => m[1]));
  const keySrc = identityInputKey.toString();
  for (const f of fields) assert.ok(keySrc.includes(`d.${f}`), `identityInputKey 가 ${f} 를 담지 않음`);
  // 같은 보고에서 커널만 다른 두 VM(TuxCare)이 같은 기억을 쓰지 않는다
  const r92 = L('Rocky Linux', '9.2', 'Rocky Linux 9.2');
  const p2 = buildOsProbe([vmOf('a', 'vc1', r92), vmOf('b', 'vc1', { ...r92, kernelVersion: '5.14.0-284.1101.el9_2.tuxcare.7.els15.x86_64' })], [{ id: 'vc1' }], [], { now }).classify;
  const v92 = p2.kinds[0].versions[0];
  assert.equal(v92.els, 1); assert.equal(v92.status.extendedKernel, 1); assert.equal(v92.status.notLatestMinor, 1);
  // ② CPE — 다른 제품(RHCOS)은 CPE 로 되살아나지 않고, CentOS Stream 은 CPE(centos:centos)보다 이름이 이긴다
  assert.equal(identifyOs({ ...L('Red Hat Enterprise Linux CoreOS', '4.14', 'Red Hat Enterprise Linux CoreOS 414.92'), cpeString: 'cpe:/o:redhat:enterprise_linux:9::coreos' }).kind, null);
  assert.equal(identifyOs({ ...L('CentOS Stream', '9', 'CentOS Stream 9'), cpeString: 'cpe:/o:centos:centos:9' }).kind, 'centos-stream');
  // 이름이 하나는 다른 제품, 하나는 모름이면 다른 제품이 이긴다
  assert.equal(identifyOs({ familyName: 'Linux', distroName: 'Red Hat Enterprise Linux CoreOS', distroVersion: '4.14', prettyName: 'xyz 4.14', cpeString: 'cpe:/o:redhat:enterprise_linux:9' }).kind, null);
  // ③ Education 은 Enterprise 기한(긴 쪽) · 모르는 에디션 낱말은 보류 · 낱말 단위('Professional' 은 'pro' 가 아니다)
  const w11 = (ed) => lifecycleOf(identifyOs(W(`Windows 11 ${ed}, 64-bit (Build 26100.1)`, '26100.1', '26100')), { now }).status;
  assert.equal(w11('Education'), 'supported');
  assert.equal(w11('Business'), 'editionUnknown');
  assert.equal(w11('Professional'), 'editionUnknown');
  // ④ 시험판 낱말 각각
  for (const w of ['Beta', 'RC', 'Alpha', 'Preview', 'Insider Preview', 'Development']) assert.equal(identifyOs(L('Rocky Linux', '9.4', `Rocky Linux 9.4 ${w}`)).prerelease, true, w);
  assert.equal(identifyOs(L('Rocky Linux', '9.4', 'Rocky Linux 9.4 (Blue Onyx)')).prerelease, false);
  assert.equal(lifecycleOf(identifyOs(L('Rocky Linux', '9.4', 'Rocky Linux 9.4 Beta')), { now }).status, 'prerelease');
  // ⑤ 상한 고르기는 입력 순서와 무관(섞어서 넣는다)
  const entries = [];
  for (let m = 47; m >= 0; m -= 1) for (let i = 0; i < (m < 8 ? 10 : 1); i += 1) entries.push({ id: identifyOs(L('Rocky Linux', `8.${m}`, `Rocky Linux 8.${m}`)), on: true, template: false, appliance: false, managed: false, diff: false, old: false });
  const vs = buildClassify(entries.reverse().sort((a, b) => (a.id.minor * 7919) % 13 - (b.id.minor * 7919) % 13), now).kinds[0].versions.map((v) => v.version);
  for (let m = 0; m < 8; m += 1) assert.ok(vs.includes(`8.${m}`), `8.${m} 잘림(섞은 입력)`);
  for (let m = 40; m < 48; m += 1) assert.ok(!vs.includes(`8.${m}`), `8.${m} 남음(섞은 입력)`);
  // ⑥ 상태만 있는 행(CentOS 6) + 연장 커널 → 연장 지원 커널
  assert.equal(lifecycleOf({ ...identifyOs(L('CentOS Linux', '6', 'CentOS release 6.10')), elsKernel: true }, { now }).status, 'extendedKernel');
  assert.equal(lifecycleOf(identifyOs(L('CentOS Linux', '6', 'CentOS release 6.10')), { now }).status, 'ended');
  // ⑦ '2016 or later' 설정 + 버전 모르는 서버는 비교 못 함
  assert.equal(configDiffers(identifyOs(W('Windows Server Datacenter, 64-bit (Build 17763.1)', '17763.1', '17763')), configKindOf('Microsoft Windows Server 2016 or later (64-bit)')), null);
  // ⑧ 분해 모집단 — 보고 있음 쪽도 Tools 11.2 이상 · 실행 중만
  const ob = buildOsProbe([
    vmOf('a', 'vc1', null), vmOf('b', 'vc1', r92, { toolsVersion: '11296' }), vmOf('c', 'vc1', r92, { toolsStatus: 'NOT_RUNNING' }), vmOf('d', 'vc1', r92),
  ], [{ id: 'vc1' }], [], { now }).otherBreakdown;
  assert.deepEqual(ob.population, { reported: 1, missing: 1 });
  // ⑨ 기준 표 사실 — 연장 끝은 마지막 단계 · 상태만 있는 행 · 확인 등급
  const fu = lifecycleFacts(identifyOs(L('Ubuntu', '20.04', 'Ubuntu 20.04.6 LTS')));
  assert.equal(fu.extEnd, '2035-05-31'); assert.equal(fu.ext.length, 2); assert.equal(fu.grade, 'official');
  assert.equal(lifecycleFacts(identifyOs(L('VMware Photon OS', '5.0', 'VMware Photon OS/Linux'))).state, 'active');
  assert.equal(lifecycleFacts(identifyOs(L('SLES', '15.4', 'SUSE Linux Enterprise Server 15 SP4'))).grade, 'indirect');
  assert.deepEqual(lifecycleFacts(identifyOs(L('Kylin', '10', 'Kylin 10'))).end, null);
  // ⑩ 설명 상한 — 넘으면 잘라낸 수를 싣는다
  const many = buildClassify([
    { id: identifyOs(W('Windows 10 Enterprise, 64-bit (Build 17763.1)', '17763.1', '17763')), on: true, template: false, appliance: false, managed: false, diff: false, old: false },
    { id: identifyOs(W('Windows 10 Enterprise, 64-bit (Build 17763.1) Beta', '17763.1', '17763')), on: true, template: false, appliance: false, managed: false, diff: false, old: false },
  ], now, { noteMax: 1 }).kinds[0].versions[0];
  assert.equal(many.notes.length, 1); assert.equal(many.notesOmitted, 1);
});

test('I4 보고를 하나도 못 읽었으면 분류 · 분해는 null(0 이 아니다 · C-1 · D-1 · 반증 D7)', () => {
  const vms = [vmOf('a', 'vc1', null, { gos: undefined }), vmOf('b', 'vc1', null, { gos: undefined })];
  const p = buildOsProbe(vms, [{ id: 'vc1' }], [], { now: 2 });
  assert.equal(p.total.detailed, null);
  assert.equal(p.classify, null); assert.equal(p.otherBreakdown, null);
  const rest = buildOsProbe([vmOf('a', 'vc1', L('Rocky Linux', '9.9', 'x'))], [{ id: 'vc1', collectSource: 'rest' }], [], { now: 2 });
  assert.equal(rest.classify, null); assert.equal(rest.otherBreakdown, null);
});

test('I5 분류하지 못한 이름 — 이름 · 버전으로 갈리고 보고 이름은 여러 개 · 어플라이언스는 어플라이언스로(C-2 · D-5 · 반증 D8)', () => {
  const vms = [
    vmOf('a', 'vc1', W('Windows Thin PC, 32-bit (Build 7700.1)', '7700.1', '7700')),
    vmOf('b', 'vc1', W('Windows Thin PC, 32-bit (Build 7701.1)', '7701.1', '7701')),
    vmOf('c', 'vc1', L('openEuler', '22.03', 'openEuler 22.03 (LTS-SP3)')),
    vmOf('d', 'vc1', L('openEuler', '22.03', 'openEuler 22.03 (LTS-SP4)')),
    vmOf('e', 'vc1', L('Kylin Linux Advanced Server', 'V10', 'Kylin V10'), { gos: { at: 1, asked: true, parse: 'ok', detailed: L('Kylin Linux Advanced Server', 'V10', 'Kylin V10'), vapp: { name: 'K App', vendor: 'K' } } }),
  ];
  const c = buildOsProbe(vms, [{ id: 'vc1' }], [], { now: 2 }).classify;
  const rows = c.unclassified.map((u) => [u.name, u.version, u.count, u.appliance]);
  assert.deepEqual(rows.sort(), [['Kylin Linux Advanced Server', '10', 1, 1], ['Windows Thin PC', '7700', 1, 0], ['Windows Thin PC', '7701', 1, 0], ['openEuler', '22.03', 2, 0]].sort());
  const oe = c.unclassified.find((u) => u.name === 'openEuler');
  assert.equal(oe.reported.length, 2);
  assert.equal(c.summary.appliance, 1); assert.equal(c.summary.unclassified, 4);
  const sum = LIFE_STATUS.reduce((a, k) => a + c.summary[k], 0);
  assert.equal(sum + c.summary.appliance + c.summary.unclassified, c.summary.vms);
});

test('I6 버전 행 상한 — 많은 순으로 골라 버전 순으로(오래된 버전부터 잘리지 않게 · C-5)', () => {
  const entries = [];
  for (let m = 0; m < 48; m += 1) {
    const n = m < 8 ? 10 : 1;   // 8.0 ~ 8.7(가장 오래된 축)에 VM 이 많다
    for (let i = 0; i < n; i += 1) entries.push({ id: identifyOs(L('Rocky Linux', `8.${m}`, `Rocky Linux 8.${m}`)), on: true, template: false, appliance: false, managed: false, diff: false, old: false });
  }
  const k = buildClassify(entries, at('2026-12-01')).kinds[0];
  assert.equal(k.versions.length, 40); assert.equal(k.versionsOmitted, 8);
  const vs = k.versions.map((v) => v.version);
  for (let m = 0; m < 8; m += 1) assert.ok(vs.includes(`8.${m}`), `8.${m} 잘림`);
  // 같은 대수(1대)끼리는 오래된 버전을 남기고 새 버전부터 뺀다(C2-5 · 반증 2회차 N4)
  for (let m = 40; m < 48; m += 1) assert.ok(!vs.includes(`8.${m}`), `8.${m} 남음`);
  assert.equal(vs[0], '8.39');   // 늘어놓기는 버전 내림차순
});

test('I7 오래된 보고 · 시각 미상은 따로 센다(반증 D11 · C2-2)', () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  const d = L('CentOS Linux', '7', 'CentOS Linux 7');
  const G = (at) => ({ at, asked: true, parse: 'ok', detailed: d, vapp: null });
  const vms = [vmOf('a', 'vc1', d, { gos: G(now - 400 * 86_400_000) }), vmOf('b', 'vc1', d, { gos: G(now - 1000) }), vmOf('c', 'vc1', d, { gos: G(null) }), vmOf('e', 'vc1', d, { gos: G(now + 5000) })];
  const c = buildOsProbe(vms, [{ id: 'vc1' }], [], { now }).classify;
  assert.equal(c.summary.old, 1); assert.equal(c.kinds[0].versions[0].old, 1);
  assert.equal(c.summary.ageUnknown, 2); assert.equal(c.kinds[0].versions[0].ageUnknown, 2);
});

test('J 원인 미상 분해 — 모집단 · 칸 · 못 읽음 · 같은 이름 다른 판 · 정렬 · 범위 밖 호스트', () => {
  const vms = [
    vmOf('a', 'vc1', null, { host: 'old1' }), vmOf('b', 'vc1', null, { host: 'old1' }), vmOf('c', 'vc1', L('Rocky Linux', '9.4', 'Rocky Linux 9.4'), { host: 'new1' }),
    vmOf('d', 'vc1', null, { host: 'gone' }),                               // 호스트 목록에 없음 → ESXi 못 읽음
    vmOf('e', 'vc1', null, { host: 'dup' }),                                // 같은 이름 두 판 → 못 읽음
    vmOf('f', 'vc1', null, { powerState: 'POWERED_OFF' }),                  // 꺼짐 — 모집단 밖
    vmOf('g', 'vc1', null, { toolsVersion: '11296' }),                      // Tools 11.2 미만 — 밖
    vmOf('h', 'vc1', null, { template: true }),                             // 템플릿 — 밖
    vmOf('i', 'vc1', null, { toolsStatus: 'NOT_RUNNING' }),                 // Tools 미실행 — 밖
    vmOf('j', 'vc1', null, { gos: { at: 1, asked: true, parse: 'malformed', detailed: null, raw: 'x', vapp: null } }),   // 원인을 아는 사유 — 밖
    vmOf('k', 'vc1', null, { gos: { at: 1, asked: false, parse: null, detailed: null, raw: null, vapp: null } }),        // 묻지 않음 — 밖
    vmOf('l', 'vc1', null, { guestOS: 'Microsoft Windows Server 2019 (64-bit)', hwVersion: 'unknown' }),
    vmOf('m', 'vc1', L('Rocky Linux', '9.4', 'x'), { powerState: 'POWERED_OFF' }),   // 꺼짐 + 보고 있음(Tools 상태가 늦게 갱신된 스냅샷) — 밖(변이 E-2 4)
  ];
  const hosts = [
    { vcenterId: 'vc1', name: 'old1', version: '7.0.3' }, { vcenterId: 'vc1', name: 'new1', version: '8.0.3' },
    { vcenterId: 'vc1', name: 'dup', version: '7.0.3' }, { vcenterId: 'vc1', name: 'dup', version: '8.0.2' },
    { vcenterId: 'vc2', name: 'gone', version: '6.7.0' },                    // 다른 vCenter 의 같은 이름 — 섞지 않는다
    { vcenterId: 'vc1', name: 'esx1', version: 'unknown' },
  ];
  const p = buildOsProbe(vms, [{ id: 'vc1', name: 'OC1' }], [], { now: 2, hosts });
  const ob = p.otherBreakdown;
  assert.deepEqual(ob.population, { reported: 1, missing: 5 });
  const esxi = Object.fromEntries(ob.esxi.map((e) => [e.value, [e.missing, e.reported]]));
  assert.deepEqual(esxi['7.0.3'], [2, 0]);
  assert.deepEqual(esxi['8.0.3'], [0, 1]);
  assert.deepEqual(esxi.null, [3, 0]);   // gone · dup · esx1(unknown → 못 읽음) — 값 null 은 한 칸
  assert.equal(ob.esxi[0].missing >= ob.esxi[ob.esxi.length - 1].missing, true);   // 보고 없음 내림차순
  assert.deepEqual(ob.vcenter, [{ value: 'vc1', reported: 1, missing: 5 }]);
  assert.deepEqual(ob.tools, [{ value: '12.2', reported: 1, missing: 5 }]);
  const hw = Object.fromEntries(ob.hw.map((e) => [e.value, e.missing]));
  assert.equal(hw['vmx-19'], 4); assert.equal(hw.null, 1);   // 'unknown' 자리표시는 못 읽음
  const fam = Object.fromEntries(ob.configFamily.map((e) => [e.value, e.missing]));
  assert.equal(fam.linux, 4); assert.equal(fam.windows, 1);
  // 설정 계열은 osKind 하나로 — 'Other 4.x or later Linux' 는 linux(변이 E-2 8 · E-5)
  const o4 = buildOsProbe([vmOf('z', 'vc1', null, { guestOS: 'Other 4.x or later Linux (64-bit)' })], [{ id: 'vc1' }], [], { now: 2 }).otherBreakdown;
  assert.deepEqual(o4.configFamily.map((e) => e.value), ['linux']);
  for (const k of ['vcenter', 'esxi', 'tools', 'hw', 'configFamily']) assert.equal(ob[`${k}Omitted`], 0);
  // 원인 미상 수는 noDetail.other 와 같다(같은 판정)
  assert.equal(ob.population.missing, p.noDetail.other);
});

test('K 원인 미상 분해 상한 — 칸마다 30개 · 잘라낸 수', () => {
  const vms = Array.from({ length: 40 }, (_, i) => vmOf(`v${i}`, 'vc1', null, { host: `h${i}` }));
  const hosts = vms.map((v, i) => ({ vcenterId: 'vc1', name: `h${i}`, version: `8.0.${i}` }));
  const p = buildOsProbe(vms, [{ id: 'vc1' }], [], { now: 2, hosts });
  assert.equal(p.otherBreakdown.esxi.length, 30);
  assert.equal(p.otherBreakdown.esxiOmitted, 10);
});

test('L 라우트 — 범위 밖 vCenter 의 호스트 판을 쓰지 않는다(이름이 같아도)', () => {
  const snap = {
    vcenters: [{ id: 'vc1', name: 'A' }, { id: 'vc2', name: 'B' }],
    hosts: [{ vcenterId: 'vc1', name: 'esx', version: '7.0.3' }, { vcenterId: 'vc2', name: 'esx', version: '8.0.3' }],
    vms: [vmOf('a', 'vc1', null, { host: 'esx' }), vmOf('b', 'vc2', null, { host: 'esx' })],
  };
  const user = { username: 's', role: 'operator', scope: { vcenters: ['vc1'] } };
  const p = scopedOsProbe(user, snap, { now: 2, statuses: [], demo: false });
  assert.deepEqual(p.otherBreakdown.esxi.map((e) => [e.value, e.missing]), [['7.0.3', 1]]);
  assert.deepEqual(p.otherBreakdown.vcenter.map((e) => e.value), ['vc1']);
  const full = scopedOsProbe({ username: 'f', role: 'admin' }, snap, { now: 2, statuses: [], demo: false });
  assert.deepEqual(full.otherBreakdown.esxi.map((e) => e.value).sort(), ['7.0.3', '8.0.3']);
});

test('M 선형 — 아주 긴 · 숫자만 · 점만 이어진 입력에서도 판정이 길이에 비례', () => {
  const big = (n) => ({ familyName: 'Linux', distroName: `Rocky ${'9.'.repeat(n)}`, distroVersion: `${'1.'.repeat(n)}`, prettyName: `${'a '.repeat(n)}`, kernelVersion: `${'x.els'.repeat(n)}`, cpeString: `cpe:/o:${':'.repeat(n)}` });
  // 입력은 재기 전에 만든다(만드는 시간 자체가 길이에 비례해 판정 시간을 가린다).
  const time = (n) => { const d = big(n); const c = `CentOS ${'4/'.repeat(n)}`; const t0 = process.hrtime.bigint(); for (let i = 0; i < 200; i += 1) { identifyOs(d); configKindOf(c); } return Number(process.hrtime.bigint() - t0); };
  time(1000);
  const a = time(2000); const b = time(64000);
  assert.ok(b < a * 12, `비선형 의심 ${a} → ${b}`);   // 입력은 32배지만 앞에서 자르므로 거의 같아야 한다
});

test('N 화면 문구 — 상태 배지 순서 · 기한 · 설정값 · 분해 값', () => {
  assert.deepEqual(LIFE_ORDER.slice().sort(), LIFE_STATUS.slice().sort());   // 서버 상태 키와 화면 키가 같다
  // 기한 글 — 연장 단계 이름 · 끝 미확인 · 에디션별 끝 · 함대 기준 최신(D-8)
  assert.equal(lifeDateText({ end: '2025-05-31', ext: [{ name: 'ESM', end: '2030-05-31' }, { name: 'Legacy', end: '2035-05-31' }] }), '표준 2025-05-31 · ESM 2030-05-31 · Legacy 2035-05-31');
  assert.equal(lifeDateText({ end: '2029-05-31', ext: [{ name: 'ELS(유료)', end: null }] }), '표준 2029-05-31 · ELS(유료) 끝 미확인');
  assert.equal(lifeDateText({ end: '2027-01-12', editionEnds: { ent: '2027-01-12', other: null, iot: '2032-01-13' } }), 'Enterprise · Education 2027-01-12 · IoT 2032-01-13');
  // LTSC 행은 'Enterprise' 로만 · 에디션 갈래 행에서도 유료 연장을 싣는다(D2-N2 · 반증 2회차 N6)
  assert.equal(lifeDateText({ version: 'LTSC 2021', end: '2027-01-12', ext: [{ name: 'ESU(유료)', end: '2030-01-12' }], editionEnds: { ent: '2027-01-12', other: null, iot: '2032-01-13' } }),
    'Enterprise 2027-01-12 · IoT 2032-01-13 · ESU(유료) 2030-01-12');
  assert.deepEqual(lifeDateParts({ end: '2029-05-31', latest: '9.9' }), ['2029-05-31 까지', '최신 9.9']);
  assert.deepEqual(lifeDateParts({ state: 'active' }), ['지원 중(끝나는 날은 기준 표에 없음)']);
  assert.deepEqual(lifeDateParts({ state: 'ended' }), ['지원 종료(끝난 날은 기준 표에 없음)']);
  assert.equal(lifeDateText({ end: '2032-05-31', latest: '9.10', latestFrom: 'fleet' }), '2032-05-31 까지 · 최신 9.10(이 화면의 보고 기준)');
  assert.equal(lifeSortKey({ end: '2023-12-31', extEnd: '2026-12-31' }), '2026-12-31');
  assert.equal(lifeSortKey({}), '—');
  assert.equal(sumOrNull(1, 2, 3), 6); assert.equal(sumOrNull(1, null), null);
  for (const k of LIFE_STATUS) { assert.ok(LIFE_TEXT[k], k); assert.ok(LIFE_TONE[k], k); }
  assert.deepEqual(lifeBadges({ supported: 3, ended: 1, unknown: 0, notLatestMinor: 2 }).map((b) => b.key), ['ended', 'notLatestMinor', 'supported']);
  assert.deepEqual(lifeBadges(null), []);
  assert.equal(lifeDateText({ end: '2032-05-31', latest: '9.6' }), '2032-05-31 까지 · 최신 9.6');
  assert.equal(lifeDateText({ end: '2025-05-31', extEnd: '2030-04-30', ext: [{ name: 'ESM', end: '2030-04-30' }] }), '표준 2025-05-31 · ESM 2030-04-30');
  assert.equal(lifeDateText({}), '—');
  assert.equal(configDiffText({ configDiff: 3, configUnread: 2 }), '3 · 비교 못 함 2');
  assert.equal(configDiffText({ configDiff: 0, configUnread: 0 }), '0');
  assert.equal(configDiffText({}), '—');
  assert.equal(dimValueText('esxi', null), '못 읽음');
  assert.equal(dimValueText('vcenter', 'vc1', new Map([['vc1', 'OC1']])), 'OC1');
  assert.equal(dimValueText('configFamily', 'linux'), 'Linux');
  assert.equal(missRateText({ missing: 1, reported: 3 }), '25%');
  assert.equal(missRateText({ missing: 0, reported: 0 }), '—');
  assert.deepEqual(Object.keys(DIM_TEXT).sort(), ['configFamily', 'esxi', 'hw', 'tools', 'vcenter']);
  assert.match(gradeText('indirect'), /간접 확인/);
  assert.equal(gradeText('official'), null);
  assert.equal(gradeText(null), null);
});

test('O 데모 — 원인 미상은 옛 ESXi 에 몰리고 분류하지 못한 이름이 나온다', async () => {
  const { generateSnapshot } = await import('../src/mock/generator.js');
  const snap = generateSnapshot();
  const p = buildOsProbe(snap.vms, snap.vcenters, [], { hosts: snap.hosts, now: Date.now() });
  const top = p.otherBreakdown.esxi[0];
  assert.match(String(top.value), /^[67]\./);
  assert.ok(p.classify.kinds.length >= 8);
  assert.ok(p.classify.unclassified.some((u) => u.name === 'Kylin Linux Advanced Server'));
  assert.ok(p.classify.kinds.some((k) => k.kind === 'windows-10'));
});

test('P 배선 — 점검 화면이 두 카드를 그린다 · 문구에 백틱 없음', () => {
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /<OtherBreakdown data=\{data\} \/>/);
  assert.match(jsx, /<ClassifyResult data=\{data\} \/>/);
  const cls = fs.readFileSync(new URL('../../web/src/views/tools/RealOsClassify.jsx', import.meta.url), 'utf8');
  assert.ok(!/>[^<{]*`[^<{]*</.test(cls), '화면 문구에 백틱');
  assert.match(cls, /<STable/);
  assert.ok(!/<table[\s>]/.test(cls), 'STable 대신 table');
});

/**
 * Deterministic-ish mock data generator that simulates a large, globally
 * distributed VMware estate. It produces the same normalized shape as the
 * live vCenter collector so the dashboard behaves identically with or
 * without real infrastructure.
 *
 * Values drift slightly on every poll to make the live dashboard feel real.
 */

import { mockServiceTag } from './serviceTag.js';
import { normalizeGos, parseVmGosProps } from '../inventory/guestDetail.js';   // 7회차: 데모 vm.gos 도 수집기와 같은 코어를 지난다
import { drainGenerator, drainGeneratorSliced } from '../util/timeSlice.js';   // v3.80: 합성을 vCenter 사이에서 양보(generateSnapshotAsync)

/**
 * mock 데이터 식별(v2.443, 사용자 신고 '신규 배포 엣지가 live 인데 east us 목업이 올라옴').
 *
 * 중앙의 기존 차단은 push 본문의 `source === 'mock'` 플래그만 봤다. 그런데
 *   · `DATA_SOURCE=auto` 는 vCenter 접속 실패 시 **목 데이터로 폴백**하면서도 source 는 'auto' 라 통과하고
 *   · 구버전 엣지는 source 필드 자체를 안 보내 통과한다
 * 그래서 실제로는 가짜인 인벤토리가 중앙에 저장될 수 있었다. 아래 목록으로 **id+이름이 둘 다
 * 생성기 것과 같을 때만** 목업으로 판정한다(둘 다 우연히 일치할 일은 없어 오탐이 사실상 없다).
 * 값은 SITES 하나에서 파생하므로 사이트를 추가/변경해도 자동으로 따라간다.
 */
export function mockVcenterIdentities() {
  return [...SITES.map((s) => ({ id: s.id, name: s.name })), ...EXAMPLE_SITES];
}

/**
 * 번들 예제 템플릿(config/vcenters.example.json)의 항목(v2.444).
 *
 * 신규 엣지가 vCenter 미등록 상태에서 그 템플릿으로 폴백해 **실제로 수집을 시도**하고
 * (접속 실패 → 호스트 0·VM 0) 그 빈 슬라이스를 중앙에 push 했다 — 6개 사이트가 똑같이
 * 'vc-ap-northeast' 를 보내 중앙 목록이 오염됐다. v2.444 에서 폴백 자체를 껐지만, **이미
 * 배포돼 돌고 있는 구버전 엣지**가 계속 보내므로 중앙이 내용으로도 막아야 한다.
 * 값은 그 파일과 같아야 한다(테스트로 고정).
 */
const EXAMPLE_SITES = [
  { id: 'vc-us-east', name: 'vcenter-us-east.corp.local' },
  { id: 'vc-eu-central', name: 'vcenter-eu-central.corp.local' },
  { id: 'vc-ap-northeast', name: 'vcenter-ap-northeast.corp.local' },
];

/** v3.26.0: 목 vCenter 사이트의 베어메탈 대수(`bm`) — 사이트 표에 없는 id(테스트의 가짜 vCenter 등)는 null. */
export function mockSiteBareMetal(vcId) {
  const s = SITES.find((x) => x.id === String(vcId || ''));
  return s && Number.isFinite(s.bm) ? s.bm : null;
}

/**
 * 목 데이터 · 예제 템플릿 사이트의 vCenter **id** 인가(이름 없이 · 규모 사본 '-c2'~'-c8' 포함 — 지금 MOCK_SCALE 과 무관).
 *   정기 보고 옛 백업 적재 가르기(periodic/backupService.js — 사용자 결정 '목 사이트 id + 등록부에 없음')가 쓴다. 적재 줄에는 이름이 없어 isMockVcenter 를 쓸 수 없다.
 *   ⚠ id 만으로는 실제 vCenter 를 예제 id 로 등록했을 수 있다 — 부르는 쪽이 등록부에 그 id 가 없음을 함께 본다.
 */
export function isMockSiteId(id) {
  const s = String(id ?? '').trim();
  if (!s) return false;
  const base = s.replace(/-c[2-8]$/, '');
  return BASE_SITES.some((x) => x.id === base) || EXAMPLE_SITES.some((x) => x.id === s);
}

/** 이 vCenter(또는 {id,name})가 목 데이터/예제 템플릿인가 — id·이름 동시 일치. */
export function isMockVcenter(vc) {
  const id = String(vc?.id || '').trim();
  const name = String(vc?.name || '').trim();
  if (!id) return false;
  return SITES.some((s) => s.id === id && s.name === name)
    || EXAMPLE_SITES.some((s) => s.id === id && s.name === name);
}

/**
 * v3.26.0 — 고객 시연 규모(사용자 요청 2026-11-19 '30개 데이터 · 물리 서버 1,200대 중 650대 가상화 · 나머지 베어메탈'):
 * 데이터센터(법인) 30곳 = vCenter 가 있는 20곳(아래) + vCenter 없는 베어메탈 전용 10곳(`BM_ONLY_SITES`).
 * ESXi 호스트 합 **650대**(테스트가 고정) · VM 은 호스트당 약 9대(운영 비율 — 658 호스트 · 5,850 VM).
 * 베어메탈 550대는 30곳 전부에 나눈다 — `bm` 이 그 법인의 베어메탈 대수(이 표 310 + 베어메탈 전용 240 = 550,
 * `mock/demo/idrac.js demoBareMetalSpecs` 가 쓴다). 물리 서버 합 = 650 + 550 = 1,200대.
 * ⚠ 앞 11개의 id·name·도시는 v2.914 까지와 같다 — 데모 모듈(스토리지 사양·데모 엣지)과 이미 시드된 데모 설치본이 이 id 로 묶여 있다.
 * ⚠ 호스트 수를 17의 배수로 두지 말 것 — VM 은 `v % hosts` 로 호스트에 놓이고 템플릿은 `idx % 17 === 0` 이라 첫 호스트의 VM 이
 *   전부 템플릿이 되어 GPU VM 이 0대가 된다(gpuTable2653 ⑨ 가 잡았다 — 처음 넣은 도쿄 34대).
 */
const BASE_SITES = [
  { id: 'vc-us-east', name: 'vcenter-us-east-01', city: 'Ashburn', country: 'USA', region: '북미', lat: 39.04, lon: -77.49, hosts: 44, bm: 22 },
  { id: 'vc-us-west', name: 'vcenter-us-west-01', city: 'San Jose', country: 'USA', region: '북미', lat: 37.33, lon: -121.89, hosts: 32, bm: 15 },
  { id: 'vc-br-sao', name: 'vcenter-br-sao-01', city: 'São Paulo', country: 'Brazil', region: '북미', lat: -23.55, lon: -46.63, hosts: 16, bm: 10 },
  { id: 'vc-eu-central', name: 'vcenter-eu-central-01', city: 'Frankfurt', country: 'Germany', region: '유럽', lat: 50.11, lon: 8.68, hosts: 48, bm: 22 },
  { id: 'vc-eu-west', name: 'vcenter-eu-west-01', city: 'Dublin', country: 'Ireland', region: '유럽', lat: 53.35, lon: -6.26, hosts: 26, bm: 13 },
  { id: 'vc-me-uae', name: 'vcenter-me-uae-01', city: 'Dubai', country: 'UAE', region: '유럽', lat: 25.20, lon: 55.27, hosts: 12, bm: 8 },
  { id: 'vc-ap-northeast', name: 'vcenter-ap-northeast-01', city: 'Seoul', country: 'South Korea', region: '아시아', lat: 37.57, lon: 126.98, hosts: 64, bm: 30 },
  { id: 'vc-ap-southeast', name: 'vcenter-ap-southeast-01', city: 'Singapore', country: 'Singapore', region: '아시아', lat: 1.35, lon: 103.82, hosts: 30, bm: 15 },
  { id: 'vc-ap-south', name: 'vcenter-ap-south-01', city: 'Mumbai', country: 'India', region: '아시아', lat: 19.08, lon: 72.88, hosts: 24, bm: 14 },
  { id: 'vc-cn-east', name: 'vcenter-cn-east-01', city: 'Shanghai', country: 'China', region: '중국', lat: 31.23, lon: 121.47, hosts: 40, bm: 18 },
  { id: 'vc-cn-north', name: 'vcenter-cn-north-01', city: 'Beijing', country: 'China', region: '중국', lat: 39.90, lon: 116.41, hosts: 28, bm: 14 },
  { id: 'vc-kr-south', name: 'vcenter-kr-south-01', city: 'Busan', country: 'South Korea', region: '아시아', lat: 35.18, lon: 129.08, hosts: 36, bm: 16 },
  { id: 'vc-jp-east', name: 'vcenter-jp-east-01', city: 'Tokyo', country: 'Japan', region: '아시아', lat: 35.68, lon: 139.69, hosts: 35, bm: 16 },
  { id: 'vc-vn-north', name: 'vcenter-vn-north-01', city: 'Hanoi', country: 'Vietnam', region: '아시아', lat: 21.03, lon: 105.85, hosts: 30, bm: 14 },
  { id: 'vc-au-east', name: 'vcenter-au-east-01', city: 'Sydney', country: 'Australia', region: '아시아', lat: -33.87, lon: 151.21, hosts: 22, bm: 10 },
  { id: 'vc-cn-south', name: 'vcenter-cn-south-01', city: 'Shenzhen', country: 'China', region: '중국', lat: 22.54, lon: 114.06, hosts: 42, bm: 16 },
  // 바르샤바는 한국에서 RTT 800ms 를 넘는 사이트(운영 환경 — CLAUDE.md)를 흉내 낸다.
  { id: 'vc-pl-central', name: 'vcenter-pl-central-01', city: 'Warsaw', country: 'Poland', region: '유럽', lat: 52.23, lon: 21.01, hosts: 30, bm: 14 },
  { id: 'vc-uk-south', name: 'vcenter-uk-south-01', city: 'London', country: 'United Kingdom', region: '유럽', lat: 51.49, lon: -0.13, hosts: 32, bm: 15 },
  { id: 'vc-us-central', name: 'vcenter-us-central-01', city: 'Dallas', country: 'USA', region: '북미', lat: 32.78, lon: -96.80, hosts: 35, bm: 16 },
  { id: 'vc-mx-north', name: 'vcenter-mx-north-01', city: 'Monterrey', country: 'Mexico', region: '북미', lat: 25.69, lon: -100.32, hosts: 24, bm: 12 },
];

/**
 * v3.26.0 — vCenter 가 없는 데이터센터(법인) 10곳 — 베어메탈·스토리지·네트워크·PDU 만 있다(공장 MES · AI/HPC · DR · 물류).
 * `mock/demo/pdu.js demoCorps` 가 DataCenter 로 만들고(id `dc-<slug>`), 베어메탈·스토리지 데모가 이 법인에 장비를 둔다.
 * vCenter 가 아니므로 `mockVcenterIdentities`·`isMockVcenter` 에는 들어가지 않는다.
 * v3.31.0(사용자 선택 '인근 vCenter 법인에 귀속'): `parentVc` = 그 데이터센터 베어메탈의 vCenter 귀속(iDRAC 등록부 vcenterId — DataCenter 는 그대로 dc-<slug>).
 *   서비스 인벤토리 · 법인별 서버 사용량 · 베어메탈 사용률은 법인 축이 vCenter 라, 귀속이 없으면 240대가 '법인 귀속 없음' 으로 빠졌다.
 */
export const BM_ONLY_SITES = Object.freeze([
  { slug: 'ulsan', city: 'Ulsan', country: 'South Korea', region: '아시아', role: '공장(MES)', lat: 35.54, lon: 129.31, bm: 30, parentVc: 'vc-kr-south' },
  { slug: 'daejeon', city: 'Daejeon', country: 'South Korea', region: '아시아', role: 'AI/HPC 센터', lat: 36.35, lon: 127.38, bm: 34, parentVc: 'vc-ap-northeast' },
  { slug: 'gumi', city: 'Gumi', country: 'South Korea', region: '아시아', role: '공장(MES)', lat: 36.12, lon: 128.34, bm: 24, parentVc: 'vc-kr-south' },
  { slug: 'chennai', city: 'Chennai', country: 'India', region: '아시아', role: '공장(MES)', lat: 13.08, lon: 80.27, bm: 22, parentVc: 'vc-ap-south' },
  { slug: 'bangkok', city: 'Bangkok', country: 'Thailand', region: '아시아', role: '물류 센터', lat: 13.76, lon: 100.50, bm: 14, parentVc: 'vc-ap-southeast' },
  { slug: 'chongqing', city: 'Chongqing', country: 'China', region: '중국', role: '공장(MES)', lat: 29.56, lon: 106.55, bm: 26, parentVc: 'vc-cn-south' },
  { slug: 'wroclaw', city: 'Wroclaw', country: 'Poland', region: '유럽', role: '공장(MES)', lat: 51.11, lon: 17.04, bm: 22, parentVc: 'vc-pl-central' },
  { slug: 'budapest', city: 'Budapest', country: 'Hungary', region: '유럽', role: 'DR 사이트', lat: 47.50, lon: 19.04, bm: 18, parentVc: 'vc-eu-central' },
  { slug: 'atlanta', city: 'Atlanta', country: 'USA', region: '북미', role: 'DR 사이트', lat: 33.75, lon: -84.39, bm: 20, parentVc: 'vc-us-east' },
  { slug: 'toronto', city: 'Toronto', country: 'Canada', region: '북미', role: 'AI/HPC 센터', lat: 43.65, lon: -79.38, bm: 30, parentVc: 'vc-us-central' },
]);

/**
 * ⚠⚠ 운영 규모 부하 측정용 스케일 — `MOCK_SCALE`(기본 1, 상한 8).
 *
 * 왜 필요한가(v2.577): 이 저장소의 성능 규약은 전부 **"28개 vCenter(~658 호스트·~5,850 VM),
 * 향후 30+"** 를 전제로 쓰여 있는데(CLAUDE.md 운영 환경) 목 데이터는 **11 vCenter · 186 호스트 ·
 * 2,242 VM** 이라 그 규모를 재는 수단이 아예 없었다. v2.576 감사가 성능을 "확정 결함 0건" 으로
 * 보고하면서 *"측정은 목 데이터 기준이다"* 를 한계로 적어야 했던 것이 그 때문이다.
 * `MOCK_SCALE=3` 이면 33 vCenter · 558 호스트 · 약 6,700 VM 으로 **운영 규모를 넘어서** 측정된다.
 * v3.26.0: 기본 데모 자체가 시연 규모(20 vCenter · 650 호스트 · 약 6,000 VM)가 됐다 — 기본 1 이 이미 운영 규모다.
 * ⚠ 2026-12-16 운영 규모 갱신(VM 약 8,000 · 물리 서버 약 2,000 · 동시 사용자 약 20명): 기본(약 6,000 VM)과 `MOCK_SCALE=2`(약 12,000 VM)로 위아래를 잰다.
 *   ESXi 호스트만 배수로 늘고 베어메탈 · 장비 데모 수는 늘지 않는다 — 물리 2,000대 규모 장비 폴러 부하는 목으로 재지 못한다.
 *
 * ⚠ 기본값은 **1** 이다 — 데모·CI 의 기존 수치(테스트가 고정하는 vCenter 20개)를 바꾸지 않는다.
 * ⚠ 사본 id·name 은 **접미사로만** 구분한다(`-c2`). `mockVcenterList()`·`isMockVcenter()` 가
 *   이 배열에서 파생하므로 사본도 자동으로 'mock' 으로 인식된다 — 그래야 엣지 push 차단
 *   (v2.257 direct-mode 봉인)과 '빈 인벤토리' 판정(v2.560)이 사본에서도 같게 동작한다.
 */
const MOCK_SCALE = Math.max(1, Math.min(8, Math.floor(Number(process.env.MOCK_SCALE) || 1)));
const SITES = MOCK_SCALE === 1 ? BASE_SITES : BASE_SITES.flatMap((s) => (
  Array.from({ length: MOCK_SCALE }, (_, k) => (k === 0 ? s : {
    ...s,
    id: `${s.id}-c${k + 1}`,
    name: s.name.replace(/-(\d+)$/, (_m, n) => `-${String(Number(n) + k).padStart(n.length, '0')}`),
    // 지도에서 겹치지 않게 살짝 흩는다(측정용이므로 정확한 좌표는 뜻이 없다).
    lat: s.lat + (k * 0.35), lon: s.lon + (k * 0.35),
  }))
));


const GUEST_OS = [
  'Red Hat Enterprise Linux 9', 'Ubuntu Server 22.04', 'Windows Server 2022',
  'Windows Server 2019', 'CentOS Stream 9', 'SUSE Linux Enterprise 15', 'Debian 12',
];
const APP_ROLES = ['web', 'app', 'db', 'cache', 'mq', 'lb', 'k8s-node', 'monitor', 'backup', 'dns'];
const ESXI_VERSIONS = ['8.0.3', '8.0.2', '8.0.1', '7.0.3', '7.0.2', '6.7.0'];
// Host hardware vendor/model mix.
// v3.26.0(시연 규모): ESXi 호스트는 전부 Dell 이다 — 포탈의 서버 기능(전력·온도·부품 장애·전산실 온도·'물리 서버' 카드)은 iDRAC 등록 서버를 센다.
//   예전 섞음(Dell 3/8)이면 ESXi 650대 중 238대만 iDRAC 에 잡혀 Overview '물리 서버' 가 1,200 이 아니라 788 이었다. 비-Dell 장비는 '미지원 서버' 데모(idrac.js)가 따로 보인다.
const HW = [
  { vendor: 'Dell Inc.', model: 'PowerEdge R760' },
  { vendor: 'Dell Inc.', model: 'PowerEdge R750' },
  { vendor: 'Dell Inc.', model: 'PowerEdge R740' },
  { vendor: 'Dell Inc.', model: 'PowerEdge R660' },
  { vendor: 'Dell Inc.', model: 'PowerEdge R650' },
  { vendor: 'Dell Inc.', model: 'PowerEdge R7625' },
  { vendor: 'Dell Inc.', model: 'PowerEdge R6625' },
  { vendor: 'Dell Inc.', model: 'PowerEdge MX760c' },
];
/* v2.556: CPU 모델 믹스(데모) — 코어 수와 어울리는 실제 제품명을 쓴다. 이 값은 mock 이며
   실장비 값은 vCenter `summary.hardware.cpuModel` 에서 온다. */
const CPU_MODELS = [
  'Intel(R) Xeon(R) Gold 6338 CPU @ 2.00GHz',
  'Intel(R) Xeon(R) Gold 6348 CPU @ 2.60GHz',
  'Intel(R) Xeon(R) Platinum 8358 CPU @ 2.60GHz',
  'Intel(R) Xeon(R) Gold 5318Y CPU @ 2.10GHz',
  'AMD EPYC 7763 64-Core Processor',
  'AMD EPYC 9354 32-Core Processor',
  'Intel(R) Xeon(R) Gold 6248R CPU @ 3.00GHz',
];
const HBA_FC = [
  { model: 'Emulex LPe35002 32Gb FC', speeds: [32, 16] },
  { model: 'QLogic QLE2772 32Gb FC', speeds: [32, 32] },
  { model: 'Emulex LPe31002 16Gb FC', speeds: [16, 16] },
  { model: 'QLogic QLE2692 16Gb FC', speeds: [16, 8] },
];
const HBA_ISCSI = { model: 'Broadcom 57414 25GbE iSCSI', speeds: [25, 25] };
// v2.935(C-①): 데모 WWN 은 사이트 · 호스트 이름으로 만든다 — 예전 식(idx 만)은 사이트마다 같은 WWN 이 반복되고(호스트 0번이 28개 사이트에 같은 WWN)
//   idx 가 크면 한 바이트가 3자리 16진이 되어 WWN 형식이 깨졌다(데모 SAN 이 그 호스트를 합성 WWN 으로 바꿔 인벤토리 HBA 와 어긋났다).
function wwn(idx, p, salt = '') {
  let x = 2166136261 >>> 0;
  for (const ch of `${salt}|${idx}|${p}`) x = Math.imul(x ^ ch.charCodeAt(0), 16777619) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 2246822507) >>> 0; x = Math.imul(x ^ (x >>> 13), 3266489909) >>> 0; x = (x ^ (x >>> 16)) >>> 0;   // 섞기(비슷한 입력의 충돌을 줄인다)
  const b = [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, (x & 0xfe) | (p & 1)].map((v) => v.toString(16).padStart(2, '0'));
  return `20:00:00:24:${b.join(':')}`;
}
/** v2.935(C-③): 데모 호스트 물리 NIC(soapClient parsePnics 와 같은 모양) — 업링크 매칭 · CVP 위치 · vmnic 카운터 데모가 NIC 이름 · MAC 을 쓴다.
 *   예전 데모 호스트에는 NIC 목록이 없어 네트워크 카드가 '인벤토리에 없음' 이었다. MAC 은 사이트 · 호스트 이름으로 만든 결정적 값(가상값). */
function mkPnics(idx, salt = '') {
  return [0, 1, 2, 3].map((p) => {
    let x = 2166136261 >>> 0;
    for (const ch of `${salt}|nic|${p}`) x = Math.imul(x ^ ch.charCodeAt(0), 16777619) >>> 0;
    const b = [(x >>> 16) & 255, (x >>> 8) & 255, x & 255].map((v) => v.toString(16).padStart(2, '0'));
    return { device: `vmnic${p}`, mac: `b8:59:9f:${b.join(':')}`, speedMb: p < 2 ? 25000 : 10000, maxSpeedMb: p < 2 ? 25000 : 10000,
      link: !(p === 3 && idx % 11 === 3), driver: p < 2 ? 'nmlx5_core' : 'ixgben', vendor: p < 2 ? 'Mellanox Technologies' : 'Intel Corporation', model: p < 2 ? 'ConnectX-4 Lx' : 'X710' };
  });
}
function mkHbas(idx, salt = '') {
  const fc = HBA_FC[idx % HBA_FC.length];
  const hbas = fc.speeds.map((sp, p) => ({
    name: `vmhba${p + 1}`, type: 'FibreChannel', model: fc.model,
    speedGbps: idx % 23 === 0 && p === 1 ? Math.max(8, sp / 2) : sp, // a few links degraded
    wwn: wwn(idx, p, salt), status: 'online',
  }));
  if (idx % 4 === 0) hbas.push({ name: 'vmhba64', type: 'iSCSI', model: HBA_ISCSI.model, speedGbps: HBA_ISCSI.speeds[0], wwn: '', status: 'online' });
  return hbas;
}
const VC_VERSIONS = ['8.0.3', '8.0.2', '7.0.3'];
const TOOLS_VERSIONS = ['12352', '12325', '11365', '11296', '10346', '12389'];
const VM_TAGS = [
  ['Production', 'Tier-1'], ['Dev'], ['Backup:Daily'], [], ['Critical', 'PCI'],
  ['Test'], ['Owner:InfraTeam'], ['DR-Protected'],
];
// Installed VMware solutions (vCenter extensions) per site, with NSX highlighted.
const NSX_VERSIONS = ['4.1.2.3', '4.1.0.2', '3.2.3.1', '4.0.1.1'];
const GPU_MODELS = [
  { model: 'NVIDIA H100 80GB', memGB: 80, vendor: 'NVIDIA' },
  { model: 'NVIDIA A100 80GB', memGB: 80, vendor: 'NVIDIA' },
  { model: 'NVIDIA L40S', memGB: 48, vendor: 'NVIDIA' },
  { model: 'NVIDIA A40', memGB: 48, vendor: 'NVIDIA' },
  { model: 'NVIDIA T4', memGB: 16, vendor: 'NVIDIA' },
];
// ~1 in 4 hosts has GPUs (AI/VDI hosts). Returns [] otherwise.
function mkGpus(idx, site) {
  if (idx % 4 !== 0) return [];
  const g = GPU_MODELS[idx % GPU_MODELS.length];
  const count = [1, 2, 4, 8][idx % 4];
  // 사용 방식: vGPU(공유 다이렉트) / 패스쓰루(DirectPath I/O) / vSGA(공유) 혼합.
  const mode = ['vgpu', 'passthrough', 'vsga'][idx % 3 === 0 ? 0 : idx % 5 === 0 ? 2 : 1];
  return Array.from({ length: count }, (_, i) => ({
    model: g.model, vendor: g.vendor, memGB: g.memGB,
    mode,                       // 'vgpu' | 'passthrough' | 'vsga'
    vgpuMode: mode === 'vgpu',  // 하위호환
    busId: `0000:${(0x3b + i).toString(16)}:00.0`,
  }));
}
// VM의 GPU 할당 정보(vGPU/패스쓰루). GPU 호스트 위 VM의 일부에만 부여.
// v2.653: ord = 그 호스트 안에서 몇 번째 VM 인가. 예전에는 전역 idx % 3 만 봐서 GPU 호스트 49대 중 16대가 GPU VM 0대였다
//   (VM 배치와 idx 주기가 겹쳤다) — 데모 표의 할당·동작·온도 칸이 그 호스트에서 전부 비었다. 이제 호스트마다 앞 VM 부터 준다
//   (패스쓰루는 카드 수만큼, vGPU 는 호스트 VM 의 절반 — 프로파일 합이 VRAM 을 넘는 과할당도 재현된다).
// v2.699: 호스트 구성(hostcfg/parse.js 와 같은 모양) — 판정 갈래·클러스터 드리프트가 나오게 idx 로 결정적 분포.
function mkHostCfg(h, site) {
  const i = h.idx; const s = site.id.length;
  const ntp = i % 11 === 3 ? [] : (i % 7 === 5 ? ['ntp2.corp.local'] : ['ntp1.corp.local', 'ntp2.corp.local']);
  return {
    at: Date.now() - (i % 6) * 3_600_000,
    lockdown: i % 4 === 0 ? 'normal' : 'disabled',
    rebootRequired: i % 13 === 4,
    services: {
      ssh: { running: i % 5 === 1, policy: i % 10 === 1 ? 'on' : 'off' },
      shell: { running: i % 17 === 2, policy: 'off' },
      ntpd: { running: i % 19 !== 6, policy: 'on' },
    },
    ntpServers: ntp,
    dnsServers: i % 8 === 7 ? ['10.0.0.53'] : ['10.0.0.53', '10.0.1.53'],
    syslogHost: i % 9 === 4 ? '' : 'udp://syslog.corp.local:514',
    lockFailures: i % 14 === 6 ? 0 : 5,
    shellTimeout: i % 3 === 0 ? 0 : 900,
    mob: i % 23 === 11,
    acceptance: i % 29 === 9 ? 'community' : 'partner',
    certNotAfter: Date.now() + ((i + s) % 15 === 0 ? -5 : (i + s) % 15 === 1 ? 20 : 400) * 86_400_000,
    certSubject: `CN=${h.name}.corp.local`,
    // v2.706(C4): 크래시 대비 — 몇 대는 스크래치가 램디스크(/tmp/scratch), 그중 일부는 원격 syslog 도 없다(logs-lost).
    scratch: i % 10 === 4 ? '/tmp/scratch' : `/vmfs/volumes/5f00-${i}/.locker-${h.name}`,
    logDir: '[] /scratch/log',
    bsodTimeout: i % 7 === 2 ? 0 : 120,
    diagPartition: i % 6 !== 4,
    mp: { luns: 14, shared: i % 15 === 7 ? 11 : 12, paths: 48, dead: i % 12 === 5 ? 2 : 0, deadLuns: i % 12 === 5 ? ['naa.6000eb3a1' + i] : [],
      singlePath: i % 16 === 9 ? 1 : 0, singleLuns: i % 16 === 9 ? ['naa.6000eb3b2' + i] : [], policies: { VMW_PSP_RR: 12, VMW_PSP_FIXED: 2 } },
    vsan: s % 3 === 0 ? { enabled: true, diskIssues: i % 21 === 3 ? 1 : 0, members: 8 } : { enabled: false, diskIssues: 0, members: 0 },
    // v2.701(A10): 가상 스위치·포트그룹(hostcfg/parse.js parseNetwork 와 같은 모양) — 단일 업링크·무차별 모드·VLAN 드리프트가 보이게.
    net: {
      switches: [
        { name: 'vSwitch0', kind: 'vss', uplinks: i % 10 === 7 ? ['vmnic0'] : ['vmnic0', 'vmnic1'], pgs: 2,
          // v2.901 팀 구성 — 일부 호스트는 활성/대기(명시적 장애 조치), 그 밖은 포트 ID 기반 부하 분산
          teaming: i % 4 === 1 ? { policy: 'failover_explicit', active: ['vmnic0'], standby: i % 10 === 7 ? [] : ['vmnic1'], failback: true }
            : { policy: 'loadbalance_srcid', active: i % 10 === 7 ? ['vmnic0'] : ['vmnic0', 'vmnic1'], standby: [], failback: i % 9 !== 2 } },
        { name: 'DSwitch-Prod', kind: 'dvs', uplinks: ['vmnic2', 'vmnic3'], pgs: null, teaming: null },
      ],
      pgs: [
        { name: 'Management Network', vlan: 0, sw: 'vSwitch0', promisc: false, teaming: i % 4 === 1 ? 'failover_explicit' : 'loadbalance_srcid' },
        { name: 'VM Network', vlan: i % 14 === 2 ? 20 : 10, sw: 'vSwitch0', promisc: i % 25 === 4, teaming: i % 4 === 1 ? 'failover_explicit' : 'loadbalance_srcid' },
      ],
      pgsTotal: 2,
    },
  };
}

// v2.706(C2·C3): 데이터스토어 UUID·호스트/VM 경합·지연(contention/parse.js 와 같은 모양) — 판정 갈래가 고루 나오게 결정적.
const MOCK_BOOT_BASE = Date.now();   // 부팅 시각은 프로세스 동안 고정(매 갱신마다 움직이면 이벤트 시각과 어긋난다)
const mockDsUuid = (siteId, idx) => `5f${(siteId.length * 131 + idx * 7919).toString(16).padStart(6, '0')}-0000-mock-${String(idx).padStart(4, '0')}`;
const am = (avg, mx) => ({ avg: Math.round(avg * 10) / 10, max: Math.round(mx * 10) / 10 });
function mkVmPerfc(i) {
  if (i % 37 === 0) return null;                          // 아직 측정 전(키 없음) — 화면의 '미측정' 갈래
  const ready = i % 29 === 3 ? 12.4 : i % 13 === 5 ? 6.2 : 0.4 + (i % 9) * 0.3;
  const costop = i % 31 === 7 ? 4.8 : 0.1 + (i % 4) * 0.1;
  const disk = i % 23 === 2 ? 64 : i % 11 === 6 ? 27 : 1.2 + (i % 7);
  return {
    at: Date.now() - (i % 10) * 60_000, samples: 15,
    readyPct: am(ready, ready * 1.8), costopPct: am(costop, costop * 2), latencyPct: am(ready + 1.5, ready * 2 + 3),
    readMs: am(disk, disk * 2.2), writeMs: am(disk * 0.7, disk * 1.6), disk: `scsi0:${i % 3}`,
    diskKBps: am(180 + (i % 41) * 420, 600 + (i % 41) * 900), netKBps: am(90 + (i % 53) * 260, 300 + (i % 53) * 610),   // 서비스 인벤토리 '추가 자료'
  };
}
function mkHostPerfc(h, site, dsList) {
  const i = h.idx;
  return {
    at: Date.now() - (i % 10) * 60_000, samples: 15,
    diskMaxMs: am(i % 17 === 4 ? 58 : 3 + (i % 9), i % 17 === 4 ? 140 : 12 + (i % 9)),
    ds: dsList.slice(0, 8).map((d) => ({ uuid: mockDsUuid(site.id, d.idx), readMs: am(d.idx % 7 === 3 ? 32 : 1.5 + (d.idx % 5) * 0.8, 9 + (d.idx % 5)), writeMs: am(d.idx % 7 === 3 ? 41 : 2 + (d.idx % 4), 11 + (d.idx % 6)) })),
  };
}

// v2.701(A6): 클러스터 HA·DRS 구성(clustercfg/parse.js 와 같은 모양) — 판정 갈래가 고루 나오게 클러스터 순번으로 결정적 분포.
function mkClusterCfg(env) {
  return env.clusters.map((name, c) => {
    const hs = env.hosts.filter((h) => h.cluster === name);
    const vmNames = env.vms.filter((vm) => vm.host.cluster === name).map((vm) => vm.name);
    const rules = vmNames.length >= 2 ? [{
      name: `${name}-db-anti`, type: 'anti-affinity', enabled: c % 7 !== 6, inCompliance: c % 4 === 1 ? false : true, mandatory: false, vms: vmNames.slice(0, 2),
    }] : [];
    return {
      ref: `domain-c${c + 7}`, name, at: Date.now() - (c % 5) * 600_000,
      ha: { enabled: c % 4 !== 3, admission: c % 3 !== 1, hostMon: c % 5 === 2 ? 'disabled' : 'enabled', vmMon: 'vmMonitoringDisabled' },
      drs: { enabled: c % 6 !== 5, behavior: c % 3 === 2 ? 'manual' : 'fullyAutomated' },
      rules, rulesTotal: rules.length,
      evc: c % 2 === 0 ? 'intel-skylake' : '',
      numHosts: hs.length, numEffectiveHosts: Math.max(0, hs.length - (c % 8 === 3 ? 1 : 0)),
    };
  });
}

// v2.703(A15): 태그·사용자 지정 속성(tags/parse.js 의 tagInv 모양) — 누락이 고루 나오게 VM 순번으로 결정적 분포.
function mkTagInv(env, site) {
  const cats = [
    { id: 'urn:cat:env', name: 'Environment', cardinality: 'SINGLE', types: ['VirtualMachine'] },
    { id: 'urn:cat:team', name: 'Owner-Team', cardinality: 'SINGLE', types: ['VirtualMachine'] },
    { id: 'urn:cat:corp', name: 'Corp', cardinality: 'SINGLE', types: ['VirtualMachine', 'HostSystem'] },
    { id: 'urn:cat:backup', name: 'Backup', cardinality: 'MULTIPLE', types: ['VirtualMachine'] },
  ];
  const corpTag = site.name.replace(/^vcenter-/, '').toUpperCase();
  const tags = [
    { id: 'urn:tag:prod', name: 'Prod', cat: 0 }, { id: 'urn:tag:dev', name: 'Dev', cat: 0 }, { id: 'urn:tag:test', name: 'Test', cat: 0 },
    { id: 'urn:tag:team-a', name: 'Platform', cat: 1 }, { id: 'urn:tag:team-b', name: 'App', cat: 1 },
    { id: `urn:tag:corp-${site.id}`, name: corpTag, cat: 2 }, { id: 'urn:tag:corp-hq', name: 'HQ', cat: 2 },
    { id: 'urn:tag:gold', name: 'Gold', cat: 3 }, { id: 'urn:tag:silver', name: 'Silver', cat: 3 },
  ];
  const vmTags = {}; const vmCustom = {};
  for (const vm of env.vms) {
    const i = vm.idx; const t = [];
    if (i % 11 !== 0) t.push(i % 3);                 // Environment 누락 1/11
    if (i % 7 !== 0) t.push(3 + (i % 2));            // Owner-Team 누락 1/7
    if (i % 13 !== 0) t.push(i % 17 === 0 ? 6 : 5);  // Corp 누락 1/13 · 일부는 HQ
    if (i % 2 === 0) t.push(7); if (i % 5 === 0) t.push(8);
    if (t.length) vmTags[vm.name] = t;
    const cv = {};
    if (i % 4 !== 0) cv['101'] = ['kim', 'lee', 'park'][i % 3];
    if (i % 6 !== 0) cv['102'] = `CC-${1000 + (i % 9)}`;
    if (Object.keys(cv).length) vmCustom[vm.name] = cv;
  }
  const at = Date.now() - 3_600_000;
  return {
    at, tagsAt: at, customAt: at, tagsError: null, customError: null, tagsUnsupported: false,
    categories: cats, tags, vmTags, hostTags: {},
    fields: [{ key: 101, name: 'Owner', type: 'string', mo: 'VirtualMachine' }, { key: 102, name: 'CostCenter', type: 'string', mo: 'VirtualMachine' }, { key: 103, name: 'Retire-Date', type: 'string', mo: 'VirtualMachine' }],
    vmCustom, truncated: { tags: 0, custom: 0 },
  };
}

// v2.697(B10): VM 구성 속성(vmcfg/parse.js parseVmCfgProps 와 같은 모양) — 판정 갈래가 고루 나오게 idx 로 결정적 분포.
function mkVmCfg(vm, powered) {
  const i = vm.idx;
  const linux = /linux|ubuntu|rhel|centos|rocky/i.test(vm.guestOS || '');
  const cfgId = linux ? (i % 23 === 0 ? 'rhel7_64Guest' : 'rhel8_64Guest') : 'windows2019srv_64Guest';
  const toolsId = powered ? (linux ? 'rhel8_64Guest' : 'windows2019srv_64Guest') : null;
  return {
    at: Date.now() - (i % 30) * 60_000,
    consolidationNeeded: i % 37 === 0,
    cbt: i % 9 !== 0,
    cpuHotAdd: i % 4 === 0,
    memHotAdd: i % 4 === 0,
    cpuReservationMhz: i % 29 === 0 ? 2000 : 0,
    cpuLimitMhz: i % 43 === 0 ? 4000 : -1,
    memReservationMB: i % 31 === 0 ? Math.min(vm.memMB, 8192) : 0,
    memLimitMB: i % 47 === 0 ? 4096 : -1,
    firmware: i % 3 === 0 ? 'bios' : 'efi',
    guestIdConfig: cfgId,
    guestIdTools: toolsId,
    guestNameTools: powered ? vm.guestOS : null,
    guestHostName: powered ? (i % 19 === 0 ? `old-${vm.name}.corp.local` : `${vm.name}.corp.local`) : null,
    bootTime: powered ? Date.now() - (i % 97 === 0 ? 400 + (i % 30) : (i % 120) + 1) * 86_400_000 : null,
    managedBy: i % 61 === 0 ? { extensionKey: 'com.vmware.vcHms', type: 'replica' } : null,
    question: powered && i % 97 === 0 ? { text: 'msg.uuid.altered: This virtual machine might have been moved or copied.' } : null,
  };
}
// v3.54(실제 OS 1단계): VMware Tools 보고 실제 설치 OS(inventory/guestDetail.js parseVmGosProps 와 같은 모양) — 데모 전용 분포.
//   설정값(guestOS)과 실제 OS 가 다른 경우(CentOS 로 설정한 Rocky · Alma, RHEL 로 설정한 Rocky)와 보고가 없는 경우(Tools 11.2 미만 ·
//   한 번도 보고하지 않음)가 고루 나오게 idx 로 결정한다. 어플라이언스(vCenter · NSX)는 Photon OS + 제품 정보.
//   v3.62: 글자 모양은 2026-12-01 운영 실측(docs/design/real-os/measured-2026-12-01.md)을 따른다 — Windows 는 'Windows Server 2019, 64-bit (Build …)' ·
//   Ubuntu 는 배포판 칸에 버전이 섞인 보고 · CentOS 7 의 두 형식 · Photon 의 버전 없는 이름 · TuxCare 연장 커널 · 모르는 배포판(분류하지 못한 이름)까지.
//   분포(어느 VM 이 무엇인지)는 그림용이다.
const DEMO_LINUX_OS = {
  centos7a: { familyName: 'Linux', distroName: 'CentOS Linux', distroVersion: '7', prettyName: 'CentOS Linux 7 (Core)', kernelVersion: '3.10.0-1160.el7.x86_64' },
  centos7b: { familyName: 'Linux', distroName: 'CentOS', distroVersion: '7.9.2009', prettyName: 'CentOS Linux release 7.9.2009 (Core)', kernelVersion: '3.10.0-1160.102.1.el7.x86_64' },
  rocky85: { familyName: 'Linux', distroName: 'Rocky Linux', distroVersion: '8.5', prettyName: 'Rocky Linux 8.5 (Green Obsidian)', kernelVersion: '4.18.0-348.el8.0.2.x86_64' },
  alma92els: { familyName: 'Linux', distroName: 'AlmaLinux', distroVersion: '9.2', prettyName: 'AlmaLinux 9.2 (Turquoise Kodkod)', kernelVersion: '5.14.0-284.1101.el9_2.tuxcare.7.els15.x86_64' },
  ubu2004: { familyName: 'Linux', distroName: 'Ubuntu 20.04.6 LTS', distroVersion: '20.04', prettyName: 'Ubuntu 20.04.6 LTS', kernelVersion: '5.4.0-177-generic' },
  sles15sp4: { familyName: 'Linux', distroName: 'SLES', distroVersion: '15.4', prettyName: 'SUSE Linux Enterprise Server 15 SP4', kernelVersion: '5.14.21-150400.24.97-default' },
  photon3: { familyName: 'Linux', distroName: 'VMware Photon OS', distroVersion: '3.0', prettyName: 'VMware Photon OS/Linux', kernelVersion: '4.19.269-3.ph3' },
  photon5: { familyName: 'Linux', distroName: 'VMware Photon OS', distroVersion: '5.0', prettyName: 'VMware Photon OS/Linux', kernelVersion: '6.1.124-1.ph5' },
  kylin10: { familyName: 'Linux', distroName: 'Kylin Linux Advanced Server', distroVersion: 'V10', prettyName: 'Kylin Linux Advanced Server V10 (Lance)', kernelVersion: '4.19.90-52.22.v2207.ky10.x86_64' },
  win10: { familyName: 'Windows', distroName: 'Windows', distroVersion: '10.0', prettyName: 'Windows 10 Enterprise, 64-bit (Build 18363.657)', kernelVersion: '18363.657', buildNumber: '18363' },
  win2016: { familyName: 'Windows', distroName: 'Windows', distroVersion: '10.0', prettyName: 'Windows Server 2016, 64-bit (Build 14393.7426)', kernelVersion: '14393.7426', buildNumber: '14393' },
  rocky94: { familyName: 'Linux', distroName: 'Rocky Linux', distroVersion: '9.4', prettyName: 'Rocky Linux 9.4 (Blue Onyx)', kernelVersion: '5.14.0-427.13.1.el9_4.x86_64' },
  rocky810: { familyName: 'Linux', distroName: 'Rocky Linux', distroVersion: '8.10', prettyName: 'Rocky Linux 8.10 (Green Obsidian)', kernelVersion: '4.18.0-553.el8_10.x86_64' },
  alma94: { familyName: 'Linux', distroName: 'AlmaLinux', distroVersion: '9.4', prettyName: 'AlmaLinux 9.4 (Seafoam Ocelot)', kernelVersion: '5.14.0-427.13.1.el9_4.x86_64' },
  stream9: { familyName: 'Linux', distroName: 'CentOS Stream', distroVersion: '9', prettyName: 'CentOS Stream 9', kernelVersion: '5.14.0-447.el9.x86_64' },
  rhel94: { familyName: 'Linux', distroName: 'Red Hat Enterprise Linux', distroVersion: '9.4', prettyName: 'Red Hat Enterprise Linux 9.4 (Plow)', kernelVersion: '5.14.0-427.13.1.el9_4.x86_64' },
  ubu2204: { familyName: 'Linux', distroName: 'Ubuntu', distroVersion: '22.04', prettyName: 'Ubuntu 22.04.4 LTS', kernelVersion: '5.15.0-105-generic' },
  ubu2404: { familyName: 'Linux', distroName: 'Ubuntu', distroVersion: '24.04', prettyName: 'Ubuntu 24.04.1 LTS', kernelVersion: '6.8.0-45-generic' },
  sles15: { familyName: 'Linux', distroName: 'SLES', distroVersion: '15.5', prettyName: 'SUSE Linux Enterprise Server 15 SP5', kernelVersion: '5.14.21-150500.55.65-default' },
  deb12: { familyName: 'Linux', distroName: 'Debian GNU/Linux', distroVersion: '12', prettyName: 'Debian GNU/Linux 12 (bookworm)', kernelVersion: '6.1.0-25-amd64' },
  photon4: { familyName: 'Linux', distroName: 'VMware Photon OS', distroVersion: '4.0', prettyName: 'VMware Photon OS/Linux', kernelVersion: '5.10.224-1.ph4-esx' },
  win2022: { familyName: 'Windows', distroName: 'Windows', distroVersion: '10.0', prettyName: 'Windows Server 2022, 64-bit (Build 20348.3328)', kernelVersion: '20348.3328', buildNumber: '20348' },
  win2019: { familyName: 'Windows', distroName: 'Windows', distroVersion: '10.0', prettyName: 'Windows Server 2019, 64-bit (Build 17763.1879)', kernelVersion: '17763.1879', buildNumber: '17763' },
};
function mkVmGos(vm, powered, toolsVersion, hostVersion = null) {
  const i = vm.idx;
  const at = Date.now() - (i % 360) * 60_000;
  const t = Number(toolsVersion);
  const tools112 = Number.isFinite(t) && (t >> 10 > 11 || (t >> 10 === 11 && ((t >> 5) & 31) >= 2));
  const appliance = i % 53 === 0;
  const vapp = appliance ? (i % 106 === 0
    ? { name: 'VMware vCenter Server', vendor: 'VMware Inc.', version: '8.0.3.00300', fullVersion: '8.0.3.00300 Build 24322831' }
    : { name: 'NSX Manager', vendor: 'VMware Inc.', version: '4.1.2.3.0', fullVersion: '4.1.2.3.0.22667789' }) : null;
  // v3.62: 보고가 없는 VM(원인 미상)은 ESXi 7.x 이하 호스트에 몰리게 — 원인 미상 분해 카드가 데모에서도 한 칸에 몰린 모습을 보이게(그림용 가정).
  const oldHost = typeof hostVersion === 'string' && /^[67]\./.test(hostVersion);
  if (!tools112 || (oldHost ? i % 4 !== 0 : i % 29 === 0)) return normalizeGos({ at, asked: true, detailed: null, extra: null, raw: null, vapp });
  // 7회차: 판정 갈래(값이 모두 빔 · 일부만 읽음 · 형식 못 읽음)가 데모 화면에도 나오게 — 원문을 수집기와 같은 파서(parseVmGosProps)로 읽는다.
  //   ⚠ 아래 원문은 그림용 가정이다(실측 전 — 실제 Tools 가 이런 글자를 보내는지는 1단계 점검이 모은다).
  const odd = i % 97 === 5 ? "prettyName='' distroName='' familyName=''"
    : i % 97 === 6 ? "prettyName='Rocky Linux 9.4 (Blue Onyx)' distroName='Rocky Linux' distroVersion='9.4' familyName='Linux' kernelVersion==bad"
      : i % 97 === 7 ? 'OS=Rocky;Version=9.4' : null;
  if (odd) return normalizeGos({ ...parseVmGosProps({ 'guest.guestDetailedData': odd }, at, { asked: true }), vapp });
  // 14회차: vCenter 가 읽기를 거부한(missingSet) 표본 — 수집기와 같은 파서 경로(권한 없는 계정 가정 · 그림용).
  if (i % 97 === 8) return parseVmGosProps({}, at, { asked: true, missing: [{ path: 'guest.guestDetailedData', fault: 'NoPermission' }, { path: 'config.vAppConfig.product', fault: 'NoPermission' }] });
  const g = String(vm.guestOS || '');
  let k;
  if (appliance) k = ['photon4', 'photon5', 'photon3', 'alma92els'][i % 4];
  else if (/CentOS/i.test(g)) k = ['rocky94', 'rocky810', 'centos7a', 'alma94', 'centos7b', 'rocky85', 'stream9'][i % 7];
  else if (/Red Hat/i.test(g)) k = i % 5 === 0 ? 'rocky810' : i % 5 === 1 ? 'rocky94' : 'rhel94';
  else if (/Ubuntu/i.test(g)) k = ['ubu2404', 'ubu2204', 'ubu2004'][i % 3];
  else if (/SUSE/i.test(g)) k = i % 2 ? 'sles15' : 'sles15sp4';
  else if (/Debian/i.test(g)) k = i % 11 === 0 ? 'kylin10' : 'deb12';
  else if (/Windows 10/i.test(g)) k = 'win10';
  else if (/2019/.test(g)) k = i % 7 === 0 ? 'win2016' : 'win2019';
  else k = i % 9 === 0 ? 'win10' : 'win2022';
  const d = DEMO_LINUX_OS[k];
  return normalizeGos({ at, asked: true, parse: 'ok', detailed: { architecture: 'X86', bitness: '64', ...d }, extra: null, raw: null, vapp });
}
// v2.862: 디스크의 데이터스토어는 그 사이트의 실제 데이터스토어 이름(데모 — Bareos 복원 검증이 홈 데이터스토어 여유를 인벤토리로 본다). 이름을 모르면 예전 값.
/** v2.898 데모 스냅샷 트리 — n 개를 한 줄기(+ 넷째는 둘째의 형제 가지)로. 현재 위치는 마지막 노드. 시각은 오래된 것부터. */
function mkSnapTree(i, n) {
  const names = ['pre-patch', 'before-upgrade', 'app-2.4-deploy', 'rollback-point'];
  const descs = ['월간 패치 전', 'OS 업그레이드 전 — 담당 인프라팀', null, '배포 실패 시 되돌릴 지점'];
  const d0 = Date.now() - ((i % 180) + 1) * 86_400_000;
  const out = [];
  for (let k = 0; k < n; k++) {
    out.push({ d: k === 3 ? 1 : k, name: names[k], desc: descs[k], ts: d0 + k * 3 * 86_400_000, state: k === 1 && i % 4 === 0 ? 'poweredOn' : 'poweredOff', quiesced: k === 0 ? (i % 3 === 0) : false, current: false });
  }
  out[n === 4 ? 2 : n - 1].current = true;
  return out;
}

function mkVmDev(vm, dsNames = [], nets = [], siteNo = 0) {
  const i = vm.idx;
  const netAt = (k) => (nets.length ? nets[(i + k) % nets.length] : null);
  const nic = (k, label) => {
    const n = netAt(k);
    const dvs = n?.type === 'DISTRIBUTED_PORTGROUP';
    return { label, adapter: i % 29 === 0 ? 'E1000E' : 'VMXNET 3', backing: n ? (dvs ? 'dvs' : 'std') : 'other', net: n && !dvs ? n.name : null, netRef: n ? n.name : null,
      // v2.935(C-③): 넷째 바이트에 사이트 번호 — 예전에는 사이트 안 순번만 써서 법인마다 같은 MAC 이 나왔고, 데모 CVP 위치가 다른 법인 것으로 덮였다(VM 위치 카드가 거의 '불일치').
      mac: `00:50:56:${(siteNo & 0xff).toString(16).padStart(2, '0')}:${((i >> 7) & 0xff).toString(16).padStart(2, '0')}:${((((i & 0x7f) << 1) | (k & 1)) & 0xff).toString(16).padStart(2, '0')}`,
      connected: !(i % 31 === 0 && k === 0), startConnected: true };
  };
  const dsAt = (k, fb) => (dsNames.length ? dsNames[(i + k) % dsNames.length] : fb);
  const cdConnected = i % 13 === 0;
  return {
    at: Date.now() - (i % 360) * 60_000,
    cdroms: [{ label: 'CD/DVD drive 1', connected: cdConnected, startConnected: cdConnected, iso: cdConnected && i % 2 === 0,
      host: cdConnected && i % 2 === 1, file: cdConnected && i % 2 === 0 ? '[iso-lib] os/rhel-8.9-x86_64-dvd.iso' : null }],
    floppies: i % 53 === 0 ? [{ label: 'Floppy drive 1', connected: false }] : [],
    disks: [
      { label: 'Hard disk 1', mode: 'persistent', sharing: 'sharingNone', rdm: false, rdmMode: null, datastore: dsAt(0, 'ds-01'), capacityGB: 80 },
      ...(i % 7 === 0 ? [{ label: 'Hard disk 2', mode: i % 49 === 0 ? 'independent_nonpersistent' : 'independent_persistent', sharing: i % 35 === 0 ? 'sharingMultiWriter' : 'sharingNone', rdm: false, rdmMode: null, datastore: dsAt(1, 'ds-02'), capacityGB: 200 }] : []),
      ...(i % 59 === 0 ? [{ label: 'Hard disk 3', mode: 'independent_persistent', sharing: 'sharingNone', rdm: true, rdmMode: 'physicalMode', datastore: dsAt(0, 'ds-01'), capacityGB: 500 }] : []),
    ],
    usb: i % 67 === 0 ? 1 : 0, serial: 0, parallel: 0, omitted: 0,
    nics: [nic(0, 'Network adapter 1'), ...(i % 5 === 0 ? [nic(1, 'Network adapter 2')] : [])],   // v2.898
  };
}

function mkVmGpu(hostState, idx, ord = null) {
  const hg = hostState?.gpus || [];
  if (!hg.length) return null;
  const mode = hg[0].mode; // 'vgpu' | 'passthrough' | 'vsga'
  if (mode === 'vsga') return null;            // vSGA는 할당형 GPU 아님
  if (ord != null) {
    if (mode === 'passthrough' && ord >= hg.length) return null;
    if (mode === 'vgpu' && ord % 2 !== 0) return null;
  } else if (idx % 3 !== 0) return null;       // GPU 호스트 VM의 ~1/3만 GPU 보유
  if (mode === 'vgpu') {
    const prof = hg[0].model.includes('A100') ? 'grid_a100-10c' : hg[0].model.includes('H100') ? 'grid_h100-20c' : 'grid_t4-4q';
    return { type: 'vgpu', count: 1, profile: prof, model: hg[0].model };
  }
  return { type: 'passthrough', count: ord != null ? 1 : (idx % 6 === 0 ? 2 : 1), profile: '', model: hg[0].model };
}
/**
 * v2.852: 목 GPU 배치 — 켜진 vGPU VM 을 같은 프로파일끼리 GPU 에 채우고(명목 용량 안에서만 — 실장비는 넘겨 올릴 수 없다),
 * 패스스루 VM 은 순서대로 GPU 한 장씩(pciId = busId). 들어가지 못한 VM 은 배치 목록에 없다(화면의 '배치 확인 안 됨' 이 그대로 보인다).
 * GPU 의 vms 는 VM id 에서 vCenter 접두를 뗀 값이다(실수집의 moref 와 같은 자리 — id = `${vcId}:${ref}`).
 */
function mockGpuPlacement(siteHosts, siteVms, siteId) {
  const cap = (g) => { const m = /(\d{2,3})\s*GB/i.exec(g.model || ''); return m ? Number(m[1]) : Number(g.memGB) || 0; };
  for (const h of siteHosts) {
    const gpus = h.gpus || [];
    if (!gpus.length || gpus[0].mode === 'vsga') continue;
    const onHost = siteVms.filter((v) => v.host === h.name && v.gpu);
    if (gpus[0].mode === 'passthrough') {
      gpus.forEach((g) => { g.pciId = g.busId; });
      let i = 0;
      for (const v of onHost) {
        const ids = [];
        for (let k = 0; k < (v.gpu.count || 1) && i < gpus.length; k++) ids.push(gpus[i++].pciId);
        v.gpu.pciIds = ids;
      }
      continue;
    }
    gpus.forEach((g) => { g.vms = []; g._prof = null; g._used = 0; });
    for (const v of onHost) {
      if (v.powerState !== 'POWERED_ON') continue;
      const per = Number(/-(\d{1,3})[a-z]{1,2}$/i.exec(v.gpu.profile || '')?.[1]);
      if (!(per > 0)) continue;
      const g = gpus.find((x) => x._prof === v.gpu.profile && x._used + per <= cap(x)) || gpus.find((x) => x._prof == null && per <= cap(x));
      if (!g) continue;
      g._prof = v.gpu.profile; g._used += per;
      g.vms.push(v.id.startsWith(`${siteId}:`) ? v.id.slice(siteId.length + 1) : v.id);
    }
    gpus.forEach((g) => { delete g._prof; delete g._used; });
  }
}
function mkLicenses(site) {
  const n = site.hosts;
  return [
    { name: 'vSphere 8 Enterprise Plus', total: n + 8, used: n, key: 'XXXXX-…-AAAAA', edition: 'esxEnterprisePlus', costUnit: 'cpuPackage', product: 'VMware ESX Server', productVersion: '8.0', expires: '2026-12-31' },
    { name: 'VMware vSphere Foundation (cores)', total: n * 40, used: n * 34, key: 'VVVVV-…-EEEEE', edition: 'vvf', costUnit: 'core', product: 'VMware ESX Server', productVersion: '8.0', expires: '2027-03-31' },
    { name: 'vCenter Server 8 Standard', total: 1, used: 1, key: 'YYYYY-…-BBBBB', edition: 'vcExpress', product: 'VMware VirtualCenter Server', productVersion: '8.0', expires: '2026-12-31' },
    { name: 'NSX Data Center Advanced', total: n + 4, used: n, key: 'ZZZZZ-…-CCCCC', edition: 'nsx', product: 'NSX', productVersion: '4.1', expires: site.region === '중국' ? '2025-09-30' : '2027-06-30' },
    { name: 'vSAN Enterprise', total: n, used: Math.round(n * 0.6), key: 'WWWWW-…-DDDDD', edition: 'vsanEnterprise', costUnit: 'cpuPackage', product: 'vSAN', productVersion: '8.0', expires: '2026-12-31' },
  ];
}
function mkSolutions(site) {
  const n = site.id.length;
  const sols = [
    { key: 'com.vmware.nsx.management.nsxt', label: 'VMware NSX-T', company: 'VMware', version: NSX_VERSIONS[n % NSX_VERSIONS.length], category: 'NSX' },
    { key: 'com.vmware.vsan.health', label: 'vSAN', company: 'VMware', version: ['8.0u2', '8.0u1', '7.0u3'][n % 3], category: 'Storage' },
    { key: 'com.vmware.vcHms', label: 'Site Recovery Manager', company: 'VMware', version: ['8.7.0', '8.6.0'][n % 2], category: 'DR' },
    { key: 'com.vmware.vrops', label: 'Aria Operations', company: 'VMware', version: ['8.14.0', '8.12.1'][n % 2], category: 'Mgmt' },
    { key: 'com.vmware.vlcm', label: 'Lifecycle Manager', company: 'VMware', version: site.region === '북미' ? '8.0.3' : '8.0.2', category: 'Mgmt' },
  ];
  // some sites also have HCX / Avi
  if (n % 2 === 0) sols.push({ key: 'com.vmware.hcx', label: 'HCX', company: 'VMware', version: '4.8.0', category: 'Migration' });
  if (n % 3 === 0) sols.push({ key: 'com.vmware.avi.lb', label: 'NSX Advanced LB (Avi)', company: 'VMware', version: '22.1.3', category: 'NSX' });
  return sols;
}
// VM folder paths to mimic a vSphere "VMs and Templates" inventory.
const VM_FOLDERS = [
  'Production/Web', 'Production/DB', 'Production/App', 'Infrastructure/Network',
  'Infrastructure/Storage', 'Test/QA', 'Dev', 'DMZ', 'Discovered virtual machine',
];
/*
 * 서비스 인벤토리(vCenter 폴더 그대로) 데모 — 위 폴더에 더해: 템플릿만 든 폴더 · 네 단계 폴더 · VM 이 하나도 없는 폴더(물리 서버를 넣을 자리).
 *   폴더 이름은 가상이다. VM 이 어느 폴더에 드는지는 순번으로 정해진다(새로 고쳐도 같다).
 */
const VM_FOLDERS_EMPTY = ['Infrastructure/Backup', 'Production/Batch'];
export function mockVmFolder(vm, site) {
  if (vm.idx % 17 === 0) return 'Templates';   // 템플릿(아래 template 과 같은 조건)
  const base = VM_FOLDERS[(vm.idx * 7 + site.id.length) % VM_FOLDERS.length];
  if (base !== 'Production/Web') return base;
  return vm.idx % 5 === 1 ? 'Production/Web/Portal/Front' : vm.idx % 5 === 2 ? 'Production/Web/Portal' : base;
}
/** 데모 폴더 목록(vcenter/vmFolders.js 와 같은 모양) + 경로 → ref. */
const MOCK_FOLDERS = (() => {
  const refOf = new Map(); const list = [];
  const add = (path) => {
    if (refOf.has(path)) return refOf.get(path);
    const cut = path.lastIndexOf('/');
    const parent = cut < 0 ? 'group-v1' : add(path.slice(0, cut));
    const ref = `group-v${list.length + 11}`;
    refOf.set(path, ref); list.push({ ref, parent, name: path.slice(cut + 1) });
    return ref;
  };
  for (const p of [...VM_FOLDERS, 'Production/Web/Portal/Front', 'Templates', ...VM_FOLDERS_EMPTY]) add(p);
  return { refOf, list };
})();
const mkVmFolders = (site) => ({ roots: [{ ref: 'group-v1', dc: `DC-${site.id}` }], list: MOCK_FOLDERS.list.map((f) => ({ ...f })) });
const RES_POOLS = ['Resources', 'Prod', 'Dev', 'Batch', 'HighPriority'];
const DS_TYPES = ['VMFS', 'NFS', 'vSAN'];
const NET_TYPES = ['STANDARD_PORTGROUP', 'DISTRIBUTED_PORTGROUP'];

let seed = 1337;
function rng() {
  // simple deterministic LCG so a baseline is stable, mutated per tick below
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const between = (min, max) => min + rng() * (max - min);
const intBetween = (min, max) => Math.floor(between(min, max + 1));

/** Build the stable baseline estate once. Metrics are added per-tick. */
function buildBaseline() {
  seed = 1337;
  const estate = [];
  for (const site of SITES) {
    const clusters = [];
    const nClusters = Math.max(1, Math.round(site.hosts / 8));
    for (let c = 0; c < nClusters; c++) clusters.push(`${site.city.replace(/\s+/g, '')}-CL${c + 1}`);

    const hosts = [];
    for (let h = 0; h < site.hosts; h++) {
      const cores = pick([16, 24, 32, 48, 64]);
      hosts.push({
        idx: h,
        name: `esxi-${site.id.split('-').slice(1).join('')}-${String(h + 1).padStart(2, '0')}`,
        cluster: clusters[h % clusters.length],
        cpuCores: cores,
        cpuMhzPerCore: pick([2200, 2400, 2600, 2900, 3200]),
        memTotalMB: pick([262144, 393216, 524288, 786432, 1048576]),
      });
    }

    const datastores = [];
    const nDs = Math.max(2, Math.round(site.hosts / 5));
    for (let d = 0; d < nDs; d++) {
      const type = pick(DS_TYPES);
      // Map the datastore type to a backing-storage category. A VMFS volume can be
      // either an internal disk (로컬) or a shared block LUN (SAN); ~1 in 3 is local.
      let storageType, remoteHost = '';
      if (type === 'NFS') { storageType = 'nas'; remoteHost = `nas-${site.id.split('-').slice(1).join('')}.local`; }
      else if (type === 'vSAN') storageType = 'vsan';
      else storageType = (d % 3 === 0) ? 'local' : 'san';
      const label = storageType === 'local' ? 'local' : storageType === 'san' ? 'san' : type.toLowerCase();
      const capacityGB = storageType === 'local' ? pick([1024, 2048, 4096]) : pick([4096, 8192, 16384, 32768, 65536]);
      datastores.push({
        idx: d,
        name: `${site.city.replace(/\s+/g, '').toLowerCase()}-ds-${label}-${d + 1}`,
        type,
        storageType,
        remoteHost,
        ssd: storageType === 'vsan' || (storageType === 'local' && d % 2 === 0),
        capacityGB,
      });
    }

    const networks = [];
    const nNet = Math.max(2, Math.round(site.hosts / 6));
    for (let n = 0; n < nNet; n++) {
      networks.push({
        idx: n,
        name: `${site.city.replace(/\s+/g, '').toLowerCase()}-pg-${['mgmt', 'vmotion', 'prod', 'dmz', 'storage', 'backup'][n % 6]}`,
        type: pick(NET_TYPES),
        vlanId: 100 + n * 10 + (site.lat > 0 ? 0 : 1),
      });
    }

    const vms = [];
    // v3.26.0: 호스트당 7~11대(평균 약 9 — 운영 비율). v2.914 까지 8~16대.
    const vmCount = site.hosts * intBetween(7, 11);
    for (let v = 0; v < vmCount; v++) {
      const host = hosts[v % hosts.length];
      vms.push({
        idx: v,
        host,
        name: `${pick(APP_ROLES)}-${site.id.split('-')[1]}-${String(v + 1).padStart(4, '0')}`,
        guestOS: pick(GUEST_OS),
        cpuCount: pick([1, 2, 2, 4, 4, 8, 16]),
        memMB: pick([2048, 4096, 8192, 8192, 16384, 32768, 65536]),
        storageGB: pick([40, 80, 100, 200, 500, 1024]),
        baseOn: rng() > 0.12, // ~12% powered off
      });
    }

    estate.push({ site, clusters, hosts, datastores, networks, vms });
  }
  return estate;
}

const baseline = buildBaseline();
let tick = 0;

/** Produce a fresh, slightly-drifting snapshot of the whole global estate. */
export function generateSnapshot() { return drainGenerator(snapshotSteps()); }

/**
 * v3.80(2026-12-04 멈춤 프로파일 — 데모 갱신 기동 31.3초): 합성 한 번이 VM 5,991대 · 호스트 650대로 100~190ms 동기였다.
 *   같은 코어(snapshotSteps)를 vCenter 사이에서 sliceMs 마다 양보하며 돈다 — 데모 주 폴러(store.js)가 쓴다. 결과는 generateSnapshot 과 같은 모양이다
 *   (tick 이 한 번 오르는 것도 같다 — 동시에 두 번 돌리지 않는다: store 의 재진입 가드).
 */
export async function generateSnapshotAsync({ sliceMs = 15 } = {}) { return drainGeneratorSliced(snapshotSteps(), sliceMs); }

function* snapshotSteps() {
  tick++;
  const wave = Math.sin(tick / 5);
  const vcenters = [];
  const hosts = [];
  const vms = [];
  const datastores = [];
  const networks = [];
  const alarms = [];

  for (const env of baseline) {
    yield;   // v3.80: vCenter 사이 양보 지점
    const { site } = env;
    // Occasionally a whole vCenter is unreachable.
    const vcReachable = !(site.id === 'vc-me-uae' && Math.floor(tick / 20) % 7 === 3);

    vcenters.push({
      id: site.id,
      name: site.name,
      location: { city: site.city, country: site.country, region: site.region, lat: site.lat, lon: site.lon },
      status: vcReachable ? 'connected' : 'unreachable',
      version: VC_VERSIONS[site.id.length % VC_VERSIONS.length],
      build: '22617221',
      solutions: mkSolutions(site),
      licenses: mkLicenses(site),
      clusterCfg: mkClusterCfg(env),
      tagInv: mkTagInv(env, site),
      vmFolders: mkVmFolders(site),
    });

    if (!vcReachable) {
      alarms.push({
        id: `${site.id}:vc-down`,
        vcenterId: site.id,
        entity: site.name,
        entityType: 'vcenter',
        severity: 'critical',
        message: 'vCenter Server is not responding (connection timeout)',
        time: new Date().toISOString(),
        acknowledged: false,
      });
      continue;
    }

    // Hosts
    const hostMetrics = new Map();
    for (const h of env.hosts) {
      const maint = (h.idx + Math.floor(tick / 3)) % 37 === 0;
      const disconnected = (h.idx * 7 + tick) % 113 === 0;
      const connectionState = disconnected ? 'DISCONNECTED' : maint ? 'MAINTENANCE' : 'CONNECTED';
      const powerState = 'POWERED_ON';
      const cpuTotalMhz = h.cpuCores * h.cpuMhzPerCore;
      // ~1 in 11 hosts runs hot, so a realistic share trips the CPU/mem thresholds.
      const hotCpu = h.idx % 11 === 3;
      const hotMem = h.idx % 13 === 5;
      const cpuLoad = clamp((hotCpu ? 0.88 : 0.25) + (hotCpu ? 0.1 : 0.4) * Math.abs(Math.sin((h.idx + tick) / 7)) + wave * 0.05, 0.03, 0.99);
      const memLoad = clamp((hotMem ? 0.9 : 0.4) + (hotMem ? 0.08 : 0.35) * Math.abs(Math.cos((h.idx + tick) / 9)), 0.1, 0.99);
      const cpuUsageMhz = Math.round(cpuTotalMhz * (disconnected ? 0 : cpuLoad));
      const memUsageMB = Math.round(h.memTotalMB * (disconnected ? 0 : memLoad));
      const vmsOnHost = env.vms.filter((vm) => vm.host === h);
      hostMetrics.set(h, { cpuLoad, memLoad });

      hosts.push({
        id: `${site.id}:${h.name}`,
        vcenterId: site.id,
        name: h.name,
        cluster: h.cluster,
        connectionState,
        powerState,
        cpuCores: h.cpuCores,
        cpuSockets: h.cpuCores >= 24 ? 2 : 1,
        cpuTotalMhz,
        cpuUsageMhz,
        cpuUsagePct: Math.round((cpuUsageMhz / cpuTotalMhz) * 100),
        memTotalMB: h.memTotalMB,
        memUsageMB,
        memUsagePct: Math.round((memUsageMB / h.memTotalMB) * 100),
        vmCount: vmsOnHost.length,
        cpuThreads: h.cpuCores * 2, // logical cores (hyper-threaded)
        cpuModel: CPU_MODELS[(h.idx * 3 + site.id.length) % CPU_MODELS.length],
        version: ESXI_VERSIONS[(h.idx + site.id.length) % ESXI_VERSIONS.length],
        vendor: HW[(h.idx + site.id.length) % HW.length].vendor,
        model: HW[(h.idx + site.id.length) % HW.length].model,
        // v2.716: 서비스태그 — 예전엔 없어서 시리얼 조회 'ESXi 호스트' 가 0건이었다. iDRAC 데모 시드(seed.js)와 같은 규칙이라
        //   Dell 호스트는 자기 iDRAC 서버와 태그가 같다(다르면 hostMatch 가 '다른 장비' 로 본다 — v2.682 R3D-04).
        serviceTag: mockServiceTag(`${site.id}|${h.name}`),
        // v3.6.0(IP 관리 재설계 묶음 다): vmk 주소(관리 · vMotion · 일부 vSAN)와 ESXi 에 설정된 호스트명 — 실수집 soapClient parseVmks · hostDnsName 과 같은 모양.
        //   mgmtIp 는 싣지 않는다(목 원장 행 수를 바꾸지 않게 — 목 호스트 이름은 IP 가 아니라 원장에 호스트 행이 없다).
        vmks: mkVmks(site, h.idx),
        ...mkHostDns(site, h),
        hbas: mkHbas(h.idx, `${site.id}|${h.name}`),
        nics: mkPnics(h.idx, `${site.id}|${h.name}`),   // v2.935(C-③)
        gpus: mkGpus(h.idx, site),
        // v2.852: vSphere 데이터센터 이름(실수집 soapClient 와 같은 키) — VM 의 vcDcPath 와 같은 값. GPU 할당 계층의 '데이터센터' 단계.
        vcDatacenter: `DC-${site.id}`,
        // approximate host power draw (W): idle baseline + per-core + load-dependent
        powerWatts: disconnected ? 0 : Math.round(140 + h.cpuCores * 4.5 + cpuLoad * h.cpuCores * 5 + memLoad * 30),
        // 흡기 온도(섭씨): 부하/전원에 따라 22~38℃ 근방.
        tempC: disconnected ? null : Math.round((22 + cpuLoad * 12 + (h.idx % 5)) * 10) / 10,
        tempMaxC: disconnected ? null : Math.round((40 + cpuLoad * 25 + (h.idx % 7)) * 10) / 10,
        // ESXi가 보고하는 GPU 사용률은 vGPU/vSGA만. 순수 패스쓰루 호스트는 null
        // (게스트 OS 수집이 채움) — 실 환경 동작과 동일하게 시뮬레이션.
        gpuUtilPct: (() => {
          const gs = mkGpus(h.idx, site);
          if (!gs.length || gs.every((g) => g.mode === 'passthrough')) return null;
          return Math.round(cpuLoad * 80 + (h.idx % 17)) % 100;
        })(),
        // v2.653: ESXi GPU 메모리·온도 카운터(vGPU/vSGA 호스트만 — 패스쓰루는 ESXi 가 못 본다). 3번째 호스트마다 비워
        //   '카운터 없음' 도 재현한다(실환경 드라이버에 따라 없을 수 있다).
        ...(() => {
          const gs = mkGpus(h.idx, site);
          if (disconnected || !gs.length || gs.every((g) => g.mode === 'passthrough') || h.idx % 3 === 0) return {};
          const capMB = gs.reduce((a, g) => a + (Number(g.memGB) || 0), 0) * 1024;
          const pct = Math.round(cpuLoad * 60 + (h.idx % 13));
          return { gpuMemUsedPct: pct, gpuMemUsedMB: Math.round((capMB * pct) / 100), gpuTempC: Math.round(34 + cpuLoad * 30 + (h.idx % 5)) };
        })(),
        ...(h.idx % 9 === 8 ? {} : { hcfg: mkHostCfg(h, site) }),
        // v2.706(C4): 부팅 시각 — 몇 대는 최근 7일 안에 재부팅됐다(유지보수 모드 이벤트 유무로 계획/예기치 않음이 갈린다).
        bootTime: disconnected ? null : MOCK_BOOT_BASE - (h.idx % 19 === 3 ? 2 : h.idx % 19 === 11 ? 5 : 40 + (h.idx % 90)) * 86_400_000 - (h.idx % 7) * 3_600_000,
        ...(disconnected ? {} : { perfc: mkHostPerfc(h, site, env.datastores) }),
      });

      if (connectionState === 'DISCONNECTED') {
        alarms.push(mkAlarm(site.id, h.name, 'host', 'critical', 'Host disconnected from vCenter'));
      } else if (connectionState === 'MAINTENANCE') {
        alarms.push(mkAlarm(site.id, h.name, 'host', 'info', 'Host entered maintenance mode'));
      } else if (cpuUsageMhz / cpuTotalMhz > 0.9) {
        alarms.push(mkAlarm(site.id, h.name, 'host', 'warning', `High CPU usage (${Math.round((cpuUsageMhz / cpuTotalMhz) * 100)}%)`));
      } else if (memUsageMB / h.memTotalMB > 0.92) {
        alarms.push(mkAlarm(site.id, h.name, 'host', 'warning', `High memory usage (${Math.round((memUsageMB / h.memTotalMB) * 100)}%)`));
      }
    }

    // VMs
    const vmOrd = new Map(); // v2.653: 호스트별 VM 순번(mkVmGpu)
    // v3.26.0: 호스트 찾기를 이름 색인으로(예전 `hosts.find` 는 VM 마다 전 사이트 호스트를 훑어 650 호스트 · 6,000 VM 에서 틱마다 수백만 번 비교했다).
    const hostByName = new Map();
    for (const x of hosts) if (x.vcenterId === site.id && !hostByName.has(x.name)) hostByName.set(x.name, x);
    for (const vm of env.vms) {
      const hostState = hostByName.get(vm.host.name);
      const ord = vmOrd.get(vm.host.name) || 0; vmOrd.set(vm.host.name, ord + 1);
      const hostDown = hostState?.connectionState === 'DISCONNECTED';
      const powered = vm.baseOn && !hostDown;
      // v2.711: 기본 공식은 CPU 15~75% · 메모리 25~80% 만 나와 라이트사이징 '유휴'(CPU<5%·MEM<20%)와 '과소'(>85%/>90%)가
      //   데모에서 영원히 0건이었다. 일부 VM 에 결정적 프로필을 준다(약 2.7% 유휴 · 2.4% 과부하).
      // v2.716: 'lean'(CPU 평균 8~16%) — 라이트사이징 '과대할당'(vCPU≥2 · CPU 평균<20%)이 데모에서 0건이었다(기본 공식 평균 ≈ 53%).
      const profile = vm.idx % 37 === 5 ? 'idle' : vm.idx % 41 === 7 ? 'hot' : vm.idx % 23 === 4 ? 'lean' : '';
      const wave = (k, d) => Math.abs(Math.sin((vm.idx + tick) / d)) * k;
      const cpuUsagePct = !powered ? 0 : profile === 'idle' ? Math.round(1 + wave(3, 7)) : profile === 'hot' ? Math.round(88 + wave(9, 5))
        : profile === 'lean' ? Math.round(8 + wave(8, 6))
        : Math.round(clamp(15 + 60 * Math.abs(Math.sin((vm.idx + tick) / 11)), 1, 100));
      const memUsagePct = !powered ? 0 : profile === 'idle' ? Math.round(8 + wave(10, 9)) : profile === 'hot' ? Math.round(91 + wave(6, 6))
        : Math.round(clamp(25 + 55 * Math.abs(Math.cos((vm.idx + tick) / 13)), 1, 100));
      // v2.901: 개수를 VM 마다 고정한다 — 예전 intBetween 은 생성할 때마다 바뀌어 같은 VM 의 스냅샷 개수 · 트리가 새로 고칠 때마다 달랐다.
      const snapN = vm.idx % 6 === 0 ? 1 + (vm.idx % 4) : 0;
      vms.push({
        id: `${site.id}:${vm.name}`,
        vcenterId: site.id,
        host: vm.host.name,
        cluster: vm.host.cluster,
        name: vm.name,
        powerState: powered ? 'POWERED_ON' : 'POWERED_OFF',
        template: vm.idx % 17 === 0, // ~6% are templates (always powered off)
        guestOS: vm.guestOS,
        cpuCount: vm.cpuCount,
        memMB: vm.memMB,
        storageGB: vm.storageGB,
        // ~60% thin: committed(사용) < provisioned, 나머지 thick.
        thin: vm.idx % 5 !== 0 && vm.idx % 3 !== 0,
        uncommittedGB: (vm.idx % 5 !== 0 && vm.idx % 3 !== 0) ? Math.round(vm.storageGB * (0.3 + (vm.idx % 4) * 0.15)) : 0,
        cpuUsagePct,
        memUsagePct,
        ipAddress: powered ? mkIp(site, vm.idx) : null,
        ipAddresses: powered ? mkIps(site, vm.idx) : [],
        dns: powered ? mkDns(site, vm.idx, vm.name) : null,   // v2.695: VM 이 쓰는 DNS 서버(IP 대장에는 들어가지 않는다)
        folder: mockVmFolder(vm, site),
        folderRef: MOCK_FOLDERS.refOf.get(mockVmFolder(vm, site)),   // 서비스 인벤토리: 폴더 ref(vcenter/vmFolders.js)
        resourcePool: RES_POOLS[(vm.idx * 3) % RES_POOLS.length],
        // v2.820: Bareos 연동용 정확한 위치(vcenter/vmPlacement.js 와 같은 모양) — 데이터센터는 사이트별 1개, 폴더는 위 folder 의 '/' 경로.
        vcDcPath: `DC-${site.id}`,
        folderPath: `/${mockVmFolder(vm, site)}`,
        // v2.887: 목 instanceUuid — 사이트·순번으로 결정적(vCenter 안에서 유일).
        instanceUuid: `5001${String(site.id.length).padStart(4, '0')}-${String(vm.idx).padStart(4, '0')}-4000-8000-${site.id.replace(/[^a-z0-9]/gi, '').slice(0, 12).padEnd(12, '0').toLowerCase()}`,
        toolsStatus: powered ? (vm.idx % 19 === 3 ? 'OUTDATED' : 'RUNNING') : 'NOT_RUNNING',
        toolsVersion: TOOLS_VERSIONS[vm.idx % TOOLS_VERSIONS.length],
        // 버전/패치 준수 리포트용 — 실환경 SOAP의 guest.toolsVersionStatus2와 동일한 값 집합.
        // v2.716: '업그레이드 필요' 를 idx%17(=템플릿 — 리포트가 빼는 집합)에서 떼었다 — 예전엔 데모에서 항상 0대였다.
        toolsVersionStatus: vm.idx % 59 === 0 ? 'guestToolsNotInstalled' : vm.idx % 19 === 3 ? 'guestToolsNeedUpgrade' : vm.idx % 11 === 0 ? 'guestToolsUnmanaged' : 'guestToolsCurrent',
        hwVersion: `vmx-${[19, 17, 15, 13, 10][vm.idx % 5]}`,
        // 좀비 리포트용 — 소수(약 2%)는 고아/접근불가 상태.
        connectionState: vm.idx % 53 === 0 ? 'orphaned' : vm.idx % 47 === 0 ? 'inaccessible' : 'connected',
        notes: vm.idx % 4 === 0 ? `${pick(['운영', '백업대상', '마이그레이션 예정', 'PoC', '담당: 인프라팀'])} · ${site.id}` : '',
        tags: VM_TAGS[vm.idx % VM_TAGS.length],
        snapshotCount: snapN,
        snapshotSizeGB: vm.idx % 6 === 0 ? Math.round(vm.storageGB * (0.05 + (vm.idx % 5) * 0.06) * 10) / 10 : 0,
        // 스냅샷 나이 감시 데모용 — 1일~180일 분포의 생성일.
        snapshotOldestTs: vm.idx % 6 === 0 ? Date.now() - ((vm.idx % 180) + 1) * 86_400_000 : null,
        snapshotNewestTs: vm.idx % 6 === 0 ? Date.now() - ((vm.idx % 30) + 1) * 86_400_000 : null,
        snapshotNames: vm.idx % 6 === 0 ? ['pre-patch', 'before-upgrade'].slice(0, 1 + (vm.idx % 2)) : [],
        ...(snapN ? { snapshotTree: mkSnapTree(vm.idx, snapN) } : {}),   // v2.898 스냅샷 트리(개수와 같은 노드 수)
        orphanDeltaGB: vm.idx % 6 === 0 ? null : (vm.idx % 71 === 0 ? 12.5 : 0), // v2.698(A3): 스냅샷 0개인데 델타 파일(유령 스냅샷)
        gpu: vm.idx % 17 === 0 ? null : mkVmGpu(hostState, vm.idx, ord), // 템플릿은 GPU 를 받지 않는다
        // v2.697(B10): 구성 속성·장치 위생 — 일부(idx%41)는 아직 수집 전(키 없음)이라 화면의 '수집 중' 을 보인다.
        // v2.906: 로컬 데이터스토어에는 그 호스트(마운트 목록의 한 대)의 VM 디스크만 — 예전에는 모든 호스트 VM 이 로컬 DS 에 놓여 마운트 카드가 '공유 호스트 24대' 였다(화면 판독)
        ...(vm.idx % 41 === 0 ? {} : { gos: mkVmGos(vm, powered, TOOLS_VERSIONS[vm.idx % TOOLS_VERSIONS.length], Number.isFinite(vm.host?.idx) ? ESXI_VERSIONS[(vm.host.idx + site.id.length) % ESXI_VERSIONS.length] : null) }),   // v3.54 실제 OS(Tools 보고) · v3.62 호스트 판
        ...(vm.idx % 41 === 0 ? {} : { cfg: mkVmCfg(vm, powered), dev: mkVmDev(vm, env.datastores.filter((d) => d.storageType !== 'local' || !env.hosts.length || env.hosts[d.idx % env.hosts.length]?.name === vm.host.name).map((d) => d.name), env.networks, SITES.indexOf(site)) }),
        ...((() => { const pc = powered ? mkVmPerfc(vm.idx) : null; return pc ? { perfc: pc } : {}; })()),
      });
    }

    // Datastores
    // v3.26.0: 데이터스토어 → 그 위에 디스크가 있는 VM 의 호스트(VM 순서) — 예전에는 데이터스토어마다 전 VM 을 다시 훑었다(같은 결과).
    const placedByDs = new Map();
    for (const v of vms) {
      if (v.vcenterId !== site.id || !v.host) continue;
      for (const dsName of new Set((v.dev?.disks || []).map((d) => d.datastore))) {
        if (!placedByDs.has(dsName)) placedByDs.set(dsName, []);
        placedByDs.get(dsName).push(v.host);
      }
    }
    for (const ds of env.datastores) {
      // ~1 in 7 datastores is near-full so capacity alarms appear.
      const hot = ds.idx % 7 === 2;
      const usedFrac = clamp((hot ? 0.9 : 0.45) + (hot ? 0.08 : 0.4) * Math.abs(Math.sin((ds.idx + tick) / 6)), 0.1, 0.99);
      const freeGB = Math.round(ds.capacityGB * (1 - usedFrac));
      datastores.push({
        id: `${site.id}:${ds.name}`,
        vcenterId: site.id,
        name: ds.name,
        type: ds.type,
        storageType: ds.storageType,
        remoteHost: ds.remoteHost,
        ssd: ds.ssd,
        capacityGB: ds.capacityGB,
        freeGB,
        usedGB: ds.capacityGB - freeGB,
        usagePct: Math.round(usedFrac * 100),
        accessible: true,
        // v2.700(A17): VMFS 주 버전 · 운영 속성(dscfg/parse.js 와 같은 모양) — 판정 갈래가 나오게 idx 로 결정적.
        ...(/vmfs/i.test(ds.type) ? { vmfsMajor: ds.idx % 9 === 4 ? 5 : 6 } : {}),
        dsUuid: mockDsUuid(site.id, ds.idx),
        ...(ds.idx % 11 === 10 ? {} : { dcfg: {
          at: Date.now() - (ds.idx % 5) * 600_000,
          maintenance: ds.idx % 23 === 6 ? 'inMaintenance' : 'normal',
          uncommittedGB: Math.round(ds.capacityGB * (ds.idx % 8 === 3 ? 0.9 : 0.15)),
          sioc: ds.storageType === 'local' ? false : ds.idx % 4 !== 1,
          vmCount: 8 + (ds.idx * 7) % 45,
          inSdrs: ds.idx % 6 === 0,
          // v2.901: 호스트별 마운트(dscfg parseMounts 와 같은 모양) — 로컬은 한 호스트, 공유는 이 사이트 호스트 8대(결정적). 호스트 moref = 데모 호스트 이름.
          mounts: (() => {
            const hs = env.hosts.length ? (ds.storageType === 'local' ? [env.hosts[ds.idx % env.hosts.length]] : Array.from({ length: Math.min(8, env.hosts.length) }, (_, k) => env.hosts[(ds.idx + k) % env.hosts.length])) : [];
            // VM 디스크가 놓인 호스트는 반드시 마운트한 것으로(호스트 데이터스토어 탭의 'VM 디스크로 역산' 과 '마운트' 가 서로 어긋나지 않게 — v2.901 화면 판독)
            const placed = placedByDs.get(ds.name) || [];
            const refs = [...new Set([...hs.map((h) => h.name), ...placed])];
            const bad = ds.idx % 13 === 5 && refs.length > 1 ? [{ h: refs[refs.length - 1], accessible: false, mounted: true }] : [];
            return { total: refs.length, notAccessible: bad.length, notMounted: 0, hosts: refs, bad, hostsOmitted: 0 };
          })(),
        } }),
      });
      if (usedFrac > 0.9) {
        alarms.push(mkAlarm(site.id, ds.name, 'datastore', usedFrac > 0.95 ? 'critical' : 'warning', `Datastore usage at ${Math.round(usedFrac * 100)}%`));
      }
    }

    // v2.852: GPU 별 VM 배치(실수집의 HostGraphicsInfo.vm · 패스스루 pciId 와 같은 모양) — GPU 할당 계층 데모.
    mockGpuPlacement(hosts.filter((x) => x.vcenterId === site.id), vms.filter((x) => x.vcenterId === site.id), site.id);

    // Networks
    for (const net of env.networks) {
      const vmCount = vms.filter((v) => v.vcenterId === site.id).length;
      networks.push({
        id: `${site.id}:${net.name}`,
        vcenterId: site.id,
        name: net.name,
        type: net.type,
        vlanId: net.vlanId,
        hostCount: env.hosts.length,
        vmCount: Math.round(vmCount / env.networks.length),
      });
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    source: 'mock',
    vcenters,
    hosts,
    vms,
    datastores,
    networks,
    alarms: alarms.sort((a, b) => severityRank(b.severity) - severityRank(a.severity)),
  };
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
// v3.31.0: 셋째 옥텟 = idx / 253 — 예전에는 254 로 나누고 253 으로 나머지를 내서 사이트 VM 이 253대를 넘으면 같은 주소가 다시 나왔다
//   (시연 규모 IP 관리 '중복' 의 한 원인). idx < 253 은 예전과 같은 주소다.
function mkIp(site, idx) {
  const oct = Math.abs(Math.round(site.lat)) % 250;
  return `10.${oct}.${Math.floor(idx / 253) % 254}.${(idx % 253) + 1}`;
}
// v3.6.0(호스트명 대조 시연): 게스트 OS 호스트명 — 대부분 VM 이름과 같고, 17대에 1대는 OS 쪽 이름이 다르다(옛 이름). 이름이 없으면 예전 값.
function guestHostName(name, idx) {
  const n = String(name || '').toLowerCase();
  if (!n) return `vm${idx}`;
  return idx % 17 === 3 ? `${n}-old` : n;
}
// v3.6.0: ESXi vmk 주소(목). 관리(vmk0) 는 VM 대역과 겹치지 않는 10.<법인>.250.x, vMotion · vSAN 은 172.20 · 172.21.
function mkVmks(site, idx) {
  const oct = Math.abs(Math.round(site.lat)) % 250;
  const last = (idx % 240) + 10;
  const out = [{ dev: 'vmk0', ip: `10.${oct}.250.${last}`, mask: '255.255.255.0', pg: 'Management Network' },
    { dev: 'vmk1', ip: `172.20.${oct}.${last}`, mask: '255.255.255.0', pg: 'vMotion' }];
  if (idx % 3 === 0) out.push({ dev: 'vmk2', ip: `172.21.${oct}.${last}`, mask: '255.255.255.0', pg: '' });
  return out;
}
// v3.6.0: ESXi 에 설정된 호스트명(목). 대부분 vCenter 이름과 같고, 일부는 옛 이름(대조 '다름' 시연) · 일부는 못 읽음(null).
function mkHostDns(site, h) {
  if (h.idx % 13 === 5) return { osHostName: null, osDomain: null };
  const dom = `${site.id.replace(/^vc-/, '')}.corp.example`;
  return { osHostName: h.idx % 11 === 4 ? `${h.name}-old` : h.name, osDomain: dom };
}
// Some VMs are multi-homed (mgmt + service + storage NIC). Returns 1-3 IPv4s.
// v3.31.0(사용자 요청 'IP 관리 충돌·중복 목업 고쳐줘' · 선택 '시연용 몇 건만'): 보조 IP 에 사이트 옥텟을 넣는다 — 예전에는 VM 순번만 써서
//   20개 vCenter 에 같은 172.16·192.168 주소가 반복돼 IP 관리가 충돌 2,720 · 중복 270 을 보였다. 그 대신 시연용으로 일부러 몇 건만 만든다:
//   사이트 순번 % 4 === 1 의 VM 42 는 다음 사이트 VM 3 의 주소를 하나 더 갖는다(다른 vCenter 와 겹침 = 충돌) ·
//   % 4 === 2 의 VM 77 은 같은 사이트 VM 76 의 주소를 하나 더 갖는다(같은 vCenter 안 겹침 = 중복). 20개 사이트면 각 5건(꺼진 VM 이면 빠진다).
const DEMO_CONFLICT_IDX = 42;
const DEMO_DUP_IDX = 77;
function mkIps(site, idx) {
  const oct = Math.abs(Math.round(site.lat)) % 250;
  const ips = [mkIp(site, idx)];
  if (idx % 3 === 0) { const j = idx / 3; ips.push(`172.${16 + (Math.floor(j / 253) % 4)}.${oct}.${(j % 253) + 1}`); }   // 스토리지망 — 172.16~19(172.20·21 은 vmk)
  if (idx % 5 === 0) { const j = idx / 5; ips.push(`192.168.${oct}.${(j % 253) + 1}`); }                               // 백업망
  const s = SITES.indexOf(site);
  if (s >= 0 && idx === DEMO_CONFLICT_IDX && s % 4 === 1) ips.push(mkIp(SITES[(s + 1) % SITES.length], 3));
  if (s >= 0 && idx === DEMO_DUP_IDX && s % 4 === 2) ips.push(mkIp(site, DEMO_DUP_IDX - 1));
  return ips;
}
// v2.695: 게스트가 보고하는 DNS 설정(목). 사내 DNS 는 같은 법인 VM 1·2번의 IP(정체 대조가 VM 으로 찾게),
//   일부는 공인 DNS·다른 법인 DNS·DHCP·NIC/OS 불일치·미보고(null)로 둔다.
function mkDns(site, idx, name = '') {
  if (idx % 19 === 0) return null;                                   // Tools 가 DNS 를 보고하지 않음(모름)
  const corp = [mkIp(site, 1), mkIp(site, 2)];
  const dom = `${site.id.replace(/^vc-/, '')}.corp.example`;
  let servers = corp;
  if (idx % 23 === 0) servers = ['8.8.8.8', corp[0]];
  else if (idx % 41 === 0) servers = ['168.126.63.1', '168.126.63.2'];
  else if (idx % 37 === 0) servers = ['10.0.0.53'];                  // 대장에 없는 주소
  const dhcp = idx % 7 === 0;
  const stack = { servers, domain: dom, search: [dom, 'corp.example'], dhcp, hostName: guestHostName(name, idx) };
  const nicServers = idx % 31 === 0 ? [corp[1], '1.1.1.1'] : servers;   // NIC 설정 ≠ OS 실제
  return { servers: [...new Set([...servers, ...nicServers])].slice(0, 8), stack,
    nics: [{ network: 'VM Network', mac: `00:50:56:${(idx >> 8 & 255).toString(16).padStart(2, '0')}:${(idx & 255).toString(16).padStart(2, '0')}:01`,
      servers: nicServers, domain: dom, search: [dom], dhcp }] };
}
function severityRank(s) {
  return { critical: 3, warning: 2, info: 1 }[s] || 0;
}
let alarmSeq = 0;
function mkAlarm(vcenterId, entity, entityType, severity, message) {
  return {
    id: `${vcenterId}:${entity}:${alarmSeq++}`,
    vcenterId,
    entity,
    entityType,
    severity,
    message,
    time: new Date().toISOString(),
    acknowledged: false,
  };
}

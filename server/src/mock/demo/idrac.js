/**
 * mock/demo/idrac.js — 데모(DATA_SOURCE=mock) iDRAC 센서·인벤토리·센서 상세·통합 추이(v2.708).
 *
 * 예전 mock 은 iDRAC 등록 서버에 **전력만** 적재했다(seed.js mockIdracPollTick). 그래서 법인 전산실 온도·서버 온도·
 * 센서 상세·통합 추이·서버 분석(파트·NIC·GPU·시리얼)·파트 장애 화면이 전부 '센서 0대'·'인벤토리 없음' 이었다.
 * 여기서 mock 폴 틱마다 등록 서버(`mock-` 접두만)의 합성 값을 **실제 폴러가 쓰는 같은 저장소**에 넣는다:
 *   sensorStore(1분 표본) · sensorDetailCache(Thermal 상세 + Sensors 컬렉션) · invCache(인벤토리, 30분 주기) ·
 *   metrics DB(통합 추이·법인 온도 계열 백필 — 기동 1회, 이미 있으면 건너뜀) · 전력 DB(14일 백필 — 1회).
 *
 * 규칙(flags.js 머리말): mock 모드에서만 · 실등록(`mock-` 아님)은 건드리지 않는다 · 장비 접속 0 ·
 * 값은 서버 id 에서 결정적으로(demoHash) 만들고 시간에 따라 조금 흔들린다 · 결측은 지어내지 않는다
 * (텔레메트리 라이선스가 없는 서버는 cpuUsagePct 가 null 이고 Sensors 컬렉션의 CPU Usage 센서로만 온다 —
 * 실장비 Enterprise 라이선스 서버와 같은 모양).
 */
import { isMockMode, demoHash, demoRand, demoIp } from './flags.js';
import { mockServiceTag } from '../seed.js';
import { parseThermalTemp, parseThermalFan, parseRedfishSensor } from '../../idrac/sensorDetail.js';
import { pushAll } from '../../util/pushAll.js';
import { createYielder, nextLoopTurn, yieldTurn } from '../../util/timeSlice.js';
import { BM_ONLY_SITES, mockSiteBareMetal } from '../generator.js';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const INVENTORY_MAX_AGE_MS = 30 * MIN;   // idrac/poller.js 와 같은 값(인벤토리·Sensors 컬렉션 주기)

const r1 = (v) => Math.round(v * 10) / 10;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// 서비스태그 규칙은 seed.js 하나(시드와 데모가 같은 규칙). seed.js 는 이 모듈을 import 하지 않는다(순환 금지).
export { mockServiceTag };

/* ───────────────────────── 서버 프로필(결정적) ───────────────────────── */


/**
 * 서버 한 대의 고정 특성. `host` 는 같은 이름의 ESXi 호스트(가상화 호스트를 받치는 iDRAC 이면), `spec` 은 베어메탈 시드 사양.
 * @returns {{id,kind,model,cpuModel,sockets,coresPerSocket,memGB,gpus:string[],license:'datacenter'|'enterprise',
 *   inletBase:number,loadBase:number,phase:number,hot:boolean}}
 */
export function demoServerProfile(server, { host = null, spec = null } = {}) {
  const id = String(server?.id || '');
  const h = demoHash(id);
  const kind = spec ? 'baremetal' : 'esxi';
  const model = spec?.model || host?.model || 'PowerEdge R750';
  const sockets = spec?.sockets || host?.cpuSockets || 2;
  const cores = spec?.cores || host?.cpuCores || 32;
  const gpus = spec ? (spec.gpus || []) : (Array.isArray(host?.gpus) ? host.gpus.map((g) => String(g?.model || 'NVIDIA GPU')) : []);
  // 법인(vCenter) 단위로 전산실 기준 온도가 다르다 — 한 곳은 일부러 따뜻하게(주의 구간 27~32℃).
  const vc = String(server?.vcenterId || server?.datacenterId || '');
  const vcH = demoHash(`room|${vc}`);
  const hot = vcH % 7 === 3;
  const inletBase = (hot ? 27.5 : 19 + (vcH % 50) / 10) + ((h % 30) - 15) / 10;
  return {
    id, kind, model,
    cpuModel: spec?.cpuModel || host?.cpuModel || 'Intel(R) Xeon(R) Gold 6338 CPU @ 2.00GHz',
    sockets, coresPerSocket: Math.max(1, Math.round(cores / sockets)),
    memGB: spec?.memGB || (host?.memTotalMB ? Math.round(host.memTotalMB / 1024) : 512),
    gpus,
    license: h % 5 < 3 ? 'datacenter' : 'enterprise',
    inletBase: r1(inletBase),
    loadBase: spec?.loadBase ?? (15 + (h % 55)),
    phase: (h % 1000) / 1000,
    hot,
  };
}

/** 시각 t 의 CPU 부하(0~100) — 하루 주기 + 서버별 위상 + 15분 단위 작은 흔들림. */
export function demoLoadAt(p, t) {
  const day = Math.sin(2 * Math.PI * ((t % DAY) / DAY + p.phase));
  const noise = (demoRand(`${p.id}|${Math.floor(t / (15 * MIN))}`) - 0.5) * 10;
  return r1(clamp(p.loadBase + day * 14 + noise, 2, 98));
}

/**
 * 시각 t 의 센서 판독 — 실장비 Thermal 응답(Redfish Temperatures[]·Fans[]) 모양의 원소와,
 * 그것을 sensorStore 표본 모양으로 접은 값.
 * @returns {{ rawTemps:object[], rawFans:object[], temps:{name,celsius}[], fans:{name,rpm}[], cpuUsagePct:number|null, load:number }}
 */
export function demoSensorReadingAt(p, t) {
  const load = demoLoadAt(p, t);
  const wob = (k) => (demoRand(`${p.id}|${k}|${Math.floor(t / (10 * MIN))}`) - 0.5);
  const inlet = r1(p.inletBase + Math.sin(2 * Math.PI * ((t % DAY) / DAY)) * 0.8 + wob('in') * 0.6);
  const exhaust = r1(inlet + 9 + load * 0.13 + wob('ex'));
  const rawTemps = [
    { MemberId: 'iDRAC.Embedded.1#SystemBoardInletTemp', Name: 'System Board Inlet Temp', ReadingCelsius: inlet, PhysicalContext: 'Intake',
      LowerThresholdCritical: -7, LowerThresholdNonCritical: 3, UpperThresholdNonCritical: 38, UpperThresholdCritical: 42, Status: { State: 'Enabled', Health: 'OK' } },
    { MemberId: 'iDRAC.Embedded.1#SystemBoardExhaustTemp', Name: 'System Board Exhaust Temp', ReadingCelsius: exhaust, PhysicalContext: 'Exhaust',
      LowerThresholdCritical: 3, LowerThresholdNonCritical: 8, UpperThresholdNonCritical: 70, UpperThresholdCritical: 75, Status: { State: 'Enabled', Health: 'OK' } },
  ];
  for (let i = 1; i <= p.sockets; i++) {
    rawTemps.push({ MemberId: `iDRAC.Embedded.1#CPU${i}Temp`, Name: `CPU${i} Temp`, ReadingCelsius: r1(36 + load * 0.38 + i + wob(`c${i}`) * 2), PhysicalContext: 'CPU',
      LowerThresholdCritical: 3, LowerThresholdNonCritical: 8, UpperThresholdNonCritical: 93, UpperThresholdCritical: 98, Status: { State: 'Enabled', Health: 'OK' } });
  }
  p.gpus.forEach((_, i) => {
    const gl = clamp(load + (demoRand(`${p.id}|g${i}`) - 0.3) * 40, 0, 100);
    rawTemps.push({ MemberId: `iDRAC.Embedded.1#GPU${i + 1}Temp`, Name: `GPU${i + 1} Temp`, ReadingCelsius: r1(33 + gl * 0.42 + wob(`g${i}`) * 2), PhysicalContext: 'GPU',
      UpperThresholdNonCritical: 87, UpperThresholdCritical: 92, Status: { State: 'Enabled', Health: 'OK' } });
  });
  const rawFans = [];
  for (let i = 1; i <= 6; i++) {
    rawFans.push({ MemberId: `0x17||Fan.Embedded.${i}A`, Name: `System Board Fan${i}A`, Reading: Math.round((4200 + load * 40 + wob(`f${i}`) * 300) / 10) * 10, ReadingUnits: 'RPM',
      LowerThresholdCritical: 600, LowerThresholdNonCritical: 840, Status: { State: 'Enabled', Health: 'OK' } });
  }
  return {
    rawTemps, rawFans, load,
    temps: rawTemps.map((x) => ({ name: x.Name, celsius: x.ReadingCelsius })),
    fans: rawFans.map((x) => ({ name: x.Name, rpm: x.Reading })),
    // Dell 텔레메트리 SystemUsage 는 Datacenter 라이선스 전용 — Enterprise 서버는 null(실장비와 같다).
    cpuUsagePct: p.license === 'datacenter' ? Math.round(load) : null,
  };
}

/** Thermal 상세(임계값·상태 포함) — idrac/redfish.js fetchSensors 의 thermalDetail 과 같은 파서를 쓴다. */
export function demoThermalDetail(reading) {
  const out = [];
  for (const t of reading.rawTemps) { const d = parseThermalTemp(t, { chassis: 'System.Embedded.1' }); if (d) out.push(d); }
  for (const f of reading.rawFans) { const d = parseThermalFan(f, { chassis: 'System.Embedded.1' }); if (d) out.push(d); }
  return out;
}

/** Sensors 컬렉션(전압·전류·전력·퍼센트) — fetchSensorCollection 결과 모양. */
export function demoSensorCollection(p, t, watts = null) {
  const reading = demoSensorReadingAt(p, t);
  const S = (Id, Name, ReadingType, ReadingUnits, Reading, PhysicalContext, Thresholds = {}) =>
    parseRedfishSensor({ Id, Name, ReadingType, ReadingUnits, Reading, PhysicalContext, Thresholds, Status: { State: 'Enabled', Health: 'OK' } }, { chassis: 'System.Embedded.1' });
  const w = watts ?? Math.round(300 + reading.load * 4);
  const sensors = [
    S('SystemBoardCPUUsage', 'CPU Usage', 'Percent', '%', Math.round(reading.load), 'CPU'),
    S('SystemBoardMEMUsage', 'MEM Usage', 'Percent', '%', Math.round(clamp(30 + reading.load * 0.5, 0, 100)), 'Memory'),
    S('SystemBoardIOUsage', 'IO Usage', 'Percent', '%', Math.round(clamp(reading.load * 0.4, 0, 100)), 'SystemBoard'),
    S('PS1Voltage1', 'PS1 Voltage 1', 'Voltage', 'V', 228 + Math.round(demoRand(`${p.id}|v1`) * 6), 'PowerSupply', { LowerCritical: { Reading: 180 }, UpperCritical: { Reading: 264 } }),
    S('PS2Voltage2', 'PS2 Voltage 2', 'Voltage', 'V', 229 + Math.round(demoRand(`${p.id}|v2`) * 6), 'PowerSupply', { LowerCritical: { Reading: 180 }, UpperCritical: { Reading: 264 } }),
    S('PS1Current1', 'PS1 Current 1', 'Current', 'A', r1(w / 2 / 230), 'PowerSupply'),
    S('PS2Current2', 'PS2 Current 2', 'Current', 'A', r1(w / 2 / 230), 'PowerSupply'),
    S('SystemBoardPwrConsumption', 'System Board Pwr Consumption', 'Power', 'W', w, 'SystemBoard', { UpperCaution: { Reading: 1210 }, UpperCritical: { Reading: 1330 } }),
    S('SystemBoardDIMMTemp', 'System Board DIMM Temp', 'Temperature', 'Cel', r1(26 + reading.load * 0.12), 'Memory', { UpperCaution: { Reading: 85 }, UpperCritical: { Reading: 90 } }),
  ].filter(Boolean);
  return { ok: true, sensors, chassis: 1, absent: 0, failed: 0, expanded: 1, notRead: 0 };
}

/* ───────────────────────── 인벤토리(결정적 + 일부 부품 장애) ───────────────────────── */

const FW_BY_MODEL = { R760: ['2.3.5', '7.10.30.00'], R750: ['1.13.2', '7.00.00.171'], R740: ['2.21.2', '6.10.80.00'], R650: ['1.12.1', '7.00.00.171'] };

/**
 * 장애 계획 — 대부분 정상, 일부 서버만 부품 이상(파트 장애 화면이 열린 장애·전이·이벤트를 갖게).
 * 하나는 **시간에 따라 열렸다 닫힌다**(6시간 창마다 바뀐다) — 전이(열림/해소) 이벤트가 쌓인다.
 */
export function demoFaultPlan(id, now = Date.now()) {
  const h = demoHash(`fault|${id}`);
  const plan = { disk: null, psu: null, dimm: null, fan: null };
  if (h % 13 === 0) plan.disk = 'predictive';             // 예측 실패(주의)
  if (h % 19 === 0) plan.psu = 'Critical';                 // PSU 이상
  if (h % 23 === 0) plan.dimm = 'Warning';                 // 정정 가능 오류 누적(주의)
  if (h % 11 === 0 && Math.floor(now / (6 * HOUR)) % 2 === 0) plan.fan = 'Critical'; // 오락가락 — 전이 이벤트
  return plan;
}

function macOf(seed) {
  const h = demoHash(`mac|${seed}`); const h2 = demoHash(`mac2|${seed}`);
  const b = [0xb0, 0x26, 0x28, (h >>> 16) & 255, (h >>> 8) & 255, h2 & 255];
  return b.map((x) => x.toString(16).padStart(2, '0')).join(':').toUpperCase();
}

/**
 * idrac/redfish.js fetchInventory 결과와 같은 모양의 인벤토리.
 * @param {object} server 등록부 항목
 * @param {object} p demoServerProfile
 * @param {number} now
 * @param {{watts?:number|null}} [o]
 */
const DEMO_OS = Object.freeze([
  ['Red Hat Enterprise Linux', '9.2'], ['Rocky Linux', '9.3'], ['Microsoft Windows Server 2022 Standard', '10.0.20348'], ['Ubuntu', '22.04.4 LTS'],
]);
/** 데모 OS 이름 — ESXi 호스트는 VMware ESXi, 베어메탈은 목록에서 고정 선택 · 5대에 1대는 iSM 없음(빈 값). */
function demoOsOf(id, kind) {
  const h = demoHash(`os|${id}`);
  if (h % 5 === 0) return {};
  if (kind === 'esxi') return { osName: 'VMware ESXi', osVersion: '8.0.2' };
  const [osName, osVersion] = DEMO_OS[h % DEMO_OS.length];
  return { osName, osVersion };
}
export function demoInventory(server, p, now = Date.now(), { watts = null } = {}) {
  const id = String(server.id);
  const plan = demoFaultPlan(id, now);
  const fam = (/R7\d0|R6\d0/.exec(p.model) || ['R750'])[0];
  const [bios, idracFw] = FW_BY_MODEL[fam] || FW_BY_MODEL.R750;
  const tag = String(server.serviceTag || mockServiceTag(id));
  const hostName = (server.hostNames || [])[0] || server.name || '';
  const sysHealth = [plan.psu, plan.fan].includes('Critical') ? 'Critical' : (plan.disk || plan.dimm ? 'Warning' : 'OK');
  const w = watts ?? Math.round(320 + p.loadBase * 3);

  const inv = {
    collectedAt: now,
    reachable: true,
    collections: { system: 'ok', psus: 'ok', disks: 'ok', storageControllers: 'ok', memoryDimms: 'ok', cpus: 'ok', gpus: 'ok', pcie: 'ok', fans: 'ok' },
    system: {
      hostName, model: p.model, manufacturer: 'Dell Inc.', serviceTag: tag, serialNumber: `CN${String(demoHash(`sn|${id}`)).slice(0, 10)}`,
      sku: tag, hpe: false, assetTag: '', uuid: `4c4c4544-00${String(demoHash(`u|${id}`) % 100).padStart(2, '0')}-4d10-80${String(demoHash(`u2|${id}`) % 100).padStart(2, '0')}-${tag.toLowerCase().padEnd(12, '0').slice(0, 12)}`,
      biosVersion: bios, powerState: 'On', health: sysHealth, indicatorLED: 'Off',
      // v3.3.0: OS 이름(iDRAC ServerOS 속성 — iSM 이 있어야 채워진다). 데모는 서버마다 고정 — 5대에 1대는 iSM 없음(빈 값)으로 '—' 를 보인다
      ...demoOsOf(id, p.kind),
    },
    idrac: { firmwareVersion: idracFw, model: '15G Monolithic', type: 'BMC', dateTime: new Date(now).toISOString(), ipmiVersion: '2.0' },
    cpu: { count: p.sockets, model: p.cpuModel, cores: p.sockets * p.coresPerSocket, threads: p.sockets * p.coresPerSocket * 2, health: 'OK' },
    memory: { totalGiB: p.memGB, health: plan.dimm ? 'Warning' : 'OK' },
    boot: { mode: 'UEFI', overrideTarget: 'None', overrideEnabled: 'Disabled', secureBoot: 'present', bootOrderCount: 4 },
    powerState: 'On',
    network: [{ name: 'NIC.1', mac: macOf(`${id}|bmc`), hostName: `idrac-${tag.toLowerCase()}`, fqdn: `idrac-${tag.toLowerCase()}.mgmt.local`, ipv4: String(server.host || '').replace(/^https?:\/\//, '') }],
    bios: { version: bios, attributes: { BootMode: 'Uefi', SysProfile: 'PerfOptimized', ProcVirtualization: 'Enabled', LogicalProc: 'Enabled', SriovGlobalEnable: p.kind === 'esxi' ? 'Enabled' : 'Disabled', MemOpMode: 'OptimizerMode', ProcTurboMode: 'Enabled', SecureBoot: 'Enabled' }, attributeCount: 412 },
  };
  inv.psus = [1, 2].map((i) => ({
    name: `PS${i} Status`, model: 'PWR SPLY,1400W,RDNT,LTON', manufacturer: 'DELL', serial: `CNLOD${String(demoHash(`ps${i}|${id}`)).slice(0, 9)}`, partNumber: '0RYMG6A02',
    capacityWatts: 1400, inputWatts: plan.psu && i === 2 ? null : Math.round(w / (plan.psu ? 1 : 2)), outputWatts: plan.psu && i === 2 ? null : Math.round(w / (plan.psu ? 1 : 2) * 0.94),
    lineInputVoltage: plan.psu && i === 2 ? 0 : 230, health: plan.psu && i === 2 ? plan.psu : 'OK', state: 'Enabled', firmware: '00.1D.7D',
  }));
  inv.powerCap = { limitWatts: null, allocatedWatts: 1400, metricWatts: w };
  const diskN = p.kind === 'baremetal' ? 6 : 2;
  inv.storageControllers = [
    { name: 'BOSS-S2', model: 'BOSS-S2', manufacturer: 'DELL', firmware: '2.5.13.4008', speedGbps: 6, protocols: 'SATA', health: 'OK' },
    ...(p.kind === 'baremetal' ? [{ name: 'PERC H755 Front', model: 'PERC H755 Front', manufacturer: 'DELL', firmware: '52.21.0-4606', speedGbps: 12, protocols: 'SAS/SATA', health: 'OK' }] : []),
  ];
  inv.disks = Array.from({ length: diskN }, (_, i) => {
    const boss = i < 2;
    const pf = plan.disk && i === diskN - 1;
    return {
      // Dell 이 Drive 자원에 붙이는 Id(FQDD) 꼴 — 디스크 배드 섹터 이력이 디스크 값 · 로그 위치를 이 Id 로 맞춘다(v3.10.1 데모).
      id: boss ? `Disk.Direct.${i}-${i}:AHCI.SL.2-1` : `Disk.Bay.${i}:Enclosure.Internal.0-1:RAID.Integrated.1-1`,
      name: boss ? `SSD ${i} (BOSS)` : `Solid State Disk 0:1:${i}`,
      model: boss ? 'MTFDDAV480TDS' : 'KPM6XRUG3T84', serial: `S${String(demoHash(`d${i}|${id}`)).slice(0, 9)}`,
      capacityGB: boss ? 480 : 3840, media: 'SSD', protocol: boss ? 'SATA' : 'SAS',
      health: pf ? 'Warning' : 'OK', state: 'Enabled', predictiveFailure: !!pf, rpm: null,
      // v3.51 부품 수명(⑧) 데모 — 키로 정해지는 합성 값(실장비 값이 아니다). 몇 서버는 한 SSD 만 빨리 닳게(같은 모델 대비 비교를 화면에서 볼 수 있게)
      lifeLeftPct: Math.max(1, 98 - (demoHash(`life${i}|${id}`) % 9) - (i === diskN - 2 && demoHash(`fast|${id}`) % 4 === 0 ? 55 : 0)),
    };
  });
  const dimmGB = 64;
  const dimmN = Math.max(4, Math.min(24, Math.round(p.memGB / dimmGB)));
  const slots = p.sockets * 16;
  inv.memoryDimms = Array.from({ length: Math.min(64, slots) }, (_, i) => {
    const sock = String.fromCharCode(65 + Math.floor(i / 16)); const slot = (i % 16) + 1;
    const present = i < dimmN;
    return present ? {
      locator: `DIMM.Socket.${sock}${slot}`, sizeGB: dimmGB, speedMHz: 3200, type: 'DDR4', manufacturer: 'Samsung', partNumber: 'M393A8G40AB2-CWE',
      serial: `${String(demoHash(`m${i}|${id}`)).slice(0, 8)}`, rank: 2, health: plan.dimm && i === 3 ? 'Warning' : 'OK', state: 'Enabled',
    } : { locator: `DIMM.Socket.${sock}${slot}`, sizeGB: null, speedMHz: null, type: '', manufacturer: '', partNumber: '', serial: '', rank: null, health: '', state: 'Absent' };
  // 빈 슬롯(State Absent)은 일부 서버에만 2칸 싣는다 — 실장비는 빈 슬롯을 전부 나열하기도 하지만, 데모에서 전부 실으면
  //   부품 인벤토리가 '미상' 수천 행으로 덮인다. 빈 슬롯이 '빈 슬롯'(장애 아님)으로 분류되는 것은 그 2칸이면 보인다.
  }).filter((d, i) => d.sizeGB != null || (demoHash(`absent|${id}`) % 3 === 0 && i < dimmN + 2));
  inv.cpus = Array.from({ length: p.sockets }, (_, i) => ({
    socket: `CPU.Socket.${i + 1}`, model: p.cpuModel, manufacturer: /amd/i.test(p.cpuModel) ? 'AMD' : 'Intel',
    cores: p.coresPerSocket, threads: p.coresPerSocket * 2, maxSpeedMHz: 4000, health: 'OK', state: 'Enabled',
  }));
  inv.gpus = p.gpus.map((m, i) => ({ name: `Video.Slot.${i + 2}-1`, model: m, manufacturer: 'NVIDIA Corporation', health: 'OK', state: 'Enabled' }));
  const fast = p.kind === 'baremetal' && demoHash(`nic|${id}`) % 3 === 0 ? 'Mellanox ConnectX-6 Dx Dual Port 100GbE QSFP56' : 'Broadcom Adv. Dual 25Gb Ethernet';
  const fastMb = /100GbE/.test(fast) ? 100000 : 25000;
  inv.nics = [
    { name: 'NIC.Embedded.1', model: 'Broadcom Gigabit Ethernet BCM5720', partNumber: '0JH3NF', serial: `CN${String(demoHash(`n1|${id}`)).slice(0, 8)}`, firmware: '22.31.6',
      ports: [1, 2].map((k) => ({ id: `NIC.Embedded.1-${k}-1`, link: k === 1 ? 'Up' : 'Down', speedMbps: 1000, mac: macOf(`${id}|e${k}`) })) },
    { name: 'NIC.Slot.1', model: fast, partNumber: '0F6FXM', serial: `CN${String(demoHash(`n2|${id}`)).slice(0, 8)}`, firmware: '22.31.6',
      ports: [1, 2].map((k) => ({ id: `NIC.Slot.1-${k}-1`, link: 'Up', speedMbps: fastMb, mac: macOf(`${id}|s${k}`) })) },
  ];
  inv.fans = Array.from({ length: 6 }, (_, i) => ({
    name: `System Board Fan${i + 1}A`, model: '', partNumber: '', manufacturer: '',
    health: plan.fan && i === 3 ? plan.fan : 'OK', redundant: true,
  }));
  inv.pcie = [
    { name: 'BOSS-S2 Adapter', model: 'BOSS-S2', manufacturer: 'DELL', deviceType: 'SingleFunction', firmware: '2.5.13.4008', health: 'OK' },
    { name: fast, model: fast, manufacturer: /Mellanox/.test(fast) ? 'Mellanox Technologies' : 'Broadcom Inc.', deviceType: 'MultiFunction', firmware: '22.31.6', health: 'OK' },
    ...(p.kind === 'esxi' ? [{ name: 'Emulex LPe35002 32Gb 2-Port PCIe Fibre Channel Adapter', model: 'LPe35002', manufacturer: 'Emulex Corporation', deviceType: 'MultiFunction', firmware: '12.8.351.40', health: 'OK' }] : []),
    ...p.gpus.map((m) => ({ name: m, model: m, manufacturer: 'NVIDIA Corporation', deviceType: 'SingleFunction', firmware: '94.00.5F.00.01', health: 'OK' })),
  ];
  inv.health = {
    overall: sysHealth, processor: 'OK', memory: inv.memory.health,
    storage: inv.disks.some((d) => d.health !== 'OK') ? 'Warning' : 'OK',
    psu: inv.psus.some((x) => x.health !== 'OK') ? 'Warning' : 'OK',
    fan: inv.fans.some((x) => x.health !== 'OK') ? 'Warning' : 'OK', battery: 'OK',
    ...(inv.gpus.length ? { gpu: 'OK' } : {}),
  };
  inv.events = [];
  if (plan.psu) inv.events.push({ severity: 'Critical', created: new Date(now - 3 * HOUR).toISOString(), message: 'The power input for power supply 2 is lost.' });
  if (plan.fan) inv.events.push({ severity: 'Critical', created: new Date(now - 40 * MIN).toISOString(), message: 'Fan 4A RPM is less than the lower critical threshold.' });
  if (plan.disk) inv.events.push({ severity: 'Warning', created: new Date(now - 26 * HOUR).toISOString(), message: `Predictive failure reported for Solid State Disk 0:1:${diskN - 1}.` });
  if (plan.dimm) inv.events.push({ severity: 'Warning', created: new Date(now - 9 * HOUR).toISOString(), message: 'Correctable memory error rate exceeded for DIMM A4.' });
  inv.licenses = [{ name: p.license === 'datacenter' ? 'iDRAC9 Datacenter License' : 'iDRAC9 Enterprise License', type: 'Production', entitlement: `ENT${String(demoHash(`lic|${id}`)).slice(0, 8)}`, expiry: '' }];
  inv.idracUsers = [{ id: '2', userName: 'root', role: 'Administrator', enabled: true }, { id: '3', userName: 'monitor', role: 'ReadOnly', enabled: true }];
  inv.firmware = [
    { name: 'BIOS', version: bios, updateable: true, type: 'BIOS' },
    { name: 'Integrated Dell Remote Access Controller', version: idracFw, updateable: true, type: 'iDRAC' },
    { name: 'Dell 64 Bit uEFI Diagnostics', version: '4301A73', updateable: true, type: 'Other' },
    { name: 'BOSS-S2', version: '2.5.13.4008', updateable: true, type: 'Storage' },
    { name: `Broadcom Gigabit Ethernet BCM5720 - ${macOf(`${id}|e1`)}`, version: '22.31.6', updateable: true, type: 'NIC' },
    { name: 'PS1 Power Supply', version: '00.1D.7D', updateable: true, type: 'PSU' },
  ];
  return inv;
}

/* ───────────────────────── 베어메탈 시드(ESXi 아님) · 서비스태그 보정 ───────────────────────── */

export const BM_PREFIX = 'mock-bmsrv-';

const ROLES = [
  { suffix: 'db', model: 'PowerEdge R750', cpuModel: 'Intel(R) Xeon(R) Gold 6342 CPU @ 2.80GHz', sockets: 2, cores: 48, memGB: 1024, gpus: [], loadBase: 45 },
  { suffix: 'app', model: 'PowerEdge R650', cpuModel: 'Intel(R) Xeon(R) Silver 4314 CPU @ 2.40GHz', sockets: 2, cores: 32, memGB: 256, gpus: [], loadBase: 25 },
  { suffix: 'gpu', model: 'PowerEdge R750xa', cpuModel: 'Intel(R) Xeon(R) Gold 6338 CPU @ 2.00GHz', sockets: 2, cores: 64, memGB: 1024, gpus: null, loadBase: 60 },
];

/**
 * v3.26.0 — 시연 규모(물리 서버 1,200대 중 베어메탈 550대)의 역할 사양. 이름의 역할 토큰이 다른 데모 판정에 쓰인다
 * (베어메탈 사용률: 이름에 'db' → FC HBA · 'db|gpu' → 25GbE — `baremetal.js demoBmUsageRow`). 전부 Dell(iDRAC 데모가 받친다).
 * gpus: null 이면 GPU 2~4장(서버 해시), 배열이면 그대로.
 */
const ROLE_SPECS = {
  db: ROLES[0],
  app: ROLES[1],
  gpu: ROLES[2],
  aigpu: { suffix: 'aigpu', model: 'PowerEdge XE9680', cpuModel: 'Intel(R) Xeon(R) Platinum 8480+ CPU @ 2.00GHz', sockets: 2, cores: 112, memGB: 2048, gpus: Array(8).fill('NVIDIA H100 80GB HBM3'), loadBase: 70 },
  hpc: { suffix: 'hpc', model: 'PowerEdge C6620', cpuModel: 'Intel(R) Xeon(R) Platinum 8462Y+ CPU @ 2.80GHz', sockets: 2, cores: 64, memGB: 512, gpus: [], loadBase: 72 },
  login: { suffix: 'login', model: 'PowerEdge R660', cpuModel: 'Intel(R) Xeon(R) Gold 6430 CPU @ 2.10GHz', sockets: 2, cores: 64, memGB: 512, gpus: [], loadBase: 18 },
  stor: { suffix: 'stor', model: 'PowerEdge R760xd2', cpuModel: 'Intel(R) Xeon(R) Silver 4410Y CPU @ 2.00GHz', sockets: 2, cores: 24, memGB: 256, gpus: [], loadBase: 22 },
  bkp: { suffix: 'bkp', model: 'PowerEdge R740xd2', cpuModel: 'Intel(R) Xeon(R) Silver 4214R CPU @ 2.40GHz', sockets: 2, cores: 24, memGB: 192, gpus: [], loadBase: 30 },
  k8s: { suffix: 'k8s', model: 'PowerEdge R6625', cpuModel: 'AMD EPYC 9354 32-Core Processor', sockets: 2, cores: 64, memGB: 768, gpus: [], loadBase: 50 },
  log: { suffix: 'log', model: 'PowerEdge R660', cpuModel: 'Intel(R) Xeon(R) Gold 5418Y CPU @ 2.00GHz', sockets: 2, cores: 48, memGB: 512, gpus: [], loadBase: 35 },
  hanadb: { suffix: 'hanadb', model: 'PowerEdge R960', cpuModel: 'Intel(R) Xeon(R) Platinum 8460H CPU @ 2.20GHz', sockets: 4, cores: 160, memGB: 6144, gpus: [], loadBase: 40 },
  web: { suffix: 'web', model: 'PowerEdge R650xs', cpuModel: 'Intel(R) Xeon(R) Silver 4310 CPU @ 2.10GHz', sockets: 2, cores: 24, memGB: 128, gpus: [], loadBase: 20 },
  mesdb: { suffix: 'mesdb', model: 'PowerEdge R750', cpuModel: 'Intel(R) Xeon(R) Gold 6342 CPU @ 2.80GHz', sockets: 2, cores: 48, memGB: 768, gpus: [], loadBase: 48 },
  mes: { suffix: 'mes', model: 'PowerEdge R650', cpuModel: 'Intel(R) Xeon(R) Silver 4314 CPU @ 2.40GHz', sockets: 2, cores: 32, memGB: 256, gpus: [], loadBase: 38 },
  scada: { suffix: 'scada', model: 'PowerEdge R550', cpuModel: 'Intel(R) Xeon(R) Silver 4309Y CPU @ 2.80GHz', sockets: 2, cores: 16, memGB: 128, gpus: [], loadBase: 30 },
  wmsdb: { suffix: 'wmsdb', model: 'PowerEdge R750', cpuModel: 'Intel(R) Xeon(R) Gold 5318Y CPU @ 2.10GHz', sockets: 2, cores: 48, memGB: 512, gpus: [], loadBase: 42 },
  wms: { suffix: 'wms', model: 'PowerEdge R650', cpuModel: 'Intel(R) Xeon(R) Silver 4314 CPU @ 2.40GHz', sockets: 2, cores: 32, memGB: 256, gpus: [], loadBase: 34 },
};
/** 법인 종류별 역할 순환(첫 서버부터 차례로) — 대수가 많아도 비율이 이 순환을 따른다. */
const ROLE_CYCLE = {
  corp: ['db', 'app', 'k8s', 'bkp', 'db', 'log', 'k8s', 'web', 'hanadb', 'app', 'k8s', 'db', 'stor'],
  '공장(MES)': ['mesdb', 'mes', 'scada', 'mes', 'bkp', 'mes', 'scada', 'db', 'app', 'mesdb'],
  'AI/HPC 센터': ['aigpu', 'hpc', 'hpc', 'gpu', 'hpc', 'stor', 'aigpu', 'hpc', 'login', 'hpc', 'stor'],
  'DR 사이트': ['db', 'bkp', 'app', 'stor', 'db', 'bkp', 'k8s'],
  '물류 센터': ['wmsdb', 'wms', 'wms', 'bkp', 'app'],
};
/** 사이트 표에 대수가 없는 vCenter(MOCK_SCALE 사본 · 테스트의 가짜 vCenter)의 베어메탈 대수. */
const BM_DEFAULT_PER_VC = 12;

function bmSpec(id, name, role, i, extra) {
  const r = ROLE_SPECS[role] || ROLE_SPECS.app;
  const gpuModel = ['NVIDIA A100 80GB PCIe', 'NVIDIA L40S', 'NVIDIA H100 80GB'][demoHash(id) % 3];
  return {
    id, name, ...extra,
    host: demoIp(`bm|${id}`, 10), serviceTag: mockServiceTag(id),
    model: r.model, cpuModel: r.cpuModel, sockets: r.sockets, cores: r.cores, memGB: r.memGB,
    gpus: r.gpus || Array.from({ length: 2 + (demoHash(id) % 3) }, () => gpuModel),
    loadBase: r.loadBase + (demoHash(`lb|${id}`) % 20) - 10 + i,
  };
}

/**
 * 스냅샷의 vCenter 들 + vCenter 없는 데모 법인(generator `BM_ONLY_SITES`)에서 베어메탈 사양을 결정적으로 만든다.
 *  · vCenter 법인: 사이트 표의 `bm` 대수(없으면 12). 첫 서버들은 v2.708 과 같은 id·이름·사양이다 — 모든 vCenter 의 `db01`,
 *    앞 4곳의 `gpu01`, 앞 2곳의 법인 귀속 없는 `app01`(이미 시드된 데모 설치본이 그 id 로 남아 있다).
 *  · vCenter 없는 법인: `datacenterId: dc-<slug>`(pdu.js demoCorps 가 같은 id 로 DataCenter 를 만든다) · v3.31.0 부터 `vcenterId` = 인근 vCenter(`parentVc`).
 * 기본 사이트 표(20 vCenter)면 310 + 240 = **550대**(테스트가 고정).
 * @returns {Array<{id,name,vcenterId,datacenterId,homeVc,host,serviceTag,model,cpuModel,sockets,cores,memGB,gpus:string[],loadBase}>}
 */
export function demoBareMetalSpecs(snapshot) {
  const vcs = (snapshot?.vcenters || []).map((v) => v.id).filter(Boolean).slice(0, 60);
  if (!vcs.length) return [];
  const out = [];
  vcs.forEach((vc, vi) => {
    const city = String(vc).replace(/^vc-/, '');
    const legacy = [];
    ROLES.forEach((r, i) => {
      if (r.suffix === 'gpu' && vi >= 4) return;
      if (r.suffix === 'app' && vi >= 2) return;
      legacy.push([r.suffix, i]);
    });
    const total = Math.max(legacy.length, mockSiteBareMetal(vc) ?? BM_DEFAULT_PER_VC);
    const seq = new Map();
    const next = (role) => { const n = (seq.get(role) || 0) + 1; seq.set(role, n); return n; };
    for (const [role, i] of legacy) {
      next(role);
      const id = `${BM_PREFIX}${vc}-${role}01`;
      // app 서버는 법인(vCenter) 귀속 없이 둔다 — '법인 귀속 없음' 경로(사용률 수집의 귀속 없는 서버 포함·화면 사유)도 보이게.
      out.push(bmSpec(id, `bm-${city}-${role}01`, role, i, { vcenterId: role === 'app' ? '' : vc, datacenterId: '', homeVc: vc }));
    }
    const cycle = ROLE_CYCLE.corp;
    for (let k = 0, have = legacy.length; have < total; k++, have++) {
      const role = cycle[k % cycle.length];
      const n = next(role);
      const tag = String(n).padStart(2, '0');
      out.push(bmSpec(`${BM_PREFIX}${vc}-${role}${tag}`, `bm-${city}-${role}${tag}`, role, k % 3, { vcenterId: vc, datacenterId: '', homeVc: vc }));
    }
  });
  const vcSet = new Set(vcs);
  for (const site of BM_ONLY_SITES) {
    const dc = `dc-${site.slug}`;
    // v3.31.0: 인근 vCenter 법인에 귀속(그 vCenter 가 스냅샷에 있을 때만 — 테스트의 가짜 스냅샷이면 귀속 없음 그대로)
    const parent = site.parentVc && vcSet.has(site.parentVc) ? site.parentVc : '';
    const cycle = ROLE_CYCLE[site.role] || ROLE_CYCLE.corp;
    const seq = new Map();
    for (let k = 0; k < site.bm; k++) {
      const role = cycle[k % cycle.length];
      const n = (seq.get(role) || 0) + 1; seq.set(role, n);
      const tag = String(n).padStart(2, '0');
      out.push(bmSpec(`${BM_PREFIX}${dc}-${role}${tag}`, `bm-${site.slug}-${role}${tag}`, role, k % 3, { vcenterId: parent, datacenterId: dc, homeVc: parent }));
    }
  }
  return out;
}

let _specCache = new Map();
/** 등록부 id → 베어메탈 사양(데모로 시드한 것만). */
export function bareMetalSpecOf(id) { return _specCache.get(String(id)) || null; }
/** 사양 캐시를 스냅샷에서 채운다(재시작 직후 첫 틱에도 베어메탈 프로필이 같게). 스냅샷이 비면 건드리지 않는다. */
export function primeBareMetalSpecs(snapshot) {
  const specs = demoBareMetalSpecs(snapshot);
  if (specs.length) _specCache = new Map(specs.map((s) => [s.id, s]));
  return specs.length;
}

let _seedDone = false;
/**
 * 베어메탈 시드 — mock 이고, 등록부가 mock 항목뿐일 때만. 사양 캐시는 매번 채운다(재시작 뒤에도 프로필이 같게).
 * v3.26.0: 예전에는 `mock-bmsrv-` 가 하나라도 있으면 건너뛰었다 — 그러면 v2.914 이전 규모(17대)로 시드된 데모 설치본이
 * 시연 규모(550대)로 늘지 않는다. 이제 **있는 것이 사양의 절반 미만일 때만 빠진 id 를 보충**한다(사람이 데모 서버 몇 대를
 * 지운 것은 되살리지 않는다). 등록부 저장은 한 번에 묶는다(addServer 를 550번 부르면 매번 전체 파일을 다시 쓴다).
 */
export async function ensureBareMetalSeed(snapshot) {
  if (!isMockMode()) return { skipped: 'not-mock' };
  const specs = demoBareMetalSpecs(snapshot);
  if (!specs.length) return { skipped: 'no-snapshot' };
  primeBareMetalSpecs(snapshot);
  if (_seedDone) return { skipped: 'done' };
  const { loadRegistry, importServers } = await import('../../idrac/registry.js');
  const reg = loadRegistry();
  _seedDone = true;
  if (reg.some((s) => !String(s.id).startsWith('mock-'))) return { skipped: 'real-entries' };
  const have = new Set(reg.filter((s) => String(s.id).startsWith(BM_PREFIX)).map((s) => String(s.id)));
  if (have.size >= Math.ceil(specs.length / 2)) return { skipped: 'exists' };
  const missing = specs.filter((s) => !have.has(s.id));
  const r = importServers(missing.map((s) => ({ id: s.id, name: s.name, host: s.host, username: 'root', password: 'mock', vcenterId: s.vcenterId,
    datacenterId: s.datacenterId || '', serviceTag: s.serviceTag, hostNames: [s.name] })), 'merge');
  const n = r?.ok ? r.added : 0;
  // 전력 이력은 idrac.js backfillPower 가 서버마다(이력이 없는 서버만) 채운다.
  if (n) console.log(`[mock] 베어메탈 데모 시드: iDRAC 등록 ${n}대(ESXi 아님${have.size ? ` — 기존 ${have.size}대에 보충` : ''})`);
  return { added: n };
}

let _tagRepaired = false;
/**
 * seed.js 초판의 서비스태그 충돌 1회 보정 — `mock-` 항목 중 태그가 겹치는 것만 고유 태그로 바꾼다(실등록은 건드리지 않는다).
 * @returns {Promise<{fixed:number}|{skipped:string}>}
 */
export async function repairMockServiceTags() {
  if (!isMockMode()) return { skipped: 'not-mock' };
  if (_tagRepaired) return { skipped: 'done' };
  _tagRepaired = true;
  const { loadRegistry, updateServer } = await import('../../idrac/registry.js');
  const reg = loadRegistry().filter((s) => String(s.id).startsWith('mock-'));
  const count = new Map();
  for (const s of reg) { const t = String(s.serviceTag || '').toUpperCase(); if (t) count.set(t, (count.get(t) || 0) + 1); }
  let fixed = 0;
  for (const s of reg) {
    const t = String(s.serviceTag || '').toUpperCase();
    if (t && count.get(t) > 1) {
      const r = updateServer(s.id, { serviceTag: mockServiceTag(`${s.vcenterId}|${s.name}`) });
      if (r?.ok) fixed += 1;
    }
  }
  if (fixed) console.log(`[mock] iDRAC 데모 서비스태그 충돌 보정: ${fixed}대`);
  return { fixed };
}

/* ───────────────────────── 폴 틱 + 백필 ───────────────────────── */

let _sensorBackfilled = false;   // 인메모리 sensorStore — 재시작마다 24시간 다시 채운다(가볍다)
let _metricsBackfill = null;     // 진행 중 프라미스(기동 1회)
let _powerBackfill = null;
const _invVersion = new Map();   // id → 장애 계획 서명(바뀌면 인벤토리를 즉시 다시 만든다 — 전이 이벤트가 생기게)

/** 등록부의 mock 서버 + 프로필(ESXi 호스트·베어메탈 사양 결합). 실등록(`mock-` 아님)은 제외한다. */
export async function demoServers(snapshot) {
  const { loadRegistry } = await import('../../idrac/registry.js');
  primeBareMetalSpecs(snapshot);
  const hostsByKey = new Map((snapshot?.hosts || []).map((h) => [`${h.vcenterId}|${String(h.name).toLowerCase()}`, h]));
  const out = [];
  for (const s of loadRegistry()) {
    if (!s || s.type === 'ome' || !String(s.id).startsWith('mock-') || s.enabled === false) continue;
    const spec = bareMetalSpecOf(s.id);
    const host = spec ? null : hostsByKey.get(`${s.vcenterId}|${String((s.hostNames || [])[0] || s.name).toLowerCase()}`) || null;
    out.push({ server: s, profile: demoServerProfile(s, { host, spec }) });
  }
  return out;
}

/**
 * mock 폴 틱 — idrac/poller.js 의 mock 분기에서 mockIdracPollTick(전력) 뒤에 부른다.
 * @returns {Promise<null|{servers:number, inventoryRefreshed:number, demo:true}>}
 */
export async function mockIdracDemoTick(snapshot, { now = Date.now() } = {}) {
  if (!isMockMode()) return null;
  await repairMockServiceTags();
  await ensureBareMetalSeed(snapshot);
  await ensureUnsupportedDemo(snapshot);
  await ensureScanLogDemo(snapshot, now);
  const list = await demoServers(snapshot);
  if (!list.length) return { servers: 0, inventoryRefreshed: 0, demo: true };
  const [{ pushSensorSample, markSensorPollStart, setSensorPollCycle }, { setThermalDetail, setSensorCollection, sensorCollectionStale }, { setInventory, inventoryStale, getInventory }] = await Promise.all([
    import('../../idrac/sensorStore.js'), import('../../idrac/sensorDetailCache.js'), import('../../idrac/invCache.js'),
  ]);
  markSensorPollStart(now);
  if (!_sensorBackfilled) {
    _sensorBackfilled = true;
    // 24시간 · 5분 간격 — 서버 상세 센서 탭·스파크라인이 기동 직후부터 그려지게(실장비 폴러는 1분마다 쌓는다).
    // v3.26.0: 시연 규모(789대 × 288시점 ≈ 23만 표본)에서 한 번에 돌면 기동 직후 이벤트 루프가 1초 넘게 멈췄다 — 시점 몇 개마다 양보.
    // v3.80(2026-12-04 프로파일 — 기동 4.9초 353ms 멈춤): 12시점마다(1,200대면 약 1만 4천 표본) 양보하던 것을 시간 기준으로(시점마다 확인).
    const yb = createYielder(15);
    for (let t = now - DAY; t < now - 4 * MIN; t += 5 * MIN) {
      for (const { server, profile } of list) {
        const r = demoSensorReadingAt(profile, t);
        pushSensorSample(server.id, { t, cpuUsagePct: r.cpuUsagePct, temps: r.temps, fans: r.fans });
      }
      await yb();
    }
  }
  let refreshed = 0;
  // v3.26.0: 시연 규모(1,200대)에서는 인벤토리가 30분마다 한꺼번에 낡아 한 틱에 전부 다시 만든다 — 양보(이벤트 루프를 길게 잡지 않게).
  //   v3.80: 100대마다(개수 기준)는 인벤토리를 다시 만드는 서버가 몰리면 100대 사이가 길었다(기동 6.6초 185ms 실측) — 시간 기준으로.
  const yi = createYielder(15);
  for (const { server, profile } of list) {
    await yi();
    const r = demoSensorReadingAt(profile, now);
    pushSensorSample(server.id, { t: now, cpuUsagePct: r.cpuUsagePct, temps: r.temps, fans: r.fans });
    setThermalDetail(server.id, demoThermalDetail(r), now);
    if (sensorCollectionStale(server.id, INVENTORY_MAX_AGE_MS)) setSensorCollection(server.id, demoSensorCollection(profile, now), now);
    const sig = JSON.stringify(demoFaultPlan(server.id, now));
    const old = getInventory(server.id);
    if (inventoryStale(server.id, INVENTORY_MAX_AGE_MS) || _invVersion.get(server.id) !== sig || old?.system?.serviceTag !== server.serviceTag) {
      setInventory(server.id, demoInventory(server, profile, now));
      _invVersion.set(server.id, sig);
      refreshed += 1;
    }
  }
  setSensorPollCycle({ durationMs: 1_000, intervalMs: 60_000, at: now });
  if (refreshed) { try { const { onSnapshotRefreshed } = await import('../../partfault/hooks.js'); onSnapshotRefreshed('idrac'); } catch { /* */ } }
  // 장기 이력 백필(기동 1회 · 이미 있으면 건너뜀). 기다리지 않는다 — 폴 틱을 붙잡지 않게.
  // v3.26.0: 추이(법인 전산실 온도 포함)는 **데모 법인 할당이 끝난 뒤에** — 먼저 돌면 그룹 키가 법인 대신 vCenter id 로 적재돼
  //   전산실 온도 표에 'vc-cn-east' 같은 행이 법인 행과 섞였다(시연 규모 첫 기동에서 화면으로 확인). 아직이면 다음 틱에 다시 본다.
  if (!_metricsBackfill && await demoCorpsAssigned(snapshot)) {
    await linkDemoServerDatacenters();
    _metricsBackfill = backfillTrendMetrics(await demoServers(snapshot), { now }).catch((e) => { console.warn(`[mock] iDRAC 추이 백필 실패: ${e?.message || e}`); });
  }
  if (!_powerBackfill) _powerBackfill = backfillPower(list, { now }).catch((e) => { console.warn(`[mock] iDRAC 전력 백필 실패: ${e?.message || e}`); });
  // v3.80(2026-12-04 프로파일 — 기동 7.2초 241ms 멈춤): 아래 데모 다섯 가지를 예전에는 각자 import().then 으로 띄워 **같은 마이크로태스크 묶음에서**
  //   잇달아 돌았다(IP 스캔 시드 · 틱 · 백업 실행 · 게스트 조사 · 문서 — 각자 수십 ms 동기). 한 줄로 세우고 사이마다 루프 한 바퀴를 넘긴다.
  //   앞 줄이 아직 돌고 있으면 이번 틱은 건너뛴다(각 단계는 '파일이 없을 때 한 번' 이거나 틱마다 같은 일이라 다음 틱에 한다). 기다리지 않는다 — 폴 틱을 붙잡지 않게.
  if (!_sideDemoRun) {
    const steps = [
      // v3.75.0: 게스트 조사 스케줄 데모 작업(guest-scans.json 이 없을 때 한 번 · 게스트 접속 0 — mock/demo/guestscan.js).
      ['게스트 조사 스케줄 데모', async () => { const [m, gs] = await Promise.all([import('./guestscan.js'), import('../../security/guestScanScheduler.js')]); await m.ensureGuestScanDemo(snapshot, { now, seed: gs.seedDemoGuestScans }); }],
      // v3.75.0: 위키 · 게시판 · 이슈 샘플(각 저장소가 비었고 파일이 없을 때 한 번 · 작성자 demo-* · 알림 채널로 보내지 않음 — mock/demo/docs.js).
      ['위키 · 게시판 · 이슈 데모', async () => { const m = await import('./docs.js'); await m.ensureDocsDemo(snapshot, { now }); }],
      // v3.75.0: 엣지 토큰 맞추기 — 개별 토큰(평문 없음) · 자동 적용 기록(파일이 없을 때 한 번), 그 뒤 틱마다 데모 토큰의 마지막 사용 시각(mock/demo/edgetoken.js).
      ['엣지 토큰 데모', async () => { const m = await import('./edgetoken.js'); await m.ensureEdgeTokenDemo({ now }); await m.touchEdgeTokenDemo(now); }],
      // v3.75.0: 백업 실행 · 포탈 백업 VM 지난 기록(두 파일이 없을 때 한 번 · Veeam 접속 0 — mock/demo/backupRun.js).
      ['백업 실행 데모', async () => { const m = await import('./backupRun.js'); await m.ensureBackupRunDemo(snapshot, { now }); }],
      // v3.75.0: IP 스캔 — 데모 엣지 5곳의 대역 · 결과 · 실행 이력 · 로그 · IP 변화(스캔 파일이 없을 때 한 번), 그 뒤 틱마다 주기가 지난 데모 엣지를 보고(장비 접속 0 — mock/demo/ipscan.js).
      ['IP 스캔 데모', async () => { const m = await import('./ipscan.js'); await m.ensureIpScanDemo(snapshot, { now }); await nextLoopTurn(); await m.tickIpScanDemo(snapshot, { now }); }],
    ];
    _sideDemoRun = (async () => {
      for (const [what, step] of steps) {
        await nextLoopTurn();
        try { await step(); } catch (e) { console.warn(`[mock] ${what} 실패: ${e?.message || e}`); }
      }
    })().finally(() => { _sideDemoRun = null; });
  }
  return { servers: list.length, inventoryRefreshed: refreshed, demo: true };
}

let _sideDemoRun = null;   // v3.80: 데모 다섯 가지 한 줄(위 mockIdracDemoTick)
const yieldNow = () => yieldTurn();

let _dcLinked = false;
/**
 * v3.26.0: 데모 iDRAC 서버(`mock-` 만)에 법인(DataCenter)을 채운다 — vCenter 로 등록된 데모 서버(ESXi · vCenter 법인 베어메탈)는 법인이 비어 있어
 * 전산실 온도(roomTemp — 그룹 키 = 법인 → vCenter)가 'vc-cn-east' 같은 vCenter id 행을 'Ulsan 법인' 같은 법인 행과 섞어 보였다(시연 규모 화면 확인).
 * 실장비는 스캔 등록이 법인을 직접 갖는다. 그 vCenter 의 법인 할당(datacenters.json)을 그대로 쓰고, 이미 법인이 있거나 사람이 등록한 서버는 건드리지 않는다.
 * 저장은 한 번에 묶는다(id·법인만 넘기면 importServers 가 나머지를 저장값에서 이어받는다 — 비밀번호 포함).
 */
export async function linkDemoServerDatacenters() {
  if (_dcLinked) return { skipped: 'done' };
  _dcLinked = true;
  const [{ loadRegistry, importServers }, { datacenterOfVcenter }] = await Promise.all([import('../../idrac/registry.js'), import('../../datacenter/store.js')]);
  const fix = [];
  for (const s of loadRegistry()) {
    if (!String(s?.id || '').startsWith('mock-')) continue;
    // v3.31.0: v3.26.0 이 귀속 없이 시드한 'vCenter 없는 법인' 베어메탈 → 인근 vCenter(사양의 vcenterId). DataCenter 는 그대로.
    if (!String(s.vcenterId || '').trim() && String(s.datacenterId || '').trim()) {
      const want = bareMetalSpecOf(s.id)?.vcenterId || '';
      if (want) fix.push({ id: s.id, vcenterId: want });
      continue;
    }
    if (String(s.datacenterId || '').trim() || !String(s.vcenterId || '').trim()) continue;
    const dc = datacenterOfVcenter(s.vcenterId);
    if (dc) fix.push({ id: s.id, datacenterId: dc });
  }
  if (!fix.length) return { linked: 0 };
  const r = importServers(fix, 'merge');
  if (r?.ok) console.log(`[mock] 데모 iDRAC 서버 법인 연결: ${r.updated}대`);   // 법인(DataCenter) 채움 + vCenter 없는 법인 베어메탈의 인근 vCenter 귀속
  return { linked: r?.ok ? r.updated : 0 };
}

/** 스냅샷의 vCenter 가 전부 데모 법인에 할당됐는가(pdu.js assignDemoCorps 가 한다). 못 읽으면 거짓 — 다음 틱에 다시. */
async function demoCorpsAssigned(snapshot) {
  const vcs = (snapshot?.vcenters || []).map((v) => v.id).filter(Boolean);
  if (!vcs.length) return false;
  try {
    const { datacenterOfVcenter } = await import('../../datacenter/store.js');
    return vcs.every((vc) => datacenterOfVcenter(vc));
  } catch { return false; }
}

/** 백필 시각 목록 — 최근 24시간은 5분, 그 앞 13일은 1시간(시간당 롤업이 채워지게). 오름차순. */
export function backfillTimes(now = Date.now(), { recentStepMs = 5 * MIN, days = 14 } = {}) {
  const out = [];
  const start = Math.floor((now - days * DAY) / HOUR) * HOUR + 30 * MIN;
  for (let t = start; t < now - DAY; t += HOUR) out.push(t);
  for (let t = Math.ceil((now - DAY) / recentStepMs) * recentStepMs; t < now - 5 * MIN; t += recentStepMs) out.push(t);
  return out;
}

/**
 * metrics DB 백필 — 통합 추이(idracusage_cpu*·idractemp_*·idractrend_*)·서버 온도(idractemp_max)·법인 전산실 온도(roomtemp_*).
 * 행 계산은 **실제 샘플러가 쓰는 순수 함수**(buildServerTempRows·buildServerTrendRows·roomTempReport)를 그대로 부른다 —
 * 과거 시각의 표본을 원격 서버 모양(`remote:true, sensors`)으로 넣으면 같은 판정을 탄다.
 */
export async function backfillTrendMetrics(list, { now = Date.now() } = {}) {
  if (!isMockMode() || !list.length) return { skipped: 'empty' };
  const { getMetricsDb } = await import('../../metrics/db.js');
  const db = await getMetricsDb();
  if (!db || typeof db.insertMany !== 'function') return { skipped: 'no-db' };
  const probe = list[0].server.id;
  try {
    const have = db.historyRollup ? db.historyRollup('idractemp_max', probe, now - 13 * DAY, HOUR, 5) : [];
    if (have && have.length >= 3) return { skipped: 'exists' };
  } catch { /* 확인 실패 — 백필 진행 */ }
  const [{ buildServerTempRows }, { buildServerTrendRows, CPU_FALLBACK_METRICS }, { roomTempReport }, { roomTempMetric }, { analysisServersWithRemote }] = await Promise.all([
    import('../../idrac/serverTempSeries.js'), import('../../idrac/serverTrendSeries.js'), import('../../idrac/roomTemp.js'),
    import('../../idrac/roomTempSeries.js'), import('../../insights/analysisServers.js'),
  ]);
  const prof = new Map(list.map((x) => [String(x.server.id), x.profile]));
  const base = analysisServersWithRemote().filter((s) => prof.has(String(s.id)));
  let steps = 0; let rowsN = 0;
  // v3.26.0: 서버가 많으면(시연 규모 789대) 최근 24시간을 15분 간격으로 — 5분이면 14일 250만 행(약 630MB)이었다.
  for (const t of backfillTimes(now, { recentStepMs: list.length > 300 ? 15 * MIN : 5 * MIN })) {
    const fake = base.map((s) => {
      const r = demoSensorReadingAt(prof.get(String(s.id)), t);
      const temps = Object.fromEntries(r.temps.map((x) => [x.name, x.celsius]));
      return { ...s, remote: true, sensors: { t, cpu: r.cpuUsagePct, temps, fans: {} } };
    });
    const latestOf = (s) => s.sensors;
    const rows = buildServerTempRows(fake, { now: t, latestOf, localCycle: null }).rows;
    pushAll(rows, buildServerTrendRows(fake, { now: t, latestOf, localCycle: null, cpuIndex: null, detailOf: () => null }));
    // Enterprise 라이선스 서버는 텔레메트리가 없다 — 실장비에서는 Sensors 컬렉션의 CPU Usage 센서(idracusage_cpu_rs)로 온다.
    for (const s of fake) {
      const p = prof.get(String(s.id));
      if (p.license !== 'datacenter') rows.push({ metric: CPU_FALLBACK_METRICS.sensor, k: String(s.id), v: Math.round(demoLoadAt(p, t)) });
    }
    const rep = roomTempReport(fake, { now: t, localCycle: null });
    const push = (k, kind, agg) => {
      if (!agg || agg.avg == null) return;
      rows.push({ metric: roomTempMetric(kind, 'avg'), k, v: agg.avg });
      if (agg.max != null) rows.push({ metric: roomTempMetric(kind, 'max'), k, v: agg.max });
    };
    for (const g of rep.groups || []) { push(g.id, 'inlet', g.inlet); push(g.id, 'exhaust', g.exhaust); push(g.id, 'cpu', g.cpu); }
    push('', 'inlet', rep.totals?.inlet); push('', 'exhaust', rep.totals?.exhaust); push('', 'cpu', rep.totals?.cpu);
    // v3.80 2차: 쓰기 차례(metrics db.writeTurn — 워커가 WAL 을 다시 시작하는 동안 기다린다) · 해제는 같은 동기 구간에서.
    // v3.82 WAL 반증 S2(재현 — strace · 계측): 시연 규모 한 시점(수만 행)을 한 트랜잭션으로 넣으면 색인 잎 쪽을 흩어 건드려 WAL 이 4MiB → 58~70MiB 로 자랐고,
    //   최후 방어선(HARD_PAGES 16,384쪽 ≈ 64MiB)을 넘는 순간 **주 스레드가** COMMIT 안에서 체크포인트했다(400~1,025ms 멈춤). 샘플러와 같은 조각 판
    //   (insertManyAsync — 조각마다 쓰기 차례 · 되밀기 · COMMIT 뒤 양보)으로 넣는다 · 결과(dead-band · 시간 롤업 · 최신값)는 동기 판과 같다.
    if (rows.length) {
      if (typeof db.insertManyAsync === 'function') await db.insertManyAsync(rows, t);
      else { const done = typeof db.writeTurn === 'function' ? await db.writeTurn() : null; try { db.insertMany(rows, t); } finally { if (done) done(); } }
      rowsN += rows.length;
    }
    steps += 1;
    // v3.26.0: 시점마다 수천 행 — 서버가 많으면 매 시점 양보(예전 4시점마다는 시연 규모에서 한 번에 1만 행 넘게 붙잡았다).
    if (list.length > 300 || steps % 4 === 0) await yieldNow();
  }
  console.log(`[mock] iDRAC 추이 데모 백필: ${base.length}대 · ${steps}시점 · ${rowsN}행(14일)`);
  return { steps, rows: rowsN, servers: base.length };
}

/**
 * 전력 DB 백필 — 14일(최근 24시간 10분 · 그 앞 1시간). **서버마다** 이력이 없을 때만(나중에 시드된 베어메탈도 채우게). 1회.
 */
export async function backfillPower(list, { now = Date.now() } = {}) {
  if (!isMockMode() || !list.length) return { skipped: 'empty' };
  const { getDb } = await import('../../idrac/db.js');
  const db = await getDb();
  // v3.80(2026-12-04 프로파일 — 기동 7.1초 590ms 멈춤): 서버마다 시간 롤업 조회(789~1,200대)를 한 덩어리로 돌았다 — 서버 사이 시간 기준 양보.
  const need = [];
  const yn = createYielder(15);
  for (const x of list) {
    await yn();
    try { const st = db.hourlyStats ? db.hourlyStats(x.server.id, now - 14 * DAY, now - 2 * DAY) : []; if (!(st && st.length >= 3)) need.push(x); } catch { need.push(x); }
  }
  if (!need.length) return { skipped: 'exists' };
  // v3.26.0: 시점 묶음마다 적재하고 양보한다 — 시연 규모(789대 × 456시점 ≈ 36만 표본)를 한 트랜잭션으로 넣으면 기동 직후 수 초 멈췄다.
  let total = 0; let batch = [];
  // v3.80 2차: 쓰기 차례를 기다리는 비동기판(idrac/db.js insertManyAsync) 먼저.
  const flush = async () => { if (batch.length) { const b = batch; batch = []; if (db.insertManyAsync) await db.insertManyAsync(b); else db.insertMany(b); total += b.length; } };
  try {
    for (const t of backfillTimes(now, { recentStepMs: 10 * MIN })) {
      for (const { server, profile } of need) batch.push({ serverId: server.id, watts: Math.round(demoWatts(profile, demoLoadAt(profile, t))), ts: t });
      if (batch.length >= 5_000) { await flush(); await yieldNow(); }
    }
    await flush();
  } catch (e) { return { error: String(e?.message || e) }; }
  console.log(`[mock] iDRAC 전력 데모 백필: ${need.length}대 · ${total}표본(14일)`);
  return { samples: total, servers: need.length };
}

/**
 * 지금 전력 — seed.js mockIdracPollTick 이 부른다(백필과 같은 곡선이라 '지금' 에서 값이 튀지 않게).
 * @returns {Promise<Map<string, number>>} 서버 id → W (mock 항목만)
 */
export async function demoPowerNow(snapshot, now = Date.now()) {
  const out = new Map();
  if (!isMockMode()) return out;
  for (const { server, profile } of await demoServers(snapshot)) {
    const w = demoWatts(profile, demoLoadAt(profile, now)) * (1 + (demoRand(`${server.id}|pw|${Math.floor(now / MIN)}`) - 0.5) * 0.04);
    out.set(String(server.id), Math.round(w));
  }
  return out;
}

/** 부하 → 소비 전력(W) — 모델·GPU 수 기준(seed.js baseWatts 와 같은 대역). */
export function demoWatts(p, load) {
  const base = /R760|R750xa/.test(p.model) ? 420 : /R750/.test(p.model) ? 360 : 300;
  return base + load * 2.6 + p.gpus.length * (60 + load * 1.8);
}

export function _resetBareMetalSeedForTest() { _specCache = new Map(); _seedDone = false; _tagRepaired = false; }
export function _resetIdracDemoForTest() { _dcLinked = false; _unsupDone = false; _scanLogDone = false; _sensorBackfilled = false; _metricsBackfill = null; _powerBackfill = null; _invVersion.clear(); }

let _unsupDone = false;
/**
 * 서버 분석 › 미지원 서버(v2.709) — 데모 스캔이 '발견한' 비-Dell Redfish 장비(HPE iLO·Lenovo XCC·Supermicro).
 * 저장소(central/unsupportedServers.js)가 **비어 있을 때만** 1회 — 실제 스캔 결과가 있으면 건드리지 않는다.
 * 그 중 HPE 일부는 '계정 없음(로그인 시도 안 함)' 으로 두어 iLO 계정 안내 경로가 보이게 한다. 장비 접속 0.
 */
export async function ensureUnsupportedDemo(snapshot) {
  if (!isMockMode() || _unsupDone) return { skipped: 'done-or-not-mock' };
  const vcs = (snapshot?.vcenters || []).map((v) => v.id).filter(Boolean).slice(0, 4);
  if (!vcs.length) return { skipped: 'no-snapshot' };
  // 법인(DataCenter) 귀속은 데모 법인 할당(pdu.js assignDemoCorps)이 끝난 뒤에 — 그 전이면 다음 틱에 다시 본다
  //   (vCenter id 를 법인 칸에 지어 넣지 않는다).
  const { datacenterOfVcenter } = await import('../../datacenter/store.js');
  if (!vcs.every((vc) => datacenterOfVcenter(vc))) return { skipped: 'no-corp-yet' };
  _unsupDone = true;
  const { listUnsupportedServers, saveUnsupportedServers } = await import('../../central/unsupportedServers.js');
  if (listUnsupportedServers().total > 0) return { skipped: 'exists' };
  const KINDS = [
    { vendor: 'hpe', vendorLabel: 'HPE', manufacturer: 'HPE', product: 'Integrated Lights-Out 5', model: 'ProLiant DL380 Gen10 Plus', evidence: 'Oem.Hpe (서비스 루트)' },
    { vendor: 'hpe', vendorLabel: 'HPE', manufacturer: 'HPE', product: 'Integrated Lights-Out 6', model: 'ProLiant DL360 Gen11', evidence: 'Oem.Hpe (서비스 루트)' },
    { vendor: 'lenovo', vendorLabel: 'Lenovo', manufacturer: 'Lenovo', product: 'XClarity Controller', model: 'ThinkSystem SR650 V2', evidence: 'Oem.Lenovo (서비스 루트)' },
    { vendor: 'supermicro', vendorLabel: 'Supermicro', manufacturer: 'Supermicro', product: 'BMC', model: 'SYS-2029U', evidence: 'Vendor: Supermicro' },
  ];
  let n = 0;
  vcs.forEach((vc, vi) => {
    const city = String(vc).replace(/^vc-/, '');
    const list = Array.from({ length: 2 + (demoHash(vc) % 3) }, (_, i) => {
      const k = KINDS[(vi + i) % KINDS.length];
      const id = `unsup|${vc}|${i}`;
      return { ...k, ip: demoIp(id, 10), hostName: `${k.vendor}-${city}-${String(i + 1).padStart(2, '0')}`,
        // 첫 HPE 는 iLO 계정이 없어 로그인하지 않은 것으로(noCreds) — 인증 실패와 다른 안내가 보이게.
        ...(k.vendor === 'hpe' && i === 0 ? { noCreds: true } : {}) };
    });
    saveUnsupportedServers({ agent: '', datacenterId: datacenterOfVcenter(vc), service: `scan-${city}`, trigger: 'demo' }, list);
    n += list.length;
  });
  console.log(`[mock] 미지원 서버(비-Dell) 데모 ${n}대`);
  return { added: n };
}

/* ───────────────────────── v2.710 iDRAC 스캔 로그 데모 ───────────────────────── */
let _scanLogDone = false;
/**
 * 설정 › 스캔 로그(`idrac-scan-log.json`)가 비어 '표시할 로그가 없습니다' 였다 — 법인마다 지난 14일의 주기 스캔(하루 1회) 결과를
 * 한 번 넣는다. 엣지 위임 법인은 위임(dispatch) + 회신(result) 짝을 같은 reqId 로, 일부 회차에는 무응답·인증 실패·HPE 계정 없음을 섞는다.
 * mock 모드 · 로그가 비어 있을 때 · 법인 할당(assignDemoCorps)이 끝난 뒤에만(법인 칸에 vCenter id 를 지어 넣지 않는다).
 */
export async function ensureScanLogDemo(snapshot, now = Date.now()) {
  if (!isMockMode() || _scanLogDone) return { skipped: 'done-or-not-mock' };
  const vcs = (snapshot?.vcenters || []).map((v) => v.id).filter(Boolean);
  if (!vcs.length) return { skipped: 'no-snapshot' };
  const { datacenterOfVcenter } = await import('../../datacenter/store.js');
  if (!vcs.every((vc) => datacenterOfVcenter(vc))) return { skipped: 'no-corp-yet' };
  _scanLogDone = true;
  const { demoEdgeOfVcenter } = await import('./edge.js');
  const { seedIdracScanLogIfEmpty } = await import('../../idrac/scanLog.js');
  const seen = new Set();
  const recs = [];
  for (const vc of vcs) {
    const dc = datacenterOfVcenter(vc);
    if (!dc || seen.has(dc)) continue;
    seen.add(dc);
    const edge = demoEdgeOfVcenter(vc);
    const service = `scan-${String(vc).replace(/^vc-/, '')}`;
    const size = 64 + (demoHash(`sl|${dc}`) % 4) * 64;
    for (let d = 14; d >= 1; d--) {
      const at = Math.floor((now - d * DAY) / HOUR) * HOUR + (demoHash(`slh|${dc}`) % 6) * HOUR + 7 * MIN;
      const r = demoRand(`sl|${dc}|${d}`);
      const found = 6 + (demoHash(`slf|${dc}`) % 20);
      const unreachable = r < 0.15 ? 3 + Math.floor(r * 40) : Math.floor(r * 3);
      const authFailed = r > 0.9 ? 2 : 0;
      const noCreds = /seoul|shanghai/i.test(dc) ? 1 : 0;
      const base = { trigger: d === 1 ? 'manual' : 'periodic', datacenterId: dc, service, scanned: size, found, registered: d === 14 ? found : (r > 0.8 ? 1 : 0), unreachable, authFailed, authSkipped: 0, noCreds };
      if (edge) {
        const reqId = `demo-${demoHash(`slr|${dc}|${d}`).toString(16)}`;
        recs.push({ ...base, at, phase: 'dispatch', kind: 'delegated', agent: edge.name, dispatch: 'poll', reqId, scanned: null, found: null, registered: null, unreachable: null, authFailed: null, authSkipped: null, noCreds: null });
        recs.push({ ...base, at: at + 90_000 + (demoHash(reqId) % 60) * 1000, phase: 'result', kind: 'delegated', agent: edge.name, dispatch: 'poll', reqId, durationMs: 40_000 + (demoHash(reqId) % 50) * 1000,
          ...(edge.degraded && r < 0.2 ? { error: '엣지 회신 시한 초과(데모)' } : {}) });
      } else {
        recs.push({ ...base, at, phase: 'result', kind: 'central', durationMs: 20_000 + (demoHash(`sld|${dc}|${d}`) % 40) * 1000 });
      }
    }
  }
  const n = seedIdracScanLogIfEmpty(recs);
  if (n) console.log(`[mock] iDRAC 스캔 로그 데모 ${n}건(법인 ${seen.size}곳 · 14일)`);
  return { added: n };
}


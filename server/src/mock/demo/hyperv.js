/**
 * mock/demo/hyperv.js — Hyper-V 데모 데이터(v3.133, DATA_SOURCE=mock 전용 — 규칙은 flags.js 머리말).
 *
 *  · 등록부가 **비어 있을 때만** `mock-hv-` 등록 3개를 시드한다(클러스터 2 · 독립 호스트 1 — 앞 세 mock vCenter 의 법인에 하나씩).
 *  · 폴러가 mock 이면 SSH 대신 `demoHypervSnapshot()` 으로 합성 스냅샷을 만든다(장비 접속 0). 값은 id 해시로 정해지고 시간에 따라 조금 흔들린다.
 *  · 일부러 넣은 상태: 둘째 등록은 노드 하나를 못 읽은 **부분**(VM 수가 실제보다 적다는 표시를 화면이 보이게).
 *  · VM 이름은 서비스 접두(erp- · mes- · web- …)를 가진다 — 서비스 인벤토리의 이름 규칙으로 묶어 볼 수 있게.
 */
import { isMockMode, demoHash, demoRand, demoIp } from './flags.js';
import { mockServiceTag } from '../serviceTag.js';

export const isDemoId = (id) => String(id || '').startsWith('mock-');

const SVC = ['erp', 'mes', 'web', 'grp', 'file', 'bi'];
const r1 = (v) => Math.round(v * 10) / 10;
const guid = (seed) => { const h = (n) => demoHash(`${seed}|${n}`).toString(16).padStart(8, '0'); return `${h(1)}-${h(2).slice(0, 4)}-${h(3).slice(0, 4)}-${h(4).slice(0, 4)}-${h(5)}${h(6).slice(0, 4)}`; };

let _seeded = false;
let _seeding = null;
/** 등록부가 비어 있고 메인 mock 스냅샷이 준비됐을 때 한 번 시드한다. */
export function ensureHypervDemo() {
  if (!isMockMode()) return Promise.resolve({ seeded: false, reason: 'not-mock' });
  if (_seeded) return Promise.resolve({ seeded: false, reason: 'done' });
  if (_seeding) return _seeding;
  _seeding = seedInner().finally(() => { _seeding = null; });
  return _seeding;
}
async function seedInner() {
  const reg = await import('../../hyperv/registry.js');
  if (reg.listDevices().length) { _seeded = true; return { seeded: false, reason: 'registry-not-empty' }; }
  const { store } = await import('../../store.js');
  const vcs = (store.get()?.vcenters || []).filter((v) => v && v.id);
  if (!vcs.length) return { seeded: false, reason: 'snapshot-not-ready' };   // 다음 호출에 다시
  const devices = demoHypervDevices(vcs);
  const r = reg.seedDemoDevices(devices);
  _seeded = true;
  if (r.ok) console.log(`[mock] Hyper-V 데모 시드: 등록 ${devices.length}개`);
  return { seeded: r.ok, devices: devices.length };
}

/** 데모 등록(순수) — 앞 세 vCenter 의 법인에 클러스터 · 클러스터(부분) · 독립 호스트. */
export function demoHypervDevices(vcs) {
  const shape = [{ kind: 'cluster', n: 4 }, { kind: 'cluster', n: 3 }, { kind: 'standalone', n: 1 }];
  return (vcs || []).slice(0, shape.length).map((vc, i) => {
    const code = String(vc.id).replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() || `C${i + 1}`;
    const s = shape[i];
    return {
      id: `mock-hv-${String(vc.id).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name: s.kind === 'cluster' ? `HVC-${code}` : `HV-${code}`,
      vcenterId: String(vc.id), kind: s.kind, username: 'CORP\\svc-portal-hv', password: '', sshPort: 22, agent: '', enabled: true,
      hosts: Array.from({ length: s.n }, (_, k) => demoIp(`hv|${vc.id}|${k}`, 10)), note: '데모(mock) 등록',
    };
  });
}

/** 합성 스냅샷(순수) — hyperv/shape.js normSnapshot 이 받는 모양. 둘째 꼴(호스트 3대)은 마지막 노드를 못 읽은 부분 스냅샷이다. */
export function demoHypervSnapshot(reg, now = Date.now()) {
  const addrs = Array.isArray(reg?.hosts) ? reg.hosts : [];
  const code = String(reg?.name || 'HV').replace(/^HVC?-/, '');
  const wobble = (seed) => Math.sin(now / 3_600_000 + (demoHash(seed) % 628) / 100) * 6;
  const partialAt = addrs.length === 3 ? 2 : -1;
  const hosts = []; const vms = [];
  addrs.forEach((address, k) => {
    const name = `HV-${code}-N${k + 1}`;
    if (k === partialAt) { hosts.push({ address, name: '', ok: false, error: 'SSH 접속 시한 초과(데모) — 이 노드의 VM 은 목록에 없습니다' }); return; }
    const lp = 48 + (demoHash(name) % 3) * 16; const memTotalMB = (384 + (demoHash(`${name}|m`) % 3) * 128) * 1024;
    const count = 9 + (demoHash(`${name}|n`) % 8);
    let assigned = 0;
    for (let i = 0; i < count; i++) {
      const svc = SVC[demoHash(`${name}|s|${i}`) % SVC.length];
      const on = demoHash(`${name}|p|${i}`) % 9 !== 0;
      const mem = [4, 8, 16, 32][demoHash(`${name}|g|${i}`) % 4] * 1024;
      const dyn = demoHash(`${name}|d|${i}`) % 3 === 0;
      if (on) assigned += mem;
      vms.push({
        id: guid(`${reg.id}|${name}|${i}`), name: `${svc}-${code.toLowerCase()}-${String(k * 20 + i + 1).padStart(2, '0')}`, host: name,
        state: on ? 'Running' : 'Off', cpuCount: [2, 4, 8][demoHash(`${name}|c|${i}`) % 3],
        cpuPct: on ? Math.max(1, Math.round(8 + demoRand(`${name}|u|${i}`) * 55 + wobble(`${name}|${i}`))) : null,
        memAssignedMB: on ? mem : 0, memStartupMB: mem, memDemandMB: on ? Math.round(mem * (0.35 + demoRand(`${name}|md|${i}`) * 0.5)) : null,
        dynamicMemory: dyn, generation: 2, uptimeSec: on ? 86_400 * (3 + (demoHash(`${name}|up|${i}`) % 60)) : 0,
        ips: on ? [demoIp(`${reg.id}|vm|${name}|${i}`, 10)] : [], switches: ['vSwitch-Prod'],
        disks: 1 + (demoHash(`${name}|dk|${i}`) % 2), diskGB: 80 + (demoHash(`${name}|dg|${i}`) % 8) * 40, diskUsedGB: 30 + (demoHash(`${name}|du|${i}`) % 6) * 15,
        checkpoints: demoHash(`${name}|ck|${i}`) % 7 === 0 ? 1 : 0, replication: 'Disabled', version: '10.0', clustered: reg.kind === 'cluster',
      });
    }
    hosts.push({
      address, name, ok: true, serial: mockServiceTag(`hyperv|${reg.id}|${name}`), model: 'PowerEdge R760', vendor: 'Dell Inc.',
      os: 'Microsoft Windows Server 2022 Datacenter', osVersion: '10.0.20348', lp, cores: lp / 2, memTotalMB,   // cores = 물리 코어(하이퍼스레딩 켠 꼴 — 논리 프로세서의 절반)
     
      memFreeMB: Math.max(8192, memTotalMB - assigned - 16_384), cpuPct: r1(Math.max(2, 22 + demoRand(`${name}|hc`) * 30 + wobble(name))),
      uptimeSec: 86_400 * (20 + (demoHash(`${name}|hu`) % 90)), vmCount: count, notes: [],
    });
  });
  const okNames = hosts.filter((h) => h.ok).map((h) => h.name);
  return {
    id: reg.id, name: reg.name, vcenterId: reg.vcenterId, kind: reg.kind, ok: okNames.length > 0, collectedAt: now, durationMs: 0,
    cluster: reg.kind === 'cluster' ? `${reg.name}` : '', clusterNodes: reg.kind === 'cluster' ? addrs.map((_, k) => ({ name: `HV-${code}-N${k + 1}`, state: k === partialAt ? 'Down' : 'Up' })) : [],
    unlistedNodes: [], hosts, vms, demo: true,
  };
}

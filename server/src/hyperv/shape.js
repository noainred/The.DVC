/**
 * hyperv/shape.js — Hyper-V 스냅샷의 **모양 하나**(순수, v3.133).
 *
 * 같은 정규화를 두 곳이 쓴다: ① 수집기가 PowerShell 출력(JSON)을 스냅샷으로 만들 때 ② 중앙이 엣지 push 를 받을 때.
 *   한 벌로 두는 이유 — '엣지가 보낸 것은 정제한다'(CLAUDE.md): 아는 필드만 · 객체만 · 상한 · 문자열 수치는 수로.
 *   수집기와 중앙 정제가 따로 있으면 새 필드를 한쪽에만 넣어 중앙 화면에서 조용히 사라진다(같은 사고가 여러 번 났다).
 *
 * '못 읽은 값은 0 이 아니다': 수치는 전부 numOrNull — 값이 없으면 null 이고 합계에 넣지 않는다.
 *   부분만 읽은 등록(호스트 일부 실패)은 `partial` 로 표시하고 화면·합계가 따로 센다.
 */

import { numOrNull } from '../util/numOrNull.js';
import { capStr } from '../util/capStr.js';

export const HV_HOSTS_MAX = 64;
export const HV_VMS_MAX = 4000;
export const HV_NODES_MAX = 64;
const IPS_MAX = 8;
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const r1 = (n) => Math.round(n * 10) / 10;
const nonNeg = (v) => { const n = numOrNull(v); return n != null && n >= 0 ? n : null; };
const pct = (v) => { const n = numOrNull(v); return n != null && n >= 0 ? Math.min(100, r1(n)) : null; };
const strList = (v, max, len) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && x.trim()).slice(0, max).map((x) => capStr(x.trim(), len));
const objList = (v, max, map) => { const out = []; for (const x of Array.isArray(v) ? v : []) { if (!isObj(x)) continue; if (out.length >= max) break; out.push(map(x)); } return out; };

/** Hyper-V VM 상태 글자 → 전원(true 켜짐 · false 꺼짐 · null 모름). Paused·Saved 는 꺼짐(자원을 쓰지 않는다 — vCenter SUSPENDED 와 같은 취급). */
export function poweredOf(state) {
  const s = String(state ?? '').toLowerCase();
  if (s === 'running') return true;
  if (s === 'off' || s === 'saved' || s === 'paused') return false;
  return null;
}

export function normHost(x) {
  const o = isObj(x) ? x : {};
  return {
    address: capStr(o.address, 253), name: capStr(o.name, 128),
    ok: o.ok === true,
    ...(o.ok === true ? {} : { error: capStr(o.error, 300) || '수집 실패', ...(o.authFailed === true ? { authFailed: true } : {}), ...(o.authSkipped === true ? { authSkipped: true } : {}), ...(o.hostKey === true ? { hostKey: true } : {}),
      // last = 이번에 못 읽은 호스트의 직전 식별값(이름 · 시리얼 · 모델) — 가상화 호스트 분류가 한 주기 실패로 흔들리지 않게(poller.js). 사용률은 싣지 않는다.
      ...(isObj(o.last) && capStr(o.last.name, 128) ? { last: { name: capStr(o.last.name, 128), serial: capStr(o.last.serial, 64), model: capStr(o.last.model, 128), vendor: capStr(o.last.vendor, 64), cores: nonNeg(o.last.cores), memTotalMB: nonNeg(o.last.memTotalMB) } } : {}) }),
    serial: capStr(o.serial, 64), model: capStr(o.model, 128), vendor: capStr(o.vendor, 64),
    os: capStr(o.os, 128), osVersion: capStr(o.osVersion, 32),
    lp: nonNeg(o.lp), cores: nonNeg(o.cores), memTotalMB: nonNeg(o.memTotalMB), memFreeMB: nonNeg(o.memFreeMB),
    cpuPct: pct(o.cpuPct), uptimeSec: nonNeg(o.uptimeSec), vmCount: o.ok === true ? nonNeg(o.vmCount) : null,
    notes: strList(o.notes, 8, 200),
  };
}

export function normVm(x) {
  const o = isObj(x) ? x : {};
  const state = capStr(o.state, 32);
  const powered = poweredOf(state);
  return {
    id: capStr(o.id, 64).toLowerCase(), name: capStr(o.name, 256), host: capStr(o.host, 128), state, powered,
    cpuCount: nonNeg(o.cpuCount),
    // 사용률은 켜진 VM 만 — 꺼진 VM 의 0 은 측정값이 아니다
    cpuPct: powered === true ? pct(o.cpuPct) : null,
    memAssignedMB: nonNeg(o.memAssignedMB), memStartupMB: nonNeg(o.memStartupMB), memDemandMB: nonNeg(o.memDemandMB),
    dynamicMemory: o.dynamicMemory === true ? true : o.dynamicMemory === false ? false : null,
    generation: nonNeg(o.generation), uptimeSec: nonNeg(o.uptimeSec),
    ips: strList(o.ips, IPS_MAX, 64), switches: strList(o.switches, IPS_MAX, 128),
    disks: nonNeg(o.disks), diskGB: nonNeg(o.diskGB), diskUsedGB: nonNeg(o.diskUsedGB),
    checkpoints: nonNeg(o.checkpoints), replication: capStr(o.replication, 32), version: capStr(o.version, 16),
    clustered: o.clustered === true ? true : o.clustered === false ? false : null,
  };
}

/**
 * 스냅샷 정규화 — 수집기 결과·엣지 push·디스크에서 읽은 보관분 모두 이 함수를 지난다.
 * VM 은 id(VMId)가 있는 것만, 같은 id 는 첫 것만(실시간 이동 중 두 노드에 잠깐 함께 보인다).
 */
export function normSnapshot(x) {
  const o = isObj(x) ? x : {};
  const hosts = objList(o.hosts, HV_HOSTS_MAX, normHost);
  const seen = new Set(); const vms = [];
  let vmsOmitted = nonNeg(o.vmsOmitted) || 0;
  for (const v of Array.isArray(o.vms) ? o.vms : []) {
    if (!isObj(v)) continue;
    const n = normVm(v);
    if (!n.id || seen.has(n.id)) continue;
    if (vms.length >= HV_VMS_MAX) { vmsOmitted += 1; continue; }
    seen.add(n.id); vms.push(n);
  }
  const hostsOk = hosts.filter((h) => h.ok).length;
  const authStopped = isObj(o.authStopped) ? { since: nonNeg(o.authStopped.since), at: nonNeg(o.authStopped.at), attempts: nonNeg(o.authStopped.attempts), reason: capStr(o.authStopped.reason, 200) } : null;
  return {
    id: capStr(o.id, 64), name: capStr(o.name, 128), vcenterId: capStr(o.vcenterId, 128),
    kind: o.kind === 'cluster' ? 'cluster' : 'standalone', agent: capStr(o.agent, 64),
    // ok = 호스트를 하나라도 읽었다 · partial = 읽은 호스트와 못 읽은 호스트가 섞였다(VM 수가 실제보다 적다)
    ok: o.ok === true && hostsOk > 0,
    partial: hostsOk > 0 && hostsOk < hosts.length,
    ...(o.stale === true ? { stale: true } : {}),
    ...(capStr(o.error, 300) ? { error: capStr(o.error, 300) } : {}),
    ...(authStopped ? { authStopped } : {}),
    collectedAt: nonNeg(o.collectedAt), ...(nonNeg(o.failedAt) != null ? { failedAt: nonNeg(o.failedAt) } : {}), durationMs: nonNeg(o.durationMs),
    cluster: capStr(o.cluster, 128),
    // 필드 이름이 nodes 가 아닌 이유: 중앙 공용 정제(central/edgeRecord.js NUMERIC_PATHS·sanitizeNodeList)가 'nodes' 를 스토리지 노드 요약으로 읽어 배열을 null 로 바꾼다
    clusterNodes: objList(o.clusterNodes, HV_NODES_MAX, (n) => ({ name: capStr(n.name, 128), state: capStr(n.state, 32) })),
    unlistedNodes: strList(o.unlistedNodes, HV_NODES_MAX, 128),
    hosts, vms, ...(vmsOmitted ? { vmsOmitted } : {}),
    ...(o.demo === true ? { demo: true } : {}),
  };
}

/** 실패 스냅샷(값을 지어내지 않는다 — 호스트·VM 은 빈 목록). */
export function emptySnapshot(reg, error = '') {
  return normSnapshot({ id: reg?.id, name: reg?.name, vcenterId: reg?.vcenterId, kind: reg?.kind, ok: false, error, collectedAt: null, failedAt: Date.now(), hosts: [], vms: [] });
}

/**
 * 화면·합계용 요약(순수). 못 읽은 등록(ok=false)의 수량은 **null** 이다(0 이 아니다) — 직전 값이 남아 있으면(stale) 그 값을 '낡은 값' 으로 싣는다.
 * CPU 사용률 = Σ(호스트 사용률 × 논리 프로세서) ÷ Σ논리 프로세서 · 메모리 = (전체 − 여유) ÷ 전체 — 값과 용량을 둘 다 읽은 호스트만 넣는다.
 */
export function summarize(snap) {
  const s = snap || {};
  const hosts = Array.isArray(s.hosts) ? s.hosts : [];
  const vms = Array.isArray(s.vms) ? s.vms : [];
  const okHosts = hosts.filter((h) => h.ok);
  const have = okHosts.length > 0;
  let lp = 0; let cpuUsed = 0; let cpuCap = 0; let memTotal = 0; let memUsed = 0; let memCap = 0;
  for (const h of okHosts) {
    if (h.lp != null) lp += h.lp;
    if (h.lp != null && h.cpuPct != null) { cpuUsed += (h.cpuPct / 100) * h.lp; cpuCap += h.lp; }
    if (h.memTotalMB != null) memTotal += h.memTotalMB;
    if (h.memTotalMB != null && h.memFreeMB != null && h.memTotalMB > 0) { memUsed += Math.max(0, h.memTotalMB - h.memFreeMB); memCap += h.memTotalMB; }
  }
  return {
    hosts: hosts.length, hostsOk: okHosts.length, hostsFailed: hosts.length - okHosts.length,
    vms: have ? vms.length : null, vmsOn: have ? vms.filter((v) => v.powered === true).length : null,
    vcpu: have ? vms.reduce((a, v) => a + (v.cpuCount || 0), 0) : null,
    memAssignedGB: have ? r1(vms.reduce((a, v) => a + (v.memAssignedMB || 0), 0) / 1024) : null,
    lp: have ? lp : null, memTotalGB: have ? r1(memTotal / 1024) : null,
    cpuPct: cpuCap > 0 ? r1((cpuUsed / cpuCap) * 100) : null,
    memPct: memCap > 0 ? r1((memUsed / memCap) * 100) : null,
    memUsedGB: memCap > 0 ? r1(memUsed / 1024) : null,
    partial: !!s.partial, stale: !!s.stale,
  };
}

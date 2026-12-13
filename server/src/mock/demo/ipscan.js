/**
 * mock/demo/ipscan.js — 데모(DATA_SOURCE=mock) IP 스캔(v3.75.0).
 *
 * 그전에는 IP 관리 › 스캔(현황 · 주기 스캔 일정 · 실행 로그 · IP 변화 · 등록된 스캔 대역)이 모두 '기록 없음' 이었다 — 데모에는 스캔하는 엣지가 없고,
 * 이 포탈(__local__) 스캔은 실제 TCP 접속이라 켤 수 없다. 여기서 **데모 엣지 5곳(edge.js DEMO_EDGES)이 스캔해 보고한 것처럼** 채운다.
 *   · 대역 — 그 엣지가 맡는 목 vCenter 마다 켜진 VM 이 가장 많은 /24 하나(최대 2곳) + 엣지 관리망 /24(10.<옥텟>.251.0/24 — 목 VM · vmk 가 쓰지 않는다).
 *   · 생존 IP — 그 대역의 켜진 VM IP(약 3% 는 열린 포트가 없어 응답 없음) + 관리망 장비 10대(스위치 · iDRAC · 프린터 · UPS · PDU · 점프 서버 · 이름 없는 장비).
 *     VM 대역은 스캐너와 다른 서브넷이라 MAC 을 보지 못한다(실제 스캐너와 같다 — 충돌 의심 판정에 들어가지 않는다). 관리망 장비만 이웃 표(ARP) MAC 이 있다.
 *   · 실행 이력 · 보고 · 실행 로그 — 최근 2일, 엣지 주기마다(서울 1시간 … 상하이 12시간). 상하이는 하루 전 한 번 시한 초과(미완료 보고).
 *   · IP 변화 — 기준선 · 새 미등록 IP · 호스트명 변경 · MAC 변경(예전 MAC 으로 되돌아감 포함) · DNS 불일치. 결과와 맞춘다(지금 이름 · MAC = 기록의 '바뀐 뒤').
 *     알림 결과는 '기록만'(off) — 이 다섯 규칙의 기본값이 꺼짐이라 실제와 같은 값이다(보냄으로 꾸미지 않는다). DNS 불일치 · 기준선은 알림 대상이 아니다(none).
 *
 * 규칙(flags.js · DEMO-RULES)
 *   · mock 에서만 · 스캔 파일 다섯(설정 · 결과 · IP 이력 · 보고 · 실행 이력)이 모두 없을 때 한 번(scanStore.seedDemoScan) — 실제 접속 0.
 *   · 그 뒤 데모 틱마다 주기가 지난 데모 엣지를 '보고' 한다 — 중앙 /ip-scan-result 와 같은 함수(병합 · 완료 보고 · 실행 로그)를 부른다.
 *     사람이 바꾼 설정을 따른다 — 꺼졌거나 대역이 없으면 보고하지 않고, 대역 밖 IP 는 넣지 않는다(중앙 라우트의 배정 범위 필터와 같다).
 *   · 데모 엣지 보고가 낸 변화는 기록만 하고 보내지 않는다(changeNotify — mock + mock- 엣지 = demo). '스캔 보고 끊김' 판정에서도 빠진다(alerts.js).
 *   · live 로 바꾸면 아무것도 하지 않는다. 배정은 데모 엣지 이름이라 실제 엣지가 받아 가지 않는다.
 */
import { isMockMode, demoHash } from './flags.js';
import { DEMO_EDGES, demoEdgeOfVcenter } from './edge.js';
import { portService } from '../../ipam/scan.js';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
export const IPSCAN_FIRST_DAYS = 21;   // 첫 스캔(기준선) — 3주 전
export const IPSCAN_RUN_DAYS = 2;      // 실행 이력 · 실행 로그 — 최근 2일
const INTERVAL_H = Object.freeze({ 'edge-seoul': 1, 'edge-singapore': 2, 'edge-frankfurt': 4, 'edge-virginia': 6, 'edge-shanghai': 12 });
const FAIL_SLUG = 'edge-shanghai';     // 하루 전 한 번 시한 초과(미완료 보고 — 완료 이력에는 넣지 않는다)
const VC_PER_EDGE = 2;
const SCANNED_PER_24 = 254;

/*
 * 관리망 장비 — [끝 옥텟, 종류, MAC 접두(제조사 표에 있는 것), 열린 포트, 이름 규칙]. 이름 규칙의 {s} 는 엣지 약칭(서울 → seo).
 * appear: 엣지 순번 → 며칠 전에 처음 응답(없으면 첫 스캔부터) · gone: 며칠 전부터 응답 없음(해제 판정이 '해제' 로 바꾼다).
 */
const DEVICES = Object.freeze([
  { o: 10, kind: 'core-sw', oui: '00:1B:54', ports: [22, 443, 161], dns: '{s}-core-sw01' },
  { o: 11, kind: 'acc-sw', oui: '00:1B:54', ports: [22, 161], dns: '{s}-acc-sw01' },
  { o: 21, kind: 'idrac', oui: 'D0:94:66', ports: [443, 623], dns: '{s}-idrac-bk01' },
  { o: 22, kind: 'idrac', oui: 'EC:F4:BB', ports: [443, 623], dns: '{s}-idrac-bk02' },
  { o: 31, kind: 'printer', oui: '3C:D9:2B', ports: [80, 443, 9100], dns: '{s}-prn-3f', mdns: 'NPI3F{h}.local' },
  { o: 41, kind: 'ups', oui: '00:C0:B7', ports: [80, 161], dns: '{s}-ups-01', appear: { 0: 3, 2: 2 } },
  { o: 42, kind: 'pdu', oui: '00:20:85', ports: [80, 443, 161], dns: '{s}-pdu-a01' },
  { o: 51, kind: 'jump', oui: 'A4:BA:DB', ports: [3389, 445, 5985], dns: '{s}-jump-01', netbios: '{S}-JUMP-01' },
  { o: 61, kind: 'unknown', oui: 'B4:96:91', ports: [80], dns: '', appear: { 0: 0.3, 1: 1.2, 2: 2.6, 3: 4.1, 4: 0.2 } },
  { o: 99, kind: 'printer-old', oui: '00:11:85', ports: [80, 9100], dns: '{s}-prn-2f', gone: 5 },
]);

const short = (e) => String(e.slug || '').replace(/^edge-/, '').slice(0, 3);
const hex2 = (n) => (n & 255).toString(16).toUpperCase().padStart(2, '0');
const macOf = (oui, seed) => { const h = demoHash(seed); return `${oui}:${hex2(h >>> 16)}:${hex2(h >>> 8)}:${hex2(h)}`; };
const isWin = (vm) => /win/i.test(String(vm?.guestOS || vm?.guestFullName || ''));
const ipOf = (vm) => (typeof vm?.ipAddress === 'string' && vm.ipAddress ? vm.ipAddress : (Array.isArray(vm?.ipAddresses) ? vm.ipAddresses.find((x) => typeof x === 'string') : '') || '');
const prefix24 = (ip) => { const m = /^(\d+)\.(\d+)\.(\d+)\.\d+$/.exec(ip || ''); return m ? `${m[1]}.${m[2]}.${m[3]}` : ''; };
const svcOf = (ports) => ports.map((p) => portService(p));

/**
 * 엣지 하나의 계획(순수) — 대역 · VM 생존 항목 · 관리망 장비 · 변화. 맡은 목 vCenter 가 없거나 켜진 VM 이 없으면 null.
 * taken = 앞 엣지가 이미 고른 /24(같은 IP 를 두 엣지가 보고하면 소유 에이전트가 보고마다 뒤바뀐다 — 한 곳만).
 */
function planEdge(e, ei, snapshot, { now, isMockVc, vmByVc, taken, fixed = null }) {
  const vcs = (snapshot?.vcenters || []).filter((v) => v?.id && isMockVc(v) && demoEdgeOfVcenter(v.id)?.id === e.id)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const ranges = []; const vms = [];
  const usedIp = new Set();   // 스냅샷에는 같은 IP 를 가진 VM 이 있다(IP 중복 데모) — 스캔은 한 응답만 본다. 둘 다 넣으면 병합마다 이름이 번갈아 '호스트명 변경' 이 생긴다
  let infraOct = null;
  for (const vc of vcs) {
    if (ranges.length >= VC_PER_EDGE) break;
    const list = vmByVc.get(vc.id) || [];
    const cnt = new Map();
    for (const vm of list) { const p = prefix24(ipOf(vm)); if (p) cnt.set(p, (cnt.get(p) || 0) + 1); }
    // 반증 F6: 틱마다 켜진 VM 수가 흔들려(호스트 끊김) 가장 많은 /24 가 바뀌면 VM 전체가 다른 대역으로 옮겨 간다 — 저장된 대역(fixed)에 든 /24 를 먼저 고른다
    //   (없으면 예전처럼 켜진 VM 이 가장 많은 /24 — 사람이 대역을 바꿨으면 틱이 설정 대역으로 걸러 낸다).
    const fx = (pfx) => (fixed && fixed.has(pfx) ? 1 : 0);
    const best = [...cnt.entries()].filter(([pfx]) => !taken.has(pfx)).sort((a, b) => fx(b[0]) - fx(a[0]) || b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    if (!best) continue;
    taken.add(best[0]);
    ranges.push(`${best[0]}.0/24`);
    if (infraOct == null) infraOct = Number(best[0].split('.')[1]);
    const dom = (vm) => vm?.dns?.stack?.domain || `${String(vc.id).replace(/^vc-/, '')}.corp.example`;
    for (const vm of list) {
      // 반증 F6(재현 — 240틱): 대표 IP(vm.ipAddress)만 본다. 보조 IP 에는 같은 사이트 다른 VM 의 대표 IP 가 일부러 들어 있다(생성기 DEMO_DUP_IDX — IP 중복 시연) —
      //   보조 IP 까지 보면 주인 VM 이 꺼진 틱에 다른 VM 이 그 IP 로 응답해 '호스트명 변경' 이 오갔다. 대표 IP 는 VM 마다 하나라(사이트 · 순번) 주인이 바뀌지 않는다.
      for (const ip of [ipOf(vm)]) {
        if (typeof ip !== 'string' || !ip || usedIp.has(ip) || prefix24(ip) !== best[0]) continue;
        usedIp.add(ip);
        if (demoHash(`ipscan-quiet|${vm.id}|${ip}`) % 33 === 0) continue;   // 열린 포트 없음(방화벽) — 응답 없음
        const win = isWin(vm);
        const h = demoHash(`ipscan-port|${vm.id}`);
        const ports = win ? [3389, 445, 5985] : [22];
        if (h % 4 === 0) ports.push(443);
        if (h % 6 === 1) ports.push(80);
        const host = String(vm?.dns?.stack?.hostName || vm.name || '').toLowerCase().replace(/[^a-z0-9.-]/g, '-').slice(0, 63);
        const names = host ? { dns: `${host}.${dom(vm)}` } : {};
        if (win && host) names.netbios = host.toUpperCase().slice(0, 15);
        vms.push({ ip, vmId: vm.id, ports: [...new Set(ports)].sort((a, b) => a - b), names, ...(win ? { nbGroup: 'CORP' } : {}) });
      }
    }
  }
  if (!ranges.length || infraOct == null) return null;
  let third = 251;
  while (third < 255 && taken.has(`10.${infraOct}.${third}`)) third++;
  if (third >= 255) return null;
  const infra = `10.${infraOct}.${third}`;
  taken.add(infra);
  ranges.push(`${infra}.0/24`);
  const s = short(e); const dom = `${s}.mgmt.corp.example`;
  const fmt = (t, seed) => String(t || '').replace('{s}', s).replace('{S}', s.toUpperCase()).replace('{h}', hex2(demoHash(seed)) + hex2(demoHash(`${seed}2`)));
  const t0 = now - IPSCAN_FIRST_DAYS * DAY - (demoHash(`ipscan-t0|${e.id}`) % 90) * MIN;
  const devices = [];
  const changes = [];
  for (const d of DEVICES) {
    const ip = `${infra}.${d.o}`;
    const appearDays = d.appear && Object.prototype.hasOwnProperty.call(d.appear, ei) ? d.appear[ei] : null;
    const first = appearDays != null ? now - appearDays * DAY - (demoHash(`ap|${e.id}|${d.o}`) % 40) * MIN : t0;
    const goneAt = d.gone ? now - d.gone * DAY - (demoHash(`gn|${e.id}|${d.o}`) % 40) * MIN : null;
    let dnsName = d.dns ? `${fmt(d.dns, ip)}.${dom}` : '';
    let mac = macOf(d.oui, `mac|${e.id}|${d.o}`);
    // 호스트명 변경(서울 · 버지니아 프린터 — 층 이동으로 이름을 바꿨다) · MAC 변경(서울 iDRAC 메인보드 교체 · 프랑크푸르트 코어 스위치 이중화 되돌아감)
    if (d.kind === 'printer' && (ei === 0 || ei === 3)) {
      const from = dnsName; dnsName = `${fmt(d.dns, ip)}-hr.${dom}`;
      changes.push({ type: 'rename', ip, src: 'dns', from, to: dnsName, ts: now - (ei === 0 ? 6 : 8) * DAY - 37 * MIN, notify: 'off' });
    }
    if (d.kind === 'idrac' && d.o === 21 && ei === 0) {
      const from = macOf('D0:94:66', `mac-old|${e.id}|${d.o}`); mac = macOf('EC:F4:BB', `mac-new|${e.id}|${d.o}`);
      changes.push({ type: 'mac-change', ip, from, to: mac, ts: now - 9 * DAY - 112 * MIN, notify: 'off' });
    }
    if (d.kind === 'core-sw' && ei === 2) {
      const other = macOf(d.oui, `mac-stby|${e.id}|${d.o}`);
      changes.push({ type: 'mac-change', ip, from: mac, to: other, ts: now - 4 * DAY - 230 * MIN, notify: 'off' });
      changes.push({ type: 'mac-change', ip, from: other, to: mac, flap: true, ts: now - 4 * DAY - 50 * MIN, notify: 'off' });
    }
    const names = {};
    if (dnsName) names.dns = dnsName;
    if (d.mdns) names.mdns = fmt(d.mdns, `${e.id}|${d.o}`);
    if (d.netbios) names.netbios = fmt(d.netbios, ip).slice(0, 15);
    devices.push({ ip, kind: d.kind, ports: d.ports, names, mac, first, goneAt, ...(d.netbios ? { nbGroup: 'CORP', nbMac: mac } : {}) });
    if (appearDays != null) changes.push({ type: 'new-ip', ip, services: svcOf(d.ports).slice(0, 6), mac, ts: first, notify: 'off' });
  }
  // DNS 불일치(싱가포르 — VM 하나의 역DNS 이름을 정방향으로 물으니 같은 대역의 다른 IP): 결과의 dnsFwd 와 맞춘다.
  let mismatch = null;
  //   반증 F6(재현 — 대상이 틱마다 옮겨 90건): 대상은 **한 번 고르면 유지**(_mmPick — 이 프로세스 동안) · 그 VM 이 꺼진 틱에는 불일치를 싣지 않는다(다른 VM 으로 옮기지 않는다).
  //   '다른 IP' 는 같은 대역의 .254(생성기 VM 대표 IP 는 .1~.253 — 주인 없는 주소)로 고정한다(다른 VM 의 IP 를 쓰면 그 VM 이 꺼질 때 주소가 바뀌었다).
  if (ei === 1) {
    let pickId = _mmPick.get(e.id);
    if (!pickId) {
      const cand = vms.filter((v) => v.names.dns).sort((a, b) => demoHash(`dnsmm|${e.id}|${a.vmId}`) - demoHash(`dnsmm|${e.id}|${b.vmId}`) || String(a.vmId).localeCompare(String(b.vmId)));
      pickId = cand[0]?.vmId || null;
      if (pickId) _mmPick.set(e.id, pickId);
    }
    const pick = pickId ? vms.find((v) => v.vmId === pickId && v.names.dns) : null;
    if (pick) {
      const other = `${prefix24(pick.ip)}.254`;
      mismatch = { ip: pick.ip, addrs: [other] };
      changes.push({ type: 'dns-mismatch', ip: pick.ip, name: pick.names.dns, status: 'other', from: 'match', addrs: [other], ts: now - 2 * DAY - 75 * MIN, notify: 'none' });
    }
  }
  const intervalMs = (INTERVAL_H[e.slug] || 4) * HOUR;
  return { agent: e.id, slug: e.slug, ei, ranges, intervalMs, vms, devices, changes, mismatch, t0, infra };
}

/** 그 시각에 응답하는 장비인가. */
const presentAt = (d, t) => d.first <= t && (d.goneAt == null || t < d.goneAt);

/** 중앙 /ip-scan-result 본문의 alive[] 항목(엣지가 보내는 꼴 — scanStore.cleanAliveHost 가 같은 정제를 한다). */
export function aliveAt(p, t) {
  const out = [];
  // mDNS 는 같은 서브넷만 답한다 — VM 대역(라우팅 너머)에는 묻지 않는다(scan.js 와 같은 판단). 이웃 표(ARP)도 관리망만.
  const offLink = ['dns', 'netbios']; const onLink = ['dns', 'mdns', 'netbios'];
  for (const v of p.vms) {
    const mm = p.mismatch && p.mismatch.ip === v.ip;
    out.push({ ip: v.ip, openPorts: v.ports, services: svcOf(v.ports), names: v.names, tried: offLink, ...(v.nbGroup ? { nbGroup: v.nbGroup } : {}),
      ...(v.names.dns ? { dnsFwd: mm ? { v: 'other', at: t, addrs: p.mismatch.addrs } : { v: 'match', at: t } } : {}) });
  }
  for (const d of p.devices) {
    if (!presentAt(d, t)) continue;
    out.push({ ip: d.ip, openPorts: d.ports, services: svcOf(d.ports), names: d.names, tried: onLink, arpMac: d.mac, arpTried: true,
      ...(d.nbGroup ? { nbGroup: d.nbGroup, mac: d.nbMac } : {}), ...(d.names.dns ? { dnsFwd: { v: 'match', at: t } } : {}) });
  }
  return out;
}

/** 스캔 한 번의 이름 확인 요약(엣지가 보내는 nameStats 꼴). */
export function nameStatsOf(alive, p) {
  const n = alive.length;
  const has = (k) => alive.filter((a) => a.names?.[k]).length;
  const dnsN = has('dns');
  const other = alive.filter((a) => a.dnsFwd?.v === 'other').length;
  const askedFwd = Math.min(dnsN, Math.ceil(dnsN * Math.min(1, (p.intervalMs / HOUR) / 24)));
  const onLink = alive.filter((a) => a.arpTried).length;
  return {
    tried: { dns: n, mdns: onLink, netbios: n }, found: { dns: dnsN, mdns: has('mdns'), netbios: has('netbios') },
    named: alive.filter((a) => a.names && Object.keys(a.names).length).length, alive: n,
    mac: { onLink, found: alive.filter((a) => a.arpMac).length, reason: null },
    dnsFwd: { names: dnsN, reused: dnsN - askedFwd, asked: askedFwd, match: dnsN - other, other, none: 0, unknown: 0 },
  };
}
const scannedOf = (p) => p.ranges.length * SCANNED_PER_24;
const durationOf = (p, seed) => p.ranges.length * (28_000 + (demoHash(seed) % 25_000)) + 8_000;

const _mmPick = new Map();   // 엣지 → DNS 불일치 시연 VM id(반증 F6 — 한 번 고르면 유지)
/**
 * 데모 계획 — 엣지마다. 목 vCenter 가 아직 없으면 []. DNS 불일치 대상만 프로세스 메모리(_mmPick)를 본다(그 밖은 순수).
 * fixed = 저장된 데모 엣지 대역의 /24 접두 Set(틱 — 대역이 흔들리지 않게 먼저 고른다) · 그 밖은 켜진 VM 이 가장 많은 /24.
 */
export function planIpScanDemo(snapshot, { now = Date.now(), isMockVc = () => true, fixed = null } = {}) {
  const vmByVc = new Map();
  for (const vm of snapshot?.vms || []) {
    if (!vm || vm.template || !(vm.powerState === 'POWERED_ON' || vm.powerState === 'poweredOn') || !ipOf(vm)) continue;
    const l = vmByVc.get(vm.vcenterId); if (l) l.push(vm); else vmByVc.set(vm.vcenterId, [vm]);
  }
  const taken = new Set();
  const out = [];
  DEMO_EDGES.forEach((e, ei) => { const p = planEdge(e, ei, snapshot, { now, isMockVc, vmByVc, taken, fixed }); if (p) out.push(p); });
  return out;
}

/**
 * 시드 재료(순수) — scanStore.seedDemoScan · scanLog.seedDemoScanLog · changeLog.seedDemoChanges 에 넘길 값.
 *   병합: 첫 스캔(t0) · 늦게 나타난 장비의 첫 응답 · 사라진 장비의 마지막 응답 · 마지막 완료 — 모두 '지금 상태' 그대로(이름 · MAC 이 병합 사이에 바뀌지 않아 병합이 변화를 내지 않는다).
 */
export function buildIpScanSeed(plans, { now = Date.now() } = {}) {
  const settings = {}; const merges = []; const baselineAt = {}; const runs = []; const reports = {}; const log = []; const changes = [];
  for (const p of plans) {
    settings[p.agent] = { enabled: true, ranges: p.ranges, intervalMs: p.intervalMs, concurrency: 64, timeoutMs: 800, reverseDns: true, mdns: true, netbios: true, dnsConfirm: true, ping: false };
    const firstDone = p.t0 + durationOf(p, `d0|${p.agent}`);
    merges.push({ agent: p.agent, ts: p.t0, alive: aliveAt(p, p.t0) });
    for (const d of p.devices) {
      if (d.first > p.t0) merges.push({ agent: p.agent, ts: d.first, alive: aliveAt(p, d.first).filter((a) => a.ip === d.ip) });
      if (d.goneAt != null) merges.push({ agent: p.agent, ts: d.goneAt - p.intervalMs, alive: aliveAt(p, d.goneAt - p.intervalMs).filter((a) => a.ip === d.ip) });
    }
    baselineAt[p.agent] = firstDone;
    log.push({ event: 'settings', agent: p.agent, at: p.t0 - 30 * MIN, ranges: p.ranges.length, rangesSample: p.ranges.slice(0, 5), message: '데모 기록 — 엣지 스캔 대역 배정(VM 대역 · 관리망)' });
    log.push({ event: 'report', agent: p.agent, at: firstDone, scanned: scannedOf(p), alive: aliveAt(p, p.t0).length, durationMs: firstDone - p.t0, dropped: 0, message: '' });
    for (const spec of p.ranges) changes.push({ type: 'baseline', spec, agent: p.agent, ts: firstDone, notify: 'none' });
    for (const c of p.changes) changes.push({ ...c, agent: p.agent });
    // 최근 2일 — 주기마다 완료 보고(상하이는 하루 전 한 번 미완료). 마지막 완료가 결과 · 보고의 기준.
    const phase = demoHash(`ipscan-phase|${p.agent}`) % p.intervalMs;
    let last = Math.floor((now - MIN - phase) / p.intervalMs) * p.intervalMs + phase;
    let failDone = false; let lastDone = null;
    for (let t = last; t >= now - IPSCAN_RUN_DAYS * DAY; t -= p.intervalMs) {
      const alive = aliveAt(p, t);
      const dur = durationOf(p, `d|${p.agent}|${t}`);
      if (p.slug === FAIL_SLUG && !failDone && now - t >= 20 * HOUR) {
        failDone = true;
        const part = Math.floor(alive.length * 0.6);
        log.push({ event: 'fail', trigger: 'edge', agent: p.agent, at: t, scanned: Math.floor(scannedOf(p) * 0.6), alive: part, durationMs: 2 * HOUR, dropped: 0,
          message: `엣지 스캔 미완료 보고 — 스캔 시한 초과 · 시한 전에 찾은 생존 IP ${part}개는 마지막 확인 시각만 갱신 · 해제(down) 판정은 완료된 스캔이 올 때까지 보류` });
        continue;
      }
      const ns = nameStatsOf(alive, p);
      runs.push({ agent: p.agent, at: t, scanned: scannedOf(p), alive: alive.length, durationMs: dur, nameStats: ns });
      log.push({ event: 'report', agent: p.agent, at: t, scanned: scannedOf(p), alive: alive.length, durationMs: dur, dropped: 0, message: '' });
      if (lastDone == null) { lastDone = t; reports[p.agent] = { at: t, scanned: scannedOf(p), alive: alive.length, nameStats: ns }; }
    }
    if (lastDone != null) merges.push({ agent: p.agent, ts: lastDone, alive: aliveAt(p, lastDone) });
  }
  return { settings, merges, baselineAt, runs, reports, log, changes };
}

let _state = null;   // null | 'done' | 'existing'
/**
 * 빈 스캔 저장소에 데모를 한 번 넣는다(mock · 파일이 없을 때만). 데모 틱(idrac.js)이 부른다.
 * @param deps 시험용 주입 { isMockVc, seedScan, seedLog, seedChanges, vendorOf(mac) }
 */
export async function ensureIpScanDemo(snapshot, { now = Date.now(), deps = null } = {}) {
  if (!isMockMode()) return { skipped: 'not-mock' };
  if (_state) return { skipped: _state };
  const d = deps || await defaultDeps();
  const plans = planIpScanDemo(snapshot, { now, isMockVc: d.isMockVc });
  if (!plans.length) return { waiting: 'no-mock-vcenter' };   // 다음 틱에 다시
  const seed = buildIpScanSeed(plans, { now });
  const r = d.seedScan({ settings: seed.settings, merges: seed.merges, baselineAt: seed.baselineAt, runs: seed.runs, reports: seed.reports });
  if (!r) { _state = 'existing'; return { skipped: 'existing' }; }   // 이미 스캔 기록이 있다(사람이 쓴 것 · 지난 데모) — 덮지 않는다
  _state = 'done';
  const logN = d.seedLog(seed.log);
  for (const c of seed.changes) {
    if (c.type === 'mac-change') { const a = d.vendorOf(c.from); const b = d.vendorOf(c.to); if (b) c.vendor = b; if (a) c.fromVendor = a; }
    else if (c.type === 'new-ip' && c.mac) { const b = d.vendorOf(c.mac); if (b) c.vendor = b; }
  }
  const chN = d.seedChanges(seed.changes);
  console.log(`[mock] IP 스캔 데모: 데모 엣지 ${r.agents}곳 · 생존 IP ${r.merged}건 병합 · 실행 이력 ${r.runs}건 · 실행 로그 ${logN}줄 · IP 변화 ${chN}건(장비 접속 0)`);
  return { seeded: r, log: logN, changes: chN };
}

/**
 * 주기가 지난 데모 엣지를 '보고' 한다(mock) — 중앙 /ip-scan-result 가 엣지 보고에 부르는 함수 그대로(병합 · 완료 보고 · 실행 로그).
 *   설정을 따른다: 꺼짐 · 대역 없음이면 건너뛰고, 대역 밖 IP 는 넣지 않는다. 데모 엣지 이름(DEMO_EDGES)만.
 * @returns {number} 보고한 엣지 수
 */
export async function tickIpScanDemo(snapshot, { now = Date.now(), deps = null } = {}) {
  if (!isMockMode()) return 0;
  const d = deps || await defaultDeps();
  const reps = d.reports() || {};
  const due = [];
  for (const e of DEMO_EDGES) {
    const cfg = d.settingsOf(e.id);
    if (!cfg?.enabled || !(cfg.ranges || []).length) continue;
    const at = Number(Object.prototype.hasOwnProperty.call(reps, e.id) ? reps[e.id]?.at : NaN);
    if (Number.isFinite(at) && now - at < cfg.intervalMs) continue;
    due.push({ e, cfg });
  }
  if (!due.length) return 0;
  // 반증 F6: 저장된 데모 대역(/24)에 맞춰 계획한다 — 켜진 VM 수가 흔들려도 VM 대역이 옮겨 가지 않게.
  const fixed = new Set();
  for (const e of DEMO_EDGES) for (const spec of d.settingsOf(e.id)?.ranges || []) { const m = /^(\d+\.\d+\.\d+)\.0\/24$/.exec(String(spec)); if (m) fixed.add(m[1]); }
  const plans = new Map(planIpScanDemo(snapshot, { now, isMockVc: d.isMockVc, fixed: fixed.size ? fixed : null }).map((p) => [p.agent, p]));
  let n = 0;
  for (const { e, cfg } of due) {
    const p = plans.get(e.id);
    if (!p) continue;
    const bounds = cfg.ranges.map(d.specToRange).filter(Boolean);
    const alive = aliveAt(p, now).filter((a) => { const x = d.ipToNum(a.ip); return x != null && bounds.some((r) => x >= r.lo && x <= r.hi); });
    const scanned = bounds.reduce((sum, r) => sum + Math.max(0, r.size || 0), 0);
    const dur = durationOf({ ranges: cfg.ranges }, `d|${e.id}|${now}`);
    if (alive.length) d.merge(alive, now, e.id);
    d.report(e.id, { scanned, alive: alive.length, durationMs: dur, nameStats: nameStatsOf(alive, { ...p, intervalMs: cfg.intervalMs }) });
    d.log({ event: 'report', agent: e.id, scanned, alive: alive.length, durationMs: dur, dropped: 0, message: '' });
    n++;
  }
  return n;
}

async function defaultDeps() {
  const [{ isMockVcenter }, st, lg, ch, mv, rp, v4] = await Promise.all([
    import('../generator.js'), import('../../ipam/scanStore.js'), import('../../ipam/scanLog.js'), import('../../ipam/changeLog.js'),
    import('../../ipam/macVendor.js'), import('../../ipam/rangePolicies.js'), import('../../util/ipv4.js'),
  ]);
  return {
    isMockVc: isMockVcenter, seedScan: st.seedDemoScan, seedLog: lg.seedDemoScanLog, seedChanges: ch.seedDemoChanges,
    vendorOf: (mac) => { try { return mv.macInfo(mac)?.vendor || ''; } catch { return ''; } },
    reports: st.getAgentReports, settingsOf: st.loadScanSettings, merge: st.mergeScanResults, report: st.recordAgentReport, log: lg.recordScanLog,
    specToRange: rp.specToRange, ipToNum: v4.ipToNum,
  };
}
/** 시험 전용. */
export function _resetIpScanDemoForTest() { _state = null; _mmPick.clear(); }

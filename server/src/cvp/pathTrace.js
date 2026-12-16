/**
 * cvp/pathTrace.js — ⑭ 경로 추적(A → B 가 지나는 스위치 · 포트) 계산(순수, v3.62 — docs/design/cvp-network-features §5 · 사용자 2026-12-01 '토폴로지 + 경로 표 새 수집').
 *
 * 근거 세 가지를 잇는다(전부 중앙 DB · 인벤토리 — 장비 왕복 0):
 *   ① 위치 찾기(locate.js) — A · B 가 붙은 가장자리 스위치 포트(+ VM · 호스트면 vCenter 로 그 앞 구간)
 *   ② 토폴로지(topology.js) — 스위치 사이 LLDP 링크 그래프(같은 VRF 안 L2 · VXLAN 언더레이 · 게이트웨이까지)
 *   ③ L3(l3/*) — 인터페이스 IP(대역 · 게이트웨이 주인) · 경로 표(최장 일치 → 다음 홉) · ARP(CVP 밖 다음 홉의 MAC)
 *
 * 정직 규약(지어내지 않는다 — v3.62 점검 반영으로 L3 탐색을 다시 설계했다):
 *  - 갈래: L2 는 같은 길이 최단 경로를, L3 는 경로 표의 **다음 홉마다 갈래를 펼친다**(ECMP). 그린 수와 찾은 수를 함께 싣는다(그린 것 ≤ PATHS_MAX).
 *    실제 패킷은 해시로 그중 하나를 지난다(어느 쪽인지는 모른다 — notes). VXLAN 언더레이 · 같은 두 장비 사이 병렬 링크는 하나만 그린다(notes).
 *  - 갈래마다 끝 상태가 있다(이어짐 · 끊김 사유). 경로 표의 나가는 인터페이스가 LLDP 링크와 맞으면 그 링크를 그린다(첫 링크로 지어내지 않는다).
 *  - 경로 표를 못 읽은 장비 · CVP 밖 다음 홉 · 홉 상한 · 고리 · 링크 없음에서 **끊고**(gap), B 쪽 게이트웨이에서 B 까지 구간을 따로 보인다.
 *  - STP 차단 링크 · 정책 라우팅 · ACL 은 모른다(notes). 위치를 못 찾은 끝은 '찾지 못함'(없음이 아니다).
 * 상한: 홉 16 · 그리는 갈래 4 · 세는 갈래 64 · BFS 장비 2000.
 */
import { ipToNum } from '../util/ipv4.js';

export const HOPS_MAX = 16;
export const PATHS_MAX = 4;
export const BRANCH_COUNT_MAX = 64;
const BFS_MAX = 2000;
const maskOf = (len) => (len === 0 ? 0 : ((0xffffffff << (32 - len)) >>> 0));
export const inNet = (ipN, net, len) => ipN != null && ((ipN & maskOf(len)) >>> 0) === net;

/**
 * 링크 그래프(순수). links = topology.links 원소 { a, b, aPort, bPort, kind }. 양쪽이 서로 본 링크와 한쪽만 본 링크 모두(kind 로 근거).
 * @returns {Map<string, Array<{to:string, outPort:string, inPort:string|null, kind:string}>>}
 */
export function linkGraph(links = []) {
  const g = new Map();
  const add = (x, y, op, ip, kind) => { if (!g.has(x)) g.set(x, []); g.get(x).push({ to: y, outPort: op, inPort: ip, kind }); };
  for (const l of Array.isArray(links) ? links : []) {
    if (!l?.a || !l?.b || l.a === l.b) continue;
    add(l.a, l.b, l.aPort, l.bPort || null, l.kind || 'one');
    add(l.b, l.a, l.bPort || null, l.aPort, l.kind || 'one');
  }
  return g;
}

/**
 * 두 장비 사이 최단 경로 전부(BFS — 갈래 상한 PATHS_MAX). 같은 장비면 [[from]]. 이을 수 없으면 [].
 * @returns {Array<Array<{dev:string, inPort:string|null, outPort:string|null, linkKind?:string}>>}
 */
export function shortestPaths(g, from, to, { max = PATHS_MAX } = {}) {
  if (from === to) return [[{ dev: from, inPort: null, outPort: null }]];
  const dist = new Map([[from, 0]]);
  const prev = new Map();   // dev → [{ from, outPort, inPort, kind }]
  const q = [from]; let seen = 1;
  while (q.length) {
    const u = q.shift();
    if (dist.has(to) && dist.get(u) >= dist.get(to)) break;
    for (const e of g.get(u) || []) {
      const d = dist.get(u) + 1;
      if (!dist.has(e.to)) {
        if (++seen > BFS_MAX) break;
        dist.set(e.to, d); prev.set(e.to, [{ from: u, outPort: e.outPort, inPort: e.inPort, kind: e.kind }]); q.push(e.to);
      } else if (dist.get(e.to) === d) {
        const list = prev.get(e.to);
        // 같은 두 장비 사이 링크 여럿(포트 채널 멤버 · 병렬 링크)은 갈래를 늘리지 않는다 — 첫 링크만(포트는 notes 에 남지 않는다 — 추정)
        if (!list.some((p) => p.from === u)) list.push({ from: u, outPort: e.outPort, inPort: e.inPort, kind: e.kind });
      }
    }
  }
  if (!dist.has(to)) return [];
  // 뒤에서부터 간선 목록을 모은다(갈래 상한에 닿으면 더 펼치지 않는다)
  const out = [];
  const walk = (node, edges) => {
    if (out.length >= max) return;
    if (node === from) { out.push(edges); return; }
    for (const p of prev.get(node) || []) walk(p.from, [{ v: node, outPort: p.outPort, inPort: p.inPort, kind: p.kind }, ...edges]);
  };
  walk(to, []);
  return out.map((edges) => {
    const hops = [{ dev: from, inPort: null, outPort: edges[0]?.outPort ?? null }];
    edges.forEach((e, i) => hops.push({ dev: e.v, inPort: e.inPort ?? null, outPort: edges[i + 1]?.outPort ?? null, linkKind: e.kind }));
    return hops;
  });
}

/** 두 장비 사이 최단 경로 수(같은 길이 갈래 — 병렬 링크는 하나로). 상한 BRANCH_COUNT_MAX. 이을 수 없으면 0. */
export function countShortest(g, from, to) {
  if (from === to) return 1;
  const dist = new Map([[from, 0]]); const cnt = new Map([[from, 1]]); const q = [from]; let seen = 1;
  while (q.length) {
    const u = q.shift();
    if (dist.has(to) && dist.get(u) >= dist.get(to)) break;
    const nbr = new Set();
    for (const e of g.get(u) || []) {
      if (nbr.has(e.to)) continue;
      nbr.add(e.to);
      const d = dist.get(u) + 1;
      if (!dist.has(e.to)) { if (++seen > BFS_MAX) break; dist.set(e.to, d); cnt.set(e.to, cnt.get(u)); q.push(e.to); }
      else if (dist.get(e.to) === d) cnt.set(e.to, Math.min(BRANCH_COUNT_MAX, cnt.get(e.to) + cnt.get(u)));
    }
  }
  return dist.has(to) ? Math.min(BRANCH_COUNT_MAX, cnt.get(to)) : 0;
}

/** 링크의 나가는 포트가 경로 표의 인터페이스와 같은가(순수) — 포트 채널이면 멤버 포트의 링크도 같다(lagOf(dev, port) → 채널 이름 · 반증 N1'). */
export function portMatches(dev, outPort, intf, norm, lagOf = null) {
  if (!outPort || !intf) return false;
  const want = norm(intf);
  if (norm(outPort) === want) return true;
  const lag = lagOf ? lagOf(dev, outPort) : null;
  return !!lag && norm(lag) === want;
}
/** 경로 표의 나가는 인터페이스로 이웃 장비에 바로 닿는 링크(순수) — 없으면 null. */
export function linkVia(g, from, to, outIntf, norm, lagOf = null) {
  if (!outIntf) return null;
  return (g.get(from) || []).find((e) => e.to === to && portMatches(from, e.outPort, outIntf, norm, lagOf)) || null;
}
const LOGICAL = /^(port-?channel|po\d|vlan|vxlan|loopback|tunnel)/i;

/** 경로 뒤에 구간을 잇는다 — 이음 장비가 같으면 앞 홉의 나가는 포트를 구간 첫 홉의 것으로 채운다(순수 — 새 배열). */
export function joinSeg(path, seg) {
  if (!seg || !seg.length) return path;
  if (path.length && path[path.length - 1].dev === seg[0].dev) {
    const last = { ...path[path.length - 1], outPort: seg[0].outPort ?? path[path.length - 1].outPort ?? null };
    return [...path.slice(0, -1), last, ...seg.slice(1)];
  }
  return [...path, ...seg];
}

/** 최장 일치(순수) — routes 중 vrf 가 같고 ip 를 덮는 가장 긴 접두. */
export function lpm(routes, ip, vrf = 'default') {
  const n = ipToNum(ip);
  if (n == null || !Array.isArray(routes)) return null;
  let best = null;
  for (const r of routes) {
    if ((r.vrf || 'default') !== vrf) continue;
    if (!inNet(n, r.net, r.len)) continue;
    if (!best || r.len > best.len) best = r;
  }
  return best;
}

/**
 * 주소 주인 색인(순수). ips = 전 장비 인터페이스 IP [{ dev, intf, ip, len, net, vrf, virtual }].
 *  exact(ip) → 그 주소를 가진 [{dev, intf, vrf, virtual}] · subnet(ip) → 그 주소를 덮는 대역(len < 32)의 SVI 들(긴 접두 우선).
 *  대역은 접두 길이별 (망 주소 → 줄) 표로 둔다 — 조회는 길이 32 → 0 으로 33번 찾기(예전에는 전 대역을 훑었다 — 점검 성능 #4).
 *  같은 주소 · 대역의 주인 순서는 장비 키 순(DB 행 순서에 결과가 달리지 않게 — 반증 P4).
 */
export function ipIndex(ips = []) {
  const ex = new Map(); const byLen = new Map();
  for (const x of Array.isArray(ips) ? ips : []) {
    if (!ex.has(x.ip)) ex.set(x.ip, []);
    ex.get(x.ip).push(x);
    if (x.len < 32) {
      if (!byLen.has(x.len)) byLen.set(x.len, new Map());
      const m = byLen.get(x.len);
      if (!m.has(x.net)) m.set(x.net, []);
      m.get(x.net).push(x);
    }
  }
  const cmp = (p, q) => (p.dev < q.dev ? -1 : p.dev > q.dev ? 1 : String(p.intf) < String(q.intf) ? -1 : String(p.intf) > String(q.intf) ? 1 : 0);
  for (const l of ex.values()) l.sort(cmp);
  for (const m of byLen.values()) for (const l of m.values()) l.sort(cmp);
  const lens = [...byLen.keys()].sort((p, q) => q - p);
  return {
    exact: (ip) => ex.get(ip) || [],
    subnet: (ip) => {
      const n = ipToNum(ip);
      if (n == null) return [];
      for (const len of lens) { const hit = byLen.get(len).get((n & maskOf(len)) >>> 0); if (hit?.length) return hit; }
      return [];
    },
  };
}

/** 장비 키(agent\0cvpId\0key)의 범위 — 엣지면 수집 노드(법인 쪽), 중앙 직접이면 CVP. 사설 주소 · VRF 이름('default')은 법인끼리 겹친다(반증 P4 · 보안 F6). */
export const defaultScopeOf = (dev) => {
  const parts = String(dev).split('\u0000');
  if (parts.length < 3) return '';   // 범위 표지가 없는 키(시험 · 단일 노드) — 한 범위
  return parts[0] ? `a:${parts[0]}` : `c:${parts[1]}`;
};

/** 경로 계산 준비물(순수) — 요청 안에서 여러 번 tracePath 를 부를 때 한 번만 만든다(점검 성능 #1). */
export function preparePath({ links = [], ips = [] } = {}) { return { g: linkGraph(links), idx: ipIndex(ips) }; }

/** 같은 범위(법인) 줄을 먼저 — 있으면 그것만, 없으면 전부(다른 범위만 있다는 표시와 함께). */
function sameScope(list, dev, scopeOf) {
  if (!dev || !list.length) return { list, cross: false };
  const sc = scopeOf(dev);
  const mine = list.filter((x) => scopeOf(x.dev) === sc);
  return mine.length ? { list: mine, cross: false } : { list, cross: true };
}

/** 같은 대역 SVI 주인 가운데 가장 가까운 것(순수) — 가장자리 장비가 주인이면 그것(anycast), 아니면 출발 장비에서 **BFS 한 번**으로 처음 닿는 주인
 *  (예전에는 주인마다 BFS — 주인 1,000대면 1.7초 동기 · 점검 성능 #5). 같은 거리면 장비 키 순.
 * @returns {{ owner:object|null, unreachable:boolean }} 주인은 있는데 하나도 닿지 않으면 unreachable(‘없음’ 과 가른다) */
export function nearestOwner(g, fromDev, owners) {
  if (!owners.length) return { owner: null, unreachable: false };
  const mine = owners.find((o) => o.dev === fromDev);
  if (mine) return { owner: mine, unreachable: false };
  const byDev = new Map();
  for (const o of owners) if (!byDev.has(o.dev)) byDev.set(o.dev, o);
  const dist = new Map([[fromDev, 0]]); let frontier = [fromDev]; let seen = 1;
  while (frontier.length) {
    const hits = frontier.filter((d) => byDev.has(d)).sort();
    if (hits.length) return { owner: byDev.get(hits[0]), unreachable: false };
    const next = [];
    for (const u of frontier) {
      for (const e of g.get(u) || []) {
        if (dist.has(e.to)) continue;
        if (++seen > BFS_MAX) break;
        dist.set(e.to, dist.get(u) + 1); next.push(e.to);
      }
    }
    frontier = next;
  }
  return { owner: null, unreachable: true };
}

/**
 * 다음 홉 주소의 주인 고르기(순수 — 반증 P4): ① 지금 장비와 LLDP 로 바로 이어진 장비 ② 같은 범위(법인) ③ 그 밖 — 같은 등급 안에서는 같은 VRF 를 먼저(VXLAN 은 VRF 무시),
 *   그다음 장비 키 순. 같은 등급 · 같은 VRF 에 장비가 둘 이상이면 ambiguous(가상 주소 · 겹침 — notes 로 밝힌다).
 */
export function pickOwner(owners, cur, vrf, { g, scopeOf = defaultScopeOf, ignoreVrf = false } = {}) {
  if (!owners.length) return { pick: null };
  const adj = new Set((g?.get(cur) || []).map((e) => e.to));
  const sc = scopeOf(cur);
  const tier = (o) => (adj.has(o.dev) ? 0 : scopeOf(o.dev) === sc ? 1 : 2);
  const vr = (o) => (ignoreVrf || (o.vrf || 'default') === vrf ? 0 : 1);
  const sorted = [...owners].sort((p, q) => tier(p) - tier(q) || vr(p) - vr(q) || (p.dev < q.dev ? -1 : p.dev > q.dev ? 1 : 0));
  const best = sorted[0];
  const peers = new Set(sorted.filter((o) => tier(o) === tier(best) && vr(o) === vr(best)).map((o) => o.dev));
  return { pick: best, ambiguous: peers.size > 1 ? peers.size : 0, cross: tier(best) === 2 };
}

/**
 * 경로 계산.
 * @param {{
 *   a:{ label:string, ip?:string|null, edge?:{dev:string, port:string}|null },
 *   b:{ label:string, ip?:string|null, edge?:{dev:string, port:string}|null },
 *   links:Array, ips:Array<{dev,intf,ip,len,net,vrf,virtual}>,
 *   l3:Map<string,{routes:Array|null, arp:Array|null}>, l3Read?:Set<string>|null, names?:{get(d):string}, norm?:(s:string)=>string,
 *   prep?:{g, idx}(preparePath — 여러 번 부를 때), scopeOf?:(dev)=>string(장비의 범위 — 법인 · 수집 노드)
 * }} x  l3Read = 경로 표를 읽은 장비(l3 에 아직 안 실은 장비는 needs 로 돌려준다 — 호출부가 싣고 다시 부른다)
 *   a · b 의 ambiguous(수) = 끝을 하나로 못 정함(여러 NIC · 여러 MAC) — 경로는 그리되 'partial' 로 밝힌다.
 * @returns {{ status:'ok'|'partial'|'unknown', mode:'l2'|'l3'|null, paths:Array<{hops:Array<object>, complete:boolean, gaps:Array<object>}>,
 *   gaps:Array<object>, steps:Array<object>, notes:string[], ecmp:{found:number, drawn:number, more:boolean}, needs:string[], bSide?:Array<object> }}
 */
export function tracePath({ a, b, links = [], ips = [], prep = null, l3 = new Map(), l3Read = null, names = new Map(), norm = (x) => String(x || '').toLowerCase(), scopeOf = defaultScopeOf, lagOf = null } = {}) {
  const notes = []; const steps = []; const needs = new Set();
  const nm = (d) => names.get(d) || d;
  const gap = (kind, at, reason, extra = {}) => ({ kind, at, reason, ...extra });
  const unknown = (gaps, mode = null) => finish({ status: 'unknown', mode, paths: [], gaps, steps, notes, ecmp: { found: 0, drawn: 0, more: false }, needs: [] });
  // B 는 위치를 못 찾아도 주소가 있으면 L3 로 '어디로 나가나' 까지는 따라간다(인터넷 · 다른 망 주소) — A 는 출발점이라 꼭 있어야 한다
  if (!a?.edge || (!b?.edge && !b?.ip)) {
    const which = !a?.edge && !b?.edge ? 'A · B' : !a?.edge ? 'A' : 'B';
    return unknown([gap('not-located', which, `${which} 가 붙은 스위치 포트를 찾지 못했습니다(찾지 못함 ≠ 없음 — MAC 표 · CVP 위치 조회를 못 읽은 장비가 있을 수 있습니다)`)]);
  }
  const { g, idx } = prep || preparePath({ links, ips });
  const tag = (path, role0, roleN) => path.map((h, i) => ({ ...h, hostname: nm(h.dev), role: i === 0 ? role0 : i === path.length - 1 ? roleN : 'transit' }));
  const bMissing = () => gap('not-located', 'B', `B(${b.label || b.ip})가 붙은 스위치 포트를 찾지 못했습니다 — 마지막으로 닿는 장비까지만 그렸습니다(찾지 못함 ≠ 없음)`);
  // 끝을 하나로 못 정함(여러 NIC · 여러 MAC — 반증 P3) — 그리되 '일부 확인' 으로
  const endGaps = [];
  for (const [w, e] of [['A', a], ['B', b]]) {
    if (e?.ambiguous) endGaps.push(gap('end-ambiguous', w, `${w}(${e.label || e.ip || ''})가 붙은 포트 후보가 ${e.ambiguous}곳입니다(여러 NIC · 여러 MAC) — 그중 하나로 그렸습니다`));
  }
  // 대역 주인은 끝 장비와 같은 범위(법인)의 것을 먼저 — 사설 대역이 법인끼리 겹친다(반증 P4 · 보안 F6)
  const aS = sameScope(a.ip ? idx.subnet(a.ip) : [], a.edge.dev, scopeOf);
  const bS = sameScope(b.ip ? idx.subnet(b.ip) : [], b.edge?.dev || a.edge.dev, scopeOf);
  const aSub = aS.list; const bSub = bS.list;
  if (aS.cross || bS.cross) notes.push('대역(SVI)을 끝 장비와 다른 법인(수집 노드)의 장비에서만 찾았습니다 — 사설 주소가 법인끼리 겹치면 틀릴 수 있습니다.');
  const sameNet = a.ip && b.ip && aSub.length && bSub.length && aSub.some((x) => bSub.some((y) => y.net === x.net && y.len === x.len && y.vrf === x.vrf));

  // ── L2 — 같은 대역(또는 주소 · 대역을 몰라) 토폴로지 최단 경로 ──
  if (!a.ip || !b.ip || sameNet || (!aSub.length && !bSub.length)) {
    if (!b.edge) return unknown([...endGaps, bMissing()], 'l2');
    // 같은 대역이 확인된 경우만 '이어짐'. 주소 · 대역을 모르면 L2 로 그리되 '일부 확인'(게이트웨이 — CVP 밖 방화벽 등을 건너뛰었을 수 있다 — 반증 P2)
    const netGaps = [];
    if (!a.ip || !b.ip) netGaps.push(gap('net-unknown', !a.ip && !b.ip ? 'A · B' : !a.ip ? 'A' : 'B', '주소를 몰라 같은 대역인지 확인하지 못했습니다 — L2(토폴로지) 경로만 그렸고, 대역이 다르면 실제로는 게이트웨이를 지납니다'));
    else if (!sameNet) netGaps.push(gap('net-unknown', 'A · B', '두 주소를 덮는 SVI(게이트웨이 대역)를 인터페이스 IP 수집에서 찾지 못했습니다 — L2(토폴로지) 경로만 그렸고, 게이트웨이(CVP 밖 방화벽 등)를 지날 수 있습니다'));
    const found = countShortest(g, a.edge.dev, b.edge.dev);
    const hopsList = shortestPaths(g, a.edge.dev, b.edge.dev).map((p) => tag(p, 'edge-a', 'edge-b'));
    if (!hopsList.length) {
      return unknown([...endGaps, ...netGaps, gap('no-link', `${nm(a.edge.dev)} → ${nm(b.edge.dev)}`, 'LLDP 링크로 두 스위치를 잇지 못했습니다(LLDP 를 못 읽은 장비 · CVP 밖 스위치가 사이에 있을 수 있습니다)')], 'l2');
    }
    if (found > hopsList.length) notes.push(`같은 길이 경로 ${found >= BRANCH_COUNT_MAX ? `${BRANCH_COUNT_MAX}개 넘게` : `${found}개`} 가운데 ${hopsList.length}개를 그렸습니다.`);
    else if (hopsList.length > 1) notes.push(`같은 길이 경로 ${hopsList.length}개를 모두 그렸습니다 — 실제 패킷은 그중 하나(STP · 해시)를 지납니다.`);
    const paths = hopsList.map((h) => ({ hops: fixEnds(h, a, b, true), complete: true, gaps: [] }));
    const topGaps = [...endGaps, ...netGaps];
    return finish({ status: topGaps.length ? 'partial' : 'ok', mode: 'l2', paths, gaps: topGaps, steps, notes, ecmp: { found, drawn: paths.length, more: found >= BRANCH_COUNT_MAX }, needs: [] });
  }

  // ── L3 — A 의 게이트웨이(가장자리 장비에 같은 SVI 가 있으면 그것 — anycast) ──
  const gA = nearestOwner(g, a.edge.dev, aSub);
  if (!gA.owner) {
    return unknown([...endGaps, gA.unreachable
      ? gap('gateway-unreachable', a.ip, `${a.ip} 대역 SVI 를 가진 장비(${aSub.map((x) => nm(x.dev)).slice(0, 3).join(', ')})는 있지만 A 의 스위치에서 LLDP 링크로 닿지 못했습니다`)
      : gap('no-gateway', a.ip, `${a.ip} 를 덮는 SVI 를 가진 CVP 장비를 찾지 못했습니다(게이트웨이가 CVP 밖이거나 인터페이스 IP 를 못 읽음)`)], 'l3');
  }
  const gwA = gA.owner;
  steps.push({ kind: 'gateway', dev: gwA.dev, hostname: nm(gwA.dev), intf: gwA.intf, vrf: gwA.vrf, net: `${gwA.ip}/${gwA.len}`, virtual: !!gwA.virtual });
  const head = shortestPaths(g, a.edge.dev, gwA.dev, { max: 1 }).map((p) => tag(p, 'edge-a', 'gateway'))[0];
  // 경로 표 따라가기 — 다음 홉마다 갈래(깊이 우선 · 그리는 갈래 PATHS_MAX · 세는 갈래 BRANCH_COUNT_MAX)
  const branches = []; let found = 0;
  const seenStep = new Set();
  const explore = (cur, vrf, chain, visited) => {
    if (found >= BRANCH_COUNT_MAX) return;
    const done = (end) => { found += 1; if (branches.length < PATHS_MAX) branches.push({ chain, end }); };
    if (chain.length >= HOPS_MAX) { done({ gap: gap('hop-limit', nm(cur), `홉 상한(${HOPS_MAX})에 닿아 더 따라가지 않았습니다`) }); return; }
    const key = `${cur}|${vrf}`;
    if (visited.has(key)) { done({ gap: gap('loop', nm(cur), '경로 표를 따라가다 같은 장비 · VRF 로 돌아왔습니다(경로 표가 오래됐거나 일부만 읽혔을 수 있습니다)') }); return; }
    const vis = new Set(visited).add(key);
    const own = bSub.find((x) => x.dev === cur && x.vrf === vrf);
    if (own) { if (!seenStep.has(`c|${key}`)) { seenStep.add(`c|${key}`); steps.push({ kind: 'connected', dev: cur, hostname: nm(cur), intf: own.intf, vrf }); } done({ at: cur }); return; }
    const d = l3.get(cur);
    if (!d && l3Read && l3Read.has(cur)) { needs.add(cur); done({ gap: gap('pending', nm(cur), '경로 표를 아직 싣지 않았습니다') }); return; }
    if (!d || !Array.isArray(d.routes)) { done({ gap: gap('routes-unread', nm(cur), `${nm(cur)} 의 경로 표를 읽지 못했습니다(추정 경로 · 권한 · 예산) — 여기서 끊습니다`) }); return; }
    const r = lpm(d.routes, b.ip, vrf);
    if (!r) { done({ gap: gap('no-route', nm(cur), `${nm(cur)}(VRF ${vrf}) 경로 표에 ${b.ip} 로 가는 경로가 없습니다`) }); return; }
    const vias = (r.vias || []).filter((v) => (v.ip && v.ip !== '0.0.0.0') || v.intf);
    const sk = `r|${key}|${r.prefix}`;
    if (!seenStep.has(sk)) { seenStep.add(sk); steps.push({ kind: 'route', dev: cur, hostname: nm(cur), vrf, prefix: r.prefix, type: r.type || null, vias: vias.map((v) => ({ ip: v.ip, intf: v.intf })) }); }
    const ipVias = vias.filter((v) => v.ip && v.ip !== '0.0.0.0');
    if (!ipVias.length) {
      // 직접 연결은 경로 종류(connected · attached · receive · local)일 때만 — 인터페이스만 있는 정적 경로 · 다음 홉 칸을 못 읽은 경로를
      //   '직접 연결' 로 보면 그 인터페이스 뒤의 CVP 밖 장비(방화벽)를 건너뛰어 지어낸 경로가 됐다(반증 N1)
      if (/connected|attached|receive|local/i.test(String(r.type || ''))) { done({ at: cur }); return; }
      const intfVias = vias.filter((v) => v.intf);
      if (!intfVias.length) { done({ gap: gap('no-nexthop', nm(cur), `${nm(cur)} 경로 ${r.prefix} 의 다음 홉을 읽지 못했습니다`) }); return; }
      for (const v of intfVias) {
        // 그 인터페이스의 LLDP 이웃이 CVP 장비면 그 장비로 잇고, 아니면 그 포트에서 끊는다(포트 뒤는 알 수 없다)
        // 맞는 링크의 이웃 장비를 **모두** 갈래로(포트 채널 멤버가 MLAG 스파인 쌍으로 갈라지면 둘 다 — 반증 N1'')
        const nbs = [...new Map((g.get(cur) || []).filter((e) => portMatches(cur, e.outPort, v.intf, norm, lagOf)).map((e) => [e.to, e])).values()];
        for (const nb of nbs) {
          explore(nb.to, vrf, [...chain, { dev: cur, nextDev: nb.to, via: 'route', outIntf: nb.outPort || v.intf, nh: null }], vis);
          if (found >= BRANCH_COUNT_MAX) return;
        }
        if (!nbs.length) {
          found += 1;
          // 사유는 아는 만큼만: 논리 인터페이스(포트 채널 · VLAN 등)는 LLDP 가 멤버 포트에만 있어 이웃을 못 이었을 수 있다(반증 N1')
          const why = LOGICAL.test(String(v.intf))
            ? `${v.intf} 는 논리 인터페이스라 LLDP 로 이웃을 잇지 못했습니다(포트 채널 소속을 못 읽었거나 CVP 밖 장비 — 다음 홉 칸을 읽지 못했을 수도 있습니다)`
            : `그 포트의 LLDP 이웃이 CVP 장비가 아닙니다(방화벽 · 라우터 · 서버이거나 다음 홉 칸을 읽지 못함)`;
          if (branches.length < PATHS_MAX) branches.push({ chain: [...chain, { dev: cur, nextDev: null, via: 'route', outIntf: v.intf, nh: null }], end: { gap: gap('outside', nm(cur), `${nm(cur)} 경로 ${r.prefix} 는 다음 홉 주소 없이 ${v.intf} 로 나갑니다 — ${why} — 그 뒤는 알 수 없습니다`, { nh: null, intf: v.intf }) } });
        }
        if (found >= BRANCH_COUNT_MAX) return;
      }
      return;
    }
    for (const v of ipVias) {
      const vx = /^vxlan/i.test(String(v.intf || ''));
      const owners = idx.exact(v.ip).filter((o) => o.dev !== cur);
      // 주인: LLDP 로 바로 이어진 장비 → 같은 법인 → 그 밖, 같은 등급이면 같은 VRF(VXLAN 다음 홉 = VTEP 은 언더레이 주소라 VRF 를 보지 않는다 — 반증 P4)
      const pk = pickOwner(owners, cur, vrf, { g, scopeOf, ignoreVrf: vx });
      const next = pk.pick;
      if (pk.ambiguous) notes.push(`다음 홉 ${v.ip} 을(를) 가진 장비가 ${pk.ambiguous}대입니다(가상 주소 · 주소 겹침) — ${nm(next.dev)} 로 이었습니다(LLDP 이웃 · 같은 법인 · 같은 VRF 순).`);
      if (pk.cross) notes.push(`다음 홉 ${v.ip} 의 주인을 다른 법인(수집 노드)의 장비(${nm(next.dev)})에서만 찾았습니다 — 사설 주소가 겹치면 틀릴 수 있습니다.`);
      if (!next) {
        const mac = Array.isArray(d.arp) ? d.arp.find((x) => x.ip === v.ip)?.mac || null : null;
        found += 1;
        if (branches.length < PATHS_MAX) branches.push({ chain: [...chain, { dev: cur, nextDev: null, via: 'route', outIntf: v.intf || null, nh: v.ip }], end: { gap: gap('outside', nm(cur), `다음 홉 ${v.ip} 은(는) CVP 장비가 아닙니다(방화벽 · 라우터 · 다른 망) — 그 뒤는 알 수 없습니다`, { nh: v.ip, intf: v.intf || null, mac }) } });
        continue;
      }
      if (!vx && next.vrf && next.vrf !== vrf) notes.push(`${nm(next.dev)} 에서 VRF 가 ${vrf} → ${next.vrf} 로 바뀝니다(다음 홉 주소의 VRF 기준 — 추정).`);
      explore(next.dev, vx ? vrf : (next.vrf || vrf), [...chain, { dev: cur, nextDev: next.dev, via: vx ? 'vxlan' : 'route', outIntf: v.intf || null, nh: v.ip }], vis);
      if (found >= BRANCH_COUNT_MAX) return;
    }
  };
  explore(gwA.dev, gwA.vrf, [], new Set());
  // 갈래마다 물리 경로 조립: A 구간 + (장비 사이: 나가는 인터페이스와 맞는 LLDP 링크 → 없으면 최단 경로 · VXLAN 은 언더레이 최단 경로) + B 구간
  const paths = []; let underlayNote = false;
  const headHops = head || [{ dev: a.edge.dev, hostname: nm(a.edge.dev), role: 'edge-a', inPort: null, outPort: null }];
  const headGap = head ? null : gap('no-link', `${nm(a.edge.dev)} → ${nm(gwA.dev)}`, `A 의 스위치에서 게이트웨이(${nm(gwA.dev)})까지 LLDP 링크로 잇지 못했습니다`);
  for (const br of branches) {
    const pg = headGap ? [headGap] : [];
    let hops = headHops.map((x) => ({ ...x }));
    let broken = !!headGap;
    for (const c of br.chain) {
      if (broken || !c.nextDev) { if (!c.nextDev && hops.length) hops[hops.length - 1] = { ...hops[hops.length - 1], outPort: c.outIntf || hops[hops.length - 1].outPort || null }; continue; }
      const direct = c.via !== 'vxlan' ? linkVia(g, c.dev, c.nextDev, c.outIntf, norm, lagOf) : null;
      const seg = direct ? [{ dev: c.dev, inPort: null, outPort: direct.outPort }, { dev: c.nextDev, inPort: direct.inPort, outPort: null, linkKind: direct.kind }] : (shortestPaths(g, c.dev, c.nextDev, { max: 1 })[0] || null);
      if (!seg) { pg.push(gap('no-link', `${nm(c.dev)} → ${nm(c.nextDev)}`, `다음 홉 장비(${nm(c.nextDev)})로 가는 LLDP 링크를 찾지 못했습니다`)); broken = true; continue; }
      if (c.via === 'vxlan' && seg.length > 2) underlayNote = true;
      hops = joinSeg(hops, seg.map((h, i, arr) => ({ ...h, hostname: nm(h.dev), via: c.via, role: i === 0 ? 'router' : i === arr.length - 1 ? (c.via === 'vxlan' ? 'vtep' : 'router') : 'underlay' })));
    }
    let complete = false;
    if (br.end.gap) pg.push(br.end.gap);
    else if (!broken) {
      if (!b.edge) pg.push(bMissing());
      else {
        const t = shortestPaths(g, br.end.at, b.edge.dev, { max: 1 })[0];
        if (!t) pg.push(gap('no-link', `${nm(br.end.at)} → ${nm(b.edge.dev)}`, `B 대역 게이트웨이(${nm(br.end.at)})에서 B 의 스위치(${nm(b.edge.dev)})까지 LLDP 링크로 잇지 못했습니다`));
        else { hops = joinSeg(hops, tag(t, 'gateway', 'edge-b')); complete = true; }
      }
    }
    paths.push({ hops: fixEnds(hops, a, b, complete), complete, gaps: pg });
  }
  const gaps = dedupeGaps([...endGaps, ...paths.flatMap((p) => p.gaps)]);
  // 이어진 갈래가 없으면 B 쪽 구간(B 의 게이트웨이에서 B 까지)
  let bSide = null;
  if (!paths.some((p) => p.complete) && b.edge) {
    const gB = nearestOwner(g, b.edge.dev, bSub);
    if (gB.owner) bSide = (shortestPaths(g, gB.owner.dev, b.edge.dev, { max: 1 }).map((p) => tag(p, 'gateway', 'edge-b'))[0] || null);
  }
  if (found > 1) notes.push(`라우팅 갈래(ECMP)는 경로 표의 다음 홉마다 펼쳤습니다 — ${found >= BRANCH_COUNT_MAX ? `${BRANCH_COUNT_MAX}개 넘게` : `${found}개`} 가운데 ${paths.length}개를 그렸고, 실제 패킷은 해시로 그중 하나를 지납니다.`);
  if (underlayNote) notes.push('VXLAN 구간의 언더레이(스파인 갈래)는 최단 경로 하나만 그렸습니다.');
  const anyHops = paths.some((p) => p.hops.length);
  const status = !anyHops ? 'unknown' : paths.length && paths.every((p) => p.complete) && !endGaps.length ? 'ok' : 'partial';
  return finish({ status, mode: 'l3', paths, gaps, steps, notes, ...(bSide ? { bSide } : {}), ecmp: { found, drawn: paths.length, more: found >= BRANCH_COUNT_MAX }, needs: [...needs] });
}

function dedupeGaps(list) {
  const seen = new Set(); const out = [];
  for (const x of list) { const k = `${x.kind}|${x.at}|${x.nh || ''}`; if (seen.has(k)) continue; seen.add(k); out.push(x); }
  return out;
}

/** 끝 홉에 A · B 포트를 붙인다(가장자리 포트 = 들어온 포트 / 나간 포트). complete 일 때만 B 포트. */
function fixEnds(hops, a, b, complete) {
  if (!hops.length) return hops;
  const out = hops.map((h) => ({ ...h }));
  out[0] = { ...out[0], inPort: a.edge.port, ...(out[0].role === 'edge-a' ? {} : { role: 'edge-a' }) };
  if (complete && b.edge) { const l = out.length - 1; out[l] = { ...out[l], outPort: b.edge.port, role: out.length === 1 ? 'edge-ab' : 'edge-b' }; }
  return out;
}

function finish(r) {
  const notes = [...new Set(r.notes || [])];
  notes.push('STP 차단 · 정책 라우팅 · ACL 은 반영하지 않습니다. 같은 두 장비 사이 병렬 링크 · 포트 채널 멤버는 한 링크로 그립니다.');
  return { ...r, notes };
}

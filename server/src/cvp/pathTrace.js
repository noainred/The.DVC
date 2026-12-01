/**
 * cvp/pathTrace.js — ⑭ 경로 추적(A → B 가 지나는 스위치 · 포트) 계산(순수, v3.62 — docs/design/cvp-network-features §5 · 사용자 2026-12-01 '토폴로지 + 경로 표 새 수집').
 *
 * 근거 세 가지를 잇는다(전부 중앙 DB · 인벤토리 — 장비 왕복 0):
 *   ① 위치 찾기(locate.js) — A · B 가 붙은 가장자리 스위치 포트(+ VM · 호스트면 vCenter 로 그 앞 구간)
 *   ② 토폴로지(topology.js) — 스위치 사이 LLDP 링크 그래프(같은 VRF 안 L2 · VXLAN 언더레이 · 게이트웨이까지)
 *   ③ L3(l3/*) — 인터페이스 IP(대역 · 게이트웨이 주인) · 경로 표(최장 일치 → 다음 홉) · ARP(CVP 밖 다음 홉의 MAC)
 *
 * 정직 규약(지어내지 않는다):
 *  - **ECMP · MLAG 갈래는 모두 보인다** — 실제 패킷은 해시로 그중 하나를 지난다(어느 쪽인지는 모른다 — notes).
 *  - STP 차단 링크 · 정책 라우팅 · ACL 은 모른다(notes). 경로 표 · LLDP 의 읽은 시각을 함께 싣는다(호출부).
 *  - 경로 표를 못 읽은 장비 · CVP 밖 다음 홉(방화벽 · 라우터)에서 **끊고**(gap), B 쪽 게이트웨이에서 B 까지 구간을 따로 보인다.
 *  - 위치를 못 찾은 끝은 '찾지 못함'(없음이 아니다).
 * 상한: 홉 16 · 갈래 경로 4 · BFS 장비 2000.
 */
import { ipToNum } from '../util/ipv4.js';

export const HOPS_MAX = 16;
export const PATHS_MAX = 4;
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
 */
export function ipIndex(ips = []) {
  const ex = new Map(); const nets = [];
  for (const x of Array.isArray(ips) ? ips : []) {
    if (!ex.has(x.ip)) ex.set(x.ip, []);
    ex.get(x.ip).push(x);
    if (x.len < 32) nets.push(x);
  }
  return {
    exact: (ip) => ex.get(ip) || [],
    subnet: (ip) => {
      const n = ipToNum(ip);
      if (n == null) return [];
      const hit = nets.filter((x) => inNet(n, x.net, x.len));
      const best = hit.reduce((m, x) => Math.max(m, x.len), -1);
      return hit.filter((x) => x.len === best);
    },
  };
}

/** 한 장비에서 같은 대역 가진 SVI 를 가장 가까운 주인으로(순수) — 가장자리 장비가 주인이면 그것(anycast), 아니면 BFS 거리 최소. */
function nearestOwner(g, fromDev, owners) {
  if (!owners.length) return null;
  const mine = owners.find((o) => o.dev === fromDev);
  if (mine) return mine;
  let best = null; let bestD = Infinity;
  for (const o of owners) {
    const p = shortestPaths(g, fromDev, o.dev, { max: 1 });
    const d = p.length ? p[0].length : Infinity;
    if (d < bestD) { bestD = d; best = o; }
  }
  return best;
}

/**
 * 경로 계산.
 * @param {{
 *   a:{ label:string, ip?:string|null, edge?:{dev:string, port:string}|null, front?:Array<object> },
 *   b:{ label:string, ip?:string|null, edge?:{dev:string, port:string}|null, front?:Array<object> },
 *   links:Array, ips:Array<{dev,intf,ip,len,net,vrf,virtual}>, l3:Map<string,{routes:Array|null, arp:Array|null}>, names?:Map<string,string>
 * }} x
 * @returns {{ status:'ok'|'partial'|'unknown', mode:'l2'|'l3'|null, paths:Array<Array<object>>, gaps:Array<object>, steps:Array<object>, notes:string[], ecmp:number }}
 */
export function tracePath({ a, b, links = [], ips = [], l3 = new Map(), names = new Map() } = {}) {
  const notes = []; const gaps = []; const steps = [];
  const nm = (d) => names.get(d) || d;
  // B 는 위치를 못 찾아도 주소가 있으면 L3 로 '어디로 나가나' 까지는 따라간다(인터넷 · 다른 망 주소) — A 는 출발점이라 꼭 있어야 한다
  if (!a?.edge || (!b?.edge && !b?.ip)) {
    const which = !a?.edge && !b?.edge ? 'A · B' : !a?.edge ? 'A' : 'B';
    return { status: 'unknown', mode: null, paths: [], gaps: [{ kind: 'not-located', at: which, reason: `${which} 가 붙은 스위치 포트를 찾지 못했습니다(찾지 못함 ≠ 없음 — MAC 표 · CVP 위치 조회를 못 읽은 장비가 있을 수 있습니다)` }], steps, notes, ecmp: 0 };
  }
  const g = linkGraph(links);
  const idx = ipIndex(ips);
  const tag = (path, role0, roleN) => path.map((h, i) => ({ ...h, hostname: nm(h.dev), role: i === 0 ? role0 : i === path.length - 1 ? roleN : 'transit' }));
  const l2 = (from, to, role0, roleN) => shortestPaths(g, from, to).map((p) => tag(p, role0, roleN));
  // 같은 대역이면(또는 주소를 모르면) L2 — 토폴로지 최단 경로
  const aSub = a.ip ? idx.subnet(a.ip) : []; const bSub = b.ip ? idx.subnet(b.ip) : [];
  const sameNet = a.ip && b.ip && aSub.length && bSub.length && aSub.some((x) => bSub.some((y) => y.net === x.net && y.len === x.len && y.vrf === x.vrf));
  const bMissing = () => gaps.push({ kind: 'not-located', at: 'B', reason: `B(${b.label || b.ip})가 붙은 스위치 포트를 찾지 못했습니다 — 마지막으로 닿는 장비까지만 그렸습니다(찾지 못함 ≠ 없음)` });
  if (!a.ip || !b.ip || sameNet || (!aSub.length && !bSub.length)) {
    if (!b.edge) { bMissing(); return finish({ status: 'unknown', mode: 'l2', paths: [], gaps, steps, notes }); }
    if (!a.ip || !b.ip) notes.push('한쪽 주소를 몰라 L2(토폴로지) 경로만 그렸습니다 — 대역이 다르면 실제로는 게이트웨이를 지납니다.');
    else if (!aSub.length && !bSub.length) notes.push('두 주소 모두 덮는 SVI(게이트웨이 대역)를 경로 표 수집에서 찾지 못해 L2(토폴로지) 경로만 그렸습니다.');
    const paths = l2(a.edge.dev, b.edge.dev, 'edge-a', 'edge-b');
    if (!paths.length) gaps.push({ kind: 'no-link', at: `${nm(a.edge.dev)} → ${nm(b.edge.dev)}`, reason: 'LLDP 링크로 두 스위치를 잇지 못했습니다(LLDP 를 못 읽은 장비 · CVP 밖 스위치가 사이에 있을 수 있습니다)' });
    return finish({ status: paths.length ? 'ok' : 'partial', mode: 'l2', paths: fixEnds(paths, a, b), gaps, steps, notes });
  }
  // L3 — A 의 게이트웨이(가장자리 장비에 같은 SVI 가 있으면 그것 — anycast)
  const gwA = nearestOwner(g, a.edge.dev, aSub);
  if (!gwA) {
    gaps.push({ kind: 'no-gateway', at: a.ip, reason: `${a.ip} 를 덮는 SVI 를 가진 CVP 장비를 찾지 못했습니다(게이트웨이가 CVP 밖이거나 인터페이스 IP 를 못 읽음)` });
    return finish({ status: 'partial', mode: 'l3', paths: [], gaps, steps, notes });
  }
  steps.push({ kind: 'gateway', dev: gwA.dev, hostname: nm(gwA.dev), intf: gwA.intf, vrf: gwA.vrf, net: `${gwA.ip}/${gwA.len}`, virtual: !!gwA.virtual });
  const head = l2(a.edge.dev, gwA.dev, 'edge-a', 'gateway');
  // 경로 표를 따라간다(주 갈래 + ECMP 갈래 수만 센다 — 갈래마다 끝까지 펼치지 않는다: 갈래 수가 곱으로 늘어난다)
  let cur = gwA.dev; let vrf = gwA.vrf; const visited = new Set();
  const body = [];   // 장비 순서 [{ dev, via:'route'|'vxlan'|'connected', outIntf, nh, alt:[...]}]
  let tail = null; let ecmp = 1;
  for (let hop = 0; hop < HOPS_MAX; hop++) {
    const key = `${cur}|${vrf}`;
    if (visited.has(key)) { gaps.push({ kind: 'loop', at: nm(cur), reason: '경로 표를 따라가다 같은 장비 · VRF 로 돌아왔습니다(경로 표가 오래됐거나 일부만 읽혔을 수 있습니다)' }); break; }
    visited.add(key);
    // B 의 대역을 이 장비가 직접 가졌으면(connected) 마지막 L2 구간
    const own = bSub.find((x) => x.dev === cur && x.vrf === vrf);
    if (own) { steps.push({ kind: 'connected', dev: cur, hostname: nm(cur), intf: own.intf, vrf }); if (b.edge) tail = l2(cur, b.edge.dev, 'gateway', 'edge-b'); else bMissing(); break; }
    const d = l3.get(cur);
    if (!d || !Array.isArray(d.routes)) { gaps.push({ kind: 'routes-unread', at: nm(cur), reason: `${nm(cur)} 의 경로 표를 읽지 못했습니다(추정 경로 · 권한 · 예산) — 여기서 끊습니다` }); break; }
    const r = lpm(d.routes, b.ip, vrf);
    if (!r) { gaps.push({ kind: 'no-route', at: nm(cur), reason: `${nm(cur)}(VRF ${vrf}) 경로 표에 ${b.ip} 로 가는 경로가 없습니다` }); break; }
    const vias = (r.vias || []).filter((v) => v.ip || v.intf);
    steps.push({ kind: 'route', dev: cur, hostname: nm(cur), vrf, prefix: r.prefix, type: r.type || null, vias: vias.map((v) => ({ ip: v.ip, intf: v.intf })) });
    if (!vias.length) {
      if (/connected|attached|receive/i.test(String(r.type || ''))) { if (b.edge) tail = l2(cur, b.edge.dev, 'gateway', 'edge-b'); else bMissing(); break; }
      gaps.push({ kind: 'no-nexthop', at: nm(cur), reason: `${nm(cur)} 경로 ${r.prefix} 의 다음 홉을 읽지 못했습니다` }); break;
    }
    ecmp *= Math.min(vias.length, PATHS_MAX);
    const v = vias[0];
    const owners = v.ip ? idx.exact(v.ip).filter((o) => o.dev !== cur) : [];
    if (!owners.length) {
      // CVP 밖 다음 홉 — ARP 로 MAC 만 덧붙이고 끊는다
      const mac = v.ip && Array.isArray(d.arp) ? d.arp.find((x) => x.ip === v.ip)?.mac || null : null;
      gaps.push({ kind: 'outside', at: nm(cur), nh: v.ip || null, intf: v.intf || null, mac, reason: `다음 홉 ${v.ip || v.intf} 은(는) CVP 장비가 아닙니다(방화벽 · 라우터 · 다른 망) — 그 뒤는 알 수 없습니다` });
      break;
    }
    const next = owners[0];
    const vx = /^vxlan/i.test(String(v.intf || ''));
    body.push({ dev: cur, nextDev: next.dev, via: vx ? 'vxlan' : 'route', outIntf: v.intf || null, nh: v.ip, alt: vias.slice(1).map((x) => ({ ip: x.ip, intf: x.intf })) });
    if (next.vrf && next.vrf !== vrf && !vx) notes.push(`${nm(next.dev)} 에서 VRF 가 ${vrf} → ${next.vrf} 로 바뀝니다(다음 홉 주소의 VRF 기준 — 추정).`);
    vrf = vx ? vrf : (next.vrf || vrf);
    cur = next.dev;
  }
  // 조립: A 구간 + (장비 사이: 같은 링크면 한 칸 · VXLAN 이면 언더레이 최단 경로) + B 구간
  const mids = [];
  for (const s of body) {
    const seg = shortestPaths(g, s.dev, s.nextDev, { max: 1 })[0] || null;
    if (!seg) { gaps.push({ kind: 'no-link', at: `${nm(s.dev)} → ${nm(s.nextDev)}`, reason: `다음 홉 장비(${nm(s.nextDev)})로 가는 LLDP 링크를 찾지 못했습니다` }); break; }
    mids.push(seg.map((h, i, arr) => ({ ...h, hostname: nm(h.dev), role: i === 0 ? 'router' : i === arr.length - 1 ? (s.via === 'vxlan' ? 'vtep' : 'router') : 'underlay', via: s.via,
      ...(i === arr.length - 1 && s.alt.length ? { ecmpAlt: s.alt } : {}) })));
  }
  const heads = head.length ? head : [[{ dev: a.edge.dev, hostname: nm(a.edge.dev), role: 'edge-a', inPort: null, outPort: null }]];
  const midOk = mids.length === body.length;
  const paths = [];
  for (const h of heads.slice(0, PATHS_MAX)) {
    let p = h.map((x) => ({ ...x }));
    for (const m of mids) p = joinSeg(p, m);
    if (midOk && tail && tail.length) p = joinSeg(p, tail[0]);
    paths.push(p);
  }
  if (!midOk) tail = null;
  // B 쪽 구간(끊긴 경우) — B 의 게이트웨이에서 B 까지
  let bSide = null;
  if (!tail && b.edge) {
    const gwB = nearestOwner(g, b.edge.dev, bSub);
    if (gwB) bSide = l2(gwB.dev, b.edge.dev, 'gateway', 'edge-b')[0] || null;
  }
  if (ecmp > 1) notes.push(`경로 표의 같은 비용 갈래(ECMP) ${ecmp}개 가운데 첫 갈래를 그렸습니다 — 실제 패킷은 해시로 그중 하나를 지납니다.`);
  return finish({ status: gaps.length ? 'partial' : 'ok', mode: 'l3', paths: fixEnds(paths, a, b, { complete: !!tail }), gaps, steps, notes, ...(bSide ? { bSide } : {}), ecmp });
}

/** 끝 홉에 A · B 포트를 붙인다(가장자리 포트 = 들어온 포트 / 나간 포트). */
function fixEnds(paths, a, b, { complete = true } = {}) {
  return paths.map((p) => {
    if (!p.length) return p;
    const out = p.map((h) => ({ ...h }));
    out[0] = { ...out[0], inPort: a.edge.port, ...(out[0].role === 'edge-a' ? {} : { role: 'edge-a' }) };
    if (complete) { const l = out.length - 1; out[l] = { ...out[l], outPort: b.edge.port, role: out.length === 1 ? 'edge-ab' : 'edge-b' }; }
    return out;
  });
}

function finish(r) {
  const notes = [...(r.notes || [])];
  notes.push('STP 차단 · 정책 라우팅 · ACL 은 반영하지 않습니다. MLAG · 병렬 링크는 갈래로 보입니다.');
  return { ecmp: 1, ...r, notes };
}

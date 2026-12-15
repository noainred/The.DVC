/**
 * cvp/flow/pkt.js — 표본 패킷 머리 해석(순수, v3.62 ⑪ 트래픽 흐름).
 *
 * sFlow 의 raw packet header 레코드는 패킷 **앞부분만**(보통 128바이트) 싣는다 — 읽을 수 있는 데까지만 읽고,
 *   못 읽은 칸은 null 로 둔다(0 을 지어내지 않는다 — 저장소 규칙 '못 읽은 값은 0 이 아니다'. 포트 0 은 실제 값일 수 있다).
 *  - Ethernet II + VLAN 태그(802.1Q 0x8100 · 802.1ad 0x88a8 · 0x9100) 최대 2겹 — 바깥 VLAN 을 vlan 으로.
 *  - IPv4: IHL · 조각(offset≠0 이면 L4 머리가 없다 → frag:true · 포트 null).
 *  - IPv6: 확장 머리 0(hop-by-hop) · 43(routing) · 60(dest opts) · 44(fragment) 를 최대 4개 건너뜀. 잘리거나 더 많으면 proto · 포트 null.
 *  - TCP(6) · UDP(17) · SCTP(132) 포트. ICMP(1) · ICMPv6(58) 은 포트가 없다(type/code 를 포트 칸에 넣지 않는다 — 집계가 포트로 묶을 때 섞인다).
 *  - VXLAN(UDP 목적 4789): 스파인 · 언더레이 포트에서 표본된 패킷은 거의 다 VXLAN 이라 바깥 머리로는 VTEP 끼리의 대화만 보인다 —
 *    한 번만(depth 0) 안쪽 이더넷을 다시 해석해 **안쪽 값 + vni** 를 돌려준다. 안쪽을 못 읽으면 바깥 값(vni 없이).
 * 정규식을 쓰지 않는다(바이트 해석). Buffer 메서드는 범위 검사 뒤에만 부른다(경계를 넘으면 던진다 — 수신 경로는 외부 입력이다).
 */

const ETH_VLAN = new Set([0x8100, 0x88a8, 0x9100]);
const V6_EXT = new Set([0, 43, 60]);
const PORT_PROTOS = new Set([6, 17, 132]);
export const VXLAN_PORT = 4789;

const isBuf = (b) => Buffer.isBuffer(b) || b instanceof Uint8Array;
const u16 = (b, p) => (b[p] << 8) | b[p + 1];

/** IPv4 주소 글자(4바이트가 없으면 null). */
export function ipv4Str(buf, off) {
  if (!isBuf(buf) || !Number.isInteger(off) || off < 0 || off + 4 > buf.length) return null;
  return `${buf[off]}.${buf[off + 1]}.${buf[off + 2]}.${buf[off + 3]}`;
}

/** IPv6 주소 글자(RFC 5952 — 가장 긴 0 묶음(2개 이상)만 '::' · 같은 길이면 앞쪽 · 소문자 · IPv4-mapped 는 ::ffff:a.b.c.d). 16바이트가 없으면 null. */
export function ipv6Str(buf, off) {
  if (!isBuf(buf) || !Number.isInteger(off) || off < 0 || off + 16 > buf.length) return null;
  const g = [];
  for (let i = 0; i < 8; i++) g.push(u16(buf, off + 2 * i));
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) return `::ffff:${ipv4Str(buf, off + 12)}`;
  let bestS = -1; let bestL = 0; let s = -1; let l = 0;
  for (let i = 0; i < 8; i++) {
    if (g[i] === 0) {
      if (s < 0) { s = i; l = 1; } else l += 1;
      if (l > bestL) { bestL = l; bestS = s; }
    } else { s = -1; l = 0; }
  }
  const hex = (arr) => arr.map((x) => x.toString(16)).join(':');
  if (bestL < 2) return hex(g);
  return `${hex(g.slice(0, bestS))}::${hex(g.slice(bestS + bestL))}`;
}

/** L4 포트(읽을 수 있을 때만). */
function l4(buf, q, end, proto, out) {
  if (!PORT_PROTOS.has(proto)) return;
  if (q + 4 > end) return;
  out.sport = u16(buf, q);
  out.dport = u16(buf, q + 2);
}

/**
 * 이더넷 프레임 머리 해석.
 * @returns {{src:string|null, dst:string|null, proto:number|null, sport:number|null, dport:number|null, vlan:number|null, ipVer:4|6|null, etherType:number|null, vni?:number, frag?:true} | null}
 *   null = 이더넷 머리(14바이트)도 없음.
 */
export function parseFrame(buf, off = 0, len, { depth = 0 } = {}) {
  if (!isBuf(buf) || !Number.isInteger(off) || off < 0 || off > buf.length) return null;
  const want = Number.isInteger(len) && len >= 0 ? len : buf.length - off;
  const end = Math.min(buf.length, off + want);
  if (end - off < 14) return null;
  const out = { src: null, dst: null, proto: null, sport: null, dport: null, vlan: null, ipVer: null, etherType: null };
  let p = off + 12;
  let type = u16(buf, p); p += 2;
  for (let i = 0; i < 2 && ETH_VLAN.has(type); i++) {
    if (p + 4 > end) { out.etherType = null; return out; }
    if (out.vlan == null) out.vlan = u16(buf, p) & 0x0fff;
    type = u16(buf, p + 2); p += 4;
  }
  out.etherType = type;
  if (type === 0x0800) {
    if (p + 1 > end || (buf[p] >> 4) !== 4) return out;
    out.ipVer = 4;
    const ihl = (buf[p] & 0x0f) * 4;
    if (p + 20 > end || ihl < 20) return out;
    out.proto = buf[p + 9];
    out.src = ipv4Str(buf, p + 12);
    out.dst = ipv4Str(buf, p + 16);
    const fragOff = u16(buf, p + 6) & 0x1fff;
    if (fragOff !== 0) { out.frag = true; return out; }
    l4(buf, p + ihl, end, out.proto, out);
  } else if (type === 0x86dd) {
    if (p + 1 > end || (buf[p] >> 4) !== 6) return out;
    out.ipVer = 6;
    if (p + 40 > end) return out;
    out.src = ipv6Str(buf, p + 8);
    out.dst = ipv6Str(buf, p + 24);
    let nh = buf[p + 6];
    let q = p + 40;
    let hops = 0;
    while (V6_EXT.has(nh) || nh === 44) {
      if (++hops > 4) return out;           // 확장 머리가 너무 많다 — proto 를 모른다(null)
      if (nh === 44) {
        if (q + 8 > end) return out;
        const next = buf[q];
        const fo = u16(buf, q + 2) >> 3;
        q += 8; nh = next;
        if (fo !== 0) { out.proto = nh; out.frag = true; return out; }
      } else {
        if (q + 2 > end) return out;         // 잘린 확장 머리 — proto · 포트 null
        const next = buf[q];
        q += (buf[q + 1] + 1) * 8; nh = next;
        if (q > end) return out;
      }
    }
    out.proto = nh;
    l4(buf, q, end, out.proto, out);
  } else {
    return out;
  }
  // VXLAN — 한 번만 안쪽을 본다(안쪽 안의 VXLAN 은 풀지 않는다)
  if (depth === 0 && out.proto === 17 && out.dport === VXLAN_PORT) {
    const l4off = locateL4(buf, off, end);
    if (l4off != null) {
      const vx = l4off + 8;
      if (vx + 8 <= end && (buf[vx] & 0x08)) {
        const vni = (buf[vx + 4] << 16) | (buf[vx + 5] << 8) | buf[vx + 6];
        const inner = parseFrame(buf, vx + 8, end - (vx + 8), { depth: 1 });
        if (inner && inner.ipVer != null) return { ...inner, vni };
      }
    }
  }
  return out;
}

/** VXLAN 판정용 — 바깥 UDP 머리 위치를 다시 찾는다(parseFrame 이 이미 경계를 확인한 경로만 탄다). */
function locateL4(buf, off, end) {
  let p = off + 12;
  let type = u16(buf, p); p += 2;
  for (let i = 0; i < 2 && ETH_VLAN.has(type); i++) { if (p + 4 > end) return null; type = u16(buf, p + 2); p += 4; }
  if (type === 0x0800) { if (p + 20 > end) return null; return p + (buf[p] & 0x0f) * 4; }
  if (type === 0x86dd) {
    if (p + 40 > end) return null;
    let nh = buf[p + 6]; let q = p + 40; let hops = 0;
    while (V6_EXT.has(nh) || nh === 44) {
      if (++hops > 4 || q + 2 > end) return null;
      if (nh === 44) { if (q + 8 > end) return null; nh = buf[q]; q += 8; } else { const next = buf[q]; q += (buf[q + 1] + 1) * 8; nh = next; }
    }
    return q;
  }
  return null;
}

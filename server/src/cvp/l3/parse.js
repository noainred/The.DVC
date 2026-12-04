/**
 * cvp/l3/parse.js — ⑭ 경로 추적용 L3 자료 해석(순수, v3.62): 인터페이스 IP · 경로 표(+ FEC 다음 홉) · ARP.
 *
 * ⚠ CVP 텔레메트리 경로와 필드 이름은 EOS Sysdb/Smash 관용으로 **추정**했다 — 실장비로 확인하지 못했다(사용자 2026-12-01 선택
 *   '토폴로지 + 경로 표 새 수집' 의 전제 — 후보 경로 + 원문 표본(관리자) + 경로 탐색 표본으로 좁힌 뒤 굳힌다(v2.608 규약)).
 *   그래서 해석은 **모양으로** 찾는다: 어떤 깊이든 'a.b.c.d/n' 문자열 또는 {address, len} 객체 · IP 다음 홉(hop · nexthop · gateway) ·
 *   MAC(ethAddr · mac) 을 찾는다. 못 찾으면 null(못 읽음) — 0 개를 지어내지 않는다(빈 응답과 '읽었고 0' 을 가른다: 개체가 있는데 하나도 못 찾으면 null).
 *   IPv4 만 다룬다(IPv6 경로는 세고 버린다 — v6Skipped).
 *
 * 상한: 인터페이스 IP 1024 · 경로 8000(VRF 합) · ARP 4096 · 다음 홉 경로당 16. 넘으면 truncated 로 밝힌다.
 */
import { splitJsonStream, unwrap, updKey } from '../parse.js';
import { ipToNum, numToIp } from '../../util/ipv4.js';

export const IP_MAX = 1024;
export const ROUTE_MAX = 8000;
export const ARP_MAX = 4096;
export const VIA_MAX = 16;
const DEPTH_MAX = 6;
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const INTF = /^(ethernet|management|port-channel|vlan|loopback|vxlan|tunnel|et|ma|po|lo|vl)[\d/.:]*$/i;

/** 'a.b.c.d/n' → { ip, len, net } (net = 망 주소 수). 아니면 null. */
export function cidrOf(v) {
  if (typeof v === 'string') {
    const m = /^\s*(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})\s*$/.exec(v);
    if (!m) return null;
    const n = ipToNum(m[1]); const len = Number(m[2]);
    if (n == null || len > 32) return null;
    return { ip: numToIp(n), len, net: netOf(n, len) };
  }
  if (isObj(v)) {
    const a = ipStr(v.address ?? v.addr ?? v.ip ?? v.ipAddr);
    const l = Number(v.len ?? v.maskLen ?? v.prefixLen ?? v.mask_len);
    if (a && Number.isInteger(l) && l >= 0 && l <= 32) return { ip: a, len: l, net: netOf(ipToNum(a), l) };
  }
  return null;
}
export const netOf = (n, len) => (len === 0 ? 0 : ((n & ((0xffffffff << (32 - len)) >>> 0)) >>> 0));
/** IPv4 글자(정규형) — 아니면 null. {value} · {address} 감싼 것도 벗긴다. */
export function ipStr(v) {
  const x = isObj(v) ? (v.value ?? v.address ?? v.addr ?? v.ip) : v;
  if (typeof x !== 'string') return null;
  const n = ipToNum(x.trim());
  return n == null || numToIp(n) !== x.trim() ? null : numToIp(n);
}
const looksV6Prefix = (s) => typeof s === 'string' && /^[0-9a-f:]+\/\d{1,3}$/i.test(s) && s.includes(':');
const macOf = (v) => { const h = String(isObj(v) ? (v.value ?? '') : (v ?? '')).toLowerCase().slice(0, 64).replace(/[^0-9a-f]/g, ''); return h.length === 12 ? h : null; };

/** 응답 → [{ key, val }] 원 개체(평면화하지 않는다 — 다음 홉 배열을 살린다). 알림 형식 · 평범한 맵 모두. */
export function rawEntities(text) {
  const { values } = splitJsonStream(text);
  const out = [];
  let any = false;
  for (const v of values) {
    if (isObj(v) && Array.isArray(v.notifications)) {
      for (const n of v.notifications) {
        if (!isObj(n) || !isObj(n.updates)) continue;
        const segs = typeof n.path === 'string' ? n.path.split('/').filter(Boolean) : Array.isArray(n.path_elements) ? n.path_elements.map(String) : [];
        for (const [k, u] of Object.entries(n.updates)) {
          any = true;
          const raw = isObj(u) && Object.hasOwn(u, 'value') ? u.value : u;
          const val = unwrap(raw);
          const keyRaw = isObj(u) && Object.hasOwn(u, 'key') ? u.key : k;
          out.push({ key: typeof keyRaw === 'string' || typeof keyRaw === 'number' ? String(keyRaw) : updKey(u, k), keyObj: isObj(keyRaw) ? keyRaw : null, val, path: segs });
          if (out.length >= 50_000) return { list: out, any };
        }
      }
    } else if (isObj(v)) {
      for (const [k, x] of Object.entries(v)) { any = true; out.push({ key: k, keyObj: null, val: unwrap(x), path: [] }); if (out.length >= 50_000) break; }
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => { any = true; out.push({ key: String(i), keyObj: null, val: unwrap(x), path: [] }); });
    }
  }
  return { list: out, any };
}

/** 객체 안을 훑어 (경로, 값) 쌍을 부른다(깊이 · 개수 상한). */
function walk(v, fn, path = [], depth = 0, budget = { n: 4000 }) {
  if (budget.n-- <= 0 || depth > DEPTH_MAX) return;
  if (Array.isArray(v)) { v.forEach((x, i) => walk(unwrap(x), fn, [...path, String(i)], depth + 1, budget)); return; }
  if (isObj(v)) {
    if (fn(path, v) === false) return;
    for (const [k, x] of Object.entries(v)) walk(unwrap(x), fn, [...path, k], depth + 1, budget);
    return;
  }
  fn(path, v);
}
const lastOf = (p) => String(p[p.length - 1] ?? '').toLowerCase();

/**
 * 인터페이스 IP — [{ intf, ip, len, vrf, virtual }] | null.
 * 개체 이름(또는 intfId 필드)이 인터페이스 이름 · 값 안 어디든 주소/접두 · 'virtual' 이 들어간 칸은 가상(VARP · anycast 게이트웨이).
 */
export function parseIpIntf(text) {
  const { list, any } = rawEntities(text);
  if (!any) return { ips: null };
  const out = []; let truncated = 0;
  for (const e of list) {
    const val = e.val;
    let intf = INTF.test(e.key) ? e.key : null;
    let vrf = null;
    const found = [];
    walk(val, (p, x) => {
      const k = lastOf(p);
      if (!intf && (k === 'intfid' || k === 'intf' || k === 'name') && typeof x === 'string' && INTF.test(x)) intf = x;
      if ((k === 'vrf' || k === 'vrfname') && typeof x === 'string' && x.length <= 64) vrf = x;
      if (isObj(x) || typeof x === 'string') {
        const c = cidrOf(x);
        if (c && c.len < 32 + 1) { found.push({ ...c, virtual: p.some((s) => /virtual/i.test(String(s))) }); return false; }
      }
      return undefined;
    });
    if (!intf || !found.length) continue;
    for (const f of found) {
      if (out.length >= IP_MAX) { truncated++; continue; }
      if (f.ip === '0.0.0.0') continue;
      out.push({ intf, ip: f.ip, len: f.len, vrf: vrf || 'default', virtual: f.virtual });
    }
  }
  if (!out.length && list.length) return { ips: null, unread: true };
  return { ips: dedupe(out, (x) => `${x.intf}|${x.ip}|${x.len}|${x.virtual}`), truncated };
}

/**
 * 경로 표 — [{ vrf, prefix, len, net, type, fec, vias:[{ip, intf}] }] | null. vrf 는 호출부가 준다(경로 조각) · 없으면 'default'.
 * 접두는 개체 키 · keyObj · 값의 prefix/key 칸 순으로 찾는다. 다음 홉은 값 안의 hop · nexthop · gateway(+ 같은 조각의 intf).
 */
export function parseRoutes(text, { vrf = 'default' } = {}) {
  const { list, any } = rawEntities(text);
  if (!any) return { routes: null };
  const out = []; let truncated = 0; let v6Skipped = 0;
  for (const e of list) {
    if (looksV6Prefix(e.key)) { v6Skipped++; continue; }
    const pre = cidrOf(e.key) || (e.keyObj && (cidrOf(e.keyObj) || cidrOf(e.keyObj.prefix))) || (isObj(e.val) && (cidrOf(e.val.prefix) || cidrOf(e.val.key) || cidrOf(e.val.routeKey?.prefix)));
    if (!pre) continue;
    const val = isObj(e.val) ? e.val : {};
    const type = typeof (val.routeType ?? val.type ?? val.protocol) === 'string' ? String(val.routeType ?? val.type ?? val.protocol).slice(0, 32) : null;
    const fecRaw = val.fecId ?? val.fec ?? val.fecid;
    const fec = fecRaw == null ? null : String(isObj(fecRaw) ? (fecRaw.value ?? fecRaw.id ?? '') : fecRaw).slice(0, 40) || null;
    if (out.length >= ROUTE_MAX) { truncated++; continue; }   // 상한 뒤에는 다음 홉을 풀지 않는다(세기만 — 점검 반영)
    const vias = viasOf(val);
    out.push({ vrf, prefix: `${numToIp(pre.net)}/${pre.len}`, len: pre.len, net: pre.net, type, fec, vias });
  }
  if (!out.length && list.length && !v6Skipped) return { routes: null, unread: true };
  return { routes: out, truncated, v6Skipped };
}

/** 값 안의 다음 홉들(순수) — hop/nexthop/gateway 가 있는 조각마다 { ip, intf }. */
export function viasOf(val) {
  const vias = [];
  walk(val, (p, x) => {
    if (!isObj(x)) return undefined;
    const ip0 = ipStr(x.hop ?? x.nexthop ?? x.nextHop ?? x.gateway ?? x.nexthopAddr);
    const ip = ip0 === '0.0.0.0' ? null : ip0;   // 직접 연결 경로의 0.0.0.0 은 다음 홉 주소가 아니다(점검 반영 — 0.0.0.0 주인 찾기 방지)
    const hasHopKey = ip0 != null;
    const intfRaw = x.intfId ?? x.intf ?? x.interface ?? x.egressIntf;
    const intf = typeof intfRaw === 'string' && intfRaw.length <= 64 ? intfRaw : (isObj(intfRaw) && typeof intfRaw.value === 'string' ? intfRaw.value : null);
    if (ip || (intf && INTF.test(intf) && (hasHopKey || p.some((s) => /via|hop/i.test(String(s)))))) {
      if (vias.length < VIA_MAX) vias.push({ ip: ip || null, intf: intf || null });
      return false;
    }
    return undefined;
  });
  return dedupe(vias, (v) => `${v.ip}|${v.intf}`);
}

/** FEC 표 — Map(fecId → vias) | null. */
export function parseFec(text) {
  const { list, any } = rawEntities(text);
  if (!any) return { fec: null };
  const m = new Map();
  for (const e of list) {
    const vias = viasOf(e.val);
    if (!vias.length) continue;
    const id = String(isObj(e.val) && (e.val.fecId ?? e.val.id) != null ? (e.val.fecId ?? e.val.id) : e.key).slice(0, 40);
    if (m.size >= ROUTE_MAX) break;
    m.set(id, vias);
  }
  if (!m.size && list.length) return { fec: null, unread: true };
  return { fec: m };
}

/** ARP — [{ ip, mac, intf, vrf }] | null. 값 안에서 IP 와 MAC 이 함께 있는 조각마다 한 줄. */
export function parseArp(text) {
  const { list, any } = rawEntities(text);
  if (!any) return { arp: null };
  const out = []; let truncated = 0;
  for (const e of list) {
    let hit = false;
    walk({ k: e.key, ko: e.keyObj, v: e.val }, (p, x) => {
      if (!isObj(x)) return undefined;
      const mac = macOf(x.ethAddr ?? x.mac ?? x.macAddr ?? x.hwAddr);
      const ip = ipStr(x.addr ?? x.ipAddr ?? x.ip ?? x.address ?? x.key) || ipStr(e.keyObj?.addr) || ipStr(e.key);
      if (!mac || !ip) return undefined;
      const intfRaw = x.intfId ?? x.intf ?? x.interface ?? e.keyObj?.intfId;
      if (out.length >= ARP_MAX) { truncated++; } else {
        out.push({ ip, mac, intf: typeof intfRaw === 'string' ? intfRaw.slice(0, 64) : null, vrf: typeof x.vrf === 'string' ? x.vrf.slice(0, 64) : 'default' });
      }
      hit = true;
      return false;
    });
    void hit;
  }
  if (!out.length && list.length) return { arp: null, unread: true };
  return { arp: dedupe(out, (a) => `${a.vrf}|${a.ip}`), truncated };
}

function dedupe(list, keyOf) {
  const seen = new Set(); const out = [];
  for (const x of list) { const k = keyOf(x); if (seen.has(k)) continue; seen.add(k); out.push(x); }
  return out;
}

/** FEC 로 다음 홉 채우기(순수) — 경로에 다음 홉이 없고 FEC 번호만 있으면 FEC 표의 것을 쓴다. */
export function resolveFec(routes, fec) {
  if (!Array.isArray(routes) || !(fec instanceof Map) || !fec.size) return routes;
  return routes.map((r) => (r.vias.length || !r.fec || !fec.has(r.fec) ? r : { ...r, vias: fec.get(r.fec) }));
}

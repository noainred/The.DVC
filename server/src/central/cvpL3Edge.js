/**
 * central/cvpL3Edge.js — 엣지가 보낸 ⑭ L3 자료(인터페이스 IP · 경로 표 · ARP) 수신 정제 · 적재(v3.62 · 점검 반영 재설계).
 *
 * 규약(cvpEdge.js · cvpCfgEdge.js 와 같다): 인증된 agent · **위임된 CVP 의 장비만**(뺀 개수를 밝힌다) · **그 엣지가 장비 레코드로 보고한 장비만**
 *   (점검 보안 F6 — saveL2 requireDevice 와 같은 규약: 목록에 없는 키가 무한히 쌓이지 않게 · 장비 정리가 L3 도 지우게) · 아는 필드만 · 상한 ·
 *   주소는 정규형 IPv4 만 · MAC 12자 · 인터페이스 이름 글자 모양 · 시각은 수신 시각으로 자른다.
 *   배열이 아닌 칸(null)은 '못 읽음' 으로 넘기고(이전 값 유지 · 실패 시각만), 없으면(undefined) 건드리지 않는다 — 엣지는 **바뀐 종류만** 싣는다.
 *   beat(살아 있음 — 내용이 그대로인 장비)는 종류별 해시가 저장분과 같을 때만 시각을 올리고, 다르면 need(엣지가 다음에 그 장비를 통째로 보낸다).
 *   응답의 saved.l3 = { acks:[{cvpId,key,hashes}], need:[{cvpId,key}] } — 엣지는 acks 만 '보냄' 으로 치고 need 는 보낸 표시를 지운다.
 */
import { numOrNull } from '../util/numOrNull.js';
import { capStr } from '../util/capStr.js';
import { createYielder } from '../util/timeSlice.js';
import { ipToNum, numToIp } from '../util/ipv4.js';
import { IP_MAX, ROUTE_MAX, ARP_MAX, VIA_MAX, netOf } from '../cvp/l3/parse.js';
import * as store from '../cvp/l3/store.js';

export const DEVICES_MAX = 64;
const CLOCK_TOLERANCE_MS = 5_000;
const KINDS = store.KINDS;
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const INTF = /^[A-Za-z][A-Za-z0-9/.:_-]{0,63}$/;
const NAME = /^[A-Za-z0-9_.:-]{1,64}$/;
const HASH = /^[0-9a-f]{24}$/;
const ip4 = (v) => { if (typeof v !== 'string') return null; const n = ipToNum(v); return n != null && numToIp(n) === v ? v : null; };
const intfOf = (v) => (typeof v === 'string' && INTF.test(v) ? v : null);
const lenOf = (v) => { const n = numOrNull(v); return n != null && Number.isInteger(n) && n >= 0 && n <= 32 ? n : null; };

function cleanIps(list, dropped) {
  if (list === null) return null;
  if (!Array.isArray(list)) return undefined;
  const out = [];
  for (const x of list.slice(0, IP_MAX)) {
    const ip = ip4(x?.ip); const len = lenOf(x?.len); const intf = intfOf(x?.intf);
    if (!ip || len == null || !intf) { dropped.badIp = (dropped.badIp || 0) + 1; continue; }
    out.push({ intf, ip, len, net: netOf(ipToNum(ip), len), vrf: typeof x.vrf === 'string' && NAME.test(x.vrf) ? x.vrf : 'default', virtual: x.virtual === true });
  }
  if (list.length > IP_MAX) dropped.ipsCapped = (dropped.ipsCapped || 0) + (list.length - IP_MAX);
  return out;
}
function cleanRoutes(list, dropped) {
  if (list === null) return null;
  if (!Array.isArray(list)) return undefined;
  const out = [];
  for (const x of list.slice(0, ROUTE_MAX)) {
    const m = typeof x?.prefix === 'string' ? /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(x.prefix) : null;
    const base = m ? ip4(m[1]) : null; const len = m ? lenOf(m[2]) : null;
    if (!base || len == null) { dropped.badRoute = (dropped.badRoute || 0) + 1; continue; }
    const net = netOf(ipToNum(base), len);
    const vias = (Array.isArray(x.vias) ? x.vias : []).slice(0, VIA_MAX).map((v) => { const a = ip4(v?.ip); return { ip: a === '0.0.0.0' ? null : a, intf: intfOf(v?.intf) }; })
      .filter((v) => v.ip || v.intf);
    out.push({ vrf: typeof x.vrf === 'string' && NAME.test(x.vrf) ? x.vrf : 'default', prefix: `${numToIp(net)}/${len}`, len, net,
      type: typeof x.type === 'string' ? capStr(x.type, 32) : null, fec: typeof x.fec === 'string' ? capStr(x.fec, 40) : null, vias });
  }
  if (list.length > ROUTE_MAX) dropped.routesCapped = (dropped.routesCapped || 0) + (list.length - ROUTE_MAX);
  return out;
}
function cleanArp(list, dropped) {
  if (list === null) return null;
  if (!Array.isArray(list)) return undefined;
  const out = [];
  for (const x of list.slice(0, ARP_MAX)) {
    const ip = ip4(x?.ip); const mac = typeof x?.mac === 'string' && /^[0-9a-f]{12}$/.test(x.mac) ? x.mac : null;
    if (!ip || !mac) { dropped.badArp = (dropped.badArp || 0) + 1; continue; }
    out.push({ ip, mac, intf: intfOf(x.intf), vrf: typeof x.vrf === 'string' && NAME.test(x.vrf) ? x.vrf : 'default' });
  }
  if (list.length > ARP_MAX) dropped.arpCapped = (dropped.arpCapped || 0) + (list.length - ARP_MAX);
  return out;
}
const timesOf = (o, now) => {
  if (!isObj(o)) return undefined;
  const out = {};
  for (const k of KINDS) { const n = numOrNull(o[k]); out[k] = n != null && n > 0 ? Math.min(n, now + CLOCK_TOLERANCE_MS) : null; }
  return out;
};
const hashesOf = (o) => {
  if (!isObj(o)) return null;
  const out = {};
  for (const k of KINDS) out[k] = typeof o[k] === 'string' && HASH.test(o[k]) ? o[k] : null;
  return out;
};

/** 장비 하나 정제(순수). 버리면 null. beat 는 { beat:true, cvpId, key, hashes, at, failAt }. */
export function cleanL3Device(x, owned, { now = Date.now(), dropped = {} } = {}) {
  if (!isObj(x)) return null;
  if (typeof x.cvpId !== 'string' || !owned.has(x.cvpId)) { dropped.notOwned = (dropped.notOwned || 0) + 1; return null; }
  if (typeof x.key !== 'string' || !x.key || x.key.length > 200 || ['__proto__', 'constructor', 'prototype'].includes(x.key)) { dropped.shape = (dropped.shape || 0) + 1; return null; }
  const hashes = hashesOf(x.hashes);
  const at = timesOf(x.at, now); const failAt = timesOf(x.failAt, now);
  if (x.beat === true) {
    if (!hashes) { dropped.shape = (dropped.shape || 0) + 1; return null; }
    return { beat: true, cvpId: x.cvpId, key: x.key, hashes, at: at || {}, failAt: failAt || {} };
  }
  const ts = numOrNull(x.ts);
  const t = {};
  if (isObj(x.truncated)) for (const k of [...KINDS, 'vrfs', 'vrfsUnread']) { const n = numOrNull(x.truncated[k]); if (n != null && n > 0) t[k] = Math.min(Math.floor(n), 1e7); }
  return {
    cvpId: x.cvpId, key: x.key, hashes, hostname: typeof x.hostname === 'string' ? capStr(x.hostname, 200) : undefined, ...(x.full === true ? { full: true } : {}),
    ts: ts == null || ts <= 0 ? now : Math.min(ts, now + CLOCK_TOLERANCE_MS),
    ...(at ? { atOf: at } : {}), ...(failAt ? { failOf: failAt } : {}),
    ips: cleanIps(x.ips, dropped), routes: cleanRoutes(x.routes, dropped), arp: cleanArp(x.arp, dropped), ...(Object.keys(t).length ? { truncated: t } : {}),
  };
}

/**
 * 정제 + 적재. deviceKeysOf(cvpId) → Set | null(못 읽음 — 이번에는 받지 않는다) — 장비 레코드로 보고된 장비만 받는다.
 * @returns {Promise<{ ok:boolean, acks:Array<{cvpId,key,hashes}>, need:Array<{cvpId,key}>, dropped:object, unavailable?:boolean }>}
 */
export async function importEdgeL3(agent, body, owned, { now = Date.now(), deviceKeysOf = null } = {}) {
  const dropped = {};
  const list = Array.isArray(body?.devices) ? body.devices : [];
  if (list.length > DEVICES_MAX) dropped.devicesCapped = list.length - DEVICES_MAX;
  const acks = []; const need = []; const y = createYielder(15);
  const keysCache = new Map();
  const knownKeys = async (cvpId) => {
    if (!deviceKeysOf) return null;
    if (!keysCache.has(cvpId)) keysCache.set(cvpId, await deviceKeysOf(cvpId));
    return keysCache.get(cvpId);
  };
  for (const x of list.slice(0, DEVICES_MAX)) {
    await y();
    const c = cleanL3Device(x, owned, { now, dropped });
    if (!c) continue;
    if (deviceKeysOf) {
      const keys = await knownKeys(c.cvpId);
      if (keys == null) { dropped.deviceListUnreadable = (dropped.deviceListUnreadable || 0) + 1; continue; }
      if (!keys.has(c.key)) { dropped.unknownDevice = (dropped.unknownDevice || 0) + 1; continue; }
    }
    if (c.beat) {
      const r = await store.beatL3(agent, c.cvpId, c, { now });
      if (r.unavailable) return { ok: false, acks, need, dropped, unavailable: true };
      if (r.need) need.push({ cvpId: c.cvpId, key: c.key });
      else acks.push({ cvpId: c.cvpId, key: c.key, hashes: c.hashes });
      continue;
    }
    const r = await store.saveL3(agent, c.cvpId, [c], { now });
    if (r.unavailable) return { ok: false, acks, need, dropped, unavailable: true };
    // 적재 뒤 중앙 해시가 엣지가 말한 해시와 종류마다 같아야 '받음' — 싣지 않은 종류(엣지는 보냈다고 믿는다)가 중앙에 없거나 다르면 need(통째로 다시)
    const got = r.stored?.[0]?.hashes || {};
    if (!c.hashes) need.push({ cvpId: c.cvpId, key: c.key });
    else if (KINDS.every((k) => (c.hashes[k] ?? null) === (got[k] ?? null))) acks.push({ cvpId: c.cvpId, key: c.key, hashes: c.hashes });
    else need.push({ cvpId: c.cvpId, key: c.key });
  }
  return { ok: true, acks, need, dropped };
}

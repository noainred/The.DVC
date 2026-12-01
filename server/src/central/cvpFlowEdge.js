/**
 * central/cvpFlowEdge.js — 엣지가 보낸 ⑪ 트래픽 흐름 요약(구간 상위 N · 장비 상태 · 수신기 상태) 수신 정제 · 적재(v3.62).
 *
 * 수신 규약(cvpEdge.js · cvpCfgEdge.js 와 같다):
 *  - 저장 키는 **인증된 agent**(라우트가 정한다). 그 엣지에 위임된 CVP 가 없으면 받지 않는다(라우트 noDelegation).
 *    장비 상태의 cvpId 는 위임된 것만 남긴다(아니면 장비 잇기를 지운다 — 남의 CVP 이름을 붙이지 않게).
 *  - 원소는 객체만 · 아는 필드만 · 상한(조용한 상한 금지 — 뺀 개수를 dropped 로 밝힌다). 문자열 수치는 수로 · 음수 · 비유한 수는 0.
 *  - 구간 시각(ts)은 해상도 경계에 맞아야 하고 **수신 시각보다 미래면 버린다**(엣지 시계가 앞서도 미래 구간을 만들지 않는다) · 보존보다 오래된 것도 버린다.
 *  - 키(k)는 차원마다 모양을 본다(주소 · 포트 · 장비|ifIndex 글자만) — 화면에 그대로 나가는 글자라 모양 밖 글자는 버린다.
 *  - 응답의 saved.flow.keys = 받은 구간 [{res, ts}] — 엣지는 이것만 '보냄' 으로 친다(구버전 중앙은 이 칸이 없다).
 */
import { numOrNull } from '../util/numOrNull.js';
import { capStr } from '../util/capStr.js';
import { createYielder } from '../util/timeSlice.js';
import { DIMS, TOP_NODE, TOP_FINE_CENTRAL } from '../cvp/flow/agg.js';
import * as store from '../cvp/flow/store.js';
import { loadFlowSettings } from '../cvp/flow/settings.js';

export const BUCKETS_MAX = 300;
export const EXPORTERS_MAX = 1024;
export const LANES_MAX = 512;
const CLOCK_TOLERANCE_MS = 5_000;
const AGE_MAX_MS = 400 * 86_400_000;
const NUM_MAX = 1e16;   // 구간 하나의 바이트 상한(400Gbps × 1시간 × 장비 수백 대보다 넉넉히 — 비정상 값이 몫을 깨지 않게)
const PROTOS = new Set(['sflow', 'ipfix', 'nfv9']);
const SOCK_STATES = new Set(['listening', 'opening', 'error', 'off']);
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
/** 0 이상 유한 수(상한) — 못 읽으면 0(합계 칸 — 없는 값은 더하지 않는다는 뜻). */
const n0 = (v) => { const n = numOrNull(v); return n == null || n < 0 ? 0 : Math.min(n, NUM_MAX); };
const intOrNull = (v) => { const n = numOrNull(v); return n != null && Number.isInteger(n) && n > 0 && n <= 1e9 ? n : null; };
const tOrNull = (v, now) => { const n = numOrNull(v); return n == null || n <= 0 ? null : Math.min(n, now + CLOCK_TOLERANCE_MS); };

/** 주소 글자(IPv4 · IPv6) — 모양만. */
const ADDR = /^[0-9a-f.:]{2,45}$/i;
const PORTSTR = /^\d{0,5}$/;
const PROTO = /^\d{0,3}$/;
/** 차원 키 모양 검사(순수 — 시험 대조). */
export function keyOk(dim, k) {
  if (typeof k !== 'string' || !k || k.length > 160) return false;
  if (dim === 'src' || dim === 'dst') return ADDR.test(k);
  if (dim === 'app') { const [p, s, x] = k.split('|'); return x === undefined && PROTO.test(p ?? '') && PORTSTR.test(s ?? ''); }
  if (dim === 'iface') { const [e, i, x] = k.split('|'); return x === undefined && ADDR.test(e ?? '') && /^\d{1,10}$/.test(i ?? ''); }
  if (dim === 'conv') {
    const [ends, p, s, x] = k.split('|');
    if (x !== undefined || !PROTO.test(p ?? '') || !PORTSTR.test(s ?? '')) return false;
    const [a, b, y] = String(ends).split('>');
    return y === undefined && ADDR.test(a ?? '') && ADDR.test(b ?? '');
  }
  return false;
}

function cleanTops(tops, res, dropped) {
  const out = {};
  if (!isObj(tops)) return out;
  const caps = res === store.RES.fine ? TOP_FINE_CENTRAL : TOP_NODE;
  for (const dim of DIMS) {
    const list = Array.isArray(tops[dim]) ? tops[dim] : [];
    const cap = caps[dim] ?? 0;
    if (list.length > cap) dropped.topsCapped = (dropped.topsCapped || 0) + (list.length - cap);
    const keep = [];
    for (const x of list.slice(0, cap)) {
      if (!Array.isArray(x) || !keyOk(dim, x[0])) { dropped.badKey = (dropped.badKey || 0) + 1; continue; }
      keep.push([x[0].toLowerCase(), n0(x[1]), n0(x[2])]);
    }
    out[dim] = keep;
  }
  return out;
}
function cleanOther(o) {
  const out = {};
  if (!isObj(o)) return out;
  for (const dim of DIMS) if (o[dim] != null) out[dim] = n0(o[dim]);
  return out;
}
function cleanLane(l, { withTops = false, res = 0, dropped }) {
  if (!isObj(l)) return null;
  const ex = typeof l.exporter === 'string' ? l.exporter.toLowerCase() : '';
  if (ex && !ADDR.test(ex)) return null;
  return {
    exporter: ex, bytes: n0(l.bytes), pkts: n0(l.pkts), samples: Math.floor(n0(l.samples)), unparsed: n0(l.unparsed), unscaled: n0(l.unscaled),
    unscaledSamples: Math.floor(n0(l.unscaledSamples)), dup: n0(l.dup), overflow: Math.floor(n0(l.overflow)), other: cleanOther(l.other),
    rateMin: intOrNull(l.rateMin), rateMax: intOrNull(l.rateMax), ...(withTops ? { tops: cleanTops(l.tops, res, dropped) } : {}),
    ...(withTops ? { assumed: n0(l.assumed), dropped: Math.floor(n0(l.dropped)), bad: Math.floor(n0(l.bad)) } : {}),
  };
}

/** 영구히 받지 않는 사유(엣지가 다시 보내도 같다 — 엣지에 dropKeys 로 알려 '보냄' 으로 치게 한다). 'future' 는 시계가 따라오면 받는다(영구 아님). */
export const PERMANENT_DROPS = new Set(['res', 'ts', 'old', 'shape', 'inconsistent']);
/** 구간 하나 정제(순수). 버리면 { drop: 사유 }. keep = { fineMs, hourMs } 보존(그보다 오래된 구간은 'old' — 하루 묶음을 부분 값으로 덮지 않게 · 점검 F9 · F11). */
export function cleanBucket(b, { now = Date.now(), dropped = {}, keep = null } = {}) {
  if (!isObj(b)) return { drop: 'shape' };
  const res = numOrNull(b.res);
  if (res !== store.RES.fine && res !== store.RES.hour) return { drop: 'res' };
  const ts = numOrNull(b.ts);
  if (ts == null || !Number.isInteger(ts) || ts % (res * 1000) !== 0) return { drop: 'ts' };
  if (ts > now + CLOCK_TOLERANCE_MS) return { drop: 'future' };
  if (ts < now - AGE_MAX_MS) return { drop: 'old' };
  if (keep && ts < now - (res === store.RES.fine ? keep.fineMs : keep.hourMs)) return { drop: 'old' };
  const node = cleanLane({ ...(isObj(b.node) ? b.node : {}), exporter: '' }, { withTops: true, res, dropped });
  if (!node) return { drop: 'shape' };
  const lanesIn = Array.isArray(b.exporters) ? b.exporters : [];
  if (lanesIn.length > LANES_MAX) dropped.lanesCapped = (dropped.lanesCapped || 0) + (lanesIn.length - LANES_MAX);
  const exporters = [];
  const seen = new Set();
  for (const l of lanesIn.slice(0, LANES_MAX)) {
    const c = cleanLane(l, { dropped });
    if (!c || !c.exporter || seen.has(c.exporter)) { dropped.badLane = (dropped.badLane || 0) + 1; continue; }
    seen.add(c.exporter);
    exporters.push(c);
  }
  // 정합(점검 반증 F6): 차원마다 상위 합이 합계를 넘거나 dup 이 합계를 넘으면 고장 · 변조된 구간이다 — 받지 않는다(몫이 500% 가 됐다)
  for (const dim of DIMS) {
    const sum = (node.tops[dim] || []).reduce((a, x) => a + x[1], 0);
    if (sum > node.bytes * 1.001 + 1) return { drop: 'inconsistent' };
  }
  if (node.dup > node.bytes * 1.001 + 1) return { drop: 'inconsistent' };
  if (node.assumed > node.bytes * 1.001 + 1) return { drop: 'inconsistent' };   // 가정 비율로 보정한 양은 합계의 일부다
  const cover = numOrNull(b.coverMs);
  return { res, ts, node, exporters, throttled: Math.floor(n0(b.throttled)), partial: b.partial === true, coverMs: cover == null ? null : Math.max(0, Math.min(cover, res * 1000)) };
}

/** 장비 상태 한 줄 정제(순수). owned = 위임된 CVP id 집합. */
export function cleanExporter(x, owned, now = Date.now()) {
  if (!isObj(x)) return null;
  const ex = typeof x.exporter === 'string' ? x.exporter.toLowerCase() : '';
  if (!ex || !ADDR.test(ex)) return null;
  const proto = typeof x.proto === 'string' && PROTOS.has(x.proto) ? x.proto : null;
  if (!proto) return null;
  const mine = typeof x.cvpId === 'string' && owned.has(x.cvpId);
  return {
    exporter: ex, proto, cvpId: mine ? x.cvpId : null, key: mine && typeof x.key === 'string' ? x.key.slice(0, 200) : null,
    hostname: mine && typeof x.hostname === 'string' ? capStr(x.hostname, 200) : null,
    firstAt: tOrNull(x.firstAt, now), lastAt: tOrNull(x.lastAt, now),
    datagrams: Math.floor(n0(x.datagrams)), records: Math.floor(n0(x.records)), seqLost: Math.floor(n0(x.seqLost)), rateLast: intOrNull(x.rateLast),
    unscaled: x.unscaled === true, rateFromSetting: x.rateFromSetting === true, noTemplate: Math.floor(n0(x.noTemplate)), bad: Math.floor(n0(x.bad)), dropped: Math.floor(n0(x.dropped)),
  };
}

/** 수신기 상태 정제(순수) — 화면에 그대로 나가는 칸만. 버린 송신원 주소는 모양을 보고 16개까지. */
export function cleanReceiver(r, now = Date.now()) {
  if (!isObj(r)) return null;
  const sock = (s) => (isObj(s) ? {
    port: intOrNull(s.port), state: SOCK_STATES.has(s.state) ? s.state : 'off', err: typeof s.err === 'string' ? capStr(s.err, 200) : null,
    since: tOrNull(s.since, now), datagrams: Math.floor(n0(s.datagrams)),
  } : null);
  const rejected = (Array.isArray(r.rejected) ? r.rejected : []).slice(0, 16).filter((x) => isObj(x) && typeof x.addr === 'string' && ADDR.test(x.addr))
    .map((x) => ({ addr: x.addr.toLowerCase(), n: Math.floor(n0(x.n)), lastAt: tOrNull(x.lastAt, now), proto: typeof x.proto === 'string' && ['sflow', 'ipfix'].includes(x.proto) ? x.proto : null }));
  return {
    enabled: r.enabled === true, hasCvps: r.hasCvps === true, active: r.active === true, budgetThrottled: Math.floor(n0(r.budgetThrottled)),
    startedAt: tOrNull(r.startedAt, now), sockets: { sflow: sock(r.sockets?.sflow), ipfix: sock(r.sockets?.ipfix) },
    allowDevices: Math.floor(n0(r.allowDevices)), extraSources: Math.floor(n0(r.extraSources)), maxPps: intOrNull(r.maxPps),
    throttledTotal: Math.floor(n0(r.throttledTotal)), rejectedSources: Math.floor(n0(r.rejectedSources)), rejected, receivedAt: now,
  };
}

/**
 * 본문 정제 + 적재. owned = 이 엣지에 위임된 CVP id 집합(장비 잇기 검사).
 * @returns {Promise<{ ok:boolean, keys:Array<{res:number,ts:number}>, dropKeys:Array<{res:number,ts:number}>, exporters:number, dropped:object, unavailable?:boolean }>}
 */
export async function importEdgeFlow(agent, body, owned, { now = Date.now() } = {}) {
  const dropped = {};
  const bump = (k, n = 1) => { dropped[k] = (dropped[k] || 0) + n; };
  const bIn = Array.isArray(body?.buckets) ? body.buckets : [];
  if (bIn.length > BUCKETS_MAX) bump('bucketsCapped', bIn.length - BUCKETS_MAX);
  const keys = []; const dropKeys = []; let unavailable = false;
  const y = createYielder(15);
  const st = loadFlowSettings();
  const keep = { fineMs: st.fineHours * 3600_000 * 2, hourMs: st.centralHourlyDays * 86_400_000 };
  for (const x of bIn.slice(0, BUCKETS_MAX)) {
    await y();
    const c = cleanBucket(x, { now, dropped, keep });
    if (c.drop) {
      bump(c.drop);
      const r = numOrNull(x?.res); const t = numOrNull(x?.ts);
      if (PERMANENT_DROPS.has(c.drop) && Number.isInteger(r) && Number.isInteger(t)) dropKeys.push({ res: r, ts: t });
      continue;
    }
    const r = await store.writeBucket({ agent, ...c, pushed: true, dirty: true, at: now });
    if (r.unavailable) { unavailable = true; break; }
    keys.push({ res: c.res, ts: c.ts });
  }
  let exporters = 0;
  if (!unavailable && Array.isArray(body?.exporters)) {
    if (body.exporters.length > EXPORTERS_MAX) bump('exportersCapped', body.exporters.length - EXPORTERS_MAX);
    const rows = [];
    for (const x of body.exporters.slice(0, EXPORTERS_MAX)) { const c = cleanExporter(x, owned, now); if (c) rows.push(c); else bump('badExporter'); }
    const r = await store.replaceExporters(agent, rows, { at: now });
    if (r.unavailable) unavailable = true; else exporters = rows.length;
  }
  if (!unavailable && body?.receiver !== undefined) {
    const r = await store.setNodeStatus(agent, cleanReceiver(body.receiver, now), { at: now });
    if (r.unavailable) unavailable = true;
  }
  return { ok: !unavailable, keys, dropKeys, exporters, dropped, ...(unavailable ? { unavailable: true } : {}) };
}

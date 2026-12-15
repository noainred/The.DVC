/**
 * CVP ⑪ 트래픽 흐름 라우트(v3.62 — 사용자 2026-12-01 "11, 14 구현해줘": sFlow + IPFIX · 설정은 네트워크 담당자가 CVP 에서 · 엣지 30일 · 중앙 400일).
 *
 *  GET  /tools/cvp/flow            범위 상위 N(대화 · 보내는 쪽 · 받는 쪽 · 응용 · 인터페이스) + 합계 · 추이 · 부분 표지
 *  GET  /tools/cvp/flow/status     수신기(이 노드 · 엣지들) · 보낸 장비 · 버린 송신원(관리자) · DB
 *  GET  /tools/cvp/flow/snippet    장비 한 대에 넣을 EOS 설정 문구(sFlow · IPFIX — 스위치 사이 포트는 표본에서 뺀다)
 *  GET/PUT /tools/cvp/flow/settings   수신 켜기 · 포트 · 보관 · 상한(관리자 · 감사) — 송신원은 좁히기만
 *  POST /tools/cvp/flow/sources    허용 송신원 더하기 — **소유자 등급 + 본인 OTP**(넓히는 쓰기 · 감사)
 *
 * 접근 규약은 CVP 네트워크 기능(cvpNet.js)과 같다: 조회 = tools + **전체 범위 계정만**(fullScopeOnly). 설정 = 관리자 + 쓰기 범위 전체.
 *   **비관리자 판본은 주소를 가린다**(isAdminReq — maskErrText 와 같은 등급): 이름(VM · 호스트 · 스위치)으로 이은 끝은 이름만, 잇지 못한 주소는 '(주소 가림)'.
 *   버린 송신원 주소 · 장비 주소는 관리자에게만. **이름이 곧 주소**(IP 로 등록한 ESXi · 주소로 이름 붙인 VM · 장비)면 이름 칸도 '(주소 가림)'
 *   (v3.88 — 판정은 auth/addressMask.js isWholeAddress 하나: 대화 끝 이름 · 인터페이스 장비 · 수신 점검 장비 · 설정 문구 장비).
 * 판정 · 합산은 cvp/flow/{agg,store}.js 하나 — 웹은 그리기만. 무거운 범위 조회는 heavyGate(동시 상한 · 같은 조회 합류).
 * 해상도: 1 · 6시간 = 5분 행 · 24시간 · 7일 = 시간 행 · 30일 넘으면 중앙은 하루 행(근사 — 시간별 상위 N 의 합) + 어제부터는 시간 행 · 엣지는 시간 행(보관 30일).
 */
import { requireRole, requirePerm } from '../../auth/auth.js';
import { isAdminReq, isWholeAddress } from '../../auth/addressMask.js';
import { logAudit } from '../../audit.js';
import { fullScopeOnlyWith, fullReadWriteScopeOnlyWith, requireSettingsOwner } from '../admin/shared.js';
import { ownOtpGate } from './reauth.js';
import { config } from '../../config.js';
import { store as invStore } from '../../store.js';
import { listServers } from '../../cvp/registry.js';
import { corpResolver } from '../../cvp/overview.js';
import { listDatacenters, datacenterOfVcenter } from '../../datacenter/store.js';
import { heavyJson, heavyKey } from '../../cvp/heavyGate.js';
import * as cdb from '../../cvp/db.js';
import { switchIndex, uplinkPortsOf, normPort } from '../../cvp/topology.js';
import { ipToNum, numToIp } from '../../util/ipv4.js';
import { capStr } from '../../util/capStr.js';
import { DIMS, mergeTops, localDayStart, bucketStart } from '../../cvp/flow/agg.js';
import { ifNameOf } from '../../cvp/flow/ifname.js';
import * as fstore from '../../cvp/flow/store.js';
import { loadFlowSettings, saveFlowSettings, addFlowSources, flowSettingsLoadError, mergeFlowSettings, LIMITS as FLOW_LIMITS, PORT_MIN, SOURCES_MAX, SOURCE_PREFIX_MIN } from '../../cvp/flow/settings.js';
import { ALL_NODES, cleanNode } from '../../cvp/flow/sources.js';
import { flowReceiverStatus, exporterRows } from '../../cvp/flow/receiver.js';
import { maskErrText } from './cvp.js';
import { isMockMode } from '../../mock/demo/flags.js';
import { flowWorkerStatus } from '../../cvp/flow/worker.js';

const toolsPerm = requirePerm('tools');
const adminRole = requireRole('admin');
const fullScopeOnly = fullScopeOnlyWith('CVP 트래픽 흐름은 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.');
const fullWrite = fullReadWriteScopeOnlyWith('CVP 트래픽 흐름 설정은 조회 · 쓰기 모두 전체 범위 계정만 바꿀 수 있습니다.');
const view = [toolsPerm, fullScopeOnly];
const adminView = [adminRole, toolsPerm, fullScopeOnly];
const write = [adminRole, toolsPerm, fullWrite];
const DB_DOWN = { ok: false, reason: '흐름 DB 를 열지 못했습니다.' };
const MASKED = '(주소 가림)';
/** 이름 칸의 비관리자 판본 — 글자 전체가 주소면 가린다(주소 조각이 든 이름은 그대로 · 판정 하나 — netPath 와 공유). */
export const nameView = (v, admin) => (!admin && isWholeAddress(v) ? MASKED : v);
const H = 3600_000; const D = 86_400_000;
/** 범위 — 화면 칩과 같은 값. */
export const RANGES = Object.freeze({ '1h': H, '6h': 6 * H, '24h': D, '7d': 7 * D, '30d': 30 * D, '90d': 90 * D, '400d': 400 * D });
export const TOP_MAX = 100;
/** 보낸 장비 · 엣지 상태를 '소식 없음' 으로 보는 경계(화면은 이 값을 받아 쓴다 — 숫자를 박지 않는다). */
export const STALE_MS = 15 * 60_000;
const isEdge = () => !!config.agent?.centralUrl;
/** EOS 설정 문구에 넣어도 되는 포트 이름(Ethernet1 · Ethernet49/1 · Ethernet3/1/2 — 글자 · 숫자 · / · . 만). */
export const SAFE_PORT = /^Ethernet\d{1,3}(?:\/\d{1,3}){0,2}(?:\.\d{1,5})?$/i;
const dcList = () => { try { return listDatacenters().map((d) => ({ id: String(d.id), name: String(d.name || d.id) })); } catch { return []; } };

/**
 * 해상도 고르기(순수). 중앙의 30일 넘는 범위는 하루 행 + (어제 시작부터) 시간 행 — 하루 행은 지난날만 있다(rollDays).
 * @returns {{ parts:Array<{res:number, from:number, to:number}>, approx:boolean, clipped?:number }}
 */
export function planRange(rangeMs, { now = Date.now(), edge = false, edgeHourlyDays = 30, dailyDays = 400 } = {}) {
  // 시작은 구간 경계에 맞춘다(점검 L10 — '24h' 가 시간 행 23개였다). 끝 구간(진행 중)은 아직 닫히지 않아 행이 없다.
  const to = now; let from = now - rangeMs;
  if (rangeMs <= 6 * H) return { parts: [{ res: 300, from: bucketStart(from, 300), to }], approx: false };
  if (rangeMs <= 7 * D) return { parts: [{ res: 3600, from: bucketStart(from, 3600), to }], approx: false };
  if (edge) {
    const keep = now - edgeHourlyDays * D;
    const clipped = from < keep ? keep : null;
    if (clipped) from = keep;
    return { parts: [{ res: 3600, from: bucketStart(from, 3600), to }], approx: false, ...(clipped ? { clipped } : {}) };
  }
  const keepDay = now - dailyDays * D;
  const clipped = from < keepDay ? keepDay : null;
  if (clipped) from = keepDay;
  const b = localDayStart(localDayStart(now) - 1);   // 어제 시작(현지 자정 — 서머타임 날도 맞게) — 그 앞은 하루 행이 만들어져 있다(끝난 지 하루 넘음)
  return { parts: [{ res: 86_400, from: localDayStart(from), to: b }, { res: 3600, from: b, to }], approx: true, ...(clipped ? { clipped } : {}) };
}

/** 엣지(agent) → 표시 이름(법인). '' = 이 노드가 직접 받은 것. */
export function nodeLabels(servers) {
  const corpOf = corpResolver(servers, dcList());
  const by = new Map();
  for (const s of servers) {
    const a = String(s.agent ?? '').trim() ? String(s.agent) : '';
    const c = corpOf(s.id).corpName || '법인 미지정';
    if (!by.has(a)) by.set(a, new Set());
    by.get(a).add(c);
  }
  const out = new Map();
  for (const [a, set] of by) out.set(a, { agent: a, label: `${[...set].sort().join(' · ')}${a ? '' : (isEdge() ? '' : ' (중앙 직접)')}` });
  if (!out.has('')) out.set('', { agent: '', label: isEdge() ? '이 엣지' : '중앙 직접' });
  return out;
}

/**
 * 주소 → 이름(VM · 호스트) — 스냅샷마다 한 번 만든다. **법인(DataCenter)마다 따로**(점검 정직 M6 — 법인끼리 같은 사설 주소를 쓰면 다른 법인 VM 이름이 붙었다).
 * @returns {Map<string, Map<string, {name, kind}|'ambig'>>} corpId → (주소 → 이름 · 같은 법인 안에서 둘 이상이면 'ambig')
 */
const _nameIdx = new WeakMap();
export function nameIndex(snap) {
  if (!snap || typeof snap !== 'object') return new Map();
  const hit = _nameIdx.get(snap);
  if (hit) return hit;
  const out = new Map();
  const corpOfVc = new Map();
  const corp = (vc) => { if (!corpOfVc.has(vc)) { let c = ''; try { c = String(datacenterOfVcenter(vc) || ''); } catch { c = ''; } corpOfVc.set(vc, c); } return corpOfVc.get(vc); };
  const put = (vc, ip, v) => {
    const c = corp(vc);
    if (!out.has(c)) out.set(c, new Map());
    const m = out.get(c);
    const cur = m.get(ip);
    if (cur && cur !== 'ambig' && cur.name !== v.name) m.set(ip, 'ambig'); else if (!cur) m.set(ip, v);
  };
  for (const v of Array.isArray(snap.vms) ? snap.vms : []) {
    const ips = new Set([...(Array.isArray(v?.ipAddresses) ? v.ipAddresses : []), v?.ipAddress].filter((x) => typeof x === 'string' && x));
    for (const ip of ips) put(v.vcenterId, ip.toLowerCase(), { name: String(v.name || ''), kind: 'vm' });
  }
  for (const h of Array.isArray(snap.hosts) ? snap.hosts : []) {
    for (const ip of [h?.mgmtIp, ipToNum(h?.name) != null ? h.name : null]) {
      if (typeof ip !== 'string' || !ip) continue;
      const n = ipToNum(ip);
      put(h.vcenterId, n != null ? numToIp(n) : ip.toLowerCase(), { name: String(h.name || ''), kind: 'host' });
    }
  }
  _nameIdx.set(snap, out);
  return out;
}
/** 엣지(agent) → 법인 id 집합(등록부 CVP 의 datacenterId). '' = 중앙 직접. */
export function agentCorps(servers) {
  const m = new Map();
  for (const sv of servers) {
    const a = String(sv.agent ?? '').trim() ? String(sv.agent) : '';
    if (!m.has(a)) m.set(a, new Set());
    if (sv.datacenterId) m.get(a).add(String(sv.datacenterId));
  }
  return m;
}
/**
 * 법인 미지정 CVP(datacenterId 없음)도 맡는 노드들(v3.88 반증 2회차 R1 — agentCorps 는 그 CVP 를 집합에 넣지 않아 '법인 하나만 맡은 노드' 로 보였다).
 *   ⑪ 의 이름 찾기(agentCorps)는 그대로 두고, 통신 경로 점검이 '이 노드 기록에는 법인을 모르는 대화도 섞인다' 를 밝히는 데 쓴다.
 */
export function agentsWithUnassigned(servers) {
  const out = new Set();
  for (const sv of Array.isArray(servers) ? servers : []) {
    if (!sv || String(sv.datacenterId || '').trim()) continue;
    out.add(String(sv.agent ?? '').trim() ? String(sv.agent) : '');
  }
  return out;
}
/**
 * 그 엣지 법인들 안에서 이름 찾기 — 하나면 이름 · 둘 이상(법인끼리 · 법인 안 겹침)이면 모호(이름을 붙이지 않는다).
 *   withCorp(v3.88 통신 경로 점검): 찾은 이름의 법인 id 도 싣는다(같은 이름이 법인 둘에 있으면 null) — 상대 끝을 그 법인에서 먼저 찾는다.
 */
export function nameFor(names, corps, ip, { withCorp = false } = {}) {
  let found = null; let fc = null;
  for (const c of corps && corps.size ? corps : names.keys()) {
    const v = names.get(c)?.get(ip);
    if (!v) continue;
    if (v === 'ambig' || (found && found.name !== v.name)) return { ambiguous: true };
    fc = found ? null : c;
    found = v;
  }
  return found && withCorp ? { ...found, corp: fc } : found;
}

/** 행 하나 풀어 보기(이름 · 장비 · 포트 잇기 · 가림). corps = 이 행을 보낸 엣지의 법인들(모르면 전 법인 — 모호하면 이름을 붙이지 않는다). */
function explain(dim, k, { names, corps, devByExp, portsByDev, admin }) {
  const end = (ip) => {
    const dev = devByExp.get(ip)?.asEnd || null;
    const nm = dev || nameFor(names, corps, ip);
    const named = nm && !nm.ambiguous ? nm : null;
    return { ip: admin ? ip : (named ? null : MASKED), name: named?.name ? nameView(named.name, admin) : null, kind: named?.kind || null, ...(nm?.ambiguous ? { ambiguous: true } : {}) };
  };
  if (dim === 'src' || dim === 'dst') return { end: end(k) };
  if (dim === 'app') { const [p, sv] = k.split('|'); return { proto: p === '' ? null : Number(p), svc: sv === '' ? null : Number(sv) }; }
  if (dim === 'iface') {
    const [ex, i] = k.split('|');
    const dev = devByExp.get(ex) || null;
    const ports = dev ? portsByDev.get(`${dev.agent}\u0000${dev.cvpId}\u0000${dev.key}`) || null : null;
    const nm = ifNameOf(Number(i), ports);
    return { exporter: admin ? ex : (dev?.hostname ? null : MASKED), device: dev?.hostname ? nameView(dev.hostname, admin) : null, ifIndex: Number(i), port: nm.name, portBasis: nm.basis };
  }
  const [ends, p, sv] = k.split('|'); const [a, b] = ends.split('>');
  return { src: end(a), dst: end(b), proto: p === '' ? null : Number(p), svc: sv === '' ? null : Number(sv) };
}

/**
 * 하루 묶음 부분의 끝을 경계를 넘는 하루 행 앞으로 당긴다(순수 — 반증 F5''). 날짜 오프셋을 바꾼 뒤에는 옛 하루 행(다른 자정)이 하루 · 시간 부분의 경계(b)를 넘을 수 있다 —
 *   그 행부터는 시간 행으로 읽는다(하루 행과 시간 행이 같은 시간을 두 번 세지 않게). dailyTs = 하루 부분 [from, to) 의 하루 행 시작들.
 */
export function cutAtCrossing(plan, dailyTs = []) {
  const p0 = plan.parts[0]; const p1 = plan.parts[1];
  if (!p0 || p0.res !== 86_400 || !p1) return plan;
  const cross = dailyTs.filter((t) => t + 86_400_000 > p0.to);
  if (!cross.length) return plan;
  const cut = Math.max(p0.from, Math.min(...cross));
  return { ...plan, parts: [{ ...p0, to: cut }, { ...p1, from: Math.min(p1.from, cut) }], cut };
}

/** 노드 고르기(점검 정직 H1): 'a:<엣지 이름>' = 그 노드('a:' = 중앙 직접) · 없거나 '*' = 전부. 빈 값이 질의에서 빠져 '전부' 가 되던 것을 막는다. */
export function nodeOf(q) { return typeof q === 'string' && q.startsWith('a:') ? q.slice(2, 130) : null; }

/** 추이 칸(순수) — 기대 구간마다 한 칸(없으면 bytes null — 기록 빠짐) · 일부만 받은 칸 · 진행 중 칸. */
export function seriesOf(buckets, plan, now) {
  const dayMode = plan.parts[0].res === 86_400;
  const step = dayMode ? null : plan.parts[0].res * 1000;
  const keys = [];
  if (dayMode) { for (let t = localDayStart(plan.parts[0].from); t < now; t = localDayStart(t + 36 * 3600_000)) keys.push(t); }
  else for (let t = plan.parts[0].from; t < now; t += step) keys.push(t);
  const by = new Map(keys.map((t) => [t, { ts: t, bytes: null, partial: false, hours: 0, nodes: new Set() }]));
  for (const b of buckets) {
    const k = dayMode ? localDayStart(b.ts) : b.ts;
    const cur = by.get(k);
    if (!cur) continue;
    cur.bytes = (cur.bytes || 0) + b.bytes; cur.partial = cur.partial || b.partial; cur.nodes.add(b.agent);
    if (b.res === 3600) cur.hours += 1;
  }
  return keys.map((t) => {
    const c = by.get(t);
    const end = dayMode ? localDayStart(t + 36 * 3600_000) : t + step;
    const current = end > now;
    // 하루 칸을 시간 행으로 채운 날(어제 · 오늘): 끝난 날인데 24시간이 다 없으면 일부
    const hoursShort = dayMode && c.hours > 0 && !current && c.hours < Math.round((end - t) / 3600_000) * Math.max(1, c.nodes.size);
    // nodes = 이 칸에 올린 노드 수 — '모든 법인' 에서 전체 노드 수보다 적으면 일부 엣지만 올린 부분 합(화면이 밝힌다 — 점검 정직 M5b)
    return { ts: t, bytes: c.bytes, partial: c.partial || hoursShort, nodes: c.nodes.size, ...(current ? { current: true } : {}) };
  });
}

/**
 * 넓히는 저장인가(순수 — 점검 보안 F11 설계 판단): 수신 켜기 · 켜진 상태에서 포트를 새로 열거나 바꾸기 · 받을 주소 바꾸기 = UDP 포트를 여는 쓰기(중앙과
 *   위임 CVP 가 있는 모든 엣지가 함께 연다). 송신원 더하기와 같은 등급(소유자 등급 + 본인 OTP)으로 둔다. 끄기 · 포트 끄기 · 보관 · 상한 · 비율은 관리자 쓰기.
 */
export function widensFlow(before, body) {
  const next = mergeFlowSettings(before, body && typeof body === 'object' && !Array.isArray(body) ? body : {}).next;
  if (!next.enabled) return false;
  if (!before.enabled) return true;
  for (const k of ['sflowPort', 'ipfixPort']) if (next[k] !== 0 && next[k] !== before[k]) return true;
  return next.bind !== before.bind;
}
const widenOtp = ownOtpGate('CVP 트래픽 흐름 수신 켜기 · 포트 · 받을 주소 바꾸기');
function widenGate(req, res, next) {
  let before;
  try { before = loadFlowSettings(); } catch { return next(); }   // 못 읽으면 저장 핸들러가 409 로 막는다
  if (!widensFlow(before, req.body)) return next();
  return requireSettingsOwner(req, res, () => widenOtp(req, res, next));
}
/** 송신원 항목 → 화면 모양(노드 이름표). */
const sourceView = (e, labels, admin) => ({ src: admin ? e.src : MASKED, node: e.node, nodeLabel: e.node === ALL_NODES ? '모든 노드' : (labels.get(e.node)?.label || (e.node === '' ? '중앙 직접' : e.node)) });

export function registerCvpFlow(api) {
  // ── 범위 상위 N ─────────────────────────────────────────────────────────────────────────────────────────────
  api.get('/tools/cvp/flow', ...view, async (req, res) => {
    const admin = isAdminReq(req);
    const range = Object.hasOwn(RANGES, req.query.range) ? req.query.range : '24h';
    const dim = DIMS.includes(req.query.dim) ? req.query.dim : 'conv';
    const agentQ = nodeOf(req.query.node);
    const n = Math.max(10, Math.min(TOP_MAX, Number.parseInt(req.query.n, 10) || 50));
    const s = loadFlowSettings();
    // 범위를 끝 시각 1분 단위로 맞춘다(같은 1분 안 조회는 같은 계산에 합류)
    const now = Math.floor(Date.now() / 60_000) * 60_000;
    return heavyJson(req, res, heavyKey('flow', admin, range, dim, agentQ == null ? '*' : `a:${agentQ}`, n, now), async (hx) => {
      const servers = listServers();
      const labels = nodeLabels(servers);
      const corpsOf = agentCorps(servers);
      const agents = agentQ == null ? null : new Set([agentQ]);
      // 하루 경계는 흐름 DB 에 고정된 값 — 계획 전에 DB 를 연다(경계를 읽는다)
      const dayOff = await fstore.dayOffsetMin();
      if (dayOff == null) return { status: 503, body: DB_DOWN };
      let plan = planRange(RANGES[range], { now, edge: isEdge(), edgeHourlyDays: s.edgeHourlyDays, dailyDays: s.centralDailyDays });
      if (plan.parts[0].res === 86_400 && plan.parts[1]) {
        const d0 = await fstore.rangeBuckets({ res: 86_400, from: plan.parts[0].from, to: plan.parts[0].to, agents });
        if (d0.unavailable) return { status: 503, body: DB_DOWN };
        plan = cutAtCrossing(plan, d0.rows.map((r) => r.ts));
      }
      // 구간 합계 먼저 — 몇 노드가 들어 있는지 보고, 둘 이상이면 노드별 키로 합친다(법인끼리 같은 사설 주소를 한 줄로 합치지 않게 — 점검 정직 M6)
      const buckets = [];
      for (const p of plan.parts) {
        if (p.to <= p.from) continue;
        const b = await fstore.rangeBuckets({ res: p.res, from: p.from, to: p.to, agents });
        if (b.unavailable) return { status: 503, body: DB_DOWN };
        for (const r of b.rows) buckets.push({ ...r, res: p.res });
        hx.check();
      }
      const agentSet = new Set(buckets.map((b) => b.agent));
      const perAgent = agentSet.size > 1;
      const tops = []; let rowsRead = 0;
      for (const p of plan.parts) {
        if (p.to <= p.from) continue;
        const t = await fstore.rangeTop({ res: p.res, dim, from: p.from, to: p.to, agents, n: 5000, stop: hx.check, perAgent });
        if (t.unavailable) return { status: 503, body: DB_DOWN };
        tops.push(t.top); rowsRead += t.rows;
        hx.check();
      }
      const m = mergeTops(tops, n);
      // 합계(노드 줄의 합 — 표본으로 추정한 값) — 순위 몫(share)의 분모. 구간이 0 이면 null(못 읽음 · 기록 없음 ≠ 0 — 점검 정직 H3)
      const has = buckets.length > 0;
      const sum = (f) => (has ? buckets.reduce((a, b) => a + (b[f] || 0), 0) : null);
      const tot = {
        bytes: sum('bytes'), pkts: sum('pkts'), samples: sum('samples'), unparsed: sum('unparsed'), unscaled: sum('unscaled'), unscaledSamples: sum('unscaledSamples'), dup: sum('dup'), throttled: sum('throttled'), overflow: sum('overflow'),
        assumed: sum('assumed'), dropped: sum('dropped'), bad: sum('bad'),
        partialBuckets: has ? buckets.filter((b) => b.partial).length : null, buckets: new Set(buckets.map((b) => b.ts)).size, nodes: agentSet.size,
        // 받은 시간(노드 평균 · 초) — 평균 속도의 분모(범위 전체로 나누면 꺼져 있던 시간까지 나눴다)
        coverSec: has ? buckets.reduce((a, b) => a + (b.coverMs ?? b.res * 1000), 0) / 1000 / Math.max(1, agentSet.size) : null,
      };
      // 이름 · 장비 · 포트 잇기
      const names = nameIndex(invStore.get());
      const ex = await fstore.listExporters({ agents });
      const devByExp = new Map();
      for (const e of ex.rows || []) if (e.cvpId && !devByExp.has(`${e.agent}\u0001${e.exporter}`)) devByExp.set(`${e.agent}\u0001${e.exporter}`, { agent: e.agent, cvpId: e.cvpId, key: e.key, hostname: e.hostname, asEnd: e.hostname ? { name: e.hostname, kind: 'switch' } : null });
      const split = (k) => (perAgent ? [k.slice(0, k.indexOf('\u0001')), k.slice(k.indexOf('\u0001') + 1)] : [agentQ ?? [...agentSet][0] ?? '', k]);
      const devView = (agent) => ({ get: (ip) => devByExp.get(`${agent}\u0001${ip}`) });
      const portsByDev = new Map();
      if (dim === 'iface') {
        const devs = [...new Map(m.top.map((x) => { const [ag, k] = split(x[0]); return devByExp.get(`${ag}\u0001${k.split('|')[0]}`); }).filter(Boolean).map((d) => [`${d.agent}\u0000${d.cvpId}\u0000${d.key}`, d])).values()];
        const pr = devs.length ? await cdb.portRowsOf(devs.map((d) => ({ agent: d.agent, cvpId: d.cvpId, key: d.key })), { limit: 50_000 }) : { rows: [] };
        for (const r of pr.rows || []) { const k = `${r.agent}\u0000${r.cvpId}\u0000${r.key}`; if (!portsByDev.has(k)) portsByDev.set(k, new Set()); portsByDev.get(k).add(r.port); }
      }
      const rows = m.top.map(([key, bytes, pkts]) => {
        const [ag, k] = split(key);
        return { k: admin ? k : null, bytes, pkts, share: tot.bytes > 0 ? bytes / tot.bytes : null, ...(perAgent ? { node: labels.get(ag)?.label || ag } : {}),
          ...explain(dim, k, { names, corps: corpsOf.get(ag), devByExp: devView(ag), portsByDev, admin }) };
      });
      const topSum = m.top.reduce((a, x) => a + x[1], 0);
      const earliest = await fstore.earliest(plan.parts[0].res, { agents });
      const keepMs = plan.parts[0].res === 300 ? s.fineHours * 3600_000 : plan.parts[0].res === 3600 ? (isEdge() ? s.edgeHourlyDays : s.centralHourlyDays) * D : s.centralDailyDays * D;
      return { body: {
        range, dim, res: plan.parts.map((p) => p.res), from: plan.parts[0].from, to: now,
        // 근사(점검 정직 H2): 구간마다 상위 N 만 남기므로 둘 이상의 구간을 합친 순위의 각 줄은 하한이다 · 하루 묶음은 그 위에 시간별 상위 N 의 합
        approx: tot.buckets > 1, daily: plan.approx, dayOffsetMin: dayOff, ...(plan.clipped ? { clippedFrom: plan.clipped } : {}),
        nodes: [...labels.values()], node: agentQ, perAgent, rows, rowsRead,
        total: { ...tot, outsideTop: has ? Math.max(0, tot.bytes - topSum) : null },
        series: seriesOf(buckets, plan, now), firstTs: earliest.ts ?? null, keepFrom: now - keepMs, enabled: s.enabled,
        ...(isMockMode() ? { demo: true } : {}), ...(admin ? {} : { addressHidden: true }),
      } };
    });
  });

  // ── 수신 점검 ────────────────────────────────────────────────────────────────────────────────────────────
  api.get('/tools/cvp/flow/status', ...view, async (req, res) => {
    const admin = isAdminReq(req);
    const s = loadFlowSettings();
    let loadError = null;
    try { loadError = flowSettingsLoadError(); } catch (e) { loadError = { reason: e?.message || String(e) }; }
    const servers = listServers();
    const labels = nodeLabels(servers);
    const [ex, nodes, stats] = await Promise.all([fstore.listExporters(), fstore.listNodeStatus(), fstore.flowDbStats()]);
    if (ex.unavailable) return res.status(503).json(DB_DOWN);
    const local = flowReceiverStatus();
    // 비관리자 판본(점검 보안 F8): 버린 송신원 주소 · 받을 주소 · 소켓 오류 글 · 스레드 오류 글의 주소를 가린다
    const hosts = servers.map((x) => x.host);
    const mt = (v) => (admin || v == null ? v : maskErrText(String(v), hosts));
    const maskSock = (x) => (x ? { ...x, bind: admin ? x.bind : MASKED, err: mt(x.err) } : x);
    const maskRecv = (r) => (r && !admin ? {
      ...r, rejected: (r.rejected || []).map((x) => ({ ...x, addr: MASKED })), error: mt(r.error),
      sockets: r.sockets ? Object.fromEntries(Object.entries(r.sockets).map(([k, x]) => [k, maskSock(x)])) : r.sockets,
      ...(r.thread ? { thread: { ...r.thread, lastExit: r.thread.lastExit ? { ...r.thread.lastExit, error: mt(r.thread.lastExit.error) } : null } } : {}),
    } : r);
    const now = Date.now();
    // 이 노드가 직접 받은 장비 줄은 메모리가 최신이다(DB 는 5분마다) — DB 줄 위에 메모리 줄을 덮는다(재기동 직후 메모리가 비어도 DB 줄은 남는다)
    const localRows = exporterRows();
    const merged = new Map((ex.rows || []).map((r) => [`${r.agent}\u0000${r.exporter}\u0000${r.proto}`, r]));
    for (const r of localRows) merged.set(`\u0000${r.exporter}\u0000${r.proto}`, { ...r, agent: '' });
    const rows = [...merged.values()].map((r) => ({
      ...r, exporter: admin ? r.exporter : (r.hostname ? null : MASKED), hostname: r.hostname ? nameView(r.hostname, admin) : r.hostname, nodeLabel: labels.get(r.agent)?.label || r.agent,
      stale: r.lastAt == null || now - r.lastAt > STALE_MS,
    }));
    const wk = flowWorkerStatus();
    res.json({
      ok: true, node: isEdge() ? 'edge' : 'central', enabled: s.enabled,
      staleMs: STALE_MS, ...(isMockMode() ? { demo: true } : {}),
      settings: { sflowPort: s.sflowPort, ipfixPort: s.ipfixPort, bind: admin ? s.bind : MASKED, maxPps: s.maxPps, ipfixDefaultRate: s.ipfixDefaultRate, extraSources: s.extraSources.map((e) => sourceView(e, labels, admin)),
        fineHours: s.fineHours, edgeHourlyDays: s.edgeHourlyDays, centralHourlyDays: s.centralHourlyDays, centralDailyDays: s.centralDailyDays },
      ...(loadError ? { loadError: { reason: capStr(String(loadError.reason || ''), 300), at: loadError.at || null } } : {}),
      local: maskRecv(local),
      // 엣지 수신기 상태 — 받은 때가 오래됐으면(15분) 그 상태를 지금 상태로 보이지 않게 stale(점검 정직 낮음)
      nodes: (nodes.rows || []).filter((n) => n.agent !== '').map((n) => ({ agent: n.agent, label: labels.get(n.agent)?.label || n.agent, at: n.at, stale: now - n.at > STALE_MS, status: maskRecv(n.status) })),
      exporters: rows, db: stats.unavailable ? null : stats, push: wk.push ? { ...wk.push, error: mt(wk.push.error) } : null, lastRun: wk.lastRun, ...(admin ? {} : { addressHidden: true }),
    });
  });

  // ── 설정 문구(장비 한 대) ─────────────────────────────────────────────────────────────────────────────────
  api.get('/tools/cvp/flow/snippet', ...view, async (req, res) => {
    const cvpId = typeof req.query.cvpId === 'string' ? req.query.cvpId.slice(0, 128) : '';
    const key = typeof req.query.key === 'string' ? req.query.key.slice(0, 200) : '';
    const kind = req.query.kind === 'ipfix' ? 'ipfix' : 'sflow';
    // 수집기 주소: 정규형 IPv4 · IPv6 글자만(공백 · 줄바꿈 금지 — 점검 보안 F9). 틀리면 400(조용히 빈칸으로 두지 않는다 — 정직 낮음)
    const addrIn = typeof req.query.addr === 'string' ? req.query.addr.slice(0, 64) : '';
    const v4 = ipToNum(addrIn);
    const addrOk = !addrIn || (v4 != null && numToIp(v4) === addrIn) || /^[0-9a-f:]{2,45}$/i.test(addrIn);
    if (!addrOk) return res.status(400).json({ ok: false, reason: '수집기 주소는 IPv4(예 10.1.2.3) 또는 IPv6 주소만 넣을 수 있습니다(이름 · 공백 안 됨).' });
    const addr = addrIn || '<수집기 주소>';
    const rate = [1024, 4096, 8192, 16384, 32768, 65536].includes(Number(req.query.rate)) ? Number(req.query.rate) : 16384;
    const srv = listServers().find((x) => String(x.id) === cvpId);
    if (!srv) return res.status(404).json({ ok: false, reason: '없는 CVP 서버입니다.' });
    const dl = await cdb.listDeviceRows({ cvpId });
    if (dl.unavailable) return res.status(503).json({ ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' });
    const agent = String(srv.agent ?? '').trim() ? String(srv.agent) : '';
    const dev = dl.rows.find((d) => d.key === key && d.agent === agent);
    if (!dev) return res.status(404).json({ ok: false, reason: '그 CVP 에 없는 장비입니다.' });
    const l = await cdb.lldpForDevice(agent, cvpId, key);
    const idx = switchIndex(dl.rows);
    const dk = `${agent}\u0000${cvpId}\u0000${key}`;
    const ups = l.read ? (uplinkPortsOf(l.rows.map((r) => ({ ...r, agent, cvpId, key })), idx).get(dk) || new Set()) : null;
    const pr = await cdb.portRowsOf([{ agent, cvpId, key }], { limit: 5000 });
    // 설정 문구에 들어가는 값은 화이트리스트로 다시 본다(점검 보안 F3 — 엣지 · CVP 가 보낸 포트 이름 · 장비 이름의 줄바꿈이 EOS 설정 줄로 들어갔다)
    const portRows = pr.rows || [];
    const phys = portRows.filter((r) => SAFE_PORT.test(String(r.port || '')));
    const portsOmitted = portRows.filter((r) => /^ethernet/i.test(String(r.port || '')) && !SAFE_PORT.test(String(r.port))).length;
    // 비관리자 판본: 이름이 곧 주소면 문구 머리 줄 · 응답 이름도 가린다(정제 뒤 자리표 — 자리표 글자는 줄바꿈이 없다)
    const rawName = String(dev.hostname || key);
    const hideName = !isAdminReq(req) && isWholeAddress(rawName);
    const devName = hideName ? MASKED : rawName;
    const safeName = hideName ? MASKED : rawName.replace(/[^A-Za-z0-9._:-]/g, '?').slice(0, 64);
    const upList = ups ? phys.filter((r) => ups.has(normPort(r.port))).map((r) => r.port) : [];
    const edgeList = ups ? phys.filter((r) => !ups.has(normPort(r.port)) && r.oper === 'up').map((r) => r.port) : [];
    const s = loadFlowSettings();
    const port = kind === 'ipfix' ? s.ipfixPort : s.sflowPort;
    const L = [];
    if (kind === 'sflow') {
      L.push(`! 포탈 트래픽 흐름(sFlow) — ${safeName}`, "! 넣기 전 'show running-config | section sflow' 로 지금 값을 확인하세요. 관리 포트가 VRF 안이면 'sflow vrf <VRF> destination …' · 'sflow vrf <VRF> source-interface …' 꼴입니다.");
      L.push(`sflow sample ${rate}`, 'sflow polling-interval 30', `sflow destination ${addr} ${port || 6343}`, 'sflow source-interface Management1', 'sflow run', '!');
      if (upList.length) {
        L.push('! 스위치 사이 포트(LLDP 이웃이 CVP 스위치) — 같은 흐름을 두 번 세지 않게 표본에서 뺍니다');
        for (const p of upList) L.push(`interface ${p}`, '   no sflow enable', '!');
      }
    } else {
      L.push(`! 포탈 트래픽 흐름(IPFIX — flow tracking sampled) — ${safeName}`, '! ⚠ EOS 판본마다 문법이 다릅니다(추정 문구) — Arista 문서와 show running-config 로 확인한 뒤 넣으세요.');
      L.push('flow tracking sampled', `   sample ${rate}`, '   tracker PORTAL', '      record export on interval 60000', '      exporter PORTAL',
        `         collector ${addr} port ${port || 4739}`, '         local interface Management1', '         template interval 60000', '   no shutdown', '!');
      if (edgeList.length) {
        L.push('! 가장자리 포트(스위치 사이 포트 제외 · 링크 올라온 포트) — 들어오는 흐름만 표본합니다');
        for (const p of edgeList.slice(0, 256)) L.push(`interface ${p}`, '   flow tracker sampled PORTAL', '!');
      }
    }
    res.json({
      ok: true, kind, hostname: devName, text: L.join('\n'), addrGiven: addr !== '<수집기 주소>', port: port || null, portOff: !port, rate,
      uplinks: upList, lldpRead: !!l.read, portsRead: portRows.length > 0, edgePorts: Math.min(256, edgeList.length), ...(edgeList.length > 256 ? { edgeTruncated: edgeList.length - 256 } : {}),
      ...(portsOmitted ? { portsOmitted } : {}),
    });
  });

  // ── 설정 ─────────────────────────────────────────────────────────────────────────────────────────────────
  // 반증 5회차 M-3(재현): 이 조회는 adminOnly 라 operator 판본이 없는데 데모 계정(요청 문맥 role admin)이 송신원 대역 · 받을 주소를 그대로 받았다.
  //   첫 겹 = READ_DENY('/api/tools/cvp/flow/settings' — 설정 화면 API 접두 · demo.md 규칙 · v2.743 cvp/servers 선례).
  //   둘째 겹 = 여기서도 /status 와 같은 판정(isAdminReq — 관리자 판본 판정 코어 isAdminDetailUser)으로 송신원 · 받을 주소를 가린다(READ_DENY 가 빠져도 새지 않게).
  api.get('/tools/cvp/flow/settings', ...adminView, (req, res) => {
    let loadError = null;
    try { loadError = flowSettingsLoadError(); } catch (e) { loadError = { reason: e?.message || String(e) }; }
    const labels = nodeLabels(listServers());
    const st = loadFlowSettings();
    const admin = isAdminReq(req);
    res.json({ ok: true, settings: { ...st, bind: admin ? st.bind : MASKED, extraSources: st.extraSources.map((e) => sourceView(e, labels, admin)) }, limits: FLOW_LIMITS, portMin: PORT_MIN,
      // 송신원을 둘 노드(엣지 = 그 법인 엣지 · '' = 중앙 직접) — 더하기 화면의 고르기
      nodes: isEdge() ? [] : [...labels.values()].map((x) => ({ node: x.agent, label: x.label })),
      // 넓히는 저장 · 송신원 더하기에 본인 OTP 가 필요한가(ownOtpGate 와 같은 판정 — 인증이 꺼진 포탈은 묻지 않는다)
      otpRequired: !!config.auth?.enabled, sourcesMax: SOURCES_MAX, sourcePrefixMin: SOURCE_PREFIX_MIN, node: isEdge() ? 'edge' : 'central',
      // 엣지는 중앙 값을 pull 로 받아 덮는다 — 엣지 화면 저장은 다음 pull 에 사라진다(CVP_SETTINGS_LOCAL=1 이면 현장 값 유지)
      ...(isEdge() ? { edgeLocal: String(process.env.CVP_SETTINGS_LOCAL || '') === '1' } : {}),
      ...(loadError ? { loadError: { reason: capStr(String(loadError.reason || ''), 300) } } : {}) });
  });
  api.put('/tools/cvp/flow/settings', ...write, widenGate, (req, res) => {
    let le = null;
    try { le = flowSettingsLoadError(); } catch (e) { le = { reason: e?.message || String(e) }; }
    // 못 읽은 설정 위에 저장하지 않는다(확정 경로가 따로 있다 — 설정 화면의 로드 오류 안내)
    if (le) return res.status(409).json({ ok: false, reason: `흐름 설정 파일을 읽지 못해 저장하지 않았습니다 — ${capStr(String(le.reason || ''), 200)}` });
    const before = loadFlowSettings();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const r = saveFlowSettings(body);
    // 저장이 값을 바꿨으면(범위 · 1024 아래 포트 · 같은 포트 둘 · 형식) 알린다 — '저장했습니다' 로만 덮지 않는다(점검 정직 M8)
    const adjusted = [];
    for (const k of [...Object.keys(FLOW_LIMITS), 'ipfixDefaultRate', 'bind']) {
      if (!Object.hasOwn(body, k) || body[k] === '' || body[k] === undefined) continue;
      const asked = k === 'bind' ? String(body[k]).trim() : body[k] === null ? null : Number(body[k]);
      if (asked !== r.settings[k] && !(Number.isNaN(asked) && r.settings[k] == null)) adjusted.push({ field: k, asked: body[k], saved: r.settings[k] });
    }
    logAudit({ user: req.user?.username, action: 'cvp.flow.settings', target: 'cvp-flow', detail: { before: { ...before, extraSources: before.extraSources.length }, after: { ...r.settings, extraSources: r.settings.extraSources.length }, ...(r.addIgnored.length ? { addIgnored: r.addIgnored.length } : {}) } });
    const labels = nodeLabels(listServers());
    res.json({ ok: true, settings: { ...r.settings, extraSources: r.settings.extraSources.map((e) => sourceView(e, labels, true)) }, ...(adjusted.length ? { adjusted } : {}), ...(r.addIgnored.length ? { addIgnored: r.addIgnored, note: '송신원 더하기는 소유자 등급 + OTP 로 따로 합니다(저장은 좁히기만).' } : {}) });
  });
  api.post('/tools/cvp/flow/sources', ...write, requireSettingsOwner, ownOtpGate('CVP 트래픽 흐름 허용 송신원 더하기'), (req, res) => {
    let le = null;
    try { le = flowSettingsLoadError(); } catch (e) { le = { reason: e?.message || String(e) }; }
    if (le) return res.status(409).json({ ok: false, reason: '흐름 설정 파일을 읽지 못해 저장하지 않았습니다.' });
    const list = Array.isArray(req.body?.sources) ? req.body.sources : [];
    // 노드: '*' 모든 노드 · '' 중앙 직접 · 엣지 이름(등록부에 있는 엣지만 — 없는 이름에 걸어 두지 않는다)
    const node = cleanNode(req.body?.node ?? ALL_NODES);
    const known = new Set(listServers().map((x) => String(x.agent ?? '').trim().toLowerCase()));
    if (node == null || (node !== ALL_NODES && node !== '' && !known.has(node.toLowerCase()))) return res.status(400).json({ ok: false, reason: '송신원을 둘 노드를 고르세요(모든 노드 · 중앙 직접 · CVP 가 위임된 엣지).' });
    const r = addFlowSources(list, { node });
    logAudit({ user: req.user?.username, action: 'cvp.flow.sources.add', target: 'cvp-flow', detail: { added: r.added, node, rejected: r.rejected.length, ...(r.capped ? { capped: r.capped } : {}) } });
    if (!r.added.length) return res.status(400).json({ ok: false, reason: r.rejected.length ? `형식이 틀린 항목이 있습니다(IPv4 · IPv4/${SOURCE_PREFIX_MIN}~32 · IPv6 주소 하나)` : '더할 새 항목이 없습니다.', rejected: r.rejected });
    const labels = nodeLabels(listServers());
    res.json({ ok: true, added: r.added, node, rejected: r.rejected, settings: { ...r.settings, extraSources: r.settings.extraSources.map((e) => sourceView(e, labels, true)) }, ...(r.capped ? { capped: r.capped } : {}) });
  });
}

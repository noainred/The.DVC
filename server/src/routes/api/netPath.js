/**
 * 통신 경로 점검(net-path) 라우트(v3.87 — 사용자 2026-11-26 "VM, 베어메탈 서버가 어디와 통신하고 패킷드랍이나 로스가 어느 구간에서 발생하는지 확인하는 기능" ·
 *   2026-12-08 "구현해줘" — 범위 '1차 + 법인 현황' · 설계 docs/design/net-path).
 *
 *  GET /tools/net-path/find?q=<이름 · IP · MAC>            서버 후보(VM · ESXi 호스트 · 베어메탈)
 *  GET /tools/net-path/server?ref=<후보>&range=1h|6h|24h|7d  앞 구간(게스트 NIC · 호스트 vmnic 버튼 · 베어메탈 NIC) + 통신 상대(흐름 기록)
 *  GET /tools/net-path/path?ref=&peer=&range=               상대까지 경로(⑭ 계산 하나) + 홉 포트마다 드롭 · 오류 기간 합
 *  GET /tools/net-path/fleet?days=1|7|30                    법인별 '드롭 · 오류가 늘어난 스위치 포트 → 그 포트를 쓰는 서버'
 *
 * 새 수집은 없다 — 판정은 이미 있는 코어를 잇는다(netpath/core.js 머리말). 접근: tools + 전체 범위(fullScopeOnly — CVP 기능과 같다) + 도구 키 net-path(toolAccess).
 * **비관리자 판본**: 주소(IP · MAC)를 가린다 — 이름으로 이은 끝은 이름만, 잇지 못한 주소는 '(주소 가림)'(CVP 흐름 · 경로 추적과 같은 등급).
 *   상대 · 베어메탈 고르기 값은 불투명 토큰(maskedIdToken)이라 주소가 글자로 오가지 않는다(관리자도 같은 토큰 — 판본마다 길을 둘로 만들지 않는다).
 * 무거운 조회는 heavyGate(동시 상한 · 같은 조회 합류).
 * **원천 기능의 권한을 그대로 따른다**(가림 · 권한은 그 값이 실리는 응답 경로 전부에): 흐름 · 경로 · 포트 · 법인 현황 = CVP 도구('cvp') ·
 *   베어메탈 NIC · 후보 = 베어메탈 사용률('bm-usage') · 게스트 NIC 이슈 = 관리자 전용(원천 /admin/security/net-issues 가 adminOnly).
 *   응답이 이 판정으로 갈리므로 같은 조회 합류 열쇠(heavyKey)에 판정 비트를 넣는다(권한이 다른 두 사용자가 한 결과를 나눠 받지 않게 — v2.932 A1-01 과 같은 함정).
 */
import { requirePerm } from '../../auth/auth.js';
import { issueFor } from '../../auth/toolAccess.js';
import { isAdminReq, maskedIdToken, resolveMaskedToken } from '../../auth/addressMask.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { config } from '../../config.js';
import { store } from '../../store.js';
import { listServers } from '../../cvp/registry.js';
import { heavyJson, heavyKey } from '../../cvp/heavyGate.js';
import * as cdb from '../../cvp/db.js';
import { switchIndex, uplinkPortsOf, hostPortsOf, normPort } from '../../cvp/topology.js';
import { parseQuery, subjectsOf } from '../../cvp/locate.js';
import * as fstore from '../../cvp/flow/store.js';
import { TOP_NODE, TOP_FINE_CENTRAL } from '../../cvp/flow/agg.js';
import { loadFlowSettings } from '../../cvp/flow/settings.js';
import { listDatacenters, datacenterOfVcenter } from '../../datacenter/store.js';
import { getNetIssues, netScanSeen } from '../../security/netIssueStore.js';
import { isMockMode } from '../../mock/demo/flags.js';
import { createYielder } from '../../util/timeSlice.js';
import { loadSettings as loadCvpSettings, LIMITS as CVP_LIMITS } from '../../cvp/settings.js';
import { numOrNull } from '../../util/numOrNull.js';
import { kickDemo } from './cvp.js';
import { baseOf, hostNamesOf, nameFromMacKey, NAMELESS } from './cvpNet.js';
import { planRange, nameIndex, nameFor, agentCorps, nodeLabels } from './cvpFlow.js';
import { pathCompute } from './cvpPath.js';
import {
  NETPATH_RANGES, partnersOf, hopPorts, portState, pathVerdict, macIndexOf, dropPortsOf, serversOnPort, portKind, groupByCorp, FLEET_PORTS_MAX,
} from '../../netpath/core.js';

const toolsPerm = requirePerm('tools');
const fullScopeOnly = fullScopeOnlyWith('통신 경로 점검은 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.');
const view = [toolsPerm, fullScopeOnly];
const MASKED = '(주소 가림)';
const DB_DOWN = { ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' };
const FLOW_DOWN = { ok: false, reason: '흐름 DB 를 열지 못했습니다.' };
const devKey = (a, c, k) => `${a}\u0000${c}\u0000${k}`;
const qstr = (v, n = 128) => (typeof v === 'string' ? v.slice(0, n) : '');
const isEdge = () => !!config.agent?.centralUrl;
const V4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const ipOk = (s) => typeof s === 'string' && fstore.FLOW_IP_RE.test(s.toLowerCase());
/** 한 서버의 주소 상한(VM 이 주소를 많이 가져도 흐름 조회는 이만큼만 — 넘으면 밝힌다). */
export const SUBJECT_IPS_MAX = 8;
export const FIND_MAX = 30;
const rangeOf = (req) => (Object.hasOwn(NETPATH_RANGES, req.query.range) ? req.query.range : '24h');
const dcName = () => { try { return new Map(listDatacenters().map((d) => [String(d.id), String(d.name || d.id)])); } catch { return new Map(); } };
const corpIdOfVc = (vc) => { try { return String(datacenterOfVcenter(vc) || ''); } catch { return ''; } };
/** 원천 기능 권한(사용자 재정의 포함 — issueFor 하나). 판정이 던지면 거부로 본다. */
export function sourceAccess(req) {
  const ok = (k) => { try { return !issueFor(req.user, k); } catch { return false; } };
  return { cvp: ok('cvp'), bm: ok('bm-usage'), guest: isAdminReq(req), cvpReason: (() => { try { return issueFor(req.user, 'cvp')?.reason || ''; } catch { return '권한을 확인하지 못했습니다.'; } })() };
}
const accessBits = (a) => `${a.cvp ? 'c1' : 'c0'}${a.bm ? 'b1' : 'b0'}${a.guest ? 'g1' : 'g0'}`;
const CVP_DENIED = (a) => ({ status: 403, body: { ok: false, reason: `통신 상대 · 경로 · 포트 값은 CVP 자료입니다 — ${a.cvpReason || 'CVP 기능 권한이 없습니다.'}` } });

/* ── 서버 후보(VM · ESXi 호스트 · 베어메탈) ─────────────────────────────────────────────────────────────────── */

/** 베어메탈 대상(이 노드 + 엣지 보관분). 실패하면 빈 목록 + 사유(후보에서 빠졌음을 밝힌다 — 무음 실패 금지). */
async function bmTargets() {
  const out = []; const errors = [];
  try {
    const { currentTargets } = await import('../../bmusage/poller.js');
    const tg = await currentTargets();
    const agent = config.agent?.name || '';
    for (const x of Array.isArray(tg?.targets) ? tg.targets : []) out.push({ via: 'local', agent, t: x, os: typeof x?.osHost === 'object' && x.osHost ? String(x.osHost.host || '') : String(x?.osHost || '') });
  } catch { errors.push('local'); }
  try {
    const { listEdgeBmUsage } = await import('../../central/bmUsageEdgePull.js');
    for (const rec of listEdgeBmUsage() || []) {
      for (const x of Array.isArray(rec?.snap?.targets) ? rec.snap.targets : []) out.push({ via: 'edge', agent: String(rec.agent || ''), t: x, os: String(x?.osHostName || '') });
    }
  } catch { errors.push('edge'); }
  return { list: out, errors };
}
const bmRawRef = (b) => `bm:${b.agent}\u0001${String(b.t?.key ?? '')}\u0001${String(b.t?.vcenterId ?? '')}`;

/**
 * 고르기 값 → 서버. vm:<id> · host:<id> 는 그대로(인벤토리 id), 베어메탈은 토큰(키가 주소일 수 있다).
 * @returns {Promise<{type:'vm'|'host'|'bm', name:string, vcenterId:string, ips:string[], ipsTruncated?:boolean, host?:{id:string,name:string}|null, vm?:object, bm?:object}|null>}
 */
async function subjectOf(ref, snap, acc = { bm: false }) {
  const r = String(ref || '');
  const v4first = (ips) => [...new Set(ips.filter(Boolean).map((x) => String(x).toLowerCase()).filter(ipOk))];
  if (r.startsWith('vm:')) {
    const v = (snap.vms || []).find((x) => x && String(x.id) === r.slice(3));
    if (!v) return null;
    const all = v4first([...(Array.isArray(v.ipAddresses) ? v.ipAddresses : []), v.ipAddress]);
    const h = (snap.hosts || []).find((x) => x && x.vcenterId === v.vcenterId && x.name === v.host) || null;
    return { type: 'vm', name: String(v.name || ''), vcenterId: String(v.vcenterId || ''), ips: all.slice(0, SUBJECT_IPS_MAX), ...(all.length > SUBJECT_IPS_MAX ? { ipsTruncated: true } : {}),
      host: h ? { id: String(h.id), name: String(h.name || '') } : null, vm: v };
  }
  if (r.startsWith('host:')) {
    const h = (snap.hosts || []).find((x) => x && String(x.id) === r.slice(5));
    if (!h) return null;
    return { type: 'host', name: String(h.name || ''), vcenterId: String(h.vcenterId || ''), ips: v4first([h.mgmtIp, h.ip]).slice(0, SUBJECT_IPS_MAX), host: { id: String(h.id), name: String(h.name || '') } };
  }
  if (r.startsWith('bm:') || r.startsWith('masked-')) {
    if (!acc.bm) return null;   // 베어메탈 사용률 권한이 없으면 베어메탈 서버를 고를 수 없다(후보에도 없다)
    const { list } = await bmTargets();
    const raw = resolveMaskedToken(r, list.map(bmRawRef));
    const b = raw ? list.find((x) => bmRawRef(x) === raw) : null;
    if (!b) return null;
    return { type: 'bm', name: String(b.t?.name || b.t?.key || ''), vcenterId: String(b.t?.vcenterId || ''), ips: v4first([b.os]).slice(0, SUBJECT_IPS_MAX), host: null, bm: b };
  }
  return null;
}

/* ── 통신 상대(흐름 기록) ──────────────────────────────────────────────────────────────────────────────────── */

/**
 * 이 서버 주소들의 대화 → 상대. 법인끼리 같은 사설 주소를 쓰면 다른 법인의 대화가 섞이므로 **그 서버 법인을 맡은 노드의 흐름만** 본다
 *   (agentCorps — 등록부 CVP 의 법인). 법인을 모르거나 맡은 노드가 없으면 전 노드에서 찾고 corpUnmatched 로 밝힌다.
 */
async function partnersFor(subject, range, hx) {
  const s = loadFlowSettings();
  const now = Math.floor(Date.now() / 60_000) * 60_000;
  const plan = planRange(NETPATH_RANGES[range], { now, edge: isEdge(), edgeHourlyDays: s.edgeHourlyDays, dailyDays: s.centralDailyDays });
  const part = plan.parts[0];
  const servers = listServers();
  const corpsOf = agentCorps(servers);
  const corp = corpIdOfVc(subject.vcenterId);
  const mine = corp ? new Set([...corpsOf].filter(([, set]) => set.has(corp)).map(([a]) => a)) : new Set();
  const agents = mine.size ? mine : null;
  const rows = []; let truncated = false; let unavailable = false;
  for (const ip of subject.ips) {
    const r = await fstore.rangeConvFor({ res: part.res, from: part.from, to: part.to, ip, agents, stop: hx.check });
    if (r.unavailable) { unavailable = true; break; }
    for (const x of r.rows) rows.push(x);
    if (r.truncated) truncated = true;
    hx.check();
  }
  if (unavailable) return { unavailable: true };
  const p = partnersOf(subject.ips, rows);
  // 첫 기록 시각 — 맡은 노드가 여럿이면 노드마다(earliest 는 노드 하나일 때만 그 노드를 본다 — 여럿이면 전 노드 최솟값이라 이 서버 노드보다 이를 수 있다)
  let firstTs = null;
  for (const a of agents ? [...agents] : [null]) {
    const e = await fstore.earliest(part.res, a == null ? {} : { agents: new Set([a]) });
    const t = numOrNull(e?.ts);
    if (t != null && (firstTs == null || t < firstTs)) firstTs = t;
  }
  return { plan, part, p, rows: rows.length, truncated, corpUnmatched: !agents, agents, enabled: !!s.enabled, firstTs, labels: nodeLabels(servers), corpsOf };
}

/** 상대 행 → 응답(이름 잇기 · 가림 · 토큰). */
function partnerView(x, { names, corpsOf, labels, admin, multiNode }) {
  const nm = nameFor(names, corpsOf.get(x.agent), x.ip);
  const named = nm && !nm.ambiguous ? nm : null;
  return {
    ref: maskedIdToken(`${x.agent}\u0001${x.ip}`),
    ip: admin ? x.ip : (named ? null : MASKED), name: named?.name || null, kind: named?.kind || null, ...(nm?.ambiguous ? { ambiguous: true } : {}),
    via: admin ? x.via : null, v4: V4.test(x.ip) && V4.test(String(x.via || '')),
    outBytes: x.outBytes, inBytes: x.inBytes, bytes: x.bytes, pkts: x.pkts, svcs: x.svcs,
    ...(multiNode ? { node: labels.get(x.agent)?.label || x.agent } : {}),
  };
}

/* ── 앞 구간 ──────────────────────────────────────────────────────────────────────────────────────────────── */

/** 게스트 NIC(게스트 스캔이 남긴 드롭 · 오류 이슈) — 이슈 없음과 스캔 안 함을 가른다. */
function guestFront(subject, sinceMs) {
  const vc = subject.vcenterId; const vm = subject.name;
  const since = Date.now() - sinceMs;
  const rows = getNetIssues(since).filter((r) => r.vcenterId === vc && r.vm === vm);
  const seen = netScanSeen(vc, vm);
  const by = new Map();
  for (const r of rows) {
    const a = by.get(r.iface) || { iface: String(r.iface || '').slice(0, 64), drop: 0, err: 0, events: 0, lastTs: 0, maxRate: null };
    a.drop += numOrNull(r.newDrop) ?? 0; a.err += numOrNull(r.newErr) ?? 0; a.events++; a.lastTs = Math.max(a.lastTs, Number(r.ts) || 0);
    const rate = numOrNull(r.dropRate); if (rate != null) a.maxRate = Math.max(a.maxRate ?? 0, rate);
    by.set(r.iface, a);
  }
  return { scanned: !!seen, scanIfaces: seen?.ifaces ?? 0, lastScanTs: seen?.lastTs ?? null, ifaces: [...by.values()].sort((a, b) => (b.drop + b.err) - (a.drop + a.err)) };
}

/** 베어메탈 NIC — 베어메탈 사용률 상세와 같은 판정(bmPerfView · useJudge '드롭 증가' · '오류 증가' — 최근 수집 간격의 증가분 + 연속 판정). */
async function bmFront(req, subject, snap) {
  const b = subject.bm;
  try {
    const { bmPerfView } = await import('./bmUsage.js');
    const fake = { user: req.user, params: { key: String(b.t?.key ?? '') }, query: { vcenterId: String(b.t?.vcenterId ?? '') }, body: {} };
    const v = await bmPerfView(fake, snap);
    if (!v || v.__status || v.ok === false) return { read: false, reason: 'no-target' };
    const e = v.entry;
    if (!e) return { read: false, reason: v.reason || (v.via === 'edge-none' ? 'edge-none' : 'no-sample'), via: v.via || null };
    const net = e.cells?.net || null;
    const basis = [...(net?.S?.basis || []), ...(net?.E?.basis || [])].filter((x) => x && (x.key === 'net_drop_delta' || x.key === 'net_err_delta'));
    const nics = Array.isArray(e.detail?.nics) ? e.detail.nics.slice(0, 32).map((x) => ({
      iface: String(x.iface || '').slice(0, 64), rxDrop: numOrNull(x.rxDropDelta), txDrop: numOrNull(x.txDropDelta), rxErr: numOrNull(x.rxErrDelta), txErr: numOrNull(x.txErrDelta), state: String(x.state || '').slice(0, 16),
    })) : null;
    return {
      read: true, via: v.via || null, ts: e.ts ?? null, rowStale: !!e.rowStale, intervalMs: v.intervalMs ?? null, freshMs: v.freshMs ?? null,
      cells: basis.map((x) => ({ key: x.key, label: x.label, value: x.value ?? null, unit: x.unit || '', code: x.code || null, ...(x.device ? { device: String(x.device).slice(0, 64) } : {}) })),
      ...(nics ? { nics } : {}), ...(e.cells ? {} : { detailOmitted: true }),
    };
  } catch { return { read: false, reason: 'error' }; }
}

/* ── 라우트 ──────────────────────────────────────────────────────────────────────────────────────────────── */

export function registerNetPath(api) {
  // 서버 후보
  api.get('/tools/net-path/find', ...view, async (req, res) => {
    const q = parseQuery(qstr(req.query.q));
    if (q.kind === 'empty') return res.status(400).json({ ok: false, reason: '서버 이름 · IP · MAC 중 하나를 넣어 주세요.' });
    if (q.kind === 'bad') return res.status(400).json({ ok: false, reason: q.reason });
    const admin = isAdminReq(req);
    const acc = sourceAccess(req);
    const v = q.kind === 'mac' ? q.mac : q.kind === 'ip' ? q.ip : q.name;
    return heavyJson(req, res, heavyKey('netpath-find', admin, accessBits(acc), q.kind, v), async (hx) => {
      const snap = store.get() || {};
      const vcName = new Map((snap.vcenters || []).map((x) => [x.id, x.name || x.id]));
      const dcs = dcName();
      const corpOf = (vc) => dcs.get(corpIdOfVc(vc)) || '';
      const subj = subjectsOf(q, snap);
      const hostIdOf = new Map((snap.hosts || []).filter(Boolean).map((h) => [`${h.vcenterId}\u0000${h.name}`, String(h.id)]));
      const out = subj.subjects.map((x) => ({
        ref: `${x.type}:${x.id}`, type: x.type, name: x.name, vcenterName: vcName.get(x.vcenterId) || x.vcenterId || '', corpName: corpOf(x.vcenterId),
        ...(x.type === 'vm' ? { host: x.host || '', hostKnown: hostIdOf.has(`${x.vcenterId}\u0000${x.host}`) } : {}),
        ips: admin ? x.ips : null, ipCount: x.ips.length,
      }));
      hx.check();
      // 베어메탈 — 이름 일부 또는 OS 주소(가상화 인벤토리에 없는 서버). MAC 은 베어메탈 등록부가 모른다.
      const bm = q.kind === 'mac' || !acc.bm ? { list: [], errors: [] } : await bmTargets();
      hx.check();
      for (const b of bm.list) {
        if (out.length >= FIND_MAX) break;
        const nm = String(b.t?.name || '');
        const hit = q.kind === 'ip' ? b.os === q.ip : q.kind === 'name' ? nm.toLowerCase().includes(q.name) : false;
        if (!hit) continue;
        const raw = bmRawRef(b);
        if (out.some((x) => x.ref === raw || x.ref === maskedIdToken(raw))) continue;
        out.push({ ref: maskedIdToken(raw), type: 'bm', name: nm || NAMELESS, vcenterName: vcName.get(b.t?.vcenterId) || '', corpName: corpOf(b.t?.vcenterId), via: b.via,
          ips: admin ? (b.os ? [b.os] : []) : null, ipCount: b.os && ipOk(b.os) ? 1 : 0 });
      }
      return { body: {
        ok: true, query: { kind: q.kind, value: q.kind === 'mac' && !admin ? MASKED : v }, rows: out.slice(0, FIND_MAX),
        truncated: subj.truncated || out.length > FIND_MAX, ...(bm.errors.length ? { bmUnread: bm.errors } : {}), ...(acc.bm ? {} : { bmDenied: true }),
        ...(isMockMode() ? { demo: true } : {}), ...(admin ? {} : { addressHidden: true }),
      } };
    }, { lane: 'light' });
  });

  // 서버 한 대 — 앞 구간 + 통신 상대
  api.get('/tools/net-path/server', ...view, async (req, res) => {
    kickDemo();
    const ref = qstr(req.query.ref, 300);
    if (!ref) return res.status(400).json({ ok: false, reason: '서버를 골라 주세요.' });
    const range = rangeOf(req);
    const admin = isAdminReq(req);
    const acc = sourceAccess(req);
    const now = Math.floor(Date.now() / 60_000) * 60_000;
    return heavyJson(req, res, heavyKey('netpath-server', admin, accessBits(acc), ref, range, now), async (hx) => {
      const snap = store.get() || {};
      const subject = await subjectOf(ref, snap, acc);
      if (!subject) return { status: 404, body: { ok: false, reason: '서버를 찾을 수 없습니다(인벤토리 · 베어메탈 목록에서 빠졌거나 다시 시작해 고르기 값이 바뀌었습니다 — 다시 찾아 주세요).' } };
      hx.check();
      const sinceMs = NETPATH_RANGES[range];
      const front = {
        ...(subject.type === 'vm' ? { guest: acc.guest ? guestFront(subject, sinceMs) : { adminOnly: true } } : {}),
        ...(subject.host ? { host: subject.host } : {}),
        ...(subject.type === 'bm' ? { bm: await bmFront(req, subject, snap) } : {}),
      };
      hx.check();
      const f = subject.ips.length && acc.cvp ? await partnersFor(subject, range, hx) : null;
      if (f?.unavailable) return { status: 503, body: FLOW_DOWN };
      const names = nameIndex(snap);
      const multiNode = !!f && new Set(f.p.rows.map((x) => x.agent)).size > 1;
      const dcs = dcName();
      return { body: {
        ok: true, range, sinceMs,
        subject: { type: subject.type, name: subject.name, vcenterName: (snap.vcenters || []).find((x) => x.id === subject.vcenterId)?.name || subject.vcenterId || '',
          corpName: dcs.get(corpIdOfVc(subject.vcenterId)) || '', ...(subject.type === 'vm' ? { host: subject.vm?.host || '' } : {}),
          ips: admin ? subject.ips : null, ipCount: subject.ips.length, ...(subject.ipsTruncated ? { ipsTruncated: true } : {}) },
        front,
        flow: f ? {
          enabled: f.enabled, res: f.part.res, from: f.part.from, to: f.part.to, rowsRead: f.rows, ...(f.truncated ? { rowsTruncated: true } : {}),
          partners: f.p.rows.map((x) => partnerView(x, { names, corpsOf: f.corpsOf, labels: f.labels, admin, multiNode })),
          partnersTotal: f.p.total, partnersTruncated: f.p.truncated, corpUnmatched: f.corpUnmatched, nodes: f.agents ? f.agents.size : null,
          firstTs: f.firstTs, topPerBucket: { node: TOP_NODE.conv, centralFine: TOP_FINE_CENTRAL.conv }, edge: isEdge(),
        } : !acc.cvp ? { cvpDenied: true, reason: acc.cvpReason } : { noIp: true },
        ...(isMockMode() ? { demo: true } : {}), ...(admin ? {} : { addressHidden: true }),
      } };
    });
  });

  // 상대까지 경로 + 홉 포트 드롭 · 오류
  api.get('/tools/net-path/path', ...view, async (req, res) => {
    kickDemo();
    const ref = qstr(req.query.ref, 300); const peer = qstr(req.query.peer, 64);
    if (!ref || !peer) return res.status(400).json({ ok: false, reason: '서버와 통신 상대를 골라 주세요.' });
    const range = rangeOf(req);
    const admin = isAdminReq(req);
    const acc = sourceAccess(req);
    if (!acc.cvp) { const d = CVP_DENIED(acc); return res.status(d.status).json(d.body); }
    const now = Math.floor(Date.now() / 60_000) * 60_000;
    return heavyJson(req, res, heavyKey('netpath-path', admin, accessBits(acc), ref, peer, range, now), async (hx) => {
      const snap = store.get() || {};
      const subject = await subjectOf(ref, snap, acc);
      if (!subject) return { status: 404, body: { ok: false, reason: '서버를 찾을 수 없습니다 — 다시 찾아 주세요.' } };
      const f = subject.ips.length ? await partnersFor(subject, range, hx) : null;
      if (f?.unavailable) return { status: 503, body: FLOW_DOWN };
      const x = f ? f.p.rows.find((r) => maskedIdToken(`${r.agent}\u0001${r.ip}`) === peer) : null;
      if (!x) return { status: 404, body: { ok: false, reason: '이 상대가 지금 범위의 흐름 기록에 없습니다(시간이 지나 범위 밖으로 나갔을 수 있습니다) — 통신 상대를 다시 읽어 주세요.' } };
      const names = nameIndex(snap);
      const pv = partnerView(x, { names, corpsOf: f.corpsOf, labels: f.labels, admin, multiNode: false });
      if (!pv.v4) return { body: { ok: true, range, peer: pv, noPath: 'ipv6', ...(admin ? {} : { addressHidden: true }) } };
      const r = await pathCompute(parseQuery(x.via), parseQuery(x.ip), hx, { admin });
      if (r.status) return r;
      hx.check();
      // 경로 위 장비의 포트 이름(포트 표의 이름 — LLDP · MAC 표가 쓴 표기와 다를 수 있어 정규화 이름으로 잇는다) · 채널 멤버
      const devs = new Map();
      const noteDev = (d) => { if (d && !devs.has(d)) { const [a, c, k] = d.split('\u0000'); devs.set(d, { agent: a, cvpId: c, key: k }); } };
      for (const p of r.internal.paths) for (const h of p) noteDev(h.dev);
      for (const h of r.internal.bSide || []) noteDev(h.dev);
      for (const e of r.internal.ends) if (e) noteDev(e.dev);
      const pr = devs.size ? await cdb.portRowsOf([...devs.values()], { limit: 50_000 }) : { rows: [] };
      hx.check();
      const stored = new Map(); const members = new Map();
      for (const row of pr.rows || []) {
        const dk = devKey(row.agent, row.cvpId, row.key);
        stored.set(`${dk}\u0000${normPort(row.port)}`, row.port);
        if (row.lag) { const lk = `${dk}\u0000${normPort(row.lag)}`; if (!members.has(lk)) members.set(lk, []); members.get(lk).push(row.port); }
      }
      const realName = (dev, port) => stored.get(`${dev}\u0000${normPort(port)}`) || port;
      const membersOf = (dev, port) => members.get(`${dev}\u0000${normPort(port)}`) || [];
      const hp = hopPorts({
        paths: r.internal.paths.map((p) => p.map((h) => ({ dev: h.dev, inPort: h.inPort && realName(h.dev, h.inPort), outPort: h.outPort && realName(h.dev, h.outPort) }))),
        bSide: r.internal.bSide ? r.internal.bSide.map((h) => ({ dev: h.dev, inPort: h.inPort && realName(h.dev, h.inPort), outPort: h.outPort && realName(h.dev, h.outPort) })) : null,
        ends: r.internal.ends.map((e) => (e ? { dev: e.dev, port: realName(e.dev, e.port) } : null)),
      }, membersOf);
      const sinceMs = NETPATH_RANGES[range];
      // 포트당 표본 상한 = 창 ÷ 최소 수집 주기(1분) + 여유 — 7일이면 1만여 행. 포트 둘씩 읽고 양보한다(한 번에 16포트 × 1만 행을 동기로 읽지 않는다).
      const limit = Math.ceil(sinceMs / CVP_LIMITS.intervalMs.min) + 60;
      const winNow = Date.now(); const winFrom = winNow - sinceMs;
      const sums = new Map();
      const yy = createYielder(15);
      for (let i = 0; i < hp.ports.length; i += 2) {
        const part = hp.ports.slice(i, i + 2).map((p) => { const [a, c, k] = p.dev.split('\u0000'); return { agent: a, cvpId: c, key: k, port: p.port }; });
        const m = await cdb.portWindowSums(part, { sinceMs, limit, span: true, now: winNow });
        for (const [k, v] of m) sums.set(k, v);
        await yy(); hx.check();
      }
      // 원시 표본 보관일보다 긴 창이면 보관된 만큼만 더했다(밝힌다)
      let keepDays = null; try { keepDays = numOrNull(loadCvpSettings()?.rawRetentionDays); } catch { keepDays = null; }
      const clipped = keepDays != null && keepDays * 86_400_000 < sinceMs ? { keepDays } : null;
      const win = { since: winFrom, span: sinceMs };
      const stOf = (dev, port) => (port ? portState(sums.get(`${dev}\u0000${realName(dev, port)}`), win) : null);
      const memberSt = (dev, port) => (port ? membersOf(dev, realName(dev, port)).map((mb) => ({ port: mb, st: portState(sums.get(`${dev}\u0000${mb}`), win) })) : []);
      const annot = (hDev, hBody) => {
        const inM = memberSt(hDev.dev, hDev.inPort); const outM = memberSt(hDev.dev, hDev.outPort);
        return { ...hBody, inSt: stOf(hDev.dev, hDev.inPort), outSt: stOf(hDev.dev, hDev.outPort), ...(inM.length ? { inMembers: inM } : {}), ...(outM.length ? { outMembers: outM } : {}) };
      };
      // 끝 이름 — ⑭ 는 사용자가 넣은 글자를 되돌려 주지만 여기 주소는 서버가 흐름에서 꺼낸 것이다: 이름으로 바꾸고 비관리자 판본에는 주소를 싣지 않는다
      const body = { ...r.body,
        a: { ...r.body.a, label: subject.name || (admin ? x.via : MASKED), ip: admin ? r.body.a.ip : null },
        b: { ...r.body.b, label: pv.name || (admin ? x.ip : MASKED), ip: admin ? r.body.b.ip : null } };
      const paths = body.paths.map((p, i) => ({ ...p, hops: p.hops.map((h, j) => annot(r.internal.paths[i][j], h)) }));
      const bSide = body.bSide && r.internal.bSide ? body.bSide.map((h, j) => annot(r.internal.bSide[j], h)) : body.bSide;
      // 판정 — 갈래마다(채널이면 채널 값과 멤버 값을 함께 센다)
      const verdictOf = (hops) => pathVerdict(hops.map((h) => ({ hostname: h.hostname, ports: [
        ...(h.inSt ? [{ port: h.inPort, side: 'in', st: h.inSt }] : []), ...(h.inMembers || []).map((m) => ({ port: m.port, side: 'in', st: m.st })),
        ...(h.outSt ? [{ port: h.outPort, side: 'out', st: h.outSt }] : []), ...(h.outMembers || []).map((m) => ({ port: m.port, side: 'out', st: m.st })),
      ] })));
      return { body: {
        ok: true, range, sinceMs, peer: pv,
        path: { ...body, paths, ...(bSide ? { bSide } : {}) },
        verdicts: paths.map((p) => verdictOf(p.hops)), ...(bSide ? { bSideVerdict: verdictOf(bSide) } : {}),
        ports: hp.ports.length, ...(hp.truncated ? { portsTruncated: true } : {}), ...(clipped ? { retentionClipped: clipped } : {}),
        samplesTruncated: [...sums.values()].filter((v) => v?.truncated).length,
        ...(isMockMode() ? { demo: true } : {}), ...(admin ? {} : { addressHidden: true }),
      } };
    });
  });

  // 법인 현황 — 드롭 · 오류가 늘어난 포트 → 그 포트를 쓰는 서버
  api.get('/tools/net-path/fleet', ...view, async (req, res) => {
    kickDemo();
    const days = [1, 7, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 1;
    const admin = isAdminReq(req);
    const acc = sourceAccess(req);
    if (!acc.cvp) { const d = CVP_DENIED(acc); return res.status(d.status).json(d.body); }
    return heavyJson(req, res, heavyKey('netpath-fleet', admin, accessBits(acc), days), async (hx) => {
      const b = await baseOf({ withPorts: false });
      hx.check();
      if (!b) return { status: 503, body: DB_DOWN };
      const devInfo = new Map(b.devices.map((d) => [devKey(d.agent, d.cvpId, d.key), { corpName: d.corpName || '', hostname: !admin && nameFromMacKey(d.hostname, d.key) ? NAMELESS : (d.hostname || d.key), d }]));
      const ew = await cdb.errWindow({ days, stop: hx.stop });
      hx.check();
      if (ew.unavailable) return { status: 503, body: DB_DOWN };
      const picked = dropPortsOf(ew.map, devInfo);
      // 포트 종류 — 드롭 포트가 있는 장비만 LLDP 를 읽는다(스위치 사이 · 가상화 호스트 · 가장자리)
      const snap = store.get() || {};
      const idx = switchIndex(b.devices);
      const hostNames = hostNamesOf(snap);
      const ups = new Map(); const hostPorts = new Map(); const lldpUnread = new Set();
      const y = createYielder(15);
      for (const dk of new Set(picked.rows.map((r) => r.dev))) {
        const { d } = devInfo.get(dk);
        const l = await cdb.lldpForDevice(d.agent, d.cvpId, d.key);
        if (l.unavailable) return { status: 503, body: DB_DOWN };
        if (!l.read) { lldpUnread.add(dk); continue; }
        const rows = l.rows.map((r) => ({ ...r, agent: d.agent, cvpId: d.cvpId, key: d.key }));
        ups.set(dk, uplinkPortsOf(rows, idx).get(dk) || new Set());
        const hp = hostPortsOf(rows, hostNames).get(dk);
        if (hp) hostPorts.set(dk, hp);
        await y(); hx.check();
      }
      const lagRows = await cdb.lagMembers();
      const lagMap = new Map((lagRows.rows || []).map((r) => [`${devKey(r.agent, r.cvpId, r.key)}\u0000${normPort(r.port)}`, r.lag]));
      const lagOf = (dev, port) => lagMap.get(`${dev}\u0000${normPort(port)}`) || null;
      // 가장자리 · 호스트 포트만 그 포트에서 배운 MAC 을 읽는다(채널 멤버면 채널 이름으로도) — 스위치 사이 포트는 지나는 서버가 너무 많아 이름을 늘어놓지 않는다
      const kinds = picked.rows.map((r) => (lldpUnread.has(r.dev) ? 'unknown' : portKind(r.dev, r.port, { uplinks: ups, hostPorts, lagOf, norm: normPort })));
      const ask = [];
      picked.rows.forEach((r, i) => {
        if (kinds[i] === 'uplink') return;
        const { d } = devInfo.get(r.dev);
        ask.push({ agent: d.agent, cvpId: d.cvpId, key: d.key, port: r.port });
        const lag = lagOf(r.dev, r.port);
        if (lag) ask.push({ agent: d.agent, cvpId: d.cvpId, key: d.key, port: lag });
      });
      const fdb = ask.length ? await cdb.fdbByPorts(ask, { stop: hx.check }) : { map: new Map() };
      if (fdb.unavailable) return { status: 503, body: DB_DOWN };
      const macIdx = macIndexOf(snap);
      const vcName = new Map((snap.vcenters || []).map((x) => [x.id, x.name || x.id]));
      const rows = picked.rows.map((r, i) => {
        const info = devInfo.get(r.dev);
        const base = { corpName: info.corpName, hostname: info.hostname, port: r.port, kind: kinds[i], inDrop: r.inDrop, outDrop: r.outDrop, inErr: r.inErr, outErr: r.outErr, drop: r.drop, err: r.err, days: r.days };
        const lag = lagOf(r.dev, r.port);
        if (lag) base.lag = lag;
        if (kinds[i] === 'uplink') return base;
        const got = [fdb.map.get(`${r.dev}\u0000${r.port}`), lag ? fdb.map.get(`${r.dev}\u0000${lag}`) : null].filter(Boolean);
        // 읽지 못한 포트(조회 상한 밖)는 '배운 MAC 없음' 과 다르다 — 서버를 붙이지 않고 못 읽음으로 밝힌다
        if (!got.length) return { ...base, macsUnread: true };
        const so = serversOnPort(got.flatMap((g) => g.macs), macIdx);
        return { ...base, servers: so.servers.map((s) => ({ type: s.type, name: s.name, vcenterName: vcName.get(s.vcenterId) || s.vcenterId, ...(s.host ? { host: s.host } : {}), ref: `${s.type}:${s.id}` })),
          serversTotal: so.serversTotal, unknownMacs: so.unknownMacs, macs: so.macs, ...(got.some((g) => g.truncated) ? { macsTruncated: true } : {}) };
      });
      return { body: {
        ok: true, days, from: ew.from, corps: groupByCorp(rows), total: picked.total, truncated: picked.truncated, max: FLEET_PORTS_MAX,
        devices: b.devices.length, lldpUnread: lldpUnread.size, ...(b.portsUnread ? { portsUnread: b.portsUnread } : {}), ...(fdb.skipped ? { fdbSkipped: fdb.skipped } : {}),
        ...(isMockMode() ? { demo: true } : {}), ...(admin ? {} : { addressHidden: true }),
      } };
    });
  });
}

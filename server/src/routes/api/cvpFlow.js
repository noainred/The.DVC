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
 *   버린 송신원 주소 · 장비 주소는 관리자에게만.
 * 판정 · 합산은 cvp/flow/{agg,store}.js 하나 — 웹은 그리기만. 무거운 범위 조회는 heavyGate(동시 상한 · 같은 조회 합류).
 * 해상도: 1 · 6시간 = 5분 행 · 24시간 · 7일 = 시간 행 · 30일 넘으면 중앙은 하루 행(근사 — 시간별 상위 N 의 합) + 어제부터는 시간 행 · 엣지는 시간 행(보관 30일).
 */
import { requireRole, requirePerm } from '../../auth/auth.js';
import { isAdminReq } from '../../auth/addressMask.js';
import { logAudit } from '../../audit.js';
import { fullScopeOnlyWith, fullReadWriteScopeOnlyWith, requireSettingsOwner } from '../admin/shared.js';
import { ownOtpGate } from './reauth.js';
import { config } from '../../config.js';
import { store as invStore } from '../../store.js';
import { listServers } from '../../cvp/registry.js';
import { corpResolver } from '../../cvp/overview.js';
import { listDatacenters } from '../../datacenter/store.js';
import { heavyJson, heavyKey } from '../../cvp/heavyGate.js';
import * as cdb from '../../cvp/db.js';
import { switchIndex, uplinkPortsOf, normPort } from '../../cvp/topology.js';
import { ipToNum, numToIp } from '../../util/ipv4.js';
import { capStr } from '../../util/capStr.js';
import { DIMS, mergeTops, localDayStart } from '../../cvp/flow/agg.js';
import { ifNameOf } from '../../cvp/flow/ifname.js';
import * as fstore from '../../cvp/flow/store.js';
import { loadFlowSettings, saveFlowSettings, addFlowSources, flowSettingsLoadError, LIMITS as FLOW_LIMITS, SOURCES_MAX, SOURCE_PREFIX_MIN } from '../../cvp/flow/settings.js';
import { flowReceiverStatus } from '../../cvp/flow/receiver.js';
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
const H = 3600_000; const D = 86_400_000;
/** 범위 — 화면 칩과 같은 값. */
export const RANGES = Object.freeze({ '1h': H, '6h': 6 * H, '24h': D, '7d': 7 * D, '30d': 30 * D, '90d': 90 * D, '400d': 400 * D });
export const TOP_MAX = 100;
const isEdge = () => !!config.agent?.centralUrl;
const dcList = () => { try { return listDatacenters().map((d) => ({ id: String(d.id), name: String(d.name || d.id) })); } catch { return []; } };

/**
 * 해상도 고르기(순수). 중앙의 30일 넘는 범위는 하루 행 + (어제 시작부터) 시간 행 — 하루 행은 지난날만 있다(rollDays).
 * @returns {{ parts:Array<{res:number, from:number, to:number}>, approx:boolean, clipped?:number }}
 */
export function planRange(rangeMs, { now = Date.now(), edge = false, edgeHourlyDays = 30, dailyDays = 400 } = {}) {
  const to = now; let from = now - rangeMs;
  if (rangeMs <= 6 * H) return { parts: [{ res: 300, from, to }], approx: false };
  if (rangeMs <= 7 * D) return { parts: [{ res: 3600, from, to }], approx: false };
  if (edge) {
    const keep = now - edgeHourlyDays * D;
    const clipped = from < keep ? keep : null;
    if (clipped) from = keep;
    return { parts: [{ res: 3600, from, to }], approx: false, ...(clipped ? { clipped } : {}) };
  }
  const keepDay = now - dailyDays * D;
  const clipped = from < keepDay ? keepDay : null;
  if (clipped) from = keepDay;
  const b = localDayStart(localDayStart(now) - 1);   // 어제 시작(현지 자정 — 서머타임 날도 맞게) — 그 앞은 하루 행이 만들어져 있다(끝난 지 하루 넘음)
  return { parts: [{ res: 86_400, from: localDayStart(from), to: b }, { res: 3600, from: b, to }], approx: true, ...(clipped ? { clipped } : {}) };
}

/** 엣지(agent) → 표시 이름(법인). '' = 이 노드가 직접 받은 것. */
function nodeLabels(servers) {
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

/** 주소 → 이름(VM · 호스트) — 스냅샷마다 한 번 만든다. */
const _nameIdx = new WeakMap();
function nameIndex(snap) {
  if (!snap || typeof snap !== 'object') return new Map();
  const hit = _nameIdx.get(snap);
  if (hit) return hit;
  const m = new Map();
  for (const v of Array.isArray(snap.vms) ? snap.vms : []) {
    const ips = new Set([...(Array.isArray(v?.ipAddresses) ? v.ipAddresses : []), v?.ipAddress].filter((x) => typeof x === 'string' && x));
    for (const ip of ips) { const k = ip.toLowerCase(); if (!m.has(k)) m.set(k, { name: String(v.name || ''), kind: 'vm' }); }
  }
  for (const h of Array.isArray(snap.hosts) ? snap.hosts : []) {
    for (const ip of [h?.mgmtIp, ipToNum(h?.name) != null ? h.name : null]) {
      if (typeof ip !== 'string' || !ip) continue;
      const n = ipToNum(ip); const k = n != null ? numToIp(n) : ip.toLowerCase();
      if (!m.has(k)) m.set(k, { name: String(h.name || ''), kind: 'host' });
    }
  }
  _nameIdx.set(snap, m);
  return m;
}

/** 행 하나 풀어 보기(순수에 가깝다 — 이름 · 장비 · 포트 잇기 · 가림). */
function explain(dim, k, { names, devByExp, portsByDev, admin }) {
  const end = (ip) => {
    const nm = names.get(ip) || devByExp.get(ip)?.asEnd || null;
    return { ip: admin ? ip : (nm ? null : MASKED), name: nm?.name || null, kind: nm?.kind || null };
  };
  if (dim === 'src' || dim === 'dst') return { end: end(k) };
  if (dim === 'app') { const [p, s] = k.split('|'); return { proto: p === '' ? null : Number(p), svc: s === '' ? null : Number(s) }; }
  if (dim === 'iface') {
    const [ex, i] = k.split('|');
    const dev = devByExp.get(ex) || null;
    const ports = dev ? portsByDev.get(`${dev.agent}\u0000${dev.cvpId}\u0000${dev.key}`) || null : null;
    const nm = ifNameOf(Number(i), ports);
    return { exporter: admin ? ex : (dev?.hostname ? null : MASKED), device: dev?.hostname || null, ifIndex: Number(i), port: nm.name, portBasis: nm.basis };
  }
  const [ends, p, s] = k.split('|'); const [a, b] = ends.split('>');
  return { src: end(a), dst: end(b), proto: p === '' ? null : Number(p), svc: s === '' ? null : Number(s) };
}

export function registerCvpFlow(api) {
  // ── 범위 상위 N ─────────────────────────────────────────────────────────────────────────────────────────────
  api.get('/tools/cvp/flow', ...view, async (req, res) => {
    const admin = isAdminReq(req);
    const range = Object.hasOwn(RANGES, req.query.range) ? req.query.range : '24h';
    const dim = DIMS.includes(req.query.dim) ? req.query.dim : 'conv';
    const agentQ = typeof req.query.agent === 'string' ? req.query.agent.slice(0, 128) : null;
    const n = Math.max(10, Math.min(TOP_MAX, Number.parseInt(req.query.n, 10) || 50));
    const s = loadFlowSettings();
    // 범위를 끝 시각 1분 단위로 맞춘다(같은 1분 안 조회는 같은 계산에 합류)
    const now = Math.floor(Date.now() / 60_000) * 60_000;
    return heavyJson(req, res, heavyKey('flow', admin, range, dim, agentQ ?? '*', n, now), async (hx) => {
      const servers = listServers();
      const labels = nodeLabels(servers);
      const agents = agentQ == null ? null : new Set([agentQ]);
      const plan = planRange(RANGES[range], { now, edge: isEdge(), edgeHourlyDays: s.edgeHourlyDays, dailyDays: s.centralDailyDays });
      const tops = []; let rowsRead = 0;
      const buckets = [];
      for (const p of plan.parts) {
        if (p.to <= p.from) continue;
        const t = await fstore.rangeTop({ res: p.res, dim, from: p.from, to: p.to, agents, n: 2000, stop: hx.check });
        if (t.unavailable) return { status: 503, body: DB_DOWN };
        tops.push(t.top); rowsRead += t.rows;
        const b = await fstore.rangeBuckets({ res: p.res, from: p.from, to: p.to, agents });
        if (b.unavailable) return { status: 503, body: DB_DOWN };
        for (const r of b.rows) buckets.push({ ...r, res: p.res });
        hx.check();
      }
      const m = mergeTops(tops, n);
      // 합계(노드 줄의 정확한 합) — 순위 몫(share)의 분모
      const tot = { bytes: 0, pkts: 0, samples: 0, unparsed: 0, unscaled: 0, dup: 0, throttled: 0, overflow: 0, partialBuckets: 0, buckets: buckets.length };
      const seriesMap = new Map();
      const seriesRes = plan.parts[0].res === 86_400 ? 86_400 : plan.parts[0].res;
      for (const b of buckets) {
        tot.bytes += b.bytes; tot.pkts += b.pkts; tot.samples += b.samples; tot.unparsed += b.unparsed; tot.unscaled += b.unscaled; tot.dup += b.dup; tot.throttled += b.throttled; tot.overflow += b.overflow;
        if (b.partial) tot.partialBuckets += 1;
        const key = seriesRes === 86_400 ? localDayStart(b.ts) : b.ts;
        const cur = seriesMap.get(key) || { ts: key, bytes: 0, partial: false, nodes: 0 };
        cur.bytes += b.bytes; cur.partial = cur.partial || b.partial || (b.res === 3600 && seriesRes === 86_400); cur.nodes += 1;
        seriesMap.set(key, cur);
      }
      const series = [...seriesMap.values()].sort((a, b) => a.ts - b.ts);
      // 이름 · 장비 · 포트 잇기
      const names = nameIndex(invStore.get());
      const ex = await fstore.listExporters({ agents });
      const devByExp = new Map();
      for (const e of ex.rows || []) if (e.cvpId && !devByExp.has(e.exporter)) devByExp.set(e.exporter, { agent: e.agent, cvpId: e.cvpId, key: e.key, hostname: e.hostname, asEnd: e.hostname ? { name: e.hostname, kind: 'switch' } : null });
      const portsByDev = new Map();
      if (dim === 'iface') {
        const devs = [...new Map(m.top.map((x) => devByExp.get(x[0].split('|')[0])).filter(Boolean).map((d) => [`${d.agent}\u0000${d.cvpId}\u0000${d.key}`, d])).values()];
        // 엣지 행의 장비는 중앙 cvp DB 에서 엣지 agent 로, 중앙 직접은 '' 로 — 흐름 agent 와 CVP agent 는 같은 이름이다(같은 등록부)
        const pr = devs.length ? await cdb.portRowsOf(devs.map((d) => ({ agent: d.agent, cvpId: d.cvpId, key: d.key })), { limit: 50_000 }) : { rows: [] };
        for (const r of pr.rows || []) { const k = `${r.agent}\u0000${r.cvpId}\u0000${r.key}`; if (!portsByDev.has(k)) portsByDev.set(k, new Set()); portsByDev.get(k).add(r.port); }
      }
      const rows = m.top.map(([k, bytes, pkts]) => ({ k: admin ? k : null, bytes, pkts, share: tot.bytes > 0 ? bytes / tot.bytes : null, ...explain(dim, k, { names, devByExp, portsByDev, admin }) }));
      const topSum = m.top.reduce((a, x) => a + x[1], 0);
      const earliest = await fstore.earliest(plan.parts[0].res);
      return { body: {
        range, dim, res: plan.parts.map((p) => p.res), from: plan.parts[0].from, to: now, approx: plan.approx, ...(plan.clipped ? { clippedFrom: plan.clipped } : {}),
        nodes: [...labels.values()], agent: agentQ, rows, rowsRead,
        total: { ...tot, outsideTop: Math.max(0, tot.bytes - topSum) },
        series, firstTs: earliest.ts ?? null, enabled: s.enabled, ...(admin ? {} : { addressHidden: true }),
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
    const maskRecv = (r) => (r && !admin ? { ...r, rejected: (r.rejected || []).map((x) => ({ ...x, addr: MASKED })) } : r);
    const now = Date.now();
    // 이 노드가 직접 받은 장비 줄은 메모리가 최신이다(DB 는 5분마다) — DB 줄 위에 메모리 줄을 덮는다(재기동 직후 메모리가 비어도 DB 줄은 남는다)
    const localRows = (await import('../../cvp/flow/receiver.js')).exporterRows();
    const merged = new Map((ex.rows || []).map((r) => [`${r.agent}\u0000${r.exporter}\u0000${r.proto}`, r]));
    for (const r of localRows) merged.set(`\u0000${r.exporter}\u0000${r.proto}`, { ...r, agent: '' });
    const rows = [...merged.values()].map((r) => ({
      ...r, exporter: admin ? r.exporter : (r.hostname ? null : MASKED), nodeLabel: labels.get(r.agent)?.label || r.agent,
      stale: r.lastAt == null || now - r.lastAt > 15 * 60_000,
    }));
    const wk = flowWorkerStatus();
    res.json({
      ok: true, node: isEdge() ? 'edge' : 'central', enabled: s.enabled,
      settings: { sflowPort: s.sflowPort, ipfixPort: s.ipfixPort, bind: s.bind, maxPps: s.maxPps, ipfixDefaultRate: s.ipfixDefaultRate, extraSources: admin ? s.extraSources : s.extraSources.map(() => MASKED),
        fineHours: s.fineHours, edgeHourlyDays: s.edgeHourlyDays, centralHourlyDays: s.centralHourlyDays, centralDailyDays: s.centralDailyDays },
      ...(loadError ? { loadError: { reason: capStr(String(loadError.reason || ''), 300), at: loadError.at || null } } : {}),
      local: maskRecv(local), nodes: (nodes.rows || []).filter((n) => n.agent !== '').map((n) => ({ agent: n.agent, label: labels.get(n.agent)?.label || n.agent, at: n.at, status: maskRecv(n.status) })),
      exporters: rows, db: stats.unavailable ? null : stats, push: wk.push || null, lastRun: wk.lastRun, ...(admin ? {} : { addressHidden: true }),
    });
  });

  // ── 설정 문구(장비 한 대) ─────────────────────────────────────────────────────────────────────────────────
  api.get('/tools/cvp/flow/snippet', ...view, async (req, res) => {
    const cvpId = typeof req.query.cvpId === 'string' ? req.query.cvpId.slice(0, 128) : '';
    const key = typeof req.query.key === 'string' ? req.query.key.slice(0, 200) : '';
    const kind = req.query.kind === 'ipfix' ? 'ipfix' : 'sflow';
    const addrIn = typeof req.query.addr === 'string' ? req.query.addr.trim().slice(0, 64) : '';
    const addr = addrIn && (ipToNum(addrIn) != null || /^[0-9a-f:]{2,45}$/i.test(addrIn)) ? addrIn : '<수집기 주소>';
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
    const phys = (pr.rows || []).filter((r) => /^ethernet/i.test(r.port));
    const upList = ups ? phys.filter((r) => ups.has(normPort(r.port))).map((r) => r.port) : [];
    const edgeList = ups ? phys.filter((r) => !ups.has(normPort(r.port)) && r.oper === 'up').map((r) => r.port) : [];
    const s = loadFlowSettings();
    const port = kind === 'ipfix' ? s.ipfixPort : s.sflowPort;
    const L = [];
    if (kind === 'sflow') {
      L.push(`! 포탈 트래픽 흐름(sFlow) — ${dev.hostname || key}`, "! 넣기 전 'show running-config | section sflow' 로 지금 값을 확인하세요. 관리 포트가 VRF 안이면 'sflow vrf <VRF> destination …' · 'sflow vrf <VRF> source-interface …' 꼴입니다.");
      L.push(`sflow sample ${rate}`, 'sflow polling-interval 30', `sflow destination ${addr} ${port || 6343}`, 'sflow source-interface Management1', 'sflow run', '!');
      if (upList.length) {
        L.push('! 스위치 사이 포트(LLDP 이웃이 CVP 스위치) — 같은 흐름을 두 번 세지 않게 표본에서 뺍니다');
        for (const p of upList) L.push(`interface ${p}`, '   no sflow enable', '!');
      }
    } else {
      L.push(`! 포탈 트래픽 흐름(IPFIX — flow tracking sampled) — ${dev.hostname || key}`, '! ⚠ EOS 판본마다 문법이 다릅니다(추정 문구) — Arista 문서와 show running-config 로 확인한 뒤 넣으세요.');
      L.push('flow tracking sampled', `   sample ${rate}`, '   tracker PORTAL', '      record export on interval 60000', '      exporter PORTAL',
        `         collector ${addr} port ${port || 4739}`, '         local interface Management1', '         template interval 60000', '   no shutdown', '!');
      if (edgeList.length) {
        L.push('! 가장자리 포트(스위치 사이 포트 제외 · 링크 올라온 포트) — 들어오는 흐름만 표본합니다');
        for (const p of edgeList.slice(0, 256)) L.push(`interface ${p}`, '   flow tracker sampled PORTAL', '!');
      }
    }
    res.json({
      ok: true, kind, hostname: dev.hostname || key, text: L.join('\n'), addrGiven: addr !== '<수집기 주소>', port: port || null, portOff: !port, rate,
      uplinks: upList, lldpRead: !!l.read, edgePorts: edgeList.length, ...(edgeList.length > 256 ? { edgeTruncated: edgeList.length - 256 } : {}),
    });
  });

  // ── 설정 ─────────────────────────────────────────────────────────────────────────────────────────────────
  api.get('/tools/cvp/flow/settings', ...adminView, (_req, res) => {
    let loadError = null;
    try { loadError = flowSettingsLoadError(); } catch (e) { loadError = { reason: e?.message || String(e) }; }
    res.json({ ok: true, settings: loadFlowSettings(), limits: FLOW_LIMITS, sourcesMax: SOURCES_MAX, sourcePrefixMin: SOURCE_PREFIX_MIN, node: isEdge() ? 'edge' : 'central',
      ...(loadError ? { loadError: { reason: capStr(String(loadError.reason || ''), 300) } } : {}) });
  });
  api.put('/tools/cvp/flow/settings', ...write, (req, res) => {
    let le = null;
    try { le = flowSettingsLoadError(); } catch (e) { le = { reason: e?.message || String(e) }; }
    // 못 읽은 설정 위에 저장하지 않는다(확정 경로가 따로 있다 — 설정 화면의 로드 오류 안내)
    if (le) return res.status(409).json({ ok: false, reason: `흐름 설정 파일을 읽지 못해 저장하지 않았습니다 — ${capStr(String(le.reason || ''), 200)}` });
    const before = loadFlowSettings();
    const r = saveFlowSettings(req.body || {});
    logAudit({ user: req.user?.username, action: 'cvp.flow.settings', target: 'cvp-flow', detail: { before: { ...before, extraSources: before.extraSources.length }, after: { ...r.settings, extraSources: r.settings.extraSources.length }, ...(r.addIgnored.length ? { addIgnored: r.addIgnored.length } : {}) } });
    res.json({ ok: true, settings: r.settings, ...(r.addIgnored.length ? { addIgnored: r.addIgnored, note: '송신원 더하기는 소유자 등급 + OTP 로 따로 합니다(저장은 좁히기만).' } : {}) });
  });
  api.post('/tools/cvp/flow/sources', ...write, requireSettingsOwner, ownOtpGate('CVP 트래픽 흐름 허용 송신원 더하기'), (req, res) => {
    let le = null;
    try { le = flowSettingsLoadError(); } catch (e) { le = { reason: e?.message || String(e) }; }
    if (le) return res.status(409).json({ ok: false, reason: '흐름 설정 파일을 읽지 못해 저장하지 않았습니다.' });
    const list = Array.isArray(req.body?.sources) ? req.body.sources : [];
    const r = addFlowSources(list);
    logAudit({ user: req.user?.username, action: 'cvp.flow.sources.add', target: 'cvp-flow', detail: { added: r.added, rejected: r.rejected.length, ...(r.capped ? { capped: r.capped } : {}) } });
    if (!r.added.length) return res.status(400).json({ ok: false, reason: r.rejected.length ? `형식이 틀린 항목이 있습니다(IPv4 · IPv4/${SOURCE_PREFIX_MIN}~32 · IPv6 주소 하나)` : '더할 새 항목이 없습니다.', rejected: r.rejected, settings: r.settings });
    res.json({ ok: true, added: r.added, rejected: r.rejected, settings: r.settings, ...(r.capped ? { capped: r.capped } : {}) });
  });
}

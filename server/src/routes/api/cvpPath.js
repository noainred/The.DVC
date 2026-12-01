/**
 * CVP ⑭ 경로 추적 라우트(v3.62 — 사용자 2026-12-01 "11, 14 구현해줘": 토폴로지 + 경로 표 새 수집).
 *
 *  GET /tools/cvp/path?a=<IP·MAC·이름>&b=<…>   A → B 가 지나는 스위치 · 포트(갈래 · 끊긴 곳 · 근거 · 자료 시각)
 *  GET /tools/cvp/path/l3                      경로 표 수집 상태(장비별 읽은 시각 · 개수 · 실패 — 추정 경로 확인용)
 *
 * 양 끝은 ① 위치 찾기와 **같은 계산**(cvpNet.js locateCompute — 판정 하나)으로 가장자리 포트를 찾는다. IP 가 vCenter 에 없으면
 *   수집한 ARP 표로 MAC 을 찾아 한 번 더 찾는다. 계산은 cvp/pathTrace.js 하나(웹은 그리기만).
 * 접근: tools + 전체 범위(fullScopeOnly — CVP 기능과 같다). **비관리자 판본은 경로 표 접두 · 다음 홉 주소 · MAC 을 가린다**(장비 이름 · 포트는 보인다).
 * 무거운 조회(heavyGate — 같은 질의는 합류 · 동시 상한).
 */
import { requirePerm } from '../../auth/auth.js';
import { isAdminReq } from '../../auth/addressMask.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { listServers } from '../../cvp/registry.js';
import { rowOwnerOf } from '../../cvp/overview.js';
import { heavyJson, heavyKey } from '../../cvp/heavyGate.js';
import * as cdb from '../../cvp/db.js';
import { buildTopology, normPort } from '../../cvp/topology.js';
import { parseQuery } from '../../cvp/locate.js';
import { tracePath, HOPS_MAX } from '../../cvp/pathTrace.js';
import { isMockMode } from '../../mock/demo/flags.js';
import * as l3store from '../../cvp/l3/store.js';
import { createYielder } from '../../util/timeSlice.js';
import { locateCompute } from './cvpNet.js';
import { kickDemo } from './cvp.js';

const toolsPerm = requirePerm('tools');
const fullScopeOnly = fullScopeOnlyWith('CVP 경로 추적은 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.');
const DB_DOWN = { ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' };
const MASK = '(주소 가림)';
const devKey = (a, c, k) => `${a}\u0000${c}\u0000${k}`;
const qstr = (v) => (typeof v === 'string' ? v.slice(0, 128) : '');

/** 위치 찾기 답 → 경로 끝(가장자리 포트 하나 + 앞 구간). 가장자리 답이 여럿이면 CVP 위치 근거 · LLDP 근거 순. */
export function endOf(q, body) {
  const edges = Array.isArray(body?.edge) ? body.edge : [];
  const rank = (r) => (r.sources?.includes('cvp') ? 0 : 1) + (r.basis === 'lldp' ? 0 : 1);
  const pick = [...edges].sort((x, y) => rank(x) - rank(y))[0] || null;
  const subj = Array.isArray(body?.subjects) ? body.subjects[0] || null : null;
  const front = [];
  if (subj?.type === 'vm') { front.push({ kind: 'vm', name: subj.name }); if (subj.host) front.push({ kind: 'host', name: subj.host }); }
  else if (subj?.type === 'host') front.push({ kind: 'host', name: subj.name });
  const ip = q.kind === 'ip' ? q.ip : (subj?.ips || []).find((x) => /^\d+\.\d+\.\d+\.\d+$/.test(x)) || null;
  return {
    label: q.kind === 'ip' ? q.ip : q.kind === 'mac' ? q.mac : q.name, ip, mac: pick?.mac || (q.kind === 'mac' ? q.mac : null),
    edge: pick ? { dev: devKey(pick.agent, pick.cvpId, pick.key), port: pick.port, hostname: pick.hostname, vlan: pick.vlan ?? null, basis: pick.basis, sources: pick.sources } : null,
    candidates: edges.length, front, subject: subj ? { type: subj.type, name: subj.name } : null,
  };
}

export function registerCvpPath(api) {
  api.get('/tools/cvp/path', toolsPerm, fullScopeOnly, async (req, res) => {
    kickDemo();
    const qa = parseQuery(qstr(req.query.a)); const qb = parseQuery(qstr(req.query.b));
    for (const [w, q] of [['A', qa], ['B', qb]]) {
      if (q.kind === 'empty') return res.status(400).json({ ok: false, reason: `${w} 에 IP · MAC · 이름 중 하나를 넣어 주세요.` });
      if (q.kind === 'bad') return res.status(400).json({ ok: false, reason: `${w}: ${q.reason}` });
    }
    const admin = isAdminReq(req);
    const v = (q) => (q.kind === 'mac' ? q.mac : q.kind === 'ip' ? q.ip : q.name);
    return heavyJson(req, res, heavyKey('path', admin, qa.kind, v(qa), qb.kind, v(qb)), async (hx) => {
      const servers = listServers();
      const own = rowOwnerOf(servers);
      // L3 자료(전 장비 인터페이스 IP · 장비별 경로 표는 경로 위 장비만 푼다)
      const [ips, meta] = await Promise.all([l3store.allIps(), l3store.l3Meta()]);
      if (ips.unavailable || meta.unavailable) return { status: 503, body: { ok: false, reason: '경로 표 DB 를 열지 못했습니다.' } };
      const ipRows = ips.rows.filter(own).map((r) => ({ ...r, dev: devKey(r.agent, r.cvpId, r.key) }));
      // 끝 찾기 — 위치 찾기와 같은 계산. IP 가 vCenter 에 없으면 ARP 로 MAC 을 찾아 한 번 더.
      const ends = [];
      for (const q of [qa, qb]) {
        let r = await locateCompute(q, hx);
        if (r.status) return r;
        let viaArp = null;
        if (q.kind === 'ip' && !(r.body.edge || []).length) {
          const mac = await arpMacOf(q.ip, meta.rows.filter(own), hx);
          if (mac) { viaArp = mac; const r2 = await locateCompute({ kind: 'mac', mac: mac.mac }, hx); if (!r2.status) r = r2; }
        }
        ends.push({ ...endOf(q, r.body), ...(viaArp ? { arp: { hostname: viaArp.hostname, mac: viaArp.mac } } : {}) });
        hx.check();
      }
      // 토폴로지(링크 그래프)
      const dl = await cdb.listDeviceRows({});
      if (dl.unavailable) return { status: 503, body: DB_DOWN };
      const devices = dl.rows.filter(own);
      const keys = new Set(devices.map((d) => devKey(d.agent, d.cvpId, d.key)));
      const lldp = await cdb.lldpAll({ stop: hx.stop });
      hx.check();
      if (lldp.unavailable) return { status: 503, body: DB_DOWN };
      const topo = buildTopology({ devices, lldp: lldp.rows.filter((r) => keys.has(devKey(r.agent, r.cvpId, r.key))), lldpMeta: lldp.meta, ports: [] });
      const names = new Map(devices.map((d) => [devKey(d.agent, d.cvpId, d.key), d.hostname || d.key]));
      // 토폴로지 링크의 포트는 정규화 이름(et49/1)이다 — 화면에는 그 장비가 LLDP 로 보고한 원래 이름(Ethernet49/1)을 보인다
      const portName = new Map();
      for (const r of lldp.rows) { const k = `${devKey(r.agent, r.cvpId, r.key)}\u0000${normPort(r.port)}`; if (!portName.has(k)) portName.set(k, r.port); }
      const realPort = (dev, p) => (p ? portName.get(`${dev}\u0000${normPort(p)}`) || p : p);
      // 경로 표는 **경로 위 장비만** 그때그때 싣는다(점검 반영 — 예전에는 IP 를 가진 장비 400대까지만 미리 실어 그 밖 장비를 '못 읽음' 으로 오진했다).
      //   tracePath 가 읽은 장비인데 아직 안 실은 것을 needs 로 돌려주면 싣고 다시 부른다(최대 홉 상한만큼).
      const l3 = new Map();
      const metaByDev = new Map(meta.rows.filter(own).map((m) => [devKey(m.agent, m.cvpId, m.key), m]));
      const l3Read = new Set([...metaByDev].filter(([, m]) => m.at.routes != null).map(([d]) => d));
      const y = createYielder(15);
      let t = null;
      for (let round = 0; round <= HOPS_MAX; round++) {
        t = tracePath({ a: ends[0], b: ends[1], links: topo.links, ips: ipRows, l3, l3Read, names, norm: normPort });
        if (!t.needs.length) break;
        for (const d of t.needs) {
          const m = metaByDev.get(d);
          const x = m ? await l3store.l3Of(m.agent, m.cvpId, m.key) : null;
          l3.set(d, x && !x.unavailable ? { routes: x.routes, arp: x.arp } : { routes: null, arp: null });
          await y(); hx.check();
        }
      }
      // 자료 시각(경로 위 장비)
      const onPath = new Set([...t.paths.flatMap((p) => p.hops), ...(t.bSide || [])].map((h) => h.dev));
      const ages = [...onPath].map((d) => ({ dev: d, hostname: names.get(d) || d, lldpAt: lldp.meta.get(d)?.at ?? null, routesAt: metaByDev.get(d)?.at.routes ?? null, routesFailAt: metaByDev.get(d)?.failAt.routes ?? null }));
      const mask = (x) => (admin || x == null ? x : MASK);
      const maskIps = (v) => (admin || v == null ? v : String(v).replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, MASK));
      const maskGap = (g) => ({ ...g, at: maskIps(g.at), nh: mask(g.nh ?? null), mac: mask(g.mac ?? null), reason: maskIps(g.reason) });
      const body = {
        ok: true, status: t.status, mode: t.mode, ecmp: t.ecmp, ...(isMockMode() ? { demo: true } : {}),
        a: { ...ends[0], edge: ends[0].edge ? { ...ends[0].edge, dev: undefined } : null, mac: admin ? ends[0].mac : (ends[0].mac ? MASK : null), ...(ends[0].arp ? { arp: { hostname: ends[0].arp.hostname, mac: mask(ends[0].arp.mac) } } : {}) },
        b: { ...ends[1], edge: ends[1].edge ? { ...ends[1].edge, dev: undefined } : null, mac: admin ? ends[1].mac : (ends[1].mac ? MASK : null), ...(ends[1].arp ? { arp: { hostname: ends[1].arp.hostname, mac: mask(ends[1].arp.mac) } } : {}) },
        paths: t.paths.map((p) => ({ complete: p.complete, gaps: p.gaps.map(maskGap),
          hops: p.hops.map((h) => ({ hostname: h.hostname, role: h.role, inPort: realPort(h.dev, h.inPort) ?? null, outPort: realPort(h.dev, h.outPort) ?? null, via: h.via || null, linkKind: h.linkKind || null })) })),
        ...(t.bSide ? { bSide: t.bSide.map((h) => ({ hostname: h.hostname, role: h.role, inPort: realPort(h.dev, h.inPort) ?? null, outPort: realPort(h.dev, h.outPort) ?? null })) } : {}),
        gaps: t.gaps.map(maskGap),
        steps: t.steps.map((s) => ({ ...s, dev: undefined, net: mask(s.net ?? null), prefix: mask(s.prefix ?? null), ...(s.vias ? { vias: s.vias.map((x) => ({ ip: mask(x.ip), intf: x.intf })) } : {}) })),
        notes: t.notes, ages, l3Devices: metaByDev.size, routeTables: l3Read.size,
        ...(admin ? {} : { addressHidden: true }),
      };
      return { body };
    });
  });

  api.get('/tools/cvp/path/l3', toolsPerm, fullScopeOnly, async (_req, res) => {
    const own = rowOwnerOf(listServers());
    const m = await l3store.l3Meta();
    if (m.unavailable) return res.status(503).json({ ok: false, reason: '경로 표 DB 를 열지 못했습니다.' });
    const rows = m.rows.filter(own).map((r) => ({ hostname: r.hostname || r.key, cvpId: r.cvpId, at: r.at, failAt: r.failAt, n: r.n, truncated: r.truncated, seenAt: r.seenAt }));
    res.json({ ok: true, rows, devices: rows.length, routes: rows.filter((r) => r.at.routes != null).length, arp: rows.filter((r) => r.at.arp != null).length, ips: rows.filter((r) => r.at.ips != null).length });
  });
}

/** 수집한 ARP 표에서 IP → MAC(첫 장비) — 경로 위가 아니라 전 장비를 본다(엣지 게이트웨이가 ARP 를 가진다). */
async function arpMacOf(ip, metaRows, hx) {
  const y = createYielder(15);
  for (const m of metaRows) {
    if (m.at.arp == null) continue;
    const x = await l3store.l3Of(m.agent, m.cvpId, m.key);
    const hit = Array.isArray(x?.arp) ? x.arp.find((a) => a.ip === ip) : null;
    if (hit) return { mac: hit.mac, hostname: x.hostname || m.key };
    await y(); hx.check();
  }
  return null;
}

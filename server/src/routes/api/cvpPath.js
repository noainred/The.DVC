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
import { rowOwnerOf, corpResolver } from '../../cvp/overview.js';
import { listDatacenters, datacenterOfVcenter } from '../../datacenter/store.js';
import { heavyJson, heavyKey } from '../../cvp/heavyGate.js';
import * as cdb from '../../cvp/db.js';
import { buildTopology, normPort } from '../../cvp/topology.js';
import { parseQuery } from '../../cvp/locate.js';
import { tracePath, HOPS_MAX, ipIndex, linkGraph } from '../../cvp/pathTrace.js';
import { isMockMode } from '../../mock/demo/flags.js';
import * as l3store from '../../cvp/l3/store.js';
import { createYielder } from '../../util/timeSlice.js';
import { locateCompute, MAC_MASK, NAMELESS, nameFromMacKey } from './cvpNet.js';
import { kickDemo, isMacString } from './cvp.js';
import { hasMac } from '../../util/macShape.js';   // v3.65 반증 5차 V1
import { corpRel, narrowByCorp, narrowEnd } from '../../netpath/core.js';   // v3.88 반증 2회차: 끝 법인 판정 하나(모름 ≠ 다름)

const toolsPerm = requirePerm('tools');
const fullScopeOnly = fullScopeOnlyWith('CVP 경로 추적은 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.');
const DB_DOWN = { ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' };
const MASK = MAC_MASK;   // 위치 찾기와 같은 가림 글자 하나(v3.64)
const devKey = (a, c, k) => `${a}\u0000${c}\u0000${k}`;
const qstr = (v) => (typeof v === 'string' ? v.slice(0, 128) : '');

/**
 * 위치 찾기 답 → 경로 끝(가장자리 포트 하나 + 앞 구간). 가장자리 답이 여럿이면 CVP 위치 근거 · LLDP 근거 순.
 *  ipMacs = ARP 가 이 IP 에 대해 아는 MAC 들 — IP 로 찾았을 때 그 MAC 의 가장자리만 남긴다(여러 NIC VM 이 다른 NIC 포트로 그려지던 것 — 반증 P3).
 *  macIps = 고른 가장자리 MAC 의 ARP 주소들 — 이름으로 찾은 대상의 IP 가 여럿이면 그 NIC 의 IP 를 고른다.
 *  ambiguous = 다른 장비에 붙은 다른 MAC 이 남음(그중 하나로 그린다 — 경로는 '일부 확인'). ipChoices = 이름 대상의 IPv4 수.
 */
export function endOf(q, body, { ipMacs = null, macIps = null, relOf = null, sameCorp = null } = {}) {
  let edges = Array.isArray(body?.edge) ? body.edge : [];
  if (q.kind === 'ip' && ipMacs?.size) { const f = edges.filter((e) => ipMacs.has(e.mac)); if (f.length) edges = f; }
  // relOf(통신 경로 점검 — 끝 법인): 같은 법인 · 모름 위치를 다른 법인 위치보다 먼저(반증 4회차 D1 · 점검 A4-2 · B4-5 — CVP 근거 순위만 보면 다른 법인 위치를 골랐다).
  //   링크 상태로 고르지 않는다(반증 6회차 F1: 지금 내려간 진짜 위치를 MAC 표에 남은 옛 위치로 바꿔 장애를 가렸다) — 같은 MAC 의 다른 위치는 alts 로 전부 싣고
  //   판정이 모두 본다(경로 기점 하나를 고르는 것과 위치를 단정하는 것을 가른다 · v3.88 재설계).
  const rank = (r) => (typeof relOf === 'function' && relOf(r) === 'other' ? 10 : 0) + (r.sources?.includes('cvp') ? 0 : 1) + (r.basis === 'lldp' ? 0 : 1);
  const dk = (r) => devKey(r.agent, r.cvpId, r.key);
  const pick = [...edges].sort((x, y) => rank(x) - rank(y) || (dk(x) < dk(y) ? -1 : dk(x) > dk(y) ? 1 : 0))[0] || null;
  // 같은 MAC 이 보이는 다른 위치(MLAG 짝 · 옮기기 전 옛 위치 · 같은 MAC 을 쓰는 다른 서버) — 어느 것이 지금 위치인지 판정하지 않는다(위치 상한 8)
  const alts = pick ? edges.filter((e) => e.mac === pick.mac && (dk(e) !== dk(pick) || e.port !== pick.port)).slice(0, 8)
    .map((e) => ({ dev: dk(e), port: e.port, hostname: e.hostname, basis: e.basis, sources: e.sources })) : [];
  // 끝 이름은 고른 위치의 MAC 을 가진 서버 — 그 위치와 법인이 같은 주인을 먼저(반증 6회차 F2: 같은 IP · MAC 복제 VM 이 두 법인에 있으면 이름과 위치가 섞였다).
  //   주인이 여럿이면 subjectAmbiguous(그중 하나로 이름을 붙였다고 밝힌다) · 위치가 없으면 첫 서버
  const subjects = Array.isArray(body?.subjects) ? body.subjects : [];
  const owners = pick ? subjects.filter((x) => Array.isArray(x?.macs) && x.macs.includes(pick.mac)) : [];
  const homeOwners = pick && typeof sameCorp === 'function' ? owners.filter((x) => sameCorp(pick, x) === true) : [];
  const ownerPool = homeOwners.length ? homeOwners : owners;
  const subj = ownerPool[0] || subjects[0] || null;
  const subjectAmbiguous = ownerPool.length > 1 ? ownerPool.length : 0;
  // 위치와 법인이 같은 주인으로 이름을 붙였어도 같은 MAC 의 주인이 다른 법인에도 있으면 그 수를 밝힌다(반증 7회차 G6 — 복제 VM 이 두 법인에 있으면 안내가 없었다)
  const subjectOthers = homeOwners.length ? owners.length - homeOwners.length : 0;
  const front = [];
  if (subj?.type === 'vm') { front.push({ kind: 'vm', name: subj.name }); if (subj.host) front.push({ kind: 'host', name: subj.host }); }
  else if (subj?.type === 'host') front.push({ kind: 'host', name: subj.name });
  const v4 = (subj?.ips || []).filter((x) => /^\d+\.\d+\.\d+\.\d+$/.test(x));
  let ip = null; let ipAmbiguous = 0;
  if (q.kind === 'ip') ip = q.ip;
  else {
    const hit = macIps?.size ? v4.find((x) => macIps.has(x)) : null;
    ip = hit || v4[0] || null;
    if (!hit && v4.length > 1) ipAmbiguous = v4.length;
  }
  // 다른 MAC 이 다른 장비 또는 **같은 장비의 다른 포트**에 남으면 모호(같은 스위치에 붙은 두 NIC — 반증 N2). 같은 MAC 이 여러 포트(MLAG)면 모호가 아니다.
  const otherMacs = pick ? new Set(edges.filter((e) => e.mac !== pick.mac && (dk(e) !== dk(pick) || e.port !== pick.port)).map((e) => e.mac)) : new Set();
  const ambiguous = Math.max(otherMacs.size ? otherMacs.size + 1 : 0, ipAmbiguous);
  return {
    label: q.kind === 'ip' ? q.ip : q.kind === 'mac' ? q.mac : q.name, ip, mac: pick?.mac || (q.kind === 'mac' ? q.mac : null),
    edge: pick ? { dev: dk(pick), port: pick.port, hostname: pick.hostname, vlan: pick.vlan ?? null, basis: pick.basis, sources: pick.sources } : null,
    candidates: edges.length, front, subject: subj ? { type: subj.type, name: subj.name } : null, ipChoices: v4.length,
    ...(ambiguous ? { ambiguous } : {}), ...(subjectAmbiguous ? { subjectAmbiguous } : {}), ...(subjectOthers ? { subjectOthers } : {}), ...(alts.length ? { alts } : {}),
  };
}

/** 인터페이스 IP 색인(장비 키 · 주소 주인 색인) 기억 — L3 DB 세대 · 등록부가 같으면 다시 만들지 않는다(점검 성능 #1 · #4). */
let _ipCache = null;
async function ipIndexFor(servers, own) {
  const sig = JSON.stringify(servers.map((x) => [x.id, x.agent || '', x.collectMode || ''])).slice(0, 100_000);
  const ips = await l3store.allIps();
  if (ips.unavailable) return { unavailable: true };
  if (_ipCache && _ipCache.gen === ips.gen && _ipCache.sig === sig) return _ipCache;
  const rows = ips.rows.filter(own).map((r) => ({ ...r, dev: devKey(r.agent, r.cvpId, r.key) }));
  _ipCache = { gen: ips.gen, sig, idx: ipIndex(rows), truncated: !!ips.truncated, n: rows.length };
  return _ipCache;
}
export function _resetPathCacheForTest() { _ipCache = null; }

const MAC_LIKE = { test: (v) => isMacString(v) };   // MAC 모양 판정 하나(routes/api/cvp.js isMacString — 위치 찾기 · LLDP 가림과 같은 표기 · v3.64 반증 NL2)
export const ROUTES_STALE_MS = 24 * 3600_000;

/**
 * ⑭ 경로 계산(라우트 · 통신 경로 점검 net-path 가 같이 쓴다 — v3.88 에서 라우트 안 함수를 밖으로 옮겼다 · 응답 본문은 같다).
 * @param {object} qa parseQuery 결과(A)  @param {object} qb parseQuery 결과(B)  @param {{check:Function, stop?:Function}} hx heavyGate 문맥
 * @param {{admin:boolean, endCorps?:Array<{corp:string, strict:boolean}|null>}} o 관리자 판본 여부(가림) · endCorps = 끝마다 법인(있으면 **법인이 알려졌고 다른** CVP 장비 ·
 *   vCenter 후보를 뺀다 — 통신 경로 점검이 흐름에서 꺼낸 주소는 법인이 정해져 있다. 법인끼리 같은 사설 주소를 쓰면 다른 법인 스위치 포트를 끝으로 잡아 그 포트 드롭을
 *   이 서버 첫 홉 값으로 붙였다 · v3.88 반증 R2-2). 판정은 netpath/core.js corpRel · narrowByCorp 하나 — **법인 미지정은 모름이라 남긴다**(반증 2회차 R2-2b · 점검 A N1:
 *   '' 를 다른 법인으로 버려 경로를 못 그렸다). strict=false(상대 끝)면 같음 · 모름 후보가 없을 때 다른 법인 후보를 남긴다(법인 사이 통신 — 반증 2회차 R2-2a).
 *   좁히기는 narrowEnd 하나(서버 먼저 · 위치 행은 서버 MAC 으로 묶는다 — 반증 3회차 N1 · 4회차 D1 · D2). 끝마다 otherCorp = { places:{kept,dropped}, servers:{kept,dropped}(개수),
 *   corpsKept · corpsDropped(법인 이름), onlyOther(다른 법인뿐이라 남김) } — 위치와 서버를 따로, 남김과 뺌을 따로 센다(점검 B3-2 · B4-6). ⑭ 라우트는 endCorps 를
 *   넘기지 않아 좁히지 않는다 — 다만 끝 이름은 ⑭ 도 '고른 위치의 MAC 을 가진 서버' 로 바뀌었다(v3.88 — 예전에는 첫 서버).
 * @returns {Promise<{status?:number, body:object, internal?:{paths:Array<Array<{dev:string,inPort:string|null,outPort:string|null}>>, bSide:Array|null, ends:Array<{dev:string,port:string}|null>}}>}
 *   internal 은 **응답에 싣지 않는다**(내부 장비 키 agent␀cvp␀key — 홉 포트의 드롭 · 오류를 읽는 쪽만 쓴다). body.paths[i].hops[j] 와 같은 순서.
 */
export async function pathCompute(qa, qb, hx, { admin = false, endCorps = null } = {}) {
  const servers = listServers();
  const own = rowOwnerOf(servers);
  let dcs = []; try { dcs = listDatacenters(); } catch { dcs = []; }
  const corpOfCvp = corpResolver(servers, dcs);
  const vcCorp = new Map();
  const corpOfVc = (vc) => { if (!vcCorp.has(vc)) { let c = ''; try { c = String(datacenterOfVcenter(vc) || ''); } catch { c = ''; } vcCorp.set(vc, c); } return vcCorp.get(vc); };
  // 끝 i 의 법인 거르기(없으면 거르지 않는다) — 관계 판정은 corpRel 하나(모름은 남긴다)
  const specOf = (i) => { const e = Array.isArray(endCorps) ? endCorps[i] : null; return e && typeof e === 'object' && e.corp ? { corp: String(e.corp), strict: e.strict !== false } : null; };
  const relRowOf = (sp) => (sp ? (row) => corpRel(sp.corp, corpOfCvp(row.cvpId).corpId) : null);
  const relSubjOf = (sp) => (sp ? (x) => corpRel(sp.corp, corpOfVc(x.vcenterId)) : null);
  // 위치 행과 서버의 법인이 같은가(둘 다 알 때만 true · 모르면 null) — 다른 법인 서버뿐인 끝의 '집' 위치(반증 5회차 E2)
  const sameCorp = (row, subj) => { const a = String(corpOfCvp(row.cvpId).corpId || ''); const b = String(corpOfVc(subj?.vcenterId) || ''); return a && b ? a === b : null; };
  // L3 자료(인터페이스 IP 색인은 세대로 기억 · 장비별 경로 표는 경로 위 장비만 푼다)
  const [ipc, meta] = await Promise.all([ipIndexFor(servers, own), l3store.l3Meta()]);
  if (ipc.unavailable || meta.unavailable) return { status: 503, body: { ok: false, reason: '경로 표 DB 를 열지 못했습니다.' } };
  // 끝 찾기 — 위치 찾기와 같은 계산. ARP(주소 색인 — 점 조회)로 IP ↔ MAC 을 대조한다: IP 가 vCenter 에 없으면 그 MAC 으로 한 번 더 찾고,
  //   여러 NIC 대상이면 그 IP 의 NIC 포트를 고른다(반증 P3). ARP 에 같은 IP 의 MAC 이 여럿(법인 간 겹침)이면 밝힌다.
  const ends = [];
  for (const [i, q] of [qa, qb].entries()) {
    const sp = specOf(i); const relRow = relRowOf(sp); const relSubj = relSubjOf(sp);
    // 좁히기 결과는 마지막으로 쓴 locate 결과의 것만(ARP 로 다시 찾으면 그 결과로 바뀐다 — 두 번 더하지 않는다)
    const narrow = (res) => {
      if (res.status || !sp) return { res, nc: null };
      const b = res.body || {};
      const ne = narrowEnd({ edges: b.edge, subjects: b.subjects, relRow, relSubj, strict: sp.strict, sameCorp });
      return { res: { ...res, body: { ...b, edge: ne.edges, subjects: ne.subjects } }, nc: ne.oc };
    };
    // ARP 행(주소 ↔ MAC)도 같은 판정으로(다른 법인 장비의 ARP 로 MAC 을 고르지 않는다 — 다른 법인뿐이면 상대 끝은 남긴다)
    const arpRows = (rows) => narrowByCorp((rows || []).filter(own), relRow, { strict: sp ? sp.strict : true }).list;
    const r0 = await locateCompute(q, hx);
    let n1 = narrow(r0);
    let r = n1.res;
    if (r.status) return r;
    let viaArp = null; let ipMacs = null;
    if (q.kind === 'ip') {
      const ar = await l3store.arpByIp(q.ip);
      const rows = arpRows(ar.rows);
      ipMacs = new Set(rows.map((x) => x.mac));
      if (!(r.body.edge || []).length && rows.length) {
        const first = [...rows].sort((x, y) => (x.mac < y.mac ? -1 : x.mac > y.mac ? 1 : 0))[0];
        // ARP 로 다시 찾은 결과는 처음 찾은 서버(r0)와 합쳐 **한 번만** 좁힌다(반증 4회차 D2: 다시 찾은 결과만 좁히면 처음 남긴 같은 법인 서버를 잊고
        //   다른 법인 서버 위치를 '쪽에서만 찾았습니다' 로 남겼다 — 끝 이름은 KR VM · 위치는 PL VM). 처음 서버가 앞에 온다.
        const r2 = await locateCompute({ kind: 'mac', mac: first.mac }, hx);
        if (!r2.status) {
          const seen = new Set(); const subs = [];
          for (const x of [...(r0.body?.subjects || []), ...(r2.body?.subjects || [])]) { const k = `${x?.type}:${x?.id}`; if (!seen.has(k)) { seen.add(k); subs.push(x); } }
          const n2 = narrow({ ...r2, body: { ...r2.body, subjects: subs } });
          if (!n2.res.status) { r = n2.res; n1 = n2; }
        }
        const host = meta.rows.find((m) => m.agent === first.agent && m.cvpId === first.cvpId && m.key === first.key);
        viaArp = { mac: first.mac, hostname: host?.hostname || '', macs: ipMacs.size };
      }
    }
    let e = endOf(q, r.body, { ipMacs, relOf: relRow, sameCorp: sp ? sameCorp : null });
    if (q.kind !== 'ip' && e.ipChoices > 1 && e.mac) {
      const ar = await l3store.arpByMac(e.mac);
      e = endOf(q, r.body, { macIps: new Set(arpRows(ar.rows).map((x) => x.ip)), relOf: relRow, sameCorp: sp ? sameCorp : null });
    }
    // ARP 로 찾은 MAC 이 끝 위치가 아니면(처음 서버와 합쳐 좁힌 뒤 그 위치를 뺐으면) ARP 안내를 싣지 않는다(반증 5회차 E3 — 'vCenter 에 없는 주소 · ARP 로 찾음' 이 틀렸다)
    if (viaArp && e.mac !== viaArp.mac) viaArp = null;
    // 다른 법인 후보 — 위치 행과 인벤토리 서버를 따로, 남김과 뺌을 따로 센다(점검 B N4 · B3-2: kept 하나로 둘 다 한쪽만 셌다)
    const nc = n1.nc;
    let oc = null;
    if (nc) {
      const { places: pl, servers: sv } = nc;
      if (pl.kept.length || pl.dropped.length || sv.kept.length || sv.dropped.length) {
        const dcName = new Map(dcs.map((d) => [String(d.id), String(d.name || d.id)]));
        const rowCorp = (x) => corpOfCvp(x.cvpId).corpName || corpOfCvp(x.cvpId).corpId;
        const subjCorp = (x) => dcName.get(corpOfVc(x.vcenterId)) || corpOfVc(x.vcenterId);
        // 법인 이름 = 다른 법인 것만(뺀 위치 행이 같은 법인 스위치여도 — 다른 법인 서버에 묶여 빠진 경우 — 그 행 법인은 이름에 넣지 않는다).
        //   남긴 것과 뺀 것을 따로(점검 B4-6 — 한 목록이면 '위치' 줄과 '뺀 후보' 줄에 법인 이름이 함께 붙었다)
        const uniq = (xs) => [...new Set(xs.filter(Boolean))].slice(0, 8);
        const corpsKept = uniq([...pl.kept.map(rowCorp), ...sv.kept.map(subjCorp)]);
        const corpsDropped = uniq([...pl.dropped.filter((x) => relRow(x) === 'other').map(rowCorp), ...sv.dropped.map(subjCorp)]);
        const corpsExt = uniq(pl.droppedExt.map(rowCorp));
        // droppedOwn = 이 서버(같은 법인 · 모름)의 MAC 위치인데 다른 법인 스위치라 뺐다 · droppedExt = 다른 법인 서버의 집 위치가 있어 뺀 이 법인 스위치 위치(L2 확장)
        //   — 화면이 '다른 법인 서버를 뺐다' 와 가른다(점검 B5-2 · 반증 5회차 E2)
        oc = { places: { kept: pl.kept.length, dropped: pl.dropped.length, ...(pl.droppedOwn.length ? { droppedOwn: pl.droppedOwn.length } : {}), ...(pl.droppedExt.length ? { droppedExt: pl.droppedExt.length } : {}) },
          servers: { kept: sv.kept.length, dropped: sv.dropped.length }, corpsKept, corpsDropped, ...(corpsExt.length ? { corpsExt } : {}),
          ...(nc.onlyOther ? { onlyOther: true } : {}), ...(nc.extHomeUnknown ? { extHomeUnknown: true } : {}) };
      }
    }
    ends.push({ ...e, ...(viaArp ? { arp: viaArp } : {}), ...(oc ? { otherCorp: oc } : {}) });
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
  // 장비 이름 — 이름 없는 장비는 key(일련번호 · 없으면 시스템 MAC)인데 비관리자 판본에는 MAC 모양 key 를 싣지 않는다(점검 F8). 내부 키(agent\0cvp\0key)는 어디에도 싣지 않는다.
  // 이름 없는 장비 판정은 위치 찾기와 하나(nameFromMacKey — 이름이 비었거나 이름 = 키이고 키가 MAC 모양) — 이름 = 키(MAC)인 장비의 홉 이름이 원문으로 남지 않게
  const nameMap = new Map(devices.map((d) => [devKey(d.agent, d.cvpId, d.key), !admin && nameFromMacKey(d.hostname, d.key) ? NAMELESS : (d.hostname || d.key)]));
  const names = { get: (d) => nameMap.get(d) || (() => { const k = String(d).split('\u0000')[2] ?? ''; return admin || (k && !MAC_LIKE.test(k)) ? k || NAMELESS : NAMELESS; })() };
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
  const prep = { g: linkGraph(topo.links), idx: ipc.idx };   // 라운드마다 다시 만들지 않는다(점검 성능 #1)
  // 포트 채널 소속(멤버 포트 → 채널) — 'Port-Channel 로 나가는 경로' 를 멤버 포트의 LLDP 링크로 잇는다(반증 N1'). 못 읽으면 없이(사유 문구가 밝힌다)
  const lagRows = await cdb.lagMembers();
  const lagMap = new Map((lagRows.rows || []).filter(own).map((r) => [`${devKey(r.agent, r.cvpId, r.key)}\u0000${normPort(r.port)}`, r.lag]));
  const lagOf = (dev, port) => lagMap.get(`${dev}\u0000${normPort(port)}`) || null;
  for (let round = 0; round <= HOPS_MAX; round++) {
    t = tracePath({ a: ends[0], b: ends[1], prep, l3, l3Read, names, norm: normPort, lagOf });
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
  const ages = [...onPath].map((d) => ({ hostname: names.get(d), lldpAt: lldp.meta.get(d)?.at ?? null, routesAt: metaByDev.get(d)?.at.routes ?? null, routesFailAt: metaByDev.get(d)?.failAt.routes ?? null }));
  const now = Date.now();
  const notes = [...t.notes];
  // 자료가 오래됐거나 마지막 읽기가 실패한 장비를 밝힌다(경로 표는 최신 한 벌 — 이력 없음)
  const stale = ages.filter((x) => x.routesAt != null && now - x.routesAt > ROUTES_STALE_MS);
  if (stale.length) notes.push(`경로 위 장비 ${stale.length}대(${stale.slice(0, 3).map((x) => x.hostname).join(', ')}${stale.length > 3 ? ' …' : ''})의 경로 표가 ${Math.round(ROUTES_STALE_MS / 3600_000)}시간 넘게 지난 값입니다.`);
  const failedLast = ages.filter((x) => x.routesFailAt != null && (x.routesAt == null || x.routesFailAt > x.routesAt));
  if (failedLast.length) notes.push(`경로 위 장비 ${failedLast.length}대(${failedLast.slice(0, 3).map((x) => x.hostname).join(', ')}${failedLast.length > 3 ? ' …' : ''})는 마지막 경로 표 읽기가 실패했습니다 — 직전 값으로 그렸습니다.`);
  if (ipc.truncated) notes.push('인터페이스 IP 색인이 상한에 닿아 일부 장비의 주소가 빠졌습니다 — 게이트웨이 · 다음 홉을 못 찾을 수 있습니다.');
  for (const [w, e] of [['A', ends[0]], ['B', ends[1]]]) if (e.arp?.macs > 1) notes.push(`${w} 주소의 MAC 이 수집한 ARP 에 ${e.arp.macs}개 있습니다(법인 간 주소 겹침 · 여러 장비) — 그중 하나로 찾았습니다.`);
  const mask = (x) => (admin || x == null ? x : MASK);
  // v3.65 반증 R2: 비관리자의 MAC 입력은 끝 이름(입력 되돌림)도 MAC 가림 — 그대로 두면 CVP 공통 가림이 '장비 키인 MAC' 만 이름 없는 장비 글자(NAMELESS)로 바꿔
  //   아무 MAC 과 응답이 달라졌다(이 MAC 이 장비 키인가를 맞춰 보는 단서). MAC 이면 모두 같은 글자로.
  //   반증 5차 V1: 이름 질의라도 글자에 MAC 이 들어 있으면('x/<MAC>') 끝 이름 전체를 같은 글자로 — 입력 되돌림이 데이터와 무관하게.
  const endLabel = (q, label) => (!admin && (q.kind === 'mac' || hasMac(String(label ?? ''))) ? MASK : label);
  const maskIps = (v) => (admin || v == null ? v : String(v).replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, MASK));
  const maskGap = (g) => ({ ...g, at: maskIps(g.at), nh: mask(g.nh ?? null), mac: mask(g.mac ?? null), reason: maskIps(g.reason) });
  // 끝 장비 이름 — 시리얼 없는 장비는 위치 찾기가 키(시스템 MAC)를 이름으로 준다(반증 LM1 — 홉 이름은 가렸는데 끝 칸만 빠졌다)
  // '이름이 키에서 왔고 키가 시스템 MAC' 일 때만(위치 찾기 · 홉 이름과 같은 판정 — 반증 NL1: 이름이 MAC 모양인 정상 장비를 끝 칸에서만 가렸다)
  const endHost = (e) => {
    if (!e) return e;
    const out = { ...e, dev: undefined };
    if (!admin && nameFromMacKey(e.hostname, String(e.dev ?? '').split('\u0000')[2] ?? '')) out.hostname = NAMELESS;
    return out;
  };
  const body = {
    ok: true, status: t.status, mode: t.mode, ecmp: t.ecmp, ...(isMockMode() ? { demo: true } : {}),
    a: { ...ends[0], label: endLabel(qa, ends[0].label), edge: ends[0].edge ? endHost(ends[0].edge) : null, ...(ends[0].alts ? { alts: ends[0].alts.map(endHost) } : {}), mac: admin ? ends[0].mac : (ends[0].mac ? MASK : null), ...(ends[0].arp ? { arp: { hostname: ends[0].arp.hostname, mac: mask(ends[0].arp.mac), macs: ends[0].arp.macs } } : {}) },
    b: { ...ends[1], label: endLabel(qb, ends[1].label), edge: ends[1].edge ? endHost(ends[1].edge) : null, ...(ends[1].alts ? { alts: ends[1].alts.map(endHost) } : {}), mac: admin ? ends[1].mac : (ends[1].mac ? MASK : null), ...(ends[1].arp ? { arp: { hostname: ends[1].arp.hostname, mac: mask(ends[1].arp.mac), macs: ends[1].arp.macs } } : {}) },
    paths: t.paths.map((p) => ({ complete: p.complete, gaps: p.gaps.map(maskGap),
      hops: p.hops.map((h) => ({ hostname: h.hostname, role: h.role, inPort: realPort(h.dev, h.inPort) ?? null, outPort: realPort(h.dev, h.outPort) ?? null, via: h.via || null, linkKind: h.linkKind || null })) })),
    ...(t.bSide ? { bSide: t.bSide.map((h) => ({ hostname: h.hostname, role: h.role, inPort: realPort(h.dev, h.inPort) ?? null, outPort: realPort(h.dev, h.outPort) ?? null })) } : {}),
    gaps: t.gaps.map(maskGap),
    steps: t.steps.map((s) => ({ ...s, dev: undefined, net: mask(s.net ?? null), prefix: mask(s.prefix ?? null), ...(s.vias ? { vias: s.vias.map((x) => ({ ip: mask(x.ip), intf: x.intf })) } : {}) })),
    notes: notes.map(maskIps), ages, l3Devices: metaByDev.size, routeTables: l3Read.size, routesStaleMs: ROUTES_STALE_MS,
    ...(admin ? {} : { addressHidden: true }),
  };
  const hopDev = (h) => ({ dev: h.dev, inPort: realPort(h.dev, h.inPort) ?? null, outPort: realPort(h.dev, h.outPort) ?? null });
  return { body, internal: {
    paths: t.paths.map((p) => p.hops.map(hopDev)), bSide: t.bSide ? t.bSide.map(hopDev) : null,
    // alts = 같은 MAC 이 보이는 다른 위치(내부 장비 키 — 응답에 싣지 않는다) · 통신 경로 점검이 그 포트들도 판정한다
    ends: ends.map((e) => (e.edge ? { dev: e.edge.dev, port: e.edge.port, ...(e.alts ? { alts: e.alts.map((x) => ({ dev: x.dev, port: x.port })) } : {}) } : null)),
  } };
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
      const r = await pathCompute(qa, qb, hx, { admin });
      return r.status ? r : { body: r.body };
    });
  });

  api.get('/tools/cvp/path/l3', toolsPerm, fullScopeOnly, async (req, res) => {
    const own = rowOwnerOf(listServers());
    const admin = isAdminReq(req);
    const m = await l3store.l3Meta();
    if (m.unavailable) return res.status(503).json({ ok: false, reason: '경로 표 DB 를 열지 못했습니다.' });
    const nameOf = (r) => (!admin && nameFromMacKey(r.hostname, r.key) ? NAMELESS : (r.hostname || r.key));
    const rows = m.rows.filter(own).map((r) => ({ hostname: nameOf(r), cvpId: r.cvpId, at: r.at, failAt: r.failAt, n: r.n, truncated: r.truncated, seenAt: r.seenAt }));
    res.json({ ok: true, rows, devices: rows.length, routes: rows.filter((r) => r.at.routes != null).length, arp: rows.filter((r) => r.at.arp != null).length, ips: rows.filter((r) => r.at.ips != null).length });
  });
}

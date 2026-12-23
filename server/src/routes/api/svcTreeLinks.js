/**
 * routes/api/svcTreeLinks.js — 서비스 트리의 스토리지 · 네트워크 이음: **자료 읽기 · 권한 · 범위 · 기억**(라우트를 달지 않는다 — routes/api/svcTree.js 가 부른다).
 *
 * 판정은 svctree/links.js(순수) 하나다. 여기서는 등록부 · 스냅샷 · CVP DB 를 읽어 넘기고, 같은 입력이면 다시 계산하지 않는다.
 *
 * 범위(되돌리지 말 것):
 *  · 범위 계정의 이음 표는 **처음부터 그 호스트 법인의 장비만으로** 계산한다(routes/api/hostSan.js corpLimitOf · cvpServersFor 와 같은 규칙). 다 계산해 놓고 줄만 빼면
 *    다른 법인 장비가 확정/추정 판정으로 드러난다. 법인 미지정 vCenter 의 호스트는 아무것도 없다.
 *  · 표는 두 벌뿐이다 — 'all'(전체 범위) · 'corp'(범위 계정). 범위 계정의 결과는 그 호스트의 법인에만 달렸으므로 계정마다 따로 만들지 않는다. 어느 호스트를 볼 수 있는가는
 *    부르는 쪽이 넘기는 devs(그 계정의 숲)가 정한다 — **표를 통째로 응답에 싣지 말 것**.
 *  · 등록부의 관리 주소는 gearCatalog 의 addr 에만, 그것도 전체 범위 관리자에게만 있다(서버 안에서 찾기에만 쓴다). raw 는 저장소에 적을 이름이라 응답에 싣지 않는다.
 */
import { scopedVcenterIds } from '../../auth/scope.js';
import { userHasPermission } from '../../auth/permissions.js';
import { toolActorOf } from '../../auth/auth.js';
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { isWholeAddress, maskDeviceAddress, maskedAddressName } from '../../auth/addressMask.js';
import { maskKeyString, NAMELESS } from '../../cvp/keyMask.js';
import { config } from '../../config.js';
import { listDevices as listStorageDevices, registryLoadError as storageRegError } from '../../storage/registry.js';
import { localSnapshots as storageLocalSnaps } from '../../storage/store.js';
import { latestMapByDevice } from '../../storage/latestSnapshots.js';
import { TYPE_LABEL } from '../../storage/types.js';
import { edgeStorageSnapshots } from '../../central/storageEdge.js';
import { listDevices as listSanDevices, registryLoadError as sanRegError } from '../../sanswitch/registry.js';
import { buildFabrics } from '../../sanswitch/attribution.js';
import { listServers as listCvpServers, registryLoadError as cvpRegError } from '../../cvp/registry.js';
import { rowOwnerOf } from '../../cvp/overview.js';
import * as cdb from '../../cvp/db.js';
import { buildTopology } from '../../cvp/topology.js';
import { listPortMap, portMapLoadError } from '../../bmusage/portMap.js';
import { createYielder, drainGeneratorSliced } from '../../util/timeSlice.js';
import { toolIssue, storageIndex, fabricSnapshots } from './hostSan.js';
import { kickDemo } from './cvp.js';
import { isMockMode, ensureStorageDemo } from '../../mock/demo/storage.js';
import { ensureSanSwitchDemo } from '../../sanswitch/poller.js';
import { nameFromMacKey } from './cvpNet.js';
import {
  KIND_SAN, KIND_ARISTA, KIND_ARISTA_LAYER, storageKeyOf, sanKeyOf, cvpKeyOf, hostSubject, bmSubject, nameIndex, descSteps, sanSteps,
  linksView, countsView, basisView, linkIssues, gearPub, gearResolver, gearName, handName, sideOf,
} from '../../svctree/links.js';

export { gearPub, gearResolver, gearName, handName, sideOf };

const t = (v) => (v == null ? '' : String(v).trim());
const lc = (v) => t(v).toLowerCase();
const TOOL = Object.freeze({ st: 'storage-mon', san: 'san-switch', cvp: 'cvp' });
export const UNREAD = Object.freeze({
  st: '스토리지 등록부를 읽지 못했습니다.', san: 'SAN 스위치 등록부를 읽지 못했습니다.', cvp: 'Arista CVP 등록부를 읽지 못했습니다.',
  cvpDb: 'Arista 장비 자료를 읽지 못했습니다.', sanCalc: 'SAN 스위치 자료를 읽지 못했습니다.', port: '직접 맞춘 포트 기록을 읽지 못했습니다.',
});
/**
 * 장비 화면의 # 경로. 장비 하나를 여는 주소는 세 도구 모두 없다(web/src/components/invSearchQuery.js SCREEN — 목록 화면 + 고른 장비 넘기기 `<도구>:focus`) — 목록 화면의 주소를 준다.
 * 세 화면의 조회 라우트는 전체 범위 계정만 받으므로(fullScopeOnly) 범위 계정에는 주지 않는다 — 누르면 권한 안내만 나온다.
 */
const LINK = Object.freeze({ st: '#/tools/storage-mon/devices', san: '#/tools/san-switch', cvp: '#/tools/cvp/devices' });

/** 이 계정이 못 쓰는 도구의 까닭. 판정은 hostSan.js toolIssue 하나(기능 권한 + 도구 허용 목록). */
function deniedOf(user) {
  const out = {};
  for (const k of Object.keys(TOOL)) out[k] = toolIssue({ user }, TOOL[k])?.reason || null;
  return out;
}

// ───────── CVP 장비 · 층(짧게 기억) ─────────
const CVP_MS = 60_000;          // 장비 목록 — 부품 · 포트 집계까지 읽는 조회라 요청마다 하지 않는다
const LAYER_MS = 10 * 60_000;   // 층 추정 — LLDP 전체를 읽는다
/** 데모(목) 모드는 기동 뒤 수십 초에 걸쳐 장비를 심는다 — 심다 만 것을 오래 쥐고 있지 않는다. */
const keepMs = (ms) => (isMockMode() ? Math.min(ms, 20_000) : ms);
let _cvp = { sig: '', at: 0, p: null };
let _layer = { sig: '', at: 0, p: null };
const cvpSig = (servers) => servers.map((s) => `${s.id}|${t(s.agent)}|${t(s.datacenterId)}`).join('\n');
const pairOf = (d) => `${d.agent ?? ''}\u0000${d.cvpId}\u0000${d.key}`;

/** 등록부가 지금 담당한다고 말하는 행만(옛 담당 엣지의 남은 행을 세지 않는다 — cvp/overview.js rowOwnerOf). */
function cvpDevices(servers) {
  if (!servers.length) return Promise.resolve({ rows: [] });   // 등록한 CVP 가 없으면 줄도 없다 — 쓰지 않는 저장소가 깨져 있다고 '읽지 못했다' 고 하지 않는다
  const sig = cvpSig(servers); const now = Date.now();
  if (_cvp.p && _cvp.sig === sig && now - _cvp.at < keepMs(CVP_MS)) return _cvp.p;
  const p = (async () => {
    const r = await cdb.listDeviceRows({});
    if (r.unavailable) return { rows: [], unavailable: true };
    const own = rowOwnerOf(servers);
    return { rows: r.rows.filter(own).map((d) => ({ agent: d.agent, cvpId: String(d.cvpId), key: String(d.key), hostname: t(d.hostname), model: t(d.model), mgmtIp: t(d.mgmtIp), portsRead: d.portsRead, streaming: d.streaming, info: d.info })) };
  })();
  _cvp = { sig, at: now, p };
  p.then((r) => { if (r.unavailable && _cvp.p === p) _cvp.p = null; }, () => { if (_cvp.p === p) _cvp.p = null; });
  return p;
}
/** 장비 → 층('leaf'|'spine'|…). 못 만들면 빈 Map(화면은 ‘Arista 스위치’). 경로 추적(cvpPath.js)과 같은 입력 — LLDP 만, 포트 설명은 넣지 않는다. */
function layersOf(servers, rows) {
  if (!rows.length) return Promise.resolve(new Map());   // 장비가 없으면 CVP 저장소를 열지 않는다 — CVP 를 쓰지 않는 포탈의 쓰기 한 번이 파일을 만들거나 잠긴 파일을 기다리지 않게
  const sig = `${cvpSig(servers)}#${rows.length}`; const now = Date.now();
  if (_layer.p && _layer.sig === sig && now - _layer.at < keepMs(LAYER_MS)) return _layer.p;
  const p = (async () => {
    const l = await cdb.lldpAll();
    if (l.unavailable || !l.rows.length) return new Map();
    const keys = new Set(rows.map(pairOf));
    const topo = buildTopology({ devices: rows, lldp: l.rows.filter((r) => keys.has(pairOf(r))), lldpMeta: l.meta, ports: [] });
    return new Map(topo.nodes.map((n) => [cvpKeyOf(n.cvpId, n.key), n.layer]));
  })().catch((e) => { console.warn(`[svc-tree] Arista 층 추정 실패: ${e.message}`); if (_layer.p === p) _layer.p = null; return new Map(); });
  _layer = { sig, at: now, p };
  return p;
}

// ───────── 장비 목록 ─────────
/** 데모 장비가 등록부에 오르기를 기다린다 — 오른 뒤에도 이력 채우기가 수십 초 이어지는데(처음 켠 데모 실측 38.9초) 목록에는 쓰지 않으므로 끝까지 기다리지 않는다. */
const DEMO_WAIT_MS = 1_500;
async function demoGear() {
  let timer; const late = new Promise((r) => { timer = setTimeout(r, DEMO_WAIT_MS); });
  const seed = Promise.all([ensureStorageDemo(), ensureSanSwitchDemo()]).catch((e) => console.warn(`[svc-tree] 데모 장비 준비 실패: ${e.message}`));
  await Promise.race([seed, late]); clearTimeout(timer);
}
/** 스냅샷이 준 모델 — Unity · PowerMax 는 extra.model, PowerStore 는 어플라이언스마다, 아이실론은 노드마다. 여럿이면 많은 것 + ‘외 N종’. 없으면 ''. */
function modelOf(snap) {
  const one = t(snap?.extra?.model); if (one) return one;
  const n = new Map(); const add = (m) => { const s = t(m); if (s) n.set(s, (n.get(s) || 0) + 1); };
  for (const a of Array.isArray(snap?.extra?.appliances) ? snap.extra.appliances : []) add(a?.model);
  if (!n.size) for (const x of Array.isArray(snap?.nodes?.list) ? snap.nodes.list : []) add(x?.model);
  const l = [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return l.length ? `${l[0][0]}${l.length > 1 ? ` 외 ${l.length - 1}종` : ''}` : '';
}
/** 이름이 그 장비의 접속 주소인가(통째로 주소이거나 등록된 호스트 이름과 같다) — 저장소에 표지(addr)로 남겨, 등록이 풀리거나 등록부를 못 읽는 동안에도 비관리자에게 가린다. */
const nameIsHost = (name, host) => isWholeAddress(name) || (!!t(host) && lc(name) === lc(host));
/** 등록부 장비의 보이는 이름 — 비관리자는 기존 가림(이름 = 접속 주소 → 종류 + id · 그 밖의 통째 주소 → 토큰). */
function regName(d, admin) {
  const raw = t(d.name) || t(d.id); if (admin) return raw;
  const m = t(maskDeviceAddress(nameIsHost(raw, d.host) ? { ...d, name: d.host } : d).name) || t(d.id);   // 대소문자만 다른 접속 주소도 접속 주소다
  return isWholeAddress(m) ? maskedAddressName(m) : maskKeyString(m, 'text');
}
const cvpName = (d, admin) => (admin ? d.hostname || d.key : nameFromMacKey(d.hostname, d.key) ? NAMELESS : maskKeyString(d.hostname || d.key, 'hostname'));

/**
 * 이 계정이 고르거나 이름을 볼 수 있는 장비 전부.
 * @param dcs null(전체 범위) | Set<법인 id>(그 법인의 장비만 — 법인 미지정 장비는 알리지 않는다) · canon 법인 id → 법인 목록의 표기(손으로 고친 대문자 id 도 같은 법인 — datacenter/store.js sameCorp)
 * @returns {Promise<{ items: Map<string,{key,g,name,model,kind,addr,dc,link,raw,rawAddr}>, issues:{st,san,cvp}, sure:{st,san,cvp}, out:{has(key):boolean} }>}
 *   out.has(열쇠) = 이 계정에 알리면 안 되는 장비 — 직접 넣은 것이 여기 들면 줄도 수도 알리지 않는다(‘없어짐’ 이라고 하지 않는다). 응답에 싣지 않는다.
 *   ⚠ 도구 권한이 없는 것(issues)은 items 만 비운다. 어느 법인의 장비인가(own)는 권한과 상관없이 등록부로 안다 — items 에서 만들면 권한이 막힌 계정에게 다른 법인의 장비가 도로 보인다.
 */
export async function gearCatalog({ user, snap, dcs = null, canon = (dc) => dc }) {
  const admin = isAdminDetailUser(user); const full = !scopedVcenterIds(user, snap); const showAddr = admin && full;
  const issues = deniedOf(user); const sure = { st: false, san: false, cvp: false }; const items = new Map();
  const put = (key, o) => items.set(key, { key, ...o, addr: showAddr ? t(o.addr) : '', link: full ? o.link : '', rawAddr: nameIsHost(o.raw, o.addr) });
  /** 등록부가 말하는 법인 — 스토리지 · SAN 은 장비마다, Arista 는 CVP 서버마다. null = 그 등록부를 읽지 못했다. */
  const own = { s: null, w: null, a: null }; const dcMap = (l) => new Map(l.map((d) => [String(d.id), canon(t(d.datacenterId))]));
  if (isMockMode()) await demoGear();
  const stList = listStorageDevices(); const stBad = !!storageRegError(); if (!stBad) own.s = dcMap(stList);
  const sanList = listSanDevices(); const sanBad = !!sanRegError(); if (!sanBad) own.w = dcMap(sanList);
  const cvpList = listCvpServers(); const cvpBad = !!cvpRegError(); if (!cvpBad) own.a = dcMap(cvpList);
  if (!issues.st) {
    const list = stList; if (stBad) issues.st = UNREAD.st; else sure.st = true;
    const last = latestMapByDevice([storageLocalSnaps(), edgeStorageSnapshots()]);
    for (const d of list) {
      const type = TYPE_LABEL[d.type] || '';
      put(storageKeyOf(d.id), { g: 'st', name: regName(d, admin), raw: t(d.name) || t(d.id), model: modelOf(last.get(d.id)) || type, kind: type, addr: d.host, dc: canon(t(d.datacenterId)), link: LINK.st });
    }
  }
  if (!issues.san) {
    if (sanBad) issues.san = UNREAD.san; else sure.san = true;
    for (const d of sanList) put(sanKeyOf(d.id), { g: 'net', name: regName(d, admin), raw: t(d.name) || t(d.id), model: '', kind: KIND_SAN, addr: d.host, dc: canon(t(d.datacenterId)), link: LINK.san });
  }
  const dry = [];   // 장비를 아직 한 대도 못 받은 CVP 의 법인 — 거기 장비가 목록에 없는 것은 ‘없어짐’ 이 아니다
  if (!issues.cvp) {
    kickDemo();
    const servers = cvpList;
    if (cvpBad) issues.cvp = UNREAD.cvp;
    else {
      const r = await cvpDevices(servers).catch((e) => { console.warn(`[svc-tree] CVP 장비 목록 실패: ${e.message}`); return { rows: [], unavailable: true }; });
      if (r.unavailable) issues.cvp = UNREAD.cvpDb;
      else {
        const layers = await layersOf(servers, r.rows); const dcOf = dcMap(servers); const got = new Set(r.rows.map((d) => d.cvpId));
        for (const s of servers) if (!got.has(String(s.id))) dry.push(canon(t(s.datacenterId)));
        for (const d of r.rows) {
          const key = cvpKeyOf(d.cvpId, d.key);
          put(key, { g: 'net', name: cvpName(d, admin), raw: d.hostname || d.key, model: d.model, kind: KIND_ARISTA_LAYER[layers.get(key)] || KIND_ARISTA, addr: d.mgmtIp, dc: dcOf.get(d.cvpId) || '', link: LINK.cvp });
        }
        sure.cvp = true;
      }
    }
  }
  return narrowCatalog({ items, issues, sure, own, cvpDry: sure.cvp ? dry : null }, dcs);
}
const NO_OUT = Object.freeze({ has: () => false });
/**
 * 범위 계정(dcs)에 알리면 안 되는 열쇠인가.
 *   · 등록부에 있고 그 법인이 범위 밖이면 숨긴다(Arista 는 장비 줄이 없어도 열쇠에 든 CVP 서버의 법인으로 안다) · 등록부를 못 읽어 어느 법인의 것인지 모르면 숨긴다(확인하지 못한 이름을 내보내지 않는다).
 *   · 등록부에 없는 것(지워짐)은 놓인 폴더의 vCenter 몫으로 본다 — ‘지금은 없는 장비’ 로 보인다. 손으로 적은 것(h:)은 언제나 그 폴더의 것이다.
 */
function outOf(own, seesDc) {
  return { has: (key) => {
    const k = t(key)[0]; if (!Object.hasOwn(own, k) || key[1] !== ':') return false; const m = own[k]; if (!m) return true;
    const id = key.slice(2); const cut = k === 'a' ? id.indexOf('/') : -1; const dc = m.get(cut < 0 ? id : id.slice(0, cut)); return dc !== undefined && !seesDc(dc);
  } };
}
/**
 * 그 법인들에 등록된 CVP 가 있는가(등록부를 못 읽었으면 있다고 본다). CVP 저장소를 읽지 못했다는 까닭은 이때만 말한다 —
 * 등록이 한 대도 없으면 저장소를 열지 않아 까닭도 없으므로, 볼 수 없는 법인 때문에 까닭이 나오면 거기 CVP 가 있다는 것이 드러난다.
 */
const cvpWithin = (own, dcs) => !own || [...own.values()].some((dc) => !!dc && dcs.has(dc));
/** 장비 목록을 법인으로 좁힌다 — gearCatalog({ dcs }) 와 같은 결과(한 번 받아 여러 법인으로 나눠 쓸 때). dcs 가 null 이면 그대로. */
export function narrowCatalog(c, dcs) {
  const seesDc = (dc) => !dcs || (!!dc && dcs.has(dc)); const noCvp = !!dcs && !cvpWithin(c.own.a, dcs);
  const items = dcs ? new Map([...c.items].filter(([, it]) => seesDc(it.dc))) : c.items; const out = dcs ? outOf(c.own, seesDc) : NO_OUT;
  const cvpDry = c.cvpDry ? c.cvpDry.filter(seesDc) : noCvp ? [] : null;   // null = 등록부 · 자료를 읽지 못함(장비를 못 받은 CVP 가 없다는 뜻이 아니다)
  return { items, issues: { ...c.issues, ...(noCvp && c.issues.cvp === UNREAD.cvpDb ? { cvp: null } : {}) }, sure: { ...c.sure, cvp: !!cvpDry && !cvpDry.length }, own: c.own, out, cvpDry };
}

// ───────── 이음 표 ─────────
const TABLE_MS = 5 * 60_000;   // 스냅샷이 그대로여도 SAN · CVP 자료는 따로 돈다 — 이만큼 지나면 다시 만든다
const _tables = new Map();     // 'all' | 'corp' → { snap(WeakRef — 옛 인벤토리를 붙잡지 않는다), sig, at, p } — 두 칸뿐이라 상한이 따로 없다
let _builds = 0;
export const _tableBuildsForTest = () => _builds;
export function _resetForTest() { _tables.clear(); _cvp = { sig: '', at: 0, p: null }; _layer = { sig: '', at: 0, p: null }; _builds = 0; }

const _bmSig = new WeakMap();   // 준비 자료(prep) 하나에 한 번
function bmSig(prep) {
  let s = _bmSig.get(prep);
  if (s === undefined) _bmSig.set(prep, s = (prep.bms || []).map((d) => `${d.key}|${d.vc}|${d.name}|${d.tag}|${t(d.m?.usageKey)}|${prep.osHost?.get(d.key) || ''}`).join('\n'));
  return s;
}
/** 스냅샷 말고 표를 바꾸는 것 — 등록부 셋(장비 · 법인 · 담당) · 법인 배정 · 직접 맞춘 포트 · 물리 서버. 바뀌면 다음 요청이 곧바로 새 표를 본다. */
function tableSig(snap, prep, dcOf) {
  const reg = (l) => l.map((d) => `${d.id}|${t(d.datacenterId)}|${d.enabled !== false ? 1 : 0}`).join(',');
  const maps = listPortMap(); const last = maps.reduce((a, m) => Math.max(a, Number(m.at) || 0), 0);
  return [reg(listStorageDevices()), reg(listSanDevices()), cvpSig(listCvpServers()), `${maps.length}|${last}|${portMapLoadError() ? 1 : 0}`,
    (snap.vcenters || []).map((v) => `${v.id}=${t(dcOf(v.id))}`).join(','), bmSig(prep)].join('\n#');
}

async function sanPart(ver, subs, names, canon) {
  const y = createYielder(10); const all = []; const byDc = new Map();
  for (const s of await fabricSnapshots({ admin: true })) {
    const f = buildFabrics([s])[0]; if (!f) continue;   // 스위치 하나씩 — 역할 분류가 큰 조닝에서 수 ms 씩 걸린다
    const dc = canon(t(f.datacenterId)); all.push(f); const l = byDc.get(dc); if (l) l.push(f); else byDc.set(dc, [f]);
    await y();
  }
  const memo = new Map();
  const ctxOf = (corp) => {
    if (ver === 'corp' && !corp) return null;
    const k = ver === 'corp' ? corp : '';
    if (!memo.has(k)) memo.set(k, { fabrics: ver === 'corp' ? byDc.get(corp) || [] : all, storageOf: storageIndex({ corp: ver === 'corp' ? corp : null, admin: true }) });
    return memo.get(k);
  };
  await drainGeneratorSliced(sanSteps(subs, ctxOf, names), 10);
}

/** 그 서버의 법인에서 이 CVP 를 볼 수 있는가 — hostSan.js cvpServersFor 와 같은 규칙(전체 범위도 법인을 알면 그 법인 + 법인 미지정 CVP 만: 다른 법인의 같은 짧은 이름에 붙지 않게). */
const cvpOk = (ver, corp, dc) => (ver === 'corp' ? !!corp && dc === corp : !corp || !dc || dc === corp);

async function cvpPart(ver, hosts, bms, canon) {
  const servers = listCvpServers(); const r = await cvpDevices(servers); if (r.unavailable) return UNREAD.cvpDb;
  const dcOf = new Map(servers.map((s) => [String(s.id), canon(t(s.datacenterId))])); const y = createYielder(10);
  const ix = nameIndex([...hosts, ...bms]); await y();
  const okOf = (x, p) => cvpOk(ver, x.corp, dcOf.get(String(p.cvpId)) || '');
  for (let i = 0; i < r.rows.length; i += 32) {   // 장비 32대씩 읽고 버린다 — 포트 5만 줄을 한꺼번에 들고 있지 않는다
    const got = await cdb.portRowsOf(r.rows.slice(i, i + 32)); if (got.unavailable) return UNREAD.cvpDb;
    await drainGeneratorSliced(descSteps(ix, got.rows, okOf), 10); await y();
  }
  // 직접 맞춘 포트 — 서버 ↔ 기록의 대응은 성능 상세와 같은 함수 하나(resolvePerfTarget — (법인, 키) 쌍). 가상화 호스트의 기록은 없다(저장 라우트가 물리 서버 대상만 받는다).
  const by = new Map(); const keys = new Set();
  for (const m of listPortMap()) { const k = `${m.agent}\u0000${m.key}`; const l = by.get(k); if (l) l.push(m); else by.set(k, [m]); keys.add(m.key); }
  if (keys.size) {
    const bu = await import('./bmUsage.js'); const once = (fn) => { let p = null; return () => (p ||= fn()); };
    const D = { currentTargets: once(async () => (await import('../../bmusage/poller.js')).currentTargets()), listEdgeBmUsage: once(async () => (await import('../../central/bmUsageEdgePull.js')).listEdgeBmUsage()) };
    for (const x of bms) {
      if (!x.usageKey || !keys.has(x.usageKey)) continue;
      const f = await bu.resolvePerfTarget({}, D, { allowed: null, isAdmin: true, key: x.usageKey, vcenterId: x.vc }); await y();
      if (bu.perfTargetFail(f)) continue;
      for (const m of by.get(`${f.agent}\u0000${f.realKey}`) || []) { const dc = dcOf.get(String(m.cvpId)); if (dc !== undefined && (ver === 'all' || (x.corp && dc === x.corp))) x.port.add(cvpKeyOf(m.cvpId, m.deviceKey)); }
    }
  }
  return null;
}

async function buildTable(ver, snap, prep, dcOf, canon) {
  _builds += 1; const t0 = performance.now();
  const memo = new Map(); const corpOf = (vc) => { if (!memo.has(vc)) memo.set(vc, t(dcOf(vc))); return memo.get(vc); };
  const hosts = []; for (const h of Array.isArray(snap.hosts) ? snap.hosts : []) { const vc = t(h?.vcenterId); if (h && t(h.name)) hosts.push({ hk: `${vc}|${lc(h.name)}`, host: h, corp: corpOf(vc), subject: hostSubject(h), desc: new Set(), san: null }); }
  const bms = (prep.bms || []).map((d) => ({ key: d.key, vc: d.vc, usageKey: t(d.m?.usageKey), corp: corpOf(d.vc), subject: bmSubject(d.m || d, prep.osHost?.get(d.key)), desc: new Set(), port: new Set() }));
  const names = new Map(); const issues = { san: null, cvp: null, port: portMapLoadError() ? UNREAD.port : null };
  await sanPart(ver, hosts, names, canon).catch((e) => { console.warn(`[svc-tree] SAN 이음 계산 실패: ${e.message}`); issues.san = UNREAD.sanCalc; });
  const t1 = performance.now();
  issues.cvp = await cvpPart(ver, hosts, bms, canon).catch((e) => { console.warn(`[svc-tree] Arista 이음 계산 실패: ${e.message}`); return UNREAD.cvpDb; });
  const H = new Map(); const B = new Map();
  for (const x of hosts) {
    const s = x.san || { st: [], sw: [], state: 'unk' }; const old = H.get(x.hk);
    if (old && old.st.length + old.sw.length + old.ar.length >= s.st.length + s.sw.length + x.desc.size) continue;   // 같은 이름이 두 줄(다시 등록한 호스트) — 더 많이 이어진 것
    H.set(x.hk, { st: s.st, sw: s.sw, state: s.state, ar: [...x.desc] });
  }
  for (const x of bms) B.set(x.key, { port: [...x.port], desc: [...x.desc] });
  return { ver, at: Date.now(), hosts: H, bms: B, names, issues, ms: { san: Math.round(t1 - t0), cvp: Math.round(performance.now() - t1) } };
}

/**
 * 이음 표. 같은 입력이면 기억한 것을, 계산하는 중이면 그것을 함께 기다린다.
 * @param dcOf (vCenter id) → 그 vCenter 의 법인 id('' = 미지정) · canon 법인 id → 법인 목록의 표기(gearCatalog 와 같은 것 — 장비 쪽 법인도 같은 표기로 견준다)
 * @returns {Promise<{ ver, at, hosts: Map, bms: Map, names: Map, issues: { st, san, cvp, port } }>} — svctree/links.js 의 함수에만 넘길 것(응답에 싣지 않는다)
 */
export async function linkTable({ user, snap, prep, dcOf, canon = (dc) => dc }) {
  const no = deniedOf(user);
  if (no.san && no.cvp) return { ver: 'none', at: Date.now(), hosts: new Map(), bms: new Map(), names: new Map(), issues: { st: no.st, san: no.san, cvp: no.cvp, port: null } };
  const allowed = scopedVcenterIds(user, snap); const ver = allowed ? 'corp' : 'all'; const sig = tableSig(snap, prep, dcOf); const now = Date.now();
  let e = _tables.get(ver);
  if (!e || e.snap.deref() !== snap || e.sig !== sig || now - e.at > keepMs(TABLE_MS)) {
    const p = buildTable(ver, snap, prep, dcOf, canon); e = { snap: new WeakRef(snap), sig, at: now, p }; _tables.set(ver, e);
    p.catch(() => { if (_tables.get(ver)?.p === p) _tables.delete(ver); });
  }
  const b = await e.p; const mute = !!allowed && b.issues.cvp === UNREAD.cvpDb && !cvpWithin(new Map(listCvpServers().map((s) => [s.id, canon(t(s.datacenterId))])), new Set([...allowed].map(dcOf)));   // 표는 범위 계정이 함께 쓴다 — 까닭은 보는 사람의 법인으로 가른다
  return { ...b, issues: { st: no.st, san: no.san || b.issues.san, cvp: no.cvp || (mute ? null : b.issues.cvp), port: b.issues.port } };
}

// ───────── 한 대상의 줄 · 수 · 근거 ─────────
function dsDenied(user) {
  const who = !config.auth.enabled ? { role: toolActorOf({ user }).role } : user;
  return userHasPermission(who, 'inv.datastores') ? null : '데이터스토어 조회 권한이 없습니다.';
}
/** 계약 4절 `{ st, ds, net }`. */
export const linksOf = ({ table, catalog, devs, gears = [], snap, user }) => linksView({ table, catalog, devs, gears, snap, admin: isAdminDetailUser(user), dsIssue: dsDenied(user) });
/** 계약 5절의 수 `{ st, net, unkSt, unkNet }` — linksOf 의 n · unk 와 늘 같다. */
export const countsOf = ({ table, catalog, devs, gears = [] }) => countsView({ table, catalog, devs, gears });
/** 장비 열쇠 → { how, why } — 자동으로 이어진 것만. */
export const basisFor = ({ table, devs, catalog = null }) => basisView({ table, catalog, devs });
/** 자동 이음을 계산하지 못한 까닭 — { st: { reason }|null, net: { reason }|null }(계약 5절 stIssue · netIssue). 네트워크는 한쪽만 막혀도 까닭이 있다(다른 쪽 줄은 그대로 온다). */
export const issuesOf = ({ table, catalog = null }) => { const x = linkIssues(table, catalog); return { st: x.st, net: x.net }; };

/**
 * servicemap/build.js — 서비스 인벤토리 집계(순수, v2.887). 입력은 라우트(inputs.js)가 모은 구성원·파생 호스트와 저장소.
 *
 * ⚠ CPU·메모리 합산은 `corpusage/build.js` 의 emptyAgg/addAgg/finishAgg 를 **그대로 부른다**(4차 반증 15 — 복제 금지).
 *   못 읽음(unread)·오래됨(stale)·용량 모름(noCap)은 합계에 넣지 않고 따로 센다. 분모 0 이면 null('—').
 * ⚠ 꺼진 VM 은 사용률 합산에 넣지 않는다(꺼진 VM 의 0% 가 서비스 평균을 끌어내리지 않게) — off 로 센다.
 * ⚠ 부품 장애는 구성원 장애와 **영향 호스트 장애를 나눠** 센다(호스트 장애는 서비스 여럿이 공유 — 4차 반증 19).
 *   장애 DB 를 못 읽으면 구성원 faults 가 null 이고 faultsUnknown 으로 센다(0 이 아니다 — 4차 반증 10).
 * ⚠ 할당 합계(vCPU·메모리·스토리지)는 '투입된 자원' 이다 — 사용률을 못 읽은 서버도 들어간다(할당은 스냅샷 값).
 *
 * 구성원(입력):
 *   { key, keyKind, kind:'vm'|'bm', corp, name, folderPath, tags, scan, host, powered:true|false|null,
 *     cores, memGB, storageGB, usage:{state,cpuPct,memPct,src}, faults:number|null|undefined, backup:'ok'|'fail'|'never'|'off'|'cancel'|'none'|null|undefined,
 *     ip, serviceTag, source, remoteAgent }
 * 파생 호스트(입력): Map(`${corp}|${소문자 이름}` → { name, corp, serviceTag, usage, faults })
 */
import { emptyAgg, addAgg, finishAgg } from '../corpusage/build.js';
import { buildIndex, resolveMember, sortNameRules } from './resolve.js';
import { pinFor, pinEntries } from './pins.js';

const lc = (s) => String(s ?? '').trim().toLowerCase();
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const r3 = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
export const hostKeyOf = (corp, name) => `${corp}|${lc(name)}`;

// ── 8차 보강 C1 · C5: 판정 · 집계는 생성기 하나 — 동기 판(시험 · 작은 호출)과 시간 기준 양보 판(라우트 — createYielder)이 같은 코드를 돈다 ──
const CHECK_EVERY = 511;   // 512 구성원마다 양보 여부를 본다(실제 양보는 yielder 가 시간으로 정한다)
function runSync(it) { let r = it.next(); while (!r.done) r = it.next(); return r.value; }
async function runAsync(it, yielder) { let r = it.next(); while (!r.done) { if (yielder) await yielder(); r = it.next(); } return r.value; }
function deepFreeze(o) { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; }
/**
 * 판정 core(순수 · 판본과 무관): 법인별 색인 + 구성원마다 resolveMember. 라우트는 (스냅샷 세대 · 저장소 rev · 입력 세대)마다 한 번 만들어
 * 관리자 · 운영자 · 범위 계정 판본이 같이 쓴다(8차 보강 C1 — 예전에는 판본마다 전부 다시 판정했다).
 */
function* buildCoreGen({ members = [], map, pins = {}, bmFolderOf = null, bmFolderUnread = false } = {}) {
  const idx = buildIndex(map);
  // bmFolderOf(v2.987): 베어메탈 키 → 물리서버 폴더 경로(미분류 '' · 모름 undefined). 없으면(null) 물리서버 폴더 규칙을 건너뛴다.
  // bmFolderUnread(8차 F1): 물리서버 폴더 저장소를 못 읽음 — 그 규칙이 있는 법인의 베어메탈 판정은 '확인 안 됨'(resolve.js).
  const ctx = { tagCategory: map?.settings?.tagCategory || '', bmFolderOf, bmFolderUnread };
  const resolved = new Map();          // key → r (전 구성원 — 유령 판정은 범위와 무관한 전체 집합으로)
  let tick = 0;
  for (const m of members) { if ((++tick & CHECK_EVERY) === 0) yield; resolved.set(m.key, resolveMember(m, idx, ctx, pins)); }
  return { idx, resolved };
}
export function buildCore(input = {}) { return runSync(buildCoreGen(input)); }
export function buildCoreAsync(input = {}, yielder = null) { return runAsync(buildCoreGen(input), yielder); }

function emptyStat() {
  return {
    n: { vm: 0, bm: 0, total: 0 }, power: { on: 0, off: 0, unknown: 0 }, agg: emptyAgg(),
    // 8차 보강 D6: vCPU · VM 메모리 · 베어메탈 메모리도 '모름' 을 센다(예전에는 스토리지 · 베어메탈 코어만 — 부분 합이 표지 없이 나왔다)
    alloc: { vcpu: 0, vcpuUnknown: 0, vmMemGB: 0, vmMemUnknown: 0, storageGB: 0, storageUnknown: 0, bmCores: 0, bmMemGB: 0, bmCapUnknown: 0, bmMemUnknown: 0 },
    faults: { member: 0, memberUnknown: 0, host: 0, hostUnknown: 0 },
    backup: { ok: 0, fail: 0, never: 0, off: 0, cancel: 0, none: 0, unknown: 0, na: 0 },
    src: { pin: 0, folder: 0, bmfolder: 0, scan: 0, tag: 0, rule: 0, none: 0 }, drift: 0, unchecked: 0,
    byName: { scan: 0, tag: 0 },   // 서비스 이름 그대로(별칭 아님)로 걸린 스캔 라벨·태그 값 — 개명하면 끊기는 대수(5차 반증 R3)
    hosts: new Set(),
  };
}
function addMember(st, m, r) {
  st.n.total += 1;
  if (m.kind === 'vm') st.n.vm += 1; else st.n.bm += 1;
  if (m.powered === true) st.power.on += 1; else if (m.powered === false) st.power.off += 1; else st.power.unknown += 1;
  if (m.kind === 'vm') {
    if (num(m.cores) != null) st.alloc.vcpu += m.cores; else st.alloc.vcpuUnknown += 1;
    if (num(m.memGB) != null) st.alloc.vmMemGB += m.memGB; else st.alloc.vmMemUnknown += 1;
    if (num(m.storageGB) != null) st.alloc.storageGB += m.storageGB; else st.alloc.storageUnknown += 1;
    if (m.host) st.hosts.add(hostKeyOf(m.corp, m.host));
    // undefined = 이 법인에 Bareos Director 매핑이 없다(해당 없음 — 5차 검토 M1) · null = 원장을 못 읽음(모름)
    // 8차 보강 D1: Bareos 분류 그대로(실패·지연 · 백업 전 · 잡 꺼짐 · 취소 — 판정은 svcInventory backupOf 하나) · 모르는 값은 해당 없음으로 넣지 않는다
    if (m.backup === null) st.backup.unknown += 1; else if (m.backup === undefined) st.backup.na += 1;
    else if (Object.hasOwn(st.backup, m.backup) && m.backup !== 'unknown' && m.backup !== 'na') st.backup[m.backup] += 1; else st.backup.unknown += 1;
  } else {
    if (num(m.cores) != null) st.alloc.bmCores += m.cores; else st.alloc.bmCapUnknown += 1;
    if (num(m.memGB) != null) st.alloc.bmMemGB += m.memGB; else st.alloc.bmMemUnknown += 1;
    if (m.faults === null) st.faults.memberUnknown += 1; else if (num(m.faults) != null) st.faults.member += m.faults;
  }
  // 사용률: 꺼진 VM 은 넣지 않는다. 나머지는 corpusage addAgg 그대로(state ok/stale/unread · 용량 없으면 noCap).
  if (!(m.kind === 'vm' && m.powered === false)) addAgg(st.agg, { cores: num(m.cores), memGB: num(m.memGB), ...(m.usage || { state: 'unread' }) });
  st.src[r.src] = (st.src[r.src] || 0) + 1;
  if (r.drift) st.drift += 1;
  if (r.unchecked) st.unchecked += 1;
}
function finishStat(st, hostByKey) {
  for (const hk of st.hosts) {
    const h = hostByKey.get(hk);
    if (!h || h.faults === null) st.faults.hostUnknown += 1; else if (num(h.faults) != null) st.faults.host += h.faults;
  }
  const u = finishAgg(st.agg);
  return {
    n: st.n, power: st.power, hosts: st.hosts.size,
    // cpuUsed·cpuTotal 은 반올림 전 값(소수 3자리) — 지역 합계가 0.1코어 반올림을 수십 번 더해 '0%' 가 되지 않게(3차 반증 8)
    usage: { cpu: u.cpu.pct, mem: u.mem.pct, cpuN: u.cpu.n, memN: u.mem.n, unread: u.unread, stale: u.stale, noCap: u.noCap, src: u.src,
      cpuUsed: r3(st.agg?.cpu?.used), cpuTotal: r3(st.agg?.cpu?.total) },
    alloc: { ...st.alloc, vmMemGB: r1(st.alloc.vmMemGB), storageGB: r1(st.alloc.storageGB), bmMemGB: r1(st.alloc.bmMemGB) },
    faults: st.faults, backup: st.backup, src: st.src, drift: st.drift, unchecked: st.unchecked, byName: st.byName,
  };
}

/**
 * 전부 한 번에 — 판정은 구성원당 1회(결과 Map 을 표·큐·전역이 공유 — 4차 반증 9).
 * @param {{members:object[], map:object, pins:object, hostByKey:Map, allowed:Set|null, unreadCorps:Set, bmBlocked:boolean,
 *          corpNames:Map, scanEntries?:Map, adminView?:boolean, queueMembers?:object[]|null}} input
 *   queueMembers — members 와 같은 구성원을 큐에 실을 순서로 준 것(없으면 members 순서). 판정 · 집계에는 쓰지 않는다.
 */
function* buildInventoryGen({ members = [], map, pins = {}, hostByKey = new Map(), allowed = null, unreadCorps = new Set(), bmBlocked = false, bmHeldKeys = null, uuidUnreadCorps = new Set(), corpHold = new Map(), hypervHold = new Set(), snapInitial = false, corpNames = new Map(), scanEntries = new Map(), adminView = true, knownCorps = null, bmFolderOf = null, bmFolderUnread = false, queueMembers = null, core = null } = {}) {
  // 8차 보강 C1: 판정(색인 · 구성원마다 resolveMember)은 판본(범위 · 관리자)과 무관하다 — 라우트가 판본 밖에서 한 번 만든 core 를 넘기면 그대로 쓴다.
  const { idx, resolved } = core || (yield* buildCoreGen({ members, map, pins, bmFolderOf, bmFolderUnread }));
  const inScope = (vc) => (allowed ? !!vc && allowed.has(vc) : true);
  // 8차 보강 C3: 구성원이 없는 서비스 · 전역의 집계는 모두 같다 — 한 번 만들어 같이 쓴다(9,000 서비스면 finishStat 9,000번이었다). 고치면 던지게 얼린다.
  const EMPTY = deepFreeze(finishStat(emptyStat(), hostByKey));
  let tick = 0;

  const svcStat = new Map();           // serviceId → stat
  const unStat = new Map();            // corp → stat (미지정)
  const scoped = members.filter((m) => inScope(m.corp));
  // 8차 보강 D7: 범위 안 '확인 안 됨' 구성원의 원인별 수 — 오류 원문(sourceErrors)을 받지 않는 계정도 화면 띠로 이유를 안다
  const uncheckedBy = {};
  // 시안 충실 v3.117: KPI '영향 호스트' — 법인마다 VM 이 놓인 호스트를 **중복 없이** 센다(서비스별 hosts 를 더하면 여러 서비스를 떠받치는 호스트를 여러 번 센다).
  //   미지정 구성원도 넣는다(KPI 구성원 수와 같은 기준). 호스트 키는 법인을 품어 법인 사이에서 겹치지 않는다 — 전 법인 합 = 법인별 합.
  //   폴더를 고르면 그 폴더(하위 포함) 서비스 구성원의 호스트를 같은 방식으로 센다(folderHosts — 서비스 hosts 를 더하면 겹친다 · 시안에 없는 경우를 채운 것).
  const corpHosts = new Map();
  const folderHosts = new Map();       // corp → Map(폴더 경로 → Set(호스트 키))
  for (const m of scoped) {
    if ((++tick & CHECK_EVERY) === 0) yield;   // 8차 보강 C5: 시간 기준 양보 지점(비동기 판에서만 실제로 양보)
    const r = resolved.get(m.key);
    if (m.kind === 'vm' && m.host && m.corp) {
      const hk = hostKeyOf(m.corp, m.host);
      let hs = corpHosts.get(m.corp); if (!hs) corpHosts.set(m.corp, (hs = new Set())); hs.add(hk);
      const path = r.serviceId ? idx.get(m.corp)?.svcById.get(r.serviceId)?.path || '' : '';
      if (path) {
        let fm = folderHosts.get(m.corp); if (!fm) folderHosts.set(m.corp, (fm = new Map()));
        const parts = path.split('\\');
        for (let i = 1; i <= parts.length; i++) { const p = parts.slice(0, i).join('\\'); let fs = fm.get(p); if (!fs) fm.set(p, (fs = new Set())); fs.add(hk); }
      }
    }
    if (r.unchecked) { const by = r.uncheckedBy || 'other'; uncheckedBy[by] = (uncheckedBy[by] || 0) + 1; }
    const k = r.serviceId || null;
    const bucket = k ? svcStat : unStat;
    const id = k || m.corp || '';
    if (!bucket.has(id)) bucket.set(id, emptyStat());
    addMember(bucket.get(id), m, r);
    if (k && (r.src === 'scan' || r.src === 'tag') && lc(r.via) === lc(idx.get(m.corp)?.svcById.get(k)?.name)) bucket.get(id).byName[r.src] += 1;
  }

  // ── 법인별 서비스 행 ──
  const corps = [];
  const services = [];
  const corpIds = new Set([...Object.keys(map?.corps || {}), ...scoped.map((m) => m.corp).filter(Boolean)]);
  for (const vc of [...corpIds].filter(inScope).sort()) {
    const c = map?.corps?.[vc] || { folders: [], services: [], folderRules: [], aliases: [], nameRules: [], tagEnabled: false };
    corps.push({
      vcenterId: vc, name: corpNames.get(vc) || vc, folders: c.folders, tagEnabled: !!c.tagEnabled,
      // 이름 규칙은 **적용 순서대로** 싣고 순번을 붙인다(5차 M4 — 화면이 순서를 다시 계산하지 않게 · 판정 코어는 resolve.js 하나)
      folderRules: c.folderRules, aliases: c.aliases, nameRules: sortNameRules(c.nameRules || []).map((r, i) => ({ ...r, order: i + 1 })),
      bmFolderRules: c.bmFolderRules || [],
      unassigned: unStat.has(vc) ? finishStat(unStat.get(vc), hostByKey) : null,
      // v3.117 5축 1-1: 보류 법인(첫 수집 전 · 꺼짐)은 호스트를 센 적이 없다 — 0 이 아니라 모름(null). 화면은 '—' · 전체 합에는 '?' 표지
      hosts: corpHold.has(vc) ? null : (corpHosts.get(vc)?.size || 0),
      folderHosts: corpHold.has(vc) ? null : Object.fromEntries([...(folderHosts.get(vc) || new Map())].map(([p, hs]) => [p, hs.size])),
      stale: unreadCorps.has(vc),
      // 8차 보강 D2: 첫 수집 전 · 꺼진 법인(corp-pending · corp-disabled) — 그 법인 구성원은 합계에 없다(부분 합을 표지 없이 내지 않게)
      held: corpHold.get(vc) || null,
      // 등록 해제된 vCenter — 저장소에만 남은 법인 항목(5차 반증 R2). knownCorps 가 null(스냅샷 vCenter 0개 — 기동 직후 등)이면 판단하지 않는다.
      orphan: knownCorps ? !knownCorps.has(vc) : false,
    });
    for (const s of c.services) {
      services.push({ ...s, corp: vc, stat: svcStat.has(s.id) ? finishStat(svcStat.get(s.id), hostByKey) : EMPTY });
    }
    yield;
  }
  const noCorp = !allowed && unStat.has('') ? finishStat(unStat.get(''), hostByKey) : null;

  // ── 전역 축(카탈로그 + globalId) — 결정 1 A · 결정 2 A ──
  const globalById = new Map((map?.globals || []).map((g) => [g.id, g]));
  const gStat = new Map(); const gCells = new Map();
  for (const m of scoped) {
    if ((++tick & CHECK_EVERY) === 0) yield;
    const r = resolved.get(m.key);
    if (!r.serviceId) continue;
    const s = idx.get(m.corp)?.svcById.get(r.serviceId);
    if (!s || !s.globalId || !globalById.has(s.globalId)) continue;
    if (!gStat.has(s.globalId)) gStat.set(s.globalId, emptyStat());
    addMember(gStat.get(s.globalId), m, r);
    const ck = `${s.globalId}|${m.corp}`;
    if (!gCells.has(ck)) gCells.set(ck, emptyStat());
    addMember(gCells.get(ck), m, r);
  }
  // 8차 보강 D2: 연결된 법인 **전부**에 칸을 만든다 — 구성원이 0 인 법인도(지금 못 읽음 · 첫 수집 전 · 꺼짐이면 그 표지와 함께). 예전에는 구성원이 있는
  //   법인만 칸이 있어, 못 읽은 법인 · 수집 전 법인이 표지 없이 합계에서 빠졌다(부분 합 — '못 읽은 값은 0 이 아니다').
  const holdOf = (vc) => ({ stale: unreadCorps.has(vc), ...(corpHold.get(vc) ? { held: corpHold.get(vc) } : {}) });
  // 8차 보강 C2: 서비스를 전역별로 한 번만 묶는다(예전: 전역마다 전 서비스 filter — 200 × 9,000)
  const byGlobal = new Map();
  for (const s of services) if (s.globalId) { const l = byGlobal.get(s.globalId); if (l) l.push(s); else byGlobal.set(s.globalId, [s]); }
  const globals = (map?.globals || []).map((g) => {
    const linked = byGlobal.get(g.id) || [];
    const gCorps = [...new Set(linked.map((s) => s.corp))].sort();
    const partial = { stale: gCorps.filter((vc) => unreadCorps.has(vc)).length, held: gCorps.filter((vc) => corpHold.has(vc)).length };
    return { ...g, corps: gCorps, services: linked.map((s) => ({ id: s.id, corp: s.corp, name: s.name, owner: s.owner })), stat: gStat.has(g.id) ? finishStat(gStat.get(g.id), hostByKey) : EMPTY, partial };
  });
  const cells = {};
  const cellOf = (vc, f) => ({ n: f.n.total, vm: f.n.vm, bm: f.n.bm, faults: f.faults.member + f.faults.host, faultsUnknown: f.faults.memberUnknown + f.faults.hostUnknown, ...holdOf(vc), alloc: f.alloc, usage: { cpu: f.usage.cpu, mem: f.usage.mem, unread: f.usage.unread, stale: f.usage.stale, cpuUsed: f.usage.cpuUsed, cpuTotal: f.usage.cpuTotal }, backup: f.backup, hosts: f.hosts });
  for (const [ck, st] of gCells) {
    const [gid, vc] = [ck.slice(0, ck.indexOf('|')), ck.slice(ck.indexOf('|') + 1)];
    (cells[gid] ||= {})[vc] = cellOf(vc, finishStat(st, hostByKey));
  }
  for (const g of globals) {
    // 빈 칸은 짧게(약 90B — 집계 객체 전체면 404B 라 전역 응답이 현실 규모 0.75 → 1.6MB 로 늘었다) · 화면은 empty 를 '구성원 0'(알면) / '모름'(보류 · 못 읽음)으로 읽는다
    for (const vc of g.corps) if (!cells[g.id]?.[vc]) (cells[g.id] ||= {})[vc] = { n: 0, vm: 0, bm: 0, faults: 0, faultsUnknown: 0, hosts: 0, ...holdOf(vc), empty: true };
  }
  const globalNames = new Map((map?.globals || []).map((g) => [lc(g.name), g.id]));
  const unlinked = services.filter((s) => !s.globalId || !globalById.has(s.globalId))
    .map((s) => ({ id: s.id, corp: s.corp, name: s.name, suggest: globalNames.get(lc(s.name)) || null, n: s.stat.n.total }));

  // queueMembers(v2.990): **같은 구성원**을 큐에 실을 순서로(가린 판본 — 보이는 이름 → 보이는 키). 큐 순회는 구성원마다 독립이라 순서 · 표본(앞 N건)만 달라진다.
  //   판정(resolved) · 집계는 위에서 members 순서 그대로 끝냈다 — 판본마다 판정이 달라지지 않는다.
  yield;
  return { resolved, corps, services, noCorp, uncheckedBy, emptyStat: EMPTY, global: { globals, cells, unlinked }, queues: yield* buildQueuesGen({ members: queueMembers || members, resolved, pins, allowed, unreadCorps, bmBlocked, bmHeldKeys, uuidUnreadCorps, corpHold, hypervHold, snapInitial, idx, scanEntries, adminView, knownCorps }) };
}

/** 동기 판(시험 · 작은 호출). 입력 · 결과는 예전과 같다(core 를 주면 판정을 다시 하지 않는다). */
export function buildInventory(input = {}) { return runSync(buildInventoryGen(input)); }
/** 시간 기준 양보 판(라우트) — yielder 는 util/timeSlice.js createYielder(15ms 조각). */
export function buildInventoryAsync(input = {}, yielder = null) { return runAsync(buildInventoryGen(input), yielder); }

/**
 * 운영 큐(순수): 미지정 출처별 묶음 · 매핑 안 된 값 · 드리프트 · 고정 법인 불일치 · 불필요한 고정 · 유령 키(판정 보류 포함).
 * ⚠ 유령 판정은 **읽지 못한 출처를 막는다**(4차 반증 5): 그 법인 vCenter 를 지금 못 읽거나(unreadCorps) 베어메탈 출처를 못 읽으면
 *   (bmBlocked — 등록부 손상·엣지 만료 등) 그 고정은 유령이 아니라 '판정 보류' 다. v2.783 P-B3 와 같은 사고 유형.
 */
function* buildQueuesGen({ members = [], resolved, pins = {}, allowed = null, unreadCorps = new Set(), bmBlocked = false, bmHeldKeys = null, uuidUnreadCorps = new Set(), corpHold = new Map(), hypervHold = new Set(), snapInitial = false, idx, scanEntries = new Map(), adminView = true, knownCorps = null }) {
  const inScope = (vc) => (allowed ? !!vc && allowed.has(vc) : true);
  const groups = new Map();
  const unmapped = new Map();
  const drift = []; const mismatch = []; const redundant = []; const tagAmbiguous = []; const ruleOverlap = []; const aliasPins = []; const dangling = [];
  const NAME_CAP = 40;
  // 옛 키 → 그 옛 키를 가진 구성원들의 법인(범위와 무관한 전체 집합 — 고정이 범위 밖 법인 구성원의 것이어도 거짓 불일치가 되지 않게)
  // 키 → 그 키를 **지금 키나 옛 키로** 가진 구성원들의 법인(7차 반증 1: 태그 없는 ESXi 호스트의 지금 키 fl:sha1(이름)은 같은 이름의 태그 있는 호스트의
  //   옛 키와 같은 값이다 — 옛 키로만 표를 만들면 지금 키로 쓰이는 고정이 다른 법인 쪽에 거짓 불일치로 떴다)
  const keyCorps = new Map();
  const addKeyCorp = (k, c) => { if (!k || !c) return; if (!keyCorps.has(k)) keyCorps.set(k, new Set()); keyCorps.get(k).add(c); };
  for (const m of members) { if (!m.corp) continue; addKeyCorp(m.key, m.corp); for (const a of m.aliasKeys || []) addKeyCorp(a, m.corp); }
  let tick = 0;
  yield;
  for (const m of members) {
    if ((++tick & CHECK_EVERY) === 0) yield;
    if (!inScope(m.corp)) continue;
    const r = resolved.get(m.key);
    // 법인 귀속을 모르는 구성원(corp '')은 '법인이 바뀌었다' 고 단정하지 않는다(7차 반증 4 — 귀속 판정 오류 동안 모든 베어메탈 고정이 지우기 버튼과 함께 떴다).
    // 고정이 있는 법인에 그 키를 옛 키로 가진 구성원이 있으면 그 구성원이 쓰는 고정이다(7차 반증 1 변형 2).
    // 8차 보강(법인별 고정): 같은 키에 잠든 다른 법인 고정이 여럿일 수 있다 — 법인마다 한 행(그 고정이 있는 법인이 지운다 · 지금 소속은 이 법인 고정 · 자동 판정)
    if (m.corp) for (const [c, p] of pinEntries(pins[m.key])) if (c !== m.corp && !keyCorps.get(m.key)?.has(c)) mismatch.push({ key: m.key, name: m.name, kind: m.kind, corp: m.corp, pinCorp: c, serviceId: p.serviceId });
    // 없는 서비스를 가리키는 고정 — 판정은 자동으로 돌아가 있다. 예전에는 어디에도 안 보였다(7차 반증 5)
    if (r.pinDangling && m.corp) dangling.push({ key: m.key, name: m.name, kind: m.kind, corp: m.corp, serviceId: pinFor(pins[r.pinKey || m.key], m.corp)?.serviceId || '', ...(r.pinKey ? { aliasKey: r.pinKey } : {}) });
    // 다른 법인에 남은 옛 키(별칭) 고정(6차 4 — 예전에는 유령·불일치·옛 키 큐 어디에도 없었다). 법인 귀속을 모르는 구성원은 판단하지 않는다(F1).
    // ⚠ 고정이 있는 법인에 **같은 옛 키를 가진 다른 구성원**이 있으면 그 구성원이 승계한 고정이다 — 불일치가 아니다(남긴 것 ① 점검: 이름이 같은 ESXi 호스트가
    //   두 법인에서 베어메탈이면 태그를 읽기 전 옛 키가 같다. 예전에는 다른 법인 쪽에 거짓 불일치 행이 뜨고 그 '고정 지우기' 가 원래 서버의 고정을 지웠다).
    if (m.corp && Array.isArray(m.aliasKeys)) {
      for (const a of m.aliasKeys) {
        for (const [c, pa] of pinEntries(pins[a])) {
          if (c === m.corp || keyCorps.get(a)?.has(c)) continue;
          mismatch.push({ key: m.key, name: m.name, kind: m.kind, corp: m.corp, pinCorp: c, serviceId: pa.serviceId, aliasKey: a });
        }
      }
    }
    if (r.drift) drift.push({ key: m.key, name: m.name, kind: m.kind, corp: m.corp, pin: { serviceId: r.serviceId, by: pinFor(pins[r.pinKey || m.key], m.corp)?.by || '', at: pinFor(pins[r.pinKey || m.key], m.corp)?.at || 0 }, auto: { serviceId: r.auto.serviceId, src: r.auto.src, via: r.auto.via || '' },
      ...(r.driftChanged ? { changed: r.driftChanged.legacy ? { legacy: true } : { reviewedAuto: r.driftChanged.reviewedAuto } } : {}) });
    // 불필요한 고정 — 단 '모호한 자동 판정을 사람이 확인한 고정'(태그 모호·규칙 겹침)은 불필요하지 않다: 지우면 다시 모호로 돌아간다(3차 반증 4 — 순환)
    if (r.src === 'pin' && r.redundant && !r.auto?.tagAmbiguous && !r.auto?.ruleOverlap) redundant.push({ key: m.key, name: m.name, kind: m.kind, corp: m.corp, serviceId: r.serviceId, via: r.auto.src });
    // 태그가 둘 이상의 서비스에 걸림(5차 M5·R14) — 첫 값으로 정했지만 사람이 봐야 한다. 고정한 구성원은 사람이 이미 정했다.
    if (r.src === 'tag' && r.tagAmbiguous) tagAmbiguous.push({ key: m.key, name: m.name, kind: m.kind, corp: m.corp, serviceId: r.serviceId, tags: r.tagValues || [] });
    // 낮은 등급 키(별칭)로 저장된 고정 — 판정은 이미 쓰고 있다. '새 키로 옮기기' 대상(5차 R15)
    if (r.src === 'pin' && r.pinKey) aliasPins.push({ key: m.key, name: m.name, kind: m.kind, corp: m.corp, aliasKey: r.pinKey, serviceId: r.serviceId, state: 'alias' });
    // 새 키 고정과 옛 키(별칭) 고정이 **함께** 있다(6차 3·9) — 판정은 새 키를 쓰고 옛 키는 어디에도 안 보였다. 서비스가 같으면 '중복'(지워도 그만),
    // 다르면 '충돌'(REST 폴백 중 단 vm: 고정이 SOAP 복구 뒤 옛 iu: 고정에 조용히 지던 경우 등 — 사람이 고른다).
    else if (pinFor(pins[m.key], m.corp) && Array.isArray(m.aliasKeys)) {
      const main = pinFor(pins[m.key], m.corp);
      for (const a of m.aliasKeys) {
        const pa = pinFor(pins[a], m.corp);
        if (!pa) continue;
        aliasPins.push({ key: m.key, name: m.name, kind: m.kind, corp: m.corp, aliasKey: a, serviceId: main.serviceId, aliasServiceId: pa.serviceId, state: pa.serviceId === main.serviceId ? 'dup' : 'conflict' });
      }
    }
    // 이름 규칙 둘 이상(다른 서비스)이 걸림 — 결과가 적용 순서에 달렸다(3차 반증 1: 순서를 바꾼 업그레이드에서 조용히 옮겨 간 구성원).
    // v2.987: 물리서버 폴더 규칙으로 정해졌는데 스캔 라벨 · 이름 규칙이 다른 서비스를 가리키는 베어메탈도 같은 큐(src 'bmfolder' · others 'scan:…' · 'name:…')
    if ((r.src === 'rule' || r.src === 'bmfolder') && r.ruleOverlap) ruleOverlap.push({ key: m.key, name: m.name, kind: m.kind, corp: m.corp, serviceId: r.serviceId, via: r.via, src: r.src, others: r.ruleOverlap });
    if (r.serviceId) continue;
    let gk; let kind; let value = '';
    if (!m.corp) {   // 이유별로 나눈다(5차 R18 둘째 절) — 귀속 판정 실패 · 서비스 태그가 두 법인에 걸림 · 어느 규칙에도 맞지 않음
      kind = 'nocorp'; value = r.reason === 'no-corp-error' ? 'attr-error' : r.reason === 'no-corp-conflict' ? 'tag-conflict' : r.reason === 'no-corp-assign-unread' ? 'assign-unread' : '';
      gk = value ? `nocorp|${value}` : 'nocorp';
    }
    else if (r.unmapped?.kind === 'folder') { kind = 'folder'; value = r.unmapped.value; gk = `folder|${m.corp}|${value}`; }
    else if (r.unmapped?.kind === 'tag') { kind = 'tag'; value = r.unmapped.value; gk = `tag|${m.corp}|${lc(value)}`; }
    else if (r.unmapped?.kind === 'entry') { kind = 'entry'; value = r.unmapped.value; gk = `entry|${m.corp}|${value}`; }
    else if (r.unmapped?.kind === 'scan') { kind = 'scan'; value = r.unmapped.value; gk = `scan|${m.corp}|${lc(value)}`; }
    else if (r.reason === 'placement-unknown') { kind = 'placement'; gk = `placement|${m.corp}`; }
    // v3.133: Hyper-V VM 은 폴더·태그가 없다 — '배치를 못 읽음'(placement)과 섞지 않고 따로 묶는다(이름 규칙을 만들거나 고정할 대상)
    else if (r.reason === 'hyperv-no-name-rule') { kind = 'hyperv'; gk = `hyperv|${m.corp}`; }
    else {
      // 묶을 출처 없음 — 이유별로 나눈다(5차 R18: 예전에는 수동 등록·구버전 엣지·모르는 엔트리를 한 묶음으로 뭉뚱그렸다)
      kind = 'manual'; value = r.reason === 'scan-entries-unread' ? 'entries-unread' : r.reason === 'scan-entry-unknown' ? 'unknown-entry' : r.reason === 'source-old' ? 'old-source' : r.reason === 'source-unreported' ? 'not-reported' : r.reason === 'source-outside-registry' ? 'outside-registry' : '';
      gk = `manual|${m.corp}|${value}`;
    }
    if (!groups.has(gk)) {
      const e = kind === 'entry' ? scanEntries.get(value) : null;
      groups.set(gk, { key: gk, kind, corp: m.corp, value, n: 0, vm: 0, bm: 0, unchecked: 0, uncheckedBm: 0, uncheckedBy: {}, names: [], keys: [],
        ...(kind === 'entry' ? { entry: { id: value, ...(adminView && e ? { range: e.range || '' } : {}), service: e?.service || '' } } : {}) });
    }
    const g = groups.get(gk);
    g.n += 1; if (m.kind === 'vm') g.vm += 1; else g.bm += 1; if (r.unchecked) { if (m.kind === 'vm') g.unchecked += 1; else g.uncheckedBm += 1; const by = r.uncheckedBy || '?'; g.uncheckedBy[by] = (g.uncheckedBy[by] || 0) + 1; }   // 8차 재확인 G4 · 반증 N7: 무엇을 못 읽었는지(tag · folder · bmfolder · scan)
    if (g.names.length < NAME_CAP) g.names.push({ key: m.key, name: m.name, kind: m.kind });
    g.keys.push(m.key);
    if (kind === 'scan' || kind === 'tag') {
      const uk = `${m.corp}|${kind}|${lc(value)}`;
      if (!unmapped.has(uk)) unmapped.set(uk, { corp: m.corp, kind, value, n: 0 });
      unmapped.get(uk).n += 1;
    }
  }
  for (const g of groups.values()) { g.namesOmitted = Math.max(0, g.n - g.names.length); if (g.keys.length > 500) g.keys = g.keys.slice(0, 500); }

  // 유령 키 — 범위 안 법인의 고정 중 지금 구성원 전체 집합에 없는 키.
  const live = new Set(members.map((m) => m.key));
  // 별칭 고정은 유령이 아니다(5차 R15). 다른 법인의 별칭 고정은 위에서 '법인 불일치' 로 드러낸다(6차 4) — 유령으로 만들면 안 된다:
  // ⚠ 6차 반증 F1(재현): 법인 귀속이 잠시 빈 베어메탈(귀속 오류·태그가 두 법인에 걸림)의 옛 고정이 유령이 되어 정리 버튼으로 지워졌다.
  //   직접 키 고정은 같은 상황에서 불일치로 남는다 — 별칭도 같은 규칙(지우지 않고 보인다).
  for (const m of members) for (const a of m.aliasKeys || []) live.add(a);
  // VM 이 한 대도 없는 법인 — VM 고정(iu:·vm:)이 있으면 '그 VM 이 사라졌다' 가 아니라 '아직 못 받았다' 일 수 있다(6차 1: 기동 직후 첫 수집 전 pending 법인)
  // Hyper-V VM 은 세지 않는다 — vCenter VM 을 못 받은 법인에 Hyper-V VM 만 있다고 iu:·vm: 고정을 유령으로 풀지 않게.
  const vmCorps = new Set(); for (const m of members) if (m.kind === 'vm' && m.corp && m.platform !== 'hyperv') vmCorps.add(m.corp);
  // instanceUuid 를 **일부** VM 만 못 읽는 법인(그 VM 은 moref 키로 내려왔다 — 접근 불가 VM·엣지가 보낸 형식 오류 등)의 iu: 고정은 그 VM 의 것일 수 있다(7차 반증 2)
  const morefCorps = new Set(); for (const m of members) if (m.kind === 'vm' && m.corp && m.keyKind === 'moref') morefCorps.add(m.corp);
  const ghosts = []; const held = []; const orphaned = [];
  yield;
  const P = pins || {};
  for (const k in P) {   // 8차 보강 C5: Object.entries(5만 건 배열)를 만들지 않고 순회 · 양보 지점
    if ((++tick & CHECK_EVERY) === 0) yield;
    if (!Object.hasOwn(P, k) || live.has(k)) continue;
    const rec = P[k];
    for (const [, p] of pinEntries(rec)) {   // 8차 보강(법인별 고정): 기록 안의 법인마다
    if (!inScope(p.corp)) continue;
    // 등록 해제된 vCenter 의 고정 — 유령 정리(법인 쓰기 404)로는 못 지운다. '법인 항목 정리'(corp.purge) 대상으로 따로 센다(5차 반증 R2).
    if (knownCorps && !knownCorps.has(p.corp)) { orphaned.push({ key: k, serviceId: p.serviceId, corp: p.corp }); continue; }
    const svcName = idx?.get(p.corp)?.svcById.get(p.serviceId)?.name || '';
    const isBm = k.startsWith('st:') || k.startsWith('fl:');
    // VM 식별 키(instanceUuid)를 못 읽는 법인(REST 폴백 수집 등)의 iu: 고정 — 그 VM 이 정말 없는지 모른다(4차 반증 5).
    // ⚠ 4차 반증 2: 'st: 태그를 함대가 아직 안다' 로 보류하던 것은 되돌렸다 — 함대 키 집합에 ESXi 호스트 태그가 들어 있어 가상화 호스트가 된 서버의 고정을 영원히 붙잡았다.
    const isVm = k.startsWith('iu:') || k.startsWith('vm:');
    const uuidUnread = k.startsWith('iu:') && uuidUnreadCorps instanceof Set && uuidUnreadCorps.has(p.corp);
    // ⚠ 6차 1(높음 — 재현): unreadVcenters 는 pending(첫 수집 전)을 일부러 뺀다(다른 합계를 영원히 막지 않으려고). 그래서 기동 직후·꺼진 vCenter 의
    //   VM 고정이 전부 '유령 — 정리 대상' 이 됐고 정리 버튼으로 지워졌다. 수집 전 골격 스냅샷(initial)·pending·disabled 법인, 그리고
    //   **VM 이 한 대도 없는데 VM 고정이 있는** 법인은 판정 보류다(일괄 정리하지 않는다 — 보류 행의 '고정 지우기'(pins.clear)로 한 건씩 지울 수 있다).
    // v3.133: Hyper-V 고정(`hv:<등록 id>:<VMId>`) — 그 등록을 지금 전부 읽지 못했으면(수집 전 · 실패 · 호스트 일부만 · 꺼짐) 판정 보류다.
    //   vCenter 를 못 읽는 것(corp-unread)과는 별개의 출처라 따로 본다. 등록이 삭제됐으면 hypervHold 에 없으므로 유령이다(정리 대상).
    const isHv = k.startsWith('hv:');
    const hvHeld = isHv && hypervHold instanceof Set && (hypervHold.has('*') || hypervHold.has(k.slice(3, k.lastIndexOf(':'))));   // '*' = 등록부를 못 읽음(전부 보류)
    const why = snapInitial ? 'snapshot-initial'
      : isHv ? (hvHeld ? 'hyperv-unread' : '')
      : unreadCorps.has(p.corp) ? 'corp-unread'
        : corpHold.get(p.corp) || (isVm && !vmCorps.has(p.corp) ? 'corp-no-vms' : isBm && bmBlocked ? 'bm-source-unread' : isBm && bmHeldKeys?.has?.(k) ? 'bm-collector-listed' : uuidUnread ? 'uuid-unread'
          : k.startsWith('iu:') && morefCorps.has(p.corp) ? 'uuid-partial' : '');
    (why ? held : ghosts).push({ key: k, serviceId: p.serviceId, serviceName: svcName, corp: p.corp, by: p.by, at: p.at, ...(why ? { held: why } : {}) });
    }
  }
  return {
    unassigned: [...groups.values()].sort((a, b) => b.n - a.n || a.key.localeCompare(b.key)),
    unmapped: [...unmapped.values()].sort((a, b) => b.n - a.n),
    drift, mismatch, redundant, ghosts, ghostsHeld: held, orphaned, tagAmbiguous, ruleOverlap, aliasPins, dangling,
  };
}
export function buildQueues(input = {}) { return runSync(buildQueuesGen(input)); }

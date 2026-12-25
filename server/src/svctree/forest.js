/**
 * svctree/forest.js — 스냅샷 + 서비스 인벤토리 입력(gather) + 저장소 → 모든 vCenter 의 서비스 트리(순수 — DB · 네트워크 없음).
 *   · 장비 칸(vmDevice · bmDevice)은 여기 하나. 못 읽은 값은 null(0 이 아니다) — 합계는 build.js 가 null 을 빼고 따로 센다.
 *   · 디스크 · 네트워크 속도는 bytes/s 로 맞춘다. VM 은 최근 5분 창의 평균(contention/parse.js) · 물리 서버는 사용률 수집의 최신 행(corpusage/build.js ioOfRow).
 *   · 읽지 못한 vCenter 는 줄만 두고(마지막 값) 전체 합에서 뺀다.
 */
import { numOrNull } from '../util/numOrNull.js';
import { staleAfterMs } from '../contention/analyze.js';
import { drainGenerator } from '../util/timeSlice.js';
import { aliasGuardOf } from '../bmfolders/build.js';
import { isSystemVm } from '../veeam/backupStatus.js';
import { baseOf, overlayOf, rollup, emptyStat, mergeStat, addVm, addBm, namePath, hiddenAt, subtreeKeys, cmpName } from './build.js';

const t = (v) => (typeof v === 'string' ? v.trim() : '');
const lc = (v) => t(v).toLowerCase();
const isIp = (s) => typeof s === 'string' && s.length <= 64 && (s.includes('.') || s.includes(':'));
const pct = (v) => { const n = numOrNull(v); return n != null && n >= 0 ? n : null; };
const some = (v) => { const n = numOrNull(v); return n != null && n > 0 ? n : null; };   // 0 vCPU · 0 MB 인 VM 은 없다 — 수집기가 못 읽은 값을 0 으로 준 것

/**
 * VM 의 디스크가 놓인 데이터스토어 이름들 — null = 모름, [] = 디스크가 없음.
 *   구성을 아직 못 받은 것만이 아니라, 디스크는 있는데 이름을 하나도 얻지 못한 것 · 장치가 하나도 없는 것(vCenter 가 그 VM 의 장치 칸을 주지 않으면 수집이 빈 목록으로 남긴다)도 모름이다.
 */
function dsOf(dev) {
  if (!Array.isArray(dev?.disks)) return null;
  const names = [...new Set(dev.disks.map((k) => t(k?.datastore)).filter(Boolean))]; if (names.length) return names;
  const rest = ['nics', 'cdroms', 'floppies'].some((k) => dev[k]?.length > 0) || ['usb', 'serial', 'parallel', 'omitted'].some((k) => dev[k] > 0);
  return !dev.disks.length && rest ? [] : null;
}

/**
 * VM 한 대. x: { key, aliasKeys, backup, bk(어느 솔루션이 백업하는가 — backup.js), gpuPct(undefined = 이 VM 의 GPU 를 읽은 적 없음), stale(그 vCenter 를 못 읽는 중), now, perfStaleMs }
 */
export function vmDevice(vm, x) {
  const vc = t(vm.vcenterId); const on = vm.powerState === 'POWERED_ON'; const off = vm.powerState === 'POWERED_OFF';
  const p = vm.perfc; const fresh = on && !x.stale && p && Number.isFinite(p.at) && p.at <= x.now && x.now - p.at <= x.perfStaleMs ? p : null;
  const rate = (r) => { const n = numOrNull(r?.avg); return n != null && n >= 0 ? n * 1024 : null; };
  const used = numOrNull(vm.storageGB); const more = numOrNull(vm.uncommittedGB);   // 할당 = 쓴 것 + 아직 안 쓴 것 — 한쪽이라도 모르면 모름(vmExportCatalog 와 같다)
  const ips = [...new Set([vm.ipAddress, ...(Array.isArray(vm.ipAddresses) ? vm.ipAddresses : [])].map(t).filter(isIp))].slice(0, 32);
  return {
    kind: 'vm', key: x.key, aliasKeys: x.aliasKeys || [], vc, id: t(vm.id), name: t(vm.name), os: t(vm.guestOS), on, off, sus: vm.powerState === 'SUSPENDED', tpl: vm.template === true, sys: isSystemVm(vm),
    host: t(vm.host), hostKey: t(vm.host) ? `${vc}|${lc(vm.host)}` : '',
    vcpu: some(vm.cpuCount), memMB: some(vm.memMB), usedGB: used, diskGB: used == null || more == null ? null : used + more,
    cpu: on && !x.stale ? pct(vm.cpuUsagePct) : null, memPct: on && !x.stale ? pct(vm.memUsagePct) : null, io: fresh ? rate(fresh.diskKBps) : null, net: fresh ? rate(fresh.netKBps) : null,
    hasGpu: !!vm.gpu, gpu: vm.gpu && on ? pct(x.gpuPct) : null, backup: x.backup, bk: x.bk, ips, hn: t(vm.cfg?.guestHostName),
    ds: dsOf(vm.dev),
  };
}
/**
 * Hyper-V VM 한 대(v3.133) — hyperv/view.js hypervEntries 의 등록(reg) · 스냅샷 VM(v) → VM 장비. vCenter VM 과 같은 칸을 쓰되:
 *   · 키 = hv:<등록 id>:<VMId 소문자>(서비스 인벤토리 구성원 키와 같다 — hyperv/CLAUDE.md) · vc = 등록의 법인(vCenter id — 범위 · 합계 · 상태가 그 vCenter 를 따른다).
 *   · vCenter 폴더가 없다 — 그 vCenter 의 맨 위에 놓이고(prepareSteps 가 home = '' 로 둔다), 서비스(폴더)에는 사람이 옮겨 넣는다('VM 찾아 넣기' · 옮기기 — 배치 기록 data.vms).
 *   · id = ''(vCenter 의 VM 이 아니다 — 화면이 VM 상세 링크를 만들지 않는다) · ds = null(데이터스토어를 모른다 — 저장소 이음은 '구성을 못 읽은 VM' 으로 센다).
 *   · 사용률은 **지금 읽은 등록(live)** 의 켜진 VM 만. 낡은 값은 사용률로 싣지 않는다(못 읽은 값은 0 이 아니다). 메모리 사용률 = 수요 ÷ 할당(둘 다 읽었을 때만 · 100 상한).
 *   · 백업: Veeam · Bareos 대조 대상이 아니다 — backup · bk 가 undefined 라 합계의 '미연동' 으로 세어진다(백업 안 됨이라고 하지 않는다).
 */
export function hvDevice(reg, v, live) {
  const vc = t(reg?.vcenterId); const on = !!live && v?.powered === true; const off = !!live && v?.powered === false;   // 지금 읽지 못한 등록(낡은 값)의 전원 상태는 모름이다 — 며칠 전의 '켜짐' 을 지금 상태로 보이지 않는다
  const asg = numOrNull(v?.memAssignedMB); const dem = numOrNull(v?.memDemandMB);
  return {
    kind: 'vm', hv: true, key: `hv:${t(reg?.id)}:${lc(v?.id)}`, aliasKeys: [], vc, id: '', name: t(v?.name), os: '', on, off, sus: false, tpl: false, sys: false,
    host: t(v?.host), hostKey: t(v?.host) ? `${vc}|${lc(v.host)}` : '',
    vcpu: some(v?.cpuCount), memMB: some(on ? asg ?? v?.memStartupMB : v?.memStartupMB ?? asg), usedGB: numOrNull(v?.diskUsedGB), diskGB: numOrNull(v?.diskGB),
    cpu: on && live ? pct(v?.cpuPct) : null, memPct: on && live && dem != null && dem >= 0 && asg > 0 ? Math.min(100, Math.round((dem / asg) * 1000) / 10) : null, io: null, net: null,
    hasGpu: false, gpu: null, backup: undefined, bk: undefined, ips: (Array.isArray(v?.ips) ? v.ips : []).map(t).filter(isIp).slice(0, 32), hn: '', ds: null,
  };
}
/** 물리 서버의 운영체제 글 — 이름에 판이 들어 있거나 Windows(판 글자가 빌드 번호)면 이름만. 웹 bmFolders/hwText.js osText 와 같은 판정(짧게 줄이지는 않는다). */
export const osWord = (os) => { const name = t(os?.name); const ver = t(os?.ver); return (ver && !/^(?:microsoft )?windows/i.test(name) && !name.includes(ver) ? `${name} ${ver}` : name).trim().slice(0, 160); };
/** 물리 서버 한 대(gather 의 bm 구성원). x: { gpuPct(undefined = 모름), hasGpu, hw(iDRAC 하드웨어 요약 — idrac/hwSummary.js · 없으면 운영체제 · 디스크를 모른다) } */
export function bmDevice(m, x = {}) {
  const u = m.usage?.state === 'ok' ? m.usage : null;
  return {
    kind: 'bm', key: m.key, aliasKeys: m.aliasKeys || [], vc: t(m.corp), name: t(m.name), nameIsAddr: !!m.nameIsAddr, tag: t(m.serviceTag), model: t(m.model), os: osWord(x.hw?.os), diskGB: numOrNull(x.hw?.disk?.gb), powered: m.powered ?? null,
    cores: numOrNull(m.cores), memGB: numOrNull(m.memGB), cpu: u ? pct(u.cpuPct) : null, memPct: u ? pct(u.memPct) : null, io: u ? pct(u.io?.diskBps) : null, net: u ? pct(u.io?.netBps) : null,
    hasGpu: x.hasGpu === true || x.gpuPct !== undefined, gpu: pct(x.gpuPct), faults: m.faults === null || m.faults === undefined ? null : m.faults, at: numOrNull(u?.at), m,
  };
}
/**
 * 물리 GPU 서버(gpu/physicalStore.js) → 물리 서버 키. 등록부가 따로라 같은 법인에서 이름이 같거나(대소문자 무시) 접속 주소가 그 서버의 OS 접속 주소 · 관리 주소와 같은 것만,
 * 그것도 한 대로 정해질 때만 붙인다(짐작해서 붙이지 않는다). now − at 이 staleMs 를 넘은 값은 모름(폴러가 멈추면 — 긴급중단 — 저장소의 마지막 값이 그대로 남는다).
 */
export function physGpuIndex(rows, members, osHostOf = () => '', { now = Date.now(), staleMs = Infinity } = {}) {
  const out = new Map(); const by = new Map();
  const add = (vc, w, v, m) => { if (!v) return; const k = `${vc}|${w}|${v}`; const l = by.get(k); if (l) { if (!l.includes(m)) l.push(m); } else by.set(k, [m]); };
  for (const m of members) { const vc = t(m.corp); add(vc, 'n', lc(m.name), m); add(vc, 'h', lc(osHostOf(m)), m); add(vc, 'h', lc(m.mgmtHost), m); }
  for (const g of rows || []) {
    const vc = t(g?.vcenterId); const hit = by.get(`${vc}|h|${lc(g?.host)}`) || by.get(`${vc}|n|${lc(g?.name)}`);
    if (!g || !t(g.host) && !t(g.name) || !hit || hit.length !== 1) continue;
    const v = g.error || g.utilNA || (Number.isFinite(g.at) && now - g.at > staleMs) ? null : pct(g.utilPct); const k = hit[0].key;
    out.set(k, out.has(k) && out.get(k) != null && (v == null || out.get(k) > v) ? out.get(k) : v);
  }
  return out;
}

/** 한 번에 돌리는 꼴(시험) — 아래 둘은 vCenter 마다 · 장비 512 ~ 1,024대마다 쉬는 조각이고, 라우트는 util/timeSlice.js drainGeneratorSliced 로 양보하며 돌린다. */
export const prepare = (o) => drainGenerator(prepareSteps(o));
export const buildForest = (p, data, o) => drainGenerator(forestSteps(p, data, o));

/** 스냅샷 + 입력 한 벌에 한 번만 만드는 것 — 장비 목록 · vCenter 폴더 바탕. */
export function* prepareSteps({ snap, bms = [], bmAll = bms, uuidUnread = new Set(), bmHeld = null, hvVms = [], hvHeld = () => true, vmKeyOf, vmAliasKeys, backupOfVm = () => undefined, bkOfVm = () => undefined, hwOfBm = () => null, unread = new Set(), gpuOfVm = () => undefined, gpuOfBm = new Map(), hasGpuBm = () => false, now = Date.now(), refreshMs }) {
  const perfStaleMs = staleAfterMs(refreshMs);
  const vcs = new Map();
  for (const v of snap?.vcenters || []) { const id = t(v?.id); if (id && !vcs.has(id)) vcs.set(id, { vc: v, id, name: t(v.name) || id, raw: [], vms: [] }); }
  let n = 0;
  for (const vm of snap?.vms || []) {
    if ((++n & 511) === 0) yield;
    const e = vcs.get(t(vm?.vcenterId)); if (!e) continue;
    const { key, keyKind } = vmKeyOf(vm);
    e.raw.push(vm); e.vms.push(vmDevice(vm, { key, aliasKeys: vmAliasKeys(vm, keyKind), backup: backupOfVm(vm), bk: bkOfVm(vm), gpuPct: gpuOfVm(vm), stale: unread.has(e.id), now, perfStaleMs }));
  }
  const vmBy = new Map(); const dupVm = new Set(); const vmAlias = new Map(); const noUuid = new Set(uuidUnread);   // noUuid = 식별값을 못 읽은 VM 이 한 대라도 있는 vCenter(그 VM 이 '없어진 것' 의 정체일 수 있다)
  for (const e of vcs.values()) {
    yield; e.base = baseOf(e.vc, e.raw);
    e.vms.forEach((d, i) => { d.home = e.base.keyOfVm(e.raw[i]); if (d.key.startsWith('vm:')) noUuid.add(e.id); if (vmBy.has(d.key)) dupVm.add(d.key); else vmBy.set(d.key, d); for (const a of d.aliasKeys) vmAlias.set(a, d); });
    delete e.raw;
  }
  // Hyper-V VM(hvDevice) — 등록의 법인(vCenter) 맨 위에 놓는다. 그 vCenter 가 스냅샷에 없으면 넣지 않는다(법인 없는 Hyper-V 는 없다 — 설계 기본값 ③).
  for (const d of hvVms) { const e = vcs.get(d.vc); if (!e || !d.key || vmBy.has(d.key)) continue; d.home = ''; e.vms.push(d); vmBy.set(d.key, d); }
  // 물리 서버의 별칭 키(태그를 읽기 전의 키)는 이름에서 만든 값이라 다른 vCenter 의 같은 이름 호스트와 겹친다 — 같은 vCenter 안에서 한 서버만 주장할 때만 쓰고(판정은 bmfolders/build.js 하나 ·
  //   vCenter 를 모르는 서버는 어느 쪽일 수도 있으니 모두와 겹친 것으로 본다), 기록의 원래 vCenter(from)가 그 서버의 vCenter 일 때만 그 서버의 기록이다(deviceOf)
  const crowd = new Map(); for (const m of bmAll) { const vc = t(m.corp); const l = crowd.get(vc); if (l) l.push(m); else crowd.set(vc, [m]); }
  const okIn = new Map(); for (const [vc, l] of crowd) if (vc) okIn.set(vc, aliasGuardOf([...l, ...(crowd.get('') || [])]));
  // 별칭으로 걸리는 키는 지금 목록의 어느 서버 것일 수 있다(그 사이 그 서버의 vCenter 가 바뀌었거나 같은 이름이 둘) — 이어 붙이지 못해도 '지금은 없는 장비' 라고 하지 않는다
  const held = new Set(bmHeld || []); for (const m of bmAll) for (const k of m.aliasKeys || []) held.add(k);
  const bmList = bms.map((m) => {
    const ok = okIn.get(t(m.corp)); const aliasKeys = (m.aliasKeys || []).filter((k) => !!ok?.has(k));
    return bmDevice({ ...m, aliasKeys }, { gpuPct: gpuOfBm.has(m.key) ? gpuOfBm.get(m.key) : undefined, hasGpu: hasGpuBm(m), hw: hwOfBm(m) });
  });
  const bmAlias = new Map(); for (const d of bmList) for (const a of d.aliasKeys) bmAlias.set(`${d.vc}|${a}`, d);
  return { vcs, hvHeld, vmBy, vmAlias, dupVm, bms: bmList, bmBy: new Map(bmList.map((d) => [d.key, d])), bmAlias, noUuid, bmHeld: held };
}

/**
 * 기록의 키가 가리키는 지금 장비 — 없으면 null. **기록 ↔ 장비의 판정은 여기 하나다**(반대 방향은 ownersOf 가 이것으로 만든다).
 *   이름에서 만든 키(태그를 읽기 전의 키)는 다른 vCenter 의 같은 이름 서버와 겹친다 — 기록을 적을 때의 vCenter(rec.from)에 그 키의 주인이 있으면 그 장비가 먼저다. kind: 'vm' | 'bm'.
 */
export function deviceOf(prep, kind, key, rec = null) {
  const own = (kind === 'vm' ? prep.vmBy : prep.bmBy).get(key); const from = rec?.from; if (own && (!from || own.vc === from)) return own;
  const d = !from ? null : kind === 'vm' ? prep.vmAlias.get(key) : prep.bmAlias.get(`${from}|${key}`); return d && d.vc === from ? d : own || null;
}
/** 그 기록의 장비가 원래 어느 vCenter(법인) 것인가 — 지금 있으면 그 장비의 것, 없으면 넣을 때 적어 둔 것(from). 모르면 ''. */
export const originOf = (prep, kind, key, rec) => deviceOf(prep, kind, key, rec)?.vc || rec?.from || '';
/**
 * 장비 → 그 장비의 배치 기록 키(나중 것이 앞 — 맨 앞이 지금 쓰이는 줄). 한 장비의 기록이 둘일 수 있다(그 사이 식별값을 못 읽은 적이 있다) — 넣기 · 빼기 · 초기화는 **전부** 지운다(옛 줄이 남으면 그 자리로 되살아난다).
 *   저장소 한 판 · 입력 한 벌에 한 번 만든다.
 */
const _own = new WeakMap();
export function ownersOf(prep, data) {
  const was = _own.get(data); if (was?.prep === prep) return was.keys;
  const keys = new Map();
  for (const [kind, map] of [['vm', data.vms], ['bm', data.bms]]) {
    const mine = new Set();
    for (const [k, p] of Object.entries(map)) { const d = deviceOf(prep, kind, k, p); if (!d) continue; const l = keys.get(d); if (l) l.push(k); else { keys.set(d, [k]); mine.add(d); } }
    for (const d of mine) { const l = keys.get(d); if (l.length > 1) l.sort((a, b) => map[b].at - map[a].at || (a === d.key ? -1 : b === d.key ? 1 : a < b ? -1 : 1)); }
  }
  _own.set(data, { prep, keys }); return keys;
}
/** 그 기록을 이 범위(allowed — null 이면 전부)에서 볼 수 있는가 — 장비의 원래 vCenter 와 놓인 vCenter 가 모두 범위 안인 것만(모르면 못 본다 — 범위 밖으로 옮겨 둔 VM 은 원래 자리에 보인다). */
export const seesRec = (prep, allowed) => (kind, key, rec) => !allowed || (allowed.has(rec?.vc) && allowed.has(originOf(prep, kind, key, rec)));
const NOKEY = Object.freeze([]);
export const recordKeys = (prep, data, d) => ownersOf(prep, data).get(d) || NOKEY;
/** 이 장비의 지금 배치 기록 — { k, p } | null. */
export function recordOf(prep, data, d) { const k = recordKeys(prep, data, d)[0]; return k ? { k, p: (d.kind === 'vm' ? data.vms : data.bms)[k] } : null; }
/**
 * 트리 x 에 놓인 장비의 값을 믿어도 되는가 — 원래 vCenter 의 수집 상태(모르면 놓인 곳의 상태). 본 화면의 합계와 표(CSV)가 같이 쓴다.
 *   폴더를 못 읽은 것(nofold)은 그 vCenter 안에서만 문제다 — 다른 vCenter 의 폴더로 옮겨 둔 장비는 자리를 안다.
 */
export function deviceState(byId, d, x) { if (x.state === 'nofold') return 'nofold'; const st = (byId.get(d.vc) || x).state; return st === 'nofold' ? 'ok' : st; }
/**
 * 전체 트리. allowed = 조회 범위(Set) | null(전부) — 범위 밖 vCenter 와 그 장비는 처음부터 넣지 않는다.
 * 상태: ok · unread(못 읽음) · pending(첫 수집 전) · disabled(수집 꺼짐) · nofold(값은 읽었지만 폴더를 주지 않아 어느 서비스의 것인지 모름 — build.js blind). ok 가 아니면 합계에서 뺀다.
 *   합계는 **장비의 원래 vCenter** 로 가른다 — 읽은 vCenter 의 VM 을 못 읽는 vCenter 의 폴더로 옮겨 두었다고 합계에서 사라지지 않는다.
 * @returns {{ list: {id,name,state,tree,roll,at,sum}[], byId: Map, total: stat, unread: number, placeOf: Map }}
 */
/** 넣어 둔 스토리지 · 네트워크 장비가 있는가 — 범위 계정에는 손으로 적은 것만 센다(등록된 장비는 그 뒤로 다른 법인의 것이 됐을 수 있고, 그것은 여기서 알 수 없다 — routes/api/svcTree.js gearKit). */
const gearHeld = (rec, allowed) => Object.values(rec?.gears || {}).some((p) => !allowed || p.key.startsWith('h:'));
export function* forestSteps(prep, data, { allowed = null, unread = new Set(), hold = new Map() } = {}) {
  const list = []; const byId = new Map(); const placeOf = new Map(); const total = emptyStat(); let nUnread = 0; const sees = seesRec(prep, allowed);
  for (const e of prep.vcs.values()) {
    if (allowed && !allowed.has(e.id)) continue;
    yield; const h = hold.get(e.id); const o = placesOf(data, e.id); const held = e.base.mode === 'none' && (o.bms.some(([k, p]) => sees('bm', k, p)) || o.vms.some(([k, p]) => sees('vm', k, p)) || o.away.some(([k, p]) => sees('vm', k, p)) || gearHeld(data.vcs[e.id], allowed)); const tree = overlayOf(e.base, data.vcs[e.id], held);
    const state = h === 'corp-pending' ? 'pending' : h === 'corp-disabled' ? 'disabled' : unread.has(e.id) ? 'unread' : tree.blind ? 'nofold' : 'ok';
    const x = { id: e.id, name: e.name, state, tree, at: new Map(), gears: gearsAt(tree, data.vcs[e.id]), guest: false };   // guest = 다른 vCenter 의 장비가 들어와 있다
    list.push(x); byId.set(e.id, x);
  }
  const put = (x, k, d) => {
    let o = x.at.get(k); if (!o) { o = { vms: [], bms: [] }; x.at.set(k, o); }
    (d.kind === 'vm' ? o.vms : o.bms).push(d); placeOf.set(d.key, { vc: x.id, k }); if (d.vc !== x.id) x.guest = true;
  };
  const sound = (d, x) => deviceState(byId, d, x) === 'ok';
  let n = 0;
  for (const e of prep.vcs.values()) for (const d of e.vms) {
    if ((++n & 1023) === 0) yield;
    const uniq = !prep.dupVm.has(d.key);   // 복제된 uuid 가 둘이면 어느 VM 의 기록인지 모른다 — 둘 다 vCenter 자리에 둔다
    const p = uniq ? recordOf(prep, data, d)?.p : null; const x = p ? byId.get(p.vc) : null; const home = byId.get(d.vc);
    if (!home) continue;                   // 범위 밖 vCenter 의 VM — 내 폴더로 옮겨 둔 것이어도 보이지 않는다
    if (x) put(x, x.tree.placeKey(p.folder), d); else put(home, home.tree.placeKey(d.home), d);   // 옮겨 둔 vCenter 가 내 범위 밖이거나 등록에서 빠졌으면 원래 자리에 보인다
  }
  for (const d of prep.bms) {
    const p = recordOf(prep, data, d)?.p; const x = p ? byId.get(p.vc) : null;
    if (x && !(allowed && !allowed.has(d.vc))) put(x, x.tree.placeKey(p.folder), d);
  }
  for (const x of list) {
    yield; x.roll = rollup(x.tree, x.at);
    if (x.state === 'unread') nUnread += 1;
    // sum = 전체 합계에 들어간 이 vCenter 의 몫 — 위 막대와 뿌리 줄의 비중이 이것을 쓴다(줄의 수로 셈하면 합계와 어긋난다: 읽지 못한 vCenter 의 장비가 여기 폴더에 있거나 그 반대일 때)
    if (!x.guest) { x.sum = x.state === 'ok' ? x.roll.root.stat : emptyStat(); mergeStat(total, x.sum); continue; }
    x.sum = emptyStat(); const out = new Set(x.roll.rows.filter((r) => r.underHidden || r.node.hidden).map((r) => r.k));
    for (const [k, o] of x.at) if (!out.has(k)) { for (const d of o.vms) if (sound(d, x)) addVm(x.sum, d); for (const d of o.bms) if (sound(d, x)) addBm(x.sum, d); }
    mergeStat(total, x.sum);
  }
  return { list, byId, total, unread: nUnread, placeOf };
}

/**
 * 직접 넣은 스토리지 · 네트워크 장비 — Map<지금 놓인 폴더 키, 기록[]>. 한 장비는 여러 폴더에 들어갈 수 있다(결정 86) · 가리키던 폴더가 없어져 두 기록이 한 폴더로 모이면 한 번만 센다(나중 것).
 *   합계(VM · 물리 서버)에는 들어가지 않는다. 그 장비를 이 계정이 볼 수 있는지는 부르는 쪽(routes/api/svcTree.js gearKit)이 가른다.
 */
function gearsAt(tree, rec) {
  const at = new Map();
  for (const p of Object.values(rec?.gears || {})) {
    const k = tree.placeKey(p.folder); let l = at.get(k); if (!l) { l = new Map(); at.set(k, l); }
    const was = l.get(p.key); if (!was || p.at > was.at) l.set(p.key, p);
  }
  return new Map([...at].map(([k, l]) => [k, [...l.values()]]));
}
/** 그 폴더(하위 포함 · 뺀 폴더 제외)에 직접 넣은 장비의 기록 — 같은 장비는 한 번만. own = 바로 아래만. 뺀 폴더 · 없는 폴더면 빈 배열. */
export function gearsUnder(x, k, { own = false } = {}) {
  if (own) return x.gears.get(k) || []; if (!x.gears.size || hiddenAt(x.tree, k)) return [];
  const out = new Map(); for (const f of k === '' ? ['', ...x.roll.rows.filter((r) => !r.underHidden && !r.node.hidden).map((r) => r.k)] : subtreeKeys(x.roll.rows, k)) for (const p of x.gears.get(f) || []) if (!out.has(p.key)) out.set(p.key, p);
  return [...out.values()];
}

/** 장비의 지금 폴더 — { path:[이름…], hidden } | null(폴더 없음 · 뿌리면 path 가 빈 배열). */
export function whereIs(forest, key) {
  const p = forest.placeOf.get(key); if (!p) return null;
  const x = forest.byId.get(p.vc);
  return { vc: p.vc, vcName: x.name, k: p.k, path: namePath(x.tree, p.k), hidden: hiddenAt(x.tree, p.k) };
}

/** 배치 기록을 vCenter 별로 나눈 것(저장소 한 판에 한 번) — Map<vc, { bms: [[key, rec]…], vms: …, away: 이 vCenter 의 VM 인데 다른 vCenter 의 폴더로 옮겨 둔 것 }>. */
const _split = new WeakMap(); const NONE = Object.freeze({ bms: [], vms: [], away: [] });
export function placesOf(data, vc) {
  let m = _split.get(data);
  if (!m) {
    m = new Map(); const at = (id) => { let o = m.get(id); if (!o) { o = { bms: [], vms: [], away: [] }; m.set(id, o); } return o; };
    for (const w of ['bms', 'vms']) for (const e of Object.entries(data[w])) { at(e[1].vc)[w].push(e); if (w === 'vms' && e[1].from && e[1].from !== e[1].vc) at(e[1].from).away.push(e); }
    _split.set(data, m);
  }
  return m.get(vc) || NONE;
}
const pathIn = (tree, k) => (k === '' ? '맨 위' : namePath(tree, k).join(' › '));
const ORDER = Object.freeze({ st: -2, net: -1, hidden: 0, name: 1, parent: 2, added: 3, removed: 4, bm: 5, vm: 6 });
/**
 * '바꾼 곳' — vCenter 와 다르게 해 둔 것(그 vCenter 하나). 줄: { t: st|net|hidden|name|parent|added|removed|bm|vm, k(폴더 키) | key(장비 키), name, to?, was?, vms?, bms?, gone?, off?, at }.
 *   gone = 가리키던 폴더 · 장비가 지금 목록에 없다 — 'sure'(다 읽었는데 없음) · 'maybe'(못 읽는 중 · 빈 폴더를 알 수 없는 수집 · 상한에서 잘린 목록이라 단정하지 못함).
 *   off = 기록은 있는데 지금 적용하지 않는 까닭 — 'lost'(옮길 곳 · 만든 곳의 폴더를 찾지 못함 — 장비면 가장 가까운 위 폴더에 있다) · 'loop'(서로의 안이 됨) · 'dup'(같은 식별값의 VM 이 둘) · 'corp'(적용하지만 장비가 다른 법인으로 바뀌었다).
 *   away = 이 vCenter 의 VM 을 다른 vCenter 의 폴더로 옮겨 둔 것(그 vCenter 의 목록에도 같은 줄이 있다) — 이 vCenter 에서도 되돌릴 수 있다.
 * 조회 범위(forest) 밖 장비의 기록은 줄도 수도 만들지 않는다 — 내 폴더에 들어 있어도 이름 · 키 · 주소를 알리지 않는다(원래 vCenter 를 모르는 기록도 범위 계정에는 싣지 않는다).
 * @param {(p:object)=>object|null} [o.gear] 직접 넣은 장비의 기록 → 그 계정에 보이는 줄의 칸({ key, name, hand?, gone?, off? }) · 볼 수 없으면 null
 * @param {(c:object)=>object} [o.mask] 그 계정에 보이는 줄로 바꾼다(이름 · 키) — **바꾼 뒤에** 정렬한다(가린 원문의 순서가 드러나지 않게 — 호출부가 앞 몇 건만 싣는다).
 */
export function changesOf(x, data, prep, forest, { bmSure = true, allowed = null, sameCorp = () => true, gear = () => null, mask = (c) => c } = {}) {
  const { tree } = x; const rowOf = new Map(x.roll.rows.map((r) => [r.k, r])); const out = [];
  const path = (k) => pathIn(tree, k); const full = x.state === 'ok' && tree.mode === 'list' && !tree.over;
  for (const n of tree.nodes.values()) {
    const b = { k: n.k, at: n.at || 0 };
    if (n.hidden && !n.removed) { const r = rowOf.get(n.k); out.push({ ...b, t: 'hidden', name: n.name, vms: r?.allVm || 0, bms: r?.allBm || 0 }); }   // 안에서 또 뺀 폴더의 것까지 — 본 화면의 '뺀 폴더' 와 같은 수
    if (n.portal) { out.push({ ...b, t: 'added', name: n.name, to: path(n.up), ...(n.parentLost ? { was: tree.seenName(n.parentRaw), off: 'lost' } : {}) }); continue; }
    if (n.renamed) out.push({ ...b, t: 'name', was: n.vcName, name: n.name });
    if (n.offTo !== undefined && (n.parentLost || n.loop)) out.push({ ...b, t: 'parent', name: n.name, to: n.parentLost ? tree.seenName(n.offTo) : path(tree.placeKey(n.offTo)), off: n.parentLost ? 'lost' : 'loop' });
    else if (n.moved && !n.removed) out.push({ ...b, t: 'parent', name: n.name, was: path(tree.placeKey(n.vcParent)), to: path(n.up) });
    if (n.removed) out.push({ ...b, t: 'removed', name: n.name, to: path(tree.placeKey(n.parent)) });
  }
  for (const { k, e } of tree.gone) for (const w of ['hidden', 'name', 'parent', 'removed']) if (e[w] !== undefined) out.push({ k, t: w, name: w === 'name' ? e.name : tree.seenName(k), was: w === 'name' ? tree.seenName(k) : undefined, gone: full ? 'sure' : 'maybe', at: e.at || 0 });
  for (const [k, list] of x.gears) for (const p of list) { const c = gear(p); if (c) out.push({ t: p.g, k, key: c.key, name: c.name, to: path(k), at: p.at, ...(c.hand ? { hand: true } : {}), ...(c.gone ? { gone: c.gone } : {}), ...(tree.lost(p.folder) ? { off: 'lost', was: tree.seenName(p.folder) } : c.off ? { off: c.off } : {}) }); }
  const mine = placesOf(data, x.id);
  for (const [kind, list] of [['bm', mine.bms], ['vm', mine.vms], ['vm', mine.away]]) for (const [key, p] of list) {
    const d = deviceOf(prep, kind, key, p); const from = d?.vc || p.from || '';
    if (allowed && !(from && allowed.has(from))) continue;
    if (d && recordKeys(prep, data, d)[0] !== key) continue;   // 같은 장비의 옛 기록 — 지금 쓰이는 한 줄만(다음에 옮기거나 되돌릴 때 함께 지운다)
    const away = list === mine.away; const y = away ? forest.byId.get(p.vc) : x; if (!y && allowed) continue;   // 내 범위 밖의 vCenter 로 옮겨 둔 것은 원래 자리에 보인다 — 바뀐 것으로 알리지 않는다
    const c = { t: kind, key, name: d?.name || p.name, to: !y ? '' : `${away ? `${y.name} › ` : ''}${away ? pathIn(y.tree, y.tree.placeKey(p.folder)) : path(tree.placeKey(p.folder))}`, at: p.at, ...(away ? { away: p.vc } : {}) };
    if (!d) c.gone = (kind === 'bm' ? bmSure && !prep.bmHeld?.has(key) && forest.byId.get(from)?.state === 'ok' : vmSure(forest, prep, key, from)) ? 'sure' : 'maybe';
    else if (kind === 'vm' && prep.dupVm.has(d.key)) c.off = 'dup'; else if (!y || y.tree.lost(p.folder)) { c.off = 'lost'; c.was = y ? y.tree.seenName(p.folder) : ''; }
    else if (d.vc !== y.id && !sameCorp(d.vc, y.id)) c.off = 'corp';
    out.push(c);
  }
  return out.map((c) => { const m = mask(c); return { m, o: ORDER[c.t], n: String(m.name ?? ''), k: String(m.k ?? m.key ?? '') }; })
    .sort((a, b) => a.o - b.o || cmpName(a.n, b.n) || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0)).map((y) => y.m);
}
/** 그 VM 이 정말 없어졌다고 말할 수 있는가 — **그 VM 의** vCenter 를 다 읽었고, 그 수집이 모든 VM 의 식별값(instanceUuid)을 준 때만. */
function vmSure(forest, prep, key, from) {
  // Hyper-V VM 의 기록(hv:) — 그 등록을 지금 온전히 읽었을 때만 '없어졌다' 고 한다(호스트 한 대가 꺼진 것 · 등록부를 못 읽은 것을 삭제로 읽지 않는다 — hyperv/view.js hypervHoldIds)
  if (key.startsWith('hv:')) return !!(from && forest.byId.get(from)) && prep.hvHeld?.(key) === false;
  const o = from && forest.byId.get(from); if (!o || o.state !== 'ok' || !prep.vcs.get(from)?.vms.some((d) => !d.hv)) return false;   // Hyper-V VM 은 vCenter 가 준 것이 아니다 — 그것만 있는 주기를 'vCenter 가 VM 을 줬다' 로 읽지 않는다
  return !(key.startsWith('iu:') && prep.noUuid.has(from));
}

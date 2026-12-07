/**
 * invarchive/liveSanitize.js — 엣지가 올린 실시간 칸(vcenter/vmExport.compactLive 값)의 중앙 정제(순수 · 화이트리스트).
 * CLAUDE.md '엣지가 보낸 것은 정제한다': 아는 필드만 · 객체만 · 상한 · 문자열 수치는 수로. 받는 VM 은 **중앙 스냅샷에 있는 그 vCenter 의 VM** 만
 *   (moref 를 지어내 남의 칸을 만들지 못하게 — 뺀 수는 dropped 로 밝힌다).
 * 필드는 vmExport.ENRICH_PROPS(장치 XML · guest.disk 를 뺀 나머지) + soapParse.parseVmDevices(nics · disks) + parseGuestDisks(guest) 의 모양이다 —
 *   그쪽에 필드를 더하면 여기에도 더할 것(시험 invArchive ⑤ 가 엣지 쪽 compactLive 결과가 정제를 그대로 통과하는지 대조한다).
 */
export const LIVE_PROPS = Object.freeze([
  'config.hardware.numCoresPerSocket', 'config.uuid', 'config.instanceUuid', 'config.guestId', 'config.createDate', 'config.firmware',
  'runtime.bootTime', 'guest.hostName', 'config.cpuHotAddEnabled', 'config.memoryHotAddEnabled',
  'config.cpuAllocation.reservation', 'config.cpuAllocation.limit', 'config.memoryAllocation.reservation', 'config.memoryAllocation.limit',
  'summary.config.numEthernetCards', 'summary.config.numVirtualDisks', 'config.changeTrackingEnabled',
]);
export const LIVE_ITEMS_MAX = 20_000;
const NICS_MAX = 32; const DISKS_MAX = 64; const PARTS_MAX = 64;
const REF_RE = /^[A-Za-z0-9._-]{1,64}$/;

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v).slice(0, max) : '');
const num = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && v.length <= 32) { const n = Number(v); return Number.isFinite(n) ? n : null; }
  return null;
};
const bool = (v) => (typeof v === 'boolean' ? v : null);
const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : null);

/**
 * 정제된 칸 하나의 대략 크기(바이트 — 글자 수 + 칸마다 고정 비용). 중앙이 조각을 모을 때 메모리 상한을 재는 데 쓴다(반증 3회차 N5 — 대기 묶음에 바이트 상한이 없었다).
 * 정확한 직렬화 크기가 아니라 상한 판정용 추정이다(JSON.stringify 를 다시 돌리지 않는다 — 요청 경로).
 */
export function liveEntryBytes(v) {
  if (!v) return 0;
  // 글자 수만 더하면 실제 힙(객체 · 문자열 머리 · 맵 항목)의 1/2~1/3 이었다(반증 4회차 4-4 실측 2.2~3.4배) — 객체 수에 따른 머리 비용을 더하고 끝에 3을 곱한다(과대 쪽)
  let n = 64;
  for (const val of Object.values(v.props || {})) n += 24 + (typeof val === 'string' ? val.length : 8);
  for (const x of v.nics || []) n += 48 + (x.label?.length || 0) + (x.type?.length || 0) + (x.mac?.length || 0) + (x.network?.length || 0);
  for (const x of v.disks || []) n += 64 + (x.label?.length || 0) + (x.mode?.length || 0) + (x.datastore?.length || 0) + (x.fileName?.length || 0);
  for (const x of v.guest || []) n += 48 + (x.path?.length || 0) + (x.fs?.length || 0);
  return n * 3;
}

/** VM 하나의 실시간 칸 — 모르는 필드는 버린다. 형식이 틀리면 null(그 VM 은 빼고 센다). */
export function sanitizeLiveEntry(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const props = {};
  const p = x.props && typeof x.props === 'object' && !Array.isArray(x.props) ? x.props : {};
  for (const k of LIVE_PROPS) {
    if (!Object.hasOwn(p, k)) continue;
    const v = p[k];
    if (typeof v === 'boolean') props[k] = v;
    else if (typeof v === 'number') { if (Number.isFinite(v)) props[k] = v; }
    else if (typeof v === 'string') props[k] = v.slice(0, 256);
  }
  const nicsIn = x.nics === null ? null : arr(x.nics, NICS_MAX);
  const nics = nicsIn == null ? null : nicsIn.filter((n) => n && typeof n === 'object').map((n) => ({
    label: str(n.label, 128), type: str(n.type, 64), mac: str(n.mac, 32), network: str(n.network, 256), connected: bool(n.connected) === true,
  }));
  const disksIn = x.disks === null ? null : arr(x.disks, DISKS_MAX);
  const disks = disksIn == null ? null : disksIn.filter((d) => d && typeof d === 'object').map((d) => ({
    label: str(d.label, 128), capacityGB: num(d.capacityGB), thin: bool(d.thin) === true, rdm: bool(d.rdm) === true, mode: str(d.mode, 64),
    datastore: str(d.datastore, 256), fileName: str(d.fileName, 512),
  }));
  const guestIn = arr(x.guest, PARTS_MAX) || [];
  const guest = guestIn.filter((g) => g && typeof g === 'object').map((g) => {
    const o = { path: str(g.path, 256), capacityGB: num(g.capacityGB), freeGB: num(g.freeGB), usedGB: num(g.usedGB) };
    if (g.freeUnknown === true) o.freeUnknown = true;
    const fs = str(g.fs, 32); if (fs) o.fs = fs;
    return o;
  });
  return { props, nics, disks, guest };
}

/**
 * 받은 묶음 → Map(moref → 정제한 칸). 그 vCenter 의 VM(중앙 스냅샷)에 없는 moref 는 뺀다.
 * @param {Array<[string, object]>} items 엣지가 보낸 [moref, 칸] 쌍
 * @param {Set<string>} knownRefs 중앙 스냅샷의 그 vCenter VM moref
 * @returns {{ details: Map<string, object>, dropped: { notVm:number, bad:number, over:number } }}
 */
export function sanitizeLiveItems(items, knownRefs) {
  const details = new Map();
  const dropped = { notVm: 0, bad: 0, over: 0 };
  const list = Array.isArray(items) ? items : [];
  if (list.length > LIVE_ITEMS_MAX) dropped.over = list.length - LIVE_ITEMS_MAX;
  for (const e of list.slice(0, LIVE_ITEMS_MAX)) {
    if (!Array.isArray(e) || typeof e[0] !== 'string' || !REF_RE.test(e[0])) { dropped.bad += 1; continue; }
    if (!knownRefs.has(e[0])) { dropped.notVm += 1; continue; }
    const v = sanitizeLiveEntry(e[1]);
    if (!v) { dropped.bad += 1; continue; }
    details.set(e[0], v);
  }
  return { details, dropped };
}

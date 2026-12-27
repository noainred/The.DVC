/**
 * svctree/build.js — 서비스 인벤토리 '서비스 트리' 판정 · 집계(순수). 설계: docs/design/svc-inventory-vcenter-tree/README.md(2026-12-22 사용자 컨펌).
 *
 * 서비스 = vCenter 의 VM 폴더. 포탈에서 고친 것(이름 · 자리 · 빼기 · 없애기 · 만든 폴더 · 옮긴 VM · 넣은 물리 서버)은 **그 위에 겹친다** —
 * vCenter 에는 아무것도 쓰지 않는다(이 폴더의 모듈은 vCenter 접속 코드를 부르지 않는다 — server/test/svcTreeCore.test.js · svcTreeRoutes.test.js 가 고정).
 *
 * ── 폴더 키 ──
 *   ''            그 vCenter 의 뿌리(트리에서는 vCenter 줄)
 *   'f:<moref>'   vCenter 폴더(폴더 목록을 받은 vCenter — vcenter/vmFolders.js)
 *   'p:<길>'      vCenter 폴더(목록을 보내지 않는 구버전 엣지 · REST 폴백 — VM 의 폴더 경로로 만든다. 빈 폴더는 알 수 없다)
 *   'n:<id>'      포탈에서 만든 폴더
 *   저장소는 vCenter 폴더 키마다 그때의 길(seen)을 함께 둔다 — 수집 방식이 바뀌거나(f ↔ p) 폴더를 새로 만들어 ref 가 바뀌면 길로 다시 찾는다.
 * ── vCenter 에서 폴더가 바뀌면(결정 17) ── 손대지 않은 것은 따라가고, 손댄 것(이름 · 자리)은 포탈 것을 지킨다.
 *   옮겨 둔 자리의 폴더가 vCenter 에서 없어지면: 폴더는 vCenter 의 자리로 돌아가고, 옮긴 VM · 물리 서버는 남아 있는 가장 가까운 위 폴더로 간다.
 */
import { numOrNull } from '../util/numOrNull.js';
import { VM_FOLDERS_MAX, VM_FOLDER_DEPTH_MAX, VM_FOLDER_PATH_MAX, VM_FOLDER_PATH_SUM_MAX } from '../vcenter/vmFolders.js';

/** 폴더 깊이 안전선(2026-12-22 사용자 '안전선 32단계') — 뿌리 바로 아래가 1단계. vCenter 가 더 깊으면 그대로 보인다(만들기 · 옮기기만 막는다). */
export const MAX_DEPTH = 32;
const t = (v) => (typeof v === 'string' ? v.trim() : '');
export const isPortalKey = (k) => typeof k === 'string' && k.startsWith('n:');
export const isVcKey = (k) => typeof k === 'string' && (k.startsWith('f:') || k.startsWith('p:'));

/** vSphere 가 이름의 '/' · '\' · '%' 를 %2f · %5c · %25 로 바꿔 주는 것을 되돌린다(보이는 이름만 — 길 비교는 원문으로 한다). */
export function folderLabel(raw) {
  return String(raw ?? '').split('%').reduce((out, seg, i) => {
    if (i === 0) return seg;
    const h = seg.slice(0, 2).toLowerCase();
    return out + (h === '2f' ? `/${seg.slice(2)}` : h === '5c' ? `\\${seg.slice(2)}` : h === '25' ? `%${seg.slice(2)}` : `%${seg}`);
  }, '');
}
/** 길에 넣는 글자 — 제어 문자는 빈칸으로(폴더 키 'p:<길>' 이 될 수 없는 글자다. 남겨 두면 그 폴더는 고칠 수 없고, 키를 길로 바꿀 때 기록이 사라진다). */
// eslint-disable-next-line no-control-regex
const plain = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ');
const lastSeg = (p) => { const s = t(p); const i = s.lastIndexOf('/'); return i >= 0 ? s.slice(i + 1) : s; };
/** VM 레코드의 폴더 길(원문) — '<데이터센터>|/A/B'. 뿌리면 '<데이터센터>|/'. 위치를 모르면 ''. */
export function vmPathOf(vm) {
  const dc = plain(lastSeg(vm?.vcDcPath));
  if (typeof vm?.folderPath === 'string' && vm.folderPath) return `${dc}|${plain(vm.folderPath)}`;
  const f = t(vm?.folder);   // 구버전 엣지: 화면용 경로만 있다('vm' = 뿌리)
  return f && vm?.vmParentless !== true ? `${dc}|/${f === 'vm' ? '' : plain(f)}` : '';
}
// 데이터센터 이름에도 '|' 를 쓸 수 있다 — 길은 '|/' 에서 가른다('/' 는 vSphere 가 %2f 로 바꿔 주므로 이름에 없다)
const segsOf = (path) => { const i = path.indexOf('|/'); return path.slice(i + 1).split('/').filter(Boolean); };
const dcOfPath = (path) => path.slice(0, Math.max(0, path.indexOf('|/')));

/**
 * 길 → 폴더 키(없으면 undefined). 데이터센터 이름을 주지 않던 아주 옛 엣지의 길('|/A')은 데이터센터가 붙은 길과 이어 본다 — 후보가 하나일 때만(짐작해서 잇지 않는다).
 */
function finderOf(byPath) {
  let tails = null; const cut = (p) => p.indexOf('|/');
  return (path) => {
    const hit = byPath.get(path); const i = hit || !path ? -1 : cut(path); if (i < 0) return hit; if (i > 0) return byPath.get(path.slice(i));
    if (!tails) { tails = new Map(); for (const [p, k] of byPath) { const w = p.slice(Math.max(0, cut(p))); tails.set(w, tails.has(w) ? undefined : k); } }
    return tails.get(path);
  };
}

/** vCenter 폴더의 바탕(포탈에서 고친 것을 겹치기 전) — 목록이 있으면 ref 로, 없으면 VM 의 경로로. */
export function baseOf(vc, vms = []) {
  const nodes = new Map(); const byPath = new Map();
  const add = (k, raw, parent, path, dc) => {
    const n = { k, name: folderLabel(raw), vcName: folderLabel(raw), parent, vcParent: parent, path, dc };
    nodes.set(k, n); if (path && !byPath.has(path)) byPath.set(path, k);
    return n;
  };
  const guid = t(vc?.instanceUuid); const find = finderOf(byPath);
  /** 길이 목록에 없으면(상한으로 잘린 폴더) 가장 가까운 위 폴더 — 맨 위로 떨어뜨리지 않는다. */
  const nearPath = (path) => {
    if (!path) return ''; const dc = dcOfPath(path); const segs = segsOf(path.slice(0, VM_FOLDER_PATH_MAX * 2)).slice(0, VM_FOLDER_DEPTH_MAX);
    for (let i = segs.length; i > 0; i -= 1) { const hit = byPath.get(`${dc}|/${segs.slice(0, i).join('/')}`); if (hit) return hit; }
    return '';
  };
  const vf = vc?.vmFolders;
  if (vf && Array.isArray(vf.roots) && vf.roots.length && Array.isArray(vf.list)) {
    const rootDc = new Map(vf.roots.map((r) => [r.ref, String(r.dc || '')]));
    const pathOfRef = new Map(vf.roots.map((r) => [r.ref, `${plain(r.dc || '')}|`]));
    const kids = new Map(); for (const f of vf.list) { const l = kids.get(f.parent); if (l) l.push(f); else kids.set(f.parent, [f]); }
    const q = [...rootDc.keys()];   // 뿌리에서 내려간다(목록의 순서를 믿지 않는다 — 엣지가 보낸 것일 수 있다)
    for (let i = 0; i < q.length; i += 1) for (const f of kids.get(q[i]) || []) {
      if (pathOfRef.has(f.ref)) continue;
      const path = `${pathOfRef.get(q[i])}/${plain(f.name)}`; pathOfRef.set(f.ref, path); q.push(f.ref);
      add(`f:${f.ref}`, f.name, rootDc.has(f.parent) ? '' : `f:${f.parent}`, path, dcOfPath(path));
    }
    const dcs = new Set([...nodes.values()].filter((n) => n.parent === '').map((n) => n.dc));
    return { mode: 'list', guid, nodes, byPath, find, manyDc: dcs.size > 1, over: numOrNull(vf.over) || 0,
      keyOfVm: (vm) => { const r = vm?.folderRef; if (r && nodes.has(`f:${r}`)) return `f:${r}`; if (r && rootDc.has(r)) return ''; const p = vmPathOf(vm); return byPath.get(p) ?? nearPath(p); } };
  }
  let over = 0; let sum = 0; const cutAt = new Map();   // 원문 길 → 실제로 놓을 폴더(상한에 걸린 길만)
  for (const vm of vms) {
    const path = vmPathOf(vm); if (!path || byPath.has(path) || cutAt.has(path)) continue;
    let cur = `${dcOfPath(path).slice(0, 200)}|`; let parent = ''; let depth = 0;
    for (const s of segsOf(path)) {
      depth += 1; cur += `/${s}`;
      if (!byPath.has(cur) && (depth > VM_FOLDER_DEPTH_MAX || cur.length > VM_FOLDER_PATH_MAX || nodes.size >= VM_FOLDERS_MAX || sum + cur.length > VM_FOLDER_PATH_SUM_MAX)) { over += 1; cutAt.set(path, parent); break; }   // 깊이 · 길이 · 개수 · 글자 합 상한(vmFolders.js 와 같은 수)
      if (!byPath.has(cur)) { add(`p:${cur}`, s, parent, cur, dcOfPath(path)); sum += cur.length; }
      parent = byPath.get(cur);
    }
  }
  const dcs = new Set([...nodes.values()].filter((n) => n.parent === '').map((n) => n.dc));
  // 'none' = 폴더 목록도, 자리를 아는 VM 도 하나 없다(첫 수집 전 · REST 폴백). VM 이 모두 맨 위에 있는 vCenter 는 자리를 아는 것이다('path')
  return { mode: nodes.size || vms.some((vm) => vmPathOf(vm)) ? 'path' : 'none', guid, nodes, byPath, find, manyDc: dcs.size > 1, over, keyOfVm: (vm) => { const p = vmPathOf(vm); return byPath.get(p) ?? cutAt.get(p) ?? ''; } };
}

/**
 * 바탕 + 포탈에서 고친 것 → 트리. 노드: { k, name, vcName?, parent, vcParent?, up(없앤 폴더를 건너뛴 실제 위), portal, renamed, moved, hidden, removed, editKeys,
 *   parentLost(옮겨 둔 곳의 폴더가 지금 없다) · loop(vCenter 쪽 이동과 겹쳐 고리가 됐다) — 둘 다 옮긴 기록은 남아 있고 적용만 하지 않는다('바꾼 곳' 이 말한다 — changesOf), offTo(그 옮길 곳) }.
 * @param {object} rec 저장소의 이 vCenter 몫 { edits, added, seen }
 * @param {boolean} held 이 vCenter 에 걸린 장비 기록이 있는가(여기 넣은 것 · 여기서 다른 vCenter 로 보낸 것 — forest.js placesOf). 보는 계정이 볼 수 있는 것만 — 볼 수 없는 기록 때문에 합계가 비면 그 기록이 있다는 것이 드러난다
 */
export function overlayOf(base, rec = null, held = false) {
  const nodes = new Map(); const gone = []; const seenOf = (k) => (rec?.seen && typeof k === 'string' && Object.hasOwn(rec.seen, k) ? rec.seen[k] : null);
  for (const [k, n] of base.nodes) nodes.set(k, { ...n });   // 바탕은 여러 번 쓴다(스냅샷마다 한 벌) — 고치지 않는다
  for (const [k, a] of Object.entries(rec?.added || {})) nodes.set(k, { k, portal: true, name: a.name, parentRaw: a.parent, hidden: a.hidden === true, at: a.at, by: a.by });
  const pathOfKey = (k) => seenOf(k)?.path || (typeof k === 'string' && k.startsWith('p:') ? k.slice(2) : '');
  const resolveKey = (k) => {
    if (k === '' || nodes.has(k)) return k;
    if (typeof k !== 'string' || isPortalKey(k)) return null;
    const s = seenOf(k); if (base.mode === 'list' && base.guid && s?.g === base.guid) return null;   // 같은 vCenter 의 목록에 그 폴더가 없다 = 없어졌다. 이름만 같은 새 폴더에 잇지 않는다(남의 폴더에 '뺌' 이 붙는다)
    const p = pathOfKey(k); return p ? (base.find(p) ?? null) : null;
  };
  /** 없어진 폴더의 가장 가까운 위 폴더(vCenter 길 기준 — 길은 수집마다 지금 것으로 맞춰 둔다: store.js followVcenter) — 없으면 뿌리. */
  const nearest = (k) => {
    const p = pathOfKey(k); if (!p) return '';
    const dc = dcOfPath(p); const segs = segsOf(p);
    for (let i = segs.length - 1; i > 0; i -= 1) { const hit = base.find(`${dc}|/${segs.slice(0, i).join('/')}`); if (hit) return hit; }
    return '';
  };
  // 같은 폴더를 가리키는 기록이 둘(f: · p: — 수집 방식이 바뀐 적이 있다)이면 나중 것이 이긴다
  const edits = Object.entries(rec?.edits || {}).sort((a, b) => (a[1].at || 0) - (b[1].at || 0) || (a[0] < b[0] ? -1 : 1));
  for (const [k, e] of edits) {
    const tk = resolveKey(k); const n = tk ? nodes.get(tk) : null;
    if (!n || n.portal) { gone.push({ k, e }); continue; }
    (n.editKeys ||= []).push(k); n.at = e.at; n.by = e.by;
    if (e.name !== undefined) n.name = e.name;
    if (e.parent !== undefined) {
      const pk = resolveKey(e.parent);
      n.offTo = e.parent; if (pk == null) n.parentLost = true; else { n.parent = pk; n.parentEdited = true; n.parentLost = false; }
    }
    if (e.hidden !== undefined) n.hidden = e.hidden === true;
    if (e.removed !== undefined) n.removed = e.removed === true;
  }
  for (const n of nodes.values()) if (n.portal) { const pk = resolveKey(n.parentRaw); n.parent = pk ?? nearest(n.parentRaw); if (pk == null) n.parentLost = true; n.parentEdited = true; }
  // vCenter 쪽 이동과 포탈의 이동이 겹치면 고리가 생길 수 있다(가 → 나 아래 · 나 → 가 아래) — 고리 안의 포탈 이동 하나를 vCenter 자리로 되돌려 끊는다
  breakLoops(nodes);
  const up = (k) => { let c = k; for (let g = 0; g <= nodes.size; g += 1) { if (c === '') return ''; const n = nodes.get(c); if (!n) return ''; if (!n.removed) return c; c = n.parent; } return ''; };
  for (const n of nodes.values()) {
    n.up = up(n.parent);
    if (!n.portal) { n.renamed = n.name !== n.vcName; n.moved = n.parent !== n.vcParent; }
  }
  // blind = 고친 기록은 있는데 이번 수집이 폴더를 하나도 주지 않았다(첫 수집 전 · REST 폴백) — 어느 장비가 어느 폴더의 것인지 모른다. 모두 맨 위에 있는 척하지 않는다
  //   (REST 폴백은 VM 의 식별값도 주지 않는다 — 폴더를 가리키지 않는 기록이라도 그 장비에 이어지지 않아, 빼 둔 것이 합계로 되살아난다)
  const blind = base.mode === 'none' && (held || Object.keys(rec?.edits || {}).length > 0 || Object.keys(rec?.added || {}).length > 0);   // seen 은 보지 않는다 — 볼 수 없는 장비의 기록이 적은 길일 수 있다
  return { ...base, nodes, gone, blind, resolveKey, placeKey: (k) => up(resolveKey(k) ?? nearest(k)), lost: (k) => resolveKey(k) == null, seenName: (k) => seenOf(k)?.name || '' };
}
function breakLoops(nodes) {
  for (let guard = 0; guard <= nodes.size; guard += 1) {
    const done = new Set(); let bad = null;
    for (const n of nodes.values()) {
      const trail = new Set(); let c = n;
      while (c && !done.has(c.k)) {
        if (trail.has(c.k)) { const l = [...trail]; bad = l.slice(l.indexOf(c.k)).map((k) => nodes.get(k)); break; }
        trail.add(c.k); c = c.parent === '' ? null : nodes.get(c.parent);
      }
      if (bad) break;
      for (const k of trail) done.add(k);
    }
    if (!bad) return;
    const v = bad.find((x) => x.parentEdited) || bad[0];
    v.parent = v.portal ? '' : (v.parentEdited ? v.vcParent : ''); v.parentEdited = false; v.loop = true;
  }
}

// ───────── 합계 ─────────
const zero = () => ({ n: 0, vcpu: 0, vcpuU: 0, mem: 0, memU: 0, disk: 0, diskU: 0, used: 0, usedU: 0, bOk: 0, bN: 0, bU: 0, kOk: 0, kV: 0, kB: 0, kBoth: 0, kU: 0, kNone: 0, kSys: 0, kHv: 0 });
const useZero = () => ({ cpu: null, cpuU: 0, mem: null, memU: 0, gpu: null, gpuU: 0, gpuN: 0, io: null, ioU: 0, net: null, netU: 0 });
const addV = (o, k, v, sign = 1) => { if (v == null) o[`${k}U`] += sign; else o[k] += v * sign; };
const maxV = (o, k, v) => { if (v == null) o[`${k}U`] += 1; else if (o[k] == null || v > o[k]) o[k] = v; };
const sumV = (o, k, v) => { if (v == null) o[`${k}U`] += 1; else o[k] = (o[k] ?? 0) + v; };
const mergeZ = (a, b) => { for (const k of Object.keys(a)) a[k] += b[k]; };
const mergeU = (a, b) => {
  for (const k of ['cpu', 'mem', 'gpu']) { if (b[k] != null && (a[k] == null || b[k] > a[k])) a[k] = b[k]; a[`${k}U`] += b[`${k}U`]; }
  for (const k of ['io', 'net']) { if (b[k] != null) a[k] = (a[k] ?? 0) + b[k]; a[`${k}U`] += b[`${k}U`]; }
  a.gpuN += b.gpuN;
};
export const emptyStat = () => ({ a: zero(), f: zero(), b: 0, vu: useZero(), bu: useZero(), flt: 0, fltU: 0, on: 0, hosts: new Map() });
export function mergeStat(x, y) { mergeZ(x.a, y.a); mergeZ(x.f, y.f); x.b += y.b; mergeU(x.vu, y.vu); mergeU(x.bu, y.bu); x.flt += y.flt; x.fltU += y.fltU; x.on += y.on; for (const [h, live] of y.hosts) if (live || !x.hosts.has(h)) x.hosts.set(h, live); return x; }

/** 'VM 백업' 한 대 — d.bk = backup.js actualBackup. 어느 한쪽이라도 백업하면 됨(kOk) · 그것을 확인하지 못했고 한쪽을 모르면 모름(kU) · 둘 다 이어지지 않았으면 미연동(kNone). 나머지가 '안 됨' 이다(수에서 뺀다).
 *   d.sys = 템플릿 · vCLS(veeam/backupStatus.js isSystemVm) — Backup › Summary 처럼 어느 수에도 넣지 않고 뺀 수(kSys)만 센다(2026-12-23 사용자 결정). */
function addBackup(o, bk, sys, hv) {
  if (sys) { o.kSys += 1; return; }
  if (hv) { o.kHv += 1; return; }   // Hyper-V VM — 포탈은 그 백업을 대조하지 않는다(해당 없음 · 설계 기본값 ⑤). '이어지지 않음' 에 넣으면 그 vCenter 가 백업 솔루션과 이어지지 않았다는 말이 된다
  const v = bk?.v; const b = bk?.b;
  if (v === true || b === true) { o.kOk += 1; if (v === true) o.kV += 1; if (b === true) o.kB += 1; if (v === true && b === true) o.kBoth += 1; } else if (v === null || b === null) o.kU += 1; else if (v === undefined && b === undefined) o.kNone += 1;
}
/**
 * VM 한 대를 합계에 더한다. d = deviceOfVm() 의 값.
 *   a = 전부(템플릿도 — 결정 14) · f = 꺼진 VM(POWERED_OFF — vCenter 화면의 'Off VM 포함' 과 같은 판정이라 두 화면의 수가 같다) — 화면이 a − f 로 '꺼진 VM 빼고' 를 만든다.
 *   사용량은 켜진 VM 만(꺼진 VM 의 0 은 '한가함' 이 아니다). GPU 는 GPU 가 달린 VM 만 센다.
 */
export function addVm(s, d) {
  for (const o of d.off ? [s.a, s.f] : [s.a]) {
    o.n += 1; addV(o, 'vcpu', d.vcpu); addV(o, 'mem', d.memMB); addV(o, 'disk', d.diskGB); addV(o, 'used', d.usedGB);
    if (d.backup !== undefined) { o.bN += 1; if (d.backup === 'ok') o.bOk += 1; else if (d.backup === null) o.bU += 1; }
    addBackup(o, d.bk, d.sys, d.hv);
  }
  if (d.hostKey && (!d.off || !s.hosts.has(d.hostKey))) s.hosts.set(d.hostKey, !d.off);   // 값 = 꺼지지 않은 VM 이 하나라도 있는가('꺼진 VM 포함' 을 끄면 그 호스트만 센다)
  if (!d.on) return;
  s.on += 1;
  maxV(s.vu, 'cpu', d.cpu); maxV(s.vu, 'mem', d.memPct); sumV(s.vu, 'io', d.io); sumV(s.vu, 'net', d.net);
  if (d.hasGpu) { s.vu.gpuN += 1; maxV(s.vu, 'gpu', d.gpu); }
}
/** 물리 서버 한 대 — 대수 · 사용량 · 장애. 코어 · 메모리는 합계에 넣지 않는다(합계는 VM 할당 — 사용자 '모두 채운다' 의 조건). */
export function addBm(s, d) {
  s.b += 1;
  maxV(s.bu, 'cpu', d.cpu); maxV(s.bu, 'mem', d.memPct); sumV(s.bu, 'io', d.io); sumV(s.bu, 'net', d.net);
  if (d.hasGpu) { s.bu.gpuN += 1; maxV(s.bu, 'gpu', d.gpu); }
  if (d.faults == null) s.fltU += 1; else s.flt += d.faults;
}

const COLL = new Intl.Collator('ko', { numeric: true });
export const cmpName = (a, b) => COLL.compare(String(a), String(b));

/**
 * 트리(overlayOf) + 장비 배치 → 줄 목록(위에서 아래로 · 이름 순). 줄마다 stat(하위 포함 · 뺀 폴더 제외) · own(바로 아래 VM · 물리 서버 수).
 *   뺀 폴더 아래의 줄은 underHidden. 뿌리(root)에는 hiddenN(뺀 폴더 수 — 뺀 폴더 안에서 또 뺀 것은 세지 않는다) · hiddenVm · hiddenBm.
 * @param {Map<string,{vms:object[],bms:object[]}>} at 폴더 키 → 바로 아래 장비
 */
export function rollup(tree, at) {
  const kids = new Map();
  for (const n of tree.nodes.values()) { if (n.removed) continue; if (!kids.has(n.up)) kids.set(n.up, []); kids.get(n.up).push(n); }
  for (const l of kids.values()) l.sort((a, b) => cmpName(a.name, b.name) || cmpName(a.dc || '', b.dc || '') || (a.k < b.k ? -1 : 1));
  const rows = []; const root = { k: '', depth: 0, stat: emptyStat(), hiddenN: 0, hiddenVm: 0, hiddenBm: 0 };
  const own = (k, s) => { const o = at.get(k); if (o) { for (const d of o.vms) addVm(s, d); for (const d of o.bms) addBm(s, d); } return o; };
  const o0 = own('', root.stat); root.ownVm = o0?.vms.length || 0; root.ownBm = o0?.bms.length || 0;
  // 재귀 대신 스택(깊이는 vCenter 가 정한다) — 내려가며 줄을 놓고, 다 돌면 위로 더한다
  const stack = [{ row: root, list: kids.get('') || [], i: 0, hid: false, total: { v: 0, b: 0 } }];
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.i < top.list.length) {
      const n = top.list[top.i]; top.i += 1;
      const stat = emptyStat(); const o = own(n.k, stat);
      const row = { k: n.k, p: n.up, depth: stack.length, node: n, stat, ownVm: o?.vms.length || 0, ownBm: o?.bms.length || 0, kids: (kids.get(n.k) || []).length, underHidden: top.hid };
      rows.push(row);
      stack.push({ row, list: kids.get(n.k) || [], i: 0, hid: top.hid || !!n.hidden, total: { v: row.ownVm, b: row.ownBm } });
      continue;
    }
    stack.pop();
    top.row.allVm = top.total.v + (top.row === root ? root.ownVm : 0); top.row.allBm = top.total.b + (top.row === root ? root.ownBm : 0);
    const par = stack[stack.length - 1]; if (!par) break;
    par.total.v += top.total.v; par.total.b += top.total.b;
    const n = top.row.node;
    if (n.hidden) { if (!top.row.underHidden) { root.hiddenN += 1; root.hiddenVm += top.total.v; root.hiddenBm += top.total.b; } } else mergeStat(par.row.stat, top.row.stat);
  }
  return { root, rows };
}

/** 폴더 k 자신 + 그 아래(뺀 폴더 제외 · includeHidden 이면 포함) 키 집합. */
export function subtreeKeys(rows, k, { includeHidden = false } = {}) {
  const out = new Set([k]);
  for (const r of rows) if (out.has(r.p) && (includeHidden || !r.node.hidden)) out.add(r.k);   // 줄은 위에서 아래로 놓여 있다
  return out;
}
/** 폴더의 길(보이는 이름) — 뿌리 제외. */
export function namePath(tree, k) {
  const out = []; let c = k;
  for (let g = 0; g <= tree.nodes.size && c; g += 1) { const n = tree.nodes.get(c); if (!n) break; out.unshift(n.name); c = n.up; }
  return out;
}
/** 폴더가 뿌리에서 몇 단계인가(뿌리 = 0 · 없앤 폴더는 세지 않는다). */
export const depthOf = (tree, k) => namePath(tree, k).length;
/** 폴더 자신이나 위 폴더가 뺀 폴더인가. */
export function hiddenAt(tree, k) { let c = k; for (let g = 0; g <= tree.nodes.size && c; g += 1) { const n = tree.nodes.get(c); if (!n) return false; if (n.hidden) return true; c = n.up; } return false; }

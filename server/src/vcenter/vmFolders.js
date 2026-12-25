/**
 * vcenter/vmFolders.js — vCenter 의 **VM 폴더 목록**(빈 폴더 포함) — 서비스 인벤토리 'vCenter 폴더 그대로'(docs/design/svc-inventory-vcenter-tree).
 *
 * 왜 따로 모으나: VM 레코드에는 폴더 **경로 글자**만 있다 — ① VM 이 없는 폴더는 알 수 없고 ② vCenter 에서 이름을 바꾸면 '옛 폴더가 없어지고 새 폴더가
 *   생긴 것' 으로 보인다. 폴더 개체의 ref(moref)는 이름을 바꾸거나 옮겨도 그대로라 포탈에서 고친 것(이름 · 위치 · 빼기)이 따라간다.
 * 비용: 폴더 개체의 이름 · 부모는 인벤토리 조회가 **이미 읽고 있다**(INV_SPECS Folder) — 데이터센터의 `vmFolder` 속성 하나만 더한다(왕복 0).
 *
 * 모양(vcenter.vmFolders — 없으면 '이 수집 경로는 폴더 목록을 주지 않는다': 구버전 엣지 · REST 폴백):
 *   { roots: [{ ref, dc }], list: [{ ref, parent, name }], over? }
 *   · roots = 데이터센터마다 하나인 'vm' 뿌리 폴더(목록에는 넣지 않는다) · dc = 데이터센터 이름
 *   · parent = 바로 위 폴더 ref(뿌리 ref 이거나 목록 안의 ref) · 부모가 목록에 없는 폴더는 싣지 않는다(끊긴 가지를 지어내지 않는다)
 *   · over = 상한(개수 · 깊이 · 길 길이 · 길 글자의 합)을 넘어 싣지 못한 폴더 수(조용한 상한 금지)
 * 깊이 · 길이 상한이 없으면 트리의 누적 길이 깊이의 제곱으로 는다 — 한 줄로 이어진 폴더 5,000개(1MB)로 중앙 메모리가 2GB 가 됐다(2026-12-22 재현).
 */
export const VM_FOLDERS_MAX = 5_000;
export const VM_FOLDER_ROOTS_MAX = 64;
export const VM_FOLDER_NAME_MAX = 160;   // vSphere 폴더 이름 상한 80자 — '%2f' 로 적힌 글자를 감안해 두 배
/** 뿌리에서의 단계 상한 — 포탈에서 만들 수 있는 32단계(svctree/build.js MAX_DEPTH)의 두 배. 더 깊은 폴더는 싣지 않고 over 로 센다. */
export const VM_FOLDER_DEPTH_MAX = 64;
/** 누적 길('/이름/이름…') 글자 상한 — 서비스 트리 저장소가 기억하는 길(svctree/store.js LIMITS.path 4,096 — 데이터센터 이름이 앞에 붙는다)보다 짧게 둔다. */
export const VM_FOLDER_PATH_MAX = 4_000;
/** 한 vCenter 의 누적 길 글자 합 상한 — 개수 · 깊이 상한을 다 채운 목록은 길만 2천만 자라 응답 하나가 수십 MB 가 된다(2026-12-22 재현 — 경로로 만든 트리는 길이 곧 폴더 키다). 폴더 5,000개 × 400자. */
export const VM_FOLDER_PATH_SUM_MAX = 2_000_000;
export const FOLDER_REF_RE = /^[\w.-]{1,64}$/;
const isRef = (v) => typeof v === 'string' && FOLDER_REF_RE.test(v);

/** 뿌리에서 폭 우선으로 내려가며 이어진 폴더만 담는다(고리 · 끊긴 가지는 들어오지 않는다). */
function walk(roots, kids) {
  const list = []; let over = 0; let sum = 0;
  const seen = new Set(roots.map((r) => r.ref));
  const queue = roots.map((r) => ({ ref: r.ref, depth: 0, len: 0, cut: false }));
  for (let i = 0; i < queue.length; i += 1) {
    const up = queue[i];
    for (const k of kids.get(up.ref) || []) {
      if (seen.has(k.ref)) continue;
      const depth = up.depth + 1; const len = up.len + 1 + k.name.length;
      const cut = up.cut || list.length >= VM_FOLDERS_MAX || depth > VM_FOLDER_DEPTH_MAX || len > VM_FOLDER_PATH_MAX || sum + len > VM_FOLDER_PATH_SUM_MAX;   // 잘린 폴더의 아래도 싣지 않는다(끊긴 가지를 만들지 않는다)
      seen.add(k.ref); queue.push({ ref: k.ref, depth, len, cut });
      if (cut) over += 1; else { list.push(k); sum += len; }
    }
  }
  return { list, over };
}
function kidsOf(folders) {
  const kids = new Map();
  for (const f of folders) { if (!kids.has(f.parent)) kids.set(f.parent, []); kids.get(f.parent).push(f); }
  return kids;
}

/**
 * PropertyCollector 개체 목록 → vmFolders. 데이터센터를 하나도 못 읽었거나 'vm' 뿌리를 찾지 못하면 null(모름 — 빈 목록이 아니다).
 * @param {{type:string, ref:string, props:object}[]} objs
 */
export function buildVmFolders(objs) {
  const folders = new Map(); const dcs = new Map();
  for (const o of Array.isArray(objs) ? objs : []) {
    if (o?.type === 'Folder' && isRef(o.ref)) folders.set(o.ref, o.props || {});
    else if (o?.type === 'Datacenter' && isRef(o.ref)) dcs.set(o.ref, o.props || {});
  }
  if (!dcs.size) return null;
  const roots = [];
  for (const [dcRef, d] of dcs) {
    let ref = isRef(d.vmFolder) ? d.vmFolder : null;
    // vmFolder 를 못 읽었으면(권한) 데이터센터 바로 아래의 'vm' 폴더(vSphere 가 만드는 고정 이름)로 찾는다
    if (!ref) for (const [r, f] of folders) if (f.parent === dcRef && f.name === 'vm') { ref = r; break; }
    if (ref && !roots.some((x) => x.ref === ref) && roots.length < VM_FOLDER_ROOTS_MAX) roots.push({ ref, dc: typeof d.name === 'string' ? d.name.slice(0, VM_FOLDER_NAME_MAX) : '' });
  }
  if (!roots.length) return null;
  const rows = [];
  for (const [ref, f] of folders) if (isRef(f.parent) && typeof f.name === 'string' && f.name) rows.push({ ref, parent: f.parent, name: f.name.slice(0, VM_FOLDER_NAME_MAX) });
  const { list, over } = walk(roots, kidsOf(rows));
  return { roots, list, ...(over ? { over } : {}) };
}

/**
 * 엣지가 보낸 목록 정제(중앙) — 아는 키만 · 글자만 · ref 모양 · 상한 · 뿌리에서 이어진 것만. 모양이 아니면 null(모름).
 * @returns {{ value: object|null, dropped: number }}
 */
export function sanitizeVmFolders(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || !Array.isArray(v.roots) || !Array.isArray(v.list)) return { value: null, dropped: v == null ? 0 : 1 };
  let dropped = Math.max(0, v.roots.length - VM_FOLDER_ROOTS_MAX);
  const roots = [];
  for (const r of v.roots.slice(0, VM_FOLDER_ROOTS_MAX)) {
    if (!r || typeof r !== 'object' || !isRef(r.ref) || roots.some((x) => x.ref === r.ref)) { dropped += 1; continue; }
    roots.push({ ref: r.ref, dc: typeof r.dc === 'string' ? r.dc.slice(0, VM_FOLDER_NAME_MAX) : '' });
  }
  if (!roots.length) return { value: null, dropped: dropped + 1 };
  const rows = []; const seen = new Set();
  for (const f of v.list.slice(0, VM_FOLDERS_MAX)) {
    if (!f || typeof f !== 'object' || !isRef(f.ref) || !isRef(f.parent) || typeof f.name !== 'string' || !f.name || seen.has(f.ref)) { dropped += 1; continue; }
    seen.add(f.ref);
    rows.push({ ref: f.ref, parent: f.parent, name: f.name.slice(0, VM_FOLDER_NAME_MAX) });
  }
  const { list, over: deep } = walk(roots, kidsOf(rows));
  dropped += rows.length - list.length - deep;
  const cut = Math.max(0, v.list.length - VM_FOLDERS_MAX);
  const over = cut + deep + (Number.isInteger(v.over) && v.over > 0 ? Math.min(v.over, 1_000_000) : 0);
  return { value: { roots, list, ...(over ? { over } : {}) }, dropped };
}

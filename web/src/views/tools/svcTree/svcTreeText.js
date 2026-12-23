/**
 * svcTreeText.js — 서비스 인벤토리(vCenter 폴더 그대로)의 순수 계산 · 글. 시안 docs/design/svc-inventory-vcenter-tree(2026-12-22 컨펌).
 *   서버가 보내는 합계 한 벌의 꼴은 server/src/svctree/view.js 머리에 있다(여기서 다시 정의하지 않는다).
 *   규칙: 못 읽은 값은 0 이 아니라 null(화면 '—') · 합에 못 읽은 것이 섞이면 그 수를 따로 말한다 · 색 기준은 포탈의 사용률 규칙(75 / 90).
 */
import { numOrNull } from '../../../numOrNull.js';
import { isUnderBase, hashSegments } from '../../../hooks/hashTab.js';

export const API = '/tools/svc-inventory/tree';
export const TREE_BASE = Object.freeze(['tools', 'svc-inventory']);
export const MAIN_HASH = `#/${TREE_BASE.join('/')}`;
export const SETTINGS_HASH = `${MAIN_HASH}/settings`;
/** 주소 → 'settings' | 'main'. 옛 판의 하위 주소(…/svc/<id> · …/settings/<절>)도 여기로 떨어진다 — 깨진 화면을 만들지 않는다. */
export const routeOf = (hash) => (isUnderBase(hash, TREE_BASE) && hashSegments(hash)[TREE_BASE.length] === 'settings' ? 'settings' : 'main');

/** vCenter 색 — 시안의 세 색(색각 이상 구분 검사를 통과한 조합). */
export const VC_COLORS = Object.freeze(['#3b82f6', '#0d9488', '#9887ef']);
/**
 * vCenter 줄마다의 색. 셋까지는 순서대로(시안). 넷부터는 색을 되풀이하되 VM 이 많은 셋(위 막대의 이름표에 나오는 곳)이 서로 다른 색을 갖고,
 *   막대에서 맞닿은 두 곳은 같은 색이 되지 않게 고른다. 이름은 늘 옆에 있다 — 색만으로 가르지 않는다.
 */
export function vcColors(vcs) {
  const n = (vcs || []).length; if (n <= 3) return VC_COLORS.slice(0, n);
  const top = vcs.map((v, i) => [numOrNull(v.s?.v?.[0]) ?? 0, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, 3).map((x) => x[1]).sort((a, b) => a - b);
  const out = new Array(n).fill(null); top.forEach((i, r) => { out[i] = VC_COLORS[r]; });
  for (let i = 0; i < n; i += 1) if (!out[i]) out[i] = VC_COLORS.map((_, d) => VC_COLORS[(i + d) % 3]).find((c) => c !== out[i - 1] && c !== out[i + 1]);
  return out;
}
/** 막대 바탕(같은 색을 옅게). */
export function tint(hex, a) {
  const n = parseInt(String(hex).slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export const VIEWS = Object.freeze([['all', '모두'], ['vm', 'VM 만'], ['bm', '물리 서버만']]);
export const viewOr = (v) => (VIEWS.some(([k]) => k === v) ? v : 'all');
/** 추가 자료 — 서버 view.js EXTRAS 와 같은 키 · 순서. kind: max = 가장 높은 장비 · sum = 합 · count. */
export const EXTRA_DEFS = Object.freeze([
  { k: 'cpu', label: 'CPU', group: 'use', kind: 'max', w: 60 },
  { k: 'mem', label: '메모리', group: 'use', kind: 'max', w: 60 },
  { k: 'io', label: '디스크', group: 'use', kind: 'sum', w: 86, note: '읽기 · 쓰기 합' },
  { k: 'net', label: '네트워크', group: 'use', kind: 'sum', w: 86, note: '보냄 · 받음 합' },
  { k: 'gpu', label: 'GPU', group: 'use', kind: 'max', w: 56 },
  { k: 'backup', label: '백업', group: 'state', kind: 'backup', w: 84 },
  { k: 'faults', label: '장애', group: 'state', kind: 'count', w: 56 },
]);
const EXTRA_KEYS = EXTRA_DEFS.map((d) => d.k);
/** 저장해 둔 값(쉼표 글) → 아는 키만, 정해진 순서로. */
export const parseExtras = (raw) => { const w = new Set(String(raw ?? '').slice(0, 200).split(',')); return EXTRA_KEYS.filter((k) => w.has(k)); };
/** 지금 보기에서 보이는 추가 자료 — '물리 서버만' 에는 백업 칸이 없다(백업은 VM 단위). */
export const shownExtras = (keys, view) => EXTRA_DEFS.filter((d) => keys.includes(d.k) && !(d.k === 'backup' && view === 'bm'));

// ───────── 수 표기 ─────────
const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
export const int = (n) => (n == null ? '—' : nf.format(Math.round(n)));
const short = (n) => nf.format(n >= 100 ? Math.round(n) : Math.round(n * 10) / 10);
const nf1 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** 시안의 표기 — TB · GB/s · Gbps · 100 미만의 MB/s 는 늘 소수 한 자리('40.0'). 0 은 아닌데 0.0 으로 보일 값은 '<0.1'. */
const dec1 = (n) => (n > 0 && n < 0.05 ? '<0.1' : nf1.format(n));
/** GB → [수, 단위] · 1024GB 부터 TB. 못 읽음은 null. */
export function gbParts(gb) { const n = numOrNull(gb); if (n == null) return null; return n >= 1024 ? [dec1(n / 1024), 'TB'] : [short(n), 'GB']; }
/** 메모리는 시안대로 늘 GB(예: 13,782 GB). */
export function memParts(mb) { const n = numOrNull(mb); return n == null ? null : [short(n / 1024), 'GB']; }
/** 디스크 속도(바이트/초) → MB/s · GB/s(1024 기준 — CSV 와 같은 나눗수). */
export function ioParts(bps) { const n = numOrNull(bps); if (n == null) return null; const mb = n / 1048576; return mb >= 1024 ? [dec1(mb / 1024), 'GB/s'] : [mb >= 99.95 ? int(mb) : dec1(mb), 'MB/s']; }
/** 네트워크 속도(바이트/초) → Mbps(정수) · Gbps(소수 한 자리). */
export function netParts(bps) { const n = numOrNull(bps); if (n == null) return null; const mb = (n * 8) / 1e6; return mb >= 1000 ? [dec1(mb / 1000), 'Gbps'] : [mb > 0 && mb < 0.5 ? '<1' : int(mb), 'Mbps']; }
export const partsText = (p) => (p ? `${p[0]} ${p[1]}` : '—');
export const pctText = (n) => (n == null ? '—' : `${Math.round(n)}%`);
/** 사용률 색 — 포탈의 지금 규칙(75% 주의 · 90% 위험)과 같고 정상은 강조색. hot = 숫자를 굵게. */
export const usageTone = (p) => (p >= 90 ? '#ef4444' : p >= 75 ? '#f59e0b' : '#3b82f6');
export const isHot = (p) => p != null && p >= 75;
/** 시각 — '12:41:20'. */
export function clock(iso) { const d = new Date(iso || ''); return Number.isFinite(d.getTime()) ? [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, '0')).join(':') : ''; }

// ───────── 합계 한 벌 ─────────
const part = (a, b) => { const x = numOrNull(a); const y = numOrNull(b); return x == null ? null : x - (y ?? 0); };
const max2 = (a, b) => (a == null ? b : b == null ? a : Math.max(a, b));
const sum2 = (a, b) => (a == null ? b : b == null ? a : a + b);
/**
 * 서버의 합계 한 벌 → 지금 보기 · '꺼진 VM 포함' 에 맞춘 값. u* = 그 값을 읽지 못한 장비 수(합에서 빠진 것 — 0 으로 세지 않는다).
 *   꺼진 VM 의 몫(o)을 화면이 뺀다 — 체크를 바꿀 때 서버를 다시 부르지 않는다. 켜진 VM 수(on)는 어느 쪽이든 같다.
 */
export function statOf(s, { view = 'all', off = true } = {}) {
  const v = s?.v || []; const o = !off && Array.isArray(s?.o) ? s.o : [];
  const g = (i) => part(v[i], o[i]) ?? 0; const vmOn = view !== 'bm'; const bmOn = view !== 'vm';
  const val = (i) => { const u = g(i + 1); const n = g(i); return u > 0 && u >= g(0) ? null : n; };   // 전부 모르면 '—'
  const out = { vm: g(0), bm: numOrNull(s?.b) ?? 0, vcpu: val(1), vcpuU: g(2), mem: val(3), memU: g(4), disk: val(5), diskU: g(6), used: val(7), usedU: g(8), hosts: g(9), on: numOrNull(s?.on) ?? 0, x: {} };
  const x = s?.x; if (!x) return out;
  for (const [k, f] of [['cpu', max2], ['mem', max2], ['io', sum2], ['net', sum2], ['gpu', max2]]) {
    const a = x[k]; if (!Array.isArray(a)) continue;
    out.x[k] = { v: f(vmOn ? numOrNull(a[0]) : null, bmOn ? numOrNull(a[2]) : null), uVm: vmOn ? a[1] || 0 : 0, uBm: bmOn ? a[3] || 0 : 0, ...(k === 'gpu' ? { n: (vmOn ? a[4] || 0 : 0) + (bmOn ? a[5] || 0 : 0) } : {}) };
  }
  if (Array.isArray(x.backup)) { const b = x.backup; out.x.backup = { ok: b[0] - (off ? 0 : b[3] || 0), n: b[1] - (off ? 0 : b[4] || 0), u: b[2] - (off ? 0 : b[5] || 0) }; }
  if (Array.isArray(x.faults)) {
    const [bn, bu, hn, hu, hl, hlu] = x.faults;
    const h = vmOn ? (off ? hn : hl) : 0; const hU = vmOn ? (off ? hu : hlu) : 0;
    out.x.faults = { bm: bmOn ? bn : 0, host: h, v: (bmOn ? bn : 0) + h, u: (bmOn ? bu : 0) + hU };
  }
  return out;
}
/** 보기의 '수' — 물리 서버만이면 물리 서버, 아니면 VM. */
export const countOf = (st, view) => (view === 'bm' ? st.bm : st.vm);
/** 비중 — 위 폴더의 수가 0 이면 null('—' · 막대 없음). */
export function shareOf(n, parent) { return parent > 0 ? { p: (n / parent) * 100, text: n > 0 && (n / parent) * 100 < 0.5 ? '<1%' : `${Math.round((n / parent) * 100)}%` } : null; }
/** 합계에서 빠진 것의 설명(title) — 없으면 undefined. */
export const partTitle = (u, what = 'VM') => (u > 0 ? `값을 읽지 못한 ${what} ${int(u)}대는 이 합에 들어 있지 않습니다` : undefined);

// ───────── 트리 칸 ─────────
/** 칸 정의 — [키, 제목, 폭]. extras = shownExtras 결과. 좁은 화면은 비중(막대만) · VM · 물리 셋. */
export function columnsOf({ view, extras = [], narrow = false, backupUnknown = false, wideCount = false }) {
  const nw = wideCount ? 42 : 34;   // 천 단위(1,204)가 들어가면 칸을 넓힌다 — 수가 잘려 보이지 않게
  if (narrow) return [{ k: 'share', label: '비중', w: 44 }, ...(view === 'bm' ? [] : [{ k: 'vm', label: 'VM', w: nw }]), ...(view === 'vm' ? [] : [{ k: 'bm', label: '물리', w: view === 'bm' ? nw : 30 }])];
  const x = extras.map((d) => ({ k: `x.${d.k}`, label: d.label, w: d.k === 'backup' && backupUnknown ? 118 : d.w, x: d }));
  if (view === 'bm') return [{ k: 'share', label: x.length ? '비중(물리 서버)' : '상위에서 차지하는 비중(물리 서버)', w: x.length ? 116 : 200 }, { k: 'bm', label: '물리 서버', w: x.length ? 68 : 84 }, ...x];
  const w = x.length ? { share: 116, vm: 48, bm: 68, vcpu: 60, mem: 88, disk: 76 } : { share: 220, vm: 76, bm: 92, vcpu: 100, mem: 116, disk: 100 };
  return [{ k: 'share', label: x.length ? '비중(VM)' : '상위에서 차지하는 비중(VM)', w: w.share }, { k: 'vm', label: 'VM', w: w.vm }, ...(view === 'vm' ? [] : [{ k: 'bm', label: '물리 서버', w: w.bm }]),
    { k: 'vcpu', label: 'vCPU', w: w.vcpu }, { k: 'mem', label: '메모리', w: w.mem }, { k: 'disk', label: '디스크', w: w.disk }, ...x];
}
export const GAP = 8;
export const widthOf = (cols) => cols.reduce((a, c) => a + c.w, 0) + GAP * Math.max(0, cols.length - 1);
/** 칸 묶음 줄(추가 자료를 켰을 때만) — [{ label, w, x }]. */
export function groupsOf(cols) {
  const of = (f) => cols.filter(f); const out = [];
  for (const [label, list, x] of [['들어간 자원', of((c) => !c.x), false], ['사용량 — 가장 최근 수집값', of((c) => c.x?.group === 'use'), true], ['상태', of((c) => c.x?.group === 'state'), true]]) if (list.length) out.push({ label, w: widthOf(list), x });
  return out;
}
/** 정렬에 쓰는 값. */
export function sortValueOf(st, key) {
  if (key.startsWith('x.')) { const x = st.x[key.slice(2)]; if (!x) return null; if (key === 'x.backup') return x.n > 0 ? x.ok / x.n : null; return x.v; }
  return st[key] ?? null;
}
const coll = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
/** 값 비교 — null 은 방향과 상관없이 뒤로. */
export function cmpBy(a, b, dir) {
  if (a == null || b == null) return a == null && b == null ? 0 : a == null ? 1 : -1;
  const c = typeof a === 'number' && typeof b === 'number' ? a - b : coll.compare(String(a), String(b));
  return dir === 'desc' ? -c : c;
}
export const idOf = (vc, k) => `${vc}\u0000${k}`;
/** 법인 줄의 id — vCenter id 는 비어 있을 수 없어 폴더 줄과 겹치지 않는다. */
export const corpIdOf = (id) => idOf('', id);

/**
 * 서버 트리 → 화면이 쓰는 색인. vCenter 줄은 k = '' · root(서버의 vCenter 값).
 *   nodes: id → { id, vc, k, p(위 줄 id | ''), d, n, s, off, root?, dc?, lv?(vCenter 안에서 몇 단계 폴더인가) } · kids: id → [id] · roots: [id]
 *   off = 그 vCenter 의 수집 상태가 정상이 아니면 그 상태('unread' · 'pending' · 'disabled' · 'nofold') — 그 아래 줄의 수도 지금 값이 아니다(화면 '—').
 *   groups(svcTreeCorp.js corpLayout().tree)가 있으면 법인 › vCenter › 폴더 — 법인 줄은 corp 만 있고 root 가 없다. vCenter 가 하나뿐인 법인은 vCenter 줄 하나로 합친다(n = 법인 이름 · vcn = vCenter 이름 · s = 법인 소계 — 고르기 목록 · 위 요약과 같은 값).
 */
export function indexTree(data, groups = null) {
  const nodes = new Map(); const kids = new Map(); const roots = [];
  const add = (v, color, g) => {
    const up = g && !g.merged ? corpIdOf(g.id) : ''; const d = up ? 1 : 0; const rid = idOf(v.vc, ''); (up ? kids.get(up) : roots).push(rid); kids.set(rid, []); const off = v.state && v.state !== 'ok' ? v.state : '';
    nodes.set(rid, { id: rid, vc: v.vc, k: '', p: up, d, n: g?.merged ? g.label : v.name, s: g?.merged ? g.s : v.s, root: v, color, off, ...(up ? { hollow: true } : g ? { corp: g, vcn: v.name } : {}) });
    for (const r of v.rows || []) {
      const id = idOf(v.vc, r.k); const p = idOf(v.vc, r.p || '');
      nodes.set(id, { id, vc: v.vc, k: r.k, p, d: r.d + d, lv: r.d, n: r.n, s: r.s, dc: r.dc, color, off });
      if (!kids.has(id)) kids.set(id, []);
      if (!kids.has(p)) kids.set(p, []);
      kids.get(p).push(id);
    }
  };
  if (!groups) { const colors = vcColors(data?.vcs); (data?.vcs || []).forEach((v, i) => add(v, colors[i], null)); return { nodes, kids, roots, grouped: false }; }
  for (const g of groups) {
    if (!g.merged) { const id = corpIdOf(g.id); roots.push(id); kids.set(id, []); nodes.set(id, { id, vc: '', k: '', p: '', d: 0, n: g.label, s: g.s, color: g.color, off: g.off, corp: g }); }
    for (const v of g.list) add(v, g.color, g);
  }
  return { nodes, kids, roots, grouped: true };
}
/** 위 줄들(자기 제외) — 가까운 것부터. */
export function ancestorsOf(tree, id) { const out = []; let n = tree.nodes.get(id); while (n && n.p) { out.push(n.p); n = tree.nodes.get(n.p); } return out; }
/** 경로 글 — 'vcenter › A › B'. 합친 줄은 법인과 vCenter 를 모두 적는다. */
export const pathOf = (tree, id) => [id, ...ancestorsOf(tree, id)].reverse().flatMap((x) => { const n = tree.nodes.get(x); return n?.vcn ? [n.n, n.vcn] : [n?.n || '']; });
/** 하위 폴더 수(그 아래 전부) — 법인 아래의 vCenter 줄은 폴더가 아니라 세지 않는다. */
export function descendants(tree, id) { let n = 0; const st = [...(tree.kids.get(id) || [])]; while (st.length) { const x = st.pop(); if (!tree.nodes.get(x)?.root) n += 1; st.push(...(tree.kids.get(x) || [])); } return n; }

/** 찾을 때 맞춰 보는 이름 — 법인 이름은 찾지 않는다(법인은 고르기 목록에서 고른다). 합친 줄은 옅게 적힌 vCenter 이름으로 찾는다. */
const findName = (n) => (n.vcn || (n.corp ? '' : n.n));
/** 찾기 — 이름이 맞는 폴더 + 장비 이름이 맞는 폴더(서버) → { hit: Set, keep: Set(그 위 폴더까지), dev: Map(id → 장비 수) }. */
export function searchTree(tree, q, hits = []) {
  const w = String(q || '').trim().toLowerCase(); if (!w) return null;
  const hit = new Set(); const dev = new Map();
  for (const n of tree.nodes.values()) if (findName(n).toLowerCase().includes(w)) hit.add(n.id);
  for (const [vc, k, c] of hits || []) { const id = idOf(vc, k); if (tree.nodes.has(id)) { hit.add(id); dev.set(id, c); } }
  const keep = new Set(hit); for (const id of hit) for (const a of ancestorsOf(tree, id)) keep.add(a);
  return { hit, keep, dev };
}
/**
 * 지금 그릴 줄 — 펼친 것만, 정렬은 같은 단계 안에서. '물리 서버만' 은 물리 서버가 든 폴더와 그 위만.
 *   found(찾기)가 있으면 그 줄만 펼쳐 보이고, 이때 접은 것은 closed 로 따로 기억한다.
 */
export function visibleRows(tree, { opened, view = 'all', off = true, sort = null, found = null, closed = null } = {}) {
  const stat = new Map(); const st = (id) => { let v = stat.get(id); if (!v) { v = statOf(tree.nodes.get(id).s, { view, off }); stat.set(id, v); } return v; };
  // 찾는 중에는 맞는 폴더와 그 위만 — 맞는 폴더가 이 보기에 없으면 그 위(vCenter 줄도)도 남기지 않는다
  const inView = (id) => { const n = tree.nodes.get(id); return view !== 'bm' || !!n.root || !!n.corp || st(id).bm > 0; }; const memo = new Map();
  const ok = (id) => { if (!found) return inView(id); let v = memo.get(id); if (v === undefined) { v = found.keep.has(id) && inView(id) && (found.hit.has(id) || (tree.kids.get(id) || []).some(ok)); memo.set(id, v); } return v; };
  const order = (ids) => {
    const list = ids.filter(ok); if (!sort) return list;
    const deco = list.map((id) => [id, sort.k === 'name' ? tree.nodes.get(id).n : tree.nodes.get(id).off ? null : sortValueOf(st(id), sort.k)]);
    const last = (id) => !!tree.nodes.get(id).corp?.none;   // '법인 미지정' 은 어떻게 정렬해도 맨 아래
    return deco.sort((a, b) => last(a[0]) - last(b[0]) || cmpBy(a[1], b[1], sort.dir)).map((x) => x[0]);
  };
  const out = [];
  const walk = (ids) => {
    for (const id of ids) {
      const ch = order(tree.kids.get(id) || []); const open = ch.length > 0 && (found ? !closed?.has(id) : opened.has(id));
      out.push({ n: tree.nodes.get(id), st: st(id), kids: ch.length, open }); if (open) walk(ch);
    }
  };
  // 찾기 중이 아니면 법인 · vCenter 줄은 늘 보인다(물리 서버가 없는 곳도 — '물리 서버만' 에서 0 으로)
  walk(order(tree.roots)); return out;
}

// ───────── 장비 표 ─────────
export const VM_STATE = Object.freeze({ on: ['On', '#22c55e'], off: ['Off', '#6f7f9c'], sus: ['일시 중지', '#f59e0b'], unk: ['모름', ''] });
export const BM_STATE = Object.freeze({ ok: ['정상', '#22c55e'], on: ['켜짐', '#22c55e'], off: ['꺼짐', '#6f7f9c'], fault: ['장애', '#ef4444'], unk: ['모름', ''] });
export function stateOf(row) { const t = (row.t === 'bm' ? BM_STATE : VM_STATE)[row.st] || ['모름', '']; return { text: row.st === 'fault' && row.flt ? `장애 ${row.flt}` : t[0], color: t[1] }; }
/** 백업 칸 — 공용 이름표(svcInventoryText BACKUP_MEMBER)의 글에 시안의 알약 색을 입힌다. */
export const BACKUP_TONE = Object.freeze({ green: ['rgba(34,197,94,.16)', '#6ee7a0'], amber: ['rgba(245,158,11,.18)', '#fcd34d'], red: ['rgba(239,68,68,.18)', '#fca5a5'], gray: ['rgba(148,163,184,.16)', '#cbd5e1'] });
/** '백업 칸에 나오는 글자' — [판정 키, 설명]. 'unk' = 결과를 읽지 못함. */
export const BACKUP_LEGEND = Object.freeze([['ok', '24시간 안에 성공'], ['fail', '마지막 실행 실패 · 24시간 넘게 성공 없음'], ['never', '아직 한 번도 성공 없음'], ['off', ''], ['cancel', ''], ['none', '백업 잡이 없는 VM'], ['unk', '결과를 읽지 못함']]);
/** 장비 한 줄의 정렬 값. */
export function deviceSortValue(r, k) {
  if (k.startsWith('x.')) {
    const x = r.x?.[k.slice(2)];
    if (k === 'x.backup') return x == null ? null : ['ok', 'cancel', 'off', 'none', 'never', 'fail'].indexOf(x);
    if (k === 'x.faults') return x == null ? null : typeof x === 'object' ? numOrNull(x.host) : numOrNull(x);
    return numOrNull(x);
  }
  if (k === 't') return r.t === 'bm' ? '물리 서버' : 'VM';
  if (k === 'st') return stateOf(r).text;
  if (k === 'n' || k === 'vn' || k === 'f' || k === 'os' || k === 'host') return r[k] ? r[k] : null;
  return numOrNull(r[k]);
}
export function sortDeviceRows(rows, sort) {
  if (!sort) return rows;
  return rows.map((r, i) => [r, deviceSortValue(r, sort.k), i]).sort((a, b) => cmpBy(a[1], b[1], sort.dir) || a[2] - b[2]).map((x) => x[0]);
}
/** 표의 줄 키 — 복제된 VM 은 식별값이 같을 수 있다. 키가 겹치면 정렬할 때마다 줄이 늘어나 보인다(React 가 옛 줄을 못 지운다). */
export function rowKeys(rows) {
  const seen = new Map(); const out = new Map();
  for (const r of rows) { const k = `${r.key}|${r.id || ''}`; const n = seen.get(k) || 0; seen.set(k, n + 1); out.set(r, n ? `${k}|${n}` : k); }
  return out;
}
/** 표 안의 작은 막대 — 이 서비스에서 가장 큰 값 대비(%). */
export function maxOf(rows) { const m = { vcpu: 0, mem: 0, disk: 0 }; for (const r of rows) for (const k of Object.keys(m)) { const n = numOrNull(r[k]); if (n != null && n > m[k]) m[k] = n; } return m; }
/** '물리 서버' 칸 옆 글 — 'Jump_Host 에 1'. 폴더가 여럿이면 많은 순 둘 + '외 N곳'. */
export function whereText(where) {
  const w = [...(where || [])].sort((a, b) => b.n - a.n); if (!w.length) return '';
  return `${w.slice(0, 2).map((x) => `${x.name} 에 ${int(x.n)}`).join(' · ')}${w.length > 2 ? ` 외 ${w.length - 2}곳` : ''}`;
}
/** 합 칸 아래 글 — '읽기 · 쓰기 합 · 물리 1대 값 없음'. */
export function sumNote(def, x) {
  const miss = [x.uVm > 0 ? `VM ${int(x.uVm)}대` : '', x.uBm > 0 ? `물리 ${int(x.uBm)}대` : ''].filter(Boolean).join(' · ');
  return `${def.note}${miss ? ` · ${miss} 값 없음` : ''}`;
}
// ───────── 요약 막대 ─────────
/** 전체 합계에 들어간 이 vCenter 의 몫 — 서버가 줄의 수와 다를 때만 t 로 따로 준다(읽지 못한 vCenter 의 장비가 여기 폴더에 있거나 그 반대일 때). 막대와 뿌리 줄의 비중이 함께 쓴다. */
export function sumOf(v, view, off) {
  if (v?.t) return view === 'bm' ? v.t[2] : v.t[0] - (off ? 0 : v.t[1]);
  return v?.state === 'ok' ? countOf(statOf(v.s, { view, off }), view) : 0;
}
/** vCenter 별 막대 — 합계에 들어가는 곳만. 이름표는 넷까지 전부, 넘으면 많은 셋 + '외 N곳'(전부는 트리의 뿌리 줄에 있다). */
export function vcSegments(data, view, off) {
  const colors = vcColors(data?.vcs); const list = (data?.vcs || []).map((v, i) => ({ vc: v.vc, name: v.name, color: colors[i], state: v.state, n: sumOf(v, view, off) })).filter((v) => v.state === 'ok' || v.n > 0);
  const total = list.reduce((a, v) => a + v.n, 0); const segs = list.map((v) => { const s = shareOf(v.n, total); return { ...v, p: s ? s.p : 0, text: s ? s.text : '' }; });
  const okN = segs.filter((v) => v.state === 'ok').length;   // 'vCenter N곳' — 읽지 못한 곳은 몫이 막대에 있어도 세지 않는다
  if (segs.length <= 4) return { total, segs, legend: segs, more: 0, okN };
  const top = new Set([...segs].filter((v) => v.n > 0).sort((a, b) => b.n - a.n).slice(0, 3).map((v) => v.vc));
  return { total, segs, legend: segs.filter((v) => top.has(v.vc)), more: segs.length - top.size, okN };
}
/** 합계에서 빠진 vCenter 를 까닭별로 — '읽지 못함' 과 '첫 수집 전' · '수집 꺼짐' 은 다르다. */
export const STATE_TEXT = Object.freeze({ unread: '읽지 못함', pending: '첫 수집 전', disabled: '수집 꺼짐', nofold: '폴더를 읽지 못함' });
/** 읽지 못한 vCenter 의 폴더를 골랐을 때 장비 자리에 적는 글. */
export const OFF_TEXT = Object.freeze({ unread: '이 vCenter 를 읽지 못해 지금 값을 알 수 없습니다', pending: '이 vCenter 는 아직 수집한 값이 없습니다', disabled: '이 vCenter 는 수집이 꺼져 있어 지금 값을 알 수 없습니다', nofold: '이 vCenter 의 폴더를 읽지 못해 어느 서비스의 장비인지 알 수 없습니다' });
/** 법인 줄을 골랐는데 그 법인의 vCenter 를 하나도 읽지 못했을 때. */
export const CORP_OFF_TEXT = '이 법인의 vCenter 를 하나도 읽지 못해 지금 값을 알 수 없습니다';
export function excludedText(vcs) {
  return Object.entries(STATE_TEXT).map(([k, t]) => { const n = (vcs || []).filter((v) => v.state === k).length; return n ? `vCenter ${n}곳 ${t}` : ''; }).filter(Boolean).join(' · ');
}

// ───────── 칸 높이 ─────────
export const PANEL = Object.freeze({ h: 332, min: 128, minRows: 6, stackRows: 10, rowH: 34, rowHTall: 36, split: 16, pad: 4 });
/** 폴더 줄의 높이 — 시안 화면 1 · 2 는 34px, 추가 자료를 켠 화면 6 과 400px 의 화면 4 는 36px. */
export const rowHeight = (narrow, extra) => (narrow || extra ? PANEL.rowHTall : PANEL.rowH);
/**
 * 화면 틀 — 트리 6줄과 아래 칸(기본 높이 또는 끌어 정한 높이 중 작은 쪽)이 한 화면에 들어가지 않으면 쌓기(트리 10줄 · 칸은 그 아래 · 쪽이 스크롤). 들어가면 화면 아래 고정.
 *   처음 높이는 '요약 한 줄 + 장비 4줄' = 332px 이다(결정 30). 추가 자료를 켜도 같다 — 더해진 줄은 칸 안에서 스크롤하고, 더 크게 보려면 끈다.
 *   avail: 뿌리가 쓸 수 있는 높이 · head: 트리 칸 위의 높이 · min: 제목 + 요약 한 줄 · saved: 끌어 정한 높이(없으면 null) · rowH: 폴더 줄의 높이
 *   wrap: 법인 단추 때문에 위 요약이 한 줄 더 높아진 만큼(wrapOf) — 이만큼은 트리에서 덜어 6줄 미만이 되어도 틀을 바꾸지 않는다('트리가 한 줄 줄어든다' — README 12절). 법인을 고를 때마다 화면 틀이 바뀌면 안 된다.
 */
export function frameOf({ avail, head, wrap = 0, min = PANEL.min, saved = null, narrow = false, rowH = PANEL.rowH }) {
  if (narrow || !(avail > 0)) return { stacked: true };
  const max = Math.floor(avail - head + wrap - PANEL.split - PANEL.minRows * rowH - PANEL.pad);
  const want = saved == null ? PANEL.h : Math.max(min, saved);
  if (max < Math.min(PANEL.h, want)) return { stacked: true };
  return { stacked: false, panelH: Math.min(want, max), min, max };
}

/**
 * 법인 단추 때문에 위 요약이 늘어난 높이 — 머리 글이 단추 옆에 다 들어가지 않아 한 줄 내려갔거나, 첫 칸이 넓어져 막대의 이름표가 한 줄 더 접힌 것. 한 줄(24px)까지만 봐 준다.
 *   grid: 요약 한 줄(세 칸)의 높이 · cell: 첫 칸의 높이 · label: 그 안의 머리 글 높이 · one: 단추의 높이. 단추(법인 이름)가 없으면 0.
 */
export const wrapOf = ({ grid = 0, cell = 0, label = 0, one = 0 } = {}) => (one > 0 && cell > 0 ? Math.min(24, Math.max(0, Math.round(grid - (cell - Math.max(0, label - one))))) : 0);

/** 쓰기 실패 글 — 서버가 준 까닭이 먼저다. */
export const failText = (e) => String(e?.reason || e?.message || e || '알 수 없는 오류').slice(0, 300);

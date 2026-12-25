/**
 * svcTreeText.js — 서비스 인벤토리(vCenter 폴더 그대로)의 순수 계산 · 글. 시안 docs/design/svc-inventory-vcenter-tree(2026-12-22 컨펌).
 *   서버가 보내는 합계 한 벌의 꼴은 server/src/svctree/view.js 머리에 있다(여기서 다시 정의하지 않는다). 오른쪽 칸(대상 · 요약 · 막대 · 탭)의 계산은 svcTreeSplit.js 에 있다.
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

export const VIEWS = Object.freeze([['all', '모두'], ['vm', 'VM 만'], ['bm', '물리 서버만']]);
export const viewOr = (v) => (VIEWS.some(([k]) => k === v) ? v : 'all');
/** 추가 자료 — 서버 view.js EXTRAS 와 같은 키 · 순서. kind: max = 가장 높은 장비 · sum = 합 · count. */
export const EXTRA_DEFS = Object.freeze([
  { k: 'cpu', label: 'CPU', group: 'use', kind: 'max' },
  { k: 'mem', label: '메모리', group: 'use', kind: 'max' },
  { k: 'io', label: '디스크', group: 'use', kind: 'sum', note: '읽기 · 쓰기 합' },
  { k: 'net', label: '네트워크', group: 'use', kind: 'sum', note: '보냄 · 받음 합' },
  { k: 'gpu', label: 'GPU', group: 'use', kind: 'max' },
  { k: 'backup', label: '백업', group: 'state', kind: 'backup' },
  { k: 'faults', label: '장애', group: 'state', kind: 'count' },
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

// ───────── 트리 ─────────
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
/** 찾기 — 이름이 맞는 vCenter · 폴더(트리 순서). 장비는 서버가 찾아 준다(svcTreeSplit.js foundItems). '물리 서버만' 이면 물리 서버가 든 것만. */
export function searchTree(tree, q, { view = 'all', off = true } = {}) {
  const w = String(q || '').trim().toLowerCase(); if (!w) return [];
  const out = []; const walk = (ids) => { for (const id of ids) { const n = tree.nodes.get(id); if (findName(n).toLowerCase().includes(w) && (view !== 'bm' || !!n.root || statOf(n.s, { view, off }).bm > 0)) out.push(n); walk(tree.kids.get(id) || []); } };
  walk(tree.roots); return out;
}
/**
 * 왼쪽 칸에 지금 그릴 줄 — 펼친 것만(순서는 서버가 준 그대로). '물리 서버만' 은 물리 서버가 든 폴더와 그 위만.
 *   법인 · vCenter 줄은 늘 보인다(물리 서버가 없는 곳도 — '물리 서버만' 에서 0 으로).
 */
export function visibleRows(tree, { opened, view = 'all', off = true } = {}) {
  const out = []; const st = (id) => statOf(tree.nodes.get(id).s, { view, off });
  const shown = (ids) => ids.map((id) => [id, st(id)]).filter(([id, x]) => { const n = tree.nodes.get(id); return view !== 'bm' || !!n.root || !!n.corp || x.bm > 0; });
  const walk = (list) => { for (const [id, x] of list) { const ch = shown(tree.kids.get(id) || []); const open = ch.length > 0 && opened.has(id); out.push({ n: tree.nodes.get(id), st: x, kids: ch.length, open }); if (open) walk(ch); } };
  walk(shown(tree.roots)); return out;
}

// ───────── 장비 표 ─────────
export const VM_STATE = Object.freeze({ on: ['On', '#22c55e'], off: ['Off', '#6f7f9c'], sus: ['일시 중지', '#f59e0b'], unk: ['모름', ''] });
export const BM_STATE = Object.freeze({ ok: ['정상', '#22c55e'], on: ['켜짐', '#22c55e'], off: ['꺼짐', '#6f7f9c'], fault: ['장애', '#ef4444'], unk: ['모름', ''] });
export function stateOf(row) { const t = (row.t === 'bm' ? BM_STATE : VM_STATE)[row.st] || ['모름', '']; return { text: row.st === 'fault' && row.flt ? `장애 ${row.flt}` : t[0], color: t[1] }; }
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
/** 표의 줄 정렬 — value(줄, 칸) 이 null 이면 방향과 상관없이 맨 뒤 · 값이 같으면 서버가 준 순서. 정렬이 없으면 받은 그대로. */
export const sortRows = (rows, value, k, dir) => (k ? rows.map((r, i) => [r, value(r, k), i]).sort((a, b) => cmpBy(a[1], b[1], dir) || a[2] - b[2]).map((x) => x[0]) : rows);
/** 표의 줄 키 — 복제된 VM 은 식별값이 같을 수 있다. 키가 겹치면 정렬할 때마다 줄이 늘어나 보인다(React 가 옛 줄을 못 지운다). */
export function rowKeys(rows) {
  const seen = new Map(); const out = new Map();
  for (const r of rows) { const k = `${r.key}|${r.id || ''}`; const n = seen.get(k) || 0; seen.set(k, n + 1); out.set(r, n ? `${k}|${n}` : k); }
  return out;
}
/** '물리 서버' 칸에 마우스를 올렸을 때의 글 — 'Jump_Host 에 1'. 폴더가 여럿이면 많은 순 둘 + '외 N곳'. */
export function whereText(where) {
  const w = [...(where || [])].sort((a, b) => b.n - a.n); if (!w.length) return '';
  return `${w.slice(0, 2).map((x) => `${x.name} 에 ${int(x.n)}`).join(' · ')}${w.length > 2 ? ` 외 ${w.length - 2}곳` : ''}`;
}
/** 전체 합계에 들어간 이 vCenter 의 몫 — 서버가 줄의 수와 다를 때만 t 로 따로 준다(읽지 못한 vCenter 의 장비가 여기 폴더에 있거나 그 반대일 때). 막대와 표의 비중이 함께 쓴다. */
export function sumOf(v, view, off) {
  if (v?.t) return view === 'bm' ? v.t[2] : v.t[0] - (off ? 0 : v.t[1]);
  return v?.state === 'ok' ? countOf(statOf(v.s, { view, off }), view) : 0;
}
/** 합계에서 빠진 vCenter 를 까닭별로 — '읽지 못함' 과 '첫 수집 전' · '수집 꺼짐' 은 다르다. */
export const STATE_TEXT = Object.freeze({ unread: '읽지 못함', pending: '첫 수집 전', disabled: '수집 꺼짐', nofold: '폴더를 읽지 못함' });
export function excludedText(vcs) {
  return Object.entries(STATE_TEXT).map(([k, t]) => { const n = (vcs || []).filter((v) => v.state === k).length; return n ? `vCenter ${n}곳 ${t}` : ''; }).filter(Boolean).join(' · ');
}

/** 쓰기 실패 글 — 서버가 준 까닭이 먼저다. */
export const failText = (e) => String(e?.reason || e?.message || e || '알 수 없는 오류').slice(0, 300);

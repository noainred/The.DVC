/** 서비스 트리 칸(시안 화면 1 · 2 · 4 · 6) — 폴더 줄만. 줄이 아주 많을 때(펼친 줄 WINDOW 넘음)는 보이는 곳만 그린다(줄마다의 자리는 계산으로 — rowTops). */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Ic, FolderIc, SortBtn } from './icons.jsx';
import { ExtraCell, Num } from './parts.jsx';
import { textWidth } from './prefs.js';
import { GAP, int, gbParts, memParts, shareOf, countOf, statOf, sumOf, tint, partTitle, groupsOf, widthOf, STATE_TEXT } from './svcTreeText.js';

const WINDOW = 400;
const MODE_TEXT = { path: ['VM 이 든 폴더만', '이 vCenter 의 폴더 목록을 아직 받지 못해 VM 이 들어 있는 폴더만 보입니다(빈 폴더는 나오지 않습니다).'], none: ['폴더 정보 없음', '이 vCenter 의 폴더 정보를 받지 못했습니다 — VM 은 모두 맨 위에 있습니다.'] };

/** 끝까지 밀었을 때 남기는 이름의 최소 폭 — 아래 식이 가장 깊은 줄에 남겨 두는 폭(좁은 화면 104 · 넓은 화면 150px)보다 작다. */
const NAME_MIN = 96;
/** 들여쓰기 한 단 — 좁은 화면에서 법인으로 묶였을 때만 11px(그래야 vCenter 이름 끝의 번호가 잘리지 않는다). */
export const indentOf = (narrow, grouped) => (narrow ? (grouped ? 11 : 15) : 25);
/** 트리의 최소 폭 — 깊이가 깊거나 칸이 많으면 이름이 사라지지 않게 가로로 스크롤한다. 법인으로 묶이면 한 단이 더해지므로 이름 몫을 150 → 136px 로 줄인다(추가 자료를 모두 켜도 1440px 에서 옆으로 밀지 않게). */
export const treeMinWidth = (cols, maxDepth, narrow, grouped = false) => widthOf(cols) + (narrow ? 8 + 6 + 26 + 104 : 18 + GAP + 28 + (grouped ? 136 : 150)) + maxDepth * indentOf(narrow, grouped);

/**
 * 옆으로 밀 때 남는 이름 칸 — end = 이름 칸이 끝나는 자리(첫 숫자 칸 앞) · w = 남는 폭(제목 줄의 이름 칸과 같다). 두 값으로 줄마다 이름 칸의 오른쪽 끝을 **같은 자리**에 맞춘다: 밀지 않았을 때는 end 까지 다 쓰고, 밀수록 줄어 w 가 남는다(svcTree.css .svt-hs) —
 *   폴더가 깊을수록 이름 칸이 짧아, 그대로 두면 밀 때 줄마다 다른 자리에서 숫자가 가려진다. cap = 남는 폭의 상한(보이는 폭의 52%).
 */
export function nameEdge(cols, minWidth, narrow, cap, lim = 0) {
  const [l, r, gap] = narrow ? [2, 6, 6] : [6, 12, 8]; const end = minWidth - r - cols.reduce((a, c) => a + c.w + gap, 0); const w = Math.min(end - l, cap + 20); if (!(lim > 0)) return { end, w };
  // 끝까지 민 자리(lim)에서 이름 칸의 끝이 숫자 칸의 경계와 맞게 — 어중간하면 수의 앞자리만 가려져 다른 수로 읽힌다. 가장 가까운 경계로 넓히거나 좁힌다
  let best = null; let at = end - lim; for (const c of [null, ...cols]) { if (c) at += c.w + gap; if (at >= NAME_MIN + 20 && at <= end + lim && at <= cap * 1.35 && (best == null || Math.abs(at - w) < Math.abs(best - w))) best = at; }
  return { end, w: best ?? w };
}

/** 맨 위 줄의 이름 칸이 쓰는 폭(px) — 줄의 폭(inner — 스크롤 막대와 안쪽 여백을 뺀 것)에서 줄의 여백 · 접기 단추 · 숫자 칸을 뺀 것. */
export function nameRoom(cols, minWidth, inner, narrow) {
  const [pad, gap] = narrow ? [8, 6] : [18, 8]; return Math.max(minWidth, inner) - pad - 20 - gap - cols.reduce((a, c) => a + c.w + gap, 0);
}

export function TreeHead({ cols, sort, onSort, minWidth, hxRef, narrow, gutter = 0 }) {
  const groups = cols.some((c) => c.x) ? groupsOf(cols) : null;
  return (
    <div className="svt-hx" ref={hxRef}>
      <div style={{ minWidth: minWidth + gutter }}>
        {groups ? <div className="svt-grp"><i />{groups.map((g) => <span key={g.label} className={g.x ? 'x' : ''} style={{ flex: `0 0 ${g.w}px` }} title={g.label}>{g.w < 150 ? g.label.split(' — ')[0] : g.label}</span>)}</div> : null}
        <div className="svt-th">
          <span><SortBtn k="name" label="서비스(폴더)" sort={sort} onSort={onSort} /></span>
          {cols.map((c) => (c.k === 'share'
            ? <span key={c.k} className="sh" style={{ flex: `0 0 ${c.w}px` }}>{c.label}</span>
            : <span key={c.k} style={{ flex: `0 0 ${c.w}px` }}><SortBtn k={c.k} label={c.label} sort={sort} onSort={onSort} icon={!narrow} /></span>))}
        </div>
      </div>
    </div>
  );
}

function Cell({ c, r, tree, total, view, off, busy }) {
  const { st, n } = r; const w = { width: c.w };
  if (n.off) return <span className={c.k === 'share' ? 'svt-sh' : 'svt-c z'} style={w} title={`이 ${n.corp && !n.root ? '법인' : 'vCenter '}의 지금 값을 알 수 없습니다`}>{c.k === 'share' ? null : '—'}</span>;
  if (c.x) return <ExtraCell def={c.x} x={st.x[c.x.k]} w={c.w} busy={busy} />;
  if (c.k === 'share') {
    const parent = n.p ? countOf(statOf(tree.nodes.get(n.p).s, { view, off }), view) : total;   // 맨 위 줄(법인 · 법인으로 묶지 않은 vCenter)은 전체 대비, 나머지는 바로 위 줄 대비
    const s = shareOf(n.root ? sumOf(n.root, view, off) : countOf(st, view), parent); const what = view === 'bm' ? '물리 서버' : 'VM';
    if (!s) return <span className="svt-sh" style={w}><span className="svt-c z" style={{ flex: '1 1 auto' }}>—</span></span>;
    return (
      <span className="svt-sh" style={w} role="img" aria-label={`상위에서 차지하는 비중(${what}) ${s.text}`}>
        <span className="tr" style={{ background: tint(n.color, .18) }}>{s.p > 0 ? <span className="fl" style={{ width: `${Math.min(100, s.p)}%`, background: n.color }} /> : null}</span>
        {c.w > 60 ? <span className="pc">{s.text}</span> : null}
      </span>
    );
  }
  const main = c.k === (view === 'bm' ? 'bm' : 'vm');
  if (c.k === 'vm' || c.k === 'bm') { const v = st[c.k]; return <span className={`svt-c${main ? ' m' : v === 0 ? ' z' : ''}`} style={w}>{int(v)}</span>; }
  const v = st[c.k]; const u = st[`${c.k}U`];
  if (v == null) return <span className="svt-c z" style={w} title={u ? '값을 읽지 못했습니다' : undefined}>—</span>;
  const zero = v === 0 ? ' z' : ''; const part = u > 0 ? <span className="svt-pt">{c.k === 'vcpu' ? int(v) : c.k === 'mem' ? memParts(v)[0] : gbParts(v)[0]}</span> : null;
  if (c.k === 'vcpu') return <span className={`svt-c${zero}`} style={w} title={partTitle(u)}>{part || int(v)}</span>;
  const p = c.k === 'mem' ? memParts(v) : gbParts(v);
  return <span className={`svt-c${zero}`} style={w} title={partTitle(u)}>{part ? <>{part}<span className="u"> {p[1]}</span></> : <Num parts={p} />}</span>;
}

/** 시안의 글 그대로 '뺀 폴더 1 · VM 21' — 함께 빠진 물리 서버 수는 마우스를 올렸을 때의 글에만 넣는다. '물리 서버만' 에서는 물리 서버 수. */
function hiddenText(v, view) { const [f, vm, bm] = v?.hid || []; if (!(f > 0)) return ['', '']; const t = `뺀 폴더 ${int(f)} · ${view === 'bm' ? `물리 서버 ${int(bm)}` : `VM ${int(vm)}`}`; return [t, bm > 0 && view === 'all' ? `${t} · 물리 서버 ${int(bm)}` : t]; }
/** 줄에 적는 글 — label 이름 · sub 옅은 곁글(vCenter 수 · 합친 줄의 vCenter 이름) · mode · warn 못 읽음(노란 글) · hid 뺀 폴더. 좁은 화면의 법인 줄에는 옅은 곁글이 없고, 법인으로 묶였을 때의 vCenter 줄은 ' / vm' 을 적지 않는다. */
export function rowText(n, { view = 'all', narrow = false, grouped = false } = {}) {
  const v = n.root && !n.off ? n.root : null; const [hid, hidT] = v ? hiddenText(v, view) : ['', ''];
  const label = n.corp || !n.root || (narrow && grouped) ? n.n : `${n.n} / vm`; const warn = n.corp ? n.corp.lost : n.root && n.off ? STATE_TEXT[n.off] || '읽지 못함' : '';
  return { label, sub: narrow || !n.corp ? '' : n.vcn ? `${n.vcn} / vm` : warn ? '' : `vCenter ${int(n.corp.n)}곳`, mode: v ? (v.over ? ['폴더가 많아 일부만', '폴더가 상한을 넘어 일부만 보입니다.'] : MODE_TEXT[v.mode] || null) : null, warn, hid, hidT };
}
/** 못 읽음 · 뺀 폴더 글이 이름 옆에 다 들어가는가 — room = 그 줄의 이름 칸이 쓸 수 있는 폭(px). 안 들어가면 바로 아래 한 줄에 적는다. */
export function sideFits(t, { room, narrow = false, grouped = false, corp = false }) {
  const gap = narrow ? 6 : 8; const small = (x) => textWidth(x, '400 12px'); const icon = (corp ? 11 : 10) + (narrow && grouped ? 2 : 6);
  const used = icon + gap + textWidth(t.label, `${corp ? 700 : 600} ${narrow ? 13 : 13.5}px`) + (t.sub ? gap + small(t.sub) : 0) + (t.mode ? gap + small(t.mode[0]) : 0) + (t.warn ? gap + small(t.warn) : 0) + (t.hid ? gap + 17 + small(t.hid) : 0);
  return used + 6 <= room;
}

/** 이름 아래에 글 줄이 붙는가 — 못 읽음 · 뺀 폴더 글이 이름 옆에 다 들어가지 않는 줄. 좁은 화면의 '뺀 폴더' 글은 늘 줄 아래. room = 맨 위 줄의 이름 칸 폭. */
export function rowBelow(n, { view = 'all', narrow = false, grouped = false, room = 0 } = {}) {
  if (!n.root && !n.corp) return false; const t = rowText(n, { view, narrow, grouped });
  return !!(t.warn || t.hid) && ((narrow && !!t.hid) || !sideFits(t, { room: room - n.d * indentOf(narrow, grouped), narrow, grouped, corp: !!n.corp }));
}
/** 그 글 줄이 더하는 높이(px) — svcTree.css .svt-hidl 의 높이 20 에서 위로 당긴 만큼(법인 줄 2 · 나머지 5)을 뺀 것. */
const BELOW_H = (n) => (n.corp ? 18 : 15);
/** 줄마다 시작하는 자리(px) — 줄이 아주 많아 보이는 곳만 그릴 때 위아래의 빈 높이를 이 값으로 잡는다(어림하면 스크롤할 때 줄이 글 줄만큼 튄다). 길이 = 줄 수 + 1, 마지막 = 전체 높이. */
export function rowTops(rows, rh, o) { const at = new Array(rows.length + 1); let y = 0; rows.forEach((r, i) => { at[i] = y; y += rh + (rowBelow(r.n, o) ? BELOW_H(r.n) : 0); }); at[rows.length] = y; return at; }
/** 그릴 줄의 구간 [from, to) — 보이는 곳의 위아래로 16줄씩 더. */
export function windowOf(tops, top, h, more = 16) {
  const n = tops.length - 1; const idx = (y) => { let a = 0; let b = n; while (a < b) { const m = (a + b + 1) >> 1; if (tops[m] <= y) a = m; else b = m - 1; } return a; };
  return [Math.max(0, idx(top) - more), Math.min(n, idx(top + h) + 1 + more)];
}

const Row = React.memo(function Row({ r, sel, cols, tree, total, view, off, narrow, rh, room, onSelect, onToggle, dev, busy }) {
  const { n } = r; const { grouped } = tree; const step = indentOf(narrow, grouped); const top = n.root || n.corp; const { label, sub, mode, warn, hid, hidT } = rowText(n, { view, narrow, grouped });
  const below = rowBelow(n, { view, narrow, grouped, room });
  const guides = Array.from({ length: n.d }, (_, i) => <i key={i} aria-hidden="true" />);
  return (
    <>
      <div className="svt-ln" style={n.d ? { '--in': `${n.d * step}px` } : undefined}>
        {guides}
        <div className={`svt-row${n.corp ? ' cp' : ''}${sel ? ' sel' : ''}`} style={{ '--rh': `${rh}px` }} onClick={() => onSelect(n.id)}>
          {r.kids > 0 ? <button type="button" className="svt-tw" aria-label={`${label} ${r.open ? '접기' : '펴기'}`} aria-expanded={r.open} onClick={(e) => { e.stopPropagation(); onToggle(n.id); }}><Ic n={r.open ? 'chev' : 'chevR'} w={2.4} /></button> : <span className="svt-tw" />}
          <button type="button" className="svt-nmb" aria-current={sel ? 'true' : undefined} title={dev ? `${label} — 이름이 맞는 장비 ${int(dev)}대` : n.vcn ? `${label} · ${n.vcn}` : label}>
            {top ? <span className={`sq${n.corp ? ' cp' : n.hollow ? ' ho' : ''}`} aria-hidden="true" style={n.hollow ? { borderColor: n.color } : { background: n.color }} /> : <FolderIc s={narrow ? 15 : 16} />}
            <span className={`tx${n.corp ? ` cn${n.corp.none ? ' no' : ''}` : n.root ? ' rt' : ''}`}>{label}</span>
            {n.lv ? <span className="svt-vh"> · {n.lv}단계</span> : null}
            {n.dc ? <span className="dc">{n.dc}</span> : null}
            {sub ? <span className="svt-sb">{sub}</span> : null}
            {mode ? <span className="svt-hid" title={mode[1]}>{mode[0]}</span> : null}
            {warn && !below ? <span className="svt-un">{warn}</span> : null}
            {hid && !below ? <span className="svt-hid" title={hidT}><Ic n="eyeOff" s={12} /><span className="tx">{hid}</span></span> : null}
          </button>
          {cols.map((c) => <Cell key={c.k} c={c} r={r} tree={tree} total={total} view={view} off={off} busy={busy} />)}
        </div>
      </div>
      {below ? <div className="svt-ln">{guides}<div className={`svt-hidl${n.corp ? ' cp' : ''}`} title={hidT || undefined}>{warn ? <span className="svt-un">{warn}</span> : null}{warn && hid ? <span aria-hidden="true">·</span> : null}{hid ? <><Ic n="eyeOff" s={12} /><span>{hid}</span></> : null}</div></div> : null}
    </>
  );
});

export function TreeBody({ rows, tree, cols, sel, scope = '', total, view, off, narrow, rowH: rh, width, minWidth, hxRef, onSelect, onToggle, found, empty, keep, busy }) {
  const ref = useRef(null); const [end, setEnd] = useState(true); const [wide, setWide] = useState(0); const [lim, setLim] = useState(0); const [win, setWin] = useState({ top: 0, h: 600 }); const [inner, setInner] = useState(0);
  const big = rows.length > WINDOW; // 옆으로 미는 중에도 남는 이름 칸 — 보이는 폭의 52% 까지만(그보다 넓으면 맨 오른쪽의 수를 덮는다). wide = 옆으로 넘칠 때의 보이는 폭(아니면 0)
  const cap = wide ? Math.round(wide * .52) : 0; const free = nameRoom(cols, minWidth, inner || Math.min(width || 0, 1344) - 14, narrow); const room = cap ? Math.min(free, cap) : free;
  const measure = useCallback(() => {
    const el = ref.current; if (!el) return;
    if (hxRef.current) hxRef.current.scrollLeft = el.scrollLeft; const over = el.scrollWidth > el.clientWidth + 1; for (const x of [el, hxRef.current]) x?.style.setProperty('--sx', `${over ? Math.round(el.scrollLeft) : 0}px`);
    setInner(el.clientWidth - (narrow ? 2 : 4)); setEnd(el.scrollHeight - el.scrollTop - el.clientHeight < 8); setWide(over ? el.clientWidth : 0); setLim(over ? el.scrollWidth - el.clientWidth : 0); hxRef.current?.classList.toggle('svt-hs', over);
    // 새 값은 여기서 한 번만 만든다 — 갱신 함수 안에서 만들면, 스크롤(늦게 처리되는 갱신)이 밀려 있는 동안 펴기(먼저 처리되는 갱신)를 할 때 React 가 갱신을 처음부터 다시 셈할 때마다 다른 값이 되어 그리기 → 재기가 끝없이 되풀이된다(화면이 오류로 바뀐다)
    if (big) { const next = { top: el.scrollTop, h: el.clientHeight }; setWin((w) => (Math.abs(w.top - next.top) < rh * 4 && w.h === next.h ? w : next)); }
  }, [big, rh, hxRef, narrow]);
  useLayoutEffect(() => { measure(); });
  const edge = cap ? nameEdge(cols, minWidth, narrow, cap, lim) : null; const edgeW = edge ? `${edge.w}px` : '0px'; const edgeE = edge ? `${edge.end}px` : '0px';
  useLayoutEffect(() => { const s = hxRef.current?.style; s?.setProperty('--nw', edgeW); s?.setProperty('--ne', edgeE); }, [edgeW, edgeE, hxRef]);
  useEffect(() => {
    const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect();
  }, [measure]);
  // 고르면 아래 칸이 열려 이 칸이 낮아진다 — 고른 줄이 그 밑으로 숨지 않게 칸 안에서만 맞춘다(쪽은 움직이지 않는다)
  //   순서를 바꿔 고른 줄이 멀리 갔을 때도 따라간다. 줄이 많아 아직 그려지지 않은 줄이면 계산한 자리로 먼저 간다
  //   법인을 바꾸면 다른 목록이다 — 맨 위부터 보이고, 이어 온 고른 줄이 있으면 거기로 간다
  const tops = useMemo(() => (big ? rowTops(rows, rh, { view, narrow, grouped: tree.grouped, room }) : null), [big, rows, rh, view, narrow, tree, room]);
  const at = useRef(-1); at.current = keep ? rows.findIndex((r) => r.n.id === sel) : -1; const tp = useRef(null); tp.current = tops; const was = useRef(scope);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return; if (was.current !== scope) { was.current = scope; el.scrollTop = 0; } if (at.current < 0) return; const row = el.querySelector('.svt-row.sel');
    if (!row) { el.scrollTop = Math.max(0, (tp.current ? tp.current[at.current] : at.current * rh) - el.clientHeight / 2); return; }
    const a = el.getBoundingClientRect(); const b = row.getBoundingClientRect(); const low = b.bottom - (a.bottom - 28);
    if (low > 0) el.scrollTop += low; else if (b.top < a.top + 4) el.scrollTop -= a.top + 4 - b.top;
  }, [keep, scope, rh]);
  let list = rows; let before = 0; let after = 0;
  if (big) { const [from, to] = windowOf(tops, win.top, win.h); list = rows.slice(from, to); before = tops[from]; after = tops[rows.length] - tops[to]; }
  return (
    <div className="svt-box">
      <div ref={ref} className={`svt-sc svt-tree${wide ? ' svt-hs' : ''}${tree.grouped ? ' svt-cps' : ''}`} style={edge ? { '--ne': edgeE, '--nw': edgeW } : undefined} tabIndex={0} role="region" aria-label="서비스 트리" onScroll={measure}>
        <div style={{ minWidth, paddingTop: before || undefined, paddingBottom: after || undefined }}>
          {list.map((r) => <Row key={r.n.id} r={r} sel={sel === r.n.id} cols={cols} tree={tree} total={total} view={view} off={off} narrow={narrow} rh={rh} room={room} onSelect={onSelect} onToggle={onToggle} dev={found?.dev.get(r.n.id)} busy={busy} />)}
          {!rows.length ? <div className="svt-none">{empty}</div> : null}
        </div>
      </div>
      {end ? null : <div className={`svt-fade${wide ? ' up' : ''}`} aria-hidden="true" />}
    </div>
  );
}

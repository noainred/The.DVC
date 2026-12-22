/** 서비스 트리 칸(시안 화면 1 · 2 · 4 · 6) — 폴더 줄만. 줄이 아주 많을 때(펼친 줄 WINDOW 넘음)는 보이는 곳만 그린다(줄 높이가 고정이라 계산으로 충분하다). */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ic, FolderIc, SortBtn } from './icons.jsx';
import { ExtraCell, Num } from './parts.jsx';
import { textWidth } from './prefs.js';
import { GAP, int, gbParts, memParts, shareOf, countOf, statOf, sumOf, tint, partTitle, groupsOf, widthOf, STATE_TEXT } from './svcTreeText.js';

const WINDOW = 400;
const MODE_TEXT = { path: ['VM 이 든 폴더만', '이 vCenter 의 폴더 목록을 아직 받지 못해 VM 이 들어 있는 폴더만 보입니다(빈 폴더는 나오지 않습니다).'], none: ['폴더 정보 없음', '이 vCenter 의 폴더 정보를 받지 못했습니다 — VM 은 모두 맨 위에 있습니다.'] };

/** 끝까지 밀었을 때 남기는 이름의 최소 폭 — 아래 식이 가장 깊은 줄에 남겨 두는 폭(좁은 화면 104 · 넓은 화면 150px)보다 작다. */
const NAME_MIN = 96;
/** 트리의 최소 폭 — 깊이가 깊거나 칸이 많으면 이름이 사라지지 않게 가로로 스크롤한다. */
export const treeMinWidth = (cols, maxDepth, narrow) => widthOf(cols) + (narrow ? 8 + 6 + 26 + maxDepth * 15 + 104 : 18 + GAP + 28 + maxDepth * 25 + 150);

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
  if (n.off) return <span className={c.k === 'share' ? 'svt-sh' : 'svt-c z'} style={w} title="이 vCenter 의 지금 값을 알 수 없습니다">{c.k === 'share' ? null : '—'}</span>;
  if (c.x) return <ExtraCell def={c.x} x={st.x[c.x.k]} w={c.w} busy={busy} />;
  if (c.k === 'share') {
    const parent = n.root ? total : countOf(statOf(tree.nodes.get(n.p).s, { view, off }), view); const s = shareOf(n.root ? sumOf(n.root, view, off) : countOf(st, view), parent); const what = view === 'bm' ? '물리 서버' : 'VM';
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
/** vCenter 이름 옆에 그 글이 다 들어가는가 — room = 이름 칸의 폭(px). 안 들어가면 400px 시안처럼 바로 아래 줄에 적는다. */
const fits = (label, hid, room) => 24 + textWidth(label, '600 13.5px') + 8 + 17 + textWidth(hid, '400 12px') + 6 <= room;

const Row = React.memo(function Row({ r, sel, cols, tree, total, view, off, narrow, rh, room, onSelect, onToggle, dev, busy }) {
  const { n } = r; const label = n.root ? `${n.n} / vm` : n.n; const [hid, hidT] = n.root && !n.off ? hiddenText(n.root, view) : ['', '']; const below = !!hid && (narrow || !fits(label, hid, room));
  const mode = n.root && !n.off ? (n.root.over ? ['폴더가 많아 일부만', '폴더가 상한을 넘어 일부만 보입니다.'] : MODE_TEXT[n.root.mode]) : null;
  return (
    <>
      <div className="svt-ln" style={n.d ? { '--in': `${n.d * (narrow ? 15 : 25)}px` } : undefined}>
        {Array.from({ length: n.d }, (_, i) => <i key={i} aria-hidden="true" />)}
        <div className={`svt-row${sel ? ' sel' : ''}`} style={{ '--rh': `${rh}px` }} onClick={() => onSelect(n.id)}>
          {r.kids > 0 ? <button type="button" className="svt-tw" aria-label={`${label} ${r.open ? '접기' : '펴기'}`} aria-expanded={r.open} onClick={(e) => { e.stopPropagation(); onToggle(n.id); }}><Ic n={r.open ? 'chev' : 'chevR'} w={2.4} /></button> : <span className="svt-tw" />}
          <button type="button" className="svt-nmb" aria-current={sel ? 'true' : undefined} title={dev ? `${label} — 이름이 맞는 장비 ${int(dev)}대` : label}>
            {n.root ? <span className="sq" aria-hidden="true" style={{ background: n.color }} /> : <FolderIc s={narrow ? 15 : 16} />}
            <span className={`tx${n.root ? ' rt' : ''}`}>{label}</span>
            {n.d ? <span className="svt-vh"> · {n.d}단계</span> : null}
            {n.dc ? <span className="dc">{n.dc}</span> : null}
            {n.root && n.off ? <span className="svt-un">{STATE_TEXT[n.off] || '읽지 못함'}</span> : null}
            {mode ? <span className="svt-hid" title={mode[1]}>{mode[0]}</span> : null}
            {hid && !below ? <span className="svt-hid" title={hidT}><Ic n="eyeOff" s={12} /><span className="tx">{hid}</span></span> : null}
          </button>
          {cols.map((c) => <Cell key={c.k} c={c} r={r} tree={tree} total={total} view={view} off={off} busy={busy} />)}
        </div>
      </div>
      {below ? <div className="svt-hidl" title={hidT}><Ic n="eyeOff" s={12} />{hid}</div> : null}
    </>
  );
});

export function TreeBody({ rows, tree, cols, sel, total, view, off, narrow, rowH: rh, width, minWidth, hxRef, onSelect, onToggle, found, empty, keep, busy }) {
  const ref = useRef(null); const [end, setEnd] = useState(true); const [wide, setWide] = useState(0); const [lim, setLim] = useState(0); const [win, setWin] = useState({ top: 0, h: 600 });
  const big = rows.length > WINDOW; // 옆으로 미는 중에도 남는 이름 칸 — 보이는 폭의 52% 까지만(그보다 넓으면 맨 오른쪽의 수를 덮는다). wide = 옆으로 넘칠 때의 보이는 폭(아니면 0)
  const cap = wide ? Math.round(wide * .52) : 0; const free = Math.max(minWidth, Math.min(width || 0, 1344) - 14) - widthOf(cols) - 18 - GAP - 28; const room = cap ? Math.min(free, cap) : free;
  const measure = useCallback(() => {
    const el = ref.current; if (!el) return;
    if (hxRef.current) hxRef.current.scrollLeft = el.scrollLeft; const over = el.scrollWidth > el.clientWidth + 1; for (const x of [el, hxRef.current]) x?.style.setProperty('--sx', `${over ? Math.round(el.scrollLeft) : 0}px`);
    setEnd(el.scrollHeight - el.scrollTop - el.clientHeight < 8); setWide(over ? el.clientWidth : 0); setLim(over ? el.scrollWidth - el.clientWidth : 0); hxRef.current?.classList.toggle('svt-hs', over);
    if (big) setWin((w) => (Math.abs(w.top - el.scrollTop) < rh * 4 && w.h === el.clientHeight ? w : { top: el.scrollTop, h: el.clientHeight }));
  }, [big, rh, hxRef]);
  useLayoutEffect(() => { measure(); });
  const edge = cap ? nameEdge(cols, minWidth, narrow, cap, lim) : null; const edgeW = edge ? `${edge.w}px` : '0px'; const edgeE = edge ? `${edge.end}px` : '0px';
  useLayoutEffect(() => { const s = hxRef.current?.style; s?.setProperty('--nw', edgeW); s?.setProperty('--ne', edgeE); }, [edgeW, edgeE, hxRef]);
  useEffect(() => {
    const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect();
  }, [measure]);
  // 고르면 아래 칸이 열려 이 칸이 낮아진다 — 고른 줄이 그 밑으로 숨지 않게 칸 안에서만 맞춘다(쪽은 움직이지 않는다)
  //   순서를 바꿔 고른 줄이 멀리 갔을 때도 따라간다. 줄이 많아 아직 그려지지 않은 줄이면 계산한 자리로 먼저 간다
  const at = useRef(-1); at.current = keep ? rows.findIndex((r) => r.n.id === sel) : -1;
  useLayoutEffect(() => {
    const el = ref.current; if (!el || at.current < 0) return; const row = el.querySelector('.svt-row.sel');
    if (!row) { el.scrollTop = Math.max(0, at.current * rh - el.clientHeight / 2); return; }
    const a = el.getBoundingClientRect(); const b = row.getBoundingClientRect(); const low = b.bottom - (a.bottom - 28);
    if (low > 0) el.scrollTop += low; else if (b.top < a.top + 4) el.scrollTop -= a.top + 4 - b.top;
  }, [keep, rh]);
  let list = rows; let before = 0; let after = 0;
  if (big) {   // 좁은 화면의 '뺀 폴더' 줄(뿌리마다 15px)은 어림에서 뺀다 — 위아래로 넉넉히(16줄) 더 그려 빈 곳이 보이지 않는다
    const from = Math.max(0, Math.floor(win.top / rh) - 16); const to = Math.min(rows.length, Math.ceil((win.top + win.h) / rh) + 16);
    list = rows.slice(from, to); before = from * rh; after = (rows.length - to) * rh;
  }
  return (
    <div className="svt-box">
      <div ref={ref} className={`svt-sc svt-tree${wide ? ' svt-hs' : ''}`} style={edge ? { '--ne': edgeE, '--nw': edgeW } : undefined} tabIndex={0} role="region" aria-label="서비스 트리" onScroll={measure}>
        <div style={{ minWidth, paddingTop: before || undefined, paddingBottom: after || undefined }}>
          {list.map((r) => <Row key={r.n.id} r={r} sel={sel === r.n.id} cols={cols} tree={tree} total={total} view={view} off={off} narrow={narrow} rh={rh} room={room} onSelect={onSelect} onToggle={onToggle} dev={found?.dev.get(r.n.id)} busy={busy} />)}
          {!rows.length ? <div className="svt-none">{empty}</div> : null}
        </div>
      </div>
      {end ? null : <div className={`svt-fade${wide ? ' up' : ''}`} aria-hidden="true" />}
    </div>
  );
}

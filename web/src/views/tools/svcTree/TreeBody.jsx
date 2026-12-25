/**
 * 왼쪽 칸 — **한 트리**(시안 docs/design/svc-inventory-tree · 2026-12-25 컨펌). 묶음 머리 둘(서비스별 · 법인별) 아래에 서비스 줄과 법인 › vCenter › 폴더 줄을 함께 두고, 찾는 동안에는 찾은 것을 그 자리에 보인다.
 *   줄은 이름과 수 하나(알약)만. 머리의 글을 누르면 그 묶음의 전체 보기 · 화살표는 접기와 펴기만 한다. 머리 두 줄은 스크롤해도 붙어 있다(svcTreeSplit.css .svp-ln.gh).
 *   줄이 아주 많을 때(WINDOW 넘음)는 보이는 곳만 그린다 — 줄마다의 높이는 종류로 정해져 있어 자리를 계산으로 안다(rowTops). 붙어 있어야 하는 머리는 늘 그린다(pins).
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Ic } from './icons.jsx';
import { int, countOf, sumOf, statOf, STATE_TEXT } from './svcTreeText.js';
import { rowTitle, placesText } from './svcTreeSplit.js';
import { markParts } from './svcSetText.js';

const WINDOW = 400;
/** 줄 높이(px) — svcTreeSplit.css 의 .svp-r · .svp-r.fr · .svp-gt · .svp-r.gh · .svp-ln.g2 의 위 틈 · .svp-en 과 같다. */
export const HEIGHT = Object.freeze({ row: 32, find: 46, title: 30, head: 34, gap: 2, note: 46 });
/** 들여쓰기 한 단(px) — 시안 21. 폴더가 아주 깊으면 이름이 사라지지 않게 단을 줄인다(모든 단을 더해 130px 까지). */
export const stepOf = (depth) => (depth > 6 ? Math.max(2, Math.min(21, Math.floor(1300 / depth) / 10)) : 21);
/** 줄마다 시작하는 자리(px) — 길이 = 줄 수 + 1, 마지막 = 전체 높이. */
export function rowTops(heights) { const at = new Array(heights.length + 1); let y = 0; heights.forEach((h, i) => { at[i] = y; y += h; }); at[heights.length] = y; return at; }
/** 그릴 줄의 구간 [from, to) — 보이는 곳의 위아래로 16줄씩 더. */
export function windowOf(tops, top, h, more = 16) {
  const n = tops.length - 1; const idx = (y) => { let a = 0; let b = n; while (a < b) { const m = (a + b + 1) >> 1; if (tops[m] <= y) a = m; else b = m - 1; } return a; };
  return [Math.max(0, idx(top) - more), Math.min(n, idx(top + h) + 1 + more)];
}

const NONE = Object.freeze([]); const FREE = Object.freeze([0, 0]);
/**
 * 스크롤하는 목록 — items 의 줄마다 heights 의 높이. at = 고른 줄의 순번(없으면 -1) · keep 이 바뀌면 그 줄이 보이게 맞춘다(칸 안에서만 — 쪽은 움직이지 않는다) · scope 가 바뀌면 다른 목록이라 맨 위부터.
 *   pins = 늘 그리는 줄의 순번(오름차순 — 붙는 머리) · under(순번) = 그 줄을 가릴 수 있는 붙은 머리의 높이 [위, 아래](줄 자신이 붙는 머리면 null — 늘 보인다).
 */
function List({ items, heights, at, keep, scope, label, step, empty, render, pins = NONE, under = null }) {
  const ref = useRef(null); const [win, setWin] = useState({ top: 0, h: 800 }); const big = items.length > WINDOW; const tops = useMemo(() => rowTops(heights), [heights]);
  const measure = useCallback(() => {
    const el = ref.current; if (!el || !big) return;
    // 새 값은 여기서 한 번만 만든다 — 갱신 함수 안에서 만들면, 스크롤(늦게 처리되는 갱신)이 밀려 있는 동안 펴기(먼저 처리되는 갱신)를 할 때 React 가 갱신을 처음부터 다시 셈할 때마다 다른 값이 되어 그리기 → 재기가 끝없이 되풀이된다(화면이 오류로 바뀐다)
    const next = { top: el.scrollTop, h: el.clientHeight }; setWin((w) => (Math.abs(w.top - next.top) < HEIGHT.row * 4 && w.h === next.h ? w : next));
  }, [big]);
  useLayoutEffect(() => { measure(); });
  useEffect(() => { const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return undefined; const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect(); }, [measure]);
  const now = useRef(null); now.current = { at, tops, heights, under }; const was = useRef(scope);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return; if (was.current !== scope) { was.current = scope; el.scrollTop = 0; } const n = now.current; if (n.at < 0) return;
    const hid = n.under ? n.under(n.at) : FREE; if (!hid) return;
    const y = n.tops[n.at] + 6; const b = y + n.heights[n.at];   // 6 = 목록의 위 여백
    if (y < el.scrollTop + 4 + hid[0] || b > el.scrollTop + el.clientHeight - 4 - hid[1]) el.scrollTop = Math.max(0, y - el.clientHeight / 2);
  }, [keep, scope]);
  let body;
  if (big) {
    // 보이는 구간과 붙는 머리만 그리고, 그 사이는 같은 높이의 빈 칸으로 채운다 — 머리의 제자리가 그대로라 붙는 자리도 그대로다
    const [from, to] = windowOf(tops, win.top, win.h); const idx = [...pins.filter((i) => i < from), ...Array.from({ length: to - from }, (_, i) => from + i), ...pins.filter((i) => i >= to)];
    body = []; let end = 0; const fill = (k, px) => { if (px > 0) body.push(<div key={`fill${k}`} aria-hidden="true" style={{ height: px }} />); };
    for (const i of idx) { fill(i, tops[i] - tops[end]); body.push(render(items[i], i)); end = i + 1; } fill('end', tops[items.length] - tops[end]);
  } else body = items.map((x, i) => render(x, i));
  return (
    <div ref={ref} className="svp-sc svp-ls" style={step ? { '--st': `${step}px` } : undefined} tabIndex={0} role="region" aria-label={label} onScroll={measure}>
      <div>{body}{items.length ? null : <div className="svp-no">{empty}</div>}</div>
    </div>
  );
}

/** 줄의 수 — 알약. 읽지 못한 줄은 알약 없이 '—', 일부만 읽은 수는 점선 알약(까닭은 마우스 글). */
const Count = ({ off, n, part = '' }) => (off ? <span className="svp-ds">—</span> : <span className={`svp-vn${part ? ' pt' : ''}`} title={part || undefined}>{n}</span>);

const TreeRow = React.memo(function TreeRow({ r, sel, view, off, onSelect, onToggle }) {
  const { n } = r; const cp = !!n.corp; const warn = n.corp ? n.corp.short : n.root && n.off ? STATE_TEXT[n.off] || '읽지 못함' : ''; const count = n.root && !n.corp ? sumOf(n.root, view, off) : countOf(r.st, view);
  return (
    <div className="svp-ln">
      <i className="g0" aria-hidden="true" />{Array.from({ length: n.d }, (_, i) => <i key={i} aria-hidden="true" />)}
      <div className={`svp-r${cp ? ' cpr' : ''}${sel ? ' sel' : ''}`} onClick={() => onSelect(n.id)}>
        {r.kids > 0 ? <button type="button" className="tw" aria-label={`${n.n} ${r.open ? '접기' : '펴기'}`} aria-expanded={r.open} onClick={(e) => { e.stopPropagation(); onToggle(n.id); }}><Ic n={r.open ? 'chev' : 'chevR'} s={12} w={2.4} /></button> : <span className="tw" />}
        {cp ? <span className="svp-sq" aria-hidden="true" style={{ background: n.color }} /> : <span className="svp-fo"><Ic n={n.root ? 'net' : 'folderL'} w={1.8} /></span>}
        <button type="button" className="nm" aria-current={sel ? 'true' : undefined} title={rowTitle(n, view)}>{n.n}{n.dc ? <span className="u">{n.dc}</span> : null}{n.lv ? <span className="svp-vh"> · {n.lv}단계</span> : null}</button>
        {warn ? <span className="w">{warn}</span> : null}<Count off={n.off} n={int(count)} />
      </div>
    </div>
  );
});
/** 서비스 줄(이름이 같은 폴더를 모음). 한 법인을 고른 동안에는 있는 곳이 하나뿐이라 '법인 N' 을 적지 않는다. 일부만 읽지 못한 서비스는 글 대신 수를 점선 알약으로 둔다(글을 적으면 이름이 잘린다 — 까닭은 마우스 글 · 오른쪽 제목). */
const SvcRow = React.memo(function SvcRow({ r, sel, word, one, view, off, onSvc }) {
  return (
    <div className="svp-ln">
      <i className="g0" aria-hidden="true" />
      <div className={`svp-r sv${sel ? ' sel' : ''}`} onClick={() => onSvc(r.id)}>
        <span className="svp-sq" aria-hidden="true" style={{ background: r.color }} />
        <button type="button" className="nm" aria-current={sel ? 'true' : undefined} title={r.n}>{r.n}</button>
        {r.off && r.lost ? <span className="w" title={r.lost}>{r.lost}</span> : null}
        {one ? null : <span className="svp-co" title={`${placesText(r, word)}에 있습니다`}>{r.places ? `${word} ${int(r.places)}` : '미지정'}</span>}
        <Count off={r.off} n={int(countOf(statOf(r.s, { view, off }), view))} part={r.lost && !r.off ? `${r.lost} — 그 몫은 이 수에 들어 있지 않습니다` : ''} />
      </div>
    </div>
  );
});
/** 묶음 머리 — 글을 누르면 그 묶음의 전체 보기, 화살표는 접기와 펴기만. nth = 몇 번째 머리인가(붙는 자리가 다르다). */
function HeadRow({ h, nth, open, sel, onHead, onFold }) {
  return (
    <div className={`svp-ln gh g${nth}`}>
      <div className={`svp-r gh${sel ? ' sel' : ''}`} onClick={() => onHead(h.id)}>
        <button type="button" className="tw" aria-label={`${h.name} ${open ? '접기' : '펴기'}`} aria-expanded={open} onClick={(e) => { e.stopPropagation(); onFold(h.id); }}><Ic n={open ? 'chev' : 'chevR'} s={12} w={2.4} /></button>
        <span className="svp-gi"><Ic n={h.icon} s={15} w={1.8} /></span>
        <button type="button" className="nm" aria-current={sel ? 'true' : undefined} title={h.title}>{h.name}</button>
        <span className="cx">{h.side}</span>
      </div>
    </div>
  );
}

/** 묶음이 비었을 때 그 머리 아래에 적는 글. */
export const GROUP_EMPTY = Object.freeze({ svc: '이름이 같은 폴더를 모을 서비스가 없습니다', corp: '아직 가져온 폴더가 없습니다' });
/**
 * 한 트리에 그릴 줄 — 머리(head) · 서비스 줄(svc) · 트리 줄(row) · 빈 글(note). heads = groupHeads() · open = 편 묶음의 id 들 · rows = visibleRows.
 *   key 는 고른 줄을 가리키는 열쇠(pickKey)와 같은 꼴이다. pins = 머리의 순번(늘 그린다).
 */
export function navItems({ heads, open, svcs, rows }) {
  const items = []; const heights = []; const pins = [];
  for (const h of heads) {
    const on = open.includes(h.id); pins.push(items.length); items.push({ key: `h:${h.id}`, head: h, open: on, nth: pins.length }); heights.push(HEIGHT.head + (pins.length > 1 ? HEIGHT.gap : 0)); if (!on) continue;
    const list = h.id === 'svc' ? (svcs?.rows || []).map((r) => ({ key: `s:${r.id}`, svc: r })) : rows.map((r) => ({ key: `n:${r.n.id}`, row: r }));
    if (list.length) for (const x of list) { items.push(x); heights.push(HEIGHT.row); } else { items.push({ key: `e:${h.id}`, note: GROUP_EMPTY[h.id] }); heights.push(HEIGHT.note); }
  }
  return { items, heights, pins };
}
/** 한 트리 — 서비스별 · 법인별 묶음. pick = 고른 줄의 열쇠(svcTreeSplit.js pickKey). */
export function NavTree({ heads, open, svcs, rows, pick, view, off, scope, keep, onHead, onFold, onSvc, onSelect, onToggle }) {
  const { items, heights, pins } = useMemo(() => navItems({ heads, open, svcs, rows }), [heads, open, svcs, rows]); const depth = useMemo(() => rows.reduce((m, r) => Math.max(m, r.n.d), 0), [rows]);
  // 고른 줄을 가릴 수 있는 것 — 그 위의 머리들(위에 붙는다)과 그 아래의 머리(바닥에 붙는다)
  const under = useCallback((i) => (items[i].head ? null : [pins.filter((p) => p < i).length * HEIGHT.head, pins.some((p) => p > i) ? HEIGHT.head : 0]), [items, pins]);
  return (
    <List items={items} heights={heights} pins={pins} under={under} at={items.findIndex((x) => x.key === pick)} keep={keep} scope={scope} label="탐색" step={stepOf(depth)} empty="" render={(x) => (
      x.head ? <HeadRow key={x.key} h={x.head} nth={x.nth} open={x.open} sel={x.key === pick} onHead={onHead} onFold={onFold} />
        : x.svc ? <SvcRow key={x.key} r={x.svc} sel={x.key === pick} word={svcs.word} one={!!svcs.cur} view={view} off={off} onSvc={onSvc} />
          : x.row ? <TreeRow key={x.key} r={x.row} sel={x.key === pick} view={view} off={off} onSelect={onSelect} onToggle={onToggle} />
            : <div key={x.key} className="svp-en" title={x.note}>{x.note}</div>)} />
  );
}

const Marked = ({ text, word }) => markParts(text, [word]).map(([s, on], i) => (on ? <mark key={i}>{s}</mark> : <React.Fragment key={i}>{s}</React.Fragment>));
/** 찾은 것 — 서비스 묶음 · 폴더 묶음 · 장비 묶음 순(시안 SplitFind · svc-inventory-tree 상태 ⑧). 장비를 누르면 그 장비가 든 폴더로, 서비스를 누르면 그 서비스로 간다. pick = 고른 줄의 열쇠. */
export function FoundList({ found, word, pick, dev, keep, empty, onPick }) {
  const { items } = found; const heights = useMemo(() => items.map((x) => (x.h || x.more ? HEIGHT.title : HEIGHT.find)), [items]); const isSel = (x) => !x.h && !x.more && (dev ? x.dev === dev : !x.dev && (x.svc != null ? pick === `s:${x.svc}` : pick === `n:${x.id}`));
  return (
    <List items={items} heights={heights} at={items.findIndex(isSel)} keep={keep} scope={word} label="찾은 것" empty={empty} render={(x, i) => {
      if (x.h) return <div key={`h${i}`} className="svp-gt">{x.h}</div>; if (x.more) return <div key="more" className="svp-gt m">{x.more}</div>; const on = isSel(x);
      return (
        <div key={x.dev ? `d${x.dev}` : x.svc != null ? `s${x.svc}` : `f${x.id}`} className={`svp-r fr${on ? ' sel' : ''}`} onClick={() => onPick(x)}>
          <span className="svp-fo"><Ic n={x.icon} w={1.8} /></span>
          <button type="button" className="nm" aria-current={on ? 'true' : undefined} title={[x.n, x.path].filter(Boolean).join('\n')}><span><Marked text={x.n} word={word} /></span><span>{x.path || (x.dev ? '이 장비가 든 폴더를 찾지 못했습니다' : 'vCenter')}</span></button>
          {x.ct != null ? <Count off={x.ct === '—'} n={x.ct} part={x.part} /> : null}
        </div>
      );
    }} />
  );
}

/** 칸의 머리글 — [왼쪽 글, 오른쪽 글]. 무엇이 든 트리인지는 묶음 머리가 말한다. */
export function paneHead({ word, found, view }) {
  if (word) return [`찾은 것${found?.items.length ? ` ${int(found.n)}` : ''}`, '지우면 트리로 돌아갑니다'];
  return ['탐색', view === 'bm' ? '물리 서버' : 'VM'];
}

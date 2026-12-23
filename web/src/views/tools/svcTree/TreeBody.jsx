/**
 * 왼쪽 칸(시안 SplitAll · SplitFolder · SplitFind · SplitSvcAll · SplitNarrowTree — 결정 62 ~ 66 · 81) — 이름과 수 하나만. 법인별이면 법인 › vCenter › 폴더, 서비스별이면 서비스 목록, 찾는 동안에는 찾은 것.
 *   줄이 아주 많을 때(WINDOW 넘음)는 보이는 곳만 그린다 — 줄마다의 높이는 종류로 정해져 있어 자리를 계산으로 안다(rowTops).
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Ic } from './icons.jsx';
import { int, countOf, sumOf, statOf, STATE_TEXT } from './svcTreeText.js';
import { rowTitle, placesText } from './svcTreeSplit.js';
import { markParts } from './svcSetText.js';

const WINDOW = 400;
/** 줄 높이(px) — svcTreeSplit.css 의 .svp-r · .svp-r.fr · .svp-gt 와 같다. */
export const HEIGHT = Object.freeze({ row: 32, find: 46, title: 30 });
/** 들여쓰기 한 단(px) — 시안 21. 폴더가 아주 깊으면 이름이 사라지지 않게 단을 줄인다(모든 단을 더해 130px 까지). */
export const stepOf = (depth) => (depth > 6 ? Math.max(2, Math.min(21, Math.floor(1300 / depth) / 10)) : 21);
/** 줄마다 시작하는 자리(px) — 길이 = 줄 수 + 1, 마지막 = 전체 높이. */
export function rowTops(heights) { const at = new Array(heights.length + 1); let y = 0; heights.forEach((h, i) => { at[i] = y; y += h; }); at[heights.length] = y; return at; }
/** 그릴 줄의 구간 [from, to) — 보이는 곳의 위아래로 16줄씩 더. */
export function windowOf(tops, top, h, more = 16) {
  const n = tops.length - 1; const idx = (y) => { let a = 0; let b = n; while (a < b) { const m = (a + b + 1) >> 1; if (tops[m] <= y) a = m; else b = m - 1; } return a; };
  return [Math.max(0, idx(top) - more), Math.min(n, idx(top + h) + 1 + more)];
}

/** 스크롤하는 목록 — items 의 줄마다 heights 의 높이. at = 고른 줄의 순번(없으면 -1) · keep 이 바뀌면 그 줄이 보이게 맞춘다(칸 안에서만 — 쪽은 움직이지 않는다) · scope 가 바뀌면 다른 목록이라 맨 위부터. */
function List({ items, heights, at, keep, scope, label, step, empty, render }) {
  const ref = useRef(null); const [win, setWin] = useState({ top: 0, h: 800 }); const big = items.length > WINDOW; const tops = useMemo(() => rowTops(heights), [heights]);
  const measure = useCallback(() => {
    const el = ref.current; if (!el || !big) return;
    // 새 값은 여기서 한 번만 만든다 — 갱신 함수 안에서 만들면, 스크롤(늦게 처리되는 갱신)이 밀려 있는 동안 펴기(먼저 처리되는 갱신)를 할 때 React 가 갱신을 처음부터 다시 셈할 때마다 다른 값이 되어 그리기 → 재기가 끝없이 되풀이된다(화면이 오류로 바뀐다)
    const next = { top: el.scrollTop, h: el.clientHeight }; setWin((w) => (Math.abs(w.top - next.top) < HEIGHT.row * 4 && w.h === next.h ? w : next));
  }, [big]);
  useLayoutEffect(() => { measure(); });
  useEffect(() => { const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return undefined; const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect(); }, [measure]);
  const now = useRef(null); now.current = { at, tops, heights }; const was = useRef(scope);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return; if (was.current !== scope) { was.current = scope; el.scrollTop = 0; } const n = now.current; if (n.at < 0) return;
    const y = n.tops[n.at] + 6; const b = y + n.heights[n.at];   // 6 = 목록의 위 여백
    if (y < el.scrollTop + 4 || b > el.scrollTop + el.clientHeight - 4) el.scrollTop = Math.max(0, y - el.clientHeight / 2);
  }, [keep, scope]);
  let from = 0; let to = items.length; if (big) [from, to] = windowOf(tops, win.top, win.h);
  return (
    <div ref={ref} className="svp-sc svp-ls" style={step ? { '--st': `${step}px` } : undefined} tabIndex={0} role="region" aria-label={label} onScroll={measure}>
      <div style={big ? { paddingTop: tops[from] || undefined, paddingBottom: tops[items.length] - tops[to] || undefined } : undefined}>{items.slice(from, to).map((x, i) => render(x, from + i))}{items.length ? null : <div className="svp-no">{empty}</div>}</div>
    </div>
  );
}

const TreeRow = React.memo(function TreeRow({ r, sel, view, off, onSelect, onToggle }) {
  const { n } = r; const cp = !!n.corp; const warn = n.corp ? n.corp.short : n.root && n.off ? STATE_TEXT[n.off] || '읽지 못함' : ''; const count = n.root && !n.corp ? sumOf(n.root, view, off) : countOf(r.st, view);
  return (
    <div className="svp-ln">
      {Array.from({ length: n.d }, (_, i) => <i key={i} aria-hidden="true" />)}
      <div className={`svp-r${cp ? ' cpr' : ''}${sel ? ' sel' : ''}`} onClick={() => onSelect(n.id)}>
        {r.kids > 0 ? <button type="button" className="tw" aria-label={`${n.n} ${r.open ? '접기' : '펴기'}`} aria-expanded={r.open} onClick={(e) => { e.stopPropagation(); onToggle(n.id); }}><Ic n={r.open ? 'chev' : 'chevR'} s={12} w={2.4} /></button> : <span className="tw" />}
        {cp ? <span className="svp-sq" aria-hidden="true" style={{ background: n.color }} /> : <span className="svp-fo"><Ic n={n.root ? 'net' : 'folderL'} w={1.8} /></span>}
        <button type="button" className="nm" aria-current={sel ? 'true' : undefined} title={rowTitle(n, view)}>{n.n}{n.dc ? <span className="u">{n.dc}</span> : null}{n.lv ? <span className="svp-vh"> · {n.lv}단계</span> : null}</button>
        {warn ? <span className="w">{warn}</span> : null}<span className="ct">{n.off ? '—' : int(count)}</span>
      </div>
    </div>
  );
});
/** 법인 › vCenter › 폴더. rows = visibleRows(펼친 줄만). */
export function TreeList({ rows, sel, view, off, scope, keep, empty, onSelect, onToggle }) {
  const heights = useMemo(() => rows.map(() => HEIGHT.row), [rows]); const depth = useMemo(() => rows.reduce((m, r) => Math.max(m, r.n.d), 0), [rows]);
  return <List items={rows} heights={heights} at={rows.findIndex((r) => r.n.id === sel)} keep={keep} scope={scope} label="폴더 구조" step={stepOf(depth)} empty={empty} render={(r) => <TreeRow key={r.n.id} r={r} sel={sel === r.n.id} view={view} off={off} onSelect={onSelect} onToggle={onToggle} />} />;
}

/** 서비스 목록(서비스별 — 이름이 같은 폴더를 모음). 한 법인을 고른 동안에는 있는 곳이 하나뿐이라 '법인 N' 을 적지 않는다. 일부만 읽지 못한 서비스는 글 대신 수를 점선으로 둔다(글을 적으면 이름이 잘린다 — 까닭은 마우스 글 · 오른쪽 제목). */
export function ServiceList({ svcs, sel, view, off, scope, keep, empty, onSelect }) {
  const heights = useMemo(() => svcs.rows.map(() => HEIGHT.row), [svcs]);
  return (
    <List items={svcs.rows} heights={heights} at={svcs.rows.findIndex((r) => r.id === sel)} keep={keep} scope={scope} label="서비스 목록" empty={empty} render={(r) => (
      <div key={r.id} className={`svp-r sv${r.id === sel ? ' sel' : ''}`} onClick={() => onSelect(r.id)}>
        <span className="svp-sq" aria-hidden="true" style={{ background: r.color }} />
        <button type="button" className="nm" aria-current={r.id === sel ? 'true' : undefined} title={r.n}>{r.n}</button>
        {r.off && r.lost ? <span className="w" title={r.lost}>{r.lost}</span> : null}
        {svcs.cur ? null : <span className="ct co" title={`${placesText(r, svcs.word)}에 있습니다`}>{r.places ? `${svcs.word} ${int(r.places)}` : '미지정'}</span>}
        <span className="ct" title={r.lost && !r.off ? `${r.lost} — 그 몫은 이 수에 들어 있지 않습니다` : undefined}>{r.off ? '—' : r.lost ? <span className="svp-pt" style={{ font: 'inherit', color: 'inherit', margin: 0 }}>{int(countOf(statOf(r.s, { view, off }), view))}</span> : int(countOf(statOf(r.s, { view, off }), view))}</span>
      </div>)} />
  );
}

const Marked = ({ text, word }) => markParts(text, [word]).map(([s, on], i) => (on ? <mark key={i}>{s}</mark> : <React.Fragment key={i}>{s}</React.Fragment>));
/** 찾은 것 — 폴더 묶음 다음에 장비 묶음(시안 SplitFind). 장비를 누르면 그 장비가 든 폴더로 간다. */
export function FoundList({ found, word, sel, dev, keep, empty, onPick }) {
  const { items } = found; const heights = useMemo(() => items.map((x) => (x.h || x.more ? HEIGHT.title : HEIGHT.find)), [items]); const isSel = (x) => !x.h && !x.more && (dev ? x.dev === dev : !x.dev && x.id === sel);
  return (
    <List items={items} heights={heights} at={items.findIndex(isSel)} keep={keep} scope={word} label="찾은 것" empty={empty} render={(x, i) => {
      if (x.h) return <div key={`h${i}`} className="svp-gt">{x.h}</div>; if (x.more) return <div key="more" className="svp-gt m">{x.more}</div>; const on = isSel(x);
      return (
        <div key={x.dev ? `d${x.dev}` : `f${x.id}`} className={`svp-r fr${on ? ' sel' : ''}`} onClick={() => onPick(x)}>
          <span className="svp-fo"><Ic n={x.icon} w={1.8} /></span>
          <button type="button" className="nm" aria-current={on ? 'true' : undefined} title={[x.n, x.path].filter(Boolean).join('\n')}><span><Marked text={x.n} word={word} /></span><span>{x.path || (x.dev ? '이 장비가 든 폴더를 찾지 못했습니다' : 'vCenter')}</span></button>
          {x.ct != null ? <span className="ct">{x.ct}</span> : null}
        </div>
      );
    }} />
  );
}

/** 칸의 머리글 — [왼쪽 글, 오른쪽 글]. */
export function paneHead({ by, word, found, lay, svcs, view }) {
  if (word) return [`찾은 것${found?.items.length ? ` ${int(found.n)}` : ''}`, by === 'svc' ? '지우면 서비스 목록으로 돌아갑니다' : '지우면 폴더 구조로 돌아갑니다'];
  const n = view === 'bm' ? '물리 서버' : 'VM'; if (by === 'svc' && svcs) return ['서비스 — 이름이 같은 폴더를 모음', n]; return [lay.tree ? '법인 · vCenter · 폴더' : 'vCenter · 폴더', n];
}

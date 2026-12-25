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

const NONE = Object.freeze([]); const FREE = Object.freeze([0, 0]); const PAD = 6;   // PAD = 목록의 위 여백(.svp-ls)
/** 누르는 순간 붙은 머리 바로 아래에 보이던 첫 줄(머리가 아닌 것)의 순번 — 그 줄의 아래 끝이 위에 붙은 머리들 밑으로 나와 있다. 없으면 -1. */
export function anchorOf({ items, tops, heights, top }) {
  let cover = 0;
  for (let i = 0; i < items.length; i += 1) { if (items[i].head) cover += HEIGHT.head; else if (PAD + tops[i] + heights[i] - top > cover) return i; }
  return -1;
}
/**
 * 묶음 머리를 누른 뒤(글 · 화살표)의 스크롤 자리 — 옮길 까닭이 없으면 null. 머리는 늘 붙어 보이지만 그 묶음의 줄은 화면 밖일 수 있다(법인 쪽을 깊이 내려가 있을 때의 '서비스별' · 바닥에 붙은 '법인별').
 *   ① 방금 폈다(open · was 아님): 그 묶음의 **첫 줄**이 온전히 보이지 않으면 머리가 제자리(위의 머리들 바로 아래)에 오게 — 편 것이 처음부터 보인다(그 자리에 우연히 온 가운데 줄이 아니라).
 *   ② 펴 있던 묶음의 글을 눌렀다(open · was): 그 묶음의 줄이 한 줄도 보이지 않을 때만 ① 의 자리로 — 보고 있는 묶음의 머리를 눌렀다고 보던 자리를 잃지 않는다.
 *   ③ 방금 접었다: 누르는 순간 보던 줄(before — anchorOf)이 남아 있으면 그 줄이 **같은 자리**에 있게(위의 묶음이 접혀 줄어든 만큼 뺀다), 사라졌으면(접은 묶음의 줄) 그 머리의 제자리로.
 *   at = 머리의 순번(pins 의 하나) · top · h = 지금 스크롤 자리와 칸의 높이 · before = 누르는 순간의 { items, tops, heights, top }(접을 때만 쓴다 — 접으면 목록이 줄어 scrollTop 이 먼저 잘린다).
 */
export function jumpTop({ items, tops, heights, pins, at, open, was = false, top, h, before = null }) {
  const nth = pins.indexOf(at); if (nth < 0) return null;
  const stick = nth * HEIGHT.head; const y = PAD + tops[at] + heights[at] - HEIGHT.head; const want = nth ? Math.max(0, y - stick) : 0;   // y = 머리의 제자리(위 틈 아래)
  const next = nth + 1 < pins.length; const low = top + h - (next ? HEIGHT.head : 0);   // low = 바닥에 붙는 머리의 위
  if (!open) {
    if (!before) return null; const a = anchorOf(before); if (a < 0) return null;
    const key = before.items[a].key; const j = items.findIndex((x) => x.key === key); if (j < 0) return want;
    const to = Math.max(0, tops[j] - before.tops[a] + before.top); return to === top ? null : to;
  }
  const from = y + HEIGHT.head; const end = PAD + tops[next ? pins[nth + 1] : heights.length];   // [from, end) = 그 묶음의 줄
  if (!was) return y - top >= stick && from + Math.min(heights[at + 1] ?? 0, end - from) <= low ? null : want;
  const seen = Math.min(end, low) - Math.max(from, top + stick + HEIGHT.head);
  return seen >= Math.min(HEIGHT.row, end - from) ? null : want;
}
/** 그 줄이 칸에 온전히 보이는가 — y · b = 줄의 위 · 아래(목록 안의 자리) · top · h = 스크롤 자리와 칸의 높이 · hid = 붙은 머리가 가리는 높이 [위, 아래]. 고른 줄 맞춤(keep)과 '보고 있었는가'(watchStep)가 이 판정 하나를 쓴다. */
export const rowSeen = ({ y, b, top, h, hid = FREE }) => !(y < top + 4 + hid[0] || b > top + h - 4 - hid[1]);
/** 보고 있는가의 처음 값 — 아무것도 보고 있지 않다. */
export const WATCH0 = Object.freeze({ on: false, want: false, gen: undefined, trail: undefined, there: false });
/**
 * 고른 줄을 사람이 **보고 있었는가** — 그릴 때마다(자리를 옮기는 효과들 뒤에) 한 번 판정한다. 자료가 바뀌어 그 줄이 밀려났을 때 '보고 있었으면 다시 보이게 · 딴 데를 보고 있었으면 그대로' 를 가른다.
 *   w = 바로 앞 그리기의 { on(보고 있었다), gen, trail, there } · now = { there(그 줄이 목록에 있다 — 머리가 아니다), seen(지금 온전히 보인다 rowSeen), gen(자료의 정체), trail(길 장부 nav.path) }.
 *   show = 지금 그 줄이 보이게 맞춘다: 보고 있었고 · 지금 안 보이고 · **이번 그리기가 사람이 접고 편 것이 아닐 때만**(길을 폈다 = trail 이 바뀌었다, 또는 자료가 바뀌었고 바로 앞에도 그 줄이 있었다).
 *     사람이 위의 줄을 펴서 밀려난 것은 맞추지 않는다(그 사람은 편 줄을 보려는 것이다). 자료 탓에 숨었다가 **자료만으로** 돌아온 줄도 맞추지 않는다(그 사이 딴 데를 봤을 수 있다 — 숨은 동안의 스크롤은 사람 것인지 알 수 없다).
 *   next.on = 줄이 있으면 지금 보이는가. 없으면: 자료(길) 탓에 숨었거나 앞에도 없었으면 앞의 값 그대로(길이 펴져 곧 돌아올 때 '보고 있었다' 를 알아야 한다) · 사람이 접어 숨겼으면 보고 있지 않다.
 *   사람이 고르면(keep · scope 가 바뀐다 · 목록이 새로 그려진다) on 을 지운 뒤 이 판정을 낸다 — 고른 줄 맞춤은 keep 효과의 일이다(늘 맞춘다).
 *   ★ want = **갚지 못한 맞춤**: keep 효과가 돌 때 그 줄이 아직 목록에 없었다(닫힌 위 줄 밑 — 한 법인만 보다 '전체 법인' 으로 · 설정 · 찾기에서 돌아옴). 길이 펴져(trail 이 바뀐다) 그 줄이 나타난 그리기에서 갚는다.
 *     이것이 없으면 맞출 곳이 하나도 없다: keep 효과는 줄이 없어 그냥 끝나고, 길 펴기는 같은 줄이라 맞춤을 요청하지 않고(pathPlan.show), 보고 있던 것도 아니다(6차 점검 — 고른 줄이 화면 밖에 남았다).
 *     길을 펴서가 아니라 사람이 펴서(또는 자료만으로) 나타난 것이면 갚지 않고 지운다 — 편 사람은 편 줄을 보려는 것이다.
 *     want = { gen } — **그때의 자료에서만 유효하다**: 줄이 없는 채 자료가 바뀌면 지운다. 갚을 길 펴기는 사람이 조작한 바로 뒤(같은 자료)에 온다 — 사람이 접어 둔 위 줄 밑이라 펴지지 않은 빚이 남아 있다가,
 *     한참 뒤 다른 사람이 폴더를 옮겨(새 위 줄 → 장부가 바뀐다) 딴 데를 보던 사람을 끌어가면 안 된다(7차 점검). 같은 자료 안에서는 그대로 둔다(큰 목록의 보이는 구간 재기가 사이에 끼어 다시 그려도).
 */
export function watchStep(w, { there, seen, gen, trail }) {
  const byTrail = w.trail !== trail; const byGen = w.gen !== gen;
  const show = !!there && !seen && ((!!w.want && byTrail) || (w.on && (byTrail || (byGen && w.there))));
  return { show, next: { on: there ? show || !!seen : byTrail || byGen || !w.there ? w.on : false, want: !there && w.want && w.want.gen === gen ? w.want : false, gen, trail, there: !!there } };
}
/**
 * 스크롤하는 목록 — items 의 줄마다 heights 의 높이. at = 고른 줄의 순번(없으면 -1) · keep 이 바뀌면 그 줄이 보이게 맞춘다(칸 안에서만 — 쪽은 움직이지 않는다 · 고른 것이 머리면 그 묶음이 보이게) · scope 가 바뀌면 다른 목록이라 맨 위부터.
 *   pins = 늘 그리는 줄의 순번(오름차순 — 붙는 머리) · under(순번) = 그 줄을 가릴 수 있는 붙은 머리의 높이 [위, 아래](줄 자신이 붙는 머리면 null — 늘 보인다).
 *   jump = { at(머리의 순번), n(누를 때마다 다른 수), open, was(누르기 전에 펴 있었는가) } — n 이 바뀌면 그 머리의 묶음에 맞춘다(jumpTop) · pad = 붙은 머리가 가리는 높이 [위, 아래] — 줄의 단추가 초점을 받을 때 브라우저가 그만큼 비켜 맞춘다(--pt · --pb → css 의 scroll-margin).
 *   gen(자료의 정체) · trail(길 장부) = 자료가 바뀐 그리기를 사람이 접고 편 그리기와 가른다 — 고른 줄을 보고 있었으면 자료가 바뀌어도 계속 보이게 맞춘다(watchStep · 5차 점검).
 *   스크롤 여백(scroll-padding)을 칸에 주지 않는다 — 붙은 머리 자신이 그 여백 안에 있어, 머리에 초점이 가기만 해도 목록이 움직인다(v3.139 점검).
 */
function List({ items, heights, at, keep, scope, label, step, empty, render, pins = NONE, under = null, jump = null, pad = null, gen, trail }) {
  const ref = useRef(null); const [win, setWin] = useState({ top: 0, h: 800 }); const big = items.length > WINDOW; const tops = useMemo(() => rowTops(heights), [heights]);
  const measure = useCallback(() => {
    const el = ref.current; if (!el || !big) return;
    // 새 값은 여기서 한 번만 만든다 — 갱신 함수 안에서 만들면, 스크롤(늦게 처리되는 갱신)이 밀려 있는 동안 펴기(먼저 처리되는 갱신)를 할 때 React 가 갱신을 처음부터 다시 셈할 때마다 다른 값이 되어 그리기 → 재기가 끝없이 되풀이된다(화면이 오류로 바뀐다)
    const next = { top: el.scrollTop, h: el.clientHeight }; setWin((w) => (Math.abs(w.top - next.top) < HEIGHT.row * 4 && w.h === next.h ? w : next));
  }, [big]);
  useEffect(() => { const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return undefined; const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect(); }, [measure]);
  const now = useRef(null); now.current = { at, items, tops, heights, under, pins, jump, gen }; const was = useRef(scope); const jumped = useRef(jump?.n);
  // 누르는 순간의 자리 — 묶음을 접으면 목록이 줄어 scrollTop 이 먼저 잘리므로, 보던 줄을 지키려면 누르기 전의 것을 적어 둔다(키보드로 누른 것도 click 으로 온다)
  const before = useRef(null); const onPress = useCallback(() => { const el = ref.current; const n = now.current; if (el) before.current = { items: n.items, tops: n.tops, heights: n.heights, top: el.scrollTop }; }, []);
  // 고른 줄의 자리와 지금 온전히 보이는가 — 줄이 목록에 없거나 붙는 머리면 null
  const watch = useRef(WATCH0); const rowAt = useCallback(() => { const el = ref.current; const n = now.current; if (!el || n.at < 0) return null; const hid = n.under ? n.under(n.at) : FREE; if (!hid) return null; const y = n.tops[n.at] + PAD; return { y, seen: rowSeen({ y, b: y + n.heights[n.at], top: el.scrollTop, h: el.clientHeight, hid }) }; }, []);
  useLayoutEffect(() => {
    // 사람이 골랐다(또는 범위를 바꿨다 · 목록이 새로 그려졌다) — 앞의 줄을 보고 있었는지는 이제 뜻이 없다(아래 watchStep 이 새로 정한다). 그 줄이 아직 목록에 없으면 맞춤을 갚지 못한 것으로 적어 둔다(want — 지금의 자료에서만 유효하다)
    watch.current = { ...watch.current, on: false, want: now.current.at < 0 ? { gen: now.current.gen } : false };
    const el = ref.current; if (!el) return; if (was.current !== scope) { was.current = scope; el.scrollTop = 0; } const n = now.current; if (n.at < 0) return;
    const hid = n.under ? n.under(n.at) : FREE;
    if (!hid) {   // 고른 것이 붙는 머리다 — 머리는 늘 보이지만, 펴 있는 그 묶음의 줄이 하나도 안 보이면 묶음으로(② 와 같은 규칙). 좁은 화면에서는 머리를 누르면 칸이 닫혀 jump 를 쓸 목록이 없다 — 다시 열 때 여기서 맞춘다
      const to = n.items[n.at + 1] && !n.items[n.at + 1].head ? jumpTop({ items: n.items, tops: n.tops, heights: n.heights, pins: n.pins, at: n.at, open: true, was: true, top: el.scrollTop, h: el.clientHeight }) : null;
      if (to != null) el.scrollTop = to; return;
    }
    const y = n.tops[n.at] + PAD;
    if (!rowSeen({ y, b: y + n.heights[n.at], top: el.scrollTop, h: el.clientHeight, hid })) el.scrollTop = Math.max(0, y - el.clientHeight / 2);
  }, [keep, scope]);
  const jn = jump?.n;
  useLayoutEffect(() => {   // 처음 그릴 때(찾는 글을 지워 돌아온 때 포함)는 옮기지 않는다 — 누른 때만
    const el = ref.current; const n = now.current; if (!el || !n.jump || jumped.current === n.jump.n) return; jumped.current = n.jump.n;
    const to = jumpTop({ items: n.items, tops: n.tops, heights: n.heights, pins: n.pins, at: n.jump.at, open: n.jump.open, was: n.jump.was, top: el.scrollTop, h: el.clientHeight, before: before.current });
    if (to != null) el.scrollTop = to;
  }, [jn]);
  // 보이는 구간은 그릴 때마다, **자리를 옮기는 위의 두 효과 뒤에** 잰다 — 옮긴 그 그리기 안에서 새 자리의 줄을 그린다(스크롤 이벤트를 기다리면 큰 목록이 한 프레임 빈다).
  // 옮기는 곳마다 따로 재게 했더니 한 곳(다른 목록으로 바뀌어 맨 위로)이 빠져 있었다 — 순서 하나로 지킨다(이 효과를 위로 올리지 말 것 · 시험이 같은 그리기 안에서 재는지 본다)
  // 그 앞에서 '보고 있었는가' 를 판정한다(watchStep) — 자료가 바뀌어 보고 있던 고른 줄이 밀려났으면 여기서 다시 보이게 옮긴다(옮긴 것도 아래의 재기가 같은 그리기 안에서 잰다)
  useLayoutEffect(() => {
    const el = ref.current; if (el) { const r = rowAt(); const st = watchStep(watch.current, { there: !!r, seen: r?.seen, gen, trail }); if (st.show) el.scrollTop = Math.max(0, r.y - el.clientHeight / 2); watch.current = st.next; }
    measure();
  });
  // 사람이 스크롤했다 — 고른 줄이 있으면 지금 보이는가로 고친다(없는 동안의 스크롤은 건드리지 않는다: 목록이 줄어 자리가 잘릴 때도 이 이벤트가 온다)
  const onScroll = useCallback(() => { const r = rowAt(); if (r) watch.current = { ...watch.current, on: r.seen }; measure(); }, [rowAt, measure]);
  let body;
  if (big) {
    // 보이는 구간과 붙는 머리만 그리고, 그 사이는 같은 높이의 빈 칸으로 채운다 — 머리의 제자리가 그대로라 붙는 자리도 그대로다
    const [from, to] = windowOf(tops, win.top, win.h); const idx = [...pins.filter((i) => i < from), ...Array.from({ length: to - from }, (_, i) => from + i), ...pins.filter((i) => i >= to)];
    body = []; let end = 0; const fill = (k, px) => { if (px > 0) body.push(<div key={`fill${k}`} aria-hidden="true" style={{ height: px }} />); };
    for (const i of idx) { fill(i, tops[i] - tops[end]); body.push(render(items[i], i)); end = i + 1; } fill('end', tops[items.length] - tops[end]);
  } else body = items.map((x, i) => render(x, i));
  return (
    <div ref={ref} className="svp-sc svp-ls" style={step || pad ? { ...(step ? { '--st': `${step}px` } : null), ...(pad ? { '--pt': `${pad[0]}px`, '--pb': `${pad[1]}px` } : null) } : undefined} tabIndex={0} role="region" aria-label={label} onScroll={onScroll} onClickCapture={onPress}>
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
      <div className={`svp-r${cp ? ' cpr' : ''}${sel ? ' sel' : ''}`} title={rowTitle(n, view)} onClick={() => onSelect(n.id)}>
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
      <div className={`svp-r sv${sel ? ' sel' : ''}`} title={r.n} onClick={() => onSvc(r.id)}>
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
      <div className={`svp-r gh${sel ? ' sel' : ''}`} title={h.title} onClick={() => onHead(h.id)}>
        <button type="button" className="tw" aria-label={`${h.name} ${open ? '접기' : '펴기'}`} aria-expanded={open} onClick={(e) => { e.stopPropagation(); onFold(h.id); }}><Ic n={open ? 'chev' : 'chevR'} s={12} w={2.4} /></button>
        <span className="svp-gi"><Ic n={h.icon} s={15} w={1.8} /></span>
        <button type="button" className="nm" aria-current={sel ? 'true' : undefined} title={h.title}>{h.name}</button>
        <span className="cx">{h.side}</span>
      </div>
    </div>
  );
}

/**
 * 한 트리에 그릴 줄 — 머리(head) · 서비스 줄(svc) · 트리 줄(row) · 빈 글(note). heads = groupHeads() · open = 편 묶음의 id 들 · rows = visibleRows.
 *   key 는 고른 줄을 가리키는 열쇠(pickKey)와 같은 꼴이다. pins = 머리의 순번(늘 그린다).
 */
export function navItems({ heads, open, svcs, rows }) {
  const items = []; const heights = []; const pins = [];
  for (const h of heads) {
    const on = open.includes(h.id); pins.push(items.length); items.push({ key: `h:${h.id}`, head: h, open: on, nth: pins.length }); heights.push(HEIGHT.head + (pins.length > 1 ? HEIGHT.gap : 0)); if (!on) continue;
    const list = h.id === 'svc' ? (svcs?.rows || []).map((r) => ({ key: `s:${r.id}`, svc: r })) : rows.map((r) => ({ key: `n:${r.n.id}`, row: r }));
    if (list.length) for (const x of list) { items.push(x); heights.push(HEIGHT.row); } else { items.push({ key: `e:${h.id}`, note: h.empty }); heights.push(HEIGHT.note); }
  }
  return { items, heights, pins };
}
/** 줄(순번 i)을 가릴 수 있는 붙은 머리의 높이 [위, 아래] — 그 위의 머리들은 위에, 그 아래의 머리는 바닥에 붙는다. */
export const underOf = (pins, i) => [pins.filter((p) => p < i).length * HEIGHT.head, pins.some((p) => p > i) ? HEIGHT.head : 0];
/** 한 트리 — 서비스별 · 법인별 묶음. pick = 고른 줄의 열쇠(svcTreeSplit.js pickKey) · jump = { id(누른 머리), n, was(누르기 전에 펴 있었는가) } — 머리를 누를 때마다 스크롤을 맞춘다(jumpTop). */
export function NavTree({ heads, open, svcs, rows, pick, view, off, scope, keep, jump = null, gen, trail, onHead, onFold, onSvc, onSelect, onToggle }) {
  const { items, heights, pins } = useMemo(() => navItems({ heads, open, svcs, rows }), [heads, open, svcs, rows]); const depth = useMemo(() => rows.reduce((m, r) => Math.max(m, r.n.d), 0), [rows]);
  // 고른 줄을 가릴 수 있는 것 — 그 위의 머리들(위에 붙는다)과 그 아래의 머리(바닥에 붙는다)
  const under = useCallback((i) => (items[i].head ? null : underOf(pins, i)), [items, pins]);
  // 누른 머리(jump.id)의 순번과 지금 펴 있는지 · 붙은 머리가 줄을 가리는 높이(머리 둘이 다 위에 붙었을 때 · 둘째가 바닥에 붙었을 때 — 초점 테두리 몫 4px 더)
  const to = useMemo(() => (jump?.id ? { at: items.findIndex((x) => x.key === `h:${jump.id}`), n: jump.n, open: open.includes(jump.id), was: !!jump.was } : null), [jump, items, open]);
  const pad = useMemo(() => [pins.length * HEIGHT.head + 4, pins.length > 1 ? HEIGHT.head + 4 : 0], [pins]);
  return (
    <List items={items} heights={heights} pins={pins} under={under} jump={to} pad={pad} at={items.findIndex((x) => x.key === pick)} keep={keep} scope={scope} gen={gen} trail={trail} label="탐색" step={stepOf(depth)} empty="" render={(x) => (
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

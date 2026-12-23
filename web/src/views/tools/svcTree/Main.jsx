/** 서비스 인벤토리 본 화면 — 시안 docs/design/svc-inventory-vcenter-tree 화면 1 · 2 · 4 · 6 · C1 ~ C4. 보기만 한다(고치는 일은 설정 화면). */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, downloadFile, canCsv } from '../../../api.js';
import { useLatest } from '../../../hooks/useLatest.js';
import { Loading, ErrorBox } from '../../../components/ui.jsx';
import { Ic } from './icons.jsx';
import { Summary } from './Summary.jsx';
import { TreeHead, TreeBody, treeMinWidth } from './TreeBody.jsx';
import { Panel } from './Panel.jsx';
import { BackupLegend } from './parts.jsx';
import { API, SETTINGS_HASH, VIEWS, viewOr, EXTRA_DEFS, parseExtras, shownExtras, statOf, countOf, columnsOf, indexTree, searchTree, visibleRows, frameOf, wrapOf, PANEL, rowHeight, failText } from './svcTreeText.js';
import { corpLayout, carrySel, liveSel, corpAbove, findQuery, csvQuery, emptyText } from './svcTreeCorp.js';
import { readPref, writePref, shellPx } from './prefs.js';

const NARROW_AT = 860;   // 본문 폭이 이보다 좁으면 시안의 400px 배치(칸 셋 · 쌓기)
const useStored = (key, init) => { const [v, setV] = useState(() => init(readPref(key))); return [v, useCallback((n) => { setV(n); writePref(key, n); }, [key])]; };

function ExtraPopup({ on, onChange, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const out = (e) => { if (ref.current && !ref.current.parentNode.contains(e.target)) onClose(); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    const opener = ref.current?.parentNode.querySelector('button');
    document.addEventListener('pointerdown', out); document.addEventListener('keydown', esc); ref.current?.querySelector('input')?.focus();
    // 닫으면 초점을 연 단추로 돌려준다 — 바깥의 다른 칸을 눌러 닫은 것이면 그 칸에 둔다
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc); if (document.activeElement === document.body) opener?.focus({ preventScroll: true }); };
  }, [onClose]);
  const box = (g) => <div className="o">{EXTRA_DEFS.filter((d) => d.group === g).map((d) => <label key={d.k} className="svt-ck"><input type="checkbox" checked={on.includes(d.k)} onChange={(e) => onChange(EXTRA_DEFS.map((x) => x.k).filter((k) => (k === d.k ? e.target.checked : on.includes(k))))} /> {d.label}</label>)}</div>;
  return (
    <div ref={ref} className="svt-pop" role="dialog" aria-label="추가 자료">
      <div className="h"><b>추가 자료</b><span className="g">켠 것만 트리와 아래 ‘고른 서비스’ 칸에 칸이 생깁니다. 처음에는 모두 꺼져 있습니다.</span></div>
      <div className="g">사용량 — 가장 최근 수집값</div>{box('use')}
      <div className="g">상태</div>{box('state')}
      <div className="f"><span>고른 것은 이 브라우저에 기억합니다.</span><button type="button" className="svt-btn" onClick={() => onChange([])}>모두 끄기</button><button type="button" className="svt-btn pri" onClick={onClose}>닫기</button></div>
    </div>
  );
}

function Splitter({ h, min, max, onDrag, onDone }) {
  const start = useRef(null); const clamp = (v) => Math.round(Math.max(min, Math.min(max, v)));
  const key = (e) => {
    const to = { ArrowUp: h + 16, ArrowDown: h - 16, Home: min, End: max }[e.key]; if (to == null) return;
    e.preventDefault(); onDone(clamp(to));
  };
  return (
    <div className="svt-split" title="끌어서 높이를 바꿉니다" role="separator" aria-orientation="horizontal" aria-label="고른 서비스 칸의 높이" aria-valuenow={Math.round(h)} aria-valuemin={min} aria-valuemax={max} tabIndex={0} onKeyDown={key}
      onPointerDown={(e) => { e.preventDefault(); start.current = { y: e.clientY, h, last: h, moved: false }; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { const s = start.current; if (!s) return; s.last = clamp(s.h + s.y - e.clientY); if (e.clientY !== s.y) s.moved = true; onDrag(s.last); }}
      onPointerUp={() => { const s = start.current; start.current = null; if (s?.moved) onDone(s.last); else onDrag(null); }} onPointerCancel={() => { start.current = null; onDrag(null); }}><span /></div>
  );
}

/** 뿌리의 폭 · 위치와 트리 위쪽(머리 · 요약 · 조작 줄)의 높이를 잰다 — 화면 아래에 칸을 붙이려면 실제 높이가 있어야 한다. */
function useFrameSize(rootRef, topRef) {
  const [size, setSize] = useState({ w: 0, avail: 0, head: 0, wrap: 0 });
  useLayoutEffect(() => {
    const read = () => {
      const r = rootRef.current; if (!r) return; const top = r.getBoundingClientRect().top + window.scrollY;
      const tall = (s) => topRef.current?.querySelector(s)?.offsetHeight || 0;
      const next = { w: Math.round(r.parentElement.getBoundingClientRect().width), avail: Math.floor(window.innerHeight - top - shellPx('--statusbar-h', 34)), head: Math.ceil(topRef.current?.getBoundingClientRect().height || 0), wrap: wrapOf({ grid: tall('.svt-sumg'), cell: tall('.svt-sumg > div'), label: tall('.svt-suml'), one: tall('.svt-cpb, .svt-cpn') }) };
      setSize((c) => (c.w === next.w && c.avail === next.avail && c.head === next.head && c.wrap === next.wrap ? c : next));
    };
    read(); window.addEventListener('resize', read);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    if (ro) { ro.observe(rootRef.current.parentElement); if (topRef.current) ro.observe(topRef.current); }
    return () => { window.removeEventListener('resize', read); ro?.disconnect(); };
  });
  return size;
}

export function Main({ onBack, title, nav, setNav }) {
  const [view, setView] = useStored('view', viewOr); const [extraOn, setExtraOn] = useStored('extra', parseExtras);
  const [pick, setPick] = useStored('corp', (v) => v || null);   // 고른 법인 — 지금 목록에 없으면 전체로 보이되 기억은 지우지 않는다(목록을 잠깐 못 읽은 것일 수 있다)
  const [saved, setSaved] = useStored('panelH', (v) => { const n = Number(v); return v && Number.isFinite(n) && n >= PANEL.min && n <= 4000 ? n : null; });
  const [off, setOff] = useState(true); const [pop, setPop] = useState(false); const [folded, setFolded] = useState(false); const [drag, setDrag] = useState(null);
  const [sort, setSort] = useState(null); const [q, setQ] = useState(''); const [hits, setHits] = useState(null); const [closed, setClosed] = useState(() => new Set());
  // 한 번 켠 자료는 끈 뒤에도 같이 받는다 — 끄고 켤 때마다 다시 부르지 않는다(이 화면을 떠나면 잊는다)
  const [ask, setAsk] = useState(extraOn); const askKey = ask.join(',');
  const [data, setData] = useState(null); const [err, setErr] = useState(null); const [busy, setBusy] = useState(true); const [nonce, setNonce] = useState(0); const [csvErr, setCsvErr] = useState(null); const [csvBusy, setCsvBusy] = useState(false);
  const rootRef = useRef(null); const topRef = useRef(null); const hxRef = useRef(null); const panelRef = useRef(null); const run = useLatest(); const runFind = useLatest();
  const size = useFrameSize(rootRef, topRef); const narrow = size.w > 0 && size.w < NARROW_AT;

  useEffect(() => {
    setBusy(true);
    run(fetchJson(API, { extra: askKey || undefined }), (d) => { setData(d); setErr(null); setBusy(false); }, (e) => { setErr(e); setBusy(false); });
  }, [askKey, nonce, run]);
  // 포탈이 막 시작해 첫 수집을 기다리는 동안만 다시 묻는다(그 뒤에는 '새로 고침' 뿐이다)
  //   한 번 실패해도 멈추지 않는다 — 요청이 끝날 때(busy)마다 다시 잰다
  useEffect(() => { if (!data?.initial || busy) return undefined; const t = setTimeout(() => setNonce((n) => n + 1), 5000); return () => clearTimeout(t); }, [data, busy]);

  const lay = useMemo(() => corpLayout(data, pick), [data, pick]); const corp = lay.cur?.id || '';
  const word = q.trim(); const lost = useRef(''); const hitKey = `${view}|${off ? 1 : 0}|${corp}|${word}`;   // 보기 · 법인을 바꾸면 앞의 찾은 것을 쓰지 않는다
  useEffect(() => { setClosed(new Set()); }, [word, view, corp]);
  useEffect(() => {
    if (!word) { setHits(null); return undefined; }
    const t = setTimeout(() => { runFind(fetchJson(`${API}/find`, findQuery({ q: word, view, off, corp })), (d) => { lost.current = ''; setHits({ at: hitKey, list: d.hits || [] }); }, (e) => {
      setHits({ at: hitKey, list: [], err: e }); if (e?.status === 404 && corp && lost.current !== corp) { lost.current = corp; setNonce((n) => n + 1); }   // 그 사이 이 법인이 없어졌다 — 트리를 한 번 다시 받는다(그러면 전체로 보인다)
    }); }, 300);
    return () => clearTimeout(t);
  }, [word, view, off, corp, hitKey, nonce, runFind]);

  const tree = useMemo(() => (data ? indexTree({ vcs: lay.vcs }, lay.tree) : null), [data, lay]);
  const extras = useMemo(() => shownExtras(extraOn, view), [extraOn, view]);
  const total = useMemo(() => (data ? statOf(lay.total, { view, off }) : null), [data, lay, view, off]);
  const cols = useMemo(() => columnsOf({ view, extras: narrow ? [] : extras, narrow, backupUnknown: (total?.x.backup?.u || 0) > 0, wideCount: total ? countOf(total, view) >= 1000 : false }), [view, extras, narrow, total]);
  const live = sort && (sort.k === 'name' || cols.some((c) => c.k === sort.k)) ? sort : null;   // 없어진 칸의 순서를 남기지 않는다
  const found = useMemo(() => (tree && word ? searchTree(tree, word, hits?.at === hitKey ? hits.list : []) : null), [tree, word, hits, hitKey]);
  const rows = useMemo(() => (tree ? visibleRows(tree, { opened: nav.opened, view, off, sort: live, found, closed }) : []), [tree, nav.opened, view, off, live, found, closed]);
  const sel = liveSel(tree, nav.sel); const node = tree?.nodes.get(sel) || null; const nodeStat = useMemo(() => (node ? statOf(node.s, { view, off }) : null), [node, view, off]);
  const depth = useMemo(() => rows.reduce((m, r) => Math.max(m, r.n.d), 0), [rows]); const minWidth = treeMinWidth(cols, depth, narrow, !!tree?.grouped);

  const rowH = rowHeight(narrow, extras.length > 0); const frame = frameOf({ avail: size.avail, head: size.head, wrap: size.wrap, saved, narrow, rowH }); const fixed = !frame.stacked; const panelH = fixed ? Math.max(frame.min, Math.min(frame.max, drag ?? frame.panelH)) : null; const line = !node || folded;
  // 고른 줄이 접힌 법인 줄 밑에 숨지 않게 — 설정에서 돌아왔거나 ✕ 로 전체가 되어 그 위에 법인 줄이 생겼을 때 **한 번만** 편다(그 뒤에 사람이 접은 것은 그대로 둔다)
  const above = corpAbove(tree, sel); const [shown, setShown] = useState(0);
  useEffect(() => { if (!above) return; setNav((c) => (c.opened.has(above) ? c : { ...c, opened: new Set(c.opened).add(above) })); setShown((n) => n + 1); }, [above, setNav]);
  const onToggle = useCallback((id) => {
    const flip = (s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; };
    if (found) setClosed(flip); else setNav((c) => ({ ...c, opened: flip(c.opened) }));
  }, [found, setNav]);
  const narrowRef = useRef(false); narrowRef.current = narrow;   // 좁은 화면에서만 고르면 아래 칸으로 내려간다(시안 화면 4 — 결정 32)
  const onSelect = useCallback((id) => {
    setNav((c) => ({ ...c, sel: id }));
    if (narrowRef.current) requestAnimationFrame(() => panelRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }, [setNav]);
  const onPick = useCallback((g) => { setPick(g ? g.id : null); setNav((c) => ({ ...c, sel: carrySel(tree, liveSel(tree, c.sel), g) })); }, [setPick, setNav, tree]);
  const changeExtras = useCallback((on) => { setExtraOn(on); setAsk((a) => (on.every((k) => a.includes(k)) ? a : EXTRA_DEFS.map((d) => d.k).filter((k) => a.includes(k) || on.includes(k)))); }, [setExtraOn]);
  const closePop = useCallback(() => setPop(false), []); const refresh = useCallback(() => setNonce((n) => n + 1), []);
  const csv = async () => {
    setCsvErr(null); setCsvBusy(true);
    try { await downloadFile(`${API}.csv?${csvQuery({ view, off, corp })}`); } catch (e) { setCsvErr(e); } finally { setCsvBusy(false); }
  };

  const head = (
    <div className="svt-head">
      <div style={{ flex: narrow ? '1 1 160px' : '1 1 420px', minWidth: 0 }}>
        <div className="svt-crumb">{onBack ? <button type="button" onClick={onBack}>특수 기능</button> : '특수 기능'} › {title}</div>
        <h1>{title}</h1>
      </div>
      <div className="svt-btns">
        {canCsv() ? <button type="button" className="svt-btn" onClick={csv} disabled={csvBusy || !data} title="지금 보기의 장비를 한 줄씩 내려받습니다"><Ic n="down" /> CSV</button> : null}
        {data?.canSet ? <a className="svt-btn set" href={SETTINGS_HASH}><Ic n="gear" /> 설정</a> : null}
      </div>
    </div>
  );
  const legend = !!data && !!node && !folded && !node.off && extras.some((d) => d.k === 'backup');   // '백업 칸에 나오는 글자' — 시안 화면 6 대로 고른 서비스 칸 아래의 따로 된 카드
  const style = fixed ? { height: size.avail, ...(legend ? {} : { marginBottom: 'calc(-1 * var(--svt-pb, 72px))' }) } : { '--th': `${PANEL.stackRows * rowH + (narrow ? 12 : 18)}px` };
  const searching = !!word && hits?.at !== hitKey;
  const missed = hits?.err && hits.at === hitKey;   // 장비 이름은 맞춰 보지 못했다 — '없다' 고 하지 않는다
  const empty = word ? (searching ? '찾는 중…' : emptyText(word, lay.cur?.label, missed)) : '아직 가져온 폴더가 없습니다';
  return (<>
    <div ref={rootRef} className={`svt ${fixed ? 'svt-fix' : 'svt-stack'}${narrow ? ' svt-nar' : ''}`} style={style}>
      <div ref={topRef} style={{ flex: 'none', minWidth: 0 }} className={narrow ? 'svt-topn' : undefined}>
        {head}
        {csvErr ? <ErrorBox error={csvErr} /> : null}
        {err ? <ErrorBox error={err} /> : null}
        {data ? <>
          <Summary data={data} lay={lay} onPick={onPick} total={total} view={view} off={off} extras={extras} narrow={narrow} busy={busy} />
          <div className="svt-tools">
            <label className="svt-find"><span className="svt-vh">찾기</span><Ic n="find" w={2.2} /><input type="search" value={q} onChange={(e) => setQ(e.target.value.slice(0, 200))} placeholder="서비스 · VM · 서버 이름 찾기" /></label>
            <div className="svt-seg" role="group" aria-label="보기">{VIEWS.map(([k, label]) => <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}>{label}</button>)}</div>
            {view === 'bm' ? null : <label className="svt-ck"><input type="checkbox" checked={off} onChange={(e) => setOff(e.target.checked)} /> 꺼진 VM 포함</label>}
            <div className="svt-xwrap">
              <button type="button" className={`svt-btn x${extraOn.length ? ' on' : ''}`} aria-expanded={pop} aria-haspopup="dialog" onClick={(e) => { e.currentTarget.closest('.svt-tools')?.style.setProperty('--bx', `${e.currentTarget.offsetLeft}px`); setPop(!pop); }}><Ic n="layers" /> 추가 자료 {extraOn.length ? <span className="svt-cnt">{extraOn.length}</span> : null}<Ic n="chev" s={12} w={2.4} /></button>
              {pop ? <ExtraPopup on={extraOn} onChange={changeExtras} onClose={closePop} /> : null}
            </div>
          </div>
          {missed ? <ErrorBox error={`장비 이름으로 찾지 못했습니다(폴더 이름만 맞춥니다) — ${failText(hits.err)}`} /> : null}
          <TreeHead cols={cols} sort={live} onSort={setSort} minWidth={minWidth} hxRef={hxRef} narrow={narrow} gutter={narrow ? 2 : 14} />
        </> : null}
      </div>
      {!data ? (err ? null : <Loading />) : <>
        <TreeBody busy={busy} rows={rows} tree={tree} cols={cols} sel={sel} scope={corp} total={total ? countOf(total, view) : 0} view={view} off={off} narrow={narrow} minWidth={minWidth} hxRef={hxRef} onSelect={onSelect} onToggle={onToggle} found={found} empty={empty} rowH={rowH} width={size.w} keep={`${sel}|${line}|${live ? live.k + live.dir : ''}|${shown}`} />
        {fixed ? (line ? <div style={{ height: PANEL.split, flex: 'none' }} /> : <Splitter h={panelH} min={frame.min} max={frame.max} onDrag={setDrag} onDone={(h) => { setDrag(null); setSaved(h); }} />) : null}
        <Panel tree={tree} rev={data.rev} node={node} st={nodeStat} view={view} off={off} extras={extras} extraKey={askKey} nonce={nonce} q={word} narrow={narrow} folded={folded} onFold={() => setFolded(!folded)} onRefresh={refresh} busy={busy} height={line ? null : panelH} panelRef={panelRef} />
      </>}
    </div>
    {legend ? <div className={`svt${narrow ? ' svt-nar' : ''}`}><BackupLegend /></div> : null}
  </>);
}

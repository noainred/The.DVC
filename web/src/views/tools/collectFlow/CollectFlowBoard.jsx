/**
 * CollectFlowBoard.jsx — 수집 흐름 관제(`#/tools/data-flow/live`). 시안 `docs/design/collect-flow-live/` 3판(2026-12-25 컨펌).
 *
 * 데이터 흐름 지도와 **같은 응답 하나**(`GET /api/tools/data-flow`)를 관제실 화면으로 그린다 — 새 조회 · 새 권한이 없다(지도가 받은 값을 그대로 넘겨받는다).
 * 이 파일은 조립만 한다: 자료 정리 boardModel · 재생 상태 boardPlay · 좌표 boardGeom · 글자 boardView · 상자 재기 boardFit · 흐르는 빛 flowLight.
 *
 * ⚠ 되돌리지 말 것
 *  · 비추는 연결은 **차례로** 고른 것이다(실시간 재생이 아니다 — 범례가 그렇게 말한다). 흐르는 빛도 ‘조회 주기 안에 관측된 연결’ 이지 요청 하나하나가 아니다.
 *  · 자동 넘김 · 흐르는 빛은 자동으로 넘기는 동안에만 돈다(멈춤 · 고정 · 조회 실패 · 움직임 줄이기 · 가려진 탭에서는 타이머와 그리기를 끈다).
 *  · 상자는 그릴 때마다 다시 재고, **재 온 값이 달라졌을 때만** 상태를 바꾼다. 갱신 함수 안에서 화면을 읽지 않는다(web.md v3.123).
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import EscClose from '../../../components/EscClose.jsx';
import { useLayerFocus } from '../../../components/focusTrap.js';
import { lockScroll } from '../../../components/scrollLock.js';
import { serverGapMs } from '../../../serverClock.js';
import { buildBoardModel } from './boardModel.js';
import { STEP_MS, initialPlay, playItems, currentOf, moveBy, stepBy, togglePause, togglePin, holdCurrent } from './boardPlay.js';
import { buildGeom, fitOf, twoColumns } from './boardGeom.js';
import { holdHeights, measureBoard, measureNames, measureViewport } from './boardFit.js';
import { boardView, shortName } from './boardView.js';
import { FRAME_MS, clearFlow, drawFlow } from './flowLight.js';
import './collectFlow.css';

const REDUCE = '(prefers-reduced-motion: reduce)';
const TICK_MS = 1000; // ‘N초 전’ 을 다시 적는 주기
/** 한 번 그린 뒤 배치가 자리를 못 잡고 되풀이되면 여기서 멈춘다 — 화면이 통째로 오류가 되는 것보다 한 번 어긋난 가닥이 낫다. */
const RELAYOUT_MAX = 12;
const OK_KEYS = [0, 1, 2, 3, 4, 5];
const widthClass = (mode, w) => (mode === 'wide' ? '' : `cfl-low${mode === 'mid' ? ' cfl-midw' : ''}${mode === 'mid' && w < 860 ? ' cfl-midn' : ''}${w <= 380 ? ' cfl-tiny' : ''}`);
const cx = (...xs) => xs.filter(Boolean).join(' ');

function useReducedMotion() {
  const [reduce, setReduce] = useState(() => !!window.matchMedia?.(REDUCE).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(REDUCE);
    if (!mq?.addEventListener) return undefined;
    const on = () => setReduce(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduce;
}

/** 뷰포트 크기 — 판이 떠 있는 상자를 잰다. */
function useViewport(ref) {
  const [vp, setVp] = useState(() => ({ w: window.innerWidth, h: window.innerHeight, sb: 0 }));
  const last = useRef(vp);
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el || !el.offsetWidth) return;
    const next = measureViewport(el), p = last.current;
    if (p.w === next.w && p.h === next.h && p.sb === next.sb) return;
    last.current = next; setVp(next);
  }, [ref]);
  return [vp, measure];
}

/** 정적 가닥 · 눈금 · 이음선 — 자료나 배치가 바뀔 때만 다시 그린다(걸음마다 다시 그리지 않는다). */
const Strands = React.memo(function Strands({ g }) {
  const s = g?.strands, t = g?.ticks;
  const w = (n) => (g ? { strokeWidth: g.tickWidth(n) } : undefined);
  return (
    <>
      <svg className="cfl-svg cfl-svg-glow" aria-hidden="true">{OK_KEYS.map((i) => <path key={i} className="cfl-gl-ok" d={g?.ok[i] || undefined} />)}</svg>
      <svg className="cfl-svg cfl-svg-static" aria-hidden="true">
        <path className="cfl-sx cfl-st-none" d={s?.none || undefined} />
        {OK_KEYS.map((i) => <path key={i} className={`cfl-sx cfl-st-ok b${i}`} d={g?.ok[i] || undefined} />)}
        {[0, 1, 2].map((i) => <path key={i} className={`cfl-sx cfl-st-hot h${i}`} d={g?.hot[i] || undefined} />)}
        <path className="cfl-st-stale" d={s?.stale || undefined} />
        <path className="cfl-st-fail" d={s?.fail || undefined} />
        <path className="cfl-tk-none" style={w(1.4)} d={t?.none || undefined} />
        <path className="cfl-tk-ok" style={w(1.5)} d={t?.ok || undefined} />
        <path className="cfl-tk-stale" style={w(2.2)} d={t?.stale || undefined} />
        <path className="cfl-tk-fail" style={w(2.6)} d={t?.fail || undefined} />
        <path className="cfl-tk-xbg" d={g?.crosses || undefined} />
        <path className="cfl-tk-x" d={g?.crosses || undefined} />
      </svg>
    </>
  );
});

function Card({ c }) {
  return (
    <article className={c.cls} aria-label={c.aria}>
      <div className="cfl-cd-head"><h2 className="cfl-cd-name">{c.name}</h2>{c.active && <span className="cfl-cd-live">비추는 중</span>}<span className="cfl-cd-cnt">경로 {c.routes}</span></div>
      <div className="cfl-cd-sub" title={c.subTitle}>{c.sub}</div>
      <div className="cfl-cd-side"><span>엣지가 거는 <b>{c.edgeSide}</b> · 중앙이 거는 <b>{c.centralSide}</b></span><span className="cfl-cd-pick" title="실패 → 낡음 → 정상 → 판정 안 함 → 기록 없음 순 · 같으면 쓴 엣지가 많은 순">{c.pick}</span></div>
      <div className="cfl-cd-rows">{c.rows.map((r) => <div key={r.key} className={r.cls}><span className="cfl-cd-m">{r.method}</span><span className="cfl-cd-p" title={r.path}>{r.path}</span><span className="cfl-cd-e">{r.edges}</span><span className={r.stCls}>{r.st}</span></div>)}</div>
      <div className="cfl-cd-dots" role="img" aria-label={c.dotsAria} title={c.dotsAria}>{c.dots.map((d) => <i key={d.key} className={d.cls} />)}</div>
      <div className="cfl-cd-now" title={c.now || undefined}>{c.now}</div>
      <div className="cfl-cd-state">
        <div className="cfl-cd-l1">판정한 연결 <b>{c.judged}</b> · 정상 <b>{c.ok}</b> · 낡음 <b>{c.stale}</b> · 실패 <b>{c.fail}</b></div>
        <div className="cfl-cd-l2">판정 안 함 <b>{c.skip}</b> · 기록 없는 경로 <b>{c.none}</b> / {c.routes}</div>
      </div>
    </article>
  );
}

function EdgeRow({ e }) {
  return (
    <div className={e.cls} style={e.style} data-cfl="row" role="listitem" aria-label={e.aria}>
      <span className="cfl-ls-no">{e.no}</span>
      <span className="cfl-ls-name" data-cfl="name"><span className="cfl-ls-n" title={e.full}>{e.name}</span>{e.tags.map((t) => <span key={t} className="cfl-ls-tag">{t}</span>)}</span>
      <span className="cfl-ls-cells" title={e.cellsTitle} aria-hidden="true">{e.cells.map((x) => <i key={x.key} className={x.cls} title={x.title} />)}</span>
      <span className={e.stCls}>{e.st}</span><span className="cfl-ls-age">{e.age}</span>
    </div>
  );
}

function Legend({ v }) {
  const L = (k) => <span className={cx('cfl-lg-l', k)} />;
  return (
    <div className="cfl-legend">
      <span className="cfl-lg-i">{L('')}정상</span><span className="cfl-lg-i">{L('stale')}낡음</span><span className="cfl-lg-i">{L('fail')}✕ 실패(거부 포함)</span>
      <span className="cfl-lg-i">{L('none')}기록 없음 · 판정 안 함</span><span className="cfl-lg-i">{L('spot')}비추는 연결(차례로 비춤 — 실시간 아님)</span>
      <span className="cfl-lg-i" title="직전 조회 주기 안에 새로 관측된 연결이 있는 가닥에만 빛이 지나갑니다. 요청 하나하나를 그리는 것이 아닙니다. 자동으로 넘기는 동안에만 켭니다(멈춤 · 고정 · 조회 실패 · 움직임 줄이기에서는 끕니다).">{L('flow')}흐르는 빛(재생 중에만) = 조회 주기 안에 관측된 연결이 있는 가닥</span>
      <span className="cfl-lg-i" title="화살표는 자료가 가는 방향입니다. 누가 거는지는 글자(엣지가 요청 · 중앙이 호출)로 적습니다.">↑ ↓ = 자료 방향(엣지가 요청) · ⇠ ⇢ = 중앙이 거는 호출</span>
      <span className="cfl-lg-i">{v.bundleRule}</span>
      <span className="cfl-lg-i" title="낡음 · 실패는 색 가닥 하나, 기록 없음 · 판정 안 함은 점선 하나로 그립니다.">{v.fanRule}</span>
      <span className="cfl-lg-i">꼬리표 = 비춘 경로</span>
    </div>
  );
}

function Bottom({ v, onPin }) {
  return (
    <div className="cfl-bottom">
      <section className="cfl-pn" aria-label="최근 통신">
        <div className="cfl-pn-head"><h2 className="cfl-pn-title">최근 통신</h2><span>연결마다 마지막 1건 · 최신순 · 작업 인출 제외</span></div>
        {v.log.length ? (
          <div role="table" aria-label="최근 통신">
            <div className="cfl-lg-cols" role="row"><span role="columnheader">경과</span><span role="columnheader">엣지</span><span role="columnheader">종류</span><span role="columnheader">경로</span><span role="columnheader" title="POST 는 요청 본문, GET 과 중앙 → 엣지는 응답 크기입니다. 모르면 —">마지막 크기</span><span role="columnheader">판정</span></div>
            {v.log.map((l) => (
              <div key={l.key} className={l.cls} role="row">
                <span className="cfl-lg-t" role="cell">{l.age}</span><span className="cfl-lg-e" role="cell" data-cfl="lgname" title={l.full}>{l.edge}</span><span className="cfl-lg-k" role="cell">{l.kind}</span>
                <span className="cfl-lg-p" role="cell" title={l.path}>{l.path}</span><span className="cfl-lg-by" role="cell">{l.bytes}</span><span className={l.stCls} role="cell">{l.state}</span>
              </div>
            ))}
          </div>
        ) : <div className="cfl-pn-empty">{v.logEmpty}</div>}
        <div className="cfl-pn-foot">{v.logFoot}</div>
      </section>
      <section className="cfl-pn attn" aria-label="확인이 필요한 연결" data-hold={`attn:${v.holdKey}`}>
        <div className="cfl-pn-head"><h2 className="cfl-pn-title">확인이 필요한 연결</h2><span>실패 → 낡음 순 · 누르면 그 연결에 고정 · 다시 누르면 풉니다</span></div>
        {v.attn.length ? v.attn.map((a) => (
          <button type="button" key={a.key} className={a.cls} onClick={() => onPin(a.key)} aria-pressed={a.pinned} aria-label={a.what === a.full ? undefined : `${a.lab} ${a.full} ${a.grp} ${a.detail}`}>
            <span className="cfl-at-l1"><span className={a.labCls}>{a.lab}</span><span className="cfl-at-what" data-cfl="what" data-n={a.nameLen} title={a.full}>{a.what}</span>{a.pinned && <span className="cfl-at-pin">고정</span>}<span className="cfl-at-grp">{a.grp}</span></span>
            <span className="cfl-at-l2" title={a.detail}>{a.detail}</span>
          </button>
        )) : <div className="cfl-pn-empty">{v.attnEmpty}</div>}
        <div className="cfl-pn-foot">{v.attnFoot}</div>
      </section>
      <section className="cfl-pn" aria-label="관측한 요청">
        <div className="cfl-pn-head"><h2 className="cfl-pn-title">관측한 요청</h2><span>기록 시작 뒤 누적</span></div>
        <div className="cfl-ou-num">{v.total}</div>
        <div className="cfl-ou-cap">{v.outCap}</div>
        <div className="cfl-ou-rows" role="img" aria-label={v.kindsAria}>
          {v.kinds.map((k) => <div key={k.key} className={k.cls}><span>{k.label}</span><span className="cfl-ou-bar"><i style={{ width: k.pct, display: k.zero ? 'none' : 'block' }} /></span><span>{k.n}</span></div>)}
        </div>
      </section>
    </div>
  );
}

/**
 * @param {object} p { data(지도와 같은 응답), lost(최근 조회 실패), pollMs(조회 주기), onClose }
 */
export default function CollectFlowBoard({ data, lost, pollMs, onClose }) {
  const vpRef = useRef(null), rootRef = useRef(null), flowRef = useRef(null);
  const [vp, measureVp] = useViewport(vpRef);
  const [geo, setGeo] = useState(null);
  const [fits, setFits] = useState(null); // 칸에 안 들어가는 이름 — 상자(geo)와 따로 둔다(걸음마다 바뀌어도 가닥을 다시 계산하지 않게)
  const [play, setPlay] = useState(initialPlay);
  const [now, setNow] = useState(() => Date.now());
  const reduce = useReducedMotion();

  const model = useMemo(() => buildBoardModel(data, { pollMs }), [data, pollMs]);
  const items = useMemo(() => playItems(model), [model]);
  const fit = fitOf(vp);
  const low = fit.mode !== 'wide';
  const twoCol = !low && twoColumns(geo, model.edges.length);
  // 재 둔 상자가 지금 자료 · 배치의 것일 때만 가닥을 그린다(묶음 수가 다르거나 넓은 판 ↔ 좁은 판이 바뀌는 순간의 한 장).
  const geom = useMemo(() => (geo && model.ready && geo.narrow === low && geo.ports.length >= model.G.length ? buildGeom(geo, model) : null), [geo, model, low]);

  const nowPlay = currentOf(play, model, items);
  const blocked = reduce || lost || items.length === 0;
  const autoOn = !blocked && !play.paused && !nowPlay.pinned;
  const view = boardView({ model, geom, play, nowPlay, items, now: now + serverGapMs(), fits, lost, reduce, autoOn, blocked, twoCol, narrowText: low });
  const flowOn = autoOn && !!geom;

  // 상자 재기 — 그릴 때마다 재고 달라졌을 때만 다시 그린다(글자 줄바꿈 · 목록 줄 수 · 띠가 자리를 바꾼다).
  const memo = useRef({ lsTop1: null }), tall = useRef({}), geoKey = useRef(''), fitsKey = useRef(''), again = useRef(0);
  const measure = useCallback(() => {
    measureVp();
    const root = rootRef.current;
    if (!root) return;
    holdHeights(root, fit.mode === 'narrow', tall.current);
    const names = measureNames(root, low, (name, max) => shortName(model.edges, name, max)), nk = JSON.stringify(names);
    if (nk !== fitsKey.current && again.current < RELAYOUT_MAX) { again.current += 1; fitsKey.current = nk; setFits(names); }
    const next = measureBoard(root, { narrow: low, twoCol, nPorts: model.G.length }, memo.current);
    if (!next) return;
    const key = JSON.stringify(next);
    if (key === geoKey.current || again.current >= RELAYOUT_MAX) return;
    again.current += 1; geoKey.current = key; setGeo(next);
  }, [measureVp, low, fit.mode, twoCol, model]);
  const measureRef = useRef(measure);
  useLayoutEffect(() => { measureRef.current = measure; measure(); });
  useEffect(() => {
    const run = () => { again.current = 0; measureRef.current(); };
    window.addEventListener('resize', run);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(run);
    if (ro) { if (rootRef.current) ro.observe(rootRef.current); if (vpRef.current) ro.observe(vpRef.current); }
    const t = setTimeout(run, 400); // 글꼴이 늦게 바뀌면 줄 높이가 달라진다
    return () => { window.removeEventListener('resize', run); ro?.disconnect(); clearTimeout(t); };
  }, []);

  // ‘N초 전’ 시계 — 가려진 탭에서는 쉰다.
  useEffect(() => {
    const t = setInterval(() => { again.current = 0; if (!document.hidden) setNow(Date.now()); }, TICK_MS);
    return () => clearInterval(t);
  }, []);
  // 새 자료가 오면 곧바로 지금 시각으로 센다(시계 한 칸을 기다리는 동안 ‘방금’ 이 어긋나지 않게).
  useEffect(() => { setNow(Date.now()); }, [data]);

  // 걸음 — 자동으로 넘기는 동안에만. 다시 켤 때 새로 걸어 첫 걸음까지의 시간이 늘 같다.
  const modelRef = useRef(model);
  modelRef.current = model;
  useEffect(() => {
    if (!autoOn) return undefined;
    const t = setInterval(() => { if (document.hidden) return; const m = modelRef.current; setPlay((p) => moveBy(p, m, 1)); }, STEP_MS);
    return () => clearInterval(t);
  }, [autoOn]);
  // 자리로 고른 연결(첫 화면 · 비추던 연결이 사라진 뒤)은 열쇠로 붙든다 — 멈춘 동안 조회마다 다른 연결로 바뀌지 않게.
  const curKey = nowPlay.cur?.key || null, loose = !nowPlay.pinned && !!curKey && play.key !== curKey;
  useEffect(() => { if (loose) setPlay((p) => holdCurrent(p, modelRef.current)); }, [loose, curKey]);
  // 고정한 연결이 자료에서 사라졌으면 고정을 비운다(남의 연결에 ‘고정’ 이 붙지 않게).
  const { stalePin } = nowPlay;
  useEffect(() => { if (stalePin) setPlay((p) => ({ ...p, pin: null })); }, [stalePin]);

  // 흐르는 빛 — 캔버스 한 장. 화면 주사율이 아니라 FRAME_MS 마다 그린다.
  const { k } = fit;
  useEffect(() => {
    const canvas = flowRef.current;
    if (!flowOn || !canvas) return undefined;
    let raf = 0, last = 0;
    const loop = (t) => {
      raf = requestAnimationFrame(loop);
      if (t - last < FRAME_MS) return;
      last = t;
      drawFlow(canvas, geom, t, (window.devicePixelRatio || 1) * k);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); clearFlow(canvas); };
  }, [flowOn, geom, k]);

  // 전체 화면 — 뒤의 지도가 함께 구르지 않게 하고, 초점은 이 판과 위에 뜬 창 안에서만 돈다(닫으면 여는 버튼으로 돌려준다).
  useEffect(() => lockScroll(), []);
  const isMine = useLayerFocus(vpRef);
  const onEsc = () => { if (isMine()) onClose(); }; // 위에 뜬 창(원격 콘솔 등)에서 일하는 동안의 ESC 는 그 창의 것이다

  const act = (fn) => () => setPlay(fn); // 상태 함수는 순수하다 — 바뀔 것이 없으면 같은 객체를 돌려준다(다시 그리지 않는다)
  const g = geom, sp = view.spot;
  const head = (even) => {
    const on = view.runs && !!sp.spot && view.even === even;
    return <span className={cx('cfl-head', on && (even ? 'runA' : 'runB'), on && view.runRev && 'rev')} style={on ? { offsetPath: `path("${sp.spot}")` } : undefined} />;
  };
  const rootStyle = low ? undefined : { width: fit.rootW, height: fit.rootH, transform: `scale(${fit.k})` };
  const nRows = Math.ceil(model.edges.length / 2);

  return createPortal((
    <div ref={vpRef} className="cfl-vp" style={low ? undefined : { overflowY: fit.scrollY ? 'auto' : 'hidden' }} role="dialog" aria-modal="true" aria-label="수집 흐름 관제" tabIndex={-1}>
      <EscClose onClose={onEsc} />
      <div ref={rootRef} style={rootStyle} data-cfl="root"
        className={cx('cfl', !low && 'fit', widthClass(fit.mode, vp.w), !view.motionOn && 'cfl-static', view.bad && 'cfl-dim', !autoOn && 'cfl-noflow')}>
        <header className="cfl-top">
          <h1 className="cfl-badge">수집 흐름 관제</h1>
          <div className="cfl-sum" role="group" aria-label="연결 판정 합계와 기록 없는 엣지 수">
            <span className="cfl-sm"><i />정상 <b>{view.sum.ok}</b></span>
            <span className={cx('cfl-sm stale', view.sum.hasStale && 'on')}><i />낡음 <b>{view.sum.stale}</b></span>
            <span className={cx('cfl-sm fail', view.sum.hasFail && 'on')}><i />✕ 실패 <b>{view.sum.fail}</b></span>
            <span className="cfl-sm skip" title="주기가 정해지지 않은 연결(요청할 때만 가는 것 포함) — 정상에도 장애에도 넣지 않습니다"><i />판정 안 함 <b>{view.sum.skip}</b></span>
            <span className="cfl-sm none" title="목록에서 기록이 하나도 없는 엣지 수(비활성 포함)"><i />기록 없는 엣지 <b>{view.sum.noEdge}</b></span>
          </div>
          <span className={cx('cfl-mid', lost && 'warn')} title="기록은 중앙 메모리에만 있습니다 — 중앙을 다시 시작하거나 관리자가 기록을 초기화하면 비워집니다">{view.sinceText}</span>
          <div className="cfl-btns">
            <button type="button" className="cfl-btn" onClick={act((p) => stepBy(p, model, -1, blocked))} aria-label="이전 연결 비추기" disabled={view.noStep}>◀</button>
            <button type="button" className="cfl-btn" onClick={act((p) => togglePause(p, model, blocked))} disabled={blocked}>{view.pauseLabel}</button>
            <button type="button" className="cfl-btn" onClick={act((p) => stepBy(p, model, 1, blocked))} aria-label="다음 연결 비추기" disabled={view.noStep}>▶</button>
            <button type="button" className="cfl-btn" onClick={onClose}>닫기 (Esc)</button>
          </div>
        </header>
        {view.banner && <div className="cfl-banner" role="status" data-cfl="banner">{view.banner.a}{view.banner.age && <span aria-live="off">{view.banner.age}</span>}{view.banner.b}</div>}
        <div className={cx('cfl-main', twoCol && 'c2')} data-cfl="main">
          <Strands g={g} />
          <canvas ref={flowRef} className="cfl-flow" aria-hidden="true" style={g ? { left: g.flowBox.x, top: g.flowBox.y, width: g.flowBox.w, height: g.flowBox.h } : undefined} />
          <svg className="cfl-svg cfl-svg-live" aria-hidden="true">
            <path className="cfl-lv-grp" stroke={view.color} d={sp.act || undefined} />
            <path className="cfl-lv-glow" stroke={view.color} d={sp.spot || undefined} />
            <path className="cfl-lv-spot" stroke={view.color} d={sp.spot || undefined} />
            <path className="cfl-lv-lead" d={view.dLead || undefined} />
            <path className="cfl-tk-cur" stroke={view.color} style={g ? { strokeWidth: g.tickWidth(3.2) } : undefined} d={sp.tick || undefined} />
          </svg>
          <svg className="cfl-svg cfl-svg-top" aria-hidden="true">
            <path className="cfl-ld-ok" d={g?.leads.ok || undefined} /><path className="cfl-ld-stale" d={g?.leads.stale || undefined} />
            <path className="cfl-ld-fail" d={g?.leads.fail || undefined} /><path className="cfl-ld-spot" stroke={view.color} d={sp.lead || undefined} />
          </svg>
          <div className="cfl-fx" aria-hidden="true">{head(true)}{head(false)}</div>
          {view.pills.map((q) => <span key={q.key} className={cx('cfl-pill', q.cur && 'cur', q.left && 'lt')} title={q.title} aria-hidden="true" style={{ ...q.pos, maxWidth: q.maxWidth, ...(q.cur ? { background: view.color } : {}) }}>{q.label}</span>)}
          <section className="cfl-cards" aria-label="데이터 묶음" data-hold={`cards:${view.holdKey}`}>{view.cards.map((c) => <Card key={c.id} c={c} />)}</section>
          <div className="cfl-rail" data-cfl="rail" aria-hidden="true">{view.ports.map((p) => <div key={p.key} className={p.cls} data-cfl="port"><span>{p.short}</span><b>{p.routes}</b></div>)}</div>
          <div className="cfl-mid-col"><div className="cfl-gap" /><div className="cfl-spine" data-cfl="spine" /><div className="cfl-gap g2" /></div>
          <section className={cx('cfl-list', twoCol && 'c2')} data-cfl="list" aria-label="수집 서버">
            <h2 className="cfl-ls-head"><span>{view.listHead.label} <b>{view.listHead.a}</b>{view.listHead.mid}{view.listHead.mid && <b>{view.listHead.b}</b>}</span></h2>
            <div className="cfl-ls-cols" aria-hidden="true"><span>번호</span><span>이름</span><span title={view.cellsTitle}>묶음별</span><span>종합</span><span title="자료 올림 · 회신의 마지막 성공">↑ 올림</span></div>
            {view.rows.length === 0 && <div className="cfl-ls-empty">{view.listEmpty}</div>}
            <div className="cfl-ls-body" role="list" data-cfl="lsbody"
              style={twoCol ? { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gridTemplateRows: `repeat(${2 * nRows + 1}, minmax(0, 1fr))`, columnGap: 14 } : undefined}>
              {view.rows.map((e) => <EdgeRow key={e.key} e={e} />)}
            </div>
            {twoCol && <div className="cfl-ls-foot" title="두 열은 엇갈려 놓습니다 — 둘째 열의 줄은 첫째 열 줄 사이 높이에 있고, 이음선이 줄 사이를 따라 둘째 열까지 갑니다. 종합 글자와 올림 시각은 줄였습니다(칸의 모양 · 색으로 봅니다).">두 열(엇갈림) · 둘째 열은 줄 사이 이음선으로 이어집니다 · 종합 · 올림 생략</div>}
          </section>
        </div>
        <Legend v={view} />
        <Bottom v={view} onPin={(key) => setPlay((p) => togglePin(p, key))} />
        <footer className="cfl-cmd">
          <span className="cfl-cm-prompt">비추는 연결 ›</span>
          <span data-hold={`cmd:${view.holdKey}`} title={`${view.cmd.text}${view.cmd.state}`} className={cx('cfl-cm-text', view.motionOn && (view.even ? 'tyA' : 'tyB'))} aria-live={view.motionOn ? 'off' : 'polite'}>{view.cmd.text}{view.cmd.age && <span aria-live="off">{view.cmd.age}{'  ·  '}</span>}<span className={view.cmd.cls}>{view.cmd.state}</span></span>
          <span className="cfl-cm-cur" aria-hidden="true" />
          <span className="cfl-cm-right">{view.cmdRight}</span>
        </footer>
      </div>
    </div>
  ), document.body);
}

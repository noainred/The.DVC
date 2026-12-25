/**
 * 데이터 흐름 지도 — 포탈 사이를 오가는 **모든 경로**를 노드 그래프로 본다(v2.587).
 *
 * 사용자 요청(2026-09-23): 엣지·수집 에이전트·iDRAC·GPU·전력 등 모든 데이터와 엣지↔포탈의 push/pull 을
 * 한 화면에 — 노드 그래프 영상(가운데 버스 · 좌우 노드 · 하단 로그/분배/집계 패널) 형태로. 선택:
 * 엣지 내부 수집 상태는 **누를 때만 가져오기**, 화면은 **새로**(통신 지도 확장 아님), 시안은 클로드 디자인.
 *
 * 설계:
 *  · 데이터는 `/tools/data-flow` 하나(15초 폴링, 서버 memoJson 12초). 경로 목록은 서버가 **실제 라우터 선언**에서 읽는다.
 *  · 배치는 `dataFlowLayout.js`, 문구는 `dataFlowText.js`(순수) — 이 파일은 조립만 한다.
 *  · 기록 없는 연결은 **그리지 않는다**(정상으로 칠하지 않는다). 회색 눈금 = 기록이 없는 경로.
 *  · 그래프는 고정폭(약 1370px)이고 좁은 화면에서는 **그 상자만** 가로로 스크롤한다(페이지는 밀리지 않는다).
 *  · 엣지 내부 수집은 `POST /tools/edge-log/fetch`(v2.549) 재사용 — 28곳에 상시로 나가지 않는다.
 *  · v2.591: 오른쪽에 **MAIN(중앙 포탈)** 카드와 엣지 ↔ 메인 두 가닥(데이터가 가는 방향 — 사용자 선택). 선 색은
 *    그 방향 연결 중 가장 나쁜 상태이고 기록이 없으면 회색 점선이다. 판정은 `dataFlowLayout.mainSummary` 하나.
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePolling, postJson } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import BoldText from '../../components/boldText.jsx';
import { buildHash, tabFromHash } from '../../hooks/hashTab.js';
import CollectFlowBoard from './collectFlow/CollectFlowBoard.jsx';
import { layoutDataFlow, BUS_W } from './dataFlowLayout.js';
import {
  STATE_LABEL, STATE_COLOR, STATE_DOT, KIND_LABEL, KIND_SHORT, CAT_COLOR, TONE_HEAD,
  routePath, sinceNote, sharedMark, linkText, edgeBadge, edgeLasts, innerItemText, legendLines, ageText, spanText, bytesText,
  DIR_LABEL, DIR_ARROW, DIR_KINDS_TEXT, dirCellText, dirSumText, shortEdgeLabels, seenOf,
  okPctText, dirLastOkAt, namesCell, sourceErrorsText, unregisteredText, splitTail, linkCountCell, claimedMark, unverifiedText,
} from './dataFlowText.js';
import { fetchResultText, statusSummary, groupStatus } from './edgeLogText.js';

const MONO = "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace";
const PANEL = { background: '#13161c', border: '1px solid #1f242e', borderRadius: 6, padding: '10px 12px', minWidth: 0 };
const CAP = { fontFamily: MONO, fontSize: 10, color: '#6b7384', letterSpacing: '0.08em', marginBottom: 6 };
const TONE_TEXT = { ok: '#aab1bf', bad: '#f08a8d', warn: '#e0a43a', muted: '#8a93a6' };
/** 상태 열 정렬 — 심각도 순(실패 먼저). 기록 없음은 빈 값이라 방향과 무관하게 뒤로 간다(STable 규칙). */
const SEVERITY_SORT = Object.freeze({ fail: 0, stale: 1, ok: 2, none: '' });
/** ‘최근 관측’ 에 보이는 줄 수 — 넘으면 몇 건이 더 있는지 밝힌다(조용히 자르지 않는다). */
const RECENT_SHOWN = 14;
/** 지도 상자의 좌우 안쪽 여백(px). */
const GRAPH_PAD = 12;
/** 상세 상자로 굴릴 때 셸 머리에 가리지 않게 — 높이는 셸이 재서 주는 값(--topbar-h · 숫자를 박지 않는다). */
const DETAIL_ANCHOR = Object.freeze({ scrollMarginTop: 'calc(var(--topbar-h, 0px) + 12px)' });

/** 조회 주기 — 관제판의 ‘조회 주기 안에 관측된 연결’ 도 이 값으로 가른다. */
const POLL_MS = 15_000;
/** 관제판(수집 흐름 관제) 주소 `#/tools/data-flow/live` — 열고 닫힘은 주소 하나로 정한다(새로고침 · 북마크 · 뒤로가기가 그대로 된다). */
const HASH_BASE = Object.freeze(['tools', 'data-flow']);
/** 뒤로 가기로 닫는 중 — 이 시각(performance.now)까지 다시 닫지 않는다. 주소가 바뀌면 0. */
const CLOSE_GAP_MS = 1000;
let closing = 0;
const isLiveHash = () => tabFromHash(window.location.hash, HASH_BASE, ['live']) === 'live';

function useLiveBoard() {
  const [live, setLive] = useState(isLiveHash);
  useEffect(() => {
    const on = () => { closing = 0; setLive(isLiveHash()); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return live;
}
/** 지도에서 연 자리에는 표를 남긴다(그 칸에만 실린다 — 새로고침해도 남고, 주소를 직접 연 자리에는 없다). */
const openBoard = () => { window.location.hash = buildHash(HASH_BASE, 'live'); window.history.replaceState({ ...window.history.state, flowLive: true }, ''); };
/**
 * 닫기 — 지도에서 열었으면 그 앞(지도)으로 돌아가고, 주소로 바로 들어왔으면 주소를 바꿔 끼운다.
 * 어느 쪽도 새 자리를 쌓지 않는다: 쌓으면 닫은 뒤 ‘뒤로’ 를 눌렀을 때 관제판이 다시 열린다.
 */
const closeBoard = () => {
  if (!window.history.state?.flowLive) { window.location.replace(`#/${HASH_BASE.join('/')}`); return; }
  // 뒤로 가기는 바로 끝나지 않는다 — 그 틈에 닫기가 또 오면(더블클릭 · 잇단 Esc) 한 칸 더 가 지도를 지나친다. 주소가 바뀌면 풀고, 오지 않는 이동은 시한으로 버린다.
  if (performance.now() < closing) return;
  closing = performance.now() + CLOSE_GAP_MS;
  window.history.back();
};


function Dot({ state, dashed }) {
  return <i aria-hidden="true" style={{ display: 'inline-block', width: 7, height: 7, flexShrink: 0, borderRadius: '50%', marginRight: 4, boxSizing: 'border-box',
    background: dashed ? 'transparent' : STATE_DOT[state], border: dashed ? '1px dashed #5b6272' : 'none' }} />;
}

/** 방향 칸 — 점 + 짧은 글자, 긴 설명은 title. */
function DirCell({ d, now }) {
  const x = dirCellText(d, now);
  return <span title={x.title} style={{ display: 'flex', alignItems: 'center', minWidth: 0, whiteSpace: 'nowrap', color: x.state === 'fail' ? '#f08a8d' : undefined }}>
    <Dot state={x.state} dashed={x.state === 'none'} /><span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{x.short}</span>
  </span>;
}

function Bar({ ok = 0, stale = 0, fail = 0, total = 0, h = 6 }) {
  const n = Math.max(total, ok + stale + fail, 1);
  const w = (v) => `${(v / n) * 100}%`;
  return (
    <div style={{ height: h, background: '#232833', borderRadius: 2, overflow: 'hidden', display: 'flex', flexGrow: 1, minWidth: 0 }}>
      <span style={{ width: w(ok), background: STATE_DOT.ok }} /><span style={{ width: w(stale), background: STATE_DOT.stale }} /><span style={{ width: w(fail), background: STATE_DOT.fail }} />
    </div>
  );
}

export default function DataFlow() {
  const { data, error, errorInfo } = usePolling('/tools/data-flow', {}, POLL_MS);
  const live = useLiveBoard();
  const [sel, setSel] = useState(null);
  const [inner, setInner] = useState({}); // edgeId → { busy, res }
  // v3.131.1: 지도 상자의 폭을 재서 배치에 넘긴다 — 메뉴를 편 1440 화면에서 MAIN 카드가 화면 밖이었다(dataFlowLayout.js geometry).
  //   ⚠ 상자는 데이터가 온 뒤에야 그려진다 — 마운트 1회 효과면 ref 가 null 이라 영영 재지 못한다(통신 지도 v2.584 와 같은 함정). 데이터 유무가 의존성이다.
  //   그리기 전에 한 번 재려고 layout 효과를 쓴다(기본 폭으로 한 번 그렸다가 줄어드는 깜빡임을 없앤다).
  const boxRef = useRef(null);
  const detailRef = useRef(null);
  const [boxW, setBoxW] = useState(0);
  const hasData = !!data;
  useLayoutEffect(() => {
    const el = boxRef.current; if (!el) return undefined;
    const measure = () => setBoxW(Math.floor(el.clientWidth) || 0);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el); return () => ro.disconnect();
  }, [hasData]);
  const lay = useMemo(() => (data ? layoutDataFlow(data, sel, { width: boxW > 0 ? boxW - GRAPH_PAD * 2 : undefined }) : null), [data, sel, boxW]);
  const routesById = useMemo(() => new Map((data?.routes || []).map((r) => [r.id, r])), [data]);
  const edgesById = useMemo(() => new Map((data?.edges || []).map((e) => [e.id, e])), [data]);
  // v3.131.1: 고른 엣지 · 종류가 응답에서 사라지면 배치가 선택을 버린다(lay.sel) — 상태도 함께 버린다. 남겨 두면 그 엣지가 다시 나타난 조회에서
  //   사용자가 누르지 않았는데 선택이 되살아났다(선이 갑자기 흐려지고 상세가 열린다).
  useEffect(() => { if (sel && lay && !lay.sel) setSel(null); }, [sel, lay]);

  // v3.131.1: 권한 거부(403)는 일시 오류가 아니다 — 폴링이 멈추므로(usePolling) 직전 값을 ‘최근 조회 실패’ 배너와 함께 계속 보여 주면
  //   갱신되지 않는 지도가 살아 있는 화면처럼 남는다(전 법인 엣지 주소가 들어간 값이기도 하다). 권한 안내로 바꾼다.
  if (errorInfo) return <ErrorBox error={error} info={errorInfo} />;
  if (error && !data) return <ErrorBox error={error} />;
  if (!data || !lay) return <Loading />;
  const now = Date.now();
  const toggle = (type, id) => setSel((s) => (s && s.type === type && s.id === id ? null : { type, id }));
  // 배치가 정규화한 선택(다음 조회에서 사라진 엣지·종류는 버린다 — 선만 흐린 채 남지 않게).
  const cur = lay.sel;
  const selEdge = cur?.type === 'edge' ? edgesById.get(cur.id) : null;
  const selCat = cur?.type === 'cat' ? (data.cats || []).find((c) => c.id === cur.id) : null;
  const selMain = cur?.type === 'main';
  const tot = data.totals || {};
  const ms = lay.summary;
  const mainRowOf = new Map(ms.rows.map((r) => [r.edge, r]));
  const mainLabels = shortEdgeLabels(ms.rows.map((r) => r.name), 9); // 칸 폭(약 64px)에 모노 글꼴 9자 — 10자면 CSS 가 한 번 더 자른다(v2.591 판독)
  const noReg = unregisteredText(data);
  const srcErr = sourceErrorsText(data.sourceErrors);
  const recentAll = data.recent || [];
  const G = lay.geom;
  // 상자가 배치보다 좁으면(최소 폭 아래) 오른쪽이 가려진다 — 가로 막대는 지도 맨 아래라 보이지 않으므로 위에서 말한다.
  const clipped = boxW > 0 && boxW < G.width + GRAPH_PAD * 2;
  const selName = selEdge ? selEdge.name : selCat ? selCat.label : selMain ? 'MAIN(중앙 포탈)' : '';
  const showDetail = () => {
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    detailRef.current?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  };
  const mainAria = `MAIN 중앙 포탈 — 엣지 ${ms.rows.length}곳. ${DIR_LABEL.up}: ${dirSumText(ms.upSum)}. ${DIR_LABEL.down}: ${dirSumText(ms.downSum)}. 누르면 엣지별 상세를 아래에 엽니다.`;

  async function fetchInner(e) {
    setInner((m) => ({ ...m, [e.id]: { busy: true } }));
    try {
      const res = await postJson('/tools/edge-log/fetch', { agent: e.id, limit: 0, withStatus: true });
      setInner((m) => ({ ...m, [e.id]: { busy: false, res, at: Date.now() } }));
    } catch (err) {
      setInner((m) => ({ ...m, [e.id]: { busy: false, at: Date.now(), res: { ok: false, kind: 'error', reason: String(err?.message || err) } } }));
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      {live && <CollectFlowBoard data={data} lost={!!error} pollMs={POLL_MS} onClose={closeBoard} />}
      {error && <div className="banner warn">최근 조회가 실패했습니다 — 아래는 직전 값입니다. ({String(error.message || error)})</div>}

      <div style={{ ...PANEL, display: 'flex', flexWrap: 'wrap', gap: '6px 20px', alignItems: 'center', fontFamily: MONO, fontSize: 11, color: '#8a93a6' }}>
        <span style={{ color: '#d7dbe3', fontWeight: 600 }}>데이터 흐름 지도</span>
        <span>경로 <b style={{ color: '#d7dbe3' }}>{tot.routes}</b></span>
        <span>데이터 종류 <b style={{ color: '#d7dbe3' }}>{(data.cats || []).length}</b></span>
        <span>엣지 <b style={{ color: '#d7dbe3' }}>{(data.edges || []).length}</b></span>
        <span>관측된 연결 <b style={{ color: '#d7dbe3' }}>{tot.links}</b></span>
        <span>기록 없는 경로 <b style={{ color: '#d7dbe3' }}>{tot.routesNone}</b></span>
        <span>선택 <b style={{ color: '#e0a43a' }}>{selEdge ? selEdge.name : selCat ? selCat.label : selMain ? '메인' : '없음'}</b></span>
        <span style={{ flexGrow: 1 }} />
        <span>조회 {ageText(data.generatedAt, now)}</span>
        <button type="button" onClick={openBoard} style={{ padding: '5px 12px', border: '1px solid #3b82f6', borderRadius: 6, background: '#132446', color: '#e6edf6', font: 'inherit', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}>관제판으로 보기</button>
      </div>
      <div style={{ fontSize: 12.5, color: '#aab1bf', lineHeight: 1.6 }}><BoldText text={sinceNote(data, now)} /></div>
      {srcErr && <div className="banner warn">원천을 읽지 못했습니다: {srcErr}</div>}

      {clipped && <div className="muted" style={{ fontSize: 12 }}>화면이 좁아 지도의 오른쪽(엣지 일부 · MAIN 카드)이 가려져 있습니다 — 지도를 가로로 밀어 보세요.</div>}

      <div ref={boxRef} style={{ overflowX: 'auto', background: '#0d0f13', border: '1px solid #1f242e', borderRadius: 6 }}>
        <div style={{ position: 'relative', width: G.width + GRAPH_PAD * 2, height: lay.height, padding: `0 ${GRAPH_PAD}px`, boxSizing: 'border-box', margin: '0 auto' }}>
          <svg width={G.width} height={lay.height} style={{ position: 'absolute', left: GRAPH_PAD, top: 0 }} aria-hidden="true">
            <defs>
              {/* 화살촉은 선의 strokeOpacity 를 물려받지 않는다(SVG marker) — 흐린 선에는 흐린 화살촉을 따로 쓴다(v2.591 검토). */}
              {Object.keys(STATE_DOT).flatMap((st) => [false, true].map((dim) => (
                <marker key={`${st}${dim ? '-dim' : ''}`} id={`df-mk-${st}${dim ? '-dim' : ''}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto">
                  <path d="M0 0 L10 5 L0 10 z" fill={STATE_DOT[st]} fillOpacity={dim ? 0.12 : 1} />
                </marker>
              )))}
            </defs>
            {lay.inLines.map((l) => (
              <path key={l.key} d={l.d} fill="none" stroke={l.state === 'none' ? STATE_COLOR.none : CAT_COLOR[l.cat] || '#6b7384'}
                strokeWidth={l.hot ? 1.6 : 1.1} strokeOpacity={l.dim ? 0.07 : 0.7} strokeDasharray={l.state === 'none' ? '3 3' : undefined} />
            ))}
            {lay.outLines.map((l) => (
              <path key={l.key} d={l.d} fill="none" stroke={STATE_COLOR[l.state]}
                strokeWidth={l.state === 'fail' ? 1.5 : l.hot ? 1.3 : 0.8}
                strokeOpacity={l.dim ? 0.05 : l.state === 'ok' ? 0.34 : 0.9}
                // v3.131.1(반증 D3): 이 엣지의 토큰으로 확인되지 않은 연결(claimed)은 점선 — 카드 상태에서 뺀 선이 실선으로 카드에 닿으면 카드와 선이 서로 다른 말을 한다
                strokeDasharray={l.claimed ? '4 3' : undefined} />
            ))}
            <rect x={G.busX} y={lay.bus.top} width={BUS_W} height={lay.bus.bottom - lay.bus.top} rx={3} fill="#1a1e26" stroke="#2c3240" />
            {lay.ticks.map((t) => (
              <rect key={t.id} x={G.busX + BUS_W + 1} y={t.y - 1} width={6} height={2} fill={t.state === 'none' ? STATE_COLOR.none : CAT_COLOR[t.cat] || '#6b7384'}>
                <title>{routePath(routesById.get(t.id))} · {KIND_LABEL[routesById.get(t.id)?.kind]} · {STATE_LABEL[t.state]}</title>
              </rect>
            ))}
            <text x={G.busX + BUS_W / 2} y={lay.height - 10} fill="#6b7384" fontSize={9} fontFamily={MONO} textAnchor="middle">포탈 경로 버스 · 눈금 1개 = 경로 1개</text>
            {lay.mainLines.map((m) => (
              <path key={m.key} d={m.d} fill="none" stroke={STATE_DOT[m.state]} strokeLinejoin="round"
                strokeWidth={m.hot ? 2 : 1.5} strokeOpacity={m.dim ? 0.12 : 0.95}
                strokeDasharray={m.state === 'none' ? '3 3' : undefined} markerEnd={`url(#df-mk-${m.state}${m.dim ? '-dim' : ''})`} />
            ))}
          </svg>

          {(data.cats || []).map((c) => {
            const p = lay.catPos.get(c.id); const on = cur?.type === 'cat' && cur.id === c.id;
            return (
              <button type="button" key={c.id} onClick={() => toggle('cat', c.id)} aria-pressed={on}
                title={`${c.label} — 경로 ${c.routes}개 · 클릭하면 이 종류의 선만 강조`}
                style={{ position: 'absolute', left: GRAPH_PAD + p.x, top: p.y, width: p.w, height: p.h, padding: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', alignItems: 'stretch',
                  border: `1px solid ${on ? CAT_COLOR[c.id] : '#232833'}`, background: '#151920', borderRadius: 5, textAlign: 'left', cursor: 'pointer', color: '#d7dbe3', overflow: 'hidden' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 8px', background: CAT_COLOR[c.id] || '#55606f', fontSize: 11.5, fontWeight: 600, color: '#f4f6f9' }}>
                  <span>{c.label}</span><span style={{ fontFamily: MONO, fontWeight: 500 }}>{c.routes}경로</span>
                </div>
                <div style={{ display: 'flex', gap: 10, padding: '5px 8px 6px', fontFamily: MONO, fontSize: 10, color: '#8a93a6' }}>
                  <span><Dot state="ok" />{c.ok}</span><span><Dot state="stale" />{c.stale}</span><span><Dot state="fail" />{c.fail}</span>
                  <span title="기록이 한 번도 없는 경로 수"><Dot state="none" dashed />{c.none}</span>
                </div>
              </button>
            );
          })}

          {(data.edges || []).map((e) => {
            const p = lay.edgePos.get(e.id); const on = cur?.type === 'edge' && cur.id === e.id;
            const b = edgeBadge(e, { registryUnreadable: !!data.registryUnreadable }); const last = edgeLasts(e.id, data.links, routesById);
            const cm = claimedMark(e);
            return (
              <button type="button" key={e.id} onClick={() => toggle('edge', e.id)} aria-pressed={on}
                title={`${e.name}${e.origin ? ` — ${e.origin}` : ''} · 클릭하면 이 엣지의 선만 강조하고 아래에 상세`}
                style={{ position: 'absolute', left: GRAPH_PAD + p.x, top: p.y, width: p.w, height: p.h, padding: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', alignItems: 'stretch',
                  border: `1px solid ${on ? '#e0a43a' : '#232833'}`, background: '#151920', borderRadius: 5, textAlign: 'left', cursor: 'pointer', color: '#d7dbe3', overflow: 'hidden' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, padding: '5px 9px', background: TONE_HEAD[b.tone], fontSize: 12, fontWeight: 600, color: '#f4f6f9' }}>
                  {/* v3.131.1: 가운데 말줄임 — 앞부분이 같은 긴 이름(…-EDGE01 · …-EDGE02)이 뒤가 잘려 똑같이 보였다. 꼬리는 줄이지 않는다(전체 이름은 title). */}
                  <span style={{ display: 'flex', minWidth: 0, flex: '0 1 auto' }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'pre', minWidth: 0 }}>{splitTail(e.name || e.id).head}</span>
                    <span style={{ whiteSpace: 'pre', flexShrink: 0 }}>{splitTail(e.name || e.id).tail}</span>
                  </span>
                  {/* v2.601 WEB2601-02: 같은 주소를 쓰는 엣지 — 설명은 머리말에 한 번(sharedUrlNote) */}
                  {sharedMark(e) && <span style={{ fontFamily: MONO, fontSize: 10, fontWeight: 500, flexShrink: 0, color: '#f0c46a' }} title={`같은 주소: ${e.sharedUrlWith.join(', ')}`}>{sharedMark(e)}</span>}
                  {/* v3.131.1(반증 D3): 이 이름을 주장했지만 이 엣지의 토큰으로 확인되지 않은 연결 수 — 배지 · 시각 · 사용 경로에서 뺐다 */}
                  {cm && <span style={{ fontFamily: MONO, fontSize: 10, fontWeight: 500, flexShrink: 0, color: '#f0c46a' }} title={cm.title}>{cm.text}</span>}
                  <span style={{ fontFamily: MONO, fontSize: 10, fontWeight: 500, flexShrink: 0 }}>{b.text}</span>
                </div>
                <div style={{ padding: '6px 9px 8px', display: 'flex', flexDirection: 'column', gap: 4, fontFamily: MONO, fontSize: 10.5, color: '#8a93a6' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>↑ 올림</span><span style={{ color: '#c9ced8' }}>{last.up ? ageText(last.up, now) : '—'}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>↓ 가져감</span><span style={{ color: '#c9ced8' }}>{last.down ? ageText(last.down, now) : '—'}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>⇄ 중앙 호출</span><span style={{ color: '#c9ced8' }}>{last.central ? ageText(last.central, now) : '—'}</span></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>사용 경로</span><span style={{ color: '#c9ced8' }}>{e.used} / {tot.routes}</span></div>
                  <Bar ok={e.ok} stale={e.stale} fail={e.fail} total={e.used} h={4} />
                </div>
              </button>
            );
          })}

          <button type="button" onClick={() => toggle('main', 'main')} aria-pressed={selMain} aria-label={mainAria}
            title="MAIN(중앙 포탈) — 클릭하면 엣지 ↔ 메인 선만 강조하고 아래에 엣지별 방향 상태"
            style={{ position: 'absolute', left: GRAPH_PAD + lay.main.x, top: lay.main.y, width: lay.main.w, height: lay.main.h, padding: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', alignItems: 'stretch',
              border: `1px solid ${selMain ? '#5fd4c4' : '#2b4f4b'}`, background: '#12181b', borderRadius: 6, textAlign: 'left', cursor: 'pointer', color: '#d7dbe3', overflow: 'hidden' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, padding: '6px 10px', background: '#1f5a54', fontSize: 12.5, fontWeight: 600, color: '#f4f6f9' }}>
              <span style={{ whiteSpace: 'nowrap' }}>MAIN · 중앙 포탈</span>
              <span style={{ fontFamily: MONO, fontSize: 10, fontWeight: 500, whiteSpace: 'nowrap' }}>엣지 {ms.rows.length}</span>
            </div>
            <div style={{ padding: '9px 10px 10px', display: 'flex', flexDirection: 'column', gap: 9, fontFamily: MONO, fontSize: 10.5, color: '#8a93a6', flexGrow: 1, minHeight: 0 }}>
              {['up', 'down'].map((dir) => (
                <div key={dir} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <span style={{ color: '#c9ced8' }}>{DIR_ARROW[dir]} {DIR_LABEL[dir]}</span>
                  <span style={{ fontFamily: "'IBM Plex Sans KR', sans-serif", lineHeight: 1.4 }}>{DIR_KINDS_TEXT[dir]}</span>
                  <span title="그 방향 선이 이 색인 엣지 수">{dirSumText(dir === 'up' ? ms.upSum : ms.downSum)}</span>
                </div>
              ))}
              <div style={{ borderTop: '1px solid #232833', paddingTop: 7, display: 'flex', flexDirection: 'column', gap: 4, minHeight: 0, overflow: 'hidden' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 42px 42px', gap: 4, color: '#6b7384', fontSize: 9.5 }}>
                  <span>엣지</span><span title="엣지 → 메인 마지막 성공 뒤 지난 시간">↑ 경과</span><span title="메인 → 엣지 마지막 성공 뒤 지난 시간">↓ 경과</span>
                </div>
                {ms.rows.length === 0 && <span style={{ fontFamily: "'IBM Plex Sans KR', sans-serif" }}>엣지가 없습니다.</span>}
                {ms.rows.map((r, i) => (
                  <div key={r.edge} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 42px 42px', gap: 4, alignItems: 'center', color: '#aab1bf', minWidth: 0 }}>
                    <span title={r.name} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{mainLabels[i]}</span>
                    <DirCell d={r.up} now={now} />
                    <DirCell d={r.down} now={now} />
                  </div>
                ))}
              </div>
              <div style={{ flexGrow: 1 }} />
              <div style={{ borderTop: '1px solid #232833', paddingTop: 7, fontFamily: "'IBM Plex Sans KR', sans-serif", lineHeight: 1.5, color: '#6b7384' }}>
                화살표는 데이터가 가는 방향입니다. 선 색은 그 방향 연결 중 가장 나쁜 상태이고, 기록이 없으면 회색 점선입니다.
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* v3.131.1: 고르면 상세가 지도 **아래** 에 열린다 — 지도가 화면보다 길어 상세가 열린 줄 알 수 없었다. 화면을 대신 굴리지 않고(고른 선을 보는 중이다)
          아래쪽에 붙는 바로 알린다. 상세까지 내려가면 바는 제자리(지도 바로 아래)에 놓인다. */}
      {cur && (
        <div style={{ position: 'sticky', bottom: 'calc(var(--statusbar-h, 0px) + 10px)', zIndex: 5, alignSelf: 'flex-start', maxWidth: '100%', boxSizing: 'border-box', display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center',
          padding: '7px 12px', background: '#1b2130', border: '1px solid #e0a43a', borderRadius: 6, fontSize: 12.5, color: '#d7dbe3', boxShadow: '0 4px 14px rgba(0,0,0,.45)' }}>
          {/* 알림 영역(role="status")은 글자만 — 버튼까지 넣으면 화면 낭독기가 고를 때마다 버튼 이름도 함께 읽는다(v3.131.1 반증의 접근성 관찰). */}
          <span role="status" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>선택: <b>{selName}</b> — 상세는 지도 아래에 있습니다.</span>
          <button type="button" className="btn" onClick={showDetail}>상세 보기</button>
          <button type="button" className="btn" onClick={() => setSel(null)}>선택 해제</button>
        </div>
      )}
      {selEdge && (
        <div ref={detailRef} style={{ ...PANEL, ...DETAIL_ANCHOR, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'center' }}>
            <b style={{ fontSize: 14 }}>{selEdge.name}</b>
            <span style={{ fontFamily: MONO, fontSize: 11, color: '#8a93a6' }}>{selEdge.origin || '주소 없음'}</span>
            {!selEdge.registered && <span className={`badge ${data.registryUnreadable ? 'amber' : 'red'}`}>{noReg}{selEdge.unverifiedOnly ? ' · 이름 미검증' : ''}</span>}
            <span style={{ flexGrow: 1 }} />
            <button type="button" className="btn" disabled={!selEdge.registered || inner[selEdge.id]?.busy} onClick={() => fetchInner(selEdge)}
              title={selEdge.registered ? '이 엣지 한 곳에서 내부 수집 상태(수집·push·pull 작업)를 지금 가져옵니다' : data.registryUnreadable ? '수집 서버 등록부를 읽지 못해 가져올 주소를 모릅니다' : '수집 서버 등록부에 없어 가져올 주소를 모릅니다'}>
              {inner[selEdge.id]?.busy ? '가져오는 중…' : '내부 수집 가져오기'}
            </button>
            <button type="button" className="btn" onClick={() => setSel(null)}>선택 해제</button>
          </div>
          {mainRowOf.get(selEdge.id) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px', fontSize: 12, color: '#aab1bf' }}>
              <span style={{ color: '#8a93a6' }}>메인 연결</span>
              {['up', 'down'].map((dir) => {
                const d = mainRowOf.get(selEdge.id)[dir]; const x = dirCellText(d, now);
                // title 이 상태 낱말로 시작한다(dirCellText) — 앞에 STATE_LABEL 을 또 붙이면 '정상 · 정상' 이 된다.
                return <span key={dir}>{DIR_ARROW[dir]} {DIR_LABEL[dir]} <Dot state={x.state} dashed={x.state === 'none'} />{x.title}</span>;
              })}
            </div>
          )}
          <InnerStatus st={inner[selEdge.id]} now={now} groupLabel={data.innerGroupLabel || {}} />
          <STable minWidth={900}>
            <thead><tr><th>데이터 종류</th><th>경로</th><th>방향</th><th>상태</th><th>마지막</th><th>간격</th><th>횟수</th><th>최근 크기</th><th>사유·표시</th></tr></thead>
            <tbody>
              {(data.links || []).filter((l) => l.edge === selEdge.id).map((l) => {
                const r = routesById.get(l.route) || {};
                return (
                  <tr key={l.route}>
                    <td>{(data.cats || []).find((c) => c.id === r.cat)?.label || r.cat}</td>
                    <td style={{ fontFamily: MONO, fontSize: 11.5 }}>{routePath(r)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{KIND_SHORT[r.kind]}</td>
                    {/* v3.131.1: 상태는 심각도 순(다른 두 표와 같게 — 글자순이면 실패·정상·낡음) · 값이 없는 칸은 빈 값(‘—’ 는 항상 뒤 — 0 을 주면 오름차순 맨 앞에 섰다) */}
                    <td data-sort={SEVERITY_SORT[l.state] ?? ''}><Dot state={l.state} />{STATE_LABEL[l.state]}</td>
                    <td data-sort={l.lastAt || ''}>{ageText(l.lastAt, now)}</td>
                    <td data-sort={l.intervalMs || ''}>{l.intervalMs ? spanText(l.intervalMs) : '—'}</td>
                    <td className="right" data-sort={seenOf(l) ?? ''}>{seenOf(l) ?? '—'}</td>
                    <td className="right" data-sort={l.bytes || ''}>{l.bytes ? bytesText(l.bytes) : '—'}</td>
                    <td style={{ whiteSpace: 'normal' }}>{[l.state === 'fail' ? l.reason : '', unverifiedText(l)].filter(Boolean).join(' · ') || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </STable>
          {!selEdge.used && <div className="muted">이 엣지와 오간 기록이 아직 없습니다 — 중앙이 시작된 뒤 통신이 없었거나 다른 이름으로 보고되고 있을 수 있습니다(이 화면만으로는 가를 수 없습니다).</div>}
        </div>
      )}

      {selMain && (
        <div ref={detailRef} style={{ ...PANEL, ...DETAIL_ANCHOR, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center' }}>
            <b style={{ fontSize: 14 }}>MAIN · 중앙 포탈</b><span className="muted">엣지 {ms.rows.length}곳과의 두 방향</span>
            <span style={{ flexGrow: 1 }} />
            <button type="button" className="btn" onClick={() => { window.location.hash = '#/tools/device-flow'; }} title="장비 → 엣지 → 메인 3단 지도(메인이 직접 수집하는 장비 포함)">3단 지도 열기</button>
            <button type="button" className="btn" onClick={() => { window.location.hash = '#/tools/comm-map'; }} title="중앙 ↔ 엣지 통신 판정(사유·조치)">통신 지도 열기</button>
            <button type="button" className="btn" onClick={() => setSel(null)}>선택 해제</button>
          </div>
          <div style={{ fontSize: 12, color: '#8a93a6', lineHeight: 1.6 }}>
            <BoldText text={`**${DIR_LABEL.up}** = ${DIR_KINDS_TEXT.up} · **${DIR_LABEL.down}** = ${DIR_KINDS_TEXT.down}. 상태는 그 방향 연결 중 가장 나쁜 것이고, 연결 수는 그 방향으로 기록이 있는 경로 수입니다. 메인이 직접 수집하는 장비(담당 엣지 없음)는 포탈 사이 통신이 아니라 이 지도에 없습니다 — 3단 지도에서 봅니다.`} />
          </div>
          <STable minWidth={980}>
            <thead><tr><th>엣지</th><th>{DIR_ARROW.up} 상태</th><th>{DIR_ARROW.up} 연결</th><th title="그 방향에서 가장 나쁜 상태인 연결의 마지막 성공(여럿이면 가장 오래된 것)">{DIR_ARROW.up} 마지막 성공</th><th>{DIR_ARROW.down} 상태</th><th>{DIR_ARROW.down} 연결</th><th title="그 방향에서 가장 나쁜 상태인 연결의 마지막 성공(여럿이면 가장 오래된 것)">{DIR_ARROW.down} 마지막 성공</th><th style={{ minWidth: 220 }}>실패 사유</th></tr></thead>
            <tbody>
              {ms.rows.map((r) => (
                <tr key={r.edge}>
                  <td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 150 }}>{r.name}{!r.registered ? ` (${noReg})` : ''}{!r.enabled ? ' (비활성)' : ''}</td>
                  {/* ⚠ Fragment 로 감싸지 말 것 — 표 정렬(sortableText.cellText)이 Fragment 를 펼치지 않아 열이 어긋난다(v2.591 검토). */}
                  {['up', 'down'].flatMap((dir) => {
                    const d = r[dir]; const x = dirCellText(d, now);
                    return [
                      <td key={`${dir}-s`} data-sort={SEVERITY_SORT[d.state]} title={x.title}><Dot state={d.state} dashed={d.state === 'none'} />{STATE_LABEL[d.state]}</td>,
                      <td key={`${dir}-n`} className="right" data-sort={d.links || ''} title={linkCountCell(d).title || undefined}>{linkCountCell(d).text}</td>,
                      <td key={`${dir}-t`} data-sort={dirLastOkAt(d) || ''}>{dirLastOkAt(d) ? ageText(dirLastOkAt(d), now) : '—'}</td>,
                    ];
                  })}
                  <td style={{ whiteSpace: 'normal' }}>{['up', 'down'].filter((dir) => r[dir].state === 'fail').map((dir) => {
                    const rs = r[dir].reasons?.length ? r[dir].reasons : [r[dir].reason || '사유 미상'];
                    return `${DIR_ARROW[dir]} ${rs.slice(0, 2).join(' / ')}${rs.length > 2 ? ` 외 ${rs.length - 2}가지` : ''}${r[dir].worstUnverified ? ' (이름 미검증 포함)' : ''}`;
                  }).join(' · ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </STable>
        </div>
      )}

      {selCat && (
        <div ref={detailRef} style={{ ...PANEL, ...DETAIL_ANCHOR, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center' }}>
            <b style={{ fontSize: 14 }}>{selCat.label}</b><span className="muted">경로 {selCat.routes}개</span>
            <span style={{ flexGrow: 1 }} /><button type="button" className="btn" onClick={() => setSel(null)}>선택 해제</button>
          </div>
          <STable minWidth={760}>
            <thead><tr><th>경로</th><th>방향</th><th>상태</th><th>정상</th><th>낡음</th><th>실패·거부</th><th>쓴 엣지</th></tr></thead>
            <tbody>
              {(data.routes || []).filter((r) => r.cat === selCat.id).map((r) => {
                // v3.131.1: 엣지가 많으면 이름 수십 개가 한 칸에 들어가 행이 여러 줄로 늘었다 — 앞 몇 곳 + ‘외 N곳’(전체는 title).
                const used = namesCell((data.links || []).filter((l) => l.route === r.id).map((l) => String(edgesById.get(l.edge)?.name || l.edge)));
                return (
                  <tr key={r.id}>
                    <td style={{ fontFamily: MONO, fontSize: 11.5 }}>{routePath(r)}{r.undeclared ? ' (라우터에 없음)' : ''}</td>
                    <td title={KIND_LABEL[r.kind]}>{KIND_SHORT[r.kind]}</td>
                    <td data-sort={SEVERITY_SORT[r.state] ?? ''}><Dot state={r.state} dashed={r.state === 'none'} />{STATE_LABEL[r.state]}</td>
                    <td className="right">{r.ok}</td><td className="right">{r.stale}</td><td className="right">{r.fail}</td>
                    <td style={{ whiteSpace: 'normal' }} title={used.title || undefined}>{used.text}</td>
                  </tr>
                );
              })}
            </tbody>
          </STable>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 12 }}>
        <div style={PANEL}>
          <div style={CAP}>최근 관측(연결마다 마지막 1건)</div>
          {recentAll.length === 0 && <div className="muted" style={{ fontSize: 12 }}>기록이 아직 없습니다.</div>}
          {recentAll.slice(0, RECENT_SHOWN).map((l) => {
            const r = routesById.get(l.route) || {};
            return (
              <div key={`${l.edge}|${l.route}`} title={linkText(l, now)}
                style={{ display: 'flex', gap: 8, fontFamily: MONO, fontSize: 10.5, lineHeight: '17px', color: l.state === 'fail' ? '#f08a8d' : l.state === 'stale' ? '#e0a43a' : '#aab1bf', minWidth: 0 }}>
                <span style={{ width: 62, flexShrink: 0, color: '#6b7384' }}>{ageText(l.lastAt, now)}</span>
                <span style={{ width: 92, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{edgesById.get(l.edge)?.name || l.edge}</span>
                <span style={{ width: 80, flexShrink: 0, whiteSpace: 'nowrap' }}>{KIND_SHORT[r.kind]}</span>
                <span style={{ flexGrow: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.path}{l.state === 'fail' && l.reason ? ` · ${l.reason}` : ''}</span>
              </div>
            );
          })}
          {recentAll.length > RECENT_SHOWN && <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>최근 {RECENT_SHOWN}건만 보입니다(서버가 준 최근 관측 {recentAll.length}건 중) — 나머지는 엣지를 골라 표에서 봅니다.</div>}
        </div>
        <div style={PANEL}>
          <div style={CAP}>데이터 종류별 연결 상태</div>
          {(data.cats || []).map((c) => {
            return (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: '#aab1bf', marginBottom: 6 }}>
                <span style={{ width: 96, flexShrink: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{c.label}</span>
                <Bar ok={c.ok} stale={c.stale} fail={c.fail} h={8} />
                <span style={{ width: 86, flexShrink: 0, textAlign: 'right', fontFamily: MONO, fontSize: 10.5, color: '#8a93a6' }}>{okPctText(c)}</span>
              </div>
            );
          })}
        </div>
        <div style={{ ...PANEL, fontFamily: MONO, fontSize: 11.5 }}>
          <div style={CAP}>집계(연결 = 엣지 × 경로)</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '5px 16px', color: '#8a93a6' }}>
            <span>정상</span><span style={{ color: STATE_DOT.ok, textAlign: 'right' }}>{tot.ok}</span>
            <span>낡음</span><span style={{ color: STATE_DOT.stale, textAlign: 'right' }}>{tot.stale}</span>
            <span>실패·거부</span><span style={{ color: STATE_DOT.fail, textAlign: 'right' }}>{tot.fail}</span>
            <span>관측된 연결</span><span style={{ color: '#d7dbe3', textAlign: 'right' }}>{tot.links}</span>
            <span>기록 없는 경로</span><span style={{ color: '#d7dbe3', textAlign: 'right' }}>{tot.routesNone} / {tot.routes}</span>
          </div>
          <ul style={{ margin: '10px 0 0', paddingLeft: 16, fontFamily: 'inherit', color: '#8a93a6', fontSize: 11.5, lineHeight: 1.55 }}>
            {legendLines(data.rules).map((s) => <li key={s} style={{ fontFamily: "'IBM Plex Sans KR', sans-serif" }}><BoldText text={s} /></li>)}
          </ul>
        </div>
      </div>
    </div>
  );
}

function InnerStatus({ st, now, groupLabel }) {
  if (!st) return <div className="muted" style={{ fontSize: 12 }}>엣지 <b>안의</b> 수집·push·pull 작업 상태는 ‘내부 수집 가져오기’ 를 눌러야 그 엣지에서 가져옵니다(상시로 가져오지 않습니다).</div>;
  if (st.busy) return <div className="muted" style={{ fontSize: 12 }}>그 엣지에서 가져오는 중…</div>;
  const res = st.res || {};
  const head = fetchResultText(res, { now });
  const snap = res.snap || null;
  const sum = snap ? statusSummary(snap) : null;
  const groups = snap && Array.isArray(snap.status) ? groupStatus(snap.status, groupLabel) : [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* v3.131.1: 누를 때만 가져오는 값이라 **언제 가져온 것인지** 를 밝힌다 — 지도는 계속 갱신되는데 이 상자는 그때 값 그대로다. */}
      <div style={{ fontSize: 12.5, color: TONE_TEXT[head.tone === 'ok' ? 'ok' : 'bad'] }}><BoldText text={head.text} />{st.at ? <span className="muted"> · 이 화면에서 {ageText(st.at, now)} 가져온 값입니다(자동으로 갱신되지 않습니다)</span> : null}</div>
      {sum && <div style={{ fontSize: 12, color: '#aab1bf' }}><BoldText text={sum.text} /></div>}
      {groups.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 10 }}>
          {groups.map((g) => (
            <div key={g.group} style={{ border: '1px solid #232833', borderRadius: 5, padding: '6px 8px', minWidth: 0 }}>
              <div style={{ fontSize: 11.5, fontWeight: 600, marginBottom: 4 }}>{g.label} <span className="muted">{g.items.length}{g.failed ? ` · 확인 못 함 ${g.failed}` : ''}</span></div>
              {g.items.map((it) => {
                const x = innerItemText(it, now);
                return (
                  <div key={it.key} style={{ display: 'flex', gap: 8, fontSize: 11, lineHeight: '17px', minWidth: 0 }}>
                    <span style={{ width: 132, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#c9ced8' }} title={it.key}>{it.label || it.key}</span>
                    <span style={{ flexGrow: 1, minWidth: 0, color: TONE_TEXT[x.tone], overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={x.text}>{x.text}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 특수 기능 › 물리서버 폴더(도구 키 bm-folders, v2.984) — 물리서버(베어메탈)를 법인 › 폴더에 등록해 서비스별로 묶어 본다.
 *   설계: docs/design/bm-folders/README.md(시안 2차 · 사용자 '기본값대로 구현' — 1단계 = 목록 + 일괄 등록 + 옆 패널. 맵 · 저장한 보기는 2단계).
 * ⚠ 어느 폴더인지 · 보류 · 없어짐 · 찾기 판정은 서버(bmfolders/build.js)가 한다. 이 파일은 고른 노드로 거르고 그리기와 쓰기 요청만 — 계산은 bmFoldersText.js.
 * ⚠ 폴링하지 않는다(마운트 1회 + 새로고침 + 쓰기 뒤 재조회). 늦게 온 이전 응답은 버린다.
 * ⚠ 훅은 전부 조기 return 위(React #310 사고 규약).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, postJson, canCsv, downloadFile } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import BoldText from '../../components/boldText.jsx';
import BulkAdd from './bmFolders/BulkAdd.jsx';
import BmDrawer from './bmFolders/BmDrawer.jsx';
import AssetLedger from './bmFolders/AssetLedger.jsx';   // v3.45 자산 원장(보증 · 계약) 올리기 — 전체 범위 관리자
import AdvisoryLedger from './bmFolders/AdvisoryLedger.jsx';   // v3.50 펌웨어 보안 권고 표 올리기 — 전체 범위 관리자
import RemotePowerSettings from './bmFolders/RemotePowerSettings.jsx';   // v3.52 원격 전원 · LED 켜기 설정 — 전체 범위 관리자
import EventSubSettings from './bmFolders/EventSubSettings.jsx';   // v3.52 장애 바로 받기(이벤트 구독) — 전체 범위 관리자
import { healthCell } from './bmFolders/opsText.js';   // v3.50 건강 점수 칸
import { chkCounts, chkChips, chkAsideText, chkNotices, CHK_QUICK } from './bmFolders/checkText.js'; // v3.44: 서버 상세 드로어(예전 400px 옆 패널 SidePanel · HwPanel 을 바꿈)
import { rowTone, rowDotTitle, orderRows, TMPKEY_NOTE } from './bmFolders/drawerText.js';
import MapView from './bmFolders/MapView.jsx';
import EdgeView from './bmFolders/EdgeView.jsx'; // v2.996: 엣지 포탈 화면
import { canMove, moveTargets, movedPath, followSel, moveNote } from './bmFolders/folderMove.js'; // v2.997: 폴더 옮기기
import { useNarrowScreen } from '../../components/useNarrowScreen.js';
import { FAULT_REASON } from './svcInventoryText.js';   // 장애를 모르는 까닭(꺼짐 · 기록 없음 · 못 읽음)
import { storeUnreadNote } from '../loadErrorText.js';   // 화면 반증 11c: 읽기 오류면 손상 · 초기화 안내를 하지 않는다
import { UsagePair, StatusDot, SrcBadge, StackBar } from './bmFolders/parts.jsx';
import { SRC_COLOR, SRC_SHORT, rowSrcClass, srcCounts, metricSrcText } from './bmFolders/usageSrc.js'; // v2.993: 사용률 출처 색
import { whyBands, whyShort, WHY_DOT } from './bmFolders/whyText.js'; // v2.994: 값 없음 사유
import { hwLines, hwSortKey, hwWhyText, osText, OS_WHY, HW_FAIL } from './bmFolders/hwText.js'; // v3.3.0: 하드웨어(iDRAC) 요약
import { hostSegments } from './bmFolders/hostSegments.js';   // v3.133: 이름 칸 줄바꿈 자리(구분 글자 뒤 — 뒤보기 정규식 없이)
import { IdracConnect } from './bmFolders/IdracConnect.jsx'; // v3.3.0: iDRAC 주소 접속(웹 · SSH)
import {
  INTRO, PLACE_LABEL, MISSING_WHY, pctText, wattsText, pathText, lastSeg, parentOf, ageText,
  rowsOf, aggregate, filterRows, resultNote, foldersByName, opErrorText, csvNameOf, trimPath,
  VIEWS_KEY, parseViews, upsertView, cleanView, underPath, mapVisibleRows,
  renameNote, removeNote,
} from './bmFoldersText.js';

const btn = { padding: '6px 12px', flex: 'none' };
const ROW_LIMIT = 500;
/** 법인 이름의 앞 'vcenter-' 를 뗀다(서비스 인벤토리 표와 같은 관례 — 트리 · 표 폭 확보. 전체 이름은 title). */
const shortCorp = (n) => String(n || '').replace(/^vcenter-/, '');

export default function BmFolders() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const [sel, setSel] = useState({ type: 'all' });
  const [treeMode, setTreeMode] = useState('corp');
  const [treeQ, setTreeQ] = useState('');
  const [open, setOpen] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [quick, setQuick] = useState('');
  const [sub, setSub] = useState(true);
  const [picked, setPicked] = useState(() => new Set());
  const [panel, setPanel] = useState('');
  // v3.44: 표가 정렬한 '보이는 순서'(STable onOrder) — 드로어의 ‹ › · ↑↓ 가 이 순서를 따른다. 표가 그려지지 않으면(맵 · 좁은 화면 카드) 쓰지 않는다.
  const [order, setOrder] = useState(null);
  const [ledger, setLedger] = useState(false);   // v3.45 자산 원장 올리기 창
  const [advLedger, setAdvLedger] = useState(false);
  const [powerCfg, setPowerCfg] = useState(false);   // v3.52 원격 전원 설정 창
  const [evtCfg, setEvtCfg] = useState(false);   // v3.52 이벤트 구독 창   // v3.50 보안 권고 표 올리기 창
  const [bulk, setBulk] = useState(null);
  // v2.987 맵 보기 · 저장한 보기(브라우저 저장 — 이 사람의 편의만. 못 읽으면 빈 목록) · 입력 다시 읽기 진행 중
  const [view, setView] = useState('list');
  const [groupBy, setGroupBy] = useState('folder');
  const [colorBy, setColorBy] = useState('cpu');
  const [views, setViews] = useState(() => { try { return parseViews(localStorage.getItem(VIEWS_KEY)); } catch { return []; } });
  const [viewName, setViewName] = useState('');
  const [freshBusy, setFreshBusy] = useState(false);
  const narrow = useNarrowScreen('(max-width: 640px)');
  const [form, setForm] = useState('');
  const [fv, setFv] = useState({});
  const seq = useRef(0);

  const load = useCallback(async (fresh = false) => {
    const my = ++seq.current;
    try {
      // fresh: 입력 다시 읽기 — 재시도하지 않는다(429 를 일시 오류로 다시 물으면 늦게 와 문구를 덮는다 — 서비스 인벤토리 규약)
      const r = await fetchJson('/tools/bm-folders', fresh ? { fresh: '1' } : {}, undefined, fresh ? { retries: 0 } : {});
      if (my !== seq.current) return;   // 늦게 온 이전 응답은 버린다
      setD(r); setErr(null);
    } catch (e) { if (my === seq.current) { if (fresh) setNote({ ok: false, warn: e?.status === 429, text: opErrorText(e) }); else setErr(e); } }
  }, []);
  const readFresh = useCallback(async () => { setFreshBusy(true); try { await load(true); } finally { setFreshBusy(false); } }, [load]);
  const saveViews = useCallback((list) => { setViews(list); try { localStorage.setItem(VIEWS_KEY, JSON.stringify(list)); } catch { /* 저장 못 해도 화면은 그대로 — 이 사람의 편의일 뿐 */ } }, []);
  useEffect(() => { load(); }, [load]);

  const op = useCallback(async (body, okText) => {
    setBusy(true); setNote(null);
    try {
      const r = await postJson('/tools/bm-folders/op', body);
      if (!r || r.ok === false) throw new Error(r?.reason || '요청을 처리하지 못했습니다.');
      // okText 가 함수면 응답으로 알림을 만든다(이름 바꾸기 · 지우기 — 서버가 실제로 한 것)
      setNote(typeof okText === 'function' ? okText(r.result || {}) : resultNote(okText, r.result));
      await load();
      return r;
    } catch (e) { setNote({ ok: false, text: opErrorText(e) }); return null; }
    finally { setBusy(false); }
  }, [load]);

  // v2.996(묶음 D): 엣지 포탈 응답(d.edge)은 모양이 다르다(폴더가 경로 글자) — 중앙 화면 계산에 넣지 않는다
  const corps = useMemo(() => (d?.edge ? [] : d?.corps || []), [d]);
  const servers = useMemo(() => (d?.edge ? [] : d?.servers || []), [d]);
  const corpName = useCallback((id) => corps.find((c) => c.vcenterId === id)?.name || id || '(법인 미지정)', [corps]);
  const baseRows = useMemo(() => rowsOf(servers, sel, { sub }), [servers, sel, sub]);
  const rows = useMemo(() => filterRows(baseRows, q, quick), [baseRows, q, quick]);
  const agg = useMemo(() => aggregate(baseRows), [baseRows]);
  const chkN = useMemo(() => chkCounts(baseRows), [baseRows]);   // v3.45 물리서버 점검 요약(보증 · 펌웨어 · BIOS — 판정은 서버가 한 행의 chk)
  // 걸려 있는 점검 거르기의 칩이 사라졌으면(원장 · 찾기를 못 읽어 그 판정이 없어졌다) 거르기를 푼다 — 풀 칩이 화면에 없는 채 빈 표로 남지 않게(반증 B5)
  const chkKeys = useMemo(() => chkChips(chkN, d?.check?.soonDays).map((x) => x[0]).join(','), [chkN, d]);
  useEffect(() => { if (d && CHK_QUICK.includes(quick) && !chkKeys.split(',').includes(quick)) setQuick(''); }, [d, quick, chkKeys]);
  const byName = useMemo(() => foldersByName(corps), [corps]);
  const selKey = `${sel.type}|${sel.corp || ''}|${sel.path || ''}`;
  // 저장한 보기를 고르면 노드가 바뀌어 거르기가 비워진다 — 그 보기의 거르기는 이 효과가 넣는다(같은 틀에서 순서를 보장)
  const pendingFilter = useRef(null);
  useEffect(() => { const p = pendingFilter.current; pendingFilter.current = null; setPicked(new Set()); setForm(''); setFv({}); setQ(p?.q || ''); setQuick(p?.quick || ''); }, [selKey]);
  const pick = useCallback((corp) => setOpen((s) => { const n = new Set(s); n.add(corp); return n; }), []);
  // v2.997(폴더 끌어 옮기기): 같은 법인 안에서 부모만 바꾼다 — 서버 folder.move 가 겹침 · 자기 하위 · 깊이 · 규칙을 다시 본다. 끌어 놓기는 확인을 묻는다.
  const moveFolder = async (corp, path, parent, { confirm = true } = {}) => {
    const to = movedPath(path, parent);
    if (confirm && !window.confirm(`‘${path.split('\\').join(' › ')}’ 을(를) ${parent ? `‘${parent.split('\\').join(' › ')}’ 아래로` : '법인 바로 아래로'} 옮깁니다 — 하위 폴더 · 등록 · 이 법인 규칙 · 서비스 인벤토리 규칙도 함께 옮겨 갑니다. 계속할까요?`)) return false;
    const r = await op({ op: 'folder.move', corp, path, parent }, (x) => moveNote(path, x?.path || to, x));
    if (r) { setSel((s0) => followSel(s0, corp, path, r.result?.path || to)); return true; }
    return false;
  };

  if (err && !d) {
    const corrupt = err?.status === 503;
    const un = storeUnreadNote(err?.body, { corrupt: '물리서버 폴더 저장소 파일이 손상돼 빈 트리로 시작하지 않았습니다. 백업에서 복원하거나, 전체 범위 관리자가 초기화(손상본은 따로 보관)할 수 있습니다.' });
    return (
      <div className="card" style={{ padding: 16 }}>
        <ErrorBox error={err} />
        {corrupt ? (
          <div className="muted" style={{ marginTop: 8, fontSize: 13 }}>
            {un.text}
            {un.reset ? (
              <div style={{ marginTop: 8 }}>
                <button type="button" className="logout-btn" onClick={async () => {
                  if (!window.confirm('손상된 저장소를 옆으로 옮기고 빈 저장소로 시작합니다. 폴더 · 등록이 모두 비게 됩니다. 계속할까요?')) return;
                  const r = await postJson('/tools/bm-folders/op', { op: 'store.reset' }).catch((e) => ({ ok: false, reason: opErrorText(e) }));
                  if (r?.ok) load(); else setNote({ ok: false, text: r?.reason || '초기화하지 못했습니다.' });
                }}>저장소 초기화</button>
              </div>
            ) : un.adminOnly ? <div style={{ marginTop: 8 }}>초기화는 전체 범위 관리자만 할 수 있습니다.</div> : null}
            {note ? <div style={{ marginTop: 6, color: 'var(--red)' }}>{note.text}</div> : null}
          </div>
        ) : null}
      </div>
    );
  }
  if (!d) return <Loading />;
  if (d.edge) return <EdgeView d={d} reload={() => load()} />;   // v2.996(묶음 D): 엣지 포탈 — 중앙 사본 읽기 전용

  const bmAll = servers.filter((s) => s.kind === 'bm');
  const sum = { total: bmAll.length, reg: bmAll.filter((s) => s.place).length, un: bmAll.filter((s) => s.corp && !s.place).length, nocorp: bmAll.filter((s) => !s.corp).length, esxi: servers.filter((s) => s.kind === 'esxi').length };
  const corpRow = sel.corp ? corps.find((c) => c.vcenterId === sel.corp) : null;
  const writable = !!corpRow?.writable && sel.type !== 'name' && sel.type !== 'nocorp';
  const folderPaths = (corpRow?.folders || []).map((f) => f.path);
  const missingHere = (d.missing || []).filter((x) => (sel.type === 'corp' ? x.corp === sel.corp : sel.type === 'folder' ? x.corp === sel.corp && (sub ? (x.path === sel.path || x.path.startsWith(`${sel.path}\\`)) : x.path === sel.path) : false));
  const panelRow = panel ? servers.find((s) => s.key === panel) || null : null;
  // 드로어의 이전/다음 순서 = **연 곳에 보이는 순서**: 맵은 묶음 순서대로 그린 칸(묶음당 상한까지 — mapVisibleRows) · 목록 표는 표가 정렬한 순서(상한으로 잘린 행 제외) · 좁은 화면 카드는 그린 카드 순서
  const tableShown = sel.type !== 'all' && view !== 'map' && !narrow && rows.length > 0;
  const mapRows = view === 'map' ? mapVisibleRows(sel.type === 'all' ? filterRows(servers, q, quick) : rows, groupBy, corpName) : null;
  const drawerRows = mapRows || (sel.type === 'all' ? [] : tableShown ? orderRows(rows, order) : rows.slice(0, ROW_LIMIT));
  const pickedRows = rows.filter((r) => picked.has(r.key));
  const openBulk = (o = {}) => setBulk({ corp: '', path: '', text: '', ...o });
  // 서비스 인벤토리 연결 — 고른 폴더에 걸리는 가장 긴 물리서버 폴더 규칙(판정은 서비스 인벤토리가 한다 — 여기는 그 규칙을 보여 줄 뿐)
  const svcLinks = (sel.corp && d.svcLinks?.[sel.corp]) || [];
  const svcLink = sel.type === 'folder' ? svcLinks.filter((x) => underPath(sel.path, x.prefix)).sort((a, b) => b.prefix.length - a.prefix.length)[0] || null : null;
  const svcRuleN = sel.type === 'folder' ? svcLinks.filter((x) => underPath(x.prefix, sel.path)).length : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div className="card" style={{ padding: '10px 14px', borderLeft: '3px solid var(--accent-2)' }}>
        <div className="flex wrap gap" style={{ alignItems: 'center', marginBottom: 6 }}>
          <b style={{ fontSize: 15 }}>Bare Metal Server</b>
          <div className="tabs" style={{ marginLeft: 0 }} role="group" aria-label="보기 방식">
            <button type="button" className={`tab${view === 'list' ? ' active' : ''}`} onClick={() => setView('list')}>목록</button>
            <button type="button" className={`tab${view === 'map' ? ' active' : ''}`} onClick={() => setView('map')}>맵</button>
          </div>
          <ViewsMenu views={views} viewName={viewName} onPick={(name) => {
            const v = views.find((x) => x.name === name); setViewName(name);
            if (!v) return;
            const s = v.state;
            setSel(s.sel); setTreeMode(s.treeMode); setView(s.view); setGroupBy(s.groupBy); setColorBy(s.colorBy); setSub(s.sub);
            if (s.sel.corp) pick(s.sel.corp);
            // 노드가 같으면 효과가 돌지 않으므로 바로 넣고, 바뀌면 효과가 넣는다
            if (`${s.sel.type}|${s.sel.corp || ''}|${s.sel.path || ''}` === selKey) { setQ(s.q); setQuick(s.quick); } else pendingFilter.current = { q: s.q, quick: s.quick };
          }} onSave={(name) => { const list = upsertView(views, name, { sel, view, treeMode, q, quick, sub, groupBy, colorBy }); saveViews(list); setViewName(cleanView({ name, state: {} })?.name || ''); }}
            onRemove={(name) => { saveViews(views.filter((x) => x.name !== name)); setViewName(''); }} />
          <span style={{ flex: 1 }} />
          {d.canWrite ? <button type="button" className="login-btn" style={btn} disabled={busy} onClick={() => openBulk({ corp: sel.corp || '', path: sel.type === 'folder' ? sel.path : '' })}>서버 찾아 등록</button> : null}
          {canCsv() ? <button type="button" className="logout-btn" style={btn} onClick={() => downloadFile('/tools/bm-folders.csv', csvNameOf()).catch((e) => setNote({ ok: false, text: opErrorText(e) }))}>CSV</button> : null}
          {/* v3.45: 자산 원장(보증 · 계약) 올리기 — 전 법인에 걸친 값이라 전체 범위 관리자만(서버 게이트와 같은 표지 canFleet) */}
          {d.canFleet ? <button type="button" className="logout-btn" style={btn} onClick={() => setLedger(true)} title="서비스 태그별 보증 만료일 · 계약을 CSV 로 올립니다">자산 원장</button> : null}
          {d.canFleet ? <button type="button" className="logout-btn" style={btn} onClick={() => setAdvLedger(true)} title="확인한 제조사 펌웨어 보안 권고를 CSV 로 올립니다(포탈은 인터넷에서 가져오지 않습니다)">보안 권고 표</button> : null}
          {d.canFleet ? <button type="button" className="logout-btn" style={btn} onClick={() => setPowerCfg(true)} title="서버 상세의 원격 전원 · 위치 LED 조작을 켜거나 끕니다(기본 꺼짐 · 인증을 켠 포탈은 본인 OTP)">원격 전원 설정</button> : null}
          {d.canFleet ? <button type="button" className="logout-btn" style={btn} onClick={() => setEvtCfg(true)} title="장비가 장애 경고를 이 포탈로 바로 보내게 구독을 겁니다(기본 꺼짐)">이벤트 구독</button> : null}
          {d.canWrite ? <button type="button" className="logout-btn" style={btn} disabled={freshBusy} title="새로 넣은 iDRAC 서버 · 법인 귀속 변경을 다음 인벤토리 주기 전에 지금 다시 읽습니다(포탈 전체에 상한 하나 — 서비스 인벤토리와 함께 씁니다)" onClick={readFresh}>{freshBusy ? '다시 읽는 중…' : '입력 다시 읽기'}</button> : null}
          <button type="button" className="logout-btn" style={btn} onClick={() => load()}>새로고침</button>
        </div>
        <div style={{ fontSize: 13 }}><BoldText text={INTRO} /></div>
        <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
          {d.at ? `서버 목록 읽은 시각 ${new Date(d.at).toLocaleTimeString()}. ` : ''}
          {d.scoped ? '범위가 지정된 계정이라 자기 법인 서버만 보이고 서비스 태그 · 엣지 이름은 싣지 않습니다. ' : ''}
          {d.settings?.autoRules ? `자동 규칙이 켜져 있습니다(규칙 ${(d.rules || []).length}개 — 손 등록이 먼저). ` : `자동 규칙은 꺼져 있습니다${(d.rules || []).length ? `(저장된 규칙 ${d.rules.length}개는 적용되지 않음)` : ''}. `}
          {d.faultsMeta && d.faultsMeta.available === false ? `${FAULT_REASON[d.faultsMeta.reason] || FAULT_REASON.unreadable} — 장애 칸은 ‘—’ 입니다. ` : ''}
          {!d.canWrite ? '조회 전용 계정입니다.' : ''}
        </div>
      </div>
      {note ? <div className="card" style={{ padding: '8px 12px', borderLeft: `3px solid ${note.warn ? 'var(--amber)' : note.ok ? 'var(--green)' : 'var(--red)'}`, fontSize: 13 }}>{note.ok && !note.warn ? '✓ ' : '⚠ '}{note.text}</div> : null}
      {d.blocked?.n || d.blocked?.any ? (
        <div className="card" style={{ padding: '8px 12px', borderLeft: '3px solid var(--amber)', fontSize: 13 }}>
          ⚠ 서버 목록 출처 {d.blocked.n ? `${d.blocked.n}곳` : '일부'}를 읽지 못했습니다 — 등록은 남았는데 목록에 없는 서버를 ‘없어짐’ 으로 판정하지 않고 보류합니다(지우지 않습니다).
          {d.blocked.sources?.length ? <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{d.blocked.sources.slice(0, 5).map((x) => x.reason).join(' · ')}</div> : null}
        </div>
      ) : null}

      <div className="card bmf-sum">
        <div style={{ flex: 'none' }}><div className="bmf-big">{sum.total.toLocaleString()}</div><div className="muted" style={{ fontSize: 12 }}>물리서버(베어메탈)</div></div>
        <div style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <StackBar parts={[{ n: sum.reg, c: 'var(--accent)' }, { n: sum.un, c: 'var(--amber)' }, { n: sum.nocorp, c: 'var(--text-dim)' }]} h={10} label={`폴더 등록 ${sum.reg}, 미분류 ${sum.un}, 법인 미지정 ${sum.nocorp}`} />
          <div className="flex wrap" style={{ gap: '4px 16px', fontSize: 12 }}>
            <span className="bmf-lg"><i style={{ background: 'var(--accent)' }} />폴더 등록 <b>{sum.reg}</b>{sum.total ? ` · ${Math.round((sum.reg / sum.total) * 100)}%` : ''}</span>
            <span className="bmf-lg"><i style={{ background: 'var(--amber)' }} />미분류 <b>{sum.un}</b></span>
            {!d.scoped ? <span className="bmf-lg"><i style={{ background: 'var(--text-dim)' }} />법인 미지정 <b>{sum.nocorp}</b></span> : null}
            {sum.esxi ? <span className="bmf-lg">ESXi 호스트 {sum.esxi}대(폴더에 넣은 것 — 위 수에는 없음)</span> : null}
            <span className="bmf-lg">폴더 {corps.reduce((s, c) => s + c.folders.length, 0)}개 · 법인 {corps.length}곳</span>
          </div>
        </div>
        <div style={{ flex: 'none', display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
          <span className="bmf-lg"><StatusDot tone="red" />부품 장애 <b>{servers.filter((s) => s.faults > 0).length}대</b></span>
          <span className="bmf-lg"><StatusDot tone="amber" />보류 {(d.missing || []).filter((x) => x.state === 'held').length} · 없어짐 {(d.missing || []).filter((x) => x.state === 'ghost').length}</span>
        </div>
      </div>

      <div className="bmf-layout">
        <div className="card bmf-tree">
          <div style={{ padding: '10px 10px 8px', display: 'flex', flexDirection: 'column', gap: 8, borderBottom: '1px solid var(--border)' }}>
            <div className="flex wrap gap" style={{ alignItems: 'center' }}>
              <div className="tabs" style={{ marginLeft: 0 }}>
                <button type="button" className={`tab${treeMode === 'corp' ? ' active' : ''}`} onClick={() => setTreeMode('corp')}>법인별</button>
                <button type="button" className={`tab${treeMode === 'name' ? ' active' : ''}`} onClick={() => setTreeMode('name')}>폴더 이름별</button>
              </div>
            </div>
            <input className="input" type="search" value={treeQ} onChange={(e) => setTreeQ(e.target.value)} placeholder="폴더 · 법인 이름 찾기" aria-label="폴더 찾기" />
          </div>
          <div style={{ padding: '6px 2px', overflowY: 'auto', maxHeight: 640 }}>
            <TreeNode on={sel.type === 'all'} depth={0} name="전체 물리서버" count={servers.length} onClick={() => setSel({ type: 'all' })} />
            {treeMode === 'corp' ? (
              <CorpTree corps={corps} sel={sel} setSel={setSel} open={open} setOpen={setOpen} q={treeQ} pick={pick} onMove={d.canWrite ? moveFolder : null} />
            ) : (
              <NameTree list={byName} sel={sel} setSel={setSel} q={treeQ} />
            )}
            {!d.scoped && d.noCorp ? <TreeNode on={sel.type === 'nocorp'} depth={1} name="(법인 미지정)" count={d.noCorp} un onClick={() => setSel({ type: 'nocorp' })} /> : null}
          </div>
          <div className="muted flex wrap" style={{ gap: '4px 12px', padding: '8px 12px', fontSize: 11, borderTop: '1px solid var(--border)' }}>
            <span className="bmf-lg"><i style={{ background: 'var(--accent)' }} />등록</span>
            <span className="bmf-lg"><i style={{ background: 'var(--amber)' }} />미분류</span>
            <span className="bmf-lg"><StatusDot tone="red" />장애</span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
          {sel.type === 'all' && view === 'map' ? (
            <MapView rows={filterRows(servers, q, quick)} groupBy={groupBy} setGroupBy={setGroupBy} colorBy={colorBy} setColorBy={setColorBy} corpName={corpName} onPick={setPanel} picked={panel} />
          ) : sel.type === 'all' ? (
            <Overview d={d} corps={corps} corpName={corpName} setSel={setSel} pick={pick} op={op} busy={busy} openBulk={openBulk} />
          ) : (
            <>
              <div className="card" style={{ minWidth: 0 }}>
                <div className="flex wrap gap" style={{ padding: '10px 14px', alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
                  <Crumb sel={sel} corpName={corpName} />
                  {svcLink ? <span className="badge blue" title={`접어 둔 앞 서비스 인벤토리의 물리서버 폴더 규칙 ‘${pathText(svcLink.prefix)}’ → 이 폴더 서버는 그 서비스의 구성원입니다(고정 · 판정 순서에 따라 다를 수 있음)`}>서비스: {svcLink.service}</span> : null}
                  <span style={{ flex: 1 }} />
                  {writable && sel.type === 'folder' ? (
                    <>
                      <button type="button" className="login-btn" style={btn} disabled={busy} onClick={() => openBulk({ corp: sel.corp, path: sel.path })}>서버 찾아 등록</button>
                      <button type="button" className="logout-btn" style={btn} onClick={() => { setForm('folder'); setFv({ path: `${sel.path}\\` }); }}>＋ 하위 폴더</button>
                      <button type="button" className="logout-btn" style={btn} onClick={() => { setForm('rename'); setFv({ name: lastSeg(sel.path) }); }}>이름 바꾸기</button>
                      <button type="button" className="logout-btn" style={btn} title="다른 폴더 아래로(같은 법인) — 트리에서 폴더를 끌어 놓아도 됩니다" onClick={() => { setForm('move'); setFv({ parent: null }); }}>옮기기…</button>
                      <button type="button" className="logout-btn" style={{ ...btn, color: 'var(--red)' }} onClick={() => setForm('remove')}>폴더 삭제</button>
                    </>
                  ) : null}
                  {writable && (sel.type === 'corp' || sel.type === 'un') ? (
                    <>
                      <button type="button" className="login-btn" style={btn} disabled={busy} onClick={() => openBulk({ corp: sel.corp, unassigned: true })}>서버 찾아 등록</button>
                      <button type="button" className="logout-btn" style={btn} onClick={() => { setForm('folder'); setFv({ path: '' }); }}>＋ 폴더</button>
                      {sel.type === 'corp' ? <button type="button" className="logout-btn" style={btn} onClick={() => { setForm('copy'); setFv({ from: '' }); }}>폴더 구조 복사…</button> : null}
                    </>
                  ) : null}
                  {sel.corp && !writable && sel.type !== 'name' ? <span className="badge gray">조회 전용</span> : null}
                </div>
                <FolderForms form={form} setForm={setForm} fv={fv} setFv={setFv} sel={sel} op={op} busy={busy} corps={corps} corpName={corpName}
                  folderN={baseRows.filter((r) => r.place === 'manual').length} ruleN={baseRows.filter((r) => r.place === 'rule').length} svcRuleN={svcRuleN}
                  folderRegs={sel.type === 'folder' ? corps.find((c) => c.vcenterId === sel.corp)?.folders?.find((f) => f.path === sel.path)?.regs : undefined}
                  onRemoved={() => setSel(parentOf(sel.path) ? { type: 'folder', corp: sel.corp, path: parentOf(sel.path) } : { type: 'corp', corp: sel.corp })}
                  onRenamed={(to) => setSel({ type: 'folder', corp: sel.corp, path: to })} moveFolder={moveFolder} />
                {sel.type === 'name' ? <div className="muted" style={{ padding: '8px 14px', fontSize: 12 }}>같은 경로의 폴더를 법인을 넘어 합쳐 본 것입니다(읽기 전용 — 저장은 법인별 그대로). 바꾸려면 법인별 트리에서 고르십시오.</div> : null}
                {sel.type === 'nocorp' ? <div className="muted" style={{ padding: '8px 14px', fontSize: 12 }}>어느 법인 서버인지 모르는 서버는 폴더에 넣을 수 없습니다 — 특수 기능 › 통합 서버 인벤토리에서 법인(vCenter)을 먼저 정하십시오.</div> : null}
                {d.usageOff ? <div className="bmf-offbar" role="status"><b>베어메탈 사용률 수집이 꺼져 있습니다</b> — 이 포탈이 직접 수집하는 서버의 CPU · 메모리가 비어 있는 이유입니다(엣지가 수집하는 서버는 그 엣지 설정을 따릅니다). 설정 › 베어메탈 사용률에서 켜면 다음 주기부터 보입니다.</div> : null}
                <div className="bmf-tiles">
                  <div className="bmf-tile">
                    <span className="k">서버 {agg.n}대 — 상태</span>
                    <span className="v" style={{ fontSize: 13, fontWeight: 600 }}>켜짐 {agg.on} · 꺼짐 {agg.off}{agg.powerUnknown ? ` · 모름 ${agg.powerUnknown}` : ''}</span>
                    <span className="s">사용률 못 읽음 {agg.usageMissing}{agg.noCap ? ` · 용량 모름 ${agg.noCap}` : ''}</span>
                  </div>
                  <div className="bmf-tile"><span className="k">CPU(용량 가중)</span><span className="v">{pctText(agg.cpu)}</span><span className="s">{agg.usageN}대 기준</span>{metricSrcText(baseRows, 'cpu') ? <span className="s" title="이 지표를 읽은 곳별 대수">{metricSrcText(baseRows, 'cpu')}</span> : null}</div>
                  <div className="bmf-tile"><span className="k">메모리(용량 가중)</span><span className="v">{pctText(agg.mem)}</span><span className="s">{agg.usageN}대 기준</span>{metricSrcText(baseRows, 'mem') ? <span className="s" title="이 지표를 읽은 곳별 대수">{metricSrcText(baseRows, 'mem')}</span> : null}</div>
                  <div className="bmf-tile"><span className="k">전력</span><span className="v">{wattsText(agg.watts)}</span><span className="s">{agg.wattsN}대 합{agg.n - agg.wattsN ? ` · 못 읽음 ${agg.n - agg.wattsN}` : ''}</span></div>
                  <div className="bmf-tile" style={agg.faults ? { borderColor: 'rgba(239,68,68,.45)' } : undefined}>
                    <span className="k">부품 장애</span><span className="v" style={agg.faults ? { color: '#f87171' } : undefined}>{agg.faults}대</span>
                    <span className="s">모름 {agg.faultsUnknown}</span>
                  </div>
                </div>
              </div>

              {view === 'map' ? (
                <MapView rows={rows} groupBy={groupBy} setGroupBy={setGroupBy} colorBy={colorBy} setColorBy={setColorBy} corpName={corpName} onPick={setPanel} picked={panel} />
              ) : (
              <div className="card" style={{ minWidth: 0 }}>
                <div className="flex wrap gap" style={{ padding: '8px 14px', alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
                  <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="이 목록에서 거르기(이름 · 모델 · 서비스 태그)" aria-label="목록 거르기" style={{ flex: '1 1 220px', minWidth: 0, maxWidth: 360 }} />
                  {[['fault', '장애', baseRows.filter((r) => r.faults > 0).length], ['unread', '못 읽음', baseRows.filter((r) => r.cpu == null && r.mem == null).length], ['off', '꺼짐', baseRows.filter((r) => r.powered === false).length]].map(([k, lb, n]) => (
                    <button key={k} type="button" className={`bmf-chip${quick === k ? ' on' : ''}`} aria-pressed={quick === k} onClick={() => setQuick(quick === k ? '' : k)}>{lb} {n}</button>
                  ))}
                  {chkChips(chkN, d.check?.soonDays).map(([k, lb, n, tip]) => (
                    <button key={k} type="button" className={`bmf-chip${quick === k ? ' on' : ''}`} aria-pressed={quick === k} title={tip} onClick={() => setQuick(quick === k ? '' : k)}>{lb} {n}</button>
                  ))}
                  {sel.type === 'folder' || sel.type === 'name' ? <label style={{ fontSize: 12, display: 'inline-flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={sub} onChange={(e) => setSub(e.target.checked)} /> 하위 폴더 포함</label> : null}
                </div>
                {chkAsideText(chkN) ? <div className="muted bmd-chk-aside" title="정상에도 문제에도 넣지 않고 따로 센 것입니다">따로 센 것 — {chkAsideText(chkN)}</div> : null}
                {chkNotices(d.check).map((x) => <div key={x} className="bmd-chk-aside" role="status" style={{ color: 'var(--amber)' }}>{x}</div>)}
                <SrcSummary rows={baseRows} />
                <WhyBand rows={baseRows} quick={quick} setQuick={setQuick} />
                {writable && picked.size ? (
                  <SelBar picked={pickedRows} folders={folderPaths} sel={sel} op={op} busy={busy} onDone={() => setPicked(new Set())} />
                ) : null}
                {!rows.length ? <div className="muted" style={{ padding: 16 }}>{baseRows.length ? '거르기 조건에 맞는 서버가 없습니다.' : sel.type === 'folder' ? '이 폴더에 등록된 서버가 없습니다 — ‘서버 찾아 등록’ 으로 넣습니다.' : '서버가 없습니다.'}</div> : narrow ? (
                  <NarrowList rows={rows.slice(0, ROW_LIMIT)} writable={writable} picked={picked} setPicked={setPicked} onOpen={setPanel} scoped={!!d.scoped} />
                ) : (
                  /* v3.133(시안 대조 B1 — 세 번째 재발이라 구조로): 이 표는 칸이 **띄어쓰기에서만** 접힌다(bmf-main — 낱말은 끊지 않는다). 예전에는 모든 칸이 nowrap 이라
                      표의 최소 폭 = 가장 긴 값들의 합이었다(실측 1440: 폴더 경로 3단이면 983 / 상자 807 → '전력' 이 가로 스크롤 뒤로). v3.3.0 · v3.50 은 열 하나씩 줄였고 데이터가 바뀌자 다시 넘쳤다.
                      측정은 scripts/ui-fit/screenLayouts.cjs ①(CI ui-fit — 3단 폴더 · 엣지 받는 길 · 긴 OS 이름을 넣고 1440(사이드바 펼침 · 접음) · 1920 에서 넘치면 실패).
                      한계: 1366 · 1280(사이드바 펼침)은 열 최소 폭 합(약 775~800)이 상자(733 · 647)보다 커서 아직 넘친다 — 시안 열을 빼야 맞는다(사용자 결정 사항). */
                  <STable className="table bmf-t bmf-main" minWidth={720} limit={ROW_LIMIT} onOrder={setOrder}>
                    <thead>
                      <tr>
                        {writable ? <th data-nosort style={{ width: 30 }}><input type="checkbox" aria-label="보이는 서버 전체 선택" checked={rows.length > 0 && rows.every((r) => picked.has(r.key))} onChange={(e) => setPicked(e.target.checked ? new Set(rows.map((r) => r.key)) : new Set())} /></th> : null}
                        <th>이름</th>
                        {sel.type !== 'folder' || sub ? <th>폴더</th> : null}
                        {/* v3.3.0: 긴 머리글은 접히게(STable 기본 nowrap) — 하드웨어 열을 더한 뒤 1440px 에서 표가 영역보다 넓어 '전력' 이 가로 스크롤 뒤로 숨었다(실측) */}
                        <th style={HEAD_WRAP}>{d.scoped ? '모델' : '모델 · 서비스 태그'}</th>
                        <th style={HW_HEAD} title={`iDRAC 인벤토리 요약 — CPU · 메모리 / 디스크 / NIC · FC HBA${d.scoped ? '' : ' / iDRAC 주소(누르면 웹 · SSH 접속 — 관리자 판본)'} · 정렬은 코어 수`}>하드웨어</th>
                        <th>받는 길</th><th style={HEAD_WRAP} title="부품 장애 수(정렬 기준) · 그 아래 건강 점수 — 100 에서 확인된 문제(부품 장애 · 보증 · 펌웨어 · BIOS)만큼 뺀 점수. 못 읽은 항목은 넣지 않고 그 수를 함께 씁니다">부품 장애 · 건강</th><th title="CPU · 메모리 사용률">사용률</th><th>전력</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.key} data-rowid={r.key} className={picked.has(r.key) ? 'bmf-picked' : undefined} style={{ cursor: 'pointer' }} onClick={() => setPanel(r.key)}>
                          {writable ? <td data-nosort onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`${r.name} 선택`} checked={picked.has(r.key)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(r.key); else n.delete(r.key); return n; })} /></td> : null}
                          <td data-sort={r.name}><span className="bmf-nm"><HostName dot={<StatusDot tone={rowTone(r)} title={rowDotTitle(r)} />} name={r.name} />{r.kind === 'esxi' ? <span className="badge gray" style={{ marginLeft: 4 }}>ESXi</span> : null}{r.tmpKey ? <TmpKeyBadge /> : null}</span>
                            {r.hw ? <OsLine os={r.hw.os} /> : null}</td>
                          {sel.type !== 'folder' || sub ? <td data-sort={r.place ? r.path : '￿'}>{r.place ? <span className="bmf-path" title={PLACE_LABEL[r.place]}>{pathText(r.path)}{r.place === 'rule' ? <span className="badge gray" style={{ marginLeft: 4 }}>규칙</span> : null}</span> : <span className="muted">(미분류)</span>}</td> : null}
                          <td data-sort={r.model || ''}>{r.model || '—'}{!d.scoped && r.serviceTag ? <div className="mono muted" style={{ fontSize: 11 }}>{r.serviceTag}</div> : null}</td>
                          {/* v3.3.0: iDRAC 열 하나에 요약 세 줄 + 주소(1440px 실측 — 주소를 '받는 길' 에 두면 표가 97px 넓어져 '전력' 이 가로 스크롤 뒤로 숨었다) */}
                          <td data-sort={hwSortKey(r.hw) ?? ''}><HwCell r={r} />
                            {r.addr ? <div title="관리 주소(iDRAC) — 관리자 판본">{d.scoped ? <span className="muted mono" style={{ fontSize: 11 }}>{r.addr}</span> : <IdracConnect addr={r.addr} name={r.name} corp={r.corp} small />}</div> : null}</td>
                          <td><SrcBadge src={r.src} />{r.agent ? <div className="muted mono bmf-agent" style={{ fontSize: 11 }} title={r.agent}>{r.agent}</div> : null}</td>
                          <td data-sort={r.faults ?? ''}>{r.faults == null ? <span className="muted">—</span> : r.faults > 0 ? <span className="badge red">{r.faults}건</span> : <span className="muted">없음</span>}<div className="bmf-hs-row">{/* v3.50 건강 점수 — 1440px 에 열을 더할 자리가 없어 이 칸 아래 줄에(Chromium 판독: 열을 더하면 전력 열이 밀려 잘렸다) */}{(() => { const h = healthCell(r.hs); return !h ? <span className="muted">—</span> : <span title={h.title} className="bmf-hs">{h.score == null ? <span className="muted">—</span> : <span className={`badge ${h.color}`}>{h.label}</span>}{h.unknown ? <span className="muted bmf-hs-u">못 읽음 {h.unknown}</span> : null}</span>; })()}</div></td>
                          <td data-sort={r.cpu ?? ''}><UsagePair cpu={r.cpu} mem={r.mem} usrc={r.usrc} why={r.why} /></td>
                          <td data-sort={r.watts ?? ''} style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{wattsText(r.watts)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </STable>
                )}
                <div className="muted" style={{ padding: '8px 14px', fontSize: 12 }}>
                  {rows.length > ROW_LIMIT ? `${rows.length}대 중 ${ROW_LIMIT}대만 그립니다(머리글을 누르면 전체를 정렬한 뒤 자릅니다 — 거르기로 좁히십시오). ` : `${rows.length}대 · `}
                  못 읽은 값(‘—’)은 평균 · 합계에 넣지 않습니다 · 행을 누르면 서버 상세{writable ? ' · 고르면 옮기기 · 빼기' : ''}
                </div>
                {missingHere.length ? (
                  <div style={{ padding: '8px 14px', borderTop: '1px solid var(--border)', fontSize: 12 }}>
                    <b>목록에 없는 등록 {missingHere.length}대</b>
                    <div className="flex wrap" style={{ gap: '4px 12px', marginTop: 4 }}>
                      {missingHere.slice(0, 30).map((x) => (
                        <span key={x.key} className="muted" title={x.state === 'held' ? (MISSING_WHY[x.why] || '판정 보류') : '출처를 다 읽었는데 목록에 없습니다'}>
                          <span className={`badge ${x.state === 'held' ? 'amber' : 'red'}`} style={{ marginRight: 4 }}>{x.state === 'held' ? '보류' : '없어짐'}</span>{x.name} · {pathText(x.path)}
                          {d.canWrite && corps.find((c) => c.vcenterId === x.corp)?.writable ? (
                            <button type="button" className="logout-btn" style={{ padding: '0 6px', fontSize: 11, marginLeft: 4 }} disabled={busy} title="이 등록만 지웁니다(서버는 그대로)"
                              onClick={() => op({ op: 'unassign', keys: [x.key] }, '목록에 없는 등록 하나를 지웠습니다.')}>지우기</button>
                          ) : null}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
              )}
            </>
          )}
        </div>
      </div>
      {panelRow ? <BmDrawer r={panelRow} rows={drawerRows} corps={corps} corpName={corpName} scoped={!!d.scoped} op={op} busy={busy} onClose={() => setPanel('')} onMove={setPanel} note={note} admin={!!d.admin} gen={`${d.rev ?? ''}:${d.at ?? ''}`} onChanged={() => load()}  healthRules={d.check?.health?.rules ? { ...d.check.health.rules, min: d.check.health.min || null } : null} faultsMeta={d.faultsMeta || null} /> : null}
      {ledger ? <AssetLedger meta={d.check?.assets} onClose={() => setLedger(false)} onChanged={() => load()} /> : null}
      {advLedger ? <AdvisoryLedger meta={d.check?.advisories} models={[...new Set((d.servers || []).filter((x) => x.kind === 'bm' && x.model).map((x) => String(x.model)))].slice(0, 500)} onClose={() => setAdvLedger(false)} onChanged={() => load()} /> : null}
      {powerCfg ? <RemotePowerSettings onClose={() => setPowerCfg(false)} /> : null}
      {evtCfg ? <EventSubSettings onClose={() => setEvtCfg(false)} /> : null}
      {bulk ? <BulkAdd init={bulk} d={d} corpName={corpName} op={op} busy={busy} onClose={() => setBulk(null)} /> : null}
    </div>
  );
}

function TreeNode({ on, depth, name, title, count, un, folder = false, onClick, toggle, opened, children, dnd = null, drop = '' }) {
  // v2.997: dnd = 끌기 · 놓기 이벤트(쓰기 가능한 법인 트리만) · drop = 'ok'(놓을 수 있는 곳 위) · 'no'(못 놓는 곳 위)
  return (
    <div className={`svcinv-tn${on ? ' on' : ''}${drop ? ` bmf-drop-${drop}` : ''}`} style={{ paddingLeft: 8 + depth * 14 }} role="button" tabIndex={0} aria-current={on ? 'true' : undefined} title={title || name}
      onClick={onClick} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }} {...(dnd || {})}>
      {toggle ? <span className="bmf-tw" role="button" tabIndex={-1} aria-label={opened ? '접기' : '펼치기'} onClick={(e) => { e.stopPropagation(); toggle(); }}>{opened ? '▾' : '▸'}</span> : <span className="bmf-tw" />}
      {un ? <span className="bmf-fo un" aria-hidden="true" /> : depth >= 2 || folder ? <span className="bmf-fo" aria-hidden="true" /> : null}
      <span className="nm" style={un ? { color: '#fbbf24' } : undefined}>{name}</span>
      {children}
      <span className="cnt">{count}</span>
    </div>
  );
}

function CorpTree({ corps, sel, setSel, open, setOpen, q, pick, onMove = null }) {
  const ql = q.trim().toLowerCase();
  const toggle = (vc) => setOpen((s) => { const n = new Set(s); if (n.has(vc)) n.delete(vc); else n.add(vc); return n; });
  // v2.997(폴더 끌어 옮기기): 끄는 폴더 { corp, path } · 위에 있는 곳 key. 쓰기 가능한 법인 · 거르기 글자가 없을 때만(걸러진 트리는 놓을 곳이 숨는다).
  const [drag, setDrag] = React.useState(null);
  const [over, setOver] = React.useState('');
  const dndFor = (c, path) => {
    if (!onMove || !c.writable || ql) return null;
    const paths = c.folders.map((f) => f.path);
    const key = `${c.vcenterId}|${path ?? ''}`;
    const target = path ?? '';
    const ok = () => !!drag && drag.corp === c.vcenterId && canMove(drag.path, target, paths).ok;
    return {
      ...(path != null ? { draggable: true, onDragStart: (e) => { setDrag({ corp: c.vcenterId, path }); try { e.dataTransfer.setData('text/plain', path); e.dataTransfer.effectAllowed = 'move'; } catch { /* 끌기 데이터는 보조 */ } }, onDragEnd: () => { setDrag(null); setOver(''); } } : {}),
      onDragOver: (e) => { if (!drag) return; if (ok()) { e.preventDefault(); try { e.dataTransfer.dropEffect = 'move'; } catch { /* */ } } if (over !== key) setOver(key); },
      onDragLeave: () => { if (over === key) setOver(''); },
      onDrop: (e) => { e.preventDefault(); const d = drag; setDrag(null); setOver(''); if (d && d.corp === c.vcenterId && canMove(d.path, target, paths).ok) onMove(c.vcenterId, d.path, target); },
    };
  };
  const dropOf = (c, path) => { const key = `${c.vcenterId}|${path ?? ''}`; if (!drag || over !== key) return ''; return drag.corp === c.vcenterId && canMove(drag.path, path ?? '', c.folders.map((f) => f.path)).ok ? 'ok' : 'no'; };
  return corps.map((c) => {
    const folders = ql ? c.folders.filter((f) => f.path.toLowerCase().includes(ql)) : c.folders;
    if (ql && !c.name.toLowerCase().includes(ql) && !folders.length) return null;
    const opened = open.has(c.vcenterId) || !!ql;
    const mainSrc = c.sources.edge ? 'edge' : c.sources.collector ? 'collector' : 'central';
    const expired = (c.agents || []).some((a) => a.expired);
    return (
      <React.Fragment key={c.vcenterId}>
        <TreeNode on={sel.type === 'corp' && sel.corp === c.vcenterId} depth={1} name={shortCorp(c.name)} title={c.name} count={c.total} opened={opened} toggle={() => toggle(c.vcenterId)}
          onClick={() => { setSel({ type: 'corp', corp: c.vcenterId }); pick(c.vcenterId); }} dnd={dndFor(c, null)} drop={dropOf(c, null)}>
          {expired ? <span className="badge amber" title="이 법인 서버를 보고하던 엣지의 보고가 만료됐습니다">만료</span> : <SrcBadge src={mainSrc} small />}
          {c.faults ? <StatusDot tone="red" title={`부품 장애 ${c.faults}대`} /> : null}
          <StackBar parts={[{ n: c.registered, c: 'var(--accent)' }, { n: c.unassigned, c: 'var(--amber)' }]} w={28} h={6} label={`등록 ${c.registered}, 미분류 ${c.unassigned}`} />
        </TreeNode>
        {opened ? folders.map((f) => (
          <TreeNode key={f.path} on={sel.type === 'folder' && sel.corp === c.vcenterId && sel.path === f.path} depth={1 + f.depth} name={f.name} count={f.total}
            onClick={() => setSel({ type: 'folder', corp: c.vcenterId, path: f.path })} dnd={dndFor(c, f.path)} drop={dropOf(c, f.path)}>
            {f.faults ? <StatusDot tone="red" title={`부품 장애 ${f.faults}대`} /> : null}
          </TreeNode>
        )) : null}
        {opened && c.unassigned && !ql ? <TreeNode on={sel.type === 'un' && sel.corp === c.vcenterId} depth={2} name="(미분류)" count={c.unassigned} un onClick={() => setSel({ type: 'un', corp: c.vcenterId })} /> : null}
      </React.Fragment>
    );
  });
}

function NameTree({ list, sel, setSel, q }) {
  const ql = q.trim().toLowerCase();
  const shown = ql ? list.filter((f) => f.path.toLowerCase().includes(ql)) : list;
  if (!shown.length) return <div className="muted" style={{ padding: '8px 12px', fontSize: 12 }}>폴더가 없습니다.</div>;
  return shown.map((f) => (
    <TreeNode key={f.path} on={sel.type === 'name' && sel.path === f.path} depth={f.depth} name={f.name} count={f.total} folder onClick={() => setSel({ type: 'name', path: f.path })}>
      <span className="muted" style={{ fontSize: 11, flex: 'none' }}>{f.corps}곳</span>
    </TreeNode>
  ));
}

function Crumb({ sel, corpName }) {
  const parts = [];
  if (sel.type === 'name') parts.push(<b key="n">전 법인</b>);
  else if (sel.type === 'nocorp') parts.push(<b key="x">(법인 미지정)</b>);
  else parts.push(<b key="c">{corpName(sel.corp)}</b>);
  if (sel.path) sel.path.split('\\').forEach((p, i) => { parts.push(<span key={`s${i}`} className="muted">›</span>); parts.push(<span key={`p${i}`} style={{ fontWeight: 600 }}>{p}</span>); });
  if (sel.type === 'un') { parts.push(<span key="s" className="muted">›</span>); parts.push(<b key="u" style={{ color: '#fbbf24' }}>(미분류)</b>); }
  return <span className="flex wrap" style={{ gap: 6, alignItems: 'center', fontSize: 15, minWidth: 0 }}>{parts}</span>;
}

/** 폴더 만들기 · 이름 바꾸기 · 삭제 · 구조 복사 입력 줄. */
function FolderForms({ form, setForm, fv, setFv, sel, op, busy, corps, corpName, folderN, ruleN, svcRuleN = 0, folderRegs, onRemoved, onRenamed, moveFolder }) {
  // 삭제 확인 수는 서버가 세는 것(그 폴더 아래 등록 — 목록에 없는 등록 · 하위 폴더 포함)과 같아야 한다(반증 3a 별건 — 손 등록 서버 행만 세서 늘 409). 서버가 주지 않으면 예전 셈
  const regs = Number.isFinite(folderRegs) ? folderRegs : folderN;
  const extra = Math.max(0, regs - folderN);
  if (!form) return null;
  const bar = { padding: '8px 14px', background: 'var(--panel-2)', alignItems: 'center' };
  if (form === 'folder') {
    return (
      <div className="flex wrap gap" style={bar}>
        <span className="muted" style={{ fontSize: 12 }}>새 폴더(구분자 \ · 최대 10단계)</span>
        <input className="input" autoFocus value={fv.path || ''} onChange={(e) => setFv({ ...fv, path: e.target.value })} placeholder="DB\Oracle RAC" aria-label="새 폴더 경로" style={{ maxWidth: 280 }} />
        <button type="button" className="login-btn" style={btn} disabled={busy || !trimPath(fv.path)} onClick={async () => {
          const path = trimPath(fv.path);
          const r = await op({ op: 'folder.add', corp: sel.corp, path }, `폴더 ‘${path}’ 을(를) 만들었습니다.`); if (r) setForm('');
        }}>만들기</button>
        <button type="button" className="logout-btn" style={btn} onClick={() => setForm('')}>취소</button>
      </div>
    );
  }
  if (form === 'rename') {
    return (
      <div className="flex wrap gap" style={bar}>
        <span className="muted" style={{ fontSize: 12 }}>‘{pathText(sel.path)}’ 새 이름(하위 폴더 · 등록 · 이 법인 규칙의 경로도 함께)</span>
        <input className="input" autoFocus value={fv.name || ''} onChange={(e) => setFv({ ...fv, name: e.target.value })} aria-label="새 폴더 이름" style={{ maxWidth: 220 }} />
        <button type="button" className="login-btn" style={btn} disabled={busy || !String(fv.name || '').trim()} onClick={async () => {
          const r = await op({ op: 'folder.rename', corp: sel.corp, path: sel.path, name: fv.name }, renameNote);
          if (r) { setForm(''); onRenamed(r.result?.path || sel.path); }
        }}>바꾸기</button>
        <button type="button" className="logout-btn" style={btn} onClick={() => setForm('')}>취소</button>
      </div>
    );
  }
  if (form === 'move') {
    // v2.997: 끌어 놓기의 대체(터치 · 키보드) — 같은 법인 폴더 중 놓을 수 있는 곳만
    const paths = (corps.find((c) => c.vcenterId === sel.corp)?.folders || []).map((f) => f.path);
    const targets = moveTargets(sel.path, paths);
    return (
      <div className="flex wrap gap" style={bar}>
        <span className="muted" style={{ fontSize: 12 }}>‘{pathText(sel.path)}’ 을(를) 옮길 곳(하위 폴더 · 등록 · 규칙도 함께)</span>
        {targets.length ? (
          <Select sort={false} className="input" aria-label="옮길 곳" value={fv.parent == null ? '\u0000' : fv.parent} onChange={(e) => setFv({ ...fv, parent: e.target.value === '\u0000' ? null : e.target.value })} style={{ maxWidth: 320 }}>
            <option value={'\u0000'}>옮길 곳 고르기</option>
            {targets.map((x) => <option key={x.parent || '(root)'} value={x.parent}>{x.label}</option>)}
          </Select>
        ) : <span className="muted" style={{ fontSize: 12 }}>옮길 수 있는 곳이 없습니다(같은 법인 안).</span>}
        <button type="button" className="login-btn" style={btn} disabled={busy || fv.parent == null} onClick={async () => { const ok = await moveFolder(sel.corp, sel.path, fv.parent, { confirm: false }); if (ok) setForm(''); }}>옮기기</button>
        <button type="button" className="logout-btn" style={btn} onClick={() => setForm('')}>취소</button>
      </div>
    );
  }
  if (form === 'remove') {
    return (
      <div className="flex wrap gap" style={{ ...bar, borderLeft: '3px solid var(--amber)' }}>
        <span style={{ fontSize: 12, flex: '1 1 300px', minWidth: 0 }}>
          폴더 ‘{pathText(sel.path)}’ 와(과) 하위 폴더를 지웁니다. 손 등록한 서버 <b>{folderN}</b>대는 지워지지 않고 <b>(미분류)</b>로 돌아갑니다
          {extra ? ` · 목록에 없는 등록(보류 · 없어짐 · 옛 키) ${extra}개는 함께 지워집니다` : ''}
          {ruleN ? ` · 자동 규칙으로 들어온 ${ruleN}대는 그 규칙(이 법인 규칙)과 함께 빠집니다 — 전 법인 규칙이 이 경로를 가리키면 폴더가 다시 생길 수 있습니다` : ''}.
          {svcRuleN ? ` 접어 둔 앞 서비스 인벤토리의 물리서버 폴더 규칙 ${svcRuleN}개가 이 경로를 가리킵니다 — 그 규칙은 지우지 않으며, 지금의 서비스 인벤토리 화면에는 영향이 없습니다.` : ''}
        </span>
        <button type="button" className="logout-btn" style={{ ...btn, color: 'var(--red)' }} disabled={busy} onClick={async () => {
          const r = await op({ op: 'folder.remove', corp: sel.corp, path: sel.path, expect: regs }, (x) => removeNote(pathText(sel.path), x));
          if (r) { setForm(''); onRemoved(); }
        }}>{folderN}대를 미분류로 돌리고 삭제</button>
        <button type="button" className="logout-btn" style={btn} onClick={() => setForm('')}>취소</button>
      </div>
    );
  }
  if (form === 'copy') {
    const from = corps.filter((c) => c.vcenterId !== sel.corp && c.folders.length);
    return (
      <div className="flex wrap gap" style={bar}>
        <span className="muted" style={{ fontSize: 12 }}>다른 법인의 폴더 구조(빈 폴더)를 이 법인에 복사합니다 — 서버 등록은 복사하지 않습니다</span>
        <Select className="select" value={fv.from || ''} onChange={(e) => setFv({ ...fv, from: e.target.value })} aria-label="복사할 법인" style={{ maxWidth: 240 }}>
          <option value="">법인 고르기…</option>
          {from.map((c) => <option key={c.vcenterId} value={c.vcenterId}>{c.name} · 폴더 {c.folders.length}개</option>)}
        </Select>
        <button type="button" className="login-btn" style={btn} disabled={busy || !fv.from} onClick={async () => {
          const r = await op({ op: 'folder.copy', from: fv.from, to: sel.corp }, `${corpName(fv.from)} 의 폴더 구조를 복사했습니다.`); if (r) setForm('');
        }}>복사</button>
        <button type="button" className="logout-btn" style={btn} onClick={() => setForm('')}>취소</button>
      </div>
    );
  }
  return null;
}

/** 고른 서버 — 같은 법인의 다른 폴더로 옮기기 · 폴더에서 빼기. */
function SelBar({ picked, folders, sel, op, busy, onDone }) {
  const [to, setTo] = useState('');
  const manual = picked.filter((r) => r.place === 'manual').length;
  const rule = picked.filter((r) => r.place === 'rule').length;
  return (
    <div className="flex wrap gap bmf-selbar">
      <b>{picked.length}대 선택</b>
      <Select className="select" value={to} onChange={(e) => setTo(e.target.value)} aria-label="옮길 폴더" style={{ maxWidth: 260 }}>
        <option value="">옮길 폴더…</option>
        {folders.filter((p) => !(sel.type === 'folder' && p === sel.path)).map((p) => <option key={p} value={p}>{pathText(p)}</option>)}
      </Select>
      <button type="button" className="login-btn" style={btn} disabled={busy || !to} onClick={async () => {
        const r = await op({ op: 'assign', corp: sel.corp, path: to, keys: picked.map((x) => x.key), moveExisting: true, createMissing: false }, `${picked.length}대를 ‘${pathText(to)}’ 로 옮겼습니다.`);
        if (r) { setTo(''); onDone(); }
      }}>옮기기</button>
      <button type="button" className="logout-btn" style={btn} disabled={busy || !manual} title={rule ? `자동 규칙으로 들어온 ${rule}대는 뺄 수 없습니다(규칙이 다시 넣습니다 — 규칙을 지우거나 다른 폴더로 손 등록)` : undefined} onClick={async () => {
        const r = await op({ op: 'unassign', keys: picked.filter((x) => x.place === 'manual').map((x) => x.key) }, `${manual}대를 폴더에서 뺐습니다((미분류)로).`);
        if (r) onDone();
      }}>폴더에서 빼기{manual !== picked.length ? ` (${manual}대)` : ''}</button>
    </div>
  );
}

/** 전체 — 법인별 현황 · 미분류 묶음 · 법인 불일치 · 없어짐 정리 · 자동 규칙. */
function Overview({ d, corps, corpName, setSel, pick, op, busy, openBulk }) {
  const now = Date.now();
  const ghosts = (d.missing || []).filter((x) => x.state === 'ghost');
  const [prune, setPrune] = useState(null);
  return (
    <>
      <div className="card" style={{ minWidth: 0 }}>
        <div className="flex wrap gap" style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
          <b>법인별 현황</b><span className="muted" style={{ fontSize: 12 }}>엣지 · 수집 서버가 보고한 서버도 중앙에서 폴더에 넣습니다(등록 정보는 중앙에만 저장)</span>
        </div>
        {!corps.length ? <div className="muted" style={{ padding: 16 }}>범위 안에 물리서버가 있는 법인이 없습니다.</div> : (
          <STable className="table bmf-t" minWidth={700}>
            <thead><tr><th>법인</th><th>받는 길</th><th>물리서버</th><th>폴더 등록 / 미분류</th><th>폴더</th><th>부품 장애</th><th>보류 · 없어짐</th></tr></thead>
            <tbody>
              {corps.map((c) => (
                <tr key={c.vcenterId} style={{ cursor: 'pointer' }} title={c.unassigned ? '누르면 이 법인의 미분류 서버' : '누르면 이 법인'}
                  onClick={() => { setSel(c.unassigned ? { type: 'un', corp: c.vcenterId } : { type: 'corp', corp: c.vcenterId }); pick(c.vcenterId); }}>
                  <td data-sort={c.name}><b>{shortCorp(c.name)}</b></td>
                  <td>
                    <span className="flex wrap" style={{ gap: 4, alignItems: 'center' }}>
                      {['central', 'edge', 'collector'].filter((k) => c.sources[k]).map((k) => <span key={k} style={{ whiteSpace: 'nowrap' }}><SrcBadge src={k} /> <span className="muted" style={{ fontSize: 11 }}>{c.sources[k]}</span></span>)}
                    </span>
                    {(c.agents || []).filter((a) => !a.agent.startsWith('collector:')).slice(0, 3).map((a) => (
                      <div key={a.agent} className="muted" style={{ fontSize: 11 }}><span className="mono">{a.agent}</span> · {a.expired ? <span style={{ color: '#fbbf24' }}>보고 만료</span> : `보고 ${ageText(a.at, now)}`}{a.sync === undefined ? null : <span title="엣지 전달 — 그 엣지가 폴더 사본을 받아 간 시각 · 지금 판인가(엣지는 가진 판을 다음 받기에 알린다)"> · 폴더 전달 {a.sync ? `${ageText(a.sync.at, now)}${a.sync.current ? '(최신)' : '(이전 판)'}` : '모름'}</span>}</div>
                    ))}
                  </td>
                  <td data-sort={c.bm}>{c.bm}{c.esxiPlaced ? <span className="muted" style={{ fontSize: 11 }}> + ESXi {c.esxiPlaced}</span> : null}</td>
                  <td data-sort={c.unassigned}><span className="flex" style={{ gap: 8, alignItems: 'center' }}><StackBar parts={[{ n: c.registered, c: 'var(--accent)' }, { n: c.unassigned, c: 'var(--amber)' }]} w={92} h={7} label={`등록 ${c.registered}, 미분류 ${c.unassigned}`} /><span style={{ whiteSpace: 'nowrap' }}>{c.registered} / <span style={{ color: c.unassigned ? '#fbbf24' : undefined }}>{c.unassigned}</span></span></span></td>
                  <td data-sort={c.folders.length}>{c.folders.length}</td>
                  <td data-sort={c.faults}>{c.faults ? <span className="badge red">{c.faults}</span> : null}{c.faultsUnknown ? <span className="muted" style={{ marginLeft: c.faults ? 4 : 0 }} title="부품 장애를 못 읽은 서버 — 장애에도 정상에도 넣지 않습니다">{c.faults ? '' : '— '}(모름 {c.faultsUnknown})</span> : c.faults ? null : 0}</td>
                  <td data-sort={c.held + c.ghosts}>{c.held || c.ghosts ? <span>{c.held ? <span className="badge amber">보류 {c.held}</span> : null} {c.ghosts ? <span className="badge red">없어짐 {c.ghosts}</span> : null}</span> : <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </STable>
        )}
        <div className="muted" style={{ padding: '8px 14px', fontSize: 12 }}>
          {!d.scoped && d.noCorp ? `법인 미지정 ${d.noCorp}대는 폴더에 넣을 수 없습니다 — 통합 서버 인벤토리에서 법인을 먼저 정하십시오. ` : ''}
          행을 누르면 그 법인의 미분류 서버 · 보류 = 서버 목록 출처를 못 읽어 판정을 미룬 등록(지우지 않음) · 없어짐 = 출처를 다 읽었는데 목록에 없는 등록.
        </div>
      </div>

      {d.prefixGroups?.length ? (
        <div className="card" style={{ minWidth: 0 }}>
          <div className="flex wrap gap" style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
            <b>이름 앞부분이 같은 미분류 서버</b><span className="muted" style={{ fontSize: 12 }}>누르면 ‘서버 찾아 등록’ 이 그 글자로 열립니다(자동으로 등록하지 않습니다)</span>
          </div>
          <div className="bmf-groups">
            {d.prefixGroups.map((g) => (
              <div key={g.prefix} className="bmf-group">
                <span className="flex" style={{ gap: 6, alignItems: 'center', minWidth: 0 }}><span className="mono bmf-tag">{g.prefix}*</span><span className="badge gray" style={{ marginLeft: 'auto' }}>{g.n}대</span></span>
                <span className="muted" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.corps.length === 1 ? corpName(g.corps[0]) : `법인 ${g.corps.length}곳`}</span>
                {d.canWrite ? <button type="button" className="logout-btn" style={{ padding: '4px 8px', fontSize: 12 }} onClick={() => openBulk({ corp: g.corps.length === 1 ? g.corps[0] : '', text: g.prefix, unassigned: true })}>찾아 등록…</button> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {d.mismatch?.length ? (
        <div className="card" style={{ padding: '10px 14px', borderLeft: '3px solid var(--amber)', fontSize: 13, minWidth: 0 }}>
          <b>법인이 바뀐 서버 {d.mismatch.length}대</b> — 등록한 법인과 지금 법인이 달라 예전 폴더 등록을 적용하지 않고 (미분류)로 둡니다. 새 법인 폴더로 다시 등록하거나 예전 등록을 지우십시오.
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{d.mismatch.slice(0, 10).map((x) => `${corpName(x.was) || '?'}${x.path ? ` › ${pathText(x.path)}` : ''} → ${x.corp ? corpName(x.corp) : '(법인 모름)'}`).join(' · ')}</div>
          {d.canWrite ? <button type="button" className="logout-btn" style={{ ...btn, marginTop: 6 }} disabled={busy} onClick={() => op({ op: 'unassign', keys: d.mismatch.map((x) => x.key) }, '예전 법인 등록을 지웠습니다.')}>예전 등록 지우기</button> : null}
        </div>
      ) : null}

      {ghosts.length && d.canWrite ? (
        <div className="card" style={{ padding: '10px 14px', borderLeft: '3px solid var(--red)', fontSize: 13, minWidth: 0 }}>
          <b>없어진 서버 {ghosts.length}대</b> — 서버 목록 출처를 다 읽었는데 목록에 없는 등록입니다. {ghosts.slice(0, 6).map((x) => x.name).join(' · ')}{ghosts.length > 6 ? ' …' : ''}
          <div className="flex wrap gap" style={{ marginTop: 6, alignItems: 'center' }}>
            {!prune ? (
              <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={async () => {
                try { const r = await postJson('/tools/bm-folders/op', { op: 'ghost.prune', dry: true }); if (r?.ok) setPrune(r.result); } catch (e) { setPrune({ error: opErrorText(e) }); }
              }}>정리 미리보기</button>
            ) : prune.error ? <span style={{ color: 'var(--red)' }}>{prune.error}</span> : (
              <>
                <span>쓰기 범위 안 {prune.n}건을 지웁니다(미리 본 목록과 달라진 키는 지우지 않습니다){prune.held ? ` · 보류 ${prune.held}건은 그대로` : ''}.</span>
                <button type="button" className="logout-btn" style={{ ...btn, color: 'var(--red)' }} disabled={busy || !prune.n} onClick={async () => { const r = await op({ op: 'ghost.prune', keys: prune.keys }, '없어진 서버 등록을 정리했습니다.'); if (r) setPrune(null); }}>{prune.n}건 정리</button>
                <button type="button" className="logout-btn" style={btn} onClick={() => setPrune(null)}>취소</button>
              </>
            )}
          </div>
        </div>
      ) : null}

      <RulesCard d={d} corps={corps} corpName={corpName} op={op} busy={busy} />
    </>
  );
}

/** 자동 규칙 — 이름에 글자가 들어가면 그 폴더(꺼진 채 시작 · 켜기는 전체 범위 관리자). */
function RulesCard({ d, corps, corpName, op, busy }) {
  const [v, setV] = useState({ corp: '', value: '', path: '' });
  const rules = d.rules || [];
  const writableCorps = corps.filter((c) => c.writable);
  const canAdd = d.canFleet || writableCorps.length;
  if (!rules.length && !canAdd) return null;
  return (
    <div className="card" style={{ minWidth: 0 }}>
      <div className="flex wrap gap" style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
        <b>자동 규칙</b>
        <span className={`badge ${d.settings?.autoRules ? 'green' : 'gray'}`}>{d.settings?.autoRules ? '켜짐' : '꺼짐'}</span>
        <span className="muted" style={{ fontSize: 12 }}>이름에 글자가 들어간 미분류 서버를 그 법인의 폴더에 넣습니다(정규식 아님 · 손 등록이 먼저 · 베어메탈만)</span>
        <span style={{ flex: 1 }} />
        {d.canFleet ? (
          <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => op({ op: 'settings', autoRules: !d.settings?.autoRules }, `자동 규칙을 ${d.settings?.autoRules ? '껐' : '켰'}습니다.`)}>{d.settings?.autoRules ? '끄기' : '켜기'}</button>
        ) : <span className="muted" style={{ fontSize: 12 }}>켜기 · 끄기는 전체 범위 관리자</span>}
      </div>
      {rules.length ? (
        <STable className="table bmf-t" minWidth={560}>
          <thead><tr><th>법인</th><th>이름에 들어가면</th><th>넣을 폴더</th><th>만든 사람</th><th data-nosort /></tr></thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.id}>
                <td>{r.corp === '*' ? <span className="badge blue">전 법인</span> : corpName(r.corp)}</td>
                <td className="mono">{r.value}</td>
                <td>{pathText(r.path)}</td>
                <td className="muted">{r.by || '—'}</td>
                <td data-nosort>{r.writable ? <button type="button" className="logout-btn" style={{ padding: '3px 8px', fontSize: 12 }} disabled={busy} onClick={() => op({ op: 'rule.remove', id: r.id }, '규칙을 지웠습니다.')}>지우기</button> : null}</td>
              </tr>
            ))}
          </tbody>
        </STable>
      ) : <div className="muted" style={{ padding: '10px 14px', fontSize: 13 }}>규칙이 없습니다. ‘서버 찾아 등록’ 에서 조건을 규칙으로 저장하거나 아래에서 만듭니다.</div>}
      {canAdd ? (
        <div className="flex wrap gap" style={{ padding: '8px 14px', alignItems: 'center', borderTop: '1px solid var(--border)' }}>
          <Select className="select" value={v.corp} onChange={(e) => setV({ ...v, corp: e.target.value })} aria-label="규칙 법인" style={{ maxWidth: 200 }}>
            <option value="">법인 고르기…</option>
            {d.canFleet ? <option value="*">전 법인</option> : null}
            {writableCorps.map((c) => <option key={c.vcenterId} value={c.vcenterId}>{c.name}</option>)}
          </Select>
          <input className="input" value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} placeholder="이름에 들어가면(예: ora)" aria-label="규칙 글자" style={{ maxWidth: 180 }} />
          <input className="input" value={v.path} onChange={(e) => setV({ ...v, path: e.target.value })} placeholder="넣을 폴더(예: DB\Oracle RAC)" aria-label="넣을 폴더" style={{ maxWidth: 240 }} />
          <button type="button" className="login-btn" style={btn} disabled={busy || !v.corp || !v.value.trim() || !v.path.trim()} onClick={async () => {
            const r = await op({ op: 'rule.add', corp: v.corp, value: v.value, path: trimPath(v.path) }, `규칙을 만들었습니다${d.settings?.autoRules ? '' : ' — 자동 규칙이 꺼져 있어 켜야 적용됩니다'}.`);
            if (r) setV({ corp: v.corp, value: '', path: '' });
          }}>규칙 만들기</button>
        </div>
      ) : null}
    </div>
  );
}

/** 저장한 보기 — 고르기 · 지금 보기 저장(이름) · 지우기. 이 브라우저에만 저장된다(다른 사람 · 다른 기기와 나누지 않는다). */
function ViewsMenu({ views, viewName, onPick, onSave, onRemove }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  return (
    <span className="flex wrap" style={{ gap: 6, alignItems: 'center', minWidth: 0 }}>
      <Select className="select" value={viewName} onChange={(e) => onPick(e.target.value)} aria-label="저장한 보기" style={{ maxWidth: 180 }} title="저장한 보기 — 이 브라우저에만 저장됩니다">
        <option value="">보기 고르기…</option>
        {views.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
      </Select>
      {naming ? (
        <>
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="보기 이름" aria-label="보기 이름" maxLength={40} style={{ maxWidth: 150 }}
            onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) { onSave(name.trim()); setNaming(false); setName(''); } if (e.key === 'Escape') setNaming(false); }} />
          <button type="button" className="login-btn" style={{ padding: '5px 10px' }} disabled={!name.trim()} onClick={() => { onSave(name.trim()); setNaming(false); setName(''); }}>저장</button>
          <button type="button" className="logout-btn" style={{ padding: '5px 10px' }} onClick={() => setNaming(false)}>취소</button>
        </>
      ) : (
        <>
          <button type="button" className="logout-btn" style={{ padding: '5px 10px' }} onClick={() => { setNaming(true); setName(viewName || ''); }} title="지금 고른 노드 · 보기 방식 · 거르기 · 묶기 · 색을 이름으로 저장">보기 저장</button>
          {viewName ? <button type="button" className="logout-btn" style={{ padding: '5px 10px' }} onClick={() => onRemove(viewName)}>지우기</button> : null}
        </>
      )}
    </span>
  );
}

/** 좁은 화면(640px 이하) 목록 — 서버 한 대 = 카드 두 줄(이름 · 받는 길 / 모델 · 사용률 · 전력). 고르기는 44px 칸. */
function NarrowList({ rows, writable, picked, setPicked, onOpen, scoped }) {
  return (
    <div className="bmf-cards">
      {rows.map((r) => (
        <div key={r.key} className={`bmf-card${picked.has(r.key) ? ' picked' : ''}`}>
          {writable ? (
            <label className="bmf-card-chk" onClick={(e) => e.stopPropagation()}>
              <input type="checkbox" aria-label={`${r.name} 선택`} checked={picked.has(r.key)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(r.key); else n.delete(r.key); return n; })} />
            </label>
          ) : null}
          <button type="button" className="bmf-card-body" onClick={() => onOpen(r.key)}>
            <span className="l1"><StatusDot tone={rowTone(r)} title={rowDotTitle(r)} /><b>{r.name}</b>
              {r.faults > 0 ? <span className="badge red">{r.faults}건</span> : null}<span style={{ marginLeft: 'auto' }}><SrcBadge src={r.src} small /></span></span>
            <span className="l2">{[r.place ? pathText(r.path) : '(미분류)', r.model, !scoped ? r.serviceTag : ''].filter(Boolean).join(' · ')}</span>
            <span className="l2">{r.cpu == null && r.mem == null && r.why?.code ? `사용률 — ${whyShort(r.why)}` : <>CPU {pctText(r.cpu)} · 메모리 {pctText(r.mem)}</>} · {wattsText(r.watts)}{SRC_SHORT[rowSrcClass(r)] ? ` · ${SRC_SHORT[rowSrcClass(r)]}` : ''}</span>
            {r.hw ? <span className="l2">{hwCardText(r.hw)}</span> : null}
            {/* v3.50 건강 점수 — 400px 카드에도(반증 B13). 이름 줄에 두면 서버 이름이 잘려(Chromium 판독) 아랫줄에 · 점수가 없으면 그리지 않는다 */}
            {(() => { const h = healthCell(r.hs); return h && h.score != null ? <span className="l2" title={h.title}><span className={`badge ${h.color}`}>건강 {h.label}</span>{h.unknown ? <span className="muted"> 못 읽음 {h.unknown}</span> : null}</span> : null; })()}
          </button>
        </div>
      ))}
    </div>
  );
}

/** v2.993(출처 색 — 설계 bm-folders §13 ①): 표 위 '사용률을 읽은 곳' 개수 띠. 출처가 하나도 없으면 그리지 않는다. */
function SrcSummary({ rows }) {
  const c = srcCounts(rows);
  const items = [['os', 'OS(SSH)'], ['idrac', 'iDRAC'], ['vcenter', 'vCenter'], ['mixed', '지표마다 다름'], ['none', '없음'], ['unknown', '출처 모름']].filter(([k]) => c[k]);
  if (!c.os && !c.idrac && !c.vcenter && !c.mixed) return null;
  return (
    <div className="bmf-rsum" role="group" aria-label="사용률을 읽은 곳">
      <span className="muted">사용률을 읽은 곳</span>
      {items.map(([k, lb]) => (
        <span key={k} className="it">
          {k === 'mixed' ? <><span className="bmf-sw" style={{ background: SRC_COLOR.os }} /><span className="bmf-sw" style={{ background: SRC_COLOR.idrac }} /></> : <span className={`bmf-sw${SRC_COLOR[k] ? '' : ' none'}`} style={SRC_COLOR[k] ? { background: SRC_COLOR[k] } : undefined} />}
          {lb} <b>{c[k]}</b>
        </span>
      ))}
      <span className="muted" style={{ marginLeft: 'auto' }}>OS 를 먼저 읽고, 안 되거나 값이 없으면 iDRAC 값을 씁니다 — 막대 색과 표지가 출처입니다(지표마다 따로)</span>
    </div>
  );
}

/** v2.994(값 없음 사유 — 설계 §12): 값이 없는 칸의 사유별 개수 띠 — 누르면 그 사유의 서버만(다시 누르면 풂). 사유가 없으면 그리지 않는다. */
function WhyBand({ rows, quick, setQuick }) {
  const bands = whyBands(rows);
  if (!bands.length) return null;
  return (
    <div className="bmf-wband" role="group" aria-label="값이 없는 칸의 이유">
      <span className="muted">값이 없는 칸의 이유</span>
      {bands.map((b) => {
        const k = `why:${b.code}`;
        return (
          <button key={b.code} type="button" className={`bmf-chip${quick === k ? ' on' : ''}`} aria-pressed={quick === k} onClick={() => setQuick(quick === k ? '' : k)} title={`${b.l} ${b.a}`.trim()}>
            <span className={`bmf-wd ${b.cls}`} style={{ background: WHY_DOT[b.cls], marginRight: 5 }} aria-hidden="true" />{b.s} {b.n}
          </button>
        );
      })}
    </div>
  );
}

const HW_HEAD = { minWidth: 96 };   // 하드웨어 세 줄이 ' · ' 마다 접혀 6줄이 되지 않게 — 여유가 있는 다른 열(사용률)에서 폭을 가져온다(1440px 실측)
const HEAD_WRAP = { whiteSpace: 'normal', wordBreak: 'keep-all' };   // 한글 머리글은 낱말 사이에서만 접는다('부품 장/애' 로 끊기지 않게 — 판독)
/** v3.3.0: 하드웨어(iDRAC) 칸 — CPU · 메모리 / 디스크 / NIC · FC HBA 세 줄. 베어메탈인데 요약이 없으면 '—' 와 이유(툴팁). ESXi 행은 '—'. */
function HwCell({ r }) {
  if (r.kind !== 'bm') return <span className="muted" title="ESXi 호스트는 호스트 화면에서 봅니다">—</span>;
  if (r.hw === undefined) return <span className="muted" title={HW_FAIL}>—</span>;   // 서버가 이번 응답에 요약을 싣지 못함(반증 F11 — '인벤토리 없음' 으로 단정하지 않는다)
  const L = hwLines(r.hw, { compact: true });
  if (!L) return <span className="muted" title={hwWhyText(r)}>— <span style={{ fontSize: 11 }}>{r.hwVia === 'edge' ? '엣지 미전송' : '인벤토리 없음'}</span></span>;
  // 줄 안의 ' · ' 에서만 접힌다(값 하나 — '2×32C' · '16.3 TB' — 는 쪼개지 않는다): 1440px 에서 표가 영역보다 넓어져 '전력' 이 가로 스크롤 뒤로 숨지 않게(실측)
  const seg = (txt) => String(txt).split(' · ').map((x, i, a) => <React.Fragment key={i}><span className="seg">{x}</span>{i < a.length - 1 ? ' · ' : ''}</React.Fragment>);
  return <span className="bmf-hw" title="iDRAC 인벤토리 요약 — CPU · 메모리 / 디스크 / NIC · FC HBA"><span className="l">{seg(L.l1)}</span><span className="l muted">{seg(L.l2)}</span><span className="l muted">{seg(L.l3)}</span></span>;
}
/** 본 표 이름 칸 — 상태 점 + 호스트 이름. 이름은 구분 글자(. - _) 뒤에서만 줄을 바꾼다(<wbr> — 복사한 이름은 그대로 · 낱말 가운데는 끊지 않는다).
 *  점과 이름은 한 줄 묶음(bmf-nm-k — 점이 이름에서 떨어지지 않음), 이름은 그 안에서 접힌다(bmf-nm-n).
 *  v3.133 반증 M3: 이름을 통째로 nowrap 으로 묶은 첫 판은 'bm-ap-northeast-hanadb01'(24자) 하나로 1440 표가 다시 넘쳤다(817 / 807). */
function HostName({ dot, name }) {
  return <span className="bmf-nm-k">{dot}<span className="bmf-nm-n">{hostSegments(name).map((p, i) => <React.Fragment key={i}>{i ? <wbr /> : null}{p}</React.Fragment>)}</span></span>;
}
/** v3.3.0: 이름 아래 OS(iDRAC 보고) — 없으면 'OS —'(이유는 툴팁). */
function OsLine({ os }) {
  const o = osText(os);
  return <div className="muted" style={{ fontSize: 11, marginTop: 1 }} title={o.full || OS_WHY}>{o.short || 'OS —'}</div>;
}
/** 좁은 화면 카드 한 줄 — '2×24C · 1 TB · SSD 2 · 960 GB · 25G×2 · RHEL 9.2'. */
function hwCardText(hw) {
  const L = hwLines(hw); const o = osText(hw?.os);
  return [L?.l1, L?.l2, L?.l3, o.short].filter((x) => x && x !== '—').join(' · ') || '하드웨어 —';
}

/** v2.995(묶음 C): 서비스 태그를 아직 읽지 못한 서버 — 임시 키(이름 기반)로 등록된다. 태그가 읽히면 등록이 태그 키로 저절로 옮겨 간다. */
function TmpKeyBadge() {
  return <span className="badge gray" style={{ marginLeft: 4, fontSize: 10.5 }} title={TMPKEY_NOTE}>태그 없음</span>;
}


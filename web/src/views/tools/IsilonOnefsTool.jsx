/**
 * 특수 기능 '아이실론 OneFS' — OneFS 웹 관리 화면에 들어가지 않고 같은 메뉴를 포탈 안에서 쓴다.
 *
 * 사용자 요청(2026-12-13): "스토리지 정보의 아이실론 메뉴에 oneFS 메뉴와 동일한 메뉴 추가 — onefs 웹 페이지 들어가지 않고 내부에서 모든 동일한 기능".
 * v3.108.0 재구현(2026-12-19 사용자 지적 "처음에 설계한 화면과 구현된 화면이 많이 달라" — 시안을 임의로 바꾸거나 뺐다):
 *   화면은 컨펌한 시안 docs/design/isilon-onefs/Main.dc.html · Change.dc.html 그대로다 —
 *   머리말 · 작업 방식 · 법인/클러스터 선택 · 상태 줄 · 변경 띠 · 그룹/메뉴(표시) · 대시보드 카드와 노드 표 · 제목 줄(탭 · 존 · 검색 · 만들기) ·
 *   시안 모양의 표(보기 · 수정 · 삭제 글자 단추) · 오른쪽 패널(보기 · 변경 3단계) · 범례.
 *   사용자 결정(같은 날): 탭 · 동작 구성은 v3.89.0 그대로 · SMB 탭 단추는 제목 줄 오른쪽 · 쿼터 행에 '삭제' 를 둔다.
 *
 * 설계(바뀌지 않은 것):
 *  · 메뉴 · 탭 · 동작은 서버 카탈로그(GET /tools/isilon-onefs/catalog — onefs/menu.js) 하나 — 화면은 그것을 그린다.
 *  · 값은 탭을 열 때만 읽는다(폴링 없음 — 마운트 1회 + '이 화면 다시 읽기'). 엣지 장비는 그 법인 엣지가 로컬에서 읽어 회신한다.
 *  · 대시보드의 용량 · 노드 · 처리량은 스토리지 수집 스냅샷(/summary — 장비에 새로 접속하지 않음), 이벤트 · 드라이브 · 연결 수는 그 탭을 읽는다.
 *  · 늦게 온 이전 응답은 버린다(요청 키 대조). 실패해도 직전 표를 지우지 않는다.
 *  · 반증 C1 · C2: 응답은 읽은 선택(장비 · 메뉴 · 탭)에 묶고, 읽는 중 · 다른 선택의 표 · 존만 바뀐 상태에서는 동작을 잠근다. 변경에는 읽은 존을 싣는다.
 *  · 변경은 '변경 작업 열기'(슈퍼 관리자 · 15분) → 패널 ① 입력 → ② 확인(보낼 요청 · 클러스터 이름 · 위험 작업은 OTP) → ③ 실행 · 결과(진행 줄 · 다시 읽어 확인 · 감사 줄).
 *  · 판정 · 문구는 onefsText.js · onefsView.js(순수 — 시험).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, sendJson, sendJsonStatus } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import EscClose from '../../components/EscClose.jsx';
import { backdropClose } from '../../components/backdropClose.js';
import { hashSegments } from '../../hooks/hashTab.js';
import {
  rowsOf, pickColumns, getPath, cellText, sortValue, objectOf, objectRows, editFields, diffChanges, initialForm, octalKeys, changeOutcome,
  resultTitle, waitMs, WRITE_WINDOW_MS, OCTAL_PH,
} from './onefsText.js';
import * as V from './onefsView.js';
import './isilonOnefs.css';

const DEV_KEY = 'onefs.device';
const NO_CORP = '법인 미지정';
const enc = encodeURIComponent;
const corpOf = (d) => d?.datacenter || NO_CORP;
const DOT = { done: '#4ade80', wait: '#64748b', warn: '#fbbf24', bad: '#f87171' };
/** v3.114.0 반증 2: 변경 작업 창(시한 · '조회 전용')이 닫히면 열린 변경 패널도 다음 · 실행을 잠근다(입력은 그대로 둔다). */
const CLOSED = `변경 작업 창(${Math.round(WRITE_WINDOW_MS / 60_000)}분)이 닫혀 실행할 수 없습니다 — 클러스터에는 아무것도 보내지 않았습니다. 이 패널을 닫고 위의 ‘변경 작업 열기’ 를 다시 누른 뒤 처음부터 하세요.`;
const PERM_TONE = { full: 'ok', change: 'info', read: 'unk' };
const PERM_KO = { full: '전체', change: '변경', read: '읽기' };

const Tag = ({ tone, children, title }) => <span className={`ofs-tag ${tone || 'unk'}`} title={title}>{children}</span>;
const Bar = ({ pct, color }) => (pct === null || pct === undefined
  ? <span className="ofs-muted">—</span>
  : <span className="ofs-bar" role="img" aria-label={`${Math.round(pct)}%`}><i style={{ width: `${pct}%`, background: color }} /></span>);
const rowTh = { scope: 'row' };

/**
 * 상태 줄의 연결 태그 — 자기 시계로 다시 판정한다(v3.114.0 반증 재확인 8: 화면 시계가 연 시각에 멈춰 오래 열어 둔 화면이 '연결 정상' 에 머물렀다).
 *   요약이 바뀌면 그 시각으로, 그 뒤 CONN_TICK_MS 마다 — 이 태그만 다시 그린다(목록 · 대시보드는 다시 그리지 않는다).
 */
const CONN_TICK_MS = 60_000;
function ConnTag({ summary, judge, agent, title }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { setNow(Date.now()); }, [summary, judge, agent]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), CONN_TICK_MS);
    return () => clearInterval(t);
  }, []);
  const conn = V.connTag(summary, { judge, agent, now });
  return <Tag tone={conn.tone} title={title}>{conn.label}</Tag>;
}

function deviceFromHash() {
  const segs = hashSegments(window.location.hash);
  return segs[0] === 'tools' && segs[1] === 'isilon-onefs' && segs[2] === 'd' && segs[3] ? decodeURIComponent(segs[3]) : '';
}
async function readTab(dev, cat, args) {
  try {
    return await fetchJson(`/tools/isilon-onefs/${enc(dev.id)}/read`, args, undefined, { timeoutMs: waitMs(cat?.limits, 'read'), retries: 0 });
  } catch (e) { return { ok: false, code: 'error', reason: String(e?.message || e) }; }
}

export default function IsilonOnefsTool() {
  const [cat, setCat] = useState(null);
  const [devices, setDevices] = useState(null);
  const [err, setErr] = useState(null);
  const [devId, setDevId] = useState(() => deviceFromHash() || (() => { try { return localStorage.getItem(DEV_KEY) || ''; } catch { return ''; } })());
  const [group, setGroup] = useState('dashboard');
  const [menuKey, setMenuKey] = useState('overview');
  const [tabKey, setTabKey] = useState('');
  const [zone, setZone] = useState('');
  const [path, setPath] = useState('/ifs');
  const [q, setQ] = useState('');
  const [read, setRead] = useState({ key: '', loading: false, res: null });
  const [sum, setSum] = useState({ dev: '', loading: false, v: null, err: null, judge: null, agent: '' });
  const [dash, setDash] = useState({ dev: '', loading: false, events: null, drives: null, clients: null });
  const [zones, setZones] = useState({ dev: '', list: null, failed: false });
  const [writeUntil, setWriteUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [panel, setPanel] = useState(null);   // { mode:'view', row } | { mode:'change', a, row, zone }
  const [nonce, setNonce] = useState(0);
  const reqKey = useRef('');
  const sumKey = useRef('');
  const dashKey = useRef('');
  const doReadRef = useRef(null);
  const zonesFor = useRef('');

  useEffect(() => {
    let dead = false;
    Promise.all([fetchJson('/tools/isilon-onefs/catalog'), fetchJson('/tools/isilon-onefs/devices')])
      .then(([c, d]) => { if (!dead) { setCat(c); setDevices(d.devices || []); } })
      .catch((e) => { if (!dead) setErr(e); });
    return () => { dead = true; };
  }, []);
  useEffect(() => {
    if (!devices || !devices.length) return;
    if (!devices.some((d) => d.id === devId)) setDevId(devices[0].id);
  }, [devices, devId]);
  useEffect(() => { try { if (devId) localStorage.setItem(DEV_KEY, devId); } catch { /* */ } }, [devId]);
  // 변경 작업 열림 — 남은 시간 · 시한이 지나면 닫는다(폴링이 아니라 시계 하나)
  useEffect(() => {
    if (!writeUntil) return undefined;
    const t = setTimeout(() => { const n = Date.now(); setNow(n); if (n >= writeUntil) setWriteUntil(0); }, Math.max(250, Math.min(15_000, writeUntil - Date.now())));
    return () => clearTimeout(t);
  }, [writeUntil, now]);

  const menus = cat?.menus || [];
  const menu = menus.find((m) => m.key === menuKey) || null;
  const tabs = V.visibleTabs(menu);
  const tab = tabs.find((x) => x.key === tabKey) || tabs[0] || null;
  const dev = (devices || []).find((d) => d.id === devId) || null;
  const writeOn = !!writeUntil && now < writeUntil && !!cat?.canChange;
  const dashNodes = menu?.key === 'overview' && tab?.key === 'nodes';   // 노드 상태 표는 수집 스냅샷으로 그린다(장비를 다시 읽지 않는다)

  const curSel = dev && menu && tab ? `${dev.id}|${menu.key}|${tab.key}` : '';
  const doRead = useCallback(async () => {
    if (!dev || !menu || !tab || (menu.key === 'overview' && tab.key === 'nodes')) return null;
    const sel = `${dev.id}|${menu.key}|${tab.key}`;
    const zOn = V.zoneTab(menu, tab);
    const usedZone = zOn ? zone.trim() : '';
    const key = `${sel}|${usedZone}|${tab.ask ? path : ''}|${Date.now()}`;
    reqKey.current = key;
    setRead((r) => (r.sel === sel ? { ...r, key, loading: true } : { key, sel, loading: true, res: null, prev: null, readZone: '' }));
    const res = await readTab(dev, cat, { menu: menu.key, tab: tab.key, zone: zOn ? usedZone : undefined, path: tab.ask ? path : undefined });
    if (reqKey.current !== key) return null;   // 늦게 온 이전 응답은 버린다
    setRead((r) => ({ key, sel, loading: false, res, prev: res.ok ? res : (r.res?.ok ? r.res : r.prev), readZone: res.ok ? usedZone : r.readZone }));
    return res;
  }, [dev, menu, tab, zone, path, cat]);
  doReadRef.current = doRead;
  useEffect(() => { doRead(); }, [dev?.id, menu?.key, tab?.key, nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // 상태 줄 · 대시보드 · 스냅샷 비율 — 수집 스냅샷 요약(장비에 새로 접속하지 않는다)
  const loadSummary = useCallback(async () => {
    if (!dev) return;
    const k = `${dev.id}|${Date.now()}`;
    sumKey.current = k;
    setSum((s) => (s.dev === dev.id ? { ...s, loading: true } : { dev: dev.id, loading: true, v: null, err: null, judge: null, agent: '' }));
    let r;
    try { r = await fetchJson(`/tools/isilon-onefs/${enc(dev.id)}/summary`, {}, undefined, { retries: 0 }); } catch (e) { r = { ok: false, reason: String(e?.message || e) }; }
    if (sumKey.current !== k) return;
    setSum((s) => ({ dev: dev.id, loading: false, v: r.ok ? r.summary : (s.dev === dev.id ? s.v : null), err: r.ok ? null : (r.reason || '요약을 읽지 못했습니다'),
      judge: r.ok ? r.judge || null : (s.dev === dev.id ? s.judge : null), agent: r.ok ? String(r.agent || '') : (s.dev === dev.id ? s.agent : '') }));
  }, [dev]);
  useEffect(() => { loadSummary(); }, [dev?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 대시보드 카드의 이벤트 · 드라이브 · 연결 수(클러스터 개요를 열 때만)
  const loadDash = useCallback(async () => {
    if (!dev || !cat) return;
    const k = `${dev.id}|${Date.now()}`;
    dashKey.current = k;
    setDash((d) => (d.dev === dev.id ? { ...d, loading: true } : { dev: dev.id, loading: true, events: null, drives: null, clients: null }));
    const [ev, dr, cl] = await Promise.all([
      readTab(dev, cat, { menu: 'events', tab: 'open' }), readTab(dev, cat, { menu: 'hardware', tab: 'drives' }), readTab(dev, cat, { menu: 'overview', tab: 'clients' }),
    ]);
    if (dashKey.current !== k) return;
    setDash({ dev: dev.id, loading: false, events: ev.ok ? ev.value?.data ?? null : null, drives: dr.ok ? dr.value?.data ?? null : null, clients: cl.ok ? cl.value?.data ?? null : null });
  }, [dev, cat]);
  useEffect(() => { if (menu?.key === 'overview') loadDash(); }, [dev?.id, menu?.key, cat]); // eslint-disable-line react-hooks/exhaustive-deps

  // 액세스 존 선택지(존 탭을 열 때 장비마다 한 번)
  //   v3.114.0 반증 6: 읽는 도중 존 없는 탭으로 옮겨도 결과를 버리지 않는다(예전에는 정리 함수가 결과를 버린 채 '이 장비는 읽음' 표시만 남아 '존 목록 읽는 중…' 에 멈췄다).
  //   버리는 것은 장비가 바뀐 경우뿐(zonesFor 가 다른 장비).
  useEffect(() => {
    if (!dev || !cat || !tab?.zone || zones.dev === dev.id) return;
    zonesFor.current = dev.id;
    const id = dev.id;
    setZones({ dev: id, list: null, failed: false });
    readTab(dev, cat, { menu: 'zones', tab: 'zones' }).then((r) => {
      if (zonesFor.current !== id) return;
      const names = r.ok ? (Array.isArray(r.value?.data?.zones) ? r.value.data.zones : []).map((z) => String(z?.name || '')).filter(Boolean) : [];
      setZones({ dev: id, list: names.length ? names : null, failed: !names.length });
    });
  }, [dev?.id, tab?.zone, cat]); // eslint-disable-line react-hooks/exhaustive-deps

  const drives = useMemo(() => V.driveStats(dash.dev === dev?.id ? dash.drives : null), [dash, dev?.id]);

  if (err) return <ErrorBox error={err} />;
  if (!cat || !devices) return <Loading />;

  const pickGroup = (g) => { setGroup(g); const m = menus.find((x) => x.group === g); if (m) { setMenuKey(m.key); setTabKey(''); setQ(''); } };
  const pickMenu = (k) => { setMenuKey(k); setTabKey(''); setQ(''); };
  const pickTab = (k) => { setTabKey(k); setQ(''); };
  const corps = [...new Set(devices.map(corpOf))];
  const corp = corpOf(dev);
  const corpDevices = devices.filter((d) => corpOf(d) === corp);
  const pickCorp = (c) => { const d = devices.find((x) => corpOf(x) === c); if (d) setDevId(d.id); };
  const summary = sum.dev === dev?.id ? sum.v : null;
  const reloadAll = () => { loadSummary(); if (menu?.key === 'overview') loadDash(); doRead(); };
  const busyAll = read.loading || sum.loading || dash.loading;

  const mine = read.sel === curSel;
  const res = mine ? read.res : null;
  const shown = !mine ? null : res?.ok ? res : read.prev && read.prev.ok ? read.prev : null;
  const zoneMoved = V.zoneTab(menu, tab) && zone.trim() !== (read.readZone || '');
  const lockWhy = !cat.canChange ? '변경 작업은 슈퍼 관리자(조회 · 쓰기 전체 범위)만 열 수 있습니다'
    : !writeOn ? '변경 작업을 열어야 누를 수 있습니다'
      : dev && !dev.demo && !dev.hasOpAccount ? '이 클러스터에 변경용 계정이 없어 조회 전용입니다 — 스토리지 현황 › 장비 수정에서 변경용 계정을 넣으면 열립니다'
        : dev && dev.enabled === false ? '수집을 끈 장비입니다 — 스토리지 현황에서 켠 뒤에 바꿀 수 있습니다'
          : read.loading ? '읽는 중입니다 — 다 읽은 뒤 누를 수 있습니다'
            : zoneMoved ? '존을 바꿨습니다 — 그 존을 읽은 뒤 누를 수 있습니다'
              : !shown ? '이 화면을 읽지 못했습니다 — 다시 읽은 뒤 누를 수 있습니다' : '';
  const actOn = !lockWhy;
  const tabActions = (menu?.actions || []).filter((a) => a.tab === tab?.key);
  const topActions = tabActions.filter((a) => !a.row);
  const rowActions = tabActions.filter((a) => a.row);
  const groupLabel = (cat.groups.find((g) => g.key === menu?.group) || {}).label || '';
  // v3.114.0 반증 1 · 시안 ② '?zone=System': 존 탭의 동작은 읽은 존을 이름으로 싣는다(빈 값 = System 을 글자로 — 장비에는 같은 뜻)
  const openChange = (a, row) => { if (actOn) setPanel({ mode: 'change', a, row: row && tab?.ask ? { ...row, '@path': shown?.value?.path || path } : row, zone: V.zoneTab(menu, tab) ? (read.readZone || 'System') : '' }); };
  const pickZone = (v) => { setZone(v === 'System' ? '' : v); setNonce((n) => n + 1); };

  return (
    <div className="ofs">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '10px 16px' }}>
        <div style={{ minWidth: 0, flex: '1 1 420px' }}>
          <div className="ofs-muted" style={{ fontSize: 12 }}>스토리지 › 아이실론 OneFS</div>
          <h1 style={{ margin: '2px 0 0', fontSize: 22, fontWeight: 800 }}>아이실론 OneFS</h1>
          <div className="ofs-muted" style={{ fontSize: 13 }}>OneFS 웹 관리 화면에 들어가지 않고, 같은 메뉴를 포탈 안에서 봅니다. 값은 법인 엣지가 그 법인의 클러스터에서 읽어 온 것입니다.</div>
        </div>
        <div role="group" aria-label="작업 방식" style={{ display: 'inline-flex', gap: 3, background: 'var(--panel-deep)', border: '1px solid var(--border)', borderRadius: 10, padding: 3 }}>
          <button type="button" className={`ofs-seg${writeOn ? '' : ' on'}`} aria-pressed={!writeOn} onClick={() => setWriteUntil(0)}>조회 전용</button>
          <button type="button" className={`ofs-seg${writeOn ? ' on' : ''}`} aria-pressed={writeOn} disabled={!cat.canChange}
            title={cat.canChange ? '' : '변경 작업은 슈퍼 관리자(조회 · 쓰기 전체 범위)만 열 수 있습니다'}
            onClick={() => { const n = Date.now(); setNow(n); setWriteUntil(n + WRITE_WINDOW_MS); }}>변경 작업 열기</button>
        </div>
      </div>

      <div className="ofs-card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px 18px', padding: '10px 14px' }}>
        <label className="ofs-muted" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, minWidth: 0 }}>법인
          <Select className="ofs-btn" aria-label="법인" value={corp} onChange={(e) => pickCorp(e.target.value)} disabled={!devices.length}>
            {(corps.length ? corps : [NO_CORP]).map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </label>
        <label className="ofs-muted" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, minWidth: 0 }}>클러스터
          <Select className="ofs-btn" aria-label="클러스터" value={devId} onChange={(e) => setDevId(e.target.value)} disabled={!devices.length}>
            {corpDevices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </label>
        {dev ? (
          <>
            <ConnTag summary={summary} judge={sum.dev === dev?.id ? sum.judge : null} agent={sum.dev === dev?.id ? sum.agent : ''} title={summary?.error || sum.err || ''} />
            <span className="ofs-muted" style={{ fontSize: 12, minWidth: 0 }}>
              OneFS <b className="ofs-mono" style={{ color: 'var(--text)' }}>{V.versionText(summary?.version)}</b>
              {' '}· 노드 {summary?.nodes?.count ?? '—'} · 수집 <b style={{ color: 'var(--text)' }}>{V.collectText(dev)}</b> · 기준 {V.shortTime(summary?.collectedAt)}
            </span>
          </>
        ) : null}
        <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="ofs-btn" onClick={reloadAll} disabled={!dev || busyAll}>{busyAll ? '읽는 중…' : '이 화면 다시 읽기'}</button>
        </div>
      </div>

      {!devices.length ? (
        <div className="ofs-card" style={{ padding: 16 }}>등록된 아이실론이 없습니다 — 스토리지 › 스토리지 현황에서 아이실론(PowerScale) 장비를 등록하면 여기에 나옵니다.</div>
      ) : null}

      {writeOn ? (
        <div className="ofs-banner">
          <b>변경 작업이 열려 있습니다</b>
          <span style={{ color: 'var(--text)', minWidth: 0 }}>
            만들기 · 수정 · 삭제는 슈퍼 관리자만, 클러스터 이름을 입력해 확인한 뒤 {dev?.demo ? '포탈 안(데모)에서' : dev?.agent ? '법인 엣지에서' : '중앙에서'} 실행하고 감사 로그에 남깁니다.
            {' '}{Math.max(1, Math.ceil((writeUntil - now) / 60000))}분 뒤 자동으로 조회 전용으로 돌아갑니다.
          </span>
        </div>
      ) : null}

      {dev ? (
        <nav aria-label="OneFS 메뉴" className="ofs-card" style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 2, padding: '0 8px', borderBottom: '1px solid var(--border-soft)' }}>
            {cat.groups.map((g) => <button key={g.key} type="button" className={`ofs-grp${g.key === group ? ' on' : ''}`} aria-pressed={g.key === group} onClick={() => pickGroup(g.key)}>{g.label}</button>)}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: 8 }}>
            {menus.filter((m) => m.group === group).map((m) => {
              const mk = V.menuMark(m);
              return (
                <button key={m.key} type="button" className={`ofs-nav${m.key === menuKey ? ' on' : ''}`} aria-pressed={m.key === menuKey} onClick={() => pickMenu(m.key)}>
                  <span>{m.label}</span>{mk ? <span className={`ofs-tag ${mk.tone}`}>{mk.label}</span> : null}
                </button>
              );
            })}
          </div>
        </nav>
      ) : null}

      {dev && menu && tab ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          {menu.key === 'overview' ? (
            <Dashboard summary={summary} sumErr={sum.err} dash={dash.dev === dev.id ? dash : null} drives={drives} tabs={tabs} tab={tab} pickTab={pickTab}
              crumb={V.crumbOf(groupLabel, menu.label)} read={read} res={res} shown={shown} dashNodes={dashNodes} />
          ) : (
            <MenuBody menu={menu} tab={tab} tabs={tabs} pickTab={pickTab} crumb={V.crumbOf(groupLabel, menu.label)} read={read} res={res} shown={shown}
              summary={summary} q={q} setQ={setQ} zone={zone} zones={zones.dev === dev.id ? zones : null} pickZone={pickZone} setZone={setZone} doRead={doRead}
              path={path} setPath={setPath} bumpRead={() => setNonce((n) => n + 1)}
              topActions={topActions} rowActions={rowActions} actOn={actOn} lockWhy={lockWhy}
              onView={(row) => setPanel({ mode: 'view', row })} onChange={openChange} />
          )}
          <div className="ofs-muted" style={{ fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'center' }}>
            <span>메뉴 옆 표시</span><span>표시 없음 = 지금도 포탈이 이 영역을 읽고 있음</span>
            <span><span className="ofs-tag info">새 수집</span> 새로 읽어야 함</span><span><span className="ofs-tag unk">요청 시</span> 누를 때만 읽음</span>
          </div>
        </div>
      ) : null}

      {panel?.mode === 'view' && tab ? <DetailPanel row={panel.row} tab={tab} onClose={() => setPanel(null)} /> : null}
      {panel?.mode === 'change' && dev && menu && tab ? (
        <ChangePanel a={panel.a} row={panel.row} zone={panel.zone} dev={dev} menu={menu} tab={tab} cat={cat} zoneList={zones.dev === dev.id ? zones.list : null} crumb={`${groupLabel} › ${menu.label}`} writeOn={writeOn}
          onClose={() => setPanel(null)} reload={() => doReadRef.current?.()} />
      ) : null}
    </div>
  );
}

/* ── 대시보드 › 클러스터 개요(시안 ①) ───────────────────────── */
const Kpi = ({ label, children }) => <div className="ofs-card ofs-kpi"><span className="ofs-muted" style={{ fontSize: 12, fontWeight: 600 }}>{label}</span>{children}</div>;
function Dashboard({ summary, sumErr, dash, drives, tabs, tab, pickTab, crumb, read, res, shown, dashNodes }) {
  const cap = V.capacityCard(summary);
  const nodes = V.nodesCard(summary, drives);
  const evList = Array.isArray(dash?.events?.eventgroups) ? dash.events.eventgroups : null;
  const ev = V.eventsCard(dash?.events ?? null, summary, evList ? V.listMore({ data: dash.events }, evList.length) : null);
  const over = V.nodeOverflowRow(summary);
  const tp = V.throughputCard(summary, V.clientCounts(dash?.clients ?? null));
  const list = summary?.nodes?.list || [];
  return (
    <>
      <div className="ofs-kpis">
        <Kpi label="용량">
          <b>{cap.big} <span>/ {cap.total} {cap.unit}</span></b>
          <span className="ofs-bar"><i style={{ width: `${cap.barPct}%`, background: cap.color }} /></span>
          <span className="ofs-muted" style={{ fontSize: 12 }}>{cap.foot}</span>
        </Kpi>
        <Kpi label="노드">
          <b>{nodes.big}</b>
          <span style={{ fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: 4 }}>{nodes.tags.map((t) => <Tag key={t.label} tone={t.tone}>{t.label}</Tag>)}</span>
          <span className="ofs-muted" style={{ fontSize: 12 }}>{dash?.loading && !drives ? '드라이브 읽는 중…' : nodes.foot}</span>
        </Kpi>
        <Kpi label="미해결 이벤트">
          <b>{ev.big}</b>
          <span style={{ fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: 4 }}>{ev.tags.map((t) => <Tag key={t.label} tone={t.tone}>{t.label}</Tag>)}</span>
          <span className="ofs-muted" style={{ fontSize: 12 }}>{dash?.loading && !dash?.events ? '이벤트 읽는 중…' : ev.foot}</span>
        </Kpi>
        <Kpi label="처리량(외부 네트워크)">
          <b>{tp.big}{tp.unit ? <> <span>{tp.unit}</span></> : null}</b>
          <span className="ofs-muted" style={{ fontSize: 12 }}>{tp.io}</span>
          <span className="ofs-muted" style={{ fontSize: 12 }}>{dash?.loading && !dash?.clients ? '연결 수 읽는 중…' : tp.conn}</span>
          {tp.partial ? <span className="ofs-muted" style={{ fontSize: 12 }}>{tp.partial}</span> : null}
        </Kpi>
      </div>
      <div className="ofs-card">
        <div className="ofs-sect">
          <h2>{tab.label}</h2><span className="ofs-muted" style={{ fontSize: 12 }}>{crumb}</span>
          {tabs.length > 1 ? <div className="ofs-sect-r">{tabs.map((x) => <TabBtn key={x.key} on={x.key === tab.key} onClick={() => pickTab(x.key)}>{x.label}</TabBtn>)}</div> : null}
        </div>
        {dashNodes ? (
          !summary || !summary.collected ? (
            <div className="ofs-note" style={{ padding: 16 }}>{sumErr ? `수집 요약을 읽지 못했습니다 — ${sumErr}` : '이 클러스터의 수집 값이 아직 없습니다 — 스토리지 현황의 수집 주기가 한 번 돈 뒤에 나옵니다.'}</div>
          ) : (
            <STable className="ofs-t" minWidth={760} limit={300}>
              <thead><tr>
                <th scope="col" style={{ width: '9%' }}>노드</th><th scope="col" style={{ width: '13%' }}>상태</th><th scope="col" style={{ width: '22%' }}>사용량</th>
                <th scope="col" style={{ width: '16%' }}>HDD</th><th scope="col" style={{ width: '12%' }}>SSD</th><th scope="col" style={{ width: '14%' }}>In / Out</th><th scope="col" style={{ width: '14%' }}>CPU</th>
              </tr></thead>
              <tbody>
                {!list.length ? <tr><td colSpan={7} className="ofs-muted">노드 값이 없습니다{summary.ok ? '' : ` — ${summary.error || '수집 실패'}`}</td></tr> : list.map((n, i) => {
                  const r = V.nodeRow(n, drives);
                  return (
                    <tr key={`${n.id}|${i}`}>
                      <th {...rowTh} data-sort={String(n.id ?? '')}>{r.id}</th>
                      <td><Tag tone={r.tag.tone}>{r.tag.label}</Tag></td>
                      <td data-sort={r.barPct ?? ''}><Bar pct={r.barPct} color={r.barColor} /></td>
                      <td className="ofs-mono" data-sort={n.hdd?.usedBytes ?? ''}>{r.hdd}</td>
                      <td className="ofs-mono" data-sort={n.ssd?.totalBytes ?? ''}>{r.ssd}</td>
                      <td className="ofs-mono" data-sort={n.inBps == null || n.outBps == null ? '' : n.inBps + n.outBps}>{r.io}</td>
                      <td className="ofs-mono" data-sort={n.cpuPct ?? ''}>{r.cpu}</td>
                    </tr>
                  );
                })}
                {over ? (
                  <tr data-pin>
                    <th {...rowTh} data-sort="">{over.id}</th>
                    <td><Tag tone={over.tag.tone}>{over.tag.label}</Tag></td>
                    <td colSpan={5} className="ofs-muted">{over.note}</td>
                  </tr>
                ) : null}
              </tbody>
            </STable>
          )
        ) : <TabContent tab={tab} read={read} res={res} shown={shown} />}
      </div>
    </>
  );
}

const TabBtn = ({ on, onClick, children }) => <button type="button" className={`ofs-btn${on ? ' pressed' : ''}`} aria-pressed={on} onClick={onClick}>{children}</button>;

/* ── 그 밖의 메뉴(시안: 위 제목 줄 · 탭 · 표 · 오른쪽 상세 패널) ─────────── */
function MenuBody({ menu, tab, tabs, pickTab, crumb, read, res, shown, summary, q, setQ, zone, zones, pickZone, setZone, doRead, path, setPath, bumpRead,
  topActions, rowActions, actOn, lockWhy, onView, onChange }) {
  const data = shown?.value?.data;
  const rows = useMemo(() => (tab.list && data ? rowsOf(tab, data) : []), [tab, data]);
  const isSmb = menu.key === 'smb' && tab.key === 'shares';
  const isQuota = menu.key === 'quotas' && tab.key === 'quotas';
  const isSnap = menu.key === 'snapshots' && tab.key === 'snapshots';
  const more = shown && tab.list ? V.listMore(shown.value, rows.length) : null;
  const count = shown ? V.countText(menu.key, tab, rows, more) : '';
  const nowSec = Math.floor(Date.now() / 1000);
  // 시안: SmartQuotas 제목 줄에는 존 칸이 없다(그대로 — 그래서 쿼터는 존을 싣지 않고 읽는다 · V.zoneTab).
  //   검색은 모든 목록에(2026-12-20 사용자 결정 '모든 목록에 유지' — 시안은 Windows 공유에만 그렸다 · 시안 README 8절).
  const showZone = V.zoneTab(menu, tab);
  const showSearch = !!tab.list;
  const filtered = showSearch ? V.searchRows(rows, q) : rows;
  return (
    <>
      {isSnap && shown ? (
        <div className="ofs-kpis">
          {V.snapshotCards(rows, summary?.capacity?.totalBytes, nowSec, more).map((c) => (
            <div key={c.label} className="ofs-card ofs-kpi">
              <span className="ofs-muted" style={{ fontSize: 12, fontWeight: 600 }}>{c.label}</span>
              <b>{c.big}{c.unit ? <> <span>{c.unit}</span></> : null}</b>
              <span className="ofs-muted" style={{ fontSize: 12 }}>{c.foot}</span>
            </div>
          ))}
        </div>
      ) : null}
      <div className="ofs-card">
        <div className="ofs-sect">
          <h2>{menu.label}</h2>
          <span className="ofs-muted" style={{ fontSize: 12 }}>{crumb}{count ? ` · ${count}` : ''}</span>
          <div className="ofs-sect-r">
            {tabs.length > 1 ? tabs.map((x) => <TabBtn key={x.key} on={x.key === tab.key} onClick={() => pickTab(x.key)}>{x.label}</TabBtn>) : null}
            {showZone ? (
              zones?.list ? (
                <Select className="ofs-btn" aria-label="액세스 존" sort={false} value={zone.trim() || 'System'} onChange={(e) => pickZone(e.target.value)}>
                  {(zones.list.includes(zone.trim() || 'System') ? zones.list : [zone.trim() || 'System', ...zones.list]).map((z) => <option key={z} value={z}>액세스 존: {z}</option>)}
                </Select>
              ) : (
                <input className="ofs-input" aria-label="액세스 존" style={{ width: 150 }} placeholder={zones?.failed ? '액세스 존: System' : '존 목록 읽는 중…'} value={zone}
                  title={zones?.failed ? '존 목록을 읽지 못해 이름을 직접 받습니다 — Enter 로 그 존을 읽습니다' : ''}
                  onChange={(e) => setZone(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') doRead(); }} />
              )
            ) : null}
            {showSearch ? <input className="ofs-input" aria-label="검색" placeholder="이름 · 경로 검색" style={{ width: 170 }} value={q} onChange={(e) => setQ(e.target.value)} /> : null}
            {topActions.map((a) => (
              <button key={a.key} type="button" className={`ofs-btn ${actOn ? 'primary' : 'locked'}`} aria-disabled={!actOn}
                title={actOn ? (a.note || '') : lockWhy} onClick={() => onChange(a, null)}>
                {a.label}{actOn ? '' : ' · 잠김'}
              </button>
            ))}
          </div>
        </div>
        {tab.ask === 'path' ? (
          <div className="ofs-sect">
            <label className="ofs-muted" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, flex: '1 1 320px', minWidth: 0 }}>경로
              <input className="ofs-input ofs-mono" style={{ flex: 1, minWidth: 0 }} value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') doRead(); }} />
            </label>
            <button type="button" className="ofs-btn" onClick={() => { const p = path.replace(/\/[^/]+\/?$/, '') || '/ifs'; setPath(p.startsWith('/ifs') ? p : '/ifs'); bumpRead(); }}>위로</button>
            <button type="button" className="ofs-btn primary" onClick={doRead}>열기</button>
          </div>
        ) : null}
        {isSmb && shown ? <SmbTable rows={filtered} rowActions={rowActions} actOn={actOn} lockWhy={lockWhy} onView={onView} onChange={onChange} />
          : isQuota && shown ? <QuotaTable rows={filtered} rowActions={rowActions} actOn={actOn} lockWhy={lockWhy} onView={onView} onChange={onChange} />
            : isSnap && shown ? <SnapTable rows={filtered} rowActions={rowActions} actOn={actOn} lockWhy={lockWhy} onView={onView} onChange={onChange} />
              : <TabContent tab={tab} read={read} res={res} shown={shown} rows={filtered} total={rows.length} rowActions={rowActions} actOn={actOn} lockWhy={lockWhy}
                onView={onView} onChange={onChange} onOpenDir={(name) => { setPath(`${(shown?.value?.path || path).replace(/\/$/, '')}/${name}`); bumpRead(); }} />}
        {(isSmb || isQuota || isSnap) && shown ? <ReadNote read={read} res={res} shown={shown} /> : null}
      </div>
      {isSmb ? <div className="ofs-muted" style={{ fontSize: 12 }}>‘보기’ 는 공유 한 건의 전체 속성(권한 목록 · 호스트 제한 · 고급 설정)을 오른쪽 패널로 엽니다. SMB 전역 설정은 같은 메뉴의 두 번째 탭입니다.</div> : null}
    </>
  );
}

/** 읽는 중 · 실패 · 일부만 받음 — 표 아래 한 줄(시안에 없는 상태라 최소로). */
function ReadNote({ read, res, shown }) {
  if (read.loading) return <div className="ofs-note" style={{ padding: '10px 16px' }}>읽는 중… 엣지 장비는 그 법인 엣지가 가져가 회신할 때까지 기다립니다.</div>;
  if (res && !res.ok) {
    return (
      <div className="ofs-note" style={{ padding: '10px 16px', color: '#fca5a5', overflowWrap: 'anywhere' }}>
        <b>{resultTitle(res)}</b> — {res.reason}{shown ? <span className="ofs-muted"> · 아래는 직전에 읽은 값입니다.</span> : null}
        {Array.isArray(res.tried) && res.tried.length ? <div className="ofs-muted">시도한 경로: {res.tried.map((x) => `${x.endpoint} → ${x.error}`).join(' · ')}</div> : null}
      </div>
    );
  }
  if (shown?.value?.truncated) return <div className="ofs-note" style={{ padding: '10px 16px' }}><Tag tone="warn">응답이 커서 일부만 받음</Tag></div>;
  return null;
}

/** 행 동작 칸 — 보기 + 카탈로그의 행 동작(글자 단추 · 잠기면 회색). */
function ActCell({ row, rowActions, actOn, lockWhy, onView, onChange }) {
  return (
    <td className="ofs-act" data-nosort>
      <button type="button" className="ofs-lnk" onClick={() => onView(row)}>보기</button>
      {rowActions.map((a) => (
        <button key={a.key} type="button" className={`ofs-lnk${actOn ? '' : ' locked'}`} aria-disabled={!actOn} title={actOn ? (a.note || '') : lockWhy} onClick={() => onChange(a, row)}>
          {a.label}
        </button>
      ))}
    </td>
  );
}
const emptyRow = (n, text = '항목이 없습니다.') => <tr><td colSpan={n} className="ofs-muted">{text}</td></tr>;

function SmbTable({ rows, ...act }) {
  return (
    <STable className="ofs-t" minWidth={820} limit={2000}>
      <thead><tr>
        <th scope="col" style={{ width: '16%' }}>공유 이름</th><th scope="col" style={{ width: '28%' }}>경로</th><th scope="col" style={{ width: '16%' }}>설명</th>
        <th scope="col" style={{ width: '22%' }}>권한</th><th scope="col" style={{ width: '18%' }} data-nosort>동작</th>
      </tr></thead>
      <tbody>
        {!rows.length ? emptyRow(5) : rows.map((r, i) => (
          <tr key={`${r.id ?? r.name}|${i}`}>
            <th {...rowTh}>{r.name ?? r.id ?? '—'}</th>
            <td className="ofs-mono">{r.path || '—'}</td>
            {r.description ? <td>{r.description}</td> : <td className="ofs-muted">—</td>}
            <td>{V.permsText(r.permissions)}</td>
            <ActCell row={r} {...act} />
          </tr>
        ))}
      </tbody>
    </STable>
  );
}
function QuotaTable({ rows, ...act }) {
  return (
    <STable className="ofs-t" minWidth={860} limit={2000}>
      <thead><tr>
        <th scope="col" style={{ width: '10%' }}>유형</th><th scope="col" style={{ width: '26%' }}>경로</th><th scope="col" style={{ width: '12%' }}>사용량</th>
        <th scope="col" style={{ width: '12%' }}>하드 한도</th><th scope="col" style={{ width: '16%' }}>사용률</th><th scope="col" style={{ width: '12%' }}>상태</th>
        <th scope="col" style={{ width: '12%' }} data-nosort>동작</th>
      </tr></thead>
      <tbody>
        {!rows.length ? emptyRow(7) : rows.map((r, i) => {
          const x = V.quotaRow(r);
          return (
            <tr key={`${r.id}|${i}`}>
              <td>{x.type}</td>
              <td className="ofs-mono">{x.path}</td>
              <td className="ofs-mono" data-sort={x.usedRaw ?? ''}>{x.used}</td>
              {x.hard ? <td className="ofs-mono" data-sort={x.hardRaw}>{x.hard}</td> : <td className="ofs-muted" data-sort="">{x.hardNote}</td>}
              <td data-sort={x.pct ?? ''}><Bar pct={x.barPct} color={x.barColor} /></td>
              <td><Tag tone={x.tag.tone}>{x.tag.label}</Tag></td>
              <ActCell row={r} {...act} />
            </tr>
          );
        })}
      </tbody>
    </STable>
  );
}
function SnapTable({ rows, ...act }) {
  return (
    <STable className="ofs-t" minWidth={820} limit={2000}>
      <thead><tr>
        <th scope="col" style={{ width: '30%' }}>이름</th><th scope="col" style={{ width: '22%' }}>경로</th><th scope="col" style={{ width: '14%' }}>만든 때</th>
        <th scope="col" style={{ width: '12%' }}>만료</th><th scope="col" style={{ width: '10%' }}>크기</th><th scope="col" style={{ width: '12%' }} data-nosort>동작</th>
      </tr></thead>
      <tbody>
        {!rows.length ? emptyRow(6) : rows.map((r, i) => {
          const ex = V.snapExpiry(r);
          return (
            <tr key={`${r.id}|${i}`}>
              <td className="ofs-mono">{r.name ?? r.id ?? '—'}</td>
              <td className="ofs-mono">{r.path || '—'}</td>
              <td data-sort={r.created ?? ''}>{V.shortTime(r.created)}</td>
              <td data-sort={r.expires ?? ''}>{ex.tag ? <Tag tone={ex.tag.tone}>{ex.tag.label}</Tag> : ex.text}</td>
              <td className="ofs-mono" data-sort={r.size ?? ''}>{V.sizeText(r.size)}</td>
              <ActCell row={r} {...act} />
            </tr>
          );
        })}
      </tbody>
    </STable>
  );
}

/** 시안에 표까지 그리지 않은 탭 — 같은 틀(카탈로그 열 · 첫 칸은 행 머리 · 보기/동작 글자 단추) · 객체 탭은 '항목 | 값'. */
function TabContent({ tab, read, res, shown, rows, total, rowActions = [], actOn, lockWhy, onView, onChange, onOpenDir }) {
  const data = shown?.value?.data;
  const list = useMemo(() => rows || (tab.list && data ? rowsOf(tab, data) : []), [rows, tab, data]);
  const picked = useMemo(() => pickColumns(tab, list), [tab, list]);
  if (!shown) return <ReadNote read={read} res={res} shown={shown} />;
  if (data === null || data === undefined) {
    return <div className="ofs-note" style={{ padding: 16 }}>{shown.value?.truncated ? '응답이 상한보다 커서 받지 않았습니다 — 조건을 좁혀 다시 읽으세요.' : '장비가 빈 응답을 돌려줬습니다.'}</div>;
  }
  if (!tab.list) {
    const items = objectRows(objectOf(data));
    return (
      <>
        <STable className="ofs-t" minWidth={520}>
          <thead><tr><th scope="col" style={{ width: '38%' }}>항목</th><th scope="col">값</th></tr></thead>
          <tbody>{items.length ? items.map((it) => <tr key={it.k}><th {...rowTh} className="ofs-mono" style={{ fontWeight: 400, fontSize: 12.5 }}>{it.k}</th><td>{cellText(it.v)}</td></tr>) : emptyRow(2)}</tbody>
        </STable>
        <ReadNote read={read} res={res} shown={shown} />
      </>
    );
  }
  const idKey = tab.id || 'id';
  const cols = picked.columns;
  return (
    <>
      <STable className="ofs-t" minWidth={Math.max(640, cols.length * 130 + 160)} limit={2000}>
        <thead><tr>{cols.map((c) => <th key={c.f} scope="col">{c.l}</th>)}<th scope="col" data-nosort>동작</th></tr></thead>
        <tbody>
          {!list.length ? emptyRow(cols.length + 1, total ? '검색과 맞는 항목이 없습니다.' : '항목이 없습니다.') : list.map((r, i) => (
            <tr key={`${String(getPath(r, idKey) ?? '')}|${i}`}>
              {cols.map((c, ci) => {
                const v = getPath(r, c.f);
                const dir = tab.ask === 'path' && c.f === 'name' && r.type === 'container';
                const body = dir ? <button type="button" className="ofs-lnk" style={{ padding: 0 }} onClick={() => onOpenDir(String(v))}>{cellText(v, c.fmt)}/</button> : cellText(v, c.fmt);
                return ci === 0 ? <th key={c.f} {...rowTh} data-sort={sortValue(v, c.fmt)}>{body}</th> : <td key={c.f} data-sort={sortValue(v, c.fmt)}>{body}</td>;
              })}
              <ActCell row={r} rowActions={rowActions} actOn={actOn} lockWhy={lockWhy} onView={onView} onChange={onChange} />
            </tr>
          ))}
        </tbody>
      </STable>
      <ReadNote read={read} res={res} shown={shown} />
      {picked.auto || picked.dropped ? (
        <div className="ofs-note" style={{ padding: '0 16px 12px' }}>
          {picked.auto ? '카탈로그의 열 이름이 이 장비 응답에 없어 응답의 칸으로 그렸습니다.' : `이 장비 응답에 없는 열 ${picked.dropped}개는 뺐습니다.`}
        </div>
      ) : null}
    </>
  );
}

/* ── 오른쪽 패널 ─────────────────────────────────────────── */
function SidePanel({ title, head, onClose, children }) {
  return (
    <div className="ofs-panel-back" {...backdropClose(onClose)}>
      <EscClose onClose={onClose} />
      <aside className="ofs-panel" role="dialog" aria-modal="true" aria-label={title}>
        <div className="ofs-ph">{head || <b style={{ flex: '1 1 auto' }}>{title}</b>}<button type="button" className="ofs-btn" onClick={onClose}>닫기</button></div>
        <div className="ofs-pbody">{children}</div>
      </aside>
    </div>
  );
}

/** '보기' — 행 한 건의 전체 속성. */
function DetailPanel({ row, tab, onClose }) {
  const fmt = Object.fromEntries((tab.columns || []).map((c) => [c.f, c.fmt]));
  const items = V.detailRows(row, (k) => fmt[k] || (k === 'permissions' ? 'smbperms' : null));
  const name = V.targetOf(row, tab.id || 'id');
  return (
    <SidePanel title={`${tab.label} · ${name}`} onClose={onClose}>
      <div className="ofs-dl">
        {items.map((it) => (
          <React.Fragment key={it.k}><div>{it.k}</div><div>{cellText(it.v, it.fmt)}</div></React.Fragment>
        ))}
      </div>
      <div className="ofs-note">장비가 돌려준 칸 그대로입니다(이름 · 값의 뜻은 OneFS 문서와 같습니다).</div>
    </SidePanel>
  );
}

/** SMB 권한 편집(시안 ② 1단계 — 대상 · 권한 태그 · 빼기 · 사용자 · 그룹 추가). */
function PermsEditor({ value, onChange }) {
  const [adding, setAdding] = useState(false);
  const [who, setWho] = useState('');
  const [perm, setPerm] = useState('read');
  const [kind, setKind] = useState('group');
  const [deny, setDeny] = useState(false);
  const list = Array.isArray(value) ? value : [];
  const add = () => {
    const name = who.trim();
    if (!name) return;
    const wellknown = /^(everyone|creator owner|authenticated users)$/i.test(name);
    onChange([...list, { permission: perm, permission_type: deny ? 'deny' : 'allow', trustee: { name, type: wellknown ? 'wellknown' : kind } }]);
    setWho(''); setAdding(false); setDeny(false);
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, color: 'var(--text)', fontWeight: 400, fontSize: 13 }}>
      {list.map((p, i) => (
        <div key={`${p.trustee?.name}|${i}`} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span className="ofs-mono" style={{ flex: '1 1 150px', minWidth: 0, overflowWrap: 'anywhere' }}>{p.trustee?.name}</span>
          <Tag tone={p.permission_type === 'deny' ? 'bad' : PERM_TONE[p.permission] || 'unk'}>{PERM_KO[p.permission] || p.permission}{p.permission_type === 'deny' ? '(거부)' : ''}</Tag>
          <button type="button" className="ofs-btn" style={{ minHeight: 28 }} onClick={() => onChange(list.filter((_, j) => j !== i))}>빼기</button>
        </div>
      ))}
      {adding ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <input className="ofs-in ofs-mono" style={{ flex: '1 1 160px', width: 'auto' }} placeholder="DOM\group 또는 Everyone" value={who} onChange={(e) => setWho(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
          <Select sort={false} className="ofs-in" style={{ width: 'auto' }} aria-label="대상 종류" value={kind} onChange={(e) => setKind(e.target.value)}><option value="group">그룹</option><option value="user">사용자</option></Select>
          <Select sort={false} className="ofs-in" style={{ width: 'auto' }} aria-label="권한" value={perm} onChange={(e) => setPerm(e.target.value)}><option value="full">전체</option><option value="change">변경</option><option value="read">읽기</option></Select>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5 }}><input type="checkbox" checked={deny} onChange={(e) => setDeny(e.target.checked)} />거부</label>
          <button type="button" className="ofs-btn primary" onClick={add} disabled={!who.trim()}>넣기</button>
        </div>
      ) : <div><button type="button" className="ofs-btn" onClick={() => setAdding(true)}>사용자 · 그룹 추가</button></div>}
    </div>
  );
}

/** 변경 3단계(시안 ②) — 입력 → 확인 → 실행 · 결과. */
function ChangePanel({ a, row, zone, dev, menu, tab, cat, zoneList, crumb, writeOn, onClose, reload }) {
  const fields = a.fields || [];
  const generic = a.kind === 'edit' || a.kind === 'settings';
  const [genericBase, setGenericBase] = useState(null);
  const [form, setForm] = useState(() => {
    const f = initialForm(fields);
    for (const x of fields) if (x.q === 'zone') f[x.k] = zone || 'System';   // 시안 ① 액세스 존 'System' · ② '?zone=System'
    for (const x of fields) if (x.ui === 'smbperms') f[x.k] = [];
    return f;
  });
  const [touched, setTouched] = useState(() => new Set());
  const [gform, setGform] = useState({});
  const [step, setStep] = useState(1);
  const [confirm, setConfirm] = useState('');
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [pv, setPv] = useState(null);
  const [openInfo, setOpenInfo] = useState(null);
  const [sentAt, setSentAt] = useState(0);
  const [result, setResult] = useState(null);
  const [verify, setVerify] = useState(null);
  const [formErr, setFormErr] = useState(null);
  const [folder, setFolder] = useState(null);   // 확인 단계 '하는 일' — 만들 폴더가 이미 있는가(V.folderState · 'loading')
  const pvSeq = useRef(0);   // v3.114.0 반증 12: 늦게 온 이전 미리 보기가 새 것을 덮지 않게
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const danger = a.risk === 'danger';
  const idKey = tab.id || 'id';

  useEffect(() => {
    if (!generic) return undefined;
    if (a.kind === 'edit') { setGenericBase(row || {}); return undefined; }
    let dead = false;
    readTab(dev, cat, { menu: menu.key, tab: a.tab, zone: tab?.zone ? zone : undefined })
      .then((r) => { if (!dead) setGenericBase(r.ok ? objectOf(r.value?.data) || {} : { __err: r.reason || '현재 값을 읽지 못했습니다' }); });
    return () => { dead = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const octKeys = useMemo(() => octalKeys(menu, a), [menu, a]);
  const gfields = useMemo(() => (genericBase && !genericBase.__err ? editFields(genericBase, { octal: octKeys }) : []), [genericBase]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (gfields.length) setGform(Object.fromEntries(gfields.map((f) => [f.k, f.initial]))); }, [gfields]);

  const setField = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setTouched((t) => new Set(t).add(k)); };
  const buildBody = () => {
    if (generic) {
      const d = diffChanges(gfields, gform);
      if (d.error) return { error: d.error.reason };
      if (!Object.keys(d.changes).length) return { error: '바꾼 칸이 없습니다.' };
      return { body: { changes: d.changes }, changes: d.changes };
    }
    const params = {};
    for (const f of fields) {
      if (f.adv && !touched.has(f.k)) continue;   // 시안: 고급 설정은 건드리지 않으면 클러스터 기본값 그대로(보내지 않는다)
      if (f.ui === 'smbperms') { if (Array.isArray(form[f.k]) && form[f.k].length) params[f.k] = form[f.k]; continue; }
      params[f.k] = form[f.k];
    }
    return { body: { params }, params };
  };
  const reqBody = (b) => ({ menu: menu.key, action: a.key, row: row || undefined, zone: zone || undefined, ...b.body });

  const toConfirm = async () => {
    if (!writeOn) { setFormErr(CLOSED); return; }
    const b = buildBody();
    if (b.error) { setFormErr(b.error); return; }
    const seq = ++pvSeq.current;
    const key = JSON.stringify(reqBody(b));
    setFormErr(null); setStep(2); setPv({ loading: true }); setConfirm(''); setOtp(''); setOpenInfo(null);
    // 사용자 결정(2026-12-20 '폴더를 읽어 정확히'): 경로를 만드는 만들기는 부모 폴더를 한 번 읽어 그 이름이 있는지 본다(파일 시스템 탐색기와 같은 읽기)
    const po = a.kind === 'create' && b.params?.create_path === true ? V.parentOf(b.params?.path) : null;
    setFolder(po ? 'loading' : null);
    if (po) {
      readTab(dev, cat, { menu: 'explorer', tab: 'dir', path: po.parent })
        .then((fr) => { if (alive.current && pvSeq.current === seq) setFolder(V.folderState(fr, po.name)); });
    }
    let r;
    try { r = await sendJson(`/tools/isilon-onefs/${enc(dev.id)}/preview`, 'POST', reqBody(b), { timeoutMs: 20_000 }); } catch (e) { r = { ok: false, code: typeof e?.body?.code === 'string' ? e.body.code : 'error', reason: e?.body?.reason || String(e?.message || e) }; }
    if (!alive.current || pvSeq.current !== seq) return;
    if (!r.ok && r.code === 'bad-input') { setFormErr(r.reason); setStep(1); setPv(null); return; }
    setPv(r.ok ? { v: r, key } : { err: r.reason || '요청을 만들지 못했습니다' });
    // 시안: 삭제는 '이 공유를 쓰는 연결 수' 를 함께 — SMB 열린 파일 목록에서 그 공유 경로 아래 것을 센다
    if (menu.key === 'smb' && tab.key === 'shares' && a.kind === 'delete' && row?.path) {
      const of = await readTab(dev, cat, { menu: 'smb', tab: 'openfiles' });
      if (alive.current && pvSeq.current === seq) setOpenInfo(of.ok ? (V.shareOpenFiles(row.path, of.value?.data?.openfiles) || { na: true }) : { err: of.reason || '열린 파일을 읽지 못했습니다' });
    }
  };
  const go = async () => {
    if (!writeOn) { setFormErr(CLOSED); return; }
    const b = buildBody();
    if (b.error) { setFormErr(b.error); setStep(1); return; }
    if (!pv?.v || pv.key !== JSON.stringify(reqBody(b))) { setFormErr('확인 단계의 요청과 지금 입력이 다릅니다 — 뒤로 갔다가 다시 확인하세요.'); return; }
    setBusy(true); setSentAt(Date.now()); setStep(3); setResult(null); setVerify(null);
    let r;
    try {
      // 반증 L4: 403 을 모두 OTP 로 단정하지 않는다. v3.114.0 반증 4 · 재확인 4: 상태를 버리지 않는 쓰기로 받아 '보내기 전 거절'(코드 · 코드 없는 4xx 게이트)과
      //   '답을 받지 못함'(연결 · 시한 · 코드 없는 5xx — 보냈을 수 있음)을 판정 하나(onefsText.changeOutcome)로 가른다.
      r = changeOutcome(await sendJsonStatus(`/tools/isilon-onefs/${enc(dev.id)}/change`, 'POST', { ...reqBody(b), confirm, otp: danger ? otp : undefined }, { timeoutMs: waitMs(cat?.limits, 'change') }));
    } catch (e) { r = changeOutcome(null, e); }
    // 시안 ③ '패널을 닫아도 계속됩니다' — 닫혀도 목록은 다시 읽는다(아래 reload 는 화면 쪽 함수)
    const fresh = r.ok ? await reload() : null;
    if (!r.ok && !alive.current) reload();
    if (!alive.current) return;
    setBusy(false);
    if (!r.ok && (r.code === 'bad-input' || r.code === 'confirm' || r.code === 'otp')) { setFormErr(r.reason); setStep(r.code === 'bad-input' ? 1 : 2); return; }
    setResult(r);
    if (r.ok) {
      const vName = a.kind === 'create' ? String(b.params?.name ?? b.params?.path ?? '').trim() : row ? String(getPath(row, idKey) ?? row.name ?? '') : '';
      // v3.114.0 반증 13: 화면이 읽은 존과 다른 존에 만들었으면 그 존을 따로 읽어 확인한다(화면 목록은 읽은 존 그대로 둔다)
      const zf = fields.find((x) => x.q === 'zone');
      const sentZone = zf ? String(b.params?.[zf.k] ?? '').trim() || 'System' : '';
      const other = zf && tab?.zone && sentZone !== (zone || 'System');
      const vr = other ? await readTab(dev, cat, { menu: menu.key, tab: a.tab, zone: sentZone }) : fresh;
      if (!alive.current) return;
      const rows = vr?.ok ? rowsOf(tab, vr.value?.data) : null;
      setVerify(rows ? V.verifyAfter({ kind: a.kind, name: vName, idKey, rows, listLabel: `${tab.label} 목록` }) : { ok: null, text: `${tab.label} 목록을 다시 읽지 못했습니다 — 이 화면 다시 읽기로 확인하세요` });
    }
  };

  const target = row ? V.targetOf(row, idKey) : String(form.name ?? form.path ?? '').trim();
  const b0 = step >= 2 ? buildBody() : null;
  const doing = V.doingText(a, menu, { params: b0?.params, row, changes: b0?.changes, idKey, tabLabel: tab.label, folder });
  const nameOk = confirm.trim() === String(dev.name).trim();
  const pvFresh = !!pv?.v && !!b0 && !b0.error && pv.key === JSON.stringify(reqBody(b0));
  const canRun = writeOn && !busy && nameOk && pvFresh && !(danger && cat?.otpRequired && otp.length < 6);
  const baseFields = fields.filter((f) => !f.adv);
  const advFields = fields.filter((f) => f.adv);
  const rt = V.resultTone(result);
  // 시안 ② 단계 머리 — 번호 · 단계 이름 · 부제(패널에서는 지금 단계 하나만)
  const STEP = { 1: ['입력', `OneFS 의 ‘${a.label}’ 와 같은 칸`], 2: ['확인', '무엇이 어디에서 바뀌는지'], 3: ['실행 · 결과', '패널을 닫아도 계속됩니다'] };
  const title = `${crumb ? `${crumb} › ` : ''}${a.label}${target ? ` — ${target}` : ''}`;

  const fieldEl = (f) => {
    if (f.t === 'bool') {
      return (
        <label key={f.k} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
          <input type="checkbox" checked={!!form[f.k]} onChange={(e) => setField(f.k, e.target.checked)} style={{ width: 16, height: 16, accentColor: '#3b82f6' }} /> {f.l}
        </label>
      );
    }
    if (f.ui === 'smbperms') return <div key={f.k} className="ofs-fld">{f.l}<PermsEditor value={form[f.k]} onChange={(v) => setField(f.k, v)} /></div>;
    let input;
    if (f.q === 'zone' && zoneList) {
      const cur = form[f.k] || 'System';
      input = <Select sort={false} className="ofs-in" value={cur} onChange={(e) => setField(f.k, e.target.value)}>{(zoneList.includes(cur) ? zoneList : [cur, ...zoneList]).map((z) => <option key={z} value={z}>{z}</option>)}</Select>;
    } else if (f.t === 'select') {
      input = <Select sort={false} className="ofs-in" value={form[f.k] ?? ''} onChange={(e) => setField(f.k, e.target.value)}><option value="">—</option>{(f.opts || []).map((o) => <option key={o} value={o}>{o}</option>)}</Select>;
    } else if (f.t === 'json' || f.t === 'list') {
      input = <textarea className="ofs-in ofs-mono" rows={f.t === 'json' ? 4 : 3} placeholder={f.ph || ''} value={form[f.k] ?? ''} onChange={(e) => setField(f.k, e.target.value)} />;
    } else {
      input = <input className={`ofs-in${f.t === 'path' ? ' ofs-mono' : ''}`} type={f.t === 'secret' ? 'password' : 'text'} autoComplete={f.t === 'secret' ? 'new-password' : 'off'} placeholder={f.ph || ''} value={form[f.k] ?? ''} onChange={(e) => setField(f.k, e.target.value)} />;
    }
    return <label key={f.k} className="ofs-fld">{f.l}{input}</label>;
  };

  return (
    <SidePanel title={title} onClose={onClose}
      head={<div className="ofs-stephd"><span className="ofs-num">{step}</span><b>{STEP[step][0]}</b><span className="ofs-muted" style={{ fontSize: 12 }}>{STEP[step][1]}</span></div>}>
      <div className="ofs-muted" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{title}</div>

      {step === 1 ? (
        <>
          {generic ? (
            genericBase === null ? <Loading /> : genericBase.__err ? <div className="ofs-err">현재 값을 읽지 못했습니다 — {genericBase.__err}</div> : (
              <>
                {gfields.map((f) => (
                  <label key={f.k} className="ofs-fld"><span className="ofs-mono">{f.k}</span>
                    {f.kind === 'bool' ? <input type="checkbox" checked={!!gform[f.k]} onChange={(e) => setGform({ ...gform, [f.k]: e.target.checked })} style={{ width: 16, height: 16, accentColor: '#3b82f6' }} />
                      : f.kind === 'list' ? <textarea className="ofs-in" rows={3} value={gform[f.k] ?? ''} onChange={(e) => setGform({ ...gform, [f.k]: e.target.value })} />
                        : <input className="ofs-in" placeholder={f.kind === 'octal' ? OCTAL_PH : undefined} value={gform[f.k] ?? ''} onChange={(e) => setGform({ ...gform, [f.k]: e.target.value })} />}
                  </label>
                ))}
                {!gfields.length ? <div className="ofs-muted">일반 수정으로 바꿀 수 있는 칸(글자 · 수 · 예/아니오 · 글자 목록)이 없습니다.</div> : null}
              </>
            )
          ) : (
            <>
              {baseFields.map(fieldEl)}
              {!fields.length ? <div className="ofs-muted">입력할 값이 없습니다 — 다음 단계에서 확인만 합니다.</div> : null}
              {advFields.length ? (
                <details>
                  <summary className="ofs-muted" style={{ cursor: 'pointer', fontSize: 12.5 }}>고급 설정</summary>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 10 }}>{advFields.map(fieldEl)}</div>
                </details>
              ) : null}
              {advFields.length ? <div className="ofs-muted" style={{ fontSize: 12 }}>{V.advNote(advFields.map((f) => f.l))}</div> : null}
            </>
          )}
          {formErr ? <div className="ofs-err">{formErr}</div> : null}
          {!writeOn ? <div className="ofs-err">{CLOSED}</div> : null}
          <div className="ofs-foot">
            <button type="button" className="ofs-btn" onClick={onClose}>취소</button>
            <button type="button" className="ofs-btn primary" disabled={!writeOn || (generic && (!genericBase || genericBase.__err))} onClick={toConfirm}>다음 — 확인</button>
          </div>
        </>
      ) : null}

      {step === 2 ? (
        <>
          <div className="ofs-kv"><span>대상</span><b>{dev.datacenter ? `${dev.datacenter} · ` : ''}{dev.name}</b></div>
          <div className="ofs-kv"><span>하는 일</span><span>{doing}</span></div>
          <div className="ofs-kv"><span>실행 위치</span><span>{V.whereText(dev)}</span></div>
          <div className="ofs-kv"><span>쓰는 계정</span><span>{dev.demo ? '데모 — 계정을 쓰지 않음' : <>이 클러스터에 등록한 <b>변경용 계정</b> (조회용 계정과 따로)</>}</span></div>
          {openInfo ? (
            <div className="ofs-kv"><span>이 공유를 쓰는 연결</span>
              <span>{openInfo.err ? `읽지 못함 — ${openInfo.err}` : openInfo.na ? '사용자별 경로(%U)라 세지 않음' : `열린 파일 ${openInfo.files}개${openInfo.users.length ? ` · ${openInfo.users.join(', ')}` : ''} (SMB 열린 파일 목록 기준)`}</span>
            </div>
          ) : null}
          {danger ? <div className="ofs-err"><b>위험 작업</b> — {a.note || '접속이 끊기거나 되돌리기 어려운 작업입니다.'} 실행하려면 클러스터 이름{cat?.otpRequired ? '과 본인 OTP' : ''}가 필요합니다.</div> : null}
          <div>
            <div className="ofs-muted" style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>클러스터에 보낼 요청</div>
            {pv?.loading ? <div className="ofs-code">요청을 만드는 중…</div>
              : pv?.err ? <div className="ofs-err">요청을 만들지 못했습니다 — {pv.err}</div>
                : <pre className="ofs-code">{V.previewLines(pv?.v, { octal: octKeys }).join('\n')}</pre>}
          </div>
          <label className="ofs-fld">계속하려면 클러스터 이름을 입력하세요
            <input className="ofs-in ofs-mono" placeholder={dev.name} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          </label>
          {danger && cat?.otpRequired ? (
            <label className="ofs-fld">본인 OTP(위험 작업)
              <input className="ofs-in ofs-mono" inputMode="numeric" style={{ width: 160 }} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 8))} autoComplete="one-time-code" />
            </label>
          ) : null}
          <div className="ofs-muted" style={{ fontSize: 12 }}>이름이 맞기 전에는 실행 버튼이 열리지 않습니다.</div>
          {formErr ? <div className="ofs-err">{formErr}</div> : null}
          {!writeOn ? <div className="ofs-err">{CLOSED}</div> : null}
          <div className="ofs-foot">
            <button type="button" className="ofs-btn" onClick={() => { pvSeq.current += 1; setStep(1); setFormErr(null); }}>뒤로</button>
            <button type="button" className={`ofs-btn ${canRun ? 'primary' : 'off'}`} aria-disabled={!canRun} disabled={!canRun} onClick={go}>실행</button>
          </div>
        </>
      ) : null}

      {step === 3 ? (
        <>
          {V.timelineSteps({ dev, kind: a.kind, sentAt, r: result, verify }).map((s) => (
            <div key={s.title} className="ofs-row">
              <span className="ofs-dot" style={{ background: DOT[s.tone] }} />
              <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}><b>{s.title}</b> <span className="ofs-muted">{s.time}</span>{s.sub ? <><br /><span className="ofs-muted">{s.sub}</span></> : null}</div>
            </div>
          ))}
          {result && !result.ok ? (
            <div className="ofs-row" style={{ borderTop: '1px solid var(--border-soft)', paddingTop: 12 }}>
              <Tag tone={rt.tone}>{rt.label}</Tag><span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{resultTitle(result)} — {result.reason}</span>
            </div>
          ) : null}
          {result?.audit ? <div className="ofs-code">{V.auditLine(result.audit, target, menu)}</div> : null}
        </>
      ) : null}
    </SidePanel>
  );
}

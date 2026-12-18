/**
 * 물리서버 관리(#/tools/physical-servers) — 시안 docs/design/physical-server(2026-12-18 컨펌 '이 시안으로 구현').
 *
 * 배치: 상단 법인 메뉴(이슈 많은 순) → KPI(눌러서 거르기) → 검색·구분·묶기 → 저장한 보기 → '확인이 필요한 서버' 표 → '정상' 묶음 → 오른쪽 상세 칸.
 * 사용자 결정: 보증 만료·랙 위치는 수집하지 않아 1차에서 뺐다 · 식별 LED 같은 새 쓰기 동작은 만들지 않는다 —
 *   동작은 기존 도구로 잇는다(iDRAC 웹 · 원격 명령 · iDRAC 통합 추이 · 기존 상세/센서 창) + 내보내기.
 * ⚠ 판정은 서버(idrac/physicalBoard.js), 글자·필터는 physicalServersText.js. 이 파일은 조립만 한다.
 * ⚠ 폴링하지 않는다 — 전 서버를 훑는 무거운 API 라 마운트 1회 + '새로 고침' 버튼(v2.508 규약). 늦게 온 이전 응답은 버린다.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, canCsv, toolAllowed } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import { dayStamp } from '../../dayStamp.js';
import { IdracDetailModal } from '../idrac/IdracDetailModal.jsx';
import { partsReasonText } from '../idrac/hwStatusText.js';
import {
  ALL_CORPS, STATUS_KEYS, STATUS_TEXT, STATUS_COLOR, KIND_TEXT, BUILTIN_VIEWS, GROUP_TEXT,
  pctText, tempText, wattsText, kwText, powerStateText, pctOf, locationText, whyText, partChips, summaryOf,
  filterRows, splitIssues, groupRows, corpChips, corpChipTitle, wattsNote, inletNote, bmcUrl, csvOf,
  SAVED_VIEWS_KEY, parseSavedViews, savedViewLabel, dash,
} from './physicalServersText.js';

const ISSUE_PAGE = 15;
const OK_PAGE = 10;
const MORE = 30;

const dot = (color, size = 8) => ({ display: 'inline-block', width: size, height: size, borderRadius: '50%', background: color, flex: 'none' });

function StatusBadge({ r }) {
  return (
    <span title={whyText(r)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap', fontSize: 12 }}>
      <span style={dot(STATUS_COLOR[r.status])} />{STATUS_TEXT[r.status] || r.status}
    </span>
  );
}

function CpuBar({ v }) {
  if (v == null) return <span className="muted">—</span>;
  const color = v >= 90 ? 'var(--red)' : v >= 70 ? 'var(--amber)' : 'var(--accent)';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
      <span style={{ width: 56, height: 6, borderRadius: 3, background: 'var(--border-soft)', overflow: 'hidden', flex: 'none' }}>
        <span style={{ display: 'block', width: `${Math.max(2, Math.min(100, v))}%`, height: '100%', background: color }} />
      </span>
      <span style={{ fontVariantNumeric: 'tabular-nums' }}>{pctText(v)}</span>
    </span>
  );
}

function PartsCell({ parts }) {
  if (!parts) return <span className="muted">—</span>;
  if (!parts.judged) return <span className="muted" title={partsReasonText(parts.reason)}>판정 불가</span>;
  const chips = partChips(parts);
  if (!chips.length) return <span className="muted">이상 없음{parts.stale ? ' · 오래됨' : ''}</span>;
  return (
    <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 4 }}>
      {chips.map((c) => (
        <span key={c.kind} className={`badge ${c.state === 'fault' ? 'red' : 'amber'}`} style={{ fontSize: 11 }}>{c.text}</span>
      ))}
    </span>
  );
}

/** 서버 표 — 확인이 필요한 서버 · 정상 묶음 안에서 같이 쓴다. */
function ServerTable({ rows, limit, showCorp, compact, selected, onToggle, onToggleAll, openKey, onOpen }) {
  const allOn = rows.length > 0 && rows.every((r) => selected.has(r.key));
  return (
    <STable className="table" minWidth={compact ? 760 : 1060} limit={limit}>
      <thead>
        <tr>
          <th data-nosort style={{ width: 28 }}>
            <input type="checkbox" aria-label="모두 선택" checked={allOn} onChange={() => onToggleAll(rows, !allOn)} />
          </th>
          <th>상태</th>
          <th>서버</th>
          {showCorp && <th>법인</th>}
          {!compact && <th>위치</th>}
          {!compact && <th>모델</th>}
          <th>구분</th>
          <th>CPU 사용률</th>
          <th>흡기</th>
          <th>전력</th>
          <th data-nosort>부품</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} onClick={() => onOpen(r.key)} style={{ cursor: 'pointer', background: openKey === r.key ? 'var(--panel-2)' : undefined }}>
            <td data-sort="" onClick={(e) => e.stopPropagation()}>
              <input type="checkbox" aria-label={`${r.name} 선택`} checked={selected.has(r.key)} onChange={() => onToggle(r.key)} />
            </td>
            <td data-sort={STATUS_KEYS.indexOf(r.status)}><StatusBadge r={r} /></td>
            <td style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{r.name}</div>
              <div className="muted" style={{ fontSize: 11, fontFamily: 'var(--mono)' }}>{dash(r.serviceTag)}</div>
            </td>
            {showCorp && <td>{r.corpName}</td>}
            {!compact && <td>{locationText(r)}</td>}
            {!compact && <td>{dash(r.model)}</td>}
            <td>{KIND_TEXT[r.kind] || r.kind}</td>
            <td data-sort={r.cpu == null ? '' : r.cpu}><CpuBar v={r.cpu} /></td>
            <td data-sort={r.inlet == null ? '' : r.inlet} style={{ whiteSpace: 'nowrap', color: r.inletStatus === 'warn' || r.inletStatus === 'hot' ? 'var(--amber)' : undefined }}>{tempText(r.inlet)}</td>
            <td data-sort={r.watts == null ? '' : r.watts} style={{ whiteSpace: 'nowrap' }}>{wattsText(r.watts)}</td>
            <td><PartsCell parts={r.parts} /></td>
          </tr>
        ))}
      </tbody>
    </STable>
  );
}

function Kpi({ label, value, sub, active, color, onClick }) {
  const inner = (
    <>
      <div className="muted" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>{color && <span style={dot(color)} />}{label}</div>
      <div style={{ fontSize: 24, fontWeight: 700, fontVariantNumeric: 'tabular-nums', marginTop: 4 }}>{value}</div>
      {sub && <div className="muted" style={{ fontSize: 11, marginTop: 2, overflowWrap: 'anywhere' }}>{sub}</div>}
    </>
  );
  const style = { padding: 12, minWidth: 0, textAlign: 'left', border: active ? '1px solid var(--accent)' : undefined };
  return onClick
    ? <button type="button" className="card" style={{ ...style, cursor: 'pointer', color: 'inherit', font: 'inherit' }} aria-pressed={!!active} onClick={onClick}>{inner}</button>
    : <div className="card" style={style}>{inner}</div>;
}

function Gauge({ label, value, text, max = 100, warn, crit }) {
  const pct = value == null ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  const color = value == null ? 'var(--text-faint)' : crit != null && value >= crit ? 'var(--red)' : warn != null && value >= warn ? 'var(--amber)' : 'var(--accent-2)';
  return (
    <div style={{ minWidth: 0 }}>
      <div className="muted" style={{ fontSize: 11 }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, color }}>{text}</div>
      <div style={{ height: 4, borderRadius: 2, background: 'var(--border-soft)', marginTop: 4 }}>
        <div style={{ width: `${pct}%`, height: '100%', borderRadius: 2, background: color }} />
      </div>
    </div>
  );
}

const SUBSYS = [['cpu', 'CPU'], ['memory', '메모리'], ['psu', '전원'], ['storage', '디스크'], ['fan', '팬'], ['overall', '전체']];
const SUB_TEXT = { ok: '정상', warn: '주의', fault: '장애', unknown: '확인 불가' };
const SUB_COLOR = { ok: 'var(--green)', warn: 'var(--amber)', fault: 'var(--red)', unknown: 'var(--text-faint)' };

function Drawer({ rowKey, row, onClose, onFull }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [tab, setTab] = useState('sum');
  const gen = useRef(0);
  useEffect(() => {
    const my = ++gen.current;
    setD(null); setErr(null);
    fetchJson('/admin/idrac/physical-board/detail', { key: rowKey })
      .then((x) => { if (my === gen.current) setD(x); })
      .catch((e) => { if (my === gen.current) setErr(e); });
  }, [rowKey]);
  const r = d?.row || row;
  if (!r) return null;
  const url = bmcUrl(r.host);
  const maxBar = Math.max(30, ...((d?.inlet24h || []).map((b) => b.v || 0)));
  return (
    <aside className="card" style={{ padding: 14, minWidth: 0, alignSelf: 'start', position: 'sticky', top: 8 }} aria-label="서버 상세">
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <StatusBadge r={r} /><span className="muted" style={{ fontSize: 12 }}>{KIND_TEXT[r.kind]}</span>
          </div>
          <div style={{ fontSize: 16, fontWeight: 700, overflowWrap: 'anywhere', marginTop: 4 }}>{r.name}</div>
          <div className="muted" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{r.corpName} · {dash(r.model)}</div>
        </div>
        <button type="button" className="tab" onClick={onClose} aria-label="상세 닫기">닫기</button>
      </div>
      <div className="flex" style={{ gap: 6, margin: '10px 0', flexWrap: 'wrap' }}>
        {[['sum', '요약'], ['parts', '부품'], ['events', '이벤트']].map(([k, l]) => (
          <button key={k} type="button" className={`tab${tab === k ? ' active' : ''}`} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {err && <ErrorBox error={err} />}
      {!d && !err && <Loading />}
      {d && tab === 'sum' && (
        <div style={{ display: 'grid', gap: 12, minWidth: 0 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 10 }}>
            <Gauge label="CPU" value={r.cpu} text={pctText(r.cpu)} warn={70} crit={90} />
            <Gauge label="흡기" value={r.inlet} text={tempText(r.inlet)} max={40} warn={27.01} crit={32.01} />
            <Gauge label="전력" value={r.watts} text={wattsText(r.watts)} max={Math.max(1000, r.watts || 0)} />
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>흡기 24시간</div>
            {d.seriesAvailable && (d.inlet24h || []).some((b) => b.v != null) ? (
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 1, height: 44 }} role="img" aria-label="흡기 24시간 막대">
                {d.inlet24h.map((b, i) => (
                  <span key={i} title={b.v == null ? '못 읽음' : tempText(b.v)}
                    style={{ flex: 1, minWidth: 0, height: b.v == null ? 2 : `${Math.max(6, (b.v / maxBar) * 100)}%`, background: b.v == null ? 'var(--border-soft)' : b.v > 27 ? 'var(--amber)' : 'var(--accent-2)', borderRadius: 1 }} />
                ))}
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 12 }}>{d.seriesAvailable ? '최근 24시간 흡기 표본이 없습니다.' : '엣지(위임) 서버는 중앙에 이력이 없어 최신 값만 있습니다.'}</div>
            )}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 6 }}>
            {SUBSYS.map(([k, l]) => {
              const v = d.subsystems?.[k];
              return (
                <div key={k} style={{ border: '1px solid var(--border-soft)', borderRadius: 6, padding: '6px 8px', minWidth: 0 }}>
                  <div className="muted" style={{ fontSize: 11 }}>{l}</div>
                  <div style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={dot(v ? SUB_COLOR[v] : 'var(--border)')} />{v ? SUB_TEXT[v] : '—'}
                  </div>
                </div>
              );
            })}
          </div>
          <dl style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0,1fr)', gap: '4px 12px', fontSize: 12, margin: 0 }}>
            <dt className="muted">서비스 태그</dt><dd style={{ margin: 0, fontFamily: 'var(--mono)' }}>{dash(r.serviceTag)}</dd>
            <dt className="muted">iDRAC 주소</dt><dd style={{ margin: 0, fontFamily: 'var(--mono)', overflowWrap: 'anywhere' }}>{dash(r.host)}</dd>
            <dt className="muted">위치</dt><dd style={{ margin: 0 }}>{locationText(r)}</dd>
            <dt className="muted">전원</dt><dd style={{ margin: 0 }}>{powerStateText(r.powerState)}</dd>
            <dt className="muted">iDRAC 펌웨어</dt><dd style={{ margin: 0 }}>{dash(r.idracFw)}</dd>
            <dt className="muted">BIOS</dt><dd style={{ margin: 0 }}>{dash(d.bios)}</dd>
            <dt className="muted">CPU · 메모리</dt><dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{dash(d.cpuModel)}{d.memGiB != null ? ` · ${d.memGiB} GiB` : ''}</dd>
          </dl>
          {r.why?.length > 0 && r.status !== 'ok' && <div style={{ fontSize: 12, color: STATUS_COLOR[r.status] }}>{whyText(r)}</div>}
        </div>
      )}
      {d && tab === 'parts' && (
        (d.faults || []).length === 0 ? (
          <div className="muted" style={{ fontSize: 12 }}>{r.parts?.judged ? '장애·경고 부품이 없습니다.' : `판정 불가 — ${partsReasonText(r.parts?.reason)}.`}</div>
        ) : (
          <div style={{ display: 'grid', gap: 6 }}>
            {d.faults.map((f, i) => (
              <div key={i} style={{ border: '1px solid var(--border-soft)', borderRadius: 6, padding: '6px 8px', fontSize: 12 }}>
                <span className={`badge ${f.state === 'fault' ? 'red' : 'amber'}`} style={{ fontSize: 11, marginRight: 6 }}>{f.state === 'fault' ? '장애' : '경고'}</span>
                <b>{f.kindLabel}</b> {f.label}{f.raw ? <span className="muted"> · {f.raw}</span> : null}
              </div>
            ))}
            {d.faultsOmitted > 0 && <div className="muted" style={{ fontSize: 11 }}>그 밖에 {d.faultsOmitted}건</div>}
          </div>
        )
      )}
      {d && tab === 'events' && (
        !d.events?.enabled && !(d.events?.open || []).length ? (
          <div className="muted" style={{ fontSize: 12 }}>파트 장애 기록 기능이 꺼져 있어 이 서버의 장애 이력이 없습니다. 설정은 ‘파트 장애(부품)’ 도구에서 합니다.</div>
        ) : (d.events?.open || []).length === 0 ? (
          <div className="muted" style={{ fontSize: 12 }}>열린 부품 장애 기록이 없습니다.</div>
        ) : (
          <div style={{ display: 'grid', gap: 6 }}>
            {d.events.open.map((e, i) => (
              <div key={i} style={{ fontSize: 12, borderLeft: `3px solid ${e.state === 'fault' ? 'var(--red)' : 'var(--amber)'}`, paddingLeft: 8 }}>
                <b>{e.kindLabel}</b> {e.label}
                <div className="muted" style={{ fontSize: 11 }}>처음 {e.firstSeenAt ? new Date(e.firstSeenAt).toLocaleString('ko-KR', { hour12: false }) : '—'}</div>
              </div>
            ))}
          </div>
        )
      )}
      <div className="flex" style={{ gap: 6, marginTop: 12, flexWrap: 'wrap' }}>
        {url && <a className="tab" href={url} target="_blank" rel="noreferrer" title="iDRAC 웹 화면을 새 탭으로 엽니다(자체서명 인증서 경고가 나올 수 있습니다)">iDRAC 콘솔 열기</a>}
        {toolAllowed('rma') && <a className="tab" href="#/tools/rma">원격 명령</a>}
        {toolAllowed('idrac-trend') && <a className="tab" href="#/tools/idrac-trend">5년 추이</a>}
        <button type="button" className="tab" onClick={onFull}>센서 · 버전 전체</button>
      </div>
    </aside>
  );
}

export default function PhysicalServers() {
  // ⚠ 훅은 전부 조기 return 위에(React #310).
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [corp, setCorp] = useState(ALL_CORPS);
  const [status, setStatus] = useState('all');
  const [kind, setKind] = useState('all');
  const [q, setQ] = useState('');
  const [groupBy, setGroupBy] = useState('site');
  const [views, setViews] = useState([]); // 켠 기본 보기 id
  const [saved, setSaved] = useState(() => { try { return parseSavedViews(localStorage.getItem(SAVED_VIEWS_KEY)); } catch { return []; } });
  const [issueLimit, setIssueLimit] = useState(ISSUE_PAGE);
  const [openGroups, setOpenGroups] = useState({});
  const [groupLimit, setGroupLimit] = useState({});
  const [selected, setSelected] = useState(() => new Set());
  const [openKey, setOpenKey] = useState(null);
  const [full, setFull] = useState(null);
  const [msg, setMsg] = useState('');
  const gen = useRef(0);

  async function load() {
    const my = ++gen.current;
    setLoading(true);
    try {
      const d = await fetchJson('/admin/idrac/physical-board');
      if (my !== gen.current) return; // 늦게 온 이전 응답은 버린다
      setData(d); setError(null);
    } catch (e) {
      if (my !== gen.current) return;
      setError(e);
    } finally {
      if (my === gen.current) setLoading(false);
    }
  }
  useEffect(() => { load(); }, []);
  useEffect(() => { setIssueLimit(ISSUE_PAGE); setGroupLimit({}); }, [corp, status, kind, q, views]);

  const chips = useMemo(() => corpChips(data), [data]);
  const summary = useMemo(() => summaryOf(data, corp), [data, corp]);
  const activeViews = useMemo(() => BUILTIN_VIEWS.filter((v) => views.includes(v.id)), [views]);
  const rows = useMemo(() => filterRows(data?.rows || [], { corp, status, kind, q, views: activeViews }), [data, corp, status, kind, q, activeViews]);
  const { issues, ok } = useMemo(() => splitIssues(rows), [rows]);
  const allCorps = corp === ALL_CORPS;
  const okGroups = useMemo(() => groupRows(ok, allCorps ? 'corp' : groupBy), [ok, allCorps, groupBy]);
  const rowByKey = useMemo(() => new Map((data?.rows || []).map((r) => [r.key, r])), [data]);
  const corpInfo = chips.find((c) => c.id === corp);

  function download(list, suffix) {
    try {
      const name = `physical-servers-${dayStamp()}${suffix}.csv`;
      const blob = new Blob([`﻿${csvOf(list)}`], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      setMsg(`서버 ${list.length}대를 CSV 로 내보냈습니다(${name}).`);
    } catch (e) { setMsg(`내보내기 실패: ${e?.message || e}`); }
  }
  const toggle = (k) => setSelected((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const toggleAll = (list, on) => setSelected((s) => { const n = new Set(s); for (const r of list) { if (on) n.add(r.key); else n.delete(r.key); } return n; });
  const toggleView = (id) => setViews((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));
  function saveCurrent() {
    const v = { id: `v${Date.now()}`, label: savedViewLabel({ status, kind, q }), status, kind, q };
    const next = [...saved.filter((x) => x.label !== v.label), v].slice(-12);
    setSaved(next);
    try { localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(next)); setMsg(`‘${v.label}’ 보기를 이 브라우저에 저장했습니다.`); } catch { setMsg('이 브라우저에 저장하지 못했습니다.'); }
  }
  function applySaved(v) { setStatus(v.status); setKind(v.kind); setQ(v.q); }
  function removeSaved(id) {
    const next = saved.filter((x) => x.id !== id);
    setSaved(next);
    try { localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(next)); } catch { /* 저장소 없음 */ }
  }

  if (error && !data) return <ErrorBox error={error} />;
  if (!data) return <Loading />;

  const total = summary?.total || 0;
  const selectedRows = [...selected].map((k) => rowByKey.get(k)).filter(Boolean);
  const openRow = openKey ? rowByKey.get(openKey) : null;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 12, minWidth: 0 }}>
      <div className="flex" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <b style={{ fontSize: 16 }}>물리서버 관리</b>
        <span className="muted" style={{ fontSize: 12 }}>iDRAC·iLO 로 수집한 서버 {data.totals?.total ?? 0}대{data.scoped ? ` · 권한 범위 밖 ${data.omittedOutOfScope}대 제외` : ''}</span>
        <span style={{ flex: 1 }} />
        {canCsv() && <button type="button" className="tab" onClick={() => download(rows, corp !== ALL_CORPS || status !== 'all' || kind !== 'all' || q || views.length ? '-filtered' : '')} disabled={!rows.length}>CSV</button>}
        <button type="button" className="tab" onClick={load} disabled={loading}>{loading ? '불러오는 중…' : '새로 고침'}</button>
      </div>
      {error && <div style={{ fontSize: 12, color: 'var(--amber)' }}>새로 고침 실패 — 아래는 직전 값입니다: {String(error?.message || error)}</div>}
      {msg && <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>{msg}</div>}

      <nav aria-label="법인" className="flex" style={{ gap: 6, flexWrap: 'wrap' }}>
        {chips.map((c) => (
          <button key={c.id} type="button" className={`tab${corp === c.id ? ' active' : ''}`} aria-pressed={corp === c.id} title={corpChipTitle(c)}
            onClick={() => { setCorp(c.id); setOpenKey(null); }} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {c.name} <span className="muted">{c.total}</span>
            {c.fault > 0 && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11 }}><span style={dot(STATUS_COLOR.fault, 7)} />{c.fault}</span>}
            {c.warn > 0 && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11 }}><span style={dot(STATUS_COLOR.warn, 7)} />{c.warn}</span>}
            {c.unknown > 0 && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11 }}><span style={dot(STATUS_COLOR.unknown, 7)} />{c.unknown}</span>}
            {!c.fault && !c.warn && !c.unknown && c.total > 0 && <span style={dot(STATUS_COLOR.ok, 7)} />}
          </button>
        ))}
      </nav>

      <div style={{ fontSize: 13 }}>
        <b>{corpInfo?.name || '전체 법인'}</b> <span className="muted">· {total}대{!allCorps && corpInfo?.sites?.length ? ` · 데이터센터 ${corpInfo.sites.length}곳` : ''}</span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))', gap: 10 }}>
        <Kpi label="전체" value={total} sub={`가상화 ${summary?.virt ?? 0} · 베어메탈 ${summary?.baremetal ?? 0}`} active={status === 'all'} onClick={() => setStatus('all')} />
        {STATUS_KEYS.map((s) => (
          <Kpi key={s} label={STATUS_TEXT[s]} color={STATUS_COLOR[s]} value={summary?.[s] ?? 0}
            sub={pctOf(summary?.[s] ?? 0, total) == null ? '' : `${pctOf(summary?.[s] ?? 0, total)}%`}
            active={status === s} onClick={() => setStatus(status === s ? 'all' : s)} />
        ))}
        <Kpi label="소비 전력" value={kwText(summary?.watts ?? null)} sub={wattsNote(summary)} />
        <Kpi label="평균 흡기 온도" value={tempText(summary?.inletAvg ?? null)} sub={inletNote(summary)} />
      </div>

      <div className="flex" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름 · 서비스 태그 · IP · 모델" aria-label="서버 검색"
          style={{ flex: '1 1 220px', minWidth: 0, maxWidth: 360 }} />
        <span className="muted" style={{ fontSize: 12 }}>구분</span>
        {['all', 'virt', 'baremetal'].map((k) => (
          <button key={k} type="button" className={`tab${kind === k ? ' active' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{k === 'all' ? '전체' : KIND_TEXT[k]}</button>
        ))}
        {!allCorps && (
          <>
            <span className="muted" style={{ fontSize: 12 }}>묶기</span>
            {['site', 'model', 'kind'].map((g) => (
              <button key={g} type="button" className={`tab${groupBy === g ? ' active' : ''}`} aria-pressed={groupBy === g} onClick={() => setGroupBy(g)}>{GROUP_TEXT[g]}</button>
            ))}
          </>
        )}
      </div>

      <div className="flex" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="muted" style={{ fontSize: 12 }}>저장한 보기</span>
        {BUILTIN_VIEWS.map((v) => (
          <button key={v.id} type="button" className={`tab${views.includes(v.id) ? ' active' : ''}`} aria-pressed={views.includes(v.id)} onClick={() => toggleView(v.id)}>{v.label}</button>
        ))}
        {saved.map((v) => (
          <span key={v.id} style={{ display: 'inline-flex', gap: 2 }}>
            <button type="button" className="tab" onClick={() => applySaved(v)} title="이 조건으로 거르기">{v.label}</button>
            <button type="button" className="tab" onClick={() => removeSaved(v.id)} aria-label={`${v.label} 보기 지우기`}>×</button>
          </span>
        ))}
        <button type="button" className="tab" onClick={saveCurrent}>+ 지금 조건 저장</button>
      </div>

      {selected.size > 0 && (
        <div className="card" style={{ padding: '8px 12px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', border: '1px solid var(--accent)' }}>
          <b style={{ fontSize: 13 }}>{selected.size}대 선택</b>
          {toolAllowed('rma') && <a className="tab" href="#/tools/rma" title="원격 명령 도구로 이동합니다 — 대상은 그 화면에서 고릅니다">원격 명령 실행</a>}
          <button type="button" className="tab" onClick={load} disabled={loading}>다시 읽기</button>
          {canCsv() && <button type="button" className="tab" onClick={() => download(selectedRows, '-selected')}>선택만 내보내기</button>}
          <button type="button" className="tab" onClick={() => setSelected(new Set())}>선택 해제</button>
        </div>
      )}

      <div className="pboard-main" data-drawer={openRow ? 'open' : 'closed'}>
        <div style={{ display: 'grid', gap: 12, minWidth: 0, alignContent: 'start' }}>
          <section className="card" style={{ padding: 0, minWidth: 0 }}>
            <div style={{ padding: '10px 14px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <b>확인이 필요한 서버</b><span className="muted" style={{ fontSize: 12 }}>장애 · 주의 · 못 읽음 {issues.length}대</span>
            </div>
            {issues.length === 0 ? (
              <div className="muted" style={{ padding: '0 14px 14px', fontSize: 13 }}>{rows.length ? '조건에 맞는 서버가 모두 정상입니다.' : '조건에 맞는 서버가 없습니다.'}</div>
            ) : (
              <>
                <ServerTable rows={issues} limit={issueLimit} showCorp={allCorps} compact={!!openRow} selected={selected} onToggle={toggle} onToggleAll={toggleAll} openKey={openKey} onOpen={setOpenKey} />
                {issues.length > issueLimit && (
                  <div style={{ padding: 10 }}>
                    <button type="button" className="tab" onClick={() => setIssueLimit((n) => n + MORE)}>더 보기 · {Math.min(MORE, issues.length - issueLimit)}대 (남은 {issues.length - issueLimit}대)</button>
                  </div>
                )}
              </>
            )}
          </section>

          <section className="card" style={{ padding: 0, minWidth: 0 }}>
            <div style={{ padding: '10px 14px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={dot(STATUS_COLOR.ok)} /><b>정상</b><span className="muted" style={{ fontSize: 12 }}>{ok.length}대 · {allCorps ? '법인' : GROUP_TEXT[groupBy]}별 묶음</span>
            </div>
            {okGroups.length === 0 && <div className="muted" style={{ padding: '0 14px 14px', fontSize: 13 }}>정상인 서버가 없습니다.</div>}
            {okGroups.map((g) => {
              const open = !!openGroups[g.key];
              const lim = groupLimit[g.key] || OK_PAGE;
              return (
                <div key={g.key} style={{ borderTop: '1px solid var(--border-soft)' }}>
                  <button type="button" onClick={() => setOpenGroups((o) => ({ ...o, [g.key]: !open }))} aria-expanded={open}
                    style={{ width: '100%', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 14px', background: 'none', border: 0, color: 'inherit', font: 'inherit', cursor: 'pointer', textAlign: 'left' }}>
                    <span aria-hidden>{open ? '▾' : '▸'}</span>
                    <b style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{g.label}</b>
                    <span className="muted" style={{ fontSize: 12 }}>{g.count}대 · 평균 CPU {pctText(g.cpuAvg)} · 전력 {kwText(g.watts)}{g.wattsPartial ? '(부분 합)' : ''}</span>
                  </button>
                  {open && (
                    <>
                      <ServerTable rows={g.rows} limit={lim} showCorp={false} compact={!!openRow} selected={selected} onToggle={toggle} onToggleAll={toggleAll} openKey={openKey} onOpen={setOpenKey} />
                      {g.rows.length > lim && (
                        <div style={{ padding: 10 }}>
                          <button type="button" className="tab" onClick={() => setGroupLimit((m) => ({ ...m, [g.key]: lim + MORE }))}>더 보기 · {Math.min(MORE, g.rows.length - lim)}대 (남은 {g.rows.length - lim}대)</button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </section>
          <div className="muted" style={{ fontSize: 11, lineHeight: 1.6 }}>
            제목을 누르면 정렬합니다(값이 없는 칸은 항상 뒤). ‘못 읽음’ 은 정상에도 장애에도 넣지 않고 따로 셉니다 — 부품 인벤토리를 받지 못했거나 오래된 서버입니다.
            흡기·CPU 는 최근 표본만 쓰고, 전력 합계는 읽은 서버만 더합니다. 표는 일부만 그리고 나머지는 ‘더 보기’ 로 엽니다.
          </div>
        </div>
        {openRow && <Drawer key={openKey} rowKey={openKey} row={openRow} onClose={() => setOpenKey(null)} onFull={() => setFull(openRow)} />}
      </div>

      {full && <IdracDetailModal server={{ id: full.id, name: full.name, remote: full.remote, serviceTag: full.serviceTag, datacenterId: full.corpId }} onClose={() => setFull(null)} />}
    </div>
  );
}

/**
 * Bareos 관리 도구의 '진행 현황' 탭(v2.833 · 사용자 요청 '진행 중인 백업 현황판 — 전체 법인 · 단일 법인 · 백업 속도 상태', Claude Design 시안 Bgr8WLF8UdNA1KtWpY5aQX).
 *   보기 셋: 전체 법인(합계 + 법인 카드) · 단일 법인(실행 중 잡의 진행량·속도 · 대기) · 속도 상태(법인별 지금 처리량 · 30분 흐름 · 느린 잡 · 오늘 평균).
 *   값은 GET /api/tools/bareos-backup/live — 이 화면이 열린 동안만 서버가 Director 에 상태를 묻는다(bareos/liveStatus.js — 닫으면 멈춘다).
 *   판정·문구는 bareosLiveText.js. 못 읽은 값은 '모름'(0 이 아니다) · 진척(읽은 양 / VM 용량)은 추정이라 화면이 밝힌다.
 * ⚠ 훅은 조기 return 위 · 400px 에서 가로 넘침 없게 그리드 칸은 minmax(0, 1fr) · 표는 STable(자기 가로 스크롤).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { keptNote } from '../loadErrorText.js';
import { usePolling, postJson } from '../../api.js';
import { demoOmitNote } from '../demoOmitText.js';   // 보안 잔여 11-27 G7: 데모 계정 판본에서 뺀 법인 안내
import { requireChanged } from '../changeResult.js';   // 128회차: 409(취소할 실행 없음 · 이미 보냄 · 돌고 있지 않음) 본문을 ‘취소를 보냈습니다’ 로 읽지 않는다
import { useHashTab } from '../../hooks/useHashTab.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import { shortTs } from './bareosViewText.js';
import BareosRunDetail from './BareosRunDetail.jsx';
import { JobCancelModal, GroupCancelModal } from './BareosCancelModals.jsx';
import { cancelChip, cancelButton, groupStopState, cancelAcceptedText, PHASE_TEXT, canceledText } from './bareosCancelText.js';
import { withRelayWait, outcomeUnknown, unknownOutcomeText } from './bareosText.js';
import {
  rateText, sizeText, elapsedText, progressBasis, liveCodeText, corpBadge, CORP_FILTERS, corpMatches, corpFilterCounts, sortCorps,
  sparkSegments, totalHist, slowRows, levelWord, triggerText, reasonText, REASON_HINT, STUCK_TEXT, sortWaiting,
} from './bareosLiveText.js';

const CORP_KEY = 'bareos-live-corp';
const load = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* 저장 못 해도 동작 */ } };
const ROW = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 };
const TONE = { ok: '#86efac', warn: '#fcd34d', bad: '#fca5a5', run: '#93c5fd', muted: 'var(--text-dim)', stop: '#fdba74' };
const TONE_BG = { ok: 'rgba(34,197,94,.14)', warn: 'rgba(245,158,11,.16)', bad: 'rgba(239,68,68,.14)', run: 'rgba(59,130,246,.16)', muted: 'rgba(148,163,184,.12)', stop: 'rgba(251,146,60,.18)' };
const CYAN = '#22d3ee';
const GRID1 = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 };
const VIEWS = [['all', '전체 법인'], ['corp', '단일 법인'], ['speed', '속도 상태']];

function Badge({ tone = 'muted', children }) {
  return <span style={{ display: 'inline-block', padding: '2px 9px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, whiteSpace: 'nowrap', color: TONE[tone], background: TONE_BG[tone] }}>{children}</span>;
}
function Kpi({ label, main, sub, color, children }) {
  return (
    <div className="card" style={{ padding: '12px 14px', minWidth: 0 }}>
      <div className="muted" style={{ fontSize: 12 }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 800, color, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>{main}</div>
      {children}
      {sub && <div className="muted" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{sub}</div>}
    </div>
  );
}
function Spark({ hist, w = 150, h = 40, label }) {
  const segs = sparkSegments(hist, w, h);
  if (!segs.length) return <span className="muted" style={{ fontSize: 11.5 }}>흐름 모으는 중</span>;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} style={{ maxWidth: '100%', flex: 'none' }}>
      {segs.map((p, i) => <polyline key={i} points={p} fill="none" stroke={CYAN} strokeWidth="2" strokeLinejoin="round" />)}
    </svg>
  );
}
function Bar({ pct, color = '#3b82f6', label }) {
  return (
    <div role="img" aria-label={label} style={{ height: 6, borderRadius: 3, background: 'var(--border)', overflow: 'hidden' }}>
      <div style={{ height: 6, width: `${pct ?? 0}%`, background: color }} />
    </div>
  );
}

/** 요소의 보이는 폭(px) — 가로 스크롤 표 안의 펼침 칸을 그 폭에 고정한다(sticky left — 표가 넓어도 상세는 화면 안에). */
function useWidth(ref) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => setW(el.clientWidth);
    read();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', read); return () => window.removeEventListener('resize', read); }
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

// v2.860: 운영 › 진행 · 이력 안에 접어 넣었다 — 보기 주소의 마지막 조각은 부르는 쪽이 준다(#/tools/bareos-backup/runs/<보기>).
//   옛 live 로 두면 보기를 바꿀 때마다 옛 주소로 갔다가 runs 로 되돌려져 보기가 주소에 남지 않고 뒤로가기가 헛돈다.
export default function BareosLiveTab({ hashSub = 'live' } = {}) {
  // v2.867 취소 · 회차 중단 뒤 바로 다시 읽는다(_r) — usePolling 이 새 열쇠에서 data 를 비우므로 직전 응답을 들고 있는다(BareosBackupTool 과 같은 방식)
  const [tick, setTick] = useState(0);
  const { data: polled, error } = usePolling('/tools/bareos-backup/live', { _r: tick }, 15_000);
  const lastRef = useRef(null);
  if (polled) lastRef.current = polled;
  const data = polled || lastRef.current;
  const reload = () => setTick((t) => t + 1);
  // 보기는 주소에(#/tools/bareos-backup/runs/<보기> — 새로고침·북마크·뒤로가기에서 유지 · CATALOG2613-06 스윕)
  const [view, setView] = useHashTab({ base: ['tools', 'bareos-backup', hashSub], valid: VIEWS.map(([k]) => k), fallback: 'all' });
  const [corpId, setCorpS] = useState(() => load(CORP_KEY, ''));
  const [filter, setFilter] = useState('active');
  const [q, setQ] = useState('');
  const setCorp = (v) => { setCorpS(v); save(CORP_KEY, v); };
  const corps = useMemo(() => sortCorps(data?.corps || []), [data]);
  const counts = useMemo(() => corpFilterCounts(corps), [corps]);
  const corp = corps.find((c) => c.vcenterId === corpId) || corps.find((c) => c.running > 0) || corps[0] || null;

  if (error && !data) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const open = (c) => { setCorp(c.vcenterId); setView('corp'); };

  return (
    <div style={GRID1}>
      <div style={ROW}>
        <div role="group" aria-label="보기" style={{ display: 'flex', gap: 4, padding: 3, border: '1px solid var(--border)', borderRadius: 10, background: 'var(--panel-deep)' }}>
          {VIEWS.map(([k, l]) => (
            <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}
              style={{ padding: '7px 14px', borderRadius: 8, border: 0, background: view === k ? CYAN : 'transparent', color: view === k ? '#07202a' : 'var(--text-dim)', font: 'inherit', fontWeight: 800, cursor: 'pointer' }}>{l}</button>
          ))}
        </div>
        <span className="muted" style={{ fontSize: 12, marginLeft: 'auto', minWidth: 0 }}>
          이 화면을 연 동안만 {Math.round((data.liveMs || 0) / 1000)}초마다 Director 에 상태를 묻습니다(닫으면 멈춤){data.demo ? ' · 데모 Director' : ''}
        </span>
      </div>
      {error && <div className="banner warn">새로 읽지 못했습니다({error?.body?.reason || error.message}) — 아래는 마지막으로 읽은 값입니다.</div>}
      {data.registryLoadError && <div className="banner bad">백업 대상 원장을 읽지 못했습니다({keptNote(null, data.registryReadError)}) — 진행 현황이 비어 보일 수 있습니다.</div>}
      {demoOmitNote(data, 'corps') && <div className="muted" data-demo-omit="" style={{ fontSize: 12 }}>{demoOmitNote(data, 'corps')}</div>}
      {!corps.length && !demoOmitNote(data, 'corps') && <div className="card" style={{ padding: 14, fontSize: 13 }}>볼 수 있는 법인이 없습니다 — 설정 › 백업 › Bareos 백업 서버에서 법인별 Director 를 묶으세요(범위 계정은 자기 법인만 보입니다).</div>}

      {corps.length > 0 && view === 'all' && <AllView data={data} corps={corps} counts={counts} filter={filter} setFilter={setFilter} q={q} setQ={setQ} onOpen={open} />}
      {corps.length > 0 && view === 'corp' && corp && <CorpView corps={corps} c={corp} onPick={setCorp} limits={data.relayLimits} waitMs={data.cancelWaitMs} onChanged={reload} />}
      {corps.length > 0 && view === 'speed' && <SpeedView corps={corps} onOpen={open} />}
    </div>
  );
}

/* ───────── ① 전체 법인 ───────── */
function AllView({ data, corps, counts, filter, setFilter, q, setQ, onOpen }) {
  const t = data.totals || {};
  const needle = q.trim().toLowerCase();
  const shown = corps.filter((c) => corpMatches(c, filter) && (!needle || `${c.vcName} ${c.director?.name || ''}`.toLowerCase().includes(needle)));
  return (
    <>
      <section aria-label="전체 합계" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12 }}>
        <Kpi label="실행 중" main={t.running ?? 0} color={TONE.run} sub={`법인 ${t.active ?? 0}곳`} />
        <Kpi label="대기" main={t.waiting ?? 0} sub="스토리지·차례 대기" />
        <Kpi label="지금 처리 속도(합계)" main={t.running ? rateText(t.rateNow) : '—'} color={CYAN} sub={t.rateUnknownCorps ? `모름 ${t.rateUnknownCorps}곳 제외` : '실행 중 잡의 최근 속도 합'} />
        <Kpi label="오늘 끝난 백업" main={<><span style={{ color: TONE.ok }}>{(t.today?.ok ?? 0) + (t.today?.warn ?? 0)}</span> <span className="muted" style={{ fontSize: 15 }}>/ 실패</span> <span style={{ color: t.today?.fail ? TONE.bad : undefined }}>{t.today?.fail ?? 0}</span></>} sub={`경고 ${t.today?.warn ?? 0} · 취소 ${t.today?.canceled ?? 0}${t.resultsUnknownCorps ? ` · 결과 모르는 법인 ${t.resultsUnknownCorps}곳 제외` : ''}`} />
        <Kpi label="오늘 저장한 양" main={sizeText(t.today?.bytes)} sub={`${t.today?.bytesUnknown ? `모름 ${t.today.bytesUnknown}건 제외 · ` : ''}VM 별 마지막 실행 기준${t.resultsUnknownCorps ? ` · 결과 모르는 법인 ${t.resultsUnknownCorps}곳 제외` : ''}`} />
      </section>
      <div style={ROW}>
        <b style={{ fontSize: 15 }}>법인 {corps.length}곳</b>
        <div role="group" aria-label="법인 거르기" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {CORP_FILTERS.map(([k, l]) => (
            <button key={k} type="button" className={`tab${filter === k ? ' active' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)} style={{ padding: '4px 12px', fontSize: 12 }}>{l} {counts[k]}</button>
          ))}
        </div>
        <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="법인 · Director 검색" aria-label="법인 검색" style={{ marginLeft: 'auto', flex: '1 1 160px', minWidth: 0, maxWidth: 260 }} />
      </div>
      {shown.length === 0
        ? <div className="muted" style={{ fontSize: 13 }}>{filter === 'active' ? '지금 백업이 도는 법인이 없습니다 — 전체를 눌러 모든 법인을 보세요.' : '조건에 맞는 법인이 없습니다.'}</div>
        : (
          <section aria-label="법인별 진행" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))', gap: 12 }}>
            {shown.map((c) => <CorpCard key={c.vcenterId} c={c} onOpen={() => onOpen(c)} />)}
          </section>
        )}
      <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.6 }}>
        지금 속도 = 실행 중 잡의 최근 처리 속도 합(FD 상태 · Director 가 대신 묻는다) · 조회 실패 법인은 합계에서 빼고 ‘모름’ 으로 둡니다(0 아님) · 엣지 대행 법인은 엣지가 대신 물어 몇 분 늦을 수 있습니다.
      </p>
    </>
  );
}

function CorpCard({ c, onOpen }) {
  const b = corpBadge(c);
  const border = b.tone === 'warn' ? 'rgba(245,158,11,.45)' : b.tone === 'bad' ? 'rgba(239,68,68,.45)' : undefined;
  return (
    <button type="button" onClick={onOpen} className="card"
      style={{ textAlign: 'left', padding: 14, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10, cursor: 'pointer', color: 'var(--text)', font: 'inherit', minWidth: 0, ...(border ? { borderColor: border } : {}) }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 15, fontWeight: 800, overflowWrap: 'anywhere' }}>{c.vcName}</div>
          <div className="muted" style={{ fontSize: 11.5, overflowWrap: 'anywhere' }}>Director {c.director?.name || '—'}{c.director?.via === 'edge' ? ' · 엣지 대행' : ''}</div>
        </div>
        <Badge tone={b.tone}>{b.text}</Badge>
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, minWidth: 0 }}>
        <div style={{ minWidth: 0 }}>
          <div className="muted" style={{ fontSize: 11.5 }}>지금 속도</div>
          <div style={{ fontSize: 21, fontWeight: 800, color: CYAN, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{c.running ? rateText(c.rateNow) : '—'}</div>
        </div>
        <div style={{ marginLeft: 'auto', minWidth: 0 }}><Spark hist={c.hist} label={`${c.vcName} 최근 처리 속도 흐름`} /></div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, fontSize: 12 }}>
        <div><div className="muted">실행</div><b style={{ fontSize: 15, color: TONE.run }}>{c.running}</b></div>
        <div><div className="muted">대기</div><b style={{ fontSize: 15 }}>{c.waiting}</b></div>
        <div><div className="muted">오늘 성공/실패</div>{c.resultsKnown === false ? <b style={{ fontSize: 15 }} title="Director 조회 실패 — 결과 모름">—</b> : <><b style={{ fontSize: 15 }}>{c.today.ok + c.today.warn}</b> <span style={{ color: TONE.bad, fontWeight: 700 }}>{c.today.fail || ''}</span></>}</div>
      </div>
      {c.live && !c.live.ok && <div style={{ fontSize: 11.5, color: TONE.bad }}>{liveCodeText(c.live.code)} · {shortTs(c.live.at)}</div>}
      {c.live?.ok && <div className="muted" style={{ fontSize: 11.5 }}>상태 조회 {shortTs(c.live.at)}{c.rateUnknown ? ` · 속도 모름 ${c.rateUnknown}건` : ''}</div>}
    </button>
  );
}

/* ───────── ② 단일 법인 ───────── */
function CorpView({ corps, c, onPick, limits = null, waitMs = null, onChanged = () => {} }) {
  const [diagOpen, setDiagOpen] = useState(false);
  // v2.867 취소(행) · 회차 중단(그룹 띠) — 확인 창 · 처리 중 · 결과 한 줄
  const [cancelRow, setCancelRow] = useState(null);
  const [stopGroup, setStopGroup] = useState(null);
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState('');
  const [note, setNote] = useState(null);
  // v2.858 행 펼침 — 한 번에 하나(로그는 펼친 행만 읽는다). 고르지 않았으면 실행 중이 1건일 때 그 행을 펼친다(승인 시안).
  const [picked, setPicked] = useState(undefined);
  const actRef = useRef(null);
  const actW = useWidth(actRef);
  const b = corpBadge(c);
  const act = c.rows.filter((r) => r.state === 'running');
  const wait = sortWaiting(c.rows.filter((r) => r.state !== 'running'));
  const stuck = act.filter((r) => r.stuck);
  const groups = c.waitGroups || [];
  const top = groups[0] || null;
  const oldestWait = wait.find((r) => Number.isFinite(r.since)) || null;
  const fdSaysNothing = act.length > 0 && c.live?.ok && act.every((r) => r.rateNow === null);
  const openId = picked !== undefined ? picked : (act.length === 1 ? act[0].jobid : null);
  const openDiag = () => { setDiagOpen(true); requestAnimationFrame(() => document.getElementById('bareos-live-diag')?.scrollIntoView({ block: 'start', behavior: 'smooth' })); };
  const relayDir = c.director?.via === 'edge' ? { relay: true } : null;
  const ro = c.writable === false ? '조회 전용 범위 — 이 법인은 수정 권한이 없습니다.' : '';
  const openCancel = (r) => { setSendErr(''); setCancelRow(r); };
  const sendCancel = async () => {
    const r = cancelRow; setSending(true); setSendErr('');
    try {
      const out = requireChanged(await postJson(`/tools/bareos-backup/jobs/${encodeURIComponent(r.id)}/cancel`, { jobid: r.jobid }, withRelayWait({}, relayDir, limits, 'cancel')));
      setCancelRow(null);
      setNote({ ok: true, text: out?.note || `‘${r.vmName}’ 실행(jobid ${r.jobid})에 취소를 보냈습니다 — Director 가 멈추면 결과가 ‘취소’ 로 남습니다(수 초~수 분).` });
      onChanged();
    } catch (e) {
      if (outcomeUnknown(e)) { setCancelRow(null); setNote({ ok: false, text: `결과 모름: ${unknownOutcomeText('취소', e)}` }); onChanged(); }
      else setSendErr(e?.body?.reason || e.message);
    } finally { setSending(false); }
  };
  const sendStop = async (body) => {
    const g = stopGroup; setSending(true); setSendErr('');
    try {
      const out = requireChanged(await postJson(`/tools/bareos-backup/groups/${encodeURIComponent(g.id)}/cancel`, body));
      setStopGroup(null); setNote({ ok: true, text: cancelAcceptedText(out, g.name) }); onChanged();
    } catch (e) { setSendErr(e?.body?.reason || e.message); } finally { setSending(false); }
  };
  return (
    <>
      <div style={ROW}>
        <label htmlFor="bareos-live-corp" className="muted" style={{ fontSize: 12 }}>법인</label>
        <Select id="bareos-live-corp" className="input" value={c.vcenterId} onChange={(e) => onPick(e.target.value)} style={{ minWidth: 0, flex: '1 1 240px', maxWidth: 440 }} aria-label="법인">
          {corps.map((x) => <option key={x.vcenterId} value={x.vcenterId}>{x.vcName} — Director {x.director?.name || '—'}{x.running ? ` · 실행 ${x.running}` : ''}{x.waiting ? ` · 대기 ${x.waiting}` : ''}</option>)}
        </Select>
        <Badge tone={b.tone}>{b.text}</Badge>
        <span className="muted" style={{ fontSize: 12 }}>
          {c.live ? `상태 조회 ${shortTs(c.live.at)} · Director 상태 ${c.live.dirOk ? '읽음' : liveCodeText(c.live.dirCode)} · FD 상태 ${c.live.ok ? '읽음' : liveCodeText(c.live.code)}` : (c.running || c.waiting ? '상태 조회 전(곧 묻습니다)' : '실행 중인 잡이 없어 묻지 않습니다')}
        </span>
      </div>
      <section aria-label="법인 요약" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12 }}>
        <Kpi label="실행 중" main={c.running} color={TONE.run} sub={<>{stuck.length ? <span style={{ color: TONE.warn }}>멈춤 의심 {stuck.length}</span> : c.slow ? `느림 ${c.slow}` : '—'}{c.stopping ? <span style={{ color: TONE.stop }}> · 멈추는 중 {c.stopping}</span> : null}</>} />
        <Kpi label="지금 속도" main={c.running ? rateText(c.rateNow) : '—'} color={c.rateNow === null ? 'var(--text-dim)' : CYAN}
          sub={fdSaysNothing ? 'FD 가 진행을 보고하지 않음 — 아래 진단' : c.rateUnknown ? `모름 ${c.rateUnknown}건 제외` : undefined}>
          <Spark hist={c.hist} w={200} h={34} label={`${c.vcName} 최근 처리 속도 흐름`} />
        </Kpi>
        <Kpi label="대기" main={c.waiting} sub={c.waiting ? `가장 오래 ${oldestWait ? elapsedText(oldestWait.elapsed) : '—'} · 사유 ${groups.length}가지` : '대기 없음'} />
        <Kpi label="오늘 성공 / 실패" main={c.resultsKnown === false ? '—' : <><span style={{ color: TONE.ok }}>{c.today.ok + c.today.warn}</span> <span className="muted" style={{ fontSize: 15 }}>/</span> <span style={{ color: c.today.fail ? TONE.bad : undefined }}>{c.today.fail}</span></>} sub={`경고 ${c.today.warn}${c.today.canceled ? ` · 취소 ${c.today.canceled}` : ''} · 저장 ${sizeText(c.today.bytes)}`} />
        <Kpi label="최근 24시간 평균 속도" main={c.rateSamples ? rateText(c.rateMedian) : '—'} sub={c.rateSamples ? `끝난 성공 ${c.rateSamples}건 · VM 별 마지막 끝난 실행의 중앙값` : '최근 24시간 끝난 성공 기록 없음'} />
      </section>

      {stuck.length > 0 && (
        <section aria-label="멈춤 의심" className="banner warn" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 13, lineHeight: 1.6 }}>
          <b>멈춤 의심 {stuck.length}</b>
          <span style={{ flex: '1 1 320px', minWidth: 0 }}>
            <b>{stuck[0].vmName}</b> 백업이 {elapsedText(stuck[0].elapsed)}째 실행 중인데 {stuck[0].stuck === 'no-report' ? 'FD 가 진행을 보고하지 않습니다' : 'FD 가 보고한 속도가 0 입니다'}
            {stuck[0].dirStatus ? <> · Director 상태: <b>{reasonText(stuck[0].dirStatus.reason)}</b></> : null}
            {stuck.length > 1 ? ` 외 ${stuck.length - 1}건` : ''}
            {top && top.n > 0 ? <> · 대기 {c.waiting}건 중 {top.n}건이 <b>{reasonText(top.reason)}</b> 사유입니다.</> : '.'}
          </span>
          {c.diag && <button type="button" className="logout-btn" style={{ padding: '6px 12px' }} onClick={openDiag}>진단 원문</button>}
        </section>
      )}

      {note && <div className={`banner ${note.ok ? 'ok' : 'warn'}`} style={{ ...ROW, fontSize: 12.5 }}><span style={{ flex: '1 1 260px', minWidth: 0 }}>{note.text}</span><button type="button" className="logout-btn" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setNote(null)}>닫기</button></div>}
      {(c.groupRuns || []).map((g) => <GroupRunBand key={g.id} g={g} lock={ro} onStop={() => { setSendErr(''); setStopGroup(g); }} />)}

      <section ref={actRef} className="card" aria-label="실행 중" style={{ padding: 0, overflow: 'hidden', minWidth: 0 }}>
        <div style={{ ...ROW, padding: '10px 14px', borderBottom: '1px solid var(--border-soft)' }}>
          <b>실행 중 {act.length}</b>
          <span className="muted" style={{ fontSize: 12 }}>Director 상태 = Director 가 그 잡을 어떻게 보는지 · 진행량·속도 = FD 가 보고한 값 · 진척은 추정(지난 같은 레벨 실행 기준 — 없으면 Full 만 VM 용량) · <b style={{ color: CYAN }}>행을 누르면 상세</b></span>
        </div>
        {act.length === 0 ? <div className="muted" style={{ padding: 14, fontSize: 13 }}>지금 이 법인에서 도는 백업이 없습니다.</div> : (
          <STable minWidth={1100} limit={300}>
            <thead><tr><th>VM</th><th>그룹 · 실행</th><th>레벨</th><th>시작 · 경과</th><th>Director 상태</th><th data-nosort style={{ minWidth: 200 }}>진행량 / 기준</th><th className="right">지금 속도</th><th className="right">지난 평균</th><th>판정 · 동작</th></tr></thead>
            <tbody>
              {act.map((r) => {
                const pb = progressBasis(r);
                const pct = pb.pct;
                const dirWarn = r.dirStatus && r.dirStatus.reason !== 'running';
                const open = openId === r.jobid;
                const toggle = () => setPicked(open ? null : r.jobid);
                return (
                  <React.Fragment key={r.jobid}>
                  <tr onClick={toggle} style={{ cursor: 'pointer', ...(open ? { background: 'rgba(59,130,246,.10)', boxShadow: `inset 3px 0 0 ${CYAN}` } : {}) }}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" aria-expanded={open} aria-label={`${r.vmName} 상세 ${open ? '닫기' : '열기'}`} onClick={(e) => { e.stopPropagation(); toggle(); }}
                        style={{ display: 'inline-grid', placeItems: 'center', width: 22, height: 22, marginRight: 8, verticalAlign: 'middle', borderRadius: 5, border: '1px solid var(--border)', background: 'var(--panel-deep)', color: 'var(--text)', cursor: 'pointer', padding: 0 }}>
                        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ transform: `rotate(${open ? 90 : 0}deg)` }}><path d="M3 1.5 L7 5 L3 8.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                      </button>
                      <b>{r.vmName}</b><div className="muted" style={{ fontSize: 11.5, fontFamily: 'var(--mono)', marginLeft: 30 }}>jobid {r.jobid}</div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 12.5 }}>{r.group || '—'}<div className="muted" style={{ fontSize: 11.5 }}>{triggerText(r)}{r.by ? ` · ${r.by}` : ''}</div></td>
                    <td>{levelWord(r.level)}</td>
                    <td data-sort={r.since ?? ''} style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>{r.since ? shortTs(r.since) : '—'}<div style={{ color: r.stuck ? TONE.warn : 'var(--text-dim)' }}>{elapsedText(r.elapsed)}</div></td>
                    <td data-sort={r.dirStatus?.reason || ''} style={{ whiteSpace: 'nowrap', fontSize: 12.5 }}>
                      {r.dirStatus ? <><span style={{ color: dirWarn ? TONE.warn : TONE.ok, fontWeight: 700 }}>{reasonText(r.dirStatus.reason)}</span><div className="muted" style={{ fontSize: 11, fontFamily: 'var(--mono)', whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: 150 }}>{r.dirStatus.text}</div></>
                        : <span className="muted">{c.live?.dirOk ? 'Director 표에 없음' : '모름'}</span>}
                    </td>
                    <td>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}><span className={r.bytes === null ? 'muted' : undefined}>{r.bytes === null ? (c.live?.ok ? 'FD 보고 없음' : '모름') : sizeText(r.bytes)}</span><span className="muted" title={pb.label}>{pct !== null ? `${pct}% · ` : ''}{pb.short}</span></div>
                      {pct !== null && <div style={{ marginTop: 4 }}><Bar pct={pct} color={r.slow || r.stuck ? '#f59e0b' : '#3b82f6'} label={`추정 진척 ${pct}% — ${pb.label}`} /></div>}
                    </td>
                    <td className="right" data-sort={r.rateNow ?? ''} style={{ fontWeight: 800, color: r.rateNow === null ? 'var(--text-dim)' : r.slow ? TONE.warn : CYAN, fontVariantNumeric: 'tabular-nums' }}>{rateText(r.rateNow)}</td>
                    <td className="right" data-sort={r.baseline ?? ''} style={{ fontVariantNumeric: 'tabular-nums' }}>{r.baseline ? rateText(r.baseline) : '—'}</td>
                    <td>
                      {/* v2.867: 판정 칸 하나에 상태 + 취소 단추(따로 열을 두면 1440 에서 표가 칸을 넘어 단추가 가로 스크롤 뒤로 숨었다 — Chromium 확인) */}
                      {(() => { const ch = cancelChip(r.cancel, { waitMs }); return ch ? <><span title={ch.title}><Badge tone={ch.tone === 'stop' ? 'stop' : 'warn'}>{ch.short}</Badge></span><div className="muted" style={{ fontSize: 11, marginTop: 2, whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: 100 }}>{ch.sub}</div></> : null; })()}
                      {!r.cancel && (r.stuck ? <><Badge tone="warn">멈춤 의심</Badge><div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{STUCK_TEXT[r.stuck]}</div></>
                        : r.slow ? <Badge tone="warn">느림</Badge> : r.rateNow === null ? <Badge tone="muted">속도 모름</Badge> : <Badge tone="ok">정상</Badge>)}
                      <div style={{ marginTop: 4 }} onClick={(e) => e.stopPropagation()}>
                        {(() => { const cb = cancelButton({ running: true, cancel: r.cancel, lockReason: ro }); return <button type="button" className="logout-btn" style={{ padding: '2px 9px', fontSize: 11.5, color: cb.disabled ? undefined : 'var(--red)' }} disabled={cb.disabled} title={cb.title} onClick={() => openCancel(r)}>{cb.label}</button>; })()}
                      </div>
                    </td>
                  </tr>
                  {open && (
                    <tr data-detail="">
                      <td colSpan={9} style={{ padding: 0, whiteSpace: 'normal', background: 'var(--bg-soft)' }}>
                        {/* 표가 가로로 넓어도 상세는 보이는 폭에 고정(sticky left · 폭은 실제 측정값) */}
                        <div style={{ position: 'sticky', left: 0, boxSizing: 'border-box', width: actW ? actW - 2 : '100%', padding: '12px 14px 14px' }}>
                          <BareosRunDetail row={r} live={c.live} dir={relayDir} limits={limits} diagAvailable={!!c.diag} onDiag={openDiag} />
                        </div>
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </STable>
        )}
      </section>

      <section className="card" aria-label="대기 중" style={{ padding: 0, overflow: 'hidden', minWidth: 0 }}>
        <div style={{ ...ROW, padding: '10px 14px', borderBottom: '1px solid var(--border-soft)' }}><b>대기 {wait.length}</b><span className="muted" style={{ fontSize: 12 }}>사유별로 묶음 · 오래 기다린 순 · 사유 = Director 상태</span></div>
        {wait.length === 0 ? <div className="muted" style={{ padding: 14, fontSize: 13 }}>대기 중인 실행이 없습니다.</div> : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 260px), 1fr))', gap: 10, padding: '12px 14px' }}>
              {groups.map((g) => (
                <div key={g.reason} style={{ border: `1px ${g.reason === 'unknown' ? 'dashed' : 'solid'} ${g.reason === 'maxjobs' || g.reason === 'mount' || g.reason === 'volume' ? 'rgba(245,158,11,.45)' : 'var(--border)'}`, borderRadius: 10, padding: '10px 12px', background: 'var(--panel-deep)', minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{reasonText(g.reason)}</b><b style={{ fontSize: 18 }}>{g.n}</b></div>
                  <div className="muted" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{g.text ? `${g.text} · ` : ''}가장 오래 {Number.isFinite(g.oldest) ? elapsedText(Date.now() - g.oldest) : '—'}</div>
                  {REASON_HINT[g.reason] && <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>{REASON_HINT[g.reason]}</div>}
                </div>
              ))}
            </div>
            <STable minWidth={760} limit={300}>
              <thead><tr><th>VM</th><th>그룹 · 실행</th><th>레벨</th><th>보낸 시각 · 대기</th><th>대기 사유</th><th data-nosort className="right">동작</th></tr></thead>
              <tbody>
                {wait.map((r) => (
                  <tr key={r.jobid}>
                    <td style={{ whiteSpace: 'nowrap' }}><b>{r.vmName}</b><div className="muted" style={{ fontSize: 11.5, fontFamily: 'var(--mono)' }}>jobid {r.jobid}</div></td>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 12.5 }}>{r.group || '—'}<div className="muted" style={{ fontSize: 11.5 }}>{triggerText(r)}</div></td>
                    <td>{levelWord(r.level)}</td>
                    <td data-sort={r.since ?? ''} style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>{r.since ? shortTs(r.since) : '—'}<div className="muted">{elapsedText(r.elapsed)}</div></td>
                    <td data-sort={r.dirStatus?.reason || 'unknown'} style={{ whiteSpace: 'nowrap', fontSize: 12.5 }}>{r.dirStatus ? reasonText(r.dirStatus.reason) : <span className="muted">{reasonText('unknown')}</span>}
                      {(() => { const ch = cancelChip(r.cancel, { waitMs }); return ch ? <div title={ch.title}><Badge tone={ch.tone === 'stop' ? 'stop' : 'warn'}>{ch.short}</Badge><div className="muted" style={{ fontSize: 11, whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: 160 }}>{ch.sub}</div></div> : null; })()}</td>
                    <td className="right">
                      {(() => { const cb = cancelButton({ running: true, cancel: r.cancel, lockReason: ro }); return <button type="button" className="logout-btn" style={{ padding: '4px 10px', fontSize: 12, color: cb.disabled ? undefined : 'var(--red)' }} disabled={cb.disabled} title={cb.title} onClick={() => openCancel(r)}>{cb.label}</button>; })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </STable>
          </>
        )}
      </section>

      {c.diag && (
        <section id="bareos-live-diag" className="card" aria-label="진단 원문" style={{ padding: 0, overflow: 'hidden', minWidth: 0 }}>
          <div style={{ ...ROW, padding: '10px 14px', borderBottom: diagOpen ? '1px solid var(--border-soft)' : 0 }}>
            <b>진단 원문</b>
            <span className="muted" style={{ fontSize: 12, flex: '1 1 260px', minWidth: 0 }}>전체 범위 관리자만 · 마지막 조회({shortTs(c.diag.at)})의 앞 4KB · 주소·비밀번호는 없지만 VM 이름·파일 경로가 보일 수 있습니다</span>
            <button type="button" className="logout-btn" style={{ padding: '6px 12px' }} aria-expanded={diagOpen} onClick={() => setDiagOpen((v) => !v)}>{diagOpen ? '접기' : '펼치기'}</button>
          </div>
          {diagOpen && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: 12, padding: '12px 14px' }}>
              {(c.diag.fd || []).map((f) => (
                <DiagBox key={f.client} title={`FD 상태 — ${f.client}`} note={f.ok ? `읽은 실행 ${f.n ?? 0}건` : liveCodeText(f.code)} raw={f.raw} />
              ))}
              {(c.diag.fd || []).length === 0 && <DiagBox title="FD 상태" note="법인 FD 미설정" raw="" />}
              <DiagBox title="Director 상태" note={c.diag.dir.ok ? `읽은 잡 ${c.diag.dir.n ?? 0}건` : liveCodeText(c.diag.dir.code)} raw={c.diag.dir.raw} />
              <div className="muted" style={{ fontSize: 12, lineHeight: 1.6, gridColumn: '1 / -1' }}>
                FD 가 실행을 보고하지 않는데 Director 는 실행 중이라고 하면 — FD 이름(설정 › 법인 매핑)·FD 접속·마운트·스토리지를 먼저 확인하세요. 원문 모양이 포탈이 기대한 것과 다르면 이 원문을 보내 주시면 파서를 맞춥니다.
              </div>
            </div>
          )}
        </section>
      )}
      {cancelRow && (
        <JobCancelModal vmName={cancelRow.vmName} jobid={cancelRow.jobid} level={levelWord(cancelRow.level)} since={cancelRow.since} bytesText={cancelRow.bytes !== null && cancelRow.bytes !== undefined ? sizeText(cancelRow.bytes) : ''}
          group={cancelRow.group || ''} triggerText={triggerText(cancelRow)} stuck={!!cancelRow.cancel?.stuck} waitMs={waitMs} busy={sending} error={sendErr} onConfirm={sendCancel} onClose={() => setCancelRow(null)} />
      )}
      {stopGroup && <GroupCancelModal g={{ ...stopGroup, vmIds: { length: stopGroup.total }, stop: stopGroup.plan }} waitMs={waitMs} busy={sending} error={sendErr} onConfirm={sendStop} onClose={() => setStopGroup(null)} />}
    </>
  );
}

/** v2.867 그룹 회차 띠(시안 ①) — 줄 대기 · 보내는 중 · 이번 회차 실행 중 · 멈추는 중. 서버 corpView.groupRuns 한 줄. */
function GroupRunBand({ g, lock = '', onStop }) {
  const st = groupStopState({ canceling: g.canceling, stop: g.plan, lastFire: g.lastFire });
  const p = g.plan?.progress;
  const stopping = st.kind === 'stopping';
  const c = g.lastFire?.canceled;
  return (
    <section aria-label={`그룹 회차 — ${g.name}`} style={{ ...ROW, padding: '10px 14px', borderRadius: 10, border: `1px solid ${stopping ? 'rgba(251,146,60,.45)' : 'rgba(96,165,250,.35)'}`, background: stopping ? 'rgba(251,146,60,.08)' : 'rgba(59,130,246,.08)', gap: '6px 14px' }}>
      <Badge tone={stopping ? 'stop' : st.kind === 'stopfail' ? 'warn' : 'run'}>{stopping || st.kind === 'stopfail' ? st.text : '그룹 회차'}</Badge>
      <b style={{ overflowWrap: 'anywhere' }}>{g.name}</b>
      <span className="muted" style={{ fontSize: 12, minWidth: 0 }}>
        {g.plan?.phase ? `단계 ${PHASE_TEXT[g.plan.phase]}` : stopping ? '취소를 보낸 실행이 아직 돕니다' : ''}
        {p && !p.queued ? ` · 보냄 ${p.sent ?? 0} / ${p.toSend ?? 0} · 시작 ${p.started ?? 0}${p.inflight ? ` · 회신 기다림 ${p.inflight}` : ''}` : p?.queued ? ` · ${shortTs(p.since)} 부터 차례 대기` : ''}
        {g.plan?.fire ? ` · 이번 회차 실행 중 ${g.plan.fire}` : ''}{g.plan?.sent ? ` · 멈추는 중 ${g.plan.sent}` : ''}{g.plan?.stuck ? ` · 멈추지 않음 ${g.plan.stuck}` : ''} · VM {g.total}대
      </span>
      {c && <span className="muted" style={{ fontSize: 12, minWidth: 0, overflowWrap: 'anywhere' }}>{canceledText(c, shortTs)}</span>}
      <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {st.canStop && <button type="button" className="logout-btn" style={{ padding: '5px 12px', fontSize: 12, color: lock ? undefined : 'var(--red)' }} disabled={!!lock} title={lock || '이 그룹의 회차를 멈춥니다(확인 창).'} onClick={onStop}>회차 중단…</button>}
        {!st.canStop && stopping && <button type="button" className="logout-btn" style={{ padding: '5px 12px', fontSize: 12 }} disabled title="중단을 이미 보냈습니다 — Director 가 멈추기를 기다리는 중입니다.">중단 보냄</button>}
      </div>
    </section>
  );
}

function DiagBox({ title, note, raw }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, marginBottom: 6 }}><b>{title}</b><span className="muted">{note}</span></div>
      <pre style={{ margin: 0, background: 'var(--panel-deep)', border: '1px solid var(--border-soft)', borderRadius: 8, padding: '10px 12px', fontFamily: 'var(--mono)', fontSize: 11.5, lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 320, overflowY: 'auto' }}>{raw || '(원문 없음)'}</pre>
    </div>
  );
}

/* ───────── ③ 속도 상태 ───────── */
function SpeedView({ corps, onOpen }) {
  const act = corps.filter((c) => c.running > 0);
  const max = Math.max(1, ...act.map((c) => (typeof c.rateNow === 'number' ? c.rateNow : 0)));
  const total = totalHist(corps);
  const last = total.length ? total[total.length - 1] : null;
  const slow = slowRows(corps);
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'stretch' }}>
        <section className="card" aria-label="법인별 지금 처리량" style={{ flex: '7 1 520px', minWidth: 0, padding: 14, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10, alignContent: 'start' }}>
          <div style={ROW}><b>법인별 지금 처리량</b><span className="muted" style={{ fontSize: 12 }}>실행 중 잡의 속도 합 · 오른쪽 = 최근 24시간 평균(중앙값)</span></div>
          {act.length === 0 && <div className="muted" style={{ fontSize: 13 }}>지금 백업이 도는 법인이 없습니다.</div>}
          {act.map((c) => {
            const known = typeof c.rateNow === 'number';
            const w = known ? Math.max(2, Math.round((c.rateNow / max) * 100)) : 0;
            const color = !known ? 'var(--text-dim)' : c.slow ? '#f59e0b' : CYAN;
            return (
              <button key={c.vcenterId} type="button" onClick={() => onOpen(c)} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 150px) minmax(0, 1fr) minmax(0, 230px)', alignItems: 'center', gap: 10, background: 'none', border: 0, padding: 0, color: 'var(--text)', font: 'inherit', cursor: 'pointer', textAlign: 'left' }}>
                <span style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.vcName}</span>
                <span role="img" aria-label={`${c.vcName} 지금 ${rateText(c.rateNow)}`} style={{ height: 14, borderRadius: 4, background: 'var(--border)', overflow: 'hidden' }}><span style={{ display: 'block', height: 14, width: `${w}%`, background: color }} /></span>
                <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}><b style={{ color }}>{rateText(c.rateNow)}</b> <span className="muted" style={{ fontSize: 12 }}>· 평균 {c.rateSamples ? rateText(c.rateMedian) : '—'}</span></span>
              </button>
            );
          })}
        </section>
        <section className="card" aria-label="최근 전체 처리 속도" style={{ flex: '5 1 360px', minWidth: 0, padding: 14, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8, alignContent: 'start' }}>
          <div style={ROW}><b>최근 전체 처리 속도</b><span className="muted" style={{ fontSize: 12 }}>이 화면을 연 동안 모은 점(서버 메모리 · 재시작하면 비어 있음)</span></div>
          <Spark hist={total.map((p) => [p.at, p.rate])} w={460} h={180} label="최근 전체 처리 속도 흐름" />
          <div className="muted" style={{ fontSize: 12 }}>지금 {last ? (last.rate === null ? (last.partial ? '부분 합(모르는 법인 있음)' : '모름') : rateText(last.rate)) : '—'} · 모르는 법인이 낀 칸은 선을 끊습니다(부분 합을 전체처럼 그리지 않음)</div>
        </section>
      </div>

      <section className="card" aria-label="느린 잡" style={{ padding: 0, overflow: 'hidden', minWidth: 0, ...(slow.length ? { borderColor: 'rgba(245,158,11,.45)' } : {}) }}>
        <div style={{ ...ROW, padding: '10px 14px', borderBottom: '1px solid var(--border-soft)' }}>
          <b style={{ color: slow.length ? TONE.warn : undefined }}>느린 잡 {slow.length}</b>
          <span className="muted" style={{ fontSize: 12 }}>같은 VM 의 지난 성공 평균보다 지금 속도가 절반 이하 · 시작하고 5분이 지난 잡만(지난 기록이 없으면 판정하지 않음)</span>
        </div>
        {slow.length === 0 ? <div className="muted" style={{ padding: 14, fontSize: 13 }}>느린 잡이 없습니다.</div> : (
          <STable minWidth={820} limit={200}>
            <thead><tr><th>법인</th><th>VM</th><th>레벨</th><th>경과</th><th className="right">지금 속도</th><th className="right">지난 평균</th><th className="right">비율</th></tr></thead>
            <tbody>
              {slow.map((r) => (
                <tr key={`${r.corp}-${r.jobid}`}>
                  <td>{r.corp}</td><td><b>{r.vmName}</b></td><td>{levelWord(r.level)}</td>
                  <td data-sort={r.elapsed ?? ''}>{elapsedText(r.elapsed)}</td>
                  <td className="right" data-sort={r.rateNow ?? ''} style={{ color: TONE.warn, fontWeight: 800 }}>{rateText(r.rateNow)}</td>
                  <td className="right" data-sort={r.baseline ?? ''}>{rateText(r.baseline)}</td>
                  <td className="right" data-sort={r.ratio ?? ''}>{r.ratio === null ? '—' : `${Math.round(r.ratio * 100)}%`}</td>
                </tr>
              ))}
            </tbody>
          </STable>
        )}
      </section>

      <section className="card" aria-label="법인별 오늘" style={{ padding: 0, overflow: 'hidden', minWidth: 0 }}>
        <div style={{ ...ROW, padding: '10px 14px', borderBottom: '1px solid var(--border-soft)' }}><b>법인별 오늘 · 평균 속도</b><span className="muted" style={{ fontSize: 12 }}>평균 = 최근 24시간 끝난 성공의 VM 별 평균(바이트 ÷ 소요) 중앙값 · 열 제목으로 정렬</span></div>
        <STable minWidth={760} limit={300}>
          <thead><tr><th>법인</th><th className="right">실행 · 대기</th><th className="right">오늘 성공</th><th className="right">오늘 실패</th><th className="right">평균 속도</th><th className="right">오늘 저장</th><th>상태 조회</th></tr></thead>
          <tbody>
            {corps.map((c) => (
              <tr key={c.vcenterId}>
                <td><b>{c.vcName}</b></td>
                <td className="right" data-sort={c.running + c.waiting}>{c.running} · {c.waiting}</td>
                <td className="right" data-sort={c.resultsKnown === false ? '—' : c.today.ok + c.today.warn}>{c.resultsKnown === false ? '—' : c.today.ok + c.today.warn}</td>
                <td className="right" data-sort={c.resultsKnown === false ? '—' : c.today.fail} style={{ color: c.resultsKnown !== false && c.today.fail ? TONE.bad : undefined }}>{c.resultsKnown === false ? '—' : c.today.fail}</td>
                <td className="right" data-sort={c.rateMedian ?? ''}>{c.rateSamples ? rateText(c.rateMedian) : '—'}</td>
                <td className="right" data-sort={c.today.bytes}>{sizeText(c.today.bytes)}</td>
                <td style={{ fontSize: 12.5, color: c.live && !c.live.ok ? TONE.bad : 'var(--text-dim)' }}>{c.live ? (c.live.ok ? shortTs(c.live.at) : liveCodeText(c.live.code)) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </STable>
      </section>
    </>
  );
}

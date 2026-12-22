/**
 * FocusMonBenchInstall.jsx — ‘디스크 점검’ 탭의 자동 설치 카드에서 ‘디스크 속도 측정’ 을 골랐을 때의 표 · 확인 창(2026-12-22 사용자 결정 — 설치 단추는 이 카드 하나).
 *  설치 계정 해석 · 결과 글은 디스크 점검 설치와 같은 것을 쓴다. 설치 위치는 정해져 있다(설치 디렉터리 설정과 무관).
 */
import React, { useEffect, useRef, useState } from 'react';
import { postJson } from '../../api.js';
import { ErrorBox, Loading } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import { usePoll } from './focusMonPoll.js';
import { credText, installResultText } from './focusMonAuditInstallText.js';
import { DASH, atText, nodeShort, rowStatus, jobsStale } from './focusMonBenchText.js';

const errText = (e) => e?.body?.reason || e?.body?.detail || e?.message || '요청 실패';
export function BenchInstall({ setMsg }) {
  const q = usePoll('/tools/focus-mon/bench', null, 0); const cq = usePoll('/tools/focus-mon/bench/install-accounts', null, 0);
  const jq = usePoll('/tools/focus-mon/bench/jobs', null, 5000, !!q.data?.rows.some((r) => r.job));
  const [picked, setPicked] = useState([]); const [picks, setPicks] = useState({}); const [ask, setAsk] = useState(false); const [otp, setOtp] = useState(''); const [busy, setBusy] = useState(false);
  const seen = useRef(null);
  useEffect(() => { if (!jq.data?.jobs) return; if (jobsStale(q.data, jq.data, seen.current)) q.reload(); seen.current = jq.data.jobs.map((j) => j.id); }, [jq.data]); // eslint-disable-line react-hooks/exhaustive-deps
  if ((q.error && !q.data) || (cq.error && !cq.data)) return <ErrorBox error={q.error || cq.error} />;
  if (!q.data || !cq.data) return <Loading />;
  const d = q.data; const credOf = (r) => cq.data.cred?.[r.id] || { state: 'error' };
  const can = (r) => !r.job && (credOf(r).state === 'ok' || (credOf(r).state === 'ambig' && !!picks[r.id]));
  const chosen = d.rows.filter((r) => picked.includes(r.id)); const todo = chosen.filter(can);
  const start = async () => {
    setBusy(true);
    try {
      const r = await postJson('/tools/focus-mon/bench/install', { ids: todo.map((x) => x.id), accounts: Object.fromEntries(todo.filter((x) => picks[x.id]).map((x) => [x.id, picks[x.id]])), otp }); const bad = (r?.results || []).filter((x) => !x.ok);
      setMsg?.({ tone: bad.length && !r.started ? 'bad' : 'ok', text: `자동 설치(디스크 속도 측정): 시작 ${r?.started ?? 0}대${bad.length ? ` · 시작하지 않음 ${bad.length}대(${[...new Set(bad.map((x) => x.reason))].slice(0, 2).join(' / ')})` : ''}` });
      setOtp(''); setAsk(false); setPicked([]); q.reload();
    } catch (e) { setMsg?.({ tone: 'bad', text: errText(e) }); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="fm-row fm-between fm-pad-x"><span className="fm-dim">놓이는 곳은 정해져 있습니다 — <span className="fm-mono fm-brk">{d.paths.wrapper}</span> · 노드마다 한 번에 {d.limits.installConcurrency}대 · 서버당 {d.limits.installTimeoutSec}초</span>
        <div className="fm-row"><span className="fm-lbl">고른 서버 {picked.length}대</span><button type="button" className="fm-btn pri" disabled={!picked.length || busy} onClick={() => setAsk(true)}>고른 서버에 설치</button></div></div>
      <STable className="fm-table" minWidth={980}>
        <thead><tr><th data-nosort /><th>서버</th><th>법인 · 담당 노드</th><th>지금 상태</th><th>설치에 쓸 계정</th><th>자동 설치</th><th>마지막 설치</th></tr></thead>
        <tbody>{d.rows.map((r) => { const c = credOf(r); const ct = credText(c); const s = r.job ? rowStatus(r, d.limits) : r.ready ? (r.ready.state === 'ready' ? { tone: 'ok', label: '준비됨' } : rowStatus({ ready: r.ready }, d.limits)) : { tone: 'off', label: '아직 확인하지 않음' }; const li = r.lastInstall ? installResultText(r.lastInstall) : null; return (
          <tr key={r.id} className={picked.includes(r.id) ? 'fm-sel' : ''}>
            <td><input type="checkbox" checked={picked.includes(r.id)} aria-label={`${r.name} 고르기`} onChange={() => setPicked(picked.includes(r.id) ? picked.filter((x) => x !== r.id) : [...picked, r.id])} /></td>
            <td data-sort={r.name}><span className="fm-st"><b className="fm-mono">{r.name}</b><small className="fm-mono">{r.host}</small></span></td>
            <td data-sort={r.corp?.name || ''}><span className="fm-st"><span>{r.corp?.name || '법인 미지정'}</span><small>{nodeShort(r.agent)}</small></span></td>
            <td data-sort={s.label} title={s.title || s.sub || ''}><span className={`fm-badge ${s.tone === 'bad' ? 'crit' : s.tone}`}>{s.label}</span></td>
            <td data-sort={c.acct || ''}>{c.state === 'ambig' ? <Select sort={false} className="fm-input fm-sel-sm" aria-label={`${r.name} 설치 계정 고르기`} value={picks[r.id] || ''} onChange={(e) => setPicks({ ...picks, [r.id]: e.target.value })}><option value="">계정 고르기</option>{(c.choices || []).map((x) => <option key={x.id} value={x.id}>{x.name} — {x.acct} · 키 {x.key}</option>)}</Select> : <span className="fm-st"><span>{c.acct || DASH}</span><small>{c.key ? `키 ${c.key}` : r.agent && !c.acct ? '엣지가 고름' : ''}</small></span>}</td>
            <td data-sort={ct.label} title={ct.hint || ''}><span className={`fm-badge ${ct.tone}`}>{ct.label}</span></td>
            <td data-sort={r.lastInstall?.at || ''} title={li?.sub || ''}>{li ? <span className="fm-st"><span className={`fm-badge ${li.tone}`}>{li.label}</span><small>{atText(r.lastInstall.at)}{r.lastInstall.acct ? ` · ${r.lastInstall.acct}` : ''}</small></span> : <span className="fm-dim">{DASH}</span>}</td>
          </tr>
        ); })}</tbody>
      </STable>
      {ask ? (
        <div className="fm-pad fm-col fm-confirm">
          <div className="fm-row"><h3 className="fm-h3">설치 확인 — 디스크 속도 측정</h3><span className="fm-badge live">설치 {todo.length}대</span>{chosen.length > todo.length ? <span className="fm-badge warn">건너뜀 {chosen.length - todo.length}대</span> : null}</div>
          <dl className="fm-kv"><dt>설치할 서버</dt><dd>{todo.map((r) => r.name).join(' · ') || DASH}</dd>
            {chosen.length > todo.length ? <><dt>건너뛰는 서버</dt><dd>{chosen.filter((r) => !can(r)).map((r) => `${r.name}(${r.job ? '작업 중' : credText(credOf(r)).label})`).join(' · ')}</dd></> : null}
            <dt>서버에 생기는 것</dt><dd>파일 둘(자체 프로그램 0644 · 실행 파일 0755) · 서버 설정(없을 때만 새로 — 쓰기 자리는 비어 있음) · sudoers 세 줄(0440). 패키지 · 서비스 · cron 은 건드리지 않습니다.</dd>
            <dt>수집 계정에 주는 것</dt><dd className="fm-mono fm-brk">{(d.paths.sudoersLines || []).map((x) => <div key={x}>{x}</div>)}</dd></dl>
          <div className="fm-row"><label className="fm-row"><span className="fm-lbl">본인 OTP</span><input className="fm-input fm-mono" style={{ width: 110 }} inputMode="numeric" maxLength={8} autoComplete="one-time-code" value={otp} onChange={(e) => setOtp(e.target.value)} /></label>
            <button type="button" className="fm-btn pri" disabled={!todo.length || busy} onClick={start}>설치 시작</button><button type="button" className="fm-btn" onClick={() => { setAsk(false); setOtp(''); }}>취소</button>
            <span className="fm-dim">감사 기록에 남습니다. 실패한 서버는 자동으로 다시 시도하지 않습니다.</span></div>
        </div>
      ) : null}
    </>
  );
}

/**
 * FocusMonBench.jsx — 서버 집중 모니터링 ‘디스크 속도 측정’ 탭(시안 docs/design/focus-mon/disk-bench — 컨펌한 그대로).
 *  · 값 · 판정은 응답 `/tools/focus-mon/bench` 그대로 · 한도 숫자도 응답에서.
 *  · 작업이 있는 동안만 가벼운 `bench/jobs` 를 3초마다 · 끝나면 전체를 다시 읽는다. 측정은 사람이 누를 때만.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { postJson, downloadFile, canCsv, CSV_DENIED_NOTE } from '../../api.js';
import { ErrorBox, Loading } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import { Seg } from './FocusMonBulk.jsx';
import { usePoll } from './focusMonPoll.js';
import {
  DASH, PROFILES, STEP_STATE, OUTCOME_TEXT, PROFILE_RUN_TEXT, CONF_SAMPLE, mbps, iops, latText, sizeText, atText, dayText, spanText, toolText, nodeShort, rowStatus, stepRows, kpis, needsCheck, runChecks, estText,
  profileNote, jobsStale, canPick, peerText, confText, modelText, resultNotes, runMeta, caseRows, filesText,
} from './focusMonBenchText.js';

const errText = (e) => e?.body?.reason || e?.body?.detail || e?.message || '요청 실패';
const Bdg = ({ tone, children }) => <span className={`fm-badge ${tone === 'bad' ? 'crit' : tone}`}>{children}</span>;
const TAB_MAX = 6;   // 결과 머리의 서버 단추 수 — 나머지는 표의 서버 이름을 눌러 연다

function RunCard({ rows, d, now, busy, checking, onClose, onStart }) {
  const L = d.limits; const [mode, setMode] = useState('read'); const [word, setWord] = useState('');
  const c = runChecks(rows, mode, L, now); const w = mode === 'write';
  return (
    <div className="fm-card fm-pad fm-col fm-runcard" role="region" aria-label="실행 확인">
      <div className="fm-row fm-between"><div className="fm-row"><h3 className="fm-h3">실행 확인 — {rows.map((r) => r.name).join(' · ')}{rows.length > 1 ? ` (${rows.length}대)` : ''}{w ? ' (쓰기 포함)' : ''}</h3><Bdg tone="warn">운영 디스크에 부하를 겁니다</Bdg></div><button type="button" className="fm-btn sm" onClick={onClose}>닫기</button></div>
      <div className="fm-row"><span className="fm-dim">무엇을 잴까요</span><Seg label="측정 종류" value={mode} onChange={setMode} options={PROFILES.map((p) => [p.key, p.label])} /><span className="fm-dim">{profileNote(mode, L)}</span></div>
      <div className="fm-grid2">
        <div className="fm-col fm-gap8"><b>시작 전에 서버에서 확인한 것</b>
          {checking ? <div className="fm-dim" role="status">서버에서 다시 확인하는 중입니다…</div> : <div className="fm-chks">{c.items.map((x) => <React.Fragment key={x.text}><span><Bdg tone={x.tone}>{x.label}</Bdg></span><span>{x.text}</span></React.Fragment>)}</div>}
        </div>
        <div className="fm-col fm-gap8"><b>측정하는 동안</b>
          <ul className="fm-list">
            <li>예상 시간 <b className="fm-num">{checking ? DASH : estText(c.est)}</b>{c.todo.length > 1 ? ` — ${c.nodes > 1 ? '노드마다 ' : ''}한 대씩 차례로 잽니다.` : ''}</li>
            <li>그 디스크를 쓰는 서비스의 응답이 느려질 수 있습니다. 낮은 I/O 우선순위로 돌리지만 영향이 없다고 보장하지 못합니다.</li>
            <li>읽기 측정은 디스크를 읽기 전용으로 엽니다. 데이터를 바꾸지 않습니다.</li>
            {w ? <li>쓰기 측정은 허용 자리 안의 전용 폴더에 임시 파일만 씁니다. 디스크 장치에는 직접 쓰지 않습니다. SSD 는 쓴 만큼 수명을 씁니다.</li> : null}
            <li>‘중단’ 을 누르거나 시한이 지나면 프로그램을 끝내고 임시 파일을 지웁니다.</li>
          </ul>
        </div>
      </div>
      <div className="fm-row fm-end">
        {w ? <label className="fm-row"><span className="fm-dim">확인을 위해 ‘{L.writeWord}’ 을 입력하세요</span><input className="fm-input" style={{ width: 140 }} type="text" placeholder={L.writeWord} value={word} onChange={(e) => setWord(e.target.value)} /></label> : null}
        <button type="button" className="fm-btn" onClick={onClose}>취소</button>
        <button type="button" className="fm-btn pri" disabled={busy || checking || !c.todo.length || (w && word.trim() !== L.writeWord)} onClick={() => onStart(c.todo, mode, word.trim())}>측정 시작</button>
      </div>
    </div>
  );
}

function ProgressCard({ r, d, now, onStop, busy }) {
  const s = stepRows(r.job.prog);
  return (
    <div className="fm-card fm-pad fm-col">
      <div className="fm-row fm-between"><div className="fm-row"><h3 className="fm-h3">측정 중 — {r.name}</h3><Bdg tone="live">{r.job.stopping ? '중단하는 중' : s.total ? `${s.now}/${s.total} 단계${s.curText ? ` · ${s.curText}` : ''}` : r.job.phase || '시작하는 중'}</Bdg>
        <span className="fm-dim">{r.job.node ? `엣지 ${r.job.node} 가` : '중앙이'} 실행{r.job.runAt ? ` · ${spanText(now - r.job.runAt)} 지남` : ''} · 시한 {d.limits.deadlineMin}분</span></div>
        <button type="button" className="fm-btn" disabled={busy || r.job.stopping} onClick={() => onStop(r)}>중단</button></div>
      <span className="fm-bbar big" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={s.pct} aria-label={`${r.name} 측정 진행`}><u style={{ width: `${s.pct}%` }} /></span>
      {s.rows.length ? (
        <STable className="fm-table" minWidth={760}>
          <thead><tr><th>단계</th><th>디스크</th><th>항목</th><th>상태</th><th className="fm-r">지금까지 값</th></tr></thead>
          <tbody>{s.rows.map((x, i) => <tr key={`${x.dev}${x.state}`}><td className="fm-num">{i + 1}</td><td className="fm-mono">{x.dev}</td><td>{x.items}</td><td data-sort={STEP_STATE[x.state].label}><Bdg tone={STEP_STATE[x.state].tone}>{STEP_STATE[x.state].label}</Bdg></td><td className={`fm-r fm-num ${x.value === DASH ? 'fm-dim' : ''}`}>{x.value}</td></tr>)}</tbody>
        </STable>
      ) : null}
      <span className="fm-dim">끝난 단계의 값은 참고입니다. 전부 끝나야 결과로 저장하고, 중간에 끊기면 ‘일부만’ 으로 남기되 서버 요약 · 같은 모델 대비에는 넣지 않습니다. 이 서버를 집중 모니터링으로 보고 있으면 차트에 ‘측정 구간’ 띠가 표시됩니다.</span>
    </div>
  );
}

function ResultCard({ rows, sel, setSel, d, setMsg }) {
  const r = rows.find((x) => x.id === sel) || null;
  const q = usePoll(sel ? `/tools/focus-mon/bench/${sel}/runs` : null, null, 0, !!sel);
  const [past, setPast] = useState(false); const [runId, setRunId] = useState('');
  const finId = `${r?.final?.id || ''}${r?.last?.id || ''}`; const prevFin = useRef(finId);
  useEffect(() => { if (prevFin.current !== finId) { prevFin.current = finId; q.reload(); } }, [finId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setRunId(''); setPast(false); }, [sel]);
  if (!r) return <div className="fm-card fm-pad fm-empty">아직 측정한 서버가 없습니다 — 위 표에서 서버를 골라 ‘고른 서버 측정’ 을 누르면 여기에 디스크별 결과가 나옵니다.</div>;
  const runs = q.fresh && q.data?.id === sel ? q.data.runs : null;
  const at = runs ? Math.max(0, runs.findIndex((x) => (runId ? x.id === runId : x.id === r.final?.id))) : -1;
  const run = runs?.[at] || null; const prev = run ? runs.slice(at + 1).find((x) => x.final && x.sameHost && run.sameHost) || null : null;
  const tabs = rows.filter((x) => x.final || x.last).sort((a, b) => (b.final || b.last).at - (a.final || a.last).at).slice(0, TAB_MAX); const show = tabs.some((x) => x.id === sel) ? tabs : [r, ...tabs.slice(0, TAB_MAX - 1)];
  const csv = () => downloadFile(`/tools/focus-mon/bench/${sel}/export.csv`, {}, `disk-speed-${r.name}.csv`).catch((e) => setMsg?.({ tone: 'bad', text: `CSV 를 받지 못했습니다: ${errText(e)}` }));
  const N = ({ v, t, warn }) => <td className={`fm-r fm-num ${v === DASH ? 'fm-dim' : ''} ${warn ? 'fm-slow' : ''}`} data-sort={Number.isFinite(t) ? t : ''}>{v}</td>;
  const notes = resultNotes(run, prev, d.limits);
  const qd = run?.tool === 'fio' ? ' · QD8' : '';
  return (
    <div className="fm-card fm-col">
      <div className="fm-row fm-between fm-pad-x fm-pad-t">
        <div className="fm-row"><h3 className="fm-h3">결과 — {r.name}</h3>{run ? <Bdg tone={run.tool === 'fio' ? 'ok' : 'off'}>{toolText(run.tool, run.toolVer)}</Bdg> : null}{run && !run.final ? <Bdg tone="warn">일부만 · {OUTCOME_TEXT[run.outcome] || run.outcome}</Bdg> : null}<span className="fm-dim">{run ? runMeta(run) : ''}</span></div>
        <div className="fm-row"><Seg label="결과를 볼 서버" value={sel} onChange={setSel} options={show.map((x) => [x.id, x.name])} />
          <button type="button" className={`fm-btn sm ${past ? 'on' : ''}`} aria-pressed={past} onClick={() => setPast(!past)}>지난 회차</button>
          <button type="button" className="fm-btn sm" disabled={!canCsv() || !runs?.length} title={canCsv() ? '' : CSV_DENIED_NOTE} onClick={csv}>CSV</button></div>
      </div>
      {q.error ? <ErrorBox error={q.error} /> : null}
      {!runs && !q.error ? <Loading /> : null}
      {past && runs ? (
        <STable className="fm-table" minWidth={900}>
          <thead><tr><th>측정 시각</th><th>걸린 시간</th><th>종류</th><th>측정 도구</th><th>끝 상태</th><th className="fm-r">순차 읽기 최고</th><th className="fm-r">랜덤 읽기 최고</th><th className="fm-r">순차 쓰기 최고</th><th>실행한 사람</th><th data-nosort /></tr></thead>
          <tbody>{runs.map((x) => <tr key={x.id} className={x.id === run?.id ? 'fm-sel' : ''}><td data-sort={x.at} className="fm-num">{atText(x.at)}{x.sameHost ? '' : ' · 예전 주소'}</td><td data-sort={x.ended - x.at} className="fm-num">{spanText(x.ended - x.at)}</td><td>{PROFILE_RUN_TEXT[x.profile] || x.profile}</td><td>{toolText(x.tool, x.toolVer)}</td><td>{OUTCOME_TEXT[x.outcome] || x.outcome}</td>
            <N v={mbps(x.best?.seq)} t={x.best?.seq} /><N v={iops(x.best?.rnd)} t={x.best?.rnd} /><N v={mbps(x.best?.wseq)} t={x.best?.wseq} /><td>{x.by || DASH}</td><td className="fm-r"><button type="button" className="fm-btn sm" onClick={() => setRunId(x.id)}>보기</button></td></tr>)}</tbody>
        </STable>
      ) : null}
      {run ? (
        <STable className="fm-table" minWidth={1080}>
          <thead><tr><th>디스크</th><th>구성</th><th className="fm-r">순차 읽기<small>1 MiB{qd}</small></th><th className="fm-r">랜덤 읽기 QD1<small>4 KiB · IOPS</small></th><th className="fm-r">응답 시간<small>평균 · 99%</small></th><th className="fm-r">랜덤 읽기 QD32<small>4 KiB · IOPS</small></th><th className="fm-r">순차 쓰기<small>파일 · 1 MiB{qd}</small></th><th className="fm-r">랜덤 쓰기 QD1<small>파일 · 4 KiB</small></th><th>같은 모델 대비<small>순차 읽기 중앙값</small></th></tr></thead>
          <tbody>{run.disks.map((x) => { const p = peerText(x.peer, d.limits); return (
            <tr key={x.dev}><td data-sort={x.dev}><span className="fm-st"><b className="fm-mono">{x.dev}</b><small>{modelText(x)}</small></span></td><td data-sort={confText(x)}><span className="fm-st"><span>{confText(x)}</span><small>{sizeText(x.size)}{x.os ? ' · OS' : ''}</small></span></td>
              <N v={mbps(x.seq)} t={x.seq} warn={p.low} /><N v={iops(x.q1, false)} t={x.q1} /><N v={latText(x.lat, x.p99)} t={x.lat} /><N v={iops(x.q32, false)} t={x.q32} /><N v={mbps(x.wseq)} t={x.wseq} /><N v={iops(x.wr1)} t={x.wr1} />
              <td data-sort={p.pct ?? ''} title={p.title || ''}><span className="fm-peer"><span className="fm-bbar"><u className={p.low ? 'low' : ''} style={{ width: `${Math.min(100, p.pct || 0)}%` }} /></span><span className="fm-num">{p.text}</span></span></td></tr>
          ); })}</tbody>
        </STable>
      ) : null}
      {notes.length ? <div className="fm-dim fm-pad-x fm-pad-b">{notes.join(' ')}</div> : null}
    </div>
  );
}

export function BenchTab({ setMsg }) {
  const q = usePoll('/tools/focus-mon/bench', null, 0); const d = q.data;
  const hasJobs = !!d && d.rows.some((r) => r.job);
  const jq = usePoll('/tools/focus-mon/bench/jobs', null, 3000, hasJobs);
  const [picked, setPicked] = useState([]); const [selRaw, setSel] = useState(''); const [ask, setAsk] = useState(null); const [busy, setBusy] = useState('');
  const checkFor = useRef(null);
  const seen = useRef(null);
  useEffect(() => { if (!jq.data?.jobs) return; if (jobsStale(q.data, jq.data, seen.current)) q.reload(); seen.current = jq.data.jobs.map((j) => j.id); }, [jq.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = useMemo(() => (jq.data?.jobs && d && jq.data.now >= d.now ? new Map(jq.data.jobs.map((j) => [j.id, j])) : null), [jq.data, d]);
  const rows = useMemo(() => (d ? d.rows.map((r) => (live?.has(r.id) ? { ...r, job: live.get(r.id) } : r)) : []), [d, live]);
  const askKey = ask ? ask.join(' ') : '';
  // 확인 창을 열면 오래된 준비 확인만 다시 — 부하 없이 읽기만 한다
  useEffect(() => {
    if (!askKey || !d || checkFor.current === askKey) return; checkFor.current = askKey;
    const old = d.rows.filter((r) => ask.includes(r.id) && needsCheck(r, d.limits)).map((r) => r.id);
    if (old.length) postJson('/tools/focus-mon/bench/run', { ids: old, mode: 'check' }).then((r) => { const no = (r?.results || []).filter((x) => !x.ok && x.code !== 'too-soon'); if (no.length) setMsg?.({ tone: 'bad', text: `준비 상태를 다시 확인하지 못했습니다: ${no.slice(0, 3).map((x) => `${x.name || x.id}: ${x.reason}`).join(' / ')}` }); q.reload(); }).catch((e) => setMsg?.({ tone: 'bad', text: errText(e) }));
  }, [askKey, d]); // eslint-disable-line react-hooks/exhaustive-deps
  if (q.error && !d) return <ErrorBox error={q.error} />;
  if (!d) return <Loading />;
  const now = Date.now(); const L = d.limits; const k = kpis(rows);
  const sel = selRaw && rows.some((r) => r.id === selRaw) ? selRaw : rows.filter((r) => r.final || r.last).sort((a, b) => (b.final || b.last).at - (a.final || a.last).at)[0]?.id || '';
  const post = async (ids, mode, what, extra = {}) => {
    setBusy(mode);
    try {
      const r = await postJson('/tools/focus-mon/bench/run', { ids, mode, ...extra }); const bad = (r?.results || []).filter((x) => !x.ok);
      setMsg?.({ tone: bad.length && !r.started ? 'bad' : 'ok', text: `${what}: 시작 ${r?.started ?? 0}대${bad.length ? ` · 시작하지 않음 ${bad.length}대(${[...new Set(bad.map((x) => `${x.name || x.id}: ${x.reason}`))].slice(0, 3).join(' / ')})` : ''}` });
      q.reload(); return true;
    } catch (e) { setMsg?.({ tone: 'bad', text: errText(e) }); return false; } finally { setBusy(''); }
  };
  const stop = async (r) => {
    setBusy('stop');
    try { const x = await postJson('/tools/focus-mon/bench/stop', { id: r.id }); setMsg?.({ tone: 'ok', text: x?.how === 'dropped' ? `${r.name}: 시작하기 전에 줄에서 뺐습니다.` : `${r.name}: 중단을 요청했습니다 — 프로그램을 끝내고 임시 파일을 지웠는지 확인합니다.` }); q.reload(); }
    catch (e) { setMsg?.({ tone: 'bad', text: errText(e) }); } finally { setBusy(''); }
  };
  const openAsk = (ids) => { checkFor.current = null; setAsk(ids); };
  const start = async (ids, mode, confirm) => { if (await post(ids, mode, '디스크 속도 측정', mode === 'write' ? { confirm } : {})) { setAsk(null); setPicked([]); } };
  const toggle = (id) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const askRows = ask ? rows.filter((r) => ask.includes(r.id)) : []; const measuring = rows.filter((r) => r.job?.state === 'running' && PROFILES.some((p) => p.key === r.job.mode));
  const slow0 = k.slow[0]; const recheck = picked.length ? picked : rows.filter((r) => !r.job && (!r.ready || r.ready.state !== 'ready' || r.lastError)).slice(0, L.checkMax).map((r) => r.id);
  return (
    <div className="fm-col fm-audit fm-bench">
      <div className="fm-dim">디스크 속도 측정 — 등록한 서버의 디스크에 잠깐 부하를 걸어 최대 읽기 · 쓰기 속도를 잽니다</div>
      <div className="fm-kpis">
        <div className="fm-card fm-kpi"><span className="l">측정한 서버</span><span className="v fm-num">{k.done}<small>/ {k.total}대</small></span><span className="s">디스크 {k.disks}개 · 가장 오래된 측정 {k.oldest ? dayText(k.oldest) : DASH}</span></div>
        <div className="fm-card fm-kpi"><span className="l">같은 모델보다 느린 디스크</span><span className={`v fm-num ${k.slow.length ? 'fm-warn' : ''}`}>{k.slow.length}</span><span className="s">{slow0 ? `${slow0.name} ${slow0.dev} · 같은 모델 중앙값의 ${slow0.pct}%${k.slow.length > 1 ? ` 외 ${k.slow.length - 1}` : ''}` : `같은 모델 중앙값의 ${L.peerLowPct}% 미만`}</span></div>
        <div className="fm-card fm-kpi"><span className="l">준비 안 된 서버</span><span className="v fm-num">{k.bad}</span><span className="s">{[k.badText, k.unknown ? `아직 확인하지 않음 ${k.unknown}` : ''].filter(Boolean).join(' · ') || '모두 준비됨'}</span></div>
        <div className="fm-card fm-kpi"><span className="l">지금 측정 중</span><span className={`v fm-num ${k.running ? 'fm-live' : ''}`}>{k.running}</span><span className="s">{[k.runNames.slice(0, 2).join(' · '), k.wait ? `차례를 기다림 ${k.wait}` : '', `노드마다 한 번에 ${L.nodeConcurrency}대`].filter(Boolean).join(' · ')}</span></div>
      </div>
      {d.mock ? <div className="fm-ban">데모 모드 — 데모 서버의 측정 값은 가상 값입니다(서버에 접속하지 않습니다).</div> : null}
      {!d.dbAvailable ? <div className="fm-ban w">기록 DB 를 열지 못해 측정 결과를 남길 수 없습니다.</div> : null}
      {d.stateError ? <div className="fm-ban w">측정 상태 파일을 읽지 못했습니다({d.stateError}) — 준비 상태 · 마지막 시도가 빠졌을 수 있습니다.</div> : null}
      {askRows.length ? <RunCard key={askKey} rows={askRows} d={d} now={now} busy={!!busy} checking={checkFor.current !== askKey || askRows.some((r) => r.job?.mode === 'check')} onClose={() => setAsk(null)} onStart={start} /> : null}
      {measuring.map((r) => <ProgressCard key={r.id} r={r} d={d} now={now} busy={!!busy} onStop={stop} />)}
      <div className="fm-card fm-col">
        <div className="fm-row fm-between fm-pad-x fm-pad-t"><h3 className="fm-h3">서버별 측정</h3>
          <div className="fm-row"><b>고른 서버 {picked.length}대</b><button type="button" className="fm-btn" disabled={!recheck.length || !!busy} title={picked.length ? '' : '고른 서버가 없으면 준비 안 된 서버 · 아직 확인하지 않은 서버를 다시 확인합니다'} onClick={() => post(recheck, 'check', '준비 상태 확인')}>준비 상태 다시 확인</button><button type="button" className="fm-btn pri" disabled={!picked.length || !!busy || picked.length > L.batchMax} title={picked.length > L.batchMax ? `한 번에 ${L.batchMax}대까지 고를 수 있습니다` : ''} onClick={() => openAsk(picked)}>고른 서버 측정</button></div></div>
        <STable className="fm-table" minWidth={1080}>
          <thead><tr><th data-nosort /><th>서버</th><th>법인 · 담당 노드</th><th>준비 · 상태</th><th>측정 도구</th><th>마지막 측정</th><th className="fm-r">순차 읽기 최고</th><th className="fm-r">랜덤 읽기 최고</th><th className="fm-r">순차 쓰기 최고</th><th data-nosort /></tr></thead>
          <tbody>{rows.map((r) => { const s = rowStatus(r, L, now); const f = r.final; const b = s.measuring ? null : f?.best; const nd = f?.best?.disks ?? r.ready?.info?.measurable; const has = !!(f || r.last);
            const tool = r.ready?.state === 'ready' ? toolText(r.ready.info?.tool, r.ready.info?.toolVer) : DASH; const V = (v, t, low) => <td className={`fm-r fm-num ${v === DASH ? 'fm-dim' : ''} ${low ? 'fm-slow' : ''}`} data-sort={Number.isFinite(t) ? t : ''}>{v}</td>;
            return (
              <tr key={r.id} className={picked.includes(r.id) ? 'fm-sel' : ''}>
                <td><input type="checkbox" checked={picked.includes(r.id)} disabled={!canPick(r, s) && !picked.includes(r.id)} aria-label={`${r.name} 고르기`} onChange={() => toggle(r.id)} /></td>
                <td data-sort={r.name}><span className="fm-st">{has ? <button type="button" className="fm-linkbtn fm-mono" title="아래 결과에서 보기" onClick={() => setSel(r.id)}><b>{r.name}</b></button> : <b className="fm-mono">{r.name}</b>}<small>{r.host}{nd != null ? ` · 디스크 ${nd}` : ''}</small></span></td>
                <td data-sort={r.corp?.name || ''}><span className="fm-st"><span>{r.corp?.name || '법인 미지정'}</span><small>{nodeShort(r.agent)}</small></span></td>
                <td data-sort={s.label} className="fm-bench-st"><span className="fm-st" title={s.title || ''}><Bdg tone={s.tone}>{s.label}</Bdg>{s.sub ? <small>{s.sub}</small> : null}</span></td>
                <td>{tool}</td>
                <td data-sort={f?.at ?? ''} className="fm-num">{f ? <span className="fm-st"><span>{atText(f.at)}</span><small>{spanText(f.ended - f.at)}</small></span> : <span className="fm-dim">{DASH}</span>}</td>
                {V(mbps(b?.seq), b?.seq, b?.seq != null && r.slow?.some((x) => x.seq === b.seq))}{V(iops(b?.rnd), b?.rnd)}{V(mbps(b?.wseq), b?.wseq)}
                <td className="fm-r"><span className="fm-row fm-end fm-nowrap">{s.left ? <button type="button" className="fm-btn sm" disabled={!!busy} onClick={() => post([r.id], 'clean', '임시 파일 지우기')}>지우기</button> : null}
                  {s.job && r.job.mode !== 'install' ? <button type="button" className="fm-btn sm" disabled={!!busy || r.job.stopping} onClick={() => stop(r)}>중단</button> : <button type="button" className="fm-btn sm" disabled={!s.can || !!busy || s.job} onClick={() => openAsk([r.id])}>측정</button>}</span></td>
              </tr>
            ); })}</tbody>
        </STable>
        {rows.length ? null : <div className="fm-dim fm-pad-x">등록한 서버가 없습니다 — ‘대상 · 키’ 탭에서 먼저 등록하세요.</div>}
        <div className="fm-dim fm-pad-x fm-pad-b">‘최고’ 는 그 서버의 디스크 중 가장 빠른 값입니다. 랜덤 읽기는 fio 가 있으면 동시 요청 32개(QD32), 자체 프로그램이면 동시 요청 1개(QD1) 값이라 <b>도구가 다른 서버끼리는 견줄 수 없습니다</b> — ‘측정 도구’ 열을 함께 보세요. 못 잰 값은 ‘—’ 입니다(0 이 아닙니다).</div>
      </div>
      <ResultCard rows={rows} sel={sel} setSel={setSel} d={d} setMsg={setMsg} />
      <div className="fm-grid2">
        <div className="fm-card fm-pad fm-col"><h3 className="fm-h3">재는 방법</h3>
          <ul className="fm-list">
            <li><b>읽기</b> — 디스크 장치를 읽기 전용으로 열고 운영체제 캐시를 거치지 않고(O_DIRECT) 읽습니다. 순차 1 MiB(fio 는 동시 요청 8개) · 랜덤 4 KiB.</li>
            <li><b>쓰기</b> — 서버 설정 파일에 적힌 허용 자리의 전용 폴더에 임시 파일을 쓰고(순차 쓰기는 끝에 디스크 반영 fsync 까지) 잽니다. 장치에는 직접 쓰지 않습니다.</li>
            <li><b>값을 읽을 때</b> — 한 번도 쓰지 않은 자리가 많은 SSD · 씬 디스크는 읽기가 실제보다 빠르게 나올 수 있고, 쓰기는 컨트롤러 · SSD 캐시가 받은 만큼 높게 나올 수 있습니다.</li>
            <li><b>도구</b> — fio 가 있으면 fio, 없으면 포탈이 싣는 자체 프로그램(Python 3 표준 라이브러리). 자체 프로그램은 동시 요청 1개만 잽니다.</li>
            <li><b>잴 디스크</b> — 운영체제가 보는 통짜 로컬 디스크. RAID 컨트롤러 뒤의 물리 디스크 하나하나는 재지 못하고 가상 디스크로 잽니다. SAN LUN 은 뺍니다(어레이를 함께 쓰는 다른 서버에 영향).</li>
            <li><b>같은 모델 대비</b> — 디스크 모델 · 구성 · 측정 도구가 같은 디스크가 {L.peerMin}개 이상일 때만 중앙값과 견줍니다. {L.peerLowPct}% 미만이면 ‘느림’ 으로 표시합니다.</li>
          </ul></div>
        <div className="fm-card fm-pad fm-col"><h3 className="fm-h3">실행 규칙</h3>
          <ul className="fm-list">
            <li>노드마다 한 번에 {L.nodeConcurrency}대 · 서버당 시한 {L.deadlineMin}분 · 같은 서버는 {L.runGapMin}분에 한 번 · 한 번에 고를 수 있는 서버 {L.batchMax}대.</li>
            <li>자동(주기) 실행은 없습니다. 사람이 누를 때만 잽니다.</li>
            <li>시작 전에 디스크가 바쁘면(바쁨 {L.busyPct}% 이상) 시작하지 않습니다. 측정 중에는 그 서버의 디스크 지속 알림을 보류합니다.</li>
            <li>쓰기 측정은 여유 공간이 쓰고 난 뒤에도 {L.keepFreePct}% · {L.keepFreeGb} GB 넘게 남을 때만 합니다.</li>
            <li>실행은 관리자 · 전체 쓰기 범위 계정만. 누가 · 언제 · 어느 서버 · 무엇을 쟀는지 감사 로그에 남습니다.</li>
            <li>서버마다 최근 {L.keepRuns}회 · {L.keepDays >= 365 ? `${Math.round(L.keepDays / 365)}년` : `${L.keepDays}일`} 보관.</li>
          </ul></div>
      </div>
      <div className="fm-card fm-col">
        <div className="fm-row fm-pad-x fm-pad-t"><h3 className="fm-h3">시작하지 않거나 끝까지 못 잰 경우</h3><span className="fm-dim">까닭을 그대로 보여 주고, 못 잰 값은 ‘—’ 로 둡니다</span></div>
        <STable className="fm-table" minWidth={980}><thead><tr><th>표시</th><th>언제</th><th>어떻게 하나</th></tr></thead>
          <tbody>{caseRows(L).map(([tone, label, when, how]) => <tr key={label}><td data-sort={label}><Bdg tone={tone}>{label}</Bdg></td><td>{when}</td><td>{how}</td></tr>)}</tbody></STable>
      </div>
      <div className="fm-card fm-pad fm-col">
        <div className="fm-row"><h3 className="fm-h3">대상 서버 준비</h3><span className="fm-dim">관리자가 root 로 한 번 설치합니다. ‘디스크 점검’ 과 같은 방식이고, 그 자동 설치 기능으로도 넣을 수 있습니다.</span>
          <button type="button" className="fm-btn sm" onClick={() => downloadFile('/tools/focus-mon/bench/install.sh', {}, 'dvc-disk-bench-install.sh').catch((e) => setMsg?.({ tone: 'bad', text: `설치 묶음을 받지 못했습니다: ${errText(e)}` }))}>설치 묶음 내려받기</button></div>
        <div className="fm-grid2">
          <div className="fm-col"><span className="fm-dim">서버에 놓이는 것</span><pre className="fm-code">{filesText(d.paths)}</pre></div>
          <div className="fm-col"><span className="fm-dim">서버 설정 — 쓰기 자리는 이 파일에만 있습니다(포탈이 보내지 않습니다)</span><pre className="fm-code">{CONF_SAMPLE}</pre>
            <span className="fm-dim">포탈이 부르는 명령은 위 세 가지뿐이고 값이 들어갈 자리가 없습니다. 포탈 계정이 뚫려도 정해진 자리 밖에는 쓰지 못하게 하려는 구조입니다.</span></div>
        </div>
      </div>
    </div>
  );
}

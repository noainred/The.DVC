import React, { useEffect, useState } from 'react';
import { fetchJson } from '../api.js';
import { ErrorBox, SearchBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import { edgeOptionText, pickEdgeMonth, edgeTimeNote, edgeFullText } from './edgeAuditText.js';
import { edgeAuditWarnings, edgeSeenText } from './auditEntryText.js';
import AuditEntryExtra from './AuditEntryExtra.jsx';

const RESULT_TEXT = { denied: '거부', fail: '실패', error: '오류' };
const RESULT_ORDER = { denied: 3, error: 2, fail: 1 };

/**
 * v3.106.0(결정 D11 · D12): 엣지(법인 포탈)가 중앙으로 보낸 작업 기록. 엣지 · 받은 달을 골라 본다(열 때 목록 한 번 · 조건이 바뀔 때만 조회 —
 *   무거운 폴링 금지). 작업 시각과 중앙 수신 시각이 크게 다르거나 엣지 시각을 쓸 수 없던 줄은 그 사실을 함께 보인다(edgeTimeNote).
 * v3.111(작업 기록 설계 정렬): A11 법인별로 묶어 보기(엣지 → 법인 근거는 서버 central/edgeAuditCorp.js) · A10 · A19 엣지별 경고(이음 끊김 ·
 *   커서 잃음 · 보내기 실패 · 남은 줄) · 줄의 이음 끊김 · 보관분 표지 · 새 칸(전 · 후 값 · 사유 · 합친 기록 · 묶음 번호).
 */
export default function EdgeAuditPanel() {
  const [edges, setEdges] = useState(null);
  const [listErr, setListErr] = useState(null);
  const [key, setKey] = useState('');
  const [view, setView] = useState('edge');   // 'edge' = 엣지별 · 'corp' = 법인별
  const [corp, setCorp] = useState('');
  const [month, setMonth] = useState('');
  const [user, setUser] = useState('');
  const [result, setResult] = useState('');
  const [q, setQ] = useState('');
  const [qDeb, setQDeb] = useState('');
  const [limit, setLimit] = useState(100);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);

  useEffect(() => {
    let active = true;
    fetchJson('/admin/audit/edges')
      .then((d) => { if (!active) return; setEdges(d); const first = (d.edges || [])[0]; if (first) { setKey(first.key); setMonth(first.months?.[0] || ''); } setCorp((d.corps || [])[0]?.id || ''); })
      .catch((e) => { if (active) setListErr(e.message); });
    return () => { active = false; };
  }, []);
  useEffect(() => { const t = setTimeout(() => setQDeb(q), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    setData(null); setErr(null);   // 엣지 · 달을 바꾸면 이전 엣지의 표를 남기지 않는다(반증 L5)
    const target = view === 'corp' ? corp : key;
    if (!target || !month) return undefined;
    let active = true;
    const p = new URLSearchParams({ month, limit: String(limit) });
    if (user) p.set('user', user);
    if (result) p.set('result', result);
    if (qDeb) p.set('q', qDeb);
    fetchJson(`/admin/audit/${view === 'corp' ? 'corps' : 'edges'}/${encodeURIComponent(target)}?${p.toString()}`)
      .then((d) => { if (active) { setData(d); setErr(null); } })
      .catch((e) => { if (active) { setErr(e.message); setData(null); } });
    return () => { active = false; };
  }, [view, corp, key, month, user, result, qDeb, limit]);

  const edgeList = edges?.edges || [];
  const corpList = edges?.corps || [];
  const cur = edgeList.find((e) => e.key === key) || null;
  const curCorp = corpList.find((c) => c.id === corp) || null;
  const months = view === 'corp' ? (curCorp?.months || []) : (cur?.months || []);
  // 경고 — 엣지별이면 그 엣지, 법인별이면 그 법인 엣지들(엣지 이름을 앞에)
  const warnEdges = view === 'corp' ? edgeList.filter((e) => (curCorp?.keys || []).includes(e.key)) : (cur ? [cur] : []);
  const warnings = warnEdges.flatMap((e) => edgeAuditWarnings(e).map((w) => ({ ...w, text: view === 'corp' ? `${e.name || e.key}: ${w.text}` : w.text })));
  const corpNames = (e) => ((e?.corps || []).map((c) => c.name).join(', ') || '법인 모름');
  return (
    <div style={{ marginTop: 20 }}>
      <div className="section-title" style={{ margin: '6px 0' }}>엣지(법인 포탈) 작업 기록</div>
      <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
        각 법인 포탈이 남긴 작업 기록을 중앙으로 모은 것입니다. 엣지가 주기적으로 보내고, 중앙과 끊겨 있던 동안의 기록은 다시 이어질 때 보냅니다. 엣지 · 받은 달별로 {edges?.retentionDays ? `${edges.retentionDays}일` : '보관 기간'} 동안 보관합니다.
      </div>
      {listErr && <ErrorBox message={listErr} />}
      {edges && edgeList.length === 0 && <div className="muted" style={{ fontSize: 12 }}>아직 작업 기록을 보낸 엣지가 없습니다.</div>}
      {edgeList.length > 0 && (
        <>
          <div className="flex gap wrap" style={{ marginBottom: 8, alignItems: 'center' }}>
            <Select className="select" style={{ maxWidth: 130 }} value={view} aria-label="묶어 보기"
              onChange={(e) => {
                const v = e.target.value; setView(v); setUser(''); setLimit(100);
                const ms = v === 'corp' ? (corpList.find((c) => c.id === corp)?.months || []) : (cur?.months || []);
                setMonth(ms.includes(month) ? month : (ms[0] || ''));
              }}>
              <option value="edge">엣지별</option>
              <option value="corp">법인별</option>
            </Select>
            {view === 'edge' ? (
              <Select className="select" style={{ maxWidth: 300 }} value={key} aria-label="엣지"
                onChange={(e) => { const k = e.target.value; setKey(k); setMonth(pickEdgeMonth(edgeList, k, month)); setUser(''); setLimit(100); }}>
                {edgeList.map((e) => <option key={e.key} value={e.key}>{`${edgeOptionText(e)} · ${corpNames(e)}`}</option>)}
              </Select>
            ) : (
              <Select className="select" style={{ maxWidth: 300 }} value={corp} aria-label="법인"
                onChange={(e) => { const c = e.target.value; setCorp(c); const ms = corpList.find((x) => x.id === c)?.months || []; setMonth(ms.includes(month) ? month : (ms[0] || '')); setUser(''); setLimit(100); }}>
                {corpList.map((c) => <option key={c.id} value={c.id}>{`${c.name} · 엣지 ${c.keys.length}곳`}</option>)}
              </Select>
            )}
            <Select className="select" style={{ maxWidth: 150 }} value={month} aria-label="받은 달" onChange={(e) => { setMonth(e.target.value); setLimit(100); }}>
              {months.map((m) => <option key={m} value={m}>{m}</option>)}
            </Select>
            <Select className="select" style={{ maxWidth: 180 }} value={user} aria-label="사용자" onChange={(e) => setUser(e.target.value)}>
              <option value="">전체 사용자</option>
              {(data?.users || []).map((u) => <option key={u} value={u}>{u}</option>)}
            </Select>
            <Select className="select" style={{ maxWidth: 170 }} value={result} aria-label="결과" onChange={(e) => setResult(e.target.value)}>
              <option value="">전체 결과</option>
              <option value="problem">실패·거부·오류만</option>
              <option value="denied">거부만</option>
              <option value="fail">실패만</option>
              <option value="error">오류만</option>
            </Select>
            <SearchBox className="input" style={{ maxWidth: 240 }} placeholder="작업/대상 검색" value={q} onChange={setQ} />
            {data && <span className="muted" style={{ fontSize: 12 }}>{data.total}건</span>}
          </div>
          {view === 'edge' && cur?.full && <div className="badge amber" style={{ display: 'inline-block', marginBottom: 8, whiteSpace: 'normal' }}>{edgeFullText(cur.full)}</div>}
          {view === 'edge' && cur && (
            <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
              법인: {corpNames(cur)}{(cur.corps || []).length ? ` (근거: ${[...new Set(cur.corps.flatMap((c) => c.basis || []))].map((b) => (b === 'collector' ? '수집 서버 등록부' : '맡은 vCenter')).join(' · ')})` : ''}
              {edgeSeenText(cur) ? ` · ${edgeSeenText(cur)}` : ''}
            </div>
          )}
          {view === 'corp' && curCorp?.id === '_unknown' && <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>수집 서버 등록부 · 맡은 vCenter 로 법인을 정할 수 없는 엣지들입니다.</div>}
          {warnings.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 }}>
              {warnings.map((w, i) => <div key={i} className={w.level === 'muted' ? 'muted' : `badge ${w.level}`} style={{ display: 'inline-block', whiteSpace: 'normal', fontSize: 12, alignSelf: 'flex-start' }}>{w.text}</div>)}
            </div>
          )}
          {err && <ErrorBox message={err} />}
          {!data && !err && month && <div className="muted" style={{ fontSize: 12 }}>불러오는 중…</div>}
          {data && (
            <div className="table-wrap" style={{ maxHeight: '50vh' }}>
              <STable>
                <thead><tr><th>시각</th>{view === 'corp' && <th>엣지</th>}<th>사용자</th><th>작업</th><th>결과</th><th>대상</th><th>IP</th></tr></thead>
                <tbody>
                  {data.items.length === 0 && <tr><td colSpan={view === 'corp' ? 7 : 6} className="center muted" style={{ padding: 22 }}>기록이 없습니다.</td></tr>}
                  {data.items.map((e, i) => (
                    <tr key={i}>
                      <td className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }} data-sort={e.at}>
                        {e.at ? new Date(e.at).toLocaleString() : '—'}
                        {edgeTimeNote(e) ? <div>{edgeTimeNote(e)}</div> : null}
                      </td>
                      {view === 'corp' && <td className="muted" style={{ fontSize: 12 }}>{e.agent || '—'}</td>}
                      <td><b>{e.user}</b></td>
                      <td style={{ whiteSpace: 'normal', minWidth: 260 }}>
                        {e.action || <span className="muted">작업 미기록</span>}{e.detail ? <span className="muted" style={{ fontSize: 11 }}> · {e.detail}</span> : ''}
                        {e.brk ? <div><span className="badge red" title="이 줄의 앞 줄 해시가 중앙이 마지막으로 받은 줄과 맞지 않습니다">이음 끊김 — 앞 기록이 지워지거나 고쳐졌을 수 있음</span></div> : null}
                        {e.rst ? <div><span className="badge amber" title="엣지 기록 파일이 처음부터 다시 시작됐습니다">이음 새로 시작</span></div> : null}
                        {e.bf ? <div className="muted" style={{ fontSize: 11 }}>예전 보관분(나중에 보냄)</div> : null}
                        <AuditEntryExtra e={e} />
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }} data-sort={e.result ? RESULT_ORDER[e.result] : 0}>
                        {e.result
                          ? <span className={`badge ${e.result === 'denied' ? 'red' : 'amber'}`} title={`HTTP ${e.status || '?'}`}>{RESULT_TEXT[e.result] || e.result}{e.status ? ` ${e.status}` : ''}</span>
                          : <span className="muted" style={{ fontSize: 12 }}>성공</span>}
                      </td>
                      <td className="muted" style={{ fontSize: 12 }}>{e.target || '—'}</td>
                      <td className="muted" style={{ fontSize: 12 }}>{e.ip || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </STable>
            </div>
          )}
          {data && data.total > data.items.length && (
            <div style={{ marginTop: 8, textAlign: 'center' }}>
              <button className="logout-btn" style={{ padding: '8px 18px' }} onClick={() => setLimit((l) => l + 200)}>더 보기 ({data.items.length}/{data.total})</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

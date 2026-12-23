import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, sendJson } from '../../api.js';
import { ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import { recvAgo, stateLabel, edgeCountText } from '../edgeVcRegistryText.js';
import { RANGE_STATE_TONE, RANGE_STATE_ORDER, rangeFlagText, rangesText, noEdgeText, lastScanText, intervalText, rangeEdgeStatusText, legacyText, filterRangeRows, edgePushLine } from './edgeRangeText.js';

/**
 * iDRAC 스캔 대역 › 법인 대역 대조(v3.124 — iDRAC 법인 전환 5-1 · 시안 docs/design/corp-federation-idrac). 읽기 전용 — 스캔 동작은 바뀌지 않는다.
 *   중앙: 중앙 스캔 대역과 엣지(법인 포탈)가 올린 대역 요약을 같은 IP 인지로 나란히. 엣지 포탈: 자기가 올린 상태 한 줄.
 *   서버: GET /admin/idrac-edge-ranges(관리자 · 전체 범위 · 관리자 판본). 403 이면 그리지 않는다.
 */
export default function EdgeRangeCard({ datacenters = [] }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState('all');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const [delBusy, setDelBusy] = useState(false);
  const [delErr, setDelErr] = useState(null);
  const seq = useRef(0);
  const load = () => {
    const my = ++seq.current;
    setBusy(true);
    return fetchJson('/admin/idrac-edge-ranges')
      .then((d) => { if (my === seq.current) { setData(d); setErr(null); } })
      .catch((e) => { if (my !== seq.current) return; if (e?.status === 403) setHidden(true); else setErr(e); })
      .finally(() => { if (my === seq.current) setBusy(false); });
  };
  useEffect(() => { load(); }, []);
  const removeEdge = (agent) => {
    setDelBusy(true); setDelErr(null);
    sendJson(`/admin/idrac-edge-ranges/${encodeURIComponent(agent)}`, 'DELETE')
      .then((r) => { if (!r || r.ok !== true) throw new Error(r?.reason || '기록을 지우지 못했습니다.'); setConfirmDel(null); return load(); })
      .catch((e) => setDelErr(e))
      .finally(() => setDelBusy(false));
  };
  const dcName = useMemo(() => { const m = new Map((datacenters || []).map((d) => [d.id, d.name])); return (id) => m.get(id) || id || '—'; }, [datacenters]);
  const rows = useMemo(() => filterRangeRows(data?.rows, state, q, dcName), [data, state, q, dcName]);
  if (hidden) return null;
  const now = Date.now();

  if (data?.isEdge) {
    const l = edgePushLine(data.edgePush, now);
    return <div className="card" style={{ marginBottom: 12, padding: '9px 13px', fontSize: 12, overflowWrap: 'anywhere', color: l.tone === 'amber' ? 'var(--amber)' : undefined }}>{l.text}</div>;
  }
  const counts = data?.summary?.counts || {};
  const edges = data?.edges || [];
  const btn = { padding: '7px 12px' };
  const legacy = legacyText(data?.legacy);

  return (
    <div className="card" style={{ marginBottom: 12, padding: '12px 14px' }}>
      <div className="flex between wrap" style={{ alignItems: 'center', gap: 8 }}>
        <b style={{ fontSize: 14 }}>법인 대역 대조 {data ? `(${data.summary?.total ?? 0})` : ''}</b>
        <div className="flex gap" style={{ flexWrap: 'wrap' }}>
          {(open || err) && <button className="logout-btn" style={btn} onClick={load} disabled={busy}>{busy ? '읽는 중…' : '다시 읽기'}</button>}
          <button className="logout-btn" style={btn} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? '접기' : '펼치기'}</button>
        </div>
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 4, minWidth: 0 }}>
        중앙의 스캔 대역과 엣지(법인 포탈)가 올린 대역 요약을 같은 IP 인지로 나란히 봅니다. 엣지는 계정 · 비밀번호를 올리지 않습니다. 보기만 하는 화면이라 스캔 동작은 바뀌지 않습니다.
      </div>
      {err && <div style={{ marginTop: 8 }}><ErrorBox error={err} /></div>}
      {data && (
        <>
          <div className="flex gap" style={{ flexWrap: 'wrap', marginTop: 8 }}>
            {RANGE_STATE_ORDER.map((k) => (
              <button key={k} type="button" className={`tab${state === k ? ' active' : ''}`} onClick={() => { setState(state === k ? 'all' : k); setOpen(true); }} title={RANGE_STATE_TONE[k].hint}>
                <span className={`badge ${RANGE_STATE_TONE[k].color}`}>{counts[k] ?? 0}</span> {stateLabel(data.labels, k)}
              </button>
            ))}
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 6, overflowWrap: 'anywhere' }}>
            중앙 대역: 엣지가 스캔 {data.summary?.delegated ?? 0}개 · 중앙이 직접 스캔 {data.summary?.direct ?? 0}개 · 중앙에 저장된 비밀번호 {data.summary?.passwords ?? 0}개
            {legacy ? <span title={(data.legacy?.agents || []).join(', ')} style={data.legacy?.count === 0 ? undefined : { color: 'var(--amber)' }}> · {legacy}</span> : null}
          </div>
        </>
      )}
      {open && data && (
        <>
          <div style={{ marginTop: 10, fontSize: 13, fontWeight: 600 }}>엣지별 마지막 수신</div>
          {delErr && <div style={{ marginTop: 6 }}><ErrorBox error={delErr} /></div>}
          <div className="table-wrap" style={{ marginTop: 4, overflowX: 'auto' }}>
            <STable minWidth={700}>
              <thead><tr><th>엣지</th><th>받은 때</th><th className="right">대역</th><th className="right">스캔 주기</th><th>상태</th><th data-nosort></th></tr></thead>
              <tbody>
                {edges.length === 0 && <tr><td colSpan={6} className="center muted" style={{ padding: 14 }}>아직 요약을 보낸 엣지가 없습니다(v3.124 이상 엣지가 주기로 보냅니다).</td></tr>}
                {edges.map((e) => (
                  <tr key={`${e.agent}${e.shared ? ':shared' : ''}`}>
                    <td style={{ wordBreak: 'break-all' }}><b>{e.agent}</b>{e.shared ? <span className="badge amber" style={{ marginLeft: 4 }}>공유 토큰</span> : null}{e.localCollector ? <span className="badge gray" style={{ marginLeft: 4 }}>로컬 수집</span> : null}</td>
                    <td data-sort={e.recvAt ?? ''}>{recvAgo(e.recvAt, now)}</td>
                    <td className="right" data-sort={e.count ?? ''} title={e.notLocal ? `이 엣지 등록 중 스캔 주체가 다른 이름이라 올리지 않은 대역 ${e.notLocal}개` : undefined}>{edgeCountText(e)}{e.notLocal ? <span className="muted"> · 제외 {e.notLocal}</span> : null}</td>
                    <td className="right" data-sort={e.intervalMs ?? ''}>{intervalText(e.intervalMs)}</td>
                    <td style={{ whiteSpace: 'normal', minWidth: 160 }}><span className={`badge ${e.unreadable ? 'red' : e.stale || e.shared || e.dropped ? 'amber' : 'green'}`} style={{ whiteSpace: 'normal' }}>{rangeEdgeStatusText(e, now)}</span></td>
                    <td data-nosort>{e.stale && (confirmDel === e.agent
                      ? <span className="flex gap" style={{ flexWrap: 'wrap' }}><button className="logout-btn" style={{ padding: '4px 10px' }} disabled={delBusy} onClick={() => removeEdge(e.agent)}>{delBusy ? '지우는 중…' : '지우기 확인'}</button><button className="logout-btn" style={{ padding: '4px 10px' }} disabled={delBusy} onClick={() => setConfirmDel(null)}>취소</button></span>
                      : <button className="logout-btn" style={{ padding: '4px 10px' }} title="걷어낸 엣지면 이 기록을 지웁니다. 엣지가 살아 있으면 다음 보내기에 다시 생깁니다." onClick={() => setConfirmDel(e.agent)}>기록 지우기</button>)}</td>
                  </tr>
                ))}
              </tbody>
            </STable>
          </div>
          <div className="flex gap" style={{ flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
            <input className="input" style={{ flex: '1 1 220px', minWidth: 0 }} placeholder="법인 · 서비스 · 대역 · 엣지 검색" value={q} onChange={(e) => setQ(e.target.value)} aria-label="대역 대조 표 검색" />
            {state !== 'all' && <button className="logout-btn" style={btn} onClick={() => setState('all')}>상태 거르기 풀기</button>}
          </div>
          <div className="table-wrap" style={{ marginTop: 8, maxHeight: '52vh', overflowX: 'auto' }}>
            <STable minWidth={760}>
              <thead><tr><th>법인 · 서비스</th><th>상태</th><th>중앙 대역</th><th>엣지 대역</th><th>표지</th></tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={5} className="center muted" style={{ padding: 14 }}>맞는 항목이 없습니다.</td></tr>}
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td style={{ whiteSpace: 'normal', wordBreak: 'break-word', minWidth: 130, maxWidth: 220 }}>{r.central
                      ? <><b>{dcName(r.central.datacenterId)}</b>{r.central.service ? <span className="muted"> · {r.central.service}</span> : null}</>
                      : <><span className="muted">법인 미정</span>{r.edge[0]?.service ? <span className="muted"> · {r.edge[0].service}</span> : null}</>}</td>
                    <td data-sort={RANGE_STATE_ORDER.indexOf(r.state)} style={{ whiteSpace: 'normal', minWidth: 120, maxWidth: 190 }}><span className={`badge ${RANGE_STATE_TONE[r.state]?.color || 'gray'}`} style={{ whiteSpace: 'normal' }} title={RANGE_STATE_TONE[r.state]?.hint}>{stateLabel(data.labels, r.state)}</span></td>
                    <td data-sort={r.central?.ips ?? ''} style={{ whiteSpace: 'normal', minWidth: 200, maxWidth: 300, wordBreak: 'break-word' }}>{r.central
                      ? <><div title={r.central.ranges.join('\n')}>{rangesText(r.central.ranges, 4, r.central.rangeCount)}</div><div className="muted" style={{ fontSize: 12 }}>{r.central.ips}개 주소 · {r.central.agent ? `엣지 ${r.central.agent} 가 스캔` : '중앙이 직접 스캔'}{r.central.enabled ? '' : ' · 꺼짐'}{r.central.passwords ? ` · 중앙 비밀번호 ${r.central.passwords}개` : ''}</div></>
                      : <span className="muted">없음</span>}</td>
                    <td data-sort={r.edge[0]?.ips ?? ''} style={{ whiteSpace: 'normal', minWidth: 220, maxWidth: 320, wordBreak: 'break-word' }}>{r.edge.length
                      ? r.edge.map((e) => <div key={`${e.agent}:${e.id}`} style={{ marginBottom: 3 }}><div title={e.ranges.join('\n')}><b>{e.agent}</b> · {rangesText(e.ranges, 4, e.rangeCount)}</div><div className="muted" style={{ fontSize: 12 }}>{e.ips}개 주소{e.overlap != null && e.overlap !== r.central?.ips ? ` · 겹침 ${e.overlap}개` : ''}{e.enabled ? '' : ' · 꺼짐'} · {lastScanText(e.last, now)}</div></div>)
                      : <span className="muted">{noEdgeText(r)}</span>}</td>
                    <td style={{ whiteSpace: 'normal', minWidth: 150 }}>{r.flags.length ? r.flags.map((f) => <span key={f} className="badge amber" style={{ marginRight: 4, marginBottom: 2, display: 'inline-block', whiteSpace: 'normal' }}>{rangeFlagText(f, r, now)}</span>) : <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </STable>
          </div>
          {data.rowsOmitted ? <div style={{ marginTop: 6, fontSize: 12, color: 'var(--amber)' }}>행이 많아 {data.rowsOmitted}개는 싣지 않았습니다(위 상태별 수에는 들어 있습니다).</div> : null}
        </>
      )}
    </div>
  );
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, sendJson } from '../api.js';
import { ErrorBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import { STATE_TONE, STATE_ORDER, FLAG_TEXT, recvAgo, edgeStatusText, filterRows, stateLabel, edgeCountText } from './edgeVcRegistryText.js';

/**
 * 설정 › vCenter 등록·관리 › 법인 등록분 대조(v3.107 — vCenter 법인 전환 1단계 · 시안 docs/design/corp-federation-vcenter).
 *   중앙 등록부와 엣지(법인 포탈)가 올린 vCenter 등록 요약을 id 로 나란히 본다. **읽기 전용** — 전환 · 자동 생성은 다음 단계.
 *   서버: GET /admin/vcenter-edge-registry(관리자 · 전체 범위 · 관리자 판본). 403(범위 관리자 · 데모)이면 카드를 그리지 않는다.
 */
export default function EdgeVcRegistryCard() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState('all');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const load = () => {
    const my = ++seq.current;
    setBusy(true);
    return fetchJson('/admin/vcenter-edge-registry')
      .then((d) => { if (my === seq.current) { setData(d); setErr(null); } })
      .catch((e) => { if (my !== seq.current) return; if (e?.status === 403) setHidden(true); else setErr(e); })
      .finally(() => { if (my === seq.current) setBusy(false); });
  };
  useEffect(() => { load(); }, []);
  const [confirmDel, setConfirmDel] = useState(null);
  const [delBusy, setDelBusy] = useState(false);
  const [delErr, setDelErr] = useState(null);
  const removeEdge = (agent) => {
    setDelBusy(true); setDelErr(null);
    sendJson(`/admin/vcenter-edge-registry/${encodeURIComponent(agent)}`, 'DELETE')
      .then((r) => {
        // sendJson 은 400 · 409 를 본문으로 돌려준다 — ok:false 면 지운 것이 아니다(스윕 full156web).
        if (!r || r.ok !== true) throw new Error(r?.reason || '기록을 지우지 못했습니다.');
        setConfirmDel(null); return load();
      })
      .catch((e) => setDelErr(e))
      .finally(() => setDelBusy(false));
  };
  const rows = useMemo(() => filterRows(data?.rows, state, q), [data, state, q]);
  if (hidden) return null;
  const counts = data?.summary?.counts || {};
  const edges = data?.edges || [];
  const now = Date.now();

  return (
    <div className="card" style={{ marginBottom: 12, padding: '12px 14px' }}>
      <div className="flex between wrap" style={{ alignItems: 'center', gap: 8 }}>
        <b style={{ fontSize: 14 }}>법인 등록분 대조 {data ? `(${data.summary?.total ?? 0})` : ''}</b>
        <div className="flex gap" style={{ flexWrap: 'wrap' }}>
          {open && <button className="logout-btn" style={{ padding: '7px 12px' }} onClick={load} disabled={busy}>{busy ? '읽는 중…' : '다시 읽기'}</button>}
          <button className="logout-btn" style={{ padding: '7px 12px' }} onClick={() => setOpen((o) => !o)}>{open ? '접기' : '펼치기'}</button>
        </div>
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 4, minWidth: 0 }}>
        엣지(법인 포탈)가 올린 vCenter 등록과 중앙 등록부를 id 로 나란히 봅니다. 보기만 하며 아무것도 바꾸지 않습니다. 엣지는 비밀번호 · 계정 · 지역을 올리지 않습니다.
      </div>
      {err && <div style={{ marginTop: 8 }}><ErrorBox error={err} /></div>}
      {data?.isEdge && <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>이 포탈은 엣지(법인 포탈)입니다 — 대조는 중앙 포탈에서 봅니다. 이 포탈의 등록 요약은 중앙으로 보내집니다.</div>}
      {data && !data.isEdge && (
        <div className="flex gap" style={{ flexWrap: 'wrap', marginTop: 8 }}>
          {STATE_ORDER.map((k) => (
            <button key={k} type="button" className={`tab${state === k ? ' active' : ''}`} onClick={() => { setState(state === k ? 'all' : k); setOpen(true); }} title={STATE_TONE[k].hint}>
              <span className={`badge ${STATE_TONE[k].color}`}>{counts[k] ?? 0}</span> {stateLabel(data.labels, k)}
            </button>
          ))}
          {(data.summary?.centralPassword ?? 0) > 0 && <span className="badge amber" style={{ alignSelf: 'center' }} title="엣지 수집 항목인데 중앙에 비밀번호가 남아 있습니다(결정 D3 와 어긋남) — 2단계 전환 때 지웁니다.">중앙에 비밀번호 남음 {data.summary.centralPassword}</span>}
        </div>
      )}
      {open && data && !data.isEdge && (
        <>
          <div style={{ marginTop: 10, fontSize: 13, fontWeight: 600 }}>엣지별 마지막 수신</div>
          {delErr && <div style={{ marginTop: 6 }}><ErrorBox error={delErr} /></div>}
          <div className="table-wrap" style={{ marginTop: 4, overflowX: 'auto' }}>
            <STable minWidth={620}>
              <thead><tr><th>엣지</th><th>받은 때</th><th className="right">vCenter</th><th>상태</th><th data-nosort></th></tr></thead>
              <tbody>
                {edges.length === 0 && <tr><td colSpan={5} className="center muted" style={{ padding: 14 }}>아직 요약을 보낸 엣지가 없습니다(v3.107 이상 엣지가 5분마다 보냅니다).</td></tr>}
                {edges.map((e) => (
                  <tr key={e.agent}>
                    <td><b>{e.agent}</b></td>
                    <td data-sort={e.recvAt ?? ''}>{recvAgo(e.recvAt, now)}</td>
                    <td className="right" data-sort={e.count ?? ''}>{edgeCountText(e)}</td>
                    <td><span className={`badge ${e.unreadable ? 'red' : e.stale ? 'amber' : 'green'}`}>{edgeStatusText(e)}</span></td>
                    <td data-nosort>{e.stale && (confirmDel === e.agent
                      ? <span className="flex gap" style={{ flexWrap: 'wrap' }}><button className="logout-btn" style={{ padding: '4px 10px' }} disabled={delBusy} onClick={() => removeEdge(e.agent)}>{delBusy ? '지우는 중…' : '지우기 확인'}</button><button className="logout-btn" style={{ padding: '4px 10px' }} disabled={delBusy} onClick={() => setConfirmDel(null)}>취소</button></span>
                      : <button className="logout-btn" style={{ padding: '4px 10px' }} title="걷어낸 엣지면 이 기록을 지웁니다. 엣지가 살아 있으면 다음 보내기에 다시 생깁니다." onClick={() => setConfirmDel(e.agent)}>기록 지우기</button>)}</td>
                  </tr>
                ))}
              </tbody>
            </STable>
          </div>
          <div className="flex gap" style={{ flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
            <input className="input" style={{ flex: '1 1 220px', minWidth: 0 }} placeholder="id · 이름 · 주소 · 엣지 검색" value={q} onChange={(e) => setQ(e.target.value)} aria-label="대조 표 검색" />
            {state !== 'all' && <button className="logout-btn" style={{ padding: '7px 12px' }} onClick={() => setState('all')}>상태 거르기 풀기</button>}
          </div>
          <div className="table-wrap" style={{ marginTop: 8, maxHeight: '52vh', overflowX: 'auto' }}>
            <STable minWidth={720}>
              <thead><tr><th>vCenter id</th><th>상태</th><th>중앙 등록</th><th>엣지 등록</th><th>표지</th></tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={5} className="center muted" style={{ padding: 14 }}>맞는 항목이 없습니다.</td></tr>}
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: 'normal', wordBreak: 'break-all', minWidth: 120, maxWidth: 220 }}><b>{r.id}</b></td>
                    <td data-sort={STATE_ORDER.indexOf(r.state)}><span className={`badge ${STATE_TONE[r.state]?.color || 'gray'}`} title={STATE_TONE[r.state]?.hint}>{r.label}</span></td>
                    <td style={{ minWidth: 210, whiteSpace: 'normal', maxWidth: 300, wordBreak: 'break-word' }}>{r.central
                      ? <><div>{r.central.name || '—'} <span className="muted">· {r.central.collectMode === 'site' ? '엣지 수집' : '중앙 직접'}{r.central.region ? ` · ${r.central.region}` : ''}</span></div><div className="muted" style={{ fontSize: 12, wordBreak: 'break-all' }}>{r.central.host || '—'}</div>{r.owner ? <div className="muted" style={{ fontSize: 12 }} title="중앙 인벤토리에 이 vCenter 자료를 올리는 엣지">자료 주인 {r.owner}</div> : null}</>
                      : <span className="muted">없음</span>}</td>
                    <td style={{ minWidth: 210, whiteSpace: 'normal', maxWidth: 300, wordBreak: 'break-word' }}>{r.edge.length
                      ? r.edge.map((e) => <div key={e.agent}><b>{e.agent}</b> <span className="muted">· {e.name || '—'}{e.enabled === false ? ' · 꺼짐' : ''}{e.maintenance ? ' · 점검중' : ''}{e.stale ? ' · 요약 낡음' : ''}</span><div className="muted" style={{ fontSize: 12, wordBreak: 'break-all' }}>{e.host || '—'}</div></div>)
                      : <span className="muted">없음</span>}</td>
                    <td style={{ whiteSpace: 'normal', minWidth: 150 }}>{r.flags.length ? r.flags.map((f) => <span key={f} className="badge amber" style={{ marginRight: 4, marginBottom: 2, display: 'inline-block' }}>{FLAG_TEXT[f] || f}</span>) : <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </STable>
          </div>
        </>
      )}
    </div>
  );
}


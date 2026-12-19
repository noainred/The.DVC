import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, sendJson, postJson } from '../api.js';
import { ErrorBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import { STATE_TONE, STATE_ORDER, FLAG_TEXT, recvAgo, edgeStatusText, filterRows, stateLabel, edgeCountText, convertPreviewText } from './edgeVcRegistryText.js';

/**
 * 설정 › vCenter 등록·관리 › 법인 등록분 대조(v3.107 — vCenter 법인 전환 1단계 · 시안 docs/design/corp-federation-vcenter).
 *   중앙 등록부와 엣지(법인 포탈)가 올린 vCenter 등록 요약을 id 로 나란히 본다.
 *   v3.108(2단계 — 전환 절차 가): '일치' 항목을 골라 미리 보기(지워질 비밀번호 수) → 전환 · '법인 관리' 항목은 중앙 관리로 되돌림.
 *   서버: GET /admin/vcenter-edge-registry(관리자 · 전체 범위 · 관리자 판본). 403(범위 관리자 · 데모)이면 카드를 그리지 않는다.
 */
export default function EdgeVcRegistryCard({ onChanged } = {}) {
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
  // v3.108 전환 절차 가 — 고른 항목 · 미리 보기 · 실행 · 되돌림
  const [sel, setSel] = useState(() => new Set());
  const [preview, setPreview] = useState(null);
  const [convBusy, setConvBusy] = useState(false);
  const [convErr, setConvErr] = useState(null);
  const [convMsg, setConvMsg] = useState('');
  const [confirmRev, setConfirmRev] = useState(null);
  const toggleSel = (id) => { setPreview(null); setSel((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; }); };
  const callConvert = (dryRun) => {
    setConvBusy(true); setConvErr(null); setConvMsg('');
    return postJson('/admin/vcenter-edge-registry/convert', { ids: [...sel], dryRun })
      .then((r) => {
        if (!r || r.ok !== true) throw new Error(r?.reason || '전환하지 못했습니다.');
        if (dryRun) { setPreview(r); return null; }
        const n = r.converted?.length || 0;
        if (!n) { setPreview(null); setConvErr(new Error(`전환된 항목이 없습니다${r.skipped?.length ? ` — ${r.skipped.map((x) => `${x.id}: ${x.reason}`).join(' / ')}` : ''}.`)); return load(); }
        setConvMsg(`${n}개를 법인 관리로 전환했습니다${r.skipped?.length ? ` · 제외 ${r.skipped.length}개(${r.skipped.map((x) => `${x.id}: ${x.reason}`).join(' / ')})` : ''}.`);
        setPreview(null); setSel(new Set());
        if (typeof onChanged === 'function') Promise.resolve(onChanged()).catch(() => {});   // 위의 vCenter 목록도 새로(관리 주체 · 계정 칸이 바뀌었다)
        return load();
      })
      .catch((e) => setConvErr(e))
      .finally(() => setConvBusy(false));
  };
  const revert = (id) => {
    setConvBusy(true); setConvErr(null); setConvMsg('');
    postJson('/admin/vcenter-edge-registry/revert', { id })
      .then((r) => {
        if (!r || r.ok !== true) throw new Error(r?.reason || '되돌리지 못했습니다.');
        if (typeof onChanged === 'function') Promise.resolve(onChanged()).catch(() => {});
        setConfirmRev(null); setConvMsg(`${id} 를 중앙 관리로 되돌렸습니다 — 수집은 엣지가 계속합니다. 중앙이 직접 수집하려면 vCenter 수정에서 계정 · 비밀번호를 넣고 수집 방식을 바꾸세요.`);
        return load();
      })
      .catch((e) => setConvErr(e))
      .finally(() => setConvBusy(false));
  };
  const rows = useMemo(() => filterRows(data?.rows, state, q), [data, state, q]);
  const convertibleIds = useMemo(() => (data?.rows || []).filter((r) => r.convertible).map((r) => r.id), [data]);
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
        엣지(법인 포탈)가 올린 vCenter 등록과 중앙 등록부를 id 로 나란히 봅니다. 엣지는 비밀번호 · 계정 · 지역을 올리지 않습니다. ‘일치’ 항목은 골라서 법인 관리로 전환할 수 있습니다(미리 보기 뒤 실행 · 수집은 멈추지 않음).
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
          <div className="flex gap" style={{ flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
            <span className="muted" style={{ fontSize: 12 }}>전환할 수 있는 항목 {convertibleIds.length}개 · 고른 것 {sel.size}개</span>
            {convertibleIds.length > 0 && <button className="logout-btn" style={{ padding: '6px 12px' }} disabled={convBusy} onClick={() => { setPreview(null); setSel(sel.size === convertibleIds.length ? new Set() : new Set(convertibleIds)); }}>{sel.size === convertibleIds.length ? '모두 풀기' : '전환 가능 모두 고르기'}</button>}
            <button className="logout-btn" style={{ padding: '6px 12px' }} disabled={convBusy || sel.size === 0} onClick={() => callConvert(true)}>{convBusy && !preview ? '확인 중…' : '법인 관리로 전환 — 미리 보기'}</button>
          </div>
          {convErr && <div style={{ marginTop: 6 }}><ErrorBox error={convErr} /></div>}
          {convMsg && <div className="muted" style={{ marginTop: 6, fontSize: 12, color: 'var(--green)' }}>{convMsg}</div>}
          {preview && (
            <div className="card" style={{ marginTop: 8, padding: '10px 12px', borderColor: 'var(--amber)', minWidth: 0 }}>
              <div style={{ fontSize: 13 }}>{convertPreviewText(preview)}</div>
              {preview.plan?.length > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 4, wordBreak: 'break-all' }}>대상: {preview.plan.map((p) => `${p.id}(${p.agent}${p.removePassword ? ' · 비밀번호 지움' : ''})`).join(', ')}</div>}
              {preview.plan?.some((p) => p.otherSecrets?.length) && <div style={{ fontSize: 12, marginTop: 4, color: 'var(--amber)', wordBreak: 'break-all' }}>다른 곳에 남는 같은 vCenter 계정(에이전트 배포 › GPU 게스트 자동 구성 — 이 전환은 지우지 않습니다): {preview.plan.filter((p) => p.otherSecrets?.length).map((p) => `${p.id} ← ${p.otherSecrets.join(', ')}`).join(' / ')}</div>}
              {preview.skipped?.length > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 4, wordBreak: 'break-all' }}>제외: {preview.skipped.map((x) => `${x.id} — ${x.reason}`).join(' / ')}</div>}
              <div className="flex gap" style={{ flexWrap: 'wrap', marginTop: 8 }}>
                <button className="login-btn" style={{ flex: 'none', padding: '7px 14px' }} disabled={convBusy || !preview.plan?.length} onClick={() => callConvert(false)}>{convBusy ? '전환 중…' : '전환 실행'}</button>
                <button className="logout-btn" style={{ padding: '7px 14px' }} disabled={convBusy} onClick={() => setPreview(null)}>취소</button>
              </div>
            </div>
          )}
          <div className="table-wrap" style={{ marginTop: 8, maxHeight: '52vh', overflowX: 'auto' }}>
            <STable minWidth={720}>
              <thead><tr><th data-nosort style={{ width: 28 }}></th><th>vCenter id</th><th>상태</th><th>중앙 등록</th><th>엣지 등록</th><th>표지</th></tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={6} className="center muted" style={{ padding: 14 }}>맞는 항목이 없습니다.</td></tr>}
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td data-nosort>{r.convertible
                      ? <input type="checkbox" checked={sel.has(r.id)} onChange={() => toggleSel(r.id)} aria-label={`${r.id} 전환 대상으로 고르기`} />
                      : (r.state === 'match' && r.blockReason ? <span className="muted" title={r.blockReason}>–</span> : null)}</td>
                    <td style={{ whiteSpace: 'normal', wordBreak: 'break-all', minWidth: 120, maxWidth: 220 }}><b>{r.id}</b></td>
                    <td data-sort={STATE_ORDER.indexOf(r.state)} style={{ whiteSpace: 'normal', minWidth: 130, maxWidth: 200 }}><span className={`badge ${STATE_TONE[r.state]?.color || 'gray'}`} title={STATE_TONE[r.state]?.hint}>{r.label}</span>
                      <div style={{ marginTop: 4 }}>{r.central?.managedBy === 'corp' && (confirmRev === r.id
                      ? <span className="flex gap" style={{ flexWrap: 'wrap' }}><button className="logout-btn" style={{ padding: '4px 10px' }} disabled={convBusy} onClick={() => revert(r.id)}>{convBusy ? '되돌리는 중…' : '되돌림 확인'}</button><button className="logout-btn" style={{ padding: '4px 10px' }} disabled={convBusy} onClick={() => setConfirmRev(null)}>취소</button></span>
                      : <button className="logout-btn" style={{ padding: '4px 10px' }} title="법인 관리 표지를 뗍니다. 수집은 엣지가 계속합니다(중앙 직접 수집은 계정 · 비밀번호를 다시 넣어야 합니다)." onClick={() => setConfirmRev(r.id)}>중앙 관리로 되돌림</button>)}
                      {r.state === 'match' && r.blockReason && <span className="muted" style={{ fontSize: 11 }}>{r.blockReason}</span>}</div></td>
                    <td style={{ minWidth: 210, whiteSpace: 'normal', maxWidth: 300, wordBreak: 'break-word' }}>{r.central
                      ? <><div>{r.central.name || '—'} <span className="muted">· {r.central.managedBy === 'corp' ? `법인 관리 · ${r.central.corpAgent || '—'}` : r.central.collectMode === 'site' ? '엣지 수집' : '중앙 직접'}{r.central.region ? ` · ${r.central.region}` : ''}</span></div><div className="muted" style={{ fontSize: 12, wordBreak: 'break-all' }}>{r.central.host || '—'}</div>{r.owner ? <div className="muted" style={{ fontSize: 12 }} title="중앙 인벤토리에 이 vCenter 자료를 올리는 엣지">자료 주인 {r.owner}</div> : null}</>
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


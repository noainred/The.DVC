import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, sendJson, postJson } from '../../api.js';
import { ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import { recvAgo, stateLabel, edgeCountText } from '../edgeVcRegistryText.js';
import { RANGE_STATE_TONE, RANGE_STATE_ORDER, rangeFlagText, rangesText, noEdgeText, lastScanText, intervalText, rangeEdgeStatusText, legacyText, filterRangeRows, edgePushLine, handoverText, convertPreviewText, overlapText, directCountText, oneSideNames } from './edgeRangeText.js';

/**
 * iDRAC 스캔 대역 › 법인 대역 대조(v3.124 — iDRAC 법인 전환 5-1 · 시안 docs/design/corp-federation-idrac). 5-2(v3.125)부터 '전환 대상' · '양쪽 등록' 을 골라 법인 관리로 전환한다.
 *   중앙: 중앙 스캔 대역과 엣지(법인 포탈)가 올린 대역 요약을 같은 IP 인지로 나란히. 엣지 포탈: 자기가 올린 상태 한 줄.
 *   서버: GET /admin/idrac-edge-ranges(관리자 · 전체 범위 · 관리자 판본). 403 이면 그리지 않는다.
 */
export default function EdgeRangeCard({ datacenters = [], onChanged, onData, reloadKey = '' }) {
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
      .then((d) => { if (my === seq.current) { setData(d); setErr(null); onData?.(d); } })
      .catch((e) => { if (my !== seq.current) return; if (e?.status === 403) setHidden(true); else { setErr(e); onData?.((prev) => (prev ? { ...prev, reloadFailed: true } : prev)); } })
      .finally(() => { if (my === seq.current) setBusy(false); });
  };
  useEffect(() => { load(); }, [reloadKey]);   // eslint-disable-line react-hooks/exhaustive-deps -- 중앙 대역이 바뀌면(저장 · 승인 · 삭제) 다시 대조한다
  const removeEdge = (agent) => {
    setDelBusy(true); setDelErr(null);
    sendJson(`/admin/idrac-edge-ranges/${encodeURIComponent(agent)}`, 'DELETE')
      .then((r) => { if (!r || r.ok !== true) throw new Error(r?.reason || '기록을 지우지 못했습니다.'); setConfirmDel(null); return load(); })
      .catch((e) => setDelErr(e))
      .finally(() => setDelBusy(false));
  };
  // v3.125 전환 절차 가 — 고른 대역 · 미리 보기 · 실행 · 되돌림
  const [sel, setSel] = useState(() => new Set());
  const [preview, setPreview] = useState(null);
  const [convBusy, setConvBusy] = useState(false);
  const [convErr, setConvErr] = useState(null);
  const [convMsg, setConvMsg] = useState('');
  const [confirmRev, setConfirmRev] = useState(null);
  const convertible = useMemo(() => (data?.rows || []).filter((r) => r.convertible).map((r) => r.central.id), [data]);
  const picked = convertible.filter((id) => sel.has(id));   // 다시 읽은 뒤 전환할 수 없게 된 것은 저절로 빠진다
  const pick = (ids) => { setPreview(null); setSel(new Set(ids)); };
  const act = (p, then) => { setConvBusy(true); setConvErr(null); setConvMsg('');
    return p.then((r) => { if (!r || r.ok !== true) throw new Error(r?.reason || '바꾸지 못했습니다.'); return then(r); }).catch((e) => setConvErr(e)).finally(() => setConvBusy(false)); };
  const skippedText = (l) => (l || []).map((x) => `${x.name || x.id} — ${x.reason}`).join(' / ');
  const runPreview = () => act(postJson('/admin/idrac-edge-ranges/convert', { ids: picked, dryRun: true }), (r) => setPreview(r));
  const runConvert = () => act(postJson('/admin/idrac-edge-ranges/convert', { ids: preview.plan.map((x) => x.id), expect: Object.fromEntries(preview.plan.map((x) => [x.id, x.agent])), seen: Object.fromEntries(preview.plan.filter((x) => x.counts).map((x) => [x.id, x.counts.seen])) }), (r) => {
    setPreview(null); setSel(new Set());
    if (!r.started?.length) throw new Error(`시작한 전환이 없습니다${r.skipped?.length ? ` — ${skippedText(r.skipped)}` : ''}.`);
    const d = r.started.filter((x) => x.kind === 'direct').length; const h = r.started.length - d;
    setConvMsg(`${[d ? `중앙이 직접 스캔하던 대역 ${d}개를 법인 관리로 바꿨습니다 — 중앙 수집과 계정은 없앴고 엣지의 다음 보고까지 ‘전환 중’ 입니다` : '', h ? `${h}개 대역의 전환을 시작했습니다 — 엣지가 다음에 연락할 때(보통 5분 안) 넘겨줍니다` : ''].filter(Boolean).join(' · ')}${r.skipped?.length ? ` · 제외: ${skippedText(r.skipped)}` : ''}.`);
    onChanged?.(); return load();
  });
  const cancel = (id) => act(postJson('/admin/idrac-edge-ranges/cancel', { id }), (r) => { setConvMsg(`${r.canceled.name} 의 전환을 취소했습니다 — 중앙 스캔과 비밀번호는 그대로입니다.`); onChanged?.(); return load(); });
  const revert = (id) => act(postJson('/admin/idrac-edge-ranges/revert', { id }), (r) => { setConfirmRev(null); setConvMsg(`${r.reverted.name} 를 중앙 관리로 되돌렸습니다 — 중앙이 다시 스캔하려면 아래 표에서 계정을 입력하세요. 엣지의 대역은 그대로 있습니다.`); onChanged?.(); return load(); });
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
        중앙의 스캔 대역과 엣지(법인 포탈)가 올린 대역 요약을 같은 IP 인지로 나란히 봅니다. 엣지는 계정 · 비밀번호를 올리지 않습니다. 이미 엣지가 스캔하는 대역은 골라서 법인 관리로 전환합니다 — 엣지에 한 번 넘겨주고, 엣지 첫 스캔이 확인된 뒤에만 중앙 비밀번호를 지웁니다. 중앙이 직접 스캔하는 대역은 법인 포탈에서 같은 대역을 먼저 등록하고, 엣지 수집이 서비스 태그로 확인된 뒤에만 전환합니다.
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
            중앙 대역: 엣지가 스캔 {data.summary?.delegated ?? 0}개 · 중앙이 직접 스캔 {data.summary?.direct ?? 0}개 · 법인 관리 {data.summary?.corp ?? 0}개{data.summary?.overlaps ? <span style={{ color: 'var(--red)' }}> · 대역 겹침 {data.summary.overlaps}건</span> : null} · 중앙에 저장된 비밀번호 {data.summary?.passwords ?? 0}개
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
          <div className="flex gap" style={{ flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
            <span className="muted" style={{ fontSize: 12 }}>전환할 수 있는 대역 {convertible.length}개 · 고른 것 {picked.length}개</span>
            {convertible.length > 0 && <button className="logout-btn" style={{ padding: '6px 12px' }} disabled={convBusy} onClick={() => pick(picked.length === convertible.length ? [] : convertible)}>{picked.length === convertible.length ? '모두 풀기' : '전환 가능 모두 고르기'}</button>}
            <button className="logout-btn" style={{ padding: '6px 12px' }} disabled={convBusy || !picked.length} onClick={runPreview}>{convBusy && !preview ? '확인 중…' : '법인 관리로 전환 — 미리 보기'}</button>
          </div>
          {convErr && <div style={{ marginTop: 6 }}><ErrorBox error={convErr} /></div>}
          {convMsg && <div style={{ marginTop: 6, fontSize: 12, color: 'var(--green)', overflowWrap: 'anywhere' }}>{convMsg}</div>}
          {preview && (
            <div className="card" style={{ marginTop: 8, padding: '10px 12px', borderColor: 'var(--amber)', minWidth: 0 }}>
              <div style={{ fontSize: 13 }}>{convertPreviewText(preview)}</div>
              {preview.plan.map((x) => <div key={x.id} className="muted" style={{ fontSize: 12, marginTop: 4, overflowWrap: 'anywhere' }}><b>{dcName(x.datacenterId)} · {x.name}</b> — {rangesText(x.ranges, 4, x.rangeCount)} · {x.kind === 'direct' ? <>담당 엣지 {x.agent}({x.edgeVersion || '판 모름'}) · {directCountText(x.counts)}{oneSideNames(x.counts) ? <span style={{ color: 'var(--amber)' }}> · {oneSideNames(x.counts)}</span> : null}</> : <>받을 엣지 {x.agent}({x.edgeVersion || '판 모름'}) · 계정 {x.accounts}개 · 비밀번호 {x.passwords}개</>}{x.edgeHas === 'own' ? ' · 법인이 같은 대역을 이미 등록해 두어 법인 계정을 그대로 쓰고 비어 있는 계정만 채웁니다' : x.edgeHas === 'copy' ? ' · 전에 넘겨준 사본을 이번 계정으로 바꿉니다' : ''}{x.edgeIntervalMs === 0 ? <span style={{ color: 'var(--amber)' }}> · {x.kind === 'direct' ? '엣지 주기 스캔이 꺼져 있어 전환 뒤 새 서버는 법인 포탈에서 스캔해야 보입니다' : '엣지 주기 스캔이 꺼져 있어 법인 포탈에서 직접 스캔해야 끝납니다'}</span> : null}</div>)}
              {preview.skipped?.length > 0 && <div style={{ fontSize: 12, marginTop: 4, color: 'var(--amber)', overflowWrap: 'anywhere' }}>제외: {skippedText(preview.skipped)}</div>}
              <div className="flex gap" style={{ flexWrap: 'wrap', marginTop: 8 }}>
                <button className="login-btn" style={{ flex: 'none', padding: '7px 14px' }} disabled={convBusy || !preview.plan.length} onClick={runConvert}>{convBusy ? '시작하는 중…' : '전환 실행'}</button>
                <button className="logout-btn" style={{ padding: '7px 14px' }} disabled={convBusy} onClick={() => setPreview(null)}>취소</button>
              </div>
            </div>
          )}
          <div className="table-wrap" style={{ marginTop: 8, maxHeight: '52vh', overflowX: 'auto' }}>
            <STable minWidth={800}>
              <thead><tr><th data-nosort style={{ width: 28 }}></th><th>법인 · 서비스</th><th>상태</th><th>중앙 대역</th><th>엣지 대역</th><th>표지</th></tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={6} className="center muted" style={{ padding: 14 }}>맞는 항목이 없습니다.</td></tr>}
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td data-nosort>{r.convertible ? <input type="checkbox" checked={sel.has(r.central.id)} disabled={convBusy} onChange={() => pick(sel.has(r.central.id) ? picked.filter((x) => x !== r.central.id) : [...picked, r.central.id])} aria-label={`${dcName(r.central.datacenterId)} ${r.central.service} 법인 관리 전환 대상으로 고르기`} /> : null}</td>
                    <td style={{ whiteSpace: 'normal', wordBreak: 'break-word', minWidth: 130, maxWidth: 220 }}>{r.central
                      ? <><b>{dcName(r.central.datacenterId)}</b>{r.central.service ? <span className="muted"> · {r.central.service}</span> : null}</>
                      : <><span className="muted">법인 미정</span>{r.edge[0]?.service ? <span className="muted"> · {r.edge[0].service}</span> : null}</>}</td>
                    <td data-sort={RANGE_STATE_ORDER.indexOf(r.state)} style={{ whiteSpace: 'normal', minWidth: 140, maxWidth: 230 }}><span className={`badge ${RANGE_STATE_TONE[r.state]?.color || 'gray'}`} style={{ whiteSpace: 'normal' }} title={RANGE_STATE_TONE[r.state]?.hint}>{stateLabel(data.labels, r.state)}</span>
                      {(() => { const h = handoverText(r.handover, now, r.central?.passwords); return h ? <div style={{ fontSize: 11, marginTop: 3, color: `var(--${h.tone})` }}>{h.text}</div> : null; })()}
                      {r.state === 'switching' && !r.handover && <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>엣지의 다음 보고를 기다립니다</div>}
                      {r.state === 'switching' && r.handover && <button className="logout-btn" style={{ padding: '4px 10px', marginTop: 4 }} disabled={convBusy} title="중앙 스캔과 비밀번호는 그대로 둡니다" onClick={() => cancel(r.central.id)}>전환 취소</button>}
                      {overlapText(r) ? <div style={{ fontSize: 11, marginTop: 3, color: 'var(--red)' }}>{overlapText(r)}</div> : null}
                      {r.convertBlock ? <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>{r.convertBlock}</div> : null}
                      {(r.state === 'corp' || r.state === 'corp-deleted') && (confirmRev === r.central.id
                        ? <span className="flex gap" style={{ flexWrap: 'wrap', marginTop: 4 }}><button className="logout-btn" style={{ padding: '4px 10px' }} disabled={convBusy} onClick={() => revert(r.central.id)}>{convBusy ? '되돌리는 중…' : '되돌림 확인'}</button><button className="logout-btn" style={{ padding: '4px 10px' }} disabled={convBusy} onClick={() => setConfirmRev(null)}>취소</button></span>
                        : <button className="logout-btn" style={{ padding: '4px 10px', marginTop: 4 }} disabled={convBusy} title="법인 관리 표지를 뗍니다. 중앙이 다시 스캔하려면 계정을 다시 입력해야 합니다." onClick={() => setConfirmRev(r.central.id)}>중앙 관리로 되돌림</button>)}</td>
                    <td data-sort={r.central?.ips ?? ''} style={{ whiteSpace: 'normal', minWidth: 200, maxWidth: 300, wordBreak: 'break-word' }}>{r.central
                      ? <><div title={r.central.ranges.join('\n')}>{rangesText(r.central.ranges, 4, r.central.rangeCount)}</div><div className="muted" style={{ fontSize: 12 }}>{r.central.ips}개 주소 · {r.central.managedBy === 'corp' ? `법인 관리(담당 엣지 ${r.central.corpAgent})` : r.central.agent ? `엣지 ${r.central.agent} 가 스캔` : '중앙이 직접 스캔'}{r.central.enabled ? '' : ' · 꺼짐'}{r.central.passwords ? ` · 중앙 비밀번호 ${r.central.passwords}개` : ''}</div></>
                      : <span className="muted">없음</span>}</td>
                    <td data-sort={r.edge[0]?.ips ?? ''} style={{ whiteSpace: 'normal', minWidth: 220, maxWidth: 320, wordBreak: 'break-word' }}>{r.edge.length
                      ? r.edge.map((e) => <div key={`${e.agent}:${e.id}`} style={{ marginBottom: 3 }}><div title={e.ranges.join('\n')}><b>{e.agent}</b> · {rangesText(e.ranges, 4, e.rangeCount)}</div><div className="muted" style={{ fontSize: 12 }}>{e.ips}개 주소{e.overlap != null && e.overlap !== r.central?.ips ? ` · 겹침 ${e.overlap}개` : ''}{e.enabled ? '' : ' · 꺼짐'} · {lastScanText(e.last, now)}</div></div>)
                      : <span className="muted">{noEdgeText(r)}</span>}{r.counts ? <div style={{ fontSize: 12, marginTop: 3 }} title={oneSideNames(r.counts) || undefined}>{directCountText(r.counts)}</div> : null}</td>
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

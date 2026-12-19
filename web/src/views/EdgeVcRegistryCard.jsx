import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, sendJson, postJson } from '../api.js';
import { ErrorBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import { STATE_TONE, STATE_ORDER, FLAG_TEXT, recvAgo, edgeStatusText, filterRows, stateLabel, edgeCountText, convertPreviewText, approveResultText, defaultText, switchingText } from './edgeVcRegistryText.js';

/**
 * 설정 › vCenter 등록·관리 › 법인 등록분 대조(v3.107 — vCenter 법인 전환 1단계 · 시안 docs/design/corp-federation-vcenter).
 *   중앙 등록부와 엣지(법인 포탈)가 올린 vCenter 등록 요약을 id 로 나란히 본다.
 *   v3.108(2단계 — 전환 절차 가): '일치' 항목을 골라 미리 보기(지워질 비밀번호 수) → 전환 · '법인 관리' 항목은 중앙 관리로 되돌림.
 *   v3.109(3단계 — V1 · V5): 엣지별 자동 등록 기본값(법인 · 지역 · 자동) · '법인에만 있음'(승인 대기) 승인 · '법인에서 삭제됨' 확인하고 지우기 ·
 *     엣지 포탈은 중앙에서 본 자기 등록(마지막 보내기 응답)을 보여 준다.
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
  // v3.109 — 승인 대기 · 기본값 · 법인에서 삭제됨
  const [asel, setAsel] = useState(() => new Set());
  const [apRegion, setApRegion] = useState('');
  const [apDc, setApDc] = useState('');
  const [apResult, setApResult] = useState(null);
  const [defEdit, setDefEdit] = useState(null);   // { agent, region, datacenterId, auto }
  const [defErr, setDefErr] = useState(null);
  const [confirmGone, setConfirmGone] = useState(null);
  const toggleAsel = (id) => { setApResult(null); setAsel((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; }); };
  const changed = () => { if (typeof onChanged === 'function') Promise.resolve(onChanged()).catch(() => {}); };
  const approve = () => {
    setConvBusy(true); setConvErr(null); setConvMsg(''); setApResult(null);
    postJson('/admin/vcenter-edge-registry/approve', { ids: [...asel], region: apRegion, datacenterId: apDc })
      .then((r) => {
        if (!r || r.ok !== true) throw new Error(r?.reason || '승인하지 못했습니다.');
        setApResult(r);
        if (r.added?.length) { setAsel(new Set()); changed(); }
        return load();
      })
      .catch((e) => setConvErr(e))
      .finally(() => setConvBusy(false));
  };
  const saveDefault = (remove) => {
    if (!defEdit) return;
    setConvBusy(true); setDefErr(null);
    const url = `/admin/vcenter-edge-registry/defaults/${encodeURIComponent(defEdit.agent)}`;
    (remove ? sendJson(url, 'DELETE') : sendJson(url, 'PUT', { region: defEdit.region, datacenterId: defEdit.datacenterId, auto: defEdit.auto === true }))
      .then((r) => { if (!r || r.ok !== true) throw new Error(r?.reason || '저장하지 못했습니다.'); setDefEdit(null); return load(); })
      .catch((e) => setDefErr(e))
      .finally(() => setConvBusy(false));
  };
  const removeGone = (id) => {
    setConvBusy(true); setConvErr(null); setConvMsg('');
    postJson('/admin/vcenter-edge-registry/remove-deleted', { id })
      .then((r) => {
        if (!r || r.ok !== true) throw new Error(r?.reason || '지우지 못했습니다.');
        setConfirmGone(null); setConvMsg(`${id} 를 중앙 등록부에서 지웠습니다(법인에서 삭제됨 확인).`); changed();
        return load();
      })
      .catch((e) => setConvErr(e))
      .finally(() => setConvBusy(false));
  };
  const dismiss = (id, undo) => {
    setConvBusy(true); setConvErr(null); setConvMsg('');
    postJson('/admin/vcenter-edge-registry/dismiss', { id, undo })
      .then((r) => { if (!r || r.ok !== true) throw new Error(r?.reason || '바꾸지 못했습니다.'); setConvMsg(undo ? `${id} 거절을 풀었습니다.` : `${id} 를 거절했습니다 — 자동 등록이 만들지 않습니다(직접 승인은 됩니다).`); return load(); })
      .catch((e) => setConvErr(e))
      .finally(() => setConvBusy(false));
  };
  // v3.110 전환 절차 나 — 중앙 직접 수집 → 법인
  const [ssel, setSsel] = useState(() => new Set());
  const [swPreview, setSwPreview] = useState(null);
  const toggleSsel = (id) => { setSwPreview(null); setSsel((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; }); };
  const callSwitch = (dryRun) => {
    setConvBusy(true); setConvErr(null); setConvMsg('');
    postJson('/admin/vcenter-edge-registry/switch', { ids: [...ssel], dryRun })
      .then((r) => {
        if (!r || r.ok !== true) throw new Error(r?.reason || '전환을 시작하지 못했습니다.');
        if (dryRun) { setSwPreview(r); return null; }
        const n = r.started?.length || 0;
        setSwPreview(null);
        if (!n) { setConvErr(new Error(`시작된 항목이 없습니다${r.skipped?.length ? ` — ${r.skipped.map((x) => `${x.id}: ${x.reason}`).join(' / ')}` : ''}.`)); return load(); }
        setSsel(new Set());
        setConvMsg(`${n}개의 전환을 시작했습니다 — 한 주기(약 5분) 뒤 엣지 수집분과 수가 맞으면 법인 관리로 바뀝니다(중앙 수집은 그때까지 계속).`);
        return load();
      })
      .catch((e) => setConvErr(e))
      .finally(() => setConvBusy(false));
  };
  const checkSwitch = () => {
    setConvBusy(true); setConvErr(null); setConvMsg('');
    postJson('/admin/vcenter-edge-registry/switch/check', {})
      .then((r) => {
        if (!r || r.ok !== true) throw new Error(r?.reason || '확인하지 못했습니다.');
        const f = r.finished?.length || 0; const w = r.waiting?.length || 0;
        setConvMsg(`${f}개를 법인 관리로 마쳤습니다${w ? ` · 기다리는 것 ${w}개(${r.waiting.map((x) => `${x.id}: ${x.reason}`).join(' / ')})` : ''}.`);
        if (f) changed();
        return load();
      })
      .catch((e) => setConvErr(e))
      .finally(() => setConvBusy(false));
  };
  const cancelSwitch = (id) => {
    setConvBusy(true); setConvErr(null); setConvMsg('');
    postJson('/admin/vcenter-edge-registry/switch/cancel', { id })
      .then((r) => { if (!r || r.ok !== true) throw new Error(r?.reason || '취소하지 못했습니다.'); setConvMsg(`${id} 전환을 취소했습니다 — 중앙 직접 수집 그대로입니다.`); return load(); })
      .catch((e) => setConvErr(e))
      .finally(() => setConvBusy(false));
  };
  const rows = useMemo(() => filterRows(data?.rows, state, q), [data, state, q]);
  const switchableIds = useMemo(() => (data?.rows || []).filter((r) => r.switchable).map((r) => r.id), [data]);
  const switchingCount = (data?.summary?.counts?.switching) || 0;
  const approvableIds = useMemo(() => (data?.rows || []).filter((r) => r.approvable).map((r) => r.id), [data]);
  const defaultsByAgent = useMemo(() => new Map((data?.defaults || []).map((d) => [String(d.agent).toLowerCase(), d])), [data]);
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
        엣지(법인 포탈)가 올린 vCenter 등록과 중앙 등록부를 id 로 나란히 봅니다. 엣지는 비밀번호 · 계정 · 지역을 올리지 않습니다. ‘일치’ 항목은 골라서 법인 관리로 전환할 수 있습니다(미리 보기 뒤 실행 · 수집은 멈추지 않음). ‘법인에만 있음’ 은 승인 대기입니다 — 지역 · 법인을 골라 승인하거나, 엣지 표의 기본값에서 자동 등록을 켭니다.
      </div>
      {err && <div style={{ marginTop: 8 }}><ErrorBox error={err} /></div>}
      {data?.isEdge && <EdgeSideView push={data.edgePush} now={now} />}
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
          {defErr && <div style={{ marginTop: 6 }}><ErrorBox error={defErr} /></div>}
          {data.defaultsUnreadable && <div style={{ marginTop: 6, fontSize: 12, color: 'var(--red)' }}>엣지 기본값 파일을 읽지 못했습니다({data.defaultsUnreadable}) — 자동 등록이 멈췄고 기본값을 바꿀 수 없습니다.</div>}
          <div className="table-wrap" style={{ marginTop: 4, overflowX: 'auto' }}>
            <STable minWidth={760}>
              <thead><tr><th>엣지</th><th>받은 때</th><th className="right">vCenter</th><th>상태</th><th>새 vCenter 등록</th><th data-nosort></th></tr></thead>
              <tbody>
                {edges.length === 0 && <tr><td colSpan={6} className="center muted" style={{ padding: 14 }}>아직 요약을 보낸 엣지가 없습니다(v3.107 이상 엣지가 5분마다 보냅니다).</td></tr>}
                {edges.map((e) => (
                  <tr key={e.agent}>
                    <td><b>{e.agent}</b></td>
                    <td data-sort={e.recvAt ?? ''}>{recvAgo(e.recvAt, now)}</td>
                    <td className="right" data-sort={e.count ?? ''}>{edgeCountText(e)}</td>
                    <td><span className={`badge ${e.unreadable ? 'red' : e.stale ? 'amber' : 'green'}`}>{edgeStatusText(e)}</span></td>
                    <td style={{ whiteSpace: 'normal', minWidth: 180 }}>{defEdit?.agent === e.agent
                      ? <DefaultEditor v={defEdit} set={setDefEdit} regions={data.regions} datacenters={data.datacenters} busy={convBusy} onSave={() => saveDefault(false)} onRemove={defaultsByAgent.has(e.agent.toLowerCase()) ? () => saveDefault(true) : null} onCancel={() => { setDefEdit(null); setDefErr(null); }} />
                      : <span className="flex gap" style={{ flexWrap: 'wrap', alignItems: 'center' }}><span className="muted" style={{ fontSize: 12 }}>{defaultText(defaultsByAgent.get(e.agent.toLowerCase()), data.datacenters)}</span>
                        <button className="logout-btn" style={{ padding: '4px 10px' }} disabled={!!data.defaultsUnreadable} title="이 엣지가 새로 등록하는 vCenter 의 지역 · 법인과 자동 등록 여부를 정합니다." onClick={() => { const d = defaultsByAgent.get(e.agent.toLowerCase()); setDefErr(null); setDefEdit({ agent: e.agent, region: d?.region || '', datacenterId: d?.datacenterId || '', auto: d?.auto === true }); }}>기본값</button></span>}</td>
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
          {approvableIds.length > 0 && (
            <div className="flex gap" style={{ flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
              <span className="muted" style={{ fontSize: 12 }}>승인 대기 {approvableIds.length}개 · 고른 것 {asel.size}개</span>
              <button className="logout-btn" style={{ padding: '6px 12px' }} disabled={convBusy} onClick={() => { setApResult(null); setAsel(asel.size === approvableIds.length ? new Set() : new Set(approvableIds)); }}>{asel.size === approvableIds.length ? '모두 풀기' : '승인 대기 모두 고르기'}</button>
              <Select className="select" style={{ flex: '0 1 140px', minWidth: 0 }} value={apRegion} onChange={(e) => setApRegion(e.target.value)} aria-label="승인할 항목의 지역">
                <option value="">지역 고르기</option>{(data.regions || []).map((x) => <option key={x} value={x}>{x}</option>)}
              </Select>
              <Select className="select" style={{ flex: '0 1 180px', minWidth: 0 }} value={apDc} onChange={(e) => setApDc(e.target.value)} aria-label="승인할 항목의 법인">
                <option value="">법인 배정 안 함</option>{(data.datacenters || []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
              <button className="login-btn" style={{ flex: 'none', padding: '6px 14px' }} disabled={convBusy || asel.size === 0 || !apRegion} title={!apRegion ? '지역을 먼저 고르세요(계정 범위 판정에 쓰입니다).' : '비밀번호 없는 법인 관리 항목으로 중앙에 등록합니다.'} onClick={approve}>{convBusy ? '처리 중…' : '법인 관리로 승인'}</button>
            </div>
          )}
          {apResult && <div className="muted" style={{ marginTop: 6, fontSize: 12, color: apResult.added?.length ? 'var(--green)' : 'var(--amber)', wordBreak: 'break-all' }}>{approveResultText(apResult)}{apResult.skipped?.length ? ` 제외: ${apResult.skipped.map((x) => `${x.id} — ${x.reason}`).join(' / ')}` : ''}{apResult.dcFailed?.length ? ` 법인 배정 실패: ${apResult.dcFailed.map((x) => `${x.id} — ${x.reason}`).join(' / ')}` : ''}</div>}
          {(switchableIds.length > 0 || switchingCount > 0) && (
            <div className="flex gap" style={{ flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
              <span className="muted" style={{ fontSize: 12 }}>중앙 직접 수집 → 법인 전환 가능 {switchableIds.length}개 · 고른 것 {ssel.size}개{switchingCount ? ` · 전환 중 ${switchingCount}개` : ''}</span>
              {switchableIds.length > 0 && <button className="logout-btn" style={{ padding: '6px 12px' }} disabled={convBusy || ssel.size === 0} onClick={() => callSwitch(true)}>법인 전환 시작 — 미리 보기</button>}
              {switchingCount > 0 && <button className="logout-btn" style={{ padding: '6px 12px' }} disabled={convBusy} title="전환 중인 항목의 엣지 수집분과 수를 지금 맞춰 봅니다(엣지 요약을 받을 때도 저절로 확인합니다)." onClick={checkSwitch}>전환 지금 확인</button>}
            </div>
          )}
          {swPreview && (
            <div className="card" style={{ marginTop: 8, padding: '10px 12px', borderColor: 'var(--blue)', minWidth: 0 }}>
              <div style={{ fontSize: 13 }}>{swPreview.plan?.length ? `${swPreview.plan.length}개의 전환을 시작합니다 — 중앙 수집은 계속하고, 한 주기 뒤 엣지 수집분의 VM · 호스트 수가 맞으면 법인 관리로 바꾸며 중앙 계정 · 비밀번호를 지웁니다. 차이가 크면 마치지 않고 사유를 보입니다.` : '시작할 수 있는 항목이 없습니다.'}</div>
              {swPreview.plan?.length > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 4, wordBreak: 'break-all' }}>대상: {swPreview.plan.map((p) => `${p.id}(${p.agent} · 지금 중앙 VM ${p.central?.vms ?? '—'} · 호스트 ${p.central?.hosts ?? '—'})`).join(', ')}</div>}
              {swPreview.skipped?.length > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 4, wordBreak: 'break-all' }}>제외: {swPreview.skipped.map((x) => `${x.id} — ${x.reason}`).join(' / ')}</div>}
              <div className="flex gap" style={{ flexWrap: 'wrap', marginTop: 8 }}>
                <button className="login-btn" style={{ flex: 'none', padding: '7px 14px' }} disabled={convBusy || !swPreview.plan?.length} onClick={() => callSwitch(false)}>{convBusy ? '시작 중…' : '전환 시작'}</button>
                <button className="logout-btn" style={{ padding: '7px 14px' }} disabled={convBusy} onClick={() => setSwPreview(null)}>취소</button>
              </div>
            </div>
          )}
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
                      : r.approvable
                        ? <input type="checkbox" checked={asel.has(r.id)} onChange={() => toggleAsel(r.id)} aria-label={`${r.id} 승인 대상으로 고르기`} />
                        : r.switchable
                          ? <input type="checkbox" checked={ssel.has(r.id)} onChange={() => toggleSsel(r.id)} aria-label={`${r.id} 법인 전환 대상으로 고르기`} />
                          : ((r.blockReason || r.approveBlock || r.switchBlock) ? <span className="muted" title={r.blockReason || r.approveBlock || r.switchBlock}>–</span> : null)}</td>
                    <td style={{ whiteSpace: 'normal', wordBreak: 'break-all', minWidth: 120, maxWidth: 220 }}><b>{r.id}</b></td>
                    <td data-sort={STATE_ORDER.indexOf(r.state)} style={{ whiteSpace: 'normal', minWidth: 130, maxWidth: 200 }}><span className={`badge ${STATE_TONE[r.state]?.color || 'gray'}`} title={STATE_TONE[r.state]?.hint}>{r.label}</span>
                      <div style={{ marginTop: 4 }}>{r.central?.managedBy === 'corp' && (confirmRev === r.id
                      ? <span className="flex gap" style={{ flexWrap: 'wrap' }}><button className="logout-btn" style={{ padding: '4px 10px' }} disabled={convBusy} onClick={() => revert(r.id)}>{convBusy ? '되돌리는 중…' : '되돌림 확인'}</button><button className="logout-btn" style={{ padding: '4px 10px' }} disabled={convBusy} onClick={() => setConfirmRev(null)}>취소</button></span>
                      : <button className="logout-btn" style={{ padding: '4px 10px' }} title="법인 관리 표지를 뗍니다. 수집은 엣지가 계속합니다(중앙 직접 수집은 계정 · 비밀번호를 다시 넣어야 합니다)." onClick={() => setConfirmRev(r.id)}>중앙 관리로 되돌림</button>)}
                      {r.state === 'corp-deleted' && (confirmGone === r.id
                        ? <span className="flex gap" style={{ flexWrap: 'wrap', marginTop: 4 }}><button className="logout-btn" style={{ padding: '4px 10px' }} disabled={convBusy} onClick={() => removeGone(r.id)}>{convBusy ? '지우는 중…' : '지우기 확인'}</button><button className="logout-btn" style={{ padding: '4px 10px' }} disabled={convBusy} onClick={() => setConfirmGone(null)}>취소</button></span>
                        : <button className="logout-btn" style={{ padding: '4px 10px', marginTop: 4 }} title="법인에서 지운 것을 확인하고 중앙 등록부에서도 지웁니다(수집 자료 표시가 멈춥니다)." onClick={() => setConfirmGone(r.id)}>확인하고 지우기</button>)}
                      {r.state === 'match' && r.blockReason && <span className="muted" style={{ fontSize: 11 }}>{r.blockReason}</span>}
                      {r.state === 'edge-only' && r.approveBlock && <span className="muted" style={{ fontSize: 11 }}>{r.approveBlock}</span>}
                      {r.state === 'both' && r.switchBlock && <span className="muted" style={{ fontSize: 11 }}>{r.switchBlock}</span>}
                      {r.state === 'switching' && <><div className="muted" style={{ fontSize: 11 }}>{switchingText(r.central?.switching, now)}</div><button className="logout-btn" style={{ padding: '4px 10px', marginTop: 4 }} disabled={convBusy} title="전환 중 표지를 떼고 전환 중 받은 엣지 인벤토리를 지웁니다(중앙 직접 수집 그대로)." onClick={() => cancelSwitch(r.id)}>전환 취소</button></>}
                      {r.state === 'edge-only' && <button className="logout-btn" style={{ padding: '4px 10px', marginTop: 4 }} disabled={convBusy} title={r.flags.includes('dismissed') ? '거절을 풀면 엣지 기본값이 자동이면 다음 요약 때 등록됩니다.' : '이 vCenter 를 중앙에 등록하지 않습니다(엣지 등록은 그대로 · 자동 등록 안 함).'} onClick={() => dismiss(r.id, r.flags.includes('dismissed'))}>{r.flags.includes('dismissed') ? '거절 풀기' : '거절'}</button>}</div></td>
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


/** 엣지 표의 자동 등록 기본값 편집(v3.109). 자동은 지역이 있어야 켤 수 있다. */
function DefaultEditor({ v, set, regions, datacenters, busy, onSave, onRemove, onCancel }) {
  return (
    <div className="flex gap" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
      <Select className="select" style={{ flex: '0 1 120px', minWidth: 0 }} value={v.region} onChange={(e) => set({ ...v, region: e.target.value })} aria-label="기본 지역">
        <option value="">지역 없음</option>{(regions || []).map((x) => <option key={x} value={x}>{x}</option>)}
      </Select>
      <Select className="select" style={{ flex: '0 1 150px', minWidth: 0 }} value={v.datacenterId} onChange={(e) => set({ ...v, datacenterId: e.target.value })} aria-label="기본 법인">
        <option value="">법인 배정 안 함</option>{(datacenters || []).map((d) => <option key={d.id} value={String(d.id).toLowerCase()}>{d.name}</option>)}
      </Select>
      <label className="flex gap" style={{ alignItems: 'center', fontSize: 12 }} title="켜면 이 엣지가 새로 등록한 vCenter 를 승인 없이 바로 법인 관리 항목으로 만듭니다."><input type="checkbox" checked={v.auto === true} disabled={!v.region} onChange={(e) => set({ ...v, auto: e.target.checked })} /> 자동 등록</label>
      <button className="login-btn" style={{ flex: 'none', padding: '4px 12px' }} disabled={busy} onClick={onSave}>저장</button>
      {onRemove && <button className="logout-btn" style={{ padding: '4px 10px' }} disabled={busy} onClick={onRemove}>지우기</button>}
      <button className="logout-btn" style={{ padding: '4px 10px' }} disabled={busy} onClick={onCancel}>취소</button>
    </div>
  );
}

/** 엣지 포탈 — 중앙에서 본 내 등록(마지막 보내기 응답). 중앙이 옛 판이면 목록이 없다(모름). */
function EdgeSideView({ push, now }) {
  const last = push?.last || null;
  const view = Array.isArray(last?.centralView) ? last.centralView : null;
  return (
    <div style={{ marginTop: 8, minWidth: 0 }}>
      <div className="muted" style={{ fontSize: 12 }}>이 포탈은 엣지(법인 포탈)입니다 — 대조 · 전환 · 승인은 중앙 포탈에서 합니다. 이 포탈의 vCenter 등록 요약(비밀번호 · 계정 없음)은 중앙으로 보내집니다.</div>
      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>마지막 보내기: {last ? `${recvAgo(last.at, now)} · ${last.ok ? '성공' : `실패 — ${last.reason || '오류'}`}` : '아직 보내지 않았습니다'}{last?.autoAdded ? ` · 중앙이 자동 등록 ${last.autoAdded}개` : ''}</div>
      {last?.ok && !view && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>중앙이 아직 3단계(v3.109) 이전이라 중앙에서 본 상태를 알 수 없습니다.</div>}
      {view && (
        <div className="table-wrap" style={{ marginTop: 6, overflowX: 'auto' }}>
          <STable minWidth={420}>
            <thead><tr><th>vCenter id</th><th>중앙에서 본 상태</th><th>지역(중앙이 정함)</th></tr></thead>
            <tbody>
              {view.length === 0 && <tr><td colSpan={3} className="center muted" style={{ padding: 12 }}>보낸 vCenter 가 없습니다.</td></tr>}
              {view.map((x) => (
                <tr key={x.id}>
                  <td style={{ wordBreak: 'break-all' }}><b>{x.id}</b></td>
                  <td><span className={`badge ${STATE_TONE[x.state]?.color || 'gray'}`}>{x.label || x.state}</span>{x.note ? <div className="muted" style={{ fontSize: 11 }}>{x.note}</div> : null}</td>
                  <td>{x.region || <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </STable>
        </div>
      )}
    </div>
  );
}

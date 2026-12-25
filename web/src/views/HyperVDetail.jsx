/**
 * views/HyperVDetail.jsx — Hyper-V 등록 하나의 상세(v3.133): 요약 · 호스트 표 · VM 표. 조회만 한다(전원 · 체크포인트 · 이동 없음).
 *
 * 데이터: GET /hyperv/:id (범위 밖 · 없는 id 는 404). 서버가 수집 주기마다 갱신하므로 30초에 한 번 읽는다(가벼운 메모리 조회).
 *  - 호스트 접속 주소는 관리자 판본에만 온다(서버가 뺀다 — `addressHidden`). 주소가 없으면 열을 그리지 않는다.
 *  - 낡은 값(stale)이면 사용률 칸을 비운다('지금 값' 이 아니다) — 수량 · 사양은 직전 값을 보인다고 머리에서 말한다.
 *  - 표는 STable(제목 클릭 정렬) + minWidth(좁은 화면에서 열이 짜부라지지 않게) · VM 표 상한은 정렬 뒤에 자르고 뺀 수를 말한다.
 * ⚠ 훅은 조기 return 위에 둔다(React #310).
 */
import React, { useState } from 'react';
import { usePolling } from '../api.js';
import { Loading, ErrorBox, SearchBox, usageColor } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import BoldText from '../components/boldText.jsx';
import { hvState, kindLabel, collectorText, agoShort, mbText, pctText, numText, uptimeText, vmMemPct, vmStateLabel } from './hypervText.js';

const VM_LIMIT = 500;
/** OS 이름에서 제조사 접두만 뗀다(열 폭 — 'Microsoft Windows Server 2022 Datacenter' 가 표를 넓힌다). 값이 없으면 '—'. */
const osShort = (os) => (os ? String(os).replace(/^Microsoft\s+/i, '') : '—');

function Pct({ v }) {
  if (v == null) return <span className="muted">—</span>;
  return <span style={{ color: usageColor(v), fontWeight: 600 }}>{v}%</span>;
}

export default function HyperVDetail({ id, corpNameOf = null, onBack }) {
  const { data, error, loading } = usePolling(`/hyperv/${encodeURIComponent(id)}`, {}, 30_000);
  const [q, setQ] = useState('');
  const back = <button className="logout-btn" onClick={onBack}>← Platform 목록</button>;
  if (loading && !data) return <Loading />;
  if (error && !data) return <><div style={{ marginBottom: 12 }}>{back}</div><ErrorBox message={error} /></>;

  const st = hvState(data);
  const s = data.summary || {};
  const hosts = Array.isArray(data.hosts) ? data.hosts : [];
  const vms = Array.isArray(data.vms) ? data.vms : [];
  const showAddr = hosts.some((h) => h.address);
  const kws = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = kws.length ? vms.filter((v) => { const hay = [v.name, v.host, v.state, ...(v.ips || [])].filter(Boolean).join(' ').toLowerCase(); return kws.every((k) => hay.includes(k)); }) : vms;
  const ago = agoShort(data.collectedAt);
  const live = st.live;

  return (
    <div data-hv-detail="">
      <div className="flex between" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 12, alignItems: 'center' }}>
        <div style={{ minWidth: 0 }}>
          <div className="flex gap" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <b style={{ fontSize: 18, wordBreak: 'break-all' }}>{data.name}</b>
            <span className="badge blue">Hyper-V</span>
            <span className={`badge ${st.tone}`}>{st.label}</span>
            {data.demo && <span className="badge gray">데모</span>}
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4, overflowWrap: 'anywhere' }}>
            {kindLabel(data.kind)}{data.cluster && data.cluster.toLowerCase() !== String(data.name || '').toLowerCase() ? ` ‘${data.cluster}’` : ''} · 법인 {(corpNameOf && corpNameOf(data.vcenterId)) || data.vcenterId} · {collectorText(data)}{ago ? ` · 수집 ${ago}` : ''}
          </div>
        </div>
        {back}
      </div>

      {error && <div className="card" style={{ marginBottom: 8, padding: '8px 12px', color: 'var(--red)', fontSize: 12 }}>일시적 갱신 오류: {String(error.message || error)} — 직전 데이터를 표시 중입니다.</div>}
      {st.text && (
        <div className="card" style={{ marginBottom: 12, padding: '10px 14px', fontSize: 13, borderColor: st.tone === 'red' ? 'var(--red)' : st.tone === 'amber' ? 'var(--amber)' : undefined }}>
          <BoldText text={st.text} />
          {st.error && <div className="muted" style={{ fontSize: 12, marginTop: 4, overflowWrap: 'anywhere' }}>사유: {st.error}</div>}
        </div>
      )}
      {(data.unlistedNodeNames || []).length > 0 && (
        <div className="card" style={{ marginBottom: 12, padding: '10px 14px', fontSize: 13, borderColor: 'var(--amber)' }}>
          클러스터가 알려 준 노드 중 이 등록에 없는 것이 있습니다 — 그 노드의 VM 은 목록에 없습니다: <b style={{ overflowWrap: 'anywhere' }}>{data.unlistedNodeNames.join(', ')}</b>
          <span className="muted"> (설정 › Hyper-V 등록·관리에서 호스트 주소를 더하세요)</span>
        </div>
      )}

      <div className="kpis" style={{ marginBottom: 16 }}>
        <div className="card kpi"><div className="label">호스트</div><div className="value">{st.showMetrics ? numText(s.hostsOk) : '—'}{st.showMetrics && s.hostsFailed ? <span className="muted" style={{ fontSize: 14 }}> / {s.hosts}</span> : null}</div><div className="meta">{!st.showMetrics ? `등록 ${numText(data.hostCount)}대 — 아직 읽지 못했습니다` : s.hostsFailed ? `못 읽은 호스트 ${s.hostsFailed}대` : `논리 프로세서 ${numText(s.lp)}`}</div></div>
        <div className="card kpi"><div className="label">VM</div><div className="value">{numText(s.vms)}</div><div className="meta">켜짐 {numText(s.vmsOn)}{st.state === 'partial' ? ' · 읽은 호스트 기준' : ''}</div></div>
        <div className="card kpi"><div className="label">할당 vCPU</div><div className="value">{numText(s.vcpu)}</div><div className="meta">켜진 VM 메모리 {s.memAssignedGB == null ? '—' : `${s.memAssignedGB} GB`}</div></div>
        <div className="card kpi"><div className="label">호스트 CPU</div><div className="value">{live ? pctText(s.cpuPct) : '—'}</div><div className="meta">{live ? '하이퍼바이저 논리 프로세서 기준' : '지금 값 없음'}</div></div>
        <div className="card kpi"><div className="label">호스트 메모리</div><div className="value">{live ? pctText(s.memPct) : '—'}</div><div className="meta">{live && s.memUsedGB != null ? `${s.memUsedGB} / ${s.memTotalGB} GB` : `전체 ${s.memTotalGB == null ? '—' : `${s.memTotalGB} GB`}`}</div></div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ marginBottom: 8 }}><b>호스트</b> <span className="muted" style={{ fontSize: 12 }}>{hosts.length}대{data.addressHidden ? ' · 접속 주소는 관리자에게만 보입니다' : ''}</span></div>
        {hosts.length === 0 ? <div className="muted" style={{ padding: '12px 0' }}>읽은 호스트가 없습니다.</div> : (
          <>
          {/* 못 읽은 호스트의 사유는 표 밖에 적는다 — 상태 칸에 넣으면 그 칸이 좁아져 글이 세로로 길어지고 표가 1440px 에서도 가로로 넘쳤다(Chromium 판독). */}
          {hosts.filter((h) => !h.ok).map((h, i) => (
            <div key={`e${i}`} className="muted" data-hv-host-error="" style={{ fontSize: 12, margin: '0 0 6px', overflowWrap: 'anywhere', color: 'var(--red)' }}>
              ✕ {h.address || h.name || `호스트 ${i + 1}`} — {h.error || '읽지 못했습니다'}
            </div>
          ))}
          <STable className="v3-table" minWidth={880}>
            <thead><tr><th>호스트</th><th>상태</th><th>모델</th><th>시리얼</th><th>OS</th><th title="논리 프로세서 수">LP</th><th>메모리</th><th>CPU</th><th>메모리 사용</th><th>VM</th><th>가동</th></tr></thead>
            <tbody>
              {hosts.map((h, i) => {
                const memPct = live && h.memTotalMB > 0 && h.memFreeMB != null && h.memFreeMB <= h.memTotalMB ? Math.round(((h.memTotalMB - h.memFreeMB) / h.memTotalMB) * 1000) / 10 : null;
                return (
                  <tr key={h.address || h.name || i}>
                    {/* 접속 주소(관리자 판본에만 온다)는 이름 아래 한 줄로 — 열을 따로 두면 12열이 돼 1440px 에서 끝 열이 가로 스크롤 뒤로 숨었다(Chromium 판독) */}
                    <td data-sort={h.name || ''}><b>{h.name || '—'}</b>{showAddr && h.address ? <div className="muted" style={{ fontSize: 11 }}>{h.address}</div> : null}</td>
                    <td data-sort={h.ok ? 1 : 0} title={h.ok ? (h.notes || []).join('\n') : h.error}>{h.ok ? <span className="badge green">읽음</span> : <span className="badge red" style={{ whiteSpace: 'nowrap' }}>못 읽음</span>}</td>
                    <td className="muted">{h.model || '—'}</td>
                    <td className="muted">{h.serial || '—'}</td>
                    <td className="muted">{osShort(h.os)}</td>
                    <td data-sort={h.lp ?? ''}>{numText(h.lp)}</td>
                    <td data-sort={h.memTotalMB ?? ''}>{mbText(h.memTotalMB)}</td>
                    <td data-sort={live ? (h.cpuPct ?? '') : ''}><Pct v={live ? h.cpuPct : null} /></td>
                    <td data-sort={memPct ?? ''}><Pct v={memPct} /></td>
                    <td data-sort={h.vmCount ?? ''}>{numText(h.vmCount)}</td>
                    <td data-sort={h.uptimeSec > 0 ? h.uptimeSec : ''} className="muted">{uptimeText(h.uptimeSec)}</td>
                  </tr>
                );
              })}
            </tbody>
          </STable>
          </>
        )}
      </div>

      <div className="card">
        <div className="flex between" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 8, alignItems: 'center' }}>
          <div><b>VM</b> <span className="muted" style={{ fontSize: 12 }}>
            {kws.length ? `${shown.length} / ${vms.length}대` : `${vms.length}대`}
            {shown.length > VM_LIMIT ? ` · 앞 ${VM_LIMIT}대만 표시(정렬한 뒤 자릅니다 — 검색으로 좁히세요)` : ''}
            {data.vmsOmitted ? ` · 상한으로 ${data.vmsOmitted}대는 받지 못했습니다` : ''}
          </span></div>
          <SearchBox className="input" style={{ maxWidth: 240, minWidth: 160 }} value={q} onChange={setQ} placeholder="VM 이름 · 호스트 · IP" />
        </div>
        {vms.length === 0 ? <div className="muted" style={{ padding: '12px 0' }}>{st.showMetrics ? 'VM 이 없습니다.' : '읽은 VM 이 없습니다.'}</div> : (
          <STable className="v3-table" minWidth={1040} limit={VM_LIMIT}>
            <thead><tr><th>VM 이름</th><th>상태</th><th>호스트</th><th>vCPU</th><th>CPU</th><th>메모리</th><th>메모리 사용</th><th>디스크</th><th>IP</th><th>체크포인트</th><th>세대</th><th>가동</th></tr></thead>
            <tbody>
              {shown.map((v) => {
                const mp = live ? vmMemPct(v) : null;
                const memMB = v.powered === true && v.memAssignedMB > 0 ? v.memAssignedMB : v.memStartupMB;
                return (
                  <tr key={v.id}>
                    <td><b>{v.name || '—'}</b>{v.dynamicMemory === true && <span className="badge gray" style={{ marginLeft: 6, fontSize: 10 }} title="동적 메모리 — 할당이 수요에 따라 바뀝니다">동적</span>}</td>
                    <td data-sort={v.state || ''}>{v.powered === true ? <span className="badge green">{vmStateLabel(v.state)}</span> : <span className="badge gray">{vmStateLabel(v.state)}</span>}</td>
                    <td className="muted">{v.host || '—'}</td>
                    <td data-sort={v.cpuCount ?? ''}>{numText(v.cpuCount)}</td>
                    <td data-sort={live ? (v.cpuPct ?? '') : ''}><Pct v={live ? v.cpuPct : null} /></td>
                    <td data-sort={memMB ?? ''}>{mbText(memMB)}</td>
                    <td data-sort={mp ?? ''}><Pct v={mp} /></td>
                    <td data-sort={v.diskGB ?? ''}>{v.diskGB == null ? '—' : `${v.diskGB} GB`}</td>
                    <td className="muted">{(v.ips || [])[0] || '—'}{(v.ips || []).length > 1 ? ` 외 ${v.ips.length - 1}` : ''}</td>
                    <td data-sort={v.checkpoints ?? ''}>{numText(v.checkpoints)}</td>
                    <td data-sort={v.generation ?? ''} className="muted">{numText(v.generation)}</td>
                    <td data-sort={v.powered === true && v.uptimeSec > 0 ? v.uptimeSec : ''} className="muted">{v.powered === true ? uptimeText(v.uptimeSec) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </STable>
        )}
        <div className="muted" style={{ fontSize: 11, marginTop: 8, lineHeight: 1.6 }}>
          CPU 는 Hyper-V 가 보고한 VM 프로세서 사용률, 메모리 사용은 수요 ÷ 할당입니다(게스트가 수요를 보고하지 않으면 비웁니다). 꺼진 VM 의 메모리는 시작 메모리입니다.
        </div>
      </div>
    </div>
  );
}

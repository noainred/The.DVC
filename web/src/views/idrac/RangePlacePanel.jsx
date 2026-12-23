import React, { useState } from 'react';
import { postJson } from '../../api.js';
import { ErrorBox } from '../../components/ui.jsx';
import Select from '../../components/Select.jsx';
import { sitesOfCorp } from '../deviceSiteText.js';
import { rangesText } from './edgeRangeText.js';

/**
 * 엣지가 등록한 대역의 승인(v3.126 — iDRAC 법인 전환 5-3 · 결정 I3) — 법인과 데이터센터를 정한다. 이미 승인한 대역이면 법인을 고친다.
 *   row = 대조 행(GET /admin/idrac-edge-ranges) · 엣지에 정해 둔 법인이 있으면 그 가운데서만 고른다(서버도 같은 판정).
 */
export default function RangePlacePanel({ row, sites = null, datacenters = [], onClose, onDone }) {
  const edge = row.edge[0]; const cur = row.central;
  const allowed = (row.corps || []).map((c) => String(c).toLowerCase());
  const corps = datacenters.filter((d) => !allowed.length || allowed.includes(String(d.id).toLowerCase()));
  const [corp, setCorp] = useState(cur?.datacenterId || (corps.length === 1 ? corps[0].id : ''));
  const [site, setSite] = useState(row.site?.id || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const opts = sitesOfCorp(sites, corp);
  const go = () => {
    setBusy(true); setErr(null);
    postJson('/admin/idrac-edge-ranges/approve', { agent: edge.agent, rangeId: edge.id, datacenterId: corp, ...(sites ? { siteId: opts.some((s) => s.id === site) ? site : '' } : {}) })
      .then((r) => { if (!r || r.ok !== true) throw new Error(r?.reason || '저장하지 못했습니다.'); onDone(`${r.name} — ${r.created ? '법인 관리 대역으로 승인했습니다. 이 대역에서 찾은 서버는 바로 이 법인으로 보입니다' : '법인을 고쳤습니다'}${r.siteFailed ? `. 데이터센터는 저장하지 못했습니다(${r.siteFailed})` : ''}.`); })
      .catch((e) => setErr(e)).finally(() => setBusy(false));
  };
  return (
    <div className="card" style={{ marginBottom: 10, padding: '12px 14px', background: 'rgba(96,165,250,.06)', minWidth: 0 }}>
      <div className="flex between wrap gap" style={{ alignItems: 'center' }}>
        <b style={{ fontSize: 13 }}>{cur ? '대역의 법인 고침' : '엣지가 등록한 대역 승인'}</b>
        <button className="logout-btn" style={{ padding: '5px 10px', fontSize: 12 }} disabled={busy} onClick={onClose}>닫기</button>
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 4, overflowWrap: 'anywhere' }}>
        담당 엣지 <b>{edge.agent}</b>{edge.service ? ` · ${edge.service}` : ''} · {rangesText(edge.ranges, 4, edge.rangeCount)} · 주소 {edge.ips}개.
        {allowed.length > 1 ? ' 이 엣지에는 법인이 둘 이상 정해져 있어 그 가운데서 고릅니다.' : ''} 계정은 법인 포탈(엣지)에만 있고 중앙에는 오지 않습니다.
      </div>
      <div className="flex gap wrap" style={{ alignItems: 'flex-end', marginTop: 8 }}>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <label className="muted" style={{ fontSize: 11.5 }}>법인(DataCenter) *</label>
          <Select className="input" style={{ width: '100%', padding: '8px 10px' }} value={corp} onChange={(e) => { setCorp(e.target.value); setSite(''); }}>
            <option value="">(선택)</option>
            {corps.map((d) => <option key={d.id} value={d.id}>{d.name || d.id}</option>)}
          </Select>
        </div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <label className="muted" style={{ fontSize: 11.5 }}>데이터센터</label>
          <Select className="input" style={{ width: '100%', padding: '8px 10px' }} value={opts.some((s) => s.id === site) ? site : ''} disabled={!corp || !sites} onChange={(e) => setSite(e.target.value)}>
            <option value="">(미지정)</option>
            {opts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </div>
        <button className="login-btn" style={{ flex: 'none', padding: '9px 18px' }} disabled={busy || !corp} onClick={go}>{busy ? '저장 중…' : cur ? '법인 고침' : '승인'}</button>
      </div>
      {!sites && <div style={{ fontSize: 12, marginTop: 6, color: 'var(--amber)' }}>데이터센터 목록을 읽지 못했습니다 — 법인만 정하고 나중에 고를 수 있습니다.</div>}
      {err && <div style={{ marginTop: 8 }}><ErrorBox error={err} /></div>}
    </div>
  );
}

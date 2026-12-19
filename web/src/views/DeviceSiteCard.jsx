import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, putJson } from '../api.js';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import { dirtyEntries, deviceSiteRows, deviceSiteSaveText, sitesByCorp } from './deviceSiteText.js';

/**
 * 결정 D4 2단계(2026-12-19): 장비(스토리지 · SAN 스위치 · PDU) → 물리 데이터센터(랙 실장도 사이트) 연결.
 *   장비의 법인은 그 등록 화면에서 정한 법인(datacenterId)이고, 그 법인의 데이터센터만 고를 수 있다(서버가 다시 판정).
 *   서버: GET /admin/datacenters/device-sites · PUT /admin/datacenters/device-site-assign.
 * @param {{ dcs: {id:string,name?:string}[] }} props 법인 목록(이름 표시용)
 */
export default function DeviceSiteCard({ dcs = [] }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [dirty, setDirty] = useState({});   // key → siteId(저장 전)
  const [kind, setKind] = useState('all');
  const [corp, setCorp] = useState('all');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const seq = useRef(0);
  const load = () => {
    const my = ++seq.current;
    return fetchJson('/admin/datacenters/device-sites')
      .then((d) => { if (my === seq.current) { setData(d); setErr(null); } })
      .catch((e) => { if (my === seq.current) { setData(null); setErr(e?.message || '조회 실패'); } });
  };
  useEffect(() => { load(); }, []);

  const corpName = useMemo(() => Object.fromEntries(dcs.map((d) => [String(d.id).toLowerCase(), d.name || d.id])), [dcs]);
  const rows = useMemo(() => deviceSiteRows(data, { kind, corp, q }), [data, kind, corp, q]);
  const corps = useMemo(() => [...new Set((data?.devices || []).map((d) => d.corp).filter(Boolean))].sort(), [data]);
  const dirtyList = dirtyEntries(dirty, data);   // '연결이 풀림' 을 '(미지정)' 으로 고르면 저장값을 지운다(반증 2)
  const valueOf = (key) => (key in dirty ? dirty[key] : (data?.siteAssign?.[key] || ''));
  const siteIndex = useMemo(() => sitesByCorp(data?.sites), [data]);   // 법인 → 사이트 목록 한 번만(반증 6 — 행마다 거르지 않는다)
  const siteName = useMemo(() => new Map((data?.sites || []).map((x) => [x.id, x.name])), [data]);
  const corpSites = corp !== 'all' ? (siteIndex.get(String(corp).toLowerCase()) || []) : [];

  const save = async () => {
    setBusy(true);
    const entries = dirtyList.map(([key, siteId]) => { const i = key.indexOf(':'); return { kind: key.slice(0, i), id: key.slice(i + 1), siteId }; });
    const r = await putJson('/admin/datacenters/device-site-assign', { entries }).catch((e) => ({ ok: false, reason: e?.message || '저장 실패' }));
    setBusy(false);
    setMsg({ ok: !!r.ok, text: deviceSiteSaveText(r) });
    if (r.ok) { setDirty({}); await load(); }
  };
  const applyAll = (siteId) => setDirty((d) => { const n = { ...d }; for (const r of rows) if (String(r.corp).toLowerCase() === String(corp).toLowerCase()) n[r.key] = siteId; return n; });

  return (
    <div style={{ marginTop: 26 }}>
      <div className="flex between wrap gap" style={{ alignItems: 'center', margin: '6px 0' }}>
        <b style={{ fontSize: 14 }}>장비 → 데이터센터(물리) <span className="muted" style={{ fontWeight: 400 }}>· 스토리지 · SAN 스위치 · PDU{data ? ` · ${data.devices?.length || 0}대` : ''}</span></b>
        <button className="login-btn" style={{ flex: 'none', padding: '8px 14px', opacity: dirtyList.length ? 1 : 0.5 }} disabled={busy || !dirtyList.length || !data} onClick={save}>장비 연결 저장{dirtyList.length ? ` (${dirtyList.length})` : ''}</button>
      </div>
      {err && <div style={{ fontSize: 12, color: 'var(--amber, #f59e0b)', margin: '6px 0' }}>장비 · 데이터센터 목록을 읽지 못했습니다({err}) — 연결을 바꿀 수 없습니다.</div>}
      {(data?.unreadable || []).length > 0 && <div style={{ fontSize: 12, color: 'var(--amber, #f59e0b)', margin: '6px 0' }}>등록부를 읽지 못한 종류: {data.unreadable.map((u) => u.label).join(', ')} — 이 종류의 장비는 목록에 없습니다(0대라는 뜻이 아닙니다).</div>}
      {msg && <div style={{ fontSize: 12, color: msg.ok ? 'var(--green)' : 'var(--red)', margin: '6px 0' }}>{msg.text}</div>}
      {data && (
        <>
          <div className="flex gap" style={{ flexWrap: 'wrap', alignItems: 'center', margin: '6px 0' }}>
            <Select className="select" aria-label="장비 종류" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="all">모든 종류</option>
              <option value="storage">스토리지</option>
              <option value="sanswitch">SAN 스위치</option>
              <option value="pdu">PDU</option>
            </Select>
            <Select className="select" aria-label="법인" value={corp} onChange={(e) => setCorp(e.target.value)}>
              <option value="all">모든 법인</option>
              {corps.map((c) => <option key={c} value={c}>{corpName[String(c).toLowerCase()] || c}</option>)}
              <option value="">(법인 미지정)</option>
            </Select>
            <input className="input" style={{ width: 200, minWidth: 0 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름 · 주소 찾기" />
            {corp && corp !== 'all' && corpSites.length > 0 && (
              <Select className="select" aria-label="보이는 장비 모두에 지정" value="" onChange={(e) => { if (e.target.value !== '__none') applyAll(e.target.value === '__clear' ? '' : e.target.value); }}>
                <option value="__none">보이는 장비 모두에 지정…</option>
                {corpSites.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                <option value="__clear">(모두 해제)</option>
              </Select>
            )}
          </div>
          <div className="table-wrap">
            <STable minWidth={640}>
              <thead><tr><th>종류</th><th>이름</th><th>주소</th><th>법인</th><th>데이터센터(물리)</th></tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={5} className="center muted" style={{ padding: 20 }}>{(data.devices || []).length ? '조건에 맞는 장비가 없습니다.' : '등록된 스토리지 · SAN 스위치 · PDU 가 없습니다.'}</td></tr>}
                {rows.map((r) => {
                  const mine = siteIndex.get(String(r.corp || '').toLowerCase()) || [];
                  const v = valueOf(r.key);
                  const changed = (data.siteAssign?.[r.key] || '') !== v || (r.key in dirty && !v && data.stale?.[r.key] != null);
                  return (
                    <tr key={r.key} style={changed ? { background: 'rgba(56,189,248,.08)' } : undefined}>
                      <td>{r.kindLabel}</td>
                      <td><b>{r.name}</b></td>
                      <td className="muted">{r.host || '—'}</td>
                      <td>{r.corp ? (corpName[String(r.corp).toLowerCase()] || r.corp) : <span className="muted">미지정</span>}</td>
                      <td data-sort={siteName.get(v) || ''}>
                        {!r.corp ? <span className="muted" style={{ fontSize: 12 }}>등록 화면에서 법인을 먼저 지정</span> : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
                            <Select className="select" aria-label={`${r.name} 데이터센터`} value={v} onChange={(e) => setDirty((d) => ({ ...d, [r.key]: e.target.value }))} style={{ minWidth: 180 }} disabled={mine.length === 0}>
                              <option value="">{mine.length ? '(미지정)' : '(이 법인의 데이터센터 없음)'}</option>
                              {mine.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                            </Select>
                            {data.stale?.[r.key] && !v && !(r.key in dirty) ? <span className="badge amber" style={{ fontSize: 11 }} title="저장된 데이터센터가 지워졌거나 장비의 법인이 바뀌었습니다">연결이 풀림</span> : null}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </STable>
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            장비의 법인은 각 등록 화면(스토리지 모니터링 · SAN 스위치 · PDU)에서 정한 법인입니다. 그 법인의 데이터센터만 고를 수 있습니다. 장비의 법인을 바꾸거나 데이터센터가 지워지면 '연결이 풀림' 으로 보이고(법인이 돌아오면 다시 이어집니다), '(미지정)' 을 골라 저장하면 지워집니다.
          </div>
        </>
      )}
    </div>
  );
}

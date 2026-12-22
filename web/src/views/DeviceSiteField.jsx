// 결정 D4 · 발견 D5(12-22 '권고대로'): 등록 폼에서 바로 데이터센터(물리 — 랙 실장도 사이트)를 고른다.
//   설계(구조 제안서 '등록 프로세스' — 법인 › 데이터센터 › 장비)는 장비를 등록할 때 데이터센터를 함께 정한다. 예전에는 등록 뒤
//   설정 › 데이터센터 › '장비 → 데이터센터 연결' 카드에서 따로 골라야 했다(그 카드는 그대로 — 여러 대를 한꺼번에 고칠 때).
//   저장은 같은 서버 경로 하나(PUT /admin/datacenters/device-site-assign — 법인 대조 · 감사 줄 · 503 이 그쪽에 있다). 장비 저장이 끝난 뒤
//   돌려받은 id 로 부른다(saveDeviceSiteAfter — deviceSiteText.js). 고르지 않았으면(null) 부르지 않는다 — 옛 연결을 건드리지 않는다.
import React, { useEffect, useState } from 'react';
import { fetchJson } from '../api.js';
import Select from '../components/Select.jsx';
import { sitesOfCorp } from './deviceSiteText.js';

/**
 * @param {{ kind:'storage'|'sanswitch'|'pdu', deviceId?:string, corp?:string, value:(string|null), onChange:(v:string|null)=>void, className?:string }} p
 *   value null = 손대지 않음(저장된 연결을 보이기만) · '' = 미지정으로 · 그 밖 = 사이트 id.
 */
export default function DeviceSiteField({ kind, deviceId, corp, value, onChange, className = 'select', style }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    let live = true;
    fetchJson('/admin/datacenters/device-sites')
      .then((d) => { if (live) setData(d); })
      .catch((e) => { if (live) setErr(e?.status === 403 ? { denied: true } : { text: e?.message || '사유 미상' }); });
    return () => { live = false; };
  }, []);
  const key = deviceId ? `${kind}:${deviceId}` : '';
  const saved = (key && data?.siteAssign?.[key]) || '';
  const opts = sitesOfCorp(data?.sites, corp);
  const shown = value ?? saved;
  // 법인을 바꿔 고른 사이트가 그 법인 것이 아니게 되면 '미지정' 으로 돌린다(서버도 다른 법인 사이트는 건너뛴다 — corpMismatch).
  useEffect(() => {
    if (!data || data.isEdge || value == null || value === '') return;
    if (!opts.some((s) => s.id === value)) onChange('');
  }, [data, corp, value]);   // eslint-disable-line react-hooks/exhaustive-deps

  // 권한 거부는 '읽기 실패' 가 아니다(반증 3) — 그 계정은 설정 화면에서도 못 하므로 그쪽으로 보내지 않는다.
  if (err?.denied) return <span className="muted" style={{ fontSize: 12 }}>이 계정은 데이터센터 연결을 다룰 권한이 없습니다(전체 범위 관리자만).</span>;
  if (err) return <span className="muted" style={{ fontSize: 12 }}>데이터센터 목록을 읽지 못했습니다({err.text}) — 등록 뒤 설정 › 데이터센터에서 연결하세요.</span>;
  if (!data) return <span className="muted" style={{ fontSize: 12 }}>데이터센터 목록 읽는 중…</span>;
  // 엣지 포탈의 연결 저장값은 중앙으로 가지 않는다(반증 2) — 귀속은 중앙이 주인이라 여기서 고르지 않는다.
  if (data.isEdge) return <span className="muted" style={{ fontSize: 12 }}>데이터센터 연결은 중앙 포탈에서 정합니다.</span>;
  if (!corp) return <span className="muted" style={{ fontSize: 12 }}>법인을 먼저 고르세요(데이터센터는 법인 안에 있습니다).</span>;
  const staleSaved = key && value == null && data?.stale?.[key] != null;
  return (
    <>
      <Select className={className} style={style} value={opts.some((s) => s.id === shown) ? shown : ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">(미지정)</option>
        {opts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </Select>
      {opts.length === 0 && <span className="muted" style={{ fontSize: 12 }}> 이 법인에 데이터센터가 없습니다(랙 실장도에서 사이트를 먼저 만드세요).</span>}
      {staleSaved && <span style={{ fontSize: 12, color: 'var(--amber)' }}> 저장된 연결이 풀려 있습니다(법인이 바뀜) — 다시 고르세요.</span>}
    </>
  );
}

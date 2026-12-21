import React, { useEffect, useState } from 'react';
import { fetchJson, postJson, putJson, delJson } from '../api.js';
import { Loading, ErrorBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import { loadErrorText } from './loadErrorText.js'; // 결정(56~75 남긴 것) 73 ①: 등록부 파일을 못 읽은 동안의 표지
import { demoOmitNote } from './demoOmitText.js';   // 보안 잔여 11-27 G7 반증 6회차: 데모 계정 판본에서 비운 법인 메모 안내
import DeviceSiteCard from './DeviceSiteCard.jsx';   // 결정 D4 2단계: 장비(스토리지 · SAN · PDU) → 데이터센터(물리)

/**
 * DataCenter(법인) 관리 — vCenter의 상위 개념.
 *  1) DataCenter 종류를 사전 정의(추가/수정/삭제)
 *  2) 각 vCenter를 어느 DataCenter에 둘지 할당
 * 법인 안의 물리 서버는 'iDRAC 서버 등록 › 법인별 iDRAC 장비 스캔'에서 수집한다.
 */
export default function DatacenterAdmin() {
  const [dcs, setDcs] = useState(null);      // [{id,name,region,note}]
  const [assign, setAssign] = useState({});  // { vcenterId: datacenterId }
  const [vcs, setVcs] = useState([]);        // [{id,name}]
  const [vcErr, setVcErr] = useState(null);  // v2.630 WEB2630-06: vCenter 목록 조회 실패(개수를 0 으로 보이지 않는다)
  const [err, setErr] = useState(null);
  const [loadError, setLoadError] = useState(null);   // 73 ①: 서버가 datacenters.json 을 못 읽었으면 { reason, readError }
  const [demoNote, setDemoNote] = useState(null);     // 보안 잔여 11-27 G7 반증 6회차: 데모 계정 판본은 법인 메모를 비운다(뺀 수 안내)
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(null);    // { id, name, region, note, isNew } | null
  const [dirty, setDirty] = useState({});    // 변경된 vcenterId -> datacenterId (저장 전)
  const [sort, setSort] = useState({ key: 'name', dir: 'asc' }); // 기본: 이름 오름차순(자동정렬)
  // 결정 D4(법인 · 데이터센터 단계 분리): 물리 데이터센터 = 랙 실장도 원장의 사이트. 조회 실패(범위 계정 403 · 원장 503)는 따로 들고 저장을 막는다.
  const [sites, setSites] = useState(null);       // { sites:[{id,corpId,name}], siteAssign:{vc:site}, stale:{vc:site} }
  const [sitesErr, setSitesErr] = useState(null);
  const [siteDirty, setSiteDirty] = useState({}); // vcenterId -> siteId(저장 전)

  const loadDcs = () => fetchJson('/admin/datacenters').then((d) => { setDcs(d.datacenters || []); setAssign(d.assign || {}); setLoadError(d.loadError || null); setDemoNote([demoOmitNote(d, 'notes'), demoOmitNote(d, 'regions')].filter(Boolean).join(' ') || null); setErr(null); }).catch((e) => setErr(e.message));
  const loadSites = () => fetchJson('/admin/datacenters/sites').then((d) => { setSites(d); setSitesErr(null); }).catch((e) => { setSites(null); setSitesErr(e?.message || '조회 실패'); });
  useEffect(() => {
    loadDcs();
    loadSites();
    fetchJson('/admin/vcenters').then((d) => { setVcs(d.vcenters || d || []); setVcErr(null); })
      .catch(() => fetchJson('/vcenters').then((d) => { setVcs(d || []); setVcErr(null); })
        .catch((e) => setVcErr(e?.message || String(e || '조회 실패'))));
  }, []);

  const flash = (ok, text) => { setMsg({ ok, text }); setTimeout(() => setMsg(null), 4000); };

  const saveDc = async () => {
    if (!form) return;
    setBusy(true);
    const body = { name: form.name, region: form.region, note: form.note };
    const r = form.isNew
      ? await postJson('/admin/datacenters', { id: form.id, ...body }).catch((e) => ({ ok: false, reason: e.message }))
      : await putJson(`/admin/datacenters/${encodeURIComponent(form.id)}`, body).catch((e) => ({ ok: false, reason: e.message }));
    setBusy(false);
    if (r.ok) { setForm(null); await loadDcs(); flash(true, form.isNew ? `DataCenter '${form.id}' 추가됨` : `'${form.id}' 수정됨`); }
    else flash(false, r.reason || '저장 실패');
  };

  const delDc = async (id) => {
    if (!window.confirm(`DataCenter '${id}'를 삭제할까요? 이 DataCenter에 할당된 vCenter는 '미지정'으로 돌아갑니다.`)) return;
    setBusy(true);
    const r = await delJson(`/admin/datacenters/${encodeURIComponent(id)}`).catch((e) => ({ ok: false, reason: e.message }));
    setBusy(false);
    if (r.ok) { await loadDcs(); flash(true, `'${id}' 삭제됨`); } else flash(false, r.reason || '삭제 실패');
  };

  const setVcDc = (vcId, dcId) => setDirty((d) => ({ ...d, [vcId]: dcId }));
  const curDc = (vcId) => (vcId in dirty ? dirty[vcId] : (assign[vcId] || ''));
  const dirtyCount = Object.keys(dirty).filter((vc) => (dirty[vc] || '') !== (assign[vc] || '')).length;

  const saveAssign = async () => {
    const entries = Object.keys(dirty).filter((vc) => (dirty[vc] || '') !== (assign[vc] || '')).map((vc) => [vc, dirty[vc] || '']);
    if (!entries.length) return;
    setBusy(true);
    const r = await putJson('/admin/datacenters/assign', { entries }).catch((e) => ({ ok: false, reason: e.message }));
    setBusy(false);
    if (r.ok) {
      // D4 반증 2: 법인이 바뀐 vCenter 는 서버가 데이터센터 연결을 지웠다 — 목록을 다시 읽고 그 vCenter 의 고르던 값도 버린다.
      const moved = new Set(entries.map(([vc]) => vc));
      setDirty({}); setSiteDirty((d) => Object.fromEntries(Object.entries(d).filter(([vc]) => !moved.has(vc))));
      await Promise.all([loadDcs(), loadSites()]);
      flash(true, `vCenter 할당 ${r.changed}건 저장됨`);
    }
    else flash(false, r.reason || '저장 실패');
  };

  const curSite = (vcId) => (vcId in siteDirty ? siteDirty[vcId] : (sites?.siteAssign?.[vcId] || ''));
  // 반증(D4 2단계) 2: '연결이 풀림'(stale) 항목에서 '(미지정)' 을 고르면 저장 대상이다 — 화면 값('')과 유효값('')이 같아도 저장값은 남아 있어 법인이 돌아오면 되살아났다.
  const siteDirtyList = Object.keys(siteDirty).filter((vc) => (siteDirty[vc] || '') !== (sites?.siteAssign?.[vc] || '') || (!siteDirty[vc] && sites?.stale?.[vc] != null));
  const saveSites = async () => {
    if (!siteDirtyList.length) return;
    setBusy(true);
    const r = await putJson('/admin/datacenters/site-assign', { entries: siteDirtyList.map((vc) => ({ vcenterId: vc, siteId: siteDirty[vc] || '' })) }).catch((e) => ({ ok: false, reason: e.message }));
    setBusy(false);
    if (r.ok) {
      setSiteDirty({}); await loadSites();
      const skipped = (r.corpMismatch || 0) + (r.noCorp || 0) + (r.unknownSite || 0) + (r.malformed || 0);
      flash(!skipped, `데이터센터 연결 ${r.changed}건 저장됨${skipped ? ` · ${skipped}건은 법인이 맞지 않거나 데이터센터가 없어 건너뜀` : ''}`);
    } else flash(false, r.reason || '저장 실패');
  };

  if (err) return <ErrorBox message={err} />;
  if (!dcs) return <Loading />;

  const dcName = new Map(dcs.map((d) => [d.id, d.name || d.id]));
  const countByDc = {};
  for (const vc of vcs) { const dc = curDc(vc.id); if (dc) countByDc[dc] = (countByDc[dc] || 0) + 1; }

  // 정렬(자동: 기본 이름순 / 수동: 헤더 클릭). 한글·숫자 자연 정렬.
  const toggleSort = (key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc' }));
  const arrow = (key) => (sort.key === key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '');
  const sortVal = (d, key) => (key === 'count' ? (countByDc[d.id] || 0) : String(d[key] || '').toLowerCase());
  const sortedDcs = [...dcs].sort((a, a2) => {
    const va = sortVal(a, sort.key); const vb = sortVal(a2, sort.key);
    let c;
    if (sort.key === 'count') c = va - vb;
    else c = String(va).localeCompare(String(vb), 'ko', { numeric: true });
    return sort.dir === 'asc' ? c : -c;
  });
  const Th = ({ k, label, cls }) => (
    <th className={cls} onClick={() => toggleSort(k)} style={{ cursor: 'pointer', userSelect: 'none' }} title="클릭하여 정렬">{label}{arrow(k)}</th>
  );

  return (
    <>
      <div className="section-title" style={{ marginTop: 0 }}>🏢 DataCenter(법인) 관리</div>
      <div className="muted" style={{ fontSize: 13, marginBottom: 14, lineHeight: 1.7 }}>
        <b>DataCenter = 법인</b>이고 <b>vCenter는 DataCenter에 속합니다</b>. 여기서 DataCenter 종류를 사전 정의하고, 각 vCenter를 DataCenter에 할당하세요.
        법인 안의 물리 서버 정보는 <b>iDRAC 서버 등록 › 법인별 iDRAC 장비 스캔</b>에서 수집합니다.
      </div>
      {msg && <div className="card" style={{ padding: '8px 12px', marginBottom: 12, borderLeft: `3px solid var(--${msg.ok ? 'green' : 'red'})`, fontSize: 13 }}>{msg.ok ? '✓' : '⚠'} {msg.text}</div>}
      {demoNote && <div className="muted" data-demo-omit="" style={{ fontSize: 12, marginBottom: 12 }}>{demoNote}</div>}
      {loadError && <div className="banner" style={{ marginBottom: 12 }}>⚠ {loadErrorText('DataCenter(법인) 목록 · 할당(datacenters.json)', loadError, '그동안 법인 목록과 할당이 비어 보입니다.')}</div>}
      {vcErr && <div className="banner" style={{ marginBottom: 12 }}>⚠ vCenter 목록을 읽지 못했습니다({vcErr}) — 법인별 vCenter 수는 ‘—’ 로 두었고 할당 표는 비어 있습니다. 새로고침으로 다시 시도하세요.</div>}

      {/* 1) DataCenter 종류 정의 */}
      <div className="flex between wrap gap" style={{ alignItems: 'center', margin: '6px 0' }}>
        <b style={{ fontSize: 14 }}>DataCenter 종류 <span className="muted" style={{ fontWeight: 400 }}>· {dcs.length}개</span></b>
        <button className="login-btn" style={{ flex: 'none', padding: '8px 14px' }} onClick={() => setForm({ id: '', name: '', region: '', note: '', isNew: true })}>+ DataCenter 추가</button>
      </div>
      {form && (
        <div className="card" style={{ padding: 14, marginBottom: 12 }}>
          <b style={{ fontSize: 13 }}>{form.isNew ? 'DataCenter 추가' : `DataCenter 수정 — ${form.id}`}</b>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, marginTop: 10 }}>
            <label style={{ fontSize: 12 }}>ID(영문/숫자) *<input className="input" value={form.id} disabled={!form.isNew} onChange={(e) => setForm((f) => ({ ...f, id: e.target.value }))} placeholder="예: seoul-dc1" /></label>
            <label style={{ fontSize: 12 }}>표시 이름 *<input className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="예: 서울 IDC" /></label>
            <label style={{ fontSize: 12 }}>리전<input className="input" value={form.region} onChange={(e) => setForm((f) => ({ ...f, region: e.target.value }))} placeholder="예: KR" /></label>
            <label style={{ fontSize: 12 }}>메모<input className="input" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder="비고(선택)" /></label>
          </div>
          <div className="flex gap" style={{ marginTop: 10 }}>
            <button className="login-btn" style={{ flex: 'none', padding: '8px 16px' }} disabled={busy} onClick={saveDc}>저장</button>
            <button className="logout-btn" style={{ padding: '8px 14px' }} onClick={() => setForm(null)}>닫기</button>
          </div>
        </div>
      )}
      <div className="table-wrap" style={{ marginBottom: 22 }}>
        <STable>
          <thead><tr>
            <Th k="id" label="ID" /><Th k="name" label="이름" /><Th k="region" label="리전" />
            <Th k="count" label="vCenter 수" /><Th k="note" label="메모" /><th className="right">작업</th>
          </tr></thead>
          <tbody>
            {dcs.length === 0 && <tr><td colSpan={6} className="center muted" style={{ padding: 24 }}>정의된 DataCenter가 없습니다. “+ DataCenter 추가”로 등록하세요.</td></tr>}
            {sortedDcs.map((d) => (
              <tr key={d.id}>
                <td><b>{d.id}</b></td>
                <td>{d.name}</td>
                <td className="muted">{d.region || '—'}</td>
                <td className="tabular">{vcErr ? '—' : (countByDc[d.id] || 0)}</td>
                <td className="muted" style={{ fontSize: 12 }}>{d.note || ''}</td>
                <td className="right nowrap">
                  <button className="tab" onClick={() => setForm({ ...d, isNew: false })}>수정</button>
                  <button className="tab" style={{ color: 'var(--red)' }} onClick={() => delDc(d.id)}>삭제</button>
                </td>
              </tr>
            ))}
          </tbody>
        </STable>
      </div>

      {/* 1-b) DataCenter 표시 순서 지정 */}
      <DatacenterOrderCard />

      {/* 2) vCenter → DataCenter 할당 */}
      <div className="flex between wrap gap" style={{ alignItems: 'center', margin: '6px 0' }}>
        <b style={{ fontSize: 14 }}>vCenter → DataCenter 할당 <span className="muted" style={{ fontWeight: 400 }}>· {vcErr ? 'vCenter 목록 미확인' : `vCenter ${vcs.length}개`}</span></b>
        <button className="login-btn" style={{ flex: 'none', padding: '8px 14px', opacity: dirtyCount ? 1 : 0.5 }} disabled={busy || !dirtyCount} onClick={saveAssign}>변경 저장{dirtyCount ? ` (${dirtyCount})` : ''}</button>
      </div>
      <div className="table-wrap">
        <STable>
          <thead><tr><th>vCenter</th><th>현재 소속 DataCenter</th><th>데이터센터(물리)</th></tr></thead>
          <tbody>
            {vcs.length === 0 && <tr><td colSpan={3} className="center muted" style={{ padding: 24 }}>{vcErr ? 'vCenter 목록을 읽지 못해 할당 표를 그리지 못했습니다(등록된 vCenter 가 없다는 뜻이 아닙니다).' : '등록된 vCenter가 없습니다.'}</td></tr>}
            {vcs.map((v) => {
              const cur = curDc(v.id);
              const changed = (cur || '') !== (assign[v.id] || '');
              return (
                <tr key={v.id} style={changed ? { background: 'rgba(56,189,248,.08)' } : undefined}>
                  <td><b>{v.name || v.id}</b> <span className="muted" style={{ fontSize: 12 }}>{v.id}</span></td>
                  <td>
                    <Select className="select" value={cur} onChange={(e) => setVcDc(v.id, e.target.value)} style={{ minWidth: 220 }} disabled={dcs.length === 0}>
                      <option value="">(미지정)</option>
                      {dcs.map((d) => <option key={d.id} value={d.id}>{d.name || d.id}{d.region ? ` · ${d.region}` : ''}</option>)}
                    </Select>
                    {changed && <span className="badge blue" style={{ marginLeft: 8, fontSize: 11 }}>변경됨</span>}
                  </td>
                  <td><SiteCell vcId={v.id} corp={assign[v.id] || ''} corpChanged={changed} sites={sites} sitesErr={sitesErr} value={curSite(v.id)} onChange={(siteId) => setSiteDirty((d) => ({ ...d, [v.id]: siteId }))} /></td>
                </tr>
              );
            })}
          </tbody>
        </STable>
      </div>
      {dcs.length === 0 && <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>먼저 위에서 DataCenter를 1개 이상 정의해야 vCenter를 할당할 수 있습니다.</div>}
      <div className="flex between wrap gap" style={{ alignItems: 'center', marginTop: 10 }}>
        <span className="muted" style={{ fontSize: 12, minWidth: 0 }}>
          데이터센터(물리)는 법인 아래의 실제 데이터센터입니다. 목록은 <a href="#/tools/rack" style={{ color: 'var(--accent)', textDecoration: 'underline', whiteSpace: 'nowrap' }}>랙 실장도</a>의 데이터센터를 그대로 씁니다(추가 · 이름 변경은 랙 실장도에서). 법인을 바꾸면 연결이 풀립니다.
          {sitesErr ? <> · <span style={{ color: 'var(--amber, #f59e0b)' }}>데이터센터 목록을 읽지 못했습니다({sitesErr}) — 연결을 바꿀 수 없습니다.</span></> : ''}
        </span>
        <button className="login-btn" style={{ flex: 'none', padding: '8px 14px', opacity: siteDirtyList.length ? 1 : 0.5 }} disabled={busy || !siteDirtyList.length || !!sitesErr} onClick={saveSites}>데이터센터 연결 저장{siteDirtyList.length ? ` (${siteDirtyList.length})` : ''}</button>
      </div>
      <DeviceSiteCard dcs={dcs} />
    </>
  );
}

/**
 * 결정 D4: vCenter 한 줄의 데이터센터(물리) 칸. 고를 수 있는 것은 **저장된 법인**의 사이트뿐(법인을 바꾸는 중이면 저장 뒤에).
 * 저장값이 지워진 사이트 · 다른 법인 사이트면 '연결이 풀림' 으로 밝힌다(값을 지어내지 않는다).
 */
function SiteCell({ vcId, corp, corpChanged, sites, sitesErr, value, onChange }) {
  if (sitesErr) return <span className="muted" style={{ fontSize: 12 }}>—</span>;
  if (!sites) return <span className="muted" style={{ fontSize: 12 }}>읽는 중…</span>;
  if (!corp) return <span className="muted" style={{ fontSize: 12 }}>법인을 먼저 지정</span>;
  if (corpChanged) return <span className="muted" style={{ fontSize: 12 }}>법인 저장 뒤에 고를 수 있습니다</span>;
  const mine = (sites.sites || []).filter((x) => String(x.corpId).toLowerCase() === String(corp).toLowerCase());   // 서버 sameCorp 와 같은 기준(대소문자 무시)
  const stale = sites.stale?.[vcId];
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
      <Select className="select" aria-label="데이터센터(물리)" value={value} onChange={(e) => onChange(e.target.value)} style={{ minWidth: 180 }} disabled={mine.length === 0}>
        <option value="">{mine.length ? '(미지정)' : '(이 법인의 데이터센터 없음)'}</option>
        {mine.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </Select>
      {stale && !value ? <span className="badge amber" style={{ fontSize: 11 }} title="저장된 데이터센터가 지워졌거나 다른 법인의 데이터센터입니다">연결이 풀림</span> : null}
    </span>
  );
}

/** 웹에 표시되는 모든 'DataCenter 선택' 목록의 순서를 지정한다(↑/↓로 정렬 후 저장). vCenter 순서 지정과 동일 패턴. */
function DatacenterOrderCard() {
  const [list, setList] = useState(null);
  const [msg, setMsg] = useState(null);
  const [open, setOpen] = useState(false);
  // v2.620(WEB2620-01): 조회 실패를 빈 목록으로 삼키면 '저장' 이 전 포탈 순서를 지운다 — 실패는 따로 들고 저장을 막는다.
  const [loadErr, setLoadErr] = useState(null);
  const load = () => fetchJson('/admin/datacenter-order')
    .then((r) => { setLoadErr(null); setList(r.datacenters || []); })
    .catch((e) => { setLoadErr(e?.message || '조회 실패'); setList([]); });
  useEffect(() => { load(); }, []);
  if (!list) return null;

  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    setList(next);
  };
  const save = async () => {
    if (loadErr) { setMsg({ ok: false, text: '목록을 불러오지 못해 저장하지 않았습니다 — 새로고침 후 다시 시도하세요.' }); return; }
    const r = await putJson('/admin/datacenter-order', { order: list.map((v) => v.id) }).catch((e) => ({ ok: false, reason: e.message }));
    setMsg(r.ok ? { ok: true, text: '순서를 저장했습니다. 모든 DataCenter 선택 목록에 적용됩니다.' } : { ok: false, text: r.reason || '저장 실패' });
    if (r.ok) setTimeout(() => setMsg(null), 4000);
  };
  const sortName = () => setList([...list].sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id), 'ko', { numeric: true })));

  return (
    <div className="card" style={{ marginBottom: 22, padding: '12px 14px' }}>
      <div className="flex between wrap" style={{ alignItems: 'center' }}>
        <b style={{ fontSize: 14 }}>DataCenter 표시 순서 ({list.length})</b>
        <button className="logout-btn" style={{ padding: '7px 12px' }} onClick={() => setOpen((o) => !o)}>{open ? '접기' : '순서 지정'}</button>
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>여기서 정한 순서가 웹의 모든 “DataCenter 선택” 콤보박스·목록에 동일하게 적용됩니다.</div>
      {open && (
        <>
          {msg && <div style={{ margin: '8px 0', padding: '8px 12px', borderRadius: 8, fontSize: 13, background: msg.ok ? 'rgba(34,197,94,.12)' : 'rgba(239,68,68,.12)', color: msg.ok ? '#4ade80' : '#f87171' }}>{msg.text}</div>}
          <div className="table-wrap" style={{ marginTop: 8, maxHeight: '44vh' }}>
            <STable>
              <thead><tr><th style={{ width: 50 }}>순서</th><th>이름</th><th>ID</th><th>리전</th><th className="right">이동</th></tr></thead>
              <tbody>
                {list.length === 0 && <tr><td colSpan={5} className="center muted" style={{ padding: 18 }}>{loadErr ? `목록을 불러오지 못했습니다(${loadErr}).` : '등록된 DataCenter가 없습니다.'}</td></tr>}
                {list.map((v, i) => (
                  <tr key={v.id}>
                    <td className="muted">{i + 1}</td>
                    <td><b>{v.name || v.id}</b></td>
                    <td className="muted">{v.id}</td>
                    <td><span className="badge blue">{v.region || '-'}</span></td>
                    <td className="right nowrap">
                      <button className="tab" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                      <button className="tab" disabled={i === list.length - 1} onClick={() => move(i, 1)}>↓</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </STable>
          </div>
          <div className="flex gap" style={{ marginTop: 10 }}>
            <button className="login-btn" style={{ flex: 'none', padding: '8px 16px' }} onClick={save} disabled={!!loadErr || list.length === 0} title={loadErr ? '목록을 불러오지 못해 저장할 수 없습니다' : list.length === 0 ? '저장할 DataCenter 가 없습니다' : undefined}>순서 저장</button>
            <button className="logout-btn" style={{ padding: '8px 14px' }} onClick={sortName}>이름순 정렬</button>
            <button className="logout-btn" style={{ padding: '8px 14px' }} onClick={load}>되돌리기</button>
          </div>
        </>
      )}
    </div>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { fetchJson, postJson, putJson, delJson, canCsv, CSV_DENIED_NOTE } from '../api.js';
import { Loading, ErrorBox } from '../components/ui.jsx';
import EscClose from '../components/EscClose.jsx';
import { STable } from '../components/STable.jsx';
import BoldText from '../components/boldText.jsx';
import { authStopInfo, authStopSummary, authStopSummaryUnreadOnly, authStopShort } from './tools/storageAuthText.js'; // v2.590: 인증 실패 정지 안내(도구 공통)
import { droppedSecretNote } from './droppedSecretText.js'; // v2.607 WEB2607-03
import { unreadMarkOf, saveLockedByUnread, unreadKind } from './settingsUnread.js'; // 118회차: 등록부를 못 읽은 동안의 조회 표지(112회차 규약)
import { SettingsUnreadBanner } from './SettingsUnreadBanner.jsx';
import TlsApprovePrompt, { tlsOfferKey } from './TlsApprovePrompt.jsx'; // v3.112: 인증서 거부 → '지문을 등록하시겠습니까?'

import EdgeVcRegistryCard from './EdgeVcRegistryCard.jsx';   // v3.107 vCenter 법인 전환 1단계 — 법인 등록분 대조(읽기 전용)
import { recvAgo } from './edgeVcRegistryText.js';   // v3.111 V16 — 엣지 포탈 맨 위 한 줄(마지막 올린 시각)
import { REGIONS } from '../regions.js'; // v2.575 IMP-10 — 단일 소스
const EMPTY = {
  id: '', name: '', host: 'https://', username: '', password: '',
  enabled: true, maintenance: false, pollIntervalSec: '', timeoutMs: '', collectMode: 'direct',
  location: { city: '', country: '', region: '아시아', lat: '', lon: '' },
};

export default function VCenterAdmin() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(null);     // null = closed; object = add/edit
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [importMsg, setImportMsg] = useState(null);
  // 121회차(118회차 반증 R5): 등록부 읽기 오류의 쓰기 거절(503 · registryUnreadable)을 화면 전체 오류(ErrorBox)로 보내면 503 이라 '일시 미가용 — 잠시 후 다시' 안내로 바뀌어
  //   서버가 준 사유(파일 권한 · 디스크)가 보이지 않았다(삭제 · 점검중 전환 — 목록을 연 뒤에 읽기 오류가 시작되면 버튼이 잠겨 있지 않다). 사유는 배너로 보이고 목록을 다시 조회한다(표지 · 잠금이 선다).
  const [actErr, setActErr] = useState(null);
  const [replaceMode, setReplaceMode] = useState(false);
  const [serverPath, setServerPath] = useState('');
  const fileRef = useRef(null);
  const csvOk = canCsv(); // v2.643: 파일 가져오기(업로드·서버 파일)는 관리자 이상 + data.csv 권한만

  const load = async () => {
    try { setData(await fetchJson('/admin/vcenters')); setError(null); }
    catch (e) { setError(e.message); }
  };
  useEffect(() => {
    load();
    if (canCsv()) fetchJson('/admin/vcenters/import-suggestions').then((s) => setServerPath((p) => p || s.default || '')).catch(() => {});
  }, []);

  const showImportResult = (r, extra = '') => setImportMsg(r.ok
    ? { ok: true, text: `불러오기 완료${extra} — 추가 ${r.added}, 갱신 ${r.updated}, 건너뜀 ${r.skipped.length} (총 ${r.total})`, skipped: r.skipped }
    : { ok: false, text: r.reason });

  const importFromServer = async () => {
    setImportMsg(null);
    if (!serverPath.trim()) return setImportMsg({ ok: false, text: '서버 파일 경로를 입력하세요.' });
    if (replaceMode && !window.confirm('기존 목록을 모두 비우고 서버 파일로 교체할까요?')) return;
    try {
      const r = await postJson('/admin/vcenters/import-file', { path: serverPath.trim(), mode: replaceMode ? 'replace' : 'merge' });
      showImportResult(r, ` (${serverPath.trim()})`);
      await load();
    } catch (e) { setImportMsg({ ok: false, text: e.message }); }
  };

  const onImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportMsg(null);
    try {
      const json = JSON.parse(await file.text());
      const vcenters = Array.isArray(json) ? json : json.vcenters;
      if (!Array.isArray(vcenters)) throw new Error('vcenters 배열이 없습니다.');
      if (replaceMode && !window.confirm(`기존 목록을 모두 비우고 ${vcenters.length}개로 교체할까요?`)) return;
      const r = await postJson('/admin/vcenters/import', { vcenters, mode: replaceMode ? 'replace' : 'merge' });
      showImportResult(r, ` (업로드: ${file.name})`);
      await load();
    } catch (err) {
      setImportMsg({ ok: false, text: `불러오기 실패: ${err.message}` });
    }
  };

  if (error) return <ErrorBox message={error} />;
  if (!data) return <Loading />;

  const openAdd = () => { setEditing(false); setForm(structuredClone(EMPTY)); setMsg(null); };
  const openEdit = (vc) => {
    setEditing(true);
    setForm({ ...structuredClone(EMPTY), ...vc, password: '', location: { ...EMPTY.location, ...vc.location } });
    setMsg(null);
  };
  const close = () => { setForm(null); setMsg(null); };

  const setF = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setLoc = (k) => (e) => setForm((f) => ({ ...f, location: { ...f.location, [k]: e.target.value } }));

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      // v3.108: 법인 관리 항목은 중앙이 고치는 칸(지역 · 점검중)만 보낸다 — 나머지는 서버가 잠근다(법인 포탈에서 고친다).
      const body = editing && form.managedBy === 'corp' ? { location: { region: form.location.region }, maintenance: !!form.maintenance } : form;
      const r = editing ? await putJson(`/admin/vcenters/${encodeURIComponent(form.id)}`, body) : await postJson('/admin/vcenters', body);
      // v2.607 WEB2607-03: 접속처가 바뀌어 저장 비밀번호가 폐기됐으면 모달을 닫지 않고 다시 입력하라고 말한다.
      const dropNote = r.ok ? droppedSecretNote(r) : '';
      if (r.ok && dropNote) { await load(); setEditing(true); setMsg({ ok: false, text: dropNote }); }
      else if (r.ok) { await load(); close(); }
      else setMsg({ ok: false, text: r.reason });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  };

  // v3.112: prefix — 지문 등록 직후 자동으로 다시 시험할 때 결과 앞에 등록 결과(서버 답 — '등록했습니다' · '이미 등록된 지문입니다')를 붙인다.
  const test = async (prefix = '') => {
    setBusy(true); setMsg(null);
    const head = typeof prefix === 'string' ? prefix.trim() : '';
    const pre = head ? `${head.endsWith('.') ? head.slice(0, -1) : head} → ` : '';
    try {
      const r = await postJson('/admin/vcenters/test', form);
      setMsg(r.ok
        ? { ok: true, text: `${pre}연결 성공 (${r.ms}ms)${r.authStopCleared ? ' — 저장된 비밀번호로 로그인됐으므로 인증 실패로 멈췄던 주기 수집을 다시 시작합니다' : ''}` }
        : { ok: false, text: `${pre}연결 실패: ${r.reason}`, tlsPeer: r.tlsPeer || null, testedHost: form.host });
      if (r.ok && r.authStopCleared) load();
    } catch (e) { setMsg({ ok: false, text: `${pre}${e.message}` }); }   // 재반증 3회차: 등록 뒤 재시험이 던져도 등록 사실(pre)을 남긴다
    finally { setBusy(false); }
  };

  const failAct = async (e) => {
    if (e?.status === 503 && e?.body?.registryUnreadable === true) { setActErr(e.message); await load(); } else setError(e.message);
  };
  const remove = async (vc) => {
    if (!window.confirm(`'${vc.name}' (${vc.id}) 을(를) 삭제할까요?`)) return;
    setActErr(null);
    try { await delJson(`/admin/vcenters/${encodeURIComponent(vc.id)}`); await load(); }
    catch (e) { await failAct(e); }
  };

  // 점검중 빠른 전환 — 수집 일시중단/재개(비밀번호는 비워서 보냄 → 기존 유지).
  const toggleMaintenance = async (vc) => {
    setActErr(null);
    try {
      const r = await putJson(`/admin/vcenters/${encodeURIComponent(vc.id)}`, { maintenance: !vc.maintenance, password: '' });
      if (r.ok) await load(); else setError(r.reason);
    } catch (e) { await failAct(e); }
  };

  // Auto-fill map coordinates from the city/country name (offline geocoder).
  const autoGeocode = async () => {
    if (!form) return;
    const { city, country, lat, lon } = form.location;
    if (!city && !country) return;
    if ((lat !== '' && lat != null) || (lon !== '' && lon != null)) return; // keep manual coords
    try {
      const g = await fetchJson('/admin/geocode', { city, country });
      if (g.ok) setForm((f) => ({ ...f, location: { ...f.location, lat: g.lat, lon: g.lon } }));
    } catch { /* ignore */ }
  };

  const list = data.vcenters || [];
  // 118회차: 서버가 vcenters.json 을 읽지 못한 동안 목록은 마지막으로 읽은 것(기동 뒤 한 번도 못 읽었으면 빈 목록)이다 — 빈 목록 위에 새로 등록해 원본을 덮지 않게
  //   읽기 오류면 쓰기(등록 · 수정 · 삭제 · 점검중 · 가져오기)를 잠근다(서버도 503 으로 거절한다). 손상(보존본)은 예전처럼 등록이 새 등록부를 만든다 — 안내만.
  const unread = unreadMarkOf(data);
  const locked = saveLockedByUnread(unread);
  const corpLock = !!(form && editing && form.managedBy === 'corp');   // v3.108 법인 관리 항목 — 지역 · 점검중만
  const lockTitle = locked ? 'vCenter 등록부를 읽지 못한 상태라 잠겼습니다 — 다시 읽히면 풀립니다' : undefined;

  const changeSource = async (e) => {
    const ds = e.target.value;
    if (!window.confirm(`데이터 소스를 '${ds.toUpperCase()}' 로 전환할까요? 즉시 다시 수집합니다.`)) return;
    try { await putJson('/admin/data-source', { dataSource: ds }); await load(); }
    catch (err) { setError(err.message); }
  };

  return (
    <>
      <div className="flex between wrap gap" style={{ marginBottom: 6 }}>
        <div className="section-title" style={{ margin: '6px 0' }}>vCenter 등록 · 관리 (관리자)</div>
        <div className="flex gap" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          {csvOk && <>
            <label className="muted flex gap" style={{ alignItems: 'center', fontSize: 12 }} title="체크 시 기존 목록을 모두 교체">
              <input type="checkbox" checked={replaceMode} onChange={(e) => setReplaceMode(e.target.checked)} /> 전체 교체
            </label>
            <input ref={fileRef} type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={onImportFile} />
            <button className="logout-btn" style={{ padding: '9px 14px' }} disabled={locked} title={lockTitle} onClick={() => fileRef.current?.click()}>파일 업로드</button>
          </>}
          <button className="login-btn" style={{ flex: 'none', padding: '9px 16px' }} disabled={locked} title={lockTitle} onClick={openAdd}>+ vCenter 추가</button>
        </div>
      </div>
      <SettingsUnreadBanner le={unread} what="vCenter 등록부" save="등록 · 수정 · 삭제" lastGood onRecheck={load} />
      {data.edgePush && <EdgePushLine p={data.edgePush} />}
      {actErr && <div className="banner warn" data-vc-act-err style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', marginBottom: 10, fontSize: 12.5 }}>⚠ {actErr} <button type="button" className="tab" style={{ flex: 'none', marginLeft: 8, padding: '2px 8px', fontSize: 12 }} onClick={() => setActErr(null)}>닫기</button></div>}

      {authStopSummary(list.filter((v) => v.authStopped), { unit: '곳', what: 'vCenter' }) && (
        <div className="card" data-auth-stop-summary style={{ marginBottom: 12, padding: '10px 14px', borderColor: authStopSummaryUnreadOnly(list.filter((v) => v.authStopped)) ? 'var(--amber)' : 'var(--red)', fontSize: 13 }}>
          <BoldText text={authStopSummary(list.filter((v) => v.authStopped), { unit: '곳', what: 'vCenter' })} />
          <span className="muted"> 수정 창의 ‘연결 테스트’ 는 저장된 비밀번호로 1회 시도하며, 성공하면 정지를 풉니다.</span>
        </div>
      )}
      <div className="table-wrap" style={{ overflowX: 'auto' }}>
        <STable minWidth={data.edgePush ? 820 : 720}>
          <thead><tr>
            {/* v3.111 V13: 관리 주체 · 담당 엣지 · 등록 상태 · 법인 · 지역 열(등록 상태는 전체 범위 관리자 판본의 중앙에서만 — 아니면 —) */}
            <th>ID</th><th>이름</th><th>호스트</th><th>계정 · 자격증명</th><th>법인 · 지역 · 위치</th><th>관리 주체 · 담당 엣지 · 등록 상태</th>{data.edgePush && <th>중앙 배정(법인 · 지역)</th>}<th className="right" data-nosort>작업</th>
          </tr></thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={data.edgePush ? 8 : 7} className="center muted" style={{ padding: 28 }}>{unreadKind(unread) ? 'vCenter 등록부를 읽지 못했습니다 — 목록이 비어 보여도 등록된 vCenter 가 없는 것이 아닙니다.' : '등록된 vCenter가 없습니다. “+ vCenter 추가”로 등록하세요.'}</td></tr>}
            {list.map((vc) => (
              <tr key={vc.id}>
                <td><b>{vc.id}</b></td>
                <td style={{ whiteSpace: 'normal', minWidth: 120 }}>{vc.name}
                  {vc.managedBy === 'corp'
                    ? <span className="badge green" style={{ marginLeft: 6, fontSize: 10 }} title={`법인 관리 — 접속 정보는 법인 엣지(${vc.corpAgent || '—'})가 관리합니다. 중앙은 지역 · 점검중만 고칩니다.`}>법인 관리</span>
                    : vc.collectMode === 'site' && <span className="badge amber" style={{ marginLeft: 6, fontSize: 10 }} title="사이트 위임 수집 — 현장 서버가 수집해 중앙으로 push">사이트 위임</span>}
                  {vc.maintenance && <span className="badge amber" style={{ marginLeft: 6, fontSize: 10 }} title="점검중 — 수집 일시중단, 연결불가/알림 제외">🛠 점검중</span>}
                  {vc.authStopped && <span className="badge red" style={{ marginLeft: 6, fontSize: 10, whiteSpace: 'nowrap' }} title={authStopInfo(vc.authStopped, { what: '이 vCenter' })?.detail || ''}>{authStopShort(vc.authStopped)}</span>}
                </td>
                <td className="muted" style={{ wordBreak: 'break-all', whiteSpace: 'normal', minWidth: 120 }}>{vc.host}</td>
                <td style={{ whiteSpace: 'normal', minWidth: 110 }} data-sort={vc.managedBy === 'corp' ? '' : (vc.username || '')}>
                  <div className="muted" style={{ wordBreak: 'break-all' }}>{vc.managedBy === 'corp' ? '—' : (vc.username || '—')}</div>
                  {vc.managedBy === 'corp' ? <span className="badge blue" title="계정 · 비밀번호는 법인 엣지에만 있습니다(결정 D3)">법인에만</span> : vc.hasPassword ? <span className="badge green">설정됨</span> : <span className="badge gray">없음</span>}
                </td>
                <td style={{ whiteSpace: 'normal', minWidth: 100 }} data-sort={`${vc.datacenter?.name || ''} ${vc.location?.region || ''}`}>
                  <div>{vc.datacenter?.name || <span className="muted">—</span>} <span className="badge blue">{vc.location?.region || '-'}</span></div>
                  <div className="muted" style={{ fontSize: 12 }}>{[vc.location?.city, vc.location?.country].filter(Boolean).join(', ') || '-'}</div>
                </td>
                <td style={{ whiteSpace: 'normal', minWidth: 120, maxWidth: 170 }} data-sort={`${vc.managedBy === 'corp' ? '법인' : '중앙'} ${vc.regLabel || ''}`}>
                  <div>{vc.managedBy === 'corp' ? '법인' : '중앙'} <span className="muted">· 엣지 {vc.managedBy === 'corp' ? (vc.corpAgent || '—') : (data.regInfo ? (vc.edgeAgent || '—') : '—')}</span></div>
                  {data.regInfo && vc.regLabel ? <span className={`badge ${REG_TONE[vc.regState] || 'gray'}`} style={{ whiteSpace: 'normal' }}>{vc.regLabel}</span> : <span className="muted">—</span>}
                </td>
                {data.edgePush && <td className="muted">{vc.centralView ? `${vc.centralView.datacenter || '—'} · ${vc.centralView.region || '—'}` : '—'}</td>}
                <td className="right" style={{ whiteSpace: 'normal', minWidth: 96 }}>
                  <button className="tab" disabled={locked} onClick={() => toggleMaintenance(vc)} title={lockTitle || '점검중 표시 전환(수집 일시중단/재개)'}>{vc.maintenance ? '점검해제' : '점검중'}</button>
                  <button className="tab" onClick={() => openEdit(vc)}>수정</button>
                  {vc.managedBy !== 'corp' && <button className="tab" style={{ color: 'var(--red)' }} disabled={locked} title={lockTitle} onClick={() => remove(vc)}>삭제</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </STable>
      </div>

      {/* 데이터 소스 / 서버 파일 불러오기 / vCenter 표시 순서 — 페이지 하단으로 이동 */}
      <div className="card" style={{ marginTop: 16, marginBottom: 12, padding: '12px 14px' }}>
        <div className="flex gap wrap" style={{ alignItems: 'center' }}>
          <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>데이터 소스</span>
          <Select sort={false} className="select" value={data.dataSource} onChange={changeSource} style={{ maxWidth: 160 }}>
            <option value="mock">MOCK (데모)</option>
            <option value="live">LIVE (실제 vCenter)</option>
            <option value="auto">AUTO (live+실패 시 mock)</option>
          </Select>
          <span className="muted" style={{ fontSize: 11 }}>전환 시 즉시 재수집합니다. (환경변수 없이 포탈에서 변경)</span>
        </div>
      </div>

      {!csvOk && <div className="muted" style={{ marginBottom: 12, fontSize: 12 }}>{CSV_DENIED_NOTE}</div>}
      {csvOk && <div className="card" style={{ marginBottom: 12, padding: '12px 14px' }}>
        <div className="flex gap wrap" style={{ alignItems: 'center' }}>
          <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>서버 파일에서 불러오기</span>
          <input className="input" style={{ flex: 1, minWidth: 280 }} value={serverPath}
            onChange={(e) => setServerPath(e.target.value)} placeholder="/etc/vmware-portal/vcenters.json" />
          <button className="logout-btn" style={{ padding: '9px 14px' }} disabled={locked} title={lockTitle} onClick={importFromServer}>서버 파일 불러오기</button>
        </div>
        <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
          서버에 이미 있는 vcenters.json 경로를 지정하거나, 위 “파일 업로드”로 PC의 파일을 올릴 수 있습니다. “전체 교체” 체크 시 기존 목록을 덮어씁니다.
        </div>
      </div>}

      {importMsg && (
        <div style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 8, fontSize: 13,
          background: importMsg.ok ? 'rgba(34,197,94,.12)' : 'rgba(239,68,68,.12)',
          color: importMsg.ok ? '#4ade80' : '#f87171' }}>
          {importMsg.text}
          {importMsg.skipped?.length > 0 && (
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, color: 'var(--amber)' }}>
              {importMsg.skipped.slice(0, 8).map((s, i) => <li key={i}>{s.id}: {s.reason}</li>)}
            </ul>
          )}
        </div>
      )}

      {data.dataSource === 'mock' && (
        <div className="card" style={{ marginBottom: 14, borderColor: 'var(--amber)' }}>
          <b style={{ color: 'var(--amber)' }}>ℹ 현재 데이터 소스: mock(데모)</b>
          <div className="muted" style={{ marginTop: 6, fontSize: 13 }}>
            여기서 등록한 vCenter는 <code>$CONFIG_DIR/vcenters.json</code>(기본 <code>/etc/vmware-portal/</code>)
            에 저장되어 업그레이드해도 보존됩니다. 실제 수집은 서버를 <code>DATA_SOURCE=live</code>
            (또는 <code>auto</code>)로 실행할 때 반영됩니다. 대시보드의 현재 숫자는 데모 데이터입니다.
          </div>
        </div>
      )}

      <VcenterOrderCard />
      <EdgeVcRegistryCard onChanged={load} />

      {form && (
        <div className="modal-overlay" {...backdropClose(() => close())}>
          <EscClose onClose={close} />
          <div className="modal card">
            <div className="flex between" style={{ marginBottom: 12 }}>
              <b style={{ fontSize: 15 }}>{editing ? `vCenter 수정 — ${form.id}` : '새 vCenter 등록'}</b>
              <button className="logout-btn" onClick={close}>닫기</button>
            </div>
            {corpLock && (
              <div style={{ marginBottom: 10, padding: '9px 12px', borderRadius: 8, fontSize: 13, background: 'rgba(34,197,94,.10)' }}>
                법인 관리 항목입니다(담당 엣지 {form.corpAgent || '—'}). 주소 · 이름 · 위치 · 수집 설정은 법인 포탈(엣지)에서 고치면 다음 요약에 따라오고, 계정 · 비밀번호는 법인에만 있습니다(중앙에서 보이지 않음). 여기서는 <b>지역</b>과 <b>점검중</b>만 고칠 수 있습니다.
              </div>
            )}
            <div className="spec-grid">
              <label>ID *<input className="input" value={form.id} onChange={setF('id')} disabled={editing} placeholder="vc-seoul" /></label>
              <label>표시 이름 *<input className="input" value={form.name} onChange={setF('name')} disabled={corpLock} placeholder="vcenter-seoul-01" /></label>
              <label style={{ gridColumn: '1 / -1' }}>호스트 URL *<input className="input" value={form.host} onChange={setF('host')} disabled={corpLock} placeholder="https://vcenter.corp.local" /></label>
              {!corpLock && <label>계정 *<input className="input" value={form.username} onChange={setF('username')} placeholder="monitor@vsphere.local" /></label>}
              {!corpLock && <label>비밀번호 {editing && <span className="muted">(비우면 유지)</span>}<input className="input" type="password" value={form.password} onChange={setF('password')} placeholder={editing ? '••••••' : ''} /></label>}
              <label>리전
                <Select className="select" value={form.location.region} onChange={setLoc('region')}>
                  {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </Select>
              </label>
              <label>도시<input className="input" value={form.location.city} onChange={setLoc('city')} disabled={corpLock} onBlur={autoGeocode} placeholder="Seoul" /></label>
              <label>국가<input className="input" value={form.location.country} onChange={setLoc('country')} disabled={corpLock} onBlur={autoGeocode} placeholder="South Korea" /></label>
              <label>위도(lat)<input className="input" value={form.location.lat} onChange={setLoc('lat')} disabled={corpLock} placeholder="37.57" /></label>
              <label>경도(lon)<input className="input" value={form.location.lon} onChange={setLoc('lon')} disabled={corpLock} placeholder="126.98" /></label>
              {corpLock
                ? <div style={{ gridColumn: '1 / -1', fontSize: 13, minWidth: 0 }} data-corp-edge>법인 쪽 수집 설정(담당 엣지 요약 · 보기만): {form.corpEdge
                  ? `주기 ${form.corpEdge.pollIntervalSec != null ? `${form.corpEdge.pollIntervalSec}초` : '—'} · 시한 ${form.corpEdge.timeoutMs != null ? `${form.corpEdge.timeoutMs}ms` : '—'} · ${form.corpEdge.enabled ? '수집 사용' : '수집 꺼짐'} · 법인 점검중 ${form.corpEdge.maintenance ? '예' : '아니오'} · 받은 때 ${recvAgo(form.corpEdge.recvAt)}`
                  : '담당 엣지 요약에 없습니다 — 모름'}</div>
                : <>
                  <label>수집 주기(초, 0/빈칸=기본)<input className="input" type="number" value={form.pollIntervalSec} onChange={setF('pollIntervalSec')} placeholder="예: 300 (고RTT)" /></label>
                  <label>수집 타임아웃(ms, 0/빈칸=30000)<input className="input" type="number" value={form.timeoutMs} onChange={setF('timeoutMs')} placeholder="예: 60000 (고RTT)" /></label>
                </>}
              <label style={{ gridColumn: '1 / -1' }} title="중앙 직접: 이 포탈(중앙)이 vCenter에 직접 접속해 수집. 사이트 위임: 그 사이트의 현장 서버(에이전트, AGENT_PUSH_INVENTORY=true)가 로컬에서 수집해 중앙으로 push — 고RTT 원격 사이트(폴란드/미국동부 등)에 권장. 위임 선택 시 중앙은 이 vCenter를 직접 폴링하지 않습니다.">수집 방식
                <Select sort={false} className="select" value={form.collectMode || 'direct'} onChange={setF('collectMode')} disabled={corpLock}>
                  <option value="direct">중앙 직접 수집(기본)</option>
                  <option value="site">사이트 위임(현장 서버가 수집→중앙 push, 고RTT 권장)</option>
                </Select>
              </label>
              <label className="flex gap" style={{ alignItems: 'center', fontSize: 13 }}>
                <input type="checkbox" checked={form.enabled !== false} disabled={corpLock} onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))} /> 수집 사용
              </label>
              <label className="flex gap" style={{ alignItems: 'center', fontSize: 13 }} title="점검중으로 표시하면 수집을 일시 중단하고 '연결 실패'가 아닌 '점검중'으로 보여줍니다(알림·연결불가 카운트 제외).">
                <input type="checkbox" checked={!!form.maintenance} onChange={(e) => setForm((f) => ({ ...f, maintenance: e.target.checked }))} /> 점검중(수집 일시중단)
              </label>
            </div>
            {editing && form.authStopped && (
              <div style={{ marginTop: 10, padding: '9px 12px', borderRadius: 8, fontSize: 13, background: 'rgba(239,68,68,.12)' }}>
                <BoldText text={authStopInfo(form.authStopped, { what: '이 vCenter', manual: '연결 테스트' })?.text || ''} />
              </div>
            )}
            <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
              고지연(RTT 높은) vCenter는 <b>수집 주기를 길게</b>(예 300초) + <b>타임아웃을 크게</b>(예 60000ms) 설정하면, 느린 1곳이 전체 폴링을 막지 않습니다.
            </div>

            {msg && (
              <div style={{ marginTop: 12, padding: '9px 12px', borderRadius: 8, fontSize: 13, overflowWrap: 'anywhere',
                background: msg.ok ? 'rgba(34,197,94,.12)' : 'rgba(239,68,68,.12)',
                color: msg.ok ? '#4ade80' : '#f87171' }}>{msg.text}</div>
            )}
            {/* 반증 4: 실패 뒤 호스트를 고쳤으면 옛 호스트의 지문을 묻지 않는다(등록 뒤 재시험은 새 폼으로 돈다 — 결과가 섞인다) */}
            {msg && !msg.ok && msg.tlsPeer && msg.testedHost === form.host && (
              <TlsApprovePrompt key={tlsOfferKey(msg.tlsPeer)} offer={msg.tlsPeer} device="vCenter"
                onApproved={(okText) => test(okText || '인증서 지문을 등록했습니다')} />
            )}

            <div className="flex gap" style={{ marginTop: 16, flexWrap: 'wrap' }}>
              <button className="login-btn" style={{ flex: 'none', padding: '10px 18px' }} disabled={busy || locked} title={lockTitle} onClick={save}>
                {busy ? '저장 중…' : (editing ? '저장' : '등록')}
              </button>
              <button className="logout-btn" style={{ padding: '10px 18px' }} disabled={busy || corpLock} title={corpLock ? '법인 관리 항목은 중앙에 계정 · 비밀번호가 없어 연결 테스트를 하지 않습니다(법인 포탈에서 시험합니다)' : undefined} onClick={() => test()}>연결 테스트</button>
            </div>
            <div className="muted" style={{ marginTop: 10, fontSize: 12 }}>
              저장 시 즉시 재수집이 트리거됩니다. 자격증명은 서버 <code>config/vcenters.json</code>(0600, gitignore)에만 저장됩니다.
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** v3.111 V13 — 등록 상태 배지 색(키는 서버 대조 상태 · 라벨은 서버 regLabel). */
const REG_TONE = { match: 'green', corp: 'green', both: 'blue', switching: 'blue', central: 'gray', 'host-diff': 'amber', 'central-only': 'amber', 'edge-only': 'amber', 'need-token': 'amber', conflict: 'red', 'corp-deleted': 'red' };

/** v3.111 V16 — 엣지 포탈 맨 위 한 줄: 이 등록은 중앙에 올라갑니다 · 마지막 올린 시각 · 중앙이 받은 판. */
function EdgePushLine({ p }) {
  const when = p.lastAt ? recvAgo(p.lastAt) : '아직 올리지 않음';
  return (
    <div className="banner" data-edge-push-line style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', marginBottom: 10, fontSize: 12.5, minWidth: 0 }}>
      {p.enabled ? '이 등록은 중앙에 올라갑니다(계정 · 비밀번호 제외)' : '중앙 연결이 설정되지 않아 이 등록을 중앙에 올리지 않습니다'} · 마지막 올린 시각 {when}
      {p.ok === false ? ` (실패 — ${p.reason || '오류'})` : ''} · 중앙이 받은 판 {p.gen ?? '—'}
      {p.ok && !p.viewKnown ? ' · 중앙이 옛 판이라 중앙 배정(법인 · 지역)을 알 수 없습니다' : ''}
    </div>
  );
}

/** 웹에 표시되는 모든 'vCenter 선택' 목록의 순서를 지정한다(↑/↓로 정렬 후 저장). */
function VcenterOrderCard() {
  const [list, setList] = useState(null);
  const [msg, setMsg] = useState(null);
  const [open, setOpen] = useState(false);
  // v2.618(WEB-2): 조회 실패를 빈 목록으로 삼키면 '등록된 vCenter가 없습니다' 라는 거짓을 말하고, 그 상태에서 '순서 저장' 을
  //   누르면 빈 순서가 저장돼 **전 포탈의 vCenter 순서가 지워졌다**. 실패는 따로 들고 있고 저장을 막는다.
  const [loadErr, setLoadErr] = useState('');
  const load = () => fetchJson('/admin/vcenter-order')
    .then((r) => { setLoadErr(r?.loadError?.readError === true ? String(r.loadError.reason || '서버가 순서 · 등록부 파일을 읽지 못했습니다') : ''); setList(Array.isArray(r?.vcenters) ? r.vcenters : []); })   // 118회차: 서버가 못 읽은 동안의 순서는 저장된 순서가 아니다 — 저장을 잠근다
    .catch((e) => { setLoadErr(e?.message || '조회 실패'); setList((cur) => cur || []); });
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
    if (loadErr) { setMsg({ ok: false, text: `현재 순서를 읽지 못해 저장하지 않았습니다(${loadErr}). ‘되돌리기’ 로 다시 불러오세요.` }); return; }
    if (!list.length) { setMsg({ ok: false, text: '빈 순서는 저장하지 않습니다.' }); return; }
    const r = await putJson('/admin/vcenter-order', { order: list.map((v) => v.id) }).catch((e) => ({ ok: false, reason: e.message }));
    setMsg(r.ok ? { ok: true, text: '순서를 저장했습니다. 모든 vCenter 선택 목록에 적용됩니다.' } : { ok: false, text: r.reason || '저장 실패' });
    if (r.ok) setTimeout(() => setMsg(null), 4000);
  };
  const sortName = () => setList([...list].sort((a, b) => a.name.localeCompare(b.name)));

  return (
    <div className="card" style={{ marginBottom: 12, padding: '12px 14px' }}>
      <div className="flex between wrap" style={{ alignItems: 'center' }}>
        <b style={{ fontSize: 14 }}>vCenter 표시 순서 ({loadErr ? "—" : list.length})</b>
        <button className="logout-btn" style={{ padding: '7px 12px' }} onClick={() => setOpen((o) => !o)}>{open ? '접기' : '순서 지정'}</button>
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>여기서 정한 순서가 웹의 모든 “vCenter 선택” 콤보박스·목록에 동일하게 적용됩니다.</div>
      {open && (
        <>
          {loadErr && <div style={{ margin: '8px 0', padding: '8px 12px', borderRadius: 8, fontSize: 13, background: 'rgba(239,68,68,.12)', color: '#f87171' }}>현재 순서를 읽지 못했습니다({loadErr}) — 목록이 비어 보여도 vCenter 가 없는 것이 아닙니다. 저장은 막았습니다.</div>}
          {msg && <div style={{ margin: '8px 0', padding: '8px 12px', borderRadius: 8, fontSize: 13, background: msg.ok ? 'rgba(34,197,94,.12)' : 'rgba(239,68,68,.12)', color: msg.ok ? '#4ade80' : '#f87171' }}>{msg.text}</div>}
          <div className="table-wrap" style={{ marginTop: 8, maxHeight: '44vh' }}>
            <STable>
              <thead><tr><th style={{ width: 50 }}>순서</th><th>이름</th><th>ID</th><th>리전</th><th className="right">이동</th></tr></thead>
              <tbody>
                {list.length === 0 && !loadErr && <tr><td colSpan={5} className="center muted" style={{ padding: 18 }}>등록된 vCenter가 없습니다.</td></tr>}
                {list.map((v, i) => (
                  <tr key={v.id}>
                    <td className="muted">{i + 1}</td>
                    <td><b>{v.name}</b></td>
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
            <button className="login-btn" style={{ flex: 'none', padding: '8px 16px' }} onClick={save} disabled={!!loadErr || !list.length} title={loadErr ? '현재 순서를 읽지 못해 저장할 수 없습니다' : undefined}>순서 저장</button>
            <button className="logout-btn" style={{ padding: '8px 14px' }} onClick={sortName}>이름순 정렬</button>
            <button className="logout-btn" style={{ padding: '8px 14px' }} onClick={load}>되돌리기</button>
          </div>
        </>
      )}
    </div>
  );
}

import Select from '../components/Select.jsx';
import { backdropClose } from '../components/backdropClose.js'; // 96회차(95회차 남긴 것 ①): 창 안에서 끌다 배경에서 떼면 닫히던 것 — 누름 · 뗌 모두 배경일 때만
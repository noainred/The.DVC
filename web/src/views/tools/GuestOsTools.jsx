// GuestOsTools.jsx — SpecialTools.jsx(구 5,070줄)에서 분리(v2.282 대형 파일 분할). 본문은 원본 그대로 이동.
import React, { useEffect, useRef, useState } from 'react';
import { useHashTab } from '../../hooks/useHashTab.js';
import { fetchJson, postJson, putJson, downloadFile, canCsv } from '../../api.js';
import { downloadFailText } from '../downloadFailText.js';
import { DataTable, Loading, ErrorBox, Modal, SearchBox, VmLink } from '../../components/ui.jsx';
import { Card, useTool } from './shared.jsx';
import { queryKey, keepRowsOnError } from '../queryKeyText.js'; // v2.612 RECENT2612-06
import { csvCell as esc } from '../../util/csv.js'; // 수식 인젝션 가드 포함 공통 셀 이스케이프
import { STable } from '../../components/STable.jsx';
import { dayStamp } from '../../dayStamp.js';
import BoldText from '../../components/boldText.jsx';
import { guestAuthLines } from '../authSkipText.js'; // v2.591(감사 F2): 게스트 계정 인증 실패 정지·차단기
import { RealOsProbe } from './RealOsProbe.jsx'; // v3.54(실제 OS 1단계 실측): VMware Tools 보고 수집 점검
import { GuestOsActual } from './GuestOsActual.jsx'; // v3.71(실제 OS 4단계): 실제 설치 OS VM 목록(시안 VmList)
import { clearNatureNotice } from './natureWrites.js';   // VM 성격 지정 결과 알림 — Guest OS 도구를 떠나면 비운다(디버깅 2회차)
import { allocText } from '../summaryAllocText.js';   // v3.28.1: 할당 vCPU — 못 읽은 VM 은 0 이 아니라 '미상 N'(하나도 못 읽었으면 '—')
import { saveBlob } from '../../util/saveBlob.js';   // v3.17.5: 내려받기는 공용 헬퍼 하나(즉시 revoke · 문서 밖 click 금지)
import { unreadMarkOf, unreadKind, saveLockedByUnread, shouldReseed } from '../settingsUnread.js';   // 112회차: 못 읽은 동안의 기본값 폼으로 저장하지 않는다
import { SettingsUnreadBanner } from '../SettingsUnreadBanner.jsx';
import { osScanEdgeLines, osScanMissingLines } from './realOsScanText.js';   // v3.73 실제 OS 5단계 — 엣지 조회 상태 줄

// v3.13.7 설정 칸 한 묶음(이름 · 칸 · 단위) — 줄이 바뀌어도 함께 움직인다
const FIELD = { alignItems: 'center', gap: 6, whiteSpace: 'nowrap' };
// v3.13.9 필터 묶음(이름 + 버튼들) — 줄이 바뀌어도 함께 움직인다
const FILTER_GROUP = { alignItems: 'center', gap: 6, flex: 'none' };


export function GuestOs({ scope }) {
  const [q, setQ] = useState('');
  useEffect(() => () => clearNatureNotice(), []);   // 도구를 떠날 때 지난 지정 결과 알림을 비운다(범위 · 보기 전환에는 남긴다)
  // 하위 탭을 URL 에 실어 새로고침·북마크·뒤로가기에서 유지한다(v2.438, hooks/useHashTab.js).
  // v3.71(실제 OS 4단계 — 시안 VmList · 컨펌 2026-12-01): '실제 설치 OS'(게스트가 보고한 OS 의 VM 목록)를 첫 보기로. 나머지 셋은 vCenter 설정값 기준.
  // v3.80: 'manual' = 실제 설치 OS 의 수동 지정 목록(칩) — 주소로 열 수 있게(Summary 어플라이언스 칸의 '지정 목록' 링크 · 5축 2회차)
  const [view, setView] = useHashTab({ base: ['tools', 'guestos'], valid: ['actual', 'manual', 'os', 'family', 'vcenter'], fallback: 'actual' });
  const [power, setPower] = useState('all'); // all | on | off
  const [kind, setKind] = useState('all');   // all | vm | template
  const [vmList, setVmList] = useState(null); // { label, q:{os|family} }
  const [openVc, setOpenVc] = useState(null); // vCenter별 뷰에서 펼친 행(OS 분해)
  const params = { ...(scope ? { vcenterId: scope } : {}), ...(power !== 'all' ? { power } : {}), ...(kind !== 'all' ? { kind } : {}) };
  const actualView = view === 'actual' || view === 'manual';
  const { loading, data, error } = useTool(actualView ? null : '/tools/guest-os', params);   // v3.71(5축 L10): 실제 설치 OS 보기에서는 부르지 않는다
  const viewBtn = (k, label) => <button key={k} className={view === k || (k === 'actual' && view === 'manual') ? 'login-btn' : 'logout-btn'} style={{ flex: 'none', padding: '7px 14px' }} onClick={() => setView(k)}>{label}</button>;
  if (actualView) {
    return (
      <>
        <div className="flex gap wrap" style={{ marginBottom: 10, alignItems: 'center' }}>
          {viewBtn('actual', '실제 설치 OS')}
          <span className="muted" style={{ fontSize: 12 }}>vCenter 설정값 기준:</span>
          {viewBtn('os', 'OS·버전별')}{viewBtn('family', '계열별')}{viewBtn('vcenter', 'vCenter별')}
        </div>
        <GuestOsActual key={scope || 'all'} scope={scope} chip0={view === 'manual' ? 'manual' : 'all'} onChip={(c) => { const want = c === 'manual' ? 'manual' : 'actual'; if (want !== view) setView(want); }} />{/* v3.71(5축 2회차 N2): 범위를 바꾸면 직전 범위의 목록을 들고 있지 않는다(새로 그린다) */}
      </>
    );
  }
  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} />;
  if (!data) return <Loading />;   // v3.71(5축 2회차 N1): 받은 것이 없으면 그리지 않는다(빈 data 로 data.items 를 읽어 화면이 깨졌다)
  const term = q.trim().toLowerCase();
  const num = (n) => (n || 0).toLocaleString();
  const countCell = (r, label, qq) => <button className="cell-link" title="대상 VM 보기 / CSV" onClick={() => setVmList({ label, q: qq })}>{r.total}</button>;
  // v2.328: 할당 코어(vCPU) 열 추가 — 사용자 요구('몇 개의 core 가 할당되어 있는지').
  const osCols = [
    { key: 'os', label: 'Guest OS (종류·버전)', render: (r) => <b>{r.os}</b> },
    { key: 'family', label: '계열', render: (r) => <span className="badge gray">{r.family}</span> },
    { key: 'total', label: 'VM 수', align: 'right', render: (r) => countCell(r, r.os, { os: r.os }) },
    { key: 'vcpu', label: '할당 vCPU', align: 'right', render: (r) => <span className="tabular">{allocText(r.vcpu, r.vcpuUnknown)}</span> },
    { key: 'on', label: 'On', align: 'right', render: (r) => <span className="badge green">{r.on}</span> },
    { key: 'off', label: 'Off', align: 'right', render: (r) => <span className="badge gray">{r.off}</span> },
  ];
  const famCols = [
    { key: 'family', label: 'OS 계열', render: (r) => <b>{r.family}</b> },
    { key: 'total', label: 'VM 수', align: 'right', render: (r) => countCell(r, r.family, { family: r.family }) },
    { key: 'vcpu', label: '할당 vCPU', align: 'right', render: (r) => <span className="tabular">{allocText(r.vcpu, r.vcpuUnknown)}</span> },
    { key: 'on', label: 'On', align: 'right', render: (r) => <span className="badge green">{r.on}</span> },
  ];
  const rows = view === 'vcenter'
    ? (data.byVcenter || []).filter((r) => !term || (r.name || r.id).toLowerCase().includes(term))
    : (view === 'os' ? data.items : data.families).filter((r) => !term || (r.os || r.family).toLowerCase().includes(term));
  return (
    <>
      <div className="kpis" style={{ marginBottom: 14 }}>
        <Card label="총 VM" value={data.total.toLocaleString()} meta={scope ? '선택 법인' : '전체 법인'} />
        <Card label="총 할당 vCPU" value={allocText(data.totalVcpu)} meta={data.vcpuUnknown > 0 ? `Guest 합계 · vCPU 미상 VM ${num(data.vcpuUnknown)}대 제외` : 'Guest 합계'} />
        <Card label="OS 종류(버전 포함)" value={data.distinctOs} />
        <Card label="OS 계열" value={data.families.length} meta={data.families.slice(0, 3).map((f) => f.family).join(' · ')} />
      </div>
      <div className="flex gap wrap" style={{ marginBottom: 8, alignItems: 'center' }}>
        {viewBtn('actual', '실제 설치 OS')}
        <span className="muted" style={{ fontSize: 12 }}>vCenter 설정값 기준:</span>
        <button className={view === 'os' ? 'login-btn' : 'logout-btn'} style={{ flex: 'none', padding: '7px 14px' }} onClick={() => setView('os')}>OS·버전별 ({data.items.length})</button>
        <button className={view === 'family' ? 'login-btn' : 'logout-btn'} style={{ flex: 'none', padding: '7px 14px' }} onClick={() => setView('family')}>계열별 ({data.families.length})</button>
        <button className={view === 'vcenter' ? 'login-btn' : 'logout-btn'} style={{ flex: 'none', padding: '7px 14px' }} onClick={() => setView('vcenter')}>vCenter별 ({(data.byVcenter || []).length})</button>
        <SearchBox className="input" style={{ maxWidth: 260 }} placeholder={view === 'vcenter' ? 'vCenter 이름 검색' : 'OS 이름 검색 (예: Windows, Ubuntu 22)'} value={q} onChange={setQ} />
        <span style={{ width: 8 }} />
        {/* v3.13.9: 이름과 버튼을 한 묶음(role=group)으로 — 400px 에서 '전원 [전체]' 다음 줄에 '켜짐 꺼짐 종류 [전체] …' 처럼 갈라져 켜짐 · 꺼짐이 '종류' 것처럼 보였다. 고른 버튼은 aria-pressed. */}
        <span role="group" aria-label="전원" className="flex" style={FILTER_GROUP}>
          <span className="muted" style={{ fontSize: 12 }}>전원</span>
          {[['all', '전체'], ['on', '켜짐'], ['off', '꺼짐']].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={power === k} className={power === k ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '6px 11px', fontSize: 12 }} onClick={() => setPower(k)}>{l}</button>
          ))}
        </span>
        <span role="group" aria-label="종류" className="flex" style={FILTER_GROUP}>
          <span className="muted" style={{ fontSize: 12 }}>종류</span>
          {[['all', '전체'], ['vm', 'VM'], ['template', '템플릿']].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={kind === k} className={kind === k ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '6px 11px', fontSize: 12 }} onClick={() => setKind(k)}>{l}</button>
          ))}
        </span>
      </div>
      {view === 'vcenter' ? (
        // vCenter별 — 각 행 클릭 시 그 vCenter의 OS별 VM 수·할당 vCPU 분해를 펼친다(사용자 요구).
        <div className="table-wrap">
          <STable>
            <thead><tr><th>vCenter (법인)</th><th style={{ textAlign: 'right' }}>VM 수</th><th style={{ textAlign: 'right' }}>할당 vCPU</th><th style={{ textAlign: 'right' }}>OS 종류</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={4} className="center muted" style={{ padding: 16 }}>표시할 vCenter가 없습니다.</td></tr>}
              {rows.map((vc) => (
                <React.Fragment key={vc.id}>
                  <tr style={{ cursor: 'pointer' }} onClick={() => setOpenVc(openVc === vc.id ? null : vc.id)}>
                    <td><b>{openVc === vc.id ? '▾ ' : '▸ '}{vc.name}</b>{vc.region ? <span className="muted" style={{ fontSize: 11 }}> · {vc.region}</span> : ''}</td>
                    <td style={{ textAlign: 'right' }} className="tabular">{num(vc.total)}</td>
                    <td style={{ textAlign: 'right' }} className="tabular">{allocText(vc.vcpu, vc.vcpuUnknown)}</td>
                    <td style={{ textAlign: 'right' }} className="muted">{(vc.os || []).length}</td>
                  </tr>
                  {openVc === vc.id && (
                    <tr><td colSpan={4} style={{ padding: 0 }}>
                      <STable style={{ width: '100%', background: 'rgba(255,255,255,.02)' }}>
                        <thead><tr><th style={{ paddingLeft: 24 }}>Guest OS</th><th>계열</th><th style={{ textAlign: 'right' }}>VM 수</th><th style={{ textAlign: 'right' }}>할당 vCPU</th></tr></thead>
                        <tbody>
                          {(vc.os || []).map((o) => (
                            <tr key={o.os}>
                              <td style={{ paddingLeft: 24 }}>{o.os}</td>
                              <td><span className="badge gray">{o.family}</span></td>
                              <td style={{ textAlign: 'right' }} className="tabular">
                                <button className="cell-link" title="대상 VM 보기 / CSV" onClick={(e) => { e.stopPropagation(); setVmList({ label: `${vc.name} · ${o.os}`, q: { vcenterId: vc.id, os: o.os } }); }}>{num(o.count)}</button>
                              </td>
                              <td style={{ textAlign: 'right' }} className="tabular">{allocText(o.vcpu, o.vcpuUnknown)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </STable>
                    </td></tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </STable>
        </div>
      ) : (
        <DataTable columns={view === 'os' ? osCols : famCols} rows={rows} initialSort={{ key: 'total', dir: 'desc' }} />
      )}
      {vmList && <GuestOsVmsModal label={vmList.label} params={{ ...params, ...vmList.q }} onClose={() => setVmList(null)} />}
    </>
  );
}

export function GuestOsVmsModal({ label, params, onClose }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [vcf, setVcf] = useState(''); // vCenter 필터(로드된 VM을 vCenter별로 보기)
  useEffect(() => {
    const qs = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v)).toString();
    fetchJson(`/tools/guest-os/vms${qs ? `?${qs}` : ''}`).then(setD).catch((e) => setErr(e.message));
  }, []);
  const allItems = d?.items || [];
  const vcenters = [...new Set(allItems.map((r) => r.vcenterId).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b)));
  const items = vcf ? allItems.filter((r) => r.vcenterId === vcf) : allItems;
  const exportCsv = () => {
    const head = ['vm', 'vcenter', 'cluster', 'host', 'cpu', 'memory_gb', 'disk_gb', 'ip', 'power'];
    const lines = [head.join(',')];
    for (const r of items) lines.push([r.name, r.vcenterId, r.cluster, r.host, r.cpu ?? '', r.memGB ?? '', r.diskGB ?? '', r.ip, r.powerState === 'POWERED_ON' ? 'On' : 'Off'].map(esc).join(','));   // v2.727(C-01): 못 읽은 용량은 빈 칸
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    saveBlob(blob, `guestos-${String(label).replace(/[^a-zA-Z0-9._\-가-힣]+/g, '_')}-${dayStamp()}.csv`);   // v3.71(반증 F): 한글 종류 이름('미상' · '기타')이 '_' 로 지워졌다
  };
  const cols = [
    { key: 'name', label: 'VM', render: (r) => <VmLink name={r.name} vcenterId={r.vcenterId} label={r.name} /> },
    { key: 'vcenterId', label: 'vCenter', render: (r) => <span className="muted">{r.vcenterId}</span> },
    { key: 'cluster', label: '클러스터', render: (r) => <span style={{ fontSize: 12 }}>{r.cluster || '—'}</span> },
    { key: 'host', label: '호스트', render: (r) => <span className="muted" style={{ fontSize: 12 }}>{r.host || '—'}</span> },
    // v3.28.1: 못 읽은 vCPU · 메모리는 서버가 null 로 준다 — '0' · 'null' 이 아니라 '—'(CSV 는 빈 칸).
    { key: 'cpu', label: 'CPU', align: 'right', render: (r) => (r.cpu == null ? <span className="muted" title="vCPU 수를 읽지 못했습니다(0 이 아닙니다)">—</span> : `${r.cpu}`) },
    { key: 'memGB', label: 'MEM(GB)', align: 'right', render: (r) => (r.memGB == null ? <span className="muted" title="메모리 크기를 읽지 못했습니다(0 GB 가 아닙니다)">—</span> : r.memGB) },
    { key: 'diskGB', label: 'DISK(GB)', align: 'right', render: (r) => (r.diskGB == null ? <span className="muted" title="디스크 용량을 읽지 못했습니다(0 GB 가 아닙니다)">—</span> : r.diskGB) },   // v2.727(C-01)
    { key: 'ip', label: 'IP', render: (r) => <span style={{ fontSize: 12 }}>{r.ip || '—'}</span> },
    { key: 'powerState', label: '전원', render: (r) => (r.powerState === 'POWERED_ON' ? <span className="badge green">On</span> : <span className="badge gray">Off</span>) },
  ];
  return (
    <Modal title={`대상 VM — ${label}`} onClose={onClose} width={1040} resizable minWidth={620} minHeight={380}>
      {err ? <ErrorBox message={err} /> : !d ? <Loading /> : (
        <>
          <div className="flex between" style={{ alignItems: 'center', marginBottom: 10, gap: 10, flexWrap: 'wrap' }}>
            <div className="flex" style={{ alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="muted" style={{ fontSize: 13 }}>
                대상 VM <b>{d.total.toLocaleString()}</b>개{d.total > (d.items?.length || 0) ? ` (상위 ${d.items.length} 로드)` : ''}
                {vcf ? <> · <b>{items.length.toLocaleString()}</b>개 표시</> : null}
              </span>
              {vcenters.length > 1 && (
                <label className="flex" style={{ alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <span className="muted">vCenter</span>
                  <Select value={vcf} onChange={(e) => setVcf(e.target.value)} style={{ padding: '4px 8px', fontSize: 12 }}>
                    <option value="">전체 ({vcenters.length})</option>
                    {vcenters.map((vc) => (
                      <option key={vc} value={vc}>{vc} ({allItems.filter((r) => r.vcenterId === vc).length})</option>
                    ))}
                  </Select>
                </label>
              )}
            </div>
            {canCsv() && <button className="logout-btn" style={{ flex: 'none', padding: '7px 14px' }} disabled={!items.length} onClick={exportCsv}>⬇ CSV 내보내기</button>}
          </div>
          <DataTable columns={cols} rows={items} initialSort={{ key: 'name', dir: 'asc' }} />
        </>
      )}
    </Modal>
  );
}

export function RealOs({ scope }) {
  const [st, setSt] = useState(null);     // /admin/os-scan status+settings
  const [rows, setRows] = useState(null);
  const [mm, setMm] = useState(false);    // 불일치만
  const [omitted, setOmitted] = useState(0); // v2.599: 조회 범위 밖이라 뺀 결과 수
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);

  // 112회차: 서버가 스캔 설정 파일을 못 읽은 동안 settings 는 기본값이다 — 못 읽은 값으로 채운 폼(그 위의 편집 포함)은 상태가 바뀐 조회에서 서버값으로 다시 채운다.
  //   표지(loadError)는 조회마다 새로 둔다(펼침 병합이라 예전 표지가 남지 않게).
  const loadStatus = () => fetchJson('/admin/os-scan').then((r) => {
    setSt((cur) => {
      const le = unreadMarkOf(r);
      const keep = !!cur?.dirty && !shouldReseed(unreadKind(unreadMarkOf(cur)), le);
      return { ...(cur || {}), ...r, loadError: le, dirty: keep, settings: keep ? cur.settings : r.settings };
    });
    setErr(null);
  }).catch((e) => setErr(e.message));
  // v2.611 WEB2611-07·08: 세대 가드(범위·필터를 바꾼 뒤 늦게 온 이전 응답은 버린다) +
  // 조회 실패를 '스캔 결과가 없습니다' 로 칠하지 않는다(직전 결과는 그대로 두고 배너로 말한다).
  const resGen = useRef(0);
  const [resErr, setResErr] = useState(null);
  // v2.612 RECENT2612-06: 행을 받은 조회 키 — 범위·필터를 바꾼 뒤 실패하면 이전 선택의 행을 새 선택 아래 두지 않는다.
  const rowsKey = useRef(null);
  const loadResults = () => {
    const gen = ++resGen.current;
    const params = { ...(scope ? { vcenterId: scope } : {}), ...(mm ? { mismatch: '1' } : {}) };
    const key = queryKey(params);
    return fetchJson(`/admin/os-scan/results?${new URLSearchParams(params)}`)
      .then((r) => { if (gen !== resGen.current) return; rowsKey.current = key; setRows(r.items || []); setOmitted(Number(r.omittedOutOfScope) || 0); setResErr(null); })
      .catch((e) => {
        if (gen !== resGen.current) return;
        if (!keepRowsOnError(rowsKey.current, key)) { rowsKey.current = null; setRows(null); setOmitted(0); }
        setResErr(e?.message || String(e));
      });
  };
  useEffect(() => { loadStatus(); /* eslint-disable-next-line */ }, []);
  useEffect(() => { loadResults(); }, [scope, mm]);

  // 점검 4회차: 수집 점검 카드는 별개 API(/admin/os-scan/probe)를 쓴다 — 게스트 스캔 상태 조회가 실패 · 로딩 중이어도 가리지 않는다.
  if (err) return <><RealOsProbe scope={scope} /><ErrorBox message={err} /></>;
  if (!st) return <><RealOsProbe scope={scope} /><Loading /></>;
  const s = st.settings || {};
  const setS = (patch) => setSt((cur) => ({ ...cur, dirty: true, settings: { ...cur.settings, ...patch } }));

  const unread = unreadMarkOf(st);
  const saveLocked = saveLockedByUnread(unread);   // 112회차: 설정 파일 읽기 오류 동안 저장 잠금(서버도 503)
  const saveSettings = async () => { if (saveLocked) return; setBusy('save'); setMsg(null); try { const r = await putJson('/admin/os-scan/settings', s); setSt((c) => ({ ...c, ...r, loadError: null, dirty: false })); setMsg('저장됨'); } catch (e) { setMsg(e.message); } finally { setBusy(''); } };
  const runNow = async () => { setBusy('run'); setMsg(null); try { const r = await postJson('/admin/os-scan/run', scope ? { vcenterId: scope } : {}); setMsg(r.ok ? `스캔 완료 — 탐지 ${r.found ?? 0}건${Number.isSafeInteger(r.toolsCovered) && r.toolsCovered > 0 ? ` · Tools 보고로 확인돼 건너뜀 ${r.toolsCovered.toLocaleString('en-US')}대` : ''}` : `오류: ${r.reason || '실패'}`); await loadStatus(); await loadResults(); } catch (e) { setMsg(e.message); } finally { setBusy(''); } };
  const exportCsv = async () => {
    const qs = new URLSearchParams({ ...(scope ? { vcenterId: scope } : {}), ...(mm ? { mismatch: '1' } : {}) }).toString();
    // v2.602(감사 WEB2602-01): downloadFile 이 res.ok 를 본다 — 실패(409·403·5xx)의 오류 JSON 을 파일로 저장하지 않고 사유를 화면에 말한다.
    try { await downloadFile(`/admin/os-scan/results.csv${qs ? `?${qs}` : ''}`, `real-os-${dayStamp()}.csv`); } catch (e) { setMsg(downloadFailText(e)); }
  };

  const sum = st.summary || {};
  const cols = [
    { key: 'vmName', label: 'VM', render: (r) => <VmLink name={r.vmName} vcenterId={r.vcenterId} label={r.vmName} /> },
    { key: 'vcenterId', label: 'vCenter', render: (r) => <span className="muted">{r.vcenterId}</span> },
    { key: 'host', label: '호스트', render: (r) => <span className="muted" style={{ fontSize: 12, maxWidth: 160, display: 'inline-block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'bottom' }} title={r.host}>{r.host || '—'}</span> },
    // v2.977(전체 점검): 긴 OS 이름이 한 줄로 이어져 1440px 에서 '불일치' · '스캔' 열이 가로 스크롤 뒤로 갔다 — 두 칸을 접는다
    { key: 'esxiGuestOS', label: 'ESXi 보고', render: (r) => <span style={{ fontSize: 12, display: 'inline-block', whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: 150 }}>{r.esxiGuestOS || '—'}</span> },
    // v2.742 VC-04: 스캔이 실패해도 직전에 읽은 OS 는 남는다 — 그 값이 '마지막으로 읽은 값' 임을 같은 칸이 말한다(지금 읽은 척하지 않는다).
    { key: 'os', label: '실제 OS', render: (r) => (r.os
      ? <span style={{ display: 'inline-block', whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: 210 }}><b>{r.os}</b>{r.error ? <span className="badge amber" style={{ marginLeft: 6 }} title={`최근 스캔 실패: ${r.error}${r.okAt ? ` · 마지막 성공 ${new Date(r.okAt).toLocaleString('ko-KR')}` : ''}`}>최근 실패 · 이전 값</span> : null}</span>
      : <span className="badge red" title={r.error}>실패</span>) },
    { key: 'osVersion', label: '버전', render: (r) => r.osVersion || '—' },
    { key: 'family', label: '계열', render: (r) => r.family ? <span className="badge gray">{r.family}</span> : '—' },
    { key: 'mismatch', label: '불일치', sortValue: (r) => (r.mismatch ? 1 : 0), render: (r) => (r.mismatch ? <span className="badge amber">불일치</span> : (r.os ? <span className="badge green">일치</span> : '—')) },
    { key: 'at', label: '스캔', render: (r) => <span className="muted" style={{ fontSize: 11 }}>{r.at ? new Date(r.at).toLocaleString('ko-KR') : '—'}</span> },
  ];

  return (
    <>
      <RealOsProbe scope={scope} />
      <div className="kpis" style={{ marginBottom: 14 }}>
        <Card label="스캔된 VM" value={(sum.scanned ?? 0).toLocaleString()} meta={st.lastRun ? `마지막 ${new Date(st.lastRun).toLocaleString('ko-KR')}` : '아직 실행 안 함'} />
        <Card label="불일치(ESXi≠실제)" value={sum.mismatches ?? 0} accent={sum.mismatches ? 'var(--amber)' : ''} meta="ESXi 보고와 실제 설치 OS 차이" />
        <Card label="탐지 실패" value={sum.errors ?? 0} accent={sum.errors ? 'var(--red)' : ''} meta="계정/Tools/권한 등" />
        <Card label="계열 분포" value={(sum.byFamily || []).length} meta={(sum.byFamily || []).slice(0, 3).map((f) => `${f.family} ${f.count}`).join(' · ')} />
      </div>

      <div className="card" style={{ padding: 14, marginBottom: 12 }}>
        <SettingsUnreadBanner le={unread} what="실제 OS 스캔 설정" save="설정 저장" onRecheck={loadStatus} />
        <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>게스트 OS에서 <code>/etc/os-release</code>·<code>/etc/redhat-release</code>(Linux)·<code>Win32_OperatingSystem</code>(Windows)를 직접 읽어 <b>실제 설치 OS</b>를 확인합니다(ESXi 보고값과 별개). 계정은 <b>설정 › GPU 게스트 수집</b>의 OS별 계정을 사용합니다. 상단 <b>vCenter 선택</b>이 스캔 범위입니다.
          VMware Tools 가 스스로 보고한 OS 로 이미 확인된 VM 은 게스트에 로그인하지 않습니다(계정 잠금 위험을 줄입니다) — Summary · VM 목록은 Tools 보고를 먼저 쓰고, 이 스캔 결과는 Tools 보고가 없는 VM 의 보완 출처입니다.</p>
        <div className="flex gap wrap" style={{ alignItems: 'center', gap: 14 }}>
          <label className="flex gap" style={{ alignItems: 'center', cursor: 'pointer' }}><input type="checkbox" checked={!!s.enabled} onChange={(e) => setS({ enabled: e.target.checked })} /> <b>주기 스캔</b></label>
          {/* v3.13.7: 이름 · 칸 · 단위를 한 묶음(label)으로 — 400px 에서 줄이 바뀔 때 '분 최대' 처럼 앞 칸의 단위와 다음 칸의 이름이 한 줄에 붙고 칸과 떨어졌다. label 이라 칸의 이름도 된다.
              숫자 칸은 minWidth 0 — 전역 '.input { min-width: 220px }' 가 width 90 · 80 · 70 · 56 을 덮어 칸이 늘 220px 이었다. */}
          <label className="flex" style={FIELD}><span className="muted">주기</span><input className="input" type="number" min={5} style={{ width: 90, minWidth: 0 }} value={s.intervalMin} onChange={(e) => setS({ intervalMin: e.target.value })} /><span className="muted">분</span></label>
          <label className="flex" style={FIELD}><span className="muted">최대</span><input className="input" type="number" min={1} style={{ width: 80, minWidth: 0 }} value={s.maxVms} onChange={(e) => setS({ maxVms: e.target.value })} /><span className="muted">대/회</span></label>
          <label className="flex" style={FIELD}><span className="muted">재스캔</span><input className="input" type="number" min={0} style={{ width: 70, minWidth: 0 }} value={s.rescanDays} onChange={(e) => setS({ rescanDays: e.target.value })} /><span className="muted">일(0=안함)</span></label>
          <label className="flex" style={FIELD}><span className="muted">동시</span><input className="input" type="number" min={1} max={16} style={{ width: 56, minWidth: 0 }} value={s.concurrency} onChange={(e) => setS({ concurrency: e.target.value })} /></label>
        </div>
        <div className="flex gap" style={{ marginTop: 12, alignItems: 'center', flexWrap: 'wrap', rowGap: 8 }}>{/* v3.13.7 버튼 여러 개 행은 flexWrap — 400px 에서 '지금 스캔(전체 vCenter)' 이 세 줄로 접히고 오류 문구가 짓눌렸다 */}
          <button className="login-btn" style={{ flex: 'none', padding: '8px 16px' }} disabled={busy === 'save' || saveLocked} onClick={saveSettings}>설정 저장</button>
          <button className="logout-btn" style={{ padding: '8px 16px', flex: 'none', whiteSpace: 'nowrap' }} disabled={busy === 'run'} onClick={runNow}>{busy === 'run' ? '스캔 중…' : `지금 스캔 (${scope || '전체 vCenter'})`}</button>
          {st.fleetRunHidden ? <span className="muted" style={{ fontSize: 12 }}>마지막 실행 결과(탐지 수·오류·인증 정지)는 전 vCenter 기준이라 범위가 제한된 계정에는 표시하지 않습니다.</span> : null}
          {Number.isSafeInteger(st.lastToolsCovered) && st.lastToolsCovered > 0 ? <span className="muted" style={{ fontSize: 12 }}>마지막 실행에서 Tools 보고로 확인돼 조회하지 않은 VM {st.lastToolsCovered.toLocaleString('en-US')}대</span> : null}
          {st.lastErr ? <span className="muted" style={{ fontSize: 12, color: 'var(--amber)' }}>최근 오류: {st.lastErr.slice(0, 60)}</span> : null}
          {msg && <span className="muted" style={{ fontSize: 13 }}>{msg}</span>}
        </div>
        {/* v3.73(실제 OS 5단계): 위임(엣지) vCenter 는 그 법인 엣지가 로컬에서 조회해 결과만 올린다 — 엣지별 마지막 수신 상태(범위 계정에는 서버가 싣지 않는다) */}
        {osScanMissingLines(st.edgesMissing).length > 0 && (
          <div style={{ fontSize: 12, marginTop: 10, whiteSpace: 'normal', lineHeight: 1.55, overflowWrap: 'anywhere', minWidth: 0 }}>
            <div><b>보고 없는 엣지</b></div>
            {osScanMissingLines(st.edgesMissing).map((t) => <div key={t} style={{ color: 'var(--amber)' }}>{t}</div>)}
          </div>
        )}
        {/* 반증 D A1: 엣지 오류 · vCenter id 에 공백 없는 긴 조각(URL · FQDN)이 오면 400px 에서 페이지가 가로로 넘쳤다 — 아무 곳에서나 줄바꿈 */}
        {Array.isArray(st.edges) && st.edges.length > 0 && (
          <div style={{ fontSize: 12, marginTop: 10, whiteSpace: 'normal', lineHeight: 1.55, overflowWrap: 'anywhere', minWidth: 0 }}>
            <div><b>엣지 조회</b> <span className="muted">— 위임(엣지) vCenter 는 그 법인 엣지가 로컬에서 조회해 결과만 올립니다(이 포탈은 그 게스트에 로그인하지 않습니다). 위 설정이 엣지로 내려갑니다.</span></div>
            {osScanEdgeLines(st.edges).map((l) => (
              <div key={l.agent} style={{ marginTop: 4, minWidth: 0 }}>
                <b>{l.agent}</b> <span className="muted">{l.text}</span>
                {l.warn.map((w, i) => <div key={i} style={{ color: 'var(--amber)' }}>{w}</div>)}
              </div>
            ))}
          </div>
        )}
        {guestAuthLines(st.lastAuth).length > 0 && (
          <div style={{ fontSize: 12, marginTop: 10, whiteSpace: 'normal', lineHeight: 1.55 }}>
            {guestAuthLines(st.lastAuth).map((t, i) => <div key={i} className="muted"><BoldText text={t} /></div>)}
          </div>
        )}
      </div>

      <div className="flex gap wrap" style={{ marginBottom: 8, alignItems: 'center' }}>
        <button className={mm ? 'login-btn' : 'logout-btn'} style={{ flex: 'none', padding: '7px 14px' }} onClick={() => setMm((v) => !v)}>{mm ? '불일치만 ✓' : '불일치만 보기'}</button>
        <span className="muted" style={{ fontSize: 12 }}>{rows ? `${rows.length}건${omitted > 0 ? ` · 조회 범위 밖 ${omitted}건 제외` : ''}` : ''}</span>
        {canCsv() && <button className="logout-btn" style={{ flex: 'none', padding: '7px 14px', marginLeft: 'auto' }} disabled={!rows?.length} onClick={exportCsv}>⬇ CSV 내보내기</button>}
      </div>
      {resErr && <div className="banner warn" style={{ marginBottom: 8 }}>스캔 결과를 읽지 못했습니다: {resErr}{rows ? ' — 아래는 직전에 받은 결과입니다.' : ''}</div>}
      {!rows ? (resErr ? null : <Loading />) : rows.length === 0 ? <div className="card"><span className="muted">{mm ? '불일치 VM이 없습니다.' : '스캔 결과가 없습니다. ‘지금 스캔’을 실행하세요(계정은 GPU 게스트 수집 설정 사용).'}</span></div>
        : <DataTable columns={cols} rows={rows} initialSort={{ key: 'mismatch', dir: 'desc' }} />}
    </>
  );
}

import Select from '../../components/Select.jsx';
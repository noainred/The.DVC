import React, { useState } from 'react';
import {
  ResponsiveContainer, PieChart, Pie, Cell, Tooltip, Legend,
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
} from 'recharts';
import { usePolling } from '../api.js';
import SummaryOsActual from './SummaryOsActual.jsx';   // v3.71 실제 OS 4단계
import { Loading, ErrorBox, usageColor, Modal } from '../components/ui.jsx';
import { GuestOsVmsModal } from './SpecialTools.jsx';
import { STable } from '../components/STable.jsx';
import { unitText } from './unitText.js';
import { ratioOrNull, serverRatio, ratioLabel, ratioBadge, ratioKpi, numCell, RATIO_HI, capUnknownOf, capUnknownTitle } from './virtRatioText.js';
// v2.632(감사 WEB2632-01·02): 기여도 표·설치 용량 판정은 corpContribution.js 하나가 한다(v2.747 에 version_6/v6Data.js 에서 옮겼다).
import { corpContribution, contribNote, contribTotalLabel, dsUnknownMark, physStorageTB } from './corpContribution.js';
// v3.19.2: VM 할당 합(vCPU · 메모리)의 못 읽은 VM 표기 — 서버가 0 으로 더하지 않고 vcpuUnknown · ramUnknown 으로 센다(합이 null 이면 '—').
import { allocUnknownOf, allocCell, allocKpiSub, minMark, ratioKpiSub, ratioBadgeTitle, osAllocTotals as osAllocTotalsOf, axisLabel, axisHeightOf, axisAngleOf } from './summaryAllocText.js';
import Select from '../components/Select.jsx';

const OS_COLORS = {
  Windows: '#3b82f6', RHEL: '#ef4444', Ubuntu: '#f59e0b', CentOS: '#a855f7',
  SUSE: '#22c55e', Debian: '#ec4899', Other: '#64748b',
  // v3.71(실제 OS 4단계): 설정값 종류 이름이 판정 코어 이름으로 바뀌었다(osIdentity.configFamilyName) — 새 이름의 색. 모르는 이름은 회색.
  'Windows Server': '#3b82f6', 'Windows 10': '#60a5fa', 'Windows 11': '#93c5fd', 'Windows(7 · 8 · 8.1 · Vista · XP)': '#1d4ed8', '기타 Windows': '#64748b',
  'Red Hat Enterprise Linux': '#ef4444', 'Rocky Linux': '#14b8a6', 'AlmaLinux': '#ec4899', 'Oracle Linux': '#f43f5e', 'CentOS Stream': '#c084fc',
  'SUSE Linux Enterprise Server': '#22c55e', 'openSUSE Leap': '#4ade80', 'VMware Photon OS': '#22d3ee', 'Amazon Linux': '#f59e0b', 'Fedora': '#818cf8',
  '기타 Linux': '#94a3b8', '기타': '#64748b', '미상': '#475569',
};
const tipStyle = { background: '#0c1322', border: '1px solid #243049', borderRadius: 8, color: '#e6edf6', fontSize: 12 };
const itemStyle = { color: '#e6edf6' };
const labelStyle = { color: '#8b9bb4' };
const fmt = (n) => (n ?? 0).toLocaleString('en-US');
/** 값이 없으면 0 이 아니라 '—'(기여도 표 — 첫 수집 중·비활성 행은 모른다). */
const fmtOr = (n, d = 0) => (n == null || !Number.isFinite(Number(n)) ? '—' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));

/** 할당 합 칸의 흐린 표지('미상 N') — 못 읽은 VM 이 없으면 아무것도 그리지 않는다. */
function AllocMark({ cell }) {
  return cell.mark ? <span className="muted" style={{ fontSize: 11 }} title={cell.title}> · {cell.mark}</span> : null;
}

function Big({ label, value, unit, sub, accent, onClick }) {
  return (
    <div className="card kpi" onClick={onClick} style={onClick ? { cursor: 'pointer' } : undefined} title={onClick ? '클릭 시 vCenter별 상세 보기' : undefined}>
      <div className="label">{label}{onClick && <span style={{ marginLeft: 4, opacity: .6 }}>›</span>}</div>
      <div className="value" style={accent ? { color: accent } : undefined}>{value}{unit && <small> {unit}</small>}</div>
      {sub && <div className="meta">{sub}</div>}
    </div>
  );
}

/**
 * vCenter(법인)별 가상화율 상세 모달 — CPU(vCPU:물리코어)·메모리(할당RAM:물리RAM) 공용.
 * byVcenter 데이터로 클라이언트 계산. 제목 클릭 정렬. kind='cpu'|'mem'.
 */
function RatioModal({ rows, kind = 'cpu', onClose }) {
  const isMem = kind === 'mem';
  const [sort, setSort] = useState({ key: 'ratio', dir: 'desc' });
  // 분모가 0(호스트 없음 — 첫 수집 중·연결 실패)이면 비율은 null('—')이고 배지는 '미수집'(virtRatioText).
  // 2차 공통 기능 점검 10회차: 물리 용량을 못 읽은 호스트가 섞인 vCenter 는 분모가 부분 합이라 비율이 부푼다 — 판정하지 않는다('—' · 미수집 배지).
  const ratioOf = isMem
    ? (vc) => (capUnknownOf(vc) > 0 ? null : ratioOrNull(vc.ramAllocatedGB, vc.memTotalGB))
    : (vc) => (capUnknownOf(vc) > 0 ? null : ratioOrNull(vc.vcpuAllocated, vc.cpuCores));
  // v3.19.2: 분자(할당 합)가 부분 합이면 비율은 최소값('≥') — 못 읽은 VM 수는 서버 vcpuUnknown · ramUnknown.
  const allocKind = isMem ? 'ram' : 'vcpu';
  const allocKey = isMem ? 'ramAllocatedGB' : 'vcpuAllocated';
  const base = (rows || []).map((vc) => ({ ...vc, ratio: ratioOf(vc) }));
  const list = [...base].sort((a, b) => {
    const va = a[sort.key], vb = b[sort.key];
    // null(미수집)은 방향과 무관하게 뒤로.
    if (va == null && vb != null) return 1;
    if (vb == null && va != null) return -1;
    const cmp = typeof va === 'string' ? String(va).localeCompare(String(vb)) : (va || 0) - (vb || 0);
    return sort.dir === 'asc' ? cmp : -cmp;
  });
  const HI = isMem ? RATIO_HI.mem : RATIO_HI.cpu;   // 높은 오버커밋 임계(메모리는 1.5:1, CPU는 4:1)
  const ratioColor = (r) => (r == null ? 'var(--text-dim)' : r > HI ? 'var(--amber)' : r > 0 ? 'var(--green)' : 'var(--text-dim)');
  const toggle = (key) => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 'asc' ? 'desc' : 'asc') : (key === 'name' ? 'asc' : 'desc') }));
  const arrow = (key) => (sort.key === key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '');
  const COLS = isMem
    ? [['name', 'vCenter(법인)', 'left'], ['vms', 'VM', 'right'], ['ramAllocatedGB', '할당 RAM(GB)', 'right'], ['memTotalGB', '물리 RAM(GB)', 'right'], ['ratio', '가상화율', 'right']]
    : [['name', 'vCenter(법인)', 'left'], ['vms', 'VM', 'right'], ['vcpuAllocated', '할당 vCPU', 'right'], ['cpuCores', '물리 코어', 'right'], ['ratio', '가상화율', 'right']];
  const title = isMem ? 'vCenter별 메모리 가상화율 (할당 RAM : 물리 RAM)' : 'vCenter별 가상화율 (vCPU : 물리코어)';
  const desc = isMem
    ? <>할당된 VM 메모리 ÷ 물리 RAM. <b style={{ color: 'var(--amber)' }}>1.5:1 초과</b>는 높은 오버커밋입니다(1.0 초과 = 물리 초과 할당).</>
    : <>할당된 vCPU ÷ 물리 코어 수. <b style={{ color: 'var(--amber)' }}>4:1 초과</b>는 높은 오버커밋입니다.</>;
  return (
    <Modal title={title} onClose={onClose} width={720} resizable minWidth={480} minHeight={360}>
      <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>{desc} <span style={{ opacity: .8 }}>제목을 클릭하면 정렬됩니다.</span></div>
      <div className="table-wrap" style={{ overflow: 'visible' }}>
        <STable>
          <thead><tr>
            {COLS.map(([key, label, align]) => (
              <th key={key} style={{ textAlign: align, cursor: 'pointer', userSelect: 'none' }} onClick={() => toggle(key)} title="클릭하여 정렬">{label}{arrow(key)}</th>
            ))}
            <th>오버커밋</th>
          </tr></thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={6} className="center muted" style={{ padding: 20 }}>데이터가 없습니다.</td></tr>}
            {list.map((vc) => (
              <tr key={vc.id}>
                {COLS.map(([key, , align]) => {
                  if (key === 'name') return <td key={key}><b>{vc.name}</b></td>;
                  if (key === 'ratio') return <td key={key} style={{ textAlign: 'right', fontWeight: 700, color: ratioColor(vc.ratio) }} className="tabular">{minMark(vc.ratio, allocUnknownOf(vc, allocKind))}{ratioLabel(vc.ratio)}</td>;
                  if (key === allocKey) { const cell = allocCell(vc[key], allocUnknownOf(vc, allocKind), allocKind); return <td key={key} style={{ textAlign: align }} className="tabular">{cell.text}<AllocMark cell={cell} /></td>; }
                  // 10회차 보완: 미상 호스트가 있으면 물리 칸은 부분 합이다 — 값 옆 '*' + 툴팁(판정은 위 ratioOf 가 보류).
                  const partial = (key === 'cpuCores' || key === 'memTotalGB') ? capUnknownTitle(vc) : null;
                  return <td key={key} style={{ textAlign: align }} className="tabular" title={partial || undefined}>{numCell(vc[key])}{partial && <span className="muted" style={{ marginLeft: 2 }}>*</span>}</td>;
                })}
                {(() => { const b = ratioBadge(vc.ratio, kind); return <td><span className={`badge ${b.cls}`} title={vc.ratio == null ? ratioBadgeTitle(vc, allocKind, capUnknownTitle(vc), '물리 자원(코어·RAM)을 아직 읽지 못해 판정하지 않았습니다(첫 수집 중 또는 연결 실패).') : undefined}>{b.text}</span></td>; })()}
              </tr>
            ))}
          </tbody>
        </STable>
      </div>
    </Modal>
  );
}

function CapacityBar({ label, usedLabel, totalLabel, pct }) {
  return (
    <div className="card">
      <div className="flex between" style={{ marginBottom: 8 }}>
        <b>{label}</b><span className="tabular" style={{ color: usageColor(pct ?? 0), fontWeight: 700 }}>{pct == null ? '—' : `${pct}%`}</span>
      </div>
      <div className="usage-bar" style={{ height: 12 }}>
        <span style={{ width: `${pct == null ? 0 : Math.min(pct, 100)}%`, background: usageColor(pct ?? 0) }} />
      </div>
      <div className="flex between meta" style={{ marginTop: 8, color: 'var(--text-dim)' }}>
        <span>사용 {usedLabel}</span><span>총 {totalLabel}</span>
      </div>
    </div>
  );
}

export default function Summary({ scope, onGotoTab }) {
  const [corp, setCorp] = useState(''); // '' = all 법인(vCenter)
  const [osPower, setOsPower] = useState('all'); // all | on | off
  const [osKind, setOsKind] = useState('all');   // all | vm | template
  const [osBasis, setOsBasis] = useState('actual');   // v3.71 실제 OS 4단계: actual(게스트가 보고한 실제 설치 OS — 시안 기본) | config(vCenter 설정값 — 예전 표)
  const [osNature, setOsNature] = useState('all');   // all | general | special(어플라이언스 · 시스템 VM) — 실제 설치 OS 기준에만
  const [showRatio, setShowRatio] = useState(false); // vCenter별 vCPU 가상화율 모달
  const [showMemRatio, setShowMemRatio] = useState(false); // vCenter별 메모리 가상화율 모달
  const [osDrill, setOsDrill] = useState(null); // Guest OS 계열 클릭 → 대상 VM 모달(계열명)
  const params = {
    ...scope, ...(corp ? { vcenterId: corp } : {}),
    ...(osPower !== 'all' ? { power: osPower } : {}),
    ...(osKind !== 'all' ? { kind: osKind } : {}),
  };
  const { data: s, error, loading } = usePolling('/summary', params, 15_000);
  const { data: vcList } = usePolling('/vcenters', {}, 60_000); // 법인 목록(필터)
  if (loading && !s) return <Loading />;
  // 데이터 보유 중 일시 폴링 오류로 전체 화면을 갈아치우지 않는다(고RTT 깜빡임 방지).
  if (error && !s) return <ErrorBox message={error} />;
  if (!s) return null;

  const c = s.counts, comp = s.compute, st = s.storage, al = s.allocation;
  // v2.771(점검 R6-F3-2): 용량 미상 호스트 수(서버 allocation.hostsCapacityUnknown — 있으면 오버커밋 두 비율이 null).
  const capUnknown = Number(al?.hostsCapacityUnknown) > 0 ? Number(al.hostsCapacityUnknown) : 0;
  const capUnknownSub = `용량을 못 읽은 호스트 ${capUnknown.toLocaleString()}대 — 판정 보류`;
  const osPie = s.osDistribution.map((o) => ({ ...o, fill: OS_COLORS[o.name] || '#64748b' }));

  const vcCols = [
    { key: 'name', label: 'vCenter' },
    { key: 'region', label: '리전' },
    { key: 'hosts', label: '호스트', align: 'right' },
    { key: 'vms', label: 'VM', align: 'right' },
    { key: 'cpuCores', label: 'CPU 코어', align: 'right' },
    { key: 'vcpuAllocated', label: 'vCPU 할당', align: 'right' },
    { key: 'memTotalGB', label: 'RAM(GB)', align: 'right' },
    { key: 'ramAllocatedGB', label: 'RAM 할당(GB)', align: 'right' },
    { key: 'storageTotalTB', label: '스토리지(TB)', align: 'right' },
    { key: 'provisionedTB', label: '프로비저닝(TB)', align: 'right' },
  ];
  // totals row — v2.632(WEB2632-02): 첫 수집 중·비활성·보관 인벤토리 없는 연결 불가 행은 서버가 0 으로 채워 보낸다.
  //   그 0 은 값이 아니라 '모른다' 이므로 corpContribution 으로 행을 '—' 로 바꾸고 합계에서 뺀 뒤 개수를 밝힌다.
  const contrib = corpContribution(s);
  const totals = contrib.total;
  const stPhys = physStorageTB(st); // v2.632(AX1-2632-04·WEB2632-01): 설치 용량 전체(미상 DS 포함)

  const osAlloc = s.osAllocation || [];
  // v3.19.2: 합계 행은 읽은 행만 더한다(vcpu · ramGB 가 null 인 OS 는 0 이 아니다) — summaryAllocText.osAllocTotals.
  const osAllocTotals = osAllocTotalsOf(osAlloc);
  // v3.19.2: 전체 합계에서 vCPU · 메모리를 못 읽어 뺀 VM 수(서버 allocation.vcpuUnknown · ramUnknown).
  const vcpuUnk = allocUnknownOf(al, 'vcpu');
  const ramUnk = allocUnknownOf(al, 'ram');
  const corpName = corp ? (vcList || []).find((v) => v.id === corp)?.name || corp : '전체 법인';

  return (
    <>
      {error && <div className="card" style={{ marginBottom: 8, padding: '8px 12px', color: 'var(--red)', fontSize: 12 }}>일시적 갱신 오류: {String(error.message || error)} — 직전 데이터를 표시 중입니다.</div>}
      <div className="flex between wrap" style={{ marginBottom: 4, alignItems: 'center' }}>
        <div className="section-title" style={{ margin: '6px 0' }}>전체 통합 합계 {corp ? `— ${corpName}` : '(모든 vCenter 자원 SUM)'}</div>
        <label className="flex gap" style={{ alignItems: 'center', fontSize: 13 }}>
          <span className="muted">법인 필터</span>
          <Select className="select" value={corp} onChange={(e) => setCorp(e.target.value)}>
            <option value="">전체 법인</option>
            {(vcList || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
        </label>
      </div>
      {/* 전체 통합 합계 — 화면 폭에 맞춰 모든 타일을 항상 '1줄'에 맞춘다(줄바꿈 없이 균등 축소). */}
      <div className="kpis kpis-1row">
        <Big label="vCenter" value={fmt(c.vcenters)} sub={`연결 ${c.vcentersConnected} · 클러스터 ${c.clusters}`} accent="var(--accent-2)" />
        <Big label="전체 호스트(ESXi)" value={fmt(c.hosts)} sub={`정상 ${c.hostsConnected} · 점검 ${c.hostsMaintenance} · 끊김 ${c.hostsDisconnected}`} />
        <Big label="전체 가상머신(VM)" value={fmt(c.vms)} sub={`구동 ${fmt(c.vmsPoweredOn)} · 정지 ${fmt(c.vmsPoweredOff)}`} accent="var(--green)" />
        <Big label="전체 데이터스토어" value={fmt(c.datastores)} sub={`네트워크 ${fmt(c.networks)}개`} />
        <Big label="전체 CPU 코어" value={fmt(comp.cpuCores)} sub={`${fmt(comp.cpuTotalGhz)} GHz 물리 용량`} />
        <Big label="전체 메모리" value={fmt(comp.memTotalGB)} unit="GB" sub={`≈ ${(comp.memTotalGB / 1024).toFixed(1)} TB`} />
        <Big label="전체 스토리지" value={fmtOr(stPhys)} unit={stPhys == null ? undefined : 'TB'} sub={`여유 ${unitText(st.freeTB, ' TB')}${st.usageUnknown ? ` · 여유·사용률은 사용량 모름 DS ${st.usageUnknown}개 제외` : ''}`} />
        {s.power?.reporting > 0 && (
          <Big label="총 소비전력" value={fmt(s.power.kw)} unit="kW" accent="var(--amber)" sub={`${fmt(s.power.reporting)}개 호스트 · 연 ≈ ${fmt(s.power.annualMwh)} MWh`} />
        )}
        <Big label="활성 알람" value={fmt(c.alarms)} accent={c.alarmsCritical ? 'var(--red)' : 'var(--amber)'} sub={`위험 ${c.alarmsCritical} · 경고 ${c.alarmsWarning}`} />
      </div>

      <div className="section-title">물리 자원 사용량 (호스트 기준 합계)</div>
      <div className="grid cols-3">
        <CapacityBar label="CPU" pct={comp.cpuUsagePct} usedLabel={`${fmt(comp.cpuUsedGhz)} GHz`} totalLabel={`${fmt(comp.cpuTotalGhz)} GHz`} />
        <CapacityBar label="메모리" pct={comp.memUsagePct} usedLabel={`${fmt(comp.memUsedGB)} GB`} totalLabel={`${fmt(comp.memTotalGB)} GB`} />
        <CapacityBar label="스토리지" pct={st.usagePct} usedLabel={`${st.usedTB} TB`} totalLabel={`${st.capacityTB} TB${st.usageUnknown ? ` (사용량 읽은 DS · 모름 ${st.usageUnknown}개 제외)` : ''}`} />
      </div>

      <div className="section-title">VM 할당 합계 &amp; 오버커밋</div>
      <div className="kpis">
        {/* v2.771(점검 R6-F3-2): 용량을 못 읽은 호스트(REST 폴백)가 있으면 서버가 두 비율을 null 로 준다(분모만 빠진 비율은 틀린 값) —
            '—' 와 함께 그 이유(용량 미상 호스트 수)를 말한다. 물리 코어·RAM 합계는 읽은 호스트만의 합임을 밝힌다. */}
        {/* v3.19.2: 못 읽은 VM 은 합에서 뺐다(0 으로 채우지 않음) — 하나도 못 읽었으면 '—', 일부면 뺀 VM 수를 말하고 비율에는 '≥'(최소값). */}
        <Big label="할당된 vCPU 합계" value={fmtOr(al.vcpuAllocated)} sub={[`물리 코어 ${fmt(comp.cpuCores)}개${capUnknown ? `(용량 읽은 호스트만 · 미상 ${fmt(capUnknown)}대 제외)` : ''}`, allocKpiSub(al.vcpuAllocated, vcpuUnk, 'vcpu')].filter(Boolean).join(' · ')} accent="var(--accent)" />
        {(() => { const cr = serverRatio(al.vcpuPerCore, comp.cpuCores); const k = ratioKpi(cr, 'cpu'); return (
          <Big label="vCPU : 물리코어 비율" value={`${minMark(cr, vcpuUnk)}${ratioLabel(cr)}`} sub={ratioKpiSub(cr, k, { allocated: al.vcpuAllocated, unknown: vcpuUnk, kind: 'vcpu', capSub: capUnknown ? capUnknownSub : null })} accent={k.accent} onClick={() => setShowRatio(true)} />
        ); })()}
        <Big label="할당된 RAM 합계" value={fmtOr(al.ramAllocatedGB)} unit={al.ramAllocatedGB == null ? undefined : 'GB'}
          sub={[al.ramOvercommitPct == null ? (capUnknown ? capUnknownSub : al.ramAllocatedGB == null ? '' : '물리 RAM 미수집') : comp.memTotalGB > 0 ? `물리 RAM의 ${minMark(al.ramOvercommitPct, ramUnk)}${al.ramOvercommitPct}%` : '물리 RAM 미수집', allocKpiSub(al.ramAllocatedGB, ramUnk, 'ram')].filter(Boolean).join(' · ')} accent="var(--purple)" />
        {(() => { const mr = serverRatio(al.ramOvercommitPct, comp.memTotalGB, 100); const k = ratioKpi(mr, 'mem'); return (
          <Big label="메모리 : 물리RAM 비율" value={`${minMark(mr, ramUnk)}${ratioLabel(mr)}`}
            sub={ratioKpiSub(mr, k, { allocated: al.ramAllocatedGB, unknown: ramUnk, kind: 'ram', capSub: capUnknown ? capUnknownSub : null })}
            accent={k.accent} onClick={() => setShowMemRatio(true)} />
        ); })()}
        {/* v2.727(C-01): 용량을 못 읽은 VM 은 합계에서 뺐다(0 으로 채우지 않음) — 그 수를 한 줄로 말한다. */}
        <Big label="프로비저닝 스토리지" value={fmt(al.provisionedStorageTB)} unit="TB" sub={`VM 디스크 할당 총량${al.vmStorageUnknown ? ` · 용량 미상 VM ${al.vmStorageUnknown}대 제외` : ''}`} accent="var(--accent-2)" />
        <Big label="호스트당 평균 VM" value={al.avgVmPerHost} sub={`전체 ${fmt(c.vms)} VM / ${fmt(c.hosts)} 호스트`} />
      </div>

      <div className="section-title">OS별 할당 자원 합계 {corp ? `— ${corpName}` : ''}</div>
      {/* v3.71(실제 OS 4단계 — 시안 docs/design/real-os/Main.dc.html): 기준 전환. 실제 설치 OS 는 전체 폭 카드(SummaryOsActual), vCenter 설정값은 예전 표 + 그래프. */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="flex between wrap" style={{ gap: 8, alignItems: 'center' }}>
          <b>OS 종류 · 버전별 vCPU · 메모리 · 디스크 합계</b>
          <div className="flex gap wrap" style={{ alignItems: 'center' }}>
            <div role="group" aria-label="합계 기준" style={{ display: 'inline-flex', border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
              {[['actual', '실제 설치 OS'], ['config', 'vCenter 설정값']].map(([k, t]) => (
                <button key={k} type="button" aria-pressed={osBasis === k} onClick={() => setOsBasis(k)}
                  style={{ border: 0, padding: '5px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer', background: osBasis === k ? 'var(--accent)' : 'transparent', color: osBasis === k ? '#fff' : 'inherit' }}>{t}</button>
              ))}
            </div>
            <Select sort={false} className="select" value={osPower} onChange={(e) => setOsPower(e.target.value)} style={{ fontSize: 12, padding: '4px 8px' }}>
              <option value="all">전원 전체</option>
              <option value="on">On만</option>
              <option value="off">Off만</option>
            </Select>
            <Select sort={false} className="select" value={osKind} onChange={(e) => setOsKind(e.target.value)} style={{ fontSize: 12, padding: '4px 8px' }}>
              <option value="all">VM+템플릿</option>
              <option value="vm">VM만</option>
              <option value="template">템플릿만</option>
            </Select>
            {osBasis === 'actual' && (
              <Select sort={false} className="select" value={osNature} onChange={(e) => setOsNature(e.target.value)} style={{ fontSize: 12, padding: '4px 8px' }}>
                <option value="all">전체 VM</option>
                <option value="general">일반 VM 만</option>
                <option value="special">어플라이언스 · 시스템 VM 만</option>
              </Select>
            )}
          </div>
        </div>
        {osBasis === 'actual' && <div style={{ marginTop: 10 }}><SummaryOsActual params={params} nature={osNature} /></div>}
      </div>
      {osBasis === 'config' && (
      <div className="grid cols-2">
        <div className="card">
          <div className="flex between wrap" style={{ marginBottom: 8, gap: 8, alignItems: 'center' }}>
            <b>vCenter 설정값 기준 — OS별 vCPU · 메모리 · 디스크 합계</b>
            <div className="flex gap wrap" style={{ alignItems: 'center' }}>
              <span className="muted" style={{ fontSize: 12 }}>{osAlloc.length} OS · {fmt(osAllocTotals.vms)} VM</span>
            </div>
          </div>
          <div className="table-wrap">
            <STable>
              <thead><tr>
                <th>Guest OS</th><th className="right">VM</th><th className="right">vCPU</th><th className="right">메모리(GB)</th><th className="right">디스크(GB)</th>
              </tr></thead>
              <tbody>
                {osAlloc.map((o) => (
                  <tr key={o.name}>
                    <td><span className="dot" style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 9, marginRight: 6, background: OS_COLORS[o.name] || '#64748b' }} />{o.name}</td>
                    <td className="right tabular">{fmt(o.vms)}</td>
                    {(() => { const cell = allocCell(o.vcpu, allocUnknownOf(o, 'vcpu'), 'vcpu'); return <td className="right tabular" data-sort={cell.sort}>{cell.text}<AllocMark cell={cell} /></td>; })()}
                    {(() => { const cell = allocCell(o.ramGB, allocUnknownOf(o, 'ram'), 'ram'); return <td className="right tabular" data-sort={cell.sort}>{cell.text}<AllocMark cell={cell} /></td>; })()}
                    <td className="right tabular">{fmt(o.diskGB)}{o.storageUnknown ? <span className="muted" style={{ fontSize: 11 }} title="디스크 용량을 못 읽은 VM 은 이 값에서 뺐습니다(0 으로 채우지 않음)"> · 미상 {o.storageUnknown}</span> : null}</td>
                  </tr>
                ))}
                {osAlloc.length === 0 && <tr><td colSpan={5} className="center muted" style={{ padding: 20 }}>데이터 없음</td></tr>}
                <tr style={{ borderTop: '2px solid var(--accent)', fontWeight: 700 }}>
                  <td><b>합계</b></td>
                  <td className="right tabular">{fmt(osAllocTotals.vms)}</td>
                  {(() => { const cell = allocCell(osAllocTotals.vcpu, osAllocTotals.vcpuUnknown, 'vcpu'); return <td className="right tabular">{cell.text}<AllocMark cell={cell} /></td>; })()}
                  {(() => { const cell = allocCell(osAllocTotals.ramGB, osAllocTotals.ramUnknown, 'ram'); return <td className="right tabular">{cell.text}<AllocMark cell={cell} /></td>; })()}
                  <td className="right tabular">{fmt(osAllocTotals.diskGB)}</td>
                </tr>
              </tbody>
            </STable>
          </div>
        </div>

        <div className="card">
          <b>OS별 할당 자원 (정규화 비교)</b>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={osAlloc} margin={{ top: 14, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#243049" />
              {/* v3.71(반증 F · 2회차): 종류 이름이 판정 코어 이름으로 길어져 기울인 축 글자가 범례 · 이웃 글자와 겹치고 맨 왼쪽 글자가 잘렸다 — -45° · 14자 줄임 · 축 높이는 가장 긴 이름에 맞춘다(summaryAllocText.axisHeightOf · 전체 이름은 툴팁) */}
              <XAxis dataKey="name" stroke="#8b9bb4" fontSize={11} interval={0} angle={axisAngleOf(osAlloc)} textAnchor="end" height={axisHeightOf(osAlloc)} tickFormatter={axisLabel} />
              <YAxis stroke="#8b9bb4" fontSize={11} />
              <Tooltip contentStyle={tipStyle} itemStyle={itemStyle} labelStyle={labelStyle} cursor={{ fill: 'rgba(59,130,246,.08)' }}
                formatter={(v, n) => [fmt(v), n === 'vcpu' ? 'vCPU' : n === 'ramGB' ? 'RAM(GB)' : '디스크(GB)']} />
              <Legend wrapperStyle={{ fontSize: 12 }} formatter={(n) => (n === 'vcpu' ? 'vCPU' : n === 'ramGB' ? 'RAM(GB)' : '디스크(GB)')} />
              <Bar dataKey="vcpu" fill="#3b82f6" radius={[3, 3, 0, 0]} />
              <Bar dataKey="ramGB" fill="#a855f7" radius={[3, 3, 0, 0]} />
              <Bar dataKey="diskGB" fill="#22d3ee" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      )}

      <div className="grid cols-2" style={{ marginTop: 16 }}>
        <div className="card">
          <div className="flex between" style={{ marginBottom: 6 }}>
            <b>Guest OS 분포 (전체 VM)</b>
            <button className="tab" onClick={() => onGotoTab?.('vms')}>VM 보기 →</button>
          </div>
          <div className="muted" style={{ fontSize: 11, marginBottom: 2 }}>OS 계열을 클릭하면 해당 VM 목록을 vCenter별로 볼 수 있습니다.</div>
          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie data={osPie} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={60} outerRadius={95} paddingAngle={2}
                onClick={(slice) => slice?.name && setOsDrill(slice.name)} style={{ cursor: 'pointer' }}>
                {osPie.map((d, i) => <Cell key={i} fill={d.fill} style={{ cursor: 'pointer' }} />)}
              </Pie>
              <Tooltip contentStyle={tipStyle} itemStyle={itemStyle} labelStyle={labelStyle} formatter={(v, n) => [`${fmt(v)} VM`, n]} />
              <Legend wrapperStyle={{ fontSize: 12, cursor: 'pointer' }} onClick={(e) => e?.value && setOsDrill(e.value)} />
            </PieChart>
          </ResponsiveContainer>
        </div>

        <div className="card">
          <b>물리 용량 vs 할당 (오버커밋 시각화)</b>
          <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 18 }}>
            <OverBar title="CPU" physical={comp.cpuCores} physicalLabel={`${fmt(comp.cpuCores)} cores`}
              allocated={al.vcpuAllocated} allocatedLabel={al.vcpuAllocated == null ? '—' : `${minMark(al.vcpuAllocated, vcpuUnk)}${fmt(al.vcpuAllocated)} vCPU`} min={vcpuUnk > 0} />
            <OverBar title="메모리" physical={comp.memTotalGB} physicalLabel={`${fmt(comp.memTotalGB)} GB`}
              allocated={al.ramAllocatedGB} allocatedLabel={al.ramAllocatedGB == null ? '—' : `${minMark(al.ramAllocatedGB, ramUnk)}${fmt(al.ramAllocatedGB)} GB`} min={ramUnk > 0} />
            <OverBar title="스토리지" physical={stPhys} physicalLabel={unitText(stPhys, ' TB')}
              allocated={al.provisionedStorageTB} allocatedLabel={`${al.provisionedStorageTB} TB`} />
          </div>
        </div>
      </div>

      <div className="section-title">vCenter별 기여도 (사이트별 합계)</div>
      {/* v2.721(감사 R2-04): 표시 조건은 안내 문장 자체 — 전력만 빠진 경우(excluded·carried·dsUnknown 모두 0)도 말한다. */}
      {contribNote(contrib) && <div className="muted" style={{ fontSize: 12, margin: '0 0 6px' }}>{contribNote(contrib)}</div>}
      <div className="table-wrap">
        <STable>
          <thead><tr>{vcCols.map((col) => <th key={col.key} style={{ textAlign: col.align || 'left' }}>{col.label}</th>)}</tr></thead>
          <tbody>
            {contrib.rows.map((r) => (
              <tr key={r.id}>
                <td><b>{r.name}</b>{r.statusLabel && <span className="muted" style={{ fontSize: 11 }}> · {r.statusLabel}</span>}</td>
                <td>{r.region}</td>
                <td className="right tabular" data-sort={r.hosts ?? ''}>{fmtOr(r.hosts)}</td>
                <td className="right tabular" data-sort={r.vms ?? ''}>{fmtOr(r.vms)}</td>
                <td className="right tabular" data-sort={r.cpuCores ?? ''}>{fmtOr(r.cpuCores)}</td>
                {(() => { const cell = allocCell(r.vcpuAllocated, allocUnknownOf(r, 'vcpu'), 'vcpu'); return <td className="right tabular" data-sort={cell.sort}>{cell.text}<AllocMark cell={cell} /></td>; })()}
                <td className="right tabular" data-sort={r.memTotalGB ?? ''}>{fmtOr(r.memTotalGB)}</td>
                {(() => { const cell = allocCell(r.ramAllocatedGB, allocUnknownOf(r, 'ram'), 'ram'); return <td className="right tabular" data-sort={cell.sort}>{cell.text}<AllocMark cell={cell} /></td>; })()}
                <td className="right tabular" data-sort={r.storageTotalTB ?? ''}>{fmtOr(r.storageTotalTB, 1)}{dsUnknownMark(r) && <span className="muted" style={{ fontSize: 11 }} title="사용량을 못 읽은 데이터스토어는 이 값에서 뺐습니다"> · {dsUnknownMark(r)}</span>}</td>
                <td className="right tabular" data-sort={r.provisionedTB ?? ''}>{fmtOr(r.provisionedTB, 1)}{r.vmStorageUnknown > 0 && <span className="muted" style={{ fontSize: 11 }} title="디스크 용량을 못 읽은 VM 은 이 값에서 뺐습니다(0 으로 채우지 않음)"> · 미상 {r.vmStorageUnknown}</span>}</td>
              </tr>
            ))}
            <tr data-pin style={{ borderTop: '2px solid var(--accent)', fontWeight: 700 }}>
              <td><b>{contribTotalLabel(contrib)}</b></td><td className="muted">{s.byVcenter.length} vCenter</td>
              <td className="right tabular">{fmtOr(totals.hosts)}</td>
              <td className="right tabular">{fmtOr(totals.vms)}</td>
              <td className="right tabular">{fmtOr(totals.cpuCores)}</td>
              {(() => { const cell = allocCell(totals.vcpuAllocated, contrib.vcpuUnknown, 'vcpu'); return <td className="right tabular">{cell.text}<AllocMark cell={cell} /></td>; })()}
              <td className="right tabular">{fmtOr(totals.memTotalGB)}</td>
              {(() => { const cell = allocCell(totals.ramAllocatedGB, contrib.ramUnknown, 'ram'); return <td className="right tabular">{cell.text}<AllocMark cell={cell} /></td>; })()}
              <td className="right tabular">{fmtOr(totals.storageTotalTB, 1)}</td>
              <td className="right tabular">{fmtOr(totals.provisionedTB, 1)}</td>
            </tr>
          </tbody>
        </STable>
      </div>
      {showRatio && <RatioModal kind="cpu" rows={s.byVcenter} onClose={() => setShowRatio(false)} />}
      {showMemRatio && <RatioModal kind="mem" rows={s.byVcenter} onClose={() => setShowMemRatio(false)} />}
      {osDrill && (
        <GuestOsVmsModal
          label={`${osDrill}${corp ? ` — ${corpName}` : ''}`}
          params={{
            family: osDrill,
            ...(corp ? { vcenterId: corp } : {}),
            ...(osPower !== 'all' ? { power: osPower } : {}),
            ...(osKind !== 'all' ? { kind: osKind } : {}),
          }}
          onClose={() => setOsDrill(null)}
        />
      )}
    </>
  );
}

function OverBar({ title, physical, physicalLabel, allocated, allocatedLabel, min = false }) {
  // v2.632(AX1-2632-04): 물리 용량을 모르면(0·null) 비율은 0% 가 아니라 '—' 다.
  // v3.19.2: 할당 합을 못 읽었으면(null) 역시 '—'(0% 가 아니다). min: 할당이 부분 합(못 읽은 VM 제외)이면 '≥'.
  const phys = Number(physical) > 0 ? Number(physical) : 0;
  const max = Math.max(phys, Number(allocated) || 0, 1);
  const ratio = phys > 0 && allocated != null ? (Number(allocated) || 0) / phys : null;
  return (
    <div>
      <div className="flex between" style={{ fontSize: 12, marginBottom: 6 }}>
        <b>{title}</b>
        <span className="tabular" style={{ color: ratio > 1 ? 'var(--amber)' : 'var(--text-dim)' }}>
          할당/물리 {ratio == null ? '—' : `${min ? '≥ ' : ''}${Math.round(ratio * 100)}%`}
        </span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <div className="flex gap" style={{ alignItems: 'center' }}>
          <span className="muted" style={{ width: 56, fontSize: 11 }}>물리</span>
          <div className="usage-bar" style={{ flex: 1, height: 9 }}><span style={{ width: `${(phys / max) * 100}%`, background: 'var(--accent)' }} /></div>
          <span className="tabular" style={{ width: 92, textAlign: 'right', fontSize: 11 }}>{physicalLabel}</span>
        </div>
        <div className="flex gap" style={{ alignItems: 'center' }}>
          <span className="muted" style={{ width: 56, fontSize: 11 }}>할당</span>
          <div className="usage-bar" style={{ flex: 1, height: 9 }}><span style={{ width: `${((Number(allocated) || 0) / max) * 100}%`, background: ratio > 1 ? 'var(--amber)' : 'var(--purple)' }} /></div>
          <span className="tabular" style={{ width: 92, textAlign: 'right', fontSize: 11 }}>{allocatedLabel}</span>
        </div>
      </div>
    </div>
  );
}

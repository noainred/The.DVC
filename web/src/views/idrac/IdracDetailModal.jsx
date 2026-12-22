// IdracDetailModal.jsx — IdracAdmin.jsx(구 1,309줄)에서 분리(v2.292 모듈화 감사 1순위).
// 본문은 원본 459~787행 그대로 이동(기능 변화 없음).
//
// 분리 이유(감사 확정): 이 모달은 IdracAdmin 렌더에서 아예 사용되지 않고 HardwareTools.jsx 만
// 소비하는데, 그 import 하나 때문에 ① 1,309줄 뷰 파일 전체가 결합되고 ② IdracAdmin 모듈이
// Settings 청크와 SpecialTools 청크 양쪽의 공유 의존이 되어 특수기능 사용자에게 설정 화면
// 코드가 배달됐다(vite 코드 스플리팅 관점). 분리로 두 문제가 함께 해소된다.
//
// 컴팩트 후 이어받기 메모: views/idrac/ 디렉터리는 v2.292 에서 IdracAdmin 분할로 생성 —
// IdracDetailModal(HardwareTools 전용)·ScanJobLogModal·IdracScanJobs·IdracScanRanges(셸이 조립).
import React, { useEffect, useRef, useState } from 'react';
import { fetchJson, toolAllowed } from '../../api.js';
// 센서 탭 문구 판정(v2.493) — '값 없음' 을 '텔레메트리 미지원' 으로 단정하지 않게 순수 모듈로 고정.
import {
  cpuBadgeText, maxTempText, sampleCountText, emptyNote, latestTempRows, tempColorOf, fetchErrorNote,
  // v2.504 온도 장기 추이 — 판정·문구는 순수 모듈에서(테스트로 고정).
  TREND_RANGES, TREND_BUCKETS, trendRows, trendEmptyReason, trendBaselineNote, trendDetailNote,
} from './sensorText.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import EscClose from '../../components/EscClose.jsx';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend, Brush } from 'recharts';
import { fmtTrendTick } from '../tools/shared.jsx';   // ESXi 온도 추이와 **같은** 눈금 규칙(조작을 화면마다 다르게 만들지 않는다)
import { STable } from '../../components/STable.jsx';
import { unitText } from '../unitText.js';
import { bmcLabel } from '../tools/serverVendorText.js';
import { idracHostView } from './idracHostView.js';   // 69회차 R69W-3: 비정규 IPv4 주소에는 링크를 만들지 않는다
// v2.728: 부품 상태·링크·파트 장애 연결 문구(판정은 서버 — 여기는 색·문구만).
import { partStatusBadge, linkBadge, portSpeedText, partsHeadline, failedKindsNote, statusMissingNote, partFaultNote, PART_STATE_TEXT } from './hwStatusText.js';
import BoldText from '../../components/boldText.jsx';
import { holdText } from '../tools/partFaultText.js';
import { DiskBadServerPanel } from '../tools/DiskBadServerPanel.jsx'; // v3.8.0 디스크 이력 탭
import { backdropClose } from '../../components/backdropClose.js'; // 96회차(95회차 남긴 것 ①): 창 안에서 끌다 배경에서 떼면 닫히던 것 — 누름 · 뗌 모두 배경일 때만

const LINE_COLORS = ['#60a5fa', '#f87171', '#34d399', '#fbbf24', '#a78bfa', '#f472b6', '#22d3ee', '#fb923c', '#4ade80', '#e879f9', '#94a3b8', '#fca5a5'];
const FW_TYPE_ORDER = ['iDRAC', 'BIOS', 'NIC', 'Storage', 'GPU', 'PSU', 'Disk', 'CPLD', 'Driver', '기타'];

/**
 * 온도 **장기 추이** 차트(v2.504) — 사용자 요청 "idrac 에서 조사하는 온도를 차트로 보이게 해줘".
 * 참고 화면으로 첨부된 '특수 기능 › ESXi 온도'의 `5년 추이` 와 **같은 조작**(1일~5년 · 집계 단위 ·
 * 브러시 확대)을 쓴다 — 같은 일을 두 화면에서 다르게 만들지 않기 위해서다.
 *
 * 위쪽 '센서 차트' 와의 차이(둘 다 필요하다):
 *  · 센서 차트  = 인메모리 24시간 · 센서 **이름별** 상세 · 중앙이 직접 수집하는 서버만.
 *  · 이 차트    = metrics DB · 최대 5년 · **위임(엣지) 서버도 나온다**(그 서버는 위쪽 차트가 비어 있다).
 *
 * 정직성: 표본이 0/1개면 선을 그리지 않고 사유를 구분해 말한다. 수집 시작 이전 구간은 비워 둔다.
 */
function TempTrend({ serverId }) {
  const [days, setDays] = useState(7);
  const [bucket, setBucket] = useState('auto');
  const [hist, setHist] = useState(null);
  const [loading, setLoading] = useState(true);
  const gen = useRef(0);           // 세대 가드 — 늦은 응답이 최신 선택을 덮어쓰지 않게

  useEffect(() => {
    const my = ++gen.current;
    setLoading(true);
    const bq = bucket && bucket !== 'auto' ? `&bucket=${bucket}` : '';
    fetchJson(`/admin/idrac/${encodeURIComponent(serverId)}/temp-history?days=${days}${bq}`)
      .then((r) => { if (my === gen.current) { setHist(r); setLoading(false); } })
      // 오류를 삼키지 않는다(v2.493) — 사용자가 '수집 0' 과 '조회 실패' 를 구분할 수 있어야 한다.
      .catch((e) => { if (my === gen.current) { setHist({ error: e?.message || '조회 실패' }); setLoading(false); } });
  }, [serverId, days, bucket]);

  const { rows, kinds } = trendRows(hist, { fmt: (ts) => fmtTrendTick(ts, days) });
  const empty = trendEmptyReason(hist, { loading });
  const baseline = trendBaselineNote(hist, days);
  const detailNote = trendDetailNote(hist);

  return (
    <div style={{ marginTop: 18, borderTop: '1px solid var(--border,#243049)', paddingTop: 12 }}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
        온도 추이 <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>· 장기(최대 5년) · 위임 수집 서버 포함</span>
      </div>
      <div className="flex gap wrap" style={{ marginBottom: 8 }}>
        {TREND_RANGES.map(([d, l]) => (
          <button key={d} className={days === d ? 'login-btn' : 'logout-btn'} style={{ flex: 'none', padding: '6px 12px', fontSize: 12 }} onClick={() => setDays(d)}>{l}</button>
        ))}
      </div>
      <div className="flex gap wrap" style={{ marginBottom: 10, alignItems: 'center' }}>
        <span className="muted" style={{ fontSize: 12 }}>집계 단위(기준)</span>
        {TREND_BUCKETS.map(([b, l]) => (
          <button key={b} className={bucket === b ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '5px 11px', fontSize: 12 }} onClick={() => setBucket(b)}>{l}</button>
        ))}
        {rows.length ? <span className="muted" style={{ fontSize: 11 }}>{rows.length}개 구간</span> : null}
      </div>
      {loading ? <Loading label="온도 추이" />
        : empty ? <div className={empty.kind === 'error' ? 'badge amber' : 'muted'} style={{ fontSize: 12 }}>{empty.text}</div>
          : (
            <>
              <div style={{ width: '100%', height: 300 }}>
                <ResponsiveContainer>
                  <LineChart data={rows} margin={{ top: 4, right: 12, left: -10, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,.15)" />
                    <XAxis dataKey="t" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={40} />
                    <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} width={40} unit="℃" domain={['auto', 'auto']} />
                    <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    {kinds.map((k) => (
                      <Line key={k.key} type="monotone" dataKey={k.key} name={k.label} stroke={k.color}
                        dot={false} strokeWidth={1.8} isAnimationActive={false} connectNulls={false} />
                    ))}
                    <Brush dataKey="t" height={22} stroke="#6366f1" travellerWidth={8} tickFormatter={() => ''} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="muted" style={{ fontSize: 11, marginTop: 4, textAlign: 'center' }}>아래 막대를 드래그하면 구간을 좁혀 스크롤·확대해 볼 수 있습니다.</div>
            </>
          )}
      {baseline && <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{baseline}</div>}
      {detailNote && <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>{detailNote}</div>}
    </div>
  );
}

/**
 * v2.728 — 하드웨어 탭 맨 위 '부품 상태'(사용자 요청 "서버 장애 파트(CPU, Memory, disk 등)에 장애가 발생해도 확인되게").
 * 요약·장애 목록은 서버(idrac/serverParts.js — 파트 장애 추출기·판정 그대로, **표시 전용**)가 주고, 기록·알림은 기존 파트 장애
 * 기능이 맡는다(꺼져 있으면 그렇게 말한다). 판정 불가(인벤토리 없음·장비 불통·구버전 엣지)는 0 건이라 말하지 않는다.
 */
function PartsSummary({ resp }) {
  if (!resp) return null;
  const p = resp.parts;
  const head = partsHeadline(p);
  const failed = failedKindsNote(p);
  const pf = partFaultNote(resp.partFault, { allowed: toolAllowed('part-faults') });
  const faults = Array.isArray(p?.faults) ? p.faults : [];
  const open = Array.isArray(resp.partFault?.open) ? resp.partFault.open : [];
  const toneColor = { red: 'var(--red)', amber: 'var(--amber)', green: 'var(--green)', gray: 'rgba(148,163,184,.5)' };
  return (
    <div className="card" style={{ padding: '10px 12px', marginBottom: 12, borderLeft: `3px solid ${toneColor[head.tone] || toneColor.gray}`, whiteSpace: 'normal' }}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>부품 상태</div>
      <div style={{ fontSize: 12.5 }}><BoldText text={head.text} /></div>
      {failed && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{failed}</div>}
      {faults.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <STable className="data-table" minWidth={520} style={{ width: '100%', fontSize: 12.5 }}>
            <thead><tr><th style={{ textAlign: 'left' }}>상태</th><th style={{ textAlign: 'left' }}>종류</th><th style={{ textAlign: 'left' }}>부품</th><th style={{ textAlign: 'left' }}>장비 보고</th></tr></thead>
            <tbody>{faults.map((f, i) => (
              <tr key={`${f.kind}:${f.partId}:${i}`}>
                <td data-sort={f.state === 'fault' ? 0 : 1}><span className={`badge ${f.state === 'fault' ? 'red' : 'amber'}`}>{f.state === 'fault' ? '장애' : '경고'}</span></td>
                <td>{f.kindLabel}</td>
                <td><b>{f.label}</b>{f.detail ? <div className="muted" style={{ fontSize: 11 }}>{f.detail}</div> : null}</td>
                <td className="muted">{f.raw || '—'}</td>
              </tr>
            ))}</tbody>
          </STable>
          {p.faultsOmitted > 0 && <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>외 {p.faultsOmitted}개는 표시하지 않았습니다(상한).</div>}
        </div>
      )}
      {pf && (
        <div style={{ fontSize: 12, marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(148,163,184,.15)' }}>
          <BoldText text={pf.text} />
          {pf.link && <a href={pf.link} style={{ marginLeft: 8, color: 'inherit', textDecoration: 'underline dotted', textUnderlineOffset: 3 }}>{pf.linkText} ›</a>}
          {pf.hint && <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{pf.hint}</div>}
          {open.length > 0 && (
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {open.map((o, i) => (
                <li key={i} className="muted" style={{ fontSize: 11.5 }}>
                  <span className={`badge ${o.state === 'fault' ? 'red' : o.state === 'warn' ? 'amber' : 'gray'}`} style={{ fontSize: 10, marginRight: 4 }}>{o.state === 'fault' ? '장애' : o.state === 'warn' ? '경고' : o.state}</span>
                  {o.kindLabel} {o.label}{o.firstSeenAt ? ` · 열림 ${new Date(o.firstSeenAt).toLocaleString('ko-KR')}` : ''}{holdText(o.holdReason) ? ` · ${holdText(o.holdReason)}` : ''}
                </li>
              ))}
              {resp.partFault.omitted > 0 && <li className="muted" style={{ fontSize: 11 }}>외 {resp.partFault.omitted}건</li>}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// v2.731 A2-02 — 하위 시스템 롤업 배지. 스토리지·PSU 는 서버(idrac/invView.js partHealthRollup)가 원소 partState 로 다시 만든
//   `healthParts` 를 읽는다 — 예전 롤업은 상태를 못 읽은 부품을 초록 'OK', Critical 을 호박색 'Warning' 으로 접어 같은 탭의 부품 표와
//   반대를 말했다. 확인 불가는 회색(정상도 장애도 아니다), 원소가 없거나 빈 슬롯뿐이면 배지를 만들지 않는다.
//   전체·CPU·메모리는 장비가 보고한 Status.Health 원문 그대로다(예전과 같다).
const ROLLUP_TONE = Object.freeze({ ok: 'green', warn: 'amber', fault: 'red', unknown: 'gray' });
const ROLLUP_TEXT = Object.freeze({ ok: 'OK', warn: 'Warning', fault: 'Critical', unknown: '확인 불가' });
const ROLLUP_PART = Object.freeze({ psu: 'PSU', storage: '디스크' });
const ROLLUP_COUNT_ORDER = ['fault', 'warn', 'ok', 'unknown', 'absent'];

export function HealthRollupBadges({ inv }) {
  if (!inv || typeof inv !== 'object') return null;
  const h = inv.health && typeof inv.health === 'object' ? inv.health : {};
  const hp = inv.healthParts && typeof inv.healthParts === 'object' ? inv.healthParts : {};
  const raw = (k, v) => (typeof v === 'string' && v
    ? <span key={k} className={`badge ${/ok/i.test(v) ? 'green' : /warn/i.test(v) ? 'amber' : 'red'}`}>{k}: {v}</span>
    : null);
  const rolled = (k, key) => {
    const p = hp[key];
    if (!p || typeof p !== 'object') return raw(k, h[key]); // 판정이 실리지 않은 응답(부품 배열 없음)은 저장 글자 그대로
    if (!Object.hasOwn(ROLLUP_TONE, p.state || '')) return null;
    const c = p.counts && typeof p.counts === 'object' ? p.counts : {};
    const cnt = (x) => (typeof c[x] === 'number' && c[x] > 0 ? c[x] : 0);
    const total = ROLLUP_COUNT_ORDER.reduce((s, x) => s + cnt(x), 0);
    const breakdown = ROLLUP_COUNT_ORDER.filter((x) => cnt(x) > 0).map((x) => `${PART_STATE_TEXT[x]} ${cnt(x)}`).join(' · ');
    const tail = p.state === 'unknown'
      ? ' — 상태를 읽지 못한 부품이 있어 정상이라 말하지 않습니다(장애라는 뜻도 아닙니다)'
      : (cnt('unknown') > 0 ? ` — 상태를 읽지 못한 ${cnt('unknown')}개는 정상이라는 뜻이 아닙니다` : '');
    return (
      <span key={k} className={`badge ${ROLLUP_TONE[p.state]}`} title={`${ROLLUP_PART[key]} ${total}개 — ${breakdown || '—'}${tail}`}>
        {k}: {ROLLUP_TEXT[p.state]}
      </span>
    );
  };
  return (
    <div className="flex gap wrap" style={{ marginBottom: 12 }}>
      {raw('전체', h.overall)}
      {raw('CPU', h.processor)}
      {raw('메모리', h.memory)}
      {rolled('스토리지', 'storage')}
      {rolled('PSU', 'psu')}
    </div>
  );
}

/** iDRAC 에 실제로 접속하는 GET(GPU 프로브 · 인벤토리 새로 수집) — 길게 한 번만 기다린다(자동 재시도 금지: 앞 요청이 서버에서 계속 돈다). */
const LIVE_IDRAC_GET = { timeoutMs: 120_000, retries: 0 };

/** iDRAC 서버 상세 — 버전(iDRAC/BIOS/드라이버) + 온도센서·CPU 사용량 1분 시계열 차트. */
export function IdracDetailModal({ server, onClose }) {
  const [inv, setInv] = useState(null);
  const [invResp, setInvResp] = useState(null); // v2.728: 응답 전체(parts·partFault·remote·statusMissing)
  const [invErr, setInvErr] = useState(null);
  const [sensors, setSensors] = useState(null);
  const [sensErr, setSensErr] = useState(null); // 센서 조회 실패(수집 0 과 구분해 표시)
  const [tab, setTab] = useState('charts'); // charts | versions | gpu | disk(v3.8.0)
  const [gpuProbe, setGpuProbe] = useState(null); // null | 'loading' | result
  const [vh, setVh] = useState(null); // 서비스태그로 매칭된 vCenter 가상화 호스트
  // 132회차: GPU 프로브 · 인벤토리 새로 수집은 서버가 iDRAC 에 Redfish 요청 수십 개를 차례로 보낸다(요청마다 시한 15초 · 전체 시한 없음).
  //   기본 20초 시한 · 재시도 2회를 타면 20초를 넘는 순간 같은 수집이 그 iDRAC 에 세 번 겹쳐 시작됐다 — 넉넉히 한 번만 기다린다(캐시 조회는 기본 그대로).
  const runGpuProbe = () => { setGpuProbe('loading'); fetchJson(`/admin/idrac/${encodeURIComponent(server.id)}/gpu-probe`, {}, undefined, LIVE_IDRAC_GET).then(setGpuProbe).catch((e) => setGpuProbe({ ok: false, reason: e.message })); };
  const loadInv = (refresh) => fetchJson(`/admin/idrac/${encodeURIComponent(server.id)}/inventory${refresh ? '?refresh=1' : ''}`, {}, undefined, refresh ? LIVE_IDRAC_GET : {})
    .then((r) => { setInv(r.inventory); setInvResp(r); setInvErr(null); }).catch((e) => setInvErr(e.message));
  // v2.493: 오류를 삼키지 않는다 — 404/400/403 이 와도 예전에는 '아직 수집된 센서 샘플이 없습니다'
  // 와 똑같이 보여 '수집 0' 과 '조회 실패' 를 구분할 수 없었다.
  const loadSensors = () => fetchJson(`/admin/idrac/${encodeURIComponent(server.id)}/sensors?minutes=180`)
    .then((d) => { setSensors(d); setSensErr(null); })
    .catch((e) => setSensErr(e));
  useEffect(() => {
    loadInv(false); loadSensors();
    fetchJson(`/admin/idrac/${encodeURIComponent(server.id)}/vcenter-host`).then(setVh).catch(() => setVh(null));
    const t = setInterval(loadSensors, 30_000); return () => clearInterval(t); /* eslint-disable-next-line */
  }, [server.id]);

  const sensorNames = (sensors?.sensors || []).slice(0, 12);
  const fanNames = (sensors?.fanNames || []).slice(0, 12);
  const chartData = (sensors?.samples || []).map((s) => {
    const row = { t: new Date(s.t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }), cpu: s.cpu };
    for (const n of sensorNames) row[n] = s.temps?.[n] ?? null;
    for (const n of fanNames) row[`fan:${n}`] = s.fans?.[n] ?? null;
    return row;
  });
  const latest = sensors?.latest;
  const fwByType = {};
  for (const f of (inv?.firmware || [])) (fwByType[f.type] = fwByType[f.type] || []).push(f);
  const orderedTypes = Object.keys(fwByType).sort((a, b) => (FW_TYPE_ORDER.indexOf(a) + 1 || 99) - (FW_TYPE_ORDER.indexOf(b) + 1 || 99));

  return (
    <div className="modal-overlay" {...backdropClose(() => onClose())}>
      <EscClose onClose={onClose} />
      <div className="modal card" style={{ maxWidth: 980, width: '94vw' }}>
        <div className="flex between" style={{ marginBottom: 10, alignItems: 'center' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {/* v2.621(감사 WEB-04): 제목의 BMC 이름은 벤더 판정 한 곳(serverVendorText.bmcLabel)에서 — HPE 서버를 'iDRAC' 이라 부르지 않는다. */}
            <b style={{ fontSize: 15 }}>🖥 {server.name} — {bmcLabel(server)} 상세 / 센서</b>
            {/* iDRAC 접속 IP(v2.301, 사용자 요구) — vcenter-host 응답의 idracHost(등록 레코드 host).
                클릭 시 iDRAC 웹 UI(https)를 새 탭으로. 레거시 값에 프로토콜이 붙어 있어도 정리해 링크. */}
            {(() => {
              const { text: h, web, note } = idracHostView(vh?.idracHost);
              if (!h) return null;
              if (!web) return <span className="badge amber" style={{ fontSize: 12, fontFamily: 'ui-monospace, monospace', whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere' }} title={note || undefined}>iDRAC 주소: {h}{note ? ' — 링크 없음' : ''}</span>;
              return (
                <a className="badge blue" href={web} target="_blank" rel="noreferrer"
                  style={{ fontSize: 12, fontFamily: 'ui-monospace, monospace', textDecoration: 'none' }}
                  title="iDRAC 웹 화면을 새 탭으로 엽니다 (자체서명 인증서 경고가 나올 수 있음)">
                  🔗 iDRAC 접속: {h}
                </a>
              );
            })()}
          </span>
          <button className="logout-btn" onClick={onClose}>닫기</button>
        </div>

        {/* 물리 ↔ 가상화 브릿지: 서비스태그(= ESXi 일련번호)로 매칭된 vCenter 호스트 */}
        {vh && (
          <div className="card" style={{ padding: '10px 12px', marginBottom: 12, borderLeft: `3px solid ${vh.matched ? 'var(--accent, #60a5fa)' : 'rgba(148,163,184,.4)'}` }}>
            {vh.matched ? (
              <div className="flex between wrap gap" style={{ alignItems: 'center' }}>
                <div style={{ fontSize: 13 }}>
                  🖧 <b>연결된 vCenter 호스트</b>: <b style={{ color: 'var(--accent, #60a5fa)' }}>{vh.host.name}</b>
                  <span className="muted" style={{ marginLeft: 8 }}>
                    · vCenter <b>{vh.host.vcenterId || '—'}</b>
                    {vh.host.cluster ? <> · 클러스터 {vh.host.cluster}</> : null}
                    {vh.host.connectionState ? <> · {vh.host.connectionState}</> : null}
                  </span>
                  <span className="muted" style={{ marginLeft: 8, fontSize: 11 }}>(서비스태그 {vh.serviceTag} 일치)</span>
                </div>
                <div className="flex gap" style={{ fontSize: 12.5 }}>
                  <span className="muted">CPU <b style={{ color: 'var(--text)' }}>{unitText(vh.host.cpuUsagePct, '%')}</b></span>
                  <span className="muted">MEM <b style={{ color: 'var(--text)' }}>{unitText(vh.host.memUsagePct, '%')}</b></span>
                  <span className="muted">VM <b style={{ color: 'var(--text)' }}>{vh.host.vmCount ?? '—'}</b></span>
                </div>
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 12.5 }}>
                🔩 연결된 vCenter 호스트 없음 — 서비스태그 <b>{vh.serviceTag || '—'}</b>와 일치하는 ESXi 호스트가 없습니다(순수 베어메탈이거나 해당 vCenter 미수집).
              </div>
            )}
          </div>
        )}

        <div className="flex gap" style={{ marginBottom: 12 }}>
          <button className={tab === 'charts' ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '6px 14px' }} onClick={() => setTab('charts')}>📈 센서 차트(온도·CPU)</button>
          <button className={tab === 'versions' ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '6px 14px' }} onClick={() => setTab('versions')}>🏷 하드웨어 / 버전</button>
          <button className={tab === 'gpu' ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '6px 14px' }} onClick={() => { setTab('gpu'); if (!gpuProbe) runGpuProbe(); }}>🎮 GPU 수집 확인</button>
          {/* v3.8.0: 디스크 배드 섹터 이력 — 도구 키 'disk-bad' 가 막힌 계정에는 탭을 그리지 않는다(서버도 tools 권한 · 범위로 막는다). */}
          {toolAllowed('disk-bad') && <button className={tab === 'disk' ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '6px 14px' }} onClick={() => setTab('disk')}>💽 디스크 이력</button>}
          {tab === 'versions' && <button className="tab" style={{ flex: 'none', padding: '6px 12px' }} onClick={() => { setInv(null); loadInv(true); }}>↻ 즉시 재수집</button>}
        </div>

        {tab === 'charts' && (
          <div>
            <div className="flex gap wrap" style={{ marginBottom: 10 }}>
              <span className="badge blue">{cpuBadgeText(sensors)}</span>
              <span className="badge amber">{maxTempText(sensors)}</span>
              <span className="muted" style={{ fontSize: 12, alignSelf: 'center' }}>{sampleCountText(sensors)}</span>
            </div>
            {/* v2.493: 시계열이 없으면 빈 차트 틀을 두 개 띄우지 않는다 — 위임(엣지) 서버는
                중앙에 이력이 없어 늘 빈 틀이 됐다. 값은 아래 '현재값' 표로 보여준다. */}
            {chartData.length > 0 && (<>
            <div style={{ fontSize: 13, fontWeight: 700, margin: '6px 0' }}>CPU 사용량 (%)</div>
            <div style={{ width: '100%', height: 180 }}>
              <ResponsiveContainer>
                <LineChart data={chartData} margin={{ top: 4, right: 12, left: -10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,.15)" />
                  <XAxis dataKey="t" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={40} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#94a3b8' }} width={36} />
                  <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', fontSize: 12 }} />
                  <Line type="monotone" dataKey="cpu" name="CPU %" stroke="#60a5fa" dot={false} strokeWidth={2} isAnimationActive={false} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, margin: '12px 0 6px' }}>온도 센서 (℃) — {sensorNames.length}개</div>
            <div style={{ width: '100%', height: 240 }}>
              <ResponsiveContainer>
                <LineChart data={chartData} margin={{ top: 4, right: 12, left: -10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,.15)" />
                  <XAxis dataKey="t" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={40} />
                  <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} width={36} unit="℃" />
                  <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  {sensorNames.map((n, i) => (
                    <Line key={n} type="monotone" dataKey={n} stroke={LINE_COLORS[i % LINE_COLORS.length]} dot={false} strokeWidth={1.6} isAnimationActive={false} connectNulls />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
            </>)}
            {fanNames.length > 0 && (
              <>
                <div style={{ fontSize: 13, fontWeight: 700, margin: '12px 0 6px' }}>팬 속도 (RPM) — {fanNames.length}개</div>
                <div style={{ width: '100%', height: 200 }}>
                  <ResponsiveContainer>
                    <LineChart data={chartData} margin={{ top: 4, right: 12, left: -4, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,.15)" />
                      <XAxis dataKey="t" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={40} />
                      <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} width={46} />
                      <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', fontSize: 12 }} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      {fanNames.map((n, i) => (
                        <Line key={n} type="monotone" dataKey={`fan:${n}`} name={n} stroke={LINE_COLORS[i % LINE_COLORS.length]} dot={false} strokeWidth={1.4} isAnimationActive={false} connectNulls />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </>
            )}
            {/* 현재값 표(v2.493) — 차트는 시계열이 있어야 그려지지만, 최신 스냅샷만 있는 경우
                (위임 법인 엣지 수집)에도 **값은 보여준다**. 예전에는 이 경우 '센서 0개' 로만 보여
                같은 서버가 '법인별 온도' 에서는 정상 표시되는데 여기서는 수집이 멈춘 것처럼 보였다. */}
            {latestTempRows(sensors).length > 0 && (
              <>
                <div style={{ fontSize: 13, fontWeight: 700, margin: '12px 0 6px' }}>
                  현재값 — 온도 센서 {latestTempRows(sensors).length}개
                  {sensors?.latest?.t ? <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}> · {new Date(sensors.latest.t).toLocaleString('ko-KR')}</span> : null}
                </div>
                <div className="flex gap wrap">
                  {latestTempRows(sensors).map((r) => (
                    <span key={r.name} className="badge" style={{ fontSize: 11.5 }} title={`${r.name} ${r.celsius}℃`}>
                      <span className="muted">{r.name}</span>{' '}
                      <b style={{ color: tempColorOf(r.celsius), fontVariantNumeric: 'tabular-nums' }}>{r.celsius}℃</b>
                    </span>
                  ))}
                </div>
              </>
            )}
            {sensErr
              ? <div className="badge amber" style={{ fontSize: 12, marginTop: 8 }}>{fetchErrorNote(sensErr)}</div>
              : emptyNote(sensors) && <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>{emptyNote(sensors)}</div>}
            {/* 장기 추이(v2.504) — 위쪽 센서 차트는 인메모리 24시간이라 **위임(엣지) 서버는 늘 비어 있다**.
                이 차트는 metrics DB 계열을 쓰므로 그 서버들도 추이를 볼 수 있다. 둘 다 남겨 둔다:
                위쪽은 센서 이름별 상세(중앙 수집), 아래쪽은 최대 5년 장기(전 서버). */}
            <TempTrend serverId={server.id} />
          </div>
        )}

        {tab === 'versions' && (
          invErr ? <ErrorBox message={invErr} /> : !inv ? <Loading /> : (
            <div>
              <PartsSummary resp={invResp} />
              <HealthRollupBadges inv={inv} />
              <div className="spec-grid" style={{ marginBottom: 14 }}>
                <div><span className="muted">iDRAC 펌웨어</span><div><b>{inv.idrac?.firmwareVersion || '—'}</b> {inv.idrac?.model && <span className="muted">({inv.idrac.model})</span>}</div></div>
                <div><span className="muted">BIOS 버전</span><div><b>{inv.bios?.version || inv.system?.biosVersion || '—'}</b></div></div>
                <div><span className="muted">모델</span><div>{[inv.system?.manufacturer, inv.system?.model].filter(Boolean).join(' ') || '—'}</div></div>
                <div><span className="muted">서비스태그</span><div>{inv.system?.serviceTag || '—'}</div></div>
                {/* iDRAC 접속 IP(v2.301) — 헤더 배지와 동일 소스(vh.idracHost). 스펙 그리드에도 표기(사용자 요구 화면 위치). */}
                <div><span className="muted">iDRAC 접속(IP)</span><div>{(() => {
                  const { text: h, web, note } = idracHostView(vh?.idracHost);
                  if (!h) return '—';
                  if (!web) return <span title={note || undefined}><span style={{ fontFamily: 'ui-monospace, monospace', overflowWrap: 'anywhere' }}>{h}</span>{note && <span className="muted"> (링크 없음)</span>}</span>;
                  return <a href={web} target="_blank" rel="noreferrer" style={{ fontFamily: 'ui-monospace, monospace' }} title="iDRAC 웹 화면 새 탭">{h}</a>;
                })()}</div></div>
                <div><span className="muted">CPU</span><div>{inv.cpu?.model || '—'} {inv.cpu?.count ? <span className="muted">×{inv.cpu.count} · {inv.cpu.cores}C/{inv.cpu.threads}T</span> : ''}</div></div>
                <div><span className="muted">메모리</span><div>{inv.memory?.totalGiB ? `${inv.memory.totalGiB} GiB` : '—'}{inv.memoryDimms?.length ? <span className="muted"> · DIMM {inv.memoryDimms.length}</span> : ''}</div></div>
                {inv.powerCap?.limitWatts != null && <div><span className="muted">전력 한도</span><div>{inv.powerCap.limitWatts} W</div></div>}
              </div>
              {/* 까닭은 표 아래 한 줄로 — 칸 안에 넣으면 그 줄 전체가 높아져 다른 칸이 비어 보인다(69회차 화면 확인) */}
              {idracHostView(vh?.idracHost).note && <div className="muted" style={{ fontSize: 12, whiteSpace: 'normal', margin: '-6px 0 14px' }}>iDRAC 접속(IP): {idracHostView(vh?.idracHost).note}</div>}

              {statusMissingNote(invResp) && (
                <div className="card" style={{ padding: '8px 12px', marginBottom: 12, borderLeft: '3px solid var(--amber)', fontSize: 12.5, whiteSpace: 'normal' }}>{statusMissingNote(invResp)}</div>
              )}
              {(inv.psus || []).length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, margin: '6px 0' }}>전원공급장치(PSU) {inv.psus.length}</div>
                  <STable className="data-table" minWidth={560} style={{ width: '100%', fontSize: 13 }}>
                    <thead><tr><th style={{ textAlign: 'left' }}>이름</th><th style={{ textAlign: 'left' }}>모델</th><th style={{ textAlign: 'left' }}>용량/출력</th><th style={{ textAlign: 'left' }}>입력</th><th style={{ textAlign: 'left' }}>상태</th></tr></thead>
                    <tbody>{inv.psus.map((p, i) => {
                      const b = partStatusBadge(p);
                      return (
                        <tr key={i}><td>{p.name || '—'}</td><td className="muted">{p.model || '—'}</td>
                          <td className="tabular">{p.capacityWatts ? `${p.capacityWatts}W` : '—'}{p.outputWatts != null ? ` / ${p.outputWatts}W` : ''}</td>
                          <td className="tabular">{p.lineInputVoltage != null ? `${p.lineInputVoltage}V` : '—'}{p.inputWatts != null ? ` · ${p.inputWatts}W` : ''}</td>
                          <td data-sort={b.state}><span className={`badge ${b.cls}`} title={b.title}>{b.text}</span></td></tr>
                      );
                    })}</tbody>
                  </STable>
                </div>
              )}

              {(inv.disks || []).length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, margin: '6px 0' }}>물리 디스크 {inv.disks.length} {inv.disks.some((d) => d.predictiveFailure) && <span className="badge red" style={{ marginLeft: 6 }}>⚠ SMART 예측 실패</span>}</div>
                  <div style={{ maxHeight: 200, overflow: 'auto' }}>
                    <STable className="data-table" style={{ width: '100%', fontSize: 13 }}>
                      <thead><tr><th style={{ textAlign: 'left' }}>디스크</th><th style={{ textAlign: 'left' }}>용량</th><th style={{ textAlign: 'left' }}>미디어</th><th style={{ textAlign: 'left' }}>상태</th></tr></thead>
                      <tbody>{inv.disks.map((d, i) => {
                        const b = partStatusBadge(d);
                        return (
                          <tr key={i}><td>{d.name || '—'}<div className="muted" style={{ fontSize: 11 }}>{d.model}</div></td>
                            <td className="tabular">{d.capacityGB != null ? `${d.capacityGB} GB` : '—'}</td>
                            <td className="muted">{d.media || '—'}{d.protocol ? ` · ${d.protocol}` : ''}</td>
                            <td data-sort={b.state}><span className={`badge ${b.cls}`} title={b.title}>{b.text}</span></td></tr>
                        );
                      })}</tbody>
                    </STable>
                  </div>
                </div>
              )}

              {(inv.gpus || []).length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, margin: '6px 0' }}>GPU(iDRAC 인식) {inv.gpus.length}</div>
                  <STable className="data-table" minWidth={420} style={{ width: '100%', fontSize: 13 }}>
                    <thead><tr><th style={{ textAlign: 'left' }}>이름</th><th style={{ textAlign: 'left' }}>모델</th><th style={{ textAlign: 'left' }}>상태</th></tr></thead>
                    <tbody>{inv.gpus.map((g, i) => {
                      const b = partStatusBadge(g);
                      return (
                        <tr key={i}><td>{g.name || '—'}</td><td className="muted">{[g.manufacturer, g.model].filter(Boolean).join(' ') || '—'}</td>
                          <td data-sort={b.state}><span className={`badge ${b.cls}`} title={b.title}>{b.text}</span></td></tr>
                      );
                    })}</tbody>
                  </STable>
                </div>
              )}

              {(inv.nics || []).length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, margin: '6px 0' }}>NIC 어댑터/포트 {inv.nics.length}</div>
                  <div style={{ maxHeight: 200, overflow: 'auto' }}>
                    {inv.nics.map((n, i) => (
                      <div key={i} style={{ marginBottom: 6 }}>
                        <div style={{ fontSize: 12, fontWeight: 600 }}>{n.model || n.name}</div>
                        <div className="flex gap wrap" style={{ marginTop: 2 }}>
                          {(n.ports || []).length === 0 ? <span className="muted" style={{ fontSize: 11 }}>포트 정보 없음</span> : n.ports.map((p, j) => {
                            // v2.728: 링크 판정은 서버(nicLinkState) — 못 읽은 포트(unknown)를 ⛔(다운)로 칠하지 않는다.
                            const lb = linkBadge(p);
                            return (
                              <span key={j} className={`badge ${lb.cls}`} style={{ fontSize: 11 }} title={lb.title}>
                                {p.id} {lb.icon} {portSpeedText(p.speedMbps)}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(inv.licenses || []).length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, margin: '6px 0' }}>iDRAC 라이선스</div>
                  <div className="flex gap wrap">
                    {inv.licenses.map((l, i) => <span key={i} className="badge blue" title={l.entitlement}>{l.type || l.name}{l.expiry ? ` · ~${String(l.expiry).slice(0, 10)}` : ''}</span>)}
                  </div>
                </div>
              )}

              {(inv.idracUsers || []).length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, margin: '6px 0' }}>iDRAC 계정 {inv.idracUsers.length}</div>
                  <div className="flex gap wrap">
                    {inv.idracUsers.map((u, i) => <span key={i} className={`badge ${u.enabled ? 'gray' : 'red'}`}>{u.userName} · {u.role || '—'}{u.enabled ? '' : '(비활성)'}</span>)}
                  </div>
                </div>
              )}

              {inv.boot && (inv.boot.overrideTarget || inv.boot.bootOrderCount != null) && (
                <div className="muted" style={{ fontSize: 12, marginBottom: 12 }}>
                  부팅: {inv.boot.bootOrderCount != null ? `순서 ${inv.boot.bootOrderCount}개` : ''}{inv.boot.overrideTarget && inv.boot.overrideTarget !== 'None' ? ` · 다음부팅 ${inv.boot.overrideTarget}(${inv.boot.overrideEnabled})` : ''}{inv.boot.mode ? ` · ${inv.boot.mode}` : ''}
                </div>
              )}

              {(inv.events || []).length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, margin: '6px 0' }}>최근 하드웨어 이벤트(Critical/Warning) {inv.events.length}</div>
                  <div style={{ maxHeight: 160, overflow: 'auto' }}>
                    {inv.events.map((e, i) => (
                      <div key={i} style={{ fontSize: 12, padding: '4px 0', borderBottom: '1px solid rgba(148,163,184,.12)' }}>
                        <span className={`badge ${/crit/i.test(e.severity) ? 'red' : 'amber'}`} style={{ marginRight: 6 }}>{e.severity}</span>
                        <span className="muted">{e.created ? new Date(e.created).toLocaleString('ko-KR') : ''}</span>
                        <div style={{ marginTop: 2 }}>{e.message}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div style={{ fontSize: 13, fontWeight: 700, margin: '6px 0' }}>펌웨어 / 드라이버 버전 ({(inv.firmware || []).length})</div>
              {(inv.firmware || []).length === 0 ? <div className="muted" style={{ fontSize: 13 }}>펌웨어 인벤토리를 읽지 못했습니다(모델/권한 확인). “↻ 즉시 재수집”을 눌러보세요.</div> : (
                <div style={{ maxHeight: 340, overflow: 'auto' }}>
                  <STable className="data-table" style={{ width: '100%', fontSize: 13 }}>
                    <thead><tr><th style={{ textAlign: 'left' }}>종류</th><th style={{ textAlign: 'left' }}>구성요소</th><th style={{ textAlign: 'left' }}>버전</th></tr></thead>
                    <tbody>
                      {orderedTypes.map((ty) => fwByType[ty].map((f, i) => (
                        <tr key={ty + i}>
                          <td>{i === 0 ? <span className="badge gray">{ty}</span> : ''}</td>
                          <td>{f.name}</td>
                          <td className="tabular"><b>{f.version}</b></td>
                        </tr>
                      )))}
                    </tbody>
                  </STable>
                </div>
              )}
              <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>인벤토리는 30분마다 자동 갱신됩니다. 방금 값을 보려면 “↻ 즉시 재수집”.</div>
            </div>
          )
        )}

        {tab === 'disk' && <DiskBadServerPanel serverId={server.id} agent={server.remote ? String(server.collectorId || '') : ''} />}
        {tab === 'gpu' && (
          <div>
            <div className="flex gap" style={{ alignItems: 'center', marginBottom: 12 }}>
              <button className="logout-btn" style={{ padding: '7px 14px' }} disabled={gpuProbe === 'loading'} onClick={runGpuProbe}>{gpuProbe === 'loading' ? '확인 중…' : '↻ 다시 확인'}</button>
              <span className="muted" style={{ fontSize: 12 }}>iDRAC(Redfish)에서 이 서버의 GPU 사용률을 OOB로 수집할 수 있는지 실측합니다.</span>
            </div>
            {gpuProbe === 'loading' ? <Loading /> : !gpuProbe ? null : gpuProbe.ok === false ? <ErrorBox message={gpuProbe.reason} /> : (
              <div>
                <div className="card" style={{ padding: 14, marginBottom: 14, borderColor: gpuProbe.utilizationAvailable ? 'var(--green)' : 'var(--amber)' }}>
                  <div style={{ fontSize: 16, fontWeight: 800, color: gpuProbe.utilizationAvailable ? 'var(--green)' : 'var(--amber)' }}>
                    {gpuProbe.utilizationAvailable ? '✅ GPU 사용률 OOB 수집 가능' : '⚠ GPU 사용률 OOB 수집 불가/미확인'}
                  </div>
                  <div className="muted" style={{ fontSize: 13, marginTop: 6, lineHeight: 1.6 }}>
                    {gpuProbe.utilizationAvailable
                      ? 'iDRAC 텔레메트리/ProcessorMetrics에서 GPU 사용률 메트릭이 확인되었습니다. (게스트 nvidia-smi 없이도 수집 가능)'
                      : 'iDRAC에서 GPU 사용률 메트릭을 찾지 못했습니다. 보통 iDRAC9 + DataCenter 라이선스 + SMBPBI 지원 데이터센터 GPU + 텔레메트리 활성에서만 노출됩니다. 그 전까지는 게스트 OS의 nvidia-smi(설정 › GPU 게스트 수집)로 수집하세요.'}
                  </div>
                </div>
                <div style={{ fontSize: 13, fontWeight: 700, margin: '6px 0' }}>iDRAC 인식 GPU {gpuProbe.gpus.length}</div>
                {gpuProbe.gpus.length === 0 ? <div className="muted" style={{ fontSize: 13 }}>iDRAC가 인식한 GPU가 없습니다(패스쓰루로 게스트에 직접 할당된 경우 안 보일 수 있음).</div> : (
                  <STable className="data-table" minWidth={520} style={{ width: '100%', fontSize: 13 }}>
                    <thead><tr><th style={{ textAlign: 'left' }}>GPU</th><th style={{ textAlign: 'left' }}>사용률</th><th style={{ textAlign: 'left' }}>온도</th><th style={{ textAlign: 'left' }}>전력</th><th style={{ textAlign: 'left' }}>상태</th></tr></thead>
                    <tbody>{gpuProbe.gpus.map((g, i) => (
                      <tr key={i}>
                        <td>{g.name}<div className="muted" style={{ fontSize: 11 }}>{[g.manufacturer, g.model].filter(Boolean).join(' ')}</div></td>
                        <td className="tabular">{g.utilPct != null ? `${g.utilPct}%` : g.bandwidthPct != null ? `${g.bandwidthPct}% (대역폭)` : '—'}</td>
                        <td className="tabular">{g.tempC != null ? `${g.tempC}℃` : '—'}</td>
                        <td className="tabular">{g.powerW != null ? `${g.powerW}W` : '—'}</td>
                        <td><span className={`badge ${/ok/i.test(g.health) ? 'green' : g.health ? 'amber' : 'gray'}`}>{g.health || g.state || '—'}</span></td>
                      </tr>
                    ))}</tbody>
                  </STable>
                )}
                <div style={{ fontSize: 13, fontWeight: 700, margin: '12px 0 6px' }}>텔레메트리</div>
                <div className="muted" style={{ fontSize: 13 }}>
                  TelemetryService: <b style={{ color: gpuProbe.telemetry.available ? 'var(--green)' : 'var(--text-faint)' }}>{gpuProbe.telemetry.available ? '있음' : '없음/비활성'}</b>
                  {gpuProbe.telemetry.gpuReports.length > 0 && <> · GPU 리포트 {gpuProbe.telemetry.gpuReports.map((r) => `${r.id}(${r.metrics}개${r.hasUtilization ? ', 사용률O' : ''})`).join(', ')}</>}
                </div>
                {(gpuProbe.notes || []).length > 0 && (
                  <ul className="muted" style={{ fontSize: 12, marginTop: 10, paddingLeft: 18 }}>
                    {gpuProbe.notes.map((n, i) => <li key={i}>{n}</li>)}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

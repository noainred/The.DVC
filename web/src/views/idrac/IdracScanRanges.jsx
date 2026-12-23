// IdracScanRanges.jsx — IdracAdmin.jsx(구 1,309줄)에서 분리(v2.292). 본문은 원본 1053~1308행 그대로.
// props 계약(순수 이동 — 시그니처 불변): { data, vcenters, datacenters, agents, busy, form, setForm,
//   msg, setMsg, onNew, onEdit, onSave, onDelete, onScan, onReload }
// 주기 저장(saveInterval)·스캔 중지(stopScan)는 이 컴포넌트가 자체 소유(원본과 동일) — putJson/postJson 직접 사용.
import React, { useEffect, useState } from 'react';
import { putJson, postJson, fetchJson, canCsv } from '../../api.js';
import RangePlacePanel from './RangePlacePanel.jsx';
import { requireChanged } from '../changeResult.js';
import { rangeStatusOf, overlapText, scanRequestText, scanRequestBlock, centralPlaceText, rangesText, lastScanText } from './edgeRangeText.js';
import { sitesOfCorp, deviceSiteSaveText } from '../deviceSiteText.js';
import { blankOr } from '../blankOr.js';
// CSV 일괄 관리(v2.339) — 검증 드라이런 → 덮어쓰기 확인 → 실행. 공용 모달(수집 서버 CSV UX).
import { CsvExportModal, CsvImportModal } from '../../components/CsvBulkModals.jsx';
import { STable } from '../../components/STable.jsx';
import { describeScanRun, scanLastRunSummary, scanFormCredsState } from './scanRunText.js';
import { missingChoice, choiceLoadNote } from './scanRangeFormText.js'; // v2.629 WEB2629-02
import { changeFailText } from '../changeResult.js'; // v2.732 B5-03: 400 본문을 '저장됨' 으로 읽지 않는다

/** v3.125: 법인 관리 대역의 잠금 사유(서버는 409 corp-locked). */
const CORP_LOCK = '법인 관리 대역입니다 — 대역 · 계정은 법인 포탈(엣지)에서 고칩니다. 중앙에서 다시 관리하려면 위 법인 대역 대조에서 중앙 관리로 되돌리세요.';

/** 주기 스캔 간격 상한(시간) — 서버 PUT /admin/idrac/scan-ranges/interval 의 0~720 과 같은 값(서버가 집행한다). */
export const IDRAC_SCAN_INTERVAL_MAX_H = 720;

/**
 * v2.732(점검 2회차 B5-03): 주기 저장 응답 → 화면 문구. putJson 은 400 을 던지지 않고 본문 {ok:false, reason} 을 돌려준다 —
 * 예전에는 그 본문을 성공으로 읽어 1000 을 넣으면 서버는 거부했는데 화면은 '주기 1000시간으로 저장됨' 이라 말했다(재현).
 * 반환 { ok, text } — ok:false 면 편집을 유지하고 사유를 보인다.
 */
export function intervalSaveText(r, hours) {
  const why = changeFailText(r);
  if (why != null) return { ok: false, text: `저장하지 못했습니다 — ${why}` };
  // 서버가 하한(10분) 등으로 클램프할 수 있으므로 실제 적용된 값으로 안내한다.
  const appliedH = Number.isFinite(r?.intervalMs) ? Math.round(r.intervalMs / 3600000 * 10) / 10 : hours;
  return { ok: true, text: appliedH === 0 ? '주기 스캔을 껐습니다(수동만).' : `주기 ${appliedH}시간으로 저장됨${appliedH !== hours ? ` (입력 ${hours} → 하한/상한 적용)` : ''}` };
}

// ---- vCenter별 iDRAC 스캔 대역(주기 자동 발견) ------------------------------
// 각 vCenter에 iDRAC IP 대역 + 계정을 저장하면, 주기 스캐너가 그 대역을 돌며 Dell iDRAC을
// 발견해 해당 vCenter로 자동 등록한다(IPMS의 'vCenter별 스캔 대역'과 같은 흐름).
/**
 * 96회차 R2(93회차 F3): GET /admin/idrac/scan-ranges 의 loadError(파일 읽기 오류 — 서버 고정 문구) → 화면 문구. 없으면 null.
 *   빈 목록을 '대역 없음' 으로 말하지 않게 셸(IdracAdmin)이 오류 배너로 띄우고 표의 빈 줄을 숨긴다.
 */
export function scanRangesLoadErrorText(d) {
  const le = d && typeof d === 'object' ? d.loadError : null;
  if (!le || typeof le !== 'object') return null;
  const why = typeof le.reason === 'string' && le.reason.trim() ? le.reason.trim() : '스캔 대역 파일을 읽지 못했습니다.';
  return `${why} — 아래 목록은 비어 보여도 대역이 없다는 뜻이 아닙니다(읽기 오류 동안 저장 · 삭제 · 가져오기는 거절됩니다).`;
}

export function IdracScanRanges({ loadError = null, choiceErrors = null, data, vcenters, datacenters = [], agents, busy, form, setForm, msg, setMsg, onNew, onEdit, onSave, onDelete, onScan, onReload, cmp = null, onCmpReload }) {
  const st = data?.status || {};
  const prog = st.progress;
  const dcName = (id) => (datacenters.find((d) => d.id === id)?.name || id);
  const [showPw, setShowPw] = useState(false); // 비밀번호 표시 토글 — 특수문자 입력을 눈으로 확인
  const [csvModal, setCsvModal] = useState(null); // 'export' | 'import' | null — CSV 일괄 관리(v2.339)
  const csvOk = canCsv(); // v2.643: CSV 가져오기/내보내기는 관리자 이상 + data.csv 권한만
  // 컬럼 정렬 — 헤더 클릭으로 asc/desc 토글. 기본은 법인명 오름차순.
  const [sort, setSort] = useState({ key: 'name', dir: 'asc' });
  const SORT_VAL = {
    name: (e) => (e.pending ? '' : String(dcName(e.datacenterId) || '').toLowerCase()),
    owner: (e) => (e.managedBy === 'corp' || e.pending ? 1 : 0),
    site: (e) => (isEdge ? centralPlaceText(viewOf.get(e.id), !!centralView) : siteName(e.id)).toLowerCase(),
    state: (e) => rangeStatusOf(e.pending || rowOf.get(e.id), cmp?.labels)?.text || '',
    service: (e) => String(e.service || '').toLowerCase(),
    ranges: (e) => e.rangeCount ?? (e.ranges || []).length,
    username: (e) => String(e.username || '').toLowerCase(),
    agent: (e) => String(e.agent || '').toLowerCase(), // 빈 값(직접)이 맨 앞/뒤
    enabled: (e) => (e.enabled ? 1 : 0),
    lastRun: (e) => e.lastRun?.at || 0,
  };
  // v3.127(iDRAC 법인 전환 5-3): 대조 응답으로 관리 주체 · 데이터센터 · 등록 상태를 붙이고, 엣지만 가진 대역(승인 대기)도 같은 표에 보인다.
  const isEdge = !!cmp?.isEdge;
  const showCorp = !!cmp && !isEdge;   // 대조를 볼 수 없는 계정(403)이면 그 칸들은 그리지 않는다
  const rowOf = new Map((cmp?.rows || []).filter((r) => r.central).map((r) => [r.central.id, r]));
  const centralView = isEdge && Array.isArray(cmp.edgePush?.last?.centralView) ? cmp.edgePush.last.centralView : null;
  const viewOf = new Map((centralView || []).map((v) => [v.id, v]));
  const pending = showCorp ? cmp.rows.filter((r) => r.state === 'edge-only' || r.state === 'need-token').map((r) => ({ id: r.key, pending: r, datacenterId: '', service: r.edge[0].service, ranges: r.edge[0].ranges, rangeCount: r.edge[0].rangeCount, agent: r.edge[0].agent, enabled: r.edge[0].enabled, lastRun: r.edge[0].last })) : [];
  const [place, setPlace] = useState(null);       // 승인 · 법인 고침 창의 대조 행
  const [corpMsg, setCorpMsg] = useState(null);   // { ok, text }
  const [rowBusy, setRowBusy] = useState('');     // 지금 바꾸는 항목 하나만 잠근다
  const [confirmGone, setConfirmGone] = useState('');
  const rowAct = (id, p, ok) => { setRowBusy(id); setCorpMsg(null);
    return p.then((r) => { if (!r || r.ok !== true) throw new Error(r?.reason || '바꾸지 못했습니다.'); setCorpMsg({ ok: true, text: ok(r) }); onReload?.(); onCmpReload?.(); })
      .catch((e) => setCorpMsg({ ok: false, text: e?.message || String(e) })).finally(() => setRowBusy('')); };
  const saveSite = (e, siteId) => rowAct(e.id, (async () => { const r = requireChanged(await putJson('/admin/datacenters/device-site-assign', { entries: [{ kind: 'idracrange', id: e.id, siteId }] })); if (!r.changed) throw new Error(deviceSiteSaveText(r)); return r; })(), () => '데이터센터를 저장했습니다.');
  const askScan = (e) => rowAct(e.id, postJson('/admin/idrac-edge-ranges/scan', { id: e.id }), () => '담당 엣지에 스캔을 요청했습니다 — 대역 번호만 보내고 계정은 엣지 것을 씁니다.');
  const removeGone = (e) => rowAct(e.id, postJson('/admin/idrac-edge-ranges/remove-deleted', { id: e.id }), (r) => { setConfirmGone(''); return `${r.removed.name} 항목을 지웠습니다 — 찾은 서버와 이력은 그대로입니다.`; });
  // 요청이 진행 중일 때만 그 상태를 짧게 본다(끝나면 대조와 목록을 다시 읽는다).
  const [reqs, setReqs] = useState(null);
  useEffect(() => { if (!cmp?.reloadFailed) setReqs(null); }, [cmp]);
  const reqOf = (id) => reqs?.[id] || rowOf.get(id)?.scanRequest || null;
  const asking = [...rowOf.values()].some((r) => r.scanRequest?.active);
  useEffect(() => {
    if (!asking) return undefined;
    let live = true;
    const iv = setInterval(() => { fetchJson('/admin/idrac-edge-ranges/scan-requests').then((d) => { if (!live) return; setReqs(d.requests || {}); if (!Object.values(d.requests || {}).some((q) => q.active)) { clearInterval(iv); onReload?.(); onCmpReload?.(); } }).catch(() => {}); }, 4_000);
    return () => { live = false; clearInterval(iv); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asking, cmp]);
  const siteName = (id) => rowOf.get(id)?.site?.name || '';
  const list = [...pending, ...(data?.ranges || [])].sort((a, b) => {
    const f = SORT_VAL[sort.key] || SORT_VAL.name;
    const x = f(a); const y = f(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return sort.dir === 'asc' ? c : -c;
  });
  const clickSort = (key) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  const Th = ({ k, children, right }) => (
    <th className={right ? 'right' : undefined} style={{ cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
      title="클릭하여 정렬" onClick={() => clickSort(k)}>
      {children}{sort.key === k ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : <span style={{ opacity: 0.35 }}> ↕</span>}
    </th>
  );
  // v2.441: 성공/실패 배지 + '발견 N대'(사용자 요구). 판정·문구는 순수 모듈에 두고 여기서는 표시만.
  const TONE = { green: 'var(--green)', red: '#f87171', amber: '#fbbf24', muted: 'var(--muted)' };
  const fmtRun = (r) => {
    const d = describeScanRun(r);
    if (d.state === 'none') return <span className="muted">—</span>;
    return (
      <span title={d.title} style={{ color: TONE[d.tone] }}>
        <span className={`badge ${d.tone === 'green' ? 'green' : d.tone === 'red' ? 'red' : d.tone === 'amber' ? 'amber' : 'gray'}`}
          style={{ marginRight: 5, fontSize: 10 }}>{d.badge}</span>
        {/* v2.442: 등록 수량 숫자만 빨간색으로 강조(사용자 요구). metrics 가 있으면 조각으로 렌더하고,
            없으면(대기·실패) 기존 문자열 그대로. */}
        {d.metrics
          ? <>
            {d.metrics.map((m, i) => (
              <React.Fragment key={m.k}>
                {i > 0 && ' · '}
                {m.k}{' '}
                <b style={m.accent === 'red' ? { color: '#f87171' } : m.accent === 'blue' ? { color: '#93c5fd' } : undefined}>{m.n.toLocaleString()}</b>
                {m.unit}
              </React.Fragment>
            ))}
            {d.extra?.length ? ` (${d.extra.join(' · ')})` : ''}
          </>
          : d.text}
        {d.when && <span className="muted"> · {d.when}</span>}
      </span>
    );
  };
  const intervalH = st.intervalMs != null ? Math.round(st.intervalMs / 3600000 * 10) / 10 : null;
  // 주기 설정(시간) — 저장 시 즉시 재적용(0=주기 끔, 수동 스캔만). 스캔 중지 버튼과 함께 헤더에 배치.
  const [ivEdit, setIvEdit] = useState(null); // null=보기 모드, 문자열=편집 중 값
  const [ivMsg, setIvMsg] = useState(null);
  const saveInterval = async () => {
    // v2.600 LO2600-05: 빈 칸은 저장하지 않는다 — Number('')===0 이라 빈 칸이 '0=주기 끔' 으로 저장됐다(명시적 0 만 끔).
    const hours = blankOr(ivEdit);
    // v2.732 B5-03: <input max> 는 타이핑을 막지 않는다 — 상한도 화면에서 먼저 막는다(서버도 400 으로 집행).
    if (hours === undefined || hours < 0 || hours > IDRAC_SCAN_INTERVAL_MAX_H) { setIvMsg(`0~${IDRAC_SCAN_INTERVAL_MAX_H} 사이 숫자(시간)를 입력하세요. 주기 스캔을 끄려면 0 을 입력합니다.`); return; }
    try {
      const res = intervalSaveText(await putJson('/admin/idrac/scan-ranges/interval', { hours }), hours);
      setIvMsg(res.text);
      if (!res.ok) return; // 거부된 값으로 편집을 닫지 않는다 — 고쳐서 다시 저장할 수 있게
      setIvEdit(null);
      onReload?.(); // 버튼 라벨('주기 N시간')을 즉시 갱신 — 폴링 전까지 이전 값이 남아 저장 실패로 오인 방지
      setTimeout(() => setIvMsg(null), 4000);
    }
    catch (e) { setIvMsg(e.message); }
  };
  const stopScan = async () => {
    try {
      const r = await postJson('/admin/idrac/scan-ranges/stop', {});
      setIvMsg(`중지 요청됨 — 중앙 스캔 ${r.stoppingCentral ? '중단' : '없음'} · 대기 위임 잡 ${r.canceledJobs}건 취소(진행 중 위임 잡은 원격 중지 불가)`);
      setTimeout(() => setIvMsg(null), 6000);
    } catch (e) { setIvMsg(e.message); }
  };

  return (
    <div className="card" style={{ marginBottom: 12, padding: '12px 16px', borderLeft: '3px solid var(--accent, #60a5fa)' }}>
      <div className="flex between wrap gap" style={{ alignItems: 'center', marginBottom: 8 }}>
        <b style={{ fontSize: 13 }}>법인별 iDRAC 장비 스캔</b>
        <div className="flex gap" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="muted" style={{ fontSize: 12 }}>
            활성 {st.enabledDatacenters ?? 0} 법인 · 대역 {st.totalRanges ?? 0}개
            {st.running && <span style={{ color: 'var(--amber)' }}> · 스캔 중…</span>}
          </span>
          {/* 주기 표시/설정 — 클릭해 편집, 시간 단위(0=끔) */}
          {ivEdit === null ? (
            <button className="tab" style={{ padding: '5px 10px', fontSize: 12 }} title="클릭하여 주기 변경(시간 단위, 0=주기 끔)"
              onClick={() => setIvEdit(String(intervalH ?? 6))}>
              주기 {intervalH === 0 ? '끔(수동만)' : `${intervalH}시간`} ✎
            </button>
          ) : (
            <span className="flex gap" style={{ alignItems: 'center' }}>
              <input className="input" type="number" min={0} max={720} step={0.5} value={ivEdit} onChange={(e) => setIvEdit(e.target.value)} style={{ width: 76, padding: '5px 8px', fontSize: 12 }} />
              <span className="muted" style={{ fontSize: 12 }}>시간</span>
              <button className="login-btn" style={{ flex: 'none', padding: '5px 12px', fontSize: 12 }} onClick={saveInterval}>저장</button>
              <button className="logout-btn" style={{ padding: '5px 10px', fontSize: 12 }} onClick={() => setIvEdit(null)}>취소</button>
            </span>
          )}
          <button className="logout-btn" style={{ padding: '8px 12px' }} disabled={busy || st.running} onClick={() => onScan()} title="활성화된 모든 법인 대역을 지금 스캔(백그라운드)">⚡ 지금 스캔(전체)</button>
          <button className="logout-btn" style={{ padding: '8px 12px', color: 'var(--red)' }} disabled={busy} onClick={stopScan}
            title="진행 중인 중앙 스캔을 중단하고, 대기 중인 위임 잡을 취소합니다(진행 중 위임 잡은 원격 중지 불가)">⏹ 스캔 중지</button>
          {csvOk && <button className="logout-btn" style={{ padding: '8px 12px' }} title="스캔 대역 목록을 CSV 로 내려받기(기본 비밀번호 제외)" onClick={() => setCsvModal('export')}>⤓ CSV</button>}
          {csvOk && <button className="logout-btn" style={{ padding: '8px 12px' }} title="CSV 로 스캔 대역 일괄 등록/수정 — 검증(드라이런) 후 덮어쓰기 확인" onClick={() => setCsvModal('import')}>⤒ CSV 가져오기</button>}
          <button className="login-btn" style={{ flex: 'none', padding: '8px 14px' }} disabled={busy} onClick={onNew}>+ 대역 추가</button>
        </div>
      </div>
      {csvOk && csvModal === 'export' && (
        <CsvExportModal title="iDRAC 스캔 대역 CSV 내보내기" exportPath="/admin/idrac/scan-ranges/export.csv"
          secretsLabel="비밀번호 포함(iDRAC 계정)"
          description={<>법인별 스캔 대역(법인·서비스·대역·계정·스캔 주체·방식·활성·등록 모드)을 CSV 로 내려받습니다. 대역 여러 개는 한 셀에 세미콜론(;)으로 들어갑니다. 기본은 <b>비밀번호 제외</b>이며, 가져오기에서 비우면 기존 값이 유지됩니다.</>}
          onClose={() => setCsvModal(null)} />
      )}
      {csvOk && csvModal === 'import' && (
        <CsvImportModal title="iDRAC 스캔 대역 CSV 가져오기" importPath="/admin/idrac/scan-ranges/import"
          samplePath="/admin/idrac/scan-ranges/sample.csv"
          description={<>헤더 행 필수(<code>datacenter</code>·<code>ranges</code>는 필수 — 법인은 등록된 이름/ID, 대역은 세미콜론(;) 구분 CIDR·범위·IP). <b>법인+서비스</b>가 같은 항목은 <b>덮어쓰기</b>로 판정되며 아래에서 명시적으로 허용해야 적용됩니다. 대역 문법은 실제 스캐너와 같은 파서로 검증됩니다. 양식은 <b>📄 샘플 CSV</b>로 받으세요.</>}
          columns={[
            { key: 'datacenter', label: '법인', render: (r) => <b style={{ color: 'var(--text)' }}>{r.datacenter}</b> },
            { key: 'service', label: '서비스' },
            { key: 'rangeCount', label: '대역 수', align: 'right' },
            { key: 'hasPassword', label: '비밀번호', render: (r) => (r.hasPassword ? '교체' : '유지') },
          ]}
          overwriteLabel={(n) => <>기존 스캔 대역 <b>{n}건 덮어쓰기 허용</b> — 체크하지 않으면 해당 행은 건너뜁니다(대역·계정·방식이 CSV 값으로 교체됨)</>}
          nameOf={(f) => f.datacenter || ''}
          onClose={() => setCsvModal(null)} onDone={() => { setCsvModal(null); onReload?.(); }} />
      )}
      {ivMsg && <div className="muted" style={{ fontSize: 12, marginBottom: 6, color: '#93c5fd' }}>{ivMsg}</div>}

      <div className="muted" style={{ fontSize: 12, lineHeight: 1.7, marginBottom: 8 }}>
        <b>법인(DataCenter)별</b>로 iDRAC IP 대역과 계정을 저장하면, 주기 스캐너가 각 대역의 Redfish에 접속해 <b>Dell iDRAC 을 골라</b>
        해당 <b>법인 DB로 자동 등록</b>합니다(vCenter와 독립). <b>HPE iLO 계정</b>을 함께 넣으면 같은 스캔이 <b>HPE 서버도 찾아 등록</b>합니다 —
        인증 없이 벤더를 먼저 판별하고 그 벤더 계정으로만 로그인합니다. iLO 계정이 없어도 '최근 결과' 에 <b>HPE 대수</b>는 표시됩니다. 형식: CIDR(10.0.0.0/24)·범위(10.0.0.1-50)·단일 IP, 한 줄에 하나.
        등록 모드는 기본 <b>병합</b>(기존 유지+추가/갱신)이며, 스캔이 일시적으로 0건이면 기존 등록을 지우지 않습니다.
        {' '}{isEdge ? '스캔은 늘 이 엣지가 합니다.' : <>중앙이 못 닿는 사설망은 <b>스캔 수행 Agent</b>를 지정해 현장 에이전트가 대행합니다.
        <b> 스캔 방식</b>은 <b>에이전트 폴링</b>(엣지가 중앙으로 폴링해 잡 인출 — 엣지에 CENTRAL_URL/토큰 필요)과
        <b> 중앙→엣지 직접(PUSH)</b>(중앙이 등록된 수집 서버 URL로 엣지에 직접 스캔 전송 — 엣지 폴링 설정 없이도 동작) 중 선택합니다.</>}
        {datacenters.length === 0 && !choiceErrors?.datacenters && <span style={{ color: 'var(--amber)' }}> · ⚠ 먼저 <b>설정 › DataCenter(법인)</b>에서 법인을 1개 이상 정의하세요.</span>}
      </div>

      {st.running && prog && (
        <div style={{ marginBottom: 8 }}>
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 3 }}>
            스캔 진행: {dcName(prog.datacenterId)} ({(prog.idx ?? 0) + 1}/{prog.totalDatacenters})
            {prog.total ? ` — ${prog.done}/${prog.total} (${prog.pct ?? 0}%)` : ''}
            {prog.foundSoFar != null && ` · 누적 발견 ${prog.foundSoFar}`}
          </div>
          <div style={{ height: 6, borderRadius: 4, background: 'rgba(148,163,184,.2)', overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${prog.pct ?? 0}%`, background: 'var(--accent, #60a5fa)', transition: 'width .3s' }} />
          </div>
        </div>
      )}

      {form && (
        <div className="card" style={{ marginBottom: 10, padding: '12px 14px', background: 'rgba(96,165,250,.06)' }}>
          <div className="flex between" style={{ alignItems: 'center', marginBottom: 8 }}>
            <b style={{ fontSize: 13 }}>{form.isNew ? '스캔 대역 추가' : `스캔 대역 수정 — ${dcName(form.datacenterId)}${form.service ? ` / ${form.service}` : ''}`}</b>
            <button className="logout-btn" style={{ padding: '5px 10px', fontSize: 12 }} onClick={() => { setMsg && setMsg(null); setForm(null); }}>닫기</button>
          </div>
          {choiceLoadNote(choiceErrors) && <div className="banner warn" style={{ marginBottom: 8, fontSize: 12 }}>⚠ {choiceLoadNote(choiceErrors)}</div>}
          <div className="flex gap wrap" style={{ alignItems: 'flex-start' }}>
            <div style={{ flex: '1 1 200px', minWidth: 180 }}>
              <label className="muted" style={{ fontSize: 11.5 }}>법인(DataCenter) *</label>
              <Select className="input" style={{ width: '100%', padding: '8px 10px' }} value={form.datacenterId}
                onChange={(e) => setForm({ ...form, datacenterId: e.target.value })}>
                <option value="">(선택)</option>
                {(() => { const m = missingChoice(datacenters.map((d) => d.id), form.datacenterId); return m ? <option key={`missing:${m.value}`} value={m.value}>{m.label}</option> : null; })()}
                {datacenters.map((d) => <option key={d.id} value={d.id}>{d.name || d.id}{d.region ? ` · ${d.region}` : ''}</option>)}
              </Select>
            </div>
            <div style={{ flex: '1 1 180px', minWidth: 160 }}>
              <label className="muted" style={{ fontSize: 11.5 }}>서비스명 <span className="muted">(한 법인 내 여러 서비스 구분)</span></label>
              <input className="input" style={{ width: '100%', padding: '8px 10px' }} value={form.service || ''} onChange={(e) => setForm({ ...form, service: e.target.value })} placeholder="예: 서비스A / VDI / 관리망" />
            </div>
            <div style={{ flex: '2 1 300px', minWidth: 240 }}>
              <label className="muted" style={{ fontSize: 11.5 }}>IP 대역 (한 줄에 하나) *</label>
              <textarea value={form.ranges} onChange={(e) => setForm({ ...form, ranges: e.target.value })}
                placeholder={'10.0.0.0/24\n10.0.1.1-10.0.1.50\n10.0.2.10'}
                style={{ width: '100%', minHeight: 84, padding: '8px 10px', fontFamily: 'monospace', fontSize: 12, resize: 'vertical' }} />
            </div>
          </div>
          <div className="flex gap wrap" style={{ alignItems: 'flex-end', marginTop: 8 }}>
            <div style={{ flex: '1 1 150px' }}>
              <label className="muted" style={{ fontSize: 11.5 }}>iDRAC 계정(Dell)</label>
              <input className="input" style={{ width: '100%', padding: '8px 10px' }} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="root" />
            </div>
            <div style={{ flex: '1 1 150px' }}>
              <label className="muted" style={{ fontSize: 11.5 }}>iDRAC 비밀번호 {form.hasPassword ? '(저장됨, 변경 시만 입력)' : (scanFormCredsState(form).dellPasswordRequired ? '*' : '(HPE 전용이면 비워 둠)')}</label>
              <div style={{ position: 'relative' }}>
                {/* 특수문자·공백 포함 비밀번호를 온전히 보존한다: 함수형 setState로 빠른 입력/조합 시 문자 유실 방지,
                    SHOW 토글로 마스킹된 특수문자를 눈으로 확인(입력이 안 된 것처럼 보이는 문제 해소). */}
                <input className="input" type={showPw ? 'text' : 'password'} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
                  style={{ width: '100%', padding: '8px 44px 8px 10px' }} value={form.password}
                  onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, password: v })); }}
                  placeholder={form.hasPassword ? '•••• (유지)' : ''} />
                <button type="button" onClick={() => setShowPw((v) => !v)} title={showPw ? '가리기' : '표시'}
                  style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', fontSize: 11, letterSpacing: '.05em', color: 'var(--muted, #94a3b8)', padding: '2px 4px' }}>
                  {showPw ? '가림' : '표시'}
                </button>
              </div>
            </div>
            {/* v2.610: HPE iLO 계정(선택) — 같은 대역 스캔이 Dell 과 HPE 를 한 번에 찾는다. 벤더를 먼저 가려(무인증)
                그 벤더 계정으로만 로그인하므로 HPE 에 Dell 계정이 가지 않는다. */}
            <div style={{ flex: '1 1 150px' }}>
              <label className="muted" style={{ fontSize: 11.5 }}>HPE iLO 계정(선택)</label>
              <input className="input" style={{ width: '100%', padding: '8px 10px' }} value={form.iloUsername || ''} autoComplete="off"
                onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, iloUsername: v })); }} placeholder="Administrator" />
            </div>
            <div style={{ flex: '1 1 150px' }}>
              <label className="muted" style={{ fontSize: 11.5 }}>iLO 비밀번호 {form.iloHasPassword ? '(저장됨, 변경 시만 입력)' : ''}</label>
              <input className="input" type={showPw ? 'text' : 'password'} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
                style={{ width: '100%', padding: '8px 10px' }} value={form.iloPassword || ''}
                onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, iloPassword: v })); }}
                placeholder={form.iloHasPassword ? '•••• (유지)' : ''} />
            </div>
            {/* v3.127: 법인 포탈(엣지)에서는 늘 그 엣지가 스캔한다 — 다른 주체가 저장된 옛 항목만 고칠 수 있게 보인다. */}
            {!(isEdge && (!form.agent || form.agent === '__local__')) && <div style={{ flex: '1 1 160px' }}>
              <label className="muted" style={{ fontSize: 11.5 }}>스캔 수행 Agent</label>
              <Select sort={false} className="input" style={{ width: '100%', padding: '8px 10px' }} value={form.agent} onChange={(e) => setForm({ ...form, agent: e.target.value })}>
                <option value="__local__">이 포탈에서 직접</option>
                {(() => {
                  // 실제 잡을 인출하는 건 '지금 폴링 중인 이름'이다. 폴링 중인 에이전트를 위에 모아
                  // '· 폴링 중'으로 표시해, 등록만 되고 폴링 안 하는 이름(예: OC2Sandbox) 대신 실제
                  // 폴링 이름(예: oc2)을 고르도록 유도한다.
                  const pollSet = new Set((agents?.pollingAgents || []).map((p) => p.toLowerCase()));
                  const all = agents?.agents || [];
                  const polling = all.filter((a) => pollSet.has(a.toLowerCase()));
                  const idle = all.filter((a) => !pollSet.has(a.toLowerCase()));
                  const miss = missingChoice(all, form.agent, ['__local__']);
                  return (<>
                    {miss && <option value={miss.value}>{miss.label}</option>}
                    {polling.length > 0 && <optgroup label="폴링 중(권장)">{polling.map((a) => <option key={a} value={a}>{a} · 폴링 중</option>)}</optgroup>}
                    {idle.length > 0 && <optgroup label="등록됨(현재 미폴링)">{idle.map((a) => <option key={a} value={a}>{a}</option>)}</optgroup>}
                  </>);
                })()}
              </Select>
            </div>}
            {form.agent && form.agent !== '__local__' && (
              <div style={{ flex: '1 1 200px' }}>
                <label className="muted" style={{ fontSize: 11.5 }}>스캔 방식</label>
                <Select sort={false} className="input" style={{ width: '100%', padding: '8px 10px' }} value={form.dispatch || 'poll'} onChange={(e) => setForm({ ...form, dispatch: e.target.value })}>
                  <option value="poll">에이전트 폴링(기본) — 엣지가 중앙으로 폴링</option>
                  <option value="push">중앙→엣지 직접(PUSH) — 엣지 폴링 불필요</option>
                </Select>
              </div>
            )}
            <div style={{ flex: '1 1 140px' }}>
              <label className="muted" style={{ fontSize: 11.5 }}>등록 모드</label>
              <Select sort={false} className="input" style={{ width: '100%', padding: '8px 10px' }} value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
                <option value="merge">병합(추가/갱신)</option>
                <option value="replace-datacenter">이 법인만 교체</option>
              </Select>
            </div>
            <label className="muted flex gap" style={{ alignItems: 'center', fontSize: 12, padding: '8px 0' }} title="체크 시 주기 스캔에 포함">
              <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> 주기 스캔 포함
            </label>
            <button className="login-btn" style={{ flex: 'none', padding: '9px 18px' }} disabled={busy} onClick={onSave}>{busy ? '저장 중…' : '저장'}</button>
          </div>
          {msg && (
            <div style={{ marginTop: 10, padding: '8px 12px', borderRadius: 8, fontSize: 12.5,
              background: msg.ok ? 'rgba(34,197,94,.12)' : 'rgba(239,68,68,.12)',
              color: msg.ok ? '#4ade80' : '#f87171' }}>{msg.ok ? '✅ ' : '⚠ '}{msg.text}</div>
          )}
        </div>
      )}

      {corpMsg && <div role="status" style={{ marginBottom: 8, fontSize: 12.5, color: corpMsg.ok ? 'var(--green)' : 'var(--red)', overflowWrap: 'anywhere' }}>{corpMsg.text}</div>}
      {cmp?.reloadFailed && <div role="status" style={{ marginBottom: 8, fontSize: 12.5, color: 'var(--amber)' }}>법인 대조를 다시 읽지 못했습니다 — 등록 상태 · 데이터센터는 앞서 읽은 값입니다.</div>}
      {place && <RangePlacePanel key={place.key} row={place} sites={cmp?.sitesUnreadable ? null : cmp?.sites} datacenters={datacenters} onClose={() => setPlace(null)} onDone={(text) => { setPlace(null); setCorpMsg({ ok: true, text }); onReload?.(); onCmpReload?.(); }} />}
      <div className="table-wrap idr-ranges">
        <STable minWidth={showCorp ? 1040 : 900}>
          <thead><tr>
            <Th k="name">법인(DataCenter)</Th><Th k="service">서비스</Th><Th k="ranges">대역</Th><Th k="username">계정</Th>
            {showCorp && <Th k="owner">관리 주체</Th>}{!isEdge && <Th k="agent">스캔 주체</Th>}
            {showCorp && <Th k="site">데이터센터</Th>}{showCorp && <Th k="state">등록 상태</Th>}{isEdge && <Th k="site">중앙이 정한 법인 · 데이터센터</Th>}
            <Th k="enabled">주기</Th><Th k="lastRun">최근 결과</Th><th className="right idr-act">작업</th>
          </tr></thead>
          <tbody>
            {list.length === 0 && !loadError && <tr><td colSpan={11} className="center muted" style={{ padding: 24 }}>저장된 스캔 대역이 없습니다. “+ 대역 추가”로 등록하세요.</td></tr>}
            {list.map((e) => {
              const corp = e.managedBy === 'corp'; const row = e.pending || rowOf.get(e.id) || null;
              const stt = rangeStatusOf(row, cmp?.labels); const over = overlapText(row); const q = scanRequestText(corp ? reqOf(e.id) : null);
              const gone = corp && row && (row.state === 'corp-deleted' || row.flags.includes('no-summary'));
              const block = corp ? scanRequestBlock(row && { ...row, scanRequest: reqOf(e.id) }, e.enabled) : '';
              const small = { padding: '5px 9px', fontSize: 12 };
              return (
                <tr key={e.id || e.datacenterId} className={e.enabled ? '' : 'idr-off'}>
                  <td style={{ whiteSpace: 'normal', minWidth: 110 }}>{e.pending ? <span className="muted">법인 미정</span> : <><b>{dcName(e.datacenterId)}</b>{dcName(e.datacenterId) !== e.datacenterId && <span className="muted" style={{ fontSize: 11 }}> ({e.datacenterId})</span>}</>}</td>
                  <td style={{ whiteSpace: 'normal', wordBreak: 'break-word' }}>{e.service ? <span className="muted">{e.service}</span> : <span className="muted" style={{ opacity: 0.5 }}>—</span>}</td>
                  <td className="muted" title={(e.ranges || []).join('\n')}>{e.pending ? rangesText(e.ranges, 1, e.rangeCount) : `${(e.ranges || []).length}개`}</td>
                  <td className="muted">{corp || e.pending ? <span title="계정과 비밀번호는 법인 포탈(엣지)에만 있습니다">법인 보관</span> : e.username || '—'}{(e.username && !e.hasPassword) ? <span style={{ color: 'var(--amber)' }} title="iDRAC 비밀번호 미설정 — Dell 스캔 불가"> ⚠</span> : ''}
                    {e.iloUsername ? <div style={{ fontSize: 11 }} title="HPE iLO 계정 — 같은 스캔에서 HPE 서버도 찾습니다">iLO {e.iloUsername}{e.iloHasPassword ? '' : <span style={{ color: 'var(--amber)' }} title="iLO 비밀번호 미설정 — HPE 는 판별만 하고 등록하지 않음"> ⚠</span>}</div> : null}</td>
                  {showCorp && <td><span className={`badge ${corp || e.pending ? 'green' : 'gray'}`} title={corp || e.pending ? '대역 · 계정 · 스캔의 주인이 법인 포탈(엣지)입니다' : '대역과 계정을 중앙이 갖고 있습니다'}>{corp || e.pending ? '법인' : '중앙'}</span></td>}
                  {!isEdge && <td style={{ whiteSpace: 'normal' }}>{corp || e.pending ? <>
                    {!showCorp && <><span className="badge green" title="이 대역은 법인 포탈(엣지)이 자기 주기로 스캔합니다 — 중앙은 스캔하지 않습니다">법인 관리</span>{' '}</>}
                    <span className="badge" style={{ background: 'rgba(167,139,250,.2)', color: '#a78bfa' }}>{corp ? e.corpAgent : e.agent}</span>
                  </> : e.agent ? <>
                    <span className="badge" style={{ background: 'rgba(167,139,250,.2)', color: '#a78bfa' }}>{e.agent}</span>{' '}
                    {e.dispatch === 'push'
                      ? <span className="badge" style={{ background: 'rgba(34,197,94,.18)', color: '#4ade80' }} title="중앙이 엣지로 직접 스캔 전송(엣지 폴링 불필요)">PUSH</span>
                      : <span className="badge" style={{ background: 'rgba(96,165,250,.15)', color: '#93c5fd' }} title="엣지가 중앙으로 폴링해 잡 인출">폴링</span>}
                  </> : <span className="muted">직접</span>}</td>}
                  {showCorp && <td style={{ minWidth: 100, maxWidth: 150 }}>{e.pending ? <span className="muted">—</span> : cmp.sitesUnreadable ? <span style={{ fontSize: 12, color: 'var(--amber)' }}>못 읽음</span> : <>
                    <Select className="input" style={{ width: '100%', minWidth: 100, padding: '5px 6px', fontSize: 12 }} value={row?.site?.id || ''} disabled={!row || rowBusy === e.id} aria-label={`${dcName(e.datacenterId)} ${e.service || ''} 데이터센터`} onChange={(ev) => saveSite(e, ev.target.value)}>
                      <option value="">(미지정)</option>
                      {sitesOfCorp(cmp.sites, e.datacenterId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </Select>
                    {row?.siteStale && <div style={{ fontSize: 11, color: 'var(--amber)' }}>저장된 연결이 풀림 — 다시 고르세요</div>}
                  </>}</td>}
                  {showCorp && <td style={{ whiteSpace: 'normal', minWidth: 118 }}>{stt ? <span className={`badge ${stt.color}`} style={{ whiteSpace: 'normal' }}>{stt.text}</span> : <span className="muted">—</span>}
                    {over && <div style={{ fontSize: 11, marginTop: 3, color: 'var(--red)' }}>{over}</div>}</td>}
                  {isEdge && <td style={{ whiteSpace: 'normal', minWidth: 160 }} className="muted">{centralPlaceText(viewOf.get(e.id), !!centralView)}</td>}
                  <td>{e.enabled ? <span className="badge green">포함</span> : <span className="badge gray">제외</span>}</td>
                  <td style={{ fontSize: 12, whiteSpace: 'normal', minWidth: 200 }}>{e.pending ? <span className="muted">{lastScanText(e.lastRun)}</span> : fmtRun(e.lastRun)}
                    {q && <div style={{ fontSize: 11, marginTop: 3, color: `var(--${q.tone === 'blue' ? 'accent' : q.tone})` }}>{q.text}</div>}</td>
                  <td className="right idr-act"><span className="flex gap" style={{ flexWrap: 'wrap', justifyContent: 'flex-end', gap: 4 }}>
                    {e.pending ? (e.pending.state === 'edge-only'
                      ? <button className="login-btn" style={{ ...small, flex: 'none' }} disabled={!e.pending.approvable} title={e.pending.approvable ? '법인과 데이터센터를 정해 승인합니다' : '스캔할 주소가 없는 대역입니다'} onClick={() => setPlace(e.pending)}>승인</button>
                      : <span className="muted" style={{ fontSize: 11, whiteSpace: 'normal' }}>개별 토큰을 먼저 발급하세요</span>)
                      : corp && showCorp ? <>
                        {!gone && <button className="logout-btn" style={small} disabled={!!block || rowBusy === e.id} title={block || '담당 엣지에 이 대역을 지금 스캔하라고 요청합니다 — 대역 번호만 보내고 계정은 엣지 것을 씁니다'} onClick={() => askScan(e)}>스캔 요청</button>}
                        {row && !gone && row.central.placeBy !== 'preset' && row.edge.length > 0 && <button className="logout-btn" style={small} disabled={rowBusy === e.id} title="이 대역의 법인을 고칩니다. 대역 · 계정은 법인 포탈에서 고칩니다" onClick={() => setPlace(row)}>법인 고침</button>}
                        {gone && (confirmGone === e.id
                          ? <><button className="logout-btn" style={{ ...small, color: 'var(--red)' }} disabled={rowBusy === e.id} onClick={() => removeGone(e)}>지우기 확인</button><button className="logout-btn" style={small} onClick={() => setConfirmGone('')}>그대로 둠</button></>
                          : <button className="logout-btn" style={{ ...small, color: 'var(--red)' }} title="중앙 항목만 지웁니다 — 이 대역에서 찾은 서버와 이력은 그대로이고, 서버의 법인은 엣지가 붙인 값으로 돌아갑니다" onClick={() => setConfirmGone(e.id)}>확인하고 지움</button>)}
                      </> : <>
                        <button className="logout-btn" style={small} disabled={busy || st.running || corp} onClick={() => onScan(e)} title={corp ? CORP_LOCK : '이 서비스 대역만 지금 스캔'}>스캔</button>
                        <button className="logout-btn" style={small} disabled={busy || corp} title={corp ? CORP_LOCK : (e.handover && e.handover.state !== 'failed' ? '전환 중인 대역입니다 — 고쳐서 저장하면 전환이 취소됩니다' : undefined)} onClick={() => onEdit(e)}>수정</button>
                        <button className="logout-btn" style={{ ...small, color: 'var(--red)' }} disabled={busy || corp} title={corp ? CORP_LOCK : undefined} onClick={() => onDelete(e)}>삭제</button>
                      </>}
                  </span></td>
                </tr>
              );
            })}
          </tbody>
        </STable>
      </div>

      {st.lastRun && !st.running && (
        <div className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>
          최근 전체 스캔: {st.lastRun.at ? new Date(st.lastRun.at).toLocaleString('ko-KR') : ''}
          {scanLastRunSummary(st.lastRun) && ` — ${scanLastRunSummary(st.lastRun)}`}
          {st.lastRun.errors?.length ? <span style={{ color: '#f87171' }}> · 오류 {st.lastRun.errors.length}건</span> : ''}
          {st.lastRun.skipped && ` — ${st.lastRun.skipped}`}
        </div>
      )}
    </div>
  );
}

import Select from '../../components/Select.jsx';
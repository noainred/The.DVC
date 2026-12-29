/** 로그인 정보 종합 — 서버마다 어느 계정으로 로그인되고 root(관리자)가 될 수 있는지. 사전 점검과 변경할 때의 확인이 채운다(`runner.saveSurvey` — 닿지 못한 시도는 앞서 알게 된 줄을 덮지 않는다)(v3.92). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CSV_DENIED_NOTE, canCsv, downloadFile, fetchJson } from '../../../api.js';
import { STable } from '../../../components/STable.jsx';
import DeviceFacetBar from '../DeviceFacetBar.jsx';
import { facetState, toggleIn } from '../deviceFacets.js';
import { fmtTs } from './pwText.js';
import { ActMsg, Badge, Kpi, Note, ReadFail, StaleNote, boxStyle, rowStyle, useAct } from './pwCommon.jsx';

const SHOW_LIMIT = 100;
const CLS_TONE = { 'root-direct': 'green', 'admin-escalate': 'green', 'custom-escalate': 'green', 'win-admin': 'green', 'no-escalation': 'amber', 'win-not-admin': 'amber', 'no-login': 'red', unknown: 'gray' };
const yn = (v) => (v == null ? '모름' : v ? '예' : '아니오');
// 도메인 가입 — 서버가 예/아니오(boolean)로 준다. 못 읽은 값(null)은 적지 않는다('아니오' 로 단정하지 않는다). 옛 기록의 글자 값은 그대로 보인다.
const domainText = (d) => (d === true ? ' · 도메인 가입: 예' : d === false ? ' · 도메인 가입: 아니오' : typeof d === 'string' && d ? ` · 도메인 ${d}` : '');

export default function PwSurvey({ status, go }) {
  const labels = status.labels;
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    fetchJson('/admin/pwrotate/survey').then((r) => { if (my === seq.current) { setRows(r.rows || []); setErr(''); } }).catch((e) => { if (my === seq.current) setErr(e.message || '조사 결과를 읽지 못했습니다'); });
  }, [tick]);
  const [dcSel, setDcSel] = useState(() => new Set());
  const [typeSel, setTypeSel] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [cls, setCls] = useState('');
  const act = useAct();

  const facets = useMemo(() => facetState({
    rows: (rows || []).filter((r) => !cls || r.cls === cls).map((r) => ({ ...r, datacenterId: r.corpName })), dcSel, typeSel, query: q,
    dcName: (x) => (x ? String(x) : '(법인 미지정)'), typeLabel: (t) => labels.kind[t] || t,
    hay: (r) => [r.name, r.ip, r.corpName, r.account, r.clsLabel, r.escalationLabel, r.reasonText, labels.kind[r.kind]],
  }), [rows, cls, dcSel, typeSel, q, labels]);

  if (err && !rows) return <ReadFail message={err} onRetry={() => { setErr(''); setTick((n) => n + 1); }} />;
  if (!rows) return <div className="card muted">조사 결과를 읽는 중…</div>;
  if (!rows.length) {
    return (
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <StaleNote error={err} />
        <div style={{ fontWeight: 700 }}>아직 조사한 서버가 없습니다</div>
        <Note>이 표는 회차의 ‘사전 점검’ 이 채웁니다. 사전 점검은 후보 값으로 로그인되는지, 그 계정이 sudo · su 로 root 가 되는지(Windows 는 관리자인지)만 읽고 아무것도 바꾸지 않습니다. 비밀번호를 바꾸지 않고 조사만 하려면 회차를 만들어 사전 점검까지만 돌리고 취소하면 됩니다.</Note>
        <div style={rowStyle}><button type="button" className="login-btn" onClick={() => go('new')} style={{ minHeight: 38, width: 'auto', padding: '0 16px' }}>회차 만들러 가기</button><button type="button" className="btn" onClick={() => setTick((x) => x + 1)}>새로고침</button></div>
      </div>
    );
  }
  const count = (k) => rows.filter((r) => r.cls === k).length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <StaleNote error={err} />
      <div className="kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
        <Kpi label="조사한 서버" value={rows.length.toLocaleString()} onClick={() => setCls('')} on={!cls} />
        {Object.entries(labels.survey).filter(([k]) => count(k) > 0 || k === cls).map(([k, label]) => (
          <Kpi key={k} label={label} value={count(k).toLocaleString()} tone={CLS_TONE[k] === 'gray' ? undefined : CLS_TONE[k]} onClick={() => setCls(cls === k ? '' : k)} on={cls === k} />
        ))}
      </div>
      <div style={boxStyle}>
        <div style={{ ...rowStyle, justifyContent: 'space-between', marginBottom: 8 }}>
          <Note>사전 점검과 변경할 때의 확인에서 서버마다 마지막으로 알게 된 결과입니다 — 그 뒤 닿지 못한 시도는 이 줄을 바꾸지 않으므로 ‘조사 시각’ 을 함께 보세요. 비밀번호 · 지문은 이 표와 내보내기 어디에도 없습니다.</Note>
          <div style={rowStyle}>
            <button type="button" className="btn" onClick={() => setTick((x) => x + 1)}>새로고침</button>
            <button type="button" className="btn" disabled={!!act.busy || !canCsv()} title={canCsv() ? undefined : CSV_DENIED_NOTE} onClick={() => act.run('csv', () => downloadFile('/admin/pwrotate/survey/export'), '내려받았습니다.')}>CSV 내보내기(전체)</button>
          </div>
        </div>
        <ActMsg msg={act.msg} />
        <DeviceFacetBar dcChips={facets.dcChips} typeChips={facets.typeChips} dcSel={dcSel} typeSel={typeSel}
          onToggleDc={(v) => setDcSel((p) => toggleIn(p, v))} onToggleType={(v) => setTypeSel((p) => toggleIn(p, v))}
          onClear={() => { setDcSel(new Set()); setTypeSel(new Set()); setQ(''); }} query={q} onQuery={setQ} typeLabel={(t) => labels.kind[t] || t} typeTitle="서버 종류" placeholder="서버 이름 · 주소 · 계정 · 구분" />
        <STable minWidth={1080} limit={SHOW_LIMIT}>
          <thead><tr><th>서버</th><th>주소</th><th>법인</th><th>종류</th><th>구분</th><th>로그인된 계정</th><th>root 가 되는 길 · 관리자</th><th>바꿀 계정</th><th>바꾸지 않는 계정</th><th>사유</th><th>조사 시각</th></tr></thead>
          <tbody>
            {facets.shown.map((r) => (
              <tr key={r.key}>
                <td style={{ overflowWrap: 'anywhere' }}>{r.name}</td><td>{r.ip || '—'}</td><td>{r.corpName}</td><td>{labels.kind[r.kind] || r.kind}</td>
                <td><Badge tone={CLS_TONE[r.cls] || 'gray'}>{r.clsLabel || r.cls}</Badge></td>
                <td>{r.account || '—'}</td>
                <td>{r.family === 'windows' ? `관리자: ${yn(r.isAdmin)}${r.isDc ? ' · 도메인 컨트롤러' : ''}${domainText(r.domain)}` : (r.escalationLabel || '—')}</td>
                <td style={{ overflowWrap: 'anywhere' }}>{(r.change || []).join(', ') || '—'}</td>
                <td style={{ overflowWrap: 'anywhere' }}>{(r.skipped || []).map((x) => (typeof x === 'string' ? x : (x.why ? `${x.account}(${x.why})` : x.account))).join(', ') || '—'}</td>
                <td style={{ overflowWrap: 'anywhere', maxWidth: 240 }}>{r.reasonText || '—'}</td>
                <td data-sort={r.ts ?? ''}>{fmtTs(r.ts)}</td>
              </tr>
            ))}
          </tbody>
        </STable>
        {facets.shown.length > SHOW_LIMIT ? <Note>{facets.shown.length.toLocaleString()}대 가운데 앞 {SHOW_LIMIT}대만 보입니다 — 내보내기에는 전부 들어갑니다.</Note> : null}
        {!facets.shown.length ? <Note>조건에 맞는 서버가 없습니다.</Note> : null}
      </div>
    </div>
  );
}

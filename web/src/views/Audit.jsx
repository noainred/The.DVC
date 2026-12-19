import React, { useEffect, useState } from 'react';
import { fetchJson, downloadFile } from '../api.js';
import { Loading, ErrorBox, SearchBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import EdgeAuditPanel from './EdgeAuditPanel.jsx';

// v3.102 작업 기록 전수: 실패 · 거부 줄의 결과 표기(서버 audit.js RESULT_WORD 와 같은 말).
const RESULT_TEXT = { denied: '거부', fail: '실패', error: '오류' };
const RESULT_ORDER = { denied: 3, error: 2, fail: 1 };

function fmtBytes(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * v3.102(결정 D12 — 보관 3년): 지금 파일에서 밀려난 줄을 담은 달별 보관 파일 목록과 내려받기.
 *   열 때 한 번만 부른다(무거운 폴링 금지 규약). 내려받기는 서버가 '내보내기 · 내려받기' 줄로 기록한다.
 */
function AuditArchive() {
  const [arc, setArc] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    let active = true;
    fetchJson('/admin/audit/archive')
      .then((d) => { if (active) setArc(d); })
      .catch((e) => { if (active) setErr(e.message); });
    return () => { active = false; };
  }, []);
  if (err) return <div className="muted" style={{ fontSize: 12, marginTop: 14 }}>보관 파일 목록을 읽지 못했습니다: {err}</div>;
  if (!arc) return null;
  const years = arc.retentionDays ? Math.round((arc.retentionDays / 365) * 10) / 10 : null;
  const get = async (month) => {
    setBusy(month);
    try { await downloadFile(`/admin/audit/archive/${encodeURIComponent(month)}/download`, `audit-${month}.ndjson`); }
    catch (e) { setErr(e.message); }
    finally { setBusy(''); }
  };
  return (
    <div style={{ marginTop: 16 }}>
      <div className="section-title" style={{ margin: '6px 0' }}>보관 파일 (달별)</div>
      <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
        위 표는 최근 기록만 보여 줍니다. 그보다 오래된 기록은 달별 보관 파일로 옮겨 {arc.retentionDays ? `${arc.retentionDays}일(약 ${years}년)` : '보관 기간'} 동안 남기고, 기간이 지난 달만 지웁니다.
      </div>
      {(arc.files || []).length === 0
        ? <div className="muted" style={{ fontSize: 12 }}>아직 보관 파일이 없습니다(모든 기록이 위 표에 있습니다).</div>
        : (
          <div className="table-wrap">
            <STable>
              <thead><tr><th>달</th><th>크기</th><th data-nosort>내려받기</th></tr></thead>
              <tbody>
                {arc.files.map((f) => (
                  <tr key={f.month}>
                    <td>{f.month}</td>
                    <td className="muted" data-sort={typeof f.bytes === 'number' ? f.bytes : ''}>{fmtBytes(f.bytes)}</td>
                    <td><button className="logout-btn" style={{ padding: '4px 12px' }} disabled={busy === f.month} onClick={() => get(f.month)}>{busy === f.month ? '받는 중…' : '받기'}</button></td>
                  </tr>
                ))}
              </tbody>
            </STable>
          </div>
        )}
    </div>
  );
}

/** 설정 → 감사 로그: 누가 언제 무엇을 했는지(쓰기/로그인) 기록 조회. */
export default function Audit() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [user, setUser] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(100);
  const [result, setResult] = useState('');

  // 검색어는 입력이 멈춘 뒤(300ms) 보낸다 — 글자마다 요청하지 않는다(v2.611 WEB2611-07).
  const [qDeb, setQDeb] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQDeb(q), 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    // 세대 가드 — 늦게 도착한 이전 조건의 응답이 방금 받은 결과를 덮지 않게(v2.596 WS 규약).
    let active = true;
    const p = new URLSearchParams({ limit: String(limit) });
    if (user) p.set('user', user);
    if (qDeb) p.set('q', qDeb);
    if (result) p.set('result', result);
    fetchJson(`/admin/audit?${p.toString()}`)
      .then((d) => { if (active) { setData(d); setError(null); } })
      .catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [user, qDeb, limit, result]);

  if (error) return <ErrorBox message={error} />;
  if (!data) return <Loading />;

  return (
    <>
      <div className="section-title" style={{ margin: '6px 0' }}>감사 로그 (Audit)</div>
      <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>VM 생성·원격접속·설정 변경·로그인 등 쓰기/인증 행위와 내보내기·내려받기를 기록합니다. 변경 요청은 성공뿐 아니라 실패·거부도 남깁니다{data.failWindowSec ? `(같은 실패는 ${data.failWindowSec}초 동안 한 줄로 합치고, 합친 건수는 따로 한 줄로 남깁니다)` : ''}. (서버 <code>$CONFIG_DIR/audit.ndjson</code>)</div>
      <div className="flex gap wrap" style={{ marginBottom: 8, alignItems: 'center' }}>
        <Select className="select" style={{ maxWidth: 200 }} value={user} onChange={(e) => setUser(e.target.value)}>
          <option value="">전체 사용자</option>
          {(data.users || []).map((u) => <option key={u} value={u}>{u}</option>)}
        </Select>
        <Select className="select" style={{ maxWidth: 170 }} value={result} onChange={(e) => setResult(e.target.value)} aria-label="결과">
          <option value="">전체 결과</option>
          <option value="problem">실패·거부·오류만</option>
          <option value="denied">거부만</option>
          <option value="fail">실패만</option>
          <option value="error">오류만</option>
        </Select>
        <SearchBox className="input" style={{ maxWidth: 260 }} placeholder="작업/대상 검색" value={q} onChange={setQ} />
        <span className="muted" style={{ fontSize: 12 }}>{data.total}건</span>
      </div>
      <div className="table-wrap" style={{ maxHeight: '60vh' }}>
        <STable>
          <thead><tr><th>시각</th><th>사용자</th><th>작업</th><th>결과</th><th>대상</th><th>IP</th></tr></thead>
          <tbody>
            {data.items.length === 0 && <tr><td colSpan={6} className="center muted" style={{ padding: 22 }}>기록이 없습니다.</td></tr>}
            {data.items.map((e, i) => (
              <tr key={i}>
                <td className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{new Date(e.at).toLocaleString()}</td>
                <td><b>{e.user}</b></td>
                {/* ⚠ `action` 이 빈 줄은 v2.568 이전 `logAudit(req, …)` 오용으로 **기록 자체가 소실**된 것이다.
                    빈칸으로 두면 화면 결함처럼 읽히므로 소실 사실을 말한다 — 값을 지어내지 않는다. */}
                <td>
                  {e.action
                    ? (/실패|거부/.test(e.action) ? <span className="badge red">{e.action}</span> : e.action)
                    : <span className="muted" title="이 줄은 작업 이름이 기록되지 않았습니다(v2.568 이전 기록 결함). 사용자·시각·IP 는 유효합니다.">작업 미기록</span>}
                  {e.detail ? <span className="muted" style={{ fontSize: 11 }}> · {e.detail}</span> : ''}
                </td>
                <td style={{ whiteSpace: 'nowrap' }} data-sort={e.result ? RESULT_ORDER[e.result] : 0}>
                  {e.result
                    ? <span className={`badge ${e.result === 'denied' ? 'red' : 'amber'}`} title={`HTTP ${e.status || '?'}`}>{RESULT_TEXT[e.result] || e.result}{e.status ? ` ${e.status}` : ''}</span>
                    : <span className="muted" style={{ fontSize: 12 }}>성공</span>}
                </td>
                <td className="muted" style={{ fontSize: 12 }}>{e.target || '—'}</td>
                <td className="muted" style={{ fontSize: 12 }}>{e.ip || '—'}</td>
              </tr>
            ))}
          </tbody>
        </STable>
      </div>
      {data.total > data.items.length && (
        <div style={{ marginTop: 8, textAlign: 'center' }}>
          <button className="logout-btn" style={{ padding: '8px 18px' }} onClick={() => setLimit((l) => l + 200)}>더 보기 ({data.items.length}/{data.total})</button>
        </div>
      )}
      <AuditArchive />
      <EdgeAuditPanel />
    </>
  );
}

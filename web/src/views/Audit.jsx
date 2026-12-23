import React, { useEffect, useState } from 'react';
import { fetchJson, downloadFile } from '../api.js';
import { Loading, ErrorBox, SearchBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import EdgeAuditPanel from './EdgeAuditPanel.jsx';
import AuditEntryExtra from './AuditEntryExtra.jsx';
import { chainVerifyText, localDayRangeIso } from './auditEntryText.js';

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

/**
 * v3.111(A10): 이 포탈 작업 기록의 줄 이음 검사 — 버튼으로만 부른다(파일 전체를 읽는다 — 폴링 금지).
 */
function AuditChainCheck() {
  const [v, setV] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setErr(null);
    try { setV(await fetchJson('/admin/audit/verify')); } catch (e) { setErr(e.message); setV(null); } finally { setBusy(false); }
  };
  return (
    <div className="flex gap wrap" style={{ alignItems: 'center', margin: '4px 0 8px', fontSize: 12 }}>
      <button className="logout-btn" style={{ padding: '4px 12px' }} disabled={busy} onClick={run}>{busy ? '검사 중…' : '이음 검사'}</button>
      <span className="muted">줄마다 앞 줄의 해시를 잇습니다 — 기록을 지우거나 고치면 끊긴 곳으로 드러납니다.</span>
      {err && <span className="badge red">{err}</span>}
      {v && <span className={`badge ${v.breaks?.length ? 'red' : 'green'}`} style={{ whiteSpace: 'normal' }}>{chainVerifyText(v)}</span>}
      {v?.breaks?.length > 0 && (
        <span className="muted" style={{ minWidth: 0, wordBreak: 'break-all' }}>끊긴 곳: {v.breaks.slice(0, 5).map((b) => `${b.file} ${b.line}번째 줄${b.at ? `(${new Date(b.at).toLocaleString()})` : ''}`).join(', ')}{v.breaks.length > 5 ? ` 외 ${v.breaks.length - 5}곳` : ''}</span>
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
  // v3.111(A12): 기간(보관 파일까지). 둘 다 고르고 '기간 조회' 를 눌러야 바뀐다(날짜 칸을 만질 때마다 큰 파일을 읽지 않게).
  const [fromIn, setFromIn] = useState('');
  const [toIn, setToIn] = useState('');
  const [range, setRange] = useState(null);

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
    if (range) { p.set('from', range.from); p.set('to', range.to); }
    fetchJson(`/admin/audit?${p.toString()}`)
      .then((d) => { if (active) { setData(d); setError(null); } })
      .catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [user, qDeb, limit, result, range]);

  const rangeBar = (
    <div className="flex gap wrap" style={{ marginBottom: 8, alignItems: 'center', fontSize: 12 }}>
      <span className="muted">기간</span>
      <input type="date" className="input" style={{ maxWidth: 160 }} value={fromIn} onChange={(e) => setFromIn(e.target.value)} aria-label="시작 날짜" />
      <span className="muted">~</span>
      <input type="date" className="input" style={{ maxWidth: 160 }} value={toIn} onChange={(e) => setToIn(e.target.value)} aria-label="끝 날짜" />
      <button className="logout-btn" style={{ padding: '4px 12px' }} disabled={!fromIn || !toIn} onClick={() => { setLimit(100); setError(null); setData(null); setRange(localDayRangeIso(fromIn, toIn)); }}>기간 조회(보관 파일 포함)</button>
      {range && <button className="logout-btn" style={{ padding: '4px 12px' }} onClick={() => { setLimit(100); setError(null); setData(null); setRange(null); }}>최근 기록으로</button>}
    </div>
  );
  if (error) return <>{rangeBar}<ErrorBox message={error} /></>;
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
        <span className="muted" style={{ fontSize: 12 }}>{data.total}건{data.range ? ` · ${new Date(data.range.from).toLocaleDateString()} ~ ${new Date(data.range.to).toLocaleDateString()}` : ' · 최근 기록'}</span>
      </div>
      {rangeBar}
      {data.range && (data.capped || data.partial || (data.unreadable || []).length > 0) && (
        <div className="badge amber" style={{ display: 'inline-block', marginBottom: 8, whiteSpace: 'normal' }}>
          {[data.capped ? '맞은 줄이 상한을 넘어 최신 쪽만 보입니다(기간을 좁히세요)' : '', data.partial ? `읽는 양 상한에 닿아 오래된 쪽${(data.skipped || []).length ? `(${data.skipped.join(', ')})` : ''}을 읽지 못했습니다(최근 기록부터 읽음 — 기간을 좁히세요)` : '', (data.unreadable || []).length ? `읽지 못한 파일: ${data.unreadable.join(', ')}` : ''].filter(Boolean).join(' · ')}
        </div>
      )}
      <AuditChainCheck />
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
                {/* 공백 없는 긴 사유 · 대상 글도 칸 안에서 줄을 바꾼다(VM 성격 지정 디버깅 2회차: 200자 사유 한 줄로 표가 2,235px 로 늘어 결과 · 대상 칸이 밖으로 밀렸다) */}
                <td style={{ whiteSpace: 'normal', minWidth: 260, overflowWrap: 'anywhere' }}>
                  {e.action
                    ? (/실패|거부/.test(e.action) ? <span className="badge red">{e.action}</span> : e.action)
                    : <span className="muted" title="이 줄은 작업 이름이 기록되지 않았습니다(v2.568 이전 기록 결함). 사용자·시각·IP 는 유효합니다.">작업 미기록</span>}
                  {e.detail ? <span className="muted" style={{ fontSize: 11 }}> · {e.detail}</span> : ''}
                  <AuditEntryExtra e={e} />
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

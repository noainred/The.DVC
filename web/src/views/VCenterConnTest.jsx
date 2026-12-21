import React, { useEffect, useRef, useState } from 'react';
import BoldText from '../components/boldText.jsx';
import { fetchJson, postJson } from '../api.js';
import { Loading, ErrorBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import TlsApprovePrompt, { tlsOfferKey } from './TlsApprovePrompt.jsx'; // v3.112: 인증서 거부 → '지문을 등록하시겠습니까?'

/**
 * vCenter 연결 테스트 — 등록된 모든 vCenter의 로그인 연결을 한 번에(병렬) 점검한다.
 * 실패 항목은 사유/힌트를 보여주고, 중계(HAProxy) 경로 단계별 테스트(TCP·TLS·HTTP)로 어디서
 * 막혔는지 바로 짚을 수 있게 한다. (수집을 켜기 전 자격증명/네트워크 사전 검증용)
 */
export default function VCenterConnTest() {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [results, setResults] = useState({}); // id -> { ok, ms, reason, hint, code, testing }
  const [busyAll, setBusyAll] = useState(false);
  const [onlyEnabled, setOnlyEnabled] = useState(false);
  const [testedAt, setTestedAt] = useState(null);

  const load = async () => {
    try { const r = await fetchJson('/admin/vcenters'); setList(r.vcenters || []); setError(null); }
    catch (e) { setError(e.message); }
  };
  useEffect(() => { load(); }, []);

  // v3.112(반증 8): 행 재시험과 전체 테스트가 겹치면 늦게 온 이전 응답(지문 등록 전 결과)이 새 결과를 덮어 이미 등록한 지문을 다시 물었다 —
  //   vCenter 마다 회차를 매겨 마지막으로 시작한 시험의 응답만 받는다(늦게 온 이전 응답은 버린다 — 프론트엔드 회귀 방지 규칙).
  const runSeq = useRef({});
  const nextSeq = (id) => { runSeq.current[id] = (runSeq.current[id] || 0) + 1; return runSeq.current[id]; };
  const isLatest = (id, n) => runSeq.current[id] === n;
  // note — 지문 등록 직후의 재시험이면 등록 사실(TlsApprovePrompt 의 okText)을 결과 옆에 남긴다(패널은 재시험이 시작되며 내려간다 — 반증 2).
  const testOne = async (vc, note = '') => {
    const n = nextSeq(vc.id);
    const tlsNote = typeof note === 'string' ? note : '';
    setResults((m) => ({ ...m, [vc.id]: { ...m[vc.id], testing: true } }));
    try {
      const r = await postJson('/admin/vcenters/test', { id: vc.id });
      if (isLatest(vc.id, n)) setResults((m) => ({ ...m, [vc.id]: { ...r, testing: false, tlsNote } }));
    } catch (e) {
      if (isLatest(vc.id, n)) setResults((m) => ({ ...m, [vc.id]: { ok: false, reason: e.message, testing: false, tlsNote } }));
    }
  };

  const testAll = async () => {
    setBusyAll(true);
    // 진행중 표시(병렬 테스트라 결과는 한 번에 들어옴)
    const targets = (list || []).filter((v) => !onlyEnabled || v.enabled !== false);
    const seqs = {};
    targets.forEach((v) => { seqs[v.id] = nextSeq(v.id); });
    setResults((m) => { const n = { ...m }; targets.forEach((v) => { n[v.id] = { ...n[v.id], testing: true }; }); return n; });
    try {
      const r = await postJson(`/admin/vcenters/test-all${onlyEnabled ? '?only=enabled' : ''}`, {});
      const map = {};
      (r.results || []).forEach((x) => { if (seqs[x.id] != null && isLatest(x.id, seqs[x.id])) map[x.id] = { ...x, testing: false }; });
      // 재반증 3(그 전부터 있던 멈춤): 서버는 쓰기 범위 · 서버 쪽 수집 사용 기준으로 거르므로 응답에 없는 행이 있다 — '테스트 중…' 에 멈추지 않게 푼다(이번 전체 테스트에서 시험하지 않음으로 표시 — 실패로 세지 않는다).
      targets.forEach((v) => { if (!map[v.id] && isLatest(v.id, seqs[v.id])) map[v.id] = { testing: false, notTested: true }; });
      setResults((m) => ({ ...m, ...map }));
      setTestedAt(r.testedAt || Date.now());
    } catch (e) {
      setError(e.message);
      setResults((m) => { const n = { ...m }; targets.forEach((v) => { if (isLatest(v.id, seqs[v.id])) n[v.id] = { ...n[v.id], testing: false }; }); return n; });
    } finally { setBusyAll(false); }
  };

  if (error) return <ErrorBox message={error} />;
  if (!list) return <Loading />;

  const shown = list.filter((v) => !onlyEnabled || v.enabled !== false);
  const done = shown.filter((v) => results[v.id] && !results[v.id].testing && !results[v.id].notTested);
  const okN = done.filter((v) => results[v.id].ok).length;
  const failN = done.length - okN;
  // 실패 행의 중계 경로 진단 판정을 집계 — 전체가 같은 단계에서 막히면 공통 원인을 바로 안내.
  const verdicts = done.reduce((acc, v) => {
    const st = results[v.id]?.relay?.verdict?.state;
    if (st && st !== 'ok') acc[st] = (acc[st] || 0) + 1;
    return acc;
  }, {});
  const VERDICT_LABEL = {
    tcp: 'TCP 연결 실패(경로/방화벽/호스트 다운)',
    tls: 'TLS 무응답(HAProxy frontend만 살고 backend 끊김 의심)',
    http: 'HTTP 무응답(TLS는 되나 vCenter vpxd 지연/중단)',
  };
  const topVerdict = Object.entries(verdicts).sort((a, b) => b[1] - a[1])[0];

  return (
    <>
      <div className="flex between wrap gap" style={{ marginBottom: 6, alignItems: 'center' }}>
        <div className="section-title" style={{ margin: '6px 0' }}>vCenter 연결 테스트 (관리자)</div>
        <div className="flex gap" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <label className="muted flex gap" style={{ alignItems: 'center', fontSize: 12 }} title="‘수집 사용’으로 설정된 vCenter만 테스트">
            <input type="checkbox" checked={onlyEnabled} onChange={(e) => setOnlyEnabled(e.target.checked)} /> 수집 사용만
          </label>
          <button className="login-btn" style={{ flex: 'none', padding: '9px 16px' }} disabled={busyAll || shown.length === 0} onClick={testAll}>
            {busyAll ? '테스트 중…' : `전체 연결 테스트 (${shown.length})`}
          </button>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 12, padding: '10px 14px' }}>
        <div className="flex gap wrap" style={{ alignItems: 'center' }}>
          <span className="badge green">정상 {okN}</span>
          <span className="badge red">실패 {failN}</span>
          <span className="badge gray">미실행 {shown.length - done.length}</span>
          {testedAt && <span className="muted" style={{ fontSize: 12 }}>· 마지막 전체 테스트 {new Date(testedAt).toLocaleTimeString('ko-KR')}</span>}
          <span className="muted" style={{ fontSize: 12 }}>· 각 vCenter에 로그인→로그아웃을 시도해 연결/자격증명을 검증합니다.</span>
        </div>
        {topVerdict && failN >= 2 && (
          <div style={{ marginTop: 8, padding: '8px 12px', borderRadius: 8, fontSize: 13, background: 'rgba(245,158,11,.12)', color: 'var(--amber)' }}>
            ⚠️ 실패 {failN}건 중 <b>{topVerdict[1]}건</b>이 같은 단계에서 막혔습니다: <b>{VERDICT_LABEL[topVerdict[0]] || topVerdict[0]}</b>.
            {topVerdict[0] === 'tcp' && ' 여러 vCenter가 동시에 TCP부터 막히면 포탈 서버→해당 대역 라우팅/방화벽 또는 중계 서버 다운을 먼저 확인하세요(telnet도 안 될 가능성).'}
            {topVerdict[0] === 'tls' && ' TCP는 되는데 TLS가 무응답이면 중계(HAProxy) backend(vCenter) 연결이 끊긴 상태가 유력 — 중계 서버에서 HAProxy backend UP 확인 후 systemctl restart haproxy.'}
          </div>
        )}
      </div>

      <div className="table-wrap">
        <STable>
          <thead><tr>
            <th>ID</th><th>이름</th><th>호스트</th><th>수집</th><th>결과</th><th className="right">작업</th>
          </tr></thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={6} className="center muted" style={{ padding: 28 }}>등록된 vCenter가 없습니다. ‘vCenter 관리’에서 먼저 등록하세요.</td></tr>}
            {shown.map((vc) => {
              const r = results[vc.id];
              return (
                <tr key={vc.id}>
                  <td><b>{vc.id}</b></td>
                  <td>{vc.name}{vc.collectMode === 'site' && <span className="badge amber" style={{ marginLeft: 6, fontSize: 10 }}>사이트 위임</span>}</td>
                  <td className="muted">{vc.host}</td>
                  <td>{vc.enabled !== false ? <span className="badge green">사용</span> : <span className="badge gray">중지</span>}</td>
                  <td>
                    {!r && <span className="muted">—</span>}
                    {r && !r.testing && r.notTested && <span className="muted" style={{ whiteSpace: 'normal' }}>이번 전체 테스트 결과에 이 항목이 없습니다(이 계정의 쓰기 범위 밖 · ‘수집 사용만’ 일 때 서버에서 수집이 꺼짐 · 화면을 연 뒤 삭제됨 등).</span>}
                    {r?.testing && <span className="badge blue">테스트 중…</span>}
                    {r && !r.testing && r.tlsNote && <div style={{ color: '#4ade80', fontSize: 12, marginBottom: 3, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>🔐 {r.tlsNote}</div>}
                    {r && !r.testing && r.ok && <span className="badge green">✓ 연결 성공 {r.ms != null ? `(${r.ms}ms)` : ''}</span>}
                    {r && !r.testing && !r.ok && !r.notTested && (
                      // v3.112: 표 셀은 전역 'tbody td { white-space: nowrap }' 이라 긴 사유(인증서 거부 문구 ~300자)가 줄바꿈 없이 셀을 늘려
                      //   작업 열·지문 등록 패널이 표 밖으로 밀렸다(Chromium 1440 실측) — 이 블록만 줄바꿈하고 폭을 묶는다.
                      <div style={{ whiteSpace: 'normal', minWidth: 280, maxWidth: 620 }}>
                        <span className="badge red">✗ 실패</span>
                        <span style={{ marginLeft: 6, color: '#f87171', fontSize: 13, overflowWrap: 'anywhere' }}>{r.reason}</span>
                        {r.hint && <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>💡 {r.hint}</div>}
                        {r.tlsPeer && <TlsApprovePrompt key={tlsOfferKey(r.tlsPeer)} offer={r.tlsPeer} device="vCenter" compact onApproved={(okText) => testOne(vc, okText)} />}
                        {/* 전체 테스트가 자동 첨부한 경로 진단(있으면 클릭 없이 즉시 표시) */}
                        {r.relay && <RelaySteps r={r.relay} />}
                      </div>
                    )}
                  </td>
                  <td className="right nowrap">
                    <button className="tab" disabled={r?.testing} onClick={() => testOne(vc)}>{r?.testing ? '…' : '테스트'}</button>
                    {r && !r.testing && !r.ok && !r.notTested && !r.relay && <RelayTest vcenterId={vc.id} />}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </STable>
      </div>
      <div className="muted" style={{ marginTop: 10, fontSize: 12, lineHeight: 1.7 }}>
        · 연결 실패 시 <b>중계 경로 테스트</b>로 TCP→TLS→HTTP 어느 단계에서 막혔는지 확인할 수 있습니다(HAProxy 중계 환경 진단).
        · 자격증명은 저장된 값을 사용합니다. 새 자격증명 검증은 ‘vCenter 관리 → 수정 → 연결 테스트’를 이용하세요.
      </div>
    </>
  );
}

/** 중계 경로 진단 결과(TCP·TLS·HTTP)를 단계 배지 + 판정으로 표시(공용 표현 컴포넌트). */
function RelaySteps({ r }) {
  if (!r) return null;
  if (r.ok === false) return <div style={{ marginTop: 6, color: '#f87171', fontSize: 12 }}>{r.reason}</div>;
  const Step = ({ label, s }) => {
    if (!s) return <span className="badge gray" style={{ marginRight: 4 }}>{label} —</span>;
    return <span className={`badge ${s.ok ? 'green' : 'red'}`} style={{ marginRight: 4 }} title={s.error || ''}>{label} {s.ok ? '✓' : '✗'}{s.ms != null ? ` ${s.ms}ms` : ''}</span>;
  };
  return (
    <div style={{ marginTop: 6, fontSize: 12 }}>
      <div className="muted" style={{ marginBottom: 4 }}>중계 경로 · 대상 {r.host}:{r.port}</div>
      <div style={{ marginBottom: 4 }}>
        <Step label="TCP" s={r.steps.tcp} />
        <Step label="TLS" s={r.steps.tls} />
        <Step label="HTTP" s={r.steps.http} />
        {/* v2.439: TLS 가 '평문 응답' 으로 판정되면 그 포트의 정체를 평문 HTTP 로 확인한 결과를 함께 보여준다. */}
        {r.steps.plain && <Step label="평문 HTTP" s={r.steps.plain} />}
        {r.portRole && <span className="badge gray" style={{ marginRight: 4 }} title="중계 표준 포트 규약">:{r.port} = {r.portRole}</span>}
      </div>
      {/* TLS 실패 원문은 원인 판별의 근거라 접어 두지 않고 그대로 보여준다(예전엔 title 툴팁뿐이었다). */}
      {r.steps.tls && !r.steps.tls.ok && r.steps.tls.error && (
        <div className="muted" style={{ marginBottom: 4, fontSize: 11, wordBreak: 'break-all' }}>TLS 오류 원문: <code>{r.steps.tls.error}</code></div>
      )}
      <div style={{ color: r.verdict.state === 'ok' ? 'var(--green)' : 'var(--amber)', lineHeight: 1.6 }}>
        {r.verdict.state === 'ok' ? '✅' : '⚠️'} <BoldText text={r.verdict.text} />
      </div>
    </div>
  );
}

/** 중계 경로 단계별 진단(TCP·TLS·HTTP)을 개별 행에서 수동 실행(전체 테스트로 자동 첨부가 없을 때). */
function RelayTest({ vcenterId }) {
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState(null);
  const run = async () => {
    setBusy(true); setR(null);
    // 132회차: 이 GET 은 서버가 실제로 TCP → TLS → HTTP 를 두드린다(단계마다 6초 + 이름 풀이) — 기본 20초 시한 · 재시도 2회를 타면 응답이 늦을 때
    //   같은 진단이 세 번 시작되고 60초 뒤에야 '시간 초과' 만 보였다. 넉넉히 한 번만 기다린다.
    try { setR(await fetchJson(`/admin/vcenter/relay-test?vcenterId=${encodeURIComponent(vcenterId)}`, {}, undefined, { timeoutMs: 45_000, retries: 0 })); }
    catch (e) { setR({ ok: false, reason: e.message }); }
    setBusy(false);
  };
  return (
    <div style={{ marginTop: 6, textAlign: 'left' }}>
      <button className="tab" disabled={busy} onClick={run}>{busy ? '진단 중…' : '🔎 중계 경로'}</button>
      {r && <RelaySteps r={r} />}
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { fetchJson, postJson, delJson } from '../api.js';
import { requireChanged } from './changeResult.js';   // 112회차: delJson 은 409 · 400 을 던지지 않고 본문을 준다 — 거절(등록부 읽기 오류 · 사용 중)을 삭제 성공으로 읽지 않는다
import { Loading, ErrorBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import { countText, durationText, strField, foldRowText } from './agentScanText.js'; // v2.598 CENTRAL-03: 숫자만 글자로, 나머지는 —

/**
 * 에이전트 작업(옛 엣지별 IP 배정) — v3.128(iDRAC 법인 전환 5-4 · 결정 I7)부터 **남은 배정을 보고 iDRAC 스캔 대역으로 옮기는** 화면이다.
 *   새 배정 · 수정 · CSV 가져오기는 닫혔다(서버 410). 배정은 스캔마다 계정을 엣지로 내려보내는 두 번째 길이라 대역 하나로 합친다.
 */
export default function AgentScans() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [plan, setPlan] = useState(null);        // 옮기기 미리 보기(서버 값)
  const [scanOff, setScanOff] = useState(false); // 중앙 주기 스캔이 꺼져 있다
  const [off, setOff] = useState(() => new Set()); // 이번에 옮기지 않을 엣지
  const [corps, setCorps] = useState({});          // 엣지(소문자) → 고른 법인
  const [dcs, setDcs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  // v2.977(전체 점검): 403 · 404 는 다시 물어도 같다 — 폴링을 멈추고 오류 객체를 넘겨 ErrorBox 가 권한 안내로 그리게 한다.
  const pollRef = React.useRef(null);
  const seq = React.useRef(0);
  const busyLoad = React.useRef(0);   // 기다리는 조회 수 — 주기 조회는 앞 응답이 오기 전에 겹치지 않는다(느린 회선에서 모든 응답이 버려지지 않게)
  const load = async () => {
    busyLoad.current += 1;
    const my = ++seq.current;   // 늦게 온 이전 응답은 버린다(옮긴 배정이 다시 보이지 않게)
    try { const d = await fetchJson('/admin/assignments'); if (my === seq.current) { setData(d); setError(null); } }
    catch (e) {
      if (my !== seq.current) return;
      setError(e);
      if ((e?.status === 403 || e?.status === 404) && pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    } finally { busyLoad.current -= 1; }
  };
  useEffect(() => {
    load();
    pollRef.current = setInterval(() => { if (!busyLoad.current) load(); }, 15_000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); pollRef.current = null; };
  }, []);

  if (error && !data) return <ErrorBox error={error} />; // 데이터 보유 중 일시 폴링 오류로 화면 전체를 갈아치우지 않음(CLAUDE.md)
  if (!data) return <Loading />;

  const run = async (fn) => { setBusy(true); setMsg(null); try { await fn(); } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); } };
  const preview = (next = corps) => run(async () => {
    const [r, d] = await Promise.all([postJson('/admin/assignments/fold', { dryRun: true, corps: next }), dcs.length ? null : fetchJson('/admin/datacenters')]);
    if (!r?.ok) throw new Error(r?.reason || '미리 보기를 만들지 못했습니다.');
    if (d) setDcs(d.datacenters || []);
    setPlan(r.rows); setScanOff(r.intervalMs === 0);
  });
  const pickCorp = (agent, v) => { const next = { ...corps, [agent.toLowerCase()]: v }; setCorps(next); preview(next); };
  const due = (plan || []).filter((r) => !r.block && !off.has(r.agent));
  const toggle = (agent) => setOff((o) => { const n = new Set(o); if (n.has(agent)) n.delete(agent); else n.add(agent); return n; });
  const fold = () => run(async () => {
    const r = await postJson('/admin/assignments/fold', { agents: due.map((x) => x.agent), corps });
    if (!r?.ok) throw new Error(r?.reason || '옮기지 못했습니다.');
    setPlan(null);
    setMsg({ ok: !r.skipped?.length, text: `배정 ${r.moved.length}개를 iDRAC 스캔 대역으로 옮겼습니다${r.skipped?.length ? ` · 제외: ${r.skipped.map((x) => `${x.agent} — ${x.reason}`).join(' / ')}` : ''}. 다음은 설정 › iDRAC 의 ‘법인 대역 대조’ 에서 법인 관리로 전환하세요.` });
    await load();
  });

  const remove = async (a) => {
    if (!window.confirm(`'${a.agent}' 배정을 삭제할까요? 그 엣지는 이 배정으로 더 스캔하지 않습니다.`)) return;
    setBusy(true); setMsg(null);
    try { requireChanged(await delJson(`/admin/assignments/${encodeURIComponent(a.agent)}`)); await load(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  };

  const list = data.assignments || [];
  const results = data.results || {};

  return (
    <>
      <div className="flex between wrap gap" style={{ marginBottom: 6 }}>
        <div className="section-title" style={{ margin: '6px 0' }}>에이전트 작업 — 옛 엣지별 IP 배정 (관리자)</div>
        <div className="flex gap" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <a className="logout-btn" style={{ padding: '9px 14px', textDecoration: 'none' }} href="#/settings/idrac-admin">iDRAC 스캔 대역 열기</a>
          {list.length > 0 && <button className="login-btn" style={{ flex: 'none', padding: '9px 16px' }} disabled={busy} onClick={() => preview()}>{busy && !plan ? '확인 중…' : '스캔 대역으로 옮기기 — 미리 보기'}</button>}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 12, padding: '10px 14px' }}>
        <div className="muted" style={{ fontSize: 12, lineHeight: 1.8 }}>
          이 배정은 스캔할 때마다 중앙의 iDRAC 계정을 엣지로 내려보냅니다. 그래서 <b>새 배정과 수정은 닫혔고</b>, 엣지가 스캔할 대역은 설정의 iDRAC 스캔 대역에서 등록합니다.
          남은 배정은 대역으로 옮겨 다른 대역과 같은 절차로 법인 관리로 바꿉니다. 옮기기 전까지는 엣지가 예전대로 스캔합니다.
        </div>
      </div>

      {msg && <div role="status" style={{ marginBottom: 10, fontSize: 13, color: msg.ok ? 'var(--green)' : 'var(--amber)', overflowWrap: 'anywhere' }}>{msg.text}</div>}
      {plan && (
        <div className="card" style={{ marginBottom: 12, padding: '10px 14px', borderColor: 'var(--amber)', minWidth: 0 }}>
          <div style={{ fontSize: 13 }}>계정은 중앙 대역에 그대로 저장되고, 엣지 배정은 지워집니다. 옮긴 대역은 중앙이 정한 스캔 주기로 엣지가 스캔합니다.{scanOff ? <span style={{ color: 'var(--amber)' }}> 지금 중앙의 주기 스캔이 꺼져 있어, 옮긴 대역은 직접 스캔을 눌러야 돕니다.</span> : null}</div>
          <div className="table-wrap" style={{ marginTop: 8, overflowX: 'auto' }}>
            <STable minWidth={720}>
              <thead><tr><th data-nosort style={{ width: 28 }}></th><th>에이전트</th><th>IP 대역</th><th>법인</th><th>옮기는 방법</th></tr></thead>
              <tbody>
                {plan.map((r) => (
                  <tr key={r.agent}>
                    <td data-nosort><input type="checkbox" checked={!r.block && !off.has(r.agent)} disabled={busy || !!r.block} onChange={() => toggle(r.agent)} aria-label={`${r.agent} 배정을 옮기기`} /></td>
                    <td><b>{r.agent}</b></td>
                    <td className="muted" style={{ whiteSpace: 'normal', minWidth: 180, overflowWrap: 'anywhere' }} title={r.ranges.join('\n')}>{r.ranges.slice(0, 4).join(', ')}{r.rangeCount > 4 ? ` 외 ${r.rangeCount - 4}개` : ''} · 주소 {r.ips}개</td>
                    <td data-sort={r.corp}>{r.corpFixed ? (dcs.find((d) => d.id === r.corp)?.name || r.corp)
                      : <Select className="select" value={corps[r.agent.toLowerCase()] || ''} disabled={busy} onChange={(e) => pickCorp(r.agent, e.target.value)} aria-label={`${r.agent} 배정의 법인`}>
                        <option value="">— 법인 고르기 —</option>
                        {dcs.filter((d) => !r.presets.length || r.presets.some((p) => p.toLowerCase() === String(d.id).toLowerCase())).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </Select>}</td>
                    <td style={{ whiteSpace: 'normal', minWidth: 200, color: r.block ? 'var(--amber)' : undefined }}>{foldRowText(r)}</td>
                  </tr>
                ))}
              </tbody>
            </STable>
          </div>
          <div className="flex gap" style={{ flexWrap: 'wrap', marginTop: 8 }}>
            <button className="login-btn" style={{ flex: 'none', padding: '7px 14px' }} disabled={busy || !due.length} onClick={fold}>{busy ? '처리 중…' : `배정 ${due.length}개 옮기기`}</button>
            <button className="logout-btn" style={{ padding: '7px 14px' }} disabled={busy} onClick={() => setPlan(null)}>취소</button>
          </div>
        </div>
      )}

      <div className="table-wrap">
        <STable>
          <thead><tr>
            <th>에이전트</th><th>IP 대역</th><th>계정</th><th>상태</th><th>마지막 스캔</th><th>발견</th><th className="right">작업</th>
          </tr></thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={7} className="center muted" style={{ padding: 28 }}>남은 배정이 없습니다. 엣지가 스캔할 대역은 iDRAC 스캔 대역에서 등록합니다.</td></tr>}
            {list.map((a) => {
              const r = results[a.agent];
              return (
                <React.Fragment key={a.agent}>
                  <tr>
                    <td><b>{a.agent}</b></td>
                    <td className="muted" style={{ maxWidth: 260, whiteSpace: 'pre-wrap', fontSize: 12 }}>{a.ips}</td>
                    <td className="muted">{a.username}</td>
                    <td>{a.enabled === false ? <span className="badge gray">중지</span> : <span className="badge green">on</span>}</td>
                    <td className="muted">{r?.at ? new Date(r.at).toLocaleString('ko-KR') : <span className="muted">미보고</span>}{r?.error && <span className="badge red" style={{ marginLeft: 6 }} title={strField(r.error)}>오류</span>}</td>
                    <td className="tabular">
                      {r && !r.error ? <>
                        <b style={{ color: 'var(--green)' }}>{countText(r.foundCount)}</b> / {countText(r.scanned)}
                        {Array.isArray(r.found) && r.found.length > 0 && <button className="tab" style={{ marginLeft: 6 }} onClick={() => setExpanded(expanded === a.agent ? null : a.agent)}>{expanded === a.agent ? '접기' : '보기'}</button>}
                      </> : '—'}
                    </td>
                    <td className="right nowrap">
                      <button className="tab" style={{ color: 'var(--red)' }} disabled={busy} onClick={() => remove(a)}>삭제</button>
                    </td>
                  </tr>
                  {expanded === a.agent && Array.isArray(r?.found) && r.found.length > 0 && (
                    <tr><td colSpan={7} style={{ background: 'rgba(12,19,34,.5)' }}>
                      <div style={{ maxHeight: 220, overflowY: 'auto', fontSize: 12 }}>
                        <STable><thead><tr><th>IP</th><th>서비스태그</th><th>호스트명</th><th>모델</th></tr></thead>
                          <tbody>
                            {r.found.filter((f) => f && typeof f === 'object').map((f, i) => (
                              <tr key={strField(f.ip) || i}><td><b>{strField(f.ip) || '—'}</b></td><td className="muted">{strField(f.serviceTag) || '—'}</td><td className="muted">{strField(f.hostName) || '—'}</td><td className="muted">{[strField(f.manufacturer), strField(f.model)].filter(Boolean).join(' ') || '—'}</td></tr>
                            ))}
                          </tbody>
                        </STable>
                      </div>
                      <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>미응답 {countText(r.unreachable)} · 타장비 {countText(r.notIdrac)} · 인증실패 {countText(r.authFailed)}{durationText(r.durationMs)}</div>
                    </td></tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </STable>
      </div>
    </>
  );
}

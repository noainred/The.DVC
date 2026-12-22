import React, { useEffect, useMemo, useRef, useState } from 'react';
import { downloadFailText } from '../downloadFailText.js'; // v2.618 WEB-6
import { pduTotals, pduTotalNote, pduPowerMark } from './pduTotals.js';
import { STable } from '../../components/STable.jsx';
import { useHashTab } from '../../hooks/useHashTab.js';
import { fetchJson, postJson, putJson, delJson, downloadFile, usePolling, canCsv } from '../../api.js';
import DeviceSiteField from '../DeviceSiteField.jsx';   // 발견 D5
import { saveDeviceSiteAfter } from '../deviceSiteText.js';
import { droppedSecretNote } from '../droppedSecretText.js';
import { Loading, ErrorBox, SearchBox } from '../../components/ui.jsx';
import EscClose from '../../components/EscClose.jsx';
import PduCharts from './PduCharts.jsx';
import BoldText from '../../components/boldText.jsx';
import { authStopInfo, authStopSummary, authStopSummaryUnreadOnly, authStopShort } from './storageAuthText.js'; // v2.590: 인증 실패 정지 안내(도구 공통)
import { collectDropNote } from './collectDropText.js'; // v2.591: 결과 없이 폐기된 위임 '지금 수집' 요청
import { agoText } from './relTime.js';
import { edgeClockAheadMark, edgeClockFootnote } from './edgeLateText.js'; // v2.631 A6-2631-04: 엣지 시계 빠름 표지
import { hostText, addressHiddenNote } from './addressHiddenText.js'; // v2.599 AUTHZ-2599-03
import { missingChoice } from '../idrac/scanRangeFormText.js'; // v2.630 WEB2630-03
import { changedIntervalBody } from '../settingsFormDiff.js'; // v2.630 WEB2630-02
import { requireChanged } from '../changeResult.js'; // v2.742(WEB-03): 200 {ok:false} 를 성공으로 읽지 않는다
import { unreadKind, staleSeedLock } from '../settingsUnread.js';   // 133회차: 임계치 파일을 못 읽은 동안 연 창(기본값으로 채움)의 저장을 잠근다(112회차 규약)
import useSearchHandoff, { useFocusHandoff } from '../../hooks/useSearchHandoff.js'; // v2.911 ⌘K 통합 장비 검색 — 검색어 · 고른 장비

/**
 * 특수 기능 › PDU 정보 — APC Rack PDU 2G(rpdu2g) 전력·뱅크·온도·습도.
 *
 * 설계 메모:
 *  - **센서/PDU 수량을 사람이 입력하지 않는다.** 수집기가 장비에 물어 자동 탐지하므로
 *    화면도 '탐지된 만큼' 그린다(1대 1센서든 4대 데이지체인이든 같은 화면).
 *  - 값이 없으면 **'—'** 로 둔다. 0 으로 그리면 '측정값 0'과 구분이 사라진다.
 */

const EMPTY = { id: '', name: '', host: '', username: 'apc', password: '', sshPort: 22, datacenterId: '', agent: '', enabled: true, note: '' };

const fmtW = (w) => (w == null ? '—' : (w >= 1000 ? `${(w / 1000).toFixed(2)} kW` : `${Math.round(w)} W`));
const fmtC = (c) => (c == null ? '—' : `${c.toFixed(1)} ℃`);
const fmtH = (h) => (h == null ? '—' : `${Math.round(h)} %RH`);
const fmtA = (a) => (a == null ? '—' : `${Number(a).toFixed(1)} A`);
// v2.613 DEPS2613-11: 상대시각은 공용 코어 relTime.agoText 하나다(로컬 ago 사본 제거).

export default function PduTool() {
  const [form, setForm] = useState(null);
  const [siteSel, setSiteSel] = useState(null);   // 발견 D5: 등록 폼의 데이터센터(null = 건드리지 않음)
  const [test, setTest] = useState(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState(null);
  const [openId, setOpenId] = useState(null);   // 상세 펼침
  const [csvOpen, setCsvOpen] = useState(false);
  const [ivOpen, setIvOpen] = useState(false);
  const [thOpen, setThOpen] = useState(false);
  // 하위 탭을 URL 에 실어 새로고침·북마크·뒤로가기에서 유지한다(v2.438, hooks/useHashTab.js).
  const [tab, setTab] = useHashTab({ base: ['tools', 'pdu'], valid: ['list', 'charts'], fallback: 'list' });

  // v2.613 WEB2613-09: 목록은 usePolling(30초 — 수집이 도는 동안 화면이 멈춘 것처럼 보이지 않게, 기존 데이터 유지·ETag/304·403 정지).
  //   예전 수제 setInterval 은 403 을 `.catch(() => {})` 로 삼키며 반복했다. 저장·삭제·수집 뒤의 `load()` 는 `_r` 카운터를 올려
  //   즉시 재조회한다(usePolling 은 파라미터가 바뀌면 바로 다시 부른다).
  const [rev, setRev] = useState(0);
  const { data: pollData, error: pollErr } = usePolling('/tools/pdu', { _r: rev }, 30_000);
  // v2.681(감사 R2C-04): usePolling 은 파라미터(_r)가 바뀌면 data 를 비운다 — 저장·삭제·모달 닫기마다 화면 전체가 Loading 으로
  //   바뀌고(열린 폼·차트 탭이 사라진다) 그 재조회가 일시 실패하면 전체 ErrorBox 가 됐다. 직전 데이터를 들고 있다가 그린다
  //   (재조회 오류는 아래 '폴링 오류' 배너가 말한다).
  const lastDataRef = useRef(null);
  if (pollData) lastDataRef.current = pollData;
  const data = pollData ?? lastDataRef.current;
  const [actErr, setActErr] = useState(null); // 삭제·저장 실패 사유(폴링 오류와 별개)
  const error = actErr || pollErr;
  const setError = setActErr;
  const load = async () => { setRev((r) => r + 1); };

  const devices = useMemo(() => data?.devices || [], [data]);
  // v2.911(A3): 이름 검색 칸 — ⌘K 검색의 ‘모두 보기’ · 고른 PDU 가 이 칸으로 들어온다. 찾는 칸은 이름 · 모델 · 시리얼 · 수집 주체 · 주소
  //   (주소는 서버가 비관리자에게 비워 보내므로 그때는 걸리지 않는다 — 가린 값으로 찾지 않는다).
  const [q, setQ] = useState('');
  useSearchHandoff('pdu', setQ);
  useFocusHandoff('pdu:focus', data ? devices : undefined, (d) => setOpenId(d.id)); // 고른 PDU 의 상세를 펼친다(받기 전에는 undefined — 빈 배열은 '받았는데 없음' 이다)
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return devices;
    return devices.filter((d) => [d.name, d.host, d.agent, d.snapshot?.model, d.snapshot?.serial].some((v) => String(v || '').toLowerCase().includes(n)));
  }, [devices, q]);
  // v2.606 WEB2606-05: 부분 합(unitsIncomplete)·전력 미수집 장비를 개수로 함께 낸다(pduTotals.js — vitest 고정).
  const totals = useMemo(() => pduTotals(devices), [devices]);

  if (error && !data) return <ErrorBox message={error} />;
  if (!data) return <Loading />;

  const openAdd = () => { setForm(structuredClone(EMPTY)); setSiteSel(null); setTest(null); setMsg(null); };
  const openEdit = (d) => { setForm({ ...structuredClone(EMPTY), ...d, password: '' }); setSiteSel(null); setTest(null); setMsg(null); };
  const close = () => { setForm(null); setTest(null); setMsg(null); };
  const setF = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await postJson('/tools/pdu/devices', form);
      const dropNote = r.ok ? droppedSecretNote(r) : ''; // v2.607 WEB2607-03
      const siteNote = r.ok ? await saveDeviceSiteAfter(putJson, 'pdu', r.device?.id, siteSel) : '';   // 발견 D5
      if (r.ok && (dropNote || siteNote)) { if (r.device?.id) setForm((f) => ({ ...f, id: r.device.id })); await load(); setMsg({ ok: false, text: [dropNote, siteNote].filter(Boolean).join(' ') }); }
      else if (r.ok) { await load(); close(); } else setMsg({ ok: false, text: r.reason });
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  const runTest = async () => {
    setTesting(true); setTest(null); setMsg(null);
    try { setTest(await postJson('/tools/pdu/test', form)); }
    catch (e) { setTest({ ok: false, reason: e.message }); } finally { setTesting(false); }
  };
  const remove = async (d) => {
    if (!window.confirm(`'${d.name}' (${d.host}) PDU 를 삭제할까요?\n※ 수집된 시계열은 남습니다.`)) return;
    try { requireChanged(await delJson(`/tools/pdu/devices/${encodeURIComponent(d.id)}`)); await load(); } catch (e) { setError(e.message); }   // 112회차: 409(등록부 읽기 오류) 본문을 삼키지 않는다
  };
  const collect = async (d) => {
    setBusy(true);
    try {
      const r = await postJson(`/tools/pdu/devices/${encodeURIComponent(d.id)}/collect`, {});
      setMsg({ ok: r.ok, text: r.reason || (r.ok ? '수집 완료' : '수집 실패') });
      await load();
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  const collectAll = async () => {
    setBusy(true);
    // v2.742(WEB-03): 주기 수집과 겹치면 서버가 200 {ok:false, reason:'이미 수집 중입니다.', running:true} 를 준다 — requireChanged 가
    //   그 사유로 던져 실패 톤으로 보인다(예전에는 '수집 0 / 실패 0' 이라는 성공 문구였다).
    try { const r = requireChanged(await postJson('/tools/pdu/collect-all', {})); setMsg({ ok: true, text: `수집 ${r.collected ?? 0} / 실패 ${r.failed ?? 0}${r.authStopped ? ` / 인증 실패 정지 ${r.authStopped}` : ''}` }); await load(); }
    catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 15 }}>🔌 PDU 정보</b>
        <span className="muted" style={{ fontSize: 12 }}>
          PDU {devices.length}대 · 본체 {totals.units} · 센서 {totals.sensors}
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="logout-btn" style={{ padding: '7px 12px' }} onClick={() => setIvOpen(true)}>⏱ 수집 주기</button>
          <button className="logout-btn" style={{ padding: '7px 12px' }} onClick={() => setThOpen(true)}>🚨 임계치</button>
          {canCsv() && <button className="logout-btn" style={{ padding: '7px 12px' }} onClick={() => setCsvOpen(true)}>📄 CSV</button>}
          <button className="logout-btn" style={{ padding: '7px 12px' }} disabled={busy} onClick={collectAll}>⚡ 전체 수집</button>
          <button className="login-btn" style={{ flex: 'none', padding: '7px 14px' }} onClick={openAdd}>+ PDU 추가</button>
        </div>
      </div>

      <div className="muted" style={{ fontSize: 12.5, marginBottom: 14, lineHeight: 1.6 }}>
        APC Rack PDU 2G(rpdu2g) 에 SSH 로 접속해 <b>전력(kW·kWh·역률)</b>, <b>뱅크/상별 전류</b>,
        <b>온도·습도</b>를 수집합니다. <b>데이지체인된 PDU 대수와 센서 개수는 자동 탐지</b>하므로
        따로 입력하지 않습니다. 원격지 장비는 ‘수집 주체’를 엣지로 지정하면 그 엣지가 현지 수집 후 중앙으로 올립니다.
      </div>

      {/* 목록 / 추이 탭 */}
      <div className="vcd-views" style={{ marginBottom: 12 }}>
        {[['list', '📋 목록'], ['charts', '📈 추이']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '7px 14px' }}
            onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {/* 요약 카드 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 10, marginBottom: 14 }}>
        <Card label="총 전력" value={fmtW(totals.powerW)} sub={pduTotalNote(totals)} />
        <Card label="최고 온도" value={fmtC(totals.tempMaxC)} />
        <Card label="PDU 본체" value={`${totals.units}대`} />
        <Card label="환경 센서" value={`${totals.sensors}개`} />
      </div>

      {msg && <div className={msg.ok ? 'card' : 'card error-box'} style={{ padding: 10, marginBottom: 12, fontSize: 13 }}>{msg.text}</div>}
      {error && data && <div className="card error-box" style={{ padding: 10, marginBottom: 12, fontSize: 13 }}>폴링 오류: {error}</div>}
      {/* 78회차 개선: 등록부 · 임계치 · 주기 파일을 못 읽었으면 빈 목록 · 기본값이 정상처럼 보이지 않게 밝힌다(서버 pduLoadErrors). */}
      {data?.loadErrors && (
        <div className="card error-box" style={{ padding: 10, marginBottom: 12, fontSize: 13, textAlign: 'left' }}>
          {data.loadErrors.registry && <div>PDU 등록부를 읽지 못했습니다 — {data.loadErrors.registry}. 아래 목록은 실제 등록 상태가 아닐 수 있습니다(서비스 점검 참고).</div>}
          {data.loadErrors.thresholds && <div>임계치 설정을 읽지 못해 기본값으로 판정합니다 — {data.loadErrors.thresholds}</div>}
          {data.loadErrors.intervals && <div>수집 주기 설정을 읽지 못해 env · 기본 주기로 돕니다 — {data.loadErrors.intervals}</div>}
        </div>
      )}

      {/* v2.590(감사 F2): 인증 실패로 **주기 수집을 멈춘** PDU — 조용히 멈추지 않는다(authGuard 규칙 1). */}
      {authStopSummary(devices.filter((d) => d.snapshot?.authStopped), { unit: '대', what: 'PDU' }) && (
        <div className="card" data-auth-stop-summary style={{ padding: 10, marginBottom: 12, fontSize: 13, borderColor: authStopSummaryUnreadOnly(devices.filter((d) => d.snapshot?.authStopped)) ? 'var(--amber)' : 'var(--red)' }}>
          <BoldText text={authStopSummary(devices.filter((d) => d.snapshot?.authStopped), { unit: '대', what: 'PDU' })} />
          <span className="muted"> 행의 수집 버튼은 정지와 무관하게 1회 시도하고, 성공하면 정지가 풀립니다.</span>
        </div>
      )}

      {/* v2.599(AUTHZ-2599-03): 비-admin 에는 관리 IP·계정이 가려져 온다 — 빈 칸의 이유를 한 번 말한다 */}
      {addressHiddenNote(data) && (
        <div className="card" style={{ padding: 10, marginBottom: 12, fontSize: 13 }}>
          🔒 <BoldText text={addressHiddenNote(data)} />
        </div>
      )}
      {/* v2.591: 엣지가 가져갔지만 결과가 오지 않아 폐기된 '지금 수집' 요청 — 배지만 조용히 꺼지지 않게 */}
      {(() => {
        const t = collectDropNote(data.collectDrops, (id) => devices.find((x) => x.id === id)?.name || id);
        return t ? (
          <div className="card" style={{ padding: 10, marginBottom: 12, fontSize: 13, borderColor: 'var(--amber)' }}>
            ⚠ <BoldText text={t} />
          </div>
        ) : null;
      })()}

      {tab === 'charts' && <PduCharts devices={devices} thresholds={data.thresholds || {}} />}

      {tab === 'list' && devices.length > 0 && (
        <div className="flex gap" style={{ alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
          <SearchBox className="input" style={{ maxWidth: 260, minWidth: 160 }} value={q} onChange={setQ} placeholder="이름 · 모델 · 시리얼 · 수집 주체 찾기" />
          {q.trim() && <span className="muted" style={{ fontSize: 12 }}>{shown.length} / {devices.length}대</span>}
        </div>
      )}
      {tab === 'list' && (devices.length === 0 ? (
        <div className="muted" style={{ fontSize: 13 }}>{data?.loadErrors?.registry ? 'PDU 등록부를 읽지 못했습니다 — 목록이 비어 보여도 등록이 없는 것이 아닙니다.' : '등록된 PDU 가 없습니다. ‘+ PDU 추가’ 또는 CSV 가져오기로 등록하세요.'}</div>
      ) : (
        <div className="table-wrap">
          {/* v2.447(감사 I5): v2.422 에서 표 181개를 STable 로 바꿀 때 이 표 하나가 raw table 로 남아
              헤더 클릭 정렬이 동작하지 않았다. 펼침 상세행은 React.Fragment 로 묶여 있어 sortChildren 이
              Fragment 단위로 옮기므로 상세행이 분리되지 않는다. */}
          <STable>
            <thead>
              <tr>
                <th>이름</th><th>주소</th><th>법인</th><th>수집 주체</th>
                <th className="right">전력</th><th className="right">온도</th><th className="right">습도</th>
                <th>본체/센서</th><th>수집</th><th className="right">작업</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((d) => {
                const s = d.snapshot;
                const sum = s?.summary;
                return (
                  <React.Fragment key={d.id}>
                    <tr>
                      <td>
                        <b style={{ cursor: 'pointer' }} onClick={() => setOpenId(openId === d.id ? null : d.id)}>
                          {openId === d.id ? '▾ ' : '▸ '}{d.name}
                        </b>
                        {d.enabled === false && <span className="badge" style={{ marginLeft: 6 }}>중지</span>}
                        {s && !s.ok && (s.authStopped
                          ? <span className="badge red" style={{ marginLeft: 6, whiteSpace: 'nowrap' }} title={`${authStopInfo(s.authStopped, { what: '이 PDU' })?.detail || ''} — 펼치면 사유를 봅니다`}>{authStopShort(s.authStopped)}</span>
                          : <span className="badge red" style={{ marginLeft: 6 }} title={s.error}>오류</span>)}
                        {(s?.violations || []).length > 0 && (
                          <span className="badge" style={{ marginLeft: 6, background: s.violations.some((v) => v.severity === 'critical') ? 'rgba(239,68,68,.2)' : 'rgba(245,158,11,.2)', color: s.violations.some((v) => v.severity === 'critical') ? '#ef4444' : '#f59e0b' }}
                            title={s.violations.map((v) => `${v.title} — ${v.detail}`).join('\n')}>
                            🚨 {s.violations.length}
                          </span>
                        )}
                      </td>
                      <td className="muted" style={{ fontSize: 12 }}>{hostText(d.host)}</td>
                      <td>{d.datacenterId || <span className="muted">—</span>}</td>
                      <td>{d.agent
                        ? <span className="badge" style={{ background: 'rgba(167,139,250,.2)', color: '#a78bfa' }}>{d.agent}</span>
                        : <span className="muted">중앙 직접</span>}</td>
                      <td className="right"><b>{fmtW(sum?.powerW)}</b>
                        {(() => { const m = pduPowerMark(sum); return m ? <span className="badge amber" style={{ marginLeft: 6, whiteSpace: 'nowrap' }} title={m.title}>{m.label}</span> : null; })()}</td>
                      <td className="right">{fmtC(sum?.tempMaxC)}</td>
                      <td className="right">{fmtH(sum?.humidityAvgPct)}</td>
                      <td>{sum ? `${sum.units} / ${sum.sensors}` : '—'}</td>
                      <td className="muted" style={{ fontSize: 12 }}>{agoText(s?.collectedAt)}{(() => { const m = edgeClockAheadMark(s); return m ? <span className="badge amber" style={{ marginLeft: 4, whiteSpace: 'nowrap', fontSize: 10 }} title={m.title}>{m.label}</span> : null; })()}</td>
                      <td className="right" style={{ whiteSpace: 'nowrap' }}>
                        <button className="logout-btn" style={{ padding: '4px 8px', fontSize: 12 }} disabled={busy} onClick={() => collect(d)}>수집</button>
                        <button className="logout-btn" style={{ padding: '4px 8px', fontSize: 12, marginLeft: 4 }} onClick={() => openEdit(d)}>수정</button>
                        <button className="logout-btn" style={{ padding: '4px 8px', fontSize: 12, marginLeft: 4, color: 'var(--red)' }} onClick={() => remove(d)}>삭제</button>
                      </td>
                    </tr>
                    {openId === d.id && s && (
                      <tr><td colSpan={10} style={{ background: 'rgba(255,255,255,.02)' }}><Detail snap={s} /></td></tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </STable>
        </div>
      ))}
      {/* v2.631 A6-2631-04: 엣지 시계가 빠른 PDU — 행에는 짧은 표지, 조치는 여기 한 번만 */}
      {tab === 'list' && edgeClockFootnote(devices.map((d) => d.snapshot), 'PDU') && (
        <div className="muted" style={{ fontSize: 12, marginTop: 8, whiteSpace: 'normal' }}>⏱ {edgeClockFootnote(devices.map((d) => d.snapshot), 'PDU')}</div>
      )}

      {form && <DeviceModal {...{ form, setF, setForm, close, save, runTest, busy, testing, test, msg, data }}  siteSel={siteSel} setSiteSel={setSiteSel} />}
      {canCsv() && csvOpen && <CsvModal onClose={() => { setCsvOpen(false); load(); }} />}
      {ivOpen && <IntervalModal data={data} onClose={() => { setIvOpen(false); load(); }} />}
      {thOpen && <ThresholdModal data={data} onClose={() => { setThOpen(false); load(); }} />}
    </>
  );
}

function Card({ label, value, sub }) {
  return (
    <div className="card" style={{ padding: 12, minWidth: 0 }}>
      <div className="muted" style={{ fontSize: 11.5 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{value}</div>
      {sub ? <div className="muted" style={{ fontSize: 11.5, marginTop: 4, color: '#f59e0b' }}>{sub}</div> : null}
    </div>
  );
}

/** 자동 탐지된 본체/뱅크/상/센서를 있는 만큼 그린다. */
function Detail({ snap }) {
  return (
    <div style={{ padding: '10px 6px', fontSize: 12.5 }}>
      <div className="muted" style={{ marginBottom: 8 }}>
        {snap.model && <>모델 <b>{snap.model}</b> · </>}
        {snap.serial && <>S/N {snap.serial} · </>}
        {snap.aosVersion && <>AOS {snap.aosVersion} · </>}
        {snap.appVersion && <>APP {snap.appVersion} · </>}
        수집 {snap.agent ? `엣지(${snap.agent})` : '중앙 직접'}
      </div>
      {(snap.violations || []).length > 0 && (
        <div className="card error-box" style={{ padding: 10, marginBottom: 8, textAlign: 'left' }}>
          <b>🚨 임계치 위반 {snap.violations.length}건</b>
          {snap.violations.map((v) => (
            <div key={v.key} style={{ marginTop: 4 }}>
              {v.severity === 'critical' ? '🔴' : '🟠'} {v.title} — {v.detail}
            </div>
          ))}
        </div>
      )}
      {(snap.notes || []).map((n, i) => <div key={i} className="muted" style={{ marginBottom: 4 }}>ⓘ {n}</div>)}
      {snap.authStopped && (
        <div className="card" style={{ padding: 8, marginBottom: 8, borderColor: 'var(--red)', fontSize: 13 }}>
          <BoldText text={authStopInfo(snap.authStopped, { what: '이 PDU', manual: '수집' })?.text || ''} />
        </div>
      )}
      {snap.error && <div className="error-box" style={{ padding: 8, marginBottom: 8 }}>{snap.error}</div>}

      {(snap.units || []).map((u) => (
        <div key={u.index} className="card" style={{ padding: 10, marginBottom: 8 }}>
          <b>PDU 본체 #{u.index}</b>
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 6 }}>
            <span>전력 <b>{fmtW(u.powerW)}</b></span>
            <span>누적 <b>{u.energyKwh == null ? '—' : `${u.energyKwh} kWh`}</b></span>
            <span>피상 <b>{u.appPowerW == null ? '—' : `${(u.appPowerW / 1000).toFixed(2)} kVA`}</b></span>
            <span>역률 <b>{u.pf == null ? '—' : u.pf}</b></span>
          </div>
          {(u.banks || []).length > 0 && (
            <div style={{ marginTop: 8 }}>
              <span className="muted">뱅크별 전류: </span>
              {u.banks.map((b) => <span key={b.index} className="badge" style={{ marginRight: 6 }}>뱅크{b.index} {fmtA(b.currentA)}</span>)}
            </div>
          )}
          {/* v2.598 RECENT2598-04: 데이지체인 유닛 2 이상은 뱅크·상을 읽지 않는다 — '없음' 이 아니라 '미수집' 이다. */}
          {u.banksNotCollected && (
            <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>뱅크·상 미수집 — 데이지체인 유닛 2 이상은 명령에 유닛 지정이 없어 읽지 않습니다(유닛 1 값이 복제되기 때문).</div>
          )}
          {(u.phases || []).length > 0 && (
            <div style={{ marginTop: 6 }}>
              <span className="muted">상(phase): </span>
              {u.phases.map((p) => <span key={p.index} className="badge" style={{ marginRight: 6 }}>L{p.index} {fmtA(p.currentA)}{p.voltageV != null ? ` / ${p.voltageV}V` : ''}</span>)}
            </div>
          )}
        </div>
      ))}

      {(snap.sensors || []).length > 0 ? (
        <div className="card" style={{ padding: 10 }}>
          <b>환경 센서 {snap.sensors.length}개</b>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
            {snap.sensors.map((s) => (
              <span key={s.index} className="badge blue">
                #{s.index}{s.name ? ` ${s.name}` : ''} · {fmtC(s.tempC)} · {fmtH(s.humidityPct)}
              </span>
            ))}
          </div>
        </div>
      ) : <div className="muted">환경 센서가 탐지되지 않았습니다(AP9335T/TH 미장착).</div>}
    </div>
  );
}

function DeviceModal({ form, setF, setForm, close, save, runTest, busy, testing, test, msg, data, siteSel, setSiteSel }) {
  return (
    <>
      <EscClose onClose={close} />
      <div className="card" style={{ marginTop: 16, padding: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
          <b style={{ fontSize: 14 }}>{form.id ? `PDU 수정 — ${form.name}` : 'PDU 추가'}</b>
          <button className="logout-btn" style={{ padding: '5px 10px', marginLeft: 'auto' }} onClick={close}>닫기</button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,300px),1fr))', gap: 12 }}>
          <F label="표시명 *"><input className="input" value={form.name} onChange={setF('name')} placeholder="9B01_PDU_01" /></F>
          <F label="host (IP/호스트명) *"><input className="input" value={form.host} onChange={setF('host')} placeholder="10.94.10.11" /></F>
          <F label="SSH 포트"><input className="input" type="number" value={form.sshPort} onChange={setF('sshPort')} /></F>
          <F label="계정 *"><input className="input" value={form.username} onChange={setF('username')} autoComplete="off" /></F>
          <F label={form.id ? '비밀번호 (비우면 유지)' : '비밀번호 *'}>
            <input className="input" type="password" value={form.password} onChange={setF('password')} autoComplete="new-password" />
          </F>
          <F label="법인(DataCenter)">
            <Select className="input" value={form.datacenterId} onChange={setF('datacenterId')}>
              <option value="">(지정 안 함)</option>
              {(() => { const m = missingChoice((data.datacenters || []).map((d) => d.id), form.datacenterId); return m ? <option value={m.value}>{m.label}</option> : null; })()}
              {(data.datacenters || []).map((d) => <option key={d.id} value={d.id}>{d.name || d.id}</option>)}
            </Select>
          </F>
          <F label="데이터센터">
            <DeviceSiteField kind="pdu" deviceId={form.id} corp={form.datacenterId} value={siteSel} onChange={setSiteSel} className="input" />
          </F>
          <F label="수집 주체">
            <Select className="input" value={form.agent} onChange={setF('agent')}>
              <option value="">중앙 직접 수집</option>
              {(() => { const m = missingChoice(data.agents || [], form.agent); return m ? <option value={m.value}>{m.label}</option> : null; })()}
              {(data.agents || []).map((a) => <option key={a} value={a}>{a}</option>)}
            </Select>
          </F>
          <F label="수집 여부">
            <Select sort={false} className="input" value={form.enabled ? '1' : '0'} onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.value === '1' }))}>
              <option value="1">수집</option><option value="0">중지</option>
            </Select>
          </F>
          <F label="메모"><input className="input" value={form.note} onChange={setF('note')} /></F>
        </div>
        <div className="muted" style={{ fontSize: 12, margin: '12px 0 4px' }}>
          연결 테스트를 누르면 <b>데이지체인 PDU 대수와 센서 개수를 자동 탐지</b>해 보여줍니다.
          엣지 위임 장비도 이 테스트는 <b>중앙에서</b> 실행되므로, 중앙이 그 PDU 에 못 닿으면 실패할 수 있습니다(수집 자체는 엣지가 합니다).
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10 }}>
          <button className="login-btn" style={{ flex: 'none', padding: '9px 20px' }} disabled={busy} onClick={save}>{busy ? '저장 중…' : '저장'}</button>
          <button className="logout-btn" style={{ padding: '9px 16px' }} disabled={testing} onClick={runTest}>{testing ? '테스트 중…' : '🔌 연결 테스트'}</button>
        </div>
        {msg && <div className="card error-box" style={{ marginTop: 12, padding: 10, fontSize: 13 }}>{msg.text}</div>}
        {test && <TestResult r={test} />}
      </div>
    </>
  );
}

function TestResult({ r }) {
  if (!r.ok) {
    return (
      <div className="card error-box" style={{ marginTop: 12, padding: 12, fontSize: 13 }}>
        <b>❌ 연결 실패</b> {r.ms != null && <span className="muted">({r.ms}ms)</span>}
        <div style={{ marginTop: 6 }}>{r.reason}</div>
      </div>
    );
  }
  const d = r.detected || {};
  return (
    <div className="card" style={{ marginTop: 12, padding: 12, fontSize: 13, borderColor: 'var(--green)' }}>
      <div><b style={{ color: 'var(--green)' }}>✅ 연결 성공</b> — 자동 탐지 결과 ({r.ms}ms)</div>
      <div className="muted" style={{ marginTop: 6, lineHeight: 1.7 }}>
        {r.model && <>모델 <b>{r.model}</b> · </>}{r.serial && <>S/N {r.serial} · </>}
        {r.aosVersion && <>AOS {r.aosVersion} · </>}{r.appVersion && <>APP {r.appVersion}</>}
      </div>
      <div style={{ marginTop: 8 }}>
        <b>PDU 본체 {r.units}대</b>
        {(d.units || []).map((u) => (
          <span key={u.index} className="badge" style={{ marginLeft: 6 }}>#{u.index} {fmtW(u.powerW)} · {u.banks == null ? '뱅크·상 미수집' : `뱅크 ${u.banks} · 상 ${u.phases ?? '—'}`}</span>
        ))}
      </div>
      <div style={{ marginTop: 6 }}>
        <b>환경 센서 {r.sensors}개</b>
        {(d.sensors || []).map((s) => (
          <span key={s.index} className="badge blue" style={{ marginLeft: 6 }}>#{s.index}{s.name ? ` ${s.name}` : ''} {fmtC(s.tempC)} {fmtH(s.humidityPct)}</span>
        ))}
        {r.sensors === 0 && <span className="muted" style={{ marginLeft: 6 }}>— 센서 미장착(온도·습도 수집 없음)</span>}
      </div>
      {(r.notes || []).map((n, i) => <div key={i} className="muted" style={{ marginTop: 6 }}>ⓘ {n}</div>)}
    </div>
  );
}

function CsvModal({ onClose }) {
  const [csv, setCsv] = useState('');
  // v2.618(WEB-6): 내보내기·샘플 실패(403 관리자·전체 범위 전용, 409, 5xx)가 아무 표시 없이 사라졌다(처리되지 않은 promise).
  const [dlErr, setDlErr] = useState('');
  const dl = (path, name) => { setDlErr(''); downloadFile(path, name).catch((e) => setDlErr(downloadFailText(e))); };
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const doImport = async () => {
    setBusy(true); setResult(null);
    // 128회차: 등록부 읽기 오류 거절(409)은 failed 없이 사유(reason)만 온다 — 그대로 두면 ‘추가 0 · 수정 0’ 만 보이고 왜 안 됐는지가 사라졌다.
    try { const r = await postJson('/tools/pdu/csv/import', { csv }); setResult(r?.ok === false && !Array.isArray(r.failed) ? { ...r, failed: [r.reason || '가져오지 못했습니다(사유 미상).'] } : r); }
    catch (e) { setResult({ ok: false, failed: [e.message] }); } finally { setBusy(false); }
  };
  return (
    <>
      <EscClose onClose={onClose} />
      <div className="card" style={{ marginTop: 16, padding: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
          <b style={{ fontSize: 14 }}>PDU CSV 가져오기 / 내보내기</b>
          <button className="logout-btn" style={{ padding: '5px 10px', marginLeft: 'auto' }} onClick={onClose}>닫기</button>
        </div>
        <div className="muted" style={{ fontSize: 12.5, marginBottom: 10, lineHeight: 1.6 }}>
          열: <code>name, host, username, sshPort, datacenter, agent, enabled, note, password</code><br />
          같은 <b>host</b> 가 이미 있으면 <b>수정</b>, 없으면 추가됩니다(내보내기 → 편집 → 가져오기 왕복 안전).{' '}
          수정 행의 <b>빈 칸은 기존 값을 유지</b>합니다(agent 를 비워도 중앙 직접으로 바뀌지 않습니다) — 값을 지우려면 그 칸에 ‘-’ 하나를 적으세요. 새 장비의 빈 칸은 기본값입니다.{' '}
          <b>비밀번호는 내보내지 않습니다</b>(가져오기에서 비워 두면 기존 값 유지).
          센서/PDU 수량 열이 없는 것은 의도입니다 — 자동 탐지합니다.
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          <button className="logout-btn" style={{ padding: '6px 12px' }} onClick={() => dl('/tools/pdu/csv/export', 'pdu-devices.csv')}>⬇ 현재 목록 내보내기</button>
          <button className="logout-btn" style={{ padding: '6px 12px' }} onClick={() => dl('/tools/pdu/csv/sample', 'pdu-devices-sample.csv')}>⬇ 샘플 받기</button>
        </div>
        {dlErr && <div className="banner" style={{ marginBottom: 10, color: '#f87171' }}>내려받기 실패 — {dlErr}</div>}
        <textarea className="input" style={{ width: '100%', minHeight: 180, fontFamily: 'monospace', fontSize: 12 }}
          value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="여기에 CSV 를 붙여넣으세요" />
        <div style={{ marginTop: 10 }}>
          <button className="login-btn" style={{ flex: 'none', padding: '8px 18px' }} disabled={busy || !csv.trim()} onClick={doImport}>
            {busy ? '가져오는 중…' : '가져오기'}
          </button>
        </div>
        {result && (
          <div className="card" style={{ marginTop: 12, padding: 10, fontSize: 13 }}>
            추가 <b>{result.added ?? 0}</b> · 수정 <b>{result.updated ?? 0}</b>
            {(result.failed || []).length > 0 && (
              <div className="error-box" style={{ padding: 8, marginTop: 8, textAlign: 'left' }}>
                실패 {result.failed.length}건<br />
                {result.failed.slice(0, 20).map((f, i) => <div key={i}>{f}</div>)}
              </div>
            )}
            {/* 78회차 F5: 접속처가 바뀌어 저장 비밀번호를 버린 행 — 수정은 됐지만 비밀번호를 다시 넣어야 수집된다(조용히 버리지 않는다). */}
            {(result.droppedSecrets || []).length > 0 && (
              <div className="error-box" style={{ padding: 8, marginTop: 8, textAlign: 'left' }}>
                비밀번호 폐기 {result.droppedSecrets.length}건 — 비밀번호를 다시 입력해야 수집됩니다<br />
                {result.droppedSecrets.slice(0, 20).map((f, i) => <div key={i}>{f.line}행({f.host}): {f.reason}</div>)}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function IntervalModal({ data, onClose }) {
  const spec = data.intervalSpec || [];
  // v2.630 WEB2630-02: 칸은 실효값으로 채우되 **바꾼 칸만** 보낸다 — 전 칸을 보내면 한 칸만 고쳐도 세 키가
  //   '중앙 지정' 이 되어 각 엣지의 portal.env 현장 주기를 덮는다(스토리지 주기 규약 '중앙이 지정한 키만').
  const [initial] = useState(() => Object.fromEntries(spec.map((s) => [s.key, Math.round((data.intervals?.[s.key] || s.def) / 1000)])));
  const [vals, setVals] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const save = async () => {
    const body = changedIntervalBody(initial, vals);
    if (!Object.keys(body).length) { setMsg({ ok: true, text: '바뀐 칸이 없어 저장하지 않았습니다.' }); return; }
    setBusy(true); setMsg(null);
    try {
      const r = await postJson('/tools/pdu/intervals', body);
      if (r && r.ok) {
        setMsg({ ok: true, text: `저장했습니다(바꾼 ${Object.keys(body).length}칸만 중앙 지정). 엣지는 다음 설정 수신 때 반영됩니다.` });
        setTimeout(onClose, 900);
      } else {
        setMsg({ ok: false, text: `저장하지 못했습니다${r?.reason || r?.error ? ` — ${r.reason || r.error}` : ''}` });
      }
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  return (
    <>
      <EscClose onClose={onClose} />
      <div className="card" style={{ marginTop: 16, padding: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
          <b style={{ fontSize: 14 }}>⏱ PDU 수집 주기</b>
          <button className="logout-btn" style={{ padding: '5px 10px', marginLeft: 'auto' }} onClick={onClose}>닫기</button>
        </div>
        <div className="muted" style={{ fontSize: 12.5, marginBottom: 12, lineHeight: 1.6 }}>
          여기서 지정한 값이 <b>엣지로 배포</b>됩니다(엣지는 설정 수신 주기마다 받아 즉시 반영).
          비워 두면 ‘미지정’이 되어 각 엣지의 현장 설정(portal.env)이 유지됩니다.
          칸에는 지금 적용 중인 값이 보이며, <b>바꾼 칸만</b> 중앙 지정으로 저장합니다.
        </div>
        {spec.map((s) => (
          <div key={s.key} style={{ marginBottom: 12 }}>
            <label className="muted" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
              {s.label} (초, 최소 {Math.round(s.min / 1000)})
              {data.intervalsForEdge && ` · ${Object.hasOwn(data.intervalsForEdge, s.key) ? '중앙 지정' : '미지정(엣지 현장 설정)'}`}
            </label>
            <input className="input" type="number" min={Math.round(s.min / 1000)} value={vals[s.key]}
              onChange={(e) => setVals((v) => ({ ...v, [s.key]: e.target.value }))} style={{ width: 200 }} />
            <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>{s.hint}</div>
          </div>
        ))}
        <button className="login-btn" style={{ flex: 'none', padding: '8px 18px' }} disabled={busy} onClick={save}>{busy ? '저장 중…' : '저장'}</button>
        {msg && <div className={msg.ok ? 'card' : 'card error-box'} style={{ marginTop: 10, padding: 10, fontSize: 13 }}>{msg.text}</div>}
      </div>
    </>
  );
}

function ThresholdModal({ data, onClose }) {
  const spec = data.thresholdSpec || [];
  const cur = data.thresholds || {};
  const [vals, setVals] = useState(() => Object.fromEntries(spec.map((s) => [s.key, cur[s.key] ?? ''])));
  const [enabled, setEnabled] = useState(cur.enabled !== false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  // 133회차(128회차 추정 E2 — 재현): 이 창은 열 때의 임계치로 칸을 한 번 채우고 **늘 전 키**를 저장한다. 임계치 파일을 읽기 오류로 못 읽은 동안 열면 칸이 기본값이고,
  //   파일이 다시 읽힌 뒤의 ‘저장’ 이 저장돼 있던 임계치 · 감시 사용 여부를 그 기본값으로 덮었다(서버의 409 는 읽기 오류가 이어지는 동안만 막는다 — 덮인 전 키가
  //   엣지 배포 대상이 된다). 열 때 못 읽은 상태였으면 다시 읽힌 뒤에도 잠근다(닫고 다시 열어야 저장된 값이 보인다).
  const thLe = data.thresholdsLoadError || null;
  const [openedKind] = useState(() => unreadKind(thLe));
  const lockWhy = staleSeedLock(openedKind, thLe, { what: 'PDU 임계치' });
  const save = async () => {
    if (lockWhy) return;
    setBusy(true); setMsg(null);
    try {
      requireChanged(await postJson('/tools/pdu/thresholds', { enabled, ...vals }));   // 128회차: 임계치 파일 읽기 오류 거절(409)을 ‘저장했습니다.’ 로 읽지 않는다
      setMsg({ ok: true, text: '저장했습니다. 다음 수집 주기부터 적용됩니다.' });
      setTimeout(onClose, 900);
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  return (
    <>
      <EscClose onClose={onClose} />
      <div className="card" style={{ marginTop: 16, padding: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
          <b style={{ fontSize: 14 }}>🚨 PDU 임계치 · 알림</b>
          <button className="logout-btn" style={{ padding: '5px 10px', marginLeft: 'auto' }} onClick={onClose}>닫기</button>
        </div>
        <div className="muted" style={{ fontSize: 12.5, marginBottom: 12, lineHeight: 1.6 }}>
          임계치를 넘으면 <b>설정 › 알림</b>에 등록된 채널(Slack/Teams/웹훅)로 보냅니다.{' '}
          <b>상태가 바뀔 때만</b> 알리고(정상→경고→위험), 해소되면 복구 1통을 보냅니다.
          재알림 간격은 알림 설정의 쿨다운을 따릅니다. <b>비워 두면 그 항목은 감시하지 않습니다.</b>{' '}
          측정값이 없으면(센서 미장착·첫 수집) 판정하지 않습니다.
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, fontSize: 13 }}>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          임계치 감시 사용
        </label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: 12 }}>
          {spec.map((s) => (
            <div key={s.key}>
              <label className="muted" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>{s.label}</label>
              <input className="input" type="number" step="0.1" value={vals[s.key] ?? ''} placeholder="비우면 감시 안 함"
                onChange={(e) => setVals((v) => ({ ...v, [s.key]: e.target.value }))} />
              <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>{s.hint}</div>
            </div>
          ))}
        </div>
        <button className="login-btn" style={{ flex: 'none', padding: '8px 18px', marginTop: 14 }} disabled={busy || !!lockWhy} onClick={save}>
          {busy ? '저장 중…' : '저장'}
        </button>
        {lockWhy && <div className="card error-box" role="alert" style={{ marginTop: 10, padding: 10, fontSize: 13, textAlign: 'left', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{lockWhy}</div>}
        {msg && <div className={msg.ok ? 'card' : 'card error-box'} style={{ marginTop: 10, padding: 10, fontSize: 13 }}>{msg.text}</div>}
      </div>
    </>
  );
}

function F({ label, children }) {
  return (
    <div>
      <label className="muted" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>{label}</label>
      {children}
    </div>
  );
}

import Select from '../../components/Select.jsx';
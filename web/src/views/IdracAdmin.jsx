// IdracAdmin.jsx — iDRAC 서버 등록/스캔 관리 뷰(설정 › iDRAC 서버 등록).
//
// v2.292 구조 정리(모듈화 감사 1순위 — 구 1,309줄 → 셸 ~190줄 + views/idrac/ 4파일):
// 1) 죽은 코드 ~250줄 제거: v2.69.1(6407ab3 '스캔 중심으로 단순화')에서 렌더 JSX 만 지우고
//    핸들러·상태가 남아 있던 레거시(단건 등록 openAdd/save/test/remove, CSV/JSON 가져오기,
//    IP 일괄 등록·스캔 모달 플로우 scanIdracs/registerScanned/submitBulk, 소속 일괄지정/삭제,
//    수동 폴 pollNow, 전력 정리 purgeStale + 관련 상태 18개·ref 3개·effect 2개). 렌더(아래
//    return)와 살아있는 핸들러 어디서도 참조하지 않음을 감사(1·2차)와 grep 으로 확인했다.
//    ⚠ 해당 기능이 필요하면 git 이력(v2.291 이전 이 파일)에서 복원할 것 — 서버 API 는 남아 있다.
// 2) 컴포넌트 분리(순수 이동): IdracDetailModal(HardwareTools 전용 — 이 뷰는 렌더하지 않았음)·
//    ScanJobLogModal·IdracScanJobs·IdracScanRanges → ./idrac/*.jsx. IdracDetailModal 분리로
//    Settings·SpecialTools 청크가 이 뷰 모듈을 공유 의존하던 번들 결합도 함께 해소.
//
// ⚠ 유지 필수(감사 검증자가 지목한 과잉 삭제 함정): data/error/load 와 아래 조기 return 은
//    렌더에 data 가 직접 안 쓰여 죽은 코드처럼 보이지만, 마운트 fetch 1회 실패 시 화면 전체가
//    영구 Loading/ErrorBox 가 되는 것을 막는 로딩/오류 게이트다(주석 참조). 지우면 안 된다.
import React, { useEffect, useRef, useState } from 'react';
import { fetchJson, postJson, putJson, delJson } from '../api.js';
import { droppedSecretNote } from './droppedSecretText.js';
import { Loading, ErrorBox } from '../components/ui.jsx';
import { IdracScanJobs } from './idrac/IdracScanJobs.jsx';
import EdgeRangeCard from './idrac/EdgeRangeCard.jsx';   // v3.124 법인 대역 대조(iDRAC 법인 전환 5-1)
import { IdracScanRanges, scanRangesLoadErrorText } from './idrac/IdracScanRanges.jsx';
import BoldText from '../components/boldText.jsx';
import { authStopInfo, authStopSummary, authStopSummaryUnreadOnly } from './tools/storageAuthText.js'; // v2.590: 인증 실패 정지 안내(도구 공통)
import { manualPollMessage } from './idrac/manualPollText.js'; // v2.591(감사 P1): 진행 중·긴급중단을 '성공' 으로 말하지 않는다
import { scanHoldNote, scanFormCredsState } from './idrac/scanRunText.js'; // v2.611(감사 RECENT2611-02): 비밀번호 폐기 뒤 남은 계정으로 계속되는 스캔을 말한다
import ScopeOmitBanner from './ScopeOmitBanner.jsx';

/**
 * v2.621(감사 RECENT-08): 스캔 현황(scan-jobs) 조회 결과를 어떻게 보일지(순수). v2.620 이 그 경로를 전체 범위 계정 전용으로
 * 좁혔는데 화면이 403 을 `.catch(() => {})` 로 삼켜 초기 빈 값으로 '진행 중인 스캔이 없습니다 … 자동 실행합니다' 라고 말했다 —
 * 볼 수 없는 것을 '없다' 고 말하는 거짓이다. 권한 없음(403 — 다시 불러도 같다)과 조회 실패(일시적일 수 있다)를 나눈다.
 * 한 번 읽은 뒤의 일시 실패는 직전 현황을 그대로 두고 사유만 덧붙인다(일시 오류 1회로 표를 갈아엎지 않는다).
 * @returns {{ mode: 'jobs'|'denied'|'failed'|'loading', note: string|null }}
 */
export function scanJobsView({ loaded = false, err = null, denied = false } = {}) {
  if (denied) return { mode: 'denied', note: `스캔 현황을 볼 권한이 없습니다(전체 범위 계정만 조회할 수 있습니다) — 진행 중인 스캔이 없다는 뜻이 아닙니다.${err ? ` 서버 사유: ${err}` : ''}` };
  if (!loaded && err) return { mode: 'failed', note: `스캔 현황을 불러오지 못했습니다(${err}) — 진행 중인 스캔이 없다는 뜻이 아닙니다.` };
  if (!loaded) return { mode: 'loading', note: null };
  return { mode: 'jobs', note: err ? `스캔 현황을 다시 불러오지 못했습니다(${err}) — 아래는 마지막으로 불러온 현황입니다.` : null };
}

export default function IdracAdmin() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [importMsg, setImportMsg] = useState(null);
  const [agents, setAgents] = useState({ agents: [], centralEnabled: false });
  const [datacenters, setDatacenters] = useState([]);     // DataCenter(법인) 목록(스캔 소속 선택용)
  const [choiceErr, setChoiceErr] = useState({ agents: null, datacenters: null }); // v2.629 WEB2629-02: 편집 폼 선택 목록 조회 실패
  const [scanRanges, setScanRanges] = useState({ ranges: [], status: null, centralEnabled: false }); // vCenter별 iDRAC 스캔 대역
  const [srForm, setSrForm] = useState(null); // 스캔 대역 편집 폼 { vcenterId, ranges, username, password, agent, enabled, mode } | null
  const [srMsg, setSrMsg] = useState(null); // 스캔 대역 폼 인라인 피드백 { ok, text }
  const [scanJobs, setScanJobs] = useState({ status: null, jobs: [], collectors: [], centralEnabled: false }); // 스캔 현황(주기+위임 잡)

  const [edgeCmp, setEdgeCmp] = useState(null);       // v3.127: 법인 대역 대조(표의 관리 주체 · 데이터센터 · 등록 상태와 승인 대기 행이 같은 응답을 쓴다)
  const [edgeCmpTick, setEdgeCmpTick] = useState(0);

  const load = async () => {
    try { setData(await fetchJson('/admin/idrac')); setError(null); }
    catch (e) { setError(e.message); }
  };
  // v2.611(감사 WEB2611-08): 조회 실패를 삼키면 표가 '저장된 스캔 대역이 없습니다' 라고 말한다(거짓 빈 상태). 실패는 오류 배너로 —
  //   직전 목록은 지우지 않는다(일시 오류 1회로 표를 갈아엎지 않는다).
  const [srLoadErr, setSrLoadErr] = useState(null);
  const srDenied = useRef(false); // v2.621(감사 RECENT-08): 403(전체 범위 계정 전용)이면 30초 폴링이 같은 거부를 반복하지 않게 멈춘다
  const srFailText = (e) => { if (e?.status === 403) srDenied.current = true; return e?.message || String(e); };
  const loadScanRanges = () => (srDenied.current ? Promise.resolve() : fetchJson('/admin/idrac/scan-ranges')
    // 96회차 R2(93회차 F3 덜 고침): 서버는 스캔 대역 파일 읽기 오류를 200 + loadError 로 싣는다 — 버리면 빈 목록이 '저장된 스캔 대역이 없습니다' 로 보였다.
    .then((d) => { setScanRanges({ ranges: d.ranges || [], status: d.status || null, centralEnabled: !!d.centralEnabled, loaded: true }); setSrLoadErr(scanRangesLoadErrorText(d)); })
    .catch((e) => setSrLoadErr(srFailText(e))));   // 문자열 — ErrorBox 의 403·일시 미가용 판정이 메시지 키로 찾는다
  // v2.621(감사 RECENT-08): scan-jobs 는 v2.620 부터 전체 범위 계정 전용(fleetOnly)이다. 403 을 삼키면 초기 빈 값으로
  //   '진행 중인 스캔이 없습니다' 라고 말하므로 실패를 따로 들고, 403 이면 30초·5초 폴링을 멈춘다(다시 불러도 같은 거부).
  const [sjErr, setSjErr] = useState(null);
  const sjDenied = useRef(false);
  const [sjDeniedShown, setSjDeniedShown] = useState(false);
  const loadScanJobs = () => {
    if (sjDenied.current) return Promise.resolve();
    return fetchJson('/admin/idrac/scan-jobs')
      .then((d) => { setScanJobs({ status: d.status || null, jobs: d.jobs || [], collectors: d.collectors || [], centralEnabled: !!d.centralEnabled, loaded: true }); setSjErr(null); })
      .catch((e) => { setSjErr(e?.message || String(e)); if (e?.status === 403) { sjDenied.current = true; setSjDeniedShown(true); } });
  };
  useEffect(() => {
    load();
    // v2.629 WEB2629-02: 목록 조회 실패를 삼키면 편집 폼이 빈 목록을 보여 저장된 엣지·법인이 첫 옵션처럼 보였다 — 실패를 폼에 알린다.
    fetchJson('/admin/idrac/scan-agents').then((d) => { setAgents(d); setChoiceErr((x) => ({ ...x, agents: null })); })
      .catch((e) => setChoiceErr((x) => ({ ...x, agents: e?.message || String(e) })));
    // v2.741(LEFT-11): 예전의 /admin/vcenters(실패하면 /vcenters 까지) 조회는 지웠다 — 받은 목록을 스캔 현황·스캔 대역이 쓰지 않았다
    //   (실패도 삼켰다). 진입할 때마다 불필요한 요청 1~2회였다. 스캔 소속은 DataCenter 목록이 정한다.
    fetchJson('/admin/datacenters').then((d) => { setDatacenters(d.datacenters || []); setChoiceErr((x) => ({ ...x, datacenters: null })); })
      .catch((e) => setChoiceErr((x) => ({ ...x, datacenters: e?.message || String(e) })));
    loadScanRanges();
    loadScanJobs();
    // 이 화면은 '스캔 현황 + 법인별 iDRAC 장비 스캔'만 노출 → 스캔 관련만 주기 갱신
    // (전력 대시보드/출처 진단 폴링 제거: 더는 표시하지 않으므로 불필요한 서버 부하 방지).
    const td = setInterval(() => { loadScanRanges(); loadScanJobs(); }, 30_000);
    return () => { clearInterval(td); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 스캔 잡이 진행 중(주기 스캐너 running 또는 위임 잡 pending/running)이면 5초마다 현황 갱신.
  const scanBusy = !!scanJobs.status?.running || (scanJobs.jobs || []).some((j) => j.state === 'pending' || j.state === 'running');
  useEffect(() => {
    if (!scanBusy) return undefined;
    const iv = setInterval(() => { loadScanJobs(); loadScanRanges(); }, 5_000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanBusy]);

  // 스캔 진행 중이면 상태를 주기(5s) 폴링해 진행률·결과를 갱신.
  useEffect(() => {
    if (!scanRanges.status?.running) return undefined;
    const iv = setInterval(() => {
      fetchJson('/admin/idrac/scan-ranges/status')
        .then((d) => { setScanRanges((s) => ({ ...s, status: d.status || s.status })); if (!d.status?.running) loadScanRanges(); })
        .catch(() => {});
    }, 5_000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanRanges.status?.running]);

  // data(/admin/idrac)는 렌더에 직접 쓰이지 않지만, 이 fetch가 마운트 시 1회 실패하면 스캔
  // 현황 화면 전체가 영구 ErrorBox가 되던 문제 → 데이터 없을 때만 전체 오류(그 외엔 계속 표시).
  if (error && !data) return <ErrorBox message={error} />;
  if (!data) return <Loading />;
  const sjView = scanJobsView({ loaded: !!scanJobs.loaded, err: sjErr, denied: sjDeniedShown }); // v2.621(감사 RECENT-08)

  // ── 법인(DataCenter)별 iDRAC 장비 스캔 ──────────────────────────
  const dcNameOf = (id) => (datacenters.find((d) => d.id === id)?.name || id || '');
  const srOpenNew = () => { setSrMsg(null); setSrForm({ id: '', datacenterId: '', service: '', ranges: '', username: 'root', password: '', agent: '__local__', dispatch: 'poll', enabled: true, mode: 'merge', iloUsername: '', iloPassword: '', iloHasPassword: false, isNew: true }); };
  const srEdit = (e) => { setSrMsg(null); setSrForm({ id: e.id || '', datacenterId: e.datacenterId, service: e.service || '', ranges: (e.ranges || []).join('\n'), username: e.username || '', password: '', agent: e.agent || '__local__', dispatch: e.dispatch === 'push' ? 'push' : 'poll', enabled: e.enabled !== false, mode: e.mode || 'merge', hasPassword: e.hasPassword, iloUsername: e.iloUsername || '', iloPassword: '', iloHasPassword: !!e.iloHasPassword, isNew: false }); };
  const srSave = async () => {
    const f = srForm; if (!f) return;
    // 폼 바로 옆에 보이는 인라인 검증(상단 배너만 뜨면 폼에서 안 보여 '저장 안 됨'처럼 느껴짐).
    if (!f.datacenterId) { setSrMsg({ ok: false, text: '법인(DataCenter)을 선택하세요.' }); return; }
    if (!(f.ranges || '').trim()) { setSrMsg({ ok: false, text: 'IP 대역을 한 줄에 하나씩 입력하세요.' }); return; }
    // v2.610: 계정은 iDRAC 또는 HPE iLO 중 하나만 있어도 된다(HPE 만 있는 대역 허용).
    if (!(f.username || '').trim() && !(f.iloUsername || '').trim()) { setSrMsg({ ok: false, text: 'iDRAC 계정 또는 HPE iLO 계정을 입력하세요.' }); return; }
    // 비밀번호는 권장이지만 필수는 아님 — 없이도 저장(스캔은 비번 입력 시까지 보류). 저장이 막히지 않게.
    // '입력했는지' 판정은 빈 문자열 여부로만 한다(trim 금지) — 공백/특수문자로만 이뤄진 비밀번호도
    // 온전히 전송되게(과거 trim 판정으로 공백 비번이 조용히 누락됐다).
    // v2.611(감사 WEB2611-01): 쓸 수 있는 iLO 계정이 있으면 Dell 비밀번호가 없는 것은 정상이다(HPE 전용 대역) — 경고하지 않는다.
    const noPw = scanFormCredsState(f).warnNoPassword;
    setBusy(true); setSrMsg(null);
    try {
      const body = { id: f.id || undefined, datacenterId: f.datacenterId, service: f.service || '', ranges: f.ranges, username: f.username, agent: f.agent === '__local__' ? '' : f.agent, dispatch: f.agent !== '__local__' ? (f.dispatch === 'push' ? 'push' : 'poll') : 'poll', enabled: f.enabled, mode: f.mode };
      if ((f.password || '') !== '') body.password = f.password; // 빈 비번은 서버가 기존 유지, 그 외엔 원본 그대로 전송
      // v2.610: HPE iLO 계정 — 계정명은 항상 보낸다(비우면 서버가 iLO 계정을 지운다), 비밀번호는 입력했을 때만.
      body.iloUsername = (f.iloUsername || '').trim();
      if ((f.iloPassword || '') !== '') body.iloPassword = f.iloPassword;
      const r = await putJson('/admin/idrac/scan-ranges', body);
      const dropNote = r.ok ? droppedSecretNote(r) : ''; // v2.607 WEB2607-03: 대역·엣지·계정이 바뀌어 저장 비밀번호 폐기
      if (r.ok && dropNote) {
        setSrForm({ ...f, id: f.id || r.id, hasPassword: r.hasPassword, password: '', iloHasPassword: r.iloHasPassword, iloPassword: '' });
        setSrMsg({ ok: false, text: `${dropNote} ${scanHoldNote(r)}` }); // v2.611 RECENT2611-02: 남은 계정으로 무엇이 계속되는지
        await loadScanRanges();
      } else if (r.ok) {
        const note = noPw ? ' · ⚠ 비밀번호 미설정 — 스캔하려면 비밀번호를 입력하세요' : '';
        const text = `스캔 대역 저장됨 — ${f.datacenterId}${f.service ? `/${f.service}` : ''} (대역 ${(r.ranges || []).length}개${r.enabled ? ', 주기 스캔 포함' : ', 비활성'})${note}`;
        setImportMsg({ ok: true, text }); // 상단 배너에도 표시
        setSrForm(null); setSrMsg(null);
        await loadScanRanges();
      } else {
        setSrMsg({ ok: false, text: r.reason || '저장 실패' });
      }
    } catch (e) { setSrMsg({ ok: false, text: `저장 실패: ${e.message}` }); }
    finally { setBusy(false); }
  };
  const srDelete = async (e) => {
    const label = `${dcNameOf(e.datacenterId)}${e.service ? ` / ${e.service}` : ''}`;
    if (!window.confirm(`'${label}' iDRAC 스캔 대역을 삭제할까요? (등록된 서버는 그대로 유지됩니다)`)) return;
    setBusy(true); setImportMsg(null);
    try {
      const r = await delJson(`/admin/idrac/scan-ranges/${encodeURIComponent(e.id)}`);
      setImportMsg(r.ok ? { ok: true, text: `스캔 대역 삭제됨 — ${label}` } : { ok: false, text: r.reason });
      await loadScanRanges();
    } catch (err) { setImportMsg({ ok: false, text: err.message }); }
    finally { setBusy(false); }
  };
  // e: 엔트리 객체(단건 스캔) | { datacenterId } (법인 전체) | undefined (전체)
  const srScanNow = async (e) => {
    setBusy(true); setImportMsg(null);
    const body = e?.id ? { id: e.id } : e?.datacenterId ? { datacenterId: e.datacenterId } : {};
    const label = e?.id ? `${dcNameOf(e.datacenterId)}${e.service ? ` / ${e.service}` : ''}` : e?.datacenterId ? `${dcNameOf(e.datacenterId)} 법인 전체` : '전체 대역';
    try {
      const r = await postJson('/admin/idrac/scan-ranges/scan', body);
      setImportMsg(r.ok ? { ok: true, text: `${label} 스캔을 시작했습니다(백그라운드).` } : { ok: false, text: r.reason });
      if (r.status) setScanRanges((s) => ({ ...s, status: r.status }));
      await loadScanRanges(); await loadScanJobs();
    } catch (err) { setImportMsg({ ok: false, text: err.message }); }
    finally { setBusy(false); }
  };

  // v2.590(감사 F1): 인증 실패로 **주기 수집(전력·센서·인벤토리)을 멈춘** 서버 — 조용히 멈추지 않는다.
  const authStops = Array.isArray(data?.poller?.authStops) ? data.poller.authStops : [];
  const pollOnceManual = async () => {
    setBusy(true); setImportMsg(null);
    try {
      const r = await postJson('/admin/idrac/poll', {});
      setImportMsg(manualPollMessage(r));
      await load();
    } catch (err) { setImportMsg({ ok: false, text: err.message }); }
    finally { setBusy(false); }
  };

  return (
    <>
      <div className="section-title" style={{ margin: '6px 0' }}>iDRAC 서버 등록 — Dell 베어메탈/물리 서버 (관리자)</div>
      {/* v2.630 UI2630-01: 범위 계정 응답은 귀속 서버만 싣는다 — 아래 인증 정지 목록도 범위 안 서버만이다. */}
      <ScopeOmitBanner data={data} unit="iDRAC 서버" />

      {authStops.length > 0 && (
        <div className="card" data-auth-stop-summary style={{ marginBottom: 10, padding: '10px 14px', fontSize: 13, borderColor: authStopSummaryUnreadOnly(authStops) ? 'var(--amber)' : 'var(--red)' }}>
          <BoldText text={authStopSummary(authStops, { unit: '대', what: 'iDRAC 서버' })} />
          <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>
            계정·비밀번호는 아래 스캔 대역에서 고치고 다시 스캔하면(등록 정보가 갱신되면) 그 서버부터 자동으로 재개합니다.
            ‘지금 1회 수집’ 은 정지와 무관하게 전 서버를 1회 시도합니다 — 성공한 서버는 정지가 풀립니다.
          </div>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12 }}>
            {authStops.slice(0, 12).map((x) => (
              <li key={x.id}><b>{x.name || x.id}</b> <span className="muted">— {authStopInfo(x, { what: '이 서버' })?.detail || ''}{x.reason ? ` · ${x.reason}` : ''}</span></li>
            ))}
          </ul>
          {authStops.length > 12 && <div className="muted" style={{ fontSize: 12 }}>외 {authStops.length - 12}대</div>}
          <button className="logout-btn" style={{ marginTop: 8, padding: '6px 12px' }} disabled={busy} onClick={pollOnceManual}>지금 1회 수집</button>
        </div>
      )}

      {/* 스캔/삭제 등 결과 배너 — 이전에는 setImportMsg만 하고 렌더 JSX가 없어
          "비밀번호 미설정"·"이미 스캔 중" 같은 실패가 화면에 안 나오고 무음이었다. */}
      {importMsg && (
        <div className="card" style={{ marginBottom: 10, padding: '9px 13px', fontSize: 13, color: importMsg.tone === 'amber' ? 'var(--amber)' : (importMsg.ok ? 'var(--green)' : 'var(--red)') }}>
          {importMsg.text}
        </div>
      )}

      {/* v2.621(감사 RECENT-08): 볼 수 없거나 못 읽은 현황을 '진행 중인 스캔이 없습니다' 로 보이지 않는다(권한 없음 / 조회 실패를 나눠 말한다). */}
      {sjView.mode === 'jobs' && sjView.note && <div className="banner warn" style={{ marginBottom: 8, fontSize: 12 }}>{sjView.note}</div>}
      {sjView.mode === 'jobs' ? (
        <IdracScanJobs data={scanJobs} datacenters={datacenters} busy={busy} onRefresh={loadScanJobs} onScanAll={() => srScanNow()} />
      ) : sjView.mode === 'loading' ? (
        <div className="card" style={{ marginBottom: 12, padding: '10px 13px' }}><Loading label="스캔 현황" /></div>
      ) : (
        <div className="card" style={{ marginBottom: 12, padding: '10px 13px', fontSize: 12 }}>
          <b style={{ fontSize: 13 }}>스캔 현황</b>
          <div className="muted" style={{ marginTop: 4, color: sjView.mode === 'failed' ? 'var(--red)' : undefined, overflowWrap: 'anywhere' }}>{sjView.note}</div>
          {sjView.mode === 'failed' && <button className="tab" style={{ marginTop: 6, padding: '3px 10px', fontSize: 12 }} onClick={loadScanJobs}>다시 불러오기</button>}
        </div>
      )}

      {srLoadErr && <ErrorBox error={srLoadErr} />}
      <EdgeRangeCard datacenters={datacenters} onChanged={loadScanRanges} onData={setEdgeCmp} reloadKey={`${edgeCmpTick}|${(scanRanges.ranges || []).map((e) => `${e.id}:${e.updatedAt || ''}:${e.managedBy || ''}`).join(',')}`} />
      <IdracScanRanges
        loadError={srLoadErr} choiceErrors={choiceErr}
        data={scanRanges} datacenters={datacenters} agents={agents} busy={busy}
        form={srForm} setForm={setSrForm} msg={srMsg} setMsg={setSrMsg}
        onNew={srOpenNew} onEdit={srEdit} onSave={srSave} onDelete={srDelete} onScan={srScanNow}
        onReload={loadScanRanges} cmp={edgeCmp} onCmpReload={() => setEdgeCmpTick((n) => n + 1)}
      />
    </>
  );
}

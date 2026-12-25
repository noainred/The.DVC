// gpu-guest/VmCredManager.jsx — GpuGuestSettings.jsx(구 891줄)에서 분리(v2.295, 1차 감사 확정 #8).
// 본문은 원본 288~669행 그대로(SortTh·TestResult 동봉 — VmCredManager 전용 소품이라 함께 이동).
// 분리 이유: 이 파일의 역대 기능 커밋 최다 지점(정렬 v2.168·IP지정 v2.166·pwless·로그콘솔 등) —
// 격리해 향후 수정 diff 를 절반 이하로. ⚠ bumpToAuto 조건·isPwless 3상태 판정은 동작이 미묘함
// (1차 감사 MEDIUM) — 수정 시 반드시 해당 주석을 먼저 읽을 것. 이동은 문자 단위 순수 이동.
import React, { useEffect, useRef, useState } from 'react';
import { fetchJson, putJson, postJson } from '../../api.js';
import { VmLink } from '../../components/ui.jsx';
import { fmtAgo } from '../../util/fmt.js'; // v2.613 DEPS2613-11: 코어는 util/fmt, 결측 표기('없음')만 이 화면 계약
import { droppedSecretNote } from '../droppedSecretText.js'; // v2.611: VM 계정명 변경 시 폐기된 비밀번호 안내
import { changeFailText } from '../changeResult.js'; // v2.733(C5-01): putJson 은 400 본문을 돌려준다 — 실패를 성공으로 읽지 않는다
import { scopeSaveSuffix } from '../scopeSaveText.js'; // v2.733(C5-01): 범위 계정이 보낸 전역 값(collectMethod) 미적용 안내
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import { copyText as copyToClipboard } from '../../util/copyText.js';   // v3.10.6: HTTP 포탈에서도 복사(Clipboard API → execCommand 폴백 · 실패는 false)
import { testLogTone } from '../gpuGuestAcctText.js';   // 16회차(반증 R15-L6): 실행 로그 색 — 계정 판정 건너뜀은 실패 색이 아니다

/** 클릭하면 정렬되는 테이블 헤더(오름/내림 토글 + 방향 화살표). */
function SortTh({ k, sort, onSort, children }) {
  const active = sort.key === k;
  return (
    <th style={{ textAlign: 'left', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
      onClick={() => onSort(k)} title="클릭하여 정렬(다시 클릭 시 방향 전환)">
      {children}<span style={{ marginLeft: 4, opacity: active ? 1 : 0.25, fontSize: 10 }}>{active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
    </th>
  );
}

/**
 * v2.622(감사 WEB-04): 저장·테스트 게이트(순수). 행(rows)을 불러온 vCenter·배포 대상이 지금 고른 값과 같을 때만
 * 저장·테스트한다. 예전에는 vCenter 를 빠르게 바꾸면 늦게 온 이전 vCenter 의 VM 행이 새 selVc 아래 남아
 * saveCreds 가 `vcenters: { [새 vCenter]: { vms: <이전 vCenter VM> } }` 로 저장했다(연결 테스트도 같은 어긋남).
 */
export function vmCredRowsMatch({ selVc = '', deployAgent = '', rowsFor = null } = {}) {
  return !!(rowsFor && selVc && rowsFor.vcId === selVc && (rowsFor.agent || '') === (deployAgent || ''));
}

/**
 * v2.733(점검 3회차 C5-01): 'VM별 계정 저장' 응답 → 결과 문장(순수).
 * 예전에는 ① putJson 이 400 을 던지지 않고 본문을 돌려주는데 `ok` 를 보지 않아, 서버가 고정 IP 를 거부(400 `{ok:false, reason, rejected}`)해도
 * 성공 경로를 탔고 곧바로 목록을 다시 읽어 **고른 IP·입력한 계정·비밀번호가 아무 말 없이 사라졌다** ② 성공 문구·비밀번호 폐기 안내가
 * 다시 읽기(loadVms 의 setMsg(null))에 지워져 화면에 한 번도 남지 않았다. 실패면 ok:false 와 사유(거부된 IP 포함)를 돌려주고
 * 호출부는 **다시 읽지 않는다**(입력 유지). 범위 계정이 보낸 수집 방식 변경(collectMethod)은 서버가 적용하지 않으므로(ignoredGlobal)
 * 'auto 로 바꿔 켰습니다' 라고 말하지 않는다(bumped:false).
 * @returns {{ ok: boolean, bumped: boolean, text: string }}
 */
export function vmCredSaveOutcome(saved, { deployAgent = '', bumpToAuto = false } = {}) {
  const why = changeFailText(saved);
  if (why != null) {
    const ips = Array.isArray(saved?.rejected) ? saved.rejected.map((x) => (x && typeof x.ip === 'string' ? x.ip : '')).filter(Boolean) : [];
    const ipText = ips.length ? ` (거부된 IP: ${ips.slice(0, 5).join(', ')}${ips.length > 5 ? ` 외 ${ips.length - 5}개` : ''})` : '';
    return { ok: false, bumped: false, text: `오류: VM별 계정을 저장하지 못했습니다 — ${why}${ipText} 입력한 값은 그대로 두었습니다(아무것도 저장하지 않았습니다).` };
  }
  const ignored = Array.isArray(saved?.ignoredGlobal) ? saved.ignoredGlobal : [];
  const bumped = !!bumpToAuto && !deployAgent && !ignored.includes('collectMethod');
  const drop = droppedSecretNote(saved);
  const base = deployAgent
    ? `원격 엣지 [${deployAgent}]로 VM별 계정/IP 배포 저장됨 — 엣지가 다음 pull 주기에 가져가 적용합니다.`
    : (bumped
      ? "VM별 계정 저장 완료 — 수집 방식이 'VMware Tools만'이라 SSH 수집이 안 되던 걸 'auto(자동 폴백)'로 바꿔 켰습니다. 다음 주기부터 SSH로 수집됩니다."
      : 'VM별 계정을 저장했습니다. (수집 방식이 SSH/auto인지 위 설정에서 확인하세요)');
  return { ok: true, bumped, text: `${base}${drop ? ` ${drop}` : ''}${scopeSaveSuffix(saved)}` };
}

/** VM별 계정 관리 — 법인 선택 → 패스쓰루 GPU VM 조회 → 공용/별도 선택 + 로그인/읽기 테스트(개별·일괄).
 * deployAgent 지정 시: 저장이 로컬이 아니라 '그 엣지 앞 배포 설정'으로 가고, 테스트는 비활성(중앙이
 * 원격 VM에 도달 못 하므로). VM 목록/저장 표시는 배포 설정 기준. */
export function VmCredManager({ vcs, vcenters, collectMethod, onSavedShared, deployAgent = '', locked = false, onBusy = null }) {
  const [selVc, setSelVc] = useState('');
  const [rows, setRows] = useState(null);   // null=미조회, []=없음
  const [rowsFor, setRowsFor] = useState(null); // v2.622(감사 WEB-04): { vcId, agent } — 행을 불러온 대상
  const selRef = useRef('');
  const agentRef = useRef(deployAgent);
  agentRef.current = deployAgent;
  const loadSeq = useRef(0);
  const [osFilter, setOsFilter] = useState('all'); // all | linux | windows
  const [powerFilter, setPowerFilter] = useState('all'); // all | on | off
  const [sort, setSort] = useState({ key: '', dir: 'asc' }); // 헤더 클릭 정렬(빈 key=원래 순서=이름)
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [testProg, setTestProg] = useState(null); // { done, total } 테스트 진행률(부분 갱신)
  const [selected, setSelected] = useState(() => new Set()); // 선택 테스트 대상 VM id
  const [testMethod, setTestMethod] = useState(''); // '' = 저장된 설정 방식 | guestops | ssh | auto
  // v2.500(감사): 서버가 maskPw 로 **길이만** 보낸다 — 평문이 아니다. 문구를 사실에 맞춘다.
  const [revealCreds, setRevealCreds] = useState(false); // 디버그: 실행 로그에 계정명 + 비번 길이 표시
  const [logLines, setLogLines] = useState([]);   // 실행 로그 콘솔(명령/단계별)
  const [showLog, setShowLog] = useState(true);
  const logRef = useRef(null);
  const appendLog = (lines) => setLogLines((prev) => {
    const next = [...prev, ...lines];
    return next.length > 4000 ? next.slice(-4000) : next; // 상한(메모리 보호)
  });
  useEffect(() => { const el = logRef.current; if (el) el.scrollTop = el.scrollHeight; }, [logLines]);

  // v2.733(C5-01): savedMsg — 저장 직후의 다시 읽기. 저장 결과 문구를 지우지 않고(예전 setMsg(null) 이 성공·비밀번호 폐기 안내를
  //   즉시 지웠다), 다시 읽기가 실패하면 그 문구 뒤에 덧붙인다(저장 성공 사실이 오류에 가려지지 않게).
  const loadVms = async (vcId, { savedMsg = null } = {}) => {
    // v2.622(감사 WEB-04): 요청 세대 — 늦게 온 이전 vCenter·배포 대상 응답은 버린다.
    const mySeq = ++loadSeq.current;
    const agent = deployAgent;
    const stale = () => mySeq !== loadSeq.current || vcId !== selRef.current || agent !== agentRef.current;
    if (!vcId) { setRows(null); setRowsFor(null); setLoading(false); return; }
    setLoading(true); setMsg(savedMsg);
    try {
      const r = await fetchJson(`/admin/gpu-guest/vms?vcenterId=${encodeURIComponent(vcId)}${agent ? `&agent=${encodeURIComponent(agent)}` : ''}`);
      if (stale()) return;
      setRowsFor({ vcId, agent });
      setRows((r.vms || []).map((v) => ({
        ...v,
        mode: v.hasOwnCred ? 'own' : 'shared',   // 'shared'=공용 | 'own'=별도
        username: v.ownUsername || '',
        password: '',
        hadOwn: !!v.hasOwnCred,
        pwless: v.ownPwless ? true : undefined,  // true/false=명시 · undefined=자동(별도+id만+비번빈칸+저장없음)
        ipOverride: v.ipOverride || '',          // SSH 접속 고정 IP('' = 자동/모든 IP)
        hadIp: !!v.ipOverride,
        test: null,                              // {login,read,error,sample} | {pending}
      })));
    } catch (e) {
      if (stale()) return;
      // v2.622(감사 WEB-04): 조회 실패는 '없음' 이 아니다 — 행을 비우고(null) 오류만 말한다.
      setMsg(savedMsg ? `${savedMsg} — 단, VM 목록을 다시 불러오지 못했습니다: ${e.message}` : `오류: VM 목록을 불러오지 못했습니다 — ${e.message}`); setRows(null); setRowsFor(null);
    }
    finally { if (!stale()) setLoading(false); }
  };

  // passwordless = 비번 없는 계정(빈 비번 인증). 별도 + 계정명 입력 + 비번 빈칸일 때:
  //   명시 토글(pwless=true) 또는 저장된 비번이 없으면(신규) 자동 인식.
  const isPwless = (r) => {
    if (r.mode !== 'own' || !(r.username || '').trim() || r.password) return false;
    if (r.pwless === true) return true;
    if (r.pwless === false) return false;
    return !r.hadOwn; // 자동: 저장된 비번 없는 신규 별도 계정
  };

  const pickVc = (vcId) => { selRef.current = vcId; setSelVc(vcId); setRows(null); setRowsFor(null); loadVms(vcId); };
  const setRow = (id, patch) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  // 배포 대상(로컬↔엣지)이 바뀌면 저장 표시 기준이 달라지므로 조회된 VM 목록을 다시 불러온다.
  useEffect(() => { if (selVc) { setRows(null); setRowsFor(null); loadVms(selVc); } }, [deployAgent]); // eslint-disable-line react-hooks/exhaustive-deps
  const rowsMatch = vmCredRowsMatch({ selVc, deployAgent, rowsFor });

  const runTest = async (subset) => {
    const targets = subset || rows;
    if (!targets || !targets.length) return;
    if (!rowsMatch) { setMsg('VM 목록이 지금 고른 법인·대상의 것이 아닙니다 — 다시 조회한 뒤 테스트하세요.'); return; } // v2.622(감사 WEB-04)
    // 도달 불가/느린 VM이 전체를 막지 않도록 작은 청크로 나눠 순차 처리하고, 끝나는 대로 행을 즉시 갱신한다.
    // 청크당 1 요청이라 길이가 짧아 프록시 유휴 끊김도 방지되고, 진행률로 멈춘 듯 보이지 않게 한다.
    const CHUNK = 4; // 서버 동시성(기본 4)에 맞춤 — 청크당 대략 1 웨이브
    const nameOf = (id) => (rows.find((r) => r.id === id)?.name) || id;
    const fmtT = (t) => { const d = new Date(t); return d.toLocaleTimeString('ko-KR', { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0'); };
    const ids = new Set(targets.map((t) => t.id));
    setRows((rs) => rs.map((r) => (ids.has(r.id) ? { ...r, test: { pending: true } } : r)));
    setLogLines([]); setShowLog(true);
    setTestProg({ done: 0, total: targets.length });
    const nChunks = Math.ceil(targets.length / CHUNK);
    let done = 0;
    for (let off = 0; off < targets.length; off += CHUNK) {
      const chunk = targets.slice(off, off + CHUNK);
      const ci = Math.floor(off / CHUNK) + 1;
      appendLog([{ t: Date.now(), line: `━━━ 묶음 ${ci}/${nChunks} 시작 — ${chunk.map((r) => r.name).join(', ')}` }]);
      const items = chunk.map((r) => ({ vmId: r.id, useShared: r.mode === 'shared', username: r.mode === 'own' ? r.username : '', password: r.mode === 'own' ? r.password : '', passwordless: isPwless(r), ip: r.ipOverride || '' }));
      try {
        const res = await postJson('/admin/gpu-guest/test', { vcenterId: selVc, items, ...(testMethod ? { method: testMethod } : {}), revealCreds });
        const byId = new Map((res.results || []).map((x) => [x.vmId, x]));
        setRows((rs) => rs.map((r) => (byId.has(r.id) ? { ...r, test: byId.get(r.id), _mock: res.mock } : r)));
        // 단계별 trace를 실행 로그에 누적(명령·다운로드·결과 등).
        const newLines = [];
        for (const x of res.results || []) {
          const nm = nameOf(x.vmId);
          // 16회차(반증 R15-L6): 계정 판정으로 건너뛴 행의 줄은 skip 표지(실패 색이 아니다 — 옛 서버의 '✗ 건너뜀' 줄도)
          const skip = x.acctSkipped === true;
          for (const e of x.trace || []) newLines.push({ t: e.t, line: `${fmtT(e.t)} [${nm}] ${e.msg}`, skip });
          // 14회차: 계정 판정(포탈 전체 장부)으로 건너뛴 VM 은 실패가 아니다 — 로그온하지 않았다는 사실과 사유를 그대로
          const verdict = skip ? `⏭ 건너뜀(로그온하지 않음) — ${x.error || ''}` : x.login && x.read ? '✅ 수집 준비 완료' : x.login ? `⚠ 로그인 OK / 읽기 실패 — ${x.error || ''}` : `❌ ${x.error || '실패'}`;
          // 16회차(반증 R15-L1): 그 VM 이 보고한 IP 가 아닌 곳의 SSH 로그인은 이 VM 의 계정 판정 · 정지 기록에 쓰지 않았다(서버 notEvidence)
          newLines.push({ t: x.trace?.[x.trace.length - 1]?.t || Date.now(), line: `${fmtT(Date.now())} [${nm}] = ${verdict}${x.notEvidence === true ? ' (이 VM 의 계정 판정 · 정지 기록에는 쓰지 않음)' : ''}`, skip });
        }
        appendLog(newLines);
      } catch (e) {
        const cids = new Set(chunk.map((r) => r.id));
        setRows((rs) => rs.map((r) => (cids.has(r.id) ? { ...r, test: { error: e.message } } : r)));
        appendLog([{ t: Date.now(), line: `${fmtT(Date.now())} ✗ 묶음 ${ci} 요청 실패: ${e.message}` }]);
      }
      done += chunk.length;
      setTestProg({ done, total: targets.length });
    }
    appendLog([{ t: Date.now(), line: `━━━ 전체 완료 (${targets.length}대)` }]);
    setTestProg(null);
  };

  const saveCreds = async () => {
    if (!rows) return;
    // v2.622(감사 WEB-04): 다른 vCenter·대상의 행을 지금 vCenter 아래 저장하지 않는다.
    if (!rowsMatch) { setMsg('VM 목록이 지금 고른 법인·대상의 것이 아닙니다 — 다시 조회한 뒤 저장하세요.'); return; }
    setBusy(true); setMsg(null);
    try {
      const vms = {};
      const vmIps = {}; // VM별 SSH 고정 IP(자격증명과 독립 — 공용 계정 VM도 지정 가능)
      for (const r of rows) {
        if (r.mode === 'own') {
          if (r.username) {
            vms[r.id] = isPwless(r)
              ? { username: r.username, passwordless: true }   // 비번없음 계정으로 저장
              : { username: r.username, ...(r.password ? { password: r.password } : {}) };
          }
        } else if (r.hadOwn) {
          vms[r.id] = null; // 공용으로 전환 → override 제거
        }
        // IP 고정: 지정됐거나(저장), 지웠으면(빈 값으로 삭제). 변경 없는 행은 전송 생략.
        if (r.ipOverride) vmIps[r.id] = r.ipOverride;
        else if (r.hadIp) vmIps[r.id] = '';
      }
      // SSH/auto로 테스트해 성공했는데 실제 수집 방식이 'VMware Tools만(guestops)'이면, 폴러는
      // SSH를 절대 시도하지 않아 "테스트는 되는데 수집은 안 됨"이 된다. 이때 수집 방식을 'auto'로
      // 올려 SSH 폴백을 켠다(게스트작업이 잘 되는 VM은 그대로, 막힌 VM만 SSH). 'ssh'로 강제하면
      // 게스트작업으로 잘 수집되던 VM이 끊길 수 있어 안전한 'auto'를 쓴다.
      const bumpToAuto = !deployAgent && (testMethod === 'ssh' || testMethod === 'auto') && collectMethod === 'guestops';
      const url = deployAgent ? `/admin/gpu-guest/deploy/${encodeURIComponent(deployAgent)}` : '/admin/gpu-guest/settings';
      let saved;
      onBusy?.(true);   // 위 화면의 저장 · 설정 대상을 잠근다 — 이 요청 하나에 켜고 끄기가 한 번씩이다(뒤에서 또 끄면, 늦게 끝난 목록 다시 읽기가 그 사이 시작된 다음 저장의 잠금을 푼다 — 재현)
      try {
        saved = await putJson(url, {
          vcenters: { [selVc]: { vms, vmIps } },
          ...(bumpToAuto ? { collectMethod: 'auto' } : {}),
        });
      } finally { onBusy?.(false); }
      // v2.733(C5-01): 서버가 거부하면(400 — 고정 IP 가 보고된 IP 가 아님 등) 사유를 말하고 **다시 읽지 않는다** — 입력을 지우지 않는다.
      const out = vmCredSaveOutcome(saved, { deployAgent, bumpToAuto });
      if (!out.ok) { setMsg(out.text); return; }
      if (out.bumped) onSavedShared?.('auto');
      // 성공 문구는 다시 읽기 뒤에도 남는다(savedMsg — 예전에는 loadVms 가 지웠다).
      await loadVms(selVc, { savedMsg: out.text });
    } catch (e) { setMsg(`오류: ${e.message}`); }
    finally { setBusy(false); }
  };

  const vcShared = vcenters[selVc] || {};
  const isWin = (r) => /windows/i.test(r.guestOS || '');
  const isOn = (r) => r.powerState === 'POWERED_ON';
  // 헤더 클릭 정렬: 열별 정렬 키 추출값. 문자열은 소문자, 상태/수집은 숫자 순위.
  const sortVal = (r, key) => {
    switch (key) {
      case 'name': return String(r.name || '').toLowerCase();
      case 'host': return String(r.host || '').toLowerCase();
      case 'state': return (isOn(r) ? 0 : 1) * 10 + (r.toolsStatus === 'RUNNING' ? 0 : 1); // On·ToolsOK 먼저
      case 'collected': return r.collected && r.collected.utilPct != null ? r.collected.utilPct : -1; // 미수집=-1(끝)
      case 'mode': return String(r.mode || '');       // own/shared
      case 'ip': return String(r.ipOverride || '');    // 지정 IP(빈값=자동)
      default: return '';
    }
  };
  const toggleSort = (key) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  let shown = rows ? rows.filter((r) =>
    (osFilter === 'all' ? true : osFilter === 'windows' ? isWin(r) : !isWin(r))
    && (powerFilter === 'all' ? true : powerFilter === 'on' ? isOn(r) : !isOn(r)),
  ) : rows;
  if (shown && sort.key) {
    const dir = sort.dir === 'desc' ? -1 : 1;
    shown = [...shown].sort((a, b) => {
      const av = sortVal(a, sort.key), bv = sortVal(b, sort.key);
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return String(a.name || '').localeCompare(String(b.name || '')); // 동률은 이름순(안정)
    });
  }
  const ownCount = shown ? shown.filter((r) => r.mode === 'own').length : 0;
  const onCount = rows ? rows.filter(isOn).length : 0;

  return (
    <div className="card" style={{ padding: 16, marginTop: 14 }}>
      <div className="flex between wrap" style={{ alignItems: 'center', marginBottom: 8, gap: 8 }}>
        <b>VM별 계정 (계정이 VM마다 다를 때)</b>
        {/* v2.580: 필터 3개 + 버튼이 한 줄 고정이라 400px 에서 166px 가로 넘침(Chromium A/B — 기존 결함). 줄바꿈 허용. */}
        <div className="flex gap" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Select sort={false} className="select" value={osFilter} onChange={(e) => setOsFilter(e.target.value)} style={{ minWidth: 110 }} title="OS별로 구분해 보기">
            <option value="all">전체 OS</option>
            <option value="linux">🐧 Linux</option>
            <option value="windows">🪟 Windows</option>
          </Select>
          <Select sort={false} className="select" value={powerFilter} onChange={(e) => setPowerFilter(e.target.value)} style={{ minWidth: 120 }} title="전원 상태로 구분해 보기 — 꺼진 VM은 수집 대상이 아닙니다.">
            <option value="all">전체 전원</option>
            <option value="on">🟢 켜짐</option>
            <option value="off">⚫ 꺼짐</option>
          </Select>
          <Select className="select" value={selVc} onChange={(e) => pickVc(e.target.value)} style={{ minWidth: 200 }}>
            <option value="">법인(vCenter) 선택…</option>
            {vcs.map((vc) => <option key={vc.id} value={vc.id}>{vc.name || vc.id}</option>)}
          </Select>
          <button className="logout-btn" style={{ padding: '7px 12px' }} disabled={!selVc || loading} onClick={() => loadVms(selVc)}>{loading ? '조회 중…' : '↻ VM 조회'}</button>
        </div>
      </div>

      {!selVc && <div className="muted" style={{ fontSize: 13 }}>법인을 선택하면 그 법인에서 <b>GPU(패스쓰루·vGPU)</b>를 쓰는 VM 목록을 불러옵니다.</div>}
      {selVc && rows && rows.length === 0 && !loading && <div className="muted" style={{ fontSize: 13 }}>이 법인에 GPU 할당 VM이 없습니다.</div>}
      {/* v2.733(C5-01): 행이 없을 때(조회 실패·0대)도 결과 문구를 보인다 — 예전에는 행 영역 안에서만 그려져 '목록을 불러오지 못했습니다' 가 보이지 않았다. */}
      {selVc && !(rows && rows.length > 0) && !loading && msg && <div style={{ fontSize: 13, marginTop: 6, color: /^오류/.test(msg) ? 'var(--red)' : 'var(--text-dim)' }}>{msg}</div>}

      {selVc && rows && rows.length > 0 && (
        <>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
            공용 계정 — 🐧Linux <b>{vcShared.username || '(미설정)'}</b>{vcShared.hasPassword ? '·비번O' : ''} · 🪟Windows <b>{vcShared.winUsername || '(Linux로 폴백)'}</b>{vcShared.hasWinPassword ? '·비번O' : ''} · {(osFilter === 'all' && powerFilter === 'all') ? `VM ${rows.length}개` : `표시 ${shown.length}/${rows.length}개`} · 🟢켜짐 {onCount} · ⚫꺼짐 {rows.length - onCount} · 별도 계정 {ownCount}개
          </div>
          <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
            <STable className="data-table" style={{ width: '100%', fontSize: 13 }}>
              <thead><tr>
                <th style={{ textAlign: 'center', width: 28 }}>
                  <input type="checkbox" title="표시된 VM 전체 선택/해제"
                    checked={shown.length > 0 && shown.every((r) => selected.has(r.id))}
                    onChange={(e) => setSelected(() => (e.target.checked ? new Set(shown.map((r) => r.id)) : new Set()))} />
                </th>
                <SortTh k="name" sort={sort} onSort={toggleSort}>VM</SortTh>
                <SortTh k="host" sort={sort} onSort={toggleSort}>호스트</SortTh>
                <SortTh k="state" sort={sort} onSort={toggleSort}>상태</SortTh>
                <SortTh k="collected" sort={sort} onSort={toggleSort}>수집(읽기)</SortTh>
                <SortTh k="mode" sort={sort} onSort={toggleSort}>계정 방식</SortTh>
                <th style={{ textAlign: 'left' }}>계정 / 비밀번호</th>
                <SortTh k="ip" sort={sort} onSort={toggleSort}>SSH 접속 IP</SortTh>
                <th style={{ textAlign: 'left' }}>테스트</th>
              </tr></thead>
              <tbody>
                {shown.length === 0 && <tr><td colSpan={9} className="muted" style={{ padding: 14, textAlign: 'center' }}>해당 OS({osFilter})의 VM이 없습니다.</td></tr>}
                {shown.map((r) => {
                  const ready = r.powerState === 'POWERED_ON' && r.toolsStatus === 'RUNNING';
                  return (
                    <tr key={r.id} style={selected.has(r.id) ? { background: 'rgba(34,211,238,.06)' } : undefined}>
                      <td style={{ textAlign: 'center' }}>
                        <input type="checkbox" checked={selected.has(r.id)}
                          onChange={(e) => setSelected((s) => { const n = new Set(s); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} />
                      </td>
                      <td><VmLink name={r.name} vcenterId={selVc} label={r.name} item={r} /><div className="muted" style={{ fontSize: 11 }}>{r.guestOS || ''}</div></td>
                      <td className="muted" style={{ fontSize: 12, maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.host}>{r.host}</td>
                      <td style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
                        <span className={`badge ${r.powerState === 'POWERED_ON' ? 'green' : 'gray'}`}>{r.powerState === 'POWERED_ON' ? 'On' : 'Off'}</span>{' '}
                        <span className={`badge ${r.toolsStatus === 'RUNNING' ? 'green' : 'amber'}`}>Tools {r.toolsStatus === 'RUNNING' ? 'OK' : (r.toolsStatus || '—')}</span>
                      </td>
                      <td style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
                        {r.collected
                          ? <span className="badge green" title={`마지막 수집 ${fmtAgo(r.collected.at, { dash: '없음' })}`}>● {r.collected.utilNA ? 'N/A(MIG)' : `${r.collected.utilPct}%`} <span style={{ opacity: 0.7 }}>{fmtAgo(r.collected.at, { dash: '없음' })}</span></span>
                          : <span className="badge gray" title="아직 게스트에서 사용률을 읽어오지 못함">미수집</span>}
                      </td>
                      <td>
                        <Select sort={false} className="select" value={r.mode} onChange={(e) => setRow(r.id, { mode: e.target.value })} style={{ width: 84 }}>
                          <option value="shared">공용</option>
                          <option value="own">별도</option>
                        </Select>
                      </td>
                      <td>
                        {r.mode === 'own' ? (
                          <div className="flex gap" style={{ gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                            <input className="input" style={{ width: 104 }} placeholder="계정(root 등)" value={r.username} onChange={(e) => setRow(r.id, { username: e.target.value })} />
                            <input className="input" type="password" style={{ width: 120 }} disabled={isPwless(r)}
                              placeholder={isPwless(r) ? '비번없음' : (r.hadOwn ? '저장됨 · 변경시 입력' : '비밀번호 (비우면 비번없음)')}
                              title={r.hadOwn ? '저장된 비밀번호가 있습니다. 새 비밀번호로 테스트/저장하려면 여기에 입력하세요(비워두면 저장된 값 사용).' : '이 VM 계정의 비밀번호(비우면 passwordless로 인증)'}
                              value={isPwless(r) ? '' : r.password} onChange={(e) => setRow(r.id, { password: e.target.value })} />
                            <label className="flex gap" style={{ alignItems: 'center', fontSize: 11, whiteSpace: 'nowrap' }}
                              title="비번 없는 계정(빈 비밀번호로 인증). 저장된 비번으로 폴백하지 않습니다.">
                              <input type="checkbox" checked={isPwless(r)} onChange={(e) => setRow(r.id, { pwless: e.target.checked, ...(e.target.checked ? { password: '' } : {}) })} />
                              <span style={{ color: isPwless(r) ? 'var(--accent-2,#22d3ee)' : 'var(--muted,#8b9bb4)' }}>🔓 비번없음</span>
                            </label>
                          </div>
                        ) : <span className="muted" style={{ fontSize: 12 }}>공용 계정</span>}
                      </td>
                      <td>
                        {(r.ipAddresses || []).length > 0 ? (
                          <Select className="select" style={{ width: 148 }} value={r.ipOverride || ''}
                            onChange={(e) => setRow(r.id, { ipOverride: e.target.value })}
                            title="SSH 접속에 사용할 IP를 고정합니다. 다중 NIC VM에서 도달 가능한 IP를 직접 지정하세요. '자동'이면 보고된 모든 IP를 순차 시도합니다.">
                            <option value="">자동(모든 IP)</option>
                            {(r.ipAddresses || []).map((ip) => <option key={ip} value={ip}>{ip}</option>)}
                            {r.ipOverride && !(r.ipAddresses || []).includes(r.ipOverride) && <option value={r.ipOverride}>{r.ipOverride} (미보고)</option>}
                          </Select>
                        ) : <span className="muted" style={{ fontSize: 11 }} title="VMware Tools가 IP를 보고하지 않아 선택할 IP가 없습니다.">IP 없음</span>}
                      </td>
                      <td>
                        <div className="flex gap" style={{ alignItems: 'center', gap: 6 }}>
                          <button className="tab" style={{ padding: '4px 8px' }} disabled={!ready || !!deployAgent} title={deployAgent ? '원격 엣지 배포 모드 — 테스트는 엣지에서 수행됩니다(중앙은 원격 VM에 도달 못 함)' : (ready ? '' : '전원 On + Tools RUNNING 필요')} onClick={() => runTest([r])}>테스트</button>
                          <TestResult t={r.test} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </STable>
          </div>

          <div className="flex gap wrap" style={{ alignItems: 'center', marginTop: 12 }}>
            <button className="login-btn" style={{ flex: 'none', padding: '8px 14px' }} disabled={!!testProg || selected.size === 0 || !!deployAgent}
              title={deployAgent ? '원격 엣지 배포 모드 — 테스트는 엣지에서 수행됩니다' : (selected.size === 0 ? '체크박스로 VM을 선택하세요' : `선택한 ${selected.size}대만 테스트`)}
              onClick={() => runTest(rows.filter((r) => selected.has(r.id)))}>✅ 선택 테스트 ({selected.size})</button>
            <button className="logout-btn" style={{ padding: '8px 14px' }} disabled={!!testProg || !!deployAgent} title={deployAgent ? '원격 엣지 배포 모드 — 테스트는 엣지에서 수행됩니다' : ''} onClick={() => runTest(shown)}>⚡ {osFilter === 'all' ? '모두' : osFilter} 테스트</button>
            {selected.size > 0 && <button className="tab" style={{ padding: '6px 10px', fontSize: 12 }} onClick={() => setSelected(new Set())}>선택 해제</button>}
            <label className="flex gap" style={{ alignItems: 'center', fontSize: 12 }} title="테스트 수집 방식. SSH=게스트 IP로 직접 접속해 nvidia-smi(VMware Tools 게스트작업 인증이 막힐 때). auto=게스트작업 먼저, 읽지 못하면 SSH 폴백(계정 거부면 폴백하지 않음 · SSH 거부 기록이 있는 VM 은 SSH 로 넘어가지 않음 — 확인 통함이면 sshd 를 고친 뒤 ‘SSH 직접’ 테스트가 성공하면 그 기록이 풀리고, 판정 대기면 그 VM 의 계정 · 비밀번호도 확인).">
              <span className="muted">방식</span>
              <Select sort={false} className="select" style={{ width: 120 }} value={testMethod} onChange={(e) => setTestMethod(e.target.value)}>
                <option value="">설정값</option>
                <option value="auto">auto(자동 폴백)</option>
                <option value="guestops">VMware Tools</option>
                <option value="ssh">SSH 직접</option>
              </Select>
            </label>
            <label className="flex gap" style={{ alignItems: 'center', fontSize: 12 }} title="실행 로그에 실제 전송되는 계정명과 비밀번호 길이를 표시합니다(디버그). 비밀번호 값은 서버가 보내지 않으며, 이 응답에만 보이고 디스크/중앙에는 기록되지 않습니다.">
              <input type="checkbox" checked={revealCreds} onChange={(e) => setRevealCreds(e.target.checked)} /> 🔓 자격증명 확인(계정명·비번 길이)
            </label>
            <button className="login-btn" style={{ flex: 'none', padding: '8px 18px' }} disabled={busy || locked} onClick={saveCreds}>{busy ? '저장 중…' : locked ? '위 설정을 저장하는 중…' : 'VM별 계정 저장'}</button>
            {testProg && (
              <span className="badge teal" style={{ fontSize: 12 }}>
                테스트 중 {testProg.done}/{testProg.total} ({testProg.total ? Math.round((testProg.done / testProg.total) * 100) : 0}%) — 끝나는 대로 표시됩니다
              </span>
            )}
            {msg && <span className="muted" style={{ fontSize: 13, ...(/^오류/.test(msg) ? { color: 'var(--red)' } : {}) }}>{msg}</span>}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
            도달 불가/느린 VM은 한 대당 수십 초가 걸릴 수 있어, 작은 묶음으로 나눠 끝나는 대로 행을 갱신합니다(전체가 멈추지 않음). 한 대만 빠르게 보려면 행의 “테스트”를 누르세요.
          </div>

          {logLines.length > 0 && (
            <div className="card" style={{ marginTop: 12, padding: 0, overflow: 'hidden' }}>
              <div className="flex between" style={{ alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid rgba(36,48,73,.6)' }}>
                <b style={{ fontSize: 13 }}>🖥 실행 로그 <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>({logLines.length}줄 · 게스트 작업 명령/단계)</span></b>
                <div className="flex gap" style={{ alignItems: 'center' }}>
                  <button className="tab" style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={() => { copyToClipboard(logLines.map((l) => l.line).join('\n')); }}>복사</button>
                  <button className="tab" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setLogLines([])}>지우기</button>
                  <button className="tab" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setShowLog((v) => !v)}>{showLog ? '접기' : '펼치기'}</button>
                </div>
              </div>
              {showLog && (
                <pre ref={logRef} style={{
                  margin: 0, padding: '10px 12px', maxHeight: 320, overflow: 'auto',
                  fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12, lineHeight: 1.55,
                  background: '#0a0f1a', color: '#cbd5e1', whiteSpace: 'pre-wrap', wordBreak: 'break-all',
                }}>
                  {logLines.map((l, i) => {
                    // 16회차(반증 R15-L6): 색 갈래는 testLogTone 하나(계정 판정 건너뜀 · 안내 줄은 실패 색이 아니다)
                    const tone = testLogTone(l.line, { skip: l.skip === true });
                    const color = { hdr: '#7dd3fc', skip: '#94a3b8', info: '#93c5fd', ok: '#86efac', bad: '#fca5a5', cmd: '#fcd34d' }[tone] || '#cbd5e1';
                    return <div key={i} data-tone={tone || undefined} style={{ color, fontWeight: tone === 'hdr' || tone === 'cmd' ? 600 : 400 }}>{l.line}</div>;
                  })}
                </pre>
              )}
            </div>
          )}
          <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>
            ※ <b>로그인</b>=게스트 계정 인증(명령 실행 안 함) · <b>읽기</b>=nvidia-smi로 GPU 사용률 실제 수집. 둘 다 ✅면 수집 준비 완료입니다.
            전원 Off/Tools 미동작 VM은 테스트 불가(수집 대상에서도 자동 제외).
            {/* 16회차(반증 R15-L4): SSH 거부 기록(ssh|)을 푸는 길 · 17회차(반증 R16-M1 · W16-2): 그 기록은 확인 통함 · 판정 대기 두 갈래 — 대기는 계정이 맞는지 모른다 */}
            {' '}SSH 로 넘어가지 않는다는 VM 은 두 갈래입니다 — <b>확인 통함</b>(게스트 작업은 계정을 받아들였는데 SSH 가 거부 — 계정은 맞음): sshd 설정(허용 계정 · PAM)을 고친 뒤 방식 <b>SSH 직접</b>으로 테스트해 성공하면 기록이 풀립니다 ·
            {' '}<b>판정 대기</b>(SSH 가 거부했고 게스트 작업 확인을 아직 보내지 못함 — 계정이 맞는지 모름): 그 VM 의 계정 · 비밀번호도 확인하세요 — 다음 수집이 게스트 작업 확인 하나로 가립니다. Windows VM 은 계정 · 비밀번호를 바꿔야 풀립니다.
          </div>
        </>
      )}
    </div>
  );
}

function TestResult({ t }) {
  if (!t) return <span className="muted" style={{ fontSize: 12 }}>—</span>;
  if (t.pending) return <span className="muted" style={{ fontSize: 12 }}>테스트 중…</span>;
  // 14회차: 계정 판정으로 건너뜀(로그온하지 않음 — 실패가 아니다)
  if (t.acctSkipped === true) return <span className="badge gray" title={t.error || ''} style={{ fontSize: 11, whiteSpace: 'normal' }}>건너뜀: {t.error || '계정 판정'}</span>;
  if (t.error && !t.login) return <span className="badge red" title={t.error} style={{ fontSize: 11 }}>실패: {t.error}</span>;
  return (
    <span className="flex gap" style={{ alignItems: 'center', gap: 4, fontSize: 11 }}>
      <span className={`badge ${t.login ? 'green' : 'red'}`}>로그인 {t.login ? '✓' : '✗'}</span>
      <span className={`badge ${t.read ? 'green' : (t.login ? 'amber' : 'gray')}`}>읽기 {t.read ? '✓' : '✗'}</span>
      {t.sample && <span className="muted">{t.sample.utilNA ? 'N/A(MIG)' : `${t.sample.utilPct}%`} · {t.sample.gpus}GPU</span>}
      {/* 16회차(반증 R15-L1): 그 VM 이 보고한 IP 가 아닌 곳(또는 비밀번호 확인 없이 받아 준 서버)의 SSH 로그인 — 이 VM 의 계정 판정에 쓰지 않았다 */}
      {t.notEvidence === true && <span className="muted" title="접속한 IP 가 이 VM 이 보고한 IP 가 아니거나 서버가 비밀번호 확인 없이 받아 줘, 이 VM 의 계정 판정 · 정지 기록에는 쓰지 않았습니다">· 이 VM 판정에 쓰지 않음</span>}
      {!t.read && t.error && <span className="muted" title={t.error}>({t.error})</span>}
    </span>
  );
}

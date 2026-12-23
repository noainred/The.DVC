import React, { useEffect, useState } from 'react';
import { fetchJson } from '../api.js';
import { fmtAgo } from '../util/fmt.js';
import { Loading, ErrorBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import BoldText from '../components/boldText.jsx';
import { unitText } from './unitText.js'; // v2.611 WEB2611-09: 결측이면 단위 없이 '—'('-%' 금지)
import { authStopInfo } from './tools/storageAuthText.js'; // v2.590: 인증 실패 정지 안내(도구 공통)
import { readFailText } from './readFailText.js'; // v2.741(LEFT-11): vCenter 목록 조회 실패를 삼키지 않는다
import { gpuAcctLines, resultCounts, isAcctSkipped, isUnreadSkip, skipRowLabel, failOnlyRows, failOnlyEmptyText, resultsView, resultsCapLine, gpuAuthStopLine, sshHeldLines } from './gpuGuestAcctText.js'; // 13회차: 계정 판정 건너뜀은 실패가 아니다 · 16회차: 거르기 · 행 상한 · 정지 · SSH 거부 기록 글 · 17회차: 확인 통함 · 판정 대기 · 못 읽음

// v2.613 DEPS2613-11: 상대시각은 util/fmt.fmtAgo(relTime 코어) 하나다 — 결측 표기('없음')만 이 화면 계약.

// 선별 깔때기 한 줄 — 0으로 떨어지는 지점을 빨갛게 강조(여기서 막힘).
function Funnel({ c }) {
  if (!c) return null;
  const steps = [
    ['GPU 호스트', c.gpuHosts ?? c.passthruHosts], ['호스트 위 VM', c.vmsOnHost], ['GPU 할당 VM', c.gpuVms ?? c.passthroughGpuVms],
    ['On+Tools', c.onTools], ['수집 대상(계정O)', c.candidates],
  ];
  let stopped = false;
  return (
    <div className="flex gap wrap" style={{ alignItems: 'center', fontSize: 12, margin: '4px 0' }}>
      {steps.map(([label, n], i) => {
        const isStop = !stopped && (n === 0);
        if (isStop) stopped = true;
        const dim = stopped && n !== 0 && i > 0;
        return (
          <React.Fragment key={label}>
            {i > 0 && <span className="muted">→</span>}
            <span className={`badge ${isStop ? 'red' : (n > 0 ? 'green' : 'gray')}`} style={{ opacity: dim ? 0.4 : 1 }} title={label}>
              {label} <b>{n ?? '-'}</b>
            </span>
          </React.Fragment>
        );
      })}
    </div>
  );
}

// 클릭하면 정렬되는 테이블 헤더(오름/내림 토글 + 방향 화살표).
function SortTh({ k, sort, onSort, children }) {
  const active = sort.key === k;
  return (
    <th style={{ cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }} onClick={() => onSort(k)} title="클릭하여 정렬(다시 클릭 시 방향 전환)">
      {children}<span style={{ marginLeft: 4, opacity: active ? 1 : 0.25, fontSize: 10 }}>{active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
    </th>
  );
}

function VcDiag({ d, failOnly, coolMin = null, cap = null }) {
  const stageOk = d.stage === '완료';
  const all = d.results || [];
  const [sort, setSort] = useState({ key: '', dir: 'asc' }); // 헤더 클릭 정렬(빈 key=원래 순서)
  const { fail: failN, skip: skipN, unread: unreadN } = resultCounts(all); // 13회차: 계정 판정으로 건너뛴 행은 실패 수에 넣지 않는다 · 17회차(W16-5): 정지 기록 못 읽음은 따로
  // 16회차(반증 W14-6): 결과 표가 행 상한(API resultsCap)에 닿았으면 '그 VM 행에 있습니다' 라고 단정하지 않고 잘렸다는 사실을 말한다
  const view = resultsView(d, { cap });
  const acctLines = gpuAcctLines(d, view);
  const capLine = resultsCapLine(view);
  const stopLine = gpuAuthStopLine(d, { coolMin });   // 16회차(반증 R15-L3): VM별 테스트도 계정 판정을 따른다(식힘 안 건너뜀)
  // 16회차(반증 R15-L4): SSH 거부 기록(ssh|)을 푸는 길 · 17회차(반증 R16-M1 · W16-2): 확인 통함(계정은 맞음)과 판정 대기(계정이 맞는지 모름)를 따로 · 방식에 맞게
  const heldLines = sshHeldLines(all, { pendingVms: d.sshPendingVms });
  const vcStop = authStopInfo(d.authStopped, { what: '이 vCenter', manual: '설정 › vCenter 의 연결 테스트' });
  const hasOsAcct = all.some((r) => r.os || r.account); // 구버전 agent는 OS/계정이 없을 수 있음
  const sortVal = (r, key) => {
    switch (key) {
      case 'vm': return String(r.vm || '').toLowerCase();
      case 'host': return String(r.host || '').toLowerCase();
      case 'os': return String(r.os || '').toLowerCase();
      case 'result': return r.ok ? (r.util == null ? -0.5 : Number(r.util)) : -1; // 성공=사용률순 · 실패=-1(한데 모임)
      default: return '';
    }
  };
  const toggleSort = (key) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  // 16회차(반증 W14-5): '실패한 VM만' 은 머리 표지(resultCounts)와 같은 판정 — 계정 판정으로 건너뛴 행은 실패가 아니라 뺀다
  const failView = failOnly ? failOnlyRows(all) : null;
  let results = failView ? failView.rows : all.slice();
  if (sort.key) {
    const dir = sort.dir === 'desc' ? -1 : 1;
    results = [...results].sort((a, b) => {
      const av = sortVal(a, sort.key), bv = sortVal(b, sort.key);
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return String(a.vm || '').localeCompare(String(b.vm || '')); // 동률은 이름순(안정)
    });
  }
  return (
    <div className="card" style={{ padding: 12, marginTop: 8, borderLeft: `3px solid ${stageOk ? 'var(--green)' : 'var(--amber,#f59e0b)'}` }}>
      <div className="flex between wrap" style={{ alignItems: 'center', gap: 8 }}>
        <div><b>{d.vcId}</b> <span className={`badge ${stageOk ? 'green' : 'amber'}`} style={{ marginLeft: 6 }}>{d.stage || '?'}</span>
          {d.collected != null && <span className="muted" style={{ marginLeft: 6, fontSize: 12 }}>수집 {d.collected}개</span>}
          {failN > 0 && <span className="badge red" style={{ marginLeft: 6 }} title={capLine ? '표에 실린 행 기준' : undefined}>실패 {failN}</span>}
          {skipN > 0 && <span className="badge amber" style={{ marginLeft: 6 }} title={`계정 판정으로 로그온하지 않은 VM(실패가 아닙니다)${capLine ? ' · 표에 실린 행 기준' : ''}`}>건너뜀 {skipN}</span>}
          {unreadN > 0 && <span className="badge gray" style={{ marginLeft: 6 }} title={`정지 기록 파일을 읽지 못해 시도하지 않은 VM(인증 실패가 아닙니다 — 다음 수집이 다시 봅니다)${capLine ? ' · 표에 실린 행 기준' : ''}`}>기록 못 읽음 {unreadN}</span>}</div>
        <span className="muted" style={{ fontSize: 11 }}>{fmtAgo(d.at, { dash: '없음' })}</span>
      </div>
      <Funnel c={d.counts} />
      {/* v2.590: vCenter 계정이 인증 실패로 멈췄으면 그 사실을 먼저 말한다(오류 한 줄로 두면 '왜 매번 실패하나' 로 읽힌다). */}
      {vcStop && <div style={{ marginTop: 4, fontSize: 12, color: 'var(--red)', lineHeight: 1.6 }}><BoldText text={vcStop.text} /></div>}
      {!vcStop && d.error && <div className="badge red" style={{ marginTop: 4, whiteSpace: 'normal' }}>오류: {d.error}</div>}
      {acctLines.map((t) => (
        <div key={t} style={{ marginTop: 4, fontSize: 12, lineHeight: 1.6, color: 'var(--amber,#f59e0b)' }}><BoldText text={t} /></div>
      ))}
      {stopLine && (
        <div className="muted" style={{ marginTop: 4, fontSize: 12, lineHeight: 1.6 }}>
          <BoldText text={stopLine} />
        </div>
      )}
      {heldLines.map((t) => <div key={t} className="muted" data-ssh-held="" style={{ marginTop: 4, fontSize: 12, lineHeight: 1.6 }}><BoldText text={t} /></div>)}
      {capLine && <div className="muted" data-results-cap="" style={{ marginTop: 4, fontSize: 12, lineHeight: 1.6 }}><BoldText text={capLine} /></div>}
      {all.length > 0 && (
        <div className="table-wrap" style={{ maxHeight: '40vh', marginTop: 6 }}>
          <STable><thead><tr>
            <SortTh k="vm" sort={sort} onSort={toggleSort}>VM</SortTh>
            <SortTh k="host" sort={sort} onSort={toggleSort}>호스트</SortTh>
            {hasOsAcct && <SortTh k="os" sort={sort} onSort={toggleSort}>OS / 계정</SortTh>}
            <SortTh k="result" sort={sort} onSort={toggleSort}>결과</SortTh>
          </tr></thead>
            <tbody>
              {results.length === 0 && <tr><td colSpan={hasOsAcct ? 4 : 3} className="center muted" style={{ padding: 14 }}>{failView ? failOnlyEmptyText(failView, view) : '결과 없음'}</td></tr>}
              {results.map((r, i) => (
                <tr key={i}>
                  <td><b>{r.vm}</b></td>
                  <td className="muted" style={{ fontSize: 12 }}>{r.host}</td>
                  {hasOsAcct && (
                    <td style={{ fontSize: 12 }}>
                      {r.os && <span className={`badge ${r.os === 'Windows' ? 'blue' : 'gray'}`} style={{ marginRight: 4 }}>{r.os}</span>}
                      <span className="muted">{r.account || '—'}</span>
                    </td>
                  )}
                  <td style={{ fontSize: 12 }}>
                    {r.ok
                      ? <span className="badge green">✓ util {r.utilNA ? 'N/A(MIG)' : r.util == null ? '—' : `${r.util}%`} · mem {unitText(r.mem, '%')} · {unitText(r.gpus, 'GPU')}</span>
                      : isAcctSkipped(r)
                        ? <span className={`badge ${isUnreadSkip(r) ? 'gray' : 'amber'}`} style={{ whiteSpace: 'normal' }}>{skipRowLabel(r)} · {r.error}</span>
                        : <span className="badge red" style={{ whiteSpace: 'normal' }}>{r.authStopped ? '인증 실패 정지 · ' : '✗ '}{r.error}</span>}
                  </td>
                </tr>
              ))}
            </tbody></STable>
        </div>
      )}
    </div>
  );
}

const STAGES = [
  ['0 인벤토리 폴링', 'Agent가 vCenter에서 호스트/VM을 가져오고 패스쓰루 GPU를 판별', '\'패스쓰루 호스트=0\' → vCenter 연결 실패(host에 https://? IP 도달?) 또는 패스쓰루 GPU 호스트 없음'],
  ['1 대상 선별', 'On + VMware Tools RUNNING + 패스쓰루 GPU 할당 + 계정 있는 VM만', '깔때기에서 0으로 떨어지는 지점이 원인(전원/Tools/계정)'],
  ['2 게스트 실행', 'vim25 게스트작업으로 nvidia-smi 실행', '\'로그인 실패\'=계정/비번 · \'command not found\'=드라이버/PATH'],
  ['3 결과 회수', 'InitiateFileTransferFromGuest URL을 vCenter실IP→ESXi IP→FQDN 순 HTTP GET', '\'ESXi IP=timeout\'=agent가 ESXi 망 도달 불가 · \'=HTTP404\'=그 호스트가 파일 안 줌'],
  ['4 파싱·저장', 'CSV 파싱 → 게스트 오버레이', '결과 비어있음=nvidia-smi stdout 없음'],
  ['5 중앙 push', 'POST /api/central/gpu-guest-data (X-Central-Token)', '403=토큰 불일치 · 404=중앙 토큰 미설정'],
  ['6 중앙 표시', '중앙 오버레이 → GPU 인벤토리(게스트 배지)', '수신 vms>0인데 화면 X = vCenter id 불일치(중앙↔agent)'],
];

/** v2.741(LEFT-11): vCenter 목록 조회 실패 문구 — 드롭다운이 줄어든 이유를 말한다(403 은 권한 문장 — readFailText 규약). */
export function vcListFailText(err) {
  return readFailText('vCenter 목록', err, { notMeaning: '진단 데이터가 있는 vCenter 만 id 로 보입니다(등록된 vCenter 가 없다는 뜻이 아닙니다)' });
}

/** 설정 → GPU 게스트 수집 진단 — 어느 단계에서 막혔는지 + 트러블슈팅 가이드. */
export default function GpuGuestDiag() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [guide, setGuide] = useState(true);
  const [vcFilter, setVcFilter] = useState('');   // '' = 전체 vCenter
  const [failOnly, setFailOnly] = useState(false); // 실패한 VM만 보기
  const [vcs, setVcs] = useState([]);              // 등록된 전체 vCenter(표시 순서)
  // v2.741(LEFT-11): 목록 조회 실패를 삼키면 드롭다운이 진단 데이터에 있는 id 만으로 조용히 줄었다(이름 대신 id · 순서 상실) — 실패를 들고 말한다.
  const [vcsErr, setVcsErr] = useState(null);
  const load = () => fetchJson('/admin/gpu-guest/diag').then((d) => { setData(d); setError(null); }).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    fetchJson('/vcenters').then((d) => { setVcs(Array.isArray(d) ? d : (d?.vcenters || [])); setVcsErr(null); }).catch((e) => setVcsErr(e));
    const t = setInterval(load, 15_000); return () => clearInterval(t);
  }, []);
  if (error && !data) return <ErrorBox message={error} />; // 데이터 보유 중 일시 폴링 오류로 전체 화면을 갈아치우지 않음(CLAUDE.md)
  if (!data) return <Loading />;

  const rawBlocks = [];
  if (data.local && (data.local.vcenters || []).length) rawBlocks.push({ key: '_local', agent: '이 포탈(로컬 수집)', at: data.local.at, vcenters: data.local.vcenters });
  for (const a of (data.agents || [])) rawBlocks.push({ key: a.agent, agent: `Agent: ${a.agent}`, at: a.receivedAt || a.at, vcenters: a.vcenters || [], counts: a.counts });

  // 진단 데이터가 있는 vCenter(법인) id.
  const diagVcIds = new Set(rawBlocks.flatMap((b) => (b.vcenters || []).map((d) => d.vcId)).filter(Boolean));
  // 드롭다운: 등록된 '전체' vCenter(표시 순서) + 진단에만 있는 id를 뒤에 보강. 숫자가 vCenter 관리와 일치.
  const vcOptions = [];
  const seen = new Set();
  for (const v of vcs) { const id = v.id || v; if (id && !seen.has(id)) { seen.add(id); vcOptions.push({ id, name: v.name || id, hasData: diagVcIds.has(id) }); } }
  for (const id of diagVcIds) if (!seen.has(id)) { seen.add(id); vcOptions.push({ id, name: id, hasData: true }); }
  // 선택한 vCenter만 남기고, 매칭 vCenter가 없는 블록(agent)은 숨긴다.
  const blocks = vcFilter
    ? rawBlocks.map((b) => ({ ...b, vcenters: (b.vcenters || []).filter((d) => d.vcId === vcFilter) })).filter((b) => b.vcenters.length)
    : rawBlocks;

  return (
    <div style={{ maxWidth: 1100 }}>
      <div className="section-title" style={{ marginTop: 0 }}>🩺 GPU 게스트 수집 진단</div>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        패스쓰루 GPU 사용률 수집이 <b>어느 단계에서 막혔는지</b> 보여줍니다. 깔때기에서 <span className="badge red">빨간 0</span>으로
        떨어지는 지점이 원인입니다. 수집은 보통 ESXi 망에 닿는 <b>agent</b>가 수행해 중앙으로 push합니다(15초마다 자동 새로고침).
      </p>

      <div className="flex gap wrap" style={{ alignItems: 'center', marginBottom: 10 }}>
        <label className="flex gap" style={{ alignItems: 'center', fontSize: 13 }}>
          <span className="muted">vCenter(법인)</span>
          <Select className="select" value={vcFilter} onChange={(e) => setVcFilter(e.target.value)}>
            <option value="">전체 ({vcOptions.length}){diagVcIds.size !== vcOptions.length ? ` · 수집됨 ${diagVcIds.size}` : ''}</option>
            {vcOptions.map((o) => <option key={o.id} value={o.id}>{o.name}{o.hasData ? '' : ' · 데이터 없음'}</option>)}
          </Select>
        </label>
        <label className="flex gap" style={{ alignItems: 'center', fontSize: 13 }} title="인증/실행에 실패한 VM만 표시(건너뛴 VM — 계정 판정 · 정지 기록 못 읽음 — 은 실패가 아니라 뺍니다)">
          <input type="checkbox" checked={failOnly} onChange={(e) => setFailOnly(e.target.checked)} /> 실패한 VM만
        </label>
        {vcFilter && <button className="tab" style={{ padding: '4px 10px' }} onClick={() => setVcFilter('')}>필터 해제</button>}
      </div>
      {vcsErr && <div className="muted" data-read-fail="" style={{ fontSize: 12, marginTop: -4, marginBottom: 10, color: 'var(--amber)', whiteSpace: 'normal' }}>{vcListFailText(vcsErr)}</div>}

      {blocks.length === 0
        ? <div className="card" style={{ padding: 16 }}><span className="muted">{vcFilter
          ? `'${vcFilter}'의 GPU 게스트 수집 진단 데이터가 아직 없습니다 — 이 vCenter를 담당하는 agent가 GPU 게스트 수집을 한 주기 돌려 push해야 표시됩니다(설정 › GPU 게스트 수집에서 이 법인 사용 + agent CENTRAL_URL/TOKEN 확인).`
          : '아직 진단 데이터가 없습니다. agent에서 GPU 게스트 수집이 한 주기 돌고 push되면 표시됩니다(설정 › GPU 게스트 수집 사용 + agent의 CENTRAL_URL/TOKEN 확인).'}</span></div>
        : blocks.map((b) => (
          <div key={b.key} className="card" style={{ padding: 14, marginBottom: 12 }}>
            <div className="flex between" style={{ alignItems: 'center' }}>
              <b style={{ fontSize: 14 }}>{b.agent}</b>
              <span className="muted" style={{ fontSize: 11 }}>{b.counts ? `수신 호스트 ${b.counts.hosts ?? '-'} · VM ${b.counts.vms ?? '-'} · ` : ''}{fmtAgo(b.at, { dash: '없음' })}</span>
            </div>
            {(b.vcenters || []).length === 0
              ? <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>수집 대상 vCenter 없음(설정 확인).</div>
              : b.vcenters.map((d, i) => <VcDiag key={d.vcId || i} d={d} failOnly={failOnly} coolMin={data.coolMin ?? null} cap={data.resultsCap ?? null} />)}
          </div>
        ))}

      <div className="card" style={{ padding: 14, marginTop: 8 }}>
        <button className="logout-btn" style={{ padding: '6px 12px' }} onClick={() => setGuide((g) => !g)}>{guide ? '▼' : '▶'} 트러블슈팅 가이드 (단계별)</button>
        {guide && (
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <STable><thead><tr><th>단계</th><th>하는 일</th><th>막히면 흔한 원인/조치</th></tr></thead>
              <tbody>
                {STAGES.map(([s, w, c]) => <tr key={s}><td><b>{s}</b></td><td style={{ fontSize: 12 }}>{w}</td><td style={{ fontSize: 12 }}>{c}</td></tr>)}
              </tbody></STable>
            <div className="muted" style={{ fontSize: 12, marginTop: 10, lineHeight: 1.7 }}>
              <b>서버별 점검 명령</b><br />
              · Agent: <code>journalctl -u vmware-portal -f | grep gpu-guest</code> (선별/실행/다운로드/push)<br />
              · Agent→중앙 push 직접 테스트: <code>{'curl -s -X POST $CENTRAL_URL/api/central/gpu-guest-data -H "X-Central-Token: $TOKEN" -H "Content-Type: application/json" -d \'{"agent":"manual","hosts":[{"hostId":"OC2:host-test","utilPct":50}],"vms":[]}\' -w "\\nHTTP %{http_code}\\n"'}</code> → HTTP 200 기대<br />
              · 중앙 수신: <code>journalctl -u vmware-portal -f | grep gpu-guest-data</code><br />
              · 게스트 VM: <code>nvidia-smi --query-gpu=utilization.gpu,memory.total --format=csv,noheader,nounits</code> · <code>systemctl is-active vmtoolsd</code><br />
              ※ <b>핵심</b>: 중앙↔agent의 vCenter <b>id가 동일</b>해야 수집값이 화면에 매칭됩니다.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

import Select from '../components/Select.jsx';
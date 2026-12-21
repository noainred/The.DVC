import React, { useState } from 'react';
import { fetchJson, postJson, delJson } from '../api.js';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { when } from './perfMonitorText.js';
import { requireChanged } from './changeResult.js';   // 실패 본문을 성공으로 읽지 않는다(v2.732 B5-03 규약)
import { unitText } from './unitText.js';
import LocalCollectorCard from './LocalCollectorCard.jsx';   // R3-B 로컬 수집 프로세스
import { pctText, cpuBadge, threadLine, threadHint, reasonText, runningText, autoRuleText, profileHeadline, governorLine } from './perfCpuText.js';

/**
 * 설정 › 서버 성능 측정 › CPU(설계 docs/design/cpu-stability R1 — 사용자 신고 'node 한 프로세스 CPU 가 높다', 2026-12-16).
 *  · 30초 창 프로세스 · 스레드별 CPU 추이(한 코어 = 100%)
 *  · 메인 스레드 CPU 프로파일 — 직접 채취(5~60초) · 자동 채취 기록 · 요약(시작한 기능 · 모듈 · 함수)
 * 판정 · 문구는 perfCpuText.js(테스트 고정).
 */
const SECONDS = [10, 20, 30, 60];
const LABEL = { cpuPct: '프로세스 합', mainPct: '메인 스레드', libuvPct: 'libuv', otherPct: '그 밖(V8 · GC · 워커)' };

function TopTable({ title, rows, note }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontWeight: 700, margin: '10px 0 4px' }}>{title}</div>
      {note && <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>{note}</div>}
      {rows?.length ? (
        <STable className="table" minWidth={280}>
          <thead><tr><th>이름</th><th>시간</th><th>바쁨 대비</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.name}>
              <td style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{r.name}{r.leaf && r.leaf !== r.name ? <div className="muted" style={{ fontSize: 11 }}>가장 안쪽 {r.leaf}</div> : null}</td>
              <td data-sort={r.ms} style={{ whiteSpace: 'nowrap' }}>{r.ms.toLocaleString()}ms</td>
              <td data-sort={r.pct ?? ''}>{pctText(r.pct)}</td>
            </tr>
          ))}</tbody>
        </STable>
      ) : <div className="muted" style={{ fontSize: 12.5 }}>항목 없음</div>}
    </div>
  );
}

export default function PerfCpuTab({ d, reload }) {
  const [sec, setSec] = useState(20);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [sel, setSel] = useState(null);       // 선택한 기록 상세
  const last = d?.loop?.last || null;
  const cp = d?.cpuProfile || {};
  const gov = d?.loadGovernor || null;
  const badge = cpuBadge(last);
  const hint = threadHint(last);
  const chart = (d?.loop?.cpuWindows || []).filter((w) => w.cpuPct != null)
    .map((w) => ({ ts: w.ts, cpuPct: w.cpuPct, mainPct: w.mainPct, libuvPct: w.libuvPct, otherPct: w.otherPct }));

  const start = async () => {
    setBusy('start'); setMsg(null);
    try {
      const r = await postJson('/admin/perf/cpu/profile', { seconds: sec });
      setMsg({ ok: true, text: `채취를 시작했습니다(${r.seconds}초) — 끝나면 아래 기록에 들어갑니다.` });
      reload();
    } catch (e) { setMsg({ ok: false, text: e.message || String(e) }); } finally { setBusy(''); }
  };
  const open = async (id) => {
    if (sel?.id === id) { setSel(null); return; }
    setBusy(`open:${id}`); setMsg(null);
    try { const r = await fetchJson(`/admin/perf/cpu/profiles/${encodeURIComponent(id)}`); setSel(r.item); }
    catch (e) { setMsg({ ok: false, text: e.message || String(e) }); } finally { setBusy(''); }
  };
  const clear = async () => {
    setBusy('clear'); setMsg(null);
    try { const r = requireChanged(await delJson('/admin/perf/cpu/profiles')); setSel(null); setMsg({ ok: true, text: `기록 ${r.removed ?? 0}건을 지웠습니다.` }); reload(); }
    catch (e) { setMsg({ ok: false, text: e.message || String(e) }); } finally { setBusy(''); }
  };

  return (<>
    <div className="card" style={{ padding: 14, marginBottom: 12 }}>
      <div className="flex gap wrap" style={{ alignItems: 'center', marginBottom: 6 }}>
        <div style={{ fontWeight: 700 }}>CPU 사용률 추이</div>
        <span className={`badge ${badge.color}`}>{badge.label}</span>
        <span className="muted" style={{ fontSize: 12 }}>최근 창 프로세스 합 {pctText(last?.cpuPct)}(사용자 {pctText(last?.cpuUserPct)} · 시스템 {pctText(last?.cpuSysPct)})</span>
      </div>
      <div style={{ fontSize: 12.5, marginBottom: 4 }}>{threadLine(last)}</div>
      {hint && <div style={{ fontSize: 12.5, marginBottom: 8, color: 'var(--amber)' }}>{hint}</div>}
      {chart.length > 1 ? (
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={chart}>
            <CartesianGrid stroke="rgba(148,163,184,.15)" />
            <XAxis dataKey="ts" tick={{ fontSize: 11 }} tickFormatter={(t) => new Date(t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} />
            <YAxis tick={{ fontSize: 11 }} unit="%" />
            <Tooltip labelFormatter={(t) => when(t)} formatter={(v, n) => [pctText(v), LABEL[n] || n]}
              contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }} />
            <Legend formatter={(n) => LABEL[n] || n} wrapperStyle={{ fontSize: 11.5 }} />
            <Line type="monotone" dataKey="cpuPct" stroke="#f87171" dot={false} strokeWidth={1.6} connectNulls={false} />
            <Line type="monotone" dataKey="mainPct" stroke="#60a5fa" dot={false} strokeWidth={1.3} connectNulls={false} />
            <Line type="monotone" dataKey="libuvPct" stroke="#a78bfa" dot={false} strokeWidth={1} connectNulls={false} />
            <Line type="monotone" dataKey="otherPct" stroke="#34d399" dot={false} strokeWidth={1} connectNulls={false} />
          </LineChart>
        </ResponsiveContainer>
      ) : <div className="muted" style={{ fontSize: 12.5 }}>표시할 창이 아직 없습니다 — 30초마다 한 점이 쌓입니다(재시작하면 처음부터).</div>}
      <div className="muted" style={{ fontSize: 11.5, marginTop: 6, lineHeight: 1.6 }}>
        모든 값은 <b>한 코어 = 100%</b> 기준입니다(코어가 여럿이면 프로세스 합은 100% 를 넘을 수 있습니다). JS 코드는 메인 스레드 하나에서만 돌므로
        <b> 메인 스레드가 100% 에 가까우면</b> 코어가 남아 있어도 화면 · 수집이 함께 느려집니다. 스레드별 값은 리눅스에서만 나옵니다.
      </div>
    </div>

    <LocalCollectorCard />

    <div className="card" style={{ padding: 14, marginBottom: 12 }}>
      <div className="flex gap wrap" style={{ alignItems: 'center', marginBottom: 6 }}>
        <div style={{ fontWeight: 700 }}>과부하 보호</div>
        <span className={`badge ${gov?.state === 'overload' ? 'red' : gov?.state === 'busy' ? 'amber' : 'green'}`}>{gov?.state === 'overload' ? '과부하' : gov?.state === 'busy' ? '바쁨' : '정상'}</span>
      </div>
      <div style={{ fontSize: 12.5, marginBottom: 6 }}>{governorLine(gov)}</div>
      <div className="muted" style={{ fontSize: 11.5, marginBottom: 8, lineHeight: 1.6 }}>
        과부하일 때 <b>이력 · 추이를 쌓는 폴러만</b> 이번 차례를 잠깐 미룹니다. 연속으로 미룬 시간이 주기의 2배(최대 10분)를 넘으면 그대로 실행합니다 —
        멈추지는 않고 늦어질 뿐이며, 그동안 그 화면의 값은 '오래됨' 으로 보입니다. vCenter 수집 · 엣지 통신 · 알람 · 장비 상태 · 백업 · 메일은 미루지 않습니다.
      </div>
      {(gov?.pollers || []).length ? (
        <STable className="table" minWidth={560}>
          <thead><tr><th>폴러</th><th>미룬 횟수</th><th>시한으로 실행</th><th>마지막으로 미룬 때</th><th>지금</th></tr></thead>
          <tbody>{gov.pollers.map((p) => (
            <tr key={p.name}>
              <td style={{ overflowWrap: 'anywhere' }}>{p.name}</td>
              <td data-sort={p.deferred}>{p.deferred}</td>
              <td data-sort={p.forced}>{p.forced}</td>
              <td data-sort={p.lastDeferAt ?? ''}>{p.lastDeferAt ? when(p.lastDeferAt) : '—'}</td>
              <td>{p.deferringSince ? '미루는 중' : '—'}</td>
            </tr>
          ))}</tbody>
        </STable>
      ) : <div className="muted" style={{ fontSize: 12.5 }}>아직 미루기에 동의한 폴러의 차례가 오지 않았습니다.</div>}
    </div>

    <div className="card" style={{ padding: 14 }}>
      <div className="flex gap wrap" style={{ alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
        <div style={{ fontWeight: 700 }}>CPU 프로파일(메인 스레드)</div>
        <span className="muted" style={{ fontSize: 12 }}>기록 {cp.count ?? 0}건</span>
        <div className="flex gap wrap" style={{ marginLeft: 'auto', alignItems: 'center', flexWrap: 'wrap' }}>
          <Select sort={false} className="select" style={{ width: 90 }} value={sec} onChange={(e) => setSec(Number(e.target.value))}>
            {SECONDS.map((n) => <option key={n} value={n}>{n}초</option>)}
          </Select>
          <button className="tab" style={{ padding: '5px 12px' }} disabled={busy !== '' || !!cp.running} onClick={start}>
            {cp.running ? '채취 중…' : busy === 'start' ? '시작 중…' : '지금 채취'}
          </button>
          <button className="tab" style={{ padding: '5px 12px' }} disabled={busy !== '' || !(cp.count > 0)} onClick={clear}>기록 비우기</button>
        </div>
      </div>
      {cp.running && <div style={{ fontSize: 12.5, marginBottom: 6, color: 'var(--amber)' }}>{runningText(cp)}</div>}
      {cp.lastError && <div style={{ fontSize: 12.5, marginBottom: 6, color: 'var(--red)', overflowWrap: 'anywhere' }}>마지막 채취 실패({when(cp.lastError.at)}): {cp.lastError.error}</div>}
      {msg && <div style={{ fontSize: 12.5, marginBottom: 6, color: msg.ok ? 'var(--green)' : 'var(--red)', overflowWrap: 'anywhere' }}>{msg.text}</div>}
      <div className="muted" style={{ fontSize: 12, marginBottom: 8, lineHeight: 1.6 }}>
        {autoRuleText(cp.auto)}
        <br />채취는 별도 워커 스레드가 메인 스레드를 1ms 간격으로 표본 추출합니다(네트워크 포트를 열지 않습니다). 요약만 남기고 원본은 보관하지 않습니다.
        <b> 시작한 기능</b>은 각 표본의 호출 스택에서 가장 바깥의 포탈 코드(폴러 · 라우트)이고, <b>모듈 · 함수</b>는 그 순간 실제로 돌던 곳입니다.
      </div>
      {(cp.items || []).length ? (
        <STable className="table" minWidth={640}>
          <thead><tr><th>시각</th><th>사유</th><th>길이</th><th>메인 바쁨</th><th>GC</th><th>가장 많이 쓴 기능 · 가장 뜨거운 함수</th></tr></thead>
          <tbody>{cp.items.map((x) => (
            <tr key={x.id} onClick={() => open(x.id)} style={{ cursor: 'pointer', background: sel?.id === x.id ? 'rgba(96,165,250,.12)' : undefined }}>
              <td data-sort={x.at}>{when(x.at)}</td>
              <td>{reasonText(x.reason)}{x.by ? <span className="muted"> · {x.by}</span> : null}{x.trigger ? <div className="muted" style={{ fontSize: 11 }}>{x.trigger.metric === 'main' ? '메인' : '이용률'} {pctText(x.trigger.busyPct)}</div> : null}</td>
              <td data-sort={x.seconds}>{x.seconds}초</td>
              <td data-sort={x.busyPct ?? ''}>{pctText(x.busyPct)}</td>
              <td data-sort={x.gcPct ?? ''}>{pctText(x.gcPct)}</td>
              <td style={{ overflowWrap: 'anywhere' }} data-sort={x.topOwner?.pct ?? ''}>
                {x.topOwner ? `${x.topOwner.name} ${pctText(x.topOwner.pct)}` : '—'}
                {x.topFunction ? <div className="muted" style={{ fontSize: 11 }}>{x.topFunction.name} {pctText(x.topFunction.pct)}</div> : null}
              </td>
            </tr>
          ))}</tbody>
        </STable>
      ) : <div className="muted" style={{ fontSize: 12.5 }}>기록이 없습니다 — '지금 채취' 를 누르거나 자동 채취 조건을 기다리세요.</div>}
      {busy.startsWith('open:') && <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>불러오는 중…</div>}
      {sel && (
        <div style={{ marginTop: 10, minWidth: 0 }}>
          <div style={{ fontWeight: 700 }}>{when(sel.at)} · {reasonText(sel.reason)} {sel.seconds}초 — {profileHeadline(sel)}</div>
          <div className="muted" style={{ fontSize: 11.5 }}>그때 프로세스 합 {pctText(sel.cpu?.cpuPct)}(메인 {pctText(sel.cpu?.mainPct)} · libuv {pctText(sel.cpu?.libuvPct)} · 그 밖 {pctText(sel.cpu?.otherPct)}) · 표본 {unitText(sel.samples, '개', { fmt: (n) => Number(n).toLocaleString() })} · 벽시계 {unitText(sel.wallMs, 'ms', { fmt: (n) => Number(n).toLocaleString() })} · 바쁜 시간 {unitText(sel.busyMs, 'ms', { fmt: (n) => Number(n).toLocaleString() })} · (program) {pctText(sel.programPct)}</div>
          <TopTable title="시작한 기능(가장 바깥 포탈 코드 — 요청은 그 라우트)" rows={sel.owners} note="이 기능이 시작한 작업이 쓴 시간의 합입니다(그 아래 라이브러리 · Node 내부 포함)." />
          {Array.isArray(sel.callers) && <TopTable title="포탈 함수(가장 안쪽 — 그 아래 포함)" rows={sel.callers} note="그 순간 돌던 일을 부른 가장 가까운 포탈 함수입니다(이름 · 파일 · 그 함수가 시작하는 줄). SQL · 압축 · JSON 해석처럼 Node 내부에서 쓴 시간이 여기서는 그것을 부른 함수로 잡힙니다." />}
          <TopTable title="모듈(자기 시간)" rows={sel.modules} />
          <TopTable title="함수(자기 시간)" rows={sel.functions} />
        </div>
      )}
    </div>
  </>);
}

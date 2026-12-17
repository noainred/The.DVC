import React, { useEffect, useRef, useState } from 'react';
import { fetchJson, putJson, postJson, getCurrentUser } from '../api.js';
import { Loading, ErrorBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import { unreadMarkOf, saveLockedByUnread } from './settingsUnread.js';
import { SettingsUnreadBanner } from './SettingsUnreadBanner.jsx';
import { requireChanged } from './changeResult.js';   // 실패 본문({ok:false})을 성공으로 읽지 않는다
import {
  intText, pctText, memText, durText, agoText, workerState, phaseText, targetStatus, headBadge, headDesc, summaryCards, notices, countChoices, restartText,
  writeLock, enableConfirm, DISABLE_CONFIRM,
} from './collectWorkerText.js';

/**
 * 설정 › 수집 주기·임계 › 수집 작업자(설계 docs/design/multi-process 1단계 · 시안 ① 켜짐 ② 꺼짐 ③ 상태 ④ 400px).
 * vCenter · VM 수집을 포탈이 띄우는 작업자 프로세스로 넘긴다. 조회는 가볍다(메모리 상태 + 스냅샷 세기) — 켜져 있을 때만 15초마다 다시 읽는다.
 * 쓰기(켜고 끄기 · 작업자 수 · 고정 · 다시 배정 · 다시 시도)는 설정 소유자 등급만 — 서버가 판정하고, 여기서는 버튼을 미리 잠근다.
 */
const TONE = { red: 'var(--red)', amber: 'var(--amber)', gray: 'var(--text-dim, #8a94a6)' };

export default function CollectWorkers() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [now, setNow] = useState(Date.now());
  const seq = useRef(0);

  const load = async () => {
    const my = ++seq.current;
    try {
      const d = await fetchJson('/admin/collect-workers');
      if (my !== seq.current) return;            // 늦게 온 이전 응답은 버린다
      setData(d); setError(null); setNow(Date.now());
    } catch (e) { if (my === seq.current) setError(e.message || String(e)); }
  };
  useEffect(() => { load(); }, []);
  const live = !!(data?.vcenter?.enabled || data?.vcenter?.configured?.enabled);
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => { if (!document.hidden) load(); }, 15_000);
    return () => clearInterval(t);
  }, [live]);

  if (error && !data) return <ErrorBox error={error} />;
  if (!data) return <Loading />;

  const v = data.vcenter || {};
  const unread = unreadMarkOf(data);
  const lock = writeLock(getCurrentUser(), { unreadLocked: saveLockedByUnread(unread) });
  const locked = lock !== '' || busy !== '';
  const badge = headBadge(v);
  const cards = summaryCards(v, now);
  const notes = notices(v, now);
  const choices = countChoices(v);
  const workerNames = (v.workers || []).map((w) => w.name);

  const act = async (key, fn, okText) => {
    setBusy(key); setMsg(null);
    try {
      const r = requireChanged(await fn());
      if (r?.vcenter) { seq.current += 1; setData((d) => ({ ...d, vcenter: r.vcenter })); setNow(Date.now()); }
      setMsg({ ok: true, text: okText });
    } catch (e) { setMsg({ ok: false, text: e.message || String(e) }); await load(); } finally { setBusy(''); }
  };
  const turnOn = () => { if (window.confirm(enableConfirm(v))) act('toggle', () => putJson('/admin/collect-workers/vcenter', { enabled: true }), '켰습니다 — 다음 수집 주기부터 vCenter 를 하나씩 넘깁니다.'); };
  const turnOff = () => { if (window.confirm(DISABLE_CONFIRM)) act('toggle', () => putJson('/admin/collect-workers/vcenter', { enabled: false }), '껐습니다 — 작업자가 끝난 뒤 이 포탈이 직접 수집합니다.'); };
  const setCount = (n) => act('count', () => putJson('/admin/collect-workers/vcenter', { count: n }), n === 0 ? '작업자 수를 자동으로 두었습니다 — 다음 주기에 맞춥니다.' : `작업자 수를 ${n}개로 정했습니다 — 다음 주기에 맞춥니다.`);
  const rebalance = () => act('rebalance', () => postJson('/admin/collect-workers/vcenter/rebalance', {}), '다음 주기에 배정을 처음부터 다시 계산합니다(고정은 지킵니다).');
  const resume = (name) => act(`resume:${name}`, () => postJson('/admin/collect-workers/vcenter/resume', { worker: name }), `${name} 을(를) 다시 띄웁니다.`);
  const pin = (id, worker) => act(`pin:${id}`, () => postJson('/admin/collect-workers/vcenter/pin', { id, worker }), worker ? `${worker} 에 고정했습니다 — 다음 주기에 옮깁니다.` : '고정을 풀었습니다.');

  return (
    <div style={{ minWidth: 0 }}>
      <SettingsUnreadBanner le={unread} what="수집 작업자 설정" save="변경" onRecheck={load} busy={busy !== ''} />
      <div className="card" style={{ padding: 14, marginBottom: 12, minWidth: 0 }}>
        <div className="flex gap wrap" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>수집 작업자</div>
          <span className={`badge ${badge.color}`} data-cw-badge={badge.color}>{badge.label}</span>
          <div className="flex gap wrap" style={{ marginLeft: 'auto', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            {v.enabled && (
              <label className="muted" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }}>작업자 수
                <Select sort={false} className="select" value={v.configured?.count ?? 0} disabled={locked} onChange={(e) => setCount(Number(e.target.value))} aria-label="작업자 수">
                  {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </Select>
              </label>
            )}
            {v.enabled && <button type="button" className="tab" style={{ padding: '5px 12px' }} disabled={locked} onClick={rebalance}>{busy === 'rebalance' ? '요청 중…' : '다시 배정'}</button>}
            {(v.enabled || v.configured?.enabled)
              ? <button type="button" className="tab" style={{ padding: '5px 12px' }} disabled={locked} onClick={turnOff}>{busy === 'toggle' ? '끄는 중…' : '끄기'}</button>
              : <button type="button" className="login-btn" disabled={locked || !!v.cannot} onClick={turnOn}>{busy === 'toggle' ? '켜는 중…' : '수집 분리 켜기'}</button>}
            <button type="button" className="tab" style={{ padding: '5px 12px' }} disabled={busy !== ''} onClick={load}>새로 고침</button>
          </div>
        </div>
        <div className="muted" style={{ fontSize: 12.5, marginTop: 6, lineHeight: 1.6 }}>{headDesc(v)}</div>
        {lock && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{lock}</div>}
        {msg && <div style={{ fontSize: 12.5, marginTop: 6, color: msg.ok ? 'var(--green)' : 'var(--red)', overflowWrap: 'anywhere' }}>{msg.text}</div>}
        {error && <div style={{ fontSize: 12.5, marginTop: 6, color: 'var(--red)', overflowWrap: 'anywhere' }}>다시 읽지 못했습니다 — 아래는 마지막으로 읽은 값입니다: {error}</div>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 12 }}>
        {cards.map((c) => (
          <div key={c.k} className="card" data-cw-card={c.k} style={{ padding: 12, minWidth: 0 }}>
            <div className="muted" style={{ fontSize: 11.5 }}>{c.label}</div>
            <div style={{ fontSize: c.value.length > 12 ? 15.5 : 19, fontWeight: 700, margin: '4px 0', overflowWrap: 'anywhere', lineHeight: 1.3 }}>{c.value}</div>
            <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.5, overflowWrap: 'anywhere' }}>{c.sub}</div>
          </div>
        ))}
      </div>

      {notes.length > 0 && (
        <div className="card" style={{ padding: 12, marginBottom: 12, minWidth: 0 }}>
          {notes.map((n, i) => (
            <div key={i} className="flex gap wrap" data-cw-note={n.tone} style={{ alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 12.5, lineHeight: 1.6, padding: '3px 0', color: TONE[n.tone] || 'inherit', overflowWrap: 'anywhere' }}>
              <span style={{ minWidth: 0, flex: '1 1 260px' }}>{n.text}</span>
              {n.tone === 'red' && n.worker && <button type="button" className="tab" style={{ flex: 'none', padding: '3px 10px' }} disabled={locked} onClick={() => resume(n.worker)}>{busy === `resume:${n.worker}` ? '요청 중…' : `${n.worker} 다시 시도`}</button>}
            </div>
          ))}
        </div>
      )}

      {v.enabled && (v.workers || []).length > 0 && (
        <div className="card" style={{ padding: 14, marginBottom: 12, minWidth: 0 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>작업자</div>
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 8, lineHeight: 1.6 }}>포탈이 띄우고 감시합니다. 죽으면 다시 띄우고, 그동안 그 작업자의 vCenter 는 ‘오래됨’ 으로 보입니다. CPU 는 한 코어 = 100% 기준 · ‘가장 긴 주기’ 는 담당 vCenter 가운데 한 번 수집에 가장 오래 걸린 것입니다.</div>
          <STable className="table" minWidth={720}>
            <thead><tr><th>작업자</th><th>상태</th><th>CPU</th><th>메모리</th><th>vCenter</th><th>VM</th><th>마지막 수집</th><th>가장 긴 주기</th><th>다시 띄움</th></tr></thead>
            <tbody>{v.workers.map((w) => {
              const st = workerState(w);
              return (
                <tr key={w.name}>
                  <td style={{ fontWeight: 600 }}>{w.name}{w.pid != null ? <div className="muted" style={{ fontWeight: 400, fontSize: 11 }}>pid {w.pid}</div> : null}</td>
                  <td data-sort={st.label}><span className={`badge ${st.color}`}>{st.label}</span></td>
                  <td data-sort={w.cpuPct ?? ''}>{pctText(w.cpuPct)}</td>
                  <td data-sort={w.rss ?? ''}>{memText(w.rss)}</td>
                  <td data-sort={w.vcenters ?? ''}>{intText(w.vcenters)}{w.kept > 0 ? <span className="muted"> · 포탈에 둠 {w.kept}</span> : null}</td>
                  <td data-sort={w.vms ?? ''}>{intText(w.vms)}{w.vmsPartial ? <span className="muted"> 이상</span> : null}</td>
                  <td data-sort={w.lastOkAt ?? ''}>{agoText(w.lastOkAt, now)}</td>
                  <td data-sort={w.maxMs ?? ''}>{durText(w.maxMs)}</td>
                  <td data-sort={w.restarts ?? ''}>{restartText(w, now)}</td>
                </tr>
              );
            })}</tbody>
          </STable>
        </div>
      )}

      {!v.enabled && Array.isArray(v.plan) && v.plan.length > 0 && (
        <div className="card" style={{ padding: 14, marginBottom: 12, minWidth: 0 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>켜면 이렇게 나눕니다</div>
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 8, lineHeight: 1.6 }}>코어 {intText(v.cores)}개 · 직접 수집 vCenter {intText(v.summary?.eligible)}곳 기준 자동 계산입니다(VM 수가 고르게). 켠 뒤에도 바꿀 수 있습니다.</div>
          <STable className="table" minWidth={520}>
            <thead><tr><th>작업자</th><th>vCenter</th><th>VM</th><th>가장 큰 vCenter</th></tr></thead>
            <tbody>{v.plan.map((p) => (
              <tr key={p.worker}>
                <td style={{ fontWeight: 600 }}>{p.worker}</td>
                <td data-sort={p.vcenters ?? ''}>{intText(p.vcenters)}</td>
                <td data-sort={p.vms ?? ''}>{intText(p.vms)}{p.vmsPartial ? <span className="muted"> 이상</span> : null}</td>
                <td style={{ overflowWrap: 'anywhere' }}>{p.biggest || '—'}</td>
              </tr>
            ))}</tbody>
          </STable>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 8, lineHeight: 1.7 }}>
            작업자 한 개의 힙 상한은 {intText(v.heapMb)} MB 입니다(넘으면 그 작업자만 다시 뜹니다). 실제 사용량은 켠 뒤 위 표에 나옵니다.
          </div>
        </div>
      )}

      {!v.enabled && (
        <div className="card" style={{ padding: 14, marginBottom: 12, minWidth: 0, fontSize: 12.5, lineHeight: 1.8 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>켜는 순서와 되돌리기</div>
          <div>1. 작업자 프로세스를 띄웁니다(이 서버 안 · 포트를 열지 않고 디스크에 쓰지 않습니다).</div>
          <div>2. vCenter 마다 작업자의 첫 수집이 성공한 것을 확인한 뒤에 넘깁니다 — 그 전에 실패한 주기는 이 포탈이 수집해 화면의 값이 끊기지 않습니다.</div>
          <div>3. 같은 vCenter 를 포탈과 작업자가 한 주기에 함께 수집하지 않습니다(인증 실패는 한 번만 시도합니다 — 계정 잠금 방지).</div>
          <div className="muted" style={{ marginTop: 6 }}>되돌리기 — ‘끄기’ 를 누르면 작업자가 끝난 뒤 이 포탈이 다시 직접 수집합니다. 작업자가 계속 죽으면 포탈이 스스로 되가져옵니다.</div>
          <div className="muted">바뀌지 않는 것 — 수집 주기 · 알람 판정 · 화면 · 권한 · 법인 엣지 위임 · 장비 인증서 승인(판정은 계속 이 포탈이 합니다).</div>
        </div>
      )}

      {(v.targets || []).length > 0 && (
        <div className="card" style={{ padding: 14, minWidth: 0 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>vCenter 배정</div>
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 8, lineHeight: 1.6 }}>
            {v.enabled ? 'VM 수가 고르게 나뉘도록 자동으로 배정합니다. 담당 작업자를 골라 고정할 수 있습니다(다음 주기에 그 vCenter 만 옮깁니다).' : '켜면 아래 vCenter 가 작업자에게 넘어갑니다. 법인 엣지가 수집하는 vCenter 는 그대로 둡니다.'}
          </div>
          <STable className="table" minWidth={760} limit={200}>
            <thead><tr><th>vCenter</th><th>상태</th><th>담당</th><th>VM</th><th>호스트</th><th>마지막으로 받은 때</th></tr></thead>
            <tbody>{v.targets.map((t) => {
              const st = targetStatus(t, { now, intervalMs: v.intervalMs });
              const movable = v.enabled && ['worker', 'probation', 'kept', 'fallback'].includes(t.phase);
              return (
                <tr key={t.id}>
                  <td data-sort={t.name} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 200 }}>{t.name}{t.place ? <div className="muted" style={{ fontSize: 11 }}>{t.place}</div> : null}</td>
                  <td data-sort={st.label} style={{ whiteSpace: 'normal', minWidth: 150 }}>
                    <span className={`badge ${st.color}`} style={{ whiteSpace: 'nowrap' }}>{st.label}</span>
                    {st.note ? <div className="muted" style={{ fontSize: 11, marginTop: 2, overflowWrap: 'anywhere', maxWidth: 280 }}>{st.note}</div> : null}
                  </td>
                  <td data-sort={phaseText(t)} style={{ whiteSpace: 'normal' }}>
                    {movable ? (
                      <>
                        <Select sort={false} className="select" style={{ minWidth: 96 }} value={t.pinned ? t.worker : ''} disabled={locked} aria-label={`${t.name} 담당 작업자`}
                          onChange={(e) => pin(t.id, e.target.value || null)}>
                          <option value="">{`자동(${t.worker || '—'})`}</option>
                          {workerNames.map((n) => <option key={n} value={n}>{`${n} 고정`}</option>)}
                        </Select>
                        {t.phase !== 'worker' && <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{phaseText(t)}</div>}
                      </>
                    ) : phaseText(t)}
                  </td>
                  <td data-sort={t.vms ?? ''}>{intText(t.vms)}</td>
                  <td data-sort={t.hosts ?? ''}>{intText(t.hosts)}</td>
                  <td data-sort={t.lastOkAt ?? ''}>{agoText(t.lastOkAt, now)}{t.lastMs != null ? <div className="muted" style={{ fontSize: 11 }}>한 번에 {durText(t.lastMs)}</div> : null}</td>
                </tr>
              );
            })}</tbody>
          </STable>
        </div>
      )}
    </div>
  );
}

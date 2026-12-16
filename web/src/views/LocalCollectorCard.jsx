import React, { useEffect, useRef, useState } from 'react';
import { fetchJson, putJson } from '../api.js';
import { STable } from '../components/STable.jsx';
import { when } from './perfMonitorText.js';
import { collectorHeadline, assignDiff, pushText, edgeNotice, canToggleAssign } from './perfCpuText.js';
import { requireChanged } from './changeResult.js';   // 실패 본문({ok:false})을 성공으로 읽지 않는다(v2.732 B5-03 규약)

/**
 * 로컬 수집 프로세스(설계 docs/design/cpu-stability R3-B, 2026-12-16) — 같은 서버의 두 번째 프로세스로 넘길 vCenter 를 고른다.
 * 무거운 GET 이 아니지만(파일 · 루프백 2초) 15초 폴링하지 않는다 — 마운트 1회 + 새로 고침 버튼(루트 CLAUDE.md 화면 규약).
 * 저장은 설정 소유자 등급만 통과한다(서버가 판정 — 403 이면 그 사유를 그대로 보인다).
 */
export default function LocalCollectorCard() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [sel, setSel] = useState(null);        // Set<id> — 편집 중 선택
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const seq = useRef(0);

  const load = async () => {
    const my = ++seq.current;
    setBusy((b) => b || 'load');
    try {
      const r = await fetchJson('/admin/local-collector');
      if (my !== seq.current) return;           // 늦게 온 이전 응답은 버린다
      setD(r); setErr('');
      setSel(new Set((r.vcenters || []).filter((v) => v.assigned).map((v) => v.id)));
    } catch (e) { if (my === seq.current) setErr(e.message || String(e)); }
    finally { if (my === seq.current) setBusy((b) => (b === 'load' ? '' : b)); }
  };
  useEffect(() => { load(); }, []);

  const save = async () => {
    setBusy('save'); setMsg(null);
    try {
      const r = requireChanged(await putJson('/admin/local-collector/vcenters', { vcenterIds: [...sel] }));
      setMsg({ ok: true, text: `저장했습니다 — 넘김 ${r.assigned?.length ?? 0}개(추가 ${r.added?.length ?? 0} · 되돌림 ${r.removed?.length ?? 0}). 수집 프로세스는 다음 주기(약 30초)부터 수집해 올립니다.` });
      await load();
    } catch (e) { setMsg({ ok: false, text: e.message || String(e) }); } finally { setBusy(''); }
  };

  const rows = d?.vcenters || [];
  const diff = d && sel ? assignDiff(rows, sel) : { added: [], removed: [] };
  const dirty = diff.added.length + diff.removed.length > 0;
  const edgeText = edgeNotice(d);   // v3.91.1: 법인 엣지면 새로 넘기기를 잠근다(서버도 거절한다 — 되돌리기만 된다)

  return (
    <div className="card" style={{ padding: 14, marginBottom: 12, minWidth: 0 }}>
      <div className="flex gap wrap" style={{ alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
        <div style={{ fontWeight: 700 }}>로컬 수집 프로세스</div>
        {d && <span className={`badge ${d.configured ? (d.probe?.ok ? 'green' : 'amber') : 'gray'}`}>{d.configured ? (d.probe?.ok ? '응답함' : '응답 없음') : (d.edge ? '엣지 — 쓸 수 없음' : '설치 안 됨')}</span>}
        <button className="tab" style={{ marginLeft: 'auto', padding: '5px 12px' }} disabled={busy !== ''} onClick={load}>{busy === 'load' ? '읽는 중…' : '새로 고침'}</button>
      </div>
      {edgeText && <div style={{ fontSize: 12.5, marginBottom: 8, lineHeight: 1.6, color: 'var(--amber)', overflowWrap: 'anywhere' }}>{edgeText}</div>}
      {!d?.edge && <div className="muted" style={{ fontSize: 11.5, marginBottom: 8, lineHeight: 1.6 }}>
        고른 vCenter 의 수집(SOAP 조회 · 파싱 · 재구성)을 <b>같은 서버의 두 번째 프로세스</b>가 맡고, 이 포탈은 그 결과를 받아 병합만 합니다 —
        수집이 무거워도 화면 · API 가 같은 스레드를 다투지 않습니다. 서버에서 <b>local-collector.sh enable</b> 로 먼저 켭니다(설치 패키지 폴더).
        넘긴 vCenter 는 수집 방식이 '현장 위임' 으로 바뀌고, 되돌리면 이 포탈이 다시 직접 수집합니다.
      </div>}
      {err && <div style={{ fontSize: 12.5, color: 'var(--red)', marginBottom: 6, overflowWrap: 'anywhere' }}>{err}</div>}
      {d && <div style={{ fontSize: 12.5, marginBottom: 6, overflowWrap: 'anywhere' }}>{collectorHeadline(d)}</div>}
      {d?.assignedError && <div style={{ fontSize: 12.5, color: 'var(--red)', marginBottom: 6, overflowWrap: 'anywhere' }}>{d.assignedError}</div>}
      {msg && <div style={{ fontSize: 12.5, marginBottom: 6, color: msg.ok ? 'var(--green)' : 'var(--red)', overflowWrap: 'anywhere' }}>{msg.text}</div>}
      {d?.configured && rows.length > 0 && (<>
        <STable className="table" minWidth={760}>
          <thead><tr><th data-nosort>넘김</th><th>vCenter</th><th>지금 수집 방식</th><th>마지막으로 받은 때</th><th>호스트</th><th>VM</th></tr></thead>
          <tbody>{rows.map((v) => (
            <tr key={v.id}>
              <td><input type="checkbox" checked={!!sel?.has(v.id)} disabled={busy !== '' || !canToggleAssign(d, v)}
                onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(v.id); else n.delete(v.id); setSel(n); }} aria-label={`${v.name} 넘김`} /></td>
              <td style={{ overflowWrap: 'anywhere' }}>{v.name}{v.enabled ? null : <span className="muted"> · 꺼짐</span>}</td>
              <td>{v.collectMode === 'site' ? (v.assigned ? '로컬 수집 프로세스' : '현장 위임(다른 엣지)') : '이 포탈이 직접'}</td>
              <td data-sort={v.pushAt ?? ''}>{pushText(v, d.agent)}{v.pushAt ? <div className="muted" style={{ fontSize: 11 }}>{when(v.pushAt)}</div> : null}</td>
              <td data-sort={v.hosts ?? ''}>{v.collectMode === 'site' && v.hosts != null ? v.hosts.toLocaleString() : '—'}</td>
              <td data-sort={v.vms ?? ''}>{v.collectMode === 'site' && v.vms != null ? v.vms.toLocaleString() : '—'}</td>
            </tr>
          ))}</tbody>
        </STable>
        <div className="flex gap wrap" style={{ alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
          <button className="login-btn" disabled={busy !== '' || !dirty} onClick={save}>{busy === 'save' ? '저장 중…' : '저장'}</button>
          {dirty && <span className="muted" style={{ fontSize: 12 }}>넘길 것 {diff.added.length}개 · 되돌릴 것 {diff.removed.length}개 — 저장 전</span>}
          {/* v3.91.1: 엣지에서는 새로 고를 수 없으므로(잠김) 이 안내를 내지 않는다 — 그 vCenter 는 위 주황 안내가 이름과 함께 말한다 */}
          {!d.edge && rows.some((v) => v.collectMode === 'site' && !v.assigned) && <span className="muted" style={{ fontSize: 12 }}>다른 엣지가 맡은 vCenter 를 고르면 그 엣지 대신 이 서버가 수집합니다(그 엣지에서 등록을 지우세요 — 두 곳이 같은 vCenter 를 보내면 공유 토큰이면 서로 덮어쓰고, 개별 토큰이면 나중 쪽이 거부됩니다).</span>}
        </div>
      </>)}
    </div>
  );
}

import { muteUntilText } from './apikeys/writeText.js';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { usePolling, fetchJson, postJson, delJson, hasRole } from '../api.js';
import { DataTable, SeverityBadge, Loading, ErrorBox, EntityDetail, Modal } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import { requireChanged } from './changeResult.js'; // v2.732 B5-08: 실패 본문을 성공으로 읽지 않는다

const ENDPOINT = { vm: '/vms', host: '/hosts', datastore: '/datastores' };
const MUTE_POLL_MS = 30_000;

/**
 * v2.732(점검 2회차 B5-08): 무시 규칙 목록 상태 → 버튼·창 문구(순수 — 테스트가 고정한다).
 * 예전에는 `muteData?.mutes || []` 라 읽기 전·조회 실패·재조회(파라미터를 바꿔 usePolling 이 data 를 비우던 것)에서
 * 버튼이 **'무시 규칙 0개'**, 창이 **'무시 규칙이 없습니다.'** 라 말했다 — 0개가 아니라 모르는 것이다.
 * kind: 'loading'(아직 못 읽음) · 'error'(읽지 못함 — 직전 목록도 없음) · 'ok'(stale=true 면 마지막 갱신 실패 · 직전 목록 표시 중).
 */
export function muteListState(muteData, loadErr) {
  const list = muteData && Array.isArray(muteData.mutes) ? muteData.mutes : null;
  if (list) return { kind: 'ok', mutes: list, stale: !!loadErr, label: `🔕 무시 규칙 ${list.length}개${loadErr ? ' (갱신 실패)' : ''}` };
  if (loadErr) return { kind: 'error', mutes: [], stale: false, label: '🔕 무시 규칙 (읽지 못함)' };
  return { kind: 'loading', mutes: [], stale: false, label: '🔕 무시 규칙 …' };
}

export default function Alarms({ filters }) {
  const { data, error, loading } = usePolling('/alarms', filters, 15_000);
  // v2.732 B5-08: 무시 규칙은 로컬 상태로 읽는다 — 다시 읽는 동안 **직전 목록을 남긴다**(usePolling 은 파라미터가 바뀌면 data 를 비워
  //   해제할 때마다 '없습니다' 로 깜빡였다). 조회 실패는 삼키지 않고(muteLoadErr) 403 이면 폴링을 멈춘다(같은 거부 반복 금지).
  const [muteData, setMuteData] = useState(null);
  const [muteLoadErr, setMuteLoadErr] = useState(null);
  const muteGen = useRef(0);
  const muteDenied = useRef(false);
  const loadMutes = useCallback(() => {
    if (muteDenied.current) return Promise.resolve();
    const g = ++muteGen.current;
    return fetchJson('/alarm-mutes')
      .then((r) => { if (g === muteGen.current) { setMuteData(r); setMuteLoadErr(null); } })
      .catch((e) => { if (g === muteGen.current) { if (e?.status === 403) muteDenied.current = true; setMuteLoadErr(e); } });
  }, []);
  useEffect(() => {
    loadMutes();
    const t = setInterval(loadMutes, MUTE_POLL_MS);
    return () => { clearInterval(t); muteGen.current += 1; };
  }, [loadMutes]);
  const [detail, setDetail] = useState(null);
  const [muteFor, setMuteFor] = useState(null);  // alarm being muted
  const [showMutes, setShowMutes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [muteErr, setMuteErr] = useState(null);
  // 알람 무시(뮤트)는 서버가 admin/operator만 허용 — viewer에게 버튼을 숨겨 403 체험 방지.
  const canManage = hasRole('admin', 'operator'); // v2.613 WEB2613-01: 역할은 App 이 채운 현재 사용자 객체에서 읽는다(화면이 /auth/me 를 다시 부르지 않는다).

  const openEntity = async (a) => {
    const ep = ENDPOINT[a.entityType];
    if (!ep) return;
    try {
      // 서버 검색 파라미터는 q(이름 부분일치) — name은 무시되어 앞 100개만 받아와
      // 엉뚱한 첫 항목이 열리던 문제 수정. 정확 일치를 우선 선택하고, 없으면 열지 않는다.
      const res = await fetchJson(ep, { vcenterId: a.vcenterId, q: a.entity, limit: 100 });
      const item = (res.items || []).find((x) => x.name === a.entity) || (res.items || [])[0];
      if (item) setDetail({ type: a.entityType, item });
    } catch { /* ignore */ }
  };

  const mute = async (scope) => {
    setBusy(true); setMuteErr(null);
    try {
      requireChanged(await postJson('/alarm-mutes', { message: muteFor.message, entityType: muteFor.entityType, vcenterId: muteFor.vcenterId, scope }));
      setMuteFor(null);
      loadMutes(); // 등록한 규칙이 다음 폴링(최대 30초)까지 목록에서 빠져 있지 않게
    } catch (e) { setMuteErr(`무시 등록 실패: ${e.message}`); } finally { setBusy(false); }
  };

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox message={error} />;
  const rows = data?.items || [];
  const ml = muteListState(muteData, muteLoadErr);
  const mutes = ml.mutes;

  const sevRank = { critical: 3, warning: 2, info: 1 };
  const columns = [
    { key: 'severity', label: '심각도', sortValue: (a) => sevRank[a.severity] || 0, render: (a) => <SeverityBadge severity={a.severity} /> },
    { key: 'message', label: '메시지', render: (a) => <b>{a.message}</b> },
    { key: 'entityType', label: '대상유형', render: (a) => <span className="badge gray">{a.entityType}</span> },
    { key: 'entity', label: '대상', render: (a) => (ENDPOINT[a.entityType] ? <button className="cell-link" onClick={() => openEntity(a)}>{a.entity}</button> : a.entity) },
    { key: 'vcenterId', label: 'vCenter', render: (a) => <span className="muted">{a.vcenterId}</span> },
    { key: 'time', label: '발생시각', render: (a) => new Date(a.time).toLocaleString('ko-KR') },
    { key: 'act', label: '', sortable: false, render: (a) => (canManage ? <button className="tab" title="앞으로 동일한 알람 무시" onClick={() => setMuteFor(a)}>🔕 무시</button> : null) },
  ];

  return (
    <>
      {error && <div className="badge red" style={{ marginBottom: 8 }}>갱신 실패(직전 데이터 표시 중): {error}</div>}
      <div className="flex between wrap" style={{ marginBottom: 10, alignItems: 'center' }}>
        <div className="muted">
          총 <b style={{ color: 'var(--text)' }}>{data.total.toLocaleString()}</b>개 알람 · 위험 {rows.filter((a) => a.severity === 'critical').length} · 경고 {rows.filter((a) => a.severity === 'warning').length}
          {Object.keys(filters || {}).length > 0 && <span className="badge blue" style={{ marginLeft: 8 }}>필터 적용 중</span>}
        </div>
        <button className="tab" onClick={() => setShowMutes(true)}>{ml.label}</button>
      </div>
      <DataTable columns={columns} rows={rows} initialSort={{ key: 'severity', dir: 'desc' }} emptyText="활성 알람이 없습니다." />

      {detail && <EntityDetail type={detail.type} item={detail.item} onClose={() => setDetail(null)} />}

      {muteFor && (
        <Modal title="앞으로 이 알람 무시" onClose={() => setMuteFor(null)} width={480}>
          {muteErr && <div className="error-box" style={{ marginBottom: 8 }}>{muteErr}</div>}
          <div style={{ fontSize: 13, lineHeight: 1.7 }}>
            <div className="muted">대상 유형 / 메시지 패턴</div>
            <div style={{ margin: '6px 0 14px', padding: '8px 10px', background: 'rgba(12,19,34,.6)', borderRadius: 8 }}>
              <span className="badge gray">{muteFor.entityType}</span> <b>{muteFor.message.replace(/\d+/g, '#')}</b>
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>예: “{muteFor.message}”</div>
            </div>
            앞으로 이 유형의 알람을 대시보드/카운트에서 숨깁니다(숫자 무관). 적용 범위를 선택하세요.
          </div>
          <div className="flex gap" style={{ marginTop: 16, flexWrap: 'wrap' }}>
            <button className="login-btn" style={{ flex: 'none', padding: '10px 16px' }} disabled={busy} onClick={() => mute('all')}>전체 vCenter에서 무시</button>
            <button className="logout-btn" style={{ padding: '10px 16px' }} disabled={busy} onClick={() => mute('vcenter')}>{muteFor.vcenterId} 에서만 무시</button>
          </div>
        </Modal>
      )}

      {showMutes && (
        <Modal title="알람 무시 규칙" onClose={() => setShowMutes(false)} width={620}>
          {muteErr && <div className="error-box" style={{ marginBottom: 8 }}>해제 실패: {muteErr}</div>}
          {ml.kind === 'error' && <ErrorBox error={muteLoadErr} />}
          {ml.stale && <div className="badge red" style={{ marginBottom: 8, whiteSpace: 'normal' }}>목록 갱신 실패 — 직전에 읽은 목록을 보여 줍니다.</div>}
          {ml.kind === 'loading' ? <div className="muted" style={{ padding: 12 }}>불러오는 중…</div>
            : ml.kind === 'error' ? null
              : mutes.length === 0 ? <div className="muted" style={{ padding: 12 }}>무시 규칙이 없습니다.</div> : (
            <div className="table-wrap">
              <STable>
                <thead><tr><th>대상유형</th><th>메시지 패턴</th><th>범위</th><th>기한</th><th className="right">해제</th></tr></thead>
                <tbody>
                  {mutes.map((m) => (
                    <tr key={m.id}>
                      <td><span className="badge gray">{m.entityType || '전체'}</span></td>
                      <td><b>{m.template}</b><div className="muted" style={{ fontSize: 11 }}>예: {m.sample}</div></td>
                      <td className="muted">{m.vcenterId || '전체'}</td>
                      <td className="muted" data-sort={m.until ?? ''}>{muteUntilText(m)}{m.viaKey ? <div style={{ fontSize: 11 }}>{m.by || '연동 키'}</div> : null}</td>
                      <td className="right">{canManage && <button className="tab" style={{ color: 'var(--red)' }} onClick={async () => { setMuteErr(null); try { requireChanged(await delJson(`/alarm-mutes/${encodeURIComponent(m.id)}`)); loadMutes(); } catch (e) { setMuteErr(e.message); } }}>해제</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </STable>
            </div>
          )}
          <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>해제하면 다음 수집 주기에 해당 알람이 다시 표시됩니다.</div>
        </Modal>
      )}
    </>
  );
}

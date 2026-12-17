import React, { useEffect, useState } from 'react';
import { fetchJson, putJson } from '../api.js';
import { ErrorBox, Loading } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { requireChanged } from './changeResult.js';
import { formOf, bodyOf, afterOptions, svcSummaryText, mailStateText, policyText } from './storageLinkMailText.js';
import { unreadMarkOf, saveLockedByUnread } from './settingsUnread.js';   // 못 읽은 동안 저장 잠금 — 판정은 공용 도우미 하나(settingsUnreadSweep112)
import { SettingsUnreadBanner } from './SettingsUnreadBanner.jsx';

/**
 * 설정 › 스토리지 수집 주기 — '생존 확인 · 끊김 메일 · 수집 실패 메일' 구역(v3.90.0 — 사용자 요청 2026-12-15
 * "수집은 10분마다, 살아있는지 여부는 1분마다, 수집/살아있는지 여부는 설정에서 지정 · 연결 끊기면 관리자에게 메일").
 *
 *  · 생존 확인은 **포탈 서비스 상태 모니터링**이 한다 — 그 설정을 읽어 보이고 그 화면으로 보낸다(값을 두 곳에서 고치게 두지 않는다).
 *  · 수집 실패가 이어질 때 메일만 여기서 읽고 쓴다(`/tools/storage/collect-mail`).
 *  · 조회 실패 · 설정 파일 못 읽음 상태로 저장 버튼을 열지 않는다(CLAUDE.md 프론트 회귀 방지).
 */
export default function StorageLinkMail() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const load = async () => {
    try { const d = await fetchJson('/tools/storage/collect-mail'); setData(d); setForm(formOf(d.settings)); setError(null); }
    catch (e) { setError(e.message); }
  };
  useEffect(() => { load(); }, []);
  if (error && !data) return <div className="card" style={{ marginTop: 14 }}><ErrorBox message={error} /></div>;
  if (!data || !form) return <div className="card" style={{ marginTop: 14 }}><Loading /></div>;
  // 서버는 읽기 오류 · 손상(확정 전) 둘 다 저장을 거절한다(storage/collectMail.js — 공용 로더 refusal) — 화면도 둘 다 잠근다.
  const unread = unreadMarkOf(data);
  const locked = saveLockedByUnread(unread, { corruptLocks: true });
  const ms = mailStateText({ ...data, settings: { ...data.settings, ...bodyOf(form) } });
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = requireChanged(await putJson('/tools/storage/collect-mail', bodyOf(form)));
      setData(r); setForm(formOf(r.settings)); setMsg('저장했습니다.');
    } catch (e) { setMsg(`저장하지 못했습니다: ${e.message}`); }
    finally { setBusy(false); }
  };
  const svc = data.svcStatus;
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>장비가 살아 있는지 · 끊김 메일</div>
      <div style={{ fontSize: 12.5, lineHeight: 1.6, minWidth: 0 }}>
        <div>{svcSummaryText(svc)}</div>
        <div className="muted" style={{ fontSize: 12 }}>
          이 확인 · 끊김 메일은 <b>포탈 서비스 상태 모니터링</b>이 엣지 포탈 · vCenter · CVP 와 함께 합니다 — 주기 · 연속 실패 횟수 · 메일은 그 설정에서 바꿉니다.
          {svc?.unknownMin != null && svc.unknownMin > 0 ? ` 엣지가 통째로 보고하지 않을 때(‘못 잼’)는 ${svc.unknownMin}분이 지나면 메일이 나갑니다.` : ''}
          {' '}끊김 메일의 받는 사람도 그 설정에서 정합니다{svc?.extraTo ? `(추가 받는 사람 ${svc.extraTo}명)` : '(비우면 메일 발송 설정의 받는 사람)'} — 아래 ‘추가 받는 사람’ 은 수집 실패 메일에만 쓰입니다.
          {' '}<a href="#/tools/svc-status/settings" style={{ color: 'var(--accent)', textDecoration: 'underline', whiteSpace: 'nowrap' }}>포탈 서비스 상태 설정 열기 →</a>
        </div>
      </div>

      <div style={{ borderTop: '1px solid var(--border)', margin: '12px 0 10px' }} />
      <div style={{ fontWeight: 600, marginBottom: 4 }}>수집 실패가 이어질 때 메일</div>
      <div className="muted" style={{ fontSize: 12, marginBottom: 8, lineHeight: 1.6 }}>
        포트는 열려 있는데 로그인 · API · 응답 해석이 실패하는 장비는 위 확인에서 ‘정상’ 입니다 — 그런 장비를 이 메일이 알립니다.
        위 확인이 ‘끊김’ 이고 그 끊김 메일이 켜져 있는 장비는 이 메일을 보내지 않습니다(같은 사건 두 통 방지). 인증 실패로 수집이 멈추면 곧바로 보냅니다.
        이 기능을 켠 뒤 처음 본 장비는 그때 상태를 기준으로 삼습니다(이미 실패하던 장비는 한 번 회복된 뒤부터 셉니다).
      </div>
      <SettingsUnreadBanner le={unread} what="스토리지 수집 실패 메일 설정" save="저장" corruptLocks onRecheck={load} busy={busy} />
      <div className="flex gap wrap" style={{ alignItems: 'center', rowGap: 8, fontSize: 12.5 }}>
        <label className="flex gap" style={{ alignItems: 'center', gap: 6 }}><input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} /> 메일 보내기</label>
        <label className="flex gap" style={{ alignItems: 'center', gap: 6 }}>
          연속
          <Select sort={false} className="select" style={{ padding: '4px 8px', fontSize: 12 }} value={String(form.after)} onChange={(e) => set('after', Number(e.target.value))} aria-label="연속 실패 횟수">
            {afterOptions(data.limits).map((n) => <option key={n} value={String(n)}>{n}회</option>)}
          </Select>
          실패하면
        </label>
        <label className="flex gap" style={{ alignItems: 'center', gap: 6 }}><input type="checkbox" checked={form.recovery} onChange={(e) => set('recovery', e.target.checked)} /> 회복되면 한 번 더</label>
        <label className="flex gap" style={{ alignItems: 'center', gap: 6 }}><input type="checkbox" checked={form.includeAdmin} onChange={(e) => set('includeAdmin', e.target.checked)} /> 관리자에게 보냄</label>
      </div>
      <div style={{ marginTop: 8 }}>
        <label htmlFor="scm-to" className="muted" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>추가 받는 사람(쉼표 · 줄바꿈으로 구분 · 최대 {data.toMax}명)</label>
        <textarea id="scm-to" className="input" rows={2} style={{ width: '100%', maxWidth: 520, boxSizing: 'border-box', fontSize: 12.5 }} value={form.to} onChange={(e) => set('to', e.target.value)} />
      </div>
      <div style={{ fontSize: 12, marginTop: 6, color: ms.tone === 'green' ? 'var(--green)' : 'var(--amber)' }}>{ms.text}</div>
      {data.info?.at && (
        <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
          마지막 확인: {new Date(data.info.at).toLocaleString('ko-KR', { hour12: false })}
          {data.info.error ? ` · 오류: ${data.info.error}` : data.info.sent ? ` · 메일 ${data.info.sent}건 보냄` : data.info.policy ? ` · 보내지 않음(${policyText(data.info.policy)})` : ''}
        </div>
      )}
      <div className="flex gap wrap" style={{ marginTop: 10, alignItems: 'center' }}>
        <button className="login-btn" style={{ flex: 'none', padding: '7px 16px' }} disabled={busy || locked || !!error} onClick={save}>{busy ? '저장 중…' : '저장'}</button>
        <button className="tab" style={{ flex: 'none', padding: '7px 14px' }} disabled={busy} onClick={load}>되돌리기</button>
        {msg && <span className="muted" style={{ fontSize: 12 }}>{msg}</span>}
      </div>
    </div>
  );
}

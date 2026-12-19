import React from 'react';
import { auditChangeRows, mergedText } from './auditEntryText.js';

/**
 * v3.111 작업 기록 설계 정렬(A1 · A6 · A18): 작업 칸 아래의 새 칸 — 사유 · 전 · 후 값(바뀐 칸만 · 비밀은 서버가 '(바뀜)' 으로만 싣는다) ·
 *   합친 기록(건수 · 첫 · 마지막 시각 · 대상 · IP) · 묶음 번호. 값이 없으면 아무것도 그리지 않는다.
 */
export default function AuditEntryExtra({ e }) {
  if (!e) return null;
  const rows = auditChangeRows(e.before, e.after);
  const merged = mergedText(e);
  // 표 칸은 줄바꿈 없음(STable)이 기본이다 — 이 칸들은 길어질 수 있어(대상 목록 · 전 · 후 값) 줄을 바꾸고 폭을 묶는다(표가 옆으로 밀리지 않게).
  return (
    <div style={{ whiteSpace: 'normal', maxWidth: 'min(560px, 80vw)', minWidth: 0 }}>
      {e.reason ? <div className="muted" style={{ fontSize: 11 }}>사유: {e.reason}</div> : null}
      {rows.length > 0 && (
        <details style={{ fontSize: 11 }}>
          <summary className="muted" style={{ cursor: 'pointer' }}>전 · 후 값 {rows.length}칸</summary>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(60px, max-content) minmax(0, 1fr) minmax(0, 1fr)', gap: '2px 8px', marginTop: 4 }}>
            <span className="muted">칸</span><span className="muted">전</span><span className="muted">후</span>
            {rows.map((r) => (
              <React.Fragment key={r.key}>
                <span style={{ minWidth: 0, wordBreak: 'break-all' }}>{r.key || '값'}</span>
                <span style={{ minWidth: 0, wordBreak: 'break-all' }} className={r.before ? '' : 'muted'}>{r.before || '—'}</span>
                <span style={{ minWidth: 0, wordBreak: 'break-all' }} className={r.after ? '' : 'muted'}>{r.after || '—'}</span>
              </React.Fragment>
            ))}
          </div>
        </details>
      )}
      {merged && (
        <details style={{ fontSize: 11 }}>
          <summary className="muted" style={{ cursor: 'pointer' }}>{merged}</summary>
          {Array.isArray(e.targets) && e.targets.length > 0 && <div className="muted" style={{ wordBreak: 'break-all' }}>대상: {e.targets.join(', ')}{e.moreTargets ? ` 외 ${e.moreTargets}가지` : ''}</div>}
          {Array.isArray(e.ips) && e.ips.length > 0 && <div className="muted">IP: {e.ips.join(', ')}</div>}
        </details>
      )}
      {e.batch ? <div className="muted" style={{ fontSize: 10 }} title="한 번의 작업(요청)이 남긴 줄은 같은 묶음 번호를 갖습니다">묶음 {e.batch}</div> : null}
    </div>
  );
}

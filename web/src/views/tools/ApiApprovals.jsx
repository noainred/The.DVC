import React from 'react';
import { useHashTab } from '../../hooks/useHashTab.js';
import { WriteInboxView } from '../apikeys/WriteInbox.jsx';
import { useWriteInbox } from '../apikeys/useWriteInbox.js';
import '../apikeys/apiKeys.css';

const TABS = ['pending', 'log'];

/**
 * 운영 작업 › 연동 요청 승인(v3.141.0 — 사용자 선택 ‘운영 작업에 새 도구’).
 *   설정 메뉴는 설정 소유자만 열 수 있어, 승인 권한이 있는 일반 관리자가 승인할 화면이 없었다. 내용은 설정 › 연동 키의 두 탭과 같은 컴포넌트다(사본 금지).
 *   판정은 서버가 한다(admin · 조회 밖 요청은 목록에 없음 · 쓰기 밖은 단추 잠금). 키 발급 · 수정은 여기 없다 — 설정 소유자의 일이다.
 */
export function ApiApprovals() {
  const [tab, setTab] = useHashTab({ base: ['tools', 'api-approvals'], valid: TABS, fallback: 'pending' });
  const { inbox, error, reload } = useWriteInbox();
  return (
    <div className="ak">
      <div className="ak-tabs">
        {[['pending', inbox ? `승인 대기 ${inbox.pending.length}` : '승인 대기'], ['log', '쓰기 기록']].map(([k, label]) => (
          <button key={k} type="button" className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      <WriteInboxView inbox={inbox} error={error} view={tab} reload={reload} />
    </div>
  );
}

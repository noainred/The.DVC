import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WriteInboxView } from './WriteInbox.jsx';
import { TOOLS } from '../specialToolsList.js';

const EMPTY = { now: 1_800_000_000_000, pending: [], log: [], today: { now: 0, approved: 0, denied: [] }, keys: null, actions: [] };
const html = (p) => renderToStaticMarkup(<WriteInboxView view="pending" reload={() => {}} inbox={null} error={null} {...p} />);

describe('연동 요청 승인 — 설정 탭과 도구가 같이 쓰는 화면', () => {
  it('못 읽었으면 오류만 — 대기 0건처럼 보이지 않는다', () => {
    const h = html({ error: new Error('서버 응답 없음') });
    expect(h).toContain('서버 응답 없음');
    expect(h).not.toContain('승인 대기</h2>');
  });
  it('읽은 뒤 새로 고침이 실패하면 오류와 앞서 읽은 목록을 함께 보인다', () => {
    const h = html({ inbox: EMPTY, error: new Error('끊김') });
    expect(h).toContain('끊김');
    expect(h).toContain('승인 대기</h2>');
  });
  it('도구 카드는 관리자에게만', () => {
    expect(TOOLS.find((t) => t.k === 'api-approvals')).toMatchObject({ adminOnly: true, label: '연동 요청 승인' });
  });
});

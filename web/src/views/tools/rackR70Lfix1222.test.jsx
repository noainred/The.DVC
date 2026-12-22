// 랙 실장도 — 2026-12-22 70회차 L 축 R70L-5 · 3 · S 축 R70S-5 의 화면 쪽 회귀(엣지 포탈 ‘중앙이 보낸 서버 등록’ · 되살리기 결과).
//   R70L-5: 실패한 적용이 앞 판의 수 · 방금 시각으로 보여 성공처럼 읽혔다.
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { edgeReceivedText, restoredText } from './bmOnboardText.js';
import { EdgeReceived } from './BmOnboardPanel.jsx';

describe('엣지 포탈 — 받은 결과', () => {
  it('실패는 실패라고 말하고, 수는 끝까지 적용한 판의 것이라고 적는다', () => {
    const v = edgeReceivedText({ at: 1000, failedAt: 5000, error: '등록부를 쓰지 못했습니다', applied: 3, rejected: 0, removed: 0 });
    expect(v).toEqual({ tone: 'bad', at: 5000, text: '마지막 적용이 끝나지 않았습니다 — 등록부를 쓰지 못했습니다', prev: '끝까지 적용한 마지막 결과: 적용 3 · 거부 0 · 지움 0' });
    expect(edgeReceivedText({ at: null, error: '수집 법인이 비어 있어', applied: null })).toMatchObject({ tone: 'bad', at: null, prev: '' });   // 한 번도 끝까지 적용한 적이 없어도 보인다(예전에는 절이 없었다)
    expect(edgeReceivedText({ at: 1000, applied: 3, rejected: 0, removed: 0 })).toEqual({ tone: 'ok', text: '적용 3 · 거부 0 · 지움 0' });
  });
  it('화면이 실패 · 앞 결과 · 남은 등록을 그린다', () => {
    const now = Date.now(); const text = (r) => renderToStaticMarkup(<EdgeReceived r={r} />).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
    const t = text({ at: now - 3 * 3600e3, failedAt: now - 60e3, error: '디스크', applied: 3, rejected: 0, removed: 0, rejects: [], left: [{ name: 'gone-1', corp: 'vcE', part: 'os' }, { name: 'gone-1', corp: 'vcE', part: 'idrac' }] });
    expect(t).toMatch(/마지막 적용이 끝나지 않았습니다 — 디스크\| · 1분 전/); expect(t).toMatch(/끝까지 적용한 마지막 결과: 적용 3 · 거부 0 · 지움 0 · 3시간 전/);
    expect(t).toMatch(/배포에서 빠졌지만 지우지 않은 등록/); expect(t.match(/gone-1/g)).toHaveLength(2); expect(t).toMatch(/OS 계정/);
    const ok = text({ at: now - 60e3, applied: 3, rejected: 0, removed: 0, rejects: [] }); expect(ok).toMatch(/적용 3 · 거부 0 · 지움 0\| · 1분 전/); expect(ok).not.toMatch(/끝까지|지우지 않은/);
    expect(renderToStaticMarkup(<EdgeReceived r={null} />)).toBe('');
  });
});

describe('되살리기 결과', () => {
  it('넣지 않은 것 · 다시 승인할 것을 말한다(없으면 이름만)', () => {
    expect(restoredText('s1', { ok: true })).toBe('되살렸습니다 — s1'); expect(restoredText('s1', { skipped: 0, inheritAsleep: 0 })).toBe('되살렸습니다 — s1');
    expect(restoredText('s1', { os: 1, skipped: 1, inheritAsleep: 1 })).toBe('되살렸습니다 — s1(이미 중앙에 등록된 1건은 넣지 않았습니다 · 계층 지정 키 · 계정으로 접속하던 1대는 서버 접속 화면에서 다시 승인해야 접속합니다)');
  });
});

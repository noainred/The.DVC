import { describe, it, expect } from 'vitest';
import { RANGE_STATE_TONE, RANGE_STATE_ORDER, rangeFlagText, rangesText, noEdgeText, lastScanText, intervalText, rangeEdgeStatusText, legacyText, filterRangeRows, edgePushLine } from './edgeRangeText.js';
import { RANGE_COMPARE_STATES } from '../../../../server/src/central/edgeIdracRanges.js';

const NOW = 10_000_000_000;
describe('법인 대역 대조 문구(v3.124)', () => {
  it('상태 키가 서버와 같다(색 · 순서 모두)', () => {
    expect(Object.keys(RANGE_STATE_TONE).sort()).toEqual(Object.keys(RANGE_COMPARE_STATES).sort());
    expect([...RANGE_STATE_ORDER].sort()).toEqual(Object.keys(RANGE_COMPARE_STATES).sort());
  });
  it('모르는 값은 0 으로 말하지 않는다', () => {
    expect(lastScanText(null, NOW)).toBe('스캔 기록 없음');
    expect(lastScanText({ at: NOW - 120_000, state: 'fail', found: null, authFailed: null }, NOW)).toBe('마지막 스캔 2분 전 · 실패');
    expect(lastScanText({ at: NOW - 120_000, state: 'auth', found: 0, authFailed: 2 }, NOW)).toBe('마지막 스캔 2분 전 · 로그인 실패 · 발견 0대 · 인증 실패 2대');
    expect([intervalText(null), intervalText(0), intervalText(21_600_000), intervalText(600_000)]).toEqual(['—', '꺼짐(수동만)', '6시간', '10분']);
    expect(legacyText({ unreadable: true, count: null })).toContain('모름');
    expect(legacyText({ count: 0, withPassword: 0 })).toBe('옛 엣지별 배정이 남은 엣지 0곳');
    expect(legacyText({ count: 3, withPassword: 2 })).toBe('옛 엣지별 배정이 남은 엣지 3곳 (계정 저장 2곳)');
    expect(rangesText([])).toBe('—');
    expect(rangesText(['a', 'b', 'c'], 2)).toBe('a, b 외 1개');
    expect(rangesText(['a', 'b'], 2, 40)).toBe('a, b 외 38개');
    for (const f of ['no-summary', 'shared-only', 'partial', 'unreadable']) expect(noEdgeText({ flags: [f] })).toBe('모름');
    expect(noEdgeText({ flags: ['stale'] })).toBe('없음');
  });
  it('표지 · 엣지 상태', () => {
    expect(rangeFlagText('stale', { lastRecvAt: NOW - 3_600_000 }, NOW)).toBe('대역 요약 낡음 · 마지막 수신 1시간 전');
    expect(rangeEdgeStatusText({ shared: true, stale: true }, NOW)).toContain('개별 토큰');
    expect(rangeEdgeStatusText({ unreadable: { code: 'EIO' }, stale: true }, NOW)).toContain('못 읽음(EIO)');
    expect(rangeEdgeStatusText({ recvAt: NOW }, NOW)).toBe('정상');
    expect(rangeEdgeStatusText({ recvAt: NOW, dropped: 3 }, NOW)).toContain('3건');
  });
  it('거르기 — 법인 이름 · 엣지 대역으로도 찾는다', () => {
    const rows = [{ state: 'target', central: { datacenterId: 'dc1', ranges: ['10.1.0.0/24'], agent: 'e1' }, edge: [] }, { state: 'edge-only', central: null, edge: [{ agent: 'e2', ranges: ['10.2.0.0/24'] }] }];
    const name = (id) => (id === 'dc1' ? '폴란드' : id);
    expect(filterRangeRows(rows, 'all', '폴란드', name)).toHaveLength(1);
    expect(filterRangeRows(rows, 'all', '10.2.', name)[0].state).toBe('edge-only');
    expect(filterRangeRows(rows, 'target', '', name)).toHaveLength(1);
  });
  it('엣지 한 줄 — 올린 때 · 중앙이 받은 판 · 실패 사유', () => {
    const ok = edgePushLine({ enabled: true, last: { ok: true, at: NOW - 60_000, gen: NOW, accepted: 0 } }, NOW);
    expect(ok.text).toContain('이 대역은 중앙에 요약으로 올라갑니다'); expect(ok.text).toContain('마지막으로 올린 때 1분 전'); expect(ok.text).toContain('중앙이 받은 판'); expect(ok.tone).toBe('');
    expect(edgePushLine({ enabled: true, last: { ok: false, at: NOW, reason: 'HTTP 503' } }, NOW)).toEqual({ tone: 'amber', text: expect.stringContaining('HTTP 503') });
    expect(edgePushLine({ enabled: false }, NOW).tone).toBe('amber');
    expect(edgePushLine({ enabled: true, last: { ok: true, at: NOW, gen: 1, unreadable: 'EIO', accepted: 0 } }, NOW).text).not.toContain('대역 0건');
  });
});

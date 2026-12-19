import { describe, it, expect } from 'vitest';
import { STATE_TONE, STATE_ORDER, recvAgo, edgeStatusText, filterRows } from './edgeVcRegistryText.js';

describe('법인 등록분 대조 문구(v3.107)', () => {
  it('상태 키는 서버 VC_COMPARE_STATES 와 같은 여덟 개(서버 시험 edgeVcCorp3108 이 서버 값과 대조)', () => {
    expect(Object.keys(STATE_TONE).sort()).toEqual(['both', 'central', 'central-only', 'conflict', 'corp', 'edge-only', 'host-diff', 'match']);
    expect([...STATE_ORDER].sort()).toEqual(Object.keys(STATE_TONE).sort());
  });
  it('받은 시각 — 모르면 0분이 아니라 받은 적 없음', () => {
    expect(recvAgo(null)).toBe('받은 적 없음');
    expect(recvAgo(0)).toBe('받은 적 없음');
    expect(recvAgo(1_000_000 - 5 * 60_000, 1_000_000)).toBe('5분 전');
  });
  it('엣지 상태 — 못 읽음이 낡음보다 먼저', () => {
    expect(edgeStatusText({ unreadable: { code: 'EIO' }, stale: true })).toMatch(/못 읽음\(EIO\)/);
    expect(edgeStatusText({ stale: true })).toMatch(/낡음/);
    expect(edgeStatusText({})).toBe('정상');
  });
  it('거르기 — 상태 · 검색(엣지 이름 · 주소 포함)', () => {
    const rows = [{ id: 'a', state: 'match', central: { name: 'A', host: 'https://a' }, edge: [{ agent: 'edge-pl', host: 'https://a' }] }, { id: 'b', state: 'edge-only', central: null, edge: [{ agent: 'edge-us' }] }];
    expect(filterRows(rows, 'all', 'PL').map((r) => r.id)).toEqual(['a']);
    expect(filterRows(rows, 'edge-only', '').map((r) => r.id)).toEqual(['b']);
    expect(filterRows(null, 'all', '')).toEqual([]);
  });
});

describe('stateLabel · edgeCountText (v3.107 반증 8 · 2)', () => {
  it('라벨은 서버 labels 한 벌을 쓰고 없으면 키', async () => {
    const { stateLabel } = await import('./edgeVcRegistryText.js');
    expect(stateLabel({ match: '일치' }, 'match')).toBe('일치');
    expect(stateLabel(undefined, 'match')).toBe('match');
    expect(stateLabel({ match: '' }, 'match')).toBe('match');
  });
  it('목록을 못 받은 엣지(count null)는 0 이 아니라 —', async () => {
    const { edgeCountText } = await import('./edgeVcRegistryText.js');
    expect(edgeCountText({ count: null })).toBe('—');
    expect(edgeCountText({})).toBe('—');
    expect(edgeCountText({ count: 0 })).toBe('0');
    expect(edgeCountText({ count: 3, truncated: 2 })).toBe('3 (+2 상한 초과)');
  });
});

describe('convertPreviewText (v3.108)', () => {
  it('바꿀 수 · 지울 비밀번호 수 · 제외 수', async () => {
    const { convertPreviewText } = await import('./edgeVcRegistryText.js');
    expect(convertPreviewText({ plan: [{}, {}], passwords: 1, skipped: [{}] })).toContain('2개를 법인 관리로 전환');
    expect(convertPreviewText({ plan: [{}, {}], passwords: 1, skipped: [{}] })).toContain('비밀번호 1개');
    expect(convertPreviewText({ plan: [], skipped: [{}] })).toContain('제외 1개');
    expect(convertPreviewText(null)).toBe('');
  });
});

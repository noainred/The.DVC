import { describe, it, expect } from 'vitest';
import { STATE_TONE, STATE_ORDER, recvAgo, edgeStatusText, filterRows, approveResultText, defaultText, switchingText } from './edgeVcRegistryText.js';

describe('법인 등록분 대조 문구(v3.107)', () => {
  it('상태 키는 서버 VC_COMPARE_STATES 와 같은 열 개(v3.109 법인에서 삭제됨 · v3.110 전환 중 · 서버 시험 edgeVcCorp3108 이 서버 값과 대조)', () => {
    expect(Object.keys(STATE_TONE).sort()).toEqual(['both', 'central', 'central-only', 'conflict', 'corp', 'corp-deleted', 'edge-only', 'host-diff', 'match', 'switching']);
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

  it('승인 결과 · 기본값 문구(v3.109)', () => {
    expect(approveResultText({ added: [{ id: 'a' }], skipped: [{ id: 'b' }], dcFailed: [] })).toBe('1개를 법인 관리 항목으로 등록했습니다(비밀번호 없음) · 제외 1개.');
    expect(approveResultText({ added: [], skipped: [] })).toBe('승인된 항목이 없습니다.');
    expect(defaultText(null)).toBe('없음 — 새 vCenter 는 승인 대기');
    expect(defaultText({ auto: true, region: '유럽', datacenterId: 'corp-pl' }, [{ id: 'CORP-PL', name: '폴란드' }])).toBe('자동 · 지역 유럽 · 법인 폴란드');
    expect(defaultText({ auto: false, region: '', datacenterId: '' }, [])).toBe('승인 대기 · 지역 —');
  });

  it('전환 중 문구(v3.110) — 모르는 수는 —', () => {
    const now = Date.UTC(2026, 11, 19, 12);
    expect(switchingText({ agent: 'edge-kr', since: now - 3 * 60_000, central: { vms: 10, hosts: null } }, now)).toBe('edge-kr · 3분 전 시작 · 시작 때 중앙 VM 10 · 호스트 —');
    expect(switchingText({ agent: 'e', since: now, central: { vms: 1, hosts: 1 }, lastCheck: { reason: 'VM 수 차이가 큽니다' } }, now)).toBe('e · 방금 시작 · 시작 때 중앙 VM 1 · 호스트 1 — 마지막 확인: VM 수 차이가 큽니다');
    expect(switchingText(null)).toBe('');
  });
});

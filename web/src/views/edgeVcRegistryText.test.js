import { describe, it, expect } from 'vitest';
import { STATE_TONE, STATE_ORDER, recvAgo, edgeStatusText, filterRows, approveResultText, defaultText, flagText, countsText, FLAG_TEXT } from './edgeVcRegistryText.js';

describe('법인 등록분 대조 문구(v3.107)', () => {
  it('상태 키는 서버 VC_COMPARE_STATES 와 같은 열한 개(v3.111 승인 대기 — 개별 토큰 필요 · 서버 시험 edgeVcAlign3111 이 서버 값과 대조)', () => {
    expect(Object.keys(STATE_TONE).sort()).toEqual(['both', 'central', 'central-only', 'conflict', 'corp', 'corp-deleted', 'edge-only', 'host-diff', 'match', 'need-token', 'switching']);
    expect([...STATE_ORDER].sort()).toEqual(Object.keys(STATE_TONE).sort());
  });
  it('받은 시각 — 모르면 0분이 아니라 받은 적 없음', () => {
    expect(recvAgo(null)).toBe('받은 적 없음');
    expect(recvAgo(0)).toBe('받은 적 없음');
    expect(recvAgo(1_000_000 - 5 * 60_000, 1_000_000)).toBe('5분 전');
  });
  it('엣지 상태 — 공유 토큰 > 못 읽음 > 낡음(마지막 수신 시각을 붙인다 · v3.111 V12)', () => {
    expect(edgeStatusText({ unreadable: { code: 'EIO' }, stale: true })).toMatch(/법인 등록분 못 읽음\(EIO\)/);
    expect(edgeStatusText({ stale: true, recvAt: 100_000_000 - 2 * 3_600_000 }, 100_000_000)).toBe('등록 요약 낡음 — 마지막 수신 2시간 전');
    expect(edgeStatusText({ shared: true, unreadable: { code: 'EIO' } })).toMatch(/공유 토큰/);
    expect(edgeStatusText({})).toBe('정상');
  });
  it('표지 — 못 읽음과 낡음은 따로 · 낡음에는 마지막 수신 시각(V12) · 충돌 문구(V11)', () => {
    expect(FLAG_TEXT['owner-unreadable']).toBe('법인 등록분 못 읽음');
    expect(flagText('owner-stale', { lastRecvAt: 1_000_000 - 10 * 60_000 }, 1_000_000)).toBe('등록 요약 낡음 · 마지막 수신 10분 전');
    expect(flagText('owner-stale', {}, 1_000_000)).toBe('등록 요약 낡음 · 마지막 수신 받은 적 없음');
    expect(flagText('conflict', {})).toBe('충돌 — 다른 엣지와 같은 id');
    expect(flagText('unknown-x', {})).toBe('unknown-x');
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
    expect(defaultText(null)).toBe('정하지 않음 — 새 vCenter 는 승인 대기');
    expect(defaultText({ region: '유럽', datacenterId: 'corp-pl' }, [{ id: 'CORP-PL', name: '폴란드' }])).toBe('자동 — 법인 폴란드 · 지역 유럽');
    expect(defaultText({ region: '유럽', datacenterId: '' }, [])).toBe('정하지 않음 — 새 vCenter 는 승인 대기');   // 하나만 있으면 자동이 아니다(V5)
  });

  it('수치 나란히(전환 절차 나) — 모르는 수는 — · 미리 보기가 중앙 직접 수집 수를 센다', async () => {
    const { convertPreviewText } = await import('./edgeVcRegistryText.js');
    expect(countsText({ central: { vms: 10, hosts: null }, edge: { vms: 9, hosts: 3 } })).toBe('VM 중앙 10 · 엣지 9 / 호스트 중앙 — · 엣지 3');
    expect(countsText(null)).toBe('');
    expect(convertPreviewText({ plan: [{ from: 'direct' }, { from: 'site' }], passwords: 2, skipped: [] })).toContain('그중 1개는 중앙 직접 수집을 멈추고');
  });
});

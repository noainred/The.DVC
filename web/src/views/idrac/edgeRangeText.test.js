import { describe, it, expect } from 'vitest';
import { RANGE_STATE_TONE, RANGE_STATE_ORDER, rangeFlagText, rangesText, noEdgeText, lastScanText, intervalText, rangeEdgeStatusText, legacyText, filterRangeRows, edgePushLine, handoverText, convertPreviewText, directCountText, oneSideNames, overlapText, rangeStatusOf, scanRequestText, scanRequestBlock, centralPlaceText } from './edgeRangeText.js';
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
    expect(lastScanText({ at: NOW - 120_000, state: 'ok', found: 0, authFailed: 0, own: 4 }, NOW)).toBe('마지막 스캔 2분 전 · 발견 0대 · 자기 비밀번호로 등록돼 로그인하지 않은 장비 4대');
    expect(lastScanText({ at: NOW - 120_000, state: 'ok', found: 1, authFailed: 3, ownFailed: 2 }, NOW)).toBe('마지막 스캔 2분 전 · 발견 1대 · 인증 실패 3대(그중 자기 비밀번호로 등록된 장비 2대)');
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
  it('넘겨주기 상태 · 미리 보기(v3.125)', () => {
    expect(handoverText(null)).toBe(null);
    expect(handoverText({ active: false, reason: '회신 없음' }).text).toContain('넘겨주기 실패 — 회신 없음');
    expect(handoverText({ active: false, reason: 'x', edited: true, edgeCopy: true }, NOW, 1).text).toBe('넘겨주기 실패 — x.  엣지에도 넘겨받은 대역이 남아 스스로 스캔합니다 — 쓰지 않으려면 법인 포탈에서 지우세요.'.replace('  ', ' '));
    expect(handoverText({ active: false, reason: 'x' }, NOW, 0).text).toContain('중앙 스캔이 멈춰');
    expect(handoverText({ active: true, hold: true, reason: '전환 보류 — 엣지 스캔 인증 실패 3대', at: NOW }, NOW)).toEqual({ tone: 'amber', text: '전환 보류 — 엣지 스캔 인증 실패 3대 · 시작 방금' });
    expect(convertPreviewText({ plan: [] })).toContain('없습니다');
    expect(convertPreviewText({ plan: [{}, {}], totals: { accounts: 3, passwords: 2 } })).toContain('넘겨줄 계정 3개');
  });

  it('등록 상태 · 겹침(v3.127)', () => {
    const L = { pending: 'x', 'edge-only': '승인 대기', 'corp-deleted': '법인에서 삭제됨' };
    expect(rangeStatusOf({ state: 'central' }, L)).toBe(null);
    expect(rangeStatusOf(null, L)).toBe(null);
    expect(rangeStatusOf({ state: 'corp', flags: [] }, L)).toEqual({ color: 'green', text: '일치' });
    // 요약이 없거나 오래된 법인 대역을 '일치' 로 말하지 않는다
    for (const f of ['no-summary', 'shared-only', 'unreadable', 'stale', 'partial', 'corp-differs']) expect(rangeStatusOf({ state: 'corp', flags: [f] }, L).color).toBe('amber');
    expect(rangeStatusOf({ state: 'corp-deleted', flags: [] }, L)).toEqual({ color: 'red', text: '법인에서 삭제됨' });
    expect(overlapText({ overlaps: [] })).toBe('');
    expect(overlapText({ overlaps: [{ agent: 'edge-b', ips: 64 }] })).toBe('대역 겹침 — edge-b · IP 64개');
    expect(overlapText({ overlaps: [{ agent: 'b', ips: 1, unknownCorp: true }], overlapsMore: 3 })).toMatch(/법인을 몰라.*외 1곳/);
  });
  it('스캔 요청 · 중앙이 정한 자리(v3.127)', () => {
    const ok = { state: 'corp', flags: [], edge: [{}], scanReq: true };
    expect(scanRequestBlock(ok)).toBe('');
    expect(scanRequestBlock(null)).toMatch(/읽/);
    expect(scanRequestBlock({ ...ok, state: 'corp-deleted' })).toMatch(/삭제/);
    expect(scanRequestBlock(ok, false)).toMatch(/꺼 둔/);
    expect(scanRequestBlock({ ...ok, scanRequest: { active: true } })).toMatch(/이미/);
    expect(scanRequestBlock({ ...ok, flags: ['stale'] })).toMatch(/요약/);
    expect(scanRequestBlock({ ...ok, scanReq: false })).toMatch(/업그레이드/);
    expect(scanRequestText(null)).toBe(null);
    const now = 1_000_000;
    expect(scanRequestText({ state: 'done', at: now, found: null, authFailed: 0 }, now).text).not.toMatch(/발견|인증/);   // 모르는 수를 0대로 말하지 않는다
    expect(scanRequestText({ state: 'done', at: now, found: 0, authFailed: 2 }, now).text).toMatch(/발견 0대 · 인증 실패 2대$/);
    expect(scanRequestText({ state: 'done', at: now, found: 0, authFailed: 3, ownFailed: 2 }, now).text).toMatch(/인증 실패 3대\(그중 자기 비밀번호로 등록된 장비 2대\)$/);
    expect(scanRequestText({ state: 'lost', at: now, text: '요청 전달 실패' }, now)).toMatchObject({ tone: 'amber' });
    expect(centralPlaceText(undefined, false)).toBe('—');
    expect(centralPlaceText(undefined, true)).toBe('중앙에 아직 없음');
    expect(centralPlaceText({ state: 'corp', corp: '독일', site: '' }, true)).toBe('독일 · 데이터센터 미지정');
    expect(centralPlaceText({ state: 'corp', corp: '독일', site: null }, true)).toMatch(/모름/);
    expect(centralPlaceText({ state: 'pending' }, true)).toBe('중앙 승인 대기');
  });
});

describe('절차 나(v3.128) — 수 대조 · 미리 보기', () => {
  const c = { central: 3, edge: 4, both: 2, centralOnly: 1, centralOnlyNames: ['c1'], edgeOnly: 25, edgeOnlyNames: ['e1', 'e2'], unknown: 1, manual: 2, manualNames: ['h1'] };
  it('받지 못한 엣지 수는 0 이 아니라 모름', () => {
    expect(directCountText(c)).toBe('서버 중앙 3대 · 엣지 4대 — 서비스 태그로 양쪽 2대 · 중앙에만 1대 · 엣지에만 25대 · 태그 모름 1대 · 이 대역이 등록하지 않은 서버 2대는 중앙에 그대로 둡니다');
    expect(directCountText({ ...c, foundOnly: 1 })).toMatch(/양쪽 2대\(그중 1대는 엣지가 발견만 하고/); expect(directCountText({ central: 3, edge: null, manual: 0 })).toBe('서버 중앙 3대 · 엣지 모름'); expect(directCountText(null)).toBe('');
    expect(oneSideNames(c)).toBe('중앙에만 있는 서버(전환하면 목록에서 빠집니다): c1 · 엣지에만 있는 서버: e1, e2 외 23대 · 중앙에 남는 서버(중앙이 계속 로그인합니다): h1 외 1대'); expect(oneSideNames({ centralOnly: 0, edgeOnly: 0 })).toBe('');
    expect(oneSideNames({ randOnly: 21, randOnlyNames: ['r1', 'r2'] })).toMatch(/^난수로 바꾼 비밀번호로 엣지가 수집하는지 확인되지 않은 서버\(.+\): r1, r2 외 19대$/);
  });
  it('직접 대역과 넘겨주기 대역을 나눠 말한다', () => {
    const d = { kind: 'direct', passwords: 2, serverAccounts: 5 }; const t = { accounts: 1, passwords: 3, servers: 6 };
    expect(convertPreviewText({ plan: [d], totals: t })).toMatch(/^중앙이 직접 스캔하던 대역 1개는 바로 .*서버 6대.*대역 비밀번호 2개와 서버별 비밀번호 5개를 지웁니다\. 이력은 서비스 태그로 이어 봅니다\.$/);
    expect(convertPreviewText({ plan: [d, {}], totals: t })).toMatch(/나머지 대역 1개는 엣지에 한 번 넘겨주고\(계정 1개\)/);
    expect(convertPreviewText({ plan: [{}], totals: t })).toMatch(/^대역 1개를 엣지에 한 번 넘겨줍니다/);
  });
});

it('전환 중인 대역의 스캔 요청 사유는 삭제됨이 아니다', () => { expect(scanRequestBlock({ state: 'switching' })).toMatch(/^전환 중/); expect(scanRequestBlock({ state: 'corp-deleted' })).toMatch(/삭제/); });

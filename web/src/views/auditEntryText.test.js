import { describe, it, expect } from 'vitest';
import { auditChangeRows, mergedText, edgeAuditWarnings, edgeSeenText, chainVerifyText, localDayRangeIso } from './auditEntryText.js';

describe('auditEntryText (v3.111 작업 기록 설계 정렬)', () => {
  it('전 · 후 값 — 바뀐 칸별 행 · 비밀은 서버가 준 (바뀜) 그대로 · JSON 이 아니면 한 행', () => {
    expect(auditChangeRows('{"role":"viewer","name":"a"}', '{"role":"operator","name":"b"}')).toEqual([
      { key: 'role', before: 'viewer', after: 'operator' }, { key: 'name', before: 'a', after: 'b' }]);
    expect(auditChangeRows('', '{"password":"(바뀜)"}')).toEqual([{ key: 'password', before: '', after: '(바뀜)' }]);
    expect(auditChangeRows('{"x":{"y":1}}', '')).toEqual([{ key: 'x', before: '{"y":1}', after: '' }]);
    expect(auditChangeRows('not json', undefined)).toEqual([{ key: '', before: 'not json', after: '' }]);
    expect(auditChangeRows(undefined, null)).toEqual([]);
  });
  it('합친 줄 — 건수 · 첫 · 마지막 · 대상 가짓수(넘친 수 포함) · 합친 줄이 아니면 빈 글자', () => {
    const t = mergedText({ merged: 5, firstAt: '2026-12-19T01:00:00Z', lastAt: '2026-12-19T01:00:30Z', targets: ['/a', '/b'], moreTargets: 3 });
    expect(t).toMatch(/^합친 5건 · .+ ~ .+ · 대상 5가지$/);
    expect(mergedText({ merged: 2 })).toBe('합친 2건');
    expect(mergedText({ merged: 0 })).toBe('');
    expect(mergedText(null)).toBe('');
  });
  it('엣지 경고 — 끊김 · 여러 번 새로 시작 · 커서 잃음 · 연속 실패 · 남은 줄 · 못 읽은 값은 경고가 아니다', () => {
    const now = Date.parse('2026-12-19T10:00:00Z');
    const w = edgeAuditWarnings({ chain: { breaks: 2, starts: 3, lastBreakAt: now - 5 * 60_000 }, lost: { n: 1, at: now - 3_600_000 },
      st: { failStreak: 4, lastFailStatus: 503, lastFailReason: '중앙 점검', pending: 120, more: true, backfill: 'running' } }, now);
    expect(w.map((x) => x.level)).toEqual(['red', 'amber', 'amber', 'red', 'amber', 'muted']);
    expect(w[0].text).toMatch(/^줄 이음 끊김 2곳\(마지막 5분 전\)/);
    expect(w[3].text).toMatch(/4번 연속 실패.*HTTP 503 · 중앙 점검/);
    expect(w[4].text).toMatch(/남은 줄 120줄 이상/);
    expect(edgeAuditWarnings({ chain: { breaks: 0, starts: 1 }, st: { failStreak: 0, pending: null } }, now)).toEqual([]);
    expect(edgeAuditWarnings({ st: { pending: 0 } }, now)).toEqual([]);
    expect(edgeAuditWarnings(null)).toEqual([]);
    expect(edgeSeenText({ seenAt: now - 120_000 }, now)).toBe('마지막 연락 2분 전');
    expect(edgeSeenText({}, now)).toBe('');
  });
  it('이음 검사 요약', () => {
    expect(chainVerifyText({ ok: true, files: 2, lines: 10, linked: 8, legacy: 1, unchecked: 0, breaks: [], starts: [{}], unreadable: [], partial: false }))
      .toBe('2개 파일 · 10줄 검사 · 이어짐 8 · 예전 줄(이음 없음) 1 · 끊김 없음');
    expect(chainVerifyText({ ok: true, files: 1, lines: 3, linked: 1, breaks: [{}], starts: [{}, {}], unreadable: ['x'], partial: true }))
      .toBe('1개 파일 · 3줄 검사 · 이어짐 1 · 끊김 1곳 · 새로 시작 2번 · 못 읽은 파일 1 · 읽는 양 상한에 닿아 오래된 쪽은 검사하지 못함(최근 기록은 검사함)');
    expect(chainVerifyText(null)).toBe('');
  });
});

describe('v3.111 반증 5 · 10', () => {
  it('날짜 칸은 사용자 지역 시각의 하루 경계로 보낸다(UTC 하루가 아니다)', () => {
    const r = localDayRangeIso('2026-12-01', '2026-12-01');
    expect(new Date(r.from).getTime()).toBe(new Date(2026, 11, 1, 0, 0, 0, 0).getTime());
    expect(new Date(r.to).getTime()).toBe(new Date(2026, 11, 1, 23, 59, 59, 999).getTime());
    expect(localDayRangeIso('2026-12-01', '')).toBe(null);
    expect(localDayRangeIso('x', '2026-12-01')).toBe(null);
  });
  it('엣지가 연락을 끊으면 주기 기준으로 황색 · 적색 경고', () => {
    const now = Date.parse('2026-12-20T00:00:00Z');
    expect(edgeAuditWarnings({ seenAt: now - 60_000 }, now)).toEqual([]);
    expect(edgeAuditWarnings({ seenAt: now - 20 * 60_000 }, now).map((w) => w.level)).toEqual(['amber']);
    expect(edgeAuditWarnings({ seenAt: now - 2 * 3_600_000 }, now).map((w) => w.level)).toEqual(['red']);
    // 주기가 길면(10분) 20분 늦음은 경고가 아니다
    expect(edgeAuditWarnings({ seenAt: now - 20 * 60_000, st: { intervalMs: 600_000 } }, now)).toEqual([]);
    expect(edgeAuditWarnings({}, now)).toEqual([]);
  });
});

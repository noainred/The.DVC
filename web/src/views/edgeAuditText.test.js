import { describe, it, expect } from 'vitest';
import { edgeOptionText, pickEdgeMonth, edgeTimeNote, edgeFullText } from './edgeAuditText.js';

describe('edgeAuditText', () => {
  const now = Date.parse('2026-12-19T10:00:00Z');
  it('이름 · 마지막 수신 — 모르면 말하지 않는다', () => {
    expect(edgeOptionText({ key: 'a-1', name: 'edge-pl', lastAt: now - 5 * 60_000 }, now)).toBe('edge-pl · 마지막 수신 5분 전');
    expect(edgeOptionText({ key: 'a-1', name: 'edge-pl', lastAt: now - 3 * 3_600_000 }, now)).toBe('edge-pl · 마지막 수신 3시간 전');
    expect(edgeOptionText({ key: 'a-1', name: '', lastAt: null }, now)).toBe('(이름 모름 a-1)');
    expect(edgeOptionText({ key: 'a-1', name: 'x', lastAt: 0 }, now)).toBe('x');
  });
  it('엣지를 바꾸면 같은 달이 있으면 유지, 없으면 최근 달', () => {
    const edges = [{ key: 'a', months: ['2026-12', '2026-11'] }, { key: 'b', months: ['2026-10'] }];
    expect(pickEdgeMonth(edges, 'a', '2026-11')).toBe('2026-11');
    expect(pickEdgeMonth(edges, 'b', '2026-11')).toBe('2026-10');
    expect(pickEdgeMonth(edges, 'zz', '2026-11')).toBe('');
  });
  it('시각 메모 — 엣지 시각을 못 쓴 줄 · 수신이 10분 넘게 늦은 줄만', () => {
    expect(edgeTimeNote({ at: '2026-12-19T10:00:00Z', recvAt: '2026-12-19T10:05:00Z' })).toBe('');
    expect(edgeTimeNote({ at: '2026-12-19T10:00:00Z', recvAt: '2026-12-19T12:00:00Z' })).toMatch(/^중앙 수신 /);
    expect(edgeTimeNote({ at: '2026-12-19T10:00:00Z', recvAt: '2026-12-19T10:00:00Z', edgeAt: 'bad' })).toBe('엣지 시각을 쓸 수 없어 수신 시각으로 적음(엣지 값 bad)');
  });
  it('상한 알림 — 달과 조치', () => {
    expect(edgeFullText({ month: '2026-12', at: 0 })).toMatch(/^2026-12 작업 기록 파일이 중앙 상한에 닿아/);
    expect(edgeFullText({ month: '2026-12', at: 0 })).toMatch(/EDGE_AUDIT_MONTH_MAX_BYTES/);
  });
});

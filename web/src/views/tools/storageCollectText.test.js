import { describe, it, expect } from 'vitest';
import { collectResultText, refreshAllText, savedCollectText } from './storageCollectText.js';

describe('storageCollectText(v3.114 — 엣지 장비 수집 버튼이 거짓 성공을 말하던 결함)', () => {
  it('202 요청 등록(엣지)은 서버 사유를 그대로 — "수집 완료" 라고 말하지 않는다', () => {
    const t = collectResultText({ ok: true, requested: true, reason: '엣지 ‘pl’ 에 바로 전달했습니다' });
    expect(t).toBe('엣지 ‘pl’ 에 바로 전달했습니다');
    expect(collectResultText({ ok: true, requested: true })).not.toMatch(/수집 완료/);
  });
  it('중앙 장비 성공 · 실패', () => {
    expect(collectResultText({ ok: true })).toBe('수집 완료 — 갱신됨');
    // 수집은 끝났지만 장비 응답 실패 — '완료 — 갱신됨' 이라고 하지 않는다(Chromium 확인에서 드러남)
    expect(collectResultText({ ok: true, collected: true, failed: true, reason: '수집했지만 장비 응답이 실패했습니다 — EHOSTUNREACH' })).toBe('수집했지만 장비 응답이 실패했습니다 — EHOSTUNREACH');
    expect(collectResultText({ ok: true, failed: true }, { done: '수집 완료 — 최신 상태로 갱신됨' })).not.toMatch(/완료/);
    expect(collectResultText({ ok: true }, { done: '수집 완료 — 최신 상태로 갱신됨' })).toBe('수집 완료 — 최신 상태로 갱신됨');
    expect(collectResultText({ ok: false, reason: '이 장비는 지금 수집 중입니다' })).toBe('이 장비는 지금 수집 중입니다');
    expect(collectResultText(null)).toBe('수집 실패');
  });
  it('전체 새로고침 — 서버 edgeText 우선, 옛 서버는 예전 문구', () => {
    const base = { ok: true, central: 2, edge: 3, requested: 3, alreadyQueued: 0, result: { ok: 2, fail: 0 } };
    expect(refreshAllText({ ...base, edgeText: '엣지 1곳에 바로 전달' })).toBe('중앙 2대 재수집 완료(성공 2·실패 0) · 엣지 1곳에 바로 전달');
    // 반증 3: 서버 edgeText 는 앞 구분자 없이 온다(서버 시험이 고정) — 화면은 구분자를 한 번만 붙인다
    const real = refreshAllText({ ...base, edgeText: '엣지 3대 요청 3건 — 엣지 1곳 중 1곳에 바로 전달' });
    expect(real).not.toMatch(/·\s+·/);
    expect(real.split(' · ').length).toBe(2);
    expect(refreshAllText(base)).toMatch(/다음 설정 pull 때 수집·push$/);
    expect(refreshAllText({ ...base, edge: 0, edgeText: '무시' })).toBe('중앙 2대 재수집 완료(성공 2·실패 0)');
    expect(refreshAllText({ ...base, result: { skipped: true }, edgeText: 'X' })).toBe('이미 수집이 진행 중입니다 — 잠시 후 반영됩니다 · X');
    expect(refreshAllText({ ok: false, reason: '거절' })).toBe('거절');
  });
  it('저장 — 자격증명을 바꾼 수정만 문구가 붙는다', () => {
    expect(savedCollectText({ ok: true, device: {}, autoCollect: { mode: 'edge', text: '엣지에 바로 전달했습니다' } })).toBe('저장했습니다 — 엣지에 바로 전달했습니다');
    expect(savedCollectText({ ok: true, device: {} })).toBeNull();
    expect(savedCollectText(undefined)).toBeNull();
  });
});

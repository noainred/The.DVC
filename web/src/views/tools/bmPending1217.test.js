// 2026-12-17(베어메탈 11-20 의심 ①d) — 중앙이 엣지 보관분을 정제하며 버린 수를 엣지 표에 보인다(서버 row.sanitized — 전체 범위에만 실린다).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { edgeSanitizedText } from './bmUsageText.js';

describe('edgeSanitizedText', () => {
  it('모르는 칸 · 형식 밖 항목 수를 한 줄로 · 없으면 null', () => {
    expect(edgeSanitizedText({ sanitized: { unknown: 3, dropped: 0 } })).toBe('중앙 정제로 버림 — 모르는 칸 3');
    expect(edgeSanitizedText({ sanitized: { unknown: 1200, dropped: 2 } })).toBe('중앙 정제로 버림 — 모르는 칸 1,200 · 형식 밖 2');
    expect(edgeSanitizedText({ sanitized: { unknown: 0, dropped: 0 } })).toBe(null);
    expect(edgeSanitizedText({ sanitized: null })).toBe(null);
    expect(edgeSanitizedText({})).toBe(null);
    expect(edgeSanitizedText({ sanitized: { unknown: 'x', dropped: -1 } })).toBe(null);
  });
  it('엣지 표의 상태 칸이 이 문구를 그린다(풀이는 title)', () => {
    const src = fs.readFileSync(new URL('./BmUsage.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/r\.snapAt && edgeSanitizedText\(r\) && <div[^>]*title=\{EDGE_SANITIZED_TITLE\}/);
  });
});

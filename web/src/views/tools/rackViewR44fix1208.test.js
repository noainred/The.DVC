// 랙 실장도 44회차 R44W-2(W 변이 재현 · 낮음 · 2026-11-24 낡은 화면 띠 도입 `59b6bfbc` 부터의 시험 공백) 회귀.
//   데이터가 있는데 다시 불러오기만 실패했을 때의 한 줄 띠(`RackTool.jsx StaleBanner`)가 사유를 160자로 자르는데, 자르기가 컴포넌트 안에 있어
//   160 을 40 으로 줄이는 변이(W7)도 · 자르기를 없애는 변이(W6)도 웹 시험이 모두 통과했다 — 40 이면 지금 서버 사유(최장 149자)가 화면에서 끊긴다.
//   고침: 자르기를 순수 함수 `rackView.js staleReasonText` 로 옮겼다(코드 포인트로 · 넘으면 끝에 '…' — 문장 가운데에서 말없이 끊지 않게). 띠는 그 함수를 부른다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './rackView.js';

const here = path.dirname(fileURLToPath(import.meta.url));

describe('R44W-2: 낡은 화면 띠의 사유 자르기', () => {
  it('160자까지는 그대로 · 넘으면 160자 + …', () => {
    expect(V.STALE_REASON_MAX).toBe(160);
    const s149 = '가'.repeat(149);
    expect(V.staleReasonText({ serverReason: s149 })).toBe(s149);
    const s160 = '나'.repeat(160);
    expect(V.staleReasonText({ serverReason: s160 })).toBe(s160);
    const s161 = `${'다'.repeat(160)}라`;
    expect(V.staleReasonText({ serverReason: s161 })).toBe(`${'다'.repeat(160)}…`);
    expect(V.staleReasonText({ message: 'x'.repeat(500) })).toBe(`${'x'.repeat(160)}…`);
  });

  it('서버 사유 → 오류 글 순 · 없으면 빈 글', () => {
    expect(V.staleReasonText({ serverReason: '서버 사유', message: 'HTTP 503' })).toBe('서버 사유');
    expect(V.staleReasonText({ serverReason: '', message: 'HTTP 503' })).toBe('HTTP 503');
    expect(V.staleReasonText({})).toBe('');
    expect(V.staleReasonText(null)).toBe('');
    expect(V.staleReasonText(undefined)).toBe('');
  });

  it('코드 포인트로 센다 — 그림 글자를 반으로 가르지 않는다', () => {
    const emo = '😀'.repeat(161);   // UTF-16 으로는 322칸
    const out = V.staleReasonText({ serverReason: emo });
    expect(out).toBe(`${'😀'.repeat(160)}…`);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(out)).toBe(false);
    const mixed = `${'a'.repeat(159)}😀😀`;
    expect(V.staleReasonText({ serverReason: mixed })).toBe(`${'a'.repeat(159)}😀…`);
  });

  it('지금 서버가 내는 긴 사유는 끊기지 않는다(관리자 · 조회 계정 503 글)', () => {
    const src = fs.readFileSync(path.join(here, '../../../../server/src/routes/api/rack.js'), 'utf8');
    const m = /const MASK_UNAVAILABLE_REASON = '([^']+)';/.exec(src);
    expect(m).not.toBeNull();
    expect(V.staleReasonText({ serverReason: m[1] })).toBe(m[1]);
    expect(Array.from(m[1]).length).toBeLessThanOrEqual(V.STALE_REASON_MAX);
  });

  it('배선 — 띠는 순수 함수의 결과만 싣는다(컴포넌트 안 자르기 없음)', () => {
    const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
    const banner = src.slice(src.indexOf('function StaleBanner('), src.indexOf('function Tile('));
    expect(banner.length).toBeGreaterThan(0);
    expect(banner).toContain('const why = staleReasonText(error);');
    // 54회차 R54W-2: 띠 글 전체가 순수 함수(`staleBannerText`)로 — 사유 괄호 · 잠금 문구는 그 함수가 붙인다(rackViewR54fix1220 이 글을 본다)
    expect(banner).toContain('{staleBannerText(what, why, locked)}');
    expect(V.staleBannerText('목록을', 'x', false)).toContain('(x)');
    expect(V.staleBannerText('목록을', '', false)).not.toContain('()');
    expect(banner).not.toMatch(/\.slice\(/);
    expect(banner).not.toMatch(/serverReason|\.message/);
  });
});

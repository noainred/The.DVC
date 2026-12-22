// 랙 실장도 — 2026-12-23 76회차 W 축의 화면 쪽 회귀(비밀번호 일괄 변경).
//   R76W-2(v3.92 부터 · main 에도): 4초 폴링 사이에 끝난 사전 점검 · 재검증의 결과가 서버별 표에 나오지 않았다 — 상태별 대수가 그대로라 목록을 다시 읽지 않았다(다른 회차를 열었다 와야 보였다).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { rowsSig } from './pwrotate/pwText.js';

const run = fs.readFileSync(path.join(import.meta.dirname, 'pwrotate/PwRun.jsx'), 'utf8');

describe('R76W-2 서버별 목록을 다시 읽을 때', () => {
  const op = (o = {}) => ({ running: false, updatedAt: 100, summary: { by: { pending: 2 } }, ...o });
  it('대수가 그대로여도 회차가 고쳐졌으면 다시 읽는다 · 아무 일도 없으면 다시 읽지 않는다', () => {
    expect(rowsSig(op({ updatedAt: 200 }))).not.toBe(rowsSig(op())); expect(rowsSig(op())).toBe(rowsSig(op())); expect(rowsSig(op({ summary: { by: { pending: 1, changed: 1 } } }))).not.toBe(rowsSig(op()));
  });
  it('도는 동안은 그대로다 — 2만 줄 목록을 4초마다 읽지 않는다', () => {
    expect(rowsSig(op({ running: true, updatedAt: 200 }))).toBe(rowsSig(op({ running: true, updatedAt: 300, summary: { by: { changed: 2 } } }))); expect(rowsSig(null)).toBe(rowsSig(undefined));
  });
  it('화면이 이 글자로 다시 읽는다', () => { expect(run).toMatch(/const doneSig = rowsSig\(op\);/); expect(run).toMatch(/\/targets`\)\.then[\s\S]{0,400}\}, \[id, running, tick, doneSig\]\);/); });
  it('늦게 온 앞 응답은 버린다 — 다시 읽는 일이 잦아져 두 응답이 엇갈릴 수 있다', () => { expect(run).toMatch(/const my = \+\+reqSeq\.current;\s*fetchJson\([^\n]*\/targets`\)\.then\(\(r\) => \{ if \(my === reqSeq\.current\) \{ setRows\(/); });
});

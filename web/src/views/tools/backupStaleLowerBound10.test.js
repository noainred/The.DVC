// backupStaleLowerBound10.test.js — 보안 잔여 11-27 Chromium 10회차 판독: '백업 안 된 VM 찾기' 머리의 수도 결과를 모르는 VM 을 뺀 하한이다(main 부터).
//   'Bareos 결과 모름' 상태에서 '성공한 백업이 없는 VM 0대' 를 초록으로 보였다(옆에 '모름 144(따로 셉니다)'). 이제 세부 칩(backupDetailLowerBound9)과 같은 규약 —
//   모름이 있으면 아는 것 0 은 '—'(단위 없음 · 초록 아님), 그 밖은 '≥N대' · 설명(title)에 뺀 수. 모름이 없으면 예전 그대로.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findStale, staleCountView, staleCountPhrase, lowerBoundTitle, filterUnknownTitle } from './backupViewText.js';
import { alertStatusText } from './backupSummaryPlan.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NOW = Date.UTC(2026, 11, 6, 6, 0, 0);
const H = 3_600_000;
const vm = (id, o) => ({ id, name: id, folder: 'vm', power: 'POWERED_ON', ...o });
const KNOWN_OK = vm('ok', { p: 'veeam', lok: { v: NOW - H, vk: true, b: null, bk: true } });
const KNOWN_OLD = vm('old', { p: 'veeam', lok: { v: NOW - 240 * H, vk: true, b: null, bk: true } });
const UNKNOWN = vm('unk', { p: 'bareos', lok: { v: null, vk: true, b: null, bk: false } });
const O = { n: 3, unit: 'd', now: NOW };

describe('staleCountView — findStale 결과의 머리 수', () => {
  it('모름 있음 + 아는 것 0 → — · 초록 아님 · 설명 · 구분은 ‘ · ’(‘— —’ 겹침 없음)', () => {
    const res = findStale([KNOWN_OK, UNKNOWN, UNKNOWN], O);
    expect(res.n).toBe(0); expect(res.unknown).toBe(2);
    const v = staleCountView(res);
    expect(v.text).toBe('—');
    expect(v.color).not.toBe('#86efac');
    expect(v.sep).toBe(' · ');
    expect(v.title).toMatch(/2대는 빼고 셌습니다/);
    expect(v.title).toMatch(/하한/);
  });
  it('모름 있음 + 아는 것 N → ≥N대(천 단위) · 빨강 · 설명', () => {
    const v = staleCountView(findStale([KNOWN_OLD, UNKNOWN], O));
    expect(v).toEqual({ text: '≥1대', color: '#fca5a5', sep: ' — ', title: lowerBoundTitle(1) });
    expect(staleCountView({ n: 1234, unknown: 5 }).text).toBe('≥1,234대');
  });
  it('모름 없음 → 예전 그대로(0 은 초록 · N 은 빨강 · 설명 없음)', () => {
    expect(staleCountView(findStale([KNOWN_OK], O))).toEqual({ text: '0대', color: '#86efac', sep: ' — ', title: '' });
    expect(staleCountView(findStale([KNOWN_OLD], O))).toEqual({ text: '1대', color: '#fca5a5', sep: ' — ', title: '' });
  });
  it('빈 결과 · 기간 오류 결과 · 이상한 입력은 0 으로(던지지 않는다)', () => {
    expect(staleCountView(findStale([], O)).text).toBe('0대');
    expect(staleCountView(findStale([UNKNOWN], { ...O, n: 0 })).text).toBe('0대');   // 기간 오류 — 카드는 이 수를 그리지 않는다(windowMs null 갈래)
    expect(staleCountView(null).text).toBe('0대');
    expect(staleCountView({ n: '3', unknown: '2' }).text).toBe('0대');
  });
  it('설명 글은 칩과 하나(lowerBoundTitle) · 백틱 없음', () => {
    expect(filterUnknownTitle('rpo-miss', { 'rpo-miss': 7 })).toBe(lowerBoundTitle(7));
    expect(lowerBoundTitle(0)).toBe('');
    expect(lowerBoundTitle(null)).toBe('');
    expect(lowerBoundTitle(1917)).toMatch(/1,917대/);
    expect(lowerBoundTitle(3)).not.toMatch(/`/);
  });
});

describe('배선(소스) — 카드가 헬퍼를 쓴다', () => {
  const src = fs.readFileSync(path.join(HERE, 'BackupStaleFinder.jsx'), 'utf8');
  it('머리 수 · 색 · 설명 · 구분이 staleCountView 에서 온다(인라인 초록 판정 없음)', () => {
    expect(src).toMatch(/const cv = staleCountView\(res\);/);
    expect(src).toMatch(/<b style=\{\{ color: cv\.color \}\} title=\{cv\.title \|\| undefined\}>\{cv\.text\}<\/b>/);
    expect(src).toMatch(/<span className="muted">\{cv\.sep\}한 번도 없음/);
    expect(src).not.toMatch(/res\.n \? '#fca5a5' : '#86efac'/);
    expect(src).not.toMatch(/\{fmtNum\(res\.n\)\}대/);
  });
});

describe('화면 반증 10회차 S10-1 · S10-2 — Summary 전체 법인 찾기 · 메일 발송 문구도 같은 하한', () => {
  it('staleCountPhrase — 문장 안의 머리 수: 모름 없음 N대 · 모름 + N → ≥N대(… 제외) · 모름 + 0 → 수 모름 · 이상한 입력은 0', () => {
    expect(staleCountPhrase({ n: 4, unknown: 0 })).toBe('4대');
    expect(staleCountPhrase({ n: 0, unknown: 0 })).toBe('0대');
    expect(staleCountPhrase({ n: 1234, unknown: 5 })).toBe('≥1,234대(결과를 못 읽은 5대 제외)');
    expect(staleCountPhrase({ n: 0, unknown: 1427 })).toBe('수 모름(아는 것 0 · 결과를 못 읽은 1,427대)');
    expect(staleCountPhrase(null)).toBe('0대');
    expect(staleCountPhrase({ n: '3', unknown: '2' })).toBe('0대');
    expect(staleCountPhrase({ n: 3, unknown: null })).toBe('3대');
  });
  it('같은 규칙 — 하한이면 staleCountView 글이 앞에 있고(≥N대), 아는 것 0 이면 둘 다 수를 말하지 않는다', () => {
    for (const [n, u] of [[0, 0], [7, 0], [7, 3], [0, 3], [1000, 1]]) {
      const v = staleCountView({ n, unknown: u }); const p = staleCountPhrase({ n, unknown: u });
      if (v.text === '—') expect(p).toMatch(/^수 모름/); else expect(p.startsWith(v.text)).toBe(true);
    }
  });
  it('발송 상태 글(alertStatusText)도 하한 — 예전 모양(모름 없음)은 그대로', () => {
    expect(alertStatusText({ day: '2026-12-06', ok: true, n: 4 })).toBe('2026-12-06 보냄 — 4대');
    expect(alertStatusText({ day: '2026-12-06', ok: true, n: 0, unknown: 1427 })).toBe('2026-12-06 보냄 — 수 모름(아는 것 0 · 결과를 못 읽은 1,427대)');
    expect(alertStatusText({ day: '2026-12-06', ok: true, n: 9, unknown: 2 })).toBe('2026-12-06 보냄 — ≥9대(결과를 못 읽은 2대 제외)');
  });
  it('배선 — Summary 찾기 카드는 staleCountView(인라인 초록 판정 없음) · 지금 보내기 결과는 staleCountPhrase', () => {
    const sum = fs.readFileSync(path.join(HERE, 'BackupSummaryStale.jsx'), 'utf8');
    expect(sum).toMatch(/const cv = staleCountView\(data\);/);
    expect(sum).toMatch(/동안 성공한 백업이 없는 VM <b style=\{\{ color: cv\.color \}\} title=\{cv\.title \|\| undefined\}>\{cv\.text\}<\/b>/);
    expect(sum).toMatch(/<span className="muted">\{cv\.sep\}한 번도 없음/);
    expect(sum).not.toMatch(/data\.n \? '#fca5a5' : '#86efac'/);
    expect(sum).not.toMatch(/\{fmtNum\(data\.n\)\}대/);
    // Chromium 15회차: 결과 줄 칸은 한글 낱말 가운데서 꺾지 않는다(web.md ⑤ — keep-all + anywhere)
    expect(sum).toMatch(/<div style=\{\{ padding: '0 14px 10px', fontSize: 12\.5, minWidth: 0, wordBreak: 'keep-all', overflowWrap: 'anywhere' \}\}>\n\s*\{loading \?/);
    const al = fs.readFileSync(path.join(HERE, 'BackupSummaryAlert.jsx'), 'utf8');
    expect(al).toMatch(/보냈습니다\(저장된 조건 기준\) — VM \$\{staleCountPhrase\(r\)\}/);
    expect(al).toMatch(/계산은 VM \$\{staleCountPhrase\(r\)\}/);
    expect(al).not.toMatch(/\$\{r\.n\}대/);
  });
});

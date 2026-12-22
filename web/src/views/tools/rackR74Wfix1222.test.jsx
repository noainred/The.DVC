// 랙 실장도 — 2026-12-22 74회차 W 축의 화면 쪽 회귀(베어메탈 사용률 · 온보딩 · 폴더 안내).
//   R74W-1 · W-2: 못 고치는 화면(설정 › iDRAC 서버 등록 — 대역 스캔만 있다 · 베어메탈 스토리지의 법인 칸 — SAN 비교용)으로 안내했다 → CSV 등록의 칸 이름까지 말한다(그 길이 되는지는 server/test/rackR74Wfix1222).
//   R74W-5: 저절로 되살린 서버의 결과(넣지 않음 · 이름 겹침 · 다시 승인)가 화면에 없었다.   R74W-7: iDRAC 만 되살린 서버를 '넣지 않았습니다' 라고 하지 않는다(시험이 없었다).
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { missingFootnotes, keyConflictNote } from './bmUsageText.js';
import { MISS_REASON_TEXT, TEMPLATE_COLUMNS, autoRestoredLines, restoredText, applyResultText } from './bmOnboardText.js';
import { AutoRestored } from './BmOnboardPanel.jsx';
import { WHY_TEXT } from './bmFolders/whyText.js';
import { OS_ISSUE_TEXT } from './bmKeyOverlapText.js';
import { stageText } from './pwrotate/pwText.js';

/** 사유 → 그 사유를 푸는 CSV 칸. */
const COL = { 'no-idrac-cred': 'idrac_cred', 'idrac-disabled': 'enabled', 'key-conflict': 'service_tag', 'os-ambiguous': 'corp', 'os-foreign': 'corp' };

describe('R74W-1 · W-2 되는 길로 안내한다', () => {
  it('폴더 · 누락 점검 · 겹침 안내가 CSV 등록의 그 칸을 말한다', () => {
    for (const [k, col] of Object.entries(COL)) {
      expect(TEMPLATE_COLUMNS, col).toContain(col);
      expect(WHY_TEXT[k].a, k).toContain('특수 기능 › 베어메탈 사용률 › 설정 › CSV · Excel 로 서버 등록에서'); expect(WHY_TEXT[k].a, k).toContain(col);
      if (k !== 'no-idrac-cred') { expect(MISS_REASON_TEXT[k], k).toContain('CSV'); expect(MISS_REASON_TEXT[k], k).toContain(col); }
    }
    const foot = (k) => missingFootnotes([{ missing: [k] }]).join(' '); for (const [k, col] of Object.entries(COL)) if (k !== 'key-conflict') expect(foot(k), k).toMatch(new RegExp(`이 화면 ‘설정’ 의 \\*\\*CSV · Excel 로 서버 등록\\*\\*에서.*${col}`));
    expect(applyResultText({ applied: { idracCredDropped: 1 } }, 'a.csv').text).toMatch(/idrac_cred\(공통 계정 이름\)를 적어 다시 올려야 수집합니다/);
    expect(keyConflictNote([{ key: 'K', names: ['a'] }, { key: 'K', names: ['b'] }])).toMatch(/이 화면 ‘설정’ 의 CSV · Excel 로 서버 등록에서 그 서버의 행에 .*service_tag/);
    expect(OS_ISSUE_TEXT['os-ambiguous'].long).toMatch(/CSV · Excel 로 서버 등록에서 그 서버의 행에 corp\(법인\)/);
  });
});

describe('R74W-5 저절로 되살린 서버', () => {
  const now = Date.now(); const x = (name, o = {}) => ({ name, agent: 'edge-a', at: now - 120_000, os: 1, idrac: 1, skipped: 0, inheritAsleep: 0, twins: 0, ...o });
  it('손으로 되살릴 때와 같은 문장으로 — 언제 · 어느 엣지였는지와 함께', () => {
    expect(autoRestoredLines([x('db1')], now)).toEqual(['2분 전 · edge-a — 되살렸습니다 — db1']);
    const [a, b, c] = autoRestoredLines([x('db2', { os: 0, idrac: 0, skipped: 2 }), x('db3', { twins: 1 }), x('db4', { inheritAsleep: 1 })], now);
    expect(a).toMatch(/넣지 않았습니다 — db2/); expect(b).toMatch(/이름이 같은 다른 서버/); expect(c).toMatch(/다시 승인해야/);
  });
  it('다섯 줄까지 · 나머지는 수와 어디에 있는지 · 없으면 구역 자체가 없다', () => {
    const l = autoRestoredLines(Array.from({ length: 8 }, (_, i) => x(`s${i}`)), now); expect(l).toHaveLength(6); expect(l[5]).toBe('그 밖에 3대(모두 감사 로그에 있습니다)');
    for (const v of [[], undefined, null, {}]) { expect(autoRestoredLines(v, now)).toEqual([]); expect(renderToStaticMarkup(<AutoRestored list={v} />)).toBe(''); }
    expect(renderToStaticMarkup(<AutoRestored list={[x('db1')]} />)).toMatch(/저절로 되살린 중앙 등록\(최근\).*db1/);
    expect(fs.readFileSync(path.join(import.meta.dirname, 'BmOnboardPanel.jsx'), 'utf8')).toMatch(/<AutoRestored list=\{st\.resp\?\.restored\} \/>/);   // 엣지 배포 목록이 쓴다
  });
});

describe('R74W-7 되살린 결과 문장', () => {
  it('iDRAC 만 되살리고 OS 는 이미 있던 서버 — 되살린 것이다', () => {
    expect(restoredText('s1', { idrac: 1, skipped: 1 })).toMatch(/^되살렸습니다 — s1\(이미 중앙에 등록된 1건/); expect(restoredText('s1', { os: 1, skipped: 1 })).toMatch(/^되살렸습니다/);
  });
});

describe('74회차 메인 — 회차의 지금 단계', () => {
  const op = (wave, stages) => ({ wave, lastWave: 3, settings: { waves: [10, 50, 100] }, stages });
  it('단계에 넣은 서버가 모두 빠진 회차를 시작 전이라고 하지 않는다', () => {
    const none = { min: -1, max: -1, mixed: false };
    expect(stageText(op(-1, none))).toBe('시작 전'); expect(stageText(op(0, none))).toBe('시험 변경(넣은 서버가 모두 빠짐)'); expect(stageText(op(2, none))).toBe('2단계(누적 50%)(넣은 서버가 모두 빠짐)');
    expect(stageText(op(0, { min: 0, max: 0, mixed: false }))).toBe('시험 변경'); expect(stageText(op(0, { min: -1, max: 2, mixed: true }))).toBe('시작 전 ~ 2단계(누적 50%)(법인마다 다름)'); expect(stageText(op(1, null))).toBe('1단계(누적 10%)');
  });
});

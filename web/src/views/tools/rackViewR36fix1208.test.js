// 랙 실장도 36회차 R36W-1(낮음 · 그 전부터 — 10회차 R10L-1 이 배치 장비 시리얼만 접음 · W 관찰 · 메인 재현) 회귀.
//   같은 검색 칸인데 배치 장비 시리얼(`matchPlace`)은 폭 · 보이지 않는 글자를 접고 구분자만 다른 키도 통째로 같으면 찾았으나,
//   미배치 서버 서비스 태그(`matchUnplaced`)는 글자 그대로만 비교했다 — 검색어에 전각 · 보이지 않는 글자가 들었거나('ＭＱＬＡ' — Chromium A/B 재현)
//   태그와 구분자만 다르면('MQLA-001' ↔ 'MQLA001') 놓은 뒤에는 찾고 놓기 전에는 0건이었다.
//   ⚠ 37회차 정정(W): 처음엔 '등록부 태그가 ＭＱＬＡ００１(CSV 전각) 이면' 이라 적었으나 등록부 태그의 전각 · 보이지 않는 글자는 서버가 접어 보낸다
//   (`routes/api/rack.js corpServers` → `cleanTag`) — 아래 '저장 태그가 전각 · 보이지 않는 글자' 두 줄은 함수 수준 고정일 뿐 실제 경로가 아니다.
//   고침: 시리얼 판정 하나(`serialsMatch`)를 두 곳이 함께 쓴다. 이름 · 모델 · 호스트 이름은 두 곳 모두 예전처럼 글자 그대로(같은 눈).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './rackView.js';

const here = path.dirname(fileURLToPath(import.meta.url));

describe('R36W-1: 미배치 서비스 태그도 배치 시리얼과 같은 눈으로 찾는다', () => {
  it('재현 4꼴 — 예전엔 미배치만 false', () => {
    expect(V.matchUnplaced({ name: 'srv-x', serviceTag: 'ＭＱＬＡ００１' }, 'MQLA001')).toBe(true);   // 저장 태그가 전각(함수 수준 — 서버가 접어 보낸다)
    expect(V.matchUnplaced({ serviceTag: 'MQLA001' }, 'ＭＱＬＡ')).toBe(true);                         // 검색어가 전각(부분)
    expect(V.matchUnplaced({ serviceTag: 'MQLA-001' }, 'MQLA001')).toBe(true);                         // 구분자만 다름(통째로 같을 때)
    expect(V.matchUnplaced({ serviceTag: 'MQLA​001' }, 'mqla001')).toBe(true);                   // 보이지 않는 글자(함수 수준 — 서버가 지워 보낸다)
  });
  it('놓기 전후로 결과가 같다 — 같은 태그 · 같은 검색어면 matchUnplaced === matchPlace(이름 등 다른 칸이 없을 때)', () => {
    const tags = ['ＭＱＬＡ００１', 'MQLA001', 'MQLA-001', 'mqla​001', 'SN10001ABC', 'ＤＤＤ０００１', 'DDD-0001', 'AB', 'ab-c'];
    const qs = ['MQLA001', 'ＭＱＬＡ', 'mqla-001', 'MQLA', '001', '10.0.0.1', '2024-11', ':8443', 'DDD0001', 'ＤＤＤ-０００１', 'ab', 'abc', 'a b c', 'zzz', 'ＡＢ'];
    for (const t of tags) for (const q of qs) {
      expect(V.matchUnplaced({ serviceTag: t }, q), `${t} / ${q}`).toBe(V.matchPlace({ kind: 'server', serial: t }, q));
    }
  });
  it('11회차 W11-3 그대로 — 주소 · 날짜 · 포트 검색이 그 숫자열을 가진 태그를 잡지 않는다(비교 키는 통째로만)', () => {
    for (const q of ['10.0.0.1', '2024-11', ':8443']) {
      expect(V.matchUnplaced({ serviceTag: 'SN10001ABC' }, q), q).toBe(false);
      expect(V.matchUnplaced({ serviceTag: 'X202411Y' }, q), q).toBe(false);
    }
    expect(V.matchUnplaced({ serviceTag: 'A-B' }, 'ab')).toBe(false);   // 비교 키 3글자 미만은 통째 일치도 보지 않는다(배치 쪽과 같다)
    expect(V.matchPlace({ kind: 'server', serial: 'A-B' }, 'ab')).toBe(false);
  });
  it('대조 — 이름 · 모델 · 호스트 이름은 두 곳 모두 글자 그대로(접지 않는다) · 가려진 태그(없음)는 맞지 않는다 · 빈 검색어는 전부', () => {
    expect(V.matchUnplaced({ name: 'ＡＢＣ-host' }, 'abc')).toBe(false);
    expect(V.matchPlace({ kind: 'server', label: 'ＡＢＣ-host' }, 'abc')).toBe(false);
    expect(V.matchUnplaced({ name: 'masked-1a2b (이름 가림)' }, 'ＭＱＬＡ')).toBe(false);
    expect(V.matchUnplaced({ serviceTag: 'ＭＱＬＡ００１' }, '   ')).toBe(true);
    expect(V.matchUnplaced(null, 'mqla')).toBe(false);
  });
});

describe('R36W-1: serialsMatch 단위', () => {
  it('빈 목록 · 빈 검색어 · 배열 아님은 false · 빈 값은 건너뛴다', () => {
    expect(V.serialsMatch([], 'abc')).toBe(false);
    expect(V.serialsMatch(['abc'], '')).toBe(false);
    expect(V.serialsMatch(null, 'abc')).toBe(false);
    expect(V.serialsMatch('abc', 'abc')).toBe(false);
    expect(V.serialsMatch([null, '', undefined, 'ＸＹＺ１'], 'xyz')).toBe(true);
  });
  it('배치 판정은 예전과 같다(R10L-1 · W11-3 고정 그대로)', () => {
    expect(V.matchPlace({ serial: 'ＦＷ０００１２３' }, 'fw0001')).toBe(true);
    expect(V.matchPlace({ serial: 'SRV​0042' }, 'srv0042')).toBe(true);
    expect(V.matchPlace({ serial: 'DDD-0001', extraSerials: ['ZZ1'] }, 'ＤＤＤ０００１')).toBe(true);
    expect(V.matchPlace({ serial: 'SN10001ABC' }, '10.0.0.1')).toBe(false);
    expect(V.matchPlace({ serial: 'x' }, '')).toBe(null);
  });
});

describe('R36W-1: 배선 — 두 판정이 같은 함수를 쓴다', () => {
  it('rackView.js', () => {
    const src = fs.readFileSync(path.join(here, 'rackView.js'), 'utf8');
    const body = (name) => src.slice(src.indexOf(`export function ${name}(`), src.indexOf('\n}\n', src.indexOf(`export function ${name}(`)));
    expect(body('matchPlace')).toMatch(/return serialsMatch\(\[p\.serial, \.\.\.\(p\.extraSerials \|\| \[\]\)\], s\);/);
    expect(body('matchUnplaced')).toMatch(/return serialsMatch\(\[u\?\.serviceTag\], s\);/);
  });
});

// 랙 실장도 23회차(전체 디버깅 5회차) 화면 · 시험 축 수정의 회귀.
//   R23W-1 기록을 지운 뒤의 '집계 다시 세기' 가 돌고 있는 집계와 겹쳐 409 를 받고, 요청 순번이 앞 집계의 성공까지 버렸다 — 한 번에 하나(`coalescedRun` → 24회차 `sharedRun` · 시험은 rackViewR24fix1208).
//   R23W-3 기록 관리 상태(SeenRecords)가 그리기(SeenRecordsView)에 넘기는 속성을 어떤 시험도 보지 않았다(변이 9건 생존) — 넘김 자리를 통째로 고정한다.
//   (R23W-2 는 `rackViewR22fix1205.test.jsx` 의 다시 읽기 시험 · R23W-4 는 `views/perfClientLogic.test.js` loadingView)
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as V from './rackView.js';

const here = path.dirname(new URL(import.meta.url).pathname);
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
const CENSUS = strip(fs.readFileSync(path.join(here, 'RackMaskCensus.jsx'), 'utf8'));

describe('R23W-1: 무거운 집계는 한 번에 하나 — 24회차 sharedRun 으로 옮겼다(창마다가 아니라 모듈에 하나 · 시험은 rackViewR24fix1208)', () => {
  it('창마다 흐름(coalescedRun)은 없다 — 다시 연 창이 앞 창의 집계와 겹쳐 보냈다(R24W-1)', () => {
    expect(V.coalescedRun).toBeUndefined();
    expect(typeof V.sharedRun).toBe('function');
    expect(CENSUS).not.toMatch(/coalescedRun/);
  });
});

describe('R23W-3: 기록 관리 상태 → 그리기 넘김 자리', () => {
  const seen = CENSUS.slice(CENSUS.indexOf('\nfunction SeenRecords('), CENSUS.indexOf('export function SeenRecordsView('));
  it('SeenRecordsView 에 상태 · 동작을 그대로 넘긴다(오류 · 결과 문구 · 바쁨 · 포화 · 크기 · 목록 · 고른 것 · 지울 항목 · 모두 고르기 · 고르기)', () => {
    expect(seen).toMatch(/return <SeenRecordsView cap=\{cap\} sat=\{sat\} busy=\{busy\} err=\{err\} msg=\{msg\} list=\{list\} sel=\{sel\} items=\{items\}\n\s+onLoad=\{\(\) => load\(\)\} onPickAll=\{\(\) => setSel\(new Set\(rows\.map\(seenKeyOf\)\)\)\} onForget=\{forget\} onToggle=\{toggle\} \/>;/);
    expect((seen.match(/<SeenRecordsView /g) || []).length).toBe(1);
  });
  it('넘기는 값의 출처 — 크기 · 포화 안내 · 지울 항목 · 고르기 토글', () => {
    expect(seen).toMatch(/const cap = seenCapText\(material\);/);
    expect(seen).toMatch(/const sat = saturationText\(material\);/);
    expect(seen).toMatch(/const rows = seenRowsOf\(list\);/);   // 33회차: 주소 · 태그 + 원장 시리얼
    expect(seen).toMatch(/const items = forgetItemsOf\(rows, sel\);/);
    expect(seen).toMatch(/const toggle = \(k\) => setSel\(\(s0\) => \{ const s1 = new Set\(s0\); if \(s1\.has\(k\)\) s1\.delete\(k\); else s1\.add\(k\); return s1; \}\);/);
    // 상태는 각각 한 번만 선언 — 다른 이름으로 바꿔 넘기는 변이를 막는다
    for (const k of ['list', 'err', 'busy', 'sel', 'msg']) expect((seen.match(new RegExp(`const \\[${k}, set`, 'g')) || []).length).toBe(1);
  });
  it('지울 항목은 고른 것 가운데 목록에 있는 것만(forgetItemsOf — 넘김 자리 변이 B9 의 기대값)', () => {
    const stale = [{ kind: 'h', key: 'a' }, { kind: 't', key: 'B' }];
    expect(V.forgetItemsOf(stale, new Set([V.seenKeyOf(stale[1])]))).toEqual([stale[1]]);
    expect(V.forgetItemsOf(stale, new Set())).toEqual([]);
  });
});

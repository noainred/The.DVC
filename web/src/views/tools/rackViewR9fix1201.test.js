// 랙 실장도 9회차(7 · 8회차 수정분 반증) 화면 수정의 회귀 — F2 지우기 문구 · F4 메모리 몫 종류별 · F5 할 일은 보내는 곳에 맞춰 · F6 줄바꿈 ·
//   S9-5 그곳만 보내는 수 · T3 포화 안내의 수 · 대상 · 거르기 · 상한 0 경계(살아남은 변이 W01 · W02 · W03 · W05).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as V from './rackView.js';

const here = path.dirname(new URL(import.meta.url).pathname);
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const CENSUS = strip(fs.readFileSync(path.join(here, 'RackMaskCensus.jsx'), 'utf8'));
const seen = CENSUS.slice(CENSUS.indexOf('function SeenRecords('));

describe('9회차 F4: seenCapText — 메모리 몫은 종류마다 견준다', () => {
  it('주소 50% · 태그 40% 는 경고하지 않는다(합은 90% 를 넘어도)', () => {
    const r = V.seenCapText({ hosts: 1000, tags: 1000, max: 200000, overflow: 45000, overflowBy: { h: 25000, t: 20000 }, overMax: 50000 });
    expect(r.warn).toBe(false);
    expect(r.text).toBe('본 적 있는 주소 1,000 · 태그 1,000(종류마다 상한 200,000) · 메모리에만 주소 25,000 · 태그 20,000(종류마다 50,000)');
  });
  it('어느 한 종류라도 90% 면 경고', () => {
    expect(V.seenCapText({ hosts: 1, tags: 1, max: 200000, overflowBy: { h: 0, t: 45000 }, overMax: 50000 }).warn).toBe(true);
    expect(V.seenCapText({ hosts: 1, tags: 1, max: 200000, overflowBy: { h: 45000, t: 0 }, overMax: 50000 }).warn).toBe(true);
    expect(V.seenCapText({ hosts: 1, tags: 1, max: 200000, overflowBy: { h: 44999, t: 44999 }, overMax: 50000 }).warn).toBe(false);
  });
  it('[W05] 상한이 0 이면(못 읽음과 같다) 메모리 쪽은 경고하지 않는다', () => {
    expect(V.seenCapText({ hosts: 1, tags: 1, max: 200000, overflowBy: { h: 0, t: 0 }, overMax: 0 }).warn).toBe(false);
    expect(V.seenCapText({ hosts: 1, tags: 1, max: 200000, overflowBy: { h: 10, t: 0 }, overMax: 0 }).warn).toBe(false);
  });
  it('종류별 수가 없으면(옛 서버) 메모리 쪽은 판정하지 않고 합만 보인다', () => {
    const r = V.seenCapText({ hosts: 1, tags: 1, max: 200000, overflow: 49000, overMax: 50000 });
    expect(r.warn).toBe(false);
    expect(r.text).toContain('메모리에만 49,000');
  });
});

describe('9회차 T3 · F5 · S9-5: saturationText — 수 · 대상 · 보내는 곳 · 할 일', () => {
  it('[W01 · W03] 주소 · 태그 둘 다 모자라면 조회 계정 전부 · 종류별 수(11회차 W11-1 — 상한 · 담지 못한 수는 종류마다)', () => {
    expect(V.saturationText({ short: { h: 5, t: 7 } }).text)
      .toBe('조회 계정의 랙 실장도가 지금 열리지 않습니다(가림 재료 주소 5건 · 태그 7건을 담지 못함 — 503). 보내는 곳을 알지 못했습니다 — 지금 등록부에 없는 기록을 정리하고, 계속되면 수집 서버들의 상태를 확인하세요.');
  });
  it('[W01] 태그만 모자라면 범위 계정 · 태그 수 · 그곳만 보내는 값이 담지 못한 수 이상인 수집 서버는 그곳 하나만 손대도 풀린다(10회차 R10U-1)', () => {
    expect(V.saturationText({ short: { h: 0, t: 7 }, sources: [{ source: 'collector:fa', values: 20000, only: 20000, valuesBy: { h: 0, t: 20000 }, onlyBy: { h: 0, t: 20000 } },
      { source: 'central', values: 3, only: 3, valuesBy: { h: 0, t: 3 }, onlyBy: { h: 0, t: 3 } }] }).text)
      .toBe('범위가 정해진 조회 계정의 랙 실장도가 지금 열리지 않습니다(가림 재료 태그 7건을 담지 못함 — 503). 기록에 들지 못한 재료를 보내는 곳: 수집 서버 ‘fa’ 태그 20,000건(그곳만 20,000) · 중앙 등록부 태그 3건(그곳만 3). 수집 서버 ‘fa’ 하나만 고장을 고치거나 꺼도 풀립니다(그곳만 보내는 값이 담지 못한 수 이상 — 태그 20,000건 ≥ 7건) — 그 뒤 지금 등록부에 없는 기록을 정리하세요.');
  });
  it('F5: 보내는 곳이 중앙 등록부뿐이면 수집 서버를 가리키지 않는다', () => {
    const t = V.saturationText({ short: { h: 1, t: 0 }, sources: [{ source: 'central', values: 50001, only: 50001, valuesBy: { h: 50001, t: 0 }, onlyBy: { h: 50001, t: 0 } }] }).text;
    expect(t).toBe('조회 계정의 랙 실장도가 지금 열리지 않습니다(가림 재료 주소 1건을 담지 못함 — 503). 기록에 들지 못한 재료를 보내는 곳: 중앙 등록부 주소 50,001건(그곳만 50,001). 중앙 등록부에 잘못 들어간 주소 · 태그를 고치면 풀립니다(그곳만 보내는 값이 담지 못한 수 이상 — 주소 50,001건 ≥ 1건) — 그 뒤 지금 등록부에 없는 기록을 정리하세요.');
    expect(t).not.toContain('수집 서버');
  });
  it('S9-5: 같은 값을 여러 수집 서버가 함께 보내면(그곳만 0) 한 곳만 꺼서는 풀리지 않는다고 밝힌다', () => {
    const t = V.saturationText({ short: { h: 2000, t: 0 }, sources: [{ source: 'collector:fa', values: 20000, only: 0 }, { source: 'collector:fb', values: 20000, only: 0 }] }).text;
    expect(t).toContain('수집 서버 ‘fa’ 20,000건(그곳만 0) · 수집 서버 ‘fb’ 20,000건(그곳만 0).');
    expect(t).toContain('한 곳만 꺼서는 풀리지 않습니다 — 같은 값을 여러 수집 서버가 함께 보냅니다.');
  });
  it('[W02] 값이 0 · 못 읽음인 보내는 곳은 싣지 않는다 · 앞 3곳만', () => {
    const t = V.saturationText({ short: { h: 1, t: 0 }, sources: [{ source: 'collector:z', values: 0, only: 0 }, { source: 'collector:n', values: null }, { source: 'collector:a', values: 3, only: 1 },
      { source: 'collector:b', values: 2, only: 1 }, { source: 'collector:c', values: 1, only: 1 }, { source: 'collector:d', values: 1, only: 1 }] }).text;
    expect(t).not.toContain('‘z’'); expect(t).not.toContain('‘n’'); expect(t).not.toContain('‘d’');
    expect(t).toContain('수집 서버 ‘a’ 3건(그곳만 1) · 수집 서버 ‘b’ 2건(그곳만 1) · 수집 서버 ‘c’ 1건(그곳만 1).');
  });
  it('문구에 백틱 · 영문 대문자 변환이 없다', () => {
    const t = V.saturationText({ short: { h: 1, t: 1 }, sources: [{ source: 'collector:x', values: 1, only: 1 }] }).text;
    expect(t).not.toContain('`');
  });
});

describe('9회차 F2 · F6: 기록 관리 창 배선', () => {
  it('F2: 지우기 시작에서 앞 결과 문구를 지운다 · 보낸 값은 다시 읽기 전에 목록에서 빼고 고른 것을 비운다', () => {
    const f = seen.slice(seen.indexOf('const forget = async'), seen.indexOf('const toggle ='));
    expect(f).toContain("setBusy(true); setErr(null); setMsg('');");
    // 22회차: 다시 읽기(reload)는 forgetFlow 가 `sent` 다음에 부른다(동작은 rackViewR22fix1205) — 여기서는 `sent` 안의 순서 · reload 가 keepMsg 인지
    const iSent = f.indexOf('sent: (r) => {'); const iSet = f.indexOf('setList((l) =>'); const iSel = f.indexOf('setSel(new Set());', iSet); const iFail = f.indexOf('fail: (e) =>');
    expect(iSent > 0 && iSet > iSent && iSel > iSet && iFail > iSel).toBe(true);
    expect(f).toContain('reload: () => load({ keepMsg: true }),');
    expect(f).toContain('setList((l) => seenAfterForget(l, items));');   // 33회차: 빼기는 순수 함수로(동작은 rackViewR33fix1208)
  });
  it('F6: 포화 안내 줄은 끊을 자리 없는 id 도 줄을 바꾼다', () => {
    expect(seen).toContain("<div role=\"alert\" style={{ fontSize: 12, color: 'var(--red)', lineHeight: 1.6, overflowWrap: 'anywhere' }}>{sat.text}</div>");
  });
});

// 아이실론 OneFS 내장 메뉴(v3.88.0) — 화면 판정 · 문구(onefsText.js).
import { describe, it, expect } from 'vitest';
import {
  getPath, rowsOf, pickColumns, bytesText, epochText, cellText, sortValue, objectOf, objectRows, editFields, diffChanges, initialForm,
  resultTitle, RESULT_TEXT, waitMs,
} from './onefsText.js';

describe('행 · 열', () => {
  it('flatten — 노드 안 드라이브를 펼치고 @lnn 을 붙인다', () => {
    const rows = rowsOf({ list: 'nodes', flatten: 'drives' }, { nodes: [{ lnn: 2, drives: [{ baynum: 1 }, { baynum: 2 }] }, { lnn: 3, drives: [{ baynum: 1 }] }] });
    expect(rows.map((r) => `${r['@lnn']}:${r.baynum}`)).toEqual(['2:1', '2:2', '3:1']);
  });
  it('카탈로그 열 중 응답에 없는 열은 빼고, 하나도 없으면 응답의 스칼라 칸으로(지어내지 않는다)', () => {
    const tab = { columns: [{ f: 'name', l: '이름' }, { f: 'usage.fslogical', l: '사용' }] };
    expect(pickColumns(tab, [{ name: 'a' }])).toMatchObject({ auto: false, dropped: 1 });
    const auto = pickColumns(tab, [{ zz: 1, id: 7, nested: { a: 1 } }]);
    expect(auto.auto).toBe(true);
    expect(auto.columns.map((c) => c.f)).toEqual(['id', 'zz']);
    expect(getPath({ a: { b: 3 } }, 'a.b')).toBe(3);
  });
});

describe('값 문구 — 못 읽음은 —(0 으로 쓰지 않는다)', () => {
  it('바이트 · 시각', () => {
    expect(bytesText(1024 ** 4 * 3)).toBe('3.0 TiB');
    expect(bytesText(null)).toBe('—');
    expect(bytesText('')).toBe('—');
    expect(epochText(0)).toBe('—');
    expect(epochText(null)).toBe('—');
    expect(epochText(1765584000)).toMatch(/^2025-12-1[23] /);
  });
  it('권한 · 배열 · 불리언 · 객체', () => {
    expect(cellText([{ permission: 'full', permission_type: 'allow', trustee: { name: 'Everyone' } }], 'smbperms')).toBe('Everyone full');
    expect(cellText(true)).toBe('예');
    expect(cellText([])).toBe('—');
    expect(cellText(undefined, 'bytes')).toBe('—');
    expect(sortValue(null, 'bytes')).toBe('');
    expect(sortValue(2048, 'bytes')).toBe('2048');
  });
});

describe('일반 수정 양식 — 서버 plan.cleanChanges 와 같은 범위', () => {
  it('{ settings:{…} } 를 벗기고 스칼라 · 글자 배열만 수정 칸', () => {
    const obj = objectOf({ settings: { a: 'x', n: 3, b: true, arr: ['p', 'q'], nested: { z: 1 }, id: 9 } });
    expect(objectRows(obj).filter((r) => r.editable).map((r) => r.k)).toEqual(['a', 'arr', 'b', 'n']);
    const fields = editFields(obj);
    const d = diffChanges(fields, { a: 'x', n: '4', b: false, arr: 'p\nr' });
    expect(d.changes).toEqual({ n: 4, b: false, arr: ['p', 'r'] });
    expect(diffChanges(fields, { n: 'abc' }).error.field).toBe('n');
  });
  it('양식 초기값 — 예/아니오는 기본값, 나머지는 기본값 또는 빈 글자', () => {
    expect(initialForm([{ k: 'a', t: 'bool', def: true }, { k: 'b', t: 'text' }, { k: 'c', t: 'select', def: 'x' }])).toEqual({ a: true, b: '', c: 'x' });
  });
});

describe('결과 문구 · 시한', () => {
  it('결과 모름 · 장비 응답 코드 · 데모', () => {
    expect(resultTitle({ ok: false, code: 'unknown' })).toBe(RESULT_TEXT.unknown);
    expect(resultTitle({ ok: false, code: 'http-404' })).toBe('장비 응답 404');
    expect(resultTitle({ ok: true, synthesized: true })).toMatch(/데모/);
  });
  it('서버가 준 대기 시간으로 기다린다(숫자를 박지 않는다)', () => {
    expect(waitMs({ pickupMs: 1000, resultMs: { read: 2000 } }, 'read')).toBe(18000);
  });
});

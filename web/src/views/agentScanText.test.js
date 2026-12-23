import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { countText, durationText, strField, foldRowText } from './agentScanText.js';

describe('agentScanText (v2.598 CENTRAL-03)', () => {
  it('유한한 숫자만 글자로, null·객체·문자열은 —(0 으로 칠하지 않는다)', () => {
    expect(countText(0)).toBe('0');
    expect(countText(12)).toBe('12');
    expect(countText(null)).toBe('—');
    expect(countText(undefined)).toBe('—');
    expect(countText({ a: 1 })).toBe('—');
    expect(countText('3')).toBe('—');
    expect(countText(NaN)).toBe('—');
  });
  it('소요 시간은 양수일 때만', () => {
    expect(durationText(12_000)).toBe(' · 12s');
    expect(durationText(null)).toBe('');
    expect(durationText({ x: 1 })).toBe('');
  });
  it('found 글자 필드는 문자열만', () => {
    expect(strField('10.0.0.1')).toBe('10.0.0.1');
    expect(strField({ $: 1 })).toBe('');
    expect(strField(7)).toBe('');
  });
  it('AgentScans.jsx 가 스캔 수치를 헬퍼 없이 그리지 않는다', () => {
    const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'AgentScans.jsx'), 'utf8');
    for (const k of ['foundCount', 'scanned', 'unreachable', 'notIdrac', 'authFailed']) {
      expect(src).not.toMatch(new RegExp(`\\{r\\.${k}\\}`));
      expect(src).toMatch(new RegExp(`countText\\(r\\.${k}\\)`));
    }
  });
});

describe('옛 배정 옮기기 한 줄(v3.128)', () => {
  it('막힘 · 이미 있는 대역 · 새 대역', () => {
    expect(foldRowText({ block: '법인을 정하세요.' })).toBe('옮길 수 없음 — 법인을 정하세요.');
    expect(foldRowText({ action: 'merge', rangeName: 'A', fill: true })).toBe('같은 대역(A)이 이미 있어 배정만 지웁니다 · 그 대역에 없는 계정을 채웁니다');
    expect(foldRowText({ action: 'create', enabled: false, hasPassword: false })).toBe('새 대역으로 만듭니다 · 꺼진 채로 · 비밀번호가 없어 대역에서 다시 입력해야 합니다');
  });
});

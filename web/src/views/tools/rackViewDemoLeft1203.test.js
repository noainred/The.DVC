// 랙 실장도 데모(mock) 원장 — 실서비스에 남은 데모 장비 안내(2026-12-03 반증 D5 · 서버 server/test/demoRack1203.test.js ⑪).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { demoLeftText } from './rackView.js';

const here = path.dirname(new URL(import.meta.url).pathname);
const CORPS = [{ id: 'kr', name: '한국' }, { id: 'pl', name: '폴란드' }, { id: 'us', name: '미국' }];

describe('demoLeftText — 남은 데모 장비 안내', () => {
  it('없으면 빈 글(안내 줄을 그리지 않는다) · 0대 · 형식이 틀린 항목은 무시', () => {
    expect(demoLeftText(undefined, CORPS, 'kr')).toBe('');
    expect(demoLeftText([], CORPS, 'kr')).toBe('');
    expect(demoLeftText([{ corpId: 'kr', places: 0 }, null, { places: 3 }], CORPS, 'kr')).toBe('');
  });
  it('지금 법인이 있으면 앞에 · 다른 법인은 이름 · 대수로', () => {
    const t = demoLeftText([{ corpId: 'pl', places: 4 }, { corpId: 'kr', places: 12 }], CORPS, 'kr');
    expect(t.startsWith('이 법인(한국) 원장에 데모(mock) 때 넣은 장비 12대가 남아 있습니다.')).toBe(true);
    expect(t).toContain('다른 법인에도 남아 있습니다: 폴란드 4대.');
    expect(t).toContain('그 장비를 빼면 이 안내가 사라집니다');
  });
  it('지금 법인에는 없으면 남은 법인 목록만 · 6곳부터는 줄여 쓴다 · 목록에 없는 법인은 id', () => {
    const list = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) => ({ corpId: id, places: i + 1 }));
    const t = demoLeftText(list, CORPS, 'kr');
    expect(t.startsWith('데모(mock) 때 넣은 장비가 남은 법인: a 1대 · b 2대 · c 3대 · d 4대 · e 5대 외 2곳.')).toBe(true);
    expect(t).not.toContain('이 법인(');
  });
  it('문구 규칙: 백틱 없음', () => {
    expect(demoLeftText([{ corpId: 'kr', places: 1 }], CORPS, 'kr')).not.toContain('`');
  });
  it('화면 배선: 목록 응답의 demoLeft 를 지금 법인과 함께 넘겨 안내 줄로 그린다', () => {
    const tool = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
    expect(tool).toMatch(/const demoNote = demoLeftText\(tree\.demoLeft, corps, corpId\);/);
    expect(tool).toMatch(/\{demoNote \? <div role="status"/);
  });
});

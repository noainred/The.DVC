import { describe, it, expect } from 'vitest';
import {
  countsText, stateCell, failText, chipFilter, chipCounts, deviceTiles, pairText, noteText, diffSummary, historyText, keyText,
  cvpRowText, groupTitle, groupDelta, cfgSettingsPayload, cfgSettingsToForm, timeText, CFG_NOTE, CHIPS,
} from './cvpCfgText.js';
import { TAB_GROUPS, TAB_KEYS } from './cvpNetText.js';

describe('CVP 설정 백업 문구(v3.60)', () => {
  it('설정 백업 탭은 변경 · 준수 묶음에 있고 기존 탭 키는 그대로', () => {
    const g = TAB_GROUPS.find((x) => x.name === '변경 · 준수');
    expect(g.tabs.map((t) => t[0])).toEqual(['compare', 'cfgbak', 'compliance']);
    for (const k of ['overview', 'devices', 'compare', 'compliance', 'settings']) expect(TAB_KEYS).toContain(k);
  });
  it('변경 수 글자 — 같으면 ‘같음’ · 비밀 줄은 따로 · 값이 없으면 ‘—’', () => {
    expect(countsText({ add: 4, del: 2, sec: 1 })).toBe('+4 −2 · 비밀 1');
    expect(countsText({ add: 0, del: 0, sec: 2 })).toBe('비밀 2');
    expect(countsText({ add: 0, del: 0, sec: 0 })).toBe('같음');
    expect(countsText(null)).toBe('—');
  });
  it('받지 못한 장비는 같음이 아니다 — 사유와 마지막으로 받은 때', () => {
    const d = { state: 'fail', err: '시간 초과', lastOkAt: null };
    expect(stateCell(d).label).toBe('받지 못함');
    expect(failText(d)).toContain('마지막으로 받은 때 없음');
    expect(stateCell({ state: 'diff', vsBase: { add: 1, del: 1, sec: 0 } }).label).toBe('+1 −1');
    expect(stateCell({ state: 'weird' }).label).toBe('비교 못 함');
  });
  it('칩 거르기와 개수는 같은 판정', () => {
    const devs = [{ state: 'diff' }, { state: 'same', changedRecent: true }, { state: 'fail' }, { state: 'nobase' }, { state: 'same' }];
    const c = chipCounts(devs);
    expect(c).toEqual({ all: 5, diff: 1, recent: 1, fail: 1, nobase: 1 });
    for (const [k] of CHIPS) expect(chipFilter(devs, k).length).toBe(c[k]);
  });
  it('타일 · 비교 문구', () => {
    expect(deviceTiles({ total: 10, backedUp: 8 })[0][1]).toBe('8 / 10');
    expect(pairText({ mode: 'prev', a: { seenAt: 1 }, b: { seenAt: 2 } })).toMatch(/^직전 .+ ↔ {2}지금/);
    expect(noteText({ note: 'nobase' })).toContain('기준으로 삼은 판이 없습니다');
    expect(noteText({ note: 'first' })).toContain('첫 판');
    expect(diffSummary({ add: 0, del: 0, sec: 0, unk: 3 })).toContain('비교할 수 없습니다');
    expect(diffSummary({ add: 2, del: 1, sec: 1, approx: true })).toContain('순서를 보지 않는 비교');
    expect(historyText({ rekey: true })).toContain('지문 키 세대만');
    expect(historyText({ first: true })).toContain('첫 판');
    expect(keyText({ gen: null, error: '키 파일이 손상됐습니다' })).toContain('비교할 수 없음');
    expect(cvpRowText({ errKind: 'no-path', err: 'cvpservice HTTP 404' })).toContain('조회 경로를 찾지 못했습니다');
    expect(groupTitle({ devicesTotal: 12, kinds: ['mgmt'] })).toContain('같은 변경이 12대에');
    expect(groupDelta({ add: 2, del: 0, sec: 0 })).toBe('+2 −0');
  });
  it('설정 폼 — 빈 칸은 보내지 않는다(서버가 이전 값 유지) · 시각 모양만', () => {
    const f = cfgSettingsToForm({ enabled: true, runAt: '03:30', retentionDays: 400, maxVersions: 60 });
    expect(cfgSettingsPayload({ ...f, retentionDays: '', maxVersions: '90', runAt: '25:99' })).toEqual({ enabled: true, mailDaily: false, mailAt: '09:10', maxVersions: 90 });
  });
  it('문구 규칙 — 백틱 없음 · 시각 없으면 —', () => {
    expect(CFG_NOTE.includes('`')).toBe(false);
    expect(timeText(null)).toBe('—');
  });
});

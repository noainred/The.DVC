// v3.100 물리서버 관리 — 글자·필터·묶음·CSV(순수). 판정은 서버가 하고 여기서는 다시 계산하지 않는다.
import { describe, it, expect } from 'vitest';
import {
  ALL_CORPS, filterRows, splitIssues, groupRows, corpChips, partChips, summaryOf, wattsNote, inletNote, bmcUrl, csvOf,
  parseSavedViews, savedViewLabel, BUILTIN_VIEWS, pctText, tempText, kwText, wattsText, locationText, whyText,
} from './physicalServersText.js';

const row = (o) => ({ key: `l:${o.id}`, name: o.id, serviceTag: '', host: '', model: '', corpId: 'kr', corpName: '한국', site: '', kind: 'virt', status: 'ok', why: [], cpu: null, inlet: null, watts: null, powerState: null, parts: null, ...o });

describe('physicalServersText', () => {
  it('못 읽은 값은 — 이고 단위를 붙이지 않는다(0 으로 바꾸지 않는다)', () => {
    expect(pctText(null)).toBe('—'); expect(tempText(null)).toBe('—'); expect(kwText(null)).toBe('—'); expect(wattsText(null)).toBe('—');
    expect(pctText(0)).toBe('0%'); expect(tempText(23.46)).toBe('23.5℃'); expect(kwText(1234)).toBe('1.2 kW');
  });

  it('필터 — 법인·상태·구분·검색·기본 보기를 함께 적용, 못 읽은 CPU 는 CPU 70% 보기에 들지 않는다', () => {
    const rows = [
      row({ id: 'a', cpu: 80, serviceTag: 'ABC1' }), row({ id: 'b', cpu: null }), row({ id: 'c', cpu: 90, corpId: 'pl' }),
      row({ id: 'd', status: 'fault', kind: 'baremetal', model: 'PowerEdge R760' }), row({ id: 'e', powerState: 'off', inlet: 29 }),
    ];
    const cpu70 = BUILTIN_VIEWS.filter((v) => v.id === 'cpu70');
    expect(filterRows(rows, { corp: 'kr', views: cpu70 }).map((r) => r.id)).toEqual(['a']);
    expect(filterRows(rows, { corp: ALL_CORPS, views: cpu70 }).map((r) => r.id)).toEqual(['a', 'c']);
    expect(filterRows(rows, { status: 'fault' }).map((r) => r.id)).toEqual(['d']);
    expect(filterRows(rows, { kind: 'baremetal' }).map((r) => r.id)).toEqual(['d']);
    expect(filterRows(rows, { q: 'abc' }).map((r) => r.id)).toEqual(['a']);
    expect(filterRows(rows, { q: 'r760' }).map((r) => r.id)).toEqual(['d']);
    expect(filterRows(rows, { views: BUILTIN_VIEWS.filter((v) => v.id !== 'cpu70') }).map((r) => r.id)).toEqual(['e']);
  });

  it('확인이 필요한 서버는 장애 → 주의 → 못 읽음 순, 정상은 따로', () => {
    const { issues, ok } = splitIssues([row({ id: 'z', status: 'unknown' }), row({ id: 'y', status: 'ok' }), row({ id: 'x', status: 'warn' }), row({ id: 'w', status: 'fault' })]);
    expect(issues.map((r) => r.id)).toEqual(['w', 'x', 'z']);
    expect(ok.map((r) => r.id)).toEqual(['y']);
  });

  it('정상 묶음 — 평균 CPU·전력은 읽은 서버만, 일부만 읽었으면 부분 합', () => {
    const g = groupRows([row({ id: 'a', site: 'DC1', cpu: 10, watts: 300 }), row({ id: 'b', site: 'DC1', cpu: null, watts: null }), row({ id: 'c', site: 'DC2' })], 'site');
    expect(g[0]).toMatchObject({ label: 'DC1', count: 2, cpuAvg: 10, watts: 300, wattsPartial: true });
    expect(g[1]).toMatchObject({ label: 'DC2', count: 1, cpuAvg: null, watts: null, wattsPartial: false });
    expect(groupRows([row({ id: 'a' })], 'corp')[0].label).toBe('한국');
    expect(locationText(row({ id: 'q' }))).toBe('—');
    expect(groupRows([row({ id: 'q' })], 'site')[0].label).toBe('(위치 정보 없음)');
  });

  it('법인 칩 — 전체 법인이 맨 앞, 서버가 정한 순서 그대로', () => {
    const chips = corpChips({ totals: { total: 3, fault: 1, warn: 0, unknown: 1 }, corps: [{ id: 'pl', name: '폴란드', total: 1, fault: 1 }, { id: 'kr', name: '한국', total: 2, unknown: 1 }] });
    expect(chips.map((c) => c.id)).toEqual([ALL_CORPS, 'pl', 'kr']);
    expect(chips[0].total).toBe(3);
  });

  it('KPI 는 서버 요약을 그대로 쓴다 · 부분 합 문구', () => {
    const data = { totals: { total: 5 }, corps: [{ id: 'kr', total: 2 }] };
    expect(summaryOf(data, ALL_CORPS).total).toBe(5);
    expect(summaryOf(data, 'kr').total).toBe(2);
    expect(summaryOf(data, 'none')).toBe(null);
    expect(wattsNote({ total: 4, watts: 900, wattsPartial: true, wattsMeasured: 3, wattsUnread: 1 })).toBe('부분 합 · 3대 측정 · 1대 못 읽음');
    expect(wattsNote({ total: 4, watts: null })).toBe('4대 모두 못 읽음');
    expect(inletNote({ total: 4, inletAvg: 24, inletMeasured: 2, inletUnread: 2 })).toBe('2대 평균 · 2대 못 읽음');
  });

  it('부품 칩 — 이상 종류만, 시안 순서(전원·디스크·메모리·팬) 먼저, 판정 못 하면 없음', () => {
    expect(partChips({ judged: true, badKinds: { fan: 'warn', cpu: 'fault', psu: 'fault' } }).map((c) => c.text)).toEqual(['전원', '팬', 'CPU']);
    expect(partChips({ judged: false, badKinds: { psu: 'fault' } })).toEqual([]);
    expect(partChips(null)).toEqual([]);
  });

  it('iDRAC 주소 — 스킴·꼬리 슬래시 정리, 이상한 값은 링크를 만들지 않는다', () => {
    expect(bmcUrl('https://10.1.1.1/')).toBe('https://10.1.1.1');
    expect(bmcUrl('10.1.1.1')).toBe('https://10.1.1.1');
    expect(bmcUrl('')).toBe('');
    expect(bmcUrl('10.1.1.1" onmouseover=x')).toBe('');
  });

  it('CSV — 못 읽은 값은 빈 칸, 수식 시작 문자는 막는다', () => {
    const t = csvOf([row({ id: '=cmd', status: 'fault', why: ['part-fault'], parts: { judged: true, badKinds: { psu: 'fault' } } })]);
    const line = t.split(/\r?\n/)[1];
    expect(line.startsWith('장애,')).toBe(true);
    expect(line).not.toContain(',=cmd');
    expect(line).toContain('전원');
    expect(whyText(row({ id: 'a', status: 'warn', why: ['inlet-high'] }))).toContain('27℃');
  });

  it('저장한 보기 — 손상·다른 모양은 버리고, 알려진 값만 받는다', () => {
    expect(parseSavedViews('not json')).toEqual([]);
    expect(parseSavedViews('{"a":1}')).toEqual([]);
    const v = parseSavedViews(JSON.stringify([{ id: 'v1', label: '장애', status: 'fault', kind: 'evil', q: 'x' }, { id: 3 }]));
    expect(v).toEqual([{ id: 'v1', label: '장애', status: 'fault', kind: 'all', q: 'x' }]);
    expect(savedViewLabel({ status: 'warn', kind: 'baremetal', q: 'r7' })).toBe('주의 · 베어메탈 · ‘r7’');
    expect(savedViewLabel({})).toBe('전체');
  });
});

// powerHistText.test.js — v3.39.0 VM 전원 이력 화면 문구 · 달력 계산(지역 시각 기준 — 시험도 지역 생성자로 만든다).
import { describe, it, expect } from 'vitest';
import {
  durText, durRangeText, whenText, selectedDayKey, lastOffSub, lastOnSub, clipSegs, sumsOf, onRatio, pctText, dayBarStyle, ratioBarStyle, monthsBack, monthCells, pickedMonthStart, monthBackfilled, transOnDay, sumsText, factText, currentText, defaultDayKey, dayKey,
} from './powerHistText.js';
import { normObjTab, POWER_TAB } from '../vcd/objTabs.js';

const H = 3_600_000;
const D = 24 * H;
const at = (y, m, d, h = 0, mi = 0) => new Date(y, m - 1, d, h, mi).getTime();

describe('길이 · 시각 글', () => {
  it('durText — 일 · 시간 · 분, 값이 없으면 —', () => {
    expect(durText(3 * D + 4 * H)).toBe('3일 4시간');
    expect(durText(5 * H + 20 * 60_000)).toBe('5시간 20분');
    expect(durText(7 * 60_000)).toBe('7분');
    expect(durText(null)).toBe('—');
    expect(durText('')).toBe('—');
  });
  it('durRangeText — 위 끝 모르면 이상 · 같으면 하나 · 아니면 범위', () => {
    expect(durRangeText(0, 24 * H)).toBe('0분 ~ 1일');
    expect(durRangeText(2 * H, null)).toBe('2시간 이상');
    expect(durRangeText(2 * H, 2 * H + 30_000)).toBe('2시간');
    expect(durRangeText(null, 5)).toBe('—');
  });
  it('whenText — 정확하면 시각 · 아니면 사이(같은 날은 시:분만)', () => {
    expect(whenText({ ts: at(2026, 3, 8, 19, 20), exact: true })).toBe('2026-03-08 19:20');
    expect(whenText({ ts: at(2026, 3, 8, 12), lo: at(2026, 3, 8, 6) })).toBe('2026-03-08 06:00 ~ 12:00 사이');
    expect(whenText({ ts: at(2026, 3, 9, 0, 10), lo: at(2026, 3, 8, 23, 50) })).toBe('2026-03-08 23:50 ~ 03-09 00:10 사이');
  });
});

describe('합 · 비율 — 경계 불확실 · 기록 없음은 분모에서 뺀다', () => {
  const segs = [
    { a: at(2026, 3, 8), b: at(2026, 3, 8, 19, 20), st: 'on' },
    { a: at(2026, 3, 8, 19, 20), b: at(2026, 3, 8, 19, 30), st: 'est' },
    { a: at(2026, 3, 8, 19, 30), b: at(2026, 3, 9, 6), st: 'off' },
    { a: at(2026, 3, 9, 6), b: at(2026, 3, 9, 8), st: 'unk' },
  ];
  it('하루로 자른 합', () => {
    const s = sumsOf(clipSegs(segs, at(2026, 3, 8), at(2026, 3, 9)));
    expect(s.on).toBe(19 * H + 20 * 60_000);
    expect(s.est).toBe(10 * 60_000);
    expect(s.off).toBe(4 * H + 30 * 60_000);
    expect(onRatio(s)).toBeCloseTo((19 * 60 + 20) / (24 * 60 - 10), 6);
  });
  it('판정된 시간이 없으면 비율은 null(0% 가 아니다)', () => {
    expect(onRatio({ on: 0, off: 0, est: 5, unk: 9 })).toBe(null);
    expect(pctText(null)).toBe('—');
    expect(ratioBarStyle({ on: 0, off: 0, est: 0, unk: 0 })).toBe(null);
  });
  it('sumsText — 0 인 것은 뺀다', () => {
    expect(sumsText({ on: 2 * H, off: 0, est: 0, unk: H })).toBe('켜짐 2시간 · 판정 못함 1시간');
  });
  it('하루 띠 — 0시→24시 비율로 칠하고 빈 앞부분은 투명', () => {
    const a = at(2026, 3, 8); const b = at(2026, 3, 9);
    const st = dayBarStyle([{ a: a + 12 * H, b, st: 'off' }], a, b);
    expect(st.backgroundImage).toContain('transparent 0% 50.00%');
    expect(st.backgroundImage).toContain('var(--pwh-off) 50.00% 100.00%');
    expect(dayBarStyle([], a, b)).toBe(null);
  });
});

describe('달력', () => {
  it('monthsBack — 오래된 달부터 12개 · offset 은 그만큼 앞으로', () => {
    const ms = monthsBack(at(2026, 11, 25, 16), 12);
    expect(ms).toHaveLength(12);
    expect([ms[0].y, ms[0].m, ms[11].y, ms[11].m]).toEqual([2025, 12, 2026, 11]);
    const back = monthsBack(at(2026, 11, 25, 16), 12, 12);
    expect([back[0].y, back[0].m, back[11].m]).toEqual([2024, 12, 11]);
  });
  it('monthCells — 첫 주 빈칸 · 기록 전 · 미래 · 바뀐 날', () => {
    const now = at(2026, 3, 20, 10);
    const segs = [
      { a: at(2026, 3, 5), b: at(2026, 3, 8, 19, 20), st: 'on' },
      { a: at(2026, 3, 8, 19, 20), b: now, st: 'off' },
    ];
    const m = monthsBack(now, 1)[0];
    const c = monthCells(m, segs, now);
    expect(c.blanks).toBe(new Date(2026, 2, 1).getDay());
    expect(c.days).toHaveLength(31);
    expect(c.days[0].none).toBe(true);          // 3월 1일 — 기록 전
    expect(c.days[7].changed).toBe(true);       // 3월 8일 — 켜짐 → 꺼짐
    expect(c.days[8].changed).toBe(false);
    expect(c.days[20].future).toBe(true);       // 3월 21일
    expect(c.days[19].future).toBe(false);      // 오늘(진행 중)
    expect(c.sums.off).toBe(now - at(2026, 3, 8, 19, 20));
    expect(c.days[7].aria).toContain('3월 8일');
  });
  it('선택된 날 — 범위 끝(다음 달 1일 0시)은 포함하지 않는다', () => {
    const to = at(2025, 12, 1);   // 이전 12개월 창의 끝 = 2025-12-01 0시
    expect(selectedDayKey(null, [], { to, now: at(2026, 11, 26, 9) })).toBe('2025-11-30');
    expect(selectedDayKey('2025-05-01', [], { to, now: at(2026, 11, 26) })).toBe('2025-05-01');
    expect(selectedDayKey(null, [], { to: at(2026, 11, 26, 9), now: at(2026, 11, 26, 9) })).toBe('2026-11-26');
  });
  it('지금 글 — 기록이 아직 없으면 0 이 아니라 아직 없음', () => {
    expect(currentText({ recordStart: null, current: null }, at(2026, 11, 26)).head).toBe('아직 기록 없음');
  });
  it('monthBackfilled — 소급 기간과 겹치는 달만(월 제목 · 소급 — v3.134.0)', () => {
    const now = at(2026, 12, 25, 11);
    const ms = monthsBack(now, 12);
    const bf = { from: at(2026, 5, 6), to: at(2026, 10, 11, 9) };
    const hit = ms.filter((m) => monthBackfilled(m, bf, now)).map((m) => m.m);
    expect(hit).toEqual([5, 6, 7, 8, 9, 10]);   // 화면 점검 결함: 소급 구간이 이어진 11월까지 붙었다
    expect(ms.filter((m) => monthBackfilled(m, { from: at(2026, 11, 20), to: null }, now)).map((m) => m.m)).toEqual([11, 12]);   // 아직 관측 전 → 지금까지
    expect(monthBackfilled(ms[0], null, now)).toBe(false);
    expect(monthBackfilled(ms[0], { from: null, to: null }, now)).toBe(false);
    expect(monthBackfilled(ms[10], { from: at(2026, 5, 6), to: at(2026, 11, 1) }, now)).toBe(false);   // 끝이 그 달 첫날 0시면 겹치지 않는다
  });
  it('transOnDay — 이벤트는 그 날만 · 관측 창 전환은 창이 걸친 날에도(v3.134.0)', () => {
    const d18 = [at(2026, 5, 18), at(2026, 5, 19)];
    const d19 = [at(2026, 5, 19), at(2026, 5, 20)];
    const win = { ts: at(2026, 5, 19), lo: at(2026, 5, 18, 12), exact: false };
    expect(transOnDay(win, ...d18)).toBe(true);    // 화면 점검 결함: 바뀐 날(05-18)인데 목록이 비었다
    expect(transOnDay(win, ...d19)).toBe(true);
    expect(transOnDay(win, at(2026, 5, 17), at(2026, 5, 18))).toBe(false);
    const ev = { ts: at(2026, 5, 19), lo: at(2026, 5, 18, 12), exact: true };
    expect(transOnDay(ev, ...d18)).toBe(false);    // 정확한 시각은 창을 보지 않는다
    expect(transOnDay(ev, ...d19)).toBe(true);
    expect(transOnDay({ ts: at(2026, 5, 18, 9) }, ...d18)).toBe(true);
  });
  it('좁은 화면의 한 달 — 고른 달 → 선택한 날의 달 → 최근 달(v3.134.0 · 시안 ④)', () => {
    const now = at(2026, 11, 25, 16);
    const months = monthsBack(now, 12).map((m) => ({ ...m, ...monthCells(m, [], now) }));
    const last = months[11].start;
    expect(pickedMonthStart(months, null, null)).toBe(last);
    expect(pickedMonthStart(months, null, '2026-03-08')).toBe(at(2026, 3, 1));
    expect(pickedMonthStart(months, at(2026, 1, 1), '2026-03-08')).toBe(at(2026, 1, 1));   // 고른 달이 먼저
    expect(pickedMonthStart(months, at(2024, 1, 1), '2026-03-08')).toBe(at(2026, 3, 1));   // 창 밖의 고른 달은 무시
    expect(pickedMonthStart(months, null, '2019-01-01')).toBe(last);                       // 창 밖의 날 → 최근 달
    expect(pickedMonthStart([], null, null)).toBe(null);
  });
  it('기본 선택 날 — 최근 전환의 날 · 없으면 기준일', () => {
    expect(defaultDayKey([{ ts: at(2026, 11, 12, 8, 15) }], at(2026, 11, 25))).toBe('2026-11-12');
    expect(defaultDayKey([], at(2026, 11, 25, 9))).toBe(dayKey(at(2026, 11, 25)));
  });
});

describe('사실 글 — 기록 시작 전은 날짜를 지어내지 않는다', () => {
  it('factText', () => {
    expect(factText({ before: at(2025, 12, 1) }).main).toBe('기록 시작 전');
    expect(factText({ ts: at(2026, 2, 23, 14, 5), exact: true, user: 'VSPHERE.LOCAL\\ops' })).toEqual({ main: '2026-02-23 14:05', sub: 'vCenter 이벤트 · VSPHERE.LOCAL\\ops' });
    expect(factText({ ts: at(2026, 2, 23, 14, 10), lo: at(2026, 2, 23, 14), src: 'watch' }, { watchMs: 600_000 }).sub).toBe('포탈 관측 · 시각 오차 최대 10분');
    expect(factText(null).main).toBe('기록 없음');
  });
  it('관측이 끊겼으면 마지막으로 본 상태 · 목록에 나타난 것은 Power On 이 아니다 · 오차는 창 폭으로', () => {
    const now = at(2026, 11, 26, 9);
    const st = currentText({ recordStart: 1, current: { state: 'on', ts: at(2026, 11, 1), seenTs: at(2026, 11, 23, 9), stale: true } }, now);
    expect(st.head).toBe('마지막으로 본 상태 · 켜짐');
    expect(st.since).toBe('2026-11-23 09:00 이후 관측 없음(3일)');
    expect(currentText({ recordStart: 1, current: { state: 'on', ts: at(2026, 11, 20), lo: at(2026, 11, 19, 23, 50), appeared: true } }, now).head).toBe('켜짐 · 6일 9시간 이상');
    expect(factText({ ts: at(2026, 11, 20), lo: at(2026, 11, 19, 23, 50), appeared: true }).sub).toContain('목록에 처음 보인 시각');
    expect(factText({ ts: at(2026, 11, 20, 12), lo: at(2026, 11, 19, 12), src: 'watch' }, { watchMs: 600_000 }).sub).toBe('포탈 관측 · 시각 오차 최대 1일');
  });
  it('카드 보조 문구는 머리글과 같은 판정 — 관측 끊김 · 목록에 나타남 · 끊김 포함 시간(2회차 N3)', () => {
    const now = at(2026, 11, 26, 9);
    const stale = { current: { state: 'on', ts: at(2026, 11, 1), seenTs: at(2026, 11, 23, 9), stale: true }, lastOn: { ts: at(2026, 11, 1) } };
    expect(lastOnSub(stale, { sub: 'x' }, now)).toBe('마지막 관측(2026-11-23 09:00)까지 켜져 있었음');
    expect(lastOnSub({ current: { state: 'on', ts: at(2026, 11, 20), appeared: true } }, { sub: '나타남' }, now)).toBe('나타남');
    expect(lastOnSub({ current: { state: 'on', ts: at(2026, 11, 20) } }, { sub: 'x' }, now)).toBe('6일 9시간째 켜져 있음');
    expect(lastOffSub({ lastOff: { ts: at(2026, 11, 20), appeared: true }, current: { state: 'off' } }, now)).toContain('꺼진 채 목록에 나타남');
    expect(lastOffSub({ lastOff: { ts: at(2026, 11, 20) }, current: { state: 'off', stale: true, seenTs: at(2026, 11, 22) } }, now)).toBe('꺼진 뒤 마지막 관측까지 2일 — 그 뒤는 관측 없음');
    expect(currentText({ recordStart: 1, current: { state: 'on', ts: at(2026, 11, 1), unknownMs: 5 * H } }, now).since).toContain('그 사이 기록 없음 5시간 포함');
    expect(currentText({ recordStart: 1, current: { state: 'off', ts: now + 2 * D } }, now).head).toBe('꺼짐 · 0분째');
  });
  it('currentText — 진행 시간 · 시작을 모르면 이상', () => {
    const now = at(2026, 11, 25, 16);
    expect(currentText({ current: { state: 'off', ts: at(2026, 10, 29, 16), exact: true } }, now).head).toBe('꺼짐 · 27일째');
    expect(currentText({ current: { state: 'on', before: at(2026, 11, 1, 16) } }, now).head).toBe('켜짐 · 24일 이상');
    expect(currentText({ current: null, gone: true }, now).head).toBe('지금 목록에 없음');
  });
});

describe('개체 보기 탭 키', () => {
  it("'power' 는 VM 에만 — 호스트는 요약으로", () => {
    expect(POWER_TAB.k).toBe('power');
    expect(normObjTab('vm', 'power')).toBe('power');
    expect(normObjTab('host', 'power')).toBe('summary');
  });
});

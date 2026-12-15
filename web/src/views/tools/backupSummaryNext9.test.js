// backupSummaryNext9.test.js — 보안 잔여 11-27 화면 반증 9회차 N9-2(v2.837 부터): Summary Bareos 카드 '다음 회차'.
//   예약 보류 중(서버 bareosGroupsHeld — 틱과 같은 판정)에도 그룹 회차를 다음 실행으로 보였고, 원장을 못 읽은 범위 보기의 Director 스케줄 수가 0 이었으며
//   (서버가 이제 null), 그룹 파일을 못 읽어 그룹 수가 없을 때도 덧글이 '그룹 0' 이었다. 서버 쪽은 server/test/bareosHoldSummary9.test.js.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bareosNextStat as stat0, hhmm, nextWhen } from './backupSummaryText.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const T0 = new Date(2026, 11, 6, 2, 0).getTime();
const T1 = new Date(2026, 11, 6, 3, 30).getTime();
const G = { n: 4, sched: 3, next: T0, nextN: 2 };
const BP = { schedules: 5, next: T1 };
const NOW = new Date(2026, 11, 6, 1, 0).getTime();   // 회차들과 같은 날(값이 'HH:MM')
const bareosNextStat = (d) => stat0(d, NOW);

describe('bareosNextStat — 다음 회차', () => {
  it('보류 없음 — 예전 그대로(이른 것 · 그룹 수 · 스케줄 수)', () => {
    const v = bareosNextStat({ bareosGroups: G, bareosPolicy: BP });
    expect(v.value).toBe(hhmm(T0));
    expect(v.extra).toBe('그룹 2 · 스케줄 5');
    expect(v.title).not.toMatch(/보류/);
    expect(bareosNextStat({ bareosGroups: { ...G, next: T1 + 1 }, bareosPolicy: BP }).value).toBe(hhmm(T1));   // Director 가 이르면 그것
  });
  it('보류 중 — 그룹 회차는 다음 실행이 아니다 · 덧글 그룹 보류 중 · 설명에 까닭(파일 이름)', () => {
    for (const [k, file] of [['registry', '원장'], ['settings', '설정'], ['groups', '그룹']]) {
      const v = bareosNextStat({ bareosGroups: G, bareosPolicy: BP, bareosGroupsHeld: k });
      expect(v.value).toBe(hhmm(T1));   // 그룹(02:00)이 더 이르지만 돌지 않는다 — Director 스케줄(03:30)
      expect(v.extra).toBe('그룹 보류 중 · 스케줄 5');
      expect(v.title).toContain(`Bareos ${file} 파일을 읽지 못함`);
      expect(v.title).toContain('고쳐질 때까지 그룹 회차는 돌지 않습니다');
    }
    expect(bareosNextStat({ bareosGroups: G, bareosPolicy: BP, bareosGroupsHeld: 'zzz' }).title).toContain('Bareos 그룹 파일');   // 모르는 사유도 보류는 말한다
  });
  it('보류 중 + Director 스케줄 모름(범위 보기 — 서버 null) → — · 덧글은 남긴다(보류를 말한다)', () => {
    const v = bareosNextStat({ bareosGroups: G, bareosPolicy: { schedules: null, next: null }, bareosGroupsHeld: 'registry' });
    expect(v.value).toBe('—');
    expect(v.extra).toBe('그룹 보류 중 · 스케줄 —');
  });
  it('모르는 수는 — (0 이 아님) — 스케줄 null · 그룹 파일 못 읽음(그룹 null)', () => {
    expect(bareosNextStat({ bareosGroups: G, bareosPolicy: { schedules: null, next: null } }).extra).toBe('그룹 2 · 스케줄 —');
    expect(bareosNextStat({ bareosGroups: null, bareosPolicy: BP }).extra).toBe('그룹 — · 스케줄 5');
    expect(bareosNextStat({ bareosGroups: { ...G, next: null, nextN: 0 }, bareosPolicy: BP }).extra).toBe('그룹 0 · 스케줄 5');   // 아는 0(예약 켜진 그룹의 다음 회차 없음)
  });
  it('아무것도 없으면 — · 빈 덧글', () => {
    expect(bareosNextStat({})).toEqual({ value: '—', extra: '', title: expect.stringMatching(/^포탈 그룹 예약/) });
    expect(bareosNextStat(null).value).toBe('—');
  });
});

describe('Chromium 11회차 판독 — 날짜 · 못 읽은 파일 모두', () => {
  it('nextWhen: 오늘 HH:MM · 내일 · 그 뒤 M/D · 모르면 —', () => {
    expect(nextWhen(T1, NOW)).toBe('03:30');
    expect(nextWhen(new Date(2026, 11, 7, 21, 0).getTime(), NOW)).toBe('내일 21:00');
    expect(nextWhen(new Date(2026, 11, 9, 1, 5).getTime(), NOW)).toBe('12/9 01:05');
    expect(nextWhen(new Date(2027, 0, 1, 0, 0).getTime(), new Date(2026, 11, 31, 23, 0).getTime())).toBe('내일 00:00');   // 해 넘김
    expect(nextWhen(null, NOW)).toBe('—');
    expect(nextWhen(0, NOW)).toBe('—');
  });
  it('카드 값도 같은 규칙 — 보류로 그룹 회차를 빼 Director 의 내일 회차가 다음이면 내일', () => {
    const tmr = new Date(2026, 11, 7, 21, 0).getTime();
    expect(stat0({ bareosGroups: G, bareosPolicy: { schedules: 10, next: tmr }, bareosGroupsHeld: 'registry' }, NOW).value).toBe('내일 21:00');
  });
  it('설정 · 원장을 둘 다 못 읽으면 설명에 둘 다(틱 순서 — 보류 사유가 먼저) · 하나면 하나', () => {
    const both = bareosNextStat({ bareosGroups: G, bareosPolicy: BP, bareosGroupsHeld: 'registry', bareosRegistryUnreadable: true, bareosSettingsUnreadable: true });
    expect(both.title).toContain('Bareos 원장 · 설정 파일을 읽지 못함');
    const gAll = bareosNextStat({ bareosGroups: null, bareosPolicy: BP, bareosGroupsHeld: 'groups', bareosRegistryUnreadable: true, bareosSettingsUnreadable: true });
    expect(gAll.title).toContain('Bareos 그룹 · 원장 · 설정 파일을 읽지 못함');
    expect(bareosNextStat({ bareosGroups: G, bareosPolicy: BP, bareosGroupsHeld: 'settings', bareosSettingsUnreadable: true }).title).toContain('Bareos 설정 파일을 읽지 못함');
    expect(bareosNextStat({ bareosGroups: G, bareosPolicy: BP, bareosRegistryUnreadable: true }).title).not.toMatch(/보류/);   // 보류가 아니면 파일 목록을 말하지 않는다
  });
});

describe('화면 반증 10회차 N10-2 — 예약 켜진 그룹이 0개(아는 0)면 보류 덧글 없음', () => {
  it('보류 중 + sched 0 → 보류가 아닐 때와 같다(그룹 0 · 설명에 보류 없음) · Director 회차가 없으면 빈 덧글', () => {
    for (const k of ['registry', 'settings']) {
      const v = bareosNextStat({ bareosGroups: { n: 2, sched: 0, next: null, nextN: 0 }, bareosPolicy: BP, bareosGroupsHeld: k });
      expect(v.extra).toBe('그룹 0 · 스케줄 5');
      expect(v.title).not.toMatch(/보류/);
      expect(v.value).toBe(hhmm(T1));
      expect(bareosNextStat({ bareosGroups: { n: 2, sched: 0, next: null, nextN: 0 }, bareosPolicy: { schedules: 0, next: null }, bareosGroupsHeld: k }).extra).toBe('');   // 탐침 19b 모양(예전 '그룹 보류 중 · 스케줄 0')
    }
  });
  it('그룹 수를 모르면 보류를 그대로 말한다 — 그룹 파일 못 읽음(g null) · sched 가 수 아님(모름은 0 이 아님)', () => {
    expect(bareosNextStat({ bareosGroups: null, bareosPolicy: BP, bareosGroupsHeld: 'groups' }).extra).toBe('그룹 보류 중 · 스케줄 5');
    expect(bareosNextStat({ bareosGroups: { n: 2, next: T0, nextN: 1 }, bareosPolicy: BP, bareosGroupsHeld: 'registry' }).extra).toBe('그룹 보류 중 · 스케줄 5');
    expect(bareosNextStat({ bareosGroups: { ...G, sched: null }, bareosPolicy: BP, bareosGroupsHeld: 'registry' }).title).toMatch(/보류 중/);
    expect(bareosNextStat({ bareosGroups: { ...G, sched: 1 }, bareosPolicy: BP, bareosGroupsHeld: 'registry' }).extra).toBe('그룹 보류 중 · 스케줄 5');   // 하나라도 켜져 있으면 보류
  });
});

describe('화면 반증 11회차 N11-2 — 스케줄 수를 모르면 덧글을 낸다(아는 0 과 다른 모양)', () => {
  const G0 = { n: 2, sched: 0, next: null, nextN: 0 };
  it('A 범위 · 원장 보류 · 예약 그룹 0 · 스케줄 null → 그룹 0 · 스케줄 —(보류는 말하지 않는다)', () => {
    for (const k of ['registry', 'settings']) {
      const v = bareosNextStat({ bareosGroups: G0, bareosPolicy: { schedules: null, next: null }, bareosGroupsHeld: k });
      expect(v.extra).toBe('그룹 0 · 스케줄 —');
      expect(v.value).toBe('—');
      expect(v.title).not.toMatch(/보류/);
    }
  });
  it('C 보류 아님 · 다음 회차 없음 · 스케줄 null → 그룹 0 · 스케줄 —(그룹 null 이면 그룹 —)', () => {
    expect(bareosNextStat({ bareosGroups: G0, bareosPolicy: { schedules: null, next: null } }).extra).toBe('그룹 0 · 스케줄 —');
    expect(bareosNextStat({ bareosGroups: null, bareosPolicy: { schedules: null, next: null } }).extra).toBe('그룹 — · 스케줄 —');
    expect(bareosNextStat({ bareosGroups: G0, bareosPolicy: {} }).extra).toBe('그룹 0 · 스케줄 —');   // 수가 없는 응답도 모름
  });
  it('B 아는 0(스케줄 0) · 정책 응답 없음(Bareos 없음)은 예전 그대로 빈 덧글 — A 와 모양이 다르다', () => {
    const a = bareosNextStat({ bareosGroups: G0, bareosPolicy: { schedules: null, next: null }, bareosGroupsHeld: 'registry' }).extra;
    const b = bareosNextStat({ bareosGroups: G0, bareosPolicy: { schedules: 0, next: null }, bareosGroupsHeld: 'registry' }).extra;
    expect(b).toBe('');
    expect(a).not.toBe(b);
    expect(bareosNextStat({ bareosGroups: G0, bareosPolicy: null }).extra).toBe('');
    expect(bareosNextStat({ bareosGroups: G0 }).extra).toBe('');
    expect(bareosNextStat({}).extra).toBe('');
  });
});

describe('배선(소스)', () => {
  it('카드는 헬퍼 하나(인라인 계산 없음)', () => {
    const src = fs.readFileSync(path.join(HERE, 'BackupSummaryTool.jsx'), 'utf8');
    expect(src).toMatch(/const bNext = bareosNextStat\(data\);/);
    expect(src).toMatch(/<Stat label="다음 회차" value=\{bNext\.value\} extra=\{bNext\.extra\} title=\{bNext\.title\} \/>/);
    expect(src).not.toMatch(/\[g\?\.next, bp\?\.next\]/);
    // Chromium 12회차: Stat 칸은 한글 낱말 가운데서 꺾지 않는다(web.md ⑤ — keep-all + anywhere)
    expect(src).toMatch(/function Stat\([^)]*\) \{[\s\S]*?wordBreak: 'keep-all', overflowWrap: 'anywhere'[\s\S]*?\n\}/);
    // Chromium 13회차: 숫자 칸(Kpi)도 — 이름 · 값 · 설명 셋 다 keep-all + anywhere · 작은 값의 nowrap 없음(400px 넘침)
    const kpi = src.match(/function Kpi\([^)]*\) \{[\s\S]*?\n\}/)?.[0] || '';
    expect(kpi.match(/wordBreak: 'keep-all', overflowWrap: 'anywhere'/g)?.length).toBe(3);
    expect(kpi).not.toMatch(/whiteSpace: 'nowrap'/);
  });
});

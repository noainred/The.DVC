// backupSchedRegUnread8.test.js — 보안 잔여 11-27 화면 반증 8회차 N8-2: Bareos 원장(bareos-jobs.json)을 못 읽어도 그룹 예약은 보류하고(groupRunner)
//   Director 스케줄 회차는 모른다(서버가 빈 원장으로 회차를 고른다). 예전에는 '그룹 예약 보류' 문구가 설정 못 읽음 갈래에만 있었고, 일정 화면은 원장 갈래를
//   아무 표지 없이 Director 회차 없는 일정으로 그렸다. 서버 일정 응답 bareosRegistryUnreadable(server/test/bareosUnreadDetail7.test.js) → 화면은 설정 갈래와 같이 말한다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirSchedUnknown, schedUnreadNote, weekBareosText, schedEmptyText } from './backupSummaryPlan.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOLD = '그룹 예약은 보류 중(그린 그룹 회차는 고쳐질 때까지 돌지 않습니다)';

describe('Director 스케줄 모름 — 설정 또는 원장', () => {
  it('두 표지 중 하나라도', () => {
    expect(dirSchedUnknown({ bareosSettingsUnreadable: true })).toBe(true);
    expect(dirSchedUnknown({ bareosRegistryUnreadable: true })).toBe(true);
    expect(dirSchedUnknown({ groupsUnreadable: true })).toBe(false);
    expect(dirSchedUnknown({})).toBe(false);
    expect(dirSchedUnknown(null)).toBe(false);
  });
  it('7일 칸 · 빈 일정 문구가 원장 갈래도 모름으로 본다(하한 · 모름)', () => {
    const d = { day: 0, groups: 3, full: 0, gvms: 12 };
    expect(weekBareosText(d, { bareosRegistryUnreadable: true })).toEqual({ bareos: '≥3', full: '—', gvms: '≥12', unknown: 'Director 스케줄' });
    expect(weekBareosText(d, { bareosRegistryUnreadable: true, groupsUnreadable: true })).toEqual({ bareos: '—', full: '—', gvms: '—', unknown: '그룹 예약 · Director 스케줄' });
    expect(schedEmptyText({ bareos: [] }, { bareosRegistryUnreadable: true })).toBe('읽은 일정 중 24시간 안 일정 없음 · Bareos Director 스케줄 모름');
  });
});

describe('일정 카드 주석', () => {
  it('설정만 — 예전 글 그대로', () => {
    expect(schedUnreadNote({ bareosSettingsUnreadable: true })).toBe(` · Bareos 설정 파일을 읽지 못해 Director 스케줄 회차는 모름 · ${HOLD}`);
  });
  it('원장만 · 둘 다(한 번만 말한다) · 그룹 파일', () => {
    expect(schedUnreadNote({ bareosRegistryUnreadable: true })).toBe(` · Bareos 원장 파일을 읽지 못해 Director 스케줄 회차는 모름 · ${HOLD}`);
    const both = schedUnreadNote({ bareosSettingsUnreadable: true, bareosRegistryUnreadable: true });
    expect(both).toBe(` · Bareos 설정 · 원장 파일을 읽지 못해 Director 스케줄 회차는 모름 · ${HOLD}`);
    expect(both.split('보류 중').length).toBe(2);
    expect(schedUnreadNote({ groupsUnreadable: true })).toBe(' · Bareos 그룹 파일을 읽지 못해 Bareos 줄은 모름');
    expect(schedUnreadNote({ groupsUnreadable: true, bareosRegistryUnreadable: true })).toBe(` · Bareos 그룹 파일을 읽지 못해 Bareos 줄은 모름 · Bareos 원장 파일을 읽지 못해 Director 스케줄 회차는 모름 · ${HOLD}`);
  });
  it('표지 없음 → 빈 글 · 백틱 없음', () => {
    expect(schedUnreadNote({})).toBe('');
    expect(schedUnreadNote(null)).toBe('');
    expect(schedUnreadNote({ groupsUnreadable: true, bareosSettingsUnreadable: true, bareosRegistryUnreadable: true })).not.toMatch(/`/);
  });
});

describe('배선(소스)', () => {
  it('일정 카드 주석은 헬퍼 하나(인라인 글 없음)', () => {
    const cap = fs.readFileSync(path.join(HERE, 'BackupSummaryCapSched.jsx'), 'utf8');
    expect(cap).toMatch(/\{schedUnreadNote\(data\)\}<\/div>/);
    expect(cap).not.toMatch(/data\.bareosSettingsUnreadable \?/);
    expect(cap).not.toMatch(/data\.groupsUnreadable \? ' · Bareos 그룹 파일/);
  });
  it('세부 배너 — 설정 갈래 · 원장 갈래 모두 그룹 예약 보류를 말한다(Director 조회 실패 갈래는 예약을 막지 않는다)', () => {
    const src = fs.readFileSync(path.join(HERE, 'BackupDetailTool.jsx'), 'utf8');
    const line = src.split('\n').find((l) => l.includes('{bareosUnknown && <div')) || '';
    const [setPart, rest] = line.split(": data.bareosDirFail ? ");
    const [dirPart, regPart] = (rest || '').split("' : '");
    expect(setPart).toMatch(/그룹 예약도 보류 중이라 다음 예정의 그룹 회차는 고쳐질 때까지 돌지 않습니다/);
    expect(regPart).toMatch(/^Bareos 원장을 읽지 못해/);
    expect(regPart).toMatch(/그룹 예약도 보류 중이라 다음 예정의 그룹 회차는 고쳐질 때까지 돌지 않습니다/);
    expect(dirPart).not.toMatch(/보류/);
  });
});

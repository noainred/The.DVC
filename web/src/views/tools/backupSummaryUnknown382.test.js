/**
 * 보안 잔여 11-27 화면 반증 7회차(v3.84) — Backup › Summary 에서 Bareos 를 모르는 동안 '모름' 이 0 으로 보이던 것.
 *   재현(Chromium 7회차 · Bareos 설정 파일을 못 읽는 목 상태): '지금 실행 중' 아래 'Bareos 0' · '백업된 용량' 아래 'Bareos 0 GB'(합계는 부분 합인데 표지 없음) ·
 *   7일 칸 'Bareos 0' · 'Full 0'. 서버는 bareosUnknownSites · bareosSettingsUnreadable · groupsUnreadable 로 이미 밝히고 있었고 화면이 그 표지를 숫자 줄 · 7일 칸에서 쓰지 않았다.
 *   ① 숫자 줄 — 일부 모르면 하한 '≥' · 24시간 세 수는 부분 합 '*' · 모두 모르면 Bareos 몫 '—' ② 용량 막대 '*' 와 숫자 줄이 같은 판정(siteBytesPartial 하나)
 *   ③ 7일 칸 — 그룹 · 설정 중 하나만 못 읽으면 '≥N' · 둘 다면 '—' ④ 펼친 법인 줄의 '일정 없음' 을 단정하지 않는다 ⑤ 화면 소스가 도우미를 쓴다.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { summaryPolicyKpis, siteBytesPartial, siteVeeamPartial } from './backupSummaryText.js';
import * as P from './backupSummaryPlan.js';
import * as AG from '../../../../server/src/veeam/backupSummaryAgg.js';

const TB = 1024 ** 4;
const GB = 1024 ** 3;
const basePa = () => ({ ...AG.sumSiteAggs([]), n: 10, on: 9, pol: { veeam: 4, bareos: 2, ssh: 1, none: 2, check: 1 }, polUnk: 0, unprot: 3, unver: 2,
  run: 1, brun: 0, bwait: 0, r24: { ok: 5, warn: 1, fail: 2 }, win: {}, vbytes: 2 * TB, vbytesN: 3, bbytes: 0, bbytesN: 0 });

describe('① 숫자 줄 — Bareos 를 모르는 법인', () => {
  it('모든 법인을 모르면 Bareos 몫은 —(0 이 아니다) · 합계는 하한', () => {
    const k = summaryPolicyKpis({ vcenters: 2, bareosUnknownSites: 2, runningUnknown: 0, pa: basePa() }, {});
    expect(k.run.value).toBe('≥1');
    expect(k.run.sub).toBe('Veeam 1 · Bareos — · Bareos 모름 2곳');
    expect(k.run.title).toMatch(/모든 법인이라 —/);
    expect(k.bytes.value).toBe('≥2.0 TB');
    expect(k.bytes.sub).toBe('Veeam 2.0 TB · Bareos — · Bareos 모름 2곳');
    expect(k.r24.value).toBe('5 / 1 / 2*');
    expect(k.r24.sub).toBe('Bareos 모름 2곳');
    expect(k.r24.title).toMatch(/\* = 결과를 모르는 법인 몫이 빠진 부분 합/);
    for (const x of [k.run.sub, k.bytes.sub]) expect(x).not.toMatch(/Bareos 0/);
  });
  it('일부만 모르면 Bareos 몫도 하한(≥) · 대기도 하한', () => {
    const pa = { ...basePa(), brun: 2, bwait: 1, bbytes: 512 * GB, bbytesN: 2 };
    const k = summaryPolicyKpis({ vcenters: 3, bareosUnknownSites: 1, runningUnknown: 0, pa }, {});
    expect(k.run.value).toBe('≥3');
    expect(k.run.sub).toBe('Veeam 1 · Bareos ≥2 · 대기 ≥1 · Bareos 모름 1곳');
    expect(k.run.title).toMatch(/나머지 법인만 센 하한/);
    expect(k.bytes.value).toBe('≥2.5 TB');
    expect(k.bytes.sub).toBe('Veeam 2.0 TB · Bareos ≥512 GB · Bareos 모름 1곳');
  });
  it('Veeam 실행 모름과 겹쳐도 ≥ 는 한 번 · 두 사유를 다 밝힌다', () => {
    const k = summaryPolicyKpis({ vcenters: 3, bareosUnknownSites: 1, runningUnknown: 2, pa: { ...basePa(), brun: 1 } }, {});
    expect(k.run.value).toBe('≥2');
    expect(k.run.sub).toBe('Veeam ≥1 · Bareos ≥1 · Veeam 모름 2곳(마지막 읽기 실패·오래됨) · Bareos 모름 1곳');
  });
  it('Veeam 결과를 일부만 읽은 법인도 크기 · 24시간은 하한 · 부분 합(연동 없음은 아니다)', () => {
    const pa = { ...basePa(), bbytes: 512 * GB, bbytesN: 2 };
    const rows = [{ name: 'KR', veeamState: 'ok' }, { name: 'DE', veeamState: 'partial' }, { name: 'US', veeamState: 'unlinked' }];
    const k = summaryPolicyKpis({ vcenters: 3, pa }, { rows });
    expect(k.bytes.value).toBe('≥2.5 TB');
    expect(k.bytes.sub).toBe('Veeam ≥2.0 TB · Bareos 512 GB · Veeam 일부 못 읽음 1곳');
    expect(k.r24.value).toBe('5 / 1 / 2*');
    expect(k.r24.sub).toBe('Veeam 일부 못 읽음 1곳');
    expect(k.run.value).toBe('1');   // 실행 수의 Veeam 하한은 runningUnknown 규칙(v2.781) 그대로
  });
  it('모두 알면 표지가 없다(예전 값 그대로) · 크기를 읽은 VM 이 없는 쪽은 —', () => {
    const k = summaryPolicyKpis({ vcenters: 2, bareosUnknownSites: 0, pa: { ...basePa(), brun: 2 } }, { rows: [{ veeamState: 'ok' }, { veeamState: 'unlinked' }] });
    expect([k.run.value, k.run.sub, k.r24.value, k.bytes.value]).toEqual(['3', 'Veeam 1 · Bareos 2', '5 / 1 / 2', '2.0 TB']);
    expect(k.bytes.sub).toBe('Veeam 2.0 TB · Bareos —');   // Bareos 크기를 읽은 VM 0 — '0 GB' 가 아니다
    expect(k.run.title).toMatch(/멈춤 의심은/);
    const v0 = summaryPolicyKpis({ vcenters: 1, pa: { ...basePa(), vbytes: 0, vbytesN: 0, bbytes: TB, bbytesN: 1 } }, {});
    expect(v0.bytes.sub).toBe('Veeam — · Bareos 1.0 TB');
    const none = summaryPolicyKpis({ vcenters: 2, bareosUnknownSites: 1, pa: { ...basePa(), vbytesN: 0 } }, {});
    expect(none.bytes.value).toBe('—');
    expect(none.bytes.sub).toBe('크기를 읽은 VM 이 없습니다 · Bareos 모름 1곳');
  });
});

describe('①-2 RPO — 결과를 모르는 VM 을 뺀 비율은 부분 값(*)', () => {
  it('모름이 있으면 * · 제목에 뺀 수 · 없으면 예전 그대로', () => {
    const pa = basePa(); pa.rpo.d1 = { ok: 3701, miss: 0, unk: 1929 };
    const k = summaryPolicyKpis({ vcenters: 2, bareosUnknownSites: 2, pa }, { rpoDays: 1 });
    expect(k.rpo.value).toBe('100%*');
    expect(k.rpo.title).toMatch(/\* = 결과를 모르는 VM 1,929대를 빼고 낸 비율/);
    pa.rpo.d1 = { ok: 6, miss: 2, unk: 0 };
    const k2 = summaryPolicyKpis({ vcenters: 2, pa }, { rpoDays: 1 });
    expect(k2.rpo.value).toBe('75%');
    expect(k2.rpo.title).not.toMatch(/\*/);
    const src = fs.readFileSync(new URL('./BackupSummaryTool.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/sub=\{kp\.rpo\.sub\} title=\{kp\.rpo\.title\}/);
  });
});

describe('② 판정 하나 — 용량 막대 * 와 숫자 줄', () => {
  it('capacityRows 의 partial = siteBytesPartial', () => {
    const rows = [
      { id: 'a', name: 'A', veeamState: 'ok', pa: { vbytes: TB, vbytesN: 1, bbytes: TB, bbytesN: 1 } },
      { id: 'b', name: 'B', veeamState: 'partial', pa: { vbytes: TB, vbytesN: 1 } },
      { id: 'c', name: 'C', veeamState: 'unlinked', bareosUnknown: true, pa: { bbytes: TB, bbytesN: 1 } },
      { id: 'd', name: 'D', veeamState: 'unlinked', pa: { bbytes: TB, bbytesN: 1 } },
      { id: 'e', name: 'E', veeamState: 'auth', pa: { bbytes: TB, bbytesN: 1 } },
      { id: 'f', name: 'F', pa: { vbytes: TB, vbytesN: 1 } },
    ];
    const by = new Map(P.capacityRows(rows, 0).items.map((x) => [x.id, x.partial]));
    for (const r of rows) expect(by.get(r.id), r.id).toBe(siteBytesPartial(r));
    expect(rows.map(siteBytesPartial)).toEqual([false, true, true, false, true, false]);
    expect(rows.map(siteVeeamPartial)).toEqual([false, true, false, false, true, false]);
  });
});

describe('③ 7일 칸 · ④ 펼친 줄', () => {
  const d = { day: 0, groups: 3, gvms: 12, full: 1, veeam: 2 };
  it('둘 다 읽었으면 수 그대로 · 한쪽만 못 읽었으면 하한 · 둘 다면 —', () => {
    expect(P.weekBareosText(d, {})).toEqual({ bareos: '3', full: '1', gvms: '12', unknown: '' });
    expect(P.weekBareosText(d, { groupsUnreadable: true })).toEqual({ bareos: '≥3', full: '≥1', gvms: '≥12', unknown: '그룹 예약' });
    // Chromium 8회차: 읽은 몫이 0 이면 '≥0' 이 아니라 '—'(모름) · 0 이 아닌 몫은 하한 그대로
    expect(P.weekBareosText({ ...d, groups: 0, full: 0, gvms: 0 }, { bareosSettingsUnreadable: true })).toEqual({ bareos: '—', full: '—', gvms: '—', unknown: 'Director 스케줄' });
    expect(P.weekBareosText({ ...d, full: 0 }, { bareosSettingsUnreadable: true })).toEqual({ bareos: '≥3', full: '—', gvms: '≥12', unknown: 'Director 스케줄' });
    expect(P.weekBareosText({ ...d, full: 0 }, {}).full).toBe('0');   // 둘 다 읽었으면 0 은 0
    expect(P.weekBareosText({ ...d, groups: 0, full: 0 }, { groupsUnreadable: true, bareosSettingsUnreadable: true })).toEqual({ bareos: '—', full: '—', gvms: '—', unknown: '그룹 예약 · Director 스케줄' });
    expect(P.weekBareosText({ day: 0 }, {}).bareos).toBe('—');   // 값이 없으면 0 이 아니다
  });
  it('일정 없음을 단정하지 않는다', () => {
    expect(P.schedEmptyText({ bareos: [] }, {})).toBe('24시간 안 일정 없음');
    expect(P.schedEmptyText({ bareos: null }, {})).toBe('읽은 일정 중 24시간 안 일정 없음 · Bareos 그룹 예약 모름');
    expect(P.schedEmptyText({ bareos: [] }, { bareosSettingsUnreadable: true })).toBe('읽은 일정 중 24시간 안 일정 없음 · Bareos Director 스케줄 모름');
    expect(P.schedEmptyText({ bareos: null }, { groupsUnreadable: true, bareosSettingsUnreadable: true })).toBe('읽은 일정 중 24시간 안 일정 없음 · Bareos 그룹 예약 · Director 스케줄 모름');
  });
});

describe('⑤ 화면 소스 · 서버 표지', () => {
  const cap = fs.readFileSync(new URL('./BackupSummaryCapSched.jsx', import.meta.url), 'utf8');
  it('7일 칸 · 펼친 줄은 도우미로만 — 서버 수를 그대로 찍지 않는다', () => {
    expect(cap).toMatch(/weekBareosText\(d, data\)/);
    expect(cap).toMatch(/schedEmptyText\(r, data\)/);
    expect(cap).not.toMatch(/Bareos \{fmtNum\(d\.groups\)\}/);
    expect(cap).not.toMatch(/Full \{fmtNum\(d\.full\)\}/);
    const plan = fs.readFileSync(new URL('./backupSummaryPlan.js', import.meta.url), 'utf8');
    expect(plan).toMatch(/const partial = siteBytesPartial\(r\)/);
  });
  it('서버가 그 표지를 싣는다(합계 bareosUnknownSites · 일정 groupsUnreadable · bareosSettingsUnreadable)', () => {
    const v = fs.readFileSync(new URL('../../../../server/src/routes/api/veeam.js', import.meta.url), 'utf8');
    expect(v).toMatch(/bareosUnknownSites: rows\.filter\(\(r\) => r\.bareosUnknown\)\.length/);
    expect(v).toMatch(/groupsUnreadable: true \}\), \.\.\.\(bareosSettingsUnreadable\(\) \? \{ bareosSettingsUnreadable: true \}/);
  });
});

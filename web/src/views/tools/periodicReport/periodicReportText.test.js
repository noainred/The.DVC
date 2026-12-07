// v3.32 정기 점검 보고 — 화면 순수 문구(periodicReportText.js). 서버 rules.js · catalog.js 와 같은 글자 · 같은 축인지 대조한다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import * as T from './periodicReportText.js';
import * as SL from '../../../../../server/src/periodic/backupLedger.js';

const here = path.dirname(url.fileURLToPath(import.meta.url));
const raw = (p) => fs.readFileSync(path.join(here, p), 'utf8');

describe('정기 점검 보고 문구', () => {
  it('판정 표기는 기호 + 글자 — 모르는 값은 확인 불가', () => {
    expect(T.statusText('ok')).toBe('✓ 정상');
    expect(T.statusText('crit')).toBe('× 이상');
    expect(T.statusText('unknown')).toBe('? 확인 불가');
    expect(T.statusText('bogus')).toBe('? 확인 불가');
  });
  it('못 읽은 값은 0 이 아니다', () => {
    expect(T.numText(null)).toBe('—');
    expect(T.numText('')).toBe('—');
    expect(T.numText(undefined)).toBe('—');
    expect(T.numText(0)).toBe('0');
    expect(T.numText(1234)).toBe('1,234');
    expect(T.kstText(null)).toBe('—');
    expect(T.kstText(0)).toBe('—');
  });
  it('일정 한 줄', () => {
    expect(T.scheduleLine('daily', { enabled: true, time: '08:00' })).toBe('매일 08:00');
    expect(T.scheduleLine('daily', { enabled: true, time: '08:00', skipWeekend: true })).toBe('매일(주말 제외) 08:00');
    expect(T.scheduleLine('weekly', { enabled: true, time: '08:30', weekday: 1 })).toBe('매주 월요일 08:30');
    expect(T.scheduleLine('monthly', { enabled: true, time: '09:00', monthDay: 31 })).toContain('말일');
    expect(T.scheduleLine('quarterly', { enabled: true, time: '09:30', monthDay: 1 })).toBe('1 · 4 · 7 · 10월 1일 09:30');
    expect(T.scheduleLine('daily', { enabled: false, time: '08:00' })).toBe('꺼짐');
  });
  it('축 묶음 — 나쁜 순 · 정보는 뒤 · 축 종합은 판정 항목만', () => {
    const items = [{ axis: 'infra', status: 'info', label: 'a' }, { axis: 'infra', status: 'ok', label: 'b' }, { axis: 'infra', status: 'crit', label: 'c' }, { axis: 'service', status: 'unknown', label: 'd' }];
    const by = T.itemsByAxis(items);
    expect(by.infra.map((x) => x.status)).toEqual(['crit', 'ok', 'info']);
    expect(T.axisWorst(by.infra)).toBe('crit');
    expect(T.axisWorst(by.service)).toBe('unknown');
    expect(T.axisWorst([{ status: 'info' }])).toBe(null);
  });
  it('서버와 같은 글자 — 판정 · 주기 · 축', () => {
    const rules = raw('../../../../../server/src/periodic/rules.js');
    for (const [k, v] of Object.entries(T.STATUS_LABEL)) expect(rules).toContain(`${k}: '${v}'`);
    for (const [k, v] of Object.entries(T.KIND_LABEL)) expect(rules).toContain(`${k}: '${v}'`);
    const cat = raw('../../../../../server/src/periodic/catalog.js');
    for (const [k, v] of Object.entries(T.AXIS_LABEL)) expect(cat).toContain(`key: '${k}', label: '${v}'`);
  });
  it('v3.59 백업 3절 — 서버와 같은 백업 이름 · 기호 · 항목 키', () => {
    const led = raw('../../../../../server/src/periodic/backupLedger.js');
    expect(led).toContain(`PRODUCTS = Object.freeze([${T.BK_PRODUCTS.map((p) => `'${p}'`).join(', ')}])`);
    for (const [k, v] of Object.entries(T.BK_PRODUCT_LABEL)) expect(led).toContain(`${k}: '${v}'`);
    expect(led).toContain("if (!s?.prev?.days || !s.cmp) return null;\n  if (!s.cmp.pairs) return 'none';\n  return s.cmp.pairs === s.cmp.of ? 'all' : 'some';");
    expect(raw('periodicReportText.js')).toContain("if (!s?.prev?.days || !s.cmp) return null;\n  if (!s.cmp.pairs) return 'none';\n  return s.cmp.pairs === s.cmp.of ? 'all' : 'some';");
    const ren = raw('../../../../../server/src/periodic/render.js');
    for (const [k, v] of Object.entries(T.BK_STRIP)) expect(ren).toMatch(new RegExp(`${k}: \\['${v}'`));
    const cat = raw('../../../../../server/src/periodic/catalog.js');
    for (const key of Object.values(T.BK_ITEM_KEY)) expect(cat).toContain(`key: '${key}', axis: 'service'`);
  });
  it('v3.59 백업 3절 — 못 읽은 값 · 확정 없는 수는 0 이 아니다', () => {
    expect(T.pctText(null)).toBe('—');
    expect(T.pctText('')).toBe('—');
    expect(T.pctText(99.754)).toBe('99.75%');
    expect(T.pctText(100)).toBe('100.00%');
    expect(T.bkNum({ kd: 0, e: 0 }, 0)).toBe('—');
    expect(T.bkNum(null, 5)).toBe('—');
    expect(T.bkNum({ kd: 2 }, 0)).toBe('0');
    expect(T.deltaText(12, 9)).toBe('+3');
    expect(T.deltaText(60, 103)).toBe('−43');
    expect(T.deltaText(5, 5)).toBe('±0');
    expect(T.deltaText(5, 5, false)).toBe('');
    expect(T.backupCellText(null)).toBe('—');
    expect(T.backupCellText({ sealed: 0, known: 0, fail: 0, unknown: 0 })).toBe('—');
    expect(T.backupCellText({ sealed: 1, known: 0, fail: 0, unknown: 2 })).toBe('— · ? 2', '전부 확인 불가인 회차는 0 이 아니다(화면 축 M5)');
    expect(T.backupCellText({ sealed: 1, known: 3, fail: 12, unknown: 0 })).toBe('12');
    expect(T.backupCellText({ sealed: 1, known: 3, fail: 0, unknown: 2 })).toBe('0 · ? 2');
    expect(T.backupCellText({ off: true })).toBe('꺼짐');
    expect(T.backupCellText({ error: true })).toBe('오류');
    // 앞 기간은 두 기간 모든 날을 안 (법인, 백업) 쌍끼리만 견준다(서버 prevMode 와 같은 판정 — 반증 R7)
    expect(T.prevMode({ prev: { days: 0 }, cmp: { pairs: 1, of: 1 } })).toBe(null);
    expect(T.prevMode({ prev: { days: 7 }, cmp: { pairs: 0, of: 3 } })).toBe('none');
    expect(T.prevMode({ prev: { days: 7 }, cmp: { pairs: 2, of: 3 } })).toBe('some');
    expect(T.prevMode({ prev: { days: 7 }, cmp: { pairs: 3, of: 3 } })).toBe('all');
    expect(T.prevComparable({ prev: { days: 7 }, cmp: { pairs: 3, of: 3 } })).toBe(true);
    expect(T.bkAtLeast({ kd: 2, tu: 1 }, 17)).toBe('≥ 17', '대상을 모르는 날이 있으면 적어도');
    expect(T.bkAtLeast({ kd: 2, tu: 0 }, 17)).toBe('17');
    expect(T.bkAtLeast({ kd: 0, tu: 0 }, 0)).toBe('—');
    expect(T.bkAtLeast({ kd: 2, tu: 2 }, 0)).toBe('—', '모든 알았음 줄이 대상을 모르면 ≥ 0 이 아니라 모름(반증 3회차 N3)');
  });
  it('반증 4회차 N3 · N4 · 5회차 F6 — 하한 · 원인 글은 서버 판정과 같은 입력에 같은 답 · 모름은 정렬에서 뒤로', () => {
    const cells = [[{ kd: 2, tu: 1 }, 17], [{ kd: 2, tu: 0 }, 17], [{ kd: 0, tu: 0 }, 0], [{ kd: 2, tu: 2 }, 16], [{ kd: 3, tu: 0 }, 0], [null, 4], [{ kd: '2', tu: '1' }, '9']];
    for (const [c, v] of cells) {
      const b = SL.lowerBound(c, v);
      expect(T.bkAtLeast(c, v)).toBe(b ? `${b.atLeast ? '≥ ' : ''}${T.numText(b.v)}` : '—');
      expect(T.bkAtLeastSort(c, v)).toBe(b ? b.v : null);
    }
    expect(T.bkAtLeastSort({ kd: 2, tu: 2 }, 16)).toBe(null, "'—' 칸은 정렬 값이 없다(0 으로 앞에 서지 않는다)");
    const why = (curGap, prevGap, unk) => ({ prev: { sealed: 7, days: 7 }, cmp: { pairs: 0, of: 2, why: { curGap, prevGap, unk } } });
    const sums = [{ prev: { sealed: 0, days: 7 } }, { prev: { sealed: 3, days: 7 } }, { prev: { sealed: 7, days: 7 } }, { prev: null }, {},
      why(1, 0, 0), why(0, 1, 0), why(0, 0, 1), why(2, 1, 1), why(0, 0, 0), why('1', null, undefined)];
    for (const s of sums) expect(T.prevNoneCause(s)).toBe(SL.prevNoneCause(s));
    expect(T.prevNoneCause({ prev: { sealed: 3, days: 7 } })).toBe('앞 기간은 3 / 7일만 적재됨(나머지는 적재 전이거나 보관 기간 밖)');
    // 반증 5회차 F6 — 실제로 있는 원인만(서버 backupSummary cmp.why) · 원인을 모르면 붙이지 않는다
    expect(T.prevNoneCause(why(0, 1, 0))).toBe('두 기간 모든 날을 안 법인 · 백업이 없음(앞 기간에 확정 줄이 없는 날이 있음)');
    expect(T.prevNoneCause({ prev: { sealed: 7, days: 7 } })).toBe('두 기간 모든 날을 안 법인 · 백업이 없음');
    // 반증 6회차 R6-5 — 확정 대기는 확인 불가로 센다(이번 기간 쪽 글은 '확정 줄이 없는 날')
    expect(T.prevNoneCause(why(1, 0, 1))).toBe('두 기간 모든 날을 안 법인 · 백업이 없음(이번 기간에 확정 줄이 없는 날이 있음 · 확인 불가 · 확정 대기인 날이 있음)');
    // 화면 배선 — 실행 없음 칸의 정렬 값 · 'none' 의 원인 글이 위 판정을 쓴다
    const bs = raw('BackupSection.jsx');
    expect(bs).toContain('data-sort={bkAtLeastSort(c, c.n)}>{bkAtLeast(c, c.n)}</td>');
    expect(bs).toContain('`앞 기간과 견주지 않음 — ${prevNoneCause(s)}`');
    expect(bs).toContain('{bk.legacy && <div className="prr-banner">주의 — {bk.legacy}</div>}');   // 반증 6회차 R6-3 — 옛 기록 가르기 전 회차 안내(HTML · 메일과 같은 글)
  });
  it('v3.59 백업 3절 — 법인 판정 칸은 백업 항목 행의 가장 나쁜 것(새 판정 없음)', () => {
    const items = [
      { key: 'veeam', rows: [{ vc: 'a', status: 'warn' }, { vc: 'b', status: 'ok' }] },
      { key: 'bareos', rows: [{ vc: 'a', status: 'crit' }, { vc: 'b', status: 'unknown' }] },
      { key: 'vm-clone', rows: [{ vc: 'c', status: 'ok' }] },
      { key: 'cpu', rows: [{ vc: 'c', status: 'crit' }] },
    ];
    expect(T.backupCorpStatus(items, 'a')).toBe('crit');
    expect(T.backupCorpStatus(items, 'b')).toBe('unknown');
    expect(T.backupCorpStatus(items, 'c')).toBe('ok');   // 백업 밖 항목(cpu)은 넣지 않는다
    expect(T.backupCorpStatus(items, 'a', ['veeam'])).toBe('warn');   // 고른 백업만
    expect(T.backupCorpStatus(items, 'z')).toBe(null);
  });
  it('도구 · 메뉴 연결 — 목록 · 특수 기능 · 설정 · 카테고리 · 접근 매핑', () => {
    expect(raw('../../specialToolsList.js')).toMatch(/k: 'periodic-report'/);
    expect(raw('../../SpecialTools.jsx')).toMatch(/tool === 'periodic-report' && <PeriodicReport \/>/);
    expect(raw('../../Settings.jsx')).toMatch(/k: 'periodic-report'.*group: 'notify'/);
    expect(raw('../../../../../server/src/toolcats/catalog.js')).toMatch(/'periodic-report'/);
    expect(raw('../../../../../server/src/auth/toolAccess.js')).toMatch(/'periodic-report': 'periodic-report'/);
  });
  it('지금 실패 상태 타일 글 — 서버 요약(backupSummary)의 값으로 · 모든 법인을 못 읽으면 모름과 그 까닭(반증 11회차)', () => {
    const corp = (vc, fnu, fn = 0) => ({ vc, p: {}, pp: {}, d: [], fnu, fn });
    const sum = (corps, nowOk = true) => SL.backupSummary({ corps, products: ['veeam'], days: [], prevDays: 0, nowOk });
    const all = sum([corp('a', true)]);
    expect([all.failNow, all.nowPartial]).toEqual([null, 1]);
    expect(T.failNowSub(all)).toBe('법인 1곳은 지금 결과를 다 읽지 못했습니다');
    const part = sum([corp('a', true), corp('b', false, 2)]);
    expect([part.failNow, part.nowPartial]).toEqual([2, 1]);
    expect(T.failNowSub(part)).toBe('법인 1곳은 지금 결과를 다 읽지 못해 뺐습니다');
    expect(T.failNowSub(sum([corp('b', false, 0)]))).toBe('보고서를 만든 시각의 마지막 결과');
    expect(T.failNowSub(sum([corp('a', true)], false))).toBe('지금 결과를 읽지 못했습니다');
    expect(raw('BackupSection.jsx')).toMatch(/<span className="prr-muted">\{failNowSub\(s\)\}<\/span>/);
    // 반증 13회차 F1 · W2: 확정 결과가 없는 법인의 실패한 날은 —(HTML · XLSX 와 같은 판정 — 0 을 지어내지 않는다)
    expect(raw('BackupSection.jsx')).toMatch(/\{k \? numText\(c\.failDays\) : '—'\}/);
  });
  it('화면 문구에 백틱 · uppercase 없음', () => {
    for (const f of ['PeriodicReport.jsx', 'periodicReport/Archive.jsx', 'periodicReport/ReportView.jsx', 'periodicReport/CatalogTab.jsx', 'periodicReport/ScheduleTab.jsx', 'periodicReport/BackupSection.jsx'].map((x) => `../${x}`)) {
      const s = raw(f);
      const strs = s.match(/'[^'\n]*'/g) || [];
      expect(strs.some((x) => x.includes('`'))).toBe(false);
    }
    expect(raw('periodicReport.css')).not.toMatch(/text-transform\s*:\s*uppercase/);
  });
});

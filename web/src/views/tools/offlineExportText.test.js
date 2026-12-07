// offlineExportText.test.js — 오프라인 포함 전체 내보내기 화면 규칙. 서버 invarchive/rules.js 와 같은 글자 · 판정을 대조한다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  KIND_TEXT, stampText, mbText, genLabel, sourceOptions, defaultSource, nowText, liveText, pickCounts, settingIssue, DROP_DEFAULT_MS,
} from './offlineExportText.js';

const R = await import('../../../../server/src/invarchive/rules.js');
const H = 3_600_000;
const NOW = Date.UTC(2026, 11, 7, 3, 0);
const gen = (id, kind, savedAt, extra = {}) => ({ id, kind, at: savedAt, savedAt, vms: 10, hosts: 2, live: null, ...extra });

describe('서버 사본 대조', () => {
  it('세대 종류 글자가 서버 KIND_TEXT 와 같다', () => { expect(KIND_TEXT).toEqual({ ...R.KIND_TEXT }); });
  it('설정 칸 검사는 서버 LIMITS 로 — 서버 정규화와 같은 판정', () => {
    for (const [k, [def, lo, hi]] of Object.entries(R.LIMITS)) {
      for (const v of [def, lo, hi, lo - 1, hi + 1, '', '1.5', String(def)]) {
        const server = !R.normalizeSettings({ [k]: v }).error;
        expect(settingIssue(k, v, R.LIMITS) === '', `${k}=${JSON.stringify(v)}`).toBe(server);
      }
    }
    for (const v of ['00:10', '23:59', '24:00', '7:00', '']) expect(settingIssue('dailyTime', v, R.LIMITS) === '', v).toBe(!R.normalizeSettings({ dailyTime: v }).error);
  });
});

describe('시점 선택', () => {
  const row = (state, gens = [], extra = {}) => ({ id: 'a', name: 'vc-a', registered: true, now: { state, at: NOW - H, vms: 5, hosts: 1 }, archive: { gens, downAt: NOW - 2 * H }, roster: false, ...extra });
  it('기본 — 정상은 지금 값 · 하루 안 급변이면 급변 직전 · 끊김은 장애 직전 → 가장 새 세대 → 추적 기록 → 없음', () => {
    expect(defaultSource(row('fresh', [gen('l', 'latest', NOW - H)]), NOW)).toBe('current');
    expect(defaultSource(row('fresh', [gen('d', 'drop', NOW - 2 * H)]), NOW)).toBe('gen:d');
    expect(defaultSource(row('fresh', [gen('d', 'drop', NOW - DROP_DEFAULT_MS - 1)]), NOW)).toBe('current', '오래된 급변은 기본이 아니다');
    expect(defaultSource(row('old', [gen('l', 'latest', NOW - H), gen('f', 'fail', NOW - 3 * H)]), NOW)).toBe('gen:f', '장애 직전이 가장 새 것이 아니어도 먼저');
    expect(defaultSource(row('none', [gen('d1', 'daily', NOW - 5 * H), gen('d2', 'daily', NOW - 2 * H)]), NOW)).toBe('gen:d2');
    expect(defaultSource(row('none', [], { roster: true }), NOW)).toBe('roster');
    expect(defaultSource(row('none', []), NOW)).toBe('');
    expect(defaultSource(row('old', []), NOW)).toBe('current', '보관본이 없으면 서빙 중인 마지막 값');
  });
  it('선택지 — 등록 해제는 지금 값 없음 · 세대 · 추적 기록', () => {
    const r = row('removed', [gen('f', 'fail', NOW - H, { live: { at: NOW - 5 * H } })], { registered: false, roster: true });
    expect(sourceOptions(r, 540).map((o) => o.value)).toEqual(['gen:f', 'roster']);
    expect(sourceOptions(r, 540)[0].label).toContain('장애 직전 · 2026-12-07 11:00 · 실시간 칸');
    expect(sourceOptions(row('old'), 540)[0].label).toContain('지금 값 아님');
  });
  it('실시간 칸 글자 — 지금 · 세대의 조회분 · 앞선 일 세대 · 없음', () => {
    const gens = [gen('d', 'daily', NOW - 5 * H, { live: { at: NOW - 5 * H } }), gen('f', 'fail', NOW - H), gen('x', 'drop', NOW - 9 * H)];
    const r = row('old', gens);
    expect(liveText(row('fresh'), 'current')).toBe('내려받을 때 조회');
    expect(liveText(r, 'current')).toContain('수집 안 됨');
    expect(liveText(r, 'gen:d')).toContain('보관됨');
    expect(liveText(r, 'gen:f')).toContain('앞선 일 세대');
    expect(liveText(r, 'gen:x')).toContain('보관 안 됨', '앞선 일 세대가 없으면');
    expect(liveText(r, 'roster')).toContain('9개 열');
  });
  it('세기 — 시점 종류별(더하지 않는다) · 시점 없는 고름은 따로', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }];
    const picks = { a: { on: true, source: 'current' }, b: { on: true, source: 'gen:x' }, c: { on: true, source: 'roster' }, d: { on: false, source: 'current' }, e: { on: true, source: '' } };
    expect(pickCounts(rows, picks)).toEqual({ total: 4, current: 1, archived: 1, roster: 1, none: 1 });
  });
});

describe('글자', () => {
  it('시각 · 크기 · 지금 상태 — 모르면 —', () => {
    expect(stampText(Date.UTC(2026, 11, 6, 23, 0), 540)).toBe('2026-12-07 08:00');
    expect(stampText(null)).toBe('—'); expect(stampText('')).toBe('—'); expect(stampText(0)).toBe('—');
    expect(mbText(null)).toBe('—'); expect(mbText(2_097_152)).toBe('2.0 MB'); expect(mbText(10)).toBe('1 KB');
    expect(nowText({ now: { state: 'fresh', at: Date.UTC(2026, 11, 6, 23, 0) } }, 540)).toBe('정상 · 2026-12-07 08:00 수집');
    expect(nowText({ now: { state: 'old', why: 'unreachable' }, archive: { downAt: Date.UTC(2026, 11, 6, 23, 0) } }, 540)).toBe('지금 값 아님 · 접속 불가 · 2026-12-07 08:00 부터');
    expect(genLabel(gen('f', 'fail', Date.UTC(2026, 11, 6, 23, 0)), 540)).toBe('장애 직전 · 2026-12-07 08:00');
  });
  it('화면 — 문구에 백틱 없음 · 폴링하지 않음 · 공용 표', () => {
    const src = fs.readFileSync(fileURLToPath(new URL('./OfflineExportTool.jsx', import.meta.url)), 'utf8');
    const jsx = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(jsx).not.toMatch(/setInterval\(|usePolling\(/);
    expect(jsx).toMatch(/<STable /); expect(jsx).not.toMatch(/<table[ >]/);
    expect(jsx).not.toMatch(/textTransform/);
  });
});

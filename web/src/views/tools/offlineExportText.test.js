// offlineExportText.test.js — 오프라인 포함 전체 내보내기 화면 규칙. 서버 invarchive/rules.js 와 같은 글자 · 판정을 대조한다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  KIND_TEXT, WHY_TEXT, stampText, mbText, genLabel, sourceOptions, defaultSource, defaultOn, nowText, liveText, pickCounts, settingIssue, DROP_DEFAULT_MS,
} from './offlineExportText.js';

const R = await import('../../../../server/src/invarchive/rules.js');
const H = 3_600_000;
const NOW = Date.UTC(2026, 11, 7, 3, 0);
const gen = (id, kind, savedAt, extra = {}) => ({ id, kind, at: savedAt, savedAt, vms: 10, hosts: 2, live: null, ...extra });

describe('서버 사본 대조', () => {
  it('세대 종류 · 지금 값 아닌 사유 글자가 서버와 같다', () => { expect(KIND_TEXT).toEqual({ ...R.KIND_TEXT }); expect(WHY_TEXT).toEqual({ ...R.WHY_TEXT }); });
  it('지금 값의 실시간 칸 — 서버 currentLiveOf 결과를 그대로 그린다(판정 사본 없음 · 5축 T5)', () => {
    const now = NOW;
    const cases = [
      [{ id: 'a' }, { state: 'fresh' }, null],
      [{ id: 'a', collectSource: 'site' }, { state: 'fresh' }, { inbox: { at: now - H, vms: 3 } }],
      [{ id: 'a', collectSource: 'site' }, { state: 'fresh' }, { inbox: { at: now - R.INBOX_MAX_AGE_MS - 1, vms: 3 } }],
      [{ id: 'a' }, { state: 'old', why: 'stopped' }, null],
    ];
    const out = cases.map(([vc, st, e]) => liveText({ now: { state: st.state, live: R.currentLiveOf(vc, st, e, now) } }, 'current', 540));
    expect(out[0]).toBe('내려받을 때 조회');
    expect(out[1]).toMatch(/^엣지가 올린 조회분 · 2026-12-07 11:00$/);
    expect(out[2]).toContain('엣지 위임');
    expect(out[3]).toContain('조회하지 않음');
  });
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
  it('기본 — 정상은 지금 값(하루 안 급변 · 아직 줄어든 채면 급변 직전) · 끊김은 데이터 시각이 가장 새 보관본 → 추적 기록 → 없음', () => {
    const drop = (id, savedAt, to = 5) => gen(id, 'drop', savedAt, { vms: 100, drop: { vmsFrom: 100, vmsTo: to, hostsFrom: 2, hostsTo: 2 } });
    expect(defaultSource(row('fresh', [gen('l', 'latest', NOW - H)]), NOW)).toBe('current');
    expect(defaultSource(row('fresh', [drop('d', NOW - 2 * H)]), NOW)).toBe('gen:d');
    expect(defaultSource(row('fresh', [drop('d', NOW - 2 * H, 3)]), NOW)).toBe('current', '되살아났으면(지금 VM 5 > 줄어든 3) 지금 값');
    expect(defaultSource(row('fresh', [drop('d', NOW - DROP_DEFAULT_MS - 1)]), NOW)).toBe('current', '오래된 급변은 기본이 아니다');
    // 반증 2회차 2-1: 장애 직전이라도 데이터 시각이 더 옛 값이면 고르지 않는다
    expect(defaultSource(row('old', [gen('f', 'fail', NOW - 9 * H, { at: NOW - 9 * H }), gen('l', 'latest', NOW - H)]), NOW)).toBe('gen:l');
    expect(defaultSource(row('old', [gen('l', 'latest', NOW - 3 * H), gen('f', 'fail', NOW - H, { at: NOW - 3 * H + 60_000 })]), NOW)).toBe('gen:f');
    // 보관 시각(savedAt)이 아니라 데이터 시각(at)으로 — 나중에 굳힌 장애 직전이 옛 값을 담았으면 더 새 데이터의 최근본(변이 W1)
    expect(defaultSource(row('old', [gen('f', 'fail', NOW - H, { at: NOW - 9 * H }), gen('l', 'latest', NOW - 2 * H)]), NOW)).toBe('gen:l');
    // 끊기기 직전 급감(5축 F5) — 끊긴 시각 앞뒤 하루 안의 급변 직전이고 가장 새 보관본도 줄어든 채면 급변 직전
    expect(defaultSource(row('old', [drop('dd', NOW - 2 * H, 20), gen('f', 'fail', NOW - H, { vms: 20 })]), NOW)).toBe('gen:dd');
    expect(defaultSource(row('old', [drop('dd', NOW - 2 * H, 20), gen('f', 'fail', NOW - H, { vms: 90 })]), NOW)).toBe('gen:f', '되살아난 뒤 끊겼으면 장애 직전');
    expect(defaultSource(row('none', [gen('d1', 'daily', NOW - 5 * H), gen('d2', 'daily', NOW - 2 * H)]), NOW)).toBe('gen:d2');
    expect(defaultSource(row('none', [], { roster: true }), NOW)).toBe('roster');
    expect(defaultSource(row('none', []), NOW)).toBe('');
    expect(defaultSource(row('old', []), NOW)).toBe('current', '보관본이 없으면 서빙 중인 마지막 값');
  });
  it('처음 고른 채 — 끊긴 · 값 없는 등록 vCenter 만(정상 · 비활성 · 등록 해제는 사람이 고른다)', () => {
    expect(defaultOn(row('old'), 'gen:x')).toBe(true);
    expect(defaultOn(row('none'), 'roster')).toBe(true);
    expect(defaultOn(row('fresh'), 'current')).toBe(false);
    expect(defaultOn(row('disabled'), 'gen:x')).toBe(false);
    expect(defaultOn(row('removed', [], { registered: false }), 'gen:x')).toBe(false);
    expect(defaultOn(row('old'), '')).toBe(false);
  });
  it('선택지 — 등록 해제는 지금 값 없음 · 세대 · 추적 기록', () => {
    const r = row('removed', [gen('f', 'fail', NOW - H, { live: { at: NOW - 5 * H } })], { registered: false, roster: true });
    expect(sourceOptions(r, 540).map((o) => o.value)).toEqual(['gen:f', 'roster']);
    expect(sourceOptions(r, 540)[0].label).toBe('장애 직전 · 2026-12-07 11:00', '선택 상자 글자는 짧게(1440px 칸에 들어가게)');
    expect(sourceOptions(row('old'), 540)[0].label).toBe('마지막 값(지금 값 아님)');
    for (const o of sourceOptions(r, 540)) expect(o.label.length, o.label).toBeLessThanOrEqual(24);
  });
  it('실시간 칸 글자 — 세대가 지닌 칸만(굳힐 때 붙인 칸은 앞선 일 세대) · 없음', () => {
    const gens = [gen('d', 'daily', NOW - 5 * H, { live: { at: NOW - 5 * H } }), gen('f', 'fail', NOW - H, { live: { at: NOW - 5 * H, copied: true } }), gen('x', 'drop', NOW - 9 * H)];
    const r = row('old', gens);
    expect(liveText({ now: { state: 'fresh', live: { mode: 'query' } } }, 'current')).toBe('내려받을 때 조회');
    expect(liveText(r, 'current')).toContain('조회하지 않음');
    expect(liveText(r, 'gen:d')).toContain('보관됨');
    expect(liveText(r, 'gen:f')).toContain('앞선 일 세대');
    expect(liveText(r, 'gen:x')).toContain('보관 안 됨', '세대가 칸을 지니지 않으면 — 읽을 때 빌리지 않는다');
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
    expect(mbText(null)).toBe('—'); expect(mbText('')).toBe('—'); expect(mbText(2_097_152)).toBe('2.0 MB'); expect(mbText(10)).toBe('10 B');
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
    // 조회 실패면 저장 · 삭제 · 내려받기를 열지 않는다 · 관리 버튼은 서버 canManage 로 잠근다 · 늦은 응답은 버린다
    expect(jsx).toMatch(/disabled=\{!!busy \|\| stale \|\|/);
    expect(jsx).toMatch(/!manage/); expect(jsx).toMatch(/data\.canManage/);
    expect(jsx).toMatch(/my !== seq\.current/);
  });
});

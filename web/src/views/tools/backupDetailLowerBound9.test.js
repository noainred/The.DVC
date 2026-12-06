// backupDetailLowerBound9.test.js — 보안 잔여 11-27 Chromium 9회차 판독: 백업 세부의 정책≠실제 · RPO 미달 칩은 결과를 모르는 VM 을 빼고 센 하한이다.
//   'Bareos 결과 모름' 배너가 '정책≠실제·RPO 는 모름(0 이 아님)' 이라 하는 옆에 큰 'RPO 미달 0' 이 보였다(main 부터 — Director 조회 실패 · 원장 못 읽음도 같다).
//   이제 모르는 VM 이 있으면 아는 것 0 은 '—', 그 밖은 '≥N' 이고 설명(title)에 뺀 수를 적는다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { filterCounts, filterUnknownCounts, filterCountText, filterUnknownTitle, vmMatches, staleOf } from './backupViewText.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NOW = Date.UTC(2026, 11, 6, 6, 0, 0);
const H = 3_600_000;

// lok: v/b = 마지막 성공 시각 · vk/bk = 그쪽을 아는가
const vm = (id, o) => ({ id, name: id, folder: 'vm', power: 'POWERED_ON', ...o });
const VMS = [
  vm('a', { p: 'veeam', mm: false, lok: { v: NOW - H, vk: true, b: null, bk: false } }),          // 창 안 성공 — RPO 대상 아님 · 정책=실제
  vm('b', { p: 'bareos', mm: null, lok: { v: null, vk: true, b: null, bk: false } }),             // Bareos 모름 — 정책≠실제 모름 · RPO 모름
  vm('c', { p: 'check', mm: true, lok: { v: NOW - 72 * H, vk: true, b: null, bk: true } }),        // 아는 미달(old) · 아는 불일치
  vm('d', { p: null, mm: null, lok: { v: null, vk: true, b: null, bk: true } }),                  // 정책 없음 — 정책≠실제 대상 아님(모름으로 세지 않는다) · RPO 아는 never
  vm('e', { p: 'none', mm: null, lok: { v: null, vk: true, b: null, bk: false } }),               // 백업 안함 정책 — RPO 대상 아님 · 정책≠실제는 모름
  vm('f', { power: 'POWERED_OFF', p: 'bareos', mm: null, lok: { v: null, vk: true, b: null, bk: false } }),   // 꺼진 VM 도 센다(칩 판정 onlyOn:false 와 같게)
  vm('g', { p: 'check', mm: null, lok: { v: NOW - 240 * H, vk: true, b: null, bk: false } }),      // 10일 전 Veeam 성공 + Bareos 모름 — 기준 일수 안이면 대상 아님 · 밖이면 모름
];

describe('filterUnknownCounts — vmMatches 와 같은 판정으로 모르는 VM 을 센다', () => {
  it('정책≠실제: 정책이 있고 판정이 null 인 VM 만(정책 없음은 대상 아님)', () => {
    expect(filterUnknownCounts(VMS, { rpoDays: 1, now: NOW }).mismatch).toBe(4);   // b · e · f · g
  });
  it('RPO: staleOf 가 unknown 인 VM 만 — 백업 안함 정책 · 창 안 성공은 빼고 · 꺼진 VM 은 넣고', () => {
    expect(filterUnknownCounts(VMS, { rpoDays: 1, now: NOW })['rpo-miss']).toBe(3);   // b · f · g
  });
  it('아는 수 + 모르는 수 + 대상 아님 = 전체(칩 판정과 나눔이 맞물린다)', () => {
    const o = { rpoDays: 1, now: NOW };
    const c = filterCounts(VMS, o); const u = filterUnknownCounts(VMS, o);
    const notTarget = VMS.filter((v) => staleOf(v, { windowMs: 86_400_000, now: NOW, onlyOn: false }) == null).length;
    expect(c['rpo-miss'] + u['rpo-miss'] + notTarget).toBe(VMS.length);
    const noPolicy = VMS.filter((v) => !v.p).length;
    const knownFalse = VMS.filter((v) => v.p && v.mm === false).length;
    expect(c.mismatch + u.mismatch + noPolicy + knownFalse).toBe(VMS.length);
    expect(VMS.filter((v) => vmMatches(v, 'rpo-miss', o)).map((v) => v.id)).toEqual(['c', 'd']);
  });
  it('기준 일수를 vmMatches 와 같게 읽는다(3일이면 72시간 전 성공은 창 안)', () => {
    const o = { rpoDays: 3, now: NOW };
    expect(VMS.filter((v) => vmMatches(v, 'rpo-miss', o)).map((v) => v.id)).toEqual(['d']);
    expect(filterUnknownCounts(VMS, o)['rpo-miss']).toBe(3);
    expect(filterUnknownCounts(VMS, { rpoDays: 99, now: NOW })['rpo-miss']).toBe(3);   // 모르는 일수는 1일(vmMatches 와 같다 — 99일로 읽으면 g 가 창 안이라 2)
    expect(VMS.filter((v) => vmMatches(v, 'rpo-miss', { rpoDays: 99, now: NOW })).map((v) => v.id)).toEqual(['c', 'd']);
  });
  it('빈 입력 · 배열 아님', () => {
    expect(filterUnknownCounts(null, {})).toEqual({ mismatch: 0, 'rpo-miss': 0 });
    expect(filterUnknownCounts([], {})).toEqual({ mismatch: 0, 'rpo-miss': 0 });
  });
});

describe('filterCountText — 모르는 VM 이 있으면 하한', () => {
  it('아는 것 0 + 모름 → —(0 이 아니다) · 아는 것 N + 모름 → ≥N(천 단위 쉼표)', () => {
    expect(filterCountText('rpo-miss', { 'rpo-miss': 0 }, false, false, false, { 'rpo-miss': 175 })).toBe('—');
    expect(filterCountText('mismatch', { mismatch: 367 }, false, false, false, { mismatch: 175 })).toBe('≥367');
    expect(filterCountText('mismatch', { mismatch: 1234 }, false, false, false, { mismatch: 1 })).toBe('≥1,234');
  });
  it('모르는 VM 이 없으면 예전 그대로 수(0 포함) · 인자를 안 넘긴 옛 호출도', () => {
    expect(filterCountText('rpo-miss', { 'rpo-miss': 0 }, false, false, false, { 'rpo-miss': 0 })).toBe(0);
    expect(filterCountText('rpo-miss', { 'rpo-miss': 4 }, false, false, false, null)).toBe(4);
    expect(filterCountText('rpo-miss', { 'rpo-miss': 4 })).toBe(4);
    expect(filterCountText('act-veeam', { 'act-veeam': 3 }, false, false, false, { mismatch: 9, 'rpo-miss': 9 })).toBe(3);   // 하한은 그 칩의 모름만
  });
  it('표시를 못 읽음(—)이 하한보다 먼저', () => {
    expect(filterCountText('mismatch', { mismatch: 5 }, true, false, false, { mismatch: 2 })).toBe('—');
  });
  it('설명 — 뺀 수 · 하한 · 백틱 없음, 모름 0 이면 빈 글', () => {
    const t = filterUnknownTitle('rpo-miss', { 'rpo-miss': 1917 });
    expect(t).toMatch(/1,917대/);
    expect(t).toMatch(/하한/);
    expect(t).not.toMatch(/`/);
    expect(filterUnknownTitle('rpo-miss', { 'rpo-miss': 0 })).toBe('');
    expect(filterUnknownTitle('rpo-miss', null)).toBe('');
  });
});

describe('배선(소스) — 세부 화면 KPI 는 하한 글자를 fmtNum 으로 지우지 않는다', () => {
  const src = fs.readFileSync(path.join(HERE, 'BackupDetailTool.jsx'), 'utf8');
  it('cnt 에 모르는 수를 넘기고 KPI 는 cntText · 설명은 filterUnknownTitle', () => {
    expect(src).toMatch(/const unkCounts = useMemo\(\(\) => filterUnknownCounts\(vms, vopts\), \[vms, vopts\]\);/);
    expect(src).toMatch(/filterCountText\(k, counts, marksUnknown, bareosUnknown, veeamUnknown, unkCounts\)/);
    expect(src).toMatch(/const cntText = \(k\) => \{ const v = cnt\(k\); return typeof v === 'number' \? fmtNum\(v\) : v; \};/);
    expect(src).not.toMatch(/fmtNum\(cnt\('(mismatch|rpo-miss|act-veeam|act-bareos|act-none)'\)\)/);
    expect(src).toMatch(/value=\{cntText\('mismatch'\)\} title=\{filterUnknownTitle\('mismatch', unkCounts\)\}/);
    expect(src).toMatch(/value=\{cntText\('rpo-miss'\)\} title=\{filterUnknownTitle\('rpo-miss', unkCounts\)\}/);
    expect(src).toMatch(/title=\{filterUnknownTitle\(k, unkCounts\) \|\| undefined\}/);
    expect(src).toMatch(/function Kpi\(\{ label, value, color, onClick, on = false, title \}\)/);
    expect(src).toMatch(/if \(!onClick\) return <div title=\{title \|\| undefined\}>\{body\}<\/div>;/);
    expect(src).toMatch(/<button type="button" onClick=\{onClick\} aria-pressed=\{on\} title=\{title \|\| undefined\}/);
  });
});

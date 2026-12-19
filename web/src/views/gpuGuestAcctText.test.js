// 13회차(사용자 결정 1 — GPU 게스트 수집도 포탈 전체 계정 장부): 진단의 계정 판정 칸 글(순수)
import { describe, it, expect } from 'vitest';
import { gpuAcctLines, resultCounts, isAcctSkipped } from './gpuGuestAcctText.js';

describe('gpuGuestAcctText', () => {
  it('건너뛴 행은 실패 수에 넣지 않는다', () => {
    const rows = [{ ok: true }, { ok: false, error: 'x' }, { ok: false, acctSkipped: true, error: 'y' }, { ok: false, acctSkipped: 'true' }, null];
    expect(resultCounts(rows)).toEqual({ fail: 2, skip: 1 });   // 글자 'true' 는 건너뜀이 아니다(정확히 true 만)
    expect(resultCounts(undefined)).toEqual({ fail: 0, skip: 0 });
    expect(isAcctSkipped({ acctSkipped: true })).toBe(true);
    expect(isAcctSkipped({ acctSkipped: 1 })).toBe(false);
  });
  it('칸이 없거나 못 읽은 값이면 말하지 않는다(0 이 아니다)', () => {
    expect(gpuAcctLines(null)).toEqual([]);
    expect(gpuAcctLines({})).toEqual([]);
    expect(gpuAcctLines({ acctSkippedVms: null, acctUnread: '3', vcAcctStopped: 'true', acctCut: 'x' })).toEqual([]);
    expect(gpuAcctLines({ acctSkippedVms: 0, acctUnread: -1 })).toEqual([]);
  });
  it('네 칸을 차례로 말한다 · 백틱 없음', () => {
    const t = gpuAcctLines({ vcAcctStopped: true, acctCut: [{ vcenterId: 'vc1', kind: 'nobasis' }], acctSkippedVms: 7, acctUnread: 2 });
    expect(t).toHaveLength(4);
    expect(t[0]).toMatch(/이 vCenter 의 수집을 멈췄습니다/);
    expect(t[1]).toMatch(/그 계정을 끊었습니다/);
    expect(t[1]).toMatch(/심층 검색/);
    // 14회차: 장부를 쓰는 도구 일곱(게스트 테스트 · 게스트 계정 추가) · 장부는 그 포탈(중앙 또는 그 엣지) 안의 것
    expect(t[1]).toMatch(/게스트 테스트 · 게스트 계정 추가/);
    expect(t[1]).toMatch(/중앙 또는 그 엣지/);
    expect(t[1]).not.toMatch(/포탈 전체가/);
    expect(t[2]).toMatch(/VM 7대의 수집을 건너뛰었습니다/);
    expect(t[2]).toMatch(/실패가 아닙니다/);
    expect(t[3]).toMatch(/VM 2대/);
    expect(t[3]).toMatch(/인증 실패가 아닙니다/);
    for (const x of t) expect(x).not.toMatch(/`/);
  });
});

// 16회차(반증 W14-5 · W14-6 · R15-L3 · R15-L4 · R15-L6): 거르기 · 행 상한 · 정지 · SSH 거부 기록 · 실행 로그 색(순수)
import { failOnlyRows, failOnlyEmptyText, resultsView, resultsCapLine, gpuAuthStopLine, isSshHeldRow, sshHeldLine, testLogTone } from './gpuGuestAcctText.js';

describe('gpuGuestAcctText — 16회차', () => {
  const rows = [{ ok: true }, { ok: false, error: 'x' }, { ok: false, acctSkipped: true, error: 'y' }, { ok: false, acctSkipped: true, error: 'z' }];
  it("W14-5 '실패한 VM만' 은 머리 표지와 같은 판정 — 건너뜀 행은 빼고 뺀 수를 말한다", () => {
    const f = failOnlyRows(rows);
    expect(f.rows).toHaveLength(1);
    expect(f.rows.length).toBe(resultCounts(rows).fail);
    expect(f.hiddenSkips).toBe(2);
    expect(failOnlyEmptyText(2)).toMatch(/건너뛴 2대는 실패가 아니라/);
    expect(failOnlyEmptyText(0)).toBe('실패한 VM 없음');
    expect(failOnlyRows(undefined)).toEqual({ rows: [], hiddenSkips: 0 });
  });
  it('W14-6 결과 표가 행 상한에 닿으면 "그 VM 행에 있습니다" 라고 단정하지 않는다 · 상한 수는 API 값', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ ok: false, acctSkipped: i < 10, error: 'e' }));
    const d = { results: many, acctSkippedVms: 310 };
    const v = resultsView(d, { cap: 200 });
    expect(v).toMatchObject({ rows: 200, skipRows: 10, cap: 200, capped: true, skipMissing: true });
    const lines = gpuAcctLines(d, v);
    expect(lines[0]).toMatch(/VM 310대의 수집을 건너뛰었습니다/);
    expect(lines[0]).toMatch(/건너뜀 행이 10개만 있습니다/);
    expect(lines[0]).not.toMatch(/그 VM 행에 있습니다\./);
    expect(resultsCapLine(v)).toMatch(/앞 200건까지만/);
    expect(resultsCapLine(v)).toMatch(/표에 실린 행 기준/);
    // 중앙이 뺀 수를 알면 그 수
    expect(resultsCapLine(resultsView({ results: [{ ok: true }], resultsOmitted: 7 }, { cap: 200 }))).toMatch(/싣지 않은 결과가 7건/);
    // 상한 밖이면 예전 글 그대로 · 줄 없음
    const small = resultsView({ results: rows, acctSkippedVms: 2 }, { cap: 200 });
    expect(small.capped).toBe(false);
    expect(resultsCapLine(small)).toBeNull();
    expect(gpuAcctLines({ results: rows, acctSkippedVms: 2 }, small)[0]).toMatch(/사유는 아래 표의 그 VM 행에 있습니다\./);
    // 상한 값을 모르면(옛 서버) 수를 지어내지 않는다
    expect(resultsCapLine(resultsView(d, { cap: null }))).toMatch(/정해진 수까지만/);
    for (const x of [...lines, resultsCapLine(v)]) expect(x).not.toMatch(/`/);
  });
  it("R15-L3 VM별 테스트도 계정 판정을 따른다 — '막지 않습니다' 가 아니다 · 식힘 분은 API 값", () => {
    expect(gpuAuthStopLine({ authStoppedVms: 0 })).toBeNull();
    expect(gpuAuthStopLine({ authStoppedVms: '3' })).toBeNull();
    const t = gpuAuthStopLine({ authStoppedVms: 3 }, { coolMin: 30 });
    expect(t).toMatch(/VM 3대의 주기 수집을 멈췄습니다/);
    expect(t).toMatch(/끊긴 지 30분 안에는 테스트도 로그온하지 않고/);
    expect(t).not.toMatch(/막지 않습니다/);
    expect(gpuAuthStopLine({ authStoppedVms: 3 })).toMatch(/끊긴 직후\(식힘 동안\)에는/);
    expect(t).not.toMatch(/`/);
  });
  it('R15-L4 SSH 거부 기록 행 — 푸는 길(방식 SSH 직접 · Windows 는 계정 · 비밀번호)', () => {
    const held = { ok: false, error: '게스트작업: x / SSH: 이 VM 에서 게스트 작업은 계정을 받아들였는데 SSH 가 그 계정을 거부한 기록이 있어 SSH 로 넘어가지 않았습니다(…)' };
    expect(isSshHeldRow(held)).toBe(true);
    expect(isSshHeldRow({ ...held, ok: true })).toBe(false);
    expect(sshHeldLine(rows)).toBeNull();
    const line = sshHeldLine([held, held, rows[0]]);
    expect(line).toMatch(/VM 2대는 SSH 로 넘어가지 않았습니다/);
    expect(line).toMatch(/SSH 직접/);
    expect(line).toMatch(/Windows VM/);
    expect(line).not.toMatch(/`/);
  });
  it('R15-L6 실행 로그 색 — 건너뜀은 실패 색이 아니다 · 표지가 낱말보다 먼저', () => {
    expect(testLogTone('━━━ 묶음 1/2 시작')).toBe('hdr');
    expect(testLogTone('12:00:00.000 [vm1] = ⏭ 건너뜀(로그온하지 않음) — 같은 게스트 계정이 앞서 거부돼')).toBe('skip');
    expect(testLogTone('12:00:00.000 [vm1] ✗ 건너뜀 — 같은 게스트 계정', { skip: true })).toBe('skip');
    expect(testLogTone('12:00:00.000 [vm1] ✗ 건너뜀 — VMware Tools 미실행')).toBe('bad');
    expect(testLogTone('12:00:00.000 [vm1] ✗ SSH 로 넘어가지 않음 — … 성공하면 기록이 풀리고')).toBe('bad');
    expect(testLogTone('12:00:00.000 [vm1] ✓ SSH 수집 성공(10.0.0.1)')).toBe('ok');
    expect(testLogTone('12:00:00.000 [vm1] = ✅ 수집 준비 완료')).toBe('ok');
    expect(testLogTone('12:00:00.000 [vm1] = ⚠ 로그인 OK / 읽기 실패 — x')).toBe('bad');
    expect(testLogTone('12:00:00.000 [vm1] ℹ 접속한 IP 가 … 실제 실패 로그온이라')).toBe('info');
    expect(testLogTone('12:00:00.000 [vm1] 명령: /bin/sh -c x')).toBe('cmd');
    expect(testLogTone('12:00:00.000 [vm1] SOAP StartProgramInGuest')).toBe('');
  });
});

// 13회차(사용자 결정 1 — GPU 게스트 수집도 포탈 전체 계정 장부): 진단의 계정 판정 칸 글(순수)
import { describe, it, expect } from 'vitest';
import { gpuAcctLines, resultCounts, isAcctSkipped } from './gpuGuestAcctText.js';

describe('gpuGuestAcctText', () => {
  it('건너뛴 행은 실패 수에 넣지 않는다', () => {
    const rows = [{ ok: true }, { ok: false, error: 'x' }, { ok: false, acctSkipped: true, error: 'y' }, { ok: false, acctSkipped: 'true' }, null];
    expect(resultCounts(rows)).toEqual({ fail: 2, skip: 1, unread: 0 });   // 글자 'true' 는 건너뜀이 아니다(정확히 true 만)
    expect(resultCounts(undefined)).toEqual({ fail: 0, skip: 0, unread: 0 });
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
import { failOnlyRows, failOnlyEmptyText, resultsView, resultsCapLine, gpuAuthStopLine, isSshHeldRow, sshHeldLines, testLogTone } from './gpuGuestAcctText.js';

describe('gpuGuestAcctText — 16회차', () => {
  const rows = [{ ok: true }, { ok: false, error: 'x' }, { ok: false, acctSkipped: true, error: 'y' }, { ok: false, acctSkipped: true, error: 'z' }];
  it("W14-5 '실패한 VM만' 은 머리 표지와 같은 판정 — 건너뜀 행은 빼고 뺀 수를 말한다", () => {
    const f = failOnlyRows(rows);
    expect(f.rows).toHaveLength(1);
    expect(f.rows.length).toBe(resultCounts(rows).fail);
    expect(f.hiddenSkips).toBe(2);
    expect(failOnlyEmptyText(2)).toMatch(/건너뛴 2대는 실패가 아니라/);
    expect(failOnlyEmptyText(0)).toBe('실패한 VM 없음');
    expect(failOnlyRows(undefined)).toEqual({ rows: [], hiddenSkips: 0, hiddenUnread: 0 });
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
    expect(sshHeldLines(rows)).toEqual([]);
    const [line] = sshHeldLines([held, held, rows[0]]);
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

// 17회차(반증 R16-M1 · W16-2 · W16-3 · W16-5 · R16-L1): SSH 거부 기록 두 갈래 · 방식 · 행 상한의 빈 표 · 못 읽음 건너뜀(순수)
import { isSshPendingRow, heldMethodOf, isUnreadSkip, isJudgedSkip, skipRowLabel } from './gpuGuestAcctText.js';

describe('gpuGuestAcctText — 17회차', () => {
  // 폴러 글의 머리(묶음 사이 약속 — 서버 시험 ossecDbg17Rb 가 실제 폴러 글과 대조한다)
  const HELD = '이 VM 의 SSH 가 그 계정을 거부한 기록이 있어 SSH 로 넘어가지 않았습니다(sshd 의 허용 계정 · PAM 설정 확인 …)';
  const PEND = 'SSH 가 그 계정을 거부했고 게스트 작업 확인을 아직 보내지 못했습니다(…)';
  const row = (error, o = {}) => ({ ok: false, error, account: 'root(vc)·auto', ...o });
  it('R16-M1 행 판정 — 확인 통함과 판정 대기를 가른다 · 그 폴에 게스트가 거부해 멈춘 행(authStopped) · 건너뜀 행은 어느 쪽도 아니다', () => {
    expect(isSshHeldRow(row(`게스트작업: x / SSH: ${HELD}`))).toBe(true);
    expect(isSshPendingRow(row(`게스트작업: x / SSH: ${HELD}`))).toBe(false);
    expect(isSshPendingRow(row(`SSH: ${PEND}`))).toBe(true);
    expect(isSshHeldRow(row(`SSH: ${PEND}`))).toBe(false);
    expect(isSshHeldRow(row(`SSH: ${PEND} / ${HELD}`)), '두 글이 함께면 모르는 쪽(대기)').toBe(false);
    expect(isSshPendingRow(row(`SSH: ${PEND} / ${HELD}`))).toBe(true);
    const stopped = row(`게스트작업: 게스트 로그인 실패 / SSH: ${HELD}`, { authStopped: { since: 1 } });
    expect(isSshHeldRow(stopped), 'W16-2 갈래 2 — 같은 VM 에 정지 글과 계정은 맞음 글이 함께 뜨지 않는다').toBe(false);
    expect(isSshPendingRow({ ...stopped, error: `SSH: ${PEND}` })).toBe(false);
    expect(isSshHeldRow(row(HELD, { acctSkipped: true }))).toBe(false);
    expect(isSshHeldRow({ ...row(HELD), ok: true })).toBe(false);
  });
  it("R16-M1 · W16-2 진단 줄 — 확인 통함만 '계정은 맞음' · 판정 대기는 '계정이 맞는지 아직 확인하지 못함' 과 그 VM 의 비밀번호 · 방식에 맞게('SSH 직접' 은 수집 자체를 멈춤)", () => {
    const lines = sshHeldLines([row(`SSH: ${HELD}`, { account: 'root(vc)·ssh' }), row(`게스트작업: x / SSH: ${HELD}`), row(`SSH: ${PEND}`, { account: 'root(vc)·ssh' }), row(`SSH: ${PEND}`, { account: 'root(vc)·ssh' }), { ok: true }]);
    expect(lines).toHaveLength(2);
    const [held, pend] = lines;
    expect(held).toMatch(/VM 2대는 SSH 로 넘어가지 않았습니다 — 확인 통함\(sshd 만 거부 · 계정은 맞음\)/);
    expect(held).toMatch(/방식 ‘SSH 직접’ 인 1대는 수집하지 않았습니다/);
    expect(held).toMatch(/auto 인 1대는 SSH 폴백을 보내지 않았습니다/);
    expect(held).not.toMatch(/SSH 폴백만 멈춤/);
    expect(pend).toMatch(/VM 2대는 SSH 로 넘어가지 않았습니다 — 판정 대기\(계정이 맞는지 아직 확인하지 못함\)/);
    expect(pend).toMatch(/그 VM 의 계정 · 비밀번호도 확인하세요/);
    expect(pend).toMatch(/게스트 작업 확인 하나만 보내/);
    expect(pend).toMatch(/방식 ‘SSH 직접’ 인 2대는 수집하지 않았습니다/);
    expect(pend).not.toMatch(/계정은 맞/);
    for (const x of lines) expect(x).not.toMatch(/`/);
    // 대기만 있으면 '계정은 맞음' 줄이 없다(예전: 대기도 '게스트 작업은 계정을 받아들였는데 … 계정은 맞습니다')
    const only = sshHeldLines([row(`SSH: ${PEND}`)]);
    expect(only).toHaveLength(1);
    expect(only.join(' ')).not.toMatch(/계정은 맞|받아들였는데/);
    // 방식을 모르면(계정 칸 없음 — 옛 엣지) 두 갈래를 함께 말한다(지어내지 않는다)
    expect(sshHeldLines([row(`SSH: ${HELD}`, { account: undefined })])[0]).toMatch(/1대는 수집 방식을 알 수 없습니다/);
    expect(heldMethodOf({ account: 'svc(vc-win)·auto' })).toBe('auto');
    expect(heldMethodOf({ account: 'root(vc)·guestops' })).toBeNull();
    expect(heldMethodOf(null)).toBeNull();
  });
  it('R16-M1 진단 집계(sshPendingVms)가 표의 대기 행보다 많으면 그 수를 말한다 · 못 읽은 값은 0 이 아니다', () => {
    const t = sshHeldLines([row(`SSH: ${PEND}`)], { pendingVms: 5 });
    expect(t[0]).toMatch(/VM 5대는 SSH 로 넘어가지 않았습니다 — 판정 대기/);
    expect(t[0]).toMatch(/진단 집계는 5대이고 아래 표의 실패 행은 1행/);
    expect(sshHeldLines([], { pendingVms: 2 })[0]).toMatch(/VM 2대는 SSH 로 넘어가지 않았습니다 — 판정 대기/);
    expect(sshHeldLines([], { pendingVms: '2' })).toEqual([]);
    expect(sshHeldLines([], { pendingVms: 0 })).toEqual([]);
    expect(sshHeldLines([row(`SSH: ${PEND}`)], { pendingVms: 1 })[0]).not.toMatch(/진단 집계/);
  });
  it("W16-3 '실패한 VM만' 빈 표 — 표가 행 상한에 닿았으면 '실패한 VM 없음' 이라고 단정하지 않는다", () => {
    const ok200 = Array.from({ length: 200 }, () => ({ ok: true }));
    const v = resultsView({ results: ok200, resultsOmitted: 37 }, { cap: 200 });
    const t = failOnlyEmptyText(failOnlyRows(ok200), v);
    expect(t).toMatch(/^표에 실린 행에는 실패한 VM 이 없습니다/);
    expect(t).toMatch(/표에 싣지 않은 결과 37건은 이 거르기로 볼 수 없습니다/);
    expect(t).not.toMatch(/^실패한 VM 없음/);
    const v2 = resultsView({ results: ok200 }, { cap: 200 });
    expect(failOnlyEmptyText(failOnlyRows(ok200), v2)).toMatch(/결과 표의 행 상한 밖 결과는 이 거르기로 볼 수 없습니다/);
    // 잘리지 않았으면 예전 그대로
    expect(failOnlyEmptyText(failOnlyRows([{ ok: true }]), resultsView({ results: [{ ok: true }] }, { cap: 200 }))).toBe('실패한 VM 없음');
  });
  it("W16-5 정지 기록 못 읽음 행은 '계정 판정으로 건너뛴' 수에 넣지 않는다 — 머리 수 · 빈 표 글 · 행 상한 견줌 · 행 머리", () => {
    const UNREAD = '정지 기록 파일을 읽지 못해 이번 수집을 건너뜁니다 — 인증 실패가 확인된 것이 아닙니다(다음 수집이 다시 봅니다)';
    const judged = (i) => ({ vm: `j${i}`, ok: false, acctSkipped: true, error: '같은 게스트 계정의 거부가 이어져 그 계정을 멈췄습니다 — 계정을 고치면 자동 재개합니다' });
    const unread = (i) => ({ vm: `u${i}`, ok: false, acctSkipped: true, error: UNREAD });
    const rs = [judged(1), judged(2), judged(3), unread(4), unread(5)];
    expect(resultCounts(rs)).toEqual({ fail: 0, skip: 3, unread: 2 });
    const f = failOnlyRows(rs);
    expect([f.rows.length, f.hiddenSkips, f.hiddenUnread]).toEqual([0, 3, 2]);
    const t = failOnlyEmptyText(f);
    expect(t).toBe('실패한 VM 없음(건너뛴 5대(계정 판정 3 · 정지 기록 못 읽음 2)는 실패가 아니라 이 거르기에서 뺐습니다)');
    expect(failOnlyEmptyText(failOnlyRows([unread(1)]))).toBe('실패한 VM 없음(정지 기록을 못 읽어 건너뛴 1대는 실패가 아니라 이 거르기에서 뺐습니다)');
    expect(failOnlyEmptyText(3)).toMatch(/계정 판정으로 건너뛴 3대/);   // 옛 호출 꼴(수 하나)
    expect(isUnreadSkip(unread(1))).toBe(true);
    expect(isJudgedSkip(unread(1))).toBe(false);
    expect(isUnreadSkip({ ok: false, acctSkipped: true, acctUnread: true, error: 'x' }), '중앙 정제가 받는 표지').toBe(true);
    expect(isUnreadSkip({ ok: false, error: UNREAD }), '건너뜀 행이 아니면 아니다').toBe(false);
    expect(skipRowLabel(unread(1))).toBe('건너뜀(정지 기록 못 읽음)');
    expect(skipRowLabel(judged(1))).toBe('건너뜀(계정 판정)');
    // 행 상한 견줌: 서버 acctSkippedVms 는 계정 판정만 — 표의 못 읽음 행은 견주지 않는다
    const v = resultsView({ results: rs, acctSkippedVms: 3, acctUnread: 2 }, { cap: 200 });
    expect([v.skipRows, v.skipMissing]).toEqual([3, false]);
    expect(resultsView({ results: rs, acctSkippedVms: 4 }, { cap: 200 }).skipMissing).toBe(true);
  });
  it('R16-L1 vCenter 멈춤 줄은 서로 다른 VM 수를 단정하지 않는다', () => {
    const [t] = gpuAcctLines({ vcAcctStopped: true });
    expect(t).toMatch(/같은 게스트 계정의 거부가 이 vCenter 에서 이어져 이 vCenter 의 수집을 멈췄습니다/);
    expect(t).not.toMatch(/서로 다른 VM/);
  });
});

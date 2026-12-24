/**
 * authSkipText — v2.591(감사 F1·F2·F4·F5) 인증 실패 정지를 보조 수집기·게스트 계정·메일·네트워크 모니터
 * 화면이 **말하게** 하는 문구. 고정하는 것: 조용히 빼지 않는다(개수·이름) · 원인을 단정하지 않는다 ·
 * 수동 실행은 막지 않는다는 사실 · 백틱 0(BoldText 는 강조만 해석한다).
 */
import { describe, it, expect } from 'vitest';
import { vcAuthSkipNote, guestAuthLines, mailAuthStopText, netmonStopBadge, cloneRunMark } from './authSkipText.js';

const NOW = Date.UTC(2026, 8, 23, 3, 30, 0); // 고정 기준 시각(Date.now() 를 쓰지 않는다 — CLAUDE.md v2.517)
const stop = { since: NOW - 30 * 60_000, at: NOW - 5 * 60_000, attempts: 2, reason: 'SMTP 인증 실패 — 서버 응답 535' };

describe('vcAuthSkipNote (F1)', () => {
  it('정지 vCenter 가 없으면 빈 문자열(말할 것이 없다)', () => {
    expect(vcAuthSkipNote(null)).toBe('');
    expect(vcAuthSkipNote([])).toBe('');
    // 다른 사유로 건너뛴 것은 인증 정지가 아니다 — 이 문장에 섞지 않는다
    expect(vcAuthSkipNote([{ vcenterId: 'vc1', why: 'no-folder' }])).toBe('');
  });

  it('건너뜀 목록(why)과 정지 전용 목록 둘 다 받는다 · 개수와 이름을 밝힌다', () => {
    const a = vcAuthSkipNote([{ vcenterId: 'vc1', name: 'HQ', why: 'auth-stopped' }, { vcenterId: 'vc2', why: 'no-folder' }], { what: '현재 사용자 수집' });
    expect(a).toContain('vCenter 1곳');
    expect(a).toContain('HQ');
    expect(a).toContain('현재 사용자 수집');
    const b = vcAuthSkipNote([{ vcenterId: 'a' }, { vcenterId: 'b' }, { vcenterId: 'c' }, { vcenterId: 'd' }, { vcenterId: 'e' }, { vcenterId: 'f' }]);
    expect(b).toContain('vCenter 6곳');
    expect(b).toContain('외 2곳'); // 앞 4개 + 나머지 개수 — 조용히 자르지 않는다
  });

  it('수동 실행 버튼 이름이 있으면 막지 않는다는 사실을 말한다', () => {
    const s = vcAuthSkipNote([{ vcenterId: 'vc1' }], { manual: '지금 수집' });
    expect(s).toContain("'지금 수집'은 막지 않습니다");
    expect(vcAuthSkipNote([{ vcenterId: 'vc1' }])).not.toContain('막지 않습니다(1회');
  });
});

describe('guestAuthLines (F2)', () => {
  it('기록이 없거나 아무 일도 없으면 빈 배열', () => {
    expect(guestAuthLines(null)).toEqual([]);
    expect(guestAuthLines({ vmStopped: 0, vmSkipped: 0 })).toEqual([]);
  });

  // 13회차 C10: OS 판별 응답도 문턱(threshold)을 싣는다 — 시험 입력도 서버 모양대로 싣는다(예전 입력은 칸이 없어 화면이 3 을 지어냈다)
  it('OS 스캐너 모양(vcStopped 배열 · breakerTripped · breakerSkipped · threshold)', () => {
    const lines = guestAuthLines({ vcStopped: [{ vcenterId: 'vc1' }], breakerTripped: [{ vcenterId: 'vc1' }], breakerSkipped: 7, threshold: 3, vmStopped: 3, vmSkipped: 10 });
    expect(lines.length).toBe(4);
    expect(lines[0]).toContain('vc1');
    expect(lines[1]).toContain('연속 3회 이상');
    expect(lines[1]).toContain('남은 VM 7대');
    expect(lines.join(' ')).toContain('거부 3대');
    expect(lines.join(' ')).toContain('건너뛴 VM 10대');
  });

  it('같은 계정을 다른 이름으로 쓴 거부로 쉬는 작업 — 제 계정을 고치라고 하지 않고 언제 다시 보는지 말한다(분은 서버 값 · 없으면 지어내지 않는다)', () => {
    const [t, ...rest] = guestAuthLines({ jobStopped: { attempts: 1, other: true, coolMin: 30 } }, { manual: '지금' });
    expect(rest).toEqual([]); expect(t).toContain('다른 이름으로 쓴 작업이 거부'); expect(t).toContain('30분'); expect(t).not.toMatch(/비밀번호를 고치면|막지 않습니다|`/);
    expect(guestAuthLines({ jobStopped: { attempts: 1, other: true } })[0]).not.toMatch(/\d+분/);
    expect(guestAuthLines({ jobStopped: { attempts: 1 } })[0]).toContain('비밀번호를 고치면');
  });
  it('게스트 스캔 모양(vcStopped 객체 · jobStopped · breaker 객체) — 임계는 서버 값을 쓴다', () => {
    const lines = guestAuthLines({ vcStopped: { vcenterId: 'vc9' }, jobStopped: { attempts: 1 }, breaker: { threshold: 4, tripped: ['x'], skipped: 6 } }, { manual: '지금' });
    expect(lines[0]).toContain('vc9');
    expect(lines[1]).toContain('작업 계정');
    expect(lines[1]).toContain('실패 1회');
    expect(lines[1]).toContain("'지금'은 막지 않습니다");
    expect(lines[2]).toContain('연속 4회');
    expect(lines[2]).toContain('남은 VM 6대');
  });

  it('시도 횟수를 모르면 지어내지 않는다(Number(null) === 0 함정)', () => {
    const lines = guestAuthLines({ jobStopped: { attempts: null } });
    expect(lines[0]).not.toContain('실패 0회');
  });

  // 11회차(반증 10회차 남긴 것 K5): 앞선 거부의 30분 식힘으로 건너뛴 것은 '연속 3회라' 가 아니다 — 사실과 언제 다시 되는지
  it('식힘만으로 건너뜀(이 실행의 끊김 없음) — 연속 N회를 말하지 않고 약 N분 뒤를 말한다(두 모양)', () => {
    const os = guestAuthLines({ breakerTripped: [], breakerSkipped: 5, breakerCool: 5, breakerCoolUntil: NOW + 12 * 60_000 }, { now: NOW });
    expect(os.join(' ')).not.toContain('연속');
    expect(os[0]).toContain('앞서 거부돼');
    expect(os[0]).toContain('VM 5대');
    expect(os[0]).toContain('이 실행에서 거부된 것이 아닙니다');
    expect(os[0]).toContain('약 12분 뒤부터');
    const gs = guestAuthLines({ breaker: { threshold: 3, tripped: [], skipped: 4, cool: 4, coolUntil: NOW - 60_000 } }, { now: NOW });
    expect(gs.join(' ')).not.toContain('연속');
    expect(gs[0]).toContain('지금은 다시 시도할 수 있습니다');
  });

  it('끊김과 식힘이 섞이면 둘로 나눠 센다 · 식힘 수를 싣지 않은 옛 기록은 끊김이 없을 때만 식힘으로 본다 · 풀리는 시각을 모르면 지어내지 않는다', () => {
    const mix = guestAuthLines({ breakerTripped: [{ vcenterId: 'a' }], breakerSkipped: 9, breakerCool: 4, breakerCoolUntil: NOW + 60_000 }, { now: NOW });
    expect(mix[0]).toContain('거부가 이어져 남은 VM 5대');   // 13회차 C10: 문턱을 싣지 않은 기록 — 수를 지어내지 않는다(예전 기대 '연속 3회라' 는 화면이 박은 수)
    expect(mix[1]).toContain('VM 4대');
    const old = guestAuthLines({ breakerSkipped: 3 }, { now: NOW });
    expect(old.join(' ')).not.toContain('연속');
    // 12회차 C9: 식힘 길이는 응답 값(coolMin) — 값을 싣지 않은 옛 기록이면 수를 지어내지 않는다(예전 기대 '멈춘 지 30분이 지나면' 은 글에 박은 수였다)
    expect(old[0]).toContain('식힘이 끝나면');
    expect(old[0]).not.toMatch(/\d+분/);
    expect(guestAuthLines({ breakerSkipped: 3, coolMin: 30 }, { now: NOW })[0]).toContain('멈춘 지 30분이 지나면');
    expect(guestAuthLines({ breakerTripped: [1], breakerSkipped: 3, threshold: 3 }, { now: NOW })[0]).toContain('연속 3회 이상이라 남은 VM 3대');
    expect(guestAuthLines({ breaker: { tripped: [], skipped: 2, cool: 2 } }, { now: NOW })[0]).toContain('식힘이 끝나면');   // 12회차 C9 — 값이 없으면 수를 지어내지 않는다
    expect(guestAuthLines({ breaker: { tripped: [], skipped: 2, cool: 2, coolMin: 30 } }, { now: NOW })[0]).toContain('멈춘 지 30분이 지나면');
  });

  // 12회차 R12-L1 · C9(포탈 전체 장부): 같은 계정을 쓰는 실행 · 도구가 함께 센다 — 이 실행의 거부가 든 끊김만 '연속 N회라', 다른 실행이 낸 것은 식힘 · 식힘 길이는 응답 값
  it('식힘 길이는 응답 값(coolMin · breaker.coolMin)을 쓴다 — 30 을 박지 않는다 · 끊김만 있고 남은 VM 0 이면 "남은 VM 0대" 를 말하지 않는다 · 이 실행의 거부 포함을 밝힌다', () => {
    const os = guestAuthLines({ breakerSkipped: 2, breakerCool: 2, coolMin: 45 }, { now: NOW });
    expect(os[0]).toContain('멈춘 지 45분이 안 되어');
    expect(os[0]).toContain('멈춘 지 45분이 지나면');
    expect(os[0]).not.toContain('30분');
    const gs = guestAuthLines({ breaker: { tripped: [], skipped: 1, cool: 1, coolMin: 20, coolUntil: NOW - 1 } }, { now: NOW });
    expect(gs[0]).toContain('지금은 다시 시도할 수 있습니다(20분이 지났습니다)');
    expect(gs[0]).toContain('다른 실행 · 도구가 멈췄을 수 있습니다');
    const zero = guestAuthLines({ breaker: { threshold: 3, tripped: [{ kind: 'nobasis' }], skipped: 0 } }, { now: NOW });
    expect(zero).toHaveLength(1);
    expect(zero[0]).not.toContain('남은 VM 0대');
    expect(zero[0]).toContain('그 계정(또는 그 vCenter)을 멈췄습니다');
    expect(guestAuthLines({ breakerTripped: [1], breakerSkipped: 4 }, { now: NOW })[0]).toContain('이 실행의 거부 포함');
  });

  // 13회차 계약 C10 · R13-L6 · W13-7: 문턱은 응답 값 — OS 판별(threshold) · 게스트 조사(breaker.threshold) · 값이 없으면 숫자 없이 · 셈은 갈래마다 사실대로
  it('문턱은 응답 값(threshold · breaker.threshold)을 쓰고 없으면 숫자를 지어내지 않는다 · 계정은 거부 로그온마다 · vCenter 멈춤은 서로 다른 VM 이라고 밝힌다', () => {
    const os = guestAuthLines({ breakerTripped: [{ vcenterId: 'a' }], breakerSkipped: 2, threshold: 5 }, { now: NOW });
    expect(os[0]).toContain('연속 5회 이상이라 남은 VM 2대');
    const gs = guestAuthLines({ breaker: { threshold: 3, tripped: [{ kind: 'confirmed' }], skipped: 0 } }, { now: NOW });
    expect(gs[0]).toContain('연속 3회 이상이라 그 계정(또는 그 vCenter)을 멈췄습니다');
    const none = guestAuthLines({ breakerTripped: [{ vcenterId: 'a' }], breakerSkipped: 2 }, { now: NOW });
    expect(none[0]).toContain('거부가 이어져 남은 VM 2대');
    expect(none[0]).not.toMatch(/연속 \d+회/);
    for (const l of [...os, ...gs, ...none]) {
      expect(l).toContain('계정은 거부 로그온마다');
      expect(l).toContain('vCenter 멈춤은 서로 다른 VM');
      expect(l).not.toContain('함께 셉니다(서로 다른 VM)');   // 예전 글 — 계정 판정까지 서로 다른 VM 으로 센다고 말했다
    }
  });

  // W13-8: 식힘 수가 건너뜀 수보다 큰 응답(서버 값이 어긋남)이어도 '남은 VM −n대' 를 말하지 않는다 — 식힘 수는 건너뜀 수로 자른다(Math.min 방어선)
  it('식힘 수가 건너뜀 수보다 크면 건너뜀 수까지만 식힘으로 센다(남은 VM 음수 없음)', () => {
    const os = guestAuthLines({ breakerTripped: [{ vcenterId: 'a' }], breakerSkipped: 2, breakerCool: 5, threshold: 3, coolMin: 30 }, { now: NOW });
    expect(os.join(' ')).not.toMatch(/남은 VM -/);
    expect(os.join(' ')).not.toContain('남은 VM');
    expect(os[0]).toContain('그 계정(또는 그 vCenter)을 멈췄습니다');
    expect(os[1]).toContain('VM 2대');
    expect(os[1]).not.toContain('VM 5대');
    const gs = guestAuthLines({ breaker: { threshold: 3, tripped: [], skipped: 1, cool: 4, coolMin: 30 } }, { now: NOW });
    expect(gs).toHaveLength(1);
    expect(gs[0]).toContain('VM 1대');
  });

  it('정지 기록 파일을 못 읽어 조사하지 않은 VM(vmUnread) — 인증 실패라고 말하지 않는다', () => {
    const lines = guestAuthLines({ vmUnread: 3 });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('VM 3대');
    expect(lines[0]).toContain('인증 실패가 확인된 것이 아닙니다');
  });
});

describe('mailAuthStopText (F4) / netmonStopBadge (F5)', () => {
  it('메일: 정지가 없으면 빈 문자열 · 있으면 자동 발송을 멈췄다고 말하고 테스트 발송은 막지 않는다', () => {
    expect(mailAuthStopText(null, NOW)).toBe('');
    const s = mailAuthStopText(stop, NOW);
    expect(s).toContain('자동 발송을 멈췄습니다');
    expect(s).toContain("'메일 테스트'는 막지 않습니다");
    expect(s).toContain('535');
  });

  it('네트워크 모니터: 멈춘 쪽만 배지에 적고 title 에는 별표를 남기지 않는다', () => {
    expect(netmonStopBadge(null, NOW)).toBe(null);
    expect(netmonStopBadge({}, NOW)).toBe(null);
    const b = netmonStopBadge({ B: stop }, NOW);
    expect(b.label).toBe('인증 실패 정지(B)');
    expect(b.title).toContain('B 서버');
    expect(b.title).toContain('주기 실행을 멈췄습니다');
    expect(b.title).not.toContain('**'); // title 속성은 BoldText 를 거치지 않는다
    expect(netmonStopBadge({ A: stop, B: stop }, NOW).label).toBe('인증 실패 정지(A·B)');
  });
});

describe('cloneRunMark (F1)', () => {
  it('인증 정지로 건너뛴 실행은 실패도 성공도 아니다', () => {
    expect(cloneRunMark({ ok: false, skipped: true })).toEqual({ icon: '⏸', tone: 'amber' });
    expect(cloneRunMark({ ok: true })).toEqual({ icon: '✅', tone: 'green' });
    expect(cloneRunMark({ ok: false })).toEqual({ icon: '⛔', tone: 'red' });
  });
});

describe('문구 위생', () => {
  it('어느 문구에도 백틱이 없다(BoldText 는 강조만 해석한다)', () => {
    const all = [
      vcAuthSkipNote([{ vcenterId: 'vc1' }], { manual: '지금 수집' }),
      ...guestAuthLines({ vcStopped: [{ vcenterId: 'v' }], jobStopped: { attempts: 1 }, breaker: { tripped: [1], skipped: 2 }, vmStopped: 1, vmSkipped: 1 }, { manual: '지금' }),
      ...guestAuthLines({ breaker: { tripped: [], skipped: 2, cool: 2, coolUntil: NOW + 60_000 }, vmUnread: 1 }, { now: NOW }),
      ...guestAuthLines({ breaker: { tripped: [1], skipped: 0, coolMin: 30 }, breakerCool: 1, breakerSkipped: 1 }, { now: NOW }),
      mailAuthStopText(stop, NOW),
      netmonStopBadge({ A: stop }, NOW).title,
    ].join('\n');
    expect(all).not.toContain('`');
  });
});

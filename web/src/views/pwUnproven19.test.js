// 19회차 PN-L5 — '묻지 않고 받아 준 로그인' 의 화면 글(서버 pwUnproven 칸)을 한 곳(sshAccessText)에서 쓰고, 정지 안내가 그 까닭을 말한다.
import { describe, it, expect } from 'vitest';
import { PW_UNPROVEN_NOTE, PW_UNPROVEN_CHIP, USE_CODE_TEXT, pwUnprovenStopTail } from './sshAccessText.js';
import { authStopNote } from './tools/bmUsageText.js';
import { resultText } from './keyvault/targetView.js';

describe('묻지 않고 받아 준 로그인 — 화면 글', () => {
  it('고정 글 — 백틱 · 숫자 없음 · 무엇이 풀리지 않는지 말한다', () => {
    for (const s of [PW_UNPROVEN_NOTE, PW_UNPROVEN_CHIP]) expect(/[`0-9]/.test(s)).toBe(false);
    expect(PW_UNPROVEN_NOTE).toMatch(/인증 정지와 계정 판정은 풀리지 않습니다/);
    expect(USE_CODE_TEXT['pw-unasked']).toMatch(/묻지 않고/);
    expect(resultText({ connected: false, kind: 'pw-unasked', reason: 'r' })).toEqual({ tone: 'warn', chip: '비밀번호 확인 안 됨', why: 'r' });
  });
  it('정지 목록의 꼬리 — 표지가 있는 정지만 세고 이름은 넷까지 · 없으면 빈 글', () => {
    expect(pwUnprovenStopTail([{ name: 'a' }, { name: 'b' }])).toBe('');
    const tail = pwUnprovenStopTail(['a', 'b', 'c', 'd', 'e'].map((name) => ({ name, pwUnproven: true })).concat([{ name: 'z' }]));
    expect(tail).toMatch(/^ 그중 5대\(a · b · c · d 외 1대\)는 마지막 수집에서 서버가 \*\*비밀번호를 묻지 않고 로그인을 받아 줘\*\*/);
    expect(tail.includes('`')).toBe(false);
  });
  it('베어메탈 사용률 정지 안내 — 끝에 그 까닭을 붙인다(표지가 있을 때만)', () => {
    const at = Date.now() - 3_600_000;
    const plain = authStopNote([{ name: 'x', since: at }]);
    expect(plain).not.toMatch(/묻지 않고/);
    expect(authStopNote([{ name: 'x', since: at }, { name: 'y', since: at, pwUnproven: true }])).toBe(`${plain.replace('**1대는', '**2대는').replace('(x)', '(x · y)')}${pwUnprovenStopTail([{ name: 'y', pwUnproven: true }])}`);
  });
});

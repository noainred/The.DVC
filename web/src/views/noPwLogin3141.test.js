// v3.141 — 비밀번호 로그인을 받지 않는 서버(키만 받음)는 거부가 아니다(서버 sshaccess/loginMark.js): 접속 시험의 칩 · 사용 기록의 글이 ‘로그인 거부 · 로그인 실패’ 로 읽히지 않고, 앞 결과 때문에 나머지 서버를 보내지 않는 일도 없다.
import { describe, it, expect } from 'vitest';
import { USE_CODE_TEXT, isNotSent } from './sshAccessText.js';
import { resultText, stopsAccount, toResult, runTests } from './keyvault/targetView.js';
import { failText } from './keyvault/historyCodes.js';
import { usageResult } from './keyvault/kindsView.js';

const WHY = '이 서버는 비밀번호 로그인을 받지 않습니다 — 비밀번호를 보내지 않았습니다.';
describe('비밀번호 로그인을 받지 않는 서버 — 화면 글', () => {
  it('접속 시험의 칩 — 거부가 아니라 주의로, 까닭은 서버의 글 그대로', () => {
    expect(resultText(toResult({ ok: false, kind: 'no-password-login', reason: WHY }))).toEqual({ tone: 'warn', chip: '비밀번호 로그인을 받지 않음', why: WHY });
    expect(resultText({ connected: false, kind: 'auth-rejected', reason: 'r' })).toEqual({ tone: 'bad', chip: '로그인 거부', why: 'r' });   // 견줌 — 거부는 그대로 거부다
  });
  it('사용 기록 — 코드 그대로 보이지 않는다 · 보내지 않은 것이 아니라 접속하지 못한 것이다', () => {
    expect(USE_CODE_TEXT['no-password-login']).toBe('비밀번호 로그인을 받지 않음'); expect(failText('no-password-login')).toBe('비밀번호 로그인을 받지 않음'); expect(isNotSent('no-password-login')).toBe(false);
    expect(usageResult({ lastOk: false, lastCode: 'no-password-login', lastOkAt: 5 })).toEqual({ t: '비밀번호 로그인을 받지 않음', tone: 'bad', sinceOk: 5 });
  });
  it('차례대로 시험 — 같은 계정의 앞 서버가 이 결과여도 나머지에 이어서 보낸다(거부면 멈춘다)', async () => {
    const plan = ['a', 'b', 'c'].map((id) => ({ id, ref: `bm:${id}`, name: id, acct: 'ACC', why: '', body: { ref: `bm:${id}` } }));
    const go = async (kind) => { const sent = []; const done = await runTests(plan, async (b) => { sent.push(b.ref); return b.ref === 'bm:a' ? { ok: false, kind, reason: WHY } : { ok: true }; }); return [sent, done.map((x) => x.result.kind)]; };
    expect(stopsAccount({ kind: 'no-password-login' })).toBe(false);
    expect(await go('no-password-login')).toEqual([['bm:a', 'bm:b', 'bm:c'], ['no-password-login', 'ok', 'ok']]); expect(await go('auth-rejected')).toEqual([['bm:a'], ['auth-rejected', 'held', 'held']]);
  });
});

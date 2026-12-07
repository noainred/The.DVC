// assetMailText.test.js — 인프라 자산 주간 메일 화면 규칙. 서버 assetmail/rules.js · isidu/mailRules.js · isidu/digestRules.js 와 **같은 입력으로 대조**한다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SKIP_TEXT, STEP_TEXT, isEmail, daysText, planCount, contactIssue, settingsDirty, historyText, runningText, slotText, newContact } from './assetMailText.js';

const R = await import('../../../../server/src/assetmail/rules.js');
const M = await import('../../../../server/src/isidu/mailRules.js');
const D = await import('../../../../server/src/isidu/digestRules.js');

describe('서버 사본 대조', () => {
  it('보내지 않은 사유 글자가 서버 SKIP_CODES 와 1:1', () => {
    expect(Object.keys(SKIP_TEXT).sort()).toEqual([...R.SKIP_CODES].sort());
  });
  it('진행 단계 글자가 서버 build.js 의 파일 빌더 키와 1:1(소스에서 뽑아 대조 — build.js 는 store 를 불러 vitest 에서 띄우지 않는다)', () => {
    const src = fs.readFileSync(fileURLToPath(new URL('../../../../server/src/assetmail/build.js', import.meta.url)), 'utf8');
    const body = /const BUILDERS = Object\.freeze\(\{([\s\S]*?)\}\);/.exec(src)[1];
    const keys = [...body.matchAll(/(\w+): \{ fn:/g)].map((m) => m[1]);
    expect(keys.length).toBe(12);
    expect(Object.keys(STEP_TEXT).sort()).toEqual(keys.sort());
  });
  it('주소 형식 판정이 서버와 같다', () => {
    for (const s of ['a@corp.local', 'A.B+c@sub.corp.co.kr', 'nope', 'a@b', 'a b@corp.local', '"x"@corp.local', `${'a'.repeat(65)}@corp.local`, 'a@-corp.local', '', null]) {
      expect(isEmail(s)).toBe(M.isEmail(s));
    }
  });
  it('요일 글자가 서버와 같다', () => {
    for (const d of [[1], [1, 3, 5], [0, 1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5], [], [6, 0]]) expect(daysText(d)).toBe(D.daysLabel(d));
  });
  it('받는 사람 세기(메일 통 수)가 서버 planDeliveries · plannedMailCount 와 같다', () => {
    const corps = [{ id: 'vcA', name: 'A' }, { id: 'vcB', name: 'B' }, { id: 'vcC', name: 'C' }];
    const cases = [
      { contacts: [] },
      { contacts: [{ scope: 'corp', vcenterId: 'vcA', email: 'a@corp.local', edition: 'admin' }] },
      { contacts: [{ scope: 'all', email: 'l@corp.local', edition: 'normal' }, { scope: 'corp', vcenterId: 'vcA', email: 'L@corp.local', edition: 'admin' }] },
      { contacts: [{ scope: 'corp', vcenterId: 'vcB', email: 'b@corp.local', enabled: false }] },
      { includeAdmin: true, contacts: [{ scope: 'corp', vcenterId: 'vcC', email: 'c@corp.local' }] },
      { contacts: [{ scope: 'corp', vcenterId: 'vcGone', email: 'g@corp.local' }, { scope: 'all', email: 'x@corp.local', edition: 'admin' }] },
    ];
    for (const s of cases) {
      const srv = R.planDeliveries(R.settingsOf({ ...s, contacts: s.contacts.map((c, i) => ({ id: `c${i}xxxxxx`, ...c })) }), corps, s.includeAdmin ? ['ops@corp.local'] : []);
      const web = planCount(s, corps, s.includeAdmin ? 1 : 0);
      expect(web.mails).toBe(R.plannedMailCount(srv));
      expect(web.corps).toBe(srv.corps.length);
      expect(web.withoutOwn).toBe(srv.corpsWithoutOwn.length);
    }
  });
});

describe('화면 규칙', () => {
  it('담당자 문제 — 주소 · 법인 · 지워진 vCenter', () => {
    const ids = new Set(['vcA']);
    expect(contactIssue({ scope: 'all', email: 'a@corp.local' }, ids)).toBe('');
    expect(contactIssue({ scope: 'all', email: 'nope' }, ids)).toBe('메일 주소 형식');
    expect(contactIssue({ scope: 'corp', vcenterId: '', email: 'a@corp.local' }, ids)).toBe('법인을 고르세요');
    expect(contactIssue({ scope: 'corp', vcenterId: 'vcZ', email: 'a@corp.local' }, ids)).toMatch(/지금 없는 법인/);
  });
  it('바뀐 칸 판정 — 같은 값이면 false · 담당자 한 칸만 바뀌어도 true', () => {
    const s = { enabled: true, days: [1], time: '08:00', includeAdmin: false, vmLive: true, files: { vm: true }, allowDomains: [], contacts: [{ id: 'c1', scope: 'all', vcenterId: '', name: '', email: 'a@corp.local', role: 'infra', edition: 'normal', enabled: true }] };
    expect(settingsDirty(JSON.parse(JSON.stringify(s)), s)).toBe(false);
    expect(settingsDirty({ ...s, contacts: [{ ...s.contacts[0], edition: 'admin' }] }, s)).toBe(true);
    expect(settingsDirty({ ...s, contacts: [...s.contacts, newContact()] }, s)).toBe(true);
  });
  it('기록 · 진행 글자 · 시각', () => {
    expect(historyText({ state: 'sent', corps: 3, mails: 7 })).toBe('법인 3곳 · 메일 7통');
    expect(historyText({ state: 'skipped', code: 'no-recipients' })).toBe(SKIP_TEXT['no-recipients']);
    expect(runningText({ kind: 'schedule', done: 2, total: 5, current: 'vc-a', step: 'ipLedger', sent: 3, failed: 0 })).toBe('예약 회차 진행 중 — 법인 2/5 (vc-a › IP 대장) · 보냄 3통');
    expect(slotText(Date.UTC(2026, 11, 6, 23, 0), 540)).toBe('2026-12-07 08:00');
    expect(slotText(null)).toBe('—');
  });
});

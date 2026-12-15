// assetMailText.test.js — 인프라 자산 주간 메일 화면 규칙. 서버 assetmail/rules.js · isidu/mailRules.js · isidu/digestRules.js 와 **같은 입력으로 대조**한다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SKIP_TEXT, MISSED_TEXT, STEP_TEXT, isEmail, daysText, planCount, contactIssue, settingsDirty, historyText, runningText, blockedText, watchingStatus, slotText, newContact, domainAllowed, corpLabel, parseDomains } from './assetMailText.js';

const R = await import('../../../../server/src/assetmail/rules.js');
const M = await import('../../../../server/src/isidu/mailRules.js');
const D = await import('../../../../server/src/isidu/digestRules.js');

describe('서버 사본 대조', () => {
  it('보내지 않은 사유 글자가 서버 SKIP_CODES 와 1:1', () => {
    expect(Object.keys(SKIP_TEXT).sort()).toEqual([...R.SKIP_CODES].sort());
  });
  it('놓친 회차 사유 글자가 서버 MISSED_CODES 와 1:1', () => {
    expect(Object.keys(MISSED_TEXT).sort()).toEqual([...R.MISSED_CODES].sort());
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
  it('허용 도메인 판정이 서버와 같다', () => {
    for (const [e, allow] of [['a@corp.local', []], ['a@corp.local', ['corp.local']], ['a@sub.corp.local', ['corp.local']], ['a@xcorp.local', ['corp.local']], ['a@other.com', ['corp.local', 'other.com']], ['a@CORP.local', ['corp.local']]]) {
      expect(domainAllowed(e, allow)).toBe(R.domainAllowed(e, allow));
    }
  });
  it('받는 사람 세기(메일 통 수)가 서버 planDeliveries · plannedMailCount 와 같다 — 법인 = DataCenter · 장비만 있는 법인 · 허용 도메인', () => {
    // 서버는 corpsOf 모양(vcIds) · 화면은 GET 응답 모양(vcenters = 개수) — 같은 법인에서 둘을 만든다
    const base = [{ id: 'dc:A', name: 'A', vcIds: ['a1', 'a2'] }, { id: 'dc:B', name: 'B', vcIds: ['b1'] }, { id: 'vc:c1', name: 'C', vcIds: ['c1'] }, { id: 'dc:D', name: 'D', vcIds: [] }];
    const webCorps = base.map((c) => ({ id: c.id, name: c.name, vcenters: c.vcIds.length, dc: c.id.startsWith('dc:') }));
    const cases = [
      { contacts: [] },
      { contacts: [{ scope: 'corp', corpId: 'dc:A', email: 'a@corp.local', edition: 'admin' }] },
      { contacts: [{ scope: 'all', email: 'l@corp.local', edition: 'normal' }, { scope: 'corp', corpId: 'dc:A', email: 'L@corp.local', edition: 'admin' }] },
      { contacts: [{ scope: 'corp', corpId: 'dc:B', email: 'b@corp.local', enabled: false }] },
      { includeAdmin: true, contacts: [{ scope: 'corp', corpId: 'vc:c1', email: 'c@corp.local' }] },
      { contacts: [{ scope: 'corp', corpId: 'dc:gone', email: 'g@corp.local' }, { scope: 'all', email: 'x@corp.local', edition: 'admin' }] },
      { contacts: [{ scope: 'all', email: 'x@corp.local' }, { scope: 'corp', corpId: 'dc:D', email: 'd@corp.local' }] },
      { allowDomains: ['corp.local'], contacts: [{ scope: 'all', email: 'x@other.com' }, { scope: 'corp', corpId: 'dc:B', email: 'b@sub.corp.local' }] },
    ];
    for (const s of cases) {
      const srv = R.planDeliveries(R.settingsOf({ ...s, contacts: s.contacts.map((c, i) => ({ id: `c${i}xxxxxx`, ...c })) }), base, s.includeAdmin ? ['ops@corp.local'] : []);
      const web = planCount(s, webCorps, s.includeAdmin ? ['corp.local'] : []);
      expect([web.mails, web.corps, web.withoutOwn], JSON.stringify(s)).toEqual([R.plannedMailCount(srv), srv.corps.length, srv.corpsWithoutOwn.length]);
    }
  });
  it('통합 관리자 주소가 허용 도메인 밖이면 서버처럼 세지 않는다(반증 2회차 N14 — 화면은 4통 · 서버는 1통이었다)', () => {
    const base = [{ id: 'dc:A', name: 'A', vcIds: ['a1'] }, { id: 'dc:B', name: 'B', vcIds: ['b1'] }];
    const webCorps = base.map((c) => ({ id: c.id, name: c.name, vcenters: c.vcIds.length }));
    for (const admins of [['ops@other.com'], ['ops@corp.local'], ['ops@other.com', 'boss@sub.corp.local'], []]) {
      const s = { includeAdmin: true, allowDomains: ['corp.local'], contacts: [{ scope: 'corp', corpId: 'dc:A', email: 'a@corp.local' }] };
      const srv = R.planDeliveries(R.settingsOf({ ...s, contacts: s.contacts.map((c, i) => ({ id: `c${i}xxxxxx`, ...c })) }), base, admins);
      const web = planCount(s, webCorps, admins.map((a) => a.split('@').pop()));   // 서버는 도메인만 내려준다(주소 없음)
      expect([web.mails, web.corps, web.summary], admins.join(',')).toEqual([R.plannedMailCount(srv), srv.corps.length, srv.summaryTo.length ? 1 : 0]);
    }
  });
});

describe('화면 규칙', () => {
  it('담당자 문제 — 주소 · 허용 도메인 · 법인 · 없어진 법인', () => {
    const ids = new Set(['dc:A']);
    expect(contactIssue({ scope: 'all', email: 'a@corp.local' }, ids)).toBe('');
    expect(contactIssue({ scope: 'all', email: 'nope' }, ids)).toBe('메일 주소 형식');
    expect(contactIssue({ scope: 'all', email: 'a@other.com' }, ids, ['corp.local'])).toBe('허용 도메인 밖');
    expect(contactIssue({ scope: 'corp', corpId: '', email: 'a@corp.local' }, ids)).toBe('법인을 고르세요');
    expect(contactIssue({ scope: 'corp', corpId: 'dc:Z', email: 'a@corp.local' }, ids)).toMatch(/지금 없는 법인/);
    expect(contactIssue({ scope: 'corp', corpId: 'dc:A', email: 'a@corp.local' }, ids)).toBe('');
  });
  it('허용 도메인 칸 — 친 글자는 그대로 두고 셀 때 나눈다(반증 2회차 N15 — 쉼표 · 공백이 사라져 둘째 도메인을 칠 수 없었다)', () => {
    let text = '';
    for (const ch of 'corp.local, Other.com ;x.co') text += ch;   // 칸 글은 화면이 그대로 들고 있다
    expect(text).toBe('corp.local, Other.com ;x.co');
    expect(parseDomains(text)).toEqual(['corp.local', 'other.com', 'x.co']);
    expect(parseDomains('a.com,,a.com  ')).toEqual(['a.com']);
    expect(parseDomains('')).toEqual([]);
  });
  it('법인 글자 — vCenter 수 · 장비만', () => {
    expect(corpLabel({ name: 'corp-seoul', vcenters: 2 })).toBe('corp-seoul · vCenter 2');
    expect(corpLabel({ name: 'corp-x', vcenters: 0 })).toBe('corp-x · vCenter 없음');
    expect(corpLabel({ name: 'n' })).toBe('n');
    expect(newContact('corp', 'dc:A')).toMatchObject({ scope: 'corp', corpId: 'dc:A' });
    expect(newContact('all', 'dc:A').corpId).toBe('');
  });
  it('바뀐 칸 판정 — 같은 값이면 false · 담당자 한 칸만 바뀌어도 true', () => {
    const s = { enabled: true, days: [1], time: '08:00', includeAdmin: false, vmLive: true, files: { vm: true }, allowDomains: [], contacts: [{ id: 'c1', scope: 'all', corpId: '', name: '', email: 'a@corp.local', role: 'infra', edition: 'normal', enabled: true }] };
    expect(settingsDirty(JSON.parse(JSON.stringify(s)), s)).toBe(false);
    expect(settingsDirty({ ...s, contacts: [{ ...s.contacts[0], edition: 'admin' }] }, s)).toBe(true);
    expect(settingsDirty({ ...s, contacts: [...s.contacts, newContact()] }, s)).toBe(true);
    expect(settingsDirty({ ...s, contacts: [{ ...s.contacts[0], scope: 'corp', corpId: 'dc:A' }] }, s)).toBe(true);
  });
  it('기록 · 진행 글자 · 시각', () => {
    expect(historyText({ state: 'sent', corps: 3, mails: 7 })).toBe('법인 3곳 · 메일 7통');
    expect(historyText({ state: 'skipped', code: 'no-recipients' })).toBe(SKIP_TEXT['no-recipients']);
    expect(runningText({ kind: 'schedule', done: 2, total: 5, current: 'vc-a', step: 'ipLedger', sent: 3, failed: 0 })).toBe('예약 회차 진행 중 — 법인 2/5 (vc-a › IP 대장) · 보냄 3통');
    expect(slotText(Date.UTC(2026, 11, 6, 23, 0), 540)).toBe('2026-12-07 08:00');
    expect(slotText(null)).toBe('—');
  });
  it('막힌 회차 안내(반증 6회차 G2) — 회차 · 막은 일 · 상한(서버 값)을 밝힌다 · 없으면 빈 글자', () => {
    const slot = Date.UTC(2026, 11, 6, 23, 0);
    const t = blockedText({ slot, by: 'download', until: slot + 12 * 3600_000, outlook: 'wait' }, 540);
    expect(t).toContain('2026-12-07 08:00 예약 회차가 압축 파일 내려받기 때문에 기다리는 중');
    expect(t).toContain('2026-12-07 20:00 까지');
    expect(blockedText({ slot, by: '???', until: slot, outlook: 'wait' }, 540)).toContain('다른 회차 때문에');
    expect(blockedText(null)).toBe('');
    // 8회차 재설계 — 서버 전망(틱과 같은 판정)대로만: 기다림(wait)이 아니면 '기다리는 중 · 곧바로 보냅니다' 라고 하지 않는다
    for (const outlook of ['send', 'initial', 'miss', 'clock', undefined]) {
      const x = blockedText({ slot, by: 'download', until: slot, outlook, code: 'busy-restart' }, 540);
      expect(x, String(outlook)).not.toContain('기다리는 중'); expect(x, String(outlook)).not.toContain('곧바로 보냅니다');
    }
    expect(blockedText({ slot, by: 'download', until: slot, outlook: 'miss', code: 'busy-restart' }, 540)).toContain(`놓침으로 기록합니다(${MISSED_TEXT['busy-restart']})`);
    expect(blockedText({ slot, by: 'run', until: slot, outlook: 'clock' }, 540)).toContain('서버 시계가 그 시각 앞으로');
    expect(blockedText({ slot, by: 'run', until: slot, outlook: 'send' }, 540)).toContain('곧 보냅니다');
    expect(blockedText({ slot, by: 'run', until: slot, outlook: 'initial' }, 540)).toContain('첫 수집이 끝나기를 기다립니다');   // 9회차 K1
    expect(watchingStatus({ running: { kind: 'manual' } })).toBe(true);
    for (const x of ['wait', 'send', 'initial', 'miss']) expect(watchingStatus({ blocked: { outlook: x } }), x).toBe(true);
    expect(watchingStatus({ blocked: { outlook: 'clock' } })).toBe(false);
    expect(watchingStatus({ blocked: null })).toBe(false);
    expect(watchingStatus(null)).toBe(false);
  });
  it('화면은 막힌 회차를 보이고 상태를 공용 usePolling 으로 다시 읽는다(수제 setInterval 금지)', () => {
    const src = fs.readFileSync(fileURLToPath(new URL('./AssetMailTool.jsx', import.meta.url)), 'utf8');
    expect(src).toMatch(/blockedText\(st\.blocked, offsetMin\)/);
    expect(src).toMatch(/usePolling\(watching \? '\/tools\/asset-mail\/status' : null/);
    expect(src).toMatch(/const watching = watchingStatus\(data\?\.status\);/);   // 판정은 watchingStatus 하나(위 시험)
    expect(src).not.toMatch(/\bsetInterval\(/);
  });
});

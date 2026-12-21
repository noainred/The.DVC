// 아이실론 OneFS 내장 메뉴(v3.89.0) — 화면 판정 · 문구(onefsText.js).
import { describe, it, expect } from 'vitest';
import {
  getPath, rowsOf, pickColumns, bytesText, epochText, cellText, sortValue, objectOf, objectRows, editFields, diffChanges, initialForm, octalKeys, parseOctal, octalText,
  resultTitle, RESULT_TEXT, waitMs, changeOutcome,
} from './onefsText.js';

describe('행 · 열', () => {
  it('flatten — 노드 안 드라이브를 펼치고 @lnn 을 붙인다', () => {
    const rows = rowsOf({ list: 'nodes', flatten: 'drives' }, { nodes: [{ lnn: 2, drives: [{ baynum: 1 }, { baynum: 2 }] }, { lnn: 3, drives: [{ baynum: 1 }] }] });
    expect(rows.map((r) => `${r['@lnn']}:${r.baynum}`)).toEqual(['2:1', '2:2', '3:1']);
  });
  it('카탈로그 열 중 응답에 없는 열은 빼고, 하나도 없으면 응답의 스칼라 칸으로(지어내지 않는다)', () => {
    const tab = { columns: [{ f: 'name', l: '이름' }, { f: 'usage.fslogical', l: '사용' }] };
    expect(pickColumns(tab, [{ name: 'a' }])).toMatchObject({ auto: false, dropped: 1 });
    const auto = pickColumns(tab, [{ zz: 1, id: 7, nested: { a: 1 } }]);
    expect(auto.auto).toBe(true);
    expect(auto.columns.map((c) => c.f)).toEqual(['id', 'zz']);
    expect(getPath({ a: { b: 3 } }, 'a.b')).toBe(3);
  });
});

describe('값 문구 — 못 읽음은 —(0 으로 쓰지 않는다)', () => {
  it('바이트 · 시각', () => {
    expect(bytesText(1024 ** 4 * 3)).toBe('3.0 TiB');
    expect(bytesText(null)).toBe('—');
    expect(bytesText('')).toBe('—');
    expect(epochText(0)).toBe('—');
    expect(epochText(null)).toBe('—');
    expect(epochText(1765584000)).toMatch(/^2025-12-1[23] /);
  });
  it('권한 · 배열 · 불리언 · 객체', () => {
    expect(cellText([{ permission: 'full', permission_type: 'allow', trustee: { name: 'Everyone' } }], 'smbperms')).toBe('Everyone 전체');
    expect(cellText(true)).toBe('예');
    expect(cellText([])).toBe('—');
    expect(cellText(undefined, 'bytes')).toBe('—');
    expect(sortValue(null, 'bytes')).toBe('');
    expect(sortValue(2048, 'bytes')).toBe('2048');
  });
});

describe('일반 수정 양식 — 서버 plan.cleanChanges 와 같은 범위', () => {
  it('{ settings:{…} } 를 벗기고 스칼라 · 글자 배열만 수정 칸', () => {
    const obj = objectOf({ settings: { a: 'x', n: 3, b: true, arr: ['p', 'q'], nested: { z: 1 }, id: 9 } });
    expect(objectRows(obj).filter((r) => r.editable).map((r) => r.k)).toEqual(['a', 'arr', 'b', 'n']);
    const fields = editFields(obj);
    const d = diffChanges(fields, { a: 'x', n: '4', b: false, arr: 'p\nr' });
    expect(d.changes).toEqual({ n: 4, b: false, arr: ['p', 'r'] });
    expect(diffChanges(fields, { n: 'abc' }).error.field).toBe('n');
  });
  it('8진수 칸(카탈로그 t:octal) — 수정 양식도 8진수로 보이고 받는다(0755 → 493 · 700 = 0700 은 안 바뀜 · 10진 448 · 8 · 9 거부) · 모양이 다르면 일반 수 칸', () => {
    const menu = { actions: [
      { tab: 'shares', fields: [{ k: 'name', t: 'text' }, { k: 'directory_create_mask', t: 'octal' }] },
      { tab: 'other', fields: [{ k: 'file_create_mask', t: 'octal' }] },
    ] };
    // 메뉴 전체에서 모은다(공유 수정 · 공유 기본값 수정이 같은 칸을 같은 모양으로)
    expect([...octalKeys(menu)]).toEqual(['directory_create_mask', 'file_create_mask']);
    expect([...octalKeys(null)]).toEqual([]);
    expect([...octalKeys({ actions: [{ tab: 'x' }, { tab: 'y', fields: [{ k: 'n', t: 'int' }] }] })]).toEqual([]);
    // 동작이 카탈로그에 적은 8진수 칸(사용자 결정 '권한 칸 모두 8진수') — 그 동작에만 더한다
    expect([...octalKeys(menu, { octal: ['file_create_mode', '', 3] })]).toEqual(['directory_create_mask', 'file_create_mask', 'file_create_mode']);
    expect([...octalKeys(menu, { octal: null })]).toEqual(['directory_create_mask', 'file_create_mask']);
    const octal = octalKeys(menu);
    const f = editFields({ name: 's', directory_create_mask: 448 }, { octal });
    expect(f.find((x) => x.k === 'directory_create_mask')).toEqual({ k: 'directory_create_mask', kind: 'octal', initial: '0700' });
    expect(diffChanges(f, { directory_create_mask: '0755' }).changes).toEqual({ directory_create_mask: 493 });
    expect(diffChanges(f, { directory_create_mask: '700' }).changes).toEqual({});
    expect(diffChanges(f, { directory_create_mask: '0700' }).changes).toEqual({});
    for (const bad of ['448', '0800', '9', '', 'abc', '07777777']) {
      expect(diffChanges(f, { directory_create_mask: bad }).error, bad).toEqual({ field: 'directory_create_mask', reason: "'directory_create_mask' 은 8진수(예: 0700)로 입력하세요." });
    }
    // 8진수 목록에 없으면 예전 그대로 수 칸
    expect(editFields({ directory_create_mask: 448 }).find((x) => x.k === 'directory_create_mask').kind).toBe('num');
    // 반증 4차 D1 · D2(재현): 8진수로 정한 칸은 장비 값 모양과 관계없이 늘 8진수 칸 — 범위 밖 수가 10진 칸으로 떨어져 '0644' 가 644 로 나갔고,
    //   null · 글자 값은 글자 칸이라 '0755' 가 글자로 나가 서버가 거부해 그 칸을 영영 못 바꿨다.
    const one = (v) => editFields({ directory_create_mask: v }, { octal }).find((x) => x.k === 'directory_create_mask');
    expect(one(4096)).toEqual({ k: 'directory_create_mask', kind: 'octal', initial: '4096' });   // 장비 값 원문 그대로(지어내지 않음)
    expect(one(1.5)).toEqual({ k: 'directory_create_mask', kind: 'octal', initial: '1.5' });
    expect(one(-1)).toEqual({ k: 'directory_create_mask', kind: 'octal', initial: '-1' });
    expect(one(null)).toEqual({ k: 'directory_create_mask', kind: 'octal', initial: '' });
    expect(one('0755')).toEqual({ k: 'directory_create_mask', kind: 'octal', initial: '0755' });
    expect(one('00755')).toEqual({ k: 'directory_create_mask', kind: 'octal', initial: '0755' });
    // 반증 5차 E2: 앞에 0 이 없는 숫자 글자는 10진일 수도 있어 8진수로 바꿔 보이지 않는다(원문 그대로 — 읽기 표와 같다)
    expect(one(' 755 ')).toEqual({ k: 'directory_create_mask', kind: 'octal', initial: ' 755 ' });
    expect(one('420')).toEqual({ k: 'directory_create_mask', kind: 'octal', initial: '420' });
    expect(one('448')).toEqual({ k: 'directory_create_mask', kind: 'octal', initial: '448' });
    expect(one('abc')).toEqual({ k: 'directory_create_mask', kind: 'octal', initial: 'abc' });
    expect(one(true).kind).toBe('bool');   // 수 · 글자 · null 이 아니면 예전 그대로
    for (const v of [4096, 1.5, -1, null, '0755', 'abc', ' abc ', ' ', 'abc ', '420', ' 755 ']) {
      const ff = [one(v)];
      expect(diffChanges(ff, { directory_create_mask: ff[0].initial }).changes, String(v)).toEqual({});        // 그대로 두면 보내지 않음
      expect(diffChanges(ff, { directory_create_mask: '0644' }).changes, String(v)).toEqual({ directory_create_mask: 420 });   // 고치면 8진수로만
      expect(diffChanges(ff, { directory_create_mask: '644x' }).error?.field, String(v)).toBe('directory_create_mask');
    }
    expect(diffChanges([one(null)], { directory_create_mask: '' }).changes).toEqual({});
    expect(diffChanges([one('0755')], { directory_create_mask: '755' }).changes).toEqual({});
    // 반증 5차 E1(재현): 처음 값이 앞뒤 공백 붙은 원문이어도 손대지 않은 칸은 보내지 않고 다른 칸을 막지 않는다
    const ws = editFields({ browsable: true, directory_create_mask: ' abc ' }, { octal });
    expect(diffChanges(ws, { browsable: false, directory_create_mask: ' abc ' })).toEqual({ changes: { browsable: false }, error: null });
    expect(diffChanges(ws, { browsable: false, directory_create_mask: 'abc' })).toEqual({ changes: { browsable: false }, error: null });
    expect(diffChanges([one(' 755 ')], { directory_create_mask: '755' }).changes).toEqual({});
    // 반증 6차 F1(재현): 원문으로 둔 숫자 글자는 8진수로 읽어 '같은 값' 이라 단정하지 않는다 — 다듬은 글자가 다르면 보낸다
    expect(diffChanges([one('420')], { directory_create_mask: '0420' }).changes).toEqual({ directory_create_mask: 272 });
    expect(diffChanges([one('7')], { directory_create_mask: '0007' }).changes).toEqual({ directory_create_mask: 7 });
    expect(diffChanges([one(' 755 ')], { directory_create_mask: '0755' }).changes).toEqual({ directory_create_mask: 493 });
    expect(diffChanges([one('420')], { directory_create_mask: ' 420 ' }).changes).toEqual({});
    // 정규화한 처음 값('0700' 꼴)은 지금처럼 수로 비교('700' = '0700' = '00700' — 안 바뀜)
    expect(diffChanges([one(448)], { directory_create_mask: '00700' }).changes).toEqual({});
    expect(diffChanges([one('0755')], { directory_create_mask: '00755' }).changes).toEqual({});
    expect(editFields({ directory_create_mask: 4095 }, { octal: ['directory_create_mask'] }).find((x) => x.k === 'directory_create_mask').initial).toBe('07777');
    expect(octalText(0)).toBe('0000');
    expect(octalText(7)).toBe('0007');
    expect(octalText(493)).toBe('0755');
    expect(parseOctal(octalText(0))).toBe(0);
    expect(parseOctal(448)).toBe(null);
  });
  it('양식 초기값 — 예/아니오는 기본값, 나머지는 기본값 또는 빈 글자', () => {
    expect(initialForm([{ k: 'a', t: 'bool', def: true }, { k: 'b', t: 'text' }, { k: 'c', t: 'select', def: 'x' }])).toEqual({ a: true, b: '', c: 'x' });
  });
});

describe('결과 문구 · 시한', () => {
  it('결과 모름 · 장비 응답 코드 · 데모', () => {
    expect(resultTitle({ ok: false, code: 'unknown' })).toBe(RESULT_TEXT.unknown);
    expect(resultTitle({ ok: false, code: 'http-404' })).toBe('장비 응답 404');
    expect(resultTitle({ ok: true, synthesized: true })).toMatch(/데모/);
  });
  it('서버가 준 대기 시간으로 기다린다(숫자를 박지 않는다)', () => {
    expect(waitMs({ pickupMs: 1000, resultMs: { read: 2000 } }, 'read')).toBe(18000);
  });
});

describe('변경 응답 판정(changeOutcome) — 보내기 전 거절 · 결과 모름을 상태로 가른다(반증 재확인 4)', () => {
  const R = (status, data, redirected = false) => changeOutcome({ status, data, redirected });
  it('2xx 는 서버 봉투 그대로 · 봉투가 아니면 결과 모름', () => {
    const ok = { ok: true, timeline: { via: 'central' } };
    expect(R(200, ok)).toBe(ok);
    expect(R(200, { ok: false, code: 'http-409', reason: 'x' }).code).toBe('http-409');
    expect(R(200, null).code).toBe('unknown');
    expect(R(200, { hello: 1 }).code).toBe('unknown');
    expect(R(200, [1]).code).toBe('unknown');
  });
  it('서버가 코드를 단 거절은 그 코드(400 · 403 · 409 · 503)', () => {
    expect(R(400, { ok: false, code: 'confirm', reason: '확인' })).toMatchObject({ ok: false, code: 'confirm', reason: '확인' });
    expect(R(403, { ok: false, code: 'otp', reason: 'OTP 인증 실패' }).code).toBe('otp');
    expect(R(409, { ok: false, code: 'busy', reason: 'b' }).code).toBe('busy');
    expect(R(503, { ok: false, code: 'registry-unreadable', reason: 'r' }).code).toBe('registry-unreadable');
    expect(R(403, { ok: false, code: 'demo' }).reason).toBe('HTTP 403');
  });
  it('코드 없는 4xx(역할 · 권한 · 범위 게이트) — 보내지 않음 · 아는 사유 글자면 그 코드 · 사유는 받은 그대로', () => {
    expect(R(403, { error: 'forbidden', reason: 'super-admin-only', requiredRole: ['super_admin'] })).toEqual({ ok: false, code: 'super-admin-only', reason: 'HTTP 403 · super-admin-only · forbidden' });
    expect(R(403, { ok: false, error: 'forbidden', reason: '전체 범위 계정만' })).toEqual({ ok: false, code: 'not-sent', reason: 'HTTP 403 · 전체 범위 계정만 · forbidden' });
    expect(R(403, { reason: 'toString' }).code).toBe('not-sent');   // 프로토타입 이름은 아는 사유가 아니다
    expect(R(404, null)).toEqual({ ok: false, code: 'not-sent', reason: 'HTTP 404' });
    expect(R(413, 'x').code).toBe('not-sent');
  });
  it('답을 받지 못함 · 코드 없는 5xx · 다른 주소로 넘겨짐 — 결과 모름(보냈을 수 있다)', () => {
    for (const r of [R(502, null), R(504, { error: 'gateway' }), R(500, {}), R(200, { ok: true }, true), changeOutcome(null, new Error('시한 초과')), changeOutcome(null, null)]) {
      expect(r.code).toBe('unknown');
      expect(r.unknown).toBe(true);
      expect(r.reason).toMatch(/보냈는지 알 수 없습니다/);
    }
    expect(changeOutcome(null, new Error('x'.repeat(500))).reason.length).toBeLessThan(260);
  });
  it('401(세션 만료 — sendJsonStatus 가 status 를 달아 던진다) 은 라우트에 닿기 전 — 보내지 않음', () => {
    expect(changeOutcome(null, Object.assign(new Error('세션이 만료되었습니다.'), { status: 401 }))).toEqual({ ok: false, code: 'not-sent', reason: '세션이 만료되었습니다.' });
  });
});

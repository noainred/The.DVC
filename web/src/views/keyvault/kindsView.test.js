/**
 * keyvault/kindsView.test.js — 구분 관리 · SSH 키 · 사용 기록 탭의 계산과 문구.
 *  · 바탕이 받는 인증 · 기능 · 입력 거절 문구는 서버 모듈(keyvault/kinds · accounts · ops)을 불러 같은 입력으로 대조한다 — 두 벌이 갈라지면 화면이 받아 준 것을 서버가 거절한다.
 *  · 저장소를 쓰지 않는다: kindInput 은 판정만 하고, 렌더 시험은 renderToStaticMarkup(효과 없음 · 조회하지 않는다)이다.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { KINDS } from '../../../../server/src/keyvault/kinds.js';
import * as A from '../../../../server/src/keyvault/accounts.js';
import { BM_FEATURES, notYetText } from '../../../../server/src/keyvault/ops.js';
import * as V from './kindsView.js';
import { corpNameOf, kindOfKey } from './kvText.js';

const base = (k, i) => ({ key: k.key, name: k.name, base: k.key, family: k.family, os: k.os, auths: [...k.auths], features: null, note: '', custom: false, hidden: false, ord: i, usable: k.family === 'bm', notYet: k.family === 'bm' ? '' : notYetText(k), targets: k.family === 'bm' ? 3 : null, accounts: 0 });
const custom = (o) => { const b = KINDS.find((k) => k.key === o.base); const k = { ...base(b, 0), custom: true, ord: 6, ...o }; return { ...k, notYet: k.family === 'bm' ? '' : notYetText(k) }; };
const DB = custom({ key: 'db-linux', name: 'DB 서버', base: 'bm-linux', targets: 22, accounts: 1, note: 'DB 팀' });
const DMZ = custom({ key: 'dmz-linux', name: 'DMZ 서버', base: 'bm-linux', auths: ['ssh-key'], features: ['bm-usage', 'bm-storage', 'server-info'], targets: 0, accounts: 0 });
const FW = custom({ key: 'fw', name: '방화벽', base: 'network', targets: null });
const view = (o = {}) => ({ kinds: [...KINDS.map(base), DB, DMZ, FW], maxKinds: A.MAX_KINDS, features: BM_FEATURES.map((f) => ({ ...f })), state: { mode: 'on' }, writeIssue: null, corps: [{ id: 'kr', name: '한국' }, { id: 'pl', name: '폴란드' }, { id: '', name: '법인에 넣지 않은 대상' }], cells: [], ...o });
const row = (key, v = view()) => V.kindRows(v).find((r) => r.key === key);

describe('구분 목록 표', () => {
  it('시안 ③ 의 글자 — 바탕 · 인증 · 기능은 서버 응답에서 읽는다', () => {
    expect(row('bm-linux')).toMatchObject({ n: 1, baseText: '서버 OS — SSH', source: '물리 서버 등록부(OS = Linux)', custom: false, tag: '', auth: { text: '비밀번호 · SSH 키', off: '' } });
    expect(row('bm-linux').uses.text).toBe('베어메탈 사용률 · 베어메탈 스토리지 · 집중 모니터링 · 서버 정보 · 서버 명령 실행');
    expect(row('bm-windows')).toMatchObject({ auth: { text: '비밀번호(로컬 계정) · 도메인 계정' }, uses: { text: '서버 명령 실행 · 서버 정보', dim: '(다섯 기능 가운데 Windows 를 받는 것만)' } });
    expect(row('network').auth.text).toBe('비밀번호 · API 토큰'); expect(row('vm-windows').uses.text).toBe('VM Linux 와 같음');
  });
  it('사용자 구분 — 따르는 바탕의 이름(바꾼 이름 포함) · 좁힌 것은 무엇을 껐는지', () => {
    expect(row('db-linux')).toMatchObject({ custom: true, tag: 'Linux', baseText: '베어메탈 Linux 를 따름', uses: { text: '베어메탈 Linux 와 같음' }, note: 'DB 팀' });
    expect(row('dmz-linux')).toMatchObject({ auth: { text: 'SSH 키', off: '(비밀번호는 끔)' }, uses: { text: '베어메탈 사용률 · 베어메탈 스토리지 · 서버 정보', dim: '(서버 명령 실행은 끔)' } });
    const v = view(); v.kinds[0].name = '리눅스 서버'; expect(row('db-linux', v).baseText).toBe('리눅스 서버를 따름');
  });
  it('베어메탈이 아닌 사용자 구분은 ‘아직 없음’ — 까닭은 서버의 말 그대로', () => {
    expect(row('db-linux').source, '가져오기는 이 판에 있다 — ‘다음 릴리스’ 라고 하지 않는다').toBe('사람이 지정(계정 탭에서 고르기 · 가져오기 파일의 구분 칸)');
    expect(row('fw')).toMatchObject({ tag: '', baseText: '네트워크 장비를 따름', source: '사람이 지정 — 아직 대상을 넣을 수 없음', uses: { none: true, text: notYetText(FW) } });
  });
  it('기능 목록을 못 받았으면 비우지 않고 ‘모름’', () => { expect(row('bm-linux', view({ features: undefined })).uses.text).toBe('모름'); expect(row('bm-windows', view({ features: [] })).uses.text).toBe('모름'); });
  it('순서 — 화면 순서대로 번호를 매기고 끝에서는 움직이지 않는다', () => {
    const o = ['a', 'b', 'c']; expect(V.moveKey(o, 'c', -1)).toEqual(['a', 'c', 'b']); expect(V.moveKey(o, 'a', -1)).toBe(o); expect(V.moveKey(o, 'c', 1)).toBe(o); expect(V.moveKey(o, 'x', 1)).toBe(o); expect(o).toEqual(['a', 'b', 'c']);
    const keys = view().kinds.map((k) => k.key); const r = V.kindRows(view(), V.moveKey(keys, 'fw', -1)); expect(r.map((x) => x.key).slice(-2)).toEqual(['fw', 'dmz-linux']); expect(r[7].n).toBe(8);
  });
  it('조사 — 한글은 받침에 맞춰 붙이고 그 밖은 띄운다', () => { expect([V.josa('비밀번호', '은', '는'), V.josa('실행', '은', '는'), V.josa('VM Linux', '을', '를'), V.josa('iDRAC', '을', '를')]).toEqual(['비밀번호는', '실행은', 'VM Linux 를', 'iDRAC 을']); });
});

describe('저장할 수 있는가', () => {
  it('구분 저장을 실제로 막는 것만 막는다 — 봉인 키 문제는 비밀 없는 저장을 막지 않는다', () => {
    expect(V.kindWriteBlock(view())).toBe(''); expect(V.kindWriteBlock(view({ writeIssue: { status: 503, code: 'key-mismatch', reason: 'x' } }))).toBe('');
    for (const code of ['passwords-need-encryption', 'SECRETS_POLICY_UNAVAILABLE', 'keyvault-unreadable']) expect(V.kindWriteBlock(view({ writeIssue: { code, reason: `${code} 까닭` } }))).toBe(`${code} 까닭`);
    expect(V.kindWriteBlock(view({ state: { mode: 'unreadable', issue: { code: 'read-failed', reason: '못 읽음.' } } }))).toBe('못 읽음. 저장하지 않습니다.'); expect(V.kindsUnread(view({ state: { mode: 'unreadable' } }))).toBe(true); expect(V.kindsUnread(view())).toBe(false);
  });
  it('막는 코드가 서버 kvWriteIssue(비밀 없는 저장)에 실제로 있다', () => {
    const src = fs.readFileSync(new URL('../../../../server/src/keyvault/accounts.js', import.meta.url), 'utf8'); const fn = src.slice(src.indexOf('export function kvWriteIssue'), src.indexOf('function write(')); expect(fn.length).toBeGreaterThan(200);
    for (const code of ['passwords-need-encryption', 'SECRETS_POLICY_UNAVAILABLE', 'keyvault-unreadable']) expect(fn).toContain(code);
  });
  it('상한이면 추가만 막는다', () => { expect(V.addBlock(view({ maxKinds: 3 }))).toBe('구분은 3개까지 추가할 수 있습니다.'); expect(V.addBlock(view({ maxKinds: 4 }))).toBe(''); expect(V.kindWriteBlock(view({ maxKinds: 3 }))).toBe(''); });
});

describe('추가 · 고치기 폼', () => {
  const add = (o = {}, v = view()) => ({ ...V.blankForm(v), key: 'dw-linux', name: 'DW', ...o });
  it('처음에는 바탕의 인증을 모두 · 기능은 위험한 것(서버 명령 실행)만 빼고 켠다', () => {
    const f = V.blankForm(view()); expect(f.auths).toEqual(['password', 'ssh-key']); expect(f.features).toEqual(BM_FEATURES.filter((x) => !x.explicit).map((x) => x.id)); expect(f.features).not.toContain('server-cmd');
    expect(V.withBase(f, 'bm-windows', view())).toMatchObject({ base: 'bm-windows', auths: ['password', 'domain'], features: ['server-info'] }); expect(V.withBase(f, 'network', view())).toMatchObject({ auths: ['password', 'token'], features: [] });
  });
  it('거절 문구 — 서버 kindInput 에 같은 입력을 넣어 대조한다', () => {
    const v = view({ kinds: KINDS.map(base) });
    const cases = [{ key: '' }, { key: 'A1' }, { key: '1a' }, { key: 'a' }, { key: 'a'.repeat(33) }, { key: 'a_b' }, ...KINDS.map((k) => ({ key: k.key })), ...A.KIND_RESERVED.map((key) => ({ key })), { name: '' }, { name: '가'.repeat(41) }, { name: 'a<b' }, { name: 'a\u0007b' }, { name: 'iDRAC' }, { auths: [] }, { base: 'network', auths: ['ssh-key'] }, { features: [] }, {}, { base: 'bm-windows', auths: ['domain'], features: ['server-info'] }, { base: 'network', auths: ['token'], features: [] }];
    for (const c of cases) {
      const f = add(c, v); const mine = V.formIssue(f, v); const features = V.featuresValue(f, v);
      const r = A.kindInput({ key: f.key, name: f.name, base: f.base, auths: f.auths, ...(features === undefined ? {} : { features }), note: '' }, { create: true, features: BM_FEATURES.map((x) => x.id) });
      expect(mine, JSON.stringify(c)).toBe(r.ok ? '' : r.reason);
    }
  });
  it('이미 있는 키 · 이름은 먼저 말한다', () => { expect(V.formIssue(add({ key: 'db-linux' }), view())).toBe('같은 키의 구분이 있습니다.'); expect(V.formIssue(add({ name: 'DB 서버' }), view())).toBe('같은 이름의 구분이 있습니다.'); expect(V.formIssue(V.editForm(DB, view()), view())).toBe(''); });
  it('추가 — 다 켜면 제한 없음(null) · 베어메탈이 아니면 기능을 보내지 않는다', () => {
    expect(V.kindRequest(add({ features: BM_FEATURES.map((f) => f.id) }), view())).toEqual({ method: 'POST', path: '/settings/key-vault/kinds', body: { key: 'dw-linux', name: 'DW', base: 'bm-linux', auths: ['password', 'ssh-key'], features: null, note: '' } });
    expect(V.kindRequest(add({ name: ' DW ', auths: ['ssh-key'], features: ['server-info'] }), view()).body).toMatchObject({ name: 'DW', auths: ['ssh-key'], features: ['server-info'] });
    expect(V.kindRequest(add({ base: 'network', auths: ['token'], features: [] }), view()).body).not.toHaveProperty('features');
  });
  it('고치기 — 바꾼 칸만 보내고 키 · 바탕은 보내지 않는다', () => {
    const v = view(); expect(V.kindRequest(V.editForm(DB, v), v)).toBe(null); expect(V.kindRequest(V.editForm(DMZ, v), v)).toBe(null); expect(V.kindRequest(V.editForm(FW, v), v)).toBe(null);
    expect(V.kindRequest({ ...V.editForm(DB, v), name: 'DB' }, v)).toEqual({ method: 'PUT', path: '/settings/key-vault/kinds/db-linux', body: { name: 'DB' } });
    expect(V.kindRequest({ ...V.editForm(DMZ, v), features: BM_FEATURES.map((f) => f.id), note: 'x' }, v).body).toEqual({ features: null, note: 'x' }); expect(V.kindRequest({ ...V.editForm(DMZ, v), auths: ['ssh-key', 'password'] }, v).body).toEqual({ auths: ['password', 'ssh-key'] });
  });
  it('폼을 연 뒤 다른 사람이 고친 칸은 되돌리지 않는다', () => {
    const f = V.editForm(DB, view()); const later = view({ kinds: [...KINDS.map(base), { ...DB, name: '남이 바꾼 이름', note: '남의 메모', auths: ['ssh-key'], features: ['server-info'] }] });
    expect(V.kindRequest(f, later)).toBe(null); expect(V.kindRequest({ ...f, note: '내 메모' }, later).body).toEqual({ note: '내 메모' });
  });
  it('기본 구분 — 이름 · 숨김만, 이름을 비우면 처음 이름으로(빈 글자를 보낸다)', () => {
    const v = view(); const f = V.editForm(v.kinds[4], v); expect(f).toMatchObject({ mode: 'base', key: 'idrac', name: 'iDRAC', hidden: false, otp: '' }); expect(V.kindRequest(f, v)).toBe(null);
    expect(V.kindRequest({ ...f, hidden: true }, v)).toEqual({ method: 'POST', path: '/settings/key-vault/kinds-order', body: { prefs: [{ key: 'idrac', hidden: true }] } }); expect(V.kindRequest({ ...f, name: ' ' }, v).body).toEqual({ prefs: [{ key: 'idrac', name: '' }] }); expect(V.formIssue({ ...f, name: '' }, v)).toBe(''); expect(V.formIssue({ ...f, name: 'a>b' }, v)).toContain('40자까지');
  });
  it('본문에는 OTP 도 비밀도 섞이지 않는다', () => { for (const r of [V.kindRequest({ ...add(), otp: '123456' }, view()), V.kindRequest({ ...V.editForm(DB, view()), name: 'x', otp: '123456' }, view())]) expect(JSON.stringify(r)).not.toContain('123456'); });
  it('지우기 — 남은 것이 있으면 먼저 옮기기 · 수를 모르면 서버에 맡긴다', () => {
    expect(V.leftoverText(DB)).toBe('이 구분에 대상 22대 · 계정 1개가 남아 있습니다 — 먼저 다른 구분으로 옮기고 계정을 지우세요.'); expect(V.leftoverText(DMZ)).toBe(''); expect(V.leftoverText(FW)).toBe(''); expect(V.leftoverText({ targets: null, accounts: 2 })).toContain('대상 모름 · 계정 2개');
    expect(V.cellOf(view({ cells: [{ corp: 'kr', kind: 'db-linux', total: 2 }, { corp: 'pl', kind: 'db-linux', total: 20 }] }), 'db-linux')).toEqual({ corp: 'pl', kind: 'db-linux' }); expect(V.cellOf(view(), 'db-linux')).toEqual({ corp: 'kr', kind: 'db-linux' });
  });
});

describe('고르는 순서 · 인증 방식 표', () => {
  it('재컨펌 ① — 사용자 구분이 묶음보다 먼저(서버 판정과 같은 순서)', () => {
    expect(V.STEPS.map((s) => s.t)).toEqual(['대상 전용 계정', '법인 × 사용자 구분', '묶음 계정', '법인 × 기본 구분', '없음']);
    const src = fs.readFileSync(new URL('../../../../server/src/bmusage/onboard/refs.js', import.meta.url), 'utf8'); const fn = src.slice(src.indexOf('export function effectiveAccountOf'));
    const at = ['hasOwnCred(server)', "kindAccount(server, 'kind'", 'assigned(server.os)', "assigned('all')", "kindAccount(server, 'base'"].map((x) => fn.indexOf(x)); expect(at.every((x) => x >= 0), String(at)).toBe(true); expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it('‘지금 됨’ 은 서버의 바탕 목록과 정확히 같다', () => {
    const rows = V.authRows(view()); expect(rows.map((r) => r.name)).toEqual(['비밀번호', 'SSH 키', '도메인 계정', 'API 토큰', '빈 비밀번호 계정']);
    for (const r of rows.slice(0, 4)) KINDS.forEach((k, i) => expect(r.cells[i].t === '지금 됨', `${r.key}/${k.key}`).toBe(k.auths.includes(r.key)));
    expect(rows[1].cells[2]).toEqual({ t: '후보', tone: 'warn', note: 'SSH 통로일 때만' }); expect(rows[4].cells.map((c) => c.t)).toEqual(['해당 없음', '해당 없음', '지금 됨', '지금 됨', '해당 없음', '해당 없음']);
  });
});

describe('SSH 키 탭', () => {
  const v = { keys: [{ id: 'k1', name: 'dvc-2027', algo: 'ed25519', fingerprint: 'SHA256:a', status: 'active', accountsUsing: 3 }, { id: 'k2', name: '옛 키', algo: 'rsa', bits: 3072, fingerprint: 'SHA256:b', status: 'retired', accountsUsing: null }], accounts: [{ id: 'a1', name: '공통 root', keyRef: 'k1' }], servers: [{ id: '1', keyId: 'k1' }, { id: '2', keyId: 'k1' }, { id: '3', keyId: 'k1', agent: 'edge-pl' }, { id: '4', keyId: '' }], tampered: ['k2'] };
  it('쓰는 계정과 대상 수 — 엣지가 수집하는 서버는 따로 · 모르면 모름', () => {
    const [a, b] = V.keyRows(v); expect(a).toMatchObject({ accounts: ['공통 root'], vaultAccounts: 2, servers: 2, edge: 1, algo: 'ed25519' }); expect(V.keyAccountsText(a)).toBe('공통 root · 구분 전체 계정 2개');
    expect(b).toMatchObject({ vaultAccounts: null, servers: 0, retired: true, tampered: true, algo: 'rsa 3072' }); expect(V.keyAccountsText(b)).toBe('구분 전체 계정은 모름'); expect(V.keyRows({ ...v, registryUnreadable: true })[0]).toMatchObject({ servers: null, edge: 0 }); expect(V.keyAccountsText({ accounts: [], vaultAccounts: 0 })).toBe('없음');
  });
  it('물려받은 쪽의 키로 붙는 서버(전용 계정을 일부 기능에만)도 센다 — 읽지 못한 서버가 있으면 전부라고 하지 않는다', () => {
    const both = { id: '5', keyId: 'own', source: 'own', sharedSide: { source: 'base', keyId: 'k2', accountId: 'kv_1' } }; const lost = { id: '6', keyId: '', inheritApproved: true, source: 'none', access: { source: 'none', code: 'kv-unreadable' } };
    expect(V.keyRows({ ...v, servers: [...v.servers, both] }).map((r) => [r.servers, r.serversText])).toEqual([[2, '2대'], [1, '1대']]); expect(V.keyRows({ ...v, servers: [...v.servers, lost] }).map((r) => r.serversText)).toEqual(['2대 이상', '모름']); expect(V.keyRows({ ...v, registryUnreadable: true })[0].serversText).toBe('—');
  });
  it('승인 대기 — 승인할 수 있는 것만 대기로 센다', () => {
    const r = V.inboxRows({ inbox: { items: [{ corp: 'c1', server: '', code: 'ready' }, { corp: 'c1', server: '', code: 'x', needPassphrase: true }, { corp: 'c1', server: '', code: 'odd-code' }, { corp: 'c1', server: 'db1', code: 'ready' }] } }, (x) => ({ c1: '한국 A' })[x]);
    expect(r).toEqual([{ where: '한국 A › 공통', wait: 2, other: 'odd-code 1개' }, { where: '한국 A › 서버별 › db1', wait: 1, other: '' }]); expect(V.inboxRows(null)).toEqual([]);
  });
});

describe('사용 기록 탭', () => {
  it('조회 주소 — 법인에 넣지 않은 대상(빈 글자)과 전체를 가른다', () => { expect(V.usagePath()).toBe('/settings/key-vault/usage'); expect(V.usagePath({ corp: '' })).toBe('/settings/key-vault/usage?corp='); expect(V.usagePath({ corp: 'kr', q: 'a&b', limit: 500 })).toBe('/settings/key-vault/usage?corp=kr&q=a%26b&limit=500'); });
  it('결과 — 우리말 · 마지막 성공을 모르면 모른다고', () => {
    expect(V.usageResult({ lastOk: true, lastCode: 'ok' })).toMatchObject({ tone: 'ok', sinceOk: null }); expect(V.usageResult({ lastOk: false, lastCode: 'auth-failed', lastOkAt: 5 })).toMatchObject({ tone: 'bad', sinceOk: 5 }); expect(V.usageResult({ lastOk: false, lastCode: 'brand-new', lastOkAt: null })).toEqual({ t: 'brand-new', tone: 'bad', sinceOk: 0 });
    // 앞 판이 적은 줄 — 접속하지 않은 것은 실패가 아니다
    for (const c of ['account-stopped', 'corp-stopped', 'account-refused-here', 'gone']) expect(V.usageResult({ lastOk: false, lastCode: c }).tone, c).toBe('warn'); expect(V.usageResult({ lastOk: false, lastCode: 'account-stopped' }).t).toMatch(/^보내지 않음/); for (const c of ['auth-rejected', 'connect', 'timeout']) expect(V.usageResult({ lastOk: false, lastCode: c }).tone, c).toBe('bad');
  });
  it('없는 것 · 못 읽은 것 · 아직 남기지 않는 것은 다른 말이다', () => {
    expect(V.usageEmpty({ loadFailed: true })).toContain('모름'); expect(V.usageEmpty({ loadFailed: true }, { filtered: true })).toContain('‘쓰인 적 없음’ 이 아닙니다'); expect(V.usageEmpty({}, { kind: base(KINDS[4], 4), filtered: true })).toContain('아직 이 기록에 남지 않습니다'); expect(V.usageEmpty({}, { filtered: true })).toBe('조건에 맞는 기록이 없습니다.'); expect(V.usageEmpty({})).toBe('기록이 없습니다.');
  });
  it('계정 고르기 — 함께 쓰는 것 먼저 · 법인을 붙인다 · 넘치면 말한다', () => {
    const rows = [{ acct: 'own:9', server: 'db9', who: 'svc', auth: 'password', corp: 'kr' }, { acct: 'kv_1', who: 'svc_mon', auth: 'ssh-key', corp: 'pl' }, { acct: 'kv_1', who: 'svc_mon', auth: 'ssh-key', corp: 'kr' }, { acct: 'kv_2', who: 'root', auth: 'password', corp: null }, { acct: '', who: 'x' }];
    expect(V.usageAccounts(rows, (c) => ({ kr: '한국', pl: '폴란드' })[c])).toEqual({ items: [{ id: 'kv_2', label: 'root · 비밀번호' }, { id: 'kv_1', label: 'svc_mon · SSH 키 · 폴란드 외 1' }, { id: 'own:9', label: '대상 전용 — db9' }], cut: 0 });
    expect(V.usageAccounts(Array.from({ length: 320 }, (_, i) => ({ acct: `own:${i}`, server: `s${i}`, corp: 'kr' }))).cut).toBe(20);
  });
  it('계정 고르기 — 이 서버만의 비밀번호는 대상 전용이 아니다(같은 서버에 둘 다 있어도 가른다)', () => {
    const rows = [{ acct: 'own:b1', who: '대상 전용', server: 'db-14', corp: 'kr' }, { acct: 'own:b1~split', who: '이 서버만의 비밀번호', server: 'db-14', corp: 'kr' }, { acct: 'own:b2~split', who: '이 서버만의 비밀번호', server: 'app-1', corp: 'kr' }];
    expect(V.usageAccounts(rows).items).toEqual([{ id: 'own:b1', label: '대상 전용 — db-14' }, { id: 'own:b2~split', label: '이 서버만의 비밀번호 — app-1' }, { id: 'own:b1~split', label: '이 서버만의 비밀번호 — db-14' }]);
  });
  it('기능 이름 — 모르는 것은 코드 그대로', () => { expect([V.featureName('bm-usage', view()), V.featureName('conn-test', view()), V.featureName('zz', view())]).toEqual(['베어메탈 사용률', '접속 시험', 'zz']); });
});

describe('변경 이력', () => {
  const T = Date.parse('2026-12-20T03:00:00Z'); const iso = (d) => new Date(T + d).toISOString(); const names = { corpName: (c) => ({ kr: '한국' })[c] || c || '법인에 넣지 않은 대상', kindName: (k) => ({ 'db-linux': 'DB 서버', 'bm-linux': '베어메탈 Linux' })[k] || k, refName: (r) => ({ 'bm:7': 'kr-db-07' })[r] || '' };
  it('두 기록에 남은 같은 저장은 한 줄 · 거절된 것은 까닭과 함께 따로', () => {
    const r = V.historyRows({ items: [{ ts: T, target: 'acct:kr/bm-linux', event: 'acct-changed', by: 'own', detail: '키 회전' }, { ts: T - 5000, target: 'kind:db-linux', event: 'kind-added', by: 'own' }], audit: [
      { at: iso(3000), user: 'own', action: 'key-vault.account.update', target: 'kr/bm-linux', detail: '{"ok":true}' }, { at: iso(-4000), user: 'own', action: 'key-vault.kind.add', target: 'db-linux', detail: '{"ok":true}' },
      { at: iso(9000), user: 'own', action: 'key-vault.kind.delete', target: 'db-linux', detail: '{"ok":false,"code":"in-use"}' }, { at: iso(3000), user: 'other', action: 'key-vault.account.update', target: 'kr/bm-linux', detail: '{"ok":true}' }] }, names);
    expect(r.map((x) => [x.who, x.what, x.target, x.fail])).toEqual([['own', '구분 지우기', 'DB 서버', '계정 · 대상이 남아 있음'], ['other', '구분 전체 계정 고치기', '한국 › 베어메탈 Linux', ''], ['own', '구분 전체 계정 바꿈 — 키 회전', '한국 › 베어메탈 Linux', ''], ['own', '구분 추가', 'DB 서버', '']]);
  });
  it('지운 구분 — 사건이 적어 둔 이름으로 읽는다', () => {
    const r = V.historyRows({ items: [{ ts: T, target: 'kind:dmz', event: 'kind-removed', by: 'own', detail: 'DMZ 서버' }, { ts: T - 1, target: 'acct:kr/dmz', event: 'acct-removed', by: 'own' }, { ts: T - 2, target: 'kind:dmz', event: 'kind-added', by: 'own', detail: '옛 이름' }], audit: [{ at: iso(-1000), user: 'own', action: 'key-vault.kind.delete', target: 'dmz', detail: '{"ok":false,"code":"in-use"}' }] }, names);
    expect(r.map((x) => x.target)).toEqual(['DMZ 서버(dmz)', '한국 › DMZ 서버(dmz)', 'DMZ 서버(dmz)', 'DMZ 서버(dmz)']);
  });
  it('대상 전용 — 이력에 없는 사람을 짝이 되는 감사 줄에서 채우고 한 줄로 · 비밀번호가 바뀌지 않은 저장은 감사 줄로', () => {
    const r = V.historyRows({ items: [{ ts: T, target: 'bm:7', event: 'changed', by: '' }, { ts: T - 600_000, target: 'bm:7', event: 'set', by: '' }], audit: [
      { at: iso(2000), user: 'own', action: 'key-vault.target.account', target: 'kr-db-07 bm:7', detail: '{"ok":true}' }, { at: iso(3000), user: 'own', action: 'key-vault.target.account', target: 'web 01 vm:vcA/web 01', detail: '{"ok":true}' }, { at: iso(4000), user: 'bad', action: 'key-vault.target.account', target: 'bm:7', detail: '{"ok":false,"code":"auth-rejected"}' }] }, names);
    expect(r.map((x) => [x.who, x.what, x.target, x.ref, x.fail])).toEqual([['bad', '대상 전용 계정 저장', 'kr-db-07', 'bm:7', '로그인 실패'], ['own', '대상 전용 계정 저장', 'web 01', 'vm:vcA/web 01', ''], ['own', '대상 전용 비밀번호 바꿈', 'kr-db-07', 'bm:7', ''], ['', '대상 전용 비밀번호 넣음', 'kr-db-07', 'bm:7', '']]);
  });
  it('잘린 감사 상세 — 거절을 ‘됨’ 으로 읽지 않는다', () => {
    const f = (detail) => V.historyRows({ items: [{ ts: T, target: 'kind:db-linux', event: 'kind-changed', by: 'own' }], audit: [{ at: iso(0), user: 'own', action: 'key-vault.kind.update', target: 'db-linux', detail }] }, names).filter((x) => x.what === '구분 고치기');
    expect(f('{"ok":false,"code":"auth-in-use","long":"잘')).toMatchObject([{ fail: '그 인증 방식을 쓰는 계정이 있음', unread: false }]); expect(f('{"ok":true,"long":"잘')).toEqual([]); expect(f('잘린 글')).toMatchObject([{ fail: '', unread: true }]);
  });
  it('대상 글자가 상한까지 찼으면 잘렸을 수 있어 열 수 있는 대상으로 보지 않는다', () => { const at = (n) => V.historyRows({ audit: [{ at: iso(0), user: 'own', action: 'key-vault.target.account', target: `vm:vcA/${'x'.repeat(n - 7)}`, detail: '{"ok":true}' }] }, names)[0].ref.length; expect(at(127)).toBe(127); expect(at(128)).toBe(0); });
  it('묶음 계정 — 법인 › 구분 › 묶음', () => { expect(V.historyRows({ items: [], audit: [{ at: iso(0), user: 'own', action: 'key-vault.group.account', target: 'kr/bm-linux · vcA', detail: '{"ok":true}' }] }, names)[0]).toMatchObject({ what: '묶음 계정 저장', target: '한국 › 베어메탈 Linux › vcA', raw: false }); });
  it('서버가 남기는 감사 동작에 모두 우리말이 있다', () => {
    const src = fs.readFileSync(new URL('../../../../server/src/routes/api/keyVault.js', import.meta.url), 'utf8'); const acts = new Set(src.split('\n').flatMap((l) => (/audit|done\(|action:/i.test(l) ? [...l.matchAll(/'(?:key-vault\.)?((?:kind|account|group|target|orphans)\.[a-z-]+|members|export|test)'/g)].map((m) => m[1]) : [])));
    const imp = fs.readFileSync(new URL('../../../../server/src/routes/api/keyVaultImport.js', import.meta.url), 'utf8'); for (const m of imp.matchAll(/\baudit\(req, '([a-z-]+)'|'key-vault\.(import-[a-z-]+)'/g)) acts.add(m[2] || `import-${m[1]}`); expect(acts.has('import-apply') && acts.has('import-test-end')).toBe(true);
    expect(acts.size).toBeGreaterThan(8); for (const a of acts) expect(V.historyRows({ audit: [{ action: `key-vault.${a}` }] })[0].raw, a).toBe(false);
  });
  it('저장소가 적는 사건에 모두 우리말이 있다', () => {
    const src = ['accounts.js', 'own.js', 'importApply.js'].map((f) => fs.readFileSync(new URL(`../../../../server/src/keyvault/${f}`, import.meta.url), 'utf8')).join('\n'); const ev = new Set([...src.matchAll(/\bevent(?: = |: )(?:cur \? )?'([a-z-]+)'(?: : '([a-z-]+)')?/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean)); expect(ev.size).toBeGreaterThan(10); expect(ev.has('imported') && ev.has('hold-added') && ev.has('acct-added')).toBe(true);
    for (const event of ev) expect(V.historyRows({ items: [{ ts: T, target: 'bm:7', event }] })[0].raw, event).toBe(false);
  });
  it('가져오기 — 파일 이름으로 한 줄 · 기다리는 계정은 자리의 이름으로 · 코드와 내부 표지를 보이지 않는다', () => {
    const r = V.historyRows({ items: [{ ts: T + 60_000, target: 'm:ab12', event: 'hold-applied', by: 'own' }, { ts: T, target: 'import:im_1', event: 'imported', by: 'own', detail: '12행', file: '계정.xlsx' }, { ts: T - 1, target: 'm:ab12', event: 'hold-added', by: 'own', detail: '한국 · DB 서버 · kr-db-07 외 3대' }, { ts: T - 2, target: 'k:kr|db-linux', event: 'hold-added', by: 'own', detail: '' }, { ts: T - 3, target: 'g:bm|kr|bm-linux|vcA', event: 'hold-removed', by: 'own' }, { ts: T - 4, target: 'm:zz', event: 'hold-expired', by: '' }], audit: [
      { at: iso(500), user: 'own', action: 'key-vault.import-apply', target: '계정.xlsx', detail: '{"ok":true,"importId":"im_1","saved":8}' }, { at: iso(61_000), user: 'own', action: 'key-vault.import-release', target: '한국 · DB 서버 · kr-db-07 외 3대', detail: '{"ok":true,"place":"m:ab12"}' }, { at: iso(70_000), user: 'own', action: 'key-vault.import-test-end', target: '4건', detail: '시험 4/4 · 확인됨 4 · 거부됨 0 · 접속 실패 0' }, { at: iso(900_000), user: 'own', action: 'key-vault.import-apply', target: 'b.csv', detail: '{"ok":false,"code":"shape"}' }] }, names);
    expect(r.map((x) => [x.what, x.target, x.ref, x.fail, !!x.unread])).toEqual([['가져오기', 'b.csv', '', '칸이 모자란 줄이 있어 다시 물음', false], ['가져온 계정 접속 시험 끝', '4건', '', '', false], ['기다리던 계정 저장', '한국 · DB 서버 · kr-db-07 외 3대', '', '', false], ['가져오기', '계정.xlsx', '', '', false], ['가져온 계정이 접속 시험을 기다림', '한국 · DB 서버 · kr-db-07 외 3대', '', '', false], ['가져온 계정이 접속 시험을 기다림', '한국 › DB 서버', '', '', false], ['기다리던 계정 지움', '한국 › 베어메탈 Linux › vcA', '', '', false], ['기다리던 계정을 기한이 지나 지움', '여러 대상', '', '', false]]);
  });
  it('가져오기 — 2분 안에 이어 넣은 파일들이 저마다의 이름으로 한 줄씩 · 대기의 저장과 지움은 그 자리의 것끼리만 한 줄이 된다', () => {
    const files = ['a.csv', 'b.csv', 'c.csv']; const items = files.map((file, i) => ({ ts: T + i * 10_000, target: `import:im_${i}`, event: 'imported', by: 'own', detail: '2행', file })).reverse(); const audit = files.map((file, i) => ({ at: iso(i * 10_000 + 200), user: 'own', action: 'key-vault.import-apply', target: file, detail: JSON.stringify({ ok: true, importId: `im_${i}`, saved: 2 }) }));
    expect(V.historyRows({ items, audit }, names).map((x) => [x.what, x.target, x.who])).toEqual([['가져오기', 'c.csv', 'own'], ['가져오기', 'b.csv', 'own'], ['가져오기', 'a.csv', 'own']]);
    expect(V.historyRows({ items: items.map(({ file: _f, ...e }) => e), audit }, names).map((x) => x.target)).toEqual(['파일', '파일', '파일']);   // 이름을 모르면 다른 파일의 이름을 붙이지 않는다
    expect(V.historyRows({ items: items.slice(0, 1), audit }, names).map((x) => x.target), '사건이 300줄 상한에 밀려 감사 줄만 남은 파일도 제 줄로 보인다').toEqual(['c.csv', 'b.csv', 'a.csv']);
    const rel = (place) => ({ at: iso(500), user: 'own', action: 'key-vault.import-release', target: 'X', detail: JSON.stringify({ ok: true, place }) }); const ev = [{ ts: T, target: 'k:kr|bm-linux', event: 'hold-applied', by: 'own' }]; expect(V.historyRows({ items: ev, audit: [rel('k:kr|bm-linux')] }, names)).toHaveLength(1); expect(V.historyRows({ items: ev, audit: [rel('k:kr|db-linux')] }, names)).toHaveLength(2);
  });
  it('저장은 됐고 뒤의 일이 남은 것 — ‘안 됨’ 이라고 하지 않는다', () => {
    const f = (d) => V.historyRows({ audit: [{ at: iso(0), user: 'own', action: 'key-vault.import-release', target: '한국 · 베어메탈 Linux', detail: JSON.stringify(d) }] }, names)[0];
    expect(f({ ok: false, code: 'auth-rejected', saved: true })).toMatchObject({ what: '기다리던 계정 저장', fail: '', unread: false, res: { tone: 'warn', t: '저장됨 — 서버 승인은 남음(로그인 실패)' } }); expect(f({ ok: false, code: 'hold-write', saved: true }).res.t).toBe('저장됨 — 대기를 정리하지 못함'); expect(f({ ok: false, code: 'hold-approve', saved: true }).res).toEqual({ tone: 'warn', t: '저장됨 — 대기를 고쳐 적지 못해 서버는 승인하지 않음' }); expect(f({ ok: false, code: 'hold-gone', saved: true }).res.t).toBe('저장됨 — 대기가 지워져 서버는 승인하지 않음'); expect(f({ ok: false, code: 'hold-lost' })).toMatchObject({ fail: '기다리던 계정을 열지 못함' }); expect(f({ ok: true }).res).toBe(undefined);
  });
  it('여러 대상 대기의 일부만 저장된 줄은 ‘됨’ 이 아니다 — 이름의 대상이 아직 기다리는 쪽일 수 있다', () => {
    const f = (detail) => V.historyRows({ items: [{ ts: T, target: 'm:ab', event: 'hold-applied', by: 'own', detail }], audit: [{ at: iso(500), user: 'own', action: 'key-vault.import-release', target: 'X', detail: '{"ok":true,"place":"m:ab"}' }] }, names); expect(f('대상 1대 저장 · 1대는 기다림')).toMatchObject([{ what: '기다리던 계정 저장', fail: '', res: { tone: 'warn', t: '대상 1대 저장 · 1대는 기다림' } }]); for (const t of ['대상 2대 저장 · 1대는 바뀌거나 없어져 넣지 않음', '대상 1대 저장 · 1대는 바뀌거나 없어져 넣지 않음 · 1대는 기다림']) expect(f(t)[0].res).toEqual({ tone: 'warn', t }); for (const t of ['', '다른 글', '대상 2대 저장']) expect(f(t)[0].res).toBe(undefined); const src = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../server/src/keyvault/accounts.js'), 'utf8'); for (const w of ['대 저장`', '대는 바뀌거나 없어져 넣지 않음`', '대는 기다림`']) expect(src, '서버가 적는 글과 같은 말').toContain(w);
  });
  it('이름이 64자를 넘는 사람 — 저장소는 잘라 적고 감사 로그는 다 적는다. 그래도 한 줄이다', () => {
    const who = `${'a'.repeat(70)}@example.com`; const f = (user) => V.historyRows({ items: [{ ts: T, target: 'bm:s1', event: 'set', by: who.slice(0, 64) }], audit: [{ at: iso(500), user, action: 'key-vault.target.account', target: 'kr-1 bm:s1', detail: '{"ok":true}' }] }, names); expect(f(who)).toHaveLength(1); expect(f('b'.repeat(80))).toHaveLength(2);
  });
  it('접속 시험 끝 — 모두 거부된 시험을 ‘됨’ 이라고 하지 않는다. 서버가 적는 글을 그대로 읽는다', async () => {
    const { endDetail } = await import('../../../../server/src/routes/api/keyVaultImport.js'); const f = (o) => V.historyRows({ audit: [{ at: iso(0), user: 'own', action: 'key-vault.import-test-end', target: '3건', detail: endDetail({ done: 3, total: 3, ok: 0, rejected: 0, failed: 0, held: 0, skipped: 0, unverified: 0, edge: 0, rejects: [], ...o }) }] }, names)[0];
    expect(f({ rejected: 3, rejects: [{ ref: 'bm:1', who: 'bad1' }] }).res).toEqual({ tone: 'bad', t: '확인됨 0 · 거부됨 3' }); expect(f({ ok: 3 }).res).toEqual({ tone: 'ok', t: '확인됨 3' }); expect(f({ ok: 1, held: 2 }).res).toEqual({ tone: 'warn', t: '확인됨 1 · 아직 안 쓰임 2' }); expect(f({ done: 1, ok: 1, stopped: true }).res).toEqual({ tone: 'warn', t: '멈춤 · 확인됨 1' });
    expect(V.historyRows({ audit: [{ at: iso(0), user: 'own', action: 'key-vault.import-test-end', target: '3건', detail: '다른 글' }] }, names)[0]).toMatchObject({ unread: true });
  });
  it('이 서버만의 비밀번호 — 표지(~split)를 보이지 않고, 대상 전용이라 하지 않고, 그 서버로 열린다', () => {
    const ev = ['set', 'changed', 'cleared', 'removed', 'moved', 'resynced']; const r = V.historyRows({ items: ev.map((event, i) => ({ ts: T - i, target: 'bm:7~split', event, by: '' })), audit: [{ at: iso(1), user: 'own', action: 'key-vault.target.account', target: 'kr-db-07 bm:7', detail: '{"ok":true}' }] }, names);
    expect(r.map((x) => [x.what, x.target, x.ref])).toEqual([['대상 전용 계정 저장', 'kr-db-07', 'bm:7'], ...['이 서버만의 비밀번호 넣음', '이 서버만의 비밀번호 바꿈', '이 서버만의 비밀번호 지움', '대상을 지워 비밀번호도 지움(이 서버만의 비밀번호)', '등록부의 비밀번호를 옮겨 옴(이 서버만의 비밀번호)', '등록부의 비밀번호로 맞춤(이 서버만의 비밀번호)'].map((w) => [w, 'kr-db-07', 'bm:7'])]); expect(JSON.stringify(r)).not.toContain('split');
    expect(V.historyRows({ items: [{ ts: T, target: 'bm:9~split', event: 'cleared' }] }, names)[0]).toMatchObject({ target: 'bm:9', ref: 'bm:9' });
  });
  it('만료일 · 메모 바꿈 — 우리말 · 묶음은 법인 › 구분 › 묶음 · 대상은 이름으로', () => {
    const r = V.historyRows({ items: [{ ts: T, target: 'bm|kr|bm-linux|vcA', event: 'meta-changed', by: 'own', detail: '만료일 2027-01-01' }, { ts: T - 1, target: 'bm:7', event: 'meta-changed', by: 'own' }, { ts: T - 2, target: 'idrac||idrac|운영 A', event: 'meta-changed', by: 'own' }] }, names);
    expect(r.map((x) => [x.what, x.raw, x.target, x.ref])).toEqual([['만료일 · 메모 바꿈', false, '한국 › 베어메탈 Linux › vcA', ''], ['만료일 · 메모 바꿈', false, 'kr-db-07', 'bm:7'], ['만료일 · 메모 바꿈', false, '법인에 넣지 않은 대상 › idrac › 운영 A', '']]);
    expect(V.historyRows({ items: ['bm|kr|bm-linux|vcA|all', 'vm|kr|vm-linux|vcA|all'].map((target) => ({ ts: T, target, event: 'meta-changed', by: 'own' })) }, names).map((x) => x.target)).toEqual(['한국 › 베어메탈 Linux › vcA', '한국 › vm-linux › vcA|all']);   // 법인 단계 자리의 표지는 보이지 않는다
  });
  it('접속 시험의 실패 — 계정 탭의 칩과 같은 말(코드 그대로가 아니다)', () => { const f = (kind) => V.historyRows({ audit: [{ at: iso(0), user: 'own', action: 'key-vault.test', target: 'bm:7', detail: JSON.stringify({ ok: false, kind }) }] }, names)[0]; expect(f('auth-rejected')).toMatchObject({ what: '접속 시험', target: 'kr-db-07', fail: '로그인 거부' }); expect(f('hostkey').fail).toBe('호스트키 신뢰 전'); expect(f('').fail).toBe('실패'); });
  it('지금 목록에 없는 대상 — 감사 줄에 적힌 이름으로 읽고, 어디에도 없으면 표지 그대로', () => {
    const r = V.historyRows({ items: [{ ts: T, target: 'bm:8', event: 'removed' }], audit: [{ at: iso(-9000), user: 'own', action: 'key-vault.target.account', target: 'old 01 bm:8', detail: '{"ok":true}' }, { at: iso(-200_000), user: 'own', action: 'key-vault.target.account-delete', target: 'vm:vcA/x', detail: '{"ok":true}' }] }, names); expect(r.map((x) => x.target)).toEqual(['old 01', 'old 01', 'vm:vcA/x']);
  });
  it('시각이 멀면 같은 저장으로 보지 않는다', () => { expect(V.historyRows({ items: [{ ts: T, target: 'kind:db-linux', event: 'kind-changed', by: 'own' }], audit: [{ at: iso(130_000), user: 'own', action: 'key-vault.kind.update', target: 'db-linux', detail: '{"ok":true}' }] }, names)).toHaveLength(2); });
  it('대상 이름 · 모르는 사건은 코드 그대로 · 깨진 감사 줄에도 무너지지 않는다', () => {
    const r = V.historyRows({ items: [{ ts: T, target: 'bm:7', event: 'changed', detail: 'pw=SECRET' }, { ts: T - 1, target: 'bm:8', event: 'future' }, { ts: T - 2, target: 'kind:*', event: 'kind-order', by: 'own' }], audit: [{ at: 'xx', user: '', action: 'key-vault.brand-new', target: 'vcA', detail: '{잘림' }] }, names);
    expect(r[0]).toMatchObject({ what: '대상 전용 비밀번호 바꿈', target: 'kr-db-07', ref: 'bm:7', who: '' }); expect(r[1]).toMatchObject({ what: 'future', raw: true, target: 'bm:8' }); expect(r[2].target).toBe('구분 목록'); expect(r[3]).toMatchObject({ at: 0, what: 'brand-new', raw: true, target: 'vcA' }); expect(JSON.stringify(r)).not.toContain('SECRET'); expect(V.historyRows(null)).toEqual([]);
  });
});

describe('화면', () => {
  const html = (C, kv) => renderToStaticMarkup(React.createElement(C, { kv })); const kvOf = (v) => ({ view: v, rev: 0, reload() {}, say() {}, setSel() {}, go() {}, openTarget() {}, corpName: (id) => corpNameOf(v, id), kindOf: (k) => kindOfKey(v, k) });
  it('구분 관리 — 시안의 제목 순서 · 열 · 단추', async () => {
    const C = (await import('./KindsTab.jsx')).default; const h = html(C, kvOf(view())); const text = h.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '\'').replace(/\s+/g, ' ');
    let at = -1; for (const s of ['구분 · 인증 방식 — 설정에서 정합니다', '순서 바꾸기', '법인', '서로 다른 축입니다', '구분 목록', '구분 추가', '사용자 구분이 하는 일 · 하지 못하는 일', '지우기 · 숨기기', '한 대상에 어느 계정이 쓰이나 — 좁은 것이 이깁니다', '인증 방식 — 구분마다 고를 수 있는 것', '‘등(等)’ 에 넣지 않은 것과 이유', '인증 방식을 더할 때의 원칙']) { const i = text.indexOf(s, at + 1); expect(i, s).toBeGreaterThan(at); at = i; }
    for (const s of ['순서', '이름', '키', '바탕(접속 방식)', '고를 수 있는 인증', '대상을 어디서 아나', '이 계정을 쓰는 기능', '만든 곳', '동작']) expect(text).toContain(s);
    expect((h.match(/>고치기</g) || []).length).toBe(3); expect(h).not.toMatch(/`|\*\*|undefined|NaN/); expect(text).not.toContain('읽지 못했습니다');
  });
  it('저장소를 못 읽으면 ‘사용자 구분 없음’ 이 아니라고 말하고 저장 단추를 끈다', async () => {
    const C = (await import('./KindsTab.jsx')).default; const h = html(C, kvOf(view({ kinds: KINDS.map(base), state: { mode: 'unreadable', issue: { code: 'read-failed', reason: '저장소를 읽지 못했습니다.' } } })));
    expect(h).toContain('사용자 구분 없음’ 이 아닙니다'); expect(h).toMatch(/<button[^>]*disabled=""[^>]*>순서 바꾸기/); expect(h).toMatch(/<button[^>]*disabled=""[^>]*>구분 추가/); expect(h).toMatch(/<button[^>]*disabled=""[^>]*>추가</);
  });
  it('가져오기 이력 — 읽기 전에는 읽는 중이라고 말하고, 가져오기 화면으로 가는 링크가 있다', async () => { const { setCurrentUser } = await import('../../api.js'); setCurrentUser({ role: 'admin', superAdmin: true }); const C = (await import('./ImportsTab.jsx')).default; const h = html(C, { kv: { rev: 0 } }); setCurrentUser(null); expect(h).toContain('읽는 중…'); expect(h).toContain('href="#/settings/key-vault/import"'); expect(h).toContain('대상 이름은 남기지 않습니다'); expect(h).not.toContain('아직 가져온 적이 없습니다'); });
});

describe('못 읽은 것 · 계정만 남은 구분', () => {
  it('구분 관리 탭의 수 — 사용자 구분을 못 읽으면 기본 구분의 수를 전체처럼 말하지 않는다', () => {
    expect(V.kindTotal(view())).toBe(9); expect(V.kindTotal(view({ state: { mode: 'unreadable' } }))).toBe(null); expect(V.kindTotal(view({ acctsUnreadable: { code: 'x', reason: '못 읽음' } }))).toBe(null); expect(V.kindTotal(null)).toBe(null); expect(V.kindTotal({ kinds: [] })).toBe(0);
  });
  it('대상 수 — 바탕에 세지 못한 곳이 있으면 모름(사용자 구분도 바탕으로 본다)', () => {
    const k = (key, v) => V.kindTargets(v, v.kinds.find((x) => x.key === key)); expect(k('db-linux', view())).toBe(22); expect(k('vm-linux', view())).toBe(null);
    const g = view({ gaps: [{ corp: 'kr', kinds: ['bm-linux'], why: '엣지가 목록을 보내지 않았습니다' }] }); expect(k('db-linux', g)).toBe(null); expect(k('bm-linux', g)).toBe(null); expect(k('bm-windows', g)).toBe(3);
  });
  it('대상이 없고 계정만 있으면 그 계정이 걸린 법인으로 간다 — 지운 법인도', () => {
    const v = view({ cells: [], held: [{ corp: 'gone1', kind: 'dmz-linux', n: 1 }] }); expect(V.cellOf(v, 'dmz-linux')).toEqual({ corp: 'gone1', kind: 'dmz-linux' }); expect(V.cellOf(v, 'fw')).toEqual({ corp: 'kr', kind: 'fw' });
    expect(V.cellOf(view({ cells: [{ corp: 'pl', kind: 'dmz-linux', total: 2 }], held: v.held }), 'dmz-linux').corp).toBe('pl');
  });
});

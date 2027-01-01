/**
 * 7b단계 서버 등록 화면 문구 — 판정은 서버 값 그대로(action · bucket · rttHigh) · 모르는 수는 '—' · 제안 CSV 는 템플릿 열 순서 + 수식 가드 ·
 * base64 는 큰 파일도 조각으로 · 키 관리 버튼은 소유자 등급만 · 화면 문구에 백틱 없음.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import * as T from './bmOnboardText.js';

describe('bmOnboardText', () => {
  it('요약 칩 — 서버 summary 그대로 · 모르는 수는 —', () => {
    const c = T.summaryChips({ new: 3, update: 1, warn: 2, reject: 4, unchanged: 0 });
    expect(c.map((x) => x.text)).toEqual(['신규 3', '갱신 1', '경고 2', '거부 4', '변화 없음 0']);
    expect(T.summaryChips({}).every((x) => x.text.endsWith('—'))).toBe(true);
    expect(T.applicable({ new: 0, update: 0 })).toBe(false);
    expect(T.applicable({ new: 0, update: 2 })).toBe(true);
  });
  it('서버 폼 저장 본문 — 키볼트가 켜지면 계정 칸을 하나도 보내지 않고 묶는 저장이 아니다 · 꺼진 포탈은 이 서버만의 비밀번호를 가리켜 보내고 OTP 를 묻는다', () => {
    const saved = { id: 's1', host: '10.0.0.5', port: 22, username: 'monitor', credRef: 'a_1', split: { acct: 'a_1' } }; const form = { id: 's1', name: 'x', host: '10.0.0.5', port: '22', username: 'old-name', password: 'pw', keyRef: 'k', credRef: 'a_1', osAuth: 'password', auth: 'acc:a_1', otpAsk: false, otp: '' };
    const on = T.bmSaveBody(form, saved, { owner: true, keyvault: true }); expect(on).toEqual({ id: 's1', name: 'x', host: '10.0.0.5', port: 22 }); expect(T.bmSaveBody({ ...form, otp: '123456' }, saved, { owner: true, keyvault: true }).otp).toBe('123456'); expect(T.bmSaveBody({ ...form, otp: '123456' }, saved, { keyvault: true }).otp).toBe(undefined);
    const off = T.bmSaveBody(form, saved, { owner: true }); expect(off).toMatchObject({ username: 'old-name', password: 'pw', passwordFor: 'split', credRef: 'a_1' }); expect(T.bmSaveBody({ ...form, auth: '' }, saved, { owner: true }).passwordFor).toBe(undefined);
    // 주소를 옮기는 저장 — 꺼진 포탈은 공통 계정을 새 주소에 묶으므로 OTP · 켜진 포탈은 계정을 보내지 않으니 묻지 않는다(서버가 요구하면 그때 연다)
    const moved = { ...form, host: '10.0.0.6', password: '' }; expect(T.bmFormNeedsOtp(moved, saved, { owner: true })).toBe(true); expect(T.bmFormNeedsOtp(moved, saved, { owner: true, keyvault: true })).toBe(false); expect(T.bmFormNeedsOtp({ ...moved, otpAsk: true }, saved, { owner: true, keyvault: true })).toBe(true); expect(T.bmFormNeedsOtp({ ...moved, otpAsk: true }, saved, { keyvault: true })).toBe(false);
  });
  it('엣지 반영 — 인출 기록이 없으면 모름(반영됨 · 대기로 지어내지 않는다)', () => {
    expect(T.edgeSyncText({}).text).toMatch(/^모름/);
    expect(T.edgeSyncText({ pulledAt: 1, inSync: true }).text).toBe('반영됨');
    expect(T.edgeSyncText({ pulledAt: 1, inSync: false }).tone).toBe('warn');
  });
  it('수집 건강 RTT — 서버 rttHigh 그대로 · 없음(엣지 행)은 null · 모르면 모름', () => {
    expect(T.rttLine({ via: 'edge' })).toBe(null);
    expect(T.rttLine({ rttHigh: true, rttMs: 912 })).toEqual({ text: '중앙 직접 · RTT 912ms — 엣지 수집 권장', tone: 'warn' });
    expect(T.rttLine({ rttHigh: false, rttMs: 35 }).tone).toBe('muted');
    expect(T.rttLine({ rttHigh: null, rttMs: null }).text).toMatch(/모름/);
    // 화면이 800 을 다시 판정하지 않는다 — 서버가 false 면 1000ms 여도 경고가 아니다
    expect(T.rttLine({ rttHigh: false, rttMs: 1000 }).tone).toBe('muted');
  });
  it('제안 CSV — 템플릿 열 순서 · 수식 가드 · 제안 없는 행 제외', () => {
    const csv = T.suggestCsv([{ suggest: { name: '=evil', corp: 'KR', service_tag: 'T1', os_host: 'a.b.c', collect_via: 'auto' } }, { name: 'x' }]);
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe(T.TEMPLATE_COLUMNS.join(','));
    expect(lines).toHaveLength(2);
    expect(lines[1].startsWith("'=evil,KR,,,T1,a.b.c")).toBe(true);
  });
  it('base64 — 큰 버퍼도 조각으로(호출 스택 초과 없음) · 값 보존', () => {
    const u8 = new Uint8Array(300_000).map((_, i) => i % 251);
    const b = T.bufToBase64(u8.buffer);
    const back = Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0));
    expect(back.length).toBe(u8.length);
    expect(back[299_999]).toBe(u8[299_999]);
  });
  it('기타 — 행 사유 · 숫자 · 지문 줄임 · 소유자 등급 · 백틱 없음', () => {
    expect(T.rowNote({ action: 'reject', reason: 'x' })).toBe('x');
    expect(T.rowNote({ action: 'new', warnings: [{ text: 'a' }, { text: 'b' }] })).toBe('a / b');
    expect(T.numOr(null)).toBe('—'); expect(T.numOr(0)).toBe('0');
    expect([T.usersOr({ servers: 0 }), T.usersOr({ servers: null }), T.usersOr({ servers: 3, serversMore: true }), T.usersOr({ servers: 0, serversMore: true }), T.usersOr(null)]).toEqual(['0', '—', '3 이상', '모름', '—']);   // 읽지 못한 서버가 있으면 0 이라고 하지 않는다
    expect(T.shortFp('SHA256:abcdefghijklmnopqrstuvwxyz0123456789').length).toBeLessThan(30);
    expect(T.canManageKeys({ settingsOwnerTier: true }, true)).toBe(true);
    expect(T.canManageKeys({ settingsOwnerTier: false, isSettingsOwner: true }, true)).toBe(false);
    expect(T.canManageKeys({ settingsOwnerTier: true }, false)).toBe(false);
    for (const v of [...Object.values(T.MISS_REASON_TEXT), ...Object.values(T.BUCKET_TEXT)]) expect(v.includes('`')).toBe(false);
    expect(T.ymd(null)).toBe('—');
  });
  it('7b r2 — bm-storage 인증 선택: 바뀌지 않으면 참조 칸을 보내지 않는다(서버가 묶음으로 보지 않게) · 떼기는 빈 값 · 키/계정 고르기', () => {
    expect(T.authChoiceOf({ keyRef: 'k_1' })).toBe('key:k_1');
    expect(T.authChoiceOf({ credRef: 'a_1' })).toBe('acc:a_1');
    expect(T.authChoiceOf(null)).toBe('');
    expect(T.authBodyOf('key:k_1', { keyRef: 'k_1' })).toEqual({});
    expect(T.authBodyOf('', { keyRef: 'k_1' })).toEqual({ keyRef: '', credRef: '' });
    expect(T.authBodyOf('acc:a_2', { keyRef: 'k_1' })).toEqual({ credRef: 'a_2', keyRef: '' });
    expect(T.authBodyOf('', null)).toEqual({});
    expect(T.HOSTKEY_OBSERVE_NOTE).toMatch(/observe/);
    expect(T.BUCKET_ORDER).toContain('untracked');
    expect(T.MISS_REASON_TEXT['registry-only']).toMatch(/성능 수집 대상이 아닙니다/);
  });
  it('4회차 D1 — 회전 결과: 서버 경고(새 키로 막히는 수집 기능)를 문구 그대로 붙이고 주의 색 · 경고가 없으면 예전 문구 그대로', () => {
    const base = { ok: true, servers: ['s1', 's2'], accounts: 1, retestAdvised: true };
    expect(T.rotateResultText(base)).toEqual({ text: '회전했습니다 — 서버 2대 · 공통 계정 1개가 새 키를 씁니다. 서버마다 ‘연결 시험’ 을 다시 하세요(자동 재시험 없음).', tone: 'ok' });
    const w = T.rotateResultText({ ...base, warnings: [{ code: 'key-feature', features: ['bm-usage'], text: '새 키의 기능에 베어메탈 사용률 이(가) 없어 …' }] });
    expect(w.tone).toBe('warn');
    expect(w.text).toMatch(/다시 하세요\(자동 재시험 없음\)\. 주의: 새 키의 기능에 베어메탈 사용률/);
    expect(T.rotateResultText({ ok: true, servers: [], accounts: 0, retestAdvised: false })).toEqual({ text: '회전했습니다 — 서버 0대 · 공통 계정 0개가 새 키를 씁니다.', tone: 'ok' });
    expect(T.rotateResultText({ ...base, accounts: undefined, warnings: [{ code: 'x' }] }).text).toMatch(/공통 계정 —개/);   // 모르는 수는 — · 문구 없는 경고는 붙이지 않는다
    expect(T.rotateResultText({ ...base, warnings: [{ code: 'x' }] }).tone).toBe('ok');
  });
  it('6회차 B4 — bm-storage 인증 목록: 서버 selectable 그대로(웹 판정 없음) · 지금 설정은 남김 · 뺀 수 · 법인 귀속 없음 안내 · 못 읽으면 비움', () => {
    const r = { ok: true, corpless: true, keys: [{ id: 'a', name: 'k-vcA', selectable: false, issue: 'key-folder' }, { id: 'g', name: 'k-global', selectable: true }, { id: 'b', name: 'k-vcB', selectable: false, current: true }],
      accounts: [{ id: 'x', name: 'a-ops', selectable: false, issue: 'key-folder' }, { id: 'y', name: 'b-ops', selectable: true }] };
    const v = T.authChoicesView(r);
    expect(v.keys.map((k) => [k.name, k.fit])).toEqual([['k-global', true], ['k-vcB', false]]);
    expect(v.accounts.map((a) => a.name)).toEqual(['b-ops']);
    expect(v.hidden).toBe(2);
    expect(T.authChoicesNote(v)).toMatch(/2개는 목록에서 뺐습니다/);
    expect(T.authChoicesNote(v)).toMatch(/서버 등록\(CSV\)에서 법인을 정한 뒤/);
    expect(T.authChoicesNote(T.authChoicesView({ ...r, corpless: false }))).not.toMatch(/법인 귀속이 없어/);
    expect(T.authChoicesNote(T.authChoicesView({ ok: true, keys: [{ id: 'g', selectable: true }] }))).toBe('');
    const bad = T.authChoicesView(null);
    expect([bad.keys.length, bad.accounts.length, bad.error]).toEqual([0, 0, true]);
    expect(T.authChoicesNote(bad)).toMatch(/읽지 못했습니다/);
    for (const t of [T.authChoicesNote(v), T.authChoicesNote(bad)]) expect(t.includes('`')).toBe(false);
  });
  it('확인하지 않아 건너뛴 행 — 그 행에 기존 등록을 내준 행이 함께 빠졌을 때만 그렇게 덧붙인다 · 없으면 빈 글', () => {
    const rows = [{ line: 2, name: 'web-01-old', reason: 'x' }, { line: 3, name: 'web-01', reason: 'y', gave: true }];
    expect(T.unconfirmedText({ applied: { unconfirmed: 2 }, unconfirmedRows: rows })).toMatch(/^확인하지 않아 건너뛴 행 2개\(2행 web-01-old, 3행 web-01\) — .*확인한 뒤 적용하세요\. 그 행에 기존 등록을 내준 행도 함께 건너뜁니다\.$/);
    expect(T.unconfirmedText({ applied: { unconfirmed: 1 }, unconfirmedRows: rows.slice(0, 1) })).toMatch(/확인한 뒤 적용하세요\.$/); expect(T.unconfirmedText({ applied: {} })).toBe('');
  });
  it('5C-8 — 확인할 행의 글: 엣지로 옮기는 행과 일괄 변경으로 바꾼 서버를 공통 계정으로 묶는 행을 가려 말한다 · 설명은 까닭마다 한 번', () => {
    const W = (code, text = code) => ({ code, text }); const edge = { line: 2, name: 'a', agent: 'edge-a', warnings: [W('needs-owner', '묶습니다'), W('os-split-edge', '엣지에는 그 값이 없습니다')] }; const shared = { line: 3, name: 'b', agent: '', warnings: [W('os-rotated-shared', '거부됩니다'), W('needs-owner', '묶습니다')] };
    expect([edge, { ...edge, agent: '' }, shared].map(T.askLineOf)).toEqual(['2행 · a · edge-a 엣지로 옮깁니다', '2행 · a · 엣지로 옮깁니다', '3행 · b · 공통 계정의 비밀번호로 접속하게 바꿉니다']); expect(T.askLineOf({ line: 4, name: 'c', warnings: [W('os-rotated-unknown', '모릅니다'), W('os-rotated-dropped', '지웁니다')] })).toBe('4행 · c · 공통 계정의 비밀번호로 접속하게 바꿉니다(저장된 비밀번호는 지웁니다)');
    expect(T.askNotesOf([edge, shared, { ...edge, line: 4 }, { ...shared, line: 5 }])).toEqual(['엣지에는 그 값이 없습니다', '거부됩니다']); expect(T.askNotesOf([])).toEqual([]); expect(T.askNotesOf([{ warnings: [W('os-rotated-unknown', '모릅니다')] }])).toEqual(['모릅니다']);
    const said = (...rows) => T.unconfirmedText({ applied: { unconfirmed: rows.length }, unconfirmedRows: rows }); const e = { line: 2, name: 'a', reason: 'x' }; const s = { line: 3, name: 'b', reason: 'y', toShared: true };
    expect(said(s)).toBe('확인하지 않아 건너뛴 행 1개(3행 b) — 이 서버만의 비밀번호 대신 공통 계정의 비밀번호로 접속하게 바꾸는 행입니다. 넣으려면 파일을 다시 분석해 그 행을 확인한 뒤 적용하세요.');
    expect(said(e)).toBe('확인하지 않아 건너뛴 행 1개(2행 a) — 이 서버만의 비밀번호로 접속하는 서버를 엣지로 옮기는 행입니다. 옮기려면 파일을 다시 분석해 그 행을 확인한 뒤 적용하세요.');
    expect(said(e, s)).toMatch(/— 이 서버만의 비밀번호로 접속하는 서버를 엣지로 옮기는 행이나 이 서버만의 비밀번호 대신 공통 계정의 비밀번호로 접속하게 바꾸는 행입니다\. 넣으려면 /); expect(said(s, { line: 4, name: 'c', gave: true })).toMatch(/\) — 이 서버만의 비밀번호 대신 .*함께 건너뜁니다\.$/);
  });
  it('6E-2 — 저장된 비밀번호를 지우는 행 · 엣지의 값을 잇지 않는 행: 그 행이 하는 일을 그대로 말한다(엣지로 옮긴다고 하지 않는다) · 하는 일이 둘이면 둘 다 · 건너뛴 까닭은 서버가 적은 글 그대로', () => {
    const W = (code, text = code) => ({ code, text }); const row = (...codes) => ({ line: 4, name: 'c', agent: '', warnings: [W('address-moved', '주소가 바뀝니다'), ...codes.map((c) => W(c, `글 ${c}`))] });
    expect(['os-cred-dropped', 'os-cred-dropped-other', 'os-split-moved', 'os-edge-rotated-moved', 'os-edge-rotated-unknown'].map((c) => T.askLineOf(row(c)))).toEqual(['4행 · c · 저장된 비밀번호를 지웁니다', '4행 · c · 저장된 비밀번호를 지웁니다', '4행 · c · 저장된 비밀번호를 지웁니다', '4행 · c · 엣지에 저장된 이 서버만의 비밀번호를 잇지 않을 수 있습니다', '4행 · c · 엣지에 저장된 이 서버만의 비밀번호를 잇지 않을 수 있습니다']);
    expect(T.askLineOf({ ...row('os-split-edge'), agent: 'edge-a' })).toBe('4행 · c · edge-a 엣지로 옮깁니다'); expect(T.askLineOf(row('os-cred-dropped', 'os-edge-rotated-moved'))).toBe('4행 · c · 저장된 비밀번호를 지웁니다 · 엣지에 저장된 이 서버만의 비밀번호를 잇지 않을 수 있습니다'); expect(T.askLineOf(row('code-from-later'))).toBe('4행 · c · 따로 확인해야 적용합니다');
    expect(T.askNotesOf([row('os-cred-dropped', 'os-split-moved'), row('os-edge-rotated-moved'), row('os-split-edge')])).toEqual(['글 os-cred-dropped', '글 os-split-moved', '글 os-edge-rotated-moved', '글 os-split-edge']);
    // 6E 반증 R6 — 그 주소의 기록에 적힌 서버 이름은 그 행의 줄에 보인다(설명은 이름과 상관없이 한 번). 이름이 없거나 목록이 아니면 이름 없이
    const named = (names) => ({ ...row(), warnings: [{ code: 'os-edge-rotated-moved', text: '글', names }] }); expect(T.askLineOf(named(['old-erp', 'web-vm']))).toBe('4행 · c · 엣지에 저장된 이 서버만의 비밀번호를 잇지 않을 수 있습니다(그 주소의 기록에 적힌 서버 이름: old-erp, web-vm)'); for (const x of [undefined, null, [], 'old-erp']) expect(T.askLineOf(named(x))).toBe('4행 · c · 엣지에 저장된 이 서버만의 비밀번호를 잇지 않을 수 있습니다');
    expect(T.askNotesOf([named(['a']), named(['b'])])).toEqual(['글']); expect(T.askLineOf(row('os-split-other'))).toBe('4행 · c · 따로 확인해야 적용합니다'); expect(T.askNotesOf([row('os-split-other')])).toEqual([]);
    expect(T.edgeRemoveConfirmText('e1', 'a', true)).toMatch(/이 서버의 주소에서 비밀번호를 비밀번호 일괄 변경으로 바꾼 기록이 있습니다\(그 주소를 전에 쓰던 다른 서버의 것일 수도 있습니다\)\./);
    const said = (...rows) => T.unconfirmedText({ applied: { unconfirmed: rows.length }, unconfirmedRows: rows }); const EDGE = '이 서버만의 비밀번호로 접속하는 서버를 엣지로 옮기는 행'; const DROP = '이 서버에 저장된 비밀번호를 지우는 행';
    expect(said({ line: 4, name: 'c', what: [DROP] })).toBe(`확인하지 않아 건너뛴 행 1개(4행 c) — ${DROP}입니다. 넣으려면 파일을 다시 분석해 그 행을 확인한 뒤 적용하세요.`); expect(said({ line: 4, name: 'c', what: [EDGE] })).toMatch(/행입니다\. 옮기려면 /);
    expect(said({ line: 4, name: 'c', what: [DROP, '다른 행'] }, { line: 5, name: 'd', what: [DROP] }, { line: 6, name: 'e' })).toContain(` — ${EDGE}이나 ${DROP}이나 다른 행입니다. 넣으려면 `); expect(said({ line: 4, name: 'c', gave: true })).toContain(' — 따로 확인해야 적용하는 행입니다. ');
  });
  it('덮은 · 지운 iDRAC 비밀번호 수 — 있을 때만 말한다(0 · 모름 · 옛 엣지는 빈 글) · 적용 결과와 엣지 배포 목록이 같은 글을 쓴다', () => {
    for (const x of [undefined, null, {}, { replaced: 0, dropped: 0 }, { replaced: null, dropped: null }, { replaced: 'x' }]) expect(T.idracLostText(x)).toBe('');
    expect(T.idracLostText({ replaced: 1234, dropped: 0 })).toBe(' · 일괄 변경으로 바꾼 iDRAC 비밀번호를 공통 계정의 값으로 바꿈 1,234');
    expect(T.idracLostText({ replaced: null, dropped: 2 })).toBe(' · 저장된 iDRAC 비밀번호를 지움 2(다시 넣을 때까지 수집하지 못합니다)');
    expect(T.idracLostText({ replaced: 1, dropped: 2 })).toMatch(/바꿈 1 · 저장된 .* 지움 2/);
    const src = fs.readFileSync(new URL('./BmOnboardPanel.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/idracLostText\(\{ replaced: a\.idracReplaced, dropped: a\.idracDropped \}\)/); expect(src).toMatch(/idracLostText\(a\.appliedIdrac\)/);
  });
});

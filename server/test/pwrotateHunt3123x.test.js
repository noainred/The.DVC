// v3.141 — 비밀번호 일괄 변경 점검 7회차 축 D: 장비(iDRAC · ESXi) · Windows 통로가 **실제 응답 꼴**에서 틀린 답을 내던 것.
//   D15 iDRAC — 계정 목록이 관리자 자원 아래에만 있는 펌웨어 · 한 칸이 503 · 새 값이 몇 초 뒤에 통하는 장비 · 정책이 아닌 400 · 202 · 되돌리기의 낡은 ETag
//   D16 ESXi — SOAP fault 종류(soapClient 의 err.fault)를 보지 않아 거절이 '결과 모름' 이 되고, 확인하느라 호스트에 틀린 로그인을 만들던 것
//   D18e Windows — 정책 거절 · 계정 잠김 오류 코드
//   ④ 통로 '열기' · '확인' 의 `sent` — 그 계정의 값을 실은 요청이 나갔는가(시도 예산이 읽는다)
// ⚠ 가짜 장비다(실기 아님). 응답 꼴의 근거: Redfish Base 메시지 등록부 · Dell 공개 스크립트(계정 경로 둘 · PATCH 뒤 3초) · vSphere API 의 fault 설명 · Windows 네트워크 관리 오류 코드 표.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeWinrm } from './_fakeWinrm.js';

const { createIdracChannel, BLOCK_AFTER } = await import('../src/pwrotate/chIdrac.js');
const { createEsxiChannel } = await import('../src/pwrotate/chEsxi.js');
const { createWinrmChannel } = await import('../src/pwrotate/chWinrm.js');
const { parseWinChange } = await import('../src/pwrotate/windows.js');
const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js');
const { REASONS } = await import('../src/pwrotate/classify.js');
const { VimSoapClient } = await import('../src/vcenter/soapClient.js');
const PT = await import('../src/security/peerTrust.js');

const pem = (n) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'rvI-tls', n));
const fpOf = (n) => new crypto.X509Certificate(pem(n)).fingerprint256;
const approve = (port, n = 'self-a.crt') => { const r = PT.approvePeer('tls', '127.0.0.1', port, fpOf(n), { by: 'test' }); assert.equal(r.ok, true, JSON.stringify(r)); };
const listen = (srv) => new Promise((r) => { srv.listen(0, '127.0.0.1', () => r(srv.address().port)); });
const shut = (srv) => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); });
/** 매달림 감지 — 시간 단언이 아니라, 신호로 풀려야 할 것이 풀리지 않으면 시험이 멈추지 않고 실패하게. */
const notHung = (p) => { let h; return Promise.race([p, new Promise((r) => { h = setTimeout(() => r('매달림'), 20_000); })]).finally(() => clearTimeout(h)); };

/* ═══ 가짜 iDRAC ═══ */

const SERVICE = '/redfish/v1/AccountService/Accounts';
const MANAGERS = '/redfish/v1/Managers/iDRAC.Embedded.1/Accounts';
const OLD = 'Old#1'; const NEW = 'New#Val1';
const MSG_401 = { error: { '@Message.ExtendedInfo': [{ Message: 'Unable to complete the operation because an invalid username and/or password is entered, and therefore authentication failed.', MessageId: 'IDRAC.2.8.SYS415' }] } };
const info = (Message, MessageId) => ({ error: { '@Message.ExtendedInfo': [{ Message, ...(MessageId ? { MessageId } : {}) }] } });
const connErr = (code, syscall) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`${syscall || ''} ${code}`), { code, ...(syscall ? { syscall } : {}) }) });

/**
 * 상태를 가진 가짜 장비. o:
 *  lists 계정 목록이 있는 길들 · managers Managers 목록의 링크(null 이면 404) · slots 칸 수 · names {칸:이름} · bad [503 을 주는 칸] · members 목록 응답의 링크를 통째로 바꿈
 *  patch(st, body, init) PATCH 답을 바꿈(undefined 면 보통대로) · delay 새 값이 통하기까지(ms) · noApply 받아들인 척 · strict If-Match 를 엄격히 봄
 */
function bmc(o = {}) {
  const lists = o.lists || [SERVICE, MANAGERS];
  const st = { pw: OLD, eff: OLD, etag: 1, log: [], reject: 0, patched: [] };
  const names = o.names || { 2: 'root', 3: 'monitor' };
  const res = (status, json, headers = {}, url) => ({ status, url, json: async () => { if (json === undefined) throw new Error('no body'); return json; }, headers: { get: (k) => headers[k.toLowerCase()] ?? null } });
  const _fetch = async (url, init) => {
    const u = new URL(url); const p = u.pathname; const key = `${init.method} ${p}`;
    const pw = Buffer.from(String(init.headers.Authorization).slice(6), 'base64').toString().replace(/^[^:]*:/, '');
    st.log.push(key);
    if (init.signal?.aborted) throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
    const over = o.on?.(key, st, init); if (over !== undefined) { if (over instanceof Error) throw over; return res(over.status, over.json, over.headers, over.url); }
    if (pw !== st.eff) { st.reject += 1; return res(401, MSG_401); }
    if (p === '/redfish/v1/Managers') return o.managers === null ? res(404, info('Unable to complete the operation because the resource URI is not found.', 'Base.1.8.ResourceMissingAtURI')) : res(200, { Members: (o.managers || ['/redfish/v1/Managers/iDRAC.Embedded.1']).map((x) => ({ '@odata.id': x })) });
    if (lists.includes(p)) return res(200, { Members: (o.members || Array.from({ length: o.slots || 16 }, (_, i) => `${p}/${i + 1}`)).map((x) => ({ '@odata.id': x })), ...(o.next ? { 'Members@odata.nextLink': `${p}?$skip=16` } : {}) });
    const base = lists.find((b) => p.startsWith(`${b}/`)); const n = base ? Number(p.slice(base.length + 1).replace(/\/$/, '')) : NaN;
    if (!Number.isInteger(n)) return res(404, info('Unable to complete the operation because the resource URI is not found.', 'Base.1.8.ResourceMissingAtURI'));
    if (init.method === 'GET') return (o.bad || []).includes(n) ? res(503, info('The service is temporarily unavailable.')) : res(200, { Id: String(n), UserName: names[n] || '', Enabled: !!names[n] }, { etag: `"e${st.etag}"` });
    // PATCH
    if (o.strict && init.headers['If-Match'] !== `"e${st.etag}"`) return res(412, info('The ETag supplied did not match the ETag required to change this resource.', 'Base.1.8.PreconditionFailed'));
    const body = JSON.parse(init.body); st.patched.push(p);
    const say = o.patch?.(st, body, init); const apply = () => { if (o.noApply) return; st.pw = body.Password; st.etag += 1; if (o.delay) setTimeout(() => { st.eff = body.Password; }, o.delay); else st.eff = body.Password; };
    if (say instanceof Error) { if (say.applied) apply(); throw say; }
    if (say && say.status >= 400) return res(say.status, say.json, say.headers, say.url);
    apply(); return res(say?.status || 200, info('The request completed successfully.', 'Base.1.8.Success'), {}, say?.url);
  };
  return { st, ch: createIdracChannel({ _fetch, settleMs: o.settleMs ?? 0 }) };
}
const HOST = '10.9.9.9';
const idracT = (over = {}) => ({ key: 'idrac:1', family: 'device', host: HOST, tries: [{ account: 'root', fp: 'fpfpfpfp1', value: OLD }], want: { extra: [] }, plan: { root: NEW }, opts: { revert: true }, ...over });
const run = (d, mode, over, hooks) => runTarget(d.ch, idracT(over), mode, hooks);
const count = (d, re) => d.st.log.filter((x) => re.test(x)).length;
const sessionOf = async (d, account = 'root', o = {}) => { const r = await d.ch.open(idracT(), account, OLD, o); assert.equal(r.login, 'ok', JSON.stringify(r)); return r.session; };

test('D15-1 iDRAC — 계정 목록이 관리자 자원 아래에만 있는 장비도 점검 · 변경 · 되돌리기를 그 길로 한다(수집기와 같은 두 길)', async () => {
  let d = bmc({ lists: [MANAGERS] });
  let r = await run(d, 'precheck');
  assert.deepEqual([r.state, r.reason], ['pending', ''], `예전에는 '접속 실패' 였다 — ${JSON.stringify(r)}`);
  r = await run(d, 'change');
  assert.deepEqual([r.state, d.st.pw, d.st.patched, d.st.reject], ['changed', NEW, [`${MANAGERS}/2`], 0]);
  // 관리자 이름은 장비가 돌려준 목록에서 — 목록이 없으면 알려진 이름으로
  const other = '/redfish/v1/Managers/BMC.Slot-1/Accounts';
  d = bmc({ lists: [other], managers: ['/redfish/v1/Managers/BMC.Slot-1'] }); r = await run(d, 'change');
  assert.deepEqual([r.state, d.st.patched], ['changed', [`${other}/2`]]);
  for (const managers of [null, ['/redfish/v1/Managers/iDRAC.Embedded.1/']]) { d = bmc({ lists: [MANAGERS], managers }); r = await run(d, 'change'); assert.deepEqual([r.state, d.st.patched], ['changed', [`${MANAGERS}/2`]]); }
  // 앞 길이 빈 목록(200)이어도 뒷길에서 찾는다 — 있는 계정을 '없음' 이라고 하지 않는다
  d = bmc({ lists: [MANAGERS], on: (k) => (k === `GET ${SERVICE}` ? { status: 200, json: { Members: [] } } : undefined) }); r = await run(d, 'change');
  assert.deepEqual([r.state, d.st.patched], ['changed', [`${MANAGERS}/2`]]);
  // 앞 길의 목록이 관리자 아래의 칸을 가리키는 장비(링크가 가리키는 칸에 보낸다)
  d = bmc({ members: [`${MANAGERS}/1`, `${MANAGERS}/2`] }); r = await run(d, 'change');
  assert.deepEqual([r.state, d.st.patched, count(d, /Managers$/)], ['changed', [`${MANAGERS}/2`], 0]);
  // 되돌리기도 같은 길
  d = bmc({ lists: [MANAGERS], noApply: true }); r = await run(d, 'change');
  assert.deepEqual([r.state, d.st.patched, d.st.eff], ['reverted', [`${MANAGERS}/2`, `${MANAGERS}/2`], OLD]);
  // 앞 길이 있는 장비는 예전처럼 요청 하나로 로그인을 확인한다 · 틀린 값의 거부는 한 번(다른 길로 더 두드리지 않는다)
  d = bmc(); assert.equal((await d.ch.validate(idracT(), 'root', OLD)).login, 'ok'); assert.equal(d.st.log.length, 1);
  for (const lists of [[SERVICE], [MANAGERS]]) { d = bmc({ lists }); assert.equal((await d.ch.validate(idracT(), 'root', 'nope')).login, 'reject'); assert.deepEqual([d.st.log.length, d.st.reject], [1, 1], lists[0]); }
  // 없는 주소에 인증보다 404 를 먼저 답하는 장비 — 틀린 값은 뒷길의 첫 401 에서 멈춘다(거부 한 번)
  d = bmc({ lists: [MANAGERS], on: (k) => (k === `GET ${SERVICE}` ? { status: 404, json: {} } : undefined) });
  assert.equal((await d.ch.validate(idracT(), 'root', 'nope')).login, 'reject'); assert.equal(d.st.reject, 1);
  // 앞 목록을 읽은(빈 목록 200) 뒤의 401 은 '값이 틀림' 이 아니다 — 맞는 값을 '거부된 값' 으로 남기지 않는다 · 뒷길을 못 읽었으면 '계정 없음' 이 아니다(404 면 그 길이 없는 것이라 없음)
  const empty = { status: 200, json: { Members: [] } };
  d = bmc({ on: (k) => (k === `GET ${SERVICE}` ? empty : { status: 401, json: {} }) }); assert.equal((await d.ch.validate(idracT(), 'root', OLD)).login, 'lockout'); assert.equal(d.st.log.length, 2);
  for (const [status, want] of [[503, null], [404, { root: 'missing' }]]) { d = bmc({ on: (k) => (k === `GET ${SERVICE}` ? empty : { status, json: {} }) }); const p = await (await sessionOf(d)).probe(['root']); assert.deepEqual(p && p.accounts, want, status); }
  // 권한 없음(403) · 두 길 다 없음 — 로그인 확인이 아니다
  d = bmc({ on: () => ({ status: 403, json: info('There are insufficient privileges', 'Base.1.8.InsufficientPrivilege') }) });
  assert.equal((await d.ch.validate(idracT(), 'root', OLD)).login, 'error'); assert.equal(d.st.log.length, 1);
  d = bmc({ lists: [] }); assert.equal((await d.ch.validate(idracT(), 'root', OLD)).login, 'error');
});

test('D15-2 iDRAC — 응답의 링크는 아는 꼴만 쓴다: 다른 호스트 · 다른 자원 · 위로 올라가는 경로에는 요청도 PATCH 도 보내지 않고, 그 칸은 "없음" 이 아니라 "못 읽음" 이다', async () => {
  const bad = ['https://10.0.0.66/redfish/v1/AccountService/Accounts/2', '//10.0.0.66/redfish/v1/AccountService/Accounts/2', '/redfish/v1/Systems/System.Embedded.1', `${SERVICE}/../../Systems/2`, `${SERVICE}/..`, `${SERVICE}/2?x=1`, `${SERVICE}/2/Actions/Reset`,
    `${SERVICE}/%32`, '/redfish/v1/SessionService/Sessions/2', '/redfish/v1/Managers/iDRAC.Embedded.1/../Accounts/2', '/redfish/v1/Managers/iDRAC.Embedded.1', null, 7];
  const d = bmc({ lists: [SERVICE], members: bad });
  let r = await run(d, 'precheck');
  assert.deepEqual([r.state, r.reason], ['unreachable', 'internal'], JSON.stringify(r));
  assert.deepEqual(d.st.log.filter((x) => ![`GET ${SERVICE}`, 'GET /redfish/v1/Managers', `GET ${MANAGERS}`].includes(x)), [], '목록 말고는 아무 자원도 부르지 않는다');
  assert.deepEqual(await (await sessionOf(d)).change({ account: 'root', newValue: NEW }), { ok: false, code: 'unknown-local' });
  assert.equal(count(d, /^PATCH/), 0);
  // 끝 빗금은 같은 자원이다
  const e = bmc({ lists: [SERVICE], members: [`${SERVICE}/1/`, `${SERVICE}/2/`] });
  r = await run(e, 'change'); assert.deepEqual([r.state, e.st.patched], ['changed', [`${SERVICE}/2/`]]);
  // 관리자 링크도 같다 — 모르는 꼴이면 알려진 이름으로
  const f = bmc({ lists: [MANAGERS], managers: ['https://10.0.0.66/redfish/v1/Managers/x', '/redfish/v1/Managers/..', '/redfish/v1/Managers/iDRAC.Embedded.1/../../Systems/1', '/redfish/v1/Systems/1'] });
  r = await run(f, 'change'); assert.deepEqual([r.state, f.st.patched], ['changed', [`${MANAGERS}/2`]]);
});

test('D15-3 iDRAC — 대상 계정을 찾았으면 나머지 칸의 오류는 결과를 바꾸지 않고, 못 찾았는데 못 읽은 칸이 있으면 "계정 없음" 이라고 하지 않는다', async () => {
  // 뒤 칸 503 — 예전에는 '닿지 못함 · 내부 오류'(변경은 '명령 오류')였다
  let d = bmc({ bad: [16] });
  let r = await run(d, 'precheck'); assert.deepEqual([r.state, r.reason], ['pending', '']);
  assert.equal(count(d, /Accounts\/\d+$/), 2, '찾으면 그만 읽는다');
  r = await run(d, 'change'); assert.deepEqual([r.state, d.st.pw], ['changed', NEW]);
  // 앞 칸 503 — 건너뛰고 찾는다
  d = bmc({ bad: [1] }); r = await run(d, 'change'); assert.deepEqual([r.state, d.st.pw], ['changed', NEW]);
  // 못 찾았고 못 읽은 칸이 있다 — 모름
  const lost = { names: { 3: 'monitor' }, bad: [2] };
  r = await run(bmc(lost), 'precheck'); assert.deepEqual([r.state, r.reason], ['unreachable', 'internal'], '통과시키지 않는다');
  let s = await sessionOf(bmc(lost)); assert.equal(await s.probe(['root']), null);
  assert.deepEqual(await s.change({ account: 'root', newValue: NEW }), { ok: false, code: 'unknown-local' });
  assert.deepEqual((await (await sessionOf(bmc({ bad: [16] }))).probe(['root', 'ghost'])).accounts, { root: 'local', ghost: 'unknown' });
  // 200 인데 이름을 읽지 못했다(깨진 본문) — 빈 칸이 아니라 못 읽은 칸이다
  for (const json of [undefined, {}, { UserName: null }]) assert.equal(await (await sessionOf(bmc({ on: (k) => (k === `GET ${SERVICE}/2` ? { status: 200, json } : undefined) }))).probe(['root']), null, JSON.stringify(json));
  // 다 읽었는데 없다 — 그때만 '없음'
  s = await sessionOf(bmc({ names: { 3: 'monitor' } }));
  assert.deepEqual((await s.probe(['root'])).accounts, { root: 'missing' });
  assert.deepEqual(await s.change({ account: 'root', newValue: NEW }), { ok: false, code: 'account-missing' });
  assert.deepEqual((await (await sessionOf(bmc())).probe(['root', 'ghost'])), { accounts: { root: 'local', ghost: 'missing' }, deviceAccounts: 2 });
  assert.deepEqual((await (await sessionOf(bmc())).probe(['root'])), { accounts: { root: 'local' }, deviceAccounts: null }, '다 읽지 않았으면 계정 수를 적지 않는다');
  // 읽은 목록이 전부가 아니다(상한 밖 · 다음 쪽) — '없음' 이 아니다
  assert.equal(await (await sessionOf(bmc({ slots: 40, names: { 40: 'root' } }))).probe(['root']), null);
  assert.equal(await (await sessionOf(bmc({ names: {}, next: true }))).probe(['root']), null);
  assert.deepEqual((await (await sessionOf(bmc({ slots: 32, names: { 32: 'root' } }))).probe(['root'])).accounts, { root: 'local' });
  // 칸을 읽다가 인증이 거부 · 차단됐거나 끊겼다 — 남은 칸마다 같은 실패를 쌓지 않는다
  for (const [say, rejects] of [[{ status: 401, json: MSG_401 }, 1], [{ status: 429, json: {} }, 0], [connErr('ECONNRESET', 'read'), 0]]) {
    const x = bmc({ names: { 9: 'root' }, on: (k, st) => { if (!/Accounts\/[3-9]/.test(k)) return undefined; if (say.status === 401) st.reject += 1; return say; } });
    const ss = await sessionOf(x); assert.equal(await ss.probe(['root']), null); const n = x.st.log.length;
    assert.deepEqual([count(x, /Accounts\/\d+$/), x.st.reject], [3, rejects]);
    assert.deepEqual(await ss.change({ account: 'root', newValue: NEW }), { ok: false, code: 'unknown-local' }); assert.equal(x.st.log.length, n, '다시 두드리지 않는다');
    // 마지막 칸에서 그랬어도 '다 읽었는데 없다' 가 아니다
    assert.equal(await (await sessionOf(bmc({ names: {}, on: (k) => (/Accounts\/16$/.test(k) ? say : undefined) }))).probe(['root']), null);
  }
  // 칸 읽기의 거부도 그 장비의 연속 거부에 센다(그 뒤의 401 을 '값이 틀림' 으로 적지 않게)
  d = bmc({ on: (k) => (/Accounts\/1$/.test(k) ? { status: 401, json: {} } : undefined) }); assert.equal(await (await sessionOf(d)).probe(['root']), null);
  for (let i = 1; i < BLOCK_AFTER; i++) assert.equal((await d.ch.validate(idracT(), 'root', `bad${i}`)).login, 'reject'); assert.equal((await d.ch.validate(idracT(), 'root', 'bad')).login, 'lockout');
});

test('D15-4 iDRAC — 새 값이 몇 초 뒤에 통하는 장비: 첫 확인 전에 기다린다(거부 0) · 답을 못 받은 변경도 같다 · 기다리기는 시한 신호에 곧바로 풀린다', async () => {
  let d = bmc({ delay: 20, settleMs: 120 });
  let r = await run(d, 'change');
  assert.deepEqual([r.state, d.st.reject, count(d, /^PATCH/)], ['changed', 0, 1], `예전에는 곧바로 확인해 거부 → '확인 필요' → 되돌리기였다 — ${JSON.stringify(r)}`);
  d = bmc({ delay: 20, settleMs: 120, patch: () => Object.assign(connErr('UND_ERR_SOCKET'), { applied: true }) });
  r = await run(d, 'change'); assert.deepEqual([r.state, d.st.reject], ['changed', 0]);
  d = bmc({ delay: 20, settleMs: 120, patch: () => ({ status: 202 }) });
  r = await run(d, 'change'); assert.deepEqual([r.state, d.st.reject], ['changed', 0], '202(접수)는 "변경 명령 오류(미변경)" 가 아니다');
  // 받아들이지 않은 것이 분명하면 기다리지 않는다 · 기다리는 중에 시한이 오면 곧바로 끝나고 '보냄 · 결과 모름' 이다(새 값 로그인을 새로 넣지 않는다)
  d = bmc({ settleMs: 40_000, patch: () => ({ status: 409, json: {} }) });
  r = await notHung(run(d, 'change')); assert.deepEqual([r.state, r.reason], ['failed', 'change-error']);
  d = bmc({ settleMs: 40_000 }); const ac = new AbortController(); setTimeout(() => ac.abort(), 30);
  r = await notHung(run(d, 'change', {}, { signal: ac.signal }));
  assert.deepEqual([r.state, r.sentAccounts, d.st.log.at(-1)], ['sent', ['root'], `PATCH ${SERVICE}/2`], JSON.stringify(r));
  // 기본값은 Dell 공개 스크립트가 쉬는 만큼이다
  const src = fs.readFileSync(new URL('../src/pwrotate/chIdrac.js', import.meta.url), 'utf8');
  assert.match(src, /const SETTLE_MS = 3_000;/); assert.match(src, /settleMs = SETTLE_MS/);
});

test('D15-5 iDRAC — 400 은 장비가 정책이라고 말할 때만 "정책 거절" 이다(문구 · MessageId) · 그 밖의 400 은 변경 명령 오류', async () => {
  const codeOf = async (say) => (await sessionOf(bmc({ patch: () => say }))).change({ account: 'root', newValue: NEW });
  for (const json of [
    info('The value entered for the property Password is too long.'), info('Unable to set the password: the length is not valid.'), info('', 'Base.1.21.PasswordIncorrectLength'),
    info('The password provided for this account does not meet the password length requirements of the service.', 'Base.1.21.PasswordIncorrectLength'),
    info('요청을 처리하지 못했습니다', 'Base.1.21.0.PasswordComplexityNotMet'), info('', 'Base.1.21.PasswordReuseTooRecent'), info('', 'Base.1.16.StringValueTooLong'), info('', 'Base.1.16.StringValueTooShort'),
    info("The value 'x' for the property Password is not a format that the property can accept.", 'Base.1.8.PropertyValueFormatError'), info('', 'Base.1.8.PropertyValueNotInList'), info('', 'Base.1.8.PropertyValueError'), info('', 'Base.1.8.PropertyValueIncorrect'),
    info('The new password cannot be the same as a previously used password.'), info('The password does not meet the password policy.'), info('Password strength score is lower than the minimum.'),
    { error: { code: 'Base.1.8.GeneralError', message: 'The password is too weak' } }, { 'Password@Message.ExtendedInfo': [{ MessageId: 'Base.1.8.PropertyValueFormatError' }] }, { '@Message.ExtendedInfo': [{ Message: 'The password is too short.' }] },
    info('', 'Base.1.8.PropertyValueOutOfRange'), info('The password was changed too recently.'),
    { error: { '@Message.ExtendedInfo': [{ Message: 'A general error has occurred.', MessageId: 'Base.1.8.GeneralError' }, { Message: 'Password does not meet complexity rules.' }] } },
  ]) assert.deepEqual(await codeOf({ status: 400, json }), { ok: false, code: 'policy-reject' }, JSON.stringify(json));
  for (const json of [
    info('Unable to complete the operation because another operation is in progress.'), info('The request body submitted was malformed JSON and could not be parsed by the receiving service.', 'Base.1.8.MalformedJSON'),
    info("The property 'Password' is a read-only property and cannot be assigned a value.", 'Base.1.8.PropertyNotWritable'), info('A general error has occurred.', 'Base.1.8.GeneralError'), info('The request body is too long.'), info('The property UserName is not permitted by policy.'),
    info('', 'Base.1.8.PropertyValueErrorX'), info('The password provided for this account must be changed before access is granted.', 'Base.1.8.PasswordChangeRequired'), MSG_401, {}, undefined, null, [], 'text', { error: 'x' },
  ]) assert.deepEqual(await codeOf({ status: 400, json }), { ok: false, code: 'change-error' }, JSON.stringify(json));
});

test('D15-6 iDRAC — 변경 응답의 사유: 거절이 분명한 것만 미변경 · 5xx 와 옮겨 간 응답은 결과 모름 · 연결조차 못 했거나 시한이 먼저 지났으면 보내지 않은 것이다', async () => {
  const say = async (x, o = {}) => { const d = bmc({ patch: () => x, ...o }); const s = await sessionOf(d); return { d, r: await s.change({ account: 'root', newValue: NEW }) }; };
  assert.deepEqual((await say({ status: 403, json: info('There are insufficient privileges for the account', 'Base.1.8.InsufficientPrivilege') })).r, { ok: false, code: 'not-admin' }, '값의 거부(인증 거부)가 아니라 권한이다');
  assert.deepEqual((await say({ status: 403, json: info('Unable to complete the operation because the system is in lockdown mode.') })).r, { ok: false, code: 'change-error' });
  assert.deepEqual((await say({ status: 403, json: info('Too many failed logins') })).r, { ok: false, code: 'lockout' });
  assert.deepEqual((await say({ status: 429, json: {} })).r, { ok: false, code: 'lockout' });
  for (const status of [404, 405, 409, 412, 422, 428]) assert.deepEqual((await say({ status, json: {} })).r, { ok: false, code: 'change-error' }, status);
  for (const status of [500, 502, 503, 504]) assert.deepEqual((await say({ status, json: {}, headers: { 'retry-after': '30' } })).r, { ok: false, unknown: true }, status);
  // PATCH 의 401 — 미변경이고, 그 장비의 연속 거부에도 센다
  { const { d, r } = await say({ status: 401, json: {} }); assert.deepEqual(r, { ok: false, code: 'auth-reject' });
    for (let i = 1; i < BLOCK_AFTER; i++) assert.equal((await d.ch.validate(idracT(), 'root', `bad${i}`)).login, 'reject');
    assert.equal((await d.ch.validate(idracT(), 'root', 'bad')).login, 'lockout', 'PATCH 의 거부도 연속 횟수에 들어간다'); }
  // 같은 상대의 리다이렉트를 따라간 답 — 301 · 302 는 조회(GET)로 바뀌어 나가므로 200 이 '바꿨다' 는 뜻이 아니다
  assert.deepEqual((await say({ status: 200, url: `https://${HOST}${SERVICE}/2/` })).r, { ok: false, unknown: true });
  assert.deepEqual((await say({ status: 200, url: `https://${HOST}${SERVICE}/2` })).r, { ok: true });
  assert.deepEqual((await say({ status: 204 })).r, { ok: true });
  // 조회가 옮겨 간 자리(끝 빗금)로 PATCH 를 보낸다 — 아는 꼴일 때만
  { const d = bmc({ on: (k) => (k === `GET ${SERVICE}/2` ? { status: 200, json: { UserName: 'root' }, url: `https://${HOST}${SERVICE}/2/` } : undefined) }); const s = await sessionOf(d); assert.deepEqual(await s.change({ account: 'root', newValue: NEW }), { ok: true }); assert.deepEqual(d.st.patched, [`${SERVICE}/2/`]); }
  { const d = bmc({ on: (k) => (k === `GET ${SERVICE}/2` ? { status: 200, json: { UserName: 'root' }, url: `https://${HOST}/redfish/v1/Systems/1` } : undefined) }); const s = await sessionOf(d); await s.change({ account: 'root', newValue: NEW }); assert.deepEqual(d.st.patched, [`${SERVICE}/2`]); }
  { const px = `/px${SERVICE}`; const d = bmc({ lists: [px], members: [`${SERVICE}/2`], on: (k) => (k === `GET ${px}/2` ? { status: 200, json: { UserName: 'root' }, url: `https://${HOST}${px}/2/` } : undefined) });
    const s = (await d.ch.open(idracT({ host: `https://${HOST}/px` }), 'root', OLD)).session; assert.deepEqual(await s.change({ account: 'root', newValue: NEW }), { ok: true }); assert.deepEqual(d.st.patched, [`${px}/2/`], '주소의 앞 경로가 두 번 붙지 않는다'); }
  // 연결조차 못 했다 — 새 값을 실은 요청이 나가지 않았다: 미변경 · 확인 로그인도 하지 않는다
  { const d = bmc({ on: (k) => (/^PATCH/.test(k) ? connErr('ECONNREFUSED', 'connect') : undefined) }); const r = await run(d, 'change'); assert.deepEqual([r.state, r.reason, d.st.log.at(-1)], ['failed', 'network', `PATCH ${SERVICE}/2`]); }
  assert.deepEqual((await say(connErr('ERR_TLS_PEER_UNTRUSTED'))).r, { ok: false, code: 'hostkey' });
  assert.deepEqual((await say(connErr('ECONNRESET', 'read'))).r, { ok: false, unknown: true });
  // 시한이 먼저 지났다 — 보내지 않는다('결과 모름' 이 아니다)
  { const d = bmc(); const ac = new AbortController(); const s = await sessionOf(d, 'root', { signal: ac.signal }); await s.probe(['root']); ac.abort();
    await assert.rejects(s.change({ account: 'root', newValue: NEW }), (e) => e.notStarted === true); assert.equal(count(d, /^PATCH/), 0); }
  for (const at of [/Accounts\/2$/, /Accounts\/1$/]) { const ac = new AbortController(); const d = bmc({ on: (k) => { if (at.test(k)) ac.abort(); return undefined; } }); const s = await sessionOf(d, 'root', { signal: ac.signal });
    await assert.rejects(s.change({ account: 'root', newValue: NEW }), (e) => e.notStarted === true); assert.equal(count(d, /^PATCH/), 0, '칸을 찾다가 시한이 지났다'); }
});

test('D15-7 iDRAC — 되돌리기는 새 ETag 로 보낸다(If-Match 를 엄격히 보는 장비에서 412 로 실패하던 것) · 옛 값이 이미 막혔으면 PATCH 로 거부를 하나 더 만들지 않는다', async () => {
  let d = bmc({ strict: true, patch: (st) => { st.etag += 1; } , noApply: true });
  let r = await run(d, 'change');
  assert.deepEqual([r.state, count(d, /^PATCH/), d.st.reject], ['reverted', 2, 1], JSON.stringify(r));
  // 처음 변경은 예전처럼 한 번 읽은 ETag 로(요청을 늘리지 않는다)
  d = bmc({ strict: true }); r = await run(d, 'change'); assert.deepEqual([r.state, count(d, new RegExp(`^GET ${SERVICE}/2$`))], ['changed', 1]);
  // 장비가 실제로는 새 값을 쓰는데 확인만 거부된 경우 — 옛 값 조회가 401 이면 거기서 멈춘다
  d = bmc({ on: (k, st, init) => (k === `GET ${SERVICE}` && Buffer.from(init.headers.Authorization.slice(6), 'base64').toString().endsWith(NEW) ? { status: 401, json: {} } : undefined) });
  r = await run(d, 'change'); assert.deepEqual([r.state, count(d, /^PATCH/), d.st.reject], ['check', 1, 1], JSON.stringify(r));
  // 다시 읽지 못했으면(503) 낡은 ETag 를 싣지 않는다
  let n = 0; const seen = [];
  d = bmc({ noApply: true, patch: (st, b, init) => { seen.push(init.headers['If-Match']); }, on: (k) => (k === `GET ${SERVICE}/2` && (n += 1) > 1 ? { status: 503, json: {} } : undefined) });
  r = await run(d, 'change'); assert.deepEqual([r.state, seen], ['reverted', ['"e1"', undefined]]);
  // 그 조회가 차단 · 끊김이면 옛 값을 보내지 않는다
  for (const [say, code] of [[{ status: 429, json: {} }, 'lockout'], [connErr('ECONNRESET', 'read'), 'network'], [{ status: 401, json: {} }, 'auth-reject']]) {
    let g = 0; d = bmc({ on: (k) => (k === `GET ${SERVICE}/2` && (g += 1) > 1 ? say : undefined) }); const s = await sessionOf(d);
    assert.deepEqual(await s.change({ account: 'root', newValue: NEW }), { ok: true }); assert.deepEqual(await s.change({ account: 'root', newValue: OLD }), { ok: false, code }); assert.equal(count(d, /^PATCH/), 1, code);
    if (code === 'auth-reject') { for (let i = 1; i < BLOCK_AFTER; i++) assert.equal((await d.ch.validate(idracT(), 'root', `bad${i}`)).login, 'reject'); assert.equal((await d.ch.validate(idracT(), 'root', 'bad')).login, 'lockout'); }
  }
  // 로그인 계정의 값이 바뀐 뒤(rekey) — 새 값으로, 칸을 다시 읽는다
  d = bmc({ strict: true, bad: [1] }); const s = await sessionOf(d); assert.deepEqual(await s.change({ account: 'root', newValue: NEW }), { ok: true });
  s.rekey(NEW); assert.deepEqual((await s.probe(['root', 'ghost'])).accounts, { root: 'local', ghost: 'unknown' }); assert.deepEqual(await s.change({ account: 'monitor', newValue: 'Mon#2' }), { ok: true });
  assert.deepEqual([d.st.reject, d.st.patched], [0, [`${SERVICE}/2`, `${SERVICE}/3`]]);
});

/* ═══ 가짜 vCenter(SOAP · 진짜 VimSoapClient 가 붙는다) ═══ */

const soapEnv = (b) => `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>${b}</soapenv:Body></soapenv:Envelope>`;
const soapFault = (type, msg) => soapEnv(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${msg}</faultstring>${type ? `<detail><${type}Fault xmlns="urn:vim25" xsi:type="${type}"></${type}Fault></detail>` : ''}</soapenv:Fault>`);
const PRIV = 'Host.Local.ManageUserGroups';
const esxT = { key: 'esxi:1', family: 'device', vcenterId: 'vc-t', moref: 'host-1', host: '127.0.0.1', tries: [{ account: 'root', fp: '-', value: '' }], want: { extra: [] }, plan: { root: NEW }, opts: { revert: true } };
const roleXml = (id, privs) => `<AuthorizationRole xsi:type="AuthorizationRole"><roleId>${id}</roleId><system>${Number(id) < 0}</system><name>r${id}</name><info><label>역할 ${id}</label><summary>${PRIV} 를 말하는 설명</summary></info>${privs.map((p) => `<privilege>${p}</privilege>`).join('')}</AuthorizationRole>`;
/** o: fault [종류, 문구] · plain SOAP 이 아닌 5xx 본문 · role 이 세션이 그 호스트에 가진 역할 번호들(null 이면 못 읽음) · roles {번호: [권한]}(null 이면 조회 실패) */
async function vcenter(t, o = {}) {
  const st = { ops: [], roleReads: 0, hostLogins: 0, hostRejects: 0, pw: OLD };
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
      const op = /<soapenv:Body><(\w+)/.exec(b)?.[1] || '?'; st.ops.push(op);
      const send = (code, x) => { res.writeHead(code, { 'content-type': 'text/xml' }); res.end(x); };
      if (op === 'RetrieveServiceContent') return send(200, soapEnv('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><sessionManager type="SessionManager">SessionManager</sessionManager><authorizationManager type="AuthorizationManager">AuthorizationManager</authorizationManager><about><version>8.0.2</version></about></returnval></RetrieveServiceContentResponse>'));
      if (op === 'Login') return send(200, soapEnv('<LoginResponse xmlns="urn:vim25"><returnval><key>k</key></returnval></LoginResponse>'));
      if (op === 'RetrieveProperties' && b.includes('<type>AuthorizationManager</type>')) {
        st.roleReads += 1; if (o.roles === null) return send(500, soapFault('NoPermission', 'Permission to perform this operation was denied.'));
        return send(200, soapEnv(`<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="AuthorizationManager">AuthorizationManager</obj><propSet><name>roleList</name><val xsi:type="ArrayOfAuthorizationRole">${Object.entries(o.roles || {}).map(([id, p]) => roleXml(id, p)).join('')}</val></propSet></returnval></RetrievePropertiesResponse>`));
      }
      if (op === 'RetrieveProperties') {
        const eff = !b.includes('<pathSet>effectiveRole</pathSet>') ? '' : o.role === null ? '<missingSet><path>effectiveRole</path><fault><fault xsi:type="NoPermission"></fault></fault></missingSet>'
          : `<propSet><name>effectiveRole</name><val xsi:type="ArrayOfInt">${(o.role || [-1]).map((r) => `<int xsi:type="xsd:int">${r}</int>`).join('')}</val></propSet>`;
        return send(200, soapEnv(`<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="HostSystem">host-1</obj><propSet><name>configManager.accountManager</name><val type="HostLocalAccountManager" xsi:type="ManagedObjectReference">localaccountmanager-1</val></propSet><propSet><name>runtime.connectionState</name><val xsi:type="HostSystemConnectionState">connected</val></propSet>${eff}</returnval></RetrievePropertiesResponse>`));
      }
      if (op !== 'UpdateUser') return send(500, soapFault('NotSupported', 'The operation is not supported on the object.'));
      if (o.plain) return send(502, o.plain);
      if (o.fault) return send(500, soapFault(...o.fault));
      st.pw = /<password>([^<]*)<\/password>/.exec(b)[1]; return send(200, soapEnv('<UpdateUserResponse xmlns="urn:vim25"/>'));
    });
  });
  const port = await listen(srv); t.after(() => shut(srv));
  const clientFor = async (_id, signal) => { const c = new VimSoapClient({ id: 'vc-t', host: `http://127.0.0.1:${port}`, username: 'svc', password: 'x' }, { signal }); await c.login(); return { c }; };
  const directLogin = async (_t, _a, password) => { st.hostLogins += 1; if (password !== st.pw) { st.hostRejects += 1; throw Object.assign(new Error('vCenter 인증 실패(InvalidLogin)'), { authFailed: true }); } };
  return { st, ch: createEsxiChannel({ clientFor, directLogin }) };
}
/** 서버 없이 통로만 볼 때 — callRaw 를 바꿔 끼운다. */
const esx = (o = {}) => ({ ch: createEsxiChannel({ clientFor: async () => ({ c: { sc: {}, retrieveObjectProps: async () => [{ props: { 'configManager.accountManager': 'localaccountmanager-1', 'runtime.connectionState': 'connected' } }], callRaw: o.callRaw || (async () => '') } }), directLogin: o.directLogin }) });

test('D16-1 ESXi — 거절의 종류는 SOAP fault 로 가른다(진짜 VimSoapClient): 미변경이 분명한 것은 그 사유로 끝나고, 호스트에 틀린 로그인을 만들지 않는다', async (t) => {
  for (const [fault, reason] of [
    [['SystemError', 'A general system error occurred: passwd: Authentication token manipulation error'], 'policy-reject'],
    [['SystemError', 'A general system error occurred: passwd: password unchanged'], 'policy-reject'], [['SystemError', 'A general system error occurred: Authentication token manipulation error'], 'policy-reject'],
    [['InvalidArgument', 'A specified parameter was not correct: '], 'policy-reject'],
    [['SystemError', 'A general system error occurred: Weak password: not enough different characters or classes for this length.'], 'policy-reject'],
    [['SystemError', 'A general system error occurred: Password has already been used. Choose another.'], 'policy-reject'],
    [['NoPermission', 'Permission to perform this operation was denied.'], 'vc-permission'],
    [['UserNotFound', "The user or group named 'root' does not exist."], 'account-missing'],
    [['NotAuthenticated', 'The session is not authenticated.'], 'vc-login'],
    [['NotSupported', 'The operation is not supported on the object.'], 'change-error'], [['InvalidRequest', ''], 'change-error'], [['MethodNotFound', ''], 'change-error'],
    [['ManagedObjectNotFound', "The object 'vim.host.LocalAccountManager:x' has already been deleted or has not been completely created"], 'change-error'], [['AlreadyExists', "The specified key, name, or identifier 'root' already exists."], 'change-error'],
  ]) {
    const v = await vcenter(t, { fault });
    const r = await runTarget(v.ch, esxT, 'change');
    assert.deepEqual([r.state, r.reason, v.st.hostLogins], ['failed', reason, 0], `${fault[0]} — 예전에는 '결과 모름' 이 되어 새 값을 호스트에 넣어 거부를 만들었다: ${JSON.stringify(r)}`);
    assert.ok(REASONS[reason]);
  }
  const v = await vcenter(t); const r = await runTarget(v.ch, esxT, 'change');
  assert.deepEqual([r.state, v.st.pw, v.st.hostLogins, v.st.hostRejects], ['changed', NEW, 1, 0]);
});

test('D16-2 ESXi — 미변경이라고 단정할 수 없는 오류는 그대로 결과 모름이다(문구에 password 가 있어도) · 연결조차 못 했으면 미변경', async (t) => {
  const change = async (o) => { const v = await vcenter(t, o); const s = (await v.ch.open(esxT, 'root', '')).session; return s.change({ account: 'root', newValue: NEW }); };
  for (const o of [
    { fault: ['SystemError', 'A general system error occurred: Unable to verify the saved password in the configuration store'] }, { fault: ['HostCommunication', 'Unable to communicate with the remote host, since it is disconnected.'] },
    { fault: ['HostNotConnected', 'Unable to communicate with the remote host, since it is disconnected.'] }, { fault: ['RequestCanceled', 'The task was canceled by a user.'] },
    { fault: ['SystemError', 'A general system error occurred: passwd: Timed out waiting for the host'] }, { fault: ['', 'complex quality password'] }, { plain: '<html>502 Bad Gateway — password</html>' },
  ]) assert.deepEqual(await change(o), { ok: false, unknown: true }, JSON.stringify(o));
  const via = async (e) => (await esx({ callRaw: async () => { throw e; } }).ch.open(esxT, 'root', '')).session.change({ account: 'root', newValue: NEW });
  assert.deepEqual(await via(connErr('ECONNREFUSED', 'connect')), { ok: false, code: 'network' });
  assert.deepEqual(await via(connErr('ERR_TLS_PEER_UNTRUSTED')), { ok: false, code: 'hostkey' });
  assert.deepEqual(await via(connErr('ECONNRESET', 'read')), { ok: false, unknown: true });
  // fault 종류가 문구보다 먼저다(문구에 다른 낱말이 섞여도)
  assert.deepEqual(await via(Object.assign(new Error('SOAP 500: Permission denied — weak password'), { fault: 'NoPermission' })), { ok: false, code: 'vc-permission' });
});

test('D16-3 ESXi — 새 값 확인(호스트 직접 로그인): 인증서를 승인하지 않은 호스트는 "접속 실패" 가 아니라 "장비 인증서" 다 · 거부는 거부', async (t) => {
  PT.setPeerPolicy('tls', 'enforce'); let seen = 0;
  const srv = https.createServer({ key: pem('self-a.key'), cert: pem('self-a.crt') }, (req, res) => { seen += 1; req.resume(); req.on('end', () => { res.writeHead(500, { 'content-type': 'text/xml' }); res.end(soapFault('InvalidLogin', 'Cannot complete login due to an incorrect user name or password.')); }); });
  const port = await listen(srv); t.after(() => shut(srv));
  const directLogin = async (_t, account, password, signal) => { const c = new VimSoapClient({ id: 'esxi-direct', host: `https://127.0.0.1:${port}`, username: account, password, timeoutMs: 20_000 }, { signal }); await c.login(); };
  const { ch } = esx({ directLogin });
  assert.deepEqual(await ch.validate(esxT, 'root', NEW), { login: 'hostkey', sent: false }); assert.equal(seen, 0);
  const r = await runTarget(ch, esxT, 'change'); assert.deepEqual([r.state, r.reason], ['verify-pending', 'hostkey']);
  approve(port); assert.equal((await ch.validate(esxT, 'root', NEW)).login, 'reject');
});

test('D16-4 ESXi — 점검이 그 호스트의 로컬 계정을 관리할 권한(Host.Local.ManageUserGroups)을 읽는다: 역할 목록 조회는 vCenter 마다 한 번 · 못 읽으면 단정하지 않는다', async (t) => {
  const role = async (o) => { const v = await vcenter(t, o); const s = (await v.ch.open(esxT, 'root', '')).session; const p = await s.probe(['root']); assert.deepEqual(p.accounts, { root: 'local' }); return [p.isAdmin, v.st.roleReads]; };
  assert.deepEqual(await role({ role: [-1] }), [true, 0], '관리자 역할은 목록을 읽지 않는다');
  assert.deepEqual(await role({ role: [7], roles: { 7: ['System.View', PRIV] } }), [true, 1]);
  assert.deepEqual(await role({ role: [7, 8], roles: { 7: ['System.View'], 8: [PRIV], 9: [] } }), [true, 1]);
  assert.deepEqual(await role({ role: [-2], roles: { '-2': ['System.Anonymous', 'System.Read', 'System.View'], 9: [PRIV] } }), [false, 1], '다른 역할의 권한 · 설명 문구는 근거가 아니다');
  assert.deepEqual(await role({ role: [7], roles: { 7: [`${PRIV}.X`, 'Host.Local'] } }), [false, 1]);
  assert.deepEqual(await role({ role: [7, 8], roles: { 7: ['System.View'] } }), [null, 1], '목록에 없는 역할이 섞였다');
  assert.deepEqual(await role({ role: [7], roles: { 7: [] } }), [null, 1], '권한 칸이 하나도 안 보이는 역할 — 응답 꼴을 못 읽은 것일 수 있다');
  assert.deepEqual(await role({ role: [7], roles: null }), [null, 1]); assert.deepEqual(await role({ role: null }), [null, 0]); assert.deepEqual(await role({ role: [] }), [null, 0]);
  // 권한 관리자를 알려 주지 않는 서비스 — 묻지 않는다(점검은 그대로 된다)
  { const asked = []; const c = { sc: {}, retrieveObjectProps: async (type) => { asked.push(type); return [{ props: { 'configManager.accountManager': 'm-1', 'runtime.connectionState': 'connected', effectiveRole: '<int>7</int>' } }]; } };
    const p = await (await createEsxiChannel({ clientFor: async () => ({ c }) }).open(esxT, 'root', '')).session.probe(['root']); assert.deepEqual([p, asked], [{ accounts: { root: 'local' }, isAdmin: null }, ['HostSystem']]); }
  // 묶음(통로) 하나에서 vCenter 마다 한 번 — 실패한 조회는 기억하지 않는다
  let v = await vcenter(t, { role: [7], roles: { 7: ['System.View'] } });
  for (const n of [1, 2, 3]) assert.equal((await (await v.ch.open({ ...esxT, moref: `host-${n}` }, 'root', '')).session.probe(['root'])).isAdmin, false);
  assert.equal(v.st.roleReads, 1); await (await v.ch.open({ ...esxT, vcenterId: 'vc-2' }, 'root', '')).session.probe(['root']); assert.equal(v.st.roleReads, 2);
  v = await vcenter(t, { role: [7], roles: null });
  for (const n of [1, 2]) await (await v.ch.open({ ...esxT, moref: `host-${n}` }, 'root', '')).session.probe(['root']);
  assert.equal(v.st.roleReads, 2);
  v = await vcenter(t); assert.equal((await runTarget(v.ch, esxT, 'precheck')).state, 'pending');
});

/* ═══ D18e Windows 오류 코드 ═══ */

test('D18e Windows — 변경 오류 코드의 사유: 정책(짧음 · 최소 사용 기간 · 이력 · 형식 · 복잡도 · 필터) · 계정 잠김 · 계정 없음 · 이전 값 틀림', () => {
  const out = (hr) => parseWinChange(`PWR change=fail\r\nPWR hresult=${hr}\r\nPWR end\r\n`);
  for (const [code, list] of Object.entries({
    'policy-reject': ['800708C5', '800708C6', '800708C4', '8007052D', '8007052C', '80070A8F', '80070A90', '80070A91'],
    lockout: ['80070775', '80070A8E'], 'account-missing': ['800708AD', '80070525'], 'auth-reject': ['80070056', '8007052B'],
    'change-error': ['800708C3', '80131501', '80070032'],
  })) { assert.ok(REASONS[code]); for (const hr of list) assert.deepEqual(out(hr), { ok: false, code }, `${hr} — ${code}`); }
  assert.deepEqual(out('80070005'), { ok: false, code: 'change-error', denied: true });
  assert.deepEqual(parseWinChange('PWR change=fail\r\nPWR input=missing\r\nPWR hresult=800708C5\r\n'), { ok: false, code: 'input-missing' });
  assert.deepEqual(parseWinChange('PWR change=ok\r\nPWR end\r\n'), { ok: true }); assert.deepEqual(parseWinChange('PWR hresult=800708C6\r\n'), { ok: false, unknown: true });
});

/* ═══ ④ sent — 그 계정의 값을 실은 요청이 나갔는가 ═══ */

const pick = ({ login, sent }) => (sent === undefined ? [login] : [login, sent]);

test('④-1 sent · iDRAC — 진짜 HTTPS: 미승인 인증서 · 연결 거절은 "보내지 않음"(인증서는 사유도 다르다) · 답을 받았으면 "보냄" · 값을 받고 끊는 장비의 시도도 센다', async (t) => {
  PT.setPeerPolicy('tls', 'enforce');
  let seen = 0; let mode = 'ok';
  const srv = https.createServer({ key: pem('self-a.key'), cert: pem('self-a.crt') }, (req, res) => {
    seen += 1; if (mode === 'drop') { req.socket.destroy(); return; }
    if (req.headers.authorization !== `Basic ${Buffer.from(`root:${OLD}`).toString('base64')}`) { res.writeHead(401); res.end('{}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ Members: [{ '@odata.id': `${SERVICE}/2` }], UserName: 'root' }));
  });
  const port = await listen(srv); t.after(() => shut(srv));
  const ch = createIdracChannel({ settleMs: 0 }); const at = (p) => ({ key: 'idrac:1', host: `https://127.0.0.1:${p}` });
  assert.deepEqual(pick(await ch.open(at(port), 'root', OLD)), ['hostkey', false], "예전에는 '접속 실패' 였다 — 할 일은 장비 인증서 승인이다"); assert.equal(seen, 0, '요청이 나가지 않았다');
  assert.deepEqual(pick(await ch.validate(at(port), 'root', NEW)), ['hostkey', false]);
  approve(port);
  assert.deepEqual(pick(await ch.open(at(port), 'root', OLD)), ['ok', true]); assert.deepEqual(pick(await ch.open(at(port), 'root', 'nope')), ['reject', true]);
  // 요청을 받고 답 없이 끊는 장비 — 낱말은 '접속 실패' 지만 값은 나갔다. 세지 않으면 점검할 때마다 같은 후보를 다시 넣는다(장비는 그때마다 실패로 셌을 수 있다)
  const turn = async (p) => { const r = await runTarget(ch, idracT({ host: `https://127.0.0.1:${p}` }), 'precheck'); return [r.state, r.reason, r.attempts.map((a) => a.result)]; };
  mode = 'drop'; assert.deepEqual(pick(await ch.open(at(port), 'root', OLD)), ['unreachable', true]); assert.deepEqual(await turn(port), ['unreachable', 'network', ['lost']]);
  const dead = https.createServer(); const deadPort = await listen(dead); await shut(dead);
  assert.deepEqual(pick(await ch.open(at(deadPort), 'root', OLD)), ['unreachable', false]); assert.deepEqual(await turn(deadPort), ['unreachable', 'network', []], '연결조차 못 한 것은 시도가 아니다');
  // TLS 협상이 끝나기 전에 끝났다 — 요청은 협상 뒤에야 나간다: 접속을 받자마자 끊는 장비(웹 서비스가 다시 뜨는 중) · 인사만 받고 끊음 · 평문 포트 · 협상 거절 경고(handshake_failure · protocol_version)
  for (const [name, on] of [['바로 끊음', (x) => x.end()], ['인사 뒤 끊음', (x) => x.once('data', () => x.end())], ['평문 포트', (x) => x.once('data', () => x.end('HTTP/1.1 400 Bad Request\r\n\r\n'))],
    ['협상 거절', (x) => x.once('data', () => x.end(Buffer.from([0x15, 3, 1, 0, 2, 2, 40])))], ['판본 거절', (x) => x.once('data', () => x.end(Buffer.from([0x15, 3, 1, 0, 2, 2, 70])))]]) {
    const raw = net.createServer((x) => { x.on('error', () => {}); x.resume(); on(x); }); const p = await listen(raw); t.after(() => shut(raw));
    assert.deepEqual(pick(await ch.open(at(p), 'root', OLD)), ['unreachable', false], name); assert.deepEqual(await turn(p), ['unreachable', 'network', []], name);
  }
});

test('④-2 sent · iDRAC — 응답 꼴마다: 형식 오류 · 평문 주소는 보내지 않음 · 앞 요청에 답이 온 뒤의 실패는 "보내지 않음" 이 아니다', async () => {
  const open = async (o, over = {}, account = 'root', signal) => pick(await bmc(o).ch.open({ ...idracT(), ...over }, account, OLD, { signal }));
  assert.deepEqual(await open({}), ['ok', true]);
  assert.deepEqual(await open({}, { host: 'http://10.9.9.9' }), ['error', false]); assert.deepEqual(await open({}, { host: '' }), ['error', false]); assert.deepEqual(await open({}, {}, 'a b'), ['error', false]);
  assert.deepEqual(await open({ on: () => ({ status: 401, json: {} }) }), ['reject', true]); assert.deepEqual(await open({ on: () => ({ status: 429, json: {} }) }), ['lockout', true]); assert.deepEqual(await open({ lists: [] }), ['error', true]);
  for (const [code, sys] of [['ECONNREFUSED', 'connect'], ['ECONNREFUSED'], ['EHOSTUNREACH', 'connect'], ['ENETUNREACH', 'connect'], ['ETIMEDOUT', 'connect'], ['ENOTFOUND', 'getaddrinfo'], ['EAI_AGAIN', 'getaddrinfo'], ['ENOTFOUND'], ['EAI_AGAIN'], ['EAI_FAIL', 'getaddrinfo'], ['UND_ERR_CONNECT_TIMEOUT'], ['ESSRFBLOCKED'], ['ERR_SSL_UNSUPPORTED_PROTOCOL']]) assert.deepEqual((await open({ on: () => connErr(code, sys) }))[1], false, code);
  for (const [code, sys] of [['ECONNRESET', 'read'], ['EHOSTUNREACH', 'read'], ['ETIMEDOUT', 'read'], ['UND_ERR_SOCKET'], ['EPIPE', 'write'], ['EPROTO', 'write'], ['ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR'], ['ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC'], ['XERR_SSL_WRONG_VERSION_NUMBER'], ['ERR_SSL_WRONG_VERSION_NUMBER_X']]) assert.deepEqual(await open({ on: () => connErr(code, sys) }), ['unreachable', true], `${code} — 나가지 않았다고 단정할 수 없으면 나간 것으로 본다`);
  // 주소가 여럿인 이름 — 전부 연결 단계에서 실패했을 때만
  const agg = (...list) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new AggregateError(list.map(([code, syscall]) => Object.assign(new Error(code), { code, syscall }))), { code: list[0][0] }) });
  assert.deepEqual((await open({ on: () => agg(['ETIMEDOUT', 'connect'], ['EHOSTUNREACH', 'connect']) }))[1], false); assert.equal((await open({ on: () => agg(['ETIMEDOUT', 'connect'], ['ECONNRESET', 'read']) }))[1], true);
  assert.deepEqual(await open({ on: () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }) }), ['timeout', true]);
  // 앞 길은 404 로 답했고(값은 이미 나갔다) 뒷길에서 연결이 거절됐다
  assert.deepEqual(await open({ lists: [MANAGERS], on: (k) => (k === `GET ${MANAGERS}` ? connErr('ECONNREFUSED', 'connect') : undefined) }), ['unreachable', true]);
});

test('④-3 sent · WinRM — 가짜 WinRM 서버(진짜 클라이언트): AUTHENTICATE 를 보냈는지로 가른다 · ESXi 의 열기는 그 계정의 값을 보내지 않는다', async (t) => {
  PT.setPeerPolicy('tls', 'enforce');
  const PW = 'Right#1'; const target = (port) => ({ key: 'bm:1', family: 'windows', host: '127.0.0.1', port });
  const srv = async (o, ok = true) => { const w = await fakeWinrm({ cert: 'self-a', accounts: { administrator: PW }, ...o }); t.after(() => w.close?.()); if (ok) approve(w.port); return w; };
  const ch = createWinrmChannel(); const open = async (w, pw = PW, a = 'Administrator') => pick(await ch.open(target(w.port), a, pw));
  assert.deepEqual(await open(await srv()), ['ok', true]);
  assert.deepEqual(await open(await srv(), 'Wrong#1'), ['reject', true]);
  assert.deepEqual(await open(await srv({}, false)), ['hostkey', false], '인증서를 승인하지 않았다 — 비밀번호를 보내기 전에 끊는다');
  assert.deepEqual((await open(await srv({ closeAfterChallenge: true })))[1], false, 'CHALLENGE 뒤 끊김 — AUTHENTICATE 가 나가지 않았다');
  assert.deepEqual((await open(await srv({ gatewayOnAuth: 502 })))[1], true, 'AUTHENTICATE 를 보낸 뒤 판정을 못 받았다');
  assert.deepEqual((await open(await srv({ faultOnCreate: true })))[1], true, '로그인 뒤의 실패');
  const dead = http.createServer(); const deadPort = await listen(dead); await shut(dead);
  assert.deepEqual(await open({ port: deadPort }), ['unreachable', false]);
  assert.deepEqual(await open({ port: 1 }, PW, 'a/b'), ['error', false]); assert.deepEqual(await open({ port: 1 }, ''), ['error', false]);
  // 모르는 오류(우리 클라이언트의 표지가 없다)는 칸을 넣지 않는다
  assert.deepEqual(pick(await createWinrmChannel({ _run: async () => { throw new TypeError('x'); } }).open(target(1), 'Administrator', PW)), ['error']);
  const e = esx({}); assert.deepEqual(pick(await e.ch.open(esxT, 'root', '')), ['ok', false]); assert.deepEqual(pick(await e.ch.open({ ...esxT, moref: 'x' }, 'root', '')), ['error', false]);
  const f = createEsxiChannel({ clientFor: async () => { throw Object.assign(new Error('vCenter 인증 실패(InvalidLogin)'), { authFailed: true }); } }); assert.deepEqual(pick(await f.open(esxT, 'root', '')), ['unreachable', false], 'vCenter 에 로그인하지 못한 것이다(이 계정의 거부가 아니다 — 사유 vc-login)');
});

test('④-4 sent · 확인(validate) — 새 값을 실은 요청이 나갔으면 답을 못 받았어도 시도다: ESXi 호스트 직접 로그인 · WinRM 의 다른 계정 확인', async (t) => {
  PT.setPeerPolicy('tls', 'enforce');
  // ESXi — 서비스 정보에는 답하고 로그인 요청에서 갈리는 호스트(진짜 SOAP 클라이언트)
  let logins = 0; let mode = 'drop';
  const srv = https.createServer({ key: pem('self-a.key'), cert: pem('self-a.crt') }, (req, res) => {
    let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
      const send = (code, x) => { res.writeHead(code, { 'content-type': 'text/xml' }); res.end(x); };
      if (!b.includes('<Login ')) return send(200, soapEnv('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><propertyCollector type="PropertyCollector">pc</propertyCollector><sessionManager type="SessionManager">sm</sessionManager></returnval></RetrieveServiceContentResponse>'));
      logins += 1; if (mode === 'drop') return void req.socket.destroy();
      return mode === 'ok' ? send(200, soapEnv('<LoginResponse xmlns="urn:vim25"><returnval><key>k</key></returnval></LoginResponse>')) : send(500, soapFault(mode, 'x'));
    });
  });
  const port = await listen(srv); t.after(() => shut(srv)); const dead = https.createServer(); const deadPort = await listen(dead); await shut(dead);
  const directLogin = async (x, account, password, signal, onAsk) => { const c = new VimSoapClient({ id: 'esxi-direct', host: `https://${x.host}`, username: account, password, timeoutMs: 20_000 }, { signal }); await c.login({ onAsk }); };
  const { ch } = esx({ directLogin }); const at = (p) => ({ ...esxT, host: `127.0.0.1:${p}` });
  const check = async (x) => { const r = await verifyTarget(ch, { ...x, verify: [{ account: 'root', value: NEW, fp: 'fN', direct: false }] }); return [r.state, r.attempts.map((a) => `${a.account}/${a.fp}:${a.result}`)]; };
  assert.deepEqual(pick(await ch.validate(at(port), 'root', NEW)), ['hostkey', false]); assert.deepEqual(await check(at(port)), ['verify-pending', []]); assert.equal(logins, 0);
  approve(port);
  assert.deepEqual(pick(await ch.validate(at(port), 'root', NEW)), ['unreachable', true], '로그인 요청을 받고 끊었다'); assert.equal(logins, 1);
  assert.deepEqual(await check(at(port)), ['verify-pending', ['root/fN:lost']], '세지 않으면 검증을 누를 때마다 같은 값을 다시 넣는다');
  { const r = await runTarget(ch, { ...at(port), planFps: { root: 'fN' } }, 'change'); assert.deepEqual([r.state, r.attempts.at(-1)], ['verify-pending', { account: 'root', fp: 'fN', result: 'lost' }]); }
  for (const [m, want, un] of [['ok', ['ok', true], ['root/fN:ok']], ['InvalidLogin', ['reject', true], ['root/fN:reject']], ['NoPermission', ['error', true], ['root/fN:unclear']]]) { mode = m; assert.deepEqual(pick(await ch.validate(at(port), 'root', NEW)), want, m); assert.deepEqual((await check(at(port)))[1], un, m); }
  // 보내지 않은 것이 분명한 끝 — 연결 거절 · 주소 없음 · 이미 지난 시한
  assert.deepEqual(pick(await ch.validate(at(deadPort), 'root', NEW)), ['unreachable', false]); assert.deepEqual(await check(at(deadPort)), ['verify-pending', []]);
  assert.deepEqual(pick(await ch.validate({ ...esxT, host: '' }, 'root', NEW)), ['unknown', false]); assert.deepEqual(await check({ ...esxT, host: '' }), ['verify-pending', []]);
  assert.deepEqual(pick(await esx({}).ch.validate(esxT, 'root', NEW)), ['unknown', false]);
  { const ac = new AbortController(); ac.abort(); const n = logins; assert.deepEqual(pick(await ch.validate(at(port), 'root', NEW, { signal: ac.signal })), ['timeout', false]); assert.equal(logins, n); }
  { const ac = new AbortController(); const x = esx({ directLogin: async (t0, a0, p0, s0, onAsk) => { onAsk(); ac.abort(); throw Object.assign(new Error('vCenter 인증 실패(InvalidLogin)'), { authFailed: true }); } }); assert.deepEqual(pick(await x.ch.validate(esxT, 'root', NEW, { signal: ac.signal })), ['timeout', true], '시한에 끊긴 확인은 거부가 아니다 — 값은 나갔다'); }

  // WinRM — 열린 로그인 안에서 확인한다: 스크립트가 돌았을 수 있는 실패(로그인 뒤)만 시도다. 로그인하지 못했으면 그 계정의 값은 나가지 않았다
  const err = (o) => Object.assign(new Error('x'), o); const W = { key: 'bm:1', family: 'windows', host: '10.9.9.8' };
  const winrm = async (e, live = true) => { let n = 0; const c = createWinrmChannel({ _run: async () => { n += 1; if (n === 1 && live) return { stdout: 'PWR hello' }; throw e; } }); if (live) assert.equal((await c.open(W, 'opsadmin', OLD)).login, 'ok'); const r = await c.validate(W, 'svc', NEW); return typeof r === 'string' ? [r] : pick(r); };
  for (const [e, want] of [[err({ kind: 'timeout', afterLogin: true }), true], [err({ kind: 'unreachable' }), false], [err({ kind: 'auth-rejected' }), false], [err({ kind: 'tls-peer' }), false], [err({ kind: 'http', passwordSent: true }), false], [new TypeError('x'), true]])
    assert.deepEqual(await winrm(e), ['unknown', want], JSON.stringify(e));
  // 열린 로그인이 없으면 그 계정으로 직접 — 그 계정의 값이 나갔는지는 클라이언트의 표지로(열기와 같다) · 거부는 예전처럼 모름
  assert.deepEqual(await winrm(err({ kind: 'closed', message: 'connection closed', passwordSent: true }), false), ['unreachable', true]); assert.deepEqual(await winrm(err({ kind: 'closed', message: 'connection closed' }), false), ['unreachable', false]);
  assert.deepEqual(await winrm(err({ kind: 'auth-rejected' }), false), ['unknown', true]); assert.deepEqual(await winrm(err({ kind: 'x', afterLogin: true }), false), ['ok', true]);
});

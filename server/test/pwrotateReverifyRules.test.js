// 재검증의 규칙 셋을 함수로 직접 고정한다 — ① 무엇을 ‘보내지 않은 것이 분명하다’ 고 하는가(engine.verifyTarget 의 unsent) ② 주기 재검증이 무엇을 다시 보내지 않는가(ledger.autoHold) ③ 지나온 값의 지문에 무엇이 남는가(ledger.past).
//   회차를 끝까지 돌리는 시험(pwrotateUnsaved)은 다른 갈래가 함께 막아 이 줄들을 빼도 통과했다(변이 검증이 찾음).
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrules-')); process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE; test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const { verifyTarget } = await import('../src/pwrotate/engine.js'); const L = await import('../src/pwrotate/ledger.js'); const { pwDb } = await import('../src/pwrotate/db.js'); const { sealAlways } = await import('../src/pwrotate/vault.js');
const db = await pwDb();

/** 가짜 통로 — open(계정) 의 답과 su 의 답을 정하고, 실제로 넣은 (길, 계정)을 센다. */
const chan = (opens, su = {}, over = {}) => { const sent = []; const pick = (a) => { const r = opens[a]; if (r instanceof Error) throw r; return r; };
  return { sent, ch: { ...over, async open(t, a) { sent.push(`open ${a}`); const login = pick(a); return login === 'ok' ? { login, session: { async trySu(b) { sent.push(`su ${b}`); return su[b] ?? 'ok'; }, async trySuDropped(b) { sent.push(`su ${b}`); return su[b] ?? 'ok'; }, async close() {} } } : { login }; }, async validate(t, a) { sent.push(`validate ${a}`); return su[a] ?? 'ok'; } } }; };
const T = (verify, over = {}) => ({ key: 'k', family: 'linux', verify: verify.map(([account, direct]) => ({ account, value: `${account}#1`, direct: direct === true })), via: { account: 'mon', value: 'mon#v' }, ...over });
const run = async (c, t) => { const r = await verifyTarget(c.ch, t); return { login: Object.fromEntries(r.accounts.map((a) => [a.account, a.login])), unsent: [...r.unsent].sort(), sent: c.sent, state: r.state }; };

test('보내지 않은 것이 분명한 계정 — 경유가 막힘 · 경유할 계정으로 못 들어감 · 앞에서 멈춤. 보낸 계정은 답이 무엇이든 넣지 않는다', async () => {
  // 통한 경우 — 둘 다 보냈다
  assert.deepEqual(await run(chan({ mon: 'ok' }, { root: 'unknown' }), T([['root']])), { login: { root: 'error' }, unsent: [], sent: ['open mon', 'su root'], state: 'verify-pending' }, '판정이 분명하지 않은 것과 보내지 않은 것은 다르다');
  // 경유 값이 이미 거부된 서버 — 접속하지 않는다. 직접 들어가는 계정만 보낸다
  assert.deepEqual(await run(chan({ svc: 'ok' }), T([['root'], ['svc', true]], { viaRejected: true })), { login: { root: 'error', svc: 'ok' }, unsent: ['mon', 'root'], sent: ['open svc'], state: 'verify-pending' });
  // 경유할 계정이 거부됨 — 그 계정의 값은 보냈고, 확인할 계정에는 아무것도 넣지 않았다(계정이 둘이어도 경유는 한 번)
  assert.deepEqual(await run(chan({ mon: 'reject' }), T([['root'], ['app']])), { login: { root: 'error', app: 'error' }, unsent: ['app', 'root'], sent: ['open mon'], state: 'verify-pending' });
  // 여는 중에 던져도 같다 — 뒤 계정마다 같은 값으로 다시 열지 않는다
  const boom = chan({ mon: Object.assign(new Error('이상한 오류'), { code: 'EWEIRD' }) }); assert.deepEqual(await run(boom, T([['root'], ['app']])), { login: { root: 'error', app: 'error' }, unsent: ['app', 'root'], sent: ['open mon'], state: 'verify-pending' });
  // 닿지 못함 — 경유할 계정의 값도 나가지 않았다. 뒤 계정은 시작도 하지 않는다
  assert.deepEqual(await run(chan({ mon: 'unreachable' }), T([['root'], ['app']])), { login: { root: 'unreachable' }, unsent: ['app', 'mon', 'root'], sent: ['open mon'], state: 'verify-pending' });
  assert.deepEqual((await run(chan({ mon: 'hostkey' }), T([['root']]))).unsent, ['mon', 'root'], '호스트 키 미승인');
  assert.deepEqual((await run(chan({ mon: 'timeout' }), T([['root']]))).unsent, ['root'], '시한 초과는 보냈을 수 있다 — 경유할 계정은 넣지 않는다');
  // 직접 들어가는 계정에서 멈춤 — 경유는 열지 않았다
  assert.deepEqual(await run(chan({ svc: 'unreachable' }), T([['svc', true], ['root']])), { login: { svc: 'unreachable' }, unsent: ['mon', 'root', 'svc'], sent: ['open svc'], state: 'verify-pending' });
  // 로그인 계정으로 연 안에서 확인하는 통로(WinRM)
  const win = { validateNeedsLogin: true }; assert.deepEqual(await run(chan({ mon: 'reject' }, {}, win), T([['Administrator']], { family: 'windows' })), { login: { Administrator: 'error' }, unsent: ['Administrator'], sent: ['open mon'], state: 'verify-pending' });
  assert.deepEqual(await run(chan({ mon: 'ok' }, { Administrator: 'reject' }, win), T([['Administrator']], { family: 'windows' })), { login: { Administrator: 'reject' }, unsent: [], sent: ['open mon', 'validate Administrator'], state: 'check' });
});

test('앞 계정에서 멈춰도 이미 나온 답은 싣는다 · 시한에 끊긴 답은 판정이 아니다 · 통과와 거부는 통로가 알리지 않아도 보낸 것이다 · 인증이 아닌 열기는 보낸 것이 아니다', async () => {
  // root 를 su 로 확인하다 끊겼다 — 경유로 연 mon 은 그 자신이 확인할 계정이기도 하다(값도 같다). 그 답을 빼면 통한 계정도 ‘확인 안 됨’ 이 된다
  const both = T([['root']], { verify: [{ account: 'root', value: 'root#1', direct: false }, { account: 'mon', value: 'mon#v', direct: true }] });
  assert.deepEqual(await run(chan({ mon: 'ok' }, { root: 'timeout' }), both), { login: { root: 'timeout', mon: 'ok' }, unsent: [], sent: ['open mon', 'su root'], state: 'verify-pending' });
  // 시한이 지난 뒤에 돌아온 답 — 끊긴 접속의 ‘거부’ · ‘닿지 못함’ 을 판정으로 적지 않는다. 통과만 통과다
  for (const [said, want] of [['reject', 'timeout'], ['error', 'timeout'], ['ok', 'ok']]) { const ac = new AbortController(); const r = await verifyTarget({ async open() { ac.abort(); return { login: said, session: { async close() {} } }; } }, T([['svc', true]]), { signal: ac.signal }); assert.equal(r.accounts[0].login, want, said); }
  const quiet = { tellsSecret: true }; for (const l of ['ok', 'reject']) assert.deepEqual((await run(chan({ svc: l }, {}, quiet), T([['svc', true]], { via: null }))).unsent, [], l); assert.deepEqual((await run(chan({ svc: 'error' }, {}, quiet), T([['svc', true]], { via: null }))).unsent, ['svc'], '통로가 보냈다고 하지 않았다');
  assert.deepEqual((await run(chan({ mon: 'ok' }, {}, { openIsAuth: false }), T([['root']]))).unsent, ['mon'], '관리자를 거쳐 여는 통로 — 그 계정의 값은 나가지 않았다');
});

test('주기 재검증이 다시 보내지 않는 값 — 거부된 값(그 계정으로든 su 로든) · 재검증이 보냈는데 통과를 확인하지 못한 값 · 낡음 표지가 붙은 지금 값. 이전 값은 낡음 표지로 막지 않는다', async () => {
  const rejected = new Set(['root\nF1', 'su:root\nF2']); let hold = await L.autoHold('bm:h1', rejected);
  assert.deepEqual(['F1', 'F2', 'F3'].map((f) => hold('root', f, true)), [true, true, false]); assert.equal(hold('mon', 'F1', true), false, '다른 계정의 거부');
  const settle = await L.noteReverifySent(db, 'op1', [{ key: 'bm:h1', account: 'root', fp: 'F3' }]); hold = await L.autoHold('bm:h1', new Set()); assert.deepEqual([hold('root', 'F3', false), hold('root', 'F4', true), hold('mon', 'F3', true)], [true, false, false]);
  assert.equal((await L.autoHold('bm:h2', new Set()))('root', 'F3', true), false, '다른 서버'); settle([{ key: 'bm:h1', account: 'root', fp: 'F3' }]); assert.equal((await L.autoHold('bm:h1', new Set()))('root', 'F3', true), false, '통과하면 풀린다');
  db.run('INSERT INTO ledger_stale (key, account, ts) VALUES (?,?,?)', 'bm:h1', 'root', 1); hold = await L.autoHold('bm:h1', new Set());
  assert.deepEqual([hold('root', 'F5', true), hold('root', 'F5', false), hold('mon', 'F5', true)], [true, false, false], '표지는 원장의 지금 값에 붙은 것이다 — 이전 값(다시 통할 수 있다)과 다른 계정은 막지 않는다');
});

test('지나온 값의 지문 — 확정할 때 밀려나는 값(원장의 지금 · 이전 값)과 로그인에 쓴 값, 그때 포탈에 있던 값이 모두 남는다. 지금 값은 지나온 값이 아니다', async () => {
  const key = 'bm:p1'; const F = (v) => L.fingerprint(v); const seal = async (v) => sealAlways(v);
  const put = async (o) => { db.run('DELETE FROM ledger WHERE key = ?', key); db.run('DELETE FROM ledger_hist WHERE key = ?', key); const c = { cur: 'Cur#1', prev: 'Prev#1', plan: 'Plan#1', ...o };
    db.run("INSERT INTO ledger (key, account, cur, prev, plan, plan_op, phase, seen, past, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)", key, 'root', c.cur && await seal(c.cur), c.prev && await seal(c.prev), await seal(c.plan), 'op9', 'sent', c.seen ?? null, c.past ?? null, 1); };
  await put({ seen: `op8|=${await F('Portal#0')}`, past: await F('Older#1') });   // 이 칸이 없던 판에서 올라온 줄은 past 가 비어 있다 — 그래도 이전 값(prev)이 남아야 한다
  assert.equal((await L.commitVerified('op9', 'c', key, 'root', { oldValue: 'Login#1', seen: await F('Portal#1') })).ok, true); const got = await L.pastFps(key, 'root');
  for (const v of ['Cur#1', 'Prev#1', 'Login#1', 'Portal#1', 'Portal#0', 'Older#1']) assert.equal(got.has(await F(v)), true, v); assert.equal(got.has(await F('Plan#1')), false, '지금 값');
  // 이력으로만 아는 값(이 칸이 없던 판이 확정한 것) — 지금 값과 같으면 뺀다
  db.run('UPDATE ledger SET past = NULL WHERE key = ?', key); for (const v of ['Hist#1', 'Plan#1']) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', 1, key, 'root', 'op0', 'verified', await seal(v), '');
  const h = await L.pastFps(key, 'root'); assert.deepEqual([h.has(await F('Hist#1')), h.has(await F('Plan#1'))], [true, false], '되돌린 값과 지금 값을 헷갈리면 멀쩡한 서버를 ‘바꾸기 전으로 돌아감’ 이라고 한다');
});

test('지금 값이 확정되기 전의 거부 — 그 값의 거부만 풀린다(su 로 넣은 것도). 다른 값의 거부는 남아야 같은 서버에 다시 넣지 않는다 · 확정한 뒤의 거부도 남는다', async () => {
  const key = 'bm:a1'; const [now1, other] = [await L.fingerprint('Now#1'), await L.fingerprint('Other#1')]; db.run("INSERT INTO ledger (key, account, cur, phase, verified_at, updated_at) VALUES (?,?,?,?,?,?)", key, 'root', sealAlways('Now#1'), 'verified', 100, 1);
  const rej = (ts, account, fp) => db.run('INSERT INTO attempts (ts, key, account, fp, result) VALUES (?,?,?,?,?)', ts, key, account, fp, 'reject'); for (const a of ['root', 'su:root', 'mon']) for (const fp of [now1, other]) rej(50, a, fp);
  const left = async () => [...(await L.attemptState(key, { at: 200, windowMs: 1000 })).rejected].sort(); const want = [`mon\n${now1}`, `mon\n${other}`, `root\n${other}`, `su:root\n${other}`].sort(); assert.deepEqual(await left(), want);
  rej(150, 'root', now1); assert.deepEqual(await left(), [...want, `root\n${now1}`].sort());
});

test('저장이 실패한 뒤 보태는 지문 — 그 사이 다른 회차가 확정했으면 그 회차의 표지를 덮지 않는다', async () => {
  const key = 'bm:s1'; db.run("INSERT INTO ledger (key, account, cur, phase, seen, updated_at) VALUES (?,?,?,?,?,?)", key, 'root', sealAlways('V#1'), 'verified', 'opA|F1', 1); const seen = () => db.get('SELECT seen FROM ledger WHERE key = ?', key).seen;
  await L.addSeen('opA', key, 'root', 'F1', 'F2'); assert.equal(seen(), 'opA|F1,F2', '전제 — 같은 회차면 보탠다'); db.run('UPDATE ledger SET seen = ? WHERE key = ?', 'opB|=F9', key);
  await L.addSeen('opA', key, 'root', 'F1', 'F3'); assert.equal(seen(), 'opB|=F9');
});

test('붙었다가 끊긴 것은 ‘닿지 못함’ 이 아니다 — 거부하면서 끊는 장비에 주기 재검증이 같은 값을 네 번 보냈고, 화면은 ‘보내지 않았습니다’ 라고 했다(실제 HTTPS 서버로 재현 · 3.122 도 같다)', async () => {
  const { neverSent } = await import('../src/util/notSent.js'); const er = (code, message = code, more = {}) => Object.assign(new Error(message), code ? { code } : {}, more); const wrap = (cause) => Object.assign(new TypeError('fetch failed'), { cause });
  for (const e of [er('ECONNREFUSED'), er('ENOTFOUND'), er('EHOSTUNREACH'), wrap(er('UND_ERR_CONNECT_TIMEOUT', 'Connect Timeout')), wrap(er('ERR_TLS_PEER_UNTRUSTED')), wrap(Object.assign(new AggregateError([er('ECONNREFUSED'), er('ENETUNREACH')]), { code: 'ECONNREFUSED' })), er('', 'connect ECONNREFUSED 10.0.0.1:22')]) assert.equal(neverSent(e), true, `${e.message} ${e.cause?.code || ''}`);
  for (const e of [er('ECONNRESET'), er('EPIPE'), wrap(er('UND_ERR_SOCKET', 'other side closed')), wrap(Object.assign(new AggregateError([er('ECONNREFUSED'), er('ECONNRESET')]), { code: 'ECONNREFUSED' })), er('', 'read ECONNRESET after ECONNREFUSED'), er('', 'SSH 연결이 준비 전에 닫혔습니다'), new Error('fetch failed'), null]) assert.equal(neverSent(e), false, String(e?.message));
});

/** 진짜 통로를 진짜 엔진에 끼운다 — 그 계정의 값을 ‘보내지 않았다’ 고 하는가. */
const unsentOf = async (ch, t) => { const r = await verifyTarget(ch, { key: 'k', host: '10.0.0.9', port: 22, verify: [{ account: 'root', value: 'x#1', direct: true }], ...t }); return [r.accounts[0]?.login, r.unsent.length > 0]; };
const er = (code, message = code, more = {}) => Object.assign(new Error(message), code ? { code } : {}, more); const thr = (e) => async () => { throw e; };
test('값을 보냈는지는 통로가 말한다 — 결과 이름이 같아도(unreachable · timeout · error) 보낸 것과 보내지 않은 것이 갈린다', async () => {
  // SSH — 접속기가 비밀번호를 내보내는 순간 알린다
  const { createSshChannel } = await import('../src/pwrotate/chSsh.js'); const ssh = (pw, e) => createSshChannel({ _withSsh: async (c) => { if (pw) c.onPasswordSent(); throw e; } });
  assert.deepEqual([await unsentOf(ssh(false, er('ECONNRESET')), { family: 'linux' }), await unsentOf(ssh(true, er('ECONNRESET')), { family: 'linux' }), await unsentOf(ssh(false, er('', 'SSH 접속 시한 초과')), { family: 'linux' }), await unsentOf(ssh(true, er('', 'SSH 접속 시한 초과')), { family: 'linux' })], [['unreachable', true], ['unreachable', false], ['timeout', true], ['timeout', false]]);
  // 비밀번호 방식을 받지 않는 서버(sshd PasswordAuthentication no) — 인증 실패로 끝나지만 한 번도 보내지 않았다. 거부로 적으면 설정을 되돌린 뒤에도 맞는 값을 쓰지 않는다(재현)
  const no = () => Object.assign(new Error('All configured authentication methods failed'), { level: 'client-authentication' }); assert.deepEqual([await unsentOf(ssh(false, no()), { family: 'linux' }), await unsentOf(ssh(true, no()), { family: 'linux' })], [['no-password', true], ['reject', false]]);
  // iDRAC · ESXi — 요청마다 비밀번호를 싣는다. 연결이 안 된 것이 분명할 때만 보내지 않은 것이다
  const { createIdracChannel } = await import('../src/pwrotate/chIdrac.js'); const { createEsxiChannel } = await import('../src/pwrotate/chEsxi.js'); const dev = { family: 'device' };
  for (const mk of [(e) => createIdracChannel({ _fetch: thr(e) }), (e) => createEsxiChannel({ clientFor: thr(e), directLogin: async (t, a, p, s, onAsk) => { onAsk(); throw e; } })]) { assert.deepEqual(await unsentOf(mk(er('ECONNREFUSED')), dev), ['unreachable', true]); assert.deepEqual(await unsentOf(mk(er('ECONNRESET')), dev), ['unreachable', false]); }
  for (const e of [er('', 'SOAP 503: '), er('ECONNRESET')]) assert.deepEqual(await unsentOf(createEsxiChannel({ clientFor: thr(e), directLogin: thr(e) }), dev), ['unreachable', true], '비밀번호가 없는 앞 조회에서 끝났다');
  assert.deepEqual(await unsentOf(createIdracChannel({ _fetch: async () => ({ status: 500, headers: new Map(), async json() { return {}; } }) }), dev), ['error', false]);
  // WinRM — 접속기의 표지(보냄 · 로그인 뒤 · 거부)
  const { createWinrmChannel } = await import('../src/pwrotate/chWinrm.js'); const win = (e) => unsentOf(createWinrmChannel({ _run: thr(e) }), { family: 'windows' });
  assert.deepEqual([await win(er('', 'WinRM 에 접속하지 못했습니다(ECONNRESET)', { kind: 'connect' })), await win(er('', 'WinRM 에 접속하지 못했습니다(ECONNRESET)', { passwordSent: true })), await win(er('', 'x', { afterLogin: true })), await win(er('', 'x', { kind: 'auth-rejected' })), await win(er('', 'x', { kind: 'tls-peer' }))].map((r) => r[1]), [true, false, false, false, true]);
  // WinRM 의 확인(로그인 계정이 아닌 계정) — 직접 로그인의 거부는 ‘모름’ 이지만 값은 나갔다. 열린 로그인 안에서 넣은 값도 답이 없어도 나간 것이다
  const V = { family: 'windows', verify: [{ account: 'svc', value: 'x#1', direct: false }] }; assert.deepEqual([await unsentOf(createWinrmChannel({ _run: thr(er('', 'x', { kind: 'auth-rejected' })) }), V), await unsentOf(createWinrmChannel({ _run: thr(er('ECONNREFUSED')) }), V)], [['error', false], ['unreachable', true]]);
  let calls = 0; const late = createWinrmChannel({ _run: async () => { calls += 1; if (calls === 1) return { stdout: '', stderr: '', code: 0 }; throw er('ECONNRESET'); } }); const vr = await verifyTarget(late, { key: 'k', host: '10.0.0.9', ...V, via: { account: 'adm', value: 'a#1' } }); assert.deepEqual([vr.unsent, calls], [[], 2]);
  // 게스트 — vCenter 에 닿지 못함 · VM 꺼짐 · Tools 없음은 게스트에 값이 가지 않는다. 그 밖의 실패는 보낸 것이다. validate(로그인 계정이 아닌 계정)도 같다
  const { createGuestChannel } = await import('../src/pwrotate/chGuest.js'); const G = { family: 'windows', moref: 'vm-1', vcenterId: 'v' }; const api = (e) => ({ validateGuestCreds: async (c, m, k, o) => { if (!e?.early) o.onAsk(); if (e) throw e; } }); const guest = (cf, e) => createGuestChannel({ clientFor: cf || (async () => ({ c: {} })), _api: api(e) });
  const cases = [[guest(thr(er('', '점검중인 vCenter'))), true], [guest(null, er('', 'SOAP 500', { fault: 'InvalidPowerState' })), true], [guest(null, er('', 'SOAP 500', { fault: 'GuestOperationsUnavailable' })), true], [guest(null, er('', 'SOAP 500', { fault: 'NotAuthenticated' })), true], [guest(null, er('', '게스트 작업을 지원하지 않는 vCenter', { unsupported: true })), true], [guest(null, er('', 'SOAP 500: The guest operations agent could not be contacted.')), true], [guest(null, er('ECONNREFUSED')), true], [guest(null, er('', 'SOAP 500', { fault: 'GuestOperationsFault' })), false], [guest(null, er('ECONNRESET')), false], [guest(null, er('', 'x', { fault: 'InvalidGuestLogin' })), false], [guest(null, null), false],
    // 관리자 조회에서 끝남 — 로그온은 묻지 않았다 · 이 호출이 선언한 ‘시도하지 않음’ 오류들
    [guest(null, er('', 'SOAP 503: ', { early: true })), true], ...['TaskInProgress', 'InvalidState', 'InvalidVmState', 'NoPermission', 'GuestComponentsOutOfDate', 'OperationDisabledByGuest', 'HostNotConnected'].map((fault) => [guest(null, er('', 'SOAP 500', { fault })), true]), ...['SystemError', 'HostCommunication', 'GuestPermissionDenied'].map((fault) => [guest(null, er('', 'SOAP 500', { fault })), false])];
  for (const direct of [true, false]) assert.deepEqual([await unsentOf(guest(null, er('', 'SOAP 500', { fault: 'InvalidPowerState' })), { ...G, verify: [{ account: 'root', value: 'x#1', direct }] }), (await unsentOf(guest(null, er('', 'SOAP 500', { fault: 'SystemError' })), { ...G, verify: [{ account: 'root', value: 'x#1', direct }] }))[0]], [['unreachable', true], 'error'], '게스트에 닿기 전에 끝난 모르는 실패는 ‘닿지 못함’ 이다 — 값과 무관하다');
  for (const [ch, want] of cases) for (const direct of [true, false]) assert.equal((await unsentOf(ch, { ...G, verify: [{ account: 'root', value: 'x#1', direct }] }))[1], want, `direct ${direct}`);
});

test('도중에 끊겨도 앞 계정의 판정과 무엇을 보냈는지가 남는다 — 시한 · 예기치 못한 오류 · 원장에 적지 못함(그러면 접속하지 않는다)', async () => {
  const { runBatch } = await import('../src/pwrotate/exec.js'); const t = { key: 'k', channel: 'f', family: 'device', verify: [{ account: 'a', value: '1', direct: true }, { account: 'b', value: '2', direct: true }] }; const one = async (ch, o = {}) => { const [r] = await runBatch({ mode: 'verify', targets: [t] }, { _channels: { f: ch }, ...o }); return [r.state, r.accounts.map((a) => `${a.account} ${a.login}`), r.unsent]; };
  const closed = []; const bad = { async open(x, a) { return a === 'b' ? { get login() { throw new Error('이상한 답'); } } : { login: 'ok' }; } };
  assert.deepEqual(await one(bad, { onClose: (k, r) => closed.push([k, r.unsent]) }), ['verify-pending', ['a ok', 'b error'], []], '앞 계정은 통했다'); assert.deepEqual(closed, [['k', []]]);
  assert.deepEqual(await one({ async open() { return { login: 'ok', session: { close() { throw new Error('닫기 실패'); } } }; } }), ['changed', ['a ok', 'b ok'], []], '접속을 닫다가 난 오류는 이미 나온 판정을 바꾸지 않는다');
  let opened = 0; assert.deepEqual(await one({ async open() { opened += 1; return { login: 'ok' }; } }, { onOpen: () => { throw new Error('디스크 가득'); } }), ['verify-pending', [], ['a', 'b']]); assert.equal(opened, 0, '적지 못하면 보내지 않는다');
  assert.deepEqual(await one(null), ['verify-pending', [], ['a', 'b']], '통로 없음');
});

test('같은 끊김이라도 연결이 서기 전이면 보내지 않은 것이다 — 접속기가 단 표지로 가른다(재시작 중인 iDRAC 이 정상으로 돌아온 뒤에도 주기 재검증에서 빠졌다)', async () => {
  const net = await import('node:net'); const http = await import('node:http'); const { Agent, fetch: ufetch } = await import('undici'); const { neverSent, markNotSent, markSent } = await import('../src/util/notSent.js'); const { deviceTlsConnect } = await import('../src/security/tlsTrust.js');
  const listen = (s) => new Promise((r) => { s.listen(0, '127.0.0.1', () => r(s.address().port)); }); const fail = async (url, agent) => { try { await ufetch(url, { dispatcher: agent }); } catch (e) { return e; } finally { await agent.close(); } return null; };
  const drop = net.createServer((c) => { c.on('error', () => {}); c.once('data', () => c.destroy()); }); const p1 = await listen(drop);   // TCP 는 받고 첫 바이트(ClientHello · 요청)를 받으면 끊는다
  try {
    for (const mode of ['verify', 'insecure']) { const e = await fail(`https://127.0.0.1:${p1}/`, new Agent({ connect: deviceTlsConnect({ subsystem: `t-${mode}`, mode }) })); assert.equal(neverSent(e), true, `${mode} ${e.cause?.code}`); }
    const e = await fail(`http://127.0.0.1:${p1}/`, new Agent({ connect: deviceTlsConnect({ subsystem: 't-plain', mode: 'verify' }) })); assert.ok(e); assert.equal(neverSent(e), false, '연결된 뒤 — 요청이 나갔다');
  } finally { drop.close(); }
  // 감싼 깊이 · 겹친 표지 · 얼린 오류 · 되풀이하는 cause
  const deep = new Error('a', { cause: new TypeError('fetch failed', { cause: markNotSent(new Error('x')) }) }); assert.equal(neverSent(deep), true); assert.equal(neverSent(markSent(deep)), false, '앞 걸음이 나갔으면 뒤 걸음의 연결 실패는 근거가 아니다'); assert.equal(markNotSent(Object.freeze(new Error('y'))).message, 'y'); const loop = new Error('l'); loop.cause = loop; assert.equal(neverSent(loop), false); assert.equal(markNotSent(null), null);
  // iDRAC 의 리다이렉트 — 첫 걸음에 비밀번호가 나갔다
  const { bmcFetch } = await import('../src/idrac/redfish.js'); let hits = 0; const red = http.createServer((q, s) => { hits += 1; if (hits > 1) { q.socket.destroy(); return; } s.writeHead(307, { location: '/b', connection: 'close' }); s.end(); }); const p2 = await listen(red); let n = 0;
  const agent = new Agent({ connect: (o, cb) => { n += 1; if (n === 1) { const c = net.connect(p2, '127.0.0.1', () => cb(null, c)); return; } cb(markNotSent(new Error('x'))); } }); try { await assert.rejects(bmcFetch(`http://127.0.0.1:${p2}/a`, { dispatcher: agent }), (e) => neverSent(e) === false && n === 2 && hits === 1); } finally { await agent.close(); red.close(); }
});

test('vCenter · ESXi · 게스트 — 비밀번호를 싣는 호출을 보내기 직전에만 알린다(앞 조회에서 끝나면 알리지 않는다)', async () => {
  const http = await import('node:http'); const { VimSoapClient } = await import('../src/vcenter/soapClient.js'); const G = await import('../src/gpu/guestops.js'); const seen = []; let broken = true;
  const srv = http.createServer((q, s) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { const login = b.includes('<Login '); seen.push(login ? 'login' : 'content'); if (broken || login) { s.writeHead(503); s.end('x'); return; } s.end('<propertyCollector>p</propertyCollector><sessionManager>s</sessionManager>'); }); }); await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  try {
    const c = () => new VimSoapClient({ id: 't', host: `http://127.0.0.1:${srv.address().port}`, username: 'root', password: 'x#1', timeoutMs: 5000 }); let asked = 0; const o = { onAsk: () => { asked += 1; seen.push('ask'); } };
    await assert.rejects(c().login(o)); assert.deepEqual([asked, seen.splice(0)], [0, ['content']]); broken = false; await assert.rejects(c().login(o)); assert.deepEqual([asked, seen.splice(0)], [1, ['content', 'ask', 'login']], '보내기 전에 알린다');
  } finally { srv.close(); }
  let asked = 0; const o = { onAsk: () => { asked += 1; } }; await assert.rejects(G.validateGuestCreds({ sc: {}, callRaw: async () => { throw new Error('SOAP 503'); }, retrieveObjectProps: async () => { throw new Error('SOAP 503'); } }, 'vm-1', { username: 'root', password: 'x' }, o)); assert.equal(asked, 0);
  await assert.rejects(G.validateGuestCreds({ callRaw: async () => { assert.equal(asked, 1); throw new Error('SOAP 503'); } }, 'vm-1', { username: 'root', password: 'x' }, { ...o, authManager: 'gam' })); assert.equal(asked, 1);
});

test('답 없이 끊긴 것은 ‘모르는 오류’ 가 아니다 — fetch 는 까닭을 cause 에 둔다', async () => {
  const { classifyLoginError, LOGIN, REASONS, verifyState } = await import('../src/pwrotate/classify.js'); const wrap = (cause) => Object.assign(new TypeError('fetch failed'), { cause });
  assert.deepEqual([wrap(er('ECONNRESET', 'read ECONNRESET')), wrap(er('UND_ERR_SOCKET', 'other side closed')), wrap(er('UND_ERR_HEADERS_TIMEOUT', 'Headers Timeout Error')), wrap(er('EWEIRD')), 'connect ECONNREFUSED', { cause: { code: 7 } }].map((e) => classifyLoginError(e)), ['unreachable', 'unreachable', 'timeout', 'error', 'unreachable', 'error']);
  assert.ok(LOGIN.includes('no-password')); assert.equal(verifyState('no-password'), 'verify-pending', '값이 틀렸다는 뜻이 아니다'); assert.ok(REASONS['no-password-login']);
  const { runTarget } = await import('../src/pwrotate/engine.js'); const r = await runTarget({ async open() { return { login: 'no-password' }; } }, { key: 'k', family: 'linux', tries: [{ account: 'root', fp: 'f1', value: 'a' }, { account: 'root', fp: 'f2', value: 'b' }] }, 'precheck'); assert.deepEqual([r.state, r.reason, r.attempts], ['unreachable', 'no-password-login', []], '맞는 후보가 ‘거부된 값’ 으로 남지 않는다');
});

test('비밀번호 로그인이 막힌 것은 그 계정만의 일이다 — root 만 막힌 서버도 다음 계정으로 들어가고, 재검증은 뒤 계정도 확인한다. 전부 막혔을 때만 그 까닭으로 멈춘다', async () => {
  const { runTarget } = await import('../src/pwrotate/engine.js'); const opened = [];
  const tries = [['root', 'r1'], ['root', 'r2'], ['admin', 'a1'], ['admin', 'a2']].map(([account, value]) => ({ account, fp: value, value }));
  const go = async (ans) => { opened.length = 0; return runTarget({ async open(t, a, v) { opened.push(v); const login = ans(a, v); return login === 'ok' ? { login, session: { probe: async () => ({ escalation: 'root', accounts: { root: 'local', admin: 'local' } }), close() {} } } : { login }; } }, { key: 'k', family: 'linux', tries, want: { root: true, login: false } }, 'precheck'); };
  for (const why of ['no-password', 'more-auth']) {
    const r = await go((a, v) => (a === 'root' ? why : v === 'a2' ? 'ok' : 'reject')); assert.deepEqual([r.state, r.survey.account, opened, r.attempts.map((x) => `${x.account} ${x.fp} ${x.result}`)], ['pending', 'admin', ['r1', 'a1', 'a2'], [...(why === 'more-auth' ? ['root r1 lost'] : []), 'admin a1 reject', 'admin a2 ok']], `${why} — 막힌 계정의 나머지 후보는 넣지 않고, 거부로 적지 않는다(두 단계 인증은 값이 나갔고 서버가 실패로 셀 수 있어 ‘답 모름’ 한 번이다)`);
    const all = await go(() => why); assert.deepEqual([all.state, all.reason, all.survey.login, opened, all.attempts.map((x) => `${x.account} ${x.fp} ${x.result}`)], ['unreachable', why === 'no-password' ? 'no-password-login' : 'more-auth', why, ['r1', 'a1'], why === 'more-auth' ? ['root r1 lost', 'admin a1 lost'] : []]);
    // 거부가 섞였으면 — 비밀번호를 받지 않는 계정뿐이면 ‘맞는 값이 없음’ 이고, 서버가 어느 값을 맞다고 했으면(2단계) 그 까닭이다. 순서와 상관없이
    for (const shutOne of ['root', 'admin']) { const m = await go((a) => (a === shutOne ? why : 'reject')); assert.deepEqual([m.state, m.reason, m.survey.login], why === 'more-auth' ? ['unreachable', 'more-auth', 'more-auth'] : ['mismatch', 'auth-reject', 'reject'], `${why} ${shutOne}`); const rejects = m.attempts.filter((x) => x.account !== shutOne); assert.ok(rejects.length && rejects.every((x) => x.result === 'reject'), '거부는 그대로 적는다'); assert.deepEqual(m.attempts.filter((x) => x.account === shutOne).map((x) => x.result), why === 'more-auth' ? ['lost'] : []); }
  }
  // 같은 계정에서 틀린 후보가 앞에 있던 경우(재현 — ‘후보 불일치’ 라고만 해 맞는 비밀번호를 넣은 사람이 까닭을 알 수 없었다) · 두 까닭이 섞이면 맞다고 한 쪽을 말한다 · 다른 계정으로 들어갔으면 그대로 간다
  { const m = await go((a, v) => (v === 'r2' ? 'more-auth' : 'reject')); assert.deepEqual([m.state, m.reason, opened], ['unreachable', 'more-auth', ['r1', 'r2', 'a1', 'a2']]); }
  { const m = await go((a) => (a === 'root' ? 'no-password' : 'more-auth')); assert.equal(m.reason, 'more-auth'); } { const m = await go((a, v) => (v === 'r2' ? 'more-auth' : v === 'a1' ? 'ok' : 'reject')); assert.deepEqual([m.state, m.survey.account], ['pending', 'admin']); }
  // 닿지 못하면 거기서 멈춘다(그대로)
  assert.deepEqual([(await go((a) => (a === 'root' ? 'no-password' : 'timeout'))).reason, opened], ['timeout', ['r1', 'a1']]);
  // 재검증 — 앞 계정이 막혀도 뒤 계정은 확인한다. 경유할 계정이 막히면 그 계정으로 들어가야 하는 계정이 같은 답을 받는다
  assert.deepEqual(await run(chan({ root: 'no-password', svc: 'ok' }), T([['root', true], ['svc', true]], { via: null })), { login: { root: 'no-password', svc: 'ok' }, unsent: ['root'], sent: ['open root', 'open svc'], state: 'verify-pending' });
  assert.deepEqual(await run(chan({ mon: 'no-password', svc: 'ok' }), T([['root'], ['app'], ['svc', true]])), { login: { root: 'no-password', app: 'no-password', svc: 'ok' }, unsent: ['app', 'mon', 'root'], sent: ['open mon', 'open svc'], state: 'verify-pending' });
});

test('2단계 인증 서버 — 비밀번호가 맞다는 답(partial success)을 거부로 읽지 않는다. 비밀번호는 한 번만 나간다', async () => {
  const { Server } = (await import('ssh2')).default; const { createSshChannel } = await import('../src/pwrotate/chSsh.js'); process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true';
  const got = []; let twoFactor = true; const key = (await import('./_sshKeyFixtures.js')).ed25519Key().pem;
  const srv = new Server({ hostKeys: [key] }, (c) => { c.on('error', () => {}); c.on('authentication', (x) => {
    if (x.method !== 'password') return x.reject(['password']); got.push(x.password); if (x.password !== 'right') return x.reject(['password']); return twoFactor ? x.reject(['keyboard-interactive'], true) : x.accept(); }); });
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); }); const t = { host: '127.0.0.1', port: srv.address().port }; const ch = createSshChannel();
  try {
    let told = 0; const o = { onSecret: () => { told += 1; } }; const ask = async (pw) => { const r = await ch.open(t, 'root', pw, o); await r.session?.close(); return r.login; };
    assert.deepEqual([await ask('right'), await ask('wrong'), got.splice(0), told], ['more-auth', 'reject', ['right', 'wrong'], 2]);
    assert.equal((await ch.validate(t, 'root', 'right')).login, 'more-auth'); twoFactor = false; assert.equal(await ask('right'), 'ok');
  } finally { await new Promise((r) => { srv.close(r); }); }
  const { LOGIN, REASONS, verifyState } = await import('../src/pwrotate/classify.js'); assert.ok(LOGIN.includes('more-auth') && REASONS['more-auth']); assert.equal(verifyState('more-auth'), 'verify-pending');
});

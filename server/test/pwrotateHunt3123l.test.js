// v3.141 — 비밀번호 일괄 변경 점검 7회차: 그 밖에 재현한 결함.
//   ① vCenter 쪽 실패는 서버의 계정 문제가 아니다  ② 장비(iDRAC · ESXi)는 점검이 읽은 대로
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwhunt3123l');
const { O, R, X, db, C, lin, idr, put, reset, mk, row, st, pre, precheck, plan, wave, op } = B;
const { createGuestChannel } = await import('../src/pwrotate/chGuest.js');
const { createEsxiChannel } = await import('../src/pwrotate/chEsxi.js');
const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js');
const { reasonText } = await import('../src/pwrotate/classify.js');
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
const { setDataSource, getDataSource } = await import('../src/runtime-settings.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const tries = (id) => db.get('SELECT COUNT(*) AS n FROM attempts WHERE op_id = ?', id).n + db.get('SELECT COUNT(*) AS n FROM attempt_holds WHERE op_id = ?', id).n;
const fault = (kind, text = kind) => Object.assign(new Error(`SOAP 500: ${text}`), { fault: kind });
const cut = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 10.0.0.9:443'), { code: 'ECONNREFUSED', syscall: 'connect' }) });
const linuxT = { key: 'vm:vc1:g', family: 'linux', moref: 'vm-1', vcenterId: 'vc1', tries: [{ account: 'root', fp: 'fpfpfpfp1', value: 'x1' }, { account: 'root', fp: 'fpfpfpfp2', value: 'x2' }], want: { root: true, login: true, extra: [] }, plan: { root: 'New#1' }, opts: {} };

/* ═══ ① vCenter 쪽 실패 ═══ */

test('① vCenter 에 로그인하지 못한 회차는 서버의 시도 횟수를 쓰지 않는다 — 까닭을 말하고, 고친 뒤 곧바로 다시 점검된다', async () => {
  await reset(); const rows = [lin('g1'), lin('g2')]; rows.forEach((t) => put(t, { acc: { root: C[0] } })); const o = await mk('vc-down', rows, { accounts: { linuxLogin: ['root'] } }); const asked = [];
  let vc = () => { throw new Error('vCenter 인증 실패로 이 vCenter 의 수집을 멈췄습니다 — 계정이 잠기지 않게 비밀번호를 고친 뒤 다시 시작하세요'); };
  const api = { guestManagerRefs: async () => null, validateGuestCreds: async (_c, _m, creds) => { asked.push(creds.password); throw fault('InvalidGuestLogin'); } };
  X._setChannelsForTest(() => ({ guest: createGuestChannel({ clientFor: async () => vc(), _api: api, pollMs: 1 }) }));
  await precheck(o.id); for (const t of rows) assert.deepEqual(pre(o.id, t), ['unreachable', 'vc-login'], '예전에는 ‘접속 실패’ 이거나, 정지 문구 때문에 ‘계정 잠금 표지’ 였다'); assert.deepEqual([tries(o.id), asked.length], [0, 0]); assert.match(reasonText('vc-login'), /vCenter 에 로그인하지 못함/);
  // 고쳤다 — 시도 창을 기다리지 않고 후보를 처음부터 넣는다
  vc = () => ({ c: {}, dlHostsOf: () => [] }); await precheck(o.id); for (const t of rows) assert.deepEqual(pre(o.id, t), ['mismatch', 'budget']); assert.deepEqual([asked.length, tries(o.id)], [4, 4], '서버마다 계정당 상한(2번)을 온전히 쓴다');
});

test('① 게스트 작업의 거절은 종류로 가른다 — 게스트에 묻기 전의 거절은 시도가 아니고 까닭이 남는다 · 어디까지 갔는지 모르면 넣은 것으로 센다', async () => {
  const run = async (err, mode = 'precheck') => { const ch = createGuestChannel({ clientFor: async () => ({ c: {}, dlHostsOf: () => [] }), _api: { guestManagerRefs: async () => null, validateGuestCreds: async (c, m, k, o) => { o?.onAsk?.(); throw err; } }, pollMs: 1 }); return { ch, r: await runTarget(ch, linuxT, mode) }; };
  for (const [kind, reason] of [['GuestOperationsUnavailable', 'tools-off'], ['GuestComponentsOutOfDate', 'guest-ops-off'], ['OperationDisabledByGuest', 'guest-ops-off'], ['OperationNotSupportedByGuest', 'guest-ops-off'], ['InvalidPowerState', 'powered-off'],
    ['NoPermission', 'vc-permission'], ['NotAuthenticated', 'vc-login'], ['ManagedObjectNotFound', 'target-gone'], ['InvalidState', 'network'], ['TaskInProgress', 'network']]) {
    const { ch, r } = await run(fault(kind)); assert.deepEqual([r.state, r.reason, r.attempts], ['unreachable', reason, []], kind); assert.equal(sanitizeResults('precheck', [r], [r.key]).get(r.key).reason, reason, '엣지 회신을 거쳐도 남는다');
    assert.equal((await ch.validate(linuxT, 'root', 'v')).sent, false, kind); const v = await verifyTarget(ch, { key: 'k', family: 'linux', moref: 'vm-1', vcenterId: 'vc1', verify: [{ account: 'root', value: 'v', direct: true }] }); assert.deepEqual([v.state, v.unanswered], ['verify-pending', undefined]);
  }
  for (const e of [cut, Object.assign(new Error('GuestAuthManager 를 모름'), { unsupported: true })]) { const { r } = await run(e); assert.deepEqual([r.state, r.reason, r.attempts], ['unreachable', 'network', []]); }
  for (const kind of ['SystemError', 'GuestPermissionDenied']) { const { ch, r } = await run(fault(kind)); assert.deepEqual([r.state, r.attempts], ['unreachable', [{ account: 'root', fp: 'fpfpfpfp1', result: 'unclear' }]], kind); assert.deepEqual(await ch.validate(linuxT, 'root', 'v'), { login: 'error', sent: true }); }
  const lost = await run(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })); assert.deepEqual([lost.r.state, lost.r.attempts], ['unreachable', [{ account: 'root', fp: 'fpfpfpfp1', result: 'lost' }]], '보낸 뒤 끊겼을 수 있다');
  assert.deepEqual((await run(fault('InvalidGuestLogin'))).r.attempts.map((a) => a.result), ['reject', 'reject']);
});

test('① 시한 — vCenter 로그인을 기다리다 지났으면 보내지 않은 것이고, 게스트 인증을 기다리다 지났으면 모르는 것이다', async () => {
  const go = async (o) => { const ac = new AbortController(); const wait = () => { setTimeout(() => ac.abort(), 5); return new Promise((_, no) => { ac.signal.addEventListener('abort', () => no(new Error('aborted'))); }); };
    const ch = createGuestChannel({ clientFor: async () => (o.vc ? wait() : { c: {}, dlHostsOf: () => [] }), _api: { guestManagerRefs: async () => null, validateGuestCreds: (c, m, k, o) => { o?.onAsk?.(); return wait(); } } }); const r = await ch.open(linuxT, 'root', 'v', { signal: ac.signal }); return [r.login, r.sent]; };
  assert.deepEqual(await go({ vc: true }), ['timeout', false]); assert.deepEqual(await go({}), ['timeout', true]);
  const done = AbortSignal.abort(); const ch = createGuestChannel({ clientFor: async () => { throw new Error('부르지 않는다'); } }); assert.deepEqual(await ch.open(linuxT, 'root', 'v', { signal: done }), { login: 'timeout', sent: false }); assert.deepEqual(await ch.validate(linuxT, 'root', 'v', { signal: done }), { login: 'timeout', sent: false });
  assert.deepEqual(await ch.open(linuxT, '-bad', 'v'), { login: 'error', sent: false }); assert.deepEqual(await ch.open({ ...linuxT, moref: '' }, 'root', 'v'), { login: 'error', sent: false });
});

/* ═══ ② 장비는 점검이 읽은 대로 ═══ */

test('② iDRAC — 로그인은 되지만 장비의 로컬 계정이 아니면(디렉터리 계정 등) 사전 점검에서 제외된다 · 계정 칸을 읽지 못한 것은 제외가 아니다', async () => {
  await reset(); const good = idr('d1', 'root'); const away = idr('d2', 'root'); const blind = idr('d3', 'root'); for (const t of [good, away, blind]) put(t, { acc: { root: C[0] } }); const says = new Map([[away.ip, 'missing'], [blind.ip, 'unknown']]);
  const base = B.chan('idrac'); X._setChannelsForTest(() => ({ idrac: { ...base, async open(t, ...a) { const r = await base.open(t, ...a); if (r.session && says.has(t.host)) r.session.probe = async (l) => ({ accounts: Object.fromEntries(l.map((x) => [x, says.get(t.host)])), deviceAccounts: 1 }); return r; } } }));
  const o = await mk('idrac-missing', [good, away, blind], { kind: 'idrac', accounts: { device: 'root' } }); await precheck(o.id);
  assert.deepEqual([good, away, blind].map((t) => pre(o.id, t)), [['pending', ''], ['excluded', 'account-missing'], ['unreachable', 'unknown-local']], "예전에는 셋 다 '통과' 였다 — 없는 계정은 변경을 보낸 뒤에야 실패로 드러났다");
  await plan(o.id); await wave(o.id); assert.deepEqual([good, away, blind].map((t) => (B.servers.get(t.ip).changed || []).length), [1, 0, 0]);
  const t = { ...linuxT, family: 'device', want: { extra: ['ops'] }, plan: {} }; const fake = (accounts) => ({ open: async () => ({ login: 'ok', session: { probe: async () => ({ accounts }), close() {} } }) });
  assert.deepEqual((await runTarget(fake({ root: 'local', ops: 'missing' }), t, 'precheck')).survey.skippedAccounts, [{ account: 'ops', why: 'account-missing' }]); assert.deepEqual((await runTarget(fake({}), t, 'precheck')).survey.accounts, ['root', 'ops'], '계정을 읽지 않는 통로는 로컬로 본다');
});

test('② ESXi — vCenter 계정에 권한이 없다고 읽히면 제외하지 않고 메모로 알린다 · 다음 점검에서 권한이 보이면 메모를 거둔다 · vCenter 쪽 실패는 그 까닭으로', async () => {
  await reset(); const host = { ...lin('h1'), key: 'esxi:vc1:host-1', kind: 'esxi', family: 'device', channel: 'esxi', moref: 'host-1' }; let role = '7'; let boom = null;
  const c = { sc: { authorizationManager: 'AuthorizationManager' }, async callRaw() { return ''; },
    async retrieveObjectProps(type) { if (boom) throw boom; return type === 'HostSystem' ? [{ props: { 'configManager.accountManager': 'ha-localacctmgr-1', 'runtime.connectionState': 'connected', effectiveRole: `<int xsi:type="xsd:int">${role}</int>` } }]
      : [{ props: { roleList: '<AuthorizationRole><roleId>7</roleId><privilege>System.View</privilege></AuthorizationRole><AuthorizationRole><roleId>8</roleId><privilege>Host.Local.ManageUserGroups</privilege></AuthorizationRole>' } }]; } };
  let vc = async () => ({ c }); X._setChannelsForTest(() => ({ esxi: createEsxiChannel({ clientFor: (...a) => vc(...a), directLogin: async () => {} }) }));
  const o = await mk('esxi-role', [host], { kind: 'esxi', candidates: [], accounts: { device: 'root' } }); const again = () => precheck(o.id, { keys: [host.key], all: true }); await precheck(o.id); assert.deepEqual([pre(o.id, host), row(o.id, host).detail], [['pending', ''], O.ESXI_ROLE_MEMO]);
  role = '8'; await again(); assert.deepEqual([pre(o.id, host), row(o.id, host).detail], [['pending', ''], null]); role = 'x'; await again(); assert.equal(row(o.id, host).detail, null, '못 읽은 것은 없음이 아니다');
  boom = fault('NoPermission'); await again(); assert.deepEqual(pre(o.id, host), ['unreachable', 'vc-permission']); boom = fault('ManagedObjectNotFound'); await again(); assert.deepEqual(pre(o.id, host), ['unreachable', 'target-gone']); boom = cut; await again(); assert.deepEqual(pre(o.id, host), ['unreachable', 'network']);
  vc = async () => { throw new Error('이 노드에 그 vCenter 등록이 없습니다'); }; await again(); assert.deepEqual(pre(o.id, host), ['unreachable', 'vc-login']); assert.equal((await op(o.id)).status, 'idle'); assert.equal(R.isRunning(o.id), false);
});

test('② ESXi — 호스트를 묻다 거절된 것은 그 계정의 거부가 아니다 · 호스트에 로그인하기 전에 끝난 확인은 값을 보낸 것이 아니다', async () => {
  const open = (e) => createEsxiChannel({ clientFor: async () => ({ c: { async retrieveObjectProps() { throw e; } } }), directLogin: async () => {} }).open({ moref: 'host-1', vcenterId: 'vc1' }, 'root', '');
  const denied = () => Object.assign(new Error('vCenter 인증 실패(InvalidLogin) — 세션이 끝났습니다'), { authFailed: true }); assert.deepEqual(await open(denied()), { login: 'error', sent: false }, 'vCenter 세션의 문제를 호스트 계정의 거부로 적으면 맞는 후보가 버려진다');
  assert.deepEqual(await open(fault('NoPermission')), { login: 'error', sent: false, code: 'vc-permission' });
  const check = (e, asked = true) => createEsxiChannel({ clientFor: async () => ({ c: {} }), directLogin: async (t, a, p, s, onAsk) => { if (asked) onAsk(); throw e; } }).validate({ host: '10.94.0.9' }, 'root', 'v'); const busy = () => new Error('SOAP 503: 서비스 준비 중');
  assert.deepEqual(await check(busy(), false), { login: 'unreachable', sent: false }); assert.deepEqual(await check(busy()), { login: 'error', sent: true }, '로그인 요청 뒤의 오류는 보낸 것으로 본다'); assert.deepEqual(await check(denied()), { login: 'reject', sent: true });
  // 게스트 통로의 확인도 같다 — vCenter 에 로그인하지 못했으면 게스트에는 아무것도 묻지 않았다
  const g = createGuestChannel({ clientFor: async () => { throw new Error('이 노드에 그 vCenter 등록이 없습니다'); }, _api: { validateGuestCreds: async () => { throw new Error('부르지 않는다'); } } });
  assert.deepEqual(await g.validate(linuxT, 'root', 'v'), { login: 'unreachable', sent: false, code: 'vc-login' });
});

test('② ESXi — 이 노드의 실제 통로도 서비스 정보에서 막히면 보내지 않은 것으로, 로그인에서 막히면 보낸 것으로 알린다', async () => {
  X._setChannelsForTest(null); const real = globalThis.fetch; const src = getDataSource(); setDataSource('live'); let stopAt = ''; const sent = [];
  globalThis.fetch = async (url, o) => { const login = o.body.includes('<Login '); if (login) sent.push(new URL(String(url)).host); if (stopAt === (login ? 'login' : 'info')) return new Response('준비 중', { status: 503 });
    return new Response(login ? '<ok/>' : '<propertyCollector>pc</propertyCollector><sessionManager>sm</sessionManager>', { status: 200 }); };
  const go = async (at) => { stopAt = at; sent.length = 0; const [r] = await X.runBatch({ mode: 'verify', targets: [{ key: 'esxi:vc1:host-9', channel: 'esxi', family: 'device', host: '10.94.0.9', moref: 'host-9', vcenterId: 'vc1', verify: [{ account: 'root', value: 'New#Value1', fp: 'fN', direct: true }] }] }); return [r.state, r.attempts.map((a) => `${a.account}/${a.fp}:${a.result}`), [...sent]]; };
  try {
    assert.deepEqual(await go('info'), ['verify-pending', [], []], '값을 보내기 전에 끝났다 — 시도로 세지 않는다'); assert.deepEqual(await go('login'), ['verify-pending', ['root/fN:unclear'], ['10.94.0.9']]); assert.deepEqual(await go(''), ['changed', ['root/fN:ok'], ['10.94.0.9']]);
  } finally { globalThis.fetch = real; setDataSource(src); }
});

// v3.141 — 비밀번호 일괄 변경 점검 7회차 반증 A: **접속 통로**가 답을 잘못 읽던 것.
//   A-8  이름 풀이가 3초를 넘기면 '시한 초과' · A-15 사내 IPv6(ULA)로 풀리는 이름이 '이 포탈 자신 · 링크로컬' 로 거절됨
//   A-9  이미 끊긴 접속으로 부른 명령(값이 나간 적이 없다)이 '결과 모름' · A-12 만료 안내 · 두 단계 인증이 '인증 거부'
//   A-10 vCenter 가 시작을 거절한 게스트 프로그램이 '결과 모름' · A-11 로그인 계정 자신을 바꾼 뒤의 정리가 옛 값으로 거부를 더 쌓음
//   A-17 연 뒤의 호출이 거부된 것(WinRM · 게스트 · iDRAC — 호출마다 인증한다)이 시도 기록에 남지 않음
// ⚠ 전부 가짜 상대다(이 프로세스 안 · 실기 아님). 실제 DNS 도 묻지 않는다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';

process.env.SSH_HOSTKEY_POLICY = 'observe';   // 가짜 sshd 의 키(관찰 모드 — 승인 없이 붙는다)
delete process.env.SSRF_ALLOW_LOOPBACK;
/** 이름표에 있는 이름만 여기서 푼다(함수면 부르는 쪽이 답할 때까지 기다린다). `ssrfLookup.js` 가 읽히기 전에 바꿔야 한다. */
const NAMES = new Map(); const realLookup = dns.lookup;
dns.lookup = (h, o, cb) => { const v = NAMES.get(h); if (!v) return realLookup(h, o, cb); const say = (list) => (o?.all ? cb(null, list) : cb(null, list[0].address, list[0].family)); return typeof v === 'function' ? v(say, cb) : setImmediate(say, v); };
const ip = (address) => ({ address, family: address.includes(':') ? 6 : 4 });

const need = createRequire(import.meta.url); const { Client, Server, utils } = need('ssh2');
const { withSsh, sshAskKind, isSshAuthError, SSH_LOGIN_EXPIRED } = await import('../src/proxy/sshExec.js');
const { ssrfLookup, makeSsrfLookup, filterAddresses, nameNotResolved } = await import('../src/util/ssrfLookup.js');
const { ipBlockReason, ssrfBlockReason } = await import('../src/util/ssrfBlock.js');
const { createSshChannel, sshLookup } = await import('../src/pwrotate/chSsh.js');
const { createGuestChannel } = await import('../src/pwrotate/chGuest.js');
const { createWinrmChannel } = await import('../src/pwrotate/chWinrm.js');
const { createIdracChannel } = await import('../src/pwrotate/chIdrac.js'); const { neverSent: notSent } = await import('../src/util/notSent.js');
const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js');
const { REASONS, LOGIN } = await import('../src/pwrotate/classify.js');
const { linuxBox, closeBoxes } = await import('./_pwLinuxBox.js');

const OLD = 'Old#Value-1'; const NEW = 'New#Value-2';
const KEY = utils.generateKeyPairSync('ecdsa', { bits: 256 }).private;
const closing = []; after(() => { dns.lookup = realLookup; for (const f of closing) f(); closeBoxes(); });
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

/* ═══ 가짜 sshd ═══ */

/** @param {{auth:(x:object, st:object)=>any, session?:(ok:Function, no:Function, c:object)=>any, run?:(o:object)=>any, algorithms?:object}} o */
async function sshd({ auth, session = null, run = ({ ok }) => { const s = ok(); s.exit(0); s.end(); }, algorithms = undefined }) {
  const st = { sent: [], conns: 0, cmds: 0, stdin: '' }; const open = [];
  const srv = new Server({ hostKeys: [KEY], ...(algorithms ? { algorithms } : {}) }, (c) => {
    st.conns += 1; st.c = c; open.push(c);
    c.on('error', () => {}).on('authentication', (x) => auth(x, st))
      .on('ready', () => c.on('session', (ok, no) => (session ? session(ok, no, c) : ok().on('exec', (o, n) => { st.cmds += 1; run({ ok: o, no: n, c, st }); }))));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); closing.push(() => { srv.close(); for (const c of open) c._sock?.destroy(); });   // 시험이 도중에 실패해도 남은 접속이 프로세스를 붙잡지 않게
  return { st, port: srv.address().port };
}
const mark = (v) => (v === OLD ? '값' : v === '' ? '빈 답' : '다른 값');
/** 비밀번호 방식만 받는 서버. */
const plain = (x, st) => { if (x.method !== 'password') return x.reject(['password']); st.sent.push(mark(x.password)); return x.password === OLD ? x.accept() : x.reject(['password']); };
/** 질문형만 받는 서버 — steps 의 물음을 차례로 낸다('ok' · 'no' 로 끝난다). 답이 틀리면(값도 빈 답도 아님) 거부한다. */
const asks = (...steps) => (x, st) => {
  if (x.method !== 'keyboard-interactive') return x.reject(['keyboard-interactive']);
  let i = 0; const next = () => { const s = steps[i]; i += 1; if (s === 'ok') return x.accept(); if (s === 'no' || s === undefined) return x.reject(['keyboard-interactive']); return x.prompt([s].flat().map((prompt) => ({ prompt, echo: false })), (a) => { for (const v of a || []) st.sent.push(mark(v)); next(); }); };
  return next();
};
const sshT = (s, o = {}) => ({ key: 'x:1', family: 'linux', host: '127.0.0.1', port: s.port, ...o });
const bare = (r) => ({ login: r.login, sent: r.sent, ...(r.code ? { code: r.code } : {}), ...(r.accepted === undefined ? {} : { accepted: r.accepted }) });

/* ═══ A-8 · A-15 이름 풀이 ═══ */

test('A-8 이름이 늦게 풀려도 붙는다 — 접속 시한은 이름이 풀린 뒤부터 잰다(함께 재면 비밀번호를 보낸 뒤에 시한이 걸린다)', async () => {
  const s = await sshd({ auth: plain }); const late = (h, o, cb) => setTimeout(() => (o?.all ? cb(null, [ip('127.0.0.1')]) : cb(null, '127.0.0.1', 4)), 1800);
  assert.equal((await withSsh({ host: 'slow.corp.test', port: s.port, username: 'root', password: OLD, readyTimeout: 1500, lookup: late }, async () => ({ v: 'in' }))).v, 'in');
  assert.deepEqual([s.st.conns, s.st.sent], [1, ['값']]);
});

test('A-8 이 통로의 이름 풀이 시한은 접속 시한(15초)과 같다 — 공용 시한 3초는 그대로 · 시한을 넘긴 오류는 이름 풀이의 것임을 알 수 있다', async (t) => {
  NAMES.set('silent.corp.test', () => {});   // 답하지 않는 DNS
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let mine = null; let common = null; sshLookup('silent.corp.test', { all: true }, (e) => { mine = e; }); ssrfLookup('silent.corp.test', { all: true }, (e) => { common = e; });
  t.mock.timers.tick(3_000); assert.deepEqual([mine, common?.code, common?.dns], [null, 'ETIMEDOUT', true], '공용은 3초에 끝나고 이 통로는 아직 기다린다');
  t.mock.timers.tick(11_999); assert.equal(mine, null); t.mock.timers.tick(1); assert.deepEqual([mine?.code, mine?.dns, nameNotResolved(mine)], ['ETIMEDOUT', true, true]);
});

test('A-8 이름을 풀지 못하면 사유가 dns 이고 시도로 세지 않는다 — 접속의 시한 · 차단된 주소와 섞지 않는다', async () => {
  const ch = (lookup) => createSshChannel({ _withSsh: (creds, fn) => withSsh({ ...creds, lookup }, fn) }); const fail = (o) => (h, _o, cb) => setImmediate(() => cb(Object.assign(new Error('x'), o)));
  const target = { key: 'x:1', family: 'linux', host: 'web01.corp.test', port: 22, tries: [{ account: 'root', fp: 'f1', value: OLD }, { account: 'admin', fp: 'f2', value: OLD }], want: { root: true, login: true, extra: [] } };
  for (const [name, lookup, login] of [['없는 이름', fail({ code: 'ENOTFOUND', syscall: 'getaddrinfo' }), 'unreachable'], ['리졸버의 실패', fail({ code: 'EAI_AGAIN', syscall: 'getaddrinfo' }), 'unreachable'], ['답하지 않는 DNS', makeSsrfLookup({ timeoutMs: 250, lookupImpl: () => {} }), 'timeout']]) {
    assert.deepEqual(bare(await ch(lookup).open(target, 'root', OLD)), { login, sent: false, code: 'dns' }, name);
    const r = await runTarget(ch(lookup), target, 'precheck'); assert.deepEqual([r.state, r.reason, r.attempts], ['unreachable', 'dns', []], name);
  }
  assert.deepEqual(bare(await ch(fail({ code: 'ETIMEDOUT', syscall: 'connect' })).open(target, 'root', OLD)), { login: 'timeout', sent: false }, '접속의 시한은 이름 풀이가 아니다');
  assert.deepEqual(bare(await ch(fail({ code: 'ESSRFBLOCKED' })).open(target, 'root', OLD)), { login: 'unreachable', sent: false, code: 'blocked-address' });
  assert.ok(REASONS.dns && REASONS['more-auth'], '화면이 읽을 문구가 있다'); assert.ok(!LOGIN.includes('dns'), '로그인 판정의 낱말은 늘리지 않는다');
});

test('A-8 이름을 푸는 도중에 거두면 뒤늦게 풀려도 붙지 않는다', async () => {
  const s = await sshd({ auth: plain }); const ac = new AbortController(); let ask; const asked = new Promise((r) => { ask = r; });
  const ch = createSshChannel({ _withSsh: (creds, fn) => withSsh({ ...creds, lookup: (h, o, cb) => ask([o, cb]) }, fn) });
  const p = ch.open(sshT(s, { host: 'web01.corp.test' }), 'root', OLD, { signal: ac.signal }); const [o, cb] = await asked;
  ac.abort(); assert.deepEqual(bare(await p), { login: 'timeout', sent: false });
  if (o?.all) cb(null, [ip('127.0.0.1')]); else cb(null, '127.0.0.1', 4);
  await nap(150); assert.deepEqual([s.st.conns, s.st.sent], [0, []]);
});

test('A-8 주소가 여럿인 이름 — 앞 주소를 250ms 만에 버리지 않게 3초를 준다 · 글자로 적은 주소와 lookup 을 주지 않은 접속은 소켓을 여기서 열지 않는다', async () => {
  const s = await sshd({ auth: plain }); const seen = []; const real = net.connect; net.connect = (...a) => { seen.push(a[0]); return real.apply(net, a); };
  try {
    const cred = { port: s.port, username: 'root', password: OLD }; const lookup = (h, o, cb) => setImmediate(() => (o?.all ? cb(null, [ip('127.0.0.1')]) : cb(null, '127.0.0.1', 4)));
    await withSsh({ ...cred, host: 'web01.corp.test', lookup }, async () => {}); assert.deepEqual(seen.map((x) => [x.host, x.autoSelectFamilyAttemptTimeout, x.lookup === lookup]), [['web01.corp.test', 3000, true]]);
    await withSsh({ ...cred, host: '127.0.0.1', lookup }, async () => {}); await withSsh({ ...cred, host: '127.0.0.1' }, async () => {}); assert.equal(seen.length, 1);
  } finally { net.connect = real; }
});

test('A-8 이름을 푸는 동안의 오류 — 소켓이 먼저 끊기거나 접속 값이 잘못돼도 그 접속만 실패한다(포탈 프로세스가 죽지 않는다)', async () => {
  const s = await sshd({ auth: plain }); const real = net.connect; const cred = { host: 'web01.corp.test', port: s.port, username: 'root', password: OLD };
  net.connect = (...a) => { const x = real.apply(net, a); setImmediate(() => x.destroy(new Error('이른 끊김'))); return x; };
  try { await assert.rejects(withSsh({ ...cred, lookup: () => {} }, async () => {}), /이른 끊김/); } finally { net.connect = real; }
  const lookup = (h, o, cb) => setImmediate(() => (o?.all ? cb(null, [ip('127.0.0.1')]) : cb(null, '127.0.0.1', 4))); let sock; net.connect = (...a) => { sock = real.apply(net, a); return sock; };
  try { await assert.rejects(withSsh({ ...cred, username: 5, lookup }, async () => {}), /username/i); assert.deepEqual([sock.destroyed, s.st.sent], [true, []], '여기서 연 소켓은 여기서 닫는다(ssh2 가 받지 않았다)'); } finally { net.connect = real; sock?.destroy(); }
});

test('A-15 사내 IPv6(ULA)는 이 통로에서만 사내 주소다 — 루프백 · 링크로컬 · 겹쳐 적은 IPv4 · 메타데이터 주소는 켜도 막고, 기본 판정은 그대로다', async () => {
  for (const a of ['fd00::1', 'fc00::1', 'fdab:cdef:1234::9', 'fd00:ec3::254', 'fd20:cf::254', 'fd20:ec2::1']) { assert.match(String(ipBlockReason(a)), /ULA/, a); assert.equal(ipBlockReason(a, { allowUla: true }), null, a); assert.ok(ssrfBlockReason(`https://[${a}]`), `공용 URL 검사는 그대로 — ${a}`); }
  for (const a of ['::1', '::', 'fe80::1', 'febf::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '::ffff:7f00:1', '64:ff9b::7f00:1', 'fd00:ec2::254', 'fd00:c1::a9fe:a9fe', 'fd20:ce::254', '127.0.0.1', '169.254.169.254', '0.0.0.0', 'localhost', 'localhost.']) {
    assert.ok(ipBlockReason(a), a); assert.equal(ipBlockReason(a, { allowUla: true }), ipBlockReason(a), `켜도 같은 까닭으로 막는다 — ${a}`);
  }
  for (const a of ['10.1.2.3', '172.16.0.9', '192.168.0.7', '::ffff:10.1.2.3', '2001:db8::5']) assert.equal(ipBlockReason(a, { allowUla: true }), ipBlockReason(a), a);
  assert.deepEqual(['fd00::1', '10.1.2.3'].map(ipBlockReason).map(Boolean), [true, false], '배열의 map 에 그대로 넘겨도 켜지지 않는다');
  // 여러 주소 — 사내 IPv6 는 다른 주소가 하나도 없을 때만 남긴다(지금 되던 IPv4 접속에 끼어들지 않는다)
  const kept = (list, o) => filterAddresses(list.map(ip), o).allowed.map((x) => x.address);
  assert.deepEqual([kept(['fd00::1', '10.1.2.3'], { allowUla: true }), kept(['fd00::1', '::1', 'fe80::2'], { allowUla: true }), kept(['fd00:ec2::254', '::1'], { allowUla: true }), kept(['fd00::1'])], [['10.1.2.3'], ['fd00::1'], [], []]);
  // 실제 두 인스턴스
  NAMES.set('ula.corp.test', [ip('fd00::1')]); NAMES.set('self.corp.test', [ip('127.0.0.1')]); NAMES.set('meta.corp.test', [ip('169.254.169.254')]); NAMES.set('self6.corp.test', [ip('::1'), ip('fe80::1')]);
  const by = (look, h) => new Promise((r) => { look(h, { all: true }, (e, v) => r(e ? e.code : v.map((x) => x.address))); });
  assert.deepEqual(await Promise.all(['ula', 'self', 'meta', 'self6'].map((h) => by(sshLookup, `${h}.corp.test`))), [['fd00::1'], 'ESSRFBLOCKED', 'ESSRFBLOCKED', 'ESSRFBLOCKED']);
  assert.equal(await by(ssrfLookup, 'ula.corp.test'), 'ESSRFBLOCKED', '다른 기능이 쓰는 공용 이름 풀이는 그대로 막는다');
  let given; await createSshChannel({ _withSsh: async (creds) => { given = creds; throw new Error('x'); } }).open({ host: 'a.corp.test', port: 22 }, 'root', OLD);
  assert.deepEqual([given.lookup === sshLookup, given.strictLogin, given.singlePasswordAttempt], [true, true, true], '통로가 넘기는 것');
});

/* ═══ A-9 끊긴 접속 ═══ */

test('A-9 표준 입력이 한 바이트도 나가지 않은 실패에만 표지가 붙는다 — 이미 끊김 · 채널이 열리지 않음은 notStarted, 요청 뒤의 끊김 · 거절은 noInput 만, 값을 받은 뒤의 끊김은 둘 다 없다', async () => {
  const flags = (e) => [e.notStarted === true, e.noInput === true]; const cred = (s) => ({ host: '127.0.0.1', port: s.port, username: 'root', password: OLD });
  const fails = async (o, { before = async () => {}, stdin = `${NEW}\n` } = {}) => { const s = await sshd({ auth: plain, ...o }); const e = await withSsh(cred(s), async (sh) => { await before(s); return sh.exec('cat', 5000, stdin == null ? {} : { stdin }); }).then(() => null, (x) => x); assert.ok(e, '실패해야 한다'); return { e, s }; };
  const cutNow = async (s) => { s.st.c.end(); await nap(150); };
  const closed = await fails({}, { before: cutNow }); assert.deepEqual([flags(closed.e), closed.s.st.cmds], [[true, true], 0], '이미 끊긴 접속');
  assert.deepEqual(flags((await fails({ session: (ok, no) => no() })).e), [true, true], '채널을 거절');
  assert.deepEqual(flags((await fails({ session: (ok, no, c) => c._sock.destroy() })).e), [true, true], '채널을 여는 도중에 끊김');
  for (const [name, run] of [['명령을 거절', ({ no }) => no()], ['요청을 받고 끊음', ({ c }) => c._sock.destroy()]]) { const r = await fails({ run }); assert.deepEqual([flags(r.e), r.s.st.cmds], [[false, true], 1], `${name} — 돌았는지는 모르지만 값은 나가지 않았다`); }
  // 표준 입력을 주지 않는 호출(다른 기능)의 오류는 그대로다
  for (const o of [{}, { run: ({ no }) => no() }]) assert.deepEqual(flags((await fails(o, { stdin: null, before: o.run ? undefined : cutNow })).e), [false, false]);
  // 값이 나간 뒤에 끊겼다 — 던지지 않고 끝 코드가 없는 결과다(변경의 판정이 '결과 모름' 으로 읽는다)
  const s = await sshd({ auth: plain, run: ({ ok, c, st }) => { const x = ok(); x.on('data', (d) => { st.stdin += d; c._sock.destroy(); }); } });
  const r = await withSsh(cred(s), (sh) => sh.exec('cat', 5000, { stdin: `${NEW}\n` })).catch((e) => e); assert.deepEqual([flags(r), s.st.stdin.includes(NEW)], [[false, false], true]);
});

test('A-9 표지는 ssh2 의 문구로 단다 — 모르는 문구에는 notStarted 를 달지 않는다 · 그 문구가 지금 ssh2 에 그대로 있다', async () => {
  const src = ['client', 'utils'].map((f) => fs.readFileSync(need.resolve(`ssh2/lib/${f}.js`), 'utf8')).join('\n'); const s = await sshd({ auth: plain }); const real = Client.prototype.exec;
  try {
    for (const [msg, no] of [['Not connected', true], ['No free channels available', true], ['Channel is not open', true], ['No response from server', true], ['(SSH) Channel open failure', true], ['Unable to exec', false]]) {
      assert.ok(src.includes(msg), `ssh2 의 문구가 바뀌었다 — ${msg}`); Client.prototype.exec = (cmd, cb) => { setImmediate(cb, new Error(msg)); };
      const e = await withSsh({ host: '127.0.0.1', port: s.port, username: 'root', password: OLD }, (sh) => sh.exec('cat', 5000, { stdin: 'x\n' })).then(() => null, (x) => x); assert.deepEqual([e.message, e.notStarted === true, e.noInput], [msg, no, true]);
    }
  } finally { Client.prototype.exec = real; }
});

test('A-9 SSH 통로의 변경 — 새 값이 나가지 않았으면 미변경(접속 실패)이고, 나간 뒤의 끊김만 결과 모름이다', async () => {
  const change = async (o, before = async () => {}) => { const s = await sshd({ auth: plain, ...o }); const r = await createSshChannel().open(sshT(s), 'root', OLD); assert.equal(r.login, 'ok'); await before(s); const c = await r.session.change({ escalation: 'root', account: 'root', newValue: NEW, self: true }); await r.session.close(); return c; };
  assert.deepEqual(await change({}, async (s) => { s.st.c.end(); await nap(150); }), { ok: false, code: 'network' });
  for (const run of [({ no }) => no(), ({ c }) => c._sock.destroy()]) assert.deepEqual(await change({ run }), { ok: false, code: 'network', blank: true }, '요청은 나갔다 — 빈 입력으로 돌았을 수 있다');
  assert.deepEqual(await change({ run: ({ ok, c }) => { ok().on('data', () => c._sock.destroy()); } }), { ok: false, unknown: true });
  // 표지가 없는 오류는 삼키지 않는다(값의 형식 등 — 엔진이 가른다)
  const s = await sshd({ auth: plain }); const r = await createSshChannel().open(sshT(s), 'root', OLD); await assert.rejects(r.session.change({ escalation: 'root', account: 'root', newValue: 'a\nb', self: true }), (e) => e.code === 'PW_BAD_VALUE'); await r.session.close();
});

/** 명령을 가짜 서버(_pwLinuxBox)의 셸에서 실제로 돌리는 sshd. `on.cut()` 이 참인 명령은 요청만 받고 **빈 입력으로** 돌린 뒤 답 없이 끊는다(실제 sshd 는 표준 입력을 기다리지 않고 시작한다). */
const boxd = (box, on) => sshd({
  auth: (x) => (x.method === 'password' && box.value(x.username) === x.password ? x.accept() : x.reject(['password'])),
  session: (ok, no, c) => ok().on('exec', async (o, n, i) => {
    if (on.cut()) { await box.sh.exec(i.command, 0, { stdin: '' }); c._sock.destroy(); return; }
    const s = o(); let b = ''; const go = async () => { const r = await box.sh.exec(i.command, 0, { stdin: b }); s.write(r.stdout); s.stderr.write(r.stderr); s.exit(r.code ?? 0); s.end(); };
    if (i.command.includes('PWR end')) go(); else s.on('data', (d) => { b += d; }).on('end', go);   // 점검은 표준 입력을 주지 않는다(끝도 알리지 않는다)
  }),
});

test('A-9 엔진까지 이어서 — 요청은 닿았는데 답이 오지 않은 명령은 서버가 빈 입력으로 돌렸을 수 있다: 승격의 거부 하나를 답 없는 시도로 적는다 · 요청도 나가지 않았으면 적지 않는다', async () => {
  const pw = { root: 'Root#0001', admin: 'Admin#0001' }; const plan = { root: 'Root#New-2', admin: 'Admin#New-2' };
  /** nth = root 의 변경부터 몇 번째 명령에서 끊는가(1 = 변경 · 2 = 그 확인 · 0 = 변경을 부르기 직전에 이미 끊김) */
  const change = async (conf, nth) => {
    const box = linuxBox(conf); const on = { left: -1, cut() { return this.left > 0 && (this.left -= 1) === 0; } }; const s = await boxd(box, on);
    const t = sshT(s, { tries: [{ account: 'admin', fp: 'fA', value: pw.admin }], rootTries: [{ fp: 'fR', value: pw.root }], want: { root: true, login: true, extra: [] }, plan });
    const r = await runTarget(createSshChannel(), t, 'change', { onSent: async (a) => { if (a !== 'root') return; if (nth) on.left = nth; else { s.st.c.end(); await nap(150); } } });
    return [r.accounts.map((a) => `${a.account}:${a.state}`), r.attempts.filter((a) => a.result !== 'ok').map((a) => `${a.account}/${a.fp}:${a.result}`), box.fails('root'), box.fails('admin')];
  };
  assert.deepEqual(await change({ sudo: 'none' }, 1), [['root:failed', 'admin:pending'], ['su:root/fR:lost'], 1, 0], 'su — 변경');
  assert.deepEqual(await change({}, 1), [['root:failed', 'admin:pending'], ['admin/fA:lost'], 0, 1], 'sudo — 변경');
  assert.deepEqual(await change({}, 2), [['root:changed', 'admin:failed'], ['admin/fA:lost'], 0, 1], 'sudo — 해시 대조');
  for (const conf of [{ sudo: 'none' }, {}]) assert.deepEqual(await change(conf, 0), [['root:failed', 'admin:pending'], [], 0, 0], '요청도 나가지 않음');
  // 재검증 — 경유 계정의 sudo 로 하는 해시 대조(마지막 명령)
  const verify = async (at) => { let n = 0; const box = linuxBox({}); const s = await boxd(box, { cut: () => (n += 1) === at }); const r = await verifyTarget(createSshChannel(), sshT(s, { verify: [{ account: 'root', value: pw.root, fp: 'fR' }], via: { account: 'admin', value: pw.admin, fp: 'fA' }, sudoSelf: true })); return { n, r, fails: box.fails('admin') }; };
  const att = (r) => r.attempts.map((a) => `${a.account}/${a.fp}:${a.result}`);
  const whole = await verify(0); assert.deepEqual([whole.r.state, att(whole.r), whole.fails], ['changed', ['admin/fA:ok'], 0]);
  const cut = await verify(whole.n); assert.deepEqual([cut.r.state, att(cut.r), cut.fails], ['verify-pending', ['admin/fA:ok', 'admin/fA:lost'], 1]);
});

/* ═══ A-12 비밀번호 하나로 끝나지 않는 로그인 ═══ */

const CUR = 'You are required to change your password immediately (administrator enforced).\nCurrent password: ';
const partial = (next) => (x, st) => { if (x.method !== 'password') return x.reject(['password']); st.sent.push(mark(x.password)); return x.password === OLD ? x.reject(next, true) : x.reject(['password']); };

test('A-12 만료 안내 · 두 단계 인증은 거부가 아니다 — 답하지 않고 끊고, 서버가 값을 받아들인 것이 분명할 때만 accepted 다', async () => {
  const expired = { login: 'error', sent: true, code: 'password-expired' }; const more = { login: 'more-auth', sent: true, code: 'more-auth' }; const yes = { accepted: true };
  const unsure = { login: 'error', sent: true, code: 'more-auth' };   // 보냈는데 맞았는지 모른다 — 'more-auth' 로 두면 주기 재검증이 '맞은 값' 으로 읽어 다시 보낸다(main 19회차 · chSsh.js openFailed ②)
  for (const [name, auth, want, got] of [
    ['만료 — 현재 비밀번호를 다시 묻는다', asks('Password: ', CUR, 'New password: ', 'Retype new password: ', 'no'), { ...expired, ...yes }, ['값']],
    ['만료 — 곧바로 새 비밀번호를 묻는다', asks('Password: ', 'New password: ', 'no'), { ...expired, ...yes }, ['값']],
    ['만료 — 옛 문구 · 우리말', asks('암호: ', '(현재) UNIX 암호: ', '새 UNIX 암호: ', 'no'), { ...expired, ...yes }, ['값']],
    ['인증번호를 이어서 묻는다(비밀번호가 맞았는지는 말해 주지 않는다)', asks('Password: ', 'Verification code: ', 'no'), unsure, ['값']],
    ['우리가 모르는 말의 다른 물음', asks('Hasło: ', 'Nowe hasło: ', 'no'), unsure, ['값']],
    ['우리가 모르는 말의 물음은 첫 물음과 같은 글이어도 둘째 대화부터 답하지 않는다(비밀번호 물음 · 빈 물음에만 답한다)', asks('Hasło: ', 'Hasło: ', 'ok'), unsure, ['값']],
    ['비밀번호를 셋째로 묻는다 — 한 로그인에 비밀번호는 둘까지다(답 상한)', asks('Password: ', 'LDAP Password: ', 'Password: ', 'ok'), unsure, ['값', '값']],
    ['한 번에 비밀번호를 셋 묻는다 — 아무것도 보내지 않는다', asks(['Password: ', 'Password: ', 'Password: '], 'ok'), { login: 'more-auth', sent: false, code: 'more-auth' }, []],
    ['비밀번호와 인증번호를 한 번에 묻는다 — 아무것도 보내지 않는다', asks(['Password: ', 'Verification code: '], 'no'), { login: 'more-auth', sent: false, code: 'more-auth' }, []],
    ['처음부터 새 비밀번호를 묻는다 — 아무것도 보내지 않는다', asks('New password: ', 'no'), { login: 'error', sent: false, code: 'password-expired' }, []],
    ['비밀번호를 받아들이고 질문형도 요구', partial(['keyboard-interactive']), { ...more, ...yes }, ['값']],
    ['비밀번호를 받아들이고 공개키도 요구', partial(['publickey']), { ...more, ...yes }, ['값']],
    ['비밀번호 방식의 만료(새 비밀번호를 정하라는 답) — 규격이 맞은 값까지 약속하지는 않는다', (x, st) => { if (x.method !== 'password') return x.reject(['password']); st.sent.push(mark(x.password)); return x.requestChange('Password expired', () => {}); }, expired, ['값']],
    // 그대로 되어야 하는 것
    ['보낸 것이 없는데 부분 성공이라고 답하는 서버 — 남은 방식으로 이어 간다', (x, st) => (x.method === 'none' ? x.reject(['password'], true) : plain(x, st)), { login: 'ok', sent: true }, ['값']],
    ['보낸 것이 없는데 부분 성공이라고 답한 서버가 값을 거부한다 — 거부다(그 부분 성공은 비밀번호가 맞다는 뜻이 아니다)', (x, st) => { if (x.method !== 'password') return x.reject(['password'], true); st.sent.push(mark(x.password)); return x.reject(['password']); }, { login: 'reject', sent: true }, ['값']],
    ['모듈마다 한 번씩 묻는다(LDAP)', asks('Password: ', 'Password: ', 'ok'), { login: 'ok', sent: true }, ['값', '값']],
    ['낯선 첫 물음 뒤의 비밀번호 물음에는 답하고(둘), 셋째 물음에서 그친다', asks('Hasło: ', 'LDAP Password: ', 'Hasło: ', 'ok'), unsure, ['값', '값']],
    ['물음에 서버 이름이 들어 있다 — 이름의 낱말은 보지 않는다', asks('Password for admin@code-01.corp.test: ', 'ok'), { login: 'ok', sent: true }, ['값']],
    ['비워 둬도 되는 둘째 물음(SSSD) — 비밀번호만 넣고 비워 둔다', asks(['First Factor: ', 'Second Factor (optional): '], 'ok'), { login: 'ok', sent: true }, ['값', '빈 답']],
    ['비워 둬도 되는 물음만 묻고 받아 준다 — 비밀번호를 넣은 적이 없다: 맞은 값이 아니다(묻지 않고 받아 준 것과 같다)', asks('Second Factor (optional): ', 'ok'), { login: 'pw-unasked', sent: false }, ['빈 답']],
    ['비워 둬도 되는 물음만 묻고 거절한다 — 그 값의 거부가 아니다', asks('Second Factor (optional): ', 'no'), { login: 'no-password', sent: false, code: 'no-password-login' }, ['빈 답']],
    ['비워 둬도 되는 물음 다음에 인증번호를 묻는다 — 보낸 것이 없다', asks('Second Factor (optional): ', 'Verification code: ', 'no'), { login: 'more-auth', sent: false, code: 'more-auth' }, ['빈 답']],
    ['비워 둬도 되는 물음 다음에 비밀번호를 묻는다 — 그때 넣은 것이 보낸 것이다', asks('Second Factor (optional): ', 'Password: ', 'ok'), { login: 'ok', sent: true }, ['빈 답', '값']],
    ['고정 안내가 붙은 둘째 물음 — 만료도, 맞은 값도 아니다', asks('Password: ', 'Passwords must be changed every 90 days.\nPassword: ', 'no'), { login: 'reject', sent: true }, ['값', '값']],
    ['다시 넣으라는 물음 — 맞은 값이 아니다', asks('Password: ', 'Re-enter password: ', 'no'), { login: 'reject', sent: true }, ['값', '값']],
  ]) { const s = await sshd({ auth }); const r = await createSshChannel().open(sshT(s), 'admin', OLD); assert.deepEqual([bare(r), s.st.sent], [want, got], name); await r.session?.close(); }
  const s = await sshd({ auth: partial(['publickey']) }); assert.deepEqual(bare(await createSshChannel().open(sshT(s), 'admin', 'wrong')), { login: 'reject', sent: true }, '틀린 값은 그대로 거부다');
});

test('A-12 로그인 계정이 아닌 계정의 확인 — 서버가 값을 받아들였으면 맞음이고, 그렇지 않은 갈래는 맞다고 하지 않는다', async () => {
  const v = async (auth, pw = OLD) => { const s = await sshd({ auth }); return createSshChannel().validate(sshT(s), 'admin', pw); };
  // 까닭(code)까지 넘긴다 — 두 단계 인증은 값이 맞아도 서버의 실패 하나로 남는다(엔진의 비용 표가 이것으로 가른다)
  assert.deepEqual(await v(partial(['publickey'])), { login: 'more-auth', sent: true, code: 'more-auth', accepted: true }); assert.deepEqual(await v(asks('Password: ', CUR, 'no')), { login: 'error', sent: true, code: 'password-expired', accepted: true });
  assert.deepEqual(await v(asks('Password: ', 'Verification code: ', 'no')), { login: 'error', sent: true, code: 'more-auth' }, '보낸 뒤 다른 것을 물었다 — 맞았는지 모른다'); assert.deepEqual(await v(partial(['publickey']), 'wrong'), { login: 'unknown', sent: true });
});

test('A-12 엔진 — 두 단계 인증인 계정에는 남은 후보를 넣지 않고 다른 계정으로 간다: 맞은 값도 서버의 실패 하나로 적고(PAM 이 끝까지 가지 않는다), 들어갈 길이 없으면 그 까닭으로 말한다', async () => {
  const s = await sshd({ auth: (x, st) => { if (x.method !== 'password') return x.reject(['password']); st.sent.push(`${x.username}:${mark(x.password)}`); return x.username === 'admin' && x.password === OLD ? x.reject(['keyboard-interactive'], true) : x.reject(['password']); } });
  const t = sshT(s, { tries: [['admin', OLD], ['admin', 'second'], ['ops', OLD]].map(([account, value], i) => ({ account, fp: `f${i}`, value })), want: { root: true, login: true, extra: [] } });
  const r = await runTarget(createSshChannel(), t, 'precheck');
  assert.deepEqual([r.state, r.reason, r.attempts, s.st.sent], ['unreachable', 'more-auth', [{ account: 'admin', fp: 'f0', result: 'lost', by: 'more' }, { account: 'ops', fp: 'f2', result: 'reject' }], ['admin:값', 'ops:값']]);
});

test('A-12 켜지 않은 접속(다른 기능)은 예전 그대로다 — 물음마다 같은 비밀번호로 답하고, 나오는 오류도 인증 실패다 · 한 번만 모드는 비밀번호로 둘까지만 답한다(답 상한 — main 28회차)', async () => {
  const s = await sshd({ auth: asks('Password: ', CUR, 'New password: ', 'no') }); const cred = { host: '127.0.0.1', port: s.port, username: 'admin', password: OLD };
  for (const [o, code, sent] of [[{}, undefined, ['값', '값', '값']], [{ singlePasswordAttempt: true }, 'SSH_ASK_CAP', ['값', '값']]]) { s.st.sent.length = 0; const e = await withSsh({ ...cred, ...o }, async () => {}).then(() => null, (x) => x); assert.deepEqual([isSshAuthError(e), e.code, s.st.sent.slice(0, 3)], [true, code, sent]); }
  const p = await sshd({ auth: partial(['publickey']) }); const e = await withSsh({ ...cred, port: p.port, singlePasswordAttempt: true }, async () => {}).then(() => null, (x) => x); assert.deepEqual([isSshAuthError(e), e.code], [true, undefined]);
  const o = await sshd({ auth: asks(['First Factor: ', 'Second Factor (optional): '], 'ok') }); await withSsh({ ...cred, port: o.port }, async () => {}); assert.deepEqual(o.st.sent, ['값', '값'], '비워 둬도 되는 물음에도 예전처럼 답한다');
});

test('A-12 켠 접속의 만료 오류는 인증 실패로 읽히지 않는다 — 자격증명이 틀린 것이 아니다(계정 정지로 이어지지 않게) · 진단 글에도 인증 실패를 덧붙이지 않는다 · 두 단계 인증의 오류는 표지로 가른다', async () => {
  const s = await sshd({ auth: asks('Password: ', CUR, 'New password: ', 'no') }); const n = await sshd({ auth: asks('New password: ', 'no') }); const cred = { host: '127.0.0.1', username: 'admin', password: OLD };
  const err = async (port, say = []) => { const x = await withSsh({ ...cred, port, singlePasswordAttempt: true, strictLogin: true, trace: (m) => say.push(m) }, async () => {}).then(() => null, (y) => y); await nap(50); return x; };
  // 마지막은 보낸 값이 없다 — 맞았다고 하지 않는다
  for (const [port, yes] of [[s.port, true], [n.port, undefined]]) { const say = []; const x = await err(port, say);
    assert.deepEqual([x.code, x.accepted, isSshAuthError(x), /(?:인증|로그인) 실패|authentication/i.test(x.message), say.filter((m) => /SSH 오류|authentication/i.test(m))], [SSH_LOGIN_EXPIRED, yes, false, false, []]); }
  // 두 단계 인증 — 오류의 꼴은 켜지 않은 접속과 같은 인증 실패다(거부로 멈추는 다른 호출부가 같은 것을 본다). 값이 맞았는지는 표지가 말하고 통로(chSsh.js openFailed)가 그 표지로 가른다
  const p = await err((await sshd({ auth: partial(['publickey']) })).port); assert.deepEqual([p.code, p.partialAuth, p.pwVerdictUnknown, p.accepted, isSshAuthError(p)], [undefined, true, undefined, undefined, true], '부분 성공 — 보낸 값은 맞았다');
  const q = await err((await sshd({ auth: asks('Password: ', 'Verification code: ', 'no') })).port); assert.deepEqual([q.code, q.partialAuth, q.pwVerdictUnknown, q.accepted, isSshAuthError(q)], ['SSH_SECOND_FACTOR_UNSURE', undefined, true, undefined, true], '보낸 뒤 다른 것을 물음 — 맞았는지 모른다');
});

test('A-8 · A-12 구형 알고리즘만 받는 서버에 한 번 더 붙을 때도 같은 이름 풀이 · 같은 로그인 규칙이다', async () => {
  const s = await sshd({ auth: asks('Password: ', 'New password: '), algorithms: { kex: ['diffie-hellman-group1-sha1'] } }); let asked = 0;
  const lookup = (h, o, cb) => { asked += 1; setImmediate(() => (o?.all ? cb(null, [ip('127.0.0.1')]) : cb(null, '127.0.0.1', 4))); };
  const ch = createSshChannel({ _withSsh: (creds, fn) => withSsh({ ...creds, lookup }, fn) });
  assert.deepEqual(bare(await ch.open(sshT(s, { host: 'old.corp.test' }), 'root', OLD)), { login: 'error', sent: true, code: 'password-expired', accepted: true });
  assert.deepEqual([asked, s.st.sent], [2, ['값']], '두 번 붙었고(협상 실패 뒤 한 번 더) 비밀번호는 한 번만 갔다');
});

test('A-12 물음의 종류(sshAskKind) — 물음 줄만 본다', () => {
  const first = 'Password:';
  for (const [list, o, want] of [
    [['Password: '], {}, 'password'], [['암호: '], {}, 'password'], [['Hasło: '], {}, 'password'], [[''], {}, 'password'], [[undefined], {}, 'password'], [['First Factor: ', 'Second Factor (optional): '], {}, 'password'],
    [['Password & verification code: '], {}, 'more'], [["One-time password (OATH) for `root': "], {}, 'more'], [['Password: ', 'Second Factor: '], {}, 'more'], [['Passcode: '], {}, 'more'], [['인증번호: '], {}, 'more'], [['새 암호: '], {}, 'change'],
    [['Password: '], { first }, 'password'], [['LDAP Password: '], { first }, 'password'], [['Hasło: '], { first: 'Hasło:' }, 'password'], [['Passwords must be changed every 90 days. Password: '], { first }, 'password'], [['Password expires in 3 days. Password: '], { first }, 'password'],
    [["root's Old password: "], { first }, 'change'], [["root's New password: "], { first }, 'change'], [['Your password has expired. Choose a new one: '], { first }, 'change'], [['현재 암호: '], { first }, 'change'], [['새  암호 재입력: '], { first }, 'change'],
    [['Password for root@code-01.corp.test: '], {}, 'password'], [['Password for root@new-token.corp.test: '], { first }, 'password'], [["YubiKey for `root': "], {}, 'more'], [['Verification code for root@db-01.corp.test: '], {}, 'more'],
    [['Current password: '], {}, 'password'], [['Response: '], { first }, 'more'], [['Token code: '], { first }, 'more'],
  ]) assert.equal(sshAskKind(list, o), want, JSON.stringify([list, o]));
});

/* ═══ 가짜 vCenter 게스트(호출마다 인증 · 거부를 센다) — 진짜 chGuest.js · guestops.js 를 그대로 돌린다 ═══ */

const soap = (type) => Object.assign(new Error(`SOAP 500: ${type}`), { fault: type });
const cutOff = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET', syscall: 'read' }) });
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const cell = (x, t) => { const a = x.indexOf(`<${t}`); const b = x.indexOf('>', a) + 1; return a < 0 ? '' : unesc(x.slice(b, x.indexOf(`</${t}>`, b))); };
/** on(op, xml, G, when) — 'before'(인증 앞) · 'after'(그 일을 한 뒤)에 오류를 돌려주면 그 호출이 그 오류로 끝난다. idle = 프로그램이 뜨기만 하고 끝나지 않는다(스크립트는 아직 돌지 않았다). */
async function guest({ on = null, runMs = 400, windows = false, idle = false } = {}) {
  const G = { pw: { root: OLD, admin: OLD }, files: new Map(), dirs: new Set(), refused: 0, ops: [], on: null, told: 0 };
  const srv = http.createServer((q, s) => { const p = new URL(q.url, 'http://x').searchParams.get('p'); const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { if (q.method === 'PUT') G.files.set(p, Buffer.concat(b).toString()); s.writeHead(200); s.end(q.method === 'GET' ? G.files.get(p) || '' : ''); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); closing.push(() => { srv.closeAllConnections?.(); srv.close(); }); const base = `http://127.0.0.1:${srv.address().port}`;
  /** 스크립트 — 값 파일을 읽고 지운 뒤 `계정:값` 줄(Windows 는 둘째 줄)을 적용하고 표지를 남긴다. */
  G.run = (args) => {
    if (windows) {
      const [, bat, o, e] = /\/c "([^"]+)" 1>"([^"]+)" 2>"([^"]+)"/.exec(args); const ps = G.files.get(/-File "([^"]+)"/.exec(G.files.get(bat))?.[1]) || ''; const f = /\$f = '([^']+)'/.exec(ps)?.[1]; const a = /WinNT:\/\/\.\/([^,]+),user/.exec(ps)?.[1];
      const L = (G.files.get(f) || '').split('\r\n'); G.files.delete(f); if (a in G.pw && L[1]) G.pw[a] = L[1]; G.files.set(o, 'PWR change=ok\r\nPWR end\r\n'); G.files.set(e, ''); return;
    }
    const p = /\bsh (\/tmp\/portal-pwr-[^\s;]+\.sh)/.exec(args)?.[1]; const sh = G.files.get(p) || ''; const inP = /exec 3< '([^']+)'/.exec(sh)?.[1]; const val = G.files.get(inP) || ''; G.files.delete(inP); G.files.delete(p);
    let done = false; if (sh.includes('chpasswd')) for (const l of val.split('\n')) { const i = l.indexOf(':'); if (i > 0 && l.slice(0, i) in G.pw) { G.pw[l.slice(0, i)] = l.slice(i + 1); done = true; } }
    const out = /1>(\S+\/cmd\.out)/.exec(args)?.[1]; if (out) { G.files.set(out, done ? '\nPWR go\nPWR rc=0\nPWR hash=changed\n' : ''); G.files.set(out.replace(/out$/, 'err'), ''); }
  };
  class Vc { // 진짜 클라이언트처럼 숨은 칸(#)을 쓴다 — 감싼 것이 원본에 묶이지 않으면 던진다
    #n = 0; vc = { host: base }; sc = { guestOperationsManager: 'gom' }; signal = null; holdLogout() { this.#n += 1; }
    async retrieveObjectProps() { this.#n += 1; return [{ props: { processManager: 'pm-1', fileManager: 'fm-1', authManager: 'am-1' } }]; }
    async callRaw(xml) {
      this.#n += 1; const op = /^<(\w+)/.exec(xml)[1]; const user = cell(xml, 'username'); G.ops.push(op);
      const stop = (when) => { const e = G.on?.(op, xml, G, when); if (e instanceof Error) throw e; };
      stop('before'); if (G.pw[user] !== cell(xml, 'password')) { G.refused += 1; throw soap('InvalidGuestLogin'); }
      let r = '<ok/>';
      if (op === 'InitiateFileTransferToGuest') r = `<returnval>${base}/f?p=${encodeURIComponent(cell(xml, 'guestFilePath'))}</returnval>`;
      else if (op === 'InitiateFileTransferFromGuest') { const p = cell(xml, 'guestFilePath'); r = `<returnval><size>${(G.files.get(p) || '').length}</size><url>${base}/f?p=${encodeURIComponent(p)}</url></returnval>`; }
      else if (op === 'MakeDirectoryInGuest') G.dirs.add(cell(xml, 'directoryPath'));
      else if (op === 'DeleteFileInGuest') { if (!G.files.delete(cell(xml, 'filePath'))) throw soap('FileNotFound'); }
      else if (op === 'DeleteDirectoryInGuest') { const d = cell(xml, 'directoryPath'); G.dirs.delete(d); for (const f of [...G.files.keys()]) if (f.startsWith(`${d}/`)) G.files.delete(f); }
      else if (op === 'StartProgramInGuest') { if (!idle) await G.run(cell(xml, 'arguments')); r = '<returnval>101</returnval>'; }
      else if (op === 'ListProcessesInGuest') r = `<returnval>${idle ? '' : '<endTime>x</endTime><exitCode>0</exitCode>'}</returnval>`;
      stop('after'); return r;
    }
  }
  const c = new Vc(); const ch = createGuestChannel({ clientFor: async () => ({ c, dlHostsOf: () => [] }), pollMs: 2, runMs });
  const T = { key: 'vm:1', family: windows ? 'windows' : 'linux', moref: 'vm-1', vcenterId: 'vc1' };
  /** 열고 → 바꾸고 → (엔진처럼) 새 값으로 열어 보고 → 맞으면 rekey → 닫는다. */
  const go = async ({ account = 'root', login = 'root', confirm = true } = {}) => {
    const o = await ch.open(T, login, OLD, { onLoginReject: () => { G.told += 1; } }); assert.equal(o.login, 'ok'); G.on = on; const self = account === login; let r;
    try { r = await o.session.change({ escalation: login === 'root' ? 'root' : 'sudo', loginPw: OLD, account, newValue: NEW, oldValue: OLD, self }); } catch (e) { r = { threw: true, notStarted: e.notStarted === true }; }
    const told = G.told; const held = G.files.size + G.dirs.size; let v = null; if (confirm && (r.ok || r.unknown || r.threw)) { v = await ch.open(T, account, NEW); if (v.login === 'ok' && self) o.session.rekey(NEW); await v.session?.close(); }
    await o.session.close(); const calls = G.ops.length; await o.session.close(); assert.equal(G.ops.length, calls, '두 번 닫아도 더 보내지 않는다');
    return { r, v: v && v.login, changed: G.pw[account] === NEW, refused: G.refused, told: G.told, toldBeforeClose: told, secret: [...G.files.keys()].filter((p) => p.endsWith('.in')).length, left: G.files.size + G.dirs.size, leftBeforeClose: held };
  };
  return { G, T, ch, go };
}
const atStart = (e, when = 'before') => (op, _x, _G, w) => (op === 'StartProgramInGuest' && w === when ? e() : null);
const UNKNOWN = { threw: true, notStarted: false };
/** 표에 적은 칸만 견준다. */
const like = (got, want, msg) => assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, got[k]])), want, msg);

/** 시작부터 그 뒤의 모든 호출이 거절된다(올린 파일을 지우는 것도) — 뒤의 것은 later(기본은 같은 까닭). */
const fromStart = (e, later = e) => { let down = false; return (op, _x, _G, w) => { if (op === 'StartProgramInGuest' && w === 'before') { down = true; return e(); } return down ? later() : null; }; };

test('A-10 vCenter 가 시작 요청을 거절하면 미변경이다 — 새 값을 넣어 보지 않고, 올린 파일을 지우고, 까닭을 말한다', async () => {
  for (const [kind, code] of [['GuestPermissionDenied', 'change-error'], ['CannotAccessFile', 'change-error'], ['FileNotFound', 'change-error'], ['GuestComponentsOutOfDate', 'guest-ops-off'], ['OperationDisabledByGuest', 'guest-ops-off'],
    ['OperationNotSupportedByGuest', 'guest-ops-off'], ['NoPermission', 'vc-permission'], ['ManagedObjectNotFound', 'target-gone'], ['NotAuthenticated', 'vc-login']]) for (const who of [{}, { login: 'admin' }]) {
    const g = await guest({ on: atStart(() => soap(kind)) }); like(await g.go(who), { r: { ok: false, code }, v: null, changed: false, refused: 0, told: 0, secret: 0, left: 0, leftBeforeClose: 0 }, `${kind} ${JSON.stringify(who)}`);
    const rest = kind === 'CannotAccessFile' || kind === 'FileNotFound' ? 'SystemError' : kind;   // 지우기까지 이 둘로 답하면 '파일이 없다' 는 증거다(아래 시험)
    const all = await guest({ on: fromStart(() => soap(kind), () => soap(rest)) }); like(await all.go(who), { r: { ok: false, code }, v: null, changed: false, refused: 0, told: 0 }, `${kind} — 지우기까지 거절돼도 종류만으로 안다 ${JSON.stringify(who)}`);
  }
});

test('A-10 VM · 에이전트의 상태를 말하는 거절과 까닭을 모르는 거절은, 올린 값 파일이 그대로 있었을 때만 미변경이다', async () => {
  // TaskInProgress(VM 이 다른 작업 중)도 상태다 — 종류만으로 미변경이라고 하던 때에는 실제로 돈 변경을 원장이 놓쳤다(v3.141 반증 XA-8)
  for (const [kind, code] of [['GuestOperationsUnavailable', 'tools-off'], ['InvalidPowerState', 'powered-off'], ['TaskInProgress', 'change-error'], ['SystemError', 'change-error'], ['GuestOperationsFault', 'change-error']]) {
    for (const windows of [false, true]) {
      const os = windows ? 'Windows' : 'Linux';
      for (const who of [{}, { login: 'admin' }]) { const g = await guest({ windows, on: atStart(() => soap(kind)) }); like(await g.go(who), { r: { ok: false, code }, v: null, changed: false, refused: 0, told: 0, secret: 0, left: 0, leftBeforeClose: 0 }, `${kind} — 돌지 않았다 ${os} ${JSON.stringify(who)}`); }
      // 실제로는 돌았다(답만 그렇게 왔다) — 미변경이라고 하면 바뀐 값을 원장이 놓친다
      const ran = await guest({ windows, on: atStart(() => soap(kind), 'after') }); like(await ran.go(), { r: UNKNOWN, v: 'ok', changed: true, told: 0, secret: 0, left: 0 }, `${kind} — 돌았다 ${os}`);
      const ran2 = await guest({ windows, on: atStart(() => soap(kind), 'after') }); like(await ran2.go({ login: 'admin' }), { r: UNKNOWN, v: 'ok', changed: true, refused: 0, secret: 0 }, `${kind} — 돌았다(다른 계정) ${os}`);
      // 그 뒤로 아무 호출도 되지 않는다 — 확인할 길이 없으면 모른다
      const dead = await guest({ windows, on: fromStart(() => soap(kind)) }); like(await dead.go(), { r: UNKNOWN, changed: false, refused: 0 }, `${kind} — 계속 죽어 있다 ${os}`);
    }
  }
});

test('A-10 거절이라고 답했는데 실제로는 돌았으면 결과 모름이다 — 올린 파일이 이미 없거나 자기 계정의 옛 값이 막힌 것이 증거다 · 올리다 그만둔 것은 파일이 없어도 미변경이다', async () => {
  for (const windows of [false, true]) {
    for (const kind of ['TaskInProgress', 'GuestPermissionDenied', 'FileNotFound']) {
      const other = await guest({ windows, on: atStart(() => soap(kind), 'after') }); like(await other.go({ login: 'admin' }), { r: UNKNOWN, v: 'ok', changed: true, refused: 0, told: 0, secret: 0 }, `${kind} 다른 계정 ${windows}`);
      const self = await guest({ windows, on: atStart(() => soap(kind), 'after') }); like(await self.go(), { r: UNKNOWN, v: 'ok', changed: true, refused: 1, told: 0, secret: 0, left: 0 }, `${kind} 자기 계정 — 정리가 거부된 것이 신호다. 새 값이 확인되면 알리지 않는다 ${windows}`);
    }
    // 없는 파일에 무엇이라고 답하는지는 문서에 없다 — 파일 쪽의 답이면 같은 뜻으로 읽는다
    for (const name of ['FileFault', 'CannotAccessFile', 'NotAFile']) {
      const g = await guest({ windows, on: (op, xml, G, w) => (w !== 'before' && op === 'StartProgramInGuest' ? soap('TaskInProgress') : w === 'before' && op === 'DeleteFileInGuest' && !G.files.has(cell(xml, 'filePath')) ? soap(name) : null) });
      like(await g.go({ login: 'admin' }), { r: UNKNOWN, changed: true }, `${name} ${windows}`);
    }
    // 다른 계정을 바꾸는 사이에 **남이** 로그인 계정의 값을 바꿨다 — 정리가 거부된 것은 우리 프로그램이 돌았다는 증거가 아니다(그 거부는 바로 알린다)
    // 시작을 거절한 것이 분명한 종류면 미변경이고, 상태만 말한 종류면 지웠다는 증거가 없어 모른다(새 값으로 확인한다)
    for (const [kind, want] of [['GuestPermissionDenied', { r: { ok: false, code: 'change-error' }, v: null, refused: 1 }], ['TaskInProgress', { r: UNKNOWN, v: 'reject', refused: 2 }]]) {
      const theirs = await guest({ windows, on: (op, _x, G, w) => (w === 'before' && op === 'StartProgramInGuest' ? (G.pw.admin = 'Other#3', soap(kind)) : null) });
      like(await theirs.go({ login: 'admin' }), { ...want, changed: false, told: 1, toldBeforeClose: 1 }, `남이 바꾼 로그인 계정 ${kind} ${windows}`);
    }
    const half = await guest({ windows, on: (op, xml, _G, w) => (w === 'before' && op === 'InitiateFileTransferToGuest' && /\.(?:sh|bat)$/.test(cell(xml, 'guestFilePath')) ? soap('TaskInProgress') : null) });
    for (const who of [{}, { login: 'admin' }]) like(await half.go(who), { r: { ok: false, code: 'change-error' }, v: null, changed: false, refused: 0, told: 0, secret: 0, left: 0 }, `시작을 요청한 적이 없다 ${windows} ${JSON.stringify(who)}`);
  }
});

test('A-10 시작 요청의 답을 받지 못하면 결과 모름이다(돌았을 수 있다) · 시작할 때의 계정 거부는 미변경이고 같은 값으로 정리하러 가지 않는다', async () => {
  for (const windows of [false, true]) {
    const lost = await guest({ windows, on: atStart(cutOff) }); like(await lost.go({ confirm: false }), { r: UNKNOWN, changed: false, refused: 0, told: 0, secret: 0, left: 0 }, '돌지 않았다 — 확인하지 못했으면 닫을 때 옛 값으로 한 번 지운다(값 파일이 남아 있다)');
    const ran = await guest({ windows, on: atStart(cutOff, 'after') }); like(await ran.go(), { r: UNKNOWN, v: 'ok', changed: true, refused: 0, told: 0, secret: 0, left: 0 }, '돌았다 — 새 값으로 확인한 뒤 새 값으로 지운다(거부 0)');
    const no = await guest({ windows, on: (op, _x, G, w) => { if (op === 'StartProgramInGuest' && w === 'before') G.pw.root = 'someone-else'; return null; } });
    like(await no.go(), { r: { ok: false, code: 'auth-reject', atLogin: true }, v: null, refused: 1, told: 1, toldBeforeClose: 1 }, '거부는 한 번뿐이고 바로 알린다(변경이 시작되지 않았으니 바뀌었다는 신호가 아니다)');
  }
  // 로그인 계정이 아닌 계정 — 옛 값은 그대로 통하므로 그 자리에서 지운다
  const other = await guest({ on: atStart(cutOff) }); like(await other.go({ login: 'admin', confirm: false }), { r: UNKNOWN, refused: 0, secret: 0, left: 0, leftBeforeClose: 0 });
});

/* ═══ A-11 자기 계정을 바꾼 뒤 ═══ */

test('A-11 로그인 계정 자신을 바꾼 뒤 — 새 값이 확인되면 새 값으로 지우고 거부는 알리지 않는다, 확인되지 않으면 옛 값으로 지우지 않고 그 거부 하나를 알린다', async () => {
  for (const windows of [false, true]) {
    const ok = await guest({ windows }); like(await ok.go(), { r: { ok: true, flipped: true }, v: 'ok', changed: true, refused: 1, told: 0, secret: 0, left: 0 });
    const deaf = await guest({ windows, on: (op) => (op === 'ValidateCredentialsInGuest' ? soap('GuestOperationsUnavailable') : null) });
    like(await deaf.go(), { r: { ok: true, flipped: true }, v: 'unreachable', changed: true, refused: 1, told: 1, toldBeforeClose: 0, secret: 0 }, '예전에는 정리가 거부를 하나 더 만들었다 — 값이 든 파일은 남지 않는다');
    const other = await guest({ windows }); like(await other.go({ login: 'admin' }), { r: { ok: true, ...(windows ? {} : { hashChanged: true }) }, v: 'ok', changed: true, refused: 0, told: 0, secret: 0, left: 0, leftBeforeClose: 0 }, '다른 계정을 바꿀 때의 정리는 예전 그대로다');
  }
});

test('A-11 새 값이 확인된 뒤의 거부는 앞서 넣은 값의 것이 아니다 — 남이 그새 또 바꿨어도 옛 값의 거부로 알리지 않는다', async () => {
  for (const windows of [false, true]) {
    const g = await guest({ windows, on: (op, xml, G, w) => { if (w === 'before' && op === 'DeleteFileInGuest' && cell(xml, 'password') === NEW) G.pw.root = 'Other#3'; return null; } });
    like(await g.go(), { r: { ok: true, flipped: true }, v: 'ok', refused: 2, told: 0 }, `끊김 하나 · 새 값의 정리 하나 ${windows}`);
  }
});

test('A-11 진행 확인이 답을 주지 않은 채 시한이 되면 옛 값으로 읽지도 지우지도 않는다(예전에는 거부 셋) · 마지막까지 옛 값이 통했으면 그 자리에서 지운다', async () => {
  const mute = (op) => (op === 'ListProcessesInGuest' ? soap('GuestOperationsUnavailable') : null); const timedOut = { ok: false, unknown: true };
  for (const windows of [false, true]) {
    const seen = await guest({ windows, on: mute, runMs: 30 }); like(await seen.go(), { r: timedOut, v: 'ok', changed: true, refused: 0, told: 0, secret: 0, left: 0 }, '새 값이 확인됐다 — 새 값으로 지운다');
    const both = await guest({ windows, on: (op) => mute(op) || (op === 'ValidateCredentialsInGuest' ? soap('GuestOperationsUnavailable') : null), runMs: 30 }); const y = await both.go();
    like(y, { r: timedOut, changed: true, secret: 0 }, '확인도 못 했다'); assert.deepEqual([y.refused, y.told], windows ? [1, 1] : [0, 0], '옛 값을 보내지 않는다 — Windows 만 한 번(PowerShell 이 늦게 떠 값 파일이 남았을 수 있다) 보내고 알린다');
    // 다른 계정을 바꾼 것이면 로그인 계정의 값은 그대로다 — 시한 뒤에도 그 자리에서 읽고(끝 표지가 있으면 그것으로 안다) 지운다
    const other = await (await guest({ windows, on: mute, runMs: 30 })).go({ login: 'admin' }); assert.equal(other.r.ok, true); like(other, { v: 'ok', changed: true, refused: 0, told: 0, secret: 0, left: 0, leftBeforeClose: 0 }, '다른 계정');
    // 아직 돌지 않은 채 시한 — 옛 값이 통하므로 그 자리에서 지운다(값 파일이 남지 않는다)
    const slow = await guest({ windows, idle: true, runMs: 30 }); like(await slow.go({ confirm: false }), { r: timedOut, changed: false, refused: 0, told: 0, secret: 0, left: 0, leftBeforeClose: 0 });
    const cold = await guest({ windows, idle: true, on: mute, runMs: 30 }); like(await cold.go({ confirm: false }), { r: timedOut, refused: 0, told: 0, ...(windows ? { secret: 0, left: 0 } : {}) }, '돌지도 않았고 확인도 못 했다');
  }
  // 처음에는 통하던 값이 그 뒤로 답을 받지 못했다 — 마지막 확인이 아니면 '아직 통한다' 고 하지 않는다
  const then = () => { let n = 0; return guest({ idle: true, runMs: 400, on: (op, _x, G, w) => { if (op !== 'ListProcessesInGuest') return null; if (w === 'after') { G.pw.root = NEW; return null; } n += 1; return n > 1 ? soap('GuestOperationsUnavailable') : null; } }); };
  like(await (await then()).go(), { r: timedOut, v: 'ok', changed: true, refused: 0, told: 0, left: 0 }, '처음에만 통했다');
  // 마지막 확인 직후에 바뀌었다 — 읽기가 거부되면 거기서 멈춘다(읽기 둘 · 지우기로 셋이 아니다). 새 값이 확인되면 그 하나도 알리지 않는다
  const late = () => guest({ idle: true, runMs: 30, on: (op, _x, G, w) => { if (op === 'InitiateFileTransferFromGuest' && w === 'before') G.pw.root = NEW; return null; } });
  like(await (await late()).go(), { r: timedOut, v: 'ok', changed: true, refused: 1, told: 0, left: 0 }); like(await (await late()).go({ confirm: false }), { r: timedOut, refused: 1, told: 1, toldBeforeClose: 0 });
});

test('A-11 거부된 값으로는 이 세션에서 다시 보내지 않는다 — 점검 · 확인 · 변경 어느 호출이든 거부는 하나이고 바로 알린다', async () => {
  const g = await guest(); const o = await g.ch.open(g.T, 'admin', OLD, { onLoginReject: () => { g.G.told += 1; } }); g.G.pw.admin = 'someone-else';
  await o.session.probe(['admin', 'root']).catch(() => null); const sent = g.G.ops.length; assert.deepEqual([g.G.refused, g.G.told], [1, 1]);
  await o.session.trySudo(OLD).catch(() => null); await o.session.trySu('root', OLD).catch(() => null); assert.deepEqual(await o.session.change({ escalation: 'sudo', loginPw: OLD, account: 'root', newValue: NEW, self: false }), { ok: false, code: 'auth-reject', atLogin: true }); await o.session.close();
  assert.deepEqual([g.G.refused, g.G.told, g.G.ops.length], [1, 1, sent]);
});

test('A-11 · A-17 엔진까지 이어서 — 점검 뒤에 로그인 계정의 값이 바뀌면 거부는 게스트가 센 그대로 한 번 남는다: 승격(su · sudo)에는 아무것도 넣지 않았으니 그 몫을 더 적지 않는다', async () => {
  for (const [esc, conf] of [['su', { sudo: 'none' }], ['sudo', {}]]) {
    const box = linuxBox(conf); const g = await guest({ runMs: 20_000 }); g.G.pw = { admin: 'Admin#0001' };   // 스크립트의 명령은 가짜 서버(_pwLinuxBox)의 셸에서 실제로 돈다
    g.G.run = async (args) => {
      const p = /\bsh (\/tmp\/portal-pwr-[^\s;]+\.sh)/.exec(args)[1]; const sh = g.G.files.get(p); const inP = /exec 3< '([^']+)'/.exec(sh)[1]; const stdin = g.G.files.get(inP); g.G.files.delete(inP); g.G.files.delete(p);
      const r = await box.sh.exec(/^\( ([\s\S]*)\n\) <&3 3<&-$/m.exec(sh)[1], 0, { stdin }); const out = /1>(\S+\/cmd\.out)/.exec(args)[1]; g.G.files.set(out, r.stdout); g.G.files.set(out.replace(/out$/, 'err'), r.stderr);
    };
    const t = { ...g.T, tries: [{ account: 'admin', fp: 'fA', value: 'Admin#0001' }], rootTries: [{ fp: 'fR', value: 'Root#0001' }], want: { root: true, login: true, extra: [] }, plan: { root: 'Root#New-2', admin: 'Admin#New-2' } };
    const r = await runTarget(g.ch, t, 'change', { onSent: async () => { g.G.pw.admin = 'someone-else'; } });
    assert.deepEqual([r.state, r.reason, r.accounts.map((a) => `${a.account}:${a.state}`), r.attempts.map((a) => `${a.account}:${a.result}`), g.G.refused, box.fails('root') + box.fails('admin'), box.value('root')],
      ['failed', 'auth-reject', ['root:failed', 'admin:pending'], ['admin:ok', ...(esc === 'su' ? ['su:root:ok'] : []), 'admin:unclear'], 1, 0, 'Root#0001'], esc);
  }
});

/* ═══ A-17 연 뒤의 거부(WinRM · iDRAC) ═══ */

/** 호출마다 인증하는 가짜 WinRM — 표(pw)와 다른 값이면 거부(진짜 클라이언트가 다는 표지). */
function winrm(pw, script = () => '') { const st = { refused: 0, calls: 0 }; return { st, _run: async (o) => { st.calls += 1; if (pw[o.username] !== o.password) { st.refused += 1; throw Object.assign(new Error('x'), { kind: 'auth-rejected' }); } return { stdout: script(o) }; } }; }

test('A-17 WinRM — 연 뒤의 호출이 거부되면 바로 알리고 그 값으로는 더 보내지 않는다: 점검 · 변경 · 다른 계정의 확인', async () => {
  const T = { key: 'bm:1', host: '10.0.0.9', port: 5986, family: 'windows' }; const P = { account: 'ops', oldValue: '', newValue: NEW, winMode: 'reset', self: false };
  const begin = async () => { const pw = { Administrator: OLD }; const w = winrm(pw); const ch = createWinrmChannel({ _run: w._run }); let told = 0; const o = await ch.open(T, 'Administrator', OLD, { onLoginReject: () => { told += 1; } }); pw.Administrator = 'someone-else'; return { pw, w, ch, s: o.session, told: () => told }; };
  let x = await begin(); assert.deepEqual([await x.s.change(P), x.w.st.refused, x.told()], [{ ok: false, code: 'auth-reject' }, 1, 1]);
  assert.deepEqual([await x.s.change(P), await x.ch.validate(T, 'ops', NEW), x.w.st.refused, x.told(), x.w.st.calls], [{ ok: false, code: 'auth-reject' }, { login: 'unknown', sent: false }, 1, 1, 2], '같은 값으로 더 보내지 않는다');
  x = await begin(); await assert.rejects(x.s.probe(['ops']), (e) => e.kind === 'auth-rejected'); assert.deepEqual([x.w.st.refused, x.told()], [1, 1]);
  x = await begin(); assert.deepEqual([await x.ch.validate(T, 'ops', NEW), x.w.st.refused, x.told()], [{ login: 'unknown', sent: false }, 1, 1], '다른 계정의 확인에서 거부된 것은 로그인 계정의 값이다 — ops 의 새 값은 나가지 않았다');
  // 새 값으로 바꾼 뒤(rekey)에는 다시 부를 수 있고, 그 뒤의 거부는 앞서 넣은 값의 것이 아니다
  x = await begin(); await x.s.change(P); x.pw.Administrator = NEW; x.s.rekey(NEW); assert.deepEqual([await x.s.change(P), x.told()], [{ ok: false, unknown: true }, 1]); x.pw.Administrator = 'again'; await x.s.change(P); assert.deepEqual([x.w.st.refused, x.told()], [2, 1]);
  // 거부가 아닌 실패는 알리지 않는다 · 콜백을 주지 않아도(옛 엔진) 돈다
  const w = winrm({ Administrator: OLD }); let fail = null; let told = 0; const o = await createWinrmChannel({ _run: async (a) => { if (fail) throw Object.assign(new Error('x'), fail); return w._run(a); } }).open(T, 'Administrator', OLD, { onLoginReject: () => { told += 1; } });
  for (const [f, want] of [[{ kind: 'connect' }, { ok: false, code: 'change-error' }], [{ kind: 'session-lost', afterLogin: true }, { ok: false, unknown: true }], [{ kind: 'timeout', passwordSent: true }, { ok: false, unknown: true }]]) { fail = f; assert.deepEqual(await o.session.change(P), want); } assert.equal(told, 0);
  const pw = { Administrator: OLD }; const old = await createWinrmChannel(winrm(pw)).open(T, 'Administrator', OLD); pw.Administrator = 'x'; assert.deepEqual(await old.session.change(P), { ok: false, code: 'auth-reject' });
});

test('A-17 iDRAC — 연 뒤의 401 마다 알린다(칸을 찾다가 · 다시 읽다가 · 변경 요청) · 이름 풀이의 시한은 보내지 않은 것이다', async () => {
  const L = '/redfish/v1/AccountService/Accounts'; const T = { key: 'idrac:1', host: 'https://10.0.0.7' };
  const begin = async () => {
    const st = { pw: OLD, refused: 0, told: 0 }; const res = (status, json) => ({ status, json: async () => json, headers: { get: () => null } });
    const _fetch = async (url, init) => { const p = new URL(url).pathname; const v = Buffer.from(init.headers.Authorization.slice(6), 'base64').toString().replace(/^root:/, ''); st.before?.(init.method, p); if (v !== st.pw) { st.refused += 1; return res(401, {}); } if (init.method === 'PATCH') return res(st.patch || 200, {}); return p === L ? res(200, { Members: [1, 2, 3].map((n) => ({ '@odata.id': `${L}/${n}` })) }) : res(200, { UserName: { 2: 'root', 3: 'ops' }[p.slice(-1)] || '' }); };
    const o = await createIdracChannel({ _fetch, settleMs: 0 }).open(T, 'root', OLD, { onLoginReject: () => { st.told += 1; } }); assert.equal(o.login, 'ok'); return { st, s: o.session };
  };
  let x = await begin(); x.st.before = (m) => { if (m === 'PATCH') x.st.pw = 'other'; }; assert.deepEqual([await x.s.change({ account: 'root', newValue: NEW }), x.st.refused, x.st.told], [{ ok: false, code: 'auth-reject' }, 1, 1], '변경 요청');
  x = await begin(); x.st.pw = 'other'; await x.s.probe(['root']); assert.deepEqual([x.st.refused, x.st.told], [1, 1], '칸을 찾다가 — 거부되면 남은 칸을 읽지 않는다');
  x = await begin(); await x.s.change({ account: 'root', newValue: NEW }); x.st.pw = 'other'; assert.deepEqual([await x.s.change({ account: 'root', newValue: OLD }), x.st.refused, x.st.told], [{ ok: false, code: 'auth-reject' }, 1, 1], '다시 쓰기 전에 읽다가');
  x = await begin(); x.s.rekey(NEW); await x.s.probe(['root']); assert.deepEqual([x.st.refused, x.st.told], [1, 0], 'rekey 뒤의 거부는 앞서 넣은 값의 것이 아니다');
  const wrap = (cause) => Object.assign(new TypeError('fetch failed'), { cause });
  assert.deepEqual([wrap(Object.assign(new Error('DNS 해석 시간 초과(3000ms): x'), { code: 'ETIMEDOUT', dns: true })), wrap(Object.assign(new Error('x'), { code: 'EAI_AGAIN', syscall: 'getaddrinfo' })), wrap(Object.assign(new Error('read ETIMEDOUT'), { code: 'ETIMEDOUT', syscall: 'read' })), wrap(Object.assign(new Error('x'), { code: 'ETIMEDOUT' }))].map(notSent), [true, true, false, false]);
  const dead = await createIdracChannel({ _fetch: async () => { throw wrap(Object.assign(new Error('x'), { code: 'ETIMEDOUT', dns: true })); } }).open(T, 'root', OLD); assert.equal(dead.sent, false);
});

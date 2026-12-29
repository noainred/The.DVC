import './_isolateConfig.js';
/**
 * sshNoPwLogin3141.test.js — v3.141(재현 — 배포판 v3.140.0 에도 있었다): 비밀번호를 **한 번도 보내지 않은 채** 끝난 로그인은 그 비밀번호의 거부가 아니다.
 *   서버가 비밀번호 로그인을 받지 않으면(키만 받음) ssh2 는 보낸 것이 없어도 ‘All configured authentication methods failed’ 로 끝낸다. 그것을 거부로 세던 판은
 *    · 포탈을 켠 뒤 그런 서버를 먼저 만나면 보낸 비밀번호가 0개인데 공통 계정이 멈춰, 그 계정을 쓰는 서버 전부의 수집이 섰다.
 *    · 한 서버의 거부를 확인하러 간 서버가 그런 서버여도 두 번째 거부로 세어 계정을 멈췄다(정상인 셋째 서버에는 묻지도 않았다).
 *   그 고침이 만든 것(7차 반증 — 재현): 그 답을 ‘닿지 않음’ 으로 세던 문이 앞쪽 몇 대 때문에 뒤의 멀쩡한 서버를 한 주기도 수집하지 않았다(7E-1) ·
 *    서버가 묻지도 않고 거부한 로그인(잠긴 계정 · 접속 제한)까지 ‘비밀번호 로그인을 받지 않음’ 이라 해 주기마다 다시 두드렸다 — 서버는 실패로 센다(7E-2).
 *   판정은 `sshaccess/loginMark.js` 하나다. 비밀번호로 로그인하는 자리마다 실제 SSH 서버(루프백)에 붙여, 서버가 센 것(받은 비밀번호 · 붙은 수)과 그 자리의 답을 견준다.
 *   그대로 거부인 것: 보낸 비밀번호를 거부한 서버 · 낸 키를 거부한 서버. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

Object.assign(process.env, { DATA_SOURCE: 'live', SSRF_ALLOW_LOOPBACK: 'true', SSH_HOSTKEY_POLICY: 'observe', CENTRAL_TOKEN: 'ctok-3141', COLLECTOR_TOKEN: 'coltok-3141' }); delete process.env.CENTRAL_URL;
const DIR = process.env.CONFIG_DIR; const put = (f, o) => fs.writeFileSync(path.join(DIR, f), JSON.stringify(o));
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) put(f, { mode: 'encrypted', level: 1 });
put('bmusage-settings.json', { enabled: true, corps: { vcA: true }, osSsh: true, idracTelemetry: false });
let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
const { Server } = (await import('ssh2')).default; const { ed25519Key } = await import('./_sshKeyFixtures.js');
const LM = await import('../src/sshaccess/loginMark.js'); const { isAuthFailureText, isPeerRejectText } = await import('../src/util/authGuard.js'); const { isSshAuthError, SSH_FIRST_FACTOR_CODE_TEXT } = await import('../src/proxy/sshExec.js');
const BM = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
const ST = await import('../src/sshaccess/state.js'); const G = await import('../src/sshaccess/accountGate.js'); const U = await import('../src/sshaccess/usage.js'); const SVC = await import('../src/sshaccess/service.js');
const { osMissOf } = await import('../src/bmusage/missReason.js'); const P = await import('../src/bmstor/poller.js'); const HV = await import('../src/hyperv/collect.js');

const PW = 'Right#Pass-1'; const HOST_KEY = ed25519Key().pem; const CLIENT = ed25519Key().pem; const open = []; const TEXT = LM.NO_PW_LOGIN_TEXT; const UNASKED = LM.PW_UNASKED_TEXT;
const DF = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000000 400000 600000 40% /\n';
const PS = JSON.stringify({ v: 1, name: 'HV2', errors: [], lp: 8, memBytes: 1024 ** 3, vms: [] });
const STAT = ['##STAT', 'cpu  10 0 10 1000 0 0 0 0 0 0', '##MEM', 'MemTotal: 1000000 kB', 'MemAvailable: 500000 kB', '##END', ''].join('\n');
const came = [];   // 붙은 차례(모든 서버)
const said = (cmd) => (/^df /.test(cmd) ? DF : /^powershell/.test(cmd) ? PS : /##AK/.test(cmd) ? '##AK missing\n' : /##STAT/.test(cmd) ? STAT : cmd === 'uname -s' ? 'Linux\n' : 'ok\n');
let nth = 10; const net24 = () => { nth += 1; return `127.${nth >> 8}.${nth & 255}`; };   // 서버마다 다른 루프백 주소
/** 루프백 주소 하나의 SSH 서버. how: '' 비밀번호를 받음 · 'keyonly' 키만 받음(낸 키는 모두 거부) · 'key' 키만 받고 낸 키를 받아 줌 · 'code' 비밀번호와 일회용 코드를 함께 물음 · 'many' 비밀번호를 한 번에 셋 물음 · 'kinow' 묻고 답하기를 시작하면 묻지 않고 거부(잠긴 계정) · 'kipart' 묻고 답하기를 묻지 않고 받은 뒤 키를 더 요구(부분 성공) · 'off' 붙자마자 끊음 · 'reject' 늘 거부 · 'drop' 비밀번호를 받고 답 없이 끊음. pw = 받은 비밀번호 · keys = 받은 키 · conns = 붙은 수 */
async function site(how = '', { host = `${net24()}.1`, port = 0 } = {}) {
  const b = { host, how, pw: 0, keys: 0, conns: 0 };
  const ask = (x, n) => (x.method === 'keyboard-interactive' ? x.prompt(n, (a) => { b.pw += (a || []).filter(Boolean).length; x.reject(); }) : x.reject(['keyboard-interactive']));
  const srv = new Server({ hostKeys: [HOST_KEY] }, (c) => {
    c.on('error', () => {}); c.on('ready', () => c.on('session', (s) => s().on('exec', (go, _no, info) => { const e = go(); e.write(said(String(info.command))); e.exit(0); e.end(); })));
    c.on('authentication', (x) => {
      if (b.how === 'keyonly') { if (x.method === 'publickey') b.keys += 1; return x.reject(['publickey']); } if (b.how === 'key') return x.method === 'publickey' ? x.accept() : x.reject(['publickey']);
      if (b.how === 'kinow') return x.reject(['keyboard-interactive']); if (b.how === 'kipart') return x.method === 'keyboard-interactive' ? x.reject(['publickey'], true) : x.reject(['keyboard-interactive']);
      if (b.how === 'code') return ask(x, [{ prompt: 'Password: ', echo: false }, { prompt: 'Verification code: ', echo: true }]);
      if (b.how === 'many') return ask(x, ['Password: ', 'Password: ', 'Password: '].map((prompt) => ({ prompt, echo: false })));
      if (x.method !== 'password') return x.reject(['password']);
      b.pw += 1; if (b.how === 'drop') return b.sock.destroy(); return b.how === '' && x.password === PW ? x.accept() : x.reject(['password']);
    });
  });
  const door = net.createServer((s) => { s.on('error', () => {}); s.unref(); b.sock = s; b.conns += 1; came.push(b); if (b.how === 'off') s.destroy(); else srv.injectSocket(s); }); await new Promise((r) => { door.listen(port, host, r); }); door.unref(); open.push(door); b.port = door.address().port; return b;
}
after(() => { for (const d of open) d.close(); });

const okOf = (r) => { assert.ok(r.ok, JSON.stringify(r)); return r; }; const raw = (id) => BM.bmServerRawOf(id);
const reg = (b, o = {}) => okOf(BM.saveBmServer({ name: `srv-${b.host}`, host: b.host, port: b.port, os: 'linux', username: 'monitor', password: PW, mounts: ['/'], vcenterId: 'vcA', enabled: true, ...o })).server.id;
const common = () => okOf(KS.saveAccount({ name: `공통-${nth += 1}`, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: PW, features: ['bm-usage', 'bm-storage', 'server-info'] }, { by: 'own' })).account.id;
/** 공통 계정 하나와 그 계정을 쓰는 서버들 — 앞 장면의 서버는 지운다. */
async function crew(...hows) {
  for (const s of BM.listBmServers()) BM.removeBmServer(s.id); G._resetAccountGateForTest(); const acc = common(); const S = []; for (const h of hows) S.push(await site(h));
  const ids = S.map((b) => { const id = reg(b, { username: 'root', password: '' }); const s = raw(id); okOf(BM.setBmServerCredRef(id, acc, { expectAddr: addrKey(s.host, s.port, s.username) })); return id; });
  return { acc, S, ids, stop: () => ST.accountStopFor(acc), refused: () => ST.listAccountRefused(acc, KS.accountSecretVersion(KS.accountById(acc))).length, pw: () => S.map((b) => b.pw), conns: () => S.map((b) => b.conns), zero: () => { for (const b of S) Object.assign(b, { pw: 0, conns: 0 }); } };
}

test('일괄 변경의 SSH 통로 — 키만 받는 서버와 묻지 않고 거부하는 서버(잠긴 계정 · 접속 제한)는 사유가 같다: 비밀번호는 가지 않고, 그 글이 sshd 설정만 탓하지 않는다', async () => {
  const { createSshChannel } = await import('../src/pwrotate/chSsh.js'); const { reasonText } = await import('../src/pwrotate/classify.js'); const ch = createSshChannel();
  for (const how of ['keyonly', 'kinow']) { const s = await site(how); const r = await ch.open({ key: `bm:${how}`, host: s.host, port: s.port }, 'monitor', PW); assert.deepEqual([r.login, r.code, r.sent, s.pw, s.conns], ['no-password', 'no-password-login', false, 0, 1], how); }
  assert.match(reasonText('no-password-login'), /\(sshd 설정 또는 계정 잠금 · 접속 제한\) — 비밀번호를 보내지 않았습니다$/);
});

test('판정 — 비밀번호를 보내지 않은 채 끝난 로그인만 · ‘비밀번호 로그인을 받지 않음’ 은 접속 단계의 표지로만 안다(표지가 없으면 거부다) · 글은 그 뜻대로 읽힌다', () => {
  const err = (o = {}, text = 'All configured authentication methods failed') => Object.assign(new Error(text), { level: 'client-authentication', ...o });
  const none = err({ noPwMethod: true }); const refused = err(); const asked = err({ sshSecondFactor: true }, '코드를 함께 물음');
  for (const o of [{ denied: true }, { denied: true, privateKey: '', sent: false }]) { assert.equal(LM.pwUnsentLogin(o), true); assert.deepEqual([none, refused, asked].map((e) => [LM.noPwLoginText(e, o), LM.pwUnsentWhy(e, o)]), [[TEXT, TEXT], ['', UNASKED], ['', '코드를 함께 물음']]); }
  for (const o of [{ denied: false }, { denied: true, sent: true }, { denied: true, privateKey: 'K' }]) for (const e of [none, refused, asked]) assert.deepEqual([LM.pwUnsentLogin(o), LM.noPwLoginText(e, o), LM.pwUnsentWhy(e, o)], [false, '', ''], JSON.stringify(o));
  const reads = (t) => [isAuthFailureText(t), isSshAuthError({ message: t }), isPeerRejectText(t)]; assert.deepEqual([reads(TEXT), reads(UNASKED)], [[false, false, false], [true, true, false]], '표지가 없는 결과(옛 엣지의 회신)는 글로 거부를 가른다');
  for (const t of [TEXT, UNASKED]) assert.doesNotMatch(t, /`|타임아웃|시한|취소|timeout/i);
  const r = { ok: false }; assert.deepEqual([LM.wasPwUnsent(r), LM.markPwUnsent(r) === r, LM.wasPwUnsent(r), LM.wasPwUnsent({ ...r }), LM.wasPwUnsent({ pwUnsent: true }), LM.wasPwUnsent(null)], [false, true, true, false, true, false]); assert.deepEqual(Object.keys(r), ['ok'], '결과의 모양은 바꾸지 않는다');
  // 멈춘 뒤의 글 — 비밀번호를 고쳐서 풀리는 것이 아니면 그렇게 말하지 않는다
  for (const reason of [UNASKED, SSH_FIRST_FACTOR_CODE_TEXT]) { const t = LM.resumeHint({ reason }); assert.ok(t.startsWith(reason.replace(/\.$/, '')), t); assert.match(t, /‘지금 수집’ 이 통하면 풀립니다$/); assert.doesNotMatch(t, /비밀번호를 고치면|\.\./); }
  for (const stop of [{ reason: '로그인 거부' }, {}, null]) assert.equal(LM.resumeHint(stop), '비밀번호를 고치면 자동 재개합니다');
});

/* ── 비밀번호로 로그인하는 자리마다 — 같은 서버에 같은 답 ── */
const own = async (b, key, run) => { const id = reg(b, key ? { password: '' } : {}); if (key) okOf(BM.setBmServerKeyRef(id, okOf(KS.addKey({ name: `k-${b.host}`, privateKey: ed25519Key().pem, folderCorp: 'vcA' }, { by: 'own' })).key.id)); try { return await run(id); } finally { BM.removeBmServer(id); } };
const direct = (b, key) => ({ host: b.host, port: b.port, username: 'monitor', ...(key ? { privateKey: CLIENT, password: '' } : { password: PW }) });
/** 이름 → (서버, 키로 붙는가) → [거부로 보았는가, 종류, 까닭의 글] */
const DOORS = {
  '로그인 한 번(저장 전 확인 · 한 대로 다시 확인 · 거부의 확인)': async (b, key) => { const { loginOnce } = await import('../src/sshaccess/loginOnce.js'); const r = await loginOnce({ id: 's1', name: 's1', os: 'linux', vcenterId: 'vcA', host: b.host, port: b.port, username: 'root' }, { candidate: { ...direct(b, key), host: undefined, port: undefined } }); return [r.kind === 'auth-rejected', r.kind, r.reason]; },
  '저장 항목 연결 시험': (b, key) => own(b, key, async (id) => { const { testSavedOs } = await import('../src/bmusage/onboard/connTest.js'); const r = await testSavedOs(raw(id), { by: 'own' }); return [r.kind === 'auth-rejected', r.kind, r.reason]; }),
  '설치된 키 읽기': (b, key) => own(b, key, async (id) => { const r = await SVC.readInstalledKeys({ serverId: id, by: 'own' }); return [r.code === 'auth-rejected', r.code, r.reason]; }),
  '서버 읽기(서버 정보 · 서버 명령)': (b, key) => own(b, key, async (id) => { const { readServer } = await import('../src/sshaccess/readServer.js'); const r = await readServer(id, { feature: 'server-info', plan: { linux: { command: 'true', timeoutMs: 5_000 } }, by: 'own' }); return [r.code === 'auth-rejected' || !!P.bmstorAuthStopFor(raw(id), 'server-info'), r.code, r.reason]; }),
  '스토리지 수집': async (b, key) => { const { collectServer } = await import('../src/bmstor/collect.js'); const r = await collectServer({ id: 's1', name: 's1', mounts: ['/'], ...direct(b, key) }); return [r.authFailed === true || isAuthFailureText(r.error), '', r.error]; },
  '사용률 수집(집중 모니터링도 같은 본체)': async (b, key) => { const { collectOsUsage } = await import('../src/bmusage/collectors/osSsh.js'); const r = await collectOsUsage({ mounts: ['/'], ...direct(b, key) }); return [r.authFailed === true || isAuthFailureText(r.error), osMissOf(r), r.error]; },
  '진단 스냅샷': async (b, key) => {
    const { runSnapshotLocal } = await import('../src/bmusage/snapshot/run.js'); const told = []; const db = { snapshotStoreAvailable: async () => true, snapshotCountSince: async () => 0, snapshotPrune: async () => {}, snapshotInsert: async () => ({ ok: true }) };
    const r = await runSnapshotLocal({ target: { key: `snap-${b.host}`, vcenterId: 'vcA', osHost: direct(b, key) }, reason: '시험 사유', by: 'own', settings: {} }, { db: async () => db, authOutcome: async (_t, o) => { told.push(o); }, authStop: async () => null, idrac: () => null });
    assert.deepEqual([told.length, told[0].passwordSent, told[0].loggedIn], [1, false, false]); return [r.code === 'auth' || !!told[0].errorText, r.code, r.reason];
  },
  '예약 · 원격 SSH 실행': async (b, key) => { const { sshExec } = await import('../src/rma/exec.js'); const r = await sshExec({ host: b.host, port: b.port, command: 'true', timeoutMs: 8_000 }, { ...direct(b, key) }); return [isAuthFailureText(r.reason), '', r.reason]; },
};
/** 첫 물음에 답하지 않고 끊은 로그인을 거부로 보는 자리 — 접속 단계의 표지로 가르는 곳(되풀이하는 수집은 모두 — 8E-3)과, 거부의 글로 멈추는 예약 점검. 나머지(사람이 한 번 누르는 것)는 ‘접속하지 못함’ 이다(21회차 R21-M1 의 결정). */
const STOPS_UNANSWERED = new Set(['서버 읽기(서버 정보 · 서버 명령)', '스토리지 수집', '사용률 수집(집중 모니터링도 같은 본체)', '예약 · 원격 SSH 실행']);
test('비밀번호로 로그인하는 자리 여덟 — 키만 받는 서버는 거부가 아니다 · 묻지 않고 거부한 서버는 거부다 · 보낸 비밀번호와 낸 키의 거부는 그대로 거부다(보내지 않은 셋은 받은 비밀번호 0)', async () => {
  const KIND = { '로그인 한 번(저장 전 확인 · 한 대로 다시 확인 · 거부의 확인)': 'no-password-login', '저장 항목 연결 시험': 'no-password-login', '설치된 키 읽기': 'no-password-login', '서버 읽기(서버 정보 · 서버 명령)': 'connect', '사용률 수집(집중 모니터링도 같은 본체)': 'no-password-login', '진단 스냅샷': 'ssh-error' };
  for (const [name, go] of Object.entries(DOORS)) {
    const k = await site('keyonly'); const a = await go(k, false); assert.deepEqual([a, k.pw], [[false, KIND[name] || '', TEXT], 0], `${name} — 키만 받는 서버`);
    for (const how of ['code', 'many']) { const c = await site(how); const r = await go(c, false); assert.deepEqual([r[0], c.pw], [STOPS_UNANSWERED.has(name), 0], `${name} — ${how}: ${JSON.stringify(r)}`); assert.match(r[2], /비밀번호를 보내지 않았습니다/, `${name} — ${how}`); assert.notEqual(r[1], 'no-password-login', '비밀번호 로그인을 받는 서버다'); }
    for (const how of ['kinow', 'kipart']) { const n = await site(how); const u = await go(n, false); assert.deepEqual([u[0], n.pw, n.conns, u[2].includes(UNASKED)], [true, 0, 1, true], `${name} — 시작한 로그인을 묻지 않고 거부한 서버(${how}): ${JSON.stringify(u)}`); assert.ok(!u[2].includes(TEXT), `${name} — 비밀번호 로그인을 받지 않는다고 하지 않는다(${how})`); }
    const w = await site('reject'); const r = await go(w, false); assert.deepEqual([r[0], w.pw], [true, 1], `${name} — 보낸 비밀번호를 거부한 서버: ${JSON.stringify(r)}`);
    const q = await site('keyonly'); const x = await go(q, true); assert.deepEqual([x[0], q.pw, q.keys > 0], [true, 0, true], `${name} — 낸 키를 거부한 서버: ${JSON.stringify(x)}`); assert.ok(!String(x[2]).includes(TEXT), `${name} — 키의 거부를 비밀번호 로그인이라 하지 않는다`);
  }
});

test('주기 스토리지 수집 — 키만 받는 서버를 먼저 만나도 공통 계정은 멈추지 않고 나머지는 그 주기에 읽힌다 · 그 서버도 멈추지 않는다(다시 받으면 저절로 이어진다) · 거부한 서버면 예전대로 하나에서 멈춘다', async () => {
  const c = await crew('keyonly', '', ''); const got = () => c.ids.map((id) => { const x = P.getBmLatest().get(id); return x?.ok ? 'ok' : x?.error; });
  await P.bmCollectNow('auto'); assert.deepEqual([c.stop(), c.pw(), got()], [null, [0, 1, 1], [TEXT, 'ok', 'ok']]);
  await P.bmCollectNow('auto'); assert.deepEqual([c.stop(), c.pw(), c.conns()], [null, [0, 2, 2], [2, 2, 2]], '다음 주기에도 그 서버에 물어본다 — 비밀번호는 보내지 않는다');
  c.S[0].how = ''; await P.bmCollectNow('auto'); assert.deepEqual([c.pw(), got()], [[1, 3, 3], ['ok', 'ok', 'ok']], '비밀번호 로그인을 다시 받으면 사람이 풀지 않아도 이어진다');
  c.S[0].how = 'keyonly'; await P.bmCollectNow('auto'); assert.deepEqual([c.stop(), c.refused(), got()], [null, 0, [TEXT, 'ok', 'ok']], '통하던 중에 키만 받게 바뀐 서버 — 이 서버가 계정을 거부했다고 적지 않는다');
  const bad = await crew('reject', '', ''); await P.bmCollectNow('auto'); await P.bmCollectNow('auto'); assert.deepEqual([!!bad.stop(), bad.pw()], [true, [1, 0, 0]], '견줌 — 틀린 비밀번호는 한 번에 멈춘다');
  // 이 서버만의 비밀번호로 붙는 서버도 같다
  for (const s of BM.listBmServers()) BM.removeBmServer(s.id); const b = await site('keyonly'); const id = reg(b); for (const _ of [1, 2]) await P.bmCollectNow('auto'); assert.deepEqual([P.bmstorAuthStopFor(raw(id)), b.pw, b.conns], [null, 0, 2]);
  const w = await site('reject'); const wid = reg(w); for (const _ of [1, 2]) await P.bmCollectNow('auto'); assert.deepEqual([!!P.bmstorAuthStopFor(raw(wid)), w.pw], [true, 1]);
});

test('주기 사용률 수집 — 키만 받는 서버를 먼저 만나도 공통 계정은 멈추지 않고 나머지는 읽힌다 · 거부한 서버면 예전대로 하나에서 멈춘다', { skip: !sqlite }, async (t) => {
  const PU = await import('../src/bmusage/poller.js'); (await import('../src/bmusage/settings.js'))._resetForTest(); t.after(() => { PU._setFleetForTest(null); PU._resetForTest(); });
  const run = async (...hows) => { const c = await crew(...hows); PU._resetForTest(); PU._setFleetForTest(async () => ({ bareMetal: c.ids.map((id, i) => ({ serverId: `r-${i}`, name: raw(id).name, serviceTag: `TAG${nth}${i}`, vcenterId: 'vcA' })), virtualizationHosts: [] })); await PU.pollBmUsageOnce({ trigger: 'auto' }); return c; };
  const c = await run('keyonly', '', ''); assert.deepEqual([c.stop(), c.pw()], [null, [0, 1, 1]]); await PU.pollBmUsageOnce({ trigger: 'auto' }); assert.deepEqual([c.stop(), c.pw(), c.conns()[0]], [null, [0, 2, 2], 2]);
  const bad = await run('reject', '', ''); assert.deepEqual([!!bad.stop(), bad.pw()], [true, [1, 0, 0]]);
});

test('주기 스토리지 수집 — 묻지 않고 거부하는 서버(잠긴 계정 · 접속 제한)는 한 번 붙고 그 서버만 멈춘다: 서버는 실패로 센다 · 공통 계정은 멈추지 않고 다른 서버로 확인하러 가지도 않는다 · 푸는 길은 예전 그대로다', async () => {
  const c = await crew('kinow', '', ''); const row = (i) => P.getBmLatest().get(c.ids[i]);
  await P.bmCollectNow('auto'); assert.deepEqual([row(0).error, row(1).ok, row(2).ok], [UNASKED, true, true]); for (const _ of [2, 3]) await P.bmCollectNow('auto');
  assert.deepEqual([c.stop(), c.refused(), c.pw(), c.conns()], [null, 1, [0, 3, 3], [1, 3, 3]], '세 주기에 그 서버는 한 번만 · 나머지는 주기마다 한 번씩(확인하러 더 가지 않았다)'); assert.equal(row(0).credCode || row(0).authErrorCode || '', 'account-refused-here');
  c.S[0].how = ''; const v = await SVC.verifyAccount({ accountId: c.acc, serverId: c.ids[0], by: 'own' }); assert.deepEqual([v.ok, c.refused()], [true, 0], '한 대로 다시 확인이 통하면 풀린다'); await P.bmCollectNow('auto'); assert.equal(row(0).ok, true);
  // 통하던 서버가 그렇게 된 것도 같다(앞서 통한 다른 서버가 있어도 확인하러 가지 않는다)
  c.zero(); c.S[1].how = 'kinow'; for (const _ of [1, 2]) await P.bmCollectNow('auto'); assert.deepEqual([c.stop(), c.refused(), c.conns()], [null, 1, [2, 1, 2]]);
  // 이 서버만의 비밀번호 — 서버별 정지 · 멈춘 뒤의 글이 까닭과 푸는 길을 말한다 · 사람이 누른 수집이 통하면 풀린다
  for (const s of BM.listBmServers()) BM.removeBmServer(s.id); const b = await site('kinow'); const id = reg(b); const at = () => P.getBmLatest().get(id); for (const _ of [1, 2, 3]) await P.bmCollectNow('auto'); assert.deepEqual([!!P.bmstorAuthStopFor(raw(id)), b.pw, b.conns], [true, 0, 1]); assert.ok(at().error.includes(UNASKED) && /‘지금 수집’ 이 통하면 풀립니다/.test(at().error), at().error);
  b.how = ''; await P.bmCollectNow('auto'); assert.equal(b.conns, 1); await P.bmCollectNow('manual'); await P.bmCollectNow('auto'); assert.deepEqual([P.bmstorAuthStopFor(raw(id)), at().ok, b.conns], [null, true, 3]);
  // 그 서버만 멈춘다고 적지 못하면(디스크가 참) 계정을 멈춘다 — 적지 않고 지나가면 주기마다 그 서버를 다시 두드린다
  const w = await crew('kinow', ''); const F = path.join(DIR, 'ssh-access-state.json'); const mv = fs.renameSync; fs.renameSync = (x, y) => { if (y === F) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(x, y); };
  try { for (const _ of [1, 2, 3]) await P.bmCollectNow('auto'); } finally { fs.renameSync = mv; } assert.deepEqual([w.refused(), w.conns(), w.pw()], [0, [1, 0], [0, 0]]);
});

test('사람이 누른 로그인마다 — 공통 계정으로 붙는 서버가 묻지 않고 거부했으면 그 서버만 멈춘다: 다른 서버로 확인하러 가지 않고, 견줄 서버가 없어도 계정은 멈추지 않는다', async () => {
  const { testSavedOs } = await import('../src/bmusage/onboard/connTest.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const { runSnapshotLocal } = await import('../src/bmusage/snapshot/run.js');
  const db = { snapshotStoreAvailable: async () => true, snapshotCountSince: async () => 0, snapshotPrune: async () => {}, snapshotInsert: async () => ({ ok: true }) };
  for (const [name, go] of Object.entries({
    '저장 항목 연결 시험': (c, id) => testSavedOs(raw(id), { by: 'own' }), '설치된 키 읽기': (c, id) => SVC.readInstalledKeys({ serverId: id, by: 'own' }),
    '저장 전 확인': (c, id) => SVC.probeOne([{ s: raw(id), ef: REFS.effectiveAccountOf(raw(id)) }], { accById: new Map([[c.acc, KS.accountById(c.acc)]]), by: 'own' }), '한 대로 다시 확인': (c, id) => SVC.verifyAccount({ accountId: c.acc, serverId: id, by: 'own' }),
    '진단 스냅샷': (c, id) => runSnapshotLocal({ target: { key: `snap-${id}`, vcenterId: 'vcA', osHost: REFS.withResolvedAuth([raw(id)], { feature: 'bm-usage' })[0] }, reason: '시험 사유', by: 'own', settings: {} }, { db: async () => db, authStop: async () => null, idrac: () => null }),
  })) for (const others of [[], ['']]) {
    const c = await crew('kinow', ...others); const r = await go(c, c.ids[0]); assert.equal(r.ok, false, name); assert.deepEqual([c.stop(), c.refused(), c.pw(), c.conns()], [null, 1, [0, ...others.map(() => 0)], [1, ...others.map(() => 0)]], `${name} · 다른 서버 ${others.length}대: ${JSON.stringify(r)}`);
    const ev = ST.listEvents().find((e) => e.kind === 'account-refused'); assert.deepEqual([ev?.kind, /에서 로그인 거부 · .* — 비밀번호를 보내지 않은 거부라 계정은 멈추지 않음$/.test(ev?.detail)], ['account-refused', true], `${name} — 확인한 서버가 없으니 ‘다른 서버에서는 로그인돼’ 라고 적지 않는다: ${ev?.detail}`);
    if (name === '저장 항목 연결 시험') assert.ok(r.reason.includes(UNASKED) && r.refusedHere === true && !r.accountStopped, r.reason);
  }
});

test('앞쪽에 비밀번호를 보내지 않은 서버가 몇 대든 뒤쪽 서버는 첫 주기부터 읽힌다(스토리지) — 닿은 서버를 망이 끊긴 것으로 세지 않는다 · 이 서버만의 비밀번호가 같은 서버들도', async () => {
  for (const front of [Array(4).fill('keyonly'), Array(9).fill('keyonly'), ['off', 'keyonly', 'off', 'keyonly'], ['off', 'kinow', 'off']]) {
    const c = await crew(...front, '', ''); for (const k of [1, 2]) { came.length = 0; await P.bmCollectNow('auto'); assert.deepEqual([c.stop(), c.pw().slice(front.length)], [null, [k, k]], `${front.join(' · ')} — ${k}번째 주기`); } assert.deepEqual(c.pw().slice(0, front.length), front.map(() => 0));
    assert.equal(came[0], c.S[front.length], '둘째 주기부터는 통하던 서버가 먼저 간다 — 계정 탐침이 앞쪽 서버마다 하나씩 줄 서지 않게');
    for (const s of BM.listBmServers()) BM.removeBmServer(s.id); const S = []; for (const h of [...front, '', '']) S.push(await site(h)); S.forEach((b) => reg(b)); for (const k of [1, 2]) { await P.bmCollectNow('auto'); assert.deepEqual(S.slice(front.length).map((b) => b.pw), [k, k], `이 서버만의 비밀번호 — ${front.join(' · ')} — ${k}번째 주기`); }
  }
  const dead = await crew('off', 'off', 'off', 'off', '', ''); await P.bmCollectNow('auto'); assert.deepEqual(dead.pw().slice(4), [0, 0], '견줌 — 연달아 닿지 않은 것은 예전대로 망이 끊긴 것으로 본다');
});

test('닿지 않는 서버 셋 사이에 비밀번호를 보내지 않은 서버가 끼어도 이번 주기는 거기서 쉰다(8E-5 — 끼면 연속이 지워져 다시 켠 뒤 첫 주기가 닿지 않는 서버 수 × 시한만큼 길었다) · 뒤쪽 서버는 다음 주기에 읽힌다', async (t) => {
  const off = (S) => S.filter((b) => b.how === 'off').reduce((n, b) => n + b.conns, 0); let later = 0; t.after(() => G._resetAccountGateForTest());
  for (const front of [['off', 'keyonly', 'off', 'keyonly', 'off', 'keyonly', 'off', 'off'], ['off', 'off', 'kinow', 'off', 'off', 'off']]) {
    const c = await crew(...front, '', ''); G._resetAccountGateForTest({ now: () => Date.now() + later }); const look = async (S, name) => {
      const cycle = async () => { await P.bmCollectNow('auto'); later += 600_000; return S.slice(front.length).map((b) => b.pw); };
      assert.deepEqual([await cycle(), off(S)], [[0, 0], 3], `${name} — 첫 주기: 닿지 않는 서버는 셋까지만`); assert.deepEqual([await cycle(), await cycle()], [[1, 1], [2, 2]], `${name} — 둘째 주기부터 읽힌다`);
    };
    await look(c.S, `공통 계정 · ${front.join(' · ')}`); assert.equal(c.stop(), null);
    for (const s of BM.listBmServers()) BM.removeBmServer(s.id); const S = []; for (const h of [...front, '', '']) S.push(await site(h)); S.forEach((b) => reg(b)); await look(S, `이 서버만의 비밀번호 · ${front.join(' · ')}`);
  }
});

test('앞쪽에 비밀번호를 보내지 않은 서버가 몇 대든 뒤쪽 서버는 읽힌다(사용률 · 집중 모니터링 · 서버 읽기) — 묻지 않고 거부하는 서버는 한 번 붙고 그 서버만 멈춘다', { skip: !sqlite }, async (t) => {
  const PU = await import('../src/bmusage/poller.js'); (await import('../src/bmusage/settings.js'))._resetForTest(); const FO = await import('../src/bmusage/focus/run.js'); const { readServer } = await import('../src/sshaccess/readServer.js');
  t.after(() => { PU._setFleetForTest(null); PU._resetForTest(); FO._resetFocusForTest(); FO._setFocusDepsForTest({}); });
  const use = async (...hows) => { const c = await crew(...hows); PU._resetForTest(); PU._setFleetForTest(async () => ({ bareMetal: c.ids.map((id, i) => ({ serverId: `f-${i}`, name: raw(id).name, serviceTag: `TAGF${nth}${i}`, vcenterId: 'vcA' })), virtualizationHosts: [] })); return c; };
  const c = await use(...Array(9).fill('keyonly'), '', ''); for (const k of [1, 2]) { await PU.pollBmUsageOnce({ trigger: 'auto' }); assert.deepEqual([c.stop(), c.pw().slice(9), c.conns().slice(0, 9)], [null, [k, k], Array(9).fill(k)], `${k}번째 주기 — 통하는 서버가 있으면 키만 받는 서버도 모두 다시 본다`); }
  const k = await use('kinow', '', ''); for (const _ of [1, 2, 3]) await PU.pollBmUsageOnce({ trigger: 'auto' }); assert.deepEqual([k.stop(), k.refused(), k.pw(), k.conns()], [null, 1, [0, 3, 3], [1, 3, 3]]);
  // 이 서버만의 비밀번호 — 모두 키만 받으면 다음 주기부터 셋만 붙어 본다 · 묻지 않고 거부한 서버는 한 번 붙고 멈춘 까닭과 푸는 길을 말한다
  const solo = async (...hows) => { for (const x of BM.listBmServers()) BM.removeBmServer(x.id); const S = []; for (const h of hows) S.push(await site(h)); const ids = S.map((b) => reg(b)); PU._resetForTest(); PU._setFleetForTest(async () => ({ bareMetal: ids.map((id, i) => ({ serverId: `g-${i}`, name: raw(id).name, serviceTag: `TAGG${nth}${i}`, vcenterId: 'vcA' })), virtualizationHosts: [] })); return S; }; const conns = (S) => S.reduce((n, b) => n + b.conns, 0);
  const g = await solo(...Array(6).fill('keyonly')); await PU.pollBmUsageOnce({ trigger: 'auto' }); assert.equal(conns(g), 6); await PU.pollBmUsageOnce({ trigger: 'auto' }); assert.equal(conns(g), 9);
  const [q] = await solo('kinow'); for (const _ of [1, 2, 3]) await PU.pollBmUsageOnce({ trigger: 'auto' }); const why = PU.usageDetailFor((await PU.currentTargets()).targets[0].key).detail.osError; assert.deepEqual([q.conns, q.pw], [1, 0]); assert.ok(why.includes(UNASKED) && /‘지금 수집’ 이 통하면 풀립니다/.test(why), why);
  // 집중 모니터링 — 분마다의 로그인도 같은 문을 지난다. 앞의 다섯이 키만 받아도 여섯째는 읽힌다(세션은 하나씩 한 분)
  const f = await crew(...Array(5).fill('keyonly'), ''); const { withResolvedAuth } = await import('../src/bmusage/onboard/refs.js'); FO._resetFocusForTest(); const said1 = [];
  FO._setFocusDepsForTest({ loadRules: async () => ({ focus: { intervalS: 60, durationMin: 1, corpMax: 9 } }), osAuthStop: async () => null, idracAuthStop: async () => null, rawBefore: async () => ({ rows: [] }), prevFor: async () => null, hwReader: async () => () => null, buildUsage: async () => ({ row: {} }), buildEntry: async () => ({ verdict: 'unknown' }), recordOsAuth: async (_t, o) => { said1.push([o.ok, !!o.errorText]); }, setTimer: (fn) => { const h = {}; h.p = Promise.resolve().then(fn); return h; }, clearTimer: () => {} });
  for (const [i, id] of f.ids.entries()) { const done = new Promise((r) => { const off = FO.onFocusEnd((ev) => { if (ev.key === `FO${i}`) { off(); r(ev); } }); }); const osHost = withResolvedAuth([raw(id)], { feature: 'bm-usage' })[0]; const r = await FO.startFocusLocal({ target: { key: `FO${i}`, name: `fo${i}`, vcenterId: 'vcA', paths: ['os'], osHost }, reason: '시험 사유', by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); await done; }
  assert.deepEqual([f.stop(), f.pw(), said1], [null, [0, 0, 0, 0, 0, 1], [...Array(5).fill([false, false]), [true, false]]]);
  // 서버 읽기(서버 정보 · 서버 명령) — 사람이 한 대씩
  const s = await crew(...Array(5).fill('keyonly'), 'kinow', ''); const read = (id) => readServer(id, { feature: 'server-info', plan: { linux: { command: 'true', timeoutMs: 5_000 } }, by: 'own' }); const codes = []; for (const id of s.ids) codes.push((await read(id)).code); assert.deepEqual([codes, s.stop(), s.refused(), s.pw()], [[...Array(5).fill('connect'), 'auth-rejected', 'ok'], null, 1, [0, 0, 0, 0, 0, 0, 1]]);
});

test('그 계정의 서버가 모두 비밀번호를 받지 않아도 주기가 길어지지 않는다 — 다음 주기부터는 셋만 붙어 보고 나머지는 쉰다(본 지 오래된 서버부터) · 다른 서버는 막지 않는다 · 하나라도 통하면 모두 다시 본다', async (t) => {
  let off = 0; const tick = () => { off += 600_000; }; const clock = () => G._resetAccountGateForTest({ now: () => Date.now() + off }); t.after(() => G._resetAccountGateForTest()); const all = (n, k = 8) => Array(k).fill(n);
  const diff = async (S, go) => { tick(); const was = S.map((b) => b.conns); await go(); return S.map((b, i) => b.conns - was[i]); }; const sum = (a) => a.reduce((n, x) => n + x, 0); const store = () => P.bmCollectNow('auto');
  const scene = async (S, ids, go, name) => {
    assert.deepEqual(await diff(S, go), all(1), `${name} — 처음 만난 주기에는 모두(뒤에 통하는 서버가 있을 수 있다)`); const next = [await diff(S, go), await diff(S, go), await diff(S, go)]; assert.deepEqual([next.map(sum), S.map((b) => b.conns), S.map((b) => b.pw)], [[3, 3, 3], [3, ...all(2, 7)], all(0)], `${name} — 셋씩 돌아가며`);
    const rows = ids.map((id) => P.getBmLatest().get(id)); assert.deepEqual([rows.filter((r) => r.error === TEXT).length, rows.filter((r) => /^(account-probe|same-cred)-unreached$/.test(r.authErrorCode) && /비밀번호 로그인을 받지 않는 서버/.test(r.error)).length], [3, 5], `${name} — 쉰 까닭을 망이 끊긴 것으로만 말하지 않는다`);
    S[6].how = ''; for (let i = 0; i < 3 && !S[6].pw; i += 1) await diff(S, go); assert.equal(S[6].pw, 1, `${name} — 비밀번호를 다시 받으면 사람이 풀지 않아도 차례가 온다`); assert.deepEqual(await diff(S, go), all(1), `${name} — 통한 서버가 있으면 쉬지 않는다`);
  };
  const c = await crew(...all('keyonly')); clock(); await scene(c.S, c.ids, store, '공통 계정'); assert.equal(c.stop(), null);
  for (const s of BM.listBmServers()) BM.removeBmServer(s.id); const S = []; for (const h of all('keyonly')) S.push(await site(h)); await scene(S, S.map((b) => reg(b)), store, '이 서버만의 비밀번호');
  // 문 하나로 — 같은 셈이 다른 서버를 막지 않고, 한 대만 거듭 보는 것(집중 모니터링)은 세지 않는다
  const k = await crew(...all('keyonly', 5)); clock(); const { withResolvedAuth } = await import('../src/bmusage/onboard/refs.js'); const srv = withResolvedAuth(k.ids.map(raw), { feature: 'bm-storage' }); let ran = 0;
  const go = async (s, r = LM.markPwUnsent({ ok: false })) => { const n = ran; const x = await G.gateAccountLogin(s, async () => { ran += 1; return r; }, { feature: 'bm-storage', rejected: () => false, stopped: (code) => ({ code }) }); return ran > n ? 'ran' : x.code; }; const each = async (list) => { const out = []; for (const s of list) out.push(await go(s)); return out; }; const HELD = 'account-probe-unreached';
  assert.deepEqual(await each([srv[0], srv[0], srv[0], srv[0], srv[0]]), all('ran', 5)); assert.deepEqual(await each(srv.slice(0, 4)), all('ran', 4), '처음 보는 서버는 세지 않는다'); assert.deepEqual(await each(srv.slice(0, 4)), ['ran', 'ran', 'ran', HELD]);
  assert.equal(await go(srv[4]), 'ran', '지난번에 그러지 않았던 서버는 막지 않는다'); assert.equal(await go(srv[0]), HELD); off += G.PROBE_MISS_HOLD_MS; assert.deepEqual(await each(srv), ['ran', 'ran', 'ran', HELD, HELD]);
  off += 24 * 3_600_000; assert.deepEqual(await each(srv), all('ran', 5), '하루가 지나면 모르는 서버로 본다'); assert.deepEqual(await each(srv), ['ran', 'ran', 'ran', HELD, HELD]); off += G.PROBE_MISS_HOLD_MS; await go(srv[0], { ok: true }); assert.deepEqual(await each([...srv, ...srv]), all('ran', 10));
  off += G.PROBE_MISS_HOLD_MS; await go(srv[4], { ok: true }); off += G.PROBE_MISS_HOLD_MS; assert.deepEqual(await each(srv), ['ran', 'ran', 'ran', HELD, 'ran'], '마지막 로그인이 통한 서버는 그런 서버가 아니다 — 막지 않는다');
  off += G.PROBE_MISS_HOLD_MS; await go(srv[4], { ok: true }); off += 72_000; assert.deepEqual(await each(srv.slice(0, 4)), ['ran', 'ran', 'ran', HELD]); await go(srv[4], { ok: true }); off += 72_000; assert.equal(await go(srv[0]), 'ran', '그 사이 하나가 통했으면 앞의 연속은 지워진다(빠른 길이 닫힌 뒤에도)');
  off += G.PROBE_MISS_HOLD_MS; const slow = []; for (const s of [...srv, srv[0]]) slow.push((await G.gateAccountLogin(s, async () => { off += G.PROBE_MISS_HOLD_MS; return LM.markPwUnsent({ ok: false }); }, { feature: 'bm-storage', rejected: () => false, stopped: (code) => ({ code }) })).code || 'ran'); assert.deepEqual(slow, all('ran', 6), '한 대에 2분씩 걸리면 앞의 것은 지난 일이다 — 이어 세지 않는다');
});

/** crew 와 같은 서버들이 저마다 같은 비밀번호를 갖는다(이 서버만의 비밀번호). */
async function solo(...hows) { for (const s of BM.listBmServers()) BM.removeBmServer(s.id); const S = []; for (const h of hows) S.push(await site(h)); return { S, ids: S.map((b) => reg(b)), stop: () => null, conns: () => S.map((b) => b.conns) }; }
/** 두 폴러 — 이름 → (‘auto’ · ‘manual’) 한 주기. 사용률은 지금 등록된 서버들을 자산으로 본다. */
async function pollers(t) {
  const PU = await import('../src/bmusage/poller.js'); (await import('../src/bmusage/settings.js'))._resetForTest(); const CG = await import('../src/sshaccess/credGate.js'); const { bmOwnPwOrder } = await import('../src/bmstor/collect.js'); let off = 0; const now = () => Date.now() + off;
  t.after(() => { G._resetAccountGateForTest(); CG._resetCredGateForTest?.(); PU._setFleetForTest(null); PU._resetForTest(); });
  const fresh = () => { G._resetAccountGateForTest({ now }); CG._resetCredGateForTest?.({ now }); bmOwnPwOrder._clear(); PU._resetForTest(); const ids = BM.listBmServers().map((s) => s.id); PU._setFleetForTest(async () => ({ bareMetal: ids.map((id, i) => ({ serverId: `q-${i}`, name: raw(id).name, serviceTag: `TAGQ${nth}${i}`, vcenterId: 'vcA' })), virtualizationHosts: [] })); };
  return { fresh, later: (ms) => { off += ms; }, go: { 스토리지: (how) => P.bmCollectNow(how), 사용률: (how) => PU.pollBmUsageOnce({ trigger: how }) } };
}
test('서버가 모두 키만 받던 공통 계정에서 한 대를 고치면(8E-4 — 사용률은 늘 목록 앞의 셋만 다시 봐서 한 시간 넘게 읽지 않았다) — 셋씩 돌아가며 곧 닿는다 · ‘지금 수집’ 은 쉬지 않고 모두 본다 · ‘한 대로 다시 확인’ 이 통한 서버는 다음 주기에 읽힌다', { skip: !sqlite }, async (t) => {
  const p = await pollers(t);
  for (const [name, go] of Object.entries(p.go)) {
    const scene = async (make = crew) => { const c = await make(...Array(8).fill('keyonly')); p.fresh(); const cycle = async (how = 'auto') => { p.later(600_000); const was = c.conns(); await go(how); return c.conns().map((n, i) => n - was[i]); }; const n = []; for (const _ of [1, 2]) n.push((await cycle()).reduce((a, x) => a + x, 0)); assert.deepEqual(n, [8, 3], name); c.S[7].how = ''; return { c, cycle, last: c.S[7] }; };
    const a = await scene(); for (let i = 0; i < 2 && !a.last.pw; i += 1) await a.cycle(); assert.equal(a.last.pw, 1, `${name} — 본 지 오래된 서버부터라 두 주기 안에 차례가 온다`); assert.deepEqual(await a.cycle(), Array(8).fill(1), `${name} — 통한 서버가 있으면 모두 다시 본다`);
    const b = await scene(); assert.deepEqual([await b.cycle('manual'), b.last.pw], [Array(8).fill(1), 1], `${name} — 사람이 누른 수집은 쉬지 않는다`); const own = await scene(solo); assert.deepEqual([await own.cycle('manual'), own.last.pw], [Array(8).fill(1), 1], `${name} — 이 서버만의 비밀번호도`);
    const d = await scene(); assert.equal((await SVC.verifyAccount({ accountId: d.c.acc, serverId: d.c.ids[7], by: 'own' })).ok, true); await d.cycle(); assert.equal(d.last.pw, 2, `${name} — 사람이 확인해 통한 서버는 바로 읽힌다`); for (const x of [a, b, d]) assert.equal(x.c.stop(), null);
  }
});

test('닿지 않는 서버가 앞에 몇 대든 뒤의 서버에 차례가 온다 — 통하지 못한 서버는 본 지 오래된 것부터 셋씩 본다(목록 순서로 되돌아가던 판은 다시 켠 뒤 뒤쪽의 정상 서버를 끝내 읽지 않았다 — 공통 계정은 열셋 · 이 서버만의 비밀번호는 여섯부터 · 배포판에도)', { skip: !sqlite }, async (t) => {
  const p = await pollers(t);
  for (const [name, go] of Object.entries(p.go)) for (const [kind, make] of [['공통 계정', crew], ['이 서버만의 비밀번호', solo]]) for (const front of [Array(16).fill('off'), Array(16).fill(['off', 'off', 'keyonly']).flat().slice(0, 24)]) {
    const { S, stop } = await make(...front, ''); p.fresh(); const n = []; for (let i = 0; i < 8; i += 1) { p.later(600_000); await go('auto'); n.push(S.at(-1).pw); } assert.deepEqual([n, stop()], [[0, 0, 0, 0, 0, 1, 2, 3], null], `${name} · ${kind} · ${front.length}대 뒤`);
  }
});

test('비밀번호를 받고 답하지 않는 서버(8E-1 — 다른 서버가 먼저 통하면 주기마다 같은 비밀번호가 갔다) — 두 번 이어 그러면 그 서버만 30분 쉰다: 두 폴러 · 공통 계정과 이 서버만의 비밀번호 · 다른 서버는 주기마다 읽힌다 · 다시 답하거나 자격을 고치면 바로 이어진다', { skip: !sqlite }, async (t) => {
  const p = await pollers(t);
  for (const [name, go] of Object.entries(p.go)) for (const [kind, make] of [['공통 계정', crew], ['이 서버만의 비밀번호', solo]]) {
    const { S, ids, stop } = await make('', 'drop', ''); p.fresh(); const at = `${name} · ${kind}`; const cycle = async (how = 'auto') => { p.later(600_000); await go(how); return S[1].pw; }; const seen = []; for (let i = 0; i < 6; i += 1) seen.push(await cycle());
    assert.deepEqual([seen, S[0].pw, S[2].pw, stop()], [[1, 2, 2, 2, 3, 3], 6, 6, null], `${at} — 10분 주기 여섯 번에 받은 누계`);
    assert.deepEqual([await cycle('manual'), await cycle()], [4, 4], `${at} — 사람이 누른 수집은 쉬지 않는다 · 또 답이 없으면 그때부터 다시 쉰다`);
    if (kind !== '공통 계정') { for (const b of [S[0], S[2]]) b.how = 'off'; await cycle(); for (const b of [S[0], S[2]]) b.how = ''; const was = S[0].pw; assert.deepEqual([await cycle(), S[0].pw - was], [5, 1], `${at} — 쉬는 서버는 차례의 맨 뒤에 그대로 있다(쉼이 끝난 주기의 첫 탐침이 되면 답 없음이 나머지를 막는다)`); } S[1].how = '';
    if (kind === '공통 계정') assert.deepEqual([await cycle('manual'), await cycle()], [5, 6], `${at} — 사람이 누른 수집이 통하면 바로 이어진다`); else { reg(S[1], { id: ids[1], username: 'other' }); assert.equal(await cycle(), 6, `${at} — 자격을 고치면 바로 붙는다`); }
  }
});

test('비밀번호와 코드를 함께 묻는 서버 · 비밀번호를 셋 이상 묻는 서버(8E-3 — 사용률 수집은 글로만 거부를 갈라 주기마다 다시 두드렸다) — 사용률 · 집중 모니터링도 스토리지처럼 한 번 붙고 그 서버만 멈춘다 · 다른 서버는 읽힌다 · 고친 뒤 푸는 길', { skip: !sqlite }, async (t) => {
  const p = await pollers(t); const PU = await import('../src/bmusage/poller.js'); const solo = async (...hows) => { for (const s of BM.listBmServers()) BM.removeBmServer(s.id); const S = []; for (const h of hows) S.push(await site(h)); const ids = S.map((b, i) => reg(b, { username: `u${i}` })); return { S, ids }; };
  const why = async () => PU.usageDetailFor((await PU.currentTargets()).targets[0].key).detail.osError; const used = (acc, b) => { const u = U.keyUsageView({ fingerprint: U.accountUseFingerprint(acc) }).rows.find((x) => x.server === `srv-${b.host}`); return [u?.lastOk, u?.lastCode]; }; const NO = [false, 'auth-rejected'];
  for (const how of ['code', 'many']) for (const [name, go] of Object.entries(p.go)) {
    const cycle = async (w = 'auto') => { p.later(600_000); await go(w); }; const at = `${name} · ${how}`;
    const c = await crew(how, '', ''); p.fresh(); for (const _ of [1, 2, 3]) await cycle(); assert.deepEqual([c.stop(), c.refused(), c.pw(), c.conns(), used(c.acc, c.S[0])], [null, 1, [0, 3, 3], [1, 3, 3], NO], `${at} — 공통 계정`);
    c.S[0].how = ''; await cycle('manual'); assert.equal(c.S[0].conns, 1); assert.equal((await SVC.verifyAccount({ accountId: c.acc, serverId: c.ids[0], by: 'own' })).ok, true); await cycle(); assert.equal(c.S[0].pw, 2, `${at} — 한 대로 다시 확인이 통하면 이어진다`);
    const { S } = await solo(how, ''); p.fresh(); for (const _ of [1, 2, 3]) await cycle(); assert.deepEqual([S[0].conns, S[0].pw, S[1].pw], [1, 0, 3], `${at} — 이 서버만의 비밀번호`); if (name === '사용률') assert.match(await why(), /비밀번호를 보내지 않았습니다.*‘지금 수집’ 이 통하면 풀립니다/);
    S[0].how = ''; await cycle(); assert.equal(S[0].conns, 1); await cycle('manual'); await cycle(); assert.equal(S[0].pw, 2, `${at} — 사람이 누른 수집이 통하면 이어진다`);
  }
  // 집중 모니터링 — 첫 분에 끝나고, 그 뒤의 주기 수집도 다시 두드리지 않는다
  const FO = await import('../src/bmusage/focus/run.js'); t.after(() => { FO._resetFocusForTest(); FO._setFocusDepsForTest({}); });
  FO._setFocusDepsForTest({ loadRules: async () => ({ focus: { intervalS: 60, durationMin: 5, corpMax: 9 } }), idracAuthStop: async () => null, rawBefore: async () => ({ rows: [] }), prevFor: async () => null, hwReader: async () => () => null, buildUsage: async () => ({ row: {} }), buildEntry: async () => ({ verdict: 'unknown' }), setTimer: (fn) => { const h = {}; h.p = Promise.resolve().then(fn); return h; }, clearTimer: () => {} });
  for (const make of [solo, crew]) {
    const { S: [b], acc } = await make('code'); p.fresh(); FO._resetFocusForTest(); const [target] = (await PU.currentTargets()).targets; const end = new Promise((r) => { const off = FO.onFocusEnd((ev) => { off(); r(ev); }); }); assert.equal((await FO.startFocusLocal({ target, reason: '시험 사유', by: 'own' })).ok, true); await end; assert.equal(b.conns, 1, '다섯 분 가운데 첫 분만');
    if (acc) assert.deepEqual(used(acc, b), NO, '사용 기록에도 거부로 남는다'); await p.go.사용률('auto'); assert.equal(b.conns, 1, '그 거부를 주기 수집도 안다');
  }
  // 정비 창 안이어도 거부는 ‘정비 중’ 이 아니다(글로 아는 거부와 같다)
  const row = (os) => ({ ok: false, target: {}, os: { ok: false, error: SSH_FIRST_FACTOR_CODE_TEXT, ...os } }); assert.deepEqual([row({ authFailed: true }), row({}), row({ error: UNASKED })].map((r) => PU.markInMaint([r], () => ({ active: true, windows: [] })).length), [0, 1, 0]);
});

test('수집 현황의 사유(8E-6 — 키만 받는 서버를 ‘SSH 연결 실패 — 포트 · 방화벽’ 이라 했다) — ‘비밀번호 로그인을 받지 않음’ 은 따로 센다 · 엣지의 것도 중앙에 그대로 온다 · 화면의 조치 두 길(키를 등록 · 비밀번호 로그인을 허용)이 통한다', { skip: !sqlite }, async (t) => {
  const p = await pollers(t); const PU = await import('../src/bmusage/poller.js'); const { sanitizeCollectHealth } = await import('../src/central/bmCollectHealthSanitize.js'); const { cleanSample } = await import('../src/central/bmPerfOpsPull.js');
  for (const s of BM.listBmServers()) BM.removeBmServer(s.id); const S = []; for (const h of ['keyonly', 'key', 'off', 'kinow', 'code']) S.push(await site(h)); const ids = S.map((b, i) => reg(b, { username: `h${i}` })); p.fresh(); const go = async () => { p.later(600_000); await p.go.사용률('auto'); return PU.collectHealthNow(); };
  const count = (h) => Object.fromEntries(h.node.reasons.map((x) => [`${x.path}:${x.code}`, [x.n, x.state]])); const h = await go(); const want = { 'os:no-password-login': [2, 'idracOnlyUnread'], 'os:ssh-error': [1, 'idracOnlyUnread'], 'os:auth': [2, 'auth'] };
  assert.deepEqual([count(h), h.byCorp.vcA.reasons], [want, { 'os:no-password-login': 2, 'os:ssh-error': 1, 'os:auth': 2 }]); const c = sanitizeCollectHealth(JSON.parse(JSON.stringify({ v: 1, ...h }))); assert.deepEqual([count(c), c.byCorp.vcA.reasons], [want, h.byCorp.vcA.reasons], '엣지 봉투'); assert.equal(cleanSample({ idx: 0, missOs: 'no-password-login' }).missOs, 'no-password-login', '집중 모니터링의 결측 분');
  S[0].how = ''; okOf(BM.setBmServerKeyRef(ids[1], okOf(KS.addKey({ name: 'k-8e6', privateKey: CLIENT, folderCorp: 'vcA' }, { by: 'own' })).key.id)); const n = await go(); assert.deepEqual([n.node.ok, count(n)], [2, { 'os:ssh-error': [1, 'idracOnlyUnread'], 'os:auth-stopped': [2, 'auth'] }]);
  // 표지로만 안다 — 표지가 없는 결과(글)의 답은 예전 그대로다
  for (const [r, code] of [[{ ok: false, error: TEXT }, 'ssh-error'], [{ ok: false, error: SSH_FIRST_FACTOR_CODE_TEXT }, 'ssh-error'], [{ ok: false, error: UNASKED }, 'auth'], [{ ok: false, error: TEXT, noPwLogin: true }, 'no-password-login'], [{ ok: false, error: SSH_FIRST_FACTOR_CODE_TEXT, authFailed: true }, 'auth'], [{ ok: false, error: 'x', authErrorCode: 'account-stopped', noPwLogin: true }, 'auth-stopped'], [{ ok: true, noPwLogin: true, authFailed: true }, '']]) assert.equal(osMissOf(r), code, JSON.stringify(r));
});

test('엣지가 대신 붙는 스토리지 수집(8E-3 — 회신에 접속 단계의 표지가 없어, 비밀번호와 코드를 함께 묻는 서버를 주기마다 다시 두드렸다) — 엣지가 가져가는 잡과 중앙이 바로 보내는 요청 둘 다: 거부한 서버는 한 번 붙고 멈춘다 · 키만 받는 서버는 멈추지 않는다 · 답이 없던 서버는 쉰다 · 사람이 누른 수집은 모두 본다', async (t) => {
  const express = (await import('express')).default; const { centralRouter } = await import('../src/routes/central.js'); const { collectorRouter } = await import('../src/routes/collector.js'); const { config } = await import('../src/config.js'); const W = await import('../src/agent/bmstorWorker.js');
  const app = express(); app.use('/api/central', express.json({ limit: '16mb' }), centralRouter); app.use('/api/collector', collectorRouter); const web = app.listen(0, '127.0.0.1'); await new Promise((r) => { web.once('listening', r); }); const url = `http://127.0.0.1:${web.address().port}`; const was = { ...config.agent };
  t.after(() => { Object.assign(config.agent, was); web.closeAllConnections?.(); web.close(); }); Object.assign(config.agent, { centralUrl: url, centralToken: 'ctok-3141', name: 'edge-a' }); put('collectors.json', { collectors: [{ id: 'edge-a', name: 'edge-a', url, token: 'coltok-3141' }] });
  const p = await pollers(t); const hows = ['code', 'many', 'kinow', 'reject', 'keyonly', 'drop', '']; const stopped = (id) => !!P.bmstorAuthStopFor(raw(id)); const row = (id) => P.getBmLatest().get(id);
  for (const dispatch of ['poll', 'push']) {
    for (const s of BM.listBmServers()) BM.removeBmServer(s.id); const S = []; for (const h of hows) S.push(await site(h)); const ids = S.map((b, i) => reg(b, { username: `u${i}`, agent: 'edge-a', dispatch })); p.fresh();
    const cycle = async (how = 'auto') => { p.later(600_000); await P.bmCollectNow(how); if (dispatch === 'poll') await W.runBmstorWorkerOnce(); return S.map((b) => b.conns); };
    await cycle(); await cycle(); assert.deepEqual([await cycle(), S.map((b) => b.pw)], [[1, 1, 1, 1, 3, 2, 3], [0, 0, 0, 1, 0, 2, 3]], `${dispatch} — 세 주기`); assert.deepEqual(ids.map(stopped), [true, true, true, true, false, false, false], dispatch);
    assert.match(row(ids[0]).error, /비밀번호를 보내지 않았습니다.*‘지금 수집’ 이 통하면 풀립니다/); assert.match(row(ids[5]).error, /30분\) 쉽니다/); assert.equal(row(ids[6]).ok, true);
    assert.deepEqual(await cycle('manual'), [2, 2, 2, 2, 4, 3, 4], `${dispatch} — 사람이 누른 수집`); for (const b of S) b.how = ''; await cycle('manual'); assert.deepEqual([ids.map(stopped), ids.map((id) => row(id).ok), await cycle()], [Array(7).fill(false), Array(7).fill(true), [4, 4, 4, 4, 6, 5, 6]], `${dispatch} — 통하면 풀린다`);
  }
  // 그 칸이 없는 옛 엣지의 회신은 예전처럼 글로 가른다 · 중앙은 실패한 결과의 true 만 받는다
  const reply = (x) => { const id = reg({ host: '10.77.0.1', port: 22 }, { username: `o${nth += 1}`, agent: 'edge-a' }); P.applyBmstorResults('edge-a', [{ id, mounts: [], ...x }]); return [stopped(id), 'authFailed' in row(id)]; };
  assert.deepEqual([{ ok: false, error: SSH_FIRST_FACTOR_CODE_TEXT }, { ok: false, error: SSH_FIRST_FACTOR_CODE_TEXT, authFailed: true }, { ok: false, error: SSH_FIRST_FACTOR_CODE_TEXT, authFailed: 'yes' }, { ok: false, error: SSH_FIRST_FACTOR_CODE_TEXT, authFailed: 1 }, { ok: true, authFailed: true }, { ok: false, error: UNASKED }, { ok: false, error: TEXT }].map(reply),
    [[false, false], [true, true], [false, false], [false, false], [false, false], [true, false], [false, false]]);
});

test('탐침의 차례 — 비밀번호를 보내지 않은 서버는 다음부터 통하던 서버 뒤로 간다(성공으로도 거부로도 적지 않는다) · 일괄 문은 그 서버를 세지 않고 다음 하나를 내보낸다', async () => {
  const CG = await import('../src/sshaccess/credGate.js'); const denied = (r) => r?.authFailed === true; const un = (o = {}) => LM.markPwUnsent({ ok: false, ...o }); assert.deepEqual([CG.credVerdict(un(), denied), CG.credVerdict(un({ authFailed: true }), denied), CG.credVerdict({ ok: false, authFailed: true }, denied), CG.credVerdict({ ok: false }, denied)], ['unsent', 'unsent', 'rejected', 'other'], '그 서버를 멈추는 거부라도 같은 비밀번호를 쓰는 나머지의 일은 아니다');
  const po = CG.makeProbeOrder(); po.note('b', un({ authFailed: true }), denied); po.note('c', { ok: false }, denied); po.note('d', { ok: false, authFailed: true }, denied); po.note('e', { ok: true }, denied); assert.deepEqual(po.order(['a', 'b', 'c', 'd', 'e', 'f'], (x) => x), ['e', 'a', 'f', 'b', 'c', 'd']);
  const rows = ['g', 'h', 'i', 'j']; for (const x of ['h', 'g']) po.note(x, { ok: false }, denied); po.note('i', un(), denied); const held = { ok: false, authErrorCode: 'account-probe-unreached' }; for (const x of ['g', 'e', 'd']) po.note(x, held, denied); assert.deepEqual(po.order([...rows, 'e', 'd'], (x) => x), ['j', 'e', 'd', 'i', 'h', 'g'], '통하지 못한 서버는 본 지 오래된 것부터 — 이번에 접속하지 않았어도 그대로 · 비밀번호를 보내지 않은 서버가 닿지 않은 서버보다 먼저');
  const run = async (list) => { const g = CG.makeCredGate({ rejected: denied, missMax: 3, held: (code) => ({ code }), recheck: true }); const out = []; for (const x of list) out.push(await g('K', async () => (/^un/.test(x) ? un({ authFailed: true }) : x === 'miss' ? { ok: false } : x === 'no' ? { ok: false, authFailed: true } : { ok: true }), { again: x === 'un+' })); return out.map((r) => r.code || (r.ok ? 'ok' : 'x')); };
  assert.deepEqual(await run(['un', 'un', 'un', 'un', 'un', 'ok', 'ok']), ['x', 'x', 'x', 'x', 'x', 'ok', 'ok']); assert.deepEqual(await run(['miss', 'un', 'miss', 'un', 'miss', 'un', 'ok']), ['x', 'x', 'x', 'x', 'x', 'same-cred-unreached', 'same-cred-unreached'], '비밀번호를 보내지 않은 서버는 ‘닿지 않음’ 의 연속을 세지도 지우지도 않는다'); assert.deepEqual(await run(['miss', 'un', 'miss', 'ok']), ['x', 'x', 'x', 'ok']);
  assert.deepEqual(await run(['miss', 'miss', 'miss', 'ok']), ['x', 'x', 'x', 'same-cred-unreached'], '견줌 — 연달아 닿지 않으면 예전대로'); assert.deepEqual(await run(['un', 'no', 'ok']), ['x', 'x', 'same-cred-rejected'], '견줌 — 보낸 비밀번호의 거부는 예전대로 나머지에 보내지 않는다');
  // 이 서버만의 비밀번호를 보냈는데 답이 없던 서버(8E-1) — 통하지도 거부하지도 않은 채 또 그러면 30분 쉰다. 접속처와 비밀번호로 적는다
  let off = 0; CG._resetCredGateForTest({ now: () => 1_000_000 + off }); const sent = LM.markPasswordSent({ ok: false }); const A = { host: '10.1.1.1', port: 22, username: 'm', password: 'a' }; const no = { ok: false, authFailed: true }; const rest = (rows, srv = A) => { const q = CG.makeProbeOrder(); for (const [r, s = A] of rows) q.note('a', r, denied, null, s); return q.resting(srv); };
  assert.deepEqual([[[sent]], [[sent], [sent]], [[sent], [{ ok: true }], [sent]], [[sent], [no], [sent]], [[sent], [{ ok: false }], [un()], [sent]], [[sent], [sent], [{ ok: true }]]].map((rows) => rest(rows)), [false, true, false, false, true, false], '닿지 않은 것 · 비밀번호를 보내지 않은 것은 셈을 바꾸지 않는다');
  for (const o of [{ host: '10.1.1.2' }, { port: 2222 }, { username: 'n' }, { password: 'b' }]) assert.deepEqual([rest([[sent], [sent]], { ...A, ...o }), rest([[sent, { ...A, ...o }], [sent]])], [false, false], JSON.stringify(Object.keys(o))); assert.equal(rest([[sent], [sent]], { ...A, credAccountId: 'x' }), false, '공통 계정은 계정 문이 정한다');
  const q = CG.makeProbeOrder(); for (const _ of [1, 2]) q.note('a', sent, denied, null, A); const at = (ms) => { off += ms; return q.resting(A); }; assert.deepEqual([at(CG.SERVER_SENT_HOLD_MS - 1), at(1)], [true, false]); q.note('a', sent, denied, null, A); assert.deepEqual([at(0), at(-1)], [true, false], '쉰 뒤에도 답이 없으면 바로 다시 쉰다 · 시계가 뒤로 갔으면 쉬지 않는다'); CG._resetCredGateForTest();
  for (const x of Object.values(CG.SAME_CRED_TEXT)) assert.deepEqual([isAuthFailureText(x), isSshAuthError({ message: x }), isPeerRejectText(x), x.includes('`')], [false, false, false, false], `보내지 않은 까닭의 글이 거부로 읽히지 않는다(엣지 회신에는 글만 간다) — ${x}`);
  assert.deepEqual(await run(['un+', 'un+', 'un+', 'un+', 'miss', 'ok', 'un+']), ['x', 'x', 'x', 'same-cred-unreached', 'x', 'ok', 'x'], '지난번에도 그랬던 서버(un+)끼리만 쉰다 — 다른 서버는 막지 않고, 통한 뒤에는 쉬지 않는다'); assert.deepEqual(await run(['un', 'un', 'un', 'un+']), ['x', 'x', 'x', 'x'], '처음 그런 서버는 세지 않는다');
});

test('거부를 다른 서버로 확인할 때 — 확인하러 간 서버가 비밀번호 로그인을 받지 않으면 그다음 서버에게 묻는다(거부로 세지 않는다)', async (t) => {
  const c = await crew('', '', ''); const ask = (i) => SVC.verifyAccount({ accountId: c.acc, serverId: c.ids[i], by: 'own' }); for (const i of [2, 1, 0]) assert.equal((await ask(i)).ok, true);   // 셋 다 통한 적이 있다 — 확인은 가장 최근에 통한 1번부터
  c.zero(); c.S[0].how = 'keyonly'; c.S[1].how = 'reject'; const r = await ask(1); assert.equal(r.ok, false); assert.match(r.reason, /이 서버만 멈췄습니다 — 계정은 멈추지 않았습니다/); assert.deepEqual([c.stop(), c.refused(), c.pw(), c.conns()], [null, 1, [0, 1, 1], [1, 1, 1]], '거부한 2번 하나만 적힌다');
  const k = await crew('', '', ''); const go = (i) => SVC.verifyAccount({ accountId: k.acc, serverId: k.ids[i], by: 'own' }); for (const i of [2, 1, 0]) assert.equal((await go(i)).ok, true);
  k.zero(); k.S[0].how = 'kinow'; k.S[1].how = 'reject'; await go(1); assert.deepEqual([k.stop(), k.refused(), k.pw(), k.conns()], [null, 1, [0, 1, 1], [1, 1, 1]], '묻지 않고 거부한 것도 그 비밀번호의 답이 아니다 — 다음 서버에게 묻는다');
  // 방금 비밀번호를 보내지 않은 채 끝난 서버에게는 나중에 묻는다 — 계정 문이 빠른 길에서 본 것도, 탐침으로 본 것도(통한 지 1분이 지남)
  let off = 0; t.after(() => G._resetAccountGateForTest()); const { withResolvedAuth } = await import('../src/bmusage/onboard/refs.js');
  for (const wait of [0, 72_000]) {
    const q = await crew('keyonly', '', 'reject'); off = 0; G._resetAccountGateForTest({ now: () => Date.now() + off }); const srv = withResolvedAuth(q.ids.map(raw), { feature: 'bm-storage' }); const gate = (i, r) => G.gateAccountLogin(srv[i], async () => r, { feature: 'bm-storage', rejected: () => false, stopped: (code) => ({ code }) });
    await gate(1, { ok: true }); await gate(0, { ok: true }); off += wait; await gate(0, LM.markPwUnsent({ ok: false })); await SVC.verifyAccount({ accountId: q.acc, serverId: q.ids[2], by: 'own' }); assert.deepEqual([q.stop(), q.refused(), q.conns()], [null, 1, [0, 1, 1]], `${wait ? '탐침' : '빠른 길'} — 1번이 가장 최근에 통했지만 2번에게 먼저 묻는다`);
  }
});

test('사람이 고른 한 대로 다시 확인 — 비밀번호 로그인을 받지 않는 서버면 그렇게 말하고 계정 · 서버 어느 것도 멈추지 않는다 · 사용 기록에도 거부가 아니다', async () => {
  const c = await crew('keyonly', ''); const r = await SVC.verifyAccount({ accountId: c.acc, serverId: c.ids[0], by: 'own' }); assert.deepEqual([r.ok, r.reason, c.stop(), c.refused(), c.pw()], [false, TEXT, null, 0, [0, 0]]);
  const use = U.keyUsageView({ fingerprint: U.accountUseFingerprint(c.acc) }).rows[0]; assert.deepEqual([use.lastOk, use.lastCode], [false, 'no-password-login']); assert.equal(isAuthFailureText(use.lastCode), false);
  // 묻지 않고 거부한 서버 — 그 까닭을 말하고 그 서버만 멈춘다(견줄 다른 서버가 없어도 계정은 멈추지 않는다)
  const k = await crew('kinow', ''); const n = await SVC.verifyAccount({ accountId: k.acc, serverId: k.ids[0], by: 'own' }); assert.ok(n.reason.includes(UNASKED) && /이 서버만 멈춰 있습니다 — 계정은 멈추지 않았습니다/.test(n.reason), n.reason); assert.deepEqual([n.ok, k.stop(), k.refused(), k.pw(), k.conns()], [false, null, 1, [0, 0], [1, 0]]); assert.equal(U.keyUsageView({ fingerprint: U.accountUseFingerprint(k.acc) }).rows[0].lastCode, 'auth-rejected');
  // 서버 읽기의 사용 기록도 같은 이름이다
  const { readServer } = await import('../src/sshaccess/readServer.js'); const b = await site('keyonly'); const id = reg(b); await readServer(id, { feature: 'server-info', plan: { linux: { command: 'true', timeoutMs: 5_000 } }, by: 'own' }); assert.equal(U.keyUsageView({ fingerprint: U.ownUseFingerprint(id) }).rows[0].lastCode, 'no-password-login');
});

test('Hyper-V 등록(호스트들이 같은 계정) — 첫 호스트에 비밀번호를 보내지 않았으면 다음 호스트를 읽는다 · 키만 받는 호스트는 멈추지 않고, 묻지 않고 거부한 호스트는 그 호스트만 멈춘다(하나뿐이면 등록이 멈춘다) · 거부한 호스트면 예전대로 거기서 그친다', async () => {
  const pair = async (how) => { const n = net24(); const a = await site(how, { host: `${n}.1` }); const b = await site('', { host: `${n}.2`, port: a.port }); return { a, b, hosts: [a.host, b.host] }; };
  const go = (hosts, port) => HV.collectRegistration({ id: 'hv1', name: 'hv1', vcenterId: 'vcA', kind: 'cluster', hosts, sshPort: port, username: 'monitor', password: PW });
  for (const [how, stops, says] of [['keyonly', undefined, TEXT], ['kinow', true, UNASKED], ['code', true, SSH_FIRST_FACTOR_CODE_TEXT]]) {
    const { a, b, hosts } = await pair(how); const s = await go(hosts, a.port); assert.deepEqual([s.hosts.map((h) => h.ok), a.pw, b.pw, HV.snapshotAuthFailed(s)], [[false, true], 0, 1, false], how); assert.deepEqual([s.hosts[0].authFailed, s.hosts[0].error], [stops, says], `${how} — 멈출 호스트는 폴러가 다음 주기부터 건너뛴다(skipHosts)`);
    const one = await go([a.host], a.port); assert.deepEqual([one.ok, HV.snapshotAuthFailed(one), a.pw], [false, stops === true, 0], `${how} — 그 호스트 하나뿐이면 등록의 답이 된다`);
  }
  const { a, b, hosts } = await pair('reject'); const s = await go(hosts, a.port); assert.deepEqual([s.hosts[0].authFailed, a.pw, b.conns, HV.snapshotAuthFailed(s)], [true, 1, 0, true]);
});

test('예약 SSH 점검 — 키만 받는 서버면 그렇게 말하고 다음 주기에도 다시 본다(멈춘 자격으로 적지 않는다) · 거부한 서버면 예전대로 한 번에 멈춘다 · 묻지 않고 거부한 서버 · 첫 물음에 답하지 않은 서버도 그렇다', async () => {
  const T = await import('../src/rma/testRunner.js'); const { buildTest } = await import('../src/rma/tests.js'); T._resetSshLoginsForTest();
  const run = (b) => { const spec = buildTest('ssh', { host: b.host, port: b.port, credentialId: 'cred_a', command: 'true', timeoutMs: 20_000 }); assert.equal(spec.ok, true, spec.issue); return T.runTest(spec, { allowSsh: true, sshTargets: [b.host], resolveCreds: async () => ({ ok: true, secret: { kind: 'password', username: 'monitor', password: PW } }) }); };
  const k = await site('keyonly'); for (const _ of [1, 2]) { const r = await run(k); assert.deepEqual([r.status, r.reply, r.sshRejected], ['bad', TEXT, undefined]); } assert.deepEqual([k.pw, k.conns], [0, 2]);
  const w = await site('reject'); const r1 = await run(w); assert.equal(r1.sshRejected, true); assert.match((await run(w)).reply, /멈춘 상태/); assert.deepEqual([w.pw, w.conns], [1, 1]);
  for (const how of ['kinow', 'code', 'many']) { const s = await site(how); const r = await run(s); assert.deepEqual([r.sshRejected, /비밀번호를 보내지 않았습니다/.test(r.reply)], [true, true], `${how}: ${r.reply}`); assert.match((await run(s)).reply, /멈춘 상태/); assert.deepEqual([s.pw, s.conns], [0, 1], `${how} — 서버는 실패로 센다: 주기마다 다시 두드리지 않는다`); }
});

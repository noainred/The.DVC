// v3.118 — 비밀번호 일괄 변경 사용자 결정 구현(그룹 D: 화면 · 라우트)의 회귀 시험.
//   항목 5 법인별 시간대(틀린 이름 400 · 상한 · 등록부 대조 · 약화 판정) · 항목 6 ① 닫기 · 취소 미리보기 ② 미변경 정리 확인 표지 ③ 형식 검사를 OTP 앞으로 ·
//   twin 표시 꼴 · 화면 소스(확인 창 · window.confirm 없음 · twin · uncompared).
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwnext118d-'));
process.env.CONFIG_DIR = tmp;
process.env.AUTH_ENABLED = 'true';
delete process.env.DATA_SOURCE;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');
const WEB = path.join(HERE, '..', '..', 'web', 'src', 'views', 'tools', 'pwrotate');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

// 본인 OTP 가 실제로 쓰이는지 보려고 OTP 를 등록한 계정을 둔다(실제 TOTP — 서버 · 장비 접속 없음)
const { generateSecret, generateToken } = await import('../src/auth/totp.js');
const SECRET = generateSecret();
fs.writeFileSync(path.join(tmp, 'users.json'), JSON.stringify({ users: [{ username: 'alice', role: 'admin', totpEnabled: true, totpSecret: SECRET }] }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const V = await import('../src/pwrotate/views.js');
const St = await import('../src/pwrotate/settings.js');
const D = await import('../src/pwrotate/db.js');
const RT = await import('../src/routes/admin/pwrotate.js');
const WT = await import('../../web/src/views/tools/pwrotate/pwText.js');

/* ── 가짜 라우터: 핸들러 줄 전체를 잡는다(마지막 = 핸들러 · 그 앞 = 본인 OTP 게이트) ── */
const chains = new Map();
{
  const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h);
  RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') });
}
const mkRes = (done) => ({ code: 200, headers: {}, body: null, status(c) { this.code = c; return this; }, set(k, v) { this.headers[k] = v; return this; }, json(b) { this.body = b; done?.(); return this; }, send(b) { this.body = b; done?.(); return this; } });
const reqOf = (key, { body = {}, params = {}, query = {}, user = 'alice' } = {}) => { const [m, p] = key.split(' '); return { method: m.toUpperCase(), route: { path: p }, body, params, query, user: { username: user }, ip: '127.0.0.1' }; };
/** 핸들러만 부른다(게이트 없이 — 기존 시험과 같은 방식). */
async function call(key, o = {}) { const res = mkRes(); await chains.get(key).at(-1)(reqOf(key, o), res); return res; }
/** 본인 OTP 게이트만 부른다 — 응답이 나가거나 next 가 불릴 때까지 기다린다. */
function otpGate(key, o = {}) {
  return new Promise((resolve) => {
    const h = chains.get(key);
    const res = mkRes(() => resolve({ res, next: false }));
    h.at(-2)(reqOf(key, o), res, () => resolve({ res, next: true }));
  });
}
/** 30초 경계에서 떨어뜨린 TOTP 단계(검증 창 ±1 안) — 경계 가까이면 다음 단계까지 기다린다. */
async function freshCounter() {
  const left = 30_000 - (Date.now() % 30_000);
  if (left < 10_000) await new Promise((r) => setTimeout(r, left + 50));
  return Math.floor(Date.now() / 30_000);
}

/* ── 가짜 통로 · 회차 ── */
const servers = new Map();
const fakeCh = () => ({
  ssh: {
    kind: 'ssh',
    async open(t, account, password) {
      const sv = servers.get(t.key);
      if (!sv) return { login: 'unreachable' };
      if (sv[account] !== password) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true, family: 'linux',
        async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: 0, escalation: 'root', accounts: o, uses: {} }; },
        async trySudo() { return 'not-allowed'; }, async trySu(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; }, async trySuDropped(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        async change(p) { sv[p.account] = p.newValue; return { ok: true }; },
        rekey() {}, async close() {} } };
    },
    async validate(t, a, pw) { const sv = servers.get(t.key); return sv && sv[a] === pw ? 'ok' : 'unknown'; },
  },
});
const rowsOf = (keys, corp = 'vc1') => keys.map((key, i) => {
  servers.set(key, { root: 'Old#Pass1' });
  return { key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `srv-${i}`, hostName: `srv-${i}`, ip: `10.8.0.${i + 1}`, port: 22, corp, corpName: corp, vcenterId: corp, datacenterId: '', exec: 'local', ad: 'unknown', adDc: null, laps: null, source: 'test', account: '' };
});
const OP_BODY = { campaign: '시험 작전', kind: 'os', method: 'random', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5 };
const mkOp = (name, rows, extra = {}) => O.createOp({ ...OP_BODY, campaign: name, ...extra }, { by: 'alice', _targets: { rows } });
const resetRun = () => { X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); };
const routeSrc = () => stripComments(fs.readFileSync(path.join(SRC, 'routes', 'admin', 'pwrotate.js'), 'utf8'));

/* ══ 항목 6 ③ — 형식 검사는 OTP 앞 ══ */

test('③ 본인 OTP 를 받는 라우트는 전부 형식 검사 표(PRE_OTP)에 있고, 게이트는 그 검사를 OTP 확인보다 먼저 한다(소스)', () => {
  const src = routeSrc();
  const otpRoutes = [...src.matchAll(/adminRouter\.(post|put|delete)\('([^']+)', \.\.\.gateOtp,/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.ok(otpRoutes.length >= 19, `OTP 라우트 ${otpRoutes.length}개`);
  assert.deepEqual([...otpRoutes].sort(), Object.keys(RT.PRE_OTP).sort(), 'OTP 라우트 = 형식 검사 표의 열쇠(빠진 라우트 · 남은 열쇠 없음)');
  for (const k of otpRoutes) assert.equal(typeof RT.PRE_OTP[k], 'function', k);
  // 게이트: 형식 검사 → 본인 OTP 순서
  const gate = src.slice(src.indexOf('function requireOwnOtp'), src.indexOf('function checkOwnOtp'));
  assert.match(gate, /PRE_OTP\[routeKey\(req\)\]/);
  assert.ok(gate.indexOf('check(req)') > 0 && gate.indexOf('check(req)') < gate.indexOf('checkOwnOtp(req, res, next)'), '형식 검사가 먼저');
  assert.equal(/verifyUserOtp/.test(gate), false, 'OTP 확인은 형식 검사 뒤의 함수에서만');
  const own = src.slice(src.indexOf('function checkOwnOtp'), src.indexOf('const gateOtp'));
  assert.match(own, /verifyUserOtp\(name, req\.body\?\.otp\)/);
  // 표 · 회차 만들기 형식 검사는 요청만 본다 — 원장 · 금고 · 대상 목록 · 설정 파일 · 등록부를 읽는 호출이 없다(OTP 없이 서버 상태를 캐묻는 통로 금지)
  const table = src.slice(src.indexOf('export const PRE_OTP'), src.indexOf('async function vaultState'));
  // 회차 만들기 형식 검사는 ops.js 의 한 벌이다(v3.118 수정 Y10 — 라우트는 그 함수를 부르는 얇은 길 · createOp 도 같은 함수를 첫 줄에서 부른다)
  const opsSrc = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate', 'ops.js'), 'utf8'));
  const fmt = opsSrc.slice(opsSrc.indexOf('export function createOpFormat'), opsSrc.indexOf('export async function createOp('));
  assert.match(src.slice(src.indexOf('export async function createOpFormat'), src.indexOf('const body = ')), /O\.createOpFormat\(b\)/, '라우트는 ops.createOpFormat 을 부른다(두 벌이 아니다)');
  assert.match(opsSrc.slice(opsSrc.indexOf('export async function createOp('), opsSrc.indexOf('const settings = loadSettings()')), /createOpFormat\(input\)/, 'createOp 도 같은 함수를 설정 · 대상 목록을 읽기 전에 부른다');
  for (const [name, seg] of [['PRE_OTP', table], ['createOpFormat', fmt]]) {
    assert.ok(seg.length > 200, name);
    assert.equal(/loadSettings|pendingSettings|pwDb|loadTargets|vaultOk|vaultState|keyReady|listLinks|listExtra|opRow|opView|assertCorp|corpNames|currentValue|listLedger|readJsonFile|fingerprint|recover\(|ledger\.js|db\.js|targets\.js|runner\.js|fs\./.test(seg), false, `${name} 는 서버 상태를 읽지 않는다`);
  }
});

test('③ 형식이 틀린 요청은 OTP 를 쓰지 않는다 — 같은 코드로 다음 요청이 통과하고(1회용), 그 뒤에는 그 코드가 거부된다', async () => {
  const ctr = await freshCounter();
  const otp = generateToken(SECRET, { counter: ctr });
  const id = { id: 'op-none' };
  // 맞는 OTP 를 실은 채 형식이 틀린 요청들 — 전부 400 이고 다음 단계(핸들러)로 넘어가지 않는다
  const BAD = [
    ['put /pwrotate/settings', { body: { otp, settings: 'x' } }],
    ['put /pwrotate/settings', { body: { otp, settings: { window: { tzByCorp: { vc1: 'Mars/Olympus' } } } } }],
    ['post /pwrotate/ops', { body: { otp, ...OP_BODY, campaign: 'x' } }],
    ['post /pwrotate/ops/:id/precheck', { params: id, body: { otp, keys: { a: 1 } } }],
    ['post /pwrotate/ops/:id/wave', { params: id, body: { otp, corps: 'vc1' } }],
    ['post /pwrotate/ops/:id/resolve', { params: id, body: { otp, key: 'x:1' } }],
    ['post /pwrotate/ops/:id/close', { params: id, body: { otp, cancel: 'true' } }],
    ['post /pwrotate/ledger/reveal', { body: { otp, key: 'x:1' } }],
    ['post /pwrotate/ledger/rederive', { body: { otp, key: 'x:1', account: 'root', seed: 'short' } }],
    ['post /pwrotate/ledger/offsite', { body: { otp, passphrase: 'short' } }],
    ['post /pwrotate/extra-targets', { body: { otp, servers: [{ host: 'bad host', kind: 'bm-linux' }] } }],
    ['put /pwrotate/ad/:id', { params: { id: 'vc1' }, body: { otp, url: 'ldap://plain.example', baseDn: 'DC=a,DC=b', bindDn: 'cn=r,dc=a,dc=b' } }],
  ];
  for (const [key, o] of BAD) {
    const r = await otpGate(key, o);
    assert.equal(r.next, false, key); assert.equal(r.res.code, 400, `${key} → ${r.res.code} ${JSON.stringify(r.res.body)}`);
    assert.equal(r.res.body.ok, false); assert.equal(r.res.body.otpFailed, undefined, key); assert.equal(r.res.headers['Cache-Control'], 'no-store', key);
    assert.equal(JSON.stringify(r.res.body).includes(otp), false);
  }
  // 그 코드는 아직 쓰이지 않았다 — 형식이 맞는 요청이 같은 코드로 게이트를 지난다
  const ok = await otpGate('post /pwrotate/ops/:id/precheck', { params: id, body: { otp, keys: ['x:1'] } });
  assert.equal(ok.next, true, `형식이 맞는 요청은 게이트를 지난다 — ${JSON.stringify(ok.res.body)}`);
  // 이제는 쓰였다(1회용) — 같은 코드는 거부
  const again = await otpGate('post /pwrotate/ops/:id/precheck', { params: id, body: { otp, keys: ['x:1'] } });
  assert.equal(again.next, false); assert.equal(again.res.code, 403); assert.equal(again.res.body.otpFailed, true);
  // 형식은 맞고 OTP 가 틀리면 403(형식 검사가 OTP 를 대신하지 않는다) · 표에 없는 경로(가정)에도 OTP 는 그대로 묻는다
  const wrong = await otpGate('post /pwrotate/ops/:id/close', { params: id, body: { otp: '000000' } });
  assert.equal(wrong.next, false); assert.equal(wrong.res.code, 403); assert.equal(wrong.res.body.otpFailed, true);
  const h = chains.get('post /pwrotate/ops/:id/close');
  const unknown = await new Promise((resolve) => { const res = mkRes(() => resolve({ res, next: false })); h.at(-2)({ ...reqOf('post /pwrotate/nope', { body: {} }) }, res, () => resolve({ res, next: true })); });
  assert.equal(unknown.next, false); assert.equal(unknown.res.code, 403);
});

test('③ 형식 검사 표 — 라우트마다 틀린 본문은 400, 맞는 본문은 통과(서버 상태와 무관 · 값은 문구에 없다)', async () => {
  const id = { id: 'op-none' };
  const link = { url: 'ldaps://dc1.corp.example', baseDn: 'DC=corp,DC=example', bindDn: 'CN=reader,DC=corp,DC=example' };
  const CASES = [
    ['put /pwrotate/settings', {}, [{}, { settings: null }, { settings: {} }, { settings: { failpct: 3 } }, { settings: { breaker: { failpct: 3 } } }, { settings: { window: { timezone: 'UTC' } } }, { settings: { complexity: { len: 9 } } }, { settings: [1] }, { settings: { linuxLogin: ['CORP\\admin'] } }, { settings: { window: 'x' } }, { settings: { window: { tz: 'Not/AZone' } } }, { settings: { window: { tzByCorp: ['a'] } } }, { settings: { window: { tzByCorp: { vc1: 7 } } } }], [{ settings: { batchSize: 5 } }, { settings: { window: { tz: 'Europe/Warsaw', tzByCorp: { vc1: 'America/New_York' } } } }, { settings: { window: { tzByCorp: {} } } }]],
    ['post /pwrotate/settings/approve', {}, [{}, { digest: 7 }, { digest: '' }], [{ digest: 'abc' }]],
    ['post /pwrotate/extra-targets', {}, [{}, { servers: [] }, { servers: 'x' }, { servers: [{ host: '127.0.0.1', kind: 'bm-linux' }] }, { servers: [{ host: '10.1.1.1', kind: 'solaris' }] }, { servers: [{ host: '10.1.1.1', kind: 'bm-linux' }, { host: '10.1.1.1', kind: 'bm-linux' }] }], [{ servers: [{ host: '10.1.1.1', kind: 'bm-linux', corp: 'anything' }] }]],
    ['post /pwrotate/marks', {}, [{}, { key: 'no-colon' }, { key: 'vm:1', kind: 'solaris' }, { key: 'vm:1', kind: 7 }, { key: 'vm:1', laps: 'yes' }], [{ key: 'vm:1', kind: 'linux' }, { key: 'vm:1', kind: '' }, { key: 'vm:1' }, { key: 'vm:1', laps: true }]],
    ['post /pwrotate/ops', {}, [{}, { ...OP_BODY, kind: 'x' }, { ...OP_BODY, campaign: ['a'] }, { ...OP_BODY, method: 'magic' }, { ...OP_BODY, candidates: 'Old#Pass1' }, { ...OP_BODY, candidates: ['a\nb'] }, { ...OP_BODY, candidates: ['x'.repeat(257)] }, { ...OP_BODY, accounts: { winLogin: ['admin@corp.example'] } }, { ...OP_BODY, method: 'compose', rule: { tokens: [] } }], [OP_BODY]],
    ['post /pwrotate/ops/:id/precheck', id, [{ keys: 'x' }, { keys: [1] }, { keys: [] }, { all: 'yes' }, { all: 1 }], [{}, { keys: ['x:1'] }, { all: true }]],
    ['post /pwrotate/ops/:id/plan', id, [{ secret: 7 }, { seed: ['a'] }, { single: 'x' }, { single: [] }, { single: { values: 'x' } }, { single: { values: { '*': 7 } } }], [{}, { secret: 'Blue!river7' }, { single: { values: { '*': 'Same#Value-1' } } }]],
    ['post /pwrotate/ops/:id/wave', id, [{ corps: 'vc1' }, { keys: { a: 1 } }, { ackAttention: 'true' }, { seen: 'x' }, { seen: [0, 5] }, { seen: { wave: 0 } }, { seen: { wave: '0', count: 5 } }, { corps: [] }, { keys: [] }, { keys: [''] }], [{}, { corps: ['vc1'], ackAttention: true }, { corps: ['vc1', ''] }, { seen: { wave: 0, count: 5 } }]],
    ['post /pwrotate/ops/:id/approve', id, [{}, { digest: '' }, { digest: 7 }, { digest: ['a'] }], [{ digest: 'abc' }]],
    ['post /pwrotate/ops/:id/verify', id, [{ re: 'true' }, { re: 1 }, { keys: 'x' }, { keys: [] }], [{}, { re: true }, { keys: ['x:1'] }]],
    ['post /pwrotate/ops/:id/retry', id, [{}, { keys: {} }, { keys: [''] }, { keys: [] }], [{ keys: ['x:1'] }]],   // v3.141(반증 E-18): 고른 서버가 없는 요청이 본인 OTP 를 쓰고 나서 거절됐다
    ['post /pwrotate/ops/:id/resolve', id, [{}, { confirmed: true }, { key: 'x:1' }, { key: 'x:1', confirmed: 'true' }, { key: 'x:1', confirmed: 1 }, { key: ['x:1'], confirmed: true }], [{ key: 'x:1', confirmed: true }]],
    ['post /pwrotate/ops/:id/close', id, [{ cancel: 'true' }, { cancel: 1 }, { cancel: {} }], [{}, { cancel: true }, { cancel: false }]],
    ['post /pwrotate/ledger/reveal', {}, [{}, { key: 'x:1' }, { account: 'root' }, { key: 'x:1', account: 'root', which: 'all' }, { key: 7, account: 'root' }], [{ key: 'x:1', account: 'root' }, { key: 'x:1', account: 'root', which: 'dropped' }]],
    ['post /pwrotate/ledger/rederive', {}, [{ seed: 'long-enough-seed-0001' }, { key: 'x:1', account: 'root' }, { key: 'x:1', account: 'root', seed: 'short' }, { key: 'x:1', account: 'root', seed: 'long-enough-seed-0001', opId: 7 }], [{ key: 'x:1', account: 'root', seed: 'long-enough-seed-0001' }]],
    ['post /pwrotate/ledger/offsite', {}, [{}, { passphrase: 'short' }, { passphrase: 'alllowercaseletters-only' }], [{ passphrase: 'Long-Enough#Phrase-01' }]],
    ['post /pwrotate/campaigns/rejudge', {}, [{}, { campaign: 7 }, { campaign: '' }, { campaign: ['a'] }], [{ campaign: '2026-12 긴급' }]],
    ['put /pwrotate/ad/:id', { id: 'vc1' }, [{}, { ...link, url: 'ldap://dc1.corp.example' }, { ...link, url: 'ldaps://127.0.0.1' }, { ...link, baseDn: '' }, { ...link, password: 7 }], [link, { ...link, password: 'Reader#Pw1' }]],
  ];
  const seen = new Set();
  for (const [key, params, bad, good] of CASES) {
    seen.add(key);
    for (const body of bad) {
      await assert.rejects(async () => RT.PRE_OTP[key](reqOf(key, { params, body })), (e) => { assert.equal(e.status, 400, `${key} ${JSON.stringify(body)}`); assert.equal(e.expose, true); assert.equal(/Old#Pass1|Reader#Pw1|long-enough-seed|Long-Enough#Phrase/.test(e.message), false, '문구에 값이 없다'); return true; }, `${key} ${JSON.stringify(body)}`);
    }
    for (const body of good) await assert.doesNotReject(async () => RT.PRE_OTP[key](reqOf(key, { params, body })), `${key} ${JSON.stringify(body)}`);
  }
  // 경로 칸이 빈 요청
  for (const key of ['delete /pwrotate/extra-targets/:id', 'delete /pwrotate/ad/:id', 'post /pwrotate/ad/:id/sync']) {
    seen.add(key);
    assert.throws(() => RT.PRE_OTP[key](reqOf(key, { params: { id: '' } })), (e) => e.status === 400, key);
    assert.doesNotThrow(() => RT.PRE_OTP[key](reqOf(key, { params: { id: 'zzz' } })), key);
  }
  { const key = 'post /pwrotate/settings/approval-cancel'; seen.add(key); assert.deepEqual([RT.PRE_OTP[key](reqOf(key)), RT.PRE_OTP[key](reqOf(key, { body: { digest: 'abc' } }))], [{ digest: '' }, { digest: 'abc' }]); for (const digest of [7, ['abc'], '']) assert.throws(() => RT.PRE_OTP[key](reqOf(key, { body: { digest } })), (e) => e.status === 400); }
  assert.deepEqual([...seen].sort(), Object.keys(RT.PRE_OTP).sort(), '표의 모든 줄을 시험했다');
});

test('③ 회차 만들기 형식 검사는 createOp 과 같은 답 — 같은 틀린 입력에 같은 문구로 거절한다(두 벌 대조)', async () => {
  const rows = rowsOf(['f:0']);
  const BAD = [{ kind: 'x' }, { kind: ['os'] }, { campaign: 'x' }, { campaign: '' }, { campaign: 7 }, { title: {} }, { method: 'magic' }, { method: null }, { singleScope: 3 }, { method: 'compose', rule: { tokens: [] } },
    { accounts: { linuxLogin: ['CORP\\admin'] } }, { accounts: { extra: ['svc@corp.example'] } }, { candidates: 'Old#Pass1' }, { candidates: Array(O.MAX_CANDS + 1).fill('Aa1#aaaaaaaa') }, { candidates: [7] }, { candidates: ['x'.repeat(257)] }, { candidates: ['a\rb'] }];
  for (const patch of BAD) {
    const input = { ...OP_BODY, ...patch };
    let a = null; let b = null;
    try { await RT.createOpFormat(input); } catch (e) { a = e; }
    try { await O.createOp(input, { by: 'alice', _targets: { rows } }); } catch (e) { b = e; }
    assert.ok(a && b, `둘 다 거절 ${JSON.stringify(patch).slice(0, 80)}`);
    assert.equal(a.status, 400); assert.equal(b.status, 400);
    assert.equal(a.message, b.message, JSON.stringify(patch).slice(0, 80));
  }
  await assert.doesNotReject(() => RT.createOpFormat({ ...OP_BODY }));
  await assert.doesNotReject(() => RT.createOpFormat({ ...OP_BODY, method: 'single', singleScope: 'all' }));
});

/* ══ 항목 6 ① ② — 닫기 · 취소 미리보기 · 미변경 정리 확인 표지 ══ */

test('① 닫기 · 취소 확인 창의 수 — 거둘 예정 값 · 남는 서버를 서버가 주고(값 없음), 실제 닫기 결과와 같다', async () => {
  resetRun();
  const op = await mkOp('닫기 미리보기', rowsOf(['c:0', 'c:1', 'c:2', 'c:3']));
  let pv = await O.closePreview(op.id);
  assert.deepEqual({ dropValues: pv.dropValues, dropServers: pv.dropServers, attentionLeft: pv.attentionLeft, candidates: pv.candidates, closed: pv.closed, started: pv.started }, { dropValues: 0, dropServers: 0, attentionLeft: 0, candidates: 1, closed: false, started: false });
  await (await R.startPrecheck(op.id)).done;
  const plan = await R.makePlan(op.id, {}, { by: 'alice' });
  assert.equal(plan.ok, true);
  const db = await D.pwDb();
  // 한 대는 '변경 보냄(결과 모름)' · 한 대는 '확인 필요' 로 남은 것으로 만든다(접속 없음) — 그 값은 닫아도 원장에 남는다
  db.run("UPDATE op_targets SET state = 'sent' WHERE op_id = ? AND key = 'c:0'", op.id); db.run("UPDATE ledger SET phase = 'sent' WHERE plan_op = ? AND key = 'c:0'", op.id);
  db.run("UPDATE op_targets SET state = 'check' WHERE op_id = ? AND key = 'c:1'", op.id); db.run("UPDATE ledger SET phase = 'check' WHERE plan_op = ? AND key = 'c:1'", op.id);
  const r = await call('get /pwrotate/ops/:id/close-preview', { params: { id: op.id } });
  assert.equal(r.code, 200); assert.equal(r.headers['Cache-Control'], 'no-store');
  assert.deepEqual(Object.keys(r.body).sort(), ['attentionLeft', 'candidates', 'changed', 'checkLeft', 'closed', 'dropServers', 'dropValues', 'id', 'ok', 'sentChanges', 'started', 'status', 'store', 'total', 'unknownLeft'], '수와 상태뿐 — 값 · 지문 · 계정 이름 · 서버 이름 없음');
  assert.equal(r.body.dropValues, plan.values - 2); assert.equal(r.body.dropServers, 2); assert.equal(r.body.attentionLeft, 2);
  const text = JSON.stringify(r.body);
  assert.equal(/Old#Pass1|root|srv-|c:0/.test(text), false);
  // 미리보기는 아무것도 바꾸지 않는다
  assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ? AND phase = 'planned'", op.id).n, plan.values - 2);
  assert.equal((await O.opRow(op.id)).status, 'idle');
  // 없는 회차는 404
  assert.equal((await call('get /pwrotate/ops/:id/close-preview', { params: { id: 'nope' } })).code, 404);
  // 실제로 닫으면 미리보기와 같은 수
  const closed = await call('post /pwrotate/ops/:id/close', { params: { id: op.id }, body: {} });
  assert.equal(closed.code, 200); assert.equal(closed.body.attentionLeft, r.body.attentionLeft);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ? AND phase = 'planned'", op.id).n, 0, '거둔다고 한 값은 전부 거뒀다');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ? AND plan IS NOT NULL", op.id).n, 2, '결과 모름 · 확인 필요의 값은 남는다');
  pv = await O.closePreview(op.id);
  assert.deepEqual({ dropValues: pv.dropValues, dropServers: pv.dropServers, closed: pv.closed, attentionLeft: pv.attentionLeft }, { dropValues: 0, dropServers: 0, closed: true, attentionLeft: 2 });
  // 남는 서버의 상태 집합은 러너의 닫기와 같은 집합이다(소스 대조)
  const runner = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate', 'runner.js'), 'utf8'));
  const seg = runner.slice(runner.indexOf('async function sweepPlans('));   // v3.141: 예정 값을 거두는 부분이 따로 나뉘었다(닫힘을 먼저 쓴다)
  const m = /op_targets WHERE op_id = \? AND state IN \(([^)]+)\)/.exec(seg);
  assert.ok(m, '러너 닫기의 남는 상태 질의');
  assert.deepEqual(m[1].split(',').map((x) => x.trim().replace(/'/g, '')).sort(), [...O.CLOSE_LEFT_STATES].sort());
  assert.match(seg, /FROM ledger WHERE plan_op = \? AND phase = 'planned'/, '러너가 거두는 조건 = 미리보기의 조건');
});

test('① 닫기의 cancel 은 참 · 거짓만 — 글자 "true" 를 닫기로 읽지 않는다(핸들러만 불러도 400 · 회차는 그대로)', async () => {
  resetRun();
  const op = await mkOp('취소 형식', rowsOf(['cc:0']));
  for (const cancel of ['true', 1, 'yes', {}]) {
    const r = await call('post /pwrotate/ops/:id/close', { params: { id: op.id }, body: { cancel } });
    assert.equal(r.code, 400, JSON.stringify(cancel));
    assert.equal((await O.opRow(op.id)).status, 'idle');
  }
  const r = await call('post /pwrotate/ops/:id/close', { params: { id: op.id }, body: { cancel: true } });
  assert.equal(r.code, 200); assert.equal((await O.opRow(op.id)).status, 'cancelled');
});

test('② 미변경으로 정리 — 서버에서 직접 확인했다는 표지(confirmed:true)가 없으면 정리하지 않는다(예정 값 · 상태 그대로)', async () => {
  resetRun();
  const op = await mkOp('미변경 정리', rowsOf(['r:0', 'r:1']));
  await (await R.startPrecheck(op.id)).done;
  assert.equal((await R.makePlan(op.id, {}, { by: 'alice' })).ok, true);
  const db = await D.pwDb();
  db.run("UPDATE op_targets SET state = 'sent' WHERE op_id = ? AND key = 'r:0'", op.id); db.run("UPDATE ledger SET phase = 'sent' WHERE plan_op = ? AND key = 'r:0'", op.id);
  const planOf = () => db.get("SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ? AND key = 'r:0' AND plan IS NOT NULL", op.id).n;
  assert.equal(planOf(), 1);
  for (const body of [{ key: 'r:0' }, { key: 'r:0', confirmed: false }, { key: 'r:0', confirmed: 'true' }, { key: 'r:0', confirmed: 1 }, { confirmed: true }]) {
    const r = await call('post /pwrotate/ops/:id/resolve', { params: { id: op.id }, body });
    assert.equal(r.code, 400, JSON.stringify(body));
    assert.equal(db.get("SELECT state FROM op_targets WHERE op_id = ? AND key = 'r:0'", op.id).state, 'sent');
    assert.equal(planOf(), 1, '예정 값을 버리지 않았다');
  }
  const ok = await call('post /pwrotate/ops/:id/resolve', { params: { id: op.id }, body: { key: 'r:0', confirmed: true } });
  assert.equal(ok.code, 200);
  assert.deepEqual({ ...db.get("SELECT state, reason FROM op_targets WHERE op_id = ? AND key = 'r:0'", op.id) }, { state: 'failed', reason: 'manual' });
  assert.equal(planOf(), 0);
  // 정리할 상태가 아닌 서버는 확인 표지가 있어도 404(서버 상태를 읽는 검사 — OTP 뒤)
  assert.equal((await call('post /pwrotate/ops/:id/resolve', { params: { id: op.id }, body: { key: 'r:1', confirmed: true } })).code, 404);
  await R.closeOp(op.id, { cancel: true });
});

test('③ 열람 — 모르는 칸(which)을 현재 값으로 읽지 않는다 · 필수 칸이 없으면 원장을 읽기 전에 400', async () => {
  let r = await call('post /pwrotate/ledger/reveal', { body: { key: 'x:none', account: 'root', which: 'everything' } });
  assert.equal(r.code, 400); assert.equal(r.body.value, undefined);
  r = await call('post /pwrotate/ledger/reveal', { body: { account: 'root' } });
  assert.equal(r.code, 400);
  r = await call('post /pwrotate/ledger/reveal', { body: { key: 'x:none', account: 'root' } });
  assert.equal(r.code, 404, '형식이 맞으면 원장을 읽는다(없는 서버)');
});

/* ══ 항목 5 — 법인별 시간대 ══ */

test('5 시간대 — 틀린 이름은 말없이 거르지 않고 400(기본 · 법인별) · 상한은 LIMITS 값 · 안 준 칸은 유지', () => {
  const issue = (settings) => St.settingsFormatIssue(settings);
  assert.equal(issue({ batchSize: 5 }), null);
  assert.equal(issue({ window: { enabled: true } }), null, '시간대 칸을 안 줬으면 보지 않는다');
  assert.equal(issue({ window: { tz: 'Europe/Warsaw', tzByCorp: { vc1: 'America/New_York', vc2: 'UTC' } } }), null);
  assert.equal(issue({ window: { tz: '' } }), null, '빈 기본 시간대는 지금 값 유지');
  for (const [w, code] of [[{ tz: 'Mars/Olympus' }, 'bad-timezone'], [{ tz: 7 }, 'bad-timezone'], [{ tzByCorp: { vc1: 'Mars/Olympus' } }, 'bad-timezone'], [{ tzByCorp: { vc1: '' } }, 'bad-timezone'], [{ tzByCorp: { vc1: null } }, 'bad-timezone'],
    [{ tzByCorp: { vc1: 'Asia/Seoul; rm -rf' } }, 'bad-timezone'], [{ tzByCorp: [] }, 'bad-input'], [{ tzByCorp: 'x' }, 'bad-input'], [{ tzByCorp: { ['c'.repeat(129)]: 'UTC' } }, 'bad-input'], [{ tzByCorp: { '': 'UTC' } }, 'bad-input']]) {
    const e = issue({ window: w });
    assert.ok(e, JSON.stringify(w)); assert.equal(e.status, 400); assert.equal(e.expose, true); assert.equal(e.code, code, JSON.stringify(w));
  }
  assert.match(issue({ window: { tzByCorp: { vcPL: 'Europe/Warsawa' } } }).message, /vcPL: Europe\/Warsawa/, '어느 법인의 무엇이 틀렸는지 알린다');
  // 상한
  assert.ok(Number.isInteger(St.LIMITS.tzByCorp) && St.LIMITS.tzByCorp >= 30, '법인 30+ 을 담는다');
  const many = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`vc${i}`, 'UTC']));
  assert.equal(issue({ window: { tzByCorp: many(St.LIMITS.tzByCorp) } }), null);
  assert.equal(issue({ window: { tzByCorp: many(St.LIMITS.tzByCorp + 1) } }).code, 'bad-input');
  assert.equal(Object.keys(St.normalizeSettings({ window: { tzByCorp: many(St.LIMITS.tzByCorp + 5) } }).window.tzByCorp).length, St.LIMITS.tzByCorp);
  // 저장 경로도 같은 판정을 지난다 — 예전에는 틀린 줄만 빠진 채 저장됐다
  St._resetSettingsPendingForTest();
  St.saveSettings({ window: { enabled: false, tzByCorp: { vcA: 'Asia/Seoul' } } });
  assert.throws(() => St.saveSettings({ window: { tzByCorp: { vcA: 'Asia/Seoul', vcB: 'Mars/Olympus' } } }), (e) => e.status === 400 && e.code === 'bad-timezone');
  assert.throws(() => St.proposeSettings({ window: { tzByCorp: { vcB: 'Mars/Olympus' } } }, { by: 'alice', approvers: 1 }), (e) => e.status === 400 && e.code === 'bad-timezone');
  assert.deepEqual(St.loadSettings().window.tzByCorp, { vcA: 'Asia/Seoul' }, '거절한 저장은 아무것도 바꾸지 않는다');
  assert.equal(St.pendingSettings(), null);
  // 승인 요청으로 가는 길(허용 창을 쓰는 중 — 시간대 변경은 약화)에서도 틀린 줄을 거른 채 요청을 만들지 않는다
  St.saveSettings({ window: { enabled: true } });
  assert.throws(() => St.proposeSettings({ window: { tzByCorp: { vcB: 'Mars/Olympus' } } }, { by: 'alice', approvers: 1 }), (e) => e.status === 400 && e.code === 'bad-timezone');
  assert.equal(St.pendingSettings(), null, '틀린 줄이 빠진 요청(= 지도 비우기)이 승인 대기로 남지 않는다');
  assert.equal(St.proposeSettings({ window: { tzByCorp: { vcA: 'Asia/Seoul', vcB: 'UTC' } } }, { by: 'alice', approvers: 1 }).needApproval, true, '맞는 변경은 승인 요청이 된다');
  St._resetSettingsPendingForTest();
  St.saveSettings({ window: { enabled: false } });
  // 지도는 통째로 바뀐다(줄 삭제 = 그 줄 없이 저장) · 안 주면 유지
  assert.deepEqual(St.saveSettings({ window: { tzByCorp: { vcB: 'Europe/Warsaw' } } }).window.tzByCorp, { vcB: 'Europe/Warsaw' });
  assert.deepEqual(St.saveSettings({ batchSize: 4 }).window.tzByCorp, { vcB: 'Europe/Warsaw' });
  assert.deepEqual(St.saveSettings({ window: { tzByCorp: {} } }).window.tzByCorp, {});
});

test('5 시간대 변경의 약화 판정 — 허용 창을 쓰는 중이면 법인별 시간대의 추가 · 수정 · 삭제가 전부 window-moved, 창이 꺼져 있으면 약화가 아니다(화면 문구의 근거)', () => {
  const on = St.normalizeSettings({ window: { enabled: true, start: '22:00', end: '06:00', tz: 'Asia/Seoul', tzByCorp: { vcA: 'Europe/Warsaw' } } });
  const w = (patch, base = on) => St.weakenings(base, St.normalizeSettings({ window: patch }, base));
  assert.deepEqual(w({ tzByCorp: { vcA: 'Europe/Warsaw', vcB: 'America/New_York' } }), ['window-moved'], '추가');
  assert.deepEqual(w({ tzByCorp: { vcA: 'America/New_York' } }), ['window-moved'], '수정');
  assert.deepEqual(w({ tzByCorp: {} }), ['window-moved'], '삭제');
  assert.deepEqual(w({ tz: 'UTC' }), ['window-moved'], '기본 시간대');
  assert.deepEqual(w({ tzByCorp: { vcA: 'Europe/Warsaw' } }), [], '같은 지도');
  const off = St.normalizeSettings({ window: { enabled: false, tzByCorp: {} } });
  assert.deepEqual(w({ tzByCorp: { vcA: 'UTC' } }, off), []);
  assert.deepEqual(w({ enabled: true, tzByCorp: { vcA: 'UTC' } }, off), [], '창을 켜면서 정하는 것은 강화');
  assert.match(St.WEAKEN_TEXT['window-moved'], /시간대/);
  // 승인 상자는 바뀐 법인 줄만 편다
  const diff = St.settingsDiff(on, St.normalizeSettings({ window: { tzByCorp: { vcA: 'Europe/Warsaw', vcB: 'UTC' } } }, on));
  assert.deepEqual(diff, [{ key: 'window.tzByCorp.vcB', before: '(없음)', after: 'UTC' }]);
});

test('5 설정 저장 라우트 — 틀린 시간대는 400(저장 · 감사 없음) · 새로 넣는 법인은 등록부에 있어야 한다(이미 있던 줄의 수정 · 삭제는 등록부를 읽지 않는다)', async () => {
  St._resetSettingsPendingForTest();
  St.saveSettings({ window: { enabled: false, tzByCorp: { legacy: 'Asia/Seoul' } } });
  let r = await call('put /pwrotate/settings', { body: { settings: { window: { tzByCorp: { legacy: 'Mars/Olympus' } } } } });
  assert.equal(r.code, 400); assert.equal(r.body.code, 'bad-timezone'); assert.match(r.body.reason, /legacy: Mars\/Olympus/);
  assert.deepEqual(St.loadSettings().window.tzByCorp, { legacy: 'Asia/Seoul' });
  // 있던 줄의 수정 · 삭제 — 등록부와 무관하게 저장된다(등록부에서 빠진 법인의 줄을 고치거나 지울 수 있게)
  r = await call('put /pwrotate/settings', { body: { settings: { window: { tzByCorp: { legacy: 'Europe/Warsaw' } } } } });
  assert.equal(r.code, 200, JSON.stringify(r.body)); assert.deepEqual(r.body.settings.window.tzByCorp, { legacy: 'Europe/Warsaw' });
  // 새 법인 — 등록부에 없는 id 는 저장하지 않는다(시험 환경의 등록부에는 이 id 가 없다: 400, 등록부를 못 읽으면 503 — 어느 쪽이든 저장되지 않는다)
  r = await call('put /pwrotate/settings', { body: { settings: { window: { tzByCorp: { legacy: 'Europe/Warsaw', 'no-such-corp-3118': 'UTC' } } } } });
  assert.ok([400, 503].includes(r.code), `등록부에 없는 법인 → ${r.code}`);
  assert.deepEqual(St.loadSettings().window.tzByCorp, { legacy: 'Europe/Warsaw' });
  r = await call('put /pwrotate/settings', { body: { settings: { window: { tzByCorp: {} } } } });
  assert.equal(r.code, 200); assert.deepEqual(St.loadSettings().window.tzByCorp, {});
  // 판정 함수(등록부 주입)
  const vcs = [{ id: 'vcA', name: 'A' }, { id: 'vcB', name: 'B' }];
  await assert.doesNotReject(() => V.assertCorps(['vcA', 'vcB'], { _vcenters: vcs }));
  await assert.doesNotReject(() => V.assertCorps([], { _vcenters: null }), '넣을 법인이 없으면 등록부를 읽지 않는다');
  await assert.rejects(() => V.assertCorps(['vcA', 'vcZ'], { _vcenters: vcs }), (e) => e.status === 400);
  await assert.rejects(() => V.assertCorps([''], { _vcenters: vcs }), (e) => e.status === 400);
  // 순서(소스): 형식 → 지금 설정 읽기 → 등록부 대조 → 저장
  const src = routeSrc();
  const seg = src.slice(src.indexOf("adminRouter.put('/pwrotate/settings'"), src.indexOf("adminRouter.post('/pwrotate/settings/approve'"));
  const at = (x) => { const i = seg.indexOf(x); assert.ok(i > 0, x); return i; };
  assert.ok(at("PRE_OTP['put /pwrotate/settings'](req)") < at('S.loadSettings()') && at('S.loadSettings()') < at('assertCorps(add)') && at('assertCorps(add)') < at('S.proposeSettings('));
});

test('5 화면의 시간대 표시 함수는 서버 판정과 같다(이름 꼴 · 허용 창 안팎 — 두 벌 대조) · 표의 줄', () => {
  for (const tz of ['Asia/Seoul', 'Europe/Warsaw', 'America/New_York', 'UTC', 'Etc/GMT+5', 'America/Argentina/Buenos_Aires', 'Mars/Olympus', '', ' Asia/Seoul', 'Asia/Seoul ', '9bad', 'x'.repeat(70), null, 7, 'Asia/Seoul; x', '+09:00', '-05:00']) {
    assert.equal(WT.tzKnown(tz), St.validTz(tz), `tzKnown(${JSON.stringify(tz)})`);
  }
  // 정시 경계에서 떨어뜨린 기준 시각(실제 시각에서) — 하루를 17분 간격으로 훑는다
  const base = Math.floor(Date.now() / 3_600_000) * 3_600_000 + 7 * 60_000;
  for (const win of [{ enabled: true, start: '22:00', end: '06:00' }, { enabled: true, start: '09:00', end: '18:00' }, { enabled: true, start: '00:00', end: '00:00' }, { enabled: true, start: '06:00', end: '06:01' }]) {
    for (const tz of ['Asia/Seoul', 'Europe/Warsaw', 'America/New_York']) {
      for (let i = 0; i < 85; i += 1) {
        const at = base + i * 17 * 60_000;
        assert.equal(WT.clockInWindow(win, WT.tzClock(tz, at)), St.inWindow(win, tz, at), `${JSON.stringify(win)} ${tz} +${i}`);
      }
    }
  }
  assert.equal(WT.tzClock('Mars/Olympus'), '', '모르는 시간대의 시각을 지어내지 않는다');
  assert.equal(WT.clockInWindow({ start: '22:00', end: '06:00' }, ''), null);
  assert.equal(WT.clockInWindow({ start: 'x', end: '06:00' }, '01:00'), null);
  assert.match(WT.tzClock('Asia/Seoul'), /^\d\d:\d\d$/);
  assert.deepEqual(WT.tzRows({ vcB: 'UTC', gone: 'Asia/Seoul', vcA: 'Europe/Warsaw' }, [{ id: 'vcA', name: '폴란드' }, { id: 'vcB', name: '미국 동부' }]),
    [{ corp: 'gone', tz: 'Asia/Seoul', name: 'gone', known: false }, { corp: 'vcB', tz: 'UTC', name: '미국 동부', known: true }, { corp: 'vcA', tz: 'Europe/Warsaw', name: '폴란드', known: true }]);
  assert.deepEqual(WT.tzRows(null, []), []); assert.deepEqual(WT.tzRows(['x'], []), []);
  assert.ok(Array.isArray(WT.tzNames()));
});

/* ══ twin · 추가 대상 · 종류 지정 ══ */

test('twin — 대상 행의 같은 서버 표시는 { key, name } 만 싣는다(없거나 꼴이 다르면 null — 화면은 아무것도 보이지 않는다)', async () => {
  assert.equal(O.twinView(undefined), null); assert.equal(O.twinView(null), null); assert.equal(O.twinView('vm:1'), null); assert.equal(O.twinView({}), null);
  assert.equal(O.twinView({ key: '', name: 'a' }), null); assert.equal(O.twinView({ key: 7 }), null);
  assert.deepEqual(O.twinView({ key: 'bm:9', name: 'db-01', value: 'secret', fp: 'abc', host: '10.0.0.1' }), { key: 'bm:9', name: 'db-01' }, '모르는 칸은 넘기지 않는다');
  assert.deepEqual(O.twinView({ key: 'bm:9', name: 7 }), { key: 'bm:9', name: '' });
  const base = { key: 'vm:1', seq: 0, corp: 'vc1', exec: 'local', kind: 'vm-linux', channel: 'guest', name: 'db-01', state: 'pending' };
  assert.equal(O.publicTarget({ ...base, ref: '{}' }).twin, null);
  assert.deepEqual(O.publicTarget({ ...base, ref: JSON.stringify({ twin: { key: 'bm:9', name: 'db-01(등록부)', extra: 1 } }) }).twin, { key: 'bm:9', name: 'db-01(등록부)' });
  // 회차 대상 목록 응답에 칸이 있다(값은 null — 짝이 없는 대상)
  resetRun();
  const op = await mkOp('twin 표시', rowsOf(['t:0']));
  const rows = (await call('get /pwrotate/ops/:id/targets', { params: { id: op.id } })).body.rows;
  assert.ok('twin' in rows[0]); assert.equal(rows[0].twin, null);
  await R.closeOp(op.id, { cancel: true });
  const views = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate', 'views.js'), 'utf8'));
  assert.match(views, /twin: twinView\(r\.twin\)/, '대상 목록도 같은 함수로 추린다');
});

test('형식 함수 분리 — 추가 대상 · 종류 지정은 DB · 등록부 없이 형식을 본다(저장 함수도 같은 함수를 지난다)', async () => {
  assert.deepEqual(V.parseExtra([{ host: '10.2.2.2', kind: 'bm-linux', corp: 'vcA' }, { host: 'win01.corp.example', kind: 'bm-windows', port: 3389 }]),
    [{ corp: 'vcA', kind: 'bm-linux', name: '10.2.2.2', host: '10.2.2.2', port: 22, agent: '', note: '' }, { corp: '', kind: 'bm-windows', name: 'win01.corp.example', host: 'win01.corp.example', port: 0, agent: '', note: '' }]);
  for (const list of [null, [], 'x', [{ host: 'a b', kind: 'bm-linux' }], [{ host: '169.254.169.254', kind: 'bm-linux' }], [{ host: '10.1.1.1', kind: 'bm-linux', port: 70000 }]]) assert.throws(() => V.parseExtra(list), (e) => e.status === 400, JSON.stringify(list));
  await assert.rejects(() => V.addExtra([{ host: 'a b', kind: 'bm-linux' }]), (e) => e.status === 400);
  assert.deepEqual(V.markFormat('vm:1', { kind: 'windows', laps: false }), { k: 'vm:1', kd: 'windows', lp: 0 });
  assert.deepEqual(V.markFormat('vm:1', {}), { k: 'vm:1', kd: null, lp: null });
  for (const [key, o] of [['x', {}], [7, {}], ['vm:1', { kind: 'solaris' }], ['vm:1', { kind: true }], ['vm:1', { laps: 1 }]]) assert.throws(() => V.markFormat(key, o), (e) => e.status === 400, JSON.stringify([key, o]));
  // 모르는 종류 값은 '지움' 으로 읽지 않는다(예전에는 지정이 말없이 지워졌다)
  const db = await D.pwDb();
  db.run("INSERT INTO marks (key, kind, laps, by, at) VALUES ('vm:keep', 'linux', NULL, 'alice', 1) ON CONFLICT(key) DO UPDATE SET kind = 'linux'");
  await assert.rejects(() => V.setMark('vm:keep', { kind: 'solaris' }), (e) => e.status === 400);
  assert.equal(db.get("SELECT kind FROM marks WHERE key = 'vm:keep'").kind, 'linux');
  assert.deepEqual(await V.setMark('vm:keep', { kind: '' }), { ok: true, cleared: true });
});

/* ══ 화면 소스 ══ */

test('화면 — 닫기 · 취소 · 미변경 정리는 확인 창을 거친다(window.confirm 없음) · twin · 견주지 못한 수 · 법인별 시간대 표', () => {
  const read = (f) => stripComments(fs.readFileSync(path.join(WEB, f), 'utf8'));
  const run = read('PwRun.jsx'); const common = read('pwCommon.jsx'); const targets = read('PwTargets.jsx'); const settings = read('PwSettings.jsx');
  for (const [name, src] of [['PwRun', run], ['pwCommon', common], ['PwTargets', targets], ['PwSettings', settings]]) {
    assert.equal(/window\.confirm|[^.\w]confirm\(/.test(src), false, `${name} — window.confirm 금지`);
    assert.equal(/<select\b|<table\b|<datalist\b/.test(src), false, `${name} — 날 select · table · datalist 금지`);
    assert.equal(/\bfetch\(/.test(src), false, `${name} — 직접 fetch 금지`);
    assert.equal(/textTransform:\s*'uppercase'/.test(src), false, name);
  }
  // 확인 창은 공용 Modal 위
  assert.match(common, /import \{ Modal \} from '\.\.\/\.\.\/\.\.\/components\/Modal\.jsx'/);
  assert.match(common, /export function ConfirmModal\(/); assert.match(common, /disabled=\{!ready \|\| busy\}/, '준비되지 않으면 실행 버튼이 잠긴다');
  // 닫기 · 취소 — 버튼은 확인 창을 열 뿐이고, 실행은 확인 창의 버튼에서만
  assert.equal((run.match(/post\('close', 'close'/g) || []).length, 1, '닫기 요청은 한 곳(확인 창의 실행)');
  assert.match(run, /openConfirm\(\{ type: 'close', cancel: false \}\)/); assert.match(run, /openConfirm\(\{ type: 'close', cancel: true \}\)/);
  assert.match(run, /fetchJson\(`\/admin\/pwrotate\/ops\/\$\{id\}\/close-preview`\)/, '수는 서버가 준다');
  assert.match(run, /ready=\{!!pv && !err\}/, '수를 읽지 못하면 실행을 열지 않는다');
  assert.match(run, /pv\.dropValues/); assert.match(run, /pv\.unknownLeft/); assert.match(run, /pv\.checkLeft/);   // 시안 ⑪ 5줄 — 남는 서버를 '결과 모름' · '확인 필요' 두 줄로(v3.118 수정 Y4)
  // 미변경 정리 — 체크한 뒤에만 · 확인 표지를 보낸다
  assert.equal((run.match(/post\('resolve', 'resolve'/g) || []).length, 1);
  assert.match(run, /post\('resolve', 'resolve', \{ key: confirm\.row\.key, confirmed: true \}/);
  assert.match(run, /confirmLabel="미변경으로 정리" ready=\{checked\}/);
  assert.match(run, /서버에서 직접 확인했습니다/); assert.match(run, /openConfirm\(\{ type: 'resolve', row: r \}\)/);
  // twin — 없으면 아무것도 그리지 않는다 · 대상 탭 · 진행 탭
  assert.match(common, /export function TwinNote\(\{ twin \}\) \{\s*if \(!twin \|\| typeof twin !== 'object' \|\| !twin\.key\) return null;/);
  assert.match(run, /<TwinNote twin=\{r\.twin\} \/>/); assert.match(targets, /r\.twin\?\.key \?/, '대상 탭은 별도 열(시안 ⑫ — v3.118 수정 Y2)'); assert.equal(/<TwinNote/.test(targets), false);
  // 새 값 만들기 — 견주지 못한 수 · 새 사유 문구는 서버 표(labels)에서
  assert.match(run, /\(x\) => planDone\(x\)\.text/); assert.match(run, /planFail\.uncompared > 0/);   // 성공한 결과의 문구는 순수 함수 하나(pwText.planDone — 화면 시험 pwRunText)
  assert.match(run, /labels\.issue\[i\] \|\| labels\.reason\?\.\[i\] \|\| i/);
  const text = read('pwText.js');
  assert.equal(/twin-changed|same-as-current/.test(text + run + common + targets), false, '새 사유 문구를 웹에 두 벌로 두지 않는다(서버 labels)');
  // 설정 — 법인별 시간대 표: 공용 Select · STable · 상한은 API 값
  assert.match(settings, /function TzByCorp\(/); assert.match(settings, /<Select className="input" value=\{corp\}/); assert.match(settings, /<STable minWidth=\{760\}>/);
  assert.match(settings, /max=\{L\.tzByCorp \?\? null\}/, '상한 숫자를 화면에 박지 않는다');
  assert.match(settings, /sub\('window', \{ tzByCorp: m \}\)/, '지도를 통째로 보낸다');
  assert.match(settings, /status\.weakenText\?\.\['window-moved'\]/, '약화 문구는 서버 값');
  // 문구에 백틱 · 굵게 표시(**) 없음(JSX 글자 — 템플릿 글자의 백틱은 코드다)
  for (const [name, src] of [['PwRun', run], ['pwCommon', common], ['PwSettings', settings]]) assert.equal(/>[^<>{}`]*(\*\*|`)[^<>{}`]*</.test(src), false, `${name} — 문구에 백틱 · ** 금지`);
});

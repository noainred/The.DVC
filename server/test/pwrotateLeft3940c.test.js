// v3.94 — 비밀번호 일괄 변경 '알고 남긴 것' 정리(3번 묶음: 정책 · AD · 엣지 · 설정 · 설계 결정)의 회귀 시험.
//   A1 AD 연결의 CA 변경 · A2 못 읽은 AD 이름 · A3 AD 조회 시한 · gzip 회신 · A4 설정 부분 저장 · A5 복잡도 검사 경로 · A6 주소 끝자리 ·
//   A7 씨앗 파생 재계산 · A8 엣지 인출 대기 · B9 약화 설정의 다른 소유자 승인 · B10 디렉터리 계정 · B11 공통 계정 · B12 iDRAC 스캔 대역 · B13 엣지 등록부.
import './_isolateConfig.js';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwleft-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
delete process.env.SSRF_ALLOW_LOOPBACK;
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const Lg = await import('../src/pwrotate/ledger.js');
const P = await import('../src/pwrotate/policy.js');
const Sz = await import('../src/pwrotate/sanitize.js');
const St = await import('../src/pwrotate/settings.js');
const A = await import('../src/pwrotate/ad.js');
const C = await import('../src/pwrotate/credsync.js'); const SE = await import('../src/pwrotate/storeEntry.js');
const W = await import('../src/agent/pwrotateWorker.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const { registerPwRotate, otherApprovers } = await import('../src/routes/admin/pwrotate.js');

/* ── 라우트를 게이트 없이 부르는 가짜 라우터(게이트는 소스 스윕이 따로 본다) ── */
const routes = new Map();
{
  const reg = (m) => (p, ...h) => routes.set(`${m} ${p}`, h[h.length - 1]);
  registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') });
}
async function call(key, { body = {}, params = {}, query = {}, user = 'alice' } = {}) {
  const res = { code: 200, headers: {}, body: null, status(c) { this.code = c; return this; }, set(k, v) { this.headers[k] = v; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; } };
  await routes.get(key)({ body, params, query, user: { username: user }, ip: '127.0.0.1' }, res);
  return res;
}

const PEM = (n) => `-----BEGIN CERTIFICATE-----\nMIIB${String(n).repeat(40)}\n-----END CERTIFICATE-----\n`;
const LINK = { url: 'ldaps://dc1.corp.example', baseDn: 'DC=corp,DC=example', bindDn: 'CN=reader,DC=corp,DC=example' };
const hasPw = async (corp) => (await A.listLinks()).find((l) => l.corp === corp)?.hasPassword;

/* ── A1 ── */
test('A1 AD 연결 — 신뢰 재료(CA)만 바꿔도 저장 비밀번호를 승계하지 않는다(넣기 · 바꾸기 · 빼기). CA 칸을 보내지 않은 저장은 유지', async () => {
  await A.saveLink('vcA', { ...LINK, password: 'Reader#Pw1' });
  assert.equal(await hasPw('vcA'), true);
  // CA 를 새로 넣는다(주소 · 계정은 그대로 · 비밀번호는 안 줌) — 예전에는 옛 비밀번호가 그대로 남았다
  let r = await A.saveLink('vcA', { ...LINK, caPem: PEM('A') });
  assert.equal(r.droppedPassword, true); assert.equal(await hasPw('vcA'), false);
  await A.saveLink('vcA', { ...LINK, caPem: PEM('A'), password: 'Reader#Pw1' });
  // CA 칸을 보내지 않은 저장(다른 칸만 고침) · 같은 CA(공백만 다름)는 '바뀜' 이 아니다
  r = await A.saveLink('vcA', { ...LINK, domain: 'corp.example' });
  assert.equal(r.droppedPassword, false); assert.equal(await hasPw('vcA'), true);
  r = await A.saveLink('vcA', { ...LINK, caPem: PEM('A').replace(/\n/g, '\r\n') });
  assert.equal(r.droppedPassword, false); assert.equal(await hasPw('vcA'), true);
  // 다른 CA 로 바꾸기
  r = await A.saveLink('vcA', { ...LINK, caPem: PEM('B') });
  assert.equal(r.droppedPassword, true); assert.equal(await hasPw('vcA'), false);
  // CA 빼기(빈 값을 명시)
  await A.saveLink('vcA', { ...LINK, caPem: PEM('B'), password: 'Reader#Pw1' });
  r = await A.saveLink('vcA', { ...LINK, caPem: '' });
  assert.equal(r.droppedPassword, true); assert.equal(await hasPw('vcA'), false);
  // 새 비밀번호를 함께 주면 그 값을 쓴다
  r = await A.saveLink('vcA', { ...LINK, caPem: PEM('C'), password: 'Reader#Pw2' });
  assert.equal(r.droppedPassword, false); assert.equal(await hasPw('vcA'), true);
});

/* ── 가짜 LDAP ── */
function fakeLdap({ entries = [], hang = false, endStatus = 0 } = {}) {
  const state = { destroyed: 0 };
  return {
    state,
    createClient() {
      const c = new EventEmitter();
      setImmediate(() => c.emit('connect'));
      c.bind = (dn, pw, cb) => setImmediate(() => cb(null));
      c.search = (base, opts, cb) => {
        const res = new EventEmitter();
        cb(null, res);
        setImmediate(() => { for (const e of entries) res.emit('searchEntry', { pojo: { attributes: Object.entries(e).map(([type, v]) => ({ type, values: [v] })) } }); if (!hang) res.emit('end', { status: endStatus }); });
      };
      c.unbind = (cb) => cb?.();
      c.destroy = () => { state.destroyed += 1; };
      return c;
    },
  };
}

/* ── A2 ── */
test('A2 AD 목록 — 이름을 못 뽑은 항목이 있으면 끝까지 읽음이 아니다(그 법인은 미가입이 아니라 모름)', async () => {
  const ok = await A.fetchComputers(LINK, 'pw', { _ldap: fakeLdap({ entries: [{ name: 'WEB-01', operatingSystem: 'Windows Server 2022' }, { name: 'db-02' }] }) });
  assert.equal(ok.ok, true); assert.equal(ok.complete, true); assert.equal(ok.unreadable, 0); assert.equal(ok.computers.length, 2);
  const bad = await A.fetchComputers(LINK, 'pw', { _ldap: fakeLdap({ entries: [{ name: 'WEB-01' }, { name: 'bad name with space' }, { dNSHostName: 'noname.corp.example' }] }) });
  assert.equal(bad.ok, true); assert.equal(bad.computers.length, 1); assert.equal(bad.unreadable, 2);
  assert.equal(bad.complete, false, '예전에는 못 읽은 항목을 버리고 complete=true 였다 — 그 이름의 서버가 미가입이 됐다');
  // 중앙 반영 — 읽은 쪽이 센 수 · 정제가 버린 수 어느 쪽이든 '끝까지 읽음' 이 아니다
  await A.saveLink('vcB', { ...LINK, password: 'Reader#Pw1' });
  const link = async () => (await A.listLinks()).find((l) => l.corp === 'vcB');
  let r = await A.syncCorp('vcB', { _exec: 'local', _fetch: async () => ({ ok: true, complete: true, refsCounted: true, computers: [{ name: 'web-01' }], unreadable: 0 }) });
  assert.equal(r.complete, true); assert.equal((await link()).complete, true);
  r = await A.syncCorp('vcB', { _exec: 'local', _fetch: async () => ({ ok: true, complete: true, refsCounted: true, computers: [{ name: 'web-01' }], unreadable: 3 }) });
  assert.equal(r.complete, false); assert.equal(r.unreadable, 3); assert.equal((await link()).complete, false); assert.match((await link()).lastReason, /이름을 읽지 못한 항목이 3개/);
  r = await A.syncCorp('vcB', { _exec: 'local', _fetch: async () => ({ ok: true, complete: true, refsCounted: true, computers: [{ name: 'web-01' }, { name: 'bad name' }, null, { name: 'web-01' }] }) });
  assert.equal(r.complete, false); assert.equal(r.unreadable, 2, '같은 이름의 중복은 세지 않는다'); assert.equal(r.count, 1);
  // 그 법인의 가입 판정은 모름
  const { adStateOf } = await import('../src/pwrotate/targets.js');
  assert.equal(adStateOf('other-srv', { complete: (await link()).complete, names: new Map() }).ad, 'unknown');
  const c = A.sanitizeComputersCounted([{ name: 'a' }, { name: '' }, 7]);
  assert.equal(c.list.length, 1); assert.equal(c.dropped, 2);
  assert.deepEqual(A.sanitizeComputers([{ name: 'a' }]).map((x) => x.name), ['a']);
});

/* ── A3 ── */
test('A3 AD 조회 — 전체 시한 · 밖에서 준 signal 이 닿으면 끊는다. 엣지 워커는 시한을 넘긴다', { timeout: 20_000 }, async (t) => {
  const keep = setInterval(() => {}, 50);   // 시한 타이머는 unref — 가짜 통로에는 살아 있는 소켓이 없어 시험이 루프를 붙잡아 둔다
  t.after(() => clearInterval(keep));
  const l1 = fakeLdap({ entries: [{ name: 'web-01' }], hang: true });
  const t0 = Date.now();
  const r = await A.fetchComputers(LINK, 'pw', { _ldap: l1, deadlineMs: 1_000 });
  assert.equal(r.ok, false); assert.match(r.reason, /시한/); assert.ok(Date.now() - t0 < 5_000); assert.ok(l1.state.destroyed >= 1, '접속을 끊는다');
  const ac = new AbortController();
  const l2 = fakeLdap({ hang: true });
  const p = A.fetchComputers(LINK, 'pw', { _ldap: l2, signal: ac.signal, deadlineMs: 60_000 });
  setTimeout(() => ac.abort(), 30);
  const r2 = await p;
  assert.equal(r2.ok, false); assert.match(r2.reason, /시한/);
  assert.ok(A.AD_FETCH_MS > 0 && A.AD_FETCH_MS <= E.resultMs('ad', 1, 4) - E.MARGIN_MS, '중앙 직접 조회의 시한 ≤ 엣지 위임 실행 시한');
  // 엣지 워커 — 중앙이 준 남은 시간으로 signal · 시한을 넘긴다(예전에는 아무것도 넘기지 않았다)
  let got = null;
  await W.runPwRotateJob({ id: 'j', kind: 'ad', ttlMs: 5_000, args: { cfg: LINK }, secretArgs: { password: 'pw' } }, { _fetchComputers: async (cfg, pw, o) => { got = o; return { ok: true, complete: true, computers: [] }; } });
  assert.ok(got?.signal instanceof AbortSignal); assert.ok(got.deadlineMs > 0 && got.deadlineMs <= 5_000);
});

test('A3 AD 목록 회신 — gzip 으로 보내고, 2만 대 최대 크기도 중앙 큰 본문 상한 안이다(산수) · 413 은 사유로 남는다', async () => {
  const one = A.computerOf({ name: 'n'.repeat(63), dNSHostName: `${'d'.repeat(250)}.corp`, operatingSystem: '"'.repeat(80), lastLogonTimestamp: '133500000000000000', userAccountControl: '4096' });
  assert.equal(/["\\]/.test(one.os), false, '글자 칸은 정제와 같은 글자만 — JSON 이스케이프로 불어나지 않는다');
  const max = { name: 'n'.repeat(63), dns: 'd'.repeat(255), os: 'o'.repeat(80), lastLogon: 9_999_999_999_999, disabled: false, dc: false, laps: false };
  const worst = (JSON.stringify(max).length + 1) * A.AD_MAX + 200;
  assert.ok(worst < 16 * 1_048_576, `최대 ${Math.round(worst / 1_048_576)}MB < 16MB`);
  const index = fs.readFileSync(path.join(SRC, 'index.js'), 'utf8');
  assert.match(index, /app\.use\('\/api\/central\/pwrotate-result', BIG_JSON\)/);
  assert.match(index, /JSON_BODY_LIMIT \|\| '16mb'/);
  const list = Array.from({ length: 2_000 }, (_, i) => ({ ...max, name: `srv-${i}` }));
  const enc = await W.encodeResultBody('job-1', { ok: true, complete: true, computers: list });
  assert.equal(enc.headers['Content-Encoding'], 'gzip'); assert.ok(Buffer.isBuffer(enc.body)); assert.ok(enc.body.length < enc.bytes / 5, '압축된다');
  assert.equal(JSON.parse(zlib.gunzipSync(enc.body).toString()).result.computers.length, 2_000);
  const src = stripComments(fs.readFileSync(path.join(SRC, 'agent/pwrotateWorker.js'), 'utf8'));
  assert.match(src, /await encodeResultBody\(id, result\)/); assert.match(src, /r\.status === 413/);
});

/* ── A4 ── */
test('A4 설정 부분 저장 — 안 준 칸은 지금 값을 유지한다(허용 시간 창이 꺼지지 않는다 · 차단기 · 복잡도 · 시간대)', () => {
  St.saveSettings({ window: { enabled: true, start: '23:00', end: '05:00', tz: 'Europe/Warsaw', tzByCorp: { vcA: 'America/New_York' } }, breaker: { failPct: 50, consecutive: 4 }, complexity: { minLen: 16, special: false } });
  // 시작 시각만 보낸다 — 예전에는 enabled 가 false 로, end · tz 는 기본값으로, tzByCorp 는 빈 지도로 돌아갔다
  let n = St.saveSettings({ window: { start: '22:30' } });
  assert.deepEqual(n.window, { enabled: true, start: '22:30', end: '05:00', tz: 'Europe/Warsaw', tzByCorp: { vcA: 'America/New_York' } });
  // window 가 아예 없는 저장
  n = St.saveSettings({ batchSize: 5 });
  assert.equal(n.window.enabled, true); assert.equal(n.batchSize, 5);
  // 차단기 · 복잡도도 칸 단위로
  n = St.saveSettings({ breaker: { minSample: 20 }, complexity: { minLen: 18 } });
  assert.deepEqual(n.breaker, { consecutive: 4, sameReason: 5, minSample: 20, failPct: 50 });
  assert.deepEqual(n.complexity, { minLen: 18, upper: true, lower: true, digit: true, special: false });
  // 끄는 것은 명시할 때만
  n = St.saveSettings({ window: { enabled: false } });
  assert.equal(n.window.enabled, false); assert.equal(n.window.start, '22:30');
  // 지도는 보내면 통째로 바뀐다
  assert.deepEqual(St.saveSettings({ window: { tzByCorp: {} } }).window.tzByCorp, {});
  // 못 읽은 설정(기본값 base)은 창이 꺼진 채다 — 순수 함수의 기본
  assert.equal(St.normalizeSettings({}).window.enabled, false);
  fs.rmSync(path.join(tmp, 'pwrotate-settings.json'), { force: true });
});

/* ── A5 ── */
test('A5 새 값 복잡도 — 단일 · 씨앗 파생 · 규칙 조합 · 무작위 모두 설정의 최소 길이 · 문자 종류 기준을 탄다', () => {
  const cx = { minLen: 14, upper: true, lower: true, digit: true, special: true };
  const tg = (k, kind = 'bm-linux') => ({ key: `${k}\nroot`, name: 'web-prod-0142', ip: '10.20.30.142', corp: 'vc1', kind, account: 'root' });
  const issues = (r) => r.failures?.[0]?.issues || [];
  // 단일
  const single = (v, kind) => P.planPasswords({ method: 'single', targets: [tg('a', kind)], secrets: { single: { scope: 'all', values: { '*': v } } }, complexity: cx });
  assert.deepEqual(issues(single('Short#1a')), ['short']);
  assert.deepEqual(issues(single('nouppercase#12345')), ['upper']);
  assert.deepEqual(issues(single('NoSpecialChar12345')), ['special']);
  assert.equal(single('Good#Value-12345').ok, true);
  // 씨앗 파생 — 장비 길이 상한이 최소 길이보다 짧으면 약한 값을 만들지 않고 실패
  const seed = 'seed-seed-seed-seed-1234';
  assert.equal(P.planPasswords({ method: 'derive', targets: [tg('a')], secrets: { seed }, complexity: cx }).ok, true);
  assert.deepEqual(issues(P.planPasswords({ method: 'derive', targets: [tg('a', 'idrac')], secrets: { seed }, complexity: { ...cx, minLen: 24 } })), ['min-over-device']);   // v3.116(B9): 원인을 말하는 사유(예전 'short' — 설정을 낮추라는 뜻이 없었다)
  // 규칙 조합
  const rule = { tokens: [{ type: 'host', from: 'tail', n: 2 }, { type: 'secret' }] };
  assert.ok(issues(P.planPasswords({ method: 'compose', rule, targets: [tg('a')], secrets: { secret: 'abcdef' }, complexity: cx })).includes('short'));
  assert.ok(issues(P.planPasswords({ method: 'compose', rule, targets: [tg('a')], secrets: { secret: 'abcdefghijklmnop' }, complexity: cx })).includes('upper'));
  // 무작위 — 기준대로 만들어지고 검사를 지난다
  const rnd = P.planPasswords({ method: 'random', targets: [tg('a'), tg('b', 'esxi')], complexity: { ...cx, minLen: 22 } });
  assert.equal(rnd.ok, true); for (const v of rnd.values.values()) assert.ok(v.length >= 22);
  // 소스: 검사는 방식과 무관하게 한 곳(값을 values 에 넣기 전)
  const src = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate/policy.js'), 'utf8'));
  const body = src.slice(src.indexOf('export function planPasswords'));
  assert.ok(body.indexOf('checkPassword(got.value') > 0 && body.indexOf('checkPassword(got.value') < body.indexOf('values.set(t.key'));
});

/* ── A6 ── */
test('A6 규칙 조합의 주소 끝자리 — 옥텟을 3자리로 채운 숫자열에서 뽑는다(1.23 과 12.3 이 같아지지 않는다)', () => {
  assert.equal(P.ipDigits('10.0.1.23'), '010000001023'); assert.equal(P.ipDigits('10.0.12.3'), '010000012003');
  assert.equal(P.ipDigits('fe80::1'), ''); assert.equal(P.ipDigits('web-01'), ''); assert.equal(P.ipDigits(''), '');
  const rule = { tokens: [{ type: 'secret' }, { type: 'ip', n: 3 }] };
  const a = P.composePassword(rule, { name: 'x', ip: '10.0.1.23' }, 'S#').value; const b = P.composePassword(rule, { name: 'x', ip: '10.0.12.3' }, 'S#').value;
  assert.equal(a, 'S#023'); assert.equal(b, 'S#003'); assert.notEqual(a, b, '예전에는 둘 다 S#123 이었다');
  assert.equal(P.composePassword({ tokens: [{ type: 'ip', n: 6 }] }, { ip: '1.2.3.4' }).value, '003004', '짧은 주소도 자릿수가 모자라지 않는다');
  assert.equal(P.composePassword(rule, { ip: 'fe80::1' }, 'S#').issue, 'no-ip');
  const full = { tokens: [{ type: 'host', from: 'tail', n: 4 }, { type: 'fixed', text: '#' }, { type: 'secret' }, { type: 'ip', n: 3 }] };
  const tg = (name, ip, k) => ({ key: `${k}\nroot`, name, ip, kind: 'bm-linux', account: 'root' });
  const p = P.planPasswords({ method: 'compose', rule: full, secrets: { secret: 'Blue!river7' }, targets: [tg('web-0142', '10.0.1.23', 'a'), tg('app-0142', '10.0.12.3', 'b')] });
  assert.equal(p.ok, true); assert.equal(p.sameValue, 0);
});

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
function rowsOf(keys, { corp = 'vc1', kind = 'bm-linux', channel = 'ssh', exec = 'local' } = {}) {
  return keys.map((key, i) => {
    servers.set(key, { root: 'Old#Pass1' });
    return { key, kind, family: kind === 'idrac' ? 'device' : 'linux', channel, noChannel: '', name: `srv-${String(i).padStart(4, '0')}`, hostName: `srv-${String(i).padStart(4, '0')}`, ip: `10.1.0.${i + 1}`, port: 22, corp, corpName: corp, vcenterId: corp, datacenterId: '', exec, ad: 'unknown', adDc: null, laps: null, source: 'test', account: kind === 'idrac' ? 'root' : '' };
  });
}
const mkOp = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
const resetRun = () => { X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); };
/** 접속 없이 원장에 '이 회차가 검증함' 을 만든다(공통 계정 판정 시험용). */
async function verifyInLedger(op, campaign, key, account, value) {
  await Lg.planValues(op.id, campaign, [{ key, account, value, name: key, ip: '', corp: 'vc1', kind: 'bm-linux' }], { by: 'alice' });
  await Lg.markSent(op.id, key, account);
  const c = await Lg.commitVerified(op.id, campaign, key, account, {});
  assert.equal(c.ok, true);
}

/* ── A7 ── */
test('A7 씨앗 파생 — 씨앗 + 재료(비밀 아님)로 한 대의 값을 재계산한다(계획과 같은 값). 라우트는 씨앗을 대조하고 값은 한 대만', async () => {
  const seed = 'seed-seed-seed-seed-1234'; const cx = { minLen: 16, upper: true, lower: true, digit: true, special: false };
  const plan = P.planPasswords({ method: 'derive', targets: [{ key: 'x:1\nroot', account: 'root', kind: 'bm-linux' }, { key: 'idrac:9\nroot', account: 'root', kind: 'idrac' }], secrets: { seed }, complexity: cx, opName: '작전\nop-1' });
  assert.equal(plan.ok, true);
  const m = P.deriveMaterial({ campaign: '작전', opId: 'op-1', key: 'x:1', account: 'root', kind: 'bm-linux', complexity: cx });
  assert.equal(m.version, P.DERIVE_VERSION); assert.equal(JSON.stringify(m).includes(seed), false, '재료에 씨앗이 없다');
  assert.equal(P.rederivePassword(seed, m).value, plan.values.get('x:1\nroot'));
  assert.equal(P.rederivePassword(seed, { ...m, key: 'idrac:9', kind: 'idrac' }).value, plan.values.get('idrac:9\nroot'));
  assert.notEqual(P.rederivePassword('other-seed-other-seed-99', m).value, plan.values.get('x:1\nroot'));
  assert.notEqual(P.rederivePassword(seed, { ...m, opId: 'op-2' }).value, plan.values.get('x:1\nroot'), '회차가 다르면 다른 값');
  assert.equal(P.rederivePassword('short', m).issue, 'no-seed'); assert.equal(P.rederivePassword(seed, { ...m, version: 'v9' }).issue, 'derive-version');
  // 실제 회차 — 러너가 만든 예정 값과 라우트의 재계산이 같다
  resetRun();
  const op = await mkOp('파생 작전', rowsOf(['x:dv0', 'x:dv1']), { method: 'derive' });
  await (await R.startPrecheck(op.id)).done;
  assert.equal((await R.makePlan(op.id, { seed }, { by: 'alice' })).ok, true);
  const want = (await Lg.plannedValue(op.id, 'x:dv1', 'root')).value;
  let r = await call('post /pwrotate/ledger/rederive', { body: { key: 'x:dv1', account: 'root', seed } });
  assert.equal(r.code, 200); assert.equal(r.body.value, want); assert.equal(r.headers['Cache-Control'], 'no-store');
  assert.equal(r.body.material.opId, op.id); assert.equal(JSON.stringify(r.body.material).includes(seed), false);
  // 틀린 씨앗 — 값을 내지 않는다
  r = await call('post /pwrotate/ledger/rederive', { body: { key: 'x:dv1', account: 'root', seed: 'wrong-seed-wrong-seed-00' } });
  assert.equal(r.code, 400); assert.equal(r.body.value, undefined); assert.equal(r.headers['Cache-Control'], 'no-store');
  assert.equal((await call('post /pwrotate/ledger/rederive', { body: { key: 'x:nope', account: 'root', seed } })).code, 404);
  assert.equal((await call('post /pwrotate/ledger/rederive', { body: { key: 'x:dv1', account: 'root', seed: 'short' } })).code, 400);
  // 반증 v3.94-5(재현): 이 길은 '키를 잃었을 때' 를 위한 것인데 씨앗 대조의 지문 열쇠가 볼트 키로 봉인돼 있어 바로 그때 던졌다.
  //   지문 열쇠를 못 열면 대조 없이 계산하고 seedChecked:false 로 알린다(맞는 씨앗이면 같은 값 · 틀린 씨앗이면 다른 값 — 원장의 값은 읽지 않는다).
  {
    const { pwDb } = await import('../src/pwrotate/db.js');
    const db = await pwDb();
    const good = db.get("SELECT v FROM meta WHERE k = 'fpKey'").v;
    db.run("UPDATE meta SET v = ? WHERE k = 'fpKey'", good.slice(0, -6) + (good.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'));
    Lg._resetLedgerForTest();
    try {
      r = await call('post /pwrotate/ledger/rederive', { body: { key: 'x:dv1', account: 'root', seed } });
      assert.equal(r.code, 200); assert.equal(r.body.value, want); assert.equal(r.body.seedChecked, false); assert.equal(r.headers['Cache-Control'], 'no-store');
      r = await call('post /pwrotate/ledger/rederive', { body: { key: 'x:dv1', account: 'root', seed: 'wrong-seed-wrong-seed-00' } });
      assert.equal(r.code, 200); assert.notEqual(r.body.value, want); assert.equal(r.body.seedChecked, false);
    } finally { db.run("UPDATE meta SET v = ? WHERE k = 'fpKey'", good); Lg._resetLedgerForTest(); }
    r = await call('post /pwrotate/ledger/rederive', { body: { key: 'x:dv1', account: 'root', seed } });
    assert.equal(r.body.seedChecked, true, '열쇠가 있으면 대조한다');
  }
  await R.closeOp(op.id, { cancel: true });
  // 파생이 아닌 회차는 거절
  const op2 = await mkOp('무작위 작전', rowsOf(['x:rn0']));
  await (await R.startPrecheck(op2.id)).done; await R.makePlan(op2.id, {}, { by: 'alice' });
  r = await call('post /pwrotate/ledger/rederive', { body: { key: 'x:rn0', account: 'root', seed } });
  assert.equal(r.code, 409); assert.equal(r.body.value, undefined);
  await R.closeOp(op2.id, { cancel: true });
  // 게이트 · 씨앗을 감사 · 로그에 싣지 않는다(소스)
  const src = stripComments(fs.readFileSync(path.join(SRC, 'routes/admin/pwrotate.js'), 'utf8'));
  assert.match(src, /adminRouter\.post\('\/pwrotate\/ledger\/rederive', \.\.\.gateOtp,/);
  assert.match(src, /catch \(e\) \{ if \(e\?\.code !== 'PW_FPKEY_UNREADABLE'\) throw e;/, '대조 생략은 지문 열쇠를 못 열 때만');
  const seg = src.slice(src.indexOf("'/pwrotate/ledger/rederive'"), src.indexOf("'/pwrotate/ledger/offsite'"));
  assert.equal(/audit\([^;]*seed/.test(seg), false); assert.equal(/console\./.test(seg), false); assert.match(seg, /no-store/);
});

/* ── A8 ── */
test('A8 엣지 큐 — 앞 묶음을 실행 중인 동안 뒤 묶음의 인출 대기 시한은 흐르지 않는다. 보류에는 끝이 있다(산수)', async () => {
  assert.ok(E.SECRET_TTL_MS <= E.PICKUP_MS, '비밀 보류 시한 ≤ 인출 대기 시한');
  assert.ok(E.PICKUP_MS <= E.HOLD_MAX_MS, '인출 대기 시한 ≤ 절대 상한');
  assert.ok(E.resultMs('change', X.BATCH_MAX, 4) > E.PICKUP_MS, '전제: 기본 동시 실행의 가장 긴 변경 묶음은 인출 대기보다 오래 돈다(그래서 예전에 뒤 묶음이 가져가지 않음이 됐다)');
  assert.ok(E.resultMs('change', X.BATCH_MAX, 4) + E.PICKUP_MS <= E.HOLD_MAX_MS, '가장 긴 묶음 + 인출 대기 ≤ 절대 상한');
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    E._resetForTest();
    const state = (p) => { const s = { v: null }; p.then((v) => { s.v = v; }); return s; };
    const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
    // ① 앞 묶음이 인출 대기보다 오래 돈다 — 뒤 묶음은 살아 있다
    const a = state(E.enqueueEdgeJob('edge-a', 'change', { targets: Array.from({ length: 10 }, (_, i) => ({ key: `x:${i}` })) }, { targets: {} }));
    const b = state(E.enqueueEdgeJob('edge-a', 'verify', { targets: [{ key: 'x:0' }] }, { targets: { 'x:0': { verify: [] } } }));
    const g1 = E.takeEdgeJobs('edge-a'); assert.equal(g1[0].kind, 'change');
    mock.timers.tick(E.PICKUP_MS * 3); await flush();
    assert.equal(b.v, null, '예전에는 120초에 가져가지 않음으로 돌아왔다');
    assert.equal(E._peekForTest().find((j) => j.kind === 'verify').hasSecret, true);
    // ② 앞 묶음이 끝나면 그때부터 인출 대기를 센다 — 곧 가져가면 정상
    E.completeEdgeJob(g1[0].id, 'edge-a', { ok: true, results: [] }); await flush();
    assert.equal(a.v.ok, true);
    mock.timers.tick(E.PICKUP_MS - 1_000); await flush();
    assert.equal(b.v, null);
    const g2 = E.takeEdgeJobs('edge-a'); assert.equal(g2[0].kind, 'verify'); assert.ok(g2[0].secretArgs);
    E.completeEdgeJob(g2[0].id, 'edge-a', { ok: true, results: [] }); await flush();
    assert.equal(b.v.ok, true);
    // ③ 엣지가 쉬는데 가져가지 않으면 예전처럼 인출 대기 시한에 닫는다(비밀도 지운다)
    const c = state(E.enqueueEdgeJob('edge-a', 'precheck', { targets: [{ key: 'x:1' }] }, { targets: {} }));
    mock.timers.tick(Math.min(E.PICKUP_MS, E.SECRET_TTL_MS) + 10); await flush();
    assert.equal(c.v.notSent, true); assert.equal(E._peekForTest().length, 0);
    // ④ 앞 묶음이 끝난 뒤 엣지가 사라지면 — 그때부터 인출 대기 시한
    const d = state(E.enqueueEdgeJob('edge-a', 'change', { targets: [{ key: 'x:2' }] }, { targets: {} }));
    const e = state(E.enqueueEdgeJob('edge-a', 'change', { targets: [{ key: 'x:3' }] }, { targets: {} }));
    const g3 = E.takeEdgeJobs('edge-a');
    mock.timers.tick(E.resultMs('change', 1, 4) + 10); await flush();
    assert.equal(d.v.unknown, true, '회신 없는 변경 묶음은 결과 모름'); assert.equal(e.v, null);
    assert.equal(E.completeEdgeJob(g3[0].id, 'edge-a', {}).stale, true);
    mock.timers.tick(Math.min(E.PICKUP_MS, E.SECRET_TTL_MS) + 10); await flush();
    assert.equal(e.v.notSent, true);
    // ⑤ 절대 상한 — 앞 묶음이 상한보다 길면(동시 실행 1) 뒤 묶음은 상한에서 닫는다(보류에는 반드시 시한)
    assert.ok(E.resultMs('change', 10, 1) > E.HOLD_MAX_MS);
    const f = state(E.enqueueEdgeJob('edge-a', 'change', { targets: Array.from({ length: 10 }, (_, i) => ({ key: `y:${i}` })) }, { targets: {} }, { concurrency: 1 }));
    const g = state(E.enqueueEdgeJob('edge-a', 'verify', { targets: [{ key: 'y:0' }] }, { targets: { 'y:0': {} } }));
    E.takeEdgeJobs('edge-a');
    mock.timers.tick(E.HOLD_MAX_MS - 1_000); await flush();
    assert.equal(g.v, null);
    mock.timers.tick(2_000); await flush();
    assert.equal(g.v.notSent, true); assert.match(g.v.reason, /앞 묶음/); assert.equal(f.v, null);
    assert.equal(E._peekForTest().some((j) => j.hasSecret), false, '닫힌 묶음의 비밀은 지워졌다');
    // 다른 엣지의 실행은 이 엣지의 대기에 영향이 없다
    E._resetForTest();
    const h = state(E.enqueueEdgeJob('edge-b', 'change', { targets: [{ key: 'z:0' }] }, { targets: {} }));
    const i2 = state(E.enqueueEdgeJob('edge-c', 'change', { targets: [{ key: 'z:1' }] }, { targets: {} }));
    E.takeEdgeJobs('edge-b');
    mock.timers.tick(Math.min(E.PICKUP_MS, E.SECRET_TTL_MS) + 10); await flush();
    assert.equal(i2.v.notSent, true); assert.equal(h.v, null);
  } finally { E._resetForTest(); mock.timers.reset(); }
});

/* ── B9 ── */
test('B9 약화 판정(순수) — 2인 승인 끔 · 단계 줄임/비율 올림 · 시도 상한 올림 · 차단기 완화 · 허용 시간 창 끔. 강화는 약화가 아니다', () => {
  const base = St.normalizeSettings({ twoPerson: true, waves: [5, 25, 100], perAccountTries: 2, perTargetTries: 3, tryWindowMin: 60, window: { enabled: true }, breaker: { consecutive: 3, sameReason: 5, minSample: 10, failPct: 30 } });
  const w = (patch) => St.weakenings(base, St.normalizeSettings(patch, base));
  assert.deepEqual(w({ twoPerson: false }), ['two-person-off']);
  assert.deepEqual(w({ waves: [5, 100] }), ['waves-fewer', 'waves-ratio-up']);
  assert.deepEqual(w({ waves: [10, 25, 100] }), ['waves-ratio-up'], '첫 비율 올림');
  assert.deepEqual(w({ waves: [5, 50, 100] }), ['waves-ratio-up']);
  assert.deepEqual(w({ perAccountTries: 3 }), ['tries-up']); assert.deepEqual(w({ perTargetTries: 5 }), ['tries-up']);
  assert.deepEqual(w({ tryWindowMin: 15 }), ['try-window-shorter']);
  assert.deepEqual(w({ breaker: { failPct: 60 } }), ['breaker-looser']); assert.deepEqual(w({ breaker: { consecutive: 10 } }), ['breaker-looser']);
  assert.deepEqual(w({ window: { enabled: false } }), ['window-off']);
  // 강화 · 무관
  for (const patch of [{ waves: [1, 5, 25, 100] }, { waves: [2, 20, 100] }, { perAccountTries: 1 }, { perTargetTries: 1 }, { tryWindowMin: 120 }, { breaker: { failPct: 10, consecutive: 2 } }, { batchSize: 3 }, { window: { start: '01:00' } }, { revealSeconds: 60 }, {}])
    assert.deepEqual(w(patch), [], JSON.stringify(patch));
  assert.deepEqual(St.weakenings(St.normalizeSettings({ twoPerson: false, window: { enabled: false } }), base), [], '켜는 방향');
  for (const c of w({ twoPerson: false, waves: [50, 100], perAccountTries: 3, tryWindowMin: 15, breaker: { failPct: 90 }, window: { enabled: false } })) assert.ok(St.WEAKEN_TEXT[c], c);
});

test('B9 약화하는 설정 변경은 다른 소유자의 승인 뒤에만 적용된다 — 요청자 ≠ 승인자 · 다이제스트 · 30분 · 요청 뒤 설정이 바뀌면 무효 · 단독 소유자 예외', () => {
  const file = path.join(tmp, 'pwrotate-settings.json');
  fs.rmSync(file, { force: true }); St._resetSettingsPendingForTest();
  const T0 = 1_800_000_000_000;
  // 강화 · 무관한 변경은 즉시(다른 소유자가 있어도)
  let r = St.proposeSettings({ perAccountTries: 1, batchSize: 4 }, { by: 'alice', approvers: 2, at: T0 });
  assert.equal(r.applied, true); assert.equal(r.soleOwner, false); assert.equal(St.loadSettings().perAccountTries, 1);
  // 약화 — 아무것도 저장하지 않는다(같이 보낸 강화 칸도)
  r = St.proposeSettings({ twoPerson: false, batchSize: 2 }, { by: 'alice', approvers: 1, at: T0 });
  assert.equal(r.applied, false); assert.equal(r.needApproval, true); assert.deepEqual(r.pending.weak.map((x) => x.code), ['two-person-off']);
  assert.equal(St.loadSettings().twoPerson, true); assert.equal(St.loadSettings().batchSize, 4, '통째로 대기');
  assert.equal(r.pending.requestedBy, 'alice'); assert.equal(r.pending.expiresAt, T0 + St.SETTINGS_APPROVAL_TTL_MS); assert.equal(St.SETTINGS_APPROVAL_TTL_MS, 30 * 60_000);
  const dg = r.pending.digest;
  // 요청자는 승인할 수 없다 · 이름 없는 승인자도
  assert.throws(() => St.approveSettings({ by: 'alice', digest: dg, at: T0 + 1 }), (e) => e.status === 403 && e.code === 'same-person');
  assert.throws(() => St.approveSettings({ by: '', digest: dg, at: T0 + 1 }), (e) => e.status === 403);
  // 본 것과 다른 요청
  assert.throws(() => St.approveSettings({ by: 'bob', digest: 'x'.repeat(32), at: T0 + 1 }), (e) => e.status === 409 && e.code === 'approval-mismatch');
  assert.throws(() => St.approveSettings({ by: 'bob', at: T0 + 1 }), (e) => e.code === 'approval-mismatch');
  assert.equal(St.loadSettings().twoPerson, true);
  // 다른 소유자의 승인 — 적용
  const ok = St.approveSettings({ by: 'bob', digest: dg, at: T0 + 60_000 });
  assert.equal(ok.settings.twoPerson, false); assert.equal(ok.settings.batchSize, 2); assert.equal(St.loadSettings().twoPerson, false); assert.equal(St.pendingSettings(T0 + 60_000), null);
  assert.throws(() => St.approveSettings({ by: 'bob', digest: dg, at: T0 + 60_001 }), (e) => e.status === 404, '한 번만');
  // 켜는 것은 즉시
  assert.equal(St.proposeSettings({ twoPerson: true }, { by: 'alice', approvers: 1, at: T0 }).applied, true);
  // 시한
  r = St.proposeSettings({ perTargetTries: 5 }, { by: 'alice', approvers: 1, at: T0 });
  assert.throws(() => St.approveSettings({ by: 'bob', digest: r.pending.digest, at: T0 + St.SETTINGS_APPROVAL_TTL_MS }), (e) => e.status === 409 && e.code === 'approval-expired');
  assert.equal(St.loadSettings().perTargetTries, 3); assert.equal(St.pendingSettings(T0 + St.SETTINGS_APPROVAL_TTL_MS), null);
  // 요청 뒤 설정이 바뀌면 무효(승인자가 본 기준이 낡았다)
  r = St.proposeSettings({ perTargetTries: 5 }, { by: 'alice', approvers: 1, at: T0 });
  St.saveSettings({ batchSize: 7 });
  assert.throws(() => St.approveSettings({ by: 'bob', digest: r.pending.digest, at: T0 + 1 }), (e) => e.status === 409 && e.code === 'approval-stale');
  assert.equal(St.loadSettings().perTargetTries, 3);
  // 다이제스트는 요청 내용 · 요청자에 묶인다
  const b = St.loadSettings(); const n1 = St.normalizeSettings({ twoPerson: false }, b); const n2 = St.normalizeSettings({ twoPerson: false, perTargetTries: 5 }, b);
  assert.notEqual(St.settingsDigest(b, n1, 'alice'), St.settingsDigest(b, n2, 'alice')); assert.notEqual(St.settingsDigest(b, n1, 'alice'), St.settingsDigest(b, n1, 'carol'));
  // 취소
  r = St.proposeSettings({ twoPerson: false }, { by: 'alice', approvers: 1, at: T0 });
  assert.equal(St.cancelSettingsRequest().cancelled, true); assert.equal(St.pendingSettings(T0), null);
  assert.throws(() => St.approveSettings({ by: 'bob', digest: r.pending.digest, at: T0 + 1 }), (e) => e.status === 404);
  // 단독 소유자 — 잠기지 않게 적용하되 표지를 남긴다
  r = St.proposeSettings({ twoPerson: false }, { by: 'alice', approvers: 0, at: T0 });
  assert.equal(r.applied, true); assert.equal(r.soleOwner, true); assert.deepEqual(r.weak, ['two-person-off']); assert.equal(St.loadSettings().twoPerson, false);
  fs.rmSync(file, { force: true }); St._resetSettingsPendingForTest();
});

test('B9 라우트 — 승인할 다른 소유자가 없으면 단독 소유자 표지를 응답에 남기고, 승인 · 취소 라우트는 본인 OTP 게이트다. 열린 회차는 만들 때의 설정 사본을 쓴다', async () => {
  fs.rmSync(path.join(tmp, 'pwrotate-settings.json'), { force: true }); St._resetSettingsPendingForTest();
  assert.equal(otherApprovers('alice'), 0, '이 시험 설치에는 OTP 를 등록한 다른 소유자 계정이 없다');
  // 승인자 = 다른 소유자 가운데 OTP 를 등록한 관리자 계정만(OTP 없는 소유자 · 소유자가 아닌 관리자 · 본인은 세지 않는다). 메모리의 계정 레코드만 바꾼다(저장 없음)
  {
    const Au = await import('../src/auth/auth.js');
    const owner = Au.getUser('noainred'); assert.ok(owner, '기본 소유자 계정이 시드돼 있다');
    assert.equal(Au.createUser({ username: 'carol', role: 'admin', password: 'Carol#Passw0rd-1' }, { trusted: true }).ok, true);
    const carol = Au.getUser('carol'); const was = [owner.totpEnabled, carol.totpEnabled];
    try {
      carol.totpEnabled = true;
      assert.equal(otherApprovers('alice'), 0, '소유자가 아닌 관리자(carol)는 OTP 가 있어도 세지 않는다 · OTP 없는 소유자도');
      owner.totpEnabled = true;
      assert.equal(otherApprovers('alice'), 1); assert.equal(otherApprovers('carol'), 1);
      assert.equal(otherApprovers('noainred'), 0, '본인은 세지 않는다');
    } finally { owner.totpEnabled = was[0]; carol.totpEnabled = was[1]; }
    assert.equal(otherApprovers('alice'), 0);
  }
  let r = await call('put /pwrotate/settings', { body: { settings: { twoPerson: false } } });
  assert.equal(r.code, 200); assert.equal(r.body.applied, true); assert.equal(r.body.soleOwner, true); assert.equal(r.body.note, '단독 소유자 — 승인 없이 적용'); assert.equal(r.body.weak[0].code, 'two-person-off');
  r = await call('put /pwrotate/settings', { body: { settings: { twoPerson: true } } });
  assert.equal(r.body.applied, true); assert.equal(r.body.soleOwner, undefined, '강화에는 표지가 없다');
  // 대기 중인 요청이 있으면 승인 라우트가 적용한다(요청자 ≠ 승인자)
  let p = St.proposeSettings({ twoPerson: false }, { by: 'alice', approvers: 1 });
  const st = await call('get /pwrotate/status');
  assert.equal(st.body.settingsPending.digest, p.pending.digest); assert.equal(st.body.settingsApprovers, 0); assert.ok(st.body.weakenText['two-person-off']);
  r = await call('post /pwrotate/settings/approve', { body: { digest: p.pending.digest }, user: 'alice' });
  assert.equal(r.code, 403); assert.equal(St.loadSettings().twoPerson, true);
  // v3.141: 요청한 사람이 **지금** 설정 소유자가 아니면(이 설치에 없는 계정 alice) 그 요청은 승인되지 않고 지워진다 — 소유자(OTP 등록 · 전체 범위)의 요청은 승인된다
  r = await call('post /pwrotate/settings/approve', { body: { digest: p.pending.digest }, user: 'bob' });
  assert.equal(r.code, 409); assert.equal(r.body.code, 'requester-lost'); assert.equal(St.loadSettings().twoPerson, true); assert.equal(St.pendingSettings(), null);
  {
    const owner = (await import('../src/auth/auth.js')).getUser('noainred'); const was = owner.totpEnabled; owner.totpEnabled = true;
    try {
      p = St.proposeSettings({ twoPerson: false }, { by: 'noainred', approvers: 1 });
      r = await call('post /pwrotate/settings/approve', { body: { digest: p.pending.digest }, user: 'bob' });
      assert.equal(r.code, 200); assert.equal(r.body.settings.twoPerson, false);
    } finally { owner.totpEnabled = was; }
  }
  St.proposeSettings({ perTargetTries: 5 }, { by: 'alice', approvers: 1 });
  r = await call('post /pwrotate/settings/approval-cancel', { user: 'bob' });
  assert.equal(r.body.cancelled, true); assert.equal(St.pendingSettings(), null);
  const src = stripComments(fs.readFileSync(path.join(SRC, 'routes/admin/pwrotate.js'), 'utf8'));
  for (const p2 of ['/pwrotate/settings/approve', '/pwrotate/settings/approval-cancel']) assert.ok(src.includes(`adminRouter.post('${p2}', ...gateOtp,`), p2);
  assert.match(src, /adminRouter\.put\('\/pwrotate\/settings', \.\.\.gateOtp,/);
  assert.match(src, /S\.proposeSettings\(/); assert.equal(/S\.saveSettings\(/.test(src), false, '라우트가 승인 판정을 건너뛰는 저장을 부르지 않는다');
  // 열린 회차는 설정 사본 — 설정을 바꿔도 그 회차의 2인 승인은 그대로
  St.saveSettings({ twoPerson: true }); resetRun();
  const op = await mkOp('사본 작전', rowsOf(['x:cp0', 'x:cp1']));
  St.saveSettings({ twoPerson: false, perTargetTries: 5 });
  const row = await O.opRow(op.id);
  assert.equal(row.cfg.settings.twoPerson, true); assert.equal(row.cfg.settings.perTargetTries, 3);
  await R.closeOp(op.id, { cancel: true });
  fs.rmSync(path.join(tmp, 'pwrotate-settings.json'), { force: true }); St._resetSettingsPendingForTest();
});

/* ── B10 ── */
test('B10 디렉터리(도메인) 계정 꼴은 로그인 계정 · 함께 바꿀 계정으로 받지 않는다(설정 저장은 거절 · 정규화는 거른다)', () => {
  for (const a of ['CORP\\admin', 'corp/admin', 'admin@corp.example', ' admin@corp ']) assert.equal(P.directoryAccountIssue(a), 'directory-account', a);
  for (const a of ['root', 'Administrator', 'svc.backup', 'admin_01', '', null, undefined]) assert.equal(P.directoryAccountIssue(a), '', String(a));
  assert.deepEqual(P.directoryAccountsIn(['root', 'CORP\\adm', 7, 'a@b']), ['CORP\\adm', 'a@b']); assert.deepEqual(P.directoryAccountsIn('root'), []);
  const file = path.join(tmp, 'pwrotate-settings.json'); fs.rmSync(file, { force: true });
  for (const patch of [{ linuxLogin: ['root', 'admin@corp.example'] }, { winLogin: ['CORP\\Administrator'] }]) {
    assert.throws(() => St.saveSettings(patch), (e) => e.status === 400 && e.code === 'directory-account' && /디렉터리/.test(e.message));
    assert.throws(() => St.proposeSettings(patch, { by: 'alice', approvers: 0 }), (e) => e.status === 400 && e.code === 'directory-account');
    assert.throws(() => St.proposeSettings({ ...patch, twoPerson: false }, { by: 'alice', approvers: 1 }), (e) => e.status === 400 && e.code === 'directory-account', '승인 대기로 넘어가는 요청도 거절');
    assert.equal(St.pendingSettings(), null);
  }
  assert.throws(() => fs.readFileSync(file), /ENOENT/, '거절한 저장은 파일을 만들지 않는다');
  assert.deepEqual(St.normalizeSettings({ linuxLogin: ['root', 'a@b'], winLogin: ['CORP\\x', 'Administrator'] }).linuxLogin, ['root']);
  assert.deepEqual(St.normalizeSettings({ winLogin: ['CORP\\x', 'Administrator'] }).winLogin, ['Administrator']);
  assert.deepEqual(St.saveSettings({ linuxLogin: ['root', 'opsadmin'] }).linuxLogin, ['root', 'opsadmin']);
  fs.rmSync(file, { force: true });
});

/* ── B11 · B12 ── */
test('B11 · B12 공통 값 판정(순수) — 쓰는 서버가 전부 같은 새 값으로 검증됐고 단일 비밀번호 회차일 때만 갱신', () => {
  const fp = (m) => (k) => m[k] ?? null;
  assert.equal(C.sharedVerdict(['a', 'b'], fp({}), { single: true }), 'none', '이 회차가 건드리지 않았다');
  assert.equal(C.sharedVerdict(['a', 'b'], fp({ a: 'F1', b: 'F1' }), { single: true }), 'update');
  assert.equal(C.sharedVerdict(['a', 'b'], fp({ a: 'F1' }), { single: true }), 'stale', '한 대가 검증되지 않았다');
  assert.equal(C.sharedVerdict(['a', 'b'], fp({ a: 'F1', b: 'F2' }), { single: true }), 'stale', '값이 갈린다');
  assert.equal(C.sharedVerdict(['a', 'b'], fp({ a: 'F1', b: 'F1' }), { single: false }), 'stale', '단일 방식이 아니다');
  assert.equal(C.sharedVerdict(['a'], fp({ a: 'F1' })), 'stale', '기본값은 갱신하지 않는 쪽');
});

test('B11 공통 계정 — 그 계정을 쓰는 서버가 전부 같은 값으로 검증된 단일 비밀번호 회차만 갱신하고, 아니면 건드리지 않고 낡은 수만 남긴다', async () => {
  resetRun();
  const NEW = 'New#Shared-Value1';
  const reg = [
    { id: 's1', host: '10.1.0.1', username: 'root', credRef: 'a_000000000001', os: 'linux' },
    { id: 's2', host: '10.1.0.2', username: 'root', credRef: 'a_000000000001', os: 'linux' },
    { id: 's3', host: '10.1.0.3', username: 'root', inherit: { key: 'k' }, os: 'linux' },          // 계층 지정으로 a_2 를 물려받는다
    { id: 's4', host: '10.1.0.4', username: 'root', credRef: 'a_000000000002', os: 'linux' },
    { id: 's5', host: '10.1.0.5', username: 'root', credRef: 'a_000000000003', agent: 'edge-x' }, // 엣지 위임 — 중앙 공통 계정을 쓰지 않는다
    { id: 's6', host: '10.1.0.6', username: 'root', password: 'own' },
    { id: 's7', host: '10.1.0.7', username: 'root', credRef: 'a_000000000004' },                  // 디렉터리 계정
    { id: 's8', host: '10.1.0.8', username: 'root', credRef: 'a_000000000005' },                  // 키만 가진 계정
  ];
  const accounts = { a_000000000001: { id: 'a_000000000001', kind: 'os', username: 'root', password: 'old1', os: 'linux' }, a_000000000002: { id: 'a_000000000002', kind: 'os', username: 'root', password: 'old2', os: 'linux' },
    a_000000000003: { id: 'a_000000000003', kind: 'os', username: 'root', password: 'old3' }, a_000000000004: { id: 'a_000000000004', kind: 'os', username: 'root', password: 'old4', os: 'windows', logon: 'ad' }, a_000000000005: { id: 'a_000000000005', kind: 'os', username: 'root', password: '', keyRef: 'k_1' } };
  const saved = [];
  const deps = (over = {}) => ({
    bmstor: { registryLoadError: () => null, listBmServersRaw: () => structuredClone(reg) },
    keyStore: { keyStoreLoadError: () => null, accountById: (id) => (accounts[id] ? { ...accounts[id] } : null), accountFamily: (a) => (a?.os === 'windows' ? 'windows' : 'linux') },
    refs: { accountSides: (s) => [{ shared: false, unread: false, ef: s.credRef ? { source: 'own', accountId: s.credRef } : s.inherit ? { source: 'os', accountId: 'a_000000000002' } : { source: 'own' } }] },
    saveAccountChecked: async (a) => { saved.push(a); return { ok: true }; },
    ...over,
  });
  const keys = reg.map((s) => `bm:${s.id}`);
  // ① 단일 비밀번호 회차 — a_1 의 두 서버가 모두 같은 값으로 검증됨 → 갱신. a_2 는 s3 만 검증(s4 는 아님) → 낡음
  const op = await mkOp('공통 단일', rowsOf(keys), { method: 'single', singleScope: 'all' });
  for (const k of ['bm:s1', 'bm:s2', 'bm:s3', 'bm:s7', 'bm:s8']) await verifyInLedger(op, '공통 단일', k, 'root', NEW);
  let r = await C.syncSharedForOp(op.id, { by: 'alice', _deps: deps() });
  assert.equal(r.ran, true); assert.deepEqual(r.accounts, { updated: 1, stale: 1, failed: 0 }); assert.deepEqual(r.errors, []);
  assert.equal(saved.length, 1); assert.deepEqual(saved[0].input, { id: 'a_000000000001', password: NEW }); assert.equal(saved[0].verifyServerId, 's1'); assert.equal(saved[0].by, 'alice');
  assert.equal(JSON.stringify(r).includes(NEW), false, '결과에 값이 없다'); assert.equal(/root|a_0000/i.test(JSON.stringify(r)), false, '계정 이름 · 번호도 없다');
  assert.match(C.sharedSyncNote(r), /공통 계정 — 갱신 1 · 건너뜀 1/);
  // ② 값이 갈리면(같은 계정의 서버가 다른 새 값) 건드리지 않는다
  await verifyInLedger(op, '공통 단일', 'bm:s4', 'root', 'Other#Value-22222');
  saved.length = 0;
  r = await C.syncSharedForOp(op.id, { by: 'alice', _deps: deps() });
  assert.equal(r.accounts.stale, 1); assert.equal(saved.filter((x) => x.input.id === 'a_000000000002').length, 0);
  // ③ 저장 길이 거절하면(한 대 먼저 확인 실패 등) 실패 · 낡음으로 센다
  saved.length = 0;
  r = await C.syncSharedForOp(op.id, { by: 'alice', _deps: deps({ saveAccountChecked: async () => ({ ok: false, code: 'verify-failed' }) }) });
  assert.equal(r.accounts.updated, 0); assert.equal(r.accounts.failed, 1); assert.equal(r.accounts.stale, 2);
  // ④ 등록부를 못 읽으면 넘겨짚지 않는다
  r = await C.syncSharedForOp(op.id, { _deps: deps({ bmstor: { registryLoadError: () => ({ reason: 'x' }), listBmServersRaw: () => [] } }) });
  assert.deepEqual(r.errors, ['registry-unreadable']); assert.equal(r.accounts.updated, 0);
  await R.closeOp(op.id, { cancel: true });
  // ⑤ 단일 방식이 아닌 회차 — 전부 검증됐어도 갱신하지 않는다(낡음)
  const op2 = await mkOp('공통 무작위', rowsOf(['bm:s1', 'bm:s2']));
  for (const k of ['bm:s1', 'bm:s2']) await verifyInLedger(op2, '공통 무작위', k, 'root', NEW);
  saved.length = 0;
  r = await C.syncSharedForOp(op2.id, { _deps: deps() });
  assert.deepEqual(r.accounts, { updated: 0, stale: 1, failed: 0 }); assert.equal(saved.length, 0);
  // ⑥ '저장 계정 자동 갱신' 을 끈 회차는 아무것도 하지 않는다
  await R.closeOp(op2.id, { cancel: true });
  St.saveSettings({ credSync: false });
  const op3 = await mkOp('공통 끔', rowsOf(['bm:s1', 'bm:s2']), { method: 'single', singleScope: 'all' });
  St.saveSettings({ credSync: true });
  for (const k of ['bm:s1', 'bm:s2']) await verifyInLedger(op3, '공통 끔', k, 'root', NEW);
  r = await C.syncSharedForOp(op3.id, { _deps: deps() });
  assert.equal(r.ran, false); assert.equal(r.why, 'disabled'); assert.equal(saved.length, 0); assert.equal(C.sharedSyncNote(r), '');
  await R.closeOp(op3.id, { cancel: true });
  assert.equal((await C.syncSharedForOp('op-none', { _deps: deps() })).ran, false, '없는 회차 — 던지지 않는다');
  fs.rmSync(path.join(tmp, 'pwrotate-settings.json'), { force: true });
  // 쓰기는 서버 접속 화면과 같은 길(공통 계정 저장소를 직접 쓰지 않는다 — 승인 · 표지 · 판 규칙을 그 길이 지킨다)
  const src = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate/credsync.js'), 'utf8'));
  assert.match(src, /saveAccountChecked/); assert.equal(/setBmServerCredRef|setBmServerInherit/.test(src), false);
  // v3.95: 공통 계정 저장소 직접 쓰기는 iDRAC 계정 전용 함수 한 곳뿐이고, 그 함수는 종류를 먼저 본다(OS 계정은 거절)
  assert.equal((src.match(/KS\.saveAccount\(/g) || []).length, 1);
  assert.match(src, /function saveIdracCommonAccount\(KS, acc, value, by\) \{\s*if \(!acc \|\| acc\.kind !== 'idrac'\) return \{ ok: false, code: 'not-idrac' \};\s*return KS\.saveAccount\(/);
});

test('B12 iDRAC 스캔 대역 계정 — 그 대역이 등록한 장비가 전부 같은 값으로 검증됐을 때만 갱신(대역 · 계정은 그대로 — 실행 이력이 남는 저장)', async () => {
  resetRun();
  const NEW = 'New#Idrac-Value1';
  const devs = [{ id: 'd1', host: '10.2.0.1', username: 'root', scanRangeId: 'r1' }, { id: 'd2', host: '10.2.0.2', username: 'root', scanRangeId: 'r1' },
    { id: 'd3', host: '10.2.1.1', username: 'root', scanRangeId: 'r2' }, { id: 'd4', host: '10.2.1.2', username: 'root', scanRangeId: 'r2' },
    { id: 'd5', host: '10.2.2.1', username: 'admin', scanRangeId: 'r3' }, { id: 'd6', host: '10.2.0.9', username: 'Administrator', scanRangeId: 'r1', vendor: 'hpe' }];
  const ranges = { r1: { id: 'r1', datacenterId: 'dc1', ranges: ['10.2.0.0/24'], username: 'root', password: 'old' }, r2: { id: 'r2', datacenterId: 'dc1', ranges: ['10.2.1.0/24'], username: 'root', password: 'old' },
    r3: { id: 'r3', datacenterId: 'dc1', ranges: ['10.2.2.0/24'], username: 'root', password: 'old' }, r4: { id: 'r4', datacenterId: 'dc1', ranges: ['10.2.3.0/24'], username: 'root', password: '' } };
  const saved = [];
  const deps = {
    scanRanges: { scanRangesLoadError: () => null, listScanRanges: () => Object.values(ranges).map(({ password: _p, ...x }) => x), getScanRangeRaw: (id) => (ranges[id] ? { ...ranges[id] } : null), saveScanRanges: (b) => { saved.push(b); return { ok: true }; } },
    idrac: { registryLoadError: () => null, loadRegistry: () => structuredClone(devs), isHpeEntry: (s) => s.vendor === 'hpe', makeScanReplaceScope: ({ scanRangeId }) => (s) => s.scanRangeId === scanRangeId },
  };
  const op = await O.createOp({ campaign: '대역 단일', kind: 'idrac', method: 'single', singleScope: 'all', candidates: ['Old#Pass1'], pilotCount: 5 }, { by: 'alice', _targets: { rows: rowsOf(devs.map((d) => `idrac:${d.id}`), { kind: 'idrac', channel: 'idrac' }) } });
  // r1: Dell 두 대 모두 검증(HPE 는 iLO 계정이 따로라 세지 않는다) → 갱신 · r2: 한 대만 → 낡음 · r3: 장비의 계정 이름이 대역 계정과 다르다 → 낡음(그 장비가 검증됐어도)
  for (const k of ['idrac:d1', 'idrac:d2', 'idrac:d3']) await verifyInLedger(op, '대역 단일', k, 'root', NEW);
  await verifyInLedger(op, '대역 단일', 'idrac:d5', 'admin', NEW);
  let r = await C.syncSharedForOp(op.id, { _deps: deps });
  assert.deepEqual(r.scanRanges, { updated: 1, stale: 1, failed: 0 });
  assert.deepEqual(saved, [{ id: 'r1', datacenterId: 'dc1', password: NEW }], '대역 · 엣지 · 계정 이름은 보내지 않는다(바뀌면 저장소가 비밀번호를 버린다)');
  assert.match(C.sharedSyncNote(r), /iDRAC 스캔 대역 계정 — 갱신 1 · 건너뜀 1/); assert.equal(JSON.stringify(r).includes(NEW), false);
  // 저장소가 비밀번호를 버렸다고 답하면 갱신으로 세지 않는다
  saved.length = 0;
  r = await C.syncSharedForOp(op.id, { _deps: { ...deps, scanRanges: { ...deps.scanRanges, saveScanRanges: () => ({ ok: true, droppedSecrets: ['password'] }) } } });
  assert.equal(r.scanRanges.updated, 0); assert.equal(r.scanRanges.failed, 1);
  await R.closeOp(op.id, { cancel: true });
  // 실제 저장소 — 비밀번호만 바뀌고 대역 · 실행 이력은 그대로
  const SR = await import('../src/idrac/scanRanges.js');
  const made = SR.saveScanRanges({ datacenterId: 'dcX', ranges: ['10.9.0.0/30'], username: 'root', password: 'old-scan' });
  assert.equal(made.ok, true);
  const w = SR.saveScanRanges({ id: made.id, datacenterId: 'dcX', password: NEW });
  assert.equal(w.ok, true); assert.equal((w.droppedSecrets || []).length, 0);
  const raw = SR.getScanRangeRaw(made.id);
  assert.equal(raw.password, NEW); assert.equal(raw.username, 'root'); assert.deepEqual(raw.ranges, ['10.9.0.0/30']);
});

test('B11 · B12 닫기 라우트 — 닫을 때(취소 아님 · 처음 닫을 때만) 공통 계정 확인을 돌리고 요약을 응답에 싣는다', async () => {
  resetRun();
  const op = await mkOp('닫기 작전', rowsOf(['x:cl0']));
  let r = await call('post /pwrotate/ops/:id/close', { params: { id: op.id }, body: {} });
  assert.equal(r.code, 200); assert.equal(r.body.ok, true); assert.equal(r.body.sharedSync.ran, true);
  assert.deepEqual(r.body.sharedSync.accounts, { updated: 0, stale: 0, failed: 0 }); assert.equal(r.body.sharedSync.note, '');
  r = await call('post /pwrotate/ops/:id/close', { params: { id: op.id }, body: {} });
  assert.equal(r.body.sharedSync, undefined, '이미 닫힌 회차에는 다시 돌리지 않는다');
  const op2 = await mkOp('취소 작전', rowsOf(['x:cl1']));
  r = await call('post /pwrotate/ops/:id/close', { params: { id: op2.id }, body: { cancel: true } });
  assert.equal(r.body.sharedSync, undefined, '취소는 돌리지 않는다');
});

/* ── B13 ── */
test('B13 판정 함수는 중앙 · 엣지가 같다 — 그 서버만의 저장 비밀번호 · 계정 이름이 같을 때만', () => {
  const inh = (s) => !!s.inherit;
  assert.equal(C.ownEntryCode(null, 'root'), 'not-found');
  assert.equal(C.ownEntryCode({ username: 'admin', password: 'x' }, 'root', { inheritActive: inh }), 'other-account');
  assert.equal(C.ownEntryCode({ password: 'x' }, 'root', { inheritActive: inh, defaultUser: 'root' }), '');
  // v3.141 반증 B-7: 이름의 대소문자는 Windows 만 가리지 않는다(Linux 의 'ROOT' 는 다른 계정이다 — 그 계정의 저장 값을 덮지 않는다)
  assert.equal(C.ownEntryCode({ password: 'x' }, 'ROOT', { inheritActive: inh, defaultUser: 'root' }), 'other-account');
  assert.equal(C.ownEntryCode({ username: 'Administrator', password: 'x' }, 'administrator', { inheritActive: inh, win: true }), '');
  assert.equal(C.ownEntryCode({ username: 'root', password: 'x', credRef: 'a_1' }, 'root', { inheritActive: inh }), 'shared-cred');
  assert.equal(C.ownEntryCode({ username: 'root', keyRef: 'k_1' }, 'root', { inheritActive: inh }), 'ssh-key');
  assert.equal(C.ownEntryCode({ username: 'root', inherit: { key: 'k' } }, 'root', { inheritActive: inh }), 'inherit');
  assert.equal(C.ownEntryCode({ username: 'root', addrOnly: true }, 'root', { inheritActive: inh }), 'addr-only');
  assert.equal(C.ownEntryCode({ username: 'root' }, 'root', { inheritActive: inh }), 'no-password');
  assert.equal(C.ownEntryCode({ username: 'root' }, 'root', { shared: false }), '', 'iDRAC 등록부는 공유 판정이 없다');
  for (const c of ['shared-cred', 'ssh-key', 'inherit', 'addr-only', 'no-password', 'not-found', 'other-account', 'ambiguous']) assert.ok(Sz.CREDSYNC_REASONS[c], c);
  assert.match(C.bmSharedReason({ credRef: 'a_1' }, inh), /공통 계정/); assert.equal(C.bmSharedReason({ password: 'x' }, inh), '');
  // 접속하는 자리 — 등록 줄을 찾을 때의 주소(storeEntry.js hostKey: 스킴 · 경로 · 포트 · 끝 점을 뗀다)와, 같은 자리인가(sameAddr: SSH 와 iDRAC 은 포트까지)
  assert.equal(SE.hostKey(' HTTPS://Idrac-01.Corp:443/redfish '), 'idrac-01.corp'); assert.equal(SE.hostKey('10.0.0.5:22'), '10.0.0.5'); assert.equal(SE.hostKey('fe80::1'), 'fe80::1'); assert.equal(SE.hostKey('[2001:DB8::1]'), '2001:db8::1'); assert.equal(SE.hostKey(' Srv-01.Corp. '), 'srv-01.corp'); assert.equal(SE.hostKey(null), '');
  for (const [p, row, host, port, want] of [['idrac', { host: ' HTTPS://Idrac-01.Corp:443/redfish ' }, 'idrac-01.corp', 0, true], ['idrac', { host: '10.0.0.5' }, '10.0.0.5:8443', 0, false], ['idrac', { host: '10.0.0.5' }, 'http://10.0.0.5', 0, false], ['bm', { host: 'srv-01.corp', port: 22, channel: 'ssh' }, ' Srv-01.Corp. ', undefined, true], ['bm', { host: '10.0.0.5', port: 22, channel: 'ssh' }, '10.0.0.5', 2222, false], ['bm', { host: '[2001:DB8::1]', port: 5986, channel: 'winrm' }, '2001:db8::1', 22, true]]) assert.equal(SE.sameAddr(p, row, { host, port }), want, `${p} ${row.host} ${host}`);
});

test('B13 엣지 — 검증된 계정만 · 그 묶음에서 받은 새 값으로 자기 등록부의 같은 주소 항목을 갱신하고, 요약(수 · 사유 코드)만 돌려준다', async () => {
  const B = await import('../src/bmstor/registry.js');
  const add = (o) => { const r = B.saveBmServer({ mounts: ['/'], ...o }); assert.equal(r.ok, true, r.reason); };
  add({ name: 'own', host: '10.7.0.1', username: 'root', password: 'old-own' });
  add({ name: 'other', host: '10.7.0.2', username: 'svc', password: 'old-svc' });
  add({ name: 'dupA', host: '10.7.0.3', username: 'root', password: 'old-a' });
  add({ name: 'dupB', host: '10.7.0.3', port: 2222, username: 'root', password: 'old-b' });
  const pwOf = (name) => B.listBmServersRaw().find((s) => s.name === name)?.password;
  const targets = [{ key: 'bm:central-1', host: '10.7.0.1', family: 'linux' }, { key: 'x:c2', host: '10.7.0.2', family: 'linux' }, { key: 'bm:c3', host: '10.7.0.3', family: 'linux' }, { key: 'bm:c4', host: '10.7.0.9', family: 'linux' }, { key: 'bm:c5', host: '10.7.0.1', family: 'linux' }];
  const results = [
    { key: 'bm:central-1', state: 'changed', accounts: [{ account: 'root', state: 'changed' }, { account: 'admin', state: 'check' }] },
    { key: 'x:c2', state: 'changed', accounts: [{ account: 'root', state: 'changed' }] },
    { key: 'bm:c3', state: 'changed', accounts: [{ account: 'root', state: 'changed' }] },
    { key: 'bm:c4', state: 'changed', accounts: [{ account: 'root', state: 'changed' }] },
    { key: 'bm:c5', state: 'sent', accounts: [{ account: 'root', state: 'verify-pending' }] },      // 검증되지 않음 — 건드리지 않는다
    { key: 'bm:not-in-batch', state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }, // 묶음에 없던 대상
  ];
  const secrets = { 'bm:central-1': { plan: { root: 'New#Edge-Value1', admin: 'New#Admin' } }, 'x:c2': { plan: { root: 'N2' } }, 'bm:c3': { plan: { root: 'N3' } }, 'bm:c4': { plan: { root: 'N4' } }, 'bm:c5': { plan: { root: 'N5' } }, 'bm:not-in-batch': { plan: { root: 'N6' } } };
  // 꺼져 있으면(중앙이 알리지 않은 묶음) 아무것도 하지 않는다 · 점검 묶음도
  assert.equal(await C.syncEdgeStored({ mode: 'change', targets, results, secrets, enabled: false }), null);
  assert.equal(await C.syncEdgeStored({ mode: 'change', targets, results, secrets }), null);
  assert.equal(await C.syncEdgeStored({ mode: 'precheck', targets, results, secrets, enabled: true }), null);
  assert.equal(pwOf('own'), 'old-own');
  const r = await C.syncEdgeStored({ mode: 'change', targets, results, secrets, enabled: true });
  assert.deepEqual(r, { updated: 1, skipped: 3, failed: 0, reasons: { 'other-account': 1, ambiguous: 1, 'not-found': 1 }, unsaved: [], was: [] });
  assert.equal(pwOf('own'), 'New#Edge-Value1', '중앙과 id 가 달라도 같은 주소의 항목을 갱신한다');
  assert.equal(pwOf('other'), 'old-svc'); assert.equal(pwOf('dupA'), 'old-a'); assert.equal(pwOf('dupB'), 'old-b');
  assert.equal(/New#|N[2-6]/.test(JSON.stringify(r)), false, '요약에 값이 없다');
  // 검증 묶음 — verify 의 값으로 · 값을 받지 못한 계정은 건너뜀(no-value)
  const r2 = await C.syncEdgeStored({ mode: 'verify', targets, enabled: true, results: [{ key: 'bm:central-1', state: 'changed', accounts: [{ account: 'root', state: 'changed' }, { account: 'ops', state: 'changed' }] }], secrets: { 'bm:central-1': { verify: [{ account: 'root', value: 'Verified#Value2' }] } } });
  assert.deepEqual(r2, { updated: 1, skipped: 1, failed: 0, reasons: { 'no-value': 1 }, unsaved: [], was: [] }); assert.equal(pwOf('own'), 'Verified#Value2');
  // 공통 계정 · 키 · 주소만 서버는 엣지에서도 건드리지 않는다(같은 판정 함수)
  const calls = [];
  const r3 = await C.syncEdgeStored({ mode: 'change', targets, results: results.slice(0, 1), secrets, enabled: true, _sync: async (row, account, value, o) => { calls.push({ row, account, o }); return { updated: [], skipped: [{ where: 'bmstor', code: 'shared-cred' }, { where: 'bmstor', code: '모르는-코드' }], failed: [{ where: 'bmstor', code: 'write-failed' }] }; } });
  assert.deepEqual(r3, { updated: 0, skipped: 2, failed: 1, reasons: { 'shared-cred': 1, internal: 1, 'write-failed': 1 }, unsaved: [{ key: 'bm:central-1', account: 'root', code: 'write-failed' }], was: [] });
  assert.deepEqual(calls.map((c) => [c.row.key, c.row.host, c.account, c.o.match]), [['bm:central-1', '10.7.0.1', 'root', 'host']]);
  // 중앙(key 로 찾기)은 예전 그대로 — 등록부에 없는 key 는 메모 없이 지나간다
  assert.deepEqual(await C.syncStored({ key: 'bm:none', host: '10.7.0.99' }, 'root', 'X'), { updated: [], failed: [], skipped: [] });
  assert.equal(pwOf('own'), 'Verified#Value2');
  // 난수 정책 재설계: 저장 자리는 번호가 아니라 주소다 — 번호가 사라졌어도 그 주소로 등록된 항목이 새 값을 가진다(그대로 두면 옛 비밀번호로 계속 접속한다). 엣지 담당 항목은 중앙이 고치지 않는다
  assert.deepEqual(await C.syncStored({ key: 'bm:none', host: '10.7.0.1' }, 'root', 'By#Address-3'), { updated: ['bmstor'], failed: [], skipped: [] }); assert.equal(pwOf('own'), 'By#Address-3');
  assert.deepEqual(await C.syncStored({ key: 'bm:none', host: '10.7.0.1', exec: 'edge:e1' }, 'root', 'X'), { updated: [], failed: [], skipped: [] }); assert.equal(pwOf('own'), 'By#Address-3', '엣지에서 바꾼 서버의 주소는 이 포탈의 등록부와 견주지 않는다');
});

test('B13 엣지 워커 — 중앙이 켜 둔 묶음(args.credSync === true)만 갱신을 돌리고, 요약을 회신에 싣는다. 받은 비밀을 파일 · 로그에 쓰지 않는다', async () => {
  const job = (extra = {}) => ({ id: 'j1', kind: 'change', ttlMs: 60_000, args: { targets: [{ key: 'bm:1', host: '10.7.0.1', family: 'linux', channel: 'ssh' }], ...extra }, secretArgs: { targets: { 'bm:1': { plan: { root: 'New#W-Value1' }, tries: [] } } } });
  const runBatch = async () => [{ key: 'bm:1', state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }];
  const seen = [];
  const sync = async (p) => { seen.push(p); return { updated: 1, skipped: 0, failed: 0, reasons: {} }; };
  let r = await W.runPwRotateJob(job(), { _runBatch: runBatch, _syncEdge: sync });
  assert.equal(r.ok, true); assert.equal(r.credsync, undefined); assert.equal(seen.length, 0, '중앙이 알리지 않으면 등록부를 건드리지 않는다');
  r = await W.runPwRotateJob(job({ credSync: 'yes' }), { _runBatch: runBatch, _syncEdge: sync });
  assert.equal(seen.length, 0, '참(true)일 때만');
  r = await W.runPwRotateJob(job({ credSync: true }), { _runBatch: runBatch, _syncEdge: sync });
  assert.deepEqual(r.credsync, { updated: 1, skipped: 0, failed: 0, reasons: {} }); assert.equal(seen.length, 1);
  assert.equal(seen[0].mode, 'change'); assert.equal(seen[0].enabled, true); assert.equal(seen[0].secrets['bm:1'].plan.root, 'New#W-Value1');
  // 점검 묶음은 돌리지 않는다 · 갱신이 던져도 실행 결과는 회신한다
  r = await W.runPwRotateJob({ ...job({ credSync: true }), kind: 'precheck' }, { _runBatch: runBatch, _syncEdge: sync });
  assert.equal(seen.length, 1); assert.equal(r.credsync, undefined);
  r = await W.runPwRotateJob(job({ credSync: true }), { _runBatch: runBatch, _syncEdge: async () => { throw new Error('boom New#W-Value1'); } });
  assert.equal(r.ok, true); assert.equal(r.results.length, 1); assert.deepEqual(r.credsync, { updated: 0, skipped: 0, failed: 1, reasons: { internal: 1 }, unsaved: r.credsync.unsaved }); assert.ok(r.credsync.unsaved.length >= 1); assert.ok(r.credsync.unsaved.every((x) => x.code === 'internal' && !JSON.stringify(x).includes('New#W-Value1')), '무엇을 못 적었는지는 말하고 값은 싣지 않는다');
  assert.equal(JSON.stringify(r).includes('New#W-Value1'), false, '회신에 값 · 오류 원문이 없다');
  const src = stripComments(fs.readFileSync(path.join(SRC, 'agent/pwrotateWorker.js'), 'utf8'));
  assert.equal(/writeFileSync|appendFileSync|createWriteStream/.test(src), false);
  assert.equal(/console\.(log|warn|error)\([^)]*\b(secret|password|plan|value)\b/.test(src), false);
});

test('B13 중앙 — 엣지가 보낸 갱신 요약은 정제한 것만 쓴다(아는 칸 · 수 · 사유 코드 · 상한). 값 · 문구가 들어올 자리가 없다', async () => {
  assert.equal(Sz.sanitizeEdgeCredSync(null), null); assert.equal(Sz.sanitizeEdgeCredSync([1]), null); assert.equal(Sz.sanitizeEdgeCredSync('x'), null);
  const dirty = { updated: '7', skipped: 3.5, failed: -1, value: 'SECRET', servers: ['srv-1'], reasons: { 'shared-cred': 2, evil: 3, '<script>': 1, 'not-found': 'x', 'ssh-key': 9e12 } };
  const clean = Sz.sanitizeEdgeCredSync(dirty);
  assert.deepEqual(clean, { updated: 0, skipped: 0, failed: 0, reasons: { 'shared-cred': 2, internal: 4, 'ssh-key': 100_000 } });
  assert.deepEqual(Sz.sanitizeEdgeCredSync({ updated: 2, skipped: 1, failed: 0, reasons: ['a'] }), { updated: 2, skipped: 1, failed: 0, reasons: {} });
  assert.match(Sz.credSyncNote({ updated: 2, skipped: 1, failed: 0, reasons: { 'shared-cred': 1 } }), /갱신 2, 건너뜀 1\(공통 계정으로 접속하는 서버 1\)/); assert.equal(Sz.credSyncNote(null), '');
  // 큐 — 회신의 원문은 버리고 정제된 요약만 부른 쪽에 준다
  E._resetForTest();
  const p = E.enqueueEdgeJob('edge-a', 'change', { targets: [{ key: 'bm:1' }] }, { targets: {} });
  const g = E.takeEdgeJobs('edge-a');
  E.completeEdgeJob(g[0].id, 'edge-a', { ok: true, results: [], credsync: dirty });
  const got = await p;
  assert.deepEqual(got.result.credsync, clean); assert.equal(JSON.stringify(got).includes('SECRET'), false); assert.equal(JSON.stringify(got).includes('srv-1'), false);
  const view = E.edgeCredSyncView();
  assert.equal(view.length, 1); assert.equal(view[0].agent, 'edge-a'); assert.equal(view[0].kind, 'change'); assert.deepEqual(view[0].reasons, clean.reasons);
  // 요약이 없거나 모양이 아니면 칸 자체가 없다
  const p2 = E.enqueueEdgeJob('edge-a', 'verify', { targets: [{ key: 'bm:1' }] }, { targets: {} });
  const g2 = E.takeEdgeJobs('edge-a');
  E.completeEdgeJob(g2[0].id, 'edge-a', { ok: true, results: [], credsync: 'SECRET' });
  assert.deepEqual(await p2, { ok: true, result: { ok: true, results: [] } });
  E._resetForTest();
  assert.equal(E.edgeCredSyncView().length, 0);
});

/* ── 소스 스윕 ── */
test('소스 규칙 — 새 라우트도 게이트 · 금지 패턴 없음(existsSync · 펼쳐 넣기 · 직접 봉인 · 직접 쓰기)', () => {
  const rt = stripComments(fs.readFileSync(path.join(SRC, 'routes/admin/pwrotate.js'), 'utf8'));
  const all = (rt.match(/adminRouter\.(get|post|put|delete)\(/g) || []).length;
  const gated = [...rt.matchAll(/adminRouter\.(get|post|put|delete)\('([^']+)', \.\.\.(gateOtp|gate),/g)];
  assert.equal(gated.length, all);
  for (const p of ['/pwrotate/settings/approve', '/pwrotate/settings/approval-cancel', '/pwrotate/ledger/rederive']) assert.equal(gated.find((m) => m[2] === p)?.[3], 'gateOtp', p);
  for (const f of ['pwrotate/settings.js', 'pwrotate/policy.js', 'pwrotate/ad.js', 'pwrotate/credsync.js', 'pwrotate/edgeOps.js', 'pwrotate/sanitize.js', 'pwrotate/views.js', 'agent/pwrotateWorker.js', 'routes/admin/pwrotate.js']) {
    const src = stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
    assert.equal(/existsSync/.test(src), false, `${f}: existsSync`);
    assert.equal(/\.push\(\.\.\./.test(src), false, `${f}: push(...arr)`);
    assert.equal(/\bsealSecret\b|sealSecretsDeep/.test(src), false, `${f}: 직접 봉인`);
    assert.equal(/fs\.writeFileSync\(/.test(src), false, `${f}: 직접 쓰기`);
  }
  const doc = fs.readFileSync(path.join(SRC, '..', '..', 'docs', 'API.md'), 'utf8');
  for (const p of ['/pwrotate/settings/approve', '/pwrotate/ledger/rederive']) assert.ok(doc.includes(p), `API 문서에 ${p}`);
});

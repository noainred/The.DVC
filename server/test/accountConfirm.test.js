/**
 * 공통 계정의 거부 하나 — ‘다른 서버 한 대로 한 번 더 확인한 뒤에 전체를 멈춤’(2026-12-23 사용자 결정 · sshaccess/accountTrust.js).
 * 거부를 보면 **그 자리에서** 최근에 로그인된 서버 한 대에 붙어 본다. 실제 등록부 · 공통 계정 저장소 · 정지 기록 · 탐침 문 · 두 진입(폴러 · 사람이 누른 확인) · 실제 ssh2 가짜 sshd(보낸 비밀번호를 센다) · 실제 api 라우터.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'accconf-'));
Object.assign(process.env, { CONFIG_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'live', SETTINGS_OWNERS: 'own', SSRF_ALLOW_LOOPBACK: 'true', SSH_HOSTKEY_POLICY: 'observe' });
delete process.env.CENTRAL_URL;
after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const { generateSecret, generateToken } = await import('../src/auth/totp.js');
const TOTP = generateSecret();
fs.writeFileSync(path.join(DIR, 'users.json'), JSON.stringify({ users: [{ username: 'own', role: 'admin', totpEnabled: true, totpSecret: TOTP }, { username: 'adm', role: 'admin' }] }));
(await import('../src/security/secretVault.js')).saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const G = await import('../src/sshaccess/accountGate.js'); const T = await import('../src/sshaccess/accountTrust.js'); const LM = await import('../src/sshaccess/loginMark.js'); const ST = await import('../src/sshaccess/state.js'); const SVC = await import('../src/sshaccess/service.js');
const { noteCredOutcome } = await import('../src/sshaccess/outcome.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const BM = await import('../src/bmstor/registry.js');
const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { store } = await import('../src/store.js');
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }] };

const PW = 'Shared#Common-1'; const T0 = Math.floor(Date.now() / 3_600_000) * 3_600_000; let now = T0; const MIN = 60_000; const HOUR = 60 * MIN;
let seq = 0; let hostN = 0;
const raw = (id) => BM.listBmServersRaw().find((s) => s.id === id); const addrOf = (s) => addrKey(s.host, s.port, s.username); const nameOf = (id) => raw(id).name;
const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const tick = () => new Promise((r) => setImmediate(r));
const gate = () => { let open; const until = new Promise((r) => { open = r; }); return { until, open }; };
/**
 * 시험 하나의 무대 — 공통 계정 하나와 그 계정을 쓰는 서버 n대. now 를 T0 로 되돌리고 문을 비운다.
 *   sent = 수집이 비밀번호를 보낸 서버 · asked = 확인하러 간 서버(순서대로). 서버의 답은 pw(지금 비밀번호)가 정하고, answer 에 적어 두면 그 답이다. real — 확인도 진짜 SSH 로.
 */
function stage(n, { host = null, over = {}, real = false, maint = null } = {}) {
  now = T0; seq += 1; const pw = new Map(); const sent = []; const asked = []; const answer = new Map();
  const a = KS.saveAccount({ name: `acc-${seq}`, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: PW, features: ['bm-usage', 'bm-storage'], ...over }, { by: 'own' }); assert.equal(a.ok, true, JSON.stringify(a));
  const good = (id) => pw.get(id) === KS.accountById(a.account.id).password;
  G._resetAccountGateForTest({ now: () => now, maint, ...(real ? {} : { ask: async (id) => { asked.push(id); const x = answer.get(id); if (x) return typeof x === 'function' ? x() : x; await tick(); return good(id) ? { ok: true } : { ok: false, kind: 'auth-rejected' }; } }) });
  const ids = Array.from({ length: n }, (_, i) => { hostN += 1; const at = host?.(i) || { host: `10.9.${Math.floor(hostN / 200)}.${(hostN % 200) + 1}`, port: 22 };
    const r = BM.saveBmServer({ name: `t${seq}-${i}`, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', ...at }); assert.equal(r.ok, true, JSON.stringify(r)); const id = r.server?.id || BM.listBmServersRaw().at(-1).id;
    assert.equal(BM.setBmServerCredRef(id, a.account.id, { expectAddr: addrOf(raw(id)) }).ok, true); pw.set(id, PW); return id; });
  const ver = () => String(KS.accountSecretVersion(KS.accountById(a.account.id)));
  const resolved = (id, feature = 'bm-storage') => REFS.withResolvedAuth([raw(id)], { feature })[0];
  /** 폴러처럼 — 자격을 해석하고 문을 지난다. result = 정해 둔 결과 · ms · until = 걸리는 시간 · srv = 주기 시작 때 해석해 둔 자격. */
  const go = (id, { result = null, ms = 0, until = null, srv = null, freshMs, manual } = {}) => { const s = srv || resolved(id); if (s.authErrorCode) return Promise.resolve({ ok: false, gated: s.authErrorCode, resolve: true });
    return G.gateAccountLogin(s, async () => { sent.push(id); const fine = pw.get(id) === s.password; if (ms) await wait(ms); if (until) await until; return result || (fine ? { ok: true } : { ok: false, authFailed: true }); },
      { feature: 'bm-storage', rejected: (r) => r?.authFailed === true, stopped: (code) => ({ ok: false, gated: code }), ...(freshMs ? { freshMs } : {}), ...(manual ? { manual } : {}) }); };
  const wrong = () => [...sent, ...asked].filter((id) => !good(id)).length;
  const all = async () => { for (const id of ids) assert.equal((await go(id)).ok, true); sent.length = 0; };
  return { acc: a.account.id, ids, pw, sent, asked, answer, ver, resolved, go, all, wrong, stop: () => ST.accountStopFor(a.account.id, ver()), here: (id) => ST.accountRefusedAt(a.account.id, ver(), raw(id)),
    listed: () => ST.listAccountRefused(a.account.id, ver()).map((x) => x.sid).sort(), hand: (id, r) => noteCredOutcome(REFS.withResolvedAuth([raw(id)], { feature: 'conn-test', ignoreRefused: true })[0], { feature: 'conn-test', trigger: 'manual', started: T.loginStart(), ...r }), view: () => SVC.buildView() };
}
const last = (kind) => ST.listEvents().find((e) => e.kind === kind);

/* ── 탐침 문 ─────────────────────────────────────────────────── */
/** 가짜 sshd — 비밀번호 로그인만. pw 를 바꾸면 그 서버의 비밀번호가 바뀐다. */
const ssh2 = (await import('ssh2')).default;
const hostKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
async function sshd() {
  const box = { pw: PW, seen: 0, wrong: 0, down: false, hold: null }; const socks = new Set();
  const srv = new ssh2.Server({ hostKeys: [hostKey] }, (c) => { c.on('authentication', (x) => { if (box.none) return x.accept(); if (x.method !== 'password') { const no = () => x.reject(['password']); return box.slowHello ? void setTimeout(no, box.slowHello) : no(); } box.seen += 1; if (box.drop) return socks.forEach((k) => k.destroy()); const ok = x.password === box.pw; if (!ok) box.wrong += 1; const answer = () => (ok ? x.accept() : x.reject(['password'])); return box.hold ? box.hold.until.then(answer) : answer(); });
    c.on('ready', () => c.on('session', (acc) => acc().on('exec', (a, no) => { box.onExec?.(); if (box.mute) return no(); const s = a(); s.write(box.out || 'ok\n'); s.exit(0); s.end(); }))); c.on('error', () => {}); });
  srv.on('connection', (s) => { if (box.down) return s.destroy(); socks.add(s); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); after(() => { srv.close(); }); return Object.assign(box, { host: '127.0.0.1', port: srv.address().port });
}
const BOX = await Promise.all(Array.from({ length: 4 }, sshd)); const boxStage = (n = 4, over) => { for (const b of BOX) Object.assign(b, { pw: PW, seen: 0, wrong: 0, down: false, hold: null, mute: false, drop: false, slowHello: 0, onExec: null, none: false, out: '' }); return stage(n, { host: (i) => ({ host: BOX[i].host, port: BOX[i].port }), over, real: true }); };
const wrongAll = () => BOX.reduce((n, b) => n + b.wrong, 0);
const { loginTimeoutMs, maintNow } = await import('../src/sshaccess/loginOnce.js');

test('한 서버만 비밀번호가 바뀌었다 — 통하던 서버 한 대로 바로 확인하고 그 서버만 멈춘다 · 나머지는 그대로 수집 · 그 서버에는 다시 보내지 않는다', async () => {
  const s = stage(4); const [a, b, , d] = s.ids; await s.all(); now += 5 * MIN; s.pw.set(b, 'Rotated#Outside-1');
  const held = s.resolved(b); const r = await Promise.all(s.ids.map((id) => s.go(id)));
  assert.deepEqual(r.map((x) => !!x.ok), [true, false, true, true]); assert.equal(s.stop(), null); assert.ok(s.here(b)?.at > 0); assert.equal(s.asked.length, 1, '확인은 한 번');
  assert.equal((await s.go(b)).gated, 'account-refused-here'); assert.equal((await s.go(b, { srv: held })).gated, 'account-refused-here', '해석해 둔 자격으로도 보내지 않는다');
  for (let i = 0; i < 5; i += 1) { now += 10 * MIN; for (const id of s.ids) await s.go(id); }
  assert.equal(s.wrong(), 1, '틀린 비밀번호는 그 서버에 한 번뿐'); assert.equal(s.asked.length, 1); assert.equal(s.stop(), null);
  const e = REFS.resolveOsAuth(raw(b), { feature: 'bm-usage' }); assert.equal(e.code, 'account-refused-here'); assert.ok(!/[`]/.test(e.error)); assert.equal(REFS.resolveOsAuth(raw(a), { feature: 'bm-usage' }).ok, true);
  assert.match(last('account-refused').detail, new RegExp(`${nameOf(b)} 에서 로그인 거부 .*${nameOf(s.asked[0])} 에서는 로그인돼 계정은 멈추지 않음`)); assert.ok(d);
});

test('공통 비밀번호가 정말 틀렸다 — 확인하러 간 서버도 거부해 계정을 멈춘다(보낸 수 2) · 정지 기록에 두 서버가 남고 거부 기록은 없다', async () => {
  const s = stage(6); await s.all(); now += 5 * MIN; for (const id of s.ids) s.pw.set(id, 'Changed#Everywhere-1');
  for (const id of s.ids) await s.go(id);
  assert.equal(s.wrong(), 2, `보낸 수 ${s.wrong()}`); assert.deepEqual([s.sent, s.asked], [[s.ids[0]], [s.ids[5]]], '가장 최근에 통한 서버로'); const st = s.stop(); assert.equal(st.first, nameOf(s.ids[0])); assert.equal(st.server, nameOf(s.ids[5])); assert.deepEqual(s.listed(), []);
  assert.match(last('account-stopped').detail, /다시 확인했으나 또 거부/); for (let i = 0; i < 3; i += 1) { now += HOUR; for (const id of s.ids) assert.equal((await s.go(id)).gated, 'account-stopped'); } assert.equal(s.wrong(), 2);
  // 동시에 — 탐침이 하나라 역시 두 번
  const p = stage(12); await p.all(); now += 5 * MIN; for (const id of p.ids) p.pw.set(id, 'x'); await Promise.all(p.ids.map((id) => p.go(id, { ms: 3 }))); assert.equal(p.wrong(), 2); assert.ok(p.stop());
  // 비밀번호를 고치지 않고 풀었다 — 거부한 두 서버를 뺀 나머지로 다시 확인한다
  assert.equal(ST.clearAccountStop(p.acc, { by: 'own' }).ok, true); p.sent.length = 0; p.asked.length = 0; for (const id of p.ids) await p.go(id); assert.equal(p.wrong(), 2); assert.ok(p.stop());
});

test('확인할 서버가 없으면 첫 거부에서 바로 멈춘다 — 새 비밀번호 · 재시작 직후 · 24시간 넘게 통한 적 없음 · 통하던 서버가 지워짐 · 꺼짐 · 자기 비밀번호 · 다른 계정 · 엣지 · 키로 바꿈 · 등록부를 못 읽음', async () => {
  const s = stage(3); s.pw.set(s.ids[0], 'x'); await s.go(s.ids[0]); assert.ok(s.stop()); assert.equal(s.stop().first, undefined); assert.equal(s.here(s.ids[0]), null); assert.match(last('account-stopped').detail, /최근에 로그인된 다른 서버가 없어 확인하지 못함/);
  const old = stage(2); await old.go(old.ids[1]); now += 24 * HOUR; old.pw.set(old.ids[0], 'x'); await old.go(old.ids[0]); assert.ok(old.stop());
  const near = stage(2); await near.go(near.ids[1]); now += 24 * HOUR - 1; near.pw.set(near.ids[0], 'x'); await near.go(near.ids[0]); assert.equal(near.stop(), null, '24시간 안이면 확인한다');
  const back = stage(2); await back.go(back.ids[1]); now -= HOUR; back.pw.set(back.ids[0], 'x'); await back.go(back.ids[0]); assert.ok(back.stop(), '시계가 뒤로 갔으면 모름');
  const only = stage(1); await only.go(only.ids[0]); now += 5 * MIN; only.pw.set(only.ids[0], 'x'); await only.go(only.ids[0]); assert.ok(only.stop(), '거부한 그 서버의 옛 성공은 근거가 아니다');
  const gone = async (what) => { const g = stage(2); await g.go(g.ids[1]); what(g.ids[1], g); g.pw.set(g.ids[0], 'x'); now += 5 * MIN; await g.go(g.ids[0]); assert.ok(g.stop(), what.name); assert.equal(g.asked.length, 0, what.name); };
  await gone(function 지움(id) { BM.removeBmServer(id); });
  await gone(function 꺼짐(id) { assert.equal(BM.saveBmServer({ ...raw(id), password: '', enabled: false }).ok, true); assert.equal(raw(id).enabled, false); });
  await gone(function 자기비밀번호(id, g) { assert.equal(BM.putBmServerSplits([{ sid: id, acct: g.acc, login: 'monitor', password: 'Own#Pw-12345', expectAddr: addrOf(raw(id)) }], { by: 'rotate' }).ok, true); });
  await gone(function 바꾸는중(id, g) { assert.equal(BM.putBmServerSplits([{ sid: id, acct: g.acc, login: 'monitor', password: PW, expectAddr: addrOf(raw(id)) }], { by: 'rotate' }).ok, true); });
  await gone(function 다른계정(id, g) { const o = KS.saveAccount({ name: `other-${g.acc}`, kind: 'os', corp: 'vcA', os: 'linux', username: 'other', password: 'Other#Acc-1' }, { by: 'own' }); assert.equal(o.ok, true); assert.equal(BM.setBmServerCredRef(id, o.account.id, { expectAddr: addrOf(raw(id)) }).ok, true); });
  await gone(function 엣지(id) { assert.equal(BM.saveBmServer({ ...raw(id), password: '', agent: 'edge-a' }).ok, true); assert.equal(raw(id).agent, 'edge-a'); });
});

test('확인하러 간 서버의 다른 답 — 닿지 않으면 다음 서버로(세 대까지) · 보낸 뒤 판정을 못 받으면 멈춘다 · 로그인된 뒤의 실패는 통한 것이다 · 앞서 판정을 못 받은 것이 둘이면 확인하지 않고 멈춘다', async () => {
  const s = stage(5); await s.all(); now += 5 * MIN; s.pw.set(s.ids[0], 'x'); s.answer.set(s.ids[4], { ok: false, kind: 'connect' }); s.answer.set(s.ids[3], () => { throw new Error('깨진 답'); }); await s.go(s.ids[0]);
  assert.deepEqual(s.asked, [s.ids[4], s.ids[3], s.ids[2]]); assert.equal(s.stop(), null); assert.ok(s.here(s.ids[0]));
  const far = stage(6); await far.all(); now += 5 * MIN; far.pw.set(far.ids[0], 'x'); for (const id of far.ids.slice(1)) far.answer.set(id, { ok: false, kind: 'connect' }); await far.go(far.ids[0]); assert.equal(far.asked.length, T.CONFIRM_TRIES); assert.ok(far.stop()); assert.equal(far.stop().first, undefined); assert.match(last('account-stopped').detail, /확인할 서버에 닿지 못함/);
  const t = stage(4); await t.all(); now += 5 * MIN; t.pw.set(t.ids[0], 'x'); t.answer.set(t.ids[3], { ok: false, kind: 'connect', passwordSent: true }); await t.go(t.ids[0]); assert.equal(t.asked.length, 1, '거부였을 수 있다 — 다음 서버로 넘어가지 않는다'); assert.equal(t.stop().cause, 'timeout'); assert.equal(t.stop().first, nameOf(t.ids[0])); assert.equal(t.stop().server, nameOf(t.ids[3]));
  const l = stage(3); await l.all(); now += 5 * MIN; l.pw.set(l.ids[0], 'x'); l.answer.set(l.ids[2], { ok: false, kind: 'connect', loggedIn: true }); await l.go(l.ids[0]); assert.equal(l.stop(), null); assert.ok(l.here(l.ids[0]));
  const u = stage(4); await u.all(); now += 5 * MIN; await u.go(u.ids[1], { result: { ok: false, passwordSent: true, timedOut: true } }); assert.equal(u.stop(), null); await u.go(u.ids[2], { result: { ok: false, passwordSent: true } }); u.pw.set(u.ids[0], 'x'); await u.go(u.ids[0]); assert.ok(u.stop(), '판정 못 받은 둘 + 거부 하나 = 세 번'); assert.equal(u.asked.length, 0);
  // 판정을 못 받은 서버로는 확인하러 가지 않는다
  const v = stage(3); await v.all(); now += 5 * MIN; await v.go(v.ids[2], { result: { ok: false, passwordSent: true, timedOut: true } }); await v.go(v.ids[1]); v.pw.set(v.ids[0], 'x'); await v.go(v.ids[0]); assert.deepEqual(v.asked, [v.ids[1]]); assert.equal(v.stop(), null);
});

test('확인하는 동안 — 그 계정으로 가는 접속은 기다렸다가 결과를 보고 움직인다 · 다른 계정은 막지 않는다', async () => {
  const s = stage(5); const [bad, n1, n2, n3, ok1] = s.ids; await s.all(); now += 5 * MIN; s.pw.set(bad, 'x'); const x = gate(); s.answer.set(ok1, async () => { await x.until; return { ok: true }; });
  const p = s.go(bad); await wait(5); assert.deepEqual(s.asked, [ok1]); const rest = [n1, n2, n3].map((id) => s.go(id)); await wait(5); assert.deepEqual(s.sent, [bad], '아직 보내지 않는다'); assert.equal(s.here(bad), null, '확인 전에는 적지 않는다');
  x.open(); assert.equal((await p).authFailed, true); assert.deepEqual((await Promise.all(rest)).map((r) => r.ok), [true, true, true]); assert.ok(s.here(bad));
  const t = stage(4); await t.all(); now += 5 * MIN; for (const id of t.ids) t.pw.set(id, 'x'); const y = gate(); t.answer.set(t.ids[3], async () => { await y.until; return { ok: false, kind: 'auth-rejected' }; }); const q = t.go(t.ids[0]); await wait(5); const r1 = t.go(t.ids[1]); y.open(); await q; assert.equal((await r1).gated, 'account-stopped'); assert.deepEqual(t.sent, [t.ids[0]]);
});

test('이미 나가 있던 동시 접속의 거부 — 한 번의 확인이 모두에게 답한다 · 확인한 서버의 옛 거부는 적지 않는다 · 확인이 끝난 뒤에 온 거부는 다시 묻는다', async () => {
  const s = stage(6); await s.all(); for (const id of s.ids.slice(0, 3)) s.pw.set(id, 'x'); const x = gate(); s.answer.set(s.ids[5], async () => { await x.until; return { ok: true }; });
  const all = s.ids.slice(0, 3).map((id, i) => s.go(id, { ms: 2 + i * 5 })); await wait(30); assert.equal(s.asked.length, 1); x.open(); await Promise.all(all); assert.equal(s.stop(), null); assert.deepEqual(s.listed(), s.ids.slice(0, 3).sort()); assert.equal(s.wrong(), 3); assert.match(last('account-refused').detail, new RegExp(`${nameOf(s.ids[0])} · ${nameOf(s.ids[1])} · ${nameOf(s.ids[2])} 에서`));
  // 확인하러 간 그 서버도 먼저 나가 있던 접속이 거부당했다 — 지금 통하는 것이 답이다
  const o = stage(3); await o.all(); o.pw.set(o.ids[0], 'x'); const y = gate(); o.answer.set(o.ids[2], async () => { await y.until; return { ok: true }; }); const l = gate(); const late = o.go(o.ids[2], { until: l.until, result: { ok: false, authFailed: true } }); await tick(); const p = o.go(o.ids[0]); await wait(5); l.open(); await tick(); y.open(); await Promise.all([late, p]); assert.deepEqual(o.listed(), [o.ids[0]]); assert.equal(o.stop(), null);
  // 확인이 끝난 뒤에 돌아온 거부 — 그것도 확인한다(정말 틀렸으면 이때 멈춘다)
  const z = stage(4); await z.all(); z.pw.set(z.ids[0], 'x'); const m = gate(); const slow = z.go(z.ids[1], { until: m.until, result: { ok: false, authFailed: true } }); await tick(); await z.go(z.ids[0]); assert.equal(z.asked.length, 1); m.open(); await slow; assert.equal(z.asked.length, 2); assert.deepEqual(z.listed(), z.ids.slice(0, 2).sort()); assert.equal(z.stop(), null);
  // 나가 있던 접속이 모두 거부되어 확인할 서버가 남지 않으면 멈춘다
  const e = stage(3); await e.all(); for (const id of e.ids) e.pw.set(id, 'x'); await Promise.all(e.ids.map((id) => e.go(id))); assert.ok(e.stop()); assert.ok(e.wrong() <= 4, String(e.wrong())); assert.deepEqual(e.listed(), []);
});

test('늦게 온 성공 — 그 서버의 거부보다 먼저 시작했으면 기록을 지우지도 근거가 되지도 않는다 · 정지보다 먼저 시작했으면 동시 수집을 열지 않는다', async () => {
  const s = stage(4); const [a, b, c, d] = s.ids; await s.all(); const x = gate(); const slow = s.go(b, { until: x.until }); await tick(); s.pw.set(b, 'x'); await s.hand(b, { rejected: true }); assert.ok(s.here(b)); assert.equal(s.asked.length, 1);
  x.open(); assert.equal((await slow).ok, true); assert.ok(s.here(b), '거부하기 전에 나갔던 로그인이다'); s.asked.length = 0; s.pw.set(c, 'x'); await s.hand(c, { rejected: true }); assert.ok(!s.asked.includes(b)); assert.equal(s.stop(), null); assert.ok(a && d);
  const t = stage(5); await t.all(); const y = gate(); const old = t.go(t.ids[4], { until: y.until }); await tick(); for (const id of t.ids) t.pw.set(id, 'x'); await t.hand(t.ids[0], { rejected: true }); assert.ok(t.stop()); y.open(); await old; ST.clearAccountStop(t.acc, { by: 'own' }); t.sent.length = 0; t.asked.length = 0;
  await Promise.all(t.ids.slice(1, 4).map((id) => t.go(id, { ms: 5 }))); assert.equal(t.sent.length, 1, '탐침 하나부터'); assert.ok(t.stop());
  // 판정을 못 받은 로그인보다 먼저 나갔던 성공은 그 수를 지우지 않는다
  const u = stage(5); await u.all(); const z = gate(); const early = u.go(u.ids[1], { until: z.until }); await tick(); for (const i of [2, 4]) await u.go(u.ids[i], { result: { ok: false, passwordSent: true } }); z.open(); await early; u.pw.set(u.ids[3], 'x'); await u.go(u.ids[3]); assert.ok(u.stop()); assert.equal(u.asked.length, 0);
});

test('비밀번호를 새로 넣었다 — 옛 비밀번호는 더 보내지 않고, 늦게 온 옛 거부는 새 판의 기록 · 정지를 건드리지 않는다 · 서버의 주소가 바뀌어도 기록은 듣지 않는다 · 재시작해도 기록은 남는다', async () => {
  const s = stage(5); const [a, b, c, d, e] = s.ids; await s.all(); now += 5 * MIN; s.pw.set(b, 'x'); await s.go(b);
  G._resetAccountGateForTest({ now: () => now }); ST._resetSshAccessStateForTest(); s.sent.length = 0; assert.equal((await s.go(b)).gated, 'account-refused-here'); assert.equal(s.sent.length, 0, '다시 시작해도 보내지 않는다'); assert.equal((await s.go(c)).ok, true);
  assert.equal(BM.saveBmServer({ ...raw(b), host: '10.9.250.9', password: '' }).ok, true); assert.equal(s.here(b), null, '다른 주소');
  const heldA = s.resolved(a); const heldD = s.resolved(d); const x = gate(); const late = s.go(d, { srv: heldD, until: x.until, result: { ok: false, authFailed: true } }); await tick();
  await wait(5); const v0 = s.ver(); assert.equal(KS.saveAccount({ id: s.acc, password: 'New#Common-2' }, { by: 'own' }).ok, true); assert.notEqual(s.ver(), v0); s.sent.length = 0; assert.equal((await s.go(a, { srv: heldA })).gated, 'account-moved'); assert.equal(s.sent.length, 0);
  G._resetAccountGateForTest({ now: () => now, ask: async () => ({ ok: true }) }); s.pw.set(c, 'New#Common-2'); assert.equal((await s.go(c)).ok, true); await s.go(e); assert.ok(s.here(e)); x.open(); await late; assert.ok(s.here(e), '새 판의 기록은 그대로'); assert.equal(s.here(d), null); assert.equal(s.stop(), null); assert.equal(ST.accountStopFor(s.acc)?.version, undefined);
  // 확인하는 사이 비밀번호를 새로 넣었다 — 그 답은 옛 비밀번호의 것이다
  const t = stage(3); await t.all(); now += 5 * MIN; t.pw.set(t.ids[0], 'x'); t.answer.set(t.ids[2], async () => { await wait(3); assert.equal(KS.saveAccount({ id: t.acc, password: 'New#Common-3' }, { by: 'own' }).ok, true); return { ok: false, kind: 'auth-rejected' }; }); await t.go(t.ids[0]); assert.equal(ST.accountStopFor(t.acc), null); assert.deepEqual(t.listed(), []);
});

test('적지 못하면 멈춘다 — 거부한 서버를 기록할 수 없으면 다음 주기에 같은 비밀번호가 다시 나간다(메모리 정지)', async () => {
  const s = stage(3); await s.all(); now += 5 * MIN; s.pw.set(s.ids[0], 'x');
  const F = path.join(DIR, 'ssh-access-state.json'); const mv = fs.renameSync; fs.renameSync = (x, y) => { if (y === F) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(x, y); };
  try { await s.go(s.ids[0]); for (const id of s.ids) assert.equal((await s.go(id)).gated, 'account-stopped'); assert.equal((await s.hand(s.ids[1], { rejected: true })).accountStopped, true); } finally { fs.renameSync = mv; } assert.equal(s.sent.length, 1); assert.equal(s.asked.length, 1);
});

test('집중 모니터링의 성공도 근거가 된다', async () => {
  const s = stage(4); for (const id of s.ids) await s.go(id, { freshMs: G.FOCUS_FRESH_MS }); s.pw.set(s.ids[0], 'x'); await s.go(s.ids[0]); assert.equal(s.stop(), null); assert.deepEqual(s.listed(), [s.ids[0]]);
});

/* ── 사람이 누른 로그인(문을 지나지 않는다) ─────────────────────── */
test('사람이 누른 로그인 — 거부하면 바로 확인하고 결과를 말한다 · 이미 멈춘 서버를 다시 눌러도 또 묻지 않는다 · 통하면 풀린다 · 번호가 없는 성공은 근거가 아니다 · 문을 지난 결과는 사용 기록만', async () => {
  const { noteCredUse, outcomeText } = await import('../src/sshaccess/outcome.js'); const s = stage(4); const [a, b, c, d] = s.ids; await s.all(); s.pw.set(b, 'x');
  const r = await s.hand(b, { rejected: true }); assert.deepEqual(r, { recorded: true, refusedHere: true, by: nameOf(d) }); assert.match(outcomeText(r), /이 서버만 멈췄습니다/); assert.equal(s.stop(), null);
  // 다시 눌러 또 거부 — 그 서버의 일로 이미 적혀 있다(계정을 멈추지도, 다시 확인하지도 않는다). 기록을 지우고(다시 시도) 눌러도 계정은 멈추지 않는다
  assert.deepEqual(await s.hand(b, { rejected: true }), { recorded: true, refusedHere: true, by: '' }); assert.equal(s.asked.length, 1); assert.equal(SVC.retryRefused({ accountId: s.acc, by: 'own' }).cleared, 1); assert.equal((await s.hand(b, { rejected: true })).refusedHere, true); assert.equal(s.asked.length, 2); assert.equal(s.stop(), null);
  assert.equal((await s.hand(b, { ok: true, started: undefined })).counted, false); assert.ok(s.here(b), '번호가 없는 성공'); const g = await s.hand(b, { ok: true }); assert.deepEqual([g.counted, g.latest], [true, true]); assert.equal(s.here(b), null, '통하면 지운다');
  // 확인할 서버가 없으면 기다리지 않아도 정지가 서 있다
  const n = stage(2); const p = n.hand(n.ids[0], { rejected: true }); assert.ok(n.stop(), '첫 await 전에'); assert.equal((await p).accountStopped, true); assert.match(outcomeText(await p), /모두 멈췄습니다/); assert.equal(outcomeText({}), ''); assert.equal(outcomeText(null), '');
  // 문을 지난 결과(주기 끝의 기록) — 그 사이 사람이 푼 정지를 되살리지 않는다
  ST.clearAccountStop(n.acc, { by: 'own' }); assert.deepEqual(noteCredUse(n.resolved(n.ids[1]), { rejected: true, feature: 'bm-storage' }), { recorded: true }); assert.equal(n.stop(), null); assert.deepEqual(await n.hand(n.ids[1], { rejected: true, moved: true }), { recorded: true }); assert.equal(n.stop(), null);
  assert.deepEqual(await noteCredOutcome({ ...n.resolved(n.ids[1]), credVersion: null }, { rejected: true }), { recorded: true }); assert.equal(n.stop(), null); assert.ok(a && c);
});

test('물리 서버 수집(실제 폴러 · 실제 SSH) — 한 서버만 바뀌면 그 서버에 한 번, 모두 바뀌면 두 번', async () => {
  const P = await import('../src/bmstor/poller.js'); const wipe = () => { for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id); }; wipe();
  const s = boxStage(4); G._resetAccountGateForTest(); await P.bmCollectNow('manual'); assert.ok(BOX.every((b) => b.seen === 1 && b.wrong === 0), JSON.stringify(BOX.map((b) => [b.seen, b.wrong])));
  BOX[2].pw = 'Rotated#Out-1'; await P.bmCollectNow('manual'); await P.bmCollectNow('manual'); assert.equal(BOX[2].wrong, 1); assert.equal(wrongAll(), 1); assert.equal(s.stop(), null); assert.ok(s.here(s.ids[2])); assert.equal(BOX.reduce((n, b) => n + b.seen, 0), 12, '4 + (4 + 확인 1) + 3'); assert.ok([0, 1, 3].every((i) => BOX[i].seen >= 3));
  G._resetAccountGateForTest({ now: () => now }); now = Date.now(); assert.equal(SVC.retryRefused({ accountId: s.acc }).cleared, 1); BOX[2].pw = PW; await P.bmCollectNow('manual'); const w0 = wrongAll(); now += 5 * MIN; for (const b of BOX) b.pw = 'Changed#All-1'; await P.bmCollectNow('manual'); await P.bmCollectNow('manual'); assert.ok(s.stop()); assert.equal(wrongAll() - w0, 2); wipe();
});

test('확인 로그인은 등록부의 주소에 지금 저장된 공통 비밀번호로 한 번(실제 SSH) — 닿지 않는 서버 · 호스트키를 모르는 서버에는 비밀번호가 나가지 않는다 · 사용 기록에 남는다', async () => {
  const { askable, confirmLogin } = await import('../src/sshaccess/loginOnce.js'); const { keyUsageView } = await import('../src/sshaccess/usage.js'); const s = boxStage(4); const [a, b, c, d] = s.ids; for (const id of s.ids) await s.go(id);
  assert.equal(askable(a, s.acc, s.ver()).server.id, a); assert.equal(askable(a, s.acc, 'x'), null); assert.equal(askable(a, s.acc, s.ver(), 'winrm'), null, '그 통로로 붙는 서버가 아니다'); assert.equal((await confirmLogin(a, s.acc, 'x')).kind, 'not-askable'); assert.equal(BOX[0].seen, 0);
  const seen = BOX.map((x) => x.seen); BOX[3].down = true; const r = await s.hand(a, { rejected: true }); assert.equal(r.refusedHere, true, JSON.stringify(r)); assert.equal(r.by, nameOf(c)); assert.equal(BOX[2].seen, seen[2] + 1); assert.equal(BOX[1].seen, seen[1]); BOX[3].down = false; assert.ok(b && d);
  assert.ok(JSON.stringify(keyUsageView()).includes('confirm'));
});

test('서버 접속 화면 — 거부한 서버로 다시 확인하면 그 서버만 풀린다 · 또 거부해도 계정은 멈추지 않는다 · 자기 비밀번호를 넣은 서버는 세지 않는다', async () => {
  const s = boxStage(4); const [a, b, c] = s.ids; for (const id of s.ids) await s.go(id); BOX[1].pw = 'Other#Pw-1'; s.pw.set(b, 'x'); await s.go(b);
  let v = await s.view(); const acc = v.accounts.find((x) => x.id === s.acc); assert.deepEqual({ ...acc.refused, at: 0 }, { n: 1, names: [nameOf(b)], at: 0 }); assert.equal(v.servers.find((x) => x.id === b).refused, true); assert.equal(v.servers.find((x) => x.id === a).refused, false); assert.ok(!JSON.stringify(v).includes(PW));
  const r0 = await SVC.verifyAccount({ accountId: s.acc, serverId: b, by: 'own' }); assert.equal(r0.ok, false); assert.equal(r0.kind, 'auth-rejected'); assert.match(r0.reason, /이 서버만/); assert.equal(s.stop(), null);
  const r1 = await SVC.verifyAccount({ accountId: s.acc, serverId: a, by: 'own' }); assert.equal(r1.ok, true, r1.reason); assert.equal(r1.rejoined, undefined); assert.ok(s.here(b), '다른 서버로 확인한 것은 그 서버의 기록을 지우지 않는다');
  BOX[1].pw = PW; const r2 = await SVC.verifyAccount({ accountId: s.acc, serverId: b, by: 'own' }); assert.equal(r2.ok, true, r2.reason); assert.equal(r2.rejoined, true); assert.equal(s.here(b), null); assert.equal(REFS.resolveOsAuth(raw(b), { feature: 'bm-usage' }).ok, true);
  v = await s.view(); assert.equal(v.accounts.find((x) => x.id === s.acc).refused, null);
  // 연결 시험 단추 — 거부한 서버도 사람이 누르면 한 번 붙어 본다. 거부하면 그 서버만의 일인지 말한다
  const { testSavedOs } = await import('../src/bmusage/onboard/connTest.js'); BOX[2].pw = 'Other#Pw-2'; const t0 = await testSavedOs(raw(c), { by: 'own' }); assert.equal(t0.ok, false); assert.equal(t0.refusedHere, true); assert.match(t0.reason, /이 서버만 멈췄습니다/); assert.ok(s.here(c)); BOX[2].pw = PW; const seen = BOX[2].seen; const t1 = await testSavedOs(raw(c), { by: 'own' }); assert.equal(t1.ok, true, JSON.stringify(t1)); assert.equal(BOX[2].seen, seen + 1); assert.equal(s.here(c), null);
  // 이 서버만의 비밀번호를 넣었다 — 그 값이 아직 공통 비밀번호와 같으면 여전히 멈춰 있다고 말하고(수집이 보내지 않는다), 연결 시험이 통하면 풀린다. 다른 값이면 세지 않는다
  s.pw.set(c, 'x'); await s.go(c); assert.ok(s.here(c)); const line = (password) => assert.equal(BM.putBmServerSplits([{ sid: c, acct: s.acc, login: 'monitor', password, expectAddr: addrOf(raw(c)) }], { by: 'rotate' }).ok, true); const shown = async () => { v = await s.view(); return [v.accounts.find((x) => x.id === s.acc).refused?.n || 0, v.servers.find((x) => x.id === c).refused]; };
  line(PW); assert.deepEqual(await shown(), [1, true]); assert.equal(REFS.resolveOsAuth(raw(c), { feature: 'bm-usage' }).code, 'account-refused-here'); const t2 = await testSavedOs(raw(c), { by: 'own' }); assert.equal(t2.ok, true, JSON.stringify(t2)); assert.equal(s.here(c), null); assert.deepEqual(await shown(), [0, false]); assert.equal(REFS.resolveOsAuth(raw(c), { feature: 'bm-usage' }).ok, true);
  await s.hand(b, { rejected: true }); s.pw.set(c, 'x'); BM.dropBmServerSplit(c, { expect: { acct: s.acc, at: raw(c).split.at }, expectAddr: addrOf(raw(c)) }); await s.go(c); assert.ok(s.here(c)); line('Own#Pw-12345'); assert.deepEqual(await shown(), [1, false], '남은 하나는 다른 서버');
});

test('확인하는 사이 계정이 멈췄다 — 먼저 시작한 확인의 성공으로 풀지 않는다', async () => {
  const s = boxStage(3); const [a, b] = s.ids; await s.go(b); BOX[0].hold = gate(); const p = SVC.verifyAccount({ accountId: s.acc, serverId: a, by: 'own' }); while (!BOX[0].seen) await wait(5); for (const x of BOX.slice(1)) x.pw = 'x'; s.pw.set(b, 'x'); await s.go(b); assert.ok(s.stop()); BOX[0].hold.open(); const r = await p; BOX[0].hold = null;
  assert.equal(r.ok, true, r.reason); assert.equal(r.keptStop, true); assert.equal(r.resumed, false); assert.ok(s.stop()); assert.match(r.reason, /정지를 풀지 않았습니다/); BOX[1].pw = PW; const q = await SVC.verifyAccount({ accountId: s.acc, serverId: a, by: 'own' }); assert.equal(q.resumed, true); assert.equal(s.stop(), null);
});

test('새 비밀번호를 먼저 확인한 서버가 다음 거부의 근거가 된다 · 후보에서 거부한 서버는 뒤로', async () => {
  const s = boxStage(3); const [a, b, c] = s.ids; for (const id of s.ids) await s.go(id); s.pw.set(a, 'x'); await s.go(a); assert.ok(s.here(a)); const ask = await SVC.saveAccountChecked({ input: { id: s.acc, password: 'New#Common-3' }, by: 'own' }); assert.equal(ask.code, 'need-verify'); assert.deepEqual(ask.candidates.map((x) => [x.id, !!x.refused]), [[b, false], [c, false], [a, true]]);
  for (const x of BOX) x.pw = 'New#Common-3'; const r = await SVC.saveAccountChecked({ input: { id: s.acc, password: 'New#Common-3' }, verifyServerId: a, by: 'own' }); assert.equal(r.ok, true, r.reason); assert.deepEqual(r.verified, { server: nameOf(a), ok: true }, '화면으로 나가는 모양은 그대로');
  s.pw.set(b, 'x'); await s.go(b); assert.equal(s.stop(), null); assert.ok(s.here(b)); assert.equal(s.asked.length, 0, '진짜로 붙었다');
});

test('물려받기 승인 — 고르지 않으면 그 계정을 거부한 서버로는 확인하지 않는다 · 그런 서버뿐이면 로그인하지 않고(OTP 를 쓰기 전에) 고르게 한다', async () => {
  const s = boxStage(4); for (const id of s.ids) await s.go(id); assert.equal(ST.setAssign('vcA', 'all', { account: s.acc, auth: '' }, { by: 'own' }).ok, true);
  try {
    const free = (i) => { const { host, port } = raw(s.ids[i]); BM.removeBmServer(s.ids[i]); const r = BM.saveBmServer({ name: `free-${i}`, host, port, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', addrOnly: true }); assert.equal(r.ok, true, JSON.stringify(r)); return BM.listBmServersRaw().at(-1).id; }; const [a, b] = [free(0), free(1)]; BOX[0].pw = 'x';
    const args = (ids, more) => ({ ids, expectAddrs: Object.fromEntries(ids.map((i) => [i, addrOf(raw(i))])), expectKeys: Object.fromEntries(ids.map((i) => [i, BM.inheritKeyOf(raw(i))])), by: 'own', ...more });
    const r0 = await SVC.approveInherit(args([a])); assert.equal(r0.code, 'verify-failed', JSON.stringify(r0)); assert.match(r0.reason, /이 서버가 이 계정을 거부했습니다\. .*계정은 멈추지 않았습니다/); assert.doesNotMatch(r0.reason, /이 서버만/, '아직 이 계정으로 붙지 않는 서버에 ‘이 서버만 멈췄다’ 고 하지 않는다'); assert.equal(s.stop(), null); assert.equal(BOX[0].wrong, 1);
    for (const dryRun of [true, false]) { const r1 = await SVC.approveInherit(args([a], { dryRun })); assert.equal(r1.code, 'need-verify'); assert.deepEqual(r1.candidates, [{ id: a, name: 'free-0', refused: true }]); assert.match(r1.reason, /거부한 서버입니다\(free-0\)/); } assert.equal(BOX[0].wrong, 1);
    assert.equal((await SVC.approveInherit(args([a], { verifyServerId: a, dryRun: true }))).ok, true, '사람이 고르면 붙어 본다');
    const r2 = await SVC.approveInherit(args([a, b])); assert.equal(r2.ok, true, r2.reason); assert.equal(BOX[0].wrong, 1); assert.equal(BOX[1].seen, 1); const v = await s.view(); assert.equal(v.servers.find((x) => x.id === a).refused, true, '물려받는 서버의 거부도 보인다'); assert.equal(v.servers.find((x) => x.id === b).refused, false); assert.equal(v.accounts.find((x) => x.id === s.acc).refused.n, 1);
  } finally { ST.setAssign('vcA', 'all', null, { by: 'own' }); }
});

test('소스 훑기 — 문을 지나지 않는 결과 기록은 모두 시작 번호와 통로를 넘긴다(번호가 없는 성공은 근거로 세지 않는다) · 기다리는 상태를 되살리지 않는다', () => {
  const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src'); const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : [])); let n = 0;
  for (const f of walk(SRC)) { const src = stripComments(fs.readFileSync(f, 'utf8')); if (f.endsWith('sshaccess/outcome.js')) continue; assert.doesNotMatch(src, /account-confirming|confirmPending|CONFIRM_WAIT/, f);
    for (let i = src.indexOf('noteCredOutcome('); i >= 0; i = src.indexOf('noteCredOutcome(', i + 1)) { let depth = 0; let j = i + 15; do { if (src[j] === '(') depth += 1; else if (src[j] === ')') depth -= 1; j += 1; } while (depth > 0); const call = src.slice(i, j); n += 1; assert.match(call, /\bstarted\b/, `${f}: ${call.slice(0, 120)}`); } }
  assert.ok(n >= 6, String(n));
});

/* ── 상태 파일 ───────────────────────────────────────────────── */
test('상태 파일 — 옛 파일(칸 없음)은 그대로 읽고, 모양이 틀리면 손상이다(조용히 비우지 않는다) · 상한을 넘으면 적지 않는다 · 사건에 남는다', async () => {
  const F = path.join(DIR, 'ssh-access-state.json'); const s = stage(2); await s.go(s.ids[1]); s.pw.set(s.ids[0], 'x'); await s.go(s.ids[0]); assert.ok(s.here(s.ids[0])); const good = JSON.parse(fs.readFileSync(F, 'utf8')); assert.ok(good.accountRefused[s.acc].servers[s.ids[0]].addr); assert.ok(!JSON.stringify(good.accountRefused).includes(PW));
  assert.ok(ST.listEvents().some((e) => e.kind === 'account-refused')); const load = (j) => { fs.writeFileSync(F, JSON.stringify(j)); ST._resetSshAccessStateForTest(); return ST.accountRefusedAt(s.acc, s.ver(), raw(s.ids[0])); };
  assert.ok(load(good).at > 0); const { accountRefused: _x, ...old } = good; assert.equal(load(old), null); const mute = console.error; const mw = console.warn; console.error = () => {}; console.warn = () => {};
  try { for (const bad of [[], 'x', { 'a_bad!': {} }, { [s.acc]: [] }, { [s.acc]: { version: '1', servers: [] } }, { [s.acc]: { version: '1', servers: { x: 'y' } } }]) { assert.deepEqual(load({ ...good, accountRefused: bad }), { unreadable: true }, JSON.stringify(bad)); assert.deepEqual(ST.accountStopFor(s.acc, s.ver()), { unreadable: true }); assert.equal(ST.listAccountRefused(s.acc, s.ver()), null); } } finally { console.error = mute; console.warn = mw; }
  for (const f of fs.readdirSync(DIR)) if (f.startsWith('ssh-access-state.json')) fs.rmSync(path.join(DIR, f)); const many = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`m${i}`, { at: 1, name: 'n', addr: 'h:22', feature: '' }])); assert.equal(load({ ...good, accountRefused: { [s.acc]: { version: s.ver(), servers: many } } }), null);
  assert.equal(ST.setAccountRefused(s.acc, [raw(s.ids[0])], { version: s.ver() }).code, 'too-many'); assert.equal(ST.setAccountRefused(s.acc, [], { version: s.ver() }).code, 'bad-account'); assert.equal(ST.listAccountRefused(s.acc, s.ver()).length, 5000);
  assert.deepEqual(ST.clearAccountRefused(s.acc, { version: 'other' }), { ok: true, cleared: 0 }); assert.equal(ST.clearAccountRefused(s.acc, { by: 'own' }).cleared, 5000); assert.deepEqual(ST.listAccountRefused(s.acc, s.ver()), []);
});

test('다시 시도하게 하기 — 설정 소유자 + 본인 OTP · 로그인하지 않고 기록만 지운다 · 감사에 남는다', async () => {
  const { api } = await import('../src/routes/api.js'); const express = (await import('express')).default; const app = express(); app.use(express.json()); app.use((q, _r, next) => { q.user = { username: q.headers['x-u'], role: 'admin', scope: null }; next(); }); app.use('/api', api); const srv = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  try {
    const s = stage(3); for (const id of s.ids) await s.go(id); s.pw.set(s.ids[0], 'x'); await s.go(s.ids[0]); s.sent.length = 0; const call = async (u, otp) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/settings/ssh-access/accounts/${s.acc}/refused?otp=${otp}`, { method: 'DELETE', headers: { 'x-u': u } }); return { status: r.status, body: await r.json() }; };
    assert.equal((await call('adm', '123456')).status, 403); assert.ok((await call('own', '000000')).status >= 400); assert.ok(s.here(s.ids[0])); const r = await call('own', generateToken(TOTP)); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.cleared, 1); assert.equal(s.here(s.ids[0]), null); assert.equal(s.sent.length, 0);
  } finally { srv.close(); }
});

/* ── 확인할 서버 고르기 · 늦게 오는 답(새 규칙의 반증 H1 · H-R2 · V) ─────────────────────────── */
const refuse = async (s, i = 0) => { s.pw.set(s.ids[i], 'x'); s.asked.length = 0; return s.go(s.ids[i]); };
const slow = (until) => ({ until, result: { ok: false, passwordSent: true, timedOut: true } });

test('고르기 — 최근에 통한 서버가 거의 다 자기 비밀번호로 나뉘었어도 남은 서버를 찾는다(대수로 끊지 않는다 · 한 박자씩 쉰다) · 낡은 근거는 버린다', async () => {
  const s = stage(58); await s.all(); const split = s.ids.slice(3); now += 5 * MIN;
  assert.equal(BM.putBmServerSplits(split.map((sid, i) => ({ sid, acct: s.acc, login: 'monitor', password: `Own#Pw-${10_000 + i}`, expectAddr: addrOf(raw(sid)) })), { by: 'rotate' }).ok, true);
  await refuse(s); assert.deepEqual(s.asked, [s.ids[2]]); assert.equal(s.stop(), null); assert.deepEqual(s.listed(), [s.ids[0]]);
  // 주소를 바꾼 서버의 옛 성공은 새 주소의 근거가 아니다(같은 계정을 그대로 쓴다)
  const m = stage(4); await m.all(); now += 5 * MIN; const x = raw(m.ids[3]); assert.equal(BM.saveBmServer({ ...x, host: '10.9.251.7', password: '', credRef: x.credRef, bindApproved: true }).ok, true); assert.equal(raw(m.ids[3]).credRef, m.acc); await refuse(m); assert.deepEqual(m.asked, [m.ids[2]]); assert.equal(m.stop(), null);
  // 같은 장비가 두 번 등록돼 있으면 거기에 다시 묻지 않는다 · 포트가 다르면 다른 장비로 본다
  const d = stage(4, { host: (i) => (i === 0 || i === 3 ? { host: '10.9.252.1', port: 22 } : null) }); await d.all(); now += 5 * MIN; await refuse(d); assert.deepEqual(d.asked, [d.ids[2]]); assert.equal(d.stop(), null);
  const q = stage(3, { host: (i) => (i === 1 ? null : { host: '10.9.252.2', port: 22 + i }) }); await q.all(); now += 5 * MIN; await refuse(q); assert.deepEqual(q.asked, [q.ids[2]]);
  // 물어본 장비의 다른 등록에도 다시 묻지 않는다
  const e = stage(4, { host: (i) => (i >= 2 ? { host: '10.9.252.3', port: 22 } : null) }); await e.all(); now += 5 * MIN; e.answer.set(e.ids[3], { ok: false, kind: 'connect' }); await refuse(e); assert.deepEqual(e.asked, [e.ids[3], e.ids[1]]); assert.equal(e.stop(), null);
});

test('고르기 — 통한 뒤에 닿지 않은 서버는 뒤로 민다(그 서버뿐이면 간다) · 통했던 통로로 닿지 않은 것만 · 다시 통하면 앞으로 · 가장 늦게 시작한 것부터', async () => {
  const s = stage(6); await s.all(); now += 5 * MIN; for (const i of [5, 4, 3]) await s.go(s.ids[i], { result: { ok: false } }); now += 3 * MIN; await refuse(s); assert.deepEqual(s.asked, [s.ids[2]]); assert.equal(s.stop(), null);
  const o = stage(2); await o.all(); now += 5 * MIN; await o.go(o.ids[1], { result: { ok: false } }); await refuse(o); assert.deepEqual(o.asked, [o.ids[1]]); assert.equal(o.stop(), null);
  const w = stage(3); await w.all(); T.noteMiss(raw(w.ids[2]), w.acc, w.ver(), 'winrm'); await refuse(w); assert.deepEqual(w.asked, [w.ids[2]], 'SSH 로 통한 서버의 WinRM 실패');
  const h = stage(3); await h.all(); await h.hand(h.ids[2], { ok: false, code: 'connect' }); await refuse(h); assert.deepEqual(h.asked, [h.ids[1]], '사람이 누른 로그인이 닿지 않은 것도');
  const b = stage(3); await b.all(); now += 5 * MIN; await b.go(b.ids[2], { result: { ok: false } }); await b.go(b.ids[2]); await refuse(b); assert.deepEqual(b.asked, [b.ids[2]]);
  // 끝난 순서로 고르면 늘 가장 느린 서버로 간다
  const v = stage(5); await v.all(); const x = gate(); const last1 = v.go(v.ids[1], { until: x.until }); await tick(); for (const i of [2, 3, 4]) await v.go(v.ids[i]); x.open(); await last1; now += 5 * MIN; await refuse(v); assert.deepEqual(v.asked, [v.ids[4]]);
});

test('고르기 — 정비 창(수집 중단) 안의 서버로는 가지 않는다 · 모두 그 안이면 멈춘다 · 실제 정비 창 판정', async () => {
  const rest = new Set(); const maint = async () => (sid) => rest.has(sid);
  const s = stage(3, { maint }); await s.all(); rest.add(s.ids[2]); await refuse(s); assert.deepEqual(s.asked, [s.ids[1]]); assert.equal(s.stop(), null);
  const t = stage(3, { maint }); await t.all(); for (const id of t.ids) rest.add(id); await refuse(t); assert.deepEqual(t.asked, []); assert.ok(t.stop()); assert.match(last('account-stopped').detail, /최근에 로그인된 다른 서버가 없어 확인하지 못함/);
  const MS = await import('../src/bmusage/maint/store.js'); const MR = await import('../src/bmusage/maint/runtime.js'); const id = t.ids[0]; const at = Date.now();
  assert.equal((await maintNow())(id), false, '정비 창이 없다'); const { fmtLocal } = await import('../src/bmusage/maint/schedule.js'); const f = (ms) => fmtLocal('Asia/Seoul', ms).slice(0, 16).replace(' ', 'T');
  MR.setLocalTargetsProvider(async () => ({ targets: [{ key: 'E1', vcenterId: 'vcA', name: 'E1', osHost: { id } }, { key: 'E2', vcenterId: 'vcA', name: 'E2', osHost: { id: t.ids[1] } }] }));
  try {
    const r = await MS.addWindow({ name: 'E1 교체', reason: '시험', target: { kind: 'server', keys: ['E1'] }, vcenterId: 'vcA', tz: 'Asia/Seoul', schedule: { kind: 'once', start: f(at - 5 * MIN), end: f(at + 60 * MIN) }, scopes: { collect: true } }, { by: 'own' }); assert.ok(r.id, JSON.stringify(r));
    const in_ = await maintNow(); assert.deepEqual([in_(id), in_(t.ids[1]), in_('없음')], [true, false, false]);
  } finally { MR.setLocalTargetsProvider(null); MS._resetMaintStoreForTest(); }
});

test('확인하는 사이 — 거부한 서버로 다시 로그인됐으면 멈추지 않는다 · 확인하러 간 서버의 비밀번호만 바뀌었으면 다음 서버로 · 그 밖의 바뀜은 받은 답 그대로 · 다른 까닭으로 멈췄으면 그렇다고 말한다', async () => {
  const s = stage(3); await s.all(); const x = gate(); s.answer.set(s.ids[2], async () => { await x.until; return { ok: true }; }); s.pw.set(s.ids[0], 'x'); const p = s.hand(s.ids[0], { rejected: true }); await wait(3); assert.equal((await s.hand(s.ids[0], { ok: true })).counted, true); x.open();
  const r = await p; assert.deepEqual([r.refusedHere, r.accountStopped, s.here(s.ids[0]), s.stop()], [undefined, undefined, null, null]);
  const own = (id, acct) => BM.putBmServerSplits([{ sid: id, acct, login: 'monitor', password: 'Own#Pw-777', expectAddr: addrOf(raw(id)) }], { by: 'rotate' }).ok;
  const m = stage(3); await m.all(); m.answer.set(m.ids[2], () => { assert.equal(own(m.ids[2], m.acc), true); return { ok: false, kind: 'auth-rejected' }; }); await refuse(m); assert.deepEqual(m.asked, [m.ids[2], m.ids[1]]); assert.equal(m.stop(), null); assert.deepEqual(m.listed(), [m.ids[0]]);
  const u = stage(3); await u.all(); u.answer.set(u.ids[2], () => { assert.equal(own(u.ids[2], u.acc), true); return { ok: false, kind: 'connect', passwordSent: true }; }); await refuse(u); assert.equal(u.stop(), null);
  const off = stage(3); await off.all(); off.answer.set(off.ids[2], () => { assert.equal(BM.saveBmServer({ ...raw(off.ids[2]), password: '', enabled: false }).ok, true); return { ok: false, kind: 'auth-rejected' }; }); await refuse(off); assert.ok(off.stop(), '수집을 끈 것은 거부라는 답을 바꾸지 않는다'); assert.deepEqual(off.asked, [off.ids[2]]);
  const na = stage(3); await na.all(); na.answer.set(na.ids[2], { ok: false, kind: 'not-askable' }); na.answer.set(na.ids[1], { ok: false, kind: 'connect' }); await refuse(na); assert.match(last('account-stopped').detail, /닿지 못함/); assert.equal(na.asked.length, 2);
  const z = stage(3); await z.all(); const y = gate(); z.answer.set(z.ids[2], async () => { await y.until; return { ok: true }; }); z.pw.set(z.ids[0], 'x'); const q = z.hand(z.ids[0], { rejected: true }); await wait(3); T.stopAccount(z.acc, z.ver(), { server: 'z', cause: 'timeout' }); y.open(); const w = await q; assert.equal(w.accountStopped, true); assert.equal(w.refusedHere, undefined); assert.ok(z.here(z.ids[0]), '거부한 것은 적어 둔다');
});

test('확인하는 사이 — 그 계정을 떠난 서버 · 법인 사용 중지로 막힌 서버에는 보내지 않는다 · 방금 거부한 서버의 접속은 그 판정이 끝날 때까지 기다린다 · 사람의 거부가 이어져도 한 번씩만', async () => {
  const s = stage(4); await s.all(); now += 5 * MIN; const x = gate(); s.answer.set(s.ids[3], async () => { await x.until; return { ok: true }; }); s.pw.set(s.ids[0], 'x'); const p = s.go(s.ids[0]); await wait(3); const q = s.go(s.ids[1]); await tick();
  assert.equal(ST.setCorpStop('vcA', { by: 'own', reason: '시험' }).ok, true); try { x.open(); await p; assert.equal((await q).gated, 'account-corp-stopped'); assert.deepEqual(s.sent, [s.ids[0]]); } finally { ST.clearCorpStop('vcA', { by: 'own' }); }
  assert.equal(REFS.corpStopOf(s.resolved(s.ids[1])), ''); assert.equal((await s.go(s.ids[1])).ok, true);
  // s1 의 거부를 확인하는 사이 사람이 s0 을 눌러 거부당했다 — 문에서 기다리던 s0 의 수집은 그 판정까지 본다(동시 수집이 열려 있어도)
  const t = stage(6); await t.all(); const y = gate(); t.answer.set(t.ids[5], async () => { await y.until; return { ok: true }; }); t.pw.set(t.ids[1], 'x'); t.pw.set(t.ids[0], 'x'); const a = t.go(t.ids[1]); await wait(3); const b = t.go(t.ids[0]); const c = t.go(t.ids[2]); const h = t.hand(t.ids[0], { rejected: true }); await tick(); y.open();
  assert.equal((await h).refusedHere, true); assert.equal((await b).gated, 'account-refused-here'); assert.equal((await c).ok, true); await a; assert.ok(!t.sent.includes(t.ids[0]), '한 번 더 보내지 않는다'); assert.deepEqual(t.listed(), [t.ids[0], t.ids[1]].sort()); assert.equal(t.stop(), null);
  // 같은 주기에 늘 기다리는 접속이 있어도 이벤트 루프가 돌아야 한다
  const e = stage(8); await e.all(); now += 5 * MIN; const g = gate(); e.answer.set(e.ids[7], async () => { await g.until; return { ok: true }; }); e.pw.set(e.ids[0], 'x'); const all = [e.go(e.ids[0]), e.hand(e.ids[0], { rejected: true }), ...e.ids.slice(1).map((id) => e.go(id)), e.go(e.ids[0])]; let beat = 0; const timer = setInterval(() => { beat += 1; }, 1); for (let i = 0; i < 400 && beat < 3; i += 1) await wait(5); clearInterval(timer); assert.ok(beat >= 3, `루프가 돌았다(${beat})`); g.open(); await Promise.all(all); assert.equal(e.stop(), null); assert.equal(e.sent.filter((id) => id === e.ids[0]).length, 1);
});

test('답을 못 받은 로그인 — 그보다 늦게 시작한 로그인이 이미 통했으면 세지 않는다 · 이어지는 동시 수집에서 한꺼번에 못 받은 것은 한 번 · 세지 않아도 그 서버로는 확인하러 가지 않는다 · 사람이 누른 것도 센다', async () => {
  const s = stage(6); await s.all(); const x = gate(); const sick = s.go(s.ids[5], slow(x.until)); await tick(); for (const i of [1, 2, 3, 4]) assert.equal((await s.go(s.ids[i])).ok, true); x.open(); await sick; now += 5 * MIN; await refuse(s); assert.deepEqual(s.asked, [s.ids[4]]); assert.equal(s.stop(), null);
  // 성공이 몇 ms 사이로 이어지는 주기 — 서로 다른 성공 뒤에 나간 셋이 한 번의 멈춤에 함께 답을 못 받았다
  const w = stage(9); await w.all(); const k = [gate(), gate(), gate()]; const ok3 = [0, 1, 2].map((i) => w.go(w.ids[i], { until: k[i].until })); await tick(); const m = gate(); const lost = []; for (let i = 0; i < 3; i += 1) { now += 5; k[i].open(); await ok3[i]; lost.push(w.go(w.ids[3 + i], slow(m.until))); await tick(); }
  assert.equal(w.sent.length, 6); m.open(); await Promise.all(lost); assert.equal(w.stop(), null, '비밀번호는 맞다'); w.answer.set(w.ids[8], { ok: false, kind: 'connect' }); assert.equal((await w.go(w.ids[7])).ok, true); w.answer.set(w.ids[7], { ok: false, kind: 'connect' }); w.answer.set(w.ids[2], { ok: false, kind: 'connect' }); await refuse(w, 6); assert.deepEqual([...w.asked.slice(0, 2), w.asked.length], [w.ids[7], w.ids[2], 3]); assert.ok(!w.asked.some((id) => [3, 4, 5].includes(w.ids.indexOf(id))), '답이 없던 셋은 빠졌다'); assert.equal(w.stop(), null);
  const h = stage(4); await h.all(); now += 5 * MIN; for (const i of [2, 3]) await h.hand(h.ids[i], { ok: false, code: 'connect', passwordSent: true }); await refuse(h); assert.ok(h.stop()); assert.deepEqual(h.asked, []);
  // 먼저 시작한 성공은 그 뒤에 답을 못 받은 것을 지우지 않는다(둘 가운데 앞의 것만 지운다)
  const o = stage(6); await o.all(); now += 5 * MIN; const y = gate(); await o.hand(o.ids[1], { ok: false, code: 'connect', passwordSent: true }); const mid = o.go(o.ids[2], { until: y.until }); await tick(); await o.hand(o.ids[3], { ok: false, code: 'connect', passwordSent: true }); y.open(); await mid; assert.equal(T.noteSent(raw(o.ids[4]), o.acc, o.ver(), T.loginStart()), 2);
});

test('옛 비밀번호의 답 — 늦게 온 ‘답 모름’ 셋이 새 비밀번호의 정지를 지우지 않는다 · 확인이 도는 판은 옛 판의 결과에 밀려나지 않는다', async () => {
  const s = stage(5); const held = s.ids.map((id) => s.resolved(id)); const x = gate(); const old = [1, 2, 3].map((i) => G.gateAccountLogin(held[i], async () => { await x.until; return { ok: false, passwordSent: true }; }, { feature: 'bm-storage', rejected: () => false, stopped: (code) => ({ ok: false, gated: code }), freshMs: 0 })); await tick();
  await wait(5); assert.equal(KS.saveAccount({ id: s.acc, password: 'New#Common-9' }, { by: 'own' }).ok, true); await s.hand(s.ids[0], { rejected: true }); const st = s.stop(); assert.ok(st); x.open(); await Promise.all(old); assert.deepEqual(s.stop(), st);
  for (let i = 0; i < 4; i += 1) assert.deepEqual(T.stopAccount(s.acc, String(1000 + i), { server: 'z' }), { verdict: 'old' }); assert.deepEqual(s.stop(), st);
  const t = stage(3); await t.all(); const y = gate(); t.answer.set(t.ids[2], async () => { await y.until; return { ok: true }; }); t.pw.set(t.ids[0], 'x'); const p = t.go(t.ids[0]); await wait(3); for (let i = 0; i < 5; i += 1) T.noteOk(raw(t.ids[1]), t.acc, String(1000 + i), T.loginStart()); assert.ok(T.confirmOf(t.acc, t.ver())); y.open(); await p; assert.equal(t.stop(), null); assert.ok(t.here(t.ids[0]));
});

test('확인의 시한은 수집의 시한보다 짧지 않다 · 범위 계정도 보는 연결 시험의 답에는 다른 서버의 이름이 없다 · ‘다시 시도’ 는 화면에 보인 대수와 정지 여부를 답한다', async () => {
  assert.deepEqual([{}, { BMSTOR_SSH_TIMEOUT_MS: '40000' }, { BMUSAGE_SSH_TIMEOUT_MS: '50000', BMSTOR_SSH_TIMEOUT_MS: '40000' }, { BMSTOR_SSH_TIMEOUT_MS: '900000' }, { BMSTOR_SSH_TIMEOUT_MS: '3000' }].map((e) => loginTimeoutMs(e)), [15_000, 40_000, 50_000, 120_000, 15_000]);
  const { testSavedOs } = await import('../src/bmusage/onboard/connTest.js'); const s = boxStage(4); for (const id of s.ids) await s.go(id); BOX[0].pw = 'x'; const names = s.ids.slice(1).map(nameOf);
  const r = await testSavedOs(raw(s.ids[0]), { by: 'own' }); assert.match(r.reason, /이 서버만 멈췄습니다/); for (const n of names) assert.ok(!r.reason.includes(n), r.reason); assert.match((await SVC.testSavedServer({ serverId: s.ids[0], by: 'own' })).reason, /이 서버만 멈춰 있습니다/);
  SVC.retryRefused({ accountId: s.acc, by: 'own' }); const o = await SVC.testSavedServer({ serverId: s.ids[0], by: 'own' }); assert.ok(names.some((n) => o.reason.includes(n)), '설정 소유자 화면에는 어느 서버로 확인했는지 말한다');
  BOX[1].pw = 'x'; await SVC.testSavedServer({ serverId: s.ids[1], by: 'own' }); assert.equal(s.listed().length, 2); BM.removeBmServer(s.ids[1]); T.stopAccount(s.acc, s.ver(), { server: 'z' }); const c = SVC.retryRefused({ accountId: s.acc, by: 'own' }); assert.deepEqual([c.ok, c.cleared, c.stopped], [true, 1, true]); assert.deepEqual(s.listed(), []);
});

/* ── 변이 검증이 놓친 자리 ─────────────────────────────────────── */
const nowOf = (s, i) => REFS.withResolvedAuth([raw(s.ids[i])], { feature: 'conn-test', ignoreRefused: true })[0];
test('통한 근거 — 옛 판의 답이 몰려와도 지금 판의 근거는 버리지 않는다 · 답을 못 받은 서버는 다시 근거가 되지 않는다 · 떠났다 돌아온 서버의 옛 근거는 쓰지 않는다 · 확인하는 동안의 성공은 동시 수집을 열지 않는다', async () => {
  const s = stage(3); await s.all(); for (let i = 0; i < 5; i += 1) T.noteOk(raw(s.ids[1]), s.acc, String(2000 + i), T.loginStart()); await refuse(s); assert.deepEqual(s.asked, [s.ids[2]]); assert.equal(s.stop(), null);
  // 답을 못 받은 s2 — 그 뒤에 통한 s1 이 ‘답 모름’ 은 지웠지만 s2 가 지금도 받는지는 모른다. s1 에 닿지 않으면 확인할 서버가 없다.
  const d = stage(3); await d.all(); now += 5 * MIN; await d.hand(d.ids[2], { ok: false, code: 'connect', passwordSent: true }); assert.equal((await d.go(d.ids[1])).ok, true); d.answer.set(d.ids[1], { ok: false, kind: 'connect' }); await refuse(d); assert.deepEqual(d.asked, [d.ids[1]]); assert.ok(d.stop());
  const own = (g, i) => BM.putBmServerSplits([{ sid: g.ids[i], acct: g.acc, login: 'monitor', password: 'Own#Pw-9001', expectAddr: addrOf(raw(g.ids[i])) }], { by: 'rotate' }).ok;
  const b = stage(4); await b.all(); assert.equal(own(b, 3), true); await refuse(b); assert.deepEqual(b.asked, [b.ids[2]]); BM.dropBmServerSplit(b.ids[3], { expect: { acct: b.acc, at: raw(b.ids[3]).split.at }, expectAddr: addrOf(raw(b.ids[3])) }); assert.ok(!raw(b.ids[3]).split);
  b.answer.set(b.ids[2], { ok: false, kind: 'connect' }); await refuse(b, 1); assert.deepEqual(b.asked, [b.ids[2]], '나뉘어 있는 동안 본 적이 있는 옛 근거는 버렸다'); assert.ok(b.stop());
  // 거부한 서버 — 기록만 지웠으면(다시 시도) 앞서 통한 것은 근거가 아니다 · 그 거부보다 먼저 나간 성공은 동시 수집을 열지 않는다
  const f = stage(4); await f.all(); await refuse(f, 3); assert.deepEqual(f.asked, [f.ids[2]]); assert.equal(SVC.retryRefused({ accountId: f.acc, by: 'own' }).cleared, 1); const n0 = T.loginStart(); f.answer.set(f.ids[2], { ok: false, kind: 'connect' }); await refuse(f, 0); assert.deepEqual(f.asked, [f.ids[2], f.ids[1]]); assert.equal(f.stop(), null);
  assert.equal(T.isLatest(f.acc, f.ver(), n0), false); assert.deepEqual(T.noteOk(nowOf(f, 1), f.acc, f.ver(), n0), { counted: true, latest: false, open: false });
  const c = stage(4); await c.all(); const x = gate(); c.answer.set(c.ids[3], async () => { await x.until; return { ok: true }; }); const p = refuse(c); await wait(3); const n = T.loginStart(); assert.deepEqual(T.noteOk(nowOf(c, 1), c.acc, c.ver(), n), { counted: true, latest: true, open: false }); x.open(); await p; assert.equal(T.noteOk(nowOf(c, 1), c.acc, c.ver(), T.loginStart()).open, true);
});

test('확인이 도는 중에 온 다른 서버의 거부 — 그 확인보다 늦게 나간 로그인이나 언제 나갔는지 모르는 것은 새로 묻는다(먼저 나간 것만 묻어간다)', async () => {
  for (const more of [{}, { started: 0 }]) {
    const s = stage(5); await s.all(); const x = gate(); s.answer.set(s.ids[4], async () => { await x.until; return { ok: true }; }); s.pw.set(s.ids[0], 'x'); s.pw.set(s.ids[1], 'x'); const p = s.go(s.ids[0]); await wait(3); assert.deepEqual(s.asked, [s.ids[4]]);
    const q = s.hand(s.ids[1], { rejected: true, ...more }); await wait(3); assert.equal(s.asked.length, 1, '확인은 한 번에 하나'); x.open(); await p; assert.equal((await q).refusedHere, true); assert.deepEqual(s.asked, [s.ids[4], s.ids[4]]); assert.deepEqual(s.listed(), [s.ids[0], s.ids[1]].sort()); assert.equal(s.stop(), null);
  }
});

test('통로 — WinRM 으로 통한 서버에는 WinRM 으로 확인한다', async () => {
  const s = stage(0, { over: { os: 'windows', username: 'Administrator' } }); const via = []; G._resetAccountGateForTest({ now: () => now, ask: async (id, _a, _v, w) => { via.push([id, w]); return { ok: true }; } });
  const w = ST.setAssign('vcA', 'windows', { account: s.acc, auth: 'password', via: 'winrm', port: null }, { by: 'own' }); assert.equal(w.ok, true, JSON.stringify(w));
  try {
    const ids = [1, 2, 3].map((i) => { const r = BM.saveBmServer({ name: `win-${i}`, host: `10.9.253.${i}`, port: 22, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'windows', addrOnly: true }); assert.equal(r.ok, true, JSON.stringify(r)); const id = BM.listBmServersRaw().at(-1).id;
      assert.equal(BM.setBmServerInherit(id, { on: true, expectAddr: addrOf(raw(id)), by: 'own' }).ok, true); return id; });
    const at = (id) => REFS.withResolvedAuth([raw(id)], { feature: 'conn-test', winrm: true })[0]; assert.equal(at(ids[1]).via, 'winrm');
    for (const id of ids.slice(1)) assert.equal(T.noteOk(at(id), s.acc, s.ver(), T.loginStart(), 'winrm').counted, true);
    assert.equal((await T.judgeRefusal(at(ids[0]), s.acc, s.ver(), { started: T.loginStart(), feature: 'bm-usage' })).verdict, 'here'); assert.deepEqual(via, [[ids[2], 'winrm']]);
    // 수집의 문을 지난 성공도 붙은 통로를 적는다
    via.length = 0; assert.equal((await G.gateAccountLogin(at(ids[1]), async () => ({ ok: true }), { feature: 'bm-usage', rejected: () => false, stopped: (code) => ({ ok: false, gated: code }), channel: 'winrm' })).ok, true);
    ST.clearAccountRefused(s.acc, { by: 'own' }); assert.equal((await T.judgeRefusal(at(ids[0]), s.acc, s.ver(), { started: T.loginStart(), feature: 'bm-usage' })).verdict, 'here'); assert.deepEqual(via, [[ids[1], 'winrm']]);
    // 이 계정에 기본 키가 생기면 SSH 는 키로, WinRM 은 비밀번호로 붙는다 — 멈춘 것은 WinRM 접속뿐이라고 말한다(‘이 서버만’ · ‘접속하지 않습니다’ 는 SSH 수집까지 멈춘 말이다)
    const { outcomeText, hereOf } = await import('../src/sshaccess/outcome.js'); const say = (id, n, o) => outcomeText(n, { ...hereOf(raw(id), s.acc), ...o }); const x = ids[0]; assert.deepEqual(hereOf(raw(x), s.acc), { uses: true, off: false, winrm: false }); assert.match(say(x, { refusedHere: true, by: 'q' }), /이 서버만 멈췄습니다/);
    const pem = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const k = KS.addKey({ name: `win-${s.acc}`, privateKey: pem, corp: 'vcA' }, { by: 'own' }); assert.equal(k.ok, true, JSON.stringify(k));
    const both = KS.saveAccount({ ...KS.listAccountsRaw().find((q) => q.id === s.acc), keyRef: k.key.id }, { by: 'own' }); assert.equal(both.ok, true, JSON.stringify(both)); assert.equal(ST.setAssign('vcA', 'windows', { account: s.acc, auth: '', via: 'winrm', port: null }, { by: 'own' }).ok, true);
    for (const [winrm, kind] of [[false, 'key'], [true, 'password']]) assert.equal(REFS.resolveOsAuth(raw(x), { feature: 'conn-test', winrm, peek: true, ignoreRefused: true, ignoreAccountStop: true }).authKind, kind);
    assert.deepEqual(hereOf(raw(x), s.acc), { uses: true, off: false, winrm: true }); assert.equal(say(x, { refusedHere: true, by: 'q' }), ' 같은 비밀번호로 다른 서버에는 로그인되므로 이 서버의 WinRM 접속만 멈췄습니다 — 계정은 멈추지 않았습니다.'); assert.equal(say(x, { refusedHere: true }), ' 이 서버의 WinRM 접속만 멈춰 있습니다 — 계정은 멈추지 않았습니다.');
    assert.match(say(x, { unsure: true, held: true }), / 이 서버의 WinRM 접속은 앞서 이 계정을 거부해 멈춰 있습니다/); assert.match(say(x, { unsure: true, resting: true }), / 이 서버의 WinRM 접속은 최대 30분 쉽니다/);
    assert.equal(BM.saveBmServer({ ...raw(x), enabled: false }).ok, true); assert.deepEqual(hereOf(raw(x), s.acc), { uses: false, off: true, winrm: true }); assert.match(say(x, { refusedHere: true }), /다시 켜도 이 서버에 로그인이 통할 때까지 WinRM 으로는 접속하지 않습니다\.$/); assert.deepEqual(hereOf(null, s.acc), { uses: false, off: false, winrm: false }, '그 사이 지운 서버');
  } finally { ST.setAssign('vcA', 'windows', null, { by: 'own' }); }
});

test('고르기 — 오래 걸리면 한 대마다 쉬면서 끝까지 본다(이벤트 루프를 막지 않는다 · 헛돌지 않는다)', async () => {
  const s = stage(9); await s.all(); const split = s.ids.slice(2); assert.equal(BM.putBmServerSplits(split.map((sid, i) => ({ sid, acct: s.acc, login: 'monitor', password: `Own#Pw-${20_000 + i}`, expectAddr: addrOf(raw(sid)) })), { by: 'rotate' }).ok, true);
  s.answer.set(s.ids[1], { ok: true }); const real = performance.now; let t = 0; let turns = 0; let on = true; const spin = () => { turns += 1; if (on) setImmediate(spin); }; setImmediate(spin); performance.now = () => { t += 11; return t; };
  try { await refuse(s); } finally { performance.now = real; on = false; } assert.deepEqual(s.asked, [s.ids[1]]); assert.equal(s.stop(), null); assert.ok(turns >= split.length - 1, `쉰 횟수 ${turns}`);
});

test('답 모름의 수 — 옛 판의 것은 0 · 6시간이 지나거나 정지를 풀면 처음부터 · 늦게 온 답은 더하지 않고 지금 수를 돌려준다', () => {
  const s = stage(5); const v = s.ver(); const miss = (i, n = T.loginStart(), ver = v) => T.noteSent(nowOf(s, i), s.acc, ver, n);
  assert.equal(miss(0, T.loginStart(), '1'), 0); assert.equal(miss(0), 1); assert.equal(miss(1), 2); now += 6 * HOUR; assert.equal(miss(2), 1, '6시간이 지난 것은 세지 않는다'); now += 6 * HOUR - 1; assert.equal(miss(3), 2);
  const before = T.loginStart(); T.stopAccount(s.acc, v, { server: 'z', cause: 'timeout' }); assert.equal(T.noteOk(nowOf(s, 4), s.acc, v, before).latest, false, '정지보다 먼저 시작한 성공은 정지를 풀 근거가 아니다'); assert.equal(miss(0), 1, '멈추면 처음부터'); assert.equal(ST.clearAccountStop(s.acc, { by: 'own' }).ok, true); assert.equal(miss(1), 1, '풀기 전에 나간 것은 세지 않는다');
  const late = T.loginStart(); assert.equal(T.noteOk(nowOf(s, 4), s.acc, v, T.loginStart()).counted, true); assert.equal(miss(0), 1); assert.equal(miss(2, late), 1, '늦게 시작한 성공이 있으면 더하지 않는다');
});

test('거부한 서버의 셈 — 수집을 끈 서버 · 법인 엣지로 옮긴 서버는 세지 않는다', async () => {
  const s = stage(4); await s.all(); await refuse(s, 0); await refuse(s, 1); const n = async () => (await s.view()).servers.filter((x) => s.ids.includes(x.id) && x.refused).length; assert.equal(await n(), 2); assert.deepEqual([0, 1, 2].map((i) => T.sendsShared(raw(s.ids[i]), s.acc)), [true, true, true]);
  assert.equal(BM.saveBmServer({ ...raw(s.ids[0]), password: '', enabled: false }).ok, true); assert.equal(T.sendsShared(raw(s.ids[0]), s.acc), false); assert.equal(await n(), 1);
  assert.equal(BM.saveBmServer({ ...raw(s.ids[1]), password: '', agent: 'edge-a' }).ok, true); assert.equal(T.sendsShared(raw(s.ids[1]), s.acc), false); assert.equal(await n(), 0);
});

test('확인하는 사이 — 비밀번호를 새로 넣었으면 통한 답도 옛 판의 일이다 · 고른 뒤 바뀐 서버는 시도로 세지 않는다 · 확인이 깨지면 멈춘다', async () => {
  const s = stage(3); await s.all(); const x = gate(); s.answer.set(s.ids[2], async () => { await x.until; return { ok: true }; }); s.pw.set(s.ids[0], 'x'); const p = s.hand(s.ids[0], { ok: false, rejected: true, code: 'auth-rejected' }); await wait(5); assert.deepEqual(s.asked, [s.ids[2]]);
  now += MIN; assert.equal(KS.saveAccount({ id: s.acc, password: 'Renewed#Common-2' }, { by: 'own' }).ok, true); x.open(); const r = await p; assert.deepEqual([r.refusedHere, r.accountStopped], [undefined, undefined]); assert.deepEqual(s.listed(), []); assert.equal(s.here(s.ids[0]), null); assert.equal(s.stop(), null);
  const n = stage(6); await n.all(); for (const i of [5, 4, 3]) n.answer.set(n.ids[i], { ok: false, kind: 'not-askable' }); await refuse(n); assert.deepEqual(n.asked, [5, 4, 3, 2].map((i) => n.ids[i])); assert.equal(n.stop(), null); assert.ok(n.here(n.ids[0]));
  const mute = console.warn; console.warn = () => {}; try { const b = stage(3, { maint: async () => { throw new Error('판정기가 깨짐'); } }); await b.all(); await refuse(b); assert.deepEqual(b.asked, []); assert.ok(b.stop()); assert.equal(b.here(b.ids[0]), null); } finally { console.warn = mute; }
});

test('확인한 결과도 근거다 — 통한 시각을 새로 적고 · 닿지 않은 서버는 뒤로 · 거부한 서버는 버린다 · 동시 수집에서 닿지 않은 서버도 뒤로 · 한꺼번에 답을 못 받은 서버는 모두 버린다', async () => {
  const s = stage(3); await s.go(s.ids[1]); now += 23 * HOUR; await refuse(s, 0); assert.deepEqual(s.asked, [s.ids[1]]); now += 2 * HOUR; await refuse(s, 2); assert.deepEqual(s.asked, [s.ids[1]]); assert.equal(s.stop(), null, '확인으로 통한 지 2시간이다');
  const f = stage(4); for (const i of [1, 2, 3]) await f.go(f.ids[i]); f.answer.set(f.ids[3], { ok: false, kind: 'connect' }); await refuse(f, 0); assert.deepEqual(f.asked, [f.ids[3], f.ids[2]]); await refuse(f, 2); assert.deepEqual(f.asked, [f.ids[1]], '방금 닿지 않은 서버보다 먼저'); assert.equal(f.stop(), null);
  const d = stage(4); for (const i of [1, 2]) await d.go(d.ids[i]); d.answer.set(d.ids[2], { ok: false, kind: 'auth-rejected' }); await refuse(d, 0); assert.equal(d.stop().server, nameOf(d.ids[2])); assert.equal(ST.clearAccountStop(d.acc, { by: 'own' }).ok, true); await refuse(d, 3); assert.deepEqual(d.asked, [d.ids[1]], '앞에서 거부한 서버로는 묻지 않는다'); assert.equal(d.stop(), null);
  const q = stage(4); await q.all(); await q.go(q.ids[3], { result: { ok: false } }); await refuse(q, 0); assert.deepEqual(q.asked, [q.ids[2]]);
  const w = stage(5); await w.all(); const x = gate(); const lost = [2, 3].map((i) => w.go(w.ids[i], slow(x.until))); await tick(); assert.equal(w.sent.length, 2, '함께 나갔다'); x.open(); await Promise.all(lost); assert.equal((await w.go(w.ids[1])).ok, true); for (const i of [1, 2, 3, 4]) w.answer.set(w.ids[i], { ok: false, kind: 'connect' }); await refuse(w, 0); assert.deepEqual(w.asked, [w.ids[1], w.ids[4]]);
});

test('이 서버만의 비밀번호로 통했다 — 그 값이 공통 비밀번호와 같고 거부보다 늦게 시작했을 때만 거부 기록을 지운다', async () => {
  const s = stage(3); await s.all(); const early = T.loginStart(); await refuse(s, 0); const [b] = s.ids; assert.ok(s.here(b)); const line = (password) => assert.equal(BM.putBmServerSplits([{ sid: b, acct: s.acc, login: 'monitor', password, expectAddr: addrOf(raw(b)) }], { by: 'user' }).ok, true);
  line('Own#Pw-30001'); assert.equal(T.noteLineOk(raw(b), s.acc, T.loginStart()), false); assert.ok(s.here(b), '공통 비밀번호가 통한 것이 아니다');
  line(PW); assert.equal(T.noteLineOk(raw(b), s.acc, early), false); assert.ok(s.here(b), '거부보다 먼저 나간 로그인'); assert.equal(T.noteLineOk(raw(b), s.acc, T.loginStart()), true); assert.equal(s.here(b), null);
});

test('법인 사용 중지 — 서버의 법인 · 계정의 법인 어느 쪽이든 · 상태 파일을 못 읽으면 막는다 · 판을 모르는 결과는 근거가 아니다', async () => {
  const s = stage(2); const srv = { host: '10.9.254.9', port: 22, vcenterId: 'vcB', credAccountId: s.acc }; assert.equal(REFS.corpStopOf(srv), '');
  for (const c of ['vcA', 'vcB']) { assert.equal(ST.setCorpStop(c, { by: 'own', reason: '시험' }).ok, true); try { assert.equal(REFS.corpStopOf(srv), 'account-corp-stopped', c); } finally { ST.clearCorpStop(c, { by: 'own' }); } } assert.equal(REFS.corpStopOf(srv), '');
  const F = path.join(DIR, 'ssh-access-state.json'); const good = fs.readFileSync(F); const mute = console.error; const mw = console.warn; console.error = () => {}; console.warn = () => {};
  try { fs.writeFileSync(F, '{'); ST._resetSshAccessStateForTest(); assert.equal(REFS.corpStopOf(srv), 'account-state-unreadable'); assert.equal((await import('../src/sshaccess/outcome.js')).stoodAt(s.acc, s.ver()), false, '못 읽는 것은 이미 멈춘 것이 아니다'); } finally { console.error = mute; console.warn = mw; for (const f of fs.readdirSync(DIR)) if (f.startsWith('ssh-access-state.json')) fs.rmSync(path.join(DIR, f)); fs.writeFileSync(F, good); ST._resetSshAccessStateForTest(); }
  const r = await noteCredOutcome({ ...s.resolved(s.ids[1]), credVersion: undefined }, { ok: true, feature: 'conn-test', trigger: 'manual', started: T.loginStart() }); assert.deepEqual([r.recorded, r.latest], [true, undefined]); await refuse(s, 0); assert.deepEqual(s.asked, []); assert.ok(s.stop());
});

/* ── 답을 주지 않는 서버 ─────────────────────────────────────── */
const silent = { ok: false, code: 'connect', passwordSent: true };
test('답 모름 하나 뒤의 거부는 한 번 확인한다 — 통하면 그 서버만 멈추고 셈이 비워진다 · 정말 틀렸으면 모두 세 번에서 멈춘다 · 확인이 비밀번호를 보내는 것은 한 대뿐', async () => {
  const s = stage(6); await s.all(); now += 5 * MIN; await s.hand(s.ids[3], silent); s.pw.set(s.ids[3], 'x'); await s.hand(s.ids[3], { rejected: true }); assert.deepEqual(s.asked, [s.ids[5]]); assert.equal(s.stop(), null); assert.deepEqual(s.listed(), [s.ids[3]]);
  assert.equal(T.noteSent(raw(s.ids[1]), s.acc, s.ver(), T.loginStart()), 1, '확인이 통해 셈이 비워졌다');
  const w = stage(6); await w.all(); now += 5 * MIN; for (const id of w.ids) w.pw.set(id, 'x'); await w.hand(w.ids[3], silent); await w.go(w.ids[0]); assert.equal(1 + w.wrong(), 3); assert.equal(w.stop().first, nameOf(w.ids[0])); for (const id of w.ids) await w.go(id); assert.equal(1 + w.wrong(), 3);
  // 물어본 서버가 답이 없으면 셈에 자리가 남아도 다른 서버로 넘어가지 않는다 — 확인 하나는 로그인 하나다
  const o = stage(5); await o.all(); now += 5 * MIN; o.answer.set(o.ids[4], { ok: false, kind: 'connect', passwordSent: true }); await refuse(o); assert.deepEqual(o.asked, [o.ids[4]]); assert.equal(o.stop().cause, 'timeout');
  // 닿지 않는 서버를 돌아보는 사이 다른 접속이 답을 못 받아 자리가 찼다
  const f = stage(6); await f.all(); now += 5 * MIN; f.answer.set(f.ids[5], async () => { for (const i of [1, 2]) T.noteSent(raw(f.ids[i]), f.acc, f.ver(), T.loginStart()); return { ok: false, kind: 'connect' }; }); await refuse(f); assert.deepEqual(f.asked, [f.ids[5]]); assert.ok(f.stop());
});

test('답을 주지 않은 서버는 30분 쉰다 — 사람이 눌러 본 것도 · 다른 서버의 수집이 셈을 비운다 · 새 비밀번호 · 정지 풀기 · 그 서버로 통함이면 바로 다시 붙는다', async () => {
  const s = stage(4); await s.all(); now += 5 * MIN; const [a, b] = s.ids; s.pw.set(a, PW); for (let i = 0; i < 2; i += 1) await s.hand(a, silent);
  const r = []; for (const id of s.ids) r.push(await s.go(id, id === a ? { result: { ok: false, passwordSent: true } } : {})); assert.deepEqual(r.map((x) => x.gated || !!x.ok), ['account-login-unknown', true, true, true]); assert.equal(s.stop(), null, '맞는 비밀번호다'); assert.ok(b);
  now += G.SERVER_SENT_HOLD_MS - 1; assert.equal((await s.go(a)).gated, 'account-login-unknown'); now += 1; assert.equal((await s.go(a)).ok, true, '30분이 지났다');
  await s.hand(a, silent); assert.equal((await s.go(a)).gated, 'account-login-unknown'); assert.equal((await s.hand(a, { ok: true })).counted, true); assert.equal((await s.go(a)).ok, true, '사람의 로그인이 통했다');
  const early = T.loginStart(); await s.hand(a, silent); T.noteOk(s.resolved(a), s.acc, s.ver(), early); assert.equal((await s.go(a)).gated, 'account-login-unknown', '그보다 먼저 시작한 성공은 풀지 않는다');
  T.stopAccount(s.acc, s.ver(), { server: 'z' }); ST.clearAccountStop(s.acc, { by: 'own' }); assert.equal((await s.go(a)).ok, true, '사람이 풀었다');
  await s.hand(a, silent); assert.equal(KS.saveAccount({ id: s.acc, password: 'Next#Common-9' }, { by: 'own' }).ok, true); for (const id of s.ids) s.pw.set(id, 'Next#Common-9'); assert.equal((await s.go(a)).ok, true, '새 비밀번호');
  now -= HOUR; await s.hand(a, silent); now -= HOUR; assert.equal((await s.go(a)).ok, true, '시계가 뒤로 갔으면 쉬지 않는다');
  // 답이 없다가 거부했다 — 사람이 ‘거부한 서버 다시 시도’ 를 누르면 바로 붙는다(앞의 쉼이 남아 있지 않다)
  const q = stage(3); await q.all(); now += 5 * MIN; const c = q.ids[0]; await q.hand(c, silent); assert.equal((await q.hand(c, { rejected: true })).refusedHere, true); assert.equal(SVC.retryRefused({ accountId: q.acc, by: 'own' }).cleared, 1); assert.equal((await q.go(c)).ok, true);
  // 방금 다른 서버로 통한 비밀번호의 동시 수집에서 답이 없던 것은 쉬게 하지 않는다(탐침 · 사람이 누른 것만)
  await q.all(); await q.go(c, { result: { ok: false, passwordSent: true } }); assert.equal(T.hungAt(q.acc, q.ver(), c), false); assert.equal((await q.go(c)).ok, true);
});

test('방금 다른 서버로 통한 비밀번호의 동시 수집에서 답이 없던 서버(8E-1 — 주기마다 같은 비밀번호가 갔다) — 통하지 않은 채 또 답이 없으면 그 서버만 30분 쉰다 · 함께 나간 것은 한 번 · 계정의 셈은 예전 그대로 · 사람이 누른 수집은 쉬지 않는다', async () => {
  const none = { result: { ok: false, passwordSent: true } }; const s = stage(3); const [a, b, c] = s.ids; const hung = () => T.hungAt(s.acc, s.ver(), a); const said = (r) => r.gated || (r.ok ? 'ok' : 'none');
  const cycle = async (o = none) => { now += 10 * MIN; const r = [await s.go(b), await s.go(a, o), await s.go(c)]; assert.deepEqual([said(r[0]), said(r[2]), s.stop()], ['ok', 'ok', null]); return said(r[1]); }; const REST = 'account-login-unknown';
  const seen = []; for (let i = 0; i < 9; i += 1) seen.push(await cycle()); assert.deepEqual(seen, ['none', 'none', REST, REST, 'none', REST, REST, 'none', REST]);
  now += 30 * MIN; assert.deepEqual([await cycle({}), await cycle(), await cycle({}), await cycle(), hung()], ['ok', 'none', 'ok', 'none', false], '사이에 통했으면 이어진 것이 아니다'); assert.deepEqual([await cycle(), hung()], ['none', true]);
  assert.equal(said(await s.go(a, { ...none, manual: true })), 'none', '사람이 누른 수집'); assert.deepEqual([hung(), said(await s.go(a))], [true, REST]); assert.equal(said(await s.go(a, { manual: true })), 'ok'); assert.deepEqual([hung(), said(await s.go(a))], [false, 'ok'], '통했다');
  // 두 수집이 함께 보낸 것은 한 번이다(한 번의 멈춤) · 앞의 답 없음을 본 뒤에 보낸 것이 두 번째다
  await s.go(b); const x = gate(); const y = gate(); const pair = [s.go(a, { ...none, until: x.until }), s.go(a, { ...none, until: y.until })]; await tick(); x.open(); await pair[0]; y.open(); await pair[1]; assert.equal(hung(), false); await s.go(b); const w = gate(); const late = s.go(a, { ...none, until: w.until }); await tick(); await s.go(a, none); assert.equal(hung(), true); w.open(); await late; assert.equal(hung(), true, '늦게 돌아온 옛 답이 쉼을 풀지 않는다');
  // 계정의 셈 — 한 번 열린 동시 수집에서 답이 없던 것은 몇 대든 하나다 · 정지는 사람이 눌러도 그대로다
  const q = stage(4); for (const want of [false, true]) { now += 10 * MIN; await q.go(q.ids[0]); const z = gate(); const three = q.ids.slice(1).map((id) => q.go(id, { ...none, until: z.until })); await tick(); z.open(); await Promise.all(three); assert.deepEqual([T.sentSoFar(q.acc, q.ver()), q.stop()], [1, null]); assert.deepEqual(q.ids.map((id) => T.hungAt(q.acc, q.ver(), id)), [false, want, want, want], '쉬는 것은 서버마다 센다'); }
  T.stopAccount(q.acc, q.ver(), { server: 'z' }); assert.equal((await q.go(q.ids[1], { manual: true })).gated, 'account-stopped');
});

test('닿지 않는 서버가 이어진 수(8E-5) — 세는 것은 닿지 않은 탐침뿐이고, 지우는 것은 비밀번호를 보낸 로그인의 답(통함 · 거부 · 답 없음)뿐이다: 보내지 않은 서버는 세지도 지우지도 않는다 · 함께 나가 있다가 늦게 돌아온 접속도 같다', async () => {
  const off = { result: { ok: false } }; const un = (o = {}) => () => ({ result: LM.markPwUnsent({ ok: false, ...o }) }); const mute = { result: { ok: false, passwordSent: true } }; const no = () => ({ result: { ok: false, authFailed: true } });
  // 이어진 셋이면 다음 접속은 쉰다 — 닿지 않은 둘 뒤에 x, 그 뒤에 닿지 않은 하나. x 가 연속을 지웠으면 다음 접속은 나간다(통한 뒤의 ‘빠른 길’ 은 61초 뒤에 닫힌다)
  const next = async (s) => { now += 61_000; await s.go(s.ids[3], off); const r = await s.go(s.ids[4]); return r.gated || r.ok; }; const REST = 'account-probe-unreached';
  for (const [name, x, want] of [['비밀번호를 보내지 않음', un(), REST], ['묻지 않고 거부', un({ authFailed: true }), REST], ['답 없음', () => mute, true], ['거부', no, true], ['통함', () => ({}), true]]) {
    const s = stage(5); await s.all(); now += 10 * MIN; for (const id of s.ids.slice(0, 2)) await s.go(id, off); await s.go(s.ids[2], x()); assert.equal(await next(s), want, `탐침 · ${name}`); assert.equal(s.stop(), null);
    if (x() === mute) continue;   // 함께 나간 접속의 답 없음은 ‘빠른 길’ 만 닫는다(예전 그대로)
    const q = stage(5); await q.all(); now += 10 * MIN; await q.go(q.ids[0]); const g = gate(); const late = q.go(q.ids[2], { ...x(), until: g.until }); await tick(); await q.go(q.ids[1], mute);   // 답 없음이 ‘빠른 길’ 을 닫는다 — 다음부터는 탐침이다
    for (const id of [q.ids[3], q.ids[0]]) await q.go(id, off); g.open(); await late; assert.equal(await next(q), want, `함께 나간 접속 · ${name}`); assert.equal(q.stop(), null);
  }
});

test('고르기 — 통하는 데 오래 걸린 서버는 뒤로 · 셋째는 차례의 가운데에서 · 정비 창을 읽는 사이 거부한 서버에는 묻지 않는다', async () => {
  const s = stage(4); await s.all(); const x = gate(); const p = s.go(s.ids[3], { until: x.until }); await tick(); now += 14_000; x.open(); await p; now += 5 * MIN; await refuse(s); assert.deepEqual(s.asked, [s.ids[2]]);
  const q = stage(4); await q.all(); const y = gate(); const p2 = q.go(q.ids[3], { until: y.until }); await tick(); now += 7_000; y.open(); await p2; now += 5 * MIN; await refuse(q); assert.deepEqual(q.asked, [q.ids[3]], '7초는 느린 것이 아니다');
  const z = stage(5); await z.all(); await z.go(z.ids[4], { result: { ok: false } }); const k = gate(); const p3 = z.go(z.ids[3], { until: k.until }); await tick(); now += 14_000; k.open(); await p3; for (const i of [1, 2]) z.answer.set(z.ids[i], { ok: false, kind: 'connect' }); await refuse(z); assert.deepEqual(z.asked.slice(0, 2), [z.ids[2], z.ids[1]]); assert.equal(z.asked[2], z.ids[3], '닿지 않은 적이 있는 서버보다는 앞');
  const f = stage(10); await f.all(); now += 5 * MIN; for (const i of [7, 8, 9]) f.answer.set(f.ids[i], { ok: false, kind: 'connect' }); await refuse(f); assert.deepEqual(f.asked.slice(0, 2), [f.ids[9], f.ids[8]]); assert.ok(f.ids.indexOf(f.asked[2]) < 7 && f.ids.indexOf(f.asked[2]) > 1, String(f.ids.indexOf(f.asked[2]))); assert.equal(f.stop(), null);
  // 첫 후보에 붙어 보는 사이 다음 후보가 거부했다 — 차례에 남아 있어도 건너뛴다
  const w = stage(4); await w.all(); now += 5 * MIN; const hold = gate(); w.answer.set(w.ids[3], async () => { await hold.until; return { ok: false, kind: 'connect' }; }); for (const i of [0, 2]) w.pw.set(w.ids[i], 'x'); const r1 = w.go(w.ids[0]); await tick(); const r2 = w.hand(w.ids[2], { rejected: true }); hold.open(); await r1; await r2; assert.deepEqual([w.asked.slice(0, 2), w.stop(), w.listed()], [[w.ids[3], w.ids[1]], null, [w.ids[0], w.ids[2]].sort()]);
  const g = gate(); let reads = 0; const m = stage(4, { maint: async () => { reads += 1; await g.until; return () => false; } }); await m.all(); now += 5 * MIN; m.pw.set(m.ids[0], 'x'); m.pw.set(m.ids[3], 'x'); const r0 = m.go(m.ids[0]); await tick(); assert.equal(reads, 1); const r3 = m.hand(m.ids[3], { rejected: true, started: 0 }); g.open(); await r0; await r3; assert.equal(m.asked[0], m.ids[2]); assert.ok(!m.asked.includes(m.ids[3])); assert.equal(m.stop(), null);
});

test('고르기 — 정비 창이 거의 모든 서버를 덮어도 한 번만 줄 세우고 쉬면서 끝까지 본다', async () => {
  let looks = 0; const s = stage(40, { maint: async () => (sid) => { looks += 1; return sid !== s.ids[1]; } }); await s.all(); now += 5 * MIN; const sort = Array.prototype.sort; let sorts = 0; Array.prototype.sort = function (...a) { if (this.length > 30 && Array.isArray(this[0]) && s.ids.includes(this[0][0])) sorts += 1; return sort.apply(this, a); };
  const real = performance.now; let t = 0; let turns = 0; let on = true; const spin = () => { turns += 1; if (on) setImmediate(spin); }; setImmediate(spin); performance.now = () => { t += 6; return t; };
  try { await refuse(s); } finally { performance.now = real; Array.prototype.sort = sort; on = false; } assert.deepEqual(s.asked, [s.ids[1]]); assert.equal(s.stop(), null); assert.equal(looks, 39); assert.equal(sorts, 2, '정비 창을 읽기 전과 뒤'); assert.ok(turns >= 10, `쉰 횟수 ${turns}`);
});

test('확인 로그인은 비밀번호를 보내기까지 8초만 기다린다(보낸 뒤에는 로그인 시한 그대로) · 말없는 서버에는 비밀번호가 나가지 않는다 · WinRM 은 로그인된 뒤의 실패를 통한 것으로 본다', async (t) => {
  const net = await import('node:net'); const L = await import('../src/sshaccess/loginOnce.js'); const open = new Set(); const mute = net.createServer((c) => { open.add(c); c.on('error', () => {}); }); await new Promise((r) => mute.listen(0, '127.0.0.1', r)); t.after(() => { for (const c of open) c.destroy(); mute.close(); });
  const at = { host: '127.0.0.1', port: mute.address().port, os: 'linux', vcenterId: 'vcA' }; const cand = { username: 'monitor', password: PW, corps: [] };
  const t0 = Date.now(); const r = await L.loginOnce(at, { candidate: cand, helloMs: 300 }); assert.deepEqual([r.ok, r.kind, r.passwordSent, r.loggedIn], [false, 'connect', undefined, undefined]); assert.ok(Date.now() - t0 < 3_000);
  const w = await L.loginOnce({ ...at, os: 'windows' }, { candidate: cand, via: 'winrm', port: at.port, helloMs: 300 }); assert.deepEqual([w.ok, w.passwordSent], [false, undefined]); assert.ok(Date.now() - t0 < 6_000);
  // 보낸 뒤에 늦게 답하는 서버는 끊지 않는다
  const s = boxStage(2); BOX[1].hold = gate(); setTimeout(() => BOX[1].hold.open(), 900); const ok = await L.loginOnce(raw(s.ids[1]), { candidate: cand, helloMs: 500 }); BOX[1].hold = null; assert.equal(ok.ok, true, ok.reason);
  // 등록된 말없는 서버로 확인하러 갔다 — 8초 뒤 다음 서버로
  const q = stage(3, { real: true, host: (i) => (i === 2 ? { host: '127.0.0.1', port: at.port } : { host: BOX[i].host, port: BOX[i].port }) }); for (const id of q.ids) await q.go(id); const t1 = Date.now(); BOX[0].pw = 'x'; const j = await q.hand(q.ids[0], { rejected: true }); const took = Date.now() - t1; assert.equal(j.by, nameOf(q.ids[1]), JSON.stringify(j)); assert.ok(took >= L.HELLO_MS - 200 && took < L.HELLO_MS + 4_000, `${took}ms`); assert.equal(q.stop(), null);
});

test('WinRM 확인 — 비밀번호는 통했는데 셸을 못 만든 서버(SOAP Fault)는 통한 것이다 · 틀린 비밀번호는 거부', async (t) => {
  const { fakeWinrm } = await import('./_fakeWinrm.js'); const L = await import('../src/sshaccess/loginOnce.js'); const F = await fakeWinrm({ faultOnCreate: true, accounts: { 'corp\\svc': 'Right-1' } }); t.after(() => F.close());
  const one = (password) => L.loginOnce({ host: '127.0.0.1', port: 22, os: 'windows', vcenterId: 'vcA' }, { candidate: { username: 'CORP\\svc', password, corps: [] }, via: 'winrm', port: F.port, helloMs: 5_000 });
  const r = await one('Right-1'); assert.deepEqual([r.ok, r.kind, r.loggedIn, r.passwordSent], [false, 'connect', true, undefined], JSON.stringify(r)); assert.deepEqual(F.st.auths, ['ok']);
  const x = await one('Wrong-1'); assert.equal(x.kind, 'auth-rejected'); assert.equal(x.loggedIn, undefined);
  // 비밀번호를 받은 뒤 늦게 답하는 서버 — 보내기까지의 시한(helloMs)이 그 뒤를 끊지 않는다(끊으면 판정을 모르는 채 전체가 멈춘다)
  const S = await fakeWinrm({ faultOnCreate: true, authDelayMs: 1_200, accounts: { 'corp\\svc': 'Right-1' } }); t.after(() => S.close());
  const y = await L.loginOnce({ host: '127.0.0.1', port: 22, os: 'windows', vcenterId: 'vcA' }, { candidate: { username: 'CORP\\svc', password: 'Right-1', corps: [] }, via: 'winrm', port: S.port, helloMs: 800 }); assert.deepEqual([y.loggedIn, y.passwordSent], [true, undefined], JSON.stringify(y));
});

test('연결 시험의 말 — 되돌리면 그 서버가 바꾸기 전에 그 공통 비밀번호로 붙고 있었는지로 갈린다(멈춘 것이 없으면 멈췄다고 하지 않는다)', async () => {
  const s = boxStage(4); const [a, b, c] = s.ids; for (const id of s.ids) await s.go(id); BOX[1].pw = 'Other#Pw-1'; const HERE = /이 서버만 멈췄습니다/; const NOT = /(이 서버가 이 계정을 거부했습니다|거부됐습니다\(다시 시도하지 않습니다\))\. (같은 비밀번호로 [^.]+ 로그인되므로 )?계정은 멈추지 않았습니다\./;
  const at = (id) => addrOf(raw(id)); const same = await SVC.chooseServerAccount({ serverId: b, accountId: s.acc, expectAddr: at(b), by: 'own' }); assert.equal(same.reverted, true); assert.match(same.reason, HERE); assert.doesNotMatch(same.reason, NOT); assert.ok(s.here(b)); assert.equal(SVC.retryRefused({ accountId: s.acc, by: 'own' }).cleared, 1);
  // 자기 비밀번호로 붙던 서버에 이 계정을 골라 봤다 — 되돌리므로 멈춘 것이 없다
  assert.equal(BM.saveBmServer({ ...raw(b), credRef: '', username: 'root', password: 'Own#Root-1' }).ok, true); assert.equal(raw(b).credRef || '', ''); const other = await SVC.chooseServerAccount({ serverId: b, accountId: s.acc, expectAddr: at(b), by: 'own' }); assert.equal(other.code, 'test-failed', JSON.stringify(other)); assert.equal(other.reverted, true); assert.match(other.reason, /공통 계정의 로그인이 거부됐습니다\(다시 시도하지 않습니다\)\. 같은 비밀번호로 ‘[^’]+’ 에는 로그인되므로 계정은 멈추지 않았습니다\.$/); assert.doesNotMatch(other.reason, HERE); assert.equal(raw(b).credRef || '', ''); assert.equal(s.stop(), null);
  // 키를 고정한 서버를 ‘한 대로 다시 확인’ — 공통 비밀번호가 나가지만 그 서버의 수집은 키로 붙는다
  const K = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const k = KS.addKey({ name: `k-${s.acc}`, privateKey: K, corp: 'vcA' }, { by: 'own' }); assert.equal(k.ok, true, JSON.stringify(k));
  const set = BM.setBmServerKeyRef(c, k.key.id, { expectAddr: at(c) }); assert.equal(set.ok, true, JSON.stringify(set)); BOX[2].pw = 'Other#Pw-2'; const v = await SVC.verifyAccount({ accountId: s.acc, serverId: c, by: 'own' }); assert.equal(v.kind, 'auth-rejected', JSON.stringify(v)); assert.match(v.reason, NOT); assert.doesNotMatch(v.reason, HERE); assert.equal(s.stop(), null); assert.ok(a);
  // 물려받기로 되돌리기 — 같은 계정이어도 지금은 키로 붙는다: 아무것도 바뀌지 않는다 · 새 비밀번호를 확인할 서버의 후보에서도 뒤다(빼지는 않는다)
  assert.equal(SVC.retryRefused({ accountId: s.acc, by: 'own' }).ok, true); assert.equal(BM.saveBmServer({ ...raw(c), password: '', os: 'linux' }).ok, true); assert.equal(raw(c).keyRef, k.key.id); assert.equal(ST.setAssign('vcA', 'linux', { account: s.acc, auth: '' }, { by: 'own' }).ok, true); const row = (await s.view()).servers.find((x) => x.id === c); const ap = await SVC.approveInherit({ ids: [c], expectAddrs: { [c]: row.addr }, expectKeys: { [c]: row.inheritKey }, clearOwn: true, by: 'own' }); assert.equal(ap.code, 'verify-failed', JSON.stringify(ap)); assert.match(ap.reason, NOT); assert.doesNotMatch(ap.reason, HERE); assert.equal(raw(c).keyRef, k.key.id); assert.equal(ST.setAssign('vcA', 'linux', null, { by: 'own' }).ok, true);
  assert.equal(BM.setBmServerKeyRef(a, k.key.id, { expectAddr: at(a) }).ok, true); const nv = await SVC.saveAccountChecked({ input: { id: s.acc, name: KS.accountById(s.acc).name, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: 'New#Common-1' }, by: 'own' }); assert.equal(nv.code, 'need-verify', JSON.stringify(nv)); assert.deepEqual(nv.candidates.map((x) => x.id), [s.ids[3], a, c]);
  // ‘법인 기본 키를 따름’ — 계정에 기본 키가 없어 공통 비밀번호로 붙어 보고, 거부하면 고정한 키로 되돌린다
  assert.equal(SVC.retryRefused({ accountId: s.acc, by: 'own' }).ok, true); const d = await SVC.chooseServerKey({ serverId: c, keyId: '', expectAddr: at(c), by: 'own' }); assert.equal(d.code, 'test-failed', JSON.stringify(d)); assert.equal(d.reverted, true); assert.match(d.reason, NOT); assert.doesNotMatch(d.reason, HERE); assert.equal(raw(c).keyRef, k.key.id); assert.equal(s.stop(), null);
});

test('연결 시험의 말 — 되돌리지도 못했으면 그 서버가 거부한 계정에 남아 접속하지 않는다고 말한다(전에 그 계정으로 붙던 서버에는 덧붙이지 않는다)', async () => {
  const F = path.join(DIR, 'bm-storage.json'); const s = boxStage(3); for (const id of s.ids) await s.go(id); const [a, b] = s.ids; BOX[1].pw = 'Other#Pw-3'; const LEFT = /그 공통 계정에 남아 있어 접속하지 않습니다/;
  // 로그인하는 사이 등록부 파일에 쓸 수 없게 된다
  const broken = async (id) => { BOX[1].hold = gate(); const p = SVC.chooseServerAccount({ serverId: id, accountId: s.acc, expectAddr: addrOf(raw(id)), by: 'own' }); await wait(700); fs.renameSync(F, `${F}.keep`); fs.mkdirSync(path.join(F, 'x'), { recursive: true }); BOX[1].hold.open(); try { return await p; } finally { BOX[1].hold = null; fs.rmSync(F, { recursive: true, force: true }); fs.renameSync(`${F}.keep`, F); } };
  assert.equal(BM.saveBmServer({ ...raw(b), credRef: '', username: 'root', password: 'Own#Root-2' }).ok, true); const r = await broken(b); assert.deepEqual([r.code, r.reverted], ['test-failed', false], JSON.stringify(r)); assert.match(r.reason, LEFT); assert.equal(raw(b).credRef, s.acc); assert.ok(a);
  assert.equal(SVC.retryRefused({ accountId: s.acc, by: 'own' }).cleared, 1); const r2 = await broken(b); assert.equal(r2.reverted, false, JSON.stringify(r2)); assert.match(r2.reason, /이 서버만 멈췄습니다/); assert.doesNotMatch(r2.reason, LEFT);
});

test('사람이 누른 로그인에 답이 없었다 — 그 서버의 수집이 쉰다고 말한다(지금 쓰지 않는 계정이면 쉰다고 하지 않는다 · 계정이 멈춰 있으면 정지가 먼저다)', async () => {
  const s = stage(3); await s.all(); const [a] = s.ids; const { outcomeText } = await import('../src/sshaccess/outcome.js'); const n = await s.hand(a, silent); assert.deepEqual([n.unsure, n.resting], [true, true]); assert.match(outcomeText(n), /비밀번호를 보낸 뒤 답을 받지 못했습니다\(거부였을 수 있음\)\. 이 서버의 수집은 최대 30분 쉽니다/); assert.doesNotMatch(outcomeText(n, { uses: false }), /쉽니다/); assert.equal((await s.go(a)).gated, 'account-login-unknown');
  const held = s.resolved(s.ids[1]); T.stopAccount(s.acc, s.ver(), { server: 'z' }); const m = await noteCredOutcome(held, { feature: 'conn-test', started: T.loginStart(), ...silent }); assert.deepEqual([m.unsure, m.resting], [true, undefined]); assert.equal((await noteCredOutcome(held, { feature: 'conn-test', started: T.loginStart(), ok: false })).unsure, undefined, '닿지 않은 것은 보낸 것이 아니다');
  // 셋째 답 없음이면 계정을 멈춘다 — 문을 지난 접속과 같은 끝(그러지 않으면 다음 수집이 네 번째를 보낸다)
  const q = stage(4); for (const i of [0, 1]) assert.equal((await q.hand(q.ids[i], silent)).accountStopped, undefined); const third = await q.hand(q.ids[2], silent); assert.deepEqual([third.unsure, third.accountStopped, third.resting], [true, true, undefined]); assert.match(outcomeText(third), /답을 받지 못했습니다.*모두 멈췄습니다/); assert.equal(q.stop().cause, 'timeout'); assert.equal((await q.go(q.ids[3])).gated, 'account-stopped'); assert.equal(q.sent.length, 0);
  // 실제 연결 시험의 글
  const b = boxStage(1); BOX[0].drop = true; const r = await SVC.testSavedServer({ serverId: b.ids[0], by: 'own' }); BOX[0].drop = false; assert.equal(r.ok ?? r.test?.ok, false, JSON.stringify(r)); assert.match(JSON.stringify(r), /이 서버의 수집은 최대 30분 쉽니다/);
  // 키 고르기 — 이 서버만의 비밀번호를 쓰는 서버는 공통 비밀번호로 붙지 않는다
  const own = (SVC.serverKeyCandidates(b.ids[0])).corpDefault; assert.equal(own.ownLine, ''); assert.equal(BM.putBmServerSplits([{ sid: b.ids[0], acct: b.acc, login: 'monitor', password: 'Own#Line-1', expectAddr: addrOf(raw(b.ids[0])) }], { by: 'rotate' }).ok, true); assert.equal((SVC.serverKeyCandidates(b.ids[0])).corpDefault.ownLine, 'own');
  const o = raw(b.ids[0]); assert.equal(BM.saveBmServer({ ...o, split: undefined, password: '', port: o.port + 1 }).ok, true); assert.equal(BM.setBmServerCredRef(b.ids[0], b.acc, { expectAddr: addrOf(raw(b.ids[0])) }).ok, true); assert.equal(SVC.serverKeyCandidates(b.ids[0]).corpDefault.ownLine, 'missing', '주소가 바뀌어 값을 잃은 줄');
});

test('평소에도 닿기까지 오래 걸리던 서버로 물을 때는 로그인 시한만큼 기다린다 — 그런 서버뿐인 계정이 한 서버의 거부로 모두 멈추지 않게', async () => {
  // 어느 서버로 물을 때 얼마나 기다리는가 — 통하는 데 걸린 시간이 정한다
  const seen = []; const s = stage(3); G._resetAccountGateForTest({ now: () => now, ask: async (id, _a, _v, _via, o) => { seen.push(o?.took); return { ok: true }; } }); const took = async (id, ms) => { const st = T.loginStart(); now += ms; T.noteOk(s.resolved(id), s.acc, s.ver(), st); };
  await took(s.ids[0], 9_000); assert.equal((await s.hand(s.ids[2], { rejected: true })).refusedHere, true); await took(s.ids[1], 300); await took(s.ids[2], 300); assert.equal((await s.hand(s.ids[0], { rejected: true })).refusedHere, true); assert.deepEqual(seen, [9_000, 300]);
  // 실제 SSH — 첫 답이 8초를 넘는 서버: 평소 빠르던 서버로 알면 비밀번호를 보내지 않고 끊고, 오래 걸리던 서버로 알면 기다려 통한다
  const b = boxStage(2); BOX[0].slowHello = BOX[1].slowHello = 9_000; const C = await import('../src/sshaccess/loginOnce.js'); const [fast, slow] = await Promise.all([C.confirmLogin(b.ids[0], b.acc, b.ver()), C.confirmLogin(b.ids[1], b.acc, b.ver(), 'ssh', { took: 9_000 })]); BOX[0].slowHello = BOX[1].slowHello = 0;
  assert.deepEqual([fast.ok, !!fast.passwordSent, BOX[0].seen], [false, false, 0], JSON.stringify(fast)); assert.equal(slow.ok, true, JSON.stringify(slow));
  const env = process.env.BMSTOR_SSH_TIMEOUT_MS; try { process.env.BMSTOR_SSH_TIMEOUT_MS = '60000'; assert.deepEqual([0, 300, 6_000, 16_000, 50_000].map((x) => C.helloFor(x)), [8_000, 8_000, 9_000, 24_000, 60_000]); } finally { if (env === undefined) delete process.env.BMSTOR_SSH_TIMEOUT_MS; else process.env.BMSTOR_SSH_TIMEOUT_MS = env; } assert.equal(C.helloFor(50_000), 15_000);
});

test('늦게 돌아온 옛 답 — 그 뒤에 시작한 로그인이 같은 서버에 이미 통했으면 쉬게 하지 않고 근거도 버리지 않는다(다른 서버의 성공은 그 서버의 쉼을 막지 않는다)', async () => {
  const s = stage(3); await s.all(); const [a, b] = s.ids; const old = T.loginStart(); assert.equal((await s.go(a)).ok, true); T.noteSent(s.resolved(a), s.acc, s.ver(), old); assert.equal(T.hungAt(s.acc, s.ver(), a), false); assert.equal((await s.go(a)).ok, true);
  await s.hand(b, { rejected: true }); assert.equal(s.asked.at(-1), a, '통한 근거가 남아 확인하러 간다'); const o2 = T.loginStart(); const c = s.ids[2]; assert.equal((await s.go(a)).ok, true); T.noteSent(s.resolved(c), s.acc, s.ver(), o2); assert.equal(T.hungAt(s.acc, s.ver(), c), true);
});

test('진단 스냅샷 — 답이 없으면 수집이 쉰다고 말하고, 다시 눌러 로그인되면 바로 풀린다(명령만 거절돼도) · 로그인 시한은 수집 시한을 따른다', async () => {
  const P = await import('../src/bmusage/poller.js'); const RUN = await import('../src/bmusage/snapshot/run.js'); const s = stage(2); await s.all(); const [a] = s.ids; const tg = { key: 'TAG-SNAP', name: 'snap', vcenterId: 'vcA', paths: ['os'], osHost: s.resolved(a, 'bm-usage') };
  const db = { snapshotStoreAvailable: async () => true, snapshotCountSince: async () => 0, snapshotPrune: async () => 0, snapshotInsert: async () => ({ ok: true }) }; let ready = 0;
  const run = (ssh) => { RUN._resetSnapshotForTest(); return RUN.runSnapshotLocal({ target: tg, reason: '느린 서버 확인', settings: { snapshot: {} } }, { db: async () => db, withSsh: async (o, fn) => { ready = o.readyTimeout; return ssh(o, fn); }, withDeadline: (_ms, fn) => fn(new AbortController().signal), authOutcome: async (t, o) => P.recordOsAuthOutcome(t, o), authStop: async () => null, idrac: async () => null }); };
  const mute = async (o) => { o.onPasswordSent(); throw new Error('Timed out while waiting for handshake'); }; const denied = async (o, fn) => { o.onPasswordSent?.(); return fn({ exec: async () => { throw new Error('Unable to exec'); } }); }; const fine = async (o, fn) => { o.onPasswordSent?.(); return fn({ exec: async () => ({ stdout: '' }) }); };   // 비밀번호를 보낸 로그인을 흉내 낸다(알리지 않은 로그인은 비밀번호 판정이 아니다 — loginMark.js)
  for (const again of [denied, fine]) { const r = await run(mute); assert.equal(r.ok, false); assert.match(r.reason, /이 서버의 수집은 최대 30분 쉽니다/); assert.equal((await s.go(a)).gated, 'account-login-unknown'); const r2 = await run(again); assert.doesNotMatch(String(r2.reason || ''), /쉽니다/); assert.equal((await s.go(a)).ok, true); }
  assert.equal(ready, 15_000); const env = process.env.BMSTOR_SSH_TIMEOUT_MS; try { process.env.BMSTOR_SSH_TIMEOUT_MS = '30000'; await run(fine); assert.equal(ready, 30_000); } finally { if (env === undefined) delete process.env.BMSTOR_SSH_TIMEOUT_MS; else process.env.BMSTOR_SSH_TIMEOUT_MS = env; } assert.deepEqual([RUN.snapshotReadyMs({ BMSTOR_SSH_TIMEOUT_MS: '30000' }), RUN.snapshotReadyMs({ BMSTOR_SSH_TIMEOUT_MS: '60000' }), RUN.snapshotReadyMs({})], [30_000, RUN.SNAPSHOT_DEADLINE_MS - 5_000, 15_000]);
  // 문을 지난 로그인(집중 모니터링)의 성공은 여기서 세지 않는다 — 문이 이미 셌다
  await run(mute); P.recordOsAuthOutcome(tg, { ok: true, gated: true, started: T.loginStart() }); assert.equal(T.hungAt(s.acc, s.ver(), a), true);
});

test('되돌리지 못했을 때의 말은 지금 등록부로 정한다 — 그 사이 지웠거나 주소를 바꿨으면 ‘그 계정에 남아 있다’ 고 하지 않고 까닭을 말한다 · 로그인만 통한 확인의 글', async () => {
  const LEFT = /그 공통 계정에 남아 있어/; const s = boxStage(4); for (const id of s.ids) await s.go(id); const [a, b, c] = s.ids; const own = (id) => assert.equal(BM.saveBmServer({ ...raw(id), credRef: '', username: 'root', password: 'Own#Root-1' }).ok, true);
  const during = async (id, box, fn) => { own(id); box.pw = 'Other#Pw-9'; box.hold = gate(); const p = SVC.chooseServerAccount({ serverId: id, accountId: s.acc, expectAddr: addrOf(raw(id)), by: 'own' }); await wait(500); fn(id); box.hold.open(); const r = await p; box.hold = null; return r; };
  const moved = await during(a, BOX[0], (id) => { assert.equal(BM.saveBmServer({ ...raw(id), port: 2222, password: 'Own#Root-2' }).ok, true); }); const gone = await during(b, BOX[1], (id) => BM.removeBmServer(id));
  for (const r of [moved, gone]) { assert.deepEqual([r.code, r.reverted], ['test-failed', false], JSON.stringify(r)); assert.doesNotMatch(r.reason, LEFT); assert.match(r.reason, /되돌리지 못한 까닭: \S/); }
  // 로그인은 통했지만 명령이 거절됐다 — 비밀번호가 틀린 것처럼 말하지 않는다 · 멈춘 계정이면 정지가 그대로라고 말한다
  BOX[2].mute = true; let v = await SVC.verifyAccount({ accountId: s.acc, serverId: c, by: 'own' }); assert.match(v.reason, /로그인은 됐지만/); assert.doesNotMatch(v.reason, /정지는 그대로/); T.stopAccount(s.acc, s.ver(), { server: 'z' }); v = await SVC.verifyAccount({ accountId: s.acc, serverId: c, by: 'own' }); assert.match(v.reason, /비밀번호는 통했지만 확인을 끝내지 못해 계정 정지는 그대로입니다/); assert.ok(s.stop()); BOX[2].mute = false;
});

test('물어볼 차례 — 확인하는 사이 닿지 않는 것으로 드러난 서버는 뒤로 · 셋째는 닿을 만한 서버들의 가운데 · 전부터 닿지 않는 서버가 절반을 넘어도 통하는 서버를 찾는다', async () => {
  const down = { ok: false, kind: 'connect' };
  // 뒤의 셋이 방금 꺼졌다 — 첫 확인이 도는 사이 나가 있던 접속들이 ‘닿지 않음’ 으로 돌아온다
  let s = stage(5); await s.all(); const [a, alive, x, y, z] = s.ids; for (const id of [x, y]) s.answer.set(id, down); s.answer.set(z, () => { for (const id of [x, y]) T.noteMiss(s.resolved(id), s.acc, s.ver()); return down; }); s.pw.set(a, 'Rotated#Out-1'); await s.go(a);
  assert.deepEqual(s.asked, [z, alive]); assert.equal(s.stop(), null); assert.ok(s.here(a));
  // 모두 닿지 않는 것으로 드러나면 한 번 미룬 서버에도 끝까지 물어보고(세 대까지) 멈춘다
  s = stage(4); await s.all(); for (const id of s.ids.slice(1)) { s.answer.set(id, down); T.noteMiss(s.resolved(id), s.acc, s.ver()); } s.pw.set(s.ids[0], 'Rotated#Out-1'); await s.go(s.ids[0]); assert.equal(s.asked.length, 3); assert.ok(s.stop());
  // 14대 가운데 여덟은 전부터 닿지 않고, 가장 최근에 통한 둘이 방금 꺼졌다
  s = stage(14); await s.all(); for (const id of s.ids.slice(1, 9)) { s.answer.set(id, down); T.noteMiss(s.resolved(id), s.acc, s.ver()); } for (const id of s.ids.slice(12)) s.answer.set(id, down); s.pw.set(s.ids[0], 'Rotated#Out-1'); await s.go(s.ids[0]);
  assert.deepEqual(s.asked, [s.ids[13], s.ids[12], s.ids[10]], '9 · 10 · 11 의 가운데'); assert.equal(s.stop(), null);
});

test('느린 서버는 로그인까지 걸린 시간으로 가른다 — 로그인한 뒤에 오래 재는 수집은 느린 서버가 아니다 · 더 늦게 나간 로그인이 답을 받지 못했으면 그 서버로는 확인하러 가지 않는다', async () => {
  const s = stage(4); const slow = []; G._resetAccountGateForTest({ now: () => now, ask: async (id, _a, _v, _via, o) => { slow.push([id, o.took]); return { ok: true }; } }); const [a, quick, late, c] = s.ids;
  const poll = async (id, login, rest) => { const srv = s.resolved(id); return G.gateAccountLogin(srv, async () => { now += login; T.noteLogin(srv); now += rest; return { ok: true }; }, { feature: 'bm-usage', rejected: () => false, stopped: (code) => ({ ok: false, gated: code }) }); };
  await poll(quick, 100, 11_000); await poll(late, 11_000, 10_000); await s.hand(a, { rejected: true }); assert.deepEqual(slow, [[quick, 100]], '가장 늦게 시작한 것은 late 지만 로그인이 느리다'); assert.equal(s.stop(), null);
  // 같은 접속 객체로 다시 로그인했는데 이번에는 로그인된 순간을 알리지 않았다 — 앞 로그인의 시각을 쓰지 않는다(걸린 시간이 음수가 된다)
  const again = s.resolved(quick); T.noteLogin(again); now += 60_000; const n0 = T.loginStart(); now += 9_000; T.noteOk(again, s.acc, s.ver(), n0); SVC.retryRefused({ accountId: s.acc, by: 'own' }); slow.length = 0; await s.hand(a, { rejected: true }); assert.deepEqual(slow, [[quick, 9_000]]);
  // 먼저 나간 로그인의 성공이, 더 늦게 나가 답을 받지 못한 로그인보다 뒤에 돌아왔다
  const n1 = T.loginStart(); const n2 = T.loginStart(); T.noteSent(s.resolved(c), s.acc, s.ver(), n2); T.noteOk(s.resolved(c), s.acc, s.ver(), n1); assert.equal(T.hungAt(s.acc, s.ver(), c), true); await s.hand(a, { rejected: true }); slow.length = 0; assert.equal(SVC.retryRefused({ accountId: s.acc, by: 'own' }).ok, true); await s.hand(a, { rejected: true }); assert.equal(slow[0]?.[0], quick, '답을 받지 못한 서버로 가지 않는다');
});

test('로그인된 순간은 수집기가 알린다 — 실제 폴러로 · 로그인을 표시하는 수집기는 모두 알린다', async () => {
  const P = await import('../src/bmstor/poller.js'); for (const x of BM.listBmServersRaw()) BM.removeBmServer(x.id); const s = boxStage(3); const got = []; G._resetAccountGateForTest({ now: () => now, ask: async (_id, _a, _v, _via, o) => { got.push(o.took); return { ok: true }; } });
  for (const b of BOX) b.onExec = () => { now += 9_000; }; try { await P.bmCollectNow('manual'); } finally { for (const b of BOX) b.onExec = null; } assert.ok(now > T0 + 8_000, '전제 — 명령이 오래 걸렸다'); await s.hand(s.ids[0], { rejected: true }); assert.ok(got.length === 1 && got[0] < 1_000, JSON.stringify(got));
  const SRC = fileURLToPath(new URL('../src/', import.meta.url)); const files = fs.readdirSync(SRC, { recursive: true }).filter((f) => f.endsWith('.js')); let n = 0;
  for (const f of files) { const c = stripComments(fs.readFileSync(path.join(SRC, f), 'utf8')); if (!/\bgateAccountLogin\(/.test(c) || /export async function gateAccountLogin/.test(c) || !/logged = true/.test(c)) continue; n += 1; for (const m of c.matchAll(/logged = true;([^}]{0,60})/g)) assert.match(m[1], /noteLogin\(/, `${f}: 로그인된 순간을 알리지 않는다`); } assert.ok(n >= 4, `수집기 ${n}개`);
});

test('거부한 서버 다시 시도 — 답이 없어 쉬던 서버도 바로 다시 붙는다(다른 서버의 쉼은 그대로)', async () => {
  const s = stage(4); await s.all(); const [a, b] = s.ids; s.pw.set(a, 'Rotated#Out-1'); await s.go(a); assert.ok(s.here(a)); await s.hand(a, silent); await s.hand(b, silent); s.pw.set(a, PW); assert.equal(SVC.retryRefused({ accountId: s.acc, by: 'own' }).cleared, 1); now += MIN;
  assert.equal((await s.go(a)).ok, true); assert.equal((await s.go(b)).gated, 'account-login-unknown');
});

test('정지의 까닭 — 앞서 답을 받지 못한 로그인 때문에 확인하지 않았으면 그렇게 적는다(공통 비밀번호가 틀렸다고 읽히지 않게)', async () => {
  const s = stage(6); await s.all(); for (const i of [5, 4]) await s.hand(s.ids[i], { passwordSent: true }); s.pw.set(s.ids[0], 'x'); await s.go(s.ids[0]); assert.ok(s.stop()); assert.equal(s.asked.length, 0); assert.match(last('account-stopped').detail, /앞서 답을 받지 못한 로그인이 있어 다른 서버로 확인하지 않음/); assert.doesNotMatch(last('account-stopped').detail, /확인하지 못함|닿지 못함/);
});

test('사람이 누른 로그인이 통한 뒤 명령이 거절됐다 — 비밀번호는 맞다: 거부 기록을 지우고 통한 것으로 센다 · 계정 정지는 풀지 않는다 · 답은 ‘로그인은 됐지만’', async () => {
  const { testSavedOs } = await import('../src/bmusage/onboard/connTest.js'); const { loginOnce } = await import('../src/sshaccess/loginOnce.js'); const s = boxStage(3); const [a, b] = s.ids; for (const id of s.ids) await s.go(id); const mute = (on) => { for (const x of BOX) x.mute = on; };
  try {
    for (const run of [() => testSavedOs(raw(b), { by: 'own', names: true }), () => SVC.verifyAccount({ accountId: s.acc, serverId: b, by: 'own' })]) {
      mute(false); s.pw.set(b, 'x'); await s.go(b); assert.ok(s.here(b)); mute(true); const r = await run(); assert.equal(r.ok, false, JSON.stringify(r)); assert.match(r.reason, /로그인은 됐지만 명령을 실행하지 못했습니다/); assert.equal(s.here(b), null, '거부 기록이 풀린다'); assert.equal(s.stop(), null); s.pw.set(b, PW);
    }
    // 설치된 키 읽기(거부한 서버에는 나가지 않는 길) — 통한 것으로 센다: 다음 거부의 근거가 된다
    G._resetAccountGateForTest(); const q = await SVC.readInstalledKeys({ serverId: a, by: 'own' }); assert.equal(q.ok, false); assert.match(q.reason, /로그인은 됐지만 명령을 실행하지 못했습니다/); s.pw.set(b, 'x'); await s.go(b); assert.equal(s.stop(), null); assert.ok(s.here(b)); assert.ok(last('account-refused').detail.includes(nameOf(a)), last('account-refused').detail); s.pw.set(b, PW); assert.equal((await s.hand(b, { ok: true })).counted, true);
    assert.equal((await loginOnce(raw(a), { accountId: s.acc })).loggedIn, true);
    // 멈춘 계정은 그대로 — 정지를 푸는 것은 명령까지 된 확인뿐이다
    assert.equal(T.stopAccount(s.acc, s.ver(), { server: nameOf(b) }).stopped, true); const v = await SVC.verifyAccount({ accountId: s.acc, serverId: a, by: 'own' }); assert.equal(v.ok, false); assert.ok(s.stop());
    // 닿지 않은 것은 통한 것이 아니다
    mute(false); ST.clearAccountStop(s.acc, { by: 'own' }); s.pw.set(b, 'x'); await s.go(b); assert.ok(s.here(b)); BOX[1].down = true; const d = await testSavedOs(raw(b), { by: 'own' }); assert.match(d.reason, /^접속하지 못했습니다/); assert.ok(s.here(b));
  } finally { mute(false); }
});

test('답 없음의 말 — 다음에 무슨 일이 생기는지 말한다(첫째 · 둘째 · 셋째) · 앞서 거부해 멈춘 서버는 기다려도 풀리지 않는다고 말한다 · 세지 않은 것은 수를 말하지 않는다', async () => {
  const { outcomeText } = await import('../src/sshaccess/outcome.js'); const s = stage(4); await s.all(); const [a, b] = s.ids; const later = s.resolved(b); const say = async (id, o) => outcomeText(await s.hand(id, silent), o);
  assert.match(await say(a), /다시 눌러 통하면 바로 풀립니다\. 이런 로그인이 성공 없이 3번 이어지면 이 공통 계정을 쓰는 서버를 모두 멈춥니다\(지금 1번\)\.$/);
  assert.match(await say(a, { uses: false }), /거부였을 수 있음\)\. 한 번 더 답이 없거나, 이 서버든 다른 서버든 거부하면 이 공통 계정을 쓰는 서버를 모두 멈춥니다\(그 사이/);
  const third = await say(a); assert.match(third, /모두 멈췄습니다\(계정 잠금 방지\)\.$/); assert.doesNotMatch(third, /한 번 더|이런 로그인이/);
  // 이미 멈춘 계정 — 이번 일로 멈췄다고 말하지 않는다
  assert.equal(outcomeText(await noteCredOutcome(later, { feature: 'conn-test', started: T.loginStart(), ...silent })), ' 비밀번호를 보낸 뒤 답을 받지 못했습니다(거부였을 수 있음). 이 공통 계정은 이미 멈춰 있습니다 — 정지는 그대로입니다.');
  // 거부해 그 서버만 멈춘 서버 — 30분이 지나도 풀리지 않는다
  const q = stage(3); await q.all(); q.pw.set(q.ids[0], 'x'); assert.equal((await q.go(q.ids[0])).gated, undefined); assert.equal((await q.go(q.ids[0])).gated, 'account-refused-here'); const held = await q.hand(q.ids[0], silent); assert.deepEqual([held.held, held.resting], [true, undefined]); assert.match(outcomeText(held), /앞서 이 계정을 거부해 멈춰 있습니다 — 다시 눌러 통하거나 ‘거부한 서버 다시 시도’ 를 누를 때까지 그대로입니다\./); assert.doesNotMatch(outcomeText(held), /30분/); assert.doesNotMatch(outcomeText(held, { uses: false }), /멈춰 있습니다/);
  // 그 서버는 또 거부해도 계정을 멈추지 않는다 — 다음을 말할 때 ‘이 서버든’ 이라고 하지 않는다
  assert.match(outcomeText(await q.hand(q.ids[0], silent)), /그대로입니다\. 한 번 더 답이 없거나 다른 서버가 거부하면/); assert.equal((await q.hand(q.ids[0], { rejected: true })).refusedHere, true); assert.equal(q.stop(), null);
  // 둘 다음에는 같은 서버의 거부도 확인 없이 멈춘다 — 위의 말이 맞다
  const w = stage(3); await w.all(); for (const _ of [1, 2]) await w.hand(w.ids[0], silent); const no = await w.hand(w.ids[0], { rejected: true }); assert.equal(no.accountStopped, true); assert.equal(no.alreadyStopped, undefined); assert.match(outcomeText(no), /^ 이 공통 계정을 쓰는 서버를 모두 멈췄습니다/); assert.equal(w.asked.length, 0);
  // 보관하는 글 — 지나면 틀리는 것(쉬는 시간 · 몇 번째)은 빼고 계정이 멈춘 것은 남긴다
  assert.equal(outcomeText({ unsure: true, resting: true, sentN: 1 }, { keep: true }), ' 비밀번호를 보낸 뒤 답을 받지 못했습니다(거부였을 수 있음).'); assert.match(outcomeText({ unsure: true, accountStopped: true }, { keep: true }), /모두 멈췄습니다/);
  assert.equal(outcomeText({ unsure: true, alreadyStopped: true }, { keep: true }), ' 비밀번호를 보낸 뒤 답을 받지 못했습니다(거부였을 수 있음).'); assert.doesNotMatch(outcomeText({ unsure: true, old: true }, { keep: true }), /다시 눌러/); assert.match(outcomeText({ unsure: true, old: true }), /다시 눌러 보세요\.$/);
  for (const x of [{ unsure: true, alreadyStopped: true }, { unsure: true, old: true }, { unsure: true, accountStopped: true }, { unsure: true, resting: true, sentN: 1 }, { unsure: true, held: true, sentN: 2 }, { old: true }]) assert.ok(outcomeText(x).startsWith(outcomeText(x, { keep: true })), `보관 글은 응답의 앞부분이다 — 화면이 하나로 그린다 ${JSON.stringify(x)}`);
  // 더 늦게 시작한 성공이 다른 서버에 있다 — 쉬기는 하지만 세지 않았다
  const z = stage(2); const early = T.loginStart(); await z.go(z.ids[1]); const n = await noteCredOutcome(z.resolved(z.ids[0]), { feature: 'conn-test', started: early, ...silent }); assert.deepEqual([n.resting, n.sentN], [true, undefined]); assert.doesNotMatch(outcomeText(n), /지금 \d번|한 번 더/);
});

test('진단 스냅샷의 셋째 답 없음 — 계정이 멈췄다고 말한다(가장 큰 결과를 빠뜨리지 않는다) · 전부터 멈춘 계정이면 이번 일로 멈췄다고 하지 않는다', async () => {
  const P = await import('../src/bmusage/poller.js'); const RUN = await import('../src/bmusage/snapshot/run.js'); const s = stage(3); await s.all(); const tg = { key: 'TAG-SNAP3', name: 'snap', vcenterId: 'vcA', paths: ['os'], osHost: s.resolved(s.ids[0], 'bm-usage') };
  const db = { snapshotStoreAvailable: async () => true, snapshotCountSince: async () => 0, snapshotPrune: async () => 0, snapshotInsert: async (x) => { kept.push(String(x.result?.error || '')); return { ok: true }; } }; const kept = []; let mid = null; const mute = async (o) => { o.onPasswordSent(); mid?.(); throw new Error('Timed out while waiting for handshake'); };
  const run = async () => { RUN._resetSnapshotForTest(); return (await RUN.runSnapshotLocal({ target: tg, reason: '느린 서버 확인', settings: { snapshot: {} } }, { db: async () => db, withSsh: mute, withDeadline: (_ms, fn) => fn(new AbortController().signal), authOutcome: async (t, o) => P.recordOsAuthOutcome(t, o), authStop: async () => null, idrac: async () => null })).reason; };
  assert.match(await run(), /30분 쉽니다.*지금 1번/); assert.match(await run(), /30분 쉽니다.*한 번 더 답이 없거나/); assert.doesNotMatch(kept.at(-1), /쉽니다|한 번 더|지금/); assert.match(kept.at(-1), /거부였을 수 있음\)\.$/); assert.equal(s.stop(), null); const third = await run(); assert.match(third, /이 공통 계정을 쓰는 서버를 모두 멈췄습니다/); assert.match(kept.at(-1), /모두 멈췄습니다/, '보관하는 글에도 남는다'); assert.equal(s.stop().cause, 'timeout'); assert.match(await run(), /이미 멈춰 있습니다 — 정지는 그대로입니다\.$/);
  // 찍는 사이 이 서버만의 비밀번호가 생겼다 — 세지 않았으므로 말하지 않는다
  const z = stage(2); await z.all(); tg.osHost = z.resolved(z.ids[0], 'bm-usage'); await z.hand(z.ids[1], silent); mid = () => assert.equal(BM.putBmServerSplits([{ sid: z.ids[0], acct: z.acc, login: 'monitor', password: 'Own#1', expectAddr: addrOf(raw(z.ids[0])) }], { by: 'rotate' }).ok, true); assert.doesNotMatch(await run(), /비밀번호를 보낸 뒤|지금 \d번/);
});

test('한 대로 다시 확인이 로그인만 통했을 때의 말 — 옛 비밀번호의 정지면 정지가 그대로라고 하지 않는다 · 키로 로그인했으면 비밀번호가 통했다고 하지 않는다', async () => {
  const NEW = 'New#Common-222'; const s = boxStage(2); T.stopAccount(s.acc, s.ver(), { server: 'z' }); assert.equal(KS.saveAccount({ id: s.acc, password: NEW }, { by: 'own' }).ok, true); assert.equal(s.stop(), null); assert.ok(ST.accountStopFor(s.acc), '옛 판의 기록은 남아 있다');
  for (const b of BOX) Object.assign(b, { pw: NEW, mute: true }); const v = await SVC.verifyAccount({ accountId: s.acc, serverId: s.ids[1], by: 'own' }); for (const b of BOX) b.mute = false; assert.equal(v.ok, false); assert.match(v.reason, /로그인은 됐지만/); assert.doesNotMatch(v.reason, /정지/);
  // 공개키만 받는 서버 + 기본 키가 있는 계정 — 비밀번호는 나가지 않았다
  const srv = new ssh2.Server({ hostKeys: [hostKey] }, (c) => { c.on('authentication', (x) => (x.method === 'publickey' ? x.accept() : x.reject(['publickey']))); c.on('ready', () => c.on('session', (a) => a().on('exec', (y, no) => no()))); c.on('error', () => {}); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const pk = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const k = KS.addKey({ name: `k-only-${s.acc}`, privateKey: pk, corp: 'vcA' }, { by: 'own' }); assert.equal(k.ok, true, JSON.stringify(k));
    const q = stage(1, { host: () => ({ host: '127.0.0.1', port: srv.address().port }), over: { keyRef: k.key?.id || k.id }, real: true }); const go = () => SVC.verifyAccount({ accountId: q.acc, serverId: q.ids[0], by: 'own' });
    const calm = await go(); assert.match(calm.reason, /로그인은 됐지만/); assert.doesNotMatch(calm.reason, /정지/, '멈춘 것이 없으면 말하지 않는다');
    T.stopAccount(q.acc, q.ver(), { server: 'z' }); const w = await go(); assert.match(w.reason, /키로 로그인했습니다 — 계정 정지는 비밀번호에 걸려 있어 그대로입니다/); assert.doesNotMatch(w.reason, /비밀번호는 통했지만|정지 풀기/); assert.ok(q.stop());
    const k2 = boxStage(1); BOX[0].down = true; T.stopAccount(k2.acc, k2.ver(), { server: 'z' }); const d = await SVC.verifyAccount({ accountId: k2.acc, serverId: k2.ids[0], by: 'own' }); BOX[0].down = false; assert.equal(d.ok, false); assert.doesNotMatch(d.reason, /로그인했습니다|통했지만/, '닿지도 못한 것을 로그인했다고 하지 않는다');
  } finally { srv.close(); }
});

test('이미 멈춘 계정으로 다시 확인해 거부됐다 — 이번 일로 멈췄다고 하지 않는다 · 로그인이 나가 있는 동안 새 비밀번호를 저장했으면 옛 셈을 지금 일처럼 말하지 않는다', async () => {
  const { outcomeText } = await import('../src/sshaccess/outcome.js'); const s = boxStage(2); for (const id of s.ids) await s.go(id); T.stopAccount(s.acc, s.ver(), { server: 'z' }); const at = s.stop().at; BOX[0].pw = 'x';
  const v = await SVC.verifyAccount({ accountId: s.acc, serverId: s.ids[0], by: 'own' }); assert.equal(v.ok, false); assert.match(v.reason, /이미 멈춰 있습니다 — 정지는 그대로입니다\./); assert.doesNotMatch(v.reason, /모두 멈췄습니다/); assert.equal(s.stop().at, at);
  const q = stage(3); await q.all(); await q.hand(q.ids[0], silent); const old = q.resolved(q.ids[0]); const started = T.loginStart(); assert.equal(KS.saveAccount({ id: q.acc, password: 'Newer#Common-1' }, { by: 'own' }).ok, true);
  const n = await noteCredOutcome(old, { feature: 'conn-test', started, ...silent }); assert.deepEqual([n.unsure, n.old, n.resting, n.sentN], [true, true, undefined, undefined]); assert.match(outcomeText(n), /^ 옛 비밀번호로 보낸 로그인입니다 — 그 사이 새 비밀번호가 저장됐습니다/);
});

test('수집을 꺼 둔 서버로 눌러 본 연결 시험 — 쉰다 · 멈췄다고 하지 않고, 다시 켜도 막힌다는 것을 말한다', async () => {
  const { testSavedOs } = await import('../src/bmusage/onboard/connTest.js'); const s = boxStage(2); for (const id of s.ids) await s.go(id); const x = raw(s.ids[0]); BOX[0].pw = 'x';
  const on = await testSavedOs(x, { by: 'own' }); assert.match(on.reason, / 같은 비밀번호로 다른 서버에는 로그인되므로 이 서버만 멈췄습니다/); assert.doesNotMatch(on.reason, /꺼 둔/); ST.clearAccountRefused(s.acc, {});
  assert.equal(BM.saveBmServer({ id: x.id, name: x.name, host: x.host, port: x.port, username: x.username, mounts: x.mounts, vcenterId: x.vcenterId, enabled: false }).ok, true); await s.go(s.ids[1]);
  const off = await testSavedOs(raw(s.ids[0]), { by: 'own' }); assert.equal(off.refusedHere, true, JSON.stringify(off)); assert.equal(off.reason, '공통 계정의 로그인이 거부됐습니다(다시 시도하지 않습니다). 같은 비밀번호로 다른 서버에는 로그인되므로 계정은 멈추지 않았습니다. 수집을 꺼 둔 서버입니다 — 다시 켜도 이 서버에 로그인이 통할 때까지 접속하지 않습니다.', '거부됐다는 말은 한 번만');
  assert.doesNotMatch((await testSavedOs(raw(s.ids[0]), { by: 'own', here: { uses: false } })).reason, /꺼 둔/, '부르는 쪽이 정했으면 그대로 따른다');
  // 계정을 고르는 길 — 이미 그 계정을 쓰던 꺼 둔 서버면 되돌려도 그 계정이다: 같은 말을 한다
  ST.clearAccountRefused(s.acc, {}); const pick = await SVC.chooseServerAccount({ serverId: s.ids[0], accountId: s.acc, expectAddr: addrOf(raw(s.ids[0])), by: 'own' }); assert.equal(pick.ok, false); assert.match(pick.reason, /이전 설정으로 되돌렸습니다.*수집을 꺼 둔 서버입니다 — 다시 켜도/); assert.ok(s.here(s.ids[0]));
  ST.clearAccountRefused(s.acc, {}); G._resetAccountGateForTest(); await s.go(s.ids[1]); const k = await SVC.readInstalledKeys({ serverId: s.ids[0], by: 'own' }); assert.equal(k.ok, false); assert.match(k.reason, /이 서버가 이 계정을 거부했습니다\..*수집을 꺼 둔 서버입니다/, '설치된 키 읽기도 같은 말을 한다'); assert.equal(s.stop(), null);
});

test('지난 일이 된 거부 — 기록하지 않았으면 ‘인증 정지 후보’ 라고 하지 않고 그렇게 말한다(새 비밀번호 저장 · 일괄 변경이 맞춤)', async () => {
  const { testSavedOs } = await import('../src/bmusage/onboard/connTest.js'); const { outcomeText } = await import('../src/sshaccess/outcome.js'); const s = boxStage(2); for (const id of s.ids) await s.go(id); const [a] = s.ids; const hold = s.resolved(a); const sent = T.loginStart();
  assert.equal(T.noteValueOk(raw(a), KS.listAccountsRaw().find((x) => x.id === s.acc).username, PW, T.loginStart()), false); const n = await noteCredOutcome(hold, { rejected: true, feature: 'conn-test', started: sent }); assert.deepEqual([n.old, n.refusedHere, n.accountStopped], [true, undefined, undefined]); assert.match(outcomeText(n), /^ 지난 일이라 기록하지 않았습니다 — .*다시 눌러 보세요\.$/); assert.doesNotMatch(outcomeText(n, { keep: true }), /다시 눌러/); assert.equal(s.stop(), null); assert.equal(s.here(a), null);
  // 연결 시험이 나가 있는 사이 새 비밀번호를 저장했다 — 옛 비밀번호의 거부가 늦게 온다
  let go; BOX[0].pw = 'x'; BOX[0].seen = 0; BOX[0].hold = { until: new Promise((ok) => { go = ok; }) }; const run = testSavedOs(raw(a), { by: 'own' }); while (!BOX[0].seen) await new Promise((ok) => setTimeout(ok, 5));
  assert.equal(KS.saveAccount({ ...KS.listAccountsRaw().find((x) => x.id === s.acc), password: 'Brand#New-4411' }, { by: 'own' }).ok, true); go(); const r = await run;
  assert.equal(r.ok, false); assert.equal(r.reason, '로그인이 거부됐습니다. 지난 일이라 기록하지 않았습니다 — 이 로그인을 보낸 뒤 새 비밀번호가 저장됐거나 이 서버에 다시 로그인됐습니다. 다시 눌러 보세요.'); assert.equal(s.stop(), null); assert.equal(s.here(a), null);
  // 그 사이 일괄 변경이 이 서버만의 비밀번호를 두었다 — 기록하지 않았고 다음 수집은 새 비밀번호로 붙는다(‘다음 거부에서 멈춥니다 · 키를 확인하세요’ 라고 하지 않는다)
  { const g = boxStage(2); for (const id of g.ids) await g.go(id); const [b] = g.ids; let open; BOX[0].pw = 'x'; BOX[0].seen = 0; BOX[0].hold = { until: new Promise((ok) => { open = ok; }) }; const p = testSavedOs(raw(b), { by: 'own' }); while (!BOX[0].seen) await new Promise((ok) => setTimeout(ok, 5));
    assert.equal(BM.putBmServerSplits([{ sid: b, acct: g.acc, login: 'monitor', password: 'Own#Pw-4412', expectAddr: addrOf(raw(b)) }], { by: 'rotate' }).ok, true); open(); assert.equal((await p).reason, '로그인이 거부됐습니다. 그 사이 이 서버가 쓰는 계정이나 비밀번호가 바뀌어 기록하지 않았습니다 — 다시 눌러 보세요.'); assert.equal(g.stop(), null); assert.equal(g.here(b), null); }
  // 거부를 다른 서버로 확인하는 사이 그 줄이 생겼다 — 이 서버는 이제 그것으로 붙는다(멈췄다고 하지 않는다)
  { const g = boxStage(2); for (const id of g.ids) await g.go(id); const [b] = g.ids; let open; BOX[0].pw = 'x'; BOX[1].seen = 0; BOX[1].hold = { until: new Promise((ok) => { open = ok; }) }; const p = testSavedOs(raw(b), { by: 'own' }); while (!BOX[1].seen) await new Promise((ok) => setTimeout(ok, 5));
    assert.equal(BM.putBmServerSplits([{ sid: b, acct: g.acc, login: 'monitor', password: 'Own#Pw-4414', expectAddr: addrOf(raw(b)) }], { by: 'rotate' }).ok, true); open(); const q = await p; assert.match(q.reason, /계정은 멈추지 않았습니다\.$/); assert.doesNotMatch(q.reason, /이 서버만/); assert.equal(g.stop(), null); }
});

test('먼저 나간 로그인의 거부가, 나중에 나간 로그인이 통한 뒤에 돌아왔다 — 지난 일이다(그 서버도 계정도 멈추지 않는다) · 통로나 접속처가 다르면 지금의 답이다', async () => {
  const one = async (over = {}) => { const s = stage(over.n || 2); await s.all(); now += MIN; const [a] = s.ids; const srv = s.resolved(a); const early = T.loginStart(); const late = T.loginStart(); T.noteOk(srv, s.acc, s.ver(), over.late === false ? early : late, over.okVia || 'ssh'); const r = await T.judgeRefusal(over.addr ? { ...srv, port: 2222 } : srv, s.acc, s.ver(), { started: over.late === false ? late : early, via: over.via, feature: 'bm-storage' }); return { s, a, r }; };
  { const { s, a, r } = await one(); assert.deepEqual([r.verdict, s.here(a), s.stop(), s.asked.length], ['old', null, null, 0]); assert.equal((await s.go(a)).ok, true); }
  { const { s, r } = await one({ n: 1 }); assert.deepEqual([r.verdict, s.stop()], ['old', null], '확인할 다른 서버가 없는 계정도 멈추지 않는다'); }
  { const { r, s, a } = await one({ late: false }); assert.equal(r.verdict, 'here', '통한 뒤에 나간 로그인의 거부는 지금의 답이다'); assert.ok(s.here(a)); }
  for (const over of [{ via: 'winrm' }, { okVia: 'winrm' }, { addr: true }]) { const { r } = await one(over); assert.equal(r.verdict, 'here', JSON.stringify(over)); }
  { const { r } = await one({ via: 'winrm', okVia: 'winrm' }); assert.equal(r.verdict, 'old'); }
  // 부르는 두 곳이 통로를 넘긴다 — 수집의 문 · 사람이 누른 로그인
  const s = stage(2); await s.all(); const [a] = s.ids; const x = gate(); const run = s.go(a, { result: { ok: false, authFailed: true }, until: x.until }); while (!s.sent.length) await tick(); assert.equal((await s.hand(a, { ok: true })).counted, true); x.open(); await run; assert.deepEqual([s.here(a), s.stop()], [null, null]);
  const early = T.loginStart(); await s.go(a); const n = await s.hand(a, { rejected: true, started: early }); assert.deepEqual([n.old, s.here(a), s.stop()], [true, null, null]); const w = T.loginStart(); await s.go(a); assert.equal((await s.hand(a, { rejected: true, started: w, via: 'winrm' })).refusedHere, true);
});

test('꺼 둔 서버의 말 — 켜면 키로 붙는 서버에는 ‘다시 켜도 접속하지 않습니다’ 라고 하지 않는다 · 법인 지정을 바꿀 때의 확인도 같은 말을 한다', async () => {
  const OFF = /수집을 꺼 둔 서버입니다 — 다시 켜도/; const s = boxStage(4); for (const id of s.ids) await s.go(id); const [a, b, , d] = s.ids; const off = (id) => { const r = BM.saveBmServer({ ...raw(id), enabled: false }); assert.equal(r.ok, true, JSON.stringify(r)); };
  const pem = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const k = KS.addKey({ name: `off-${s.acc}`, privateKey: pem, corp: 'vcA' }, { by: 'own' }); assert.equal(k.ok, true, JSON.stringify(k));
  assert.equal(BM.setBmServerKeyRef(a, k.key.id, { expectAddr: addrOf(raw(a)) }).ok, true); off(a); BOX[0].pw = 'x'; const v = await SVC.verifyAccount({ accountId: s.acc, serverId: a, by: 'own' }); assert.equal(v.kind, 'auth-rejected', JSON.stringify(v)); assert.doesNotMatch(v.reason, OFF); assert.ok(s.here(a));
  assert.equal(BM.saveBmServer({ ...raw(a), enabled: true }).ok, true); assert.equal(REFS.resolveOsAuth(raw(a), { feature: 'bm-storage' }).authKind, 'key', '켜면 키로 붙는다');
  // 비밀번호로 붙는 꺼 둔 서버 — 한 대로 다시 확인
  off(b); BOX[1].pw = 'x'; const w = await SVC.verifyAccount({ accountId: s.acc, serverId: b, by: 'own' }); assert.match(w.reason, OFF); assert.equal(s.stop(), null);
  // 자기 비밀번호로 붙던 꺼 둔 서버에 이 계정을 골라 봤다가 되돌렸다 — 켜면 바로 접속한다
  assert.equal(BM.saveBmServer({ ...raw(d), credRef: '', username: 'root', password: 'Own#Root-9', enabled: false }).ok, true); BOX[3].pw = 'Own#Root-9'; const p = await SVC.chooseServerAccount({ serverId: d, accountId: s.acc, expectAddr: addrOf(raw(d)), by: 'own' }); assert.equal(p.reverted, true, JSON.stringify(p)); assert.doesNotMatch(p.reason, OFF); assert.equal(s.stop(), null);
  // 키를 고르는 길 — 공통 비밀번호로 붙던 꺼 둔 서버에 ‘법인 기본 키를 따름’(계정에 키가 없어 그대로 비밀번호다)
  ST.clearAccountRefused(s.acc, {}); const q = await SVC.chooseServerKey({ serverId: b, keyId: '', expectAddr: addrOf(raw(b)), by: 'own' }); assert.equal(q.code, 'test-failed', JSON.stringify(q)); assert.match(q.reason, OFF); assert.equal(s.stop(), null);
  // 법인 지정 — 이미 이 계정을 물려받는 꺼 둔 서버로 확인했다
  ST.clearAccountRefused(s.acc, {}); const lv = { corp: 'vcA', level: 'all', accountId: s.acc, by: 'own' }; assert.equal(ST.setAssign('vcA', 'all', { account: s.acc, auth: '' }, { by: 'own' }).ok, true);
  try { assert.equal(BM.saveBmServer({ ...raw(b), credRef: '', os: 'linux' }).ok, true); const i = BM.setBmServerInherit(b, { on: true, expectAddr: addrOf(raw(b)), by: 'own' }); assert.equal(i.ok, true, JSON.stringify(i)); assert.equal(raw(b).enabled, false);
    const g = await SVC.setAssignment({ ...lv, auth: 'password', verifyServerId: b }); assert.equal(g.code, 'verify-failed', JSON.stringify(g)); assert.match(g.reason, OFF); assert.equal(s.stop(), null);
    // 확인하는 사이 일괄 변경이 이 서버만의 비밀번호를 두었다 — 켜면 그것으로 붙는다(로그인 전에 읽은 등록 항목으로 말하지 않는다)
    ST.clearAccountRefused(s.acc, {}); let open; BOX[1].seen = 0; BOX[1].hold = { until: new Promise((ok) => { open = ok; }) }; const p = SVC.setAssignment({ ...lv, auth: 'password', verifyServerId: b }); while (!BOX[1].seen) await new Promise((ok) => setTimeout(ok, 5));
    assert.equal(BM.putBmServerSplits([{ sid: b, acct: s.acc, login: 'monitor', password: 'Own#Pw-4413', expectAddr: addrOf(raw(b)) }], { by: 'rotate' }).ok, true); open(); const h = await p; assert.equal(h.code, 'verify-failed'); assert.match(h.reason, /계정은 멈추지 않았습니다/); assert.doesNotMatch(h.reason, OFF); assert.doesNotMatch(h.reason, /이 서버만/); assert.equal(s.stop(), null);
  } finally { ST.setAssign('vcA', 'all', null, { by: 'own' }); }
});

test('지난 일로 버린 거부도 동시 수집의 빠른 길은 닫는다 — 비밀번호가 막 바뀐 뒤의 첫 거부였으면 다음 수집이 동시 수만큼 한꺼번에 나간다(반증 y1-1)', async () => {
  const REJ = { ok: false, authFailed: true }; const s = stage(10); await s.all(); now += 5 * MIN; const [a, b] = s.ids; await s.go(b); const slow = gate(); const run = s.go(a, { until: slow.until, result: REJ }); while (s.sent.length < 2) await tick();
  assert.equal((await s.go(a)).ok, true, '나중에 나간 접속이 먼저 통했다'); s.sent.length = 0; for (const id of s.ids) s.pw.set(id, 'New#AD-pw-1'); slow.open(); await run; assert.deepEqual([s.listed(), s.stop()], [[], null], '지난 일 — 적지 않는다');
  now += 10_000; const q = [...s.ids]; await Promise.all(Array.from({ length: 8 }, async () => { while (q.length) await s.go(q.shift(), { ms: 5 }); })); assert.ok(s.stop(), '진짜로 틀렸으면 멈춘다'); assert.deepEqual([s.sent.length, s.asked.length], [1, 1], '하나가 먼저 나가 알아낸다');
  // 버린 뒤에 나가 통한 로그인은 정지를 풀 근거가 그대로 된다(빠른 길만 닫혔다) · 그 뒤에 나간 성공이면 다시 열린다
  const t = stage(3); await t.all(); const srv = t.resolved(t.ids[0]); const early = T.loginStart(); const mid = T.loginStart(); T.noteOk(srv, t.acc, t.ver(), T.loginStart()); assert.equal((await T.judgeRefusal(srv, t.acc, t.ver(), { started: early, feature: 'bm-storage' })).verdict, 'old');
  assert.deepEqual(T.noteOk(t.resolved(t.ids[1]), t.acc, t.ver(), mid), { counted: true, latest: true, open: false }); assert.equal(T.isLatest(t.acc, t.ver(), mid), false); assert.equal(T.noteOk(t.resolved(t.ids[1]), t.acc, t.ver(), T.loginStart()).open, true);
});

test('확인하러 간 서버에 묻는 사이 거부한 서버가 다시 통했다 — 물어본 서버도 거부하면 그 서버만 새로 판정하고, 답이 없으면 그 서버만 쉰다(계정을 멈추지 않는다 · 반증 y1-2)', async () => {
  const one = async (reply) => { const s = stage(4); await s.all(); const [a, , , d] = s.ids; const x = gate(); s.answer.set(d, async () => { await x.until; return reply; }); s.pw.set(a, 'x'); const p = s.hand(a, { rejected: true }); while (!s.asked.length) await tick(); s.pw.set(a, PW); assert.equal((await s.hand(a, { ok: true })).latest, true); x.open(); const r = await p; assert.deepEqual([r.old, r.accountStopped], [true, undefined]); return { s, a, d }; };
  { const { s, d } = await one({ ok: false, kind: 'auth-rejected' }); for (let i = 0; i < 2000 && !s.here(d); i += 1) await tick(); assert.deepEqual([s.listed(), s.stop()], [[d], null]); assert.equal(s.asked.length, 2, '방금 통한 서버들 가운데 하나가 확인해 준다'); assert.equal((await s.go(s.ids[1])).ok, true); }
  { const { s, d } = await one({ ok: false, kind: 'timeout', passwordSent: true }); assert.deepEqual([s.listed(), s.stop(), s.asked.length], [[], null, 1]); assert.equal((await s.go(d)).gated, 'account-login-unknown', '그 서버는 쉰다'); assert.equal((await s.go(s.ids[1])).ok, true); }
  // 다시 통한 서버가 없으면 그대로 멈춘다
  const s = stage(4); await s.all(); s.pw.set(s.ids[0], 'x'); s.answer.set(s.ids[3], () => ({ ok: false, kind: 'auth-rejected' })); assert.equal((await s.hand(s.ids[0], { rejected: true })).accountStopped, true);
});

test('일괄 변경이 맞췄다고 친 서버는 다시 통할 때까지 확인하러 가지 않는다 — SSH 는 계속 거부하는 서버면(VM 통로로 확인) 다음 거부에서 계정을 멈춘다(반증 y1-3)', async () => {
  const s = stage(5); await s.all(); const [a, b, , , d] = s.ids; s.pw.set(a, 'x'); let first = true; s.answer.set(d, () => { if (first) { first = false; T.noteValueOk(raw(d), 'monitor', PW, T.loginStart()); } return { ok: false, kind: 'auth-rejected' }; });
  assert.equal((await s.hand(a, { rejected: true })).refusedHere, true); now += MIN; s.pw.set(b, 'y'); await s.go(b); assert.deepEqual([s.stop(), s.listed(), s.asked.filter((x) => x === d).length], [null, [a, b].sort(), 1]);
});

test('확인하러 간 서버의 답도 다른 로그인과 같은 규칙으로 읽는다 — 묻는 사이 더 늦게 나간 로그인이 그 서버에 통했으면 그 거부는 지난 일이고 비밀번호는 맞다', async () => {
  const REFUSE = { ok: false, kind: 'auth-rejected' };
  { const s = stage(4); await s.all(); const [a, b, , d] = s.ids; const x = gate(); let first = true; s.answer.set(d, async () => { if (!first) return { ok: true }; first = false; await x.until; return REFUSE; }); s.pw.set(a, 'x'); const p = s.hand(a, { rejected: true }); while (!s.asked.length) await tick();
    assert.equal((await s.hand(d, { ok: true })).counted, true); x.open(); const r = await p; assert.deepEqual([r.refusedHere, r.by, s.stop(), s.listed()], [true, nameOf(d), null, [a]], '계정을 멈추지 않는다');
    now += MIN; s.pw.set(b, 'y'); await s.go(b); assert.deepEqual([s.stop(), s.asked], [null, [d, d]], '다시 통한 서버는 확인할 서버로 남는다(가장 늦게 통한 서버부터 묻는다)'); }
  // 일괄 변경이 맞춘 것이면 차례만 맨 뒤로 민다 — 다른 후보가 없으면 그 서버로 확인한다(지우던 판은 계정이 멈췄다)
  const s = stage(3); await s.all(); const [a, b, d] = s.ids; let first = true; s.answer.set(d, () => { if (!first) return { ok: true }; first = false; T.noteValueOk(raw(d), 'monitor', PW, T.loginStart()); return REFUSE; });
  s.pw.set(a, 'x'); assert.equal((await s.hand(a, { rejected: true })).refusedHere, true); now += MIN; s.pw.set(b, 'y'); await s.go(b); assert.deepEqual([s.stop(), s.listed(), s.asked], [null, [a, b].sort(), [d, d]]);
});

test('처음 거부한 서버가 다시 통해 물어본 서버를 다시 확인하는 동안에도 문은 닫혀 있다 — 기다리던 접속이 틈으로 먼저 나가지 않는다', async () => {
  const s = stage(6); await s.all(); const [a, b, c] = s.ids; const d = s.ids.at(-1); const x = gate(); s.answer.set(d, async () => { await x.until; return { ok: false, kind: 'auth-rejected' }; }); s.pw.set(a, 'x');
  const p = s.hand(a, { rejected: true }); while (!s.asked.length) await tick(); const waiting = [b, c].map((id) => s.go(id)); await wait(3); assert.deepEqual(s.sent, [], '확인하는 동안 기다린다');
  s.pw.set(a, PW); await s.hand(a, { ok: true }); for (const id of s.ids) s.pw.set(id, 'New#AD-1'); const y = gate(); for (const id of s.ids) if (id !== d) s.answer.set(id, async () => { await y.until; return { ok: false, kind: 'auth-rejected' }; }); x.open(); while (s.asked.length < 2) await tick();
  waiting.push(s.go(s.ids[3])); await wait(3); assert.deepEqual(s.sent, [], '둘째 물음을 기다리는 동안 새로 온 접속도 기다린다'); y.open(); assert.equal((await p).accountStopped, true, '계정이 정말 틀렸다'); const w = await Promise.all(waiting);
  assert.match(last('account-stopped').detail, new RegExp(`${nameOf(d)} 에서 로그인 거부 · ${nameOf(s.asked[1])} `), '까닭은 지금 거부하는 두 서버로 말한다(다시 통한 서버의 이름을 대지 않는다)');
  assert.deepEqual([s.sent, s.asked.length, w.map((y) => y.gated)], [[], 2, ['account-stopped', 'account-stopped', 'account-stopped']], '물어본 서버 하나와 그 확인 하나뿐');
});

test('물어본 서버의 다른 로그인이 이미 거부로 돌아와 기다리고 있어도, 처음 거부한 서버가 다시 통했으면 그 서버만 멈춘다', async () => {
  for (const reply of [{ ok: false, kind: 'auth-rejected' }, { ok: false, kind: 'timeout', passwordSent: true }]) {
    const s = stage(6); await s.all(); const [a] = s.ids; const d = s.ids.at(-1); const x = gate(); s.answer.set(d, async () => { await x.until; return reply; }); s.pw.set(a, 'x'); s.pw.set(d, 'z'); const early = T.loginStart(); const p = s.hand(a, { rejected: true }); while (!s.asked.length) await tick();
    const q = s.hand(d, { rejected: true, started: early }); await wait(2); s.pw.set(a, PW); await s.hand(a, { ok: true }); x.open(); const [ra, rd] = await Promise.all([p, q]);
    assert.deepEqual([ra.old, rd.refusedHere, s.stop(), s.listed(), s.asked.length], [true, true, null, [d], 2], reply.kind);
  }
});

test('확인할 서버에 닿지 않는 사이 계정이 다른 까닭으로 멈췄으면 다음 서버로 가지 않는다', async () => {
  const s = stage(5); await s.all(); const [a] = s.ids; const d = s.ids.at(-1); s.answer.set(d, () => { ST.setAccountStop(s.acc, { accountName: 'x', version: s.ver(), server: 'z', feature: 'bm-storage' }); return { ok: false, kind: 'connect' }; }); s.pw.set(a, 'x');
  assert.equal((await s.hand(a, { rejected: true })).accountStopped, true); assert.deepEqual(s.asked, [d]);
});

test('물어본 서버를 다시 확인할 때는 처음부터 고른다 — 방금 다시 통한 서버도 답할 수 있고, 닿지 않아 쓴 차례는 세지 않으며, 먼저 나가 있던 거부는 같은 물음에 묻어간다', async () => {
  const REFUSE = { ok: false, kind: 'auth-rejected' };
  { const s = stage(2); await s.all(); const [a, d] = s.ids; const x = gate(); s.answer.set(d, async () => { await x.until; return REFUSE; }); s.pw.set(a, 'x'); const p = s.hand(a, { rejected: true }); while (!s.asked.length) await tick(); s.pw.set(a, PW); await s.hand(a, { ok: true }); x.open();
    assert.equal((await p).old, true); assert.deepEqual([s.stop(), s.listed(), s.asked], [null, [d], [d, a]], '서버가 둘뿐이어도 방금 통한 서버가 답한다'); }
  { const s = stage(4); await s.all(); const [a, m, c, d] = s.ids; const x = gate(); for (const id of [c, d]) s.answer.set(id, { ok: false, kind: 'connect' }); s.answer.set(m, async () => { await x.until; return REFUSE; }); s.pw.set(a, 'x'); const p = s.hand(a, { rejected: true }); while (s.asked.length < 3) await tick(); s.pw.set(a, PW); await s.hand(a, { ok: true }); x.open();
    assert.equal((await p).old, true); assert.deepEqual([s.stop(), s.listed(), s.asked.at(-1)], [null, [m], a], '닿지 않은 두 대 뒤의 셋째가 거부해도 한 번 더 확인한다'); }
  { const s = stage(4); await s.all(); const [a, m, c, d] = s.ids; const x = gate(); for (const id of [c, d]) s.answer.set(id, { ok: false, kind: 'connect' }); s.answer.set(m, async () => { await x.until; return REFUSE; }); s.pw.set(a, 'x'); const p = s.hand(a, { rejected: true }); while (s.asked.length < 3) await tick(); T.noteValueOk(raw(a), 'monitor', PW, T.loginStart()); x.open();
    assert.equal((await p).accountStopped, true); assert.match(last('account-stopped').detail, /확인할 서버에 닿지 못함/, '물을 서버가 더 없는 까닭은 닿지 못한 것이다'); }
  const s = stage(6); await s.all(); const [a, b] = s.ids; const d = s.ids.at(-1); const x = gate(); const y = gate(); s.answer.set(d, async () => { await x.until; return REFUSE; }); for (const id of s.ids.slice(0, 5)) s.answer.set(id, async () => { await y.until; return { ok: true }; });
  s.pw.set(a, 'x'); const p = s.hand(a, { rejected: true }); while (!s.asked.length) await tick(); const early = T.loginStart(); s.pw.set(a, PW); await s.hand(a, { ok: true }); x.open(); while (s.asked.length < 2) await tick(); s.pw.set(b, 'y'); const q = s.hand(b, { rejected: true, started: early }); await wait(2); y.open();
  assert.deepEqual([(await p).old, (await q).refusedHere, s.stop(), s.listed(), s.asked.length], [true, true, null, [b, d].sort(), 2]);
});

test('물어본 서버가 답이 없고 그것이 성공 없이 이어진 셋째면 — 처음 거부한 서버가 맞춰졌어도 계정을 멈춘다(셈의 끝은 그대로다)', async () => {
  const s = stage(6); await s.all(); const [a, b, c] = s.ids; const d = s.ids.at(-1); const x = gate(); s.answer.set(d, async () => { await x.until; return { ok: false, kind: 'timeout', passwordSent: true }; }); await s.hand(b, { passwordSent: true });
  s.pw.set(a, 'x'); const p = s.hand(a, { rejected: true }); while (!s.asked.length) await tick(); await s.hand(c, { passwordSent: true }); assert.equal(s.stop(), null); T.noteValueOk(raw(a), 'monitor', PW, T.loginStart()); x.open(); assert.equal((await p).accountStopped, true); assert.ok(s.stop());
});

test('비밀번호를 받기 전에 받아 주는 서버(none 수락)는 확인 근거가 아니다 — 거부를 본 뒤의 확인 · 연결 시험 · 설치된 키 읽기 · 한 대로 다시 확인이 그 서버를 통함으로 쓰지 않는다(sshaccess/loginMark.js)', async () => {
  const { testSavedOs } = await import('../src/bmusage/onboard/connTest.js');
  // 연결 시험 · 설치된 키 읽기 — 성공이라고 하지 않거나(연결 시험) 표지를 단다(읽은 것은 사실)
  { const s0 = boxStage(2); const [x, y] = s0.ids; await s0.all(); BOX[0].none = true; BOX[1].none = true;
    const t = await testSavedOs(raw(x), { by: 'own', names: true });
    assert.deepEqual([t.ok, t.kind], [false, 'pw-unasked'], `수정 전: ok(연결 성공) — ${JSON.stringify(t)}`);
    assert.match(t.reason, /비밀번호를 묻지 않고/);
    const q = await SVC.readInstalledKeys({ serverId: y, by: 'own' });
    assert.equal(q.pwUnproven, true, JSON.stringify(q).slice(0, 300));
    // 서버 접속 코어 읽기 — 읽은 것은 돌려주되 표지 · 사용 기록은 '통함' 이 아니다
    const RS = await import('../src/sshaccess/readServer.js'); const U = await import('../src/sshaccess/usage.js');
    const rd = await RS.readServer(x, { feature: 'bm-storage', plan: { linux: { command: 'echo ok', timeoutMs: 5_000 } }, by: 'own' });
    assert.deepEqual([rd.ok, rd.pwUnproven], [true, true], JSON.stringify(rd).slice(0, 300));
    const use = (id, feature) => U.keyUsageView({ fingerprint: U.accountUseFingerprint(s0.acc) }).rows.find((r) => r.server === nameOf(id) && r.feature === feature);
    assert.deepEqual([use(x, 'bm-storage')?.lastOk, use(x, 'bm-storage')?.lastCode], [false, 'pw-unasked'], '수정 전: 통함(ok)');
    assert.deepEqual([use(y, 'conn-test')?.lastOk, use(y, 'conn-test')?.lastCode], [false, 'pw-unasked'], '설치된 키 읽기 — 수정 전: 통함(ok)');
    assert.equal(BOX[0].seen + BOX[1].seen, 0); }
  const s = boxStage(3); const [a, b, c] = s.ids; await s.all(); now += 5 * MIN;
  // 공통 비밀번호가 바깥에서 바뀌었다 — a 가 거부한다. 확인하러 갈 b · c 는 비밀번호를 묻지 않고 받아 준다(빈 비밀번호 허용 · 질문 없는 PAM)
  BOX[1].none = true; BOX[2].none = true; s.pw.set(a, 'Rotated#Outside-9');
  const r = await s.go(a); assert.equal(r.ok, false);
  await wait(50);
  assert.ok(s.stop(), '확인할 서버가 없으니 계정을 멈춘다(수정 전: b 가 \u2018통함\u2019 이 되어 a 만 멈추고 틀린 비밀번호가 남은 서버에 계속 나갔다)');
  assert.equal(BOX[1].seen + BOX[2].seen, 0, '확인하러 간 서버에 비밀번호가 나가지 않았다(묻지 않았다)');
  assert.ok(b && c);
});

test('스토리지 수동 수집 — 비밀번호를 묻지 않고 받아 준 서버의 서버별 인증 정지는 풀지 않는다(읽은 결과는 싣는다 · 비밀번호는 나가지 않았다)', async () => {
  const P = await import('../src/bmstor/poller.js'); for (const x of BM.listBmServersRaw()) BM.removeBmServer(x.id); boxStage(0);
  const w = BM.saveBmServer({ name: 'own-nopw', username: 'root', password: 'Own#Wrong-1', mounts: ['/'], enabled: true, vcenterId: 'vcA', host: BOX[0].host, port: BOX[0].port }); assert.equal(w.ok, true, JSON.stringify(w));
  const sv = REFS.withResolvedAuth([raw(w.server?.id || BM.listBmServersRaw().at(-1).id)], { feature: 'bm-storage' })[0];
  P.bmstorNoteManualAuth(sv, { rejected: true, feature: 'bm-storage' });
  assert.ok(P.bmstorAuthStopFor(sv, 'bm-storage'), '시험 준비: 그 비밀번호의 정지');
  BOX[0].none = true;
  await P.bmCollectNow('manual');
  assert.equal(BOX[0].seen, 0, '비밀번호를 보내지 않았다');
  assert.ok(P.bmstorAuthStopFor(sv, 'bm-storage'), '정지가 그대로다(수정 전: 묻지 않고 받아 준 로그인으로 풀렸다)');
  BOX[0].none = false; BOX[0].pw = 'Own#Wrong-1';
  await P.bmCollectNow('manual');
  assert.equal(P.bmstorAuthStopFor(sv, 'bm-storage'), null, '비밀번호로 들어가면 예전대로 풀린다');
  for (const x of BM.listBmServersRaw()) BM.removeBmServer(x.id);
  // 공통 계정 서버 — 수동 수집의 사용 기록도 '통함' 이 아니다
  const U = await import('../src/sshaccess/usage.js'); const s1 = boxStage(1); const [z] = s1.ids; BOX[0].none = true;
  BOX[0].out = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000000 400000 600000 40% /\n';   // 읽기는 성공한다(df)
  await P.bmCollectNow('manual');
  const row = U.keyUsageView({ fingerprint: U.accountUseFingerprint(s1.acc) }).rows.find((r) => r.server === nameOf(z) && r.feature === 'bm-storage');
  assert.deepEqual([row?.lastOk, row?.lastCode], [false, 'pw-unasked'], `수정 전: ok — ${JSON.stringify(row)}`);
  assert.equal(BOX[0].seen, 0);
  for (const x of BM.listBmServersRaw()) BM.removeBmServer(x.id);
});

/* ── 19회차 반증(R19) 보강 — PN-L1 · 시험 공백 C8b · C15 · C20b ─────────────────────────── */
test('PN-L1 설치된 키 읽기 — 묻지 않고 받아 준 로그인 **뒤 명령이 실패해도** 통함이 아니다: 성공 없이 이어진 답 없음 셈 · 사용 기록을 되돌리지 않는다(실패 결과에도 표지)', async () => {
  const U = await import('../src/sshaccess/usage.js');
  const s = boxStage(2); const [x, y] = s.ids; await s.all();
  await s.hand(y, { passwordSent: true }); await s.hand(y, { passwordSent: true });
  const v = s.ver(); const n0 = T.sentSoFar(s.acc, v); assert.equal(n0, 2, '시험 준비: 보낸 뒤 답 없음 둘');
  BOX[0].none = true; BOX[0].mute = true;   // x: 비밀번호를 묻지 않고 받아 주고 · 명령 채널은 거절
  const q = await SVC.readInstalledKeys({ serverId: x, by: 'own' });
  assert.equal(T.sentSoFar(s.acc, v), n0, '수정 전: 0(묻지 않고 받아 준 로그인이 noteOk — 계정 정지의 근거를 지웠다)');
  assert.deepEqual([q.ok, q.code, q.pwUnproven], [false, 'connect', true], JSON.stringify(q).slice(0, 300));
  const row = U.keyUsageView({ fingerprint: U.accountUseFingerprint(s.acc) }).rows.find((r) => r.server === nameOf(x) && r.feature === 'conn-test');
  assert.deepEqual([row?.lastOk, row?.lastCode], [false, 'pw-unasked'], JSON.stringify(row));
  assert.equal(BOX[0].seen, 0, '비밀번호는 나가지 않았다');
});

test('C8b 서버 접속 코어 읽기 — 묻지 않고 받아 준 로그인 뒤 명령이 실패한 결과(예외 길)도 표지를 단다: 사용 기록은 pw-unasked(통함 · 실패가 아니다) · 응답에 표지', async () => {
  const U = await import('../src/sshaccess/usage.js'); const RS = await import('../src/sshaccess/readServer.js');
  const s = boxStage(1, { features: ['bm-usage', 'bm-storage', 'server-info'] }); const [x] = s.ids; await s.all(); BOX[0].none = true; BOX[0].mute = true;
  const rd = await RS.readServer(x, { feature: 'bm-storage', plan: { linux: { command: 'echo ok', timeoutMs: 5_000 } }, by: 'own' });
  assert.deepEqual([rd.ok, rd.code, rd.pwUnproven], [false, 'connect', true], JSON.stringify(rd).slice(0, 300));
  const row = U.keyUsageView({ fingerprint: U.accountUseFingerprint(s.acc) }).rows.find((r) => r.server === nameOf(x) && r.feature === 'bm-storage');
  assert.deepEqual([row?.lastOk, row?.lastCode], [false, 'pw-unasked'], `실패 길의 표지를 빼면 'fail' — ${JSON.stringify(row)}`);
  assert.equal(BOX[0].seen, 0);
  // PN-L5: 서버 정보(읽은 값 보관) 행에도 표지 — 화면이 '정지가 풀리지 않은 까닭' 을 말한다
  BOX[0].mute = false; BOX[0].out = 'zzz\n';
  const SI = await import('../src/serverinfo/service.js'); await SI.readMany([x], { by: 'own' });
  const sr = (await import('../src/serverinfo/store.js')).getResult(x);
  assert.equal(sr?.pwUnproven, true, JSON.stringify(sr).slice(0, 300));
});

test('C20b 연결 시험 — 묻지 않고 받아 준 로그인에는 명령을 돌리지 않는다(확인할 것이 없다 · 명령 0)', async () => {
  const { testSavedOs } = await import('../src/bmusage/onboard/connTest.js');
  const s = boxStage(1); const [x] = s.ids; await s.all(); let execs = 0; BOX[0].onExec = () => { execs += 1; }; BOX[0].none = true;
  const t = await testSavedOs(raw(x), { by: 'own', names: true });
  assert.deepEqual([t.ok, t.kind, execs], [false, 'pw-unasked', 0], JSON.stringify(t).slice(0, 300));
  BOX[0].none = false; execs = 0;
  assert.deepEqual([(await testSavedOs(raw(x), { by: 'own', names: true })).ok, execs], [true, 1], '대조 — 비밀번호로 들어가면 명령 하나');
});

test('C15 스토리지 수동 수집 — 묻지 않고 받아 준 로그인으로 다른 접속 방식(WinRM 자리)의 정지도 풀지 않는다', async () => {
  const P = await import('../src/bmstor/poller.js'); for (const x of BM.listBmServersRaw()) BM.removeBmServer(x.id); boxStage(0);
  const w = BM.saveBmServer({ name: 'own-nopw-w', username: 'root', password: 'Own#Wrong-2', mounts: ['/'], enabled: true, vcenterId: 'vcA', host: BOX[0].host, port: BOX[0].port }); assert.equal(w.ok, true, JSON.stringify(w));
  const sv = REFS.withResolvedAuth([raw(w.server?.id || BM.listBmServersRaw().at(-1).id)], { feature: 'bm-storage' })[0];
  P.bmstorNoteManualAuth({ ...sv, via: 'winrm' }, { rejected: true, feature: 'bm-storage' });
  assert.ok(P.bmstorAuthStopFor({ ...sv, via: 'winrm' }, 'bm-storage'), '시험 준비: WinRM 자리의 정지');
  BOX[0].none = true; BOX[0].out = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000000 400000 600000 40% /\n';
  await P.bmCollectNow('manual');
  assert.equal(BOX[0].seen, 0);
  assert.ok(P.bmstorAuthStopFor({ ...sv, via: 'winrm' }, 'bm-storage'), '수정 전 판(가드 없음)이면 사람이 누른 수집이 통했다고 보고 풀었다');
  // PN-L5: 그 행은 읽기 성공 + 표지 + 남은 정지(화면이 '정지 그대로' 와 까닭을 말한다) — 화면 행(aggregate)도 표지를 싣는다
  const lr = P.getBmLatest().get(sv.id);
  assert.deepEqual([lr?.ok, lr?.pwUnproven, !!lr?.authStopped], [true, true, true], JSON.stringify(lr).slice(0, 300));
  const { aggregate } = await import('../src/bmstor/agg.js'); const ag = aggregate([raw(sv.id)], P.getBmLatest());
  assert.equal((ag.perServer || ag.servers || []).find((z) => z.id === sv.id)?.pwUnproven, true);
  BOX[0].none = false; BOX[0].pw = 'Own#Wrong-2';
  await P.bmCollectNow('manual');
  assert.equal(P.bmstorAuthStopFor({ ...sv, via: 'winrm' }, 'bm-storage'), null, '대조 — 비밀번호로 들어가면 예전대로 푼다');
  for (const x of BM.listBmServersRaw()) BM.removeBmServer(x.id);
});

test('PN-L8 키로 붙는 서버 — 서버가 키를 받기 전에 받아 주면(none) 코어 읽기 · 설치된 키 읽기는 표지 · 연결 시험은 성공이 아니다(키 문구)', async () => {
  const { testSavedOs } = await import('../src/bmusage/onboard/connTest.js'); const RS = await import('../src/sshaccess/readServer.js'); const { KEY_UNASKED_REASON } = await import('../src/sshaccess/loginOnce.js');
  const s = boxStage(1); const [x] = s.ids; await s.all();
  const pk = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
  const k = KS.addKey({ name: `k-nopw-${s.acc}`, privateKey: pk, corp: 'vcA' }, { by: 'own' }); assert.equal(k.ok, true, JSON.stringify(k));
  assert.equal(BM.setBmServerKeyRef(x, k.key.id, { expectAddr: addrOf(raw(x)) }).ok, true);
  BOX[0].none = true;
  const rd = await RS.readServer(x, { feature: 'bm-storage', plan: { linux: { command: 'echo ok', timeoutMs: 5_000 } }, by: 'own' });
  assert.deepEqual([rd.ok, rd.auth?.kind, rd.pwUnproven], [true, 'key', true], `수정 전: 표지 없음(키 사용 기록 ok) — ${JSON.stringify(rd).slice(0, 300)}`);
  const q = await SVC.readInstalledKeys({ serverId: x, by: 'own' });
  assert.equal(q.pwUnproven, true, JSON.stringify(q).slice(0, 300));
  const t = await testSavedOs(raw(x), { by: 'own', names: true });
  assert.deepEqual([t.ok, t.kind, t.reason], [false, 'pw-unasked', KEY_UNASKED_REASON], JSON.stringify(t).slice(0, 300));
  BM.setBmServerKeyRef(x, '', { expectAddr: addrOf(raw(x)) });
});

// 키볼트 단계 2 — 네트워크 어댑터(keyvault/adapters/network.js): CVP 서버(cvp-servers.json) · SAN 스위치(sanswitch-devices.json).
//   지키는 것 — 계정 칸만 바꾼다(두 등록부는 전 칸을 다시 쓴다) · 가린 값(‘********’)을 비밀번호로 저장하지 않는다 · 모르는 id 로 새 장비를 만들지 않는다 ·
//   못 읽음은 ‘없음’ 이 아니다 · 엣지가 수집하는 장비에는 여기서 붙지 않는다 · 응답에 비밀이 없다. 접속은 127.0.0.1 의 가짜 CVP · 가짜 SSH 서버로만 한다.
import './_isolateConfig.js';
import { test as it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvnet-'));
Object.assign(process.env, { CONFIG_DIR: DIR, DATA_DIR: DIR, DATA_SOURCE: 'live', SSRF_ALLOW_LOOPBACK: 'true', SSH_HOSTKEY_POLICY: 'observe' });
for (const k of ['CENTRAL_URL', 'CENTRAL_TOKEN', 'CVP_CONFIG_PULL_MS', 'SANSW_CONFIG_PULL_MS']) delete process.env[k];
const rm = () => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } };
after(() => { rm(); process.once('exit', rm); });

const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const N = await import('../src/keyvault/adapters/network.js');
const CVP = await import('../src/cvp/registry.js'); const SAN = await import('../src/sanswitch/registry.js');
const CP = await import('../src/cvp/poller.js'); const SP = await import('../src/sanswitch/poller.js');
const CS = await import('../src/cvp/store.js'); const SS = await import('../src/sanswitch/store.js');
const CE = await import('../src/central/cvpEdge.js'); const SE = await import('../src/central/sanSwitchEdge.js');
const DC = await import('../src/datacenter/store.js'); const { config } = await import('../src/config.js');
const { stampEdgeCollectedAt } = await import('../src/routes/central/storageRoutes.js'); const { census } = await import('../src/keyvault/adapters/common.js'); const { credFingerprintParts } = await import('../src/util/credFingerprint.js');
for (const [id, name] of [['dca', '한국'], ['dcb', '폴란드']]) assert.equal(DC.addDatacenter({ id, name }).ok, true);

const F_CVP = path.join(DIR, 'cvp-servers.json'); const F_SAN = path.join(DIR, 'sanswitch-devices.json');
const SECRETS = []; const sec = (v) => { SECRETS.push(v); return v; };
/** 어댑터를 부르고, 돌아온 것 어디에도 비밀이 없는지 언제나 본다. */
const clean = (x) => { const s = JSON.stringify(x) ?? ''; for (const v of [...SECRETS, 'enc$1$']) assert.ok(!s.includes(v), '응답에 비밀이 있다'); return x; };
const A = Object.fromEntries(['rows', 'target', 'saveOwn', 'removeOwn', 'saveGroup', 'removeGroup', 'test'].map((k) => [k, async (...a) => clean(await N[k](...a))]));
const rowOf = async (ref) => (await A.rows({})).find((r) => r.ref === `network:${ref}`);
const stateOf = async (ref) => (await rowOf(ref)).state;
const code = (r) => [r.ok, r.code, r.status];
const bytes = () => [F_CVP, F_SAN].map((f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } }).join('\n--\n');

let n = 0;
/** 전 칸을 기본값이 아닌 값으로 — 저장 뒤 한 칸이라도 기본값으로 돌아가면 보인다. */
const mkCvp = (o = {}) => { n += 1; return CVP.saveServer({ name: `cvp${n}`, host: `10.91.0.${n}`, authMode: 'token', token: sec(`tok-${n}-Aa1`), agent: '', verifyTls: true, enabled: false, datacenterId: 'dca', note: `메모 ${n}`, ...o }).id; };
const mkSan = (o = {}) => { n += 1; return SAN.saveDevice({ type: 'brocade', name: `san${n}`, host: `10.92.0.${n}`, username: 'monuser', password: sec(`San-${n}-Pw!`), agent: '', datacenterId: 'dcb', collectMethod: 'ssh', sshPort: 2222, httpsPort: 8443, vfId: 7, enabled: false, note: `메모 ${n}`, ...o }).id; };
const reset = () => {
  for (const f of [F_CVP, F_SAN, path.join(DIR, 'cvp-auth-stops.json'), path.join(DIR, 'sanswitch-auth-stops.json')]) fs.rmSync(f, { force: true });
  CVP._resetForTest(); SAN._resetForTest(); CP.cvpAuthGuard._resetForTest(); SP.sanAuthGuard._resetForTest(); CS._resetForTest(); SS._resetForTest(); N._resetForTest();
  CE._resetForTest(); SE._resetForTest(); for (const f of fs.readdirSync(DIR)) if (/^(central-)?(cvp|sanswitch)-.*\.json$/.test(f)) fs.rmSync(path.join(DIR, f), { force: true });
};
const own = async (ref, input, o = {}) => A.saveOwn({ id: ref, expectAddr: (await rowOf(ref))?.expectAddr ?? '', input, ...o });
/** 비밀 · 저장 시각을 뺀 전 칸. */
const rest = (d) => { const { token, password, updatedAt, ...x } = structuredClone(d); void token; void password; void updatedAt; return x; };

/* ── 가짜 장비 ─────────────────────────────────────────────────────────── */
/** 가짜 CVP — 로그인 · 인벤토리. during = 로그인 중에 한 번 할 일. */
async function fakeCvp({ token = '', user = 'svc', pass = '' } = {}) {
  const h = { login: 0, bearer: 0, during: null };
  const srv = http.createServer((req, res) => {
    const send = (c, b, hd = {}) => { res.writeHead(c, { 'Content-Type': 'application/json', ...hd }); res.end(typeof b === 'string' ? b : JSON.stringify(b)); }; const p = new URL(req.url, 'http://x').pathname;
    if (p === '/cvpservice/login/authenticate.do') {
      h.login += 1; const buf = []; req.on('data', (c) => buf.push(c));
      req.on('end', async () => { const b = JSON.parse(Buffer.concat(buf).toString()); const d = h.during; h.during = null; if (d) await d(); if (b.userId === user && b.password === pass) return send(200, { sessionId: 'S1' }, { 'Set-Cookie': 'access_token=S1; Path=/' }); return send(401, { errorMessage: 'Unauthorized User' }); });
      return;
    }
    if (p === '/cvpservice/login/logout.do') { send(200, {}); return; }
    if (req.headers.authorization) h.bearer += 1;
    if (!((token && req.headers.authorization === `Bearer ${token}`) || /access_token=S1/.test(String(req.headers.cookie || '')))) { send(401, { errorMessage: 'unauthorized' }); return; }
    if (p === '/api/resources/inventory/v1/Device/all') { send(200, JSON.stringify({ result: { value: { key: { deviceId: 'SN1' }, hostname: 'leaf1', modelName: 'DCS', softwareVersion: '4.30.1F', streamingStatus: 'STREAMING_STATUS_ACTIVE' } } })); return; }
    send(404, {});
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); after(() => { srv.closeAllConnections?.(); srv.close(); });
  h.host = `http://127.0.0.1:${srv.address().port}`; return h;
}
const HOSTKEY = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } }).privateKey;
const SWITCHSHOW = 'switchName:\tSAN_A_01\nswitchType:\t109.1\nswitchState:\tOnline\nswitchDomain:\t1\nswitchWwn:\t10:00:00:05:1e:aa:bb:cc\n\nIndex Port Address Media Speed State     Proto\n==============================================\n  0   0   010000   id    N16\t  Online      FC  F-Port  50:06:0b:00:00:11:22:33\n';
/** 가짜 스위치(SSH) — switchshow 만 있는 FOS. conns = 접속 수 · show = switchshow 의 답. */
async function fakeSwitch({ user = 'monuser', pass }) {
  const h = { conns: 0, tried: [], during: null, show: SWITCHSHOW }; const live = new Set();
  const srv = new ssh2.Server({ hostKeys: [HOSTKEY] }, (c) => {
    h.conns += 1; live.add(c); c.on('error', () => {}); c.on('close', () => live.delete(c));
    c.on('authentication', (x) => { if (x.method !== 'password') { x.reject(['password']); return; } h.tried.push(x.password); if (x.username === user && x.password === pass) x.accept(); else x.reject(['password']); });
    c.on('ready', () => c.on('session', (acc) => acc().on('exec', async (ok, _no, info) => { const s = ok(); const d = h.during; h.during = null; if (d) await d(); s.write(/PATH/.test(info.command) ? '/fabos/bin\n' : /^ls /.test(info.command) ? 'switchshow\n' : h.show); s.exit(0); s.end(); })));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); after(() => { for (const c of live) c.end(); srv.close(); });
  h.port = srv.address().port; return h;
}

/* ── 줄 ────────────────────────────────────────────────────────────────── */
it('① 줄 — 종류(sub) · 법인 · 인증 · 이름 · ref 글자 · 비밀 없음, 묶음은 없다', async () => {
  reset(); const c = mkCvp(); const c2 = mkCvp({ authMode: 'password', username: 'svc', password: sec('Cvp-Pw-1'), token: '' }); const s = mkSan(); const lost = mkSan({ datacenterId: 'gone' }); const bare = mkSan({ password: '' });
  const rows = await A.rows({}); assert.equal(rows.length, 5);
  for (const r of rows) { assert.match(r.ref, /^network:[A-Za-z0-9_.:-]{1,200}$/); assert.deepEqual([r.kind, r.base, r.group, r.groupId, r.features, r.setAt, r.edge, r.canTest, r.enabled], ['network', 'network', '', '', null, null, '', true, false]); }
  const of = (id) => { const r = rows.find((x) => x.ref.endsWith(`.${id}`)); return [r.sub, r.name.slice(0, 3), r.corp, r.level, r.who, r.auth, r.state]; };
  assert.deepEqual([of(c), of(c2), of(s)], [['CVP', 'cvp', 'dca', 'target', '', 'token', 'unverified'], ['CVP', 'cvp', 'dca', 'target', 'svc', 'password', 'unverified'], ['SAN 스위치', 'san', 'dcb', 'target', 'monuser', 'password', 'unverified']]);
  assert.deepEqual(of(bare), ['SAN 스위치', 'san', 'dcb', '', '', '', 'none']); assert.equal((await rowOf(`san.${s}`)).addr, `10.92.0.${n - 2}:2222`);
  const g = await rowOf(`san.${lost}`); assert.deepEqual([g.corp, g.corpMissing], ['', 'gone'], '지운 법인의 장비는 사라지지 않고 ‘법인에 넣지 않은 대상’ 으로');
  assert.ok(rows.every((r) => !r.acct.startsWith('own:')), '‘own:’ 은 베어메탈 사용 기록의 열쇠다(view.idleCount) — 겹치면 안 쓰인 계정으로 센다');
  assert.deepEqual([N.groups({ corp: 'dca', base: 'network' }), N.groupChoices({ corp: 'dca', base: 'network' })], [[], []]);
  assert.deepEqual([code(await A.saveGroup({})), code(await A.removeGroup({}))], [[false, 'no-group', 409], [false, 'no-group', 409]]);
  const x = census(rows).get('dcb\nnetwork'); assert.deepEqual([x.total, x.covered, x.none, x.unverified], [2, 1, 1, 1]);
});

it('② 대상 하나 — 단계는 전용 · 묶음 둘, 받는 인증, 만료일은 모른다고 말한다 · 손으로 고친 id 도 열린다', async () => {
  reset(); const c = mkCvp(); const s = mkSan(); const x = await A.target(`cvp.${c}`); const y = await A.target(`san.${s}`);
  assert.deepEqual([x.approved, x.split, x.auths, x.steps.map((k) => [k.n, k.level, k.use])], [true, false, ['password', 'token'], [[1, 'target', 'used'], [3, 'group', 'none']]]); assert.match(x.note, /만료일/);
  assert.deepEqual([y.auths, y.note, y.lines.length, y.lines[0].who], [['password'], undefined, 1, 'monuser']); assert.deepEqual([await A.target('cvp.nope'), await A.target('san.'), await A.target('vm.x')], [null, null, null]);
  const j = JSON.parse(fs.readFileSync(F_SAN, 'utf8')); j.devices[0].id = '이상한 id/1'; fs.writeFileSync(F_SAN, JSON.stringify(j)); SAN._resetForTest();
  const [r] = (await A.rows({})).filter((q) => q.sub === 'SAN 스위치'); assert.match(r.ref, /^network:[A-Za-z0-9_.:-]{1,200}$/); assert.equal((await A.target(r.ref.slice(8))).name, r.name);
});

/* ── 상태 ──────────────────────────────────────────────────────────────── */
it('③ SAN 상태 — 지금 자격으로 성공한 것만 확인됨 · 다른 장비를 고쳐도 남고 · 비밀번호를 바꾸면 미확인 · 거부 · 실패', async () => {
  reset(); const s = mkSan(); const ref = `san.${s}`; const put = (o) => SS.putSnapshot({ deviceId: s, ok: true, durationMs: 10, collectedAt: Date.now(), ...o });
  put({ collectedAt: Date.now() - 60_000 }); assert.equal(await stateOf(ref), 'unverified', '자격을 넣기 전의 성공');
  put({ collectedAt: Date.now() + 1_000, durationMs: 60_000 }); assert.equal(await stateOf(ref), 'unverified', '넣기 전에 시작한 수집의 성공');
  const at = Date.now() + 1_000; put({ collectedAt: at }); let r = await rowOf(ref); assert.deepEqual([r.state, r.lastOkAt], ['ok', at]);
  await new Promise((q) => setTimeout(q, 5)); mkSan(); const later = new Date(Date.now() + 60_000); fs.utimesSync(F_SAN, later, later); assert.equal(await stateOf(ref), 'ok', '다른 장비의 저장이 이 장비의 확인을 지우지 않는다');
  SS.putSnapshot({ deviceId: s, ok: false, error: '접속 실패', collectedAt: at + 5_000 }); r = await rowOf(ref); assert.deepEqual([r.state, r.lastOkAt], ['ok', at], '실패한 시도의 시각을 성공으로 말하지 않는다');
  SAN.saveDevice({ ...SAN.listDevices().find((d) => d.id === s), password: sec('New-San-1') }); r = await rowOf(ref); assert.deepEqual([r.state, r.lastOkAt], ['unverified', 0]); assert.match(r.why, /접속하지 못했습니다/);
  SP.sanAuthGuard.markAuthStopped(s, SAN.getDeviceWithSecret(s), 'All configured authentication methods failed'); r = await rowOf(ref); assert.equal(r.state, 'rejected'); assert.ok(r.stoppedAt > 0);
  SAN.saveDevice({ ...SAN.listDevices().find((d) => d.id === s), password: sec('New-San-2') }); assert.equal(await stateOf(ref), 'unverified', '비밀번호를 고치면 지난 거부는 지난 일이다');
});
it('③-2 짧은 지문이 겹치는 비밀번호로 고쳐도 ‘확인됨’ 이 남지 않는다 · 같은 값을 다시 저장하면 남는다(CVP · SAN)', async () => {
  reset(); const P1 = sec('Example#00662'); const P2 = sec('Example#02000');   // 지어낸 값 — 길이와 짧은 지문이 같다
  assert.deepEqual(credFingerprintParts('u', P1), credFingerprintParts('u', P2), '전제 — 겹치는 짝');
  const s = mkSan({ password: P1 }); const c = mkCvp({ authMode: 'password', username: 'svc', password: P1, token: undefined }); const at = Date.now() + 1_000;
  SS.putSnapshot({ deviceId: s, ok: true, collectedAt: at, durationMs: 0 }); CS.putStatus(c, { ok: true, collectedAt: at, durationMs: 0 });
  assert.deepEqual([await stateOf(`san.${s}`), await stateOf(`cvp.${c}`)], ['ok', 'ok'], '전제');
  SS.putSnapshot({ deviceId: s, ok: false, error: '접속 실패', collectedAt: at }); CS.putStatus(c, { ok: false, error: '접속 실패', collectedAt: null });
  const save = (password) => { SAN.saveDevice({ ...SAN.listDevices().find((d) => d.id === s), password }); CVP.saveServer({ ...CVP.getServer(c), password }); };
  save(P1); assert.deepEqual([await stateOf(`san.${s}`), await stateOf(`cvp.${c}`)], ['ok', 'ok'], '같은 값이면 그대로');
  save(P2); for (const ref of [`san.${s}`, `cvp.${c}`]) { const r = await rowOf(ref); assert.deepEqual([r.state, r.lastOkAt], ['unverified', 0], ref); }
});

it('④ CVP 상태 — 저장 시각 뒤에 시작한 성공만 확인됨 · 실패한 주기가 이어 간 성공 시각 · 거부', async () => {
  reset(); const c = mkCvp(); const ref = `cvp.${c}`; const up = CVP.getServerWithSecret(c).updatedAt; const put = (o) => CS.putStatus(c, { ok: true, durationMs: 10, ...o });
  put({ collectedAt: up - 1 }); assert.equal(await stateOf(ref), 'unverified'); put({ collectedAt: up + 500, durationMs: 1_000 }); assert.equal(await stateOf(ref), 'unverified', '저장 전에 시작한 주기');
  put({ ok: false, collectedAt: up + 500, durationMs: 10 }); assert.equal(await stateOf(ref), 'unverified', '실패한 주기의 길이로 지난 성공의 시작을 말하지 않는다');
  put({ collectedAt: up + 900 }); const r = await rowOf(ref); assert.deepEqual([r.state, r.lastOkAt], ['ok', up + 900]);
  const real = Date.now; Date.now = () => up + 5_000; try { CP.cvpAuthGuard.markAuthStopped(c, CP.credOf(CVP.getServerWithSecret(c)), '인증 실패(401)'); } finally { Date.now = real; }
  const x = await rowOf(ref); assert.deepEqual([x.state, x.stoppedAt, x.lastOkAt], ['rejected', up + 5_000, up + 900]);
});

it('⑤ 정지 기록 파일을 못 읽으면 ‘거부’ 가 아니라 모름이다 — 두 도구 모두', async () => {
  reset(); const c = mkCvp(); const s = mkSan(); const real = fs.readFileSync;
  for (const f of ['cvp-auth-stops.json', 'sanswitch-auth-stops.json']) fs.writeFileSync(path.join(DIR, f), '{}');
  CP.cvpAuthGuard._resetForTest(); SP.sanAuthGuard._resetForTest();   // 다시 켠 포탈 — 등록부 저장이 정지 기록을 이미 읽어 두었다(접속처를 고친 저장에서 푸는 판정)
  fs.readFileSync = (f, ...a) => { if (/-auth-stops\.json$/.test(String(f))) { const e = new Error('EACCES'); e.code = 'EACCES'; throw e; } return real.call(fs, f, ...a); };
  const w = console.warn; const l = console.error; console.warn = () => {}; console.error = () => {};
  try { for (const ref of [`cvp.${c}`, `san.${s}`]) { const r = await rowOf(ref); assert.deepEqual([r.state, r.level], ['unknown', 'target']); assert.match(r.why, /읽지 못/); } } finally { fs.readFileSync = real; console.warn = w; console.error = l; }
});

it('⑥ 엣지가 수집하는 장비 — 보통 상태 + 엣지 이름 · 엣지가 받아 갈 시간 전의 성공 · 옛 자격의 거부는 지금 자격의 것이 아니다', async () => {
  reset(); const c = mkCvp({ agent: 'kr-edge-1' }); const s = mkSan({ agent: 'kr-edge-1' }); const up = CVP.getServerWithSecret(c).updatedAt; const pull = 5 * 60_000;
  for (const ref of [`cvp.${c}`, `san.${s}`]) { const r = await rowOf(ref); assert.deepEqual([r.state, r.edge, r.canTest, r.level], ['unverified', 'kr-edge-1', false, 'target']); assert.match((await A.target(ref)).note, /엣지\(kr-edge-1\).*최대 약 5분/); assert.deepEqual(code(await A.test(ref, {})), [false, 'cannot-verify', 409]); }
  const real = Date.now; const at = (d) => { Date.now = () => up + d; };
  const cpush = (d, o) => { at(d); CE.saveEdgeCvpStatus('KR-EDGE-1', [CE.cleanStatus({ cvpId: c, name: 'x', ok: true, durationMs: 10, collectedAt: up + d, ...o })]); };
  try {
    cpush(60_000); assert.equal(await stateOf(`cvp.${c}`), 'unverified', '엣지가 아직 옛 값일 수 있다');
    cpush(60_000, { ok: false, collectedAt: null, authStopped: { since: up + 50_000, at: up + 50_000, attempts: 1, reason: '인증 실패' } }); let r = await rowOf(`cvp.${c}`); assert.equal(r.state, 'unverified'); assert.match(r.why, /지금 계정의 것인지/);
    cpush(3 * 3_600_000, { ok: false, collectedAt: null, authStopped: { since: up + 50_000, at: up + 50_000, attempts: 1, reason: '인증 실패' } }); assert.equal(await stateOf(`cvp.${c}`), 'rejected', '새 값을 받고도 남을 만큼 지난 보고가 여전히 거부다');
    cpush(3 * 3_600_000 + 1, { ok: false, collectedAt: null, authStopped: { since: up, at: up, attempts: 0, reason: '기록을 읽지 못함' } }); assert.equal(await stateOf(`cvp.${c}`), 'unknown');
    // 시계가 두 시간 앞선 엣지 — 수집 시각이 받은 시각으로 잘린다(실패한 주기에도 계속 늦어진다)
    cpush(pull + 50_000, { collectedAt: up + 3 * 3_600_000 }); assert.equal(await stateOf(`cvp.${c}`), 'unverified'); cpush(4 * 3_600_000, { ok: false, collectedAt: up + 6 * 3_600_000 }); assert.equal(await stateOf(`cvp.${c}`), 'unverified');
    cpush(pull + 60_000); r = await rowOf(`cvp.${c}`); assert.deepEqual([r.state, r.lastOkAt], ['ok', up + pull + 60_000]);
    const d = SAN.getDeviceWithSecret(s); const mt = fs.statSync(F_SAN).mtimeMs; const fp = (pw) => { const f = credFingerprintParts(d.username, pw); return { user: f.user, len: f.len, hash: f.hash }; }; const stop = { since: up, at: up + 1, attempts: 2, reason: 'x' };
    const spush = (t0, o) => { Date.now = () => mt + t0; SE.saveEdgeSanSwitch('kr-edge-1', [stampEdgeCollectedAt({ deviceId: s, name: 'x', ok: true, durationMs: 10, collectedAt: Math.floor(mt + t0), ...o }, Math.floor(mt + t0))]); };   // 수신 라우트와 같은 정제
    spush(60_000, { ok: false, extra: { authStopped: stop, credFp: fp('old-password') } }); assert.equal(await stateOf(`san.${s}`), 'unverified'); spush(61_000, { ok: false, extra: { authStopped: stop, credFp: fp(d.password) } }); assert.equal(await stateOf(`san.${s}`), 'rejected');
    spush(pull + 50_000, { collectedAt: Math.floor(mt) + 3 * 3_600_000 }); assert.equal(await stateOf(`san.${s}`), 'unverified'); spush(62_000, {}); assert.equal(await stateOf(`san.${s}`), 'unverified'); spush(pull + 60_000, {}); assert.equal(await stateOf(`san.${s}`), 'ok');
  } finally { Date.now = real; }
});

/* ── 못 읽음 ───────────────────────────────────────────────────────────── */
it('⑦ 등록부 하나만 못 읽으면 그쪽은 ‘모름’ 한 줄 · 다른 쪽은 그대로 — 둘 다면 바탕 전체의 오류 · 쓰기는 거절하고 원본을 덮지 않는다', async () => {
  reset(); const c = mkCvp(); const s = mkSan(); const real = fs.readFileSync; const bad = new Set(); const w = [console.warn, console.error]; console.warn = () => {}; console.error = () => {};
  fs.readFileSync = (f, ...a) => { if (bad.has(path.basename(String(f)))) { const e = new Error('EACCES: read'); e.code = 'EACCES'; throw e; } return real.call(fs, f, ...a); };
  const before = real.call(fs, F_CVP, 'utf8');
  try {
    assert.deepEqual([N.loadError(), N.partialError()], [null, null]);
    bad.add('cvp-servers.json'); CVP._resetForTest(); assert.equal(N.loadError(), null); assert.equal(N.partialError().code, 'registry-unreadable');
    const rows = await A.rows({}); assert.deepEqual(rows.map((r) => [r.sub, r.state, r.canTest, r.level]), [['CVP', 'unknown', false, ''], ['SAN 스위치', 'unverified', true, 'target']]); assert.match(rows[0].ref, /^network:[A-Za-z0-9_.:-]{1,200}$/);
    const x = census(rows).get('\nnetwork'); assert.deepEqual([x.total, x.unknown, x.none], [1, 1, 0], '못 읽은 등록부는 ‘없음’ 으로 세지 않는다');
    for (const r of [await A.saveOwn({ id: `cvp.${c}`, expectAddr: 'x', input: { auth: 'token', token: 'abc' } }), await A.removeOwn({ id: `cvp.${c}`, expectAddr: 'x' }), await A.test(`cvp.${c}`, {})]) assert.deepEqual(code(r), [false, 'registry-unreadable', 503]);
    assert.equal((await A.target(`cvp.${c}`)).error.code, 'registry-unreadable'); assert.equal((await A.target(rows[0].ref.slice(8))).error.code, 'registry-unreadable'); assert.equal((await A.target(`san.${s}`)).name, rows[1].name);
    bad.add('sanswitch-devices.json'); SAN._resetForTest(); const e = N.loadError(); assert.equal(e.code, 'registry-unreadable'); assert.match(e.reason, /cvp-servers\.json.*sanswitch-devices\.json/);
  } finally { fs.readFileSync = real; [console.warn, console.error] = w; }
  assert.equal(fs.readFileSync(F_CVP, 'utf8'), before); reset();
});

it('⑧ 풀지 못한 비밀은 ‘계정 없음’ 이 아니라 모름 — 새 값을 넣으라고 한다', async () => {
  reset(); const s = mkSan(); const c = mkCvp(); const w = console.warn; console.warn = () => {};
  try {
    for (const [f, k, m] of [[F_SAN, 'password', SAN], [F_CVP, 'token', CVP]]) { const j = JSON.parse(fs.readFileSync(f, 'utf8')); const list = j.devices || j.servers; assert.match(list[0][k], /^enc\$1\$/, '전제 — 봉인돼 있다'); list[0][k] = `${list[0][k].slice(0, -6)}AAAAAA`; fs.writeFileSync(f, JSON.stringify(j)); m._resetForTest(); }
    for (const ref of [`san.${s}`, `cvp.${c}`]) { const r = await rowOf(ref); assert.deepEqual([r.state, r.level], ['unknown', 'target']); assert.match(r.why, /풀지 못했/); assert.deepEqual(code(await A.test(ref, {})), [false, 'cannot-verify', 409]); }
    const r = await own(`san.${s}`, { auth: 'password', username: 'monuser', password: '' }); assert.deepEqual(code(r), [false, 'need-secret', 400]); assert.match(r.reason, /풀지 못했/);
  } finally { console.warn = w; }
});

/* ── 저장 ──────────────────────────────────────────────────────────────── */
it('⑨ SAN 저장 — 계정 칸만 바뀐다 · 틀린 비밀번호는 한 번만 보내고 저장하지 않는다 · 가린 값을 저장하지 않는다', { timeout: 60_000 }, async () => {
  reset(); const good = sec('Right-San-9!'); const h = await fakeSwitch({ user: 'newmon', pass: good }); const s = mkSan({ host: '127.0.0.1', sshPort: h.port, vfId: null }); const keep = mkSan(); const ref = `san.${s}`;
  const b0 = structuredClone(SAN.getDeviceWithSecret(s)); const k0 = structuredClone(SAN.getDeviceWithSecret(keep)); let file = bytes();
  let r = await own(ref, { auth: 'password', username: 'newmon', password: sec('Wrong-San-1!') }); assert.deepEqual([...code(r), r.verified.ok, r.verified.kind], [false, 'verify-failed', 409, false, 'auth-rejected']); assert.match(r.reason, /로그인하지 못해 저장하지 않았습니다/);
  assert.deepEqual([h.conns, new Set(h.tried).size, bytes() === file], [1, 1, true], '한 번 붙고 저장하지 않았다'); assert.equal(SP.sanAuthGuard.peekAuthStop(SAN.getDeviceWithSecret(s)), null, '저장하지 않은 값의 거부가 지금 계정을 멈추지 않는다');
  for (const [input, want] of [[{ username: 'newmon', password: '********' }, 'need-secret'], [{ username: 'newmon', password: '' }, 'need-secret'], [{ username: 'newmon' }, 'need-secret'], [{ username: '', password: good }, 'bad-username'], [{ username: 'a b', password: good }, 'bad-username'], [{ auth: 'token', token: good }, 'bad-auth'], [{ username: 'newmon', password: ` ${good}` }, 'confirm-password'], [{ username: 'admin', password: 'admin' }, 'confirm-password']])
    for (const dryRun of [true, false]) { r = await own(ref, { auth: 'password', ...input }, { dryRun }); assert.deepEqual([r.ok, r.code], [false, want], JSON.stringify(Object.keys(input))); }
  assert.deepEqual([h.conns, bytes() === file], [1, true]);
  r = await own(ref, { auth: 'password', username: 'newmon', password: good }, { dryRun: true }); assert.deepEqual([r, h.conns, bytes() === file], [{ ok: true, dry: true, effect: { uses: 1 } }, 1, true], '판정만 — 로그인도 쓰기도 없다');
  r = await own(ref, { auth: 'password', username: 'newmon', password: good }); assert.deepEqual([r.ok, r.verified, h.conns], [true, { server: b0.name, ok: true }, 2]);
  const a0 = SAN.getDeviceWithSecret(s); assert.equal(a0.password, good); assert.deepEqual(rest(a0), { ...rest(b0), username: 'newmon' }, '계정 이름 말고는 한 칸도 바뀌지 않는다'); assert.deepEqual(SAN.getDeviceWithSecret(keep), k0);
  assert.equal(await stateOf(ref), 'ok', '저장 전에 확인한 자격이다'); assert.equal(SAN.listDevices().length, 2);
  // 같은 이름 · 비밀 없음 = 바꾼 것이 없다(가린 값이 와도 비밀번호가 되지 않는다)
  file = bytes(); for (const password of ['********', '', undefined]) { r = await own(ref, { auth: 'password', username: 'newmon', password }); assert.deepEqual([r.ok, r.unchanged], [true, true]); } assert.deepEqual([bytes() === file, SAN.getDeviceWithSecret(s).password === good, h.conns], [true, true, 2]);
});

it('⑩ 확인하는 동안 장비가 지워지거나 다른 칸이 바뀐다 — 새 장비를 만들지 않고, 그 사이의 변경을 되돌리지 않는다', { timeout: 60_000 }, async () => {
  reset(); const good = sec('Race-San-9!'); const h = await fakeSwitch({ pass: good }); const mk = () => mkSan({ host: '127.0.0.1', sshPort: h.port, vfId: null }); let s = mk(); const input = { auth: 'password', username: 'monuser', password: good };
  h.during = () => { SAN.saveDevice({ ...SAN.listDevices()[0], note: '그 사이의 메모', enabled: true }); }; let r = await own(`san.${s}`, input); assert.equal(r.ok, true, r.reason);
  const d = SAN.getDeviceWithSecret(s); assert.deepEqual([d.note, d.enabled, d.password], ['그 사이의 메모', true, good]);
  h.during = () => { SAN.saveDevice({ ...SAN.listDevices()[0], username: 'other', password: sec('Other-1!') }); }; r = await own(`san.${s}`, { ...input, ackPassword: true }); assert.deepEqual(code(r), [false, 'moved', 409]); assert.equal(SAN.getDeviceWithSecret(s).username, 'other');
  SAN.deleteDevice(s); s = mk(); h.during = () => { SAN.deleteDevice(s); }; r = await own(`san.${s}`, input); assert.deepEqual(code(r), [false, 'not-found', 404]); assert.equal(SAN.listDevices().length, 0, '지운 장비가 새 장비로 살아나지 않는다');
  assert.deepEqual(code(await A.saveOwn({ id: 'san.sw-nope', expectAddr: 'x', input, verify: false })), [false, 'not-found', 404]); assert.equal(SAN.listDevices().length, 0);
  // 두 번 누른 저장 — 틀린 비밀번호를 겹쳐 보내지 않는다
  s = mk(); const n0 = h.conns; const wrong = { ...input, password: sec('Dup-Wrong-1!') }; const e = (await rowOf(`san.${s}`)).expectAddr; const both = await Promise.all([0, 1].map(() => A.saveOwn({ id: `san.${s}`, expectAddr: e, input: wrong }))); assert.deepEqual([both.map((x) => x.code).sort(), h.conns - n0], [['busy', 'verify-failed'], 1]);
});

it('⑩-2 확인하는 동안 같은 이름 · 다른 비밀이 저장됐다 — 늦게 끝난 쪽이 덮지 않는다(SAN · CVP) · 비밀이 아닌 칸만 바뀌었으면 저장한다', { timeout: 60_000 }, async () => {
  reset(); const good = sec('Late-San-7!'); const sw = await fakeSwitch({ pass: good }); const s = mkSan({ host: '127.0.0.1', sshPort: sw.port, vfId: null }); const other = sec('Between-San-1!');
  sw.during = () => { SAN.saveDevice({ ...SAN.listDevices()[0], password: other }); }; let r = await own(`san.${s}`, { auth: 'password', username: 'monuser', password: good });
  assert.deepEqual([...code(r), r.verified?.ok], [false, 'moved', 409, true]); assert.equal(SAN.getDeviceWithSecret(s).password, other, '그 사이 저장된 비밀번호가 남는다');
  const tok = sec('Tok-Late-7'); const cv = await fakeCvp({ token: tok, user: 'svc', pass: good }); const c = mkCvp({ host: cv.host, authMode: 'password', username: 'svc', password: sec('Cvp-Old-7!'), token: '' }); const mid = sec('Between-Cvp-1!'); const pub = () => CVP.listServers().find((x) => x.id === c);
  cv.during = () => { CVP.saveServer({ ...pub(), password: mid }); }; r = await own(`cvp.${c}`, { auth: 'password', username: 'svc', password: good }); assert.deepEqual(code(r), [false, 'moved', 409]); assert.equal(CVP.getServerWithSecret(c).password, mid);
  cv.during = () => { CVP.saveServer({ ...pub(), note: '그 사이의 메모', enabled: true }); }; r = await own(`cvp.${c}`, { auth: 'password', username: 'svc', password: good }); assert.equal(r.ok, true, r.reason); const d = CVP.getServerWithSecret(c); assert.deepEqual([d.password, d.note, d.enabled], [good, '그 사이의 메모', true]);
  // 저장 직전에 화면이 본 회차를 다시 묻는다(targets.js 의 still — 만료일 · 메모만 바뀐 것)
  cv.during = null; r = await own(`cvp.${c}`, { auth: 'password', username: 'svc', password: good }, { still: () => ({ ok: false, code: 'moved', status: 409, reason: 'x' }) }); assert.deepEqual([...code(r), r.verified?.ok], [false, 'moved', 409, true]);
});

it('⑪ CVP 저장 — 인증 방식을 바꾸면 반대쪽 비밀이 지워진다고 먼저 말한다 · 나머지 칸은 그대로', { timeout: 60_000 }, async () => {
  reset(); const tok = sec('Tok-Right-77'); const pw = sec('Cvp-Right-77'); const h = await fakeCvp({ token: tok, user: 'CORPsvc', pass: pw }); const c = mkCvp({ host: h.host }); const ref = `cvp.${c}`; const b0 = structuredClone(CVP.getServerWithSecret(c)); const file = bytes();
  let r = await own(ref, { auth: 'password', username: 'CORPsvc', password: pw }, { dryRun: true }); assert.match(r.effect.note, /API 토큰은 지워집니다/); assert.deepEqual([h.login, h.bearer, bytes() === file], [0, 0, true]);
  r = await own(ref, { auth: 'password', username: 'CORPsvc', password: sec('Cvp-Wrong-1') }); assert.deepEqual([...code(r), r.verified.kind, h.login, bytes() === file], [false, 'verify-failed', 409, 'auth-rejected', 1, true]);
  r = await own(ref, { auth: 'password', username: 'CORPsvc', password: pw }); assert.deepEqual([r.ok, r.verified.ok, h.login], [true, true, 2]); assert.match(r.effect.note, /지워집니다/);
  let a0 = CVP.getServerWithSecret(c); assert.deepEqual([a0.password, a0.token], [pw, undefined]); assert.deepEqual(rest(a0), { ...rest(b0), authMode: 'password', username: 'CORPsvc' }); assert.deepEqual([(await rowOf(ref)).auth, await stateOf(ref)], ['password', 'ok']);
  for (const [input, want] of [[{ auth: 'token' }, 'need-secret'], [{ auth: 'token', token: '********' }, 'need-secret'], [{ auth: 'token', token: 'a b' }, 'bad-token'], [{ auth: 'token', token: '한글토큰' }, 'bad-token'], [{ auth: 'ssh-key' }, 'bad-auth'], [{ auth: 'password', username: 'other' }, 'need-secret'], [{ auth: 'password', username: 'svc', domain: 'corp', password: pw }, 'bad-domain']]) { r = await own(ref, input); assert.equal(r.code, want); }
  // 새 값의 확인 성공이 **저장되지 않으면** 지금 값의 거부 기록을 풀지 않는다(풀면 거부된 값을 한 번 더 보낸다)
  const old = mkCvp({ host: h.host.replace('127.0.0.1', 'localhost') }); const raw = structuredClone(CVP.getServerWithSecret(old)); CP.cvpAuthGuard.markAuthStopped(old, CP.credOf(raw), '인증 실패(401)'); h.during = () => { CVP.deleteServer(old); };
  assert.deepEqual(code(await own(`cvp.${old}`, { auth: 'password', username: 'CORPsvc', password: pw })), [false, 'not-found', 404]); assert.ok(CP.cvpAuthGuard.peekAuthStop(CP.credOf(raw)));
  r = await own(ref, { auth: 'token', token: ` ${tok}\n` }); assert.equal(r.ok, true, r.reason); assert.match(r.effect.note, /계정 이름과 비밀번호는 지워집니다/); a0 = CVP.getServerWithSecret(c); assert.deepEqual([a0.token, a0.password], [tok, undefined]); assert.deepEqual(rest(a0), rest(b0));
  r = await own(ref, { auth: 'token', token: tok }, { dryRun: true }); assert.deepEqual(r.effect, { uses: 1 }, '방식이 그대로면 지워지는 것이 없다'); assert.equal(CVP.listServers().length, 1);
});

it('⑫ 엣지가 수집하는 장비의 저장 — 확인은 못 한다고 말하고, 끄면 담당 엣지를 그대로 둔 채 저장한다', async () => {
  reset(); process.env.SANSW_CONFIG_PULL_MS = '120000';
  try {
    const s = mkSan({ agent: 'pl-edge', enabled: true }); const c = mkCvp({ agent: 'pl-edge' }); const file = bytes();
    for (const [ref, input] of [[`san.${s}`, { auth: 'password', username: 'monuser', password: sec('Edge-San-1!') }], [`cvp.${c}`, { auth: 'token', token: sec('Edge-Tok-1') }]]) for (const dryRun of [true, false]) { const r = await own(ref, input, { dryRun }); assert.deepEqual(code(r), [false, 'cannot-verify', 409]); assert.match(r.reason, /엣지\(pl-edge\)/); }
    assert.equal(bytes(), file); const b0 = [structuredClone(SAN.getDeviceWithSecret(s)), structuredClone(CVP.getServerWithSecret(c))];
    let r = await own(`san.${s}`, { auth: 'password', username: 'monuser', password: SECRETS.at(-2) }, { verify: false }); assert.deepEqual([r.ok, r.unverified], [true, true]); assert.match(r.effect.note, /엣지\(pl-edge\).*최대 약 2분/, '값은 엣지 받기 주기에서');
    r = await own(`cvp.${c}`, { auth: 'token', token: SECRETS.at(-1) }, { verify: false }); assert.equal(r.ok, true); assert.match(r.effect.note, /최대 약 5분/);
    assert.deepEqual([rest(SAN.getDeviceWithSecret(s)), rest(CVP.getServerWithSecret(c))], b0.map(rest)); assert.deepEqual([(await rowOf(`san.${s}`)).edge, await stateOf(`san.${s}`)], ['pl-edge', 'unverified']);
    assert.equal(SAN.devicesForAgent('pl-edge')[0].password, SECRETS.at(-2), '엣지가 받아 갈 몫에 새 값이 실린다');
  } finally { delete process.env.SANSW_CONFIG_PULL_MS; }
});

it('⑬ 화면과 다른 주소 · 지우기 거절 · 디스크 오류', async () => {
  reset(); const s = mkSan(); const c = mkCvp(); const bare = mkSan({ password: '' }); const input = { auth: 'password', username: 'monuser', password: sec('Mv-San-1!') }; const e = (await rowOf(`san.${s}`)).expectAddr; assert.equal((await A.target(`san.${s}`)).expectAddr, e);
  for (const expectAddr of [undefined, null, '', `${e}x`]) for (const dryRun of [true, false]) assert.deepEqual(code(await A.saveOwn({ id: `san.${s}`, expectAddr, input, verify: false, dryRun })), [false, 'moved', 409]);
  SAN.saveDevice({ ...SAN.listDevices().find((d) => d.id === s), sshPort: 2223, password: sec('Mv-San-2!') }); assert.equal((await A.saveOwn({ id: `san.${s}`, expectAddr: e, input, verify: false })).code, 'moved', '포트도 주소다');
  const file = bytes(); for (const ref of [`san.${s}`, `cvp.${c}`]) for (const dryRun of [true, false]) { const r = await A.removeOwn({ id: ref, expectAddr: (await rowOf(ref)).expectAddr, dryRun }); assert.deepEqual(code(r), [false, 'not-removable', 409]); assert.match(r.effect.note, /수집하지 못합니다/); }
  assert.deepEqual(code(await A.removeOwn({ id: `san.${bare}`, expectAddr: (await rowOf(`san.${bare}`)).expectAddr })), [false, 'no-own', 404]); assert.equal(bytes(), file);
  const real = fs.openSync; const w = fs.writeFileSync; const boom = () => { const x = new Error(`ENOSPC: no space left on device, open '${DIR}/x'`); x.code = 'ENOSPC'; throw x; }; fs.openSync = (f, ...a) => (/sanswitch-devices/.test(String(f)) && a[0] !== 'r' ? boom() : real.call(fs, f, ...a)); fs.writeFileSync = (f, ...a) => (/sanswitch-devices/.test(String(f)) ? boom() : w.call(fs, f, ...a));
  try { const r = await own(`san.${s}`, input, { verify: false }); assert.deepEqual(code(r), [false, 'save-failed', 503]); assert.ok(!r.reason.includes(DIR), '서버 경로를 싣지 않는다'); } finally { fs.openSync = real; fs.writeFileSync = w; }
  assert.equal(bytes(), file);
});

/* ── 접속 시험 ─────────────────────────────────────────────────────────── */
it('⑭ 저장된 자격으로 한 번 — 성공은 확인됨 · 거부 · 접속 실패 · 데모 장비에는 붙지 않는다 · 두 도구의 정지는 성공이 푼다', { timeout: 60_000 }, async () => {
  reset(); const tok = sec('Tok-Test-5'); const pw = sec('San-Test-5!'); const h = await fakeCvp({ token: tok }); const sw = await fakeSwitch({ pass: pw });
  const c = mkCvp({ host: h.host, token: tok }); const s = mkSan({ host: '127.0.0.1', sshPort: sw.port, password: pw, vfId: null }); const bad = mkCvp({ host: h.host.replace('127.0.0.1', 'localhost') }); const off = mkSan({ host: 'localhost', sshPort: 1 });
  CP.cvpAuthGuard.markAuthStopped(c, CP.credOf(CVP.getServerWithSecret(c)), '인증 실패(401)'); assert.equal(await stateOf(`cvp.${c}`), 'rejected');
  assert.deepEqual([await A.test(`cvp.${c}`, {}), await A.test(`san.${s}`, {})], [{ ok: true, kind: 'ok', reason: '', who: '' }, { ok: true, kind: 'ok', reason: '', who: SAN.getDeviceWithSecret(s).username }]); assert.ok(SAN.getDeviceWithSecret(s).username, '토큰에는 이름이 없고 스위치에는 있다'); assert.deepEqual([await stateOf(`cvp.${c}`), await stateOf(`san.${s}`)], ['ok', 'ok']);
  const n0 = h.bearer; let r = await A.test(`cvp.${bad}`, {}); assert.deepEqual([r.ok, r.kind, h.bearer - n0], [false, 'auth-rejected', 1], '거부되면 한 번으로 끝난다'); r = await A.test(`san.${off}`, {}); assert.deepEqual([r.ok, r.kind], [false, 'connect']);
  SP.sanAuthGuard.markAuthStopped(s, SAN.getDeviceWithSecret(s), 'All configured authentication methods failed'); assert.equal(await stateOf(`san.${s}`), 'rejected'); await new Promise((q) => setTimeout(q, 5)); await A.test(`san.${s}`, {});
  const x = await rowOf(`san.${s}`); assert.deepEqual([x.state, x.why], ['ok', '']); assert.equal(SP.sanAuthGuard.peekAuthStop(SAN.getDeviceWithSecret(s)), null, '저장된 비밀번호 그대로 통했다 — SAN 의 정지도 연결 시험이 푼다(v3.131.1)');
  sw.show = 'permission denied\n'; r = await A.test(`san.${s}`, {}); assert.deepEqual([r.ok, r.kind], [false, 'read-failed'], '로그인 뒤의 권한 부족은 계정 거부가 아니다');
  reset(); CVP.seedDemoServers([{ id: 'mock-cvp-1', name: 'demo', host: '127.0.0.1', authMode: 'token', token: 'mock-demo-token', username: '', agent: '', enabled: true, datacenterId: 'dca' }]); assert.equal((await rowOf('cvp.mock-cvp-1')).canTest, false); assert.deepEqual(code(await A.test('cvp.mock-cvp-1', {})), [false, 'cannot-verify', 409]);
});

it('⑮ 엣지 포탈 — 자기 몫은 직접 붙지만 중앙이 내려준 장비의 계정은 여기서 바꾸지 않는다', async () => {
  reset(); const was = { ...config.agent }; const s = mkSan({ agent: 'E1' }); const other = mkSan({ agent: '' });
  try {
    Object.assign(config.agent, { centralUrl: 'https://central.example', name: 'e1' }); SAN.applyPulledDevices([{ ...SAN.getDeviceWithSecret(s) }]);
    const [a, b] = [await rowOf(`san.${s}`), await rowOf(`san.${other}`)]; assert.deepEqual([a.edge, a.canTest, b.canTest], ['', true, false]); const r = await own(`san.${s}`, { auth: 'password', username: 'monuser', password: sec('E1-San-1!') }, { verify: false }); assert.deepEqual(code(r), [false, 'central-managed', 409]); assert.match((await A.target(`san.${s}`)).note, /중앙 포탈/);
  } finally { Object.assign(config.agent, was); if (!('centralUrl' in was)) delete config.agent.centralUrl; }
});

it('⑯ 장비 신뢰 · 주소 규칙을 그대로 따른다 — 승인하지 않은 호스트키에는 비밀번호를 보내지 않고, 막힌 주소에는 붙지 않는다', { timeout: 60_000 }, async () => {
  reset(); const pw = sec('Trust-San-1!'); const sw = await fakeSwitch({ pass: pw }); const s = mkSan({ host: '127.0.0.1', sshPort: sw.port, vfId: null }); const file = bytes(); const input = { auth: 'password', username: 'monuser', password: pw }; const w = console.warn; console.warn = () => {};
  try {
    process.env.SSH_HOSTKEY_POLICY = 'enforce'; const r = await own(`san.${s}`, input); assert.deepEqual([r.code, r.verified.kind, sw.tried.length, bytes() === file], ['verify-failed', 'hostkey', 0, true]); assert.match(r.reason, /장비 신뢰/);
    process.env.SSRF_ALLOW_LOOPBACK = 'false'; const n0 = sw.conns; assert.deepEqual(code(await A.test(`san.${s}`, {})), [false, 'cannot-verify', 409]); assert.deepEqual(code(await own(`san.${s}`, input)), [false, 'registry-refused', 400]); assert.equal(sw.conns, n0);
  } finally { process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; console.warn = w; }
});

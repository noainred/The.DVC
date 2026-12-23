// 키볼트 단계 1 — 일곱 번째 반증(정지 기록 · 복원 예약)에서 재현된 것의 회귀. 가짜 SSH 서버가 받은 로그인으로 센다(실제 접속 없음).
//   규칙 src/keyvault/CLAUDE.md · 기록 docs/design/key-vault/README.md §10. 이름 앞 S 번호는 지적 번호다.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvstops-'));
process.env.CONFIG_DIR = DIR; process.env.AUTH_ENABLED = 'true'; process.env.DATA_SOURCE = 'live'; process.env.SETTINGS_OWNERS = 'own'; process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const { credHashOf } = await import('../src/util/authGuard.js'); const { credFingerprintParts } = await import('../src/util/credFingerprint.js');
// S1 의 재료 — 정지 기록은 폴러가 처음 읽기 전에 파일로 둔다(옛 비밀번호로 멈춘 서버 N대 · 등록부에는 새 비밀번호)
const N = 300; const REG = path.join(DIR, 'bm-storage.json'); const STOPS = path.join(DIR, 'bmstor-auth-stops.json');
fs.writeFileSync(REG, JSON.stringify({ servers: Array.from({ length: N }, (_, i) => ({ id: `s${i}`, name: `n${i}`, host: `10.66.${i >> 8}.${i & 255}`, port: 22, username: 'root', password: `New#${i}`, mounts: ['/'], enabled: true, vcenterId: 'vcA' })), settings: { intervalMinutes: 10 } }));
const BM = await import('../src/bmstor/registry.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const SR = await import('../src/backup/stagedRestore.js');
const stopRec = (s, password) => { const d = REFS.authCredOf({ ...s, password }); return { credHash: credHashOf(d), addrHash: credFingerprintParts('', d.addr).hash, since: 1, at: 1, attempts: 1, reason: '거부' }; };
fs.writeFileSync(STOPS, JSON.stringify(Object.fromEntries(BM.listBmServersRaw().map((s, i) => [s.id, stopRec(s, i < N - 1 ? `Old#${i}` : `New#${i}`)]))));   // 마지막 한 대만 지금 비밀번호가 거부된 것
const P = await import('../src/bmstor/poller.js'); const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }] };
const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
const key = (name) => { const r = KS.addKey({ name, privateKey: pem() }, { by: 'own' }); assert.equal(r.ok, true, r.reason); return r.key.id; };
const acc = (name, o) => { const r = KS.saveAccount({ name, kind: 'os', username: 'mon', ...o }, { by: 'own' }); assert.equal(r.ok, true, r.reason); return r.account.id; };
const KF = path.join(DIR, 'ssh-keys.json');
const OUT = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000 500 500 50% /\n';
async function sshd(t) {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }); const conns = new Set(); const h = { seen: [], good: 'Right#1', okKey: false };
  const srv = new ssh2.Server({ hostKeys: [privateKey] }, (c) => { conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c));
    c.on('authentication', (x) => { const no = () => x.reject(['password', 'publickey']); if (x.method === 'password') { h.seen.push(`${x.username}/${x.password}`); return x.password === h.good ? x.accept() : no(); } if (x.method === 'publickey') { if (!x.signature) h.seen.push(`${x.username}/key`); return h.okKey ? x.accept() : no(); } return no(); });
    c.on('ready', () => c.on('session', (ok) => ok().on('exec', (go) => { const s = go(); s.write(OUT); s.exit(0); s.end(); }))); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => { for (const c of conns) c.end(); srv.close(); }); h.port = srv.address().port; return h;
}
const clear = () => { for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id); };

test('S1 멈춘 서버가 많을 때 비밀번호를 한꺼번에 고쳐도 포탈이 멈추지 않는다 — 대상을 거르는 동안 등록부 전체를 대수만큼 복제하지 않고, 정지 기록 파일은 한 번만 쓴다', async () => {
  const list = REFS.withResolvedAuth(BM.listBmServersRaw(), { feature: 'bm-storage' }); assert.equal(list.length, N);
  const sc = globalThis.structuredClone; const mv = fs.renameSync; let whole = 0; let one = 0; let writes = 0;
  globalThis.structuredClone = (v, ...r) => { if (Array.isArray(v) && v.length === N) whole += 1; else one += 1; return sc(v, ...r); }; fs.renameSync = (a, b) => { if (b === STOPS) writes += 1; return mv(a, b); };
  let still; try { still = list.filter((s) => P.bmstorAuthStopFor(s)); assert.equal(writes, 0, '거르는 동안에는 파일을 쓰지 않는다'); await new Promise((r) => setTimeout(r, 300)); } finally { globalThis.structuredClone = sc; fs.renameSync = mv; }
  assert.deepEqual(still.map((s) => s.id), [`s${N - 1}`], '지금 비밀번호가 거부된 한 대만 멈춰 있다'); assert.equal(whole, 0, '서버마다 등록부 전체를 복제하면 대수의 제곱으로 늘어난다(2,000대 17초 — 재현)'); assert.ok(one <= N * 2, String(one));
  assert.equal(writes, 1, '풀린 것을 모아 한 번'); assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(STOPS, 'utf8'))), [`s${N - 1}`]);
  // 한 대만 꺼내는 조회는 목록과 같은 값을 준다 · 사본이라 고쳐도 등록부가 바뀌지 않는다
  for (const i of [0, 7, N - 1]) assert.deepEqual(BM.bmServerRawOf(`s${i}`), BM.listBmServersRaw()[i]); assert.equal(BM.bmServerRawOf('nope'), null); { const c = BM.bmServerRawOf('s0'); c.password = 'x'; c.host = 'x'; c.mounts.length = 0; const again = BM.bmServerRawOf('s0'); assert.deepEqual([again.password, again.host, again.mounts], ['New#0', '10.66.0.0', ['/']], '사본이다 — 고쳐도 등록부는 그대로'); }
  clear();
});

test('S2 허용 기능을 정한 키만 있는 계정 + 비밀번호 고정 — 사람 실행에서 거부된 비밀번호는 누를 때마다 나가지 않는다 · 비밀번호를 바꾸면 한 번 나간다', async (t) => {
  const RS = await import('../src/sshaccess/readServer.js'); const h = await sshd(t); const a = acc('s2', { keyRef: key('s2-key'), features: ['server-info'] });
  const w = (o) => { const r = BM.saveBmServer({ name: 's2', host: '127.0.0.1', port: h.port, username: 'root', mounts: ['/'], vcenterId: 'vcA', enabled: true, credRef: a, osAuth: 'password', bindApproved: true, ...o }); assert.equal(r.ok, true, r.reason); return r.server.id; };
  const id = w({ password: 'Bad#1' }); const press = async () => { const n = h.seen.length; const r = await RS.readServer(id, { feature: 'server-info', plan: { linux: { command: 'echo hi', timeoutMs: 5000 } }, by: 'u' }); return [h.seen.slice(n).join(), r.credCode || r.code]; };
  assert.deepEqual(await press(), ['mon/Bad#1', 'auth-rejected']); assert.deepEqual(await press(), ['', 'server-auth-stopped']);
  w({ id, password: 'Bad#2' }); assert.deepEqual(await press(), ['mon/Bad#2', 'auth-rejected']); for (let i = 0; i < 3; i += 1) assert.deepEqual(await press(), ['', 'server-auth-stopped']);
  // 늦게 끝난 옛 비밀번호의 거부가 적힌 뒤 — 지금 자격의 성공이 그 기록을 푼다(그 기능으로 해석한 자격이 ‘지금 것’ 이다)
  w({ id, password: 'Good#3' }); const [now] = REFS.withResolvedAuth([BM.bmServerRawOf(id)], { feature: 'server-info' }); const { setTimeout: wait } = await import('node:timers/promises'); const tick = () => wait(260); await tick(); const rec = () => JSON.parse(fs.readFileSync(STOPS, 'utf8'))[id];
  P.bmstorNoteManualAuth({ ...now, password: 'Late#0' }, { rejected: true, feature: 'server-info' }); await tick(); assert.ok(rec(), '전제'); assert.equal(P.bmstorAuthStopFor(now, 'server-info'), null); await tick(); assert.equal(rec(), undefined, '지금 자격이 아닌 기록은 물어볼 때 풀린다');
  P.bmstorNoteManualAuth({ ...now, password: 'Late#0' }, { rejected: true, feature: 'server-info' }); await tick(); assert.ok(rec(), '전제'); P.bmstorNoteManualAuth(now, { ok: true, feature: 'server-info' }); await tick(); assert.equal(rec(), undefined); clear();
});

test('S5 키가 거부돼 멈춘 서버 — 법인을 사용 중지했다가 다시 열어도 같은 키를 다시 보내지 않는다(실패로 해석된 자격에도 그 계정의 로그인 이름을 싣는다)', async (t) => {
  const SVC = await import('../src/sshaccess/service.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const h = await sshd(t); const k = key('s5-key'); const a = acc('s5', { keyRef: k });
  const r = BM.saveBmServer({ name: 's5', host: '127.0.0.1', port: h.port, username: 'root', password: 'x#1', mounts: ['/'], vcenterId: 'vcA', enabled: true }); assert.equal(r.ok, true, r.reason);
  assert.equal(BM.setBmServerCredRef(r.server.id, a, { expectAddr: addrKey('127.0.0.1', h.port, 'root') }).ok, true); const poll = async () => { const n = h.seen.length; await P.bmCollectNow('interval'); return h.seen.slice(n).join(); };
  assert.equal(await poll(), 'mon/key'); assert.equal(await poll(), '', '전제 — 멈췄다'); SVC.stopCorp('vcA', { by: 'own', reason: 'x' });
  try { const [s] = REFS.withResolvedAuth(BM.listBmServersRaw(), { feature: 'bm-storage' }); assert.ok(s.authErrorCode, '전제 — 사용 중지'); assert.equal(s.username, 'mon'); assert.equal(await poll(), ''); } finally { SVC.resumeCorp('vcA', { by: 'own' }); }
  assert.equal(await poll(), '', '재개 뒤'); assert.equal(await poll(), ''); clear();
});

test('S6 수집을 끈 서버는 ‘접속하지 못하는 서버’ 로 세지 않는다', async () => {
  const KV = await import('../src/keyvault/index.js'); const k = key('s6-key'); const w = (o) => { const r = BM.saveBmServer({ port: 22, username: 'root', mounts: ['/'], vcenterId: 'vcA', bindApproved: true, ...o }); assert.equal(r.ok, true, r.reason); return r.server.id; };
  w({ name: '정상', host: '10.66.9.1', password: 'P#1', enabled: true }); const off = w({ name: '내림', host: '10.66.9.2', keyRef: k, enabled: false }); assert.equal(KS.markKeyRetired(k).ok, true);
  assert.equal(KV.buildKeyVaultView().bm.blockedAuth, 0); w({ id: off, name: '내림', host: '10.66.9.2', keyRef: k, enabled: true }); assert.equal(KV.buildKeyVaultView().bm.blockedAuth, 1, '켜면 센다'); clear();
});

test('S8 거부 뒤 서버 쪽을 되돌렸을 때 — 스토리지 수집이 허용되지 않은 계정의 서버도 연결 시험이 성공하면 풀린다 · 실패한 시험과 다른 자격의 성공은 풀지 않는다', async (t) => {
  const RS = await import('../src/sshaccess/readServer.js'); const CT = await import('../src/bmusage/onboard/connTest.js'); const h = await sshd(t); h.good = 'Other#9'; const a = acc('s8', { keyRef: key('s8-key'), features: ['server-info'] });
  const r0 = BM.saveBmServer({ name: 's8', host: '127.0.0.1', port: h.port, username: 'root', password: 'Portal#1', mounts: ['/'], vcenterId: 'vcA', enabled: true, credRef: a, osAuth: 'password', bindApproved: true }); assert.equal(r0.ok, true, r0.reason); const id = r0.server.id;
  const press = async () => { const n = h.seen.length; const r = await RS.readServer(id, { feature: 'server-info', plan: { linux: { command: 'echo hi', timeoutMs: 5000 } }, by: 'u' }); return [h.seen.slice(n).join(), r.credCode || r.code, r.reason || '']; };
  assert.deepEqual((await press()).slice(0, 2), ['mon/Portal#1', 'auth-rejected']); const [sent, code, why] = await press(); assert.deepEqual([sent, code], ['', 'server-auth-stopped']); assert.match(why, /‘연결 시험’/, '실제로 풀 수 있는 방법을 말한다');
  assert.equal((await CT.testSavedOs(BM.bmServerRawOf(id), { by: 'u' })).kind, 'auth-rejected'); assert.equal((await press())[1], 'server-auth-stopped', '실패한 시험은 풀지 않는다');
  h.good = 'Portal#1'; const old = { ...BM.bmServerRawOf(id), password: 'Late#0' }; h.good = 'Late#0'; assert.equal((await CT.testSavedOs(old, { by: 'u' })).ok, true); assert.equal((await press())[1], 'server-auth-stopped', '지금 등록부에 없는 비밀번호의 성공은 풀지 않는다');
  h.good = 'Portal#1'; assert.equal((await CT.testSavedOs(BM.bmServerRawOf(id), { by: 'u' })).ok, true); assert.deepEqual((await press()).slice(0, 2), ['mon/Portal#1', 'ok']); clear();
});

test('S9 정지를 푸는 쓰기는 비동기 주기에서도 묶인다 — 서버마다 따로 기다리는 주기(iDRAC 주 폴러)에서 대수만큼 쓰지 않는다', async () => {
  const { createAuthGuard } = await import('../src/util/authGuard.js'); const file = 's9-stops.json'; const F = path.join(DIR, file); const dev = (i, p) => ({ id: `x${i}`, username: 'u', password: p });
  fs.writeFileSync(F, JSON.stringify(Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`x${i}`, { credHash: credHashOf(dev(i, 'old')), since: 1, at: 1, attempts: 1, reason: '거부' }])))); const g = createAuthGuard({ file });
  const mv = fs.renameSync; let writes = 0; fs.renameSync = (a, b) => { if (b === F) writes += 1; return mv(a, b); };
  try { for (let i = 0; i < 200; i += 1) { assert.equal(g.authStopFor(dev(i, 'new')), null); await null; await Promise.resolve(); } await new Promise((r) => setTimeout(r, 300)); } finally { fs.renameSync = mv; }
  assert.ok(writes >= 1 && writes <= 5, `파일 쓰기 ${writes}번`); assert.deepEqual(JSON.parse(fs.readFileSync(F, 'utf8')), {});
});

test('S10 iDRAC 주소를 고치면 디스크 점검의 주기 실행도 풀린다 — 같은 곳의 다른 표기로는 풀리지 않는다', async () => {
  const SC = await import('../src/diskbad/scan.js'); const G = SC.diskBadAuthStops(); const { idracAuthDev } = await import('../src/idrac/authDev.js'); const s = { id: 's10', name: 's10', host: '10.66.10.1', username: 'root', password: 'I#1' };
  const seen = []; const once = async (o) => { seen.length = 0; const r = await SC.scanOne({ ...s, ...o }, { mock: false, authStoppedByPoller: () => { seen.push(1); return false; } }).catch((e) => ({ reason: String(e?.message) })); return r.reason; };
  G.markAuthStopped('s10', idracAuthDev(s), 'HTTP 401'); assert.equal(await once({}), 'auth-stopped'); assert.equal(await once({ host: 'https://10.66.10.1/' }), 'auth-stopped'); assert.equal(seen.length, 1);
  assert.notEqual(await once({ host: '127.0.0.1:1' }), 'auth-stopped', '다른 곳이면 한 번 시도한다'); assert.equal(G.authStopFor(idracAuthDev({ ...s, host: '10.66.10.9' })), null);
});

test('S7 iDRAC 정지 — 주소만 고쳐도 풀린다(다른 곳의 거부다) · 같은 곳의 다른 표기로는 풀리지 않는다 · 주 iDRAC 폴러도 같다', async (t) => {
  const U = await import('../src/bmusage/poller.js'); const I = await import('../src/idrac/registry.js'); const D = await import('../src/idrac/poller.js'); assert.equal(I.addServer({ id: 's7', name: 's7', host: '10.66.1.1', username: 'root', password: 'I#1' }).ok, true);
  const tg = (host) => ({ key: 'S7', idrac: { regId: 's7', host, username: 'root', password: 'I#1' } }); U.recordIdracAuthOutcome(tg('10.66.1.1'), { kind: 'auth', errorText: 'HTTP 401' });
  assert.ok(U.idracAuthStopFor(tg('https://10.66.1.1/')), '표기만 다른 같은 곳'); assert.equal(I.updateServer('s7', { host: '10.66.1.200', username: 'root', password: 'I#1' }).ok, true); assert.equal(U.idracAuthStopFor(tg('10.66.1.200')), null);
  U.recordIdracAuthOutcome(tg('10.66.1.200'), { kind: 'auth', errorText: 'HTTP 401' }); U.recordIdracAuthOutcome(tg('10.66.1.1'), { ok: true }); assert.ok(U.idracAuthStopFor(tg('10.66.1.200')), '늦게 끝난 옛 주소의 성공은 지금 주소의 정지를 풀지 않는다');
  assert.deepEqual(['https://A.b:8443/x', 'a.B:8443', ' a.b '].map((await import('../src/idrac/authDev.js')).idracAddrKey), ['a.b:8443', 'a.b:8443', 'a.b']);
  // 주 iDRAC 폴러 — 거부한 곳과 주소를 고친 곳의 가짜 Redfish 둘이 받은 요청으로 센다
  const http = await import('node:http'); const fake = async () => { const h = { n: 0 }; const srv = http.createServer((q, r) => { h.n += 1; q.resume(); r.writeHead(401, { 'content-type': 'application/json' }); r.end('{}'); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close()); h.host = `http://127.0.0.1:${srv.address().port}`; return h; };
  const [A, B] = [await fake(), await fake()]; for (const r of I.loadRegistry()) I.removeServer(r.id); assert.equal(I.addServer({ id: 's7m', name: 's7m', host: A.host, username: 'root', password: 'M#1' }).ok, true);
  await D.pollNow(); assert.ok(A.n > 0, '전제'); const n = A.n; await D.pollNow(); assert.equal(A.n, n, '멈췄다'); const e = { id: 's7m', username: 'root', password: 'M#1' }; assert.ok(D.idracAuthStopFor({ ...e, host: A.host })); assert.equal(D.idracAuthStopFor({ ...e, host: B.host }), null); assert.ok(D.idracAuthStopFor(e), '주소를 주지 않는 도구는 자격만 본다'); assert.equal(D.releaseIdracAuthStop({ ...e, host: B.host }), false, '다른 곳의 성공은 이 정지를 풀지 않는다');
  { const u = (host) => U.idracAuthStopFor({ key: 'S7M', idrac: { regId: 's7m', host, username: 'root', password: 'M#1' } }); assert.ok(u(A.host), '사용률 폴러도 주 폴러의 정지를 본다'); assert.equal(u(B.host), null, '주소를 고쳤으면 그 정지가 아니다'); }
  assert.equal(I.updateServer('s7m', { host: B.host, username: 'root', password: 'M#1' }).ok, true); await D.pollNow(); assert.ok(B.n > 0, '주소를 고치면 다시 붙는다'); const b = B.n; await D.pollNow(); assert.equal(B.n, b); I.removeServer('s7m');
});

/** 예약 → (재시작 전 변화) → 적용. */
const staged = async (change) => { const BK = await import('../src/backup/service.js'); const m = await BK.createBackup('manual'); const r = await BK.restoreCentral(BK.readBackup(m.name || m.file), { source: 'x' }); assert.deepEqual(r.failed, []); change(); const ap = SR.applyStagedRestore({ configDir: DIR }); return { r, ap, keys: ap.warnings.filter((w) => w.file === 'ssh-keys.json').map((w) => w.reason).join() }; };

test('S3 복원을 예약한 뒤 SSH 키 저장소가 손상되면 — 개인키 · 비밀번호가 빠진 파일로 덮고 ‘성공’ 이라 하지 않는다(그 파일만 실패 · 지금 파일 그대로) · 예약할 때 이미 손상이면 예약하지 않는다', async () => {
  const a = acc('s3', { password: 'S3#1' }); const good = fs.readFileSync(KF, 'utf8'); const bad = good.slice(0, 200); const { ap } = await staged(() => fs.writeFileSync(KF, bad));
  assert.equal(ap.ok, false); assert.deepEqual(ap.failed.map((f) => f.file), ['ssh-keys.json']); assert.match(ap.failed[0].reason, /손상돼 복원하지 않았습니다/); assert.equal(ap.applied.includes('ssh-keys.json'), false); assert.equal(fs.readFileSync(KF, 'utf8'), bad);
  const BK = await import('../src/backup/service.js'); fs.writeFileSync(KF, good); const m = await BK.createBackup('manual'); const arc = BK.readBackup(m.name || m.file); fs.writeFileSync(KF, bad); const r = await BK.restoreCentral(arc, { source: 'x' }); assert.match(r.failed.find((f) => f.file === 'ssh-keys.json')?.reason || '', /손상/); assert.equal(r.staged.includes('ssh-keys.json'), false); SR.cancelStagedRestore({ configDir: DIR });
  const KB = await import('../src/bmusage/onboard/keyBundle.js'); assert.deepEqual(['{"keys":[]}', '[]', 'null', '"x"', '', '{'].map(KB.isKeyStoreText), [true, false, false, false, false, false], '모양이 다른 JSON 도 손상이다');
  fs.writeFileSync(KF, good); KS._resetKeyStoreForTest(); assert.equal(KS.accountPasswordLost(a), false); assert.equal(KS.listAccountsRaw().find((x) => x.id === a).password, 'S3#1');
});

test('S3-2 키 저장소의 보존본만 남았거나 0바이트면 — 다시 눌러도 개인키 없이 되돌리지 않는다(예약 · 적용 둘 다) · 보존본 이름과 포기하는 방법을 말한다 · 정말 없으면 예전처럼 되돌린다', async () => {
  const a = acc('s32', { password: 'S32#1' }); const BK = await import('../src/backup/service.js'); const good = fs.readFileSync(KF, 'utf8'); const m = await BK.createBackup('manual'); const arc = () => BK.readBackup(m.name || m.file); const left = `${KF}.corrupt.1700000000000`;
  const book = async () => { const r = await BK.restoreCentral(arc(), { source: 'x' }); return [r.staged.includes('ssh-keys.json'), r.failed.find((f) => f.file === 'ssh-keys.json')?.reason || '']; };
  for (const [name, put] of [['보존본만', () => fs.renameSync(KF, left)], ['0바이트', () => fs.writeFileSync(KF, '')]]) {
    fs.writeFileSync(KF, good); put(); const [ok, why] = await book(); assert.equal(ok, false, name); assert.match(why, /손상돼/); if (name === '보존본만') { assert.ok(why.includes(path.basename(left)), why); assert.match(why, /설정 폴더 밖으로 옮긴/); } SR.cancelStagedRestore({ configDir: DIR });
    fs.writeFileSync(KF, good); assert.equal((await book())[0], true, '전제 — 멀쩡하면 예약된다'); put(); const ap = SR.applyStagedRestore({ configDir: DIR }); assert.deepEqual([ap.ok, ap.failed.map((f) => f.file)], [false, ['ssh-keys.json']], name); assert.equal(fs.existsSync(KF) && fs.readFileSync(KF, 'utf8') !== '', false, '빈 저장소를 새로 쓰지 않는다'); fs.rmSync(left, { force: true });
  }
  fs.rmSync(KF, { force: true }); assert.equal((await book())[0], true, '파일도 보존본도 없으면(재해 복구) 되돌린다'); SR.cancelStagedRestore({ configDir: DIR });
  fs.writeFileSync(KF, good); KS._resetKeyStoreForTest(); assert.equal(KS.accountPasswordLost(a), false);
});

test('S4 예약한 뒤 계정의 로그인 이름을 바꾸거나 키를 지우면 — 되살리지 못한 것을 적용 결과가 말한다 · 예약할 때 ‘재시작 때의 파일과 합친다’ 고 미리 말한다 · 아무것도 안 바꾸면 조용하다', async () => {
  const k = key('s4-key'); const a = acc('s4', { password: 'S4#1' }); let x = await staged(() => {}); assert.equal(x.ap.ok, true, JSON.stringify(x.ap.failed)); assert.equal(x.keys, ''); assert.match(x.r.warnings.find((w) => w.file === 'ssh-keys.json').reason, /재시작 때 그 시점의 .*합칩니다.*로그인 이름을 바꾸면/); KS._resetKeyStoreForTest();
  x = await staged(() => { assert.equal(KS.saveAccount({ id: a, username: 'mon2', password: 'S4#2' }, { by: 'own' }).ok, true); assert.equal(KS._removeKey(k).ok, true); }); assert.equal(x.ap.ok, true); assert.match(x.keys, /짝이 없는 2건은 되살리지 못했습니다\(.*SSH 키 s4-key.*계정 s4|계정 s4.*SSH 키 s4-key/); assert.doesNotMatch(JSON.stringify(x.ap), /S4#/);
  KS._resetKeyStoreForTest(); assert.equal(KS.accountPasswordLost(a), true, '그 계정으로는 붙지 않는다');
});

test('S11 복원이 합칠 키 저장소를 못 읽은 것은 ‘없음’ 이 아니다 — 까닭(코드)을 말하고 합치지 않는다', async () => {
  const { keyStoreNow } = await import('../src/backup/keyStoreNow.js'); const d = fs.mkdtempSync(path.join(DIR, 'ks-')); assert.deepEqual(keyStoreNow(d), { text: '', issue: '' }, '파일도 보존본도 없을 때만 없음');
  fs.mkdirSync(path.join(d, 'ssh-keys.json')); const r = keyStoreNow(d); assert.equal(r.text, ''); assert.match(r.issue, /읽지 못해\(EISDIR\)/);
});

test('S12 디스크 점검 — 로그는 못 읽고 디스크 값에서 401 을 받은 정지에도 접속처를 적는다(주소를 고치면 풀린다)', async (t) => {
  const http = await import('node:http'); const SC = await import('../src/diskbad/scan.js'); const { idracAuthDev } = await import('../src/idrac/authDev.js'); const seen = [];
  const srv = http.createServer((q, r) => { seen.push(q.url); q.resume(); r.writeHead(/\/sel\b/i.test(q.url) ? 401 : 403, { 'content-type': 'application/json' }); r.end('{}'); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => { srv.closeAllConnections?.(); srv.close(); });
  const s = { id: 's12', name: 's12', host: `http://127.0.0.1:${srv.address().port}`, username: 'root', password: 'I#1' }; const res = await SC.scanOne(s, { mock: false }).catch((e) => ({ reason: String(e?.message) })); const G = SC.diskBadAuthStops();
  assert.ok(G.authStopFor(idracAuthDev(s)) && (res.vals?.status === 'auth' || res.sel?.status === 'auth'), `전제 — 로그가 아니라 디스크 값 · SEL 에서 멈췄다(${JSON.stringify(res).slice(0, 200)} · ${seen.join()})`); assert.equal(G.authStopFor(idracAuthDev({ ...s, host: '10.66.12.9' })), null, '다른 곳의 거부다');
});

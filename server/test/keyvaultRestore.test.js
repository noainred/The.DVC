// 키볼트 단계 1 — 재반증(2026-12-23)에서 재현된 소비처 쪽 결함의 회귀: 백업 복원이 ‘풀지 못함’ 표지를 잃음 · 암호화 키를 잃은 뒤 같은 SSH 키를 다시 넣지 못함 · 접속처가 다른 정지 기록의 복원 ·
//   늦게 끝난 옛 비밀번호의 성공이 새 비밀번호의 정지를 풂 · 못 붙는 서버를 ‘접속에 영향 없음’ 으로 셈. 규칙 src/keyvault/CLAUDE.md · 기록 docs/design/key-vault/README.md §10. 이름 앞 기호는 지적 번호다.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvrest-'));
process.env.CONFIG_DIR = DIR; process.env.AUTH_ENABLED = 'true'; process.env.DATA_SOURCE = 'live'; process.env.SETTINGS_OWNERS = 'own'; process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const BM = await import('../src/bmstor/registry.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const KS = await import('../src/bmusage/onboard/keyStore.js');
const KB = await import('../src/bmusage/onboard/keyBundle.js'); const SR = await import('../src/backup/stagedRestore.js'); const { createAuthGuard } = await import('../src/util/authGuard.js');
const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }] };
const KF = path.join(DIR, 'ssh-keys.json'); const readKeys = () => fs.readFileSync(KF, 'utf8');
const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
const key = (name) => { const r = KS.addKey({ name, privateKey: pem() }, { by: 'own' }); assert.equal(r.ok, true, r.reason); return r.key.id; };
const acc = (name, o) => { const r = KS.saveAccount({ name, kind: 'os', username: 'mon', ...o }, { by: 'own' }); assert.equal(r.ok, true, r.reason); return r.account.id; };
const go = (o) => { const r = REFS.resolveOsAuth({ id: 'x', host: '10.66.1.1', port: 22, username: 'root', password: 'Srv#1', ...o }); return r.ok ? `${r.username}/${r.password || r.authKind}` : r.code; };
/** 고른 항목의 비밀 칸을 풀 수 없게 만든다(암호화 키를 잃은 모양). 되돌리는 함수를 준다. */
const lose = (pick) => { const good = readKeys(); const j = JSON.parse(good); for (const o of [...j.accounts, ...j.keys]) for (const k of ['password', 'privateKey', 'passphrase']) if (o[k] && pick(o)) o[k] = o[k].slice(0, -6) + (o[k].endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'); fs.writeFileSync(KF, JSON.stringify(j)); KS._resetKeyStoreForTest(); return () => { fs.writeFileSync(KF, good); KS._resetKeyStoreForTest(); }; };
const lostEnv = (fn) => { process.env.SECRETS_KEY_LOST = 'true'; try { return fn(); } finally { delete process.env.SECRETS_KEY_LOST; } };
/** 가린 번들을 지금 파일과 합쳐 되돌린다(예약 복원이 적용 때 부르는 판정 그대로). */
const restore = (bundle) => { const m = KB.mergeRedactedKeyStore(bundle, readKeys()); fs.writeFileSync(KF, m.text); KS._resetKeyStoreForTest(); return m; };

test('C1 · C3 백업을 되돌렸는데 공통 계정의 비밀번호를 되살릴 수 없으면 — ‘키만 있는 계정’ 이 아니라 ‘풀지 못함’ 이다(고정 서버의 자기 비밀번호가 그 계정 이름으로 나가지 않는다)', () => {
  const k = key('c1-key'); const both = acc('c1-both', { keyRef: k, password: 'Acc#1' }); const ko = acc('c1-ko', { keyRef: k }); const bundle = KB.redactKeyStoreText(readKeys()).text; assert.doesNotMatch(bundle, /enc\$/);
  const pin = (id) => go({ credRef: id, osAuth: 'password' }); assert.deepEqual([pin(both), pin(ko)], ['mon/Acc#1', 'mon/Srv#1'], '전제');
  // C3 — 암호화 키는 멀쩡하고 그 계정을 백업 뒤에 지웠다
  assert.equal(KS._removeAccount(both).ok, true); let m = restore(bundle); assert.deepEqual(m.dropped, ['account:c1-both']);
  assert.deepEqual([pin(both), pin(ko), go({ credRef: both })], ['account-secret-lost', 'mon/Srv#1', 'mon/key'], '키로는 붙는다 · 키만 있던 계정은 그대로'); assert.equal(KS.publicAccountView(KS.accountById(both)).passwordLost, true);
  assert.equal(KS.saveAccount({ id: both, password: 'Acc#2' }, { by: 'own' }).ok, true); assert.equal(pin(both), 'mon/Acc#2');
  // C1 — 암호화 키를 잃은 뒤(표지만 남은 지금 파일) 옛 백업
  const undo = lose((o) => o.id === both); try { lostEnv(() => assert.equal(acc('c1-other', { password: 'O#1' }).length > 0, true)); assert.equal(pin(both), 'account-secret-lost'); m = restore(bundle); assert.equal(pin(both), 'account-secret-lost'); assert.equal(JSON.parse(readKeys()).accounts.find((a) => a.id === both).pwLost, true); } finally { undo(); }
  // 다른 계정이 된 것(로그인 이름이 다름)도 지금 비밀번호를 붙이지 않고 표지를 단다
  const j = JSON.parse(bundle); j.accounts.find((a) => a.id === both).username = 'other'; restore(JSON.stringify(j)); assert.equal(pin(both), 'account-secret-lost');
  assert.equal(KS.saveAccount({ id: both, clearPassword: true }, { by: 'own' }).ok, true); assert.equal(pin(both), 'other/Srv#1', '사람이 지운 비밀번호는 못 푼 것이 아니다');
});

test('C4 풀지 못하던 때 뜬 백업 — 그 뒤 다시 넣은 비밀번호 · 개인키를 빈 값으로 되돌리지 않는다', () => {
  const p = pem(); const kr = KS.addKey({ name: 'c4-key', privateKey: p }, { by: 'own' }); assert.equal(kr.ok, true, kr.reason); const a = acc('c4-acc', { password: 'Acc#1' });
  lose((o) => o.id === a || o.id === kr.key.id); lostEnv(() => acc('c4-other', { password: 'O#1' })); assert.deepEqual([go({ credRef: a }), go({ keyRef: kr.key.id })], ['account-secret-lost', 'key-unreadable'], '전제'); const bundle = KB.redactKeyStoreText(readKeys()).text;
  { const b = JSON.parse(bundle); assert.deepEqual([b.accounts.find((x) => x.id === a).password, b.accounts.find((x) => x.id === a).pwLost, b.keys.find((x) => x.id === kr.key.id).privateKey], ['', true, ''], '전제 — 백업에도 못 푼 표지가 있다'); }
  assert.equal(KS.saveAccount({ id: a, password: 'Acc#2' }, { by: 'own' }).ok, true); assert.equal(KS.addKey({ name: 'c4-again', privateKey: p }, { by: 'own' }).restored, true);
  const m = restore(bundle); assert.ok(m.restored >= 2); assert.deepEqual([go({ credRef: a }), go({ keyRef: kr.key.id })], ['mon/Acc#2', 'root/key']); assert.equal(KS.accountPasswordLost(a), false); assert.equal(JSON.parse(readKeys()).accounts.find((x) => x.id === a).pwLost, undefined);
});

test('C2 암호화 키를 잃은 뒤 같은 SSH 개인키를 다시 등록 — 그 항목을 되살린다(id · 이름 · 폴더 · 기능 · 참조 그대로) · 풀리는 키는 예전처럼 중복이다', () => {
  const p = pem(); const kr = KS.addKey({ name: 'c2-key', privateKey: p, folderCorp: 'vcA', features: ['bm-storage'] }, { by: 'own' }); assert.equal(kr.ok, true, kr.reason); const id = kr.key.id; const dup = KS.addKey({ name: 'c2-dup', privateKey: p }, { by: 'own' }); assert.deepEqual([dup.ok, dup.code], [false, 'dup-key']);
  const n = KS.listKeysRaw().length; const undo = lose((o) => o.id === id); try {
    assert.equal(KS.addKey({ name: 'c2-x', privateKey: p }, { by: 'own' }).code, 'secrets-undecryptable', '키를 잃었다고 확정하기 전에는 암호문을 지킨다'); assert.match(REFS.AUTH_ERROR['key-unreadable'], /되돌리고 재시작.*SECRETS_KEY_LOST=true.*새로 등록/);
    const r = lostEnv(() => KS.addKey({ name: 'c2-new', privateKey: p, folderServer: 'zz', features: ['server-cmd'] }, { by: 'own' })); assert.equal(r.ok, true, r.reason); assert.equal(r.restored, true); assert.deepEqual([r.key.id, r.key.name, r.key.folderCorp, r.key.folderServer || '', r.key.features], [id, 'c2-key', 'vcA', '', ['bm-storage']]);
    assert.equal(KS.listKeysRaw().length, n, '항목이 늘지 않는다'); KS._resetKeyStoreForTest(); assert.equal(KS.listKeysRaw().find((x) => x.id === id).privateKey, p, '재시작 뒤에도');
    assert.equal(KS.addKey({ name: 'c2-dup', privateKey: p }, { by: 'own' }).code, 'dup-key');
  } finally { undo(); }
});

test('C6 정지 기록의 복원 — 접속처가 다르면(백업 기록에 접속처가 없어도) 자격이 같아도 백업 기록이다 · 같은 접속처면 지금 기록', () => {
  const rec = (credHash, addrHash, attempts) => ({ credHash, ...(addrHash ? { addrHash } : {}), attempts, at: 1, since: 1 }); const pick = (bak, cur) => JSON.parse(SR.reconcileAuthStopsText(JSON.stringify({ s: bak }), JSON.stringify({ s: cur })).text).s.attempts;
  assert.equal(pick(rec('h', '', 1), rec('h', 'B', 2)), 1, '이전 릴리스에서 뜬 백업(접속처 없음) + 옮긴 주소의 지금 기록'); assert.equal(pick(rec('h', 'A', 1), rec('h', 'B', 2)), 1); assert.equal(pick(rec('h', 'A', 1), rec('h', 'A', 2)), 2);
  assert.equal(pick(rec('h', 'A', 1), rec('h', '', 2)), 2, '지금 기록이 예전 것이면 자격만 본다'); assert.equal(pick(rec('h1', 'A', 1), rec('h2', 'A', 2)), 1);
  assert.equal(JSON.parse(SR.reconcileAuthStopsText('{}', JSON.stringify({ s: rec('h', 'B', 2) })).text).s.attempts, 2, '백업에 없으면 지금 기록');
});

test('C7 정지 기록 — 다른 자격의 거부 기록은 그 자격이 아닌 결과가 풀지도 덮지도 지우지도 않는다(지금 등록부의 자격일 때만) · 시각을 보지 않는다', () => {
  const g = createAuthGuard({ file: 'kvrest-stops.json' }); let now = 'New#1'; const dev = (password, addr = '10.0.0.1:22') => ({ id: 's', host: 'h', addr, username: 'root', password, isCurrent: () => now === password && addr === '10.0.0.1:22' }); const old = dev('Old#1'); const neu = dev('New#1');
  g.markAuthStopped('s', neu, 'no'); assert.equal(g.clearAuthStop('s', { dev: old }), false); assert.ok(g.peekAuthStop(neu), '옛 비밀번호의 늦은 성공');
  assert.equal(g.markAuthStopped('s', old, 'no').attempts, 1); assert.ok(g.peekAuthStop(neu), '옛 비밀번호의 늦은 거부'); assert.equal(g.authStopFor(old), null, '옛 비밀번호로 묻는 것 — 이 기록은 그 자격의 정지가 아니다'); assert.ok(g.peekAuthStop(neu), '물었다고 지우지 않는다(주기 시작에 읽은 자격)');
  g.clearAuthStop('s', { dev: dev('New#1', '10.0.0.2:22') }); assert.ok(g.peekAuthStop(neu), '같은 비밀번호 · 다른 접속처의 늦은 성공');
  g.clearAuthStop('s', { dev: neu }); assert.equal(g.peekAuthStop(neu), null, '같은 자격의 성공은 푼다');
  // 비밀번호를 되돌렸다 — 옛 자격이 다시 지금 자격이면 그 결과가 이긴다(시계가 되돌아가도 같다)
  g.markAuthStopped('s', neu, 'no'); now = 'Old#1'; assert.equal(g.authStopFor(old), null, '자격이 바뀜 — 다시 시도한다'); g.markAuthStopped('s', old, 'no'); assert.ok(g.peekAuthStop(old), '지금 자격의 진짜 거부는 적는다'); now = 'New#1'; g.markAuthStopped('s', neu, 'no'); now = 'Old#1'; g.clearAuthStop('s', { dev: old }); assert.equal(g.peekAuthStop(neu), null);
  // 등록부를 못 읽으면(모름) 남의 기록에 손대지 않는다 · 자격을 주지 않는 도구는 예전 그대로
  g.markAuthStopped('s', neu, 'no'); g.clearAuthStop('s', { dev: { ...old, isCurrent: () => { throw new Error('x'); } } }); assert.ok(g.peekAuthStop(neu)); const { isCurrent: _i, ...plain } = old; g.clearAuthStop('s', { dev: plain }); assert.equal(g.peekAuthStop(neu), null); g.markAuthStopped('s', neu, 'no'); g.clearAuthStop('s'); assert.equal(g.peekAuthStop(neu), null);
});

test('C7 지금 자격인가(guardCredOf) — 등록부의 지금 값으로 답한다 · 비밀번호 · 주소 · 삭제 · 못 읽음은 ‘아니다’', () => {
  for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id); const r = BM.saveBmServer({ name: 'cur', host: '10.66.9.9', port: 22, username: 'root', password: 'Cur#1', mounts: ['/'] }); const raw = () => BM.listBmServersRaw()[0];
  const at0 = REFS.guardCredOf(raw(), 'bm-storage'); assert.equal(at0.isCurrent(), true); BM.saveBmServer({ ...raw(), id: r.server.id, password: 'Cur#2' }); assert.equal(at0.isCurrent(), false); const at1 = REFS.guardCredOf(raw(), 'bm-storage'); assert.equal(at1.isCurrent(), true);
  BM.saveBmServer({ ...raw(), id: r.server.id, host: '10.66.9.8', password: 'Cur#2' }); assert.equal(at1.isCurrent(), false, '같은 비밀번호 · 다른 주소'); const at2 = REFS.guardCredOf(raw(), 'bm-storage'); BM.removeBmServer(r.server.id); assert.equal(at2.isCurrent(), false); assert.equal(REFS.guardCredOf({ host: 'h', username: 'u', password: 'p' }).isCurrent, undefined, '등록부에 없는 대상(시험 접속 등)은 예전 규칙');
});

/** 옛 비밀번호로 접속해 있는 동안 할 일(during)을 한 번 끼워 넣는 가짜 SSH 서버 — 받은 비밀번호를 seen 에 적는다. */
async function lateSshd(t) {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }); const conns = new Set(); const h = { seen: [], good: 'Right#1', during: null, out: OUT };
  const srv = new ssh2.Server({ hostKeys: [privateKey] }, (c) => { conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c)); c.on('authentication', (x) => { if (x.method === 'none') return x.reject(['password']); if (x.method === 'password') h.seen.push(x.password); return x.password === h.good ? x.accept() : x.reject(['password']); });
    c.on('ready', () => c.on('session', (ok) => ok().on('exec', async (go2) => { const s = go2(); if (h.during) { const f = h.during; h.during = null; await f(); } s.write(h.out); s.exit(0); s.end(); }))); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => { for (const c of conns) c.end(); srv.close(); }); h.port = srv.address().port; return h;
}
const OUT = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000 500 500 50% /\n';
const lateServer = (port) => { for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id); const base = { name: 'late', host: '127.0.0.1', port, username: 'root', mounts: ['/'], enabled: true }; const r = BM.saveBmServer({ ...base, password: 'Right#1' }); assert.equal(r.ok, true, r.reason); return { id: r.server.id, raw: () => BM.listBmServersRaw().find((s) => s.id === r.server.id), set: (password) => assert.equal(BM.saveBmServer({ ...base, id: r.server.id, password }).ok, true) }; };

test('C7 스토리지 주기 — 옛 비밀번호로 접속해 있는 동안 비밀번호를 고치고 새 값이 거부됐으면, 그 주기의 성공이 정지를 풀지 않는다(가짜 SSH 서버가 받은 로그인으로 센다)', async (t) => {
  const h = await lateSshd(t); const P = await import('../src/bmstor/poller.js'); const s = lateServer(h.port);
  h.during = async () => { s.set('Bad#2'); P.bmstorNoteManualAuth(s.raw(), { rejected: true }); assert.ok(P.bmstorAuthStopFor(s.raw()), '전제 — 새 비밀번호의 거부가 기록됐다'); };
  await P.bmCollectNow('interval'); assert.equal(h.during, null, '전제 — 주기가 접속했다'); assert.equal(P.getBmLatest().get(s.id)?.ok, true, '전제 — 그 주기는 성공했다'); assert.ok(P.bmstorAuthStopFor(s.raw()), '정지가 남아 있다');
  const n = h.seen.length; await P.bmCollectNow('interval'); assert.deepEqual(h.seen.slice(n), [], '거부된 비밀번호를 다시 보내지 않는다');
  // 늦은 거부도 덮지 않는다 — 새 비밀번호가 거부된 기록이 옛 비밀번호의 것으로 바뀌면 다음 주기에 새 값이 또 나간다
  s.set('Right#1'); h.during = null; h.good = 'Right#1'; await P.bmCollectNow('interval'); assert.equal(P.bmstorAuthStopFor(s.raw()), null, '맞는 비밀번호를 넣으면 풀린다');
});

test('C7 베어메탈 사용률 주기 — 같은 규칙이다', async (t) => {
  const h = await lateSshd(t); const U = await import('../src/bmusage/poller.js'); const { saveBmUsageSettings } = await import('../src/bmusage/settings.js'); saveBmUsageSettings({ enabled: true, includeUnassigned: true }); const s = lateServer(h.port);
  U._setFleetForTest(async () => ({ bareMetal: [{ serverId: 'late-1', name: 'late', serviceTag: 'LATE001' }], virtualizationHosts: [] })); t.after(() => U._setFleetForTest(null));
  const now = () => ({ key: 'LATE001', name: 'late', osHost: REFS.withResolvedAuth([s.raw()], { feature: 'bm-usage' })[0] });
  h.during = async () => { s.set('Bad#2'); U.recordOsAuthOutcome(now(), { ok: false, errorText: 'All configured authentication methods failed' }); assert.ok(U.osAuthStopFor(now()), '전제'); };
  h.out = '##STAT\ncpu  100 0 100 800 0 0 0 0 0 0\n##END\n';
  const r = await U.pollBmUsageOnce({ trigger: 'auto' }); assert.equal(h.during, null, JSON.stringify(r)); assert.equal(r.okCount, 1, `전제 — 그 주기는 성공했다: ${JSON.stringify(r).slice(0, 400)}`); assert.ok(U.osAuthStopFor(now()), '정지가 남아 있다');
  const n = h.seen.length; await U.pollBmUsageOnce({ trigger: 'auto' }); assert.deepEqual(h.seen.slice(n), [], '거부된 비밀번호를 다시 보내지 않는다');
});

test('C7 iDRAC 정지 · 공통 계정 — 옛 iDRAC 비밀번호의 늦은 성공이 새 비밀번호의 정지를 풀지 않는다 · 공통 계정 비밀번호로 붙는 서버는 서버별 정지를 보지 않는다(계정 단위 정지 하나가 판정한다)', async () => {
  const U = await import('../src/bmusage/poller.js'); const I = await import('../src/idrac/registry.js'); const id = 'c7-idrac'; assert.equal(I.addServer({ id, name: 'c7', host: '10.66.8.1', username: 'root', password: 'New#1' }).ok, true);
  const tg = (password) => ({ key: 'C7IDRAC', idrac: { regId: id, username: 'root', password } }); U.recordIdracAuthOutcome(tg('New#1'), { kind: 'auth', errorText: '401' }); assert.ok(U.idracAuthStopFor(tg('New#1')), '전제');
  U.recordIdracAuthOutcome(tg('Old#1'), { ok: true }); assert.ok(U.idracAuthStopFor(tg('New#1')), '옛 비밀번호의 늦은 성공'); U.recordIdracAuthOutcome(tg('New#1'), { ok: true }); assert.equal(U.idracAuthStopFor(tg('New#1')), null, '지금 비밀번호의 성공은 푼다');
  const own = { key: 'C7ACC', name: 'c7', osHost: { host: '10.66.8.2', port: 22, username: 'mon', password: 'P#1' } }; U.recordOsAuthOutcome(own, { ok: false, errorText: 'All configured authentication methods failed' }); assert.ok(U.osAuthStopFor(own), '전제 — 서버 자기 비밀번호의 정지');
  const shared = { ...own, osHost: { ...own.osHost, credAccountId: `a_${'c'.repeat(12)}`, credVersion: 1 } }; assert.equal(U.osAuthStopFor(shared), null, '계정을 풀어도 이 서버만 빠지지 않게'); assert.ok(U.osAuthStopFor(own), '물었다고 지우지 않는다');
});

test('C5 새 호스트에 백업만 되돌림 — 키 · 공통 계정이 없거나 비어 붙지 못하는 서버는 ‘접속에 영향 없음’ 이 아니다 · 사람이 멈춰 둔 것만 ‘쓰이지 않는 비밀번호’', () => {
  const k = key('c5-key'); const use = (o) => REFS.ownPasswordUse({ id: 'x', host: '10.66.1.1', port: 22, username: 'root', password: '', vaultIssue: 'vault-value-lost', ...o }); const empty = acc('c5-empty', { password: 'E#1' }); { const j = JSON.parse(readKeys()); j.accounts.find((a) => a.id === empty).password = ''; fs.writeFileSync(KF, JSON.stringify(j)); KS._resetKeyStoreForTest(); }
  assert.deepEqual([use({}), use({ keyRef: k }), use({ keyRef: `k_${'e'.repeat(12)}` }), use({ credRef: `a_${'e'.repeat(12)}` }), use({ credRef: empty })], ['used', 'idle', 'blocked', 'blocked', 'blocked']);
  assert.equal(KS.markKeyRetired(k).ok, true); assert.equal(use({ keyRef: k }), 'blocked', '퇴역한 키로는 붙지 않는다');
  const n = key('c5-other'); assert.equal(KS.updateKeyPlacement(n, { folderCorp: 'vcB' }).ok, true); assert.equal(use({ keyRef: n, vcenterId: 'vcA' }), 'idle', '폴더로 막아 둔 것은 사람이 정한 것이다');
});
test('⑥-C6 백업에서 개인키는 비고 키 암호만 가려져 있던 키 — 그 뒤 다시 넣은 개인키를 빈 값으로 되돌리지 않는다', () => {
  const kr = KS.addKey({ name: 'c6-key', privateKey: pem() }, { by: 'own' }); assert.equal(kr.ok, true, kr.reason); const j = JSON.parse(KB.redactKeyStoreText(readKeys()).text); const k = j.keys.find((x) => x.id === kr.key.id); k.privateKey = ''; k.passphrase = KB.REDACTED_SECRET;
  assert.equal(go({ keyRef: kr.key.id }), 'root/key', '전제'); restore(JSON.stringify(j)); assert.equal(go({ keyRef: kr.key.id }), 'root/key');
});

test('⑥-C4 복원을 예약한 뒤 재시작하기 전에 바꾼 공통 계정 비밀번호 — 예약이 옛 값을 굳히지 않는다(예약 파일에는 가림 표지만) · 적용하면 지금 값이다', async () => {
  const BK = await import('../src/backup/service.js'); const a = acc('c4-stage', { password: 'Old#1' }); const m = await BK.createBackup('manual'); const r = await BK.restoreCentral(BK.readBackup(m.name || m.file), { retention: 30, source: 'x' }); assert.deepEqual(r.failed, []);
  const staged = fs.readdirSync(DIR, { recursive: true }).map(String).filter((f) => /restore/i.test(f)).map((f) => path.join(DIR, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8')).join('\n'); assert.match(staged, /c4-stage/, '전제 — 예약에 키 저장소가 있다'); const sealed = JSON.parse(readKeys()).accounts.find((x) => x.id === a).password; assert.ok(!staged.includes(sealed), '예약에 봉인값을 싣지 않는다');
  assert.equal(KS.saveAccount({ id: a, password: 'New#2' }, { by: 'own' }).ok, true); const ap = SR.applyStagedRestore({ configDir: DIR }); assert.deepEqual(ap.failed || [], []); assert.ok(ap.applied.includes('ssh-keys.json')); KS._resetKeyStoreForTest(); BM._resetBmStorCacheForTest?.(); assert.equal(KS.accountById(a).password, 'New#2');
});

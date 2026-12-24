// 키볼트 단계 2 — 공통 계정의 이름에 **이 서버만의 비밀번호**(등록부 splits — 일괄 비밀번호 변경이 나눈 서버)를 쓰는 서버와 만나는 자리: 저장 전 확인 · 옮겨 가기 · 구분 바꾸기 · 접속 시험 · 묶음 · 화면의 수.
//   규칙: 그런 서버로는 계정의 비밀번호를 확인하지 않는다(통해도 확인이 아니고, 공통 비밀번호를 보내면 거부돼 계정을 쓰는 서버 전부가 멈춘다) · 계정의 값을 바꿔도 그 서버는 그대로다 · 대수를 따로 말한다.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvsplit-'));
process.env.CONFIG_DIR = DIR; process.env.DATA_SOURCE = 'live'; process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const OPS = await import('../src/keyvault/ops.js'); const A = await import('../src/keyvault/accounts.js'); const GO = await import('../src/keyvault/groupOps.js'); const V = await import('../src/keyvault/view.js'); const OUT = await import('../src/sshaccess/outcome.js'); const { buildKeyVaultView } = await import('../src/keyvault/index.js');
const BM = await import('../src/bmstor/registry.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const SVC = await import('../src/sshaccess/service.js');
const ST = await import('../src/sshaccess/state.js'); const DC = await import('../src/datacenter/store.js');
const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
for (const id of ['dca', 'dcb']) assert.equal(DC.addDatacenter({ id, name: id.toUpperCase() }).ok, true);
for (const [v, d] of [['vcA', 'dca'], ['vcB', 'dcb']]) assert.equal(DC.setVcenterDatacenter(v, d).ok, true);

/** 가짜 SSH 서버 하나가 127.0.0.0/8 전부를 받는다 — 서버마다 다른 루프백 주소. seen = ['주소 계정/비밀번호|key'], ok(주소, 계정, 비밀번호|'key') 가 참이면 들인다. */
const H = { seen: [], ok: () => true };
const hostKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const conns = new Set();
const srv = new ssh2.Server({ hostKeys: [hostKey] }, (c) => { const at = String(c._sock?.localAddress || '').replace('::ffff:', ''); conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', (x) => { if (x.method === 'none') return x.reject(['password', 'publickey']); const cred = x.method === 'password' ? x.password : 'key'; if (x.method === 'password' || x.signature) H.seen.push(`${at} ${x.username}/${cred}`); return H.ok(at, x.username, cred) ? x.accept() : x.reject(['password', 'publickey']); });
  c.on('ready', () => c.on('session', (ok) => ok().on('exec', (go) => { const s = go(); s.write('ok\n'); s.exit(0); s.end(); }))); });
await new Promise((r) => srv.listen(0, '0.0.0.0', r)); const PORT = srv.address().port; test.after(() => { for (const c of conns) c.end(); srv.close(); });
const logins = async (fn) => { const n = H.seen.length; const r = await fn(); return [r, H.seen.slice(n)]; };

let n = 1;
const raw = (id) => BM.listBmServersRaw().find((s) => s.id === id); const addrOf = (id) => { const s = raw(id); return addrKey(s.host, s.port, s.username); };
const mk = (over = {}) => { n += 1; const r = BM.saveBmServer({ name: `s${n}`, host: `127.0.1.${n}`, port: PORT, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...over }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const hostOf = (id) => raw(id).host;
const approve = (id, dc = 'dca') => { const r = BM.setBmServersInherit([{ id, expectAddr: addrOf(id), expectKey: BM.inheritKeyOf(raw(id)), dc }], { by: 'own' }); assert.equal(r.done.length, 1, JSON.stringify(r)); };
const at = (id, o = { feature: 'bm-usage' }) => { const a = REFS.resolveOsAuth(raw(id), o); return a.ok ? `${a.username}/${a.password || 'key'}` : a.code; };
const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
/** 저장 — 그 법인 · 구분에 이미 계정이 있으면 그 계정을 여는 화면처럼 id 를 붙인다(id: '' 를 주면 붙이지 않는다). */
const acct = (o = {}, rest = {}) => { const id = A.listAccts().find((x) => x.corp === (o.corp || 'dca') && x.kind === (o.kind || 'bm-linux'))?.id; return OPS.saveKindAccount({ input: { ...(id ? { id } : {}), corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'mon', password: 'Mon#1', ...o }, by: 'own', ...rest }); };
const noSecret = (r, ...xs) => { const s = JSON.stringify(r); for (const x of ['Mon#1', 'Mon#2', 'Own#1', 'PRIVATE KEY', ...xs]) assert.ok(!s.includes(x), `응답에 비밀: ${x}`); };
function clean() {
  for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id); for (const a of A.listAccts()) A.dropAcct(a.id); for (const k of A.listKinds()) if (k.custom) A.dropKind(k.key);
  for (const x of ST.listAssign() || []) ST.setAssign(x.corp, x.level, null); for (const x of ST.listAccountStops() || []) ST.clearAccountStop(x.account); H.ok = () => true;
}

/** 그 서버에 이 서버만의 비밀번호를 둔다(일괄 변경이 부르는 함수 그대로). */
const line = (id, account, login = 'mon', password = 'Rnd#7') => { const r = BM.putBmServerSplits([{ sid: id, acct: account, login, password, expectAddr: addrOf(id) }], { by: 'rotate' }); assert.equal(r.ok, true, r.reason); };
const kind = (key) => { const k = A.kindInput({ key, name: key, base: 'bm-linux' }, { create: true, features: ['bm-usage', 'bm-storage', 'server-cmd', 'server-info'] }); assert.equal(k.ok, true, k.reason); assert.equal(A.putKind(k.next).ok, true); };
const item = (id) => ({ id, expectAddr: addrOf(id), expectKey: BM.inheritKeyOf(raw(id)) }); const stops = () => (ST.listAccountStops() || []).length;
/** 그 서버가 지금 받는 비밀번호 — 나뉜 서버는 자기 것만, 나머지는 공통 것만. */
const doors = (map) => { H.ok = (h, u, p) => map[h] === p; };

test('① 구분 전체 계정의 새 비밀번호 — 자기 비밀번호를 쓰는 서버는 후보가 아니고 값도 그대로다 · 대수를 따로 말한다', async () => {
  clean(); const a = mk(); const b = mk(); await acct(); const id = A.listAccts()[0].id; approve(a); approve(b); line(a, id); assert.deepEqual([at(a), at(b)], ['mon/Rnd#7', 'mon/Mon#1']);
  let [r, l] = await logins(() => acct({ password: 'Mon#2' }, { dryRun: true })); assert.deepEqual([r.code, r.candidates.map((x) => x.id), r.effect.uses, r.effect.splitN, l], ['need-verify', [b], 2, 1, []]); noSecret(r, 'Rnd#7');
  [r, l] = await logins(() => acct({ password: 'Mon#2' }, { verifyServerId: a })); assert.deepEqual([r.code, l], ['need-verify', []], '골라도 그 서버로는 확인하지 않는다');
  doors({ [hostOf(a)]: 'Rnd#7', [hostOf(b)]: 'Mon#2' }); [r, l] = await logins(() => acct({ password: 'Mon#2' }, { verifyServerId: b })); assert.equal(r.ok, true, r.reason); assert.deepEqual([l, at(a), at(b), r.effect.splitN], [[`${hostOf(b)} mon/Mon#2`], 'mon/Rnd#7', 'mon/Mon#2', 1]);
  const p = OPS.previewKindAccount({ corp: 'dca', kind: 'bm-linux' }); assert.deepEqual([p.effect.uses, p.effect.splitN, p.candidates.map((x) => x.id)], [2, 1, [b]]);
  // 남은 서버가 모두 자기 비밀번호면 확인할 데가 없다 — 로그인 없이 ‘미확인’ 으로
  BM.removeBmServer(b); [r, l] = await logins(() => acct({ password: 'Mon#3' })); assert.equal(r.ok, true, r.reason); assert.deepEqual([l, r.account.verifiedAt, r.effect.uses, r.effect.splitN, at(a)], [[], null, 1, 1, 'mon/Rnd#7']);
});

test('② 계정이 SSH 키로 바뀌면 그 서버도 키로 붙는다 — 후보이고, 따로 세지 않는다', async () => {
  clean(); const a = mk(); await acct(); const id = A.listAccts()[0].id; approve(a); line(a, id); const k = KS.addKey({ name: 'sp-key', privateKey: pem() }, { by: 'own' }); assert.equal(k.ok, true, k.reason);
  const [r, l] = await logins(() => acct({ auth: 'ssh-key', password: undefined, keyRef: k.key.id }, { dryRun: true })); assert.deepEqual([r.code, r.candidates?.map((x) => x.id), r.effect.splitN, l], ['need-verify', [a], undefined, []], JSON.stringify(r));
});

test('③ 계정을 지워 다음 단계로 옮겨 가는 서버 — 옮겨 갈 계정에 자기 비밀번호가 있으면 확인할 것이 없다 · 지운 계정에 딸린 비밀번호도 지운다', async () => {
  clean(); kind('db'); const a = mk(); const b = mk(); await acct(); const base = A.listAccts()[0].id; approve(a); line(a, base); await acct({ kind: 'db', username: 'dbm', password: 'Db#1' }); const db = A.listAccts().find((x) => x.kind === 'db').id;
  assert.equal(BM.setBmServersKind([{ id: a }, { id: b }], 'db').done.length, 2); approve(a); approve(b); line(b, db, 'dbm', 'RndDb#8'); assert.deepEqual([at(a), at(b)], ['dbm/Db#1', 'dbm/RndDb#8']);
  let [r, l] = await logins(() => OPS.removeKindAccount({ id: db, dryRun: true })); assert.deepEqual([r.code, r.candidates?.map((x) => x.id), l], ['need-verify', [b], []], '공통 비밀번호로 붙게 될 서버만 후보다');
  doors({ [hostOf(a)]: 'Rnd#7', [hostOf(b)]: 'Mon#1' }); [r, l] = await logins(() => OPS.removeKindAccount({ id: db, verifyServerId: b })); assert.equal(r.ok, true, r.reason); assert.deepEqual([l, at(a), at(b), stops()], [[`${hostOf(b)} mon/Mon#1`], 'mon/Rnd#7', 'mon/Mon#1', 0]);
  assert.deepEqual([!!raw(a).split, !!raw(b).split], [true, false], '지운 계정의 줄은 남지 않는다');
});

test('④ 구분을 바꾸며 승인 — 새 계정에 자기 비밀번호가 있는 서버는 로그인해 보지 않는다', async () => {
  clean(); kind('db'); const a = mk(); const b = mk(); await acct(); const base = A.listAccts()[0].id; approve(a); line(a, base); assert.equal(BM.setBmServersKind([{ id: a }, { id: b }], 'db').done.length, 2);
  let [r, l] = await logins(() => OPS.setServersKind({ items: [item(a), item(b)], kind: '', approve: true, dryRun: true })); assert.deepEqual([r.code, r.candidates?.map((x) => x.id), l], ['need-verify', [b], []]);
  doors({ [hostOf(a)]: 'Rnd#7', [hostOf(b)]: 'Mon#1' }); [r, l] = await logins(() => OPS.setServersKind({ items: [item(a), item(b)], kind: '', approve: true, verifyServerId: b })); assert.equal(r.ok, true, r.reason); assert.deepEqual([l, at(a), at(b), stops()], [[`${hostOf(b)} mon/Mon#1`], 'mon/Rnd#7', 'mon/Mon#1', 0]);
});

test('⑤ 접속 시험 — 그 서버만의 비밀번호로 시험한다. 공통 비밀번호를 보내 거부되면 계정을 쓰는 서버 전부가 멈춘다', async () => {
  clean(); const a = mk(); const b = mk(); await acct(); const id = A.listAccts()[0].id; approve(a); approve(b); line(a, id); doors({ [hostOf(a)]: 'Rnd#7', [hostOf(b)]: 'Mon#1' });
  const [r, l] = await logins(() => OPS.testTarget({ serverId: a, which: 'shared', by: 'own' })); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual([l, stops(), at(b)], [[`${hostOf(a)} mon/Rnd#7`], 0, 'mon/Mon#1']); noSecret(r, 'Rnd#7');
});

test('⑥ 묶음 계정(vCenter) — 후보 · 대수가 같은 규칙이다', async () => {
  clean(); const a = mk(); const b = mk(); const save = (input, o = {}) => GO.saveBmGroup({ corp: 'dca', groupId: 'vcA', groupName: 'A', base: 'bm-linux', input, by: 'own', ...o });
  let r = await save({ auth: 'password', username: 'grp', password: 'Grp#1' }); assert.equal(r.ok, true, r.reason); const id = r.account.id; approve(a); approve(b); line(a, id, 'grp'); assert.deepEqual([at(a), at(b)], ['grp/Rnd#7', 'grp/Grp#1']);
  let l; [r, l] = await logins(() => save({ password: 'Grp#2' }, { dryRun: true })); assert.deepEqual([r.code, r.candidates?.map((x) => x.id), r.effect.uses, r.effect.splitN, l], ['need-verify', [b], 2, 1, []]); noSecret(r, 'Grp#1', 'Grp#2', 'Rnd#7');
  doors({ [hostOf(a)]: 'Rnd#7', [hostOf(b)]: 'Grp#2' }); [r, l] = await logins(() => save({ password: 'Grp#2' }, { verifyId: b })); assert.equal(r.ok, true, r.reason); assert.deepEqual([l, at(a), at(b)], [[`${hostOf(b)} grp/Grp#2`], 'grp/Rnd#7', 'grp/Grp#2']);
});

test('⑦ 화면 — 자기 비밀번호로 붙은 성공은 그 계정이 확인된 것이 아니다', async () => {
  clean(); const a = mk(); const b = mk(); await acct(); const id = A.listAccts()[0].id; approve(a); approve(b); line(a, id);
  const seen = (sid) => { const [s] = REFS.withResolvedAuth([raw(sid)], { feature: 'bm-usage' }); OUT.noteCredOutcome(s, { ok: true, rejected: false, feature: 'bm-usage' }); V.invalidate(); };
  const view = async () => { const s = await V.buildScope({ corp: 'dca', kind: 'bm-linux' }); const x = s.accounts.find((y) => y.acct === id); return [x.state, x.uses, x.splitN, s.rows.filter((y) => y.ref === `bm:${a}`).map((y) => [y.split, y.state])]; };
  seen(a); assert.deepEqual(await view(), ['unverified', 2, 1, [['own', 'ok']]]); seen(b); assert.equal((await view())[0], 'ok');
});

test('⑧ 대상 전용 계정 — 확인하는 사이 그 서버의 비밀번호를 누가 바꿨으면 덮지 않는다', async () => {
  clean(); const a = mk({ password: 'Own#1', username: 'svc' }); H.ok = () => { BM.setBmServerOwn(a, { username: 'svc', password: 'Late#9' }); return true; };
  const [r] = await logins(() => OPS.saveServerOwn({ serverId: a, expectAddr: addrOf(a), input: { auth: 'password', username: 'svc', password: 'New#2' }, by: 'own' })); assert.equal(r.code, 'moved', JSON.stringify(r)); assert.equal(at(a), 'svc/Late#9'); noSecret(r, 'New#2', 'Late#9');
});

test('⑨ 첫 화면의 수 — 자기 비밀번호를 쓰는 서버는 ‘공통’ 이 아니라 ‘전용’ 으로 센다 · 엣지가 수집하는 서버의 구분은 여기서 바꾸지 않는다', async () => {
  clean(); const a = mk(); const b = mk(); await acct(); const id = A.listAccts()[0].id; approve(a); approve(b); const of = () => { const c = buildKeyVaultView().bm?.['bm-linux'] || buildKeyVaultView().kinds?.['bm-linux'] || buildKeyVaultView(); return JSON.stringify(c); };
  const before = of(); line(a, id); const after = of(); assert.match(before, /"own":0,"shared":2/); assert.match(after, /"own":1,"shared":1/);
  kind('db'); const e = mk({ agent: 'edge1' }); const r = await OPS.setServersKind({ items: [item(e)], kind: 'db', by: 'own' }); assert.equal(r.code, 'edge-delegated'); assert.equal(raw(e).kind, undefined);
});

test('⑪ 이 서버만의 비밀번호가 없어진 서버의 승인 — 막지 않지만 붙지 않는다고 말하고, 줄과 대상이 푸는 길까지 보인다', async () => {
  clean(); const a = mk(); const b = mk(); await acct(); const id = A.listAccts()[0].id; approve(a); line(a, id); const s = raw(a); const moved = BM.saveBmServer({ ...s, host: '127.0.1.250' }); assert.equal(moved.ok, true, moved.reason); assert.equal(BM.inheritActive(raw(a)), false);
  doors({ [hostOf(b)]: 'Mon#1' }); const go = (o = {}) => OPS.setServersKind({ items: [item(a), item(b)], kind: '', approve: true, verifyServerId: b, by: 'own', ...o }); let [r, l] = await logins(() => go({ dryRun: true })); assert.deepEqual([r.effect.splitMissing, l], [{ n: 1, names: [raw(a).name] }, []], JSON.stringify(r));
  [r, l] = await logins(() => go()); assert.equal(r.ok, true, r.reason); assert.deepEqual([r.approved, r.effect.splitMissing, l, at(a), at(b)], [2, { n: 1, names: [raw(a).name] }, [`${hostOf(b)} mon/Mon#1`], 'split-missing', 'mon/Mon#1']);
  V.invalidate(); const row = (await V.buildScope({ corp: 'dca', kind: 'bm-linux' })).rows.find((x) => x.ref === `bm:${a}`); assert.equal(row.why, '이 서버만의 비밀번호가 없습니다'); assert.match(row.whyMore, /다시 넣거나 설정 › 보안 › 서버 접속에서 공통 비밀번호로 되돌리세요/);
  const t = await V.buildTarget(`bm:${a}`); assert.ok(t.steps.some((x) => /공통 비밀번호로 되돌리세요/.test(x.why || '')), JSON.stringify(t.steps)); r = await OPS.setServersKind({ items: [item(b)], kind: '', approve: true, verifyServerId: b, by: 'own' }); assert.equal(r.effect.splitMissing, undefined);
});

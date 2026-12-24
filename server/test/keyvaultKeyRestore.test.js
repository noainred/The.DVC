// 키볼트 — 풀지 못하던 SSH 키를 계정 창의 ‘새 키’ 칸에 다시 넣는 길(암호화 키를 잃고 SECRETS_KEY_LOST 로 재시작한 뒤). 판정(dryRun)이 키 저장소에 실제로 써서, 본인 확인(OTP)이 틀려도 개인키가 저장되고 이어지는 저장은 dup-key 로 끝났다(재현).
//   규칙: 판정은 쓰지 않는다 · 되살린 키도 폴더 규칙을 본다 · 뒤의 저장이 실패해도 원래 있던 키를 지우지 않는다 · 퇴역한 키는 되살리지 않는다 · 응답과 감사가 되살린 것을 말한다.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

process.env.AUTH_ENABLED = 'true'; process.env.DATA_SOURCE = 'live'; process.env.SETTINGS_OWNERS = 'own'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; process.env.SECRETS_KEY_LOST = 'true'; delete process.env.CENTRAL_URL;
const DIR = process.env.CONFIG_DIR; const { generateSecret, generateToken } = await import('../src/auth/totp.js'); const TOTP = generateSecret();
fs.writeFileSync(path.join(DIR, 'users.json'), JSON.stringify({ users: [{ username: 'own', role: 'admin', totpEnabled: true, totpSecret: TOTP }] }));
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const OPS = await import('../src/keyvault/ops.js'); const TG = await import('../src/keyvault/targets.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const BM = await import('../src/bmstor/registry.js'); const DC = await import('../src/datacenter/store.js'); const { store } = await import('../src/store.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { listAuditByActionPrefix } = await import('../src/audit.js');
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'vCenter A' }, { id: 'vcB', name: 'vCenter B' }] }; for (const [d, v] of [['dca', 'vcA'], ['dcb', 'vcB']]) { assert.equal(DC.addDatacenter({ id: d, name: d.toUpperCase() }).ok, true); assert.equal(DC.setVcenterDatacenter(v, d).ok, true); }
const FILE = path.join(DIR, 'ssh-keys.json'); const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
/** 그 키의 암호문을 풀 수 없게 만든다(저장된 봉인을 망가뜨린다). */
function lose(id, extra = {}) { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); const k = j.keys.find((x) => x.id === id); k.privateKey = k.privateKey.slice(0, -6) + (k.privateKey.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'); Object.assign(k, extra); fs.writeFileSync(FILE, JSON.stringify(j)); KS._resetKeyStoreForTest(); assert.ok(!KS.keyById(id).privateKey); }
let n = 0; const raw = (id) => BM.bmServerRawOf(id); const at = (id) => { const s = raw(id); return addrKey(s.host, s.port, s.username); };
const mk = (vcenterId = 'vcA') => { n += 1; const r = BM.saveBmServer({ name: `s${n}`, host: `10.60.0.${n}`, username: 'root', password: 'Old#1', mounts: ['/'], enabled: true, vcenterId, os: 'linux' }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const lostKey = (over = {}, extra = {}) => { const p = pem(); const r = KS.addKey({ name: `key-${(n += 1)}`, privateKey: p, features: null, ...over }, { by: 'x' }); assert.equal(r.ok, true, r.reason); lose(r.key.id, extra); return { id: r.key.id, name: r.key.name, p }; };
const own = (id, p, o = {}) => OPS.saveServerOwn({ serverId: id, expectAddr: at(id), verify: false, input: { auth: 'ssh-key', username: 'root', newKey: { name: 'typed-name', privateKey: p } }, by: 'own', ...o });
const quiet = async (fn) => { const w = console.warn; console.warn = () => {}; try { return await fn(); } finally { console.warn = w; } };

test('① 판정은 쓰지 않는다 — 세 저장(구분 전체 · 묶음 · 대상 전용) 모두 파일이 바이트까지 같고, 이어지는 저장은 되살린다', async () => quiet(async () => {
  const s = mk(); const cases = [['대상 전용', (p, dryRun) => own(s, p, { dryRun })], ['구분 전체', (p, dryRun) => OPS.saveKindAccount({ input: { corp: 'dcb', kind: 'bm-linux', auth: 'ssh-key', username: 'root', newKey: { name: 'typed-name', privateKey: p } }, by: 'own', dryRun })], ['묶음', (p, dryRun) => TG.saveGroupAccount({ corp: 'dca', kind: 'bm-linux', groupId: 'vcA', acct: '', input: { auth: 'ssh-key', username: 'root', newKey: { name: 'typed-name', privateKey: p } }, by: 'own', dryRun })]];
  for (const [name, save] of cases) {
    const k = lostKey(); const was = fs.readFileSync(FILE); let r = await save(k.p, true); assert.equal(r.ok, true, `${name} ${r.reason}`); assert.ok(was.equals(fs.readFileSync(FILE)), `${name} 판정이 키 저장소에 썼다`); assert.ok(!KS.keyById(k.id).privateKey);
    r = await save(k.p, false); assert.equal(r.ok, true, `${name} ${r.reason}`); assert.equal(KS.keyById(k.id).privateKey, k.p, name); assert.equal(r.keyRestored, k.name); assert.match(r.note, new RegExp(`그 키를 되살렸습니다 — 이름은 ‘${k.name}’ 그대로`)); assert.ok(!KS.listKeysRaw().some((x) => x.name === 'typed-name')); assert.ok(!JSON.stringify(r).includes('PRIVATE KEY'));
  }
  assert.equal(KS.keyById(raw(s).keyRef)?.privateKey?.includes('PRIVATE KEY'), true);
}));

test('② 되살린 키도 폴더 규칙을 본다 · 퇴역한 키는 되살리지 않는다 · 뒤의 등록부 쓰기가 실패해도 원래 키를 지우지 않는다', async () => quiet(async () => {
  const s = mk(); let k = lostKey({ folderCorp: 'vcB' }); let r = await own(s, k.p); assert.equal(r.code, 'key-folder', JSON.stringify(r)); assert.ok(!KS.keyById(k.id).privateKey); assert.equal(raw(s).keyRef || '', '');
  k = lostKey({}, { status: 'retired', retiredAt: Date.now() }); r = await own(s, k.p); assert.deepEqual([r.ok, r.code], [false, 'key-missing']); assert.match(r.reason, /퇴역/); assert.ok(!KS.keyById(k.id).privateKey);
  k = lostKey(); const user = mk(); const u = BM.setBmServerOwn(user, { username: 'root', keyRef: k.id }, { expectAddr: at(user) }); assert.equal(u.ok, true, u.reason); const count = KS.listKeysRaw().length; const REG = path.join(DIR, 'bm-storage.json'); const mv = fs.renameSync;
  fs.renameSync = (a, b) => { if (b === REG) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(a, b); }; try { r = await own(s, k.p); } finally { fs.renameSync = mv; }
  assert.equal(r.keyRestored, k.name, '키는 이미 되살아났다 — 실패한 저장도 말한다'); assert.match(r.reason, new RegExp(`다만 넣은 키는 이미 등록돼 있던 ‘${k.name}’ 라 그 키는 되살아났습니다`));
  assert.equal(r.ok, false); assert.deepEqual([KS.listKeysRaw().length, KS.keyById(k.id)?.privateKey], [count, k.p], '원래 있던 키는 남는다(그 키를 쓰는 서버가 있다)');
  // 정말 새 키면 예전처럼 도로 지운다
  const fresh = pem(); fs.renameSync = (a, b) => { if (b === REG) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(a, b); }; try { r = await own(s, fresh); } finally { fs.renameSync = mv; } assert.deepEqual([r.ok, KS.listKeysRaw().length, r.keyRestored], [false, count, undefined]);
  // 묶음 · 구분 전체 저장이 키를 되살린 뒤 실패해도 같다(계정 저장 · 지정 저장이 각각 실패)
  const broken = async (at2, fn) => { fs.renameSync = (a, b) => { if (at2(b)) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(a, b); }; try { return await fn(); } finally { fs.renameSync = mv; } }; const newKey = () => ({ name: 'typed-name', privateKey: k.p });
  const group = () => TG.saveGroupAccount({ corp: 'dcb', kind: 'bm-linux', groupId: 'vcB', acct: '', input: { auth: 'ssh-key', username: 'root', newKey: newKey() }, by: 'own' });
  k = lostKey(); let seen = 0; r = await broken((b) => b === FILE && (seen += 1) === 2, group); assert.deepEqual([r.ok, r.keyRestored, KS.keyById(k.id).privateKey], [false, k.name, k.p], JSON.stringify(r));
  { // 구분 전체 — 키를 되살린 바로 뒤에 저장소가 잠긴다(판정 때 잠겨 있으면 키를 되살리기 전에 거절한다)
    const { openRawDb } = await import('./_rawDb.js'); const save = () => OPS.saveKindAccount({ input: { corp: 'dca', kind: 'bm-linux', auth: 'ssh-key', username: 'root', newKey: newKey() }, by: 'own' }); const db = openRawDb(path.join(DIR, 'keyvault.db')); k = lostKey();
    try { db.exec('BEGIN IMMEDIATE'); r = await save(); assert.deepEqual([r.ok, r.keyRestored, KS.keyById(k.id).privateKey], [false, undefined, ''], '아무것도 되살리지 않았다'); db.exec('ROLLBACK');
      fs.renameSync = (a, b) => { mv(a, b); if (b === FILE) { fs.renameSync = mv; db.exec('BEGIN IMMEDIATE'); } }; r = await save(); assert.deepEqual([r.ok, r.keyRestored, KS.keyById(k.id).privateKey], [false, k.name, k.p], r.reason); db.exec('ROLLBACK'); } finally { fs.renameSync = mv; db.close(); }
  }
  k = lostKey(); r = await broken((b) => path.basename(b) === 'ssh-access-state.json', group); assert.deepEqual([r.ok, r.keyRestored], [false, k.name], JSON.stringify(r)); assert.match(r.reason, /^묶음에 지정하지 못해 저장하지 않았습니다 — .*되살아났습니다/);
}));

test('③ 라우트 — 본인 확인이 비었거나 틀리면 키 저장소가 바이트까지 그대로다 · 맞으면 저장되고 감사에 되살린 키 이름이 남는다', async (t) => quiet(async () => {
  const express = (await import('express')).default; const { api } = await import('../src/routes/api.js'); const app = express(); app.use(express.json()); app.use((q, _r, next) => { q.user = { username: 'own', role: 'admin', scope: null }; next(); }); app.use('/api', api);
  const srv = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); }); t.after(() => srv.close()); const s = mk(); const k = lostKey(); const was = fs.readFileSync(FILE);
  const put = async (otp) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/settings/key-vault/target`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ref: `bm:${s}`, expectAddr: at(s), auth: 'ssh-key', username: 'root', newKey: { name: 'typed-name', privateKey: k.p }, verify: false, ...(otp === undefined ? {} : { otp }) }) }); return [r.status, await r.json()]; };
  for (const otp of [undefined, '000000']) { const [st, j] = await put(otp); assert.ok(st === 401 || st === 403, `${st} ${JSON.stringify(j)}`); assert.ok(was.equals(fs.readFileSync(FILE)), '본인 확인 전에 썼다'); }
  const left = 30_000 - (Date.now() % 30_000); if (left < 3_000) await new Promise((r) => { setTimeout(r, left + 50); }); const [st, j] = await put(generateToken(TOTP)); assert.deepEqual([st, j.ok, j.keyRestored], [200, true, k.name], JSON.stringify(j)); assert.equal(KS.keyById(k.id).privateKey, k.p);
  const log = JSON.stringify(await listAuditByActionPrefix(['key-vault.'], { limit: 20 })); assert.ok(log.includes('keyRestored') && log.includes(k.name), log); assert.ok(!log.includes('PRIVATE KEY') && !log.includes(k.p.slice(40, 80)));
}));

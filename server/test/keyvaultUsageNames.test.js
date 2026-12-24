// 사용 기록의 계정 이름(view.js buildUsage) — 저장소를 못 읽었거나 꺼 둔 동안 ‘지운 계정 · 지운 키’ 라고 하지 않는다(못 읽음은 없음이 아니다) · 변경 이력이 가리키는 대상의 이름.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvusage-'));
Object.assign(process.env, { CONFIG_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'live' }); delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const V = await import('../src/keyvault/view.js'); const A = await import('../src/keyvault/accounts.js'); const VDB = await import('../src/keyvault/db.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const BM = await import('../src/bmstor/registry.js'); const DC = await import('../src/datacenter/store.js'); const U = await import('../src/sshaccess/usage.js');
assert.equal(DC.addDatacenter({ id: 'dca', name: '한국' }).ok, true); assert.equal(DC.setVcenterDatacenter('vcA', 'dca').ok, true);
const s1 = BM.saveBmServer({ name: 'app-1', host: '10.80.2.1', port: 22, username: 'root', password: 'Own#Ex1', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux' }).server; BM.saveBmServer({ name: 'app-2', host: '10.80.2.2', port: 22, username: 'root', password: 'Own#Ex2', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux' });
const kv = A.putAcct({ corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'base', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: 'Base#Ex1' }, { by: 'own', pwChanged: true }).account.id;
const shared = KS.saveAccount({ name: 'gAll', kind: 'os', corp: 'vcA', username: 'gall', password: 'Grp#Ex1' }, { by: 'own' }).account.id;
const GONE = 'a_000000000001'; const T0 = Math.floor(Date.now() / 3_600_000) * 3_600_000; const use = (fingerprint, server, i) => U.noteKeyUse({ fingerprint, server, corp: 'vcA', feature: 'bm-usage', ok: true, code: 'ok' }, { now: T0 + i });
use(`ACCT:${kv}`, 'app-1', 1); use(`ACCT:${shared}`, 'app-1', 2); use('ACCT:kv_0123456789ab', 'app-1', 3); use(`ACCT:${GONE}`, 'app-1', 4); use(`SHA256:${'z'.repeat(43)}`, 'app-1', 5); use(`OWN:${s1.id}`, 'app-1', 6); use(`OWN:${s1.id}~split`, 'app-1', 7);
const gone = A.putAcct({ corp: 'dca', kind: 'bm-windows', auth: 'password', username: 'old', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: 'Old#Ex1' }, { by: 'own', pwChanged: true }).account.id; assert.equal(A.dropAcct(gone, { by: 'own' }).ok, true); use(`ACCT:${gone}`, 'app-1', 8);
const names = async (o = {}) => { V.invalidate(); const r = await V.buildUsage(o); return { ...r, who: Object.fromEntries(r.rows.map((x) => [x.acct || 'key', x.who])) }; };
const OWN_ROWS = { [`own:${s1.id}`]: '대상 전용', [`own:${s1.id}~split`]: '이 서버만의 비밀번호' };
async function broken(name, reset, fn) { const F = path.join(DIR, name); reset(); const keep = fs.readFileSync(F); for (const x of ['-wal', '-shm']) fs.rmSync(F + x, { force: true }); fs.writeFileSync(F, name.endsWith('.db') ? 'SQLite format 3\0 깨진 파일'.repeat(200) : '{"broken": ['); reset(); const { warn, error } = console; console.warn = console.error = () => {}; try { return await fn(); } finally { Object.assign(console, { warn, error }); reset(); for (const x of ['-wal', '-shm']) fs.rmSync(F + x, { force: true }); fs.writeFileSync(F, keep); reset(); V.invalidate(); } }
const kvReset = () => { VDB._resetVaultDbForTest(); A._resetKvAccountsForTest(); };

test('U1 다 읽었으면 — 지운 기록이 있는 계정 · 없는 키만 지운 것이라고 한다. 저장소에 없는데 지운 기록도 없는 구분 전체 계정은 모른다', async () => {
  const r = await names(); assert.deepEqual(r.who, { [kv]: 'base', [shared]: 'gAll', [gone]: '지운 계정', kv_0123456789ab: '모름(저장소에서 찾지 못함)', [GONE]: '지운 계정', key: '지운 키', ...OWN_ROWS }); assert.deepEqual([r.namesUnread.length, (await names({ acct: gone })).namesUnread], [1, []]); assert.match(r.namesUnread[0], /지운 기록도 없는.*지워진 것인지 알 수 없습니다/);
});
test('U2 키볼트를 못 읽으면 — 구분 전체 계정은 모름이고 지운 것이 아니라고 말한다. 공통 계정 · 키는 그대로', async () => {
  await broken('keyvault.db', kvReset, async () => { const r = await names(); assert.deepEqual(r.who, { [kv]: '모름(저장소를 읽지 못함)', [gone]: '모름(저장소를 읽지 못함)', kv_0123456789ab: '모름(저장소를 읽지 못함)', [shared]: 'gAll', [GONE]: '지운 계정', key: '지운 키', ...OWN_ROWS }); assert.equal(r.namesUnread.length, 1); assert.match(r.namesUnread[0], /keyvault\.db.*읽지 못해.*모릅니다\(지워진 것이 아닙니다\)/); });
  assert.equal((await names()).who[kv], 'base');
});
test('U3 공통 계정 · 키 저장소를 못 읽으면 — 그 계정과 키가 모름이다. 구분 전체 계정은 그대로', async () => {
  await broken('ssh-keys.json', () => KS._resetKeyStoreForTest(), async () => { const r = await names(); assert.deepEqual(r.who, { [kv]: 'base', [gone]: '지운 계정', kv_0123456789ab: '모름(저장소에서 찾지 못함)', [shared]: '모름(저장소를 읽지 못함)', [GONE]: '모름(저장소를 읽지 못함)', key: '모름(저장소를 읽지 못함)', ...OWN_ROWS }); assert.equal(r.namesUnread.length, 2); assert.match(r.namesUnread.join(), /ssh-keys\.json/); });
});
test('U4 말은 그런 줄이 실제로 있을 때만 · 좁힌 결과를 따른다', async () => {
  await broken('keyvault.db', kvReset, async () => { assert.deepEqual((await names({ acct: `own:${s1.id}` })).namesUnread, []); assert.equal((await names({ acct: kv })).namesUnread.length, 1); assert.equal((await names({ limit: 1 })).namesUnread.length, 1, '받은 줄이 잘려도'); });
});
test('U5 암호화를 끈 동안 — 키볼트의 계정을 지운 것이라 하지 않는다', async () => {
  VAULT.saveSecretsPolicy({ mode: 'plain' }); try { const r = await names(); assert.equal(r.who[kv], '모름(키볼트가 꺼져 있음)'); assert.equal(r.who[shared], 'gAll'); assert.match(r.namesUnread.join(), /지워진 것이 아닙니다/); } finally { VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); V.invalidate(); }
  assert.equal((await names()).who[kv], 'base');
});
test('U6 변경 이력이 가리키는 대상의 이름 — 쓰인 적 없는 서버도. 이력에 없는 대상은 싣지 않고 비밀번호 값도 없다', async () => {
  const s3 = BM.saveBmServer({ name: 'never-used', host: '10.80.2.3', port: 22, username: 'root', password: 'Own#Ex3', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux' }).server; const bare = BM.saveBmServer({ name: 'no-own', host: '10.80.2.4', port: 22, username: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux' }); const idle = BM.saveBmServer({ name: 'no-own-2', host: '10.80.2.5', port: 22, username: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux' }); assert.deepEqual([bare.ok, idle.ok], [true, true], bare.reason);
  VDB.openVaultDb().db.run('INSERT INTO hist (ts, target, event) VALUES (?, ?, ?)', T0, `bm:${bare.server.id}~split`, 'cleared'); const r = await names({ q: 'app-1' });
  const hist = new Set(A.vaultHistory({ limit: 300 }).map((e) => e.target.replace(/~split$/, ''))); assert.ok(hist.has(`bm:${s3.id}`)); assert.equal(r.names[`bm:${s3.id}`], 'never-used'); assert.equal(r.names[`bm:${bare.server.id}`], 'no-own', '이 서버만의 비밀번호만 있던 서버도'); assert.equal(hist.has(`bm:${idle.server.id}`), false); assert.equal(Object.values(r.names).includes('no-own-2'), false); for (const k of Object.keys(r.names)) assert.ok(hist.has(k), k); assert.equal(/#Ex\d|enc\$/.test(JSON.stringify(r)), false);
});
test('U7 저장소 파일이 없어졌거나 새 빈 것으로 바뀌었으면 — 지운 것인지 모른다(파일을 되돌리면 이름이 나온다)', async () => {
  await broken('keyvault.db', kvReset, async () => {
    await names(); VDB._resetVaultDbForTest(); for (const f of fs.readdirSync(DIR)) if (f.startsWith('keyvault.db')) fs.rmSync(path.join(DIR, f));
    for (const how of ['없음', '빈 것']) { if (how === '빈 것') assert.equal(VDB.openVaultDb({ create: true }).ok, true); const r = await names(); assert.deepEqual([A.kvState().mode, A.kvState().mayBeLost], how === '없음' ? ['absent', false] : ['on', true]); assert.equal(r.who[kv], '모름(저장소에서 찾지 못함)', how); assert.equal(r.who[shared], 'gAll'); assert.match(r.namesUnread[0], /keyvault\.db.*지워진 것인지 알 수 없습니다/); }
    // 복구하는 사람은 계정을 하나씩 다시 넣는다 — 첫 저장 뒤에도, 다시 켠 뒤에도 나머지는 여전히 모른다
    assert.equal(A.putAcct({ corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'again', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: 'New#Ex1' }, { by: 'own', pwChanged: true }).ok, true);
    for (const how of ['저장한 뒤', '다시 켠 뒤']) { if (how === '다시 켠 뒤') kvReset(); const r = await names(); assert.deepEqual([r.who[kv], r.who[gone], A.kvState().mayBeLost], ['모름(저장소에서 찾지 못함)', '모름(저장소에서 찾지 못함)', false], how); assert.equal(r.namesUnread.length, 1); }
  });
  assert.equal((await names()).who[kv], 'base');
});

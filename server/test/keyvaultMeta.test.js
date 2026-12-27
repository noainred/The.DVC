// 키볼트 단계 2 — 대상 전용 · 묶음 계정의 만료일 · 메모(accounts.js putMetas · targets.js · view.js). 시안: ‘API 토큰 · 만료 68일 남음’ · ‘만료일이 지났으면 저장 거부 · 만료가 가까우면 목록에 표시’.
//   M1 저장 · 표시 · 내보내기 · 값은 어디에도 없음 · M2 그 도구에서 값이 바뀌면 만료일을 말하지 않는다(메모는 남는다) · M3 지난 만료일은 계정도 저장하지 않는다 · M4 지우면 함께 · 없어진 대상의 줄 · M5 저장소를 쓸 수 없을 때 · M6 재시작 · 열쇠
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openRawDb } from './_rawDb.js';

process.env.DATA_SOURCE = 'live'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const TG = await import('../src/keyvault/targets.js'); const V = await import('../src/keyvault/view.js'); const A = await import('../src/keyvault/accounts.js'); const KDB = await import('../src/keyvault/db.js'); const X = await import('../src/keyvault/adapters/idrac.js'); X._setPokeForTest(() => {});
const CVP = await import('../src/cvp/registry.js'); const REG = await import('../src/idrac/registry.js'); const SR = await import('../src/idrac/scanRanges.js'); const BM = await import('../src/bmstor/registry.js'); const DC = await import('../src/datacenter/store.js'); const { store } = await import('../src/store.js'); const G = await import('../src/gpu/settings.js');
store.snapshot = { ...store.get(), source: 'live', vcenters: [{ id: 'vcA', name: 'vCenter A', status: 'connected' }], vms: [{ id: 'vcA:vm-1', vcenterId: 'vcA', name: 'g1', powerState: 'POWERED_OFF', toolsStatus: 'NOT_RUNNING', guestOS: 'Rocky Linux 9 (64-bit)', ipAddress: '10.9.0.1' }] };
assert.equal(DC.addDatacenter({ id: 'dca', name: '한국' }).ok, true); assert.equal(DC.setVcenterDatacenter('vcA', 'dca').ok, true);
const DAY = 86_400_000; const iso = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10); const SECRETS = ['tok-New-1', 'tok-New-2', 'Own#Meta1', 'Grp#Meta1', 'Idr#Meta1', 'Rng#Meta1', 'Bm#Meta1'];
const scope = async (kind) => { V.invalidate(); return V.buildScope({ corp: 'dca', kind }); }; const row = async (ref, kind) => (await scope(kind)).rows.find((r) => r.ref === ref);
const save = async (ref, kind, input, o = {}) => TG.saveTargetAccount({ ref, expectAddr: (await row(ref, kind)).expectAddr, input, verify: false, by: 'own', ...o });
const metas = () => { const d = new DatabaseSync(KDB.FILE(), { readOnly: true }); try { return d.prepare('SELECT * FROM kv_meta ORDER BY place').all(); } finally { d.close(); } };
const cvp = CVP.saveServer({ name: 'cvp1', host: '10.91.0.1', authMode: 'token', token: 'tok-Old-0', agent: '', verifyTls: true, enabled: false, datacenterId: 'dca' }).id; const NET = `network:cvp.${cvp}`;

test('M1 네트워크 토큰 — 만료일 · 메모를 적고, 목록 · 대상 · 카드 · 내보내기가 보인다. 값도 지문의 재료도 저장소 파일에 없다', async () => {
  const ref = (await scope('network')).rows[0].ref; const r = await save(ref, 'network', { auth: 'token', token: 'tok-New-1', expires: iso(68), note: ' CVP 팀 ' }); assert.deepEqual([r.ok, r.metaFailed], [true, undefined], r.reason || r.note);
  const s = await scope('network'); const x = s.rows.find((y) => y.ref === ref); assert.deepEqual([new Date(x.expires).toISOString().slice(0, 10), x.note], [iso(68), 'CVP 팀']); const card = s.accounts.find((a) => a.level === 'target'); assert.deepEqual([card.expires, card.expiring], [x.expires, 1]);
  const t = await V.buildTarget(ref); assert.deepEqual([t.lines[0].expires, t.lines[0].note], [x.expires, 'CVP 팀']); assert.match(t.note, /여기에 적어 두면/); const e = await V.buildExport({ corp: 'dca', kind: 'network' }); assert.deepEqual([e.rows[0][11], e.rows[0][13], e.rows[0][10]], [iso(68), 'CVP 팀', '']);
  const json = JSON.stringify([s, t, e, r]); for (const v of [...SECRETS, 'credSig', metas()[0].sig]) assert.equal(json.includes(v), false, v); const file = fs.readFileSync(KDB.FILE()).toString('latin1') + (fs.existsSync(`${KDB.FILE()}-wal`) ? fs.readFileSync(`${KDB.FILE()}-wal`).toString('latin1') : ''); assert.equal(file.includes('tok-New-1'), false);
  assert.match(new DatabaseSync(KDB.FILE(), { readOnly: true }).prepare("SELECT v FROM meta WHERE k = 'sigKey'").get().v, /^enc\$1\$/, '지문의 열쇠는 봉인돼 있다'); const h = A.vaultHistory({ limit: 5 }).find((y) => y.event === 'meta-changed'); assert.deepEqual([h.target, h.by, h.detail], [ref, 'own', `만료일 ${iso(68)}`]);
});

test('M2 만료일은 그 값의 것이다 — CVP 화면에서 토큰을 바꾸면 만료일을 말하지 않고 메모는 남는다. 되돌아온 값이면 다시 말한다', async () => {
  const ref = (await scope('network')).rows[0].ref; const put = (token) => CVP.saveServer({ ...CVP.getServerWithSecret(cvp), token }); put('tok-New-2'); let x = await row(ref, 'network'); assert.deepEqual([x.expires, x.note], [null, 'CVP 팀']); assert.equal((await V.buildExport({ corp: 'dca', kind: 'network' })).rows[0][11], '');
  put('tok-New-1'); x = await row(ref, 'network'); assert.equal(new Date(x.expires).toISOString().slice(0, 10), iso(68));
  // 값은 두고 메모만 · 두 칸을 보내지 않으면 그대로 · 비우면 줄이 없어진다
  assert.equal((await save(ref, 'network', { auth: 'token', expires: iso(68), note: '새 메모' })).ok, true); assert.equal((await row(ref, 'network')).note, '새 메모'); assert.equal((await save(ref, 'network', { auth: 'token' })).ok, true); assert.equal((await row(ref, 'network')).note, '새 메모');
  assert.equal((await save(ref, 'network', { auth: 'token', expires: null, note: '' })).ok, true); assert.deepEqual([(await row(ref, 'network')).expires, metas().length], [undefined, 0]);
});

test('M3 지난 만료일이면 계정도 저장하지 않는다 — 오늘까지는 유효하다 · 판정(dryRun)에서 거절한다', async () => {
  const ref = (await scope('network')).rows[0].ref; for (const dryRun of [true, false]) { const r = await save(ref, 'network', { auth: 'token', token: 'tok-New-2', expires: iso(-1) }, { dryRun }); assert.equal(r.code, 'expired'); } assert.equal(CVP.getServerWithSecret(cvp).token, 'tok-New-1'); assert.equal((await save(ref, 'network', { auth: 'token', expires: 'x' })).code, 'bad-date');
  assert.equal((await save(ref, 'network', { auth: 'token', token: 'tok-New-1', expires: iso(0) }, { dryRun: true })).ok, true);
});

test('M4 네 바탕 — 대상 전용과 묶음에 적고, 지우면 함께 없어진다. 등록부에서 없어진 대상의 줄은 다음 저장 때 지운다(VM 은 묻지 않는다)', async () => {
  const bm = BM.saveBmServer({ name: 'b1', host: '10.80.0.1', username: 'root', password: 'Bm#Meta0', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux' }).server.id; assert.equal(REG.addServer({ id: 'i1', name: 'i1', host: '10.70.0.1', username: 'root', password: 'Idr#0', datacenterId: 'dca' }).ok, true);
  SR.saveScanRanges({ datacenterId: 'dca', service: 'svc', ranges: ['10.71.0.0/24'], username: 'root', password: 'Rng#0', enabled: false }); const gid = (await TG.groupChoices({ corp: 'dca', kind: 'idrac' })).groups[0].groupId;
  const cases = [[`bm:${bm}`, 'bm-linux', { auth: 'password', username: 'root', password: 'Bm#Meta1' }], ['idrac:i1', 'idrac', { auth: 'password', username: 'root', password: 'Idr#Meta1' }], ['vm:vcA:vm-1', 'vm-linux', { auth: 'password', username: 'svc', password: 'Own#Meta1' }]];
  for (const [ref, kind, input] of cases) { const r = await save(ref, kind, { ...input, expires: iso(30), note: `메모 ${kind}` }); assert.equal(r.ok, true, `${ref} ${r.reason}`); const x = await row(ref, kind); assert.deepEqual([x.level, x.note, !!x.expires], ['target', `메모 ${kind}`, true], ref); }
  for (const [kind, groupId, password] of [['vm-linux', 'vcA|linux', 'Grp#Meta1'], ['idrac', gid, 'Rng#Meta1']]) {
    const acct = (await TG.groupChoices({ corp: 'dca', kind })).groups.find((g) => g.groupId === groupId); assert.ok(acct, kind); const had = (await scope(kind)).accounts.find((a) => a.level === 'group')?.acct || ''; const r = await TG.saveGroupAccount({ corp: 'dca', kind, groupId, acct: had, input: { auth: 'password', username: 'root', password, expires: iso(10), note: '묶음 메모' }, by: 'own' }); assert.equal(r.ok, true, `${kind} ${r.reason}`);
    const g = (await scope(kind)).accounts.find((a) => a.level === 'group' && a.groupId === groupId); assert.deepEqual([g.note, !!g.expires], ['묶음 메모', true], kind);
  }
  assert.equal(metas().length, 5); assert.equal((await TG.removeTargetAccount({ ref: 'vm:vcA:vm-1', expectAddr: (await row('vm:vcA:vm-1', 'vm-linux')).expectAddr })).ok, true); assert.equal(metas().some((m) => m.place === 't:vm:vcA:vm-1'), false); assert.equal(G.loadGpuGuestSettings().vcenters.vcA.vms['vcA:vm-1'], undefined);
  assert.equal((await save('vm:vcA:vm-1', 'vm-linux', { auth: 'password', username: 'svc', password: 'Own#Meta1', note: 'n' })).ok, true); store.snapshot = { ...store.get(), vms: [] }; REG.removeServer('i1'); const ref = (await scope('network')).rows[0].ref; assert.equal((await save(ref, 'network', { auth: 'token', note: 'c' })).ok, true);
  assert.deepEqual(metas().map((m) => m.place).filter((p) => p.startsWith('t:')).sort(), [`t:bm:${bm}`, `t:${ref}`, 't:vm:vcA:vm-1'].sort(), 'iDRAC 줄은 지워지고 인벤토리가 빈 VM 의 줄은 남는다');
});

test('M5 저장소에 쓸 수 없으면 — 적을 것이 있는 저장은 계정도 바꾸지 않고, 비우면 계정만 저장한다', async () => {
  const ref = (await scope('network')).rows[0].ref; assert.equal((await save(ref, 'network', { auth: 'token', note: '' })).ok, true); const o = KDB.openVaultDb(); const run = o.db.run; o.db.run = () => { throw Object.assign(new Error('x'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }); };
  try { const r = await save(ref, 'network', { auth: 'token', token: 'tok-New-2', expires: iso(9) }); assert.deepEqual([r.ok, r.code], [false, 'keyvault-write-failed']); assert.match(r.reason, /두 칸을 비우면/); assert.equal(CVP.getServerWithSecret(cvp).token, 'tok-New-1'); assert.equal((await save(ref, 'network', { auth: 'token', token: 'tok-New-2', expires: null, note: '' })).ok, true); } finally { o.db.run = run; }
  assert.equal(CVP.getServerWithSecret(cvp).token, 'tok-New-2');
});

test('M6 재시작 뒤에도 말한다 · 지문의 열쇠를 못 열면 만료일을 말하지 않고(모름) 다시 적으면 된다', async () => {
  const ref = (await scope('network')).rows[0].ref; assert.equal((await save(ref, 'network', { auth: 'token', expires: iso(40), note: 'k' })).ok, true); const again = () => { KDB._resetVaultDbForTest(); A._resetKvAccountsForTest(); }; again(); A.kvState(); assert.ok((await row(ref, 'network')).expires);
  KDB._resetVaultDbForTest(); const d = openRawDb(KDB.FILE()); const v = d.prepare("SELECT v FROM meta WHERE k = 'sigKey'").get().v; d.prepare("UPDATE meta SET v = ? WHERE k = 'sigKey'").run(`${v.slice(0, -6)}AAAAAA`); d.close(); again(); A.kvState(); let x = await row(ref, 'network'); assert.deepEqual([x.expires, x.note], [null, 'k']);
  assert.equal((await save(ref, 'network', { auth: 'token', expires: iso(41), note: 'k' })).ok, true); x = await row(ref, 'network'); assert.equal(new Date(x.expires).toISOString().slice(0, 10), iso(41)); again(); A.kvState(); assert.ok((await row(ref, 'network')).expires);
  // 사람이 저장소 파일을 옮겼다 — 메모리의 것을 새 저장소에 다시 쓴다
  KDB._resetVaultDbForTest(); for (const s of ['', '-wal', '-shm']) fs.rmSync(`${KDB.FILE()}${s}`, { force: true }); A.kvState(); again(); A.kvState(); assert.ok((await row(ref, 'network')).expires, '다시 쓴 저장소에서도'); assert.ok(path.isAbsolute(KDB.FILE()));
});

test('M7 지문 없이 적힌 만료일은 말하지 않는다(값이 없는 자리와 맞은 것으로 읽지 않는다) · 상한을 넘는 저장은 한 줄도 적지 않는다', () => {
  const day = Date.now() + 30 * 86_400_000; assert.equal(A.putMetas([{ place: 't:bm:nosig', expires: day, note: '메모', sig: '' }], { by: 'own' }).ok, true);
  assert.deepEqual([A.metaOf('t:bm:nosig', ''), A.metaOf('t:bm:nosig', 'x')], [{ expires: null, note: '메모' }, { expires: null, note: '메모' }]);
  const many = Array.from({ length: A.MAX_METAS + 1 }, (_, i) => ({ place: `t:bm:many-${i}`, note: 'n' })); assert.equal(A.putMetas(many, { by: 'own' }).code, 'too-many'); assert.equal(A.metaOf('t:bm:many-0', ''), null);
});

test('M8 읽지 못한 등록부의 대상은 ‘없어진 대상’ 이 아니다 · 적지 못한 만료일 · 메모는 숨기지 않고 말한다', async () => {
  const f = path.join(process.env.CONFIG_DIR, 'idrac.json'); const gone = async () => { V.invalidate(); return (await V.goneMetas()).gone('t:idrac:지금-없는-장비'); }; assert.equal(await gone(), true, '다 읽었고 목록에 없다');
  const was = fs.existsSync(f) ? fs.readFileSync(f) : null; fs.writeFileSync(f, '{깨짐'); REG._resetForTest?.(); try { assert.ok(X.loadError(), '등록부를 못 읽는 상태'); assert.equal(await gone(), false, '못 읽었으면 지우지 않는다'); } finally { if (was) fs.writeFileSync(f, was); else fs.rmSync(f, { force: true }); REG._resetForTest?.(); }
  // 계정은 저장됐는데 그 뒤의 메모 저장만 실패 — 저장됐다고 하고, 적지 못한 것도 말한다
  const ref = (await scope('network')).rows[0].ref; const o = KDB.openVaultDb(); const tx = o.db.tx; o.db.tx = (fn, ...a) => { if (CVP.getServerWithSecret(cvp).token === 'tok-New-1') throw Object.assign(new Error('x'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }); return tx(fn, ...a); };
  try { const r = await save(ref, 'network', { auth: 'token', token: 'tok-New-1', note: '적히지 않을 메모' }); assert.deepEqual([r.ok, r.metaFailed], [true, true], JSON.stringify(r)); assert.match(r.note, /계정은 저장했지만 만료일 · 메모는 적지 못했습니다/); } finally { o.db.tx = tx; }
});

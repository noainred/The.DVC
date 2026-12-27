// 키볼트 단계 2 — 화면이 읽는 것(keyvault/view.js · adapters/bm.js): 대상 × 쓰이는 계정 · 상태 · 법인 × 구분의 수. 규칙: 못 읽은 것은 ‘없음’ 이 아니다 · 접속 판정과 같은 함수로 묻는다 · 보기만 해서 정지를 풀지 않는다 · 비밀이 없다.
//   설계 docs/design/key-vault/README.md §11.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openRawDb } from './_rawDb.js';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvview-'));
process.env.CONFIG_DIR = DIR; process.env.DATA_SOURCE = 'live'; delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const V = await import('../src/keyvault/view.js'); const A = await import('../src/keyvault/accounts.js'); const { census, usageIndex, idleOf, DAY_MS } = await import('../src/keyvault/adapters/common.js');
const BM = await import('../src/bmstor/registry.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const POL = await import('../src/bmstor/poller.js');
const ST = await import('../src/sshaccess/state.js'); const U = await import('../src/sshaccess/usage.js'); const OUT = await import('../src/sshaccess/outcome.js'); const DC = await import('../src/datacenter/store.js');
const VDB = await import('../src/keyvault/db.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { store } = await import('../src/store.js');
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'vCenter A' }, { id: 'vcB', name: 'vCenter B' }, { id: 'vcX', name: 'vCenter X' }] };
for (const [id, name] of [['dca', '한국'], ['dcb', '폴란드']]) assert.equal(DC.addDatacenter({ id, name }).ok, true);
for (const [v, d] of [['vcA', 'dca'], ['vcB', 'dcb']]) assert.equal(DC.setVcenterDatacenter(v, d).ok, true);

let n = 0; const raw = (id) => BM.listBmServersRaw().find((s) => s.id === id);
const mk = (over = {}) => { n += 1; const r = BM.saveBmServer({ name: `v${n}`, host: `10.80.${n >> 8}.${n & 255}`, port: 22, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...over }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const approve = (id, dc = 'dca') => { const s = raw(id); assert.equal(BM.setBmServersInherit([{ id, expectAddr: addrKey(s.host, s.port, s.username), expectKey: BM.inheritKeyOf(s), dc }], { by: 'own' }).done.length, 1); };
const kv = (o = {}) => { const r = A.putAcct({ corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'base', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: 'Base#1', ...o }, { by: 'own', pwChanged: true }); assert.equal(r.ok, true, r.reason); return r.account.id; };
const kind = (key, base = 'bm-linux') => { const k = A.kindInput({ key, name: `${key} 서버`, base }, { create: true, features: ['bm-usage', 'bm-storage', 'server-cmd', 'server-info'] }); assert.equal(k.ok, true, k.reason); assert.equal(A.putKind(k.next).ok, true); };
const os_ = (name0, o = {}) => { n += 1; const name = `${name0}${n}`; const r = KS.saveAccount({ name, kind: 'os', corp: 'vcA', username: name0, password: `${name0}#1`, ...o }, { by: 'own' }); assert.equal(r.ok, true, r.reason); return r.account.id; };
function clean() { for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id); for (const a of A.listAccts()) A.dropAcct(a.id); for (const k of A.listKinds()) if (k.custom) A.dropKind(k.key); for (const x of ST.listAssign() || []) ST.setAssign(x.corp, x.level, null); for (const x of ST.listAccountStops() || []) ST.clearAccountStop(x.account); POL.getBmLatest().clear(); U._resetKeyUsageForTest(); fs.rmSync(path.join(DIR, U.USAGE_FILE_NAME), { force: true }); V.invalidate(); }
const scope = async (o = {}) => { V.invalidate(); return V.buildScope({ corp: 'dca', kind: 'bm-linux', ...o }); }; const view = async () => { V.invalidate(); return V.buildVaultView(); };
const line = async (id, o) => (await scope(o)).rows.filter((r) => r.ref === `bm:${id}`).map((r) => [r.level, r.who, r.state]);
const seen = (id, ok, o = {}) => { const s = raw(id); const [r] = REFS.withResolvedAuth([s], { feature: o.feature || 'bm-usage' }); OUT.noteCredOutcome(r, { ok, rejected: !ok, feature: o.feature || 'bm-usage' }); };
const noSecret = (x) => { const s = JSON.stringify(x); for (const v of ['Base#1', 'Own#1', 'grp#1', 'PRIVATE KEY', 'enc$']) assert.ok(!s.includes(v), `응답에 비밀: ${v}`); };

test('① 줄의 상태 — 전용 · 구분 전체 · 묶음 · 승인 대기 · 없음 · 엣지에서 정함, 그리고 접속 판정과 어긋나지 않는다', async () => {
  clean(); const own = mk({ password: 'Own#1', username: 'svc' }); const wait = mk(); const app = mk(); const edge = mk({ agent: 'edge1' }); const edgePw = mk({ agent: 'edge1', password: 'Own#1', username: 'mon' }); const other = mk({ vcenterId: 'vcB' }); const loose = mk({ vcenterId: 'vcX' });
  assert.deepEqual([await line(own), await line(wait), await line(edge), await line(edgePw)], [[['target', 'svc', 'unverified']], [['', '', 'none']], [['', '', 'edge']], [['target', 'mon', 'unverified']]]);
  kv(); approve(app); assert.deepEqual([await line(wait), await line(app)], [[['base', 'base', 'pending']], [['base', 'base', 'unverified']]]);
  const g = os_('grp'); ST.setAssign('vcA', 'linux', { account: g }); assert.deepEqual([await line(app), await line(wait)], [[['group', 'grp', 'unverified']], [['group', 'grp', 'pending']]], '묶음이 기본 구분보다 먼저');
  const { rows } = await scope(); for (const r of rows.filter((x) => !x.edge)) { const a = REFS.resolveOsAuth(raw(r.ref.slice(3)), { feature: 'conn-test' }); if (['ok', 'unverified', 'rejected'].includes(r.state)) assert.equal(a.ok && a.username, r.who, r.name); if (r.state === 'pending') assert.notEqual(a.ok && a.username, r.who); }
  assert.deepEqual([await line(other, { corp: 'dcb' }), await line(loose, { corp: '' }), await line(other)], [[['', '', 'none']], [['', '', 'none']], []]); noSecret(await scope()); noSecret(await view());
});

test('② 전용 계정을 일부 기능에만 쓰는 서버는 두 줄 — 하나가 거부돼도 다른 쪽은 그대로다', async () => {
  clean(); const id = mk({ password: 'Own#1', username: 'svc' }); kv(); assert.equal(BM.setBmServerOwn(id, { username: 'svc', features: ['bm-storage'] }).ok, true); approve(id); assert.deepEqual(await line(id), [['target', 'svc', 'unverified'], ['base', 'base', 'unverified']]);
  seen(id, true, { feature: 'bm-usage' }); assert.deepEqual(await line(id), [['target', 'svc', 'unverified'], ['base', 'base', 'ok']]); await new Promise((r) => setTimeout(r, 3)); seen(id, false, { feature: 'bm-storage' }); assert.deepEqual(await line(id), [['target', 'svc', 'rejected'], ['base', 'base', 'ok']]);
  POL.getBmLatest().set(id, { ok: true, at: Date.now() + 5, mounts: [] }); assert.deepEqual((await line(id))[0][2], 'rejected', '수집 결과는 어느 계정으로 붙었는지 모른다 — 두 줄인 서버에는 근거로 쓰지 않는다');
});

test('③ 확인됨 · 거부 · 정지 — 사용 기록과 정지 기록으로, 값을 새로 넣으면 미확인으로 돌아간다', async () => {
  clean(); const a = mk({ password: 'Own#1', username: 'svc' }); seen(a, true); assert.deepEqual(await line(a), [['target', 'svc', 'ok']]); await new Promise((r) => setTimeout(r, 3)); seen(a, false); assert.deepEqual(await line(a), [['target', 'svc', 'rejected']]);
  await new Promise((r) => setTimeout(r, 3)); assert.equal(BM.setBmServerOwn(a, { username: 'svc', password: 'New#2' }).ok, true); const again = (await scope()).rows.find((r) => r.ref === `bm:${a}`); assert.equal(again.state, 'unverified', '거부도 성공도 지난 값의 일이다'); assert.ok(again.lastOkAt > 0 && again.setAt > again.lastOkAt, '마지막 성공 시각은 그대로 보인다');
  const b = mk(); const c = mk(); const id = kv(); approve(b); approve(c); seen(b, false); assert.deepEqual([(await line(b))[0][2], (await line(c))[0][2]], ['stopped', 'stopped'], '여럿이 쓰는 계정의 거부는 계정 단위 정지'); const s = await scope(); assert.equal(s.accounts.find((x) => x.acct === id).state, 'stopped'); assert.equal(s.accounts.find((x) => x.acct === id).uses, 2);
  const stop = () => POL.bmstorAuthStopFor({ ...raw(a) }); POL.bmstorNoteManualAuth(raw(a), { rejected: true }); assert.ok(stop()); await line(a); assert.equal((await line(a))[0][2], 'rejected'); assert.ok(stop(), '보기만 해서 정지가 풀리지 않는다');
});

test('④ 못 읽은 것은 모름 — 풀지 못한 비밀번호 · 바꿔치기한 계정 · 없는 구분 · 상태 파일 · 등록부', async () => {
  clean(); const a = mk({ password: 'Own#1' }); kv(); const b = mk(); approve(b); kind('db'); const c = mk(); BM.setBmServersKind([{ id: c }], 'db'); assert.equal((await scope()).rows.find((r) => r.ref === `bm:${c}`).kind, 'db');
  A.dropKind('db'); const row = (await scope()).rows.find((r) => r.ref === `bm:${c}`); assert.deepEqual([row.kind, row.kindMissing, row.state], ['bm-linux', 'db', 'stopped'], '구분을 모르는 서버는 붙지 않는다 — 바탕 구분에 까닭과 함께');
  const F = path.join(DIR, ST.STATE_FILE_NAME); const good = fs.existsSync(F) ? fs.readFileSync(F) : null; fs.writeFileSync(F, '{깨짐'); ST._resetSshAccessStateForTest(); try { assert.equal((await line(b))[0][2], 'unknown'); assert.deepEqual((await line(a))[0][2], 'unverified', '전용 계정은 상태 파일을 보지 않는다'); const v = (await view()).kpi; assert.deepEqual([v.unknown, v.none], [1, 0]); } finally { for (const f of fs.readdirSync(DIR)) if (f.startsWith(`${ST.STATE_FILE_NAME}.corrupt`)) fs.rmSync(path.join(DIR, f)); if (good) fs.writeFileSync(F, good); else fs.rmSync(F, { force: true }); ST._resetSshAccessStateForTest(); }
});

test('⑤ 법인 × 구분의 수 — 합이 맞고(걸림 + 없음 + 대기 + 모름 + 엣지), 사용자 구분은 바탕에도 세지만 전체 합은 두 번 세지 않는다', async () => {
  clean(); kind('db'); kv(); kv({ kind: 'db', username: 'dbmon' }); const ids = [mk(), mk(), mk(), mk({ os: 'windows' }), mk({ password: 'Own#1' }), mk({ agent: 'e1' }), mk({ vcenterId: 'vcB' })]; BM.setBmServersKind([{ id: ids[0] }], 'db'); approve(ids[0]); approve(ids[1]);
  const v = await view(); const cell = (corp, k) => { const c = v.cells.find((x) => x.corp === corp && x.kind === k); return c && [c.total, c.covered, c.none, c.pending, c.edge, c.unverified]; };
  assert.deepEqual([cell('dca', 'bm-linux'), cell('dca', 'db'), cell('dca', 'bm-windows'), cell('dcb', 'bm-linux'), cell('dcb', 'bm-windows')], [[5, 3, 0, 1, 1, 3], [1, 1, 0, 0, 0, 1], [1, 0, 1, 0, 0, 0], [1, 0, 1, 0, 0, 0], undefined]);
  assert.deepEqual([v.kpi.total, v.kpi.covered, v.kpi.none, v.kpi.pending, v.kpi.edge], [7, 3, 2, 1, 1]); for (const c of v.cells) assert.equal(c.covered + c.none + c.pending + c.unknown + c.edge, c.total);
  const s = await scope(); assert.deepEqual(s.accounts.map((x) => [x.level, x.kindName || '', x.uses]), [['base', '베어메탈 Linux', 1], ['kind', 'db 서버', 1], ['target', '', 1]], JSON.stringify(s.accounts.map((x) => [x.level, x.uses]))); assert.equal(s.targets, 5); assert.equal((await scope({ kind: 'db' })).targets, 1); assert.equal(await scope({ kind: 'nope' }), null);
  assert.deepEqual(v.kinds.filter((k) => k.family === 'bm').map((k) => [k.key, k.targets]), [['bm-linux', 6], ['bm-windows', 1], ['db', 1]]); assert.equal(v.kinds.find((k) => k.key === 'idrac').usable, false);
});

test('⑥ 90일 넘게 안 쓰인 계정 — 기록이 그만큼 오래되지 않았으면 모름', () => {
  const now = 1_000 * DAY_MS; assert.deepEqual([idleOf({ lastAt: now - 91 * DAY_MS, now }), idleOf({ lastAt: now - 10 * DAY_MS, now }), idleOf({ since: now - 200 * DAY_MS, now }), idleOf({ since: now - 10 * DAY_MS, now }), idleOf({ now }), idleOf({ since: now - 200 * DAY_MS, setAt: now - DAY_MS, now })], [true, false, true, null, null, false]);
  const ix = usageIndex([{ fingerprint: 'OWN:a', server: 'S1', corp: 'v', firstAt: 5, lastAt: 9, lastOk: false, lastOkAt: 7, lastCode: 'auth-rejected' }, { fingerprint: 'ACCT:x', server: 's1', corp: 'v', firstAt: 2, lastAt: 3, lastOk: true, lastOkAt: 3 }]); assert.deepEqual([ix.okAt('OWN:a', 's1', 'V'), ix.rejAt('OWN:a', 's1', 'v'), ix.lastAt('OWN:a'), ix.since], [7, 9, 9, { own: 5, shared: 2 }]);
  assert.equal(census([]).size, 0);
});

test('⑦ 대상 하나 — 단계마다 계정과 가려진 까닭 · 번호는 고르는 순서', async () => {
  clean(); kind('db'); const id = mk({ password: 'Own#1', username: 'svc' }); kv(); kv({ kind: 'db', username: 'dbmon' }); const g = os_('grp'); ST.setAssign('vcA', 'linux', { account: g }); BM.setBmServersKind([{ id }], 'db'); const t = async () => { const x = await V.buildTarget(`bm:${id}`); noSecret(x); return x.steps.map((s) => [s.n, s.level, s.who, s.use]); };
  assert.deepEqual(await t(), [[1, 'target', 'svc', 'used'], [2, 'kind', 'dbmon', 'hidden'], [3, 'group', 'grp', 'hidden'], [3, 'group', '', 'none'], [4, 'base', 'base', 'hidden']]);
  assert.equal(BM.setBmServerOwn(id, null).ok, true); assert.equal((await t())[1][3], 'wait'); approve(id); assert.deepEqual((await t()).map((x) => x[3]), ['none', 'used', 'hidden', 'none', 'hidden']); assert.equal(await V.buildTarget('bm:none'), null); assert.equal(await V.buildTarget('../x'), null);
});

test('⑨ 지운 법인에 남은 계정 · 대상이 없는 칸의 계정 — 볼 자리가 있다 · 풀지 못한 계정의 기능은 ‘모름’', async () => {
  clean(); assert.equal(DC.addDatacenter({ id: 'dcz', name: '지울 곳' }).ok, true); const z = kv({ corp: 'dcz' }); kv(); let v = await view(); assert.deepEqual(v.held.map((h) => `${h.corp}|${h.kind}|${h.n}`).sort(), ['dca|bm-linux|1', 'dcz|bm-linux|1']); assert.equal(v.corps.find((c) => c.id === 'dcz').gone, undefined); assert.equal(v.acctsUnreadable, null);
  assert.notEqual(DC.removeDatacenter('dcz').ok, false); v = await view(); assert.deepEqual(v.corps.find((c) => c.id === 'dcz'), { id: 'dcz', name: '지운 법인(dcz)', gone: true }); const sc = await scope({ corp: 'dcz' }); assert.deepEqual([sc.accounts.map((x) => [x.level, x.acct, x.featuresUnknown]), sc.targets, sc.acctsUnreadable], [[['base', z, undefined]], 0, null]);
  const d = openRawDb(path.join(DIR, 'keyvault.db')); d.prepare("UPDATE kv_acct SET sealed = substr(sealed, 1, length(sealed) - 6) || 'AAAAAA' WHERE id = ?").run(z); d.close(); A._resetKvAccountsForTest();
  const bad = (await scope({ corp: 'dcz' })).accounts[0]; assert.deepEqual([bad.state, bad.featuresUnknown, bad.who], ['unknown', true, '']); assert.equal(A.dropAcct(z).ok, true); assert.equal((await view()).corps.some((c) => c.id === 'dcz'), false, '계정을 지우면 그 줄도 없어진다');
});

test('⑩ 키볼트 저장소를 못 읽으면 — 구분 전체 계정은 ‘0개’ 가 아니라 모름이고 까닭을 말한다', async () => {
  clean(); kv(); assert.equal((await view()).kinds.find((k) => k.key === 'bm-linux').accounts, 1); const F = path.join(DIR, 'keyvault.db');
  VDB._resetVaultDbForTest(); const keep = fs.readFileSync(F); for (const x of ['-wal', '-shm']) fs.rmSync(F + x, { force: true }); fs.writeFileSync(F, 'SQLite format 3\0 깨진 파일'.repeat(200)); A._resetKvAccountsForTest(); const warn = console.warn; console.warn = () => {};
  try { const v = await view(); assert.equal(v.kinds.find((k) => k.key === 'bm-linux').accounts, null); assert.ok(v.acctsUnreadable?.reason, '까닭'); const s = await scope(); assert.ok(s.acctsUnreadable?.reason); assert.deepEqual(s.accounts, []); noSecret(v); }
  finally { console.warn = warn; VDB._resetVaultDbForTest(); fs.writeFileSync(F, keep); for (const x of ['-wal', '-shm']) fs.rmSync(F + x, { force: true }); A._resetKvAccountsForTest(); }
});

test('⑧ 서버 1,000대(등록부 상한) — 한 번에 오래 붙들지 않는다', async () => {
  clean(); kv(); const r = BM.applyBmServerBatch(Array.from({ length: 1000 }, (_, i) => ({ name: `big${i}`, host: `10.90.${i >> 8}.${i & 255}`, port: 22, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...(i % 2 ? { password: `P#${i}` } : {}) }))); assert.equal(r.ok, true, r.reason);
  V.invalidate(); let worst = 0; let last = performance.now(); const timer = setInterval(() => { const t = performance.now(); worst = Math.max(worst, t - last); last = t; }, 1); const t0 = performance.now(); const v = await V.buildVaultView(); const took = performance.now() - t0; clearInterval(timer);
  console.log(`1,000대 ${Math.round(took)}ms · 가장 길게 붙든 시간 ${Math.round(worst)}ms`); assert.equal(v.kpi.total, 1000); assert.ok(took < 5000, `${took}ms`);
});

test('⑪ 지금 붙을 수 있는가(accessOf) — 막혔어도 그 계정의 이름으로 · 기능을 밝히지 않은 화면은 기능 목록이 정지를 가리지 않는다 · 엣지로 보내지 않는 키 · WinRM', () => {
  clean(); const a = mk(); const acct = kv({ features: ['bm-usage'] }); approve(a); const at = (f, o = {}) => { const r = REFS.accessOf({ ...raw(a), ...o }, f); return [r.code, r.source, r.who]; };
  assert.deepEqual([at(''), at('bm-usage'), at('bm-storage')], [['', 'base', 'base'], ['', 'base', 'base'], ['account-feature', 'base', 'base']], '서버 칸의 이름(root)이 아니라 걸린 계정의 이름'); assert.ok(REFS.accessOf(raw(a), 'bm-storage').name, '어느 계정인지 말한다');
  seen(a, false); assert.ok(acct && ST.listAccountStops().length, '계정 단위 정지가 걸렸다'); assert.deepEqual([at(''), at('bm-storage')], [['account-stopped', 'base', 'base'], ['account-feature', 'base', 'base']], '서버 접속 화면은 정지를, 기능 화면은 그 기능 밖임을');
  const own = os_('ownacc'); assert.equal(at('bm-storage', { agent: 'e1', credRef: own })[0], 'edge-no-key');
  const w = mk({ os: 'windows' }); kv({ kind: 'bm-windows', username: 'Administrator', via: 'winrm', password: '' }); approve(w); assert.deepEqual([REFS.accessOf(raw(w), 'server-info').code, REFS.accessOf(raw(w), 'bm-usage').code], ['winrm-needs-password', 'account-no-secret'], '서버 정보 · 서버 명령만 WinRM 으로 붙는다');
});

test('허용 기능 묶음(E4) — 묶음은 실제로 고를 수 있는 기능만 담고 화면에 그대로 나간다 · 이름이 기능 · 다른 묶음과 겹치지 않는다(가져오기 칸이 같은 자리에서 읽는다) · 값은 얼려 있다', async () => {
  const { FEATURE_SETS, BM_FEATURES } = await import('../src/keyvault/ops.js'); const ids = BM_FEATURES.map((f) => f.id); const v = await view(); assert.deepEqual(v.featureSets, JSON.parse(JSON.stringify(FEATURE_SETS))); assert.deepEqual(FEATURE_SETS.map((x) => [x.id, x.label, [...x.features]]), [['collect', '수집 전용', ['bm-usage', 'bm-storage']], ['check', '점검', ['server-info', 'server-cmd']]]);
  for (const x of FEATURE_SETS) { assert.ok(x.features.every((f) => ids.includes(f)), x.id); assert.ok(Object.isFrozen(x.features)); } const names = [...FEATURE_SETS.flatMap((x) => [x.id, x.label]), ...BM_FEATURES.flatMap((f) => [f.id, f.label])]; assert.equal(new Set(names).size, names.length);
});

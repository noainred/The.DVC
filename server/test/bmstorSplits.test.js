// 이 서버만의 비밀번호 줄(bm-storage.json `splits`) — 등록부가 서버의 비밀번호와 **같은 길**로 다루는가: 저장 실패의 되돌리기 · 다른 암호화 키로 시작 · 평문 포탈 · 백업 복원 · 주소가 바뀐 줄 · 잠든 줄.
//   쓰는 곳은 pwrotate/splitShared.js · credsync.js(2026-12-23 난수 비밀번호 정책 대응 재설계 — 서버의 계정 지정을 떼지 않는다). 접속 해석은 bmusage/onboard/refs.js.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { openRawDb } from './_rawDb.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bmsplits-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE; delete process.env.CENTRAL_URL;
const at = (f) => path.join(tmp, f); const REG = at('bm-storage.json'); const DB = at('keyvault.db'); const KEY = at('secrets-key');
const policy = (mode) => { for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(at(f), JSON.stringify({ mode, level: 1 })); };
const setKey = (c) => fs.writeFileSync(KEY, c.repeat(43), { mode: 0o600 });
policy('encrypted'); setKey('A');
const BM = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const ST = await import('../src/sshaccess/state.js'); const KVI = await import('../src/keyvault/index.js');
const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { store } = await import('../src/store.js');
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite'); const u = (p) => JSON.stringify(new URL(p, import.meta.url).href);
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }] };
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const SHARED = 'Shared#Common-1'; const OWN = 'Own#Line-1';
let seq = 0; const acct = (over = {}) => { seq += 1; const r = KS.saveAccount({ name: `acc-${seq}`, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: SHARED, features: ['bm-usage', 'bm-storage'], ...over }, { by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); return KS.accountById(r.account.id); };
const raw = (id) => BM.bmServerRawOf(id); const addrOf = (s) => addrKey(s.host, s.port, s.username);
let n = 0; const add = (over = {}) => { n += 1; const r = BM.saveBmServer({ name: `s${n}`, host: `10.9.0.${n}`, port: 22, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', ...over }); assert.equal(r.ok, true, JSON.stringify(r)); return r.server.id; };
const byRef = (acc, over) => { const id = add(over); const r = BM.setBmServerCredRef(id, acc.id, { expectAddr: addrOf(raw(id)) }); assert.equal(r.ok, true, JSON.stringify(r)); return id; };
const put = (id, acc, password = OWN) => BM.putBmServerSplits([{ sid: id, acct: acc.id, login: 'monitor', password, expectAddr: addrOf(raw(id)) }]);
const auth = (id, o = {}) => REFS.resolveOsAuth(raw(id), { feature: 'bm-usage', peek: true, ...o });
const save = (id, over, opt) => { const s = raw(id); return BM.saveBmServer({ id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, ...over }, opt); };
const LINE = { toSplit: true };   // 편집 창이 ‘이 서버만의 비밀번호’ 라고 밝힌 저장(표지 없는 저장은 bmSplitInput.test.js)
const vaultRows = () => { const d = new DatabaseSync(DB, { readOnly: true }); try { return d.prepare('SELECT target FROM own_cred ORDER BY target').all().map((r) => r.target.slice(3)); } finally { d.close(); } };
const quiet = async (fn) => { const keep = [console.warn, console.error, console.log]; console.warn = console.error = console.log = () => {}; try { return await fn(); } finally { [console.warn, console.error, console.log] = keep; } };

test('저장이 실패하면(등록부 파일 · 키볼트 저장소 — 모든 쓰기 경로) 메모리의 줄도 예전 그대로다 · 뒤의 저장에 섞이지 않는다', async () => {
  const acc = acct(); const a = byRef(acc); const b = byRef(acc); const own = add({ username: 'monitor', password: 'P#own' }); assert.equal(put(a, acc).ok, true); assert.equal(put(b, acc, 'Own#Line-b').ok, true); const cut = BM.putBmServerSplits([{ sid: byRef(acc), acct: acc.id, login: 'monitor', password: SHARED, expectAddr: addrOf(raw(BM.listBmServers().at(-1).id)) }]); assert.equal(cut.ok, true); const c = BM.listBmServers().at(-1).id;
  const key = KS.addKey({ name: 'k1', privateKey: (await import('./_sshKeyFixtures.js')).ed25519Key().pem }, { by: 'own' }).key.id; const adr = (id) => ({ expectAddr: addrOf(raw(id)) });
  const paths = {
    '화면 저장(비밀번호 → 줄)': () => save(a, { password: 'Typed#9' }, LINE), '화면 저장(비밀번호 → 서버 칸)': () => save(a, { password: 'Typed#8' }), '화면 저장(주소가 바뀜)': () => save(a, { host: '10.9.9.9' }), '새 서버': () => BM.saveBmServer({ name: 'x', host: '10.9.9.8', username: 'root', password: 'x', mounts: ['/'] }),
    '일괄 적용': () => BM.applyBmServerBatch([{ id: a, name: 's', host: raw(a).host, username: 'root', mounts: ['/'], password: 'Batch#1' }], { removeIds: [b] }), '줄 두기': () => put(a, acc, 'Other#1'), '줄 되돌리기': () => { const r = cut.undo([c], { sharedOf: () => SHARED }); assert.deepEqual([r.ok, r.done, r.left], [false, [], [c]]); return r; },
    '공통 비밀번호로 되돌리기': () => BM.dropBmServerSplit(a, { expect: { acct: acc.id, at: raw(a).split.at } }), '계정을 지울 때': () => BM.dropBmSplitsOfAccount(acc.id), '지우기': () => BM.removeBmServer(a), '키 고르기': () => BM.setBmServerKeyRef(a, key, adr(a)), '계정 고르기': () => BM.setBmServerCredRef(own, acc.id, adr(own)),
    'OS': () => BM.setBmServerOs(a, 'linux'), 'OS 여러 대': () => BM.setBmServersOs({ [a]: 'linux' }), '물려받기': () => BM.setBmServerInherit(a, { on: true, clearOwn: true, by: 'own', ...adr(a) }), '설정': () => BM.saveBmSettings({ intervalMinutes: 17 }),
  };
  const state = () => JSON.stringify(BM.listBmServersRaw()) + JSON.stringify(BM.getBmSettings()); const was = state(); const file = fs.readFileSync(REG, 'utf8'); const rows = vaultRows(); const mv = fs.renameSync;
  const refused = (f) => { try { const r = f(); return r?.ok === false; } catch (e) { return !!e; } };
  for (const [why, start] of [['파일', () => { fs.renameSync = (x, y) => { if (y === REG) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(x, y); }; return () => { fs.renameSync = mv; }; }],
    ['저장소', () => { const d = openRawDb(DB); d.exec('BEGIN IMMEDIATE'); return () => { d.exec('ROLLBACK'); d.close(); }; }]]) {
    for (const [name, f] of Object.entries(paths)) {
      if (why === '저장소' && !['화면 저장(비밀번호 → 줄)', '새 서버', '일괄 적용', '줄 두기'].includes(name)) continue;   // 새 비밀번호가 없는 저장(지우기 · 설정)은 저장소가 잠겨도 막지 않는다(아래 — keyvault/own.js commit)
      const stop = start(); let no; try { no = await quiet(() => refused(f)); } finally { stop(); }
      assert.equal(no, true, `${why} · ${name}: 실패를 말한다`); assert.equal(state(), was, `${why} · ${name}: 메모리가 예전 그대로다`); assert.equal(fs.readFileSync(REG, 'utf8'), file, `${why} · ${name}: 파일도`); assert.deepEqual(vaultRows(), rows);
    }
  }
  // 일괄 적용은 전부 아니면 없음 — 뒤의 행이 거절되면 앞 행이 바꾼 줄도 되돌린다(쓰기까지 가지 않은 거절)
  { const no = BM.applyBmServerBatch([{ id: a, name: 's', host: raw(a).host, username: 'root', mounts: ['/'], password: 'Batch#2' }, { id: b, name: '', host: '' }]); assert.deepEqual([no.ok, no.index], [false, 1], JSON.stringify(no)); assert.equal(state(), was); }
  assert.equal(BM.saveBmSettings({ intervalMinutes: 11 }).intervalMinutes ?? 11, 11); assert.equal(raw(a).split.password, OWN); assert.equal(raw(b).split.password, 'Own#Line-b'); assert.equal(JSON.parse(fs.readFileSync(REG, 'utf8')).splits.length, 3);
  // 줄을 지우는 저장은 저장소가 잠겨 있어도 된다 — 등록부에 지웠다고 적고, 다음 저장이 저장소의 줄을 지운다(옛 값이 되살아나지 않는다)
  const d = openRawDb(DB); d.exec('BEGIN IMMEDIATE'); try { await quiet(() => assert.equal(BM.dropBmServerSplit(b, { expect: { acct: acc.id, at: raw(b).split.at } }).ok, true)); } finally { d.exec('ROLLBACK'); d.close(); }
  assert.equal(raw(b).split, undefined); assert.equal(auth(b).accountId, acc.id); assert.ok(vaultRows().includes(`${b}~split`)); assert.ok(JSON.parse(fs.readFileSync(REG, 'utf8')).vaultDrop.includes(`${b}~split`)); await new Promise((r) => setTimeout(r, 20)); assert.equal(put(a, acc, 'Own#Line-2').ok, true); assert.ok(!vaultRows().includes(`${b}~split`)); assert.equal(raw(b).split, undefined);
});

test('줄의 일생 — 서버를 지우면 줄도 저장소에서 사라진다 · 주소가 바뀌면 값을 버리고 막는다(공통 비밀번호로 넘어가지 않는다) · 다른 계정을 고르면 잠들었다가 돌아오면 그 비밀번호다 · 계정을 지우면 잠든 줄도 지운다', async () => {
  const acc = acct(); const acc2 = acct({ username: 'svc2', password: 'Shared#Two' }); const a = byRef(acc); assert.equal(put(a, acc).ok, true);
  let x = auth(a); assert.deepEqual([x.ok, x.username, x.password, x.accountId, x.splitOf], [true, 'monitor', OWN, undefined, acc.id]);
  // 잠든 줄 — 다른 계정을 골랐다가 원래 계정으로
  assert.equal(BM.setBmServerCredRef(a, acc2.id, { expectAddr: addrOf(raw(a)) }).ok, true); x = auth(a); assert.deepEqual([x.password, x.accountId, x.splitOf], ['Shared#Two', acc2.id, undefined]); assert.equal(raw(a).split.password, OWN, '지우지 않는다'); assert.equal(REFS.splitUse(raw(a)), 'idle');
  assert.equal(BM.setBmServerCredRef(a, acc.id, { expectAddr: addrOf(raw(a)) }).ok, true); assert.equal(auth(a).password, OWN, '옛 공통 비밀번호가 나가면 그 계정 전체가 멈춘다');
  // 주소 — 값은 버리고 줄은 남는다. 되돌아와도 옛 값은 없다
  const home = raw(a).host; const moved = BM.saveBmServer({ ...raw(a), host: '10.9.7.7', password: '', bindApproved: true, credRef: acc.id }); assert.equal(moved.ok, true, JSON.stringify(moved)); assert.equal(raw(a).credRef, acc.id, '전제 — 소유자가 새 주소에도 같은 계정을 묶었다');
  x = auth(a); assert.deepEqual([x.ok, x.code], [false, 'split-missing']); assert.match(x.error, /주소가 바뀌어/); assert.equal(REFS.splitUse(raw(a)), 'used'); assert.equal(raw(a).split.gone, 'moved'); assert.equal(raw(a).split.password, ''); assert.ok(!fs.readFileSync(REG, 'utf8').includes(home)); assert.equal(BM.listBmServers().find((s) => s.id === a).split.state, 'missing');
  assert.equal(BM.saveBmServer({ ...raw(a), host: home, password: '', bindApproved: true, credRef: acc.id }).ok, true); assert.equal(auth(a).code, 'split-missing');
  // 사람이 비밀번호를 넣으면 그 주소의 줄이 된다(서버 칸이 아니다) · 주소와 함께 바꿔도 같다
  assert.equal(save(a, { password: 'Typed#1' }, LINE).ok, true); assert.equal(auth(a).password, 'Typed#1'); assert.equal(raw(a).password, ''); assert.equal(raw(a).split.by, 'user'); assert.equal(raw(a).split.gone, undefined);
  assert.equal(BM.saveBmServer({ ...raw(a), host: '10.9.7.8', password: 'Typed#2', bindApproved: true, credRef: acc.id }, LINE).ok, true); assert.equal(auth(a).password, 'Typed#2'); assert.equal(raw(a).split.addr, addrKey('10.9.7.8', 22, ''));
  // 빈칸 · 가림값으로 저장하면(열어 둔 편집 창) 줄은 그대로다
  for (const p of ['', '********', undefined]) { assert.equal(save(a, { password: p, name: '이름' }).ok, true); assert.equal(auth(a).password, 'Typed#2'); }
  // 이전 판으로 내리기 전의 준비 — 인증을 ‘개별 비밀번호’ 로 바꾸고 계정 이름 · 비밀번호를 넣으면 서버 칸에 적힌다(줄을 모르는 판도 그 값으로 붙는다)
  { const id = byRef(acc); assert.equal(put(id, acc).ok, true); assert.equal(BM.saveBmServer({ ...raw(id), split: undefined, credRef: '', keyRef: '', username: 'monitor', password: OWN }).ok, true); const y = raw(id); assert.deepEqual([y.credRef || '', y.username, y.password], ['', 'monitor', OWN]); const z = auth(id); assert.deepEqual([z.ok, z.password, z.accountId, z.splitOf], [true, OWN, undefined, undefined]); BM.removeBmServer(id); }
  // 계정을 지우면 — 쓰는 서버가 없고 잠든 줄만 있다
  assert.equal(BM.setBmServerCredRef(a, acc2.id, { expectAddr: addrOf(raw(a)) }).ok, true); const del = REFS.deleteAccountIfUnused(acc.id); assert.equal(del.ok, true, JSON.stringify(del)); assert.equal(raw(a).split, undefined); assert.ok(!vaultRows().includes(`${a}~split`));
  assert.equal(put(a, acc2, 'Two#Own').ok, true); assert.equal(REFS.deleteAccountIfUnused(acc2.id).code, 'in-use', '쓰는 서버가 있으면 지우지 못한다'); assert.ok(vaultRows().includes(`${a}~split`));
  assert.equal(BM.removeBmServer(a).ok, true); assert.ok(!vaultRows().includes(`${a}~split`) && !vaultRows().includes(a)); assert.ok(!(JSON.parse(fs.readFileSync(REG, 'utf8')).splits || []).some((l) => l.sid === a));
});

test('줄 쓰기의 판정 — 한 대라도 안 되면 아무것도 바꾸지 않는다: 주소가 다름 · 엣지 담당 · 그 계정을 쓰지 않는 서버 · 같은 서버 두 번 · 빈 비밀번호 · 없는 서버', () => {
  const acc = acct(); const acc2 = acct(); const a = byRef(acc); const b = byRef(acc); const own = add({ username: 'monitor', password: 'x' }); const edge = byRef(acc); assert.equal(save(edge, { agent: 'edge-a' }).ok, true);
  const it = (sid, over = {}) => ({ sid, acct: acc.id, login: 'monitor', password: OWN, expectAddr: addrOf(raw(sid) || raw(a)), ...over }); const was = JSON.stringify(BM.listBmServersRaw());
  for (const [bad, code] of [[it(b, { expectAddr: '10.1.1.1:22|root' }), 'moved'], [it(edge), 'edge-delegated'], [it(own), 'not-shared'], [it(b, { acct: acc2.id }), 'not-shared'], [it(a), 'duplicate'], [it(b, { password: '' }), 'need-secret'], [it(b, { password: null }), 'need-secret'], [it(b, { login: ' ' }), 'bad-username'], [it(b, { acct: 'zz' }), 'bad-ref'], [it('no-such'), 'not-found'], [null, 'not-found']]) {
    const r = BM.putBmServerSplits([it(a), bad]); assert.equal(r.ok, false); assert.equal(r.code, code); assert.ok(!JSON.stringify(r).includes(OWN)); assert.equal(JSON.stringify(BM.listBmServersRaw()), was, `${code}: 함께 넣은 서버도 그대로`);
  }
  const at1 = put(a, acc) && raw(a).split.at; for (const e of [{ acct: acc2.id, at: at1 }, { acct: acc.id, at: at1 + 1 }, {}]) assert.equal(BM.dropBmServerSplit(a, { expect: e }).code, 'moved', '확인을 시작할 때 본 줄이 아니다');
  assert.equal(BM.dropBmServerSplit(b, { expect: { acct: acc.id, at: null } }).code, 'not-found'); assert.equal(BM.dropBmServerSplit(a, { expect: { acct: acc.id, at: at1 }, expectAddr: 'x' }).code, 'moved'); assert.equal(BM.dropBmServerSplit(a, { expect: { acct: acc.id, at: at1 }, expectAddr: addrOf(raw(a)) }).ok, true); assert.equal(auth(a).accountId, acc.id);
});

test('접속 해석 — 공통 계정의 규칙(기능 제한 · 법인 사용 중지 · OS)은 그대로 · 정지는 값이 멈춘 공통 비밀번호와 같은 동안만 · 공통 비밀번호를 잃어도 줄의 값으로 붙는다 · 화면의 표지는 제한 · 중지와 무관하다', () => {
  const acc = acct({ features: ['bm-usage'] }); const a = byRef(acc, { os: 'linux' }); assert.equal(put(a, acc, SHARED).ok, true);
  assert.equal(auth(a, { feature: 'bm-storage' }).code, 'account-feature'); assert.equal(auth(a, { feature: 'server-cmd' }).code, 'account-feature'); assert.equal(REFS.splitUse(raw(a)), 'used');
  assert.equal(ST.setCorpStop('vcA', { by: 'own', reason: '점검' }).ok, true); try { assert.equal(auth(a).code, 'account-corp-stopped'); assert.equal(REFS.splitUse(raw(a)), 'used'); } finally { assert.equal(ST.clearCorpStop('vcA', { by: 'own' }).ok, true); }
  assert.equal(ST.setAccountStop(acc.id, { server: 'x', version: KS.accountSecretVersion(acc) }).ok, true); assert.equal(auth(a).code, 'account-stopped', '아직 바꾸지 않은 줄 — 멈춘 비밀번호와 같다');
  assert.equal(put(a, acc).ok, true); assert.equal(auth(a).ok, true, '다른 비밀번호는 그 정지와 무관하다'); assert.equal(ST.clearAccountStop(acc.id, { by: 'own' }).ok, true);
  const [w] = REFS.withResolvedAuth([raw(a)], { feature: 'bm-usage' }); assert.deepEqual([w.username, w.password, w.credSplit, w.credAccountId, w.credVersion, w.credAccountName], ['monitor', OWN, true, undefined, undefined, acc.name]);
  assert.equal(REFS.leftAccount({ ...w, credAccountId: acc.id }), true, '공통 비밀번호를 들고 있던 접속은 이 서버를 떠난 것이다');
  { const x = REFS.resolveOsAuth({ ...raw(a), split: { ...raw(a).split, password: '', issue: 'vault-value-lost' } }, { feature: 'bm-usage', peek: true }); assert.deepEqual([x.ok, x.code, x.password], [false, 'vault-value-lost', undefined], '못 푼 줄은 없는 줄과 다르다 — 키를 되돌리면 살아난다고 안내한다'); }
  // 키로 붙는 서버의 줄은 쓰이지 않는다
  assert.equal(BM.saveBmServer({ ...raw(a), os: 'windows', password: '' }).ok, true); assert.equal(auth(a).code, 'account-os'); assert.equal(REFS.splitUse(raw(a)), 'idle');
});

test('셈 — 화면의 목록에는 값 · 지문이 없다 · 키볼트 셈은 줄을 이 서버의 비밀번호로 센다', async () => {
  const acc = acct(); const a = byRef(acc); assert.equal(put(a, acc, 'Secret#In-List').ok, true); const text = JSON.stringify(BM.listBmServers()); assert.ok(!text.includes('Secret#In-List') && !/"password"/.test(text));
  assert.deepEqual(Object.keys(BM.listBmServers().find((s) => s.id === a).split).sort(), ['acct', 'at', 'login', 'state']); const st = BM.bmVaultStatus(REFS.ownPasswordUse, REFS.splitUse); assert.ok(st.splits >= 1); assert.deepEqual(st.lost, []); assert.ok(!JSON.stringify(st).includes('Secret#In-List'));
  const view = KVI.buildKeyVaultView(); assert.ok(!JSON.stringify(view).includes('Secret#In-List')); assert.ok(JSON.stringify(view).length > 200);
});

/* ── 재시작 — 새 프로세스에서 같은 폴더를 연다(암호화 키를 새로 읽는다) ─────────────────── */
const ACC = 'a_0123456789ab';
const srv = (id, over = {}) => ({ id, name: `srv-${id}`, host: `10.7.0.${id.charCodeAt(0) % 200}`, port: 22, username: 'root', password: '', groups: [], mounts: ['/'], enabled: true, agent: '', credRef: ACC, ...over });
const line = (sid, password, over = {}) => ({ id: `${sid}~split`, sid, acct: ACC, username: 'monitor', host: `10.7.0.${sid.charCodeAt(0) % 200}`, port: 22, password, at: 1, by: 'rotate', ...over });
const wipe = (key = 'A') => { for (const f of fs.readdirSync(tmp)) if (/^(bm-storage\.json|keyvault|secrets-|audit)/.test(f)) fs.rmSync(at(f), { force: true, recursive: true }); policy('encrypted'); setKey(key); };
const reg = () => JSON.parse(fs.readFileSync(REG, 'utf8')); const sealedLines = () => Object.fromEntries((reg().splits || []).map((l) => [l.sid, l.password]));
const dropDb = () => { for (const x of ['', '-wal', '-shm']) fs.rmSync(DB + x, { force: true }); };
function run(code) {
  const r = execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `
    const print = console.log; const logs = []; for (const k of ['log', 'warn', 'error']) console[k] = (...a) => logs.push(a.map(String).join(' ')); const fs = (await import('node:fs')).default; const REG = ${JSON.stringify(REG)}; const out = {};
    const SV = await import(${u('../src/security/secretVault.js')}); const R = await import(${u('../src/bmstor/registry.js')}); const RF = await import(${u('../src/bmusage/onboard/refs.js')});
    const seal = (servers, splits) => fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers, splits, settings: {} })));
    const eff = () => Object.fromEntries(R.listBmServersRaw().map((s) => [s.id, s.split ? s.split.issue || s.split.password : '줄 없음'])); const addr = (s) => s.host + ':' + s.port + '|' + s.username;
    const put = (sid, password) => { const s = R.bmServerRawOf(sid); const { addrKey } = A; return R.putBmServerSplits([{ sid, acct: ${JSON.stringify(ACC)}, login: 'monitor', password, expectAddr: addrKey(s.host, s.port, s.username) }]); }; const A = await import(${u('../src/bmusage/onboard/bindRule.js')});
    const save = (id, over) => { const s = R.bmServerRawOf(id); try { const r = R.saveBmServer({ id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, ...over }); return r.ok ? 'ok' : (r.code || r.reason); } catch (e) { return e.code; } };
    ${code}
    print('@@' + JSON.stringify({ ...out, logs }));`], { env: { ...process.env, CONFIG_DIR: tmp }, encoding: 'utf8' });
  return JSON.parse(r.split('@@')[1]);
}
/** 등록부 파일에 그 값이 평문으로 남지 않았다 — 따옴표까지 견준다: 암호문은 base64url 이라 ‘L1-’ 같은 짧은 글자가 우연히 들어간다(파일 하나에 약 0.07% — 2026-12-23 부하 중 간헐 실패). 걸리면 앞뒤를 보인다(시험용 값이다). */
const noPlain = (values, more = '') => { const t = fs.readFileSync(REG, 'utf8'); for (const w of values) { const i = t.indexOf(JSON.stringify(w)); assert.ok(i < 0, `등록부 파일에 평문 ‘${w}’ — …${t.slice(Math.max(0, i - 160), i + 60)}… ${more}`); } };
const seed = (servers, lines) => run(`seal(${JSON.stringify(servers)}, ${JSON.stringify(lines)}); out.eff = eff();`);

test('다른 암호화 키로 시작 — 못 푼 줄은 접속하지 않고(공통 비밀번호로 넘어가지 않는다) 그 암호문을 저장 뒤에도 남긴다 · 원래 키가 돌아오면 그 비밀번호다', () => {
  wipe('A'); assert.deepEqual(seed([srv('a'), srv('b')], [line('a', 'L1-a'), line('b', 'L1-b')]).eff, { a: 'L1-a', b: 'L1-b' }); const was = sealedLines(); noPlain(['L1-a', 'L1-b']);
  setKey('Z'); dropDb();   // 저장소도 없이 다른 키로(예비 호스트에 등록부만 옮김)
  const r = run(`out.eff = eff(); const s = R.bmServerRawOf('a'); const x = RF.resolveOsAuth({ ...s }, { peek: true }); out.code = x.ok ? 'ok' : x.code; out.pw = x.password ?? null; out.name = save('a', { name: '이름만' }); const st = R.bmVaultStatus(RF.ownPasswordUse, RF.splitUse); out.lost = st.lost.length + st.lostUnused; out.state = R.listBmServers().map((x) => x.split.state); out.drops = [{ host: s.host, port: 2222 }, { host: s.host, port: s.port }, null].map((at) => R.bmSplitDrops('a', at));`);
  assert.deepEqual(r.eff, { a: 'vault-value-lost', b: 'vault-value-lost' }); assert.notEqual(r.code, 'ok'); assert.equal(r.pw, null); assert.equal(r.name, 'ok'); assert.equal(r.lost, 2); assert.deepEqual(r.state, ['missing', 'missing']); assert.deepEqual(sealedLines(), was, '이름만 고친 저장이 암호문을 지우지 않는다');
  setKey('A'); assert.deepEqual(run('out.eff = eff();').eff, { a: 'L1-a', b: 'L1-b' });
  // 못 푼 값도 그 서버의 비밀번호다 — 접속처를 옮기거나 등록을 빼면 지워진다고 답하고(등록 파일의 분석이 그대로 말한다), 실제로 저장하면 그 암호문이 사라진다
  assert.deepEqual(r.drops, [true, false, true]); setKey('Z'); dropDb(); assert.equal(run("out.x = save('a', { port: 2222 });").x, 'ok'); assert.deepEqual(sealedLines(), { a: '', b: was.b });
});

test('다른 키로 봉인된 등록부 + 지금 키로 열리는 저장소 — 저장소의 값으로 접속하고 파일을 고쳐 쓰되 원래 암호문은 따로 보관한다(서버 항목과 같다) · 그 키가 돌아오면 최신 값이다', () => {
  wipe('A'); seed([srv('a'), srv('c', { credRef: undefined, password: 'S2-c' })], [line('a', 'L2-a')]); const newest = fs.readFileSync(REG); const was = sealedLines();
  wipe('B'); seed([srv('a'), srv('c', { credRef: undefined, password: 'S1-c' })], [line('a', 'L1-a')]); fs.writeFileSync(REG, newest);
  const r = run("out.eff = eff(); out.srv = R.bmServerRawOf('c').password; out.name = save('a', { name: '이름만' });"); assert.equal(r.eff.a, 'L1-a'); assert.equal(r.srv, 'S1-c'); assert.equal(r.name, 'ok'); assert.deepEqual(Object.keys(reg().sealedWas).sort(), ['a~split', 'c']); assert.equal(reg().sealedWas['a~split'], was.a);
  assert.equal(run('R.saveBmSettings({ intervalMinutes: 7 }); out.eff = eff();').eff.a, 'L1-a', '재시작 뒤에도'); setKey('A'); const back = run("out.eff = eff(); out.srv = R.bmServerRawOf('c').password;"); assert.equal(back.eff.a, 'L2-a'); assert.equal(back.srv, 'S2-c');
  // 새 값을 적으면 옛 암호문은 버린다(사람이 넣었거나 회차가 검증한 값이다)
  wipe('B'); seed([srv('a')], [line('a', 'L1-a')]); fs.writeFileSync(REG, newest); const w = run("eff(); out.r = put('a', 'L3-a').ok; out.eff = eff();"); assert.equal(w.r, true); assert.equal(w.eff.a, 'L3-a'); assert.equal(reg().sealedWas?.['a~split'], undefined);
});

test('저장소(keyvault.db)를 잃음 · 등록부만 옛 백업으로 되돌림 · 저장 방식을 평문으로/암호화로 — 줄의 값이 서버의 비밀번호와 같은 규칙으로 살아남는다', () => {
  wipe('A'); seed([srv('a')], [line('a', 'L1-a')]); const old = fs.readFileSync(REG); assert.equal(run("out.r = put('a', 'L2-a').ok; out.eff = eff();").eff.a, 'L2-a');
  fs.writeFileSync(REG, old); assert.equal(run('out.eff = eff();').eff.a, 'L1-a', '등록부만 되돌림 — 서버의 비밀번호와 같은 규칙(등록부 값이 이긴다)'); assert.equal(run("out.r = put('a', 'L2-a').ok;").r, true); dropDb(); assert.equal(run('out.eff = eff();').eff.a, 'L2-a', '저장소를 잃어도 등록부의 사본으로 접속한다(저장 때 함께 적었다)');
  // 평문으로 바꿈 → 등록부에 평문 · 키볼트 없이 접속 · 쓰기도 된다 → 다시 암호화
  run("SV.migrateSecretFiles(SV.saveSecretsPolicy({ mode: 'plain' })); out.x = 1;"); policy('plain'); const p = run("out.eff = eff(); out.r = put('a', 'L3-a').ok; out.after = eff(); const c = R.putBmServerSplits; out.t = typeof c;"); assert.equal(p.eff.a, 'L2-a'); assert.equal(p.r, true); assert.equal(p.after.a, 'L3-a'); assert.equal(sealedLines().a, 'L3-a', '평문 포탈은 서버의 비밀번호와 같은 꼴로 적는다');
  assert.equal(run("R.saveBmServer({ ...R.bmServerRawOf('a'), host: '10.7.7.7', password: '', bindApproved: true, credRef: R.bmServerRawOf('a').credRef }); out.eff = eff(); out.s = R.listBmServers()[0].split.state;").s, 'missing'); assert.equal(sealedLines().a, '');
  run("out.r = put('a', 'L4-a').ok;"); policy('encrypted'); run("SV.migrateSecretFiles(SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 })); out.x = 1;"); const e = run('out.saved = R.saveBmSettings({ intervalMinutes: 8 }); out.eff = eff();'); assert.equal(e.eff.a, 'L4-a'); noPlain(['L4-a'], JSON.stringify(e)); assert.equal(e.saved.ok, true);
});

test('손으로 고친 파일 — 객체가 아닌 줄 · 주인 없는 줄 · 같은 서버의 둘째 줄은 버리고 나머지는 산다 · 서버의 주소와 다른 줄의 비밀번호는 보내지 않는다 · 줄이 없는 등록부에는 칸을 만들지 않는다', () => {
  wipe('A'); const r = run(`fs.writeFileSync(REG, JSON.stringify({ servers: ${JSON.stringify([srv('a'), srv('b')])}, splits: [null, 7, { sid: 'a' }, ${JSON.stringify(line('a', 'L1-a'))}, ${JSON.stringify(line('a', 'L9-a'))}, ${JSON.stringify(line('zz', 'L1-z'))}], settings: {} })); out.eff = eff(); out.r = save('b', { name: 'n' });`);
  assert.deepEqual(r.eff, { a: 'L1-a', b: '줄 없음' }); assert.equal(r.r, 'ok'); assert.deepEqual((reg().splits || []).map((l) => l.sid), ['a']); assert.ok(!r.logs.some((l) => l.includes('L1-') || l.includes('L9-')));
  // 서버의 주소만 고친 파일 — 아직 저장하지 않았어도(정리 전) 다른 주소로 이 비밀번호를 보내지 않는다 · 저장하면 값이 지워진다
  wipe('A'); seed([srv('a')], [line('a', 'L1-a')]); fs.writeFileSync(REG, JSON.stringify({ ...reg(), servers: reg().servers.map((x) => ({ ...x, host: '10.7.9.9' })) }));
  const m = run(`const of = () => { const p = RF.splitOfAccount(R.bmServerRawOf('a'), ${JSON.stringify(ACC)}); return [p.password, p.gone || '']; }; out.before = of(); out.r = save('a', { name: 'n' }); out.after = of();`); assert.deepEqual([m.before, m.r, m.after], [['', 'moved'], 'ok', ['', 'moved']]); assert.equal(reg().splits[0].password, ''); assert.equal(reg().splits[0].host, '10.7.9.9');
  wipe('A'); seed([srv('a')], []); run("out.r = save('a', { name: 'n' });"); assert.equal('splits' in reg(), false);
  wipe('A'); assert.deepEqual(run(`fs.writeFileSync(REG, JSON.stringify({ servers: ${JSON.stringify([srv('a')])}, splits: 'x', settings: {} })); out.eff = eff();`).eff, { a: '줄 없음' });
});

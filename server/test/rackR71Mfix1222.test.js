// 랙 실장도 — 2026-12-22 main(3.117.0) 병합 뒤, 71회차를 시작하기 전에 메인이 찾은 것의 회귀(온보딩의 iDRAC 공통 계정 사본).
//   R71M-1(병합이 만든 만남): main 의 비밀번호 일괄 변경(pwrotate/credsync.js — 검증 뒤 등록부 항목의 저장 비밀번호를 고친다)으로 서버마다 다른 비밀번호가 된 iDRAC 항목이,
//          같은 CSV 를 다시 올리거나(중앙) 엣지가 다음 배포 판을 받을 때마다 공통 계정의 **옛 비밀번호**로 되돌아갔다(69회차 R69M-5 의 '사본이 다르면 다시 복사' 가 그 항목만 바뀐 것과 계정이 바뀐 것을 가르지 않았다).
//          고침: 온보딩이 복사한 항목에 표지(credCopy = 계정 id) — 비밀번호가 다른 길로 바뀌면 등록부 저장 함수가 지운다. 표지가 있는데 값이 다르면 계정이 바뀐 것(다시 복사) · 없으면 그 서버만 바뀐 것(그대로 두고 말한다 idrac-cred-own).
//   R71M-2(7b 온보딩부터 — 중앙 행): iDRAC 주소의 포트 · 스킴만 바꾼 행은 '묶음 아님' 이라 공통 비밀번호가 본인 OTP 없이 새 접속처 항목에 복사됐다(70회차 R70S-1 은 엣지 배포 행만 고쳤다).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr71m-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live';
delete process.env.CENTRAL_URL;
const VAULT = await import(`${S}/security/secretVault.js`);
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`);
const EA = await import(`${S}/bmusage/onboard/edgeApply.js`);
const IDR = await import(`${S}/idrac/registry.js`);
const REFS = await import(`${S}/bmusage/onboard/refs.js`);
const HOLD = await import(`${S}/bmusage/onboard/moveHold.js`);
const CRED = await import(`${S}/pwrotate/credsync.js`);
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const D = await RUN.defaultOnboardDeps();
const KS = D.KS;
const acc = (name, password, o = {}) => { const r = KS.saveAccount({ name, kind: 'idrac', username: 'root', password, ...o }, { by: 't' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account.id; };
const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note';
const ctxOf = (owner) => RUN.buildOnboardCtx({ D, corps: [{ id: 'vcC', name: 'KR' }], isEdge: false, myCorps: [], edgeOf: () => null, rttOf: () => null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: owner }).ctx;
async function up(line, { owner = true, apply = true } = {}) {
  const a = await RUN.analyzeUpload(Buffer.from(`${HDR}\r\n${line}\r\n`, 'utf8'), { ctx: ctxOf(owner) });
  if (apply) { const ap = RUN.applyOnboard(a.rows, { D, by: 'adm' }); assert.equal(ap.ok, true, JSON.stringify(ap)); }
  return a.rows[0];
}
const it = (n) => IDR.loadRegistry().find((x) => x.name === n);
const codes = (r) => r.warnings.map((w) => w.code);
const L = (n, host, cred, note = '') => `${n},KR,${host},${cred},T-${n},,,,,central,,,${note}`;
// 계정 저장 라우트의 뒤쪽 셋(거절 판정 · 본인 OTP · 저장) 가운데 OTP 만 빼고 차례로 부른다
const ROUTE = await import(`${S}/routes/api/bmOnboard.js`);
const posts = new Map(); const api = new Proxy({}, { get: (_t, m) => (p, ...h) => { if (m === 'post') posts.set(p, h); } }); ROUTE.registerBmOnboard(api);
const post = async (body) => {
  const h = posts.get('/tools/bm-usage/accounts'); const out = { s: 200, j: null, sent: false };
  const res = { status(c) { out.s = c; return this; }, json(j) { out.j = j; out.sent = true; return this; }, set() { return this; } }; const req = { body, user: { username: 'own', role: 'admin' }, headers: {}, ip: '', params: {}, query: {} };
  await h.at(-3)(req, res, () => {}); if (!out.sent) await h.at(-1)(req, res, () => {}); return out;
};
const save = async (id, body) => { const r = await post({ id, ...body }); assert.equal(r.s, 200, JSON.stringify(r.j)); return r.j; };
/** 비밀번호 일괄 변경이 검증 뒤 등록부를 고치는 그 함수. */
const rotate = async (n, value) => { const r = await CRED.syncStored({ key: `idrac:${it(n).id}`, host: it(n).host }, it(n).username, value); assert.deepEqual(r.updated, ['idrac'], JSON.stringify(r)); assert.equal(it(n).password, value); };

test('R71M-1 ① 중앙 — 일괄 변경으로 서버마다 바뀐 비밀번호는 같은 CSV 를 다시 올려도 그대로(다른 칸은 고친다) · 공통 계정을 다시 저장하면 그때 복사한다', async () => {
  const c1 = acc('ci1', 'SHARED-1');
  await up(L('s1', 'https://10.90.1.1', 'ci1')); await up(L('s2', 'https://10.90.1.2', 'ci1')); assert.equal(it('s1').password, 'SHARED-1');
  await rotate('s1', 'UNIQ-1');
  let r = await up(L('s1', 'https://10.90.1.1', 'ci1')); assert.deepEqual([r.action, r.changes, r.plan.binds], ['unchanged', [], false]); assert.ok(codes(r).includes('idrac-cred-own')); assert.equal(it('s1').password, 'UNIQ-1');
  r = await up(L('s1', 'https://10.90.1.1', 'ci1', '메모')); assert.equal(it('s1').password, 'UNIQ-1', '다른 칸을 고쳐도 비밀번호는 그대로'); assert.equal(it('s1').username, 'root');
  r = await up('s1-new,KR,https://10.90.1.1,ci1,T-s1,,,,,central,,,'); assert.deepEqual([r.action, r.changes], ['update', ['name']]); assert.equal(it('s1-new').password, 'UNIQ-1');
  // 같은 비밀번호를 공통 계정에 다시 저장하면 그 계정의 사본 전부를 다시 복사한다(화면 안내 그대로)
  assert.deepEqual([(await save(c1, { password: 'SHARED-1' })).copiesStale], [1]);
  r = await up('s1-new,KR,https://10.90.1.1,ci1,T-s1,,,,,central,,,'); assert.deepEqual([r.action, r.plan.binds, r.changes], ['update', true, ['idrac_cred']]); assert.equal(it('s1-new').password, 'SHARED-1');
  r = await up('s1-new,KR,https://10.90.1.1,ci1,T-s1,,,,,central,,,'); assert.equal(r.action, 'unchanged');
  await rotate('s1-new', 'UNIQ-2'); r = await up('s1-new,KR,https://10.90.1.1,ci1,T-s1,,,,,central,,,'); assert.equal(it('s1-new').password, 'UNIQ-2', '다시 복사한 뒤 따로 바뀐 것도 그대로');
  // 이름만 고친 계정 저장(비밀번호를 넣지 않음)은 새 판이 아니다
  assert.equal((await save(c1, { name: 'ci1', password: '********' })).copiesOwn, 1);
  await up('s1-new,KR,https://10.90.1.1,ci1,T-s1,,,,,central,,,'); assert.equal(it('s1-new').password, 'UNIQ-2');
  // 다른 공통 계정을 적으면 그 계정의 것으로(본인 OTP)
  acc('ci2', 'SHARED-2'); r = await up('s1-new,KR,https://10.90.1.1,ci2,T-s1,,,,,central,,,'); assert.equal(r.plan.binds, true); assert.equal(it('s1-new').password, 'SHARED-2');
  assert.equal(it('s2').password, 'SHARED-1');
});

test('R71M-1 ② 엣지 — 다음 배포 판(다른 서버가 하나 늘었다)이 와도 따로 바뀐 비밀번호는 그대로 · 공통 계정을 바꿔도 이어진 서버만 새 값 · 같은 값을 다시 저장하면 다음 판에 전부 복사한다', async () => {
  const e1 = acc('edge-idr', 'E-SHARED');
  const row = (n, i, o = {}) => ({ name: n, corp: 'vcC', agent: 'edge-a', idracHost: `https://10.91.1.${i}`, idracCred: 'edge-idr', osHost: '', osPort: 22, osCred: '', osKey: '', tag: `T-${n}`, enabled: true, note: '', cls: '', apps: [], role: '', mounts: ['/'], bindOk: true, ...o });
  const apply = async (rows, sig) => EA.applyEdgeDeployment(rows, { sig, D, corps: [{ id: 'vcC', name: 'KR' }], myCorps: ['vcC'] });
  const r0 = await apply([row('e1', 1)], 'g1');
  assert.equal(it('e1')?.password, 'E-SHARED', JSON.stringify(r0));
  await rotate('e1', 'E-UNIQ'); await apply([row('e1', 1), row('e2', 2)], 'g2');
  assert.equal(it('e1').password, 'E-UNIQ'); assert.equal(it('e2').password, 'E-SHARED');
  // 엣지의 공통 계정을 새 비밀번호로 바꿔도 따로 바뀐 것은 그대로 · 이어진 것만 새 값
  assert.deepEqual([await save(e1, { password: 'E-SHARED-2' })].map((x) => [x.copiesStale, x.copiesOwn]), [[1, 1]]); await apply([row('e1', 1), row('e2', 2), row('e3', 3)], 'g3');
  assert.deepEqual(['e1', 'e2', 'e3'].map((n) => it(n).password), ['E-UNIQ', 'E-SHARED-2', 'E-SHARED-2']);
  await save(e1, { password: 'E-SHARED-2' }); await apply([row('e1', 1), row('e2', 2), row('e3', 3), row('e4', 4)], 'g4'); assert.equal(it('e1').password, 'E-SHARED-2');
});

test('R71M-1 ③ 순서에 기대지 않는다 — 공통 계정을 먼저 바꾸고(아직 다시 복사 전) 그 뒤에 서버별로 바꿔도 그대로 · 두 번 바꿔도 이어진 사본은 이어진 것', async () => {
  const id = acc('ci3', 'S3'); for (const i of [1, 2, 3]) await up(L(`t${i}`, `https://10.92.1.${i}`, 'ci3'));
  assert.deepEqual([await save(id, { password: 'S3b' })].map((x) => [x.copiesStale, x.copiesOwn]), [[3, undefined]]);
  await rotate('t1', 'T1-OWN'); await rotate('t2', 'S3b');   // t2 는 장비를 새 공통 값으로 바꿨다
  assert.deepEqual([await save(id, { password: 'S3c' })].map((x) => [x.copiesStale, x.copiesOwn]), [[2, 1]], 't1 만 따로 · t2 는 새 공통 값과 같았으니 이어진 것 · t3 는 아직 옛 사본');
  await rotate('t2', 'T2-OWN');
  for (const i of [1, 2, 3]) await up(L(`t${i}`, `https://10.92.1.${i}`, 'ci3')); assert.deepEqual(['t1', 't2', 't3'].map((n) => it(n).password), ['T1-OWN', 'T2-OWN', 'S3c']);
  // 계정명만 바꾸는 저장(비밀번호를 함께 넣는다)도 — 대소문자만 달라도 장비 로그인 이름은 글자 그대로라 다시 복사한다
  assert.equal((await save(id, { username: 'ROOT' })).copiesStale, 1); await up(L('t3', 'https://10.92.1.3', 'ci3')); assert.equal(it('t3').username, 'ROOT');
});

test('R71M-1 ④ 표지 — 온보딩 복사만 적는다(본문으로는 못 적는다 · 화면에 싣지 않는다) · 비밀번호 · 계정명 · 주소가 바뀌면 지운다 · 다른 칸 · 같은 비밀번호는 그대로 · 보관을 거쳐 되살려도 남는다', async () => {
  const id = acc('ci4', 'S4'); await up(L('u1', 'https://10.93.1.1', 'ci4')); const mark = () => it('u1').credCopy;
  const edit = (o) => IDR.updateServer(it('u1').id, o); const copy = async () => { await save(id, { password: 'S4' }); await up(L('u1', 'https://10.93.1.1', 'ci4')); assert.equal(mark(), id); };
  assert.equal(mark(), id); assert.equal('credCopy' in IDR.listRegistry().find((x) => x.name === 'u1'), false); assert.equal('credCopy' in IDR.redact(it('u1')), false);
  assert.equal(edit({ name: 'u1', enabled: false, password: 'S4' }).ok, true); assert.equal(mark(), id, '같은 비밀번호 · 다른 칸');
  edit({ enabled: true, credCopy: 'a_other' }); assert.equal(mark(), id, '본문의 credCopy 는 쓰지 않는다');
  edit({ password: 'HAND' }); assert.equal(mark(), undefined); edit({ credCopy: id }); assert.equal(mark(), undefined); await copy();
  edit({ username: 'adm', password: 'S4' }); assert.equal(mark(), undefined, '계정명이 바뀌었다'); await copy();
  edit({ host: 'https://10.93.1.9' }); assert.equal(mark(), undefined, '주소가 바뀌어 비밀번호를 버렸다'); assert.ok(!it('u1').password); edit({ host: 'https://10.93.1.1' }); await copy();
  // 새로 등록하는 항목(교체 가져오기)에는 없다 · 다른 계정으로 옮기면 그 계정의 표지로
  await up(L('u1', 'https://10.93.1.1', 'ci3')); assert.equal(mark(), KS.listAccountsRaw().find((a) => a.name === 'ci3').id); await up(L('u1', 'https://10.93.1.1', 'ci4')); assert.equal(mark(), id);
  const h = { ...it('u1') }; assert.equal(HOLD.addHold([{ name: 'u1', corp: 'vcC', agent: 'edge-a', os: null, idrac: h }], { by: 't' }).ok, true); assert.equal(IDR.removeServersBatch([h.id]).ok, true); HOLD._resetMoveHoldForTest();
  assert.equal(HOLD.restoreHeld('u1', { ED: D.ED, BM: D.BM, IDR }).ok, true); assert.equal(mark(), id);
});

test('R71M-1 ⑤ 표지가 없던 때(이 판 전)의 사본 — 값이 다르면 모르므로 그대로 두고 말한다 · 같으면 계정을 바꿀 때 표지를 적어 다시 복사한다', async () => {
  const id = acc('ci5a', 'S5'); for (const i of [1, 2]) await up(L(`o${i}`, `https://10.95.1.${i}`, 'ci5a')); await rotate('o1', 'O1-OWN');
  assert.equal(IDR.markCredCopies({ clear: [it('o1').id, it('o2').id] }).changed, 1); assert.equal(it('o2').credCopy, undefined);
  const ino = () => fs.statSync(path.join(tmp, 'idrac.json')).ino; const was = ino(); assert.equal(IDR.markCredCopies({ clear: [it('o2').id] }).changed, 0); assert.equal(ino(), was, '바뀔 것이 없으면 쓰지 않는다'); assert.equal(IDR.markCredCopies({ set: [it('o2').id] }).changed, 0, '계정 없이 적지 않는다');
  assert.deepEqual([await save(id, { password: 'S5b' })].map((x) => [x.copiesStale, x.copiesOwn]), [[1, 1]]);
  const r = await up(L('o1', 'https://10.95.1.1', 'ci5a')); assert.ok(codes(r).includes('idrac-cred-own')); await up(L('o2', 'https://10.95.1.2', 'ci5a')); assert.deepEqual(['o1', 'o2'].map((n) => it(n).password), ['O1-OWN', 'S5b']);
  // 계정명만 바꾸는 저장도(대소문자만 — 비밀번호는 잇는다) · 비밀번호가 같은 다른 계정의 사본에는 적지 않는다 · 같은 비밀번호라도 계정명을 바꾸는 저장은 '전부 다시 복사' 가 아니다
  const same = acc('ci5b', 'S5b'); await up(L('o3', 'https://10.95.1.3', 'ci5b')); assert.equal(it('o3').credCopy, same); assert.equal(IDR.markCredCopies({ set: [it('o3').id] }).changed, 0); assert.equal(it('o3').credCopy, same, '계정 없이는 고치지 않는다');
  assert.equal(IDR.markCredCopies({ clear: [it('o2').id] }).changed, 1); assert.deepEqual([await save(id, { username: 'ROOT' })].map((x) => [x.copiesStale, x.copiesOwn]), [[1, 1]]); assert.deepEqual([it('o2').credCopy, it('o3').credCopy, it('o1').credCopy], [id, same, undefined]);
  await up(L('o2', 'https://10.95.1.2', 'ci5a')); assert.equal(it('o2').username, 'ROOT');
  assert.deepEqual([await save(id, { username: 'svc', password: 'S5b' })].map((x) => [x.copiesStale, x.copiesOwn]), [[1, 1]]); assert.equal(it('o1').credCopy, undefined);
});

test('R71M-2 중앙 행 — 포트 · 스킴만 바뀐 주소도 새 접속처다: 공통 비밀번호를 복사하는 행은 묶음(본인 OTP) · 따로 바꾼 비밀번호는 잇지 않고 공통 계정 것으로 · 계정을 비우면 버림을 말한다', async () => {
  acc('ci5', 'S5'); await up(L('p1', 'https://10.94.1.1', 'ci5')); await up(L('p2', 'https://10.94.1.2', 'ci5'));
  let r = await up(L('p1', 'https://10.94.1.1:8443', 'ci5'), { apply: false }); assert.deepEqual([r.action, r.plan.binds], ['update', true], '포트');
  r = await up(L('p1', 'http://10.94.1.1', 'ci5'), { apply: false }); assert.deepEqual([r.action, r.plan.binds], ['update', true], '스킴');
  for (const h of ['https://10.94.1.1:443', '10.94.1.1', 'HTTPS://10.94.1.1/']) assert.equal((await up(L('p1', h, 'ci5'), { apply: false })).plan.binds, false, `표기만 다른 같은 접속처 ${h}`);
  assert.equal((await up(L('p1', 'https://10.94.1.1:8443', 'ci5'), { apply: false, owner: false })).plan.binds, false, '소유자 등급이 아니면 복사하지 않는다(저장 비밀번호는 저장이 버린다)');
  await rotate('p1', 'P-OWN'); r = await up(L('p1', 'https://10.94.1.1:8443', 'ci5')); assert.equal(r.plan.binds, true); assert.equal(codes(r).includes('idrac-cred-own'), false); assert.equal(it('p1').password, 'S5'); assert.equal(it('p1').host, 'https://10.94.1.1:8443');
  r = await up(L('p2', 'https://10.94.1.2:8443', '')); assert.ok(codes(r).includes('idrac-cred-dropped')); assert.ok(!it('p2').password);
  r = await up(L('p1', 'https://10.94.1.1:8443', 'ci5')); assert.deepEqual([r.action, r.plan.binds], ['unchanged', false]);
});

test('R71M-1 ⑦ 계정 저장 라우트 — 따로 바뀐 사본은 두고 수를 돌려준다 · 같은 비밀번호를 다시 넣으면 따로 바뀐 것까지 다시 복사', async () => {
  const id = acc('ci7', 'S7'); for (const i of [1, 2]) await up(L(`r${i}`, `https://10.96.1.${i}`, 'ci7')); await rotate('r1', 'R1-OWN');
  let r = await post({ id, password: 'S7b' }); assert.equal(r.s, 200, JSON.stringify(r.j)); assert.deepEqual([r.j.copiesStale, r.j.copiesOwn], [1, 1]); assert.equal(JSON.stringify(r.j).includes('S7b'), false);
  for (const i of [1, 2]) await up(L(`r${i}`, `https://10.96.1.${i}`, 'ci7')); assert.deepEqual(['r1', 'r2'].map((n) => it(n).password), ['R1-OWN', 'S7b']);
  r = await post({ id, password: 'S7b' }); assert.deepEqual([r.j.copiesStale, r.j.copiesOwn], [1, undefined]);
  await up(L('r1', 'https://10.96.1.1', 'ci7')); assert.equal(it('r1').password, 'S7b');
});

test('R71M-1 ⑧ 표지를 적지 못하면(등록부 쓰기 실패) 계정도 저장하지 않는다 — 까닭을 말한다', async () => {
  const id = acc('ci9', 'S9'); await up(L('z1', 'https://10.97.1.1', 'ci9')); IDR.markCredCopies({ clear: [it('z1').id] });
  const real = fs.renameSync; let r;
  fs.renameSync = (a, b) => { if (String(b).endsWith('idrac.json')) throw Object.assign(new Error('EACCES: x'), { code: 'EACCES' }); return real(a, b); };
  try { r = await post({ id, password: 'S9b' }); } finally { fs.renameSync = real; }
  assert.deepEqual([r.s, r.j.code, KS.accountById(id).password], [500, 'write-failed', 'S9']); assert.match(r.j.reason, /사본 표지를 적지 못했습니다\(EACCES\)\. 공통 계정은 저장하지 않았습니다/);
});

// 읽기 오류 뒤 30초 동안 다시 읽지 않는다(jsonFileRead) — 이 파일의 마지막 시험으로 둔다
test('R71M-1 ⑥ 등록부를 못 읽거나 표지를 못 적으면 계정을 바꾸지 않는다(이름만 고치는 저장은 된다 · 사본이 없는 계정도 된다)', async () => {
  const id = KS.listAccountsRaw().find((a) => a.name === 'ci7').id; const alone = acc('ci8', 'S8'); const f = path.join(tmp, 'idrac.json');
  const keep = fs.readFileSync(f); fs.rmSync(f); fs.mkdirSync(f);
  try {
    const w = await post({ id, password: 'S7x' }); assert.deepEqual([w.s, w.j.code, KS.accountById(id).password], [503, 'registry-unreadable', 'S7b']);
    assert.equal(REFS.markBeforeIdracSave(KS.accountById(id), { id, password: 'S7x' }).ok, false, '저장 직전에도');
    assert.equal((await post({ id, name: 'ci7n' })).s, 200); assert.equal((await post({ id, name: 'ci7m', password: '********', username: 'root' })).s, 200); assert.equal((await post({ id: alone, password: 'S8b' })).s, 200);
  } finally { fs.rmdirSync(f); fs.writeFileSync(f, keep, { mode: 0o600 }); }
});

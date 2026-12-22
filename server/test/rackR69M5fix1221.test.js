// 랙 실장도 — 2026-12-22 69회차: 메인이 커밋 전에 돌린 '적은 값은 반영된다 · 적지 않은 값은 그대로' 성질 시험이 찾은 것의 회귀(iDRAC 공통 계정은 비밀번호를 **복사**한다).
//   R69M-5(메인 재현 · 7b단계부터): 공통 iDRAC 계정의 비밀번호를 바꾸면 화면이 '같은 CSV 를 다시 적용해야 새 비밀번호가 들어갑니다' 라고 하는데, 분석이 계정**명**만 견줘 '변화 없음' 이라
//          영영 들어가지 않았다(계정명이 같은 다른 계정으로 바꿔도 같다). 사본 기록도 앞 계정에 남아 '쓰는 서버' 수가 줄지 않았다.
//   R69M-6(메인 재현 · 보안 · 7b단계부터): 사본 기록은 항목 id 뿐이라, 소유자 등급이 아닌 관리자가 그 iDRAC 항목의 주소를 손으로 바꾸고 같은 계정 이름으로 올리면 '묶음 아님' 으로 보아
//          공통 비밀번호를 승인 · 본인 OTP 없이 새 주소의 항목에 복사했다. 고침: 복사는 소유자 등급 행만 하고 실제로 복사가 일어나는 행은 늘 묶음(OTP) · 그 밖의 등급은 저장값 그대로.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr69m5-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live';
delete process.env.CENTRAL_URL;
const VAULT = await import(`${S}/security/secretVault.js`);
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`);
const EA = await import(`${S}/bmusage/onboard/edgeApply.js`);
const IDR = await import(`${S}/idrac/registry.js`);
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const D = await RUN.defaultOnboardDeps();
const KS = D.KS;
const acc = (name, password, o = {}) => { const r = KS.saveAccount({ name, kind: 'idrac', username: 'root', password, ...o }, { by: 't' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account.id; };
const ci1 = acc('ci1', 'SHARED-1'); const ci2 = acc('ci2', 'SHARED-2');
const copies = (id) => [...KS.accountById(id).copies].sort();
const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note';
const ctxOf = (owner) => RUN.buildOnboardCtx({ D, corps: [{ id: 'vcC', name: 'KR' }], isEdge: false, myCorps: [], edgeOf: () => null, rttOf: () => null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: owner }).ctx;
async function up(line, { owner = true } = {}) {
  const a = await RUN.analyzeUpload(Buffer.from(`${HDR}\r\n${line}\r\n`, 'utf8'), { ctx: ctxOf(owner) });
  const ap = RUN.applyOnboard(a.rows, { D, by: 'adm' }); assert.equal(ap.ok, true, JSON.stringify(ap));
  return a.rows[0];
}
const it = (n) => IDR.loadRegistry().find((x) => x.name === n);
const codes = (r) => r.warnings.map((w) => w.code);
const L = (n, i, cred, more = '') => `${n},KR,https://10.90.1.${i},${cred},T-${n},,,,,central${more}`;

test('R69M-5 ① 비밀번호를 바꾼 뒤 같은 CSV — 새 비밀번호가 들어가고 묶음(본인 OTP)이다 · 한 번 더 올리면 변화 없음', async () => {
  let r = await up(L('s1', 1, 'ci1')); assert.equal(r.action, 'new'); assert.equal(it('s1').password, 'SHARED-1');
  r = await up(L('s1', 1, 'ci1')); assert.deepEqual([r.action, r.plan.binds], ['unchanged', false], '사본이 지금 계정과 같으면 변화 없음');
  assert.equal(KS.saveAccount({ id: ci1, password: 'SHARED-1b' }, { by: 't' }).copiesStale, 1);
  r = await up(L('s1', 1, 'ci1')); assert.deepEqual([r.action, r.plan.binds, r.changes], ['update', true, ['idrac_cred']]); assert.equal(it('s1').password, 'SHARED-1b');
  r = await up(L('s1', 1, 'ci1')); assert.deepEqual([r.action, r.plan.binds, r.changes], ['unchanged', false, []]);
  // 2026-12-22 R71M-1 이 바꾼 규칙: 복사한 뒤 그 서버만 손으로 고친 비밀번호는 계정을 적어도 그대로(예전에는 계정의 것으로 덮었다 — 비밀번호 일괄 변경이 만든 값까지)
  assert.equal(IDR.importServers([{ id: it('s1').id, name: 's1', host: 'https://10.90.1.1', username: 'root', password: 'by-hand', vcenterId: 'vcC' }], 'merge').ok, true);
  r = await up(L('s1', 1, 'ci1')); assert.equal(r.action, 'unchanged'); assert.ok(codes(r).includes('idrac-cred-own')); assert.equal(it('s1').password, 'by-hand');
  // 계정을 비우면 저장값 그대로
  assert.equal(IDR.importServers([{ id: it('s1').id, name: 's1', host: 'https://10.90.1.1', username: 'root', password: 'by-hand', vcenterId: 'vcC' }], 'merge').ok, true);
  r = await up(L('s1', 1, '')); assert.equal(r.action, 'unchanged'); assert.equal(it('s1').password, 'by-hand');
});

test('R69M-5 ② 계정명이 같은 다른 계정으로 바꾸기 — 비밀번호 · 사본 기록이 옮겨 가고 앞 계정은 지울 수 있다 · 비밀번호까지 같은 계정이어도 기록은 옮긴다', async () => {
  await up(L('s2', 2, 'ci1')); assert.ok(copies(ci1).includes(it('s2').id));
  let r = await up(L('s2', 2, 'ci2')); assert.deepEqual([r.action, r.plan.binds, r.changes], ['update', true, ['idrac_cred']]);
  assert.equal(it('s2').password, 'SHARED-2'); assert.equal(copies(ci1).includes(it('s2').id), false, '앞 계정의 기록에서 뺀다'); assert.deepEqual(copies(ci2), [it('s2').id]);
  const ci3 = acc('ci3', 'SHARED-2');
  r = await up(L('s2', 2, 'ci3')); assert.deepEqual([r.action, r.changes], ['update', ['idrac_cred']]); assert.deepEqual([copies(ci2), copies(ci3)], [[], [it('s2').id]]);
  r = await up(L('s2', 2, 'ci3')); assert.equal(r.action, 'unchanged');
  // 계정명이 바뀐 계정(비밀번호 그대로)도 다시 복사된다
  assert.equal(KS.saveAccount({ id: ci3, username: 'adm', password: 'SHARED-2' }, { by: 't' }).ok, true);
  r = await up(L('s2', 2, 'ci3')); assert.deepEqual([r.action, r.plan.binds], ['update', true]); assert.equal(it('s2').username, 'adm');
  // 옛 판이 두 계정에 남긴 기록도 다음 적용이 정리한다
  const f = path.join(tmp, 'ssh-keys.json'); const j = JSON.parse(fs.readFileSync(f, 'utf8')); j.accounts.find((a) => a.id === ci1).copies.push(it('s2').id); fs.writeFileSync(f, JSON.stringify(j)); fs.utimesSync(f, new Date(), new Date(Date.now() + 5000)); KS._resetKeyStoreForTest();
  assert.ok(copies(ci1).includes(it('s2').id));
  assert.equal(KS.noteAccountCopies(ci3, [it('s2').id]).ok, true); assert.deepEqual([copies(ci1).includes(it('s2').id), copies(ci3)], [false, [it('s2').id]]);
});

test('R69M-4 ② 중앙 행 — 이름만 바꾼 행도 적용된다(iDRAC 만 · OS 는 M3 파일)', async () => {
  await up(L('s4', 4, 'ci1')); const id = it('s4').id;
  const r = await up('s4-new,KR,https://10.90.1.4,ci1,T-s4,,,,,central'); assert.deepEqual([r.action, r.changes], ['update', ['name']]); assert.equal(it('s4-new').id, id); assert.equal(it('s4'), undefined);
});

test('R69M-6 소유자 등급이 아닌 관리자 — 항목의 주소를 손으로 바꾼 뒤 같은 계정 이름으로 올려도 공통 비밀번호가 가지 않는다 · 저장값과 같은지도 말하지 않는다', async () => {
  await up(L('s3', 3, 'ci1')); assert.equal(it('s3').password, 'SHARED-1b');
  assert.equal(IDR.importServers([{ id: it('s3').id, name: 's3', host: 'https://10.66.6.6', username: 'zzz', vcenterId: 'vcC' }], 'merge').ok, true); assert.ok(!it('s3').password, '주소가 바뀌면 저장 비밀번호를 버린다');
  const evil = 's3,KR,https://10.66.6.6,ci1,T-s3,,,,,central';
  let r = await up(evil, { owner: false });
  assert.deepEqual([r.action, r.changes, r.plan.binds], ['unchanged', [], false]); assert.ok(codes(r).includes('idrac-cred-owner')); assert.ok(!it('s3').password); assert.equal(it('s3').username, 'zzz');
  r = await up(`${evil},,,`, { owner: false }); assert.ok(!it('s3').password);
  // 다른 칸을 함께 바꾸는 행도 — 그 칸만 바뀐다
  r = await up('s3,KR,https://10.66.6.6,ci1,T-s3b,,,,,central', { owner: false }); assert.deepEqual([r.action, r.changes], ['update', ['service_tag']]); assert.ok(!it('s3').password); assert.equal(it('s3').username, 'zzz'); assert.equal(it('s3').serviceTag, 'T-s3b');
  // 비밀번호를 맞혀 보는 길이 되지 않는다 — 맞는 값을 넣어 두었을 때와 틀린 값일 때의 응답이 같다
  const seen = [];
  for (const password of ['SHARED-1b', 'wrong']) {
    assert.equal(IDR.importServers([{ id: it('s3').id, name: 's3', host: 'https://10.66.6.6', username: 'root', password, vcenterId: 'vcC' }], 'merge').ok, true);
    const a = await RUN.analyzeUpload(Buffer.from(`${HDR}\r\ns3,KR,https://10.66.6.6,ci1,T-s3b,,,,,central\r\n`, 'utf8'), { ctx: ctxOf(false) });
    const x = a.rows[0]; seen.push(JSON.stringify([x.action, x.code, x.changes, codes(x), x.plan.binds, a.summary, a.sig.split('-')[0]]));
  }
  assert.equal(seen[0], seen[1]);
  // 다른 계정 이름 · 새 주소는 예전처럼 소유자만
  r = await up('s3,KR,https://10.66.6.6,ci2,T-s3b,,,,,central', { owner: false }); assert.equal(r.code, 'bind-owner-only');
  r = await up('s3,KR,https://10.66.6.7,ci1,T-s3b,,,,,central', { owner: false }); assert.equal(r.code, 'bind-owner-only');
  // 소유자가 올리면 묶음(본인 OTP) — 주소가 손으로 바뀐 것을 확인하고 승인한다(저장 비밀번호가 없는 항목 — 손으로 넣은 값이 있으면 그대로 두므로 복사가 없다 · R71M-1)
  assert.equal(IDR.importServers([{ id: it('s3').id, name: 's3', host: 'https://10.66.6.8', username: 'zzz', vcenterId: 'vcC' }], 'merge').ok, true);
  assert.equal(IDR.importServers([{ id: it('s3').id, name: 's3', host: 'https://10.66.6.6', username: 'zzz', vcenterId: 'vcC' }], 'merge').ok, true); assert.ok(!it('s3').password);
  const a = await RUN.analyzeUpload(Buffer.from(`${HDR}\r\n${evil.replace('T-s3', 'T-s3b')}\r\n`, 'utf8'), { ctx: ctxOf(true) });
  assert.deepEqual([a.rows[0].action, a.rows[0].plan.binds], ['update', true]); assert.ok(codes(a.rows[0]).includes('needs-owner'));
});

test('R69M-5 ③ 엣지 — 엣지의 공통 계정 비밀번호를 바꾼 뒤 배포가 다시 적용되면(승인된 행) 새 비밀번호가 들어간다 · 승인 없는 행은 저장값 그대로', async () => {
  const row = (o = {}) => ({ name: 'e1', corp: 'vcC', bindOk: true, serviceTag: 'T-e1', idracHost: 'https://10.91.1.1', idracCred: 'ci2', enabled: true, ...o });
  let n = 0; const apply = (rows) => { n += 1; return EA.applyEdgeDeployment(rows, { sig: String(n).padStart(32, '0'), D, corps: [{ id: 'vcC', name: 'KR' }], myCorps: ['vcC'] }); };
  let r = await apply([row()]); assert.deepEqual([r.applied, r.rejected], [1, 0]); assert.equal(it('e1').password, 'SHARED-2');
  assert.equal(KS.saveAccount({ id: ci2, password: 'SHARED-2b' }, { by: 't' }).ok, true);
  r = await apply([row({ note: 'x', bindOk: false })]); assert.equal(r.rejected, 0); assert.equal(it('e1').password, 'SHARED-2');
  r = await apply([row({ note: 'y' })]); assert.deepEqual([r.applied, r.rejected], [1, 0]); assert.equal(it('e1').password, 'SHARED-2b');
});

test('R69M-5 ④ OS 쪽 — 공통 계정 · 비밀번호 고정을 떼는 행(계정명은 같다)도 적용된다(예전에는 변화 없음) · 같은 행을 다시 올리면 변화 없음', async () => {
  const BM = await import(`${S}/bmstor/registry.js`);
  assert.equal(KS.saveAccount({ name: 'co1', kind: 'os', username: 'mon', password: 'OS-SHARED' }, { by: 't' }).ok, true);
  const at = () => BM.listBmServersRaw().find((x) => x.name === 'o1');
  const O = (cred, key = '') => `o1,KR,,,,10.92.1.1,,${cred},${key},central,/`;
  let r = await up(O('co1')); assert.equal(r.action, 'new'); assert.ok(at().credRef);
  r = await up(O('co1')); assert.equal(r.action, 'unchanged');
  r = await up(O('')); assert.deepEqual([r.action, r.changes], ['unchanged', []], '빈칸 — 공통 계정 그대로'); assert.ok(at().credRef);
  r = await up(O('co1', 'password')); assert.deepEqual([r.action, r.changes], ['update', ['os_key']]); assert.equal(at().osAuth, 'password');
  r = await up(O('co1')); assert.deepEqual([r.action, r.changes], ['update', ['os_key']]); assert.equal(at().osAuth || '', '', 'os_cred 만 적으면 비밀번호 고정을 푼다'); assert.ok(at().credRef);
  r = await up(O('개별:mon')); assert.deepEqual([r.action, r.changes, r.plan.binds], ['update', ['os_cred'], false]); assert.equal(at().credRef || '', ''); assert.equal(at().username, 'mon');
  r = await up(O('개별:mon')); assert.equal(r.action, 'unchanged');
  r = await up(O('')); assert.equal(r.action, 'unchanged', '빈칸은 그대로');
  // 서버 키를 떼는 행(os_cred 만)
  const F = await import('./_sshKeyFixtures.js'); assert.equal(KS.addKey({ name: 'k1', privateKey: F.ed25519Key().pem }, { by: 't' }).ok, true);
  r = await up(O('개별:mon', 'k1')); assert.equal(r.action, 'update'); assert.ok(at().keyRef);
  r = await up(O('개별:mon')); assert.deepEqual([r.action, r.changes], ['update', ['os_key']]); assert.equal(at().keyRef || '', '');
});

// 랙 실장도 — 2026-12-22 69회차 W 축 R69W-2 의 회귀(68회차 R68W-2 가 iDRAC 쪽만 고쳤다 — OS 쪽은 그대로 틀린 말을 했다).
//   R69W-2(W 재현 · 메인 재현 · 낮음): os_cred · os_key 가 빈 행이 OS 접속처(주소 · 포트)를 옮기면 분석은 '기존 OS 계정을 그대로 둡니다' 라고 했지만 등록부(applyServerInput)는
//          접속처 이동으로 저장 비밀번호 · 키 · 공통 계정 참조를 버렸다 — 적용 결과에도 수가 없었다. 고침: 분석이 등록부와 같은 판정으로 'os-cred-dropped' 를 말하고
//          적용 결과가 `osCredDropped` 를 싣는다(화면 문구 `bmOnboardText.applyResultText`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr69w2-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live';
delete process.env.CENTRAL_URL;
const VAULT = await import(`${S}/security/secretVault.js`);
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`);
const BM = await import(`${S}/bmstor/registry.js`);
const KS = await import(`${S}/bmusage/onboard/keyStore.js`);
const F = await import('./_sshKeyFixtures.js');
assert.equal(KS.addKey({ name: 'k1', privateKey: F.ed25519Key().pem }, { by: 'adm' }).ok, true);
assert.equal(KS.saveAccount({ name: 'ops', kind: 'os', username: 'mon', password: 'OPS-1' }).ok, true);
const HDR = 'name,corp,os_host,os_port,os_cred,os_key,collect_via,mounts';
async function analyze(lines) {
  const D = await RUN.defaultOnboardDeps();
  const ctx = RUN.buildOnboardCtx({ D, corps: [{ id: 'vcA', name: 'KR-SEL' }], isEdge: false, myCorps: [], edgeOf: () => null, rttOf: () => ({ rttMs: 40 }), canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }).ctx;
  const a = await RUN.analyzeUpload(Buffer.from(`${[HDR, ...lines].join('\r\n')}\r\n`, 'utf8'), { ctx });
  return { D, a, by: Object.fromEntries(a.rows.map((r) => [r.name, r])) };
}
const CRED = new Set(['os-cred-kept', 'os-cred-dropped', 'os-no-auth', 'os-password-later']);
const codes = (r) => (r.warnings || []).map((w) => w.code).filter((c) => CRED.has(c));
const raw = (n) => BM.listBmServersRaw().find((x) => x.name === n);
const add = (name, host, more = {}) => { const r = BM.saveBmServer({ name, host, username: 'mon', mounts: ['/'], vcenterId: 'vcA', bindApproved: true, ...more }); assert.equal(r.ok, true, JSON.stringify(r)); };

test('R69W-2 — 접속처가 바뀌는 OS 행은 "잇지 않는다" · 같은 접속처는 "그대로 둔다" · 분석이 말한 것과 적용이 한 것이 같다', async () => {
  add('p1', '10.80.0.1', { password: 'S-p1' }); add('p2', '10.80.0.2', { password: 'S-p2' }); add('p3', '10.80.0.3', { password: 'S-p3' });
  add('k1s', '10.80.0.4', { keyRef: KS.keyByName('k1').id }); add('c1s', '10.80.0.5', { credRef: KS.accountByName('os', 'ops').id });
  add('n1', '10.80.0.6'); add('p4', '10.80.0.7', { password: 'S-p4' }); add('p5', '10.80.0.8', { password: 'S-p5' }); add('p6', '10.80.0.9', { password: 'S-p6' });
  const { D, a, by } = await analyze([
    'p1,KR-SEL,10.80.1.1,,,,central,/',          // 주소 이동 — 비밀번호 버림
    'p2,KR-SEL,10.80.0.2,2222,,,central,/',      // 포트 이동 — 버림
    'p3,KR-SEL,10.80.0.3,,,,central,/;/data',    // 같은 접속처 — 그대로
    'k1s,KR-SEL,10.80.1.4,,,,central,/',         // 키 참조 버림
    'c1s,KR-SEL,10.80.1.5,,,,central,/',         // 공통 계정 참조 버림
    'n1,KR-SEL,10.80.1.6,,,,central,/',          // 저장된 인증이 없던 항목 — 버린 것이 없다
    'p4,KR-SEL,10.80.1.7,,ops,,central,/',       // 옮기며 공통 계정을 골랐다
    'p5,KR-SEL,10.80.0.8,,개별:mon,,central,/;/x',   // 같은 접속처에 계정명을 다시 적음 — 비밀번호는 남는다
    'p6,KR-SEL,10.80.1.9,,개별:mon,,central,/',   // 옮기며 계정명만 적음 — 비밀번호는 버린다('인증 수단이 없습니다' 가 이미 말한다)
  ]);
  for (const r of a.rows) assert.equal(r.action, 'update', `${r.name}: ${r.reason}`);
  assert.deepEqual(Object.fromEntries(a.rows.map((r) => [r.name, codes(r)])), {
    p1: ['os-cred-dropped'], p2: ['os-cred-dropped'], p3: ['os-cred-kept'], k1s: ['os-cred-dropped'], c1s: ['os-cred-dropped'], n1: ['os-cred-kept'], p4: [], p5: [], p6: ['os-no-auth'],
  });
  assert.match(by.p1.warnings.find((w) => w.code === 'os-cred-dropped').text, /잇지 않습니다/);
  const ap = RUN.applyOnboard(a.rows, { D, by: 'adm' });
  assert.equal(ap.ok, true, JSON.stringify(ap));
  assert.equal(ap.applied.osCredDropped, 5, 'p1 · p2 · k1s · c1s · p6');
  const auth = (n) => { const x = raw(n); return !!(x.password || x.keyRef || x.credRef); };
  assert.deepEqual(['p1', 'p2', 'p3', 'k1s', 'c1s', 'n1', 'p4', 'p5', 'p6'].filter(auth), ['p3', 'p4', 'p5']);
  assert.equal(raw('p3').password, 'S-p3'); assert.equal(raw('p5').password, 'S-p5');
});

test('R69W-2 — 버린 것이 없으면 결과에 칸이 없다 · 새 서버의 "인증 수단이 없습니다" 경고는 예전 그대로', async () => {
  add('q1', '10.81.0.1', { password: 'S-q1' });
  const { D, a, by } = await analyze(['q1,KR-SEL,10.81.0.1,,,,central,/;/d', 'q2,KR-SEL,10.81.0.2,,개별:mon,,central,/', 'q3,KR-SEL,10.81.0.3,,개별:mon,password,central,/']);
  assert.deepEqual([codes(by.q1), codes(by.q2), codes(by.q3)], [['os-cred-kept'], ['os-no-auth'], ['os-password-later']]);
  const ap = RUN.applyOnboard(a.rows, { D, by: 'adm' });
  assert.equal(ap.ok, true); assert.equal('osCredDropped' in ap.applied, false);
});

// 랙 실장도 — 2026-12-21 68회차(67회차 수정분 반증) W 축 수정의 회귀(서버 쪽 — 웹은 web/src/views/tools/rackR68Wfix1221.test.js).
//   R68W-2(W 재현 · 메인 재현 · 낮음 · 7b 온보딩 도입부터): iDRAC 주소를 바꾸는 온보딩 행(idrac_cred 빈칸)을 분석이 'idrac_cred 가 비어 기존 iDRAC 계정을 그대로 둡니다' 라고
//          말한 뒤, 적용(등록부 merge)이 접속처 이동으로 저장 비밀번호를 버렸다 — 결과(applied)에도 화면 안내에도 없었고 폴러는 '비밀번호 미저장' 으로 조용히 뺐다
//          (같은 서버에 ':443' 을 붙인 꼴 · 다른 이름 · http ↔ https 모두). 67회차 시험 R67W-2 주석 '(같은 서버 · 저장 비밀 그대로)' 는 확인하지 않던 말이었다.
//          고침: 분석은 등록부와 같은 판정(`idracInputIssue` 의 dropsSecret — normalize 의 droppedSecrets)으로 'idrac-cred-dropped' 경고를 내고,
//          적용 결과에 버린 수(`applied.idracCredDropped`)를 싣는다(화면 문구는 웹 `applyResultText`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr68w2-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live';
delete process.env.CENTRAL_URL;
const VAULT = await import(`${S}/security/secretVault.js`);
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const P = await import(`${S}/bmusage/onboard/importParse.js`);
const A = await import(`${S}/bmusage/onboard/importAnalyze.js`);
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`);
const IDR = await import(`${S}/idrac/registry.js`);

const SEED = [
  ['W1', 'https://10.108.231.156'], ['W2', 'https://idrac-w2.mgmt.example'], ['W3', 'https://idrac-w3.mgmt.example'],
  ['W4', 'https://idrac-w4.mgmt.example'], ['W5', 'https://idrac-w5.mgmt.example'], ['W6', 'https://idrac-w6.mgmt.example:8443'],
];
const corps = [{ id: 'vcA', name: 'KR-SEL', dc: '서울' }];
const HDR = 'name,corp,idrac_host,service_tag,collect_via';
async function analyze(lines) {
  const D = await RUN.defaultOnboardDeps();
  const ctx = RUN.buildOnboardCtx({ D, corps, isEdge: false, myCorps: [], edgeOf: () => null, rttOf: () => ({ rttMs: 40 }), canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }).ctx;
  const p = await P.parseOnboardFile(Buffer.from(`\ufeff${HDR}\r\n${lines.join('\r\n')}\r\n`, 'utf8'));
  return { D, an: await A.analyzeOnboardRows(p.rows, ctx) };
}
const codes = (r) => (r.warnings || []).map((w) => w.code);
const pw = (id) => IDR.loadRegistry().find((x) => x.id === id)?.password;

test('R68W-2 ① 분석 — 접속처가 바뀌는 행은 "비밀번호를 잇지 않는다" · 같은 접속처(겉모양만 다른 꼴 포함)는 예전처럼 "그대로 둔다"', async () => {
  assert.equal(IDR.importServers(SEED.map(([id, host]) => ({ id, name: id.toLowerCase(), host, username: 'root', password: `S-${id}`, serviceTag: id, vcenterId: 'vcA' }))).ok, true);
  for (const [id] of SEED) assert.ok(pw(id), `${id} 비밀 저장됨`);
  const { D, an } = await analyze([
    'w1,KR-SEL,https://10.108.231.156:443,W1,central',     // 포트를 붙인 같은 서버 — 등록부는 다른 접속처로 본다(비밀을 버린다)
    'w2,KR-SEL,https://idrac-w2b.mgmt.example,W2,central',  // 다른 이름
    'w3,KR-SEL,http://idrac-w3.mgmt.example,W3,central',    // https → http
    'w4,KR-SEL,IDRAC-W4.MGMT.EXAMPLE,W4,central',           // 스킴 없음 · 대문자 — 같은 접속처(저장 꼴 https://idrac-w4.mgmt.example)
    'w5,KR-SEL,https://idrac-w5.mgmt.example/,W5,central',  // 끝 빗금 — 같은 접속처
    'w6,KR-SEL,https://idrac-w6.mgmt.example:8443,W6,central',   // 그대로
  ]);
  const byName = Object.fromEntries(an.rows.map((r) => [r.name, r]));
  for (const n of ['w1', 'w2', 'w3']) {
    assert.equal(byName[n].action, 'update', n);
    assert.deepEqual(codes(byName[n]).filter((c) => c.startsWith('idrac-cred')), ['idrac-cred-dropped'], n);
    assert.match(byName[n].warnings.find((w) => w.code === 'idrac-cred-dropped').text, /저장된 iDRAC 비밀번호를 잇지 않습니다/);
  }
  for (const n of ['w4', 'w5', 'w6']) assert.deepEqual(codes(byName[n]).filter((c) => c.startsWith('idrac-cred')), ['idrac-cred-kept'], n);
  // ② 적용 — 결과가 버린 수를 말하고, 실제로 버린 것과 같다
  const ap = RUN.applyOnboard(an.rows, { D, by: 'adm' });
  assert.equal(ap.ok, true);
  assert.equal(ap.applied.idracCredDropped, 3);
  for (const id of ['W1', 'W2', 'W3']) assert.equal(pw(id), undefined, `${id} 비밀 버림`);
  for (const id of ['W4', 'W5', 'W6']) assert.ok(pw(id), `${id} 비밀 그대로`);
});

test('R68W-2 ③ 바뀌지 않은 행은 예전 경고 그대로 · 새 서버는 예전처럼 계정이 필요 · 버린 것이 없으면 결과에 칸이 없다 · 본문에 비밀번호가 있으면 버리지 않는다', async () => {
  assert.equal(IDR.importServers([{ id: 'W7', name: 'w7', host: 'https://idrac-w7.mgmt.example', username: 'root', password: 'S-W7', serviceTag: 'W7', vcenterId: 'vcA' }]).ok, true);
  const { D, an } = await analyze(['w7,KR-SEL,https://idrac-w7.mgmt.example,W7,central', 'w8,KR-SEL,https://idrac-w8.mgmt.example,W8,central']);
  const [r7, r8] = an.rows;
  assert.deepEqual(codes(r7).filter((c) => c.startsWith('idrac-cred')), ['idrac-cred-kept']);   // 바뀐 것이 없어 'unchanged'(경고는 예전 그대로)
  assert.equal(r7.action, 'unchanged');
  assert.equal(r8.action, 'reject');   // 새 서버인데 계정 없음(예전 그대로)
  assert.equal(r8.code, 'idrac-cred-required');
  const ap = RUN.applyOnboard(an.rows, { D, by: 'adm' });
  assert.equal(ap.ok, true);
  assert.equal('idracCredDropped' in (ap.applied || {}), false);
  assert.ok(pw('W7'));
  // 입력 검증은 버릴 때만 표시를 싣는다(예전 모양 그대로 — 65 · 66회차 시험이 deepEqual 로 본다)
  const ex = IDR.loadRegistry().find((x) => x.id === 'W7');
  assert.deepEqual(IDR.idracInputIssue({ id: 'W7', name: 'w7', host: 'https://idrac-w7.mgmt.example', username: 'root', serviceTag: 'W7', vcenterId: 'vcA' }, ex), { issue: null, host: 'https://idrac-w7.mgmt.example' });
  assert.deepEqual(IDR.idracInputIssue({ id: 'W7', name: 'w7', host: 'https://idrac-w7b.mgmt.example', username: 'root', serviceTag: 'W7', vcenterId: 'vcA' }, ex), { issue: null, host: 'https://idrac-w7b.mgmt.example', dropsSecret: true });
  // 본문에 비밀번호가 있으면 버리지 않는다(계정을 고른 행 — 적용이 계정 비밀번호를 싣는다)
  assert.deepEqual(IDR.idracInputIssue({ id: 'W7', name: 'w7', host: 'https://idrac-w7b.mgmt.example', username: 'svc', password: 'P', serviceTag: 'W7', vcenterId: 'vcA' }, ex), { issue: null, host: 'https://idrac-w7b.mgmt.example' });
});

test('R68W-2 ⑤ 공통 계정을 고른 행(적용이 계정 비밀번호를 싣는다) · 엣지 배포 행(엣지가 자기 등록부 · 계정 이름으로 등록)은 "잇지 않는다" 를 내지 않는다', async () => {
  const KS = await import(`${S}/bmusage/onboard/keyStore.js`);
  const acc = KS.saveAccount({ name: 'kr-idrac-w68', kind: 'idrac', corp: 'vcA', username: 'root', password: 'Idrac-Secret-w68' }, { by: 'adm' });
  assert.ok(acc.ok);
  assert.equal(IDR.importServers([{ id: 'W9', name: 'w9', host: 'https://idrac-w9.mgmt.example', username: 'root', password: 'S-W9', serviceTag: 'W9', vcenterId: 'vcA' },
    { id: 'W10', name: 'w10', host: 'https://idrac-w10.mgmt.example', username: 'root', password: 'S-W10', serviceTag: 'W10', vcenterId: 'vcA' }]).ok, true);
  const D = await RUN.defaultOnboardDeps();
  const ctxOf = (edge) => RUN.buildOnboardCtx({ D, corps, isEdge: false, myCorps: [], edgeOf: () => (edge ? { agent: 'edge-kr', online: true } : null), rttOf: () => ({ rttMs: 40 }), canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }).ctx;
  const H2 = 'name,corp,idrac_host,idrac_cred,service_tag,collect_via';
  const one = async (line, edge = false) => {
    const p = await P.parseOnboardFile(Buffer.from(`\ufeff${H2}\r\n${line}\r\n`, 'utf8'));
    return (await A.analyzeOnboardRows(p.rows, ctxOf(edge))).rows[0];
  };
  const r9 = await one('w9,KR-SEL,https://idrac-w9b.mgmt.example,kr-idrac-w68,W9,central');
  assert.notEqual(r9.action, 'reject', r9.reason);
  assert.equal(codes(r9).includes('idrac-cred-dropped'), false, '계정을 고른 행');
  const r9b = await one('w9,KR-SEL,https://idrac-w9b.mgmt.example,,W9,central');
  assert.equal(codes(r9b).includes('idrac-cred-dropped'), true, '같은 행에서 계정을 빼면 경고(대조)');
  // 69회차 R69W-1: 계정 칸이 빈 이동 행은 엣지가 거부하므로 이제 중앙이 먼저 거부한다(예전 단언은 '거부되지 않음' 이었다 — 그 행이 서버를 양쪽에서 잃게 했다)
  assert.equal((await one('w10,KR-SEL,https://idrac-w10b.mgmt.example,,W10,edge', true)).code, 'edge-move-cred');
  const r10 = await one('w10,KR-SEL,https://idrac-w10b.mgmt.example,kr-idrac-w68,W10,edge', true);
  assert.notEqual(r10.action, 'reject', r10.reason);
  assert.equal(r10.via, 'edge');
  assert.equal(codes(r10).includes('idrac-cred-dropped'), false, '엣지 배포 행');
});

test('R68W-2 ④ 배선 — 분석은 등록부 판정(dropsSecret)으로 · 계정 없는 행 · 엣지 아닌 행만 · 적용은 droppedSecrets 를 센다', () => {
  const an = stripComments(fs.readFileSync(new URL('../src/bmusage/onboard/importAnalyze.js', import.meta.url), 'utf8'));
  assert.match(an, /if \(r\.dropsSecret === true && !idracAcc && exIdr && where !== 'edge'\) \{/);
  assert.match(an, /const at = res\.warnings\.findIndex\(\(x\) => x\.code === 'idrac-cred-kept' \|\| x\.code === 'idrac-cred-owner'\);[^\n]*\n\s*const w = \{ code: 'idrac-cred-dropped', text: WARN\[[^\n]+\] \};\s*if \(at >= 0\) res\.warnings\[at\] = w; else res\.warnings\.push\(w\);/);
  const reg = stripComments(fs.readFileSync(new URL('../src/idrac/registry.js', import.meta.url), 'utf8'));
  assert.match(reg, /export function idracInputIssue\(body = \{\}, existing = null\) \{\s*const \[entry, err, dropped\] = normalize\(body, existing\);/);
  const run = stripComments(fs.readFileSync(new URL('../src/bmusage/onboard/onboardRun.js', import.meta.url), 'utf8'));
  assert.match(run, /const credDropped = \(r\.droppedSecrets \|\| \[\]\)\.filter\(\(d\) => Array\.isArray\(d\?\.keys\) && d\.keys\.includes\('password'\)\)\.length;\s*if \(credDropped\) applied\.idracCredDropped = credDropped;/);
});

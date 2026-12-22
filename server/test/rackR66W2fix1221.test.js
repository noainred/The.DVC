// 랙 실장도 66회차 R66W-2(낮음 · W 재현 · 메인 재현 — 65회차 R65S-1 이 만든 어긋남 · 빗금 셋 꼴은 온보딩 도입부터) 회귀.
//   온보딩 분석(`bmusage/onboard/importAnalyze.js`)의 iDRAC 주소 키는 '스킴://' 만 떼는 `hostKeyOf` 였다 — 'https:\\x' · 'Https:/x' · 'https:///x' 를
//   이미 등록된 'https://x' 와 다른 주소로 보아 '신규' 로 판정하고(파일 안 중복 dup-idrac 도 못 잡음), 65회차부터 등록(`canonIdracHost`)은 그 꼴들을 'https://x' 로
//   저장하므로 적용하면 같은 host 항목이 둘 생겼다(W 재현 — apply 후 등록부에 같은 host 두 항목).
//   고침: 주소 꼴 함수를 순수 모듈(`idrac/hostForm.js`)로 떼어 내고 분석의 iDRAC 키 자리(등록부 색인 · 파일 안 중복 · 기존 대조 · 묶음 판정)가 모두 `idracKeyOf`(= 그 꼴의 키)를 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'rackr66w2-'));
process.env.CONFIG_DIR = DIR; process.env.AUTH_ENABLED = 'true'; process.env.DATA_SOURCE = 'live'; process.env.SETTINGS_OWNERS = 'adm';
delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const VAULT = await import('../src/security/secretVault.js');
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const P = await import('../src/bmusage/onboard/importParse.js');
const A = await import('../src/bmusage/onboard/importAnalyze.js');
const RUN = await import('../src/bmusage/onboard/onboardRun.js');
const KS = await import('../src/bmusage/onboard/keyStore.js');
const IDR = await import('../src/idrac/registry.js');
const HF = await import('../src/idrac/hostForm.js');
const ED = await import('../src/bmusage/onboard/edgeDeploy.js');

const IACC = KS.saveAccount({ name: 'kr-idrac-ro', kind: 'idrac', corp: 'vcA', username: 'ro', password: 'Idrac-Secret-77' }, { by: 'adm' });
assert.ok(IACC.ok);
const corps = [{ id: 'vcA', name: 'KR-SEL', dc: '서울' }];
async function ctxOf({ edgeOf = () => null } = {}) {
  const D = await RUN.defaultOnboardDeps();
  return RUN.buildOnboardCtx({ D, corps, isEdge: false, myCorps: [], edgeOf, rttOf: () => ({ rttMs: 40 }), canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }).ctx;
}
const csv = (lines) => Buffer.from(`\ufeff${lines.join('\r\n')}\r\n`, 'utf8');
const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,collect_via';
const analyze = async (lines, opt) => { const r = await P.parseOnboardFile(csv([HDR, ...lines])); assert.equal(r.ok, true, r.reason); return A.analyzeOnboardRows(r.rows, await ctxOf(opt)); };
const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;   // CSV 따옴표 칸(탭 · 역빗금 그대로)
const brief = (row) => ({ action: row.action, code: row.code || null, idrac: row.idrac || null, warn: (row.warnings || []).map((w) => w.code || w).sort() });
// 등록이 'https://<이름>' 으로 저장하는 꼴들(65회차 표 · 66회차 탭) — 사람이 그렇게 적을 수 있는 꼴
const FORMS = (h) => [`https:\\\\${h}`, `Https:/${h}`, `https:///${h}`, `HTTPS://${h}/`, `https:\\${h}`, `HT\tTPS://${h}`, h];

test('R66W-2 ① 파일 안 중복 — 등록이 같은 host 로 저장하는 꼴이면 뒤 행은 dup-idrac(앞 행이 이긴다)', async () => {
  for (const [i, f] of FORMS('idrac-w66a.mgmt.example').entries()) {
    assert.equal(IDR.idracInputIssue({ id: 'z', name: 'n', host: f, username: 'u', password: 'p' }).host, 'https://idrac-w66a.mgmt.example', `등록 꼴 — ${JSON.stringify(f)}`);
    const a = await analyze([`w66a${i},KR-SEL,${cell(f)},kr-idrac-ro,W66A${i}AA,central`, `w66b${i},KR-SEL,https://idrac-w66a.mgmt.example,kr-idrac-ro,W66B${i}BB,central`]);
    assert.deepEqual(a.rows.map((x) => [x.action, x.code || null]), [['new', null], ['reject', 'dup-idrac']], `${JSON.stringify(f)} — 예전 판: 둘 다 new`);
  }
});

test('R66W-2 ② 이미 등록된 host — 꼴만 다른 행은 바른 꼴 행과 같은 판정(기존 항목 대조 · 묶음 판정 — 신규가 아님)', async () => {
  assert.equal(IDR.importServers([{ id: 'W66EEEE', name: 'w66e', host: 'https://idrac-w66e.mgmt.example', username: 'ro', password: 'x', serviceTag: 'W66EEEE', vcenterId: 'vcA' }]).ok, true);
  // 이름이 다르고 태그가 없는 행 — host 로만 기존 항목과 이어진다(태그까지 다르면 다른 서버로 거부 — 70회차 R70M-2)(예전 판: 꼴이 다르면 'new' 로 같은 host 둘째 항목)
  const want = brief((await analyze(['w66x,KR-SEL,https://idrac-w66e.mgmt.example,kr-idrac-ro,,central'])).rows[0]);
  assert.equal(want.action, 'update', JSON.stringify(want));
  for (const f of FORMS('idrac-w66e.mgmt.example')) {
    const got = brief((await analyze([`w66x,KR-SEL,${cell(f)},kr-idrac-ro,,central`])).rows[0]);
    assert.deepEqual(got, want, JSON.stringify(f));
  }
  // 같은 이름 · 태그 행(태그로 이어짐)도 꼴만 다르면 같은 판정 — 묶음 판정(주소가 바뀌었는가)이 꼴에 흔들리지 않는다
  const same = brief((await analyze(['w66e,KR-SEL,https://idrac-w66e.mgmt.example,kr-idrac-ro,W66EEEE,central'])).rows[0]);
  for (const f of FORMS('idrac-w66e.mgmt.example')) assert.deepEqual(brief((await analyze([`w66e,KR-SEL,${cell(f)},kr-idrac-ro,W66EEEE,central`])).rows[0]), same, JSON.stringify(f));
  // 다른 iDRAC(이름 · 태그 · 주소 모두 다름)은 여전히 신규
  assert.equal((await analyze(['w66y,KR-SEL,https://idrac-w66y.mgmt.example,kr-idrac-ro,W66YYYY,central'])).rows[0].action, 'new');
});

test('R66W-2 ③ 묶음 판정(본인 OTP) — 같은 공통 계정 사본이 있는 항목에 꼴만 다른 주소는 묶음이 아니다 · 옛 판이 깨진 꼴로 저장한 항목을 고치면 묶음이다(접속처가 바뀐다)', async () => {
  const needsOwner = async (line) => { const r = (await analyze([line])).rows[0]; return { action: r.action, owner: (r.warnings || []).map((w) => w.code || w).includes('needs-owner') }; };
  // 중앙 등록부 항목 + 그 계정의 비밀번호 사본 기록(적용이 남기는 것과 같다)
  assert.equal(IDR.importServers([{ id: 'W66BBBB', name: 'w66bind', host: 'https://idrac-w66bind.mgmt.example', username: 'ro', password: 'Idrac-Secret-77', serviceTag: 'W66BBBB', vcenterId: 'vcA' }]).ok, true);
  assert.equal(KS.noteAccountCopies(IACC.account.id, ['W66BBBB']).ok, true);
  assert.deepEqual(await needsOwner('w66bind,KR-SEL,https://idrac-w66bind.mgmt.example,kr-idrac-ro,W66BBBB,central'), { action: 'unchanged', owner: false }, '대조: 바른 꼴 · 같은 계정 → 묶음 아님');
  for (const f of FORMS('idrac-w66bind.mgmt.example')) {
    assert.deepEqual(await needsOwner(`w66bind,KR-SEL,${cell(f)},kr-idrac-ro,W66BBBB,central`), { action: 'unchanged', owner: false }, `${JSON.stringify(f)} — 예전 판: 주소가 바뀐 것으로 보아 본인 OTP`);
  }
  // 옛 판이 겹쳐 저장한 값(파일에 직접 — 지금 등록은 바른 꼴로 저장한다) — 지금 접속처는 'https' 라 바른 꼴로 고치는 쓰기는 접속처를 바꾼다
  assert.equal(IDR.importServers([{ id: 'W66LLLL', name: 'w66legacy', host: 'https://idrac-w66legacy.mgmt.example', username: 'ro', password: 'Idrac-Secret-77', serviceTag: 'W66LLLL', vcenterId: 'vcA' }]).ok, true);
  assert.equal(KS.noteAccountCopies(IACC.account.id, ['W66LLLL']).ok, true);
  const file = path.join(DIR, 'idrac.json'); const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const e of j.servers) if (e.id === 'W66LLLL') e.host = 'https://HTTPS://idrac-w66legacy.mgmt.example';
  fs.writeFileSync(file, JSON.stringify(j)); const tt = new Date(Date.now() + 5000); fs.utimesSync(file, tt, tt);
  assert.equal(IDR.loadRegistry().find((e) => e.id === 'W66LLLL')?.host, 'https://HTTPS://idrac-w66legacy.mgmt.example');
  const lg = await needsOwner('w66legacy,KR-SEL,https://idrac-w66legacy.mgmt.example,kr-idrac-ro,W66LLLL,central');
  assert.deepEqual(lg, { action: 'update', owner: true }, '옛 깨진 저장값을 고치면 접속처가 바뀐다 — 본인 OTP(지금 주소는 저장값의 키)');
  // 이름이 다른 행도 안쪽 이름으로 그 항목과 이어진다(새 항목을 하나 더 만들지 않는다)
  assert.equal((await analyze(['w66other,KR-SEL,https://idrac-w66legacy.mgmt.example,kr-idrac-ro,,central'])).rows[0].action, 'update');
});

test('R66W-2 ④ 엣지 배포 행 — 묶음은 배포 행의 원문끼리(같은 원문이면 묶음 아님 · 꼴만 달라도 묶음 — 엣지가 저장한 꼴은 엣지 판에 달렸다)', async () => {
  const EDGE = { edgeOf: (vc) => (vc === 'vcA' ? { agent: 'edge-w66', online: true } : null) };
  const raw = 'https:\\idrac-w66edge.mgmt.example';
  assert.equal(ED.applyEdgeChanges({ upserts: [{ agent: 'edge-w66', row: { name: 'w66edge', corp: 'vcA', serviceTag: 'W66GGGG', idracHost: raw, idracCred: 'kr-idrac-ro', enabled: true, bindOk: true } }] }, { by: 'adm' }).ok, true);   // 70회차: 승인된 행이어야 승인을 잇는다
  const owner = async (host) => { const r = (await analyze([`w66edge,KR-SEL,${cell(host)},kr-idrac-ro,W66GGGG,edge`], EDGE)).rows[0]; assert.equal(r.via, 'edge', JSON.stringify(r)); return (r.warnings || []).map((w) => w.code || w).includes('needs-owner'); };
  assert.equal(await owner(raw), false, '같은 원문 — 묶음 아님(예전과 같다)');
  assert.equal(await owner('https://idrac-w66edge.mgmt.example'), true, '꼴만 다른 원문 — 엄격한 쪽(옛 판 엣지는 원문을 깨진 꼴로 저장했을 수 있다)');
});

test('R66W-2 ⑤ 배선 — 주소 꼴 함수는 하나(순수 모듈) · 분석의 iDRAC 키 자리는 모두 idracKeyOf · OS 주소는 예전 키 그대로', () => {
  assert.equal(IDR.canonIdracHost, HF.canonIdracHost, '등록부는 같은 함수를 다시 내보낸다(사본 없음)');
  for (const k of ['QUERY_REASON', 'SCHEME_LIKE_REASON', 'SPACE_REASON', 'ORPHAN_MARK_REASON', 'READ_DIFF_REASON']) assert.equal(IDR[k], HF[k], k);
  const hf = stripComments(fs.readFileSync(new URL('../src/idrac/hostForm.js', import.meta.url), 'utf8'));
  assert.deepEqual([...hf.matchAll(/^import .* from '([^']+)';/gm)].map((m) => m[1]), ['../util/trimSlashes.js'], '순수 — 파일 · 설정을 읽는 모듈을 들이지 않는다');
  const reg = stripComments(fs.readFileSync(new URL('../src/idrac/registry.js', import.meta.url), 'utf8'));
  assert.doesNotMatch(reg, /function canonIdracCore|const HTTP_SCHEME|const SCHEME_LIKE/, '등록부에 사본이 없다');
  const an = stripComments(fs.readFileSync(new URL('../src/bmusage/onboard/importAnalyze.js', import.meta.url), 'utf8'));
  assert.match(an, /import \{ canonIdracForm, savedCarryKey, idracEndpointMoves \} from '\.\.\/\.\.\/idrac\/hostForm\.js';/);   // 67회차 R67L-1: 키는 꼴만(판정 없이)   // R66W-3: 저장값 쪽 키(savedCarryKey)도 같은 모듈
  assert.match(an, /const idracKeyOf = \(h\) => hostKeyOf\(canonIdracForm\(t\(h\)\.slice\(0, 2048\)\)\.host\);/);
  assert.equal((an.match(/hostKeyOf\((?:idracHost|exIdr\.host|exEdge\.idracHost)\)/g) || []).length, 0, 'iDRAC 주소를 hostKeyOf 로 바로 보는 곳은 없다(지금 저장값은 R66W-3 savedCarryKey 를 거친다 · 엣지 배포 행은 70회차부터 칸 글자 그대로)');
  const ri = stripComments(fs.readFileSync(new URL('../src/bmusage/onboard/rowIdentity.js', import.meta.url), 'utf8'));   // 72회차: 색인은 rowIdentity.js — 키 함수는 분석이 넘긴다(사본 없음)
  assert.match(ri, /push\(hostI, idracKeyOf\(e\.host\), e\)/); assert.match(an, /makeRowIdentity\(\{ idr, osr, elsewhere, isEdge: ctx\.isEdge === true, idracKeyOf, hostKeyOf,/); assert.doesNotMatch(ri, /const (?:idracKeyOf|hostKeyOf) =/);
  assert.match(an, /dupAddr\(seen\.idrac, idracHost \? idracKeyOf\(idracHost\) : '', 'dup-idrac'\)/);
  assert.match(an, /ik: t\(c\.idrac_host\) \? idracKeyOf\(c\.idrac_host\) : ''/);
  assert.match(an, /keys: \['idracHost', 'idracCred'\]/, '엣지 배포 행은 원문끼리(70회차 — edgeNeedsApproval)');
  assert.match(an, /\{ addr: hostKeyOf\(savedCarryKey\(exIdr\.host\)\), cred: lc\(idrCopyName\(exIdr\.id\)\) \}/, '지금 주소는 저장값의 키(R66W-3 — 접속처가 같으면 지금 꼴)');
  assert.match(an, /bindDecision\(ex, \{ addr: idracKeyOf\(idracHost\),/);
  assert.match(ri, /push\(hostO, `\$\{hostKeyOf\(e\.host\)\}:/, 'OS 등록부 색인은 예전 키(OS 주소는 iDRAC 꼴이 아니다)');
});

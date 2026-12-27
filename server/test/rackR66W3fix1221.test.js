// 랙 실장도 66회차 R66W-3(낮음 · W 추정 → 메인 A/B 재현 · 65회차 R65S-1 이 만든 어긋남) 회귀.
//   65회차는 iDRAC 주소의 **새 값** 만 지금 꼴(`canonIdracHost`)로 바꾸고 **저장값** 은 원문 그대로 비교했다 — 같은 비교가 세 곳에 있었다:
//   ① 연결 시험(`registry.js testServer`): 옛 판이 겹쳐 저장한 'https://HTTPS://x' 항목을 저장값 그대로 시험해도 '접속 주소나 계정이 저장값과 달라…'(거짓 문구) ·
//      주소 없이 시험하면 저장 비밀을 지금 꼴 x 로 보냈다(수집은 'https' 로 붙는다 — 64 판은 시험도 'https' 로 붙었다: A/B) ·
//      겉모양만 다른 옛 값(경로 역빗금 'https://x\redfish' — URL 이 같은 곳으로 읽는다)도 '주소가 다름'.
//   ② 등록 저장(`normalize`의 비밀 승계): 겉모양만 다른 옛 값을 무관한 갱신(법인 지정 등)으로 고치면 비밀번호를 버렸다.
//   ③ 온보딩 결속(`importAnalyze.js`): 같은 옛 값을 같은 주소로 다시 적어도 본인 OTP.
//   고침(구조 — 판정 하나): 저장값 쪽 키를 `idrac/hostForm.js savedCarryKey` 하나로 — 접속처(URL origin)가 지금 꼴과 같으면 지금 꼴(겉모양 차이는 이동 아님),
//   다르면 원문(늘 '이동' — 65 원칙: 옛 깨진 값의 접속처는 관리자가 다시 저장할 때만 바뀌고 비밀은 따라가지 않는다). 연결 시험은 접속처가 바뀌는 옛 값을 따로 사실대로 거절한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'rackr66w3-'));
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

const FILE = path.join(DIR, 'idrac.json');
let bump = 0;
// 옛 판이 저장한 값은 지금 등록이 만들지 않는다 — 파일에 직접 쓴다(mtime 을 밀어 캐시가 다시 읽게)
function putLegacyHosts(map) {
  const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  for (const e of j.servers) if (map[e.id] !== undefined) e.host = map[e.id];
  fs.writeFileSync(FILE, JSON.stringify(j)); const t = Date.now() / 1000 + 10 + (++bump); fs.utimesSync(FILE, t, t);
  for (const [id, h] of Object.entries(map)) assert.equal(IDR.loadRegistry().find((e) => e.id === id)?.host, h, id);
}
// 루프백 주소는 등록이 SSRF 가드로 거절한다 — 연결 시험 표(네트워크 없이 끝나게 루프백)는 파일에 직접 넣는다
function putEntries(list) {
  const j = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { servers: [] };
  j.servers.push(...list);
  fs.writeFileSync(FILE, JSON.stringify(j)); const t = Date.now() / 1000 + 10 + (++bump); fs.utimesSync(FILE, t, t);
  for (const e of list) assert.equal(IDR.loadRegistry().find((x) => x.id === e.id)?.host, e.host, e.id);
}
const reg = (id, host, extra = {}) => assert.equal(IDR.importServers([{ id, name: id.toLowerCase(), host, username: 'root', password: `pw-${id}`, serviceTag: id, vcenterId: 'vcA', ...extra }]).ok, true, id);
const LEG = IDR.LEGACY_HOST_REASON;
const MOVED = /접속 주소나 계정이 저장값과 달라/;
const SSRF = /^host 거부: 루프백/;   // 비밀 승계 판정을 지나 접속 직전 정적 가드까지 갔다(네트워크 없음)

test('R66W-3 ① 꼴 표 — 지금 꼴로 읽으면 접속처가 바뀌는 저장값만 savedHostMoves · 승계 키는 그때만 원문', () => {
  const T = [
    ['https://HTTPS://idrac-a.example', true],            // 65 전 대문자 스킴 CSV — 수집 이름 https
    ['https://Https:\\idrac-a.example', true],
    ['https://http:/idrac-a.example', true],               // 수집 이름 http
    ['https://\u200Bhttps://idrac-a.example', true],       // 66 S 꼴 — 수집 이름 https
    ['https://idrac-a.example\\redfish', false],            // 경로 역빗금 — URL 이 빗금으로 읽는다(같은 접속처)
    ['https://idr\tac-a.example', false],                  // 탭 — URL 이 지우고 읽는다
    ['https://IDRAC-A.example', false],
    ['https://idrac-a.example', false],
    ['https://[fd00::9]:8443', false],
    ['https://https//https:2443', true],                            // 이름은 같고('https') 포트가 바뀐다(접속처 = 스킴 + 이름 + 포트)
    ['https://idrac-p.example:1443//idrac-p.example:2443', false],  // 67회차 R67S-1: 권한부(이름 + 포트) 뒤의 빈 마디는 떼지 않는다 — 수집과 같은 접속처
    ['https://idrac-a.example\u00A0', false],                       // 저장 때처럼 다듬는다(String.trim — URL 은 NBSP 를 다듬지 않는다)
    ['http://10.0.0.9', false],
    ['', false],
  ];
  for (const [h, moves] of T) {
    assert.equal(HF.savedHostMoves(h), moves, JSON.stringify(h));
    assert.equal(HF.savedCarryKey(h), moves ? h : HF.canonIdracHost(h.trim()).host, JSON.stringify(h));
  }
  assert.equal(HF.savedCarryKey('https://idrac-a.example\\redfish'), 'https://idrac-a.example/redfish');
  assert.equal(IDR.LEGACY_HOST_REASON.includes('옛 판'), true);
});

test('R66W-3 ② 연결 시험(저장 비밀) — 접속처가 바뀌는 옛 값은 사실대로 거절 · 겉모양만 다른 옛 값은 같은 주소 · 바뀐 주소 · 계정은 예전처럼', async () => {
  const E = (id, host) => ({ id, name: id.toLowerCase(), host, username: 'root', password: `pw-${id}`, serviceTag: `${id}TAG`, vcenterId: 'vcA' });
  putEntries([E('LG1', 'https://HTTPS://127.0.0.3'), E('LG2', 'https://127.0.0.1\\redfish'), E('OK3', 'https://127.0.0.2'), E('LG5', 'https://127.0.0.5?x'), E('LG6', 'https://127.0.0.6:1443//127.0.0.6:2443')]);
  const T = async (body) => (await IDR.testServer(body)).reason;
  // 옛 판이 겹쳐 저장한 값 — 저장값 그대로 · 주소 없이 · 사람이 적은 이름 모두 '옛 꼴'(예전: 거짓 '주소 다름' · 주소 없이는 저장 비밀을 127.0.0.3 으로)
  assert.equal(await T({ id: 'LG1', host: 'https://HTTPS://127.0.0.3', username: 'root' }), LEG);
  assert.equal(await T({ id: 'LG1' }), LEG);
  assert.equal(await T({ id: 'LG6' }), IDR.EMPTY_PART_REASON, '67회차 R67S-1: 권한부 뒤 빈 마디는 접속처가 바뀌지 않는다 — 꼴 사유(사실)로 거절(66 판: 거짓 \'옛 판이 겹쳐 저장\')');
  assert.equal(await T({ id: 'LG1', host: 'https://127.0.0.3', username: 'root' }), LEG);
  assert.match(await T({ id: 'LG1', host: 'https://127.0.0.3', username: 'root', password: 'typed' }), SSRF, '비밀번호를 새로 주면 저장 비밀과 무관 — 지금 꼴로 시험');
  // 겉모양만 다른 옛 값 — 같은 주소(예전: '주소 다름')
  assert.match(await T({ id: 'LG2', host: 'https://127.0.0.1\\redfish', username: 'root' }), SSRF);
  assert.match(await T({ id: 'LG2', host: 'https://127.0.0.1/redfish', username: 'root' }), SSRF);
  assert.match(await T({ id: 'LG2' }), SSRF);
  assert.match(await T({ id: 'LG2', host: 'https://127.0.0.9/redfish', username: 'root' }), MOVED);
  assert.match(await T({ id: 'LG2', host: 'https://127.0.0.1/redfish', username: 'admin' }), MOVED);
  // 지금 꼴로 저장된 값 — 예전과 같다
  assert.match(await T({ id: 'OK3', host: 'https://127.0.0.2', username: 'root' }), SSRF);
  assert.match(await T({ id: 'OK3', host: 'HTTPS://127.0.0.2/', username: 'root' }), SSRF);
  assert.match(await T({ id: 'OK3', host: 'https://127.0.0.9', username: 'root' }), MOVED);
  // 질의가 든 옛 값(65 전 저장) — 접속처는 같고 꼴 사유로 거절(사실인 사유)
  assert.equal(await T({ id: 'LG5', host: 'https://127.0.0.5?x', username: 'root' }), IDR.QUERY_REASON);
});

test('R66W-3 ③ 등록 저장의 비밀 승계 — 겉모양만 다른 옛 값의 무관한 갱신은 비밀번호를 지킨다 · 접속처가 바뀌는 옛 값은 예전처럼 버린다', () => {
  reg('UP2', 'https://idrac-up2.mgmt.example'); reg('UP1', 'https://idrac-up1.mgmt.example');
  putLegacyHosts({ UP2: 'https://idrac-up2.mgmt.example\\redfish', UP1: 'https://HTTPS://idrac-up1.mgmt.example' });
  const r2 = IDR.updateServer('UP2', { vcenterId: 'vcB' });
  assert.equal(r2.ok, true, r2.reason); assert.deepEqual(r2.droppedSecrets, [], '예전: 경로 역빗금이 빗금으로 바뀐 것을 접속처 이동으로 보아 비밀번호를 버렸다');
  const e2 = IDR.loadRegistry().find((e) => e.id === 'UP2');
  assert.equal(e2.host, 'https://idrac-up2.mgmt.example/redfish'); assert.equal(e2.password, 'pw-UP2'); assert.equal(e2.vcenterId, 'vcB');
  const r1 = IDR.updateServer('UP1', { vcenterId: 'vcB' });
  assert.equal(r1.ok, true, r1.reason); assert.deepEqual(r1.droppedSecrets, ['password'], '접속처가 https → idrac-up1 로 바뀐다 — 비밀번호를 따라 보내지 않는다(65 원칙)');
  const e1 = IDR.loadRegistry().find((e) => e.id === 'UP1');
  assert.equal(e1.host, 'https://idrac-up1.mgmt.example'); assert.ok(!e1.password);
  // 다른 곳으로 옮기면 예전처럼 버린다
  reg('UP3', 'https://idrac-up3.mgmt.example');
  assert.deepEqual(IDR.updateServer('UP3', { host: 'https://idrac-other.mgmt.example' }).droppedSecrets, ['password']);
});

test('R66W-3 ④ 온보딩 결속(본인 OTP) — 겉모양만 다른 옛 값을 같은 주소로 다시 적으면 묶음 아님 · 접속처가 바뀌는 옛 값은 묶음', async () => {
  const IACC = KS.saveAccount({ name: 'kr-idrac-w3', kind: 'idrac', corp: 'vcA', username: 'root', password: 'Idrac-Secret-w3' }, { by: 'adm' });
  assert.ok(IACC.ok);
  const corps = [{ id: 'vcA', name: 'KR-SEL', dc: '서울' }];
  const ctxNow = async () => { const D = await RUN.defaultOnboardDeps(); return RUN.buildOnboardCtx({ D, corps, isEdge: false, myCorps: [], edgeOf: () => null, rttOf: () => ({ rttMs: 40 }), canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }).ctx; };   // 등록부를 그때 읽는다
  const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,collect_via';
  const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const row = async (line) => {
    const p = await P.parseOnboardFile(Buffer.from(`\ufeff${HDR}\r\n${line}\r\n`, 'utf8')); assert.equal(p.ok, true, p.reason);
    const r = (await A.analyzeOnboardRows(p.rows, await ctxNow())).rows[0];
    return { action: r.action, owner: (r.warnings || []).map((w) => w.code || w).includes('needs-owner') };
  };
  reg('OB2', 'https://idrac-ob2.mgmt.example/redfish', { username: 'root', password: 'Idrac-Secret-w3' });
  reg('OB1', 'https://idrac-ob1.mgmt.example', { username: 'root', password: 'Idrac-Secret-w3' });
  assert.equal(KS.noteAccountCopies(IACC.account.id, ['OB2', 'OB1']).ok, true);
  putLegacyHosts({ OB2: 'https://idrac-ob2.mgmt.example\\redfish', OB1: 'https://HTTPS://idrac-ob1.mgmt.example' });
  // 겉모양만 다른 옛 값 — 같은 주소(어느 꼴로 적어도) · 같은 계정 → 묶음 아님(예전: 원문 키 'idrac-ob2…\redfish' 와 달라 본인 OTP)
  for (const h of ['https://idrac-ob2.mgmt.example/redfish', 'https://idrac-ob2.mgmt.example\\redfish', 'Https:/idrac-ob2.mgmt.example/redfish']) {
    assert.deepEqual(await row(`ob2,KR-SEL,${cell(h)},kr-idrac-w3,OB2,central`), { action: 'update', owner: false }, h);
  }
  // 접속처가 바뀌는 옛 값을 바른 꼴로 — 묶음(R66W-2 ③ 과 같다)
  assert.deepEqual(await row('ob1,KR-SEL,https://idrac-ob1.mgmt.example,kr-idrac-w3,OB1,central'), { action: 'update', owner: true });
});

test('R66W-3 ⑤ 배선 — 저장값 쪽 키는 savedCarryKey 하나(등록 저장 · 연결 시험 · 온보딩) · 원문 저장값으로 비교하는 곳 없음', () => {
  const reg = stripComments(fs.readFileSync(new URL('../src/idrac/registry.js', import.meta.url), 'utf8'));
  assert.match(reg, /import \{ canonIdracHost, judgeIdracHost, canonIdracForm, savedCarryKey, savedHostMoves, spotOf, NAME_LONG_REASON \} from '\.\/hostForm\.js';/);
  assert.match(reg, /accessMoved\(\{ \.\.\.existing, host: savedCarryKey\(existing\.host\) \}, \{ host, username \}/);
  assert.match(reg, /if \(saved && savedHostMoves\(saved\.host\)\) return \{ ok: false, reason: LEGACY_HOST_REASON \};\s*if \(saved && accessMoved\(\{ \.\.\.saved, host: savedCarryKey\(saved\.host\) \}/);
  assert.match(reg, /accessMoved\(\{ host: savedCarryKey\(prev\.host\) \}, \{ host: next\.host \}/);   // 74회차 — 접속처가 바뀌면 저장해 둔 인벤토리를 버린다(staleInventory)
  assert.equal((reg.match(/accessMoved\(/g) || []).length, 3, '승계 판정 두 곳 + 인벤토리 버리기 한 곳뿐');
  assert.doesNotMatch(reg, /accessMoved\((?:existing|saved),/, '저장값 원문으로 비교하지 않는다');
  const an = stripComments(fs.readFileSync(new URL('../src/bmusage/onboard/importAnalyze.js', import.meta.url), 'utf8'));
  assert.match(an, /\{ addr: hostKeyOf\(savedCarryKey\(exIdr\.host\)\), cred: lc\(idrCopyName\(exIdr\.id\)\) \}/);
});

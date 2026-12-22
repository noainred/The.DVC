// 랙 실장도 — 2026-12-21 67회차(66회차 수정분 반증) W 축 시험 공백의 회귀.
//   R67W-1(W 재현 · 66회차 시험 공백): 66회차 ⑥(주소 안 공백 글자 거절)의 `\p{White_Space}` 를 JS `\s` 로 바꿔도 66 시험이 통과했다 — 둘의 차이 U+0085(NEL)를
//          고정 표 · 결정 대조가 넣지 않았다(무작위 풀에만 있어 seed 66 · 4,000회에서 걸리지 않음). 변이 판은 'ssh/<U+0085>/idrac…' 을 받아 수집이 'ssh' 로 붙는다.
//          고침: White_Space 전 글자(탭 · 줄바꿈은 ①이 지운다)를 빗금 사이 · 경로 가운데에 끼워 SPACE_REASON 을 대조한다(목록은 유니코드 속성으로 만든다).
//   R67W-2(W 추정 → 메인 변이 재현 · 66회차 전부터의 시험 공백): 온보딩 분석의 iDRAC 주소 키(`hostKeyOf`)가 포트를 떼는 것을 지워도 온보딩 시험 7파일 · 랙 시험이
//          모두 통과했다 — 변이 판은 'idrac-x:443' 행을 등록된 'https://idrac-x' 와 다른 주소로 보아 '신규'(같은 장비가 두 항목). 고침: 기본 포트 행이 같은 서버의 갱신인지 대조한다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'rackr67w-'));
process.env.CONFIG_DIR = DIR; process.env.AUTH_ENABLED = 'true'; process.env.DATA_SOURCE = 'live'; process.env.SETTINGS_OWNERS = 'adm';
delete process.env.CENTRAL_URL;
after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const VAULT = await import('../src/security/secretVault.js');
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const P = await import('../src/bmusage/onboard/importParse.js');
const A = await import('../src/bmusage/onboard/importAnalyze.js');
const RUN = await import('../src/bmusage/onboard/onboardRun.js');
const KS = await import('../src/bmusage/onboard/keyStore.js');
const IDR = await import('../src/idrac/registry.js');
const HF = await import('../src/idrac/hostForm.js');

test('R67W-1 ⑥ 공백 글자 전부(유니코드 White_Space — 탭 · 줄바꿈 제외) — 빗금 사이 · 경로 가운데 어디든 SPACE_REASON · U+0085 고정', () => {
  const WS = [];
  for (let cp = 0; cp <= 0xFFFF; cp++) { const c = String.fromCodePoint(cp); if (/\p{White_Space}/u.test(c) && !'\t\n\r'.includes(c)) WS.push(c); }
  assert.ok(WS.includes('\u0085') && WS.includes('\u2028') && WS.includes('\u3000') && WS.length >= 22, `White_Space ${WS.length}자`);
  for (const c of WS) {
    const tag = `U+${c.codePointAt(0).toString(16).padStart(4, '0')}`;
    assert.equal(HF.canonIdracHost(`ssh/${c}/idrac-w67.example`).issue, HF.SPACE_REASON, `빗금 사이 ${tag}`);
    assert.equal(HF.canonIdracHost(`https://idrac-w67.example/a${c}b`).issue, HF.SPACE_REASON, `경로 가운데 ${tag}`);
    assert.equal(IDR.idracInputIssue({ id: 'w', name: 'n', host: `ssh/${c}/idrac-w67.example`, username: 'u', password: 'p' }).issue, HF.SPACE_REASON, `등록 입력 ${tag}`);
  }
  // JS \s 에만 있는 U+FEFF 는 기본 무시 글자 — ⑤ 두 읽기 대조가 거절한다(공백 사유가 아니어도 거절)
  assert.equal(HF.canonIdracHost('ssh/\uFEFF/idrac-w67.example').issue, HF.READ_DIFF_REASON);
});

test('R67W-2 온보딩 주소 키 — 기본 포트(:443) · 대소문자만 다른 행은 등록된 같은 서버의 갱신(신규 아님 · 묶음 아님)', async () => {
  const IACC = KS.saveAccount({ name: 'kr-idrac-w67', kind: 'idrac', corp: 'vcA', username: 'root', password: 'Idrac-Secret-w67' }, { by: 'adm' });
  assert.ok(IACC.ok);
  assert.equal(IDR.importServers([{ id: 'OP1', name: 'op1', host: 'https://idrac-op1.mgmt.example', username: 'root', password: 'Idrac-Secret-w67', serviceTag: 'OP1', vcenterId: 'vcA' }]).ok, true);
  assert.equal(KS.noteAccountCopies(IACC.account.id, ['OP1']).ok, true);
  const corps = [{ id: 'vcA', name: 'KR-SEL', dc: '서울' }];
  const ctxNow = async () => { const D = await RUN.defaultOnboardDeps(); return RUN.buildOnboardCtx({ D, corps, isEdge: false, myCorps: [], edgeOf: () => null, rttOf: () => ({ rttMs: 40 }), canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }).ctx; };
  const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,collect_via';
  const row = async (h) => {
    const p = await P.parseOnboardFile(Buffer.from(`\ufeff${HDR}\r\nop1,KR-SEL,${h},kr-idrac-w67,OP1,central\r\n`, 'utf8')); assert.equal(p.ok, true, p.reason);
    const r = (await A.analyzeOnboardRows(p.rows, await ctxNow())).rows[0];
    return { action: r.action, owner: (r.warnings || []).map((w) => w.code || w).includes('needs-owner') };
  };
  for (const h of ['idrac-op1.mgmt.example:443', 'https://IDRAC-OP1.mgmt.example:443', 'https://idrac-op1.mgmt.example:443/']) {
    assert.deepEqual(await row(h), { action: 'update', owner: false }, h);   // 주소 글자만 다르다(같은 서버 · 공통 계정을 고른 행이라 계정 비밀번호를 싣는다 — 68회차 정정: 계정 없는 행은 ':443' 만 달라도 저장 비밀번호를 잇지 않는다 · rackR68W2fix1221)
  }
  assert.deepEqual(await row('https://idrac-op1.mgmt.example'), { action: 'unchanged', owner: false });
});

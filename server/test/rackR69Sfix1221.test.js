// 랙 실장도 — 2026-12-21 69회차(68회차 수정분 반증) S 축 관찰 · 메인 재현의 회귀.
//   R69S-1(S 관찰 1 · 메인 재현 · 낮음 · 화면 문구는 68회차 R68W-2 가 만든 것 — 공용 판정의 거짓 보고는 v2.503 `dropCarriedSecrets` 부터):
//          비밀번호 없이 저장된 iDRAC 항목(normalize 가 password: '' 로 채운다)이 접속처를 옮기면 `dropCarriedSecrets` 가 빈 값을 지우면서 ['password'] 를 돌려줘,
//          온보딩 분석이 '저장된 iDRAC 비밀번호를 잇지 않습니다' · 적용 결과가 'n대는 저장된 iDRAC 비밀번호를 잇지 않았습니다' · 단건 저장이 '비밀번호를 다시 입력하세요' 라고
//          **없는 비밀을** 말했다. 고침은 공용 판정 하나(`util/secretCarry.js`) — 빈 값('' · null)은 지우되 '버렸다' 목록에 넣지 않는다(iDRAC 스캔 대역 · bmstor 는 이미 그렇게 했다).
//   69 정정(S 관찰 3): `idracHostStages` 머리말의 '마지막 꼴(= canonIdracHost(raw).host)' 은 사실이 아니었다 — 끝 빗금 앞의 숨은 글자 · 공백은 단계 꼴에 남는다
//          (판정 꼴은 `tailTrimmed` 로 지운다). 가림 재료는 눈(cleanTag)이 같은 이름으로 읽어 같다 — 주석을 고치고 재료가 같음을 여기서 고정한다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr69s-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; process.env.RACK_DB = path.join(tmp, 'rack.db');
delete process.env.CENTRAL_URL;
const SC = await import(`${S}/util/secretCarry.js`);
const IDR = await import(`${S}/idrac/registry.js`);
const HF = await import(`${S}/idrac/hostForm.js`);
const P = await import(`${S}/bmusage/onboard/importParse.js`);
const A = await import(`${S}/bmusage/onboard/importAnalyze.js`);
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`);
const MAT = await import(`${S}/rack/material.js`);

const corps = [{ id: 'vcA', name: 'KR-SEL', dc: '서울' }];
const HDR = 'name,corp,idrac_host,service_tag,collect_via';
async function analyze(lines) {
  const D = await RUN.defaultOnboardDeps();
  const ctx = RUN.buildOnboardCtx({ D, corps, isEdge: false, myCorps: [], edgeOf: () => null, rttOf: () => ({ rttMs: 40 }), canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }).ctx;
  const p = await P.parseOnboardFile(Buffer.from(`\ufeff${HDR}\r\n${lines.join('\r\n')}\r\n`, 'utf8'));
  return { D, an: await A.analyzeOnboardRows(p.rows, ctx) };
}
const codes = (r) => (r.warnings || []).map((w) => w.code);
const saved = (id) => IDR.loadRegistry().find((x) => x.id === id);

test('R69S-1 ① 공용 판정 — 빈 값(\'\' · null)은 지우되 "버렸다" 고 말하지 않는다 · 비밀이 있던 키 · 봉인 꼴(객체)은 예전처럼 · 섞인 목록은 있던 것만', () => {
  for (const v of ['', null]) {
    const t = { password: v, host: 'b' };
    assert.deepEqual(SC.dropCarriedSecrets(t, {}, ['password']), [], JSON.stringify(v));
    assert.equal('password' in t, false, `${JSON.stringify(v)} — 키는 지운다(예전과 같은 모양)`);
  }
  const t1 = { password: 'old', host: 'b' };
  assert.deepEqual(SC.dropCarriedSecrets(t1, {}, ['password']), ['password']);
  assert.equal('password' in t1, false);
  const t2 = { password: { sealed: 'v1:abc' } };
  assert.deepEqual(SC.dropCarriedSecrets(t2, {}, ['password']), ['password'], '봉인 꼴도 비밀이다');
  const t3 = { password: '', privateKey: 'k', token: 'tk' };
  assert.deepEqual(SC.dropCarriedSecrets(t3, { token: 'new' }, ['password', 'privateKey', 'token']), ['privateKey']);
  assert.deepEqual(Object.keys(t3), ['token']);
  assert.equal(t3.token, 'tk', '요청이 새로 준 비밀은 그대로(값은 호출부가 넣는다)');
  // 없는 키는 예전처럼 건너뛴다
  assert.deepEqual(SC.dropCarriedSecrets({ host: 'b' }, {}, ['password']), []);
});

test('R69S-1 ② iDRAC 등록부 — 비밀번호 없는 항목의 이동: 입력 검증에 표시 없음 · 병합 가져오기 · 단건 수정이 버림을 말하지 않는다(있던 항목은 예전처럼)', () => {
  assert.equal(IDR.importServers([
    { id: 'N1', name: 'n1', host: 'https://idrac-n1.mgmt.example', username: 'root', serviceTag: 'N1', vcenterId: 'vcA' },
    { id: 'N2', name: 'n2', host: 'https://idrac-n2.mgmt.example', username: 'root', serviceTag: 'N2', vcenterId: 'vcA' },
    { id: 'P1', name: 'p1', host: 'https://idrac-p1.mgmt.example', username: 'root', password: 'S-P1', serviceTag: 'P1', vcenterId: 'vcA' },
    { id: 'P2', name: 'p2', host: 'https://idrac-p2.mgmt.example', username: 'root', password: 'S-P2', serviceTag: 'P2', vcenterId: 'vcA' },
  ]).ok, true);
  assert.equal(saved('N1').password, '', '비밀번호 없이 저장된 꼴(빈 값)');
  assert.ok(saved('P1').password);
  assert.deepEqual(IDR.idracInputIssue({ id: 'N1', name: 'n1', host: 'https://idrac-n1b.mgmt.example', username: 'root' }, saved('N1')), { issue: null, host: 'https://idrac-n1b.mgmt.example' });
  assert.deepEqual(IDR.idracInputIssue({ id: 'P1', name: 'p1', host: 'https://idrac-p1b.mgmt.example', username: 'root' }, saved('P1')), { issue: null, host: 'https://idrac-p1b.mgmt.example', dropsSecret: true });
  const m = IDR.importServers([{ id: 'N1', name: 'n1', host: 'https://idrac-n1b.mgmt.example' }, { id: 'P1', name: 'p1', host: 'https://idrac-p1b.mgmt.example' }], 'merge');
  assert.equal(m.ok, true);
  assert.deepEqual(m.droppedSecrets, [{ id: 'P1', keys: ['password'] }], '버린 것은 있던 비밀 하나');
  assert.equal(saved('N1').host, 'https://idrac-n1b.mgmt.example');
  assert.equal(saved('P1').password, undefined);
  const u1 = IDR.updateServer('N2', { host: 'https://idrac-n2b.mgmt.example' });
  assert.equal(u1.ok, true);
  assert.deepEqual(u1.droppedSecrets, []);
  assert.equal(u1.server.hasPassword, false);
  const u2 = IDR.updateServer('P2', { host: 'https://idrac-p2b.mgmt.example' });
  assert.deepEqual(u2.droppedSecrets, ['password']);
});

test('R69S-1 ③ 온보딩 — 비밀번호 없는 항목을 옮기는 행은 "잇지 않습니다" 를 내지 않고 적용 결과에 버린 수가 없다 · 있던 항목(대조)은 예전처럼', async () => {
  assert.equal(IDR.importServers([
    { id: 'N3', name: 'n3', host: 'https://idrac-n3.mgmt.example', username: 'root', serviceTag: 'N3', vcenterId: 'vcA' },
    { id: 'P3', name: 'p3', host: 'https://idrac-p3.mgmt.example', username: 'root', password: 'S-P3', serviceTag: 'P3', vcenterId: 'vcA' },
  ]).ok, true);
  const { D, an } = await analyze(['n3,KR-SEL,https://idrac-n3b.mgmt.example,N3,central', 'p3,KR-SEL,https://idrac-p3b.mgmt.example,P3,central']);
  const [r3, q3] = an.rows;
  assert.equal(r3.action, 'update', r3.reason);
  assert.deepEqual(codes(r3).filter((c) => c.startsWith('idrac-cred')), ['idrac-cred-kept']);
  assert.deepEqual(codes(q3).filter((c) => c.startsWith('idrac-cred')), ['idrac-cred-dropped']);
  const ap = RUN.applyOnboard(an.rows, { D, by: 'adm' });
  assert.equal(ap.ok, true);
  assert.equal(ap.applied.idracCredDropped, 1, '있던 비밀 하나만 센다');
  assert.equal(saved('N3').host, 'https://idrac-n3b.mgmt.example');
  assert.equal(saved('P3').password, undefined);
});

test('69 정정 — 단계 마지막 꼴은 판정 꼴과 끝의 숨은 글자 · 공백이 다를 수 있다(머리말이 그렇게 말한다) · 가림 재료는 같은 이름을 싣는다', () => {
  const cases = [
    ['https://HTTPS://idrac-kr99.mgmt.example\ufeff/', 'https://idrac-kr99.mgmt.example'],
    ['https://HTTPS://idrac-kr99.mgmt.example \u00a0/', 'https://idrac-kr99.mgmt.example'],
    ['https://HTTPS://idrac-kr99.mgmt.example\u200b/', null],   // ZWSP 는 trimEnd 가 지우지 않는다 — 판정 꼴에도 남는다(재료만 본다)
  ];
  for (let [raw, want] of cases) {
    const st = HF.idracHostStages(raw);
    if (want) {
      assert.equal(HF.canonIdracForm(raw).host, want, JSON.stringify(raw));
      assert.notEqual(st[st.length - 1], want, `${JSON.stringify(raw)} — 단계 마지막 꼴은 끝 글자가 남는다(머리말이 말하는 대로)`);
    }
    const hs = MAT._hostsOfServerForTest({ id: 'x', name: 'n', host: raw });
    want = 'https://idrac-kr99.mgmt.example';
    assert.ok(hs.includes(want), `${JSON.stringify(raw)} 재료 ${JSON.stringify(hs)}`);
  }
  const src = fs.readFileSync(new URL('../src/idrac/hostForm.js', import.meta.url), 'utf8');
  assert.equal(src.includes('마지막 꼴(= `canonIdracHost(raw).host`)은 늘 싣고'), false, '틀린 머리말이 돌아오지 않는다');
  assert.match(src, /69 정정/);
});

test('R69S-1 ④ 배선 — 공용 판정은 지운 뒤 비밀이 있던 키만 돌려준다 · 등록부 · 분석 · 적용은 그 목록을 그대로 쓴다', () => {
  const sc = stripComments(fs.readFileSync(new URL('../src/util/secretCarry.js', import.meta.url), 'utf8'));
  assert.match(sc, /if \(target\[k\] === undefined\) continue;\s*const had = target\[k\] !== '' && target\[k\] !== null;\s*delete target\[k\];\s*if \(had\) dropped\.push\(k\);/);
  const reg = stripComments(fs.readFileSync(new URL('../src/idrac/registry.js', import.meta.url), 'utf8'));
  assert.match(reg, /\? dropCarriedSecrets\(entry, body, \['password'\]\) : \[\];/);
  // 분석 문맥: 화면 · 분석 사본은 비밀 없이 · 입력 판정만 같은 id 의 저장 항목으로(둘 다 같은 한 번의 읽기에서)
  const run = stripComments(fs.readFileSync(new URL('../src/bmusage/onboard/onboardRun.js', import.meta.url), 'utf8'));
  assert.match(run, /const idrRaw = D\.IDR\.loadRegistry\(\);\s*const idrSavedById = new Map\(idrRaw\.map\(\(x\) => \[String\(x\.id\), x\]\)\);/);
  assert.match(run, /idracRegistry: idrRaw\.map\(\(\{ password, \.\.\.rest \}\) => \{ void password; return rest; \}\),/);
  assert.match(run, /idracIssue: \(body, ex\) => D\.IDR\.idracInputIssue\(body, ex \? \(idrSavedById\.get\(String\(ex\.id\)\) \|\| ex\) : ex\),/);
});

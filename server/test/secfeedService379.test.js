/**
 * test/secfeedService379.test.js — v3.79 포탈(중앙)의 보안 자료 꾸러미 받기 · 가져오기 · 앞 판으로 · 보류 · 상태(점검 A1 · A3 · A4 반영).
 *
 *  ① 신뢰 키가 없으면 네트워크로 나가지 않는다
 *  ② 받기 — 포인터 → manifest(본체 전에 서명 · 크기 · 해시 대조) → 본체 → 적용 · 같은 판이면 받지 않음 · 같은 판 다른 내용 거부
 *  ③ 낮은 판은 자동으로 받지 않는다 · 메모리가 없어도 상태 파일의 판이 기준 · 같은 판 다시 받기(수리)는 앞 판을 지우지 않는다
 *  ④ 앞 판으로 → 지금 판 보류 → 다시 적용하지 않음 · 더 높은 판은 받음 · 보류 풀기
 *  ⑤ 파일로 가져오기 — 같은 검증 · 낮은 판 · 보류 판은 확인 · 낮은 판을 확인하면 그때까지의 판 보류 · 그 뒤 '앞 판으로' 도 확인(A3-10)
 *  ⑥ 변조 · 포인터 거짓 · 상한 초과 — 적용하지 않음(포인터가 서명과 다르면 본체를 받지도 않음)
 *  ⑦ 동시에 하나 · 엣지(중앙 주소만 있어도)는 받지 않음(A3-12)
 *  ⑧ 상태 파일 손상 → 자동 적용 멈춤(관리자 확인 뒤 풀림) · 읽기 오류 → 바꾸지 않음(503)
 *  ⑨ 자료 보기 · 설정(rev · 범위 · 주소 판정 · 유도 주소도 판정 A4-02 · 못 읽음 · 손상이면 주기 확인 끔 A3-14)
 *  ⑩ 상태 파일 정규화 — 모르는 값 · 겹친 보류 · 상한은 낮은 판부터(A3-08)
 *  ⑪ 확정 지점 하나(A3-02 ~ A3-07) — 상태 쓰기 실패면 아무것도 바뀌지 않음 · 고아 폴더 정리 · 상태 없음 + 판 폴더 → 멈춤 · 손으로 고친 보류 다시 읽기
 *  ⑫ 미래 판 · 오래된 꾸러미(A1-01 · A1-06) — 미래 판 거부 · 서명 14일 넘은 꾸러미는 자동으로 받지 않음(가져오기 + 확인) · 수리는 됨
 *  ⑬ 서비스 점검용 짧은 상태(health CENTRAL_ONLY_SPEC) · 오류 응답에 경로 원문이 없다(A4-03) · 복원이 보류를 되돌리지 않는다(A3-01)
 *  ⑭ ~ ⑰ 반증 1 ~ 4회차 회귀(보관 기준 · 기동 때 올린 판 · 손상 보관 기준 보존 실패 · 보류 판을 기동 때 올리지 않음)
 */
import './_isolateConfig.js';
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../src/config.js';
import { buildSecfeedTrust, _setSecfeedTrustForTest } from '../src/secfeed/trust.js';
import { bodyName, manifestName, pointerName, sha256Of, buildPointer } from '../src/secfeed/bundleDoc.js';
import * as SVC from '../src/secfeed/service.js';
import * as STORE from '../src/secfeed/store.js';
import * as SET from '../src/secfeed/settings.js';
import { _setOssecSyncForTest } from '../src/secfeed/ossecSync.js';
import { reconcileForApply } from '../src/backup/stagedRestore.js';
import { pollerCheck } from '../src/health/services.js';
import { mkKey, keysDoc, releaseFiles, fakeFetcher, signFor, gzOf, sampleDoc, kev, AT } from './_secfeedFixtures.js';

const BASE = 'https://dl.example.com/secfeed-bundle';
process.env.SECFEED_BASE_URL = BASE;
const K = mkKey();
const TRUST = buildSecfeedTrust(keysDoc(K.entry), keysDoc());
const PKG = fs.mkdtempSync(path.join(os.tmpdir(), 'secfeed379svc-'));
const SFDIR = path.join(PKG, 'secfeed');
STORE._setSecfeedDirForTest(SFDIR);
_setOssecSyncForTest({ mode: () => ({ mode: 'off', reason: 'off' }), call: async () => { throw new Error('보안 서비스에 닿으면 안 된다'); } });
after(() => { try { fs.rmSync(PKG, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } _setSecfeedTrustForTest(null); });
const STATE = path.join(config.configDir, 'secfeed-state.json');
const DAY = 86_400_000;
// 서비스 판정에 주입하는 고정 시각(순수 판정 주입 — docs/rules/common.md '고정 시각이어도 된다'). 표본의 서명 시각(AT)보다 하루 뒤.
const NOW = Date.parse(AT) + DAY;
let FF;
const V1 = '1.20261201.1'; const V2 = '1.20261202.2'; const V3 = '1.20261203.3';

function reset({ trust = TRUST } = {}) {
  SVC._resetSecfeedServiceForTest(); STORE._resetSecfeedStoreForTest();
  fs.rmSync(SFDIR, { recursive: true, force: true });
  fs.rmSync(STATE, { recursive: true, force: true });
  for (const n of fs.readdirSync(config.configDir)) if (n.startsWith('secfeed-state.json.corrupt')) fs.rmSync(path.join(config.configDir, n), { force: true });
  _setSecfeedTrustForTest(trust);
  FF = fakeFetcher(BASE);
  SVC._setSecfeedServiceForTest({ fetch: FF.fn, now: () => NOW });
}
beforeEach(() => reset());
const ov = () => SVC.secfeedOverview();
const curDir = () => STORE.readState().state.current?.dir;
/** 상태 파일 쓰기만 실패시킨다(다른 rename 은 그대로) — 디스크 부족 흉내. */
function failStateWrites(on) {
  if (!on) { if (fs.renameSync.__orig) fs.renameSync = fs.renameSync.__orig; return; }
  const orig = fs.renameSync;
  // 실제 fs 오류처럼 경로를 담는다 — 응답 · 기록에 원문이 새는지 가를 수 있게
  const f = (a, b) => { if (String(b) === STATE) throw Object.assign(new Error(`ENOSPC: no space left on device, rename '${a}' -> '${b}'`), { code: 'ENOSPC' }); return orig(a, b); };
  f.__orig = orig;
  fs.renameSync = f;
}

test('① 신뢰 키가 없으면 네트워크로 나가지 않는다 · 키 목록 오류면 받지 않는다', async () => {
  reset({ trust: buildSecfeedTrust(keysDoc(), keysDoc()) });
  FF.publish(releaseFiles(V1, K));
  const r = await SVC.checkNow({ trigger: 'manual', by: 'own' });
  assert.equal(r.ok, false); assert.equal(r.code, 'no-trust');
  assert.equal(FF.calls.length, 0, '아무 주소도 부르지 않았다');
  reset({ trust: buildSecfeedTrust(keysDoc(K.entry), keysDoc(K.entry)) });
  assert.equal((await SVC.checkNow({ trigger: 'manual' })).code, 'trust-error');
  assert.equal(FF.calls.length, 0);
  // 호스트 업그레이드 키 파일에 꾸러미 키가 들어가 있으면(오조작) 겹침 — fatal · 호스트 회수는 꾸러미 키에도(점검 A1-03)
  const viaHost = buildSecfeedTrust(keysDoc(K.entry), keysDoc(), keysDoc(K.entry));
  assert.equal(viaHost.fatal, true); assert.deepEqual(viaHost.overlap, [K.keyId]);
  const hostRevoke = buildSecfeedTrust(keysDoc(K.entry), keysDoc(), { ...keysDoc(), revoked: [K.keyId] });
  assert.equal(hostRevoke.fatal, false); assert.equal(hostRevoke.activeCount, 0, '호스트 회수 — 현장 긴급 회수');
  assert.equal(buildSecfeedTrust(keysDoc(K.entry), keysDoc(), { format: 'x', keys: 'no' }).fatal, true, '호스트 파일 형식 오류 — 겹침을 확인하지 못함');
});

test('② 받기 — 적용 · 같은 판이면 받지 않음 · 같은 판 다른 내용 거부', async () => {
  FF.publish(releaseFiles(V1, K));
  const r = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(r.ok, true, r.reason); assert.equal(r.code, 'applied'); assert.equal(r.version, V1);
  assert.deepEqual(FF.calls, [`${BASE}/${pointerName()}`, `${BASE}/${manifestName(V1)}`, `${BASE}/${bodyName(V1)}`]);
  const st = ov();
  assert.equal(st.current.version, V1); assert.equal(st.current.how, 'fetch'); assert.equal(st.current.by, 'auto');
  assert.equal(st.current.counts.kev, 2); assert.equal(st.lastCheck.code, 'applied'); assert.equal(st.current.signedAt, AT);
  assert.ok(fs.existsSync(path.join(SFDIR, curDir(), bodyName(V1))));
  assert.deepEqual(STORE.listSlotDirs().map((d) => d.version), [V1], '판 폴더 하나');
  // 같은 판 — 포인터만 읽고 끝
  FF.calls.length = 0;
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'up-to-date');
  assert.equal(FF.calls.length, 1);
  // 같은 판 번호인데 내용이 다름
  FF.publish(releaseFiles(V1, K, { kev: [kev(5)] }));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'conflict');
  assert.equal(ov().current.counts.kev, 2, '지금 판 그대로');
});

test('③ 낮은 판은 자동으로 받지 않는다 · 메모리가 없어도 상태 파일의 판이 기준 · 수리는 앞 판을 지우지 않는다', async () => {
  FF.publish(releaseFiles(V1, K)); assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'applied');
  FF.publish(releaseFiles(V2, K)); assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'applied');
  FF.files.clear(); FF.publish(releaseFiles(V1, K));
  const r = await SVC.checkNow({ trigger: 'manual' });
  assert.equal(r.code, 'older'); assert.equal(ov().current.version, V2);
  // 보관한 판이 검증되지 않아 메모리가 비어도(본체 바꿔치기) 상태 파일의 판보다 낮은 판은 받지 않는다
  const bp = path.join(SFDIR, curDir(), bodyName(V2));
  const t = fs.readFileSync(bp); t[30] ^= 1; fs.writeFileSync(bp, t);
  SVC._resetSecfeedServiceForTest(); SVC._setSecfeedServiceForTest({ fetch: FF.fn, now: () => NOW });
  const lc = await SVC.loadCurrent();
  assert.equal(lc.ok, false); assert.equal(ov().current, null); assert.match(ov().loadError, /검증되지 않습니다/);
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'older');
  // 같은 판(올바른 내용)은 다시 받아 고친다 — 앞 판(V1)은 그대로(점검 A3-05: 예전에는 깨진 지금 판이 앞 판 자리로 내려갔다)
  FF.files.clear(); FF.publish(releaseFiles(V2, K));
  const fix = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(fix.code, 'repaired', fix.reason); assert.equal(ov().current.version, V2); assert.equal(ov().previous.version, V1);
  const rb = await SVC.rollbackBundle({ by: 'own' });
  assert.equal(rb.ok, true, `수리 뒤 앞 판으로가 된다 — ${rb.reason}`); assert.equal(rb.version, V1);
  // 폴더를 잃은 경우(패키지 폴더가 바뀜)도 기준은 상태 파일 — 낮은 판을 받지 않고, 같은 판은 다시 받는다
  reset();
  FF.publish(releaseFiles(V2, K)); await SVC.checkNow({ trigger: 'auto' });
  fs.rmSync(SFDIR, { recursive: true, force: true });
  SVC._resetSecfeedServiceForTest(); SVC._setSecfeedServiceForTest({ fetch: FF.fn, now: () => NOW });
  await SVC.loadCurrent();
  assert.match(ov().loadError, /폴더.*없습니다/);
  FF.files.clear(); FF.publish(releaseFiles(V1, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'older', '점검 A3-03 — 메모리가 비어도 상태 파일의 판이 기준');
});

test('④ 앞 판으로 → 보류 → 다시 적용하지 않음 · 더 높은 판은 받음 · 보류 풀기', async () => {
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  FF.publish(releaseFiles(V2, K)); await SVC.checkNow({ trigger: 'auto' });
  let st = ov();
  assert.equal(st.current.version, V2); assert.equal(st.previous.version, V1);
  const rb = await SVC.rollbackBundle({ by: 'own' });
  assert.equal(rb.ok, true, rb.reason); assert.equal(rb.version, V1); assert.equal(rb.held, V2);
  st = ov();
  assert.equal(st.current.version, V1); assert.equal(st.current.how, 'rollback'); assert.deepEqual(st.held.map((h) => h.version), [V2]); assert.equal(st.previous, null);
  assert.deepEqual(STORE.listSlotDirs().map((d) => d.version), [V1], '가리키지 않는 판 폴더는 정리한다');
  // 포인터는 아직 V2 — 다시 적용하지 않는다(§9 S-02)
  const again = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(again.code, 'held'); assert.equal(ov().current.version, V1);
  assert.equal(FF.calls.filter((u) => u.endsWith(bodyName(V2))).length, 1, '보류한 판의 본체는 다시 받지 않았다');
  // 앞 판이 없으면
  assert.equal((await SVC.rollbackBundle({})).code, 'no-previous');
  // 더 높은 판은 받는다
  FF.publish(releaseFiles(V3, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'applied');
  assert.equal(ov().current.version, V3);
  // 보류 풀기
  assert.equal(SVC.releaseHold({ version: '1.20261209.9' }).code, 'not-held');
  assert.equal(SVC.releaseHold({ version: V2, by: 'own' }).ok, true);
  assert.deepEqual(ov().held, []);
});

test('⑤ 파일로 가져오기 — 같은 검증 · 낮은 판 · 보류 판은 확인 · 내린 판은 보류 · 그 뒤 앞 판으로도 확인', async () => {
  const r1 = releaseFiles(V1, K); const r2 = releaseFiles(V2, K);
  assert.equal((await SVC.importBundle({ body: r2.body, manifestText: r2.manifest, by: 'own' })).version, V2);
  assert.equal(ov().current.how, 'import');
  assert.equal((await SVC.importBundle({ body: r2.body, manifestText: r2.manifest })).code, 'already');
  // 낮은 판 — 확인 없이는 409 · 확인하면 적용하고 지금 판(V2)을 보류
  const low = await SVC.importBundle({ body: r1.body, manifestText: r1.manifest });
  assert.equal(low.status, 409); assert.equal(low.code, 'older'); assert.equal(low.needConfirm, true);
  const lowOk = await SVC.importBundle({ body: r1.body, manifestText: r1.manifest, confirm: true, by: 'own' });
  assert.equal(lowOk.ok, true); assert.equal(lowOk.held, V2);
  assert.deepEqual(ov().held.map((h) => h.version), [V2]);
  // 앞 판(V2)은 보류한 더 높은 판 — '앞 판으로' 가 확인 없이 되살리지 않는다(점검 A3-10)
  const rbNo = await SVC.rollbackBundle({ by: 'own' });
  assert.equal(rbNo.status, 409); assert.equal(rbNo.needConfirm, true); assert.equal(ov().current.version, V1);
  // 다음 자동 확인이 V2 로 되돌리지 않는다
  FF.publish(r2);
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'held');
  // 보류한 판을 가져오려면 확인 — 확인하면 보류가 풀린다
  const h = await SVC.importBundle({ body: r2.body, manifestText: r2.manifest });
  assert.equal(h.code, 'held'); assert.equal(h.needConfirm, true);
  assert.equal((await SVC.importBundle({ body: r2.body, manifestText: r2.manifest, confirm: true })).ok, true);
  assert.deepEqual(ov().held, []);
  // 검증 실패(다른 키) · 본체 없음 · manifest 없음
  const other = mkKey();
  const bad = await SVC.importBundle({ body: r1.body, manifestText: signFor(V1, r1.body, other) });
  assert.equal(bad.status, 422);
  assert.equal((await SVC.importBundle({ body: Buffer.alloc(0), manifestText: r1.manifest })).status, 400);
  assert.equal((await SVC.importBundle({ body: r1.body, manifestText: '' })).status, 400);
  // 정규형이 아닌 판(앞자리 0)으로 서명한 것은 판 형식부터 거부(보류 판정이 표기로 갈리지 않게 — 점검 A1-05)
  const odd = gzOf(sampleDoc('1.20261202.02'));
  assert.equal((await SVC.importBundle({ body: odd, manifestText: signFor('1.20261202.02', odd, K) })).ok, false);
});

test('⑥ 변조 · 포인터 거짓 · 상한 초과 — 적용하지 않는다', async () => {
  const r = releaseFiles(V1, K);
  FF.publish(r);
  // 본체 바꿔치기(포인터 · manifest 는 원본)
  const t = Buffer.from(r.body); t[40] ^= 1; FF.files.set(bodyName(V1), t);
  const a = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(a.ok, false); assert.equal(ov().current, null);
  assert.deepEqual(STORE.listSlotDirs(), [], '검증 전에는 판 폴더도 쓰지 않는다');
  // 포인터가 서명과 다른 해시를 말하면 본체를 받지도 않는다
  reset(); FF.publish(r);
  const lying = { ...r.pointer, body: { ...r.pointer.body, sha256: 'a'.repeat(64) } };
  FF.files.set(pointerName(), Buffer.from(JSON.stringify(lying)));
  const b = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(b.code, 'sha-mismatch');
  assert.equal(FF.calls.some((u) => u.endsWith(bodyName(V1))), false, '본체를 받지 않았다');
  // 본체가 포인터의 크기보다 크면 읽다가 끊는다
  reset(); FF.publish(r); FF.files.set(bodyName(V1), Buffer.concat([r.body, Buffer.alloc(10)]));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'too-big');
  // 포인터가 상한보다 크면
  reset(); FF.publish(r); FF.files.set(pointerName(), Buffer.alloc(9000, 0x20));
  const big = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(big.code, 'pointer'); assert.equal(big.reasonCode, 'too-big');
  // 포인터 형식 · 다른 형식 판
  reset(); FF.publish(r); FF.files.set(pointerName(), Buffer.from(JSON.stringify({ ...r.pointer, version: '2.20261201.1' })));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'pointer');
  // 받기 예외의 원문(주소 · 경로)을 싣지 않는다 — 코드만(점검 A4-02)
  reset(); SVC._setSecfeedServiceForTest({ fetch: async () => { throw Object.assign(new TypeError('Request cannot be constructed from a URL that includes credentials: https://svc:S3cr3t@m/x'), { code: undefined }); }, now: () => NOW });
  const ex = await SVC.checkNow({ trigger: 'manual' });
  assert.equal(ex.code, 'fetch'); assert.equal(ex.reason.includes('S3cr3t'), false, ex.reason); assert.equal(JSON.stringify(ov()).includes('S3cr3t'), false);
});

test('⑦ 동시에 하나 · 엣지(중앙 주소만 있어도)는 받지 않는다', async () => {
  FF.publish(releaseFiles(V1, K));
  const [a, b] = await Promise.all([SVC.checkNow({ trigger: 'manual' }), SVC.checkNow({ trigger: 'manual' })]);
  assert.deepEqual([a.code, b.code].sort(), ['applied', 'busy']);
  const r2 = releaseFiles(V2, K);
  const [c, d] = await Promise.all([SVC.importBundle({ body: r2.body, manifestText: r2.manifest }), SVC.rollbackBundle({})]);
  assert.ok([c.code, d.code].includes('busy'));
  const save = { ...config.agent };
  // 토큰이 아직 없어도(실행 중에 적용될 수 있다) 중앙 주소가 있으면 엣지 — bareos · edgelog 와 같은 판정(점검 A3-12)
  config.agent.centralUrl = 'https://central.example'; config.agent.centralToken = '';
  try {
    assert.equal((await SVC.checkNow({ trigger: 'manual' })).code, 'edge');
    assert.equal((await SVC.importBundle({ body: r2.body, manifestText: r2.manifest })).code, 'edge');
    assert.equal((await SVC.rollbackBundle({})).code, 'edge');
    assert.equal(ov().role, 'edge');
    assert.equal(SVC.secfeedStatus().enabled, false);
  } finally { config.agent.centralUrl = save.centralUrl; config.agent.centralToken = save.centralToken; }
});

test('⑧ 상태 파일 손상 → 자동 적용 멈춤 · 손 확인 뒤 풀림 · 읽기 오류 → 바꾸지 않음', async () => {
  fs.writeFileSync(STATE, '{ broken');
  STORE._resetSecfeedStoreForTest();
  FF.publish(releaseFiles(V1, K));
  const a = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(a.code, 'auto-blocked'); assert.equal(FF.calls.length, 0);
  assert.ok(fs.readdirSync(config.configDir).some((n) => n.startsWith('secfeed-state.json.corrupt')), '손상본 보존');
  assert.equal(ov().autoBlock.code, 'state-corrupt');
  const m = await SVC.checkNow({ trigger: 'manual', by: 'own' });
  assert.equal(m.code, 'applied'); assert.equal(ov().autoBlock, null);
  // 손상 뒤 같은 판을 파일로 가져와도 멈춤이 풀린다(점검 A3-11 — 사유 문구가 그렇게 안내한다)
  reset();
  const r1 = releaseFiles(V1, K);
  await SVC.importBundle({ body: r1.body, manifestText: r1.manifest });
  fs.writeFileSync(STATE, '{ broken'); STORE._resetSecfeedStoreForTest();
  assert.equal(ov().autoBlock.code, 'state-corrupt');
  assert.equal((await SVC.importBundle({ body: r1.body, manifestText: r1.manifest })).code, 'already');
  assert.equal(ov().autoBlock, null);
  // 읽기 오류(폴더) — 바꾸지 않는다 · 상태 보기는 된다
  reset();
  fs.mkdirSync(STATE);
  FF.publish(releaseFiles(V1, K));
  const u = await SVC.checkNow({ trigger: 'manual' });
  assert.equal(u.status, 503); assert.equal(u.code, 'state-unreadable'); assert.equal(FF.calls.length, 0);
  const r = releaseFiles(V1, K);
  assert.equal((await SVC.importBundle({ body: r.body, manifestText: r.manifest })).code, 'state-unreadable');
  assert.equal(ov().stateUnreadable, true);
  fs.rmSync(STATE, { recursive: true, force: true });
});

test('⑨ 자료 보기 · 설정 — rev · 범위 · 주소 판정 · 받는 주소 유도 · 못 읽음 · 손상이면 주기 확인 끔', async () => {
  assert.equal(SVC.secfeedData('kev').code, 'no-bundle');
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  const all = SVC.secfeedData('kev', { limit: 1 });
  assert.equal(all.total, 2); assert.equal(all.rows.length, 1);
  assert.equal(SVC.secfeedData('kev', { q: 'widget 2' }).total, 1);
  assert.equal(SVC.secfeedData('eol', { q: 'windows' }).total, 1);
  assert.equal(SVC.secfeedData('advisory').code, 'kind');
  assert.equal(SVC.secfeedData('kev', { limit: 99999 }).rows.length, 2);
  // 설정
  SET._resetSecfeedSettingsForTest();
  const s0 = SET.getSecfeedSettings();
  assert.deepEqual({ auto: s0.auto, intervalHours: s0.intervalHours }, { auto: true, intervalHours: 12 });
  assert.equal(SET.saveSecfeedSettings({ auto: false }, { rev: 99 }).status, 409);
  assert.equal(SET.saveSecfeedSettings({ intervalHours: 0 }, { rev: 0 }).status, 400);
  assert.equal(SET.saveSecfeedSettings({ intervalHours: 1.5 }, { rev: 0 }).status, 400);
  assert.equal(SET.saveSecfeedSettings({ auto: 'false' }, { rev: 0 }).status, 400);
  assert.equal(SET.saveSecfeedSettings({ baseUrl: 'https://user:pw@mirror.example/x' }, { rev: 0 }).status, 400);
  assert.equal(SET.saveSecfeedSettings({ baseUrl: 'http://169.254.169.254/latest' }, { rev: 0 }).status, 400);
  let heard = 0; const off = SET.onSecfeedSettingsChange(() => { heard++; });
  const ok = SET.saveSecfeedSettings({ intervalHours: 6, baseUrl: 'https://mirror.example/secfeed/' }, { rev: 0 });
  assert.equal(ok.ok, true); assert.equal(ok.value.rev, 1); assert.equal(ok.value.baseUrl, 'https://mirror.example/secfeed'); assert.equal(heard, 1, '주기 타이머가 다시 무장하게 알린다');
  off();
  assert.deepEqual(SET.secfeedSourceInfo({}, '', 'https://ui.example/a'), { url: 'https://ui.example/a', from: 'ui' });
  assert.deepEqual(SET.secfeedSourceInfo({ SECFEED_BASE_URL: 'https://env.example/b' }, '', ''), { url: 'https://env.example/b', from: 'env' });
  assert.deepEqual(SET.secfeedSourceInfo({}, 'https://github.com/noainred/The.DVC/releases/download/downloads///', ''), { url: 'https://github.com/noainred/The.DVC/releases/download/secfeed-bundle', from: 'package' });
  assert.deepEqual(SET.secfeedSourceInfo({}, 'https://nexus.example/repo', ''), { url: 'https://nexus.example/repo/secfeed-bundle', from: 'package' });
  // 패키지 주소에서 유도한 주소도 같은 판정 — 계정 정보 · 루프백은 받는 주소가 되지 않고 사유에 원문이 없다(점검 A4-02)
  for (const bad of ['https://svc:S3cr3t@mirror.example/rel/releases/download/v3', 'http://127.0.0.1:4000/dl']) {
    const si = SET.secfeedSourceInfo({}, bad, '');
    assert.equal(si.url, ''); assert.equal(si.from, 'package'); assert.ok(si.issue); assert.equal(si.issue.includes('S3cr3t'), false);
  }
  // 손으로 고친 설정 파일도 같은 판정
  fs.writeFileSync(path.join(config.configDir, 'secfeed-settings.json'), JSON.stringify({ auto: 'yes', intervalHours: 9999, baseUrl: 'ftp://x', rev: 3 }));
  SET._resetSecfeedSettingsForTest();
  const s1 = SET.getSecfeedSettings();
  assert.deepEqual({ auto: s1.auto, intervalHours: s1.intervalHours, baseUrl: s1.baseUrl, rev: s1.rev }, { auto: true, intervalHours: 12, baseUrl: '', rev: 3 });
  // 손상 · 못 읽음 — 주기 확인을 끈 것으로 본다(자동 확인을 꺼 둔 설치가 네트워크로 나가지 않게 · 점검 A3-14)
  fs.writeFileSync(path.join(config.configDir, 'secfeed-settings.json'), '{ broken');
  SET._resetSecfeedSettingsForTest();
  assert.equal(SET.getSecfeedSettings().auto, false); assert.match(SET.secfeedSettingsNote(), /주기 확인을 멈추고/);
  fs.rmSync(path.join(config.configDir, 'secfeed-settings.json'), { force: true });
  fs.mkdirSync(path.join(config.configDir, 'secfeed-settings.json'));
  SET._resetSecfeedSettingsForTest();
  assert.equal(SET.getSecfeedSettings().auto, false); assert.ok(SET.secfeedSettingsWriteRefusal());
  fs.rmSync(path.join(config.configDir, 'secfeed-settings.json'), { recursive: true, force: true });
  for (const n of fs.readdirSync(config.configDir)) if (n.startsWith('secfeed-settings.json')) fs.rmSync(path.join(config.configDir, n), { force: true });
  SET._resetSecfeedSettingsForTest();
  // 자료 보기 결과에 신뢰 키 원문이 없다
  assert.equal(JSON.stringify(ov()).includes(K.entry.publicKey), false);
});

test('⑩ 상태 파일 정규화 — 모르는 값 · 겹친 보류 · 상한은 낮은 판부터 · 앞 판 = 지금 판이면 버림', () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ version: `1.20261201.${i + 10}` }));
  const s = STORE.normState({ current: { version: '3.78.0' }, held: [{ version: '1.20261205.1' }, { version: V1 }, { version: V1 }, { version: 'x' }, ...many], autoBlock: { code: 5 } });
  assert.equal(s.current, null, '다른 제품 판은 버림');
  assert.equal(s.held.length, STORE.HELD_MAX);
  assert.equal(s.held[0].version, '1.20261205.1', '가장 높은 보류는 넣은 순서와 관계없이 남는다(점검 A3-08)');
  assert.equal(s.held.some((h) => h.version === V1), false, '넘치면 낮은 판부터 버린다');
  assert.equal(s.autoBlock, null);
  assert.equal(STORE.maxHeld({ held: [{ version: '1.20261201.9' }, { version: '1.20261201.10' }] }), '1.20261201.10');
  const sha = 'b'.repeat(64);
  const same = STORE.normState({ current: { version: V2, sha256: sha }, previous: { version: V2, sha256: sha } });
  assert.equal(same.previous, null, '앞 판이 지금 판과 같을 수 없다(점검 A3-04)');
  assert.equal(same.current.dir, STORE.slotDirName(V2, sha), '폴더 이름은 판 · 해시에서 다시 만든다');
  const forged = STORE.normState({ current: { version: V2, sha256: sha, dir: '../../etc' } });
  assert.equal(forged.current.dir, STORE.slotDirName(V2, sha));
  assert.equal(STORE.isHeld({ held: [{ version: V2 }] }, '1.20261202.02'), true, '보류 판정은 숫자로 — 표기만 다른 같은 판은 보류로 본다(안전한 쪽 · 점검 A1-05)');
});

test('⑪ 확정 지점 하나 — 상태 쓰기 실패면 아무것도 바뀌지 않음 · 고아 폴더 정리 · 상태 없음 + 판 폴더 → 멈춤 · 다시 읽기', async () => {
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  FF.publish(releaseFiles(V2, K)); await SVC.checkNow({ trigger: 'auto' });
  // (a) '앞 판으로' 중 상태 파일 쓰기 실패 — 디스크 · 메모리 · 상태 모두 그대로(예전: 디스크가 먼저 바뀌어 반만 되돌렸다 · 점검 A3-02)
  failStateWrites(true);
  let rb;
  try { rb = await SVC.rollbackBundle({ by: 'own' }); } finally { failStateWrites(false); }
  assert.equal(rb.ok, false); assert.equal(rb.code, 'store'); assert.equal(rb.status, 500);
  assert.equal(rb.reason.includes(config.configDir), false, '응답에 경로 원문이 없다(점검 A4-03)');
  STORE._resetSecfeedStoreForTest();
  assert.equal(ov().current.version, V2); assert.equal(ov().previous.version, V1); assert.deepEqual(ov().held, []);
  assert.deepEqual(STORE.listSlotDirs().map((d) => d.version).sort(), [V1, V2]);
  // 다시 하면 된다
  assert.equal((await SVC.rollbackBundle({ by: 'own' })).ok, true);
  assert.deepEqual(ov().held.map((h) => h.version), [V2]);
  // (b) 적용 중 상태 파일 쓰기 실패 — 지금 판 · 앞 판 그대로, 쓴 판 폴더는 가리키는 곳이 없어 다음 정리에서 지워진다(점검 A3-04)
  reset();
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  FF.publish(releaseFiles(V2, K));
  failStateWrites(true);
  let ap;
  try { ap = await SVC.checkNow({ trigger: 'auto' }); } finally { failStateWrites(false); }
  assert.equal(ap.ok, false); assert.equal(ap.code, 'store');
  STORE._resetSecfeedStoreForTest();
  assert.equal(ov().current.version, V1); assert.equal(ov().previous, null);
  assert.deepEqual(STORE.listSlotDirs().map((d) => d.version), [V1], '확정이 실패하면 방금 쓴 판 폴더를 바로 지운다(재시작 뒤 거짓 멈춤 없음 · 반증 F7)');
  assert.equal(STORE.readGuard().current.version, V1, '보관 기준은 확정 뒤에만 바뀐다');
  // 다음 주기에 정상 적용 — 앞 판은 V1(예전: 재시도가 V2 를 앞 판 자리에 두고 V1 을 지웠다)
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'applied');
  assert.equal(ov().current.version, V2); assert.equal(ov().previous.version, V1);
  // (c) 새 프로세스에서 상태 파일이 없는데 보관 기준 · 판 폴더가 남아 있으면 새 설치가 아니다 — 멈춤 + 기준 판은 보관 기준에서(점검 A3-06)
  fs.rmSync(STATE, { force: true });
  STORE._resetSecfeedStoreForTest(); SVC._resetSecfeedServiceForTest(); SVC._setSecfeedServiceForTest({ fetch: FF.fn, now: () => NOW });
  const rs = STORE.readState();
  assert.equal(rs.state.autoBlock.code, 'state-missing'); assert.equal(STORE.readGuard().current.version, V2);
  FF.files.clear(); FF.publish(releaseFiles(V1, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'auto-blocked');
  assert.equal((await SVC.checkNow({ trigger: 'manual' })).code, 'older', '손으로 확인해도 보관 기준의 판보다 낮은 판은 받지 않는다');
  // 재시작 뒤에도(멈춤을 적은 상태 파일을 다시 읽어도) 보관 기준이 남는다
  STORE._resetSecfeedStoreForTest();
  assert.equal(STORE.readGuard().current.version, V2);
  assert.equal(STORE.gcSlots(), 0, '멈춘 동안에는 판 폴더를 지우지 않는다');
  // (d) 실행 중에 손으로 보류를 더하면 다음 확인이 그것을 본다(점검 A3-09)
  reset();
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  const raw = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  raw.held = [{ version: V2, at: 1, by: 'hand' }];
  fs.writeFileSync(STATE, JSON.stringify(raw));
  const fd = fs.openSync(STATE, 'r+'); fs.futimesSync(fd, new Date(), new Date(Date.now() + 5000)); fs.closeSync(fd);
  FF.publish(releaseFiles(V2, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'held');
  assert.equal(JSON.parse(fs.readFileSync(STATE, 'utf8')).held[0].by, 'hand', '손으로 고친 보류를 덮지 않았다');
  // (e) 보관 폴더 안의 파일이 같은 판 · 다른 내용의 서명본으로 바뀌면(서명은 맞다) 기동 읽기가 상태 파일의 해시와 대조해 쓰지 않는다
  const dir = path.join(SFDIR, curDir());
  const alt = releaseFiles(V1, K, { kev: [kev(7)] });
  fs.writeFileSync(path.join(dir, bodyName(V1)), alt.body); fs.writeFileSync(path.join(dir, manifestName(V1)), alt.manifest);
  SVC._resetSecfeedServiceForTest(); SVC._setSecfeedServiceForTest({ fetch: FF.fn, now: () => NOW });
  const lc = await SVC.loadCurrent();
  assert.equal(lc.ok, false); assert.match(ov().loadError, /해시와 다릅니다/);
});

test('⑫ 미래 판 · 오래된 꾸러미 — 미래 거부 · 서명 14일 넘은 꾸러미는 자동으로 받지 않음 · 가져오기는 확인 · 수리는 됨', async () => {
  // 미래 판(판 날짜가 지금 + 하루 넘게 뒤) — 자동 · 가져오기 모두 거부(먼 미래 판 하나로 굳는 길 · 점검 A1-01)
  const FUT = '1.20991231.999';
  FF.publish(releaseFiles(FUT, K));
  const f = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(f.code, 'future'); assert.equal(FF.calls.some((u) => u.endsWith(bodyName(FUT))), false, '본체 전에 거부');
  const fr = releaseFiles(FUT, K);
  assert.equal((await SVC.importBundle({ body: fr.body, manifestText: fr.manifest, confirm: true })).code, 'future', '확인으로도 넘지 못한다');
  // 머리의 만든 시각이 미래
  reset();
  const fb = releaseFiles(V1, K, { builtAt: new Date(NOW + 3 * DAY).toISOString() });
  FF.publish(fb);
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'future');
  // 서명 시각이 14일 넘게 지남 — 자동으로 받지 않는다(옛 정상 판 재생 · 멈춤 방어 · 점검 A1-06)
  reset();
  const old = gzOf(sampleDoc(V1));
  const oldMan = signFor(V1, old, K, { createdAt: new Date(NOW - 20 * DAY).toISOString() });
  FF.files.set(pointerName(), Buffer.from(JSON.stringify(buildPointer({ version: V1, body: { size: old.length, sha256: sha256Of(old) }, builtAt: AT }))));
  FF.files.set(manifestName(V1), Buffer.from(oldMan)); FF.files.set(bodyName(V1), old);
  const s = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(s.code, 'stale-bundle'); assert.equal(FF.calls.some((u) => u.endsWith(bodyName(V1))), false);
  const si = await SVC.importBundle({ body: old, manifestText: oldMan });
  assert.equal(si.code, 'stale-bundle'); assert.equal(si.needConfirm, true);
  const sc = await SVC.importBundle({ body: old, manifestText: oldMan, confirm: true });
  assert.equal(sc.ok, true); assert.ok(sc.notes.some((n) => /20일/.test(n)));
  assert.equal(ov().current.stale, true); assert.equal(ov().current.ageDays, 20);
  assert.match(SVC.secfeedStatus().warnText, /20일/);
  // 이미 받아들인 판의 수리(폴더를 잃음)는 오래됐어도 된다
  fs.rmSync(SFDIR, { recursive: true, force: true });
  SVC._resetSecfeedServiceForTest(); SVC._setSecfeedServiceForTest({ fetch: FF.fn, now: () => NOW });
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'repaired');
  // 경계는 ms 로 — 14일 정각 + 1ms 는 오래됨(점검 A3-13 — 예전에는 15일부터)
  reset();
  const edge = gzOf(sampleDoc(V1));
  const edgeMan = signFor(V1, edge, K, { createdAt: new Date(NOW - 14 * DAY - 1).toISOString() });
  assert.equal((await SVC.importBundle({ body: edge, manifestText: edgeMan })).code, 'stale-bundle');
});

test('⑬ 서비스 점검용 짧은 상태 · 복원이 보류를 되돌리지 않는다', async () => {
  // 신뢰 키가 없으면 꺼짐(네트워크로 나가지 않는다)
  reset({ trust: buildSecfeedTrust(keysDoc(), keysDoc()) });
  assert.equal(SVC.secfeedStatus().enabled, false);
  assert.equal(pollerCheck(SVC.secfeedStatus()).status, 'off');
  reset();
  const s0 = SVC.secfeedStatus();
  assert.equal(s0.enabled, true); assert.equal(s0.intervalMs, 12 * 3_600_000); assert.equal(s0.warn, false);
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  const s1 = SVC.secfeedStatus();
  assert.equal(s1.version, V1); assert.ok(Number.isFinite(s1.lastRunAt)); assert.equal(s1.warn, false);
  assert.equal(pollerCheck(s1, { now: s1.lastRunAt + 60_000 }).status, 'ok');
  // 포인터가 지금 판보다 낮아짐 — 멈춤 신호라 경고한다
  FF.files.clear(); FF.publish(releaseFiles('1.20261130.1', K));
  await SVC.checkNow({ trigger: 'auto' });
  assert.match(SVC.secfeedStatus().warnText, /older/);
  assert.equal(pollerCheck(SVC.secfeedStatus(), { now: Date.now() }).status, 'warn');
  // 복원 — 지금 상태 파일이 있으면 백업 판본으로 덮지 않는다(보류가 되돌아가지 않게 · 점검 A3-01)
  await SVC.importBundle({ body: releaseFiles(V2, K).body, manifestText: releaseFiles(V2, K).manifest });
  const rb = await SVC.rollbackBundle({ by: 'own' });
  assert.equal(rb.ok, true); assert.deepEqual(ov().held.map((h) => h.version), [V2]);
  const backup = JSON.stringify({ v: 2, current: null, previous: null, held: [] });
  assert.ok(reconcileForApply('secfeed-state.json', backup, config.configDir).keep, '지금 파일을 그대로 둔다');
});

test('⑭ 반증 1회차 — 보관 기준(guard)이 상태 파일을 잃거나 옛 판으로 복원돼도 기준 판 · 보류를 지킨다 · 실행 중 회수 · 설정 손상 재시작', async () => {
  const GUARD = path.join(SFDIR, 'guard.json');
  const restart = () => { STORE._resetSecfeedStoreForTest(); SVC._resetSecfeedServiceForTest(); SVC._setSecfeedServiceForTest({ fetch: FF.fn, now: () => NOW }); };
  // F1 — 상태 파일을 잃은 뒤 '지금 확인'(up-to-date)으로 멈춤을 풀면 지금 판을 함께 확정한다 → 재시작 뒤에도 기준이 남아 낮은 판을 받지 않는다
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  FF.publish(releaseFiles(V2, K)); await SVC.checkNow({ trigger: 'auto' });
  fs.rmSync(STATE, { force: true }); STORE._resetSecfeedStoreForTest();
  const m = await SVC.checkNow({ trigger: 'manual', by: 'own' });
  assert.equal(m.code, 'up-to-date'); assert.equal(ov().autoBlock, null);
  assert.equal(ov().stateCurrent.version, V2, '멈춤만 풀고 지금 판을 비워 두지 않는다');
  restart(); STORE.gcSlots();
  FF.files.clear(); FF.publish(releaseFiles(V1, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'older');
  // F2 — 실행 중에 상태 파일을 잃으면 메모리의 마지막 정상 상태(보류 포함)를 이어 쓴다 → 되돌린 판을 다시 적용하지 않는다
  reset();
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  FF.publish(releaseFiles(V2, K)); await SVC.checkNow({ trigger: 'auto' });
  await SVC.rollbackBundle({ by: 'own' });
  assert.deepEqual(ov().held.map((h) => h.version), [V2]);
  fs.rmSync(STATE, { force: true });
  assert.deepEqual(ov().held.map((h) => h.version), [V2], '이어 쓴 상태에 보류가 남는다'); assert.equal(ov().autoBlock.code, 'state-missing');
  assert.equal((await SVC.checkNow({ trigger: 'manual', by: 'own' })).code, 'held');
  fs.writeFileSync(STATE, '{ broken');
  assert.deepEqual(ov().held.map((h) => h.version), [V2], '손상도 이어 쓴다'); assert.equal(ov().autoBlock.code, 'state-corrupt');
  // 새 프로세스(메모리 없음) + 상태 파일 없음 — 보류 목록은 없어도 보관 기준의 가장 높은 보류 판이 자동 적용을 막는다
  fs.rmSync(STATE, { force: true }); restart();
  assert.deepEqual(STORE.readGuard().held, [V2]);
  assert.equal((await SVC.checkNow({ trigger: 'manual', by: 'own' })).code, 'held');
  // 지금 판과 가장 높은 보류 판 사이의 판도(V1 < V2 < 보류 V3) — 목록을 잃어도 보관 기준의 보류 판보다 낮거나 같으면 자동으로 받지 않는다
  {
    reset();
    const a = releaseFiles(V1, K); const c3 = releaseFiles(V3, K);
    await SVC.importBundle({ body: a.body, manifestText: a.manifest });
    await SVC.importBundle({ body: c3.body, manifestText: c3.manifest });
    assert.equal((await SVC.importBundle({ body: a.body, manifestText: a.manifest, confirm: true, by: 'own' })).ok, true);   // 지금 V1 · 보류 V3
    assert.deepEqual(STORE.readGuard().held, [V3]);
    fs.rmSync(STATE, { force: true }); restart();
    FF.files.clear(); FF.publish(releaseFiles(V2, K));
    assert.equal((await SVC.checkNow({ trigger: 'manual', by: 'own' })).code, 'held', '보관 기준의 가장 높은 보류 판(V3) 아래 판');
    assert.equal(SVC.releaseHold({ version: V3, by: 'own' }).ok, true);
    // 아래 검사를 이어 가려고 앞 상황(보류 V2)을 다시 만든다
    reset();
    FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
    FF.publish(releaseFiles(V2, K)); await SVC.checkNow({ trigger: 'auto' });
    await SVC.rollbackBundle({ by: 'own' });
    fs.rmSync(STATE, { force: true }); restart();
  }
  // 보관 기준에만 남은 보류도 '보류 풀기' 로 푼다(관리자가 명시로)
  assert.equal(SVC.releaseHold({ version: V2, by: 'own' }).ok, true); assert.deepEqual(STORE.readGuard().held, []);
  // F5 — 옛 상태 파일이 복원돼도(지금 파일이 없을 때 백업본) 보관 기준이 더 높은 판 · 보류를 지킨다 · 그 판 폴더를 지우지 않는다
  reset();
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  const backup = fs.readFileSync(STATE, 'utf8');
  FF.publish(releaseFiles(V2, K)); await SVC.checkNow({ trigger: 'auto' });
  FF.publish(releaseFiles(V3, K)); await SVC.checkNow({ trigger: 'auto' });
  await SVC.rollbackBundle({ by: 'own' });   // 지금 V2 · 보류 V3
  fs.writeFileSync(STATE, backup); restart(); await SVC.loadCurrent();
  assert.equal(ov().stateCurrent.version, V2, '기동 읽기가 보관 기준의 판(V2)을 올리고 상태 파일의 지금 판도 맞췄다(반증 3회차 H1)'); assert.deepEqual(ov().guard.current, V2); assert.deepEqual(ov().guard.held, [V3]);
  STORE.gcSlots();
  assert.ok(STORE.listSlotDirs().some((d) => d.version === V2), '보관 기준이 가리키는 판 폴더는 지우지 않는다');
  FF.files.clear(); FF.publish(releaseFiles(V3, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'held', '복원으로 잃은 보류(V3)를 다시 적용하지 않는다');
  FF.files.clear(); FF.publish(releaseFiles(V1, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'older', '복원된 옛 지금 판과 같은 판이라도 보관 기준(V2 확정)보다 낮다 — 경고로 드러난다');
  assert.match(SVC.secfeedStatus().warnText, /older/);
  FF.files.clear(); FF.publish(releaseFiles('1.20261130.1', K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'older');
  // F8 — 멈춤이 풀린 뒤 이미 지운 판 폴더를 근거로 낮은 판 가져오기를 거부하지 않는다(디스크 기준 판을 쓰지 않는다 — 보관 기준은 낮은 판 확인 가져오기가 내린다)
  reset();
  const r1 = releaseFiles(V1, K); const r2 = releaseFiles(V2, K);
  await SVC.importBundle({ body: r2.body, manifestText: r2.manifest });
  const low = await SVC.importBundle({ body: r1.body, manifestText: r1.manifest, confirm: true, by: 'own' });
  assert.equal(low.ok, true); assert.equal(STORE.readGuard().current.version, V1, '관리자가 명시로 내린 판은 보관 기준도 내린다'); assert.deepEqual(STORE.readGuard().held, [V2]);
  // 보관 기준 파일이 손상이면 상태 파일 기준으로 계속하고 상태에 밝힌다
  fs.writeFileSync(GUARD, '{ x'); assert.equal(ov().guard.error, 'corrupt');
  fs.rmSync(GUARD, { force: true });
  // F4 — 실행 중에 지금 판을 서명한 키가 회수되면 메모리 판을 내리고 경고한다
  reset();
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  assert.equal(SVC.revalidateMem(), false);
  _setSecfeedTrustForTest(buildSecfeedTrust({ ...keysDoc(K.entry), revoked: [K.keyId] }, keysDoc()));
  assert.equal(SVC.revalidateMem(), true);
  assert.equal(ov().current, null); assert.match(ov().loadError, /회수/); assert.equal(SVC.secfeedData('kev').code, 'no-bundle');
  assert.match(SVC.secfeedStatus().warnText, /보관한 꾸러미를 쓰지 못함/);
  // F3 — 신뢰 목록 오류(겹침)는 '꺼짐' 이 아니라 경고
  _setSecfeedTrustForTest(buildSecfeedTrust(keysDoc(K.entry), keysDoc(), keysDoc(K.entry)));
  const st3 = SVC.secfeedStatus();
  assert.equal(st3.enabled, true); assert.match(st3.warnText, /신뢰 키 목록 오류/);
  _setSecfeedTrustForTest(TRUST);
  // F3 양방향 — 호스트 업그레이드 키 파일에 꾸러미 공개키가 들어가도 업그레이드 신뢰는 그 키를 회수된 키로 본다(꾸러미 키로 포탈 업그레이드를 서명할 수 없다)
  const { loadTrust, _setSecfeedKeysFileForTest } = await import('../src/upgrade/signature.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'secfeedF3-'));
  const sfList = path.join(tmp, 'secfeed-signing-keys.json'); const host = path.join(tmp, 'release-signing-keys.conf'); const repo = path.join(tmp, 'release-signing-keys.json');
  const R = mkKey();
  fs.writeFileSync(sfList, JSON.stringify(keysDoc(K.entry))); fs.writeFileSync(host, JSON.stringify(keysDoc(K.entry)), { mode: 0o644 }); fs.writeFileSync(repo, JSON.stringify(keysDoc(R.entry)));
  _setSecfeedKeysFileForTest(sfList);
  try {
    const ut = loadTrust({ repoFile: repo, hostFile: host, rootOwnedOnly: false });
    assert.equal(ut.byId.get(K.keyId)?.revoked, true, '꾸러미 키는 업그레이드에서 회수된 키'); assert.equal(ut.byId.get(R.keyId)?.revoked, false);
    assert.equal(ut.sources.secfeed.excluded, 1);
  } finally { _setSecfeedKeysFileForTest(null); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
  // F6 — 설정 손상 뒤 재시작(손상본은 보존본으로 옮겨져 '없음')해도 주기 확인은 꺼진 채 · 저장하면 돌아온다
  const SF = path.join(config.configDir, 'secfeed-settings.json');
  fs.writeFileSync(SF, '{ broken'); SET._resetSecfeedSettingsForTest();
  assert.equal(SET.getSecfeedSettings().auto, false);
  SET._resetSecfeedSettingsForTest();
  assert.equal(fs.existsSync(SF), false); assert.equal(SET.getSecfeedSettings().auto, false, '재시작 한 번으로 켜지지 않는다');
  assert.equal(SET.saveSecfeedSettings({ auto: true }, { rev: 0 }).ok, true); assert.equal(SET.getSecfeedSettings().auto, true);
  for (const n of fs.readdirSync(config.configDir)) if (n.startsWith('secfeed-settings.json')) fs.rmSync(path.join(config.configDir, n), { force: true });
  SET._resetSecfeedSettingsForTest();
});

test('⑮ 반증 2회차 — 보관 기준의 실패 모드(보류 목록 · 못 읽음 · 내리기 실패 · FIFO · 손상) · 일시 신뢰 오류 · 업그레이드 키 미설정 판정 · 기동 때 기준 판 올리기', async () => {
  const GUARD = path.join(SFDIR, 'guard.json');
  const restart = () => { STORE._resetSecfeedStoreForTest(); SVC._resetSecfeedServiceForTest(); SVC._setSecfeedServiceForTest({ fetch: FF.fn, now: () => NOW }); };
  const V4 = '1.20261204.4';
  // G1 — 옛 상태 파일이 복원돼 목록에는 V2 만 보이고 보관 기준에는 V4 도 있을 때, V2 를 풀어도 V4 보류는 남는다(그 판만 뺀다)
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  FF.publish(releaseFiles(V2, K)); await SVC.checkNow({ trigger: 'auto' });
  await SVC.rollbackBundle({ by: 'own' });                 // 지금 V1 · 보류 [V2]
  const backup = fs.readFileSync(STATE, 'utf8');
  FF.publish(releaseFiles(V3, K)); await SVC.checkNow({ trigger: 'auto' });
  FF.publish(releaseFiles(V4, K)); await SVC.checkNow({ trigger: 'auto' });
  await SVC.rollbackBundle({ by: 'own' });                 // 지금 V3 · 보류 [V4, V2]
  assert.deepEqual(STORE.readGuard().held, [V4, V2]);
  fs.writeFileSync(STATE, backup); restart();
  assert.deepEqual(ov().held.map((h) => h.version), [V2], '복원된 목록에는 V2 만');
  assert.equal(SVC.releaseHold({ version: V2, by: 'own' }).ok, true);
  assert.deepEqual(STORE.readGuard().held, [V4], 'V4 보류는 그대로');
  FF.files.clear(); FF.publish(releaseFiles(V4, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'held');
  // G2 — 보관 기준을 못 읽으면(일반 파일 아님 · 심링크) '없음' 으로 보지 않는다: 받기 · 바꾸기를 거절하고 덮어쓰지 않는다
  const saved = fs.readFileSync(GUARD, 'utf8');
  fs.rmSync(GUARD); fs.mkdirSync(GUARD);
  const g2 = await SVC.checkNow({ trigger: 'manual', by: 'own' });
  assert.equal(g2.code, 'guard-unreadable'); assert.equal(g2.status, 503); assert.match(g2.reason, /secfeed\/guard\.json/, '바로잡을 파일을 밝힌다(반증 3회차 H3)');
  assert.equal((await SVC.rollbackBundle({ by: 'own', confirm: true })).code, 'guard-unreadable');
  assert.equal(SVC.releaseHold({ version: V4, by: 'own' }).code, 'guard-unreadable');
  assert.ok(fs.statSync(GUARD).isDirectory(), '덮어쓰지 않았다'); assert.match(SVC.secfeedStatus().warnText, /보관 기준 파일 문제/);
  fs.rmdirSync(GUARD);
  const tgt = path.join(SFDIR, 'guard-target.json'); fs.writeFileSync(tgt, saved); fs.symlinkSync(tgt, GUARD);
  assert.equal(STORE.readGuard().unreadable, true, '심링크는 따라가지 않는다'); assert.equal(STORE.readGuard().code, 'symlink');
  fs.rmSync(GUARD); fs.rmSync(tgt); fs.writeFileSync(GUARD, saved);
  // G5 — FIFO 여도 막히지 않는다(열기 O_NONBLOCK + 일반 파일 확인)
  const { execFileSync } = await import('node:child_process');
  const fifo = path.join(os.tmpdir(), `secfeed-fifo-${process.pid}`);
  execFileSync('mkfifo', [fifo]);
  fs.renameSync(GUARD, `${GUARD}.bak`); fs.renameSync(fifo, GUARD);
  const t0 = Date.now(); const gf = STORE.readGuard();
  assert.equal(gf.unreadable, true); assert.equal(gf.code, 'not-file'); assert.ok(Date.now() - t0 < 2000);
  fs.rmSync(GUARD); fs.renameSync(`${GUARD}.bak`, GUARD);
  // G3 — 내리는 동작(보류 풀기 · 앞 판으로)에서 보관 기준을 못 쓰면 동작 전체가 실패한다(성공처럼 돌려주고 기준이 굳지 않게)
  const orig = fs.renameSync;
  fs.renameSync = (a, b) => { if (String(b) === GUARD) throw Object.assign(new Error(`ENOSPC: rename '${a}' -> '${b}'`), { code: 'ENOSPC' }); return orig(a, b); };
  let rel;
  try { rel = SVC.releaseHold({ version: V4, by: 'own' }); } finally { fs.renameSync = orig; }
  assert.equal(rel.ok, false); assert.equal(rel.code, 'store'); assert.equal(rel.reason.includes(SFDIR), false);
  restart();
  assert.deepEqual(STORE.readGuard().held, [V4], '실패한 보류 풀기는 보관 기준을 바꾸지 않았다');
  FF.files.clear(); FF.publish(releaseFiles(V4, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'held', '보류가 그대로 막는다');
  // 손상 — 보존하고 자동 적용을 멈춘다 · 관리자가 손으로 확정하면 상태 파일에서 다시 만든다
  fs.writeFileSync(GUARD, '{ broken');
  FF.files.clear(); FF.publish(releaseFiles(V3, K));
  const gc = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(gc.code, 'auto-blocked'); assert.equal(ov().autoBlock.code, 'guard-corrupt');
  assert.ok(fs.readdirSync(SFDIR).some((n) => n.startsWith('guard.json.corrupt')), '손상본 보존');
  // G8 — 새 프로세스: 상태 파일이 옛 판이어도 보관 기준이 가리키는 더 높은 판 폴더가 있으면 그 판을 올린다(수명 표를 내장 표로 떨어뜨리지 않게)
  reset();
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  const back2 = fs.readFileSync(STATE, 'utf8');
  FF.publish(releaseFiles(V2, K)); await SVC.checkNow({ trigger: 'auto' });
  fs.writeFileSync(STATE, back2); restart();
  await SVC.loadCurrent();
  assert.equal(ov().current.version, V2, '보관 기준의 판'); assert.equal(ov().stateCurrent.version, V2, '상태 파일의 지금 판도 맞춘다(H1)');
  FF.files.clear(); FF.publish(releaseFiles(V2, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'up-to-date');
  // G4 — 신뢰 목록의 일시 오류(fatal)로는 지금 판을 내리지 않는다(경고만) · 회수일 때만 내린다
  _setSecfeedTrustForTest(buildSecfeedTrust(keysDoc(K.entry), { format: 'x', keys: 'no' }));
  assert.equal(SVC.revalidateMem(), false); assert.equal(ov().current.version, V2);
  assert.match(SVC.secfeedStatus().warnText, /신뢰 키 목록 오류/);
  _setSecfeedTrustForTest(TRUST);
  // G6 — 릴리스 키가 하나도 없는 설치본의 '키 미설정' 판정을 꾸러미 목록이 바꾸지 않는다(업그레이드 신뢰에 들어온 꾸러미 키만 회수로)
  const { loadTrust, _setSecfeedKeysFileForTest } = await import('../src/upgrade/signature.js');
  const { trustUnconfigured } = await import('../src/upgrade/signatureCore.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'secfeedG6-'));
  const sfList = path.join(tmp, 'secfeed-signing-keys.json'); const repo = path.join(tmp, 'release-signing-keys.json');
  fs.writeFileSync(sfList, JSON.stringify(keysDoc(K.entry))); fs.writeFileSync(repo, JSON.stringify(keysDoc()));
  _setSecfeedKeysFileForTest(sfList);
  try {
    const ut = loadTrust({ repoFile: repo, hostFile: path.join(tmp, 'none.conf'), rootOwnedOnly: false });
    assert.equal(ut.byId.size, 0); assert.equal(trustUnconfigured(ut, { hostPresent: false }), true);
  } finally { _setSecfeedKeysFileForTest(null); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('⑯ 반증 3회차 — 기동 때 올린 판과 앞 판으로 · 손상 보관 기준을 다른 경로보다 먼저 보존 · 못 읽음 콘솔 · 목록 칸 관대 읽기', async () => {
  const GUARD = path.join(SFDIR, 'guard.json');
  const restart = () => { STORE._resetSecfeedStoreForTest(); SVC._resetSecfeedServiceForTest(); SVC._setSecfeedServiceForTest({ fetch: FF.fn, now: () => NOW }); };
  const V4 = '1.20261204.4'; const V5 = '1.20261205.5';
  // H1 — 복원된 옛 상태 파일 + 보관 기준의 더 높은 판(V5)을 기동 때 올렸으면 '앞 판으로' 는 V5 를 보류한다 → 다음 자동 확인이 V5 를 다시 적용하지 않는다
  FF.publish(releaseFiles(V3, K)); await SVC.checkNow({ trigger: 'auto' });
  FF.publish(releaseFiles(V4, K)); await SVC.checkNow({ trigger: 'auto' });
  const backup = fs.readFileSync(STATE, 'utf8');            // 지금 V4 · 앞 판 V3
  await SVC.rollbackBundle({ by: 'own' });                   // 지금 V3 · 보류 [V4]
  FF.publish(releaseFiles(V5, K)); await SVC.checkNow({ trigger: 'auto' });   // 지금 V5
  fs.writeFileSync(STATE, backup); restart(); await SVC.loadCurrent();
  assert.equal(ov().current.version, V5); assert.equal(ov().stateCurrent.version, V5, '화면과 상태 파일의 지금 판이 같다');
  const rb = await SVC.rollbackBundle({ by: 'own', confirm: true });
  assert.equal(rb.ok, true, rb.reason); assert.equal(rb.held, V5, '화면에 보이던 V5 를 보류한다');
  FF.files.clear(); FF.publish(releaseFiles(V5, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'held');
  // H1 의 두 번째 방어 — 기동 때 상태 파일 맞추기가 실패해도(디스크 부족) '앞 판으로' 는 상태 · 메모리 · 보관 기준 중 가장 높은 판(V5)을 보류한다
  {
    reset();
    FF.publish(releaseFiles(V3, K)); await SVC.checkNow({ trigger: 'auto' });
    FF.publish(releaseFiles(V4, K)); await SVC.checkNow({ trigger: 'auto' });
    const bk = fs.readFileSync(STATE, 'utf8');                  // 지금 V4 · 앞 판 V3
    await SVC.rollbackBundle({ by: 'own' });
    FF.publish(releaseFiles(V5, K)); await SVC.checkNow({ trigger: 'auto' });
    fs.writeFileSync(STATE, bk); restart();
    failStateWrites(true);   // 운영처럼 기동(startSecfeed)으로 읽는다 — 그 뒤의 동작은 기동 읽기를 다시 돌리지 않는다
    try { SVC.startSecfeed(); await SVC._awaitLoadedForTest(); } finally { failStateWrites(false); SVC.stopSecfeed(); }
    assert.equal(ov().current.version, V5); assert.equal(ov().stateCurrent.version, V4, '맞추기 실패 — 상태 파일은 옛 판');
    const r = await SVC.rollbackBundle({ by: 'own', confirm: true });
    assert.equal(r.ok, true, r.reason); assert.equal(r.held, V5, '화면의 판(V5)을 보류');
    FF.files.clear(); FF.publish(releaseFiles(V5, K));
    assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'held');
  }
  // H2 — 정리 자체도 손상 보관 기준 동안에는 판 폴더를 지우지 않는다(보존 · 멈춤 전에 불려도)
  {
    reset();
    FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
    const bk = fs.readFileSync(STATE, 'utf8');
    FF.publish(releaseFiles(V2, K)); await SVC.checkNow({ trigger: 'auto' });
    fs.writeFileSync(STATE, bk); fs.writeFileSync(GUARD, '{ broken'); STORE._resetSecfeedStoreForTest();
    STORE.gcSlots();
    assert.ok(STORE.listSlotDirs().some((d) => d.version === V2), '보관 기준이 손상이면 그 기준이 가리켰을 판 폴더를 지우지 않는다');
  }
  // H2 — 손상 보관 기준: 기동이 정리보다 먼저 보존 · 멈춤을 걸고(판 폴더를 지우지 않는다), 다른 기록은 손상 파일을 덮지 않는다
  reset();
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  FF.publish(releaseFiles(V2, K)); await SVC.checkNow({ trigger: 'auto' });
  fs.writeFileSync(GUARD, '{ broken');
  STORE.updateState((st) => { st.lastCheck = { at: 1, trigger: 'auto', ok: false, code: 'no-trust', reason: null, pointerVersion: null, applied: null }; return st; });
  assert.equal(fs.readFileSync(GUARD, 'utf8'), '{ broken', '올리기 경로는 손상 파일을 덮지 않는다');
  const dirsBefore = STORE.listSlotDirs().length;
  restart(); SVC.startSecfeed(); SVC.stopSecfeed();
  assert.ok(fs.readdirSync(SFDIR).some((n) => n.startsWith('guard.json.corrupt')), '손상본 보존'); assert.equal(ov().autoBlock.code, 'guard-corrupt');
  assert.equal(STORE.listSlotDirs().length, dirsBefore, '멈춘 동안 판 폴더를 지우지 않는다');
  // H3 — 못 읽음은 처음 한 번 콘솔에 파일 위치와 고칠 방법을 남긴다(같은 상태 반복은 다시 찍지 않는다)
  reset();
  fs.mkdirSync(SFDIR, { recursive: true }); fs.mkdirSync(GUARD);
  const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
  try { STORE.readGuard(); STORE.readGuard(); } finally { console.warn = ow; }
  assert.equal(warns.filter((w) => /guard\.json/.test(w)).length, 1); assert.match(warns[0], /소유자 · 권한/);
  fs.rmdirSync(GUARD);
  // 관대한 읽기(만드는 쪽 직전 판) — 목록 칸의 틀린 항목만 버린다(알던 이름 목록 전체를 비우지 않게)
  const { parseBody, encodeBody, gzipBody } = await import('../src/secfeed/bundleDoc.js');
  const doc = sampleDoc(V1);
  const lol = doc.sources.find((x) => x.id === 'lolrmm'); lol.knownNames = ['anydesk.exe', 'BAD*NAME', 'teamviewer.exe'];
  const gz = gzipBody(encodeBody(doc));
  assert.equal((await parseBody(gz, { version: V1 })).ok, false, '받는 쪽은 엄격');
  const lz = await parseBody(gz, { version: V1, lenient: true });
  assert.deepEqual(lz.doc.sources.find((x) => x.id === 'lolrmm').knownNames, ['anydesk.exe', 'teamviewer.exe']);
});


test('⑰ 반증 4회차 — 손상 보관 기준을 옮기지 못하면 받지 않는다(멈춤을 먼저 적는다) · 기동 때 보류 판을 지금 판으로 올리지 않는다', async () => {
  const GUARD = path.join(SFDIR, 'guard.json');
  const restart = () => { STORE._resetSecfeedStoreForTest(); SVC._resetSecfeedServiceForTest(); SVC._setSecfeedServiceForTest({ fetch: FF.fn, now: () => NOW }); };
  const V4 = '1.20261204.4';
  // K2 — 손으로 고친 상태 파일(지금 V2 · 보류 [V3]) + 보관 기준의 지금 판 V3 → 재시작해도 V3 를 올리지 않고 상태 파일도 V3 로 굳히지 않는다
  for (const v of [V1, V2, V3]) { FF.publish(releaseFiles(v, K)); await SVC.checkNow({ trigger: 'auto' }); }
  const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  fs.writeFileSync(STATE, JSON.stringify({ ...st, current: st.previous, previous: null, held: [{ version: V3, at: NOW, by: 'hand' }] }));
  assert.equal(STORE.readGuard().current.version, V3, '전제 — 보관 기준은 V3');
  restart(); await SVC.loadCurrent();
  assert.equal(ov().current.version, V2, '보류 판은 기동 때 올리지 않는다'); assert.equal(ov().stateCurrent.version, V2, '상태 파일을 보류 판으로 굳히지 않는다');
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'held', '포인터의 V3 는 보류');
  // K1 — 손상 보관 기준 + 보존본으로 옮기기(이름 바꾸기)만 실패 → 멈춤은 먼저 적혔고, 받기는 '못 읽음' 과 같이 거절한다(보류했던 V4 를 받지 않는다)
  reset();
  for (const v of [V1, V2]) { FF.publish(releaseFiles(v, K)); await SVC.checkNow({ trigger: 'auto' }); }
  const bk = fs.readFileSync(STATE, 'utf8');
  for (const v of [V3, V4]) { FF.publish(releaseFiles(v, K)); await SVC.checkNow({ trigger: 'auto' }); }
  await SVC.rollbackBundle({ by: 'own' });                     // 지금 V3 · 보류 [V4]
  fs.writeFileSync(STATE, bk); fs.writeFileSync(GUARD, '{"v":2,"current":');   // 옛 상태 복원 + 보관 기준 손상
  const orig = fs.renameSync;
  fs.renameSync = function (a, b) { if (String(a) === GUARD) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return orig.call(this, a, b); };
  const warns = []; const ow = console.warn; console.warn = (m) => warns.push(String(m));
  try {
    restart(); SVC.startSecfeed(); await SVC._awaitLoadedForTest(); SVC.stopSecfeed();
    assert.equal(ov().autoBlock?.code, 'guard-corrupt', '멈춤을 먼저 적었다');
    assert.doesNotMatch(ov().autoBlock.reason, /보존했습니다/, '옮기기 전에 옮겼다고 적지 않는다(반증 5회차 L1)');
    assert.equal(fs.readFileSync(GUARD, 'utf8'), '{"v":2,"current":', '옮기지 못한 손상 파일은 그대로');
    const r = await SVC.checkNow({ trigger: 'auto' });
    assert.equal(r.code, 'guard-unreadable', '옮기지 못하면 받지 않는다'); assert.equal(r.status, 503);
    assert.notEqual(ov().current?.version, V4, '보류했던 V4 를 적용하지 않았다');
    { const r4 = releaseFiles(V4, K); assert.equal((await SVC.importBundle({ manifestText: r4.manifest, body: r4.body, by: 'own', confirm: true })).code, 'guard-unreadable', '가져오기도 거절'); }
    assert.equal(warns.some((w) => /보존하고 자동 적용을 멈췄습니다/.test(w)), false, '실제로 옮기지 못했으면 옮겼다고 남기지 않는다');
    assert.equal(warns.filter((w) => /옮기지\(또는 멈춤을 적지\) 못했습니다/.test(w)).length, 1, '콘솔은 실제 결과대로 한 번');
  } finally { fs.renameSync = orig; console.warn = ow; }
  // 권한이 풀리면 다음 동작이 보존하고, 멈춤은 그대로(관리자가 손으로 확인하기 전까지 자동으로 받지 않는다)
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'auto-blocked');
  assert.ok(fs.readdirSync(SFDIR).some((n) => n.startsWith('guard.json.corrupt')), '손상본 보존');
  // K1 의 다른 갈래 — 멈춤을 적지 못하면(상태 쓰기 실패) 옮기지도 않고 받지 않는다(옮긴 뒤 멈춤이 없으면 보류 목록을 잃은 채 받는다)
  reset();
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  fs.writeFileSync(GUARD, '{ broken');
  failStateWrites(true);
  try {
    FF.publish(releaseFiles(V2, K));
    assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'guard-unreadable');
    assert.equal(fs.readFileSync(GUARD, 'utf8'), '{ broken', '멈춤을 못 적었으면 옮기지 않는다');
  } finally { failStateWrites(false); }
  assert.notEqual(ov().current?.version, V2);
  // L2 — 새 프로세스에서 '상태 파일 없음' 과 손상 보관 기준이 겹치면 앞 멈춤의 코드 · 사유를 지우지 않고 앞에 덧붙인다(한 번만)
  reset();
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  fs.rmSync(STATE); fs.writeFileSync(GUARD, '{ broken');
  restart(); SVC.startSecfeed(); await SVC._awaitLoadedForTest(); SVC.stopSecfeed();
  const ab = ov().autoBlock;
  assert.equal(ab.code, 'state-missing', '앞 멈춤의 코드는 그대로'); assert.match(ab.reason, /^보관 기준 파일\(secfeed\/guard\.json\)도 손상됐습니다 · 상태 파일/);
  STORE.updateState((st) => st);   // 같은 기록을 다시 해도 덧붙인 글이 겹치지 않는다
  fs.writeFileSync(GUARD, '{ broken'); restart(); SVC.startSecfeed(); await SVC._awaitLoadedForTest(); SVC.stopSecfeed();
  assert.equal((ov().autoBlock.reason.match(/도 손상됐습니다/g) || []).length, 1);
  // 손으로 넣은 모르는 멈춤 코드는 guard-corrupt 로 덮는다(정리를 멈추는 판정이 아는 코드 — 옮긴 뒤에도 판 폴더를 지우지 않게) · 사유 없는 멈춤에는 꼬리만
  STORE.updateState((st) => { st.autoBlock = { code: 'foo', at: 1, reason: 'x' }; return st; });
  fs.writeFileSync(GUARD, '{ broken'); restart(); SVC.startSecfeed(); await SVC._awaitLoadedForTest(); SVC.stopSecfeed();
  assert.equal(ov().autoBlock.code, 'guard-corrupt');
  STORE.updateState((st) => { st.autoBlock = { code: 'state-missing', at: 1, reason: null }; return st; });
  fs.writeFileSync(GUARD, '{ broken'); restart(); SVC.startSecfeed(); await SVC._awaitLoadedForTest(); SVC.stopSecfeed();
  assert.equal(ov().autoBlock.reason, '보관 기준 파일(secfeed/guard.json)도 손상됐습니다');
});

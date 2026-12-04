/**
 * test/secfeedService379.test.js — v3.79 포탈(중앙)의 보안 자료 꾸러미 받기 · 가져오기 · 앞 판으로 · 보류 · 상태.
 *
 *  ① 신뢰 키가 없으면 네트워크로 나가지 않는다
 *  ② 받기 — 포인터 → manifest(본체 전에 서명 · 크기 · 해시 대조) → 본체 → 적용 · 같은 판이면 받지 않음 · 같은 판 다른 내용 거부
 *  ③ 낮은 판은 자동으로 받지 않는다 · 기동 전 읽기가 끝나기 전에도(상태 파일의 판이 기준)
 *  ④ 앞 판으로 → 지금 판 보류 → 다음 확인이 그 판(과 그보다 낮은 판)을 다시 적용하지 않음 · 더 높은 판은 받음 · 보류 풀기
 *  ⑤ 파일로 가져오기 — 같은 검증 · 낮은 판 · 보류 판은 확인 필요 · 낮은 판을 확인하고 가져오면 그때까지의 판 보류
 *  ⑥ 변조 · 포인터 거짓 · 상한 초과 — 적용하지 않음(포인터가 서명과 다르면 본체를 받지도 않음)
 *  ⑦ 동시에 하나 · 엣지는 받지 않음
 *  ⑧ 상태 파일 손상 → 자동 적용 멈춤(관리자 확인 뒤 풀림) · 읽기 오류 → 바꾸지 않음(503)
 *  ⑨ 보관한 판이 검증되지 않으면 쓰지 않는다(기동) · 자료 보기 · 설정(rev · 범위 · 주소 판정 · 유도)
 */
import './_isolateConfig.js';
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../src/config.js';
import { buildSecfeedTrust, _setSecfeedTrustForTest } from '../src/secfeed/trust.js';
import { bodyName, manifestName, pointerName } from '../src/secfeed/bundleDoc.js';
import * as SVC from '../src/secfeed/service.js';
import * as STORE from '../src/secfeed/store.js';
import * as SET from '../src/secfeed/settings.js';
import { _setOssecSyncForTest } from '../src/secfeed/ossecSync.js';
import { mkKey, keysDoc, releaseFiles, fakeFetcher, signFor, gzOf, sampleDoc, kev } from './_secfeedFixtures.js';

const BASE = 'https://dl.example.com/secfeed-bundle';
process.env.SECFEED_BASE_URL = BASE;
const K = mkKey();
const TRUST = buildSecfeedTrust(keysDoc(K.entry), keysDoc());
const PKG = fs.mkdtempSync(path.join(os.tmpdir(), 'secfeed379svc-'));
STORE._setSecfeedDirForTest(path.join(PKG, 'secfeed'));
_setOssecSyncForTest({ mode: () => ({ mode: 'off', reason: 'off' }), call: async () => { throw new Error('보안 서비스에 닿으면 안 된다'); } });
after(() => { fs.rmSync(PKG, { recursive: true, force: true }); _setSecfeedTrustForTest(null); });
const STATE = path.join(config.configDir, 'secfeed-state.json');
let FF;
const V1 = '1.20261201.1'; const V2 = '1.20261202.2'; const V3 = '1.20261203.3';

function reset({ trust = TRUST } = {}) {
  SVC._resetSecfeedServiceForTest(); STORE._resetSecfeedStoreForTest();
  fs.rmSync(path.join(PKG, 'secfeed'), { recursive: true, force: true });
  fs.rmSync(STATE, { recursive: true, force: true });
  _setSecfeedTrustForTest(trust);
  FF = fakeFetcher(BASE);
  SVC._setSecfeedServiceForTest({ fetch: FF.fn });
}
beforeEach(() => reset());

test('① 신뢰 키가 없으면 네트워크로 나가지 않는다 · 키 목록 오류면 받지 않는다', async () => {
  reset({ trust: buildSecfeedTrust(keysDoc(), keysDoc()) });
  FF.publish(releaseFiles(V1, K));
  const r = await SVC.checkNow({ trigger: 'manual', by: 'own' });
  assert.equal(r.ok, false); assert.equal(r.code, 'no-trust');
  assert.equal(FF.calls.length, 0, '아무 주소도 부르지 않았다');
  reset({ trust: buildSecfeedTrust(keysDoc(K.entry), keysDoc(K.entry)) });
  assert.equal((await SVC.checkNow({ trigger: 'manual' })).code, 'trust-error');
  assert.equal(FF.calls.length, 0);
});

test('② 받기 — 적용 · 같은 판이면 받지 않음 · 같은 판 다른 내용 거부', async () => {
  FF.publish(releaseFiles(V1, K));
  const r = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(r.ok, true, r.reason); assert.equal(r.code, 'applied'); assert.equal(r.version, V1);
  assert.deepEqual(FF.calls, [`${BASE}/${pointerName()}`, `${BASE}/${manifestName(V1)}`, `${BASE}/${bodyName(V1)}`]);
  const st = SVC.secfeedStatus();
  assert.equal(st.current.version, V1); assert.equal(st.current.how, 'fetch'); assert.equal(st.current.by, 'auto');
  assert.equal(st.current.counts.kev, 2); assert.equal(st.lastCheck.code, 'applied');
  assert.ok(fs.existsSync(path.join(PKG, 'secfeed', 'current', bodyName(V1))));
  // 같은 판 — 포인터만 읽고 끝
  FF.calls.length = 0;
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'up-to-date');
  assert.equal(FF.calls.length, 1);
  // 같은 판 번호인데 내용이 다름
  FF.publish(releaseFiles(V1, K, { kev: [kev(5)] }));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'conflict');
  assert.equal(SVC.secfeedStatus().current.counts.kev, 2, '지금 판 그대로');
});

test('③ 낮은 판은 자동으로 받지 않는다 · 기동 직후(메모리 없음)에도 상태 파일의 판이 기준', async () => {
  FF.publish(releaseFiles(V2, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'applied');
  FF.files.clear(); FF.publish(releaseFiles(V1, K));
  const r = await SVC.checkNow({ trigger: 'manual' });
  assert.equal(r.code, 'older'); assert.equal(SVC.secfeedStatus().current.version, V2);
  // 보관한 판이 검증되지 않아 메모리가 비어도(본체 바꿔치기) 상태 파일의 판보다 낮은 판은 받지 않는다
  const bp = path.join(PKG, 'secfeed', 'current', bodyName(V2));
  const t = fs.readFileSync(bp); t[30] ^= 1; fs.writeFileSync(bp, t);
  SVC._resetSecfeedServiceForTest();
  const lc = await SVC.loadCurrent();
  assert.equal(lc.ok, false); assert.equal(SVC.secfeedStatus().current, null); assert.match(SVC.secfeedStatus().loadError, /검증되지 않습니다/);
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'older');
  // 같은 판(올바른 내용)은 다시 받아 고칠 수 있다
  FF.files.clear(); FF.publish(releaseFiles(V2, K));
  const fix = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(fix.code, 'applied'); assert.equal(SVC.secfeedStatus().current.version, V2);
});

test('④ 앞 판으로 → 보류 → 다시 적용하지 않음 · 더 높은 판은 받음 · 보류 풀기', async () => {
  FF.publish(releaseFiles(V1, K)); await SVC.checkNow({ trigger: 'auto' });
  FF.publish(releaseFiles(V2, K)); await SVC.checkNow({ trigger: 'auto' });
  let st = SVC.secfeedStatus();
  assert.equal(st.current.version, V2); assert.equal(st.previous.version, V1);
  const rb = await SVC.rollbackBundle({ by: 'own' });
  assert.equal(rb.ok, true, rb.reason); assert.equal(rb.version, V1); assert.equal(rb.held, V2);
  st = SVC.secfeedStatus();
  assert.equal(st.current.version, V1); assert.equal(st.current.how, 'rollback'); assert.deepEqual(st.held.map((h) => h.version), [V2]); assert.equal(st.previous, null);
  // 포인터는 아직 V2 — 다시 적용하지 않는다(§9 S-02)
  const again = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(again.code, 'held'); assert.equal(SVC.secfeedStatus().current.version, V1);
  assert.equal(FF.calls.filter((u) => u.endsWith(bodyName(V2))).length, 1, '보류한 판의 본체는 다시 받지 않았다');
  // 앞 판이 없으면
  assert.equal((await SVC.rollbackBundle({})).code, 'no-previous');
  // 더 높은 판은 받는다
  FF.publish(releaseFiles(V3, K));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'applied');
  assert.equal(SVC.secfeedStatus().current.version, V3);
  // 보류 풀기
  assert.equal(SVC.releaseHold({ version: '1.20261209.9' }).code, 'not-held');
  assert.equal(SVC.releaseHold({ version: V2, by: 'own' }).ok, true);
  assert.deepEqual(SVC.secfeedStatus().held, []);
});

test('⑤ 파일로 가져오기 — 같은 검증 · 낮은 판 · 보류 판은 확인 · 내린 판은 보류', async () => {
  const r1 = releaseFiles(V1, K); const r2 = releaseFiles(V2, K);
  assert.equal((await SVC.importBundle({ body: r2.body, manifestText: r2.manifest, by: 'own' })).version, V2);
  assert.equal(SVC.secfeedStatus().current.how, 'import');
  assert.equal((await SVC.importBundle({ body: r2.body, manifestText: r2.manifest })).code, 'already');
  // 낮은 판 — 확인 없이는 409 · 확인하면 적용하고 지금 판(V2)을 보류
  const low = await SVC.importBundle({ body: r1.body, manifestText: r1.manifest });
  assert.equal(low.status, 409); assert.equal(low.code, 'older'); assert.equal(low.needConfirm, true);
  const lowOk = await SVC.importBundle({ body: r1.body, manifestText: r1.manifest, confirm: true, by: 'own' });
  assert.equal(lowOk.ok, true); assert.equal(lowOk.held, V2);
  assert.deepEqual(SVC.secfeedStatus().held.map((h) => h.version), [V2]);
  // 다음 자동 확인이 V2 로 되돌리지 않는다
  FF.publish(r2);
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'held');
  // 보류한 판을 가져오려면 확인 — 확인하면 보류가 풀린다
  const h = await SVC.importBundle({ body: r2.body, manifestText: r2.manifest });
  assert.equal(h.code, 'held'); assert.equal(h.needConfirm, true);
  assert.equal((await SVC.importBundle({ body: r2.body, manifestText: r2.manifest, confirm: true })).ok, true);
  assert.deepEqual(SVC.secfeedStatus().held, []);
  // 검증 실패(다른 키) · 본체 없음 · manifest 없음
  const other = mkKey();
  const bad = await SVC.importBundle({ body: r1.body, manifestText: signFor(V1, r1.body, other) });
  assert.equal(bad.status, 422);
  assert.equal((await SVC.importBundle({ body: Buffer.alloc(0), manifestText: r1.manifest })).status, 400);
  assert.equal((await SVC.importBundle({ body: r1.body, manifestText: '' })).status, 400);
});

test('⑥ 변조 · 포인터 거짓 · 상한 초과 — 적용하지 않는다', async () => {
  const r = releaseFiles(V1, K);
  FF.publish(r);
  // 본체 바꿔치기(포인터 · manifest 는 원본)
  const t = Buffer.from(r.body); t[40] ^= 1; FF.files.set(bodyName(V1), t);
  const a = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(a.ok, false); assert.equal(SVC.secfeedStatus().current, null);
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
  assert.equal(big.code, 'pointer'); assert.match(big.reason, /too-big/);
  // 포인터 형식 · 다른 형식 판
  reset(); FF.publish(r); FF.files.set(pointerName(), Buffer.from(JSON.stringify({ ...r.pointer, version: '2.20261201.1' })));
  assert.equal((await SVC.checkNow({ trigger: 'auto' })).code, 'pointer');
});

test('⑦ 동시에 하나 · 엣지는 받지 않는다', async () => {
  FF.publish(releaseFiles(V1, K));
  const [a, b] = await Promise.all([SVC.checkNow({ trigger: 'manual' }), SVC.checkNow({ trigger: 'manual' })]);
  assert.deepEqual([a.code, b.code].sort(), ['applied', 'busy']);
  const r2 = releaseFiles(V2, K);
  const [c, d] = await Promise.all([SVC.importBundle({ body: r2.body, manifestText: r2.manifest }), SVC.rollbackBundle({})]);
  assert.ok([c.code, d.code].includes('busy'));
  const save = { ...config.agent };
  config.agent.centralUrl = 'https://central.example'; config.agent.centralToken = 't';
  try {
    assert.equal((await SVC.checkNow({ trigger: 'manual' })).code, 'edge');
    assert.equal((await SVC.importBundle({ body: r2.body, manifestText: r2.manifest })).code, 'edge');
    assert.equal(SVC.secfeedStatus().role, 'edge');
  } finally { config.agent.centralUrl = save.centralUrl; config.agent.centralToken = save.centralToken; }
});

test('⑧ 상태 파일 손상 → 자동 적용 멈춤 · 손 확인 뒤 풀림 · 읽기 오류 → 바꾸지 않음', async () => {
  fs.writeFileSync(STATE, '{ broken');
  STORE._resetSecfeedStoreForTest();
  FF.publish(releaseFiles(V1, K));
  const a = await SVC.checkNow({ trigger: 'auto' });
  assert.equal(a.code, 'auto-blocked'); assert.equal(FF.calls.length, 0);
  assert.ok(fs.readdirSync(config.configDir).some((n) => n.startsWith('secfeed-state.json.corrupt')), '손상본 보존');
  assert.equal(SVC.secfeedStatus().autoBlock.code, 'state-corrupt');
  const m = await SVC.checkNow({ trigger: 'manual', by: 'own' });
  assert.equal(m.code, 'applied'); assert.equal(SVC.secfeedStatus().autoBlock, null);
  // 읽기 오류(폴더) — 바꾸지 않는다 · 상태 보기는 된다
  reset();
  fs.mkdirSync(STATE);
  FF.publish(releaseFiles(V1, K));
  const u = await SVC.checkNow({ trigger: 'manual' });
  assert.equal(u.status, 503); assert.equal(u.code, 'state-unreadable'); assert.equal(FF.calls.length, 0);
  const r = releaseFiles(V1, K);
  assert.equal((await SVC.importBundle({ body: r.body, manifestText: r.manifest })).code, 'state-unreadable');
  assert.equal(SVC.secfeedStatus().stateUnreadable, true);
  fs.rmSync(STATE, { recursive: true, force: true });
});

test('⑨ 자료 보기 · 설정 — rev · 범위 · 주소 판정 · 받는 주소 유도', async () => {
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
  // 손으로 고친 설정 파일도 같은 판정
  fs.writeFileSync(path.join(config.configDir, 'secfeed-settings.json'), JSON.stringify({ auto: 'yes', intervalHours: 9999, baseUrl: 'ftp://x', rev: 3 }));
  SET._resetSecfeedSettingsForTest();
  const s1 = SET.getSecfeedSettings();
  assert.deepEqual({ auto: s1.auto, intervalHours: s1.intervalHours, baseUrl: s1.baseUrl, rev: s1.rev }, { auto: true, intervalHours: 12, baseUrl: '', rev: 3 });
  // 자료 보기 결과에 신뢰 키 원문이 없다
  assert.equal(JSON.stringify(SVC.secfeedStatus()).includes(K.entry.publicKey), false);
});

test('⑩ 상태 파일 정규화 — 모르는 값 · 겹친 보류 · 상한', () => {
  const s = STORE.normState({ current: { version: '3.78.0' }, held: [{ version: V1 }, { version: V1 }, { version: 'x' }, ...Array.from({ length: 80 }, (_, i) => ({ version: `1.20261201.${i + 10}` }))], autoBlock: { code: 5 } });
  assert.equal(s.current, null, '다른 제품 판은 버림');
  assert.equal(s.held.length, STORE.HELD_MAX); assert.equal(s.held.filter((h) => h.version === V1).length, s.held.some((h) => h.version === V1) ? 1 : 0);
  assert.equal(s.autoBlock, null);
  assert.equal(STORE.maxHeld({ held: [{ version: '1.20261201.9' }, { version: '1.20261201.10' }] }), '1.20261201.10');
});

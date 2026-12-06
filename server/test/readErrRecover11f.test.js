import './_isolateConfig.js';
/**
 * 화면 반증 11f회차(커밋 ca26efb0e 반증) — 실제 진입 함수를 부르는 시험:
 *   S2 파일 값을 담는 핫패스 기억 캐시(보안 설정 5 · AD 정책 · 서버 성능 설정 · 사설 CA 번들)가 `now - _xAt < N` 한쪽 비교라
 *      시계가 뒤로 가면 그 차만큼 굳었다(재현: 기동 때 EACCES 의 엄격 값 — OTP 전용 · 단일 세션 · 8시간 — 이 9시간 역행 뒤 1시간이 지나도 그대로).
 *      이제 공용 inRetryWindow — 역행하면 곧바로 다시 읽는다 · 간격 안에는 예전처럼 디스크를 보지 않는다.
 *      (비밀 보관 정책 · 흔적 · Bareos 번들 신뢰 · 랙 인벤토리 흡수 간격 · 요약 메일 보내기 간격은 같은 고침이고 식 모양은 leftover128 A0 훑기가 고정한다)
 *   N2 엣지 OS push — 적재 실패(보낸 것 없음)를 '청크 0/1 보냄' 전송 실패처럼 말하지 않는다
 *   N3 릴리스 노트 목록 — 캐시가 적중한 뒤 권한만 바뀐 읽기 오류(mtime · 크기 그대로)도 못 읽음 표지를 싣는다(ctime 열쇠)
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { config } = await import('../src/config.js');
const realRead = fs.readFileSync;
const realNow = Date.now;
const failing = new Set();   // 읽기 오류(EACCES)를 낼 파일의 절대 경로
fs.readFileSync = function (f, ...a) {
  if (typeof f === 'string' && failing.has(path.resolve(f))) throw Object.assign(new Error(`EACCES: permission denied, open '${f}'`), { code: 'EACCES' });
  return realRead.call(this, f, ...a);
};
after(() => { fs.readFileSync = realRead; Date.now = realNow; });
let T = realNow();
const clock = (t) => { T = t; Date.now = () => T; };
const real = () => { Date.now = realNow; };
const quiet = async (fn) => { const w = console.warn; const e = console.error; const l = console.log; console.warn = () => {}; console.error = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.error = e; console.log = l; } };
const CF = (n) => path.resolve(path.join(config.configDir, n));
const HOUR = 3_600_000;
const HOUR9 = 9 * HOUR;

const SS = await import('../src/security/securitySettings.js');
const AD = await import('../src/auth/ad.js');
const BM = await import('../src/bmusage/settings.js');
const TLS = await import('../src/security/tlsTrust.js');
const PUSH = await import('../src/agent/osScanPush.js');
const RN = await import('../src/release-notes.js');

const secNow = () => ({ loginPolicy: SS.effectiveLoginPolicy(), singleSession: SS.singleSessionEnabled(), sessionMaxHours: SS.sessionPolicySettings().sessionMaxHours, demo: SS.demoSessionMode() });

test('S2 보안 설정 핫패스 캐시(재현 경과) — 기동 때 읽기 오류의 엄격 값이 시계 역행 뒤에도 굳지 않는다 · 간격 안에는 다시 읽지 않는다', () => quiet(() => {
  const f = CF('security-session.json');
  fs.rmSync(CF('security-session.trusted.json'), { force: true });
  fs.writeFileSync(f, JSON.stringify({ loginPolicy: 'otp_or_password', singleSession: false, sessionMaxHours: 0, demoSession: 'allow' }));
  SS._resetSessionSecurityReadForTest(); SS.invalidateLoginPolicyCache();
  const t0 = realNow() + HOUR; clock(t0);   // 앞선 호출보다 뒤 — 모든 캐시가 비었다(데모 모드 캐시는 무효화 함수가 비우지 않는다)
  failing.add(f);
  try {
    const strict = secNow();
    assert.notEqual(strict.loginPolicy, 'otp_or_password', '시험 전제: 읽기 오류 동안은 완화 정책을 믿지 않는다(엄격 쪽)');
    assert.notDeepEqual(strict, { loginPolicy: 'otp_or_password', singleSession: false, sessionMaxHours: 0, demo: 'allow' });
  } finally { failing.delete(f); }
  clock(t0 - HOUR9);   // 파일 회복 + 시계 9시간 역행(예전: 10초 · 60초 · 1시간 뒤에도 엄격 값 — 원래 시각 + 3초가 되어야 풀렸다)
  assert.deepEqual(secNow(), { loginPolicy: 'otp_or_password', singleSession: false, sessionMaxHours: 0, demo: 'allow' }, '역행 즉시 다시 읽어 저장된 값');
  // 간격 길이(3초) — 안에는 디스크를 보지 않고 지나면 본다(캐시를 없애는 변이 · 간격을 늘리는 변이를 잡는다)
  const t1 = t0 - HOUR9;
  fs.writeFileSync(f, JSON.stringify({ loginPolicy: 'password_only', singleSession: true, sessionMaxHours: 24, demoSession: 'single' }));
  clock(t1 + 2_000);
  assert.deepEqual(secNow(), { loginPolicy: 'otp_or_password', singleSession: false, sessionMaxHours: 0, demo: 'allow' }, '간격 안 — 예전 값');
  clock(t1 + 3_001);
  assert.deepEqual(secNow(), { loginPolicy: 'password_only', singleSession: true, sessionMaxHours: 24, demo: 'single' }, '간격이 지나면 새 값');
  fs.rmSync(f, { force: true }); SS._resetSessionSecurityReadForTest(); SS.invalidateLoginPolicyCache(); real();
}));

test('S2 사용자별 로그인 방식 재정의(login-policy-users.txt) — 시계가 뒤로 가도 그 차만큼 옛 재정의를 쓰지 않는다', () => quiet(() => {
  const f = CF('login-policy-users.txt');
  fs.writeFileSync(f, 'alice=password\n');
  SS.invalidateLoginPolicyCache();
  const t0 = realNow() + 2 * HOUR; clock(t0);
  assert.equal(SS.fileUserLoginPolicies().get('alice'), 'password_only', '시험 전제');
  fs.writeFileSync(f, 'alice=otp\n');
  clock(t0 + 1_000);
  assert.equal(SS.fileUserLoginPolicies().get('alice'), 'password_only', '간격 안 — 예전 값');
  clock(t0 - HOUR9);
  assert.equal(SS.fileUserLoginPolicies().get('alice'), 'otp_only', '역행 즉시 다시 읽는다(예전: 9시간 동안 옛 재정의)');
  fs.rmSync(f, { force: true }); SS.invalidateLoginPolicyCache(); real();
}));

test('S2 AD 정책 상태(resolveTokenUser 핫패스) — 시계가 뒤로 가도 옛 정책 카운터가 그 차만큼 굳지 않는다', () => quiet(() => {
  const f = CF('auth.json');
  fs.writeFileSync(f, JSON.stringify({ ad: { policyEpoch: 1 } }));
  AD._resetAdConfigReadForTest(); AD.invalidateAdPolicyCache();
  const t0 = realNow() + 3 * HOUR; clock(t0);
  assert.equal(AD.adPolicyState().counter, 1, '시험 전제');
  fs.writeFileSync(f, JSON.stringify({ ad: { policyEpoch: 22 } }));
  clock(t0 + 1_000);
  assert.equal(AD.adPolicyState().counter, 1, '간격 안 — 예전 값');
  clock(t0 - HOUR9);
  assert.equal(AD.adPolicyState().counter, 22, '역행 즉시 다시 읽는다(정책 카운터 — 옛 AD 토큰 폐기가 9시간 늦지 않게)');
  fs.rmSync(f, { force: true }); AD._resetAdConfigReadForTest(); AD.invalidateAdPolicyCache(); real();
}));

test('S2 서버 성능 측정 설정 · 사설 CA 번들 — 시계가 뒤로 가면 곧바로 다시 읽는다', () => quiet(() => {
  const f = CF('bmusage-settings.json');
  fs.writeFileSync(f, JSON.stringify({ enabled: false }));
  BM._resetForTest();
  const t0 = realNow() + 4 * HOUR; clock(t0);
  assert.equal(BM.loadBmUsageSettings().enabled, false, '시험 전제');
  fs.writeFileSync(f, JSON.stringify({ enabled: true }));
  clock(t0 - HOUR9);
  assert.equal(BM.loadBmUsageSettings().enabled, true, '서버 성능 설정 — 역행 즉시 다시 읽는다');
  fs.rmSync(f, { force: true }); BM._resetForTest();

  const ca = TLS.caBundlePath();
  fs.rmSync(ca, { force: true });
  TLS._resetTlsTrustForTest();
  clock(t0);
  assert.equal(TLS.loadCaBundle().info.present, false, '시험 전제: 번들 없음');
  fs.writeFileSync(ca, '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n');
  clock(t0 + 500);
  assert.equal(TLS.loadCaBundle().info.present, false, '간격(1초) 안 — 예전 값');
  clock(t0 - HOUR9);
  assert.equal(TLS.loadCaBundle().info.present, true, '사설 CA 번들 — 역행 즉시 다시 본다(예전: 9시간 동안 없음)');
  fs.rmSync(ca, { force: true }); TLS._resetTlsTrustForTest(); real();
}));

test('N2 엣지 OS push — 적재 실패(보낸 것 없음)는 전송 실패 문구(청크 0/1 보냄)로 말하지 않는다 · 오류 원문(경로)을 싣지 않는다', () => quiet(async () => {
  const prev = { push: config.agent.pushOsScan, url: config.agent.centralUrl };
  config.agent.pushOsScan = true; config.agent.centralUrl = 'https://central.invalid';
  try {
    PUSH._resetOsScanPushForTest();
    PUSH._setOsStoreGenForTest(() => { throw Object.assign(new Error("EACCES: permission denied, open '/srv/secret/os-inventory.db'"), { code: 'EACCES' }); });
    const r = await PUSH.pushOsScanNow();
    assert.equal(r.ok, false);
    assert.match(r.error, /OS 인벤토리 저장소를 읽지 못해 보내지 않았습니다/);
    assert.match(r.error, /\(EACCES\)/);
    assert.doesNotMatch(r.error, /청크|\/srv\/secret/, '보낸 것이 없다 · 경로 원문 없음');
    assert.equal(PUSH.osScanPushStatus().last?.ok, false, '상태에 남는다');
  } finally { config.agent.pushOsScan = prev.push; config.agent.centralUrl = prev.url; PUSH._resetOsScanPushForTest(); }
}));

test('N3 릴리스 노트 목록 — 캐시가 적중한 뒤 권한만 바뀐 읽기 오류(mtime · 크기 그대로)도 못 읽음 표지를 싣는다', () => quiet(async () => {
  const USER = CF('release-notes.json');
  fs.writeFileSync(USER, JSON.stringify({ notes: [{ version: '9.4.1', title: 'a', notes: ['x'] }] }));
  const a = RN.listNotesWithStatus();
  assert.equal(a.unread, null); assert.ok(a.notes.some((n) => n.version === '9.4.1'), '시험 전제: 정상 판(캐시됨)');
  assert.equal(RN.listNotesWithStatus().unread, null, '시험 전제: 캐시 적중');
  const st0 = fs.statSync(USER);
  await new Promise((r) => setTimeout(r, 30));   // 파일 시각의 거친 해상도를 넘겨 ctime 이 달라지게
  fs.chmodSync(USER, (st0.mode & 0o777) === 0o640 ? 0o600 : 0o640);   // 권한만 바꾼다(ctime 만 바뀐다)
  const st1 = fs.statSync(USER);
  assert.equal(`${st1.mtimeMs}:${st1.size}`, `${st0.mtimeMs}:${st0.size}`, '시험 전제: mtime · 크기 그대로');
  failing.add(USER);
  try {
    const b = RN.listNotesWithStatus();
    assert.equal(b.unread?.user, 'EACCES', '못 읽음 표지(예전: 캐시 적중으로 unread 없이 옛 판 — 저장은 409 인데 안내가 없었다)');
    assert.equal(RN.saveNote({ version: '9.4.2', title: 'b', notes: ['y'] }).status, 409, '저장 거절과 같은 판단');
  } finally { failing.delete(USER); }
  assert.equal(RN.listNotesWithStatus().unread, null, '회복');
  fs.rmSync(USER, { force: true });
}));

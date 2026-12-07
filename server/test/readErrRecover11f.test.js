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
// 반증 11i K1: 최상위 await 는 첫 test( 위에만 — 시험 등록 사이에 두면 node:test 가 큐가 비는 순간 루트 after(읽기 오류 주입기 · 시계 되돌림)를 먼저 돌려
//   이름으로 거른 실행에서 뒤 시험의 전제가 깨졌다(재현). 뒤 시험이 쓸 모듈은 여기서 미리 불러 둔다.
const SNAP = await import('../src/util/snapCache.js');
const { createSshKeyStore, sshKeyDir } = await import('../src/util/sshKeyStore.js');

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

test('11g N-b 엣지 OS push — 적재 실패 콘솔 줄에는 원인 요약을 함께(같은 오류 코드인 SQLite 잠김 · 디스크 I/O 를 가른다) · 따옴표 든 원문(파일 조각 · 경로)은 싣지 않는다', () => quiet(async () => {
  const prev = { push: config.agent.pushOsScan, url: config.agent.centralUrl };
  config.agent.pushOsScan = true; config.agent.centralUrl = 'https://central.invalid';
  const lines = []; const w = console.warn; console.warn = (...a) => lines.push(a.join(' '));
  try {
    PUSH._resetOsScanPushForTest();
    PUSH._setOsStoreGenForTest(() => { throw Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR' }); });
    await PUSH.pushOsScanNow();
    const a = lines.filter((l) => l.includes('[os-scan-push]'));
    assert.equal(a.length, 1, a.join('\n'));
    assert.match(a[0], /OS 인벤토리 저장소를 읽지 못해/); assert.match(a[0], / — database is locked/, '원인 요약(상태 문구는 코드만)');
    lines.length = 0;
    PUSH._resetOsScanPushForTest();
    PUSH._setOsStoreGenForTest(() => { throw Object.assign(new Error("EACCES: permission denied, open '/srv/secret/os-inventory.db'"), { code: 'EACCES' }); });
    await PUSH.pushOsScanNow();
    const b = lines.filter((l) => l.includes('[os-scan-push]'));
    assert.equal(b.length, 1, b.join('\n'));
    assert.match(b[0], / — EACCES$/, '꼬리는 오류 코드(반증 11i K2 — 앞쪽 상태 문구의 (EACCES) 가 아니라 꼬리를 본다)'); assert.doesNotMatch(b[0], /\/srv\/secret|'/, '따옴표 든 원문은 코드로');
    lines.length = 0;
    PUSH._resetOsScanPushForTest();
    PUSH._setOsStoreGenForTest(() => { const o = undefined; return o.gen; });   // 코드 결함 — Cannot read properties of undefined (reading 'gen')
    await PUSH.pushOsScanNow();
    const c = lines.filter((l) => l.includes('[os-scan-push]'));
    assert.equal(c.length, 1, c.join('\n'));
    assert.match(c[0], / — TypeError$/, '코드 결함은 이름만(반증 11h N2)'); assert.doesNotMatch(c[0], /보존본|파일을 직접/, '파일 읽기 요약이 아니다');
  } finally { console.warn = w; config.agent.pushOsScan = prev.push; config.agent.centralUrl = prev.url; PUSH._resetOsScanPushForTest(); }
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

// ── 화면 반증 11g회차(912c214c9 반증) SH1: 시각을 객체 속성(.at)에 둔 공용 캐시 — A0 의 이름 꼴(_…At) 밖이라 동작으로 고정한다 ──

test('11g SH1 snapMemo(모든 memoJson 라우트 캐시의 바탕) — 시계가 뒤로 가면 곧바로 다시 계산한다 · 시한 안에는 그대로', () => quiet(async () => {
  let n = 0; const compute = async () => { n += 1; return n; };
  const t0 = realNow() + 5 * HOUR; clock(t0);
  assert.equal(await SNAP.snapMemo('r11g', 'k', 30_000, compute), 1);
  clock(t0 + 29_999);
  assert.equal(await SNAP.snapMemo('r11g', 'k', 30_000, compute), 1, '시한 안(경계 1ms 전) — 다시 계산하지 않는다');
  clock(t0 + 30_000);
  assert.equal(await SNAP.snapMemo('r11g', 'k', 30_000, compute), 2, '정확히 시한 — 다시 계산(옛 식과 같은 경계 · 반증 11h H1)');
  const t1 = t0 + 30_000;
  clock(t1 - HOUR9);
  assert.equal(await SNAP.snapMemo('r11g', 'k', 30_000, compute), 3, '역행 즉시 다시 계산(예전: 설정 상태 memo 가 역행 뒤 1시간이 지나도 읽기 오류 판)');
  clock(t1 - HOUR9 + 30_001);
  assert.equal(await SNAP.snapMemo('r11g', 'k', 30_000, compute), 4, '시한이 지나면 다시 계산');
  real();
}));

test('11g SH1 SSH 키 저장소(집중 모니터링 · 아이실론 접속 키) — 시계가 뒤로 가면 곧바로 다시 본다(예전: 역행한 만큼 접속 키 없음)', () => quiet(async () => {
  const store = createSshKeyStore({ name: 'r11g_probe', envVar: 'R11G_PROBE_KEY', comment: 'r11g', tag: 'r11g', purpose: '시험', where: '시험' });
  const f = path.join(sshKeyDir(), 'r11g_probe');
  fs.rmSync(f, { force: true });
  const t0 = realNow() + 6 * HOUR; clock(t0);
  assert.equal(store.keyInfo().present, false, '시험 전제: 키 없음(캐시됨)');
  real();
  // 다른 인스턴스로 만든다(같은 파일 · 따로 캐시 — ensureKey 는 자기 캐시를 새로 채운다)
  const made = await createSshKeyStore({ name: 'r11g_probe', envVar: 'R11G_PROBE_KEY', comment: 'r11g', tag: 'r11g', purpose: '시험', where: '시험' }).ensureKey();
  assert.equal(made.created, true, '시험 전제: 키를 만들었다');
  clock(t0 + 10_000);
  assert.equal(store.keyInfo().present, false, '시한(30초) 안 — 예전 판');
  clock(t0 - HOUR9);
  assert.equal(store.keyInfo().present, true, '역행 즉시 다시 본다');
  fs.rmSync(f, { force: true }); fs.rmSync(`${f}.pub`, { force: true }); real();
}));

test('11g 소스: 속성 꼴 시한 — 엣지 쓰기 판정 · RMA 자격 캐시(조회 · 정리) · 비밀 스캔은 공용 판정(재진입 가드 · 실시간 조회 유휴 정지의 11g 당김은 11h 에 단조 시계로 — 아래)', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const src = (rel) => stripComments(realRead(new URL(`../src/${rel}`, import.meta.url), 'utf8'));
  assert.match(src('routes/central.js'), /_vcModes\.map && inRetryWindow\(now, _vcModes\.at \+ 5_000, 5_000\)/, '엣지 쓰기 판정(requireSite) — 등록부 읽기 오류 판이 역행 동안 403 을 내지 않게');
  const rma = src('rma/agent.js');
  assert.match(rma, /if \(c && inRetryWindow\(Date\.now\(\), c\.at \+ CRED_CACHE_MS, CRED_CACHE_MS\)\) return/, 'RMA 자격 조회 — 회수한 자격을 역행 폭만큼 더 쓰지 않게');
  assert.match(rma, /if \(!inRetryWindow\(now, v\.at \+ CRED_CACHE_MS, CRED_CACHE_MS\)\) credCache\.delete\(k\)/, 'RMA 자격 정리 — 역행해도 비운다');
  assert.doesNotMatch(rma, /-\s*c\.at\s*</, '한쪽 비교가 남지 않았다');
  assert.match(src('security/secretScan.js'), /_last && inRetryWindow\(Date\.now\(\), _last\.at \+ 30_000, 30_000\)/);
});

// ── 화면 반증 11h회차(8d53ac65d 반증) ──
// N1: 메모리 안 경과(재진입 가드 · 실시간 조회 유휴 정지)는 단조 시계 — 11g 의 벽시계 당김은 '역행 뒤 바로잡힘' 에 멀쩡히 도는 회차의 가드를 놓았다(재현).
// N3 · 참고 4: 속성 꼴(.at) 기억 캐시 — 등록부 기억(vcInfo) · 서비스 상태 계획 · 시리얼 색인(강제 새로 고침 포함) · 월 저장소 집계.
const realPerfNow = performance.now.bind(performance);
let PO = 0;
const perfShift = (ms) => { PO = ms; performance.now = () => realPerfNow() + PO; };
const perfReal = () => { PO = 0; performance.now = realPerfNow; };
after(() => { perfReal(); });

test('11h N1 서비스 상태 재진입 가드 — 벽시계가 뒤로 · 바로잡힘 · 앞으로 튀어도 도는 회차를 지킨다 · 단조 경과가 상한을 넘을 때만 놓는다', () => quiet(async () => {
  const P = await import('../src/svcstatus/poller.js');
  const SVC = await import('../src/svcstatus/service.js');
  P._resetSvcStatusPollerForTest(); SVC._resetSvcStatusServiceForTest();
  let release; const hang = new Promise((r) => { release = r; });
  const empty = { targets: [], problems: [], sourceErrors: [] };
  const planDeps = { build: async () => { await hang; return empty; }, siteOwner: new Map(), corpOf: () => ({ key: '', label: '' }), mock: false };
  const runs = [];
  const call = async () => { const p = P.pollSvcStatusOnce({ planDeps }); runs.push(p); return Promise.race([p, new Promise((x) => setTimeout(() => x('started'), 40))]); };
  const t0 = realNow() + 7 * HOUR;
  try {
    clock(t0);
    assert.equal(await call(), 'started', '회차 A 시작(계획 계산 중)');
    clock(t0 - 2 * HOUR);
    assert.deepEqual(await call(), { ok: false, skipped: 'already-running' }, '2시간 역행 — 도는 회차를 지킨다');
    clock(t0 + 10_000);
    assert.deepEqual(await call(), { ok: false, skipped: 'already-running' }, '역행 뒤 바로잡힘(원래 + 10초) — 가드를 놓지 않는다(11g 당김: 놓고 겹쳐 띄웠다)');
    clock(t0 + 2 * HOUR);
    assert.deepEqual(await call(), { ok: false, skipped: 'already-running' }, '2시간 앞으로 튐 — 가드를 놓지 않는다(예전 벽시계: 놓았다)');
    assert.equal(P.svcStatusPollerStatus().stuckReleases, 0);
    perfShift(P.cycleMaxMs(60_000) + 1_000);
    assert.equal(await call(), 'started', '단조 경과가 상한을 넘었다 — 걸린 회차로 보고 놓는다');
    assert.equal(P.svcStatusPollerStatus().stuckReleases, 1);
  } finally {
    release(); perfReal(); real();
    await Promise.allSettled(runs);
    P._resetSvcStatusPollerForTest(); SVC._resetSvcStatusServiceForTest();
  }
}));

test('11h N1 Bareos 실시간 조회 — 유휴 정지는 단조 경과로(벽시계가 뒤로 가도 화면을 닫으면 멈춘다 · 앞으로 튀어도 보고 있으면 멈추지 않는다)', () => quiet(async () => {
  const { mock } = await import('node:test');
  const LV = await import('../src/bareos/liveStatus.js');
  LV._resetLiveForTest();
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    const t0 = realNow() + 8 * HOUR; clock(t0);
    LV.touchLive();
    assert.equal(LV.liveActive(), true, '화면이 열렸다 — 타이머가 돈다');
    clock(t0 + 3 * HOUR); mock.timers.tick(LV.LIVE_MS);
    assert.equal(LV.liveActive(), true, '벽시계가 3시간 앞으로 튀어도 보고 있으면 멈추지 않는다');
    perfShift(LV.LIVE_IDLE_MS - 1_000); LV.touchLive();   // 화면을 다시 봤다(타이머가 돌고 있어도 본 시각을 갱신해야 한다)
    perfShift(LV.LIVE_IDLE_MS + 1_000); mock.timers.tick(LV.LIVE_MS);
    assert.equal(LV.liveActive(), true, '다시 본 뒤로는 유휴 시한 안 — 멈추지 않는다(반증 11i R2 — 첫 본 시각만 세면 여기서 멈췄다)');
    clock(t0 - HOUR9); perfShift(2 * LV.LIVE_IDLE_MS); mock.timers.tick(LV.LIVE_MS);
    assert.equal(LV.liveActive(), false, '벽시계가 9시간 뒤로 가도 화면을 닫은 뒤 유휴 시한이 지나면 멈춘다(예전: 역행 폭만큼 Director 조회)');
  } finally { mock.timers.reset(); perfReal(); real(); LV._resetLiveForTest(); }
}));

test('11h N3 vCenter 정보 Linked Mode — 등록부 기억이 시계 역행 동안 읽기 오류의 빈 목록을 붙잡지 않는다(실제 라우트)', () => quiet(async () => {
  const F = CF('vcenters.json');
  const had = fs.existsSync(F) ? realRead(F) : null;
  fs.writeFileSync(F, JSON.stringify({ vcenters: [{ id: 'vcA', name: 'A', host: 'https://vca.corp.local' }] }));
  const { store } = await import('../src/store.js');
  const prevSnap = store.snapshot;
  store.snapshot = { ...(store.get() || {}), source: 'live', generatedAt: new Date().toISOString(), hosts: [], vms: [], datastores: [], alarms: [], vcenters: [{ id: 'vcA', name: 'A', status: 'connected' }] };
  const C = await import('../src/vcinfo/collect.js');
  const express = (await import('express')).default;
  const { registerVcInfo } = await import('../src/routes/api/vcInfo.js');
  const app = express(); app.use((req, _r, n) => { req.user = { username: 'adm', role: 'admin', scope: null }; n(); });
  const api = express.Router(); registerVcInfo(api); app.use('/api', api);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const get = async () => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/vcenter-info/linked?vcenterId=vcA`); const b = await r.json(); return b.nodes?.[0]?.portal?.id ?? null; };
  const t0 = realNow() + 9 * HOUR;
  try {
    clock(t0);
    C.putFromEdge('vcA', { linked: { at: t0, domain: 'vsphere.local', nodes: [{ node: 'vca.corp.local', type: 'vcenter', partners: [] }], replication: [] } }, 'edge-a');
    failing.add(F);
    assert.equal(await get(), null, '시험 전제: 등록부 읽기 오류 — 짝을 못 짓는다(빈 목록 기억)');
    failing.delete(F);
    clock(t0 + 10_000);
    assert.equal(await get(), null, '시한(30초) 안 — 예전 판(디스크를 보지 않는다)');
    clock(t0 - HOUR9);
    assert.equal(await get(), 'vcA', '역행 즉시 다시 읽는다(예전: 역행 + 1시간에도 짝 없음 — 재현)');
  } finally {
    failing.delete(F); real(); srv.close(); store.snapshot = prevSnap;
    if (had != null) fs.writeFileSync(F, had); else fs.rmSync(F, { force: true });
  }
}));

test('11h 참고 4 서비스 상태 계획 캐시 — 시계가 뒤로 가면 곧바로 다시 계산 · 15초 안에는 그대로', () => quiet(async () => {
  const SVC = await import('../src/svcstatus/service.js');
  SVC._resetSvcStatusServiceForTest();
  let n = 0;
  const deps = { build: async () => { n += 1; return { targets: [], problems: [], sourceErrors: [] }; }, siteOwner: new Map(), corpOf: () => ({ key: '', label: '' }), mock: false };
  const t0 = realNow() + 10 * HOUR;
  try {
    clock(t0); await SVC.getPlan({ deps }); assert.equal(n, 1);
    clock(t0 + 5_000); await SVC.getPlan({ deps }); assert.equal(n, 1, '시한 안 — 재사용');
    clock(t0 - HOUR9); await SVC.getPlan({ deps }); assert.equal(n, 2, '역행 즉시 다시 계산');
  } finally { real(); SVC._resetSvcStatusServiceForTest(); }
}));

test('11h 참고 4 시리얼 색인 — 역행하면 곧바로 다시 만든다 · 강제 새로 고침 스로틀도 역행 폭만큼 막지 않는다', () => quiet(async () => {
  const SL = await import('../src/insights/serialLookup.js');
  SL._resetForTest();
  const t0 = realNow() + 11 * HOUR;
  try {
    clock(t0); const a = SL.serialIndex(null);
    clock(t0 + 5_000); assert.equal(SL.serialIndex(null), a, '시한 안 — 재사용');
    assert.equal(SL.serialIndex(null, { force: true }), a, '강제 새로 고침 최소 간격 안 — 재사용(스로틀)');
    clock(t0 - HOUR9); const b = SL.serialIndex(null);
    assert.notEqual(b, a, '역행 즉시 다시 만든다');
    clock(t0 - HOUR9 + 1_000); assert.equal(SL.serialIndex(null, { force: true }), b, '시험 전제: 새 판 기준 스로틀');
    clock(t0 - 2 * HOUR9); assert.notEqual(SL.serialIndex(null, { force: true }), b, '강제 새로 고침 — 역행하면 막지 않는다(예전: 역행 폭만큼 ?refresh=1 무시)');
  } finally { real(); SL._resetForTest(); }
}));

test('11h 소스: 속성 꼴 시한(엣지 이름 · 월 저장소 집계)은 공용 판정 · 단조 시계 자리에 벽시계가 돌아오지 않는다', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const src = (rel) => stripComments(realRead(new URL(`../src/${rel}`, import.meta.url), 'utf8'));
  assert.match(src('routes/central.js'), /if \(!c\.set \|\| !inRetryWindow\(now, c\.at \+ 5_000, 5_000\)\)/, '엣지 이름 기억(/fleet 검증) — 역행 동안 미검증으로 굳지 않게');
  assert.match(src('bmusage/monthStore.js'), /const fresh = _counts && inRetryWindow\(Date\.now\(\), _counts\.at \+ COUNT_CACHE_MS, COUNT_CACHE_MS\);/, '월 저장소 집계 — 역행해도 다시 센다');
  const sv = src('svcstatus/poller.js');
  assert.match(sv, /performance\.now\(\) - _startedMono <= cycleMaxMs\(settings\.intervalMs\)/); assert.match(sv, /_startedMono = performance\.now\(\);/);
  assert.doesNotMatch(sv, /_startedAt/, '벽시계 기준 시각이 남지 않았다');
  const lv = src('bareos/liveStatus.js');
  assert.match(lv, /performance\.now\(\) - _touchedAt > LIVE_IDLE_MS/); assert.match(lv, /_touchedAt = performance\.now\(\);/);
  assert.doesNotMatch(lv, /Date\.now\(\) - _touchedAt|_touchedAt = now/, '벽시계가 돌아오지 않았다');
});

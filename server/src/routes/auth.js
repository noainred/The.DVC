import { Router } from 'express';
import { config } from '../config.js';
import { authenticate, signToken, verifyToken, authMiddleware, requireEnrolled, requireRole, getUser, beginTotpEnroll, confirmTotpEnroll, setupState, adShadowBlockOf, otpSeedUnreadableOf, loginTokenExpSec, extendTokenExpSec, revokeTokenSession, touchSessionActivity, noteIssuedSession, resolveTokenUser, activeSessionKeyOf, legacySessionKeyOf } from '../auth/auth.js';
import { otpEnrolled, requireCurrentOtp, selfRebindVerified, clearSelfRebind } from '../auth/otpRebind.js';   // 19회차 A-2 · 20회차 F1 — 판정 하나
import { roleToolsDenied, effectiveToolAccess, userPermissions } from '../auth/permissions.js';
import { loadAdConfig, saveAdConfig, testAd, adTransportStatus } from '../auth/ad.js';
import { requireSettingsOwner, fullScopeOnlyWith } from './admin/shared.js';
import { logAudit } from '../audit.js';
import { recordPortalLoginFail } from '../security/loginStore.js';
import { recordLoginSuccessEvent } from '../security/loginHistory.js'; // v2.912: 설정 › 로그 › 최근 로그인 · 로그인 횟수
import { loadSessionSecurity, singleSessionRequired } from '../security/securitySettings.js';
import { newSessionId, setActiveSession, clearActiveSessionIf } from '../auth/sessions.js';
import { checkLoginAllowed, recordLoginFailure, recordLoginSuccess } from '../security/loginRateLimit.js';
import { wrapAsyncRouter } from '../util/asyncRoute.js';
import { clientIp } from '../util/rateLimit.js';   // v2.503: 잠금 출발지 판정을 전역 레이트리밋과 통일(trust proxy 규약)
import { createDenyAuditGate, foldedNote } from '../util/denyAuditGate.js';
import { loadUsageSettings, noticeText, userKeyOf } from '../usage/settings.js'; // v2.913 기능 사용 추적 — 로그인 고지 · 화면 추적기 켜짐
import { isDemoGuest } from '../auth/demoGuest.js';
const loginFailGate = createDenyAuditGate();
const loginBlockedGate = createDenyAuditGate();

/** 19회차 A-1: 진행 중 로그인 인증(계정 소문자 → 건수 · 출발지 → 건수). 끝나면 finally 가 지운다. */
const _inflightUser = new Map();
const _inflightIp = new Map();
// 출발지당 동시 인증. 로컬 인증은 동기라 겹치지 않는다 — ⚠ 리버스 프록시 뒤인데 TRUST_PROXY 가 없으면 모든 사용자가 한 출발지라
//   **포탈 전체의 동시 AD 로그인이 8건**으로 묶인다(9번째는 429 — 잠시 뒤 다시). 그 배포는 TRUST_PROXY 를 켤 것(20회차 반증 F7).
const LOGIN_INFLIGHT_PER_IP = 8;

export const authRouter = Router();
// v2.574 BUG-03: express 4 는 async 핸들러의 throw 를 잡지 않아 그 요청이 **응답 없이
// 매달린다**(소켓 fd 가 잡힌다). 라우트를 등록하기 **전에** 감싸 전역 에러 핸들러로 보낸다.
// ⚠ 라우트 등록보다 아래로 옮기지 말 것 — 그 뒤에 등록된 것만 보호된다.
wrapAsyncRouter(authRouter);

// Whether auth is required at all, and whether AD login is enabled (UI hint).
// 유휴 자동 로그아웃 설정도 함께 내려 클라이언트가 그 시간으로 타이머를 건다(비밀 아님).
authRouter.get('/config', (_req, res) => {
  const ad = loadAdConfig();
  const sec = loadSessionSecurity();
  // setupState: 초기 구축 중이면 로그인 화면이 '최초 관리자 비밀번호 파일 경로'를 안내한다
  // (비밀번호 값이 아니라 경로만 — 이미 문서에 공개된 고정 위치).
  // ⚠ settingsOwners(설정 소유 '계정명' 목록)는 여기에 싣지 않는다 — 미인증 응답이라
  // 공격자에게 유효 관정 계정명을 알려주는 열거 단서가 된다(감사 C1 후속). 프론트의 '설정' 탭
  // 노출 판단은 인증 후 /auth/me 의 isSettingsOwner 불리언을 쓴다(서버는 requireSettingsOwner 로 강제).
  res.json({
    authEnabled: config.auth.enabled, adEnabled: Boolean(ad.enabled && ad.url),
    idleLogoutEnabled: sec.idleLogoutEnabled, idleLogoutMin: sec.idleLogoutMin,
    // 세션 만료 경고·연장(v2.428) — 값 자체는 비밀이 아니고, 클라이언트가 이 값으로 경고 타이머를
    // 건다. 실제 만료 판정은 서버(토큰 exp)가 소유하므로 클라이언트가 이 값을 조작해도
    // 세션이 길어지지 않는다(경고를 늦게 볼 뿐).
    sessionWarnEnabled: sec.sessionWarnEnabled, sessionWarnMin: sec.sessionWarnMin,
    sessionExtendMin: sec.sessionExtendMin, sessionMaxHours: sec.sessionMaxHours,
    // v2.913 기능 사용 추적 고지(설정 › 사용자 › 기능 사용 현황) — 켜져 있고 고지가 켜져 있을 때만 **문구 하나**를 싣는다.
    //   계정명 · 수치는 넣지 않는다(미인증 응답 — 계정 열거 단서 금지).
    ...usageNoticeField(),
    ...setupState(),
  });
});

const USERNAME_MAX = 256;
authRouter.post('/login', async (req, res) => {
  const { username, password } = req.body || {};
  // 문자열만 허용 — 객체/배열이 오면 String() 강제변환으로 "[object Object]" 같은 값이 인증에
  // 쓰이는 사고를 막는다(특수문자 자체는 어떤 것이든 그대로 통과).
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'username and password are required' });
  }
  // v2.600 T2600-01: 계정명 길이 상한 — 무인증 경로라 전역 본문 한도(1MB)까지 받아 900KB 짜리 이름이 잠금 키·
  // 감사 로그·loginStore 에 그대로 남았다. 인증·잠금·기록 전에 거절한다(AD UPN 도 256자를 넘지 않는다).
  if (username.length > USERNAME_MAX) {
    return res.status(400).json({ error: `username too long (max ${USERNAME_MAX})` });
  }
  // 출발지는 `clientIp(req)` 로 정한다(v2.503, 감사 S2): **`trust proxy` 가 설정된 배포에서만** XFF 기반
  // `req.ip` 를 쓰고, 아니면 실제 peer 를 쓴다 — XFF 를 무조건 믿으면 스푸핑으로 잠금을 무력화할 수 있고, 반대로 peer 로
  // 고정하면 리버스 프록시 뒤에서 **전 사용자가 한 키를 공유**해 v2.500 의 계정 무관 카운터가 전체 로그인 잠금으로 번진다.
  // 전역 레이트리밋(util/rateLimit.js)과 같은 규약을 쓴다(v2.428 에서 같은 결함을 고쳤다).
  // ⚠ v2.689(B2): 감사·활성 세션·로그인 실패 분석(loginStore)의 `ip` 도 **같은 값**이다. 예전에는 TRUST_PROXY 와 무관하게
  //   XFF 원문 첫 조각을 `ip` 로 썼다 — 무인증 요청이 `X-Forwarded-For` 한 줄로 감사·공격 분석의 IP 를 타인 IP·요청마다 다른 값으로
  //   위조할 수 있었다(형제 auditMiddleware 는 이미 clientIp 였다). 원문 XFF 는 64자로 잘라 별도 필드 `xff` 로만 남긴다(판정에 안 쓴다).
  const gateIp = clientIp(req);
  const ip = gateIp;
  const xffRaw = req.headers['x-forwarded-for'];
  // 65자까지만 넘긴다 — audit.js 가 64자에서 자르고 '잘림' 표지를 붙인다(조용한 절단 금지).
  const xff = xffRaw == null ? '' : String(Array.isArray(xffRaw) ? xffRaw.join(',') : xffRaw).slice(0, 65);

  // 무차별 대입 방어: peer+계정 잠금 상태면 인증 시도 자체를 막는다.
  const gate = checkLoginAllowed(gateIp, username);
  if (gate.blocked) {
    // v2.583(감사 확정): 잠긴 뒤의 시도는 공격자에게 비용이 없다 — 출처당 1분에 한 줄로 합친다(util/denyAuditGate.js).
    const sum = loginBlockedGate(gateIp);
    if (sum.write) logAudit({ user: username, action: '로그인 차단(잠금)', detail: `${gate.retryAfterSec}s${foldedNote(sum.folded)}`, ip, xff });
    return res.status(429).set('Retry-After', String(gate.retryAfterSec))
      .json({ error: `로그인 시도가 일시적으로 잠겼습니다. ${gate.retryAfterSec}초 후 다시 시도하세요.` });
  }

  // 전체 점검 19회차 A-1(재현): 잠금은 인증 **전**에 보고 실패는 인증이 **끝난 뒤** 센다 — AD bind 를 기다리는 동안 같은 계정 · 출발지의
  //   동시 요청이 모두 검사를 통과해 DC 까지 갔다(동시 200건 → bind 200회, 설계 한도 8회). 진행 중 인증을 **계정당 1건 · 출발지당
  //   LOGIN_INFLIGHT_PER_IP 건**으로 묶는다 — 넘치면 인증하지 않고 429(실패로 세지 않는다 — 정상 사용자의 두 번 클릭이 잠금을 부르지 않게).
  //   로컬 계정 인증은 동기라 겹치지 않는다(이 묶음은 AD 처럼 기다리는 인증에서만 걸린다).
  // 20회차 반증 F6: 같은 AD 계정의 표기 변형(kim · KIM · kim@corp.local · CORP\kim)이 따로 세이지 않게 도메인 앞뒤를 떼고 비교한다(묶음 키만 — 잠금 키는 그대로)
  const ukey = username.trim().toLowerCase().replace(/^[^\\]*\\/, '').replace(/@.*$/, '') || username.toLowerCase();
  if ((_inflightUser.get(ukey) || 0) >= 1 || (_inflightIp.get(gateIp) || 0) >= LOGIN_INFLIGHT_PER_IP) {
    const sum = loginBlockedGate(gateIp);
    if (sum.write) logAudit({ user: username, action: '로그인 보류(진행 중 인증)', detail: `같은 계정 · 출발지의 로그인 확인이 진행 중${foldedNote(sum.folded)}`, ip, xff });
    return res.status(429).set('Retry-After', '2').json({ error: '같은 계정(또는 출발지)의 로그인 확인이 진행 중입니다. 잠시 후 다시 시도하세요.' });
  }
  _inflightUser.set(ukey, (_inflightUser.get(ukey) || 0) + 1);
  _inflightIp.set(gateIp, (_inflightIp.get(gateIp) || 0) + 1);
  let user;
  try { user = await authenticate(username, password); }
  finally {
    const du = (_inflightUser.get(ukey) || 1) - 1; if (du > 0) _inflightUser.set(ukey, du); else _inflightUser.delete(ukey);
    const di = (_inflightIp.get(gateIp) || 1) - 1; if (di > 0) _inflightIp.set(gateIp, di); else _inflightIp.delete(gateIp);
  }
  if (!user) {
    const lk = recordLoginFailure(gateIp, username);
    // v2.682 R3A-05: 같은 이름 로컬 계정 때문에 AD 를 시도하지 않은 실패면 감사 detail 에 그 사유를 남긴다(응답은 그대로 — 계정 열거 단서 금지).
    let shadow = '';
    try { const sb = adShadowBlockOf(username); if (sb && Date.now() - sb.at < 10_000) shadow = ` · ${sb.reason}`; } catch { /* */ }
    // 보안 잔여 11-27 M3: 복호하지 못한 OTP 시드 때문의 실패면 감사 detail 에 그 사유(응답은 그대로 'invalid credentials').
    try { const su = otpSeedUnreadableOf(username); if (su && Date.now() - su.at < 10_000) shadow += ` · ${su.reason}`; } catch { /* */ }
    // 잠금을 **발동시킨** 줄은 항상 남긴다. 그 밖의 실패는 출처당 1분에 한 줄 + 합친 개수(감사 이력 밀어내기 방지).
    if (lk.locked) logAudit({ user: username, action: '로그인 실패(잠금 발동)', detail: shadow.replace(/^ · /, '') || undefined, ip, xff });
    else { const sum = loginFailGate(gateIp); if (sum.write) logAudit({ user: username, action: '로그인 실패', detail: (foldedNote(sum.folded) + shadow).replace(/^ · /, ''), ip, xff }); }
    try { recordPortalLoginFail({ username, ip, reason: 'invalid credentials' }); } catch { /* */ }
    if (lk.locked) {
      return res.status(429).set('Retry-After', String(lk.retryAfterSec))
        .json({ error: `로그인 실패가 많아 일시적으로 잠겼습니다. ${lk.retryAfterSec}초 후 다시 시도하세요.` });
    }
    return res.status(401).json({ error: 'invalid credentials' });
  }

  recordLoginSuccess(gateIp, username);
  // 로컬 계정 토큰에는 src/tv(tokenVersion)를 실어 서버측 폐기(비번/역할 변경 시 즉시 무효)를
  // 가능하게 한다(감사 M5). AD 계정은 src:'ad' + 정책 epoch(ep) — AD 를 끄거나 역할 매핑을 바꾸면
  // 그 전에 발급된 AD 토큰이 무효가 된다(2026-10-09 검토 S-08). 역할은 다음 로그인에 다시 정해진다.
  const local = user.source === 'local' ? getUser(user.username) : null;
  const isAd = user.source === 'ad';
  // 세션 ID(sid)는 **모든 로그인**에 발급한다(2026-10-09 검토 S-05) — 서버 로그아웃·유휴 판정·열린 장기 연결 폐기가
  // 세션 단위로 동작하려면 식별자가 필요하다(다중 세션 허용 상태에서도 그 세션만 끊는다).
  // 단일 세션 강제(ID 공유 금지, v2.280)는 예전 그대로 '강제 대상일 때만' 활성 세션으로 등록한다 — 이 등록이 같은 계정의
  // 이전 세션 sid 를 덮어써(최신 로그인 우선) 이전 토큰이 resolveTokenUser 에서 무효가 된다.
  // v2.294: 판정은 singleSessionRequired 하나로(resolveTokenUser 와 동일 함수 — 발급/검사 쌍 유지).
  // 내장 데모 계정(local.demo)은 '설정 › 세션 보안'의 Demo 중복 접속 모드에 따라 전역과 독립 판정:
  // 'allow'=중복 허용(전역 단일세션이어도 미등록·미검사), 'single'=데모만 단일 세션, 미설정=전역 따름.
  const sid = newSessionId();
  const single = singleSessionRequired(!!local?.demo);
  // S-06: 최초 토큰에도 총 상한(sessionMaxHours, AD 는 AD 세션 상한까지)을 적용한다 — 예전에는 연장에서만 적용돼
  //   연장하지 않는 것만으로 상한을 넘겨 쓸 수 있었다. 계산은 auth.js loginTokenExpSec(sessionPolicy.js) 하나.
  const exp = loginTokenExpSec({ isAd });
  const claims = { sub: user.username, role: user.role, name: user.name, ...(local ? { src: 'local', tv: local.tokenVersion || 0 } : {}), ...(isAd ? { src: 'ad', ep: user.adEpoch } : {}), sid };
  const token = signToken(claims, { exp });
  if (single) setActiveSession(user.username, sid, { at: Date.now(), ip, key: activeSessionKeyOf(user.username, !!local), legacyKeyOf: legacySessionKeyOf });   // 157회차: AD 는 표기 변형을 접은 키(kim · KIM · CORP\\kim 이 한 자리)
  noteIssuedSession({ sub: user.username, sid, exp });
  logAudit({ user: user.username, action: '로그인', detail: `${user.role}${single ? ' · 단일세션' : ''}${user.mustEnrollOtp ? ' · OTP 등록 필요(등록 전용 세션)' : ''}`, ip, xff });
  // 로그인 기록(감사 로그는 줄 수 상한으로 잘려 기간 집계에 못 쓴다 — security/loginHistory.js 머리말). 기록 실패가 로그인을 막지 않는다.
  try { recordLoginSuccessEvent({ user: user.username, ip, role: user.role, src: user.source === 'ad' || user.source === 'local' ? user.source : '' }); } catch { /* best effort */ }
  // 로그인 직후에도 프론트가 메뉴를 바로 게이팅할 수 있게 권한/scope 를 함께 내려준다.
  // mustEnrollOtp 이면 프론트는 OTP 등록 화면에 고정된다(서버도 requireEnrolled 로 차단).
  const { adEpoch: _adEpoch, ...userOut } = user; // 정책 epoch 는 토큰에만 싣는다(응답에는 필요 없다)
  const enriched = {
    ...userOut,
    permissions: userPermissions(user),   // v2.643: super_admin·admin 행(CSV) 반영 — 판정은 userPermissionSet 하나
    /*
     * ⚠⚠ **사용자 재정의를 반영한 유효값**이다(v2.555). `roleToolsDenied(role)` 로 되돌리면
     *   '이 사용자만 스토리지' 설정이 화면에 반영되지 않아 **숨겨야 할 메뉴가 그대로 보인다**.
     *   `toolsAllowed` 가 배열이면 **그 목록만** 허용이라는 뜻이고(웹 `toolAllowed` 가 그렇게
     *   판정한다), `null` 이면 기존 거부목록 방식이다 — 서버가 전체 도구 목록을 **추측하지
     *   않는다**(추측하면 새로 추가된 도구가 조용히 새어 나간다).
     */
    ...toolFields(user),
    // username 만으로 판정 — 표시이름(name)은 admin 이 변경 가능한 값이라 권한 축에서 제외한다
    // (routes/admin/shared.js requireSettingsOwner 주석 참고: 4차 재감사에서 승계 우회 재현).
    // v2.744(감사 후속 FB-3): 판정은 ownerFields 한 곳(/auth/me 와 같은 함수 — 아래 머리말).
    ...ownerFields({ ...user, scope: local ? local.scope : user.scope }),
    // v2.913 기능 사용 추적 — /auth/me 와 같은 함수(로그인 직후에도 추적기가 바로 선다).
    ...usageTrackField(user),
    // 서비스 허브 주소는 인증 후에만 — 미인증 응답에 내부 호스트를 노출하지 않는다.
    serviceHubUrl: config.serviceHubUrl || '',
    // 설정 연동 1회차 P1: 쓰기 범위(writeVcenters)도 — /auth/me(normalizedScope)와 같은 모양. 화면의 '전체 범위' 판정(svcmonAccess)이 로그인 직후에도 쓰기 범위를 본다.
    scope: (local && local.scope) ? { vcenters: local.scope.vcenters || [], regions: local.scope.regions || [], writeVcenters: Array.isArray(local.scope.writeVcenters) ? local.scope.writeVcenters : [] } : { vcenters: [], regions: [], writeVcenters: [] },
  };
  res.json({ token, user: enriched });
});

/**
 * 응답에 싣는 설정 소유자 필드(v2.744 감사 후속 FB-3) — 로그인과 /auth/me 가 **같은 함수**로 만든다.
 *  · isSettingsOwner — '설정' 메뉴 노출(소유자 목록에 username 이 있는가). **뜻을 바꾸지 않는다**: 웹은 이 값 하나로 설정 탭 전체를
 *    숨기는데(App.jsx ownerOnly), 설정 탭에는 범위 관리자가 쓸 수 있는 화면(범위 안 사용자 관리 · 범위 병합 설정)이 함께 있다.
 *    범위 계정이면 거짓으로 바꾸면 그 화면들까지 통째로 사라진다(세션 보안 화면 문구도 '이 계정으로 로그인했을 때만 설정이 보입니다').
 *  · settingsOwnerTier — 소유자 등급 라우트(requireSettingsOwner — 세션 보안·자격증명 저장 방식·백업·메일·공유 중앙 토큰 등)를
 *    **실제로 통과하는가**(v2.744 AUTHZ-02: 소유자 + 전체 범위). 판정을 복제하지 않으려고 그 미들웨어를 그대로 불러 결과만 본다 —
 *    화면은 이 값으로 소유자 등급 화면·버튼을 잠근다(소유자이지만 범위 계정이면 isSettingsOwner true · settingsOwnerTier false).
 *    6회차 A1: 쓰기 판정으로 묻는다 — 조회는 무제한이고 쓰기 범위만 일부인 소유자도 false(쓰기 라우트가 403 이라 버튼을 잠그는 것이 맞다).
 *    결정 반영(2026-11-19 ①): 게이트가 메서드와 무관하게 조회 ∧ 쓰기 전체를 보므로 이 값은 소유자 등급 GET 화면에도 같은 답이다.
 */
function ownerFields(user) {
  const owners = (() => { try { return loadSessionSecurity().settingsOwners || []; } catch { return []; } })();
  const isSettingsOwner = !config.auth.enabled || owners.includes(user?.username); // username 만(위 주석 참고)
  let settingsOwnerTier = false;
  const sink = { status() { return sink; }, json() { return sink; } };
  // 6회차 A1: 쓰기 메서드로 묻는다 — 쓰기 범위가 일부 법인인 소유자는 false(결정 반영 2026-11-19 ①: 소유자 등급 GET 도 403 이라 메서드와 무관하게 같은 답).
  try { requireSettingsOwner({ user, method: 'POST' }, sink, () => { settingsOwnerTier = true; }); } catch { settingsOwnerTier = false; }
  return { isSettingsOwner, settingsOwnerTier };
}

/**
 * 응답에 싣는 도구 접근 필드(v2.555) — **한 곳에서 만든다**. 로그인과 `/auth/me` 가 각자
 * 만들면 한쪽만 고쳐져 '로그인 직후에는 숨는데 새로고침하면 보인다' 같은 상태가 생긴다.
 */
function toolFields(user) {
  const a = effectiveToolAccess({ username: user?.username, role: user?.role });
  return {
    toolsDenied: a.denied,
    // ⚠ `allowed` 가 `null` 이면 키를 **빈 배열로 두지 말 것** — 웹이 '전부 차단' 으로 읽는다.
    toolsAllowed: Array.isArray(a.allowed) ? a.allowed : null,
    toolMode: a.mode,
  };
}

// Returns the current user when a valid token is presented.
/** /auth/config 의 고지 칸 — 못 읽으면 싣지 않는다(설정은 꺼짐으로 읽힌다). */
function usageNoticeField() {
  try {
    const s = loadUsageSettings();
    return s.enabled && s.noticeEnabled ? { usageNotice: noticeText(s) } : {};
  } catch { return {}; }
}
/** /auth/me · 로그인 응답의 화면 추적기 칸 — 꺼짐 · 데모 계정 · 제외 계정이면 enabled:false(화면이 신호를 만들지 않는다 — 서버도 버린다). */
function usageTrackField(user) {
  try {
    const s = loadUsageSettings();
    const uk = userKeyOf(user?.username);
    const excluded = (s.excluded || []).some((e) => userKeyOf(e) === uk);
    return { usageTrack: { enabled: !!s.enabled && !isDemoGuest(user) && !excluded, idleMin: s.idleMin } };
  } catch { return { usageTrack: { enabled: false, idleMin: 5 } }; }
}

authRouter.get('/me', authMiddleware, (req, res) => {
  const u = getUser(req.user.username);
  // permissions: 현재 매트릭스 기준 '내 기능 권한'(프론트 메뉴/버튼 게이팅용, 매 조회 시 최신 반영).
  // scope: 볼 수 있는 vCenter/리전 제한(빈 배열 = 전체).
  // isSettingsOwner: '설정' 탭 노출 여부(계정명 목록 대신 불리언만 — 열거 단서 제거).
  // settingsOwnerTier(v2.744 감사 후속 FB-3): 소유자 등급 라우트를 실제로 통과하는가(소유자 + 전체 범위) — ownerFields 머리말.
  res.json({ user: { ...req.user, totpEnabled: !!u?.totpEnabled, local: !!u, permissions: userPermissions(req.user), ...toolFields(req.user), ...ownerFields(req.user), ...usageTrackField(req.user), serviceHubUrl: config.serviceHubUrl || '' } });
});

/**
 * 세션 연장(v2.428) — "계속 사용 중입니다" 클릭.
 *
 * 왜 필요한가: 토큰 수명(AUTH_TOKEN_TTL, 기본 8시간)이 끝나면 작업 중이어도 예고 없이 로그아웃된다.
 * 만료 N분 전에 물어보고, 사용자가 확인하면 만료를 M분 미룬 **새 토큰**을 발급한다.
 *
 * 보안 경계(되돌리지 말 것):
 *  1. **경고 창 안에서만 허용**한다. 아니면 클라이언트가 로그인 직후부터 연장을 반복 호출해
 *     만료를 무한정 밀어 올릴 수 있다(정책 무력화). 창 밖 호출은 409 로 거절한다.
 *  2. 새 만료는 `지금 + M분`이 아니라 **`기존 만료 + M분`**이다. 사용자가 이해하는 '연장'이
 *     그것이고, 지금 기준으로 잡으면 경고 시점(만료 10분 전)에 눌렀을 때 실제로는 50분만 늘어난다.
 *  3. `sessionMaxHours`(0=무제한)로 **원래 로그인 시각(`lt`) 기준 총 상한**을 강제한다. 상한에 걸리면
 *     그 지점까지만 늘리고 `capped:true` 를 알린다(조용히 무시하지 않는다).
 *     ⚠ v2.689(B4): 예전에는 `iat` 기준이었는데 연장 토큰의 iat 는 '직전 연장 시각' 이라 연장할 때마다
 *     상한이 앞으로 밀렸다(연쇄 연장으로 무기한 유지). 로그인 때 찍힌 `lt` 를 그대로 승계한다 —
 *     `lt` 가 없는 구버전 토큰만 iat 로 폴백한다.
 *  5. `requireEnrolled` — OTP 등록 전용 세션은 /me·/totp/* 만 쓸 수 있다(v2.689 B5).
 *  4. 페이로드는 원본 토큰의 클레임을 그대로 승계한다 — 특히 `sid`(단일 세션)와 `tv`(토큰 버전).
 *     여기서 새 sid 를 발급하면 다른 기기의 세션을 밀어내고, tv 를 빼면 폐기된 토큰이 되살아난다.
 *     role/name 도 토큰이 아니라 resolveTokenUser 가 매 요청 레코드에서 다시 읽으므로 승계로 충분하다.
 */
authRouter.post('/extend', authMiddleware, requireEnrolled, (req, res) => {
  if (!config.auth.enabled) return res.json({ ok: true, disabled: true }); // 인증 off면 만료 개념이 없다
  const raw = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const payload = raw && verifyToken(raw);
  if (!payload || !payload.exp) return res.status(401).json({ ok: false, reason: '토큰이 유효하지 않습니다.' });

  const sec = loadSessionSecurity();
  if (!sec.sessionWarnEnabled) return res.status(409).json({ ok: false, reason: '세션 연장이 비활성화되어 있습니다.' });

  const now = Math.floor(Date.now() / 1000);
  const warnSec = Math.max(1, Number(sec.sessionWarnMin) || 10) * 60;
  const extendSec = Math.max(1, Number(sec.sessionExtendMin) || 60) * 60;

  // (1) 경고 창 밖 호출 거절 — 무한 연장 차단.
  if (payload.exp - now > warnSec) {
    return res.status(409).json({
      ok: false, reason: '아직 연장할 수 없습니다(만료 임박 시에만 연장 가능).',
      expiresAt: payload.exp * 1000, warnMin: sec.sessionWarnMin,
    });
  }

  // (2) 기존 만료 기준으로 연장. (3) 총 상한이 있으면 그 지점까지만 — 계산은 auth.js extendTokenExpSec(sessionPolicy.js) 하나.
  //   총 상한 = 원래 로그인 시각(lt) + min(sessionMaxHours, AD 면 AD 세션 상한). 최초 발급·검사와 같은 함수 계열이다.
  const ext = extendTokenExpSec(payload, extendSec, now);
  const nextExp = ext.exp;
  const capped = ext.capped;
  const capH = ext.hardLimit != null ? Math.round((ext.hardLimit - ext.loginAt) / 360) / 10 : 0;
  if (ext.hardLimit != null && nextExp <= now) {
    return res.status(409).json({ ok: false, reason: `세션 총 상한(${capH}시간)에 도달해 더 연장할 수 없습니다. 다시 로그인하세요.`, capped: true });
  }

  // (4) 클레임 승계 — sid/tv/ep 를 반드시 유지한다.
  const { sub, role, name, src, tv, sid, ep } = payload;
  const token = signToken(
    { sub, role, name, ...(src === 'local' ? { src, tv } : {}), ...(src === 'ad' ? { src, ep } : {}), ...(sid ? { sid } : {}), lt: ext.loginAt },
    { exp: nextExp },
  );
  // '계속 사용 중입니다' 클릭은 명시적인 사용자 활동이다(S-05 서버측 유휴).
  noteIssuedSession({ sub, sid, exp: nextExp });
  logAudit({ user: req.user?.username, action: '세션 연장', target: `${sec.sessionExtendMin}분`, detail: capped ? `총 상한(${capH}h)까지만 연장` : `만료 ${new Date(nextExp * 1000).toISOString()}` });
  res.json({ ok: true, token, expiresAt: nextExp * 1000, extendedMin: sec.sessionExtendMin, capped });
});

/**
 * 로그아웃(2026-10-09 검토 S-05) — **이 세션을 서버에서 폐기**한다. 예전에는 브라우저가 토큰을 지우는 것뿐이라 복사해 둔
 * 토큰이 만료까지 계속 통과했다(이 라우트가 없었다).
 *  · 단일 세션 강제 여부와 무관하게 그 세션(sid)만 폐기한다 — 같은 계정의 다른 기기 세션은 그대로다.
 *  · 폐기는 파일에 남아 재시작 후에도 유지되고, resolveTokenUser(HTTP·WS 공통)가 거부한다. 열린 SSH·RDP 연결에도 이벤트를 낸다.
 *  · requireEnrolled 를 붙이지 않는다 — OTP 등록 전용 세션도 로그아웃할 수 있어야 한다.
 *  · 이미 무효인 토큰은 authMiddleware 가 401 로 돌려준다(폐기할 것이 없다 — 화면은 그래도 로그아웃을 진행한다).
 */
authRouter.post('/logout', authMiddleware, (req, res) => {
  if (!config.auth.enabled) return res.json({ ok: true, disabled: true });
  const raw = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const r = revokeTokenSession(raw, { reason: 'logout' });
  if (!r.ok) return res.status(401).json({ ok: false, reason: '토큰이 유효하지 않습니다.' });
  if (r.sid) clearActiveSessionIf(r.username, r.sid, { key: activeSessionKeyOf(r.username, r.source === 'local') });
  logAudit({ user: req.user?.username, action: '로그아웃', detail: r.kind === 'session' ? '세션 폐기' : '토큰 폐기(구버전 토큰)', ip: clientIp(req) });
  res.json({ ok: true, revoked: r.kind });
});

/**
 * 사용자 활동 신호(2026-10-09 검토 S-05) — 서버측 유휴 만료의 기준. 웹이 키보드·마우스 활동이 있을 때 스로틀해(최대 분당 1회) 보낸다.
 * 자동 폴링은 활동이 아니다(그래서 별도 신호다). 이미 유휴 만료·폐기된 세션은 401 — 되살리지 않는다(아래 ⚠ — resolveTokenUser 로 직접 판정).
 * requireEnrolled 를 붙이지 않는다(OTP 등록 화면에서 QR 을 보는 동안에도 세션이 살아 있어야 한다).
 */
// ⚠ authMiddleware 를 쓰지 않고 같은 판정(resolveTokenUser — touchSessionActivity 안)을 직접 한다: authMiddleware 는 mock 모드
//   데모 계정의 상태 변경 요청을 SAFE_ACTIONS 로 거르는데, 활동 신호는 데이터를 바꾸지 않는 세션 관리(로그아웃·연장과 같은 부류)라
//   막히면 데모 계정이 활동 중에도 서버 유휴로 끊긴다. 토큰이 무효면 401 이다(인증은 그대로).
authRouter.post('/activity', (req, res) => {
  if (!config.auth.enabled) return res.json({ ok: true, disabled: true });
  const raw = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!raw || !resolveTokenUser(raw)) return res.status(401).json({ error: 'unauthorized' });
  const noted = touchSessionActivity(raw);
  res.json({ ok: true, noted });
});

// Self-service TOTP (Google Authenticator) enrollment for the current local user.
// actor = 대상과 동일(본인) → totpRebindDenied 통과. 수퍼관리자의 폰 교체 재등록 경로다.
// v2.680(감사 C-03): 이름이 아니라 로컬 토큰인지(authSrc)로 판정 — AD 세션이 같은 이름의 로컬 계정(예: super_admin)에 OTP 를 묶지 못하게.
const LOCAL_ONLY = { ok: false, reason: '로컬 계정만 OTP를 등록할 수 있습니다. (AD 계정 제외)' };
// v2.771(점검 R6-F5-5): 본인 OTP 등록 시작·확정의 성공·실패를 감사 로그에 남긴다 — 확정은 자격증명 변경이다(OTP 전용 계정의
//   비밀번호 삭제 + tokenVersion 인상 + 초기 비번 파일 삭제). 관리자 대리 등록(routes/admin/users.js)만 남고 본인 경로가 빠져
//   세션 탈취 뒤 재등록이 흔적 없이 끝났다. 시크릿·otpauth URL·입력 코드는 싣지 않는다(사유 문구만). 반복 가능한 줄(시작·실패)은
//   계정당 1분 한 줄로 합친다(util/denyAuditGate.js — 인증된 사용자도 감사 이력을 밀어내지 못하게). 확정 성공은 언제나 쓴다.
const totpBeginAuditGate = createDenyAuditGate();
const totpFailAuditGate = createDenyAuditGate();
function auditTotpSelf(req, action, { detail, gate } = {}) {
  const user = req.user?.username;
  let note = '';
  if (gate) { const sum = gate(user); if (!sum.write) return; note = foldedNote(sum.folded); }
  logAudit({ user, action, target: user, detail: ((detail || '') + note).replace(/^ · /, '') || undefined, ip: clientIp(req) });
}
/*
 * 전체 점검 19회차 A-2(재현): 이미 OTP 를 등록한 계정의 **본인 재등록**은 지금 OTP 코드(currentCode)를 요구한다. 예전에는 세션 토큰만으로
 *   begin → confirm 이 되어, 탈취한 세션이 활성 시크릿을 공격자 앱으로 바꾸고(OTP 전용이면 비밀번호도 지움 · tokenVersion 인상으로 주인 세션 종료)
 *   **영구 계정 탈취**가 됐다. 등록 전 세션(mustEnrollOtp — 처음 등록)은 예전 그대로 코드 없이 · 폰 분실은 관리자 대리 등록 · otp-enroll.sh.
 *   begin 에서 확인한 사실은 계정별로 10분 기억하고, 확정은 그 기억이 있을 때만 받는다(begin 만 막으면 남은 pending 시크릿으로 confirm 만 부를 수 있다).
 */
authRouter.post('/totp/begin', authMiddleware, (req, res) => {
  if (req.user?.authSrc !== 'local' || !getUser(req.user.username)) {
    auditTotpSelf(req, 'OTP 등록 시작 거부(본인)', { detail: LOCAL_ONLY.reason, gate: totpFailAuditGate });
    return res.status(400).json(LOCAL_ONLY);
  }
  // 20회차 반증 F2: OTP 미등록 · 등록 강제가 아닌 세션(viewer 기본 · 비밀번호 정책 계정)이 세션만으로 OTP 를 **더해** 영구 로그인 수단을 얻지 못하게 —
  //   본인 등록은 등록 강제 세션(mustEnrollOtp — ForceOtpEnroll 화면)과 이미 등록된 계정의 재등록(현재 코드)만. 그 밖은 관리자 대리 등록.
  if (!otpEnrolled(req.user.username) && !req.user?.mustEnrollOtp) {
    auditTotpSelf(req, 'OTP 등록 시작 거부(본인 — 등록 강제 아님)', { gate: totpFailAuditGate });
    return res.status(403).json({ ok: false, reason: '본인 OTP 등록은 등록이 필요한 세션에서만 할 수 있습니다 — 관리자에게 대리 등록을 요청하세요.' });
  }
  const need = requireCurrentOtp(req.user.username, (req.body || {}).currentCode, 'OTP 재등록', { sid: req.user?.sid, purpose: 'rebind' });
  if (need) {
    auditTotpSelf(req, 'OTP 재등록 거부(본인 — 현재 코드 확인 실패)', { gate: totpFailAuditGate });
    return res.status(need.status).json(need.body);
  }
  const r = beginTotpEnroll(req.user.username, req.get('host') || '', { actor: req.user.username, actorUser: req.user });
  if (r.ok) auditTotpSelf(req, 'OTP 등록 시작(본인)', { gate: totpBeginAuditGate });
  else auditTotpSelf(req, 'OTP 등록 시작 거부(본인)', { detail: r.reason || '', gate: totpFailAuditGate });
  res.json(r);
});
authRouter.post('/totp/confirm', authMiddleware, (req, res) => {
  if (req.user?.authSrc !== 'local') {
    auditTotpSelf(req, 'OTP 등록 확정 실패(본인)', { detail: LOCAL_ONLY.reason, gate: totpFailAuditGate });
    return res.status(400).json(LOCAL_ONLY);
  }
  if (!otpEnrolled(req.user.username) && !req.user?.mustEnrollOtp) {   // 20회차 반증 F2(begin 과 같은 규칙)
    auditTotpSelf(req, 'OTP 등록 확정 거부(본인 — 등록 강제 아님)', { gate: totpFailAuditGate });
    return res.status(403).json({ ok: false, reason: '본인 OTP 등록은 등록이 필요한 세션에서만 할 수 있습니다 — 관리자에게 대리 등록을 요청하세요.' });
  }
  if (!selfRebindVerified(req.user.username, { sid: req.user?.sid, purpose: 'rebind' })) {
    auditTotpSelf(req, 'OTP 재등록 확정 거부(본인 — 현재 코드 확인 없음)', { gate: totpFailAuditGate });
    return res.status(403).json({ ok: false, needCurrentOtp: true, reason: '이미 OTP 가 등록된 계정입니다 — 재등록 시작(begin)에서 지금 OTP 코드를 확인한 뒤 10분 안에 확정하세요.' });
  }
  const r = confirmTotpEnroll(req.user.username, (req.body || {}).code, { actor: req.user.username, actorUser: req.user });
  if (r.ok) clearSelfRebind(req.user.username, { sid: req.user?.sid, purpose: 'rebind' });
  if (r.ok) auditTotpSelf(req, 'OTP 등록 확정(본인)');
  else auditTotpSelf(req, 'OTP 등록 확정 실패(본인)', { detail: r.reason || '', gate: totpFailAuditGate });
  res.status(r.ok ? 200 : 400).json(r);
});

// --- Active Directory configuration, admin only ---
// requireEnrolled 필수(v2.322 보안 감사): authRouter 는 index.js 에서 requireEnrolled 없이
// mount 되므로(로그인/공개용), 이 admin 라우트들이 게이트 밖에 있으면 OTP 미등록(부트스트랩)
// admin 세션이 AD 설정을 바꿔 자기 LDAP 를 admin 그룹으로 응답시켜 OTP 우회 admin 경로를 만들 수
// 있다. requireEnrolled 를 넣어 등록 전 세션은 /auth/{me,totp/*} 외 이 라우트에 못 오게 한다.
const adminOnly = [authMiddleware, requireEnrolled, requireRole('admin')];
// v2.628(SEC2628-04): AD 는 전 사용자 공통 인증 소스다 — 범위 관리자가 설정을 읽거나 요청 본문의 서버로 연결 테스트(내부망
//   포트 탐지 단서가 되는 오류 문구를 돌려준다)를 하지 못하게 전체 범위 전용으로 둔다.
const adFleetOnly = fullScopeOnlyWith('AD 설정은 전 사용자 공통이라 전체 범위 관리자만 다룰 수 있습니다.');

authRouter.get('/ad-config', ...adminOnly, adFleetOnly, (_req, res) => {
  const ad = loadAdConfig();
  // transport: 인증 연결 보호 방식(ldaps·starttls·plain)과 경고 코드(S-03) — 화면이 평문 위험을 말한다.
  res.json({ ad, transport: adTransportStatus(ad) });
});

// ⚠ 변경은 requireSettingsOwner 다(4차 재감사). AD 설정을 바꿀 수 있으면 자기가 통제하는 LDAP 를
// 지정해 응답 속성(그룹·displayName)을 임의로 만들 수 있다 — 그룹으로 admin 승격은 위 주석의
// OTP 우회 벡터이고, displayName 으로는 소유자 이름 위장 경로였다(권한 축을 username 으로
// 단일화해 후자는 닫혔지만, 인증 소스 자체를 바꾸는 권능은 소유자 등급이 맞다).
authRouter.put('/ad-config', ...adminOnly, adFleetOnly, requireSettingsOwner, (req, res) => {
  let ad;
  try { ad = saveAdConfig(req.body || {}); }
  catch (e) {
    // S-03: 새로 저장하는 평문 ldap://·잘못된 CA 등은 400 + 사유(저장하지 않는다).
    if (e?.status === 400) return res.status(400).json({ ok: false, reason: e.message, field: e.field, code: e.code });
    if (e?.status === 503) return res.status(503).json({ ok: false, reason: e.message, code: e.code });   // 88회차 F3: 설정 파일 읽기 오류 — 저장 거절(사유를 그대로)
    throw e;
  }
  logAudit({ user: req.user?.username, action: 'AD 설정 변경', detail: `사용=${ad.enabled ? '켬' : '끔'}·전송=${adTransportStatus(ad).mode}·정책=${ad.policyEpoch}`, ip: clientIp(req) });
  res.json({ ok: true, ad, transport: adTransportStatus(ad) });
});

// Test connectivity / a sample login. Body: { config?, username?, password? }
authRouter.post('/ad-test', ...adminOnly, adFleetOnly, async (req, res) => {
  const { config: cfg, username, password } = req.body || {};
  res.json(await testAd(cfg, username, password));
});

// v2.498: 진행 중 요청 레지스트리 + 장기 로딩(hang) 보고. perfClient 는 api.js 를 import 하지
// 않으므로 순환이 없다(설정 조회는 fetchJson 을 인자로 받는다).
import { startReq, endReq, reportStall, loadPerfClientConfig, ridOf, pollServerStatus } from './perfClient.js';
import { useEffect, useRef, useState } from 'react';
import { saveBlob } from './util/saveBlob.js';
import { noteServerTime } from './serverClock.js';

const BASE = '/api';
export const TOKEN_KEY = 'vmportal.token';
// 크로스탭 로그아웃 브로드캐스트 키 — sessionStorage 토큰 탭은 자기 sessionStorage 변경으로는
// 다른 탭의 storage 이벤트를 못 받으므로, localStorage에 마커를 써서 모든 탭이 수신하게 한다.
export const LOGOUT_BROADCAST_KEY = 'vmportal.logout';

// 토큰은 두 저장소를 모두 조회 — 로그인의 'KEEP SESSION' 체크 여부에 따라
// localStorage(브라우저 재시작에도 유지) 또는 sessionStorage(탭/브라우저 종료 시 로그아웃)에 저장된다.
export const getToken = () => localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
export const setToken = (t, { persist = true } = {}) => {
  try { localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY); } catch { /* */ }
  if (t) (persist ? localStorage : sessionStorage).setItem(TOKEN_KEY, t);
};

/** 다른 탭에 로그아웃을 알린다(localStorage 이벤트는 sessionStorage 토큰 탭도 수신). */
export const broadcastLogout = () => { try { localStorage.setItem(LOGOUT_BROADCAST_KEY, String(Date.now())); } catch { /* */ } };

// Invoked when the API reports the session is no longer valid (401).
let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

// 현재 로그인 사용자(권한/도구 게이팅용) — App 이 setCurrentUser 로 채운다.
let _currentUser = null;
export const setCurrentUser = (u) => { _currentUser = (u && typeof u === 'object') ? u : null; };
export const getCurrentUser = () => _currentUser;
/** v2.740: 이 사용자가 슈퍼 관리자인가 — **표시 게이팅**(서버 `requireSuperAdmin` 이 집행한다). 모르면 false. */
export const isSuperAdminUser = () => _currentUser?.superAdmin === true;
/**
 * 현재 사용자의 역할이 주어진 것 중 하나인가(v2.613 WEB2613-01).
 *
 * ⚠ 화면이 `/auth/me` 를 다시 부르지 않는다 — App 이 모든 뷰 렌더 **전에** `setCurrentUser` 로
 *   채운 같은 객체를 읽는다(로그인·`/auth/me` 응답이 `role` 을 담는다). 예전에는 화면 10곳이
 *   마운트마다 `/auth/me` 왕복을 하고 `.catch(() => {})` 로 실패를 삼켜 **조용히 '비관리자'**
 *   가 됐다(v2.590 W2 계열). 이것은 **표시 게이팅**이다 — 집행은 서버가 한다.
 * @returns {boolean} 사용자를 모르면(부팅 전) false — 버튼을 지어내지 않는다.
 */
export const hasRole = (...roles) => {
  const u = _currentUser;
  return !!u && roles.includes(u.role);
};
/** v2.643: admin 도 끌 수 있는 관리자 전용 권한 키(서버 permissions.js ADMIN_TOGGLE_KEYS 와 같다). */
export const ADMIN_TOGGLE_PERMS = Object.freeze(['data.csv']);
// 기능 권한 보유 여부(프론트 게이팅). admin·권한배열 없음(구버전/인증 비활성)은 통과.
//   ⚠ v2.643: admin 도 ADMIN_TOGGLE_PERMS(CSV)는 서버가 준 permissions 로 판정한다(super_admin 이 끌 수 있다).
export const can = (key) => {
  const u = _currentUser;
  if (!key || !u) return true;
  if (u.superAdmin === true) return true;
  if (u.role === 'admin' && !ADMIN_TOGGLE_PERMS.includes(key)) return true;
  if (!Array.isArray(u.permissions)) return true;
  return u.permissions.includes(key);
};
/**
 * 특수 기능 개별 도구 접근 가능 여부 — 'tools' 기본 권한 + 서버가 준 유효 접근값.
 *
 * ⚠⚠ **`toolsAllowed` 가 배열이면 그것이 전부다**(v2.555 — 사용자별 허용 목록). 목록에 없는
 *   도구는 **차단**이고, 새로 추가된 도구도 자동으로 차단된다(거부 기본값 — 관리자가 명시한
 *   것만 열린다). `toolsDenied` 만 보던 예전 판정으로 되돌리면 허용 목록 설정이 **화면에서
 *   통째로 무시**되어 숨겨야 할 메뉴가 그대로 보인다.
 * ⚠ 이 함수는 **표시 게이팅**이다 — 서버도 같은 판정을 집행한다
 *   (`auth/permissions.js userToolAllowed` → `auth/toolAccess.js`). 한쪽만 고치지 말 것.
 */
/**
 * v2.643: CSV·텍스트 가져오기/내보내기(파일 import/export·샘플 다운로드)를 이 사용자가 쓸 수 있는가 — **표시 게이팅**.
 *   관리자 이상(admin·super_admin)만이고, admin 은 권한 설정의 'CSV 가져오기/내보내기' 가 켜져 있어야 한다.
 *   집행은 서버 `requirePerm('data.csv')` 다. 사용자를 모르면(부팅 전) false — 버튼을 지어내지 않는다.
 */
export const canCsv = () => {
  const u = _currentUser;
  if (!u || u.role !== 'admin') return false;
  if (u.superAdmin === true) return true;
  return !Array.isArray(u.permissions) || u.permissions.includes('data.csv');
};
/** CSV 버튼을 숨겼을 때 한 번 보여 줄 안내(짧게). */
export const CSV_DENIED_NOTE = 'CSV 가져오기/내보내기는 관리자 이상만 쓸 수 있습니다(설정 › 사용자 관리 › 권한).';

export const toolAllowed = (k) => {
  const u = _currentUser;
  if (!u || u.role === 'admin') return true;
  if (!can('tools')) return false;
  if (Array.isArray(u.toolsAllowed)) return u.toolsAllowed.includes(k);
  const denied = Array.isArray(u.toolsDenied) ? u.toolsDenied : [];
  return !denied.includes(k);
};
/**
 * v2.901(점검 W1): 관리자(admin) 전용 도구로 가는 버튼 · 링크 판정 — toolAllowed 는 비관리자에게 toolsDenied 만 보므로 카탈로그 adminOnly 도구에도 참이다
 *   (operator · viewer 에게 누르면 늘 잠금 화면 · 403 인 버튼이 보였다). 서버가 admin 으로 집행하는 도구(Veeam 백업 실행 · Bareos 백업 관리)는 이것으로 가린다.
 */
export const adminToolAllowed = (k) => hasRole('admin') && toolAllowed(k);


/**
 * 관리자가 **이 계정에 명시적으로 허용한** 도구인가(v2.555).
 *
 * 왜 필요한가: 카드 목록의 `adminOnly` 플래그(`specialToolsList.js`)는 **표시 관례**이고
 * 접근제어가 아니다 — 예로 스토리지 모니터링의 조회 라우트는 `requirePerm('tools') +
 * fullScopeOnly` 이므로 operator 는 이미 API 로 읽을 수 있는데(v2.536 이 기록한 것과 같은
 * 성질) 카드만 감춰져 있었다. 그래서 사용자 요청("스토리지 엔지니어에게 스토리지 메뉴만")을
 * 그 플래그가 막아 **기능이 성립하지 않는다**.
 *
 * 이 함수가 참이면 `adminOnly` 표시 관례를 넘어 카드를 보여 준다. **서버 권한은 무엇도
 * 넓히지 않는다** — 조회에 admin 이 필요한 도구는 열어도 403 이 되고, 그 사실을 관리 화면이
 * 미리 경고한다(무음 실패 금지). 허용 목록 모드가 아니면(`toolsAllowed` 가 배열이 아니면)
 * 항상 거짓이라 기존 동작이 그대로다.
 */
export const toolExplicitlyAllowed = (k) => {
  const u = _currentUser;
  if (!u || u.role === 'admin') return false;
  return Array.isArray(u.toolsAllowed) && u.toolsAllowed.includes(k);
};

/**
 * 권한(403) 응답 정보 — **'장애'가 아니라 '의도된 접근 제어'** 임을 화면에서 구분하기 위한 값.
 *
 * 서버는 권한 거부를 세 형태로 알려준다(server/src/auth/auth.js·routes/admin/shared.js):
 *   · requireRole          → { error:'forbidden', requiredRole:[...] }
 *   · requirePerm          → { error:'forbidden', requiredPerm:[...] }
 *   · requireSettingsOwner → { error:'forbidden', requiredOwner:true, reason }
 *   · 데이터 범위(scope)   → { ok:false, reason:'...범위...' }  (403, 메타데이터 없음)
 * 이 정보가 사라지면 화면은 "오류: forbidden" 같은 문구만 남아 사용자가 시스템 장애로 오해한다.
 */
export class HttpError extends Error {
  constructor(message, { status = 0, path = '', body = null } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.path = path;
    this.requiredRole = Array.isArray(body?.requiredRole) ? body.requiredRole : null;
    this.requiredPerm = Array.isArray(body?.requiredPerm) ? body.requiredPerm : null;
    this.requiredOwner = !!body?.requiredOwner;
    // v2.719(감사 W1-02): mock 모드 데모 계정 거부(auth/demoGuest.js)의 표지 — 없으면 화면이 '범위 밖' 으로 잘못 안내했다.
    this.demoGuest = body?.demoGuest === true;
    this.serverReason = body?.reason || '';
    // v2.522: 실패 응답 본문을 그대로 보관한다. 예전에는 위 네 필드만 남기고 버려서, 서버가
    // 사유와 함께 내려준 구조화 정보(예: 스토리지 중복 등록의 `conflict` — 어느 장비와
    // 충돌하는지)가 화면에 도달하지 못했다(2026-09-16 실측: 문구는 떴는데 상자가 안 떴다).
    // ⚠ 새로 노출되는 것은 없다 — 이미 이 응답을 받아 reason 을 화면에 그리고 있다.
    // ⚠ 로그·외부 전송에 그대로 싣지 말 것(응답에 따라 내부 식별자가 들어 있을 수 있다).
    this.body = body ?? null;
  }
}
/** 권한 거부(=접근 제어)인가. 장애/버그가 아니라 정책에 따른 정상 거부다. */
export const isPermissionError = (e) => !!e && e.status === 403;

/**
 * 메시지 → 권한 정보 사이드 채널.
 *
 * 왜 필요한가: 공용 `ErrorBox` 는 `message`(문자열)만 받고 86개 파일·132곳이 그 계약에 의존한다
 * (`usePolling` 도 `error` 를 문자열로 보관). 그 계약을 깨지 않고 403 을 '접근 제어 안내'로
 * 렌더하려면, 메시지에서 권한 정보를 되찾을 통로가 필요하다.
 * 오탐 방지: 403 + 권한 메타데이터가 실제로 온 경우에만 등록하고, TTL·상한을 둔다. 서버의 권한
 * 거부 문구는 고유한 문장이라 같은 문자열이 다른 원인으로 5분 내 재현될 여지는 사실상 없다.
 */
const permMemo = new Map();          // message -> { info, at }
const PERM_MEMO_TTL_MS = 5 * 60_000;
const PERM_MEMO_MAX = 50;

/**
 * v2.459: **모든 상태코드**를 기록한다(과거에는 403 만).
 * 왜: 5xx 를 '일시적 미가용 안내'로 바꾸려면 상태코드가 필요한데, `httpFail` 은 서버가 사유를 주면
 * 메시지에 `-> 500` 을 남기지 않는다 — 즉 문자열만으로는 사유 있는 500 을 영영 판정할 수 없다.
 * 403 계약은 그대로다: `permissionInfoFor` 가 status===403 일 때만 정보를 돌려주므로,
 * 다른 상태에서 AccessDenied 가 잘못 뜨는 일은 없다(보안 불변조건 유지).
 */
export function noteHttpError(message, info) {
  if (!message || !info) return;
  permMemo.set(String(message), { info, at: Date.now() });
  if (permMemo.size > PERM_MEMO_MAX) {
    // 가장 오래된 항목부터 제거(삽입 순서 = Map 순회 순서).
    for (const k of permMemo.keys()) { permMemo.delete(k); if (permMemo.size <= PERM_MEMO_MAX) break; }
  }
}
/** 이전 이름 — 호출부 호환용(403 전용 의미로 쓰이던 것). */
export const notePermissionError = noteHttpError;

function memoHit(message) {
  const k = String(message ?? '');
  const hit = permMemo.get(k);
  if (!hit) return null;
  if (Date.now() - hit.at > PERM_MEMO_TTL_MS) { permMemo.delete(k); return null; }
  return hit.info;
}
/** 이 메시지가 권한 거부(403)에서 온 것이면 그 정보를, 아니면 null. */
export function permissionInfoFor(message) {
  const hit = memoHit(message);
  return hit && hit.status === 403 ? hit : null;
}
/** 이 메시지의 원본 HTTP 정보(상태·경로) — 상태코드가 필요한 화면용. 없으면 null. */
export function httpInfoFor(message) { return memoHit(message); }

/**
 * '파일을 못 읽음' 503(reason = 영문 코드 …Unreadable · detail = 한국어 조치)이면 그 detail, 아니면 ''. httpFail 과 화면 결과 변환
 * (installerVersionText.js deployFailResult)이 함께 쓰는 판정 하나(보안 잔여 11-27 반증 5회차 nit N3 — 정규식 사본이 갈라지지 않게).
 */
export function unreadableDetail(data) {
  return data && typeof data === 'object' && typeof data.reason === 'string' && /^[a-z][A-Za-z]{2,40}Unreadable$/.test(data.reason)
    && typeof data.detail === 'string' && data.detail.trim() ? data.detail : '';
}

/** !res.ok 공통 처리 — 사유를 살리고 상태·경로를 사이드 채널에 보존한다. */
function httpFail(path, res, data) {
  // 전체 점검 30회차 A(재현): '파일을 못 읽음' 503 은 reason 에 영문 코드(registryUnreadable · settingsUnreadable 등 — 엣지 계약)를, detail 에 한국어 조치를 싣는다.
  //   예전에는 코드가 그대로 메시지가 되어(그리고 아래 serviceDownKind 가 '업그레이드 중' 으로 바꿔) 사람이 할 일이 보이지 않았다 — detail 을 메시지로.
  const msg = unreadableDetail(data) || data?.reason || data?.error || `${path} -> ${res.status}`;
  const err = new HttpError(msg, { status: res.status, path, body: data });
  noteHttpError(msg, err);
  return err;
}

/** v2.583: 요청 ID 헤더 — 로딩 화면·서버 성능 측정·라이브 로그가 같은 ID 로 한 요청을 가리킨다. */
function ridHeader(perfId, extra = {}) {
  const rid = ridOf(perfId);
  return rid ? { ...extra, 'X-Request-Id': rid } : extra;
}

function authHeaders(extra = {}, sent = null) {
  const token = getToken();
  if (sent) sent.token = token || null;   // 이 요청이 실어 보낸 토큰(401 판정용 — expireSession)
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

/**
 * 401 공통 처리(전체 점검 129회차 A1) — **그 요청이 실어 보낸 토큰이 지금 토큰과 같을 때만** 세션을 끝낸다.
 *
 * 왜: 예전에는 어느 401 이든 `setToken(null); onUnauthorized()` 였다. 그런데 401 은 '그 요청의 토큰' 이 무효라는 뜻이지
 *   '지금 세션' 이 무효라는 뜻이 아니다 — 로그아웃 뒤(또는 로그인 화면의 알림 폴링처럼 토큰 없이) 나간 요청의 401 이
 *   **다시 로그인한 뒤에** 도착하면 새 토큰을 지우고 방금 로그인한 사용자를 내쫓았다(localStorage 토큰이면 다른 탭까지).
 *   세션 연장으로 토큰이 바뀐 직후 옛 토큰 요청의 401 도 같다. 던지는 오류(계약)는 그대로다.
 * @param {{token?: string|null}} sent authHeaders 가 채운 기록(없으면 '토큰 없이 보냄' 으로 본다)
 * @returns {boolean} 세션을 끝냈으면 true
 */
function expireSession(sent) {
  if ((getToken() || null) !== ((sent && sent.token) || null)) return false;
  setToken(null); onUnauthorized();
  return true;
}

// 고RTT/반열림 연결에서 무한 스피너를 막기 위한 클라이언트 타임아웃.
// - GET(조회): 짧게(20s) + 일시 오류 재시도. - 변경(POST/PUT/DELETE): 정상 장기 작업
//   (배포/프로비저닝/스캔)을 끊지 않도록 넉넉한 백스톱(180s)만 적용하고 재시도는 안 함.
const GET_TIMEOUT_MS = 20_000;
const MUT_TIMEOUT_MS = 180_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** 재시도 간격(시도 번호 0 · 1 · 2 … → 300 · 600 · 1,200ms). */
export const retryWaitMs = (attempt) => 300 * 2 ** attempt;
/**
 * 503 이 '다시 시도해도 같은 상태'(못 읽음 · 가림 재료 포화 — 화면 안내의 `persistent503Body` 와 같은 규칙)인가 — **서버가 응답 머리로 밝힌다**
 * (`X-Portal-Retry: no` — server/src/util/persistent503.js · 모든 라우터 앞의 미들웨어). fetchJson · pollFetch 공용(11회차 O11-1).
 * 랙 13회차 W13-2 · W13-3(구조 재설계): 10~12회차는 본문을 시한 안에서 엿봐 정했다 — 본문이 늦으면 요청 수 · 대기가 본문 도착 시각에 따라 흔들렸고
 *   (11회차 A11-1 시한 없음 · 12회차 LW12-6 간격과 따로 둔 시한 · 13회차 W13-2 늦은 지속 본문 3번 요청 · W13-3 남은 간격을 쉬는지 시험이 못 잡음), 고칠 때마다 다른 틈이 나왔다.
 *   머리는 상태 줄과 함께 오므로 기다릴 것이 없다: 지속 503 은 한 번만 요청하고 본문(사유)을 요청 시한 안에서 읽는다 · 그 밖의 503 은 본문을 읽지 않고 간격 뒤 다시.
 *   머리 없는 지속 본문(머리를 달지 않는 응답 — 프록시 · 미들웨어 앞의 응답)은 일시 오류로 다시 시도한다(엿보지 않는다 — 화면 안내는 마지막 본문으로 그대로).
 */
const persistent503 = (res) => res.status === 503 && String(res.headers?.get?.('x-portal-retry') || '').trim().toLowerCase() === 'no';
/** 읽지 않을 본문은 버린다(다시 시도하는 동안 연결을 요청 시한까지 붙잡지 않게). */
function discardBody(res) {
  try { const p = res.body?.cancel?.(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch { /* 이미 읽었거나 본문 없음 */ }
}
const isTransientFront = (err, status) => {
  if (status) return [408, 425, 429, 500, 502, 503, 504].includes(status);
  const m = `${err?.name || ''} ${err?.message || ''}`;
  return /AbortError|TimeoutError|timeout|Failed to fetch|NetworkError|network|load failed|ERR_NETWORK/i.test(m);
};
// 타임아웃 signal — 구형 브라우저(Chrome<103 등, 업데이트가 막힌 관리 단말)에는
// AbortSignal.timeout이 없어 'AbortSignal.timeout is not a function'으로 모든 요청이 죽는다.
// 미지원이면 AbortController+setTimeout으로 동일 동작을 폴백한다.
function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const c = new AbortController();
  // 문구는 Chrome 의 AbortSignal.timeout 과 같게('signal timed out') — 화면의 시한 초과 판정(serviceDownText)이 문장으로 알아본다(129회차 A5).
  setTimeout(() => c.abort(new DOMException('signal timed out', 'TimeoutError')), ms);
  return c.signal;
}
// 호출자 signal(언마운트 취소)과 타임아웃을 결합. AbortSignal.any(Chrome 116+)가 없으면
// 이전에는 호출자 signal만 반환해 타임아웃이 통째로 사라졌다(구형 브라우저에서 반열림 TCP가
// 영구 pending → inFlight 가드로 폴링 정지). 폴백에서 두 signal의 abort를 수동 중계한다.
function withTimeout(signal, ms) {
  const to = timeoutSignal(ms);
  if (!signal) return to;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, to]);
  const c = new AbortController();
  const onAbort = (src) => { try { c.abort(src?.reason); } catch { c.abort(); } };
  if (signal.aborted || to.aborted) onAbort(signal.aborted ? signal : to);
  else {
    signal.addEventListener('abort', () => onAbort(signal), { once: true });
    to.addEventListener('abort', () => onAbort(to), { once: true });
  }
  return c.signal;
}

/**
 * GET JSON 조회 — 기본은 20초 타임아웃 + 일시 오류 2회 재시도(고RTT 폴링용).
 * opts(v2.277 추가): 오래 걸리는 단건 조회를 위한 호출별 재정의.
 *   { timeoutMs, retries } — 예: 데이터스토어 브라우즈(/datastores/:id/browse)는 서버가
 *   vCenter 탐색 태스크를 최대 90초 기다리므로 기본 20초×3회로는 항상 타임아웃했고,
 *   재시도는 서버 60초 캐시의 '같은 진행중 프라미스'에 합류만 해 무의미했다(확정 버그 v2.277).
 *   그런 호출은 { timeoutMs: 150_000, retries: 0 } 처럼 길게 1회만 기다린다.
 */
export async function fetchJson(path, params = {}, signal, opts = {}) {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== null)
  ).toString();
  const url = `${BASE}${path}${qs ? `?${qs}` : ''}`;
  const timeoutMs = opts.timeoutMs > 0 ? opts.timeoutMs : GET_TIMEOUT_MS;
  const retries = Number.isInteger(opts.retries) && opts.retries >= 0 ? opts.retries : 2;
  // v2.498: 이 요청이 '진행 중' 임을 남긴다 — 화면이 오래 '불러오는 중' 일 때 무엇을 기다리는지
  // 정직하게 보여주고 서버 hang 로그에 근거를 실을 수 있다. 종료는 finally 로 보장한다.
  const perfId = startReq(path, 'GET');
  try {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let res;
    const sent = {};
    try {
      res = await fetch(url, { headers: authHeaders(ridHeader(perfId), sent), signal: withTimeout(signal, timeoutMs) });
      noteServerTime(res);
    } catch (err) {
      lastErr = err;
      if (signal?.aborted) throw err;                 // 사용자가 취소(언마운트) → 재시도 안 함
      if (attempt < retries && isTransientFront(err)) { await sleep(retryWaitMs(attempt)); continue; }
      throw err;
    }
    if (res.status === 401) { expireSession(sent); throw new Error('세션이 만료되었습니다. 다시 로그인하세요.'); }
    if (!res.ok) {
      // 지속 503(서버가 머리로 밝힘 — `persistent503` · 랙 10회차 R10U-5 · 13회차 W13-2)은 다시 보내지 않는다 · 그 밖의 일시 상태는 본문을 버리고 간격 뒤 다시.
      if (attempt < retries && !persistent503(res) && isTransientFront(null, res.status)) { discardBody(res); await sleep(retryWaitMs(attempt)); continue; }
      // 서버가 준 사유(reason/error)를 우선 노출 — 불투명한 'path -> 404' 대신 원인을 보여준다.
      // 403 은 권한 정보를 함께 보존해 화면이 '접근 제어 안내'로 렌더할 수 있게 한다(HttpError).
      const data = await res.json().catch(() => null);
      throw httpFail(path, res, data);
    }
    // ⚠ `return await` 가 필요하다(v2.498): `return res.json()` 이면 try/finally 의 finally 가
    // **본문을 읽기 전에** 실행돼 진행 중 목록에서 항목이 사라진다. 호출자는 그때부터 본문 수신
    // + JSON.parse 를 기다리므로, 화면이 '대기 중인 요청 없음 — 화면 상태 문제' 로 오진하고
    // 새로고침을 권한다(수백 KB 응답·고RTT 에서 실제로 발생). pollFetch·postJson 은 이미 await 다.
    return await res.json();
  }
  throw lastErr;
  } finally { endReq(perfId); }
}

/** 변경 요청 시한 — opts.timeoutMs 가 있으면 그 값(서버가 더 오래 기다리는 호출 — 예: Bareos 엣지 대행 작업), 없으면 기본. */
const mutTimeout = (opts) => (opts?.timeoutMs > 0 ? opts.timeoutMs : MUT_TIMEOUT_MS);

/** opts.signal — 부르는 쪽이 끊을 수 있게(시한과 함께 듣는다). 끊은 것은 AbortError 로 던진다. 서버는 이미 받은 요청을 끝까지 할 수 있으니 저장하는 요청을 끊는 데 쓰지 말 것. */
export async function postJson(path, body = {}, opts = {}) {
  const perfId = startReq(path, 'POST');
  const sent = {};
  try {
    const res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: authHeaders(ridHeader(perfId, { 'Content-Type': 'application/json' }), sent),
      body: JSON.stringify(body),
      signal: withTimeout(opts?.signal, mutTimeout(opts)),
    });
    if (res.status === 401) { expireSession(sent); throw new Error('세션이 만료되었습니다.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 409) throw httpFail(path, res, data);
    return data;
  } finally { endReq(perfId); }
}

export async function sendJson(path, method, body = {}, opts = {}) {
  const perfId = startReq(path, method);
  const sent = {};
  try {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: authHeaders(ridHeader(perfId, { 'Content-Type': 'application/json' }), sent),
      body: method === 'DELETE' && !Object.keys(body).length ? undefined : JSON.stringify(body),
      signal: timeoutSignal(mutTimeout(opts)),
    });
    if (res.status === 401) { expireSession(sent); throw new Error('세션이 만료되었습니다.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 409 && res.status !== 400) throw httpFail(path, res, data);
    return data;
  } finally { endReq(perfId); }
}
/**
 * v3.77.0(스냅샷 보류 재반증 r3770j — 구조 재설계): **상태를 버리지 않는 쓰기** — { status, data, redirected } 를 그대로 돌려준다(data = JSON 이 아니면 null).
 *   sendJson 은 2xx · 400 · 409 의 본문만 돌려주고 그 밖은 던져, 부르는 쪽이 ‘서버가 바꾸지 않았다’ 와 ‘결과를 모른다’ 를 본문 모양으로 추측해야 했다
 *   (r3770h · r3770i · r3770j 가 추측마다 새 틈을 냈다 — JSON 이 아닌 400 · 409 본문은 {} 로 바뀌어 ‘성공’ 으로까지 읽혔다).
 *   상태로 가르는 판정은 부르는 쪽 하나(예: snapshots/snapText.js holdOutcome). 던지는 것은 답을 받지 못했을 때(연결 · 시한)와
 *   401(세션 끝 — sendJson 과 같이 expireSession 뒤 status 401 을 단 오류)뿐이다.
 */
export async function sendJsonStatus(path, method, body = {}, opts = {}) {
  const perfId = startReq(path, method);
  const sent = {};
  try {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: authHeaders(ridHeader(perfId, { 'Content-Type': 'application/json' }), sent),
      body: JSON.stringify(body),
      signal: timeoutSignal(mutTimeout(opts)),
    });
    if (res.status === 401) { expireSession(sent); throw Object.assign(new Error('세션이 만료되었습니다.'), { status: 401 }); }
    const data = await res.json().catch(() => null);
    // redirected: 앞단이 3xx 로 넘기면 fetch 는 PUT · POST 를 GET 으로 바꿔 따라간다(303) — 받은 것은 다른 요청의 응답이다(재반증 r3770k K1)
    return { status: res.status, data, redirected: !!res.redirected };
  } finally { endReq(perfId); }
}
export const putJson = (path, body, opts) => sendJson(path, 'PUT', body, opts);
export const patchJson = (path, body, opts) => sendJson(path, 'PATCH', body, opts);
export const delJson = (path, opts) => sendJson(path, 'DELETE', {}, opts);

/**
 * 인증이 필요한 파일 다운로드 — `<a href="/api/...">` 는 Authorization 헤더를 붙이지 못해
 * 서버가 401 을 돌려준다(authMiddleware 는 Bearer 헤더만 인정한다). 반드시 fetch 로 받아
 * blob 로 저장한다. 응답이 커도 브라우저가 스트림을 받아 blob 로 조립한다.
 *
 * @param {string} path  `/api` 이후 경로 (예: `/svcmon/log/files/results-20260807.csv`)
 * @param {string} [filename] 저장 이름. 생략하면 Content-Disposition → 경로 마지막 조각.
 */
/**
 * v2.889 파일 본문 올리기(첨부) — application/octet-stream. 실패도 서버 사유를 담은 객체로 돌려준다(400 · 403 · 404 · 409 · 413 — 화면이 사유를 보인다).
 */
export async function postBinary(path, blob) {
  const sent = {};
  const res = await fetch(`${BASE}${path}`, { method: 'POST', headers: authHeaders({ 'Content-Type': 'application/octet-stream' }, sent), body: blob });
  if (res.status === 401) { expireSession(sent); throw new Error('세션이 만료되었습니다.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, status: res.status, reason: data?.reason || data?.error || `HTTP ${res.status}`, ...data };
  return data;
}
/** v2.889 인증을 붙여 파일을 받아 Blob 으로(첨부 그림 · 링크 — <img src> 는 인증 머리말을 싣지 못한다). */
export async function fetchBlob(path) {
  const sent = {};
  const res = await fetch(`${BASE}${path}`, { headers: authHeaders({}, sent) });
  if (res.status === 401) { expireSession(sent); throw new Error('세션이 만료되었습니다.'); }
  if (!res.ok) { const data = await res.json().catch(() => ({})); throw httpFail(path, res, data || {}); }
  return res.blob();
}
/**
 * Content-Disposition → 파일 이름. RFC 5987 의 filename*=UTF-8''… 을 먼저 본다(v2.904 점검 W-3 — 한글 이름이 ASCII 대체본 '___.txt' 로 저장되던 것).
 * 못 읽으면 ''.
 */
export function dispositionName(cd) {
  const s = String(cd || '');
  const star = /filename\*\s*=\s*UTF-8''([^;\s]+)/i.exec(s);
  if (star) { try { return decodeURIComponent(star[1]); } catch { /* 깨진 인코딩 — 아래 ASCII 이름으로 */ } }
  const m = /filename="?([^";]+)"?/i.exec(s);
  if (m) { try { return decodeURIComponent(m[1]); } catch { return m[1]; } }
  return '';
}
export async function downloadFile(path, filename = '') {
  const sent = {};
  const res = await fetch(`${BASE}${path}`, { headers: authHeaders({}, sent) });
  if (res.status === 401) { expireSession(sent); throw new Error('세션이 만료되었습니다.'); }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    // 403 이면 권한 정보를 보존한다 — 다운로드 버튼도 '권한 없음' 안내로 이어져야 한다.
    throw httpFail(path, res, data || {});
  }
  const name = filename || dispositionName(res.headers.get('content-disposition')) || path.split('/').pop() || 'download';
  saveBlob(await res.blob(), name);   // v3.17.5: 공용 util/saveBlob.js(같은 규약 — 붙여 누르고 1초 뒤 revoke)
  return name;
}

/**
 * POST 로 파일을 내려받는다(서버가 본문을 받아 파일을 만들어 응답하는 경우 — 예: 현재 화면의
 * 표를 CSV 로 내보내기). GET downloadFile 과 동작은 같고 method/body 만 다르다.
 */
export async function postDownload(path, body = {}, filename = '') {
  const sent = {};
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }, sent),
    body: JSON.stringify(body),
    signal: timeoutSignal(MUT_TIMEOUT_MS),
  });
  if (res.status === 401) { expireSession(sent); throw new Error('세션이 만료되었습니다.'); }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    // 403 이면 권한 정보를 보존한다 — 다운로드 버튼도 '권한 없음' 안내로 이어져야 한다.
    throw httpFail(path, res, data || {});
  }
  // v3.17.5: 이름 판정은 dispositionName 하나(GET downloadFile 과 같게 — filename* 우선 · 깨진 % 인코딩에 던지지 않는다).
  const name = filename || dispositionName(res.headers.get('content-disposition')) || path.split('/').pop() || 'download';
  saveBlob(await res.blob(), name);   // v3.17.5: 공용 util/saveBlob.js(같은 규약 — 붙여 누르고 1초 뒤 revoke)
  return name;
}

/**
 * 로그인 응답 시한 문구(161회차). 로그인 요청에는 시한이 없었다(다른 변경 요청 · 부팅 조회 2종은 있다) — 반열림 연결(VPN 끊김 · 프록시 정지 ·
 *   재시작 중 TCP 만 살아 있음)에서 fetch 가 끝나지 않아 로그인 단추가 ‘진행 중’ 으로 영영 잠겼다(Chromium 실측 — 215초 뒤에도 잠김 · 새로 고침만 남는다).
 *   시한은 변경 요청과 같은 넉넉한 백스톱이다(서버의 AD 단계 시한 기본 8초보다 훨씬 길다 — 정상 로그인을 끊지 않는다).
 */
export const LOGIN_TIMEOUT_TEXT = '로그인 응답이 없습니다(시한 초과) — 네트워크 · 서버 상태를 확인하고 다시 시도하세요.';
const isTimeoutAbort = (e) => /AbortError|TimeoutError|timed out/i.test(`${e?.name || ''} ${e?.message || ''}`);

export async function login(username, password, { keep = true } = {}) {
  try { return await loginOnce(username, password, keep, timeoutSignal(MUT_TIMEOUT_MS)); }
  catch (e) { throw isTimeoutAbort(e) ? new Error(LOGIN_TIMEOUT_TEXT) : e; }
}
async function loginOnce(username, password, keep, signal) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
    signal,
  });
  if (!res.ok) {
    // 전체 점검 20회차 반증 F7: 429(잠금 · 진행 중 인증)는 서버 문구를 보인다 — '로그인 실패 (429)' 만으로는 기다리면 된다는 것을 알 수 없다.
    let srv = '';
    if (res.status === 429) { try { srv = String((await res.json())?.error || '').slice(0, 200); } catch { srv = ''; } }
    const msg = res.status === 401 ? '아이디 또는 비밀번호가 올바르지 않습니다.' : (srv || `로그인 실패 (${res.status})`);
    throw new Error(msg);
  }
  const data = await res.json();
  setToken(data.token, { persist: keep }); // keep=false → 브라우저/탭 종료 시 자동 로그아웃
  return data.user;
}

/**
 * 부팅 단계 조회 2종 — **타임아웃이 반드시 있어야 한다**(v2.498).
 * 반열림 연결(VPN 끊김·프록시 정지·재시작 중 TCP 는 살아 있고 응답만 없는 상태)에서 fetch 는
 * 영원히 pending 이라, App.jsx 의 부팅 화면이 '불러오는 중…' 으로 수 분간 고착됐다 — 사용자 신고
 * "'불러오는 중' 이 3분 이상 지속될 때가 있다" 의 재현 가능한 경로 중 하나다. App.jsx 에는 이미
 * 부팅 실패를 로그인 화면으로 내려주는 catch 가 있는데, **거부되지 않으니 그 catch 가 영원히
 * 실행되지 않았다.** 타임아웃을 주면 20초 뒤 거부되어 사용자가 쓸 수 있는 화면으로 내려간다.
 */
export async function fetchAuthConfig() {
  const res = await fetch(`${BASE}/auth/config`, { signal: timeoutSignal(GET_TIMEOUT_MS) });
  return res.ok ? res.json() : { authEnabled: true };
}

export async function fetchMe() {
  // 토큰 검증은 한 번 더 시도할 값이 있다(일시 네트워크 오류로 로그인 화면으로 떨구지 않게).
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`${BASE}/auth/me`, { headers: authHeaders(), signal: timeoutSignal(GET_TIMEOUT_MS) });
      if (!res.ok) return null;
      const data = await res.json();
      return data.user;
    } catch (err) {
      if (attempt === 0 && isTransientFront(err)) { await sleep(500); continue; }
      throw err;   // App.jsx 부팅 catch → 로그인 화면(무한 스피너 대신)
    }
  }
  return null;
}

// 폴링용 조건부 fetch — ETag(If-None-Match) 지원. 서버가 캐시 헤더(ETag)를 주는 무거운
// 엔드포인트는 변동 없으면 304(본문 없음)를 받아 대역폭/직렬화를 아낀다. ETag 미지원 응답은
// 기존과 동일하게 전체 본문을 받는다(하위호환). 반환 { notModified, data, etag }.
export { pollFetch as _pollFetchForTest };
async function pollFetch(path, params, signal, etag, opts = {}) {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== null)
  ).toString();
  const url = `${BASE}${path}${qs ? `?${qs}` : ''}`;
  // v2.715: 오래 걸리는 것이 정상인 조회(SAN 트래픽 합계 — 서버 감시 60초)는 시한·재시도를 호출자가 정한다. 기본은 예전 그대로.
  const retries = Number.isInteger(opts.retries) && opts.retries >= 0 ? opts.retries : 2;
  const timeoutMs = opts.timeoutMs > 0 ? opts.timeoutMs : GET_TIMEOUT_MS;
  const perfId = startReq(path, 'GET');   // v2.498: 폴링 요청도 진행 중 목록에 보인다
  try {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let res;
    const sent = {};
    try {
      res = await fetch(url, {
        headers: authHeaders(ridHeader(perfId, etag ? { 'If-None-Match': etag } : {}), sent),
        signal: withTimeout(signal, timeoutMs),
        cache: 'no-store', // 브라우저 캐시 대신 우리가 ETag/304를 직접 구동(결정적)
      });
      noteServerTime(res);
    } catch (err) {
      lastErr = err;
      if (signal?.aborted) throw err;
      if (attempt < retries && isTransientFront(err)) { await sleep(retryWaitMs(attempt)); continue; }
      throw err;
    }
    if (res.status === 401) { expireSession(sent); throw new Error('세션이 만료되었습니다. 다시 로그인하세요.'); }
    if (res.status === 304) return { notModified: true, etag: res.headers.get('ETag') || etag };
    if (!res.ok) {
      // 지속 503 은 다시 요청하지 않는다(fetchJson 과 같은 판정 — 응답 머리 · 11회차 O11-1 · 13회차 W13-2)
      if (attempt < retries && !persistent503(res) && isTransientFront(null, res.status)) { discardBody(res); await sleep(retryWaitMs(attempt)); continue; }
      // v2.425: 평문 Error 면 err.status 가 없어 usePolling 의 403 중단·AccessDenied 안내가 전부 무력했다(리뷰 #5) → HttpError.
      throw httpFail(path, res, await res.json().catch(() => null));
    }
    return { notModified: false, data: await res.json(), etag: res.headers.get('ETag') || null };
  }
  throw lastErr;
  } finally { endReq(perfId); }
}

/**
 * 장기 로딩(hang) 보고 — Loading 표시가 임계(서버 설정, 기본 60초)를 넘었을 때 1회. 실패는 무시한다.
 * 사용자·IP 는 서버가 채우고, 여기서는 화면 해시·경로·경과·진행 중 요청만 보낸다.
 */
export const reportLoadingStall = (args) => {
  // 토큰이 없으면 보고하지 않는다(로그인 화면에서 401 을 만들지 않게). 부팅 중 토큰이 있는 상태의
  // 고착 — 사용자가 신고한 바로 그 경로 — 은 보고된다.
  if (!getToken()) return false;
  return reportStall({ ...args, base: BASE, headers: authHeaders() });
};
/**
 * 보고 임계·활성 여부를 서버에서 받아온다(화면에 주기·임계를 하드코딩하지 않는다는 규칙).
 * **fetchJson 을 쓰지 않는다** — 401 이면 fetchJson 이 전역 401 핸들러(강제 로그아웃)를 호출해서,
 * 인증 전/만료 직후 화면이 로딩만 띄워도 세션이 끊긴다. 계측 때문에 세션이 끊기는 것은 용납할 수 없다.
 * 토큰이 없으면 아예 조회하지 않는다(로그인 화면에서 불필요한 요청 금지).
 */
export const ensurePerfClientConfig = () => {
  if (!getToken()) return Promise.resolve();
  return loadPerfClientConfig(async (path, params, signal, opts) => {
    const res = await fetch(`${BASE}${path}`, { headers: authHeaders(), signal: timeoutSignal(opts?.timeoutMs || 10_000) });
    if (!res.ok) throw new Error(`${path} -> ${res.status}`);   // 401 도 그냥 던진다(부작용 없음)
    return res.json();
  });
};

/** Poll an endpoint on an interval and expose {data, error, loading}.
 *  최적화: 백그라운드 탭이면 폴링 일시정지(가시화 시 즉시 갱신), 주기에 ±10% 지터(동시 사용자
 *  부하 분산), ETag/304로 변동 없는 응답은 본문 미수신. in-flight 가드·언마운트 취소 유지.
 *  `intervalMs` 가 0 이하이면 **1회만 읽고 자동 갱신하지 않는다**(과거 창 · 무거운 조회 — v2.948. 탭 가시화에도 다시 읽지 않는다). */
export function usePolling(path, params = {}, intervalMs = 15_000, fetchOpts = null) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  // 권한 거부(403) 정보 — 있으면 뷰가 '접근 제어 안내'로 렌더할 수 있다(ErrorBox 가 자동 처리하므로
  // 대개 쓸 필요는 없지만, 자체 오류 UI 를 가진 화면이 명시적으로 판정할 수 있게 노출한다).
  const [errorInfo, setErrorInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const paramsKey = JSON.stringify(params);
  const savedParams = useRef(params);
  savedParams.current = params;

  useEffect(() => {
    if (!path) { setLoading(false); return undefined; }
    // 파라미터(스코프) 변경 시 직전 스코프의 데이터를 비운다 — 남겨두면 새 응답이 오기 전까지
    // (고RTT에서 수 초) 이전 스코프의 데이터가 새 선택의 화면처럼 표시된다.
    setData(null); setError(null); setErrorInfo(null); setLoading(true);
    let active = true;
    let inFlight = false;
    let timer = null;
    let lastEtag = null; // 이 (path,params)에 대한 마지막 ETag(효과 재실행 시 리셋)
    // 권한 거부(403)를 받으면 이 (path,params) 조합의 폴링을 중단한다 — 정책 거부는 재시도해도
    // 결과가 같고, 15초마다 같은 403 을 만드는 것은 서버 로그·감사만 오염시킨다.
    let forbidden = false;
    const controller = new AbortController();

    const tick = async () => {
      if (inFlight || !active || forbidden) return;
      inFlight = true;
      try {
        const r = await pollFetch(path, savedParams.current, controller.signal, lastEtag, fetchOpts || {});
        if (active) {
          lastEtag = r.etag || lastEtag;
          if (!r.notModified) setData(r.data); // 304면 직전 데이터 유지(변동 없음)
          setError(null); setErrorInfo(null);
        }
      } catch (err) {
        if (active && !controller.signal.aborted) {
          setError(err.message);
          // 403 은 일시 오류가 아니라 정책 거부다 — 폴링을 멈춰 같은 거부를 반복 요청하지 않는다
          // (서버 로그·감사 오염 방지). 권한이 바뀌면 화면 재진입/새로고침으로 다시 시도된다.
          if (err.status === 403) { forbidden = true; setErrorInfo(err); }
        }
      } finally {
        inFlight = false;
        if (active) setLoading(false);
      }
    };

    // 자가 스케줄(지터 적용) — setInterval 대신 매 주기 ±10% 흔들어 다수 사용자 폴링이 한꺼번에
    // 몰리지 않게 분산. 백그라운드 탭(document.hidden)이면 네트워크 호출을 건너뛴다.
    const schedule = () => {
      if (!(intervalMs > 0)) return;   // 1회 조회 — 주기 없음
      const jitter = intervalMs * (0.9 + Math.random() * 0.2);
      timer = setTimeout(loop, jitter);
    };
    const loop = async () => {
      if (!active) return;
      if (typeof document === 'undefined' || !document.hidden) await tick();
      if (active && !forbidden) schedule();
    };
    // 탭이 다시 보이면 즉시 한 번 갱신(백그라운드 동안 멈춰 있던 데이터 최신화).
    const onVisible = () => { if (intervalMs > 0 && active && !forbidden && typeof document !== 'undefined' && !document.hidden) tick(); };

    tick().then(() => { if (active && !forbidden) schedule(); });
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      controller.abort();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, paramsKey, intervalMs]);

  // errorInfo: 403(권한 거부)이면 HttpError, 그 외 null. 공용 ErrorBox 가 자동으로 안내 화면을
  // 그리므로 대개 쓸 필요는 없고, 자체 오류 UI 를 가진 화면이 명시 판정할 때 쓴다.
  return { data, error, errorInfo, loading };
}

/**
 * '불러오는 중' 이 문턱을 넘긴 요청의 서버 쪽 상태를 묻는다(v2.583 — 요청 ID 로 조회).
 * ensurePerfClientConfig 와 같은 이유로 **fetchJson 을 쓰지 않는다** — 401 에 전역 로그아웃이 걸리면
 * 로딩 표시 하나 때문에 세션이 끊긴다. 조회 간격·대상 선택은 perfClient.pollServerStatus 가 갖는다.
 */
export const pollLoadingServerStatus = () => {
  // 토큰 조건을 두지 않는다 — 인증을 끈 설치(AUTH_ENABLED=false)에는 토큰이 없는데도 조회가 필요하다.
  // 이 함수는 3초 넘게 기다리는 요청이 있을 때만 실제로 나가고, 401 은 perfClient 가 조용히 넘긴다.
  pollServerStatus(async (path, params, _signal, opts) => {
    const qs = new URLSearchParams(params || {}).toString();
    const res = await fetch(`${BASE}${path}${qs ? `?${qs}` : ''}`, {
      headers: authHeaders(), cache: 'no-store', signal: timeoutSignal(opts?.timeoutMs || 8_000),
    });
    if (!res.ok) { const e = new Error(`${path} -> ${res.status}`); e.status = res.status; throw e; }
    return res.json();
  });
};

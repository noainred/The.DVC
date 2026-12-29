/**
 * Dell iDRAC power collector via the Redfish API (standard library + undici).
 *
 * Power draw is read from the Chassis Power resource:
 *   GET /redfish/v1/Chassis                      -> chassis members
 *   GET /redfish/v1/Chassis/<id>/Power           -> PowerControl[].PowerConsumedWatts
 * Server identity (model / service tag / power state) is read from:
 *   GET /redfish/v1/Systems                       -> system members
 *   GET /redfish/v1/Systems/<id>                  -> Model, SKU/ServiceTag, PowerState
 *
 * iDRAC uses self-signed certs and sometimes legacy TLS, so we use a dedicated
 * permissive undici dispatcher (independent of import order).
 */

import { envPositive } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import { Agent } from 'undici';
import { classifyBmcVendor } from './vendorMatch.js'; // v2.495: 비-Dell BMC 판별(추가 HTTP 0회)
import { constants as cryptoConstants } from 'node:crypto';
import { config } from '../config.js';
import { ssrfLookup } from '../util/ssrfLookup.js';
import { deviceTlsConnect, isTlsPeerError, tlsPeerErrorOf } from '../security/tlsTrust.js'; // 2026-10-09 S-02: CA 체인 또는 승인 지문 — 자격증명 전에 판정
import { parseDigestChallenge, buildDigestHeader } from './digestAuth.js';
import { pctFromMetric, pickReports, buildIdracUsage } from '../bmusage/parse/idracTelemetry.js'; // v2.613 DEPS2613-02: 같은 모듈을 :1204 에서 동적으로 또 import 하던 것을 이 한 줄로
import { readTextCapped, readJsonCapped } from '../util/readCapped.js';
import { readBodyPrefix } from '../util/readPrefix.js';
import { capStr } from '../util/capStr.js'; // v2.607 SEC2607-03
import { trimTrailingSlashes } from '../util/trimSlashes.js';
import { reqTimeoutMs } from '../util/envTimeout.js';
import { parseThermalTemp, parseThermalFan, parseRedfishSensor } from './sensorDetail.js'; // v2.659: 센서 상세(임계값·상태)
import { dedupNicPorts } from './nicPorts.js'; // v2.728: 같은 물리 포트(NetworkPorts·Ports 두 URL) 중복 제거
import { partHealthRollup } from './invView.js'; // v2.731 A2-02: 하위 시스템 롤업 = 원소 partState(못 읽음을 OK 로, Critical 을 Warning 으로 접지 않는다)
import { trustedRedirect } from '../util/resilientFetch.js'; // v2.612 SEC2612-03
import { fetchMarked, markSent } from '../util/notSent.js';
import { NO_ADDR, guardSend, isAnswer, sendGate } from '../util/sendGuard.js';
import { ssrfBlockReason } from '../util/ssrfBlock.js'; // v2.612 SEC2612-03
import { octalHost, OCTAL_HOST_TEXT } from '../util/ipv4.js';
import { idracAddr } from '../pwrotate/seats.js';
import { BIOS_KEYS } from './biosKeys.js'; // v2.973: 엣지 축약 인벤토리 · 중앙 수신 정제와 같은 목록
import { lifePctOf } from './partLife.js';   // v3.51 부품 수명(⑧) — SSD 잔여 수명 판정 하나
/** 라이선스 항목 문자열 상한(v2.607 SEC2607-03). */
export const LICENSE_FIELD_MAX = 256;

// v2.606(감사 SEC2606-01): 스캔 대역의 **미등록 호스트**가 주는 본문 상한. 서비스 루트·401 오류 본문은 수백 바이트가
//   정상이다 — 상한 없이 res.json()/text() 로 읽으면 gzip 폭탄(전송 2.6MB → 해제 2.6GB) 하나로 프로브 1건이 수백 MB 를
//   먹는다(실측 RSS 640~730MB). 넘으면 그 IP 를 '응답 과대' 로 밝히고 건너뛴다(정상 결과를 지어내지 않는다).
export const PROBE_ROOT_MAX_BYTES = 64 * 1024;
export const AUTH_BODY_MAX_BYTES = 16 * 1024;
export const PROBE_SYSTEMS_MAX_BYTES = 1024 * 1024;
export const OVERSIZED_REASON = '응답 과대(상한 초과 — 이 IP 는 건너뜀)';

// Dedicated dispatcher so iDRAC legacy TLS always works, regardless of the global vCenter dispatcher.
// 2026-10-09 S-02: 인증서는 deviceTlsConnect 가 판정한다 — CA 체인(시스템 루트 + 사설 CA 번들) 또는 관리자가 승인한 지문만
// 받는다(모드는 예전처럼 VC_TLS_REJECT_UNAUTHORIZED 를 따른다 — 미설정 = 판정 · true = CA 체인만 · false = 명시적 예외).
// 구형 TLS 호환 옵션은 그대로 둔다(협상만 넓히고 상대 확인은 판정이 한다).
const BMC_TLS = {
  minVersion: config.vcTlsMinVersion,
  ciphers: config.vcTlsCiphers,
  secureOptions:
    cryptoConstants.SSL_OP_LEGACY_SERVER_CONNECT |
    cryptoConstants.SSL_OP_ALLOW_UNSAFE_LEGACY_RENEGOTIATION,
  timeout: config.idrac.timeoutMs,
};
const dispatcher = new Agent({
  // v2.537: DNS 리바인딩(TOCTOU) 차단 — `lookup: ssrfLookup`(util/ssrfLookup.js 머리말).
  connect: deviceTlsConnect({ subsystem: 'idrac', envKey: 'VC_TLS_REJECT_UNAUTHORIZED', envRaw: process.env.VC_TLS_REJECT_UNAUTHORIZED, mode: config.vcTlsVerifyMode, tls: { ...BMC_TLS, lookup: ssrfLookup } }),
  connectTimeout: config.idrac.timeoutMs,
});
/**
 * 무인증 서비스 루트 조회 전용(스캔 1단계 — `probeIdrac`). 자격증명·토큰을 싣지 않으므로 인증서를 판정하지 않는다
 * (S-02 범위는 '자격증명을 보내는 연결'). 판정 dispatcher 로 두면 스캔 대역의 HTTPS 장비 전부(스위치 웹 UI·프린터 …)가
 * 지문 저장소에 '대기·관찰' 로 쌓인다. ⚠ 이 dispatcher 에 자격증명을 싣는 요청을 보내지 말 것 — 로그인은 `dispatcher` 다.
 */
const probeDispatcher = new Agent({
  connect: { ...BMC_TLS, rejectUnauthorized: false, lookup: ssrfLookup }, // v2.537: lookup: ssrfLookup
  connectTimeout: config.idrac.timeoutMs,
});

/**
 * v2.612(SEC2612-03 — 재현 vcs/rfredir.mjs): BMC(iDRAC·iLO·OME) 요청의 리다이렉트는 **같은 상대만** 따른다.
 *   fetch 기본값(`redirect:'follow'`)은 세션 POST 에 대한 307 을 따라가 `{UserName,Password}` 본문을 **다른 주소로
 *   다시 보냈고**(127.0.0.1 로 재현), IP 리터럴 대상은 dispatcher 의 lookup 가드도 타지 않으며, `X-Auth-Token` 같은
 *   커스텀 헤더는 교차 출처에서도 떼지 않는다. 그렇다고 `redirect:'manual'` 로 통째로 막으면 iDRAC/iLO 의 같은 출처
 *   끝 슬래시 301/308 이 깨진다 — 그래서 **직접 따라가되**:
 *   ① 같은 출처이거나 같은 호스트 이름의 http→https 상향(`trustedRedirect` — 엣지 리버스 프록시와 같은 판단)만 따른다.
 *      호스트가 바뀌지 않으므로 새 SSRF 대상이 생기지 않는다(그래도 대상이 차단 대역이면 거부한다 — ssrfBlockReason 은
 *      호스트가 원래 요청과 다를 때만 의미가 있어 그때만 본다).
 *   ② 교차 출처는 **따라가지 않고 오류**다(본문·자격증명을 보내지 않는다).
 *   ③ 최대 3회. 호출자의 signal(장비 시한)은 모든 hop 에 그대로 걸린다(v2.417 — 세션을 실제로 끊는다).
 */
const BMC_REDIRECT_MAX = 3;
export async function bmcFetch(url, init = {}) {
  let cur = String(url);
  if (octalHost(idracAddr(cur)?.addr)) throw new Error(OCTAL_HOST_TEXT);   // 적은 글자로 본다 — URL 로 풀면 이미 다른 장비의 주소다
  let opts = { ...init, dispatcher: init.dispatcher || dispatcher };
  const originHost = (() => { try { return new URL(cur).hostname.toLowerCase(); } catch { return ''; } })();
  let dropped = false;   // 옮기면서 본문(로그인의 비밀번호)을 떼었다 — 그 뒤의 401 은 비밀번호를 본 답이 아니다
  for (let hop = 0; ; hop++) {
    const res = await fetchMarked(cur, { ...opts, redirect: 'manual' }).catch((e) => { throw hop ? markSent(e) : e; });   // 앞 걸음의 요청은 이미 나갔다(util/notSent.js)
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!loc) return dropped ? Object.defineProperty(res, 'bodyDropped', { value: true }) : res;
    try { await res.body?.cancel?.(); } catch { /* 본문 없음 */ }
    let next;
    try { next = new URL(loc, cur).href; } catch { throw new Error(`BMC 리다이렉트 주소를 읽지 못했습니다(${res.status})`); }
    if (!trustedRedirect(cur, next)) {
      throw new Error(`BMC 가 다른 주소로 리다이렉트했습니다(${res.status} → ${new URL(next).host}) — 자격증명을 보내지 않고 중단합니다`);
    }
    if (new URL(next).hostname.toLowerCase() !== originHost) {
      const blocked = ssrfBlockReason(next);
      if (blocked) throw new Error(`BMC 리다이렉트 대상이 차단 대역입니다(${blocked})`);
    }
    if (hop + 1 > BMC_REDIRECT_MAX) throw new Error(`BMC 리다이렉트가 ${BMC_REDIRECT_MAX}회를 넘었습니다`);
    // 303 과 'POST → 301/302' 는 표준대로 GET(본문 없음)으로 바꾼다.
    const m = String(opts.method || 'GET').toUpperCase();
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && m !== 'GET' && m !== 'HEAD')) {
      dropped = dropped || opts.body !== undefined; opts = { ...opts, method: 'GET', body: undefined };
      if (opts.headers && typeof opts.headers === 'object' && !(opts.headers instanceof Headers)) {
        const { 'Content-Type': _ct, ...rest } = opts.headers; opts.headers = rest;
      }
    }
    cur = next;
  }
}

const basicHeader = (username, password) => 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');

// 호스트별 '성공한 인증 방식' 캐시 — 한 iDRAC에 여러 번 GET(probe 2회, fetchPower 다수)할 때
// 매번 Basic-401 왕복/세션 재생성을 피한다. 세션 토큰은 iDRAC idle 타임아웃(기본 30분)보다 짧게
// 재사용(20분). basic/digest/session 중 무엇이 통했는지 기억.
const AUTH_CACHE = new Map(); // `${base}\0${username}\0${pwFp}` -> { mode, challenge?, token?, location?, base?, at }
const AUTH_TTL_MS = 20 * 60_000;
// v2.591(감사 L4 — 재현): 예전 상한은 512 **FIFO** 였다. 같은 키를 다시 set 해도 순서가 안 바뀌어, 순차 폴링 대상이
// 512 를 넘으면(이 현장 iDRAC 등록 ~965대) 매 주기 전부 밀려났고, Basic 을 끈(세션 전용) iDRAC 은 **주기마다 새
// Redfish 세션을 만들고 지우지 않았다**(재현: 400대 → 2회차 새 세션 0 · 600대 → 매 회차 600개). 세션은 idle
// 만료(기본 30분)까지 남아 iDRAC 세션 상한에 닿으면 로그인 실패가 된다(⚠ 상한 수치·이 현장 Basic 비활성 여부는 미확인).
// 이제 ① **LRU**(조회 성공·갱신 때 뒤로 옮긴다) ② 상한은 등록 규모보다 넉넉히(`IDRAC_AUTH_CACHE_MAX`, 기본 4096)
// ③ 세션 항목이 밀려나거나 새 토큰으로 바뀌면 **옛 세션을 DELETE** 한다(best-effort — 실패해도 idle 만료로 사라진다).
const AUTH_CACHE_MAX = Math.max(64, envPositive(process.env.IDRAC_AUTH_CACHE_MAX, 4096));
/** v2.593: 키별 진행 중인 세션 생성(single-flight). */
const SESSION_INFLIGHT = new Map();
const SESSION_PATH_RE = /^\/redfish\/v1\/SessionService\/Sessions\/[^/?#\s]+$/;
/** 캐시에서 빠지는 세션 항목의 iDRAC 세션을 닫는다(응답을 기다리지 않는다). 같은 base 의 세션 경로만. */
function closeSession(v) {
  if (!v || v.mode !== 'session' || !v.token || !v.base) return;
  let loc = String(v.location || '');
  try { if (/^https?:\/\//i.test(loc)) { const u = new URL(loc); if (`${u.protocol}//${u.host}` !== new URL(v.base).origin) return; loc = u.pathname; } } catch { return; }
  if (!SESSION_PATH_RE.test(loc)) return;
  bmcFetch(`${v.base}${loc}`, { method: 'DELETE', headers: { 'X-Auth-Token': v.token }, signal: AbortSignal.timeout(10_000), dispatcher })
    .then((r) => r.body?.cancel?.()).catch(() => { /* idle 만료로 사라진다 */ });
}
function touchAuthCache(key, val) {
  const prev = AUTH_CACHE.get(key);
  if (prev && prev.token && prev.token !== val.token) closeSession(prev);
  AUTH_CACHE.delete(key); // LRU — 다시 넣어 맨 뒤로
  AUTH_CACHE.set(key, { ...val, at: Date.now() });
  while (AUTH_CACHE.size > AUTH_CACHE_MAX) {
    const k = AUTH_CACHE.keys().next().value;
    closeSession(AUTH_CACHE.get(k));
    AUTH_CACHE.delete(k);
  }
}
/** 조회 성공 — 만료 시각(at)은 그대로 두고 LRU 순서만 뒤로 옮긴다(토큰 재사용 기한은 발급 시각 기준). */
function bumpAuthCache(key) {
  const v = AUTH_CACHE.get(key);
  if (!v) return;
  AUTH_CACHE.delete(key); AUTH_CACHE.set(key, v);
}
/** 테스트 전용 — 캐시 크기·상한 · 키의 계정 부분(LRU 순서, 앞이 먼저 밀려난다). */
/**
 * 텔레메트리 MetricValue → 퍼센트(v2.595, 감사 C2595-02). 예전 `Number(String(v).replace(/[^\d.]/g,''))` 는
 * null·'N/A'·빈 값을 **0%**, '-1'(센서 없음 관례)을 **1%** 로 만들었다 — 주석은 '못 뽑으면 만들지 않는다' 였다.
 * 숫자이거나 '37' · '37 %' · '37.5%' 꼴만 받고 0~100 밖은 퍼센트가 아니다(null).
 * v2.598(감사 IDRAC-2598-02): 정의는 순수 파서 `bmusage/parse/idracTelemetry.js` 로 옮겼다 — 전수 모드 파서도
 *   같은 판정을 써야 하는데 그 파서가 이 파일을 import 하면 순환이 된다. 여기서는 재수출만 한다
 *   (⚠ `export { x } from` 은 이 파일 스코프에 이름을 만들지 않으므로 import + export 두 줄이다 — v2.575).
 */
export { pctFromMetric };

export function authCacheInfo() { return { size: AUTH_CACHE.size, max: AUTH_CACHE_MAX, order: [...AUTH_CACHE.keys()].map((k) => k.split('\0')[1]) }; }
// 비밀번호 지문(비-암호 djb2) — 캐시 키에 포함해, 같은 호스트/계정을 '다른 비밀번호'로 시도할 때
// 이전(정확한 비번)의 세션 토큰이 잘못 재사용되지 않게 한다(평문은 키에 담지 않음).
function pwFingerprint(pw) {
  let h = 5381;
  const s = String(pw);
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * Redfish GET — Basic 인증 → 401이면 (1) Digest 챌린지 시 Digest, (2) 아니면 세션 토큰
 * (POST SessionService/Sessions → X-Auth-Token)으로 자동 재시도한다. 일부 iDRAC은 보안 강화로
 * Redfish의 Basic 인증을 비활성화하고 세션 토큰만 허용한다(웹 UI 로그인은 되는데 Basic만 막힘 —
 * '계정 맞는데 인증실패'의 실제 원인). 응답 객체를 그대로 반환(401이면 세 방식 모두 실패).
 */
async function rawGet(base, pathname, username, password, timeoutMs = config.idrac.timeoutMs, outerSignal = null) {
  // v2.621(감사 LIFE-02): 호출자 signal(단계·장비 시한)을 요청마다 건시한과 합친다 — 예전에는 건시한만 있어 호출자가 결과를
  //   포기한 뒤에도 GET 이 BMC 로 계속 나갔다. ⚠ 키마다 공유하는 세션 생성(SESSION_INFLIGHT)에는 걸지 않는다 — 한 호출자의
  //   취소가 같은 생성을 기다리는 다른 호출자에게 '세션 실패 → 401' 로 번지면 authGuard 가 멀쩡한 서버를 멈춘다.
  const sigOf = (shared) => (outerSignal && !shared ? AbortSignal.any([AbortSignal.timeout(timeoutMs), outerSignal]) : AbortSignal.timeout(timeoutMs));
  const doFetch = (headers, method = 'GET', path = pathname, body, shared = false) => bmcFetch(`${base}${path}`, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body,
    signal: sigOf(shared),
    dispatcher,
  });
  const drain = async (r) => { try { await r.body?.cancel?.(); } catch { /* */ } };
  const key = `${base}\0${username}\0${pwFingerprint(password)}`;
  const cached = AUTH_CACHE.get(key);

  // 캐시된 성공 방식이 있으면 그것부터(만료 전) — Basic-401 왕복 생략.
  if (cached && Date.now() - cached.at < AUTH_TTL_MS) {
    if (cached.mode === 'session' && cached.token) {
      const r = await doFetch({ 'X-Auth-Token': cached.token });
      if (r.status !== 401) { bumpAuthCache(key); return r; }
      await drain(r);
      // v2.593(감사 R2593-01): 그 사이 다른 요청이 새 세션으로 바꿔 끼웠으면(옛 토큰은 DELETE 됐다) 그 토큰으로 1회
      //   다시 본다 — 교체를 '인증 실패' 로 읽으면 authGuard 가 멀쩡한 서버의 주기 수집을 멈춘다.
      const now = AUTH_CACHE.get(key);
      if (now && now.mode === 'session' && now.token && now.token !== cached.token) {
        const r2 = await doFetch({ 'X-Auth-Token': now.token });
        if (r2.status !== 401) { bumpAuthCache(key); return r2; }
        await drain(r2);
      }
      if (AUTH_CACHE.get(key)?.token === cached.token) AUTH_CACHE.delete(key); // 토큰 만료 → 아래에서 재수립(이미 무효라 DELETE 하지 않는다)
    } else if (cached.mode === 'digest' && cached.challenge) {
      const r = await doFetch({ Authorization: buildDigestHeader({ username, password, method: 'GET', uri: pathname, challenge: cached.challenge }) });
      if (r.status !== 401) { bumpAuthCache(key); return r; }
      AUTH_CACHE.delete(key); await drain(r);
    }
  }

  // 1) Basic
  const res = await doFetch({ Authorization: basicHeader(username, password) });
  if (res.status !== 401) { if (res.ok) touchAuthCache(key, { mode: 'basic' }); return res; }

  // 2) Digest 챌린지면 Digest
  const challenge = parseDigestChallenge(res.headers.get('www-authenticate'));
  // Basic 401 본문 소진(undici 소켓 반환) — 챌린지 유무 관계없이. v2.591(감사 F3 부수): 버리지 않고 **읽어서** 응답에
  //   붙인다 — 스캔(probeIdrac)이 그 본문으로 iDRAC 의 오류 메시지를 읽으면 원인 진단용 **추가 인증 1회**가 사라진다
  //   (IP 당 3~4회 → 2~3회). 본문은 작다(Redfish 오류 JSON). 읽기 실패는 빈 문자열(예전 drain 과 같은 효과).
  //   v2.606(SEC2606-01): 앞 16KB 까지만 읽는다 — 넘으면 본문을 버리고 `basicAuthBodyCapped` 로 알린다(잘린 JSON 은 어차피 못 읽는다).
  const pre = await readBodyPrefix(res, AUTH_BODY_MAX_BYTES).catch(() => ({ text: '', capped: false }));
  const basicAuthBody = pre.capped ? '' : pre.text;
  try {
    Object.defineProperty(res, 'basicAuthBody', { value: basicAuthBody, enumerable: false });
    Object.defineProperty(res, 'basicAuthBodyCapped', { value: pre.capped === true, enumerable: false });
  } catch { /* 응답 객체가 막혀 있으면 예전처럼 재요청으로 읽는다 */ }
  if (challenge) {
    const r = await doFetch({ Authorization: buildDigestHeader({ username, password, method: 'GET', uri: pathname, challenge }) });
    if (r.ok) { touchAuthCache(key, { mode: 'digest', challenge }); return r; }
    // Digest가 401이어도 여기서 반환하면 3단계(세션)에 못 감 → 3단 폴백이 사실상 2단이 된다.
    // Digest 광고하지만 실패하는 펌웨어(SHA-256 챌린지·digest 로그인 비활성 등)를 위해 세션으로 진행.
    await drain(r);
  }

  // 3) 세션 토큰 폴백(Basic/Digest 비활성 iDRAC)
  // v2.593(감사 R2593-01 — 재현): 같은 키로 동시에 캐시를 놓친 요청이 **각자** 세션을 만들면, 뒤 요청의
  //   touchAuthCache 가 앞 요청의 세션을 DELETE 해 앞 요청의 GET 이 401 이 됐다(3동시 호출에 1건) — 그 401 한 번이
  //   authGuard 로 그 서버의 주기 수집을 멈춘다. 세션 생성은 **키마다 한 번만**(진행 중인 생성을 공유) 한다.
  // v2.622(감사 LEFT-01): 세션 단계의 **비-401 실패**(POST 5xx·429·시한 초과·연결 끊김, 토큰 GET 시한 초과)를 예전처럼
  //   삼키고 Basic 401 을 돌려주면 get() 이 authFailed 로 올려 authGuard 가 **멀쩡한 서버의 주기 수집을 멈췄다**(세션 상한
  //   503·느린 BMC 만으로 재현). 자격증명 거부로 보는 것은 세션 POST 가 명시적으로 401·403 을 줬을 때(와 세션 미지원 4xx —
  //   그때는 Basic 401 이 유일한 판정 근거다)뿐이고, 나머지는 authFailed 없는 일시 오류로 던진다.
  const transient = (detail, cause) => {
    const err = new Error(`iDRAC 세션 생성 단계 일시 오류(${detail}) — 자격증명 거부로 보지 않는다`);
    err.sessionTransient = true;
    if (cause) err.cause = cause;
    return err;
  };
  let sess;
  try {
    let inflight = SESSION_INFLIGHT.get(key);
    if (!inflight) {
      inflight = (async () => {
        const sres = await doFetch({}, 'POST', '/redfish/v1/SessionService/Sessions', JSON.stringify({ UserName: username, Password: password }), true);
        const token = sres.headers.get('x-auth-token');
        const location = sres.headers.get('location') || '';
        await drain(sres);
        if ((sres.status === 201 || sres.ok) && token) {
          touchAuthCache(key, { mode: 'session', token, location, base });
          return { token, status: sres.status };
        }
        return { token: null, status: sres.status };
      })().finally(() => SESSION_INFLIGHT.delete(key));
      SESSION_INFLIGHT.set(key, inflight);
    }
    sess = await inflight;
  } catch (e) {
    // v2.621(감사 LIFE-02): 호출자가 취소한 것을 '세 방식 모두 실패(401)' 로 바꾸지 않는다 — 취소는 취소로 올린다.
    if (outerSignal?.aborted) throw e;
    throw transient(e?.name === 'TimeoutError' ? '세션 POST 시한 초과' : `세션 POST 실패: ${String(e?.message || e).slice(0, 120)}`, e);
  }
  if (sess.token) {
    try {
      return await doFetch({ 'X-Auth-Token': sess.token });
    } catch (e) {
      if (outerSignal?.aborted) throw e;
      throw transient(e?.name === 'TimeoutError' ? '세션 토큰 GET 시한 초과' : `세션 토큰 GET 실패: ${String(e?.message || e).slice(0, 120)}`, e);
    }
  }
  // 세션 POST 가 5xx·429(세션 상한·BMC 바쁨)면 자격증명을 판정할 근거가 없다 — 일시 오류.
  if (sess.status >= 500 || sess.status === 429) throw transient(`세션 POST 응답 ${sess.status}`);
  return res; // 세 방식 모두 실패 — 401(자격증명/권한/잠금)
}

/**
 * 비밀번호를 **한 번만** 보내는 로그인(키볼트의 ‘먼저 확인’ · 접속 시험). rawGet 의 차례(Basic → Digest → 세션)는 방식마다 한 번씩 보내, 틀린 비밀번호 하나로 장비의 실패를 두세 번 쌓는다(가짜 장비로 셈).
 *   어느 방식으로 보낼지는 **비밀번호 없이** 정한다: ① 이 장비에서 전에 통한 방식(AUTH_CACHE — 다른 계정으로 통한 것이어도 된다) ② 인증 없는 요청에 장비가 알려 주는 방식(WWW-Authenticate)
 *   ③ 알려 주지 않으면 Redfish 표준 로그인(세션 만들기) — 그 주소가 없는 장비(404 · 405 · 501)만 Basic. 통한 방식을 기억해 뒤따르는 읽기도 그 방식으로 간다.
 *   ⚠ 실제 장비가 무엇을 알려 주는지는 확인하지 못했다(가짜 장비로만). 거부(401 · 세션은 400 · 401 · 403)만 authFailed 이고, 바쁨(5xx · 429) · 닿지 않음은 거부로 말하지 않는다.
 */
export async function loginSingle(entry, { maySend = null, log = null } = {}) {
  const base = String(entry?.host || '').replace(/\/+$/, ''); const { username, password } = entry; const key = `${base}\0${username}\0${pwFingerprint(password)}`; const probe = '/redfish/v1/Chassis';
  const secret = guardSend(dispatcher, sendGate(maySend, { onSent: log?.sent }));   // 비밀을 실은 요청만 — 쓰기 직전에 아직 보내도 되는지 묻고, 실었다고 적는다(util/sendGuard.js)
  const send = (path, headers = {}, method = 'GET', body, via = dispatcher) => bmcFetch(`${base}${path}`, { method, headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body, signal: AbortSignal.timeout(config.idrac.timeoutMs), dispatcher: via });
  const drain = async (r) => { try { await r.body?.cancel?.(); } catch { /* */ } };
  const judge = (r, rejects) => {
    if (r.status >= 500 || r.status === 429) throw Object.assign(new Error(`iDRAC 로그인 단계 일시 오류(응답 ${r.status}) — 자격증명 거부로 보지 않는다`), { sessionTransient: true, status: r.status });
    if (rejects.includes(r.status)) log?.settled();
    if (rejects.includes(r.status)) throw Object.assign(new Error('iDRAC 인증 실패(401) — 사용자/비밀번호 확인'), { authFailed: true, status: 401 });
  };
  let how = ''; for (const [k, v] of AUTH_CACHE) if (k.startsWith(`${base}\0`) && v?.mode) how = v.mode;   // 뒤에 있을수록 최근에 쓴 것(LRU)
  let challenge = null;
  if (how !== 'basic' && how !== 'session') {
    const r = await send(probe); const www = String(r.headers.get('www-authenticate') || '').slice(0, 2048); await drain(r);
    const basic = r.status === 401 && /(?:^|,)\s*basic\b/i.test(www); challenge = r.status === 401 && !basic ? parseDigestChallenge(www) : null; how = basic ? 'basic' : challenge ? 'digest' : 'session';   // 둘 다 알려 주면 주기 수집이 먼저 쓰는 Basic
  }
  if (how === 'session') {
    const r = await send('/redfish/v1/SessionService/Sessions', {}, 'POST', JSON.stringify({ UserName: username, Password: password }), secret);
    const token = r.headers.get('x-auth-token'); const location = r.headers.get('location') || ''; await drain(r); const none = NO_ADDR.includes(r.status);
    if (r.bodyDropped && !none) throw Object.assign(new Error(`iDRAC 이 세션 만들기를 다른 주소로 옮겼습니다(그 주소의 응답 ${r.status}) — 비밀번호가 맞는지는 듣지 못했습니다`), { status: r.status });
    if (!none) judge(r, [400, 401, 403]);
    if (r.ok && token) { log?.settled(); touchAuthCache(key, { mode: 'session', token, location, base }); return; }
    if (!none) throw Object.assign(new Error(`iDRAC 세션을 만들지 못했습니다(응답 ${r.status})`), { status: r.status });
    log?.settled(); how = 'basic';
  }
  const r = await send(probe, { Authorization: how === 'digest' ? buildDigestHeader({ username, password, method: 'GET', uri: probe, challenge }) : basicHeader(username, password) }, 'GET', undefined, secret);
  await drain(r); judge(r, [401]); if (isAnswer(r.status)) log?.settled(); if (!r.ok && r.status !== 404) throw Object.assign(new Error(`Redfish ${probe} -> ${r.status} ${r.statusText}`), { status: r.status });   // 같은 답을 들으려고 비밀번호를 한 번 더 싣지 않는다
  touchAuthCache(key, how === 'digest' ? { mode: 'digest', challenge } : { mode: 'basic' });
}

async function get(base, pathname, username, password, { signal = null } = {}) {
  const res = await rawGet(base, pathname, username, password, undefined, signal); // v2.621(감사 LIFE-02): 호출자 signal 전달(없으면 예전 그대로)
  // 오류 응답은 본문을 소진(cancel)한 뒤 throw — undici는 미소진 본문이 소켓을 붙잡아
  // 다수 iDRAC 폴링/스캔에서 연결·FD 누수가 누적된다.
  // v2.590(감사 F1): 자격증명 거부를 **출처에서 못 박는다** — `authFailed`·`status` 를 싣는다. 폴러가 문구를
  // 추측하지 않고 주기 수집을 멈출 수 있게. ⚠ 문구에 `401` 을 넣은 이유: 예전 문구
  // 'iDRAC 인증 실패 (사용자/비밀번호 확인)' 에는 숫자가 없어 `fetchUsage` 의 `/\b40[13]\b/` 판정이
  // 401 을 **'unreachable'** 로 분류했다(베어메탈 사용률의 iDRAC 경로가 인증 실패에도 정지하지 않던 원인).
  if (res.status === 401) {
    try { await res.body?.cancel?.(); } catch { /* */ }
    const err = new Error('iDRAC 인증 실패(401) — 사용자/비밀번호 확인');
    err.authFailed = true; err.status = 401;
    throw err;
  }
  if (!res.ok) {
    try { await res.body?.cancel?.(); } catch { /* */ }
    const err = new Error(`Redfish ${pathname} -> ${res.status} ${res.statusText}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * v3.8.0 디스크 배드 섹터 이력(`diskbad/lclog.js`) 전용 — **본문 상한이 있는** Redfish GET.
 * `get()` 은 `res.json()` 을 상한 없이 읽는다(인벤토리 응답은 작다). Lifecycle 로그 쪽은 한 쪽에 메시지가 수십~수백 건이라
 * 상한을 둔다(넘으면 던진다 — 호출부가 '읽기 실패' 로 밝힌다). 인증 실패는 `get()` 과 같은 모양(authFailed · status)으로 던진다.
 * @param {{host:string, username:string, password:string}} entry
 * @param {string} pathname  `/redfish/v1/...`(쿼리 포함)
 * @param {{signal?:AbortSignal|null, maxBytes?:number}} [opts]
 */
export async function redfishGetCapped(entry, pathname, { signal = null, maxBytes = 8 * 1048576 } = {}) {
  const base = String(entry?.host || '').replace(/\/+$/, '');
  const res = await rawGet(base, pathname, entry.username, entry.password, undefined, signal);
  if (res.status === 401) {
    try { await res.body?.cancel?.(); } catch { /* */ }
    const err = new Error('iDRAC 인증 실패(401) — 사용자/비밀번호 확인');
    err.authFailed = true; err.status = 401;
    throw err;
  }
  if (!res.ok) {
    try { await res.body?.cancel?.(); } catch { /* */ }
    const err = new Error(`Redfish ${pathname.split('?')[0]} -> ${res.status} ${res.statusText || ''}`.trim());
    err.status = res.status;
    throw err;
  }
  return readJsonCapped(res, maxBytes, 'iDRAC 응답');
}

/**
 * v3.52 물리서버 원격 전원 · 위치 LED(⑦ ⑥) 전용 — **상태를 바꾸는** Redfish 요청(POST · PATCH) 한 번.
 *  · 인증 방식은 바로 앞의 GET(rawGet)이 세운 것(Basic · Digest · 세션 토큰 — AUTH_CACHE)을 그대로 쓴다. 호출부가 먼저 같은 장비에 GET 을 한다
 *    (System 자원을 읽어 허용 값을 확인한다) — 그래서 여기서는 인증 방식을 새로 찾는 왕복을 하지 않는다.
 *  · **다시 보내지 않는다**: 401 이면 그대로 돌려준다(요청이 장비에 닿지 않았는지 알 수 없으니 같은 동작을 두 번 일으키지 않게 — 계정 잠금도 피한다).
 *    시한 초과 · 연결 끊김도 던진다(호출부가 ‘장비가 받았는지 모름’ 으로 밝힌다).
 *  · 응답 본문은 앞 16KB 까지만 읽는다(오류 메시지용).
 * @returns {Promise<{ status:number, ok:boolean, text:string }>}
 */
export async function redfishSend(entry, method, pathname, body, { signal = null, timeoutMs = 30_000, headers = {} } = {}) {
  if (!['POST', 'PATCH', 'DELETE'].includes(method)) throw new Error('redfishSend: POST · PATCH · DELETE 만');   // DELETE — v3.52 이벤트 구독 지우기(⑬)
  const base = String(entry?.host || '').replace(/\/+$/, '');
  const { username, password } = entry || {};
  const key = `${base}\0${username}\0${pwFingerprint(password)}`;
  const cached = AUTH_CACHE.get(key);
  const auth = cached && Date.now() - cached.at < AUTH_TTL_MS && cached.mode === 'session' && cached.token ? { 'X-Auth-Token': cached.token }
    : cached && cached.mode === 'digest' && cached.challenge ? { Authorization: buildDigestHeader({ username, password, method, uri: pathname, challenge: cached.challenge }) }
      : { Authorization: basicHeader(username, password) };
  const sig = signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs);
  const res = await bmcFetch(`${base}${pathname}`, {
    method, signal: sig, dispatcher,
    headers: { Accept: 'application/json', ...(method === 'DELETE' ? {} : { 'Content-Type': 'application/json' }), ...headers, ...auth },
    ...(method === 'DELETE' ? {} : { body: JSON.stringify(body ?? {}) }),
  });
  const pre = await readBodyPrefix(res, AUTH_BODY_MAX_BYTES).catch(() => ({ text: '', capped: false }));
  return { status: res.status, ok: res.ok, text: pre.capped ? '' : pre.text };
}

/**
 * Redfish NIC 포트의 '설치된 카드 속도'(Mbps)를 추출한다. 정격/최고(SupportedLinkCapabilities·
 * MaxSpeedGbps)를 현재 링크속도보다 우선해, 포트가 다운(current=0)이어도 10G/25G 카드를 식별한다.
 * ⚠️ 과거 버그: `num(current) ?? caps` 는 current=0에서 0으로 단락돼 정격 폴백이 무시됐다.
 */
export function nicPortSpeedMbps(p = {}) {
  const toMb = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  const caps = Math.max(0, ...((p.SupportedLinkCapabilities || []).map((c) => toMb(c.LinkSpeedMbps))));
  return caps || (toMb(p.MaxSpeedGbps) * 1000) || (toMb(p.CurrentSpeedGbps) * 1000) || toMb(p.CurrentLinkSpeedMbps) || null;
}

/**
 * iDRAC이 401과 함께 돌려주는 실제 오류 메시지를 캡처한다(잘못된 자격증명 vs 계정 잠금 vs
 * 로그인 권한 없음 구분용). Redfish 오류는 error['@Message.ExtendedInfo'][].Message에 담긴다.
 * 진단 전용이라 실패 IP에만 1회 추가 호출(스캔 대다수인 무응답 IP는 여기 오지 않음).
 */
async function readIdracAuthMessage(base, pathname, username, password, timeoutMs) {
  try {
    const res = await bmcFetch(`${base}${pathname}`, {
      headers: { Authorization: basicHeader(username, password), Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs), dispatcher,
    });
    // v2.606(SEC2606-01): 앞 16KB 까지만. 넘으면 메시지를 읽지 않는다(잘린 JSON — 지어내지 않는다).
    const pre = await readBodyPrefix(res, AUTH_BODY_MAX_BYTES).catch(() => ({ text: '', capped: false }));
    return pre.capped ? '' : idracAuthMessageFrom(pre.text);
  } catch { return ''; }
}

/** Redfish 오류 본문(문자열)에서 iDRAC 메시지를 뽑는다(순수 — v2.591). JSON 이 아니면 빈 문자열. */
export function idracAuthMessageFrom(text) {
  let body = null;
  try { body = JSON.parse(String(text || '')); } catch { return ''; }
  const err = body?.error;
  const info = err?.['@Message.ExtendedInfo'];
  let msg = (Array.isArray(info) && info[0]?.Message) || err?.message || '';
  msg = String(msg).replace(/\s+/g, ' ').trim();
  return msg ? msg.slice(0, 160) : '';
}

/**
 * v2.611(감사 COL2611-01): 시스템 식별값(서비스태그) — **벤더를 보고** 고른다.
 *   Dell 은 `SKU` 가 서비스태그라(ESXi 매핑·파트 장비 키의 근거) 예전 순서(SKU → SerialNumber)를 유지한다.
 *   HPE iLO 의 `SKU` 는 **주문 제품번호**(예: 867959-B21 — 같은 모델이면 전부 같다)이고 서버마다 다른 값은 `SerialNumber` 다
 *   (HPE iLO REST 문서: ComputerSystem 의 SKU 와 SerialNumber 는 별개 속성). 예전에는 벤더를 보지 않아 같은 모델 HPE 가
 *   전부 같은 서비스태그가 되어 원격 인벤토리 dedup·파트 장애 키·전력 합계의 '같은 물리 서버' 판정에서 **하나로 합쳐졌다**.
 *   판정: 등록부 vendor==='hpe' 또는 Manufacturer 가 HPE/HP/Hewlett.
 */
export function isHpeSystem(sys, vendor = '') {
  if (String(vendor || '').trim().toLowerCase() === 'hpe') return true;
  const m = String(sys?.Manufacturer || '').trim();
  return /^(hpe|hp)\b/i.test(m) || /hewlett/i.test(m);
}
export function systemServiceTag(sys, vendor = '') {
  if (!sys || typeof sys !== 'object') return '';
  const sku = typeof sys.SKU === 'string' ? sys.SKU : '';   // 예전과 같은 원문(Dell 키가 바뀌지 않게 다듬지 않는다)
  const sn = typeof sys.SerialNumber === 'string' ? sys.SerialNumber : '';
  return isHpeSystem(sys, vendor) ? (sn || sku) : (sku || sn);
}

/**
 * Fetch current power (Watts) and identity for one iDRAC.
 * Returns { watts, model, serviceTag, powerState, chassis }.
 * Throws on connection / auth failure.
 */
export async function fetchPower(entry) {
  const base = entry.host.replace(/\/+$/, '');
  const { username, password } = entry;

  // 1) sum PowerConsumedWatts across all chassis
  const chassisRoot = await get(base, '/redfish/v1/Chassis', username, password);
  const members = (chassisRoot.Members || []).map((m) => m['@odata.id']).filter(Boolean);
  let watts = null;
  // v2.602(LEFT2602-04): 섀시 하나의 Power 조회 실패를 삼키면 **부분 합을 전체 전력**으로 보고한다(오류 없이 틀린 값).
  //   404 는 'Power 가 없는 섀시'(인클로저·백플레인)라 정상적으로 건너뛰고, 401 은 authGuard 가 보도록 다시 던진다.
  //   그 밖의 실패는 개수를 세어 partial·failedChassis 로 밝힌다(값은 버리지 않는다 — 적재 여부는 호출부가 정한다).
  let failedChassis = 0;
  let failedReason = '';
  for (const m of members) {
    let power;
    try { power = await get(base, `${m}/Power`, username, password); } catch (e) {
      if (e?.status === 401 || e?.authFailed) throw e;
      if (e?.status === 404) continue;
      failedChassis += 1;
      if (!failedReason) failedReason = String(e?.message || e).slice(0, 200);
      continue;
    }
    for (const pc of power.PowerControl || []) {
      const w = num(pc.PowerConsumedWatts);
      if (w != null) watts = (watts || 0) + w;
    }
  }

  // 2) best-effort identity (model / service tag / power state)
  let model = '', serviceTag = entry.serviceTag || '', powerState = '';
  try {
    const sysRoot = await get(base, '/redfish/v1/Systems', username, password);
    const first = (sysRoot.Members || [])[0]?.['@odata.id'];
    if (first) {
      const sys = await get(base, first, username, password);
      model = [sys.Manufacturer, sys.Model].filter(Boolean).join(' ').trim();
      serviceTag = systemServiceTag(sys, entry.vendor) || serviceTag;
      powerState = sys.PowerState || '';
    }
  } catch { /* identity is optional */ }

  // 조회 자체가 실패해 값이 없으면 '미지원 모델' 이라 추측하지 않는다 — 실패 사유를 그대로 올린다.
  if (watts == null && failedChassis) throw new Error(`섀시 Power 조회 실패(${failedChassis}/${members.length}): ${failedReason}`);
  if (watts == null) throw new Error('전력 정보를 찾을 수 없습니다 (Redfish Power 미지원 모델일 수 있음).');
  const out = { watts: Math.round(watts), model, serviceTag, powerState, chassis: members.length };
  if (failedChassis) { out.partial = true; out.failedChassis = failedChassis; out.failedReason = failedReason; }
  return out;
}

// BIOS/CMOS attributes worth surfacing prominently (others are kept as a count).
// v2.973: 목록(BIOS_KEYS)은 idrac/biosKeys.js 하나 — 엣지 축약 인벤토리 · 중앙 수신 정제가 같은 목록을 쓴다.

const firstMember = (root) => (root?.Members || [])[0]?.['@odata.id'];

/**
 * Probe one IP to decide whether it is a Dell iDRAC: checks the Redfish service
 * root (reachability + Dell signature) and, with credentials, reads the system
 * identity (service tag / model / hostname). Short-timeout and quiet — used for
 * scanning an IP range. Returns:
 *   { ok:false, reason }                         // not reachable / not Redfish
 *   { ok:true, isIdrac, dell, authFailed,        // reachable Redfish
 *     model, manufacturer, serviceTag, hostName }
 */
export async function probeIdrac(host, username, password, timeoutMs = 3000, { credsFor = null } = {}) {
  let base = String(host).replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) base = `https://${base}`;
  // 1) Redfish service root (no auth). Identifies Redfish + Dell signature.
  //    2026-10-09 S-02: 자격증명이 없는 요청이라 판정하지 않는 probeDispatcher — 로그인(2단계)은 rawGet 이 판정 dispatcher 로 한다.
  let root;
  try {
    const res = await bmcFetch(`${base}/redfish/v1`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs), dispatcher: probeDispatcher });
    if (!res.ok && res.status !== 401) return { ok: false, reason: `HTTP ${res.status}` };
    // v2.606(SEC2606-01): 64KB 상한. 넘으면 '응답 과대' 로 이 IP 를 건너뛴다. JSON 이 아니면 예전처럼 빈 객체.
    let text;
    try { text = await readTextCapped(res, PROBE_ROOT_MAX_BYTES, '서비스 루트'); } catch (e) {
      if (/상한/.test(String(e?.message))) return { ok: false, reason: OVERSIZED_REASON, oversized: true };
      text = '';
    }
    try { root = JSON.parse(text); } catch { root = {}; }
  } catch (err) {
    return { ok: false, reason: err.name === 'TimeoutError' ? 'timeout' : err.message };
  }
  const sig = JSON.stringify(root || {}).toLowerCase();
  let dell = root?.Vendor === 'Dell' || Boolean(root?.Oem?.Dell) || sig.includes('idrac') || sig.includes('dell');
  // v2.495: 벤더 판별(순수 vendorMatch) — 이미 받은 루트 문서만 쓴다. 기존 dell 식은 회귀 방지를 위해
  // 그대로 두고 OR 로만 확장한다. 두 반환 지점(인증 실패·성공) 모두 이 필드를 실어야 한다 — HPE 는
  // Dell 계정이 거부돼 **인증 실패 분기**로 빠지는 것이 기본 경로이기 때문.
  const vend = classifyBmcVendor({ root });
  if (vend.vendor === 'dell') dell = true;
  const vendorFields = () => ({ redfish: vend.redfish, vendor: vend.vendor, vendorLabel: vend.label, vendorEvidence: vend.evidence, product: vend.product });
  // v2.610: 벤더별 계정 선택(Dell iDRAC + HPE iLO 동시 스캔). 서비스 루트는 **인증 없이** 받았으므로 로그인하기 전에
  //   벤더를 안다 — 그 벤더의 계정으로 **한 번만** 로그인한다. HPE 에 Dell 계정을 보내면 매 스캔마다 iLO 에 실패 로그인이
  //   쌓여 계정이 잠긴다. credsFor 가 null 을 주면 로그인하지 않고 `noCreds` 로 돌려준다(시도하지 않은 것 — 인증 실패가 아니다).
  const bmcKind = dell ? 'dell' : (vend.vendor || 'unknown');
  if (typeof credsFor === 'function') {
    const c = credsFor(bmcKind);
    if (!c || !c.username || !c.password) return { ok: true, isIdrac: dell, dell, authFailed: false, noCreds: true, credSet: '', ...vendorFields() };
    username = c.username; password = c.password;
  }
  const credSet = typeof credsFor === 'function' ? (bmcKind === 'hpe' ? 'ilo' : 'idrac') : '';
  const bmcName = bmcKind === 'hpe' ? 'iLO' : 'iDRAC';

  // 2) System identity (with auth). rawGet이 Basic → Digest → 세션 토큰 순으로 자동 시도한다.
  let model = '', manufacturer = '', serviceTag = '', hostName = '', authHint = '';
  // 로그인이 통한 것을 본 적이 있는가 — 무응답 · 끊김 · 5xx 는 ‘통과’ 도 ‘거부’ 도 아니다. 예전에는 통과로 읽혀, 대역 계정이 맞지 않는 장비의 저장된 계정까지 대역 계정으로 덮었다(재현).
  let loginOk = false;
  try {
    const sres = await rawGet(base, '/redfish/v1/Systems', username, password, timeoutMs);
    if (sres.status === 401 && sres.basicAuthBodyCapped) {
      try { await sres.body?.cancel?.(); } catch { /* */ }
      return { ok: false, reason: OVERSIZED_REASON, oversized: true };   // v2.606(SEC2606-01)
    }
    if (sres.status === 401) {
      // Basic·Digest·세션 토큰 모두 거부됨 → iDRAC이 준 실제 오류 메시지를 캡처해 원인을 구분한다
      // (잘못된 자격증명 vs 계정 잠금 vs 로그인 권한 없음). iDRAC 메시지가 있으면 그대로 노출.
      // v2.591: rawGet 이 이미 받은 Basic 401 본문을 쓴다 — 없을 때만(예전 경로) 한 번 더 요청한다.
      const idracMsg = typeof sres.basicAuthBody === 'string'
        ? idracAuthMessageFrom(sres.basicAuthBody)
        : await readIdracAuthMessage(base, '/redfish/v1/Systems', username, password, timeoutMs);
      const lockish = /lock|attempt|exceed|잠금|blocked|denied/i.test(idracMsg);
      const privish = /privile|permission|not allow|권한|access/i.test(idracMsg);
      authHint = idracMsg
        ? (lockish ? `계정 잠금 추정 — ${bmcName}: "${idracMsg}"`
          : privish ? `로그인 권한 없음 추정 — ${bmcName}: "${idracMsg}"`
            : `자격증명 거부 — ${bmcName}: "${idracMsg}"`)
        : `자격증명 거부${bmcName === 'iLO' ? '(iLO 계정)' : ''} — Basic·Digest·세션 인증 모두 실패(사용자/비밀번호/로그인 권한/계정 잠금 확인)`;
      return { ok: true, isIdrac: dell, dell, authFailed: true, authHint, credSet, ...vendorFields() };
    }
    if (sres.ok) {
      loginOk = true;
      const sroot = JSON.parse(await readTextCapped(sres, PROBE_SYSTEMS_MAX_BYTES, 'Systems'));   // v2.606: 상한(1MB)
      const first = firstMember(sroot);
      if (first) {
        const s2 = await rawGet(base, first, username, password, timeoutMs);
        if (s2.ok) {
          const s = JSON.parse(await readTextCapped(s2, PROBE_SYSTEMS_MAX_BYTES, 'System'));   // v2.606: 상한(1MB)
          model = s.Model || ''; manufacturer = s.Manufacturer || '';
          serviceTag = systemServiceTag(s, bmcKind === 'hpe' ? 'hpe' : ''); hostName = s.HostName || '';
        }
      }
    }
  } catch (e) {
    // 2026-10-09 S-02: 인증서 판정 거부는 '정체 확인 실패(선택)' 가 아니다 — 로그인을 시도하지 못했으므로 발견으로 세면
    //   확인되지 않은 장비가 등록된다. 접속 실패로 돌려주고(자격증명은 나가지 않았다) 대기 지문은 장비 신뢰 화면에 남는다.
    if (isTlsPeerError(e)) return { ok: false, reason: tlsPeerErrorOf(e).message, tlsUntrusted: true, ...vendorFields() };
    /* identity optional; service root already classified it */
  }

  if ((manufacturer + model).toLowerCase().includes('dell')) dell = true;
  // 인증이 통했으면 Manufacturer/Model 로 벤더 판별을 보강한다(Oem 키가 없는 범용 BMC 등).
  const vend2 = (vend.vendor === 'unknown' && (manufacturer || model)) ? classifyBmcVendor({ root, manufacturer, model }) : vend;
  if (vend2.vendor === 'dell') dell = true;
  return {
    ok: true, isIdrac: dell, dell, authFailed: false, ...(loginOk ? {} : { loginUnknown: true }), model, manufacturer, serviceTag, hostName, credSet,
    redfish: vend2.redfish, vendor: dell ? 'dell' : vend2.vendor, vendorLabel: dell ? 'Dell' : vend2.label, vendorEvidence: vend2.evidence, product: vend2.product,
  };
}

/**
 * Collect a rich hardware/firmware inventory from one iDRAC via Redfish:
 * hostname, service tag, BIOS version + key CMOS settings, iDRAC firmware,
 * IPMI version, CPU/memory summary, health, and iDRAC network identity.
 * Best-effort: missing sub-resources are tolerated.
 *
 * v2.548 F1 — `inv.collections`(컬렉션별 'ok'|'failed') + `inv.reachable` 메타를 싣는다. 이 함수는
 * 모든 블록이 `catch {}` 라 **어떤 경우에도 던지지 않고**, 연결 거부 호스트에도 29ms 만에 `collectedAt`
 * 이 신선한 **빈 인벤토리**를 돌려준다. 그래서 파트 장애 판정(`partfault/`)이 '부품 0개 = 정상' 으로
 * 읽어 열린 장애를 거짓으로 닫았다. 소비처는 실패한 컬렉션의 열린 장애를 **닫지 않고 보류**한다
 * (`HOLD_REASON.collectionFailed`). 키 이름은 `partfault/types.js COLLECTION_KINDS` 와 글자 그대로 같다.
 */
export async function fetchInventory(entry) {
  const base = entry.host.replace(/\/+$/, '');
  const G = (p) => get(base, p, entry.username, entry.password);

  const inv = { collectedAt: Date.now(), system: {}, idrac: {}, cpu: {}, memory: {}, network: [], bios: {} };
  // 컬렉션별 성공/실패 메타(v2.548 F1). 기본값이 **'failed'** 인 이유: 아래 블록 다수가 `if (sysId)` 로
  // 감싸여 있어 Systems GET 이 실패하면 **try 본문이 실행되지 않고 catch 도 타지 않는다** — `{}` 로
  // 시작하면 그 컬렉션은 undefined 로 남아 '읽었는지' 를 말할 수 없다. 성공 지점에 닿은 것만 'ok' 로
  // 뒤집는다(GET 이 성공했으면 멤버가 0개여도 '읽었다'). 닿지 못한 모든 경로는 '읽지 못함' 이라야
  // 열린 장애를 거짓으로 닫지 않는다. ⚠ `fans` 는 fetchSensors(Thermal) 경로라 여기 없다.
  // `system` 은 Systems 멤버(sysId)를 얻었는가 — 파트 장애의 장비 키(서비스태그·UUID)가 여기서 나온다(v2.548 C3).
  inv.collections = { system: 'failed', psus: 'failed', disks: 'failed', storageControllers: 'failed', memoryDimms: 'failed', cpus: 'failed', gpus: 'failed', pcie: 'failed' };
  // Systems GET 이 (인증 포함) 응답했거나 어느 컬렉션이든 하나라도 'ok' 면 true. 전부 실패면 false.
  inv.reachable = false;

  // --- System (identity, CPU/mem summary, BIOS version, hostname, health) ---
  let sysId = null;
  try {
    const sysRoot = await G('/redfish/v1/Systems');
    inv.reachable = true; // 인증까지 통과한 응답을 받았다(get() 은 401·비-2xx 에 던진다)
    sysId = firstMember(sysRoot);
    if (sysId) {
      const s = await G(sysId);
      inv.collections.system = 'ok';   // 여기까지 왔으면 서비스태그·UUID 를 읽을 수 있는 응답을 받았다
      inv.system = {
        hostName: s.HostName || '',
        model: s.Model || '',
        manufacturer: s.Manufacturer || '',
        serviceTag: systemServiceTag(s, entry.vendor),
        serialNumber: s.SerialNumber || '',
        sku: s.SKU || '',   // v2.611: HPE 등록부 교정(correctHpeServiceTag)이 '등록부 태그 == SKU' 를 판정하는 근거
        hpe: isHpeSystem(s, entry.vendor),
        assetTag: s.AssetTag || '',
        uuid: s.UUID || '',
        biosVersion: s.BiosVersion || '',
        powerState: s.PowerState || '',
        health: s.Status?.Health || '',
        indicatorLED: s.IndicatorLED || '',
        // v3.3.0(물리서버 폴더 'OS' 칸): HPE iLO 는 System 응답 Oem.Hpe.HostOS 에 OS 이름 · 버전을 싣는다(AMS 가 있을 때). Dell 은 아래 System 속성에서.
        ...(typeof s.Oem?.Hpe?.HostOS?.OsName === 'string' && s.Oem.Hpe.HostOS.OsName.trim() ? { osName: s.Oem.Hpe.HostOS.OsName.trim().slice(0, 128) } : {}),
        ...(typeof s.Oem?.Hpe?.HostOS?.OsVersion === 'string' && s.Oem.Hpe.HostOS.OsVersion.trim() ? { osVersion: s.Oem.Hpe.HostOS.OsVersion.trim().slice(0, 64) } : {}),
      };
      inv.cpu = {
        count: s.ProcessorSummary?.Count ?? null,
        model: (s.ProcessorSummary?.Model || '').trim(),
        cores: s.ProcessorSummary?.CoreCount ?? null,
        threads: s.ProcessorSummary?.LogicalProcessorCount ?? null,
        health: s.ProcessorSummary?.Status?.Health || '',
      };
      inv.memory = {
        totalGiB: s.MemorySummary?.TotalSystemMemoryGiB ?? null,
        health: s.MemorySummary?.Status?.Health || '',
      };
      inv.boot = {
        mode: s.Boot?.BootSourceOverrideMode || s.BiosVersion ? (s.Boot?.BootSourceOverrideMode || '') : '',
        overrideTarget: s.Boot?.BootSourceOverrideTarget || '',
        overrideEnabled: s.Boot?.BootSourceOverrideEnabled || '',
        secureBoot: s.SecureBoot?.['@odata.id'] ? 'present' : '',
        bootOrderCount: Array.isArray(s.Boot?.BootOrder) ? s.Boot.BootOrder.length : null,
      };
      inv.powerState = s.PowerState || '';
    }
  } catch { /* identity optional */ }

  // --- Manager (iDRAC firmware, model, time) + IPMI ---
  let mgrId = null;
  try {
    const mgrRoot = await G('/redfish/v1/Managers');
    mgrId = firstMember(mgrRoot);
    if (mgrId) {
      const m = await G(mgrId);
      inv.idrac = {
        firmwareVersion: m.FirmwareVersion || '',
        model: m.Model || '',
        type: m.ManagerType || '',
        dateTime: m.DateTime || '',
        // Dell iDRAC implements IPMI v2.0 over LAN; Redfish exposes no version
        // field, so report the implemented spec level.
        ipmiVersion: '2.0',
      };
    }
  } catch { /* manager optional */ }

  // --- OS 이름(v3.3.0 — 물리서버 폴더 'OS' 칸 · 사용자 결정 'iDRAC 에서 OS 이름도 수집') ---
  // Dell: iDRAC System 속성 ServerOS.1.OSName · OSVersion — 서버 OS 에 iSM(iDRAC Service Module)이 있어야 채워진다(없으면 빈 값 → 화면 '—').
  //   $select 로 두 값만 받는다(속성 전체는 수십 KB — 중앙 직접 수집 법인은 WAN 왕복). $select 를 모르는 펌웨어(4xx — 401 · 404 제외 · 501)면 한 번만 전체로.
  //   404(속성 자원 없음 — iDRAC8 등)는 다시 묻지 않는다. 실패해도 인벤토리는 그대로다(OS 는 선택 항목 — 컬렉션 메타에 넣지 않는다).
  if (inv.collections.system === 'ok' && !inv.system.osName && !inv.system.hpe && (/dell/i.test(inv.system.manufacturer || '') || entry.vendor === 'dell')) {
    try {
      const P = '/redfish/v1/Managers/System.Embedded.1/Attributes';
      let a = null;
      try { a = await G(`${P}?$select=Attributes/ServerOS.1.OSName,Attributes/ServerOS.1.OSVersion`); }
      // 다시 묻는 경우: 4xx(401 · 404 제외) · 501(Redfish 규격 — 지원하지 않는 $ 질의 인자, 반증 F2)
      catch (e) { if ((e?.status >= 400 && e?.status < 500 && e.status !== 401 && e.status !== 404) || e?.status === 501) a = await G(P); else throw e; }
      const at = a?.Attributes && typeof a.Attributes === 'object' ? a.Attributes : {};
      const nm = typeof at['ServerOS.1.OSName'] === 'string' ? at['ServerOS.1.OSName'].trim() : '';
      const vr = typeof at['ServerOS.1.OSVersion'] === 'string' ? at['ServerOS.1.OSVersion'].trim() : '';
      if (nm) inv.system.osName = nm.slice(0, 128);
      if (vr) inv.system.osVersion = vr.slice(0, 64);
    } catch { /* OS 이름 optional */ }
  }

  // --- iDRAC network identity (hostname/FQDN/MAC/IP) ---
  try {
    if (mgrId) {
      const eths = await G(`${mgrId}/EthernetInterfaces`);
      for (const mem of (eths.Members || []).slice(0, 4)) {
        try {
          const e = await G(mem['@odata.id']);
          inv.network.push({
            name: e.Id || e.Name || '',
            mac: e.MACAddress || e.PermanentMACAddress || '',
            hostName: e.HostName || '',
            fqdn: e.FQDN || '',
            ipv4: (e.IPv4Addresses || []).map((a) => a.Address).filter(Boolean).join(', '),
          });
        } catch { /* skip iface */ }
      }
    }
  } catch { /* network optional */ }

  // --- BIOS / CMOS settings ---
  try {
    if (sysId) {
      const bios = await G(`${sysId}/Bios`);
      const attrs = bios.Attributes || {};
      const keys = Object.keys(attrs);
      const curated = {};
      for (const k of BIOS_KEYS) if (attrs[k] !== undefined) curated[k] = attrs[k];
      inv.bios = { version: inv.system.biosVersion || '', attributes: curated, attributeCount: keys.length };
    }
  } catch { /* bios optional */ }

  // --- 헬스 롤업(전체 + 하위 시스템) ---
  inv.health = {
    overall: inv.system.health || '',
    processor: inv.cpu.health || '',
    memory: inv.memory.health || '',
    storage: '', psu: '', fan: '', battery: '',
  };

  // --- 전원공급장치(PSU): 모델·출력 W·입력 전압·이중화·상태 (Chassis/Power) ---
  inv.psus = [];
  try {
    const chassisRoot = await G('/redfish/v1/Chassis');
    for (const m of (chassisRoot.Members || []).map((x) => x['@odata.id']).filter(Boolean)) {
      let power; try { power = await G(`${m}/Power`); } catch { continue; }
      for (const p of (power.PowerSupplies || []).slice(0, 8)) {
        inv.psus.push({
          name: p.Name || p.MemberId || 'PSU',
          model: p.Model || '',
          // 파트 인벤토리용 식별 필드 — 같은 응답에 이미 있어 추가 HTTP 0회.
          manufacturer: p.Manufacturer || '',
          serial: p.SerialNumber || '',
          partNumber: p.PartNumber || '',
          capacityWatts: num(p.PowerCapacityWatts),
          inputWatts: num(p.PowerInputWatts),
          outputWatts: num(p.PowerOutputWatts ?? p.LastPowerOutputWatts),
          lineInputVoltage: num(p.LineInputVoltage),
          health: p.Status?.Health || '',
          state: p.Status?.State || '',
          firmware: p.FirmwareVersion || '',
        });
      }
      // 전력 한도(Power Cap)도 함께
      const pc = (power.PowerControl || [])[0];
      if (pc?.PowerLimit && inv.powerCap == null) {
        inv.powerCap = { limitWatts: num(pc.PowerLimit.LimitInWatts), allocatedWatts: num(pc.PowerAllocatedWatts), metricWatts: num(pc.PowerConsumedWatts) };
      }
    }
    // v2.731 A2-02: 예전 `some(p => p.health && p.health !== 'OK') ? 'Warning' : 'OK'` 는 못 읽은 PSU 를 OK, Critical 을 Warning 으로 접었다.
    if (inv.psus.length) inv.health.psu = partHealthRollup(inv.psus).word;
    inv.collections.psus = 'ok'; // Chassis GET 성공 — 개별 Chassis/Power 실패(continue)는 컬렉션을 뒤집지 않는다
  } catch { inv.collections.psus = 'failed'; /* psu optional */ }

  // --- 물리 디스크 상태(스토리지): 모델·용량·미디어·SMART 예측 실패·상태 ---
  // + 스토리지 컨트롤러(PERC/HBA) — 이미 GET 하는 컨트롤러 응답의 StorageControllers[] 를
  //   버리고 있었다(파트 인벤토리용, 추가 HTTP 0회).
  inv.disks = [];
  inv.storageControllers = [];
  try {
    if (sysId) {
      const stRoot = await G(`${sysId}/Storage`);
      for (const c of (stRoot.Members || []).slice(0, 8)) {
        let ctrl; try { ctrl = await G(c['@odata.id']); } catch { continue; }
        for (const sc of (ctrl.StorageControllers || []).slice(0, 4)) {
          inv.storageControllers.push({
            name: sc.Name || ctrl.Name || ctrl.Id || '',
            model: (sc.Model || '').trim(),
            manufacturer: sc.Manufacturer || '',
            firmware: sc.FirmwareVersion || '',
            speedGbps: num(sc.SpeedGbps),
            protocols: (sc.SupportedDeviceProtocols || []).join('/'),
            health: sc.Status?.Health || '',
          });
        }
        for (const d of (ctrl.Drives || []).slice(0, 32)) {
          try {
            const drive = await G(d['@odata.id']);
            // v3.8.0: 디스크 배드 섹터 이력이 로그의 위치(Disk N in Backplane M)와 맞추려고 Id 를, '이 방법(Patrol Read)으로 볼 수 있는가'
            //   를 가르려고 가상 디스크 소속(Links.Volumes)을 싣는다 — 같은 응답에 이미 있다(추가 HTTP 0회). Links 가 없으면 null(모름).
            const vols = drive.Links && Array.isArray(drive.Links.Volumes) ? drive.Links.Volumes.length : null;
            inv.disks.push({
              id: String(drive.Id || '').slice(0, 200),
              inVolume: vols == null ? null : vols > 0,
              name: drive.Name || drive.Id || '',
              model: drive.Model || '',
              serial: drive.SerialNumber || '',
              capacityGB: drive.CapacityBytes ? Math.round(drive.CapacityBytes / 1e9) : null,
              media: drive.MediaType || '',
              protocol: drive.Protocol || '',
              health: drive.Status?.Health || '',
              state: drive.Status?.State || '',
              // ⚠ v2.547 — 예전에는 `!!(drive.FailurePredicted)` 라 **필드 부재(undefined)를
              //   false 로 굳혔다**. '예측 실패 없음' 과 '읽지 못함' 이 구분되지 않았고,
              //   그 둘 중 **위험한 쪽(조용히 정상)** 으로 떨어졌다(v2.525 `Number(null)===0` 계열).
              predictiveFailure: drive.FailurePredicted == null ? null : !!drive.FailurePredicted,
              rpm: num(drive.RotationSpeedRPM),
              // 디스크 배드 섹터 이력(과거 기록 읽기 1단계): 장비가 이 디스크의 누적 오류 값(DriveMetrics) 링크를 알려 주면 받아 둔다 —
              //   같은 응답에 이미 있다(추가 HTTP 0회). 없으면 ''(그 장비에는 묻지 않는다). 쓰는 쪽이 꼴을 다시 검사한다(diskbad/diskvals.js metricsPathOf).
              metricsPath: typeof drive.Metrics?.['@odata.id'] === 'string' ? drive.Metrics['@odata.id'].slice(0, 300) : '',
              // v3.51 부품 수명(⑧): SSD 잔여 수명(Redfish 표준 PredictedMediaLifeLeftPercent) — 같은 응답(추가 HTTP 0회). 없으면 null(0 이 아니다 · idrac/partLife.js)
              lifeLeftPct: lifePctOf(drive.PredictedMediaLifeLeftPercent),
            });
          } catch { /* skip drive */ }
        }
      }
      if (inv.disks.length) inv.health.storage = partHealthRollup(inv.disks).word; // v2.731 A2-02(예측 실패는 ok→warn 만 — classify.js 규칙)
      // 한 GET(Storage)에서 두 컬렉션을 읽으므로 둘을 같이 찍는다.
      inv.collections.disks = 'ok';
      inv.collections.storageControllers = 'ok';
    }
  } catch { inv.collections.disks = 'failed'; inv.collections.storageControllers = 'failed'; /* storage optional */ }

  // --- 메모리 DIMM: 슬롯·용량·속도·상태 (정정가능 오류/불량 조기 발견) ---
  inv.memoryDimms = [];
  try {
    if (sysId) {
      const memRoot = await G(`${sysId}/Memory`);
      for (const mm of (memRoot.Members || []).slice(0, 64)) {
        try {
          const d = await G(mm['@odata.id']);
          if (!(d.CapacityMiB || d.Status)) continue;
          inv.memoryDimms.push({
            locator: d.DeviceLocator || d.Name || d.Id || '',
            sizeGB: d.CapacityMiB ? Math.round(d.CapacityMiB / 1024) : null,
            speedMHz: num(d.OperatingSpeedMhz),
            type: d.MemoryDeviceType || '',
            manufacturer: d.Manufacturer || '',
            // 파트 인벤토리용 — 같은 응답에 이미 있음(추가 HTTP 0회).
            partNumber: (d.PartNumber || '').trim(),
            serial: d.SerialNumber || '',
            rank: num(d.RankCount),
            health: d.Status?.Health || '',
            state: d.Status?.State || '',
          });
        } catch { /* skip dimm */ }
      }
      inv.collections.memoryDimms = 'ok';
    }
  } catch { inv.collections.memoryDimms = 'failed'; /* memory optional */ }

  // --- 최근 하드웨어 이벤트(Critical/Warning) — SEL 또는 Dell LC 로그 ---
  // 93회차 F1(81회차 남긴 것 P1): SEL · LC 로그를 둘 다 못 읽거나 매니저 id 가 없으면 `events` 는 빈 배열이지만
  //   '이벤트 0건' 이 아니다 — `collections.events` 에 'ok'(로그 GET 하나라도 성공) | 'failed' 를 남긴다.
  //   소비처(bmusage/hwFacts selCritical · 스냅샷)는 'failed' 면 null(못 읽음). 파트 장애 COLLECTION_KINDS 의 종류가 아니다.
  inv.events = [];
  inv.collections.events = 'failed';
  try {
    if (mgrId) {
      let log = null;
      for (const p of [`${mgrId}/LogServices/Sel/Entries`, `${mgrId}/LogServices/Lclog/Entries`]) {
        try { log = await G(p); inv.collections.events = 'ok'; if (log?.Members?.length) break; } catch { /* try next */ }
      }
      for (const e of (log?.Members || []).slice(-40).reverse()) {
        const sev = e.Severity || '';
        if (sev && /critical|warning/i.test(sev)) {
          inv.events.push({ severity: sev, created: e.Created || '', message: (e.Message || e.MessageId || '').slice(0, 200) });
          if (inv.events.length >= 15) break;
        }
      }
    }
  } catch { /* events optional */ }

  // --- GPU(Accelerator) + 개별 CPU 소켓 목록 (Processors 멤버를 이미 전부 GET — 추가 HTTP 0회) ---
  // 과거에는 GPU 가 아니면 응답을 버렸다. 파트 인벤토리용으로 CPU 소켓별 모델/코어/클럭도 보관.
  inv.gpus = [];
  inv.cpus = [];
  try {
    if (sysId) {
      const procRoot = await G(`${sysId}/Processors`);
      for (const m of (procRoot.Members || []).slice(0, 24)) {
        let p; try { p = await G(m['@odata.id']); } catch { continue; }
        const isGpu = /gpu|accelerator/i.test(p.ProcessorType || '') || /gpu|nvidia|tesla|a100|h100|h200|l40|l4\b/i.test(`${p.Model || ''} ${p.Name || ''}`);
        if (!isGpu) {
          if (/cpu/i.test(p.ProcessorType || '') || num(p.TotalCores) != null) {
            inv.cpus.push({
              socket: p.Socket || p.Id || '', model: (p.Model || '').trim(), manufacturer: p.Manufacturer || '',
              cores: num(p.TotalCores), threads: num(p.TotalThreads), maxSpeedMHz: num(p.MaxSpeedMHz),
              health: p.Status?.Health || '', state: p.Status?.State || '',
            });
          }
          continue;
        }
        inv.gpus.push({ name: p.Name || p.Id || '', model: (p.Model || '').trim(), manufacturer: p.Manufacturer || '', health: p.Status?.Health || '', state: p.Status?.State || '' });
      }
      if (inv.gpus.length) inv.health.gpu = partHealthRollup(inv.gpus).word; // v2.731 A2-02
      // Processors 한 GET 에서 GPU 와 CPU 소켓을 함께 읽으므로 둘을 같이 찍는다.
      inv.collections.gpus = 'ok';
      inv.collections.cpus = 'ok';
    }
  } catch { inv.collections.gpus = 'failed'; inv.collections.cpus = 'failed'; /* gpu optional */ }

  // --- NIC 어댑터/포트: 모델·링크 상태·속도 ---
  // iDRAC9(R750 등)는 포트가 어댑터의 NetworkPorts/Ports 또는 Controllers[].Links 로 흩어져 있고,
  // 속도 필드도 SupportedLinkCapabilities.LinkSpeedMbps(정격)·CurrentLinkSpeedMbps·(신형)
  // MaxSpeedGbps/CurrentSpeedGbps 로 제각각이다. '설치된 카드 속도'가 중요하므로 정격/최고를
  // 우선 추출한다(다운 포트여도 10G 카드 식별). ⚠️ 과거 버그: `num(current) ?? caps` 는 다운 포트
  // (current=0)에서 0으로 단락돼 정격 폴백이 무시됐다 → 대부분 서버가 '정보없음'으로 나왔다.
  const toMb = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  const portSpeedMbps = nicPortSpeedMbps;
  inv.nics = [];
  try {
    const chassisRoot = await G('/redfish/v1/Chassis');
    for (const cm of (chassisRoot.Members || []).map((x) => x['@odata.id']).filter(Boolean).slice(0, 6)) {
      let na; try { na = await G(`${cm}/NetworkAdapters`); } catch { continue; }
      for (const am of (na.Members || []).slice(0, 12)) {
        let a; try { a = await G(am['@odata.id']); } catch { continue; }
        // 포트 링크 후보: 어댑터의 NetworkPorts/Ports + 각 컨트롤러의 Links.(NetworkPorts|Ports).
        const collLinks = new Set();
        for (const l of [a.NetworkPorts?.['@odata.id'], a.Ports?.['@odata.id']]) if (l) collLinks.add(l);
        for (const ctl of (a.Controllers || [])) {
          for (const arr of [ctl.Links?.NetworkPorts, ctl.Links?.Ports]) for (const ref of (arr || [])) if (ref?.['@odata.id']) collLinks.add(ref['@odata.id']);
        }
        // 컬렉션 링크(.../NetworkPorts)면 Members 순회, 개별 포트 링크면 그대로 조회.
        const portRefs = [];
        for (const link of collLinks) {
          try { const r = await G(link); if (Array.isArray(r.Members)) portRefs.push(...r.Members.map((m) => m['@odata.id']).filter(Boolean)); else portRefs.push(link); }
          catch { /* skip link */ }
        }
        // v2.728: 같은 물리 포트가 NetworkPorts(옛 스키마)·Ports(새 스키마) 두 URL 로 나오면 URL Set 으로는 걸러지지 않아
        //   포트가 두 번씩 실렸다(사용자 신고 R640 — NIC.Integrated.1-1~1-4 가 8개). 받은 뒤 **포트 Id 로** 묶는다
        //   (idrac/nicPorts.js dedupNicPorts — 링크·속도·MAC 을 아는 쪽을 남긴다). 중복을 감안해 URL 은 32개까지 읽고
        //   묶은 뒤 16개로 자른다(예전 상한 16 은 중복이 반을 먹었다). ⚠ 실장비 응답은 확인하지 못했다(추정 — nicPorts.js 머리말).
        //   링크 원문은 LinkStatus → LinkState(Port 스키마의 관리 상태) → Status.State 순이고 판정은 nicLinkState 가 한다
        //   (Status.State 'Enabled' 는 링크가 아니라 자원 상태라 'unknown' 이다).
        const ports = [];
        for (const pref of [...new Set(portRefs)].slice(0, 32)) {
          try {
            const p = await G(pref);
            ports.push({
              id: p.Id || p.Name || '', link: p.LinkStatus || p.LinkState || p.Status?.State || '', speedMbps: portSpeedMbps(p),
              // MAC — 파트/자산 추적용(같은 응답, 추가 HTTP 0회). 표기가 세대별로 갈린다.
              mac: (p.AssociatedNetworkAddresses || [])[0] || (p.Ethernet?.AssociatedMACAddresses || [])[0] || '',
            });
          } catch { /* skip port */ }
        }
        inv.nics.push({
          name: a.Id || a.Model || '', model: a.Model || a.Manufacturer || '', ports: dedupNicPorts(ports).slice(0, 16),
          // 파트 인벤토리용 식별 필드(어댑터 응답에 이미 있음).
          partNumber: a.PartNumber || '', serial: a.SerialNumber || '',
          firmware: (a.Controllers || [])[0]?.FirmwarePackageVersion || '',
        });
      }
    }
  } catch { /* nics optional */ }
  // 폴백: NetworkAdapters에서 속도를 못 얻으면 Systems/EthernetInterfaces의 SpeedMbps 사용
  // (Dell은 물리 포트가 EthernetInterfaces로도 노출되며 SpeedMbps에 링크 속도가 담긴다).
  if (!inv.nics.some((n) => (n.ports || []).some((p) => p.speedMbps)) && sysId) {
    try {
      const ei = await G(`${sysId}/EthernetInterfaces`);
      const eports = [];
      for (const em of (ei.Members || []).slice(0, 32)) {
        try { const e = await G(em['@odata.id']); const mb = toMb(e.SpeedMbps); if (mb) eports.push({ id: e.Id || e.Name || '', link: e.LinkStatus || '', speedMbps: mb }); }
        catch { /* skip */ }
      }
      if (eports.length) inv.nics.push({ name: 'EthernetInterfaces', model: '(EthernetInterfaces)', ports: eports });
    } catch { /* optional */ }
  }

  // --- PCIe 디바이스 목록(파트 인벤토리) — 이 인벤토리에서 유일한 '신규' 컬렉션 호출(+1+N GET,
  //     N≤16). RAID/NIC/GPU 외의 애드인 카드(HBA·DPU·가속기 등)까지 슬롯 단위로 확보한다.
  //     구세대 iDRAC 은 미지원(404) — 조용히 빈 배열 유지. ---
  inv.pcie = [];
  try {
    if (sysId) {
      const pcRoot = await G(`${sysId}/PCIeDevices`);
      for (const m of (pcRoot.Members || []).slice(0, 16)) {
        try {
          const d = await G(m['@odata.id']);
          inv.pcie.push({
            name: d.Name || d.Id || '',
            model: (d.Model || '').trim(),
            manufacturer: d.Manufacturer || '',
            deviceType: d.DeviceType || '',
            firmware: d.FirmwareVersion || '',
            health: d.Status?.Health || '',
          });
        } catch { /* skip device */ }
      }
      inv.collections.pcie = 'ok';
    }
  } catch { inv.collections.pcie = 'failed'; /* pcie optional(구세대 미지원) — 404 도 '읽지 못함' 이다 */ }

  // --- iDRAC 라이선스(Enterprise/DataCenter — GPU 텔레메트리 가용성과 직결) ---
  inv.licenses = [];
  try {
    let lic = null;
    for (const p of ['/redfish/v1/LicenseService/Licenses', `${mgrId || '/redfish/v1/Managers/iDRAC.Embedded.1'}/Oem/Dell/DellLicenses`]) {
      try { lic = await G(p); if (lic?.Members?.length) break; } catch { /* try next */ }
    }
    for (const m of (lic?.Members || []).slice(0, 12)) {
      try {
        const l = await G(m['@odata.id']);
        inv.licenses.push({
          // v2.607 SEC2607-03: 장비 응답 문자열을 자르지 않고 캐시했다 — 대상 계산마다 등급 정규식이 그 전체를 훑는다.
          //   라이선스 이름·주문 식별자는 수십 자다. 256자로 자르고 평탄화한다(capStr — 원문을 붙잡지 않게).
          name: capStr(l.Name || l.LicenseDescription || l.Id || '', LICENSE_FIELD_MAX),
          type: capStr(l.LicenseType || l.LicensePrimaryStatus || '', LICENSE_FIELD_MAX),
          entitlement: capStr(l.EntitlementId || l.EntitlementID || '', LICENSE_FIELD_MAX),
          expiry: capStr(l.ExpirationDate || '', LICENSE_FIELD_MAX),
        });
      } catch { /* skip */ }
    }
  } catch { /* license optional */ }

  // --- iDRAC 사용자 계정(감사용 — 활성 계정·권한, 비밀번호 제외) ---
  inv.idracUsers = [];
  try {
    let acc = null;
    for (const p of ['/redfish/v1/AccountService/Accounts', `${mgrId || '/redfish/v1/Managers/iDRAC.Embedded.1'}/Accounts`]) {
      try { acc = await G(p); if (acc?.Members?.length) break; } catch { /* try next */ }
    }
    for (const m of (acc?.Members || []).slice(0, 32)) {
      try {
        const u = await G(m['@odata.id']);
        if (!u.UserName) continue; // 빈 슬롯 제외
        inv.idracUsers.push({ id: u.Id || '', userName: u.UserName, role: u.RoleId || u.Role || '', enabled: u.Enabled !== false });
      } catch { /* skip */ }
    }
  } catch { /* users optional */ }

  // --- Firmware/driver inventory (각종 카드: NIC·RAID·PSU·BIOS·iDRAC 등 + 버전) ---
  try { inv.firmware = await fetchFirmwareInventory(entry); } catch { inv.firmware = []; }

  // Systems 는 실패했어도 Chassis(psus) 처럼 sysId 없이 도는 컬렉션이 응답했으면 장비는 닿은 것이다.
  //   93회차 F1: `events`(매니저 로그)는 이 판정에 넣지 않는다 — 예전 판정(부품 컬렉션 · Systems)을 그대로 둔다.
  if (Object.entries(inv.collections).some(([k, v]) => k !== 'events' && v === 'ok')) inv.reachable = true;

  return inv;
}

/**
 * 설치된 펌웨어/드라이버 버전 목록(Redfish UpdateService/FirmwareInventory).
 * 'Installed-*' 항목만(이전/가용 버전 제외). [{ name, version, updateable, type }]
 */
export async function fetchFirmwareInventory(entry) {
  const base = entry.host.replace(/\/+$/, '');
  const G = (p) => get(base, p, entry.username, entry.password);
  const root = await G('/redfish/v1/UpdateService/FirmwareInventory');
  const members = (root.Members || []).map((m) => m['@odata.id']).filter(Boolean)
    .filter((id) => /\/Installed-/i.test(id)) // 현재 설치된 버전만
    .slice(0, 120);
  const out = [];
  for (const id of members) {
    try {
      const f = await G(id);
      if (!f.Version) continue;
      out.push({
        name: f.Name || f.Id || '',
        version: f.Version || '',
        updateable: !!f.Updateable,
        type: classifyFw(f.Name || f.Id || ''),
      });
    } catch { /* skip one component */ }
  }
  // 종류 → 이름순 정렬(같은 종류끼리 묶임)
  out.sort((a, b) => (a.type === b.type
    ? String(a.name || '').localeCompare(String(b.name || ''))
    : String(a.type || '').localeCompare(String(b.type || ''))));
  return out;
}

function classifyFw(name) {
  const n = String(name).toLowerCase();
  if (n.includes('bios')) return 'BIOS';
  if (n.includes('idrac') || n.includes('lifecycle') || n.includes('ism')) return 'iDRAC';
  if (n.includes('hba') || n.includes('fibre') || /\bfc\b/.test(n) || n.includes('host bus')) return 'HBA';
  if (n.includes('nic') || n.includes('network') || n.includes('ethernet') || n.includes('mellanox') || n.includes('broadcom') || n.includes('intel(r) ethernet') || n.includes('qlogic') || n.includes('connectx')) return 'NIC';
  if (n.includes('raid') || n.includes('perc') || n.includes('storage') || n.includes('bp') || n.includes('backplane')) return 'Storage';
  if (n.includes('power') || n.includes('psu') || n.includes('supply')) return 'PSU';
  if (n.includes('cpld') || n.includes('complex')) return 'CPLD';
  if (n.includes('disk') || n.includes('ssd') || n.includes('drive') || n.includes('nvme')) return 'Disk';
  if (n.includes('gpu') || n.includes('nvidia')) return 'GPU';
  if (n.includes('driver') || n.includes('os ')) return 'Driver';
  return '기타';
}

/**
 * iDRAC(Redfish)에서 GPU 사용률 수집이 가능한지 실측으로 확인한다.
 * 1) Systems/Processors 중 GPU/Accelerator → 모델·상태·ProcessorMetrics(대역폭/사용률/온도/전력)
 * 2) TelemetryService MetricReports 중 GPU 관련 → 사용률 메트릭 포함 여부
 * 반환 { gpus:[...], telemetry:{available, gpuReports}, utilizationAvailable, notes }.
 * (대부분 모델은 온도/전력은 OOB로 보이나, GPU '사용률(%)'은 iDRAC9+DataCenter 라이선스 +
 *  SMBPBI 지원 데이터센터 GPU에서만 텔레메트리로 노출됨. 미지원이면 게스트 nvidia-smi 권장.)
 */
export async function probeGpuTelemetry(entry) {
  const base = entry.host.replace(/\/+$/, '');
  const G = (p) => get(base, p, entry.username, entry.password);
  const out = { gpus: [], telemetry: { available: false, gpuReports: [] }, utilizationAvailable: false, notes: [] };

  // 1) Processors → GPU/Accelerator
  try {
    const sysRoot = await G('/redfish/v1/Systems');
    const sysId = firstMember(sysRoot);
    if (sysId) {
      const procRoot = await G(`${sysId}/Processors`);
      for (const m of (procRoot.Members || []).slice(0, 24)) {
        let p; try { p = await G(m['@odata.id']); } catch { continue; }
        const isGpu = /gpu|accelerator/i.test(p.ProcessorType || '') || /gpu|nvidia|tesla|a100|h100|h200|l40|l4\b/i.test(`${p.Model || ''} ${p.Name || ''}`);
        if (!isGpu) continue;
        const g = { name: p.Name || p.Id || '', model: (p.Model || '').trim(), manufacturer: p.Manufacturer || '', health: p.Status?.Health || '', state: p.Status?.State || '' };
        // ProcessorMetrics(있으면 대역폭/사용률/온도/전력 — Dell Oem 포함)
        try {
          const pm = await G(`${m['@odata.id']}/ProcessorMetrics`);
          if (num(pm.BandwidthPercent) != null) g.bandwidthPct = num(pm.BandwidthPercent);
          if (num(pm.OperatingSpeedMHz) != null) g.clockMHz = num(pm.OperatingSpeedMHz);
          const dell = pm.Oem?.Dell || {};
          for (const [k, v] of Object.entries(dell)) {
            if (typeof v !== 'number') continue;
            if (/util/i.test(k)) g.utilPct = v;
            else if (/temp/i.test(k)) g.tempC = v;
            else if (/power/i.test(k)) g.powerW = v;
          }
        } catch { /* metrics optional */ }
        out.gpus.push(g);
        if (g.utilPct != null || g.bandwidthPct != null) out.utilizationAvailable = true;
      }
    }
  } catch { out.notes.push('Processors(시스템) 조회 실패 — 권한/모델 확인'); }

  // 2) TelemetryService MetricReports — GPU 관련 리포트 + 사용률 메트릭 유무
  try {
    await G('/redfish/v1/TelemetryService');
    out.telemetry.available = true;
    const reps = await G('/redfish/v1/TelemetryService/MetricReports').catch(() => ({}));
    for (const m of (reps.Members || [])) {
      const id = m['@odata.id'] || '';
      if (!/gpu|accelerator/i.test(id)) continue;
      try {
        const rep = await G(id);
        const vals = rep.MetricValues || [];
        const hasUtil = vals.some((v) => /util|usage|activity/i.test(String(v.MetricId || '')));
        out.telemetry.gpuReports.push({ id: rep.Id || id.split('/').pop(), metrics: vals.length, hasUtilization: hasUtil });
        if (hasUtil) out.utilizationAvailable = true;
      } catch { /* skip report */ }
    }
    if (!out.telemetry.gpuReports.length) out.notes.push('텔레메트리에 GPU 사용률 리포트가 없음(GPU 미지원/리포트 비활성).');
  } catch { out.notes.push('TelemetryService 없음/비활성 — GPU 사용률 OOB 수집 불가(iDRAC9+DataCenter 라이선스 필요).'); }

  if (!out.gpus.length) out.notes.push('iDRAC가 인식한 GPU(Processor/Accelerator)가 없음 — 패스쓰루로 게스트에 직접 할당된 경우 iDRAC에 안 보일 수 있습니다.');
  return out;
}

/**
 * 현재 온도센서 전체 + CPU 사용량(%)을 읽는다(1분 시계열용, 가벼움).
 * 반환 { temps: [{name, celsius}], inletCelsius, maxCelsius, cpuUsagePct, thermalOk, error }.
 * cpuUsagePct는 Dell 텔레메트리(SystemUsage) 가용 시에만(미지원이면 null).
 *
 * ⚠⚠ v2.590(감사 F7) — **읽지 못한 것을 '읽었고 0개' 로 돌려주지 않는다.** 예전에는 Thermal 블록 전체가
 *   `catch { /* thermal optional *\/ }` 라 이 함수는 **어떤 경우에도 던지지 않았다**(전부 401 이어도) —
 *   그래서 ① 폴러의 `sensorError`(v2.493 '센서만 실패하는 상황을 진단') 가 한 번도 채워지지 않았고
 *   ② 빈 센서 표본이 매 분 쌓였으며 ③ 파트 장애의 `collections.fans` 가 항상 'ok'(v2.548 F1 의 '수집 실패 ≠
 *   부품 0개' 가 팬에서만 무력)였다. 이제:
 *   · **Chassis 루트 GET 이 실패하면 던진다** — 인증 실패(`authFailed`)·연결 실패를 호출자가 구분한다.
 *   · 멤버의 Thermal 이 **하나도** 안 읽히면 `thermalOk:false` + `error`(멤버 0개도 '읽은 것이 없다' 다).
 *     하나라도 읽혔으면 `thermalOk:true`(일부 섀시 실패는 부분 결과로 남긴다 — 예전 동작과 같다).
 */
export async function fetchSensors(entry) {
  const base = entry.host.replace(/\/+$/, '');
  const G = (p) => get(base, p, entry.username, entry.password);

  const temps = [];
  const fans = [];
  // v2.659: 같은 Thermal 응답에서 임계값·상태까지 담은 상세 레코드(추가 HTTP 0회). 시계열(sensorStore)에는 싣지 않는다.
  const thermalDetail = [];
  let thermalRead = 0;
  let thermalFailed = 0;
  let thermalErr = '';
  // 1) 모든 Chassis의 Thermal → Temperatures[] + Fans[]
  // Chassis 루트는 try 밖이다(v2.590) — 못 읽으면 던진다(인증 실패·연결 실패를 삼키지 않는다).
  const chassisRoot = await G('/redfish/v1/Chassis');
  {
    for (const m of (chassisRoot.Members || []).map((x) => x['@odata.id']).filter(Boolean)) {
      let thermal;
      try { thermal = await G(`${m}/Thermal`); thermalRead += 1; }
      catch (e) {
        thermalFailed += 1;
        if (!thermalErr) thermalErr = String(e?.message || e).slice(0, 200);
        // 인증 거부는 다른 섀시도 같은 결과다 — 더 시도하지 않고 올린다(계정 잠금 방지).
        if (e?.authFailed) throw e;
        continue;
      }
      const chassisId = String(m).split('/').filter(Boolean).pop() || '';
      for (const t of thermal.Temperatures || []) { const d = parseThermalTemp(t, { chassis: chassisId }); if (d) thermalDetail.push(d); }
      for (const f of thermal.Fans || []) { const d = parseThermalFan(f, { chassis: chassisId }); if (d) thermalDetail.push(d); }
      for (const t of thermal.Temperatures || []) {
        // v2.611(감사 COL2611-03): 설치되지 않은 센서(`Status.State:"Absent"` — iLO 는 빈 DIMM·CPU 소켓을 ReadingCelsius:0
        //   으로 나열한다)는 값이 아니다. 예전에는 0℃ 선이 센서 탭·추이에 그려졌다. Enabled·미지정은 그대로 둔다.
        if (String(t?.Status?.State ?? '').trim().toLowerCase() === 'absent') continue;
        const c = num(t.ReadingCelsius);
        if (c == null) continue;
        const name = t.Name || t.MemberId || `Sensor ${t.SensorNumber ?? ''}`.trim();
        temps.push({ name, celsius: c });
      }
      for (const f of thermal.Fans || []) {
        /*
         * v2.611(감사 COL2611-02): HPE iLO 의 `Reading` 은 **퍼센트**다(`ReadingUnits:"Percent"` — HPE iLO5 리소스 정의의 지원
         *   값은 Null·Percent 둘뿐). 예전에는 단위를 보지 않아 23% 가 `23 RPM` 으로 시계열·파트 문구에 들어갔다(오류 없이 틀린
         *   값). Percent 면 rpm 은 null 이고 값은 `pct` 로 따로 싣는다(시계열 fans 는 {name,rpm} 그대로 — Dell RPM 과 한 차트에
         *   퍼센트가 섞이지 않게). 대소문자·공백은 무시한다.
         */
        const unitPct = /^\s*percent\s*$/i.test(String(f.ReadingUnits ?? ''));
        /*
         * v2.612(COL2612-08): 빈 팬 슬롯(`Status.State:"Absent"`)은 값이 아니다 — 온도(v2.611 COL2611-03)와 같은 규칙.
         *   rpm·pct 를 싣지 않아 센서 시계열에서 빠지고(sensorStore 는 숫자 rpm 만 적재), `state:'absent'` 로 파트 장애가
         *   '빈 슬롯' 으로 분류한다(예전엔 상태 미확인 · HPE 는 pct 0%). 레코드 자체는 남긴다(빈 슬롯도 인벤토리다).
         */
        const fanAbsent = String(f?.Status?.State ?? '').trim().toLowerCase() === 'absent';
        const rpm = unitPct || fanAbsent ? null : num(f.Reading ?? f.ReadingRPM);
        const pct = unitPct && !fanAbsent ? num(f.Reading) : null;
        /*
         * ⚠ v2.547 — 예전에는 `if (rpm == null) continue;` 였다. **멈춘 팬이 Reading 을 주지
         *   않으면 그 팬이 배열에서 통째로 사라져** 장애를 영원히 볼 수 없었다('팬 0개' 와
         *   '팬을 읽지 못했다' 가 구분되지 않는다 — CLAUDE.md v2.493 규약 위반).
         *   이제 rpm 은 `null` 로 남기고 **레코드는 남긴다**. 상태 판정은 health 가 한다.
         *   ⚠ 이름도 rpm 도 없는 항목만 버린다(그건 팬이라고 볼 근거가 없다).
         */
        const fname = f.Name || f.FanName || f.MemberId || '';
        if (rpm == null && pct == null && !fname && !f.Status?.Health && !fanAbsent) continue;
        fans.push({
          name: fname || 'Fan', rpm,
          ...(pct != null ? { pct } : {}),
          ...(fanAbsent ? { state: 'absent' } : {}),
          // 파트 인벤토리용 식별 필드(같은 응답, 추가 HTTP 0회). 시계열(sensorStore)에는
          // 싣지 않고 폴러가 인벤토리 갱신 시에만 invCache 로 옮긴다(시계열 비대화 방지).
          model: f.Model || '', partNumber: f.PartNumber || '', manufacturer: f.Manufacturer || '',
          health: f.Status?.Health || '', redundant: Array.isArray(f.Redundancy) && f.Redundancy.length > 0,
        });
      }
    }
  }
  const thermalOk = thermalRead > 0;
  const thermalError = thermalOk ? null
    : (thermalFailed ? `Thermal 조회 실패(섀시 ${thermalFailed}개 전부): ${thermalErr}` : 'Chassis 멤버가 없어 Thermal 을 읽을 대상이 없습니다');

  let inletCelsius = null, maxCelsius = null;
  for (const t of temps) {
    if (/inlet|intake|ambient/i.test(t.name)) inletCelsius = t.celsius;
    if (maxCelsius == null || t.celsius > maxCelsius) maxCelsius = t.celsius;
  }

  // 2) CPU 사용량 — Dell 텔레메트리 SystemUsage 메트릭 리포트(있으면).
  let cpuUsagePct = null;
  try {
    const rep = await G('/redfish/v1/TelemetryService/MetricReports/SystemUsage');
    for (const v of rep.MetricValues || []) {
      const id = String(v.MetricId || '');
      if (/^(SystemBoardCPUUsage|CPUUsage)$/i.test(id)) {
        const n = pctFromMetric(v.MetricValue);   // v2.595: null·'N/A' → 0, '-1' → 1 이 되던 것
        if (n != null) { cpuUsagePct = Math.round(n); break; }
      }
    }
  } catch { /* telemetry optional/unlicensed */ }

  return { temps, fans, inletCelsius, maxCelsius, cpuUsagePct, thermalOk, error: thermalError, thermalDetail };
}

/*
 * ══ Sensors 컬렉션 전부(v2.659) ═══════════════════════════════════════════════
 * 사용자 선택 '+ Sensors 컬렉션 전부' — 전압·전류·전력·퍼센트(CPU 사용률 등)까지 읽는다.
 * ⚠ 왕복 예산: 섀시마다 `Sensors?$expand=*($levels=1)` 한 번이 기본이다(iDRAC9 는 $expand 를 지원한다고
 *   알려져 있다 — ⚠ 이 현장 펌웨어의 응답은 확인하지 못했다, 정직 기록). 확장이 안 되면(멤버에 값이 없음)
 *   멤버를 하나씩 읽는데, 센서가 100개를 넘는 장비가 흔하므로 **상한(SENSOR_MEMBER_MAX)과 시간 예산**을 둔다.
 *   못 읽은 멤버 수는 `notRead` 로 밝힌다(조용한 상한 금지). 호출은 인벤토리 주기(30분)에만 한다.
 * ⚠ 404 는 '이 장비에 Sensors 컬렉션이 없다'(구펌웨어·다른 벤더) — 실패가 아니라 `absent` 로 센다.
 * ⚠ 인증 거부는 삼키지 않고 던진다(계정 잠금 — v2.535 규약).
 */
export const SENSOR_MEMBER_MAX = Math.max(20, envPositive(process.env.IDRAC_SENSOR_MEMBER_MAX, 250));
export const SENSOR_COLLECT_BUDGET_MS = reqTimeoutMs(process.env.IDRAC_SENSOR_BUDGET_MS, 45_000, { min: 5_000, max: 300_000 }); // 2^31 초과·빈 값·음수 정규화(v2.605 TIM2605-04)
export async function fetchSensorCollection(entry, { signal = null, now = Date.now } = {}) {
  const base = trimTrailingSlashes(String(entry.host || ''));
  const G = (p) => get(base, p, entry.username, entry.password, { signal });
  const started = now();
  const sensors = [];
  let chassisN = 0; let absent = 0; let failed = 0; let expanded = 0; let perMember = 0; let notRead = 0;
  let firstErr = '';
  const chassisRoot = await G('/redfish/v1/Chassis');
  for (const m of (chassisRoot.Members || []).map((x) => x?.['@odata.id']).filter((x) => typeof x === 'string')) {
    chassisN += 1;
    const chassisId = m.split('/').filter(Boolean).pop() || '';
    let coll = null;
    try { coll = await G(`${m}/Sensors?$expand=*($levels=1)`); }
    catch (e) {
      if (e?.authFailed) throw e;
      // v2.744(회귀 검토 GB-R5 — LEFT-02 의 형제 누락): '없음' 은 **표지(status 404)** 로만 가른다. 문구 판정 `/\b404\b/` 는 호스트명
      //   ('idrac-404.corp' 로의 교차 출처 리다이렉트 거부 문구)을 404 로 읽어 실패를 'Sensors 없음 · ok' 로 기록했다(redfishFailKind 와 같은 규칙).
      if (e?.status === 404) { absent += 1; continue; }
      // $expand 를 거부하는 구현 — 확장 없이 한 번 더.
      try { coll = await G(`${m}/Sensors`); }
      catch (e2) {
        if (e2?.authFailed) throw e2;
        if (e2?.status === 404) { absent += 1; continue; }
        failed += 1; if (!firstErr) firstErr = String(e2?.message || e2).slice(0, 200); continue;
      }
    }
    const members = Array.isArray(coll?.Members) ? coll.Members : [];
    const withValue = members.filter((x) => x && typeof x === 'object' && (x.Reading !== undefined || x.ReadingType !== undefined || x.Name !== undefined));
    if (withValue.length && withValue.length === members.length) {
      expanded += 1;
      for (const x of members) { const d = parseRedfishSensor(x, { chassis: chassisId }); if (d) sensors.push(d); }
      continue;
    }
    // 확장되지 않았다 — 멤버를 하나씩(상한·시간 예산 안에서, 동시 4).
    const links = members.map((x) => x?.['@odata.id']).filter((x) => typeof x === 'string');
    const room = Math.max(0, SENSOR_MEMBER_MAX - perMember);
    const take = links.slice(0, room);
    notRead += links.length - take.length;
    let i = 0;
    const worker = async () => {
      while (i < take.length) {
        const link = take[i++];
        if (now() - started > SENSOR_COLLECT_BUDGET_MS) { notRead += 1; continue; }
        try { const o = await G(link); perMember += 1; const d = parseRedfishSensor(o, { chassis: chassisId }); if (d) sensors.push(d); }
        catch (e) { if (e?.authFailed) throw e; notRead += 1; if (!firstErr) firstErr = String(e?.message || e).slice(0, 200); }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }
  return {
    at: now(), ok: sensors.length > 0 || (chassisN > 0 && absent === chassisN),
    sensors, chassis: chassisN, absent, failed, expanded, perMember, notRead,
    ...(firstErr ? { error: firstErr } : {}),
  };
}

/*
 * ══ iDRAC 텔레메트리 **전수 활용**(v2.551) ══════════════════════════════════
 * 사용자 요청: 방금 만든 '베어메탈 사용률' 개선 → 「iDRAC 텔레메트리 리포트 전수 활용」.
 *
 * v2.550 은 `SystemUsage` 리포트 **하나만** 읽어 CPU·메모리·I/O(집계)뿐이었다. 그래서 디스크·
 * 네트워크·HBA 는 **OS 계정이 있는 서버만** 값이 나왔고, 이 현장은 OS 계정 등록이 소수라 화면
 * 대부분이 `—` 로 남는다. iDRAC9 텔레메트리에는 NIC·FC 통계 리포트가 따로 있으므로 그것을 읽는다.
 *
 * ⚠⚠ **왕복 예산을 먼저 계산했다**(v2.528 Unity 전량 실패와 같은 함정을 피하려고):
 *   장비당 `목록 1회 + 리포트 6개(동시 3) = 3배치 × 2초 ≈ 6초` 이고 200대 · 동시 4면 **300초**로
 *   **주기(300초)와 같아진다**. 그래서 두 가지를 둔다 —
 *    ① **리포트 목록 캐시**(6시간. 목록은 라이선스·펌웨어가 바뀔 때만 변한다) → 정상 상태 200초
 *    ② **주기당 목록 조회 예산**(`allowList`) → 첫 주기에 200대가 동시에 목록을 받지 않는다.
 *       목록이 없는 장비는 그 주기에 `SystemUsage` 만 읽고(v2.550 과 같은 비용) 점진적으로 채운다.
 *   이 두 개를 지우면 첫 주기가 주기를 넘겨 재진입 가드가 다음 틱을 계속 건너뛴다.
 *
 * ⚠ **정직 기록 — 이 현장 iDRAC 의 실제 리포트 목록을 본 적이 없다.** 그래서 id 를 굳히지 않고
 *   목록을 열거해 **이름 패턴이 맞는 것만** 읽으며, 장비가 가진 전체 목록(`seenReports`)과 실제로
 *   읽은 것(`usedReports`)을 응답에 실어 화면이 장비별로 밝힌다(사용자 선택).
 */
const REPORT_TTL_MS = Math.max(60_000, envPositive(process.env.BMUSAGE_REPORT_TTL_MS, 6 * 3_600_000));
const MAX_REPORTS_PER_DEVICE = Math.max(1, envPositive(process.env.BMUSAGE_MAX_REPORTS, 6));
const REPORT_FETCH_CONCURRENCY = 3;   // 한 장비에 동시 GET — iDRAC(BMC)은 약하므로 보수적으로
/** hostKey → { ids: string[], at: number } */
const _reportList = new Map();
export function _resetReportListForTest() { _reportList.clear(); }
/** 화면·테스트가 캐시 상태를 볼 수 있게(비밀 없음). */
export function reportListCacheInfo() {
  return { entries: _reportList.size, ttlMs: REPORT_TTL_MS, maxReports: MAX_REPORTS_PER_DEVICE };
}

/**
 * 리포트 URL 을 동시성 제한으로 읽는다(한 장비 안에서).
 * v2.744(감사 DEV-04): 호출자 signal(폴러의 장비 시한)이 끊기면 **남은 리포트 GET 을 보내지 않고** 취소를 올린다 — 예전에는 리포트마다
 *   실패를 삼켜 시한 뒤에도 남은 GET 이 BMC 로 나갔다.
 */
async function getReports(G, ids, signal = null) {
  const out = [];
  let i = 0;
  const workers = Array.from({ length: Math.min(REPORT_FETCH_CONCURRENCY, ids.length) }, async () => {
    for (;;) {
      if (signal?.aborted) return;
      const idx = i; i += 1;
      if (idx >= ids.length) return;
      try { out.push(await G(ids[idx])); } catch { /* 그 리포트만 건너뛴다 */ }
    }
  });
  await Promise.all(workers);
  if (signal?.aborted) throw signal.reason ?? new Error('aborted');
  return out;
}

/**
 * 텔레메트리 리포트 전수 조회. `fetchUsage` 가 `full` 일 때 쓴다.
 * @param {object} entry  iDRAC 등록 항목
 * @param {{allowList?:boolean}} opt  `allowList:false` 면 **캐시된 목록만** 쓴다(주기 예산 보호)
 * @returns {Promise<object|null>} `null` = 이번 주기에 전수 조회를 하지 않았다(목록 미보유)
 */
async function fetchTelemetryReports(entry, { allowList = true, signal = null } = {}) {
  const base = entry.host.replace(/\/+$/, '');
  // v2.744(감사 DEV-04): 호출자 signal 을 요청까지 넘긴다(get → rawGet outerSignal — 공유 세션 POST 에는 걸지 않는 규칙은 rawGet 이 지킨다).
  const G = (p) => get(base, p, entry.username, entry.password, { signal });
  const key = `${base}|${entry.username || ''}`.toLowerCase();
  const cached = _reportList.get(key);
  let ids = (cached && Date.now() - cached.at < REPORT_TTL_MS) ? cached.ids : null;
  let listedNow = false;
  if (!ids) {
    if (!allowList) return null;                       // 예산 없음 — 다음 주기에
    const reps = await G('/redfish/v1/TelemetryService/MetricReports');
    ids = (reps.Members || []).map((m) => String(m['@odata.id'] || '')).filter(Boolean);
    _reportList.set(key, { ids, at: Date.now() });
    listedNow = true;
  }
  const idOf = (u) => u.split('/').filter(Boolean).pop() || '';
  // v2.598(감사 IDRAC-2598-01): 목록 순서 앞 N개가 아니라 **종류별 우선순위**(SystemUsage → NIC → FC → …)로 고른다.
  const { wanted, skipped } = pickReports(ids, MAX_REPORTS_PER_DEVICE, idOf);
  const reports = wanted.length ? await getReports(G, wanted, signal) : [];
  const built = buildIdracUsage(reports, ids.map(idOf));
  built.listedNow = listedNow;
  built.reportsRequested = wanted.length;
  // 상한으로 읽지 않은 리포트 수 — 조용히 자르지 않는다(화면·진단이 밝힌다).
  built.skippedReports = skipped;
  return built;
}

/**
 * v2.744(감사 LEFT-02): Redfish GET 실패 → 실패 종류. **오류 객체의 표지만** 본다 — get() 은 401 에 `authFailed`·`status:401`, 그 밖의
 *   HTTP 실패에 `status` 를 싣는다(v2.590). 문구(`/\b40[134]\b/`)는 보지 않는다: 오류 문구에는 호스트명이 실린다(bmcFetch 의 교차 출처
 *   리다이렉트 '… → idrac-401.corp' — 하이픈과 숫자 사이도 단어 경계라 401 로 읽혔다). 표지가 없는 실패(리다이렉트 거부·연결·TLS·
 *   세션 생성 일시 오류)는 'unreachable' 이다.
 * @param {Error} e
 * @param {string} notFoundKind 404 의 종류 — 텔레메트리 'no-telemetry' · Sensors 'absent'
 */
export function redfishAuthRejected(e) {
  return !!e && (e.authFailed === true || e.status === 401);
}
export function redfishFailKind(e, notFoundKind) {
  if (e?.status === 404) return notFoundKind;
  if (redfishAuthRejected(e)) return 'auth';
  if (e?.status === 403) return 'forbidden';
  return 'unreachable';
}

/**
 * Dell 텔레메트리 `SystemUsage` 리포트 → CPU·메모리·I/O 사용률(%). (v2.550)
 *
 * 사용자 요청(2026-09-17): 베어메탈 서버의 CPU·메모리·디스크·네트워크·HBA 사용률 수집.
 * **이 경로가 주는 것은 CPU·MEM·IO(집계)뿐**이다 — 디스크·네트워크·HBA 개별 사용률은 여기에 없고
 * OS 경로(`bmusage/collectors/osSsh.js`)만 준다. 그 한계를 화면이 말해야 한다.
 *
 * ⚠⚠ **메트릭 id 를 하나로 굳히지 말 것**(v2.545 '후보 체인' 규약): 이 저장소에서 실제로 확인된
 *   것은 `fetchSensors` 가 쓰는 `SystemBoardCPUUsage`/`CPUUsage` 뿐이고, MEM·IO id 는 Dell 문서
 *   기반 **추정**이다(이 현장 응답을 본 적이 없다). 그래서 후보 목록으로 찾고 **실제로 쓴 id** 를
 *   `usedIds` 로, 응답에 있던 전체 id 를 `seenIds` 로 돌려준다 — 실장비 응답을 받으면 좁힐 것.
 * ⚠ 텔레메트리는 **iDRAC Datacenter 라이선스**가 필요하다(없으면 404/빈 리포트). 그 경우
 *   `ok:false, kind:'no-telemetry'` 이고 '미지원' 이라 단정하지 않는다(v2.493 규약) —
 *   404·403·빈 리포트를 각각 구분해 돌려준다.
 */
const USAGE_IDS = Object.freeze({
  cpuPct: ['SystemBoardCPUUsage', 'CPUUsage', 'SystemBoardCPUUsagePercent'],
  memPct: ['SystemBoardMEMUsage', 'MemoryUsage', 'SystemBoardMemoryUsage'],
  ioPct: ['SystemBoardIOUsage', 'IOUsage', 'SystemBoardIOUsagePercent'],
  sysPct: ['SystemBoardSYSUsage', 'SYSUsage', 'SystemUsage'],
});

/*
 * v2.744(감사 DEV-04): `signal` — 호출자(bmusage 폴러)의 **장비 시한**. 요청마다 걸린 시한(IDRAC_TIMEOUT_MS)만으로는 전수 모드 최악
 *   (Basic 401 → 세션 POST → 목록 → 리포트 2파 → SystemUsage 폴백 ≈ 6 × 15초)이 장비 시한 60초를 넘기고, 넘겨도 아무것도 끊지 않았다.
 *   끊기면 남은 GET 을 보내지 않고 **취소를 그대로 올린다**(결과 객체로 바꾸지 않는다 — withDeadline 이 '시한 초과' 로 바꾼다).
 * v2.744(감사 LEFT-02): 실패 종류는 **오류 객체의 표지(status·authFailed)** 로만 가른다. 예전 문구 판정 `/\b40[134]\b/` 는 오류 문구에
 *   실린 호스트명('idrac-401.corp' — bmcFetch 의 교차 출처 리다이렉트 문구가 대상 호스트를 싣는다)을 401 로 읽어 kind 'auth' 를 냈고,
 *   bmusage 가 그 서버의 iDRAC 주기 수집을 **인증 정지**시켜 비밀번호를 고치라는 틀린 조치를 계속 보였다. get() 은 401·그 밖의 HTTP
 *   실패에 status 를 싣는다(v2.590) — 문구는 필요 없다.
 */
export async function fetchUsage(entry, { full = false, allowList = true, signal = null } = {}) {
  const base = String(entry.host || '').replace(/\/+$/, '');
  /*
   * ── 전수 모드(v2.551) ──────────────────────────────────────────────────────
   * 리포트 목록을 열거해 NIC·FC·스토리지 통계까지 읽는다. **실패하면 `SystemUsage` 단독 경로로
   * 떨어진다**(아래) — 전수 조회가 안 되는 장비에서 CPU·메모리마저 잃으면 개선이 퇴행이 된다.
   * ⚠ `null` 은 '이번 주기에 전수 조회를 하지 않았다'(목록 미보유 + 예산 없음)는 뜻이고 실패가 아니다.
   */
  if (full) {
    try {
      const r = await fetchTelemetryReports(entry, { allowList, signal });
      // 보드 지표를 하나라도 읽었으면 전수 결과를 쓴다. 아무것도 못 읽었으면 단독 경로가 더 낫다.
      if (r && (r.cpuPct != null || r.memPct != null || r.nics.length || r.fcs.length || r.disks.length)) {
        const res = { ...r, ok: true, full: true, at: r.at || Date.now() };
        /*
         * v2.598(감사 IDRAC-2598-01): 전수 결과에 보드 CPU·메모리가 없으면 `SystemUsage` 단독 조회로 **빈 칸만** 채운다.
         * 예전에는 NIC·스토리지 값 하나만 있어도 여기서 끝나 CPU·메모리가 영원히 비었다(그러면서 ok 라 폴백도 없었다).
         * 단독 조회가 실패하면 그 사유를 `boardFallback` 으로 싣는다 — 전수 결과는 그대로 쓴다.
         */
        if (res.cpuPct == null && res.memPct == null) {
          const fb = await fetchUsage(entry, { full: false, signal });
          if (fb.ok) {
            for (const f of ['cpuPct', 'memPct', 'ioPct', 'sysPct']) {
              if (res[f] == null && fb[f] != null) { res[f] = fb[f]; res.usedIds = { ...(res.usedIds || {}), [f]: fb.usedIds?.[f] || 'SystemUsage' }; }
            }
            if ((res.cpuPct != null || res.memPct != null) && !res.read.includes('cpumem')) res.read = [...res.read, 'cpumem'];
            res.boardFallback = 'ok';
          } else {
            res.boardFallback = fb.kind || 'failed';
          }
        }
        return res;
      }
      if (r) {
        // 리포트는 열거했는데 아는 것이 없었다 — 그 사실을 실어 단독 경로로 내려간다.
        const fb = await fetchUsage(entry, { full: false, signal });
        return fb.ok
          ? { ...fb, seenReports: r.seenReports, usedReports: r.usedReports, absent: r.absent, fullTried: true }
          : { ...fb, seenReports: r.seenReports, usedReports: r.usedReports, fullTried: true };
      }
    } catch (e) {
      if (signal?.aborted) throw e;   // v2.744(DEV-04): 시한 취소는 단독 경로로 내려가지 않는다(남은 시간이 없다)
      const msg = String(e?.message || e);
      // 401 은 자격증명이라 단독 경로도 같은 결과다 — 바로 알린다(반복 시도 금지 — 계정 잠금).
      // v2.591(감사 R-BM2): **403 은 자격증명 거부가 아니다**(인증은 통했고 그 자원이 허락되지 않았다 — 라이선스·
      //   권한 부족일 수 있다). 403 을 'auth' 로 두면 bmusage 가 **자격증명과 무관하게** 텔레메트리 주기 수집을
      //   영구 정지하고 대체 경로(Enterprise)까지 막는다. 그래서 403 은 단독 경로로 내려가 스스로 판정한다.
      // v2.744(LEFT-02): 표지로만 판정한다(문구의 호스트명 속 '401' 을 자격증명 거부로 읽지 않는다).
      if (redfishAuthRejected(e)) return { ok: false, kind: 'auth', error: msg.slice(0, 300) };
      /* 그 밖(403·404·타임아웃)은 단독 경로로 내려간다 */
    }
    const fb = await fetchUsage(entry, { full: false, signal });
    return { ...fb, fullTried: true };
  }
  let rep;
  try {
    rep = await get(base, '/redfish/v1/TelemetryService/MetricReports/SystemUsage', entry.username, entry.password, { signal });
  } catch (e) {
    if (signal?.aborted) throw e;   // v2.744(DEV-04): 취소는 결과 객체로 바꾸지 않는다 — 호출자의 withDeadline 이 '시한 초과' 로 말한다
    const msg = String(e?.message || e);
    // 404 는 '이 iDRAC 에 그 리포트가 없다'(라이선스·버전), 401 은 자격증명이다 — 조치가 다르다.
    // v2.591(감사 R-BM2): 403 은 **'forbidden'** 이다 — 인증은 통했고 그 리포트가 허락되지 않았다(라이선스·계정 권한).
    //   'auth' 로 두면 bmusage 가 자격증명과 무관하게 주기 수집을 정지하고 비밀번호를 고치라는 틀린 조치를 준다.
    // v2.744(LEFT-02): 판정은 get() 이 싣는 status·authFailed 로만 한다(redfishFailKind — 문구 판정 금지).
    return { ok: false, kind: redfishFailKind(e, 'no-telemetry'), error: msg.slice(0, 300) };
  }
  const vals = Array.isArray(rep?.MetricValues) ? rep.MetricValues : [];
  const seenIds = vals.map((v) => String(v.MetricId || '')).filter(Boolean);
  if (!vals.length) return { ok: false, kind: 'empty-report', error: 'SystemUsage 리포트가 비어 있습니다(텔레메트리가 켜져 있지 않을 수 있습니다).', seenIds };

  const byId = new Map();
  for (const v of vals) {
    const id = String(v.MetricId || '').trim();
    if (!id || byId.has(id.toLowerCase())) continue;
    byId.set(id.toLowerCase(), v.MetricValue);
  }
  const out = { ok: true, seenIds, usedIds: {}, at: Date.now() };
  for (const [field, cands] of Object.entries(USAGE_IDS)) {
    for (const c of cands) {
      if (!byId.has(c.toLowerCase())) continue;
      // `37` · `37 %` · `37.5` 형태가 섞여 온다 — 숫자만 뽑는다. 못 뽑으면 **그 필드를 만들지 않는다**.
      const n = pctFromMetric(byId.get(c.toLowerCase()));
      if (n == null) continue;
      out[field] = Math.round(n * 10) / 10;
      out.usedIds[field] = c;
      break;
    }
  }
  // 하나도 못 읽었으면 성공이 아니다 — '오류가 없다' 를 '읽었다' 로 쓰지 않는다(v2.545 규약).
  if (!Object.keys(out.usedIds).length) {
    return { ok: false, kind: 'ids-unmatched', error: `SystemUsage 에서 아는 메트릭 id 를 찾지 못했습니다(응답 id ${seenIds.length}개).`, seenIds };
  }
  return out;
}

export { USAGE_IDS };

/*
 * ══ Enterprise 라이선스 대체 경로 — 표준 Redfish `Sensors` (v2.554) ═══════════
 *
 * 사용자 신고(2026-09-17): "idarc 텔레메트리는 data center 라이선스가 필요한데, 내가 가진건
 * enterprise 라이선스라서, 엔터프라이즈 라이선스 대상 서버도 수집하는 기능 추가로 만들어줘".
 *
 * `TelemetryService/MetricReports` 는 Datacenter 전용이다(사용자 확인). 그래서 **텔레메트리가 아닌**
 * 경로로 보드 사용률을 찾는다 — 표준 Redfish 의 `Chassis/<id>/Sensors` 컬렉션이다.
 *
 * ⚠⚠ **정직 기록 — 이 현장 iDRAC 에서 이 컬렉션의 응답을 받아 본 적이 없다.** Redfish 스키마상
 *   `Sensors` 는 `Reading` 을 주는 표준 자원이고 iDRAC9 펌웨어 4.40 이후 존재한다고 알려져 있으나
 *   **확인하지 못했다**. 그래서 ① id 를 굳히지 않고 컬렉션을 **열거해 이름 패턴으로** 찾고
 *   ② 찾지 못하면 `absent` 로 밝히며 ③ 찾은 URL 과 못 찾은 사실을 **캐시**해 매 주기 다시 찔러
 *   장비를 괴롭히지 않는다. 첫 실수집에서 `usedPaths`·`seenSensors` 를 보고 좁힐 것.
 *
 * ⚠⚠ **왕복 예산**(v2.551 과 같은 산수): 탐색은 `Chassis 1회 + Sensors 컬렉션 최대 2회` 이고
 *   정상 상태는 **캐시된 URL 4개 이하의 GET** 뿐이다(동시 3). 탐색 결과를 캐시하지 않으면
 *   200대 × 3회가 매 주기에 더해져 주기를 넘긴다.
 */
const SENSOR_TTL_MS = Math.max(60_000, envPositive(process.env.BMUSAGE_SENSOR_TTL_MS, 6 * 3_600_000));
/** 이름 패턴 → 우리 필드. `USAGE_IDS` 와 **같은 후보 문자열**을 쓴다(두 벌을 만들지 않는다). */
const SENSOR_PATTERNS = Object.freeze([
  ['cpuPct', /cpu.*usage|usage.*cpu/i],
  ['memPct', /(?:mem|memory).*usage|usage.*(?:mem|memory)/i],
  // v2.605(COL2605-04): 'SystemBoardIOUsage' 는 IO 앞 글자가 문자('d')라 예전 `(?:^|[^a-z])io` 가 놓치고
  //   다음의 sys 패턴에 걸렸다(I/O 값이 sysPct 로 저장 · io_pct 영구 null). `board` 뒤의 io 도 받는다.
  ['ioPct', /(?:^|[^a-z]|board)io.*usage|usage.*io(?:[^a-z]|$)/i],
  ['sysPct', /sys(?:tem)?.*usage|usage.*sys(?:tem)?/i],
]);
/**
 * 센서 이름 → 필드. **정확한 후보 id(USAGE_IDS)가 먼저**이고, 없을 때만 이름 패턴을 본다(v2.605 COL2605-04).
 * 한 이름은 한 필드에만 간다 — 예전 루프는 이미 찾은 필드(cpu)의 두 번째 이름을 다음 패턴(sys)으로 흘려 보냈다.
 */
export function sensorFieldOf(name) {
  const low = String(name || '').toLowerCase();
  if (!low) return null;
  for (const field of ['cpuPct', 'memPct', 'ioPct', 'sysPct']) {
    for (const id of USAGE_IDS[field]) {
      const t = id.toLowerCase();
      if (low === t || low.endsWith(`_${t}`) || low.endsWith(`.${t}`) || low.endsWith(`/${t}`)) return field;
    }
  }
  for (const [field, re] of SENSOR_PATTERNS) if (re.test(low)) return field;
  return null;
}
/** base|user → { urls:{field:url}, seen:string[], at:number } | { absent:true, reason, at } | { chassis:string[], at }(탐색 진척 — v2.621 LIFE-02) */
const _sensorPaths = new Map();
export function _resetSensorPathsForTest() { _sensorPaths.clear(); }
export function sensorPathCacheInfo() { return { entries: _sensorPaths.size, ttlMs: SENSOR_TTL_MS }; }
/** 센서 경로 캐시 키 — fetchUsageSensors 와 pruneSensorPaths 가 같은 규칙을 쓴다(base|user, 소문자). */
export function sensorPathKeyOf(entry) {
  return `${trimTrailingSlashes(String(entry?.host || ''))}|${entry?.username || ''}`.toLowerCase();
}
/**
 * v2.689(C-07): 센서 경로 캐시 정리. 예전에는 TTL 이 지나도 항목을 지우지 않았고(조회 때 덮어쓰기만) 키가 iDRAC 단위라
 * 퇴역 서버가 프로세스 수명 내내 남았다. 지우는 것은 ① 등록부에 없는 키(퇴역·계정 변경) ② TTL 이 지난 항목
 * (fetchUsageSensors 는 이미 그것을 '없는 것' 으로 본다 — `fresh` 판정 — 지워도 동작이 같다).
 * **TTL 안의 live 키는 절대 지우지 않는다.** liveKeys 가 null 이면(등록부를 못 읽음) 퇴역 판정을 하지 않고 만료만 지운다.
 * @returns {{expired:number, retired:number}}
 */
export function pruneSensorPaths(liveKeys, now = Date.now(), store = _sensorPaths) {
  const live = liveKeys == null ? null : (liveKeys instanceof Set ? liveKeys : new Set(liveKeys));
  let expired = 0;
  let retired = 0;
  for (const [k, v] of [...store.entries()]) {
    if (live && !live.has(k)) { store.delete(k); retired += 1; continue; }
    if (!(now - Number(v?.at) < SENSOR_TTL_MS)) { store.delete(k); expired += 1; }
  }
  return { expired, retired };
}
/** 테스트 전용 */
export function _peekSensorPaths() { return _sensorPaths; }

/** 이름 꼬리만(URL 마지막 조각) — 센서 id 가 곧 이름인 경우가 많다. */
const tailOf = (u) => String(u || '').split('/').filter(Boolean).pop() || '';

/**
 * 표준 Redfish `Sensors` 로 보드 사용률을 읽는다(Enterprise 대체 경로).
 * @param {object} entry iDRAC 등록 항목(host·username·password)
 * @param {{allowProbe?:boolean, signal?:AbortSignal}} opt `allowProbe:false` 면 **캐시가 있을 때만** 읽는다(주기 예산 보호).
 *   `signal` — 호출자의 단계·장비 시한(v2.621 감사 LIFE-02). 끊기면 남은 GET 을 BMC 로 보내지 않는다(없으면 예전 그대로).
 * @returns {Promise<object>} `{ ok, cpuPct?, memPct?, ioPct?, sysPct?, usedPaths, seenSensors,
 *   absent, kind?, error? }` — `kind:'not-probed'` 는 실패가 아니라 '이번 주기엔 탐색 안 함' 이다.
 */
export async function fetchUsageSensors(entry, { allowProbe = true, signal = null } = {}) {
  const base = String(entry.host || '').replace(/\/+$/, '');
  const G = (p) => get(base, p, entry.username, entry.password, { signal });
  const key = sensorPathKeyOf(entry);
  const cached = _sensorPaths.get(key);
  const fresh = cached && Date.now() - cached.at < SENSOR_TTL_MS;
  if (fresh && cached.absent) {
    return { ok: false, kind: 'absent', error: cached.reason, usedPaths: {}, seenSensors: cached.seen || [], absent: ['sensors'] };
  }
  let urls = fresh ? cached.urls : null;
  let seen = fresh ? (cached.seen || []) : [];

  if (!urls) {
    if (!allowProbe) return { ok: false, kind: 'not-probed', usedPaths: {}, seenSensors: [], absent: [] };
    try {
      /*
       * v2.621(감사 LIFE-02): 시한에 끊겨도 **진척은 남긴다**. 예전에는 시한 뒤에도 탐색이 백그라운드에서 끝까지 돌아 캐시를
       *   채웠다(그것이 누수였다). 이제 끊으므로, 느린 BMC(요청당 수 초)가 매 주기 Chassis 부터 다시 묻다 영영 못 끝내지 않게
       *   섀시 목록을 먼저 캐시하고 다음 주기는 Sensors 부터 잇는다(값을 지어내는 것이 아니다 — 경로 목록일 뿐이다).
       */
      let members = fresh && Array.isArray(cached.chassis) ? cached.chassis : null;
      if (!members) {
        const chassisRoot = await G('/redfish/v1/Chassis');
        members = (chassisRoot.Members || []).map((x) => x['@odata.id']).filter(Boolean).slice(0, 2);
        _sensorPaths.set(key, { chassis: members, at: Date.now() });
      }
      const found = {};
      const names = [];
      let sensorsErr = null;
      for (const c of members) {
        let coll;
        // ⚠ v2.621(감사 LIFE-02): 취소를 '이 섀시에 Sensors 없음' 으로 넘기면 끝에서 'absent' 를 6시간 캐시한다 — 취소는 올린다.
        // v2.622(감사 LEFT-02): '없음' 으로 세는 것은 **404 뿐**이다. 503·시한 초과·401 을 '없음' 으로 넘기면 끝에서 absent 를
        //   SENSOR_TTL(기본 6시간) 캐시해, BMC 가 회복돼도 6시간 동안 요청 없이 '펌웨어가 오래됐을 수 있다' 는 틀린 사유를 말했다.
        //   그 밖의 실패는 기억해 두고, 아무 센서도 못 찾았으면 그 오류를 올린다(바깥 catch 가 unreachable·auth 로 가른다 — 캐시 안 함).
        try { coll = await G(`${c}/Sensors`); } catch (e) {
          if (signal?.aborted) throw e;
          if (e?.status !== 404 && !sensorsErr) sensorsErr = e;
          continue;
        }
        for (const m of (coll.Members || [])) {
          const u = String(m['@odata.id'] || '');
          if (!u) continue;
          const name = tailOf(u);
          names.push(name);
          const field = sensorFieldOf(name);
          if (field && !found[field]) found[field] = u;
        }
        if (Object.keys(found).length) break;   // 한 섀시에서 찾으면 더 열거하지 않는다
      }
      seen = [...new Set(names)].slice(0, 40);
      if (!Object.keys(found).length && sensorsErr) throw sensorsErr;   // v2.622(감사 LEFT-02): 일시 오류는 absent 로 캐시하지 않는다
      if (!Object.keys(found).length) {
        const reason = names.length
          ? `이 iDRAC 의 Sensors 컬렉션에 사용률 센서가 없습니다(센서 ${names.length}개 중 이름이 맞는 것 0개).`
          : '이 iDRAC 에 표준 Redfish Sensors 컬렉션이 없습니다(펌웨어가 오래되었을 수 있습니다).';
        _sensorPaths.set(key, { absent: true, reason, seen, at: Date.now() });
        return { ok: false, kind: 'absent', error: reason, usedPaths: {}, seenSensors: seen, absent: ['sensors'] };
      }
      urls = found;
      _sensorPaths.set(key, { urls, seen, at: Date.now() });
    } catch (e) {
      const msg = String(e?.message || e);
      // ⚠ 401/403 은 캐시하지 않는다 — 비밀번호를 고치면 바로 되어야 한다.
      // v2.591(감사 R-BM2 — 형제 경로): 텔레메트리(fetchUsage)와 같은 규칙 — **401 만 자격증명 거부('auth')** 이고
      //   403 은 'forbidden'(인증은 통했고 그 자원이 허락되지 않았다)이다. 403 을 'auth' 로 두면 bmusage 가 대체 경로의
      //   인증 실패 정지를 걸어 비밀번호와 무관하게 수집이 멈춘다.
      // v2.744(LEFT-02): 표지(status·authFailed)로만 가른다 — 호스트명 속 '401'·'404' 를 판정에 쓰지 않는다.
      const kind = redfishFailKind(e, 'absent');
      if (kind === 'absent') {
        _sensorPaths.set(key, { absent: true, reason: 'Sensors 경로가 없습니다(404).', seen: [], at: Date.now() });
      }
      return { ok: false, kind, error: msg.slice(0, 300), usedPaths: {}, seenSensors: [], absent: kind === 'absent' ? ['sensors'] : [] };
    }
  }

  // ── 값 읽기 — 캐시된 URL 만 GET 한다(동시 3, `getReports` 와 같은 보수적 상한) ──
  const fields = Object.entries(urls);
  const out = { ok: false, usedPaths: {}, seenSensors: seen, absent: [], at: Date.now() };
  let i = 0;
  const workers = Array.from({ length: Math.min(3, fields.length) }, async () => {
    for (;;) {
      if (signal?.aborted) return; // v2.621(감사 LIFE-02): 호출자가 포기했으면 남은 센서 GET 을 보내지 않는다
      const idx = i; i += 1;
      if (idx >= fields.length) return;
      const [field, u] = fields[idx];
      try {
        const s = await G(u);
        // ⚠ `Reading` 이 없으면 **그 필드를 만들지 않는다**(0 을 지어내지 않는다).
        const v = num(s?.Reading ?? s?.ReadingValue);
        if (v == null || v < 0 || v > 100) continue;
        out[field] = Math.round(v * 10) / 10;
        out.usedPaths[field] = u;
      } catch { /* 그 센서만 건너뛴다 */ }
    }
  });
  await Promise.all(workers);
  out.ok = Object.keys(out.usedPaths).length > 0;
  // 오류가 없다를 읽었다로 쓰지 않는다(v2.545 규약).
  if (!out.ok) out.error = '사용률 센서를 찾았지만 값(Reading)을 읽지 못했습니다.';
  return out;
}

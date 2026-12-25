/**
 * Horizon Connection Server 연동 — 등록부 · 공용 로그인 세션 · 연결 테스트 · 라이선스 만료일 조회.
 *
 * 등록: CONFIG_DIR/horizon.json (자격증명 포함 → 0600, 원자적 쓰기).
 * 조회: Horizon REST API — POST /rest/login → GET /rest/config/v1/licenses → POST /rest/logout.
 *   ⚠ v2.686 실측(Connection Server 7.13.1): /rest/login 은 동작하고 라이선스·세션·앱 풀 경로는 404 였다 —
 *   경로별 가용성은 버전마다 다르므로 연결 테스트가 기능별로 확인한다(featureProbe.js).
 *   응답 필드는 버전에 따라 다르므로(expiration_time | subscription_slice_expiry 등) 방어적으로
 *   정규화한다. 만료 시각은 epoch ms, 없으면 영구/구독 미표기.
 * 캐시: 연결 서버당 10분 인메모리 캐시 — '라이선스 만료일 확인' 화면을 열 때마다 고RTT 로그인
 *   왕복이 발생하지 않게 한다(만료일은 분 단위로 변하는 값이 아님).
 */

import { trimTrailingSlashes } from '../util/trimSlashes.js'; // v2.685: 테스트 host 끝 슬래시(선형)
import fs from 'node:fs';
import path from 'node:path';
import { Agent } from 'undici';
import { config } from '../config.js';
import { makeSettingsLoadError } from '../util/settingsLoadError.js';
import { atomicWriteFileSync, preserveCorrupt } from '../util/atomicWrite.js';
import { openSecretsDeep, sealSecretsDeep } from '../security/secretVault.js'; // 자격증명 저장 방식(평문/암호화, v2.296) — 로드 시 복호·저장 시 봉인
import { describeError } from '../util/errors.js';
import { ssrfBlockReason, ssrfBlockReasonResolved } from '../collector/registry.js';
import { ssrfLookup } from '../util/ssrfLookup.js';   // v2.506: DNS 리바인딩(TOCTOU) 차단
import { deviceTlsConnect, tlsModeInfo } from '../security/tlsTrust.js'; // 2026-10-09 S-02: CA 체인 또는 승인 지문 — AD 계정 전에 판정
import { normRequestTimeoutMs, effectiveRequestTimeoutMs } from '../vcenter/soapParse.js'; // v2.598 T2598-03: 요청 시한 [1초, 10분]
import { horizonAuthGuard } from './authGuard.js';
import { placeWatch, releaseMovedStops } from '../util/authGuard.js';
import { accessMoved, dropCarriedSecrets } from '../util/secretCarry.js'; // v2.503: 접속처 변경 시 저장 비밀 폐기(공용 판정)

const FILE = path.join(config.configDir, 'horizon.json');
import { NO_REDIRECT, refuseRedirect } from '../util/noRedirect.js';
// v2.686: 기능별 경로 확인·버전 판정·실패 문구는 순수 모듈 하나가 소유한다(옛 export 이름은 재수출 — 호출부 무변경).
import { LICENSE_PATH, PROBE_PATHS, csVersionOf, licenseFailText, FEATURES, probePaths, probeVersion, featureSummary } from './featureProbe.js';
import { readJsonCapped } from '../util/readCapped.js'; // v2.686 SEC-2686-01: 로그인·라이선스 본문 상한(gzip 해제 후 크기)
import { isMockMode } from '../mock/demo/flags.js';
import { isDemoEntryId, demoHorizonLicenses, ensureDemoHorizonSeed } from '../mock/demo/users.js'; // v2.708 데모 등록(`mock-`)은 접속하지 않는다
export { LICENSE_PATH, PROBE_PATHS, csVersionOf, licenseFailText, featureSummary };
// v2.506(감사 S1 #2): DNS 리바인딩(TOCTOU) 차단 — 검증을 `lookup` 안에서 해 소켓이 실제로 쓸
// 주소를 그 순간에 검사한다. SNI(`servername`)·Host·인증서 검증은 원래 호스트명을 그대로 쓴다.
// 자세한 근거는 util/ssrfLookup.js 머리말.
/*
 * ⚠⚠ 2026-10-09 검토 S-02 — **기본값을 바꿨다(사용자 승인)**. v2.574 SEC-16 은 "기본(검증 off)은 그대로 두고 조용하지 않게
 * 한다" 였다 — 기본을 켜면 자체서명 커넥션 서버 현장의 수집이 즉시 죽기 때문이다. 이제는 그 이유를 **장비별 승인 지문**
 * (security/peerTrust.js)이 해결한다: 미설정 = CA 체인(시스템 루트 + 사설 CA 번들) 또는 승인 지문 · 기존 현장은 업그레이드
 * 첫 기동에 observe(처음 본 서버는 기록 후 통과, 바뀐 지문은 거부)로 시작해 수집이 끊기지 않는다.
 * HORIZON_TLS_VERIFY=true 는 CA 체인만(엄격), =false 는 **명시적 예외**(예전처럼 어떤 인증서든 — 기동 경고·상태에 드러난다).
 */
const HZ_TLS = tlsModeInfo(process.env.HORIZON_TLS_VERIFY);
export const HORIZON_TLS_VERIFY = HZ_TLS.mode !== 'insecure';
if (HZ_TLS.mode === 'insecure') {
  console.warn('[horizon] ⚠ HTTPS 인증서 검증이 꺼져 있습니다(HORIZON_TLS_VERIFY=false 예외) — 커넥션 서버로 AD 계정이 전송되는 경로입니다. 사설 CA 를 등록하거나 장비 신뢰 화면에서 지문을 승인하고 HORIZON_TLS_VERIFY 를 지우는 것을 권장합니다.');
}
/** 화면·진단이 '지금 검증 중인가' 를 말할 수 있게 한다(조용한 약한 설정 금지). mode: verify(체인 또는 승인 지문) · strict · insecure. */
export const horizonTlsInfo = () => ({ verify: HORIZON_TLS_VERIFY, mode: HZ_TLS.mode, env: 'HORIZON_TLS_VERIFY' });
const dispatcher = new Agent({ connect: deviceTlsConnect({ subsystem: 'horizon', envKey: 'HORIZON_TLS_VERIFY', envRaw: process.env.HORIZON_TLS_VERIFY, tls: { lookup: ssrfLookup } }) });

/*
 * 전체 점검 36회차 F4(재현): 손상 · 읽기 오류를 기억하고 그동안 등록 · 삭제를 거절한다 — 예전에는 빈 목록을 돌려주고 저장을 막지 않아, 손상 뒤 첫 저장이
 *   주 파일을 그 한 건만으로 만들었다(원본은 보존본에 남지만 사람이 손으로 합쳐야 했다). 읽기 오류(EACCES · EISDIR)는 옮기지 않는다(34회차 F4 와 같은 규약).
 */
const _loadErr = makeSettingsLoadError(() => FILE, { label: 'Horizon 커넥션 서버 등록부 — 확정하면 빈 등록부로 시작합니다(손상 보존본은 그대로 · 자격증명은 다시 입력)', confirm: () => saveHorizon([], []) });
export function horizonLoadError() { loadHorizon(); return _loadErr.get(); }
const UNREADABLE = { ok: false, code: 'settings-unreadable', status: 409, reason: 'Horizon 등록부(horizon.json)를 읽지 못한 상태라 저장하지 않았습니다 — 서비스 점검에서 확정하거나 손상 보존본을 되돌리고 재시작하세요(지금 저장하면 등록부가 이 한 건만 남습니다).' };

export function loadHorizon() {
  // 134회차: `fs.existsSync` 가드는 stat 실패(폴더 수준 EACCES · EIO · ESTALE)를 '없음' 으로 읽어 빈 등록부를 표지 없이 줬다(저장 거절이 풀려 첫 등록이 원본을 덮는다) — ENOENT 만 없음.
  let text;
  try { text = fs.readFileSync(FILE, 'utf8'); } catch (e) { if (e?.code === 'ENOENT') _loadErr.missing(); else _loadErr.readError(e); return []; }
  try {
    const parsed = JSON.parse(text);
    const out = openSecretsDeep(Array.isArray(parsed?.servers) ? parsed.servers : []); // v2.296 자격증명 복호
    _loadErr.ok();
    return out;
  } catch (e) { _loadErr.corrupt(e); preserveCorrupt(FILE); return []; } // v2.322: 손상본 보존(Horizon 자격증명 유실 방지)
}

/** @param {object[]} before 쓰기 전 목록(호출부가 방금 읽은 것) — 접속처를 고친 서버의 인증 정지를 한 번 푸는 데 쓴다. 기본값을 두지 않는다(빠뜨리면 지운 서버의 늦은 거부가 기록된다) (util/authGuard.js '접속처를 고치면'). */
function saveHorizon(list, before) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  atomicWriteFileSync(FILE, JSON.stringify(sealSecretsDeep({ servers: list }), null, 2), { mode: 0o600 }); // 암호화 모드면 password 봉인
  _loadErr.ok();
  releaseMovedStops(horizonAuthGuard, before, list, hzAccessMoved);
}
/** 접속처(주소 · 계정 · 도메인)가 바뀌었는가 — 저장 비밀을 버리는 판정(normalize)과 정지를 푸는 판정(saveHorizon)이 같은 하나다. */
const hzAccessMoved = (prev, next) => accessMoved(prev, next, ['host', 'username', 'domain']);
/** 주기 시작에 방금 읽은 목록을 넘긴다 — 파일을 손으로 고친 접속처도 알린다(placeWatch). */
export const noteHorizonPlaces = placeWatch(horizonAuthGuard, hzAccessMoved, ['host', 'username', 'domain']);

export function redactHorizon(s) { const { password, ...rest } = s; return { ...rest, hasPassword: Boolean(password) }; }
export function listHorizon() { return loadHorizon().map(redactHorizon); }

/**
 * 커넥션 서버 주소 정규화(v2.685, 사용자 요청 "ip만 넣어도 자동으로 https 등 필요한 거 붙이게"):
 *  · 스킴이 없으면 https:// 를 붙인다(http:// 를 직접 적었으면 그대로 둔다).
 *  · 붙여 넣은 경로·쿼리·계정 조각(/admin/, /rest/login 등)은 떼고 origin 만 남긴다 — API 경로는 이 모듈이 붙인다.
 *  · 해석하지 못하면 원문(다듬은 것)을 돌려준다 — 검증이 그 사유를 말한다(지어내지 않는다).
 * 저장·연결 테스트·대량 등록이 이 함수 하나를 쓴다(접속처 비교 accessMoved 도 정규화된 값으로 — 표기만 다른 같은 주소에서 비밀번호를 버리지 않게).
 */
export function normalizeHorizonHost(raw) {
  const t = String(raw ?? '').trim();
  if (!t) return '';
  if (t.length > 2048) return t.slice(0, 2048);
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
  let u;
  try { u = new URL(withScheme); } catch { return trimTrailingSlashes(t); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return trimTrailingSlashes(t);
  if (!u.hostname) return trimTrailingSlashes(t);
  return `${u.protocol}//${u.host}`;
}

function normalize(body, existing = null) {
  const e = existing ? { ...existing } : {};
  const id = String(body.id ?? e.id ?? '').trim();
  const name = String(body.name ?? e.name ?? id).trim();
  const host = normalizeHorizonHost(body.host ?? e.host ?? '');
  const username = String(body.username ?? e.username ?? '').trim();
  const domain = String(body.domain ?? e.domain ?? '').trim();
  if (!id) return [null, 'id는 필수입니다.'];
  if (id.length > 128 || [...id].some((c) => c.charCodeAt(0) < 32)) return [null, 'id에 사용할 수 없는 문자가 있습니다.'];
  if (!host) return [null, 'host(커넥션 서버 IP 또는 주소)는 필수입니다.'];
  if (!/^https?:\/\//.test(host)) return [null, `host 를 주소로 읽지 못했습니다 — IP·호스트명 또는 https://커넥션서버 형식으로 적으세요(입력: ${host.slice(0, 80)}).`];
  // SSRF 방어 — 저장된 host는 이후 서버가 자격증명을 붙여 호출하므로 링크로컬/메타데이터·
  // 루프백·미지정 주소는 등록 단계에서 막는다. 사내 IP(RFC1918)·FQDN은 그대로 통과한다.
  const ssrf = ssrfBlockReason(host);
  if (ssrf) return [null, `host: ${ssrf}`];
  if (!username) return [null, 'username은 필수입니다.'];
  if (!domain) return [null, 'domain(AD 도메인)은 필수입니다.'];
  const entry = {
    id, name, host, username, domain,
    password: body.password ? String(body.password) : e.password || '',
    enabled: body.enabled !== undefined ? body.enabled !== false : (e.enabled !== false),
    // v2.598 T2598-03: 상한 없으면 2^31ms 이상에서 AbortSignal.timeout 이 1ms 가 되어 모든 요청이 즉시 끊긴다.
    timeoutMs: normRequestTimeoutMs(body.timeoutMs ?? e.timeoutMs) || 15_000,
  };
  if (!entry.password) return [null, 'password는 필수입니다.'];

  // ⚠ 보안 불변조건(v2.503, 감사 S1 #6) — **접속처가 바뀌면 저장 비밀을 승계하지 않는다.**
  // 판정은 `util/secretCarry.js` 하나로 한다(각자 구현하면 다음 스토어에서 또 빠진다 — v2.500 H1/H2/H4).
  // 이 파일은 v2.500 에서 '추정' 으로만 남아 있던 나머지 스토어 중 하나이고, 이번에 코드로 확인됐다:
  // `{host:'https://vc.attacker.example', password:''}` 로 저장하면 host 만 바뀌고 저장 비밀번호가
  // 그대로 남아, 다음 수집 주기에 **운영 계정·비밀번호가 그 호스트로 평문 전송**된다.
  // v2.480 의 "연결 테스트는 host 를 저장값으로 고정" 은 테스트 라우트만 막으므로 저장 1회로 우회된다.
  // 버린 키는 호출부가 `droppedSecrets` 로 받아 '비밀번호를 다시 입력하세요' 를 안내한다.
  const droppedSecrets = existing && hzAccessMoved(existing, body.host !== undefined ? { ...body, host } : body)
    ? dropCarriedSecrets(entry, body, ['password']) : [];
  return [entry, null, droppedSecrets];
}

/**
 * 저장 검증의 **단일 소스**(v2.525) — 대량 가져오기 드라이런이 이걸 쓴다.
 *
 * `upsertHorizon` 과 **같은 `normalize` · 같은 existing 조회**를 거치므로 '드라이런 통과 =
 * 저장 성공' 계약이 성립한다. 여기서 규칙을 복제하면(예: 라우트에서 별도 검사) 두 판정이
 * 갈라져 '검증 통과 → 저장 예외' 가 된다(v2.513 규약).
 *
 * @returns {string|null} 사람용 사유, 문제 없으면 null
 */
export function horizonInputIssue(body) {
  const list = loadHorizon();
  const id = String(body?.id ?? '').trim();
  const idx = list.findIndex((s) => s.id === id);
  const [, err] = normalize(body || {}, idx >= 0 ? list[idx] : null);
  return err || null;
}

export function upsertHorizon(body) {
  const list = loadHorizon();
  if (_loadErr.get()) return { ...UNREADABLE };   // 36회차 F4
  const id = String(body.id || '').trim();
  const idx = list.findIndex((s) => s.id === id);
  // 수정 시 비번을 비우면 normalize가 기존 비번을 물려받는다(신규만 password 필수 오류).
  const [entry, err, droppedSecrets] = normalize(body, idx >= 0 ? list[idx] : null);
  if (err) return { ok: false, reason: err };
  const before = list.slice();
  if (idx >= 0) list[idx] = entry; else list.push(entry);
  saveHorizon(list, before);
  cache.delete(id); // 자격증명 변경 즉시 반영
  return { ok: true, server: redactHorizon(entry), droppedSecrets };
}

export function removeHorizon(id) {
  const list = loadHorizon();
  if (_loadErr.get()) return { ...UNREADABLE };   // 36회차 F4
  const next = list.filter((s) => s.id !== id);
  if (next.length === list.length) return { ok: false, reason: `없는 Horizon 서버: ${id}` };
  saveHorizon(next, list);
  cache.delete(id);
  return { ok: true };
}

async function hzFetch(url, opts, timeoutMs) {
  const res = await fetch(url, { ...opts, redirect: NO_REDIRECT, dispatcher, signal: AbortSignal.timeout(timeoutMs) });
  return refuseRedirect(res, 'Horizon 커넥션 서버'); // v2.620 SEC2620-01
}

/**
 * 로그인 → 작업 → 로그아웃을 **한 곳에서** 처리한다(v2.525).
 *
 * 왜 공용인가: 세션(실시간 사용자) 수집이 추가되면서 같은 로그인·TLS·SSRF 설정이 두 곳에
 * 필요해졌다. 복사하면 `dispatcher`(사설 인증서·DNS 리바인딩 가드)와 로그아웃 누락 방지가
 * 두 갈래로 갈라진다 — 이 저장소는 그 유형의 사고를 겪었다(v2.506 svcmon).
 *
 * `fn(get, tok)` 의 `get(pathname, { query })` 는 Bearer 를 붙인 GET 을 돌려준다(Response 그대로 —
 * 호출부가 상태코드로 원인을 구분할 수 있게. 여기서 삼키면 '401 인지 404 인지' 를 잃는다).
 */
export async function withHorizonSession(s, fn) {
  // v2.708: 데모 등록(`mock-` id — 합성 사설 주소)에는 어떤 모드에서도 로그인하지 않는다(그 주소에 실제 서버가 있을 수 있다).
  if (isDemoEntryId(s?.id)) {
    const e = new Error('데모(mock) 등록입니다 — 이 커넥션 서버에는 접속하지 않습니다(합성 데이터).');
    e.kind = 'mock';
    throw e;
  }
  const timeoutMs = effectiveRequestTimeoutMs(s.timeoutMs, 15_000); // v2.598 T2598-03: 옛 저장값(상한 이전)도 10분으로 자른다
  const login = await hzFetch(`${s.host}/rest/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ username: s.username, password: s.password, domain: s.domain }),
  }, timeoutMs);
  if (!login.ok) {
    const e = new Error(`Horizon 로그인 실패 (HTTP ${login.status})${login.status === 401 ? ' — 계정/도메인 확인' : login.status === 404 ? ' — 이 주소에 로그인 API(/rest/login)가 없습니다(커넥션 서버 주소·REST API 지원 버전 확인)' : ''}`);
    e.httpStatus = login.status;
    e.phase = 'login';   // v2.686: 로그인 단계 실패만 '자격증명 거부' 후보다(로그인 뒤 403 은 권한 부족 — sessionCollect)
    throw e;
  }
  // v2.686 SEC-2686-01: 토큰 응답은 수 KB 다 — 상한 없이 읽으면 등록 주소의 gzip 응답 하나가 수백 MB 로 부푼다(재현: 300KB → RSS +1.2GB).
  let readErr = '';
  const tok = await readJsonCapped(login, 64 * 1024, 'Horizon 로그인 응답').catch((e) => {
    // 상한 초과는 '형식 미인식' 이 아니다 — 원인을 그대로 말한다(조치가 다르다).
    if (/상한/.test(String(e?.message || ''))) readErr = String(e.message).slice(0, 160);
    return {};
  });
  // v2.686 HZT-04: 2xx 인데 토큰이 없으면(HTML 안내 페이지·프록시 등) 'Bearer undefined' 로 계속 가지 않는다 —
  //   그대로 두면 연결 테스트가 '로그인 성공 — 계정·주소는 맞습니다' 라고 거짓을 말한다.
  if (typeof tok?.access_token !== 'string' || !tok.access_token) {
    const e = new Error(`Horizon 로그인 응답에 토큰이 없습니다(HTTP ${login.status}, ${readErr || '응답 형식 미인식'}) — 등록 주소가 커넥션 서버가 아닌 장비(로드밸런서·프록시 안내 페이지)일 수 있습니다.`);
    e.phase = 'login';
    e.kind = 'no-token';
    throw e;
  }
  const bearer = { Authorization: `Bearer ${tok.access_token}`, Accept: 'application/json' };
  const get = (pathname, { query = null, timeout = timeoutMs } = {}) => {
    const qs = query ? `?${new URLSearchParams(query).toString()}` : '';
    return hzFetch(`${s.host}${pathname}${qs}`, { headers: bearer }, timeout);
  };
  try {
    return await fn(get, tok);
  } finally {
    // 세션 누수 방지 — 로그아웃은 베스트에포트.
    hzFetch(`${s.host}/rest/logout`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: tok.refresh_token || '' }),
    }, 5_000).catch(() => {});
  }
}

/** 라이선스 응답 → 정규화 배열(순수). */
export function normalizeLicenses(data) {
  // 단일 객체 또는 배열 두 형태 모두 수용.
  const arr = Array.isArray(data) ? data : [data];
  return arr.filter(Boolean).map((l) => ({
    name: l.license_edition || l.edition || 'Horizon License',
    usageModel: l.licensed_usage_model || l.usage_model || '',
    // 정식 만료(expiration_time) 우선, 구독 슬라이스 만료(subscription_slice_expiry) 폴백. epoch ms.
    expiry: Number(l.expiration_time) > 0 ? Number(l.expiration_time)
      : Number(l.subscription_slice_expiry) > 0 ? Number(l.subscription_slice_expiry) : null,
    isExpired: l.is_expired === true || String(l.license_health || '').toUpperCase() === 'EXPIRED',
    key: l.license_key ? `${String(l.license_key).slice(0, 5)}-…-${String(l.license_key).slice(-5)}` : '',
  }));
}

/**
 * 한 Connection Server의 라이선스 조회(로그인→조회→로그아웃). 반환: 정규화 배열.
 * v2.686: 404 이면 같은 로그인으로 커넥션 서버 정보(버전)를 한 번 읽어 문구가 근거를 말하게 한다
 * (버전을 읽었으면 UAG·로드밸런서 조치를 안내하지 않는다). 오류에 `licenseStatus`·`csVersion` 을 싣는다.
 */
export async function fetchHorizonLicenses(s) {
  return withHorizonSession(s, async (get) => {
    const r = await get(LICENSE_PATH);
    if (!r.ok) {
      try { await r.body?.cancel?.(); } catch { /* */ }
      const v = r.status === 404 ? await probeVersion(get, s.host) : null;
      const e = new Error(licenseFailText(r.status, { versionRead: v?.kind === 'ok', version: v?.version }));
      e.licenseStatus = r.status;
      e.csVersion = v?.version || null;
      throw e;
    }
    return normalizeLicenses(await readJsonCapped(r, 4 * 1_048_576, 'Horizon 라이선스 응답'));
  });
}

const cache = new Map(); // id -> { at, licenses, error, ttl }
const TTL_MS = 10 * 60_000;
/**
 * v2.686 HZ-09: 그 서버에 라이선스 API 가 없는 것(404)은 10분 뒤에도 같다 — 화면을 열 때마다 AD 로그인을
 * 반복하지 않게 길게 기억한다. 등록을 고치면 `upsertHorizon` 이 캐시를 지워 즉시 다시 확인한다.
 */
const UNSUPPORTED_TTL_MS = 6 * 3_600_000;
/** 연결 테스트가 그 서버의 라이선스 조회 성공을 확인하면 캐시를 버린다(v2.686 HZ2686-R2 — 업그레이드 뒤 6시간 낡은 404 금지). */
export function invalidateHorizonLicenseCache(id) { if (id) cache.delete(String(id)); }
/** 테스트 전용 — 캐시 항목(ttl·kind) 확인. */
export function _horizonLicenseCacheEntry(id) { return cache.get(id) || null; }

/**
 * 등록된 모든(활성) Horizon 서버의 라이선스 행 취합 — 오래된 항목만 병렬 갱신.
 *
 * v2.732(점검 2회차 B3-01): `demoOnly` — 데모 계정(mock 모드의 내장 데모, 요청 문맥 admin)의 조회는 **데모(`mock-`) 서버만** 다룬다.
 *   사람이 등록한 커넥션 서버에는 접속하지 않고(저장 AD 계정으로 `/rest/login` 금지 — v2.719 R1-02·v2.720 R1-03 '데모 계정은 실제 장비에
 *   닿지 않는다'), 캐시도 건드리지 않으며, **다른 사람이 받아 둔 그 서버의 결과(행·오류 원문)도 싣지 않는다** — 건너뛴 대수는 `demoSkipped`
 *   로 밝힌다(조용한 생략 금지). 일반 admin 은 예전 그대로(mock 모드에서도 사람이 등록한 서버를 실제로 조회 — v2.708 설계).
 */
export async function collectHorizonLicenses({ force = false, demoOnly = false } = {}) {
  // v2.708: 데모 등록(`mock-`)은 mock 에서만 대상이고 합성 라이선스를 쓴다(접속하지 않는다) — live 에서는 빠진다.
  const mock = isMockMode();
  if (mock) await ensureDemoHorizonSeed({ loadHorizon, upsertHorizon });   // 등록부가 비어 있을 때만 데모 커넥션 서버 2대(프로세스당 1회)
  const eligible = loadHorizon().filter((s) => s.enabled !== false && (mock || !isDemoEntryId(s.id)));
  const servers = demoOnly ? eligible.filter((s) => mock && isDemoEntryId(s.id)) : eligible;
  const demoSkipped = eligible.length - servers.length;
  const now = Date.now();
  await Promise.all(servers.map(async (s) => {
    const c = cache.get(s.id);
    if (mock && isDemoEntryId(s.id)) { if (!c || force || now - c.at >= TTL_MS) cache.set(s.id, { at: now, lastOkAt: now, licenses: demoHorizonLicenses(s.id, now), error: null, ttl: TTL_MS, demo: true }); return; }
    if (!force && c && now - c.at < (c.ttl || TTL_MS)) return;
    try { const t = Date.now(); cache.set(s.id, { at: t, lastOkAt: t, licenses: await fetchHorizonLicenses(s), error: null, ttl: TTL_MS }); }
    catch (e) {
      const unsupported = e?.licenseStatus === 404;
      // v2.686 HZ-10: 실패해도 직전 라이선스 행은 남기되(만료일이 갑자기 사라지면 더 나쁘다) **마지막 성공 시각**을 함께
      //   들고 다닌다 — 없으면 화면이 몇 시간 전 값을 지금 값처럼 보인다.
      cache.set(s.id, {
        at: Date.now(), lastOkAt: c?.lastOkAt || null, licenses: c?.licenses || [], error: describeError(e).message,
        ttl: unsupported ? UNSUPPORTED_TTL_MS : TTL_MS, kind: unsupported ? 'unsupported' : 'error', csVersion: e?.csVersion || null,
      });
    }
  }));
  const rows = []; const errors = [];
  for (const s of servers) {
    const c = cache.get(s.id);
    if (!c) continue;
    const carried = c.error ? (c.licenses || []).length : 0;
    if (c.error) errors.push({ id: s.id, name: s.name, reason: c.error, kind: c.kind || 'error', csVersion: c.csVersion || null, checkedAt: c.at, carried, lastOkAt: c.lastOkAt || null });
    for (const l of c.licenses || []) rows.push({ server: s, lic: l, stale: !!c.error, lastOkAt: c.lastOkAt || null });
  }
  return { rows, errors, servers: servers.length, ...(demoOnly ? { demoSkipped } : {}) };
}

/**
 * 연결 테스트 시간 예산(로그인 포함). 대량 연결 테스트의 행 시한(`util/bulkRun.js` 60초)보다 **반드시 작게** —
 * 같거나 크면 시한이 먼저 던져 모은 결과가 통째로 버려진다(v2.528·v2.550.3 규약). 테스트가 두 숫자의 관계를 고정한다.
 */
export const TEST_BUDGET_MS = 45_000;

/**
 * 연결 테스트(등록 전/후). 저장된 항목 id만 주면 저장 자격증명 사용.
 *
 * v2.686: **같은 로그인 한 번** 안에서 기능별 경로를 각각 가장 작게 조회해 '무엇이 되고 무엇이 안 되는지' 를
 * 돌려준다(`features`). v2.685 는 라이선스 하나만 보고 "실시간 사용자 수집은 동작할 수 있습니다" 라고 말했는데,
 * 실장비 7.13.1 에서 세션 경로가 404 였다(사용자 curl 확인) — 확인하지 않은 것을 말하지 않는다.
 * 문장은 웹(`horizonAdminText.js`)이 만든다. 서버는 판정(kind)·경로·상태코드만 준다.
 */
export async function testHorizon(body) {
  let entry = body;
  if (!entry.password && entry.id) {
    const saved = loadHorizon().find((s) => s.id === entry.id);
    // 91회차 ⓐ: 저장 경로(normalize — 정규화한 host · username · domain 이 바뀌면 비밀을 버린다)와 같은 판정 — 다른 계정 · 도메인 · 주소로 저장 비밀번호를 보내지 않는다.
    if (saved && accessMoved(saved, body.host !== undefined ? { ...body, host: normalizeHorizonHost(body.host) } : body, ['host', 'username', 'domain'])) {
      return { ok: false, reason: '접속 주소나 계정이 저장값과 달라 저장된 비밀번호를 쓰지 않습니다 — 비밀번호를 입력해 주세요.' };
    }
    if (saved) entry = { ...saved, ...body, password: saved.password, host: saved.host }; // v2.480(3차 감사 S6): 저장 비밀번호를 물려받는 테스트는 host 도 저장값으로 고정 — body.host 만 공격자 IP 로 바꿔 평문 비밀번호를 받는 경로 차단(PDU S-1 과 같은 규칙)
  }
  if (!entry.host || !entry.username || !entry.password || !entry.domain) {
    return { ok: false, reason: 'host/username/password/domain이 필요합니다.' };
  }
  // 연결 테스트는 normalize()를 거치지 않으므로(저장 전 임의 host 수용) 여기서 같은 SSRF 가드를
  // 적용한다 — 미저장 host로 링크로컬/루프백을 찔러 보는 통로가 되지 않게. 이 경로는 async라
  // DNS 해석까지 검사하는 resolved 가드로 '이름 기반 우회'(169.254.169.254로 해석되는 FQDN)도 차단.
  // v2.685: 저장과 같은 정규화(IP 만 넣어도 https:// · 붙여 넣은 경로 제거) — SSRF 검사도 그 값으로 한다.
  entry = { ...entry, host: normalizeHorizonHost(entry.host) };
  const ssrf = await ssrfBlockReasonResolved(String(entry.host));
  if (ssrf) return { ok: false, reason: `host: ${ssrf}` };
  const started = Date.now();
  try {
    const out = await withHorizonSession(entry, async (get) => {
      // 로그인 소요는 따로 잰다 — 예전 '로그인 성공 (1319ms)' 는 뒤 조회까지 합친 값이었다(HZ-11).
      const loginMs = Date.now() - started;
      // v2.686 WEB2686-06: 조회가 7~11회라 고RTT 서버에서 대량 테스트의 행 시한(60초)을 넘길 수 있다 — 예산을 넘으면
      //   남은 기능은 'not-tried'(시간 예산 초과)로 밝히고 끝낸다(시작해 놓고 잘려 로그인 성공 사실까지 잃지 않게).
      const budget = { deadline: started + TEST_BUDGET_MS, timeoutMs: effectiveRequestTimeoutMs(entry.timeoutMs, 15_000) };
      const version = await probeVersion(get, entry.host, budget);
      const features = {};
      let licBody = null;
      for (const f of FEATURES) {
        const r = await probePaths(get, f.paths, { query: f.query, expect: f.expect, keepBody: f.key === 'license', ...budget });
        if (f.key === 'license' && r.kind === 'ok') { licBody = r.body; delete r.body; }
        features[f.key] = r;
      }
      return { loginMs, version, features, licBody };
    });
    const lic = out.licBody != null ? normalizeLicenses(out.licBody) : null;
    const v = out.version;
    const licF = out.features.license;
    const res = {
      ok: true, loginOk: true, loginMs: out.loginMs, ms: Date.now() - started,
      licenses: lic ? lic.length : null, first: lic?.[0]?.name || '',
      csVersion: v.version || null, csVersions: v.versions || [], csVersionMatched: !!v.matched,
      // 호환: 버전 판정에 쓴 시도 하나(probe) — 모든 시도는 versionProbe.attempts.
      probe: v.path ? { path: v.path, status: v.status } : null,
      versionProbe: { kind: v.kind, path: v.path, status: v.status, attempts: v.attempts },
      features: out.features,
    };
    if (horizonAuthGuard.clearByTest(entry, loadHorizon().find((s) => s.id === entry.id))) res.authStopCleared = true;   // 저장된 접속처 · 자격 그대로 통했다 — 정지를 푼다
    if (licF.kind !== 'ok') {
      res.licenseStatus = licF.status;
      res.licenseError = licF.status ? licenseFailText(licF.status, { versionRead: v.kind === 'ok', version: v.version }) : `라이선스 조회 실패 (${licF.detail || licF.kind})`;
    }
    return res;
  } catch (e) {
    horizonAuthGuard.testFailed(entry);
    const d = describeError(e);
    return { ok: false, loginOk: e?.httpStatus ? false : null, reason: d.message, hint: d.hint, ms: Date.now() - started };
  }
}

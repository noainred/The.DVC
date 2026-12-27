/**
 * Scan an IP range for Dell iDRACs. Expands the IP list, probes each address'
 * Redfish endpoint with the given credentials (bounded concurrency + short
 * timeout), and returns only the confirmed iDRACs with their identity.
 */

import { expandIpList } from './iprange.js';
import { probeIdrac } from './redfish.js';
import { ipBlockReason } from '../collector/registry.js'; // v2.537: 차단 대역은 스캔하지 않는다

// v2.744(감사 DB-02): IP 정렬 비교는 공유 collator 하나 — 옵션 객체를 넘기는 localeCompare 는 호출마다 collator 를 새로 해석한다(결과는 같다).
const IP_COLLATOR = new Intl.Collator(undefined, { numeric: true });

/**
 * @param {object} p
 * @param {object|null} [p.authPolicy] v2.591(감사 F3) — `idrac/scanAuth.js makeScanAuthPolicy` 의 결과. 주기 스캔이면
 *   직전 인증 실패 IP·주 폴러 정지 서버를 **건너뛰고**(`authSkipped*` 로 밝힌다), 수동이면 전부 시도하되 결과를 기록한다.
 *   없으면(예전 호출부) 예전 동작 그대로다.
 */
export async function scanForIdracs({ ips, username, password, ilo = null, concurrency = 32, perHostTimeout = 3000, max = 2048, onProgress = null, shouldAbort = null, authPolicy = null }) {
  // v2.610: HPE iLO 계정(선택). 있으면 한 번의 대역 스캔이 Dell iDRAC 과 HPE iLO 를 **함께** 찾는다 — 서비스 루트(무인증)로
  //   벤더를 먼저 가르고 그 벤더의 계정으로만 로그인한다(probeIdrac credsFor). 없으면 예전 동작 그대로다(HPE 는 '미지원 서버').
  const iloCred = normIloCred(ilo);
  const dellCred = (String(username || '').trim() && password) ? { username: String(username).trim(), password } : null;
  const credsFor = makeScanCredsFor(dellCred, iloCred);
  const { ips: list, errors, truncated } = expandIpList(ips);
  // v2.537: 차단 대역(루프백·링크로컬·우회표기)은 **찌르지 않는다**. lookup 훅(util/ssrfLookup.js)은
  // IP 리터럴에는 불리지 않으므로(v2.506 문서의 한계) 스캐너는 정적으로 걸러야 한다.
  // ⚠ 조용히 빼지 않는다 — 몇 개를 왜 뺐는지 `blocked`·`blockedIps` 로 돌려주고 화면이 말한다.
  const blockedIps = [];
  let blocked = 0;
  const MAX_BLOCKED_IPS = 200;
  const allowed = [];
  for (const ip of list) {
    if (ipBlockReason(ip)) { blocked++; if (blockedIps.length < MAX_BLOCKED_IPS) blockedIps.push(ip); continue; }
    allowed.push(ip);
  }
  const targets = allowed.slice(0, max);
  await authPolicy?.prepare?.();   // 이름만으로 등록한 난수 장비의 주소를 먼저 알아 둔다(scanAuth.js ⑧ — 주기 스캔만 · 길어야 3초)

  const found = [];
  let unreachable = 0, notIdrac = 0, authFailed = 0;
  // v2.610: 벤더별 집계 — 화면이 'Dell N · HPE M' 과 '계정이 없어 시도하지 않은 대수' 를 말한다(조용한 제외 금지).
  let hpeFound = 0, hpeAuthFailed = 0, noCreds = 0;
  // v2.610(사용자 요청 '스캔하면 HPE 서버가 몇 대인지 리스트에'): 서비스 루트(무인증)로 HPE 로 판별된 대수 —
  //   iLO 계정 유무·로그인 성패와 무관하게 센다. 계정이 없으면 등록은 안 되지만 '몇 대 있는지' 는 알 수 있다.
  let hpeDetected = 0;
  const noCredsIps = [];
  const authHints = new Map(); // 인증실패 원인별 카운트(예: '자격증명 거부') — 로그 진단용
  const authFailedIps = []; // '계정 맞는데 막힌' IP 목록 — 어느 iDRAC을 점검할지 로그에 표시(상한 200)
  const MAX_AUTHFAIL_IPS = 200;
  // v2.495: '미지원 서버' — Redfish 서비스 루트가 응답했으나 Dell 이 아닌 장비(HPE iLO 등).
  // 정의를 좁게 둔다: Redfish 양성 신호(redfish:true) 가 없는 HTTPS 응답(스위치 웹UI·ESXi·프린터)은
  // 담지 않는다 — 담으면 목록이 잡탕이 되어 신뢰를 잃는다. 상한 200(authFailedIps 와 동일 — 중앙
  // 회신 본문 1MB 한도 안). found 에는 절대 넣지 않는다(등록되어 전력 폴러가 영구 실패 수집을 반복).
  const unsupported = [];
  const MAX_UNSUPPORTED = 200;
  let unsupportedCount = 0;
  // v2.610: iLO 계정이 있으면 HPE 는 '미지원' 이 아니라 발견 대상이다(인증 실패도 인증 실패로 센다).
  const noteUnsupported = (ip, r) => {
    if (!r.redfish || r.vendor === 'dell') return false;
    if (iloCred && r.vendor === 'hpe') return false;
    unsupportedCount++;
    if (unsupported.length < MAX_UNSUPPORTED) {
      unsupported.push({ ip, vendor: r.vendor || 'unknown', vendorLabel: r.vendorLabel || '', evidence: r.vendorEvidence || '', product: r.product || '', model: r.model || '', manufacturer: r.manufacturer || '', hostName: r.hostName || '', authFailed: !!r.authFailed,
        // v2.621(감사 WEB-05): 그 벤더의 계정이 없어 로그인을 시도하지 않은 장비 — authFailed:false 만 실으면 화면이 '통과' 라 말했다.
        noCreds: r.noCreds === true, at: Date.now() });
    }
    return true;
  };
  let idx = 0;
  let done = 0;
  // 진행률 콜백(스로틀): 너무 잦은 호출을 피하려 일정 개수마다만 보고.
  const total = targets.length;
  const step = Math.max(1, Math.floor(total / 100)); // 약 1%마다
  // (done, total, found) — found는 지금까지 발견한 iDRAC 수(진행 창의 '발견 N대' 표시용).
  const report = () => { if (onProgress) { try { onProgress(done, total, found.length); } catch { /* ignore */ } } };

  // v2.591(감사 F3): 인증 실패 정지로 건너뛴 IP — 조용히 빼면 '전부 스캔했다' 는 거짓이 된다.
  let authSkipped = 0; let authSkippedRegistered = 0;
  const authSkippedIps = [];
  const MAX_AUTHSKIP_IPS = 200;
  // v2.770(점검 R5-E4-01): 장비 인증서를 신뢰하지 못해 로그인하지 않은 **실재** BMC(probeIdrac tlsUntrusted — 서비스 루트로
  //   벤더·Redfish 를 확인한 뒤 자격증명을 보내지 않았다). 예전에는 unreachable 로만 세어 scanPartialReasons 가 보지 못했고,
  //   replace-datacenter 가 인증서가 바뀐(펌웨어 갱신·재발급) 등록 서버를 지웠다. unreachable 에도 그대로 센다(화면 '무응답' 의 뜻 유지 — 부분집합).
  let tlsUntrusted = 0;
  const tlsUntrustedIps = [];
  // 서비스 루트로 벤더는 알았지만 로그인이 통했는지는 보지 못한 장비(무응답 · 끊김 · 5xx — probeIdrac loginUnknown). 발견이지만 ‘이 계정이 맞다’ 는 근거가 아니다:
  //   등록은 저장된 계정을 바꾸지 않고(registry.registerScanned), 인증 정지 기록도 풀지 않는다.
  let loginUnknown = 0;
  const loginUnknownIps = [];
  const noteLogin = (ip, r) => {
    if (r.loginUnknown !== true) { authPolicy?.noteOk(ip); return {}; }
    loginUnknown++;
    if (loginUnknownIps.length < MAX_AUTHFAIL_IPS) loginUnknownIps.push(ip);
    return { loginUnknown: true };
  };
  // 자기 비밀번호를 쓰는 등록 장비(등록부의 저장값이 이 대역의 값과 다르다 — scanAuth.js ⑥). 주기 스캔은 로그인하지 않고 등록 정보를 그대로 두며, 수동 스캔은 시도하되 몇 대가 그런지 말한다.
  //   인증 실패도 정지도 아니라서 authSkipped 에 넣지 않는다(넣으면 고칠 것이 있는 것처럼 보이고, ‘부분 결과’ 로 법인 교체가 영영 병합으로 떨어진다).
  let ownPassword = 0; let ownPasswordSkipped = 0; let ownPasswordFailed = 0;
  const ownPasswordIps = [];
  let aborted = false;
  async function worker() {
    while (idx < targets.length) {
      // 사용자 '스캔 중지' — 진행 중인 probe는 마치되 새 IP는 시작하지 않는다.
      if (shouldAbort && shouldAbort()) { aborted = true; break; }
      const ip = targets[idx++];
      const own = authPolicy?.own?.(ip) === true;
      if (own) { ownPassword++; if (ownPasswordIps.length < MAX_AUTHSKIP_IPS) ownPasswordIps.push(ip); }
      const why = authPolicy ? authPolicy.skip(ip) : null;
      if (why) {
        if (why === 'own-password') ownPasswordSkipped++;
        else {
          authSkipped++;
          if (why === 'registered') authSkippedRegistered++;
          if (authSkippedIps.length < MAX_AUTHSKIP_IPS) authSkippedIps.push(ip);
        }
        done++;
        if (done % step === 0) report();
        continue;
      }
      const r = await probeIdrac(ip, username, password, perHostTimeout, { credsFor });
      if (r.ok && r.vendor === 'hpe') hpeDetected++;
      if (!r.ok) {
        unreachable++;
        if (r.tlsUntrusted === true) { tlsUntrusted++; if (tlsUntrustedIps.length < MAX_AUTHFAIL_IPS) tlsUntrustedIps.push(ip); }
      }
      // v2.611(감사 SEC2611-01): iLO 전용 대역에서 벤더가 알려진 비-Dell·비-HPE Redfish(Lenovo 등)는 계정이 없어 로그인하지
      //   않았지만 '계정 없음' 이 아니라 예전처럼 '미지원 서버' 다(Dell 계정이 있었어도 등록되지 않는다).
      else if (r.noCreds && knownOtherVendor(r)) noteUnsupported(ip, r);
      else if (r.noCreds) {
        // 그 벤더의 계정이 비어 로그인하지 않았다(예: iLO 계정만 넣은 대역의 Dell 서버). 인증 실패가 아니다.
        noCreds++;
        if (noCredsIps.length < MAX_AUTHFAIL_IPS) noCredsIps.push({ ip, vendor: r.vendor || 'unknown' });
      }
      // v2.495: 비-Dell Redfish 장비는 '인증실패'·'비iDRAC' 카운터 앞에서 분리한다 — Dell 계정으로
      // 찌른 HPE iLO 는 401 이라 예전에는 '인증실패' 로 집계돼 정체 없이 사라졌다. 분기 순서(authFailed
      // 우선)는 그대로 두되 그 앞에 한 단계만 추가한다(기존 authHints/authFailedIps 진단 기능 보존).
      else if (noteUnsupported(ip, r)) { /* 미지원 서버 — found 에 넣지 않는다 */ }
      else if (r.authFailed) {
        authFailed++;
        if (own) ownPasswordFailed++;   // 그 장비는 다른 비밀번호를 쓰니 거부가 당연하다 — 화면이 ‘계정을 고치세요’ 로만 말하지 않게
        if (r.vendor === 'hpe') hpeAuthFailed++;
        if (r.authHint) authHints.set(r.authHint, (authHints.get(r.authHint) || 0) + 1);
        if (authFailedIps.length < MAX_AUTHFAIL_IPS) authFailedIps.push(ip); // 막힌 IP 기록
        authPolicy?.noteAuthFailed(ip, r.authHint);
      } else if (r.isIdrac) found.push({ ip, vendor: 'dell', serviceTag: r.serviceTag || '', model: r.model || '', manufacturer: r.manufacturer || '', hostName: r.hostName || '', ...noteLogin(ip, r) });
      else if (iloCred && r.vendor === 'hpe' && r.credSet === 'ilo') {
        // v2.610: iLO 계정을 보낸 HPE 서버. credSet 으로 '어느 계정으로 붙는 장비인지' 를 등록부에 넘긴다(로그인을 확인하지 못했으면 loginUnknown).
        hpeFound++;
        found.push({ ip, vendor: 'hpe', credSet: 'ilo', serviceTag: r.serviceTag || '', model: r.model || '', manufacturer: r.manufacturer || '', hostName: r.hostName || '', ...noteLogin(ip, r) });
      }
      else { notIdrac++; if (r.loginUnknown !== true) authPolicy?.noteOk(ip); }
      done++;
      if (done % step === 0) report();
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, targets.length || 1) }, worker);
  try { await Promise.all(workers); }
  finally { authPolicy?.flush(); }   // 지연 기록을 실행 끝에 한 번 쓴다(건마다 쓰면 파일 전체를 수천 번 다시 쓴다)
  report(); // 최종 100%

  found.sort((a, b) => IP_COLLATOR.compare(a.ip, b.ip));   // v2.744(감사 DB-02): 공유 collator(결과 같음)
  // 인증실패 원인 요약(가장 많은 것 우선) — '계정 맞는데 401'의 실제 이유를 UI 로그에 노출.
  const authFailReason = [...authHints.entries()].sort((a, z) => z[1] - a[1])
    .map(([msg, n]) => `${msg} (${n})`).join(' · ') || null;
  authFailedIps.sort(IP_COLLATOR.compare);
  return {
    scanned: aborted ? done : targets.length,
    aborted,
    found,
    foundCount: found.length,
    unreachable,
    notIdrac,
    // v2.610: HPE iLO(대역에 iLO 계정이 있을 때만 의미가 있다). dellFound + hpeFound = foundCount.
    iloEnabled: Boolean(iloCred),
    dellFound: found.length - hpeFound,
    hpeFound,
    hpeDetected,
    hpeAuthFailed,
    noCreds,
    noCredsIps,
    noCredsTruncated: noCreds > noCredsIps.length,
    authFailed,
    authFailReason,
    authFailedIps, // 인증 거부된 IP 목록(≤200) — 어느 iDRAC을 점검할지
    authFailedIpsTruncated: authFailed > authFailedIps.length,
    // v2.495: 비-Dell Redfish 장비(HPE iLO 등). 상한 200 — 넘으면 unsupportedTruncated 로 알린다.
    unsupported: unsupported.sort((a, b) => IP_COLLATOR.compare(a.ip, b.ip)),
    unsupportedCount,
    unsupportedTruncated: unsupportedCount > unsupported.length,
    truncated: truncated || allowed.length > max,
    ipErrors: errors,
    // v2.537: 차단 대역이라 찌르지 않은 IP — 화면(scanRunText)·스캔 로그가 개수를 밝힌다.
    blocked,
    blockedIps,
    blockedTruncated: blocked > blockedIps.length,
    // v2.591(감사 F3): 인증 실패 정지로 시도하지 않은 IP(주기 스캔만) — registered 는 주 전력 폴러 정지를 따른 것.
    authSkipped,
    authSkippedRegistered,
    authSkippedIps: authSkippedIps.sort(IP_COLLATOR.compare),
    authSkippedTruncated: authSkipped > authSkippedIps.length,
    // v2.770(점검 R5-E4-01): 인증서 미신뢰로 로그인하지 않은 실재 BMC(unreachable 의 부분집합) — replace 강등 사유.
    tlsUntrusted,
    tlsUntrustedIps: tlsUntrustedIps.sort(IP_COLLATOR.compare),
    tlsUntrustedTruncated: tlsUntrusted > tlsUntrustedIps.length,
    // 발견했지만 로그인이 통했는지 보지 못한 장비(foundCount 의 부분집합) — 저장된 계정을 바꾸지 않는다.
    loginUnknown,
    loginUnknownIps: loginUnknownIps.sort(IP_COLLATOR.compare),
    // 자기 비밀번호를 쓰는 등록 장비 — 대상 중 몇 대 · 그 가운데 로그인하지 않은 수(주기 스캔) · 시도했다 거부된 수(수동 — authFailed 의 부분집합).
    ownPassword,
    ownPasswordSkipped,
    ownPasswordFailed,
    ownPasswordIps: ownPasswordIps.sort(IP_COLLATOR.compare),
  };
}

/**
 * v2.611(감사 SEC2611-01): 벤더별 계정 선택 — **iLO 계정은 HPE 로 판별된 BMC 에만** 보낸다.
 *   v2.610 은 벤더를 모르는(unknown)·Lenovo 등 비-HPE BMC 에 `dellCred || iloCred` 를 보내, iLO 전용 대역에서 iLO 계정이
 *   남의 BMC 로 나갔다(로그인에 성공해도 credSet 이 'idrac' 이라 등록되지 않는다 — 이득 0, 노출만). 이제 HPE 외에는 Dell 계정만
 *   (없으면 null = 로그인하지 않고 noCreds). Dell+iLO 대역의 unknown 은 예전처럼 Dell 계정이다(구형 iDRAC 을 찾는다).
 *   iLO 계정이 없으면 null(credsFor 없이 부르는 예전 동작 그대로).
 */
export function makeScanCredsFor(dellCred, iloCred) {
  return iloCred ? (kind) => (kind === 'hpe' ? iloCred : (dellCred || null)) : null;
}

/** 서비스 루트로 벤더를 안 비-Dell·비-HPE Redfish 장비인가(Lenovo·Supermicro 등). */
function knownOtherVendor(r) {
  const v = String(r?.vendor || '');
  return Boolean(r?.redfish) && v !== '' && v !== 'dell' && v !== 'hpe' && v !== 'unknown';
}

/**
 * v2.611(감사 RECENT2611-01): 'replace-datacenter' 로 두면 안 되는 **부분 결과** 인지 — 사유 목록(빈 배열 = 교체해도 안전).
 *   replace 는 그 법인의 기존 등록을 **발견 목록으로 통째 교체**하므로, 발견 목록 밖으로 빠진 **실재 서버**가 하나라도 있으면
 *   그 서버의 등록(자격증명·전력 이력)이 지워진다. v2.591 은 중단·절단·인증 정지만 봤다 — v2.610 이 만든 '계정이 없어 시도하지
 *   않음(noCreds)' 이 빠져, iLO 전용 대역의 replace 스캔이 **그 법인의 Dell 등록을 전부 지웠다**(재현).
 *   · authFailed — 인증 실패도 실재 Redfish 서버다(비밀번호가 바뀐 등록 서버가 한 번의 실패로 삭제되지 않게). 이 판단의 대가는
 *     '인증 실패가 계속되는 대역은 replace 정리가 일어나지 않는다' 이고, 그것이 삭제보다 안전하다(merge 는 아무것도 지우지 않는다).
 *   · registeredHpe — iLO 계정 없는 대역에서 HPE 는 found 에 들어가지 않는다(미지원 서버). **그 엔트리의 교체 범위 안에** HPE 가
 *     등록돼 있으면(iLO 계정을 비운 뒤) replace 가 그 행을 지운다. v2.743(감사 LEFT-01): 호출부는 registry.js hasHpeInScanReplaceScope
 *     (교체와 같은 술어)로 계산한다 — 예전 hasHpeInDatacenter(법인 전체)는 교체가 지우지 않는 범위 밖 HPE 로도 강등했다.
 */
export function scanPartialReasons(r, { registeredHpe = false } = {}) {
  const out = [];
  if (r?.aborted) out.push('중단됨');
  if (r?.truncated) out.push('IP 상한으로 절단');
  if ((Number(r?.authSkipped) || 0) > 0) out.push(`인증 정지로 건너뜀 ${Number(r.authSkipped)}개`);
  if ((Number(r?.noCreds) || 0) > 0) out.push(`계정이 없어 시도하지 않음 ${Number(r.noCreds)}대`);
  if ((Number(r?.authFailed) || 0) > 0) out.push(`인증 실패 ${Number(r.authFailed)}대`);
  // v2.770(점검 R5-E4-01): 인증서 미신뢰(tlsUntrusted)도 서비스 루트로 실재가 확인된 장비다(authFailed 와 같은 근거) — 인증서가 바뀐
  //   등록 서버가 한 번의 스캔으로 지워지지 않게 강등한다. ⚠ 일반 무응답(unreachable)은 강등 사유에 넣지 않는다 — 폐기 서버는 늘
  //   무응답이라 넣으면 replace 가 영원히 아무것도 못 지운다. 대신 교체로 지운 IP 를 결과·감사 로그에 남긴다(registry.registerScanned).
  if ((Number(r?.tlsUntrusted) || 0) > 0) out.push(`장비 인증서 미신뢰 ${Number(r.tlsUntrusted)}대`);
  if (registeredHpe && !r?.iloEnabled) out.push('iLO 계정 없이 스캔 — 등록된 HPE 서버를 찾지 않음');
  return out;
}

/** iLO 계정 정규화 — { username, password } 가 둘 다 있을 때만 쓴다(하나라도 비면 null = iLO 스캔 안 함). */
export function normIloCred(ilo) {
  if (!ilo || typeof ilo !== 'object') return null;
  const u = String(ilo.username ?? '').trim();
  const p = typeof ilo.password === 'string' ? ilo.password : '';
  return (u && p) ? { username: u, password: p } : null;
}
